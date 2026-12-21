//! Planet: a world traced per pixel (`planet.wgsl`) into the forge's HDR
//! target with its depth and motion, so bloom, streak, dispersion, focus,
//! temporal AA and the resolution governor finish it like any other scene.
//!
//! The app describes the world (`src/lib/forge/planetScene.ts`); here its
//! clocks run. Live, the spin, the weather and the moons integrate their
//! rates (at the music's rate when Music motion is on). In a Perfect Loop
//! export the turns snap to whole turns per loop and the weather evolves
//! round a closed circle, so the last frame meets the first exactly.

use serde_json::Value;

use super::gbuffer::{DEPTH_FORMAT, HDR_FORMAT, VELOCITY_FORMAT};
use super::kinetic::AudioMotion;

const SHADER_BODY: &str = include_str!("planet.wgsl");

pub(crate) fn shader_source() -> String {
    format!("{}\n{}", super::FRAME_PRELUDE, SHADER_BODY)
}

fn num(v: &Value, key: &str, lo: f32, hi: f32, d: f32) -> f32 {
    v.get(key).and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite()).map_or(d, |x| x.clamp(lo, hi))
}

fn rgb(v: &Value, key: &str, d: [f32; 3]) -> [f32; 3] {
    match v.get(key).and_then(Value::as_array) {
        Some(a) if a.len() >= 3 => std::array::from_fn(|i| a[i].as_f64().map(|x| x as f32).filter(|x| x.is_finite()).map_or(d[i], |x| x.clamp(0.0, 64.0))),
        _ => d,
    }
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Settings {
    /// 0 earth, 1 mars, 2 jupiter, 3 saturn, 4 ember, 5 glacier.
    pub family: u32,
    pub center: [f32; 3],
    /// Spin (rad/s) and its offset (rad); axial tilt (rad).
    pub spin: f32,
    pub spin_offset: f32,
    pub tilt: f32,
    /// Unit direction to the sun, its colour and radiance, and how much of its disc shows.
    pub sun: [f32; 3],
    pub sun_color: [f32; 3],
    pub sun_power: f32,
    pub sun_disc: f32,
    pub emission: f32,
    pub outer_glow: f32,
    pub stars: f32,
    pub nebula: f32,
    pub nebula_a: [f32; 3],
    pub nebula_b: [f32; 3],
    pub milky_way: f32,
    pub land: [f32; 3],
    pub shore: [f32; 3],
    pub shore_intensity: f32,
    pub shore_width: f32,
    pub ocean: [f32; 3],
    pub gloss: f32,
    pub cloud: [f32; 3],
    pub coverage: f32,
    pub thickness: f32,
    /// Weather drift and evolution, rad/s of the cloud layer against the ground.
    pub cloud_speed: f32,
    pub storms: f32,
    pub cloud_shadow: f32,
    pub lightning: f32,
    pub atmo: [f32; 3],
    pub atmo_height: f32,
    pub atmo_glow: f32,
    pub aurora: f32,
    pub aurora_color: [f32; 3],
    pub aurora_height: f32,
    pub city: f32,
    pub city_color: [f32; 3],
    pub ring: [f32; 4],
    pub ring_color: [f32; 3],
    pub moons: u32,
    pub moon_size: f32,
    pub moon_distance: f32,
    /// Orbit rate of the nearest moon, rad/s (outer ones slower).
    pub moon_speed: f32,
    pub moon_color: [f32; 3],
    /// How strongly the music moves it (raw bands or smooth music).
    pub audio: f32,
    /// This frame's `[sustain, hit]`: the smooth music's swell and surge, or the raw bands.
    pub bands: [f32; 2],
    /// The music's rate against normal time (1 = as authored).
    pub rate: f32,
    pub motion: AudioMotion,
}

impl Settings {
    pub(crate) fn parse(v: &Value) -> Self {
        let sun = match v.get("sun").and_then(Value::as_array) {
            Some(a) if a.len() >= 3 => std::array::from_fn(|i| a[i].as_f64().map(|x| x as f32).filter(|x| x.is_finite()).unwrap_or(0.0)),
            _ => [-0.68, 0.26, -0.68],
        };
        let len = (sun[0] * sun[0] + sun[1] * sun[1] + sun[2] * sun[2]).sqrt().max(1e-4);
        Self {
            family: num(v, "family", 0.0, 5.0, 0.0).round() as u32,
            center: match v.get("center").and_then(Value::as_array) {
                Some(a) if a.len() >= 3 => std::array::from_fn(|i| a[i].as_f64().map_or(0.0, |x| (x as f32).clamp(-32.0, 32.0))),
                _ => [0.0; 3],
            },
            spin: num(v, "spin", -10.0, 10.0, 0.07),
            spin_offset: num(v, "spinOffset", -100.0, 100.0, 0.0),
            tilt: num(v, "tilt", -1.6, 1.6, 0.0),
            sun: [sun[0] / len, sun[1] / len, sun[2] / len],
            sun_color: rgb(v, "sunColor", [1.0, 0.96, 0.9]),
            sun_power: num(v, "sunPower", 0.0, 64.0, 2.4),
            sun_disc: num(v, "sunDisc", 0.0, 1.0, 1.0),
            emission: num(v, "emission", 0.0, 16.0, 0.35),
            outer_glow: num(v, "outerGlow", 0.0, 16.0, 0.0),
            stars: num(v, "stars", 0.0, 8.0, 1.0),
            nebula: num(v, "nebula", 0.0, 4.0, 0.4),
            nebula_a: rgb(v, "nebulaA", [0.35, 0.12, 0.55]),
            nebula_b: rgb(v, "nebulaB", [0.1, 0.45, 0.6]),
            milky_way: num(v, "milkyWay", 0.0, 4.0, 1.0),
            land: rgb(v, "land", [0.15, 0.42, 0.06]),
            shore: rgb(v, "shore", [0.05, 0.8, 0.72]),
            shore_intensity: num(v, "shoreIntensity", 0.0, 32.0, 1.6),
            shore_width: num(v, "shoreWidth", 0.0, 4.0, 0.04),
            ocean: rgb(v, "ocean", [0.01, 0.05, 0.16]),
            gloss: num(v, "gloss", 0.0, 1.0, 0.7),
            cloud: rgb(v, "cloud", [1.0, 1.0, 1.0]),
            coverage: num(v, "coverage", 0.0, 1.0, 0.65),
            thickness: num(v, "thickness", 0.0, 16.0, 1.8),
            cloud_speed: num(v, "cloudSpeed", 0.0, 2.0, 0.03),
            storms: num(v, "storms", 0.0, 2.0, 0.5),
            cloud_shadow: num(v, "cloudShadow", 0.0, 1.0, 0.7),
            lightning: num(v, "lightning", 0.0, 4.0, 1.0),
            atmo: rgb(v, "atmosphere", [1.0, 1.0, 1.0]),
            atmo_height: num(v, "atmosphereHeight", 0.0, 4.0, 0.06),
            atmo_glow: num(v, "atmosphereGlow", 0.0, 8.0, 1.0),
            aurora: num(v, "aurora", 0.0, 8.0, 0.8),
            aurora_color: rgb(v, "auroraColor", [0.1, 1.0, 0.45]),
            aurora_height: num(v, "auroraHeight", 0.005, 1.0, 0.05),
            city: num(v, "cityLights", 0.0, 8.0, 1.0),
            city_color: rgb(v, "cityColor", [1.0, 0.62, 0.26]),
            ring: [
                num(v, "ringInner", 0.0, 16.0, 1.25),
                num(v, "ringOuter", 0.0, 32.0, 2.3),
                num(v, "ringOpacity", 0.0, 1.0, 0.0),
                num(v, "ringDetail", 0.0, 4.0, 1.0),
            ],
            ring_color: rgb(v, "ringColor", [1.0, 1.0, 1.0]),
            moons: num(v, "moons", 0.0, 3.0, 0.0).round() as u32,
            moon_size: num(v, "moonSize", 0.02, 0.6, 0.18),
            moon_distance: num(v, "moonDistance", 1.3, 12.0, 3.2),
            moon_speed: num(v, "moonSpeed", -4.0, 4.0, 0.12),
            moon_color: rgb(v, "moonColor", [0.62, 0.6, 0.58]),
            audio: num(v, "audio", 0.0, 4.0, 1.0),
            bands: [0.0; 2],
            rate: 1.0,
            motion: AudioMotion::parse(v),
        }
        .heard()
    }

    /// Smooth music stands in for the bands from the start (the layer's
    /// `hear` sets the same each frame, and the raw bands without it).
    fn heard(mut self) -> Self {
        if self.motion.active {
            self.bands = self.motion.bands();
            self.rate = self.motion.rate;
        }
        self
    }
}

#[repr(C)]
#[derive(Clone, Copy, Default, bytemuck::Pod, bytemuck::Zeroable)]
struct Uniform {
    center: [f32; 4],
    spin: [f32; 4],
    sun: [f32; 4],
    sun_color: [f32; 4],
    look: [f32; 4],
    land: [f32; 4],
    shore: [f32; 4],
    ocean: [f32; 4],
    cloud: [f32; 4],
    cloud2: [f32; 4],
    atmo: [f32; 4],
    atmo2: [f32; 4],
    aurora: [f32; 4],
    city: [f32; 4],
    ring: [f32; 4],
    ring2: [f32; 4],
    moons: [[f32; 4]; 3],
    moon_color: [f32; 4],
    nebula_a: [f32; 4],
    nebula_b: [f32; 4],
    clock: [f32; 4],
    evolve: [f32; 4],
}

/// The world's clocks: integrated live, closed over the loop in an export.
#[derive(Clone, Debug, Default)]
pub(crate) struct Clock {
    last: Option<f32>,
    spin: f32,
    drift: f32,
    evolve: f32,
    orbit: f32,
    aurora: f32,
    /// Smoothed sustain and hit.
    swell: f32,
    pulse: f32,
    /// Lightning: hits so far (picks the cells) and seconds since the last.
    flashes: f32,
    flash_age: f32,
    held: bool,
}

/// Where the clocks stand this frame.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Phase {
    pub spin: f32,
    pub drift: f32,
    /// The weather's evolution as a point on a circle (closed in a loop).
    pub evolve: [f32; 2],
    /// Each moon's orbit angle.
    pub orbit: [f32; 3],
    pub aurora: f32,
}

impl Clock {
    /// Advance to `t` (s). `loop_period > 0`: every phase is a pure function
    /// of the time folded into the loop, so frame N lands on frame 0.
    pub(crate) fn advance(&mut self, p: &Settings, t: f32, loop_period: f32) -> Phase {
        let dt = t - self.last.replace(t).unwrap_or(t);
        let step = if (0.0..=0.25).contains(&dt) { dt } else { 0.0 };
        let [sustain, hit] = p.bands;
        let k = p.audio;
        // Smooth the music: a slow swell, a fast-attack, slower-release surge.
        let rise = |cur: f32, target: f32, up: f32, down: f32| {
            let rate = if target > cur { up } else { down };
            cur + (target - cur) * (1.0 - (-rate * step).exp())
        };
        self.swell = rise(self.swell, (sustain * k).clamp(0.0, 1.0), 2.5, 1.2);
        self.pulse = rise(self.pulse, (hit * k).clamp(0.0, 1.0), 30.0, 5.0);
        // A lightning strike per rising hit.
        let strike = hit * k;
        if strike > 0.45 && !self.held {
            self.held = true;
            self.flashes = (self.flashes + 1.0) % 997.0;
            self.flash_age = 0.0;
        } else if strike < 0.2 {
            self.held = false;
        }
        self.flash_age = (self.flash_age + step).min(30.0);
        let weather = p.cloud_speed;
        if loop_period > 0.0 {
            let lt = super::loop_time(t, loop_period);
            let spin = super::loop_freq(p.spin, loop_period) * lt;
            // The weather moves against the ground in whole turns, or not at all.
            let turns = (weather * loop_period / std::f32::consts::TAU).round();
            let drift = turns * std::f32::consts::TAU / loop_period * lt;
            // Evolution: a circle of the same arc length a live second covers.
            let w = std::f32::consts::TAU / loop_period;
            let radius = weather * 1.6 / w;
            let a = w * lt;
            *self = Self { last: Some(t), spin, drift, evolve: a, orbit: p.moon_speed * lt, aurora: super::loop_freq(0.35, loop_period) * lt, ..self.clone() };
            // Each moon in whole turns of its own (outer ones slower).
            let orbit = std::array::from_fn(|i| super::loop_freq(p.moon_speed / (1.0 + i as f32), loop_period) * lt);
            return Phase {
                spin: p.spin_offset + spin,
                drift,
                evolve: [radius * a.cos(), radius * a.sin()],
                orbit,
                aurora: self.aurora,
            };
        }
        let rate = if p.motion.active { p.rate } else { 1.0 };
        let tempo = rate * (1.0 + 0.6 * self.swell * k.min(1.0));
        self.spin = (self.spin + p.spin * rate * step) % std::f32::consts::TAU;
        self.drift = (self.drift + weather * rate * step) % std::f32::consts::TAU;
        self.evolve = (self.evolve + weather * 1.6 * tempo * step) % 1000.0;
        // Kept over six turns so every moon's share of it stays continuous.
        self.orbit = (self.orbit + p.moon_speed * rate * step) % (6.0 * std::f32::consts::TAU);
        self.aurora = (self.aurora + 0.35 * (1.0 + 2.0 * self.pulse) * step) % 1000.0;
        let orbit = std::array::from_fn(|i| self.orbit / (1.0 + i as f32));
        Phase { spin: p.spin_offset + self.spin, drift: self.drift, evolve: [self.evolve, self.evolve * 0.61], orbit, aurora: self.aurora }
    }
}

/// The moons' centres (world) and radii: inclined circles round the planet,
/// outer ones slower (Kepler-ish), each on its own phase.
pub(crate) fn moons(p: &Settings, orbit: [f32; 3]) -> [[f32; 4]; 3] {
    let mut out = [[0.0, 0.0, 0.0, 0.0]; 3];
    for (i, m) in out.iter_mut().enumerate().take(p.moons.min(3) as usize) {
        let fi = i as f32;
        let dist = p.moon_distance * (1.0 + 0.55 * fi);
        let phase = orbit[i] + fi * 2.1 + 0.6;
        let incl = 0.18 - 0.14 * fi;
        let (s, c) = phase.sin_cos();
        let local = [c * dist, s * dist * incl.sin(), s * dist * incl.cos()];
        // Into the tilted frame.
        let (ts, tc) = p.tilt.sin_cos();
        let x = tc * local[0] - ts * local[1];
        let y = ts * local[0] + tc * local[1];
        *m = [p.center[0] + x, p.center[1] + y, p.center[2] + local[2], p.moon_size * (1.0 - 0.25 * fi)];
    }
    out
}

/// Texels a side of the noise volume, and texels a lattice cell.
const NOISE_SIZE: u32 = 64;
const NOISE_CELL: u32 = 4;

fn f16_bits(x: f32) -> u16 {
    // Values in 0..1: normal halves, flushed below the smallest normal.
    if x <= 6.1e-5 {
        return 0;
    }
    let b = x.to_bits();
    let exp = ((b >> 23) & 0xff) as i32 - 127 + 15;
    let man = (b >> 13) & 0x3ff;
    ((exp.clamp(1, 30) as u32) << 10 | man) as u16
}

/// Tiling quintic value noise, period `NOISE_SIZE / NOISE_CELL` lattice cells.
pub(crate) fn noise_volume() -> Vec<u8> {
    let period = (NOISE_SIZE / NOISE_CELL) as i32;
    let hash = |x: i32, y: i32, z: i32| -> f32 {
        let (x, y, z) = (x.rem_euclid(period) as u32, y.rem_euclid(period) as u32, z.rem_euclid(period) as u32);
        let mut h = x.wrapping_mul(73856093) ^ y.wrapping_mul(19349663) ^ z.wrapping_mul(83492791);
        h = (h ^ (h >> 16)).wrapping_mul(0x7feb352d);
        h = (h ^ (h >> 15)).wrapping_mul(0x846ca68b);
        h ^= h >> 16;
        h as f32 / u32::MAX as f32
    };
    let fade = |t: f32| t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
    let lerp = |a: f32, b: f32, t: f32| a + (b - a) * t;
    let n = NOISE_SIZE as usize;
    let mut out = Vec::with_capacity(n * n * n * 2);
    for z in 0..n {
        for y in 0..n {
            for x in 0..n {
                let p = [x as f32 / NOISE_CELL as f32, y as f32 / NOISE_CELL as f32, z as f32 / NOISE_CELL as f32];
                let i = p.map(|v| v.floor() as i32);
                let f = [fade(p[0].fract()), fade(p[1].fract()), fade(p[2].fract())];
                let c = |dx, dy, dz| hash(i[0] + dx, i[1] + dy, i[2] + dz);
                let v = lerp(
                    lerp(lerp(c(0, 0, 0), c(1, 0, 0), f[0]), lerp(c(0, 1, 0), c(1, 1, 0), f[0]), f[1]),
                    lerp(lerp(c(0, 0, 1), c(1, 0, 1), f[0]), lerp(c(0, 1, 1), c(1, 1, 1), f[0]), f[1]),
                    f[2],
                );
                out.extend_from_slice(&f16_bits(v).to_le_bytes());
            }
        }
    }
    out
}

pub(crate) struct Engine {
    pipeline: wgpu::RenderPipeline,
    noise: wgpu::TextureView,
    sampler: wgpu::Sampler,
    layout: wgpu::BindGroupLayout,
    uniform: wgpu::Buffer,
    group: Option<(wgpu::Buffer, wgpu::BindGroup)>,
    clock: Clock,
}

impl Engine {
    pub(crate) fn new(device: &wgpu::Device, queue: &wgpu::Queue) -> Self {
        let frag = wgpu::ShaderStages::FRAGMENT;
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Planet"),
            entries: &[
                super::uniform_layout_entry(0, frag | wgpu::ShaderStages::VERTEX),
                super::uniform_layout_entry(1, frag),
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: frag,
                    ty: wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: true }, view_dimension: wgpu::TextureViewDimension::D3, multisampled: false },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry { binding: 3, visibility: frag, ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering), count: None },
            ],
        });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("Forge Planet"), source: wgpu::ShaderSource::Wgsl(shader_source().into()) });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some("Forge Planet"), bind_group_layouts: &[Some(&layout)], immediate_size: 0 });
        let target = |format| Some(wgpu::ColorTargetState { format, blend: None, write_mask: wgpu::ColorWrites::ALL });
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Forge Planet"),
            layout: Some(&pipeline_layout),
            vertex: wgpu::VertexState { module: &module, entry_point: Some("vs"), compilation_options: Default::default(), buffers: &[] },
            fragment: Some(wgpu::FragmentState {
                module: &module,
                entry_point: Some("fs"),
                compilation_options: Default::default(),
                targets: &[target(HDR_FORMAT), target(VELOCITY_FORMAT)],
            }),
            primitive: wgpu::PrimitiveState::default(),
            depth_stencil: Some(wgpu::DepthStencilState {
                format: DEPTH_FORMAT,
                depth_write_enabled: Some(true),
                depth_compare: Some(wgpu::CompareFunction::LessEqual),
                stencil: Default::default(),
                bias: Default::default(),
            }),
            multisample: Default::default(),
            multiview_mask: None,
            cache: None,
        });
        let uniform = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge Planet"),
            size: std::mem::size_of::<Uniform>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        Self { pipeline, noise: Self::noise(device, queue), sampler: device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("Forge Planet Noise"),
            address_mode_u: wgpu::AddressMode::Repeat,
            address_mode_v: wgpu::AddressMode::Repeat,
            address_mode_w: wgpu::AddressMode::Repeat,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        }), layout, uniform, group: None, clock: Clock::default() }
    }

    fn noise(device: &wgpu::Device, queue: &wgpu::Queue) -> wgpu::TextureView {
        let size = wgpu::Extent3d { width: NOISE_SIZE, height: NOISE_SIZE, depth_or_array_layers: NOISE_SIZE };
        let texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Forge Planet Noise"),
            size,
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D3,
            format: wgpu::TextureFormat::R16Float,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        });
        queue.write_texture(
            texture.as_image_copy(),
            &noise_volume(),
            wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(NOISE_SIZE * 2), rows_per_image: Some(NOISE_SIZE) },
            size,
        );
        texture.create_view(&Default::default())
    }

    /// This frame's world at `t` seconds.
    pub(crate) fn update(&mut self, queue: &wgpu::Queue, p: &Settings, t: f32, loop_period: f32) {
        let ph = self.clock.advance(p, t, loop_period);
        let c = &self.clock;
        let m = moons(p, ph.orbit);
        let rgb4 = |c: [f32; 3], w: f32| [c[0], c[1], c[2], w];
        let twinkle = if loop_period > 0.0 { std::f32::consts::TAU / loop_period } else { 1.3 };
        let u = Uniform {
            center: [p.center[0], p.center[1], p.center[2], 1.0],
            spin: [ph.spin, p.tilt, ph.drift, p.family as f32],
            sun: rgb4(p.sun, p.sun_power),
            sun_color: rgb4(p.sun_color, p.sun_disc),
            look: [p.emission * (1.0 + 0.6 * c.swell), p.outer_glow, p.stars, p.nebula],
            land: rgb4(p.land, p.shore_intensity),
            shore: rgb4(p.shore, p.shore_width),
            ocean: rgb4(p.ocean, p.gloss),
            cloud: rgb4(p.cloud, p.coverage),
            cloud2: [p.thickness, p.storms, p.cloud_shadow, p.lightning * p.audio.min(1.0)],
            atmo: rgb4(p.atmo, p.atmo_height),
            atmo2: [p.atmo_glow, p.aurora, p.city, p.milky_way],
            aurora: rgb4(p.aurora_color, p.aurora_height),
            city: rgb4(p.city_color, c.swell),
            ring: p.ring,
            ring2: rgb4(p.ring_color, c.pulse),
            moons: m,
            moon_color: rgb4(p.moon_color, if c.flashes > 0.0 { c.flash_age } else { 30.0 }),
            nebula_a: rgb4(p.nebula_a, ph.evolve[0] * 0.05),
            nebula_b: rgb4(p.nebula_b, ph.evolve[1] * 0.05),
            clock: [ph.aurora, twinkle, if loop_period > 0.0 { super::loop_time(t, loop_period) } else { t % 600.0 }, c.flashes],
            evolve: [ph.evolve[0], 0.37 * ph.evolve[1], ph.evolve[1], ph.evolve[0] * 2.0],
        };
        queue.write_buffer(&self.uniform, 0, bytemuck::bytes_of(&u));
    }

    /// Into the frame: after the surfaces, before the haze and the optics.
    pub(crate) fn encode(&mut self, device: &wgpu::Device, encoder: &mut wgpu::CommandEncoder, targets: &super::gbuffer::FrameTargets, frame: &wgpu::Buffer) {
        if self.group.as_ref().is_none_or(|(b, _)| b != frame) {
            let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("Forge Planet"),
                layout: &self.layout,
                entries: &[
                    wgpu::BindGroupEntry { binding: 0, resource: frame.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 1, resource: self.uniform.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::TextureView(&self.noise) },
                    wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::Sampler(&self.sampler) },
                ],
            });
            self.group = Some((frame.clone(), group));
        }
        let Some((_, group)) = self.group.as_ref() else { return };
        let load = wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store };
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("Forge Planet"),
            color_attachments: &[
                Some(wgpu::RenderPassColorAttachment { view: &targets.hdr_color.1, resolve_target: None, ops: load, depth_slice: None }),
                Some(wgpu::RenderPassColorAttachment { view: &targets.velocity.1, resolve_target: None, ops: load, depth_slice: None }),
            ],
            depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                view: &targets.depth.1,
                depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store }),
                stencil_ops: None,
            }),
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });
        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, group, &[]);
        pass.draw(0..3, 0..1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn planet_shader_validates() {
        let src = shader_source();
        let module = naga::front::wgsl::parse_str(&src).unwrap_or_else(|e| panic!("{}", e.emit_to_string(&src)));
        naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::empty())
            .validate(&module)
            .unwrap();
    }

    #[test]
    fn planet_loop_closes_exactly() {
        let p = Settings { moons: 2, ..Settings::parse(&serde_json::json!({ "spin": 0.07, "cloudSpeed": 0.03, "moonSpeed": 0.12 })) };
        let period = 12.0;
        let mut clock = Clock::default();
        let start = clock.advance(&p, 0.0, period);
        let mut last = start;
        let mut t = 0.0;
        while t < period - 1e-3 {
            t += 1.0 / 30.0;
            last = clock.advance(&p, t.min(period), period);
        }
        let close = |a: f32, b: f32| {
            let d = (a - b).rem_euclid(std::f32::consts::TAU);
            d.min(std::f32::consts::TAU - d) < 1e-3
        };
        assert!(close(start.spin, last.spin), "spin {} vs {}", start.spin, last.spin);
        assert!(close(start.drift, last.drift));
        assert!((start.evolve[0] - last.evolve[0]).abs() < 1e-3 && (start.evolve[1] - last.evolve[1]).abs() < 1e-3);
        let (a, b) = (moons(&p, start.orbit), moons(&p, last.orbit));
        for i in 0..3 {
            for k in 0..4 {
                assert!((a[i][k] - b[i][k]).abs() < 1e-3, "moon {i}: {:?} vs {:?}", a[i], b[i]);
            }
        }
    }

    #[test]
    fn planet_reads_its_description() {
        let p = Settings::parse(&serde_json::json!({ "family": 3, "ringOpacity": 0.9, "moons": 7, "sun": [0, 0, -2] }));
        assert_eq!(p.family, 3);
        assert_eq!(p.moons, 3);
        assert!((p.ring[2] - 0.9).abs() < 1e-6);
        assert_eq!(p.sun, [0.0, 0.0, -1.0]);
    }
}
