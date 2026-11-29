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
// a = (pos, vel), b = (state, target x, target y, seed).
// state 0 = looking for a spot on the body, 1 = holding its spot,
// 2..3 = spilling off the body (falls from 3 to 2 as it fades, then looks again).
// p0 cling, p1 swirl, p2 spill on motion, p6 spill length (seconds).
fn swarm_outward(pd: vec2<f32>) -> vec2<f32> {
    let r = 5.0;
    let gx = depth_soft(pd + vec2<f32>(r, 0.0), 2.0).x - depth_soft(pd - vec2<f32>(r, 0.0), 2.0).x;
    let gy = depth_soft(pd + vec2<f32>(0.0, r), 2.0).x - depth_soft(pd - vec2<f32>(0.0, r), 2.0).x;
    let g = vec2<f32>(gx, gy);
    if (length(g) < 1e-3) { return vec2<f32>(0.0, -1.0); }
    return -normalize(g);
}

fn swarm_curl(pos: vec2<f32>, seed: f32) -> vec2<f32> {
    let s = pos * 0.008 + vec2<f32>(seed * 3.0, 0.0);
    let tm = time() * 0.25;
    let e = 0.4;
    let n0 = noise2(s + vec2<f32>(0.0, tm));
    return vec2<f32>(noise2(s + vec2<f32>(0.0, e + tm)) - n0, -(noise2(s + vec2<f32>(e, tm)) - n0)) / e;
}

@compute @workgroup_size(64) fn cs_swarm(@builtin(global_invocation_id) g: vec3<u32>) {
    let i = g.x;
    if (i >= part_count()) { return; }
    var a = parts[i * 2u];
    var b = parts[i * 2u + 1u];
    if (b.w == 0.0) {
        a = vec4<f32>(rnd(i, 1u) * f32(DW), rnd(i, 2u) * f32(DH), 0.0, 0.0);
        b = vec4<f32>(0.0, 0.0, 0.0, 0.5 + rnd(i, 3u));
    }
    var v = a.zw;
    if (b.x < 0.5) {
        // Look near where it is first, so particles settle back where they left.
        for (var k = 0u; k < 4u; k++) {
            var pd = vec2<f32>(rnd(i, 4u + k * 2u) * f32(DW), rnd(i, 5u + k * 2u) * f32(DH));
            if (k < 3u) { pd = a.xy + (vec2<f32>(rnd(i, 4u + k * 2u), rnd(i, 5u + k * 2u)) - 0.5) * 80.0 * f32(k + 1u); }
            if (depth_texel(vec2<i32>(pd)).y > 0.5) { b = vec4<f32>(1.0, pd, b.w); break; }
        }
        v += swarm_curl(a.xy, b.w) * p(1u) * 300.0 * dt();
        v *= pow(0.3, dt());
    } else if (b.x < 1.5) {
        // Soft test so flicker at the edge of the picture doesn't shed particles.
        if (depth_soft(b.yz, 2.0).x < 0.3) {
            // The body moved away from this spot: the particle is left behind and spills.
            b.x = 3.0;
            v = (vec2<f32>(rnd(i, 12u), rnd(i, 13u)) - 0.5) * 30.0;
        } else {
            let m = depth_soft(b.yz, 3.0).y;
            if (m > 0.12 && rnd(i, 14u) < m * p(2u) * dt() * 6.0) {
                // Motion flings it outward off the edge of the moving part.
                b.x = 3.0;
                let out = swarm_outward(b.yz);
                v = out * (80.0 + rnd(i, 15u) * 260.0) * p(2u) * (0.5 + m) + (vec2<f32>(rnd(i, 16u), rnd(i, 17u)) - 0.5) * 50.0;
            } else {
                // Creep to a nearby spot now and then so coverage stays even as the body shifts.
                if (rnd(i, 18u) < 0.6 * dt()) {
                    let pd = b.yz + (vec2<f32>(rnd(i, 19u), rnd(i, 20u)) - 0.5) * 16.0;
                    if (depth_texel(vec2<i32>(pd)).y > 0.5) { b = vec4<f32>(b.x, pd, b.w); }
                }
                let ang = time() * (1.5 + b.w * 2.0) + b.w * 40.0;
                let goal = b.yz + vec2<f32>(cos(ang), sin(ang)) * 1.2;
                let np = mix(a.xy, goal, 1.0 - exp(-max(p(0u), 0.02) * 9.0 * dt()));
                v = (np - a.xy) / max(dt(), 1e-4);
                a = vec4<f32>(np, v);
                parts[i * 2u] = a;
                parts[i * 2u + 1u] = b;
                return;
            }
        }
    } else {
        // Spilling: swirl away, drift up like smoke, fade, then come back.
        v += swarm_curl(a.xy, b.w) * p(1u) * 1100.0 * dt();
        v.y -= 22.0 * dt();
        v *= pow(0.45, dt());
        b.x -= dt() / max(p(6u), 0.2);
        if (b.x <= 2.0) { b.x = 0.0; }
    }
    a = vec4<f32>(a.xy + v * dt(), v);
    if (a.x < -80.0 || a.y < -80.0 || a.x > f32(DW) + 80.0 || a.y > f32(DH) + 80.0) { b.w = 0.0; }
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
// Vines as growing tips. Each vine keeps up to VP points (a polyline) in
// vine_pts; its state is two vec4 in parts:
//   s0 = (head x, head y, heading, point count)
//   s1 = (distance since the last point / wither progress, seed, withering, time its root has been off the body)
// p0 growth speed, p1 sprout on motion, p4 wither speed, p7 curl.
@group(0) @binding(7) var<storage, read_write> vine_pts: array<vec4<f32>>;
const VP: u32 = 48u;
const SEG: f32 = 5.0;

fn angle_to(a0: f32, a1: f32) -> f32 {
    var d = a1 - a0;
    d = d - 6.2831853 * floor((d + 3.14159265) / 6.2831853);
    return d;
}

@compute @workgroup_size(64) fn cs_vines(@builtin(global_invocation_id) g: vec3<u32>) {
    let i = g.x;
    let nv = part_count();
    if (i >= nv) { return; }
    var s0 = parts[i * 2u];
    var s1 = parts[i * 2u + 1u];
    var count = u32(s0.w);
    if (count == 0u) {
        // Sprout: branch off a grown vine, or start on the body where it moves.
        var found = false;
        var root = vec2<f32>(0.0);
        var heading = -1.5708;
        if (rnd(i, 1u) < 0.5) {
            let j = min(u32(rnd(i, 2u) * f32(nv)), nv - 1u);
            let cj = u32(parts[j * 2u].w);
            if (cj >= 8u && rnd(i, 3u) < 0.06 * p(0u) * dt() * 60.0) {
                let k = 2u + min(u32(rnd(i, 4u) * f32(cj - 4u)), cj - 5u);
                let a = vine_pts[j * VP + k - 1u].xy;
                let b = vine_pts[j * VP + k + 1u].xy;
                let tang = atan2(b.y - a.y, b.x - a.x);
                root = vine_pts[j * VP + k].xy;
                heading = tang + select(-0.9, 0.9, rnd(i, 5u) < 0.5);
                found = true;
            }
        } else {
            let pd = vec2<f32>(rnd(i, 6u) * f32(DW), rnd(i, 7u) * f32(DH));
            let t = depth_texel(vec2<i32>(pd));
            let prob = t.y * (0.0008 + t.z * 0.05 * p(1u)) * dt() * 60.0;
            if (rnd(i, 8u) < prob) {
                root = pd;
                heading = -1.5708 + (rnd(i, 9u) - 0.5) * 2.0;
                found = true;
            }
        }
        if (found) {
            s0 = vec4<f32>(root, heading, 1.0);
            s1 = vec4<f32>(0.0, rnd(i, 10u), 0.0, 0.0);
            vine_pts[i * VP] = vec4<f32>(root, 0.0, time());
        }
        parts[i * 2u] = s0;
        parts[i * 2u + 1u] = s1;
        return;
    }
    // Wither once the root has been off the body for a moment.
    let root = vine_pts[i * VP].xy;
    if (depth_soft(root, 2.0).x < 0.3) { s1.w += dt(); } else { s1.w = 0.0; }
    if (s1.z < 0.5 && s1.w > 0.4) { s1.z = 1.0; s1.x = 0.0; }
    if (s1.z > 0.5) {
        s1.x += dt() * (1.0 + p(4u) * 12.0);
        if (s1.x >= 1.0) { count -= 1u; s1.x = 0.0; }
        s0.w = f32(count);
        parts[i * 2u] = s0;
        parts[i * 2u + 1u] = s1;
        return;
    }
    if (count < VP) {
        var heading = s0.z;
        let head = s0.xy;
        let curl = p(7u);
        heading += (noise2(head * 0.02 + vec2<f32>(s1.y * 40.0, time() * 0.15)) - 0.5) * curl * 6.0 * dt();
        heading += sin(time() * 1.7 + s1.y * 60.0) * curl * 0.8 * dt();
        // Stay on the body: when the way ahead leaves it, turn back in.
        let dir = vec2<f32>(cos(heading), sin(heading));
        if (depth_soft(head + dir * 10.0, 3.0).x < 0.5) {
            let r = 6.0;
            let gx = depth_soft(head + vec2<f32>(r, 0.0), 3.0).x - depth_soft(head - vec2<f32>(r, 0.0), 3.0).x;
            let gy = depth_soft(head + vec2<f32>(0.0, r), 3.0).x - depth_soft(head - vec2<f32>(0.0, r), 3.0).x;
            if (abs(gx) + abs(gy) > 0.01) { heading += angle_to(heading, atan2(gy, gx)) * min(6.0 * dt(), 1.0); }
        }
        // Vines climb.
        heading += angle_to(heading, -1.5708) * 0.35 * dt();
        let step = 38.0 * p(0u) * dt();
        let nh = head + vec2<f32>(cos(heading), sin(heading)) * step;
        s0 = vec4<f32>(nh, heading, f32(count));
        s1.x += step;
        if (s1.x >= SEG) {
            vine_pts[i * VP + count] = vec4<f32>(nh, 0.0, time());
            count += 1u;
            s1.x = 0.0;
            s0.w = f32(count);
        }
    }
    parts[i * 2u] = s0;
    parts[i * 2u + 1u] = s1;
}
