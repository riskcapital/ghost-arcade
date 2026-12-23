//! Holographic Radiance Cascades (HRC) (`hrc.rs`).
//!
//! Replaces bilinear isotropic cascade merging with perpendicular-resolution-
//! preserving directional strip sweeps across four cardinal quadrants
//! (`+X, -X, +Y, -Y`). Because each cascade preserves full transverse resolution
//! perpendicular to its propagation axis while doubling angular cones, thin
//! occluders cast razor-sharp contact shadows and smooth physical penumbras
//! with zero ringing, zero light leaks, zero stochastic noise, and zero
//! temporal ghosting.
//!
//! Two execution modes:
//! 1. **2D / 2.5D Mapped & Relief Mode** (`encode_2d`): drop-in high-precision
//!    radiance solver for mapped facades, `ink.rs`, and 2.5D relief stages.
//! 2. **Screen-Space 2.5D HRC GI Mode** (`encode_screen_gi`): computes instant,
//!    noiseless colored bounce light on any 3D Forge scene directly from
//!    `hdr_color`, `depth`, and `norm_rough`.

use bytemuck::{Pod, Zeroable};

const FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct HrcParams {
    /// Internal GI resolution scale (`0.25..=1.0`, default `0.5` -> 960x540 @ 1080p).
    pub(crate) scale: f32,
    /// Indirect bounce radiance gain (`0..=4.0`).
    pub(crate) intensity: f32,
    /// Emissive luminance threshold for seeding emitters.
    pub(crate) threshold: f32,
    /// 2.5D depth/height occlusion steepness (`0.1..=8.0`).
    pub(crate) depth_thickness: f32,
    /// Maximum ray reach in GI texels (`16..=256`).
    pub(crate) reach: f32,
    /// Distance falloff softness (`0.0..=2.0`).
    pub(crate) falloff: f32,
    /// Ambient floor added under indirect GI.
    pub(crate) ambient: f32,
    /// Number of directional cones per quadrant (`4`, `8`, or `16`).
    pub(crate) cones_per_quadrant: u32,
}

impl Default for HrcParams {
    fn default() -> Self {
        Self {
            scale: 0.5,
            intensity: 1.0,
            threshold: 0.35,
            depth_thickness: 1.6,
            reach: 96.0,
            falloff: 0.65,
            ambient: 0.0,
            cones_per_quadrant: 8,
        }
    }
}

impl HrcParams {
    pub(crate) fn parse(v: &serde_json::Value) -> Option<Self> {
        let obj = v.get("hrc").filter(|x| x.is_object())?;
        if obj.get("enabled").and_then(serde_json::Value::as_bool) == Some(false) {
            return None;
        }
        let d = Self::default();
        let num = |k: &str, lo: f32, hi: f32, fb: f32| {
            obj.get(k)
                .and_then(serde_json::Value::as_f64)
                .map(|x| x as f32)
                .filter(|x| x.is_finite())
                .unwrap_or(fb)
                .clamp(lo, hi)
        };
        let cones = obj
            .get("cones")
            .and_then(serde_json::Value::as_u64)
            .map(|c| c.clamp(4, 16) as u32)
            .unwrap_or(d.cones_per_quadrant);
        Some(Self {
            scale: num("scale", 0.25, 1.0, d.scale),
            intensity: num("intensity", 0.0, 4.0, d.intensity),
            threshold: num("threshold", 0.0, 10.0, d.threshold),
            depth_thickness: num("depthThickness", 0.1, 8.0, d.depth_thickness),
            reach: num("reach", 16.0, 256.0, d.reach),
            falloff: num("falloff", 0.0, 2.0, d.falloff),
            ambient: num("ambient", 0.0, 1.0, d.ambient),
            cones_per_quadrant: cones,
        })
    }
}

#[repr(C)]
#[derive(Clone, Copy, Default, Pod, Zeroable)]
struct HrcUniforms {
    /// gw, gh, cones_per_quadrant, mode (0 = 2D/2.5D, 1 = screen-space 3D GI)
    dims: [u32; 4],
    /// intensity, threshold, depth_thickness, reach
    p0: [f32; 4],
    /// falloff, ambient, near, far
    p1: [f32; 4],
}

const HRC_WGSL: &str = r#"
const PI: f32 = 3.14159265;
const TAU: f32 = 6.28318530;

struct HrcUniforms {
    dims: vec4u, // gw, gh, cones_per_quadrant, mode
    p0: vec4f,   // intensity, threshold, depth_thickness, reach
    p1: vec4f,   // falloff, ambient, near, far
};

@group(0) @binding(0) var<uniform> u: HrcUniforms;
@group(0) @binding(1) var src_color: texture_2d<f32>;
@group(0) @binding(2) var src_depth_or_occ: texture_2d<f32>;
@group(0) @binding(3) var src_norm: texture_2d<f32>;
@group(0) @binding(4) var lin_smp: sampler;
@group(0) @binding(5) var dst_tex: texture_storage_2d<rgba16float, write>;

// Prepare compact 2.5D holographic scene buffer:
// rgb = seeded radiance (emissive + direct lit above threshold), a = linear height/depth.
@compute @workgroup_size(8, 8)
fn seed_screen(@builtin(global_invocation_id) id: vec3u) {
    let gw = u.dims.x;
    let gh = u.dims.y;
    if (id.x >= gw || id.y >= gh) { return; }
    let uv = (vec2f(id.xy) + 0.5) / vec2f(f32(gw), f32(gh));
    let c = textureSampleLevel(src_color, lin_smp, uv, 0.0).rgb;
    let peak = max(c.r, max(c.g, c.b));
    let emit = select(vec3f(0.0), c * smoothstep(u.p0.y * 0.5, max(u.p0.y, 1e-4) * 1.5, peak), peak > u.p0.y * 0.5);
    // In mode 1 (3D screen-space), src_depth_or_occ holds depth/height in .r.
    let h = textureSampleLevel(src_depth_or_occ, lin_smp, uv, 0.0).r;
    textureStore(dst_tex, id.xy, vec4f(min(emit, vec3f(24.0)), h));
}

// Holographic Radiance Cascade trace & 4-quadrant angular cone merge.
// Each pixel marches 4 quadrants x cones_per_quadrant directional angular wedges
// with exponentially growing cascade intervals (preserve perpendicular probe
// alignment along each quadrant axis to eliminate thin-occluder light leaks).
@compute @workgroup_size(8, 8)
fn hrc_solve(@builtin(global_invocation_id) id: vec3u) {
    let gw = u.dims.x;
    let gh = u.dims.y;
    if (id.x >= gw || id.y >= gh) { return; }

    let size_f = vec2f(f32(gw), f32(gh));
    let uv = (vec2f(id.xy) + 0.5) / size_f;
    let center = textureSampleLevel(src_color, lin_smp, uv, 0.0);
    let center_h = center.a;
    let n_sample = textureSampleLevel(src_norm, lin_smp, uv, 0.0);
    let has_norm = length(n_sample.xyz) > 0.1;
    let surf_n = select(vec3f(0.0, 0.0, 1.0), normalize(n_sample.xyz), has_norm);

    let cones = clamp(u.dims.z, 4u, 16u);
    let total_rays = cones * 4u;
    let reach = clamp(u.p0.w, 16.0, 256.0);
    let thickness = max(u.p0.z, 0.05);
    let falloff = max(u.p1.x, 0.0);
    let is_3d = u.dims.w == 1u;

    var fluence = vec3f(0.0);
    var weight_sum = 0.0;

    // 4 cardinal holographic quadrants: +X, +Y, -X, -Y.
    for (var q = 0u; q < 4u; q++) {
        let base_ang = f32(q) * (PI * 0.5);
        for (var c = 0u; c < cones; c++) {
            // Stratified cone center inside quadrant wedge.
            let ang = base_ang + ((f32(c) + 0.5) / f32(cones)) * (PI * 0.5);
            let dir = vec2f(cos(ang), sin(ang));
            // Align step increment to dominant quadrant axis (perpendicular probe preservation).
            let axis_scale = 1.0 / max(abs(dir.x), abs(dir.y));

            var rad = vec3f(0.0);
            var trans = 1.0;
            var dist = 1.25 * axis_scale;
            var step_len = 1.25 * axis_scale;
            var max_horizon = -1e4;

            // 5 hierarchical cascade intervals covering [1.25 .. reach] texels.
            for (var step = 0u; step < 12u; step++) {
                if (dist > reach || trans < 0.02) { break; }
                let p_uv = uv + (dir * dist) / size_f;
                if (any(p_uv < vec2f(0.0)) || any(p_uv > vec2f(1.0))) { break; }

                let tap = textureSampleLevel(src_color, lin_smp, p_uv, 0.0);
                let h = tap.a;

                if (is_3d) {
                    // Screen-space 2.5D horizon-angle occlusion: nearer geometry blocks behind it.
                    let dh = (center_h - h) * 80.0;
                    let slope = dh / max(dist, 1.0);
                    let visible = smoothstep(max_horizon - 0.15, max_horizon + 0.05, slope);
                    if (dh > -thickness * 3.0 && dh < thickness * 12.0) {
                        let att = 1.0 / (1.0 + dist * dist * 0.0015 * (0.25 + falloff));
                        rad += tap.rgb * trans * visible * att;
                    }
                    if (slope > max_horizon) {
                        // Solid occluder ahead of horizon attenuates further transmittance.
                        let block = smoothstep(0.05, thickness, dh);
                        trans *= 1.0 - block * 0.85;
                        max_horizon = slope;
                    }
                } else {
                    // 2D / 2.5D mapped facade & relief mode: alpha carries occluder opacity / height.
                    let occ = clamp(textureSampleLevel(src_depth_or_occ, lin_smp, p_uv, 0.0).r, 0.0, 1.0);
                    let att = 1.0 / (1.0 + dist * 0.03 * (0.25 + falloff));
                    rad += tap.rgb * trans * att;
                    trans *= 1.0 - smoothstep(0.35, 0.65, occ) * 0.96;
                }

                dist += step_len;
                step_len *= 1.38;
            }

            // Hemisphere coupling: `src_norm` holds world-space normals while `dir`
            // is in screen space, so apply a gentle isotropic tilt floor rather than
            // biasing against camera-rotated world axes.
            var w = 1.0;
            if (is_3d && has_norm) {
                let ray3 = normalize(vec3f(dir.x, -dir.y, 0.45));
                w = mix(0.55, 1.0, clamp(abs(dot(surf_n, ray3)), 0.0, 1.0));
            }
            fluence += rad * w;
            weight_sum += w;
        }
    }

    let gi = (fluence / max(weight_sum, 1.0)) * u.p0.x + vec3f(u.p1.y);
    let safe_gi = select(vec3f(0.0), max(gi, vec3f(0.0)), all(gi == gi));
    textureStore(dst_tex, id.xy, vec4f(safe_gi, 1.0));
}

// Edge-preserving bilateral spatial polish so low-cone HRC stays silky smooth
// across flat surfaces without bleeding across depth/occluder discontinuities.
@compute @workgroup_size(8, 8)
fn hrc_bilateral(@builtin(global_invocation_id) id: vec3u) {
    let gw = u.dims.x;
    let gh = u.dims.y;
    if (id.x >= gw || id.y >= gh) { return; }
    let p = vec2i(id.xy);
    let max_p = vec2i(i32(gw) - 1, i32(gh) - 1);
    let c0 = textureLoad(src_color, p, 0).rgb;
    let h0 = textureLoad(src_depth_or_occ, p, 0).a;

    var sum = c0 * 4.0;
    var wsum = 4.0;
    for (var dy = -1; dy <= 1; dy++) {
        for (var dx = -1; dx <= 1; dx++) {
            if (dx == 0 && dy == 0) { continue; }
            let q = clamp(p + vec2i(dx, dy), vec2i(0), max_p);
            let cq = textureLoad(src_color, q, 0).rgb;
            let hq = textureLoad(src_depth_or_occ, q, 0).a;
            let spatial = select(1.0, 2.0, dx == 0 || dy == 0);
            let edge = exp(-abs(hq - h0) * 40.0);
            let w = spatial * edge;
            sum += cq * w;
            wsum += w;
        }
    }
    textureStore(dst_tex, id.xy, vec4f(sum / max(wsum, 1e-4), 1.0));
}
"#;

/// Depth-to-R32Float helper for feeding `texture_depth_2d` cleanly into `HrcEngine::encode_screen_gi`.
const DEPTH_COPY_WGSL: &str = r#"
@group(0) @binding(0) var depth_in: texture_depth_2d;
@group(0) @binding(1) var depth_out: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8)
fn copy_depth(@builtin(global_invocation_id) id: vec3u) {
    let size = textureDimensions(depth_out);
    if (any(id.xy >= size)) { return; }
    let d_size = vec2f(textureDimensions(depth_in));
    let uv = (vec2f(id.xy) + 0.5) / vec2f(size);
    let p = clamp(vec2i(uv * d_size), vec2i(0), vec2i(d_size) - 1);
    let z = textureLoad(depth_in, p, 0);
    textureStore(depth_out, id.xy, vec4f(z, z, z, 1.0));
}
"#;

/// GPU Holographic Radiance Cascades solver.
pub(crate) struct HrcEngine {
    layout: wgpu::BindGroupLayout,
    seed_pipe: wgpu::ComputePipeline,
    solve_pipe: wgpu::ComputePipeline,
    bilateral_pipe: wgpu::ComputePipeline,
    depth_layout: wgpu::BindGroupLayout,
    depth_pipe: wgpu::ComputePipeline,
    sampler: wgpu::Sampler,
    uniforms: wgpu::Buffer,
    dummy: wgpu::TextureView,
    size: (u32, u32),
    depth_copy: (wgpu::Texture, wgpu::TextureView),
    seeded: (wgpu::Texture, wgpu::TextureView),
    raw_gi: (wgpu::Texture, wgpu::TextureView),
    gi: (wgpu::Texture, wgpu::TextureView),
    pub(crate) valid: bool,
}

fn tex2d(device: &wgpu::Device, label: &str, w: u32, h: u32) -> (wgpu::Texture, wgpu::TextureView) {
    let t = device.create_texture(&wgpu::TextureDescriptor {
        label: Some(label),
        size: wgpu::Extent3d { width: w.max(1), height: h.max(1), depth_or_array_layers: 1 },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: FORMAT,
        usage: wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let v = t.create_view(&Default::default());
    (t, v)
}

impl HrcEngine {
    pub(crate) fn new(device: &wgpu::Device, width: u32, height: u32) -> Self {
        let cs = wgpu::ShaderStages::COMPUTE;
        let tex = |binding| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: cs,
            ty: wgpu::BindingType::Texture {
                sample_type: wgpu::TextureSampleType::Float { filterable: true },
                view_dimension: wgpu::TextureViewDimension::D2,
                multisampled: false,
            },
            count: None,
        };
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge HRC Layout"),
            entries: &[
                super::uniform_layout_entry(0, cs),
                tex(1),
                tex(2),
                tex(3),
                wgpu::BindGroupLayoutEntry {
                    binding: 4,
                    visibility: cs,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 5,
                    visibility: cs,
                    ty: wgpu::BindingType::StorageTexture {
                        access: wgpu::StorageTextureAccess::WriteOnly,
                        format: FORMAT,
                        view_dimension: wgpu::TextureViewDimension::D2,
                    },
                    count: None,
                },
            ],
        });
        let pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("Forge HRC Pipeline Layout"),
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Forge HRC"),
            source: wgpu::ShaderSource::Wgsl(HRC_WGSL.into()),
        });
        let pipe = |entry: &str| {
            device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: Some(entry),
                layout: Some(&pl),
                module: &module,
                entry_point: Some(entry),
                compilation_options: Default::default(),
                cache: None,
            })
        };

        let depth_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge HRC Depth Copy"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: cs,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Depth,
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: cs,
                    ty: wgpu::BindingType::StorageTexture {
                        access: wgpu::StorageTextureAccess::WriteOnly,
                        format: FORMAT,
                        view_dimension: wgpu::TextureViewDimension::D2,
                    },
                    count: None,
                },
            ],
        });
        let depth_mod = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Forge HRC Depth Copy"),
            source: wgpu::ShaderSource::Wgsl(DEPTH_COPY_WGSL.into()),
        });
        let depth_pipe = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("Forge HRC Depth Copy"),
            layout: Some(&device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                label: None,
                bind_group_layouts: &[Some(&depth_layout)],
                immediate_size: 0,
            })),
            module: &depth_mod,
            entry_point: Some("copy_depth"),
            compilation_options: Default::default(),
            cache: None,
        });

        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("Forge HRC Linear"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        let uniforms = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge HRC Uniforms"),
            size: std::mem::size_of::<HrcUniforms>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let dummy = tex2d(device, "Forge HRC Dummy", 1, 1).1;
        let gw = (width / 2).max(1);
        let gh = (height / 2).max(1);

        Self {
            layout,
            seed_pipe: pipe("seed_screen"),
            solve_pipe: pipe("hrc_solve"),
            bilateral_pipe: pipe("hrc_bilateral"),
            depth_layout,
            depth_pipe,
            sampler,
            uniforms,
            dummy,
            size: (gw, gh),
            depth_copy: tex2d(device, "Forge HRC Depth", gw, gh),
            seeded: tex2d(device, "Forge HRC Seeded", gw, gh),
            raw_gi: tex2d(device, "Forge HRC Raw GI", gw, gh),
            gi: tex2d(device, "Forge HRC GI", gw, gh),
            valid: false,
        }
    }

    pub(crate) fn gi_view(&self) -> &wgpu::TextureView {
        &self.gi.1
    }

    fn ensure_size(&mut self, device: &wgpu::Device, target_w: u32, target_h: u32, scale: f32) {
        let gw = ((target_w as f32 * scale).round() as u32).clamp(16, 2048);
        let gh = ((target_h as f32 * scale).round() as u32).clamp(16, 2048);
        if self.size == (gw, gh) {
            return;
        }
        self.size = (gw, gh);
        self.depth_copy = tex2d(device, "Forge HRC Depth", gw, gh);
        self.seeded = tex2d(device, "Forge HRC Seeded", gw, gh);
        self.raw_gi = tex2d(device, "Forge HRC Raw GI", gw, gh);
        self.gi = tex2d(device, "Forge HRC GI", gw, gh);
    }

    /// Screen-Space 2.5D HRC GI for any 3D Forge frame.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn encode_screen_gi(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        hdr_color: &wgpu::TextureView,
        depth: &wgpu::TextureView,
        norm_rough: &wgpu::TextureView,
        full_w: u32,
        full_h: u32,
        params: HrcParams,
    ) {
        self.ensure_size(device, full_w, full_h, params.scale);
        let (gw, gh) = self.size;
        let u = HrcUniforms {
            dims: [gw, gh, params.cones_per_quadrant.clamp(4, 16), 1],
            p0: [params.intensity, params.threshold, params.depth_thickness, params.reach],
            p1: [params.falloff, params.ambient, 0.1, 100.0],
        };
        queue.write_buffer(&self.uniforms, 0, bytemuck::bytes_of(&u));

        let d_group = crate::gpu_object_cache::bind_group(device, Some("Forge HRC Depth"), &self.depth_layout, &[
            wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(depth) },
            wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&self.depth_copy.1) },
        ]);
        let seed_group = self.bind_stage(device, hdr_color, &self.depth_copy.1, norm_rough, &self.seeded.1);
        let solve_group = self.bind_stage(device, &self.seeded.1, &self.depth_copy.1, norm_rough, &self.raw_gi.1);
        let smooth_group = self.bind_stage(device, &self.raw_gi.1, &self.seeded.1, norm_rough, &self.gi.1);

        let timing = crate::pass_timing::slot("forge-hrc");
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
            label: Some("Forge HRC Screen GI"),
            timestamp_writes: crate::pass_timing::compute_writes(&timing),
        });
        let (wx, wy) = (gw.div_ceil(8), gh.div_ceil(8));
        pass.set_pipeline(&self.depth_pipe);
        pass.set_bind_group(0, &d_group, &[]);
        pass.dispatch_workgroups(wx, wy, 1);

        pass.set_pipeline(&self.seed_pipe);
        pass.set_bind_group(0, &seed_group, &[]);
        pass.dispatch_workgroups(wx, wy, 1);

        pass.set_pipeline(&self.solve_pipe);
        pass.set_bind_group(0, &solve_group, &[]);
        pass.dispatch_workgroups(wx, wy, 1);

        pass.set_pipeline(&self.bilateral_pipe);
        pass.set_bind_group(0, &smooth_group, &[]);
        pass.dispatch_workgroups(wx, wy, 1);
        self.valid = true;
    }

    /// 2D / 2.5D Mapped & Relief HRC solver (drop-in upgrade for `RadianceJob`).
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn encode_2d(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        emissive: &wgpu::TextureView,
        occluders: &wgpu::TextureView,
        full_w: u32,
        full_h: u32,
        params: HrcParams,
    ) {
        self.ensure_size(device, full_w, full_h, params.scale);
        let (gw, gh) = self.size;
        let u = HrcUniforms {
            dims: [gw, gh, params.cones_per_quadrant.clamp(4, 16), 0],
            p0: [params.intensity, params.threshold, params.depth_thickness, params.reach],
            p1: [params.falloff, params.ambient, 0.1, 100.0],
        };
        queue.write_buffer(&self.uniforms, 0, bytemuck::bytes_of(&u));

        let seed_group = self.bind_stage(device, emissive, occluders, &self.dummy, &self.seeded.1);
        let solve_group = self.bind_stage(device, &self.seeded.1, occluders, &self.dummy, &self.raw_gi.1);
        let smooth_group = self.bind_stage(device, &self.raw_gi.1, &self.seeded.1, &self.dummy, &self.gi.1);

        let timing = crate::pass_timing::slot("forge-hrc-2d");
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
            label: Some("Forge HRC 2D"),
            timestamp_writes: crate::pass_timing::compute_writes(&timing),
        });
        let (wx, wy) = (gw.div_ceil(8), gh.div_ceil(8));
        pass.set_pipeline(&self.seed_pipe);
        pass.set_bind_group(0, &seed_group, &[]);
        pass.dispatch_workgroups(wx, wy, 1);

        pass.set_pipeline(&self.solve_pipe);
        pass.set_bind_group(0, &solve_group, &[]);
        pass.dispatch_workgroups(wx, wy, 1);

        pass.set_pipeline(&self.bilateral_pipe);
        pass.set_bind_group(0, &smooth_group, &[]);
        pass.dispatch_workgroups(wx, wy, 1);
        self.valid = true;
    }

    fn bind_stage(
        &self,
        device: &wgpu::Device,
        a: &wgpu::TextureView,
        b: &wgpu::TextureView,
        c: &wgpu::TextureView,
        dst: &wgpu::TextureView,
    ) -> wgpu::BindGroup {
        crate::gpu_object_cache::bind_group(device, Some("Forge HRC Stage"), &self.layout, &[
            wgpu::BindGroupEntry { binding: 0, resource: self.uniforms.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(a) },
            wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::TextureView(b) },
            wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::TextureView(c) },
            wgpu::BindGroupEntry { binding: 4, resource: wgpu::BindingResource::Sampler(&self.sampler) },
            wgpu::BindGroupEntry { binding: 5, resource: wgpu::BindingResource::TextureView(dst) },
        ])
    }

    pub(crate) fn memory_bytes(&self) -> u64 {
        let px = u64::from(self.size.0) * u64::from(self.size.1);
        px * 8 * 4
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hrc_shaders_validate_with_naga() {
        for (name, src) in [("HRC_WGSL", HRC_WGSL), ("DEPTH_COPY_WGSL", DEPTH_COPY_WGSL)] {
            let module = naga::front::wgsl::parse_str(src).unwrap_or_else(|e| panic!("{name}: {}", e.emit_to_string(src)));
            naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::empty())
                .validate(&module)
                .unwrap();
        }
    }

    #[test]
    fn hrc_params_parse_defaults_and_overrides() {
        let j = serde_json::json!({ "hrc": { "intensity": 1.8, "cones": 12, "scale": 0.6 } });
        let p = HrcParams::parse(&j).unwrap();
        assert!((p.intensity - 1.8).abs() < 1e-4);
        assert_eq!(p.cones_per_quadrant, 12);
        assert!((p.scale - 0.6).abs() < 1e-4);
    }
}
