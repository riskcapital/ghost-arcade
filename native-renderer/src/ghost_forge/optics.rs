//! Physical cinema optics over the fogged HDR frame, in the order a lens
//! and film would apply them:
//!
//! 0. temporal antialiasing (when the stage asks: `optics.taa`): this
//!    jittered frame against its reprojected history, clipped to the
//!    neighbourhood's colour box in YCoCg so nothing ghosts;
//! 1. tiles: 16x16 maxima of the circle of confusion (all and near field)
//!    and the motion, so the gathers know how far to look (reduced in two
//!    steps, through a quarter-resolution map, for parallelism);
//! 2. depth of field: a 16-64-tap gather (by disc area) at half resolution over a half-res
//!    source (each 2x2 block's mean colour and nearest CoC) through a six-blade
//!    aperture (hexagonal bokeh), scatter-as-gather weighted; background
//!    samples cannot spread over a sharper pixel in front of them; blended
//!    back over the full-resolution frame by circle of confusion, plus a
//!    near field: where the dilated near-CoC tiles and the gather say a
//!    blurred foreground spills over a sharper pixel, the blur wins (no
//!    halo around foreground edges);
//! 3. motion blur: a jittered 12-tap gather along the tile's dominant motion,
//!    weighted by how far each sample's own motion reaches (skipped when
//!    nothing moved);
//! 4. bloom: a 6-level 13-tap downsample (Karis-averaged first level against
//!    fireflies), starting from the half-resolution DoF source, and tent
//!    upsample, the `hdr_post` chain generalised;
//! 5. anamorphic streak: the brightest bloom level smeared horizontally;
//! 6. edge antialiasing (FXAA) when the stage asks for it;
//! 7. composite: spectral chromatic dispersion, exposure, natural vignette,
//!    AgX, blue-noise dither, display-encoded into the output format.
//!
//! The cinematic chain (`OpticsSettings::cinematic`, per look) keeps steps
//! 0-2, 4 and 5 and fuses everything after bloom into one full-screen pass
//! (`fs_final`): the focus combine, a motion-blur gather over the focused
//! picture, bloom and streak, chromatic aberration (as a fringe on the
//! focused picture), exposure, vignette, AgX from a baked 48^3 3D LUT (a
//! look per `ToneLook`), then in display space luminance-shaped film grain
//! and a temporal blue-noise dither. One read of the scene, one write of
//! the picture: two full-resolution HDR round trips fewer than steps 2-3
//! and 7 apart. Off, the classic chain runs unchanged.

use super::gbuffer::{FrameTargets, HDR_FORMAT, target_texture};
use super::{PostBindings, PostKit};
use crate::audio_visuals::hdr_post::{BLOOM_LEVELS, bloom_level_size};

pub(crate) const OUTPUT_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8Unorm;
const TILE: u32 = 16;

const SHADER: &str = r#"
fn texel_a() -> vec2f { return 1.0 / vec2f(textureDimensions(tex_a)); }

// --- edge-preserving HDR firefly suppression & 5x5 joint bilateral denoise
// Runs after TAA / CAS and before DoF + Bloom so refraction/goo/volumetric
// speckles never explode into bloom while geometric & depth edges stay sharp.
fn dn_tm(c: vec3f) -> vec3f {
    let l = max(luma(c), 0.0);
    return c / (1.0 + l);
}
fn dn_itm(c: vec3f) -> vec3f {
    let l = clamp(luma(c), 0.0, 0.996);
    return max(c / max(1.0 - l, 0.004), vec3f(0.0));
}
fn dn_linear_depth(p: vec2i, dsize: vec2i) -> f32 {
    let dp = clamp(p, vec2i(0), dsize - 1);
    let d = textureLoad(depth_tex, dp, 0);
    if (d >= 0.99995) { return 1e5; }
    return linear_depth(d);
}

@fragment
fn fs_denoise(in: FullOut) -> @location(0) vec4f {
    let strength = clamp(params[0].x, 0.0, 1.0);
    let size = vec2i(textureDimensions(tex_a));
    let dsize = vec2i(textureDimensions(depth_tex));
    let p = clamp(vec2i(in.pos.xy), vec2i(0), size - 1);
    let center = textureLoad(tex_a, p, 0);
    if (strength <= 0.001) { return center; }

    // 1. Firefly suppression: clamp isolated 1px HDR spikes to the 3x3 neighbor envelope.
    var nb_max = 0.0;
    var nb_sum = vec3f(0.0);
    for (var dy = -1; dy <= 1; dy++) {
        for (var dx = -1; dx <= 1; dx++) {
            if (dx == 0 && dy == 0) { continue; }
            let q = clamp(p + vec2i(dx, dy), vec2i(0), size - 1);
            let s = max(textureLoad(tex_a, q, 0).rgb, vec3f(0.0));
            nb_max = max(nb_max, luma(s));
            nb_sum += s;
        }
    }
    let c_luma = max(luma(center.rgb), 0.0);
    let cap = max(nb_max * mix(1.9, 1.25, strength), 0.35);
    var base_rgb = max(center.rgb, vec3f(0.0));
    if (c_luma > cap) {
        let clamped = base_rgb * (cap / max(c_luma, 1e-5));
        base_rgb = mix(base_rgb, clamped, clamp(strength * 1.25, 0.0, 1.0));
    }

    // 2. Depth- and chroma-guided 5x5 joint bilateral filter in compressed HDR space.
    let c_tm = dn_tm(base_rgb);
    let d_scale = vec2f(dsize) / max(vec2f(size), vec2f(1.0));
    let d_c = dn_linear_depth(vec2i(vec2f(p) * d_scale), dsize);
    let depth_sigma = max(0.035 * d_c, 0.015);
    let color_sigma = mix(0.045, 0.165, strength);
    let inv_c2 = 1.0 / (color_sigma * color_sigma);
    let inv_d2 = 1.0 / (depth_sigma * depth_sigma);
    let k5 = array<f32, 5>(0.0625, 0.25, 0.375, 0.25, 0.0625);

    var acc = c_tm * (k5[2] * k5[2]);
    var wsum = k5[2] * k5[2];
    for (var oy = -2; oy <= 2; oy++) {
        let wy = k5[oy + 2];
        for (var ox = -2; ox <= 2; ox++) {
            if (ox == 0 && oy == 0) { continue; }
            let q = clamp(p + vec2i(ox, oy), vec2i(0), size - 1);
            let s_rgb = max(textureLoad(tex_a, q, 0).rgb, vec3f(0.0));
            let s_tm = dn_tm(s_rgb);
            let diff = s_tm - c_tm;
            let wc = exp(-dot(diff, diff) * inv_c2);
            let d_q = dn_linear_depth(vec2i(vec2f(q) * d_scale), dsize);
            let dd = d_q - d_c;
            let wd = exp(-(dd * dd) * inv_d2);
            let w = k5[ox + 2] * wy * wc * wd;
            acc += s_tm * w;
            wsum += w;
        }
    }
    let filtered_hdr = dn_itm(acc / max(wsum, 1e-5));
    let out_rgb = mix(base_rgb, filtered_hdr, clamp(strength * 0.92, 0.0, 0.92));
    return vec4f(out_rgb, center.a);
}

// --- contrast-adaptive sharpening of a temporally upscaled frame
// (resolution.rs): a cross of five taps, sharpened less where the
// neighbourhood already has contrast (so edges do not ring). The amount
// is judged on a tone-mapped copy (HDR highlights would read as contrast)
// and applied to the HDR picture. Alpha (the history's depth) is kept.
@fragment
fn fs_cas(in: FullOut) -> @location(0) vec4f {
    let size = vec2i(textureDimensions(tex_a));
    let p = clamp(vec2i(in.pos.xy), vec2i(0), size - 1);
    let c = textureLoad(tex_a, p, 0);
    let n = textureLoad(tex_a, clamp(p + vec2i(0, -1), vec2i(0), size - 1), 0).rgb;
    let s = textureLoad(tex_a, clamp(p + vec2i(0, 1), vec2i(0), size - 1), 0).rgb;
    let e = textureLoad(tex_a, clamp(p + vec2i(1, 0), vec2i(0), size - 1), 0).rgb;
    let w = textureLoad(tex_a, clamp(p + vec2i(-1, 0), vec2i(0), size - 1), 0).rgb;
    let c_rgb = max(c.rgb, vec3f(0.0));
    let n_rgb = max(n, vec3f(0.0));
    let s_rgb = max(s, vec3f(0.0));
    let e_rgb = max(e, vec3f(0.0));
    let w_rgb = max(w, vec3f(0.0));
    let tm = c_rgb / (1.0 + c_rgb);
    let tn = n_rgb / (1.0 + n_rgb);
    let ts = s_rgb / (1.0 + s_rgb);
    let te = e_rgb / (1.0 + e_rgb);
    let tw = w_rgb / (1.0 + w_rgb);
    let lo = min(tm, min(min(tn, ts), min(te, tw)));
    let hi = max(tm, max(max(tn, ts), max(te, tw)));
    let amp = sqrt(clamp(min(lo, 1.0 - hi) / max(hi, vec3f(1e-4)), vec3f(0.0), vec3f(1.0)));
    let peak = -amp * mix(0.125, 0.2, params[0].x);
    let rgb = (c_rgb + (n_rgb + s_rgb + e_rgb + w_rgb) * peak) / (1.0 + 4.0 * peak);
    return vec4f(max(rgb, vec3f(0.0)), c.a);
}

// Only TAA history stores linear depth in alpha. Convert at the three
// consumers of the resolved image, before half-res lens filtering.
// Scale CoC to the resolved texture's pixel grid when temporal upscaling is active.
fn resolved_coc(a: f32) -> f32 {
    if (frame.taa.z > 0.5) {
        let scale = f32(textureDimensions(tex_a).x) / max(frame.cam_params.y, 1.0);
        return clamp(coc_pixels(a) * scale, -frame.optics2.w, frame.optics2.w);
    }
    return a;
}

// --- tiles: x = max |coc| (px), yz = longest motion (px), w = largest
// near-field (in front of focus) CoC, so the near blur can be dilated.
// In two steps for parallelism: each quarter-resolution texel reduces its
// 4x4 block (every other texel), then each tile reduces 4x4 of those.
@fragment
fn fs_tiles_pre(in: FullOut) -> @location(0) vec4f {
    let base = vec2i(in.pos.xy) * 4;
    let size = vec2i(textureDimensions(tex_a));
    let fsize = vec2f(size);
    var max_coc = 0.0;
    var near = 0.0;
    var motion = vec2f(0.0);
    for (var y = 0; y < 4; y += 2) {
        for (var x = 0; x < 4; x += 2) {
            let p = min(base + vec2i(x, y), size - 1);
            let coc = resolved_coc(textureLoad(tex_a, p, 0).a);
            max_coc = max(max_coc, abs(coc));
            near = max(near, -coc);
            let uv = (vec2f(p) + 0.5) / fsize;
            let v = textureSampleLevel(tex_b, lin, uv, 0.0).xy * fsize * frame.optics2.x;
            if (dot(v, v) > dot(motion, motion)) { motion = v; }
        }
    }
    return vec4f(max_coc, motion, near);
}

@fragment
fn fs_tiles(in: FullOut) -> @location(0) vec4f {
    let base = vec2i(in.pos.xy) * 4;
    let size = vec2i(textureDimensions(tex_a));
    var best = vec4f(0.0);
    for (var y = 0; y < 4; y++) {
        for (var x = 0; x < 4; x++) {
            let s = textureLoad(tex_a, min(base + vec2i(x, y), size - 1), 0);
            best.x = max(best.x, s.x);
            best.w = max(best.w, s.w);
            if (dot(s.yz, s.yz) > dot(best.yz, best.yz)) { best = vec4f(best.x, s.yz, best.w); }
        }
    }
    return best;
}

/// The 3x3 tile neighbourhood: max |coc|, the longest motion, max near CoC.
fn tile_neighbourhood(uv: vec2f) -> vec4f {
    let tiles = vec2i(textureDimensions(tex_c));
    let t = vec2i(uv * vec2f(tiles));
    var best = vec4f(0.0);
    for (var y = -1; y <= 1; y++) {
        for (var x = -1; x <= 1; x++) {
            let s = textureLoad(tex_c, clamp(t + vec2i(x, y), vec2i(0), tiles - 1), 0);
            best.x = max(best.x, s.x);
            best.w = max(best.w, s.w);
            if (dot(s.yz, s.yz) > dot(best.yz, best.yz)) { best = vec4f(best.x, s.yz, best.w); }
        }
    }
    return best;
}

// Six aperture blades + optional radial Cat's-Eye optical vignette clipping at screen corners.
fn aperture(a: f32) -> f32 {
    let sector = PI / 3.0;
    let m = a - sector * floor(a / sector) - sector * 0.5;
    return cos(sector * 0.5) / cos(m);
}

fn cats_eye_clip(sample_dir: vec2f, screen_uv: vec2f, strength: f32) -> f32 {
    if (strength <= 0.001) { return 1.0; }
    let from_center = (screen_uv - 0.5) * 2.0;
    let radial_len = length(from_center);
    if (radial_len < 0.15) { return 1.0; }
    let radial_dir = from_center / radial_len;
    // Clip the outer aperture disc against a shifted elliptical vignette disc.
    let shift = radial_dir * (radial_len * strength * 0.65);
    return 1.0 - smoothstep(0.82, 1.08, length(sample_dir + shift));
}

// --- depth of field at half resolution. The source: each 2x2 block's
// mean colour and its nearest (most negative) CoC, so the near field wins.
@fragment
fn fs_dof_source(in: FullOut) -> @location(0) vec4f {
    let size = vec2i(textureDimensions(tex_a)) - 1;
    let p = vec2i(in.pos.xy) * 2;
    let a = textureLoad(tex_a, min(p, size), 0);
    let b = textureLoad(tex_a, min(p + vec2i(1, 0), size), 0);
    let c = textureLoad(tex_a, min(p + vec2i(0, 1), size), 0);
    let d = textureLoad(tex_a, min(p + vec2i(1, 1), size), 0);
    return vec4f((a.rgb + b.rgb + c.rgb + d.rgb) * 0.25, resolved_coc(min(min(a.a, b.a), min(c.a, d.a))));
}

// The gather over that source (radii stay in full-resolution pixels), by
// nearest texel: a filtered CoC across a silhouette would be neither the
// edge's nor the background's, and speckle.
@fragment
fn fs_dof(in: FullOut) -> @location(0) vec4f {
    let size = vec2i(textureDimensions(tex_a)) - 1;
    let center = textureLoad(tex_a, vec2i(in.pos.xy), 0);
    let coc_c = center.a;
    let radius = max(tile_neighbourhood(in.uv).x, abs(coc_c));
    if (radius < 0.75) { return center; }
    let spin = blue_noise(in.pos.xy, 0u) * 2.0 * PI;
    // Taps follow the disc's area: small blurs need few.
    let taps = i32(clamp(radius * radius * 0.25, 16.0, 64.0));
    let area = radius * radius / f32(taps);
    var sum = center.rgb / max(coc_c * coc_c, 1.0);
    var weight = 1.0 / max(coc_c * coc_c, 1.0);
    var near_weight = 0.0;
    var near_coc = 0.0;
    for (var i = 0; i < taps; i++) {
        let a = f32(i) * 2.39996323 + spin;
        let r = sqrt((f32(i) + 0.5) / f32(taps)) * radius * aperture(a + 0.2);
        let dir_2d = vec2f(cos(a), sin(a));
        let cat = cats_eye_clip(dir_2d * sqrt((f32(i) + 0.5) / f32(taps)), in.uv, params[0].x);
        if (cat <= 0.01) { continue; }
        let s = textureLoad(tex_a, clamp(vec2i(in.pos.xy + dir_2d * r * 0.5), vec2i(0), size), 0);
        var coc_s = abs(s.a);
        // A sample behind this pixel may not blur over it beyond this
        // pixel's own blur: sharp edges stay sharp against bokeh.
        if (s.a > coc_c) { coc_s = min(coc_s, abs(coc_c) + 1.0); }
        let cover = clamp(coc_s - r + 1.0, 0.0, 1.0) * cat;
        let w = cover * area / max(coc_s * coc_s, 1.0);
        sum += s.rgb * w;
        weight += w;
        if (s.a < -0.75) { near_weight += w; near_coc += s.a * w; }
    }
    // Alpha: this pixel's CoC, pulled toward the near field's by how much
    // of the gather it covers (what the combine's spill test reads).
    let near_share = clamp(near_weight / weight * 2.0, 0.0, 1.0);
    let alpha = mix(coc_c, near_coc / max(near_weight, 1e-6), near_share);
    return vec4f(sum / weight, alpha);
}

// Near and far fields: a pixel takes the half-res blur where it is itself
// out of focus, and also where a blurred foreground spills over it (the
// dilated near-CoC mask), so foreground edges spread instead of haloing.
// tex_c: the tile map.
@fragment
fn fs_dof_combine(in: FullOut) -> @location(0) vec4f {
    let sharp = textureLoad(tex_a, vec2i(in.pos.xy), 0);
    // A 4-tap tent over the half-res gather smooths its rotated-disc noise.
    let ht = 0.75 / vec2f(textureDimensions(tex_b));
    let blurred = 0.25 * (textureSampleLevel(tex_b, lin, in.uv + vec2f(-ht.x, -ht.y), 0.0)
        + textureSampleLevel(tex_b, lin, in.uv + vec2f(ht.x, -ht.y), 0.0)
        + textureSampleLevel(tex_b, lin, in.uv + vec2f(-ht.x, ht.y), 0.0)
        + textureSampleLevel(tex_b, lin, in.uv + vec2f(ht.x, ht.y), 0.0));
    let coc = resolved_coc(sharp.a);
    let own = smoothstep(0.75, 2.5, abs(coc));
    let near_tiles = tile_neighbourhood(in.uv).w;
    // Behind focus, or sharp: only the spill of a nearer blur counts.
    let spill = smoothstep(1.5, 4.0, near_tiles) * smoothstep(1.5, 4.0, -blurred.a);
    let k = max(own, spill);
    return vec4f(mix(sharp.rgb, blurred.rgb, k), coc);
}

// --- motion blur
@fragment
fn fs_motion(in: FullOut) -> @location(0) vec4f {
    let center = textureLoad(tex_a, vec2i(in.pos.xy), 0);
    let tile = tile_neighbourhood(in.uv);
    if (dot(tile.yz, tile.yz) < 0.5625) { return center; }
    let size = vec2f(textureDimensions(tex_a));
    let v_c = length(textureSampleLevel(tex_b, lin, in.uv, 0.0).xy * size * frame.optics2.x);
    let jitter = blue_noise(in.pos.xy, 1u) - 0.5;
    var sum = center.rgb;
    var weight = 1.0;
    let taps = 12;
    for (var i = 0; i < taps; i++) {
        let t = (f32(i) + 0.5 + jitter) / f32(taps) - 0.5;
        let offset = tile.yz * t;
        let uv = in.uv + offset / size;
        let s = textureSampleLevel(tex_a, lin, uv, 0.0);
        let v_s = length(textureSampleLevel(tex_b, lin, uv, 0.0).xy * size * frame.optics2.x);
        let d = length(offset);
        let w = max(clamp(1.0 - d / max(v_s * 0.5, 1e-3), 0.0, 1.0), clamp(1.0 - d / max(v_c * 0.5, 1e-3), 0.0, 1.0));
        sum += s.rgb * w;
        weight += w;
    }
    return vec4f(sum / weight, center.a);
}

// --- bloom
fn luma(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }

fn karis(c: vec3f) -> f32 { return 1.0 / (1.0 + luma(c)); }

@fragment
fn fs_down(in: FullOut) -> @location(0) vec4f {
    // params[0].y: tap spacing in source texels (default 1).
    let t = texel_a() * select(1.0, params[0].y, params[0].y > 0.0);
    let uv = in.uv;
    let a = textureSampleLevel(tex_a, lin, uv + t * vec2f(-2.0, -2.0), 0.0).rgb;
    let b = textureSampleLevel(tex_a, lin, uv + t * vec2f(0.0, -2.0), 0.0).rgb;
    let c = textureSampleLevel(tex_a, lin, uv + t * vec2f(2.0, -2.0), 0.0).rgb;
    let d = textureSampleLevel(tex_a, lin, uv + t * vec2f(-2.0, 0.0), 0.0).rgb;
    let e = textureSampleLevel(tex_a, lin, uv, 0.0).rgb;
    let f = textureSampleLevel(tex_a, lin, uv + t * vec2f(2.0, 0.0), 0.0).rgb;
    let g = textureSampleLevel(tex_a, lin, uv + t * vec2f(-2.0, 2.0), 0.0).rgb;
    let h = textureSampleLevel(tex_a, lin, uv + t * vec2f(0.0, 2.0), 0.0).rgb;
    let i = textureSampleLevel(tex_a, lin, uv + t * vec2f(2.0, 2.0), 0.0).rgb;
    let j = textureSampleLevel(tex_a, lin, uv + t * vec2f(-1.0, -1.0), 0.0).rgb;
    let k = textureSampleLevel(tex_a, lin, uv + t * vec2f(1.0, -1.0), 0.0).rgb;
    let l = textureSampleLevel(tex_a, lin, uv + t * vec2f(-1.0, 1.0), 0.0).rgb;
    let m = textureSampleLevel(tex_a, lin, uv + t * vec2f(1.0, 1.0), 0.0).rgb;
    if (params[0].x > 0.5) {
        // First level: Karis average per group, so one hot pixel can't
        // flash a whole bloom disc.
        let g0 = (j + k + l + m) * 0.25;
        let g1 = (a + b + d + e) * 0.25;
        let g2 = (b + c + e + f) * 0.25;
        let g3 = (d + e + g + h) * 0.25;
        let g4 = (e + f + h + i) * 0.25;
        let w0 = karis(g0) * 0.5;
        let w1 = karis(g1) * 0.125;
        let w2 = karis(g2) * 0.125;
        let w3 = karis(g3) * 0.125;
        let w4 = karis(g4) * 0.125;
        return vec4f((g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / (w0 + w1 + w2 + w3 + w4), 1.0);
    }
    var out = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
    return vec4f(out, 1.0);
}

@fragment
fn fs_up(in: FullOut) -> @location(0) vec4f {
    // tex_a: the coarser level to upsample (tent), tex_b: this level.
    let t = 1.0 / vec2f(textureDimensions(tex_a));
    let uv = in.uv;
    var s = textureSampleLevel(tex_a, lin, uv, 0.0).rgb * 4.0;
    s += (textureSampleLevel(tex_a, lin, uv + vec2f(-t.x, 0.0), 0.0).rgb
        + textureSampleLevel(tex_a, lin, uv + vec2f(t.x, 0.0), 0.0).rgb
        + textureSampleLevel(tex_a, lin, uv + vec2f(0.0, -t.y), 0.0).rgb
        + textureSampleLevel(tex_a, lin, uv + vec2f(0.0, t.y), 0.0).rgb) * 2.0;
    s += textureSampleLevel(tex_a, lin, uv + vec2f(-t.x, -t.y), 0.0).rgb
        + textureSampleLevel(tex_a, lin, uv + vec2f(t.x, -t.y), 0.0).rgb
        + textureSampleLevel(tex_a, lin, uv + vec2f(-t.x, t.y), 0.0).rgb
        + textureSampleLevel(tex_a, lin, uv + vec2f(t.x, t.y), 0.0).rgb;
    let this_level = textureSampleLevel(tex_b, lin, uv, 0.0).rgb;
    return vec4f(this_level + s / 16.0 * params[0].x, 1.0);
}

// --- anamorphic streak: params[0].x = step (texels); first pass thresholds.
@fragment
fn fs_streak(in: FullOut) -> @location(0) vec4f {
    let t = texel_a();
    var sum = vec3f(0.0);
    var weight = 0.0;
    for (var i = -6; i <= 6; i++) {
        let x = f32(i) * params[0].x;
        let w = exp(-f32(i * i) / 18.0);
        var c = textureSampleLevel(tex_a, lin, in.uv + vec2f(x * t.x, 0.0), 0.0).rgb;
        if (params[0].y > 0.5) {
            c = max(c - vec3f(1.5), vec3f(0.0));
        }
        sum += c * w;
        weight += w;
    }
    return vec4f(sum / weight, 1.0);
}

// --- edge antialiasing (FXAA 3.11 quality, on the exposed HDR frame with
// compressed luma so bright highlights do not swamp the edge test)
fn fx_luma(c: vec3f) -> f32 {
    let l = luma(c * frame.optics.w);
    return sqrt(l / (1.0 + l));
}

fn fx_at(uv: vec2f) -> f32 { return fx_luma(textureSampleLevel(tex_a, lin, uv, 0.0).rgb); }

@fragment
fn fs_fxaa(in: FullOut) -> @location(0) vec4f {
    let t = texel_a();
    let uv = in.uv;
    let center = textureSampleLevel(tex_a, lin, uv, 0.0);
    let lm = fx_luma(center.rgb);
    let ld = fx_at(uv + vec2f(0.0, -t.y));
    let lu = fx_at(uv + vec2f(0.0, t.y));
    let ll = fx_at(uv + vec2f(-t.x, 0.0));
    let lr = fx_at(uv + vec2f(t.x, 0.0));
    let lmin = min(lm, min(min(ld, lu), min(ll, lr)));
    let lmax = max(lm, max(max(ld, lu), max(ll, lr)));
    let range = lmax - lmin;
    if (range < max(0.0312, lmax * 0.125)) { return center; }
    let ldl = fx_at(uv + vec2f(-t.x, -t.y));
    let lur = fx_at(uv + vec2f(t.x, t.y));
    let lul = fx_at(uv + vec2f(-t.x, t.y));
    let ldr = fx_at(uv + vec2f(t.x, -t.y));
    let down_up = ld + lu;
    let left_right = ll + lr;
    let left_corners = ldl + lul;
    let down_corners = ldl + ldr;
    let right_corners = ldr + lur;
    let up_corners = lur + lul;
    let edge_h = abs(-2.0 * ll + left_corners) + abs(-2.0 * lm + down_up) * 2.0 + abs(-2.0 * lr + right_corners);
    let edge_v = abs(-2.0 * lu + up_corners) + abs(-2.0 * lm + left_right) * 2.0 + abs(-2.0 * ld + down_corners);
    let horizontal = edge_h >= edge_v;
    let l1 = select(ll, ld, horizontal);
    let l2 = select(lr, lu, horizontal);
    let g1 = l1 - lm;
    let g2 = l2 - lm;
    let steep1 = abs(g1) >= abs(g2);
    let gradient = 0.25 * max(abs(g1), abs(g2));
    var step_len = select(t.x, t.y, horizontal);
    var local_avg = 0.5 * (l2 + lm);
    if (steep1) { step_len = -step_len; local_avg = 0.5 * (l1 + lm); }
    var cur = uv;
    if (horizontal) { cur.y += step_len * 0.5; } else { cur.x += step_len * 0.5; }
    let offset = select(vec2f(0.0, t.y), vec2f(t.x, 0.0), horizontal);
    var uv1 = cur - offset;
    var uv2 = cur + offset;
    var end1 = fx_at(uv1) - local_avg;
    var end2 = fx_at(uv2) - local_avg;
    var done1 = abs(end1) >= gradient;
    var done2 = abs(end2) >= gradient;
    if (!done1) { uv1 -= offset; }
    if (!done2) { uv2 += offset; }
    let quality = array<f32, 10>(1.5, 2.0, 2.0, 2.0, 2.0, 4.0, 8.0, 8.0, 8.0, 8.0);
    for (var i = 0; i < 10; i++) {
        if (done1 && done2) { break; }
        if (!done1) { end1 = fx_at(uv1) - local_avg; done1 = abs(end1) >= gradient; }
        if (!done2) { end2 = fx_at(uv2) - local_avg; done2 = abs(end2) >= gradient; }
        if (!done1) { uv1 -= offset * quality[i]; }
        if (!done2) { uv2 += offset * quality[i]; }
    }
    let d1 = select(uv.y - uv1.y, uv.x - uv1.x, horizontal);
    let d2 = select(uv2.y - uv.y, uv2.x - uv.x, horizontal);
    let dir1 = d1 < d2;
    let thickness = d1 + d2;
    let pixel_offset = -min(d1, d2) / max(thickness, 1e-6) + 0.5;
    let smaller = lm < local_avg;
    let correct = (select(end2, end1, dir1) < 0.0) != smaller;
    var final_offset = select(0.0, pixel_offset, correct);
    let avg = (1.0 / 12.0) * (2.0 * (down_up + left_right) + left_corners + right_corners);
    let s1 = clamp(abs(avg - lm) / range, 0.0, 1.0);
    let s2 = (-2.0 * s1 + 3.0) * s1 * s1;
    final_offset = max(final_offset, s2 * s2 * 0.75);
    var out_uv = uv;
    if (horizontal) { out_uv.y += final_offset * step_len; } else { out_uv.x += final_offset * step_len; }
    return vec4f(textureSampleLevel(tex_a, lin, out_uv, 0.0).rgb, center.a);
}

// --- composite
fn agx_contrast(x: vec3f) -> vec3f {
    let x2 = x * x;
    let x4 = x2 * x2;
    return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}

fn agx(color: vec3f) -> vec3f {
    let inset = mat3x3f(
        0.842479062253094, 0.0423282422610123, 0.0423756549057051,
        0.0784335999999992, 0.878468636469772, 0.0784336,
        0.0792237451477643, 0.0791661274605434, 0.879142973793104);
    let outset = mat3x3f(
        1.19687900512017, -0.0528968517574562, -0.0529716355144438,
        -0.0980208811401368, 1.15190312990417, -0.0980434501171241,
        -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
    let min_ev = -12.47393;
    let max_ev = 4.026069;
    var v = inset * max(color, vec3f(1e-10));
    v = clamp(log2(v), vec3f(min_ev), vec3f(max_ev));
    v = (v - min_ev) / (max_ev - min_ev);
    v = agx_contrast(v);
    // A gentle "punchy" look: a little more density and saturation.
    v = pow(max(v, vec3f(0.0)), vec3f(1.12));
    let l = dot(v, vec3f(0.2126, 0.7152, 0.0722));
    v = l + (v - l) * 1.12;
    return clamp(outset * v, vec3f(0.0), vec3f(1.0));
}

// Visible-spectrum weights for a dispersion sample at t (0 = red edge).
fn spectrum(t: f32) -> vec3f {
    let r = clamp(1.0 - abs(t - 0.1) * 2.6, 0.0, 1.0);
    let g = clamp(1.0 - abs(t - 0.5) * 2.6, 0.0, 1.0);
    let b = clamp(1.0 - abs(t - 0.9) * 2.6, 0.0, 1.0);
    return vec3f(r, g, b);
}

// Distort only the virtual image behind the waterline. Reject foreground
// samples at piers and stairs. Waves are anchored to the horizontal plane.
fn mirror_position(uv: vec2f) -> vec3f {
    let size = vec2i(textureDimensions(depth_tex));
    let z = textureLoad(depth_tex, clamp(vec2i(uv*vec2f(size)), vec2i(0), size-1), 0);
    let p = frame.inv_view_proj * vec4f(uv*vec2f(2.,-2.)+vec2f(-1.,1.), z, 1.);
    return p.xyz / max(p.w, 1e-6);
}

/// A keyed background: what the scene drew (it wrote depth) is opaque,
/// glow over empty space fades by its brightness, then the fill colour
/// goes under it. The colour stays straight (unpremultiplied).
fn keyed(display: vec3f, uv: vec2f) -> vec4f {
    let ds = vec2i(textureDimensions(depth_tex));
    let z = textureLoad(depth_tex, clamp(vec2i(uv * vec2f(ds)), vec2i(0), ds - 1), 0);
    let glow = clamp(max(display.r, max(display.g, display.b)) * frame.key.y, 0.0, 1.0);
    let a = select(glow, 1.0, z < 1.0);
    let fill = frame.key.z * (1.0 - a);
    let alpha = a + fill;
    let rgb = (display + frame.key_color.rgb * fill) / max(alpha, 1e-4);
    return vec4f(select(vec3f(0.0), rgb, alpha > 1e-4), alpha);
}
// --- Kodak Vision3 Film Halation + 6-Point Aperture Diffraction Starbursts.
// Evaluated cleanly in HDR before AgX tonemapping (`params[0].x` halation, `params[0].y` starburst).
fn film_halation_and_starburst(uv: vec2f, halation: f32, starburst: f32) -> vec3f {
    var add = vec3f(0.0);
    if (halation <= 0.001 && starburst <= 0.001) { return add; }
    let t = 1.0 / vec2f(textureDimensions(tex_b));

    if (halation > 0.001) {
        // Asymmetric crimson-amber film-base scatter around clipped highlights.
        var halo = vec3f(0.0);
        let rad = 3.5;
        let offs = array<vec2f, 8>(
            vec2f(1.0, 0.0), vec2f(-1.0, 0.0), vec2f(0.0, 1.0), vec2f(0.0, -1.0),
            vec2f(0.707, 0.707), vec2f(-0.707, 0.707), vec2f(0.707, -0.707), vec2f(-0.707, -0.707),
        );
        for (var k = 0; k < 8; k++) {
            let s1 = textureSampleLevel(tex_b, lin, uv + offs[k] * t * rad, 0.0).rgb / 6.0;
            let s2 = textureSampleLevel(tex_b, lin, uv + offs[k] * t * (rad * 2.4), 0.0).rgb / 6.0;
            let hi1 = max(s1 - vec3f(0.85), vec3f(0.0));
            let hi2 = max(s2 - vec3f(0.85), vec3f(0.0));
            halo += hi1 * 0.65 + hi2 * 0.35;
        }
        halo *= 0.125;
        let peak = max(halo.r, max(halo.g, halo.b));
        add += vec3f(1.0, 0.22, 0.04) * peak * halation * 0.55;
    }

    if (starburst > 0.001) {
        // 6-point hexagonal aperture diffraction spikes on super-bright specular glints.
        var star = vec3f(0.0);
        let dirs = array<vec2f, 3>(vec2f(1.0, 0.0), vec2f(0.5, 0.866025), vec2f(-0.5, 0.866025));
        for (var d = 0; d < 3; d++) {
            let dir = dirs[d] * t * 2.8;
            for (var s = -4; s <= 4; s++) {
                if (s == 0) { continue; }
                let w = exp(-abs(f32(s)) * 0.55);
                let tap = textureSampleLevel(tex_b, lin, uv + dir * f32(s), 0.0).rgb / 6.0;
                let glint = max(tap - vec3f(2.2), vec3f(0.0));
                star += glint * w;
            }
        }
        add += star * starburst * 0.045;
    }
    return add;
}

@fragment
fn fs_composite(in: FullOut) -> @location(0) vec4f {
    var sample_uv = in.uv;
    var water = 0.;
    if (frame.mirrors.w > 0.) {
        let floor_y = frame.mirrors.x;
        let p = mirror_position(in.uv);
        let eye = frame.cam_pos.xyz;
        if (p.y < floor_y && eye.y > floor_y) {
            let hit = mix(eye, p, (eye.y-floor_y)/(eye.y-p.y));
            let t = frame.cam_params.w;
            let a = sin(hit.x*3.4+hit.z*7.1+t*1.47);
            let b = sin(hit.z*16.-hit.x*2.4-t*1.92+a);
            let c = sin(hit.z*31.+hit.x*6.+t*3.2+b);
            water = smoothstep(0., .45, floor_y-p.y);
            let ripple = vec2f(.003*(a-b), .012*(a+.6*b+.23*c));
            let uv = clamp(in.uv+ripple*frame.mirrors.w*water, vec2f(.001), vec2f(.999));
            if (mirror_position(uv).y < floor_y) { sample_uv = uv; }
        }
    }
    let center = in.uv - 0.5;
    let aspect = vec2f(frame.cam_params.y / frame.cam_params.z, 1.0);
    let radial = center * length(center * aspect);
    var scene = vec3f(0.0);
    var norm = vec3f(0.0);
    for (var i = 0; i < 5; i++) {
        let t = f32(i) / 4.0;
        let w = spectrum(t);
        let uv = sample_uv - radial * frame.optics.z * (t - 0.5) * 2.0;
        scene += textureSampleLevel(tex_a, lin, uv, 0.0).rgb * w;
        norm += w;
    }
    scene /= norm;
    scene *= mix(vec3f(1.), vec3f(.63,.87,.96), water);
    let bloom = textureSampleLevel(tex_b, lin, in.uv, 0.0).rgb / 6.0;
    let streak = textureSampleLevel(tex_c, lin, in.uv, 0.0).rgb;
    var color = mix(scene, bloom, frame.optics.x) + streak * frame.optics.y * vec3f(0.55, 0.72, 1.0);
    color += film_halation_and_starburst(in.uv, params[0].x, params[0].y);
    color *= frame.optics.w;
    // Natural vignette: cos^4 falloff of a lens about this wide.
    let r = length(center * aspect) * 0.9;
    let cos_t = 1.0 / sqrt(1.0 + r * r);
    color *= mix(1.0, pow(cos_t, 4.0), frame.optics2.y);
    var display = agx(color);
    // Triangular blue-noise dither of one 8-bit step.
    let n = blue_noise(in.pos.xy, 0u) - blue_noise(in.pos.xy, 3u);
    display += vec3f(n) * frame.optics2.z / 255.0;
    if (frame.key.x > 0.5) { return keyed(display, in.uv); }
    return vec4f(display, 1.0);
}

// --- cinematic bloom settle: the first bloom level against its own history,
// reprojected by the velocity and clipped to this frame's 3x3 neighbourhood.
// Sub-pixel emissive points (a swarm) land on or between pixels as TAA
// jitters; their bloom would breathe with it. Halos are low-frequency, so
// the reprojection error is invisible while the flicker averages out.
// tex_a: this frame's level, tex_b velocity, tex_c last settled level.
// params[0]: x reset, y history weight while dimming, z while brightening
// (a sparkle's burst shows at once and fades like halation).
@fragment
fn fs_bloom_settle(in: FullOut) -> @location(0) vec4f {
    let p = vec2i(in.pos.xy);
    let size = vec2i(textureDimensions(tex_a)) - 1;
    let cur = textureLoad(tex_a, p, 0).rgb;
    if (params[0].x > 0.5) { return vec4f(cur, 1.0); }
    var lo = cur;
    var hi = cur;
    for (var y = -1; y <= 1; y++) {
        for (var x = -1; x <= 1; x++) {
            let s = textureLoad(tex_a, clamp(p + vec2i(x, y), vec2i(0), size), 0).rgb;
            lo = min(lo, s);
            hi = max(hi, s);
        }
    }
    let prev_uv = in.uv - textureSampleLevel(tex_b, lin, in.uv, 0.0).xy;
    if (any(prev_uv < vec2f(0.0)) || any(prev_uv > vec2f(1.0))) { return vec4f(cur, 1.0); }
    // A little slack around the box: a point's halo dims and brightens by a
    // few percent as it crosses pixels, which is exactly what should settle.
    let slack = (hi - lo) * 1.0 + 0.1 * hi;
    let history = clamp(textureSampleLevel(tex_c, lin, prev_uv, 0.0).rgb, lo - slack, hi + slack);
    let rising = dot(cur, vec3f(0.2126, 0.7152, 0.0722)) > dot(history, vec3f(0.2126, 0.7152, 0.0722));
    return vec4f(mix(cur, history, select(params[0].y, params[0].z, rising)), 1.0);
}

// --- cinematic: everything after bloom in one pass.
// tex_a the resolved scene (alpha: CoC, or linear depth from TAA), tex_b
// bloom, tex_c the tile map, tex_d the half-resolution focus gather, tex_e
// velocity, tex_f the streak, volume the AgX LUT.
// params[0]: grain, motion (1 = something moved), LUT size, streak on.
const TONE_MIN_EV: f32 = -12.47393;
const TONE_RANGE_EV: f32 = 17.5;

// The focused picture at uv: sharp, or the half-res gather where this pixel
// is out of focus or a blurred foreground spills over it.
fn focused(uv: vec2f, near_tiles: f32) -> vec3f {
    let sharp = textureSampleLevel(tex_a, lin, uv, 0.0);
    let blurred = textureSampleLevel(tex_d, lin, uv, 0.0);
    let own = smoothstep(0.75, 2.5, abs(resolved_coc(sharp.a)));
    let spill = smoothstep(1.5, 4.0, near_tiles) * smoothstep(1.5, 4.0, -blurred.a);
    return mix(sharp.rgb, blurred.rgb, max(own, spill));
}

// Temporal blue noise: the 64^2 tile slides by an R2 step every frame.
fn moving_noise(pixel: vec2f, channel: u32) -> f32 {
    let f = frame.misc.z;
    let slide = floor(fract(vec2f(f * 0.7548776662, f * 0.5698402910)) * 64.0);
    return blue_noise(pixel + slide, channel);
}

fn tone_lut(color: vec3f) -> vec3f {
    let n = params[0].z;
    let s = clamp((log2(max(color, vec3f(1e-10))) - TONE_MIN_EV) / TONE_RANGE_EV, vec3f(0.0), vec3f(1.0));
    return textureSampleLevel(volume, lin, s * ((n - 1.0) / n) + 0.5 / n, 0.0).rgb;
}

@fragment
fn fs_final(in: FullOut) -> @location(0) vec4f {
    let tile = tile_neighbourhood(in.uv);
    // The centre exactly as the classic combine: a 4-tap tent over the gather.
    let sharp = textureLoad(tex_a, vec2i(in.pos.xy), 0);
    let ht = 0.75 / vec2f(textureDimensions(tex_d));
    let blurred = 0.25 * (textureSampleLevel(tex_d, lin, in.uv + vec2f(-ht.x, -ht.y), 0.0)
        + textureSampleLevel(tex_d, lin, in.uv + vec2f(ht.x, -ht.y), 0.0)
        + textureSampleLevel(tex_d, lin, in.uv + vec2f(-ht.x, ht.y), 0.0)
        + textureSampleLevel(tex_d, lin, in.uv + vec2f(ht.x, ht.y), 0.0));
    let coc_c = resolved_coc(sharp.a);
    let k = max(smoothstep(0.75, 2.5, abs(coc_c)), smoothstep(1.5, 4.0, tile.w) * smoothstep(1.5, 4.0, -blurred.a));
    let base = mix(sharp.rgb, blurred.rgb, k);
    var color = base;
    // Motion blur over the focused picture, along the tile's dominant motion,
    // each tap weighted by how far its own motion (or ours) reaches.
    let size = vec2f(textureDimensions(tex_a));
    if (params[0].y > 0.5 && dot(tile.yz, tile.yz) >= 0.5625) {
        let v_c = length(textureSampleLevel(tex_e, lin, in.uv, 0.0).xy * size * frame.optics2.x);
        let jitter = moving_noise(in.pos.xy, 1u) - 0.5;
        var sum = base;
        var weight = 1.0;
        for (var i = 0; i < 12; i++) {
            let t = (f32(i) + 0.5 + jitter) / 12.0 - 0.5;
            let offset = tile.yz * t;
            let uv = in.uv + offset / size;
            let v_s = length(textureSampleLevel(tex_e, lin, uv, 0.0).xy * size * frame.optics2.x);
            let d = length(offset);
            let w = max(clamp(1.0 - d / max(v_s * 0.5, 1e-3), 0.0, 1.0), clamp(1.0 - d / max(v_c * 0.5, 1e-3), 0.0, 1.0));
            sum += focused(uv, tile.w) * w;
            weight += w;
        }
        color = sum / weight;
    }
    // Spectral chromatic dispersion as the classic composite has it (five
    // wavelengths across the radial shift, nothing at the centre), over the
    // focused picture; the motion blur rides on top as a difference.
    let center = in.uv - 0.5;
    let aspect = vec2f(frame.cam_params.y / frame.cam_params.z, 1.0);
    if (frame.optics.z > 0.0) {
        let radial = center * length(center * aspect);
        var dispersed = vec3f(0.0);
        var norm = vec3f(0.0);
        for (var i = 0; i < 5; i++) {
            let t = f32(i) / 4.0;
            let w = spectrum(t);
            dispersed += focused(in.uv - radial * frame.optics.z * (t - 0.5) * 2.0, tile.w) * w;
            norm += w;
        }
        color = max(dispersed / norm + (color - base), vec3f(0.0));
    }
    // Bloom: the energy-conserving blend of the six-level pyramid; the streak.
    color = mix(color, textureSampleLevel(tex_b, lin, in.uv, 0.0).rgb / 6.0, frame.optics.x);
    if (params[0].w > 0.5) {
        color += textureSampleLevel(tex_f, lin, in.uv, 0.0).rgb * frame.optics.y * vec3f(0.55, 0.72, 1.0);
    }
    color += film_halation_and_starburst(in.uv, params[1].x, params[1].y);
    color *= frame.optics.w;
    let r = length(center * aspect) * 0.9;
    let cos_t = 1.0 / sqrt(1.0 + r * r);
    color *= mix(1.0, pow(cos_t, 4.0), frame.optics2.y);
    var display = tone_lut(color);
    // Film grain in display space: strongest in the mids, nothing in deep
    // black or clipped white, a new pattern every frame, one output pixel big.
    let l = dot(display, vec3f(0.2126, 0.7152, 0.0722));
    let mids = clamp(4.0 * l * (1.0 - l), 0.0, 1.0);
    display += vec3f((moving_noise(in.pos.xy, 2u) - 0.5) * 0.16 * params[0].x * mids);
    // Triangular temporal blue-noise dither of one 8-bit step.
    display += vec3f(moving_noise(in.pos.xy, 0u) - moving_noise(in.pos.xy, 3u)) * frame.optics2.z / 255.0;
    if (frame.key.x > 0.5) { return keyed(display, in.uv); }
    return vec4f(display, 1.0);
}
"#;

/// The AgX look baked into the cinematic chain's LUT.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub(crate) enum ToneLook {
    /// Today's look: a little more density and saturation than AgX's base.
    #[default]
    Punchy,
    /// AgX as Blender ships it.
    Base,
    /// Lifted, gentler contrast for pale, high-key scenes.
    Soft,
}

impl ToneLook {
    pub(crate) fn parse(name: &str) -> Self {
        match name.trim().to_ascii_lowercase().as_str() {
            "base" | "agx" | "neutral" => Self::Base,
            "soft" => Self::Soft,
            _ => Self::Punchy,
        }
    }
}

/// The cinematic finish this frame (set by the forge before `encode`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct FinishPass {
    pub(crate) grain: f32,
    pub(crate) tone: ToneLook,
    pub(crate) streak: bool,
}

pub(crate) const LUT_SIZE: u32 = 48;
const TONE_MIN_EV: f32 = -12.47393;
const TONE_RANGE_EV: f32 = 17.5;

fn mat3(m: &[[f32; 3]; 3], v: [f32; 3]) -> [f32; 3] {
    // Column-major, as the WGSL mat3x3f literals above.
    std::array::from_fn(|r| m[0][r] * v[0] + m[1][r] * v[1] + m[2][r] * v[2])
}

/// AgX (the same constants as the classic composite's `agx`), per look.
pub(crate) fn agx(color: [f32; 3], look: ToneLook) -> [f32; 3] {
    let inset = [
        [0.842479062253094, 0.0423282422610123, 0.0423756549057051],
        [0.0784335999999992, 0.878468636469772, 0.0784336],
        [0.0792237451477643, 0.0791661274605434, 0.879142973793104],
    ];
    let outset = [
        [1.19687900512017, -0.0528968517574562, -0.0529716355144438],
        [-0.0980208811401368, 1.15190312990417, -0.0980434501171241],
        [-0.0990297440797205, -0.0989611768448433, 1.15107367264116],
    ];
    let (min_ev, max_ev) = (-12.47393f32, 4.026069f32);
    let v = mat3(&inset, color.map(|c| c.max(1e-10)));
    let mut v = v.map(|c| {
        let x = ((c.log2().clamp(min_ev, max_ev)) - min_ev) / (max_ev - min_ev);
        let (x2, x4) = (x * x, x * x * x * x);
        15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232
    });
    let (power, saturation, lift) = match look {
        ToneLook::Punchy => (1.12, 1.12, 0.0),
        ToneLook::Base => (1.0, 1.0, 0.0),
        ToneLook::Soft => (0.92, 0.9, 0.012),
    };
    v = v.map(|x| x.max(0.0).powf(power));
    let l = 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
    v = v.map(|x| lift + (l + (x - l) * saturation) * (1.0 - lift));
    mat3(&outset, v).map(|x| x.clamp(0.0, 1.0))
}

/// IEEE half from a float in 0..1 (the LUT's range; rounded to nearest).
fn f16_bits(x: f32) -> u16 {
    let x = x.clamp(0.0, 65504.0);
    if x < 6.103_515_6e-5 {
        return (x / 5.960_464_5e-8).round() as u16;
    }
    let bits = x.to_bits();
    let exp = ((bits >> 23) & 0xff) as i32 - 127 + 15;
    let mant = bits & 0x7f_ffff;
    let mut h = ((exp as u32) << 10) | (mant >> 13);
    if mant & 0x1000 != 0 {
        h += 1;
    }
    h as u16
}

fn f16_value(h: u16) -> f32 {
    let exp = ((h >> 10) & 0x1f) as i32;
    let mant = (h & 0x3ff) as f32;
    if exp == 0 { mant * 5.960_464_5e-8 } else { (1.0 + mant / 1024.0) * (2.0f32).powi(exp - 15) }
}

/// The LUT's texels (half floats): AgX of each log-encoded input (red fastest).
pub(crate) fn bake_lut(look: ToneLook) -> Vec<u16> {
    let n = LUT_SIZE as usize;
    let mut out = Vec::with_capacity(n * n * n * 4);
    let at = |i: usize| (TONE_MIN_EV + i as f32 / (n - 1) as f32 * TONE_RANGE_EV).exp2();
    for b in 0..n {
        for g in 0..n {
            for r in 0..n {
                let [x, y, z] = agx([at(r), at(g), at(b)], look);
                out.extend([x, y, z, 1.0].map(f16_bits));
            }
        }
    }
    out
}

pub(crate) struct Optics {
    taa_resolve: wgpu::RenderPipeline,
    /// Resolved frames, ping-pong: last frame's is the next one's history.
    history: [(wgpu::Texture, wgpu::TextureView); 2],
    history_index: usize,
    /// The history holds last frame's picture (TAA ran then too).
    history_live: bool,
    /// Temporal antialiasing this frame (set by the forge before `encode`).
    pub(crate) taa: Option<super::taa::TaaFrame>,
    /// Keep this frame's scene for next frame's reflections even without TAA.
    pub(crate) keep_scene: bool,
    tiles: wgpu::RenderPipeline,
    dof_source: wgpu::RenderPipeline,
    dof: wgpu::RenderPipeline,
    dof_combine: wgpu::RenderPipeline,
    motion: wgpu::RenderPipeline,
    down: wgpu::RenderPipeline,
    up: wgpu::RenderPipeline,
    streak: wgpu::RenderPipeline,
    composite: wgpu::RenderPipeline,
    fxaa: wgpu::RenderPipeline,
    /// Smooth jagged edges before the composite (a stage asks: `optics.aa`).
    pub(crate) aa: bool,
    tiles_pre: wgpu::RenderPipeline,
    tile_pre_map: (wgpu::Texture, wgpu::TextureView),
    /// Fogged scene at internal render resolution (may differ from output when upscaling).
    fog_scene: (wgpu::Texture, wgpu::TextureView),
    /// This frame starts from this picture instead (the G-buffer's, when
    /// there is no haze to composite); taken by `encode`.
    pub(crate) direct: Option<(wgpu::Texture, wgpu::TextureView)>,
    /// Depth of field, bloom and the anamorphic streak run this frame
    /// (amount above 0); off, their passes are skipped.
    pub(crate) focus_on: bool,
    pub(crate) bloom_on: bool,
    pub(crate) streak_on: bool,
    /// Film halation (0..1), aperture diffraction starbursts (0..1), swirled cat's-eye bokeh (0..1), HDR denoise (0..1).
    pub(crate) halation: f32,
    pub(crate) starburst: f32,
    pub(crate) cats_eye: f32,
    pub(crate) denoise: f32,
    denoise_pipe: wgpu::RenderPipeline,
    denoise_out: Option<(wgpu::Texture, wgpu::TextureView)>,
    /// Full-res ping-pong for DoF, motion blur and FXAA.
    scene_a: (wgpu::Texture, wgpu::TextureView),
    scene_b: (wgpu::Texture, wgpu::TextureView),
    dof_source_half: (wgpu::Texture, wgpu::TextureView),
    dof_half: (wgpu::Texture, wgpu::TextureView),
    tile_map: (wgpu::Texture, wgpu::TextureView),
    bloom_down: Vec<(wgpu::Texture, wgpu::TextureView)>,
    bloom_up: Vec<(wgpu::Texture, wgpu::TextureView)>,
    streak_a: (wgpu::Texture, wgpu::TextureView),
    streak_b: (wgpu::Texture, wgpu::TextureView),
    /// The cinematic chain this frame (None: the classic chain).
    pub(crate) finish: Option<FinishPass>,
    final_pass: wgpu::RenderPipeline,
    bloom_settle: wgpu::RenderPipeline,
    /// Sharpening after a temporal upscale, into its own target (made on
    /// the first upscaled frame).
    cas: wgpu::RenderPipeline,
    cas_out: Option<(wgpu::Texture, wgpu::TextureView)>,
    /// The settled first bloom level, ping-pong (last frame's is the history).
    settled: [(wgpu::Texture, wgpu::TextureView); 2],
    settled_index: usize,
    settled_live: bool,
    /// The baked AgX LUT and the look it holds.
    lut: Option<(ToneLook, wgpu::Texture, wgpu::TextureView)>,
}

impl Optics {
    /// Bake (or re-bake on a look change) the cinematic chain's tone LUT.
    pub(crate) fn ensure_lut(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, look: ToneLook) {
        if self.lut.as_ref().is_some_and(|(held, _, _)| *held == look) {
            return;
        }
        use wgpu::util::DeviceExt;
        let texture = device.create_texture_with_data(
            queue,
            &wgpu::TextureDescriptor {
                label: Some("Forge AgX LUT"),
                size: wgpu::Extent3d { width: LUT_SIZE, height: LUT_SIZE, depth_or_array_layers: LUT_SIZE },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D3,
                format: wgpu::TextureFormat::Rgba16Float,
                usage: wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            },
            wgpu::util::TextureDataOrder::LayerMajor,
            bytemuck::cast_slice(&bake_lut(look)),
        );
        let view = texture.create_view(&Default::default());
        self.lut = Some((look, texture, view));
    }

    /// `output_format`: the display-encoded picture's format (`OUTPUT_FORMAT`,
    /// or a layer slot's own, e.g. Rgba16Float).
    pub(crate) fn new(device: &wgpu::Device, kit: &PostKit, width: u32, height: u32, output_format: wgpu::TextureFormat) -> Self {
        let module = kit.module(device, "Forge Optics", &format!("{SHADER}{}", super::taa::TAA_WGSL));
        let pipeline = |entry, format| kit.pipeline(device, &module, entry, format);
        let hdr = |label: &str, w: u32, h: u32| target_texture(device, label, w.max(1), h.max(1), HDR_FORMAT);
        let levels: Vec<(u32, u32)> = (0..BLOOM_LEVELS).map(|level| bloom_level_size(width, height, level)).collect();
        let (sw, sh) = levels[1];
        Self {
            taa_resolve: pipeline("fs_taa", HDR_FORMAT),
            history: [hdr("Forge TAA History A", width, height), hdr("Forge TAA History B", width, height)],
            history_index: 0,
            history_live: false,
            taa: None,
            keep_scene: false,
            tiles: pipeline("fs_tiles", HDR_FORMAT),
            tiles_pre: pipeline("fs_tiles_pre", HDR_FORMAT),
            tile_pre_map: hdr("Forge Tiles Quarter", width.div_ceil(TILE / 4), height.div_ceil(TILE / 4)),
            dof_source: pipeline("fs_dof_source", HDR_FORMAT),
            dof: pipeline("fs_dof", HDR_FORMAT),
            dof_combine: pipeline("fs_dof_combine", HDR_FORMAT),
            motion: pipeline("fs_motion", HDR_FORMAT),
            down: pipeline("fs_down", HDR_FORMAT),
            up: pipeline("fs_up", HDR_FORMAT),
            streak: pipeline("fs_streak", HDR_FORMAT),
            composite: pipeline("fs_composite", output_format),
            fxaa: pipeline("fs_fxaa", HDR_FORMAT),
            aa: false,
            fog_scene: hdr("Forge Fog Scene", width, height),
            direct: None,
            focus_on: true,
            bloom_on: true,
            streak_on: true,
            halation: 0.0,
            starburst: 0.0,
            cats_eye: 0.0,
            denoise: 0.0,
            denoise_pipe: pipeline("fs_denoise", HDR_FORMAT),
            denoise_out: None,
            scene_a: hdr("Forge Scene A", width, height),
            scene_b: hdr("Forge Scene B", width, height),
            dof_source_half: hdr("Forge DoF Source", width.div_ceil(2), height.div_ceil(2)),
            dof_half: hdr("Forge DoF Half", width.div_ceil(2), height.div_ceil(2)),
            tile_map: hdr("Forge Tiles", width.div_ceil(TILE), height.div_ceil(TILE)),
            bloom_down: levels.iter().map(|&(w, h)| hdr("Forge Bloom Down", w, h)).collect(),
            bloom_up: levels.iter().map(|&(w, h)| hdr("Forge Bloom Up", w, h)).collect(),
            streak_a: hdr("Forge Streak A", sw, sh / 2),
            streak_b: hdr("Forge Streak B", sw, sh / 2),
            finish: None,
            final_pass: pipeline("fs_final", output_format),
            bloom_settle: pipeline("fs_bloom_settle", HDR_FORMAT),
            cas: pipeline("fs_cas", HDR_FORMAT),
            cas_out: None,
            settled: [hdr("Forge Bloom Settled A", levels[0].0, levels[0].1), hdr("Forge Bloom Settled B", levels[0].0, levels[0].1)],
            settled_index: 0,
            settled_live: false,
            lut: None,
        }
    }

    pub(crate) fn output_width(&self) -> u32 {
        self.history[0].0.size().width
    }

    pub(crate) fn output_height(&self) -> u32 {
        self.history[0].0.size().height
    }

    pub(crate) fn reset_history(&mut self) {
        self.settled_live = false;
    }

    /// Resize the internal fog input texture when temporal render scale changes,
    /// keeping full-resolution history and lens targets intact.
    pub(crate) fn set_render_size(&mut self, device: &wgpu::Device, render_w: u32, render_h: u32) {
        let size = self.fog_scene.0.size();
        if size.width == render_w.max(1) && size.height == render_h.max(1) {
            return;
        }
        self.fog_scene = target_texture(device, "Forge Fog Scene", render_w.max(1), render_h.max(1), HDR_FORMAT);
        self.history_live = false;
    }

    /// Last frame's settled scene (HDR, before focus and blur): TAA's
    /// history, or the copy kept for reflections.
    pub(crate) fn previous_scene(&self) -> &wgpu::TextureView {
        &self.history[self.history_index].1
    }

    /// Where the fog pass writes the scene the optics start from.
    pub(crate) fn scene_view(&self) -> &wgpu::TextureView {
        self.direct.as_ref().map_or(&self.fog_scene.1, |(_, view)| view)
    }

    /// The same texture, for a copy from another producer (the path tracer).
    pub(crate) fn scene_texture(&self) -> &wgpu::Texture {
        &self.fog_scene.0
    }

    #[allow(clippy::too_many_arguments)]
    pub(crate) fn encode(
        &mut self,
        device: &wgpu::Device,
        encoder: &mut wgpu::CommandEncoder,
        kit: &PostKit,
        frame: &wgpu::Buffer,
        targets: &FrameTargets,
        output: &wgpu::TextureView,
        moving: bool,
    ) {
        let depth = &targets.depth.1;
        let run = |encoder: &mut wgpu::CommandEncoder, timing: &'static str,
                   pipeline: &wgpu::RenderPipeline,
                   a: Option<&wgpu::TextureView>,
                   b: Option<&wgpu::TextureView>,
                   c: Option<&wgpu::TextureView>,
                   p: [f32; 4],
                   target: &wgpu::TextureView| {
            kit.run(device, encoder, pipeline, frame, PostBindings { a, b, c, depth, volume: None, params: [p, [0.0; 4]], timing: Some(timing), d: None, e: None, f: None }, target);
        };
        let velocity = &targets.velocity.1;
        // The picture the lens starts from: the fogged scene, or the G-buffer's own.
        let direct = self.direct.take();
        let (scene_tex, scene_view) = match direct.as_ref() {
            Some((texture, view)) => (texture, view),
            None => (&self.fog_scene.0, &self.fog_scene.1),
        };
        let out_size = self.history[0].0.size();
        let render_size = scene_tex.size();
        let upscaled = self.taa.is_some() && render_size != out_size;
        let cas_on = self.taa.is_some();
        if cas_on && self.cas_out.as_ref().is_none_or(|t| t.0.size() != out_size) {
            self.cas_out = Some(target_texture(device, "Forge Sharpened", out_size.width, out_size.height, HDR_FORMAT));
        } else if !cas_on {
            self.cas_out = None;
        }
        // Temporal antialiasing first, on the fogged HDR scene: everything
        // after (focus, blur, bloom) sees the settled picture.
        let resolved = match self.taa {
            Some(taa) => {
                let reset = taa.reset || !self.history_live;
                let history = self.history_index;
                self.history_index = 1 - history;
                self.history_live = true;
                let next = &self.history[self.history_index].1;
                kit.run(device, encoder, &self.taa_resolve, frame, PostBindings {
                    a: Some(scene_view), b: Some(velocity), c: Some(&self.history[history].1), depth, volume: None,
                    params: [[if reset { 1.0 } else { 0.0 }, if taa.reactive { 1.0 } else { 0.0 }, 0.0, 0.0], [0.0; 4]], timing: Some("forge-taa"),
                    d: Some(&targets.norm_rough.1), e: None, f: None,
                }, next);
                next
            }
            None => {
                self.history_live = false;
                if self.keep_scene && scene_tex.size() == self.history[0].0.size() {
                    // Reflections read last frame's picture: keep a copy
                    // before focus and blur reuse the scene texture.
                    self.history_index = 1 - self.history_index;
                    encoder.copy_texture_to_texture(scene_tex.as_image_copy(), self.history[self.history_index].0.as_image_copy(), scene_tex.size());
                }
                scene_view
            }
        };
        // Contrast-Adaptive Micro-Sharpening (RCAS): restores subpixel crispness
        // after TAA without feeding sharpening back into history (gentle 0.22 at
        // native 1:1, scaling up to 0.80 under temporal upscaling).
        let resolved = match self.cas_out.as_ref() {
            Some((_, sharpened)) if cas_on => {
                let ratio = render_size.width as f32 / out_size.width.max(1) as f32;
                let amount = if upscaled { ((1.0 - ratio) * 2.0).clamp(0.25, 0.8) } else { 0.22 };
                run(encoder, "forge-cas", &self.cas, Some(resolved), None, None, [amount, 0.0, 0.0, 0.0], sharpened);
                sharpened
            }
            _ => resolved,
        };
        // Edge-preserving HDR denoise + firefly suppression before DoF & bloom.
        let denoise_on = self.denoise > 0.001;
        if denoise_on && self.denoise_out.as_ref().is_none_or(|t| t.0.size() != out_size) {
            self.denoise_out = Some(target_texture(device, "Forge Denoised", out_size.width, out_size.height, HDR_FORMAT));
        } else if !denoise_on {
            self.denoise_out = None;
        }
        let resolved = match self.denoise_out.as_ref() {
            Some((_, denoised)) if denoise_on => {
                run(encoder, "forge-denoise", &self.denoise_pipe, Some(resolved), None, None, [self.denoise.clamp(0.0, 1.0), 0.0, 0.0, 0.0], denoised);
                denoised
            }
            _ => resolved,
        };
        if self.finish.is_none() {
            self.settled_live = false;
        }
        // The classic chain skips what has nothing to do: focus with no
        // circle of confusion, tiles with no focus and nothing moving, bloom
        // and streak at zero (the composite weighs them by their amounts).
        let classic = self.finish.is_none();
        let focus = !classic || self.focus_on;
        let glow = !classic || self.bloom_on || self.streak_on || self.halation > 0.001 || self.starburst > 0.001;
        if focus || moving {
            run(encoder, "forge-tiles-pre", &self.tiles_pre, Some(resolved), Some(velocity), None, [0.0; 4], &self.tile_pre_map.1);
            run(encoder, "forge-tiles", &self.tiles, Some(&self.tile_pre_map.1), None, None, [0.0; 4], &self.tile_map.1);
        }
        if focus || glow {
            run(encoder, "forge-dof-source", &self.dof_source, Some(resolved), None, None, [0.0; 4], &self.dof_source_half.1);
        }
        if focus {
            run(encoder, "forge-dof", &self.dof, Some(&self.dof_source_half.1), None, Some(&self.tile_map.1), [self.cats_eye, 0.0, 0.0, 0.0], &self.dof_half.1);
        }
        if let (Some(finish), Some((_, _, lut))) = (self.finish, self.lut.as_ref()) {
            // Edge antialiasing, when asked, before the fused pass (it keeps alpha).
            let scene = if self.aa {
                run(encoder, "forge-fxaa", &self.fxaa, Some(resolved), None, None, [0.0; 4], &self.scene_a.1);
                &self.scene_a.1
            } else {
                resolved
            };
            // The first level settles against its history before the pyramid
            // continues from it.
            run(encoder, "forge-down", &self.down, Some(&self.dof_source_half.1), None, None, [1.0, 0.5, 0.0, 0.0], &self.bloom_down[0].1);
            let held = self.settled_index;
            self.settled_index = 1 - held;
            let reset = !self.settled_live || self.taa.is_some_and(|t| t.reset);
            self.settled_live = true;
            run(encoder, "forge-bloom-settle", &self.bloom_settle, Some(&self.bloom_down[0].1), Some(velocity), Some(&self.settled[held].1),
                [if reset { 1.0 } else { 0.0 }, 0.8, 0.35, 0.0], &self.settled[self.settled_index].1);
            let first = &self.settled[self.settled_index].1;
            let mut source = first;
            for target in self.bloom_down.iter().skip(1) {
                run(encoder, "forge-down", &self.down, Some(source), None, None, [0.0; 4], &target.1);
                source = &target.1;
            }
            let last = BLOOM_LEVELS - 1;
            let mut coarser = &self.bloom_down[last].1;
            for level in (0..last).rev() {
                let this = if level == 0 { first } else { &self.bloom_down[level].1 };
                run(encoder, "forge-up", &self.up, Some(coarser), Some(this), None, [1.0, 0.0, 0.0, 0.0], &self.bloom_up[level].1);
                coarser = &self.bloom_up[level].1;
            }
            if finish.streak {
                run(encoder, "forge-streak", &self.streak, Some(&self.bloom_down[1].1), None, None, [1.0, 1.0, 0.0, 0.0], &self.streak_a.1);
                run(encoder, "forge-streak", &self.streak, Some(&self.streak_a.1), None, None, [4.0, 0.0, 0.0, 0.0], &self.streak_b.1);
                run(encoder, "forge-streak", &self.streak, Some(&self.streak_b.1), None, None, [14.0, 0.0, 0.0, 0.0], &self.streak_a.1);
            }
            kit.run(device, encoder, &self.final_pass, frame, PostBindings {
                a: Some(scene), b: Some(&self.bloom_up[0].1), c: Some(&self.tile_map.1), depth, volume: Some(lut),
                params: [[finish.grain, if moving { 1.0 } else { 0.0 }, LUT_SIZE as f32, if finish.streak { 1.0 } else { 0.0 }], [self.halation, self.starburst, 0.0, 0.0]],
                timing: Some("forge-final"), d: Some(&self.dof_half.1), e: Some(velocity), f: finish.streak.then_some(&self.streak_a.1),
            }, output);
            return;
        }
        let focused = if focus {
            run(encoder, "forge-dof-combine", &self.dof_combine, Some(resolved), Some(&self.dof_half.1), Some(&self.tile_map.1), [0.0; 4], &self.scene_b.1);
            &self.scene_b.1
        } else {
            resolved
        };
        // Motion blur only when something moved (camera or a mesh).
        let blurred = if moving {
            run(encoder, "forge-motion", &self.motion, Some(focused), Some(velocity), Some(&self.tile_map.1), [0.0; 4], &self.scene_a.1);
            &self.scene_a.1
        } else {
            focused
        };
        // Edge antialiasing into whichever scene texture is free.
        let blurred = if self.aa {
            let free = if moving { &self.scene_b.1 } else { &self.scene_a.1 };
            run(encoder, "forge-fxaa", &self.fxaa, Some(blurred), None, None, [0.0; 4], free);
            free
        } else {
            blurred
        };
        // Bloom starts from the half-resolution DoF source (each 2x2's mean):
        // the same footprint as the full frame at half the spacing, without
        // a full-resolution pass. Bloom is too soft to tell the focus apart.
        if glow {
            let mut source = &self.dof_source_half.1;
            for (level, target) in self.bloom_down.iter().enumerate() {
                let params = if level == 0 { [1.0, 0.5, 0.0, 0.0] } else { [0.0; 4] };
                run(encoder, "forge-down", &self.down, Some(source), None, None, params, &target.1);
                source = &target.1;
            }
        }
        if self.bloom_on || self.halation > 0.001 || self.starburst > 0.001 {
            let last = BLOOM_LEVELS - 1;
            let mut coarser = &self.bloom_down[last].1;
            for level in (0..last).rev() {
                run(encoder, "forge-up", &self.up, Some(coarser), Some(&self.bloom_down[level].1), None, [1.0, 0.0, 0.0, 0.0], &self.bloom_up[level].1);
                coarser = &self.bloom_up[level].1;
            }
        }
        if self.streak_on {
            run(encoder, "forge-streak", &self.streak, Some(&self.bloom_down[1].1), None, None, [1.0, 1.0, 0.0, 0.0], &self.streak_a.1);
            run(encoder, "forge-streak", &self.streak, Some(&self.streak_a.1), None, None, [4.0, 0.0, 0.0, 0.0], &self.streak_b.1);
            run(encoder, "forge-streak", &self.streak, Some(&self.streak_b.1), None, None, [14.0, 0.0, 0.0, 0.0], &self.streak_a.1);
        }
        run(encoder, "forge-composite", &self.composite, Some(blurred), Some(&self.bloom_up[0].1), Some(&self.streak_a.1), [self.halation, self.starburst, 0.0, 0.0], output);
    }
}

#[test]
fn tone_lut_matches_agx_and_stays_monotonic() {
    // Today's look is what the punchy LUT holds.
    let mid = agx([0.18; 3], ToneLook::Punchy);
    assert!(mid[0] > 0.2 && mid[0] < 0.6, "{mid:?}");
    for look in [ToneLook::Punchy, ToneLook::Base, ToneLook::Soft] {
        let mut last = -1.0;
        for i in 0..200 {
            let x = (i as f32 / 199.0 * 17.0 - 12.0).exp2();
            let y = agx([x; 3], look)[1];
            assert!(y >= last - 1e-5, "{look:?} not monotonic at {x}");
            last = y;
        }
        assert!(agx([64.0; 3], look)[0] > 0.97, "{look:?} white");
        assert!(agx([1e-6; 3], look)[0] < 0.03, "{look:?} black");
    }
    let lut = bake_lut(ToneLook::Punchy);
    assert_eq!(lut.len(), (LUT_SIZE * LUT_SIZE * LUT_SIZE * 4) as usize);
    // The LUT's grid point nearest 0.18 grey reproduces AgX there.
    let n = LUT_SIZE as usize;
    let i = (((0.18f32.log2() - TONE_MIN_EV) / TONE_RANGE_EV) * (n - 1) as f32).round() as usize;
    let x = (TONE_MIN_EV + i as f32 / (n - 1) as f32 * TONE_RANGE_EV).exp2();
    let texel = ((i * n + i) * n + i) * 4;
    assert!((f16_value(lut[texel + 1]) - agx([x; 3], ToneLook::Punchy)[1]).abs() < 2e-3);
}

#[test]
fn temporal_lens_module_validates_without_adapter() {
    let code = format!("{}{}{}{}", super::FRAME_PRELUDE, super::POST_PRELUDE, SHADER, super::taa::TAA_WGSL);
    let module = naga::front::wgsl::parse_str(&code).unwrap_or_else(|e| panic!("{}", e.emit_to_string(&code)));
    naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::empty())
        .validate(&module).unwrap();
}
