//! Ghost Forge: the shared 3D HDR frame (linear colour, depth, normals with
//! roughness, velocity) and the physical cinema optics that finish it.
//!
//! Every 3D producer (models, particles, SDFs, splats, LiDAR meshes) draws
//! into one `gbuffer::FrameTargets`, so they share depth. `volumetrics` adds
//! froxel fog lit by spot lights through their shadow maps, and `optics`
//! turns the HDR frame into the picture: depth of field, motion blur,
//! bloom with an anamorphic streak and chromatic dispersion, AgX and a
//! blue-noise dither.
//!
//! Plain wgpu (device, queue, encoder), so a test renders it headless and the
//! core can drive it from any layer. Not wired to a layer yet: the look is
//! approved from stills first.
#![allow(dead_code)]

pub(crate) mod camera;
pub(crate) mod gbuffer;
pub(crate) mod optics;
pub(crate) mod pathtrace;
pub(crate) mod volumetrics;

#[cfg(test)]
mod stills;
#[cfg(test)]
mod bench;

use camera::{Camera, Mat4, Vec3, inverse, mul};

/// Everything a forge pass may read about the frame: camera, lens, the spot
/// light, fog and optics settings. One uniform for every pass.
#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
pub(crate) struct FrameUniforms {
    view_proj: Mat4,
    inv_view_proj: Mat4,
    prev_view_proj: Mat4,
    view: Mat4,
    proj: Mat4,
    light_view_proj: Mat4,
    cam_pos: [f32; 4],
    cam_params: [f32; 4],
    lens: [f32; 4],
    light_pos: [f32; 4],
    light_dir: [f32; 4],
    light_color: [f32; 4],
    light_params: [f32; 4],
    fog: [f32; 4],
    fog_albedo: [f32; 4],
    fog_range: [f32; 4],
    ambient_sky: [f32; 4],
    ambient_ground: [f32; 4],
    optics: [f32; 4],
    optics2: [f32; 4],
}

pub(crate) const FRAME_PRELUDE: &str = r#"
const PI: f32 = 3.14159265;

struct Frame {
    view_proj: mat4x4f,
    inv_view_proj: mat4x4f,
    prev_view_proj: mat4x4f,
    view: mat4x4f,
    proj: mat4x4f,
    light_view_proj: mat4x4f,
    cam_pos: vec4f,       // xyz, near
    cam_params: vec4f,    // far, width, height, time
    lens: vec4f,          // focus distance m, focal length m, f-stop, sensor width m
    light_pos: vec4f,     // xyz, shadow texel size
    light_dir: vec4f,     // xyz (where it points), cos outer
    light_color: vec4f,   // rgb * intensity (W/sr-ish), cos inner
    light_params: vec4f,  // gobo amount, depth bias, pcf radius (texels), gobo scale
    fog: vec4f,           // density /m, height falloff, anisotropy g, noise amount
    fog_albedo: vec4f,    // rgb, ambient amount
    fog_range: vec4f,     // froxel near, froxel far, ground height, _
    ambient_sky: vec4f,   // rgb, studio strip strength
    ambient_ground: vec4f,
    optics: vec4f,        // bloom, streak, dispersion, exposure
    optics2: vec4f,       // motion blur shutter, vignette, dither, max coc px
};

@group(0) @binding(0) var<uniform> frame: Frame;

fn linear_depth(ndc_z: f32) -> f32 {
    let near = frame.cam_pos.w;
    let far = frame.cam_params.x;
    let range = far / (near - far);
    return range * near / (ndc_z + range);
}

fn coc_pixels(depth: f32) -> f32 {
    let f = frame.lens.y;
    let aperture = f / max(frame.lens.z, 0.5);
    let s = max(frame.lens.x, f * 1.01);
    let coc = aperture * f * (depth - s) / (max(depth, 1e-4) * (s - f));
    return clamp(coc / frame.lens.w * frame.cam_params.y, -frame.optics2.w, frame.optics2.w);
}

fn henyey_greenstein(cos_theta: f32, g: f32) -> f32 {
    let g2 = g * g;
    return (1.0 - g2) / (4.0 * PI * pow(max(1.0 + g2 - 2.0 * g * cos_theta, 1e-4), 1.5));
}

fn hash3(p: vec3f) -> f32 {
    var q = fract(p * vec3f(0.1031, 0.1030, 0.0973));
    q += dot(q, q.yxz + 33.33);
    return fract((q.x + q.y) * q.z);
}

fn value_noise(p: vec3f) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let u = f * f * (3.0 - 2.0 * f);
    return mix(
        mix(mix(hash3(i), hash3(i + vec3f(1.0, 0.0, 0.0)), u.x),
            mix(hash3(i + vec3f(0.0, 1.0, 0.0)), hash3(i + vec3f(1.0, 1.0, 0.0)), u.x), u.y),
        mix(mix(hash3(i + vec3f(0.0, 0.0, 1.0)), hash3(i + vec3f(1.0, 0.0, 1.0)), u.x),
            mix(hash3(i + vec3f(0.0, 1.0, 1.0)), hash3(i + vec3f(1.0, 1.0, 1.0)), u.x), u.y),
        u.z);
}

fn fbm(p: vec3f) -> f32 {
    var sum = 0.0;
    var amp = 0.5;
    var q = p;
    for (var i = 0; i < 4; i++) {
        sum += amp * value_noise(q);
        q = q * 2.03 + vec3f(1.7, 9.2, 3.1);
        amp *= 0.5;
    }
    return sum;
}
"#;

/// The spot light's radiance at a point, through its shadow map and gobo.
/// Needs `shadow_map` and `shadow_sampler` (group 0, bindings 1 and 2).
pub(crate) const LIGHT_FNS: &str = r#"
fn gobo(p: vec2f) -> f32 {
    if (frame.light_params.x <= 0.0) { return 1.0; }
    // A breakup gobo: soft leafy openings, as a stage lamp throws.
    let n = fbm(vec3f(p * frame.light_params.w, 0.5));
    let open = smoothstep(0.42, 0.58, n);
    return mix(1.0, open, frame.light_params.x);
}

fn spot_radiance(world: vec3f, n: vec3f) -> vec3f {
    let to_light = frame.light_pos.xyz - world;
    let d2 = max(dot(to_light, to_light), 1e-4);
    let l = to_light * inverseSqrt(d2);
    let cone = smoothstep(frame.light_dir.w, frame.light_color.w, dot(-l, frame.light_dir.xyz));
    if (cone <= 0.0) { return vec3f(0.0); }
    let offset = n * (0.02 + 0.02 * (1.0 - abs(dot(n, l))));
    let lp = frame.light_view_proj * vec4f(world + offset, 1.0);
    let ndc = lp.xyz / lp.w;
    let uv = ndc.xy * vec2f(0.5, -0.5) + 0.5;
    var visibility = 0.0;
    let texel = frame.light_pos.w * frame.light_params.z;
    let taps = array(
        vec2f(-0.94, -0.40), vec2f(0.95, -0.77), vec2f(-0.09, -0.93), vec2f(0.34, 0.29),
        vec2f(-0.92, 0.46), vec2f(-0.38, 0.27), vec2f(0.12, 0.98), vec2f(0.81, 0.50),
        vec2f(-0.52, -0.84), vec2f(0.54, -0.19), vec2f(-0.14, -0.40), vec2f(0.44, 0.88));
    for (var i = 0; i < 12; i++) {
        visibility += textureSampleCompareLevel(shadow_map, shadow_sampler, uv + taps[i] * texel, ndc.z - frame.light_params.y);
    }
    visibility /= 12.0;
    let inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
    return frame.light_color.rgb * cone * visibility * inside * gobo(ndc.xy) / d2;
}
"#;

pub(crate) fn uniform_layout_entry(binding: u32, visibility: wgpu::ShaderStages) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility,
        ty: wgpu::BindingType::Buffer {
            ty: wgpu::BufferBindingType::Uniform,
            has_dynamic_offset: false,
            min_binding_size: None,
        },
        count: None,
    }
}

/// A spot light: position, aim, cone, colour and intensity (radiant
/// intensity: radiance at 1 m), soft shadows, optional breakup gobo.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct SpotLight {
    pub(crate) position: Vec3,
    pub(crate) target: Vec3,
    pub(crate) color: Vec3,
    pub(crate) intensity: f32,
    pub(crate) outer_angle: f32,
    pub(crate) inner_angle: f32,
    pub(crate) gobo: f32,
    pub(crate) gobo_scale: f32,
    pub(crate) softness: f32,
}

impl SpotLight {
    pub(crate) fn view_projection(&self) -> Mat4 {
        let dir = camera::normalize(camera::sub(self.target, self.position));
        let up = if dir[1].abs() > 0.95 { [0.0, 0.0, 1.0] } else { [0.0, 1.0, 0.0] };
        mul(
            &camera::perspective(self.outer_angle * 2.0 + 0.05, 1.0, 0.2, 60.0),
            &camera::look_at(self.position, self.target, up),
        )
    }
}

/// Participating media: a ground-hugging haze with noise.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct FogSettings {
    pub(crate) density: f32,
    pub(crate) height_falloff: f32,
    pub(crate) anisotropy: f32,
    pub(crate) noise: f32,
    pub(crate) albedo: Vec3,
    pub(crate) ambient: f32,
    pub(crate) ground: f32,
    pub(crate) far: f32,
}

/// The look of the lens and the film.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct OpticsSettings {
    pub(crate) bloom: f32,
    pub(crate) streak: f32,
    pub(crate) dispersion: f32,
    pub(crate) exposure: f32,
    /// Fraction of the frame interval the shutter is open (0.5 = 180°).
    pub(crate) shutter: f32,
    pub(crate) vignette: f32,
    pub(crate) dither: f32,
    pub(crate) max_coc: f32,
}

impl Default for OpticsSettings {
    fn default() -> Self {
        Self { bloom: 0.06, streak: 0.04, dispersion: 0.0025, exposure: 1.0, shutter: 0.5, vignette: 0.35, dither: 1.0, max_coc: 28.0 }
    }
}

/// The room's ambient light (sky above, bounce below) and the studio strips
/// metal reflects.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Ambient {
    pub(crate) sky: Vec3,
    pub(crate) ground: Vec3,
    pub(crate) strips: f32,
}

pub(crate) struct ForgeScene<'a> {
    pub(crate) camera: Camera,
    pub(crate) prev_camera: Camera,
    pub(crate) spot: SpotLight,
    pub(crate) fog: FogSettings,
    pub(crate) optics: OpticsSettings,
    pub(crate) ambient: Ambient,
    pub(crate) meshes: Vec<gbuffer::MeshDraw<'a>>,
    /// A storage buffer of `gbuffer::Particle` and how many to draw.
    pub(crate) particles: Option<(&'a wgpu::Buffer, u32)>,
    pub(crate) time: f32,
}

impl FrameUniforms {
    pub(crate) fn new(scene: &ForgeScene, width: u32, height: u32) -> Self {
        let aspect = width as f32 / height as f32;
        let cam = scene.camera;
        let view_proj = cam.view_projection(aspect);
        let spot = scene.spot;
        let dir = camera::normalize(camera::sub(spot.target, spot.position));
        let fog = scene.fog;
        let o = scene.optics;
        let a = scene.ambient;
        Self {
            view_proj,
            inv_view_proj: inverse(&view_proj),
            prev_view_proj: scene.prev_camera.view_projection(aspect),
            view: cam.view(),
            proj: cam.projection(aspect),
            light_view_proj: spot.view_projection(),
            cam_pos: [cam.position[0], cam.position[1], cam.position[2], cam.near],
            cam_params: [cam.far, width as f32, height as f32, scene.time],
            lens: [cam.focus_distance, cam.focal_length_mm / 1000.0, cam.f_stop, cam.sensor_width_mm / 1000.0],
            light_pos: [spot.position[0], spot.position[1], spot.position[2], 1.0 / volumetrics::SHADOW_SIZE as f32],
            light_dir: [dir[0], dir[1], dir[2], spot.outer_angle.cos()],
            light_color: [
                spot.color[0] * spot.intensity,
                spot.color[1] * spot.intensity,
                spot.color[2] * spot.intensity,
                spot.inner_angle.cos(),
            ],
            light_params: [spot.gobo, 0.0006, spot.softness, spot.gobo_scale],
            fog: [fog.density, fog.height_falloff, fog.anisotropy, fog.noise],
            fog_albedo: [fog.albedo[0], fog.albedo[1], fog.albedo[2], fog.ambient],
            fog_range: [cam.near.max(0.1), fog.far, fog.ground, 0.0],
            ambient_sky: [a.sky[0], a.sky[1], a.sky[2], a.strips],
            ambient_ground: [a.ground[0], a.ground[1], a.ground[2], 0.0],
            optics: [o.bloom, o.streak, o.dispersion, o.exposure],
            optics2: [o.shutter, o.vignette, o.dither, o.max_coc],
        }
    }
}

impl FrameUniforms {
    /// Only what the optics read (lens, size, optics settings): for producers
    /// other than the raster G-buffer (the path tracer).
    pub(crate) fn for_optics(camera: &Camera, optics: &OpticsSettings, width: u32, height: u32) -> Self {
        let mut uniforms: Self = bytemuck::Zeroable::zeroed();
        uniforms.cam_pos = [camera.position[0], camera.position[1], camera.position[2], camera.near];
        uniforms.cam_params = [camera.far, width as f32, height as f32, 0.0];
        uniforms.lens = [camera.focus_distance, camera.focal_length_mm / 1000.0, camera.f_stop, camera.sensor_width_mm / 1000.0];
        uniforms.optics = [optics.bloom, optics.streak, optics.dispersion, optics.exposure];
        uniforms.optics2 = [optics.shutter, optics.vignette, optics.dither, optics.max_coc];
        uniforms
    }
}

/// Fullscreen passes share one layout: frame (0), three colour textures (1,
/// 2, 8), scene depth (3), a linear clamp sampler (4), blue noise (5), the
/// pass's own parameters (6) and a volume (7). Unused slots get dummies.
pub(crate) struct PostKit {
    pub(crate) layout: wgpu::BindGroupLayout,
    pipeline_layout: wgpu::PipelineLayout,
    pub(crate) sampler: wgpu::Sampler,
    pub(crate) dummy_2d: wgpu::TextureView,
    pub(crate) dummy_3d: wgpu::TextureView,
    pub(crate) noise: wgpu::TextureView,
}

pub(crate) const POST_PRELUDE: &str = r#"
@group(0) @binding(1) var tex_a: texture_2d<f32>;
@group(0) @binding(2) var tex_b: texture_2d<f32>;
@group(0) @binding(3) var depth_tex: texture_depth_2d;
@group(0) @binding(4) var lin: sampler;
@group(0) @binding(5) var noise_tex: texture_2d<f32>;
@group(0) @binding(6) var<uniform> params: array<vec4f, 2>;
@group(0) @binding(7) var volume: texture_3d<f32>;
@group(0) @binding(8) var tex_c: texture_2d<f32>;

struct FullOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };

@vertex
fn vs_full(@builtin(vertex_index) v: u32) -> FullOut {
    let p = vec2f(f32((v << 1u) & 2u), f32(v & 2u));
    var out: FullOut;
    out.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0);
    out.uv = vec2f(p.x, 1.0 - p.y);
    return out;
}

fn blue_noise(pixel: vec2f, channel: u32) -> f32 {
    let offset = vec2i(i32(channel) * 23, i32(channel) * 41);
    return textureLoad(noise_tex, (vec2i(pixel) + offset) & vec2i(63), 0).r;
}
"#;

pub(crate) struct PostBindings<'a> {
    pub(crate) a: Option<&'a wgpu::TextureView>,
    pub(crate) b: Option<&'a wgpu::TextureView>,
    pub(crate) c: Option<&'a wgpu::TextureView>,
    pub(crate) depth: &'a wgpu::TextureView,
    pub(crate) volume: Option<&'a wgpu::TextureView>,
    pub(crate) params: [[f32; 4]; 2],
}

impl PostKit {
    pub(crate) fn new(device: &wgpu::Device, queue: &wgpu::Queue) -> Self {
        let stages = wgpu::ShaderStages::VERTEX | wgpu::ShaderStages::FRAGMENT;
        let texture = |binding, view_dimension, sample_type| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: stages,
            ty: wgpu::BindingType::Texture { sample_type, view_dimension, multisampled: false },
            count: None,
        };
        let float = wgpu::TextureSampleType::Float { filterable: true };
        let d2 = wgpu::TextureViewDimension::D2;
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Post Layout"),
            entries: &[
                uniform_layout_entry(0, stages),
                texture(1, d2, float),
                texture(2, d2, float),
                texture(3, d2, wgpu::TextureSampleType::Depth),
                wgpu::BindGroupLayoutEntry {
                    binding: 4,
                    visibility: stages,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
                texture(5, d2, float),
                uniform_layout_entry(6, stages),
                texture(7, wgpu::TextureViewDimension::D3, float),
                texture(8, d2, float),
            ],
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("Forge Post Pipeline Layout"),
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("Forge Linear Clamp"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            mipmap_filter: wgpu::MipmapFilterMode::Linear,
            ..Default::default()
        });
        let small = |dimension, depth| {
            device
                .create_texture(&wgpu::TextureDescriptor {
                    label: Some("Forge Dummy"),
                    size: wgpu::Extent3d { width: 1, height: 1, depth_or_array_layers: depth },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension,
                    format: wgpu::TextureFormat::Rgba16Float,
                    usage: wgpu::TextureUsages::TEXTURE_BINDING,
                    view_formats: &[],
                })
                .create_view(&Default::default())
        };
        use wgpu::util::DeviceExt;
        let noise = device
            .create_texture_with_data(
                queue,
                &wgpu::TextureDescriptor {
                    label: Some("Forge Blue Noise"),
                    size: wgpu::Extent3d { width: 64, height: 64, depth_or_array_layers: 1 },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format: wgpu::TextureFormat::Rgba8Unorm,
                    usage: wgpu::TextureUsages::TEXTURE_BINDING,
                    view_formats: &[],
                },
                wgpu::util::TextureDataOrder::LayerMajor,
                &blue_noise_rgba(),
            )
            .create_view(&Default::default());
        Self {
            layout,
            pipeline_layout,
            sampler,
            dummy_2d: small(wgpu::TextureDimension::D2, 1),
            dummy_3d: small(wgpu::TextureDimension::D3, 1),
            noise,
        }
    }

    pub(crate) fn pipeline(
        &self,
        device: &wgpu::Device,
        module: &wgpu::ShaderModule,
        entry: &str,
        format: wgpu::TextureFormat,
    ) -> wgpu::RenderPipeline {
        device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some(entry),
            layout: Some(&self.pipeline_layout),
            vertex: wgpu::VertexState {
                module,
                entry_point: Some("vs_full"),
                compilation_options: Default::default(),
                buffers: &[],
            },
            primitive: Default::default(),
            depth_stencil: None,
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module,
                entry_point: Some(entry),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState { format, blend: None, write_mask: wgpu::ColorWrites::ALL })],
            }),
            multiview_mask: None,
            cache: None,
        })
    }

    pub(crate) fn module(&self, device: &wgpu::Device, label: &str, body: &str) -> wgpu::ShaderModule {
        device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some(label),
            source: wgpu::ShaderSource::Wgsl(format!("{FRAME_PRELUDE}{POST_PRELUDE}{body}").into()),
        })
    }

    /// One fullscreen pass into `target`.
    pub(crate) fn run(
        &self,
        device: &wgpu::Device,
        encoder: &mut wgpu::CommandEncoder,
        pipeline: &wgpu::RenderPipeline,
        frame: &wgpu::Buffer,
        bindings: PostBindings,
        target: &wgpu::TextureView,
    ) {
        use wgpu::util::DeviceExt;
        let params = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("Forge Post Params"),
            contents: bytemuck::cast_slice(&bindings.params),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        let view = |slot: Option<&'_ wgpu::TextureView>| slot.unwrap_or(&self.dummy_2d).clone();
        let (a, b, c) = (view(bindings.a), view(bindings.b), view(bindings.c));
        let volume = bindings.volume.unwrap_or(&self.dummy_3d);
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: None,
            layout: &self.layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: frame.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&a) },
                wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::TextureView(&b) },
                wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::TextureView(bindings.depth) },
                wgpu::BindGroupEntry { binding: 4, resource: wgpu::BindingResource::Sampler(&self.sampler) },
                wgpu::BindGroupEntry { binding: 5, resource: wgpu::BindingResource::TextureView(&self.noise) },
                wgpu::BindGroupEntry { binding: 6, resource: params.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 7, resource: wgpu::BindingResource::TextureView(volume) },
                wgpu::BindGroupEntry { binding: 8, resource: wgpu::BindingResource::TextureView(&c) },
            ],
        });
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("Forge Post"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: target,
                resolve_target: None,
                ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT), store: wgpu::StoreOp::Store },
                depth_slice: None,
            })],
            depth_stencil_attachment: None,
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });
        pass.set_pipeline(pipeline);
        pass.set_bind_group(0, &group, &[]);
        pass.draw(0..3, 0..1);
    }
}

/// A 64x64 blue-noise tile (void-and-cluster style: each new rank goes to
/// the emptiest spot under a toroidal Gaussian), in every RGBA channel.
pub(crate) fn blue_noise_rgba() -> Vec<u8> {
    const N: usize = 64;
    const R: i32 = 9;
    let sigma2 = 2.0 * 1.9f32 * 1.9;
    let kernel: Vec<f32> = (-R..=R)
        .flat_map(|y| (-R..=R).map(move |x| (-((x * x + y * y) as f32) / sigma2).exp()))
        .collect();
    let mut energy = vec![0.0f32; N * N];
    let mut rank = vec![u32::MAX; N * N];
    let mut seed = 0x9e37_79b9u32;
    for order in 0..(N * N) as u32 {
        // Lowest energy among free texels; tiny hash noise breaks ties.
        let mut best = 0;
        let mut best_energy = f32::MAX;
        for (i, e) in energy.iter().enumerate() {
            if rank[i] != u32::MAX {
                continue;
            }
            seed ^= seed << 13;
            seed ^= seed >> 17;
            seed ^= seed << 5;
            let e = e + (seed as f32 / u32::MAX as f32) * 1e-4;
            if e < best_energy {
                best_energy = e;
                best = i;
            }
        }
        rank[best] = order;
        let (bx, by) = ((best % N) as i32, (best / N) as i32);
        for dy in -R..=R {
            for dx in -R..=R {
                let x = (bx + dx).rem_euclid(N as i32) as usize;
                let y = (by + dy).rem_euclid(N as i32) as usize;
                energy[y * N + x] += kernel[((dy + R) * (2 * R + 1) + dx + R) as usize];
            }
        }
    }
    rank.iter()
        .flat_map(|&r| {
            let v = ((r as f32 + 0.5) / (N * N) as f32 * 255.0) as u8;
            [v, v, v, 255]
        })
        .collect()
}

/// The forge: shared targets, the spot's shadow, froxel fog and optics.
pub(crate) struct GhostForge {
    pub(crate) targets: gbuffer::FrameTargets,
    lit_layout: wgpu::BindGroupLayout,
    geometry: gbuffer::GeometryPasses,
    shadow: volumetrics::ShadowMap,
    fog: volumetrics::FroxelFog,
    kit: PostKit,
    optics: optics::Optics,
    frame: wgpu::Buffer,
}

impl GhostForge {
    pub(crate) fn new(device: &wgpu::Device, queue: &wgpu::Queue, width: u32, height: u32) -> Self {
        let lit_layout = gbuffer::lit_frame_layout(device);
        let kit = PostKit::new(device, queue);
        Self {
            targets: gbuffer::FrameTargets::new(device, width, height),
            geometry: gbuffer::GeometryPasses::new(device, &lit_layout),
            shadow: volumetrics::ShadowMap::new(device),
            fog: volumetrics::FroxelFog::new(device, &lit_layout, &kit),
            optics: optics::Optics::new(device, &kit, width, height),
            kit,
            lit_layout,
            frame: device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("Forge Frame Uniforms"),
                size: std::mem::size_of::<FrameUniforms>() as u64,
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            }),
        }
    }

    /// Draw the scene and finish it into `output` (an Rgba8Unorm view the
    /// size of the targets, display-encoded).
    pub(crate) fn render(
        &self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        scene: &ForgeScene,
        output: &wgpu::TextureView,
    ) {
        let uniforms = FrameUniforms::new(scene, self.targets.width, self.targets.height);
        queue.write_buffer(&self.frame, 0, bytemuck::bytes_of(&uniforms));
        let lit_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Forge Lit Frame"),
            layout: &self.lit_layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: self.frame.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&self.shadow.view) },
                wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::Sampler(&self.shadow.sampler) },
            ],
        });
        let draws: Vec<_> = scene
            .meshes
            .iter()
            .map(|draw| (draw, self.geometry.draw_bind_group(device, draw)))
            .collect();
        let shadow_group = self.geometry.shadow_frame_group(device, &self.frame);
        self.geometry.encode_shadows(encoder, &self.shadow.view, &shadow_group, &draws);
        let particles = scene
            .particles
            .map(|(buffer, count)| (self.geometry.particle_bind_group(device, buffer), count));
        self.geometry.encode_geometry(
            encoder,
            &self.targets,
            &lit_group,
            &draws,
            particles.as_ref().map(|(group, count)| (group, *count)),
        );
        self.fog.encode_volume(device, encoder, &lit_group);
        let fogged = self.optics.scene_view();
        self.fog.encode_apply(device, encoder, &self.kit, &self.frame, &self.targets, fogged);
        self.optics.encode(device, encoder, &self.kit, &self.frame, &self.targets, output);
    }
}

/// A headless device on the platform's own backend (Metal, D3D12, Vulkan),
/// falling back to its software adapter (WARP, lavapipe) on a GPU-less CI
/// runner. Asks for adapter format features when offered (R16Float storage).
/// Validation errors are collected rather than panicking, so a test can
/// assert there were none.
#[cfg(test)]
pub(crate) struct TestGpu {
    pub(crate) device: wgpu::Device,
    pub(crate) queue: wgpu::Queue,
    pub(crate) adapter: wgpu::Adapter,
    pub(crate) errors: std::sync::Arc<std::sync::Mutex<Vec<String>>>,
}

#[cfg(test)]
pub(crate) fn test_gpu() -> Option<TestGpu> {
    let mut descriptor = wgpu::InstanceDescriptor::new_without_display_handle();
    descriptor.backends = if cfg!(target_os = "windows") {
        wgpu::Backends::DX12
    } else if cfg!(target_vendor = "apple") {
        wgpu::Backends::METAL
    } else {
        wgpu::Backends::VULKAN
    };
    let instance = wgpu::Instance::new(descriptor);
    let adapter = [false, true].into_iter().find_map(|fallback| {
        pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::HighPerformance,
            force_fallback_adapter: fallback,
            compatible_surface: None,
            apply_limit_buckets: false,
        }))
        .ok()
    })?;
    let info = adapter.get_info();
    eprintln!("[ghost-forge test] adapter {} ({:?}, {:?})", info.name, info.backend, info.device_type);
    let wanted = wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES
        | wgpu::Features::FLOAT32_FILTERABLE
        | wgpu::Features::INDIRECT_FIRST_INSTANCE;
    let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor {
        label: Some("Ghost Forge Test Device"),
        required_features: adapter.features() & wanted,
        required_limits: adapter.limits(),
        ..Default::default()
    }))
    .ok()?;
    let errors = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
    let sink = errors.clone();
    device.on_uncaptured_error(std::sync::Arc::new(move |error: wgpu::Error| {
        sink.lock().unwrap().push(error.to_string());
    }));
    Some(TestGpu { device, queue, adapter, errors })
}

/// Read a texture's level 0 (2D, or every slice of a volume) back to bytes,
/// rows packed tightly.
#[cfg(test)]
pub(crate) fn read_texture(gpu: &TestGpu, texture: &wgpu::Texture, bytes_per_texel: u32) -> Vec<u8> {
    let size = texture.size();
    let row = size.width * bytes_per_texel;
    let padded = row.div_ceil(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT) * wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
    let layers = size.depth_or_array_layers;
    let buffer = gpu.device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("Ghost Forge Test Readback"),
        size: (padded * size.height * layers) as u64,
        usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    let mut encoder = gpu.device.create_command_encoder(&Default::default());
    encoder.copy_texture_to_buffer(
        texture.as_image_copy(),
        wgpu::TexelCopyBufferInfo {
            buffer: &buffer,
            layout: wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(padded),
                rows_per_image: Some(size.height),
            },
        },
        size,
    );
    gpu.queue.submit([encoder.finish()]);
    buffer.slice(..).map_async(wgpu::MapMode::Read, |_| {});
    let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
    let mapped = buffer.slice(..).get_mapped_range().expect("mapped readback");
    let mut out = Vec::with_capacity((row * size.height * layers) as usize);
    for chunk in mapped.chunks(padded as usize) {
        out.extend_from_slice(&chunk[..row as usize]);
    }
    out
}

/// IEEE half to f32.
#[cfg(test)]
pub(crate) fn half_to_f32(bits: u16) -> f32 {
    let sign = if bits & 0x8000 != 0 { -1.0 } else { 1.0 };
    let exponent = ((bits >> 10) & 0x1f) as i32;
    let mantissa = (bits & 0x3ff) as f32;
    match exponent {
        0 => sign * mantissa * 2f32.powi(-24),
        31 => if mantissa == 0.0 { sign * f32::INFINITY } else { f32::NAN },
        _ => sign * (1.0 + mantissa / 1024.0) * 2f32.powi(exponent - 15),
    }
}
