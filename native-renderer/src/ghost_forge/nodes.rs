//! Volumetric Nodes: a field of glass, chrome, lacquer and lantern nodes
//! joined by glowing filaments, drawn through the deferred stage so the
//! spots, their soft shadows, the haze and floor mist, screen reflections,
//! bloom and temporal AA all reach it (`nodes.wgsl`).
//!
//! The app describes the field (`src/lib/forge/volumetricNodesScene.ts`).
//! Here the nodes are laid out (once a change), sorted by material, and the
//! clocks run: live, they integrate at the music's rate and wrap every ten
//! minutes on whole harmonics, so they never jump; in a Perfect Loop export
//! every motion is a whole harmonic of the loop and the last frame meets the
//! first.

use serde_json::Value;

use super::camera::Vec3;
use super::finish::Finish;
use super::gbuffer::{GpuMesh, Material, MeshDraw, ModelLook, VERTEX_BYTES};
use super::kinetic::AudioMotion;

const SOURCE: &str = include_str!("nodes.wgsl");

/// Nodes a field may hold, and links a node may make.
pub(crate) const MAX_NODES: u32 = 1200;
const MAX_LINKS: u32 = 8;
const NODE_VERTS: u32 = 221;
const NODE_INDICES: u32 = 16 * 12 * 6;
const LINK_VERTS: u32 = 72;
const LINK_INDICES: u32 = 11 * 6 * 6;
/// Live clocks wrap on whole harmonics of this (s), so they never jump.
const LIVE_PERIOD: f64 = 600.0;

fn num(v: &Value, key: &str, lo: f32, hi: f32, d: f32) -> f32 {
    v.get(key).and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite()).map_or(d, |x| x.clamp(lo, hi))
}

fn rgb(v: &Value, key: &str, d: [f32; 3]) -> [f32; 3] {
    match v.get(key).and_then(Value::as_array) {
        Some(a) if a.len() >= 3 => std::array::from_fn(|i| a[i].as_f64().map(|x| x as f32).filter(|x| x.is_finite()).map_or(d[i], |x| x.clamp(0.0, 4.0))),
        _ => d,
    }
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Settings {
    pub count: u32,
    /// 0 cluster, 1 orbital, 2 column, 3 cavern, 4 lattice.
    pub layout: u32,
    /// 0 sphere, 1 cube, 2 rounded box, 3 octahedron, 4 capsule, 5 torus.
    pub geometry: u32,
    pub roundness: f32,
    pub size: f32,
    pub variance: f32,
    pub tumble: f32,
    pub spread: f32,
    pub depth: f32,
    pub motion: f32,
    pub swirl: f32,
    pub pull: f32,
    pub chaos: f32,
    pub flow_scale: f32,
    pub damping: f32,
    pub separation: f32,
    /// Display colours (0..1).
    pub palette: [[f32; 3]; 4],
    pub color_cycle: f32,
    pub saturation: f32,
    pub brightness: f32,
    /// Shares of glass, chrome and lantern nodes (the rest lacquer).
    pub shares: [f32; 3],
    pub roughness: f32,
    pub metalness: f32,
    pub clearcoat: f32,
    pub opacity: f32,
    pub diffuse: f32,
    pub film: f32,
    pub lantern_glow: f32,
    /// 0 off, 1 lines, 2 tubes.
    pub connect: u32,
    pub reach: f32,
    pub links: u32,
    pub thickness: f32,
    pub edge_opacity: f32,
    /// 0 own colour, 1 from the endpoints, 2 a gradient.
    pub edge_mode: u32,
    pub edge_color: [f32; 3],
    pub edge_fade: f32,
    pub filament_glow: f32,
    pub chase: f32,
    pub chase_speed: f32,
    pub audio: f32,
    pub bass_pulse: f32,
    pub sparkle: f32,
    /// How brightly glass lets light through, and where the key light stands.
    pub glass_glow: f32,
    pub key: [f32; 3],
    /// The old camera when it spins about X or Z (degrees, degrees a second,
    /// distance): the producer moves it. `None`: the scene's camera.
    pub orbit: Option<([f32; 3], [f32; 3], f32)>,
    /// This frame's `[sustain, hit]`: smooth music's swell and surge, or the raw bands.
    pub bands: [f32; 2],
    pub rate: f32,
    pub motion_in: AudioMotion,
}

impl Settings {
    pub(crate) fn parse(v: &Value) -> Self {
        let pal = |key: &str, d: [f32; 3]| rgb(v, key, d);
        let shares = [num(v, "glass", 0.0, 1.0, 0.0), num(v, "chrome", 0.0, 1.0, 0.0), num(v, "lanterns", 0.0, 1.0, 0.0)];
        let orbit = v.get("orbit").filter(|o| o.is_object()).map(|o| {
            let three = |key: &str| -> [f32; 3] {
                let a = o.get(key).and_then(Value::as_array);
                std::array::from_fn(|i| a.and_then(|a| a.get(i)).and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite()).unwrap_or(0.0))
            };
            (three("angles"), three("spin"), num(o, "distance", 0.05, 100.0, 3.8))
        });
        Self {
            count: num(v, "count", 1.0, MAX_NODES as f32, 260.0).round() as u32,
            layout: num(v, "layout", 0.0, 4.0, 0.0).round() as u32,
            geometry: num(v, "geometry", 0.0, 5.0, 0.0).round() as u32,
            roundness: num(v, "roundness", 0.0, 1.0, 0.45),
            size: num(v, "size", 0.001, 1.0, 0.058),
            variance: num(v, "variance", 0.0, 1.0, 0.6),
            tumble: num(v, "tumble", 0.0, 8.0, 0.5),
            spread: num(v, "spread", 0.01, 16.0, 1.2),
            depth: num(v, "depth", 0.01, 16.0, 1.3),
            motion: num(v, "motion", 0.0, 4.0, 0.7),
            swirl: num(v, "swirl", -4.0, 4.0, 0.42),
            pull: num(v, "pull", -1.0, 2.0, 0.34),
            chaos: num(v, "chaos", 0.0, 4.0, 0.38),
            flow_scale: num(v, "flowScale", 0.0, 8.0, 1.15),
            damping: num(v, "damping", 0.0, 8.0, 1.55),
            separation: num(v, "separation", 0.0, 4.0, 0.65),
            palette: [
                pal("colorA", [0.27, 0.67, 1.0]),
                pal("colorB", [1.0, 0.31, 0.65]),
                pal("colorC", [1.0, 0.85, 0.37]),
                pal("colorD", [0.33, 1.0, 0.84]),
            ],
            color_cycle: num(v, "colorCycle", -2.0, 2.0, 0.018),
            saturation: num(v, "saturation", 0.0, 4.0, 1.3),
            brightness: num(v, "brightness", 0.0, 6.0, 1.08),
            shares,
            roughness: num(v, "roughness", 0.02, 1.0, 0.22),
            metalness: num(v, "metalness", 0.0, 1.0, 0.15),
            clearcoat: num(v, "clearCoat", 0.0, 1.0, 0.4),
            opacity: num(v, "opacity", 0.0, 1.0, 1.0),
            diffuse: num(v, "diffuse", 0.0, 4.0, 1.5),
            film: num(v, "film", 0.0, 1.0, 0.25),
            lantern_glow: num(v, "lanternGlow", 0.0, 40.0, 3.0),
            connect: num(v, "connect", 0.0, 2.0, 2.0).round() as u32,
            reach: num(v, "reach", 0.0, 8.0, 0.45),
            links: num(v, "links", 0.0, MAX_LINKS as f32, 4.0).round() as u32,
            thickness: num(v, "thickness", 0.0002, 0.2, 0.011),
            edge_opacity: num(v, "edgeOpacity", 0.0, 1.0, 0.7),
            edge_mode: num(v, "edgeMode", 0.0, 2.0, 2.0).round() as u32,
            edge_color: rgb(v, "edgeColor", [0.59, 0.8, 1.0]),
            edge_fade: num(v, "edgeFade", 0.0, 1.0, 0.55),
            filament_glow: num(v, "filamentGlow", 0.0, 40.0, 1.5),
            chase: num(v, "chase", 0.0, 4.0, 0.8),
            chase_speed: num(v, "chaseSpeed", 0.0, 8.0, 0.6),
            audio: num(v, "audio", 0.0, 4.0, 1.0),
            bass_pulse: num(v, "bassPulse", 0.0, 8.0, 1.05),
            sparkle: num(v, "sparkle", 0.0, 4.0, 0.32),
            glass_glow: num(v, "glassGlow", 0.0, 20.0, 1.0),
            key: match v.get("key").and_then(Value::as_array) {
                Some(a) if a.len() >= 3 => std::array::from_fn(|i| a[i].as_f64().map_or(0.0, |x| (x as f32).clamp(-100.0, 100.0))),
                _ => [-2.8, 4.7, -0.8],
            },
            orbit,
            bands: [0.0; 2],
            rate: 1.0,
            motion_in: AudioMotion::parse(v),
        }
        .heard()
    }

    fn heard(mut self) -> Self {
        if self.motion_in.active {
            self.bands = self.motion_in.bands();
            self.rate = self.motion_in.rate;
        }
        self
    }

    /// What decides the layout: a change re-lays the field.
    fn layout_key(&self) -> [u32; 10] {
        [self.count, self.layout, self.spread.to_bits(), self.depth.to_bits(), self.variance.to_bits(), self.separation.to_bits(),
         self.size.to_bits(), self.shares[0].to_bits(), self.shares[1].to_bits(), self.shares[2].to_bits()]
    }
}

fn hash(n: f64) -> f64 {
    let x = (n * 12.9898).sin() * 43758.5453;
    x - x.floor()
}

fn random_unit(a: f64, b: f64, c: f64) -> [f64; 3] {
    let theta = a * std::f64::consts::TAU;
    let z = b * 2.0 - 1.0;
    let r = (1.0 - z * z).max(0.0).sqrt();
    let squash = 0.72 + c * 0.36;
    [theta.cos() * r, z * squash, theta.sin() * r]
}

/// The field at rest: each node's home (spread and depth applied) and size
/// factor, its seeds and material; nodes sorted by material, and where each
/// material starts. The old instrument's layouts, with nodes pushed apart
/// until they no longer overlap (by Separation).
pub(crate) struct Field {
    pub homes: Vec<[f32; 4]>,
    pub seeds: Vec<[f32; 4]>,
    pub order: Vec<u32>,
    pub starts: [u32; 4],
}

pub(crate) fn lay_out(p: &Settings) -> Field {
    let n = p.count.clamp(1, MAX_NODES) as usize;
    let mut homes = Vec::with_capacity(n);
    let mut seeds = Vec::with_capacity(n);
    for i in 0..n {
        let fi = i as f64;
        let s1 = hash(fi * 17.13 + 9.7);
        let s2 = hash(fi * 43.91 + 2.3);
        let s3 = hash(fi * 71.17 + 5.9);
        let (x, y, z) = match p.layout {
            1 => {
                let ring = (i % 5) as f64;
                let a = fi / n as f64 * std::f64::consts::TAU * (2.5 + ring * 0.23) + s1 * std::f64::consts::TAU;
                let r = 0.24 + ring * 0.17 + s2 * 0.18;
                (a.cos() * r, (ring - 2.0) * 0.12 + (s2 - 0.5) * 0.18, a.sin() * r * (0.74 + s3 * 0.32))
            }
            2 => {
                let a = s1 * std::f64::consts::TAU;
                let r = s2.powf(0.65) * 0.52;
                (a.cos() * r, (fi / (n.max(2) - 1) as f64 - 0.5) * 1.8 + (s3 - 0.5) * 0.18, a.sin() * r * 0.7)
            }
            3 => {
                let d = random_unit(s1, s2, s3);
                let shell = 0.62 + s1.powi(2) * 0.3;
                (d[0] * shell, d[1] * shell * 0.72, d[2] * shell)
            }
            4 => {
                let side = ((n as f64).cbrt().ceil() as usize).max(2);
                let (ix, iy, iz) = (i % side, (i / side) % side, (i / (side * side)) % side);
                let step = 1.6 / (side - 1) as f64;
                (ix as f64 * step - 0.8 + (s1 - 0.5) * step * 0.22,
                 (iy as f64 * step - 0.8) * 0.78 + (s2 - 0.5) * step * 0.22,
                 iz as f64 * step - 0.8 + (s3 - 0.5) * step * 0.22)
            }
            _ => {
                let d = random_unit(s1, s2, s3);
                let r = hash(fi * 11.31 + 4.2).powf(0.42);
                (d[0] * r, d[1] * r * 0.76, d[2] * r)
            }
        };
        let factor = 0.55 + hash(fi * 29.71 + 1.1).powf(1.8) * (0.65 + p.variance as f64 * 1.75);
        homes.push([x as f32 * p.spread, y as f32 * p.spread, z as f32 * p.depth, factor as f32]);
        let pick = hash(fi * 91.7 + 3.3) as f32;
        let total = (p.shares[0] + p.shares[1] + p.shares[2]).max(1.0);
        let [glass, chrome, lantern] = p.shares.map(|s| s / total);
        let material = if pick < lantern { 3.0 } else if pick < lantern + chrome { 2.0 } else if pick < lantern + chrome + glass { 1.0 } else { 0.0 };
        seeds.push([hash(fi * 5.37 + 0.9) as f32, hash(fi * 8.19 + 3.1) as f32, hash(fi * 13.51 + 2.2) as f32, material]);
    }
    // Separation: push overlapping nodes apart, a few relaxing passes.
    if p.separation > 0.0 && p.layout != 4 {
        let gap = 1.0 + 0.8 * p.separation;
        for _ in 0..4 {
            for i in 0..n {
                for j in (i + 1)..n {
                    let d = [homes[j][0] - homes[i][0], homes[j][1] - homes[i][1], homes[j][2] - homes[i][2]];
                    let len = (d[0] * d[0] + d[1] * d[1] + d[2] * d[2]).sqrt();
                    let want = (homes[i][3] + homes[j][3]) * p.size * gap;
                    if len < want && len > 1e-6 {
                        let push = 0.5 * (want - len) / len * p.separation.min(1.0);
                        for (k, dk) in d.iter().enumerate() {
                            homes[i][k] -= dk * push;
                            homes[j][k] += dk * push;
                        }
                    }
                }
            }
        }
    }
    let mut order: Vec<u32> = (0..n as u32).collect();
    order.sort_by_key(|&i| seeds[i as usize][3] as u32);
    let mut starts = [0u32; 4];
    for (m, start) in starts.iter_mut().enumerate() {
        *start = order.iter().position(|&i| seeds[i as usize][3] as usize >= m).unwrap_or(n) as u32;
    }
    Field { homes, seeds, order, starts }
}

#[repr(C)]
#[derive(Clone, Copy, Default, bytemuck::Pod, bytemuck::Zeroable)]
struct Controls {
    a: [f32; 4],
    b: [f32; 4],
    c: [f32; 4],
    d: [f32; 4],
    e: [f32; 4],
    f: [f32; 4],
    g: [f32; 4],
    h: [f32; 4],
    i: [f32; 4],
    off: [u32; 4],
    eye: [f32; 4],
    key: [f32; 4],
    pal: [[f32; 4]; 4],
}

/// The field's clocks: its time (folded into a period) and the eased music.
#[derive(Clone, Debug, Default)]
pub(crate) struct Clock {
    last: Option<f32>,
    time: f64,
    pub swell: f32,
    pub pulse: f32,
}

impl Clock {
    /// Advance to `t` (s); returns the field's time. In a loop it is the
    /// time folded into the loop; live it runs at the music's rate.
    pub(crate) fn advance(&mut self, p: &Settings, t: f32, loop_period: f32) -> f32 {
        let dt = t - self.last.replace(t).unwrap_or(t);
        let step = if (0.0..=0.25).contains(&dt) { dt } else { 0.0 };
        let [sustain, hit] = p.bands;
        let rise = |cur: f32, target: f32, up: f32, down: f32| {
            let rate = if target > cur { up } else { down };
            cur + (target - cur) * (1.0 - (-rate * step).exp())
        };
        self.swell = rise(self.swell, (sustain * p.audio).clamp(0.0, 1.0), 6.0, 1.6);
        self.pulse = rise(self.pulse, (hit * p.audio).clamp(0.0, 1.0), 30.0, 4.0);
        if loop_period > 0.0 {
            self.time = super::loop_time(t, loop_period) as f64;
            return self.time as f32;
        }
        let rate = if p.motion_in.active { p.rate } else { 1.0 };
        self.time = (self.time + f64::from(step * rate)).rem_euclid(LIVE_PERIOD);
        self.time as f32
    }
}

/// The camera when the old instrument spun it about X or Z: on a sphere
/// round the origin (yaw, then pitch, then roll), as it drew it.
pub(crate) fn orbit_camera(angles: [f32; 3], spin: [f32; 3], distance: f32, t: f32, loop_period: f32) -> (Vec3, f32) {
    let lt = super::loop_time(t, loop_period);
    let a: [f32; 3] = std::array::from_fn(|i| angles[i].to_radians() + super::loop_freq(spin[i].to_radians(), loop_period) * lt);
    let (sx, cx) = a[0].sin_cos();
    let (sy, cy) = a[1].sin_cos();
    ([-cx * sy * distance, sx * distance, cx * cy * distance], -a[2])
}

fn storage(device: &wgpu::Device, label: &str, bytes: u64, usage: wgpu::BufferUsages) -> wgpu::Buffer {
    device.create_buffer(&wgpu::BufferDescriptor { label: Some(label), size: bytes.max(16), usage, mapped_at_creation: false })
}

fn bind(binding: u32, buffer: &wgpu::Buffer) -> wgpu::BindGroupEntry<'_> {
    wgpu::BindGroupEntry { binding, resource: buffer.as_entire_binding() }
}

fn mesh_indices(device: &wgpu::Device, label: &str, units: u32, cols: u32, rows: u32, verts: u32) -> wgpu::Buffer {
    use wgpu::util::DeviceExt;
    let mut list = Vec::with_capacity((units * (cols - 1) * (rows - 1) * 6) as usize);
    for unit in 0..units {
        let base = unit * verts;
        for r in 0..rows - 1 {
            for c in 0..cols - 1 {
                let a = base + r * cols + c;
                list.extend_from_slice(&[a, a + cols, a + 1, a + 1, a + cols, a + cols + 1]);
            }
        }
    }
    if list.is_empty() {
        list.push(0);
    }
    device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some(label), contents: bytemuck::cast_slice(&list), usage: wgpu::BufferUsages::INDEX })
}

/// Filament rings wrap round: the sixth side joins the first.
fn link_indices(device: &wgpu::Device, units: u32) -> wgpu::Buffer {
    use wgpu::util::DeviceExt;
    let mut list = Vec::with_capacity((units * LINK_INDICES) as usize);
    for unit in 0..units {
        let base = unit * LINK_VERTS;
        for r in 0..11 {
            for e in 0..6 {
                let a = base + r * 6 + e;
                let b = base + r * 6 + (e + 1) % 6;
                list.extend_from_slice(&[a, a + 6, b, b, a + 6, b + 6]);
            }
        }
    }
    if list.is_empty() {
        list.push(0);
    }
    device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("Node filament indices"), contents: bytemuck::cast_slice(&list), usage: wgpu::BufferUsages::INDEX })
}

/// GPU state sized for a field: rebuilt when the count or the material mix
/// changes, so a resized buffer never leaves a stale binding.
struct Buffers {
    nodes_cap: u32,
    link_cap: u32,
    homes: wgpu::Buffer,
    seeds: wgpu::Buffer,
    order: wgpu::Buffer,
    /// Lacquer, glass, chrome and lantern meshes, then the filaments.
    meshes: [GpuMesh; 5],
    /// One bind group a kernel (`KERNELS`).
    groups: Vec<wgpu::BindGroup>,
}

/// Each kernel and the bindings it uses. Every kernel has its own layout so
/// no stage binds more than the render core's 8 storage buffers
/// (`gpu/device.rs` asks for the wgpu defaults): shape writes all four
/// node meshes and reads the sorted order and the node state, which is 8.
const KERNELS: [(&str, &[u32]); 4] = [
    ("place", &[0, 1, 2, 4, 5, 6]),
    ("connect", &[0, 4, 7]),
    ("shape", &[0, 3, 4, 5, 6, 8, 9, 10, 11]),
    ("tubes", &[0, 4, 5, 7, 12]),
];

pub(crate) struct Engine {
    /// Per kernel, in `KERNELS` order.
    layouts: Vec<wgpu::BindGroupLayout>,
    pipelines: Vec<wgpu::ComputePipeline>,
    controls: wgpu::Buffer,
    nodes: wgpu::Buffer,
    tints: wgpu::Buffer,
    spins: wgpu::Buffer,
    links: wgpu::Buffer,
    buffers: Option<Buffers>,
    key: Option<[u32; 10]>,
    clock: Clock,
    /// Sorted-slot starts and node count of the field on the GPU.
    starts: [u32; 4],
    count: u32,
    per: u32,
}

impl Engine {
    pub(crate) fn new(device: &wgpu::Device) -> Self {
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("Volumetric Nodes"), source: wgpu::ShaderSource::Wgsl(SOURCE.into()) });
        let entry = |binding: u32, ty: wgpu::BufferBindingType| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::COMPUTE,
            ty: wgpu::BindingType::Buffer { ty, has_dynamic_offset: false, min_binding_size: None },
            count: None,
        };
        let ty = |binding: u32| match binding {
            0 => wgpu::BufferBindingType::Uniform,
            1..=3 => wgpu::BufferBindingType::Storage { read_only: true },
            _ => wgpu::BufferBindingType::Storage { read_only: false },
        };
        let layouts: Vec<_> = KERNELS.iter().map(|(name, bindings)| {
            let entries: Vec<_> = bindings.iter().map(|&b| entry(b, ty(b))).collect();
            device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some(name), entries: &entries })
        }).collect();
        let pipelines = KERNELS.iter().zip(&layouts).map(|((name, _), layout)| {
            let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some("Volumetric Nodes"), bind_group_layouts: &[Some(layout)], immediate_size: 0 });
            device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: Some("Volumetric Nodes"),
                layout: Some(&pipeline_layout),
                module: &module,
                entry_point: Some(name),
                compilation_options: Default::default(),
                cache: None,
            })
        }).collect();
        let rw = wgpu::BufferUsages::STORAGE;
        let n = u64::from(MAX_NODES);
        Self {
            layouts,
            pipelines,
            controls: device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("Volumetric Nodes controls"),
                size: std::mem::size_of::<Controls>() as u64,
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            }),
            nodes: storage(device, "Nodes", n * 16, rw),
            tints: storage(device, "Node tints", n * 16, rw),
            spins: storage(device, "Node spins", n * 16, rw),
            links: storage(device, "Node links", n * u64::from(MAX_LINKS) * 4, rw),
            buffers: None,
            key: None,
            clock: Clock::default(),
            starts: [0; 4],
            count: 0,
            per: 0,
        }
    }

    fn rebuild(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, p: &Settings) {
        let field = lay_out(p);
        let n = field.homes.len() as u32;
        let per_material: [u32; 4] = std::array::from_fn(|m| {
            let end = if m == 3 { n } else { field.starts[m + 1] };
            end - field.starts[m]
        });
        let links = n * MAX_LINKS;
        // Grow-only capacities, rounded, so slider drags rarely reallocate.
        let fits = self.buffers.as_ref().is_some_and(|b| b.nodes_cap >= n && b.link_cap >= links);
        let vertex_usage = wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_SRC;
        if !fits {
            let nodes_cap = n.next_multiple_of(64).min(MAX_NODES).max(n);
            let link_cap = nodes_cap * MAX_LINKS;
            let index = |label: &str| mesh_indices(device, label, nodes_cap, 17, 13, NODE_VERTS);
            let node_mesh = |label: &str| GpuMesh {
                vertices: storage(device, label, u64::from(nodes_cap * NODE_VERTS) * VERTEX_BYTES, vertex_usage),
                indices: index(label),
                index_count: 0,
                generation: 0,
            };
            let meshes = [
                node_mesh("Lacquer nodes"),
                node_mesh("Glass nodes"),
                node_mesh("Chrome nodes"),
                node_mesh("Lantern nodes"),
                GpuMesh {
                    vertices: storage(device, "Node filaments", u64::from(link_cap * LINK_VERTS) * VERTEX_BYTES, vertex_usage),
                    indices: link_indices(device, link_cap),
                    index_count: 0,
                    generation: 0,
                },
            ];
            let homes = storage(device, "Node homes", u64::from(nodes_cap) * 16, wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST);
            let seeds = storage(device, "Node seeds", u64::from(nodes_cap) * 16, wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST);
            let order = storage(device, "Node order", u64::from(nodes_cap) * 4, wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST);
            let buffer = |binding: u32| match binding {
                0 => &self.controls,
                1 => &homes,
                2 => &seeds,
                3 => &order,
                4 => &self.nodes,
                5 => &self.tints,
                6 => &self.spins,
                7 => &self.links,
                b => &meshes[(b - 8) as usize].vertices,
            };
            let groups = KERNELS.iter().zip(&self.layouts).map(|((name, bindings), layout)| device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some(name),
                layout,
                entries: &bindings.iter().map(|&b| bind(b, buffer(b))).collect::<Vec<_>>(),
            })).collect();
            self.buffers = Some(Buffers { nodes_cap, link_cap, homes, seeds, order, meshes, groups });
        }
        let b = self.buffers.as_mut().expect("node buffers");
        queue.write_buffer(&b.homes, 0, bytemuck::cast_slice(&field.homes));
        queue.write_buffer(&b.seeds, 0, bytemuck::cast_slice(&field.seeds));
        queue.write_buffer(&b.order, 0, bytemuck::cast_slice(&field.order));
        for (m, mesh) in b.meshes.iter_mut().take(4).enumerate() {
            mesh.index_count = per_material[m] * NODE_INDICES;
            mesh.bump_topology();
        }
        self.starts = field.starts;
        self.count = n;
    }

    /// Run the clocks and write this frame's field. Returns the camera when
    /// the producer moves it (an old spin about X or Z).
    pub(crate) fn update(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, encoder: &mut wgpu::CommandEncoder, p: &Settings, t: f32, loop_period: f32, eye: Vec3) -> Option<(Vec3, f32)> {
        let moved = p.orbit.map(|(angles, spin, distance)| orbit_camera(angles, spin, distance, t, loop_period));
        let eye = moved.map_or(eye, |(position, _)| position);
        let key = p.layout_key();
        if self.key != Some(key) || self.buffers.is_none() {
            self.rebuild(device, queue, p);
            self.key = Some(key);
        }
        let time = self.clock.advance(p, t, loop_period);
        let per = if p.connect == 0 { 0 } else { p.links.min(MAX_LINKS) };
        let b = self.buffers.as_mut().expect("node buffers");
        let links_drawn = self.count * per;
        let filaments = &mut b.meshes[4];
        let want = links_drawn * LINK_INDICES;
        if filaments.index_count != want {
            filaments.index_count = want;
            filaments.bump_topology();
        }
        self.per = per;
        let opacity_scale = (0.32 + 0.68 * p.opacity) * (p.diffuse / 1.5).min(1.4);
        let pal = p.palette.map(|c| [c[0], c[1], c[2], 1.0]);
        let controls = Controls {
            a: [self.count as f32, per as f32, p.reach, time],
            b: [loop_period.max(0.0), p.layout as f32, p.geometry as f32, p.roundness],
            c: [p.size, p.tumble, p.spread, p.depth],
            d: [p.motion, p.swirl, p.pull, p.chaos],
            e: [p.flow_scale, p.damping, self.clock.swell, self.clock.pulse],
            f: [p.color_cycle, p.saturation, p.brightness, opacity_scale],
            g: [p.thickness, p.connect as f32, p.edge_mode as f32, p.edge_fade],
            h: [p.edge_color[0], p.edge_color[1], p.edge_color[2], p.chase],
            i: [p.chase_speed, p.sparkle, p.bass_pulse, p.sparkle],
            off: self.starts,
            eye: [eye[0], eye[1], eye[2], 0.0],
            key: [p.key[0], p.key[1], p.key[2], 0.0],
            pal,
        };
        queue.write_buffer(&self.controls, 0, bytemuck::bytes_of(&controls));
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Volumetric Nodes"), timestamp_writes: None });
        let mut run = |k: usize, groups: u32| {
            pass.set_pipeline(&self.pipelines[k]);
            pass.set_bind_group(0, &b.groups[k], &[]);
            pass.dispatch_workgroups(groups, 1, 1);
        };
        run(0, self.count.div_ceil(64));
        if per > 0 {
            run(1, self.count.div_ceil(64));
        }
        run(2, self.count);
        if per > 0 {
            run(3, links_drawn.div_ceil(64));
        }
        drop(pass);
        moved
    }

    /// The meshes to draw: lacquer, glass and chrome nodes in their own
    /// colours, lanterns and filaments glowing theirs.
    pub(crate) fn draws(&self, p: &Settings) -> Vec<MeshDraw<'_>> {
        let Some(b) = self.buffers.as_ref() else { return Vec::new() };
        let own = Some(ModelLook { mode: 0, ..Default::default() });
        let id = super::camera::IDENTITY;
        let clear = 1.0 - p.opacity;
        let hit = self.clock.pulse * p.sparkle;
        let base = Material { albedo: [0.8; 3], roughness: 0.3, metallic: 0.0, emissive: [0.0; 3], clearcoat: 0.0, fade: 0.0, finish: Finish::NONE };
        let tube = p.connect == 2;
        let glow = p.filament_glow * p.edge_opacity * 4.0;
        let list = [
            (Material { roughness: p.roughness + (0.03 - p.roughness) * clear, metallic: p.metalness, clearcoat: p.clearcoat + (1.0 - p.clearcoat) * clear, ..base }, own, true),
            (Material { albedo: [0.025; 3], roughness: 0.03, metallic: 0.0, clearcoat: 1.0, emissive: [p.glass_glow * 2.2; 3],
                finish: Finish { iridescence: p.film, film_thickness_nm: 420.0, film_ior: 1.45, ..Finish::NONE }, ..base }, None, true),
            (Material { roughness: 0.05 + 0.25 * p.roughness, metallic: 1.0, clearcoat: 0.3, ..base }, own, true),
            (Material { albedo: [0.85; 3], roughness: 0.42, emissive: [p.lantern_glow * 2.4 * (1.0 + 1.5 * hit); 3], ..base }, None, false),
            (Material { albedo: if tube { [0.05; 3] } else { [0.02; 3] }, roughness: if tube { 0.08 } else { 0.5 }, metallic: if tube { 0.4 } else { 0.0 },
                clearcoat: if tube { 1.0 } else { 0.0 }, emissive: [glow; 3], ..base }, None, tube),
        ];
        b.meshes.iter().zip(list).filter(|(mesh, _)| mesh.index_count > 0)
            .map(|(mesh, (material, look, casts_shadow))| MeshDraw { mesh, model: id, prev_model: id, material, casts_shadow, look, texture: None })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Perfect Loop: every vertex of every mesh at `t = L` is where it was at `t = 0`.
    #[test]
    fn nodes_loop_closure_returns_to_frame_zero() {
        let Some(gpu) = super::super::test_gpu() else { return };
        let p = Settings::parse(&serde_json::json!({ "count": 180, "glass": 0.3, "chrome": 0.2, "lanterns": 0.1, "layout": 2, "colorCycle": 0.05,
            "orbit": { "angles": [10.0, 0.0, 0.0], "spin": [2.0, 3.0, 1.0], "distance": 3.8 } }));
        let period = 3.0;
        let mut engine = Engine::new(&gpu.device);
        let read = |buffer: &wgpu::Buffer| -> Vec<f32> {
            let staging = gpu.device.create_buffer(&wgpu::BufferDescriptor { label: None, size: buffer.size(), usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
            let mut e = gpu.device.create_command_encoder(&Default::default());
            e.copy_buffer_to_buffer(buffer, 0, &staging, 0, buffer.size());
            gpu.queue.submit([e.finish()]);
            staging.slice(..).map_async(wgpu::MapMode::Read, |_| {});
            let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
            let v = bytemuck::cast_slice::<u8, f32>(&staging.slice(..).get_mapped_range().unwrap()).to_vec();
            v
        };
        let n = (period * 60.0) as i32;
        let mut head = Vec::new();
        let mut tail = Vec::new();
        for k in -n..=n {
            let t = k as f32 / 60.0;
            let mut e = gpu.device.create_command_encoder(&Default::default());
            engine.update(&gpu.device, &gpu.queue, &mut e, &p, t, period, [0.0, 0.66, 3.7]);
            gpu.queue.submit([e.finish()]);
            if k == 0 || k == n {
                let b = engine.buffers.as_ref().unwrap();
                let all: Vec<Vec<f32>> = b.meshes.iter().map(|m| if m.index_count == 0 { Vec::new() } else { read(&m.vertices) }).collect();
                if k == 0 { head = all } else { tail = all }
            }
        }
        let mut worst = 0f32;
        for (a, b) in head.iter().zip(&tail) {
            for (i, (x, y)) in a.iter().zip(b).enumerate() {
                if i % 8 == 3 || i % 8 == 7 { continue; }
                worst = worst.max((x - y).abs());
            }
        }
        assert!(worst < 2e-3, "loop seam {worst}");
    }

    /// The app's device (8 storage buffers a stage, `gpu/device.rs`): every
    /// kernel's layout, pipeline and bind group is valid and a frame runs
    /// with links, all four materials and filaments.
    #[test]
    fn nodes_build_and_run_on_the_render_cores_limits() {
        let Some(gpu) = super::super::test_gpu_core_limits() else { return };
        assert_eq!(gpu.device.limits().max_storage_buffers_per_shader_stage, wgpu::Limits::default().max_storage_buffers_per_shader_stage);
        for (name, bindings) in KERNELS {
            let storage = bindings.iter().filter(|&&b| b != 0).count() as u32;
            assert!(storage <= gpu.device.limits().max_storage_buffers_per_shader_stage, "{name} binds {storage} storage buffers");
        }
        let scope = gpu.device.push_error_scope(wgpu::ErrorFilter::Validation);
        let mut engine = Engine::new(&gpu.device);
        let p = Settings::parse(&serde_json::json!({ "count": 120, "glass": 0.3, "chrome": 0.2, "lanterns": 0.1, "connect": 2, "links": 4 }));
        for k in 0..3 {
            let mut e = gpu.device.create_command_encoder(&Default::default());
            engine.update(&gpu.device, &gpu.queue, &mut e, &p, k as f32 / 60.0, 0.0, [0.0, 0.66, 3.7]);
            gpu.queue.submit([e.finish()]);
        }
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
        let scoped = pollster::block_on(scope.pop());
        assert!(scoped.is_none(), "validation error: {scoped:?}");
        assert!(gpu.errors.lock().unwrap().is_empty(), "GPU errors: {:?}", gpu.errors.lock().unwrap().first());
        assert!(engine.buffers.as_ref().unwrap().meshes[4].index_count > 0, "filaments drawn");
    }

    #[test]
    fn nodes_shader_validates() {
        let module = naga::front::wgsl::parse_str(SOURCE).unwrap_or_else(|e| panic!("{}", e.emit_to_string(SOURCE)));
        naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::empty())
            .validate(&module)
            .unwrap();
    }

    #[test]
    fn nodes_layout_sorts_materials_and_separates() {
        let mut p = Settings::parse(&serde_json::json!({ "count": 300, "glass": 0.3, "chrome": 0.2, "lanterns": 0.1 }));
        let field = lay_out(&p);
        assert_eq!(field.order.len(), 300);
        assert_eq!(field.starts[0], 0);
        assert!(field.starts[1] <= field.starts[2] && field.starts[2] <= field.starts[3] && field.starts[3] <= 300);
        for (slot, &i) in field.order.iter().enumerate() {
            let m = field.seeds[i as usize][3] as u32;
            assert!(slot as u32 >= field.starts[m as usize]);
        }
        // Every material is present at these shares.
        assert!(field.starts[1] > 0 && field.starts[2] > field.starts[1] && field.starts[3] > field.starts[2] && field.starts[3] < 300);
        // Separation leaves fewer overlaps than none.
        let overlaps = |f: &Field, size: f32| {
            let mut n = 0;
            for i in 0..f.homes.len() {
                for j in (i + 1)..f.homes.len() {
                    let (a, b) = (f.homes[i], f.homes[j]);
                    let d = ((a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2) + (a[2] - b[2]).powi(2)).sqrt();
                    if d < (a[3] + b[3]) * size { n += 1; }
                }
            }
            n
        };
        let apart = overlaps(&field, p.size);
        p.separation = 0.0;
        let together = overlaps(&lay_out(&p), p.size);
        assert!(apart < together, "{apart} vs {together}");
    }

    #[test]
    fn nodes_clock_closes_a_loop_and_wraps_live_on_harmonics() {
        let p = Settings::parse(&serde_json::json!({}));
        let mut c = Clock::default();
        assert_eq!(c.advance(&p, 12.0, 8.0), 4.0);
        assert_eq!(c.advance(&p, 16.0, 8.0), 0.0);
        let mut live = Clock::default();
        let mut t = 0.0;
        for _ in 0..100 {
            t += 0.2;
            live.advance(&p, t, 0.0);
        }
        // The first frame only starts the clock.
        assert!((live.time - 19.8).abs() < 1e-3);
        // The orbit camera comes back to the same place after a loop.
        let a = orbit_camera([10.0, 0.0, 0.0], [3.0, 4.0, 1.0], 3.8, 0.0, 12.0);
        let b = orbit_camera([10.0, 0.0, 0.0], [3.0, 4.0, 1.0], 3.8, 12.0, 12.0);
        for k in 0..3 { assert!((a.0[k] - b.0[k]).abs() < 1e-4); }
        // At rest: above the field by the pitch, on +Z.
        let (pos, roll) = orbit_camera([10.0, 0.0, 0.0], [0.0; 3], 3.8, 0.0, 0.0);
        assert!((pos[1] - 3.8 * 10f32.to_radians().sin()).abs() < 1e-5 && pos[2] > 3.0 && roll == 0.0);
    }
}
