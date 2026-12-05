//! Ferro Lake: the hybrid path-traced lighting tier (hardware ray query).
//!
//! Scene: a procedural basalt basin and sea stacks (one BLAS, ~1M
//! triangles, vertex normals), neon tubes in the same BLAS, a liquid-metal
//! lake traced analytically (a sum of waves, Newton steps from y = 0) and a
//! morphing glass metaball form (SDF, marched only inside its bounding
//! sphere) with hero-wavelength spectral dispersion.
//!
//! Frame, at an internal resolution, upscaled temporally to the output:
//! 1. primary: the specular chain (lake mirror, glass) to the first diffuse
//!    vertex; writes position, normal, modulation, emission;
//! 2. ReSTIR DI over the neon segments: 8 candidates, temporal reuse;
//! 3. photons: sun photons through the lake and the glass, splatted into a
//!    screen caustic buffer on receivers the camera sees;
//! 4. shade: spatial reuse (4 neighbours), shadow rays for neon and sun,
//!    1/4-rate cosine GI rays, the caustic buffer; demodulated irradiance;
//! 5. temporal accumulation then three a-trous iterations (normal,
//!    position and luminance edge stops);
//! 6. froxel haze 160x90x64: ray-query sun visibility per froxel, four
//!    scattering octaves, neon in-scatter; integrated front to back;
//! 7. compose (CoC into alpha), Gaussian-weighted TAA upscale with
//!    variance clipping, then the cinema optics.

use wgpu::util::DeviceExt;

use super::camera::{Camera, Mat4, Vec3, inverse, normalize};
use super::gbuffer::FrameTargets;
use super::optics::Optics;
use super::{FrameUniforms, OpticsSettings, PostKit};

const WG: u32 = 8;
const FROXELS: (u32, u32, u32) = (160, 90, 64);
const PHOTONS: u32 = 1 << 16;
const CAUSTIC_SCALE: f32 = 1024.0;

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct PtUniforms {
    view_proj: Mat4,
    inv_view_proj: Mat4,
    prev_view_proj: Mat4,
    cam: [f32; 4],
    res: [f32; 4],
    jitter: [f32; 4],
    sun: [f32; 4],
    sun_color: [f32; 4],
    lens: [f32; 4],
    misc: [f32; 4],
    fog: [f32; 4],
    hero: [f32; 4],
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct Segment {
    a: [f32; 4],
    b: [f32; 4],
    color: [f32; 4],
}

/// What a Ferro Lake frame needs from the caller.
#[derive(Clone, Copy)]
pub(crate) struct FerroFrame {
    pub(crate) camera: Camera,
    pub(crate) prev_camera: Camera,
    pub(crate) time: f32,
    pub(crate) optics: OpticsSettings,
}

// ---------------------------------------------------------------- geometry

fn hash2(x: f32, z: f32) -> f32 {
    let h = (x * 127.1 + z * 311.7).sin() * 43_758.547;
    h - h.floor()
}

fn noise2(x: f32, z: f32) -> f32 {
    let (ix, iz) = (x.floor(), z.floor());
    let (fx, fz) = (x - ix, z - iz);
    let (ux, uz) = (fx * fx * (3.0 - 2.0 * fx), fz * fz * (3.0 - 2.0 * fz));
    let a = hash2(ix, iz);
    let b = hash2(ix + 1.0, iz);
    let c = hash2(ix, iz + 1.0);
    let d = hash2(ix + 1.0, iz + 1.0);
    a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz
}

fn ridged(x: f32, z: f32, octaves: u32) -> f32 {
    let (mut sum, mut amp, mut freq, mut norm) = (0.0, 0.5, 1.0, 0.0);
    for i in 0..octaves {
        let n = 1.0 - (noise2(x * freq + i as f32 * 17.3, z * freq - i as f32 * 9.1) * 2.0 - 1.0).abs();
        sum += n * n * amp;
        norm += amp;
        amp *= 0.5;
        freq *= 2.03;
    }
    sum / norm
}

fn fbm2(x: f32, z: f32, octaves: u32) -> f32 {
    let (mut sum, mut amp, mut freq, mut norm) = (0.0, 0.5, 1.0, 0.0);
    for i in 0..octaves {
        sum += noise2(x * freq + i as f32 * 5.7, z * freq + i as f32 * 3.1) * amp;
        norm += amp;
        amp *= 0.5;
        freq *= 2.1;
    }
    sum / norm
}

fn smax(a: f32, b: f32, k: f32) -> f32 {
    let h = (0.5 + 0.5 * (a - b) / k).clamp(0.0, 1.0);
    b + (a - b) * h + k * h * (1.0 - h)
}

/// The basin: a floor under the lake, a rock shelf under the camera, basalt
/// walls left and right, a low far range with a saddle where the sun sets,
/// and sea stacks in the sun's path.
fn terrain_height(x: f32, z: f32) -> f32 {
    let mut h = -2.0 + fbm2(x * 0.05, z * 0.05, 3) * 0.6;
    // Foreground shelf: wet basalt slabs stepping down into the lake.
    let slab = ridged(x * 0.22 + 0.3 * z * 0.1, z * 0.5, 5);
    let blocks = (fbm2(x * 0.9, z * 0.9, 2) * 3.0).fract();
    let shelf = (z - 4.6) * 0.16 + 0.1 + (slab - 0.45) * 0.8 + (blocks - 0.5).abs() * 0.18 + (ridged(x * 2.4, z * 2.4, 3) - 0.5) * 0.14;
    h = smax(h, shelf, 0.4);
    // Side walls: steep, fluted, ridged tops.
    let flute = |x: f32, z: f32| ridged(x * 0.08, z * 0.6, 4);
    let left = (-x - 16.0 - (fbm2(z * 0.04, 1.3, 3) - 0.5) * 10.0) * 2.4 + flute(x, z) * 6.0;
    let left = left.min(26.0 + ridged(x * 0.04, z * 0.04, 5) * 22.0);
    h = smax(h, left, 1.5);
    let right = (x - 20.0 - (fbm2(z * 0.05, 7.1, 3) - 0.5) * 12.0) * 2.0 + flute(x + 40.0, z) * 5.0;
    let right = right.min(18.0 + ridged(x * 0.05 + 3.0, z * 0.05, 5) * 20.0);
    h = smax(h, right, 1.5);
    // Far range: high to the sides, a low saddle around the sun.
    let saddle = 1.0 - (-(x + 10.0).powi(2) / 4000.0).exp() * 0.85;
    let far = (-z - 150.0) * 0.9 + ridged(x * 0.025, z * 0.025, 6) * 55.0 * saddle;
    let far = far.min(4.0 + ridged(x * 0.02 + 7.0, z * 0.02, 6) * 70.0 * saddle);
    h = smax(h, far, 3.0);
    // Sea stacks in the sun's path: basalt spires with fluted flanks.
    for &(sx, sz, height, radius) in &[(-9.0f32, -62.0f32, 24.0f32, 4.2f32), (-15.5, -70.0, 15.0, 3.4), (-4.0, -80.0, 11.0, 3.0), (-21.0, -54.0, 8.0, 2.6)] {
        let r = ((x - sx).powi(2) + (z - sz).powi(2)).sqrt();
        let angle = (z - sz).atan2(x - sx);
        let flutes = 1.0 + 0.12 * (angle * 7.0 + r * 0.6).sin() + 0.08 * (fbm2(x * 0.5, z * 0.5, 3) - 0.5);
        let t = (1.0 - r / (radius * flutes)).max(0.0);
        let stack = -2.0 + height * t.powf(0.45) * (0.85 + 0.3 * ridged(x * 0.3, z * 0.3, 3));
        h = h.max(stack);
    }
    h
}

/// A grid dense near the camera, sparse at the horizon.
fn terrain_mesh(verts: &mut Vec<[f32; 4]>, normals: &mut Vec<[f32; 4]>, indices: &mut Vec<u32>) {
    let (nx, nz) = (900usize, 720usize);
    let warp = |u: f32| u.signum() * u.abs().powf(1.7);
    let xs: Vec<f32> = (0..=nx).map(|i| 0.6 + 200.0 * warp(i as f32 / nx as f32 * 2.0 - 1.0)).collect();
    let zs: Vec<f32> = (0..=nz)
        .map(|j| {
            let u = j as f32 / nz as f32;
            // 0..1 maps 22 m behind the camera to 290 m in front.
            let t = u.powf(1.8);
            32.0 - t * 330.0
        })
        .collect();
    let base = verts.len() as u32;
    for &z in &zs {
        for &x in &xs {
            let y = terrain_height(x, z);
            let e = 0.05f32.max((x.abs() + (z - 10.0).abs()) * 0.002);
            let dx = terrain_height(x + e, z) - terrain_height(x - e, z);
            let dz = terrain_height(x, z + e) - terrain_height(x, z - e);
            let n = normalize([-dx, 2.0 * e, -dz]);
            verts.push([x, y, z, 0.0]);
            normals.push([n[0], n[1], n[2], 0.0]);
        }
    }
    let row = (nx + 1) as u32;
    for j in 0..nz as u32 {
        for i in 0..nx as u32 {
            let a = base + j * row + i;
            indices.extend_from_slice(&[a, a + 1, a + row, a + 1, a + row + 1, a + row]);
        }
    }
}

/// A tube swept along `points`, material id `tube + 1` in `vert.w`.
fn tube_mesh(points: &[Vec3], radius: f32, tube: u32, verts: &mut Vec<[f32; 4]>, normals: &mut Vec<[f32; 4]>, indices: &mut Vec<u32>) {
    let sides = 12u32;
    let base = verts.len() as u32;
    for (i, p) in points.iter().enumerate() {
        let next = points[(i + 1).min(points.len() - 1)];
        let prev = points[i.saturating_sub(1)];
        let t = normalize([next[0] - prev[0], next[1] - prev[1], next[2] - prev[2]]);
        let up = if t[1].abs() > 0.9 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] };
        let b = normalize(super::camera::cross(t, up));
        let nrm = super::camera::cross(b, t);
        for s in 0..sides {
            let a = s as f32 / sides as f32 * std::f32::consts::TAU;
            let d: Vec3 = std::array::from_fn(|k| b[k] * a.cos() + nrm[k] * a.sin());
            verts.push([p[0] + d[0] * radius, p[1] + d[1] * radius, p[2] + d[2] * radius, (tube + 1) as f32]);
            normals.push([d[0], d[1], d[2], 0.0]);
        }
    }
    for i in 0..points.len() as u32 - 1 {
        for s in 0..sides {
            let a = base + i * sides + s;
            let b = base + i * sides + (s + 1) % sides;
            indices.extend_from_slice(&[a, a + sides, b, b, a + sides, b + sides]);
        }
    }
}

struct Tube {
    points: Vec<Vec3>,
    radius: f32,
    color: [f32; 3],
    intensity: f32,
}

fn neon_tubes() -> Vec<Tube> {
    let ring = |c: Vec3, r: f32, yaw: f32, n: usize| -> Vec<Vec3> {
        (0..=n)
            .map(|i| {
                let a = i as f32 / n as f32 * std::f32::consts::TAU;
                let (x, y) = (a.cos() * r, a.sin() * r);
                [c[0] + x * yaw.cos(), c[1] + y, c[2] + x * yaw.sin()]
            })
            .collect()
    };
    let stroke = |start: Vec3, len: f32, yaw: f32, wave: f32, n: usize| -> Vec<Vec3> {
        (0..=n)
            .map(|i| {
                let u = i as f32 / n as f32;
                let s = u * len;
                let y = start[1] + (u * 9.0).sin() * wave + (u * 23.0).sin() * wave * 0.25;
                [start[0] + s * yaw.cos(), y, start[2] + s * yaw.sin()]
            })
            .collect()
    };
    vec![
        Tube { points: ring([-7.5, -1.2, -26.0], 6.5, 0.35, 160), radius: 0.09, color: [1.0, 0.07, 0.42], intensity: 9.0 },
        Tube { points: ring([11.0, -3.0, -44.0], 9.5, -0.45, 200), radius: 0.12, color: [0.08, 0.62, 1.0], intensity: 8.0 },
        Tube { points: stroke([-16.0, 0.55, -17.0], 22.0, -0.12, 0.12, 120), radius: 0.045, color: [1.0, 0.38, 0.05], intensity: 11.0 },
        Tube { points: stroke([4.0, 0.9, -34.0], 26.0, 0.18, 0.2, 140), radius: 0.05, color: [0.55, 0.18, 1.0], intensity: 10.0 },
    ]
}

/// Light segments for ReSTIR: each tube's centreline in 16 pieces.
fn light_segments(tubes: &[Tube]) -> Vec<Segment> {
    let mut out = Vec::new();
    for tube in tubes {
        let pieces = 16;
        for k in 0..pieces {
            let i0 = k * (tube.points.len() - 1) / pieces;
            let i1 = (k + 1) * (tube.points.len() - 1) / pieces;
            let (a, b) = (tube.points[i0], tube.points[i1]);
            let c = tube.color.map(|v| v * tube.intensity);
            out.push(Segment { a: [a[0], a[1], a[2], tube.radius], b: [b[0], b[1], b[2], 0.0], color: [c[0], c[1], c[2], 0.0] });
        }
    }
    out
}

// ------------------------------------------------------------------ shaders

const COMMON: &str = r#"
enable wgpu_ray_query;

const PI: f32 = 3.14159265;
const FAR: f32 = 2000.0;
// The far range sits below the sun line: nothing past this shadows it.
const SUN_SHADOW_DISTANCE: f32 = 140.0;

struct Pt {
    view_proj: mat4x4f,
    inv_view_proj: mat4x4f,
    prev_view_proj: mat4x4f,
    cam: vec4f,       // position, time
    res: vec4f,       // internal w h, output w h
    jitter: vec4f,    // jitter x y (internal px), frame, history reset
    sun: vec4f,       // direction to the sun, cos of its angular radius
    sun_color: vec4f, // irradiance at normal incidence
    lens: vec4f,      // focus distance, focal length, f-stop, sensor width (m)
    misc: vec4f,      // segment count, GI rate, max CoC, photon power scale
    fog: vec4f,       // density, height scale, mist, anisotropy
    hero: vec4f,      // centre, bounding radius
};
struct Seg { a: vec4f, b: vec4f, color: vec4f };

@group(0) @binding(0) var<uniform> pt: Pt;
@group(0) @binding(1) var scene_as: acceleration_structure;
@group(0) @binding(2) var<storage, read> verts: array<vec4f>;
@group(0) @binding(3) var<storage, read> indices: array<u32>;
@group(0) @binding(4) var<storage, read> normals: array<vec4f>;
@group(0) @binding(5) var<storage, read> segs: array<Seg>;

var<private> seed: u32;
fn pcg(v: u32) -> u32 {
    let s = v * 747796405u + 2891336453u;
    let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
    return (w >> 22u) ^ w;
}
fn rnd() -> f32 { seed = pcg(seed); return f32(seed >> 8u) / 16777216.0; }
fn seed_pixel(p: vec2u, salt: u32) { seed = pcg(p.x * 9781u + pcg(p.y * 6271u + pcg(u32(pt.jitter.z) * 26699u + salt))); }

fn luminance(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }

fn hash3(p: vec3f) -> f32 {
    let q = fract(p * 0.3183099 + vec3f(0.1, 0.2, 0.3)) * 17.0;
    return fract(q.x * q.y * q.z * (q.x + q.y + q.z));
}
fn vnoise(p: vec3f) -> f32 {
    let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash3(i), hash3(i + vec3f(1.0, 0.0, 0.0)), u.x),
                   mix(hash3(i + vec3f(0.0, 1.0, 0.0)), hash3(i + vec3f(1.0, 1.0, 0.0)), u.x), u.y),
               mix(mix(hash3(i + vec3f(0.0, 0.0, 1.0)), hash3(i + vec3f(1.0, 0.0, 1.0)), u.x),
                   mix(hash3(i + vec3f(0.0, 1.0, 1.0)), hash3(i + vec3f(1.0, 1.0, 1.0)), u.x), u.y), u.z);
}
fn fbm(p: vec3f) -> f32 {
    var s = 0.0; var a = 0.5; var q = p;
    for (var i = 0; i < 4; i++) { s += a * vnoise(q); q = q * 2.03 + vec3f(1.7, 9.2, 3.1); a *= 0.5; }
    return s / 0.9375;
}
fn fbm2(p: vec3f) -> f32 { return (vnoise(p) * 0.5 + vnoise(p * 2.03 + vec3f(1.7, 9.2, 3.1)) * 0.25) / 0.75; }

fn basis(n: vec3f) -> mat3x3f {
    let s = select(-1.0, 1.0, n.z >= 0.0);
    let a = -1.0 / (s + n.z);
    let b = n.x * n.y * a;
    return mat3x3f(vec3f(1.0 + s * n.x * n.x * a, s * b, -s * n.x), vec3f(b, s + n.y * n.y * a, -n.y), n);
}
fn cosine_dir(n: vec3f) -> vec3f {
    let u = rnd(); let v = rnd();
    let r = sqrt(u); let phi = 2.0 * PI * v;
    return normalize(basis(n) * vec3f(r * cos(phi), r * sin(phi), sqrt(max(1.0 - u, 0.0))));
}

// ---- sky: dusk gradient, an afterglow band at the horizon, the sun
fn sky(d: vec3f) -> vec3f {
    let y = d.y;
    let h = max(y, 0.0);
    let zenith = vec3f(0.004, 0.007, 0.022);
    let mid = vec3f(0.06, 0.025, 0.07);
    let horizon = vec3f(1.1, 0.32, 0.12);
    let az = max(dot(normalize(d.xz + vec2f(1e-5)), normalize(pt.sun.xz)), 0.0);
    let warm = 0.08 + 0.92 * pow(az, 6.0);
    let cool_horizon = vec3f(0.07, 0.045, 0.11);
    var c = mix(mix(cool_horizon, horizon, warm), mid * (0.4 + 0.6 * warm), smoothstep(0.0, 0.14, h));
    c = mix(c, zenith, smoothstep(0.05, 0.45, h));
    let mu = max(dot(d, pt.sun.xyz), 0.0);
    c += vec3f(2.0, 0.75, 0.28) * pow(mu, 64.0) + vec3f(0.6, 0.22, 0.08) * pow(mu, 10.0) * 0.4;
    c += vec3f(0.8, 0.18, 0.34) * exp(-abs(y) * 40.0) * 0.35 * warm;
    if (y < 0.0) { c = mix(c, vec3f(0.02, 0.01, 0.014), smoothstep(0.0, 0.08, -y)); }
    return c;
}
fn sun_radiance(d: vec3f) -> vec3f {
    let solid = 2.0 * PI * (1.0 - pt.sun.w);
    return select(vec3f(0.0), pt.sun_color.rgb / solid, dot(d, pt.sun.xyz) >= pt.sun.w);
}
fn sky_ambient(n: vec3f) -> vec3f {
    return mix(vec3f(0.012, 0.009, 0.014), vec3f(0.035, 0.028, 0.06), n.y * 0.5 + 0.5);
}

// ---- lake: liquid metal, a sum of waves plus rings under the hero
fn lake_wave(p: vec2f) -> vec3f {
    let t = pt.cam.w;
    var h = 0.0; var g = vec2f(0.0);
    var amp = 0.028; var freq = 0.55;
    for (var i = 0; i < 7; i++) {
        let a = f32(i) * 2.399 + 0.6;
        let dir = vec2f(cos(a), sin(a));
        let ph = dot(dir, p) * freq + t * (0.8 + 0.35 * f32(i)) + f32(i) * 1.7;
        h += amp * sin(ph);
        g += amp * freq * cos(ph) * dir;
        amp *= 0.52; freq *= 1.62;
    }
    let q = p - pt.hero.xz;
    let r = length(q) + 1e-4;
    let ring_ph = r * 7.0 - t * 2.6;
    let ring_amp = 0.03 / (1.0 + r * 0.9) * exp(-r * 0.12);
    h += ring_amp * sin(ring_ph);
    g += ring_amp * 7.0 * cos(ring_ph) * q / r;
    return vec3f(h, g);
}
fn lake_hit(o: vec3f, d: vec3f, tmax: f32) -> f32 {
    if (d.y > -1e-4 || o.y < -0.3) { return -1.0; }
    var t = -o.y / d.y;
    if (t > tmax) { return -1.0; }
    for (var i = 0; i < 5; i++) {
        let p = o + d * t;
        let w = lake_wave(p.xz);
        let f = p.y - w.x;
        let df = d.y - dot(w.yz, d.xz);
        t -= f / min(df, -0.02);
    }
    return select(-1.0, t, t > 0.0 && t < tmax);
}
fn lake_normal(p: vec3f) -> vec3f {
    let w = lake_wave(p.xz);
    return normalize(vec3f(-w.y, 1.0, -w.z));
}

// ---- hero: smooth-union metaballs with a slow ripple
fn smin(a: f32, b: f32, k: f32) -> f32 {
    let h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
    return mix(b, a, h) - k * h * (1.0 - h);
}
fn hero_sdf(p: vec3f) -> f32 {
    let t = pt.cam.w * 0.55;
    let c = pt.hero.xyz;
    var d = 1e9;
    for (var i = 0; i < 6; i++) {
        let fi = f32(i);
        let o = vec3f(sin(t * (0.7 + fi * 0.13) + fi * 2.1) * 0.62,
                      sin(t * (0.9 + fi * 0.11) + fi * 1.3) * 0.42,
                      cos(t * (0.6 + fi * 0.17) + fi * 0.7) * 0.45);
        let r = 0.34 + 0.1 * sin(fi * 1.9 + t * 0.8);
        d = smin(d, length(p - c - o) - r, 0.5);
    }
    let q = (p - c) * 4.0;
    d += 0.018 * sin(q.x + t * 2.0) * sin(q.y * 1.3 - t * 1.6) * sin(q.z * 1.1 + t);
    return d;
}
fn hero_normal(p: vec3f) -> vec3f {
    let e = vec2f(1.0, -1.0) * 0.0015;
    return normalize(e.xyy * hero_sdf(p + e.xyy) + e.yyx * hero_sdf(p + e.yyx) +
                     e.yxy * hero_sdf(p + e.yxy) + e.xxx * hero_sdf(p + e.xxx));
}
fn bound(o: vec3f, d: vec3f) -> vec2f {
    let oc = o - pt.hero.xyz;
    let b = dot(oc, d);
    let c = dot(oc, oc) - pt.hero.w * pt.hero.w;
    let disc = b * b - c;
    if (disc < 0.0) { return vec2f(-1.0); }
    let s = sqrt(disc);
    return vec2f(max(-b - s, 0.0), -b + s);
}
/// Outside-in march, bounded by the sphere; -1 if missed.
fn hero_hit(o: vec3f, d: vec3f, tmax: f32, steps: i32) -> f32 {
    let span = bound(o, d);
    if (span.y < 0.0 || span.x > tmax) { return -1.0; }
    var t = span.x;
    let end = min(span.y, tmax);
    for (var i = 0; i < steps; i++) {
        let s = hero_sdf(o + d * t);
        if (s < 0.0004) { return t; }
        t += s * 0.95;
        if (t > end) { break; }
    }
    return -1.0;
}
/// From inside: distance to the exit surface.
fn hero_exit(o: vec3f, d: vec3f) -> f32 {
    var t = 0.004;
    for (var i = 0; i < 48; i++) {
        let s = -hero_sdf(o + d * t);
        if (s < 0.0008) { return t; }
        t += max(s, 0.002);
        if (t > 2.0 * pt.hero.w) { break; }
    }
    return t;
}

// ---- the mesh (terrain + tubes) by ray query
struct Hit { t: f32, kind: u32, pos: vec3f, n: vec3f, tube: u32 };
const K_SKY: u32 = 0u;
const K_ROCK: u32 = 1u;
const K_TUBE: u32 = 2u;
const K_LAKE: u32 = 3u;
const K_HERO: u32 = 4u;

fn mesh_hit(o: vec3f, d: vec3f, tmax: f32) -> Hit {
    var rq: ray_query;
    rayQueryInitialize(&rq, scene_as, RayDesc(RAY_FLAG_FORCE_OPAQUE, 0xFFu, 0.0, tmax, o, d));
    rayQueryProceed(&rq);
    let h = rayQueryGetCommittedIntersection(&rq);
    var hit: Hit;
    hit.t = FAR * 10.0; hit.kind = K_SKY; hit.tube = 0u;
    if (h.kind == RAY_QUERY_INTERSECTION_NONE) { return hit; }
    let i = h.primitive_index * 3u;
    let i0 = indices[i]; let i1 = indices[i + 1u]; let i2 = indices[i + 2u];
    let bc = h.barycentrics;
    let n = normalize(normals[i0].xyz * (1.0 - bc.x - bc.y) + normals[i1].xyz * bc.x + normals[i2].xyz * bc.y);
    let id = u32(verts[i0].w + 0.5);
    hit.t = h.t;
    hit.pos = o + d * h.t;
    hit.n = n;
    hit.kind = select(K_ROCK, K_TUBE, id > 0u);
    hit.tube = max(id, 1u) - 1u;
    return hit;
}
fn occluded(o: vec3f, d: vec3f, tmax: f32) -> bool {
    var rq: ray_query;
    rayQueryInitialize(&rq, scene_as, RayDesc(RAY_FLAG_FORCE_OPAQUE | RAY_FLAG_TERMINATE_ON_FIRST_HIT, 0xFFu, 0.0, tmax, o, d));
    rayQueryProceed(&rq);
    return rayQueryGetCommittedIntersection(&rq).kind != RAY_QUERY_INTERSECTION_NONE;
}
fn trace_scene(o: vec3f, d: vec3f, with_hero: bool) -> Hit {
    var hit = mesh_hit(o, d, FAR * 10.0);
    let tl = lake_hit(o, d, hit.t);
    if (tl > 0.0) {
        hit.t = tl; hit.kind = K_LAKE; hit.pos = o + d * tl; hit.n = lake_normal(hit.pos);
    }
    if (with_hero) {
        let th = hero_hit(o, d, hit.t, 96);
        if (th > 0.0) { hit.t = th; hit.kind = K_HERO; hit.pos = o + d * th; hit.n = hero_normal(hit.pos); }
    }
    return hit;
}

fn tube_emission(s: u32) -> vec3f { return segs[s * 16u].color.rgb; }

// ---- materials
const LAKE_F0: vec3f = vec3f(0.66, 0.68, 0.72);
fn fresnel_metal(f0: vec3f, c: f32) -> vec3f { return f0 + (1.0 - f0) * pow(1.0 - clamp(c, 0.0, 1.0), 5.0); }
fn fresnel_dielectric(ci: f32, eta: f32) -> f32 {
    let st2 = eta * eta * (1.0 - ci * ci);
    if (st2 >= 1.0) { return 1.0; }
    let ct = sqrt(1.0 - st2);
    let rs = (ci - eta * ct) / (ci + eta * ct);
    let rp = (eta * ci - ct) / (eta * ci + ct);
    return 0.5 * (rs * rs + rp * rp);
}
fn rock_albedo(p: vec3f, n: vec3f) -> vec3f {
    let grain = fbm(p * 1.7);
    let streak = fbm2(vec3f(p.x * 0.3, p.y * 4.0, p.z * 0.3));
    var a = mix(vec3f(0.018, 0.019, 0.022), vec3f(0.06, 0.06, 0.065), grain * grain);
    a = mix(a, vec3f(0.09, 0.055, 0.038), smoothstep(0.66, 0.82, streak) * 0.5);
    // Wet band near the waterline: darker.
    a *= mix(0.55, 1.0, smoothstep(0.05, 0.6, p.y));
    return a;
}
fn rock_normal(p: vec3f, n: vec3f) -> vec3f {
    let e = 0.02;
    let s = 0.5;
    let q = p * 5.0;
    let f0 = fbm2(q);
    let g = vec3f(fbm2(q + vec3f(e, 0.0, 0.0)) - f0, fbm2(q + vec3f(0.0, e, 0.0)) - f0, fbm2(q + vec3f(0.0, 0.0, e)) - f0) / e;
    return normalize(n - (g - n * dot(g, n)) * s);
}

// Hero wavelength: spectral weight (sRGB-ish Gaussians, mean 1 over 380-720 nm).
fn spectral_weight(l: f32) -> vec3f {
    let r = exp(-pow((l - 610.0) / 45.0, 2.0)) + 0.25 * exp(-pow((l - 430.0) / 20.0, 2.0));
    let g = exp(-pow((l - 545.0) / 45.0, 2.0));
    let b = exp(-pow((l - 455.0) / 30.0, 2.0));
    return vec3f(r / 0.2606, g / 0.2347, b / 0.1564);
}
fn glass_ior(l: f32) -> f32 { let um = l * 0.001; return 1.468 + 0.0125 / (um * um); }

/// Through the glass from an entry hit: refract (or reflect, chosen by
/// Fresnel), march inside, refract out (TIR bounces inside). Updates
/// origin, direction and throughput.
struct Ray { o: vec3f, d: vec3f, thr: vec3f };
// Set by glass_event: the outer reflection, taken from the environment.
var<private> glass_reflection: vec3f;
fn glass_event(hit: Hit, r_in: Ray, ior: f32) -> Ray {
    var r = r_in;
    let n = hit.n;
    let ci = -dot(r.d, n);
    let f = fresnel_dielectric(ci, 1.0 / ior);
    glass_reflection = r.thr * f * (sky(reflect(r.d, n)) + sun_radiance(reflect(r.d, n)));
    r.thr *= 1.0 - f;
    r.d = refract(r.d, n, 1.0 / ior);
    r.o = hit.pos - n * 0.004;
    for (var k = 0; k < 4; k++) {
        let t = hero_exit(r.o, r.d);
        let p = r.o + r.d * t;
        r.thr *= exp(-vec3f(0.35, 0.12, 0.09) * t);
        let m = hero_normal(p);
        let ce = dot(r.d, m);
        let fe = fresnel_dielectric(ce, ior);
        if (fe < 1.0) {
            r.thr *= 1.0 - fe;
            r.d = refract(r.d, -m, ior);
            r.o = p + m * 0.003;
            return r;
        }
        r.d = reflect(r.d, -m);
        r.o = p - m * 0.003;
    }
    r.thr = vec3f(0.0);
    return r;
}

fn sun_dir_jittered() -> vec3f {
    let u = rnd(); let v = rnd();
    let ct = 1.0 - u * (1.0 - pt.sun.w);
    let st = sqrt(max(1.0 - ct * ct, 0.0));
    let phi = 2.0 * PI * v;
    return normalize(basis(pt.sun.xyz) * vec3f(st * cos(phi), st * sin(phi), ct));
}
/// Sun visibility from a surface: the mesh, then the hero (opaque to direct
/// light: what it lets through arrives as caustics).
fn sun_visible(p: vec3f, n: vec3f) -> bool {
    let l = sun_dir_jittered();
    let o = p + n * 0.01;
    if (occluded(o, l, SUN_SHADOW_DISTANCE)) { return false; }
    return hero_hit(o, l, FAR, 32) < 0.0;
}

/// Diffuse illumination (radiance / albedo) from a point on a segment light.
fn segment_light(s: u32, u: f32, p: vec3f, n: vec3f) -> vec3f {
    let seg = segs[s];
    let x = mix(seg.a.xyz, seg.b.xyz, u);
    let e = seg.b.xyz - seg.a.xyz;
    let len = length(e);
    let l = x - p;
    let d2 = max(dot(l, l), seg.a.w * seg.a.w * 4.0);
    let wi = l * inverseSqrt(d2);
    let cos_s = max(dot(n, wi), 0.0);
    let sin_phi = length(cross(e / max(len, 1e-5), wi));
    return seg.color.rgb * cos_s * 2.0 * seg.a.w * len * sin_phi / d2 / PI;
}
"#;

const PRIMARY: &str = r#"
@group(1) @binding(0) var o_pos: texture_storage_2d<rgba32float, write>;
@group(1) @binding(1) var o_norm: texture_storage_2d<rgba16float, write>;
@group(1) @binding(2) var o_mod: texture_storage_2d<rgba16float, write>;
@group(1) @binding(3) var o_emit: texture_storage_2d<rgba16float, write>;
@group(1) @binding(4) var o_prim: texture_storage_2d<rgba32float, write>;

fn camera_ray(px: vec2f) -> Ray {
    let ndc = vec2f(px.x / pt.res.x * 2.0 - 1.0, 1.0 - px.y / pt.res.y * 2.0);
    let far = pt.inv_view_proj * vec4f(ndc, 1.0, 1.0);
    var r: Ray;
    r.o = pt.cam.xyz;
    r.d = normalize(far.xyz / far.w - pt.cam.xyz);
    r.thr = vec3f(1.0);
    return r;
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
    if (f32(id.x) >= pt.res.x || f32(id.y) >= pt.res.y) { return; }
    let pix = vec2i(id.xy);
    seed_pixel(id.xy, 1u);
    var r = camera_ray(vec2f(id.xy) + 0.5 + pt.jitter.xy);
    var emit = vec3f(0.0);
    var spectral = false;
    var ior = 1.5;
    var prim = vec4f(r.o + r.d * FAR, FAR);
    var diffuse = vec4f(0.0);
    var nrm = vec3f(0.0, 1.0, 0.0);
    var modulation = vec3f(0.0);
    var path = 0.0;
    var path_weight = 1.0;
    for (var bounce = 0; bounce < 6; bounce++) {
        let hit = trace_scene(r.o, r.d, true);
        path += min(hit.t, FAR) * path_weight;
        if (bounce == 0 && hit.kind != K_SKY) { prim = vec4f(hit.pos, hit.t); }
        if (hit.kind == K_SKY) {
            emit += r.thr * (sky(r.d) + sun_radiance(r.d));
            break;
        }
        if (hit.kind == K_TUBE) {
            let facing = 0.75 + 0.25 * abs(dot(hit.n, r.d));
            emit += r.thr * tube_emission(hit.tube) * facing;
            break;
        }
        if (hit.kind == K_ROCK) {
            let n = rock_normal(hit.pos, hit.n);
            diffuse = vec4f(hit.pos, 1.0);
            nrm = n;
            modulation = r.thr * rock_albedo(hit.pos, n);
            // Wet basalt: a dielectric sheen of the sky, stronger low down.
            let wet = mix(0.04, 0.8, 1.0 - smoothstep(0.1, 0.9, hit.pos.y));
            let rd = reflect(r.d, n);
            let fr = 0.04 + 0.96 * pow(1.0 - max(-dot(r.d, n), 0.0), 5.0);
            emit += r.thr * fr * wet * sky(normalize(rd + vec3f(0.0, max(-rd.y, 0.0) * 1.2, 0.0)));
            break;
        }
        if (hit.kind == K_LAKE) {
            let c = max(-dot(r.d, hit.n), 0.0);
            r.thr *= fresnel_metal(LAKE_F0, c);
            r.d = reflect(r.d, hit.n);
            r.o = hit.pos + hit.n * 0.002;
            // Reflected rays climb out of the mist: count them lightly.
            path_weight *= 0.15;
            continue;
        }
        // Glass: pick a hero wavelength once per path.
        if (!spectral) {
            let l = 380.0 + 340.0 * rnd();
            r.thr *= spectral_weight(l);
            ior = glass_ior(l);
            spectral = true;
        }
        r = glass_event(hit, r, ior);
        emit += glass_reflection;
        if (max(r.thr.x, max(r.thr.y, r.thr.z)) <= 0.0) { break; }
    }
    textureStore(o_pos, pix, diffuse);
    textureStore(o_norm, pix, vec4f(nrm, 0.0));
    textureStore(o_mod, pix, vec4f(modulation, 0.0));
    // Alpha: the whole path length, so haze covers what is seen through
    // the glass and in the lake, not only the first segment.
    textureStore(o_emit, pix, vec4f(min(emit, vec3f(60000.0)), min(path, FAR)));
    textureStore(o_prim, pix, prim);
}
"#;

const RESTIR: &str = r#"
struct Reservoir { seg: u32, u: f32, w: f32, m: f32 };
@group(1) @binding(0) var g_pos: texture_2d<f32>;
@group(1) @binding(1) var g_norm: texture_2d<f32>;
@group(1) @binding(2) var g_prim: texture_2d<f32>;
@group(1) @binding(3) var g_prim_prev: texture_2d<f32>;
@group(1) @binding(4) var<storage, read> prev_res: array<Reservoir>;
@group(1) @binding(5) var<storage, read_write> cur_res: array<Reservoir>;

fn target_pdf(s: u32, u: f32, p: vec3f, n: vec3f) -> f32 { return luminance(segment_light(s, u, p, n)); }

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
    let w = u32(pt.res.x); let h = u32(pt.res.y);
    if (id.x >= w || id.y >= h) { return; }
    let idx = id.y * w + id.x;
    seed_pixel(id.xy, 2u);
    let gp = textureLoad(g_pos, vec2i(id.xy), 0);
    var r: Reservoir; r.seg = 0u; r.u = 0.0; r.w = 0.0; r.m = 0.0;
    if (gp.w < 0.5) { cur_res[idx] = r; return; }
    let p = gp.xyz;
    let n = textureLoad(g_norm, vec2i(id.xy), 0).xyz;
    let count = u32(pt.misc.x);
    var wsum = 0.0; var chosen_p = 0.0;
    for (var i = 0; i < 8; i++) {
        let s = min(u32(rnd() * f32(count)), count - 1u);
        let u = rnd();
        let ph = target_pdf(s, u, p, n);
        let wi = ph * f32(count);
        wsum += wi;
        if (rnd() * wsum < wi) { r.seg = s; r.u = u; chosen_p = ph; }
    }
    r.m = 8.0;
    // Temporal: reproject the primary point, validate by position.
    let prim = textureLoad(g_prim, vec2i(id.xy), 0);
    let clip = pt.prev_view_proj * vec4f(prim.xyz, 1.0);
    let uv = clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5;
    let pp = vec2i(uv * pt.res.xy);
    if (pt.jitter.w < 0.5 && all(pp >= vec2i(0)) && all(pp < vec2i(pt.res.xy))) {
        let prev_prim = textureLoad(g_prim_prev, pp, 0);
        if (distance(prev_prim.xyz, prim.xyz) < 0.02 * prim.w + 0.05) {
            let q = prev_res[u32(pp.y) * w + u32(pp.x)];
            if (q.m > 0.0) {
                let m = min(q.m, 20.0 * r.m);
                let ph = target_pdf(q.seg, q.u, p, n);
                let wi = ph * q.w * m;
                wsum += wi;
                if (rnd() * wsum < wi) { r.seg = q.seg; r.u = q.u; chosen_p = ph; }
                r.m += m;
            }
        }
    }
    r.w = select(0.0, wsum / (r.m * chosen_p), chosen_p > 0.0);
    cur_res[idx] = r;
}
"#;

const PHOTON: &str = r#"
@group(1) @binding(0) var g_prim: texture_2d<f32>;
@group(1) @binding(1) var<storage, read_write> caustic: array<atomic<u32>>;

fn splat(p: vec3f, n: vec3f, power: vec3f) {
    let clip = pt.view_proj * vec4f(p, 1.0);
    if (clip.w <= 0.0) { return; }
    let uv = clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5;
    let px = vec2i(uv * pt.res.xy - pt.jitter.xy);
    if (any(px < vec2i(0)) || any(px >= vec2i(pt.res.xy))) { return; }
    let prim = textureLoad(g_prim, px, 0);
    if (distance(prim.xyz, p) > 0.015 * prim.w + 0.03) { return; }
    let v = normalize(pt.cam.xyz - p);
    let pixel_angle = 2.0 * tan(0.5 * pt.misc.w) / pt.res.y;
    let area = pow(prim.w * pixel_angle, 2.0) / max(abs(dot(n, v)), 0.2);
    let e = power / area / PI * 1024.0;
    let i = (u32(px.y) * u32(pt.res.x) + u32(px.x)) * 3u;
    atomicAdd(&caustic[i], u32(min(e.r, 4e6)));
    atomicAdd(&caustic[i + 1u], u32(min(e.g, 4e6)));
    atomicAdd(&caustic[i + 2u], u32(min(e.b, 4e6)));
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
    let count = 65536u;
    if (id.x >= count) { return; }
    seed = pcg(id.x * 1973u + pcg(u32(pt.jitter.z) * 9277u + 17u));
    let half_count = count / 2u;
    let s = pt.sun.xyz;
    let b = basis(s);
    var r: Ray;
    var power: vec3f;
    // Half aimed at the glass, half at the lake in front of the camera.
    let a = 2.0 * PI * rnd();
    let rad = sqrt(rnd());
    if (id.x < half_count) {
        let radius = pt.hero.w;
        let target_point = pt.hero.xyz + b * vec3f(cos(a) * rad * radius, sin(a) * rad * radius, 0.0);
        r.o = target_point + s * 60.0;
        power = pt.sun_color.rgb * PI * radius * radius / f32(half_count);
    } else {
        let target_point = vec3f(pt.cam.x + (rnd() - 0.5) * 36.0, 0.0, pt.cam.z - 2.0 - rnd() * 30.0);
        r.o = target_point + s * 80.0;
        power = pt.sun_color.rgb * 36.0 * 30.0 * s.y / f32(half_count);
    }
    r.d = -s;
    r.thr = vec3f(1.0);
    var specular = false;
    var spectral = false;
    var ior = 1.5;
    for (var bounce = 0; bounce < 6; bounce++) {
        let hit = trace_scene(r.o, r.d, true);
        if (hit.kind == K_SKY || hit.kind == K_TUBE) { return; }
        if (hit.kind == K_ROCK) {
            if (specular) { splat(hit.pos, hit.n, power * r.thr); }
            return;
        }
        specular = true;
        if (hit.kind == K_LAKE) {
            r.thr *= fresnel_metal(LAKE_F0, max(-dot(r.d, hit.n), 0.0));
            r.d = reflect(r.d, hit.n);
            r.o = hit.pos + hit.n * 0.002;
            continue;
        }
        if (!spectral) {
            let l = 380.0 + 340.0 * rnd();
            r.thr *= spectral_weight(l);
            ior = glass_ior(l);
            spectral = true;
        }
        r = glass_event(hit, r, ior);
        if (max(r.thr.x, max(r.thr.y, r.thr.z)) <= 0.0) { return; }
    }
}
"#;

const SHADE: &str = r#"
struct Reservoir { seg: u32, u: f32, w: f32, m: f32 };
@group(1) @binding(0) var g_pos: texture_2d<f32>;
@group(1) @binding(1) var g_norm: texture_2d<f32>;
@group(1) @binding(2) var<storage, read> res: array<Reservoir>;
@group(1) @binding(3) var<storage, read> caustic: array<u32>;
@group(1) @binding(4) var o_irr: texture_storage_2d<rgba16float, write>;

fn gi_hit_radiance(o: vec3f, d: vec3f) -> vec3f {
    let hit = trace_scene(o, d, false);
    if (hit.kind == K_SKY) { return sky(d); }
    if (hit.kind == K_TUBE) { return vec3f(0.0); }
    if (hit.kind == K_LAKE) {
        let rd = reflect(d, hit.n);
        return fresnel_metal(LAKE_F0, max(-dot(d, hit.n), 0.0)) * sky(rd);
    }
    let a = rock_albedo(hit.pos, hit.n);
    var e = sky_ambient(hit.n);
    let c = dot(hit.n, pt.sun.xyz);
    if (c > 0.0 && !occluded(hit.pos + hit.n * 0.01, sun_dir_jittered(), SUN_SHADOW_DISTANCE)) {
        e += pt.sun_color.rgb * c / PI;
    }
    let count = u32(pt.misc.x);
    let s = min(u32(rnd() * f32(count)), count - 1u);
    e += segment_light(s, rnd(), hit.pos, hit.n) * f32(count);
    return a * e;
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
    let w = u32(pt.res.x); let h = u32(pt.res.y);
    if (id.x >= w || id.y >= h) { return; }
    let pix = vec2i(id.xy);
    seed_pixel(id.xy, 3u);
    let gp = textureLoad(g_pos, pix, 0);
    if (gp.w < 0.5) { textureStore(o_irr, pix, vec4f(0.0)); return; }
    let p = gp.xyz;
    let n = textureLoad(g_norm, pix, 0).xyz;
    let o = p + n * 0.01;
    var e = vec3f(0.0);

    // Spatial reuse: four neighbours with similar normal and plane.
    var r = res[id.y * w + id.x];
    var wsum = 0.0; var chosen_p = 0.0; var m_total = 0.0;
    if (r.m > 0.0) {
        chosen_p = luminance(segment_light(r.seg, r.u, p, n));
        wsum = chosen_p * r.w * r.m;
        m_total = r.m;
    }
    for (var k = 0; k < 4; k++) {
        let a = 2.0 * PI * rnd();
        let rad = 3.0 + 13.0 * sqrt(rnd());
        let q = pix + vec2i(vec2f(cos(a), sin(a)) * rad);
        if (any(q < vec2i(0)) || any(q >= vec2i(i32(w), i32(h)))) { continue; }
        let qp = textureLoad(g_pos, q, 0);
        if (qp.w < 0.5) { continue; }
        let qn = textureLoad(g_norm, q, 0).xyz;
        if (dot(qn, n) < 0.9 || abs(dot(qp.xyz - p, n)) > 0.05 * (1.0 + distance(p, pt.cam.xyz) * 0.05)) { continue; }
        let qr = res[u32(q.y) * w + u32(q.x)];
        if (qr.m <= 0.0) { continue; }
        let ph = luminance(segment_light(qr.seg, qr.u, p, n));
        let wi = ph * qr.w * qr.m;
        wsum += wi;
        m_total += qr.m;
        if (rnd() * wsum < wi) { r.seg = qr.seg; r.u = qr.u; chosen_p = ph; }
    }
    if (chosen_p > 0.0) {
        let big_w = wsum / (m_total * chosen_p);
        let seg = segs[r.seg];
        let x = mix(seg.a.xyz, seg.b.xyz, r.u);
        let l = x - o;
        let dist = length(l);
        let contribution = segment_light(r.seg, r.u, p, n) * big_w;
        if (luminance(contribution) > 2e-4 && !occluded(o, l / dist, max(dist - seg.a.w * 1.6, 0.0))) {
            e += contribution;
        }
    }
    // Sun, soft shadows from the disk.
    let c = dot(n, pt.sun.xyz);
    if (c > 0.0 && sun_visible(p, n)) { e += pt.sun_color.rgb * c / PI; }
    // GI: cosine rays at 1/rate of the pixels each frame, weighted up.
    let rate = u32(pt.misc.y);
    let slot = ((id.x >> 3u) & 1u) + ((id.y >> 3u) & 1u) * 2u;
    if (rate <= 1u || slot == (u32(pt.jitter.z) % 4u)) {
        e += gi_hit_radiance(o, cosine_dir(n)) * f32(select(1u, 4u, rate > 1u));
    }
    // Caustics.
    let ci = (id.y * w + id.x) * 3u;
    e += vec3f(f32(caustic[ci]), f32(caustic[ci + 1u]), f32(caustic[ci + 2u])) / 1024.0;
    textureStore(o_irr, pix, vec4f(min(e, vec3f(5000.0)), 1.0));
}
"#;

const TEMPORAL: &str = r#"
@group(1) @binding(0) var irr: texture_2d<f32>;
@group(1) @binding(1) var g_prim: texture_2d<f32>;
@group(1) @binding(2) var g_prim_prev: texture_2d<f32>;
@group(1) @binding(3) var hist_prev: texture_2d<f32>;
@group(1) @binding(4) var o_hist: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
    if (f32(id.x) >= pt.res.x || f32(id.y) >= pt.res.y) { return; }
    let pix = vec2i(id.xy);
    let cur = textureLoad(irr, pix, 0).rgb;
    let prim = textureLoad(g_prim, pix, 0);
    var len = 0.0;
    var hist = vec3f(0.0);
    let clip = pt.prev_view_proj * vec4f(prim.xyz, 1.0);
    let uv = clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5;
    let pp = vec2i(uv * pt.res.xy);
    if (pt.jitter.w < 0.5 && all(pp >= vec2i(0)) && all(pp < vec2i(pt.res.xy))) {
        let prev_prim = textureLoad(g_prim_prev, pp, 0);
        if (distance(prev_prim.xyz, prim.xyz) < 0.02 * prim.w + 0.05) {
            let hp = textureLoad(hist_prev, pp, 0);
            hist = hp.rgb; len = hp.a;
        }
    }
    len = min(len + 1.0, 64.0);
    let out = mix(hist, cur, 1.0 / len);
    textureStore(o_hist, pix, vec4f(out, len));
}
"#;

const ATROUS: &str = r#"
@group(1) @binding(0) var src: texture_2d<f32>;
@group(1) @binding(1) var g_pos: texture_2d<f32>;
@group(1) @binding(2) var g_norm: texture_2d<f32>;
@group(1) @binding(3) var<uniform> iteration: vec4f;
@group(1) @binding(4) var dst: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
    if (f32(id.x) >= pt.res.x || f32(id.y) >= pt.res.y) { return; }
    let pix = vec2i(id.xy);
    let c = textureLoad(src, pix, 0);
    let gp = textureLoad(g_pos, pix, 0);
    if (gp.w < 0.5) { textureStore(dst, pix, c); return; }
    let n = textureLoad(g_norm, pix, 0).xyz;
    let lc = luminance(c.rgb);
    let dist = distance(gp.xyz, pt.cam.xyz);
    // Looser luminance stop while the history is young.
    let sigma_l = 4.0 * (0.05 + lc) / sqrt(max(c.a, 1.0));
    var kernel = array<f32, 3>(0.375, 0.25, 0.0625);
    let s = i32(iteration.x);
    var sum = vec3f(0.0); var wsum = 0.0;
    for (var y = -2; y <= 2; y++) {
        for (var x = -2; x <= 2; x++) {
            let q = clamp(pix + vec2i(x, y) * s, vec2i(0), vec2i(pt.res.xy) - 1);
            let qp = textureLoad(g_pos, q, 0);
            if (qp.w < 0.5) { continue; }
            let qc = textureLoad(src, q, 0);
            let qn = textureLoad(g_norm, q, 0).xyz;
            let wn = pow(max(dot(n, qn), 0.0), 64.0);
            let wp = exp(-abs(dot(qp.xyz - gp.xyz, n)) / (0.01 * dist + 0.01));
            let wl = exp(-abs(luminance(qc.rgb) - lc) / sigma_l);
            let wgt = kernel[abs(x)] * kernel[abs(y)] * wn * wp * wl;
            sum += qc.rgb * wgt; wsum += wgt;
        }
    }
    textureStore(dst, pix, vec4f(sum / max(wsum, 1e-6), c.a));
}
"#;

const FOG: &str = r#"
@group(1) @binding(0) var o_vol: texture_storage_3d<rgba16float, write>;

fn froxel_depth(z: f32) -> f32 { return 0.4 * pow(FAR * 0.25 / 0.4, z / 64.0); }
fn density(p: vec3f) -> f32 {
    let y = max(p.y, 0.0);
    let base = pt.fog.x * exp(-y / pt.fog.y);
    let t = pt.cam.w;
    let wisp = fbm(p * vec3f(0.18, 0.5, 0.18) + vec3f(t * 0.05, 0.0, t * 0.08));
    let mist = pt.fog.z * exp(-y / 0.7) * smoothstep(0.35, 0.75, wisp);
    return base * (0.6 + 0.8 * fbm(p * 0.04 + vec3f(t * 0.01, 0.0, 0.0))) + mist;
}
fn hg(c: f32, g: f32) -> f32 { let d = 1.0 + g * g - 2.0 * g * c; return (1.0 - g * g) / (4.0 * PI * d * sqrt(d)); }

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= 160u || id.y >= 90u || id.z >= 64u) { return; }
    seed_pixel(id.xy, 7u + id.z * 131u);
    let uv = (vec2f(id.xy) + 0.5) / vec2f(160.0, 90.0);
    let ndc = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
    let far = pt.inv_view_proj * vec4f(ndc, 1.0, 1.0);
    let d = normalize(far.xyz / far.w - pt.cam.xyz);
    let t = froxel_depth(f32(id.z) + rnd());
    let p = pt.cam.xyz + d * t;
    let sigma = density(p);
    var scatter = vec3f(0.0);
    if (sigma > 1e-6) {
        let vis_sun = sigma > 2e-4 && !occluded(p, pt.sun.xyz, SUN_SHADOW_DISTANCE) && hero_hit(p, pt.sun.xyz, FAR, 14) < 0.0;
        let mu = dot(d, pt.sun.xyz);
        if (vis_sun) {
            // Four scattering octaves (multiple scattering).
            var ms = 0.0; var a = 1.0; var g = pt.fog.w;
            for (var i = 0; i < 4; i++) { ms += a * hg(mu, g); a *= 0.5; g *= 0.5; }
            scatter += pt.sun_color.rgb * ms;
        }
        scatter += sky_ambient(vec3f(0.0, 1.0, 0.0)) * 1.5;
        let count = u32(pt.misc.x);
        for (var s = 0u; s < count; s += 8u) {
            let seg = segs[s];
            let x = 0.5 * (seg.a.xyz + seg.b.xyz);
            let l = x - p;
            let d2 = max(dot(l, l), 0.25);
            let len = length(seg.b.xyz - seg.a.xyz);
            scatter += seg.color.rgb * (2.0 * seg.a.w * len * 8.0) / d2 / (4.0 * PI) * 0.8;
        }
        scatter *= sigma * 0.95;
    }
    textureStore(o_vol, vec3i(id), vec4f(scatter, sigma));
}
"#;

const FOG_INTEGRATE: &str = r#"
@group(1) @binding(0) var src_vol: texture_3d<f32>;
@group(1) @binding(1) var o_vol: texture_storage_3d<rgba16float, write>;

fn froxel_depth(z: f32) -> f32 { return 0.4 * pow(FAR * 0.25 / 0.4, z / 64.0); }

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= 160u || id.y >= 90u) { return; }
    var acc = vec3f(0.0);
    var trans = 1.0;
    var prev = 0.0;
    for (var z = 0u; z < 64u; z++) {
        let v = textureLoad(src_vol, vec3i(vec3u(id.xy, z)), 0);
        let depth = froxel_depth(f32(z) + 1.0);
        let dz = depth - prev;
        prev = depth;
        let ext = max(v.a, 1e-7);
        let tr = exp(-ext * dz);
        acc += trans * (v.rgb - v.rgb * tr) / ext;
        trans *= tr;
        textureStore(o_vol, vec3i(vec3u(id.xy, z)), vec4f(acc, trans));
    }
}
"#;

const COMPOSE: &str = r#"
@group(1) @binding(0) var g_mod: texture_2d<f32>;
@group(1) @binding(1) var g_emit: texture_2d<f32>;
@group(1) @binding(2) var g_prim: texture_2d<f32>;
@group(1) @binding(3) var irr: texture_2d<f32>;
@group(1) @binding(4) var vol: texture_3d<f32>;
@group(1) @binding(5) var lin: sampler;
@group(1) @binding(6) var o_color: texture_storage_2d<rgba16float, write>;

fn coc_pixels(depth: f32) -> f32 {
    let f = pt.lens.y;
    let aperture = f / max(pt.lens.z, 0.5);
    let s = max(pt.lens.x, f * 1.01);
    let coc = aperture * f * (depth - s) / (max(depth, 1e-4) * (s - f));
    return clamp(coc / pt.lens.w * pt.res.z, -pt.misc.z, pt.misc.z);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
    if (f32(id.x) >= pt.res.x || f32(id.y) >= pt.res.y) { return; }
    let pix = vec2i(id.xy);
    let prim = textureLoad(g_prim, pix, 0);
    let emit = textureLoad(g_emit, pix, 0);
    var c = textureLoad(g_mod, pix, 0).rgb * textureLoad(irr, pix, 0).rgb + emit.rgb;
    let uv = (vec2f(id.xy) + 0.5) / pt.res.xy;
    let slice = log(max(emit.a, 0.4) / 0.4) / log(FAR * 0.25 / 0.4);
    let fog = textureSampleLevel(vol, lin, vec3f(uv, clamp(slice, 0.0, 1.0) - 0.5 / 64.0), 0.0);
    c = c * fog.a + fog.rgb;
    // View depth along the camera axis for the lens.
    let forward = normalize((pt.inv_view_proj * vec4f(0.0, 0.0, 1.0, 1.0)).xyz / (pt.inv_view_proj * vec4f(0.0, 0.0, 1.0, 1.0)).w - pt.cam.xyz);
    let depth = dot(prim.xyz - pt.cam.xyz, forward);
    textureStore(o_color, pix, vec4f(min(c, vec3f(60000.0)), coc_pixels(depth)));
}
"#;

const TAA: &str = r#"
@group(1) @binding(0) var cur: texture_2d<f32>;
@group(1) @binding(1) var g_prim: texture_2d<f32>;
@group(1) @binding(2) var hist: texture_2d<f32>;
@group(1) @binding(3) var lin: sampler;
@group(1) @binding(4) var o_out: texture_storage_2d<rgba16float, write>;

fn to_ycocg(c: vec3f) -> vec3f {
    return vec3f(dot(c, vec3f(0.25, 0.5, 0.25)), dot(c, vec3f(0.5, 0.0, -0.5)), dot(c, vec3f(-0.25, 0.5, -0.25)));
}
fn from_ycocg(c: vec3f) -> vec3f { return vec3f(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }
fn tonemap_w(c: vec3f) -> vec3f { return c / (1.0 + luminance(c)); }
fn untonemap(c: vec3f) -> vec3f { return c / max(1.0 - luminance(c), 1e-4); }

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
    let ow = pt.res.z; let oh = pt.res.w;
    if (f32(id.x) >= ow || f32(id.y) >= oh) { return; }
    let out_uv = (vec2f(id.xy) + 0.5) / vec2f(ow, oh);
    // Position in internal pixels; samples sit at centre + jitter.
    let ip = out_uv * pt.res.xy;
    let base = vec2i(floor(ip - 0.5 - pt.jitter.xy));
    var sum = vec3f(0.0); var wsum = 0.0;
    var m1 = vec3f(0.0); var m2 = vec3f(0.0);
    for (var y = -1; y <= 2; y++) {
        for (var x = -1; x <= 2; x++) {
            let q = clamp(base + vec2i(x, y), vec2i(0), vec2i(pt.res.xy) - 1);
            let s = textureLoad(cur, q, 0);
            let sp = vec2f(q) + 0.5 + pt.jitter.xy;
            let d = sp - ip;
            let wgt = exp(-dot(d, d) / (2.0 * 0.47 * 0.47));
            let t = tonemap_w(s.rgb);
            sum += t * wgt; wsum += wgt;
            if (abs(d.x) < 1.5 && abs(d.y) < 1.5) {
                let yc = to_ycocg(t);
                m1 += yc * wgt; m2 += yc * yc * wgt;
            }
        }
    }
    let current = sum / max(wsum, 1e-6);
    let mean = m1 / max(wsum, 1e-6);
    let sigma = sqrt(max(m2 / max(wsum, 1e-6) - mean * mean, vec3f(0.0)));
    // Reproject: the nearest internal pixel's primary point.
    let prim = textureLoad(g_prim, clamp(vec2i(ip), vec2i(0), vec2i(pt.res.xy) - 1), 0);
    let clip = pt.prev_view_proj * vec4f(prim.xyz, 1.0);
    let puv = clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5;
    var result = current;
    var len = 1.0;
    if (pt.jitter.w < 0.5 && all(puv > vec2f(0.0)) && all(puv < vec2f(1.0))) {
        let h = textureSampleLevel(hist, lin, puv, 0.0);
        let hy = to_ycocg(h.rgb);
        let clipped = clamp(hy, mean - sigma * 1.25, mean + sigma * 1.25);
        len = min(h.a + 1.0, 48.0);
        result = mix(from_ycocg(clipped), current, 1.0 / len);
    }
    textureStore(o_out, vec2i(id.xy), vec4f(untonemap(result), len));
}
"#;

const RESOLVE: &str = r#"
@group(1) @binding(0) var taa: texture_2d<f32>;
@group(1) @binding(1) var color: texture_2d<f32>;
@group(1) @binding(2) var lin: sampler;
@group(1) @binding(3) var o_scene: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
    if (f32(id.x) >= pt.res.z || f32(id.y) >= pt.res.w) { return; }
    let uv = (vec2f(id.xy) + 0.5) / pt.res.zw;
    let c = textureLoad(taa, vec2i(id.xy), 0).rgb;
    let coc = textureSampleLevel(color, lin, uv, 0.0).a;
    textureStore(o_scene, vec2i(id.xy), vec4f(c, coc));
}
"#;

// ---------------------------------------------------------------- host side

#[derive(Clone, Copy)]
enum B {
    Uniform,
    Ro,
    Rw,
    Tex2,
    Tex2F,
    Tex3,
    Samp,
    W2(wgpu::TextureFormat),
    W3,
}

fn layout(device: &wgpu::Device, kinds: &[B]) -> wgpu::BindGroupLayout {
    let entries: Vec<_> = kinds
        .iter()
        .enumerate()
        .map(|(i, kind)| wgpu::BindGroupLayoutEntry {
            binding: i as u32,
            visibility: wgpu::ShaderStages::COMPUTE,
            ty: match *kind {
                B::Uniform => wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None },
                B::Ro => wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: true }, has_dynamic_offset: false, min_binding_size: None },
                B::Rw => wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: false }, has_dynamic_offset: false, min_binding_size: None },
                B::Tex2 => wgpu::BindingType::Texture {
                    sample_type: wgpu::TextureSampleType::Float { filterable: false },
                    view_dimension: wgpu::TextureViewDimension::D2,
                    multisampled: false,
                },
                B::Tex2F => wgpu::BindingType::Texture {
                    sample_type: wgpu::TextureSampleType::Float { filterable: true },
                    view_dimension: wgpu::TextureViewDimension::D2,
                    multisampled: false,
                },
                B::Tex3 => wgpu::BindingType::Texture {
                    sample_type: wgpu::TextureSampleType::Float { filterable: true },
                    view_dimension: wgpu::TextureViewDimension::D3,
                    multisampled: false,
                },
                B::Samp => wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                B::W2(format) => wgpu::BindingType::StorageTexture {
                    access: wgpu::StorageTextureAccess::WriteOnly,
                    format,
                    view_dimension: wgpu::TextureViewDimension::D2,
                },
                B::W3 => wgpu::BindingType::StorageTexture {
                    access: wgpu::StorageTextureAccess::WriteOnly,
                    format: wgpu::TextureFormat::Rgba16Float,
                    view_dimension: wgpu::TextureViewDimension::D3,
                },
            },
            count: None,
        })
        .collect();
    device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: None, entries: &entries })
}

struct Pass {
    pipeline: wgpu::ComputePipeline,
    layout: wgpu::BindGroupLayout,
}

fn pass(device: &wgpu::Device, scene: &wgpu::BindGroupLayout, label: &str, body: &str, kinds: &[B]) -> Pass {
    let layout = layout(device, kinds);
    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some(label),
        source: wgpu::ShaderSource::Wgsl(format!("{COMMON}{body}").into()),
    });
    let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: Some(label),
        bind_group_layouts: &[Some(scene), Some(&layout)],
        immediate_size: 0,
    });
    let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: Some(label),
        layout: Some(&pipeline_layout),
        module: &module,
        entry_point: Some("main"),
        compilation_options: Default::default(),
        cache: None,
    });
    Pass { pipeline, layout }
}

type Tex = (wgpu::Texture, wgpu::TextureView);

fn tex(device: &wgpu::Device, label: &str, w: u32, h: u32, d: u32, format: wgpu::TextureFormat) -> Tex {
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some(label),
        size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: d },
        mip_level_count: 1,
        sample_count: 1,
        dimension: if d > 1 { wgpu::TextureDimension::D3 } else { wgpu::TextureDimension::D2 },
        format,
        usage: wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let view = texture.create_view(&Default::default());
    (texture, view)
}

fn e(binding: u32, resource: wgpu::BindingResource<'_>) -> wgpu::BindGroupEntry<'_> {
    wgpu::BindGroupEntry { binding, resource }
}
fn tv(t: &Tex) -> wgpu::BindingResource<'_> {
    wgpu::BindingResource::TextureView(&t.1)
}

/// The Ferro Lake renderer. Owns its scene, its internal targets and a
/// cinema optics chain at the output size.
pub(crate) struct FerroLake {
    pub(crate) internal: (u32, u32),
    pub(crate) output: (u32, u32),
    uniforms: wgpu::Buffer,
    scene_group: wgpu::BindGroup,
    _blas: wgpu::Blas,
    _tlas: wgpu::Tlas,
    _buffers: Vec<wgpu::Buffer>,
    segment_count: u32,
    caustic: wgpu::Buffer,
    passes: Vec<Pass>,
    /// Bind groups per pass, [even frame, odd frame].
    groups: Vec<[wgpu::BindGroup; 2]>,
    atrous_groups: Vec<wgpu::BindGroup>,
    taa: [Tex; 2],
    scene_out: Tex,
    kit: PostKit,
    optics: Optics,
    targets: FrameTargets,
    optics_frame: wgpu::Buffer,
    frame: u32,
    prev_view_proj: Mat4,
    pub(crate) triangles: usize,
    _textures: Vec<Tex>,
    /// Optional per-pass GPU timestamps (query set, resolve, readback).
    pub(crate) profiler: Option<(wgpu::QuerySet, wgpu::Buffer, wgpu::Buffer)>,
}

const P_PRIMARY: usize = 0;
const P_RESTIR: usize = 1;
const P_PHOTON: usize = 2;
const P_SHADE: usize = 3;
const P_TEMPORAL: usize = 4;
const P_ATROUS: usize = 5;
const P_FOG: usize = 6;
const P_FOG_INTEGRATE: usize = 7;
const P_COMPOSE: usize = 8;
const P_TAA: usize = 9;
const P_RESOLVE: usize = 10;

pub(crate) const HERO_CENTER: Vec3 = [0.9, 2.2, -3.0];
const HERO_BOUND: f32 = 1.65;

impl FerroLake {
    /// Needs a device with `EXPERIMENTAL_RAY_QUERY`.
    pub(crate) fn new(device: &wgpu::Device, queue: &wgpu::Queue, internal: (u32, u32), output: (u32, u32)) -> Self {
        let (iw, ih) = internal;
        let (ow, oh) = output;
        // --- geometry
        let mut verts = Vec::new();
        let mut normals = Vec::new();
        let mut indices = Vec::new();
        terrain_mesh(&mut verts, &mut normals, &mut indices);
        let tubes = neon_tubes();
        for (k, tube) in tubes.iter().enumerate() {
            tube_mesh(&tube.points, tube.radius, k as u32, &mut verts, &mut normals, &mut indices);
        }
        let segments = light_segments(&tubes);
        let triangles = indices.len() / 3;
        let storage = |label: &str, data: &[u8], extra: wgpu::BufferUsages| {
            device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some(label), contents: data, usage: wgpu::BufferUsages::STORAGE | extra })
        };
        let vbuf = storage("Ferro Verts", bytemuck::cast_slice(&verts), wgpu::BufferUsages::BLAS_INPUT);
        let ibuf = storage("Ferro Indices", bytemuck::cast_slice(&indices), wgpu::BufferUsages::BLAS_INPUT);
        let nbuf = storage("Ferro Normals", bytemuck::cast_slice(&normals), wgpu::BufferUsages::empty());
        let sbuf = storage("Ferro Segments", bytemuck::cast_slice(&segments), wgpu::BufferUsages::empty());
        let size = wgpu::BlasTriangleGeometrySizeDescriptor {
            vertex_format: wgpu::VertexFormat::Float32x3,
            vertex_count: verts.len() as u32,
            index_format: Some(wgpu::IndexFormat::Uint32),
            index_count: Some(indices.len() as u32),
            flags: wgpu::AccelerationStructureGeometryFlags::OPAQUE,
        };
        let blas = device.create_blas(
            &wgpu::CreateBlasDescriptor {
                label: Some("Ferro BLAS"),
                flags: wgpu::AccelerationStructureFlags::PREFER_FAST_TRACE,
                update_mode: wgpu::AccelerationStructureUpdateMode::Build,
            },
            wgpu::BlasGeometrySizeDescriptors::Triangles { descriptors: vec![size.clone()] },
        );
        let mut tlas = device.create_tlas(&wgpu::CreateTlasDescriptor {
            label: Some("Ferro TLAS"),
            max_instances: 1,
            flags: wgpu::AccelerationStructureFlags::PREFER_FAST_TRACE,
            update_mode: wgpu::AccelerationStructureUpdateMode::Build,
        });
        let mut encoder = device.create_command_encoder(&Default::default());
        encoder.build_acceleration_structures(
            std::iter::once(&wgpu::BlasBuildEntry {
                blas: &blas,
                geometry: wgpu::BlasGeometries::TriangleGeometries(vec![wgpu::BlasTriangleGeometry {
                    size: &size,
                    vertex_buffer: &vbuf,
                    first_vertex: 0,
                    vertex_stride: 16,
                    index_buffer: Some(&ibuf),
                    first_index: Some(0),
                    transform_buffer: None,
                    transform_buffer_offset: None,
                }]),
            }),
            std::iter::empty(),
        );
        queue.submit([encoder.finish()]);
        let _ = device.poll(wgpu::PollType::wait_indefinitely());
        tlas[0] = Some(wgpu::TlasInstance::new(&blas, [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0], 0, 0xff));
        let mut encoder = device.create_command_encoder(&Default::default());
        encoder.build_acceleration_structures(std::iter::empty(), std::iter::once(&tlas));
        queue.submit([encoder.finish()]);
        let _ = device.poll(wgpu::PollType::wait_indefinitely());

        let uniforms = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Ferro Uniforms"),
            size: std::mem::size_of::<PtUniforms>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let scene_layout = {
            let mut entries: Vec<wgpu::BindGroupLayoutEntry> = Vec::new();
            let ro = |binding| wgpu::BindGroupLayoutEntry {
                binding,
                visibility: wgpu::ShaderStages::COMPUTE,
                ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: true }, has_dynamic_offset: false, min_binding_size: None },
                count: None,
            };
            entries.push(super::uniform_layout_entry(0, wgpu::ShaderStages::COMPUTE));
            entries.push(wgpu::BindGroupLayoutEntry {
                binding: 1,
                visibility: wgpu::ShaderStages::COMPUTE,
                ty: wgpu::BindingType::AccelerationStructure { vertex_return: false },
                count: None,
            });
            entries.extend([ro(2), ro(3), ro(4), ro(5)]);
            device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("Ferro Scene"), entries: &entries })
        };
        let scene_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Ferro Scene"),
            layout: &scene_layout,
            entries: &[
                e(0, uniforms.as_entire_binding()),
                e(1, tlas.as_binding()),
                e(2, vbuf.as_entire_binding()),
                e(3, ibuf.as_entire_binding()),
                e(4, nbuf.as_entire_binding()),
                e(5, sbuf.as_entire_binding()),
            ],
        });

        // --- targets
        use wgpu::TextureFormat::{Rgba16Float as H16, Rgba32Float as F32};
        let t = |label: &str, format| tex(device, label, iw, ih, 1, format);
        let g_pos = t("Ferro Pos", F32);
        let g_norm = t("Ferro Normal", H16);
        let g_mod = t("Ferro Modulation", H16);
        let g_emit = t("Ferro Emission", H16);
        let g_prim = [t("Ferro Primary A", F32), t("Ferro Primary B", F32)];
        let irr = t("Ferro Irradiance", H16);
        let hist = [t("Ferro History A", H16), t("Ferro History B", H16)];
        let filt = [t("Ferro Filter A", H16), t("Ferro Filter B", H16)];
        let color = t("Ferro Color", H16);
        let vol = [tex(device, "Ferro Froxels", FROXELS.0, FROXELS.1, FROXELS.2, H16), tex(device, "Ferro Froxels Integrated", FROXELS.0, FROXELS.1, FROXELS.2, H16)];
        let taa = [tex(device, "Ferro TAA A", ow, oh, 1, H16), tex(device, "Ferro TAA B", ow, oh, 1, H16)];
        let scene_out = tex(device, "Ferro Scene Out", ow, oh, 1, H16);
        let reservoir_bytes = (iw * ih * 16) as u64;
        let reservoirs: [wgpu::Buffer; 2] = std::array::from_fn(|_| {
            device.create_buffer(&wgpu::BufferDescriptor { label: Some("Ferro Reservoirs"), size: reservoir_bytes, usage: wgpu::BufferUsages::STORAGE, mapped_at_creation: false })
        });
        let caustic = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Ferro Caustics"),
            size: (iw * ih * 12) as u64,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("Ferro Linear"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            address_mode_w: wgpu::AddressMode::ClampToEdge,
            ..Default::default()
        });

        // --- passes
        let s = &scene_layout;
        let passes = vec![
            pass(device, s, "Ferro Primary", PRIMARY, &[B::W2(F32), B::W2(H16), B::W2(H16), B::W2(H16), B::W2(F32)]),
            pass(device, s, "Ferro ReSTIR DI", RESTIR, &[B::Tex2, B::Tex2, B::Tex2, B::Tex2, B::Ro, B::Rw]),
            pass(device, s, "Ferro Photons", PHOTON, &[B::Tex2, B::Rw]),
            pass(device, s, "Ferro Shade", SHADE, &[B::Tex2, B::Tex2, B::Ro, B::Ro, B::W2(H16)]),
            pass(device, s, "Ferro Temporal", TEMPORAL, &[B::Tex2, B::Tex2, B::Tex2, B::Tex2, B::W2(H16)]),
            pass(device, s, "Ferro A-Trous", ATROUS, &[B::Tex2, B::Tex2, B::Tex2, B::Uniform, B::W2(H16)]),
            pass(device, s, "Ferro Froxels", FOG, &[B::W3]),
            pass(device, s, "Ferro Froxel Integrate", FOG_INTEGRATE, &[B::Tex3, B::W3]),
            pass(device, s, "Ferro Compose", COMPOSE, &[B::Tex2, B::Tex2, B::Tex2, B::Tex2, B::Tex3, B::Samp, B::W2(H16)]),
            pass(device, s, "Ferro TAA", TAA, &[B::Tex2, B::Tex2, B::Tex2F, B::Samp, B::W2(H16)]),
            pass(device, s, "Ferro Resolve", RESOLVE, &[B::Tex2, B::Tex2F, B::Samp, B::W2(H16)]),
        ];
        let group = |p: usize, entries: &[wgpu::BindGroupEntry]| {
            device.create_bind_group(&wgpu::BindGroupDescriptor { label: None, layout: &passes[p].layout, entries })
        };
        let samp = || wgpu::BindingResource::Sampler(&sampler);
        // The a-trous chain: temporal history -> filt A -> filt B -> filt A.
        let groups: Vec<[wgpu::BindGroup; 2]> = (0..passes.len())
            .map(|p| {
                std::array::from_fn(|parity: usize| {
                    let (cur, prev) = (parity, 1 - parity);
                    match p {
                        P_PRIMARY => group(p, &[e(0, tv(&g_pos)), e(1, tv(&g_norm)), e(2, tv(&g_mod)), e(3, tv(&g_emit)), e(4, tv(&g_prim[cur]))]),
                        P_RESTIR => group(
                            p,
                            &[
                                e(0, tv(&g_pos)),
                                e(1, tv(&g_norm)),
                                e(2, tv(&g_prim[cur])),
                                e(3, tv(&g_prim[prev])),
                                e(4, reservoirs[prev].as_entire_binding()),
                                e(5, reservoirs[cur].as_entire_binding()),
                            ],
                        ),
                        P_PHOTON => group(p, &[e(0, tv(&g_prim[cur])), e(1, caustic.as_entire_binding())]),
                        P_SHADE => group(
                            p,
                            &[e(0, tv(&g_pos)), e(1, tv(&g_norm)), e(2, reservoirs[cur].as_entire_binding()), e(3, caustic.as_entire_binding()), e(4, tv(&irr))],
                        ),
                        P_TEMPORAL => group(p, &[e(0, tv(&irr)), e(1, tv(&g_prim[cur])), e(2, tv(&g_prim[prev])), e(3, tv(&hist[prev])), e(4, tv(&hist[cur]))]),
                        P_FOG => group(p, &[e(0, tv(&vol[0]))]),
                        P_FOG_INTEGRATE => group(p, &[e(0, tv(&vol[0])), e(1, tv(&vol[1]))]),
                        P_COMPOSE => group(
                            p,
                            &[e(0, tv(&g_mod)), e(1, tv(&g_emit)), e(2, tv(&g_prim[cur])), e(3, tv(&filt[0])), e(4, tv(&vol[1])), e(5, samp()), e(6, tv(&color))],
                        ),
                        P_TAA => group(p, &[e(0, tv(&color)), e(1, tv(&g_prim[cur])), e(2, tv(&taa[prev])), e(3, samp()), e(4, tv(&taa[cur]))]),
                        P_RESOLVE => group(p, &[e(0, tv(&taa[cur])), e(1, tv(&color)), e(2, samp()), e(3, tv(&scene_out))]),
                        // A-trous groups are built below (per iteration).
                        _ => group(P_FOG, &[e(0, tv(&vol[0]))]),
                    }
                })
            })
            .collect();
        let steps: Vec<wgpu::Buffer> = [1.0f32, 2.0, 4.0]
            .iter()
            .map(|&s| device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: None, contents: bytemuck::cast_slice(&[s, 0.0, 0.0, 0.0]), usage: wgpu::BufferUsages::UNIFORM }))
            .collect();
        // Iteration sources depend on parity only for the first (history);
        // build both parities: [parity*3 + iteration].
        let mut atrous_groups = Vec::new();
        for history in &hist {
            let chain: [(&Tex, &Tex); 3] = [(history, &filt[1]), (&filt[1], &filt[0]), (&filt[0], &filt[1])];
            for (i, (src, dst)) in chain.iter().enumerate() {
                atrous_groups.push(group(P_ATROUS, &[e(0, tv(src)), e(1, tv(&g_pos)), e(2, tv(&g_norm)), e(3, steps[i].as_entire_binding()), e(4, tv(dst))]));
            }
        }

        let kit = PostKit::new(device, queue);
        let optics = Optics::new(device, &kit, ow, oh);
        let targets = FrameTargets::new(device, ow, oh);
        let optics_frame = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Ferro Optics Frame"),
            size: std::mem::size_of::<FrameUniforms>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let mut buffers = vec![vbuf, ibuf, nbuf, sbuf, reservoirs[0].clone(), reservoirs[1].clone()];
        buffers.extend(steps);
        let [p0, p1] = g_prim;
        let [h0, h1] = hist;
        let [f0, f1] = filt;
        let [v0, v1] = vol;
        let textures = vec![g_pos, g_norm, g_mod, g_emit, p0, p1, irr, h0, h1, f0, f1, color, v0, v1];
        Self {
            internal,
            output,
            uniforms,
            scene_group,
            _blas: blas,
            _tlas: tlas,
            _buffers: buffers,
            segment_count: segments.len() as u32,
            caustic,
            passes,
            groups,
            atrous_groups,
            taa,
            scene_out,
            kit,
            optics,
            targets,
            optics_frame,
            frame: 0,
            prev_view_proj: [[0.0; 4]; 4],
            triangles,
            _textures: textures,
            profiler: None,
        }
    }

    /// Forget all history (camera cut).
    pub(crate) fn reset(&mut self) {
        self.frame = 0;
    }

    pub(crate) fn encode(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, encoder: &mut wgpu::CommandEncoder, frame: &FerroFrame, output: &wgpu::TextureView) {
        let (iw, ih) = self.internal;
        let (ow, oh) = self.output;
        let aspect = ow as f32 / oh as f32;
        let view_proj = frame.camera.view_projection(aspect);
        let reset = self.frame == 0;
        let prev = if reset { view_proj } else { self.prev_view_proj };
        let halton = |i: u32, b: u32| {
            let (mut f, mut r, mut i) = (1.0f32, 0.0f32, i);
            while i > 0 {
                f /= b as f32;
                r += f * (i % b) as f32;
                i /= b;
            }
            r
        };
        let k = self.frame % 16 + 1;
        let jitter = [halton(k, 2) - 0.5, halton(k, 3) - 0.5];
        let elevation = 14.0f32.to_radians();
        let flat = normalize([-0.05, 0.0, -1.0]);
        let sun = [flat[0] * elevation.cos(), elevation.sin(), flat[2] * elevation.cos()];
        let cam = &frame.camera;
        let uniforms = PtUniforms {
            view_proj,
            inv_view_proj: inverse(&view_proj),
            prev_view_proj: prev,
            cam: [cam.position[0], cam.position[1], cam.position[2], frame.time],
            res: [iw as f32, ih as f32, ow as f32, oh as f32],
            jitter: [jitter[0], jitter[1], self.frame as f32, if reset { 1.0 } else { 0.0 }],
            sun: [sun[0], sun[1], sun[2], 0.55f32.to_radians().cos()],
            sun_color: [7.0, 3.4, 1.55, 0.0],
            lens: [cam.focus_distance, cam.focal_length_mm / 1000.0, cam.f_stop, cam.sensor_width_mm / 1000.0],
            misc: [self.segment_count as f32, 4.0, frame.optics.max_coc, cam.fov_y(aspect)],
            fog: [0.00028, 7.0, 0.016, 0.7],
            hero: [HERO_CENTER[0], HERO_CENTER[1], HERO_CENTER[2], HERO_BOUND],
        };
        queue.write_buffer(&self.uniforms, 0, bytemuck::bytes_of(&uniforms));
        queue.write_buffer(&self.optics_frame, 0, bytemuck::bytes_of(&FrameUniforms::for_optics(cam, &frame.optics, ow, oh)));
        encoder.clear_buffer(&self.caustic, 0, None);
        let parity = (self.frame & 1) as usize;
        let dispatch = |encoder: &mut wgpu::CommandEncoder, p: usize, group: &wgpu::BindGroup, x: u32, y: u32, z: u32| {
            let timestamp_writes = self.profiler.as_ref().map(|(set, _, _)| wgpu::ComputePassTimestampWrites {
                query_set: set,
                beginning_of_pass_write_index: Some(p as u32 * 2),
                end_of_pass_write_index: Some(p as u32 * 2 + 1),
            });
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: None, timestamp_writes });
            pass.set_pipeline(&self.passes[p].pipeline);
            pass.set_bind_group(0, &self.scene_group, &[]);
            pass.set_bind_group(1, group, &[]);
            pass.dispatch_workgroups(x, y, z);
        };
        let (gx, gy) = (iw.div_ceil(WG), ih.div_ceil(WG));
        dispatch(encoder, P_PRIMARY, &self.groups[P_PRIMARY][parity], gx, gy, 1);
        dispatch(encoder, P_RESTIR, &self.groups[P_RESTIR][parity], gx, gy, 1);
        dispatch(encoder, P_PHOTON, &self.groups[P_PHOTON][parity], PHOTONS / 64, 1, 1);
        dispatch(encoder, P_SHADE, &self.groups[P_SHADE][parity], gx, gy, 1);
        dispatch(encoder, P_TEMPORAL, &self.groups[P_TEMPORAL][parity], gx, gy, 1);
        for i in 0..3 {
            dispatch(encoder, P_ATROUS, &self.atrous_groups[parity * 3 + i], gx, gy, 1);
        }
        dispatch(encoder, P_FOG, &self.groups[P_FOG][parity], FROXELS.0.div_ceil(WG), FROXELS.1.div_ceil(WG), FROXELS.2);
        dispatch(encoder, P_FOG_INTEGRATE, &self.groups[P_FOG_INTEGRATE][parity], FROXELS.0.div_ceil(WG), FROXELS.1.div_ceil(WG), 1);
        dispatch(encoder, P_COMPOSE, &self.groups[P_COMPOSE][parity], gx, gy, 1);
        dispatch(encoder, P_TAA, &self.groups[P_TAA][parity], ow.div_ceil(WG), oh.div_ceil(WG), 1);
        dispatch(encoder, P_RESOLVE, &self.groups[P_RESOLVE][parity], ow.div_ceil(WG), oh.div_ceil(WG), 1);
        encoder.copy_texture_to_texture(
            self.scene_out.0.as_image_copy(),
            self.optics.scene_texture().as_image_copy(),
            wgpu::Extent3d { width: ow, height: oh, depth_or_array_layers: 1 },
        );
        self.optics.encode(device, encoder, &self.kit, &self.optics_frame, &self.targets, output);
        if let Some((set, resolve, readback)) = &self.profiler {
            encoder.resolve_query_set(set, 0..24, resolve, 0);
            encoder.copy_buffer_to_buffer(resolve, 0, readback, 0, 24 * 8);
        }
        self.prev_view_proj = view_proj;
        self.frame += 1;
    }
}

#[cfg(test)]
type ErrorSink = std::sync::Arc<std::sync::Mutex<Vec<String>>>;

/// A device with hardware ray query, or None (WARP, lavapipe, old GPUs).
#[cfg(test)]
pub(crate) fn rt_gpu() -> Option<(wgpu::Device, wgpu::Queue, String, ErrorSink)> {
    let mut descriptor = wgpu::InstanceDescriptor::new_without_display_handle();
    descriptor.backends = wgpu::Backends::PRIMARY;
    let instance = wgpu::Instance::new(descriptor);
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        ..Default::default()
    }))
    .ok()?;
    if !adapter.features().contains(wgpu::Features::EXPERIMENTAL_RAY_QUERY) {
        return None;
    }
    let wanted = wgpu::Features::EXPERIMENTAL_RAY_QUERY | wgpu::Features::FLOAT32_FILTERABLE | wgpu::Features::TIMESTAMP_QUERY;
    let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor {
        label: Some("Ferro Lake Device"),
        required_features: adapter.features() & wanted,
        required_limits: adapter.limits(),
        // SAFETY: the ray-query tier is experimental in wgpu 30; this device
        // is only used by the tier's own tests.
        experimental_features: unsafe { wgpu::ExperimentalFeatures::enabled() },
        ..Default::default()
    }))
    .ok()?;
    let errors = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
    let sink = errors.clone();
    device.on_uncaptured_error(std::sync::Arc::new(move |error: wgpu::Error| {
        sink.lock().unwrap().push(error.to_string());
    }));
    let info = adapter.get_info();
    Some((device, queue, format!("{} ({:?})", info.name, info.backend), errors))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    fn glyph(c: char) -> [u8; 7] {
        match c {
            '0' => [0x0E, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0E],
            '1' => [0x04, 0x0C, 0x04, 0x04, 0x04, 0x04, 0x0E],
            '2' => [0x0E, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1F],
            '3' => [0x1F, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0E],
            '4' => [0x02, 0x06, 0x0A, 0x12, 0x1F, 0x02, 0x02],
            '5' => [0x1F, 0x10, 0x1E, 0x01, 0x01, 0x11, 0x0E],
            '6' => [0x06, 0x08, 0x10, 0x1E, 0x11, 0x11, 0x0E],
            '7' => [0x1F, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
            '8' => [0x0E, 0x11, 0x11, 0x0E, 0x11, 0x11, 0x0E],
            '9' => [0x0E, 0x11, 0x11, 0x0F, 0x01, 0x02, 0x0C],
            '.' => [0, 0, 0, 0, 0, 0x0C, 0x0C],
            'A' => [0x0E, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11],
            'C' => [0x0E, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0E],
            'D' => [0x1E, 0x11, 0x11, 0x11, 0x11, 0x11, 0x1E],
            'E' => [0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x1F],
            'F' => [0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x10],
            'G' => [0x0E, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0F],
            'H' => [0x11, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11],
            'I' => [0x0E, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0E],
            'K' => [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
            'L' => [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1F],
            'M' => [0x11, 0x1B, 0x15, 0x15, 0x11, 0x11, 0x11],
            'N' => [0x11, 0x11, 0x19, 0x15, 0x13, 0x11, 0x11],
            'O' => [0x0E, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E],
            'P' => [0x1E, 0x11, 0x11, 0x1E, 0x10, 0x10, 0x10],
            'R' => [0x1E, 0x11, 0x11, 0x1E, 0x14, 0x12, 0x11],
            'S' => [0x0F, 0x10, 0x10, 0x0E, 0x01, 0x01, 0x1E],
            'T' => [0x1F, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
            'U' => [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E],
            'W' => [0x11, 0x11, 0x11, 0x15, 0x15, 0x15, 0x0A],
            'X' => [0x11, 0x11, 0x0A, 0x04, 0x0A, 0x11, 0x11],
            'Y' => [0x11, 0x11, 0x0A, 0x04, 0x04, 0x04, 0x04],
            '/' => [0x01, 0x01, 0x02, 0x04, 0x08, 0x10, 0x10],
            '(' => [0x02, 0x04, 0x08, 0x08, 0x08, 0x04, 0x02],
            ')' => [0x08, 0x04, 0x02, 0x02, 0x02, 0x04, 0x08],
            '-' => [0, 0, 0, 0x1F, 0, 0, 0],
            ':' => [0, 0x0C, 0x0C, 0, 0x0C, 0x0C, 0],
            ',' => [0, 0, 0, 0, 0x0C, 0x04, 0x08],
            _ => [0; 7],
        }
    }

    /// Burn a caption into the bottom-left corner of an RGBA8 image.
    fn caption(pixels: &mut [u8], width: u32, height: u32, text: &str) {
        let scale = 2u32;
        let (x0, y0) = (24u32, height - 24 - 7 * scale);
        let box_w = text.len() as u32 * 6 * scale + 16;
        for y in y0 - 8..y0 + 7 * scale + 8 {
            for x in x0 - 8..(x0 - 8 + box_w).min(width) {
                let i = ((y * width + x) * 4) as usize;
                for c in 0..3 {
                    pixels[i + c] = (pixels[i + c] as u32 * 2 / 5) as u8;
                }
            }
        }
        for (k, ch) in text.chars().enumerate() {
            let rows = glyph(ch);
            for (r, bits) in rows.iter().enumerate() {
                for col in 0..5u32 {
                    if bits & (0x10 >> col) == 0 {
                        continue;
                    }
                    for sy in 0..scale {
                        for sx in 0..scale {
                            let x = x0 + (k as u32 * 6 + col) * scale + sx;
                            let y = y0 + r as u32 * scale + sy;
                            let i = ((y * width + x) * 4) as usize;
                            pixels[i..i + 3].copy_from_slice(&[235, 235, 230]);
                        }
                    }
                }
            }
        }
    }

    fn read_rgba8(device: &wgpu::Device, queue: &wgpu::Queue, texture: &wgpu::Texture) -> Vec<u8> {
        let size = texture.size();
        let row = size.width * 4;
        let padded = row.div_ceil(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT) * wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
        let buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: None,
            size: (padded * size.height) as u64,
            usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let mut encoder = device.create_command_encoder(&Default::default());
        encoder.copy_texture_to_buffer(
            texture.as_image_copy(),
            wgpu::TexelCopyBufferInfo {
                buffer: &buffer,
                layout: wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(padded), rows_per_image: Some(size.height) },
            },
            size,
        );
        queue.submit([encoder.finish()]);
        buffer.slice(..).map_async(wgpu::MapMode::Read, |_| {});
        let _ = device.poll(wgpu::PollType::wait_indefinitely());
        let mapped = buffer.slice(..).get_mapped_range().expect("mapped readback");
        let mut out = Vec::with_capacity((row * size.height) as usize);
        for chunk in mapped.chunks(padded as usize) {
            out.extend_from_slice(&chunk[..row as usize]);
        }
        out
    }

    struct Shot {
        name: &'static str,
        camera: Camera,
        optics: OpticsSettings,
    }

    fn shots() -> Vec<Shot> {
        let hero_distance = |p: Vec3| {
            let d: Vec3 = std::array::from_fn(|i| HERO_CENTER[i] - p[i]);
            (d[0] * d[0] + d[1] * d[1] + d[2] * d[2]).sqrt()
        };
        let optics = OpticsSettings { exposure: 1.0, bloom: 0.03, streak: 0.0025, dispersion: 0.0015, ..Default::default() };
        let hero_pos = [0.6, 1.75, 10.5];
        let low_pos = [4.6, 2.5, 12.0];
        let wide_pos = [7.0, 4.2, 15.0];
        vec![
            Shot {
                name: "ferro_lake_hero",
                camera: Camera {
                    position: hero_pos,
                    target: [0.3, 1.9, -12.0],
                    focal_length_mm: 28.0,
                    f_stop: 2.8,
                    focus_distance: hero_distance(hero_pos),
                    far: 2000.0,
                    ..Default::default()
                },
                optics,
            },
            Shot {
                name: "ferro_lake_caustic",
                camera: Camera {
                    position: low_pos,
                    target: [1.0, 1.0, 1.0],
                    focal_length_mm: 32.0,
                    f_stop: 4.0,
                    focus_distance: 9.0,
                    far: 2000.0,
                    ..Default::default()
                },
                optics,
            },
            Shot {
                name: "ferro_lake_wide",
                camera: Camera {
                    position: wide_pos,
                    target: [-5.0, 3.0, -45.0],
                    focal_length_mm: 22.0,
                    f_stop: 5.6,
                    focus_distance: 40.0,
                    far: 2000.0,
                    ..Default::default()
                },
                optics,
            },
        ]
    }

    /// Release only: the scene build is CPU-heavy in debug. Skips without a
    /// ray-query adapter (WARP, lavapipe).
    #[test]
    #[cfg_attr(debug_assertions, ignore = "run with --release")]
    fn ferro_lake_stills_and_frame_time() {
        let Some((device, queue, name, errors)) = rt_gpu() else {
            eprintln!("no ray-query adapter: skipped");
            return;
        };
        let internal = std::env::var("GA_FERRO_INTERNAL")
            .ok()
            .and_then(|v| v.split_once('x').map(|(w, h)| (w.parse().unwrap(), h.parse().unwrap())))
            .unwrap_or((960u32, 540u32));
        let output = (1920u32, 1080u32);
        let accumulate: u32 = std::env::var("GA_FERRO_FRAMES").ok().and_then(|v| v.parse().ok()).unwrap_or(128);
        let only = std::env::var("GA_FERRO_SHOT").ok();
        let scope = device.push_error_scope(wgpu::ErrorFilter::Validation);
        let t = Instant::now();
        let mut lake = FerroLake::new(&device, &queue, internal, output);
        eprintln!("[ferro] {name}: scene {} triangles, setup {:.0} ms", lake.triangles, t.elapsed().as_secs_f64() * 1000.0);
        let built = pollster::block_on(scope.pop());
        assert!(built.is_none(), "validation error building the tier: {built:?}");
        let scope = device.push_error_scope(wgpu::ErrorFilter::Validation);
        let target = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Ferro Still"),
            size: wgpu::Extent3d { width: output.0, height: output.1, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: super::super::optics::OUTPUT_FORMAT,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
        });
        let view = target.create_view(&Default::default());
        let dir = std::env::var("GA_FORGE_STILLS_DIR")
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|_| std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/forge-stills"));
        std::fs::create_dir_all(&dir).unwrap();
        for shot in shots() {
            if only.as_deref().is_some_and(|o| !shot.name.contains(o)) {
                continue;
            }
            let ground = terrain_height(shot.camera.position[0], shot.camera.position[2]);
            assert!(shot.camera.position[1] > ground + 0.3, "{} camera is inside the rock ({ground})", shot.name);
            // Frames are submitted back to back with at most two in flight,
            // as a presenting app would run.
            let mut in_flight = std::collections::VecDeque::new();
            let mut run = |lake: &mut FerroLake, time: f32| {
                let frame = FerroFrame { camera: shot.camera, prev_camera: shot.camera, time, optics: shot.optics };
                let mut encoder = device.create_command_encoder(&Default::default());
                lake.encode(&device, &queue, &mut encoder, &frame, &view);
                in_flight.push_back(queue.submit([encoder.finish()]));
                if in_flight.len() > 2 {
                    let index = in_flight.pop_front().unwrap();
                    let _ = device.poll(wgpu::PollType::Wait { submission_index: Some(index), timeout: None });
                }
            };
            let drain = || {
                let _ = device.poll(wgpu::PollType::wait_indefinitely());
            };
            // Frame time: the scene in motion (waves, morph, photons, all
            // passes), one submit + wait per frame, averaged after warm-up.
            lake.reset();
            let t0 = 20.0;
            for i in 0..30 {
                run(&mut lake, t0 + i as f32 / 60.0);
            }
            let timed = 90;
            let start = Instant::now();
            for i in 30..30 + timed {
                run(&mut lake, t0 + i as f32 / 60.0);
            }
            drain();
            let ms = start.elapsed().as_secs_f64() * 1000.0 / timed as f64;
            if std::env::var("GA_FERRO_PROFILE").is_ok() && device.features().contains(wgpu::Features::TIMESTAMP_QUERY) {
                let set = device.create_query_set(&wgpu::QuerySetDescriptor { label: None, ty: wgpu::QueryType::Timestamp, count: 24 });
                let resolve = device.create_buffer(&wgpu::BufferDescriptor { label: None, size: 24 * 8, usage: wgpu::BufferUsages::QUERY_RESOLVE | wgpu::BufferUsages::COPY_SRC, mapped_at_creation: false });
                let readback = device.create_buffer(&wgpu::BufferDescriptor { label: None, size: 24 * 8, usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
                lake.profiler = Some((set, resolve, readback));
                let mut sums = [0f64; 12];
                for i in 0..20 {
                    run(&mut lake, t0 + 3.0 + i as f32 / 60.0);
                    drain();
                    let (_, _, readback) = lake.profiler.as_ref().unwrap();
                    readback.slice(..).map_async(wgpu::MapMode::Read, |_| {});
                    drain();
                    {
                        let data = readback.slice(..).get_mapped_range().expect("timestamps");
                        let stamps: &[u64] = bytemuck::cast_slice(&data);
                        for p in 0..11 {
                            sums[p] += stamps[p * 2 + 1].saturating_sub(stamps[p * 2]) as f64 * queue.get_timestamp_period() as f64 / 1e6;
                        }
                    }
                    readback.unmap();
                }
                let names = ["primary", "restir", "photons", "shade", "temporal", "atrous(1)", "fog", "fog-int", "compose", "taa", "resolve"];
                let line: Vec<String> = names.iter().enumerate().map(|(p, n)| format!("{n} {:.2}", sums[p] / 20.0)).collect();
                eprintln!("[ferro] GPU ms per pass: {}", line.join(", "));
                lake.profiler = None;
            }
            let label = |kind: &str| {
                format!(
                    "FERRO LAKE - {ms:.1} MS FULL FRAME - {}X{} OUT / {}X{} INTERNAL - {kind}",
                    output.0, output.1, internal.0, internal.1
                )
            };
            let mut moving = read_rgba8(&device, &queue, &target);
            caption(&mut moving, output.0, output.1, &label("IN MOTION, LIVE FRAME"));
            image::save_buffer(dir.join(format!("{}_motion.png", shot.name)), &moving, output.0, output.1, image::ColorType::Rgba8).unwrap();
            // The still: the same moment held, history converged.
            lake.reset();
            for _ in 0..accumulate {
                run(&mut lake, t0 + 2.0);
            }
            let mut pixels = read_rgba8(&device, &queue, &target);
            let mean = pixels.chunks(4).map(|p| p[0] as f64 + p[1] as f64 + p[2] as f64).sum::<f64>() / (3.0 * (output.0 * output.1) as f64);
            caption(&mut pixels, output.0, output.1, &label("HELD MOMENT"));
            let path = dir.join(format!("{}.png", shot.name));
            image::save_buffer(&path, &pixels, output.0, output.1, image::ColorType::Rgba8).unwrap();
            eprintln!("[ferro] {}: {ms:.2} ms/frame, mean {mean:.1}, wrote {}", shot.name, path.display());
            assert!(mean > 3.0 && mean < 220.0, "{} is blank or blown out ({mean}); errors: {:?}", shot.name, errors.lock().unwrap());
        }
        let scoped = pollster::block_on(scope.pop());
        assert!(scoped.is_none(), "validation error: {scoped:?}");
        assert!(errors.lock().unwrap().is_empty(), "uncaptured errors: {:?}", errors.lock().unwrap());
    }
}
