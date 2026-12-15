//! Temporal antialiasing: the subpixel jitter the forge puts on its
//! projection (`FrameUniforms::jitter`) and the resolve the optics run on the
//! fogged HDR frame before focus and blur (`fs_taa`, `TAA_WGSL`). See
//! docs/APPARITION.md.

use super::FrameUniforms;
use super::camera::{self, inverse, mul};

/// Halton (2, 3) subpixel offsets, 16 per cycle, in pixels around the centre.
pub(crate) fn halton_jitter(index: u32) -> [f32; 2] {
    fn halton(mut i: u32, base: u32) -> f32 {
        let (mut f, mut r) = (1.0, 0.0);
        while i > 0 {
            f /= base as f32;
            r += f * (i % base) as f32;
            i /= base;
        }
        r
    }
    let i = index % 16 + 1;
    [halton(i, 2) - 0.5, halton(i, 3) - 0.5]
}

/// This frame's jitter as a uv offset (y down, like the velocity target).
pub(crate) fn taa_jitter(frame_index: u32, width: u32, height: u32) -> [f32; 2] {
    let [x, y] = halton_jitter(frame_index);
    [x / width.max(1) as f32, y / height.max(1) as f32]
}

impl FrameUniforms {
    /// Shift the projection by `jitter` (uv, y down) for temporal AA. The
    /// previous view-projection stays unjittered, so a surface's velocity
    /// points from where it is sampled now to where it sat in the history.
    pub(crate) fn jitter(&mut self, jitter: [f32; 2]) {
        let mut shift = camera::IDENTITY;
        shift[3][0] = jitter[0] * 2.0;
        shift[3][1] = -jitter[1] * 2.0;
        self.view_proj = mul(&shift, &self.view_proj);
        self.proj = mul(&shift, &self.proj);
        self.inv_view_proj = inverse(&self.view_proj);
        self.taa = [jitter[0], jitter[1], 1.0, 0.0];
    }
}

/// This frame's temporal antialiasing: drop the history (a cut, a seek,
/// the first frame) or blend into it.
#[derive(Clone, Copy, Debug)]
pub(crate) struct TaaFrame {
    pub(crate) reset: bool,
    /// Treat glass marked reactive as such (a scene asks: `reactiveGlass`).
    pub(crate) reactive: bool,
}

/// Internal render dimensions for a temporal upscale factor in `[0.5, 1.0]`.
/// Keeps even dimensions (>= 64) when scaling down so half-res passes align.
pub(crate) fn scaled_dimensions(output_w: u32, output_h: u32, render_scale: f32) -> (u32, u32) {
    let s = if render_scale.is_finite() { render_scale.clamp(0.5, 1.0) } else { 1.0 };
    if s >= 0.999 {
        return (output_w.max(1), output_h.max(1));
    }
    let scale_axis = |n: u32| {
        let raw = ((n as f32) * s).round() as u32;
        let clamped = raw.clamp(64.min(n.max(1)), n.max(1));
        if clamped >= 64 { (clamped & !1).max(64) } else { clamped.max(1) }
    };
    (scale_axis(output_w), scale_axis(output_h))
}

/// The resolve, compiled into the optics module (it reads `luma` from it).
pub(crate) const TAA_WGSL: &str = r#"
// --- temporal antialiasing & temporal upscale.
// tex_a: this (jittered) frame at internal render resolution;
// tex_b: velocity (uv from history to now, internal resolution);
// tex_c: the full-resolution history;
// tex_d: G-buffer norm_rough (internal resolution, reactive mask in .w);
// params[0].x: start over (reset), params[0].y: reactive glass enabled.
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
fn taa_previous(uv: vec2f, depth: f32) -> vec3f {
    let world = frame.inv_view_proj * vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, depth, 1.0);
    let prev = frame.prev_view_proj * world;
    let ndc = prev.xy / max(prev.w, 1e-6);
    // Perspective clip w is view depth after undoing homogeneous scale.
    return vec3f(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5, prev.w / max(world.w, 1e-8));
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
    let src_size = vec2i(textureDimensions(tex_a));
    let dst_size = vec2i(textureDimensions(tex_c));
    let upscale = any(src_size != dst_size);
    // At 1:1 keep the exact integer texel; when upscaling map this output
    // pixel's unjittered uv into the jittered internal render grid.
    let sample_uv = select(in.uv, clamp(in.uv + frame.taa.xy, vec2f(0.0), vec2f(1.0)), upscale);
    let p = select(
        clamp(vec2i(in.pos.xy), vec2i(0), src_size - 1),
        clamp(vec2i(floor(sample_uv * vec2f(src_size))), vec2i(0), src_size - 1),
        upscale,
    );
    // History alpha carries linear view depth. Never blend it with old depth.
    let depth = textureLoad(depth_tex, p, 0);
    let cur_rgb = select(
        textureLoad(tex_a, p, 0).rgb,
        textureSampleLevel(tex_a, lin, sample_uv, 0.0).rgb,
        upscale,
    );
    let center = vec4f(cur_rgb, min(linear_depth(depth), 65504.0));
    if (params[0].x > 0.5) { return center; }
    var m1 = vec3f(0.0);
    var m2 = vec3f(0.0);
    var lo = vec3f(1e9);
    var hi = vec3f(-1e9);
    var nearest = 2.0;
    var near_p = p;
    for (var y = -1; y <= 1; y++) {
        for (var x = -1; x <= 1; x++) {
            let q = clamp(p + vec2i(x, y), vec2i(0), src_size - 1);
            let c = to_ycocg(taa_tm(textureLoad(tex_a, q, 0).rgb));
            m1 += c;
            m2 += c * c;
            lo = min(lo, c);
            hi = max(hi, c);
            let d = textureLoad(depth_tex, q, 0);
            if (d < nearest) { nearest = d; near_p = q; }
        }
    }
    // Dilation works along one surface. Never borrow foreground motion
    // for a newly uncovered background pixel across a depth discontinuity.
    let edge = linear_depth(nearest) < center.a * 0.97;
    let vel = textureLoad(tex_b, select(near_p, p, edge), 0).xy;
    let expected = taa_previous(sample_uv, depth);
    // Mesh velocity is (cur_jittered_uv - prev_unjittered_uv), so subtracting
    // vel from sample_uv lands on prev_unjittered_uv in both 1:1 and upscale.
    let prev_uv = select(sample_uv - vel, expected.xy, all(vel == vec2f(0.0)));
    if (expected.z <= 0.0 || !all(prev_uv >= vec2f(0.0)) || !all(prev_uv < vec2f(1.0))) { return center; }
    let hist_p = clamp(vec2i(prev_uv * vec2f(dst_size)), vec2i(0), dst_size - 1);
    let old_z = textureLoad(tex_c, hist_p, 0).a;
    let error_z = abs(old_z - expected.z) / max(expected.z, 0.01);
    let reject = smoothstep(0.015, 0.065, error_z);
    if (reject >= 1.0) { return center; }
    let mean = m1 / 9.0;
    let sigma = sqrt(max(m2 / 9.0 - mean * mean, vec3f(0.0)));
    // The neighbourhood's full min-max box, widened toward the variance box
    // only where it is wider: animated glass sparkles land somewhere new each
    // frame, and a tight box would strip their light from the history.
    let spread = max(hi - lo, sigma * 2.5);
    let history = taa_clip(to_ycocg(taa_tm(taa_history(prev_uv))), mean - spread, mean + spread);
    // Settle over ~12 frames when still; follow faster when moving.
    let speed = length((in.uv - prev_uv - select(frame.taa.xy, vec2f(0.0), upscale)) * vec2f(dst_size));
    var alpha = mix(0.08, 0.22, clamp(speed / 16.0, 0.0, 1.0));
    if (upscale) {
        // Sub-pixel coverage: output pixels landing directly on this frame's
        // jittered render texel center contribute more strongly than gaps
        // between samples, reconstructing crisp edges over the Halton cycle.
        let src_center_uv = (vec2f(p) + 0.5) / vec2f(src_size);
        let d_tex = length((sample_uv - src_center_uv) * vec2f(src_size));
        let coverage = exp(-d_tex * d_tex * 3.5);
        alpha = clamp(mix(alpha * 0.45, alpha * 1.15, coverage), 0.04, 0.35);
    }
    // Reactive pixels (animated glass marks its roughness + 2), where the
    // scene asks (params[0].y; Molting Mill's sparkling core): their
    // sparkle lands somewhere new each frame, so history would only dim it.
    // Mostly this frame there, a little history to soften the stair-steps.
    if (params[0].y > 0.5 && textureLoad(tex_d, p, 0).w > 1.5) { alpha = max(alpha, 0.8); }
    // Blend in linear light: averaging compressed values would darken
    // sparkling glass and dim the highlights bloom and streaks feed on.
    let prior = max(taa_itm(from_ycocg(history)), vec3f(0.0));
    // Retire a bright specular trail quickly, while retaining stable
    // highlights and allowing a fresh emission to feed bloom immediately.
    let old_l = luma(prior) * frame.optics.w;
    let new_l = luma(center.rgb) * frame.optics.w;
    let peak = max(old_l, new_l);
    let change = abs(old_l - new_l) / max(peak, 0.001);
    let flash = smoothstep(0.8, 3.0, peak) * smoothstep(0.5, 0.95, change);
    alpha = mix(max(alpha, flash * 0.9), 1.0, reject);
    let rgb = mix(prior, center.rgb, alpha);
    if (any(rgb != rgb)) { return center; }
    return vec4f(max(rgb, vec3f(0.0)), center.a);
}
"#;

#[test]
fn reprojection_recovers_previous_depth_through_dolly_and_roll() {
    use camera::{Camera, transform_point};
    let old = Camera::default();
    let moved = Camera { position: [1.2, 0.7, 3.1], roll: 1.57, ..old };
    let point = [0.3, 1.1, -0.6];
    let aspect = 9. / 16.;
    let mut shift = camera::IDENTITY;
    shift[3][0] = 0.0006;
    shift[3][1] = -0.0003;
    let current = mul(&shift, &moved.view_projection(aspect));
    let clip = transform_point(&current, point);
    let ndc = std::array::from_fn(|i| clip[i] / clip[3]);
    let world = transform_point(&inverse(&current), ndc);
    let previous = old.view_projection(aspect);
    let projected = transform_point(&mul(&previous, &inverse(&current)), ndc);
    let expected = transform_point(&previous, point);
    assert!((projected[3] / world[3] - expected[3]).abs() < 0.001);
}

#[test]
fn temporal_upscale_dimensions_preserve_even_alignment_and_bounds() {
    assert_eq!(scaled_dimensions(1920, 1080, 1.0), (1920, 1080));
    assert_eq!(scaled_dimensions(1920, 1080, 0.75), (1440, 810));
    assert_eq!(scaled_dimensions(1920, 1080, 0.67), (1286, 724));
    assert_eq!(scaled_dimensions(3840, 2160, 0.5), (1920, 1080));
    // Portrait 9:16
    assert_eq!(scaled_dimensions(1080, 1920, 0.75), (810, 1440));
    // Clamp extreme/invalid scales safely
    assert_eq!(scaled_dimensions(1920, 1080, 0.1), (960, 540));
    assert_eq!(scaled_dimensions(1920, 1080, f32::NAN), (1920, 1080));
}
