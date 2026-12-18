//! Image-based light: an HDR environment, prefiltered once (not per frame)
//! into what the lit passes read.
//!
//! The source is an equirectangular 1024x512 radiance map with a mip chain:
//! either a procedural studio (a dark room with rectangular softboxes, so
//! metal shows proper highlights instead of a hard band) or an HDRI the
//! caller hands in as linear RGBA floats. From it:
//! - `radiance` 256x128, `RADIANCE_MIPS` levels: level m is the source
//!   convolved with GGX at roughness m / (levels - 1), importance sampled
//!   with filtered lookups (the sample's solid angle picks the source mip);
//! - `irradiance` 64x32: the cosine-weighted (diffuse) convolution.
//!   Shaders sample both with `env_specular` / `env_diffuse` and the
//!   split-sum `env_brdf` (see `LIGHT_FNS`).

use super::Ambient;

pub(crate) const RADIANCE_MIPS: u32 = 6;
const SOURCE: (u32, u32) = (1024, 512);
const SOURCE_MIPS: u32 = 10;
const RADIANCE: (u32, u32) = (256, 128);
const IRRADIANCE: (u32, u32) = (64, 32);
const FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;

const SHADER: &str = r#"
const PI: f32 = 3.14159265;
@group(0) @binding(0) var<uniform> params: array<vec4f, 4>;
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var lin: sampler;
@group(0) @binding(3) var dst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(4) var hdri: texture_2d<f32>;

fn dir_of(uv: vec2f) -> vec3f {
    let phi = (uv.x - 0.5) * 2.0 * PI;
    let theta = uv.y * PI;
    return vec3f(sin(theta) * cos(phi), cos(theta), sin(theta) * sin(phi));
}
fn uv_of(d: vec3f) -> vec2f {
    return vec2f(atan2(d.z, d.x) / (2.0 * PI) + 0.5, acos(clamp(d.y, -1.0, 1.0)) / PI);
}
fn texel_uv(id: vec2u) -> vec2f { return (vec2f(id) + 0.5) / vec2f(textureDimensions(dst)); }
fn basis(n: vec3f) -> mat3x3f {
    let up = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(n.y) > 0.99);
    let t = normalize(cross(up, n));
    return mat3x3f(t, cross(n, t), n);
}
fn hammersley(i: u32, n: u32) -> vec2f {
    return vec2f((f32(i) + 0.5) / f32(n), f32(reverseBits(i)) * 2.3283064e-10);
}

// A rectangular softbox seen from the centre: facing direction c, half
// extents (tangent-plane units) e, slightly hotter in the middle.
fn softbox(d: vec3f, c: vec3f, e: vec2f) -> f32 {
    let t = dot(d, c);
    if (t <= 0.0) { return 0.0; }
    let b = basis(c);
    let p = d / t - c;
    let u = abs(dot(p, b[0])) / e.x;
    let v = abs(dot(p, b[1])) / e.y;
    let edge = (1.0 - smoothstep(0.94, 1.0, u)) * (1.0 - smoothstep(0.94, 1.0, v));
    return edge * (1.0 - 0.25 * (u * u + v * v) * 0.5);
}

// params[0]: sky rgb, strip strength; params[1]: ground rgb.
@compute @workgroup_size(8, 8)
fn studio(@builtin(global_invocation_id) id: vec3u) {
    if (any(id.xy >= textureDimensions(dst))) { return; }
    let d = dir_of(texel_uv(id.xy));
    let s = params[0].w;
    var c = mix(params[1].rgb, params[0].rgb, smoothstep(-0.25, 0.6, d.y));
    c += vec3f(1.0, 0.97, 0.93) * 14.0 * s * softbox(d, normalize(vec3f(0.15, 1.0, -0.25)), vec2f(0.42, 0.3));
    c += vec3f(1.0, 0.9, 0.78) * 24.0 * s * softbox(d, normalize(vec3f(-1.0, 0.25, -0.35)), vec2f(0.09, 0.62));
    c += vec3f(0.84, 0.92, 1.0) * 18.0 * s * softbox(d, normalize(vec3f(0.9, 0.2, -0.9)), vec2f(0.06, 0.5));
    c += vec3f(1.0, 0.96, 0.9) * 4.0 * s * softbox(d, normalize(vec3f(0.25, 0.18, 1.0)), vec2f(0.8, 0.3));
    textureStore(dst, id.xy, vec4f(c, 1.0));
}

// An HDRI resampled into the source: a box average of the texels each
// output texel covers. params[0].x: intensity, .y: rotation (turns).
@compute @workgroup_size(8, 8)
fn resample(@builtin(global_invocation_id) id: vec3u) {
    let size = textureDimensions(dst);
    if (any(id.xy >= size)) { return; }
    let in_size = textureDimensions(hdri);
    let ratio = max(in_size / size, vec2u(1u));
    let shift = u32(fract(params[0].y) * f32(in_size.x));
    var sum = vec3f(0.0);
    for (var y = 0u; y < ratio.y; y++) {
        for (var x = 0u; x < ratio.x; x++) {
            let p = vec2u((id.x * in_size.x / size.x + x + shift) % in_size.x, min(id.y * in_size.y / size.y + y, in_size.y - 1u));
            sum += textureLoad(hdri, p, 0).rgb;
        }
    }
    textureStore(dst, id.xy, vec4f(sum / f32(ratio.x * ratio.y) * params[0].x, 1.0));
}

// One mip from the level above (src is that level's view).
@compute @workgroup_size(8, 8)
fn downsample(@builtin(global_invocation_id) id: vec3u) {
    if (any(id.xy >= textureDimensions(dst))) { return; }
    let p = vec2i(id.xy) * 2;
    let c = textureLoad(src, p, 0) + textureLoad(src, p + vec2i(1, 0), 0)
        + textureLoad(src, p + vec2i(0, 1), 0) + textureLoad(src, p + vec2i(1, 1), 0);
    textureStore(dst, id.xy, c * 0.25);
}

// GGX prefilter. params[0].x: roughness.
@compute @workgroup_size(8, 8)
fn prefilter(@builtin(global_invocation_id) id: vec3u) {
    let size = textureDimensions(dst);
    if (any(id.xy >= size)) { return; }
    let n = dir_of(texel_uv(id.xy));
    let src_size = vec2f(textureDimensions(src));
    let rough = params[0].x;
    if (rough < 0.01) {
        let lod = log2(src_size.x / f32(size.x));
        textureStore(dst, id.xy, vec4f(textureSampleLevel(src, lin, uv_of(n), lod).rgb, 1.0));
        return;
    }
    let a = rough * rough;
    let b = basis(n);
    let texel_solid = 4.0 * PI / (src_size.x * src_size.y) * 1.5;
    let count = 96u;
    var sum = vec3f(0.0);
    var weight = 0.0;
    for (var i = 0u; i < count; i++) {
        let xi = hammersley(i, count);
        let phi = 2.0 * PI * xi.x;
        let cos_t = sqrt((1.0 - xi.y) / (1.0 + (a * a - 1.0) * xi.y));
        let sin_t = sqrt(1.0 - cos_t * cos_t);
        let h = b * vec3f(sin_t * cos(phi), sin_t * sin(phi), cos_t);
        let l = 2.0 * dot(n, h) * h - n;
        let n_l = dot(n, l);
        if (n_l <= 0.0) { continue; }
        let d = (a * a) / (PI * pow(cos_t * cos_t * (a * a - 1.0) + 1.0, 2.0));
        let pdf = d * 0.25;
        let sample_solid = 1.0 / (f32(count) * pdf + 1e-4);
        let lod = clamp(0.5 * log2(sample_solid / texel_solid) + 1.0, 0.0, f32(textureNumLevels(src) - 1u));
        sum += textureSampleLevel(src, lin, uv_of(l), lod).rgb * n_l;
        weight += n_l;
    }
    textureStore(dst, id.xy, vec4f(sum / max(weight, 1e-4), 1.0));
}

// Cosine-weighted irradiance (as radiance: E / pi).
@compute @workgroup_size(8, 8)
fn irradiance(@builtin(global_invocation_id) id: vec3u) {
    if (any(id.xy >= textureDimensions(dst))) { return; }
    let n = dir_of(texel_uv(id.xy));
    let b = basis(n);
    let count = 256u;
    var sum = vec3f(0.0);
    for (var i = 0u; i < count; i++) {
        let xi = hammersley(i, count);
        let r = sqrt(xi.y);
        let phi = 2.0 * PI * xi.x;
        let l = b * vec3f(r * cos(phi), r * sin(phi), sqrt(1.0 - xi.y));
        sum += textureSampleLevel(src, lin, uv_of(l), 5.0).rgb;
    }
    textureStore(dst, id.xy, vec4f(sum / f32(count), 1.0));
}
"#;

/// The prefiltered environment the lit passes sample.
thread_local! {
    /// Compute pipelines the last bake on this thread made (tests).
    static PIPELINES_MADE: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

pub(crate) struct Environment {
    pub(crate) radiance: wgpu::TextureView,
    pub(crate) irradiance: wgpu::TextureView,
    pub(crate) sampler: wgpu::Sampler,
}

/// How the source is filled.
enum Source<'a> {
    Studio(&'a Ambient),
    Hdri { texture: &'a wgpu::TextureView, intensity: f32, rotation: f32 },
}

fn texture(device: &wgpu::Device, label: &str, (width, height): (u32, u32), mips: u32) -> wgpu::Texture {
    device.create_texture(&wgpu::TextureDescriptor {
        label: Some(label),
        size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
        mip_level_count: mips,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: FORMAT,
        usage: wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::TEXTURE_BINDING,
        view_formats: &[],
    })
}

fn mip_view(texture: &wgpu::Texture, level: u32) -> wgpu::TextureView {
    texture.create_view(&wgpu::TextureViewDescriptor { base_mip_level: level, mip_level_count: Some(1), ..Default::default() })
}

impl Environment {
    /// The procedural studio, lit by `ambient` (sky, ground, softbox
    /// strength).
    pub(crate) fn studio(device: &wgpu::Device, queue: &wgpu::Queue, ambient: &Ambient) -> Self {
        Self::bake(device, queue, Source::Studio(ambient))
    }

    /// An equirectangular HDRI: `rgba` is linear radiance, row-major from
    /// the top (+y), `width x height` texels; `rotation` in turns about +y.
    pub(crate) fn from_equirect(
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        width: u32,
        height: u32,
        rgba: &[f32],
        intensity: f32,
        rotation: f32,
    ) -> Self {
        use wgpu::util::DeviceExt;
        assert_eq!(rgba.len(), (width * height * 4) as usize, "HDRI size");
        let hdri = device
            .create_texture_with_data(
                queue,
                &wgpu::TextureDescriptor {
                    label: Some("Forge HDRI"),
                    size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format: wgpu::TextureFormat::Rgba32Float,
                    usage: wgpu::TextureUsages::TEXTURE_BINDING,
                    view_formats: &[],
                },
                wgpu::util::TextureDataOrder::LayerMajor,
                bytemuck::cast_slice(rgba),
            )
            .create_view(&Default::default());
        Self::bake(device, queue, Source::Hdri { texture: &hdri, intensity, rotation })
    }

    fn bake(device: &wgpu::Device, queue: &wgpu::Queue, source: Source) -> Self {
        PIPELINES_MADE.with(|n| n.set(0));
        use wgpu::util::DeviceExt;
        let compute = wgpu::ShaderStages::COMPUTE;
        let float = |filterable| wgpu::BindingType::Texture {
            sample_type: wgpu::TextureSampleType::Float { filterable },
            view_dimension: wgpu::TextureViewDimension::D2,
            multisampled: false,
        };
        let entry = |binding, ty| wgpu::BindGroupLayoutEntry { binding, visibility: compute, ty, count: None };
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge IBL Layout"),
            entries: &[
                super::uniform_layout_entry(0, compute),
                entry(1, float(true)),
                entry(2, wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering)),
                entry(
                    3,
                    wgpu::BindingType::StorageTexture {
                        access: wgpu::StorageTextureAccess::WriteOnly,
                        format: FORMAT,
                        view_dimension: wgpu::TextureViewDimension::D2,
                    },
                ),
                entry(4, float(false)),
            ],
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: None,
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Forge IBL"),
            source: wgpu::ShaderSource::Wgsl(SHADER.into()),
        });
        // One pipeline an entry point, made on first use: the mip passes
        // reuse it (one a mip level compiled ~17 per bake).
        let mut pipelines: std::collections::HashMap<String, wgpu::ComputePipeline> = std::collections::HashMap::new();
        let mut pipeline = |entry: &str| {
            pipelines.entry(entry.to_string()).or_insert_with(|| {
                PIPELINES_MADE.with(|n| n.set(n.get() + 1));
                device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                    label: Some(entry),
                    layout: Some(&pipeline_layout),
                    module: &module,
                    entry_point: Some(entry),
                    compilation_options: Default::default(),
                    cache: None,
                })
            }).clone()
        };
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("Forge Environment"),
            address_mode_u: wgpu::AddressMode::Repeat,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            mipmap_filter: wgpu::MipmapFilterMode::Linear,
            ..Default::default()
        });
        let source_texture = texture(device, "Forge Environment Source", SOURCE, SOURCE_MIPS);
        let radiance = texture(device, "Forge Environment Radiance", RADIANCE, RADIANCE_MIPS);
        let irradiance = texture(device, "Forge Environment Irradiance", IRRADIANCE, 1);
        // Placeholders for slots a pass does not read.
        let dummy = |format| {
            device
                .create_texture(&wgpu::TextureDescriptor {
                    label: Some("Forge IBL Dummy"),
                    size: wgpu::Extent3d { width: 1, height: 1, depth_or_array_layers: 1 },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format,
                    usage: wgpu::TextureUsages::TEXTURE_BINDING,
                    view_formats: &[],
                })
                .create_view(&Default::default())
        };
        let dummy_src = dummy(FORMAT);
        let dummy_hdri = dummy(wgpu::TextureFormat::Rgba32Float);
        let mut encoder = device.create_command_encoder(&Default::default());
        let mut run = |entry: &str, params: [f32; 16], src: &wgpu::TextureView, hdri: &wgpu::TextureView, dst: &wgpu::TextureView, size: (u32, u32)| {
            let buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: None,
                contents: bytemuck::cast_slice(&params),
                usage: wgpu::BufferUsages::UNIFORM,
            });
            let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: None,
                layout: &layout,
                entries: &[
                    wgpu::BindGroupEntry { binding: 0, resource: buffer.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(src) },
                    wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::Sampler(&sampler) },
                    wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::TextureView(dst) },
                    wgpu::BindGroupEntry { binding: 4, resource: wgpu::BindingResource::TextureView(hdri) },
                ],
            });
            let pipeline = pipeline(entry);
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some(entry), timestamp_writes: None });
            pass.set_pipeline(&pipeline);
            pass.set_bind_group(0, &group, &[]);
            pass.dispatch_workgroups(size.0.div_ceil(8), size.1.div_ceil(8), 1);
        };
        let top = mip_view(&source_texture, 0);
        match source {
            Source::Studio(ambient) => {
                let mut p = [0.0f32; 16];
                p[..4].copy_from_slice(&[ambient.sky[0], ambient.sky[1], ambient.sky[2], ambient.strips]);
                p[4..7].copy_from_slice(&ambient.ground);
                run("studio", p, &dummy_src, &dummy_hdri, &top, SOURCE);
            }
            Source::Hdri { texture, intensity, rotation } => {
                let mut p = [0.0f32; 16];
                p[0] = intensity;
                p[1] = rotation;
                run("resample", p, &dummy_src, texture, &top, SOURCE);
            }
        }
        for level in 1..SOURCE_MIPS {
            let size = ((SOURCE.0 >> level).max(1), (SOURCE.1 >> level).max(1));
            run("downsample", [0.0; 16], &mip_view(&source_texture, level - 1), &dummy_hdri, &mip_view(&source_texture, level), size);
        }
        let full = source_texture.create_view(&Default::default());
        for level in 0..RADIANCE_MIPS {
            let mut p = [0.0f32; 16];
            p[0] = level as f32 / (RADIANCE_MIPS - 1) as f32;
            let size = ((RADIANCE.0 >> level).max(1), (RADIANCE.1 >> level).max(1));
            run("prefilter", p, &full, &dummy_hdri, &mip_view(&radiance, level), size);
        }
        run("irradiance", [0.0; 16], &full, &dummy_hdri, &irradiance.create_view(&Default::default()), IRRADIANCE);
        queue.submit([encoder.finish()]);
        Self {
            radiance: radiance.create_view(&Default::default()),
            irradiance: irradiance.create_view(&Default::default()),
            sampler,
        }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_bake_compiles_each_pass_once() {
        let Some(gpu) = super::super::test_gpu() else { return };
        let ambient = super::super::Ambient { sky: [0.2; 3], ground: [0.05; 3], strips: 0.3 };
        let _env = super::Environment::studio(&gpu.device, &gpu.queue, &ambient);
        // studio, downsample, prefilter, irradiance: four, not one a mip level.
        assert_eq!(super::PIPELINES_MADE.with(|n| n.get()), 4);
        assert!(gpu.errors.lock().unwrap().is_empty());
    }
}
