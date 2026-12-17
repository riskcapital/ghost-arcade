//! A GPU particle swarm (a million and up) in the shared G-buffer.
//!
//! One compute pass a frame moves every particle through a drifting flow,
//! lights it once (every beam through its shadow map, forward-scattering
//! dust), and appends the ones in view that light reaches to a compacted
//! list, counting them into indirect draw arguments. The geometry pass then
//! draws that list with `draw_indirect` through the particle pipeline:
//! depth-tested against every surface (so a performer's depth hides what is
//! behind them), additive, and fogged with the frame.

use super::gbuffer::Particle;
use super::{FRAME_PRELUDE, LIGHT_FNS};

const SHADER: &str = r#"
struct Particle { pos_size: vec4f, color: vec4f };
struct Args { vertex_count: u32, instance_count: atomic<u32>, first_vertex: u32, first_instance: u32 };
// motion: time, dt, flow, 1 = the fingers swirl; forces: xyz world, w signed
// strength (+ pulls, - pushes, 0 = none); shock: xyz origin, w speed now.
struct Swarm { center: vec4f, extent: vec4f, motion: vec4f, forces: array<vec4f, 4>, shock: vec4f, travel:vec4f, current:vec4f };

@group(1) @binding(0) var<storage, read_write> particles: array<Particle>;
@group(1) @binding(1) var<storage, read_write> visible: array<Particle>;
@group(1) @binding(2) var<storage, read_write> args: Args;
@group(1) @binding(3) var<uniform> swarm: Swarm;

@compute @workgroup_size(1)
fn reset() {
    args.vertex_count = 4u;
    atomicStore(&args.instance_count, 0u);
    args.first_vertex = 0u;
    args.first_instance = 0u;
}

// The Touch Stage's fingers: inverse-square pulls and pushes (with a little
// orbit, so pulled grains circle rather than collapse to a point), or swirls
// round each finger; then the shake's shockwave out from its origin.
fn conducted(q: vec3f) -> vec3f {
    var v = vec3f(0.0);
    let swirl = swarm.motion.w > 0.5;
    for (var k = 0u; k < 4u; k++) {
        let f = swarm.forces[k];
        if (f.w == 0.0) { continue; }
        let d = f.xyz - q;
        let r2 = dot(d, d) + 0.04;
        let dir = d * inverseSqrt(r2);
        let around = cross(vec3f(0.0, 1.0, 0.0), dir);
        if (swirl) {
            v += (around + dir * 0.15) * abs(f.w) / r2;
        } else {
            v += (dir * f.w + around * 0.35 * abs(f.w)) / r2;
        }
    }
    let fast = length(v);
    if (fast > 8.0) { v *= 8.0 / fast; }
    if (swarm.shock.w > 0.0) {
        let d = q - swarm.shock.xyz;
        let r = length(d) + 1e-3;
        v += d / r * swarm.shock.w / (0.3 + r * r);
    }
    return v;
}

@compute @workgroup_size(256)
fn simulate(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let i = id.x + id.y * groups.x * 256u;
    if (i >= arrayLength(&particles)) { return; }
    var p = particles[i];
    let t = swarm.motion.x;
    let dt = swarm.motion.y;
    let flow = swarm.motion.z;
    // A slow divergence-light drift, different for every particle.
    let q = p.pos_size.xyz;
    let s = f32(i % 977u) * 0.013;
    let v = vec3f(
        sin(q.y * 1.3 + t * 0.41 + s) + 0.5 * sin(q.z * 2.1 - t * 0.23),
        0.35 * sin(q.x * 0.9 + t * 0.31 + s) + 0.12,
        cos(q.y * 1.1 + q.x * 0.7 + t * 0.53) + 0.5 * cos(q.x * 1.7 + t * 0.19 + s),
    ) * flow + conducted(q);
    // A toroidal wake following the lead school in Mercurial.
    var drift = v;
    if swarm.current.x>0. {
        // Solenoidal cross-axis current, shared by nearby grains.
        let f=q*swarm.current.y;
        drift+=swarm.current.x*(sin(f.yzx+t*.72)+.54*cos(f.zxy*1.87-t*.45));
    }
    if swarm.extent.w > 0.0 {
        let a = swarm.center.w - 0.45;
        let axis = vec3f(-sin(a), 0, cos(a));
        let d = q - vec3f(4.7*cos(a)-2., 2.8+2.*sin(2.*a), 4.7*sin(a)-4.);
        drift += (cross(axis, d) + axis * 0.45) * (swarm.extent.w * 2.2 / (1. + dot(d,d)));
    }
    var w = q + drift * dt + swarm.travel.xyz - swarm.center.xyz;
    let e = swarm.extent.xyz;
    w = w - 2.0 * e * floor((w + e) / (2.0 * e));
    p.pos_size = vec4f(swarm.center.xyz + w, p.pos_size.w);
    particles[i] = p;

    // Vary the rendered size only. Preserve the seed radius in storage.
    if swarm.current.w>0. {
        p.pos_size.w=mix(swarm.current.w,p.pos_size.w,1.55*swarm.current.z);
    }
    let world = p.pos_size.xyz;
    let clip = frame.view_proj * vec4f(world, 1.0);
    let margin = clip.w * 1.02 + p.pos_size.w;
    if (clip.w <= frame.cam_pos.w || abs(clip.x) > margin || abs(clip.y) > margin || clip.z > clip.w) { return; }
    var color = p.color.rgb;
    if (p.color.w > 0.0) {
        let view = normalize(frame.cam_pos.xyz - world);
        var lit = vec3f(0.0);
        for (var k = 0u; k < light_count(); k++) {
            let l = normalize(lights[k].pos.xyz - world);
            lit += spot_radiance(k, world, l, 1) * henyey_greenstein(dot(-l, -view), 0.55);
        }
        color = p.color.rgb * lit * 1.6;
        // Dust no beam reaches is invisible: leave it out of the draw.
        if (max(color.r, max(color.g, color.b)) < 1e-4) { return; }
    }
    let slot = atomicAdd(&args.instance_count, 1u);
    visible[slot] = Particle(p.pos_size, vec4f(color, 0.0));
}
"#;

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct SwarmUniforms {
    center: [f32; 4],
    extent: [f32; 4],
    motion: [f32; 4],
    forces: [[f32; 4]; 4],
    shock: [f32; 4],
    travel:[f32;4],
    current:[f32;4],
}

/// Most fingers a swarm follows.
pub(crate) const MAX_CONDUCT: usize = 4;

/// A linked iPad conducting the swarm (PT-10): up to four fingers as forces
/// (world xyz, signed strength in m/s at a metre), whether they swirl, and the
/// iPad's shake (0..1); a shake's rise sends a shockwave out from `center` of
/// the fingers (or the swarm).
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(crate) struct Conduct {
    pub(crate) forces: [[f32; 4]; MAX_CONDUCT],
    pub(crate) swirl: bool,
    pub(crate) shake: f32,
}

impl Conduct {
    pub(crate) fn parse(v: &serde_json::Value) -> Self {
        let mut out = Self::default();
        let num = |x: Option<&serde_json::Value>, lo: f32, hi: f32| x.and_then(serde_json::Value::as_f64).map(|n| n as f32).filter(|n| n.is_finite()).map(|n| n.clamp(lo, hi));
        if let Some(list) = v.get("forces").and_then(serde_json::Value::as_array) {
            let mut k = 0;
            for f in list {
                if k == MAX_CONDUCT {
                    break;
                }
                let Some(at) = f.get("position").and_then(serde_json::Value::as_array) else { continue };
                let (Some(x), Some(y), Some(z)) = (num(at.first(), -100.0, 100.0), num(at.get(1), -100.0, 100.0), num(at.get(2), -100.0, 100.0)) else { continue };
                let Some(strength) = num(f.get("strength"), -40.0, 40.0) else { continue };
                out.forces[k] = [x, y, z, strength];
                k += 1;
            }
        }
        out.swirl = v.get("swirl").and_then(serde_json::Value::as_bool).unwrap_or(false);
        out.shake = num(v.get("shake"), 0.0, 1.0).unwrap_or(0.0);
        out
    }
}

/// A shake's shockwave: fires on a rise past `SHOCK_RISE`, re-arms below
/// `SHOCK_REARM`, and fades over about half a second.
const SHOCK_RISE: f32 = 0.5;
const SHOCK_REARM: f32 = 0.25;
const SHOCK_SPEED: f32 = 14.0;

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(crate) struct Shock {
    pub(crate) origin: [f32; 3],
    pub(crate) speed: f32,
    armed: bool,
}

impl Shock {
    pub(crate) fn step(&mut self, shake: f32, origin: [f32; 3], dt: f32) {
        self.speed *= (-6.0 * dt.max(0.0)).exp();
        if self.speed < 0.05 {
            self.speed = 0.0;
        }
        if !self.armed {
            self.armed = shake < SHOCK_REARM;
        } else if shake > SHOCK_RISE {
            self.armed = false;
            self.origin = origin;
            self.speed = SHOCK_SPEED * (0.5 + shake);
        }
    }
}

/// The compute pipelines, shared by every swarm a Forge renders.
pub(crate) struct SwarmPass {
    reset: wgpu::ComputePipeline,
    simulate: wgpu::ComputePipeline,
    layout: wgpu::BindGroupLayout,
    pub(crate) sculpt: super::data_sculpture::SculptPass,
}

impl SwarmPass {
    pub(crate) fn new(device: &wgpu::Device, lit_layout: &wgpu::BindGroupLayout) -> Self {
        let storage = |binding| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::COMPUTE,
            ty: wgpu::BindingType::Buffer {
                ty: wgpu::BufferBindingType::Storage { read_only: false },
                has_dynamic_offset: false,
                min_binding_size: None,
            },
            count: None,
        };
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Swarm Layout"),
            entries: &[
                storage(0),
                storage(1),
                storage(2),
                super::uniform_layout_entry(3, wgpu::ShaderStages::COMPUTE),
            ],
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("Forge Swarm"),
            bind_group_layouts: &[Some(lit_layout), Some(&layout)],
            immediate_size: 0,
        });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Forge Swarm"),
            source: wgpu::ShaderSource::Wgsl(format!("{FRAME_PRELUDE}{LIGHT_FNS}{SHADER}").into()),
        });
        let compute = |entry: &str| {
            device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: Some(entry),
                layout: Some(&pipeline_layout),
                module: &module,
                entry_point: Some(entry),
                compilation_options: Default::default(),
                cache: None,
            })
        };
        let sculpt = super::data_sculpture::SculptPass::new(device, lit_layout);
        Self { reset: compute("reset"), simulate: compute("simulate"), layout, sculpt }
    }

    pub(crate) fn encode(&self, encoder: &mut wgpu::CommandEncoder, lit_group: &wgpu::BindGroup, swarm: &Swarm) {
        if let Some(state) = &swarm.sculpt {
            self.sculpt.encode(encoder, lit_group, state, swarm.count);
            return;
        }
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Forge Swarm Reset"), timestamp_writes: None });
        pass.set_pipeline(&self.reset);
        pass.set_bind_group(0, lit_group, &[]);
        pass.set_bind_group(1, &swarm.group, &[]);
        pass.dispatch_workgroups(1, 1, 1);
        drop(pass);
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Forge Swarm"), timestamp_writes: None });
        pass.set_pipeline(&self.simulate);
        pass.set_bind_group(0, lit_group, &[]);
        pass.set_bind_group(1, &swarm.group, &[]);
        let groups = swarm.count.div_ceil(256);
        let (x, y) = if groups <= 65_535 { (groups, 1) } else { (65_535, groups.div_ceil(65_535)) };
        pass.dispatch_workgroups(x, y, 1);
        drop(pass);
        if let Some(links) = &swarm.links { links.encode(encoder); }
    }
}

/// One swarm's particles, its compacted visible list and draw arguments.
pub(crate) struct Swarm {
    pub(crate) count: u32,
    pub(crate) center: [f32; 3],
    pub(crate) extent: [f32; 3],
    pub(crate) flow: f32,
    pub(crate) wake: [f32; 2],
    pub(crate) advance:f32,
    conduct: Conduct,
    shock: Shock,
    pub(super) _particles: wgpu::Buffer,
    pub(super) links:Option<super::mercurial_links::Links>,
    pub(super) current:[f32;4],
    pub(crate) visible: wgpu::Buffer,
    pub(crate) args: wgpu::Buffer,
    uniforms: wgpu::Buffer,
    group: wgpu::BindGroup,
    last_time: Option<f32>,
    /// A data sculpture runs in place of the drifting dust.
    pub(crate) sculpt: Option<super::data_sculpture::SculptState>,
}

impl Swarm {
    /// GPU bytes of its particle, visible and argument buffers (and links).
    pub(crate) fn memory_bytes(&self) -> u64 {
        self._particles.size() + self.visible.size() + self.args.size() + self.uniforms.size()
            + self.links.as_ref().map_or(0, |link| link.mesh.memory_bytes() + 80)
    }

    /// `particles`: initial positions/radii and albedo (`color.w > 0`) or
    /// radiance (`color.w <= 0`), kept inside `center ± extent`.
    pub(crate) fn new(
        device: &wgpu::Device,
        pass: &SwarmPass,
        particles: &[Particle],
        center: [f32; 3],
        extent: [f32; 3],
        flow: f32,
    ) -> Self {
        use wgpu::util::DeviceExt;
        let count = particles.len().max(1) as u32;
        let source = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("Forge Swarm Particles"),
            contents: bytemuck::cast_slice(if particles.is_empty() { &[Particle { pos_size: [0.0; 4], color: [0.0; 4] }] } else { particles }),
            usage: wgpu::BufferUsages::STORAGE,
        });
        let visible = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge Swarm Visible"),
            size: count as u64 * std::mem::size_of::<Particle>() as u64,
            usage: wgpu::BufferUsages::STORAGE,
            mapped_at_creation: false,
        });
        let args = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge Swarm Draw Args"),
            size: 16,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::INDIRECT | wgpu::BufferUsages::COPY_SRC,
            mapped_at_creation: false,
        });
        let uniforms = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge Swarm Uniforms"),
            size: std::mem::size_of::<SwarmUniforms>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Forge Swarm"),
            layout: &pass.layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: source.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: visible.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 2, resource: args.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 3, resource: uniforms.as_entire_binding() },
            ],
        });
        Self { count, center, extent, flow, links:None, current:[0.;4], advance:0., wake: [0.; 2], conduct: Conduct::default(), shock: Shock::default(), _particles: source, visible, args, uniforms, group, last_time: None, sculpt: None }
    }

    /// A data sculpture of `count` particles over `series_count` series.
    pub(crate) fn sculpture(device: &wgpu::Device, pass: &SwarmPass, count: u32, series_count: u32, seed: u64) -> Self {
        let mut swarm = Self::new(device, pass, &super::data_sculpture::empty_particles(count), [0.0; 3], [1.0; 3], 0.0);
        // Sculpture marks are wider than dust (velocity and style too).
        swarm.visible = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge Sculpture Marks"),
            size: (swarm.count as u64 + swarm.count as u64 / 2 + 64) * super::data_sculpture::MARK_BYTES,
            usage: wgpu::BufferUsages::STORAGE,
            mapped_at_creation: false,
        });
        swarm.sculpt = Some(super::data_sculpture::SculptState::new(device, &pass.sculpt, swarm.count, series_count, &swarm.visible, &swarm.args, seed));
        swarm
    }

    /// This frame's fingers and shake (read at the next `update`).
    pub(crate) fn conduct(&mut self, conduct: &Conduct) {
        self.conduct = *conduct;
    }

    /// Advance to `time` (seconds): uploads this frame's step.
    pub(crate) fn update(&mut self, queue: &wgpu::Queue, time: f32) {
        let dt = self.last_time.map_or(0.0, |last| (time - last).clamp(0.0, 0.1));
        self.last_time = Some(time);
        self.shock.step(self.conduct.shake, shock_origin(&self.conduct, self.center), dt);
        let u = SwarmUniforms {
            center: [self.center[0], self.center[1], self.center[2], self.wake[0]],
            extent: [self.extent[0], self.extent[1], self.extent[2], self.wake[1]],
            motion: [time, dt, self.flow, if self.conduct.swirl { 1.0 } else { 0.0 }],
            forces: self.conduct.forces,
            travel:[0.,0.,self.advance,0.], current:self.current,
            shock: [self.shock.origin[0], self.shock.origin[1], self.shock.origin[2], self.shock.speed],
        };
        queue.write_buffer(&self.uniforms, 0, bytemuck::bytes_of(&u));
    }
}

/// Dust filling `center ± extent`: `count` grains `size` metres across.
pub(crate) fn dust(count: u32, center: [f32; 3], extent: [f32; 3], size: f32, albedo: [f32; 3], seed: u64) -> Vec<Particle> {
    let mut state = seed | 1;
    let mut next = move || {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        (state >> 40) as f32 / (1u64 << 24) as f32
    };
    (0..count)
        .map(|_| {
            let p: [f32; 3] = std::array::from_fn(|i| center[i] + (next() * 2.0 - 1.0) * extent[i]);
            Particle { pos_size: [p[0], p[1], p[2], size * (0.5 + next())], color: [albedo[0], albedo[1], albedo[2], 1.0] }
        })
        .collect()
}

/// Where a shake bursts from: the middle of the fingers, or the swarm's.
pub(crate) fn shock_origin(conduct: &Conduct, center: [f32; 3]) -> [f32; 3] {
    let live: Vec<&[f32; 4]> = conduct.forces.iter().filter(|f| f[3] != 0.0).collect();
    if live.is_empty() {
        return center;
    }
    let n = live.len() as f32;
    std::array::from_fn(|i| live.iter().map(|f| f[i]).sum::<f32>() / n)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validate_school_wake() {
        let src = format!("{FRAME_PRELUDE}{LIGHT_FNS}{SHADER}");
        let m = naga::front::wgsl::parse_str(&src).unwrap_or_else(|e| panic!("{}", e.emit_to_string(&src)));
        naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::all()).validate(&m).unwrap();
    }

    #[test]
    fn the_ipad_conducts_up_to_four_fingers() {
        let v = serde_json::json!({ "forces": [
            { "position": [1.0, 1.5, 0.0], "strength": 3.0 },
            { "position": [0.0, "x", 0.0], "strength": 3.0 },
            { "position": [-1.0, 1.0, 0.0], "strength": -99.0 },
            { "position": [0.0, 1.0, 0.0], "strength": 1.0 },
            { "position": [0.0, 2.0, 0.0], "strength": 1.0 },
            { "position": [0.0, 3.0, 0.0], "strength": 1.0 }
        ], "swirl": true, "shake": 2.0 });
        let c = Conduct::parse(&v);
        assert_eq!(c.forces[0], [1.0, 1.5, 0.0, 3.0]);
        // The malformed one is skipped; strengths clamp; a fifth is dropped.
        assert_eq!(c.forces[1], [-1.0, 1.0, 0.0, -40.0]);
        assert_eq!(c.forces[3], [0.0, 2.0, 0.0, 1.0]);
        assert!(c.swirl && c.shake == 1.0);
        assert_eq!(Conduct::parse(&serde_json::json!({})), Conduct::default());
        assert_eq!(shock_origin(&Conduct::default(), [0.0, 3.5, 0.0]), [0.0, 3.5, 0.0]);
        let two = Conduct { forces: [[1.0, 1.0, 0.0, 2.0], [-1.0, 3.0, 0.0, -2.0], [0.0; 4], [0.0; 4]], ..Default::default() };
        assert_eq!(shock_origin(&two, [0.0; 3]), [0.0, 2.0, 0.0]);
    }

    #[test]
    fn a_shake_fires_one_shockwave_that_fades() {
        let dt = 1.0 / 60.0;
        let mut shock = Shock::default();
        // Still: armed, nothing.
        shock.step(0.0, [0.0; 3], dt);
        assert_eq!(shock.speed, 0.0);
        shock.step(0.9, [1.0, 2.0, 3.0], dt);
        assert!(shock.speed > SHOCK_SPEED && shock.origin == [1.0, 2.0, 3.0]);
        // Shaking on does not re-fire; it fades within a second.
        for _ in 0..60 {
            shock.step(0.9, [0.0; 3], dt);
        }
        assert_eq!(shock.speed, 0.0);
        assert_eq!(shock.origin, [1.0, 2.0, 3.0]);
        // Calm, then shake again: a second one.
        shock.step(0.1, [0.0; 3], dt);
        shock.step(0.8, [0.0; 3], dt);
        assert!(shock.speed > 0.0);
    }
}
