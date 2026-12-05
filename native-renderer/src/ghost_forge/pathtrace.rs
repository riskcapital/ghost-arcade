//! Ferro Lake: the hybrid path-traced lighting tier (hardware ray query).
//!
//! Scene: a procedural basalt basin and sea stacks (one terrain BLAS with
//! distance LOD: a dense shore patch inside a warped far grid; cliffs
//! displaced by 3D noise), neon tubes with a gas
//! core in a glass sleeve (their own BLAS), optional authored or scanned
//! rock meshes and an optional HDRI sky; a liquid-metal lake traced
//! analytically (a sum of waves, Newton steps from y = 0) and a morphing
//! glass metaball form (SDF, marched only inside its bounding sphere) with
//! hero-wavelength spectral dispersion.
//!
//! Frame, at an internal resolution, upscaled temporally to the output:
//! 1. primary: the specular chain (lake mirror, glass) to the first diffuse
//!    vertex; position, normal, modulation, emission and the *virtual*
//!    position (along the camera ray at the full path length) that
//!    reflections and refractions reproject by;
//! 2. photons: sun photons through the lake and the glass, splatted into a
//!    screen caustic buffer on visible receivers and, along their paths
//!    through the haze, into the froxels (volumetric caustics);
//! 3. reservoirs at half resolution (one pixel of each 2x2, rotating):
//!    ReSTIR DI over the neon segments (8 candidates, temporal reuse) and
//!    ReSTIR GI (a fresh cosine path on one 8x8 tile in four per frame,
//!    temporal reuse with the solid-angle Jacobian);
//! 4. shade at half resolution: spatial reuse of both, shadow rays for the
//!    neon and the sun, caustics; demodulated irradiance;
//! 5. temporal accumulation (joint-bilateral upsample of the half-res
//!    irradiance, history capped behind glass) then three a-trous passes;
//! 6. froxel haze 128x72x64: local mist and a haze bank, ray-query sun
//!    visibility, four scattering octaves, neon in-scatter, photon caustics;
//! 7. compose (CoC into alpha), Gaussian-weighted TAA upscale with
//!    variance clipping, then the cinema optics.

use wgpu::util::DeviceExt;

use super::camera::{Camera, Mat4, Vec3, cross, inverse, normalize};
use super::gbuffer::FrameTargets;
use super::optics::Optics;
use super::{FrameUniforms, OpticsSettings, PostKit};

const WG: u32 = 8;
const FROXELS: (u32, u32, u32) = (128, 72, 64);
const PHOTONS: u32 = 1 << 15;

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
    fog2: [f32; 4],
    hero: [f32; 4],
    sky_params: [f32; 4],
    half: [f32; 4],
    balls: [[f32; 4]; 6],
}

/// The glass form's metaballs at time `time`: centre offset and radius.
/// Evaluated once per frame instead of in every SDF step.
fn hero_balls(time: f32) -> [[f32; 4]; 6] {
    let t = time * 0.55;
    std::array::from_fn(|i| {
        let fi = i as f32;
        [
            (t * (0.7 + fi * 0.13) + fi * 2.1).sin() * 0.62,
            (t * (0.9 + fi * 0.11) + fi * 1.3).sin() * 0.42,
            (t * (0.6 + fi * 0.17) + fi * 0.7).cos() * 0.45,
            0.34 + 0.1 * (fi * 1.9 + t * 0.8).sin(),
        ]
    })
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
    /// Sun elevation (degrees) and the horizontal direction towards it.
    pub(crate) sun_elevation: f32,
    pub(crate) sun_heading: [f32; 2],
    /// Centre of the glass form.
    pub(crate) hero: Vec3,
}

/// A scanned or authored mesh placed as basalt (rock material) by a
/// row-major 3x4 object-to-world transform.
pub(crate) struct RockMesh {
    pub(crate) positions: Vec<[f32; 3]>,
    pub(crate) normals: Vec<[f32; 3]>,
    pub(crate) indices: Vec<u32>,
    pub(crate) transform: [f32; 12],
}

/// An equirectangular linear-light HDRI (RGBA f32, top row = straight up)
/// that replaces the procedural sky; `rotation` in radians about +y.
pub(crate) struct Hdri {
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) rgba: Vec<f32>,
    pub(crate) intensity: f32,
    pub(crate) rotation: f32,
}

/// Optional assets: with none, the scene is fully procedural.
#[derive(Default)]
pub(crate) struct FerroAssets {
    pub(crate) rocks: Vec<RockMesh>,
    pub(crate) hdri: Option<Hdri>,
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

fn hash3(x: f32, y: f32, z: f32) -> f32 {
    let h = (x * 127.1 + y * 269.5 + z * 311.7).sin() * 43_758.547;
    h - h.floor()
}

fn noise3(x: f32, y: f32, z: f32) -> f32 {
    let (ix, iy, iz) = (x.floor(), y.floor(), z.floor());
    let f = |v: f32| v * v * (3.0 - 2.0 * v);
    let (ux, uy, uz) = (f(x - ix), f(y - iy), f(z - iz));
    let lerp = |a: f32, b: f32, t: f32| a + (b - a) * t;
    let c = |dx: f32, dy: f32, dz: f32| hash3(ix + dx, iy + dy, iz + dz);
    lerp(
        lerp(lerp(c(0.0, 0.0, 0.0), c(1.0, 0.0, 0.0), ux), lerp(c(0.0, 1.0, 0.0), c(1.0, 1.0, 0.0), ux), uy),
        lerp(lerp(c(0.0, 0.0, 1.0), c(1.0, 0.0, 1.0), ux), lerp(c(0.0, 1.0, 1.0), c(1.0, 1.0, 1.0), ux), uy),
        uz,
    )
}

/// The basin: a floor under the lake, a rock shelf under the camera, basalt
/// walls left and right, a low far range with a saddle where the sun sets,
/// and sea stacks in the sun's path.
fn terrain_height(x: f32, z: f32) -> f32 {
    let mut h = -2.0 + fbm2(x * 0.05, z * 0.05, 3) * 0.6;
    // Foreground shelf: basalt slabs stepping down into the lake.
    let slab = ridged(x * 0.22 + 0.3 * z * 0.1, z * 0.5, 5);
    let blocks = (fbm2(x * 0.9, z * 0.9, 2) * 3.0).fract();
    let shelf = (z - 4.6) * 0.16 + 0.1 + (slab - 0.45) * 0.8 + (blocks - 0.5).abs() * 0.18 + (ridged(x * 2.4, z * 2.4, 3) - 0.5) * 0.14;
    h = smax(h, shelf, 0.4);
    // Side walls: steep, with ridged tops (3D displacement breaks them up).
    let flute = |x: f32, z: f32| ridged(x * 0.12, z * 0.22, 4);
    let left = (-x - 16.0 - (fbm2(z * 0.04, 1.3, 3) - 0.5) * 10.0) * 2.4 + flute(x, z) * 4.0;
    let left = left.min(26.0 + ridged(x * 0.04, z * 0.04, 5) * 22.0);
    h = smax(h, left, 1.5);
    let right = (x - 20.0 - (fbm2(z * 0.05, 7.1, 3) - 0.5) * 12.0) * 2.0 + flute(x + 40.0, z) * 3.5;
    let right = right.min(18.0 + ridged(x * 0.05 + 3.0, z * 0.05, 5) * 20.0);
    h = smax(h, right, 1.5);
    // Far range: high to the sides, a low saddle around the sun.
    let saddle = 1.0 - (-(x + 10.0).powi(2) / 4000.0).exp() * 0.85;
    let far = (-z - 150.0) * 0.9 + ridged(x * 0.025, z * 0.025, 6) * 55.0 * saddle;
    let far = far.min(4.0 + ridged(x * 0.02 + 7.0, z * 0.02, 6) * 70.0 * saddle);
    h = smax(h, far, 3.0);
    // Sea stacks in the sun's path.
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

/// A height-field point pushed along its normal by 3D noise, more on steep
/// faces: cliffs stop reading as a height field.
fn terrain_point(x: f32, z: f32) -> Vec3 {
    let y = terrain_height(x, z);
    let e = 0.08;
    let n = normalize([
        -(terrain_height(x + e, z) - terrain_height(x - e, z)),
        2.0 * e,
        -(terrain_height(x, z + e) - terrain_height(x, z - e)),
    ]);
    let steep = (1.0 - n[1]).clamp(0.0, 1.0).powf(0.7);
    let d = steep * ((noise3(x * 0.07, y * 0.07, z * 0.07) - 0.5) * 6.0 + (noise3(x * 0.3, y * 0.3, z * 0.3) - 0.5) * 1.6 + (noise3(x * 1.1, y * 1.1, z * 1.1) - 0.5) * 0.35);
    [x + n[0] * d, y + n[1] * d, z + n[2] * d]
}

/// Mesh under construction: shared vertex and index buffers, one BLAS per
/// part (first index, count, object-to-world transform).
#[derive(Default)]
struct Build {
    verts: Vec<[f32; 4]>,
    normals: Vec<[f32; 4]>,
    indices: Vec<u32>,
    parts: Vec<(u32, u32, [f32; 12])>,
}

const IDENTITY: [f32; 12] = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0];

impl Build {
    fn begin(&self) -> (u32, u32) {
        (self.verts.len() as u32, self.indices.len() as u32)
    }

    fn end(&mut self, start: (u32, u32), transform: [f32; 12]) {
        let count = self.indices.len() as u32 - start.1;
        self.parts.push((start.1, count, transform));
    }

    /// A grid of points (row-major, `nx + 1` per row) with smooth normals
    /// from its own triangles.
    fn grid(&mut self, points: &[Vec3], nx: usize, nz: usize) {
        let base = self.verts.len() as u32;
        let mut acc = vec![[0.0f32; 3]; points.len()];
        let row = nx + 1;
        for j in 0..nz {
            for i in 0..nx {
                let a = j * row + i;
                for tri in [[a, a + 1, a + row], [a + 1, a + row + 1, a + row]] {
                    let (p0, p1, p2) = (points[tri[0]], points[tri[1]], points[tri[2]]);
                    let n = cross(std::array::from_fn(|k| p1[k] - p0[k]), std::array::from_fn(|k| p2[k] - p0[k]));
                    for &v in &tri {
                        for k in 0..3 {
                            acc[v][k] += n[k];
                        }
                    }
                    self.indices.extend(tri.iter().map(|&v| base + v as u32));
                }
            }
        }
        for (p, n) in points.iter().zip(&acc) {
            let n = normalize(*n);
            self.verts.push([p[0], p[1], p[2], 0.0]);
            self.normals.push([n[0], n[1], n[2], 0.0]);
        }
    }
}

/// The terrain in two BLASes: a coarse far grid with a hole where a dense
/// shore patch (with a skirt against cracks) takes over.
fn terrain(build: &mut Build) {
    let (nx, nz) = (420usize, 340usize);
    let warp = |u: f32| u.signum() * u.abs().powf(1.5);
    let xs: Vec<f32> = (0..=nx).map(|i| 0.6 + 200.0 * warp(i as f32 / nx as f32 * 2.0 - 1.0)).collect();
    let zs: Vec<f32> = (0..=nz).map(|j| 32.0 - (j as f32 / nz as f32).powf(1.7) * 330.0).collect();
    let pick = |values: &[f32], target: f32| values.iter().enumerate().min_by(|a, b| (a.1 - target).abs().total_cmp(&(b.1 - target).abs())).unwrap().0;
    let (i0, i1) = (pick(&xs, -28.0), pick(&xs, 30.0));
    let (j0, j1) = (pick(&zs, 26.0), pick(&zs, -26.0));
    // Far.
    let start = build.begin();
    let points: Vec<Vec3> = zs.iter().flat_map(|&z| xs.iter().map(move |&x| terrain_point(x, z))).collect();
    let before = build.indices.len();
    build.grid(&points, nx, nz);
    // Drop the far quads under the shore patch.
    let row = nx;
    let kept: Vec<u32> = build.indices[before..]
        .chunks(6)
        .enumerate()
        .filter(|(q, _)| {
            let (i, j) = (q % row, q / row);
            !(i >= i0 && i < i1 && j >= j0 && j < j1)
        })
        .flat_map(|(_, quad)| quad.to_vec())
        .collect();
    build.indices.truncate(before);
    build.indices.extend(kept);
    // Shore patch (the near LOD, ~0.15 m) in the same BLAS: one terrain
    // structure, so rays never traverse two overlapping ones.
    let (x0, x1, z0, z1) = (xs[i0], xs[i1], zs[j0], zs[j1]);
    let (mx, mz) = (((x1 - x0) / 0.15) as usize, ((z0 - z1) / 0.15) as usize);
    let points: Vec<Vec3> = (0..=mz)
        .flat_map(|j| {
            let z = z0 + (z1 - z0) * j as f32 / mz as f32;
            (0..=mx).map(move |i| terrain_point(x0 + (x1 - x0) * i as f32 / mx as f32, z))
        })
        .collect();
    let rim: Vec<Vec3> = (0..mx)
        .map(|i| points[i])
        .chain((0..mz).map(|j| points[j * (mx + 1) + mx]))
        .chain((0..mx).map(|i| points[mz * (mx + 1) + mx - i]))
        .chain((0..mz).map(|j| points[(mz - j) * (mx + 1)]))
        .collect();
    build.grid(&points, mx, mz);
    let base = build.verts.len() as u32;
    for p in &rim {
        build.verts.push([p[0], p[1], p[2], 0.0]);
        build.verts.push([p[0], p[1] - 1.5, p[2], 0.0]);
        build.normals.push([0.0, 1.0, 0.0, 0.0]);
        build.normals.push([0.0, 1.0, 0.0, 0.0]);
    }
    let n = rim.len() as u32;
    for k in 0..n {
        let (a, b) = (base + 2 * k, base + 2 * ((k + 1) % n));
        build.indices.extend_from_slice(&[a, b, a + 1, b, b + 1, a + 1]);
    }
    build.end(start, IDENTITY);
}

/// A tube swept along `points`, material id `tube + 1` in `vert.w`.
fn tube_mesh(points: &[Vec3], radius: f32, tube: u32, build: &mut Build) {
    let sides = 16u32;
    let base = build.verts.len() as u32;
    for (i, p) in points.iter().enumerate() {
        let next = points[(i + 1).min(points.len() - 1)];
        let prev = points[i.saturating_sub(1)];
        let t = normalize([next[0] - prev[0], next[1] - prev[1], next[2] - prev[2]]);
        let up = if t[1].abs() > 0.9 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] };
        let b = normalize(cross(t, up));
        let nrm = cross(b, t);
        for s in 0..sides {
            let a = s as f32 / sides as f32 * std::f32::consts::TAU;
            let d: Vec3 = std::array::from_fn(|k| b[k] * a.cos() + nrm[k] * a.sin());
            build.verts.push([p[0] + d[0] * radius, p[1] + d[1] * radius, p[2] + d[2] * radius, (tube + 1) as f32]);
            build.normals.push([d[0], d[1], d[2], 0.0]);
        }
    }
    for i in 0..points.len() as u32 - 1 {
        for s in 0..sides {
            let a = base + i * sides + s;
            let b = base + i * sides + (s + 1) % sides;
            build.indices.extend_from_slice(&[a, a + sides, b, b, a + sides, b + sides]);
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
        Tube { points: ring([-7.5, -1.2, -26.0], 6.5, 0.35, 160), radius: 0.16, color: [1.0, 0.07, 0.42], intensity: 7.0 },
        Tube { points: ring([11.0, -3.0, -44.0], 9.5, -0.45, 200), radius: 0.2, color: [0.08, 0.62, 1.0], intensity: 6.0 },
        Tube { points: stroke([-16.0, 0.55, -17.0], 22.0, -0.12, 0.12, 120), radius: 0.08, color: [1.0, 0.38, 0.05], intensity: 8.0 },
        Tube { points: stroke([4.0, 0.9, -34.0], 26.0, 0.18, 0.2, 140), radius: 0.09, color: [0.55, 0.18, 1.0], intensity: 8.0 },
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
    fog: vec4f,       // base density, height scale, mist, anisotropy
    fog2: vec4f,      // haze bank density, bank height scale
    hero: vec4f,      // centre, bounding radius
    sky_params: vec4f,// HDRI on, intensity, rotation
    half: vec4f,      // half-res size, this frame's source offset in each 2x2
    balls: array<vec4f, 6>, // hero metaballs: offset from centre, radius
};
struct Seg { a: vec4f, b: vec4f, color: vec4f };

@group(0) @binding(0) var<uniform> pt: Pt;
@group(0) @binding(1) var scene_as: acceleration_structure;
@group(0) @binding(2) var<storage, read> verts: array<vec4f>;
@group(0) @binding(3) var<storage, read> indices: array<u32>;
@group(0) @binding(4) var<storage, read> normals: array<vec4f>;
@group(0) @binding(5) var<storage, read> segs: array<Seg>;
@group(0) @binding(6) var hdri: texture_2d<f32>;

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

// ---- sky: an HDRI when given, else a dusk gradient with an afterglow
// band on the sun's side
fn sky_hdri(d: vec3f) -> vec3f {
    let size = vec2f(textureDimensions(hdri));
    let u = fract(atan2(d.x, -d.z) / (2.0 * PI) + 0.5 + pt.sky_params.z / (2.0 * PI));
    let v = acos(clamp(d.y, -1.0, 1.0)) / PI;
    let p = min(vec2i(vec2f(u, v) * size), vec2i(size) - 1);
    return textureLoad(hdri, p, 0).rgb * pt.sky_params.y;
}
fn sky(d: vec3f) -> vec3f {
    if (pt.sky_params.x > 0.5) { return sky_hdri(d); }
    let y = d.y;
    let h = max(y, 0.0);
    let zenith = vec3f(0.004, 0.007, 0.022);
    let mid = vec3f(0.035, 0.016, 0.045);
    let horizon = vec3f(1.1, 0.32, 0.12);
    let az = max(dot(normalize(d.xz + vec2f(1e-5)), normalize(pt.sun.xz)), 0.0);
    let warm = 0.08 + 0.92 * pow(az, 6.0);
    let cool_horizon = vec3f(0.07, 0.045, 0.11);
    var c = mix(mix(cool_horizon, horizon, warm), mid * (0.4 + 0.6 * warm), smoothstep(0.0, 0.14, h));
    c = mix(c, zenith, smoothstep(0.05, 0.45, h));
    let mu = max(dot(d, pt.sun.xyz), 0.0);
    c += vec3f(2.0, 0.75, 0.28) * pow(mu, 64.0) + vec3f(0.6, 0.22, 0.08) * pow(mu, 12.0) * 0.25;
    c += vec3f(0.8, 0.18, 0.34) * exp(-abs(y) * 40.0) * 0.35 * warm;
    if (y < 0.0) { c = mix(c, vec3f(0.02, 0.01, 0.014), smoothstep(0.0, 0.08, -y)); }
    return c;
}
fn sun_radiance(d: vec3f) -> vec3f {
    if (pt.sky_params.x > 0.5) { return vec3f(0.0); }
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
        let b = pt.balls[i];
        d = smin(d, length(p - c - b.xyz) - b.w, 0.5);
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

fn id_of(v: u32) -> u32 { return u32(verts[v].w + 0.5); }
fn mesh_hit(o: vec3f, d: vec3f, tmax: f32) -> Hit {
    var rq: ray_query;
    rayQueryInitialize(&rq, scene_as, RayDesc(RAY_FLAG_FORCE_OPAQUE, 0xFFu, 0.0, tmax, o, d));
    rayQueryProceed(&rq);
    let h = rayQueryGetCommittedIntersection(&rq);
    var hit: Hit;
    hit.t = FAR * 10.0; hit.kind = K_SKY; hit.tube = 0u;
    if (h.kind == RAY_QUERY_INTERSECTION_NONE) { return hit; }
    let i = (h.instance_custom_data + h.primitive_index) * 3u;
    let i0 = indices[i]; let i1 = indices[i + 1u]; let i2 = indices[i + 2u];
    let bc = h.barycentrics;
    let local = normals[i0].xyz * (1.0 - bc.x - bc.y) + normals[i1].xyz * bc.x + normals[i2].xyz * bc.y;
    var n = normalize((h.object_to_world * vec4f(local, 0.0)).xyz);
    if (dot(n, d) > 0.0 && id_of(i0) == 0u) { n = -n; }
    let id = id_of(i0);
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
    var a = mix(vec3f(0.022, 0.022, 0.024), vec3f(0.075, 0.073, 0.072), grain * grain);
    a *= 0.7 + 0.6 * vnoise(p * 30.0);
    a = mix(a, vec3f(0.11, 0.08, 0.06), smoothstep(0.7, 0.85, streak) * 0.4);
    // Wet band near the waterline: darker.
    a *= mix(0.55, 1.0, smoothstep(0.05, 0.6, p.y));
    return a;
}
fn rock_normal(p: vec3f, n: vec3f) -> vec3f {
    // 3D bump at chip scale (~0.2 m); fine grain lives in the albedo.
    let e = 0.02;
    let q = p * 4.0;
    let f0 = fbm2(q);
    let g = vec3f(fbm2(q + vec3f(e, 0.0, 0.0)) - f0, fbm2(q + vec3f(0.0, e, 0.0)) - f0, fbm2(q + vec3f(0.0, 0.0, e)) - f0) / e;
    let bump = g * 0.5;
    return normalize(n - (bump - n * dot(bump, n)));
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

// ---- tubes: a gas core inside a glass sleeve
fn neon_radiance(hit: Hit, d: vec3f) -> vec3f {
    let c = abs(dot(hit.n, d));
    let x2 = max(1.0 - c * c, 0.0);
    let core = exp(-x2 / 0.07);
    let col = tube_emission(hit.tube);
    let hot = mix(col, vec3f(luminance(col)) * 1.3, 0.45);
    let fr = fresnel_dielectric(c, 1.0 / 1.5);
    return (hot * core * 2.4 + col * (0.16 + 0.12 * c)) * (1.0 - fr) + fr * sky(reflect(d, hit.n));
}

// ---- haze: thin everywhere, a mist layer on the water and a bank between
// the shore and the stacks, so shafts read and the blacks stay deep
fn froxel_depth(z: f32) -> f32 { return 0.4 * pow(FAR * 0.25 / 0.4, z / 64.0); }
fn hg(c: f32, g: f32) -> f32 { let d = 1.0 + g * g - 2.0 * g * c; return (1.0 - g * g) / (4.0 * PI * d * sqrt(d)); }
fn density(p: vec3f) -> f32 {
    let y = max(p.y, 0.0);
    let t = pt.cam.w;
    let base = pt.fog.x * exp(-y / pt.fog.y);
    let wisp = fbm2(p * vec3f(0.16, 0.45, 0.16) + vec3f(t * 0.05, 0.0, t * 0.08));
    let mist = pt.fog.z * exp(-y / 0.8) * smoothstep(0.3, 0.75, wisp);
    let in_bank = smoothstep(-6.0, -18.0, p.z) * smoothstep(-115.0, -75.0, p.z) * smoothstep(30.0, 14.0, abs(p.x + 4.0));
    let bank = pt.fog2.x * in_bank * exp(-y / pt.fog2.y) * (0.4 + 1.2 * fbm2(p * 0.035 + vec3f(t * 0.01, 0.0, 0.0)));
    return base + mist + bank;
}

/// Previous-frame uv of a world point.
fn reproject(world: vec3f) -> vec2f {
    let clip = pt.prev_view_proj * vec4f(world, 1.0);
    return clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5;
}
/// The full-resolution pixel a half-resolution pixel shades this frame.
fn source_pixel(q: vec2u) -> vec2i {
    return min(vec2i(q * 2u + vec2u(pt.half.zw)), vec2i(pt.res.xy) - 1);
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
    let view_dir = r.d;
    var emit = vec3f(0.0);
    var spectral = false;
    var ior = 1.5;
    var diffuse = vec4f(0.0);
    var nrm = vec3f(0.0, 1.0, 0.0);
    var modulation = vec3f(0.0);
    var refracted = 0.0;
    var path = 0.0;
    var fog_path = 0.0;
    var fog_weight = 1.0;
    for (var bounce = 0; bounce < 6; bounce++) {
        let hit = trace_scene(r.o, r.d, true);
        path += min(hit.t, FAR);
        fog_path += min(hit.t, FAR) * fog_weight;
        if (hit.kind == K_SKY) {
            emit += r.thr * (sky(r.d) + sun_radiance(r.d));
            break;
        }
        if (hit.kind == K_TUBE) {
            emit += r.thr * neon_radiance(hit, r.d);
            break;
        }
        if (hit.kind == K_ROCK) {
            let n = rock_normal(hit.pos, hit.n);
            diffuse = vec4f(hit.pos, 1.0);
            nrm = n;
            modulation = r.thr * rock_albedo(hit.pos, n);
            break;
        }
        if (hit.kind == K_LAKE) {
            // A little micro-roughness, resolved over frames.
            let n = normalize(hit.n + (vec3f(rnd(), 0.0, rnd()) - vec3f(0.5, 0.0, 0.5)) * 0.03);
            let c = max(-dot(r.d, n), 0.0);
            r.thr *= fresnel_metal(LAKE_F0, c);
            r.d = reflect(r.d, n);
            r.o = hit.pos + hit.n * 0.002;
            fog_weight *= 0.15;
            continue;
        }
        if (!spectral) {
            let l = 380.0 + 340.0 * rnd();
            r.thr *= spectral_weight(l);
            ior = glass_ior(l);
            spectral = true;
        }
        refracted = 1.0;
        r = glass_event(hit, r, ior);
        emit += glass_reflection;
        if (max(r.thr.x, max(r.thr.y, r.thr.z)) <= 0.0) { break; }
    }
    path = min(path, FAR);
    textureStore(o_pos, pix, diffuse);
    textureStore(o_norm, pix, vec4f(nrm, 0.0));
    textureStore(o_mod, pix, vec4f(modulation, refracted));
    // Alpha: the haze path (reflected legs count lightly).
    textureStore(o_emit, pix, vec4f(min(emit, vec3f(60000.0)), min(fog_path, FAR)));
    // The virtual point: where the image sits along the camera ray (the
    // mirror image for reflections). History reprojects by it.
    textureStore(o_prim, pix, vec4f(pt.cam.xyz + view_dir * path, path));
}
"#;

const RESERVOIRS: &str = r#"
struct Di { seg: u32, u: f32, w: f32, m: f32 };
// xv: visible point, W; xs: sample point, M; ns: sample normal, sky flag;
// l: radiance leaving the sample towards xv.
struct Gi { xv: vec4f, xs: vec4f, ns: vec4f, l: vec4f };
@group(1) @binding(0) var g_pos: texture_2d<f32>;
@group(1) @binding(1) var g_norm: texture_2d<f32>;
@group(1) @binding(2) var g_prim: texture_2d<f32>;
@group(1) @binding(3) var<storage, read> di_prev: array<Di>;
@group(1) @binding(4) var<storage, read_write> di_cur: array<Di>;
@group(1) @binding(5) var<storage, read> gi_prev: array<Gi>;
@group(1) @binding(6) var<storage, read_write> gi_cur: array<Gi>;

fn di_target(s: u32, u: f32, p: vec3f, n: vec3f) -> f32 { return luminance(segment_light(s, u, p, n)); }
fn gi_target(g: Gi, p: vec3f, n: vec3f) -> f32 {
    return luminance(g.l.rgb) * max(dot(n, normalize(g.xs.xyz - p)), 0.0);
}
/// |d omega_q / d omega_r| for a sample seen from xq instead of xr.
fn gi_jacobian(g: Gi, xq: vec3f, xr: vec3f) -> f32 {
    if (g.ns.w > 0.5) { return 1.0; }
    let vq = xq - g.xs.xyz; let vr = xr - g.xs.xyz;
    let dq2 = max(dot(vq, vq), 1e-6); let dr2 = max(dot(vr, vr), 1e-6);
    let cq = abs(dot(g.ns.xyz, vq)) * inverseSqrt(dq2);
    let cr = abs(dot(g.ns.xyz, vr)) * inverseSqrt(dr2);
    return (cq * dr2) / max(cr * dq2, 1e-6);
}

/// One cosine-sampled path vertex: where it lands and what leaves it.
fn gi_sample(p: vec3f, n: vec3f) -> Gi {
    var g: Gi;
    let o = p + n * 0.01;
    let d = cosine_dir(n);
    let hit = trace_scene(o, d, false);
    g.xv = vec4f(p, 0.0);
    if (hit.kind == K_SKY) {
        g.xs = vec4f(p + d * FAR * 0.5, 1.0);
        g.ns = vec4f(-d, 1.0);
        g.l = vec4f(sky(d), 0.0);
        return g;
    }
    g.xs = vec4f(hit.pos, 1.0);
    g.ns = vec4f(hit.n, 0.0);
    if (hit.kind == K_TUBE) { g.l = vec4f(0.0); return g; }
    if (hit.kind == K_LAKE) {
        g.l = vec4f(fresnel_metal(LAKE_F0, max(-dot(d, hit.n), 0.0)) * sky(reflect(d, hit.n)), 0.0);
        return g;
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
    g.l = vec4f(a * e, 0.0);
    return g;
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
    let hw = u32(pt.half.x); let hh = u32(pt.half.y);
    if (id.x >= hw || id.y >= hh) { return; }
    let idx = id.y * hw + id.x;
    seed_pixel(id.xy, 2u);
    let s = source_pixel(id.xy);
    let gp = textureLoad(g_pos, s, 0);
    var di: Di; di.seg = 0u; di.u = 0.0; di.w = 0.0; di.m = 0.0;
    var gi: Gi;
    if (gp.w < 0.5) { di_cur[idx] = di; gi_cur[idx] = gi; return; }
    let p = gp.xyz;
    let n = textureLoad(g_norm, s, 0).xyz;

    // DI: eight candidates over the segment lights.
    let count = u32(pt.misc.x);
    var wsum = 0.0; var chosen = 0.0;
    for (var i = 0; i < 8; i++) {
        let seg = min(u32(rnd() * f32(count)), count - 1u);
        let u = rnd();
        let ph = di_target(seg, u, p, n);
        let wi = ph * f32(count);
        wsum += wi;
        if (rnd() * wsum < wi) { di.seg = seg; di.u = u; chosen = ph; }
    }
    di.m = 8.0;

    // GI: one new path vertex on one 8x8 tile in four (a quarter of the rays
    // per frame; tiles keep SIMD groups coherent). The rest live on reuse.
    var fresh: Gi;
    fresh.xv = vec4f(p, 0.0);
    var g_m = 0.0;
    if ((((id.x >> 3u) & 1u) + 2u * ((id.y >> 3u) & 1u)) == u32(pt.jitter.z) % 4u) {
        fresh = gi_sample(p, n);
        g_m = 1.0;
    }
    var g_chosen = fresh;
    var g_p = gi_target(fresh, p, n);
    var g_wsum = luminance(fresh.l.rgb) * PI * g_m;

    // Temporal: reproject the virtual point, validate by the visible point.
    let uv = reproject(textureLoad(g_prim, s, 0).xyz);
    let pp = vec2i(uv * pt.res.xy) / 2;
    if (pt.jitter.w < 0.5 && all(pp >= vec2i(0)) && all(pp < vec2i(i32(hw), i32(hh)))) {
        let j = u32(pp.y) * hw + u32(pp.x);
        let gq = gi_prev[j];
        if (gq.xs.w > 0.0 && distance(gq.xv.xyz, p) < 0.03 * distance(p, pt.cam.xyz) + 0.05) {
            let q = di_prev[j];
            if (q.m > 0.0) {
                let m = min(q.m, 20.0 * di.m);
                let ph = di_target(q.seg, q.u, p, n);
                let wi = ph * q.w * m;
                wsum += wi;
                if (rnd() * wsum < wi) { di.seg = q.seg; di.u = q.u; chosen = ph; }
                di.m += m;
            }
            let jac = gi_jacobian(gq, p, gq.xv.xyz);
            if (jac > 0.1 && jac < 10.0) {
                let m = min(gq.xs.w, 30.0);
                let ph = gi_target(gq, p, n);
                let wi = ph * gq.xv.w * m * jac;
                g_wsum += wi;
                if (rnd() * g_wsum < wi) { g_chosen = gq; g_p = ph; }
                g_m += m;
            }
        }
    }
    di.w = select(0.0, wsum / (di.m * chosen), chosen > 0.0);
    di_cur[idx] = di;
    gi = g_chosen;
    gi.xv = vec4f(p, select(0.0, g_wsum / (g_m * g_p), g_p > 0.0));
    gi.xs.w = g_m;
    gi_cur[idx] = gi;
}
"#;

const PHOTON: &str = r#"
@group(1) @binding(0) var g_pos: texture_2d<f32>;
@group(1) @binding(1) var<storage, read_write> caustic: array<atomic<u32>>;
@group(1) @binding(2) var<storage, read_write> caustic_vol: array<atomic<u32>>;

fn splat(p: vec3f, n: vec3f, power: vec3f) {
    let clip = pt.view_proj * vec4f(p, 1.0);
    if (clip.w <= 0.0) { return; }
    let uv = clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5;
    let px = vec2i(uv * pt.res.xy - pt.jitter.xy);
    if (any(px < vec2i(0)) || any(px >= vec2i(pt.res.xy))) { return; }
    let gp = textureLoad(g_pos, px, 0);
    let t = distance(pt.cam.xyz, p);
    if (gp.w < 0.5 || distance(gp.xyz, p) > 0.015 * t + 0.03) { return; }
    let v = normalize(pt.cam.xyz - p);
    let pixel_angle = 2.0 * tan(0.5 * pt.misc.w) / pt.res.y;
    let area = pow(t * pixel_angle, 2.0) / max(abs(dot(n, v)), 0.2);
    let e = power / area / PI * 1024.0;
    let i = (u32(px.y) * u32(pt.res.x) + u32(px.x)) * 3u;
    atomicAdd(&caustic[i], u32(min(e.r, 4e6)));
    atomicAdd(&caustic[i + 1u], u32(min(e.g, 4e6)));
    atomicAdd(&caustic[i + 2u], u32(min(e.b, 4e6)));
}

/// A photon's flight through the haze after a specular event: in-scatter
/// into the froxels it crosses (radiance gain per metre, like the haze).
fn splat_volume(a: vec3f, dir: vec3f, len_in: f32, power: vec3f) {
    let len = min(len_in, 40.0);
    if (len < 1e-3) { return; }
    let steps = 6;
    let dl = len / f32(steps);
    let span = log(FAR * 0.25 / 0.4);
    let tan_half = tan(0.5 * pt.misc.w);
    let aspect = pt.res.z / pt.res.w;
    for (var k = 0; k < steps; k++) {
        let x = a + dir * (f32(k) + rnd()) * dl;
        let sigma = density(x) * 0.95;
        if (sigma < 1e-5) { continue; }
        let clip = pt.view_proj * vec4f(x, 1.0);
        if (clip.w <= 0.0) { continue; }
        let uv = clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5;
        if (any(uv < vec2f(0.0)) || any(uv >= vec2f(1.0))) { continue; }
        let t = distance(pt.cam.xyz, x);
        let z = log(max(t, 0.4) / 0.4) / span * 64.0;
        if (z >= 64.0) { continue; }
        let volume = (t * 2.0 * tan_half * aspect / 128.0) * (t * 2.0 * tan_half / 72.0) * (t * span / 64.0);
        let phase = hg(dot(dir, normalize(pt.cam.xyz - x)), 0.5);
        let gain = power * dl * sigma * phase / max(volume, 1e-4) * 1024.0;
        let cell = (u32(z) * 72u + u32(uv.y * 72.0)) * 128u + u32(uv.x * 128.0);
        atomicAdd(&caustic_vol[cell * 3u], u32(min(gain.r, 4e6)));
        atomicAdd(&caustic_vol[cell * 3u + 1u], u32(min(gain.g, 4e6)));
        atomicAdd(&caustic_vol[cell * 3u + 2u], u32(min(gain.b, 4e6)));
    }
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
    let count = 32768u;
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
        if (spectral) { splat_volume(r.o, r.d, hit.t, power * r.thr); }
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
struct Di { seg: u32, u: f32, w: f32, m: f32 };
struct Gi { xv: vec4f, xs: vec4f, ns: vec4f, l: vec4f };
@group(1) @binding(0) var g_pos: texture_2d<f32>;
@group(1) @binding(1) var g_norm: texture_2d<f32>;
@group(1) @binding(2) var<storage, read> di_res: array<Di>;
@group(1) @binding(3) var<storage, read> gi_res: array<Gi>;
@group(1) @binding(4) var<storage, read> caustic: array<u32>;
@group(1) @binding(5) var o_irr: texture_storage_2d<rgba16float, write>;

fn gi_target(g: Gi, p: vec3f, n: vec3f) -> f32 {
    return luminance(g.l.rgb) * max(dot(n, normalize(g.xs.xyz - p)), 0.0);
}
fn gi_jacobian(g: Gi, xq: vec3f, xr: vec3f) -> f32 {
    if (g.ns.w > 0.5) { return 1.0; }
    let vq = xq - g.xs.xyz; let vr = xr - g.xs.xyz;
    let dq2 = max(dot(vq, vq), 1e-6); let dr2 = max(dot(vr, vr), 1e-6);
    let cq = abs(dot(g.ns.xyz, vq)) * inverseSqrt(dq2);
    let cr = abs(dot(g.ns.xyz, vr)) * inverseSqrt(dr2);
    return (cq * dr2) / max(cr * dq2, 1e-6);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
    let hw = u32(pt.half.x); let hh = u32(pt.half.y);
    if (id.x >= hw || id.y >= hh) { return; }
    let q = vec2i(id.xy);
    seed_pixel(id.xy, 3u);
    let s = source_pixel(id.xy);
    let gp = textureLoad(g_pos, s, 0);
    if (gp.w < 0.5) { textureStore(o_irr, q, vec4f(0.0)); return; }
    let p = gp.xyz;
    let n = textureLoad(g_norm, s, 0).xyz;
    let o = p + n * 0.01;
    let dist_cam = distance(p, pt.cam.xyz);
    var e = vec3f(0.0);

    // Spatial reuse of both reservoirs over four neighbours.
    var di = di_res[id.y * hw + id.x];
    var d_wsum = 0.0; var d_p = 0.0; var d_m = 0.0;
    if (di.m > 0.0) {
        d_p = luminance(segment_light(di.seg, di.u, p, n));
        d_wsum = d_p * di.w * di.m;
        d_m = di.m;
    }
    var gi = gi_res[id.y * hw + id.x];
    var g_p = gi_target(gi, p, n);
    var g_wsum = g_p * gi.xv.w * gi.xs.w;
    var g_m = gi.xs.w;
    for (var k = 0; k < 4; k++) {
        let a = 2.0 * PI * rnd();
        let rad = 1.5 + 7.0 * sqrt(rnd());
        let nq = q + vec2i(vec2f(cos(a), sin(a)) * rad);
        if (any(nq < vec2i(0)) || any(nq >= vec2i(i32(hw), i32(hh)))) { continue; }
        let ns = source_pixel(vec2u(nq));
        let qp = textureLoad(g_pos, ns, 0);
        if (qp.w < 0.5) { continue; }
        let qn = textureLoad(g_norm, ns, 0).xyz;
        if (dot(qn, n) < 0.9 || abs(dot(qp.xyz - p, n)) > 0.05 * (1.0 + dist_cam * 0.05)) { continue; }
        let j = u32(nq.y) * hw + u32(nq.x);
        let qd = di_res[j];
        if (qd.m > 0.0) {
            let ph = luminance(segment_light(qd.seg, qd.u, p, n));
            let wi = ph * qd.w * qd.m;
            d_wsum += wi;
            d_m += qd.m;
            if (rnd() * d_wsum < wi) { di.seg = qd.seg; di.u = qd.u; d_p = ph; }
        }
        let qg = gi_res[j];
        if (qg.xs.w > 0.0) {
            let jac = gi_jacobian(qg, p, qg.xv.xyz);
            if (jac > 0.1 && jac < 10.0) {
                let ph = gi_target(qg, p, n);
                let wi = ph * qg.xv.w * qg.xs.w * jac;
                g_wsum += wi;
                g_m += qg.xs.w;
                if (rnd() * g_wsum < wi) { gi = qg; g_p = ph; }
            }
        }
    }
    if (d_p > 0.0) {
        let big_w = d_wsum / (d_m * d_p);
        let seg = segs[di.seg];
        let x = mix(seg.a.xyz, seg.b.xyz, di.u);
        let l = x - o;
        let dist = length(l);
        let contribution = segment_light(di.seg, di.u, p, n) * big_w;
        if (luminance(contribution) > 2e-4 && !occluded(o, l / dist, max(dist - seg.a.w * 1.6, 0.0))) {
            e += contribution;
        }
    }
    if (g_p > 0.0) {
        let big_w = g_wsum / (g_m * g_p);
        let c = max(dot(n, normalize(gi.xs.xyz - p)), 0.0);
        e += min(gi.l.rgb * c / PI * big_w, vec3f(8.0));
    }
    // Sun, soft shadows from the disk.
    let c = dot(n, pt.sun.xyz);
    if (c > 0.0 && sun_visible(p, n)) { e += pt.sun_color.rgb * c / PI; }
    // Caustics: every photon that landed in this 2x2 block (not just the
    // source pixel), so none are wasted at half-res shading.
    var ca = vec3f(0.0);
    let base = vec2i(q * 2);
    for (var k = 0; k < 4; k++) {
        let c = min(base + vec2i(k & 1, k >> 1), vec2i(pt.res.xy) - 1);
        let ci = (u32(c.y) * u32(pt.res.x) + u32(c.x)) * 3u;
        ca += vec3f(f32(caustic[ci]), f32(caustic[ci + 1u]), f32(caustic[ci + 2u]));
    }
    e += ca / 4096.0;
    textureStore(o_irr, q, vec4f(min(e, vec3f(5000.0)), 1.0));
}
"#;

const TEMPORAL: &str = r#"
@group(1) @binding(0) var irr_half: texture_2d<f32>;
@group(1) @binding(1) var g_pos: texture_2d<f32>;
@group(1) @binding(2) var g_norm: texture_2d<f32>;
@group(1) @binding(3) var g_prim: texture_2d<f32>;
@group(1) @binding(4) var g_prim_prev: texture_2d<f32>;
@group(1) @binding(5) var hist_prev: texture_2d<f32>;
@group(1) @binding(6) var g_mod: texture_2d<f32>;
@group(1) @binding(7) var o_hist: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
    if (f32(id.x) >= pt.res.x || f32(id.y) >= pt.res.y) { return; }
    let pix = vec2i(id.xy);
    let gp = textureLoad(g_pos, pix, 0);
    if (gp.w < 0.5) { textureStore(o_hist, pix, vec4f(0.0)); return; }
    let n = textureLoad(g_norm, pix, 0).xyz;
    let dist_cam = distance(gp.xyz, pt.cam.xyz);
    // Joint-bilateral upsample of this frame's half-resolution shading.
    let off = vec2i(pt.half.zw);
    let q0 = vec2i(floor(vec2f(pix - off) * 0.5));
    let hmax = vec2i(pt.half.xy) - 1;
    var sum = vec3f(0.0); var wsum = 0.0;
    var nearest = vec3f(0.0); var best = 1e9;
    for (var dy = 0; dy <= 1; dy++) {
        for (var dx = 0; dx <= 1; dx++) {
            let q = clamp(q0 + vec2i(dx, dy), vec2i(0), hmax);
            let s = min(q * 2 + off, vec2i(pt.res.xy) - 1);
            let gs = textureLoad(g_pos, s, 0);
            if (gs.w < 0.5) { continue; }
            let ns = textureLoad(g_norm, s, 0).xyz;
            let d = vec2f(s - pix);
            let wb = max(1.0 - abs(d.x) * 0.5, 0.0) * max(1.0 - abs(d.y) * 0.5, 0.0) + 1e-3;
            let plane = abs(dot(gs.xyz - gp.xyz, n));
            let w = wb * pow(max(dot(n, ns), 0.0), 16.0) * exp(-plane / (0.02 * dist_cam + 0.02));
            let v = textureLoad(irr_half, q, 0).rgb;
            sum += v * w; wsum += w;
            if (dot(d, d) < best) { best = dot(d, d); nearest = v; }
        }
    }
    let cur = select(nearest, sum / max(wsum, 1e-6), wsum > 1e-4);
    // History, by the virtual point; short behind the glass.
    let prim = textureLoad(g_prim, pix, 0);
    let refracted = textureLoad(g_mod, pix, 0).a > 0.5;
    var len = 0.0;
    var hist = vec3f(0.0);
    let uv = reproject(prim.xyz);
    let pp = vec2i(uv * pt.res.xy);
    if (pt.jitter.w < 0.5 && all(pp >= vec2i(0)) && all(pp < vec2i(pt.res.xy))) {
        let prev_prim = textureLoad(g_prim_prev, pp, 0);
        if (distance(prev_prim.xyz, prim.xyz) < 0.02 * prim.w + 0.05) {
            let hp = textureLoad(hist_prev, pp, 0);
            hist = hp.rgb; len = hp.a;
        }
    }
    len = min(len + 1.0, select(64.0, 6.0, refracted));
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
@group(1) @binding(1) var<storage, read> caustic_vol: array<u32>;

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= 128u || id.y >= 72u || id.z >= 64u) { return; }
    seed_pixel(id.xy, 7u + id.z * 131u);
    let uv = (vec2f(id.xy) + 0.5) / vec2f(128.0, 72.0);
    let ndc = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
    let far = pt.inv_view_proj * vec4f(ndc, 1.0, 1.0);
    let d = normalize(far.xyz / far.w - pt.cam.xyz);
    let t = froxel_depth(f32(id.z) + rnd());
    let p = pt.cam.xyz + d * t;
    let sigma = density(p);
    var scatter = vec3f(0.0);
    if (sigma > 1e-6) {
        let vis_sun = sigma > 1e-4 && !occluded(p, pt.sun.xyz, SUN_SHADOW_DISTANCE) && hero_hit(p, pt.sun.xyz, FAR, 14) < 0.0;
        let mu = dot(d, pt.sun.xyz);
        if (vis_sun) {
            // Four scattering octaves (multiple scattering).
            var ms = 0.0; var a = 1.0; var g = pt.fog.w;
            for (var i = 0; i < 4; i++) { ms += a * hg(mu, g); a *= 0.5; g *= 0.5; }
            scatter += pt.sun_color.rgb * ms;
        }
        scatter += sky_ambient(vec3f(0.0, 1.0, 0.0)) * 0.6;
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
    // Photon caustics carried through the haze (already per metre).
    let cell = ((id.z * 72u + id.y) * 128u + id.x) * 3u;
    scatter += vec3f(f32(caustic_vol[cell]), f32(caustic_vol[cell + 1u]), f32(caustic_vol[cell + 2u])) / 1024.0;
    textureStore(o_vol, vec3i(id), vec4f(min(scatter, vec3f(60000.0)), sigma));
}
"#;

const FOG_INTEGRATE: &str = r#"
@group(1) @binding(0) var src_vol: texture_3d<f32>;
@group(1) @binding(1) var o_vol: texture_storage_3d<rgba16float, write>;


@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= 128u || id.y >= 72u) { return; }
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
@group(1) @binding(5) var g_mod: texture_2d<f32>;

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
    // Reproject by the nearest internal pixel's virtual point (mirror
    // images move with their virtual depth); clamp hard behind the glass.
    let near_px = clamp(vec2i(ip), vec2i(0), vec2i(pt.res.xy) - 1);
    let prim = textureLoad(g_prim, near_px, 0);
    let refracted = textureLoad(g_mod, near_px, 0).a > 0.5;
    let clip = pt.prev_view_proj * vec4f(prim.xyz, 1.0);
    let puv = clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5;
    var result = current;
    var len = 1.0;
    if (pt.jitter.w < 0.5 && all(puv > vec2f(0.0)) && all(puv < vec2f(1.0))) {
        let h = textureSampleLevel(hist, lin, puv, 0.0);
        let hy = to_ycocg(h.rgb);
        let gamma = select(1.25, 1.0, refracted);
        let clipped = clamp(hy, mean - sigma * gamma, mean + sigma * gamma);
        len = min(h.a + 1.0, select(48.0, 16.0, refracted));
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
    half: (u32, u32),
    uniforms: wgpu::Buffer,
    scene_group: wgpu::BindGroup,
    _blas: Vec<wgpu::Blas>,
    _tlas: wgpu::Tlas,
    _buffers: Vec<wgpu::Buffer>,
    segment_count: u32,
    caustic: wgpu::Buffer,
    caustic_vol: wgpu::Buffer,
    passes: Vec<Pass>,
    /// Bind groups per pass, [even frame, odd frame].
    groups: Vec<[wgpu::BindGroup; 2]>,
    atrous_groups: Vec<wgpu::BindGroup>,
    scene_out: Tex,
    kit: PostKit,
    optics: Optics,
    targets: FrameTargets,
    optics_frame: wgpu::Buffer,
    frame: u32,
    prev_view_proj: Mat4,
    has_hdri: bool,
    hdri_params: (f32, f32),
    pub(crate) triangles: usize,
    _textures: Vec<Tex>,
    /// Optional per-pass GPU timestamps (query set, resolve, readback).
    pub(crate) profiler: Option<(wgpu::QuerySet, wgpu::Buffer, wgpu::Buffer)>,
}

pub(crate) const PASS_NAMES: [&str; 11] = ["primary", "photons", "reservoirs", "shade", "temporal", "atrous x3", "fog", "fog-int", "compose", "taa", "resolve"];
const P_PRIMARY: usize = 0;
const P_PHOTON: usize = 1;
const P_RESERVOIRS: usize = 2;
const P_SHADE: usize = 3;
const P_TEMPORAL: usize = 4;
const P_ATROUS: usize = 5;
const P_FOG: usize = 6;
const P_FOG_INTEGRATE: usize = 7;
const P_COMPOSE: usize = 8;
const P_TAA: usize = 9;
const P_RESOLVE: usize = 10;
/// Timestamp slots: two per pass, and the optics' span at the end.
pub(crate) const TIMESTAMPS: u32 = 24;

const HERO_BOUND: f32 = 1.65;

impl FerroLake {
    /// Needs a device with `EXPERIMENTAL_RAY_QUERY`.
    pub(crate) fn new(device: &wgpu::Device, queue: &wgpu::Queue, internal: (u32, u32), output: (u32, u32), assets: &FerroAssets) -> Self {
        let (iw, ih) = internal;
        let (ow, oh) = output;
        let half = (iw.div_ceil(2), ih.div_ceil(2));
        // --- geometry: terrain (far, shore), tubes, then any asset rocks
        let mut build = Build::default();
        terrain(&mut build);
        let tubes = neon_tubes();
        let start = build.begin();
        for (k, tube) in tubes.iter().enumerate() {
            tube_mesh(&tube.points, tube.radius, k as u32, &mut build);
        }
        build.end(start, IDENTITY);
        for rock in &assets.rocks {
            let start = build.begin();
            let base = build.verts.len() as u32;
            for (p, n) in rock.positions.iter().zip(&rock.normals) {
                build.verts.push([p[0], p[1], p[2], 0.0]);
                build.normals.push([n[0], n[1], n[2], 0.0]);
            }
            build.indices.extend(rock.indices.iter().map(|&i| base + i));
            build.end(start, rock.transform);
        }
        let segments = light_segments(&tubes);
        let triangles = build.indices.len() / 3;
        let storage = |label: &str, data: &[u8], extra: wgpu::BufferUsages| {
            device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some(label), contents: data, usage: wgpu::BufferUsages::STORAGE | extra })
        };
        let vbuf = storage("Ferro Verts", bytemuck::cast_slice(&build.verts), wgpu::BufferUsages::BLAS_INPUT);
        let ibuf = storage("Ferro Indices", bytemuck::cast_slice(&build.indices), wgpu::BufferUsages::BLAS_INPUT);
        let nbuf = storage("Ferro Normals", bytemuck::cast_slice(&build.normals), wgpu::BufferUsages::empty());
        let sbuf = storage("Ferro Segments", bytemuck::cast_slice(&segments), wgpu::BufferUsages::empty());
        let sizes: Vec<wgpu::BlasTriangleGeometrySizeDescriptor> = build
            .parts
            .iter()
            .map(|&(_, count, _)| wgpu::BlasTriangleGeometrySizeDescriptor {
                vertex_format: wgpu::VertexFormat::Float32x3,
                vertex_count: build.verts.len() as u32,
                index_format: Some(wgpu::IndexFormat::Uint32),
                index_count: Some(count),
                flags: wgpu::AccelerationStructureGeometryFlags::OPAQUE,
            })
            .collect();
        let blas: Vec<wgpu::Blas> = sizes
            .iter()
            .map(|size| {
                device.create_blas(
                    &wgpu::CreateBlasDescriptor {
                        label: Some("Ferro BLAS"),
                        flags: wgpu::AccelerationStructureFlags::PREFER_FAST_TRACE,
                        update_mode: wgpu::AccelerationStructureUpdateMode::Build,
                    },
                    wgpu::BlasGeometrySizeDescriptors::Triangles { descriptors: vec![size.clone()] },
                )
            })
            .collect();
        let entries: Vec<wgpu::BlasBuildEntry> = blas
            .iter()
            .zip(&sizes)
            .zip(&build.parts)
            .map(|((blas, size), &(first, _, _))| wgpu::BlasBuildEntry {
                blas,
                geometry: wgpu::BlasGeometries::TriangleGeometries(vec![wgpu::BlasTriangleGeometry {
                    size,
                    vertex_buffer: &vbuf,
                    first_vertex: 0,
                    vertex_stride: 16,
                    index_buffer: Some(&ibuf),
                    first_index: Some(first),
                    transform_buffer: None,
                    transform_buffer_offset: None,
                }]),
            })
            .collect();
        let mut encoder = device.create_command_encoder(&Default::default());
        encoder.build_acceleration_structures(entries.iter(), std::iter::empty());
        queue.submit([encoder.finish()]);
        let _ = device.poll(wgpu::PollType::wait_indefinitely());
        let mut tlas = device.create_tlas(&wgpu::CreateTlasDescriptor {
            label: Some("Ferro TLAS"),
            max_instances: build.parts.len() as u32,
            flags: wgpu::AccelerationStructureFlags::PREFER_FAST_TRACE,
            update_mode: wgpu::AccelerationStructureUpdateMode::Build,
        });
        for (k, (b, &(first, _, transform))) in blas.iter().zip(&build.parts).enumerate() {
            // Custom data: the part's first triangle in the shared buffers.
            tlas[k] = Some(wgpu::TlasInstance::new(b, transform, first / 3, 0xff));
        }
        let mut encoder = device.create_command_encoder(&Default::default());
        encoder.build_acceleration_structures(std::iter::empty(), std::iter::once(&tlas));
        queue.submit([encoder.finish()]);
        let _ = device.poll(wgpu::PollType::wait_indefinitely());

        // --- sky: the HDRI, or a 1x1 placeholder
        let (hw_sky, hh_sky, sky_pixels) = match &assets.hdri {
            Some(h) => (h.width, h.height, h.rgba.clone()),
            None => (1, 1, vec![0.0; 4]),
        };
        let hdri = device.create_texture_with_data(
            queue,
            &wgpu::TextureDescriptor {
                label: Some("Ferro HDRI"),
                size: wgpu::Extent3d { width: hw_sky, height: hh_sky, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba32Float,
                usage: wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            },
            wgpu::util::TextureDataOrder::LayerMajor,
            bytemuck::cast_slice(&sky_pixels),
        );
        let hdri_view = hdri.create_view(&Default::default());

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
            entries.push(wgpu::BindGroupLayoutEntry {
                binding: 6,
                visibility: wgpu::ShaderStages::COMPUTE,
                ty: wgpu::BindingType::Texture {
                    sample_type: wgpu::TextureSampleType::Float { filterable: false },
                    view_dimension: wgpu::TextureViewDimension::D2,
                    multisampled: false,
                },
                count: None,
            });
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
                e(6, wgpu::BindingResource::TextureView(&hdri_view)),
            ],
        });

        // --- targets
        use wgpu::TextureFormat::{Rgba16Float as H16, Rgba32Float as F32};
        let t = |label: &str, format| tex(device, label, iw, ih, 1, format);
        let g_pos = t("Ferro Pos", F32);
        let g_norm = t("Ferro Normal", H16);
        let g_mod = t("Ferro Modulation", H16);
        let g_emit = t("Ferro Emission", H16);
        let g_prim = [t("Ferro Virtual A", F32), t("Ferro Virtual B", F32)];
        let irr_half = tex(device, "Ferro Irradiance Half", half.0, half.1, 1, H16);
        let hist = [t("Ferro History A", H16), t("Ferro History B", H16)];
        let filt = [t("Ferro Filter A", H16), t("Ferro Filter B", H16)];
        let color = t("Ferro Color", H16);
        let vol = [tex(device, "Ferro Froxels", FROXELS.0, FROXELS.1, FROXELS.2, H16), tex(device, "Ferro Froxels Integrated", FROXELS.0, FROXELS.1, FROXELS.2, H16)];
        let taa = [tex(device, "Ferro TAA A", ow, oh, 1, H16), tex(device, "Ferro TAA B", ow, oh, 1, H16)];
        let scene_out = tex(device, "Ferro Scene Out", ow, oh, 1, H16);
        let buffer = |label: &str, size: u64, extra: wgpu::BufferUsages| {
            device.create_buffer(&wgpu::BufferDescriptor { label: Some(label), size, usage: wgpu::BufferUsages::STORAGE | extra, mapped_at_creation: false })
        };
        let half_pixels = (half.0 * half.1) as u64;
        let di: [wgpu::Buffer; 2] = std::array::from_fn(|_| buffer("Ferro DI Reservoirs", half_pixels * 16, wgpu::BufferUsages::empty()));
        let gi: [wgpu::Buffer; 2] = std::array::from_fn(|_| buffer("Ferro GI Reservoirs", half_pixels * 64, wgpu::BufferUsages::empty()));
        let caustic = buffer("Ferro Caustics", (iw * ih * 12) as u64, wgpu::BufferUsages::COPY_DST);
        let caustic_vol = buffer("Ferro Volume Caustics", (FROXELS.0 * FROXELS.1 * FROXELS.2 * 12) as u64, wgpu::BufferUsages::COPY_DST);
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
            pass(device, s, "Ferro Photons", PHOTON, &[B::Tex2, B::Rw, B::Rw]),
            pass(device, s, "Ferro Reservoirs", RESERVOIRS, &[B::Tex2, B::Tex2, B::Tex2, B::Ro, B::Rw, B::Ro, B::Rw]),
            pass(device, s, "Ferro Shade", SHADE, &[B::Tex2, B::Tex2, B::Ro, B::Ro, B::Ro, B::W2(H16)]),
            pass(device, s, "Ferro Temporal", TEMPORAL, &[B::Tex2, B::Tex2, B::Tex2, B::Tex2, B::Tex2, B::Tex2, B::Tex2, B::W2(H16)]),
            pass(device, s, "Ferro A-Trous", ATROUS, &[B::Tex2, B::Tex2, B::Tex2, B::Uniform, B::W2(H16)]),
            pass(device, s, "Ferro Froxels", FOG, &[B::W3, B::Ro]),
            pass(device, s, "Ferro Froxel Integrate", FOG_INTEGRATE, &[B::Tex3, B::W3]),
            pass(device, s, "Ferro Compose", COMPOSE, &[B::Tex2, B::Tex2, B::Tex2, B::Tex2, B::Tex3, B::Samp, B::W2(H16)]),
            pass(device, s, "Ferro TAA", TAA, &[B::Tex2, B::Tex2, B::Tex2F, B::Samp, B::W2(H16), B::Tex2]),
            pass(device, s, "Ferro Resolve", RESOLVE, &[B::Tex2, B::Tex2F, B::Samp, B::W2(H16)]),
        ];
        let group = |p: usize, entries: &[wgpu::BindGroupEntry]| {
            device.create_bind_group(&wgpu::BindGroupDescriptor { label: None, layout: &passes[p].layout, entries })
        };
        let samp = || wgpu::BindingResource::Sampler(&sampler);
        let groups: Vec<[wgpu::BindGroup; 2]> = (0..passes.len())
            .map(|p| {
                std::array::from_fn(|parity: usize| {
                    let (cur, prev) = (parity, 1 - parity);
                    match p {
                        P_PRIMARY => group(p, &[e(0, tv(&g_pos)), e(1, tv(&g_norm)), e(2, tv(&g_mod)), e(3, tv(&g_emit)), e(4, tv(&g_prim[cur]))]),
                        P_PHOTON => group(p, &[e(0, tv(&g_pos)), e(1, caustic.as_entire_binding()), e(2, caustic_vol.as_entire_binding())]),
                        P_RESERVOIRS => group(
                            p,
                            &[
                                e(0, tv(&g_pos)),
                                e(1, tv(&g_norm)),
                                e(2, tv(&g_prim[cur])),
                                e(3, di[prev].as_entire_binding()),
                                e(4, di[cur].as_entire_binding()),
                                e(5, gi[prev].as_entire_binding()),
                                e(6, gi[cur].as_entire_binding()),
                            ],
                        ),
                        P_SHADE => group(
                            p,
                            &[
                                e(0, tv(&g_pos)),
                                e(1, tv(&g_norm)),
                                e(2, di[cur].as_entire_binding()),
                                e(3, gi[cur].as_entire_binding()),
                                e(4, caustic.as_entire_binding()),
                                e(5, tv(&irr_half)),
                            ],
                        ),
                        P_TEMPORAL => group(
                            p,
                            &[
                                e(0, tv(&irr_half)),
                                e(1, tv(&g_pos)),
                                e(2, tv(&g_norm)),
                                e(3, tv(&g_prim[cur])),
                                e(4, tv(&g_prim[prev])),
                                e(5, tv(&hist[prev])),
                                e(6, tv(&g_mod)),
                                e(7, tv(&hist[cur])),
                            ],
                        ),
                        P_FOG => group(p, &[e(0, tv(&vol[0])), e(1, caustic_vol.as_entire_binding())]),
                        P_FOG_INTEGRATE => group(p, &[e(0, tv(&vol[0])), e(1, tv(&vol[1]))]),
                        P_COMPOSE => group(
                            p,
                            &[e(0, tv(&g_mod)), e(1, tv(&g_emit)), e(2, tv(&g_prim[cur])), e(3, tv(&filt[1])), e(4, tv(&vol[1])), e(5, samp()), e(6, tv(&color))],
                        ),
                        P_TAA => group(p, &[e(0, tv(&color)), e(1, tv(&g_prim[cur])), e(2, tv(&taa[prev])), e(3, samp()), e(4, tv(&taa[cur])), e(5, tv(&g_mod))]),
                        P_RESOLVE => group(p, &[e(0, tv(&taa[cur])), e(1, tv(&color)), e(2, samp()), e(3, tv(&scene_out))]),
                        // A-trous groups are built below (per iteration).
                        _ => group(P_FOG_INTEGRATE, &[e(0, tv(&vol[0])), e(1, tv(&vol[1]))]),
                    }
                })
            })
            .collect();
        let steps: Vec<wgpu::Buffer> = [1.0f32, 2.0, 4.0]
            .iter()
            .map(|&s| device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: None, contents: bytemuck::cast_slice(&[s, 0.0, 0.0, 0.0]), usage: wgpu::BufferUsages::UNIFORM }))
            .collect();
        // history -> filter A -> filter B -> ... ends in filter B (compose).
        let mut atrous_groups = Vec::new();
        for history in &hist {
            let chain: [(&Tex, &Tex); 3] = [(history, &filt[0]), (&filt[0], &filt[1]), (&filt[1], &filt[0])];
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
        let [p0, p1] = g_prim;
        let [h0, h1] = hist;
        let [f0, f1] = filt;
        let [v0, v1] = vol;
        let [t0, t1] = taa;
        let textures = vec![g_pos, g_norm, g_mod, g_emit, p0, p1, irr_half, h0, h1, f0, f1, color, v0, v1, t0, t1, (hdri, hdri_view)];
        let [d0, d1] = di;
        let [i0, i1] = gi;
        let mut buffers = vec![vbuf, ibuf, nbuf, sbuf, d0, d1, i0, i1];
        buffers.extend(steps);
        Self {
            internal,
            output,
            half,
            uniforms,
            scene_group,
            _blas: blas,
            _tlas: tlas,
            _buffers: buffers,
            segment_count: segments.len() as u32,
            caustic,
            caustic_vol,
            passes,
            groups,
            atrous_groups,
            scene_out,
            kit,
            optics,
            targets,
            optics_frame,
            frame: 0,
            prev_view_proj: [[0.0; 4]; 4],
            has_hdri: assets.hdri.is_some(),
            hdri_params: assets.hdri.as_ref().map(|h| (h.intensity, h.rotation)).unwrap_or((1.0, 0.0)),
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
        let elevation = frame.sun_elevation.to_radians();
        let flat = normalize([frame.sun_heading[0], 0.0, frame.sun_heading[1]]);
        let sun = [flat[0] * elevation.cos(), elevation.sin(), flat[2] * elevation.cos()];
        // Each 2x2 block shades one pixel a frame, in a rotating order.
        let offsets = [[0.0, 0.0], [1.0, 1.0], [1.0, 0.0], [0.0, 1.0]];
        let offset = offsets[(self.frame % 4) as usize];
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
            misc: [self.segment_count as f32, 1.0, frame.optics.max_coc, cam.fov_y(aspect)],
            fog: [0.00004, 8.0, 0.02, 0.7],
            fog2: [0.0007, 12.0, 0.0, 0.0],
            hero: [frame.hero[0], frame.hero[1], frame.hero[2], HERO_BOUND],
            sky_params: [if self.has_hdri { 1.0 } else { 0.0 }, self.hdri_params.0, self.hdri_params.1, 0.0],
            half: [self.half.0 as f32, self.half.1 as f32, offset[0], offset[1]],
            balls: hero_balls(frame.time),
        };
        queue.write_buffer(&self.uniforms, 0, bytemuck::bytes_of(&uniforms));
        queue.write_buffer(&self.optics_frame, 0, bytemuck::bytes_of(&FrameUniforms::for_optics(cam, &frame.optics, ow, oh)));
        encoder.clear_buffer(&self.caustic, 0, None);
        encoder.clear_buffer(&self.caustic_vol, 0, None);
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
        let (hx, hy) = (self.half.0.div_ceil(WG), self.half.1.div_ceil(WG));
        dispatch(encoder, P_PRIMARY, &self.groups[P_PRIMARY][parity], gx, gy, 1);
        dispatch(encoder, P_PHOTON, &self.groups[P_PHOTON][parity], PHOTONS / 64, 1, 1);
        dispatch(encoder, P_RESERVOIRS, &self.groups[P_RESERVOIRS][parity], hx, hy, 1);
        dispatch(encoder, P_SHADE, &self.groups[P_SHADE][parity], hx, hy, 1);
        dispatch(encoder, P_TEMPORAL, &self.groups[P_TEMPORAL][parity], gx, gy, 1);
        for i in 0..3 {
            // Only the first of the three is timed (slot shared).
            let timed = self.profiler.is_some() && i > 0;
            if timed {
                let mut pass = encoder.begin_compute_pass(&Default::default());
                pass.set_pipeline(&self.passes[P_ATROUS].pipeline);
                pass.set_bind_group(0, &self.scene_group, &[]);
                pass.set_bind_group(1, &self.atrous_groups[parity * 3 + i], &[]);
                pass.dispatch_workgroups(gx, gy, 1);
            } else {
                dispatch(encoder, P_ATROUS, &self.atrous_groups[parity * 3 + i], gx, gy, 1);
            }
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
        let optics_timed = device.features().contains(wgpu::Features::TIMESTAMP_QUERY_INSIDE_ENCODERS);
        if let (Some((set, _, _)), true) = (&self.profiler, optics_timed) {
            encoder.write_timestamp(set, 22);
        }
        self.optics.encode(device, encoder, &self.kit, &self.optics_frame, &self.targets, output);
        if let Some((set, resolve, readback)) = &self.profiler {
            if optics_timed {
                encoder.write_timestamp(set, 23);
            }
            encoder.resolve_query_set(set, 0..TIMESTAMPS, resolve, 0);
            encoder.copy_buffer_to_buffer(resolve, 0, readback, 0, TIMESTAMPS as u64 * 8);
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
    let wanted = wgpu::Features::EXPERIMENTAL_RAY_QUERY | wgpu::Features::FLOAT32_FILTERABLE | wgpu::Features::TIMESTAMP_QUERY | wgpu::Features::TIMESTAMP_QUERY_INSIDE_ENCODERS;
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
            'V' => [0x11, 0x11, 0x11, 0x11, 0x11, 0x0A, 0x04],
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
        sun_elevation: f32,
        sun_heading: [f32; 2],
        hero: Vec3,
    }

    const HERO: Vec3 = [0.9, 2.2, -3.0];
    /// Beside the shore for the side-lit caustic shot.
    const HERO_SHORE: Vec3 = [2.1, 1.65, 8.1];

    fn shots() -> Vec<Shot> {
        let hero_distance = |p: Vec3| {
            let d: Vec3 = std::array::from_fn(|i| HERO[i] - p[i]);
            (d[0] * d[0] + d[1] * d[1] + d[2] * d[2]).sqrt()
        };
        let optics = OpticsSettings { exposure: 1.0, bloom: 0.03, streak: 0.0025, dispersion: 0.0015, ..Default::default() };
        let hero_pos = [0.6, 1.75, 10.5];
        let side_pos = [1.8, 2.6, 13.0];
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
                sun_elevation: 14.0,
                sun_heading: [-0.05, -1.0],
                hero: HERO,
            },
            Shot {
                name: "ferro_lake_caustic",
                camera: Camera {
                    position: side_pos,
                    target: [1.5, 0.8, 8.3],
                    focal_length_mm: 24.0,
                    f_stop: 5.6,
                    focus_distance: 4.9,
                    far: 2000.0,
                    ..Default::default()
                },
                optics,
                sun_elevation: 45.0,
                sun_heading: [1.0, -0.35],
                hero: HERO_SHORE,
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
                sun_elevation: 14.0,
                sun_heading: [-0.05, -1.0],
                hero: HERO,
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
            .unwrap_or((854u32, 480u32));
        let output = (1920u32, 1080u32);
        let accumulate: u32 = std::env::var("GA_FERRO_FRAMES").ok().and_then(|v| v.parse().ok()).unwrap_or(128);
        let only = std::env::var("GA_FERRO_SHOT").ok();
        let scope = device.push_error_scope(wgpu::ErrorFilter::Validation);
        let t = Instant::now();
        let mut lake = FerroLake::new(&device, &queue, internal, output, &FerroAssets::default());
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
                let frame = FerroFrame {
                    camera: shot.camera,
                    prev_camera: shot.camera,
                    time,
                    optics: shot.optics,
                    sun_elevation: shot.sun_elevation,
                    sun_heading: shot.sun_heading,
                    hero: shot.hero,
                };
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
                let bytes = TIMESTAMPS as u64 * 8;
                let set = device.create_query_set(&wgpu::QuerySetDescriptor { label: None, ty: wgpu::QueryType::Timestamp, count: TIMESTAMPS });
                let resolve = device.create_buffer(&wgpu::BufferDescriptor { label: None, size: bytes, usage: wgpu::BufferUsages::QUERY_RESOLVE | wgpu::BufferUsages::COPY_SRC, mapped_at_creation: false });
                let readback = device.create_buffer(&wgpu::BufferDescriptor { label: None, size: bytes, usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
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
                        for (p, sum) in sums.iter_mut().enumerate() {
                            *sum += stamps[p * 2 + 1].saturating_sub(stamps[p * 2]) as f64 * queue.get_timestamp_period() as f64 / 1e6;
                        }
                    }
                    readback.unmap();
                }
                // Optics runs in render passes; where in-encoder timestamps are
                // missing (Metal) its cost is the wall time left over.
                let traced: f64 = sums[..PASS_NAMES.len()].iter().sum::<f64>() / 20.0;
                if sums[PASS_NAMES.len()] == 0.0 {
                    sums[PASS_NAMES.len()] = (ms - traced).max(0.0) * 20.0;
                }
                let names: Vec<&str> = PASS_NAMES.iter().copied().chain(["optics+copy"]).collect();
                let line: Vec<String> = names.iter().enumerate().map(|(p, n)| format!("{n} {:.2}", sums[p] / 20.0)).collect();
                eprintln!("[ferro] GPU ms per pass: {} | traced sum {traced:.2}, wall {ms:.2}", line.join(", "));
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
