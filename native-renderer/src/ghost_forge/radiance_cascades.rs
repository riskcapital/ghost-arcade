//! 2D radiance cascades: light from one layer's emissive output falling on
//! the mapped surfaces around it, with soft shadows behind occluders.
//!
//! Inputs, all sampled: an emissive texture (HDR, anything glowing), the
//! occluders and the surface to light (its albedo). In 2.5D mode (the
//! default, `light_height > 0`) the occluders' red channel is a height map
//! of the relief (sills, columns, cornices; negative: recessed glass) and
//! the lights hang off the surface; in flat mode it is a mask (any channel ×
//! alpha over one half) of walls. The occluder mask and the
//! emitters are jump-flooded into a distance field (`occluder_sdf`), the
//! cascades are marched and merged top-down into `gi_rgba16f`, and the
//! composite draws `surface × (ambient + gi × intensity) + emissive` into the
//! output. Everything but the composite runs at `scale` of the output size.
//!
//! Cascade `c`: probe spacing `2^c`, `4^(c+1)` rays, interval
//! `[(4^c − 1)/3, (4^(c+1) − 1)/3]` pixels. Cascades are stored pre-averaged
//! and direction-first: one block of probes per group of four sibling rays,
//! so merging takes one hardware-bilinear sample of the cascade above per
//! ray, and cascade 0 is the fluence.

use super::radiance_wgsl as wgsl;
use crate::pass_timing;
use bytemuck::{Pod, Zeroable};
use std::collections::HashMap;

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct RadianceParams {
    /// GI resolution as a fraction of the output.
    pub scale: f32,
    /// Bounce light gain.
    pub intensity: f32,
    /// Light every surface gets anyway.
    pub ambient: f32,
    /// Gain of the emitters themselves in the composite.
    pub emissive_gain: f32,
    /// Emissive brightness (max channel) above which a pixel emits.
    pub threshold: f32,
    /// How much of the surrounding light the occluders' own faces take.
    pub relief: f32,
    /// Output pixels over which light halves (0: flat 2D falloff only).
    pub falloff: f32,
    /// 2.5D: how far the lights hang off the surface, output px. The
    /// occluder texture's red channel is then a height map (× `depth`):
    /// relief casts shadows only where it rises above the line to the light.
    /// 0: flat mode, every occluder pixel a wall.
    pub light_height: f32,
    /// Output px of height per unit of the occluder texture's red channel.
    pub depth: f32,
    /// Penumbra width, as a slope (rise over distance).
    pub softness: f32,
    /// How much the height map's normals shade the light.
    pub normal_gain: f32,
}

impl Default for RadianceParams {
    fn default() -> Self {
        Self { scale: 0.28, intensity: 1.0, ambient: 0.02, emissive_gain: 1.0, threshold: 0.05, relief: 0.6, falloff: 0.0,
            light_height: 40.0, depth: 24.0, softness: 0.2, normal_gain: 0.8 }
    }
}

/// A graph's `radiance` block: texture ids and the light settings. The
/// inputs may be the job's graph textures or any source frame
/// (`layer-frame:<layer>`, `shader-frame:<layer>`, a source id); the output a
/// graph texture or a source frame one of the job's render passes targets
/// (radiance runs after them and replaces that picture).
/// `{ "emissive": id, "occluders": id, "surface": id, "output": id,
///    "intensity", "ambient", "scale", "emissive_gain", "threshold", "relief", "falloff",
///    "light_height", "depth", "softness", "normal_gain" }`
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct RadianceJob {
    pub emissive: String,
    pub occluders: String,
    pub surface: String,
    pub output: String,
    pub params: RadianceParams,
    /// Source-frame slots of emissive, occluders, surface and output, where
    /// they are source frames (resolved when the job is installed).
    pub slots: [Option<usize>; 4],
}

impl RadianceJob {
    pub(crate) fn parse(graph: &serde_json::Value) -> Result<Option<Self>, String> {
        let Some(value) = graph.get("radiance").filter(|value| !value.is_null()) else {
            return Ok(None);
        };
        let id = |key: &str| {
            value.get(key).and_then(serde_json::Value::as_str).map(str::to_string)
                .ok_or_else(|| format!("radiance requires `{key}` (a graph texture id)"))
        };
        let defaults = RadianceParams::default();
        let number = |key: &str, default: f32| {
            value.get(key).and_then(serde_json::Value::as_f64).map_or(default, |v| v as f32)
        };
        Ok(Some(Self {
            emissive: id("emissive")?,
            occluders: id("occluders")?,
            surface: id("surface")?,
            output: id("output")?,
            params: RadianceParams {
                scale: number("scale", defaults.scale),
                intensity: number("intensity", defaults.intensity),
                ambient: number("ambient", defaults.ambient),
                emissive_gain: number("emissive_gain", defaults.emissive_gain),
                threshold: number("threshold", defaults.threshold),
                relief: number("relief", defaults.relief),
                falloff: number("falloff", defaults.falloff),
                light_height: number("light_height", defaults.light_height),
                depth: number("depth", defaults.depth),
                softness: number("softness", defaults.softness),
                normal_gain: number("normal_gain", defaults.normal_gain),
            },
            slots: [None; 4],
        }))
    }
}

pub(crate) struct RadianceInputs<'a> {
    pub emissive: &'a wgpu::TextureView,
    pub occluders: &'a wgpu::TextureView,
    pub surface: &'a wgpu::TextureView,
    pub output: &'a wgpu::TextureView,
    pub output_format: wgpu::TextureFormat,
    pub size: (u32, u32),
}

#[repr(C)]
#[derive(Clone, Copy, Default, Pod, Zeroable)]
struct Params {
    gw: u32,
    gh: u32,
    lw: u32,
    lh: u32,
    cascade: u32,
    count: u32,
    pw: u32,
    ph: u32,
    npw: u32,
    nph: u32,
    jump: u32,
    pad0: u32,
    istart: f32,
    iend: f32,
    intensity: f32,
    ambient: f32,
    egain: f32,
    threshold: f32,
    tex_w: f32,
    tex_h: f32,
    relief: f32,
    falloff: f32,
    min_step: f32,
    light_h: f32,
    depth: f32,
    soft: f32,
    ngain: f32,
    pad: f32,
}

/// Ray interval of cascade `c` in GI pixels.
pub(crate) fn interval(c: u32) -> (f32, f32) {
    let start = (4f32.powi(c as i32) - 1.0) / 3.0;
    let end = (4f32.powi(c as i32 + 1) - 1.0) / 3.0;
    (start, end)
}

/// Enough cascades for the top interval to reach across the diagonal: 6 or 7.
pub(crate) fn cascade_count(gw: u32, gh: u32) -> u32 {
    let diag = ((gw * gw + gh * gh) as f32).sqrt();
    (1..=7).find(|&n| interval(n - 1).1 >= diag).unwrap_or(7).max(6)
}

fn probes(g: u32, c: u32) -> u32 {
    g.div_ceil(1 << c)
}

#[derive(Clone, Copy)]
enum Slot {
    Uniform,
    Float(bool),
    Uint,
    Sampler,
    Store(wgpu::TextureFormat),
}

fn layout(device: &wgpu::Device, label: &str, slots: &[Slot]) -> wgpu::BindGroupLayout {
    let entries: Vec<_> = slots
        .iter()
        .enumerate()
        .map(|(binding, slot)| wgpu::BindGroupLayoutEntry {
            binding: binding as u32,
            visibility: wgpu::ShaderStages::COMPUTE | wgpu::ShaderStages::FRAGMENT,
            ty: match *slot {
                Slot::Uniform => wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
                Slot::Float(filterable) => wgpu::BindingType::Texture {
                    sample_type: wgpu::TextureSampleType::Float { filterable },
                    view_dimension: wgpu::TextureViewDimension::D2,
                    multisampled: false,
                },
                Slot::Uint => wgpu::BindingType::Texture {
                    sample_type: wgpu::TextureSampleType::Uint,
                    view_dimension: wgpu::TextureViewDimension::D2,
                    multisampled: false,
                },
                Slot::Sampler => wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                Slot::Store(format) => wgpu::BindingType::StorageTexture {
                    access: wgpu::StorageTextureAccess::WriteOnly,
                    format,
                    view_dimension: wgpu::TextureViewDimension::D2,
                },
            },
            count: None,
        })
        .collect();
    device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some(label), entries: &entries })
}

fn bind(device: &wgpu::Device, layout: &wgpu::BindGroupLayout, resources: &[wgpu::BindingResource]) -> wgpu::BindGroup {
    let entries: Vec<_> = resources
        .iter()
        .enumerate()
        .map(|(binding, resource)| wgpu::BindGroupEntry { binding: binding as u32, resource: resource.clone() })
        .collect();
    device.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("Radiance Cascades"), layout, entries: &entries })
}

struct Stage {
    layout: wgpu::BindGroupLayout,
    pipeline: wgpu::ComputePipeline,
}

fn stage(device: &wgpu::Device, label: &str, body: &str, slots: &[Slot]) -> Stage {
    let layout = layout(device, label, slots);
    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some(label),
        source: wgpu::ShaderSource::Wgsl(format!("{}{}", wgsl::PRELUDE, body).into()),
    });
    let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: Some(label),
        bind_group_layouts: &[Some(&layout)],
        immediate_size: 0,
    });
    let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: Some(label),
        layout: Some(&pipeline_layout),
        module: &module,
        entry_point: Some("main"),
        compilation_options: Default::default(),
        cache: None,
    });
    Stage { layout, pipeline }
}

/// Textures and bind groups for one GI size.
struct Sized {
    key: (u32, u32, u32, u32),
    gw: u32,
    gh: u32,
    count: u32,
    lw: u32,
    lh: u32,
    common: wgpu::Buffer,
    scene: wgpu::TextureView,
    height: wgpu::TextureView,
    gi: wgpu::TextureView,
    jfa_init_group: wgpu::BindGroup,
    jfa_groups: Vec<wgpu::BindGroup>,
    mip_groups: Vec<(wgpu::BindGroup, [u32; 2])>,
    hmip_groups: Vec<(wgpu::BindGroup, [u32; 2])>,
    cascade_params: Vec<(wgpu::Buffer, Params)>,
    sdf_group: wgpu::BindGroup,
    cascade_groups: Vec<(wgpu::BindGroup, [u32; 2])>,
    blocks_group: wgpu::BindGroup,
    resolve_group: wgpu::BindGroup,
}

pub(crate) struct RadianceCascades {
    seed: Stage,
    jfa_init: Stage,
    jfa: Stage,
    sdf: Stage,
    mip: Stage,
    hmip: Stage,
    cascade: Stage,
    blocks: Stage,
    resolve: Stage,
    composite_layout: wgpu::BindGroupLayout,
    composite_module: wgpu::ShaderModule,
    composite: HashMap<wgpu::TextureFormat, wgpu::RenderPipeline>,
    sampler: wgpu::Sampler,
    sized: Option<Sized>,
}

const SCENE: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;
/// Scene mips the far cascades march through (level `lod(c)`).
const SCENE_MIPS: u32 = 7;

/// The scene mip cascade `c` marches: texels about its probe spacing, so a
/// far ray steps in a handful of texels and thin lights keep their energy.
fn lod(c: u32, mips: u32) -> u32 {
    let lod = if c >= 4 { c + 1 } else { c.saturating_sub(1) };
    lod.min(mips - 1)
}
fn scene_texture_desc(gw: u32, gh: u32, mips: u32) -> wgpu::TextureDescriptor<'static> {
    wgpu::TextureDescriptor {
        label: Some("Radiance Scene"),
        size: wgpu::Extent3d { width: gw, height: gh, depth_or_array_layers: 1 },
        mip_level_count: mips,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: SCENE,
        usage: wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::TEXTURE_BINDING,
        view_formats: &[],
    }
}
const JFA: wgpu::TextureFormat = wgpu::TextureFormat::Rg32Uint;
const SDF: wgpu::TextureFormat = wgpu::TextureFormat::Rg32Float;
/// Largest jump-flood step, in half-GI pixels: distances past twice this
/// read as "far" (64), which only lengthens a march step.
const MAX_JUMP: u32 = 32;

impl RadianceCascades {
    pub(crate) fn new(device: &wgpu::Device) -> Self {
        use Slot::*;
        let composite_layout =
            layout(device, "Radiance Composite", &[Uniform, Float(true), Float(true), Float(false), Sampler, Float(true), Float(false)]);
        Self {
            seed: stage(device, "Radiance Seed", wgsl::SEED, &[
                Uniform, Float(true), Float(true), Sampler, Store(SCENE), Store(SCENE),
            ]),
            jfa_init: stage(device, "Radiance Jump Flood Seeds", wgsl::JFA_INIT, &[Uniform, Float(false), Store(JFA)]),
            jfa: stage(device, "Radiance Jump Flood", wgsl::JFA, &[Uniform, Uint, Store(JFA)]),
            sdf: stage(device, "Radiance SDF", wgsl::SDF, &[Uniform, Uint, Store(SDF)]),
            mip: stage(device, "Radiance Scene Mip", wgsl::MIP, &[Uniform, Float(false), Store(SCENE)]),
            hmip: stage(device, "Radiance Height Mip", wgsl::HMIP, &[Uniform, Float(false), Store(SCENE)]),
            cascade: stage(device, "Radiance Cascade", wgsl::CASCADE, &[
                Uniform, Float(false), Float(true), Float(true), Sampler, Store(SCENE), Float(true),
            ]),
            blocks: stage(device, "Radiance Blocks", wgsl::BLOCKS, &[Uniform, Float(false), Float(false), Store(SCENE)]),
            resolve: stage(device, "Radiance Resolve", wgsl::RESOLVE, &[
                Uniform, Float(false), Float(false), Float(true), Sampler, Store(SCENE),
            ]),
            composite_module: device.create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some("Radiance Composite"),
                source: wgpu::ShaderSource::Wgsl(format!("{}{}", wgsl::PRELUDE, wgsl::COMPOSITE).into()),
            }),
            composite_layout,
            composite: HashMap::new(),
            sampler: device.create_sampler(&wgpu::SamplerDescriptor {
                label: Some("Radiance Linear"),
                mag_filter: wgpu::FilterMode::Linear,
                min_filter: wgpu::FilterMode::Linear,
                ..Default::default()
            }),
            sized: None,
        }
    }

    /// The irradiance field of the last encode (`gi_rgba16f`, GI size).
    pub(crate) fn gi_view(&self) -> Option<&wgpu::TextureView> {
        self.sized.as_ref().map(|sized| &sized.gi)
    }

    fn ensure_sized(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, size: (u32, u32), scale: f32) {
        let gw = ((size.0 as f32 * scale).ceil() as u32).clamp(1, 4096);
        let gh = ((size.1 as f32 * scale).ceil() as u32).clamp(1, 4096);
        let key = (gw, gh, size.0, size.1);
        stats::note_encode(key);
        if self.sized.as_ref().is_some_and(|sized| sized.key == key) {
            return;
        }
        stats::note_rebuild();
        let count = cascade_count(gw, gh);
        let mips = SCENE_MIPS.min(gw.min(gh).ilog2() + 1);
        let scene_texture = device.create_texture(&scene_texture_desc(gw, gh, mips));
        let scene_level = |level: u32| {
            scene_texture.create_view(&wgpu::TextureViewDescriptor {
                base_mip_level: level,
                mip_level_count: Some(1),
                ..Default::default()
            })
        };
        let texture = |label: &str, w: u32, h: u32, format: wgpu::TextureFormat| {
            device
                .create_texture(&wgpu::TextureDescriptor {
                    label: Some(label),
                    size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format,
                    usage: wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_SRC,
                    view_formats: &[],
                })
                .create_view(&Default::default())
        };
        let (tex_w, tex_h) = (0..count).fold((1, 1), |(w, h), c| {
            (((1 << c) * probes(gw, c)).max(w), ((1 << c) * probes(gh, c)).max(h))
        });
        let (lw, lh) = (gw.div_ceil(2), gh.div_ceil(2));
        let scene = scene_level(0);
        let scene_all = scene_texture.create_view(&Default::default());
        let jfa = [texture("Radiance JFA A", lw, lh, JFA), texture("Radiance JFA B", lw, lh, JFA)];
        let sdf = texture("Radiance Occluder SDF", lw, lh, SDF);
        let cascades = [texture("Radiance Cascade A", tex_w, tex_h, SCENE), texture("Radiance Cascade B", tex_w, tex_h, SCENE)];
        let gi = texture("Radiance GI", gw, gh, SCENE);
        let height_texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Radiance Height"),
            mip_level_count: mips,
            ..scene_texture_desc(gw, gh, mips)
        });
        let height_level = |level: u32| {
            height_texture.create_view(&wgpu::TextureViewDescriptor {
                base_mip_level: level,
                mip_level_count: Some(1),
                ..Default::default()
            })
        };
        let height = height_level(0);
        let height_all = height_texture.create_view(&Default::default());
        let base = Params { gw, gh, lw, lh, count, tex_w: tex_w as f32, tex_h: tex_h as f32, ..Default::default() };
        let uniform = |params: Params| {
            let buffer = device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("Radiance Params"),
                size: std::mem::size_of::<Params>() as u64,
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            });
            queue.write_buffer(&buffer, 0, bytemuck::bytes_of(&params));
            buffer
        };
        let common = uniform(base);
        use wgpu::BindingResource::{Sampler, TextureView};
        let jfa_init_group = bind(device, &self.jfa_init.layout, &[
            common.as_entire_binding(),
            TextureView(&scene),
            TextureView(&jfa[0]),
        ]);
        // Jump flood: halving jumps, then one more 1.
        let mut jumps = Vec::new();
        let mut jump = MAX_JUMP.min(lw.max(lh).next_power_of_two() / 2).max(1);
        while jump >= 1 {
            jumps.push(jump);
            jump /= 2;
        }
        jumps.push(1);
        let mut jfa_groups = Vec::new();
        for (index, &jump) in jumps.iter().enumerate() {
            let buffer = uniform(Params { jump, ..base });
            jfa_groups.push(bind(device, &self.jfa.layout, &[
                buffer.as_entire_binding(),
                TextureView(&jfa[index % 2]),
                TextureView(&jfa[(index + 1) % 2]),
            ]));
        }
        let sdf_group = bind(device, &self.sdf.layout, &[
            common.as_entire_binding(),
            TextureView(&jfa[jumps.len() % 2]),
            TextureView(&sdf),
        ]);
        let mut mip_groups = Vec::new();
        let mut hmip_groups = Vec::new();
        for level in 1..mips {
            let buffer = uniform(Params { jump: level, ..base });
            let (w, h) = ((gw >> level).max(1), (gh >> level).max(1));
            mip_groups.push((
                bind(device, &self.mip.layout, &[
                    buffer.as_entire_binding(),
                    TextureView(&scene_level(level - 1)),
                    TextureView(&scene_level(level)),
                ]),
                [w.div_ceil(8), h.div_ceil(8)],
            ));
            hmip_groups.push((
                bind(device, &self.hmip.layout, &[
                    common.as_entire_binding(),
                    TextureView(&height_level(level - 1)),
                    TextureView(&height_level(level)),
                ]),
                [w.div_ceil(8), h.div_ceil(8)],
            ));
        }
        let mut cascade_groups = Vec::new();
        let mut cascade_params = Vec::new();
        for c in (0..count).rev() {
            let (istart, iend) = interval(c);
            let iend = iend.min(((gw * gw + gh * gh) as f32).sqrt());
            let (pw, ph) = (probes(gw, c), probes(gh, c));
            let params = Params {
                cascade: c,
                pw,
                ph,
                npw: probes(gw, c + 1),
                nph: probes(gh, c + 1),
                istart,
                iend,
                jump: lod(c, mips),
                min_step: (1u32 << lod(c, mips)) as f32,
                ..base
            };
            let buffer = uniform(params);
            let group = bind(device, &self.cascade.layout, &[
                buffer.as_entire_binding(),
                TextureView(&sdf),
                TextureView(&scene_all),
                TextureView(&cascades[(c as usize + 1) % 2]),
                Sampler(&self.sampler),
                TextureView(&cascades[c as usize % 2]),
                TextureView(&height_all),
            ]);
            cascade_groups.push((group, [((1 << c) * pw).div_ceil(16), ((1 << c) * ph).div_ceil(8)]));
            cascade_params.push((buffer, params));
        }
        let blocks = texture("Radiance Blocks", gw.div_ceil(16), gh.div_ceil(16), SCENE);
        let blocks_group = bind(device, &self.blocks.layout, &[
            common.as_entire_binding(),
            TextureView(&cascades[0]),
            TextureView(&scene),
            TextureView(&blocks),
        ]);
        let resolve_group = bind(device, &self.resolve.layout, &[
            common.as_entire_binding(),
            TextureView(&cascades[0]),
            TextureView(&scene),
            TextureView(&blocks),
            Sampler(&self.sampler),
            TextureView(&gi),
        ]);
        self.sized = Some(Sized {
            key,
            gw,
            gh,
            count,
            lw,
            lh,
            common,
            scene,
            height,
            gi,
            jfa_init_group,
            jfa_groups,
            mip_groups,
            hmip_groups,
            cascade_params,
            sdf_group,
            cascade_groups,
            blocks_group,
            resolve_group,
        });
    }

    fn composite_pipeline(&mut self, device: &wgpu::Device, format: wgpu::TextureFormat) -> wgpu::RenderPipeline {
        let (layout, module) = (&self.composite_layout, &self.composite_module);
        self.composite
            .entry(format)
            .or_insert_with(|| {
                let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                    label: Some("Radiance Composite"),
                    bind_group_layouts: &[Some(layout)],
                    immediate_size: 0,
                });
                device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                    label: Some("Radiance Composite"),
                    layout: Some(&pipeline_layout),
                    vertex: wgpu::VertexState {
                        module,
                        entry_point: Some("vs"),
                        compilation_options: Default::default(),
                        buffers: &[],
                    },
                    fragment: Some(wgpu::FragmentState {
                        module,
                        entry_point: Some("fs"),
                        compilation_options: Default::default(),
                        targets: &[Some(wgpu::ColorTargetState {
                            format,
                            blend: None,
                            write_mask: wgpu::ColorWrites::ALL,
                        })],
                    }),
                    primitive: Default::default(),
                    depth_stencil: None,
                    multisample: Default::default(),
                    multiview_mask: None,
                    cache: None,
                })
            })
            .clone()
    }

    /// Light `inputs.surface` by `inputs.emissive` into `inputs.output`.
    /// GPU passes are timed as `radiance-*`.
    pub(crate) fn encode(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        inputs: &RadianceInputs,
        params: &RadianceParams,
    ) {
        self.encode_gi(device, queue, encoder, inputs.emissive, inputs.occluders, inputs.size, params);
        self.encode_composite(device, encoder, inputs);
    }

    /// Only the light: `emissive` and `occluders` (any size, sampled) in,
    /// the irradiance field out in `gi_view()` (`gi_rgba16f`: rgb fluence,
    /// a = 1 open / 0 occluder) at `params.scale` of `size`. This is the half
    /// another lighting stack consumes.
    pub(crate) fn encode_gi(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        emissive: &wgpu::TextureView,
        occluders: &wgpu::TextureView,
        size: (u32, u32),
        params: &RadianceParams,
    ) {
        let scale = params.scale.clamp(0.125, 1.0);
        self.ensure_sized(device, queue, size, scale);
        let sized = self.sized.as_ref().expect("sized above");
        let common = Params {
            gw: sized.gw,
            gh: sized.gh,
            lw: sized.lw,
            lh: sized.lh,
            count: sized.count,
            intensity: params.intensity,
            ambient: params.ambient,
            egain: params.emissive_gain,
            threshold: params.threshold,
            relief: params.relief,
            light_h: params.light_height.max(0.0) * scale,
            depth: params.depth * scale,
            soft: params.softness.max(1e-3),
            ngain: params.normal_gain,
            ..Default::default()
        };
        queue.write_buffer(&sized.common, 0, bytemuck::bytes_of(&common));
        let falloff = params.falloff.max(0.0) * scale;
        for (buffer, cascade) in &sized.cascade_params {
            let params = Params { falloff, light_h: common.light_h, depth: common.depth, soft: common.soft, ..*cascade };
            queue.write_buffer(buffer, 0, bytemuck::bytes_of(&params));
        }
        use wgpu::BindingResource::{Sampler, TextureView};
        let seed_group = bind(device, &self.seed.layout, &[
            sized.common.as_entire_binding(),
            TextureView(emissive),
            TextureView(occluders),
            Sampler(&self.sampler),
            TextureView(&sized.scene),
            TextureView(&sized.height),
        ]);
        let groups = [sized.gw.div_ceil(8), sized.gh.div_ceil(8)];
        let compute = |encoder: &mut wgpu::CommandEncoder, label: &str, stage: &Stage, work: &[(&wgpu::BindGroup, [u32; 2])]| {
            let slot = pass_timing::slot(label);
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some(label),
                timestamp_writes: pass_timing::compute_writes(&slot),
            });
            pass.set_pipeline(&stage.pipeline);
            for (group, dispatch) in work {
                pass.set_bind_group(0, *group, &[]);
                pass.dispatch_workgroups(dispatch[0], dispatch[1], 1);
            }
        };
        // One workgroup of the seed first: it waits for the inputs, so its
        // end stamp marks where the light's own work starts (a pass's begin
        // stamp on a tiler can come before what it waits on). The seed then
        // rewrites those texels.
        compute(encoder, "radiance-fence", &self.seed, &[(&seed_group, [1, 1])]);
        compute(encoder, "radiance-seed", &self.seed, &[(&seed_group, groups)]);
        let low = [sized.lw.div_ceil(8), sized.lh.div_ceil(8)];
        compute(encoder, "radiance-jfa", &self.jfa_init, &[(&sized.jfa_init_group, low)]);
        let jfa: Vec<_> = sized.jfa_groups.iter().map(|group| (group, low)).collect();
        compute(encoder, "radiance-jfa", &self.jfa, &jfa);
        compute(encoder, "radiance-sdf", &self.sdf, &[(&sized.sdf_group, low)]);
        let mips: Vec<_> = sized.mip_groups.iter().map(|(group, dispatch)| (group, *dispatch)).collect();
        compute(encoder, "radiance-mips", &self.mip, &mips);
        let hmips: Vec<_> = sized.hmip_groups.iter().map(|(group, dispatch)| (group, *dispatch)).collect();
        compute(encoder, "radiance-mips", &self.hmip, &hmips);
        let cascades: Vec<_> = sized.cascade_groups.iter().map(|(group, dispatch)| (group, *dispatch)).collect();
        compute(encoder, "radiance-cascades", &self.cascade, &cascades);
        let block_groups = [sized.gw.div_ceil(16).div_ceil(8), sized.gh.div_ceil(16).div_ceil(8)];
        compute(encoder, "radiance-blocks", &self.blocks, &[(&sized.blocks_group, block_groups)]);
        compute(encoder, "radiance-resolve", &self.resolve, &[(&sized.resolve_group, groups)]);
    }

    /// Only the composite, with the GI of the last `encode` (same size).
    pub(crate) fn encode_composite(
        &mut self,
        device: &wgpu::Device,
        encoder: &mut wgpu::CommandEncoder,
        inputs: &RadianceInputs,
    ) {
        let composite = self.composite_pipeline(device, inputs.output_format);
        let Some(sized) = self.sized.as_ref() else { return };
        use wgpu::BindingResource::{Sampler, TextureView};
        let composite_group = bind(device, &self.composite_layout, &[
            sized.common.as_entire_binding(),
            TextureView(inputs.surface),
            TextureView(inputs.emissive),
            TextureView(&sized.gi),
            Sampler(&self.sampler),
            TextureView(inputs.occluders),
            TextureView(&sized.height),
        ]);
        let slot = pass_timing::slot("radiance-composite");
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("radiance-composite"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: inputs.output,
                depth_slice: None,
                resolve_target: None,
                ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::BLACK), store: wgpu::StoreOp::Store },
            })],
            depth_stencil_attachment: None,
            timestamp_writes: pass_timing::render_writes(&slot),
            occlusion_query_set: None,
            multiview_mask: None,
        });
        pass.set_pipeline(&composite);
        pass.set_bind_group(0, &composite_group, &[]);
        pass.draw(0..3, 0..1);
    }
}

#[cfg(test)]
#[path = "radiance_tests.rs"]
mod tests;

/// Counters for the status: how often the light runs and rebuilds, and at
/// what size (output w, h; GI w, h).
pub(crate) mod stats {
    use std::sync::atomic::{AtomicU64, Ordering::Relaxed};
    static ENCODES: AtomicU64 = AtomicU64::new(0);
    static REBUILDS: AtomicU64 = AtomicU64::new(0);
    static SIZE: AtomicU64 = AtomicU64::new(0);
    static GI: AtomicU64 = AtomicU64::new(0);
    static FRAMES: AtomicU64 = AtomicU64::new(0);
    static INPUTS: std::sync::Mutex<[[u32; 2]; 3]> = std::sync::Mutex::new([[0; 2]; 3]);

    /// Sizes of the light, relief and surface inputs of the last run.
    pub(crate) fn note_inputs(sizes: [[u32; 2]; 3]) {
        if let Ok(mut inputs) = INPUTS.lock() {
            *inputs = sizes;
        }
    }

    /// One core frame started (frame_loop).
    pub(crate) fn note_frame() {
        FRAMES.fetch_add(1, Relaxed);
    }

    pub(crate) fn note_encode(key: (u32, u32, u32, u32)) {
        ENCODES.fetch_add(1, Relaxed);
        SIZE.store((u64::from(key.2) << 32) | u64::from(key.3), Relaxed);
        GI.store((u64::from(key.0) << 32) | u64::from(key.1), Relaxed);
    }

    pub(crate) fn note_rebuild() {
        REBUILDS.fetch_add(1, Relaxed);
    }

    /// `{ encodes, rebuilds, size: [w, h], gi: [w, h] }` (running totals).
    pub(crate) fn report() -> serde_json::Value {
        let pair = |v: u64| [v >> 32, v & 0xffff_ffff];
        serde_json::json!({
            "frames": FRAMES.load(Relaxed),
            "encodes": ENCODES.load(Relaxed),
            "rebuilds": REBUILDS.load(Relaxed),
            "size": pair(SIZE.load(Relaxed)),
            "gi": pair(GI.load(Relaxed)),
            "inputs": INPUTS.lock().map(|i| *i).unwrap_or_default(),
        })
    }
}
