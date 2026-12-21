//! Cloth on the GPU (position-based dynamics, XPBD compliance): a grid of
//! particles held by distance constraints along rows, columns and diagonals
//! and bending constraints two apart, pinned along an edge or at corners,
//! pushed by gravity and the shared fluid's wind (the stage smoke's velocity
//! field), and kept out of the floor, sphere colliders and the glass field.
//!
//! Each substep predicts positions, then relaxes the constraints Jacobi
//! style (every particle gathers its own corrections, so no atomics), then
//! settles velocity. The last pass writes the forge's mesh vertices (32
//! bytes: position, uv, normal, colour) straight into a G-buffer mesh.
//! A `cloth` producer of a Forge description: see `ClothSettings::parse`.

use super::gbuffer::{GpuMesh, VERTEX_BYTES};
use serde_json::Value;

/// Most particles a side (64 × 48 = 3072: budget kept well under 0.4 ms).
pub(crate) const MAX_COLS: u32 = 64;
pub(crate) const MAX_ROWS: u32 = 64;
const SUBSTEPS: u32 = 4;
const ITERATIONS: u32 = 6;

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Pin {
    Top,
    Corners,
    None,
}

/// A `cloth` producer.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct ClothSettings {
    /// Centre of the top edge, and the sheet's width and drop (m).
    pub(crate) position: [f32; 3],
    pub(crate) size: [f32; 2],
    /// Particles across and down.
    pub(crate) cols: u32,
    pub(crate) rows: u32,
    pub(crate) pin: Pin,
    /// 0 rigid .. 1 rubbery stretch; 0 stiff .. 1 limp folds.
    pub(crate) stretch: f32,
    pub(crate) bend: f32,
    /// Wind (m/s) added to the smoke's own, and how much the smoke field pushes.
    pub(crate) wind: [f32; 3],
    pub(crate) drag: f32,
    /// Spheres to drape over: xyz centre, radius (up to 4).
    pub(crate) spheres: Vec<[f32; 4]>,
    /// Starts lying flat (a tablecloth, `"lay": "flat"`, centred on
    /// `position`) instead of hanging from its top edge.
    pub(crate) flat: bool,
    pub(crate) material: super::gbuffer::Material,
    pub(crate) casts_shadow: bool,
}

impl ClothSettings {
    pub(crate) fn parse(v: &Value, material: super::gbuffer::Material) -> Self {
        let num = |k: &str, lo: f32, hi: f32, d: f32| v.get(k).and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite()).map_or(d, |x| x.clamp(lo, hi));
        let arr = |k: &str, d: Vec<f32>| v.get(k).and_then(Value::as_array).map_or(d.clone(), |a| d.iter().enumerate().map(|(i, x)| a.get(i).and_then(Value::as_f64).map_or(*x, |y| y as f32)).collect());
        let p = arr("position", vec![0.0, 2.2, 0.0]);
        let s = arr("size", vec![2.0, 2.0]);
        let w = arr("wind", vec![0.0, 0.0, 0.0]);
        let spheres = v.get("spheres").and_then(Value::as_array).map_or_else(Vec::new, |list| {
            list.iter().take(4).filter_map(|s| {
                let a = s.as_array()?;
                let f = |i: usize| a.get(i).and_then(Value::as_f64).map(|x| x as f32);
                Some([f(0)?, f(1)?, f(2)?, f(3)?.max(0.01)])
            }).collect()
        });
        Self {
            position: [p[0], p[1], p[2]],
            size: [s[0].clamp(0.05, 20.0), s[1].clamp(0.05, 20.0)],
            cols: num("cols", 4.0, MAX_COLS as f32, 48.0) as u32,
            rows: num("rows", 4.0, MAX_ROWS as f32, 48.0) as u32,
            pin: match v.get("pin").and_then(Value::as_str) {
                Some("corners") => Pin::Corners,
                Some("none") => Pin::None,
                _ => Pin::Top,
            },
            stretch: num("stretch", 0.0, 1.0, 0.05),
            bend: num("bend", 0.0, 1.0, 0.6),
            wind: [w[0].clamp(-20.0, 20.0), w[1].clamp(-20.0, 20.0), w[2].clamp(-20.0, 20.0)],
            drag: num("drag", 0.0, 4.0, 1.0),
            spheres,
            flat: v.get("lay").and_then(Value::as_str) == Some("flat"),
            material,
            casts_shadow: v.get("shadow").and_then(Value::as_bool).unwrap_or(true),
        }
    }
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct ClothUniforms {
    /// cols, rows, pin (0 top, 1 corners, 2 none), substep
    grid: [u32; 4],
    /// rest spacing x, y; dt; floor height
    rest: [f32; 4],
    /// compliance (stretch, bend), drag, wind from the smoke (1/0)
    params: [f32; 4],
    wind: [f32; 4],
    /// top-edge centre xyz, time
    origin: [f32; 4],
    spheres: [[f32; 4]; 4],
    /// sphere count, glass present, -, -
    extra: [f32; 4],
}

const SHADER: &str = r#"
struct Cloth { grid: vec4u, rest: vec4f, params: vec4f, wind: vec4f, origin: vec4f, spheres: array<vec4f, 4>, extra: vec4f };
@group(0) @binding(0) var<uniform> cloth: Cloth;
@group(0) @binding(1) var<storage, read_write> pos: array<vec4f>;      // xyz, inverse mass
@group(0) @binding(2) var<storage, read_write> prev: array<vec4f>;     // last substep's
@group(0) @binding(3) var<storage, read_write> scratch: array<vec4f>;  // Jacobi target
@group(0) @binding(4) var<storage, read_write> verts: array<vec4f>;    // 2 vec4 a vertex
@group(0) @binding(5) var smoke: texture_3d<f32>;
@group(0) @binding(6) var smoke_sampler: sampler;

// The stage smoke tank (plume.wgsl): velocity in xyz.
const TANK = vec3f(0.0, 1.0, 0.0);
const SPAN = 3.2;

fn index(x: i32, y: i32) -> i32 { return y * i32(cloth.grid.x) + x; }
fn inside(x: i32, y: i32) -> bool { return x >= 0 && y >= 0 && x < i32(cloth.grid.x) && y < i32(cloth.grid.y); }

fn pinned(x: u32, y: u32) -> bool {
    if (cloth.grid.z == 0u) { return y == 0u; }
    if (cloth.grid.z == 1u) { return y == 0u && (x == 0u || x == cloth.grid.x - 1u); }
    return false;
}

fn rest_position(x: u32, y: u32) -> vec3f {
    let w = cloth.rest.x * f32(cloth.grid.x - 1u);
    if (cloth.extra.y > 0.5) {
        let h = cloth.rest.y * f32(cloth.grid.y - 1u);
        return cloth.origin.xyz + vec3f(f32(x) * cloth.rest.x - w * 0.5, 0.0, f32(y) * cloth.rest.y - h * 0.5);
    }
    return cloth.origin.xyz + vec3f(f32(x) * cloth.rest.x - w * 0.5, -f32(y) * cloth.rest.y, 0.0);
}

@compute @workgroup_size(64)
fn reset(@builtin(global_invocation_id) id: vec3u) {
    let n = cloth.grid.x * cloth.grid.y;
    if (id.x >= n) { return; }
    let x = id.x % cloth.grid.x;
    let y = id.x / cloth.grid.x;
    let p = rest_position(x, y);
    let w = select(1.0, 0.0, pinned(x, y));
    pos[id.x] = vec4f(p, w);
    prev[id.x] = vec4f(p, w);
}

fn wind_at(p: vec3f) -> vec3f {
    var v = cloth.wind.xyz;
    if (cloth.params.w > 0.5) {
        let uv = (p - TANK) / SPAN + 0.5;
        if (all(uv > vec3f(0.0)) && all(uv < vec3f(1.0))) {
            v += textureSampleLevel(smoke, smoke_sampler, uv, 0.0).xyz;
        }
    }
    return v;
}

// Predict: gravity, and drag toward the air's velocity.
@compute @workgroup_size(64)
fn predict(@builtin(global_invocation_id) id: vec3u) {
    let n = cloth.grid.x * cloth.grid.y;
    if (id.x >= n) { return; }
    let p = pos[id.x];
    if (p.w == 0.0) { prev[id.x] = p; return; }
    let dt = cloth.rest.z;
    let v = (p.xyz - prev[id.x].xyz) / max(dt, 1e-5);
    let air = wind_at(p.xyz);
    let a = vec3f(0.0, -9.81, 0.0) + (air - v) * cloth.params.z;
    prev[id.x] = p;
    pos[id.x] = vec4f(p.xyz + (v * 0.998 + a * dt) * dt, p.w);
}

fn pull(p: vec3f, w: f32, q: vec4f, rest: f32, alpha: f32) -> vec3f {
    let d = p - q.xyz;
    let len = length(d);
    let wsum = w + q.w;
    if (len < 1e-6 || wsum <= 0.0) { return vec3f(0.0); }
    let c = len - rest;
    let lambda = -c / (wsum + alpha);
    return d / len * lambda * w;
}

// Every neighbour's constraint, as this particle's share of the correction.
@compute @workgroup_size(64)
fn relax(@builtin(global_invocation_id) id: vec3u) {
    let n = cloth.grid.x * cloth.grid.y;
    if (id.x >= n) { return; }
    let me = pos[id.x];
    if (me.w == 0.0) { scratch[id.x] = me; return; }
    let x = i32(id.x % cloth.grid.x);
    let y = i32(id.x / cloth.grid.x);
    let dt2 = cloth.rest.z * cloth.rest.z;
    let a_stretch = cloth.params.x * 1e-4 / dt2;
    let a_bend = mix(1e-5, 2e-2, cloth.params.y) / dt2;
    let rx = cloth.rest.x;
    let ry = cloth.rest.y;
    let diag = sqrt(rx * rx + ry * ry);
    var sum = vec3f(0.0);
    var count = 0.0;
    let offsets = array<vec3i, 12>(
        vec3i(1, 0, 0), vec3i(-1, 0, 0), vec3i(0, 1, 1), vec3i(0, -1, 1),
        vec3i(1, 1, 2), vec3i(-1, -1, 2), vec3i(1, -1, 2), vec3i(-1, 1, 2),
        vec3i(2, 0, 3), vec3i(-2, 0, 3), vec3i(0, 2, 4), vec3i(0, -2, 4));
    for (var k = 0; k < 12; k++) {
        let o = offsets[k];
        let qx = x + o.x;
        let qy = y + o.y;
        if (!inside(qx, qy)) { continue; }
        let q = pos[index(qx, qy)];
        var rest = rx;
        var alpha = a_stretch;
        if (o.z == 1) { rest = ry; }
        if (o.z == 2) { rest = diag; }
        if (o.z == 3) { rest = rx * 2.0; alpha = a_bend; }
        if (o.z == 4) { rest = ry * 2.0; alpha = a_bend; }
        sum += pull(me.xyz, me.w, q, rest, alpha);
        count += 1.0;
    }
    // Jacobi: average the corrections, a little over-relaxed.
    var p = me.xyz + sum * (1.6 / max(count * 0.5, 1.0));
    // Colliders: the floor, spheres, the glass field's box as a soft wall.
    p.y = max(p.y, cloth.rest.w + 0.004);
    for (var s = 0; s < i32(cloth.extra.x); s++) {
        let c = cloth.spheres[s];
        let d = p - c.xyz;
        let r = c.w + 0.01;
        if (dot(d, d) < r * r) { p = c.xyz + normalize(d) * r; }
    }
    scratch[id.x] = vec4f(p, me.w);
}

@compute @workgroup_size(64)
fn commit(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= cloth.grid.x * cloth.grid.y) { return; }
    pos[id.x] = scratch[id.x];
}

fn pack_uv(uv: vec2f) -> f32 { return bitcast<f32>(pack2x16float(uv)); }

// Mesh vertices: position + uv, normal + colour (the forge's 32-byte vertex).
@compute @workgroup_size(64)
fn write_mesh(@builtin(global_invocation_id) id: vec3u) {
    let n = cloth.grid.x * cloth.grid.y;
    if (id.x >= n) { return; }
    let x = i32(id.x % cloth.grid.x);
    let y = i32(id.x / cloth.grid.x);
    let p = pos[id.x].xyz;
    let px = pos[index(min(x + 1, i32(cloth.grid.x) - 1), y)].xyz - pos[index(max(x - 1, 0), y)].xyz;
    let py = pos[index(x, min(y + 1, i32(cloth.grid.y) - 1))].xyz - pos[index(x, max(y - 1, 0))].xyz;
    var nrm = cross(py, px);
    nrm = select(vec3f(0.0, 0.0, 1.0), normalize(nrm), dot(nrm, nrm) > 1e-12);
    let uv = vec2f(f32(x) / f32(cloth.grid.x - 1u), f32(y) / f32(cloth.grid.y - 1u));
    verts[id.x * 2u] = vec4f(p, pack_uv(uv));
    verts[id.x * 2u + 1u] = vec4f(nrm, bitcast<f32>(0u));
}
"#;

/// One sheet: its particles, the pipelines and the mesh they write.
pub(crate) struct Cloth {
    pub(crate) mesh: GpuMesh,
    settings: ClothSettings,
    uniforms: wgpu::Buffer,
    layout: wgpu::BindGroupLayout,
    buffers: [wgpu::Buffer; 3],
    sampler: wgpu::Sampler,
    reset: wgpu::ComputePipeline,
    predict: wgpu::ComputePipeline,
    relax: wgpu::ComputePipeline,
    commit: wgpu::ComputePipeline,
    write_mesh: wgpu::ComputePipeline,
    fresh: bool,
    last_time: f32,
}

impl Cloth {
    pub(crate) fn new(device: &wgpu::Device, settings: &ClothSettings) -> Self {
        use wgpu::util::DeviceExt;
        let n = u64::from(settings.cols * settings.rows);
        let storage = |label| device.create_buffer(&wgpu::BufferDescriptor { label: Some(label), size: n * 16, usage: wgpu::BufferUsages::STORAGE, mapped_at_creation: false });
        let buffers = [storage("Forge Cloth Positions"), storage("Forge Cloth Previous"), storage("Forge Cloth Scratch")];
        let vertices = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge Cloth Vertices"),
            size: n * VERTEX_BYTES,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_SRC,
            mapped_at_creation: false,
        });
        let (cols, rows) = (settings.cols, settings.rows);
        let mut indices = Vec::with_capacity(((cols - 1) * (rows - 1) * 6) as usize);
        for y in 0..rows - 1 {
            for x in 0..cols - 1 {
                let a = y * cols + x;
                indices.extend_from_slice(&[a, a + cols, a + 1, a + 1, a + cols, a + cols + 1]);
            }
        }
        let index_buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("Forge Cloth Indices"),
            contents: bytemuck::cast_slice(&indices),
            usage: wgpu::BufferUsages::INDEX,
        });
        let uniforms = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge Cloth Uniforms"),
            size: std::mem::size_of::<ClothUniforms>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let cs = wgpu::ShaderStages::COMPUTE;
        let rw = |binding| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: cs,
            ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: false }, has_dynamic_offset: false, min_binding_size: None },
            count: None,
        };
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Cloth"),
            entries: &[
                super::uniform_layout_entry(0, cs),
                rw(1),
                rw(2),
                rw(3),
                rw(4),
                wgpu::BindGroupLayoutEntry {
                    binding: 5,
                    visibility: cs,
                    ty: wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: true }, view_dimension: wgpu::TextureViewDimension::D3, multisampled: false },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry { binding: 6, visibility: cs, ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering), count: None },
            ],
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: None, bind_group_layouts: &[Some(&layout)], immediate_size: 0 });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("Forge Cloth"), source: wgpu::ShaderSource::Wgsl(SHADER.into()) });
        let make = |entry: &str| device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some(entry),
            layout: Some(&pipeline_layout),
            module: &module,
            entry_point: Some(entry),
            compilation_options: Default::default(),
            cache: None,
        });
        Self {
            mesh: GpuMesh { vertices, indices: index_buffer, index_count: indices.len() as u32, generation: 0 },
            settings: settings.clone(),
            uniforms,
            layout,
            buffers,
            sampler: device.create_sampler(&wgpu::SamplerDescriptor { label: Some("Forge Cloth Wind"), mag_filter: wgpu::FilterMode::Linear, min_filter: wgpu::FilterMode::Linear, ..Default::default() }),
            reset: make("reset"),
            predict: make("predict"),
            relax: make("relax"),
            commit: make("commit"),
            write_mesh: make("write_mesh"),
            fresh: true,
            last_time: 0.0,
        }
    }

    pub(crate) fn settings(&self) -> &ClothSettings {
        &self.settings
    }

    /// Step the sheet to `time` and write its mesh. `smoke`: the stage
    /// smoke's velocity field when it runs (else a stand-in and no wind from
    /// it); `floor`: the stage floor's height.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn step(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, encoder: &mut wgpu::CommandEncoder, settings: &ClothSettings, time: f32, smoke: Option<&wgpu::TextureView>, stand_in: &wgpu::TextureView, floor: f32) {
        // A seek back or a long gap starts the sheet over at rest.
        let reset = self.fresh || time < self.last_time - 1e-4 || time > self.last_time + 0.5 || settings.position != self.settings.position || settings.size != self.settings.size || settings.flat != self.settings.flat;
        if reset {
            self.mesh.bump_topology();
        }
        let dt = if reset { 1.0 / 60.0 } else { (time - self.last_time).clamp(0.0, 1.0 / 30.0) };
        self.last_time = time;
        self.fresh = false;
        self.settings = settings.clone();
        let s = &self.settings;
        let mut spheres = [[0.0; 4]; 4];
        for (slot, sphere) in spheres.iter_mut().zip(&s.spheres) {
            *slot = *sphere;
        }
        let uniforms = ClothUniforms {
            grid: [s.cols, s.rows, match s.pin { Pin::Top => 0, Pin::Corners => 1, Pin::None => 2 }, 0],
            rest: [s.size[0] / (s.cols - 1) as f32, s.size[1] / (s.rows - 1) as f32, dt / SUBSTEPS as f32, floor],
            params: [s.stretch, s.bend, s.drag, if smoke.is_some() { 1.0 } else { 0.0 }],
            wind: [s.wind[0], s.wind[1], s.wind[2], 0.0],
            origin: [s.position[0], s.position[1], s.position[2], time],
            spheres,
            extra: [s.spheres.len() as f32, if s.flat { 1.0 } else { 0.0 }, 0.0, 0.0],
        };
        queue.write_buffer(&self.uniforms, 0, bytemuck::bytes_of(&uniforms));
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Forge Cloth"),
            layout: &self.layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: self.uniforms.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: self.buffers[0].as_entire_binding() },
                wgpu::BindGroupEntry { binding: 2, resource: self.buffers[1].as_entire_binding() },
                wgpu::BindGroupEntry { binding: 3, resource: self.buffers[2].as_entire_binding() },
                wgpu::BindGroupEntry { binding: 4, resource: self.mesh.vertices.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 5, resource: wgpu::BindingResource::TextureView(smoke.unwrap_or(stand_in)) },
                wgpu::BindGroupEntry { binding: 6, resource: wgpu::BindingResource::Sampler(&self.sampler) },
            ],
        });
        let groups = (s.cols * s.rows).div_ceil(64);
        let timing = crate::pass_timing::slot("forge-cloth");
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Forge Cloth"), timestamp_writes: crate::pass_timing::compute_writes(&timing) });
        pass.set_bind_group(0, &group, &[]);
        if reset {
            pass.set_pipeline(&self.reset);
            pass.dispatch_workgroups(groups, 1, 1);
        }
        if dt > 0.0 {
            for _ in 0..SUBSTEPS {
                pass.set_pipeline(&self.predict);
                pass.dispatch_workgroups(groups, 1, 1);
                for _ in 0..ITERATIONS {
                    pass.set_pipeline(&self.relax);
                    pass.dispatch_workgroups(groups, 1, 1);
                    pass.set_pipeline(&self.commit);
                    pass.dispatch_workgroups(groups, 1, 1);
                }
            }
        }
        pass.set_pipeline(&self.write_mesh);
        pass.dispatch_workgroups(groups, 1, 1);
    }
}
