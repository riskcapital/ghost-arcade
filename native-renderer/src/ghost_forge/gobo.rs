//! Live and living procedural gobos: a layer's picture or one of 10 loop-aware
//! animated procedural gobos (`gobo_proc.wgsl`) projected through a spot light,
//! onto lit surfaces and through the haze alike (`gobo()` in `LIGHT_FNS`).
//!
//! Up to four per scene, in one mipmapped texture array (`GOBO_SLOTS` layers of
//! `GOBO_SIZE`² with `GOBO_MIPS` mip levels for smooth `gobo_blur` defocus) at
//! binding 7 of the lit frame. Uses persistent per-slot uniform buffers and
//! `gpu_object_cache::bind_group` for zero per-frame GPU allocation churn.

pub(crate) const GOBO_SLOTS: u32 = 4;
pub(crate) const GOBO_SIZE: u32 = 512;
pub(crate) const GOBO_MIPS: u32 = 4;
const FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;

/// 10 curated loop-aware animated procedural gobos (`gobo_proc.wgsl`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub(crate) enum ProcGoboKind {
    StormClouds = 0,
    WaterCaustics = 1,
    ForestCanopy = 2,
    VenetianBlinds = 3,
    CathedralRose = 4,
    PrismFan = 5,
    LaserGrid = 6,
    RainWindow = 7,
    ArchColonnade = 8,
    BreakupFoliage = 9,
}

impl ProcGoboKind {
    pub(crate) fn parse(name: &str) -> Option<Self> {
        Some(match name.trim().to_ascii_lowercase().replace(['_', ' '], "-").as_str() {
            "storm-clouds" | "clouds" | "storm" => Self::StormClouds,
            "water-caustics" | "caustics" | "water" => Self::WaterCaustics,
            "forest-canopy" | "canopy" | "forest" | "leaves" => Self::ForestCanopy,
            "venetian-blinds" | "blinds" | "slats" => Self::VenetianBlinds,
            "cathedral-rose" | "rose" | "stained-glass" => Self::CathedralRose,
            "prism-fan" | "prism" | "rainbow" => Self::PrismFan,
            "laser-grid" | "grid" | "slits" => Self::LaserGrid,
            "rain-window" | "rain" | "raindrops" => Self::RainWindow,
            "arch-colonnade" | "arches" | "colonnade" => Self::ArchColonnade,
            "breakup-foliage" | "breakup" | "foliage" | "grit" => Self::BreakupFoliage,
            _ => return None,
        })
    }
}

/// Parameters for one animated procedural gobo rendered into a `GoboAtlas` slot.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct ProcGoboSpec {
    pub(crate) kind: ProcGoboKind,
    pub(crate) scale: f32,
    pub(crate) speed: f32,
    pub(crate) contrast: f32,
    pub(crate) color_mix: f32,
    pub(crate) tint_a: [f32; 3],
    pub(crate) tint_b: [f32; 3],
    pub(crate) strength: f32,
}

impl Default for ProcGoboSpec {
    fn default() -> Self {
        Self {
            kind: ProcGoboKind::StormClouds,
            scale: 1.0,
            speed: 0.4,
            contrast: 1.2,
            color_mix: 0.75,
            tint_a: [1.0, 1.0, 1.0],
            tint_b: [0.15, 0.35, 0.9],
            strength: 1.0,
        }
    }
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct ProcGoboUniforms {
    params0: [f32; 4],
    params1: [f32; 4],
    tint_a: [f32; 4],
    tint_b: [f32; 4],
}

const BLIT: &str = r#"
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var<uniform> rect: vec4f; // x, y, w, h in the source's uv

struct Out { @builtin(position) pos: vec4f, @location(0) uv: vec2f };

@vertex
fn vs(@builtin(vertex_index) v: u32) -> Out {
    let p = vec2f(f32((v << 1u) & 2u), f32(v & 2u));
    var out: Out;
    out.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0);
    out.uv = vec2f(p.x, 1.0 - p.y);
    return out;
}

@fragment
fn fs(in: Out) -> @location(0) vec4f {
    let c = textureSampleLevel(src, smp, rect.xy + in.uv * rect.zw, 0.0);
    // The picture's light: transparent parts pass none.
    return vec4f(c.rgb * c.a, 1.0);
}
"#;

const DOWNSAMPLE: &str = r#"
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var smp: sampler;

struct Out { @builtin(position) pos: vec4f, @location(0) uv: vec2f };

@vertex
fn vs(@builtin(vertex_index) v: u32) -> Out {
    let p = vec2f(f32((v << 1u) & 2u), f32(v & 2u));
    var out: Out;
    out.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0);
    out.uv = vec2f(p.x, 1.0 - p.y);
    return out;
}

@fragment
fn fs(in: Out) -> @location(0) vec4f {
    let t = 0.5 / vec2f(textureDimensions(src));
    let c = 0.25 * (
        textureSampleLevel(src, smp, in.uv + vec2f(-t.x, -t.y), 0.0)
        + textureSampleLevel(src, smp, in.uv + vec2f(t.x, -t.y), 0.0)
        + textureSampleLevel(src, smp, in.uv + vec2f(-t.x, t.y), 0.0)
        + textureSampleLevel(src, smp, in.uv + vec2f(t.x, t.y), 0.0)
    );
    return vec4f(c.rgb, 1.0);
}
"#;

/// The gobo slots, live blit, procedural animated gobo generator, and mip chain.
pub(crate) struct GoboAtlas {
    texture: wgpu::Texture,
    /// All slots and mips, for the lit frame's binding 7.
    pub(crate) view: wgpu::TextureView,
    /// `[slot][mip]` single-layer single-mip views for rendering & downsampling.
    mips: Vec<Vec<wgpu::TextureView>>,
    pipeline: wgpu::RenderPipeline,
    layout: wgpu::BindGroupLayout,
    proc_pipeline: wgpu::RenderPipeline,
    proc_layout: wgpu::BindGroupLayout,
    down_pipeline: wgpu::RenderPipeline,
    down_layout: wgpu::BindGroupLayout,
    rect_bufs: Vec<wgpu::Buffer>,
    proc_bufs: Vec<wgpu::Buffer>,
    sampler: wgpu::Sampler,
}

impl GoboAtlas {
    pub(crate) fn new(device: &wgpu::Device) -> Self {
        Self::with_size(device, GOBO_SIZE)
    }

    /// Slots of `size`² (the sims' projectors throw full pictures, sharper
    /// than a lamp's gobo needs).
    pub(crate) fn with_size(device: &wgpu::Device, size: u32) -> Self {
        let mip_count = GOBO_MIPS.min(size.max(1).ilog2() + 1);
        let texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Forge Gobos"),
            size: wgpu::Extent3d { width: size, height: size, depth_or_array_layers: GOBO_SLOTS },
            mip_level_count: mip_count,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: FORMAT,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::RENDER_ATTACHMENT,
            view_formats: &[],
        });
        let view = texture.create_view(&wgpu::TextureViewDescriptor {
            dimension: Some(wgpu::TextureViewDimension::D2Array),
            ..Default::default()
        });
        let mips: Vec<Vec<wgpu::TextureView>> = (0..GOBO_SLOTS)
            .map(|layer| {
                (0..mip_count)
                    .map(|mip| {
                        texture.create_view(&wgpu::TextureViewDescriptor {
                            dimension: Some(wgpu::TextureViewDimension::D2),
                            base_array_layer: layer,
                            array_layer_count: Some(1),
                            base_mip_level: mip,
                            mip_level_count: Some(1),
                            ..Default::default()
                        })
                    })
                    .collect()
            })
            .collect();

        let entry = |binding, ty| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::FRAGMENT,
            ty,
            count: None,
        };
        let tex_d2 = wgpu::BindingType::Texture {
            sample_type: wgpu::TextureSampleType::Float { filterable: true },
            view_dimension: wgpu::TextureViewDimension::D2,
            multisampled: false,
        };
        let smp_ty = wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering);

        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Gobo Blit"),
            entries: &[entry(0, tex_d2), entry(1, smp_ty), super::uniform_layout_entry(2, wgpu::ShaderStages::FRAGMENT)],
        });
        let proc_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Proc Gobo"),
            entries: &[super::uniform_layout_entry(0, wgpu::ShaderStages::FRAGMENT)],
        });
        let down_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Gobo Mip"),
            entries: &[entry(0, tex_d2), entry(1, smp_ty)],
        });

        let make_pipe = |label: &str, bgl: &wgpu::BindGroupLayout, src: &str| {
            let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some(label),
                source: wgpu::ShaderSource::Wgsl(src.into()),
            });
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some(label),
                layout: Some(&device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                    label: None,
                    bind_group_layouts: &[Some(bgl)],
                    immediate_size: 0,
                })),
                vertex: wgpu::VertexState {
                    module: &module,
                    entry_point: Some("vs"),
                    compilation_options: Default::default(),
                    buffers: &[],
                },
                primitive: Default::default(),
                depth_stencil: None,
                multisample: Default::default(),
                fragment: Some(wgpu::FragmentState {
                    module: &module,
                    entry_point: Some("fs"),
                    compilation_options: Default::default(),
                    targets: &[Some(wgpu::ColorTargetState {
                        format: FORMAT,
                        blend: None,
                        write_mask: wgpu::ColorWrites::ALL,
                    })],
                }),
                multiview_mask: None,
                cache: None,
            })
        };

        let pipeline = make_pipe("Forge Gobo Blit", &layout, BLIT);
        let proc_pipeline = make_pipe("Forge Proc Gobo", &proc_layout, include_str!("gobo_proc.wgsl"));
        let down_pipeline = make_pipe("Forge Gobo Mip", &down_layout, DOWNSAMPLE);

        let rect_bufs = (0..GOBO_SLOTS)
            .map(|_| {
                device.create_buffer(&wgpu::BufferDescriptor {
                    label: Some("Forge Gobo Rect"),
                    size: std::mem::size_of::<[f32; 4]>() as u64,
                    usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                    mapped_at_creation: false,
                })
            })
            .collect();
        let proc_bufs = (0..GOBO_SLOTS)
            .map(|_| {
                device.create_buffer(&wgpu::BufferDescriptor {
                    label: Some("Forge Proc Gobo Uniforms"),
                    size: std::mem::size_of::<ProcGoboUniforms>() as u64,
                    usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                    mapped_at_creation: false,
                })
            })
            .collect();

        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("Forge Gobo"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            mipmap_filter: wgpu::MipmapFilterMode::Linear,
            ..Default::default()
        });
        Self {
            texture,
            view,
            mips,
            pipeline,
            layout,
            proc_pipeline,
            proc_layout,
            down_pipeline,
            down_layout,
            rect_bufs,
            proc_bufs,
            sampler,
        }
    }

    fn build_mips(&self, device: &wgpu::Device, encoder: &mut wgpu::CommandEncoder, slot: usize) {
        let Some(slot_mips) = self.mips.get(slot) else { return };
        for mip in 1..slot_mips.len() {
            let group = crate::gpu_object_cache::bind_group(device, Some("Forge Gobo Mip"), &self.down_layout, &[
                wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(&slot_mips[mip - 1]) },
                wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::Sampler(&self.sampler) },
            ]);
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("Forge Gobo Mip"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &slot_mips[mip],
                    resolve_target: None,
                    ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::BLACK), store: wgpu::StoreOp::Store },
                    depth_slice: None,
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            pass.set_pipeline(&self.down_pipeline);
            pass.set_bind_group(0, &group, &[]);
            pass.draw(0..3, 0..1);
        }
    }

    /// Copy `source` (its `rect`: x, y, w, h in uv) into gobo slot `slot` and
    /// update its mip chain for `gobo_blur`.
    pub(crate) fn update(
        &self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        slot: usize,
        source: &wgpu::TextureView,
        rect: [f32; 4],
    ) {
        let Some(slot_mips) = self.mips.get(slot) else { return };
        let rect_buf = &self.rect_bufs[slot];
        queue.write_buffer(rect_buf, 0, bytemuck::cast_slice(&rect));
        let group = crate::gpu_object_cache::bind_group(device, Some("Forge Gobo Blit"), &self.layout, &[
            wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(source) },
            wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::Sampler(&self.sampler) },
            wgpu::BindGroupEntry { binding: 2, resource: rect_buf.as_entire_binding() },
        ]);
        let slot_timing = crate::pass_timing::slot("forge-gobo");
        {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("Forge Gobo Blit"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &slot_mips[0],
                    resolve_target: None,
                    ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::BLACK), store: wgpu::StoreOp::Store },
                    depth_slice: None,
                })],
                depth_stencil_attachment: None,
                timestamp_writes: crate::pass_timing::render_writes(&slot_timing),
                occlusion_query_set: None,
                multiview_mask: None,
            });
            pass.set_pipeline(&self.pipeline);
            pass.set_bind_group(0, &group, &[]);
            pass.draw(0..3, 0..1);
        }
        self.build_mips(device, encoder, slot);
    }

    /// Render one of the 10 living animated procedural gobos into `slot` with
    /// exact `loop_period` closure and mip-chain blur levels.
    pub(crate) fn update_procedural(
        &self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        slot: usize,
        spec: &ProcGoboSpec,
        time: f32,
        loop_period: f32,
    ) {
        let Some(slot_mips) = self.mips.get(slot) else { return };
        let u = ProcGoboUniforms {
            params0: [spec.kind as u32 as f32, time, spec.scale, loop_period.max(0.0)],
            params1: [spec.contrast, spec.color_mix, spec.speed, 0.0],
            tint_a: [spec.tint_a[0], spec.tint_a[1], spec.tint_a[2], 1.0],
            tint_b: [spec.tint_b[0], spec.tint_b[1], spec.tint_b[2], 1.0],
        };
        let buf = &self.proc_bufs[slot];
        queue.write_buffer(buf, 0, bytemuck::bytes_of(&u));
        let group = crate::gpu_object_cache::bind_group(device, Some("Forge Proc Gobo"), &self.proc_layout, &[
            wgpu::BindGroupEntry { binding: 0, resource: buf.as_entire_binding() },
        ]);
        let slot_timing = crate::pass_timing::slot("forge-gobo-proc");
        {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("Forge Proc Gobo"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &slot_mips[0],
                    resolve_target: None,
                    ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::BLACK), store: wgpu::StoreOp::Store },
                    depth_slice: None,
                })],
                depth_stencil_attachment: None,
                timestamp_writes: crate::pass_timing::render_writes(&slot_timing),
                occlusion_query_set: None,
                multiview_mask: None,
            });
            pass.set_pipeline(&self.proc_pipeline);
            pass.set_bind_group(0, &group, &[]);
            pass.draw(0..3, 0..1);
        }
        self.build_mips(device, encoder, slot);
    }

    #[cfg(test)]
    pub(crate) fn texture(&self) -> &wgpu::Texture {
        &self.texture
    }
}

/// A picture for tests and the bench: a bright test card (bars over black).
#[cfg(test)]
pub(crate) fn test_card(device: &wgpu::Device, queue: &wgpu::Queue) -> (wgpu::Texture, wgpu::TextureView) {
    let size = 256u32;
    let (texture, view) = super::gbuffer::target_texture(device, "Gobo Test Card", size, size, wgpu::TextureFormat::Rgba8Unorm);
    let mut px = vec![0u8; (size * size * 4) as usize];
    for y in 0..size {
        for x in 0..size {
            let i = ((y * size + x) * 4) as usize;
            let bar = (x / 32) % 2 == 0;
            let hue = [[255, 60, 40], [40, 200, 255], [255, 220, 60], [120, 255, 120]][((x / 64) % 4) as usize];
            if bar && y % 64 > 8 {
                px[i..i + 3].copy_from_slice(&hue);
            }
            px[i + 3] = 255;
        }
    }
    queue.write_texture(
        texture.as_image_copy(),
        &px,
        wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(size * 4), rows_per_image: None },
        wgpu::Extent3d { width: size, height: size, depth_or_array_layers: 1 },
    );
    (texture, view)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn proc_gobo_shader_validates_with_naga() {
        let src = include_str!("gobo_proc.wgsl");
        let module = naga::front::wgsl::parse_str(src).unwrap_or_else(|e| panic!("{}", e.emit_to_string(src)));
        naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::empty())
            .validate(&module)
            .unwrap();
    }

    #[test]
    fn proc_gobo_kind_parses_all_ten_names() {
        let names = [
            "storm-clouds", "water-caustics", "forest-canopy", "venetian-blinds", "cathedral-rose",
            "prism-fan", "laser-grid", "rain-window", "arch-colonnade", "breakup-foliage",
        ];
        for (idx, name) in names.iter().enumerate() {
            assert_eq!(ProcGoboKind::parse(name).map(|k| k as u32), Some(idx as u32), "{name}");
        }
    }
}
