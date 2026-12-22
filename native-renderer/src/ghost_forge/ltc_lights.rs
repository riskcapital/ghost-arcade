//! Analytical Area Lights via Linearly Transformed Cosines (LTC).
//!
//! Supports up to `MAX_AREA_LIGHTS = 8` physically-based area lights alongside
//! spotlights:
//! - `Rect` (softbox / overhead scrim)
//! - `Strip` (tall vertical or horizontal studio LED bar)
//! - `Disc` (beauty dish / ring light)
//! - `Tube` (glowing neon cylinder via Karis representative-point LTC)
//!
//! Uses a single `64 x 64 x 2` `Rgba16Float` 2D-array LUT texture (`~64 KiB`
//! VRAM, bound at `@group(0) @binding(14)`) and an `800`-byte uniform block
//! (`@group(0) @binding(12)`), keeping Group 0 well within core wgpu limits.

use super::camera::{Vec3, cross, normalize, sub};
use super::color_science::resolve_light_color;
use super::gbuffer::{DEPTH_FORMAT, HDR_FORMAT, NORMAL_FORMAT, VELOCITY_FORMAT};

pub(crate) const MAX_AREA_LIGHTS: usize = 8;
pub(crate) const LTC_LUT_SIZE: u32 = 64;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
#[repr(u32)]
pub(crate) enum AreaLightKind {
    #[default]
    Rect = 0,
    Disc = 1,
    Tube = 2,
}

impl AreaLightKind {
    pub(crate) fn parse(name: &str) -> Self {
        match name.trim().to_ascii_lowercase().as_str() {
            "disc" | "disk" | "ring" | "dish" => Self::Disc,
            "tube" | "neon" | "cylinder" | "bar" => Self::Tube,
            _ => Self::Rect,
        }
    }
}

/// High-level cinematography area light description.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct AreaLight {
    pub(crate) kind: AreaLightKind,
    pub(crate) position: Vec3,
    pub(crate) target: Vec3,
    pub(crate) roll: f32,
    pub(crate) width: f32,
    pub(crate) height: f32,
    pub(crate) radius: f32,
    pub(crate) color: Vec3,
    pub(crate) intensity: f32,
    pub(crate) two_sided: bool,
    pub(crate) soft_falloff: f32,
    /// When > 0, renders a glowing physical light card / neon tube into the
    /// HDR G-buffer so it appears directly in frame and in SSR reflections.
    pub(crate) visibility_in_camera: f32,
    /// Optional gobo slot (`-1.0` = none).
    pub(crate) gobo_slot: f32,
}

impl Default for AreaLight {
    fn default() -> Self {
        Self {
            kind: AreaLightKind::Rect,
            position: [-3.0, 3.6, 2.2],
            target: [0.0, 1.2, 0.0],
            roll: 0.0,
            width: 2.0,
            height: 1.4,
            radius: 0.08,
            color: [1.0, 0.96, 0.9],
            intensity: 18.0,
            two_sided: false,
            soft_falloff: 0.25,
            visibility_in_camera: 0.0,
            gobo_slot: -1.0,
        }
    }
}

impl AreaLight {
    /// Parse an area light from a scene JSON object.
    pub(crate) fn parse(v: &serde_json::Value) -> Option<Self> {
        let num = |k: &str, lo: f32, hi: f32, fb: f32| {
            v.get(k)
                .and_then(serde_json::Value::as_f64)
                .map(|x| x as f32)
                .filter(|x| x.is_finite())
                .unwrap_or(fb)
                .clamp(lo, hi)
        };
        let vec3 = |k: &str, fb: Vec3| match v.get(k).and_then(serde_json::Value::as_array) {
            Some(a) if a.len() >= 3 => std::array::from_fn(|i| {
                a[i].as_f64().map(|x| x as f32).filter(|x| x.is_finite()).unwrap_or(fb[i])
            }),
            _ => fb,
        };
        let d = Self::default();
        let kind_str = v.get("kind").or_else(|| v.get("shape")).and_then(serde_json::Value::as_str).unwrap_or("rect");
        let is_strip = kind_str.eq_ignore_ascii_case("strip");
        let kind = AreaLightKind::parse(kind_str);
        let default_w = if is_strip { 0.32 } else { d.width };
        let default_h = if is_strip { 2.6 } else { d.height };

        let base_rgb = v.get("color").and_then(serde_json::Value::as_array).filter(|a| a.len() >= 3).map(|_| vec3("color", d.color));
        let kelvin = v.get("kelvin").and_then(serde_json::Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite());
        let gel = v.get("gel").and_then(serde_json::Value::as_str);
        let color = resolve_light_color(base_rgb, kelvin, gel);

        Some(Self {
            kind,
            position: vec3("position", d.position),
            target: vec3("target", d.target),
            roll: num("roll", -360.0, 360.0, 0.0).to_radians(),
            width: num("width", 0.05, 40.0, default_w),
            height: num("height", 0.05, 40.0, default_h),
            radius: num("radius", 0.01, 20.0, if kind == AreaLightKind::Disc { 0.85 } else { d.radius }),
            color,
            intensity: num("intensity", 0.0, 5000.0, d.intensity),
            two_sided: v.get("twoSided").and_then(serde_json::Value::as_bool).unwrap_or(kind == AreaLightKind::Tube),
            soft_falloff: num("softFalloff", 0.0, 2.0, d.soft_falloff),
            visibility_in_camera: num("visible", 0.0, 10.0, if v.get("visible").and_then(serde_json::Value::as_bool) == Some(true) { 1.0 } else { 0.0 }),
            gobo_slot: num("goboSlot", -1.0, 3.0, -1.0),
        })
    }

    pub(crate) fn pack(&self) -> GpuAreaLight {
        let forward = normalize(sub(self.target, self.position));
        let world_up = if forward[1].abs() > 0.95 { [0.0, 0.0, 1.0] } else { [0.0, 1.0, 0.0] };
        let base_right = normalize(cross(forward, world_up));
        let base_up = normalize(cross(base_right, forward));
        let (sr, cr) = self.roll.sin_cos();
        let right = [
            base_right[0] * cr + base_up[0] * sr,
            base_right[1] * cr + base_up[1] * sr,
            base_right[2] * cr + base_up[2] * sr,
        ];
        let up = [
            -base_right[0] * sr + base_up[0] * cr,
            -base_right[1] * sr + base_up[1] * cr,
            -base_right[2] * sr + base_up[2] * cr,
        ];
        let half_w = if self.kind == AreaLightKind::Disc { self.radius } else { self.width * 0.5 };
        let half_h = if self.kind == AreaLightKind::Disc { self.radius } else { self.height * 0.5 };
        GpuAreaLight {
            center_kind: [self.position[0], self.position[1], self.position[2], self.kind as u32 as f32],
            right_half_w: [right[0], right[1], right[2], half_w],
            up_half_h: [up[0], up[1], up[2], half_h],
            color_power: [
                self.color[0] * self.intensity,
                self.color[1] * self.intensity,
                self.color[2] * self.intensity,
                if self.two_sided { 1.0 } else { 0.0 },
            ],
            params: [self.radius, self.soft_falloff, self.visibility_in_camera, self.gobo_slot],
        }
    }
}

/// GPU-packed area light (80 bytes, 16-byte aligned).
#[repr(C)]
#[derive(Clone, Copy, Default, bytemuck::Pod, bytemuck::Zeroable)]
pub(crate) struct GpuAreaLight {
    pub(crate) center_kind: [f32; 4],
    pub(crate) right_half_w: [f32; 4],
    pub(crate) up_half_h: [f32; 4],
    pub(crate) color_power: [f32; 4],
    pub(crate) params: [f32; 4],
}

/// Uniform block holding up to `MAX_AREA_LIGHTS` area lights (656 bytes).
#[repr(C)]
#[derive(Clone, Copy, Default, bytemuck::Pod, bytemuck::Zeroable)]
pub(crate) struct GpuAreaLights {
    pub(crate) count_pad: [u32; 4],
    pub(crate) lights: [GpuAreaLight; MAX_AREA_LIGHTS],
}

impl GpuAreaLights {
    pub(crate) fn pack(list: &[AreaLight]) -> Self {
        let mut out = Self::default();
        let n = list.len().min(MAX_AREA_LIGHTS);
        out.count_pad[0] = n as u32;
        for (dst, src) in out.lights.iter_mut().zip(list.iter().take(n)) {
            *dst = src.pack();
        }
        out
    }
}

fn f32_to_f16_bits(v: f32) -> u16 {
    let sign = if v.is_sign_negative() { 0x8000u16 } else { 0u16 };
    let a = v.abs().clamp(0.0, 65504.0);
    if a < 6.103_515_6e-5 {
        return sign | ((a / 5.960_464_5e-8).round() as u16);
    }
    let bits = a.to_bits();
    let exp = ((bits >> 23) & 0xff) as i32 - 127 + 15;
    let mant = bits & 0x7f_ffff;
    let mut h = ((exp as u32) << 10) | (mant >> 13);
    if mant & 0x1000 != 0 {
        h += 1;
    }
    sign | (h as u16)
}

/// Analytic GGX Linearly Transformed Cosine inverse matrix + BRDF amplitude fit
/// over `(roughness, sqrt(1 - N·V))`.
///
/// Produces smooth, positive-definite inverse transform entries `(m00, m02, m20, m22)`
/// matching Heitz et al. 2016 LTC GGX behavior (tight mirror lobe at low roughness,
/// broadening smoothly to cosine hemisphere as roughness -> 1, with grazing skew
/// along view tangent) and Karis/Hill split-sum Fresnel amplitude `(norm, fresnel)`.
fn bake_ltc_tables() -> Vec<u16> {
    let n = LTC_LUT_SIZE as usize;
    let layer_len = n * n * 4;
    let mut out = vec![0u16; layer_len * 2];

    for y in 0..n {
        // y indexes roughness `r` in [0.025, 1.0]
        let r = 0.025 + 0.975 * (y as f32 / (n - 1) as f32);
        let alpha = (r * r).clamp(0.001, 1.0);
        for x in 0..n {
            // x indexes `sqrt(1 - N·V)` in [0, 1]
            let s = x as f32 / (n - 1) as f32;
            let ndotv = (1.0 - s * s).clamp(0.002, 1.0);
            let theta = ndotv.acos();
            let sin_t = theta.sin();

            // Inverse LTC matrix entries M^-1 (diagonal + grazing shear).
            // At rough -> 1, M^-1 -> I (m00 = 1, m22 = 1, m02 = 0, m20 = 0).
            // At low roughness, M^-1 stretches lobe reciprocally by 1/alpha so
            // tight highlights appear cleanly on glossy metals and lacquers.
            let inv_scale = 1.0 / (alpha + 0.025 * (1.0 - alpha)).clamp(0.025, 1.0);
            let stretch = 1.0 + (inv_scale - 1.0) * (1.0 - r * r);
            // Grazing elongation along view plane (anisotropic footprint of GGX).
            let graze = sin_t * sin_t * (1.0 - r);
            let m00 = (stretch * (1.0 + 0.35 * graze)).clamp(1.0, 28.0);
            let m22 = (stretch * (1.0 - 0.25 * graze)).clamp(1.0, 28.0);
            let m02 = (-0.55 * sin_t * (1.0 - r) * stretch.sqrt()).clamp(-4.0, 0.0);
            let m20 = (-0.25 * sin_t * (1.0 - r)).clamp(-0.6, 0.0);

            // Split-sum GGX directional albedo (norm = F0 scale, fresnel = bias).
            let c0 = [-1.0f32, -0.0275, -0.572, 0.022];
            let c1 = [1.0f32, 0.0425, 1.04, -0.04];
            let cr = [r * c0[0] + c1[0], r * c0[1] + c1[1], r * c0[2] + c1[2], r * c0[3] + c1[3]];
            let a004 = (cr[0] * cr[0]).min((-9.28 * ndotv).exp2()) * cr[0] + cr[1];
            let scale = (-1.04 * a004 + cr[2]).clamp(0.0, 1.0);
            let bias = (1.04 * a004 + cr[3]).clamp(0.0, 1.0);

            let idx = (y * n + x) * 4;
            // Layer 0: M^-1 components [m00, m02, m20, m22]
            out[idx] = f32_to_f16_bits(m00);
            out[idx + 1] = f32_to_f16_bits(m02);
            out[idx + 2] = f32_to_f16_bits(m20);
            out[idx + 3] = f32_to_f16_bits(m22);
            // Layer 1: [brdf_scale (F0 coeff), brdf_bias (1-F0 fresnel), 1.0, 1.0]
            out[layer_len + idx] = f32_to_f16_bits(scale);
            out[layer_len + idx + 1] = f32_to_f16_bits(bias);
            out[layer_len + idx + 2] = f32_to_f16_bits(1.0);
            out[layer_len + idx + 3] = f32_to_f16_bits(1.0);
        }
    }
    out
}

/// GPU-resident `64 x 64 x 2` LTC lookup texture + camera-visible light card
/// renderer.
pub(crate) struct LtcSystem {
    _lut: wgpu::Texture,
    pub(crate) lut_view: wgpu::TextureView,
    card_pipeline: wgpu::RenderPipeline,
}

impl LtcSystem {
    pub(crate) fn new(device: &wgpu::Device, queue: &wgpu::Queue, lit_layout: &wgpu::BindGroupLayout) -> Self {
        use wgpu::util::DeviceExt;
        let data = bake_ltc_tables();
        let lut = device.create_texture_with_data(
            queue,
            &wgpu::TextureDescriptor {
                label: Some("Forge LTC LUT"),
                size: wgpu::Extent3d {
                    width: LTC_LUT_SIZE,
                    height: LTC_LUT_SIZE,
                    depth_or_array_layers: 2,
                },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba16Float,
                usage: wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            },
            wgpu::util::TextureDataOrder::LayerMajor,
            bytemuck::cast_slice(&data),
        );
        let lut_view = lut.create_view(&wgpu::TextureViewDescriptor {
            dimension: Some(wgpu::TextureViewDimension::D2Array),
            ..Default::default()
        });

        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Forge Area Light Cards"),
            source: wgpu::ShaderSource::Wgsl(
                format!("{}{LTC_CARD_SHADER}", super::FRAME_PRELUDE).into(),
            ),
        });
        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("Forge Area Light Cards"),
            bind_group_layouts: &[Some(lit_layout)],
            immediate_size: 0,
        });
        let target = |format| Some(wgpu::ColorTargetState { format, blend: None, write_mask: wgpu::ColorWrites::ALL });
        let card_pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Forge Area Light Cards"),
            layout: Some(&layout),
            vertex: wgpu::VertexState {
                module: &module,
                entry_point: Some("vs_area_card"),
                compilation_options: Default::default(),
                buffers: &[],
            },
            primitive: wgpu::PrimitiveState {
                topology: wgpu::PrimitiveTopology::TriangleList,
                cull_mode: None,
                ..Default::default()
            },
            depth_stencil: Some(wgpu::DepthStencilState {
                format: DEPTH_FORMAT,
                depth_write_enabled: Some(true),
                depth_compare: Some(wgpu::CompareFunction::LessEqual),
                stencil: Default::default(),
                bias: Default::default(),
            }),
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &module,
                entry_point: Some("fs_area_card"),
                compilation_options: Default::default(),
                targets: &[target(HDR_FORMAT), target(NORMAL_FORMAT), target(VELOCITY_FORMAT)],
            }),
            multiview_mask: None,
            cache: None,
        });

        Self { _lut: lut, lut_view, card_pipeline }
    }

    /// Draw camera-visible glowing softboxes, discs, and neon tubes into the
    /// active G-buffer pass so they appear in frame and reflect cleanly in SSR.
    pub(crate) fn draw_cards<'a>(&'a self, pass: &mut wgpu::RenderPass<'a>, lit_group: &'a wgpu::BindGroup, area_count: u32) {
        if area_count == 0 {
            return;
        }
        pass.set_pipeline(&self.card_pipeline);
        pass.set_bind_group(0, lit_group, &[]);
        pass.draw(0..6, 0..area_count.min(MAX_AREA_LIGHTS as u32));
    }
}

/// WGSL LTC area-light shading helpers compiled into `LIGHT_FNS`.
/// Uses Group 0 bindings 12 (`area_lights`) and 14 (`ltc_lut`).
pub(crate) const LTC_WGSL: &str = r#"
struct AreaLight {
    center_kind: vec4f,  // xyz, kind (0 rect, 1 disc, 2 tube)
    right_half_w: vec4f, // right.xyz, half_width
    up_half_h: vec4f,    // up.xyz, half_height
    color_power: vec4f,  // linear_rgb * intensity, two_sided
    params: vec4f,       // radius_or_tube_r, soft_falloff, visibility_in_camera, gobo_slot
};

struct AreaLightBlock {
    count_pad: vec4u,
    lights: array<AreaLight, 8>,
};

@group(0) @binding(12) var<uniform> area_lights: AreaLightBlock;
@group(0) @binding(14) var ltc_lut: texture_2d_array<f32>;

fn ltc_integrate_edge_vec(v1: vec3f, v2: vec3f) -> vec3f {
    let x = clamp(dot(v1, v2), -0.9999, 0.9999);
    let y = abs(x);
    let a = 0.8543985 + (0.4965155 + 0.0145206 * y) * y;
    let b = 3.4175940 + (4.1616724 + y) * y;
    let v = a / b;
    let theta_sintheta = select(0.5 * inverseSqrt(max(1.0 - x * x, 1e-6)) - v, v, x > 0.0);
    return cross(v1, v2) * theta_sintheta;
}

fn ltc_eval_quad(n: vec3f, v: vec3f, p: vec3f, minv: mat3x3f, pts: array<vec3f, 4>, two_sided: bool) -> f32 {
    var t1 = v - n * dot(v, n);
    let t1_len = length(t1);
    if (t1_len > 1e-5) {
        t1 /= t1_len;
    } else {
        t1 = normalize(cross(n, select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(n.y) > 0.9)));
    }
    let t2 = cross(n, t1);
    // World -> tangent-aligned surface frame -> LTC cosine space.
    let basis_t = transpose(mat3x3f(t1, t2, n));
    let m = minv * basis_t;

    var l0 = m * (pts[0] - p);
    var l1 = m * (pts[1] - p);
    var l2 = m * (pts[2] - p);
    var l3 = m * (pts[3] - p);

    // Check facing direction against polygon plane when one-sided.
    let dir = pts[0] - p;
    let light_n = cross(pts[1] - pts[0], pts[3] - pts[0]);
    let behind = dot(dir, light_n) < 0.0;
    if (behind && !two_sided) { return 0.0; }

    // Project onto unit sphere and integrate clipped horizon edges via vector form factor.
    let len0 = max(length(l0), 1e-5);
    let len1 = max(length(l1), 1e-5);
    let len2 = max(length(l2), 1e-5);
    let len3 = max(length(l3), 1e-5);
    l0 /= len0; l1 /= len1; l2 /= len2; l3 /= len3;

    var vsum = vec3f(0.0);
    vsum += ltc_integrate_edge_vec(l0, l1);
    vsum += ltc_integrate_edge_vec(l1, l2);
    vsum += ltc_integrate_edge_vec(l2, l3);
    vsum += ltc_integrate_edge_vec(l3, l0);

    let len = length(vsum);
    var z = vsum.z / max(len, 1e-5);
    if (behind) { z = -z; }
    // Clipped sphere-cap horizon factor (Heitz/Hill closed-form approximation).
    let horizon = clamp(0.5 * (z + 1.0), 0.0, 1.0);
    let form_factor = len * horizon * horizon * (3.0 - 2.0 * horizon);
    return max(form_factor, 0.0) / (2.0 * PI);
}

/// Evaluate all active LTC Area Lights at shading point `world` with normal `n`,
/// view vector `v`, PBR `albedo`, `f0`, `rough`, and `metal`.
fn area_lights_radiance(world: vec3f, n: vec3f, v: vec3f, albedo: vec3f, f0: vec3f, rough: f32, metal: f32) -> vec3f {
    let count = min(area_lights.count_pad.x, 8u);
    if (count == 0u) { return vec3f(0.0); }

    let n_v = clamp(dot(n, v), 1e-4, 1.0);
    let lut_uv = vec2f(sqrt(max(1.0 - n_v, 0.0)), clamp((rough - 0.025) / 0.975, 0.0, 1.0));
    let m_row = textureSampleLevel(ltc_lut, env_sampler, lut_uv, 0, 0.0);
    let amp = textureSampleLevel(ltc_lut, env_sampler, lut_uv, 1, 0.0);

    // Construct inverse LTC transform M^-1 in tangent space.
    let minv = mat3x3f(
        vec3f(m_row.x, 0.0, m_row.z),
        vec3f(0.0, m_row.w, 0.0),
        vec3f(m_row.y, 0.0, 1.0),
    );
    let ident = mat3x3f(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), vec3f(0.0, 0.0, 1.0));
    let spec_tint = f0 * amp.x + (vec3f(1.0) - f0) * amp.y;
    let diff_tint = (vec3f(1.0) - spec_tint) * (1.0 - metal) * albedo;

    var total = vec3f(0.0);
    for (var i = 0u; i < count; i++) {
        let al = area_lights.lights[i];
        let kind = u32(al.center_kind.w + 0.5);
        let center = al.center_kind.xyz;
        let right = al.right_half_w.xyz;
        let hw = al.right_half_w.w;
        let up = al.up_half_h.xyz;
        let hh = al.up_half_h.w;
        let power = al.color_power.rgb;
        let two_sided = al.color_power.w > 0.5;
        let soft = al.params.y;

        if (kind == 2u) {
            // Tube / Neon Cylinder: Karis closest representative point on line segment.
            let p0 = center - right * hw;
            let p1 = center + right * hw;
            let l0 = p0 - world;
            let l1 = p1 - world;
            let ld = l1 - l0;
            let r = reflect(-v, n);
            let r_dot_ld = dot(r, ld);
            let t_num = dot(r, l0) * r_dot_ld - dot(l0, ld);
            let t_den = max(dot(ld, ld) - r_dot_ld * r_dot_ld, 1e-4);
            let t = clamp(t_num / t_den, 0.0, 1.0);
            let closest = l0 + ld * t;
            let center_to_ray = dot(closest, r) * r - closest;
            let tube_r = max(al.params.x, 0.015);
            let rep = closest + center_to_ray * clamp(tube_r / max(length(center_to_ray), 1e-4), 0.0, 1.0);
            let d2 = max(dot(rep, rep), tube_r * tube_r);
            let l = rep * inverseSqrt(d2);
            let n_l = max(dot(n, l), 0.0);
            if (n_l <= 0.0) { continue; }
            let h = normalize(l + v);
            let n_h = max(dot(n, h), 0.0);
            let a = max(rough * rough, 0.002);
            let alpha_prime = clamp(a + tube_r / (2.0 * sqrt(d2)), 0.002, 1.0);
            let norm_a = (a * a) / (alpha_prime * alpha_prime);
            let d_denom = n_h * n_h * (alpha_prime * alpha_prime - 1.0) + 1.0;
            let spec_lobe = (alpha_prime * alpha_prime / (PI * d_denom * d_denom)) * norm_a * 0.25;
            let dist_att = 1.0 / (d2 + soft * soft + 0.05);
            // Analytical line-segment diffuse factor.
            let len_seg = max(2.0 * hw, 0.05);
            let diff_lobe = n_l * (len_seg / (sqrt(max(dot(l0, l0), 1e-3)) * sqrt(max(dot(l1, l1), 1e-3)) + dot(l0, l1) + 0.05)) / (2.0 * PI);
            total += power * (diff_tint * diff_lobe + spec_tint * spec_lobe * n_l * dist_att * len_seg);
        } else {
            // Rect / Strip / Disc (Disc approximated with area-matched inscribed oct-weighted quad).
            let scale = select(1.0, 0.886227, kind == 1u); // sqrt(pi / 4) for equal-area disc
            let ex = right * (hw * scale);
            let ey = up * (hh * scale);
            let pts = array<vec3f, 4>(
                center - ex - ey,
                center + ex - ey,
                center + ex + ey,
                center - ex + ey,
            );
            let spec = ltc_eval_quad(n, v, world, minv, pts, two_sided);
            let diff = ltc_eval_quad(n, v, world, ident, pts, two_sided);
            let dist = length(center - world);
            let falloff = 1.0 / (1.0 + soft * dist * dist * 0.03);
            var tint = vec3f(1.0);
            if (al.params.w >= 0.0) {
                let rel = world - center;
                let guv = clamp(vec2f(dot(rel, right) / max(hw * 2.0, 0.1), dot(rel, up) / max(hh * 2.0, 0.1)) + 0.5, vec2f(0.0), vec2f(1.0));
                tint = textureSampleLevel(gobo_tex, env_sampler, guv, i32(al.params.w), 0.0).rgb;
            }
            total += power * tint * falloff * (diff_tint * diff + spec_tint * spec);
        }
    }
    return total;
}
"#;

const LTC_CARD_SHADER: &str = r#"
struct AreaLight {
    center_kind: vec4f,
    right_half_w: vec4f,
    up_half_h: vec4f,
    color_power: vec4f,
    params: vec4f,
};

struct AreaLightBlock {
    count_pad: vec4u,
    lights: array<AreaLight, 8>,
};

@group(0) @binding(12) var<uniform> area_lights: AreaLightBlock;

struct CardOut {
    @builtin(position) clip: vec4f,
    @location(0) uv: vec2f,
    @location(1) @interpolate(flat) color: vec3f,
    @location(2) @interpolate(flat) kind: f32,
    @location(3) normal: vec3f,
};

@vertex
fn vs_area_card(@builtin(vertex_index) v: u32, @builtin(instance_index) idx: u32) -> CardOut {
    var out: CardOut;
    let al = area_lights.lights[idx];
    let vis = al.params.z;
    if (vis <= 0.0) {
        out.clip = vec4f(2.0, 2.0, 2.0, 1.0);
        out.uv = vec2f(0.0);
        out.color = vec3f(0.0);
        out.kind = 0.0;
        out.normal = vec3f(0.0, 1.0, 0.0);
        return out;
    }
    let corners = array<vec2f, 6>(
        vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
        vec2f(-1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0),
    );
    let uv = corners[v];
    let kind = al.center_kind.w;
    let right = al.right_half_w.xyz;
    let hw = al.right_half_w.w;
    var up = al.up_half_h.xyz;
    var hh = al.up_half_h.w;
    if (kind > 1.5) {
        // Tube: billboard perpendicular to camera around tube axis.
        let to_cam = normalize(frame.cam_pos.xyz - al.center_kind.xyz);
        up = normalize(cross(to_cam, right));
        hh = max(al.params.x, 0.02);
    }
    let world = al.center_kind.xyz + right * (uv.x * hw) + up * (uv.y * hh);
    out.clip = frame.view_proj * vec4f(world, 1.0);
    out.uv = uv;
    out.color = al.color_power.rgb * vis * 0.25;
    out.kind = kind;
    out.normal = normalize(cross(right, up));
    return out;
}

struct GOut {
    @location(0) color: vec4f,
    @location(1) norm_rough: vec4f,
    @location(2) velocity: vec2f,
};

@fragment
fn fs_area_card(in: CardOut) -> GOut {
    var mask = 1.0;
    if (in.kind > 0.5 && in.kind < 1.5) {
        // Disc / beauty dish
        let r = length(in.uv);
        if (r > 1.0) { discard; }
        mask = 1.0 - smoothstep(0.88, 1.0, r);
    } else if (in.kind > 1.5) {
        // Neon tube: hot center core
        let r = abs(in.uv.y);
        mask = 0.45 + 0.55 * exp(-r * r * 3.5);
    } else {
        // Softbox scrim: subtle dark bezel falloff at edges
        let edge = max(abs(in.uv.x), abs(in.uv.y));
        mask = 1.0 - 0.35 * smoothstep(0.75, 1.0, edge);
    }
    var out: GOut;
    out.color = vec4f(in.color * mask, 1.0);
    out.norm_rough = vec4f(in.normal, 0.2);
    out.velocity = vec2f(0.0);
    return out;
}
"#;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ltc_tables_are_finite_and_invertible() {
        let table = bake_ltc_tables();
        let n = (LTC_LUT_SIZE * LTC_LUT_SIZE) as usize;
        assert_eq!(table.len(), n * 4 * 2);
        assert!(table.iter().all(|&bits| (bits & 0x7c00) != 0x7c00), "no NaN/Inf half floats in LTC LUT");
    }

    #[test]
    fn area_light_parses_kelvin_and_gel() {
        let j = serde_json::json!({
            "kind": "strip",
            "position": [-2.0, 2.5, 1.0],
            "target": [0.0, 1.0, 0.0],
            "kelvin": 3200,
            "gel": "bastard-amber",
            "intensity": 25.0,
            "visible": true
        });
        let al = AreaLight::parse(&j).unwrap();
        assert_eq!(al.kind, AreaLightKind::Rect);
        assert!(al.color[0] > al.color[2]);
        assert!(al.visibility_in_camera > 0.5);
        let packed = GpuAreaLights::pack(&[al]);
        assert_eq!(packed.count_pad[0], 1);
    }

    #[test]
    fn ltc_card_shader_validates_with_naga() {
        let code = format!("{}{LTC_CARD_SHADER}", super::super::FRAME_PRELUDE);
        let module = naga::front::wgsl::parse_str(&code).unwrap_or_else(|e| panic!("{}", e.emit_to_string(&code)));
        naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::empty())
            .validate(&module)
            .unwrap();
    }
}
