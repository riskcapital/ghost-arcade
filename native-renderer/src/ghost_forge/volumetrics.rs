//! Temporal froxel volumetric fog with god-rays from every light.
//!
//! A 160x90x64 frustum-aligned grid (slices spaced exponentially in view
//! depth) is filled with in-scattered light per froxel: fog density (height
//! falloff and gentle noise, and an optional low floor mist) times each spot light through its shadow map
//! and gobo, with Henyey-Greenstein phase, plus a little ambient. Samples
//! are jittered inside the froxel every frame (one shadow tap each) and
//! blended into the previous frame's volume, reprojected (about 90%
//! history), so the haze is silky while the shafts stay crisp. A second
//! pass marches each column front to back (energy-conserving integration),
//! storing the scattered light so far and the transmittance. The apply pass
//! reads that at every pixel's depth: `colour * T + scattered`.

use super::gbuffer::{DEPTH_FORMAT, FrameTargets, HDR_FORMAT};
use super::{FRAME_PRELUDE, LIGHT_FNS, MAX_SHADOWED, PostBindings, PostKit};

pub(crate) const SHADOW_SIZE: u32 = 2048;
pub(crate) const FROXELS: [u32; 3] = [160, 90, 64];

/// One depth layer per shadow-casting light.
pub(crate) struct ShadowMap {
    /// All layers, for sampling.
    pub(crate) array: wgpu::TextureView,
    /// One view per layer, to render into.
    pub(crate) layers: Vec<wgpu::TextureView>,
    pub(crate) sampler: wgpu::Sampler,
}

impl ShadowMap {
    pub(crate) fn new(device: &wgpu::Device) -> Self {
        let texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Forge Shadow Maps"),
            size: wgpu::Extent3d { width: SHADOW_SIZE, height: SHADOW_SIZE, depth_or_array_layers: MAX_SHADOWED as u32 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: DEPTH_FORMAT,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        Self {
            array: texture.create_view(&wgpu::TextureViewDescriptor {
                dimension: Some(wgpu::TextureViewDimension::D2Array),
                ..Default::default()
            }),
            layers: (0..MAX_SHADOWED as u32)
                .map(|layer| {
                    texture.create_view(&wgpu::TextureViewDescriptor {
                        dimension: Some(wgpu::TextureViewDimension::D2),
                        base_array_layer: layer,
                        array_layer_count: Some(1),
                        ..Default::default()
                    })
                })
                .collect(),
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
@group(1) @binding(0) var froxels_in: texture_3d<f32>;
@group(1) @binding(1) var froxels_out: texture_storage_3d<rgba16float, write>;
@group(1) @binding(2) var history_sampler: sampler;

const GRID: vec3f = vec3f(160.0, 90.0, 64.0);
const HISTORY: f32 = 0.9;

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
    let uv = xy / GRID.xy;
    let ndc = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
    let p = frame.inv_view_proj * vec4f(ndc, 1.0, 1.0);
    return normalize(p.xyz / p.w - frame.cam_pos.xyz);
}

fn density_at(p: vec3f) -> f32 {
    let height = max(p.y - frame.fog_range.z, 0.0);
    let base = frame.fog.x * exp(-frame.fog.y * height);
    // Low-contrast breakup: drifts linearly live, or follows a closed circle in
    // 3D noise space when exact loop_period (frame.fog_range.w) > 0 so the haze
    // closes seamlessly at the loop seam.
    let t = frame.cam_params.w;
    let period = frame.fog_range.w;
    var drift = vec3f(0.0, -t * 0.04, t * 0.025);
    if (period > 0.0) {
        let ang = 6.2831853 * (t / period);
        let r = max(0.045 * period / 6.2831853, 0.08);
        drift = vec3f(cos(ang) * r, sin(ang) * r * 0.5, sin(ang) * r);
    }
    let n = fbm(p * 0.35 + drift);
    var mist = 0.0;
    if (frame.cinema2.z > 0.0) {
        // A low mist on the floor (`fog.mist`): wisps that lie flat and
        // thin out within a metre, drifting with the haze (loops with it).
        let wisp = fbm(p * vec3f(0.16, 0.45, 0.16) + drift * 1.6);
        mist = frame.cinema2.z * exp(-height / 0.8) * smoothstep(0.3, 0.75, wisp);
    }
    return max(base * mix(1.0, 0.55 + n * 0.9, frame.fog.w) + mist, 0.0);
}

// The R2 sequence: well-spread jitter per frame.
fn r2(i: f32) -> vec3f {
    return fract(vec3f(0.5) + i * vec3f(0.8191725, 0.6710436, 0.5497005));
}

// 4-octave Wrenninge/Frostbite multi-scattering phase + Beer-Powder silver lining.
fn multi_scatter_phase(cos_theta: f32, g: f32, optical_depth: f32) -> f32 {
    var sum = 0.0;
    var a = 1.0; // attenuation octave (0.5^n)
    var b = 1.0; // optical depth octave (0.5^n)
    var c = 1.0; // anisotropy octave (0.5^n)
    for (var oct = 0; oct < 4; oct++) {
        let phase = henyey_greenstein(cos_theta, g * c);
        sum += a * exp(-optical_depth * b) * phase;
        a *= 0.5;
        b *= 0.5;
        c *= 0.5;
    }
    // Beer-Powder edge brightening ("silver lining") for dense backlit wisps.
    let powder = 1.0 - 0.35 * exp(-optical_depth * 2.0);
    return sum * powder;
}

// Fill: each froxel's in-scatter and density at a jittered point, blended
// with last frame's volume where that point was.
@compute @workgroup_size(8, 8, 1)
fn inject(@builtin(global_invocation_id) id: vec3u) {
    if (any(vec3f(id) >= GRID)) { return; }
    let frame_index = frame.misc.z;
    let j = fract(r2(frame_index) + hash3(vec3f(id)) * 0.25);
    let dir = column_ray(vec2f(id.xy) + j.xy);
    let depth = slice_depth(f32(id.z) + j.z);
    let p = frame.cam_pos.xyz + dir * (depth / max(dot(dir, forward()), 1e-3));
    let haze = density_at(p);
    var smoke = 0.0;
    if (frame.plume.x > 0.0) { smoke = plume_density(p); }
    let density = haze + smoke;
    var light = vec3f(0.0);
    if (density > 0.0) {
        let od = density * 0.45;
        for (var i = 0u; i < light_count(); i++) {
            let l_vec = lights[i].pos.xyz - p;
            let l_len2 = dot(l_vec, l_vec);
            if (l_len2 < 1e-8) { continue; }
            let l = l_vec * inverseSqrt(l_len2);
            let cos_t = dot(-l, dir) * -1.0;
            // Dual-lobe Mie multi-scattering: sharp forward beam halo + soft isotropic atmospheric bleed.
            let dual_hg = mix(
                henyey_greenstein(cos_t, clamp(frame.fog.z, -0.8, 0.88)),
                henyey_greenstein(cos_t, -0.22),
                0.22,
            );
            let phase = select(
                dual_hg,
                multi_scatter_phase(cos_t, frame.fog.z, od),
                smoke > 0.001 || density > 0.028,
            );
            light += spot_radiance(i, p, l, 1) * phase;
        }
        // Inject LTC Area Lights (Softboxes, Discs, Neon Tubes) directly into volumetric stage haze!
        let area_n = min(area_lights.count_pad.x, 8u);
        for (var a = 0u; a < area_n; a++) {
            let al = area_lights.lights[a];
            let kind = u32(al.center_kind.w + 0.5);
            var closest = al.center_kind.xyz;
            if (kind == 2u) {
                // Neon tube: nearest point along the 3D cylinder segment.
                let half_len = al.right_half_w.w;
                let axis = al.right_half_w.xyz;
                let proj = clamp(dot(p - closest, axis), -half_len, half_len);
                closest = closest + axis * proj;
            } else {
                // Softbox / Disc: nearest point on the emitter rectangle.
                let dx = clamp(dot(p - closest, al.right_half_w.xyz), -al.right_half_w.w, al.right_half_w.w);
                let dy = clamp(dot(p - closest, al.up_half_h.xyz), -al.up_half_h.w, al.up_half_h.w);
                closest = closest + al.right_half_w.xyz * dx + al.up_half_h.xyz * dy;
            }
            let delta = closest - p;
            let dist2 = max(dot(delta, delta), 0.12);
            let l_dir = delta * inverseSqrt(dist2);
            let emitter_n = normalize(cross(al.right_half_w.xyz, al.up_half_h.xyz) + vec3f(0.0, 0.0, 1e-5));
            let facing = select(max(dot(emitter_n, -l_dir), 0.0), 1.0, al.color_power.w > 0.5 || kind == 2u);
            let cos_t = dot(l_dir, dir);
            let a_phase = mix(henyey_greenstein(cos_t, 0.55), 0.25 / PI, 0.45);
            let area_scale = select(max(al.right_half_w.w * al.up_half_h.w * 2.2, 0.25), max(al.right_half_w.w * 1.4, 0.3), kind == 2u);
            light += al.color_power.rgb * (facing * area_scale * a_phase / (1.0 + dist2 * (1.2 + al.params.y * 0.8))) * 0.45;
        }
    }
    let ambient = frame.ambient_sky.rgb * frame.fog_albedo.w / (4.0 * PI);
    var radiance = haze * frame.fog_albedo.rgb * (light + ambient);
    if (smoke > 0.0) {
        // Keep the practical lamp from clipping nearby wisps. Shadowed
        // folds receive only a small multiple-scattering floor.
        let lit = light/(1.0+light*0.08);
        radiance += smoke*frame.plume_tint.rgb*(0.09 + lit*0.32);
    }
    var value = vec4f(radiance, density);
    // Reproject into last frame's volume (its view depth is clip w).
    if (frame_index > 0.5 && frame.plume.w < 0.5) {
        let prev = frame.prev_view_proj * vec4f(p, 1.0);
        let uv = prev.xy / prev.w * vec2f(0.5, -0.5) + 0.5;
        let near = frame.fog_range.x;
        let w = log(max(prev.w, near) / near) / log(frame.fog_range.y / near);
        if (prev.w > 0.0 && all(uv >= vec2f(0.0)) && all(uv <= vec2f(1.0)) && w <= 1.0) {
            let history = textureSampleLevel(froxels_in, history_sampler, vec3f(uv, w), 0.0);
            value = mix(value, history, select(HISTORY,0.68,frame.plume.x>0.0));
        }
    }
    textureStore(froxels_out, id, value);
}

@compute @workgroup_size(8, 8, 1)
fn integrate(@builtin(global_invocation_id) id: vec3u) {
    if (any(vec2f(id.xy) >= GRID.xy)) { return; }
    let dir = column_ray(vec2f(id.xy) + 0.5);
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

struct Smoke {
    volumes: [(wgpu::Texture, wgpu::TextureView); 4],
    last: f32,
    clock: f32,
    advance: bool,
}

pub(crate) struct FroxelFog {
    smoke: Option<Smoke>,
    /// This frame's impulses into the shared field (`set_impulses`).
    impulses: wgpu::Buffer,
    sim: [wgpu::ComputePipeline; 4],
    inject: wgpu::ComputePipeline,
    integrate: wgpu::ComputePipeline,
    apply: wgpu::RenderPipeline,
    volume_layout: wgpu::BindGroupLayout,
    sampler: wgpu::Sampler,
    /// Injected volumes, ping-ponged: this frame's, last frame's (history).
    injected: [(wgpu::Texture, wgpu::TextureView); 2],
    integrated: (wgpu::Texture, wgpu::TextureView),
}

fn froxel_volume(device: &wgpu::Device, label: &str) -> (wgpu::Texture, wgpu::TextureView) {
    volume(device,label,FROXELS)
}

fn volume(device: &wgpu::Device, label: &str, size: [u32;3]) -> (wgpu::Texture, wgpu::TextureView) {
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some(label),
        size: wgpu::Extent3d { width: size[0], height: size[1], depth_or_array_layers: size[2] },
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
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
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
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::COMPUTE,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 3,
                    visibility: wgpu::ShaderStages::COMPUTE,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D3,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 4,
                    visibility: wgpu::ShaderStages::COMPUTE,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Depth,
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                super::uniform_layout_entry(5, wgpu::ShaderStages::COMPUTE),
            ],
        });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Forge Froxels"),
            source: wgpu::ShaderSource::Wgsl(format!("{FRAME_PRELUDE}{LIGHT_FNS}{}{VOLUME_SHADER}{}", super::ltc_lights::LTC_WGSL, include_str!("plume.wgsl")).into()),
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
            smoke: None,
            impulses: device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("Forge Fluid Impulses"),
                size: (16 + 32 * 16) as u64,
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            }),
            sim: ["advect_plume", "plume_divergence", "plume_pressure", "plume_project"].map(compute),
            inject: compute("inject"),
            integrate: compute("integrate"),
            apply: kit.pipeline(device, &apply_module, "fs_apply", HDR_FORMAT),
            volume_layout,
            sampler: device.create_sampler(&wgpu::SamplerDescriptor {
                label: Some("Forge Froxel History"),
                mag_filter: wgpu::FilterMode::Linear,
                min_filter: wgpu::FilterMode::Linear,
                ..Default::default()
            }),
            injected: [froxel_volume(device, "Forge Froxels A"), froxel_volume(device, "Forge Froxels B")],
            integrated: froxel_volume(device, "Forge Froxels Integrated"),
        }
    }

    /// Stir the shared field this frame: up to 16 (centre, radius,
    /// velocity, smoke added).
    pub(crate) fn set_impulses(&self, queue: &wgpu::Queue, impulses: &[super::fluid::Impulse]) {
        let mut data = [[0f32; 4]; 33];
        let count = impulses.len().min(16);
        data[0] = [f32::from_bits(count as u32), 0.0, 0.0, 0.0];
        for (i, imp) in impulses.iter().take(16).enumerate() {
            data[1 + i * 2] = [imp.position[0], imp.position[1], imp.position[2], imp.radius];
            data[2 + i * 2] = [imp.velocity[0], imp.velocity[1], imp.velocity[2], imp.smoke];
        }
        queue.write_buffer(&self.impulses, 0, bytemuck::cast_slice(&data));
    }

    /// The shared field's velocity and smoke (the tank, plume.wgsl), while
    /// the stage smoke runs: what cloth reads as wind.
    pub(crate) fn field(&self) -> Option<&wgpu::TextureView> {
        self.smoke.as_ref().map(|s| &s.volumes[0].1)
    }

    // No simulation textures or dispatches for a haze-only scene.
    pub(super) fn prepare_smoke(&mut self, device: &wgpu::Device, time: f32, u: &mut [[f32;4];5]) {
        if u[0][0] <= 0.0 {
            if self.smoke.take().is_some() { u[0][3] = 1.0; }
            return;
        }
        let fresh = self.smoke.is_none();
        let sim = self.smoke.get_or_insert_with(|| Smoke {
            volumes: ["Plume", "Advected", "Pressure A", "Pressure B"].map(|name| volume(device,name,[64;3])),
            last: time, clock: 0.0, advance: true,
        });
        let reset = fresh || time < sim.last;
        let dt = if reset { 1.0/60.0 } else { (time-sim.last).min(0.075) } * u[0][1];
        sim.last = time;
        sim.clock = if reset { 0.0 } else { sim.clock + dt };
        sim.advance = reset || dt > 0.0;
        u[0] = [u[0][0], dt, sim.clock, if reset { 1.0 } else { 0.0 }];
    }

    /// Fill (blending with last frame's volume) and integrate the froxel
    /// grid, after the shadow maps are drawn.
    pub(crate) fn encode_volume(
        &self,
        device: &wgpu::Device,
        encoder: &mut wgpu::CommandEncoder,
        lit_group: &wgpu::BindGroup,
        frame_index: u32,
        depth: &wgpu::TextureView,
    ) {
        let group = |input: &wgpu::TextureView, output: &wgpu::TextureView, field: &wgpu::TextureView| {
            crate::gpu_object_cache::bind_group(device, None, &self.volume_layout, &[
                wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(input) },
                wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(output) },
                wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::Sampler(&self.sampler) },
                wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::TextureView(field) },
                wgpu::BindGroupEntry { binding: 4, resource: wgpu::BindingResource::TextureView(depth) },
                wgpu::BindGroupEntry { binding: 5, resource: self.impulses.as_entire_binding() },
            ])
        };
        let current = (frame_index % 2) as usize;
        let history = &self.injected[1-current].1;
        let field = if let Some(smoke) = &self.smoke {
            let [a,b,p,q] = &smoke.volumes;
            if smoke.advance {
                let groups = [
                    group(&a.1,&b.1,&a.1), group(&b.1,&p.1,&b.1),
                    group(&p.1,&q.1,&p.1), group(&q.1,&p.1,&q.1),
                    group(&p.1,&a.1,&b.1),
                ];
                let mut sim = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                    label: Some("Forge smoke transport"), timestamp_writes: crate::pass_timing::compute_writes(&crate::pass_timing::slot("forge-smoke")),
                });
                sim.set_bind_group(0,lit_group,&[]);
                for (stage,index) in [(0,0),(1,1),(2,2),(2,3),(2,2),(2,3),(2,2),(2,3),(3,4)] {
                    sim.set_pipeline(&self.sim[stage]);
                    sim.set_bind_group(1,&groups[index],&[]);
                    sim.dispatch_workgroups(16,16,16);
                }
            }
            &a.1
        } else { history };
        let inject_group = group(history, &self.injected[current].1, field);
        let integrate_group = group(&self.injected[current].1, &self.integrated.1, field);
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Forge Froxels"), timestamp_writes: crate::pass_timing::compute_writes(&crate::pass_timing::slot("forge-froxels")) });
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
                timing: Some("forge-fog-apply"),
                d: None,
                e: None,
                f: None,
            },
            output,
        );
    }
}
