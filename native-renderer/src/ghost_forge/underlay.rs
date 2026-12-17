//! A picture under a Forge layer's finished frame: the camera behind a
//! HandFX look drawn by Apparition (Show camera, Camera opacity).
//!
//! Drawn after the scene, "destination over": where the scene is opaque it
//! stays, where it is keyed away (Background opacity) the picture shows
//! through. The picture fills the frame (stretched, as the classic HandFX
//! graph shows the camera, so tracked landmarks stay on the hands) and is
//! mirrored with the selfie view.

const WGSL: &str = r#"
struct Params { p: vec4f };   // opacity, mirror, decode sRGB, _
@group(0) @binding(0) var<uniform> u: Params;
@group(0) @binding(1) var picture: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;

struct Out { @builtin(position) pos: vec4f, @location(0) uv: vec2f };

@vertex
fn vs(@builtin(vertex_index) i: u32) -> Out {
    let x = f32((i << 1u) & 2u);
    let y = f32(i & 2u);
    var o: Out;
    o.pos = vec4f(x * 2.0 - 1.0, 1.0 - y * 2.0, 0.0, 1.0);
    o.uv = vec2f(x, y);
    return o;
}

@fragment
fn fs(in: Out) -> @location(0) vec4f {
    var uv = in.uv;
    if (u.p.y > 0.5) { uv.x = 1.0 - uv.x; }
    let c = textureSampleLevel(picture, samp, uv, 0.0).rgb;
    return vec4f(c * u.p.x, u.p.x);
}
"#;

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct Params {
    p: [f32; 4],
}

/// What goes under the frame: opacity (0..1) and whether to mirror it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct UnderlaySettings {
    pub(crate) opacity: f32,
    pub(crate) mirror: bool,
}

impl UnderlaySettings {
    /// `underlay: { opacity, mirror }` in the scene description, or None.
    pub(crate) fn parse(v: &serde_json::Value) -> Option<Self> {
        let u = v.get("underlay").filter(|u| u.is_object())?;
        let opacity = u.get("opacity").and_then(serde_json::Value::as_f64).unwrap_or(1.0).clamp(0.0, 1.0) as f32;
        (opacity > 0.0).then(|| Self { opacity, mirror: u.get("mirror").and_then(serde_json::Value::as_bool).unwrap_or(false) })
    }
}

pub(crate) struct Underlay {
    pipeline: wgpu::RenderPipeline,
    layout: wgpu::BindGroupLayout,
    sampler: wgpu::Sampler,
    uniforms: wgpu::Buffer,
    format: wgpu::TextureFormat,
}

impl Underlay {
    pub(crate) fn new(device: &wgpu::Device, format: wgpu::TextureFormat) -> Self {
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Underlay"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
            ],
        });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("Forge Underlay"), source: wgpu::ShaderSource::Wgsl(WGSL.into()) });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("Forge Underlay"),
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        // Destination over: the frame keeps what it drew; the picture fills
        // what it left see-through.
        let blend = wgpu::BlendState {
            color: wgpu::BlendComponent { src_factor: wgpu::BlendFactor::OneMinusDstAlpha, dst_factor: wgpu::BlendFactor::DstAlpha, operation: wgpu::BlendOperation::Add },
            alpha: wgpu::BlendComponent { src_factor: wgpu::BlendFactor::OneMinusDstAlpha, dst_factor: wgpu::BlendFactor::One, operation: wgpu::BlendOperation::Add },
        };
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Forge Underlay"),
            layout: Some(&pipeline_layout),
            vertex: wgpu::VertexState { module: &module, entry_point: Some("vs"), compilation_options: Default::default(), buffers: &[] },
            fragment: Some(wgpu::FragmentState {
                module: &module,
                entry_point: Some("fs"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState { format, blend: Some(blend), write_mask: wgpu::ColorWrites::ALL })],
            }),
            primitive: wgpu::PrimitiveState::default(),
            depth_stencil: None,
            multisample: Default::default(),
            multiview_mask: None,
            cache: None,
        });
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("Forge Underlay"),
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        let uniforms = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge Underlay"),
            size: std::mem::size_of::<Params>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        Self { pipeline, layout, sampler, uniforms, format }
    }

    pub(crate) fn matches(&self, format: wgpu::TextureFormat) -> bool {
        self.format == format
    }

    /// Put `picture` under what `target` holds.
    pub(crate) fn draw(&self, device: &wgpu::Device, queue: &wgpu::Queue, encoder: &mut wgpu::CommandEncoder, target: &wgpu::TextureView, picture: &wgpu::TextureView, settings: UnderlaySettings) {
        queue.write_buffer(&self.uniforms, 0, bytemuck::bytes_of(&Params { p: [settings.opacity, if settings.mirror { 1.0 } else { 0.0 }, 0.0, 0.0] }));
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Forge Underlay"),
            layout: &self.layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: self.uniforms.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(picture) },
                wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::Sampler(&self.sampler) },
            ],
        });
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("Forge Underlay"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: target,
                depth_slice: None,
                resolve_target: None,
                ops: wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store },
            })],
            depth_stencil_attachment: None,
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });
        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, &group, &[]);
        pass.draw(0..3, 0..1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_underlay_only_when_it_shows() {
        let on = UnderlaySettings::parse(&serde_json::json!({ "underlay": { "opacity": 0.5, "mirror": true } })).unwrap();
        assert_eq!(on, UnderlaySettings { opacity: 0.5, mirror: true });
        assert!(UnderlaySettings::parse(&serde_json::json!({ "underlay": { "opacity": 0 } })).is_none());
        assert!(UnderlaySettings::parse(&serde_json::json!({})).is_none());
    }
}
