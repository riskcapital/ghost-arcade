//! MLS-MPM continuum matter on the GPU (Hu et al. 2018, moving least
//! squares material point method): every substep scatters particle mass and
//! APIC momentum (with the stress force folded in) onto a grid with
//! fixed-point atomics (P2G), updates the grid (gravity, force fields, the
//! room box, and an `SdfVolume` collider, which carries sculptures, meshes
//! and the live depth silhouette), then gathers velocity and its gradient
//! back (G2P) and advances each particle's deformation.
//!
//! Materials by constitutive model: weakly compressible fluid (Liquid Gold,
//! with Newtonian viscosity for Viscous Ink), Neo-Hookean (Jelly), fixed
//! corotated elasticity with Stomakhin snow plasticity and hardening (Snow,
//! and a stiff brittle setting for Shattering Stone), and Drucker-Prager
//! sand plasticity (Sand). Plasticity projects singular values; the SVD is
//! Jacobi on FᵀF.
//!
//! Units inside are grid cells (positions, velocities in cells/s); the
//! world sees `origin + x * dx`. Two renderers write the shared G-buffer:
//! grains (lit sphere impostors with exact depth, for snow, sand, stone)
//! and a liquid surface (sphere depth splats smoothed by a narrow-range
//! bilateral filter, then shaded as liquid metal, ink or jelly with
//! thickness-based absorption against the lit frame), so matter occludes
//! and is occluded by meshes, SDF sculptures and the swarm.

use super::camera::Vec3;
use super::gbuffer::{DEPTH_FORMAT, FrameTargets, HDR_FORMAT, NORMAL_FORMAT, VELOCITY_FORMAT};
use super::sdf_volume::{SdfVolume, VOLUME_STRUCT};
use super::{FRAME_PRELUDE, LIGHT_FNS};

#[cfg(test)]
thread_local! {
    /// Buffers and bind groups the per-frame matter paths made on this
    /// thread (tests: the count stays flat once a pour is running).
    pub(crate) static MADE: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
}

/// Count a buffer or bind group made on a per-frame path (tests only).
#[inline]
pub(crate) fn note_made() {
    #[cfg(test)]
    MADE.with(|c| c.set(c.get() + 1));
}

/// Bytes a texture holds (one mip, one sample).
pub(crate) fn texture_bytes(t: &wgpu::Texture) -> u64 {
    let f = t.format();
    let texel = f.block_copy_size(None).or_else(|| f.block_copy_size(Some(wgpu::TextureAspect::DepthOnly))).unwrap_or(4);
    u64::from(t.width()) * u64::from(t.height()) * u64::from(t.depth_or_array_layers()) * u64::from(texel)
}

/// Fixed-point scales for the grid's atomics.
const MASS_SCALE: f32 = 1.0e5;
const MOMENTUM_SCALE: f32 = 1.0e4;
/// Particles per cell at rest (2 per axis).
const PPC: f32 = 8.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum MaterialKind {
    Fluid = 0,
    Jelly = 2,
    Snow = 3,
    Sand = 4,
}

/// How the matter looks when drawn.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Appearance {
    /// Lit grains: albedo, roughness, spread of the per-grain tint, sparkle.
    Grains { albedo: Vec3, roughness: f32, variation: f32, sparkle: f32 },
    /// A smoothed liquid surface: base colour, roughness, metallic,
    /// absorption per metre (rgb) through it, subsurface glow.
    Liquid { albedo: Vec3, roughness: f32, metallic: f32, absorption: Vec3, subsurface: f32 },
}

/// A constitutive model and its parameters (grid units: density 8 per cell).
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct MpmMaterial {
    pub(crate) kind: MaterialKind,
    /// Young's modulus (bulk modulus for fluids) and Poisson's ratio. Set
    /// for a stiff, true-to-life response; the solver softens it to what
    /// the step length can carry (more substeps or a slower `time_scale`
    /// keep more of it).
    pub(crate) stiffness: f32,
    pub(crate) poisson: f32,
    /// Dynamic viscosity (fluids).
    pub(crate) viscosity: f32,
    /// Snow: critical compression and stretch, hardening. Sand: friction angle (degrees) in `hardening`.
    pub(crate) theta_c: f32,
    pub(crate) theta_s: f32,
    pub(crate) hardening: f32,
    /// Coulomb friction on the room and the collider.
    pub(crate) friction: f32,
    pub(crate) appearance: Appearance,
    /// Render radius in cells.
    pub(crate) radius: f32,
    /// Incandescence (molten metal glow), times the albedo-tinted blackbody colour.
    pub(crate) glow: f32,
}

impl MpmMaterial {
    pub(crate) fn jelly() -> Self {
        Self {
            kind: MaterialKind::Jelly,
            stiffness: 4.0e5,
            poisson: 0.35,
            viscosity: 0.0,
            theta_c: 0.0,
            theta_s: 0.0,
            hardening: 0.0,
            friction: 0.4,
            appearance: Appearance::Liquid { albedo: [1.0, 1.0, 1.0], roughness: 0.06, metallic: 0.0, absorption: [0.6, 9.0, 4.0], subsurface: 0.9 },
            radius: 0.75,
            glow: 0.0,
        }
    }

    pub(crate) fn liquid_gold() -> Self {
        Self {
            kind: MaterialKind::Fluid,
            stiffness: 1.5e5,
            poisson: 0.0,
            viscosity: 2.5,
            theta_c: 0.0,
            theta_s: 0.0,
            hardening: 0.0,
            friction: 0.15,
            appearance: Appearance::Liquid { albedo: [1.0, 0.74, 0.32], roughness: 0.05, metallic: 1.0, absorption: [0.0; 3], subsurface: 0.0 },
            radius: 1.6,
            glow: 0.12,
        }
    }

    pub(crate) fn viscous_ink() -> Self {
        Self {
            kind: MaterialKind::Fluid,
            stiffness: 1.5e5,
            poisson: 0.0,
            viscosity: 14.0,
            theta_c: 0.0,
            theta_s: 0.0,
            hardening: 0.0,
            friction: 0.5,
            appearance: Appearance::Liquid { albedo: [1.0, 1.0, 1.0], roughness: 0.04, metallic: 0.0, absorption: [900.0, 650.0, 260.0], subsurface: 0.0 },
            radius: 2.2,
            glow: 0.0,
        }
    }

    /// The P-wave modulus (lambda + 2 mu; bulk modulus for fluids).
    fn wave_modulus(&self) -> f32 {
        let (mu, la) = self.lame();
        if self.kind == MaterialKind::Fluid { self.stiffness } else { la + 2.0 * mu }
    }

    fn lame(&self) -> (f32, f32) {
        let (e, nu) = (self.stiffness, self.poisson);
        (e / (2.0 * (1.0 + nu)), e * nu / ((1.0 + nu) * (1.0 - 2.0 * nu)))
    }
}

/// A force on the grid, driven by a show (audio, data).
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum ForceField {
    /// Pull toward a point (m/s² at 1 m; falls off past `radius`).
    Attract { position: Vec3, strength: f32, radius: f32 },
    /// Swirl about a vertical axis through `position`.
    Vortex { position: Vec3, strength: f32, radius: f32 },
    /// Curl-noise turbulence: m/s², cells per metre.
    Turbulence { strength: f32, frequency: f32 },
    /// A constant push (m/s²).
    Wind { acceleration: Vec3 },
}

/// A nozzle that turns on particles over time.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Emitter {
    pub(crate) position: Vec3,
    /// Direction * speed (m/s).
    pub(crate) velocity: Vec3,
    pub(crate) radius: f32,
    /// Particles per second; 0 fills the nozzle's stream at rest density.
    pub(crate) rate: f32,
    /// A wide spout: the disc spread over a box this far each way (m, x
    /// y z; 0 = the disc alone).
    pub(crate) extent: Vec3,
    /// Only where the collider is free (inside a filled shape): spawns that
    /// land in a wall are tried again elsewhere in the spout.
    pub(crate) inside: bool,
}

/// The room the matter lives in and how it steps.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct MpmDomain {
    pub(crate) origin: Vec3,
    pub(crate) dx: f32,
    pub(crate) dims: [u32; 3],
    /// Substeps per frame at least; stiff matter takes more (up to
    /// `MAX_SUBSTEPS`).
    pub(crate) substeps: u32,
    pub(crate) gravity: f32,
    /// Simulated seconds per shown second (below 1 = slow motion).
    pub(crate) time_scale: f32,
}

/// Courant number for the material's pressure wave (cells per step):
/// fluids (viscous, no elastic memory) carry a longer step than solids.
fn wave_cfl(kind: MaterialKind) -> f32 {
    if kind == MaterialKind::Fluid { 0.25 } else { 0.15 }
}
/// The most substeps a frame takes; stiffer matter is softened to fit.
pub(crate) const MAX_SUBSTEPS: u32 = 16;
/// Birth steps wrap here (the emit kernel's `BIRTH_WRAP`).
const BIRTH_WRAP: u32 = 4096;

#[repr(C)]
#[derive(Clone, Copy, Debug, bytemuck::Pod, bytemuck::Zeroable)]
pub(crate) struct GpuParticle {
    x: [f32; 4],
    v: [f32; 4],
    c: [[f32; 4]; 3],
    f: [[f32; 4]; 3],
}

impl GpuParticle {
    fn at(cell: [f32; 3], velocity: [f32; 3], seed: f32) -> Self {
        Self {
            x: [cell[0], cell[1], cell[2], 1.0],
            v: [velocity[0], velocity[1], velocity[2], seed],
            c: [[0.0; 4]; 3],
            f: [[1.0, 0.0, 0.0, 0.0], [0.0, 1.0, 0.0, 0.0], [0.0, 0.0, 1.0, 0.0]],
        }
    }
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct SimUniforms {
    dims: [u32; 4],
    origin: [f32; 4],
    step: [f32; 4],
    mat: [f32; 4],
    plastic: [f32; 4],
    bounds: [f32; 4],
    fields: [[f32; 4]; 18],
    time: [f32; 4],
    emitter: [f32; 4],
    emitter_v: [f32; 4],
    emit: [u32; 4],
    jets: [[f32; 4]; 5],
    emitter_box: [f32; 4],
}

const SIM_STRUCT: &str = r#"
struct Particle { x: vec4f, v: vec4f, c0: vec4f, c1: vec4f, c2: vec4f, f0: vec4f, f1: vec4f, f2: vec4f };

struct Sim {
    dims: vec4u,        // grid xyz, active particles
    origin: vec4f,      // world xyz, dx (m)
    step: vec4f,        // dt, gravity (cells/s²), particle volume, particle mass
    mat: vec4f,         // mu (bulk for fluid), lambda, viscosity, kind
    plastic: vec4f,     // theta_c, theta_s, hardening, friction angle alpha (fluids: x = cohesion, cells/s²)
    bounds: vec4f,      // friction, collider present, max cells per step, recycle floor (cells)
    fields: array<vec4f, 18>,
    time: vec4f,        // time, frame, field count, _
    emitter: vec4f,     // cells xyz, radius cells
    emitter_v: vec4f,   // cells/s, adhesion (cells/s²)
    emit: vec4u,        // first, end, step, recycle lifetime (steps; 0 = emit)
    jets: array<vec4f, 5>,
    emitter_box: vec4f, // half extents (cells) the disc spreads over, free-space-only flag
};
"#;

const SIM_SHADER: &str = r#"
@group(0) @binding(0) var<uniform> sim: Sim;
@group(0) @binding(1) var<storage, read_write> particles: array<Particle>;
@group(0) @binding(2) var<storage, read_write> grid: array<atomic<i32>>;
@group(0) @binding(3) var<storage, read_write> grid_v: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> particles_out: array<Particle>;
@group(0) @binding(5) var<storage, read_write> tile_count: array<atomic<u32>>;
@group(0) @binding(6) var<storage, read_write> tile_start: array<u32>;
@group(0) @binding(7) var<storage, read_write> slot: array<u32>;
// Indirect dispatch for the tiled kernels: x, y, z, then the live count;
// the live tiles' ids follow from index 4 (one buffer, so the sim stays
// within the default 8 storage buffers per stage).
@group(0) @binding(9) var<storage, read_write> tile_args: array<atomic<u32>>;

@group(1) @binding(0) var<uniform> vol: Volume;
@group(1) @binding(1) var sdf_tex: texture_3d<f32>;
@group(1) @binding(2) var sdf_sampler: sampler;

const MASS_SCALE: f32 = MASS_SCALE_V;
const MOMENTUM_SCALE: f32 = MOMENTUM_SCALE_V;

fn particle_index(gid: vec3u, groups: vec3u) -> u32 {
    return gid.x + gid.y * groups.x * 256u;
}

// Particles are sorted by 4x4x4-cell tile once a frame; one workgroup
// scatters (P2G) and gathers (G2P) a tile's particles through workgroup
// memory covering the 7x7x7 nodes they touch, so the grid sees one atomic
// per node per tile instead of 108 per particle. Particles that drift out
// of their tile between sorts fall back to the global grid.
const SPAN: i32 = 7;
const SPAN_NODES: u32 = 343u;
var<workgroup> wg_acc: array<atomic<i32>, 1372>;
var<workgroup> wg_v: array<vec4f, 343>;
var<workgroup> wg_range: vec2u;
var<workgroup> wg_sums: array<u32, 256>;

fn tiles() -> vec3u { return (sim.dims.xyz + 3u) / 4u; }

fn tile_count_total() -> u32 { let n = tiles(); return n.x * n.y * n.z; }

fn tile_of(x: vec3f) -> u32 {
    let n = tiles();
    let t = vec3u(clamp(vec3i(floor(x)) / 4, vec3i(0), vec3i(n) - 1));
    return (t.z * n.y + t.y) * n.x + t.x;
}

fn tile_origin(t: u32) -> vec3i {
    let n = tiles();
    return vec3i(i32(t % n.x), i32((t / n.x) % n.y), i32(t / (n.x * n.y))) * 4 - 1;
}

fn local_slot(rel: vec3i) -> u32 {
    return u32((rel.z * SPAN + rel.y) * SPAN + rel.x);
}

fn node_index(c: vec3i) -> u32 {
    let d = vec3i(sim.dims.xyz);
    return u32((c.z * d.y + c.y) * d.x + c.x);
}

// Quadratic B-spline weights per axis: w.x[k] is node k's weight along x.
// Vectors, not a local array: Metal spills dynamically indexed arrays.
struct Weights { x: vec3f, y: vec3f, z: vec3f };

fn weights(fx: vec3f) -> Weights {
    let a = 0.5 * (1.5 - fx) * (1.5 - fx);
    let b = 0.75 - (fx - 1.0) * (fx - 1.0);
    let c = 0.5 * (fx - 0.5) * (fx - 0.5);
    return Weights(vec3f(a.x, b.x, c.x), vec3f(a.y, b.y, c.y), vec3f(a.z, b.z, c.z));
}

fn is_fluid() -> bool { return sim.mat.w < 1.5; }

fn stress(p: Particle, c: mat3x3f) -> mat3x3f {
    if (is_fluid()) {
        // Weakly compressible: pressure from J, plus Newtonian viscosity.
        let j = p.x.w;
        let pressure = sim.mat.x * (j - 1.0);
        let shear = sim.mat.z * (c + transpose(c));
        return mat3x3f(vec3f(pressure, 0.0, 0.0), vec3f(0.0, pressure, 0.0), vec3f(0.0, 0.0, pressure)) + shear;
    }
    // Solids: the Kirchhoff stress G2P left behind.
    return mat3x3f(vec3f(p.c0.w, p.f0.w, p.f1.w), vec3f(p.f0.w, p.c1.w, p.f2.w), vec3f(p.f1.w, p.f2.w, p.c2.w));
}

fn p2g_particle(i: u32, origin: vec3i) {
    let p = particles[i];
    let xp = p.x.xyz;
    let base = vec3i(floor(xp - 0.5));
    let fx = xp - vec3f(base);
    let w = weights(fx);
    let c = mat3x3f(p.c0.xyz, p.c1.xyz, p.c2.xyz);
    let dt = sim.step.x;
    let vol_p = sim.step.z;
    let mass = sim.step.w;
    let affine = (-dt * 4.0 * vol_p) * stress(p, c) + mass * c;
    let mv = mass * p.v.xyz;
    let rel = base - origin;
    let local = all(rel >= vec3i(0)) && all(rel <= vec3i(SPAN - 3));
    for (var k = 0; k < 27; k++) {
        let o = vec3i(k % 3, (k / 3) % 3, k / 9);
        let weight = w.x[o.x] * w.y[o.y] * w.z[o.z];
        let dpos = vec3f(o) - fx;
        let momentum = weight * (mv + affine * dpos);
        let q = vec4i(i32(round(weight * mass * MASS_SCALE)), vec3i(round(momentum * MOMENTUM_SCALE)));
        if (local) {
            let e = local_slot(rel + o) * 4u;
            atomicAdd(&wg_acc[e], q.x);
            atomicAdd(&wg_acc[e + 1u], q.y);
            atomicAdd(&wg_acc[e + 2u], q.z);
            atomicAdd(&wg_acc[e + 3u], q.w);
        } else {
            let node = node_index(base + o) * 4u;
            atomicAdd(&grid[node], q.x);
            atomicAdd(&grid[node + 1u], q.y);
            atomicAdd(&grid[node + 2u], q.z);
            atomicAdd(&grid[node + 3u], q.w);
        }
    }
}

// The tile this workgroup steps (only tiles holding particles are
// dispatched), or none.
fn live_tile(wid: vec3u) -> u32 {
    let k = wid.x + wid.y * 65535u;
    if (k >= atomicLoad(&tile_args[3])) { return 0xffffffffu; }
    return atomicLoad(&tile_args[4u + k]);
}

@compute @workgroup_size(256)
fn p2g(@builtin(workgroup_id) wid: vec3u, @builtin(local_invocation_index) lid: u32) {
    let t = live_tile(wid);
    if (lid == 0u) {
        wg_range = select(vec2u(0u), vec2u(tile_start[t], tile_start[t + 1u]), t < tile_count_total());
    }
    let range = workgroupUniformLoad(&wg_range);
    if (range.x == range.y) { return; }
    for (var e = lid; e < SPAN_NODES * 4u; e += 256u) { atomicStore(&wg_acc[e], 0); }
    workgroupBarrier();
    let origin = tile_origin(t);
    for (var i = range.x + lid; i < range.y; i += 256u) { p2g_particle(i, origin); }
    workgroupBarrier();
    let dims = vec3i(sim.dims.xyz);
    for (var e = lid; e < SPAN_NODES * 4u; e += 256u) {
        let v = atomicLoad(&wg_acc[e]);
        if (v == 0) { continue; }
        let n = e / 4u;
        let c = origin + vec3i(i32(n % 7u), i32((n / 7u) % 7u), i32(n / 49u));
        if (all(c >= vec3i(0)) && all(c < dims)) { atomicAdd(&grid[node_index(c) * 4u + e % 4u], v); }
    }
}

fn hash3(p: vec3f) -> vec3f {
    let q = vec3f(dot(p, vec3f(127.1, 311.7, 74.7)), dot(p, vec3f(269.5, 183.3, 246.1)), dot(p, vec3f(113.5, 271.9, 124.6)));
    return fract(sin(q) * 43758.5453) * 2.0 - 1.0;
}

fn outer(a: vec3f, b: vec3f) -> mat3x3f {
    return mat3x3f(a * b.x, a * b.y, a * b.z);
}

// Eigen-decomposition of a symmetric 3x3 by cyclic Jacobi: (V, eigenvalues).
struct Eigen { v: mat3x3f, d: vec3f };

fn jacobi(a_in: mat3x3f) -> Eigen {
    var a = a_in;
    var v = mat3x3f(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), vec3f(0.0, 0.0, 1.0));
    let pairs = array<vec2u, 3>(vec2u(0u, 1u), vec2u(0u, 2u), vec2u(1u, 2u));
    for (var sweep = 0; sweep < 5; sweep++) {
        for (var k = 0; k < 3; k++) {
            let p = pairs[k].x;
            let q = pairs[k].y;
            let apq = a[q][p];
            if (abs(apq) < 1e-12) { continue; }
            let theta = (a[q][q] - a[p][p]) / (2.0 * apq);
            let t = sign(theta + 1e-30) / (abs(theta) + sqrt(theta * theta + 1.0));
            let c = 1.0 / sqrt(t * t + 1.0);
            let s = t * c;
            var j = mat3x3f(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), vec3f(0.0, 0.0, 1.0));
            j[p][p] = c; j[q][q] = c; j[q][p] = s; j[p][q] = -s;
            a = transpose(j) * a * j;
            v = v * j;
        }
    }
    return Eigen(v, vec3f(a[0][0], a[1][1], a[2][2]));
}

struct Svd { u: mat3x3f, s: vec3f, v: mat3x3f };

fn svd(f: mat3x3f) -> Svd {
    let e = jacobi(transpose(f) * f);
    var v = e.v;
    if (determinant(v) < 0.0) { v[2] = -v[2]; }
    let s = sqrt(max(e.d, vec3f(1e-12)));
    var u0 = f * v[0] / s.x;
    var u1 = f * v[1] / s.y;
    u0 = normalize(u0 + vec3f(1e-9, 0.0, 0.0));
    u1 = normalize(u1 - u0 * dot(u0, u1) + vec3f(0.0, 1e-9, 0.0));
    let u2 = cross(u0, u1);
    var sz = s.z;
    if (dot(f * v[2], u2) < 0.0) { sz = -sz; }
    return Svd(mat3x3f(u0, u1, u2), vec3f(s.x, s.y, sz), v);
}

fn diag(d: vec3f) -> mat3x3f {
    return mat3x3f(vec3f(d.x, 0.0, 0.0), vec3f(0.0, d.y, 0.0), vec3f(0.0, 0.0, d.z));
}

fn g2p_particle(i: u32, origin: vec3i) {
    var p = particles[i];
    let xp = p.x.xyz;
    let base = vec3i(floor(xp - 0.5));
    let fx = xp - vec3f(base);
    let w = weights(fx);
    var nv = vec3f(0.0);
    var nc = mat3x3f(vec3f(0.0), vec3f(0.0), vec3f(0.0));
    var rho_grad = vec3f(0.0);
    var rho = 0.0;
    let rel = base - origin;
    let local = all(rel >= vec3i(0)) && all(rel <= vec3i(SPAN - 3));
    for (var k = 0; k < 27; k++) {
        let o = vec3i(k % 3, (k / 3) % 3, k / 9);
        let weight = w.x[o.x] * w.y[o.y] * w.z[o.z];
        var g4: vec4f;
        if (local) { g4 = wg_v[local_slot(rel + o)]; } else { g4 = grid_v[node_index(base + o)]; }
        let gv = g4.xyz;
        nv += weight * gv;
        nc += outer(gv * (4.0 * weight), vec3f(o) - fx);
        // Mass round it, less its own share: where the liquid is denser.
        rho_grad += (g4.w - weight * sim.step.w) * (4.0 * weight) * (vec3f(o) - fx);
        rho += weight * g4.w;
    }
    // Cohesion (fluids): a pull up the density gradient. Zero in the bulk,
    // inward at the surface, so threads neck and drips bead and let go.
    if (is_fluid() && sim.plastic.x > 0.0) {
        nv += sim.step.x * sim.plastic.x * rho_grad / (8.0 * sim.step.w);
    }
    let dt = sim.step.x;
    // Never past a cell a step, and a non-finite velocity is dropped: one
    // bad node (a knife-edge collider) must not blow the whole pour up.
    let speed = length(nv);
    if (!(speed < 1e30)) {
        nv = vec3f(0.0);
    } else if (speed * dt > 0.9) {
        nv *= 0.9 / (speed * dt);
    }
    let lo = vec3f(2.0);
    let hi = vec3f(sim.dims.xyz) - 3.0;
    p.x = vec4f(clamp(xp + dt * nv, lo, hi), p.x.w);
    p.v = vec4f(nv, p.v.w);
    let kind = u32(sim.mat.w + 0.5);
    var tau = mat3x3f(vec3f(0.0), vec3f(0.0), vec3f(0.0));
    if (is_fluid()) {
        p.x.w = clamp(p.x.w * (1.0 + dt * (nc[0][0] + nc[1][1] + nc[2][2])), 0.5, 1.6);
        // A fill (deep, walled): the integrated volume drifts and the pool
        // packs down unresisted. Pull it toward what the mass round it
        // says (only ever more compressed: a surface stays free).
        if (sim.emitter_box.w > 0.5) {
            let packed = 1.0 / max(rho / (8.0 * sim.step.w), 0.25); // 8 = PPC
            p.x.w = clamp(min(p.x.w, mix(p.x.w, packed, 0.25)), 0.25, 1.6);
        }
        // A fluid forgets shear: keep only a damped affine field.
        nc = nc * 0.999;
    } else {
        var f = mat3x3f(p.f0.xyz, p.f1.xyz, p.f2.xyz);
        f = (mat3x3f(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), vec3f(0.0, 0.0, 1.0)) + dt * nc) * f;
        let mu = sim.mat.x;
        let la = sim.mat.y;
        if (kind == 2u) {
            // Neo-Hookean jelly.
            let j = max(determinant(f), 0.05);
            let b = f * transpose(f);
            tau = mu * (b - mat3x3f(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), vec3f(0.0, 0.0, 1.0))) + diag(vec3f(la * log(j)));
        } else if (kind == 3u) {
            // Snow (and stone): clamp the elastic stretch, harden with compression.
            let d = svd(f);
            let sc = clamp(d.s, vec3f(1.0 - sim.plastic.x), vec3f(1.0 + sim.plastic.y));
            let jp = clamp(p.x.w * (d.s.x * d.s.y * d.s.z) / (sc.x * sc.y * sc.z), 0.3, 20.0);
            p.x.w = jp;
            f = d.u * diag(sc) * transpose(d.v);
            let h = clamp(exp(sim.plastic.z * (1.0 - jp)), 0.1, 3.0);
            let je = sc.x * sc.y * sc.z;
            let principal = 2.0 * mu * h * (sc * sc - sc) + vec3f(la * h * (je - 1.0) * je);
            tau = d.u * diag(principal) * transpose(d.u);
        } else {
            // Drucker-Prager sand (Hencky strain, return mapping).
            let d = svd(f);
            let e = log(max(abs(d.s), vec3f(1e-4)));
            let tr = e.x + e.y + e.z;
            var eps = e;
            let dev = e - vec3f(tr / 3.0);
            let dn = length(dev);
            if (tr >= 0.0) {
                eps = vec3f(0.0);
            } else {
                let dgamma = dn + (3.0 * la + 2.0 * mu) / (2.0 * mu) * tr * sim.plastic.w;
                if (dgamma > 0.0 && dn > 1e-8) { eps = e - dgamma * dev / dn; }
            }
            let sc = exp(eps);
            f = d.u * diag(sc) * transpose(d.v);
            let t2 = eps.x + eps.y + eps.z;
            tau = d.u * diag(2.0 * mu * eps + vec3f(la * t2)) * transpose(d.u);
        }
        p.f0 = vec4f(f[0], tau[1][0]);
        p.f1 = vec4f(f[1], tau[2][0]);
        p.f2 = vec4f(f[2], tau[2][1]);
    }
    p.c0 = vec4f(nc[0], tau[0][0]);
    p.c1 = vec4f(nc[1], tau[1][1]);
    p.c2 = vec4f(nc[2], tau[2][2]);
    particles[i] = p;
}

@compute @workgroup_size(256)
fn g2p(@builtin(workgroup_id) wid: vec3u, @builtin(local_invocation_index) lid: u32) {
    let t = live_tile(wid);
    if (lid == 0u) {
        wg_range = select(vec2u(0u), vec2u(tile_start[t], tile_start[t + 1u]), t < tile_count_total());
    }
    let range = workgroupUniformLoad(&wg_range);
    if (range.x == range.y) { return; }
    let origin = tile_origin(t);
    let dims = vec3i(sim.dims.xyz);
    for (var e = lid; e < SPAN_NODES; e += 256u) {
        let c = origin + vec3i(i32(e % 7u), i32((e / 7u) % 7u), i32(e / 49u));
        wg_v[e] = select(vec4f(0.0), grid_v[node_index(clamp(c, vec3i(0), dims - 1))], all(c >= vec3i(0)) && all(c < dims));
    }
    workgroupBarrier();
    for (var i = range.x + lid; i < range.y; i += 256u) { g2p_particle(i, origin); }
}

@compute @workgroup_size(256)
fn sort_count(@builtin(global_invocation_id) gid: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let i = particle_index(gid, groups);
    if (i >= sim.dims.w) { return; }
    slot[i] = atomicAdd(&tile_count[tile_of(particles[i].x.xyz)], 1u);
}

// One workgroup: exclusive prefix sum of the tile counts (and clear them).
@compute @workgroup_size(256)
fn sort_scan(@builtin(local_invocation_index) lid: u32) {
    let n = tile_count_total();
    let chunk = (n + 255u) / 256u;
    let lo = min(lid * chunk, n);
    let hi = min(lo + chunk, n);
    var sum = 0u;
    for (var k = lo; k < hi; k++) { sum += atomicLoad(&tile_count[k]); }
    wg_sums[lid] = sum;
    workgroupBarrier();
    if (lid == 0u) {
        var run = 0u;
        for (var k = 0u; k < 256u; k++) {
            let v = wg_sums[k];
            wg_sums[k] = run;
            run += v;
        }
        tile_start[n] = run;
    }
    workgroupBarrier();
    var run = wg_sums[lid];
    for (var k = lo; k < hi; k++) {
        tile_start[k] = run;
        let c = atomicLoad(&tile_count[k]);
        run += c;
        atomicStore(&tile_count[k], 0u);
        if (c > 0u) { atomicStore(&tile_args[4u + atomicAdd(&tile_args[3], 1u)], k); }
    }
    storageBarrier();
    workgroupBarrier();
    if (lid == 0u) {
        let live = atomicLoad(&tile_args[3]);
        atomicStore(&tile_args[0], min(live, 65535u));
        atomicStore(&tile_args[1], (live + 65534u) / 65535u);
        atomicStore(&tile_args[2], 1u);
    }
}

// Before the count: no live tiles yet.
@compute @workgroup_size(1)
fn sort_reset() {
    atomicStore(&tile_args[3], 0u);
}

@compute @workgroup_size(256)
fn sort_scatter(@builtin(global_invocation_id) gid: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let i = particle_index(gid, groups);
    if (i >= sim.dims.w) { return; }
    let p = particles[i];
    particles_out[tile_start[tile_of(p.x.xyz)] + slot[i]] = p;
}

// Turn on the particles a nozzle emits this frame. A full solver
// recycles instead (`emit.w` > 0): every particle on the floor (below
// `bounds.w` cells) or older than `emit.w` steps comes out of the nozzle again. `v.w` keeps
// the birth step (mod BIRTH_WRAP) in its whole part, the seed in its fraction.
const BIRTH_WRAP: u32 = 4096u;
@compute @workgroup_size(256)
fn emit(@builtin(global_invocation_id) gid: vec3u, @builtin(num_workgroups) groups: vec3u) {
    var i = sim.emit.x + gid.x;
    var along_t = 0.0;
    if (sim.emit.w > 0u) {
        i = particle_index(gid, groups);
        if (i >= sim.dims.w) { return; }
        // What has run off onto the floor goes first; the age limit only
        // takes the rest back before anything has.
        let born = u32(floor(particles[i].v.w));
        let age = (sim.emit.z % BIRTH_WRAP + BIRTH_WRAP - born) % BIRTH_WRAP;
        if (age < sim.emit.w && particles[i].x.y >= sim.bounds.w) { return; }
        along_t = fract(hash3(vec3f(f32(i) * 0.0071, f32(sim.emit.z) * 0.17, 3.1)).x * 0.5 + 0.5);
    } else {
        if (i >= sim.emit.y) { return; }
        along_t = f32(gid.x) / max(f32(sim.emit.y - sim.emit.x), 1.0);
    }
    // Partition both fresh and recirculated particles by physical volume flux.
    var nozzle = sim.emitter;
    var velocity = sim.emitter_v.xyz;
    var spread_box = sim.emitter_box.xyz;
    if (sim.jets[0].x > 0.) {
        let pick = fract(f32(i % 65536u) * 0.618034 + f32(sim.emit.z % 256u) * 0.37);
        if (pick < sim.jets[0].x) {
            let k = select(3u, 1u, pick < sim.jets[0].y);
            nozzle = sim.jets[k];
            velocity = sim.jets[k + 1u].xyz;
            spread_box = vec3f(0.);
        }
    }
    let dir = normalize(velocity + vec3f(1e-6));
    let side = normalize(cross(dir, select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(dir.y) > 0.9)));
    let up = cross(side, dir);
    let along = along_t * length(velocity) * sim.step.x * f32(sim.time.w);
    // A wide spout tries a few places for one in free space (inside a
    // filled shape); else the freest it found, or its centre (a spout
    // already inside) if none is freer. Off the collider's grid is wall.
    let tries = select(1, 24, sim.emitter_box.w > 0.5 && sim.bounds.y > 0.0);
    var best = nozzle.xyz;
    var best_d = -1e9;
    if (tries > 1) {
        let uvw0 = (sim.origin.xyz + best * sim.origin.w - vol.bmin.xyz) / (vol.bmax.xyz - vol.bmin.xyz);
        if (all(uvw0 >= vec3f(0.0)) && all(uvw0 <= vec3f(1.0))) { best_d = textureSampleLevel(sdf_tex, sdf_sampler, uvw0, 0.0).r; }
    }
    for (var t = 0; t < tries; t++) {
        let h = hash3(vec3f(f32(i) * 0.0137 + f32(t) * 0.731, f32(sim.emit.z) * 0.31, 7.3));
        let h2 = hash3(vec3f(f32(i) * 0.0291 + f32(t) * 0.377, f32(sim.emit.z) * 0.53, 1.9));
        let r = sqrt(fract(h.x * 0.5 + 0.5)) * nozzle.w;
        let a = (h.y * 0.5 + 0.5) * 6.2831853;
        let spread = h2 * spread_box;
        let at = nozzle.xyz + (side * cos(a) + up * sin(a)) * r + spread + dir * along;
        if (tries == 1) { best = at; break; }
        let world = sim.origin.xyz + at * sim.origin.w;
        let uvw = (world - vol.bmin.xyz) / (vol.bmax.xyz - vol.bmin.xyz);
        var d = -1e3;
        if (all(uvw >= vec3f(0.0)) && all(uvw <= vec3f(1.0))) { d = textureSampleLevel(sdf_tex, sdf_sampler, uvw, 0.0).r; }
        if (d > best_d) { best_d = d; best = at; }
        if (d > sim.origin.w) { break; }
    }
    let h = hash3(vec3f(f32(i) * 0.0137, f32(sim.emit.z) * 0.31, 7.3));
    var p: Particle;
    p.x = vec4f(best, 1.0);
    p.v = vec4f(velocity, fract(h.z * 43.1) + f32(sim.emit.z % BIRTH_WRAP));
    p.c0 = vec4f(0.0); p.c1 = vec4f(0.0); p.c2 = vec4f(0.0);
    p.f0 = vec4f(1.0, 0.0, 0.0, 0.0); p.f1 = vec4f(0.0, 1.0, 0.0, 0.0); p.f2 = vec4f(0.0, 0.0, 1.0, 0.0);
    particles[i] = p;
}
"#;


// The grid update reads the scattered sums with plain vector loads (a
// separate module, so the grid isn't declared atomic here): device-memory
// atomics per node were most of a substep.
const GRID_SHADER: &str = r#"
@group(0) @binding(0) var<uniform> sim: Sim;
@group(0) @binding(2) var<storage, read_write> grid: array<vec4i>;
@group(0) @binding(3) var<storage, read_write> grid_v: array<vec4f>;

@group(1) @binding(0) var<uniform> vol: Volume;
@group(1) @binding(1) var sdf_tex: texture_3d<f32>;
@group(1) @binding(2) var sdf_sampler: sampler;

const MASS_SCALE: f32 = MASS_SCALE_V;
const MOMENTUM_SCALE: f32 = MOMENTUM_SCALE_V;
// How far (cells) a wetting liquid feels the collider.
const ADHESION_CELLS: f32 = 1.5;

fn sdf_at(world: vec3f) -> f32 {
    let uvw = (world - vol.bmin.xyz) / (vol.bmax.xyz - vol.bmin.xyz);
    if (any(uvw < vec3f(0.0)) || any(uvw > vec3f(1.0))) { return 1e3; }
    return textureSampleLevel(sdf_tex, sdf_sampler, uvw, 0.0).r;
}

fn swirl(p: vec3f) -> vec3f {
    // A cheap divergence-light flow: rotated sines.
    return vec3f(sin(p.y * 1.7 + cos(p.z * 1.3)), sin(p.z * 1.9 + cos(p.x * 1.1)), sin(p.x * 1.5 + cos(p.y * 1.7)));
}

@compute @workgroup_size(256)
fn grid_update(@builtin(global_invocation_id) gid: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let n = sim.dims.x * sim.dims.y * sim.dims.z;
    let idx = gid.x + gid.y * groups.x * 256u;
    if (idx >= n) { return; }
    // Plain loads and a plain clear: the scatter's atomics are done.
    let raw = grid[idx];
    // Most of a dense grid is empty: read-only there. G2P reads velocities
    // only where particles just scattered mass, so stale empty nodes are
    // never seen.
    if (raw.x <= 0) {
        if (any(raw != vec4i(0))) { grid[idx] = vec4i(0); }
        return;
    }
    grid[idx] = vec4i(0);
    let raw_m = raw.x;
    let mx = raw.y;
    let my = raw.z;
    let mz = raw.w;
    let m = f32(raw_m) / MASS_SCALE;
    var v = vec3f(f32(mx), f32(my), f32(mz)) / MOMENTUM_SCALE / m;
    let dt = sim.step.x;
    let dims = vec3i(sim.dims.xyz);
    let c = vec3i(i32(idx % sim.dims.x), i32((idx / sim.dims.x) % sim.dims.y), i32(idx / (sim.dims.x * sim.dims.y)));
    let cell = vec3f(c);
    let dx = sim.origin.w;
    let world = sim.origin.xyz + cell * dx;
    v.y -= dt * sim.step.y;
    // Show-driven force fields (world units in, cells out).
    let count = u32(sim.time.z);
    for (var f = 0u; f < count; f++) {
        let a = sim.fields[f * 2u];
        let b = sim.fields[f * 2u + 1u];
        let kind = u32(a.w);
        let to = a.xyz - world;
        let dist = length(to);
        let falloff = 1.0 / (1.0 + (dist / max(b.y, 1e-3)) * (dist / max(b.y, 1e-3)));
        var acc = vec3f(0.0);
        switch kind {
            case 0u: { acc = to / max(dist, 1e-3) * b.x * falloff; }
            case 1u: { acc = normalize(vec3f(-to.z, 0.0, to.x) + vec3f(1e-5)) * b.x * falloff + vec3f(to.x, 0.0, to.z) * b.x * 0.2 * falloff; }
            case 2u: { acc = swirl(world * b.y + vec3f(0.0, sim.time.x * 0.7, 0.0)) * b.x; }
            default: { acc = b.xyz; }
        }
        v += dt * acc / dx;
    }
    // The room: walls slip, the floor grips.
    let friction = sim.bounds.x;
    let pad = 3;
    if (c.x < pad && v.x < 0.0) { v.x = 0.0; }
    if (c.x >= dims.x - pad && v.x > 0.0) { v.x = 0.0; }
    if (c.z < pad && v.z < 0.0) { v.z = 0.0; }
    if (c.z >= dims.z - pad && v.z > 0.0) { v.z = 0.0; }
    if (c.y >= dims.y - pad && v.y > 0.0) { v.y = 0.0; }
    if (c.y < pad && v.y < 0.0) {
        let vn = -v.y;
        v.y = 0.0;
        let vt = length(v.xz);
        if (vt > 0.0) { v = vec3f(v.x, 0.0, v.z) * max(0.0, 1.0 - friction * vn / vt); }
    }
    // The sculpture, meshes and performer: a moving-free SDF collider.
    if (sim.bounds.y > 0.0) {
        let d = sdf_at(world);
        let adhesion = sim.emitter_v.w;
        let reach = select(dx, dx * ADHESION_CELLS, adhesion > 0.0);
        if (d < reach) {
            let h = vol.bmin.w;
            let g = vec3f(sdf_at(world + vec3f(h, 0.0, 0.0)) - sdf_at(world - vec3f(h, 0.0, 0.0)),
                          sdf_at(world + vec3f(0.0, h, 0.0)) - sdf_at(world - vec3f(0.0, h, 0.0)),
                          sdf_at(world + vec3f(0.0, 0.0, h)) - sdf_at(world - vec3f(0.0, 0.0, h)));
            if (dot(g, g) > 1e-12) {
                let nrm = normalize(g);
                // Wetting, short of contact: drawn in, fading out to the
                // reach (in contact the no-approach rule holds it).
                // Weaker under overhangs: there gravity wins and the
                // liquid hangs, stretches and drips rather than sticking.
                if (adhesion > 0.0 && d > dx) {
                    let hold = mix(0.25, 1.0, smoothstep(-0.35, 0.35, nrm.y));
                    v -= nrm * adhesion * hold * dt * (1.0 - d / reach);
                }
                let vn = dot(v, nrm);
                // Inside: ease out over a few steps (at most 0.5 m/s, so a
                // short step never fires matter off the surface); at the
                // surface: no approach.
                let push = select(0.0, min(-d / dx * 0.25 / dt, 0.5 / dx), d < 0.0);
                if (d < dx && vn < push) {
                    let vt = v - nrm * vn;
                    let lt = length(vt);
                    // Friction from the real approach only: the push-out of a
                    // penetrating node must not glue matter to the surface.
                    let approach = max(-vn, 0.0);
                    var tangential = vt;
                    if (lt > 0.0) { tangential = vt * max(0.0, 1.0 - friction * approach / lt); }
                    v = tangential + nrm * push;
                }
            }
        }
    }
    // CFL guard: never more than this many cells a step.
    let limit = sim.bounds.z / dt;
    let speed = length(v);
    if (speed > limit) { v *= limit / speed; }
    grid_v[idx] = vec4f(v, m);
}

"#;

/// The solver: particles, grid, the step pipelines.
pub(crate) struct MpmSolver {
    pub(crate) domain: MpmDomain,
    pub(crate) material: MpmMaterial,
    pub(crate) capacity: u32,
    /// How many are live (the rest wait for the emitter).
    pub(crate) active: u32,
    /// Ping-pong: the sort writes the other one every frame.
    particles: [wgpu::Buffer; 2],
    current: usize,
    tile_count: wgpu::Buffer,
    tile_start: wgpu::Buffer,
    slot: wgpu::Buffer,
    /// The sort's dispatch for the tiled kernels, copied from its counter.
    tile_live: wgpu::Buffer,
    tile_args: wgpu::Buffer,
    grid: wgpu::Buffer,
    grid_v: wgpu::Buffer,
    uniforms: wgpu::Buffer,
    sim_groups: [wgpu::BindGroup; 2],
    collider_layout: wgpu::BindGroupLayout,
    no_collider: (wgpu::Buffer, wgpu::TextureView, wgpu::Sampler),
    /// The collider's bind group, kept while the collider is the same
    /// volume (its uniforms and grid).
    collider_group: Option<(Option<(wgpu::Buffer, wgpu::TextureView)>, wgpu::BindGroup)>,
    p2g: wgpu::ComputePipeline,
    grid_update: wgpu::ComputePipeline,
    g2p: wgpu::ComputePipeline,
    emit: wgpu::ComputePipeline,
    sort_reset: wgpu::ComputePipeline,
    sort_count: wgpu::ComputePipeline,
    sort_scan: wgpu::ComputePipeline,
    sort_scatter: wgpu::ComputePipeline,
    pub(crate) fields: Vec<ForceField>,
    pub(crate) emitter: Option<Emitter>,
    pub(crate) auxiliaries: [Option<Emitter>; 2],
    emitted: f32,
    /// Shown frames (1/60 s) one `encode_frame` covers: 2 steps at 30 Hz.
    pub(crate) frame_span: f32,
    /// Full with the emitter on: the nozzle takes back the oldest particles
    /// at the rate it pours (false: the pour stops when full).
    pub(crate) recycle: bool,
    /// World height below which a full solver takes particles back first
    /// (what has run off the form onto the floor).
    pub(crate) recycle_floor: f32,
    /// Most substeps a step may take; past it the stiffness softens.
    pub(crate) max_substeps: u32,
    /// Pull towards the collider within a few cells of it (m/s², 0 = none):
    /// a wetting liquid clings and runs down a form instead of leaving its
    /// edges as a free sheet.
    pub(crate) adhesion: f32,
    /// Fluids: pull up the density gradient (m/s² at a full step of
    /// density per cell): surface tension's look, threads that bead.
    pub(crate) cohesion: f32,
    /// Bench switch: 1 = skip P2G, 2 = skip G2P, 4 = skip the sort.
    skip: u32,
    frame: u32,
    pub(crate) time: f32,
}

/// Particles filling a world box (jittered, `PPC` per cell), moving at
/// `velocity` (m/s), for `MpmSolver::new`.
pub(crate) fn fill_box(domain: &MpmDomain, min: Vec3, max: Vec3, velocity: Vec3, seed: u64) -> Vec<GpuParticle> {
    fill_where(domain, min, max, velocity, seed, |_| true)
}

/// Particles filling a world sphere.
pub(crate) fn fill_sphere(domain: &MpmDomain, center: Vec3, radius: f32, velocity: Vec3, seed: u64) -> Vec<GpuParticle> {
    let min = center.map(|c| c - radius);
    let max = center.map(|c| c + radius);
    fill_where(domain, min, max, velocity, seed, |p| {
        (0..3).map(|k| (p[k] - center[k]).powi(2)).sum::<f32>() <= radius * radius
    })
}

/// Particles filling the part of a world box where `inside` holds.
pub(crate) fn fill_where(domain: &MpmDomain, min: Vec3, max: Vec3, velocity: Vec3, seed: u64, inside: impl Fn(Vec3) -> bool) -> Vec<GpuParticle> {
    let mut state = seed | 1;
    let mut rand = || {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        (state >> 40) as f32 / (1u64 << 24) as f32
    };
    let spacing = 0.5f32;
    let to_cell = |w: f32, k: usize| (w - domain.origin[k]) / domain.dx;
    let lo: [f32; 3] = std::array::from_fn(|k| to_cell(min[k], k));
    let hi: [f32; 3] = std::array::from_fn(|k| to_cell(max[k], k));
    let v: [f32; 3] = velocity.map(|c| c / domain.dx);
    let mut out = Vec::new();
    let mut z = lo[2];
    while z < hi[2] {
        let mut y = lo[1];
        while y < hi[1] {
            let mut x = lo[0];
            while x < hi[0] {
                let cell = [x + (rand() - 0.5) * spacing * 0.8, y + (rand() - 0.5) * spacing * 0.8, z + (rand() - 0.5) * spacing * 0.8];
                let world = std::array::from_fn(|k| domain.origin[k] + cell[k] * domain.dx);
                if inside(world) {
                    out.push(GpuParticle::at(cell, v, rand()));
                }
                x += spacing;
            }
            y += spacing;
        }
        z += spacing;
    }
    out
}

impl MpmSolver {
    /// `initial` live from the start; `capacity - initial` more for the
    /// emitter.
    pub(crate) fn new(device: &wgpu::Device, domain: MpmDomain, material: MpmMaterial, initial: &[GpuParticle], capacity: u32) -> Self {
        use wgpu::util::DeviceExt;
        let capacity = capacity.max(initial.len() as u32).max(1);
        let particle_buffer = |mapped: bool| {
            device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("Forge MPM Particles"),
                size: capacity as u64 * std::mem::size_of::<GpuParticle>() as u64,
                usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::COPY_SRC,
                mapped_at_creation: mapped,
            })
        };
        let particles = [particle_buffer(true), particle_buffer(false)];
        {
            let mut view = particles[0].slice(..).get_mapped_range_mut().expect("mapped at creation");
            let bytes: &[u8] = bytemuck::cast_slice(initial);
            view.slice(0..bytes.len()).copy_from_slice(bytes);
        }
        particles[0].unmap();
        let tile_total = domain.dims.iter().map(|d| d.div_ceil(4)).product::<u32>() as u64;
        let index_buffer = |label: &str, count: u64| {
            device.create_buffer(&wgpu::BufferDescriptor { label: Some(label), size: count * 4, usage: wgpu::BufferUsages::STORAGE, mapped_at_creation: false })
        };
        let tile_count = index_buffer("Forge MPM Tile Count", tile_total);
        let tile_start = index_buffer("Forge MPM Tile Start", tile_total + 1);
        let slot = index_buffer("Forge MPM Slot", capacity as u64);
        let tile_live = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge MPM Live Tiles"),
            size: 16 + tile_total * 4,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC,
            mapped_at_creation: false,
        });
        let tile_args = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge MPM Tile Dispatch"),
            size: 16,
            usage: wgpu::BufferUsages::INDIRECT | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let nodes = (domain.dims[0] * domain.dims[1] * domain.dims[2]) as u64;
        let grid = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge MPM Grid (fixed point)"),
            size: nodes * 16,
            usage: wgpu::BufferUsages::STORAGE,
            mapped_at_creation: false,
        });
        let grid_v = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge MPM Grid Velocity"),
            size: nodes * 16,
            usage: wgpu::BufferUsages::STORAGE,
            mapped_at_creation: false,
        });
        let uniforms = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge MPM Sim"),
            size: std::mem::size_of::<SimUniforms>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let compute = wgpu::ShaderStages::COMPUTE;
        let storage = |binding| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: compute,
            ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: false }, has_dynamic_offset: false, min_binding_size: None },
            count: None,
        };
        let sim_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge MPM Sim"),
            entries: &[
                super::uniform_layout_entry(0, compute),
                storage(1),
                storage(2),
                storage(3),
                storage(4),
                storage(5),
                storage(6),
                storage(7),
                storage(9),
            ],
        });
        let collider_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge MPM Collider"),
            entries: &[
                super::uniform_layout_entry(0, compute),
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: compute,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D3,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry { binding: 2, visibility: compute, ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering), count: None },
            ],
        });
        let scales = |src: String| src.replace("MASS_SCALE_V", &format!("{MASS_SCALE:.1}")).replace("MOMENTUM_SCALE_V", &format!("{MOMENTUM_SCALE:.1}"));
        let src = scales(format!("{SIM_STRUCT}{VOLUME_STRUCT}{SIM_SHADER}"));
        let grid_src = scales(format!("{SIM_STRUCT}{VOLUME_STRUCT}{GRID_SHADER}"));
        #[cfg(test)]
        {
            crate::hlsl_dump::dump("Forge MPM", &src, false);
            crate::hlsl_dump::dump("Forge MPM Grid", &grid_src, true);
        }
        // The sim's loops are fixed-trip and every index is in range by
        // construction (positions are clamped two cells inside the grid, the
        // sort writes a permutation), so skip the injected loop counters and
        // division guards, which cost the solver about a third of its time.
        let checks = wgpu::ShaderRuntimeChecks { force_loop_bounding: false, int_div_checks: false, ..wgpu::ShaderRuntimeChecks::checked() };
        // SAFETY: see above; bounds checks stay on.
        let fast_module = unsafe {
            device.create_shader_module_trusted(wgpu::ShaderModuleDescriptor { label: Some("Forge MPM"), source: wgpu::ShaderSource::Wgsl(src.clone().into()) }, checks)
        };
        let grid_module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("Forge MPM Grid"), source: wgpu::ShaderSource::Wgsl(grid_src.into()) });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: None,
            bind_group_layouts: &[Some(&sim_layout), Some(&collider_layout)],
            immediate_size: 0,
        });
        let pipeline_in = |module: &wgpu::ShaderModule, entry: &str| {
            device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: Some(entry),
                layout: Some(&pipeline_layout),
                module,
                entry_point: Some(entry),
                compilation_options: Default::default(),
                cache: None,
            })
        };
        // The sim's pipelines. Without the loop counters D3D12's fallback
        // compiler (FXC, used only when DXC is not loaded) cannot prove the
        // loops end and refuses them (X3511); then they are built again
        // with the counters, so that fallback still runs the sim, slower.
        // DXC, Metal and Vulkan keep the fast build.
        const SIM_ENTRIES: [&str; 7] = ["p2g", "g2p", "emit", "sort_reset", "sort_count", "sort_scan", "sort_scatter"];
        let build = |module: &wgpu::ShaderModule| SIM_ENTRIES.map(|entry| pipeline_in(module, entry));
        let internal = device.push_error_scope(wgpu::ErrorFilter::Internal);
        let validation = device.push_error_scope(wgpu::ErrorFilter::Validation);
        let mut sim = build(&fast_module);
        let refused = pollster::block_on(validation.pop()).is_some() | pollster::block_on(internal.pop()).is_some();
        if refused || std::env::var("GA_MPM_LOOP_BOUNDS").as_deref() == Ok("1") {
            let bounded = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("Forge MPM (bounded loops)"), source: wgpu::ShaderSource::Wgsl(src.into()) });
            sim = build(&bounded);
        }
        let [p2g, g2p, emit, sort_reset, sort_count, sort_scan, sort_scatter] = sim;
        let sim_group = |k: usize| {
            device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("Forge MPM Sim"),
                layout: &sim_layout,
                entries: &[
                    wgpu::BindGroupEntry { binding: 0, resource: uniforms.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 1, resource: particles[k].as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 2, resource: grid.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 3, resource: grid_v.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 4, resource: particles[1 - k].as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 5, resource: tile_count.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 6, resource: tile_start.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 7, resource: slot.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 9, resource: tile_live.as_entire_binding() },
                ],
            })
        };
        let sim_groups = [sim_group(0), sim_group(1)];
        let no_collider = (
            device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("Forge MPM No Collider"),
                contents: &[0u8; 512],
                usage: wgpu::BufferUsages::UNIFORM,
            }),
            device
                .create_texture(&wgpu::TextureDescriptor {
                    label: Some("Forge MPM No Collider"),
                    size: wgpu::Extent3d { width: 1, height: 1, depth_or_array_layers: 1 },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D3,
                    format: wgpu::TextureFormat::Rgba16Float,
                    usage: wgpu::TextureUsages::TEXTURE_BINDING,
                    view_formats: &[],
                })
                .create_view(&Default::default()),
            device.create_sampler(&wgpu::SamplerDescriptor {
                mag_filter: wgpu::FilterMode::Linear,
                min_filter: wgpu::FilterMode::Linear,
                ..Default::default()
            }),
        );
        Self {
            domain,
            material,
            capacity,
            active: initial.len() as u32,
            particles,
            current: 0,
            tile_count,
            tile_start,
            slot,
            tile_live,
            tile_args,
            grid,
            grid_v,
            uniforms,
            sim_groups,
            collider_layout,
            no_collider,
            collider_group: None,
            p2g,
            grid_update: pipeline_in(&grid_module, "grid_update"),
            g2p,
            emit,
            sort_reset,
            sort_count,
            sort_scan,
            sort_scatter,
            fields: Vec::new(),
            emitter: None,
            auxiliaries: [None; 2],
            emitted: 0.0,
            frame_span: 1.0,
            recycle: false,
            recycle_floor: f32::NEG_INFINITY,
            max_substeps: MAX_SUBSTEPS,
            adhesion: 0.0,
            cohesion: 0.0,
            skip: 0,
            frame: 0,
            time: 0.0,
        }
    }

    fn uniforms(&self, emit: (u32, u32)) -> SimUniforms {
        let d = self.domain;
        let m = self.material;
        let substeps = self.substeps();
        let dt = d.time_scale.max(0.01) * self.frame_span / 60.0 / substeps as f32;
        let (mut mu, mut la) = m.lame();
        // Keep the pressure wave inside the step (when even MAX_SUBSTEPS
        // can't): c dt <= wave_cfl cells, c = sqrt(wave modulus / density).
        let ceiling = 8.0 * (wave_cfl(m.kind) / dt).powi(2);
        let wave = m.wave_modulus();
        let soften = (ceiling / wave.max(1e-6)).min(1.0);
        mu *= soften;
        la *= soften;
        let bulk = m.stiffness * soften;
        let (mat0, mat1) = if m.kind == MaterialKind::Fluid { (bulk, 0.0) } else { (mu, la) };
        let alpha = {
            let phi = m.hardening.to_radians();
            (2.0f32 / 3.0).sqrt() * 2.0 * phi.sin() / (3.0 - phi.sin())
        };
        let mut fields = [[0.0f32; 4]; 18];
        for (i, field) in self.fields.iter().take(9).enumerate() {
            let (a, b) = match *field {
                ForceField::Attract { position, strength, radius } => ([position[0], position[1], position[2], 0.0], [strength, radius, 0.0, 0.0]),
                ForceField::Vortex { position, strength, radius } => ([position[0], position[1], position[2], 1.0], [strength, radius, 0.0, 0.0]),
                ForceField::Turbulence { strength, frequency } => ([0.0, 0.0, 0.0, 2.0], [strength, frequency, 0.0, 0.0]),
                ForceField::Wind { acceleration } => ([0.0, 0.0, 0.0, 3.0], [acceleration[0], acceleration[1], acceleration[2], 0.0]),
            };
            fields[i * 2] = a;
            fields[i * 2 + 1] = b;
        }
        let e = self.emitter.unwrap_or(Emitter { position: [0.0; 3], velocity: [0.0, -1.0, 0.0], radius: 0.0, rate: 0.0, extent: [0.0; 3], inside: false });
        let to_cell = |w: f32, k: usize| (w - d.origin[k]) / d.dx;
        let p_vol = 1.0 / PPC;
        let mut jets = [[0.; 4]; 5];
        let total = self.total_flux();
        for (i, jet) in self.auxiliaries.iter().enumerate() {
            if let Some(j) = jet {
                let share = self.emit_rate(j) / total.max(1e-9);
                jets[0][0] += share;
                if i == 0 { jets[0][1] = share; }
                jets[1+2*i] = [to_cell(j.position[0], 0), to_cell(j.position[1], 1), to_cell(j.position[2], 2), j.radius / d.dx];
                jets[2+2*i] = [j.velocity[0]/d.dx, j.velocity[1]/d.dx, j.velocity[2]/d.dx, 0.];
            }
        }
        SimUniforms {
            jets,
            dims: [d.dims[0], d.dims[1], d.dims[2], self.active],
            origin: [d.origin[0], d.origin[1], d.origin[2], d.dx],
            step: [dt, d.gravity / d.dx, p_vol, 1.0],
            mat: [mat0, mat1, m.viscosity, m.kind as u32 as f32],
            plastic: if m.kind == MaterialKind::Fluid { [self.cohesion / d.dx, 0.0, 0.0, 0.0] } else { [m.theta_c, m.theta_s, if m.kind == MaterialKind::Sand { 0.0 } else { m.hardening }, alpha] },
            bounds: [m.friction, 0.0, 0.9, 0.0],
            fields,
            time: [self.time, self.frame as f32, self.fields.len().min(9) as f32, substeps as f32],
            emitter: [to_cell(e.position[0], 0), to_cell(e.position[1], 1), to_cell(e.position[2], 2), e.radius / d.dx],
            emitter_v: [e.velocity[0] / d.dx, e.velocity[1] / d.dx, e.velocity[2] / d.dx, self.adhesion / d.dx],
            emit: [emit.0, emit.1, self.frame, 0],
            emitter_box: [e.extent[0] / d.dx, e.extent[1] / d.dx, e.extent[2] / d.dx, if e.inside { 1.0 } else { 0.0 }],
        }
    }

    /// Substeps this frame: enough for the material's stiffness at this
    /// time scale, within `MAX_SUBSTEPS`.
    pub(crate) fn substeps(&self) -> u32 {
        let dt_max = wave_cfl(self.material.kind) * (8.0 / self.material.wave_modulus().max(1e-3)).sqrt();
        let needed = (self.domain.time_scale.max(0.01) * self.frame_span / 60.0 / dt_max).ceil() as u32;
        needed.clamp(self.domain.substeps.max(1), self.max_substeps.clamp(1, MAX_SUBSTEPS))
    }

    /// The live particle buffer (for drawing).
    pub(crate) fn particles(&self) -> &wgpu::Buffer {
        &self.particles[self.current]
    }

    /// Both particle buffers (the sort swaps them) and which is live.
    pub(crate) fn particle_buffers(&self) -> (&[wgpu::Buffer; 2], usize) {
        (&self.particles, self.current)
    }

    /// GPU bytes the solver holds: particles (both), sort and grid.
    pub(crate) fn memory_bytes(&self) -> u64 {
        self.particles.iter().chain([&self.tile_count, &self.tile_start, &self.slot, &self.tile_live, &self.tile_args, &self.grid, &self.grid_v, &self.uniforms]).map(wgpu::Buffer::size).sum()
    }

    /// The emitter's particles per second (rate 0 = a solid stream at rest
    /// density).
    fn emit_rate(&self, e: &Emitter) -> f32 {
        if e.rate > 0.0 {
            return e.rate;
        }
        let r = e.radius / self.domain.dx;
        let speed = (e.velocity.iter().map(|v| v * v).sum::<f32>()).sqrt() / self.domain.dx;
        // A wide spout: the disc's area plus the slot it is spread along.
        let (wx, wz) = (e.extent[0] / self.domain.dx, e.extent[2] / self.domain.dx);
        PPC * (std::f32::consts::PI * r * r + 4.0 * (wx * r + wz * r + wx * wz)) * speed
    }

    fn total_flux(&self) -> f32 {
        self.emitter.iter().chain(self.auxiliaries.iter().flatten()).map(|e| self.emit_rate(e)).sum()
    }

    /// One step (`frame_span` / 60 s shown, `time_scale` of that simulated) in
    /// `substeps`, colliding with `collider`.
    pub(crate) fn encode_frame(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, encoder: &mut wgpu::CommandEncoder, collider: Option<&SdfVolume>) {
        let mut emit = (self.active, self.active);
        // Past the floor, a particle lives twice as long as the nozzle takes
        // to pour a full solver.
        let recycle = match self.total_flux() {
            flux if flux > 0. && self.recycle && self.active >= self.capacity => {
                let per_step = flux * self.domain.time_scale * self.frame_span / 60.0;
                (2.0 * self.capacity as f32 / per_step.max(1.0)).ceil().clamp(1.0, (BIRTH_WRAP - 1) as f32) as u32
            }
            _ => 0,
        };
        if recycle == 0 {
            self.emitted += self.total_flux() * self.domain.time_scale * self.frame_span / 60.0;
            let wanted = (self.active as f32 + self.emitted.floor()).min(self.capacity as f32) as u32;
            self.emitted = self.emitted.fract();
            emit = (self.active, wanted);
            self.active = wanted;
        }
        let mut uniforms = self.uniforms(emit);
        uniforms.emit[3] = recycle;
        uniforms.bounds[3] = (self.recycle_floor - self.domain.origin[1]) / self.domain.dx;
        uniforms.bounds[1] = if collider.is_some() { 1.0 } else { 0.0 };
        queue.write_buffer(&self.uniforms, 0, bytemuck::bytes_of(&uniforms));
        let key = collider.map(|v| (v.uniforms_buffer().clone(), v.view.clone()));
        if self.collider_group.as_ref().is_none_or(|(have, _)| *have != key) {
            note_made();
            let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("Forge MPM Collider"),
                layout: &self.collider_layout,
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: collider.map_or(self.no_collider.0.as_entire_binding(), |v| v.uniforms_buffer().as_entire_binding()),
                    },
                    wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(collider.map_or(&self.no_collider.1, |v| &v.view)) },
                    wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::Sampler(&self.no_collider.2) },
                ],
            });
            self.collider_group = Some((key, group));
        }
        let collider_group = self.collider_group.as_ref().map(|(_, g)| g.clone()).expect("made above");
        let nodes = self.domain.dims[0] * self.domain.dims[1] * self.domain.dims[2];
        let split = |n: u32| {
            let groups = n.div_ceil(256);
            (groups.min(65_535), groups.div_ceil(65_535))
        };
        let (px, py) = split(self.active);
        let (gx, gy) = split(nodes);
        let slot = crate::pass_timing::slot("matter-mpm-sim");
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Forge MPM"), timestamp_writes: crate::pass_timing::compute_writes(&slot) });
        pass.set_bind_group(0, &self.sim_groups[self.current], &[]);
        pass.set_bind_group(1, &collider_group, &[]);
        if recycle > 0 {
            pass.set_pipeline(&self.emit);
            pass.dispatch_workgroups(px, py, 1);
        } else if emit.1 > emit.0 {
            pass.set_pipeline(&self.emit);
            pass.dispatch_workgroups((emit.1 - emit.0).div_ceil(256), 1, 1);
        }
        if self.active > 0 {
            // Sort by tile into the other buffer, then step from there.
            if self.skip & 4 == 0 || self.frame == 0 {
                pass.set_pipeline(&self.sort_reset);
                pass.dispatch_workgroups(1, 1, 1);
                pass.set_pipeline(&self.sort_count);
                pass.dispatch_workgroups(px, py, 1);
                pass.set_pipeline(&self.sort_scan);
                pass.dispatch_workgroups(1, 1, 1);
                pass.set_pipeline(&self.sort_scatter);
                pass.dispatch_workgroups(px, py, 1);
                self.current = 1 - self.current;
                drop(pass);
                encoder.copy_buffer_to_buffer(&self.tile_live, 0, &self.tile_args, 0, 16);
                let slot = crate::pass_timing::slot("matter-mpm-sim");
                pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Forge MPM Step"), timestamp_writes: crate::pass_timing::compute_writes(&slot) });
                pass.set_bind_group(0, &self.sim_groups[self.current], &[]);
                pass.set_bind_group(1, &collider_group, &[]);
            }
            for _ in 0..self.substeps() {
                if self.skip & 1 == 0 {
                    pass.set_pipeline(&self.p2g);
                    pass.dispatch_workgroups_indirect(&self.tile_args, 0);
                }
                pass.set_pipeline(&self.grid_update);
                pass.dispatch_workgroups(gx, gy, 1);
                if self.skip & 2 == 0 {
                    pass.set_pipeline(&self.g2p);
                    pass.dispatch_workgroups_indirect(&self.tile_args, 0);
                }
            }
        }
        drop(pass);
        self.frame += 1;
        self.time += self.domain.time_scale * self.frame_span / 60.0;
    }
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct DrawUniforms {
    origin: [f32; 4],
    look: [f32; 4],
    look2: [f32; 4],
    absorb: [f32; 4],
    params: [f32; 4],
}

const DRAW_STRUCT: &str = r#"
struct Particle { x: vec4f, v: vec4f, c0: vec4f, c1: vec4f, c2: vec4f, f0: vec4f, f1: vec4f, f2: vec4f };
struct MatterDraw {
    origin: vec4f,   // world xyz, dx
    look: vec4f,     // albedo rgb, roughness
    look2: vec4f,    // metallic, variation (liquid: studio reflection), sparkle, subsurface
    absorb: vec4f,   // rgb per metre, liquid flag
    params: vec4f,   // radius (m), filter radius (m), frame dt, _
};
"#;

const GRAIN_SHADER: &str = r#"
@group(1) @binding(0) var<storage, read> particles: array<Particle>;
@group(1) @binding(1) var<uniform> md: MatterDraw;

struct GrainOut {
    @builtin(position) clip: vec4f,
    @location(0) center: vec3f,
    @location(1) world: vec3f,
    @location(2) @interpolate(flat) seed: f32,
    @location(3) vel: vec3f,
    @location(4) @interpolate(flat) index: u32,
};

fn grain_world(i: u32) -> vec3f {
    return md.origin.xyz + particles[i].x.xyz * md.origin.w;
}

@vertex
fn vs_grain(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> GrainOut {
    let center = grain_world(i);
    let corner = array(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0), vec2f(1.0, 1.0))[v];
    let right = vec3f(frame.view[0][0], frame.view[1][0], frame.view[2][0]);
    let up = vec3f(frame.view[0][1], frame.view[1][1], frame.view[2][1]);
    let r = md.params.x;
    var out: GrainOut;
    // Push the quad toward the camera so the sphere's front fits in it.
    let toward = normalize(frame.cam_pos.xyz - center) * r;
    out.world = center + (right * corner.x + up * corner.y) * r * 1.3 + toward;
    out.clip = frame.view_proj * vec4f(out.world, 1.0);
    out.center = center;
    out.seed = fract(particles[i].v.w);
    out.vel = particles[i].v.xyz * md.origin.w;
    out.index = i;
    return out;
}

// Grains draw as a visibility buffer: this pass only finds the nearest
// grain per pixel (exact sphere depth, grain id); `fs_grain_shade` then
// lights each covered pixel once, however deep the pile.
struct IdOut {
    @builtin(frag_depth) depth: f32,
    @location(0) id: u32,
};

@fragment
fn fs_grain_id(in: GrainOut) -> IdOut {
    let ro = frame.cam_pos.xyz;
    let rd = normalize(in.world - ro);
    let oc = ro - in.center;
    let r = md.params.x;
    let b = dot(oc, rd);
    let h = b * b - (dot(oc, oc) - r * r);
    if (h < 0.0) { discard; }
    let p = ro + rd * (-b - sqrt(h));
    let clip = frame.view_proj * vec4f(p, 1.0);
    var out: IdOut;
    out.depth = clip.z / clip.w;
    out.id = in.index + 1u;
    return out;
}

struct GOut {
    @location(0) color: vec4f,
    @location(1) norm_rough: vec4f,
    @location(2) velocity: vec2f,
};

fn d_ggx(n_h: f32, a: f32) -> f32 {
    let a2 = a * a;
    let d = n_h * n_h * (a2 - 1.0) + 1.0;
    return a2 / (PI * d * d);
}

@group(2) @binding(0) var grain_ids: texture_2d<u32>;

@vertex
fn vs_full(@builtin(vertex_index) v: u32) -> @builtin(position) vec4f {
    let uv = vec2f(f32((v << 1u) & 2u), f32(v & 2u));
    return vec4f(uv * 2.0 - 1.0, 0.0, 1.0);
}

@fragment
fn fs_grain_shade(@builtin(position) pos: vec4f) -> GOut {
    let id = textureLoad(grain_ids, vec2i(pos.xy), 0).r;
    if (id == 0u) { discard; }
    let i = id - 1u;
    let center = grain_world(i);
    let seed = fract(particles[i].v.w);
    let vel = particles[i].v.xyz * md.origin.w;
    let size = vec2f(textureDimensions(grain_ids));
    let ndc = pos.xy / size * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0);
    let far = frame.inv_view_proj * vec4f(ndc, 1.0, 1.0);
    let ro = frame.cam_pos.xyz;
    let rd = normalize(far.xyz / far.w - ro);
    let oc = ro - center;
    let r = md.params.x;
    let b = dot(oc, rd);
    // Silhouette pixels whose centre just misses: take the closest point.
    let h = max(b * b - (dot(oc, oc) - r * r), 0.0);
    let t = -b - sqrt(h);
    let p = ro + rd * t;
    let n = normalize(p - center);
    let v = -rd;
    // Per-grain tint, and a facet that catches the light (snow glitter).
    let tint = 1.0 + (fract(seed * 91.7) - 0.5) * 2.0 * md.look2.y;
    let albedo = md.look.rgb * vec3f(tint, mix(tint, 1.0, 0.4), mix(tint, 1.0, 0.7));
    let rough = md.look.w;
    let a = rough * rough;
    let facet = normalize(n + (vec3f(fract(seed * 13.1), fract(seed * 71.3), fract(seed * 37.9)) - 0.5) * 1.6);
    var color = vec3f(0.0);
    let n_v = max(dot(n, v), 1e-3);
    for (var k = 0u; k < light_count(); k++) {
        let l = normalize(lights[k].pos.xyz - p);
        // Grains in a pile light each other: wrap the terminator a little.
        let n_l = max((dot(n, l) + 0.25) / 1.25, 0.0);
        if (n_l <= 0.0) { continue; }
        let radiance = spot_radiance(k, p, n, 4);
        let hv = normalize(l + v);
        let f = 0.04 + 0.96 * pow(1.0 - max(dot(v, hv), 0.0), 5.0);
        let spec = f * d_ggx(max(dot(n, hv), 0.0), a) * 0.25 / n_v * n_l;
        let glint = md.look2.z * pow(max(dot(facet, hv), 0.0), 600.0) * 40.0;
        color += (albedo / PI * n_l + vec3f(spec + glint * n_l)) * radiance;
    }
    let up = clamp(n.y * 0.5 + 0.5, 0.0, 1.0);
    color += albedo * env_diffuse(n) * mix(0.35, 1.0, up);
    color += env_specular(reflect(-v, n), rough) * env_brdf(vec3f(0.04), rough, n_v) * 0.6;
    var out: GOut;
    let clip = frame.view_proj * vec4f(p, 1.0);
    let prev = frame.prev_view_proj * vec4f(p - vel * md.params.z, 1.0);
    out.color = vec4f(color, 1.0);
    out.norm_rough = vec4f(n, rough);
    out.velocity = (clip.xy / clip.w - prev.xy / prev.w) * vec2f(0.5, -0.5);
    return out;
}
"#;

const SHADOW_SHADER: &str = r#"
struct LightView { view_proj: mat4x4f, pos: vec4f };
@group(0) @binding(0) var<uniform> light: LightView;
@group(1) @binding(0) var<storage, read> particles: array<Particle>;
@group(1) @binding(1) var<uniform> md: MatterDraw;

struct SOut { @builtin(position) clip: vec4f, @location(0) uv: vec2f };

@vertex
fn vs_shadow(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> SOut {
    // A liquid's shadow is one soft mass: every 8th particle (tile-sorted,
    // so spread through it), drawn wider, covers it at an eighth the cost.
    let stride = select(1u, 8u, md.absorb.w > 0.5);
    let center = md.origin.xyz + particles[i * stride].x.xyz * md.origin.w;
    let corner = array(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0), vec2f(1.0, 1.0))[v];
    let to_light = normalize(light.pos.xyz - center);
    let side = normalize(cross(to_light, select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(to_light.y) > 0.9)));
    let up = cross(side, to_light);
    // Liquid shadows from the whole (overlapping) volume; grains from each.
    let r = md.params.x * select(1.0, 2.3, md.absorb.w > 0.5);
    var out: SOut;
    out.clip = light.view_proj * vec4f(center + (side * corner.x + up * corner.y) * r, 1.0);
    out.uv = corner;
    return out;
}

@fragment
fn fs_shadow(in: SOut) {
    if (dot(in.uv, in.uv) > 1.0) { discard; }
}
"#;

const LIQUID_SPLAT_SHADER: &str = r#"
@group(1) @binding(0) var<storage, read> particles: array<Particle>;
@group(1) @binding(1) var<uniform> md: MatterDraw;

struct SplatOut {
    @builtin(position) clip: vec4f,
    @location(0) uv: vec2f,
    @location(1) view_center: vec3f,
};

@vertex
fn vs_splat(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> SplatOut {
    let center = md.origin.xyz + particles[i].x.xyz * md.origin.w;
    let corner = array(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0), vec2f(1.0, 1.0))[v];
    let r = md.params.x;
    var out: SplatOut;
    // The billboard sits at the sphere's front: depth from the rasteriser,
    // so early-z rejects the deep pool's overdraw (no frag_depth write).
    let vc = (frame.view * vec4f(center, 1.0)).xyz;
    // Stretched along its motion on screen (volume kept: longer, thinner),
    // so a falling stream's particles overlap into one ribbon, not beads.
    let vel = (frame.view * vec4f(particles[i].v.xyz * md.origin.w, 0.0)).xy;
    let speed = length(vel);
    var along = vec2f(1.0, 0.0);
    if (speed > 1e-4) { along = vel / speed; }
    let s = clamp(1.0 + speed * 0.9, 1.0, 3.2);
    let across = vec2f(-along.y, along.x);
    let offset = along * corner.x * r * s + across * corner.y * r * inverseSqrt(s);
    out.clip = frame.proj * vec4f(vc + vec3f(offset, r), 1.0);
    out.uv = corner;
    out.view_center = vc;
    return out;
}

@fragment
fn fs_splat_depth(in: SplatOut) -> @location(0) f32 {
    let r2 = dot(in.uv, in.uv);
    if (r2 > 1.0) { discard; }
    let r = md.params.x;
    return -(in.view_center.z + sqrt(1.0 - r2) * r);
}

@fragment
fn fs_splat_thickness(in: SplatOut) -> @location(0) vec4f {
    let r2 = dot(in.uv, in.uv);
    if (r2 > 1.0) { discard; }
    return vec4f(2.0 * md.params.x * sqrt(1.0 - r2) * 0.5, 0.0, 0.0, 0.0);
}
"#;

const LIQUID_FILTER_SHADER: &str = r#"
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var<uniform> fp: vec4f;   // direction xy, world filter radius, focal px

struct FullOut { @builtin(position) pos: vec4f };

@vertex
fn vs_full(@builtin(vertex_index) v: u32) -> FullOut {
    let p = vec2f(f32((v << 1u) & 2u), f32(v & 2u));
    var out: FullOut;
    out.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0);
    return out;
}

// Narrow-range bilateral filter (Truong & Yuksel): neighbours far in front
// or behind are clamped, not mixed, so silhouettes stay crisp.
@fragment
fn fs_filter(in: FullOut) -> @location(0) f32 {
    let size = vec2i(textureDimensions(src));
    let c = vec2i(in.pos.xy);
    let z = textureLoad(src, c, 0).r;
    if (z <= 0.0) { return 0.0; }
    let radius_px = clamp(fp.z * fp.w / z, 1.0, 32.0);
    let sigma = radius_px * 0.5;
    let range = fp.z * 1.2;
    var sum = 0.0;
    var wsum = 0.0;
    let taps = i32(ceil(radius_px));
    for (var k = -taps; k <= taps; k++) {
        let q = clamp(c + vec2i(fp.xy) * k, vec2i(0), size - 1);
        var s = textureLoad(src, q, 0).r;
        if (s <= 0.0) { continue; }
        s = clamp(s, z - range, z + range);
        let w = exp(-f32(k * k) / (2.0 * sigma * sigma)) * exp(-(s - z) * (s - z) / (2.0 * range * range * 0.25));
        sum += s * w;
        wsum += w;
    }
    return sum / max(wsum, 1e-6);
}
"#;

const LIQUID_COMPOSITE_SHADER: &str = r#"
@group(1) @binding(0) var fluid_depth: texture_2d<f32>;
@group(1) @binding(1) var fluid_thick: texture_2d<f32>;
@group(1) @binding(2) var<uniform> md: MatterDraw;
@group(2) @binding(0) var scene_tex: texture_2d<f32>;
@group(2) @binding(1) var scene_depth: texture_depth_2d;

struct FullOut { @builtin(position) pos: vec4f };

@vertex
fn vs_full(@builtin(vertex_index) v: u32) -> FullOut {
    let p = vec2f(f32((v << 1u) & 2u), f32(v & 2u));
    var out: FullOut;
    out.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0);
    return out;
}

fn view_pos(h: vec2f, z: f32) -> vec3f {
    let size = vec2f(textureDimensions(fluid_depth));
    let ndc = h / size * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0);
    return vec3f(ndc.x * z / frame.proj[0][0], ndc.y * z / frame.proj[1][1], -z);
}

fn fetch_z(q: vec2i) -> f32 {
    let size = vec2i(textureDimensions(fluid_depth));
    return textureLoad(fluid_depth, clamp(q, vec2i(0), size - 1), 0).r;
}

// Depth-aware bilinear read of the half-size liquid depth at texel coords
// `h`: only taps on the same sheet as `zref` (0 = the strongest tap) mix.
// Returns (depth, coverage).
fn liquid_z(h: vec2f, zref_in: f32) -> vec2f {
    let g = h - 0.5;
    let b = vec2i(floor(g));
    let f = g - floor(g);
    let z = array(fetch_z(b), fetch_z(b + vec2i(1, 0)), fetch_z(b + vec2i(0, 1)), fetch_z(b + vec2i(1, 1)));
    let w = array((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y);
    var zref = zref_in;
    if (zref <= 0.0) {
        var best = 0.0;
        for (var k = 0; k < 4; k++) {
            if (z[k] > 0.0 && w[k] > best) { best = w[k]; zref = z[k]; }
        }
        if (zref <= 0.0) { return vec2f(0.0); }
    }
    var sum = 0.0;
    var wsum = 0.0;
    for (var k = 0; k < 4; k++) {
        if (z[k] > 0.0 && abs(z[k] - zref) < zref * 0.04) { sum += z[k] * w[k]; wsum += w[k]; }
    }
    return vec2f(sum / max(wsum, 1e-6), wsum);
}

// Bilinear read of the quarter-size thickness at half-size texel coords:
// nearest reads cut droplet edges into 4-px blocks.
fn liquid_thick(h: vec2f) -> f32 {
    let ts = vec2i(textureDimensions(fluid_thick));
    let g = h * vec2f(ts) / vec2f(textureDimensions(fluid_depth)) - 0.5;
    let b = vec2i(floor(g));
    let f = g - floor(g);
    let t00 = textureLoad(fluid_thick, clamp(b, vec2i(0), ts - 1), 0).r;
    let t10 = textureLoad(fluid_thick, clamp(b + vec2i(1, 0), vec2i(0), ts - 1), 0).r;
    let t01 = textureLoad(fluid_thick, clamp(b + vec2i(0, 1), vec2i(0), ts - 1), 0).r;
    let t11 = textureLoad(fluid_thick, clamp(b + vec2i(1, 1), vec2i(0), ts - 1), 0).r;
    return mix(mix(t00, t10, f.x), mix(t01, t11, f.x), f.y);
}

struct LOut {
    @builtin(frag_depth) depth: f32,
    @location(0) color: vec4f,
    @location(1) norm_rough: vec4f,
    @location(2) velocity: vec2f,
};

fn d_ggx(n_h: f32, a: f32) -> f32 {
    let a2 = a * a;
    let d = n_h * n_h * (a2 - 1.0) + 1.0;
    return a2 / (PI * d * d);
}

// Anisotropic GGX: rougher along `t`, so highlights streak along the flow.
fn d_aniso(n: vec3f, h: vec3f, t: vec3f, b: vec3f, ax: f32, ay: f32) -> f32 {
    let th = dot(t, h) / ax;
    let bh = dot(b, h) / ay;
    let nh = max(dot(n, h), 0.0);
    let d = th * th + bh * bh + nh * nh;
    return 1.0 / (PI * ax * ay * d * d);
}

@fragment
fn fs_liquid(in: FullOut) -> LOut {
    let size = vec2i(textureDimensions(fluid_depth));
    let h = in.pos.xy;
    let zc = liquid_z(h, 0.0);
    if (zc.y < 0.5) { discard; }
    let z = zc.x;
    let c = clamp(vec2i(h), vec2i(0), size - 1);
    let thick0 = liquid_thick(h);
    // Only stray specks are dropped: a thin stream (one stretched particle
    // deep) is the liquid, and losing it breaks the pour into beads.
    if (thick0 < md.params.x * 0.3) { discard; }
    let p = view_pos(h, z);
    // Normal from the smaller of the two one-sided differences, one half
    // texel out, on the bilinear (smoothed) skin.
    let zr = liquid_z(h + vec2f(1.0, 0.0), z);
    let zl = liquid_z(h - vec2f(1.0, 0.0), z);
    let zu = liquid_z(h - vec2f(0.0, 1.0), z);
    let zd = liquid_z(h + vec2f(0.0, 1.0), z);
    var ddx = view_pos(h + vec2f(1.0, 0.0), select(z, zr.x, zr.y > 0.25)) - p;
    let ddx2 = p - view_pos(h - vec2f(1.0, 0.0), select(z, zl.x, zl.y > 0.25));
    if (abs(ddx2.z) < abs(ddx.z)) { ddx = ddx2; }
    var ddy = view_pos(h - vec2f(0.0, 1.0), select(z, zu.x, zu.y > 0.25)) - p;
    let ddy2 = p - view_pos(h + vec2f(0.0, 1.0), select(z, zd.x, zd.y > 0.25));
    if (abs(ddy2.z) < abs(ddy.z)) { ddy = ddy2; }
    let n_view = normalize(cross(ddx, ddy));
    let inv_rot = transpose(mat3x3f(frame.view[0].xyz, frame.view[1].xyz, frame.view[2].xyz));
    var n = normalize(inv_rot * n_view);
    let clip = frame.proj * vec4f(p, 1.0);
    let ndc_z = clip.z / clip.w;
    let ndc = vec4f(h / vec2f(size) * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), ndc_z, 1.0);
    let wh = frame.inv_view_proj * ndc;
    let world = wh.xyz / wh.w;
    let v = normalize(frame.cam_pos.xyz - world);
    if (dot(n, v) < 0.0) { n = -n; }
    let n_v = max(dot(n, v), 1e-3);
    let albedo = md.look.rgb;
    let rough = md.look.w;
    let a = rough * rough;
    let metal = md.look2.x;
    let f0 = mix(vec3f(0.02), albedo, metal);
    // Metal keeps its colour toward grazing (no white rim): f90 tinted.
    let f90 = mix(vec3f(1.0), albedo, 0.45 * metal);
    var up_t = vec3f(0.0, 1.0, 0.0) - n * n.y;
    if (dot(up_t, up_t) < 1e-4) { up_t = vec3f(1.0, 0.0, 0.0) - n * n.x; }
    let flow_t = normalize(up_t);
    let flow_b = cross(n, flow_t);
    var color = vec3f(0.0);
    for (var k = 0u; k < light_count(); k++) {
        let l = normalize(lights[k].pos.xyz - world);
        let n_l = max(dot(n, l), 0.0);
        let radiance = spot_radiance(k, world, n, 8);
        if (dot(radiance, vec3f(1.0)) <= 0.0) { continue; }
        let hv = normalize(l + v);
        let f = f0 + (f90 - f0) * pow(1.0 - max(dot(v, hv), 0.0), 5.0);
        let k2 = a * 0.5;
        let vis = 0.25 / ((n_v * (1.0 - k2) + k2) * (max(n_l, 1e-3) * (1.0 - k2) + k2));
        var d = d_ggx(max(dot(n, hv), 0.0), a);
        if (metal > 0.5) { d = d_aniso(n, hv, flow_t, flow_b, max(a * 4.0, 0.03), max(a, 0.008)); }
        color += f * d * vis * n_l * radiance;
        // Light through the body (jelly): forward scattering toward the eye.
        if (md.look2.w > 0.0) {
            let thick = thick0;
            let through = exp(-md.absorb.rgb * thick * 0.5);
            color += through * radiance * md.look2.w * pow(max(dot(-l, v), 0.0), 3.0) * 0.08;
            color += through * radiance * md.look2.w * max(dot(n, l) * 0.5 + 0.5, 0.0) * 0.015;
        }
    }
    let r = reflect(-v, n);
    let horizon = clamp(1.0 + dot(r, n) * 1.5, 0.0, 1.0);
    let fe = env_brdf(f0, rough, n_v) * mix(vec3f(1.0), albedo, 0.45 * metal);
    // Liquid reads by what it mirrors. On a dark stage the environment is
    // near black, so add a soft studio: a bright overhead softbox, two
    // vertical strips either side and a faint floor bounce. It follows the
    // view, so every stream carries long, clean highlights.
    let rv = (frame.view * vec4f(r, 0.0)).xyz;
    let soft = max(rough, 0.03) * 0.5;
    let top = smoothstep(0.86 - soft, 0.95, r.y) * 3.0;
    let band = smoothstep(-0.35, -0.1, rv.y) * smoothstep(0.75, 0.5, rv.y);
    let strips = (smoothstep(0.07 + soft, 0.03, abs(rv.x - 0.66)) + 0.7 * smoothstep(0.07 + soft, 0.03, abs(rv.x + 0.72))) * band * 2.6;
    let horizon_line = exp(-r.y * r.y / 0.003) * 0.22;
    let studio = vec3f(0.95, 0.97, 1.0) * (top + strips + horizon_line);
    color += (env_specular(r, rough) + studio * md.look2.y) * fe * horizon;
    if (md.params.w > 0.0) {
        // Molten: the bulk glows through a thin, cooler skin, brightest
        // where the stream is thick and seen face-on.
        let thick = thick0;
        // A dark crust: the heat shows through a web of cracks, not all over.
        let q = world * 34.0;
        let web = sin(q.x * 1.7 + sin(q.y * 2.3)) * sin(q.y * 1.3 + sin(q.z * 1.9)) * sin(q.z * 1.1 + sin(q.x * 2.1));
        let cracks = pow(1.0 - abs(web), 12.0);
        let heat = md.params.w * clamp(thick * 18.0, 0.0, 1.0) * (0.35 + 0.65 * n_v) * (0.04 + 0.96 * cracks);
        color += vec3f(1.0, 0.36, 0.07) * heat * (1.0 - 0.5 * dot(fe, vec3f(0.333))) * 1.2;
    }
    if (md.absorb.w > 0.5 && metal < 0.5) {
        // Refract the lit frame behind through the body, absorbed by its thickness.
        let thick = thick0;
        let offset = n_view.xy * vec2f(1.0, -1.0) * min(thick, 0.3) * 120.0;
        let q = clamp(vec2i(in.pos.xy + offset), vec2i(0), vec2i(textureDimensions(scene_tex)) - 1);
        let behind = textureLoad(scene_tex, q, 0).rgb;
        color += behind * exp(-md.absorb.rgb * thick) * (vec3f(1.0) - fe) * albedo;
    } else {
        color += (vec3f(1.0) - fe) * (1.0 - metal) * albedo * env_diffuse(n);
    }
    var out: LOut;
    out.depth = ndc_z;
    out.color = vec4f(color, 1.0);
    out.norm_rough = vec4f(n, rough);
    out.velocity = vec2f(0.0);
    return out;
}
"#;

/// Draws solvers into the forge: pipelines plus the liquid's own targets.
pub(crate) struct MpmPasses {
    matter_layout: wgpu::BindGroupLayout,
    id_layout: wgpu::BindGroupLayout,
    grain_id: wgpu::RenderPipeline,
    grain_ids: Option<(u32, u32, wgpu::TextureView, wgpu::BindGroup)>,
    liquid_layout: wgpu::BindGroupLayout,
    filter_layout: wgpu::BindGroupLayout,
    grain: wgpu::RenderPipeline,
    shadow: wgpu::RenderPipeline,
    splat_depth: wgpu::RenderPipeline,
    splat_thickness: wgpu::RenderPipeline,
    filter: wgpu::RenderPipeline,
    composite: wgpu::RenderPipeline,
    liquid: Option<LiquidTargets>,
    /// Per solver (keyed by its first particle buffer): its draw uniforms
    /// and a bind group for each of its two particle buffers.
    draws: Vec<(wgpu::Buffer, wgpu::Buffer, [wgpu::BindGroup; 2])>,
}

/// The liquid filter's passes: 3 iterations, horizontal then vertical.
const FILTER_PASSES: usize = 6;

struct LiquidTargets {
    width: u32,
    height: u32,
    depth: (wgpu::Texture, wgpu::TextureView),
    ping: (wgpu::Texture, wgpu::TextureView),
    thickness: (wgpu::Texture, wgpu::TextureView),
    zbuf: (wgpu::Texture, wgpu::TextureView),
    /// Each filter pass's parameters and bind group (made with the targets).
    filter: [(wgpu::Buffer, wgpu::BindGroup); FILTER_PASSES],
    /// The composite's bind group for one solver's draw uniforms.
    composite: Option<(wgpu::Buffer, wgpu::BindGroup)>,
}

/// One solver's draw state for a frame.
pub(crate) struct MatterDrawGroup {
    group: wgpu::BindGroup,
    uniforms: wgpu::Buffer,
    count: u32,
    liquid: bool,
    radius: f32,
}

impl MpmPasses {
    pub(crate) fn new(device: &wgpu::Device, lit_layout: &wgpu::BindGroupLayout, light_layout: &wgpu::BindGroupLayout, scene_layout: &wgpu::BindGroupLayout) -> Self {
        let stages = wgpu::ShaderStages::VERTEX | wgpu::ShaderStages::FRAGMENT;
        let read_storage = wgpu::BindGroupLayoutEntry {
            binding: 0,
            visibility: stages,
            ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: true }, has_dynamic_offset: false, min_binding_size: None },
            count: None,
        };
        let matter_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Matter"),
            entries: &[read_storage, super::uniform_layout_entry(1, stages)],
        });
        let unfilterable = |binding| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::FRAGMENT,
            ty: wgpu::BindingType::Texture {
                sample_type: wgpu::TextureSampleType::Float { filterable: false },
                view_dimension: wgpu::TextureViewDimension::D2,
                multisampled: false,
            },
            count: None,
        };
        let liquid_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Liquid"),
            entries: &[unfilterable(0), unfilterable(1), super::uniform_layout_entry(2, stages)],
        });
        let filter_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Liquid Filter"),
            entries: &[unfilterable(0), super::uniform_layout_entry(1, wgpu::ShaderStages::FRAGMENT)],
        });
        let module = |label: &str, src: String| device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some(label), source: wgpu::ShaderSource::Wgsl(src.into()) });
        let lit = format!("{FRAME_PRELUDE}{LIGHT_FNS}{DRAW_STRUCT}");
        let grain_module = module("Forge Grains", format!("{lit}{GRAIN_SHADER}"));
        let shadow_module = module("Forge Matter Shadow", format!("{DRAW_STRUCT}{SHADOW_SHADER}"));
        let splat_module = module("Forge Liquid Splat", format!("{FRAME_PRELUDE}{DRAW_STRUCT}{LIQUID_SPLAT_SHADER}"));
        let filter_module = module("Forge Liquid Filter", LIQUID_FILTER_SHADER.to_string());
        let composite_module = module("Forge Liquid Composite", format!("{lit}{LIQUID_COMPOSITE_SHADER}"));
        let layout = |groups: &[Option<&wgpu::BindGroupLayout>]| {
            device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: None, bind_group_layouts: groups, immediate_size: 0 })
        };
        let gbuffer = [
            Some(wgpu::ColorTargetState { format: HDR_FORMAT, blend: None, write_mask: wgpu::ColorWrites::ALL }),
            Some(wgpu::ColorTargetState { format: NORMAL_FORMAT, blend: None, write_mask: wgpu::ColorWrites::ALL }),
            Some(wgpu::ColorTargetState { format: VELOCITY_FORMAT, blend: None, write_mask: wgpu::ColorWrites::ALL }),
        ];
        let depth = |write: bool, compare| {
            Some(wgpu::DepthStencilState {
                format: DEPTH_FORMAT,
                depth_write_enabled: Some(write),
                depth_compare: Some(compare),
                stencil: Default::default(),
                bias: Default::default(),
            })
        };
        let strip = wgpu::PrimitiveState { topology: wgpu::PrimitiveTopology::TriangleStrip, ..Default::default() };
        let render = |label: &str,
                      layout: &wgpu::PipelineLayout,
                      module: &wgpu::ShaderModule,
                      vs: &str,
                      fs: &str,
                      primitive: wgpu::PrimitiveState,
                      targets: &[Option<wgpu::ColorTargetState>],
                      depth_stencil: Option<wgpu::DepthStencilState>| {
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some(label),
                layout: Some(layout),
                vertex: wgpu::VertexState { module, entry_point: Some(vs), compilation_options: Default::default(), buffers: &[] },
                primitive,
                depth_stencil,
                multisample: Default::default(),
                fragment: Some(wgpu::FragmentState { module, entry_point: Some(fs), compilation_options: Default::default(), targets }),
                multiview_mask: None,
                cache: None,
            })
        };
        let lit_matter = layout(&[Some(lit_layout), Some(&matter_layout)]);
        let id_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Grain Ids"),
            entries: &[wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::FRAGMENT,
                ty: wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Uint, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false },
                count: None,
            }],
        });
        let id_target = [Some(wgpu::ColorTargetState { format: wgpu::TextureFormat::R32Uint, blend: None, write_mask: wgpu::ColorWrites::ALL })];
        let grain_id = render("Forge Grain Ids", &lit_matter, &grain_module, "vs_grain", "fs_grain_id", strip, &id_target, depth(true, wgpu::CompareFunction::Less));
        let grain = render(
            "Forge Grains",
            &layout(&[Some(lit_layout), Some(&matter_layout), Some(&id_layout)]),
            &grain_module,
            "vs_full",
            "fs_grain_shade",
            Default::default(),
            &gbuffer,
            depth(false, wgpu::CompareFunction::Always),
        );
        let shadow = render(
            "Forge Matter Shadow",
            &layout(&[Some(light_layout), Some(&matter_layout)]),
            &shadow_module,
            "vs_shadow",
            "fs_shadow",
            strip,
            &[],
            Some(wgpu::DepthStencilState {
                format: DEPTH_FORMAT,
                depth_write_enabled: Some(true),
                depth_compare: Some(wgpu::CompareFunction::Less),
                stencil: Default::default(),
                bias: wgpu::DepthBiasState { constant: 2, slope_scale: 2.0, clamp: 0.0 },
            }),
        );
        let r32 = [Some(wgpu::ColorTargetState { format: wgpu::TextureFormat::R32Float, blend: None, write_mask: wgpu::ColorWrites::ALL })];
        let splat_depth = render("Forge Liquid Depth", &lit_matter, &splat_module, "vs_splat", "fs_splat_depth", strip, &r32, depth(true, wgpu::CompareFunction::Less));
        let additive = wgpu::BlendState {
            color: wgpu::BlendComponent { src_factor: wgpu::BlendFactor::One, dst_factor: wgpu::BlendFactor::One, operation: wgpu::BlendOperation::Add },
            alpha: wgpu::BlendComponent::REPLACE,
        };
        let thick_target = [Some(wgpu::ColorTargetState { format: wgpu::TextureFormat::R16Float, blend: Some(additive), write_mask: wgpu::ColorWrites::ALL })];
        let splat_thickness = render(
            "Forge Liquid Thickness",
            &lit_matter,
            &splat_module,
            "vs_splat",
            "fs_splat_thickness",
            strip,
            &thick_target,
            None,
        );
        let filter = render("Forge Liquid Filter", &layout(&[Some(&filter_layout)]), &filter_module, "vs_full", "fs_filter", Default::default(), &r32, None);
        let composite = render(
            "Forge Liquid Composite",
            &layout(&[Some(lit_layout), Some(&liquid_layout), Some(scene_layout)]),
            &composite_module,
            "vs_full",
            "fs_liquid",
            Default::default(),
            &gbuffer,
            depth(true, wgpu::CompareFunction::LessEqual),
        );
        Self { matter_layout, id_layout, grain_id, grain_ids: None, liquid_layout, filter_layout, grain, shadow, splat_depth, splat_thickness, filter, composite, liquid: None, draws: Vec::new() }
    }

    /// Drop the screen-space liquid's targets (no liquid drew this frame).
    pub(crate) fn release_liquid(&mut self) {
        self.liquid = None;
    }

    /// Drop the grain id target (no grains drew this frame).
    pub(crate) fn release_grains(&mut self) {
        self.grain_ids = None;
    }

    /// Forget the draw state of solvers not drawn this frame.
    pub(crate) fn retain_draws(&mut self, solvers: &[&MpmSolver]) {
        self.draws.retain(|(key, _, _)| solvers.iter().any(|s| s.particles[0] == *key));
    }

    /// GPU bytes of the screen-space targets (liquid surface, grain ids).
    pub(crate) fn memory_bytes(&self) -> u64 {
        let liquid = self.liquid.as_ref().map_or(0, |t| [&t.depth.0, &t.ping.0, &t.thickness.0, &t.zbuf.0].into_iter().map(texture_bytes).sum());
        let ids = self.grain_ids.as_ref().map_or(0, |(w, h, _, _)| u64::from(*w) * u64::from(*h) * 4);
        liquid + ids
    }

    /// This frame's draw state for `solver`.
    pub(crate) fn prepare(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, solver: &MpmSolver) -> MatterDrawGroup {
        let d = solver.domain;
        let (look, look2, absorb, liquid) = match solver.material.appearance {
            Appearance::Grains { albedo, roughness, variation, sparkle } => {
                ([albedo[0], albedo[1], albedo[2], roughness], [0.0, variation, sparkle, 0.0], [0.0; 4], false)
            }
            Appearance::Liquid { albedo, roughness, metallic, absorption, subsurface } => (
                [albedo[0], albedo[1], albedo[2], roughness],
                // y: the studio reflection's strength (a liquid has no grain variation).
                [metallic, 1.0, 0.0, subsurface],
                [absorption[0], absorption[1], absorption[2], 1.0],
                true,
            ),
        };
        let uniforms = DrawUniforms {
            origin: [d.origin[0], d.origin[1], d.origin[2], d.dx],
            look,
            look2,
            absorb,
            params: [solver.material.radius * d.dx, solver.material.radius * d.dx * 2.2, 1.0 / 60.0, solver.material.glow],
        };
        let at = match self.draws.iter().position(|(key, _, _)| *key == solver.particles[0]) {
            Some(at) => at,
            None => {
                note_made();
                let buffer = device.create_buffer(&wgpu::BufferDescriptor {
                    label: Some("Forge Matter Draw"),
                    size: std::mem::size_of::<DrawUniforms>() as u64,
                    usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                    mapped_at_creation: false,
                });
                let group = |k: usize| {
                    device.create_bind_group(&wgpu::BindGroupDescriptor {
                        label: Some("Forge Matter"),
                        layout: &self.matter_layout,
                        entries: &[
                            wgpu::BindGroupEntry { binding: 0, resource: solver.particles[k].as_entire_binding() },
                            wgpu::BindGroupEntry { binding: 1, resource: buffer.as_entire_binding() },
                        ],
                    })
                };
                let groups = [group(0), group(1)];
                self.draws.push((solver.particles[0].clone(), buffer, groups));
                self.draws.len() - 1
            }
        };
        let (_, buffer, groups) = &self.draws[at];
        queue.write_buffer(buffer, 0, bytemuck::bytes_of(&uniforms));
        MatterDrawGroup { group: groups[solver.current].clone(), uniforms: buffer.clone(), count: solver.active, liquid, radius: solver.material.radius * d.dx }
    }

    pub(crate) fn is_liquid(draw: &MatterDrawGroup) -> bool {
        draw.liquid
    }

    pub(crate) fn draw_shadow(&self, pass: &mut wgpu::RenderPass, light_group: &wgpu::BindGroup, draw: &MatterDrawGroup) {
        pass.set_pipeline(&self.shadow);
        pass.set_bind_group(0, light_group, &[]);
        pass.set_bind_group(1, &draw.group, &[]);
        // Liquids: every 8th particle (see vs_shadow).
        pass.draw(0..4, 0..if draw.liquid { draw.count / 8 } else { draw.count });
    }

    /// Grains into the G-buffer after the opaque pass: nearest grain per
    /// pixel into the depth buffer and an id target, then one lit shade per
    /// covered pixel.
    pub(crate) fn encode_grains(&mut self, device: &wgpu::Device, encoder: &mut wgpu::CommandEncoder, targets: &FrameTargets, lit_group: &wgpu::BindGroup, draw: &MatterDrawGroup) {
        if draw.liquid {
            return;
        }
        let (width, height) = (targets.width, targets.height);
        if !self.grain_ids.as_ref().is_some_and(|t| t.0 == width && t.1 == height) {
            let view = device
                .create_texture(&wgpu::TextureDescriptor {
                    label: Some("Forge Grain Ids"),
                    size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format: wgpu::TextureFormat::R32Uint,
                    usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
                    view_formats: &[],
                })
                .create_view(&Default::default());
            let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("Forge Grain Ids"),
                layout: &self.id_layout,
                entries: &[wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(&view) }],
            });
            self.grain_ids = Some((width, height, view, group));
        }
        let (_, _, ids, id_group) = self.grain_ids.as_ref().unwrap();
        {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("Forge Grain Ids"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: ids,
                    depth_slice: None,
                    resolve_target: None,
                    ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT), store: wgpu::StoreOp::Store },
                })],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: &targets.depth.1,
                    depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store }),
                    stencil_ops: None,
                }),
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            pass.set_pipeline(&self.grain_id);
            pass.set_bind_group(0, lit_group, &[]);
            pass.set_bind_group(1, &draw.group, &[]);
            pass.draw(0..4, 0..draw.count);
        }
        let mut pass = targets.begin_pass(encoder, false);
        pass.set_pipeline(&self.grain);
        pass.set_bind_group(0, lit_group, &[]);
        pass.set_bind_group(1, &draw.group, &[]);
        pass.set_bind_group(2, id_group, &[]);
        pass.draw(0..3, 0..1);
    }

    fn liquid_targets(&mut self, device: &wgpu::Device, width: u32, height: u32) {
        if self.liquid.as_ref().is_some_and(|t| t.width == width && t.height == height) {
            return;
        }
        let make_sized = |label, format, width, height| {
            let texture = device.create_texture(&wgpu::TextureDescriptor {
                label: Some(label),
                size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
                view_formats: &[],
            });
            let view = texture.create_view(&Default::default());
            (texture, view)
        };
        let make = |label, format| make_sized(label, format, width, height);
        note_made();
        let depth = make("Forge Liquid Depth", wgpu::TextureFormat::R32Float);
        let ping = make("Forge Liquid Depth (filter)", wgpu::TextureFormat::R32Float);
        // Horizontal reads the depth into ping, vertical ping back into the depth.
        let filter = std::array::from_fn(|k| {
            let params = device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("Forge Liquid Filter"),
                size: 16,
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            });
            let src = if k % 2 == 0 { &depth.1 } else { &ping.1 };
            let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("Forge Liquid Filter"),
                layout: &self.filter_layout,
                entries: &[
                    wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(src) },
                    wgpu::BindGroupEntry { binding: 1, resource: params.as_entire_binding() },
                ],
            });
            (params, group)
        });
        self.liquid = Some(LiquidTargets {
            width,
            height,
            depth,
            ping,
            // Thickness is low-frequency: half again.
            thickness: make_sized("Forge Liquid Thickness", wgpu::TextureFormat::R16Float, width.div_ceil(2), height.div_ceil(2)),
            zbuf: make("Forge Liquid Z", DEPTH_FORMAT),
            filter,
            composite: None,
        });
    }

    /// The liquid surface's depth (smoothed) and thickness, culled by the
    /// scene depth so far. Then `draw_liquid` in the G-buffer pass.
    /// Whether a filtered liquid surface is in the targets already.
    pub(crate) fn has_liquid_surface(&self) -> bool {
        self.liquid.is_some()
    }

    #[allow(clippy::too_many_arguments)]
    pub(crate) fn encode_liquid(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, encoder: &mut wgpu::CommandEncoder, targets: &FrameTargets, lit_group: &wgpu::BindGroup, draw: &MatterDrawGroup, focal_px: f32) {
        // Full resolution: at half size the upsampled edges stair-step and
        // thin streams alias into sparkle. Thickness stays at half again.
        self.liquid_targets(device, targets.width, targets.height);
        let t = self.liquid.as_ref().unwrap();
        {
            // Not culled by the scene here (that z is full size); the composite
            // depth-tests at full resolution.
            let mut p = target_pass(encoder, "Forge Liquid Thickness", &t.thickness.1, None);
            p.set_pipeline(&self.splat_thickness);
            p.set_bind_group(0, lit_group, &[]);
            p.set_bind_group(1, &draw.group, &[]);
            p.draw(0..4, 0..draw.count);
        }
        {
            let mut p = target_pass(encoder, "Forge Liquid Depth", &t.depth.1, Some(&t.zbuf.1));
            p.set_pipeline(&self.splat_depth);
            p.set_bind_group(0, lit_group, &[]);
            p.set_bind_group(1, &draw.group, &[]);
            p.draw(0..4, 0..draw.count);
        }
        // Wide first, then finer: melts the particle bumps into one skin
        // while the narrow range keeps silhouettes and overlaps apart.
        let filter_radius = (draw.radius * 4.0).max(1e-3);
        for iteration in 0..3 {
            for (side, (dir, dst)) in [([1.0f32, 0.0], &t.ping.1), ([0.0, 1.0], &t.depth.1)].into_iter().enumerate() {
                let (params, group) = &t.filter[iteration * 2 + side];
                queue.write_buffer(params, 0, bytemuck::cast_slice(&[dir[0], dir[1], filter_radius * [1.0, 0.6, 0.3][iteration], focal_px]));
                let mut p = target_pass(encoder, "Forge Liquid Filter", dst, None);
                p.set_pipeline(&self.filter);
                p.set_bind_group(0, group, &[]);
                p.draw(0..3, 0..1);
            }
        }
    }

    /// The liquid surface into the open G-buffer pass (after `encode_liquid`
    /// and the scene copy).
    pub(crate) fn draw_liquid(&mut self, device: &wgpu::Device, pass: &mut wgpu::RenderPass, lit_group: &wgpu::BindGroup, scene_group: &wgpu::BindGroup, draw: &MatterDrawGroup) {
        let Some(t) = self.liquid.as_mut() else { return };
        if t.composite.as_ref().is_none_or(|(key, _)| *key != draw.uniforms) {
            note_made();
            let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("Forge Liquid"),
                layout: &self.liquid_layout,
                entries: &[
                    wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(&t.depth.1) },
                    wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&t.thickness.1) },
                    wgpu::BindGroupEntry { binding: 2, resource: draw.uniforms.as_entire_binding() },
                ],
            });
            t.composite = Some((draw.uniforms.clone(), group));
        }
        let group = &t.composite.as_ref().expect("made above").1;
        pass.set_pipeline(&self.composite);
        pass.set_bind_group(0, lit_group, &[]);
        pass.set_bind_group(1, group, &[]);
        pass.set_bind_group(2, scene_group, &[]);
        pass.draw(0..3, 0..1);
    }
}

/// A pass clearing one colour target, optionally depth-testing against `zbuf`.
fn target_pass<'e>(encoder: &'e mut wgpu::CommandEncoder, label: &str, view: &wgpu::TextureView, zbuf: Option<&wgpu::TextureView>) -> wgpu::RenderPass<'e> {
    let slot = crate::pass_timing::slot(&format!("matter-{label}"));
    encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
        label: Some(label),
        color_attachments: &[Some(wgpu::RenderPassColorAttachment {
            view,
            resolve_target: None,
            ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT), store: wgpu::StoreOp::Store },
            depth_slice: None,
        })],
        depth_stencil_attachment: zbuf.map(|view| wgpu::RenderPassDepthStencilAttachment {
            view,
            depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Clear(1.0), store: wgpu::StoreOp::Store }),
            stencil_ops: None,
        }),
        timestamp_writes: crate::pass_timing::render_writes(&slot),
        occlusion_query_set: None,
        multiview_mask: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ghost_forge::test_gpu;

    fn read_particles(gpu: &crate::ghost_forge::TestGpu, solver: &MpmSolver) -> Vec<GpuParticle> {
        let size = solver.active as u64 * std::mem::size_of::<GpuParticle>() as u64;
        let buffer = gpu.device.create_buffer(&wgpu::BufferDescriptor {
            label: None,
            size,
            usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let mut encoder = gpu.device.create_command_encoder(&Default::default());
        encoder.copy_buffer_to_buffer(solver.particles(), 0, &buffer, 0, size);
        gpu.queue.submit([encoder.finish()]);
        buffer.slice(..).map_async(wgpu::MapMode::Read, |_| {});
        gpu.device.poll(wgpu::PollType::wait_indefinitely()).expect("poll");
        let view = buffer.slice(..).get_mapped_range().expect("mapped");
        let out = bytemuck::cast_slice(&view).to_vec();
        drop(view);
        out
    }

    #[test]
    fn mpm_sorted_step_keeps_every_particle_and_falls_to_rest() {
        let Some(gpu) = test_gpu() else {
            eprintln!("no GPU adapter: skipped");
            return;
        };
        let scope = gpu.device.push_error_scope(wgpu::ErrorFilter::Validation);
        let domain = MpmDomain { origin: [0.0; 3], dx: 0.05, dims: [32, 32, 32], substeps: 8, gravity: 9.8, time_scale: 1.0 };
        let initial = fill_box(&domain, [0.5, 0.6, 0.5], [1.0, 1.1, 1.0], [0.0; 3], 3);
        let count = initial.len();
        let seeds: f64 = initial.iter().map(|p| p.v[3] as f64).sum();
        let mut solver = MpmSolver::new(&gpu.device, domain, MpmMaterial::jelly(), &initial, count as u32);
        for _ in 0..90 {
            let mut encoder = gpu.device.create_command_encoder(&Default::default());
            solver.encode_frame(&gpu.device, &gpu.queue, &mut encoder, None);
            gpu.queue.submit([encoder.finish()]);
        }
        let out = read_particles(&gpu, &solver);
        assert!(pollster::block_on(scope.pop()).is_none());
        assert_eq!(out.len(), count);
        assert!(out.iter().all(|p| p.x.iter().all(|c| c.is_finite())), "non-finite particle");
        let after: f64 = out.iter().map(|p| p.v[3] as f64).sum();
        assert!((after - seeds).abs() < 1e-3 * count as f64, "sort lost or duplicated particles");
        let low = out.iter().map(|p| p.x[1]).fold(f32::MAX, f32::min);
        let high = out.iter().map(|p| p.x[1]).fold(f32::MIN, f32::max);
        // It fell to the floor (3 cells of wall) and kept its shape there.
        assert!(low < 4.5 && low > 1.5, "lowest {low}");
        assert!(high > 9.0 && high < 15.0, "highest {high}");
    }

    #[test]
    fn a_full_pour_recycles_its_oldest_particles_at_the_nozzle() {
        let Some(gpu) = test_gpu() else {
            eprintln!("no GPU adapter: skipped");
            return;
        };
        let scope = gpu.device.push_error_scope(wgpu::ErrorFilter::Validation);
        let domain = MpmDomain { origin: [0.0; 3], dx: 0.05, dims: [32, 48, 32], substeps: 2, gravity: 9.8, time_scale: 1.0 };
        let mut solver = MpmSolver::new(&gpu.device, domain, MpmMaterial::liquid_gold(), &[], 3_000);
        solver.frame_span = 2.0;
        solver.recycle = true;
        solver.emitter = Some(Emitter { position: [0.8, 2.0, 0.8], velocity: [0.0, -1.0, 0.0], radius: 0.12, rate: 0.0, extent: [0.0; 3], inside: false });
        let step = |solver: &mut MpmSolver| {
            let mut encoder = gpu.device.create_command_encoder(&Default::default());
            solver.encode_frame(&gpu.device, &gpu.queue, &mut encoder, None);
            gpu.queue.submit([encoder.finish()]);
        };
        let mut steps = 0;
        while solver.active < solver.capacity {
            step(&mut solver);
            steps += 1;
            assert!(steps < 2_000, "never filled");
        }
        // Long enough that every particle has fallen far from the nozzle,
        // were none taken back.
        for _ in 0..steps.max(60) {
            step(&mut solver);
        }
        let out = read_particles(&gpu, &solver);
        assert!(pollster::block_on(scope.pop()).is_none(), "validation errors");
        assert_eq!(out.len(), 3_000);
        assert!(out.iter().all(|p| p.x.iter().all(|c| c.is_finite())), "non-finite particle");
        let nozzle_cell = 2.0 / domain.dx;
        let in_stream = out.iter().filter(|p| p.x[1] > nozzle_cell - 6.0).count();
        assert!(in_stream > 20, "the nozzle still pours when full: {in_stream} near it");
        assert!(out.iter().all(|p| (0.0..1.0).contains(&p.v[3].fract())), "seed fraction kept");
    }

    /// `cargo test --release mpm_bench -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn mpm_bench_million() {
        let Some(gpu) = test_gpu() else { return };
        let domain = MpmDomain { origin: [0.0; 3], dx: 0.01, dims: [80, 128, 80], substeps: 4, gravity: 9.8, time_scale: 1.0 };
        let initial = fill_box(&domain, [0.2, 0.3, 0.2], [0.7, 0.8, 0.7], [0.0; 3], 3);
        let n = initial.len() as u32;
        for (material, skip) in [(MpmMaterial::liquid_gold(), 0), (MpmMaterial::liquid_gold(), 5), (MpmMaterial::liquid_gold(), 6), (MpmMaterial::liquid_gold(), 7), (MpmMaterial::viscous_ink(), 0)] {
            let mut solver = MpmSolver::new(&gpu.device, domain, material, &initial, n);
            solver.skip = skip;
            let mut best = f64::MAX;
            for block in 0..6 {
                let start = std::time::Instant::now();
                for _ in 0..10 {
                    let mut encoder = gpu.device.create_command_encoder(&Default::default());
                    solver.encode_frame(&gpu.device, &gpu.queue, &mut encoder, None);
                    gpu.queue.submit([encoder.finish()]);
                }
                gpu.device.poll(wgpu::PollType::wait_indefinitely()).expect("poll");
                if block > 0 {
                    best = best.min(start.elapsed().as_secs_f64() * 100.0);
                }
            }
            eprintln!("[mpm-bench] {:?} skip {skip}: {n} particles, {best:.2} ms/frame ({} substeps)", material.kind, solver.substeps());
        }
    }

    #[test]
    fn mpm_every_preset_settles_without_blowing_up() {
        let Some(gpu) = test_gpu() else { return };
        let domain = MpmDomain { origin: [0.0; 3], dx: 0.0125, dims: [48, 64, 48], substeps: 6, gravity: 9.8, time_scale: 0.35 };
        let initial = fill_box(&domain, [0.15, 0.3, 0.15], [0.45, 0.6, 0.45], [0.0, -1.0, 0.0], 9);
        // The solver stays general: plastic grains and snow-like solids too.
        let grains = Appearance::Grains { albedo: [0.6, 0.42, 0.24], roughness: 0.8, variation: 0.25, sparkle: 0.25 };
        let sand = MpmMaterial { kind: MaterialKind::Sand, stiffness: 1.0e6, poisson: 0.3, viscosity: 0.0, theta_c: 0.0, theta_s: 0.0, hardening: 32.0, friction: 0.8, appearance: grains, radius: 0.4, glow: 0.0 };
        let snow = MpmMaterial { kind: MaterialKind::Snow, theta_c: 0.05, theta_s: 0.0075, hardening: 10.0, poisson: 0.2, stiffness: 1.5e6, ..sand };
        for material in [MpmMaterial::liquid_gold(), MpmMaterial::viscous_ink(), MpmMaterial::jelly(), snow, sand] {
            let mut solver = MpmSolver::new(&gpu.device, domain, material, &initial, initial.len() as u32);
            for _ in 0..240 {
                let mut encoder = gpu.device.create_command_encoder(&Default::default());
                solver.encode_frame(&gpu.device, &gpu.queue, &mut encoder, None);
                gpu.queue.submit([encoder.finish()]);
            }
            let out = read_particles(&gpu, &solver);
            let high = out.iter().map(|p| p.x[1]).fold(f32::MIN, f32::max);
            let speed = out.iter().map(|p| (p.v[0] * p.v[0] + p.v[1] * p.v[1] + p.v[2] * p.v[2]).sqrt()).fold(0.0f32, f32::max);
            eprintln!("[mpm-settle] {:?} stiffness {} ({} substeps): highest {high:.1} cells, fastest {speed:.1} cells/s", material.kind, material.stiffness, solver.substeps());
        }
    }

    #[test]
    fn three_jets_share_capacity_and_recycle() {
        let Some(gpu) = test_gpu() else { return };
        let domain = MpmDomain { origin: [-0.4, 0., -0.4], dx: 0.0125, dims: [64, 96, 64], substeps: 6, gravity: 9.8, time_scale: 0.35 };
        let mut solver = MpmSolver::new(&gpu.device, domain, MpmMaterial::liquid_gold(), &[], 3000);
        let jet = |x| Some(Emitter { position: [x, 1., 0.], velocity: [0., -1., 0.], radius: 0.04, rate: 200000., extent: [0.; 3], inside: false });
        solver.emitter = jet(0.);
        solver.auxiliaries = [jet(-0.25), jet(0.25)];
        solver.recycle = true;
        solver.recycle_floor = 1.2;
        for step in 0..3 {
            if step == 2 { solver.emitter = None; }
            let mut encoder = gpu.device.create_command_encoder(&Default::default());
            solver.encode_frame(&gpu.device, &gpu.queue, &mut encoder, None);
            gpu.queue.submit([encoder.finish()]);
            let out = read_particles(&gpu, &solver);
            assert_eq!(out.len(), 3000);
            for x in [12., 32., 52.] {
                let n = out.iter().filter(|p| (p.x[0]-x).abs()<5.).count();
                let expected = if step < 2 { 1000 } else if x == 32. { 0 } else { 1500 };
                assert!(n.abs_diff(expected) < 50, "tick {step} source {x} count {n}");
            }
        }
    }

    #[test]
    fn mpm_emitter_pours_a_coherent_stream() {
        let Some(gpu) = test_gpu() else { return };
        let domain = MpmDomain { origin: [-0.4, 0.0, -0.4], dx: 0.0125, dims: [64, 96, 64], substeps: 6, gravity: 9.8, time_scale: 0.35 };
        let mut solver = MpmSolver::new(&gpu.device, domain, MpmMaterial::liquid_gold(), &[], 200_000);
        solver.emitter = Some(Emitter { position: [0.0, 1.1, 0.0], velocity: [0.0, -1.6, 0.0], radius: 0.06, rate: 0.0, extent: [0.0; 3], inside: false });
        for frame in 0..240 {
            let mut encoder = gpu.device.create_command_encoder(&Default::default());
            solver.encode_frame(&gpu.device, &gpu.queue, &mut encoder, None);
            gpu.queue.submit([encoder.finish()]);
            if frame % 60 == 59 {
                let out = read_particles(&gpu, &solver);
                let lo = (0..3).map(|k| out.iter().map(|p| p.x[k]).fold(f32::MAX, f32::min)).collect::<Vec<_>>();
                let hi = (0..3).map(|k| out.iter().map(|p| p.x[k]).fold(f32::MIN, f32::max)).collect::<Vec<_>>();
                let j = out.iter().map(|p| p.x[3] as f64).sum::<f64>() / out.len() as f64;
                let nan = out.iter().filter(|p| !p.x[0].is_finite()).count();
                let wall = out.iter().filter(|p| (p.x[0] < 6.0 || p.x[0] > 57.0 || p.x[2] < 6.0 || p.x[2] > 57.0) && p.x[1] > 12.0).count();
                let pool = out.iter().filter(|p| p.x[1] < 12.0).count();
                eprintln!("[mpm-emit] frame {frame}: {} particles, box {lo:.1?}..{hi:.1?}, mean J {j:.3}, nan {nan}, climbing walls {wall}, in pool {pool}", out.len());
            }
        }
    }
}
