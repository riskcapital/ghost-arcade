//! A picture behind the matter: the layer below (or any picked layer) drawn
//! full-screen at the far plane of the forge's G-buffer, so glass and
//! liquids refract and reflect the user's own content instead of a room.
//! Unlit: its colour goes straight into the HDR target, times `gain`.
//!
//! Or, with no picture, the sphere space: a dark sky all round the camera
//! crossed by slowly turning rings of light, each with pulses running along
//! it (what the glass refracts in its own studio).

use super::gbuffer::{DEPTH_FORMAT, HDR_FORMAT, NORMAL_FORMAT, VELOCITY_FORMAT};

const WGSL: &str = r#"
struct Params {
    gain: vec4f,    // gain, decode sRGB, sphere space, time
    fit: vec4f,     // uv scale xy, offset zw
    right: vec4f,   // camera right, tan half fov x
    up: vec4f,      // camera up, tan half fov y
    fwd: vec4f,     // camera forward, _
};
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

fn ring_colour(x: f32) -> vec3f {
    let k = array<vec3f, 4>(vec3f(1.0, 0.18, 0.62), vec3f(0.2, 0.75, 1.0), vec3f(0.55, 0.3, 1.0), vec3f(1.0, 0.55, 0.2));
    let f = fract(x) * 4.0;
    let i = u32(floor(f));
    return mix(k[i % 4u], k[(i + 1u) % 4u], smoothstep(0.0, 1.0, fract(f)));
}

// Rings of light on the sky sphere: each the circle where the view
// direction meets a slowly turning plane, wavering along its length, with
// pulses running round it.
fn sphere_space(d: vec3f, t: f32) -> vec3f {
    var c = vec3f(0.006, 0.004, 0.012) * (0.5 + 0.5 * (1.0 - abs(d.y)));
    for (var i = 0; i < 9; i++) {
        let fi = f32(i);
        let a = t * (0.045 + 0.013 * fi) + fi * 1.7;
        let b = t * (0.031 + 0.009 * fi) + fi * 2.3;
        let n = normalize(vec3f(sin(a) * cos(b), cos(a) * 0.8 + 0.2 * sin(b + fi), sin(a) * sin(b)));
        let u = normalize(cross(n, vec3f(0.3, 1.0, 0.1)));
        let v = cross(n, u);
        let along = atan2(dot(d, v), dot(d, u));
        let offset = 0.55 * sin(t * 0.11 + fi * 1.3) + 0.05 * sin(along * (2.0 + fi) + t * (0.35 + 0.07 * fi));
        let dist = abs(dot(d, n) - offset);
        let core = exp(-dist / 0.0022);
        let halo = exp(-dist / 0.03) * 0.12;
        let pulse = 0.25 + 0.75 * pow(0.5 + 0.5 * sin(along * 3.0 - t * (0.7 + 0.15 * fi) + fi), 8.0);
        c += ring_colour(fi / 9.0 + t * 0.012) * (core * 4.0 + halo) * pulse;
    }
    return c;
}

@fragment
fn fs(in: Out) -> G {
    let uv = in.uv * p.fit.xy + p.fit.zw;
    var g: G;
    var c = max(textureSampleLevel(picture, samp, uv, 0.0).rgb, vec3f(0.0));
    if (p.gain.y > 0.5) {
        // A display-encoded layer frame: back to linear light.
        c = select(pow((c + 0.055) / 1.055, vec3f(2.4)), c / 12.92, c <= vec3f(0.04045));
    }
    if (p.gain.z > 0.5) {
        let ndc = vec2f(in.uv.x * 2.0 - 1.0, 1.0 - in.uv.y * 2.0);
        let d = normalize(p.fwd.xyz + p.right.xyz * ndc.x * p.right.w + p.up.xyz * ndc.y * p.up.w);
        c = sphere_space(d, p.gain.w);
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
    right: [f32; 4],
    up: [f32; 4],
    fwd: [f32; 4],
}

pub(crate) struct Backdrop {
    pipeline: wgpu::RenderPipeline,
    layout: wgpu::BindGroupLayout,
    sampler: wgpu::Sampler,
    uniforms: wgpu::Buffer,
    group: Option<wgpu::BindGroup>,
    /// What the sphere space binds in the picture's place.
    blank: wgpu::TextureView,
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
        let blank = device
            .create_texture(&wgpu::TextureDescriptor {
                label: Some("Forge Backdrop Blank"),
                size: wgpu::Extent3d { width: 1, height: 1, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba8Unorm,
                usage: wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            })
            .create_view(&Default::default());
        Self { pipeline, layout, sampler, uniforms, group: None, blank }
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

    /// The sphere space round `camera` (seen at `aspect`) at `time` seconds.
    pub(crate) fn set_sphere_space(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, camera: &super::camera::Camera, aspect: f32, time: f32) {
        // Use the same rolled basis as the glass and mesh passes.
        let view = camera.view();
        let right = [view[0][0], view[1][0], view[2][0]];
        let up = [view[0][1], view[1][1], view[2][1]];
        let fwd = [-view[0][2], -view[1][2], -view[2][2]];
        let tan_y = (camera.fov_y(aspect) * 0.5).tan();
        let params = Params {
            gain: [1.0, 0.0, 1.0, time],
            fit: [1.0, 1.0, 0.0, 0.0],
            right: [right[0], right[1], right[2], tan_y * aspect],
            up: [up[0], up[1], up[2], tan_y],
            fwd: [fwd[0], fwd[1], fwd[2], 0.0],
        };
        queue.write_buffer(&self.uniforms, 0, bytemuck::bytes_of(&params));
        let blank = self.blank.clone();
        self.bind_group(device, &blank);
    }

    pub(crate) fn set_black(&mut self, device: &wgpu::Device, queue: &wgpu::Queue) {
        let blank = self.blank.clone();
        self.bind(device, queue, Some(&blank), [1.0, 1.0, 0.0, 0.0], 0.0, false);
    }

    pub(crate) fn clear(&mut self) {
        self.group = None;
    }

    fn bind(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, view: Option<&wgpu::TextureView>, fit: [f32; 4], gain: f32, decode: bool) {
        let Some(view) = view else {
            self.group = None;
            return;
        };
        let params = Params { gain: [gain, if decode { 1.0 } else { 0.0 }, 0.0, 0.0], fit, right: [0.0; 4], up: [0.0; 4], fwd: [0.0; 4] };
        queue.write_buffer(&self.uniforms, 0, bytemuck::bytes_of(&params));
        self.bind_group(device, view);
    }

    fn bind_group(&mut self, device: &wgpu::Device, view: &wgpu::TextureView) {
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
