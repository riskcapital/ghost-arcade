//! Ground-truth ambient occlusion with bent normals (horizon based).
//!
//! The forge shades forward, so ambient occlusion is measured where the
//! reflections are: from the frame just drawn, for the next one. At the end
//! of a frame its depth is searched for horizons at half resolution (two or
//! three slices a pixel, each marched both ways over a world-space radius),
//! the visible arc integrated against the surface's normal (cosine
//! weighted) and the direction of least occlusion kept as a bent normal.
//! A depth-aware 4x4 filter then removes the 4x4 noise pattern the slice
//! angles and step offsets follow, so the result is clean without temporal
//! history; with temporal AA on, the slices also turn per frame (by the
//! loop's own frame index, so a Perfect Loop closes).
//!
//! The mesh shader (`GTAO_WGSL`) looks the result up at where the surface
//! sat last frame (its own previous clip position, so moving meshes find
//! themselves), keeps only texels at the same depth, and scales the
//! environment's diffuse light by the occlusion (with the multiple-bounce
//! fit, so bright surfaces do not go grey), lights it along the bent normal
//! and occludes the environment's reflection by the specular occlusion
//! that follows from it. Direct light, emission and traced reflections are
//! untouched.
//!
//! Output: `Rgba16Float` half resolution: octahedral bent normal (world)
//! xy, visibility, view depth (metres; 1e4 where nothing was drawn).

const FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;

/// How much work a pixel takes: (slices, steps per side).
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum GtaoQuality {
    /// Balanced tier: 2 slices x 4 steps.
    Balanced,
    /// High: 3 slices x 4 steps.
    High,
    /// Ultra and offline cinema: 4 slices x 6 steps.
    Ultra,
}

impl GtaoQuality {
    /// Slices and steps per side, for `frame.cinema.zw`.
    pub(crate) fn work(self) -> (f32, f32) {
        match self {
            Self::Balanced => (2.0, 4.0),
            Self::High => (3.0, 4.0),
            Self::Ultra => (4.0, 6.0),
        }
    }
}

/// What both passes share: the noise tile and the normal packing.
const COMMON: &str = r#"

const BAYER = array<u32, 16>(0u, 8u, 2u, 10u, 12u, 4u, 14u, 6u, 3u, 11u, 1u, 9u, 15u, 7u, 13u, 5u);
const NOTHING: f32 = 10000.0;
const RADIUS: f32 = 0.55;

fn oct_encode(n: vec3f) -> vec2f {
    var p = n.xy / (abs(n.x) + abs(n.y) + abs(n.z));
    if (n.z < 0.0) {
        p = (1.0 - abs(p.yx)) * select(vec2f(-1.0), vec2f(1.0), p >= vec2f(0.0));
    }
    return p;
}

fn oct_decode(e: vec2f) -> vec3f {
    var n = vec3f(e, 1.0 - abs(e.x) - abs(e.y));
    let t = max(-n.z, 0.0);
    n.x += select(t, -t, n.x >= 0.0);
    n.y += select(t, -t, n.y >= 0.0);
    return normalize(n);
}

"#;

const HORIZON: &str = r#"
@group(0) @binding(1) var depth_tex: texture_depth_2d;
@group(0) @binding(2) var out_tex: texture_storage_2d<rgba16float, write>;
// The frame just drawn (its lit HDR picture) and the bounce light it gives.
@group(0) @binding(5) var scene_tex: texture_2d<f32>;
@group(0) @binding(6) var gi_out: texture_storage_2d<rgba16float, write>;

// The visible part of a slice side, from the normal to a horizon at angle
// `a` (cosine weighted, projected).
fn arc(a: f32, ang_n: f32, cos_n: f32, sin_n: f32) -> f32 {
    return (cos_n + 2.0 * a * sin_n - cos(2.0 * a - ang_n)) * 0.25;
}

// What a sample at screen `uv` sends back: its light last frame, a very
// hot speck capped so one glint does not light a wall.
fn radiance_at(uv: vec2f, full: vec2f) -> vec3f {
    let c = max(textureLoad(scene_tex, vec2i(floor(uv * full)), 0).rgb, vec3f(0.0));
    let peak = max(c.r, max(c.g, c.b));
    return c * min(1.0, 16.0 / max(peak, 1e-4));
}

fn load_depth(p: vec2i) -> f32 {
    let size = vec2i(textureDimensions(depth_tex));
    return textureLoad(depth_tex, clamp(p, vec2i(0), size - 1), 0);
}

// View space straight from the projection (diagonal, plus the lens shift
// and jitter in its third column): no matrix product per sample.
fn view_pos(uv: vec2f, z: f32) -> vec3f {
    let d = linear_depth(z);
    let ndc = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
    return vec3f((ndc.x + frame.proj[2][0]) * d / frame.proj[0][0], (ndc.y + frame.proj[2][1]) * d / frame.proj[1][1], -d);
}

fn view_at(uv: vec2f, full: vec2f) -> vec3f {
    let p = vec2i(floor(uv * full));
    return view_pos((vec2f(p) + 0.5) / full, load_depth(p));
}

@compute @workgroup_size(8, 8)
fn horizon(@builtin(global_invocation_id) id: vec3u) {
    if (any(id.xy >= textureDimensions(out_tex))) { return; }
    let full_i = vec2i(textureDimensions(depth_tex));
    let full = vec2f(full_i);
    let fp = min(vec2i(id.xy) * 2, full_i - 1);
    let z = load_depth(fp);
    textureStore(gi_out, id.xy, vec4f(0.0));
    if (z >= 1.0) {
        textureStore(out_tex, id.xy, vec4f(0.0, 0.0, 1.0, NOTHING));
        return;
    }
    let texel = 1.0 / full;
    let uv = (vec2f(fp) + 0.5) * texel;
    let p = view_pos(uv, z);
    // The surface's normal from its depth (the side that stays on it).
    let px = view_pos(uv + vec2f(texel.x, 0.0), load_depth(fp + vec2i(1, 0)));
    let nx = view_pos(uv - vec2f(texel.x, 0.0), load_depth(fp - vec2i(1, 0)));
    let py = view_pos(uv + vec2f(0.0, texel.y), load_depth(fp + vec2i(0, 1)));
    let ny = view_pos(uv - vec2f(0.0, texel.y), load_depth(fp - vec2i(0, 1)));
    let dx = select(p - nx, px - p, abs(px.z - p.z) < abs(p.z - nx.z));
    let dy = select(p - ny, py - p, abs(py.z - p.z) < abs(p.z - ny.z));
    let v = normalize(-p);
    // Degenerate neighbours (a one-pixel sliver, both sides off the surface)
    // fall back to facing the camera rather than a NaN the filter would spread.
    let cn = cross(dx, dy);
    var n = select(v, normalize(cn), dot(cn, cn) > 1e-20);
    if (dot(n, v) < 0.0) { n = -n; }
    // View to world: the view rotation's transpose.
    let rot = transpose(mat3x3f(frame.view[0].xyz, frame.view[1].xyz, frame.view[2].xyz));

    let radius = RADIUS;
    let depth = max(-p.z, 1e-3);
    // The radius on screen, in full-resolution pixels.
    let reach_px = min(radius * frame.proj[1][1] * 0.5 / depth * full.y, 0.12 * full.y);
    if (reach_px < 2.0) {
        textureStore(out_tex, id.xy, vec4f(oct_encode(normalize(rot * n)), 1.0, depth));
        return;
    }
    // Interleaved 4x4 noise for the slice angle and the step offsets; turned
    // per frame (the loop's own frame index) only when temporal AA settles it.
    let k = (id.x & 3u) + 4u * (id.y & 3u);
    let spin = select(0.0, fract(frame.misc.z * 0.618034), frame.taa.z > 0.5);
    let angle_noise = fract((f32(BAYER[k]) + 0.5) / 16.0 + spin);
    let step_noise = fract((f32(BAYER[(k * 7u + 5u) & 15u]) + 0.5) / 16.0 + spin * 1.618034);
    let slices = u32(frame.cinema.z);
    let steps = u32(frame.cinema.w);
    let falloff_range = 0.6 * radius;
    let falloff_mul = -1.0 / falloff_range;
    let falloff_add = (radius - falloff_range) / falloff_range + 1.0;
    var visibility = 0.0;
    var bent = vec3f(0.0);
    // Bounce: each sample that raises a horizon hides part of the sky arc;
    // that part is lit by the sample instead (`frame.cinema2.x` on).
    let bounce_on = frame.cinema2.x > 0.0;
    var gi = vec3f(0.0);
    for (var s = 0u; s < slices; s++) {
        let phi = (f32(s) + angle_noise) * PI / f32(slices);
        let omega = vec2f(cos(phi), -sin(phi));
        let dir = vec3f(cos(phi), sin(phi), 0.0);
        let ortho = dir - dot(dir, v) * v;
        let axis = normalize(cross(ortho, v));
        let proj_n = n - axis * dot(n, axis);
        let proj_len = length(proj_n);
        let cos_n = clamp(dot(proj_n, v) / max(proj_len, 1e-4), 0.0, 1.0);
        let ang_n = sign(dot(ortho, proj_n)) * acos(cos_n);
        let low0 = cos(ang_n + 0.5 * PI);
        let low1 = cos(ang_n - 0.5 * PI);
        var h0 = low0;
        var h1 = low1;
        let sin_n = sin(ang_n);
        for (var j = 0u; j < steps; j++) {
            let t = (f32(j) + step_noise) / f32(steps);
            let len_px = max(t * t * reach_px, 1.5 + f32(j));
            let off = omega * len_px * texel;
            let uv0 = uv + off;
            let uv1 = uv - off;
            if (all(uv0 > vec2f(0.0)) && all(uv0 < vec2f(1.0))) {
                let d = view_at(uv0, full) - p;
                let l = length(d);
                let c = mix(low0, dot(d, v) / max(l, 1e-5), clamp(l * falloff_mul + falloff_add, 0.0, 1.0));
                if (bounce_on && c > h0) {
                    let before = arc(ang_n + min(acos(clamp(h0, -1.0, 1.0)) - ang_n, 0.5 * PI), ang_n, cos_n, sin_n);
                    let after = arc(ang_n + min(acos(clamp(c, -1.0, 1.0)) - ang_n, 0.5 * PI), ang_n, cos_n, sin_n);
                    gi += radiance_at(uv0, full) * max(before - after, 0.0) * proj_len;
                }
                h0 = max(h0, c);
            }
            if (all(uv1 > vec2f(0.0)) && all(uv1 < vec2f(1.0))) {
                let d = view_at(uv1, full) - p;
                let l = length(d);
                let c = mix(low1, dot(d, v) / max(l, 1e-5), clamp(l * falloff_mul + falloff_add, 0.0, 1.0));
                if (bounce_on && c > h1) {
                    let before = arc(ang_n + max(-acos(clamp(h1, -1.0, 1.0)) - ang_n, -0.5 * PI), ang_n, cos_n, sin_n);
                    let after = arc(ang_n + max(-acos(clamp(c, -1.0, 1.0)) - ang_n, -0.5 * PI), ang_n, cos_n, sin_n);
                    gi += radiance_at(uv1, full) * max(before - after, 0.0) * proj_len;
                }
                h1 = max(h1, c);
            }
        }
        // The visible arc between the two horizons, about the normal's angle.
        let a0 = ang_n + max(-acos(clamp(h1, -1.0, 1.0)) - ang_n, -0.5 * PI);
        let a1 = ang_n + min(acos(clamp(h0, -1.0, 1.0)) - ang_n, 0.5 * PI);
        let arc0 = (cos_n + 2.0 * a0 * sin_n - cos(2.0 * a0 - ang_n)) * 0.25;
        let arc1 = (cos_n + 2.0 * a1 * sin_n - cos(2.0 * a1 - ang_n)) * 0.25;
        visibility += proj_len * (arc0 + arc1);
        let t0 = (6.0 * sin(a0 - ang_n) - sin(3.0 * a0 - ang_n) + 6.0 * sin(a1 - ang_n) - sin(3.0 * a1 - ang_n)
            + 16.0 * sin_n - 3.0 * (sin(a0 + ang_n) + sin(a1 + ang_n))) / 12.0;
        let t1 = (-cos(3.0 * a0 - ang_n) - cos(3.0 * a1 - ang_n) + 8.0 * cos(ang_n) - 3.0 * (cos(a0 + ang_n) + cos(a1 + ang_n))) / 12.0;
        bent += (normalize(ortho) * t0 + v * t1) * proj_len;
    }
    let ao = clamp(visibility / f32(slices), 0.0, 1.0);
    let b = select(n, normalize(bent), dot(bent, bent) > 1e-8 && all(bent == bent));
    let ao_safe = select(1.0, ao, ao == ao);
    textureStore(out_tex, id.xy, vec4f(oct_encode(normalize(rot * b)), ao_safe, depth));
    if (bounce_on) {
        let g = gi / f32(slices);
        textureStore(gi_out, id.xy, vec4f(select(vec3f(0.0), g, all(g == g)), 1.0));
    }
}

"#;

const DENOISE: &str = r#"
@group(0) @binding(2) var out_tex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(4) var src_tex: texture_2d<f32>;
@group(0) @binding(7) var gi_src: texture_2d<f32>;
@group(0) @binding(8) var gi_out: texture_storage_2d<rgba16float, write>;

// The 4x4 noise tile averaged away, across depth edges never.
@compute @workgroup_size(8, 8)
fn denoise(@builtin(global_invocation_id) id: vec3u) {
    let size = vec2i(textureDimensions(out_tex));
    if (any(vec2i(id.xy) >= size)) { return; }
    let c = textureLoad(src_tex, vec2i(id.xy), 0);
    let bounce_on = frame.cinema2.x > 0.0;
    if (c.w >= NOTHING) {
        textureStore(out_tex, id.xy, c);
        textureStore(gi_out, id.xy, vec4f(0.0));
        return;
    }
    let tolerance = 0.035 * c.w + 0.01;
    var ao = 0.0;
    var bent = vec3f(0.0);
    var weight = 0.0;
    var gi = vec3f(0.0);
    for (var y = -2; y < 2; y++) {
        for (var x = -2; x < 2; x++) {
            let s = textureLoad(src_tex, clamp(vec2i(id.xy) + vec2i(x, y), vec2i(0), size - 1), 0);
            // A sample that is not a number (it should never be) weighs nothing.
            let w = select(0.0, max(0.0, 1.0 - abs(s.w - c.w) / tolerance), all(s == s));
            ao += s.z * w;
            bent += oct_decode(s.xy) * w;
            weight += w;
            if (bounce_on) {
                gi += textureLoad(gi_src, clamp(vec2i(id.xy) + vec2i(x, y), vec2i(0), size - 1), 0).rgb * w;
            }
        }
    }
    let b = select(oct_decode(c.xy), normalize(bent), dot(bent, bent) > 1e-8);
    textureStore(out_tex, id.xy, vec4f(oct_encode(b), ao / max(weight, 1e-4), c.w));
    textureStore(gi_out, id.xy, vec4f(gi / max(weight, 1e-4), 1.0));
}
"#;

/// The bounce light is noisier than the occlusion (it carries colour from
/// a few samples): two more wide, depth-aware blurs (a-trous, every 3rd
/// then every 6th texel) after the 4x4 one.
const SPREAD: &str = r#"
@group(0) @binding(4) var src_tex: texture_2d<f32>;
@group(0) @binding(7) var gi_src: texture_2d<f32>;
@group(0) @binding(8) var gi_out: texture_storage_2d<rgba16float, write>;

fn spread(id: vec2i, stride: i32) {
    let size = vec2i(textureDimensions(gi_out));
    if (any(id >= size)) { return; }
    let c = textureLoad(src_tex, id, 0);
    if (c.w >= NOTHING) { textureStore(gi_out, id, vec4f(0.0)); return; }
    let tolerance = 0.035 * c.w + 0.01;
    var gi = vec3f(0.0);
    var weight = 0.0;
    for (var y = -1; y <= 1; y++) {
        for (var x = -1; x <= 1; x++) {
            let q = clamp(id + vec2i(x, y) * stride, vec2i(0), size - 1);
            let d = textureLoad(src_tex, q, 0).w;
            let w = max(0.0, 1.0 - abs(d - c.w) / tolerance) * select(0.5, 1.0, x == 0 && y == 0);
            gi += textureLoad(gi_src, q, 0).rgb * w;
            weight += w;
        }
    }
    textureStore(gi_out, id, vec4f(gi / max(weight, 1e-4), 1.0));
}

@compute @workgroup_size(8, 8)
fn spread_near(@builtin(global_invocation_id) id: vec3u) { spread(vec2i(id.xy), 3); }

@compute @workgroup_size(8, 8)
fn spread_far(@builtin(global_invocation_id) id: vec3u) { spread(vec2i(id.xy), 6); }
"#;

/// The lookup for the lit passes (group 0, binding 10). `frame.cinema.x`:
/// strength (0: off, or no result yet).
pub(crate) const GTAO_WGSL: &str = r#"
@group(0) @binding(10) var gtao_tex: texture_2d<f32>;
@group(0) @binding(11) var gtao_gi_tex: texture_2d<f32>;

/// The bounce light `gtao_at` found at the same texels (when on).
var<private> gtao_gi: vec3f;

fn gtao_decode(e: vec2f) -> vec3f {
    var n = vec3f(e, 1.0 - abs(e.x) - abs(e.y));
    let t = max(-n.z, 0.0);
    n.x += select(t, -t, n.x >= 0.0);
    n.y += select(t, -t, n.y >= 0.0);
    return normalize(n);
}

/// Last frame's occlusion where a surface now at previous clip position
/// `prev` was: bent normal (world) and visibility; w < 0: none (off, off
/// screen, or nothing at that depth there last frame).
fn gtao_at(prev: vec4f) -> vec4f {
    if (frame.cinema.x <= 0.0 || prev.w <= 1e-4) { return vec4f(0.0, 0.0, 0.0, -1.0); }
    let ndc = prev.xy / prev.w;
    let uv = vec2f(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
    if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) { return vec4f(0.0, 0.0, 0.0, -1.0); }
    let size = vec2i(textureDimensions(gtao_tex));
    // A texel holds the top-left pixel of its 2x2 (-0.25), filtered over
    // texels -2..1 around it, so centred half a texel up and left (+0.5).
    let p = uv * vec2f(size) + 0.25;
    let base = vec2i(floor(p));
    let f = p - floor(p);
    let depth = prev.w;
    let tolerance = 0.05 * depth + 0.01;
    var acc = vec4f(0.0);
    var weight = 0.0;
    var gi = vec3f(0.0);
    gtao_gi = vec3f(0.0);
    for (var k = 0; k < 4; k++) {
        let o = vec2i(k & 1, k >> 1);
        let q = clamp(base + o, vec2i(0), size - 1);
        let s = textureLoad(gtao_tex, q, 0);
        let bilinear = select(1.0 - f.x, f.x, o.x == 1) * select(1.0 - f.y, f.y, o.y == 1);
        let w = bilinear * max(0.0, 1.0 - abs(s.w - depth) / tolerance);
        acc += vec4f(gtao_decode(s.xy), s.z) * w;
        weight += w;
        if (frame.cinema2.x > 0.0 && frame.cinema2.y > 0.5) { gi += textureLoad(gtao_gi_tex, q, 0).rgb * w; }
    }
    if (weight < 0.02) { return vec4f(0.0, 0.0, 0.0, -1.0); }
    gtao_gi = gi / weight;
    let bent = select(vec3f(0.0, 1.0, 0.0), normalize(acc.xyz), dot(acc.xyz, acc.xyz) > 1e-8);
    return vec4f(bent, clamp(acc.w / weight, 0.0, 1.0));
}

/// Indirect GI sampled directly from `gtao_gi_tex` using its own dimensions.
/// Works for HRC and NRC even when GTAO is disabled.
fn gi_at(prev: vec4f) -> vec3f {
    if (frame.cinema2.x <= 0.0 || prev.w <= 1e-4) { return vec3f(0.0); }
    let ndc = prev.xy / prev.w;
    let uv = vec2f(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
    if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) { return vec3f(0.0); }
    let size = vec2i(textureDimensions(gtao_gi_tex));
    let p = clamp(uv * vec2f(size) - 0.5, vec2f(0.0), vec2f(max(size - 1, vec2i(0))));
    let base = vec2i(floor(p));
    let f = p - floor(p);
    var gi = vec3f(0.0);
    for (var k = 0; k < 4; k++) {
        let o = vec2i(k & 1, k >> 1);
        let q = clamp(base + o, vec2i(0), max(size - 1, vec2i(0)));
        let w = select(1.0 - f.x, f.x, o.x == 1) * select(1.0 - f.y, f.y, o.y == 1);
        gi += textureLoad(gtao_gi_tex, q, 0).rgb * w;
    }
    return gi;
}

/// Occlusion with interreflection: bright surfaces lose less (multiple
/// bounce fit to ground truth, per channel).
fn gtao_multibounce(ao: f32, albedo: vec3f) -> vec3f {
    let a = 2.0404 * albedo - 0.3324;
    let b = -4.7951 * albedo + 0.6417;
    let c = 2.7552 * albedo + 0.6903;
    return max(vec3f(ao), ((ao * a + b) * ao + c) * ao);
}

/// How much of the environment's reflection a glossy surface with this
/// ambient visibility still sees (the visible cone against the lobe).
fn gtao_specular(n_v: f32, ao: f32, rough: f32) -> f32 {
    return clamp(pow(n_v + ao, exp2(-16.0 * rough - 1.0)) - 1.0 + ao, 0.0, 1.0);
}
"#;

/// The occlusion targets and passes of one forge.
pub(crate) struct Gtao {
    horizon: wgpu::ComputePipeline,
    filter: wgpu::ComputePipeline,
    spread_near: wgpu::ComputePipeline,
    spread_far: wgpu::ComputePipeline,
    spread_layout: wgpu::BindGroupLayout,
    horizon_layout: wgpu::BindGroupLayout,
    filter_layout: wgpu::BindGroupLayout,
    _raw: wgpu::Texture,
    raw: wgpu::TextureView,
    _out: wgpu::Texture,
    /// What the lit passes read (binding 10).
    pub(crate) view: wgpu::TextureView,
    _gi_raw: wgpu::Texture,
    gi_raw: wgpu::TextureView,
    _gi: wgpu::Texture,
    /// The bounce light (binding 11).
    pub(crate) gi: wgpu::TextureView,
    width: u32,
    height: u32,
    /// Holds the last frame drawn (not the first frame's nothing).
    pub(crate) valid: bool,
}

impl Gtao {
    /// For targets `width x height` (the result is half that).
    pub(crate) fn new(device: &wgpu::Device, width: u32, height: u32) -> Self {
        let (hw, hh) = (width.div_ceil(2).max(1), height.div_ceil(2).max(1));
        let compute = wgpu::ShaderStages::COMPUTE;
        let entry = |binding, ty| wgpu::BindGroupLayoutEntry { binding, visibility: compute, ty, count: None };
        let store = entry(2, wgpu::BindingType::StorageTexture { access: wgpu::StorageTextureAccess::WriteOnly, format: FORMAT, view_dimension: wgpu::TextureViewDimension::D2 });
        let horizon_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge GTAO Horizon"),
            entries: &[
                super::uniform_layout_entry(0, compute),
                entry(1, wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Depth, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false }),
                store,
                entry(5, wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: false }, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false }),
                entry(6, wgpu::BindingType::StorageTexture { access: wgpu::StorageTextureAccess::WriteOnly, format: FORMAT, view_dimension: wgpu::TextureViewDimension::D2 }),
            ],
        });
        let filter_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge GTAO Filter"),
            entries: &[
                super::uniform_layout_entry(0, compute),
                store,
                entry(4, wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: false }, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false }),
                entry(7, wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: false }, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false }),
                entry(8, wgpu::BindingType::StorageTexture { access: wgpu::StorageTextureAccess::WriteOnly, format: FORMAT, view_dimension: wgpu::TextureViewDimension::D2 }),
            ],
        });
        let horizon_src = format!("{}{COMMON}{HORIZON}", super::FRAME_PRELUDE);
        let filter_src = format!("{}{COMMON}{DENOISE}", super::FRAME_PRELUDE);
        let pipeline = |label: &str, source: String, layout: &wgpu::BindGroupLayout, entry: &str| {
            let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some(label), source: wgpu::ShaderSource::Wgsl(source.into()) });
            device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: Some(label),
                layout: Some(&device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: None, bind_group_layouts: &[Some(layout)], immediate_size: 0 })),
                module: &module,
                entry_point: Some(entry),
                compilation_options: Default::default(),
                cache: None,
            })
        };
        let spread_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Bounce Spread"),
            entries: &[
                entry(4, wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: false }, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false }),
                entry(7, wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: false }, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false }),
                entry(8, wgpu::BindingType::StorageTexture { access: wgpu::StorageTextureAccess::WriteOnly, format: FORMAT, view_dimension: wgpu::TextureViewDimension::D2 }),
            ],
        });
        let spread_src = format!("{}{COMMON}{SPREAD}", super::FRAME_PRELUDE);
        let spread_near = pipeline("Forge Bounce Spread", spread_src.clone(), &spread_layout, "spread_near");
        let spread_far = pipeline("Forge Bounce Spread", spread_src, &spread_layout, "spread_far");
        let horizon = pipeline("Forge GTAO Horizon", horizon_src, &horizon_layout, "horizon");
        let filter = pipeline("Forge GTAO Filter", filter_src, &filter_layout, "denoise");
        let make = |label| {
            let texture = device.create_texture(&wgpu::TextureDescriptor {
                label: Some(label),
                size: wgpu::Extent3d { width: hw, height: hh, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: FORMAT,
                usage: wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            });
            let view = texture.create_view(&Default::default());
            (texture, view)
        };
        let (raw_t, raw) = make("Forge GTAO Raw");
        let (out_t, view) = make("Forge GTAO");
        let (gi_raw_t, gi_raw) = make("Forge Bounce Raw");
        let (gi_t, gi) = make("Forge Bounce");
        Self { horizon, filter, spread_near, spread_far, spread_layout, horizon_layout, filter_layout, _raw: raw_t, raw, _out: out_t, view, _gi_raw: gi_raw_t, gi_raw, _gi: gi_t, gi, width: hw, height: hh, valid: false }
    }

    /// Bytes this holds (two half-resolution Rgba16Float targets).
    pub(crate) fn memory_bytes(&self) -> u64 {
        u64::from(self.width) * u64::from(self.height) * 8 * 4
    }

    /// Measure the frame just drawn (`depth`, with `frame` still holding its
    /// uniforms, `cinema.zw` its slices and steps), for the next one.
    pub(crate) fn encode(&mut self, device: &wgpu::Device, encoder: &mut wgpu::CommandEncoder, frame: &wgpu::Buffer, depth: &wgpu::TextureView, scene: &wgpu::TextureView, bounce: bool) {
        let horizon = crate::gpu_object_cache::bind_group(device, Some("Forge GTAO Horizon"), &self.horizon_layout, &[
            wgpu::BindGroupEntry { binding: 0, resource: frame.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(depth) },
            wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::TextureView(&self.raw) },
            wgpu::BindGroupEntry { binding: 5, resource: wgpu::BindingResource::TextureView(scene) },
            wgpu::BindGroupEntry { binding: 6, resource: wgpu::BindingResource::TextureView(&self.gi_raw) },
        ]);
        let filter = crate::gpu_object_cache::bind_group(device, Some("Forge GTAO Filter"), &self.filter_layout, &[
            wgpu::BindGroupEntry { binding: 0, resource: frame.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::TextureView(&self.view) },
            wgpu::BindGroupEntry { binding: 4, resource: wgpu::BindingResource::TextureView(&self.raw) },
            wgpu::BindGroupEntry { binding: 7, resource: wgpu::BindingResource::TextureView(&self.gi_raw) },
            wgpu::BindGroupEntry { binding: 8, resource: wgpu::BindingResource::TextureView(&self.gi) },
        ]);
        let groups = (self.width.div_ceil(8), self.height.div_ceil(8));
        {
            let slot = crate::pass_timing::slot("forge-gtao");
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Forge GTAO Horizon"), timestamp_writes: crate::pass_timing::compute_writes(&slot) });
            pass.set_pipeline(&self.horizon);
            pass.set_bind_group(0, &horizon, &[]);
            pass.dispatch_workgroups(groups.0, groups.1, 1);
        }
        let slot = crate::pass_timing::slot("forge-gtao-filter");
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Forge GTAO Filter"), timestamp_writes: crate::pass_timing::compute_writes(&slot) });
        pass.set_pipeline(&self.filter);
        pass.set_bind_group(0, &filter, &[]);
        pass.dispatch_workgroups(groups.0, groups.1, 1);
        drop(pass);
        if bounce {
            let group = |src: &wgpu::TextureView, dst: &wgpu::TextureView| crate::gpu_object_cache::bind_group(device, Some("Forge Bounce Spread"), &self.spread_layout, &[
                wgpu::BindGroupEntry { binding: 4, resource: wgpu::BindingResource::TextureView(&self.view) },
                wgpu::BindGroupEntry { binding: 7, resource: wgpu::BindingResource::TextureView(src) },
                wgpu::BindGroupEntry { binding: 8, resource: wgpu::BindingResource::TextureView(dst) },
            ]);
            let (near, far) = (group(&self.gi, &self.gi_raw), group(&self.gi_raw, &self.gi));
            let slot = crate::pass_timing::slot("forge-bounce-spread");
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Forge Bounce Spread"), timestamp_writes: crate::pass_timing::compute_writes(&slot) });
            pass.set_pipeline(&self.spread_near);
            pass.set_bind_group(0, &near, &[]);
            pass.dispatch_workgroups(groups.0, groups.1, 1);
            pass.set_pipeline(&self.spread_far);
            pass.set_bind_group(0, &far, &[]);
            pass.dispatch_workgroups(groups.0, groups.1, 1);
        }
        self.valid = true;
    }
}
