// Goo (goo.rs): stylised liquid, not a simulation. A few dozen to a few
// hundred blobs drift on a curl-noise current around a home point, with no
// gravity unless asked for. They cohere into clumps that split and re-merge,
// burst apart on a beat and splash onto the floor and onto collider spheres.
//
// The surface is traced exactly for every pixel (never a voxel grid), so it
// stays smooth at any size. Each blob drags a strand: seven points that
// follow its recent path like a rope (none moves until the one ahead pulls
// it past a segment's length) and slowly draw in when it rests. The strand
// is drawn as tapering segments, so goo curls, ribbons and drips. Blobs
// join with a smooth minimum. Colour rides on the blobs: each
// carries a phase, and where blobs merge their phases blend, so the colours
// swirl as they mix. A picture (any layer's frame) can ride the flow as well.

struct Goo {
    motion: vec4f,   // dt, time, flow strength, flow scale
    shape: vec4f,    // count, stretch (s), merge (m), cohesion
    force: vec4f,    // gravity xyz, drag
    center: vec4f,   // home xyz, spread (m)
    splash: vec4f,   // kick (this frame), splash strength, floor y (< -50: none), reset
    look: vec4f,     // finish, roughness, glow, ior
    col_a: vec4f,    // rgb, swirl amount
    col_b: vec4f,    // rgb, swirl scale
    tex: vec4f,      // picture mix, picture scale, has picture, flow speed
    size: vec4f,     // smallest radius, largest radius, seed, wobble
    colliders: array<vec4f, 4>, // xyz, radius (0: none)
    extra: vec4f,    // motion (0 cloud, 1 vortex, 2 tendrils), flatten (sheets), bead share, bead metal share
    bead: vec4f,     // bead rgb, backdrop strength (0: the stage shows through)
    back_top: vec4f, // backdrop rgb at the top
    back_low: vec4f, // backdrop rgb at the bottom
    view_proj: mat4x4f, // this frame's camera (for binning blobs into screen tiles)
    screen: vec4f,   // width, height, tiles across, focal length (px)
    strand: vec4f,   // tip thickness (share of the blob's radius), slots a tile's list holds, _, _
    tune: vec4f,     // vortex width, bead size (share of the blob's radius), bead size variety, _
    hero: vec4f,     // centre object: kind (0 none), radius (m), spin angle, audio pulse 0..1
    hero_pos: vec4f, // its centre xyz, finish (0: as designed)
    hero_col: vec4f, // its colour (linear), glow
    hero_more: vec4f,// animation phase (runs faster on the beat), reaction, _, _
    eye: vec4f,      // last frame's camera position, w 1 once known
}
const TILE: f32 = 32.0;
// A tile lists strand segments, not blobs: an entry is blob * 8 + segment
// (0..6), or blob * 8 + 7 for a bead. A count, then the entries, nearest
// depth band first (see `bin`). goo.rs sizes a list (G.strand.y slots, the
// count included) for every segment the goo has, so a tile never drops one.
fn tile_slots() -> u32 { return u32(G.strand.y); }
// Depth bands for ordering a tile's list: four an octave from 5 cm.
const BANDS: u32 = 32u;
fn depth_band(z: f32) -> u32 { return u32(clamp(log2(max(z, 0.05) / 0.05) * 4.0, 0.0, f32(BANDS - 1u))); }
// The nearest view depth a band holds.
fn band_floor(k: u32) -> f32 { return select(0.05 * exp2(f32(k) * 0.25), -1e9, k == 0u); }
const CAPS: u32 = 7u;
struct Cap { a: vec4f, b: vec4f }
// Segment j of a blob's strand: from the blob (j = 0) or the point before,
// to strand point j, its radius tapering toward the tip.
fn capsule(b: Blob, j: u32) -> Cap {
    let start = select(b.trail[max(j, 1u) - 1u].xyz, b.pos.xyz, j == 0u);
    let tip = G.strand.x;
    let ra = b.pos.w * mix(1.0, tip, pow(f32(j) / f32(CAPS), 1.25));
    let rb = b.pos.w * mix(1.0, tip, pow(f32(j + 1u) / f32(CAPS), 1.25));
    return Cap(vec4f(start, ra), vec4f(b.trail[j].xyz, rb));
}
// How far a segment (and the blend and wobble round it) reaches.
fn cap_bound(c: Cap) -> vec4f {
    let grow = (1.0 + 0.25 * G.extra.y) * (1.0 + G.size.w * 0.08);
    return vec4f((c.a.xyz + c.b.xyz) * 0.5, length(c.b.xyz - c.a.xyz) * 0.5 + max(c.a.w, c.b.w) * grow + G.shape.z);
}
const TRAIL: u32 = 7u;
// How far a blob and its strand (and the blend round them) reach: set by the step.
fn bound(b: Blob) -> vec4f { return b.bound; }
fn is_bead(i: u32) -> bool { return hash(u32(G.size.z) * 131u + i * 7u + 13u) < G.extra.z; }
// A bead's radius: its blob's, scaled, each bead a little different.
fn bead_radius(i: u32, r: f32) -> f32 {
    return r * G.tune.y * max(1.0 + G.tune.z * (hash(u32(G.size.z) * 131u + i * 7u + 29u) * 2.0 - 1.0), 0.15);
}
struct Blob { pos: vec4f, vel: vec4f, home: vec4f, bound: vec4f, trail: array<vec4f, 7> }
// A tile's entry `j` of blob `i`: its bound, or w < 0 when it adds nothing.
fn entry_bound(b: Blob, i: u32, j: u32) -> vec4f {
    let bead = is_bead(i);
    // A bead is one sphere (entry 7); goo is its strand's segments.
    if (bead != (j == CAPS)) { return vec4f(-1.0); }
    if (bead) { return vec4f(b.pos.xyz, bead_radius(i, b.pos.w) + 0.01); }
    let c = capsule(b, j);
    // A collapsed segment adds nothing beyond the one before it.
    if (j > 0u && dot(c.b.xyz - c.a.xyz, c.b.xyz - c.a.xyz) < 1e-6) { return vec4f(-1.0); }
    return cap_bound(c);
}


@group(1) @binding(0) var<uniform> G: Goo;
@group(1) @binding(1) var<storage, read_write> blobs: array<Blob>;
// The step reads last frame's blobs here and writes this frame's into
// `blobs` (goo.rs swaps the pair each frame), so no thread reads a
// neighbour another thread is rewriting. Only the step binds it.
@group(1) @binding(7) var<storage, read> blobs_in: array<Blob>;
// Each entry's bound (blob * 8 + entry, as `entry_bound`), written by the
// step for the blobs it moves: binning and drawing read four floats an
// entry, not the blob and its strand.
@group(1) @binding(8) var<storage, read_write> seg_bounds: array<vec4f>;

fn hash(n: u32) -> f32 {
    var x = n * 747796405u + 2891336453u;
    x = ((x >> ((x >> 28u) + 4u)) ^ x) * 277803737u;
    return f32((x >> 22u) ^ x) / 4294967296.0;
}

// A smooth vector potential; its curl is a divergence-free current.
fn potential(p: vec3f, t: f32) -> vec3f {
    return vec3f(
        sin(p.y * 1.0 + t * 0.61) + 0.6 * sin(p.z * 1.7 - t * 0.43),
        sin(p.z * 1.1 + t * 0.53) + 0.6 * sin(p.x * 1.3 + t * 0.71),
        sin(p.x * 0.9 - t * 0.47) + 0.6 * sin(p.y * 1.9 + t * 0.37));
}
// A unit vector square to `a`, built against `axis`; a second axis when
// `a` runs along the first (the plain cross product is zero there).
fn across(a: vec3f, axis: vec3f) -> vec3f {
    var c = cross(a, axis);
    if (dot(c, c) < 1e-4 * dot(a, a) * dot(axis, axis)) { c = cross(a, vec3f(axis.y, -axis.x, axis.z)); }
    return c * inverseSqrt(max(dot(c, c), 1e-12));
}

fn curl(p: vec3f, t: f32) -> vec3f {
    let e = 0.05;
    let dx = (potential(p + vec3f(e, 0.0, 0.0), t) - potential(p - vec3f(e, 0.0, 0.0), t)) / (2.0 * e);
    let dy = (potential(p + vec3f(0.0, e, 0.0), t) - potential(p - vec3f(0.0, e, 0.0), t)) / (2.0 * e);
    let dz = (potential(p + vec3f(0.0, 0.0, e), t) - potential(p - vec3f(0.0, 0.0, e), t)) / (2.0 * e);
    return vec3f(dy.z - dz.y, dz.x - dx.z, dx.y - dy.x);
}

@compute @workgroup_size(64)
fn step(@builtin(global_invocation_id) gid: vec3u) {
    let i = gid.x;
    let count = u32(G.shape.x);
    if (i >= count) { return; }
    let seed = u32(G.size.z) * 131u + i * 7u;
    var b = blobs_in[i];
    if (G.splash.w > 0.5 || b.pos.w <= 0.0) {
        // Seed a clump around home: mostly small blobs, a few large ones.
        let u = vec3f(hash(seed), hash(seed + 1u), hash(seed + 2u)) * 2.0 - 1.0;
        let r = mix(G.size.x, G.size.y, pow(hash(seed + 3u), 2.2));
        b.pos = vec4f(G.center.xyz + u * G.center.w * 0.6, r);
        b.vel = vec4f(0.0, 0.0, 0.0, hash(seed + 4u));
        b.home = vec4f(u * G.center.w * 0.5, hash(seed + 5u));
        for (var k = 0u; k < TRAIL; k++) { b.trail[k] = vec4f(b.pos.xyz, 0.0); }
        b.bound = vec4f(b.pos.xyz, r * 1.2 + G.shape.z);
        blobs[i] = b;
        write_bounds(b, i);
        return;
    }
    let dt = G.motion.x;
    let t = G.motion.y * G.tex.w;
    var p = b.pos.xyz;
    var v = b.vel.xyz;
    var r = b.pos.w;
    var snap = false;
    // The current, the pull home (soft inside the spread, firm outside) and any gravity.
    let flow = curl(p * G.motion.w + vec3f(b.home.w * 3.0), t) * G.motion.z;
    // Home, kept outside the center object: the goo frames it rather than burying it.
    var home = G.center.xyz + b.home.xyz;
    let keep = G.hero.y * select(0.0, 1.0, G.hero.x > 0.5);
    if (keep > 0.0) {
        // A halo as the camera sees it: home swings out of the line of sight,
        // keeping a little depth, so the goo rings the object, never veils it.
        var o = home - G.hero_pos.xyz;
        if (G.eye.w > 0.5) {
            let look = normalize(G.hero_pos.xyz - G.eye.xyz);
            o -= look * dot(o, look);
        }
        let lo = keep * (1.55 + 0.6 * b.home.w);
        let dist = length(o);
        home = G.hero_pos.xyz + select(normalize(b.home.xyz + vec3f(1e-4, 2e-4, 0.0)), o / dist, dist > 1e-4) * max(dist, lo);
    }
    let to_home = home - p;
    let far = max(length(G.center.xyz - p) - G.center.w, 0.0);
    var acc = flow + to_home * G.shape.w + normalize(G.center.xyz - p + vec3f(1e-5)) * far * 4.0 + G.force.xyz;
    let mode = u32(G.extra.x);
    if (mode == 1u) {
        // Vortex: each blob spirals up a twisting column, swelling in from
        // nothing at the foot and thinning away at the crown; its strand
        // draws the spiral, so the column reads as ribbons, not dots.
        let rise = 0.06 * G.motion.z;
        let h = fract(b.home.w + t * rise);
        let was = fract(b.home.w + (t - dt * G.tex.w) * rise);
        let y = (h - 0.5) * 2.4 * G.center.w;
        let ang = hash(seed + 21u) * 6.2831853 + t * (0.8 + 0.5 * hash(seed + 22u)) * G.motion.z;
        let rad = (G.center.w * (0.2 + 0.3 * (0.5 + 0.5 * sin(y * 2.6 + t * 0.5))) * (0.55 + 0.45 * h)
            + hash(seed + 23u) * 0.12 * G.center.w) * G.tune.x;
        var goal = G.center.xyz + vec3f(cos(ang) * rad, y, sin(ang) * rad);
        if (keep > 0.0) {
            // Round the object, not through it.
            let o = goal - G.hero_pos.xyz;
            let lo = keep * 1.3;
            if (length(o) < lo) { goal = G.hero_pos.xyz + normalize(o + vec3f(1e-4, 0.0, 2e-4)) * lo; }
        }
        acc = (goal - p) * 12.0 - v * 2.5 + flow * 0.25 + G.force.xyz;
        r = mix(G.size.x, G.size.y, pow(hash(seed + 3u), 2.2)) * (0.15 + 0.85 * sin(3.14159265 * h));
        // Back to the foot: start there, strand and all, rather than fly down through the column.
        if (h < was) { p = goal; v = vec3f(0.0); snap = true; }
    } else if (mode == 2u) {
        // Tendrils: blobs chain along shared spokes (about a dozen each), so
        // they merge into continuous strands that bend away from the core,
        // reach out, curl and draw back in.
        let spokes = max(3u, count / 24u);
        let spoke = i % spokes;
        let along = (f32(i / spokes) + 0.5) / f32(max(1u, count / spokes));
        let sseed = u32(G.size.z) * 977u + spoke * 31u;
        let dir = normalize(vec3f(hash(sseed), hash(sseed + 1u), hash(sseed + 2u)) * 2.0 - 1.0 + vec3f(1e-4));
        let side = across(dir, vec3f(0.2, 1.0, 0.1));
        let up = cross(side, dir);
        let breathe = 0.55 + 0.45 * sin(t * 0.8 + hash(sseed + 3u) * 6.2831853);
        let reach = G.center.w * breathe * along;
        let bend = (side * sin(t * 0.7 + along * 3.0 + f32(spoke)) + up * cos(t * 0.5 + along * 2.4)) * along * along * G.center.w * 0.45;
        // Tendrils reach out from the object's surface when there is one.
        let goal = G.center.xyz + dir * (reach + keep * 1.1) + bend;
        acc = (goal - p) * 14.0 - v * 2.0 + flow * 0.3 + G.force.xyz;
    }
    // Neighbours: a gentle pull within reach (clumps), a push when crowded (no collapse).
    // Tendrils hold their strands by their spokes; clumping would knot them.
    let neighbours = select(count, 0u, mode == 2u);
    for (var j = 0u; j < neighbours; j++) {
        if (j == i) { continue; }
        let o = blobs_in[j].pos;
        let d = o.xyz - p;
        let dist = length(d) + 1e-5;
        let touch = (r + o.w) * 0.9;
        if (dist < touch) {
            acc -= d / dist * (touch - dist) * 18.0;
        } else if (dist < touch * 2.5) {
            acc += d / dist * G.shape.w * 0.6;
        }
    }
    // Never between the camera and the object: blobs drifting into the line of sight slide aside.
    if (keep > 0.0 && G.eye.w > 0.5) {
        let look = normalize(G.hero_pos.xyz - G.eye.xyz);
        let o = p - G.hero_pos.xyz;
        let along = dot(o, look);
        if (along < keep * 0.6) {
            let side = o - look * along;
            let sd = length(side);
            let clear = keep * 1.3 + r;
            if (sd < clear) {
                let away = select(normalize(cross(look, vec3f(0.0, 1.0, 0.0)) + vec3f(1e-4)), side / sd, sd > 1e-4);
                acc += away * (clear - sd) * 40.0;
            }
        }
    }
    // A beat throws the goo out from home; each blob a little differently.
    if (G.splash.x > 0.0) {
        let out = normalize(p - G.center.xyz + (vec3f(hash(seed + 9u), hash(seed + 10u), hash(seed + 11u)) - 0.5) * 0.6);
        v += out * G.splash.x * G.splash.y * (0.4 + hash(seed + 12u) * 1.2);
    }
    v = (v + acc * dt) * exp(-G.force.w * dt);
    p += v * dt;
    // Splash onto the floor and the colliders: it sticks a little and slides.
    if (G.splash.z > -50.0 && p.y < G.splash.z + r * 0.55) {
        p.y = G.splash.z + r * 0.55;
        if (v.y < 0.0) { v = vec3f(v.x * 0.8, -v.y * 0.15, v.z * 0.8); }
    }
    // The center object: the goo slides round it, touching but never inside.
    if (keep > 0.0) {
        let d = p - G.hero_pos.xyz;
        let dist = length(d) + 1e-5;
        let reach = keep * select(1.02, 0.5, u32(G.hero.x) == 6u) + r * 0.85;
        if (dist < reach) {
            let n = d / dist;
            p = G.hero_pos.xyz + n * reach;
            let vn = dot(v, n);
            if (vn < 0.0) { v = (v - n * vn) * 0.9 - n * vn * 0.2; }
        }
    }
    for (var k = 0u; k < 4u; k++) {
        let c = G.colliders[k];
        if (c.w <= 0.0) { continue; }
        let d = p - c.xyz;
        let dist = length(d) + 1e-5;
        let reach = c.w + r * 0.55;
        if (dist < reach) {
            let n = d / dist;
            p = c.xyz + n * reach;
            let vn = dot(v, n);
            if (vn < 0.0) { v = (v - n * vn) * 0.85 - n * vn * 0.12; }
        }
    }
    // The strand follows like a rope: each point moves only when the one
    // ahead pulls it past a segment; at rest it slowly draws in.
    let seg = G.shape.y * 0.18;
    var prev = p;
    var lo = p - vec3f(r);
    var hi = p + vec3f(r);
    for (var k = 0u; k < TRAIL; k++) {
        var d = select(b.trail[k].xyz - prev, vec3f(0.0), snap);
        let len = length(d);
        if (len > seg) { d *= seg / len; }
        d *= exp(-dt * 0.8);
        let q = prev + d;
        b.trail[k] = vec4f(q, 0.0);
        lo = min(lo, q - vec3f(r));
        hi = max(hi, q + vec3f(r));
        prev = q;
    }
    b.bound = vec4f((lo + hi) * 0.5, length(hi - lo) * 0.5 * (1.0 + 0.25 * G.extra.y) + r * G.size.w * 0.08 + G.shape.z);
    b.pos = vec4f(p, r);
    b.vel = vec4f(v, fract(b.vel.w + dt * 0.03 * (hash(seed + 6u) - 0.5)));
    blobs[i] = b;
    write_bounds(b, i);
}

// The step's own: this blob's entry bounds for binning and drawing.
fn write_bounds(b: Blob, i: u32) {
    for (var j = 0u; j < CAPS + 1u; j++) { seg_bounds[i * 8u + j] = entry_bound(b, i, j); }
}

// ── Drawing ─────────────────────────────────────────────────────────────

@group(1) @binding(2) var scene_copy: texture_2d<f32>;
@group(1) @binding(3) var depth_copy: texture_depth_2d;
@group(1) @binding(4) var scene_sampler: sampler;
@group(1) @binding(5) var picture: texture_2d<f32>;
@group(1) @binding(6) var<storage, read> tiles: array<u32>;

const MAX_NEAR: u32 = 64u;
// How far shading looks from a hit: the segments kept for it, and so the
// self-shadow march's length (past this it would find nothing kept).
const SHADE_REACH: f32 = 0.28;
// Each entry: the segment, and the ray's entry and exit of its bound (f32 bits),
// one record so a lookup is one load of the spilled list, not three.
var<private> near: array<vec3u, 64>;
fn near_t(n: u32) -> f32 { return bitcast<f32>(near[n].y); }
// While marching: the ray parameter, so segments whose bounds the ray is not
// inside right now are skipped (< 0: shading, every kept segment counts).
var<private> march_t: f32 = -1.0;
// The nearest bound ahead of march_t that was skipped: a step must not pass it.
var<private> next_enter: f32 = 1e5;
var<private> near_count: u32;

// One segment of the tile, ready to measure: its capsule (ends, radii), its
// bound, its blob's position (xyz, radius), and seed, colour phase, bead
// radius (< 0: not a bead) and blob index.
struct Seg { a: vec4f, b: vec4f, bound: vec4f, pos: vec4f, misc: vec4f }
// The trace runs as a compute pass (cs_goo): each 8x8 group of pixels lies
// in one screen tile and reads that tile's segments once into this cache,
// so marching and shading measure from it, not from the blob buffers. A
// tile with more segments than fit reads them in place (`cached` false).
const SEG_CACHE: u32 = 64u;
var<workgroup> seg_cache: array<Seg, 64>;
var<private> cached: bool = false;
var<private> cache_tile: u32 = 0u;

fn seg_load(e: u32) -> Seg {
    let i = e / 8u;
    let j = e % 8u;
    let bp = blobs[i].pos;
    var s: Seg;
    s.pos = bp;
    s.bound = seg_bounds[e];
    s.misc = vec4f(blobs[i].home.w, blobs[i].vel.w, -1.0, f32(i));
    if (j == 7u) {
        s.misc.z = bead_radius(i, bp.w);
        return s;
    }
    let start = select(blobs[i].trail[max(j, 1u) - 1u].xyz, bp.xyz, j == 0u);
    s.a = vec4f(start, bp.w * mix(1.0, G.strand.x, pow(f32(j) / f32(CAPS), 1.25)));
    s.b = vec4f(blobs[i].trail[j].xyz, bp.w * mix(1.0, G.strand.x, pow(f32(j + 1u) / f32(CAPS), 1.25)));
    return s;
}

// A pixel's list holds cache slots while the tile is cached, else entries.
fn seg_of(id: u32) -> Seg {
    if (cached) { return seg_cache[id]; }
    return seg_load(id);
}

fn seg_bound_of(id: u32) -> vec4f {
    if (cached) { return seg_cache[id].bound; }
    return seg_bounds[id];
}

struct FullOut { @builtin(position) pos: vec4f };

@vertex
fn vs_full(@builtin(vertex_index) v: u32) -> FullOut {
    let p = vec2f(f32((v << 1u) & 2u), f32(v & 2u));
    var out: FullOut;
    out.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0);
    return out;
}

fn to_screen(w: vec3f) -> vec3f {
    let c = frame.view_proj * vec4f(w, 1.0);
    let n = c.xyz / c.w;
    return vec3f(n.x * 0.5 + 0.5, 0.5 - n.y * 0.5, n.z);
}

fn smin(a: f32, b: f32, k: f32) -> vec2f {
    let h = max(k - abs(a - b), 0.0) / k;
    let m = h * h * 0.25 * k;
    // The second value is how much of b is in the blend (for colour).
    let w = select(0.5 * h, 1.0 - 0.5 * h, b < a);
    return vec2f(min(a, b) - m, w);
}

fn cap_distance(b: Blob, c: Cap, p: vec3f) -> f32 {
    return cap_distance_at(b.pos, b.home.w, c, p);
}

/// `cap_distance` from the blob's position (xyz, radius) and seed (`home.w`).
fn cap_distance_at(pos: vec4f, seed: f32, c: Cap, p: vec3f) -> f32 {
    // Slow, broad undulation: the skin breathes rather than bristles.
    let wob = 1.0 + G.size.w * 0.07 * sin(dot(p - pos.xyz, vec3f(3.4, 2.7, 3.1)) / max(pos.w * 4.0, 0.3) + G.motion.y * 1.6 + seed * 6.0);
    let sheet = G.extra.y;
    let ba = c.b.xyz - c.a.xyz;
    let l2 = dot(ba, ba);
    var h = 0.0;
    if (l2 > 1e-8) { h = clamp(dot(p - c.a.xyz, ba) / l2, 0.0, 1.0); }
    var q = p - c.a.xyz - ba * h;
    var kk = 1.0;
    if (sheet > 0.0 && l2 > 1e-8) {
        // Sheets: flattened across the segment's run, into ribbons.
        let n = across(ba, vec3f(0.31, 0.93, 0.19));
        kk = 1.0 / max(1.0 - 0.8 * sheet, 0.2);
        q += n * dot(q, n) * (kk - 1.0);
    }
    return (length(q) - mix(c.a.w, c.b.w, h) * wob * (1.0 + 0.25 * sheet)) / kk;
}

// The surface: (distance, colour phase).
fn goo(p: vec3f) -> vec2f {
    var d = 1e5;
    var phase = 0.0;
    var bead = 1e5;
    var bead_id = 0u;
    let k = G.shape.z;
    var first = true;
    for (var n = 0u; n < near_count; n++) {
        // Marching: only segments whose bounds this point of the ray is inside.
        let entry = near[n];
        let enter_n = bitcast<f32>(entry.y);
        if (march_t >= 0.0 && (march_t < enter_n || march_t > bitcast<f32>(entry.z))) {
            // The list runs nearest entry first: this and every one after
            // begin past here, and this one first.
            if (enter_n > march_t) { next_enter = min(next_enter, enter_n); break; }
            continue;
        }
        let sg = seg_of(entry.x);
        if (sg.misc.z >= 0.0) {
            // Beads ride the flow as hard spheres; they never melt into it.
            let db = length(p - sg.pos.xyz) - sg.misc.z;
            if (db < bead) { bead = db; bead_id = u32(sg.misc.w); }
            continue;
        }
        let c = Cap(sg.a, sg.b);
        // The blend scales with the segment: big bodies fuse softly, fine tips stay crisp.
        let kk = max(min(k, max(c.a.w, c.b.w) * 1.6), 1e-4);
        // A segment whose whole reach is beyond the blend cannot change the result.
        let cb = sg.bound;
        if (length(p - cb.xyz) - cb.w > d + kk) { continue; }
        let di = cap_distance_at(sg.pos, sg.misc.x, c, p);
        let s = smin(d, di, kk);
        // Blend the phases on the circle so 0.99 and 0.01 meet, not cross.
        let a = sg.misc.y;
        var delta = a - phase;
        delta -= round(delta);
        phase = select(phase + delta * s.y, a, first);
        first = false;
        d = s.x;
    }
    // A bead hit carries its index as a negative phase.
    if (bead < d) { return vec2f(bead, -10.0 - f32(bead_id)); }
    return vec2f(d, phase);
}

fn goo_normal(p: vec3f) -> vec3f {
    let e = vec2f(1.0, -1.0) * 0.0015;
    let n = e.xyy * goo(p + e.xyy).x + e.yyx * goo(p + e.yyx).x + e.yxy * goo(p + e.yxy).x + e.xxx * goo(p + e.xxx).x;
    return normalize(n + vec3f(0.0, 1e-7, 0.0));
}

fn fresnel(cos_t: f32, f0: f32) -> f32 {
    return f0 + (1.0 - f0) * pow(1.0 - clamp(cos_t, 0.0, 1.0), 5.0);
}

// A soft studio the goo always has to mirror: an overhead box, two strips, a horizon.
fn studio(r: vec3f, rough: f32) -> vec3f {
    let rv = (frame.view * vec4f(r, 0.0)).xyz;
    let soft = max(rough, 0.03) * 0.5;
    let top = smoothstep(0.86 - soft, 0.97, r.y) * 1.6;
    let band = smoothstep(-0.35, -0.1, rv.y) * smoothstep(0.75, 0.5, rv.y);
    let strips = (smoothstep(0.06 + soft, 0.02, abs(rv.x - 0.66)) + 0.7 * smoothstep(0.06 + soft, 0.02, abs(rv.x + 0.72))) * band * 1.6;
    let horizon = exp(-r.y * r.y / 0.004) * 0.25;
    return vec3f(0.95, 0.97, 1.0) * (top + strips + horizon);
}

fn behind(x: vec3f, o: vec3f) -> vec3f {
    let dims = vec2f(textureDimensions(depth_copy));
    var s = to_screen(x + o * 0.4);
    for (var k = 0; k < 2; k++) {
        let uv = clamp(s.xy, vec2f(0.001), vec2f(0.999));
        let d = textureLoad(depth_copy, vec2i(uv * dims), 0);
        let w = frame.inv_view_proj * vec4f((uv - 0.5) * vec2f(2.0, -2.0), d, 1.0);
        let reach = clamp(dot(w.xyz / w.w - x, o), 0.05, 40.0);
        s = to_screen(x + o * reach);
    }
    return textureSampleLevel(scene_copy, scene_sampler, clamp(s.xy, vec2f(0.001), vec2f(0.999)), 0.0).rgb;
}

// Traced at half resolution: colour with coverage, and depth, which the
// composite (goo.rs) upsamples onto the full frame.
struct GooOut {
    @location(0) color: vec4f,
    @location(1) depth: f32,
}
const HALF: f32 = 2.0;

// A seamless studio sweep behind the goo where the stage shows nothing.
fn backdrop_color(rd: vec3f) -> vec3f {
    let v = (frame.view * vec4f(rd, 0.0)).xyz;
    let g = smoothstep(-0.6, 0.7, v.y);
    let glow = exp(-dot(v.xy, v.xy) * 2.2) * 0.35;
    return mix(G.back_low.rgb, G.back_top.rgb, g) * (1.0 + glow) * G.bead.w;
}

@group(1) @binding(10) var goo_color_out: texture_storage_2d<rgba16float, write>;
@group(1) @binding(11) var goo_depth_out: texture_storage_2d<r32float, write>;

// Scale from trace texture pixels to full-frame depth/colour pixels (1.0 full-res, 2.0 half-res).
fn trace_scale() -> vec2f {
    return vec2f(textureDimensions(depth_copy)) / max(vec2f(textureDimensions(goo_color_out)), vec2f(1.0));
}

// The tile a trace pixel's centre falls in (its list's offset).
fn tile_of(pixel: vec2f) -> u32 {
    let pxi = min(vec2i(pixel * trace_scale()), vec2i(textureDimensions(depth_copy)) - 1);
    return (u32(pxi.y) / u32(TILE) * u32(G.screen.z) + u32(pxi.x) / u32(TILE)) * tile_slots();
}

// The trace over 8x8 half-resolution pixels (16x16 on the full frame, so
// always inside one 32-pixel tile): the tile's segments read once into the
// group's cache, then each pixel traced from it.
const GROUP_W: u32 = 8u;
const GROUP_H: u32 = 8u;
@compute @workgroup_size(GROUP_W, GROUP_H, 1)
fn cs_goo(@builtin(global_invocation_id) gid: vec3u, @builtin(local_invocation_index) li: u32, @builtin(workgroup_id) wg: vec3u) {
    let tile = tile_of(vec2f(wg.xy * vec2u(GROUP_W, GROUP_H)) + 0.5);
    let listed = min(tiles[tile], tile_slots() - 1u);
    let fits = listed <= SEG_CACHE;
    if (fits) {
        for (var k = li; k < listed; k += GROUP_W * GROUP_H) {
            seg_cache[k] = seg_load(tiles[tile + 1u + k]);
        }
    }
    workgroupBarrier();
    cached = fits;
    cache_tile = tile;
    let size = textureDimensions(goo_color_out);
    if (any(gid.xy >= size)) { return; }
    let o = goo_trace(vec2f(gid.xy) + 0.5);
    textureStore(goo_color_out, gid.xy, o.color);
    textureStore(goo_depth_out, gid.xy, vec4f(o.depth, 0.0, 0.0, 0.0));
}

// Nothing traced at this pixel (what the old pass left cleared).
fn goo_none() -> GooOut { return GooOut(vec4f(0.0), 0.0); }

fn goo_trace(pixel: vec2f) -> GooOut {
    let dims = vec2f(textureDimensions(depth_copy));
    // This trace pixel's centre on the full frame (1:1 at full-res, 2:1 at half-res).
    let px = pixel * trace_scale();
    let uv = px / dims;
    let ndc = vec4f((uv - 0.5) * vec2f(2.0, -2.0), 1.0, 1.0);
    let far_h = frame.inv_view_proj * ndc;
    let ro = frame.cam_pos.xyz;
    let rd = normalize(far_h.xyz / far_h.w - ro);
    // What the scene already put here: the goo goes no further. On an odd
    // width or height the last half pixel's centre lands one past the edge.
    let pxi = min(vec2i(px), vec2i(dims) - 1);
    let sd = textureLoad(depth_copy, pxi, 0);
    let sw = frame.inv_view_proj * vec4f(ndc.xy, sd, 1.0);
    let t_scene = select(1e5, length(sw.xyz / sw.w - ro), sd < 1.0);

    // Keep only the blobs whose bounds this ray passes, nearest first.
    near_count = 0u;
    var t0 = 1e5;
    var t1 = 0.0;
    // Only the blobs binned into this pixel's screen tile.
    let tile = (u32(pxi.y) / u32(TILE) * u32(G.screen.z) + u32(pxi.x) / u32(TILE)) * tile_slots();
    let listed = min(tiles[tile], tile_slots() - 1u);
    // The cache holds the group's tile: a pixel in another reads in place.
    cached = cached && tile == cache_tile;
    for (var j = 0u; j < listed; j++) {
        // A cached tile's list holds cache slots; else entries.
        let e = select(tiles[tile + 1u + j], j, cached);
        let bb4 = seg_bound_of(e);
        let c = bb4.xyz;
        let rad = bb4.w;
        // The list runs in depth bands, nearest first, and a ray meets a
        // bound no nearer than the bound's nearest view depth: once this
        // pixel's list is full and the band starts past its farthest
        // entry, nothing after can get in.
        if (near_count == MAX_NEAR && band_floor(depth_band((G.view_proj * vec4f(c, 1.0)).w - rad)) > near_t(MAX_NEAR - 1u)) { break; }
        let oc = ro - c;
        let bb = dot(oc, rd);
        let cc = dot(oc, oc) - rad * rad;
        let disc = bb * bb - cc;
        if (disc <= 0.0) { continue; }
        let q = sqrt(disc);
        let enter = max(-bb - q, 0.0);
        let exit = -bb + q;
        if (exit <= 0.0 || enter > t_scene) { continue; }
        // Nearest first: when a crowded pixel overflows, the far segments go, not random ones.
        if (near_count < MAX_NEAR || enter < near_t(MAX_NEAR - 1u)) {
            var at = min(near_count, MAX_NEAR - 1u);
            while (at > 0u && near_t(at - 1u) > enter) {
                near[at] = near[at - 1u];
                at -= 1u;
            }
            near[at] = vec3u(e, bitcast<u32>(enter), bitcast<u32>(exit));
            near_count = min(near_count + 1u, MAX_NEAR);
        }
        t0 = min(t0, enter);
        t1 = max(t1, exit);
    }
    if (near_count == 0u) { return goo_none(); }
    t1 = min(t1, t_scene);

    var t = t0;
    var hit = false;
    for (var s = 0; s < 96; s++) {
        march_t = t;
        next_enter = 1e5;
        let d = goo(ro + rd * t).x;
        if (d < 0.0004 * t) { hit = true; break; }
        // Never past a skipped segment's bounds: stop at their edge and look again.
        t += max(min(d * 0.85, next_enter - t + 0.0005), 0.0008);
        if (t > t1) { break; }
    }
    if (!hit) { return goo_none(); }
    march_t = -1.0;
    let p = ro + rd * t;
    // Shading only looks around the hit: keep the segments within reach of
    // it, so the normal, occlusion, shadow and thickness samples stay cheap.
    var kept = 0u;
    for (var j = 0u; j < near_count; j++) {
        let bb = seg_bound_of(near[j].x);
        if (length(p - bb.xyz) - bb.w < SHADE_REACH) {
            near[kept] = near[j];
            kept += 1u;
        }
    }
    near_count = kept;
    let n = goo_normal(p);
    let v = -rd;
    let nv = max(dot(n, v), 1e-3);
    let field = goo(p);
    let bead_hit = field.y < -5.0;

    // Colour: the blended phase, rippled, between the two colours, and the picture riding the flow.
    // Marbling: the blended phase, folded by two octaves of drifting noise,
    // so colours swirl in laminar veins rather than stripes.
    let q = p * G.col_b.w + vec3f(0.0, G.motion.y * 0.12, 0.0);
    let warp = fbm(q);
    let swirl = G.col_a.w * (fbm(q + vec3f(warp * 2.6, warp * 1.7, -warp * 2.1)) - 0.5) * 2.0;
    let mixv = 0.5 + 0.5 * sin((field.y + swirl) * 6.2831853);
    var base = mix(G.col_a.rgb, G.col_b.rgb, smoothstep(0.15, 0.85, mixv));
    if (G.tex.z > 0.5 && G.tex.x > 0.0) {
        let w = (p - G.center.xyz) * G.tex.y;
        let puv = fract(vec2f(w.x + 0.35 * sin(w.y * 1.7 + field.y * 6.28), w.y + 0.35 * sin(w.z * 1.3 + G.motion.y * 0.4)) * 0.5 + 0.5);
        let pic = textureSampleLevel(picture, scene_sampler, puv, 0.0).rgb;
        base = mix(base, pic, G.tex.x);
    }

    let finish = u32(G.look.x);
    let rough = G.look.y;
    let r = reflect(-v, n);
    let env = env_specular(r, rough) + studio(r, rough) + backdrop_color(r) * 0.35;
    // Contact occlusion from the goo itself: crevices where strands meet go dark.
    var occ = 0.0;
    for (var a = 1; a <= 3; a++) {
        let h = 0.016 * f32(a * a);
        occ += (h - goo(p + n * h).x) / h * (0.6 / f32(a));
    }
    let ao = clamp(1.0 - occ * 0.55, 0.15, 1.0);
    var color = vec3f(0.0);
    var lit = vec3f(0.0);   // diffuse light (tinted by the goo)
    var spec = vec3f(0.0);  // the clear coat's highlights (white)
    var back = vec3f(0.0);
    for (var i = 0u; i < light_count(); i++) {
        let l = normalize(lights[i].pos.xyz - p);
        let rad = spot_radiance(i, p, n, 1);
        // The key light: a soft shadow from the goo onto itself. Only the
        // lit face takes it: a face turned away would march straight into
        // its own body, and the wrap and the light through thin goo are
        // light soaking round and through, not falling on the surface.
        var shade = 1.0;
        if (i == 0u && dot(n, l) > 0.0) {
            var ts = 0.02;
            for (var k2 = 0; k2 < 6; k2++) {
                let dh = goo(p + n * 0.006 + l * ts).x;
                shade = min(shade, 8.0 * dh / ts);
                ts += clamp(dh, 0.03, 0.2);
                if (shade < 0.02 || ts > SHADE_REACH) { break; }
            }
            shade = clamp(shade, 0.0, 1.0);
        }
        back += rad * pow(max(dot(-n, l) * 0.6 + 0.4, 0.0), 2.0) * 0.3183;
        let nl = max(dot(n, l), 0.0);
        let wrap = max(dot(n, l) * 0.6 + 0.4, 0.0);
        // Full shadow on the face, easing out toward the terminator.
        let shaded = mix(1.0, shade, smoothstep(0.0, 0.25, dot(n, l)));
        let h = normalize(l + v);
        let a2 = max(rough * rough, 2e-4);
        let nh = max(dot(n, h), 0.0);
        let dd = nh * nh * (a2 - 1.0) + 1.0;
        // GGX with Smith visibility (Kelemen-style), Schlick Fresnel.
        let vis = 0.25 / max(nl * nv + 0.05, 0.05);
        lit += rad * wrap * 0.3183 * shaded;
        spec += rad * shade * nl * a2 / (PI * dd * dd) * vis * fresnel(dot(h, v), 0.04);
    }
    lit *= ao;
    if (bead_hit) {
        // Beads: matte in their own colour, or copper or gold.
        let id = u32(-field.y - 10.0);
        let pick = hash(id * 31u + 5u);
        if (pick < G.extra.w) {
            let metal = select(vec3f(0.95, 0.62, 0.42), vec3f(1.0, 0.78, 0.36), pick < G.extra.w * 0.5);
            color = (env * ao * 0.9 + spec * 4.0) * (metal + (1.0 - metal) * pow(1.0 - nv, 5.0));
        } else {
            color = G.bead.rgb * (lit * 0.6 + env_diffuse(n) * 0.4 * ao + 0.03) + env * ao * fresnel(nv, 0.04) * 0.4 + spec;
        }
    } else if (finish == 5u) {
        // Gloss paint: saturated colour under a hard clear coat.
        color = base * (lit * 0.28 + env_diffuse(n) * 0.15 * ao + 0.008) + env * ao * fresnel(nv, 0.04) * 0.75 + spec;
    } else if (finish == 1u) {
        // Chrome: the colour only tints what it mirrors.
        // Metal mirrors a darker room than the backdrop, so the tint reads.
        let f0 = mix(vec3f(0.92), base, 0.95);
        let room = env_specular(r, rough) * 0.22 + studio(r, rough) + backdrop_color(r) * 0.08;
        color = (room * ao + spec * 4.0) * (f0 + (1.0 - f0) * pow(1.0 - nv, 5.0)) + lit * f0 * 0.12;
    } else if (finish == 2u) {
        // Iridescent film: hue turns with the viewing angle.
        let film = 0.5 + 0.5 * cos(6.2831853 * (nv * 1.6 + field.y + vec3f(0.0, 0.33, 0.67)));
        let tint = mix(base, film, 0.65);
        color = env * ao * mix(tint, vec3f(1.0), fresnel(nv, 0.25)) * 0.9 + lit * tint * 0.4 + spec;
    } else if (finish == 3u) {
        // Glass: the scene behind, bent and tinted; the surface mirrors on top.
        let o = refract(-v, n, 1.0 / max(G.look.w, 1.01));
        let through = behind(p, select(o, -v, dot(o, o) < 1e-6)) * mix(vec3f(1.0), base, 0.55);
        let f = fresnel(nv, 0.04);
        color = through * (1.0 - f) + env * f + spec;
    } else if (finish == 4u) {
        // Glow: lit from within, brightest face-on.
        color = base * G.look.z * (0.45 + 0.55 * nv) + env * fresnel(nv, 0.04) * 0.6;
    } else {
        // Milk: soft, light-filled, under a wet clear coat.
        // Light soaks in and wraps round (soft, never chalky); a wet coat on top.
        let sss = env_diffuse(n) * 0.35 + vec3f(0.025);
        let rim = pow(1.0 - nv, 3.0) * 0.25;
        color = base * (lit * 0.28 + sss * 0.7 * ao + rim) + env * ao * fresnel(nv, 0.04) * 0.6 + spec * 0.8;
    }
    color += base * G.look.z * select(0.0, 0.35, finish != 4u);
    // Light through the goo where it is thin (strands, sheet edges, drips):
    // milk and paint glow from inside instead of reading as plastic.
    if (!bead_hit && (finish == 0u || finish == 5u)) {
        let inside = goo(p - n * 0.05).x;
        let thin = smoothstep(-0.05, 0.0, inside);
        color += base * thin * (back * 0.1 + env_diffuse(-n) * 0.1) * select(0.6, 1.0, finish == 0u);
    }

    var out: GooOut;
    out.color = vec4f(color, 1.0);
    out.depth = to_screen(p).z;
    return out;
}

// ── Backdrop and centre object (full resolution, before the goo) ────────
// The sweep fills what the stage left empty; the centre object is traced
// exactly over it, edges blended by coverage, and writes depth, so the goo
// (traced next) wraps round it and the cutout keeps it.

struct StageOut {
    @location(0) color: vec4f,
    @builtin(frag_depth) depth: f32,
}

fn view_ray(pos: vec2f) -> vec3f {
    let uv = pos / G.screen.xy;
    let far_h = frame.inv_view_proj * vec4f((uv - 0.5) * vec2f(2.0, -2.0), 1.0, 1.0);
    return normalize(far_h.xyz / far_h.w - frame.cam_pos.xyz);
}

@fragment
fn fs_backdrop(in: FullOut) -> StageOut {
    var out: StageOut;
    out.color = vec4f(backdrop_color(view_ray(in.pos.xy)), 1.0);
    out.depth = 0.999999;
    return out;
}

const HERO_MIRROR_BALL: u32 = 1u;
const HERO_BLOB: u32 = 2u;
const HERO_CRYSTAL: u32 = 3u;
const HERO_KNOT: u32 = 4u;
const HERO_GYROID: u32 = 5u;
const HERO_ATOM: u32 = 6u;
const HERO_CYCLE: u32 = 7u;
const HERO_STAR: u32 = 8u;

// Into the object's own frame (unit radius): spun about Y, tipped a little.
fn hero_local(w: vec3f) -> vec3f {
    let p = (w - G.hero_pos.xyz) / G.hero.y;
    let a = G.hero.z;
    let q = vec3f(cos(a) * p.x - sin(a) * p.z, p.y, sin(a) * p.x + cos(a) * p.z);
    let t = select(0.32, 0.12, u32(G.hero.x) == HERO_MIRROR_BALL);
    return vec3f(q.x, cos(t) * q.y - sin(t) * q.z, sin(t) * q.y + cos(t) * q.z);
}
// A direction from the object's frame back to the world.
fn hero_world_dir(d: vec3f) -> vec3f {
    let t = select(0.32, 0.12, u32(G.hero.x) == HERO_MIRROR_BALL);
    let q = vec3f(d.x, cos(t) * d.y + sin(t) * d.z, -sin(t) * d.y + cos(t) * d.z);
    let a = G.hero.z;
    return vec3f(cos(a) * q.x + sin(a) * q.z, q.y, -sin(a) * q.x + cos(a) * q.z);
}

fn hsmin(a: f32, b: f32, k: f32) -> f32 {
    let h = max(k - abs(a - b), 0.0) / k;
    return min(a, b) - h * h * 0.25 * k;
}

// Faceted gem: a dodecahedron cut by an icosahedron; the beat trades one for the other.
const PHI: f32 = 1.618034;
fn hero_crystal(p: vec3f) -> f32 {
    let q = abs(p);
    let n1 = normalize(vec3f(0.0, PHI, 1.0));
    let n2 = normalize(vec3f(1.0, 0.0, PHI));
    let n3 = normalize(vec3f(PHI, 1.0, 0.0));
    let dodeca = max(max(dot(q, n1), dot(q, n2)), dot(q, n3));
    let m1 = normalize(vec3f(1.0, 1.0, 1.0));
    let m2 = normalize(vec3f(0.0, 1.0 / PHI, PHI));
    let m3 = normalize(vec3f(1.0 / PHI, PHI, 0.0));
    let m4 = normalize(vec3f(PHI, 0.0, 1.0 / PHI));
    let icosa = max(max(dot(q, m1), dot(q, m2)), max(dot(q, m3), dot(q, m4)));
    let cut = 0.93 + 0.06 * sin(G.hero_more.x * 0.35) - 0.05 * G.hero.w;
    return max(dodeca - 0.86, icosa - 0.86 * cut);
}

// A (p, q) torus knot: for each pass the curve makes round the axis, the
// nearest point of its tube in this point's half plane.
fn hero_knot(p: vec3f, kp: f32, kq: f32) -> f32 {
    let r = length(p.xz);
    let a = atan2(p.z, p.x);
    let big = 0.56;
    let tube = 0.27 + 0.03 * sin(G.hero_more.x * 0.6);
    let thick = 0.13 + 0.035 * G.hero.w;
    var d = 1e5;
    for (var k = 0.0; k < kp; k += 1.0) {
        let phi = (a + 6.2831853 * k) / kp * kq + G.hero_more.x * 0.25;
        let c = vec2f(big + tube * cos(phi), tube * sin(phi));
        d = min(d, length(vec2f(r, p.y) - c) - thick);
    }
    return d;
}

// A gyroid lattice carved into a sphere: coral, breathing on the beat.
fn hero_gyroid(p: vec3f) -> f32 {
    let sc = 6.5;
    let q = p * sc + vec3f(0.0, G.hero_more.x * 0.5, 0.0);
    let g = dot(sin(q), cos(q.yzx)) / sc;
    let wall = abs(g) - (0.035 + 0.025 * G.hero.w);
    return max(length(p) - 1.0, wall * 0.62);
}

// Liquid blob: five lobes that roll round one another and push out on the beat.
fn hero_blob(p: vec3f) -> f32 {
    let t = G.hero_more.x;
    var d = length(p) - 0.62;
    for (var k = 0; k < 5; k++) {
        let f = f32(k);
        let c = vec3f(sin(t * (0.53 + 0.11 * f) + f * 1.7), cos(t * (0.41 + 0.07 * f) + f * 2.3), sin(t * (0.37 + 0.13 * f) + f * 0.9))
            * (0.34 + 0.12 * G.hero.w);
        d = hsmin(d, length(p - c) - (0.34 + 0.06 * sin(t * 0.8 + f)), 0.38);
    }
    return d + 0.02 * sin(p.x * 9.0 + t) * sin(p.y * 8.0 - t * 0.7) * sin(p.z * 7.0 + t * 0.5);
}

// A star: an icosahedron's twelve points drawn out into spikes.
fn hero_star(p: vec3f) -> f32 {
    let q = abs(p);
    let core = length(p) - 0.42;
    var dirs = array<vec3f, 3>(normalize(vec3f(0.0, 1.0, PHI)), normalize(vec3f(1.0, PHI, 0.0)), normalize(vec3f(PHI, 0.0, 1.0)));
    var d = core;
    let reach = 0.95 + 0.06 * G.hero.w;
    for (var k = 0; k < 3; k++) {
        let a = dirs[k];
        let h = clamp(dot(q, a), 0.0, reach);
        let spike = length(q - a * h) - mix(0.2, 0.015, h / reach);
        d = hsmin(d, spike, 0.08);
    }
    return d;
}

// Atom: a nucleus of packed spheres, electrons running on three tilted rings.
// (distance, material: 1 proton, 2 neutron, 3 electron)
fn electron(k: u32) -> vec3f {
    let tilt = f32(k) * 1.0472;
    let a = G.hero_more.x * (1.6 + 0.4 * f32(k)) + f32(k) * 2.1;
    let ring = vec3f(cos(a), 0.0, sin(a)) * 0.82;
    // Each ring tipped about its own axis, round Y.
    let c = cos(tilt);
    let s = sin(tilt);
    let r1 = vec3f(ring.x, ring.z * 0.6, ring.z * 0.8);
    return vec3f(c * r1.x - s * r1.z, r1.y, s * r1.x + c * r1.z);
}
fn hero_atom(p: vec3f) -> vec2f {
    var d = 1e5;
    var mat = 1.0;
    let swell = 1.0 + 0.12 * G.hero.w;
    for (var k = 0u; k < 13u; k++) {
        let f = f32(k);
        let z = 1.0 - (f + 0.5) / 6.5;
        let r = sqrt(max(1.0 - z * z, 0.0));
        let c = select(vec3f(cos(f * 2.39996) * r, z, sin(f * 2.39996) * r) * 0.27, vec3f(0.0), k == 12u) * swell;
        let di = length(p - c) - 0.19;
        if (di < d) { mat = select(1.0, 2.0, hash(k * 17u + 3u) < 0.5); }
        d = hsmin(d, di, 0.03);
    }
    for (var k = 0u; k < 3u; k++) {
        let de = length(p - electron(k)) - 0.065;
        if (de < d) { d = de; mat = 3.0; }
    }
    return vec2f(d, mat);
}

// How near a point is to the electrons' three orbits (for their glow).
fn atom_orbits(p: vec3f) -> f32 {
    var d = 1e5;
    for (var k = 0u; k < 3u; k++) {
        let tilt = f32(k) * 1.0472;
        let c = cos(tilt);
        let s = sin(tilt);
        // Back into the ring's own plane: undo the turn about Y, then the tip.
        let q = vec3f(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
        let ring = vec3f(q.x, 0.6 * q.y + 0.8 * q.z, -0.8 * q.y + 0.6 * q.z);
        d = min(d, length(vec2f(length(ring.xz) - 0.82, ring.y)));
    }
    return d;
}

// The shape cycle: crystal, knot, gyroid and star in turn, melting one into the next.
fn hero_shape(p: vec3f, which: u32) -> f32 {
    switch which {
        case 0u: { return hero_crystal(p); }
        case 1u: { return hero_knot(p, 2.0, 3.0); }
        case 2u: { return hero_gyroid(p); }
        default: { return hero_star(p); }
    }
    // Unreachable (the switch returns on every path), for D3D12's FXC,
    // which wants a return after it (X3507).
    return 1e5;
}

// The object in its own frame: (distance, material: 0 its finish, 1..3 atom parts).
fn hero_map(p: vec3f) -> vec2f {
    // One return at the end: D3D12's FXC rejects a function whose only returns sit inside a switch.
    let kind = u32(G.hero.x);
    var r = vec2f(0.0);
    switch kind {
        case 1u: { r = vec2f(length(p) - 1.0, 0.0); }
        case 2u: { r = vec2f(hero_blob(p), 0.0); }
        case 3u: { r = vec2f(hero_crystal(p), 0.0); }
        case 4u: { r = vec2f(hero_knot(p, 3.0, 5.0) , 0.0); }
        case 5u: { r = vec2f(hero_gyroid(p), 0.0); }
        case 6u: { r = hero_atom(p); }
        case 8u: { r = vec2f(hero_star(p), 0.0); }
        case 9u: { r = vec2f(length(p) - 1.0, 0.0); }
        default: {
            let span = G.hero_more.x / 7.0;
            let at = u32(floor(span));
            let blend = smoothstep(0.72, 1.0, fract(span));
            let a = hero_shape(p, at % 4u);
            r = vec2f(a, 0.0);
            if (blend > 0.0) { r = vec2f(mix(a, hero_shape(p, (at + 1u) % 4u), blend), 0.0); }
        }
    }
    return r;
}

// How far the object reaches (unit radius = G.hero.y), the beat included.
fn hero_reach() -> f32 {
    let kind = u32(G.hero.x);
    return select(1.12, 1.22, kind == HERO_BLOB || kind == HERO_STAR);
}

fn hero_normal(p: vec3f) -> vec3f {
    let e = vec2f(1.0, -1.0) * 0.002;
    return normalize(e.xyy * hero_map(p + e.xyy).x + e.yyx * hero_map(p + e.yyx).x + e.yxy * hero_map(p + e.yxy).x + e.xxx * hero_map(p + e.xxx).x);
}

// The tile a mirror ball's last lookup landed on.
var<private> tile_id: u32;
// A mirror ball's tiles: the tile's own normal, and how near the grout (0..1).
fn mirror_tile(n: vec3f) -> vec4f {
    let rows = 22.0;
    let lat = asin(clamp(n.y, -1.0, 1.0));
    let fr = (lat / PI + 0.5) * rows;
    let row = clamp(floor(fr), 0.0, rows - 1.0);
    let latc = ((row + 0.5) / rows - 0.5) * PI;
    let cols = max(4.0, floor(2.0 * rows * cos(latc) + 0.5));
    let fc = (atan2(n.z, n.x) / 6.2831853 + 0.5) * cols;
    let col = floor(fc);
    let lonc = ((col + 0.5) / cols - 0.5) * 6.2831853;
    let id = u32(row) * 97u + u32(col);
    tile_id = id;
    // Each tile sits a hair off true, so they catch the light one by one.
    let jit = (vec3f(hash(id), hash(id + 7u), hash(id + 13u)) - 0.5) * 0.045;
    let tn = normalize(vec3f(cos(latc) * cos(lonc), sin(latc), cos(latc) * sin(lonc)) + jit);
    let e = min(min(fract(fr), 1.0 - fract(fr)), min(fract(fc), 1.0 - fract(fc)) * cols / max(rows * 2.0 * cos(lat), 1.0));
    return vec4f(tn, smoothstep(0.09, 0.02, e));
}

// The goo as a mirror sees it: the nearest blob along a ray, shaded simply (rgb, hit).
fn goo_seen(o: vec3f, d: vec3f) -> vec4f {
    var best = 1e5;
    var idx = 0u;
    let count = u32(G.shape.x);
    for (var i = 0u; i < count; i++) {
        let b = blobs[i].pos;
        let rr = select(b.w * 1.15, bead_radius(i, b.w), is_bead(i));
        let oc = o - b.xyz;
        let bb = dot(oc, d);
        let cc = dot(oc, oc) - rr * rr;
        let disc = bb * bb - cc;
        if (disc <= 0.0) { continue; }
        let t = -bb - sqrt(disc);
        if (t > 0.002 && t < best) { best = t; idx = i; }
    }
    if (best >= 1e5) { return vec4f(0.0); }
    let b = blobs[idx];
    let n = normalize(o + d * best - b.pos.xyz);
    var c = mix(G.col_a.rgb, G.col_b.rgb, smoothstep(0.15, 0.85, 0.5 + 0.5 * sin(b.vel.w * 6.2831853)));
    if (is_bead(idx)) { c = G.bead.rgb; }
    let finish = u32(G.look.x);
    let r = reflect(d, n);
    var shade = c * (env_diffuse(n) * 0.7 + 0.04) + env_specular(r, 0.1) * 0.25 + studio(r, 0.1) * 0.12;
    if (finish == 1u) { shade = (env_specular(r, 0.05) * 0.3 + studio(r, 0.05)) * c; }
    if (finish == 4u) { shade = c * G.look.z * 0.8; }
    return vec4f(shade, 1.0);
}

// What a mirror on the object sees: the room, the sweep and the goo.
fn hero_mirror(p: vec3f, r: vec3f, rough: f32) -> vec3f {
    var room = env_specular(r, rough) * 0.5 + studio(r, rough) + backdrop_color(r) * 0.45;
    let seen = goo_seen(p, r);
    return mix(room, seen.rgb, seen.a);
}

fn hero_shade(p: vec3f, q: vec3f, rd: vec3f, mat: f32) -> vec3f {
    let kind = u32(G.hero.x);
    var finish = u32(G.hero_pos.w);
    if (finish == 0u) {
        // As designed: each object in the finish it was drawn for.
        var designed = array<u32, 10>(1u, 1u, 1u, 1u, 2u, 4u, 4u, 2u, 1u, 4u);
        finish = designed[min(kind, 9u)];
    }
    var nl = hero_normal(q);
    var grout = 0.0;
    if (kind == HERO_MIRROR_BALL) {
        let t = mirror_tile(nl);
        nl = t.xyz;
        grout = t.w;
    }
    let n = normalize(hero_world_dir(nl));
    let v = -rd;
    let nv = max(dot(n, v), 1e-3);
    let r = reflect(rd, n);
    let glow = G.hero_col.w * (1.0 + 1.5 * G.hero.w * G.hero_more.y);
    var rough = 0.03;
    if (finish == 2u) { rough = 0.12; }
    if (finish == 3u || finish == 4u) { rough = 0.08; }

    var lit = vec3f(0.0);
    var soft = vec3f(0.0); // wrapped: a soft terminator for pearl
    var spec = vec3f(0.0);
    for (var i = 0u; i < light_count(); i++) {
        let l = normalize(lights[i].pos.xyz - p);
        let rad = spot_radiance(i, p, n, 1);
        let nl2 = max(dot(n, l), 0.0);
        soft += rad * pow(max(dot(n, l) * 0.5 + 0.5, 0.0), 2.0) * 0.3183;
        let h = normalize(l + v);
        let a2 = max(rough * rough, 2e-4);
        let nh = max(dot(n, h), 0.0);
        let dd = nh * nh * (a2 - 1.0) + 1.0;
        lit += rad * nl2 * 0.3183;
        spec += rad * nl2 * a2 / (PI * dd * dd) * (0.25 / max(nl2 * nv + 0.05, 0.05));
    }

    // Atom parts carry their own looks.
    if (mat > 2.5) {
        return G.hero_col.rgb * (3.0 + 6.0 * G.hero.w) * (0.5 + 0.5 * nv) + spec * 0.2;
    }
    var color: vec3f;
    let tint = G.hero_col.rgb;
    switch finish {
        case 1u: {
            // Mirror: chrome, or a mirror ball's tiles.
            let f0 = 0.93 * tint;
            color = (hero_mirror(p, r, rough) + spec * 3.0) * (f0 + (1.0 - f0) * pow(1.0 - nv, 5.0));
            if (kind == HERO_MIRROR_BALL) {
                // Tiles catch passing beams: a few flash at a time, many on the kick.
                let beat = floor(G.hero_more.x * 2.5);
                let roll = hash(tile_id * 7919u + u32(beat) * 131u);
                let fade = 1.0 - fract(G.hero_more.x * 2.5);
                let flash = smoothstep(0.9 - 0.2 * G.hero.w, 1.0, roll) * fade * fade;
                color += tint * flash * (6.0 + 18.0 * G.hero.w);
                color += tint * 0.06;
            }
            color *= mix(1.0, 0.06, grout);
        }
        case 2u: {
            let f0 = vec3f(1.0, 0.74, 0.34) * mix(vec3f(1.0), tint, 0.3);
            color = (hero_mirror(p, r, rough) + spec * 3.0) * (f0 + (1.0 - f0) * pow(1.0 - nv, 5.0));
        }
        case 3u: {
            // Black lacquer: a deep coat with hard highlights.
            color = tint * 0.03 * (lit + env_diffuse(n) * 0.5) + hero_mirror(p, r, rough) * fresnel(nv, 0.05) + spec;
        }
        case 4u: {
            // Pearl: soft white with a wet coat.
            let base = tint * vec3f(0.94, 0.92, 0.9);
            let sheen = 0.5 + 0.5 * cos(6.2831853 * (nv * 1.2 + vec3f(0.0, 0.33, 0.67)));
            color = base * (soft * 0.42 + env_diffuse(n) * 0.6 + pow(1.0 - nv, 3.0) * 0.18) * mix(vec3f(1.0), sheen, 0.12)
                + hero_mirror(p, r, rough) * fresnel(nv, 0.04) * 0.7 + spec;
        }
        case 5u: {
            // Glass: the room bent through it, a mirror on its face.
            let o = refract(rd, n, 1.0 / 1.52);
            let f = fresnel(nv, 0.05);
            let through = (env_specular(o, 0.02) * 0.7 + backdrop_color(o) + studio(o, 0.05) * 0.5) * mix(vec3f(1.0), tint, 0.6);
            color = through * (1.0 - f) + hero_mirror(p, r, 0.02) * f + spec * 2.0;
        }
        case 6u: {
            let film = 0.5 + 0.5 * cos(6.2831853 * (nv * 1.7 + q.y * 0.4 + vec3f(0.0, 0.33, 0.67)));
            color = hero_mirror(p, r, rough) * mix(film, vec3f(1.0), fresnel(nv, 0.3)) * 0.9 + lit * film * 0.2 + spec;
        }
        default: {
            // The goo's own colours, marbled, under a clear coat.
            let w = q * 1.4 + vec3f(0.0, G.hero_more.x * 0.1, 0.0);
            let m = 0.5 + 0.5 * sin((fbm(w + fbm(w) * 2.0) - 0.5) * 9.0);
            let base = mix(G.col_a.rgb, G.col_b.rgb, smoothstep(0.2, 0.8, m));
            color = base * (lit * 0.45 + env_diffuse(n) * 0.5 + 0.01) + hero_mirror(p, r, rough) * fresnel(nv, 0.04) * 0.8 + spec;
        }
    }
    if (mat > 1.5) { color *= vec3f(0.55, 0.6, 0.7); }
    return color + tint * glow * (0.35 + 0.65 * pow(1.0 - nv, 2.0));
}

@fragment
fn fs_hero(in: FullOut) -> StageOut {
    let rd = view_ray(in.pos.xy);
    let ro = frame.cam_pos.xyz;
    // The bound: a sphere round the object (and its beat).
    let reach = G.hero.y * hero_reach() * (1.0 + 0.15 * G.hero.w);
    let oc = ro - G.hero_pos.xyz;
    let bb = dot(oc, rd);
    let disc = bb * bb - (dot(oc, oc) - reach * reach);
    if (disc <= 0.0) { discard; }
    let sq = sqrt(disc);
    var t = max(-bb - sq, 0.0);
    let t1 = -bb + sq;
    // Coverage: how close the ray passes in pixels, for smooth edges.
    let px = 1.0 / G.screen.w;
    var best = 1e5;
    var best_t = t;
    var hit = false;
    let fine = select(0.8, 0.55, u32(G.hero.x) >= HERO_KNOT);
    for (var s = 0; s < 110; s++) {
        let p = ro + rd * t;
        let d = hero_map(hero_local(p)).x * G.hero.y;
        let ratio = d / (px * t);
        if (ratio < best) { best = ratio; best_t = t; }
        if (d < px * t * 0.5) { hit = true; break; }
        t += max(d * fine, px * t * 0.3);
        if (t > t1) { break; }
    }
    let cover = select(clamp(1.0 - best, 0.0, 1.0), 1.0, hit);
    if (cover <= 0.01) { discard; }
    let tt = select(best_t, t, hit);
    let p = ro + rd * tt;
    let q = hero_local(p);
    let mat = hero_map(q).y;
    let color = hero_shade(p, q, rd, mat);
    var out: StageOut;
    out.color = vec4f(color, cover);
    // Edges hold the depth too: the goo wraps round them and the cutout keeps them.
    out.depth = to_screen(p).z;
    return out;
}

// An atom's orbits: fine rings of light, gathered along the ray up to the
// nucleus or an electron, and added over the frame (they write no depth).
@fragment
fn fs_hero_glow(in: FullOut) -> StageOut {
    if (u32(G.hero.x) != HERO_ATOM) { discard; }
    let rd = view_ray(in.pos.xy);
    let ro = frame.cam_pos.xyz;
    let reach = G.hero.y * hero_reach() * 1.15;
    let oc = ro - G.hero_pos.xyz;
    let bb = dot(oc, rd);
    let disc = bb * bb - (dot(oc, oc) - reach * reach);
    if (disc <= 0.0) { discard; }
    let sq = sqrt(disc);
    var t = max(-bb - sq, 0.0);
    let t1 = -bb + sq;
    let dt = (t1 - t) / 64.0;
    var glow = 0.0;
    var first = -1.0;
    for (var s = 0; s < 64; s++) {
        let q = hero_local(ro + rd * t);
        if (hero_map(q).x < 0.0) { break; }
        let g = exp(-atom_orbits(q) * 70.0);
        if (first < 0.0 && g > 0.05) { first = t; }
        glow += g * dt / G.hero.y * 5.0;
        t += dt;
    }
    if (glow < 0.002) { discard; }
    var out: StageOut;
    out.color = vec4f(G.hero_col.rgb * glow * (1.2 + 3.0 * G.hero.w), 0.0);
    out.depth = to_screen(ro + rd * max(first, 0.0)).z;
    return out;
}

// ── Binning
@group(0) @binding(2) var<storage, read_write> tile_lists: array<u32>;

// Whether bound `bd` (clip position `clip`) can touch the tile centred at `mid`.
fn touches(bd: vec4f, clip: vec4f, mid: vec2f) -> bool {
    if (clip.w <= bd.w) {
        // At or behind the camera plane: it may cover anything.
        return clip.w > -bd.w;
    }
    let px = vec2f(clip.x / clip.w * 0.5 + 0.5, 0.5 - clip.y / clip.w * 0.5) * G.screen.xy;
    let r = bd.w * G.screen.w / (clip.w - bd.w) + 2.0;
    let d = max(abs(px - mid) - vec2f(TILE * 0.5), vec2f(0.0));
    return dot(d, d) < r * r;
}

// One thread per 32 px screen tile: the segments whose projected bounds
// touch it, in depth bands, nearest first (a count, then a placement).
@compute @workgroup_size(64)
fn bin(@builtin(global_invocation_id) gid: vec3u) {
    let across = u32(G.screen.z);
    let down = u32(ceil(G.screen.y / TILE));
    let tile = gid.x;
    if (tile >= across * down) { return; }
    let lo = vec2f(f32(tile % across), f32(tile / across)) * TILE;
    let mid = lo + vec2f(TILE * 0.5);
    let base = tile * tile_slots();
    let room = tile_slots() - 1u;
    let count = u32(G.shape.x);
    var at: array<u32, 32>;
    var n = 0u;
    for (var i = 0u; i < count; i++) {
        for (var j = 0u; j < CAPS + 1u; j++) {
            let bd = seg_bounds[i * 8u + j];
            if (bd.w < 0.0) { continue; }
            let clip = G.view_proj * vec4f(bd.xyz, 1.0);
            if (touches(bd, clip, mid)) {
                at[depth_band(clip.w - bd.w)] += 1u;
                n += 1u;
            }
        }
    }
    // Each band's first slot.
    var sum = 0u;
    for (var k = 0u; k < BANDS; k++) {
        let c = at[k];
        at[k] = sum;
        sum += c;
    }
    for (var i = 0u; i < count; i++) {
        for (var j = 0u; j < CAPS + 1u; j++) {
            let bd = seg_bounds[i * 8u + j];
            if (bd.w < 0.0) { continue; }
            let clip = G.view_proj * vec4f(bd.xyz, 1.0);
            if (touches(bd, clip, mid)) {
                let k = depth_band(clip.w - bd.w);
                // Past the room (only when goo.rs capped the lists' memory) the farthest bands go.
                if (at[k] < room) { tile_lists[base + 1u + at[k]] = i * 8u + j; }
                at[k] += 1u;
            }
        }
    }
    // Every entry that touches, even past the room (the draw reads at most the room).
    tile_lists[base] = n;
}
