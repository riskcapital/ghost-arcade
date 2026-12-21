// One step for every particle: life and respawn, the composable forces
// (flow, swirl, nuclei, targets, neighbours through the grid, the volume's
// pressure and shared heading, gravity, a shock), then integration.

@group(1) @binding(0) var<uniform> field: Field;
@group(1) @binding(1) var<storage, read_write> pos: array<vec4f>;
@group(1) @binding(2) var<storage, read_write> vel: array<vec4f>;
@group(1) @binding(3) var<storage, read> home: array<vec4f>;
@group(1) @binding(4) var<storage, read_write> home_b: array<vec4f>;
@group(1) @binding(5) var<storage, read> table: array<u32>;
@group(1) @binding(6) var<storage, read> sorted: array<u32>;
@group(1) @binding(7) var density_tex: texture_3d<f32>;
@group(1) @binding(8) var grad_tex: texture_3d<f32>;
@group(1) @binding(9) var vsmp: sampler;
@group(1) @binding(10) var layer_tex: texture_2d<f32>;
// The state at the loop's start: positions [0, n), velocities [n, 2n).
@group(1) @binding(11) var<storage, read> start: array<vec4f>;

fn cell_hash(c: vec3i) -> u32 {
    let u = bitcast<vec3u>(c);
    return ((u.x * 73856093u) ^ (u.y * 19349663u) ^ (u.z * 83492791u)) & (field.n.w - 1u);
}

fn rand_dir(s: u32) -> vec3f {
    let z = rnd(s) * 2.0 - 1.0;
    let a = rnd(s ^ 0x68bc21ebu) * 6.2831853;
    let r = sqrt(max(1.0 - z * z, 0.0));
    return vec3f(r * cos(a), z, r * sin(a));
}

fn rotate(v: vec3f, axis: vec3f, angle: f32) -> vec3f {
    let c = cos(angle);
    let s = sin(angle);
    return v * c + cross(axis, v) * s + axis * dot(axis, v) * (1.0 - c);
}

/// Angular shape of an orbital (unnormalised, 0..1) for a direction.
fn lobe(kind: u32, d: vec3f) -> f32 {
    switch kind {
        case 0u: { return d.y * d.y; }                                  // a dumbbell along the axis
        case 1u: { let c = 3.0 * d.y * d.y - 1.0; return c * c * 0.25; } // a dumbbell through a torus
        case 2u: { let s = 4.0 * d.x * d.z; return s * s; }             // a cloverleaf
        default: { return 1.0; }
    }
    // Unreachable (the switch returns on every path), for D3D12's FXC,
    // which wants a return after it (X3507).
    return 1.0;
}

// Skeletons (target mode 4): the nuclei are tracked joints (xyz, radius; a
// radius of 0 is a joint not seen) and every particle keeps one place on one
// bone of a fixed topology for life, so the cloud moves with the performer
// and trails behind a fast move. Bones: joints a and b, the running total of
// their shares of the particles. Two hands: joint 0 and 1 are the palms'
// centres (99 in the table), then each hand's 21 landmarks. A body: chest,
// wrists, head, neck, pelvis, shoulders, elbows, hips, knees, ankles, hands.
var<private> HAND_BONES: array<vec4u, 26> = array<vec4u, 26>(
    vec4u(99u, 0u, 3u, 0u),
    vec4u(99u, 5u, 6u, 0u),
    vec4u(99u, 9u, 9u, 0u),
    vec4u(99u, 13u, 12u, 0u),
    vec4u(99u, 17u, 15u, 0u),
    vec4u(5u, 9u, 17u, 0u),
    vec4u(9u, 13u, 19u, 0u),
    vec4u(13u, 17u, 21u, 0u),
    vec4u(0u, 5u, 23u, 0u),
    vec4u(0u, 17u, 25u, 0u),
    vec4u(0u, 1u, 27u, 0u),
    vec4u(1u, 2u, 29u, 0u),
    vec4u(2u, 3u, 31u, 0u),
    vec4u(3u, 4u, 33u, 0u),
    vec4u(5u, 6u, 35u, 0u),
    vec4u(6u, 7u, 37u, 0u),
    vec4u(7u, 8u, 39u, 0u),
    vec4u(9u, 10u, 41u, 0u),
    vec4u(10u, 11u, 43u, 0u),
    vec4u(11u, 12u, 45u, 0u),
    vec4u(13u, 14u, 47u, 0u),
    vec4u(14u, 15u, 49u, 0u),
    vec4u(15u, 16u, 51u, 0u),
    vec4u(17u, 18u, 53u, 0u),
    vec4u(18u, 19u, 54u, 0u),
    vec4u(19u, 20u, 55u, 0u),
);
var<private> BODY_BONES: array<vec4u, 18> = array<vec4u, 18>(
    vec4u(3u, 3u, 5u, 0u),
    vec4u(3u, 4u, 6u, 0u),
    vec4u(4u, 0u, 9u, 0u),
    vec4u(0u, 5u, 15u, 0u),
    vec4u(6u, 7u, 17u, 0u),
    vec4u(6u, 10u, 22u, 0u),
    vec4u(7u, 11u, 27u, 0u),
    vec4u(10u, 11u, 29u, 0u),
    vec4u(6u, 8u, 32u, 0u),
    vec4u(8u, 1u, 35u, 0u),
    vec4u(7u, 9u, 38u, 0u),
    vec4u(9u, 2u, 41u, 0u),
    vec4u(1u, 16u, 42u, 0u),
    vec4u(2u, 17u, 43u, 0u),
    vec4u(10u, 12u, 47u, 0u),
    vec4u(12u, 14u, 51u, 0u),
    vec4u(11u, 13u, 55u, 0u),
    vec4u(13u, 15u, 59u, 0u),
);
const HAND_BONE_TOTAL: u32 = 55u;
const BODY_BONE_TOTAL: u32 = 59u;

/// Where on the skeleton particle `s` lives (xyz) and how hard it is drawn
/// there (w); w < 0 when its bone is not seen.
fn skeleton_target(s: u32) -> vec4f {
    var a = 0u;
    var b = 0u;
    var group = 0u;
    if (field.goal.w > 0.5) {
        group = pcg(s ^ 0x2f6b1c3du) & 1u;
        let pick = pcg(s ^ 0x6a09e667u) % HAND_BONE_TOTAL;
        var bone = HAND_BONES[0];
        for (var k = 0u; k < 26u; k++) {
            bone = HAND_BONES[k];
            if (pick < bone.z) { break; }
        }
        let base = 2u + group * 21u;
        a = select(base + bone.x, group, bone.x == 99u);
        b = select(base + bone.y, group, bone.y == 99u);
    } else {
        let pick = pcg(s ^ 0x6a09e667u) % BODY_BONE_TOTAL;
        var bone = BODY_BONES[0];
        for (var k = 0u; k < 18u; k++) {
            bone = BODY_BONES[k];
            if (pick < bone.z) { break; }
        }
        a = bone.x;
        b = bone.y;
    }
    let ja = field.nuclei[a];
    let jb = field.nuclei[b];
    let presence = select(field.goal2.y, field.goal2.w, group == 1u);
    if (ja.w <= 0.0 || jb.w <= 0.0 || presence <= 0.0) { return vec4f(0.0, 0.0, 0.0, -1.0); }
    let t = rnd(s ^ 0x3c6ef372u);
    let axis = jb.xyz - ja.xyz;
    let len = length(axis);
    var d = rand_dir(s ^ 0xa54ff53au);
    if (len > 1e-4) {
        // Round the bone, not along it: a limb, not a string of beads.
        let u = axis / len;
        let q = d - u * dot(d, u);
        let ql = length(q);
        if (ql > 1e-3) { d = q / ql; }
    }
    // Most near the skin, so the outline reads, the rest filling the limb.
    let r = mix(ja.w, jb.w, t) * field.goal.z * (0.35 + 0.65 * sqrt(rnd(s ^ 0x510e527fu)));
    return vec4f(ja.xyz + axis * t + d * r, field.goal.y * presence);
}

/// A rest point moved by one body bone: rows of its rest-to-posed transform
/// in nuclei 3 + 3 b .. 5 + 3 b (particle_field_skin.rs, dancer/bodies.ts).
fn bone_point(b: u32, p: vec3f) -> vec3f {
    let k = 3u + 3u * min(b, 14u);
    let r0 = field.nuclei[k];
    let r1 = field.nuclei[k + 1u];
    let r2 = field.nuclei[k + 2u];
    return vec3f(dot(r0.xyz, p) + r0.w, dot(r1.xyz, p) + r1.w, dot(r2.xyz, p) + r2.w);
}

/// A dancer body (topology 4): the particle's rest place on the skin
/// (home) moved by up to three bones, blended by their weights (home_b).
fn skin_target(i: u32) -> vec4f {
    if (field.goal2.y <= 0.0 || field.nuclei[0].w <= 0.0) { return vec4f(0.0, 0.0, 0.0, -1.0); }
    let rest = home[i];
    let w = home_b[i];
    let packed = u32(rest.w + 0.5);
    let wc = max(0.0, 1.0 - w.x - w.y);
    var q = bone_point(packed & 15u, rest.xyz) * w.x + bone_point((packed >> 4u) & 15u, rest.xyz) * w.y;
    if (wc > 1e-4) { q += bone_point((packed >> 8u) & 15u, rest.xyz) * wc; }
    return vec4f(q, field.goal.y * field.goal2.y);
}

// The particle's age, for targets that move along its life (the disc).
var<private> g_age: f32 = 0.0;

/// A curtain (topology 2): the first `atoms.x` nuclei are a polyline (xyz,
/// height; a height of 0 or less breaks it). Particles hang above it in
/// vertical rays, densest at the lower edge; with height 0 they lie on the
/// line itself, `atoms.w` thick (a filament).
fn curtain_target(s: u32) -> vec4f {
    let n = min(u32(field.atoms.x), 48u);
    if (n < 2u) { return vec4f(0.0, 0.0, 0.0, -1.0); }
    // A segment, every whole one as likely: one across a break (a height
    // below 0 at either end) is drawn again (taking the next one along would
    // double the segments after each break).
    var k = 0u;
    var found = false;
    for (var tries = 0u; tries < 8u; tries++) {
        k = pcg(s ^ (0x6a09e667u + tries * 0x9e3779b9u)) % (n - 1u);
        if (field.nuclei[k].w >= 0.0 && field.nuclei[k + 1u].w >= 0.0) { found = true; break; }
    }
    if (!found) { return vec4f(0.0, 0.0, 0.0, -1.0); }
    let a = field.nuclei[k];
    let b = field.nuclei[k + 1u];
    // Rays: most particles gather on eight lines a segment, the rest between.
    var t = rnd(s ^ 0x3c6ef372u);
    if (rnd(s ^ 0x9b05688cu) < 0.85) {
        t = (floor(t * 8.0) + 0.5 + (rnd(s ^ 0x1f83d9abu) - 0.5) * 0.3) / 8.0;
    }
    let base = mix(a.xyz, b.xyz, t);
    let height = mix(a.w, b.w, t) * field.goal.z;
    let h = pow(max(rnd(s ^ 0x5be0cd19u), 1e-6), 2.2);
    let j = rand_dir(s ^ 0xa54ff53au) * field.atoms.w * (0.3 + 0.7 * rnd(s ^ 0x510e527fu));
    return vec4f(base + vec3f(0.0, h * height, 0.0) + j, field.goal.y * field.goal2.y);
}

/// An accretion disc (topology 3): nucleus 0 is the centre (xyz, outer
/// radius), nucleus 1 the axis (xyz, inner radius). Each particle is born
/// on the outer edge and spirals in over its life at Kepler's pace.
fn disc_target(s: u32) -> vec4f {
    let c = field.nuclei[0];
    let ax = field.nuclei[1];
    if (c.w <= 0.0 || field.goal2.y <= 0.0) { return vec4f(0.0, 0.0, 0.0, -1.0); }
    let axis = normalize(ax.xyz + vec3f(0.0, 1e-4, 0.0));
    let u = normalize(cross(axis, select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 0.0, 1.0), abs(axis.x) > 0.9)));
    let v = cross(axis, u);
    let life = max(mix(field.emit.y, field.emit.z, rnd(s ^ 0x51ed270bu)), 0.05);
    let f = clamp(g_age / life, 0.0, 1.0);
    let r0 = c.w * (0.8 + 0.2 * rnd(s ^ 0x2545f491u));
    let ri = max(ax.w, 0.01);
    let r = mix(r0, ri, pow(max(f, 1e-6), 0.8));
    // Angle swept so far: the integral of a Kepler rate along the fall.
    let spin = field.goal.z * 2.4;
    let angle = rnd(s ^ 0x7feb352du) * 6.2831853 + spin * life * (pow(r0 / r, 1.5) * f * 0.6 + f);
    let lift = (rnd(s ^ 0x165667b1u) - 0.5) * r * 0.06;
    return vec4f(c.xyz + (u * cos(angle) + v * sin(angle)) * r + axis * lift, field.goal.y * field.goal2.y);
}

/// Where particle `i` is drawn to (xyz) and how hard (w, 0 = free).
fn target_of(i: u32, seed: f32, p: vec3f) -> vec4f {
    let mode = u32(field.goal.x + 0.5);
    let t = field.time.x;
    let period = field.time.z;
    let s = seed_u(seed);
    if (mode == 1u) {
        // A morph between two point sets, assigned so neighbours stay
        // neighbours (matched median splits on the CPU): no tangles.
        let stagger = clamp(field.goal.z * (1.0 + field.goal.w) - field.goal.w * home[i].w, 0.0, 1.0);
        let m = stagger * stagger * (3.0 - 2.0 * stagger);
        var q = mix(home[i].xyz, home_b[i].xyz, m);
        // Deform the spring targets, never the simulated positions. Inertia,
        // curl and shocks still act on each grain as the wave passes through.
        let wave = field.deformation;
        if (wave.x > 0.5 && wave.y != 0.0) {
            var d = q - field.swirl_c.xyz;
            let phase = lf(wave.w, period) * t;
            let amp = wave.y;
            switch u32(wave.x + 0.5) {
                case 1u: {
                    let a = amp * 2.0 * sin(d.x * wave.z - phase);
                    d = vec3f(d.x, d.y * cos(a) - d.z * sin(a), d.y * sin(a) + d.z * cos(a));
                }
                case 2u: {
                    let r = length(d.xy);
                    let a = amp * sin(r * wave.z - phase);
                    let p = vec2f(d.x * cos(a) - d.y * sin(a), d.x * sin(a) + d.y * cos(a));
                    d = vec3f(p * (1.0 + 0.34 * a), d.z + a);
                }
                case 3u: {
                    let r = 1.0 + amp * sin(abs(d.x) * wave.z - phase);
                    d = vec3f(d.x, d.yz * r);
                }
                case 4u: {
                    let a = (d.y + 1.0) * amp * 0.55;
                    d += vec3f(sin(d.y * wave.z - phase), 0.0, cos(d.x * wave.z + phase)) * a;
                }
                case 5u: {
                    d.y += amp * sin(d.x * wave.z + d.z * 1.7 - phase);
                }
                case 6u: {
                    let r = 1.0 + amp * sin(d.z * wave.z - phase);
                    d = vec3f(d.xy * r, d.z);
                }
                default: {}
            }
            q = d + field.swirl_c.xyz;
        }
        if (field.goal2.y != 0.0) {
            // The form turns slowly about the swirl centre's vertical.
            let a = lf(field.goal2.y, period) * t;
            let d = q - field.swirl_c.xyz;
            q = field.swirl_c.xyz + vec3f(d.x * cos(a) - d.z * sin(a), d.y, d.x * sin(a) + d.z * cos(a));
        }
        return vec4f(q, field.goal.y);
    }
    if (mode == 2u) {
        let nn = max(u32(field.atoms.x), 1u);
        let k = pcg(s ^ 0xa511e9b3u) % nn;
        let nuc = field.nuclei[k];
        if (i >= field.r_splat.z && i < field.r_splat.w) {
            // The nucleus: a packed ball of spheres that breathes.
            let d = rand_dir(s ^ 0x1b873593u);
            let rr = pow(max(rnd(s ^ 0xcc9e2d51u), 1e-6), 0.33) * field.atoms2.z;
            let breath = 1.0 + 0.06 * sin(lf(1.7, period) * t + f32(k) * 1.3);
            return vec4f(nuc.xyz + d * rr * nuc.w * breath, field.goal.y * 2.0);
        }
        let shells = max(u32(field.atoms2.x), 1u);
        let shell = pcg(s ^ 0x85ebca6bu) % shells;
        let radius = field.atoms.w * nuc.w * (f32(shell) + 1.0);
        // Each atom turns on its own axis; outer shells slower.
        let axis = normalize(vec3f(rnd(k * 31u + 1u) - 0.5, 1.2, rnd(k * 31u + 2u) - 0.5));
        let turn = lf(field.atoms.z / (1.0 + f32(shell) * 0.6), period) * t;
        if (rnd(s ^ 0x27d4eb2fu) < field.atoms2.w) {
            // A probability cloud: the orbital's lobes, by rejection.
            let kind = (k + shell) % 3u;
            var d = vec3f(0.0, 1.0, 0.0);
            for (var tries = 0u; tries < 10u; tries++) {
                let c = rand_dir(s ^ (tries * 0x9e3779b9u));
                d = c;
                let l = lobe(kind, c);
                if (rnd(s ^ (tries * 0x7feb352du + 5u)) < l * l) { break; }
            }
            let r = radius * (0.55 + 0.6 * rnd(s ^ 0x165667b1u));
            return vec4f(nuc.xyz + rotate(d * r, axis, turn), field.goal.y);
        }
        // A ring electron: three tilted rings a shell, travelling round.
        let ring = pcg(s ^ 0xd3a2646cu) % 3u;
        let tilt = f32(ring) * 2.094 + f32(shell) * 0.7 + f32(k);
        let n = normalize(vec3f(sin(tilt), 0.55, cos(tilt)));
        let u = normalize(cross(n, vec3f(0.0, 1.0, 0.31)));
        let v = cross(n, u);
        let a = seed * 6.2831853 * 7.0 + lf(field.atoms.z * 2.4 / (1.0 + f32(shell)), period) * t;
        let wob = (vec3f(rnd(s ^ 3u), rnd(s ^ 5u), rnd(s ^ 7u)) - 0.5) * field.atoms2.y * radius * 0.4;
        return vec4f(nuc.xyz + rotate((u * cos(a) + v * sin(a)) * radius + wob, axis, turn), field.goal.y);
    }
    if (mode == 5u) {
        // Spin: the start place turned about the swirl axis, inner places
        // faster than outer (a galaxy's differential turn), every rate a
        // whole harmonic of the loop; plus a shimmer about it (a lattice).
        let axis = field.swirl.xyz;
        let d = home[i].xyz - field.swirl_c.xyz;
        let along = axis * dot(d, axis);
        let r = length(d - along);
        let w = mix(field.spin.x, field.spin.y, smoothstep(0.0, max(field.spin.z, 1e-3), r));
        var q = field.swirl_c.xyz + rotate(d, axis, lf(w, period) * t);
        if (field.spin.w > 0.0) {
            let amp = field.spin.w * (1.0 + field.audio.x * 2.0);
            q += vec3f(
                sin(lf(3.7, period) * t + f32(i)),
                cos(lf(4.1, period) * t + f32(i) * 1.3),
                sin(lf(2.9, period) * t + f32(i) * 0.7)) * amp;
        }
        return vec4f(q, field.goal.y);
    }
    if (mode == 4u) {
        var g = vec4f(0.0, 0.0, 0.0, -1.0);
        if (field.goal.w > 3.5) { g = skin_target(i); }
        else if (field.goal.w > 2.5) { g = disc_target(s); }
        else if (field.goal.w > 1.5) { g = curtain_target(s); }
        else { g = skeleton_target(s); }
        if (g.w < 0.0) { return vec4f(p, 0.0); }
        return g;
    }
    if (mode == 3u) {
        // Born from a picture: a relief of the layer's frame (brightness
        // lifts toward the camera), then a sweep across it into the form.
        let uv = home[i].xy;
        let c = textureSampleLevel(layer_tex, vsmp, field.rect.xy + uv * field.rect.zw, 0.0).rgb;
        let lum = dot(c, vec3f(0.2126, 0.7152, 0.0722));
        let plane = field.layer.xyz + vec3f((uv.x - 0.5) * field.layer.w, (0.5 - uv.y) * field.layer2.x, lum * field.layer2.y);
        let sweep = (1.0 - uv.x) * 0.85 + rnd(s ^ 0x2545f491u) * 0.15;
        let local = clamp(field.goal.z * (1.0 + field.goal.w) - field.goal.w * sweep, 0.0, 1.0);
        let m = local * local * (3.0 - 2.0 * local);
        // In flight the grains arc up and toward the lens, not straight across.
        let arc = vec3f(0.0, 0.45, 0.9) * sin(3.14159 * m) * (0.6 + 0.8 * rnd(s ^ 0x3c6ef372u));
        return vec4f(mix(plane, home_b[i].xyz, m) + arc, field.goal.y * mix(1.0, 0.35, sin(3.14159 * m)));
    }
    return vec4f(p, 0.0);
}

fn respawn(i: u32, s: u32) -> array<vec3f, 2> {
    let mode = u32(field.emit.x + 0.5);
    let d = rand_dir(s ^ 0x5bd1e995u);
    var p = field.emit_c.xyz;
    var v = d * field.emit_c.w;
    if (mode == 2u) {
        p += d * field.emit.w * pow(max(rnd(s ^ 0x1234567u), 1e-6), 0.333);
    } else if (mode == 5u) {
        // Discrete emitters on a ring: particle i belongs to emitter i % count
        // for life (its dye too), born in a small ball about it.
        let n = max(u32(field.ink4.x + 0.5), 1u);
        let k = i % n;
        let a = select(0.0, f32(k) / f32(n) * 6.2831853, n > 1u);
        p += vec3f(cos(a), 0.0, sin(a)) * field.emit.w + d * field.ink4.y * pow(max(rnd(s ^ 0x1234567u), 1e-6), 0.333);
    } else if (mode == 3u) {
        let a = rnd(s ^ 0x7654321u) * 6.2831853;
        p += vec3f(cos(a), 0.0, sin(a)) * field.emit.w + d * 0.05;
        v = vec3f(-sin(a), 0.25, cos(a)) * field.emit_c.w;
    } else if (mode == 1u || mode == 4u) {
        g_age = 0.0;
        let seed = rnd(i * 7919u + 13u);
        let goal = target_of(i, seed, p);
        p = goal.xyz + d * field.emit.w;
        v = d * field.emit_c.w;
        if (mode == 4u) {
            // Thrown out from the chest (the first nucleus): the body's shape grows as a shell.
            let out = goal.xyz - field.nuclei[0].xyz;
            v = normalize(out + d * (0.3 * length(out) + 1e-3)) * field.emit_c.w;
        }
        // Two hands: a particle born moving with its hand (layer2.z of the palm's velocity).
        if (u32(field.goal.x + 0.5) == 4u && u32(field.goal.w + 0.5) == 1u) {
            let group = pcg(seed_u(seed) ^ 0x2f6b1c3du) & 1u;
            v += select(field.atoms2.xyz, field.layer.xyz, group == 1u) * field.layer2.z;
        }
    }
    return array<vec3f, 2>(p, v);
}

@compute @workgroup_size(256)
fn simulate(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let i = id.x + id.y * groups.x * 256u;
    if (i >= field.n.x) { return; }
    let seed = rnd(i * 7919u + 13u);
    let s = seed_u(seed);
    var p = pos[i].xyz;
    var v = vel[i].xyz;
    var age = vel[i].w;
    let dt = field.time.y;

    if (field.emit.x > 0.5) {
        let life = mix(field.emit.y, field.emit.z, rnd(s ^ 0x51ed270bu));
        // A hit respawns a share at the emitters at once: a fresh burst of ink.
        let fresh = field.ink4.z > 0.0 && rnd(s ^ (field.n.z * 0x9e3779b9u)) < field.ink4.z;
        if (age > life || fresh) {
            // Mode 4 (born on the target in bursts): a spent particle waits out of
            // sight until the burst gate (emit_c.x) opens, then all are born at once.
            let burst = u32(field.emit.x + 0.5) == 4u;
            if (!burst || field.emit_c.x > 0.5) {
                let born = respawn(i, s ^ (u32(field.time.x * 60.0) * 2654435761u));
                p = born[0];
                v = born[1];
                age = select(age - life, 0.0, burst);
            } else {
                pos[i] = vec4f(0.0, -1.0e4, 0.0, pos[i].w);
                vel[i] = vec4f(0.0, 0.0, 0.0, age + dt);
                return;
            }
        }
    }
    age += dt;

    // Flow fields are velocities the particle is carried toward.
    var flow = vec3f(0.0);
    if (field.curl.x != 0.0) { flow += flow_field(p); }
    if (field.swirl.w != 0.0) {
        let axis = field.swirl.xyz;
        let r = p - field.swirl_c.xyz;
        let rp = r - axis * dot(r, axis);
        let d2 = dot(rp, rp);
        if (field.ink3.z > 0.0) {
            // A vortex with a reach: full turn speed on its axis, gone beyond it.
            let tangent = cross(axis, rp) * inverseSqrt(max(d2, 1e-8));
            flow += tangent * field.swirl.w * exp(-d2 / (field.ink3.z * field.ink3.z)) - rp * field.swirl_c.w;
        } else {
            flow += cross(axis, rp) * field.swirl.w / (0.35 + d2) - rp * field.swirl_c.w;
        }
    }
    // Orbiting wells: softened pulls with a braiding swirl, pushed back out
    // near each core; a velocity the particle is carried toward.
    if (field.wells.x > 0.5) {
        let wells = u32(clamp(field.wells.x, 1.0, 8.0));
        // The swell breathes the wells (stronger, wider cores); a hit only
        // flares the cores and shakes the filaments, so the braid holds.
        let audio = clamp(field.audio.x * 0.5, 0.0, 1.0);
        let strength = field.wells2.x * (1.0 + audio * field.wells2.w);
        let core = max(0.02, field.wells.z * (1.0 + audio * 0.5));
        var g = vec3f(0.0);
        for (var k = 0u; k < wells; k++) {
            let dv = well_center(k, field.time.x) - p;
            let d2 = dot(dv, dv) + 0.018;
            let d = sqrt(d2);
            let dir = dv / max(d, 1e-4);
            let primary = select(0.45, 1.0, i % wells == k);
            let phase = f32(k) / f32(wells) * 6.2831853;
            let up = normalize(vec3f(sin(phase + 0.3), 1.25, cos(phase * 1.7 + 0.2)));
            let tangent = normalize(cross(dir, up) + vec3f(1e-4, 0.0, 0.0));
            let hand = select(-1.0, 1.0, k % 2u == 0u);
            let repel = 1.0 - smoothstep(core * 0.45, core * 2.2, d);
            g += dir * (strength * primary / d2) + tangent * hand * field.wells.w * primary / max(d, 0.14) - dir * repel * strength * 2.2;
        }
        if (field.wells2.y > 0.0) {
            let w = lf(field.wells.y * 0.35, field.time.z) * field.time.x;
            let q = p * 3.0 + vec3f(0.0, sin(w) * 2.0, cos(w) * 2.0);
            let a = gnoise(q);
            let b = gnoise(q + vec3f(31.4, 17.9, -9.2));
            g += cross(a.yzw, b.yzw) * field.wells2.y * (0.45 + field.audio.y * 0.6);
        }
        let speed = length(g);
        if (speed > field.wells2.z) { g *= field.wells2.z / max(speed, 1e-4); }
        flow += g;
        // The first spheres are the cores: they ride their wells.
        let core_i = i - field.r_splat.z;
        if (i >= field.r_splat.z && i < field.r_splat.w && core_i < wells) {
            let c = well_center(core_i, field.time.x);
            let before = well_center(core_i, field.time.x - max(dt, 1e-4));
            pos[i] = vec4f(c, field.wells.z * (1.0 + field.audio.x * 0.2));
            vel[i] = vec4f((c - before) / max(dt, 1e-4), age);
            return;
        }
    }
    var acc = (flow - v) * field.drift.w;
    // Emitters: a steady wind, and the music's shimmer (a jitter each step).
    acc += field.ink2.xyz;
    if (field.ink2.w > 0.0) {
        let j = rand_dir(s ^ (field.n.z * 0x85ebca6bu)) * rnd(s ^ (field.n.z * 0xc2b2ae35u));
        acc += j * field.ink2.w * (field.audio.x + field.audio.y);
    }

    // Nuclei pull everything free toward them, with a sideways orbit.
    if (field.atoms.y != 0.0 && field.goal.x < 0.5) {
        let nn = min(u32(field.atoms.x), 16u);
        for (var k = 0u; k < nn; k++) {
            let d = field.nuclei[k].xyz - p;
            let r2 = dot(d, d) + 0.05;
            let dir = d * inverseSqrt(r2);
            let side = normalize(cross(dir, vec3f(0.15, 1.0, 0.05)) + vec3f(1e-4));
            acc += (dir + side * field.atoms.z) * field.atoms.y * field.nuclei[k].w / r2;
        }
    }

    g_age = age;
    let goal = target_of(i, seed, p);
    // Two hands push what is near their palms along with them (layer2.w;
    // the palms' velocities in atoms2.xyz and layer.xyz).
    if (u32(field.goal.x + 0.5) == 4u && u32(field.goal.w + 0.5) == 1u && field.layer2.w > 0.0) {
        for (var g = 0u; g < 2u; g++) {
            let palm = field.nuclei[g];
            let presence = select(field.goal2.y, field.goal2.w, g == 1u);
            if (palm.w <= 0.0 || presence <= 0.0) { continue; }
            let d = p - palm.xyz;
            let reach = palm.w * 6.0;
            let w = exp(-dot(d, d) / (reach * reach)) * presence;
            acc += (select(field.atoms2.xyz, field.layer.xyz, g == 1u) - v) * field.layer2.w * w;
        }
    }
    if (goal.w > 0.0) {
        let breath = field.goal2.z * (0.5 + 0.5 * sin(lf(0.6, field.time.z) * field.time.x + seed * 6.28));
        acc += (goal.xyz - p) * goal.w * (1.0 - breath) - v * field.goal2.x;
    }

    // Neighbours (the first `n.y` particles): flocking, then SPH-lite: a
    // pressure that keeps a rest spacing and, below it, cohesion that
    // gathers the flock into strands and droplets.
    if (i < field.n.y) {
        let h = field.time.w;
        let base = vec3i(floor(p / h));
        var sep = vec3f(0.0);
        var mean_v = vec3f(0.0);
        var mean_d = vec3f(0.0);
        var press = vec3f(0.0);
        var rho = 0.0;
        var count = 0.0;
        let t = field.n.w;
        for (var z = -1; z <= 1; z++) {
            for (var y = -1; y <= 1; y++) {
                for (var x = -1; x <= 1; x++) {
                    let c = cell_hash(base + vec3i(x, y, z));
                    let start = table[t + c];
                    let n = min(table[c], 12u);
                    for (var k = 0u; k < n; k++) {
                        let j = sorted[start + k];
                        if (j == i) { continue; }
                        let d = pos[j].xyz - p;
                        let r2 = dot(d, d);
                        if (r2 >= h * h || r2 < 1e-12) { continue; }
                        let r = sqrt(r2);
                        let q = 1.0 - r / h;
                        sep -= d / r * q * q;
                        mean_v += vel[j].xyz;
                        mean_d += d;
                        press += d / r * q * q;
                        rho += q * q;
                        count += 1.0;
                    }
                }
            }
        }
        if (count > 0.0) {
            acc += (mean_v / count - v) * (field.boids.x + field.sph.z);
            acc += mean_d / count * field.boids.y;
            acc += sep * field.boids.z;
            let excess = clamp(rho / max(field.sph.x, 0.1) - 1.0, -0.6, 3.0);
            acc -= press * field.sph.y * excess;
        }
    }

    // The volume: its density gradient pushes out of crowded regions and
    // its mean velocity lends far particles a shared heading.
    let uvw = vol_uvw(p);
    if (all(uvw > vec3f(0.0)) && all(uvw < vec3f(1.0))) {
        let g = textureSampleLevel(grad_tex, vsmp, uvw, 0.0).xyz;
        acc -= g * field.sph.w;
        if (i >= field.n.y && field.boids.x > 0.0) {
            let mean = textureSampleLevel(density_tex, vsmp, uvw, 0.0).yzw;
            acc += (mean - v) * field.boids.x * 0.5;
        }
    }

    if (field.shock.w != 0.0) {
        let d = p - field.shock.xyz;
        let r = length(d) + 1e-3;
        acc += d / r * field.shock.w / (0.2 + r * r);
    }
    acc.y -= field.phys.x;
    v += acc * dt;
    v *= 1.0 / (1.0 + field.phys.w * dt);
    if (field.boids.w > 0.0) {
        let speed = length(v);
        if (speed > field.boids.w) { v *= field.boids.w / speed; }
    }
    p += v * dt;
    if (p.y < field.phys.y) {
        p.y = field.phys.y;
        v.y = abs(v.y) * field.phys.z;
    }
    // Exact loops: over the last share of the period every particle is
    // eased onto its state at the loop's start, a share of the remaining
    // gap each step, so it lands there exactly as the period closes.
    let period = field.time.z;
    if (field.loopv.z > 0.5 && period > 0.0) {
        let cyc = field.time.x - field.loopv.x;
        let r = cyc - period * floor(cyc / period + 1e-4);
        let p0 = start[i];
        let v0 = start[field.n.x + i];
        if (r < 1e-3 * period) {
            p = p0.xyz;
            v = v0.xyz;
            age = v0.w;
        } else {
            let window = field.loopv.y * period;
            let left = period - r;
            if (left < window) {
                let ramp = smoothstep(window, 0.0, left);
                let a = clamp(dt / (left + dt), 0.0, 1.0) * ramp;
                p = mix(p, p0.xyz, a);
                v = mix(v, v0.xyz, a);
            }
        }
    }
    pos[i] = vec4f(p, pos[i].w);
    vel[i] = vec4f(v, age);
    if (u32(field.goal.x + 0.5) == 3u && field.layer2.z > 0.5) {
        // Keep the picture's colour, live, on every particle it bore.
        let c = textureSampleLevel(layer_tex, vsmp, field.rect.xy + home[i].xy * field.rect.zw, 0.0).rgb;
        home_b[i].w = bitcast<f32>(pack4x8unorm(vec4f(sqrt(max(c, vec3f(0.0))), 1.0)));
    }
}
