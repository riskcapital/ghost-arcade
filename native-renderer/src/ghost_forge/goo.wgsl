// Goo (goo.rs): stylised liquid, not a simulation. A few dozen to a few
// hundred blobs drift on a curl-noise current around a home point, with no
// gravity unless asked for. They cohere into clumps that split and re-merge,
// burst apart on a beat and splash onto the floor and onto collider spheres.
//
// The surface is traced exactly for every pixel (never a voxel grid), so it
// stays smooth at any size. Each blob is a capsule stretched back along its
// velocity and tapered at the tail, so fast goo strings out and drips. The
// capsules join with a smooth minimum. Colour rides on the blobs: each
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
}
struct Blob { pos: vec4f, vel: vec4f, home: vec4f }

@group(1) @binding(0) var<uniform> G: Goo;
@group(1) @binding(1) var<storage, read_write> blobs: array<Blob>;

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
    var b = blobs[i];
    if (G.splash.w > 0.5 || b.pos.w <= 0.0) {
        // Seed a clump around home: mostly small blobs, a few large ones.
        let u = vec3f(hash(seed), hash(seed + 1u), hash(seed + 2u)) * 2.0 - 1.0;
        let r = mix(G.size.x, G.size.y, pow(hash(seed + 3u), 2.2));
        b.pos = vec4f(G.center.xyz + u * G.center.w * 0.6, r);
        b.vel = vec4f(0.0, 0.0, 0.0, hash(seed + 4u));
        b.home = vec4f(u * G.center.w * 0.5, hash(seed + 5u));
        blobs[i] = b;
        return;
    }
    let dt = G.motion.x;
    let t = G.motion.y * G.tex.w;
    var p = b.pos.xyz;
    var v = b.vel.xyz;
    let r = b.pos.w;
    // The current, the pull home (soft inside the spread, firm outside) and any gravity.
    let flow = curl(p * G.motion.w + vec3f(b.home.w * 3.0), t) * G.motion.z;
    let to_home = G.center.xyz + b.home.xyz - p;
    let far = max(length(G.center.xyz - p) - G.center.w, 0.0);
    var acc = flow + to_home * G.shape.w + normalize(G.center.xyz - p + vec3f(1e-5)) * far * 4.0 + G.force.xyz;
    // Neighbours: a gentle pull within reach (clumps), a push when crowded (no collapse).
    for (var j = 0u; j < count; j++) {
        if (j == i) { continue; }
        let o = blobs[j].pos;
        let d = o.xyz - p;
        let dist = length(d) + 1e-5;
        let touch = (r + o.w) * 0.9;
        if (dist < touch) {
            acc -= d / dist * (touch - dist) * 18.0;
        } else if (dist < touch * 2.5) {
            acc += d / dist * G.shape.w * 0.6;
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
    b.pos = vec4f(p, r);
    b.vel = vec4f(v, fract(b.vel.w + dt * 0.03 * (hash(seed + 6u) - 0.5)));
    blobs[i] = b;
}

// ── Drawing ─────────────────────────────────────────────────────────────

@group(1) @binding(2) var scene_copy: texture_2d<f32>;
@group(1) @binding(3) var depth_copy: texture_depth_2d;
@group(1) @binding(4) var scene_sampler: sampler;
@group(1) @binding(5) var picture: texture_2d<f32>;

const MAX_NEAR: u32 = 32u;
var<private> near: array<u32, 32>;
var<private> near_count: u32;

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

// A blob's capsule: from its centre back along its motion, tapering.
fn tail(b: Blob) -> vec3f {
    let s = b.vel.xyz * G.shape.y;
    let len = length(s);
    // A string reaches at most 0.6 m behind its blob.
    return s * min(1.0, 0.6 / max(len, 1e-4));
}

fn smin(a: f32, b: f32, k: f32) -> vec2f {
    let h = max(k - abs(a - b), 0.0) / k;
    let m = h * h * 0.25 * k;
    // The second value is how much of b is in the blend (for colour).
    let w = select(0.5 * h, 1.0 - 0.5 * h, b < a);
    return vec2f(min(a, b) - m, w);
}

fn blob_distance(b: Blob, p: vec3f) -> f32 {
    let a = b.pos.xyz;
    let e = a - tail(b);
    let ba = e - a;
    let h = clamp(dot(p - a, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
    // Slow, broad undulation: the skin breathes rather than bristles.
    let wob = 1.0 + G.size.w * 0.07 * sin(dot(p - a, vec3f(3.4, 2.7, 3.1)) / max(b.pos.w * 4.0, 0.3) + G.motion.y * 1.6 + b.home.w * 6.0);
    return length(p - a - ba * h) - b.pos.w * mix(1.0, 0.35, h) * wob;
}

// The surface: (distance, colour phase).
fn goo(p: vec3f) -> vec2f {
    var d = 1e5;
    var phase = 0.0;
    let k = G.shape.z;
    for (var n = 0u; n < near_count; n++) {
        let b = blobs[near[n]];
        let di = blob_distance(b, p);
        let s = smin(d, di, k);
        // Blend the phases on the circle so 0.99 and 0.01 meet, not cross.
        let a = b.vel.w;
        var delta = a - phase;
        delta -= round(delta);
        phase = select(a, phase + delta * s.y, n > 0u);
        d = s.x;
    }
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
    let top = smoothstep(0.82 - soft, 0.95, r.y) * 2.6;
    let band = smoothstep(-0.35, -0.1, rv.y) * smoothstep(0.75, 0.5, rv.y);
    let strips = (smoothstep(0.08 + soft, 0.03, abs(rv.x - 0.66)) + 0.7 * smoothstep(0.08 + soft, 0.03, abs(rv.x + 0.72))) * band * 2.2;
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

struct GooOut {
    @builtin(frag_depth) depth: f32,
    @location(0) color: vec4f,
}

@fragment
fn fs_goo(in: FullOut) -> GooOut {
    let dims = vec2f(textureDimensions(depth_copy));
    let uv = in.pos.xy / dims;
    let ndc = vec4f((uv - 0.5) * vec2f(2.0, -2.0), 1.0, 1.0);
    let far_h = frame.inv_view_proj * ndc;
    let ro = frame.cam_pos.xyz;
    let rd = normalize(far_h.xyz / far_h.w - ro);
    // What the scene already put here: the goo goes no further.
    let sd = textureLoad(depth_copy, vec2i(in.pos.xy), 0);
    let sw = frame.inv_view_proj * vec4f(ndc.xy, sd, 1.0);
    let t_scene = select(1e5, length(sw.xyz / sw.w - ro), sd < 1.0);

    // Keep only the blobs whose bounds this ray passes, nearest first.
    near_count = 0u;
    var t0 = 1e5;
    var t1 = 0.0;
    let count = u32(G.shape.x);
    let k = G.shape.z;
    for (var i = 0u; i < count; i++) {
        let b = blobs[i];
        let tl = tail(b);
        let c = b.pos.xyz - tl * 0.5;
        let rad = b.pos.w * (1.0 + G.size.w * 0.08) + length(tl) * 0.5 + k;
        let oc = ro - c;
        let bb = dot(oc, rd);
        let cc = dot(oc, oc) - rad * rad;
        let disc = bb * bb - cc;
        if (disc <= 0.0) { continue; }
        let q = sqrt(disc);
        let enter = max(-bb - q, 0.0);
        let exit = -bb + q;
        if (exit <= 0.0 || enter > t_scene) { continue; }
        if (near_count < MAX_NEAR) {
            near[near_count] = i;
            near_count += 1u;
        }
        t0 = min(t0, enter);
        t1 = max(t1, exit);
    }
    if (near_count == 0u) { discard; }
    t1 = min(t1, t_scene);

    var t = t0;
    var hit = false;
    for (var s = 0; s < 96; s++) {
        let d = goo(ro + rd * t).x;
        if (d < 0.0004 * t) { hit = true; break; }
        t += max(d * 0.85, 0.0008);
        if (t > t1) { break; }
    }
    if (!hit) { discard; }
    let p = ro + rd * t;
    let n = goo_normal(p);
    let v = -rd;
    let nv = max(dot(n, v), 1e-3);
    let field = goo(p);

    // Colour: the blended phase, rippled, between the two colours, and the picture riding the flow.
    let swirl = G.col_a.w * sin(dot(p, vec3f(3.1, 2.3, 2.7)) * G.col_b.w + G.motion.y * 0.7);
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
    let env = env_specular(r, rough) + studio(r, rough);
    var color = vec3f(0.0);
    var lit = vec3f(0.0);
    for (var i = 0u; i < light_count(); i++) {
        let l = normalize(lights[i].pos.xyz - p);
        let rad = spot_radiance(i, p, n, 1);
        let wrap = max(dot(n, l) * 0.6 + 0.4, 0.0);
        let h = normalize(l + v);
        let a2 = max(rough * rough, 2e-4);
        let nh = max(dot(n, h), 0.0);
        let dd = nh * nh * (a2 - 1.0) + 1.0;
        lit += rad * (wrap * 0.3183 + a2 / (PI * dd * dd) * 0.25 * fresnel(dot(h, v), 0.04));
    }
    if (finish == 1u) {
        // Chrome: the colour only tints what it mirrors.
        let f0 = mix(vec3f(0.92), base, 0.55);
        color = env * (f0 + (1.0 - f0) * pow(1.0 - nv, 5.0)) + lit * f0 * 0.3;
    } else if (finish == 2u) {
        // Iridescent film: hue turns with the viewing angle.
        let film = 0.5 + 0.5 * cos(6.2831853 * (nv * 1.6 + field.y + vec3f(0.0, 0.33, 0.67)));
        let tint = mix(base, film, 0.65);
        color = env * mix(tint, vec3f(1.0), fresnel(nv, 0.25)) * 0.9 + lit * tint * 0.4;
    } else if (finish == 3u) {
        // Glass: the scene behind, bent and tinted; the surface mirrors on top.
        let o = refract(-v, n, 1.0 / max(G.look.w, 1.01));
        let through = behind(p, select(o, -v, dot(o, o) < 1e-6)) * mix(vec3f(1.0), base, 0.55);
        let f = fresnel(nv, 0.04);
        color = through * (1.0 - f) + env * f + lit * 0.05;
    } else if (finish == 4u) {
        // Glow: lit from within, brightest face-on.
        color = base * G.look.z * (0.45 + 0.55 * nv) + env * fresnel(nv, 0.04) * 0.6;
    } else {
        // Milk: soft, light-filled, under a wet clear coat.
        // Light soaks in and wraps round (soft, never chalky); a wet coat on top.
        let sss = env_diffuse(n) * 0.35 + vec3f(0.025);
        let rim = pow(1.0 - nv, 3.0) * 0.25;
        color = base * (lit * 0.55 + sss + rim) + env * fresnel(nv, 0.04) * 0.6;
    }
    color += base * G.look.z * select(0.0, 0.35, finish != 4u);

    var out: GooOut;
    out.color = vec4f(color, 1.0);
    out.depth = to_screen(p).z;
    return out;
}
