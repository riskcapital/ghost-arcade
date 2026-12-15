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

use super::gbuffer::{FrameTargets, HDR_FORMAT, target_texture};
use super::{PostBindings, PostKit};
use crate::audio_visuals::hdr_post::{BLOOM_LEVELS, bloom_level_size};

pub(crate) const OUTPUT_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8Unorm;
const TILE: u32 = 16;

const SHADER: &str = r#"
fn texel_a() -> vec2f { return 1.0 / vec2f(textureDimensions(tex_a)); }

// --- tiles: x = max |coc| (px), yz = longest motion (px), w = largest
// near-field (in front of focus) CoC, so the near blur can be dilated.
// In two steps for parallelism: each quarter-resolution texel reduces its
// 4x4 block (every other texel), then each tile reduces 4x4 of those.
@fragment
fn fs_tiles_pre(in: FullOut) -> @location(0) vec4f {
    let base = vec2i(in.pos.xy) * 4;
    let size = vec2i(textureDimensions(tex_a));
    var max_coc = 0.0;
    var near = 0.0;
    var motion = vec2f(0.0);
    for (var y = 0; y < 4; y += 2) {
        for (var x = 0; x < 4; x += 2) {
            let p = min(base + vec2i(x, y), size - 1);
            let coc = textureLoad(tex_a, p, 0).a;
            max_coc = max(max_coc, abs(coc));
            near = max(near, -coc);
            let v = textureLoad(tex_b, p, 0).xy * vec2f(size) * frame.optics2.x;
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

// Six aperture blades: the radius of a hexagon at angle a.
fn aperture(a: f32) -> f32 {
    let sector = PI / 3.0;
    let m = a - sector * floor(a / sector) - sector * 0.5;
    return cos(sector * 0.5) / cos(m);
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
    return vec4f((a.rgb + b.rgb + c.rgb + d.rgb) * 0.25, min(min(a.a, b.a), min(c.a, d.a)));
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
        let s = textureLoad(tex_a, clamp(vec2i(in.pos.xy + vec2f(cos(a), sin(a)) * r * 0.5), vec2i(0), size), 0);
        var coc_s = abs(s.a);
        // A sample behind this pixel may not blur over it beyond this
        // pixel's own blur: sharp edges stay sharp against bokeh.
        if (s.a > coc_c) { coc_s = min(coc_s, abs(coc_c) + 1.0); }
        let cover = clamp(coc_s - r + 1.0, 0.0, 1.0);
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
    let own = smoothstep(0.75, 2.5, abs(sharp.a));
    let near_tiles = tile_neighbourhood(in.uv).w;
    // Behind focus, or sharp: only the spill of a nearer blur counts.
    let spill = smoothstep(1.5, 4.0, near_tiles) * smoothstep(1.5, 4.0, -blurred.a);
    let k = max(own, spill);
    return vec4f(mix(sharp.rgb, blurred.rgb, k), sharp.a);
}

// --- motion blur
@fragment
fn fs_motion(in: FullOut) -> @location(0) vec4f {
    let center = textureLoad(tex_a, vec2i(in.pos.xy), 0);
    let tile = tile_neighbourhood(in.uv);
    if (dot(tile.yz, tile.yz) < 0.5625) { return center; }
    let size = vec2f(textureDimensions(tex_a));
    let v_c = length(textureLoad(tex_b, vec2i(in.pos.xy), 0).xy * size * frame.optics2.x);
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

// --- temporal antialiasing. tex_a: this (jittered) frame, tex_b: velocity
// (uv from history to now), tex_c: the history, params[0].x: start over.
// Neighbourhood statistics in tonemapped YCoCg, so the colour box is tight
// around real edges and one highlight cannot stretch it.
fn taa_tm(c: vec3f) -> vec3f { return c / (1.0 + luma(c) * frame.optics.w); }
fn taa_itm(c: vec3f) -> vec3f { return c / max(1.0 - luma(c) * frame.optics.w, 1e-4); }
fn to_ycocg(c: vec3f) -> vec3f {
    return vec3f(dot(c, vec3f(0.25, 0.5, 0.25)), dot(c, vec3f(0.5, 0.0, -0.5)), dot(c, vec3f(-0.25, 0.5, -0.25)));
}
fn from_ycocg(c: vec3f) -> vec3f { return vec3f(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }

// Catmull-Rom history in five bilinear taps: sharp under subpixel motion.
fn taa_history(uv: vec2f) -> vec3f {
    let size = vec2f(textureDimensions(tex_c));
    let p = uv * size - 0.5;
    let tc = floor(p) + 0.5;
    let f = p - floor(p);
    let w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
    let w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
    let w2 = f * (0.5 + f * (2.0 - 1.5 * f));
    let w3 = f * f * (-0.5 + 0.5 * f);
    let w12 = w1 + w2;
    let t0 = (tc - 1.0) / size;
    let t3 = (tc + 2.0) / size;
    let t12 = (tc + w2 / w12) / size;
    var c = textureSampleLevel(tex_c, lin, vec2f(t12.x, t0.y), 0.0).rgb * (w12.x * w0.y);
    c += textureSampleLevel(tex_c, lin, vec2f(t0.x, t12.y), 0.0).rgb * (w0.x * w12.y);
    c += textureSampleLevel(tex_c, lin, t12, 0.0).rgb * (w12.x * w12.y);
    c += textureSampleLevel(tex_c, lin, vec2f(t3.x, t12.y), 0.0).rgb * (w3.x * w12.y);
    c += textureSampleLevel(tex_c, lin, vec2f(t12.x, t3.y), 0.0).rgb * (w12.x * w3.y);
    let w = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
    return max(c / w, vec3f(0.0));
}

// Where a surface at `depth` behind this pixel sat last frame (the camera
// alone moved it): for pixels no mesh wrote a velocity to (sky, glass).
fn taa_camera_reproject(uv: vec2f, depth: f32) -> vec2f {
    let world = frame.inv_view_proj * vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, depth, 1.0);
    let prev = frame.prev_view_proj * world;
    let ndc = prev.xy / select(prev.w, 1e-6, abs(prev.w) < 1e-6);
    return vec2f(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
}

fn taa_clip(h: vec3f, lo: vec3f, hi: vec3f) -> vec3f {
    let c = 0.5 * (hi + lo);
    let e = 0.5 * (hi - lo) + vec3f(1e-5);
    let v = h - c;
    let a = abs(v / e);
    let m = max(a.x, max(a.y, a.z));
    return select(h, c + v / m, m > 1.0);
}

@fragment
fn fs_taa(in: FullOut) -> @location(0) vec4f {
    let size = vec2i(textureDimensions(tex_a));
    let p = vec2i(in.pos.xy);
    let center = textureLoad(tex_a, p, 0);
    var m1 = vec3f(0.0);
    var m2 = vec3f(0.0);
    var lo = vec3f(1e9);
    var hi = vec3f(-1e9);
    var nearest = 2.0;
    var near_p = p;
    for (var y = -1; y <= 1; y++) {
        for (var x = -1; x <= 1; x++) {
            let q = clamp(p + vec2i(x, y), vec2i(0), size - 1);
            let c = to_ycocg(taa_tm(textureLoad(tex_a, q, 0).rgb));
            m1 += c;
            m2 += c * c;
            lo = min(lo, c);
            hi = max(hi, c);
            let d = textureLoad(depth_tex, q, 0);
            if (d < nearest) { nearest = d; near_p = q; }
        }
    }
    // The nearest surface's motion, so edges move with the object in front.
    let vel = textureLoad(tex_b, near_p, 0).xy;
    var prev_uv = in.uv - vel;
    if (vel.x == 0.0 && vel.y == 0.0) { prev_uv = taa_camera_reproject(in.uv, nearest); }
    if (params[0].x > 0.5 || any(prev_uv < vec2f(0.0)) || any(prev_uv > vec2f(1.0))) { return center; }
    let mean = m1 / 9.0;
    let sigma = sqrt(max(m2 / 9.0 - mean * mean, vec3f(0.0)));
    // The neighbourhood's full min-max box, widened toward the variance box
    // only where it is wider: animated glass sparkles land somewhere new each
    // frame, and a tight box would strip their light from the history.
    let spread = max(hi - lo, sigma * 2.5);
    let history = taa_clip(to_ycocg(taa_tm(taa_history(prev_uv))), mean - spread, mean + spread);
    // Settle over ~12 frames when still; follow faster when moving.
    let speed = length(vel * vec2f(size));
    var alpha = mix(0.08, 0.22, clamp(speed / 16.0, 0.0, 1.0));
    // Reactive pixels (animated glass marks its roughness + 2): their
    // sparkle lands somewhere new each frame, so history would only dim it.
    // Mostly this frame there, a little history to soften the stair-steps.
    if (textureLoad(tex_d, p, 0).w > 1.5) { alpha = max(alpha, 0.8); }
    // Blend in linear light: averaging compressed values would darken
    // sparkling glass and dim the highlights bloom and streaks feed on.
    let rgb = mix(taa_itm(from_ycocg(history)), center.rgb, alpha);
    if (any(rgb != rgb)) { return center; }
    return vec4f(max(rgb, vec3f(0.0)), center.a);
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

@fragment
fn fs_composite(in: FullOut) -> @location(0) vec4f {
    let center = in.uv - 0.5;
    let aspect = vec2f(frame.cam_params.y / frame.cam_params.z, 1.0);
    let radial = center * length(center * aspect);
    var scene = vec3f(0.0);
    var norm = vec3f(0.0);
    for (var i = 0; i < 5; i++) {
        let t = f32(i) / 4.0;
        let w = spectrum(t);
        let uv = in.uv - radial * frame.optics.z * (t - 0.5) * 2.0;
        scene += textureSampleLevel(tex_a, lin, uv, 0.0).rgb * w;
        norm += w;
    }
    scene /= norm;
    let bloom = textureSampleLevel(tex_b, lin, in.uv, 0.0).rgb / 6.0;
    let streak = textureSampleLevel(tex_c, lin, in.uv, 0.0).rgb;
    var color = mix(scene, bloom, frame.optics.x) + streak * frame.optics.y * vec3f(0.55, 0.72, 1.0);
    color *= frame.optics.w;
    // Natural vignette: cos^4 falloff of a lens about this wide.
    let r = length(center * aspect) * 0.9;
    let cos_t = 1.0 / sqrt(1.0 + r * r);
    color *= mix(1.0, pow(cos_t, 4.0), frame.optics2.y);
    var display = agx(color);
    // Triangular blue-noise dither of one 8-bit step.
    let n = blue_noise(in.pos.xy, 0u) - blue_noise(in.pos.xy, 3u);
    display += vec3f(n) * frame.optics2.z / 255.0;
    return vec4f(display, 1.0);
}
"#;

/// This frame's temporal antialiasing: drop the history (a cut, a seek,
/// the first frame) or blend into it.
#[derive(Clone, Copy, Debug)]
pub(crate) struct TaaFrame {
    pub(crate) reset: bool,
}

pub(crate) struct Optics {
    taa_resolve: wgpu::RenderPipeline,
    /// Resolved frames, ping-pong: last frame's is the next one's history.
    history: [(wgpu::Texture, wgpu::TextureView); 2],
    history_index: usize,
    /// The history holds last frame's picture (TAA ran then too).
    history_live: bool,
    /// Temporal antialiasing this frame (set by the forge before `encode`).
    pub(crate) taa: Option<TaaFrame>,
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
    /// Fogged scene (alpha: CoC), then ping-pong for DoF and motion blur.
    scene_a: (wgpu::Texture, wgpu::TextureView),
    scene_b: (wgpu::Texture, wgpu::TextureView),
    dof_source_half: (wgpu::Texture, wgpu::TextureView),
    dof_half: (wgpu::Texture, wgpu::TextureView),
    tile_map: (wgpu::Texture, wgpu::TextureView),
    bloom_down: Vec<(wgpu::Texture, wgpu::TextureView)>,
    bloom_up: Vec<(wgpu::Texture, wgpu::TextureView)>,
    streak_a: (wgpu::Texture, wgpu::TextureView),
    streak_b: (wgpu::Texture, wgpu::TextureView),
}

impl Optics {
    /// `output_format`: the display-encoded picture's format (`OUTPUT_FORMAT`,
    /// or a layer slot's own, e.g. Rgba16Float).
    pub(crate) fn new(device: &wgpu::Device, kit: &PostKit, width: u32, height: u32, output_format: wgpu::TextureFormat) -> Self {
        let module = kit.module(device, "Forge Optics", SHADER);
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
            scene_a: hdr("Forge Scene A", width, height),
            scene_b: hdr("Forge Scene B", width, height),
            dof_source_half: hdr("Forge DoF Source", width.div_ceil(2), height.div_ceil(2)),
            dof_half: hdr("Forge DoF Half", width.div_ceil(2), height.div_ceil(2)),
            tile_map: hdr("Forge Tiles", width.div_ceil(TILE), height.div_ceil(TILE)),
            bloom_down: levels.iter().map(|&(w, h)| hdr("Forge Bloom Down", w, h)).collect(),
            bloom_up: levels.iter().map(|&(w, h)| hdr("Forge Bloom Up", w, h)).collect(),
            streak_a: hdr("Forge Streak A", sw, sh / 2),
            streak_b: hdr("Forge Streak B", sw, sh / 2),
        }
    }

    /// Last frame's settled scene (HDR, before focus and blur): TAA's
    /// history, or the copy kept for reflections.
    pub(crate) fn previous_scene(&self) -> &wgpu::TextureView {
        &self.history[self.history_index].1
    }

    /// Where the fog pass writes the scene the optics start from.
    pub(crate) fn scene_view(&self) -> &wgpu::TextureView {
        &self.scene_a.1
    }

    /// The same texture, for a copy from another producer (the path tracer).
    pub(crate) fn scene_texture(&self) -> &wgpu::Texture {
        &self.scene_a.0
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
        let run = |encoder: &mut wgpu::CommandEncoder,
                   pipeline: &wgpu::RenderPipeline,
                   a: Option<&wgpu::TextureView>,
                   b: Option<&wgpu::TextureView>,
                   c: Option<&wgpu::TextureView>,
                   p: [f32; 4],
                   target: &wgpu::TextureView| {
            kit.run(device, encoder, pipeline, frame, PostBindings { a, b, c, depth, volume: None, params: [p, [0.0; 4]], timing: None, d: None }, target);
        };
        let velocity = &targets.velocity.1;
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
                    a: Some(&self.scene_a.1), b: Some(velocity), c: Some(&self.history[history].1), depth, volume: None,
                    params: [[if reset { 1.0 } else { 0.0 }, 0.0, 0.0, 0.0], [0.0; 4]], timing: Some("forge-taa"),
                    d: Some(&targets.norm_rough.1),
                }, next);
                next
            }
            None => {
                self.history_live = false;
                if self.keep_scene {
                    // Reflections read last frame's picture: keep a copy
                    // before focus and blur reuse the scene texture.
                    self.history_index = 1 - self.history_index;
                    encoder.copy_texture_to_texture(self.scene_a.0.as_image_copy(), self.history[self.history_index].0.as_image_copy(), self.scene_a.0.size());
                }
                &self.scene_a.1
            }
        };
        run(encoder, &self.tiles_pre, Some(resolved), Some(velocity), None, [0.0; 4], &self.tile_pre_map.1);
        run(encoder, &self.tiles, Some(&self.tile_pre_map.1), None, None, [0.0; 4], &self.tile_map.1);
        run(encoder, &self.dof_source, Some(resolved), None, None, [0.0; 4], &self.dof_source_half.1);
        run(encoder, &self.dof, Some(&self.dof_source_half.1), None, Some(&self.tile_map.1), [0.0; 4], &self.dof_half.1);
        run(encoder, &self.dof_combine, Some(resolved), Some(&self.dof_half.1), Some(&self.tile_map.1), [0.0; 4], &self.scene_b.1);
        // Motion blur only when something moved (camera or a mesh).
        let blurred = if moving {
            run(encoder, &self.motion, Some(&self.scene_b.1), Some(velocity), Some(&self.tile_map.1), [0.0; 4], &self.scene_a.1);
            &self.scene_a.1
        } else {
            &self.scene_b.1
        };
        // Edge antialiasing into whichever scene texture is free.
        let blurred = if self.aa {
            let free = if moving { &self.scene_b.1 } else { &self.scene_a.1 };
            run(encoder, &self.fxaa, Some(blurred), None, None, [0.0; 4], free);
            free
        } else {
            blurred
        };
        // Bloom starts from the half-resolution DoF source (each 2x2's mean):
        // the same footprint as the full frame at half the spacing, without
        // a full-resolution pass. Bloom is too soft to tell the focus apart.
        let mut source = &self.dof_source_half.1;
        for (level, target) in self.bloom_down.iter().enumerate() {
            let params = if level == 0 { [1.0, 0.5, 0.0, 0.0] } else { [0.0; 4] };
            run(encoder, &self.down, Some(source), None, None, params, &target.1);
            source = &target.1;
        }
        let last = BLOOM_LEVELS - 1;
        let mut coarser = &self.bloom_down[last].1;
        for level in (0..last).rev() {
            run(encoder, &self.up, Some(coarser), Some(&self.bloom_down[level].1), None, [1.0, 0.0, 0.0, 0.0], &self.bloom_up[level].1);
            coarser = &self.bloom_up[level].1;
        }
        run(encoder, &self.streak, Some(&self.bloom_down[1].1), None, None, [1.0, 1.0, 0.0, 0.0], &self.streak_a.1);
        run(encoder, &self.streak, Some(&self.streak_a.1), None, None, [4.0, 0.0, 0.0, 0.0], &self.streak_b.1);
        run(encoder, &self.streak, Some(&self.streak_b.1), None, None, [14.0, 0.0, 0.0, 0.0], &self.streak_a.1);
        run(encoder, &self.composite, Some(blurred), Some(&self.bloom_up[0].1), Some(&self.streak_a.1), [0.0; 4], output);
    }
}
