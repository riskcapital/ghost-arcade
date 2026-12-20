//! Apparition bundles: 3D systems loaded at run time from a `.apparition`
//! bundle's WGSL, with no Rust build.
//!
//! The app reads the bundle (manifest, `mesh.wgsl`, optional `field.wgsl`)
//! and sends an `apparition` producer in the layer's Forge description.
//! Here each of its meshes (at most `MAX_MESHES`) becomes a compute kernel
//! writing a vertex buffer the G-buffer draws like any other mesh:
//! - `strip` meshes: `weave(strip, u)` returns one point of a tube or foil
//!   ribbon per row; the engine builds the frame and the cross-section.
//! - `blocks` meshes: `block(index)` returns one box.
//!
//! A bundle is compiled once per change of its source or shape. A source
//! that fails validation leaves the last working kernels drawing and
//! reports the error once (`Runtime::error`), so a bad save never blanks
//! the stage or reaches the GPU.

pub(crate) mod post;
pub(crate) mod rpc;
pub(crate) mod test_reduce;
mod preview;
pub(crate) mod validate;
#[cfg(test)]
mod tests;

use super::gbuffer::{GpuMesh, Material, VERTEX_BYTES};
use super::kinetic::AsymmetricMemory;
use serde_json::Value;
use std::hash::{Hash, Hasher};
use validate::MeshKind;

/// Meshes one system may draw (each its own kernel).
pub(crate) const MAX_MESHES: usize = 8;
/// A mesh's reach (m) unless it declares a larger `span`.
pub(crate) const DEFAULT_SPAN: f32 = 60.0;
/// Vertices one mesh may hold (a 100,000-block scatter is 2.4 million).
pub(crate) const MAX_VERTICES: u64 = 2_400_000;
pub(crate) const MAX_STEPS: u32 = 192;
pub(crate) const MAX_LANES: u32 = 33;
/// Bytes one simulated particle holds; a simulation holds at most `SIM_MAX` (16 MiB a buffer).
pub(crate) const SIM_PARTICLE_BYTES: u64 = 64;
pub(crate) const SIM_MAX: u32 = 100_000;
/// The finest SDF surface grid (64³ cells: 262,144 vertices).
pub(crate) const SDF_MAX_RES: u32 = 64;
pub(crate) const PARAM_SLOTS: usize = 64;
/// The signal bus's live values (`u.signals`, read with `sig(i)`).
pub(crate) const SIGNAL_SLOTS: usize = 256;
const UNIFORM_WORDS: usize = 12 + 4 * 3 + 4 * 4 + 4 * PARAM_SLOTS + SIGNAL_SLOTS + 4;

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct MeshSpec {
    pub kind: MeshKind,
    /// Strips (or blocks) the buffers hold.
    pub capacity: u32,
    /// Strips (or blocks) drawn this frame, at most `capacity`.
    pub count: u32,
    pub steps: u32,
    pub lanes: u32,
    pub material: Material,
    pub shadow: bool,
    /// How far the mesh may reach (m): 60 for a sculpture, more for a world
    /// (a city to the horizon) that declares its own `span`.
    pub span: f32,
}

impl MeshSpec {
    pub(crate) fn vertices(kind: MeshKind, capacity: u32, steps: u32, lanes: u32) -> u64 {
        match kind {
            MeshKind::Strip => u64::from(capacity) * u64::from(steps + 1) * u64::from(lanes),
            MeshKind::Blocks => u64::from(capacity) * 24,
            // One vertex per grid cell (`capacity` is the grid's resolution).
            MeshKind::Sdf => u64::from(capacity).pow(3),
            MeshKind::Sim => u64::from(capacity) * 24,
        }
    }

    /// One mesh of the producer, with its size held inside the caps: a
    /// shape over `MAX_VERTICES` loses strips until it fits.
    pub(crate) fn parse(v: &Value) -> Self {
        let kind = MeshKind::parse(v.get("kind").and_then(Value::as_str).unwrap_or("strip"));
        let int = |key: &str, lo: u32, hi: u32, d: u32| {
            v.get(key).and_then(Value::as_f64).filter(|n| n.is_finite()).map_or(d, |n| (n.round() as i64).clamp(lo as i64, hi as i64) as u32)
        };
        let (steps, lanes) = match kind {
            MeshKind::Strip => (int("steps", 2, MAX_STEPS, 64), int("lanes", 3, MAX_LANES, 9)),
            MeshKind::Blocks | MeshKind::Sim => (1, 1),
            // Resolution in the low byte, the half extent in cm above it.
            MeshKind::Sdf => {
                let res = int("strips", 8, SDF_MAX_RES, 48);
                let extent = v.get("extent").and_then(Value::as_f64).filter(|n| n.is_finite()).map_or(125, |n| (n * 100.0).round().clamp(20.0, 600.0) as u32);
                (res | (extent << 8), 1)
            }
        };
        if kind == MeshKind::Sdf {
            let res = steps & 0xff;
            let m = v.get("material").unwrap_or(&Value::Null);
            let mut spec = Self::parse_material(m, v);
            spec.kind = kind;
            spec.capacity = res;
            spec.count = res;
            spec.steps = steps;
            spec.lanes = lanes;
            return spec;
        }
        let per = Self::vertices(kind, 1, steps, lanes);
        let most = if kind == MeshKind::Strip { 16_384 } else { 100_000 };
        let capacity = int("strips", 1, most, 64).min((MAX_VERTICES / per) as u32).max(1);
        let count = int("count", 0, capacity, capacity);
        let m = v.get("material").unwrap_or(&Value::Null);
        let mut spec = Self::parse_material(m, v);
        spec.kind = kind;
        spec.capacity = capacity;
        spec.count = count;
        spec.steps = steps;
        spec.lanes = lanes;
        spec
    }

    fn parse_material(m: &Value, v: &Value) -> Self {
        let num = |key: &str, lo: f32, hi: f32, d: f32| {
            m.get(key).and_then(Value::as_f64).map(|n| n as f32).filter(|n| n.is_finite()).map_or(d, |n| n.clamp(lo, hi))
        };
        let rgb = |key: &str, d: [f32; 3]| {
            m.get(key).and_then(Value::as_array).map_or(d, |a| {
                std::array::from_fn(|i| a.get(i).and_then(Value::as_f64).map(|n| n as f32).filter(|n| n.is_finite()).map_or(d[i], |n| n.clamp(0., 1.)))
            })
        };
        let glow = num("glow", 0., 40., 4.);
        let material = Material {
            albedo: rgb("albedo", [0.7, 0.72, 0.75]),
            roughness: num("roughness", 0.02, 1., 0.12),
            metallic: num("metallic", 0., 1., 1.),
            emissive: [glow; 3],
            clearcoat: num("clearcoat", 0., 1., 0.25),
            fade: 0.,
            finish: super::layer::finish(m, super::gbuffer::Finish::NONE),
        };
        let shadow = v.get("shadow").and_then(Value::as_bool).unwrap_or(true);
        let span = v.get("span").and_then(Value::as_f64).filter(|x| x.is_finite()).map_or(DEFAULT_SPAN, |x| (x as f32).clamp(DEFAULT_SPAN, 2000.0));
        Self { kind: MeshKind::Strip, capacity: 1, count: 1, steps: 1, lanes: 1, material, shadow, span }
    }

    fn shape(&self) -> (MeshKind, u32, u32, u32) {
        (self.kind, self.capacity, self.steps, self.lanes)
    }
}

/// The `apparition` producer of a Forge description.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Spec {
    pub id: String,
    pub mesh_src: String,
    pub field_src: String,
    pub meshes: Vec<MeshSpec>,
    pub params: [[f32; 4]; PARAM_SLOTS],
    /// speed, pressure, fracture, memory, regrowth: the asymmetric memory.
    pub motion: [f32; 5],
    pub conduct: [[f32; 4]; 4],
    pub seed: u32,
    /// level, bass, mid, high / kick, snare, beat phase, bpm (from the core's audio).
    pub audio: [[f32; 4]; 2],
    /// This frame's signal bus values (the app evaluates them; 0 when absent).
    pub signals: Box<[f32; SIGNAL_SLOTS]>,
}

impl Spec {
    pub(crate) fn parse(v: &Value) -> Self {
        let text = |key: &str| v.get(key).and_then(Value::as_str).unwrap_or("").to_string();
        let meshes = v
            .get("meshes")
            .and_then(Value::as_array)
            .map(|list| list.iter().take(MAX_MESHES).map(MeshSpec::parse).collect())
            .unwrap_or_default();
        let finite = |x: &Value| x.as_f64().map(|n| n as f32).filter(|n| n.is_finite());
        let mut params = [[0.; 4]; PARAM_SLOTS];
        if let Some(list) = v.get("params").and_then(Value::as_array) {
            for (slot, value) in params.iter_mut().zip(list) {
                match value {
                    Value::Array(a) => {
                        for (k, x) in a.iter().take(4).enumerate() {
                            slot[k] = finite(x).unwrap_or(0.).clamp(-1e6, 1e6);
                        }
                    }
                    other => slot[0] = finite(other).unwrap_or(0.).clamp(-1e6, 1e6),
                }
            }
        }
        let motion_of = |key: &str, lo: f32, hi: f32, d: f32| {
            v.get("motion").and_then(|m| m.get(key)).and_then(finite).map_or(d, |n| n.clamp(lo, hi))
        };
        let conduct = super::swarm::Conduct::parse(v.get("conduct").unwrap_or(&Value::Null));
        let mut fingers = [[0.; 4]; 4];
        for (dst, src) in fingers.iter_mut().zip(conduct.forces.iter()) {
            *dst = *src;
        }
        let mut signals = Box::new([0.; SIGNAL_SLOTS]);
        if let Some(list) = v.get("signals").and_then(Value::as_array) {
            for (dst, x) in signals.iter_mut().zip(list) {
                *dst = finite(x).unwrap_or(0.).clamp(-1e6, 1e6);
            }
        }
        Self {
            id: text("id"),
            mesh_src: text("mesh"),
            field_src: text("field"),
            meshes,
            params,
            motion: [
                motion_of("speed", 0., 4., 1.),
                motion_of("pressure", 0., 1., 0.),
                motion_of("fracture", 0., 1., 0.),
                motion_of("memory", 0., 1., 0.5),
                motion_of("regrowth", 0., 1., 0.5),
            ],
            conduct: fingers,
            seed: v.get("seed").and_then(Value::as_u64).unwrap_or(0) as u32,
            audio: [[0.; 4]; 2],
            signals,
        }
    }

    /// Changes here rebuild the kernels; anything else is a uniform.
    fn key(&self) -> u64 {
        let mut h = std::collections::hash_map::DefaultHasher::new();
        self.mesh_src.hash(&mut h);
        self.field_src.hash(&mut h);
        for m in &self.meshes {
            m.shape().hash(&mut h);
        }
        h.finish()
    }
}

/// Every mesh's module, checked, or the first file's errors.
pub(crate) fn check_spec(spec: &Spec) -> Result<Vec<String>, Vec<validate::Diagnostic>> {
    spec.meshes.iter().map(|m| validate::check(&spec.mesh_src, &spec.field_src, m.kind, m.steps)).collect()
}

fn strip_indices(capacity: u32, steps: u32, lanes: u32) -> Vec<u32> {
    let mut ix = Vec::with_capacity((capacity * steps * (lanes - 1) * 6) as usize);
    for strip in 0..capacity {
        for row in 0..steps {
            for column in 0..lanes - 1 {
                let a = (strip * (steps + 1) + row) * lanes + column;
                ix.extend([a, a + lanes, a + 1, a + 1, a + lanes, a + lanes + 1]);
            }
        }
    }
    ix
}

fn block_indices(capacity: u32) -> Vec<u32> {
    let mut ix = Vec::with_capacity((capacity * 36) as usize);
    for face in 0..capacity * 6 {
        let b = face * 4;
        ix.extend([b, b + 1, b + 2, b + 2, b + 1, b + 3]);
    }
    ix
}

pub(crate) struct Kernel {
    pub spec: MeshSpec,
    pub mesh: GpuMesh,
    pipeline: wgpu::ComputePipeline,
    group: wgpu::BindGroup,
    /// A simulation's other bind group (state buffers swapped), and which one runs this frame.
    flipped: Option<wgpu::BindGroup>,
    flip: bool,
    state: Option<[wgpu::Buffer; 2]>,
    /// A simulation's frames since it was built: it spawns again after a rebuild.
    age: u32,
    uniforms: wgpu::Buffer,
}

impl Kernel {
    /// A pipeline and buffers for one mesh, inside a validation scope: a
    /// module naga passed but the device refuses is an error, not a panic.
    pub(crate) fn new(device: &wgpu::Device, spec: &MeshSpec, source: &str) -> Result<Self, String> {
        use wgpu::util::DeviceExt;
        let scope = device.push_error_scope(wgpu::ErrorFilter::Validation);
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Apparition kernel"),
            source: wgpu::ShaderSource::Wgsl(source.into()),
        });
        let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("Apparition kernel"),
            layout: None,
            module: &module,
            entry_point: Some(spec.kind.entry()),
            compilation_options: Default::default(),
            cache: None,
        });
        let vertices = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Apparition vertices"),
            size: MeshSpec::vertices(spec.kind, spec.capacity, spec.steps, spec.lanes) * VERTEX_BYTES,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_SRC,
            mapped_at_creation: false,
        });
        let uniforms = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Apparition uniforms"),
            size: (UNIFORM_WORDS * 4) as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let indices = match spec.kind {
            MeshKind::Strip => strip_indices(spec.capacity, spec.steps, spec.lanes),
            MeshKind::Blocks => block_indices(spec.capacity),
            // The kernel writes the surface's quads every frame.
            MeshKind::Sdf => vec![0u32; (u64::from(spec.capacity).pow(3) * 18) as usize],
            MeshKind::Sim => block_indices(spec.capacity),
        };
        let indices = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("Apparition topology"),
            contents: bytemuck::cast_slice(&indices),
            usage: wgpu::BufferUsages::INDEX | wgpu::BufferUsages::STORAGE,
        });
        let mut entries = vec![
            wgpu::BindGroupEntry { binding: 0, resource: uniforms.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 1, resource: vertices.as_entire_binding() },
        ];
        if spec.kind == MeshKind::Sdf {
            entries.push(wgpu::BindGroupEntry { binding: 2, resource: indices.as_entire_binding() });
        }
        // A simulation's state: two buffers, read last frame's, write this frame's, swapped each frame.
        let mut state = None;
        if spec.kind == MeshKind::Sim {
            let size = u64::from(spec.capacity) * SIM_PARTICLE_BYTES;
            let buf = |label| device.create_buffer(&wgpu::BufferDescriptor { label: Some(label), size, usage: wgpu::BufferUsages::STORAGE, mapped_at_creation: false });
            state = Some([buf("Apparition sim state A"), buf("Apparition sim state B")]);
        }
        let make = |prev: Option<&wgpu::Buffer>, next: Option<&wgpu::Buffer>| {
            let mut e = entries.clone();
            if let (Some(p), Some(n)) = (prev, next) {
                e.push(wgpu::BindGroupEntry { binding: 3, resource: p.as_entire_binding() });
                e.push(wgpu::BindGroupEntry { binding: 4, resource: n.as_entire_binding() });
            }
            device.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("Apparition"), layout: &pipeline.get_bind_group_layout(0), entries: &e })
        };
        let group = make(state.as_ref().map(|s| &s[0]), state.as_ref().map(|s| &s[1]));
        let flipped = state.as_ref().map(|s| make(Some(&s[1]), Some(&s[0])));
        if let Some(error) = pollster::block_on(scope.pop()) {
            return Err(error.to_string());
        }
        Ok(Self { spec: spec.clone(), mesh: GpuMesh { vertices, indices, index_count: 0, generation: 0 }, pipeline, group, flipped, flip: false, state, age: 0, uniforms })
    }

    pub(crate) fn dispatch(&mut self, queue: &wgpu::Queue, encoder: &mut wgpu::CommandEncoder, words: &[u32; UNIFORM_WORDS], count: u32, timing: &str) {
        let count = count.min(self.spec.capacity);
        let next_count = match self.spec.kind {
            MeshKind::Strip => count * self.spec.steps * (self.spec.lanes - 1) * 6,
            MeshKind::Blocks => count * 36,
            MeshKind::Sdf => self.spec.capacity.pow(3) * 18,
            MeshKind::Sim => count * 36,
        };
        if self.mesh.index_count != next_count {
            self.mesh.bump_topology();
        }
        self.mesh.index_count = next_count;
        if count == 0 {
            return;
        }
        if self.state.is_some() {
            let mut own = *words;
            own[11] = self.age;
            self.age = self.age.saturating_add(1);
            queue.write_buffer(&self.uniforms, 0, bytemuck::cast_slice(&own));
        } else {
            queue.write_buffer(&self.uniforms, 0, bytemuck::cast_slice(words));
        }
        // Timed per mesh (`apparition-mesh-<i>`), so the Studio can show each block's GPU cost.
        let slot = crate::pass_timing::slot(timing);
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Apparition kernel"), timestamp_writes: crate::pass_timing::compute_writes(&slot) });
        pass.set_pipeline(&self.pipeline);
        let group = match (&self.flipped, self.flip) {
            (Some(other), true) => other,
            _ => &self.group,
        };
        pass.set_bind_group(0, group, &[]);
        if self.flipped.is_some() {
            self.flip = !self.flip;
        }
        match self.spec.kind {
            MeshKind::Strip => pass.dispatch_workgroups(count, 1, 1),
            MeshKind::Blocks => pass.dispatch_workgroups(count.div_ceil(64), 1, 1),
            MeshKind::Sdf => pass.dispatch_workgroups(self.spec.capacity.pow(3).div_ceil(64), 1, 1),
            MeshKind::Sim => pass.dispatch_workgroups(count.div_ceil(64), 1, 1),
        }
    }
}

/// The uniform block (`ApparitionUniforms` in prelude.wgsl).
#[allow(clippy::too_many_arguments)]
pub(crate) fn uniforms(spec: &Spec, motion: [f32; 4], time: f32, dt: f32, core: [f32; 4], mesh_index: u32, mesh: &MeshSpec, frame: u32, looping: [f32; 4]) -> [u32; UNIFORM_WORDS] {
    let mut w = [0u32; UNIFORM_WORDS];
    let f = |x: f32| x.to_bits();
    w[..12].copy_from_slice(&[
        f(time), f(dt), f(motion[0]), f(motion[1]), f(motion[2]), f(motion[3]),
        mesh_index, mesh.count.min(mesh.capacity), mesh.steps, mesh.lanes, spec.seed, frame,
    ]);
    let vec4s = [spec.audio[0], spec.audio[1], core].into_iter().chain(spec.conduct).chain(spec.params);
    for (i, v) in vec4s.enumerate() {
        for k in 0..4 {
            w[12 + i * 4 + k] = f(v[k]);
        }
    }
    let at = UNIFORM_WORDS - SIGNAL_SLOTS - 4;
    for (dst, x) in w[at..].iter_mut().zip(spec.signals.iter()) {
        *dst = f(*x);
    }
    for k in 0..4 {
        w[UNIFORM_WORDS - 4 + k] = f(looping[k]);
    }
    w
}

const MESH_TIMING: [&str; 8] = ["apparition-mesh-0", "apparition-mesh-1", "apparition-mesh-2", "apparition-mesh-3", "apparition-mesh-4", "apparition-mesh-5", "apparition-mesh-6", "apparition-mesh-7"];

/// One layer's live bundle.
#[derive(Default)]
pub(crate) struct Runtime {
    kernels: Vec<Kernel>,
    key: Option<u64>,
    failed: Option<u64>,
    history: AsymmetricMemory,
    last_time: Option<f32>,
    frame: u32,
    /// The newest compile error, taken by the layer to report once.
    pub(crate) error: Option<String>,
}

impl Runtime {
    /// Compile on a change, then run every mesh's kernel for this frame.
    pub(crate) fn update(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, encoder: &mut wgpu::CommandEncoder, spec: &Spec, time: f32, core: [f32; 4]) {
        self.update_looped(device, queue, encoder, spec, time, core, 0.0);
    }

    /// The same, inside a Perfect Loop export of `loop_period` seconds: time
    /// wraps to the loop, the phase follows it directly, and the kernels'
    /// `spin`/`cycles` snap to whole turns per loop.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn update_looped(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, encoder: &mut wgpu::CommandEncoder, spec: &Spec, time: f32, core: [f32; 4], loop_period: f32) {
        let looping = loop_period > 0.0 && loop_period.is_finite();
        let time = if looping { super::loop_time(time, loop_period) } else { time };
        self.run(device, queue, encoder, spec, time, core, loop_period);
    }

    /// One frame at a given time within the loop, unwrapped (the seam test
    /// evaluates `t = L` itself against `t = 0`).
    #[cfg(test)]
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn update_at_loop_time(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, encoder: &mut wgpu::CommandEncoder, spec: &Spec, loop_time: f32, core: [f32; 4], loop_period: f32) {
        self.run(device, queue, encoder, spec, loop_time, core, loop_period);
    }

    #[allow(clippy::too_many_arguments)]
    fn run(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, encoder: &mut wgpu::CommandEncoder, spec: &Spec, time: f32, core: [f32; 4], loop_period: f32) {
        let looping = loop_period > 0.0 && loop_period.is_finite();
        let key = spec.key();
        if self.key != Some(key) && self.failed != Some(key) {
            match self.build(device, spec) {
                Ok(kernels) => {
                    self.kernels = kernels;
                    self.key = Some(key);
                    self.failed = None;
                }
                Err(message) => {
                    self.failed = Some(key);
                    self.error = Some(format!("apparition `{}`: {message}", spec.id));
                }
            }
        }
        let dt = self.last_time.map_or(0., |last| (time - last).clamp(0., 0.25));
        self.last_time = Some(time);
        self.frame = self.frame.wrapping_add(1);
        let [speed, pressure, fracture, memory, regrowth] = spec.motion;
        let motion = if looping {
            // No memory inside a loop: the phase is time itself and the strain is held.
            [time * speed, pressure, fracture, regrowth]
        } else {
            self.history.advance(time, speed, pressure, fracture, memory, regrowth)
        };
        let looped = if looping { [loop_period, time, speed, 0.0] } else { [0.0; 4] };
        let frame = self.frame;
        for (i, kernel) in self.kernels.iter_mut().enumerate() {
            // A failed new shape keeps the old kernels: their own sizes, with the new counts.
            let mut shape = kernel.spec.clone();
            if let Some(live) = spec.meshes.get(i) {
                shape.count = live.count.min(shape.capacity);
                shape.material = live.material;
                shape.shadow = live.shadow;
            }
            let words = uniforms(spec, motion, time, dt, core, i as u32, &shape, frame, looped);
            kernel.spec.material = shape.material;
            kernel.spec.shadow = shape.shadow;
            kernel.dispatch(queue, encoder, &words, shape.count, MESH_TIMING.get(i).copied().unwrap_or("apparition-mesh"));
        }
    }

    fn build(&self, device: &wgpu::Device, spec: &Spec) -> Result<Vec<Kernel>, String> {
        if spec.meshes.is_empty() {
            return Err("the bundle has no meshes".into());
        }
        let sources = check_spec(spec).map_err(|d| d.iter().map(ToString::to_string).collect::<Vec<_>>().join("\n"))?;
        spec.meshes.iter().zip(sources).map(|(m, src)| Kernel::new(device, m, &src)).collect()
    }

    /// What to draw: each mesh with its material.
    pub(crate) fn draws(&self) -> impl Iterator<Item = (&GpuMesh, Material, bool)> {
        self.kernels.iter().filter(|k| k.mesh.index_count > 0).map(|k| (&k.mesh, k.spec.material, k.spec.shadow))
    }

    pub(crate) fn live(&self) -> bool {
        !self.kernels.is_empty()
    }
}
