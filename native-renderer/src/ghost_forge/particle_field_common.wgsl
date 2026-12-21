// Particle field: the parameters every pass reads, hashing, a gradient
// noise with analytic derivatives (for a divergence-free flow), the cosine
// palette and the volume lookups that light dense clouds as matter.

struct Field {
    n: vec4u,          // particles, neighbour-grid end, frame, grid table size
    r_splat: vec4u,    // splat [start, end), sphere [start, end)
    r_mesh: vec4u,     // mesh [start, end), wire [start, end)
    r_soft: vec4u,     // soft [start, end), connector [start, end)
    time: vec4f,       // time, dt, loop period, neighbour cell size
    vol_min: vec4f,    // volume corner xyz, voxel size
    vol_par: vec4f,    // resolution, density per particle, extinction, ao strength
    curl: vec4f,       // amplitude, frequency, evolution rate, second octave
    drift: vec4f,      // noise domain travel xyz per s, flow response
    swirl: vec4f,      // axis xyz, strength
    swirl_c: vec4f,    // centre xyz, radial pull
    atoms: vec4f,      // nucleus count, pull, orbit rate, first shell radius
    atoms2: vec4f,     // shells, shell thickness, nucleus ball radius, cloud share
    boids: vec4f,      // align, cohesion, separation, max speed
    sph: vec4f,        // rest neighbours, pressure, viscosity, volume pressure
    phys: vec4f,       // gravity, floor y, bounce, damping
    goal: vec4f,       // mode, seek, morph (skeleton: thickness), spread (skeleton: topology)
    goal2: vec4f,     // seek damping, turn (skeleton: presence 0), breath, (skeleton: presence 1)
    emit: vec4f,       // mode (4 = on the target in bursts), life min, life max, radius
    emit_c: vec4f,     // centre xyz (mode 4: x = burst gate), speed
    pal_a: vec4f,      // palette a, driver
    pal_b: vec4f,      // palette b, driver scale
    pal_c: vec4f,      // palette c, image share
    pal_d: vec4f,      // palette d, hue travel
    look: vec4f,       // spark share, spark gain, albedo gain, ambient gain
    look2: vec4f,      // splat opacity, splat thickness m, size boost, surfaceness
    look3: vec4f,      // phase g, rim, glow gain, sparkle
    sphere: vec4f,     // metal, rough, coat, mode
    sphere2: vec4f,    // ior, absorption, emissive, trace steps
    mesh: vec4f,       // metal, rough, mode, spin
    mesh2: vec4f,      // scale, stretch, emissive, glass tint
    wire: vec4f,       // width px, shape, gain, scale
    conn: vec4f,       // radius, max links, width px, gain
    soft: vec4f,       // size, depth fade m, opacity, noise scale
    soft2: vec4f,      // emission, scatter, unused, unused
    shock: vec4f,      // origin xyz, strength
    audio: vec4f,      // swell, pulse, glide, level
    layer: vec4f,      // picture plane centre xyz, width
    layer2: vec4f,     // height, relief, picture on, hold
    extra: vec4f,      // sphere trace distance, glass shadow transmission, core intensity, core count
    extra2: vec4f,     // core colour rgb, core size
    loopv: vec4f,      // loop start time, blend share of the period, on, spark tint
    rect: vec4f,       // the picture's uv rect in its frame (x, y, w, h)
    deformation: vec4f, // family, amplitude, frequency, speed
    ramp0: vec4f,      // stop A (display rgb), mode (0 cosine palette)
    ramp1: vec4f,      // stop B, palette travel a second
    ramp2: vec4f,      // stop C, random hue saturation
    ramp3: vec4f,      // stop D, random hue value
    ramp4: vec4f,      // saturation, brightness, hue travel a second, colour over grey
    ramp5: vec4f,      // groups, unused x3
    spin: vec4f,       // inner rate, outer rate, outer radius, shimmer m
    wells: vec4f,      // count, orbit rate, core radius, vortex
    wells2: vec4f,     // pull, chaos, velocity clamp, music drive
    chase: vec4f,      // strength, speed, pulses a turn, about (0 axis, 1 wells)
    link_a: vec4f,     // near colour (premultiplied), near share of the reach
    link_b: vec4f,     // far colour (premultiplied), on
    ink: vec4f,        // emitters: age fade colour (linear), fade share
    ink2: vec4f,       // emitters: wind force xyz, music shimmer
    ink3: vec4f,       // emitters: puff size at death (x spawn size), life fade on, vortex reach m (0 = swirl), puff edge falloff (0 = 3.2)
    ink4: vec4f,       // emitters: count, spawn jitter m, respawn share this frame (a hit), second octave frequency (0 = 2.13)
    tunnel: vec4f,     // flythrough: slabs (0 off), slab spacing m, travel into the slab m, stroke length m
    tunnel2: vec4f,    // flythrough: stroke steps, travel speed m/s, unused x2
    nuclei: array<vec4f, 48>,
};

/// A copy of a particle placed down the flythrough, and how much of it shows.
struct Placed { p: vec4f, fade: f32 };

/// Copies drawn of each grain: slabs x stroke steps (1 without a tunnel).
fn tunnel_copies() -> u32 {
    if (field.tunnel.x < 0.5) { return 1u; }
    return u32(field.tunnel.x + 0.5) * max(u32(field.tunnel2.x + 0.5), 1u);
}

/// Copy `c` of a particle at `p` (its slab, then its step along a stroke):
/// slab k sits (k + 0.5) spacings down -z less the travel, so as the travel
/// wraps each slab lands where the one behind it was. The stack fades in at
/// the far end and out past the lens, as the old tunnel did.
fn tunnel_place(p: vec4f, c: u32) -> Placed {
    if (field.tunnel.x < 0.5) { return Placed(p, 1.0); }
    let slabs = u32(field.tunnel.x + 0.5);
    let steps = max(u32(field.tunnel2.x + 0.5), 1u);
    let gap = field.tunnel.y;
    let k = c % slabs;
    let s = c / slabs;
    let d = (f32(k) + 0.5) * gap - field.tunnel.z;
    var q = p.xyz - vec3f(0.0, 0.0, d);
    var fade = 1.0;
    if (steps > 1u) {
        // A stroke trails into the tunnel and thins toward its tail.
        let u = f32(s) / f32(steps - 1u);
        q.z -= u * field.tunnel.w;
        fade = 1.0 - 0.65 * u;
    }
    let t = clamp((field.layer.z - q.z + 0.5 * gap) / (f32(slabs) * gap), 0.0, 1.0);
    fade *= smoothstep(0.0, 0.15, t) * (1.0 - smoothstep(0.85, 1.0, t));
    return Placed(vec4f(q, p.w), fade);
}

/// Where well `k` is at time `t`: the orbits braid round the centre, every
/// rate a whole harmonic of the loop.
fn well_center(k: u32, t: f32) -> vec3f {
    let wells = max(1.0, min(8.0, floor(field.wells.x)));
    let period = field.time.z;
    let wf = f32(k);
    let phase = wf / wells * 6.2831853;
    let ring = mix(0.28, 0.88, fract(wf * 0.37 + 0.17));
    let w = lf(field.wells.y, period);
    let o = w * t;
    let wob = sin(lf(field.wells.y * 0.73, period) * t + phase * 1.9) * 0.25;
    let local = vec3f(
        cos(o + phase) * ring,
        sin(lf(field.wells.y * 0.41, period) * t + phase * 2.3) * 0.34,
        sin(lf(field.wells.y * 1.13, period) * t + phase + wob) * ring);
    return field.swirl_c.xyz + local;
}

/// A nucleus: the caller's, or an orbiting well's centre (radius 1).
fn nucleus_at(k: u32) -> vec4f {
    if (field.wells.x > 0.5) { return vec4f(well_center(k, field.time.x), 1.0); }
    return field.nuclei[k];
}

/// The glow chase: pulses running round the swirl axis or round each well.
fn chase_at(p: vec3f) -> f32 {
    if (field.chase.x <= 0.0) { return 1.0; }
    var d = p - field.swirl_c.xyz;
    if (field.chase.w > 0.5 && field.wells.x > 0.5) {
        let n = u32(clamp(field.wells.x, 1.0, 8.0));
        var best = 1e9;
        for (var k = 0u; k < n; k++) {
            let q = p - well_center(k, field.time.x);
            let r2 = dot(q, q);
            if (r2 < best) { best = r2; d = q; }
        }
    }
    let a = atan2(d.z, d.x);
    let r = length(d.xz);
    let w = lf(field.chase.y, field.time.z) * field.time.x;
    let wave = 0.5 + 0.5 * cos(max(1.0, round(field.chase.z)) * a - w + r * 2.0);
    return 1.0 + field.chase.x * pow(wave, 10.0);
}

fn pcg(v: u32) -> u32 {
    let s = v * 747796405u + 2891336453u;
    let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
    return (w >> 22u) ^ w;
}
fn rnd(seed: u32) -> f32 { return f32(pcg(seed) >> 8u) * (1.0 / 16777216.0); }
fn seed_u(seed: f32) -> u32 { return u32(seed * 16777215.0); }

fn ghash(p: vec3i) -> vec3f {
    let n = bitcast<vec3u>(p) * vec3u(1597334673u, 3812015801u, 2798796415u);
    let h = pcg(n.x ^ n.y ^ n.z);
    let a = vec3u(h, h * 48271u, h * 69621u);
    return vec3f(a >> vec3u(8u)) * (2.0 / 16777216.0) - 1.0;
}

/// Gradient noise and its gradient: (value, d/dx, d/dy, d/dz).
fn gnoise(x: vec3f) -> vec4f {
    let i = vec3i(floor(x));
    let f = fract(x);
    let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    let du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
    let ga = ghash(i);
    let gb = ghash(i + vec3i(1, 0, 0));
    let gc = ghash(i + vec3i(0, 1, 0));
    let gd = ghash(i + vec3i(1, 1, 0));
    let ge = ghash(i + vec3i(0, 0, 1));
    let gf = ghash(i + vec3i(1, 0, 1));
    let gg = ghash(i + vec3i(0, 1, 1));
    let gh = ghash(i + vec3i(1, 1, 1));
    let va = dot(ga, f);
    let vb = dot(gb, f - vec3f(1.0, 0.0, 0.0));
    let vc = dot(gc, f - vec3f(0.0, 1.0, 0.0));
    let vd = dot(gd, f - vec3f(1.0, 1.0, 0.0));
    let ve = dot(ge, f - vec3f(0.0, 0.0, 1.0));
    let vf = dot(gf, f - vec3f(1.0, 0.0, 1.0));
    let vg = dot(gg, f - vec3f(0.0, 1.0, 1.0));
    let vh = dot(gh, f - vec3f(1.0, 1.0, 1.0));
    let k1 = vb - va;
    let k2 = vc - va;
    let k3 = ve - va;
    let k4 = va - vb - vc + vd;
    let k5 = va - vc - ve + vg;
    let k6 = va - vb - ve + vf;
    let k7 = -va + vb + vc - vd + ve - vf - vg + vh;
    let value = va + u.x * k1 + u.y * k2 + u.z * k3 + u.x * u.y * k4 + u.y * u.z * k5 + u.z * u.x * k6 + u.x * u.y * u.z * k7;
    let g = ga + u.x * (gb - ga) + u.y * (gc - ga) + u.z * (ge - ga)
        + u.x * u.y * (ga - gb - gc + gd) + u.y * u.z * (ga - gc - ge + gg) + u.z * u.x * (ga - gb - ge + gf)
        + u.x * u.y * u.z * (-ga + gb + gc - gd + ge - gf - gg + gh)
        + du * vec3f(
            k1 + u.y * k4 + u.z * k6 + u.y * u.z * k7,
            k2 + u.z * k5 + u.x * k4 + u.z * u.x * k7,
            k3 + u.x * k6 + u.y * k5 + u.x * u.y * k7);
    return vec4f(value, g);
}

/// A divergence-free flow: the cross product of two noise gradients
/// (the field is tangent to both noises' level sets, so it neither
/// gathers nor thins the particles it carries). The domain travels round a
/// circle, so with a loop period the flow returns exactly.
fn flow_field(p: vec3f) -> vec3f {
    let t = field.time.x;
    let period = field.time.z;
    let w = lf(field.curl.z, period);
    let orbit = vec3f(cos(w * t), sin(w * t), cos(w * t + 1.3)) * 1.7;
    let q = p * field.curl.y + orbit + field.drift.xyz * sin(lf(0.05, period) * t) * 4.0;
    let a = gnoise(q);
    let b = gnoise(q + vec3f(31.4, 17.9, -9.2));
    var v = cross(a.yzw, b.yzw);
    if (field.curl.w > 0.0) {
        let q2 = q * select(2.13, field.ink4.w, field.ink4.w > 0.0) + vec3f(5.1, -3.3, 8.7);
        let c = gnoise(q2);
        let d = gnoise(q2 + vec3f(-12.7, 41.3, 3.9));
        v += cross(c.yzw, d.yzw) * field.curl.w;
    }
    return v * field.curl.x;
}

/// An emitted particle's life (s): the same draw the step respawns it by.
fn life_of(s: u32) -> f32 {
    return max(mix(field.emit.y, field.emit.z, rnd(s ^ 0x51ed270bu)), 0.05);
}

/// Emitters: the share of its life a particle has lived (0 when immortal).
fn life_t(s: u32, age: f32) -> f32 {
    if (field.emit.x < 0.5) { return 0.0; }
    return clamp(age / life_of(s), 0.0, 1.0);
}

fn palette(t: f32) -> vec3f {
    return max(field.pal_a.xyz + field.pal_b.xyz * cos(6.2831853 * (field.pal_c.xyz * t + field.pal_d.xyz)), vec3f(0.0));
}

fn unpack_color(bits: f32) -> vec3f {
    let c = unpack4x8unorm(bitcast<u32>(bits)).rgb;
    return c * c;
}

/// Volume coordinates (0..1) of a world point.
fn vol_uvw(p: vec3f) -> vec3f {
    return (p - field.vol_min.xyz) / (field.vol_min.w * field.vol_par.x);
}

