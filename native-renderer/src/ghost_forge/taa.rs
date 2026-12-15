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

/// The resolve, compiled into the optics module (it reads `luma` from it).
pub(crate) const TAA_WGSL: &str = r#"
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
    // Reactive pixels (animated glass marks its roughness + 2), where the
    // scene asks (params[0].y; Molting Mill's sparkling core): their
    // sparkle lands somewhere new each frame, so history would only dim it.
    // Mostly this frame there, a little history to soften the stair-steps.
    if (params[0].y > 0.5 && textureLoad(tex_d, p, 0).w > 1.5) { alpha = max(alpha, 0.8); }
    // Blend in linear light: averaging compressed values would darken
    // sparkling glass and dim the highlights bloom and streaks feed on.
    let rgb = mix(taa_itm(from_ycocg(history)), center.rgb, alpha);
    if (any(rgb != rgb)) { return center; }
    return vec4f(max(rgb, vec3f(0.0)), center.a);
}
"#;
