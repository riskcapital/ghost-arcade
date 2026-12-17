//! 2x supersampling for Forge layers whose hard geometry edges alias (the
//! data rooms): the layer draws at twice the size into `big`, and one pass
//! averages each 2x2 block into the real output.

const SHADER: &str = r#"
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var lin: sampler;

struct V { @builtin(position) pos: vec4f, @location(0) uv: vec2f };

@vertex fn vs(@builtin(vertex_index) i: u32) -> V {
    let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
    var o: V;
    o.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0);
    o.uv = vec2f(p.x, 1.0 - p.y);
    return o;
}

// The output pixel's centre sits on the corner shared by its 2x2 source
// texels, so one bilinear tap is their exact average; four taps around it
// (a tent over 4x4) soften stair-steps a little further.
@fragment fn fs(in: V) -> @location(0) vec4f {
    let texel = 1.0 / vec2f(textureDimensions(src));
    let c = textureSampleLevel(src, lin, in.uv, 0.0);
    let a = textureSampleLevel(src, lin, in.uv + vec2f(texel.x, texel.y), 0.0)
        + textureSampleLevel(src, lin, in.uv + vec2f(-texel.x, texel.y), 0.0)
        + textureSampleLevel(src, lin, in.uv + vec2f(texel.x, -texel.y), 0.0)
        + textureSampleLevel(src, lin, in.uv + vec2f(-texel.x, -texel.y), 0.0);
    return c * 0.5 + a * 0.125;
}
"#;

pub(crate) struct Supersample {
    pub(crate) width: u32,
    pub(crate) height: u32,
    format: wgpu::TextureFormat,
    big: wgpu::TextureView,
    pipeline: wgpu::RenderPipeline,
    group: wgpu::BindGroup,
}

impl Supersample {
    /// Factor of the internal picture over the output, per axis.
    pub(crate) const FACTOR: u32 = 2;

    /// GPU bytes of the doubled picture.
    pub(crate) fn memory_bytes(&self) -> u64 {
        let pixels = u64::from(self.width * Self::FACTOR) * u64::from(self.height * Self::FACTOR);
        pixels * u64::from(self.format.block_copy_size(None).unwrap_or(4))
    }

    pub(crate) fn new(device: &wgpu::Device, width: u32, height: u32, format: wgpu::TextureFormat) -> Self {
        let big = device
            .create_texture(&wgpu::TextureDescriptor {
                label: Some("Forge Supersample"),
                size: wgpu::Extent3d { width: width * Self::FACTOR, height: height * Self::FACTOR, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            })
            .create_view(&Default::default());
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("Forge Supersample"), source: wgpu::ShaderSource::Wgsl(SHADER.into()) });
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Forge Supersample"),
            layout: None,
            vertex: wgpu::VertexState { module: &module, entry_point: Some("vs"), buffers: &[], compilation_options: Default::default() },
            fragment: Some(wgpu::FragmentState {
                module: &module,
                entry_point: Some("fs"),
                targets: &[Some(wgpu::ColorTargetState { format, blend: None, write_mask: wgpu::ColorWrites::ALL })],
                compilation_options: Default::default(),
            }),
            primitive: Default::default(),
            depth_stencil: None,
            multisample: Default::default(),
            multiview_mask: None,
            cache: None,
        });
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            ..Default::default()
        });
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Forge Supersample"),
            layout: &pipeline.get_bind_group_layout(0),
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(&big) },
                wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::Sampler(&sampler) },
            ],
        });
        Self { width, height, format, big, pipeline, group }
    }

    pub(crate) fn matches(&self, width: u32, height: u32, format: wgpu::TextureFormat) -> bool {
        (self.width, self.height, self.format) == (width, height, format)
    }

    /// The view the layer draws into, at `FACTOR` times the output size.
    pub(crate) fn view(&self) -> &wgpu::TextureView {
        &self.big
    }

    /// Average the big picture down into `output`.
    pub(crate) fn resolve(&self, encoder: &mut wgpu::CommandEncoder, output: &wgpu::TextureView) {
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("Forge Supersample Resolve"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: output,
                resolve_target: None,
                depth_slice: None,
                ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT), store: wgpu::StoreOp::Store },
            })],
            depth_stencil_attachment: None,
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });
        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, &self.group, &[]);
        pass.draw(0..3, 0..1);
    }
}
