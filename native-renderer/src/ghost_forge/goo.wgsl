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
    extra: vec4f,    // motion (0 cloud, 1 vortex, 2 tendrils), flatten (sheets), bead share, bead metal share
    bead: vec4f,     // bead rgb, backdrop strength (0: the stage shows through)
    back_top: vec4f, // backdrop rgb at the top
    back_low: vec4f, // backdrop rgb at the bottom
    view_proj: mat4x4f, // this frame's camera (for binning blobs into screen tiles)
    screen: vec4f,   // width, height, tiles across, focal length (px)
}
const TILE: f32 = 32.0;
const TILE_SLOTS: u32 = 49u; // a count, then up to 48 blob indices
// A blob's capsule: from its centre back along its motion, tapering.
fn tail(b: Blob) -> vec3f {
    let s = b.vel.xyz * G.shape.y;
    let len = length(s);
    // A string reaches at most 0.6 m behind its blob.
    return s * min(1.0, 0.6 / max(len, 1e-4));
}

// How far a blob's capsule (and the blend round it) can reach.
fn bound(b: Blob) -> vec4f {
    let tl = tail(b);
    return vec4f(b.pos.xyz - tl * 0.5, b.pos.w * (1.0 + G.size.w * 0.08) * (1.0 + 0.25 * G.extra.y) + length(tl) * 0.5 + G.shape.z);
}
fn is_bead(i: u32) -> bool { return hash(u32(G.size.z) * 131u + i * 7u + 13u) < G.extra.z; }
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
    let mode = u32(G.extra.x);
    if (mode == 1u) {
        // Vortex: round a vertical axis, held to a radius that breathes with
        // height, rising up the twister and falling back down its core.
        let rel = p - G.center.xyz;
        let rad = length(rel.xz) + 1e-4;
        let around = vec3f(-rel.z, 0.0, rel.x) / rad;
        let want = G.center.w * (0.45 + 0.3 * sin(rel.y * 2.2 + t * 0.6));
        // Up the outside, down the core: a rolling, twisting column.
        let lift = select(-0.9, 1.1, rad > want * 0.85) - rel.y * 1.2 / max(G.center.w, 0.2);
        acc = flow * 0.4 + around * G.motion.z * 2.4 + vec3f(rel.x, 0.0, rel.z) / rad * (want - rad) * 6.0
            + vec3f(0.0, lift, 0.0) + G.force.xyz;
    } else if (mode == 2u) {
        // Tendrils: blobs chain along shared spokes (about a dozen each), so
        // they merge into continuous strands that bend away from the core,
        // reach out, curl and draw back in.
        let spokes = max(3u, count / 24u);
        let spoke = i % spokes;
        let along = (f32(i / spokes) + 0.5) / f32(max(1u, count / spokes));
        let sseed = u32(G.size.z) * 977u + spoke * 31u;
        let dir = normalize(vec3f(hash(sseed), hash(sseed + 1u), hash(sseed + 2u)) * 2.0 - 1.0 + vec3f(1e-4));
        let side = normalize(cross(dir, vec3f(0.2, 1.0, 0.1)));
        let up = cross(side, dir);
        let breathe = 0.55 + 0.45 * sin(t * 0.8 + hash(sseed + 3u) * 6.2831853);
        let reach = G.center.w * breathe * along;
        let bend = (side * sin(t * 0.7 + along * 3.0 + f32(spoke)) + up * cos(t * 0.5 + along * 2.4)) * along * along * G.center.w * 0.45;
        let goal = G.center.xyz + dir * reach + bend;
        acc = (goal - p) * 14.0 - v * 2.0 + flow * 0.3 + G.force.xyz;
    }
    // Neighbours: a gentle pull within reach (clumps), a push when crowded (no collapse).
    // Tendrils hold their strands by their spokes; clumping would knot them.
    let neighbours = select(count, 0u, mode == 2u);
    for (var j = 0u; j < neighbours; j++) {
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
@group(1) @binding(6) var<storage, read> tiles: array<u32>;

const MAX_NEAR: u32 = 48u;
var<private> near: array<u32, 48>;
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
    if (G.extra.y > 0.0) {
        // Sheets: the cross-section flattens across the motion, so fast goo
        // reads as ribbons and splashes rather than tubes.
        var q = p - a - ba * h;
        let along = normalize(b.vel.xyz + vec3f(1e-4, 2e-4, 3e-4));
        let n = normalize(cross(along, vec3f(0.31, 0.93, 0.19)));
        let k = 1.0 / max(1.0 - 0.8 * G.extra.y, 0.2);
        q += n * dot(q, n) * (k - 1.0);
        return (length(q) - b.pos.w * mix(1.0, 0.18, h * h) * (1.0 + 0.25 * G.extra.y)) / k;
    }
    // Slow, broad undulation: the skin breathes rather than bristles.
    let wob = 1.0 + G.size.w * 0.07 * sin(dot(p - a, vec3f(3.4, 2.7, 3.1)) / max(b.pos.w * 4.0, 0.3) + G.motion.y * 1.6 + b.home.w * 6.0);
    return length(p - a - ba * h) - b.pos.w * mix(1.0, 0.18, h * h) * wob;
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
        let i = near[n];
        let b = blobs[i];
        if (is_bead(i)) {
            // Beads ride the flow as hard spheres; they never melt into it.
            let db = length(p - b.pos.xyz) - b.pos.w * 0.7;
            if (db < bead) { bead = db; bead_id = i; }
            continue;
        }
        let di = blob_distance(b, p);
        let s = smin(d, di, k);
        // Blend the phases on the circle so 0.99 and 0.01 meet, not cross.
        let a = b.vel.w;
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
fn backdrop(rd: vec3f) -> GooOut {
    var out: GooOut;
    out.color = vec4f(backdrop_color(rd), 1.0);
    out.depth = 0.999999;
    return out;
}

@fragment
fn fs_goo(in: FullOut) -> GooOut {
    let dims = vec2f(textureDimensions(depth_copy));
    // This half-resolution pixel's centre on the full frame.
    let px = in.pos.xy * HALF;
    let uv = px / dims;
    let ndc = vec4f((uv - 0.5) * vec2f(2.0, -2.0), 1.0, 1.0);
    let far_h = frame.inv_view_proj * ndc;
    let ro = frame.cam_pos.xyz;
    let rd = normalize(far_h.xyz / far_h.w - ro);
    // What the scene already put here: the goo goes no further.
    let sd = textureLoad(depth_copy, vec2i(px), 0);
    let sw = frame.inv_view_proj * vec4f(ndc.xy, sd, 1.0);
    let t_scene = select(1e5, length(sw.xyz / sw.w - ro), sd < 1.0);

    // Keep only the blobs whose bounds this ray passes, nearest first.
    near_count = 0u;
    var t0 = 1e5;
    var t1 = 0.0;
    // Only the blobs binned into this pixel's screen tile.
    let tile = (u32(px.y / TILE) * u32(G.screen.z) + u32(px.x / TILE)) * TILE_SLOTS;
    let listed = tiles[tile];
    for (var j = 0u; j < listed; j++) {
        let i = tiles[tile + 1u + j];
        let b = blobs[i];
        let bb4 = bound(b);
        let c = bb4.xyz;
        let rad = bb4.w;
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
    let empty = sd >= 1.0 && G.bead.w > 0.0;
    if (near_count == 0u) {
        if (empty) { return backdrop(rd); }
        discard;
    }
    t1 = min(t1, t_scene);

    var t = t0;
    var hit = false;
    for (var s = 0; s < 96; s++) {
        let d = goo(ro + rd * t).x;
        if (d < 0.0004 * t) { hit = true; break; }
        t += max(d * 0.85, 0.0008);
        if (t > t1) { break; }
    }
    if (!hit) {
        if (empty) { return backdrop(rd); }
        discard;
    }
    let p = ro + rd * t;
    let n = goo_normal(p);
    let v = -rd;
    let nv = max(dot(n, v), 1e-3);
    let field = goo(p);
    let bead_hit = field.y < -5.0;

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
    let env = env_specular(r, rough) + studio(r, rough) + backdrop_color(r) * 0.35;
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
    if (bead_hit) {
        // Beads: matte in their own colour, or copper or gold.
        let id = u32(-field.y - 10.0);
        let pick = hash(id * 31u + 5u);
        if (pick < G.extra.w) {
            let metal = select(vec3f(0.95, 0.62, 0.42), vec3f(1.0, 0.78, 0.36), pick < G.extra.w * 0.5);
            color = env * (metal + (1.0 - metal) * pow(1.0 - nv, 5.0)) * 0.9 + lit * metal * 0.25;
        } else {
            color = G.bead.rgb * (lit * 0.6 + env_diffuse(n) * 0.4 + 0.03) + env * fresnel(nv, 0.04) * 0.4;
        }
    } else if (finish == 5u) {
        // Gloss paint: saturated colour under a hard clear coat.
        color = base * (lit * 0.28 + env_diffuse(n) * 0.15 + 0.008) + env * fresnel(nv, 0.04) * 0.75;
    } else if (finish == 1u) {
        // Chrome: the colour only tints what it mirrors.
        // Metal mirrors a darker room than the backdrop, so the tint reads.
        let f0 = mix(vec3f(0.92), base, 0.85);
        let room = env_specular(r, rough) * 0.5 + studio(r, rough) + backdrop_color(r) * 0.12;
        color = room * (f0 + (1.0 - f0) * pow(1.0 - nv, 5.0)) + lit * f0 * 0.12;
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
        color = base * (lit * 0.28 + sss * 0.7 + rim) + env * fresnel(nv, 0.04) * 0.6;
    }
    color += base * G.look.z * select(0.0, 0.35, finish != 4u);

    var out: GooOut;
    out.color = vec4f(color, 1.0);
    out.depth = to_screen(p).z;
    return out;
}

// ── Binning
@group(0) @binding(2) var<storage, read_write> tile_lists: array<u32>;

// One thread per 32 px screen tile: the blobs whose projected bounds touch it, nearest first enough.
@compute @workgroup_size(64)
fn bin(@builtin(global_invocation_id) gid: vec3u) {
    let across = u32(G.screen.z);
    let down = u32(ceil(G.screen.y / TILE));
    let tile = gid.x;
    if (tile >= across * down) { return; }
    let lo = vec2f(f32(tile % across), f32(tile / across)) * TILE;
    let mid = lo + vec2f(TILE * 0.5);
    let base = tile * TILE_SLOTS;
    var n = 0u;
    let count = u32(G.shape.x);
    for (var i = 0u; i < count; i++) {
        let bd = bound(blobs[i]);
        let clip = G.view_proj * vec4f(bd.xyz, 1.0);
        var hit = false;
        if (clip.w <= bd.w) {
            // At or behind the camera plane: it may cover anything.
            hit = clip.w > -bd.w;
        } else {
            let px = vec2f(clip.x / clip.w * 0.5 + 0.5, 0.5 - clip.y / clip.w * 0.5) * G.screen.xy;
            let r = bd.w * G.screen.w / (clip.w - bd.w) + 2.0;
            let d = max(abs(px - mid) - vec2f(TILE * 0.5), vec2f(0.0));
            hit = dot(d, d) < r * r;
        }
        if (hit && n < TILE_SLOTS - 1u) {
            tile_lists[base + 1u + n] = i;
            n += 1u;
        }
    }
    tile_lists[base] = n;
}
