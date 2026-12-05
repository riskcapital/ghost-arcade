//! Froxel volumetric fog with god-rays.
//!
//! A 160x90x64 frustum-aligned grid (slices spaced exponentially in view
//! depth) is filled with in-scattered light per froxel: fog density (height
//! falloff and noise) times the spot light through its shadow map and gobo,
//! with Henyey-Greenstein phase, plus a little ambient. A second pass marches
//! each column front to back (energy-conserving integration), storing the
//! scattered light so far and the transmittance. The apply pass reads that
//! at every pixel's depth: `colour * T + scattered`.

use super::gbuffer::{DEPTH_FORMAT, FrameTargets, HDR_FORMAT};
use super::{FRAME_PRELUDE, LIGHT_FNS, PostBindings, PostKit};

pub(crate) const SHADOW_SIZE: u32 = 2048;
pub(crate) const FROXELS: [u32; 3] = [160, 90, 64];

pub(crate) struct ShadowMap {
    pub(crate) view: wgpu::TextureView,
    pub(crate) sampler: wgpu::Sampler,
}

impl ShadowMap {
    pub(crate) fn new(device: &wgpu::Device) -> Self {
        let texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Forge Spot Shadow Map"),
            size: wgpu::Extent3d { width: SHADOW_SIZE, height: SHADOW_SIZE, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: DEPTH_FORMAT,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        Self {
            view: texture.create_view(&Default::default()),
            sampler: device.create_sampler(&wgpu::SamplerDescriptor {
                label: Some("Forge Shadow Compare"),
                mag_filter: wgpu::FilterMode::Linear,
                min_filter: wgpu::FilterMode::Linear,
                compare: Some(wgpu::CompareFunction::LessEqual),
                ..Default::default()
            }),
        }
    }
}

const VOLUME_SHADER: &str = r#"
@group(0) @binding(1) var shadow_map: texture_depth_2d;
@group(0) @binding(2) var shadow_sampler: sampler_comparison;
@group(1) @binding(0) var froxels_in: texture_3d<f32>;
@group(1) @binding(1) var froxels_out: texture_storage_3d<rgba16float, write>;

const GRID: vec3f = vec3f(160.0, 90.0, 64.0);

// View depth at slice coordinate w (0 = fog near, 64 = fog far).
fn slice_depth(w: f32) -> f32 {
    let near = frame.fog_range.x;
    let far = frame.fog_range.y;
    return near * pow(far / near, w / GRID.z);
}

fn forward() -> vec3f {
    return -vec3f(frame.view[0][2], frame.view[1][2], frame.view[2][2]);
}

fn column_ray(xy: vec2f) -> vec3f {
    let uv = (xy + 0.5) / GRID.xy;
    let ndc = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
    let p = frame.inv_view_proj * vec4f(ndc, 1.0, 1.0);
    return normalize(p.xyz / p.w - frame.cam_pos.xyz);
}

fn density_at(p: vec3f) -> f32 {
    let height = max(p.y - frame.fog_range.z, 0.0);
    let base = frame.fog.x * exp(-frame.fog.y * height);
    let n = fbm(p * 0.55 + vec3f(0.0, -frame.cam_params.w * 0.05, frame.cam_params.w * 0.03));
    return max(base * mix(1.0, n * 2.2 - 0.25, frame.fog.w), 0.0);
}

@compute @workgroup_size(8, 8, 1)
fn inject(@builtin(global_invocation_id) id: vec3u) {
    if (any(vec3f(id) >= GRID)) { return; }
    let dir = column_ray(vec2f(id.xy));
    // Jitter inside the froxel so slices don't band.
    let jitter = hash3(vec3f(id)) - 0.5;
    let depth = slice_depth(f32(id.z) + 0.5 + jitter * 0.6);
    let p = frame.cam_pos.xyz + dir * (depth / max(dot(dir, forward()), 1e-3));
    let density = density_at(p);
    let l = normalize(frame.light_pos.xyz - p);
    let light = spot_radiance(p, l) * henyey_greenstein(dot(l, -dir) * -1.0, frame.fog.z);
    let ambient = frame.ambient_sky.rgb * frame.fog_albedo.w / (4.0 * PI);
    let scatter = density * frame.fog_albedo.rgb * (light + ambient);
    textureStore(froxels_out, id, vec4f(scatter, density));
}

@compute @workgroup_size(8, 8, 1)
fn integrate(@builtin(global_invocation_id) id: vec3u) {
    if (any(vec2f(id.xy) >= GRID.xy)) { return; }
    let dir = column_ray(vec2f(id.xy));
    let stretch = 1.0 / max(dot(dir, forward()), 1e-3);
    var scattered = vec3f(0.0);
    var transmittance = 1.0;
    var previous = 0.0;
    for (var z = 0u; z < 64u; z++) {
        let next = slice_depth(f32(z + 1u));
        let step = (next - select(previous, frame.cam_pos.w, z == 0u)) * stretch;
        previous = next;
        let froxel = textureLoad(froxels_in, vec3u(id.xy, z), 0);
        let sigma = max(froxel.a, 1e-6);
        let t = exp(-sigma * step);
        scattered += transmittance * (froxel.rgb - froxel.rgb * t) / sigma;
        transmittance *= t;
        textureStore(froxels_out, vec3u(id.xy, z), vec4f(scattered, transmittance));
    }
}
"#;

const APPLY_SHADER: &str = r#"
@fragment
fn fs_apply(in: FullOut) -> @location(0) vec4f {
    let pixel = in.pos.xy;
    let color = textureLoad(tex_a, vec2i(pixel), 0).rgb;
    let depth = linear_depth(textureLoad(depth_tex, vec2i(pixel), 0));
    let near = frame.fog_range.x;
    let far = frame.fog_range.y;
    let w = log(max(depth, near) / near) / log(far / near);
    // Blue-noise jitter on the lookup hides the froxel grid.
    let jitter = (vec3f(blue_noise(pixel, 0u), blue_noise(pixel, 1u), blue_noise(pixel, 2u)) - 0.5)
        / vec3f(160.0, 90.0, 64.0);
    let fog = textureSampleLevel(volume, lin, vec3f(in.uv, w - 0.5 / 64.0) + jitter, 0.0);
    let lit = color * fog.a + fog.rgb;
    // Alpha carries the circle of confusion (pixels) for depth of field.
    return vec4f(lit, coc_pixels(depth));
}
"#;

pub(crate) struct FroxelFog {
    inject: wgpu::ComputePipeline,
    integrate: wgpu::ComputePipeline,
    apply: wgpu::RenderPipeline,
    volume_layout: wgpu::BindGroupLayout,
    injected: (wgpu::Texture, wgpu::TextureView),
    integrated: (wgpu::Texture, wgpu::TextureView),
}

fn froxel_volume(device: &wgpu::Device, label: &str) -> (wgpu::Texture, wgpu::TextureView) {
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some(label),
        size: wgpu::Extent3d { width: FROXELS[0], height: FROXELS[1], depth_or_array_layers: FROXELS[2] },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D3,
        format: HDR_FORMAT,
        usage: wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::TEXTURE_BINDING,
        view_formats: &[],
    });
    let view = texture.create_view(&Default::default());
    (texture, view)
}

impl FroxelFog {
    pub(crate) fn new(device: &wgpu::Device, lit_layout: &wgpu::BindGroupLayout, kit: &PostKit) -> Self {
        let volume_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Froxel Layout"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::COMPUTE,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: false },
                        view_dimension: wgpu::TextureViewDimension::D3,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::COMPUTE,
                    ty: wgpu::BindingType::StorageTexture {
                        access: wgpu::StorageTextureAccess::WriteOnly,
                        format: HDR_FORMAT,
                        view_dimension: wgpu::TextureViewDimension::D3,
                    },
                    count: None,
                },
            ],
        });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Forge Froxels"),
            source: wgpu::ShaderSource::Wgsl(format!("{FRAME_PRELUDE}{LIGHT_FNS}{VOLUME_SHADER}").into()),
        });
        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: None,
            bind_group_layouts: &[Some(lit_layout), Some(&volume_layout)],
            immediate_size: 0,
        });
        let compute = |entry: &str| {
            device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: Some(entry),
                layout: Some(&layout),
                module: &module,
                entry_point: Some(entry),
                compilation_options: Default::default(),
                cache: None,
            })
        };
        let apply_module = kit.module(device, "Forge Fog Apply", APPLY_SHADER);
        Self {
            inject: compute("inject"),
            integrate: compute("integrate"),
            apply: kit.pipeline(device, &apply_module, "fs_apply", HDR_FORMAT),
            volume_layout,
            injected: froxel_volume(device, "Forge Froxels Injected"),
            integrated: froxel_volume(device, "Forge Froxels Integrated"),
        }
    }

    /// Fill and integrate the froxel grid (after the shadow map is drawn).
    pub(crate) fn encode_volume(&self, device: &wgpu::Device, encoder: &mut wgpu::CommandEncoder, lit_group: &wgpu::BindGroup) {
        let group = |input: &wgpu::TextureView, output: &wgpu::TextureView| {
            device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: None,
                layout: &self.volume_layout,
                entries: &[
                    wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(input) },
                    wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(output) },
                ],
            })
        };
        // inject reads nothing from group 1's input; bind the other volume.
        let inject_group = group(&self.integrated.1, &self.injected.1);
        let integrate_group = group(&self.injected.1, &self.integrated.1);
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Forge Froxels"), timestamp_writes: None });
        pass.set_bind_group(0, lit_group, &[]);
        pass.set_pipeline(&self.inject);
        pass.set_bind_group(1, &inject_group, &[]);
        pass.dispatch_workgroups(FROXELS[0].div_ceil(8), FROXELS[1].div_ceil(8), FROXELS[2]);
        pass.set_pipeline(&self.integrate);
        pass.set_bind_group(1, &integrate_group, &[]);
        pass.dispatch_workgroups(FROXELS[0].div_ceil(8), FROXELS[1].div_ceil(8), 1);
    }

    /// Composite the fog over the HDR frame into `output` (alpha: CoC).
    pub(crate) fn encode_apply(
        &self,
        device: &wgpu::Device,
        encoder: &mut wgpu::CommandEncoder,
        kit: &PostKit,
        frame: &wgpu::Buffer,
        targets: &FrameTargets,
        output: &wgpu::TextureView,
    ) {
        kit.run(
            device,
            encoder,
            &self.apply,
            frame,
            PostBindings {
                a: Some(&targets.hdr_color.1),
                b: None,
                c: None,
                depth: &targets.depth.1,
                volume: Some(&self.integrated.1),
                params: [[0.0; 4]; 2],
            },
            output,
        );
    }
}
