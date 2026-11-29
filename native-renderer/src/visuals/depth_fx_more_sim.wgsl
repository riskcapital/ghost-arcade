// ===================================== Ripple Pool, Particle Swarm, Bloom Garden, Overgrowth (sim)
@group(0) @binding(2) var<storage, read_write> parts: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read_write> water_a: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read_write> water_b: array<vec4<f32>>;
@group(0) @binding(5) var<storage, read_write> grow_a: array<u32>;
@group(0) @binding(6) var<storage, read_write> grow_b: array<u32>;

const GW: i32 = 320;
const GH: i32 = 240;

fn part_count() -> u32 { return u32(uf(96u)); }
fn rnd(i: u32, k: u32) -> f32 { return hash(i * 1664525u + k * 1013904223u + frame_seed() * 22695477u); }
fn gidx(c: vec2<i32>) -> u32 { let q = clamp(c, vec2<i32>(0), vec2<i32>(GW - 1, GH - 1)); return u32(q.y * GW + q.x); }
fn gcell(i: u32) -> vec2<i32> { return vec2<i32>(i32(i % u32(GW)), i32(i / u32(GW))); }

// ---------------------------------------------------------------- Ripple Pool
// Wave equation on 320x240: x = height, y = velocity. p0 ripple strength,
// p1 wave speed, p2 linger.
fn water_step(i: u32, src: vec4<f32>, l: f32, r: f32, u: f32, d: f32) -> vec4<f32> {
    let c = gcell(i);
    let lap = (l + r + u + d) * 0.25 - src.x;
    var v = src.y + lap * clamp(p(1u), 0.1, 1.9);
    var h = src.x;
    let t = depth_texel(c * 2);
    v -= t.z * p(0u) * 0.06;
    v *= mix(0.94, 0.998, clamp(p(2u), 0.0, 1.0));
    h = (h + v) * 0.999;
    return vec4<f32>(h, v, t.y, 0.0);
}

@compute @workgroup_size(64) fn cs_water_ab(@builtin(global_invocation_id) g: vec3<u32>) {
    let i = g.x;
    if (i >= u32(GW * GH)) { return; }
    let c = gcell(i);
    water_b[i] = water_step(i, water_a[i], water_a[gidx(c - vec2<i32>(1, 0))].x, water_a[gidx(c + vec2<i32>(1, 0))].x,
        water_a[gidx(c - vec2<i32>(0, 1))].x, water_a[gidx(c + vec2<i32>(0, 1))].x);
}

@compute @workgroup_size(64) fn cs_water_ba(@builtin(global_invocation_id) g: vec3<u32>) {
    let i = g.x;
    if (i >= u32(GW * GH)) { return; }
    let c = gcell(i);
    water_a[i] = water_step(i, water_b[i], water_b[gidx(c - vec2<i32>(1, 0))].x, water_b[gidx(c + vec2<i32>(1, 0))].x,
        water_b[gidx(c - vec2<i32>(0, 1))].x, water_b[gidx(c + vec2<i32>(0, 1))].x);
}

// ---------------------------------------------------------------- Particle Swarm
// a = (pos, vel), b = (has target, target x, target y, seed).
// p0 cling, p1 turbulence, p2 scatter on motion.
@compute @workgroup_size(64) fn cs_swarm(@builtin(global_invocation_id) g: vec3<u32>) {
    let i = g.x;
    if (i >= part_count()) { return; }
    var a = parts[i * 2u];
    var b = parts[i * 2u + 1u];
    if (b.w == 0.0) {
        a = vec4<f32>(rnd(i, 1u) * f32(DW), rnd(i, 2u) * f32(DH), 0.0, 0.0);
        b = vec4<f32>(0.0, 0.0, 0.0, 0.5 + rnd(i, 3u));
    }
    // Keep a target on the body; look for a new one when it is lost.
    let tt = depth_texel(vec2<i32>(b.yz));
    if (b.x < 0.5 || tt.y < 0.5) {
        let pd = vec2<f32>(rnd(i, 4u) * f32(DW), rnd(i, 5u) * f32(DH));
        if (depth_texel(vec2<i32>(pd)).y > 0.5) { b = vec4<f32>(1.0, pd, b.w); } else { b.x = 0.0; }
    }
    var v = a.zw;
    if (b.x > 0.5) {
        v += (b.yz - a.xy) * p(0u) * 6.0 * dt();
        let m = depth_texel(vec2<i32>(b.yz)).z;
        if (m > 0.25 && rnd(i, 6u) < m * 0.3) {
            let ang = rnd(i, 7u) * 6.2832;
            v += vec2<f32>(cos(ang), sin(ang)) * p(2u) * 400.0 * m;
        }
    }
    let s = a.xy * 0.01;
    let tm = time() * 0.3;
    let e = 0.5;
    let n0 = noise2(s + vec2<f32>(0.0, tm));
    let curl = vec2<f32>(noise2(s + vec2<f32>(0.0, e) + vec2<f32>(0.0, tm)) - n0, -(noise2(s + vec2<f32>(e, 0.0) + vec2<f32>(0.0, tm)) - n0)) / e;
    v += curl * p(1u) * 900.0 * dt();
    v *= pow(select(0.6, 0.08, b.x > 0.5), dt());
    a = vec4<f32>(a.xy + v * dt(), v);
    if (a.x < -50.0 || a.y < -50.0 || a.x > f32(DW) + 50.0 || a.y > f32(DH) + 50.0) { b.w = 0.0; }
    parts[i * 2u] = a;
    parts[i * 2u + 1u] = b;
}

// ---------------------------------------------------------------- Bloom Garden
// a = (pos, drift), b = (life, lifespan, seed, unused). p0 bloom rate,
// p2 lifetime, p3 drift.
@compute @workgroup_size(64) fn cs_garden(@builtin(global_invocation_id) g: vec3<u32>) {
    let i = g.x;
    if (i >= part_count()) { return; }
    var a = parts[i * 2u];
    var b = parts[i * 2u + 1u];
    if (b.x <= 0.0) {
        let pd = vec2<f32>(rnd(i, 1u) * f32(DW), rnd(i, 2u) * f32(DH));
        let t = depth_texel(vec2<i32>(pd));
        let prob = t.y * (0.0004 + t.z * 0.08) * p(0u) * (1.0 + audio_level()) * dt() * 60.0;
        if (rnd(i, 3u) < prob) {
            a = vec4<f32>(pd, (rnd(i, 4u) - 0.5) * 10.0, -4.0 - rnd(i, 5u) * 10.0);
            b = vec4<f32>(1.0, p(2u) * (0.6 + rnd(i, 6u) * 0.8), rnd(i, 7u), 0.0);
        }
    } else {
        a = vec4<f32>(a.xy + a.zw * p(3u) * dt(), a.zw);
        b.x -= dt() / max(b.y, 0.1);
    }
    parts[i * 2u] = a;
    parts[i * 2u + 1u] = b;
}

// ---------------------------------------------------------------- Overgrowth
// Cell: low 8 bits age (0 = empty), bits 8.. a seed. Vines creep over the
// body: an empty cell on the body grows when exactly one neighbour has
// grown, which keeps the growth thin and branching. Off the body they
// wither. p0 growth speed, p1 sprout on motion, p4 wither speed.
fn grow_rule(i: u32, here: u32, n_count: u32) -> u32 {
    let c = gcell(i);
    let t = depth_soft(vec2<f32>(c * 2) + 1.0, 3.0);
    let on = t.x > 0.35;
    var age = here & 255u;
    if (!on) {
        let w = u32(clamp(p(4u), 0.0, 4.0) * 6.0) + 1u;
        age = select(0u, age - w, age > w);
        return (here & ~255u) | age;
    }
    if (age > 0u) { return (here & ~255u) | min(age + 1u, 255u); }
    let r = hash(i * 9781u + frame_seed() * 6271u);
    let sprout = t.y * 0.004 * p(1u) + 0.00002;
    if ((n_count == 1u && r < 0.25 * p(0u)) || r < sprout) {
        return 1u | (u32(hash(i * 31u + frame_seed()) * 65535.0) << 8u);
    }
    return here;
}

fn grown(v: u32) -> u32 { return u32((v & 255u) > 0u); }

@compute @workgroup_size(64) fn cs_grow_ab(@builtin(global_invocation_id) g: vec3<u32>) {
    let i = g.x;
    if (i >= u32(GW * GH)) { return; }
    let c = gcell(i);
    var n = 0u;
    for (var dy = -1; dy <= 1; dy++) { for (var dx = -1; dx <= 1; dx++) {
        if (dx != 0 || dy != 0) { n += grown(grow_a[gidx(c + vec2<i32>(dx, dy))]); }
    } }
    grow_b[i] = grow_rule(i, grow_a[i], n);
}

@compute @workgroup_size(64) fn cs_grow_ba(@builtin(global_invocation_id) g: vec3<u32>) {
    let i = g.x;
    if (i >= u32(GW * GH)) { return; }
    grow_a[i] = grow_b[i];
}
