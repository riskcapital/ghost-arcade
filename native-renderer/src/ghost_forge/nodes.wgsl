// Volumetric Nodes: a lit field of glass, chrome, lacquer and lantern nodes
// joined by glowing filaments. Four kernels a frame:
//   place   one thread a node: where it is, its size, colour and spin;
//   connect one thread a node: its nearest neighbours in reach;
//   shape   one workgroup a node (sorted by material): its surface mesh;
//   tubes   one thread a link slot: the filament, with its travelling pulse.
// Every clock is a whole harmonic of `period` (the export's loop, or ten
// minutes live), so the field closes exactly and never jumps.

struct Controls {
    a: vec4f,   // count, links per node, reach, time (s, folded into the period)
    b: vec4f,   // period, layout, geometry, roundness
    c: vec4f,   // node size, tumble, spread, depth
    d: vec4f,   // motion, swirl, pull, chaos
    e: vec4f,   // flow scale, damping, bass (eased), hit (eased)
    f: vec4f,   // colour cycle, saturation, brightness, lacquer albedo scale (opacity and diffuse)
    g: vec4f,   // filament radius, mode (1 line, 2 tube), colour mode, fade with length
    h: vec4f,   // filament tint (display), pulse strength
    i: vec4f,   // pulse speed (per s), sparkle on hits, bass pulse, treble sparkle
    off: vec4u, // first sorted slot of each material: lacquer, glass, chrome, lantern
    eye: vec4f, // the camera this frame
    key: vec4f, // the key light's position
    pal0: vec4f,
    pal1: vec4f,
    pal2: vec4f,
    pal3: vec4f,
}

struct Vertex { position: vec3f, uv: u32, normal: vec3f, color: u32 }

@group(0) @binding(0) var<uniform> u: Controls;
// xyz home (spread and depth applied), w size factor.
@group(0) @binding(1) var<storage, read> homes: array<vec4f>;
// Three seeds in 0..1 and the material (0 lacquer, 1 glass, 2 chrome, 3 lantern).
@group(0) @binding(2) var<storage, read> seeds: array<vec4f>;
// Node indices sorted by material.
@group(0) @binding(3) var<storage, read> order: array<u32>;
@group(0) @binding(4) var<storage, read_write> nodes: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> tints: array<vec4f>;
@group(0) @binding(6) var<storage, read_write> spins: array<vec4f>;
@group(0) @binding(7) var<storage, read_write> links: array<u32>;
@group(0) @binding(8) var<storage, read_write> lacquer: array<Vertex>;
@group(0) @binding(9) var<storage, read_write> glass: array<Vertex>;
@group(0) @binding(10) var<storage, read_write> chrome: array<Vertex>;
@group(0) @binding(11) var<storage, read_write> lantern: array<Vertex>;
@group(0) @binding(12) var<storage, read_write> filaments: array<Vertex>;

const TAU = 6.283185307;
const PI = 3.141592654;
const MAX_LINKS = 8u;
const NONE = 0xffffffffu;
// A node's surface: 17 columns (the seam doubled) by 13 rows.
const COLS = 17u;
const ROWS = 13u;
const NODE_VERTS = 221u;
// A filament: 12 rings of 6.
const RINGS = 12u;
const SIDES = 6u;
const LINK_VERTS = 72u;

fn period() -> f32 { return select(600.0, u.b.x, u.b.x > 0.0); }

// An angular frequency (rad/s) snapped to a whole, non-zero harmonic.
fn hw(w: f32) -> f32 {
    if (w == 0.0) { return 0.0; }
    let base = TAU / period();
    let n = max(1.0, round(abs(w) / base));
    return select(-n, n, w >= 0.0) * base;
}

// A rate (cycles/s) snapped to whole cycles.
fn hr(r: f32) -> f32 {
    if (r == 0.0) { return 0.0; }
    let n = max(1.0, round(abs(r) * period()));
    return select(-n, n, r >= 0.0) / period();
}

fn hash(n: f32) -> f32 { return fract(sin(n * 12.9898) * 43758.5453); }

fn qmul(a: vec4f, b: vec4f) -> vec4f {
    return vec4f(a.w * b.xyz + b.w * a.xyz + cross(a.xyz, b.xyz), a.w * b.w - dot(a.xyz, b.xyz));
}

fn qrot(q: vec4f, v: vec3f) -> vec3f {
    let t = 2.0 * cross(q.xyz, v);
    return v + q.w * t + cross(q.xyz, t);
}


fn palette(i: u32) -> vec3f {
    switch (i % 4u) {
        case 0u: { return u.pal0.rgb; }
        case 1u: { return u.pal1.rgb; }
        case 2u: { return u.pal2.rgb; }
        default: { return u.pal3.rgb; }
    }
}

// The four colours as a closed loop.
fn gradient(x: f32) -> vec3f {
    let y = fract(x) * 4.0;
    let k = u32(floor(y));
    return mix(palette(k), palette(k + 1u), smoothstep(0.0, 1.0, fract(y)));
}

@compute @workgroup_size(64)
fn place(@builtin(global_invocation_id) id: vec3u) {
    let i = id.x;
    let count = u32(u.a.x);
    if (i >= count) { return; }
    let t = u.a.w;
    let s = seeds[i];
    let home = homes[i];
    let spread = u.c.z;
    let motion = u.d.x;
    let arrange = u32(u.b.y);
    let calm = 1.0 / (1.0 + 0.3 * u.e.y);
    var p = home.xyz * clamp(1.06 - 0.18 * u.d.z, 0.55, 1.35);
    var size = 1.0;
    // Column: the nodes rise and come round again, swelling in and out at the ends.
    if (arrange == 2u) {
        let h = max(0.9 * spread, 0.3);
        let rise = hr(0.035 * motion * (0.6 + 0.8 * s.y));
        let k = fract((p.y + h) / (2.0 * h) + rise * t);
        p.y = -h + 2.0 * h * k;
        size = smoothstep(0.0, 0.1, k) * smoothstep(1.0, 0.9, k);
    }
    // Swirl: the field turns about its axis, the inner nodes faster.
    let rxz = length(p.xz);
    var w = u.d.y * motion * 0.42 / (0.35 + rxz / max(spread, 0.25));
    if (arrange == 1u) { w = (0.25 + 0.6 * u.d.y) * motion * 0.5 / (0.3 + rxz / max(spread, 0.25)); }
    let turn = hw(w) * t;
    let cs = cos(turn);
    let sn = sin(turn);
    p = vec3f(p.x * cs - p.z * sn, p.y, p.x * sn + p.z * cs);
    // Chaos: each node wanders on three slow harmonics; flow scale couples
    // neighbours into travelling waves.
    var amp = u.d.w * 0.12 * spread * calm;
    if (arrange == 4u) { amp *= 0.4; }
    let f = motion * calm * (0.3 + 0.45 * s.x);
    let wave = u.e.x * (home.x * 0.9 + home.y * 1.3 - home.z * 0.7);
    let o = TAU * s;
    let a1 = hw(f) * t + o.x + wave;
    let a2 = hw(f * 1.37) * t + o.y - wave;
    let a3 = hw(f * 0.83) * t + o.z + 0.5 * wave;
    p += amp * vec3f(
        sin(a1) + 0.45 * sin(2.0 * a2 + o.z),
        0.8 * sin(a2) + 0.35 * sin(2.0 * a3 + o.x),
        sin(a3) + 0.45 * sin(2.0 * a1 + o.y));
    // Bass: the field breathes out.
    let bass = u.e.z * u.i.z;
    p += normalize(p + vec3f(1e-4)) * bass * 0.16 * spread;
    let radius = u.c.x * home.w * size * (1.0 + 0.22 * bass);
    nodes[i] = vec4f(p, radius);
    // Tumble about a seeded axis, from a seeded pose.
    let axis = normalize(vec3f(sin(o.x * 2.0 + 0.7), cos(o.y * 1.3 + 1.9), sin(o.z * 3.1 - 0.4)) + vec3f(1e-5));
    let angle = hw(u.c.y * (0.35 + 1.3 * s.z)) * t + o.x * 3.0;
    let q = qmul(vec4f(axis * sin(angle * 0.5), cos(angle * 0.5)), normalize(vec4f(s.yzx - 0.5, 0.6)));
    spins[i] = q;
    // Colour: its palette entry, turning round the hue circle, then saturation and brightness.
    // As the old instrument: its own entry, two thirds of the way to a point
    // on the palette's loop that runs on with Color Cycle.
    let along = f32(i % 16u) * 0.173 + s.x * 0.31 + hr(u.f.x) * t;
    var c = mix(palette(i), gradient(along), 0.68);
    let luma = dot(c, vec3f(0.2126, 0.7152, 0.0722));
    c = max(mix(vec3f(luma), c, u.f.y), vec3f(0.0)) * u.f.z;
    // A hit lights a few lanterns and nodes brighter (treble sparkle).
    let lucky = step(0.72, hash(f32(i) * 3.17 + floor(t * 7.0)));
    let flash = u.e.w * u.i.w * (0.35 + 0.65 * lucky);
    tints[i] = vec4f(c, flash);
}

@compute @workgroup_size(64)
fn connect(@builtin(global_invocation_id) id: vec3u) {
    let i = id.x;
    let count = u32(u.a.x);
    if (i >= count) { return; }
    let want = min(u32(u.a.y), MAX_LINKS);
    var best: array<f32, 8>;
    var who: array<u32, 8>;
    for (var k = 0u; k < MAX_LINKS; k++) { best[k] = 1e9; who[k] = NONE; }
    let reach = u.a.z;
    let me = nodes[i].xyz;
    if (want > 0u && reach > 0.0) {
        for (var j = 0u; j < count; j++) {
            if (j == i) { continue; }
            let d = distance(me, nodes[j].xyz);
            if (d >= reach || d >= best[want - 1u]) { continue; }
            // Insert, keeping the nearest first.
            var k = want - 1u;
            loop {
                if (k == 0u || best[k - 1u] <= d) { break; }
                best[k] = best[k - 1u];
                who[k] = who[k - 1u];
                k--;
            }
            best[k] = d;
            who[k] = j;
        }
    }
    for (var k = 0u; k < MAX_LINKS; k++) { links[i * MAX_LINKS + k] = who[k]; }
}

fn spow(x: f32, e: f32) -> f32 { return sign(x) * pow(abs(x), e); }

fn put(material: u32, index: u32, v: Vertex) {
    switch (material) {
        case 0u: { lacquer[index] = v; }
        case 1u: { glass[index] = v; }
        case 2u: { chrome[index] = v; }
        default: { lantern[index] = v; }
    }
}

// sRGB display colour to linear light.
fn lin(c: vec3f) -> vec3f { return pow(max(c, vec3f(0.0)), vec3f(2.2)); }

@compute @workgroup_size(256)
fn shape(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) row: u32) {
    if (row >= NODE_VERTS) { return; }
    let slot = group.x;
    let count = u32(u.a.x);
    if (slot >= count) { return; }
    let i = order[slot];
    var material = 0u;
    if (slot >= u.off.w) { material = 3u; } else if (slot >= u.off.z) { material = 2u; } else if (slot >= u.off.y) { material = 1u; }
    let start = select(u.off.x, select(u.off.y, select(u.off.z, u.off.w, material == 3u), material >= 2u), material >= 1u);
    let local = (slot - start) * NODE_VERTS + row;
    let node = nodes[i];
    let col = f32(row % COLS);
    let ring = row / COLS;
    let phi = TAU * col / f32(COLS - 1u);
    let theta = PI * f32(ring) / f32(ROWS - 1u);
    let geometry = u32(u.b.z);
    var p: vec3f;
    var n: vec3f;
    let sp = sin(phi);
    let cp = cos(phi);
    if (geometry == 4u) {
        // Capsule: two hemispheres with the equator doubled into a barrel.
        let top = ring <= 6u;
        let th = select(PI * 0.5 + PI * 0.5 * f32(ring - 7u) / 5.0, PI * 0.5 * f32(ring) / 6.0, top);
        n = vec3f(sin(th) * cp, cos(th), sin(th) * sp);
        p = n * 0.6 + vec3f(0.0, select(-0.5, 0.5, top), 0.0);
    } else if (geometry == 5u) {
        // Torus: the rows go round the tube.
        let v = TAU * f32(ring) / f32(ROWS - 1u);
        n = vec3f(cos(v) * cp, sin(v), cos(v) * sp);
        p = vec3f((0.72 + 0.3 * cos(v)) * cp, 0.3 * sin(v), (0.72 + 0.3 * cos(v)) * sp);
    } else {
        // Sphere (1), cube, rounded box and octahedron as superquadrics.
        var e = 1.0;
        if (geometry == 1u) { e = 0.14; }
        if (geometry == 2u) { e = mix(0.16, 0.85, u.b.w); }
        if (geometry == 3u) { e = 1.85; }
        let st = sin(theta);
        let ct = cos(theta);
        p = vec3f(spow(st, e) * spow(cp, e), spow(ct, e), spow(st, e) * spow(sp, e));
        n = normalize(vec3f(spow(st, 2.0 - e) * spow(cp, 2.0 - e), spow(ct, 2.0 - e), spow(st, 2.0 - e) * spow(sp, 2.0 - e)) + vec3f(0.0, 1e-6, 0.0));
        if (geometry == 3u) { p *= 1.25; }
        if (geometry == 1u) { p *= 0.86; }
    }
    let q = spins[i];
    let world = node.xyz + qrot(q, p) * node.w;
    let normal = qrot(q, n);
    let tint = tints[i];
    var c = tint.rgb;
    var packed: vec4f;
    if (material == 0u) {
        // Lacquer: its colour as the albedo, darker as it clears to glass.
        packed = vec4f(min(c * u.f.w, vec3f(1.0)), 1.0);
    } else if (material == 1u) {
        // Glass: its colour is the light it lets through, so it glows from
        // within (the mesh is emissive, tinted per vertex): deepest where it
        // is thickest, brightest at the grazing rim, and a caustic where the
        // key's light gathers on the far side.
        let v = normalize(u.eye.xyz - world);
        let l = normalize(u.key.xyz - world);
        let grazing = 1.0 - abs(dot(normal, v));
        let caustic = pow(max(dot(normal, -l), 0.0), 3.0);
        let through = 0.1 + 0.5 * grazing * grazing + 1.1 * caustic;
        packed = vec4f(min(lin(c) * through * 0.45, vec3f(1.0)), 1.0);
    } else if (material == 2u) {
        // Chrome: anodised towards the palette.
        packed = vec4f(min(mix(vec3f(0.93), c, 0.45), vec3f(1.0)), 1.0);
    } else {
        // Lantern: its light, with headroom for a flash.
        packed = vec4f(min(lin(c) * 0.42 * (1.0 + 1.3 * tint.a), vec3f(1.0)), 1.0);
    }
    put(material, local, Vertex(world, 0u, normal, pack4x8unorm(packed)));
}

fn listed(j: u32, i: u32) -> bool {
    for (var k = 0u; k < MAX_LINKS; k++) {
        if (links[j * MAX_LINKS + k] == i) { return true; }
    }
    return false;
}

@compute @workgroup_size(64)
fn tubes(@builtin(global_invocation_id) id: vec3u) {
    let count = u32(u.a.x);
    let per = min(u32(u.a.y), MAX_LINKS);
    let slot = id.x;
    if (per == 0u || slot >= count * per) { return; }
    let i = slot / per;
    let k = slot % per;
    let j = links[i * MAX_LINKS + k];
    let base = slot * LINK_VERTS;
    // No link, or the other end already draws it.
    if (u.g.y < 0.5 || j == NONE || (j < i && listed(j, i))) {
        for (var v = 0u; v < LINK_VERTS; v++) { filaments[base + v] = Vertex(vec3f(0.0), 0u, vec3f(0.0, 1.0, 0.0), 0u); }
        return;
    }
    let a = nodes[i];
    let b = nodes[j];
    let span = b.xyz - a.xyz;
    let len = max(length(span), 1e-4);
    let dir = span / len;
    let head = a.xyz + dir * a.w * 0.8;
    let tail = b.xyz - dir * b.w * 0.8;
    let helper = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(dir.y) > 0.9);
    let side = normalize(cross(dir, helper));
    let up = cross(side, dir);
    let tube = u.g.y > 1.5;
    let radius = u.g.x * select(0.55, 1.0, tube);
    let ca = tints[i].rgb;
    let cb = tints[j].rgb;
    let fade = 1.0 - u.g.w * smoothstep(0.0, max(u.a.z, 1e-3), len);
    let seed = hash(f32(min(i, j)) * 1.731 + f32(max(i, j)) * 0.311);
    // The pulse: one bright bead running from end to end, each link on its own phase.
    let phase = fract(hr(u.i.x * (0.7 + 0.6 * seed)) * u.a.w + seed);
    let strength = u.h.w * (1.0 + 1.6 * u.e.w * u.i.y);
    for (var r = 0u; r < RINGS; r++) {
        let s = f32(r) / f32(RINGS - 1u);
        let centre = mix(head, tail, s);
        var c: vec3f;
        let mode = u32(u.g.z);
        if (mode == 0u) { c = u.h.rgb; } else if (mode == 1u) { c = select(cb, ca, s < 0.5); } else { c = mix(ca, cb, s); }
        let q = fract(s - phase + 0.5) - 0.5;
        let bead = exp(-q * q / 0.012);
        let glow = fade * (0.3 + strength * bead);
        // Thinner at the ends where they meet the nodes.
        let pinch = 0.55 + 0.45 * sin(PI * s);
        let packed = vec4f(min(lin(c) * glow * 0.5, vec3f(1.0)), 1.0);
        for (var e = 0u; e < SIDES; e++) {
            let ang = TAU * f32(e) / f32(SIDES);
            let n = side * cos(ang) + up * sin(ang);
            filaments[base + r * SIDES + e] = Vertex(centre + n * radius * pinch, 0u, n, pack4x8unorm(packed));
        }
    }
}
