//! Live gobos: a layer's picture projected through a spot light, onto lit
//! surfaces and through the haze alike (`gobo()` in the shared light
//! functions reads it for both).
//!
//! Up to four per scene, in one texture array (`GOBO_SLOTS` layers of
//! `GOBO_SIZE`²) at binding 7 of the lit frame, so every 3D pipeline takes a
//! single binding however many spots carry a picture. Each frame the picked
//! layers' current frames are blitted into their slots (their source rect,
//! stretched to the square the spot's cone projects).


pub(crate) const GOBO_SLOTS: u32 = 4;
pub(crate) const GOBO_SIZE: u32 = 512;
const FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;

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

/// The gobo slots and the blit that fills them.
pub(crate) struct GoboAtlas {
    texture: wgpu::Texture,
    /// All slots, for the lit frame's binding 7.
    pub(crate) view: wgpu::TextureView,
    slots: Vec<wgpu::TextureView>,
    pipeline: wgpu::RenderPipeline,
    layout: wgpu::BindGroupLayout,
    sampler: wgpu::Sampler,
}

impl GoboAtlas {
    pub(crate) fn new(device: &wgpu::Device) -> Self {
        Self::with_size(device, GOBO_SIZE)
    }

    /// Slots of `size`² (the sims' projectors throw full pictures, sharper
    /// than a lamp's gobo needs).
    pub(crate) fn with_size(device: &wgpu::Device, size: u32) -> Self {
        let texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Forge Gobos"),
            size: wgpu::Extent3d { width: size, height: size, depth_or_array_layers: GOBO_SLOTS },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: FORMAT,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::RENDER_ATTACHMENT,
            view_formats: &[],
        });
        let view = texture.create_view(&wgpu::TextureViewDescriptor { dimension: Some(wgpu::TextureViewDimension::D2Array), ..Default::default() });
        let slots = (0..GOBO_SLOTS)
            .map(|layer| texture.create_view(&wgpu::TextureViewDescriptor {
                dimension: Some(wgpu::TextureViewDimension::D2),
                base_array_layer: layer,
                array_layer_count: Some(1),
                ..Default::default()
            }))
            .collect();
        let entry = |binding, ty| wgpu::BindGroupLayoutEntry { binding, visibility: wgpu::ShaderStages::FRAGMENT, ty, count: None };
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Gobo Blit"),
            entries: &[
                entry(0, wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: true }, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false }),
                entry(1, wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering)),
                super::uniform_layout_entry(2, wgpu::ShaderStages::FRAGMENT),
            ],
        });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("Forge Gobo Blit"), source: wgpu::ShaderSource::Wgsl(BLIT.into()) });
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Forge Gobo Blit"),
            layout: Some(&device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: None, bind_group_layouts: &[Some(&layout)], immediate_size: 0 })),
            vertex: wgpu::VertexState { module: &module, entry_point: Some("vs"), compilation_options: Default::default(), buffers: &[] },
            primitive: Default::default(),
            depth_stencil: None,
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &module,
                entry_point: Some("fs"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState { format: FORMAT, blend: None, write_mask: wgpu::ColorWrites::ALL })],
            }),
            multiview_mask: None,
            cache: None,
        });
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("Forge Gobo"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        Self { texture, view, slots, pipeline, layout, sampler }
    }

    /// Copy `source` (its `rect`: x, y, w, h in uv) into gobo slot `slot`.
    pub(crate) fn update(&self, device: &wgpu::Device, encoder: &mut wgpu::CommandEncoder, slot: usize, source: &wgpu::TextureView, rect: [f32; 4]) {
        use wgpu::util::DeviceExt;
        let Some(target) = self.slots.get(slot) else { return };
        let rect = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("Forge Gobo Rect"),
            contents: bytemuck::cast_slice(&rect),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: None,
            layout: &self.layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(source) },
                wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::Sampler(&self.sampler) },
                wgpu::BindGroupEntry { binding: 2, resource: rect.as_entire_binding() },
            ],
        });
        let slot_timing = crate::pass_timing::slot("forge-gobo");
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("Forge Gobo Blit"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: target,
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
    queue.write_texture(texture.as_image_copy(), &px, wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(size * 4), rows_per_image: None }, wgpu::Extent3d { width: size, height: size, depth_or_array_layers: 1 });
    (texture, view)
}
