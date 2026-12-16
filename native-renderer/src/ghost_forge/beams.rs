//! Light beams and laser lines through haze, as a concert photograph shows
//! them: crisp shafts from each fixture's lens, brightest near the lens and
//! widening as they throw, broken up by drifting haze, hidden behind
//! anything in front of them, with a hot spot where the lens faces you.
//!
//! The froxel fog (`volumetrics.rs`) lights haze from at most
//! `MAX_LIGHTS` spots at froxel resolution, too few and too soft for a
//! rig of forty movers and a dozen laser fans. Each beam here is instead
//! scattered analytically: the view ray's closest approach to the beam's
//! axis gives a Gaussian profile across the shaft (Sun et al.'s single
//! scattering from a line source, reduced to its closest-approach term),
//! with the occluding depth from the G-buffer. Every beam is one instance
//! of a closed cone that bounds it, back faces only, so each pixel is
//! shaded once per beam; added into the HDR scene before the lens (bloom,
//! temporal AA), so the shafts bloom and stay steady.

/// One beam (or laser line), as the shader reads it (64 bytes).
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq, bytemuck::Pod, bytemuck::Zeroable)]
pub(crate) struct Beam {
    /// The lens (xyz) and how far the beam throws (w, metres).
    pub(crate) apex: [f32; 4],
    /// Where it points (unit xyz) and the tangent of its half angle (w).
    pub(crate) dir: [f32; 4],
    /// Its colour times its power (rgb) and its radius at the lens (w).
    pub(crate) color: [f32; 4],
    /// Haze breakup 0..1, lens hot spot, minimum width in pixels (lasers
    /// stay visible and smooth however far), and how much haze there is
    /// to show it (0: none).
    pub(crate) params: [f32; 4],
}

/// Cone sides of each beam's bounding volume.
const SIDES: u32 = 12;

const SHADER: &str = r#"
struct Beam { apex: vec4f, dir: vec4f, color: vec4f, params: vec4f };
@group(0) @binding(1) var depth_tex: texture_depth_2d;
@group(0) @binding(2) var<storage, read> beams: array<Beam>;

const SIDES: u32 = 12u;

struct VOut {
    @builtin(position) pos: vec4f,
    @location(0) world: vec3f,
    @location(1) @interpolate(flat) id: u32,
};

fn radius(b: Beam, s: f32) -> f32 {
    return b.color.w + max(s, 0.0) * b.dir.w;
}

// The cone bounding beam `i`: from just behind the lens (room for the hot
// spot) to its throw, 2.5 radii plus a margin wide. Triangles wound
// outward: sides, the far cap, the near cap.
@vertex
fn vs(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> VOut {
    let b = beams[i];
    let d = b.dir.xyz;
    let refv = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(d.y) > 0.99);
    let u = normalize(cross(d, refv));
    let w = cross(d, u);
    let tri = v / 3u;
    let corner = v % 3u;
    let seg = tri % SIDES;
    let kind = tri / SIDES;
    let s0 = -0.4;
    let s1 = b.apex.w;
    let r0 = radius(b, 0.0) * 2.5 + 0.45;
    let r1 = radius(b, s1) * 2.5 + 0.3;
    let a0 = f32(seg) / f32(SIDES) * 6.2831853;
    let a1 = f32(seg + 1u) / f32(SIDES) * 6.2831853;
    let k0 = u * cos(a0) + w * sin(a0);
    let k1 = u * cos(a1) + w * sin(a1);
    let p00 = b.apex.xyz + d * s0 + k0 * r0;
    let p01 = b.apex.xyz + d * s0 + k1 * r0;
    let p10 = b.apex.xyz + d * s1 + k0 * r1;
    let p11 = b.apex.xyz + d * s1 + k1 * r1;
    var tris = array<vec3f, 3>(p00, p01, p10);
    if (kind == 1u) { tris = array<vec3f, 3>(p01, p11, p10); }
    if (kind == 2u) { tris = array<vec3f, 3>(b.apex.xyz + d * s1, p10, p11); }
    if (kind == 3u) { tris = array<vec3f, 3>(b.apex.xyz + d * s0, p01, p00); }
    var out: VOut;
    out.world = tris[corner];
    out.pos = frame.view_proj * vec4f(out.world, 1.0);
    out.id = i;
    return out;
}

@fragment
fn fs(in: VOut) -> @location(0) vec4f {
    let b = beams[in.id];
    let ro = frame.cam_pos.xyz;
    let rd = normalize(in.world - ro);
    let a = b.apex.xyz;
    let d = b.dir.xyz;
    let len = b.apex.w;
    // Closest approach of the view ray to the beam's axis.
    let w0 = ro - a;
    let bd = dot(rd, d);
    let den = max(1.0 - bd * bd, 1e-5);
    var s = (dot(d, w0) - bd * dot(rd, w0)) / den;
    s = clamp(s, 0.0, len);
    let t = max(dot(a + d * s - ro, rd), 0.0);
    let p = ro + rd * t;
    let dist = length(p - (a + d * s));
    // What stands in front: the scene's depth along this pixel's ray.
    let dims = vec2f(textureDimensions(depth_tex));
    let px = vec2i(clamp(in.pos.xy, vec2f(0.0), dims - 1.0));
    let z = textureLoad(depth_tex, px, 0);
    let ndc = vec2f(in.pos.x / dims.x * 2.0 - 1.0, 1.0 - in.pos.y / dims.y * 2.0);
    let hit = frame.inv_view_proj * vec4f(ndc, z, 1.0);
    let t_scene = select(1e6, length(hit.xyz / hit.w - ro), z < 1.0);
    let visible = smoothstep(0.0, 0.6, t_scene - t);
    // The shaft: a Gaussian across it, widening and dimming as it throws.
    let sigma = radius(b, s);
    let pixel = t * 2.0 / (frame.proj[1][1] * frame.cam_params.z);
    let sigma_e = max(sigma, pixel * b.params.z);
    let thin = select(1.0, sqrt(sigma / sigma_e), sigma_e > sigma);
    let across = exp(-dist * dist / (sigma_e * sigma_e));
    let grazing = 1.0 / sqrt(max(den, 0.04));
    let ends = smoothstep(len, len * 0.8, s) * smoothstep(-0.05, 0.25, s);
    // Haze drifts through it.
    let n = fbm(p * 0.55 + vec3f(0.0, -frame.cam_params.w * 0.25, frame.cam_params.w * 0.08));
    let haze = mix(1.0, 0.25 + 1.5 * n, b.params.x);
    var light = b.color.rgb * across * thin * grazing * ends * haze / (1.0 + sigma_e * 3.0);
    // The lens: a hot spot, brightest looking into the beam.
    let ta = max(dot(a - ro, rd), 0.0);
    let da = length(ro + rd * ta - a);
    let facing = pow(max(dot(-rd, d), 0.0), 3.0);
    light += b.color.rgb * b.params.y * exp(-da * da / 0.012) * (0.15 + facing * 3.0) * smoothstep(0.0, 0.3, t_scene - ta);
    return vec4f(light * visible * b.params.w, 0.0);
}
"#;

/// The beam pass: its pipeline and the instance buffer it grows into.
pub(crate) struct BeamPass {
    layout: wgpu::BindGroupLayout,
    pipeline: wgpu::RenderPipeline,
    buffer: wgpu::Buffer,
    capacity: usize,
}

impl BeamPass {
    pub(crate) fn new(device: &wgpu::Device) -> Self {
        let both = wgpu::ShaderStages::VERTEX | wgpu::ShaderStages::FRAGMENT;
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Beams"),
            entries: &[
                super::uniform_layout_entry(0, both),
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Depth, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: both,
                    ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: true }, has_dynamic_offset: false, min_binding_size: None },
                    count: None,
                },
            ],
        });
        let source = format!("{}{}", super::FRAME_PRELUDE, SHADER);
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("Forge Beams"), source: wgpu::ShaderSource::Wgsl(source.into()) });
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Forge Beams"),
            layout: Some(&device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: None, bind_group_layouts: &[Some(&layout)], immediate_size: 0 })),
            vertex: wgpu::VertexState { module: &module, entry_point: Some("vs"), compilation_options: Default::default(), buffers: &[] },
            primitive: wgpu::PrimitiveState { cull_mode: Some(wgpu::Face::Front), ..Default::default() },
            depth_stencil: None,
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &module,
                entry_point: Some("fs"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format: super::gbuffer::HDR_FORMAT,
                    blend: Some(wgpu::BlendState {
                        color: wgpu::BlendComponent { src_factor: wgpu::BlendFactor::One, dst_factor: wgpu::BlendFactor::One, operation: wgpu::BlendOperation::Add },
                        alpha: wgpu::BlendComponent::OVER,
                    }),
                    write_mask: wgpu::ColorWrites::COLOR,
                })],
            }),
            multiview_mask: None,
            cache: None,
        });
        let buffer = Self::make_buffer(device, 64);
        Self { layout, pipeline, buffer, capacity: 64 }
    }

    fn make_buffer(device: &wgpu::Device, capacity: usize) -> wgpu::Buffer {
        device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge Beams"),
            size: (capacity * std::mem::size_of::<Beam>()) as u64,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        })
    }

    /// Add `beams` into the forge's HDR scene (after its fog, before its
    /// lens), against its depth.
    pub(crate) fn encode(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, encoder: &mut wgpu::CommandEncoder, forge: &super::GhostForge, beams: &[Beam]) {
        if beams.is_empty() {
            return;
        }
        if beams.len() > self.capacity {
            self.capacity = beams.len().next_power_of_two();
            self.buffer = Self::make_buffer(device, self.capacity);
        }
        queue.write_buffer(&self.buffer, 0, bytemuck::cast_slice(beams));
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Forge Beams"),
            layout: &self.layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: forge.frame_buffer().as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&forge.targets.depth.1) },
                wgpu::BindGroupEntry { binding: 2, resource: self.buffer.as_entire_binding() },
            ],
        });
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("Forge Beams"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: forge.optics.scene_view(),
                resolve_target: None,
                ops: wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store },
                depth_slice: None,
            })],
            depth_stencil_attachment: None,
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });
        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, &group, &[]);
        pass.draw(0..SIDES * 12, 0..beams.len() as u32);
    }
}

