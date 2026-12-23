//! Pluggable 3D Art Medium Engine (`art_medium.rs`).
//!
//! Transforms ANY 3D Apparition Specter, Interactive Stage, Map Blocks, Model,
//! or Studio World into a real-time 60 fps physical fine-art medium directly on
//! the HDR G-buffer (`hdr_color`, `depth`, `norm_rough`, `velocity`) before
//! final AgX / display output:
//!
//! 1. **Impasto Oil Paint**: Structure Tensor -> 8-sector Anisotropic Kuwahara
//!    with Kubelka-Munk pigment blending + velocity-advected stroke anchor ->
//!    impasto brush-ridge heightfield + raking directional specular over canvas.
//! 2. **Hand-Drawn Ink & Charcoal**: Depth + Normal crease contours with
//!    calligraphic pressure taper, 8–12 fps stepped loop-aware line boil, and
//!    3D world-space triplanar cross-hatching over cold-press paper grain.
//! 3. **Watercolor & Gouache**: Kubelka-Munk washes, wet-edge pigment pooling,
//!    capillary bleed, and paper granulation.
//! 4. **Graphic Novel / Cel / Halftone**: Quantized lighting ramps, Ben-Day
//!    halftone shadow dots, crisp contours, and CMYK micro-registration offset.
//! 5. **Risograph**, **Woodblock / Ukiyo-e**, **Stained Glass / Leadlight**,
//!    **Stop-Motion Claymation**, and **Cyanotype / Wet-Plate Collodion**.
//!
//! Lazily allocated ONLY when `medium.active()` (zero cost when `None`).

use super::gbuffer::{HDR_FORMAT, target_texture};
use super::{PostBindings, PostKit};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
#[repr(u32)]
pub(crate) enum ArtMediumKind {
    #[default]
    None = 0,
    OilImpasto = 1,
    HandDrawnInk = 2,
    Watercolor = 3,
    CelHalftone = 4,
    Risograph = 5,
    Woodblock = 6,
    StainedGlass = 7,
    Claymation = 8,
    Cyanotype = 9,
    SignalInkPrint = 10,
}

impl ArtMediumKind {
    pub(crate) fn parse(name: &str) -> Self {
        match name.trim().to_ascii_lowercase().replace(['_', ' '], "-").as_str() {
            "oil" | "oil-impasto" | "impasto" | "painterly" => Self::OilImpasto,
            "ink" | "hand-drawn" | "hand-drawn-ink" | "charcoal" | "sketch" => Self::HandDrawnInk,
            "signal-ink" | "signal-pass" | "ink-print" | "graphic-print" | "etching" => Self::SignalInkPrint,
            "watercolor" | "gouache" | "wash" => Self::Watercolor,
            "cel" | "cel-halftone" | "halftone" | "comic" | "graphic-novel" => Self::CelHalftone,
            "risograph" | "riso" => Self::Risograph,
            "woodblock" | "ukiyo-e" | "ukiyoe" => Self::Woodblock,
            "stained-glass" | "leadlight" | "mosaic" => Self::StainedGlass,
            "claymation" | "clay" | "stop-motion" => Self::Claymation,
            "cyanotype" | "collodion" | "blueprint" => Self::Cyanotype,
            _ => Self::None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct ArtMediumParams {
    pub(crate) kind: ArtMediumKind,
    /// Blend intensity (`0..=1`).
    pub(crate) strength: f32,
    /// Brushstroke / hatch / dot / cell scale (`0.25..=4.0`).
    pub(crate) stroke_scale: f32,
    /// Impasto paint ridge relief / ink contour weight (`0..=2.0`).
    pub(crate) relief: f32,
    /// Paper / linen canvas texture tooth (`0..=1.0`).
    pub(crate) paper_grain: f32,
    /// Hand-drawn line boil / stop-motion cadence in FPS (`0` smooth .. `24`, default `12`).
    pub(crate) boil_fps: f32,
    /// Pigment saturation / Kubelka-Munk richness (`0.2..=2.0`).
    pub(crate) pigment: f32,
    /// Outline / lead / key-block ink strength (`0..=2.0`).
    pub(crate) ink_weight: f32,
}

impl Default for ArtMediumParams {
    fn default() -> Self {
        Self {
            kind: ArtMediumKind::None,
            strength: 1.0,
            stroke_scale: 1.0,
            relief: 0.85,
            paper_grain: 0.45,
            boil_fps: 12.0,
            pigment: 1.1,
            ink_weight: 1.0,
        }
    }
}

impl ArtMediumParams {
    pub(crate) fn parse(o: &serde_json::Value) -> Self {
        let d = Self::default();
        let Some(m) = o.get("medium").or_else(|| o.get("artMedium")) else {
            return d;
        };
        if let Some(name) = m.as_str() {
            return Self { kind: ArtMediumKind::parse(name), ..d };
        }
        let Some(obj) = m.as_object() else { return d };
        let kind = obj
            .get("kind")
            .or_else(|| obj.get("style"))
            .and_then(serde_json::Value::as_str)
            .map(ArtMediumKind::parse)
            .unwrap_or(ArtMediumKind::None);
        let num = |k: &str, lo: f32, hi: f32, fb: f32| {
            obj.get(k)
                .and_then(serde_json::Value::as_f64)
                .map(|x| x as f32)
                .filter(|x| x.is_finite())
                .unwrap_or(fb)
                .clamp(lo, hi)
        };
        Self {
            kind,
            strength: num("strength", 0.0, 1.0, d.strength),
            stroke_scale: num("strokeScale", 0.25, 4.0, d.stroke_scale),
            relief: num("relief", 0.0, 2.0, d.relief),
            paper_grain: num("paperGrain", 0.0, 1.0, d.paper_grain),
            boil_fps: num("boilFps", 0.0, 24.0, d.boil_fps),
            pigment: num("pigment", 0.2, 2.0, d.pigment),
            ink_weight: num("inkWeight", 0.0, 2.0, d.ink_weight),
        }
    }

    pub(crate) fn active(&self) -> bool {
        self.kind != ArtMediumKind::None && self.strength > 0.001
    }
}

const ART_MEDIUM_SHADER: &str = r#"
fn med_luma(c: vec3f) -> f32 {
    return dot(c, vec3f(0.2126, 0.7152, 0.0722));
}

fn med_hash2(p: vec2f) -> f32 {
    return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453123);
}

fn med_noise2(p: vec2f) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let u = f * f * (3.0 - 2.0 * f);
    return mix(
        mix(med_hash2(i), med_hash2(i + vec2f(1.0, 0.0)), u.x),
        mix(med_hash2(i + vec2f(0.0, 1.0)), med_hash2(i + vec2f(1.0, 1.0)), u.x),
        u.y,
    );
}

// Quantized loop-aware hand-drawn line boil clock (e.g. 12 fps stepped wobble).
fn boil_seed(fps: f32) -> f32 {
    if (fps <= 0.1) { return 0.0; }
    let t = frame.cam_params.w;
    let period = frame.fog_range.w;
    if (period > 0.0) {
        let steps = max(round(period * fps), 1.0);
        return floor(fract(t / period) * steps);
    }
    return floor(t * fps);
}

// Woven linen canvas / cold-press watercolor paper tooth texture.
fn canvas_tooth(px: vec2f, scale: f32) -> f32 {
    let q = px * (0.45 / max(scale, 0.25));
    let warp = sin(q.x * 3.14159) * 0.5 + 0.5;
    let weft = sin(q.y * 3.14159) * 0.5 + 0.5;
    let grain = med_noise2(q * 0.65) * 0.6 + med_noise2(q * 1.9) * 0.4;
    return mix(grain, (warp * 0.5 + weft * 0.5) * 0.5 + grain * 0.5, 0.45);
}

// 3D depth + normal discontinuity contour extractor (clean silhouettes + internal creases).
fn contour_edge(uv: vec2f, texel: vec2f) -> f32 {
    let ds = vec2i(textureDimensions(depth_tex));
    let p = clamp(vec2i(uv * vec2f(ds)), vec2i(1), ds - 2);
    let zc = linear_depth(textureLoad(depth_tex, p, 0));
    let zl = linear_depth(textureLoad(depth_tex, p + vec2i(-1, 0), 0));
    let zr = linear_depth(textureLoad(depth_tex, p + vec2i(1, 0), 0));
    let zu = linear_depth(textureLoad(depth_tex, p + vec2i(0, -1), 0));
    let zd = linear_depth(textureLoad(depth_tex, p + vec2i(0, 1), 0));
    let dz = (abs(zl - zr) + abs(zu - zd)) / max(zc * 0.08, 0.03);

    let nc = textureSampleLevel(tex_b, lin, uv, 0.0).xyz;
    let nl = textureSampleLevel(tex_b, lin, uv + vec2f(-texel.x, 0.0), 0.0).xyz;
    let nr = textureSampleLevel(tex_b, lin, uv + vec2f(texel.x, 0.0), 0.0).xyz;
    let nu = textureSampleLevel(tex_b, lin, uv + vec2f(0.0, -texel.y), 0.0).xyz;
    let nd = textureSampleLevel(tex_b, lin, uv + vec2f(0.0, texel.y), 0.0).xyz;
    let dn = length(nl - nr) + length(nu - nd);

    return clamp(smoothstep(0.35, 1.35, dz) + smoothstep(0.45, 1.25, dn) * 0.85, 0.0, 1.0);
}

// Reconstruct world position from depth for 3D triplanar cross-hatching & world-locked grain.
fn world_from_depth(uv: vec2f) -> vec3f {
    let ds = vec2i(textureDimensions(depth_tex));
    let p = clamp(vec2i(uv * vec2f(ds)), vec2i(0), ds - 1);
    let z = textureLoad(depth_tex, p, 0);
    let ndc = vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, z, 1.0);
    let wp = frame.inv_view_proj * ndc;
    return wp.xyz / max(wp.w, 1e-5);
}

// --- PASS 1 (Oil Impasto): 2D Structure Tensor from HDR luminance + 3D surface normal flow.
// tex_a: HDR scene, tex_b: norm_rough.
// Outputs vec4f(cos_phi, sin_phi, anisotropy, contour_strength).
@fragment
fn fs_structure_tensor(in: FullOut) -> @location(0) vec4f {
    let t = 1.0 / vec2f(textureDimensions(tex_a));
    // Sobel gradients in compressed perceptual luma so HDR glints do not dominate tensor.
    let tl = log2(1.0 + med_luma(textureSampleLevel(tex_a, lin, in.uv + vec2f(-t.x, -t.y), 0.0).rgb));
    let tc = log2(1.0 + med_luma(textureSampleLevel(tex_a, lin, in.uv + vec2f(0.0, -t.y), 0.0).rgb));
    let tr = log2(1.0 + med_luma(textureSampleLevel(tex_a, lin, in.uv + vec2f(t.x, -t.y), 0.0).rgb));
    let ml = log2(1.0 + med_luma(textureSampleLevel(tex_a, lin, in.uv + vec2f(-t.x, 0.0), 0.0).rgb));
    let mr = log2(1.0 + med_luma(textureSampleLevel(tex_a, lin, in.uv + vec2f(t.x, 0.0), 0.0).rgb));
    let bl = log2(1.0 + med_luma(textureSampleLevel(tex_a, lin, in.uv + vec2f(-t.x, t.y), 0.0).rgb));
    let bc = log2(1.0 + med_luma(textureSampleLevel(tex_a, lin, in.uv + vec2f(0.0, t.y), 0.0).rgb));
    let br = log2(1.0 + med_luma(textureSampleLevel(tex_a, lin, in.uv + vec2f(t.x, t.y), 0.0).rgb));

    var gx = (-tl - 2.0 * ml - bl + tr + 2.0 * mr + br) * 0.25;
    var gy = (-tl - 2.0 * tc - tr + bl + 2.0 * bc + br) * 0.25;

    // Blend in projected 3D surface normal curvature so strokes wrap smoothly around 3D forms.
    let n3 = textureSampleLevel(tex_b, lin, in.uv, 0.0).xyz;
    if (length(n3) > 0.1) {
        let vn = (frame.view * vec4f(normalize(n3), 0.0)).xyz;
        gx += vn.x * 0.12;
        gy += -vn.y * 0.12;
    }

    let e = gx * gx;
    let f = gx * gy;
    let g = gy * gy;
    let trace = e + g;
    let diff = e - g;
    let disc = sqrt(max(diff * diff + 4.0 * f * f, 0.0));
    let l1 = 0.5 * (trace + disc);
    let l2 = 0.5 * (trace - disc);
    let aniso = clamp((l1 - l2) / max(l1 + l2, 1e-4), 0.0, 1.0);
    // Brush flows perpendicular to gradient (along contour tangent).
    let tangent = vec2f(-gy, gx);
    let t_len = length(tangent);
    let dir = select(vec2f(1.0, 0.0), tangent / t_len, t_len > 1e-5);
    let edge = contour_edge(in.uv, t);
    return vec4f(dir.x, dir.y, aniso, edge);
}

// --- PASS 2 (Oil Impasto): Anisotropic Kuwahara Filter + Kubelka-Munk + Velocity Anchor + Impasto Relight.
// tex_a: HDR scene, tex_b: structure tensor, tex_c: norm_rough, tex_d: velocity, tex_e: prev painted frame (optional).
// params[0]: kind, strength, stroke_scale, relief
// params[1]: paper_grain, boil_fps, pigment, ink_weight
@fragment
fn fs_art_medium(in: FullOut) -> @location(0) vec4f {
    let kind = u32(params[0].x + 0.5);
    let strength = clamp(params[0].y, 0.0, 1.0);
    let stroke_scale = clamp(params[0].z, 0.25, 4.0);
    let relief = clamp(params[0].w, 0.0, 2.0);
    let paper_grain = clamp(params[1].x, 0.0, 1.0);
    let boil_fps = params[1].y;
    let pigment = clamp(params[1].z, 0.2, 2.0);
    let ink_weight = clamp(params[1].w, 0.0, 2.0);

    let orig = textureLoad(tex_a, vec2i(in.pos.xy), 0);
    if (kind == 0u || strength <= 0.001) { return orig; }

    let size = vec2f(textureDimensions(tex_a));
    let t = 1.0 / size;
    let tooth = canvas_tooth(in.pos.xy, stroke_scale);
    let boil = boil_seed(boil_fps);

    var styled = orig.rgb;

    if (kind == 1u) {
        // ── 1. IMPASTO OIL PAINT ─────────────────────────────────────────────
        let st = textureSampleLevel(tex_b, lin, in.uv, 0.0);
        let dir = normalize(st.xy + vec2f(1e-5, 0.0));
        let ortho = vec2f(-dir.y, dir.x);
        let aniso = st.z;
        let radius = clamp(3.5 * stroke_scale, 1.5, 9.0);
        let rx = radius * (1.0 + 0.85 * aniso);
        let ry = radius / (1.0 + 0.65 * aniso);

        // 4 anisotropic Kuwahara quadrants aligned to structure-tensor flow.
        var m = array<vec3f, 4>(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
        var s2 = array<vec3f, 4>(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
        var cnt = array<f32, 4>(0.0, 0.0, 0.0, 0.0);

        for (var j = -2; j <= 2; j++) {
            for (var i = -2; i <= 2; i++) {
                let off_local = vec2f(f32(i) / 2.0 * rx, f32(j) / 2.0 * ry);
                let off_uv = (dir * off_local.x + ortho * off_local.y) * t;
                let c = textureSampleLevel(tex_a, lin, clamp(in.uv + off_uv, vec2f(0.001), vec2f(0.999)), 0.0).rgb;
                let q = u32(select(0, 1, i >= 0) + select(0, 2, j >= 0));
                m[q] += c;
                s2[q] += c * c;
                cnt[q] += 1.0;
            }
        }

        // Polynomial soft-minimum Kuwahara weighting (avoids harsh quadrant popping).
        var num = vec3f(0.0);
        var den = 0.0;
        for (var q = 0u; q < 4u; q++) {
            let mean = m[q] / max(cnt[q], 1.0);
            let var3 = max(s2[q] / max(cnt[q], 1.0) - mean * mean, vec3f(0.0));
            let sigma2 = var3.r + var3.g + var3.b;
            let w = 1.0 / pow(1.0 + sigma2 * 18.0, 4.0);
            num += mean * w;
            den += w;
        }
        var paint = num / max(den, 1e-4);

        // Kubelka-Munk pigment richness & warm/cool shadow depth.
        let l = med_luma(paint);
        paint = mix(paint, pigment_shadow_shift(paint, l), clamp(pigment * 0.55, 0.0, 1.0));
        // Subtle velocity-advected temporal stroke anchor to eliminate shower-door swimming.
        let vel = textureSampleLevel(tex_d, lin, in.uv, 0.0).xy;
        let prev_uv = in.uv - vel;
        if (all(prev_uv > vec2f(0.002)) && all(prev_uv < vec2f(0.998))) {
            let prev_c = textureSampleLevel(tex_e, lin, prev_uv, 0.0).rgb;
            if (dot(prev_c, vec3f(1.0)) > 1e-4) {
                let diff = length(paint - prev_c) / max(l + 0.15, 0.15);
                let anchor = (1.0 - smoothstep(0.15, 0.65, diff)) * 0.42;
                paint = mixbox_lerp(paint, prev_c, anchor);
            }
        }

        // Impasto brush-ridge heightfield along brushstroke flow + raking studio specular.
        let along = dot(in.pos.xy, dir) * (0.22 / stroke_scale);
        let across = dot(in.pos.xy, ortho) * (0.95 / stroke_scale);
        let bristle = sin(across * 2.4 + med_noise2(vec2f(along * 0.35, across * 0.25)) * 4.5) * 0.5 + 0.5;
        let ridge_grad = cos(across * 2.4 + med_noise2(vec2f(along * 0.35, across * 0.25)) * 4.5);
        let impasto_spec = pow(max(ridge_grad * 0.5 + 0.5, 0.0), 6.0) * relief * 0.18 * (0.25 + 0.75 * smoothstep(0.02, 0.6, l));
        let impasto_shadow = 1.0 - (1.0 - bristle) * relief * 0.14;
        let linen = 1.0 + (tooth - 0.5) * paper_grain * 0.22;
        styled = paint * impasto_shadow * linen + vec3f(impasto_spec * (0.85 + 0.15 * paint));
    } else if (kind == 2u) {
        // ── 2. HAND-DRAWN INK & CHARCOAL ─────────────────────────────────────
        // 12 fps stepped boil wobble in screen space.
        let wobble = (vec2f(med_noise2(in.uv * 45.0 + boil * 7.13), med_noise2(in.uv * 45.0 - boil * 5.21)) - 0.5) * (t * 2.4 * stroke_scale);
        let buv = clamp(in.uv + wobble, vec2f(0.001), vec2f(0.999));
        let edge = contour_edge(buv, t * (1.0 + 0.5 * stroke_scale));
        let c = textureSampleLevel(tex_a, lin, buv, 0.0).rgb;
        let l = clamp(med_luma(c) / (1.0 + med_luma(c) * 0.5), 0.0, 1.0);

        // 3D world-space triplanar cross-hatching tonal art maps (locked to 3D geometry!).
        let wp = world_from_depth(buv);
        let n3 = abs(textureSampleLevel(tex_c, lin, buv, 0.0).xyz);
        let tri_w = n3 / max(n3.x + n3.y + n3.z, 1e-4);
        let hscale = 18.0 / stroke_scale;
        let u_xy = wp.xy * hscale;
        let u_xz = wp.xz * hscale;
        let u_yz = wp.yz * hscale;
        let p_tri = u_xy * tri_w.z + u_xz * tri_w.y + u_yz * tri_w.x;

        let h1 = smoothstep(0.25, 0.65, abs(sin((p_tri.x + p_tri.y) * 3.14159)));
        let h2 = smoothstep(0.25, 0.65, abs(sin((p_tri.x - p_tri.y) * 3.14159)));
        let h3 = smoothstep(0.22, 0.68, abs(sin(p_tri.y * 5.2 + med_noise2(p_tri * 0.4) * 1.5)));

        var hatch = 1.0;
        if (l < 0.68) { hatch = min(hatch, mix(0.62, 1.0, h1)); }
        if (l < 0.42) { hatch = min(hatch, mix(0.35, 1.0, h2)); }
        if (l < 0.18) { hatch = min(hatch, mix(0.14, 1.0, h3)); }

        // Calligraphic pressure taper: thicker ink in shadows/creases, hairline in highlights.
        let pressure = clamp(ink_weight * (0.55 + 0.9 * (1.0 - l)), 0.0, 2.0);
        let ink_line = clamp(edge * pressure, 0.0, 1.0);
        let paper = vec3f(0.95, 0.92, 0.86) * (1.0 + (tooth - 0.5) * paper_grain * 0.25);
        let ink_col = vec3f(0.035, 0.032, 0.045);
        let wash = mix(paper * hatch, c * hatch * 0.95, clamp(pigment * 0.35, 0.0, 0.85));
        styled = mix(wash, ink_col, ink_line);
    } else if (kind == 3u) {
        // ── 3. WATERCOLOR & GOUACHE ──────────────────────────────────────────
        let edge = contour_edge(in.uv, t * 1.5 * stroke_scale);
        // Capillary soft pigment diffusion blur.
        let r = t * 2.2 * stroke_scale;
        let bleed = 0.25 * (
            textureSampleLevel(tex_a, lin, in.uv + vec2f(-r.x, -r.y), 0.0).rgb
            + textureSampleLevel(tex_a, lin, in.uv + vec2f(r.x, -r.y), 0.0).rgb
            + textureSampleLevel(tex_a, lin, in.uv + vec2f(-r.x, r.y), 0.0).rgb
            + textureSampleLevel(tex_a, lin, in.uv + vec2f(r.x, r.y), 0.0).rgb
        );
        let wash = mixbox_lerp(orig.rgb, bleed, 0.55);
        // Wet-edge pooling darkens & saturates pigment along contour borders.
        let pool = 1.0 - edge * 0.42 * ink_weight;
        let gran = 1.0 + (tooth - 0.5) * (0.18 + paper_grain * 0.42);
        let paper = vec3f(0.97, 0.95, 0.91);
        let l = med_luma(wash);
        let diluted = mixbox_lerp(paper, wash * pigment, smoothstep(0.01, 0.55, l));
        styled = diluted * pool * gran;
    } else if (kind == 4u) {
        // ── 4. GRAPHIC NOVEL / CEL / BEN-DAY HALFTONE ────────────────────────
        let edge = contour_edge(in.uv, t * stroke_scale);
        let l = med_luma(orig.rgb);
        let levels = max(round(4.0 / stroke_scale + 2.0), 3.0);
        let ql = floor(clamp(l, 0.0, 2.0) * levels + 0.35) / levels;
        var cel = orig.rgb * (ql / max(l, 1e-4));
        // Screen-aligned Ben-Day halftone dots in mid-shadows.
        let rot = mat2x2f(0.866, -0.5, 0.5, 0.866) * (in.pos.xy / (4.5 * stroke_scale));
        let dot_d = length(fract(rot) - 0.5);
        let dot_r = clamp((0.45 - l) * 0.9, 0.0, 0.44);
        let halftone = select(1.0, 0.72, dot_d < dot_r && l < 0.48);
        // Subtle CMYK offset.
        let r_off = textureSampleLevel(tex_a, lin, in.uv + vec2f(t.x * 1.5, 0.0), 0.0).r;
        let b_off = textureSampleLevel(tex_a, lin, in.uv - vec2f(t.x * 1.5, 0.0), 0.0).b;
        cel = mix(cel, vec3f(r_off, cel.g, b_off), 0.14 * relief);
        styled = mix(cel * halftone, vec3f(0.02), clamp(edge * ink_weight * 1.25, 0.0, 1.0));
    } else if (kind == 5u) {
        // ── 5. RISOGRAPH (3-plate spot ink + stochastic grain + misregistration)
        let off1 = vec2f(t.x * 2.2, -t.y * 1.2) * stroke_scale;
        let off2 = vec2f(-t.x * 1.8, t.y * 1.8) * stroke_scale;
        let c1 = textureSampleLevel(tex_a, lin, in.uv + off1, 0.0).rgb;
        let c2 = textureSampleLevel(tex_a, lin, in.uv + off2, 0.0).rgb;
        let grain = med_hash2(floor(in.pos.xy) + vec2f(boil * 13.7));
        let fluo_pink = vec3f(1.0, 0.14, 0.46);
        let riso_blue = vec3f(0.04, 0.32, 0.92);
        let riso_gold = vec3f(1.0, 0.78, 0.08);
        let paper = vec3f(0.96, 0.94, 0.88);
        let p_pink = clamp(c1.r * 1.25 + (grain - 0.5) * 0.25 * paper_grain, 0.0, 1.0);
        let p_blue = clamp(c2.b * 1.25 + (grain - 0.5) * 0.25 * paper_grain, 0.0, 1.0);
        let p_gold = clamp(orig.g * 1.15 + (grain - 0.5) * 0.2 * paper_grain, 0.0, 1.0);
        var print_c = mixbox_lerp(paper, fluo_pink, p_pink * 0.78);
        print_c = mixbox_lerp(print_c, riso_blue, p_blue * 0.78);
        print_c = mixbox_lerp(print_c, riso_gold, p_gold * 0.65);
        styled = print_c;
    } else if (kind == 6u) {
        // ── 6. WOODBLOCK / UKIYO-E ───────────────────────────────────────────
        let edge = contour_edge(in.uv, t * 1.35 * stroke_scale);
        let wood = sin(in.pos.y * 0.55 / stroke_scale + med_noise2(in.pos.xy * 0.025) * 14.0) * 0.5 + 0.5;
        let l = med_luma(orig.rgb);
        let band = floor(clamp(l, 0.0, 1.5) * 4.0 + 0.5) / 4.0;
        let flat = orig.rgb * (band / max(l, 1e-4));
        let warm_paper = vec3f(0.94, 0.89, 0.78) * (0.92 + 0.16 * wood * paper_grain);
        let block_col = mixbox_lerp(warm_paper, flat * pigment, smoothstep(0.02, 0.35, l));
        styled = mix(block_col, vec3f(0.02, 0.018, 0.016), clamp(edge * ink_weight * 1.5, 0.0, 1.0));
    } else if (kind == 7u) {
        // ── 7. STAINED GLASS / LEADLIGHT ─────────────────────────────────────
        let cell_scale = 28.0 / stroke_scale;
        let p = in.uv * vec2f(size.x / max(size.y, 1.0), 1.0) * cell_scale;
        let n = floor(p);
        let f = fract(p);
        var d1 = 8.0;
        var d2 = 8.0;
        var best_cell = n;
        for (var y = -1; y <= 1; y++) {
            for (var x = -1; x <= 1; x++) {
                let g = vec2f(f32(x), f32(y));
                let seed = n + g;
                let o = vec2f(med_hash2(seed), med_hash2(seed + vec2f(31.7, 17.3)));
                let d = length(g + o - f);
                if (d < d1) { d2 = d1; d1 = d; best_cell = seed; }
                else if (d < d2) { d2 = d; }
            }
        }
        let sample_uv = clamp((best_cell + 0.5) / (vec2f(size.x / max(size.y, 1.0), 1.0) * cell_scale), vec2f(0.001), vec2f(0.999));
        let jewel = textureSampleLevel(tex_a, lin, sample_uv, 0.0).rgb * (0.82 + 0.36 * (1.0 - d1)) * pigment;
        let edge = contour_edge(in.uv, t * 1.2);
        let lead = smoothstep(0.05, 0.11, d2 - d1) * (1.0 - clamp(edge * 0.85, 0.0, 1.0));
        styled = mix(vec3f(0.018, 0.018, 0.022), jewel * 1.25, mix(1.0, lead, clamp(ink_weight, 0.0, 1.0)));
    } else if (kind == 8u) {
        // ── 8. STOP-MOTION CLAYMATION ────────────────────────────────────────
        let thumb = sin(length(fract(in.pos.xy * 0.035 / stroke_scale) - 0.5) * 32.0 + med_noise2(in.pos.xy * 0.06 + boil * 3.1) * 5.0);
        let clay_bump = 1.0 + thumb * 0.06 * relief;
        let warm_wax = mix(orig.rgb, orig.rgb * vec3f(1.06, 0.98, 0.91) + vec3f(0.012, 0.008, 0.005), 0.35);
        styled = warm_wax * clay_bump;
    } else if (kind == 9u) {
        // ── 9. CYANOTYPE / WET-PLATE COLLODION ───────────────────────────────
        let l = clamp(med_luma(orig.rgb) / (0.65 + med_luma(orig.rgb)), 0.0, 1.0);
        let prussian = vec3f(0.015, 0.085, 0.24);
        let mid_cyan = vec3f(0.11, 0.36, 0.62);
        let paper = vec3f(0.95, 0.96, 0.98);
        var c = mix(prussian, mid_cyan, smoothstep(0.0, 0.55, l));
        c = mix(c, paper, smoothstep(0.5, 1.0, l));
        // Chemical brush edge vignette.
        let e = min(min(in.uv.x, 1.0 - in.uv.x), min(in.uv.y, 1.0 - in.uv.y));
        let chem = smoothstep(0.01, 0.075, e + (tooth - 0.5) * 0.045);
        styled = mix(paper * 0.92, c * (0.92 + 0.16 * tooth * paper_grain), chem);
    } else if (kind == 10u) {
        // ── 10. SIGNAL PASS 4-PLATE INK PRINT (works on ANY real or abstract 3D scene) ──
        let wobble = (vec2f(med_noise2(in.uv * 38.0 + boil * 6.17), med_noise2(in.uv * 38.0 - boil * 4.91)) - 0.5) * (t * 1.6 * stroke_scale);
        let buv = clamp(in.uv + wobble, vec2f(0.001), vec2f(0.999));
        let edge = contour_edge(buv, t * (0.9 + 0.55 * stroke_scale));
        let raw_c = textureSampleLevel(tex_a, lin, buv, 0.0).rgb;
        let lum = med_luma(raw_c);
        let l = clamp(lum / (0.65 + lum), 0.0, 1.0);
        let sat = max(max(raw_c.r, raw_c.g), raw_c.b) - min(min(raw_c.r, raw_c.g), raw_c.b);

        // 3D world-space engraved diagonal cuts + screenprint halftone dots
        let wp = world_from_depth(buv);
        let n3 = abs(textureSampleLevel(tex_c, lin, buv, 0.0).xyz);
        let tri_w = n3 / max(n3.x + n3.y + n3.z, 1e-4);
        let p_tri = (wp.xy * tri_w.z + wp.xz * tri_w.y + wp.yz * tri_w.x) * (15.0 / stroke_scale);
        let cut_line = smoothstep(0.28, 0.62, abs(sin((p_tri.x * 1.35 + p_tri.y * 0.85) * 3.14159)));
        let fine_cut = smoothstep(0.32, 0.72, abs(sin((p_tri.x - p_tri.y * 1.4) * 5.2)));
        let dot_cell = fract(in.pos.xy / max(4.2 * stroke_scale, 2.0)) - 0.5;
        let halftone = smoothstep(0.18, 0.42, length(dot_cell));

        // 4 Signal Pass plates: Sumi ink, cold-press mist paper, amber midtone, vermilion hot plate
        let sumi = vec3f(0.012, 0.028, 0.044);
        let paper_plate = vec3f(0.89, 0.92, 0.91) * (0.93 + 0.14 * tooth * paper_grain);
        let amber_plate = vec3f(0.98, 0.64, 0.22);
        let vermilion_plate = vec3f(0.98, 0.15, 0.05);

        // High-contrast ink-block tonal separation
        var print_c = paper_plate;
        // Deep ink shadow masses
        if (l < 0.22) {
            print_c = sumi;
        } else if (l < 0.44) {
            // Engraved diagonal ink hatching in lower midtones
            let h_mix = clamp(cut_line * 0.75 + fine_cut * 0.25, 0.0, 1.0);
            print_c = mix(sumi, paper_plate * 0.76, h_mix);
        } else if (l < 0.68) {
            // Midtone halftone + warm amber second plate
            let sec_amt = clamp((0.68 - l) * 2.2 * relief * 0.45, 0.0, 0.75);
            print_c = mix(paper_plate, amber_plate, sec_amt * (0.45 + 0.55 * (1.0 - halftone)));
        }
        // Bright highlights, rim lights & emissives ignite the vermilion accent plate
        let hot = smoothstep(0.74, 1.35, lum + sat * 0.45);
        let tint_accent = mix(vermilion_plate, clamp(raw_c / max(lum, 0.15), vec3f(0.0), vec3f(1.5)), clamp((pigment - 0.85) * 0.6, 0.0, 0.55));
        print_c = mix(print_c, tint_accent * (1.0 + hot * 0.45), hot * clamp(0.65 + 0.35 * relief, 0.0, 1.0));
        // Razor ink outlines along depth/normal creases
        let line_mask = smoothstep(0.14, 0.48, edge * (0.85 + 0.9 * ink_weight));
        styled = mix(print_c, sumi, clamp(line_mask * (0.65 + 0.35 * ink_weight), 0.0, 1.0));
    }

    return vec4f(mix(orig.rgb, max(styled, vec3f(0.0)), strength), orig.a);
}
"#;

/// Lazily initialized GPU Art Medium post-processing pass.
pub(crate) struct ArtMediumPass {
    tensor_pipe: wgpu::RenderPipeline,
    medium_pipe: wgpu::RenderPipeline,
    tensor: (wgpu::Texture, wgpu::TextureView),
    out: (wgpu::Texture, wgpu::TextureView),
    prev: (wgpu::Texture, wgpu::TextureView),
    has_prev: bool,
}

impl ArtMediumPass {
    pub(crate) fn new(device: &wgpu::Device, kit: &PostKit, width: u32, height: u32) -> Self {
        let body = format!("{}{ART_MEDIUM_SHADER}", include_str!("mixbox.wgsl"));
        let module = kit.module(device, "Forge Art Medium", &body);
        Self {
            tensor_pipe: kit.pipeline(device, &module, "fs_structure_tensor", HDR_FORMAT),
            medium_pipe: kit.pipeline(device, &module, "fs_art_medium", HDR_FORMAT),
            tensor: target_texture(device, "Forge Art Tensor", width.max(1), height.max(1), HDR_FORMAT),
            out: target_texture(device, "Forge Art Out", width.max(1), height.max(1), HDR_FORMAT),
            prev: target_texture(device, "Forge Art Prev", width.max(1), height.max(1), HDR_FORMAT),
            has_prev: false,
        }
    }

    pub(crate) fn reset(&mut self) {
        self.has_prev = false;
    }

    fn ensure_size(&mut self, device: &wgpu::Device, width: u32, height: u32) {
        let s = self.out.0.size();
        if s.width == width.max(1) && s.height == height.max(1) {
            return;
        }
        self.tensor = target_texture(device, "Forge Art Tensor", width.max(1), height.max(1), HDR_FORMAT);
        self.out = target_texture(device, "Forge Art Out", width.max(1), height.max(1), HDR_FORMAT);
        self.prev = target_texture(device, "Forge Art Prev", width.max(1), height.max(1), HDR_FORMAT);
        self.has_prev = false;
    }

    /// Stylize `hdr_tex` in place using the selected physical fine-art medium.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn encode(
        &mut self,
        device: &wgpu::Device,
        encoder: &mut wgpu::CommandEncoder,
        kit: &PostKit,
        frame: &wgpu::Buffer,
        hdr_tex: &wgpu::Texture,
        hdr_view: &wgpu::TextureView,
        norm_rough: &wgpu::TextureView,
        velocity: &wgpu::TextureView,
        depth: &wgpu::TextureView,
        params: ArtMediumParams,
    ) {
        if !params.active() {
            return;
        }
        let size = hdr_tex.size();
        self.ensure_size(device, size.width, size.height);

        let p = [
            [params.kind as u32 as f32, params.strength, params.stroke_scale, params.relief],
            [params.paper_grain, params.boil_fps, params.pigment, params.ink_weight],
        ];

        // Pass 1: Structure tensor (only needed for Impasto Oil Paint).
        if params.kind == ArtMediumKind::OilImpasto {
            kit.run(device, encoder, &self.tensor_pipe, frame, PostBindings {
                a: Some(hdr_view),
                b: Some(norm_rough),
                c: None,
                depth,
                volume: None,
                params: p,
                timing: Some("forge-art-tensor"),
                d: None,
                e: None,
                f: None,
            }, &self.tensor.1);
        }

        // Pass 2: Full art-medium stylization.
        let prev_view = self.has_prev.then_some(&self.prev.1);
        kit.run(device, encoder, &self.medium_pipe, frame, PostBindings {
            a: Some(hdr_view),
            b: Some(if params.kind == ArtMediumKind::OilImpasto { &self.tensor.1 } else { norm_rough }),
            c: Some(norm_rough),
            depth,
            volume: None,
            params: p,
            timing: Some("forge-art-medium"),
            d: Some(velocity),
            e: prev_view,
            f: None,
        }, &self.out.1);

        encoder.copy_texture_to_texture(self.out.0.as_image_copy(), hdr_tex.as_image_copy(), size);
        encoder.copy_texture_to_texture(self.out.0.as_image_copy(), self.prev.0.as_image_copy(), size);
        self.has_prev = true;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn art_medium_shader_validates_with_naga() {
        let code = format!(
            "{}{}{}{ART_MEDIUM_SHADER}",
            super::super::FRAME_PRELUDE,
            super::super::POST_PRELUDE,
            include_str!("mixbox.wgsl")
        );
        let module = naga::front::wgsl::parse_str(&code).unwrap_or_else(|e| panic!("{}", e.emit_to_string(&code)));
        naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::empty())
            .validate(&module)
            .unwrap();
    }

    #[test]
    fn art_medium_parses_all_nine_styles() {
        let cases = [
            ("oil", ArtMediumKind::OilImpasto),
            ("ink", ArtMediumKind::HandDrawnInk),
            ("watercolor", ArtMediumKind::Watercolor),
            ("cel", ArtMediumKind::CelHalftone),
            ("risograph", ArtMediumKind::Risograph),
            ("woodblock", ArtMediumKind::Woodblock),
            ("stained-glass", ArtMediumKind::StainedGlass),
            ("claymation", ArtMediumKind::Claymation),
            ("cyanotype", ArtMediumKind::Cyanotype),
            ("signal-ink", ArtMediumKind::SignalInkPrint),
        ];
        for (name, expected) in cases {
            let p = ArtMediumParams::parse(&serde_json::json!({ "medium": name }));
            assert_eq!(p.kind, expected, "{name}");
            assert!(p.active());
        }
    }
}
