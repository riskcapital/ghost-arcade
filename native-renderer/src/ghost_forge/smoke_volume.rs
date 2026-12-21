//! Smoke volume (`kind: "smokeVolume"`): coloured smoke as a lit medium.
//!
//! A Stable-Fluids grid (32, 48 or 64 cells a side) fills a box in the
//! scene: velocity carried by itself and pushed by emitter splats, a lift,
//! wind and curl turbulence, made divergence-free by Jacobi pressure steps,
//! then premultiplied dye carried by it. Each frame every voxel is lit by the
//! forge's spots, through their shadow maps and through the smoke toward
//! them, and the volume is marched per pixel at half resolution, stopping
//! at the scene's depth, and laid over the lit frame before the haze, so
//! beams, mist, bloom and temporal AA finish it with everything else.

use serde_json::Value;

use super::gbuffer::{FrameTargets, HDR_FORMAT};
use super::kinetic::AudioMotion;
use super::{FRAME_PRELUDE, LIGHT_FNS};

pub(crate) const MAX_EMITTERS: usize = 8;
const SHADER: &str = include_str!("smoke_volume.wgsl");
const COMPOSITE: &str = r#"
@group(0) @binding(0) var half_tex: texture_2d<f32>;
@group(0) @binding(1) var half_smp: sampler;
struct FullOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex
fn vs_over(@builtin(vertex_index) v: u32) -> FullOut {
    let p = vec2f(f32((v << 1u) & 2u), f32(v & 2u));
    var out: FullOut;
    out.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0);
    out.uv = vec2f(p.x, 1.0 - p.y);
    return out;
}
@fragment
fn fs_over(in: FullOut) -> @location(0) vec4f {
    return textureSampleLevel(half_tex, half_smp, in.uv, 0.0);
}
"#;

fn f(v: &Value, key: &str, lo: f32, hi: f32, d: f32) -> f32 {
    v.get(key).and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite()).map_or(d, |x| x.clamp(lo, hi))
}
fn arr<const N: usize>(v: &Value, key: &str, d: [f32; N]) -> [f32; N] {
    let mut out = d;
    if let Some(a) = v.get(key).and_then(Value::as_array) {
        for (k, x) in a.iter().take(N).enumerate() {
            if let Some(x) = x.as_f64().map(|x| x as f32).filter(|x| x.is_finite()) {
                out[k] = x.clamp(-1e4, 1e4);
            }
        }
    }
    out
}

/// One splat source: where (uv in the box), its colour (linear), how much
/// smoke and which way it blows (uv a second).
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Emitter {
    pub(crate) at: [f32; 3],
    pub(crate) color: [f32; 3],
    pub(crate) strength: f32,
    pub(crate) velocity: [f32; 3],
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Settings {
    /// Cells a side.
    pub(crate) grid: u32,
    /// The box: centre and half extents (world).
    pub(crate) center: [f32; 3],
    pub(crate) half: [f32; 3],
    pub(crate) emitters: Vec<Emitter>,
    /// Splat radius (uv), splats a second (60 = every frame).
    pub(crate) radius: f32,
    pub(crate) rate: f32,
    /// Persistence of velocity and density over a 60 Hz frame.
    pub(crate) velocity_decay: f32,
    pub(crate) density_decay: f32,
    /// Lift per unit density, wind (uv/s²), turbulence strength, scale and evolution.
    pub(crate) lift: f32,
    pub(crate) wind: [f32; 3],
    pub(crate) turbulence: [f32; 3],
    /// Extinction per world unit at density 1, emission, shadow steps and step (world).
    pub(crate) density: f32,
    pub(crate) emission: f32,
    pub(crate) shadow_steps: u32,
    pub(crate) shadow_step: f32,
    pub(crate) ambient: f32,
    pub(crate) ambient_color: [f32; 3],
    pub(crate) scatter: f32,
    /// The wisps' frequency (per world unit) finer than the grid, and how
    /// far they eat into thin smoke (0 = none, 1 = thin smoke is all wisps).
    pub(crate) detail: f32,
    pub(crate) erosion: f32,
    /// How many of the scene's lights light it.
    pub(crate) lights: u32,
    /// Music: how much a hit bursts the splats, and the hold toward the centre.
    pub(crate) burst: f32,
    pub(crate) hold: f32,
    pub(crate) music_gain: f32,
    pub(crate) motion: AudioMotion,
    /// This frame's `[sustain, hit]` (kinetic.rs `hear`): the smooth music's
    /// swell and surge, or the raw bands when there is none.
    pub(crate) bands: [f32; 2],
}

impl Settings {
    pub(crate) fn parse(v: &Value) -> Self {
        let grid = match f(v, "grid", 16.0, 96.0, 48.0).round() as u32 { g if g <= 36 => 32, g if g <= 56 => 48, _ => 64 };
        let emitters = v.get("emitters").and_then(Value::as_array).map_or_else(Vec::new, |list| {
            list.iter().take(MAX_EMITTERS).map(|e| Emitter {
                at: arr(e, "at", [0.5, 0.25, 0.5]),
                color: arr(e, "color", [1.0, 1.0, 1.0]).map(|c| c.clamp(0.0, 16.0)),
                strength: f(e, "strength", 0.0, 64.0, 3.0),
                velocity: arr(e, "velocity", [0.0, 0.6, 0.0]).map(|c| c.clamp(-16.0, 16.0)),
            }).collect()
        });
        let turbulence = arr(v, "turbulence", [0.5, 2.5, 0.3]);
        Self {
            grid,
            center: arr(v, "center", [0.0, 0.0, 0.0]),
            half: arr(v, "half", [1.6, 1.0, 1.0]).map(|h| h.clamp(0.05, 20.0)),
            emitters,
            radius: f(v, "radius", 0.005, 0.5, 0.1),
            rate: f(v, "rate", 0.1, 240.0, 60.0),
            velocity_decay: f(v, "velocityDecay", 0.8, 1.0, 0.985),
            density_decay: f(v, "densityDecay", 0.8, 1.0, 0.992),
            lift: f(v, "lift", -20.0, 20.0, 1.0),
            wind: arr(v, "wind", [0.0; 3]).map(|w| w.clamp(-10.0, 10.0)),
            turbulence: [turbulence[0].clamp(0.0, 8.0), turbulence[1].clamp(0.05, 32.0), turbulence[2].clamp(0.0, 4.0)],
            density: f(v, "density", 0.0, 100.0, 6.0),
            emission: f(v, "emission", 0.0, 20.0, 1.0),
            shadow_steps: f(v, "shadowSteps", 0.0, 16.0, 6.0) as u32,
            shadow_step: f(v, "shadowStep", 0.005, 1.0, 0.08),
            ambient: f(v, "ambient", 0.0, 4.0, 0.25),
            ambient_color: arr(v, "ambientColor", [0.2, 0.22, 0.3]),
            scatter: f(v, "scatter", 0.0, 20.0, 1.0),
            detail: f(v, "detail", 0.5, 40.0, 9.0),
            erosion: f(v, "erosion", 0.0, 0.95, 0.6),
            lights: f(v, "lights", 0.0, 4.0, 2.0) as u32,
            burst: f(v, "burst", 0.0, 4.0, 0.5),
            hold: f(v, "hold", 0.0, 2.0, 0.02),
            music_gain: f(v, "musicGain", 0.0, 4.0, 1.0),
            motion: AudioMotion::parse(v),
            bands: [0.0; 2],
        }
    }
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct Uniform {
    v: [[f32; 4]; 10],
    emitters: [[f32; 4]; MAX_EMITTERS * 3],
}

type Vol = (wgpu::Texture, wgpu::TextureView);

fn volume(device: &wgpu::Device, label: &str, n: u32) -> Vol {
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some(label),
        size: wgpu::Extent3d { width: n, height: n, depth_or_array_layers: n },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D3,
        format: HDR_FORMAT,
        usage: wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::TEXTURE_BINDING,
        view_formats: &[],
    });
    let view = texture.create_view(&Default::default());
    (texture, view)
}

struct Grid {
    n: u32,
    vel: [Vol; 2],
    dye: [Vol; 2],
    press: [Vol; 2],
    light: Vol,
}

const NOISE_SIZE: u32 = 64;

pub(crate) struct Engine {
    sim_layout: wgpu::BindGroupLayout,
    march_layout: wgpu::BindGroupLayout,
    over_layout: wgpu::BindGroupLayout,
    kernels: std::collections::HashMap<&'static str, wgpu::ComputePipeline>,
    march: wgpu::RenderPipeline,
    over: wgpu::RenderPipeline,
    uniform: wgpu::Buffer,
    sampler: wgpu::Sampler,
    grid: Option<Grid>,
    /// The tiling detail volume, made once.
    noise: Vol,
    noise_made: bool,
    repeat: wgpu::Sampler,
    half: Option<(u32, u32, Vol)>,
    dye_now: usize,
    last: Option<f32>,
    dt: f32,
    clock: f32,
    splat_due: f32,
    splat: bool,
    last_pulse: f32,
    jacobi: u32,
}

const JACOBI: u32 = 20;

impl Engine {
    pub(crate) fn new(device: &wgpu::Device, lit_layout: &wgpu::BindGroupLayout) -> Self {
        let tex3 = |binding| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::COMPUTE | wgpu::ShaderStages::FRAGMENT,
            ty: wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: true }, view_dimension: wgpu::TextureViewDimension::D3, multisampled: false },
            count: None,
        };
        let uniform_entry = super::uniform_layout_entry(0, wgpu::ShaderStages::COMPUTE | wgpu::ShaderStages::FRAGMENT);
        let sampler_entry = wgpu::BindGroupLayoutEntry {
            binding: 3,
            visibility: wgpu::ShaderStages::COMPUTE | wgpu::ShaderStages::FRAGMENT,
            ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
            count: None,
        };
        let sim_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Smoke Sim"),
            entries: &[
                uniform_entry, tex3(1), tex3(2), sampler_entry,
                wgpu::BindGroupLayoutEntry {
                    binding: 4,
                    visibility: wgpu::ShaderStages::COMPUTE,
                    ty: wgpu::BindingType::StorageTexture { access: wgpu::StorageTextureAccess::WriteOnly, format: HDR_FORMAT, view_dimension: wgpu::TextureViewDimension::D3 },
                    count: None,
                },
            ],
        });
        let march_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Smoke March"),
            entries: &[
                uniform_entry, sampler_entry, tex3(5), tex3(6), tex3(8), tex3(9),
                wgpu::BindGroupLayoutEntry { binding: 10, visibility: wgpu::ShaderStages::FRAGMENT, ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering), count: None },
                wgpu::BindGroupLayoutEntry {
                    binding: 7,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Depth, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false },
                    count: None,
                },
            ],
        });
        let over_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Smoke Over"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: true }, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry { binding: 1, visibility: wgpu::ShaderStages::FRAGMENT, ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering), count: None },
            ],
        });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Smoke Volume"),
            source: wgpu::ShaderSource::Wgsl(shader_source().into()),
        });
        let sim_pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: None, bind_group_layouts: &[Some(lit_layout), Some(&sim_layout)], immediate_size: 0 });
        let kernels = ["make_noise", "step_velocity", "divergence", "jacobi", "project", "step_dye", "light_voxels"]
            .into_iter()
            .map(|entry| {
                (entry, device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                    label: Some(entry),
                    layout: Some(&sim_pl),
                    module: &module,
                    entry_point: Some(entry),
                    compilation_options: Default::default(),
                    cache: None,
                }))
            })
            .collect();
        let march_pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: None, bind_group_layouts: &[Some(lit_layout), Some(&march_layout)], immediate_size: 0 });
        let march = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Smoke March"),
            layout: Some(&march_pl),
            vertex: wgpu::VertexState { module: &module, entry_point: Some("vs_march"), compilation_options: Default::default(), buffers: &[] },
            primitive: Default::default(),
            depth_stencil: None,
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &module,
                entry_point: Some("fs_march"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState { format: HDR_FORMAT, blend: None, write_mask: wgpu::ColorWrites::ALL })],
            }),
            multiview_mask: None,
            cache: None,
        });
        let over_module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("Smoke Over"), source: wgpu::ShaderSource::Wgsl(COMPOSITE.into()) });
        let over_pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: None, bind_group_layouts: &[Some(&over_layout)], immediate_size: 0 });
        // colour * transmittance + scattered; the target's alpha is kept.
        let blend = wgpu::BlendState {
            color: wgpu::BlendComponent { src_factor: wgpu::BlendFactor::One, dst_factor: wgpu::BlendFactor::SrcAlpha, operation: wgpu::BlendOperation::Add },
            alpha: wgpu::BlendComponent { src_factor: wgpu::BlendFactor::Zero, dst_factor: wgpu::BlendFactor::One, operation: wgpu::BlendOperation::Add },
        };
        let over = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Smoke Over"),
            layout: Some(&over_pl),
            vertex: wgpu::VertexState { module: &over_module, entry_point: Some("vs_over"), compilation_options: Default::default(), buffers: &[] },
            primitive: Default::default(),
            depth_stencil: None,
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &over_module,
                entry_point: Some("fs_over"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState { format: HDR_FORMAT, blend: Some(blend), write_mask: wgpu::ColorWrites::ALL })],
            }),
            multiview_mask: None,
            cache: None,
        });
        let linear = |mode| device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("Smoke Linear"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            address_mode_u: mode,
            address_mode_v: mode,
            address_mode_w: mode,
            ..Default::default()
        });
        Self {
            sim_layout,
            march_layout,
            over_layout,
            kernels,
            march,
            over,
            uniform: device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("Smoke Uniform"),
                size: std::mem::size_of::<Uniform>() as u64,
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            }),
            sampler: linear(wgpu::AddressMode::ClampToEdge),
            grid: None,
            noise: volume(device, "Smoke Detail", NOISE_SIZE),
            noise_made: false,
            repeat: linear(wgpu::AddressMode::Repeat),
            half: None,
            dye_now: 0,
            last: None,
            dt: 1.0 / 60.0,
            clock: 0.0,
            splat_due: 0.0,
            splat: true,
            last_pulse: 0.0,
            jacobi: JACOBI,
        }
    }

    /// Advance to `time` and upload this frame's settings. A jump back (a
    /// seek, a restart) or a new grid size starts the smoke afresh.
    pub(crate) fn update(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, s: &Settings, time: f32) {
        let rewind = self.last.is_some_and(|t| time < t - 1e-3);
        if rewind || self.grid.as_ref().is_none_or(|g| g.n != s.grid) {
            let n = s.grid;
            self.grid = Some(Grid {
                n,
                vel: [volume(device, "Smoke Velocity A", n), volume(device, "Smoke Velocity B", n)],
                dye: [volume(device, "Smoke Dye A", n), volume(device, "Smoke Dye B", n)],
                press: [volume(device, "Smoke Pressure A", n), volume(device, "Smoke Pressure B", n)],
                light: volume(device, "Smoke Light", n),
            });
            self.clock = 0.0;
            self.dye_now = 0;
        }
        let m = s.motion;
        let g = s.music_gain;
        let rate = if m.active { 1.0 + (m.rate - 1.0) * g.min(1.0) } else { 1.0 };
        let dt = self.last.map_or(1.0 / 60.0, |t| (time - t).clamp(0.0, 1.0 / 20.0)) * rate;
        self.last = Some(time);
        self.dt = dt;
        self.clock += dt;
        self.splat_due += dt * s.rate;
        self.splat = self.splat_due >= 1.0 || s.rate >= 59.0;
        if self.splat_due >= 1.0 {
            self.splat_due = self.splat_due.fract();
        }
        // Music: the swell breathes the splats; a hit flares them once.
        let (swell, pulse) = (s.bands[0] * g, (s.bands[1] * g).min(1.0));
        let kick = (pulse - self.last_pulse).max(0.0);
        self.last_pulse = pulse;
        let burst = 1.0 + swell * 0.6 + s.burst * (pulse * 0.8 + kick * 4.0);
        let n = s.grid as f32;
        let size = s.half.map(|h| h * 2.0);
        let longest = size[0].max(size[1]).max(size[2]);
        let march_steps = (n * 1.6).clamp(48.0, 112.0);
        let mut emitters = [[0.0f32; 4]; MAX_EMITTERS * 3];
        for (k, e) in s.emitters.iter().enumerate() {
            emitters[k * 3] = [e.at[0], e.at[1], e.at[2], s.radius];
            emitters[k * 3 + 1] = [e.color[0], e.color[1], e.color[2], e.strength];
            emitters[k * 3 + 2] = [e.velocity[0] * n, e.velocity[1] * n, e.velocity[2] * n, 0.0];
        }
        let u = Uniform {
            v: [
                [n, dt, self.clock, self.jacobi as f32],
                [s.center[0] - s.half[0], s.center[1] - s.half[1], s.center[2] - s.half[2], longest / n],
                [size[0], size[1], size[2], march_steps],
                [s.velocity_decay, s.density_decay, s.lift * n, s.turbulence[0]],
                [s.turbulence[1], s.radius, s.erosion, 0.0],
                [s.wind[0] * n, s.wind[1] * n, s.wind[2] * n, if self.splat { 1.0 } else { 0.0 }],
                [s.emitters.len() as f32, burst, s.hold, s.turbulence[2]],
                [s.density, s.emission, s.shadow_steps as f32, s.shadow_step],
                [s.ambient, s.scatter, s.detail, pulse * s.burst],
                [s.ambient_color[0], s.ambient_color[1], s.ambient_color[2], s.lights as f32],
            ],
            emitters,
        };
        queue.write_buffer(&self.uniform, 0, bytemuck::bytes_of(&u));
    }

    fn sim_group(&self, device: &wgpu::Device, a: &wgpu::TextureView, b: &wgpu::TextureView, out: &wgpu::TextureView) -> wgpu::BindGroup {
        crate::gpu_object_cache::bind_group(device, Some("Smoke Sim"), &self.sim_layout, &[
            wgpu::BindGroupEntry { binding: 0, resource: self.uniform.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(a) },
            wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::TextureView(b) },
            wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::Sampler(&self.sampler) },
            wgpu::BindGroupEntry { binding: 4, resource: wgpu::BindingResource::TextureView(out) },
        ])
    }

    /// Step the smoke and light it (after the shadow maps), march it at half
    /// resolution and lay it over the frame: after the surfaces, before the haze.
    pub(crate) fn encode(&mut self, device: &wgpu::Device, encoder: &mut wgpu::CommandEncoder, targets: &FrameTargets, lit_group: &wgpu::BindGroup) {
        if !self.noise_made {
            let Some(grid) = self.grid.as_ref() else { return };
            let group = self.sim_group(device, &grid.light.1, &grid.light.1, &self.noise.1);
            {
                let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Smoke Detail"), timestamp_writes: None });
                pass.set_bind_group(0, lit_group, &[]);
                pass.set_pipeline(&self.kernels["make_noise"]);
                pass.set_bind_group(1, &group, &[]);
                let g = NOISE_SIZE.div_ceil(4);
                pass.dispatch_workgroups(g, g, g);
            }
            self.noise_made = true;
        }
        let Some(grid) = self.grid.as_ref() else { return };
        let groups = grid.n.div_ceil(4);
        let now = self.dye_now;
        let next = 1 - now;
        {
            let [v0, v1] = &grid.vel;
            let [p0, p1] = &grid.press;
            let steps: Vec<(&str, wgpu::BindGroup)> = {
                let mut list = vec![
                    ("step_velocity", self.sim_group(device, &v0.1, &grid.dye[now].1, &v1.1)),
                    ("divergence", self.sim_group(device, &v1.1, &v1.1, &p0.1)),
                ];
                let even = self.sim_group(device, &p0.1, &p0.1, &p1.1);
                let odd = self.sim_group(device, &p1.1, &p1.1, &p0.1);
                for k in 0..self.jacobi {
                    list.push(("jacobi", if k % 2 == 0 { even.clone() } else { odd.clone() }));
                }
                list.push(("project", self.sim_group(device, &v1.1, &p0.1, &v0.1)));
                list.push(("step_dye", self.sim_group(device, &v0.1, &grid.dye[now].1, &grid.dye[next].1)));
                list.push(("light_voxels", self.sim_group(device, &grid.dye[next].1, &grid.dye[next].1, &grid.light.1)));
                list
            };
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("Smoke Volume"),
                timestamp_writes: crate::pass_timing::compute_writes(&crate::pass_timing::slot("smoke-volume")),
            });
            pass.set_bind_group(0, lit_group, &[]);
            for (entry, group) in &steps {
                pass.set_pipeline(&self.kernels[entry]);
                pass.set_bind_group(1, group, &[]);
                pass.dispatch_workgroups(groups, groups, groups);
            }
        }
        self.dye_now = next;
        let (hw, hh) = (targets.width.div_ceil(2).max(1), targets.height.div_ceil(2).max(1));
        if self.half.as_ref().is_none_or(|(w, h, _)| (*w, *h) != (hw, hh)) {
            let texture = device.create_texture(&wgpu::TextureDescriptor {
                label: Some("Smoke Half"),
                size: wgpu::Extent3d { width: hw, height: hh, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: HDR_FORMAT,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            });
            let view = texture.create_view(&Default::default());
            self.half = Some((hw, hh, (texture, view)));
        }
        let Some((_, _, half)) = self.half.as_ref() else { return };
        let march_group = crate::gpu_object_cache::bind_group(device, Some("Smoke March"), &self.march_layout, &[
            wgpu::BindGroupEntry { binding: 0, resource: self.uniform.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::Sampler(&self.sampler) },
            wgpu::BindGroupEntry { binding: 5, resource: wgpu::BindingResource::TextureView(&grid.dye[next].1) },
            wgpu::BindGroupEntry { binding: 6, resource: wgpu::BindingResource::TextureView(&grid.light.1) },
            wgpu::BindGroupEntry { binding: 7, resource: wgpu::BindingResource::TextureView(&targets.depth.1) },
            wgpu::BindGroupEntry { binding: 8, resource: wgpu::BindingResource::TextureView(&grid.vel[0].1) },
            wgpu::BindGroupEntry { binding: 9, resource: wgpu::BindingResource::TextureView(&self.noise.1) },
            wgpu::BindGroupEntry { binding: 10, resource: wgpu::BindingResource::Sampler(&self.repeat) },
        ]);
        {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("Smoke March"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &half.1,
                    resolve_target: None,
                    ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color { r: 0.0, g: 0.0, b: 0.0, a: 1.0 }), store: wgpu::StoreOp::Store },
                    depth_slice: None,
                })],
                depth_stencil_attachment: None,
                timestamp_writes: crate::pass_timing::render_writes(&crate::pass_timing::slot("smoke-march")),
                occlusion_query_set: None,
                multiview_mask: None,
            });
            pass.set_bind_group(0, lit_group, &[]);
            pass.set_bind_group(1, &march_group, &[]);
            pass.set_pipeline(&self.march);
            pass.draw(0..3, 0..1);
        }
        let over_group = crate::gpu_object_cache::bind_group(device, Some("Smoke Over"), &self.over_layout, &[
            wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(&half.1) },
            wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::Sampler(&self.sampler) },
        ]);
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("Smoke Over"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: &targets.hdr_color.1,
                resolve_target: None,
                ops: wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store },
                depth_slice: None,
            })],
            depth_stencil_attachment: None,
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });
        pass.set_bind_group(0, &over_group, &[]);
        pass.set_pipeline(&self.over);
        pass.draw(0..3, 0..1);
    }
}

pub(crate) fn shader_source() -> String {
    format!("{FRAME_PRELUDE}{LIGHT_FNS}{SHADER}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn smoke_volume_wgsl_validates() {
        let module = naga::front::wgsl::parse_str(&shader_source()).expect("smoke volume parses");
        naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::all()).validate(&module).expect("smoke volume validates");
        naga::front::wgsl::parse_str(COMPOSITE).expect("composite parses");
    }

    #[test]
    fn settings_parse_and_snap_the_grid() {
        let s = Settings::parse(&serde_json::json!({ "grid": 40, "emitters": [{ "at": [0.2, 0.3, 0.4], "color": [1, 0, 0], "strength": 2 }], "shadowSteps": 30 }));
        assert_eq!(s.grid, 48);
        assert_eq!(s.emitters.len(), 1);
        assert_eq!(s.emitters[0].at, [0.2, 0.3, 0.4]);
        assert_eq!(s.shadow_steps, 16);
        assert_eq!(Settings::parse(&serde_json::json!({ "grid": 64 })).grid, 64);
        assert_eq!(Settings::parse(&serde_json::json!({ "grid": 32 })).grid, 32);
    }
}
