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
    /// Young's modulus (bulk modulus for fluids) and Poisson's ratio.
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
}

impl MpmMaterial {
    pub(crate) fn snow() -> Self {
        Self {
            kind: MaterialKind::Snow,
            stiffness: 9.0e4,
            poisson: 0.2,
            viscosity: 0.0,
            theta_c: 0.025,
            theta_s: 0.0075,
            hardening: 10.0,
            friction: 0.6,
            appearance: Appearance::Grains { albedo: [0.92, 0.95, 1.0], roughness: 0.55, variation: 0.06, sparkle: 1.0 },
            radius: 0.42,
        }
    }

    pub(crate) fn shattering_stone() -> Self {
        Self {
            kind: MaterialKind::Snow,
            stiffness: 1.1e5,
            poisson: 0.25,
            viscosity: 0.0,
            theta_c: 0.012,
            theta_s: 0.0018,
            hardening: 4.0,
            friction: 0.9,
            appearance: Appearance::Grains { albedo: [0.09, 0.085, 0.08], roughness: 0.7, variation: 0.35, sparkle: 0.15 },
            radius: 0.46,
        }
    }

    pub(crate) fn sand() -> Self {
        Self {
            kind: MaterialKind::Sand,
            stiffness: 7.0e4,
            poisson: 0.3,
            viscosity: 0.0,
            theta_c: 0.0,
            theta_s: 0.0,
            hardening: 32.0,
            friction: 0.8,
            appearance: Appearance::Grains { albedo: [0.72, 0.52, 0.3], roughness: 0.8, variation: 0.25, sparkle: 0.25 },
            radius: 0.4,
        }
    }

    pub(crate) fn jelly() -> Self {
        Self {
            kind: MaterialKind::Jelly,
            stiffness: 3.0e4,
            poisson: 0.35,
            viscosity: 0.0,
            theta_c: 0.0,
            theta_s: 0.0,
            hardening: 0.0,
            friction: 0.4,
            appearance: Appearance::Liquid { albedo: [1.0, 1.0, 1.0], roughness: 0.06, metallic: 0.0, absorption: [0.6, 9.0, 4.0], subsurface: 0.9 },
            radius: 0.75,
        }
    }

    pub(crate) fn liquid_gold() -> Self {
        Self {
            kind: MaterialKind::Fluid,
            stiffness: 3.0e4,
            poisson: 0.0,
            viscosity: 0.6,
            theta_c: 0.0,
            theta_s: 0.0,
            hardening: 0.0,
            friction: 0.15,
            appearance: Appearance::Liquid { albedo: [1.0, 0.74, 0.32], roughness: 0.07, metallic: 1.0, absorption: [0.0; 3], subsurface: 0.0 },
            radius: 0.8,
        }
    }

    pub(crate) fn viscous_ink() -> Self {
        Self {
            kind: MaterialKind::Fluid,
            stiffness: 3.0e4,
            poisson: 0.0,
            viscosity: 14.0,
            theta_c: 0.0,
            theta_s: 0.0,
            hardening: 0.0,
            friction: 0.5,
            appearance: Appearance::Liquid { albedo: [1.0, 1.0, 1.0], roughness: 0.04, metallic: 0.0, absorption: [38.0, 30.0, 9.0], subsurface: 0.0 },
            radius: 0.8,
        }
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
    /// Particles per second.
    pub(crate) rate: f32,
}

/// The room the matter lives in and how it steps.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct MpmDomain {
    pub(crate) origin: Vec3,
    pub(crate) dx: f32,
    pub(crate) dims: [u32; 3],
    pub(crate) substeps: u32,
    pub(crate) gravity: f32,
}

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
    fields: [[f32; 4]; 8],
    time: [f32; 4],
    emitter: [f32; 4],
    emitter_v: [f32; 4],
    emit: [u32; 4],
}

const SIM_STRUCT: &str = r#"
struct Particle { x: vec4f, v: vec4f, c0: vec4f, c1: vec4f, c2: vec4f, f0: vec4f, f1: vec4f, f2: vec4f };

struct Sim {
    dims: vec4u,        // grid xyz, active particles
    origin: vec4f,      // world xyz, dx (m)
    step: vec4f,        // dt, gravity (cells/s²), particle volume, particle mass
    mat: vec4f,         // mu (bulk for fluid), lambda, viscosity, kind
    plastic: vec4f,     // theta_c, theta_s, hardening, friction angle alpha
    bounds: vec4f,      // friction, collider present, max cells per step, _
    fields: array<vec4f, 8>,
    time: vec4f,        // time, frame, field count, _
    emitter: vec4f,     // cells xyz, radius cells
    emitter_v: vec4f,   // cells/s
    emit: vec4u,        // first, end, seed, _
};
"#;

const SIM_SHADER: &str = r#"
@group(0) @binding(0) var<uniform> sim: Sim;
@group(0) @binding(1) var<storage, read_write> particles: array<Particle>;
@group(0) @binding(2) var<storage, read_write> grid: array<atomic<i32>>;
@group(0) @binding(3) var<storage, read_write> grid_v: array<vec4f>;

@group(1) @binding(0) var<uniform> vol: Volume;
@group(1) @binding(1) var sdf_tex: texture_3d<f32>;
@group(1) @binding(2) var sdf_sampler: sampler;

const MASS_SCALE: f32 = MASS_SCALE_V;
const MOMENTUM_SCALE: f32 = MOMENTUM_SCALE_V;

fn particle_index(gid: vec3u, groups: vec3u) -> u32 {
    return gid.x + gid.y * groups.x * 256u;
}

fn node_index(c: vec3i) -> u32 {
    let d = vec3i(sim.dims.xyz);
    return u32((c.z * d.y + c.y) * d.x + c.x);
}

fn weights(fx: vec3f) -> array<vec3f, 3> {
    return array<vec3f, 3>(0.5 * (1.5 - fx) * (1.5 - fx), 0.75 - (fx - 1.0) * (fx - 1.0), 0.5 * (fx - 0.5) * (fx - 0.5));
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

@compute @workgroup_size(256)
fn p2g(@builtin(global_invocation_id) gid: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let i = particle_index(gid, groups);
    if (i >= sim.dims.w) { return; }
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
    for (var k = 0; k < 27; k++) {
        let o = vec3i(k % 3, (k / 3) % 3, k / 9);
        let weight = w[o.x].x * w[o.y].y * w[o.z].z;
        let dpos = vec3f(o) - fx;
        let momentum = weight * (mv + affine * dpos);
        let node = node_index(base + o) * 4u;
        atomicAdd(&grid[node], i32(round(weight * mass * MASS_SCALE)));
        atomicAdd(&grid[node + 1u], i32(round(momentum.x * MOMENTUM_SCALE)));
        atomicAdd(&grid[node + 2u], i32(round(momentum.y * MOMENTUM_SCALE)));
        atomicAdd(&grid[node + 3u], i32(round(momentum.z * MOMENTUM_SCALE)));
    }
}

fn sdf_at(world: vec3f) -> f32 {
    let uvw = (world - vol.bmin.xyz) / (vol.bmax.xyz - vol.bmin.xyz);
    if (any(uvw < vec3f(0.0)) || any(uvw > vec3f(1.0))) { return 1e3; }
    return textureSampleLevel(sdf_tex, sdf_sampler, uvw, 0.0).r;
}

fn hash3(p: vec3f) -> vec3f {
    let q = vec3f(dot(p, vec3f(127.1, 311.7, 74.7)), dot(p, vec3f(269.5, 183.3, 246.1)), dot(p, vec3f(113.5, 271.9, 124.6)));
    return fract(sin(q) * 43758.5453) * 2.0 - 1.0;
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
    let raw_m = atomicExchange(&grid[idx * 4u], 0);
    let mx = atomicExchange(&grid[idx * 4u + 1u], 0);
    let my = atomicExchange(&grid[idx * 4u + 2u], 0);
    let mz = atomicExchange(&grid[idx * 4u + 3u], 0);
    if (raw_m <= 0) { grid_v[idx] = vec4f(0.0); return; }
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
        if (d < dx * 1.0) {
            let h = vol.bmin.w;
            let g = vec3f(sdf_at(world + vec3f(h, 0.0, 0.0)) - sdf_at(world - vec3f(h, 0.0, 0.0)),
                          sdf_at(world + vec3f(0.0, h, 0.0)) - sdf_at(world - vec3f(0.0, h, 0.0)),
                          sdf_at(world + vec3f(0.0, 0.0, h)) - sdf_at(world - vec3f(0.0, 0.0, h)));
            if (dot(g, g) > 1e-12) {
                let nrm = normalize(g);
                let vn = dot(v, nrm);
                // Inside: push out; at the surface: no approach.
                let push = select(0.0, (dx - d) / dx * 0.5 / dt, d < 0.0);
                if (vn < push) {
                    let vt = v - nrm * vn;
                    let lt = length(vt);
                    let approach = push - vn;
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

@compute @workgroup_size(256)
fn g2p(@builtin(global_invocation_id) gid: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let i = particle_index(gid, groups);
    if (i >= sim.dims.w) { return; }
    var p = particles[i];
    let xp = p.x.xyz;
    let base = vec3i(floor(xp - 0.5));
    let fx = xp - vec3f(base);
    let w = weights(fx);
    var nv = vec3f(0.0);
    var nc = mat3x3f(vec3f(0.0), vec3f(0.0), vec3f(0.0));
    for (var k = 0; k < 27; k++) {
        let o = vec3i(k % 3, (k / 3) % 3, k / 9);
        let weight = w[o.x].x * w[o.y].y * w[o.z].z;
        let gv = grid_v[node_index(base + o)].xyz;
        nv += weight * gv;
        nc += outer(gv * (4.0 * weight), vec3f(o) - fx);
    }
    let dt = sim.step.x;
    let lo = vec3f(2.0);
    let hi = vec3f(sim.dims.xyz) - 3.0;
    p.x = vec4f(clamp(xp + dt * nv, lo, hi), p.x.w);
    p.v = vec4f(nv, p.v.w);
    let kind = u32(sim.mat.w + 0.5);
    var tau = mat3x3f(vec3f(0.0), vec3f(0.0), vec3f(0.0));
    if (is_fluid()) {
        p.x.w = clamp(p.x.w * (1.0 + dt * (nc[0][0] + nc[1][1] + nc[2][2])), 0.5, 1.6);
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
            let h = clamp(exp(sim.plastic.z * (1.0 - jp)), 0.1, 6.0);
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

// Turn on the particles a nozzle emits this frame.
@compute @workgroup_size(256)
fn emit(@builtin(global_invocation_id) gid: vec3u) {
    let i = sim.emit.x + gid.x;
    if (i >= sim.emit.y) { return; }
    let h = hash3(vec3f(f32(i) * 0.0137, f32(sim.emit.z) * 0.31, 7.3));
    let r = sqrt(fract(h.x * 0.5 + 0.5)) * sim.emitter.w;
    let a = (h.y * 0.5 + 0.5) * 6.2831853;
    let dir = normalize(sim.emitter_v.xyz + vec3f(1e-6));
    let side = normalize(cross(dir, select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(dir.y) > 0.9)));
    let up = cross(side, dir);
    let span = f32(sim.emit.y - sim.emit.x);
    let along = (f32(gid.x) / max(span, 1.0)) * length(sim.emitter_v.xyz) * sim.step.x * f32(sim.time.w);
    var p: Particle;
    p.x = vec4f(sim.emitter.xyz + (side * cos(a) + up * sin(a)) * r + dir * along, 1.0);
    p.v = vec4f(sim.emitter_v.xyz, fract(h.z * 43.1));
    p.c0 = vec4f(0.0); p.c1 = vec4f(0.0); p.c2 = vec4f(0.0);
    p.f0 = vec4f(1.0, 0.0, 0.0, 0.0); p.f1 = vec4f(0.0, 1.0, 0.0, 0.0); p.f2 = vec4f(0.0, 0.0, 1.0, 0.0);
    particles[i] = p;
}
"#;

/// The solver: particles, grid, the step pipelines.
pub(crate) struct MpmSolver {
    pub(crate) domain: MpmDomain,
    pub(crate) material: MpmMaterial,
    pub(crate) capacity: u32,
    /// How many are live (the rest wait for the emitter).
    pub(crate) active: u32,
    pub(crate) particles: wgpu::Buffer,
    grid: wgpu::Buffer,
    grid_v: wgpu::Buffer,
    uniforms: wgpu::Buffer,
    sim_group: wgpu::BindGroup,
    collider_layout: wgpu::BindGroupLayout,
    no_collider: (wgpu::Buffer, wgpu::TextureView, wgpu::Sampler),
    p2g: wgpu::ComputePipeline,
    grid_update: wgpu::ComputePipeline,
    g2p: wgpu::ComputePipeline,
    emit: wgpu::ComputePipeline,
    pub(crate) fields: Vec<ForceField>,
    pub(crate) emitter: Option<Emitter>,
    emitted: f32,
    frame: u32,
    pub(crate) time: f32,
}

/// Particles filling a world box (jittered, `PPC` per cell), moving at
/// `velocity` (m/s), for `MpmSolver::new`.
pub(crate) fn fill_box(domain: &MpmDomain, min: Vec3, max: Vec3, velocity: Vec3, seed: u64) -> Vec<GpuParticle> {
    fill(domain, min, max, velocity, seed, |_| true)
}

/// Particles filling a world sphere.
pub(crate) fn fill_sphere(domain: &MpmDomain, center: Vec3, radius: f32, velocity: Vec3, seed: u64) -> Vec<GpuParticle> {
    let min = center.map(|c| c - radius);
    let max = center.map(|c| c + radius);
    fill(domain, min, max, velocity, seed, |p| {
        (0..3).map(|k| (p[k] - center[k]).powi(2)).sum::<f32>() <= radius * radius
    })
}

fn fill(domain: &MpmDomain, min: Vec3, max: Vec3, velocity: Vec3, seed: u64, inside: impl Fn(Vec3) -> bool) -> Vec<GpuParticle> {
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
        let particles = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge MPM Particles"),
            size: capacity as u64 * std::mem::size_of::<GpuParticle>() as u64,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::COPY_SRC,
            mapped_at_creation: true,
        });
        {
            let mut view = particles.slice(..).get_mapped_range_mut().expect("mapped at creation");
            let bytes: &[u8] = bytemuck::cast_slice(initial);
            view.slice(0..bytes.len()).copy_from_slice(bytes);
        }
        particles.unmap();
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
            entries: &[super::uniform_layout_entry(0, compute), storage(1), storage(2), storage(3)],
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
        let src = format!("{SIM_STRUCT}{VOLUME_STRUCT}{SIM_SHADER}")
            .replace("MASS_SCALE_V", &format!("{MASS_SCALE:.1}"))
            .replace("MOMENTUM_SCALE_V", &format!("{MOMENTUM_SCALE:.1}"));
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("Forge MPM"), source: wgpu::ShaderSource::Wgsl(src.into()) });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: None,
            bind_group_layouts: &[Some(&sim_layout), Some(&collider_layout)],
            immediate_size: 0,
        });
        let pipeline = |entry: &str| {
            device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: Some(entry),
                layout: Some(&pipeline_layout),
                module: &module,
                entry_point: Some(entry),
                compilation_options: Default::default(),
                cache: None,
            })
        };
        let sim_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Forge MPM Sim"),
            layout: &sim_layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: uniforms.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: particles.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 2, resource: grid.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 3, resource: grid_v.as_entire_binding() },
            ],
        });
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
            grid,
            grid_v,
            uniforms,
            sim_group,
            collider_layout,
            no_collider,
            p2g: pipeline("p2g"),
            grid_update: pipeline("grid_update"),
            g2p: pipeline("g2p"),
            emit: pipeline("emit"),
            fields: Vec::new(),
            emitter: None,
            emitted: 0.0,
            frame: 0,
            time: 0.0,
        }
    }

    fn uniforms(&self, emit: (u32, u32)) -> SimUniforms {
        let d = self.domain;
        let m = self.material;
        let substeps = d.substeps.max(1);
        let dt = 1.0 / 60.0 / substeps as f32;
        let (mu, la) = m.lame();
        let (mat0, mat1) = if m.kind == MaterialKind::Fluid { (m.stiffness, 0.0) } else { (mu, la) };
        let alpha = {
            let phi = m.hardening.to_radians();
            (2.0f32 / 3.0).sqrt() * 2.0 * phi.sin() / (3.0 - phi.sin())
        };
        let mut fields = [[0.0f32; 4]; 8];
        for (i, field) in self.fields.iter().take(4).enumerate() {
            let (a, b) = match *field {
                ForceField::Attract { position, strength, radius } => ([position[0], position[1], position[2], 0.0], [strength, radius, 0.0, 0.0]),
                ForceField::Vortex { position, strength, radius } => ([position[0], position[1], position[2], 1.0], [strength, radius, 0.0, 0.0]),
                ForceField::Turbulence { strength, frequency } => ([0.0, 0.0, 0.0, 2.0], [strength, frequency, 0.0, 0.0]),
                ForceField::Wind { acceleration } => ([0.0, 0.0, 0.0, 3.0], [acceleration[0], acceleration[1], acceleration[2], 0.0]),
            };
            fields[i * 2] = a;
            fields[i * 2 + 1] = b;
        }
        let e = self.emitter.unwrap_or(Emitter { position: [0.0; 3], velocity: [0.0, -1.0, 0.0], radius: 0.0, rate: 0.0 });
        let to_cell = |w: f32, k: usize| (w - d.origin[k]) / d.dx;
        let p_vol = 1.0 / PPC;
        SimUniforms {
            dims: [d.dims[0], d.dims[1], d.dims[2], self.active],
            origin: [d.origin[0], d.origin[1], d.origin[2], d.dx],
            step: [dt, d.gravity / d.dx, p_vol, 1.0],
            mat: [mat0, mat1, m.viscosity, m.kind as u32 as f32],
            plastic: [m.theta_c, m.theta_s, if m.kind == MaterialKind::Sand { 0.0 } else { m.hardening }, alpha],
            bounds: [m.friction, 0.0, 0.9, 0.0],
            fields,
            time: [self.time, self.frame as f32, self.fields.len().min(4) as f32, substeps as f32],
            emitter: [to_cell(e.position[0], 0), to_cell(e.position[1], 1), to_cell(e.position[2], 2), e.radius / d.dx],
            emitter_v: [e.velocity[0] / d.dx, e.velocity[1] / d.dx, e.velocity[2] / d.dx, 0.0],
            emit: [emit.0, emit.1, self.frame, 0],
        }
    }

    /// One frame (1/60 s) in `substeps`, colliding with `collider`.
    pub(crate) fn encode_frame(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, encoder: &mut wgpu::CommandEncoder, collider: Option<&SdfVolume>) {
        let mut emit = (self.active, self.active);
        if let Some(e) = self.emitter {
            self.emitted += e.rate / 60.0;
            let wanted = (self.active as f32 + self.emitted.floor()).min(self.capacity as f32) as u32;
            self.emitted = self.emitted.fract();
            emit = (self.active, wanted);
            self.active = wanted;
        }
        let mut uniforms = self.uniforms(emit);
        uniforms.bounds[1] = if collider.is_some() { 1.0 } else { 0.0 };
        queue.write_buffer(&self.uniforms, 0, bytemuck::bytes_of(&uniforms));
        let collider_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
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
        let nodes = self.domain.dims[0] * self.domain.dims[1] * self.domain.dims[2];
        let split = |n: u32| {
            let groups = n.div_ceil(256);
            (groups.min(65_535), groups.div_ceil(65_535))
        };
        let (px, py) = split(self.active);
        let (gx, gy) = split(nodes);
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Forge MPM"), timestamp_writes: None });
        pass.set_bind_group(0, &self.sim_group, &[]);
        pass.set_bind_group(1, &collider_group, &[]);
        if emit.1 > emit.0 {
            pass.set_pipeline(&self.emit);
            pass.dispatch_workgroups((emit.1 - emit.0).div_ceil(256), 1, 1);
        }
        if self.active > 0 {
            for _ in 0..self.domain.substeps.max(1) {
                pass.set_pipeline(&self.p2g);
                pass.dispatch_workgroups(px, py, 1);
                pass.set_pipeline(&self.grid_update);
                pass.dispatch_workgroups(gx, gy, 1);
                pass.set_pipeline(&self.g2p);
                pass.dispatch_workgroups(px, py, 1);
            }
        }
        drop(pass);
        self.frame += 1;
        self.time += 1.0 / 60.0;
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
    look2: vec4f,    // metallic, variation, sparkle, subsurface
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
    out.seed = particles[i].v.w;
    out.vel = particles[i].v.xyz * md.origin.w;
    return out;
}

struct GOut {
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

@fragment
fn fs_grain(in: GrainOut) -> GOut {
    let ro = frame.cam_pos.xyz;
    let rd = normalize(in.world - ro);
    let oc = ro - in.center;
    let r = md.params.x;
    let b = dot(oc, rd);
    let h = b * b - (dot(oc, oc) - r * r);
    if (h < 0.0) { discard; }
    let t = -b - sqrt(h);
    let p = ro + rd * t;
    let n = normalize(p - in.center);
    let v = -rd;
    // Per-grain tint, and a facet that catches the light (snow glitter).
    let tint = 1.0 + (fract(in.seed * 91.7) - 0.5) * 2.0 * md.look2.y;
    let albedo = md.look.rgb * vec3f(tint, mix(tint, 1.0, 0.4), mix(tint, 1.0, 0.7));
    let rough = md.look.w;
    let a = rough * rough;
    let facet = normalize(n + (vec3f(fract(in.seed * 13.1), fract(in.seed * 71.3), fract(in.seed * 37.9)) - 0.5) * 1.6);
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
    let prev = frame.prev_view_proj * vec4f(p - in.vel * md.params.z, 1.0);
    out.depth = clip.z / clip.w;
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
    let center = md.origin.xyz + particles[i].x.xyz * md.origin.w;
    let corner = array(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0), vec2f(1.0, 1.0))[v];
    let to_light = normalize(light.pos.xyz - center);
    let side = normalize(cross(to_light, select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(to_light.y) > 0.9)));
    let up = cross(side, to_light);
    // Liquid shadows from the whole (overlapping) volume; grains from each.
    let r = md.params.x;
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
    let right = vec3f(frame.view[0][0], frame.view[1][0], frame.view[2][0]);
    let up = vec3f(frame.view[0][1], frame.view[1][1], frame.view[2][1]);
    let r = md.params.x;
    var out: SplatOut;
    out.clip = frame.view_proj * vec4f(center + (right * corner.x + up * corner.y) * r, 1.0);
    out.uv = corner;
    out.view_center = (frame.view * vec4f(center, 1.0)).xyz;
    return out;
}

struct DepthOut { @builtin(frag_depth) depth: f32, @location(0) linear: f32 };

@fragment
fn fs_splat_depth(in: SplatOut) -> DepthOut {
    let r2 = dot(in.uv, in.uv);
    if (r2 > 1.0) { discard; }
    let r = md.params.x;
    let view = in.view_center + vec3f(in.uv * r, sqrt(1.0 - r2) * r);
    let clip = frame.proj * vec4f(view, 1.0);
    var out: DepthOut;
    out.depth = clip.z / clip.w;
    out.linear = -view.z;
    return out;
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
    let radius_px = clamp(fp.z * fp.w / z, 1.0, 24.0);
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

fn view_pos(px: vec2i, z: f32) -> vec3f {
    let size = vec2f(textureDimensions(fluid_depth));
    let ndc = (vec2f(px) + 0.5) / size * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0);
    return vec3f(ndc.x * z / frame.proj[0][0], ndc.y * z / frame.proj[1][1], -z);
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

@fragment
fn fs_liquid(in: FullOut) -> LOut {
    let size = vec2i(textureDimensions(fluid_depth));
    let c = vec2i(in.pos.xy);
    let z = textureLoad(fluid_depth, c, 0).r;
    if (z <= 0.0) { discard; }
    let p = view_pos(c, z);
    // Normal from the smaller of the two one-sided differences.
    let zr = textureLoad(fluid_depth, min(c + vec2i(1, 0), size - 1), 0).r;
    let zl = textureLoad(fluid_depth, max(c - vec2i(1, 0), vec2i(0)), 0).r;
    let zu = textureLoad(fluid_depth, max(c - vec2i(0, 1), vec2i(0)), 0).r;
    let zd = textureLoad(fluid_depth, min(c + vec2i(0, 1), size - 1), 0).r;
    var ddx = view_pos(c + vec2i(1, 0), select(z, zr, zr > 0.0)) - p;
    let ddx2 = p - view_pos(c - vec2i(1, 0), select(z, zl, zl > 0.0));
    if (abs(ddx2.z) < abs(ddx.z)) { ddx = ddx2; }
    var ddy = view_pos(c - vec2i(0, 1), select(z, zu, zu > 0.0)) - p;
    let ddy2 = p - view_pos(c + vec2i(0, 1), select(z, zd, zd > 0.0));
    if (abs(ddy2.z) < abs(ddy.z)) { ddy = ddy2; }
    let n_view = normalize(cross(ddx, ddy));
    let inv_rot = transpose(mat3x3f(frame.view[0].xyz, frame.view[1].xyz, frame.view[2].xyz));
    var n = normalize(inv_rot * n_view);
    let clip = frame.proj * vec4f(p, 1.0);
    let ndc_z = clip.z / clip.w;
    let ndc = vec4f((vec2f(c) + 0.5) / vec2f(size) * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), ndc_z, 1.0);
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
    var color = vec3f(0.0);
    for (var k = 0u; k < light_count(); k++) {
        let l = normalize(lights[k].pos.xyz - world);
        let n_l = max(dot(n, l), 0.0);
        let radiance = spot_radiance(k, world, n, 8);
        if (dot(radiance, vec3f(1.0)) <= 0.0) { continue; }
        let hv = normalize(l + v);
        let f = f0 + (vec3f(1.0) - f0) * pow(1.0 - max(dot(v, hv), 0.0), 5.0);
        let k2 = a * 0.5;
        let vis = 0.25 / ((n_v * (1.0 - k2) + k2) * (max(n_l, 1e-3) * (1.0 - k2) + k2));
        color += f * d_ggx(max(dot(n, hv), 0.0), a) * vis * n_l * radiance;
        // Light through the body (jelly): forward scattering toward the eye.
        if (md.look2.w > 0.0) {
            let thick = textureLoad(fluid_thick, c, 0).r;
            let through = exp(-md.absorb.rgb * thick * 0.5);
            color += through * radiance * md.look2.w * pow(max(dot(-l, v), 0.0), 3.0) * 0.08;
            color += through * radiance * md.look2.w * max(dot(n, l) * 0.5 + 0.5, 0.0) * 0.015;
        }
    }
    let r = reflect(-v, n);
    let horizon = clamp(1.0 + dot(r, n) * 1.5, 0.0, 1.0);
    let fe = env_brdf(f0, rough, n_v);
    color += env_specular(r, rough) * fe * horizon;
    if (md.absorb.w > 0.5 && metal < 0.5) {
        // Refract the lit frame behind through the body, absorbed by its thickness.
        let thick = textureLoad(fluid_thick, c, 0).r;
        let offset = n_view.xy * vec2f(1.0, -1.0) * min(thick, 0.3) * 120.0;
        let q = clamp(vec2i(vec2f(c) + offset), vec2i(0), size - 1);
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
    liquid_layout: wgpu::BindGroupLayout,
    filter_layout: wgpu::BindGroupLayout,
    grain: wgpu::RenderPipeline,
    shadow: wgpu::RenderPipeline,
    splat_depth: wgpu::RenderPipeline,
    splat_thickness: wgpu::RenderPipeline,
    filter: wgpu::RenderPipeline,
    composite: wgpu::RenderPipeline,
    liquid: Option<LiquidTargets>,
}

struct LiquidTargets {
    width: u32,
    height: u32,
    depth: (wgpu::Texture, wgpu::TextureView),
    ping: (wgpu::Texture, wgpu::TextureView),
    thickness: (wgpu::Texture, wgpu::TextureView),
    zbuf: (wgpu::Texture, wgpu::TextureView),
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
        let grain = render("Forge Grains", &lit_matter, &grain_module, "vs_grain", "fs_grain", strip, &gbuffer, depth(true, wgpu::CompareFunction::Less));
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
            depth(false, wgpu::CompareFunction::Less),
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
        Self { matter_layout, liquid_layout, filter_layout, grain, shadow, splat_depth, splat_thickness, filter, composite, liquid: None }
    }

    /// This frame's draw state for `solver`.
    pub(crate) fn prepare(&self, device: &wgpu::Device, solver: &MpmSolver) -> MatterDrawGroup {
        use wgpu::util::DeviceExt;
        let d = solver.domain;
        let (look, look2, absorb, liquid) = match solver.material.appearance {
            Appearance::Grains { albedo, roughness, variation, sparkle } => {
                ([albedo[0], albedo[1], albedo[2], roughness], [0.0, variation, sparkle, 0.0], [0.0; 4], false)
            }
            Appearance::Liquid { albedo, roughness, metallic, absorption, subsurface } => (
                [albedo[0], albedo[1], albedo[2], roughness],
                [metallic, 0.0, 0.0, subsurface],
                [absorption[0], absorption[1], absorption[2], 1.0],
                true,
            ),
        };
        let uniforms = DrawUniforms {
            origin: [d.origin[0], d.origin[1], d.origin[2], d.dx],
            look,
            look2,
            absorb,
            params: [solver.material.radius * d.dx, solver.material.radius * d.dx * 2.2, 1.0 / 60.0, 0.0],
        };
        let buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("Forge Matter Draw"),
            contents: bytemuck::bytes_of(&uniforms),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Forge Matter"),
            layout: &self.matter_layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: solver.particles.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: buffer.as_entire_binding() },
            ],
        });
        MatterDrawGroup { group, uniforms: buffer, count: solver.active, liquid, radius: solver.material.radius * d.dx }
    }

    pub(crate) fn is_liquid(draw: &MatterDrawGroup) -> bool {
        draw.liquid
    }

    pub(crate) fn draw_shadow(&self, pass: &mut wgpu::RenderPass, light_group: &wgpu::BindGroup, draw: &MatterDrawGroup) {
        pass.set_pipeline(&self.shadow);
        pass.set_bind_group(0, light_group, &[]);
        pass.set_bind_group(1, &draw.group, &[]);
        pass.draw(0..4, 0..draw.count);
    }

    /// Grains into the open G-buffer pass.
    pub(crate) fn draw_grains(&self, pass: &mut wgpu::RenderPass, lit_group: &wgpu::BindGroup, draw: &MatterDrawGroup) {
        if draw.liquid {
            return;
        }
        pass.set_pipeline(&self.grain);
        pass.set_bind_group(0, lit_group, &[]);
        pass.set_bind_group(1, &draw.group, &[]);
        pass.draw(0..4, 0..draw.count);
    }

    fn liquid_targets(&mut self, device: &wgpu::Device, width: u32, height: u32) {
        if self.liquid.as_ref().is_some_and(|t| t.width == width && t.height == height) {
            return;
        }
        let make = |label, format| {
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
        self.liquid = Some(LiquidTargets {
            width,
            height,
            depth: make("Forge Liquid Depth", wgpu::TextureFormat::R32Float),
            ping: make("Forge Liquid Depth (filter)", wgpu::TextureFormat::R32Float),
            thickness: make("Forge Liquid Thickness", wgpu::TextureFormat::R16Float),
            zbuf: make("Forge Liquid Z", DEPTH_FORMAT),
        });
    }

    /// The liquid surface's depth (smoothed) and thickness, culled by the
    /// scene depth so far. Then `draw_liquid` in the G-buffer pass.
    pub(crate) fn encode_liquid(&mut self, device: &wgpu::Device, encoder: &mut wgpu::CommandEncoder, targets: &FrameTargets, lit_group: &wgpu::BindGroup, draw: &MatterDrawGroup, focal_px: f32) {
        self.liquid_targets(device, targets.width, targets.height);
        let t = self.liquid.as_ref().unwrap();
        let size = wgpu::Extent3d { width: t.width, height: t.height, depth_or_array_layers: 1 };
        encoder.copy_texture_to_texture(targets.depth.0.as_image_copy(), t.zbuf.0.as_image_copy(), size);
        {
            let mut p = target_pass(encoder, "Forge Liquid Thickness", &t.thickness.1, Some(&t.zbuf.1));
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
        use wgpu::util::DeviceExt;
        let filter_radius = (draw.radius * 2.2).max(1e-3);
        for iteration in 0..2 {
            for (dir, src, dst) in [([1.0f32, 0.0], &t.depth.1, &t.ping.1), ([0.0, 1.0], &t.ping.1, &t.depth.1)] {
                let params = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                    label: None,
                    contents: bytemuck::cast_slice(&[dir[0], dir[1], filter_radius * if iteration == 0 { 1.0 } else { 0.5 }, focal_px]),
                    usage: wgpu::BufferUsages::UNIFORM,
                });
                let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                    label: None,
                    layout: &self.filter_layout,
                    entries: &[
                        wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(src) },
                        wgpu::BindGroupEntry { binding: 1, resource: params.as_entire_binding() },
                    ],
                });
                let mut p = target_pass(encoder, "Forge Liquid Filter", dst, None);
                p.set_pipeline(&self.filter);
                p.set_bind_group(0, &group, &[]);
                p.draw(0..3, 0..1);
            }
        }
    }

    /// The liquid surface into the open G-buffer pass (after `encode_liquid`
    /// and the scene copy).
    pub(crate) fn draw_liquid(&self, device: &wgpu::Device, pass: &mut wgpu::RenderPass, lit_group: &wgpu::BindGroup, scene_group: &wgpu::BindGroup, draw: &MatterDrawGroup) {
        let Some(t) = self.liquid.as_ref() else { return };
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Forge Liquid"),
            layout: &self.liquid_layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(&t.depth.1) },
                wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&t.thickness.1) },
                wgpu::BindGroupEntry { binding: 2, resource: draw.uniforms.as_entire_binding() },
            ],
        });
        pass.set_pipeline(&self.composite);
        pass.set_bind_group(0, lit_group, &[]);
        pass.set_bind_group(1, &group, &[]);
        pass.set_bind_group(2, scene_group, &[]);
        pass.draw(0..3, 0..1);
    }
}

/// A pass clearing one colour target, optionally depth-testing against `zbuf`.
fn target_pass<'e>(encoder: &'e mut wgpu::CommandEncoder, label: &str, view: &wgpu::TextureView, zbuf: Option<&wgpu::TextureView>) -> wgpu::RenderPass<'e> {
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
            depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store }),
            stencil_ops: None,
        }),
        timestamp_writes: None,
        occlusion_query_set: None,
        multiview_mask: None,
    })
}
