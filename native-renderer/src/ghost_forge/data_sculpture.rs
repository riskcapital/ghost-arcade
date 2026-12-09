//! Data sculpture: a swarm whose particles hold a form built from live
//! data and flow round it like pigment in water.
//!
//! Every particle has a home on the form: a place along a data series
//! (`u`, its time), across it (`v`) and which series it belongs to
//! (`lane`). Each frame the home is rebuilt from the series, so the form
//! breathes with the data; the particle is pulled toward it by a spring and
//! carried by a divergence-free 3D flow (two octaves of warped ABC flow),
//! so the sculpture never sits still. Events (trigger envelopes) push a
//! surge out through the form. Particles are emissive: their colour comes
//! from a four-stop palette indexed by the data value they stand on, mixed
//! with their speed, so dense parts glow and moving parts flare.
//!
//! Forms: 0 ring (a torus whose tube swells with the value, one ring per
//! series), 1 terrain (series side by side as ridges), 2 sphere (time runs
//! round the equator, value lifts the surface), 3 helix (series as strands
//! of a twisted rope), 4 cloud (a breathing ball the flow does most of).
//!
//! Drivers (0..1, any data field): `flow` boost, `size`/glow, form `scale`,
//! palette `shift`.

use super::gbuffer::Particle;
use super::{FRAME_PRELUDE, LIGHT_FNS};

/// Samples per series (the DataHub history width).
pub(crate) const SERIES_LEN: usize = 256;
pub(crate) const MAX_SERIES: usize = 8;
/// One drawn mark: position + radius, colour, velocity + style.
pub(crate) const MARK_BYTES: u64 = 48;

const SHADER: &str = r#"
struct Body { pos: vec4f, vel: vec4f, attr: vec4f };
struct Args { vertex_count: u32, instance_count: atomic<u32>, first_vertex: u32, first_instance: u32 };
struct Sculpt {
    form: vec4f,     // kind, scale (m), thickness (m), series count
    motion: vec4f,   // time, dt, flow, spring
    look: vec4f,     // size (m), brightness, speed tint, flow scale (1/m)
    drive: vec4f,    // flow boost, glow, scale, palette shift (0..1)
    events: vec4f,   // surge envelope, swirl, style, ribbon length (s)
    hold: vec4f,     // hold (1 = keep the form, 0 = free flow), life (s), orbit (rad/s), _
    center: vec4f,   // world centre xyz, turns (ring/helix)
    pal0: vec4f,
    pal1: vec4f,
    pal2: vec4f,
    pal3: vec4f,
};

@group(1) @binding(0) var<storage, read_write> bodies: array<Body>;
@group(1) @binding(1) var<storage, read_write> visible: array<Mark>;
struct Mark { pos_size: vec4f, color: vec4f, vel_style: vec4f };
@group(1) @binding(2) var<storage, read_write> args: Args;
@group(1) @binding(3) var<uniform> sc: Sculpt;
@group(1) @binding(4) var<storage, read> series: array<f32>;

const TAU: f32 = 6.2831853;
const LEN: f32 = 256.0;

@compute @workgroup_size(1)
fn reset() {
    args.vertex_count = 4u;
    atomicStore(&args.instance_count, 0u);
    args.first_vertex = 0u;
    args.first_instance = 0u;
}

// A series' value at u (0 oldest .. 1 newest), linear between samples.
fn value_at(lane: f32, u: f32) -> f32 {
    let n = max(sc.form.w, 1.0);
    let l = u32(clamp(lane, 0.0, n - 1.0));
    let x = clamp(u, 0.0, 1.0) * (LEN - 1.0);
    let i = u32(floor(x));
    let j = min(i + 1u, u32(LEN) - 1u);
    let a = series[l * 256u + i];
    let b = series[l * 256u + j];
    return mix(a, b, fract(x));
}

// Divergence-free flow: two octaves of ABC flow, the second warped by the
// first, drifting with time.
fn abc(p: vec3f, t: f32) -> vec3f {
    let a = 1.0;
    let b = 0.7;
    let c = 0.43;
    return vec3f(a * sin(p.z + t) + c * cos(p.y - t * 0.7), b * sin(p.x + t * 0.6) + a * cos(p.z), c * sin(p.y + t * 0.3) + b * cos(p.x));
}

fn flow_at(p: vec3f, t: f32) -> vec3f {
    let k = sc.look.w;
    let f1 = abc(p * k, t * 0.35);
    let f2 = abc(p * k * 2.3 + f1 * 0.6 + vec3f(1.7, 4.1, 2.9), t * 0.55);
    return f1 + 0.55 * f2;
}

// The particle's home on the form.
fn home(attr: vec4f, seed: f32) -> vec3f {
    let kind = i32(sc.form.x + 0.5);
    let scale = sc.form.y * (0.75 + 0.5 * sc.drive.z);
    let thick = sc.form.z;
    let n = max(sc.form.w, 1.0);
    let u = attr.x;
    let v = attr.y;
    let lane = attr.z;
    let s = value_at(lane, u);
    let turns = max(sc.center.w, 1.0);
    let jitter = (fract(seed * 91.7) - 0.5) * 0.15;
    if (kind == 0) {
        // Ring: one torus per series, nested and tilted apart.
        let a = u * TAU;
        let r = scale * (1.0 - 0.16 * lane / n);
        let tube = thick * (0.15 + 1.6 * s) * (0.6 + 0.8 * fract(seed * 13.1));
        let b = v * TAU;
        let tilt = (lane / n - 0.5) * 0.9;
        var p = vec3f(cos(a) * (r + tube * cos(b)), tube * sin(b), sin(a) * (r + tube * cos(b)));
        p = vec3f(p.x, p.y * cos(tilt) - p.z * sin(tilt), p.y * sin(tilt) + p.z * cos(tilt));
        return p;
    }
    if (kind == 1) {
        // Terrain: series side by side, time running across.
        let x = (u - 0.5) * 2.0 * scale;
        let z = ((lane + v) / n - 0.5) * 1.4 * scale;
        let y = s * scale * 0.9 + (fract(seed * 7.3) - 0.5) * thick * 0.4;
        return vec3f(x, y - scale * 0.35, z);
    }
    if (kind == 2) {
        // Sphere: time round the equator, latitude across, value lifts.
        let lon = u * TAU;
        let lat = (v - 0.5) * 3.0;
        let r = scale * (0.7 + 0.45 * s) + jitter * thick;
        return vec3f(cos(lat) * cos(lon), sin(lat), cos(lat) * sin(lon)) * r;
    }
    if (kind == 3) {
        // Helix: each series a strand wound round the axis.
        let a = u * TAU * turns + lane / n * TAU;
        let y = (u - 0.5) * 2.4 * scale;
        let r = scale * 0.45 * (0.55 + 0.9 * s);
        let tube = thick * (0.3 + s) ;
        let b = v * TAU;
        let c = vec3f(cos(a) * r, y, sin(a) * r);
        let nrm = vec3f(cos(a), 0.0, sin(a));
        return c + (nrm * cos(b) + vec3f(0.0, 1.0, 0.0) * sin(b)) * tube;
    }
    // Cloud: a ball whose radius breathes with the newest values.
    let dir = normalize(vec3f(cos(v * TAU) * sin(u * 3.14159), cos(u * 3.14159), sin(v * TAU) * sin(u * 3.14159)));
    let rr = scale * pow(fract(seed * 37.3), 0.33) * (0.6 + 0.6 * value_at(lane, 1.0));
    return dir * rr;
}

fn palette(x: f32) -> vec3f {
    let t = clamp(x, 0.0, 1.0) * 3.0;
    if (t < 1.0) { return mix(sc.pal0.rgb, sc.pal1.rgb, t); }
    if (t < 2.0) { return mix(sc.pal1.rgb, sc.pal2.rgb, t - 1.0); }
    return mix(sc.pal2.rgb, sc.pal3.rgb, t - 2.0);
}

@compute @workgroup_size(256)
fn simulate(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let i = id.x + id.y * groups.x * 256u;
    if (i >= arrayLength(&bodies)) { return; }
    var b = bodies[i];
    let t = sc.motion.x;
    let dt = sc.motion.y;
    let seed = b.vel.w;
    let h = home(b.attr, seed);
    let ang = sc.hold.z * t;
    let goal = sc.center.xyz + vec3f(h.x * cos(ang) - h.z * sin(ang), h.y, h.x * sin(ang) + h.z * cos(ang));
    var p = b.pos.xyz;
    var v = b.vel.xyz;
    let flow = sc.motion.z * (0.5 + 1.5 * sc.drive.x);
    // Pigment in water: the flow carries it, the spring keeps the form.
    let f = flow_at(p, t) * flow;
    let hold = clamp(sc.hold.x, 0.0, 1.0);
    var acc = (goal - p) * sc.motion.w * hold + f * mix(1.6, 1.0, hold) - v * mix(0.9, 1.6, hold);
    // Free flow: each particle lives a while, then is born again on the form.
    var age = b.attr.w + dt;
    let life = sc.hold.y * (0.6 + 0.8 * fract(seed * 53.7));
    if (hold < 0.999 && age > life) {
        age = 0.0;
        p = goal;
        v = vec3f(0.0);
    }
    b.attr.w = age;
    // A surge from the centre, with a twist.
    let rel = p - sc.center.xyz;
    let r = max(length(rel), 1e-3);
    acc += (rel / r) * sc.events.x * 9.0 + cross(vec3f(0.0, 1.0, 0.0), rel / r) * sc.events.y * 4.0;
    v += acc * dt;
    p += v * dt;
    if (dt <= 0.0) { p = goal; v = vec3f(0.0); }
    b.pos = vec4f(p, b.pos.w);
    b.vel = vec4f(v, seed);
    bodies[i] = b;

    let clip = frame.view_proj * vec4f(p, 1.0);
    let margin = clip.w * 1.02 + b.pos.w;
    if (clip.w <= frame.cam_pos.w || abs(clip.x) > margin || abs(clip.y) > margin || clip.z > clip.w) { return; }
    let s = value_at(b.attr.z, b.attr.x);
    let speed = length(v);
    let k = fract(s * 0.85 + sc.drive.w + b.attr.z * 0.07);
    var color = palette(k);
    // Fast pigment flares toward the palette's last stop.
    color = mix(color, sc.pal3.rgb * 1.6, clamp(speed * sc.look.z, 0.0, 1.0));
    color *= sc.look.y * (0.55 + 0.9 * s) * (0.7 + 0.9 * sc.drive.y);
    let size = sc.look.x * b.pos.w * (0.7 + 0.8 * sc.drive.y);
    // Fade in after birth and out before death in free flow.
    let lifef = select(1.0, smoothstep(0.0, 0.15, age / max(life, 1e-3)) * smoothstep(1.0, 0.75, age / max(life, 1e-3)), hold < 0.999);
    let style = sc.events.z + clamp(sc.events.w / 4.0, 0.0, 0.99);
    let slot = atomicAdd(&args.instance_count, 1u);
    visible[slot] = Mark(vec4f(p, size), vec4f(color * lifef, -1.0), vec4f(v, style));
}
"#;

/// What a sculpture shows and how it moves (see the module docs).
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct SculptParams {
    pub(crate) form: u32,
    pub(crate) scale: f32,
    pub(crate) thickness: f32,
    pub(crate) center: [f32; 3],
    pub(crate) turns: f32,
    pub(crate) flow: f32,
    pub(crate) flow_scale: f32,
    pub(crate) spring: f32,
    pub(crate) size: f32,
    pub(crate) brightness: f32,
    pub(crate) speed_tint: f32,
    /// flow boost, glow, scale, palette shift (0..1).
    pub(crate) drive: [f32; 4],
    /// surge, swirl.
    pub(crate) events: [f32; 2],
    /// 0 grain, 1 pearl, 2 ribbon.
    pub(crate) style: u32,
    /// Ribbon length: seconds of motion each ribbon spans.
    pub(crate) ribbon: f32,
    /// 1 holds the form, 0 flows freely (particles reborn on the form).
    pub(crate) hold: f32,
    /// Seconds a freely flowing particle lives.
    pub(crate) life: f32,
    /// The form turns about its axis (radians per second).
    pub(crate) orbit: f32,
    pub(crate) palette: [[f32; 3]; 4],
}

impl Default for SculptParams {
    fn default() -> Self {
        Self {
            form: 0,
            scale: 1.6,
            thickness: 0.22,
            center: [0.0, 1.6, 0.0],
            turns: 3.0,
            flow: 0.9,
            flow_scale: 1.6,
            spring: 2.2,
            size: 0.006,
            brightness: 0.05,
            speed_tint: 0.25,
            drive: [0.5; 4],
            events: [0.0; 2],
            style: 0,
            ribbon: 0.25,
            hold: 1.0,
            life: 6.0,
            orbit: 0.0,
            palette: [[0.08, 0.12, 0.9], [0.1, 0.75, 1.0], [1.0, 0.35, 0.65], [1.0, 0.92, 0.75]],
        }
    }
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct SculptUniforms {
    form: [f32; 4],
    motion: [f32; 4],
    look: [f32; 4],
    drive: [f32; 4],
    events: [f32; 4],
    hold: [f32; 4],
    center: [f32; 4],
    pal: [[f32; 4]; 4],
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct Body {
    pos: [f32; 4],
    vel: [f32; 4],
    attr: [f32; 4],
}

/// Pipelines shared by every sculpture a Forge renders.
pub(crate) struct SculptPass {
    reset: wgpu::ComputePipeline,
    simulate: wgpu::ComputePipeline,
    layout: wgpu::BindGroupLayout,
}

impl SculptPass {
    pub(crate) fn new(device: &wgpu::Device, lit_layout: &wgpu::BindGroupLayout) -> Self {
        let storage = |binding, read_only| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::COMPUTE,
            ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only }, has_dynamic_offset: false, min_binding_size: None },
            count: None,
        };
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Sculpture Layout"),
            entries: &[storage(0, false), storage(1, false), storage(2, false), super::uniform_layout_entry(3, wgpu::ShaderStages::COMPUTE), storage(4, true)],
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("Forge Sculpture"),
            bind_group_layouts: &[Some(lit_layout), Some(&layout)],
            immediate_size: 0,
        });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Forge Sculpture"),
            source: wgpu::ShaderSource::Wgsl(format!("{FRAME_PRELUDE}{LIGHT_FNS}struct Particle {{ pos_size: vec4f, color: vec4f }};\n{SHADER}").into()),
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
        Self { reset: compute("reset"), simulate: compute("simulate"), layout }
    }

    pub(crate) fn encode(&self, encoder: &mut wgpu::CommandEncoder, lit_group: &wgpu::BindGroup, state: &SculptState, count: u32) {
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Forge Sculpture Reset"), timestamp_writes: None });
        pass.set_pipeline(&self.reset);
        pass.set_bind_group(0, lit_group, &[]);
        pass.set_bind_group(1, &state.group, &[]);
        pass.dispatch_workgroups(1, 1, 1);
        drop(pass);
        let slot = crate::pass_timing::slot("forge-sculpture");
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Forge Sculpture"), timestamp_writes: crate::pass_timing::compute_writes(&slot) });
        pass.set_pipeline(&self.simulate);
        pass.set_bind_group(0, lit_group, &[]);
        pass.set_bind_group(1, &state.group, &[]);
        let groups = count.div_ceil(256);
        let (x, y) = if groups <= 65_535 { (groups, 1) } else { (65_535, groups.div_ceil(65_535)) };
        pass.dispatch_workgroups(x, y, 1);
    }
}

/// One sculpture's bodies, its series and uniforms (it draws through the
/// owning swarm's visible list and arguments).
pub(crate) struct SculptState {
    _bodies: wgpu::Buffer,
    series: wgpu::Buffer,
    uniforms: wgpu::Buffer,
    group: wgpu::BindGroup,
    pub(crate) params: SculptParams,
    last_time: Option<f32>,
}

impl SculptState {
    pub(crate) fn new(device: &wgpu::Device, pass: &SculptPass, count: u32, series_count: u32, visible: &wgpu::Buffer, args: &wgpu::Buffer, seed: u64) -> Self {
        use wgpu::util::DeviceExt;
        let mut state = seed | 1;
        let mut next = move || {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            (state >> 40) as f32 / (1u64 << 24) as f32
        };
        let lanes = series_count.clamp(1, MAX_SERIES as u32) as f32;
        let bodies: Vec<Body> = (0..count.max(1))
            .map(|_| {
                let size = 0.5 + next();
                Body {
                    pos: [0.0, 0.0, 0.0, size],
                    vel: [0.0, 0.0, 0.0, next()],
                    attr: [next(), next(), (next() * lanes).floor().min(lanes - 1.0), 0.0],
                }
            })
            .collect();
        let bodies_buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("Forge Sculpture Bodies"),
            contents: bytemuck::cast_slice(&bodies),
            usage: wgpu::BufferUsages::STORAGE,
        });
        let series = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge Sculpture Series"),
            size: (MAX_SERIES * SERIES_LEN * 4) as u64,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let uniforms = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge Sculpture Uniforms"),
            size: std::mem::size_of::<SculptUniforms>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Forge Sculpture"),
            layout: &pass.layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: bodies_buffer.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: visible.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 2, resource: args.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 3, resource: uniforms.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 4, resource: series.as_entire_binding() },
            ],
        });
        Self { _bodies: bodies_buffer, series, uniforms, group, params: SculptParams::default(), last_time: None }
    }

    /// This frame's step: `series` holds up to `MAX_SERIES` rows of
    /// `SERIES_LEN` values (0..1, oldest first).
    pub(crate) fn update(&mut self, queue: &wgpu::Queue, time: f32, series: &[f32], series_count: u32) {
        let dt = self.last_time.map_or(0.0, |last| (time - last).clamp(0.0, 1.0 / 30.0));
        self.last_time = Some(time);
        let n = series.len().min(MAX_SERIES * SERIES_LEN);
        queue.write_buffer(&self.series, 0, bytemuck::cast_slice(&series[..n]));
        let p = &self.params;
        let pal = |c: [f32; 3]| [c[0], c[1], c[2], 1.0];
        let u = SculptUniforms {
            form: [p.form as f32, p.scale, p.thickness, series_count.clamp(1, MAX_SERIES as u32) as f32],
            motion: [time, dt, p.flow, p.spring],
            look: [p.size, p.brightness, p.speed_tint, p.flow_scale],
            drive: p.drive,
            events: [p.events[0], p.events[1], p.style as f32, p.ribbon],
            hold: [p.hold, p.life, p.orbit, 0.0],
            center: [p.center[0], p.center[1], p.center[2], p.turns],
            pal: [pal(p.palette[0]), pal(p.palette[1]), pal(p.palette[2]), pal(p.palette[3])],
        };
        queue.write_buffer(&self.uniforms, 0, bytemuck::bytes_of(&u));
    }
}

/// `count` sculpture particles drawn through a swarm's visible list.
pub(crate) fn empty_particles(count: u32) -> Vec<Particle> {
    vec![Particle { pos_size: [0.0; 4], color: [0.0; 4] }; count.max(1) as usize]
}
