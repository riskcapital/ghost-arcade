//! A picture behind the matter: the layer below (or any picked layer) drawn
//! full-screen at the far plane of the forge's G-buffer, so glass and
//! liquids refract and reflect the user's own content instead of a room.
//! Unlit: its colour goes straight into the HDR target, times `gain`.

use super::gbuffer::{DEPTH_FORMAT, HDR_FORMAT, NORMAL_FORMAT, VELOCITY_FORMAT};

const WGSL: &str = r#"
struct Params { gain: vec4f, fit: vec4f };   // gain, decode sRGB; uv scale xy, offset zw
@group(0) @binding(0) var<uniform> p: Params;
@group(0) @binding(1) var picture: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;

struct Out { @builtin(position) pos: vec4f, @location(0) uv: vec2f };

@vertex
fn vs(@builtin(vertex_index) i: u32) -> Out {
    let x = f32((i << 1u) & 2u);
    let y = f32(i & 2u);
    var o: Out;
    o.pos = vec4f(x * 2.0 - 1.0, 1.0 - y * 2.0, 1.0, 1.0);
    o.uv = vec2f(x, y);
    return o;
}

struct G { @location(0) color: vec4f, @location(1) norm_rough: vec4f, @location(2) velocity: vec2f };

@fragment
fn fs(in: Out) -> G {
    let uv = in.uv * p.fit.xy + p.fit.zw;
    var g: G;
    var c = max(textureSampleLevel(picture, samp, uv, 0.0).rgb, vec3f(0.0));
    if (p.gain.y > 0.5) {
        // A display-encoded layer frame: back to linear light.
        c = select(pow((c + 0.055) / 1.055, vec3f(2.4)), c / 12.92, c <= vec3f(0.04045));
    }
    g.color = vec4f(c * p.gain.x, 1.0);
    g.norm_rough = vec4f(0.0, 0.0, 0.0, 1.0);
    g.velocity = vec2f(0.0);
    return g;
}
"#;

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct Params {
    gain: [f32; 4],
    fit: [f32; 4],
}

pub(crate) struct Backdrop {
    pipeline: wgpu::RenderPipeline,
    layout: wgpu::BindGroupLayout,
    sampler: wgpu::Sampler,
    uniforms: wgpu::Buffer,
    group: Option<wgpu::BindGroup>,
}

impl Backdrop {
    pub(crate) fn new(device: &wgpu::Device) -> Self {
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Backdrop"),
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
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("Forge Backdrop"), source: wgpu::ShaderSource::Wgsl(WGSL.into()) });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("Forge Backdrop"),
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        let target = |format| Some(wgpu::ColorTargetState { format, blend: None, write_mask: wgpu::ColorWrites::ALL });
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Forge Backdrop"),
            layout: Some(&pipeline_layout),
            vertex: wgpu::VertexState { module: &module, entry_point: Some("vs"), compilation_options: Default::default(), buffers: &[] },
            fragment: Some(wgpu::FragmentState {
                module: &module,
                entry_point: Some("fs"),
                compilation_options: Default::default(),
                targets: &[target(HDR_FORMAT), target(NORMAL_FORMAT), target(VELOCITY_FORMAT)],
            }),
            primitive: wgpu::PrimitiveState::default(),
            depth_stencil: Some(wgpu::DepthStencilState {
                format: DEPTH_FORMAT,
                depth_write_enabled: Some(false),
                depth_compare: Some(wgpu::CompareFunction::Always),
                stencil: Default::default(),
                bias: Default::default(),
            }),
            multisample: Default::default(),
            multiview_mask: None,
            cache: None,
        });
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("Forge Backdrop"),
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        let uniforms = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge Backdrop"),
            size: std::mem::size_of::<Params>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        Self { pipeline, layout, sampler, uniforms, group: None }
    }

    /// Show `view` (a linear-filterable colour texture of `size`) behind the
    /// matter, covering a frame of `frame` px, times `gain`. None: no backdrop.
    pub(crate) fn set(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, view: Option<&wgpu::TextureView>, size: [u32; 2], frame: [u32; 2], gain: f32) {
        // Cover: fill the frame, cropping the picture's longer side.
        let (pa, fa) = (size[0] as f32 / size[1].max(1) as f32, frame[0] as f32 / frame[1].max(1) as f32);
        let (sx, sy) = if pa > fa { (fa / pa, 1.0) } else { (1.0, pa / fa) };
        self.bind(device, queue, view, [sx, sy, (1.0 - sx) * 0.5, (1.0 - sy) * 0.5], gain, false);
    }

    /// Show a layer's frame: the `rect` ([x, y, w, h] in uv) of a slot that
    /// holds display-encoded colour, stretched over the frame as the
    /// compositor shows a full-frame layer.
    pub(crate) fn set_layer_frame(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, view: &wgpu::TextureView, rect: [f32; 4]) {
        self.bind(device, queue, Some(view), [rect[2], rect[3], rect[0], rect[1]], 1.0, true);
    }

    pub(crate) fn clear(&mut self) {
        self.group = None;
    }

    fn bind(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, view: Option<&wgpu::TextureView>, fit: [f32; 4], gain: f32, decode: bool) {
        let Some(view) = view else {
            self.group = None;
            return;
        };
        let params = Params { gain: [gain, if decode { 1.0 } else { 0.0 }, 0.0, 0.0], fit };
        queue.write_buffer(&self.uniforms, 0, bytemuck::bytes_of(&params));
        self.group = Some(device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Forge Backdrop"),
            layout: &self.layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: self.uniforms.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(view) },
                wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::Sampler(&self.sampler) },
            ],
        }));
    }

    pub(crate) fn is_set(&self) -> bool {
        self.group.is_some()
    }

    /// Into the G-buffer pass, before anything else draws.
    pub(crate) fn draw(&self, pass: &mut wgpu::RenderPass<'_>) {
        if let Some(group) = &self.group {
            pass.set_pipeline(&self.pipeline);
            pass.set_bind_group(0, group, &[]);
            pass.draw(0..3, 0..1);
        }
    }
}
