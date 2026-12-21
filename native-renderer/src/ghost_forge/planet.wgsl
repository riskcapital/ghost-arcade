// Planet: a world traced per pixel into the forge's HDR target, with its
// depth and motion, so the forge's optics (bloom, streak, dispersion, focus,
// temporal AA and the resolution governor) finish it like any other scene.
// One unit is one planet radius. The frame uniform (FRAME_PRELUDE) supplies
// the camera; `pl` everything about the world.

struct Planet {
    center: vec4f,       // xyz, radius
    spin: vec4f,         // spin angle, axial tilt, cloud drift angle, family
    sun: vec4f,          // direction to the sun, radiance
    sun_color: vec4f,    // rgb, sun disc in the sky (0..1)
    look: vec4f,         // emission, outer glow, star density, nebula
    land: vec4f,         // rgb, shoreline intensity
    shore: vec4f,        // rgb, shoreline width
    ocean: vec4f,        // rgb, ocean gloss
    cloud: vec4f,        // rgb, coverage
    cloud2: vec4f,       // thickness, storms, cloud shadow, lightning
    atmo: vec4f,         // rgb multiplier, thickness (planet radii)
    atmo2: vec4f,        // glow, aurora strength, city lights, Milky Way
    aurora: vec4f,       // rgb, curtain height
    city: vec4f,         // rgb, music swell
    ring: vec4f,         // inner, outer, opacity (0: none), detail
    ring2: vec4f,        // rgb tint, music pulse
    moon0: vec4f,        // position, radius (0: none)
    moon1: vec4f,
    moon2: vec4f,
    moon_color: vec4f,   // rgb, flash age (s)
    nebula_a: vec4f,     // rgb, evolve cos
    nebula_b: vec4f,     // rgb, evolve sin
    clock: vec4f,        // aurora phase, twinkle base rad/s, loop-folded time, flash seed
    evolve: vec4f,       // cloud evolution offset xyz, storm swirl angle
};
@group(0) @binding(1) var<uniform> pl: Planet;


struct Out { @builtin(position) pos: vec4f };

@vertex
fn vs(@builtin(vertex_index) i: u32) -> Out {
    let x = f32((i << 1u) & 2u);
    let y = f32(i & 2u);
    var o: Out;
    o.pos = vec4f(x * 2.0 - 1.0, 1.0 - y * 2.0, 0.0, 1.0);
    return o;
}

struct G {
    @builtin(frag_depth) depth: f32,
    @location(0) color: vec4f,
    @location(1) velocity: vec2f,
};

const TAU: f32 = 6.28318530718;

// ---------------------------------------------------------------- noise

fn phash3(p: vec3i) -> f32 {
    var h = (bitcast<u32>(p.x) * 73856093u) ^ (bitcast<u32>(p.y) * 19349663u) ^ (bitcast<u32>(p.z) * 83492791u);
    h = (h ^ (h >> 16u)) * 0x7feb352du;
    h = (h ^ (h >> 15u)) * 0x846ca68bu;
    h = h ^ (h >> 16u);
    return f32(h) * 2.3283064e-10;
}

fn hash2(p: vec2f) -> vec2f {
    let q = vec2u(bitcast<u32>(i32(p.x)), bitcast<u32>(i32(p.y)));
    var h = q.x * 1597334677u ^ q.y * 3812015801u;
    h = (h ^ (h >> 16u)) * 0x7feb352du;
    let a = h ^ (h >> 15u);
    let b = (a * 0x846ca68bu) ^ (a >> 13u);
    return vec2f(f32(a), f32(b)) * 2.3283064e-10;
}

// Value noise, quintic, 0..1: a tiling 64^3 volume baked once (planet.rs
// `noise_volume`, 4 texels a lattice cell), read with one filtered fetch.
@group(0) @binding(2) var noise_tex: texture_3d<f32>;
@group(0) @binding(3) var noise_samp: sampler;

fn vnoise(p: vec3f) -> f32 {
    return textureSampleLevel(noise_tex, noise_samp, p * (1.0 / 16.0), 0.0).r;
}

const OCT: mat3x3f = mat3x3f(
    vec3f(0.00, 1.60, 1.20),
    vec3f(-1.60, 0.72, -0.96),
    vec3f(-1.20, -0.96, 1.28),
);

fn pfbm(p0: vec3f, octaves: i32) -> f32 {
    var p = p0;
    var v = 0.0;
    var a = 0.5;
    for (var i = 0; i < octaves; i++) {
        v += a * vnoise(p);
        p = OCT * p * 1.02;
        a *= 0.5;
    }
    return v;
}

fn ridged(p0: vec3f, octaves: i32) -> f32 {
    var p = p0;
    var v = 0.0;
    var a = 0.5;
    for (var i = 0; i < octaves; i++) {
        let n = 1.0 - abs(vnoise(p) * 2.0 - 1.0);
        v += a * n * n;
        p = OCT * p * 1.02;
        a *= 0.5;
    }
    return v;
}

// ---------------------------------------------------------------- frames

fn rot_y(v: vec3f, a: f32) -> vec3f {
    let c = cos(a);
    let s = sin(a);
    return vec3f(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
}

fn rot_z(v: vec3f, a: f32) -> vec3f {
    let c = cos(a);
    let s = sin(a);
    return vec3f(c * v.x - s * v.y, s * v.x + c * v.y, v.z);
}

// World direction into the planet's tilted frame (no spin): the ring plane
// and the poles live here.
fn to_axis(v: vec3f) -> vec3f { return rot_z(v, -pl.spin.y); }
fn from_axis(v: vec3f) -> vec3f { return rot_z(v, pl.spin.y); }
// Into the turning surface.
fn to_surface(v: vec3f) -> vec3f { return rot_y(to_axis(v), pl.spin.x); }
fn from_surface(v: vec3f) -> vec3f { return from_axis(rot_y(v, -pl.spin.x)); }

fn ray_sphere(ro: vec3f, rd: vec3f, c: vec3f, r: f32) -> vec2f {
    let oc = ro - c;
    let b = dot(oc, rd);
    let h = b * b - (dot(oc, oc) - r * r);
    if (h < 0.0) { return vec2f(-1.0); }
    let s = sqrt(h);
    return vec2f(-b - s, -b + s);
}

// Soft shadow of a sphere (centre c, radius r) over a point p lit from `l`.
fn sphere_shadow(p: vec3f, l: vec3f, c: vec3f, r: f32, soft: f32) -> f32 {
    let oc = c - p;
    let along = dot(oc, l);
    if (along <= 0.0) { return 1.0; }
    let d = sqrt(max(dot(oc, oc) - along * along, 0.0));
    // The sun's disc widens the penumbra with distance.
    let pen = r * soft + along * 0.012;
    return smoothstep(r - pen, r + pen, d);
}

// ---------------------------------------------------------------- the world

fn family() -> u32 { return u32(pl.spin.w + 0.5); }

// Continents: a warped field whose 0.5 crossing is the coast.
fn continent(q: vec3f) -> f32 {
    let w = vec3f(pfbm(q * 1.3 + 7.1, 3), pfbm(q * 1.3 + 3.7, 3), pfbm(q * 1.3 + 1.9, 3));
    return pfbm(q * 2.1 + (w - 0.5) * 1.1, 5);
}

struct Surface {
    albedo: vec3f,
    height: f32,      // for the bump
    water: f32,       // 0..1 open water (specular)
    glow: vec3f,      // self-lit (lava)
    city: f32,        // night lights where people live
    coast: f32,       // distance to the coastline in the continent field
};

fn earth(q: vec3f) -> Surface {
    var s: Surface;
    let c = continent(q);
    let land = smoothstep(0.495, 0.51, c);
    let lat = abs(q.y);
    let mountains = ridged(q * 5.5 + 2.3, 4);
    let wet = pfbm(q * 3.0 + 11.0, 3);
    // Biomes: user green, desert in the dry subtropics, tundra, snow.
    let desert = smoothstep(0.38, 0.62, wet) * (1.0 - smoothstep(0.15, 0.45, abs(lat - 0.3)));
    var ground = pl.land.rgb * (0.5 + 0.8 * pfbm(q * 12.0, 5));
    ground = mix(ground, vec3f(0.55, 0.40, 0.22) * (0.8 + 0.4 * wet), desert * 0.85);
    ground = mix(ground, vec3f(0.30, 0.27, 0.22), smoothstep(0.55, 0.85, mountains) * 0.55);
    ground = mix(ground, vec3f(0.42, 0.40, 0.33), smoothstep(0.55, 0.72, lat));
    let shallow = smoothstep(0.42, 0.5, c);
    let ocean = mix(pl.ocean.rgb * 0.3, pl.ocean.rgb * 1.3 + vec3f(0.0, 0.04, 0.03), shallow * shallow * shallow);
    let ice = smoothstep(0.80 - 0.05 * pfbm(q * 6.0, 2), 0.88, lat);
    s.albedo = mix(mix(ocean, ground, land), vec3f(0.86, 0.9, 0.95), ice);
    s.height = land * (0.4 + mountains * 0.9) * (1.0 - ice * 0.5);
    s.water = (1.0 - land) * (1.0 - ice);
    s.glow = vec3f(0.0);
    // Cities: clustered along coasts and plains, never on ice or peaks.
    let coast = 1.0 - smoothstep(0.0, 0.06, abs(c - 0.505));
    let towns = smoothstep(0.62, 0.9, pfbm(q * 38.0, 3)) + 0.6 * smoothstep(0.7, 0.95, vnoise(q * 140.0));
    s.coast = abs(c - 0.505);
    s.city = land * (1.0 - ice) * (1.0 - desert * 0.7) * (0.35 + 0.65 * coast) * (1.0 - smoothstep(0.4, 0.8, mountains)) * towns;
    return s;
}

fn mars(q: vec3f) -> Surface {
    var s: Surface;
    let base = pfbm(q * 3.2, 5);
    let craters = ridged(q * 7.0 + 4.1, 4);
    let rust = vec3f(0.52, 0.16, 0.05);
    let iron = vec3f(0.20, 0.06, 0.03);
    let dust = vec3f(0.70, 0.38, 0.20);
    var col = mix(iron, rust, smoothstep(0.32, 0.68, base));
    col = mix(col, dust, smoothstep(0.55, 0.85, base + pfbm(q * 14.0, 3) * 0.2) * 0.5);
    // A great canyon scar along the equator.
    let scar = 1.0 - smoothstep(0.0, 0.035, abs(q.y + 0.08 * sin(atan2(q.z, q.x) * 2.0) - 0.05)) ;
    let scar_mask = smoothstep(-0.2, 0.4, sin(atan2(q.z, q.x)));
    col = mix(col, iron * 0.7, scar * scar_mask * 0.8);
    let lat = abs(q.y);
    let cap = smoothstep(0.84 - 0.04 * pfbm(q * 8.0, 2), 0.9, lat);
    s.albedo = mix(col * (0.8 + 0.4 * craters), vec3f(0.92, 0.88, 0.84), cap);
    s.height = (base - 0.5) * 1.2 + craters * 0.7 - scar * scar_mask * 0.8;
    s.water = cap * 0.4;
    s.glow = vec3f(0.0);
    s.city = 0.0;
    s.coast = 1.0;
    return s;
}

// Gas giants: zonal bands whose edges roll into eddies, warped by shear.
fn bands(q: vec3f, warm: vec3f, pale: vec3f, dark: vec3f, freq: f32, storm: f32) -> vec3f {
    let shear = pfbm(vec3f(q.x * 2.0, q.y * 14.0, q.z * 2.0) + pl.evolve.xyz * 0.6, 4);
    let lat = q.y + (shear - 0.5) * 0.09;
    let sig = sin(lat * freq + pfbm(q * 3.0, 3) * 1.4);
    var col = mix(dark, warm, smoothstep(-0.6, 0.6, sig) * smoothstep(-0.6, 0.6, sig));
    col = mix(col, pale, smoothstep(0.55, 0.95, sig) * 0.6);
    let fine = pfbm(vec3f(q.x * 9.0, q.y * 40.0, q.z * 9.0) + pl.evolve.xyz, 3);
    col *= (0.72 + 0.45 * fine) * 0.75;
    // The great storm: an oval vortex at southern mid latitude.
    let lon = atan2(q.z, q.x);
    let d = vec2f(atan2(sin(lon - 1.2), cos(lon - 1.2)) * 0.55, (q.y + 0.33) * 2.2);
    let r = length(d);
    let swirl = exp(-r * r * 22.0);
    let spiral = 0.5 + 0.5 * sin(atan2(d.y, d.x) * 2.0 + r * 30.0 - pl.evolve.w * 3.0);
    col = mix(col, vec3f(0.70, 0.24, 0.13) * (0.8 + 0.4 * spiral), swirl * storm);
    return col;
}

fn jupiter(q: vec3f) -> Surface {
    var s: Surface;
    s.albedo = bands(q, vec3f(0.72, 0.46, 0.22), vec3f(0.86, 0.80, 0.66), vec3f(0.24, 0.11, 0.05), 15.0, 1.0);
    s.height = 0.0;
    s.water = 0.0;
    s.glow = vec3f(0.0);
    s.city = 0.0;
    s.coast = 1.0;
    return s;
}

fn saturn(q: vec3f) -> Surface {
    var s: Surface;
    s.albedo = bands(q, vec3f(0.72, 0.52, 0.24), vec3f(0.86, 0.76, 0.52), vec3f(0.40, 0.28, 0.13), 11.0, 0.0);
    // The hexagon at the north pole.
    let h = vec2f(q.x, q.z);
    let a = atan2(h.y, h.x);
    let hex = length(h) * cos(3.14159 / 6.0) / cos((a - floor(a / 1.0472 + 0.5) * 1.0472));
    s.albedo = mix(s.albedo, vec3f(0.45, 0.48, 0.50), (1.0 - smoothstep(0.0, 0.03, abs(hex - 0.32))) * step(0.0, q.y) * 0.6);
    s.height = 0.0;
    s.water = 0.0;
    s.glow = vec3f(0.0);
    s.city = 0.0;
    s.coast = 1.0;
    return s;
}

// Ember: a basalt crust split by lava rivers that glow on the night side.
fn ember(q: vec3f) -> Surface {
    var s: Surface;
    let crust = pfbm(q * 3.5, 5);
    let veins = ridged(q * 4.0 + pl.evolve.xyz * 0.15, 5);
    let lava = smoothstep(0.55, 0.8, veins) * smoothstep(0.35, 0.6, crust);
    let seas = smoothstep(0.62, 0.7, pfbm(q * 1.6 + 5.0, 4));
    let molten = max(lava, seas);
    s.albedo = mix(vec3f(0.06, 0.05, 0.05) * (0.7 + 0.6 * crust), vec3f(0.25, 0.06, 0.02), molten);
    s.height = crust * 0.8 - molten * 0.6;
    s.water = seas * 0.3;
    let heat = pow(molten, 1.5) * (0.6 + 0.4 * vnoise(q * 30.0 + pl.evolve.xyz));
    s.glow = mix(vec3f(1.0, 0.18, 0.02), vec3f(1.0, 0.7, 0.28), heat * heat) * heat * (4.0 - 2.5 * seas);
    s.city = 0.0;
    s.coast = 1.0;
    return s;
}

// Glacier: an ice moon of blue crevasses and white plains.
fn glacier(q: vec3f) -> Surface {
    var s: Surface;
    let plains = pfbm(q * 2.5, 5);
    let cracks = ridged(q * 3.2 + 9.0, 5);
    let crev = smoothstep(0.62, 0.86, cracks);
    var col = mix(vec3f(0.5, 0.62, 0.74), vec3f(0.78, 0.84, 0.9), smoothstep(0.35, 0.7, plains));
    col = mix(col, vec3f(0.04, 0.22, 0.5), crev * 0.9);
    s.albedo = col;
    s.height = plains * 0.6 - crev * 0.6;
    s.water = 0.55 * (1.0 - crev);
    s.glow = vec3f(0.05, 0.35, 0.8) * crev * 0.25;
    s.city = 0.0;
    s.coast = 1.0;
    return s;
}

fn surface(q: vec3f) -> Surface {
    switch (family()) {
        case 1u: { return mars(q); }
        case 2u: { return jupiter(q); }
        case 3u: { return saturn(q); }
        case 4u: { return ember(q); }
        case 5u: { return glacier(q); }
        default: { return earth(q); }
    }
}

// A cheap height for the bump only (the low octaves carry the relief).
fn bump_height(q: vec3f) -> f32 {
    switch (family()) {
        case 0u: { return smoothstep(0.48, 0.53, pfbm(q * 2.1, 3)) * (0.3 + ridged(q * 5.5 + 2.3, 2)); }
        case 1u: { return pfbm(q * 3.2, 3) + ridged(q * 7.0 + 4.1, 2) * 0.6; }
        case 4u: { return pfbm(q * 3.5, 3) - smoothstep(0.55, 0.8, ridged(q * 4.0, 2)) * 0.5; }
        case 5u: { return pfbm(q * 2.5, 3) - smoothstep(0.62, 0.86, ridged(q * 3.2 + 9.0, 2)) * 0.5; }
        default: { return 0.0; }
    }
}

fn bumped(q: vec3f) -> vec3f {
    let f = family();
    if (f == 2u || f == 3u) { return q; }
    let helper = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(q.y) > 0.9);
    let t = normalize(cross(q, helper));
    let b = cross(q, t);
    let e = 0.006;
    let h0 = bump_height(q);
    let dx = (bump_height(normalize(q + t * e)) - h0) / e;
    let dy = (bump_height(normalize(q + b * e)) - h0) / e;
    let k = select(0.035, 0.045, f == 1u);
    return normalize(q - (t * dx + b * dy) * k);
}

// ---------------------------------------------------------------- clouds

// Storm cells: points in the surface frame that wind the clouds round them.
fn storm_warp(q: vec3f) -> vec3f {
    var p = q;
    let strength = pl.cloud2.y;
    if (strength <= 0.001) { return p; }
    for (var i = 0; i < 3; i++) {
        let fi = f32(i);
        let lat = select(0.32, -0.28, i == 1) + 0.12 * fi * select(1.0, -1.0, i == 2);
        let lon = fi * 2.3 + 0.7;
        let c = vec3f(cos(lat) * cos(lon), sin(lat), cos(lat) * sin(lon));
        let d = dot(p, c);
        if (d < 0.88) { continue; }
        let r = sqrt(max(1.0 - d * d, 0.0));
        let hemi = select(1.0, -1.0, lat < 0.0);
        // Falls to nothing before the cell's edge, so no seam.
        let a = hemi * strength * 7.0 * exp(-r * 9.0) * (1.0 - smoothstep(0.3, 0.47, r)) * (1.0 + 0.2 * sin(pl.evolve.w + fi));
        // Rotate p about c by a.
        let ca = cos(a);
        let sa = sin(a);
        p = p * ca + cross(c, p) * sa + c * dot(c, p) * (1.0 - ca);
    }
    return p;
}

// Cloud cover (0..1) at a direction in the surface frame.
fn cloud_cover(q_surface: vec3f, detail: i32) -> f32 {
    let coverage = pl.cloud.w;
    if (coverage <= 0.001) { return 0.0; }
    // The weather drifts against the ground, faster at the equator.
    let q = rot_y(q_surface, pl.spin.z * (1.0 + 0.35 * (1.0 - q_surface.y * q_surface.y)));
    let w = storm_warp(q);
    let f = family();
    var stretch = vec3f(1.0);
    if (f == 2u || f == 3u) { stretch = vec3f(0.6, 4.0, 0.6); }
    let p = w * stretch * 3.0 + pl.evolve.xyz;
    if (detail <= 3) {
        // Shadow and self-shadow taps: the broad shapes only.
        let t = 0.70 - coverage * 0.38;
        return smoothstep(t, t + 0.2, pfbm(p, 3));
    }
    let warp = vec3f(pfbm(p * 1.4 + 3.3, 2), pfbm(p * 1.4 + 8.1, 2), pfbm(p * 1.4 + 5.7, 2)) - 0.5;
    var n = pfbm(p + warp * 0.9, detail);
    // Wispy streaks along the flow.
    n += 0.12 * (ridged(vec3f(p.x * 2.0, p.y * 5.0, p.z * 2.0) + warp, 3) - 0.35);
    // Fine erosion at the edges.
    n -= 0.08 * pfbm(p * 7.0 + warp * 2.0, 2);
    let t = 0.66 - coverage * 0.38;
    return smoothstep(t, t + 0.13, n);
}

// ---------------------------------------------------------------- atmosphere

fn family_air() -> f32 {
    switch (family()) {
        case 1u: { return 0.45; }
        case 2u, 3u: { return 0.4; }
        case 4u: { return 0.6; }
        case 5u: { return 0.3; }
        default: { return 0.55; }
    }
}

fn family_tint() -> vec3f {
    switch (family()) {
        case 1u: { return vec3f(0.85, 0.55, 0.38); }
        case 2u: { return vec3f(0.75, 0.70, 0.62); }
        case 3u: { return vec3f(0.85, 0.78, 0.58); }
        case 4u: { return vec3f(1.0, 0.42, 0.18); }
        case 5u: { return vec3f(0.45, 0.72, 1.0); }
        default: { return vec3f(0.22, 0.48, 1.0); }
    }
}

// Single scattering through the shell from t0 to t1: (inscatter, transmittance).
struct Scatter { light: vec3f, trans: vec3f };

fn scatter(ro: vec3f, rd: vec3f, t0: f32, t1: f32, sun: vec3f, c: vec3f, r: f32) -> Scatter {
    var out: Scatter;
    out.light = vec3f(0.0);
    out.trans = vec3f(1.0);
    let h_atmo = max(pl.atmo.w, 0.001) * r;
    let span = t1 - t0;
    if (span <= 0.0) { return out; }
    let tint = family_tint() * pl.atmo.rgb;
    // Rayleigh-like: the tint scatters; Mie: a warm forward glow.
    let beta_r = tint * (1.4 * family_air() / h_atmo);
    let beta_m = vec3f(0.4 / h_atmo);
    let hr = h_atmo * 0.3;
    let hm = h_atmo * 0.12;
    let mu = dot(rd, sun);
    let phase_r = 0.75 * (1.0 + mu * mu);
    let g = 0.76;
    let phase_m = 1.5 * (1.0 - g * g) / (2.0 + g * g) * (1.0 + mu * mu) / pow(1.0 + g * g - 2.0 * g * mu, 1.5);
    const STEPS: i32 = 10;
    let ds = span / f32(STEPS);
    var od_r = 0.0;
    var od_m = 0.0;
    var sum_r = vec3f(0.0);
    var sum_m = vec3f(0.0);
    for (var i = 0; i < STEPS; i++) {
        let p = ro + rd * (t0 + (f32(i) + 0.5) * ds);
        let h = max(length(p - c) - r, 0.0);
        let dr = exp(-h / hr) * ds;
        let dm = exp(-h / hm) * ds;
        od_r += dr;
        od_m += dm;
        // Toward the sun: the shell's chord from here, weighted by height.
        let up = normalize(p - c);
        let cos_z = dot(up, sun);
        let chord = 1.0 / (max(cos_z, 0.0) + 0.12 * exp(-6.0 * max(cos_z, 0.0)) + 0.02);
        let lr = exp(-h / hr) * hr * chord;
        let lm = exp(-h / hm) * hm * chord;
        // The night side: the planet's own shadow (soft over the terminator).
        let lit = smoothstep(-0.18, 0.06, cos_z + 0.08 * h / h_atmo);
        let tau = beta_r * (od_r + lr) + beta_m * 1.1 * (od_m + lm);
        let att = exp(-tau) * lit;
        sum_r += att * dr;
        sum_m += att * dm;
    }
    out.light = (sum_r * beta_r * phase_r + sum_m * beta_m * phase_m * 0.35);
    out.trans = exp(-(beta_r * od_r + beta_m * 1.1 * od_m));
    return out;
}

// Sunlight reaching a surface point whose up is `up`: reddened by the air.
fn sun_transmit(up: vec3f, sun: vec3f) -> vec3f {
    let h_atmo = max(pl.atmo.w, 0.001);
    let tint = family_tint() * pl.atmo.rgb;
    let cos_z = dot(up, sun);
    let chord = 1.0 / (max(cos_z, 0.0) + 0.12 * exp(-6.0 * max(cos_z, 0.0)) + 0.02);
    let depth = min(h_atmo * 0.3 * chord, 4.0 * h_atmo);
    return exp(-tint * (1.4 * family_air() / h_atmo) * depth - vec3f(0.4 / h_atmo) * min(h_atmo * 0.12 * chord, 4.0 * h_atmo));
}

// ---------------------------------------------------------------- rings

fn ring_density(rr: f32, detail: f32) -> f32 {
    let inner = pl.ring.x;
    let outer = max(pl.ring.y, inner + 0.01);
    if (rr < inner || rr > outer) { return 0.0; }
    let t = (rr - inner) / (outer - inner);
    var d = smoothstep(0.0, 0.04, t) * (1.0 - smoothstep(0.16, 0.2, t)) * 0.3;
    d += smoothstep(0.16, 0.22, t) * (1.0 - smoothstep(0.46, 0.52, t)) * 0.95;
    d *= 1.0 - (smoothstep(0.49, 0.52, t) * (1.0 - smoothstep(0.55, 0.58, t))) * 0.93;
    d += smoothstep(0.52, 0.58, t) * (1.0 - smoothstep(0.86, 0.92, t)) * 0.62;
    d *= 1.0 - (smoothstep(0.775, 0.78, t) * (1.0 - smoothstep(0.795, 0.79, t))) * 0.85;
    d *= smoothstep(0.0, 0.04, t) * (1.0 - smoothstep(0.92, 1.0, t));
    let micro = pfbm(vec3f(t * 90.0, 0.5, 0.5), 3) * 0.6 + pfbm(vec3f(t * 260.0 + 7.0, 1.5, 0.5), 2) * 0.4 - 0.5;
    d *= 1.0 + micro * 0.55 * detail;
    d *= 0.85 + 0.15 * (0.5 + 0.5 * sin(t * 420.0)) * detail;
    return clamp(d, 0.0, 1.0);
}

fn ring_color(rr: f32) -> vec3f {
    let t = clamp((rr - pl.ring.x) / max(pl.ring.y - pl.ring.x, 0.01), 0.0, 1.0);
    var col = mix(vec3f(0.45, 0.40, 0.33), vec3f(0.95, 0.84, 0.62), smoothstep(0.0, 0.25, t));
    col = mix(col, vec3f(0.72, 0.68, 0.60), smoothstep(0.55, 0.95, t));
    return col * pl.ring2.rgb;
}

// Where the ray from a world point toward the sun crosses the ring plane.
fn ring_shadow(p: vec3f, sun: vec3f) -> f32 {
    if (pl.ring.z <= 0.001) { return 1.0; }
    let c = pl.center.xyz;
    let lp = to_axis(p - c);
    let ls = to_axis(sun);
    if (abs(ls.y) < 1e-4) { return 1.0; }
    let t = -lp.y / ls.y;
    if (t <= 0.0) { return 1.0; }
    let hit = lp + ls * t;
    let d = ring_density(length(hit.xz) / pl.center.w, 0.6);
    return 1.0 - d * pl.ring.z * 0.85;
}

// ---------------------------------------------------------------- sky

fn blackbody(t: f32) -> vec3f {
    // t: 0 cool red .. 1 hot blue-white.
    return mix(mix(vec3f(1.0, 0.55, 0.32), vec3f(1.0, 0.93, 0.84), smoothstep(0.0, 0.5, t)), vec3f(0.68, 0.8, 1.0), smoothstep(0.55, 1.0, t));
}

// Stars on a cube of cells, each a point spread no smaller than a pixel.
fn star_layer(d: vec3f, res: f32, chance: f32, gain: f32, px: f32) -> vec3f {
    let a = abs(d);
    var uv: vec2f;
    var face: f32;
    if (a.x >= a.y && a.x >= a.z) { uv = d.yz / a.x; face = select(0.0, 1.0, d.x < 0.0); }
    else if (a.y >= a.z) { uv = d.xz / a.y; face = select(2.0, 3.0, d.y < 0.0); }
    else { uv = d.xy / a.z; face = select(4.0, 5.0, d.z < 0.0); }
    let g = (uv * 0.5 + 0.5) * res;
    let cell = floor(g);
    let h = hash2(cell + vec2f(face * 977.0, face * 613.0 + res));
    if (h.x > chance) { return vec3f(0.0); }
    let pos = cell + 0.18 + 0.64 * hash2(cell + 31.7 + face);
    // Back to a direction for an angular distance.
    let st = pos / res * 2.0 - 1.0;
    var sd: vec3f;
    switch (u32(face)) {
        case 0u: { sd = vec3f(1.0, st.x, st.y); }
        case 1u: { sd = vec3f(-1.0, st.x, st.y); }
        case 2u: { sd = vec3f(st.x, 1.0, st.y); }
        case 3u: { sd = vec3f(st.x, -1.0, st.y); }
        case 4u: { sd = vec3f(st.x, st.y, 1.0); }
        default: { sd = vec3f(st.x, st.y, -1.0); }
    }
    let ang = length(cross(d, normalize(sd)));
    let sigma = px * 0.75;
    let b = pow(h.y, 10.0) * 40.0 + 0.6;
    let tw_rate = pl.clock.y * (1.0 + floor(h.x / chance * 3.0));
    let twinkle = 1.0 + 0.3 * sin(pl.clock.z * tw_rate + h.y * 40.0) * smoothstep(8.0, 30.0, b);
    return blackbody(fract(h.y * 7.31)) * b * gain * twinkle * exp(-ang * ang / (2.0 * sigma * sigma));
}

fn sky(d: vec3f, px: f32) -> vec3f {
    let density = pl.look.z;
    var col = vec3f(0.0);
    // The Milky Way: a band of dust lanes and unresolved stars.
    let gal_n = normalize(vec3f(0.45, 0.85, 0.30));
    let off = dot(d, gal_n);
    let band = exp(-off * off * 14.0);
    let milky = pl.atmo2.w;
    if (band > 0.01 && milky > 0.001) {
        let n = pfbm(d * 6.0, 4);
        let lanes = smoothstep(0.42, 0.62, pfbm(d * 11.0 + 3.0, 4));
        let core = exp(-pow(dot(d, normalize(vec3f(0.8, -0.35, 0.48))) - 1.0, 2.0) * 3.0);
        col += mix(vec3f(0.5, 0.58, 0.85), vec3f(0.95, 0.7, 0.45), core) * band * band * pow(n, 2.0) * (1.0 - lanes * 0.9) * 0.05 * milky * (1.0 + core * 2.0);
    }
    // Nebula: two coloured gases woven by a slow warp.
    let neb = pl.look.w;
    if (neb > 0.001) {
        let e = vec3f(pl.nebula_a.w, pl.nebula_b.w, 0.0) * 0.35;
        let w = vec3f(pfbm(d * 1.7 + e + 1.3, 3), pfbm(d * 1.7 + e + 7.1, 3), pfbm(d * 1.7 - e + 4.2, 3));
        let p = d * 2.2 + (w - 0.5) * 1.6;
        let gas = pfbm(p, 5);
        let fil = ridged(p * 1.8 + 2.0, 3);
        let mask = smoothstep(0.5, 0.9, gas);
        let a = pl.nebula_a.rgb * mask * mask * mask;
        let b = pl.nebula_b.rgb * pow(smoothstep(0.45, 0.95, fil), 3.0) * smoothstep(0.42, 0.8, gas);
        let dark = 1.0 - smoothstep(0.5, 0.7, pfbm(p * 3.0 + 9.0, 3)) * 0.8;
        col += (a * 0.16 + b * 0.12) * neb * dark;
    }
    if (density > 0.001) {
        let dense = 0.08 * density * (1.0 + band * 1.5);
        col += star_layer(d, 280.0, min(dense, 0.6), 0.05, px);
        col += star_layer(d, 70.0, min(0.12 * density, 0.6), 0.14, px);
    }
    // The sun itself, when it is in the sky.
    let sd = pl.sun_color.w;
    if (sd > 0.001) {
        let mu = dot(d, pl.sun.xyz);
        let ang = acos(clamp(mu, -1.0, 1.0));
        let disc = 1.0 - smoothstep(0.0075, 0.0085, ang);
        let limb = sqrt(max(1.0 - ang / 0.0085, 0.0));
        let corona = exp(-ang * 70.0) * 0.5 + exp(-ang * 14.0) * 0.012;
        col += pl.sun_color.rgb * pl.sun.w * sd * (disc * (0.6 + 0.4 * limb) * 220.0 + corona * 6.0);
    }
    return col;
}

// ---------------------------------------------------------------- aurora

fn aurora(ro: vec3f, rd: vec3f, t0: f32, t1: f32, c: vec3f, r: f32) -> vec3f {
    let strength = pl.atmo2.y * (1.0 + 1.6 * pl.ring2.w + 0.6 * pl.city.w);
    if (strength <= 0.001 || t1 <= t0) { return vec3f(0.0); }
    var acc = vec3f(0.0);
    const STEPS: i32 = 8;
    let ds = (t1 - t0) / f32(STEPS);
    let top = pl.aurora.w * r;
    for (var i = 0; i < STEPS; i++) {
        let p = ro + rd * (t0 + (f32(i) + 0.5) * ds);
        let lp = to_axis(p - c);
        let h = length(lp) - r;
        if (h < 0.0 || h > top) { continue; }
        let n = lp / (r + h);
        let lat = abs(n.y);
        let oval = exp(-pow((lat - 0.88) * 14.0, 2.0));
        if (oval < 0.02) { continue; }
        let lon = atan2(n.z, n.x);
        let curtain = ridged(vec3f(lon * 3.0, pl.clock.x * 0.6, lat * 18.0), 3);
        let folds = 0.5 + 0.5 * sin(lon * 9.0 + pl.clock.x + vnoise(vec3f(lon * 4.0, pl.clock.x, 0.0)) * 4.0);
        let fall = exp(-h / (top * 0.35));
        let tip = mix(vec3f(1.0, 0.2, 0.55), pl.aurora.rgb, smoothstep(0.0, 0.5, fall));
        acc += tip * curtain * curtain * folds * oval * fall * ds;
    }
    return acc * strength * 9.0 / r;
}

// ---------------------------------------------------------------- moons

fn moon_surface(q: vec3f, seed: f32) -> vec3f {
    let base = pfbm(q * 3.0 + seed, 4);
    let craters = smoothstep(0.55, 0.9, ridged(q * 6.0 + seed * 3.0, 3));
    let maria = smoothstep(0.5, 0.62, pfbm(q * 1.4 + seed * 7.0, 3));
    return pl.moon_color.rgb * (0.55 + 0.5 * base) * (1.0 - maria * 0.45) * (1.0 - craters * 0.25);
}

struct Hit { t: f32, color: vec3f };

fn moon(ro: vec3f, rd: vec3f, m: vec4f, sun: vec3f, seed: f32) -> Hit {
    var h: Hit;
    h.t = -1.0;
    if (m.w <= 0.0) { return h; }
    let s = ray_sphere(ro, rd, m.xyz, m.w);
    if (s.x <= 0.0) { return h; }
    let p = ro + rd * s.x;
    let n = normalize(p - m.xyz);
    let alb = moon_surface(n, seed);
    let lit = max(dot(n, sun), 0.0) * sphere_shadow(p, sun, pl.center.xyz, pl.center.w, 0.02);
    // Earthshine: the planet's light on the moon's night side.
    let shine = max(dot(n, normalize(pl.center.xyz - m.xyz)), 0.0) * 0.012;
    h.t = s.x;
    h.color = alb * (pl.sun_color.rgb * pl.sun.w * lit + family_tint() * shine);
    return h;
}

// ---------------------------------------------------------------- frame

fn world_depth_velocity(p: vec3f) -> vec3f {
    let cur = frame.view_proj * vec4f(p, 1.0);
    let prev = frame.prev_view_proj * vec4f(p, 1.0);
    let v = (cur.xy / cur.w - prev.xy / prev.w) * vec2f(0.5, -0.5);
    return vec3f(clamp(cur.z / cur.w, 0.0, 1.0), v);
}

@fragment
fn fs(in: Out) -> G {
    let size = frame.cam_params.yz;
    let ndc = vec2f(in.pos.x / size.x * 2.0 - 1.0, 1.0 - in.pos.y / size.y * 2.0);
    let near = frame.inv_view_proj * vec4f(ndc, 0.0, 1.0);
    let far = frame.inv_view_proj * vec4f(ndc, 1.0, 1.0);
    let ro = frame.cam_pos.xyz;
    let rd = normalize(far.xyz / far.w - near.xyz / near.w);
    // One pixel's angle, for stars that never alias.
    let px = 2.0 / (frame.proj[1][1] * size.y);

    let c = pl.center.xyz;
    let r = pl.center.w;
    let sun = pl.sun.xyz;
    let sun_rad = pl.sun_color.rgb * pl.sun.w;
    let r_atmo = r * (1.0 + pl.atmo.w);
    let r_cloud = r * (1.0 + min(0.012, pl.atmo.w * 0.4 + 0.004));
    let tp = ray_sphere(ro, rd, c, r);
    let ta = ray_sphere(ro, rd, c, r_atmo);
    let hit_planet = tp.x > 0.0;
    let swell = pl.city.w;
    let pulse = pl.ring2.w;

    var col = vec3f(0.0);
    var depth_t = -1.0;
    var hit_p = ro + rd * 1.0e4;

    if (!hit_planet) {
        col = sky(rd, px);
    } else {
        let p = ro + rd * tp.x;
        let n = normalize(p - c);
        let q = to_surface(n);
        let s = surface(q);
        let nb = from_surface(bumped(q));
        let mu = dot(n, sun);
        let v = -rd;
        // Light at the ground: reddened by the air, shaded by cloud, ring and moons.
        var light = sun_rad * sun_transmit(n, sun);
        let qs = normalize(q + to_surface(sun) * 0.03);
        let shade = 1.0 - cloud_cover(qs, 3) * pl.cloud2.z * min(pl.cloud2.x * 0.45, 1.0);
        light *= shade * ring_shadow(p, sun);
        light *= sphere_shadow(p, sun, pl.moon0.xyz, pl.moon0.w, 0.15) * sphere_shadow(p, sun, pl.moon1.xyz, pl.moon1.w, 0.15) * sphere_shadow(p, sun, pl.moon2.xyz, pl.moon2.w, 0.15);
        // Soft terminator: light wraps a little round the limb.
        let wrap = smoothstep(-0.12, 0.25, dot(nb, sun) + 0.08) * max(dot(nb, sun) * 0.85 + 0.15, 0.0);
        var surf = s.albedo * light * wrap;
        // Sky fill from the lit atmosphere.
        let day = smoothstep(-0.25, 0.2, mu);
        surf += s.albedo * family_tint() * pl.atmo.rgb * 0.04 * day * pl.sun.w;
        // Water: a sun glint that widens toward the limb.
        if (s.water > 0.001) {
            let gloss = pl.ocean.w;
            let rough = mix(0.35, 0.06, gloss) * (0.8 + 0.4 * vnoise(q * 60.0));
            let hv = normalize(sun + v);
            let nh = max(dot(n, hv), 0.0);
            let a2 = rough * rough * rough * rough;
            let dn = nh * nh * (a2 - 1.0) + 1.0;
            let ggx = a2 / (3.14159 * dn * dn);
            let fres = 0.02 + 0.98 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
            surf += light * s.water * ggx * fres * max(mu, 0.0) * 0.9;
            // The sky's reflection near the limb.
            surf += family_tint() * pl.atmo.rgb * s.water * fres * 0.06 * day * pl.sun.w;
        }
        // Night side: cities, lava and the old self-emission.
        let night = 1.0 - smoothstep(-0.12, 0.08, mu);
        let cover_here = cloud_cover(q, 3);
        surf += pl.city.rgb * s.city * night * pl.atmo2.z * (0.85 + 0.3 * swell) * (1.0 - cover_here * 0.75) * 1.6;
        surf += s.glow * (0.35 + 0.65 * night) * max(pl.look.x, 0.05) * (1.0 + 0.5 * swell);
        surf += s.albedo * pl.look.x * 0.06;
        // Shoreline: a glowing line on every coast (Earth).
        if (family() == 0u && pl.land.w > 0.001) {
            let ring = smoothstep(max(pl.shore.w, 0.001) * 0.22, 0.0, s.coast);
            surf += pl.shore.rgb * ring * pl.land.w * (0.04 + 0.16 * night);
        }
        col = surf;
        depth_t = tp.x;
        hit_p = p;
    }

    // Clouds on their shell: parallax over the ground, thicker toward the limb.
    let tc = ray_sphere(ro, rd, c, r_cloud);
    if (pl.cloud.w > 0.001 && tc.x > 0.0) {
        let pc = ro + rd * tc.x;
        let nc = normalize(pc - c);
        let qc = to_surface(nc);
        let cover = cloud_cover(qc, 6);
        if (cover > 0.002) {
            let mu = dot(nc, sun);
            let view = max(dot(nc, -rd), 0.05);
            let alpha = clamp(1.0 - exp(-cover * cover * pl.cloud2.x * 1.1 / view), 0.0, 1.0);
            // Self shadow: thicker cloud toward the sun darkens this one.
            let toward = cloud_cover(normalize(qc + to_surface(sun) * 0.02), 3);
            let self_shadow = exp(-toward * pl.cloud2.x * 0.9);
            let powder = 1.0 - exp(-cover * 4.0);
            let wrap = smoothstep(-0.15, 0.3, mu) * (max(mu, 0.0) * 0.8 + 0.2);
            let silver = pow(max(dot(rd, sun), 0.0), 8.0) * 2.0;
            var lit = pl.cloud.rgb * sun_rad * sun_transmit(nc, sun) * (wrap * mix(1.0, self_shadow, 0.7) * (0.55 + 0.45 * powder) + silver * smoothstep(-0.1, 0.1, mu));
            lit *= ring_shadow(pc, sun);
            lit += pl.cloud.rgb * family_tint() * pl.atmo.rgb * 0.05 * smoothstep(-0.25, 0.2, mu) * pl.sun.w;
            // Lightning: storms flash from inside on the music's hits.
            let lightning = pl.cloud2.w;
            if (lightning > 0.001) {
                let age = pl.moon_color.w;
                let flash = exp(-age * 9.0) * (0.6 + 0.4 * sin(age * 90.0));
                let cell = floor(qc * 6.0);
                let pick = phash3(vec3i(cell) + vec3i(i32(pl.clock.w) * 7, 3, 1));
                let here = step(0.86, pick) * smoothstep(0.4, 0.9, cover);
                let glow = here * flash * (1.0 - smoothstep(0.0, 0.35, length(fract(qc * 6.0) - 0.5)));
                lit += vec3f(0.65, 0.75, 1.0) * glow * lightning * 30.0 * (0.4 + 0.6 * (1.0 - smoothstep(-0.1, 0.1, mu)));
            }
            col = mix(col, lit, alpha);
            if (!hit_planet && alpha > 0.5) {
                depth_t = tc.x;
                hit_p = pc;
            }
        }
    }

    // Rings: in front of the planet, or over the sky.
    if (pl.ring.z > 0.001) {
        let lro = to_axis(ro - c);
        let lrd = to_axis(rd);
        if (abs(lrd.y) > 1e-5) {
            let t = -lro.y / lrd.y;
            if (t > 0.0 && (!hit_planet || t < tp.x)) {
                let hp = lro + lrd * t;
                let rr = length(hp.xz) / r;
                let dens = ring_density(rr, pl.ring.w);
                if (dens > 0.001) {
                    let wp = ro + rd * t;
                    let shadow = sphere_shadow(wp, sun, c, r, 0.01);
                    let fwd = pow(max(dot(rd, sun), 0.0), 6.0);
                    let lit_side = select(0.55, 1.0, sign(to_axis(sun).y) == sign(lro.y));
                    let sparkle = step(0.9985, phash3(vec3i(floor(hp * 900.0)))) * 3.0 * (0.5 + pulse);
                    let rc = ring_color(rr) * sun_rad * (shadow * (lit_side * 0.9 + fwd * 2.5) + 0.015) + vec3f(sparkle * shadow * 0.05);
                    let a = dens * pl.ring.z;
                    col = mix(col, rc, a);
                    if (a > 0.5 && (depth_t < 0.0 || t < depth_t)) {
                        depth_t = t;
                        hit_p = wp;
                    }
                }
            }
        }
    }

    // Air: the planet's limb, its sunsets, and the glow round its night side.
    if (ta.x > -1.0 && ta.y > 0.0 && pl.atmo.w > 0.0005) {
        let t0 = max(ta.x, 0.0);
        let t1 = select(ta.y, tp.x, hit_planet);
        let sc = scatter(ro, rd, t0, t1, sun, c, r);
        let glow = pl.atmo2.x * (1.0 + 0.45 * swell + 0.6 * pulse);
        col = col * sc.trans + sc.light * sun_rad * glow;
        col += aurora(ro, rd, t0, select(ta.y, tp.x, hit_planet), c, r);
    }

    // Moons, nearest first: each hides what lies behind it.
    let m0 = moon(ro, rd, pl.moon0, sun, 1.0);
    let m1 = moon(ro, rd, pl.moon1, sun, 2.0);
    let m2 = moon(ro, rd, pl.moon2, sun, 3.0);
    let ms = array<Hit, 3>(m0, m1, m2);
    for (var i = 0; i < 3; i++) {
        let m = ms[i];
        if (m.t > 0.0 && (depth_t < 0.0 || m.t < depth_t)) {
            col = m.color;
            depth_t = m.t;
            hit_p = ro + rd * m.t;
        }
    }

    // Outer glow: a luminous halo beyond the air.
    if (pl.look.y > 0.0001) {
        let oc = c - ro;
        let along = max(dot(oc, rd), 0.0);
        let d = length(ro + rd * along - c);
        let halo = 1.0 - smoothstep(r, r * 3.0, d);
        col += family_tint() * pl.atmo.rgb * pow(halo, 2.5) * pl.look.y * 0.5 * (1.0 + 0.5 * pulse);
    }

    var g: G;
    if (depth_t > 0.0) {
        let dv = world_depth_velocity(hit_p);
        g.depth = dv.x;
        g.velocity = dv.yz;
    } else {
        let dv = world_depth_velocity(ro + rd * 150.0);
        g.depth = 1.0;
        g.velocity = dv.yz;
    }
    g.color = vec4f(max(col, vec3f(0.0)), 1.0);
    return g;
}
