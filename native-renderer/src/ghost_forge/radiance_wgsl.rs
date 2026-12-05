//! WGSL for the 2D radiance cascades. One source per pass, sharing a prelude.
//!
//! `scene` (GI size, rgba16f): emitted radiance (premultiplied by coverage)
//! in rgb, a = 0 open, 1 occluder (flat mode only), 2 + coverage an emitter.
//! `height` (GI size, r): how far the surface stands off the wall, GI px
//! (2.5D mode: `light_h > 0`). `sdf` (half the GI size, rg32f): distance in its
//! own pixels to the nearest solid (r) and to the nearest open pixel (g).

pub(super) const PRELUDE: &str = r#"
struct Params {
    gw: u32, gh: u32, lw: u32, lh: u32,
    cascade: u32, count: u32, pw: u32, ph: u32,
    npw: u32, nph: u32, jump: u32, pad0: u32,
    istart: f32, iend: f32, intensity: f32, ambient: f32,
    egain: f32, threshold: f32, tex_w: f32, tex_h: f32,
    relief: f32, falloff: f32, min_step: f32, light_h: f32,
    depth: f32, soft: f32, ngain: f32, pad4: f32,
};
const NONE: u32 = 0xffffffffu;
const TAU: f32 = 6.28318530718;
const FAR: f32 = 64.0;
fn unpack(s: u32) -> vec2f { return vec2f(f32(s & 0xffffu), f32(s >> 16u)); }
// Scene alpha to opacity: 0 open, 1 occluder, 2 + coverage an emitter.
fn opacity(a: f32) -> f32 {
    if (a < 0.5) { return 0.0; }
    if (a < 1.5) { return 1.0; }
    return clamp(a - 2.0, 0.0, 1.0);
}
"#;

pub(super) const SEED: &str = r#"
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var emissive: texture_2d<f32>;
@group(0) @binding(2) var occluders: texture_2d<f32>;
@group(0) @binding(3) var samp: sampler;
@group(0) @binding(4) var scene: texture_storage_2d<rgba16float, write>;
@group(0) @binding(5) var height: texture_storage_2d<rgba16float, write>;

// 2×2 bilinear samples per GI pixel: emitters keep their coverage (no stepped
// edges along a thin tube), heights their mean.
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= P.gw || id.y >= P.gh) { return; }
    let size = vec2f(f32(P.gw), f32(P.gh));
    var light = vec3f(0.0);
    var hits = 0.0;
    var rise = 0.0;
    // Four bilinear taps, each between four source texels.
    for (var k = 0u; k < 4u; k++) {
        let uv = (vec2f(id.xy) + 0.25 + vec2f(f32(k & 1u), f32(k >> 1u)) * 0.5) / size;
        let e = max(textureSampleLevel(emissive, samp, uv, 0.0).rgb, vec3f(0.0));
        if (max(e.r, max(e.g, e.b)) > P.threshold) { light += e; hits += 1.0; }
        rise += textureSampleLevel(occluders, samp, uv, 0.0).r;
    }
    let o = textureSampleLevel(occluders, samp, (vec2f(id.xy) + 0.5) / size, 0.0);
    var flag = 0.0;
    if (P.light_h <= 0.0 && max(o.r, max(o.g, o.b)) * o.a > 0.5) { flag = 1.0; }
    if (hits > 0.0) { flag = 2.0 + hits / 4.0; }
    textureStore(scene, id.xy, vec4f(light / 4.0, flag));
    let h = select(0.0, rise / 4.0 * P.depth, P.light_h > 0.0);
    textureStore(height, id.xy, vec4f(h, 0.0, 0.0, 1.0));
}
"#;

/// One mip of the scene, as a ray crossing it sees it: light and opacity
/// averaged over the four ways through a 2×2 block (two rows, two
/// columns, both orders), so a small light keeps its silhouette rather than
/// fading with its area. Level 1 reads level 0's flags as opacity.
pub(super) const MIP: &str = r#"
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var dst: texture_storage_2d<rgba16float, write>;

fn child(id: vec2u, k: u32) -> vec4f {
    let last = textureDimensions(src) - 1u;
    var m = textureLoad(src, vec2i(min(id * 2u + vec2u(k & 1u, k >> 1u), last)), 0);
    if (P.jump == 1u) { m.a = opacity(m.a); }
    return m;
}

fn cross2(p: vec4f, q: vec4f) -> vec4f {
    let light = 0.5 * (p.rgb + (1.0 - p.a) * q.rgb + q.rgb + (1.0 - q.a) * p.rgb);
    return vec4f(light, (1.0 - p.a) * (1.0 - q.a));
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
    let size = textureDimensions(dst);
    if (id.x >= size.x || id.y >= size.y) { return; }
    let a = child(id.xy, 0u);
    let b = child(id.xy, 1u);
    let c = child(id.xy, 2u);
    let d = child(id.xy, 3u);
    let m = (cross2(a, b) + cross2(c, d) + cross2(a, c) + cross2(b, d)) * 0.25;
    textureStore(dst, id.xy, vec4f(m.rgb, 1.0 - m.a));
}
"#;

/// One mip of the height map: the highest of each 2×2 block, so a skip
/// over open wall still sees the tallest relief it passes.
pub(super) const HMIP: &str = r#"
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var dst: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
    let size = textureDimensions(dst);
    if (id.x >= size.x || id.y >= size.y) { return; }
    let last = textureDimensions(src) - 1u;
    var h = -1e4;
    for (var k = 0u; k < 4u; k++) {
        h = max(h, textureLoad(src, vec2i(min(id.xy * 2u + vec2u(k & 1u, k >> 1u), last)), 0).r);
    }
    textureStore(dst, id.xy, vec4f(h, 0.0, 0.0, 1.0));
}
"#;

/// Jump-flood seeds at half the GI size: a pixel seeds the solid channel if
/// any of its four scene pixels is solid, the open channel if any is open.
pub(super) const JFA_INIT: &str = r#"
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var scene: texture_2d<f32>;
@group(0) @binding(2) var dst: texture_storage_2d<rg32uint, write>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= P.lw || id.y >= P.lh) { return; }
    var solid = false;
    var open = false;
    for (var k = 0u; k < 4u; k++) {
        let q = min(id.xy * 2u + vec2u(k & 1u, k >> 1u), vec2u(P.gw - 1u, P.gh - 1u));
        let flag = textureLoad(scene, vec2i(q), 0).a;
        // 2.5D: only the emitters; the march reads relief from height mips.
        solid = solid || flag > select(0.5, 1.5, P.light_h > 0.0);
        open = open || flag < 0.5;
    }
    let me = id.x | (id.y << 16u);
    textureStore(dst, id.xy, vec4u(select(NONE, me, solid), select(NONE, me, open), 0u, 0u));
}
"#;

pub(super) const JFA: &str = r#"
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var src: texture_2d<u32>;
@group(0) @binding(2) var dst: texture_storage_2d<rg32uint, write>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= P.lw || id.y >= P.lh) { return; }
    let p = vec2i(id.xy);
    let size = vec2i(i32(P.lw), i32(P.lh));
    var best = vec2u(NONE);
    var best_d = vec2f(1e30);
    for (var dy = -1; dy <= 1; dy++) {
        for (var dx = -1; dx <= 1; dx++) {
            let q = p + vec2i(dx, dy) * i32(P.jump);
            if (any(q < vec2i(0)) || any(q >= size)) { continue; }
            let s = textureLoad(src, q, 0).rg;
            if (s.x != NONE) {
                let v = unpack(s.x) - vec2f(p);
                let d = dot(v, v);
                if (d < best_d.x) { best_d.x = d; best.x = s.x; }
            }
            if (s.y != NONE) {
                let v = unpack(s.y) - vec2f(p);
                let d = dot(v, v);
                if (d < best_d.y) { best_d.y = d; best.y = s.y; }
            }
        }
    }
    textureStore(dst, p, vec4u(best, 0u, 0u));
}
"#;

pub(super) const SDF: &str = r#"
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var src: texture_2d<u32>;
@group(0) @binding(2) var sdf: texture_storage_2d<rg32float, write>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= P.lw || id.y >= P.lh) { return; }
    let s = textureLoad(src, vec2i(id.xy), 0).rg;
    let p = vec2f(id.xy);
    var d = vec2f(FAR);
    if (s.x != NONE) { d.x = min(length(unpack(s.x) - p), FAR); }
    if (s.y != NONE) { d.y = min(length(unpack(s.y) - p), FAR); }
    textureStore(sdf, id.xy, vec4f(d, 0.0, 0.0));
}
"#;

/// One cascade, pre-averaged: a thread marches the four sibling rays of one
/// direction group over the cascade's interval, merges each with the merged
/// cascade above (bilinear between its four nearest probes, one sample: that
/// cascade is stored pre-averaged the same way) and stores their mean. Stored
/// as `4^c` blocks of probes, so cascade 0 is the fluence itself.
pub(super) const CASCADE: &str = r#"
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var sdf: texture_2d<f32>;
@group(0) @binding(2) var scene: texture_2d<f32>;
@group(0) @binding(3) var prev: texture_2d<f32>;
@group(0) @binding(4) var samp: sampler;
@group(0) @binding(5) var dst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(6) var height: texture_2d<f32>;

// Through the scene at mip `P.jump` (cells of `P.min_step` pixels), cell by
// cell: each chord absorbs its share of the cell's opacity (a full crossing
// averages pi/4 of a side) and adds the light that share emits. The distance
// field skips open space. At mip 0 cells are opaque or not: exact hits.
// 2.5D (light_h > 0): the emitters hang `light_h` off the surface under
// them, and a ray is blocked only where the relief rises above the line from
// the probe to the light: the march keeps the steepest slope seen so far (the
// horizon) and a light shows by how far it clears it (`soft`, in slope).
// Light also takes the wall's Lambert term and inverse-square falloff,
// relative to flatland's 1/t: 2·h·t / (t² + h²), held at 1 inside t < h.
fn march(o: vec2f, d: vec2f, t0: f32, t1: f32) -> vec4f {
    let size = vec2f(f32(P.gw), f32(P.gh));
    let cell = P.min_step;
    let inv = 1.0 / select(d, vec2f(1e-6), abs(d) < vec2f(1e-6));
    let lit = P.light_h > 0.0;
    var hp = 0.0;
    if (lit) { hp = textureSampleLevel(height, samp, o / size, 0.0).r; }
    var hor = -1e4;
    var light = vec3f(0.0);
    var through = 1.0;
    var t = t0;
    for (var s = 0u; s < 48u; s++) {
        if (t >= t1) { break; }
        let x = o + d * t;
        if (any(x < vec2f(0.0)) || any(x >= size)) { break; }
        // Distance at half size, made conservative for any pixel inside it.
        let far = textureLoad(sdf, vec2i(x * 0.5), 0).r * 2.0 - 3.0;
        if (far >= cell) {
            var skip = far - 0.5 * cell;
            if (lit) {
                // No light in the skip, only relief: its tallest, from a
                // max mip about the step's size, in steps that grow with
                // the distance so the horizon stays within a few percent.
                skip = min(skip, max(0.4 * t, cell));
                let lv = clamp(log2(skip), 0.0, f32(textureNumLevels(height) - 1u));
                let hs = textureSampleLevel(height, samp, (x + d * (0.5 * skip)) / size, lv).r;
                hor = max(hor, (hs - hp) / max(t + 0.5 * skip, 0.5));
            }
            t += skip;
            continue;
        }
        let c = floor(x / cell);
        let exits = (c + step(vec2f(0.0), d)) * cell;
        let to_exit = (exits - x) * inv;
        let chord = min(min(to_exit.x, to_exit.y), t1 - t) + 1e-3;
        let mid = x + d * (0.5 * chord);
        var m: vec4f;
        if (P.jump == 0u) {
            m = textureLoad(scene, vec2i(c), 0);
            m.a = opacity(m.a);
        } else {
            // Filtered at the chord's middle: soft cell edges, no blocks.
            m = textureSampleLevel(scene, samp, mid / size, f32(P.jump));
        }
        // Each chord absorbs its share of the cell's opacity.
        if (m.a > 0.0) {
            let a = 1.0 - pow(1.0 - min(m.a, 0.999), chord / cell);
            m = vec4f(m.rgb * (a / m.a), a);
        }
        var e = m.rgb;
        if (lit) {
            let tm = max(t + 0.5 * chord, 0.5);
            let hs = textureSampleLevel(height, samp, mid / size, max(f32(P.jump) - 2.0, 0.0)).r;
            let rise = hs + P.light_h - hp;
            let vis = clamp((rise / tm - hor) / P.soft + 0.5, 0.0, 1.0);
            // Closer than the light's height, flatland's own 1/t already
            // carries the near field: the factor holds at its peak, 1.
            let tl = max(tm, rise);
            e *= vis * 2.0 * max(rise, 0.0) * tl / (tl * tl + rise * rise);
            hor = max(hor, (hs - hp) / tm);
        }
        if (P.falloff > 0.0) { e /= 1.0 + t / P.falloff; }
        light += through * e;
        through *= 1.0 - m.a;
        if (through < 0.02) { return vec4f(light, 0.0); }
        t += chord;
    }
    if (lit) {
        // What lies past the interval shows as far as a light there would
        // clear this interval's horizon.
        through *= clamp(((P.light_h - hp) / max(t1, 0.5) - hor) / P.soft + 0.5, 0.0, 1.0);
    }
    return vec4f(light, through);
}

@compute @workgroup_size(16, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
    let b = 1u << P.cascade;
    if (id.x >= b * P.pw || id.y >= b * P.ph) { return; }
    let blk = id.xy / vec2u(P.pw, P.ph);
    let probe = id.xy % vec2u(P.pw, P.ph);
    let m = blk.y * b + blk.x;
    let spacing = f32(b);
    let origin = (vec2f(probe) + 0.5) * spacing;
    let rays = f32(4u * b * b);
    let merge = P.cascade + 1u < P.count;
    let nb = b * 2u;
    let np = vec2f(f32(P.npw), f32(P.nph));
    let f = clamp(origin / (spacing * 2.0), vec2f(0.5), np - 0.5);
    let tex = vec2f(P.tex_w, P.tex_h);
    var acc = vec3f(0.0);
    for (var k = 0u; k < 4u; k++) {
        let i = m * 4u + k;
        let ang = (f32(i) + 0.5) / rays * TAU;
        let r = march(origin, vec2f(cos(ang), sin(ang)), P.istart, P.iend);
        var light = r.rgb;
        if (r.a > 0.0 && merge) {
            let corner = vec2f(f32(i % nb), f32(i / nb)) * np;
            light += r.a * textureSampleLevel(prev, samp, (corner + f) / tex, 0.0).rgb;
        }
        acc += light;
    }
    textureStore(dst, id.xy, vec4f(acc * 0.25, 1.0));
}
"#;

/// Light around the occluders: per 16×16 block of cascade 0, the summed
/// fluence of its open pixels (rgb) and how many are open (a), for a
/// normalized blur in the resolve.
pub(super) const BLOCKS: &str = r#"
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var m0: texture_2d<f32>;
@group(0) @binding(2) var scene: texture_2d<f32>;
@group(0) @binding(3) var blocks: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= (P.gw + 15u) / 16u || id.y >= (P.gh + 15u) / 16u) { return; }
    var acc = vec4f(0.0);
    for (var y = 0u; y < 16u; y += 2u) {
        for (var x = 0u; x < 16u; x += 2u) {
            let q = id.xy * 16u + vec2u(x, y);
            if (q.x >= P.gw || q.y >= P.gh) { continue; }
            if (textureLoad(scene, vec2i(q), 0).a < 0.5) {
                acc += vec4f(textureLoad(m0, vec2i(q), 0).rgb, 1.0);
            }
        }
    }
    textureStore(blocks, id.xy, acc / 64.0);
}
"#;

/// Fluence per pixel is cascade 0. An occluder pixel takes the light of the
/// open pixels around it (a normalized blur over ~48 pixels), so its face is
/// lit across.
pub(super) const RESOLVE: &str = r#"
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var m0: texture_2d<f32>;
@group(0) @binding(2) var scene: texture_2d<f32>;
@group(0) @binding(3) var blocks: texture_2d<f32>;
@group(0) @binding(4) var samp: sampler;
@group(0) @binding(5) var gi: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= P.gw || id.y >= P.gh) { return; }
    let p = vec2i(id.xy);
    let flag = textureLoad(scene, p, 0).a;
    // A 3×3 tap Gaussian two pixels apart, over the open pixels only: takes
    // out the angular aliasing cascade 0's four rays leave beside thin
    // lights, never across a wall.
    let last = vec2i(i32(P.gw) - 1, i32(P.gh) - 1);
    var sum = vec4f(0.0);
    for (var k = 0; k < 9; k++) {
        let o = vec2i(k % 3 - 1, k / 3 - 1) * 2;
        let q = clamp(p + o, vec2i(0), last);
        let f = textureLoad(scene, q, 0).a;
        if (f > 0.5 && f < 1.5) { continue; }
        let w = exp(-0.3 * f32(dot(o, o)));
        sum += vec4f(textureLoad(m0, q, 0).rgb, 1.0) * w;
    }
    var light = sum.rgb / max(sum.a, 1e-4);
    if (flag > 0.5 && flag < 1.5) {
        let size = vec2f(textureDimensions(blocks));
        let uv = (vec2f(p) + 0.5) / 16.0;
        var acc = vec4f(0.0);
        for (var k = 0; k < 9; k++) {
            let o = vec2f(f32(k % 3) - 1.0, f32(k / 3) - 1.0);
            acc += textureSampleLevel(blocks, samp, (uv + o) / size, 0.0) * (2.0 - length(o) * 0.5);
        }
        light = acc.rgb / max(acc.a, 1e-3) * P.relief * smoothstep(0.0, 0.05, acc.a);
    }
    // a: open (1) or occluder (0), for the edge-aware upsample.
    textureStore(gi, p, vec4f(light, select(1.0, 0.0, flag > 0.5 && flag < 1.5)));
}
"#;

pub(super) const COMPOSITE: &str = r#"
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var surface: texture_2d<f32>;
@group(0) @binding(2) var emissive: texture_2d<f32>;
@group(0) @binding(3) var gi: texture_2d<f32>;
@group(0) @binding(4) var samp: sampler;
@group(0) @binding(5) var occluders: texture_2d<f32>;
@group(0) @binding(6) var heights: texture_2d<f32>;

struct V { @builtin(position) pos: vec4f, @location(0) uv: vec2f };

@vertex
fn vs(@builtin(vertex_index) vi: u32) -> V {
    let uv = vec2f(f32((vi << 1u) & 2u), f32(vi & 2u));
    var out: V;
    out.pos = vec4f(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0);
    out.uv = uv;
    return out;
}

fn rise(uv: vec2f) -> f32 { return textureSampleLevel(occluders, samp, uv, 0.0).r; }

@fragment
fn fs(in: V) -> @location(0) vec4f {
    let albedo = textureSampleLevel(surface, samp, in.uv, 0.0).rgb;
    let e = max(textureSampleLevel(emissive, samp, in.uv, 0.0).rgb, vec3f(0.0));
    let lit = P.light_h > 0.0;
    // Bilinear over the GI texels on this pixel's side of the occluder mask,
    // so light and shadow edges follow the mask at full resolution (flat
    // mode; in 2.5D every texel is open).
    let o = textureSampleLevel(occluders, samp, in.uv, 0.0);
    let open = lit || max(o.r, max(o.g, o.b)) * o.a <= 0.5;
    let dims = vec2f(textureDimensions(gi));
    let g = in.uv * dims - 0.5;
    let base = floor(g);
    let f = g - base;
    var acc = vec4f(0.0);
    var lum: array<f32, 4>;
    for (var k = 0u; k < 4u; k++) {
        let c = vec2f(f32(k & 1u), f32(k >> 1u));
        let q = vec2i(clamp(base + c, vec2f(0.0), dims - 1.0));
        let t = textureLoad(gi, q, 0);
        lum[k] = dot(t.rgb, vec3f(0.2126, 0.7152, 0.0722));
        let wb = mix(1.0 - f, f, c);
        var w = wb.x * wb.y + 1e-4;
        if ((t.a > 0.5) != open) { w *= 1e-3; }
        if (lit) {
            // Edge-aware on the relief too: a texel across a frame, sill or
            // column edge (a jump of more than a few px) counts less; flutes
            // and tooling (a px or two) do not split the light.
            let dh = (textureLoad(heights, q, 0).r - o.r * P.depth) / 1.6;
            w *= 0.25 + 0.75 / (1.0 + dh * dh);
        }
        acc += vec4f(t.rgb * w, w);
    }
    let light = acc.rgb / acc.a;
    var shade = 1.0;
    if (lit && P.ngain > 0.0) {
        // Relief shading: the normal from the height map, the light's
        // direction from the fluence gradient (toward the brighter side) and
        // its distance from that gradient's falloff (1/t²: t = 2L/|∇L|).
        let od = vec2f(textureDimensions(occluders));
        let to_out = od.x / dims.x;
        let depth = P.depth * to_out;
        let lh = P.light_h * to_out;
        // Slopes over ±2 px (bilinear: a small blur) with steps capped, so
        // a sharp arris reads as a bevel, not a cliff.
        let px = 2.0 / od;
        let hx = (rise(in.uv + vec2f(px.x, 0.0)) - rise(in.uv - vec2f(px.x, 0.0))) / 4.0 * depth;
        let hy = (rise(in.uv + vec2f(0.0, px.y)) - rise(in.uv - vec2f(0.0, px.y))) / 4.0 * depth;
        let n = normalize(vec3f(-clamp(vec2f(hx, hy), vec2f(-0.8), vec2f(0.8)), 1.0));
        let grad = vec2f(mix(lum[1] - lum[0], lum[3] - lum[2], f.y), mix(lum[2] - lum[0], lum[3] - lum[1], f.x)) / to_out;
        let gl = length(grad);
        let l = dot(light, vec3f(0.2126, 0.7152, 0.0722));
        // Next to a tube the light is overhead (and the gradient flips
        // across it texel by texel): distance can fall to 0 there.
        let dist = clamp(2.0 * l / max(gl, 1e-6) - 0.5 * lh, 0.0, 8.0 * lh);
        let dir = select(vec2f(0.0), grad / gl, gl > 1e-6);
        let to_light = normalize(vec3f(dir * dist, max(lh - o.r * depth, 1.0)));
        // Fluence comes from every side, not only the brightest: faces turned
        // away keep a share of it.
        let s = clamp(dot(n, to_light) / max(to_light.z, 0.2), 0.3, 1.25);
        shade = mix(1.0, s, P.ngain);
    }
    return vec4f(albedo * (P.ambient + light * P.intensity * shade) + e * P.egain, 1.0);
}
"#;
