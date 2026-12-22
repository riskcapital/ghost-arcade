//! Sculpted signed-distance volumes: a dense 3D distance grid (R16Float
//! where the adapter can write it, Rgba16Float otherwise) built every frame
//! by a compute pass from analytic forms (smooth-min morphing metaballs,
//! rounded boxes, tori, twisted pillars), a voxelized mesh (a model
//! producer's buffers, signed by ray parity, or an open surface as a shell)
//! and a live depth silhouette (projected per voxel), then sculpted: a
//! time-varying curl-noise domain warp (4D curl erosion), billowed noise
//! erosion, gyroid lattice carving and Voronoi fracture.
//!
//! The volume renders into the shared Forge G-buffer by sphere tracing the
//! grid from its bounding box's back faces and writing `frag_depth`, so it
//! occludes and is occluded by meshes, particles and other producers with
//! the hardware depth test. Opaque looks are PBR under every spot (through
//! the shadow maps, which the volume also draws into) and the prefiltered
//! environment, with SDF ambient occlusion, an optional thin-film
//! interference layer (soap, oil, anodised titanium), wrapped subsurface
//! light and glowing fracture seams. The glass look runs after the opaque
//! pass: it refracts through the volume (a marched interior path) and out
//! per colour channel (dispersion) into a copy of the lit frame, with Beer
//! absorption along the path inside.

use super::camera::{Mat4, Vec3, inverse};
use super::gbuffer::{DEPTH_FORMAT, FrameTargets, HDR_FORMAT, NORMAL_FORMAT, VELOCITY_FORMAT};
use super::{FRAME_PRELUDE, LIGHT_FNS};

/// Most analytic forms one volume takes.
pub(crate) const MAX_FORMS: usize = 16;

/// An analytic shape, in its own frame (metres).
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Shape {
    Sphere { radius: f32 },
    RoundBox { half: Vec3, round: f32 },
    Torus { major: f32, minor: f32 },
    /// A segment from `-half_axis` to `half_axis`.
    Capsule { half_axis: Vec3, radius: f32 },
    /// A sphere with a noise-displaced skin.
    Blob { radius: f32, bumps: f32, frequency: f32 },
    /// A rounded box twisted about its y axis (`twist` radians per metre).
    Vault { height: f32 },
    FlutedColumn { radius: f32, height: f32 },
    TwistBox { half: Vec3, round: f32, twist: f32 },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Blend {
    Union,
    Subtract,
    Intersect,
}

/// One analytic form: a shape, where it sits, how it blends with the forms
/// before it (smooth-min radius `k`), and how it drifts (an orbit of
/// `orbit[0]` metres at `orbit[1]` rad/s, phase `orbit[2]`; a spin of
/// `spin` rad/s about y). Drifting blended forms are the liquid morph.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Form {
    pub(crate) shape: Shape,
    pub(crate) center: Vec3,
    /// A unit quaternion (x, y, z, w).
    pub(crate) rotation: [f32; 4],
    pub(crate) blend: Blend,
    pub(crate) k: f32,
    pub(crate) orbit: Vec3,
    pub(crate) spin: f32,
}

impl Form {
    pub(crate) fn new(shape: Shape, center: Vec3) -> Self {
        Self { shape, center, rotation: [0.0, 0.0, 0.0, 1.0], blend: Blend::Union, k: 0.0, orbit: [0.0; 3], spin: 0.0 }
    }

    pub(crate) fn blend(mut self, blend: Blend, k: f32) -> Self {
        self.blend = blend;
        self.k = k;
        self
    }

    pub(crate) fn orbit(mut self, radius: f32, speed: f32, phase: f32) -> Self {
        self.orbit = [radius, speed, phase];
        self
    }

    pub(crate) fn spin(mut self, speed: f32) -> Self {
        self.spin = speed;
        self
    }

    /// Rotate by `angle` radians about `axis`.
    pub(crate) fn rotate(mut self, axis: Vec3, angle: f32) -> Self {
        let a = super::camera::normalize(axis);
        let (s, c) = (angle * 0.5).sin_cos();
        self.rotation = [a[0] * s, a[1] * s, a[2] * s, c];
        self
    }
}

/// What the sculpting passes do to the forms.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Sculpt {
    /// Curl-noise domain warp: metres, cells per metre, drift per second.
    pub(crate) curl: f32,
    pub(crate) curl_frequency: f32,
    pub(crate) curl_speed: f32,
    /// Billowed-noise erosion depth (m) and frequency (cells per metre).
    pub(crate) erosion: f32,
    pub(crate) erosion_frequency: f32,
    /// Gyroid lattice: cell size (m), sheet half-thickness (m), 0..1 mix.
    pub(crate) mill: [f32; 4],
    /// Molting Mill core size about its hub (1 = as designed).
    pub(crate) mill_scale: f32,
    /// Exact loop period for `millFieldLoop` evolution (`0.0` = live).
    pub(crate) mill_loop_period: f32,
    pub(crate) gyroid_cell: f32,
    pub(crate) gyroid_thickness: f32,
    pub(crate) gyroid: f32,
    /// Voronoi fracture: cell size (m), seam half-width (m), 0..1 mix.
    pub(crate) voronoi_cell: f32,
    pub(crate) voronoi_gap: f32,
    pub(crate) voronoi: f32,
    /// > 0: hollow the result to a shell this thick (m).
    pub(crate) shell: f32,
    /// Smooth-min radius between the forms and the mesh / silhouette.
    pub(crate) merge: f32,
}

impl Default for Sculpt {
    fn default() -> Self {
        Self {
            curl: 0.0,
            curl_frequency: 1.5,
            curl_speed: 0.2,
            erosion: 0.0,
            erosion_frequency: 6.0,
            mill: [0.; 4],
            mill_scale: 1.0,
            mill_loop_period: 0.0,
            gyroid_cell: 0.25,
            gyroid_thickness: 0.02,
            gyroid: 0.0,
            voronoi_cell: 0.3,
            voronoi_gap: 0.01,
            voronoi: 0.0,
            shell: 0.0,
            merge: 0.08,
        }
    }
}

/// How the surface looks.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Look {
    pub(crate) albedo: Vec3,
    pub(crate) roughness: f32,
    pub(crate) metallic: f32,
    /// Thin film over the base: thickness (nm, 0 = none), its index, and
    /// how much the thickness swirls (nm) across the surface.
    pub(crate) film_nm: f32,
    pub(crate) film_ior: f32,
    pub(crate) film_swirl: f32,
    /// Wrapped subsurface light: colour and strength.
    pub(crate) subsurface: Vec3,
    pub(crate) subsurface_amount: f32,
    /// Refracting glass (drawn after the opaque pass) instead of opaque.
    pub(crate) glass: bool,
    pub(crate) ior: f32,
    /// Spread of the index across red..blue.
    pub(crate) dispersion: f32,
    /// Beer absorption per metre (rgb) inside glass.
    pub(crate) absorption: Vec3,
    /// Fine surface relief below the grid's resolution: strength, cells per metre.
    pub(crate) bump: f32,
    pub(crate) bump_frequency: f32,
    /// Light (HDR) out of the Voronoi seams.
    pub(crate) seam_glow: Vec3,
    pub(crate) emissive: Vec3,
}

impl Default for Look {
    fn default() -> Self {
        Self {
            albedo: [0.8, 0.8, 0.8],
            roughness: 0.3,
            metallic: 0.0,
            film_nm: 0.0,
            film_ior: 1.33,
            film_swirl: 0.0,
            subsurface: [0.0; 3],
            subsurface_amount: 0.0,
            glass: false,
            ior: 1.5,
            dispersion: 0.0,
            absorption: [0.0; 3],
            bump: 0.0,
            bump_frequency: 40.0,
            seam_glow: [0.0; 3],
            emissive: [0.0; 3],
        }
    }
}

/// A live depth silhouette as a volume source: where the sensor sits in the
/// world and how thick a performer reads (m behind the sensed surface).
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct DepthSource {
    pub(crate) sensor_to_world: Mat4,
    pub(crate) lens: super::depth::DepthLens,
    pub(crate) thickness: f32,
}

/// Everything one frame of a volume needs.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct SdfDesc {
    pub(crate) min: Vec3,
    pub(crate) max: Vec3,
    pub(crate) forms: Vec<Form>,
    pub(crate) sculpt: Sculpt,
    pub(crate) look: Look,
    pub(crate) casts_shadow: bool,
    pub(crate) time: f32,
    /// Mix of the uploaded depth silhouette (0 = off).
    pub(crate) depth: Option<DepthSource>,
}

impl SdfDesc {
    /// Whether `time` changes the volume: orbiting or spinning forms, a
    /// bumpy blob's drifting noise, or a curl warp with a speed.
    pub(crate) fn moves(&self) -> bool {
        self.forms.iter().any(|f| (f.orbit[0] != 0.0 && f.orbit[1] != 0.0) || f.spin != 0.0 || matches!(f.shape, Shape::Blob { bumps, .. } if bumps != 0.0))
            || (self.sculpt.curl > 0.0 && self.sculpt.curl_speed != 0.0)
    }
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct GpuForm {
    kind: [u32; 4],
    center: [f32; 4],
    params: [f32; 4],
    rotation: [f32; 4],
    motion: [f32; 4],
}

impl GpuForm {
    fn new(form: &Form) -> Self {
        let (kind, params) = match form.shape {
            Shape::Sphere { radius } => (0, [radius, 0.0, 0.0, 0.0]),
            Shape::RoundBox { half, round } => (1, [half[0], half[1], half[2], round]),
            Shape::Torus { major, minor } => (2, [major, minor, 0.0, 0.0]),
            Shape::Capsule { half_axis, radius } => (3, [half_axis[0], half_axis[1], half_axis[2], radius]),
            Shape::Blob { radius, bumps, frequency } => (4, [radius, bumps, frequency, 0.0]),
            Shape::Vault { height } => (7, [height, 0., 0., 0.]),
            Shape::FlutedColumn { radius, height } => (6, [radius, height, 0., 0.]),
            Shape::TwistBox { half, round, .. } => (5, [half[0], half[1], half[2], round]),
        };
        let twist = if let Shape::TwistBox { twist, .. } = form.shape { twist } else { 0.0 };
        let op = match form.blend {
            Blend::Union => 0,
            Blend::Subtract => 1,
            Blend::Intersect => 2,
        };
        Self {
            kind: [kind, op, 0, 0],
            center: [form.center[0], form.center[1], form.center[2], form.k.max(0.0)],
            params,
            rotation: form.rotation,
            motion: [form.orbit[0], form.orbit[1], form.orbit[2], form.spin],
        }
        .with_twist(twist)
    }

    fn with_twist(mut self, twist: f32) -> Self {
        self.kind[2] = twist.to_bits();
        self
    }
}

/// Bytes of the volume uniforms (`Volume` in the WGSL), for buffers made elsewhere.
pub(crate) const VOLUME_UNIFORM_BYTES: usize = std::mem::size_of::<VolumeUniforms>();

/// The volume's uniforms: grid, sculpt and look (one block for build,
/// render and shadow passes).
#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct VolumeUniforms {
    bmin: [f32; 4],
    bmax: [f32; 4],
    dims: [u32; 4],
    warp: [f32; 4],
    gyroid: [f32; 4],
    voronoi: [f32; 4],
    extra: [f32; 4],
    world_to_sensor: Mat4,
    sensor: [f32; 4],
    albedo_rough: [f32; 4],
    film: [f32; 4],
    sss: [f32; 4],
    glass: [f32; 4],
    absorb: [f32; 4],
    glow: [f32; 4],
    emissive: [f32; 4],
    mill: [f32; 4],
    liquid: [f32; 4],
    mill_scale: [f32; 4],
    place: Mat4,
    unplace: Mat4,
}

/// `SdfVolume::picture_map`: three vec4s.
pub(crate) const PICTURE_MAP_BYTES: u64 = 48;

pub(crate) const VOLUME_STRUCT: &str = r#"
struct Volume {
    bmin: vec4f,          // xyz, voxel size
    bmax: vec4f,          // xyz, time
    dims: vec4u,          // xyz, form count
    warp: vec4f,          // curl m, curl cells/m, curl drift/s, erosion m
    gyroid: vec4f,        // cell m, half-thickness m, mix, erosion cells/m
    voronoi: vec4f,       // cell m, seam half-width m, mix, shell m
    extra: vec4f,         // merge k, mesh present, depth present, depth thickness
    world_to_sensor: mat4x4f,
    sensor: vec4f,        // tan half fov x, y, near, far
    albedo_rough: vec4f,
    film: vec4f,          // metallic, film nm, film ior, film swirl nm
    sss: vec4f,           // rgb, amount
    glass: vec4f,         // ior, dispersion, bump, bump cells/m
    absorb: vec4f,        // rgb per metre, glass flag
    glow: vec4f,          // seam glow rgb, backdrop flag (rays off screen clamp to its edge)
    emissive: vec4f,
    mill: vec4f,
    liquid: vec4f,        // liquid flag (one tint, refraction reach from the skin), hollow wall m (drawn as |d + w| - w), caustics (> 0 water, < 0 lava), time s
    mill_scale: vec4f, // core radius multiplier, placement scale, loop period, glass normal width (voxels, 0 = 1.2)
    place: mat4x4f,
    unplace: mat4x4f,
};
"#;

const NOISE_WGSL: &str = r#"
fn sdf_hash33(p: vec3f) -> vec3f {
    let q = vec3f(dot(p, vec3f(127.1, 311.7, 74.7)), dot(p, vec3f(269.5, 183.3, 246.1)), dot(p, vec3f(113.5, 271.9, 124.6)));
    return fract(sin(q) * 43758.5453123) * 2.0 - 1.0;
}

// Gradient noise with its analytic derivative (value, d/dx, d/dy, d/dz).
fn noised(x: vec3f) -> vec4f {
    let i = floor(x);
    let f = fract(x);
    let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    let du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
    let ga = sdf_hash33(i + vec3f(0.0, 0.0, 0.0));
    let gb = sdf_hash33(i + vec3f(1.0, 0.0, 0.0));
    let gc = sdf_hash33(i + vec3f(0.0, 1.0, 0.0));
    let gd = sdf_hash33(i + vec3f(1.0, 1.0, 0.0));
    let ge = sdf_hash33(i + vec3f(0.0, 0.0, 1.0));
    let gf = sdf_hash33(i + vec3f(1.0, 0.0, 1.0));
    let gg = sdf_hash33(i + vec3f(0.0, 1.0, 1.0));
    let gh = sdf_hash33(i + vec3f(1.0, 1.0, 1.0));
    let va = dot(ga, f - vec3f(0.0, 0.0, 0.0));
    let vb = dot(gb, f - vec3f(1.0, 0.0, 0.0));
    let vc = dot(gc, f - vec3f(0.0, 1.0, 0.0));
    let vd = dot(gd, f - vec3f(1.0, 1.0, 0.0));
    let ve = dot(ge, f - vec3f(0.0, 0.0, 1.0));
    let vf = dot(gf, f - vec3f(1.0, 0.0, 1.0));
    let vg = dot(gg, f - vec3f(0.0, 1.0, 1.0));
    let vh = dot(gh, f - vec3f(1.0, 1.0, 1.0));
    let k0 = va;
    let k1 = vb - va;
    let k2 = vc - va;
    let k3 = ve - va;
    let k4 = va - vb - vc + vd;
    let k5 = va - vc - ve + vg;
    let k6 = va - vb - ve + vf;
    let k7 = -va + vb + vc - vd + ve - vf - vg + vh;
    let value = k0 + u.x * k1 + u.y * k2 + u.z * k3 + u.x * u.y * k4 + u.y * u.z * k5 + u.z * u.x * k6 + u.x * u.y * u.z * k7;
    let g = ga + u.x * (gb - ga) + u.y * (gc - ga) + u.z * (ge - ga)
        + u.x * u.y * (ga - gb - gc + gd) + u.y * u.z * (ga - gc - ge + gg) + u.z * u.x * (ga - gb - ge + gf)
        + u.x * u.y * u.z * (-ga + gb + gc - gd + ge - gf - gg + gh)
        + du * vec3f(k1 + u.y * k4 + u.z * k6 + u.y * u.z * k7,
                     k2 + u.z * k5 + u.x * k4 + u.z * u.x * k7,
                     k3 + u.x * k6 + u.y * k5 + u.x * u.y * k7);
    return vec4f(value, g);
}

// Divergence-free flow: the curl of three noise potentials.
fn curl_noise(p: vec3f) -> vec3f {
    let a = noised(p).yzw;
    let b = noised(p + vec3f(31.4, -17.2, 9.7)).yzw;
    let c = noised(p + vec3f(-11.9, 23.5, 41.3)).yzw;
    return vec3f(c.y - b.z, a.z - c.x, b.x - a.y);
}

// Billowed fractal noise, 0..~1: pits and ridges like weathered stone.
fn billow(p: vec3f) -> f32 {
    var sum = 0.0;
    var amp = 0.5;
    var q = p;
    for (var i = 0; i < 4; i++) {
        sum += amp * abs(noised(q).x);
        q = q * 2.07 + vec3f(3.1, 7.7, 1.3);
        amp *= 0.5;
    }
    return sum;
}

// Voronoi: (nearest feature distance, distance to the nearest cell border),
// in cell units.
fn voronoi(p: vec3f) -> vec2f {
    let i = floor(p);
    let f = fract(p);
    var best = 8.0;
    var best_r = vec3f(0.0);
    var best_cell = vec3f(0.0);
    for (var z = -1; z <= 1; z++) {
        for (var y = -1; y <= 1; y++) {
            for (var x = -1; x <= 1; x++) {
                let cell = vec3f(f32(x), f32(y), f32(z));
                let r = cell + 0.5 + 0.42 * sdf_hash33(i + cell) - f;
                let d = dot(r, r);
                if (d < best) { best = d; best_r = r; best_cell = cell; }
            }
        }
    }
    // The border search around the nearest feature: 3^3 neighbours (the
    // exact 5^3 differs only near cell corners, invisible in a seam).
    var border = 8.0;
    for (var z = -1; z <= 1; z++) {
        for (var y = -1; y <= 1; y++) {
            for (var x = -1; x <= 1; x++) {
                let cell = best_cell + vec3f(f32(x), f32(y), f32(z));
                let r = cell + 0.5 + 0.42 * sdf_hash33(i + cell) - f;
                let d = r - best_r;
                if (dot(d, d) > 1e-5) {
                    border = min(border, dot(0.5 * (best_r + r), normalize(d)));
                }
            }
        }
    }
    return vec2f(sqrt(best), border);
}

fn smin(a: f32, b: f32, k: f32) -> f32 {
    if (k <= 1e-5) { return min(a, b); }
    let h = max(k - abs(a - b), 0.0) / k;
    return min(a, b) - h * h * k * 0.25;
}

fn smax(a: f32, b: f32, k: f32) -> f32 {
    return -smin(-a, -b, k);
}

fn gyroid_sheet(p: vec3f, cell: f32, thickness: f32) -> f32 {
    let s = 6.2831853 / max(cell, 1e-3);
    let q = p * s;
    let g = dot(sin(q), cos(q.zxy));
    // |grad g| peaks near sqrt(3); this keeps the distance conservative.
    return abs(g) / (s * 1.6) - thickness;
}

fn seam_distance(p: vec3f, cell: f32) -> f32 {
    return voronoi(p / max(cell, 1e-3)).y * cell;
}
"#;

const MILL_CORE: &str = include_str!("mill_core.wgsl");
const BUILD_SHADER: &str = r#"
struct Form { kind: vec4u, center: vec4f, params: vec4f, rotation: vec4f, motion: vec4f };

@group(0) @binding(0) var<uniform> vol: Volume;
@group(0) @binding(1) var<storage, read> forms: array<Form>;
@group(0) @binding(2) var<storage, read> mesh_sdf: array<f32>;
@group(0) @binding(3) var depth_tex: texture_2d<f32>;
@group(0) @binding(4) var out_volume: texture_storage_3d<FORMAT, write>;

fn qrot(q: vec4f, v: vec3f) -> vec3f {
    let t = 2.0 * cross(q.xyz, v);
    return v + q.w * t + cross(q.xyz, t);
}

fn form_distance(f: Form, p: vec3f, time: f32) -> f32 {
    let m = f.motion;
    let c = f.center.xyz + m.x * vec3f(sin(time * m.y + m.z), 0.6 * sin(time * m.y * 0.73 + m.z * 1.7), cos(time * m.y * 0.89 + m.z * 0.6));
    var q = qrot(vec4f(-f.rotation.xyz, f.rotation.w), p - c);
    let spin = m.w * time;
    q = vec3f(cos(spin) * q.x - sin(spin) * q.z, q.y, sin(spin) * q.x + cos(spin) * q.z);
    let a = f.params;
    switch f.kind.x {
        case 0u: { return length(q) - a.x; }
        case 1u: {
            let d = abs(q) - (a.xyz - a.w);
            return length(max(d, vec3f(0.0))) + min(max(d.x, max(d.y, d.z)), 0.0) - a.w;
        }
        case 2u: { return length(vec2f(length(q.xz) - a.x, q.y)) - a.y; }
        case 3u: {
            let ab = 2.0 * a.xyz;
            let t = clamp(dot(q + a.xyz, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0);
            return length(q + a.xyz - ab * t) - a.w;
        }
        case 4u: {
            let n = noised(q * a.z + vec3f(0.0, time * 0.25, 0.0)).x;
            return (length(q) - a.x - a.y * n) * 0.7;
        }
        case 7u: {
            // Intersection of offset circles above the spring line, straight jambs below.
            let crown=length(vec2f(abs(q.x)+0.23,max(0.0,q.y-a.x+0.42)));
            let shell=max(crown-0.48,0.361-crown);
            let d=vec3f(shell,-q.y-a.x,abs(q.z)-0.119)+0.018;
            return length(max(d,vec3f(0)))+min(max(d.x,max(d.y,d.z)),0.0)-0.018;
        }
        case 6u: {
            let r=length(q.xz);
            let flute=cos(12.0*atan2(q.z,q.x+0.000001));
            let d=vec2f(r-a.x+0.016*flute,abs(q.y)-a.y)+0.024;
            return (length(max(d,vec2f(0)))+min(max(d.x,d.y),0.0)-0.024)*0.76;
        }
        default: {
            let tw = bitcast<f32>(f.kind.z) * q.y;
            let r = vec3f(cos(tw) * q.x - sin(tw) * q.z, q.y, sin(tw) * q.x + cos(tw) * q.z);
            let d = abs(r) - (a.xyz - a.w);
            let lip = 1.0 / sqrt(1.0 + pow(bitcast<f32>(f.kind.z) * length(a.xz), 2.0));
            return (length(max(d, vec3f(0.0))) + min(max(d.x, max(d.y, d.z)), 0.0) - a.w) * lip;
        }
    }
    // Unreachable (the switch returns on every path), for D3D12's FXC,
    // which wants a return after it (X3507).
    return 1e5;
}

fn mesh_at(p: vec3f) -> f32 {
    let dims = vec3i(vol.dims.xyz);
    let g = (p - vol.bmin.xyz) / vol.bmin.w - 0.5;
    let i = vec3i(floor(g));
    let f = g - floor(g);
    var acc = 0.0;
    for (var k = 0; k < 8; k++) {
        let o = vec3i(k & 1, (k >> 1) & 1, (k >> 2) & 1);
        let c = clamp(i + o, vec3i(0), dims - 1);
        let w = mix(1.0 - f, f, vec3f(o));
        acc += w.x * w.y * w.z * mesh_sdf[(c.z * dims.y + c.y) * dims.x + c.x];
    }
    return acc;
}

// The live performer, projected: inside between the sensed surface and
// `thickness` behind it.
fn depth_at(p: vec3f) -> f32 {
    let s = (vol.world_to_sensor * vec4f(p, 1.0)).xyz;
    let z = -s.z;
    if (z <= vol.sensor.z) { return 1.0; }
    let ndc = vec2f(s.x / (vol.sensor.x * z), -s.y / (vol.sensor.y * z));
    if (any(abs(ndc) > vec2f(1.0))) { return 1.0; }
    let size = vec2f(textureDimensions(depth_tex));
    let texel = clamp(vec2i((ndc * 0.5 + 0.5) * size), vec2i(0), vec2i(size) - 1);
    let sensed = textureLoad(depth_tex, texel, 0).r;
    if (sensed < vol.sensor.z || sensed > vol.sensor.w) { return 0.25; }
    return max(sensed - z, z - sensed - vol.extra.w);
}

fn forms_at(q: vec3f, time: f32) -> f32 {
    var d = 1e3;
    for (var i = 0u; i < vol.dims.w; i++) {
        let f = forms[i];
        let fd = form_distance(f, q, time);
        if (i == 0u) { d = fd; continue; }
        let k = f.center.w;
        switch f.kind.y {
            case 1u: { d = smax(d, -fd, k); }
            case 2u: { d = smax(d, fd, k); }
            default: { d = smin(d, fd, k); }
        }
    }
    return d;
}

@compute @workgroup_size(4, 4, 4)
fn build(@builtin(global_invocation_id) id: vec3u) {
    if (any(id >= vol.dims.xyz)) { return; }
    let vox = vol.bmin.w;
    let time = vol.bmax.w;
    let p = vol.bmin.xyz + (vec3f(id) + 0.5) * vox;
    // 4D curl erosion: the forms are evaluated through a drifting flow.
    // The flow displaces by at most ~2.5x its amplitude, so far from the
    // surface the unwarped distance (less that) is still a bound: the three
    // noise gradients run only near the skin.
    var q = p;
    var d: f32;
    if (vol.mill.x == 4.0) {
        let scale = vol.mill.z;
        d = scale * millFieldLoop((p-vec3f(0,0.94,0))/scale,vec4f(2.,vol.mill.y,1.,vol.mill.w),vol.mill_scale.z);
    } else if (vol.mill.x > 0.0) {
        let k = vol.mill_scale.x;
        d = k * millFieldLoop((p - vec3f(0.0,0.8,0.0)) / k, vol.mill, vol.mill_scale.z);
    } else {
        d = forms_at(p, time);
    }
    if (vol.warp.x > 0.0) {
        let reach = vol.warp.x * 2.5;
        if (abs(d) < reach + 8.0 * vox) {
            let f = vol.warp.y;
            q += vol.warp.x * curl_noise(p * f + vec3f(0.0, time * vol.warp.z, time * vol.warp.z * 0.37));
            d = forms_at(q, time);
            // A strong warp stretches space: shrink the distance so marching
            // it never steps through the skin (the surface itself stays put).
            d /= 1.0 + 2.0 * max(vol.warp.x * f - 0.1, 0.0);
        } else {
            d -= sign(d) * reach;
        }
    }
    if (vol.extra.y > 0.0) { d = smin(d, mesh_at(select(q, p, vol.extra.y > 1.5)), vol.extra.x); }
    if (vol.extra.z > 0.0) { d = smin(d, depth_at(q), vol.extra.x); }
    // Weathering and seams only reshape the skin: far from it, the plain
    // distance is already a valid bound (both only push d outward), so the
    // costly noise runs on a narrow band.
    let band = 6.0 * vox + vol.warp.w + vol.voronoi.y * 2.0;
    let skin = abs(d) < band;
    if (vol.warp.w > 0.0 && skin) {
        d += vol.warp.w * billow(q * vol.gyroid.w);
    }
    if (vol.gyroid.z > 0.0) {
        let sheet = gyroid_sheet(q, vol.gyroid.x, vol.gyroid.y);
        d = mix(d, smax(d, sheet, vol.gyroid.y * 0.8), vol.gyroid.z);
    }
    if (vol.voronoi.z > 0.0 && skin) {
        let seam = seam_distance(q, vol.voronoi.x);
        d = mix(d, smax(d, vol.voronoi.y - seam, vol.voronoi.y * 0.5), vol.voronoi.z);
    }
    if (vol.voronoi.w > 0.0) { d = abs(d) - vol.voronoi.w; }
    // Close the form two voxels inside the grid, so nothing is cut open.
    // A cavity is solid all round already: closing it would put a wall
    // where its outside meets the grid.
    if (vol.liquid.y <= 0.0) {
        let inset = abs(p - (vol.bmin.xyz + vol.bmax.xyz) * 0.5) - ((vol.bmax.xyz - vol.bmin.xyz) * 0.5 - 2.0 * vox);
        let box_d = length(max(inset, vec3f(0.0))) + min(max(inset.x, max(inset.y, inset.z)), 0.0);
        d = max(d, box_d);
    }
    // Warped fields stretch distance; scale back to stay a bound.
    let lip = 1.0 / (1.0 + vol.warp.x * vol.warp.y * 2.0 + vol.warp.w * vol.gyroid.w * 0.5);
    textureStore(out_volume, id, vec4f(d * lip));
}
"#;

const VOXELIZE_SHADER: &str = r#"
struct Voxelize { model: mat4x4f, params: vec4f, counts: vec4u, parts: array<vec4u, 8> };

@group(0) @binding(0) var<uniform> vol: Volume;
@group(0) @binding(1) var<uniform> vx: Voxelize;    // params: band m, shell thickness (0 = closed), _, _
@group(0) @binding(2) var<storage, read> verts: array<f32>;
@group(0) @binding(3) var<storage, read> indices: array<u32>;
@group(0) @binding(4) var<storage, read_write> field: array<atomic<u32>>;
@group(0) @binding(5) var<storage, read_write> parity: array<atomic<u32>>;

fn vertex(i: u32) -> vec3f {
    let b = indices[i] * 8u;
    return (vx.model * vec4f(verts[b], verts[b + 1u], verts[b + 2u], 1.0)).xyz;
}

fn index_of(c: vec3i) -> u32 {
    let d = vec3i(vol.dims.xyz);
    return u32((c.z * d.y + c.y) * d.x + c.x);
}

fn dot2(v: vec3f) -> f32 { return dot(v, v); }

fn triangle_distance(p: vec3f, a: vec3f, b: vec3f, c: vec3f) -> f32 {
    let ba = b - a; let pa = p - a;
    let cb = c - b; let pb = p - b;
    let ac = a - c; let pc = p - c;
    let nor = cross(ba, ac);
    let outside = sign(dot(cross(ba, nor), pa)) + sign(dot(cross(cb, nor), pb)) + sign(dot(cross(ac, nor), pc)) < 2.0;
    if (outside) {
        return sqrt(min(min(
            dot2(ba * clamp(dot(ba, pa) / dot2(ba), 0.0, 1.0) - pa),
            dot2(cb * clamp(dot(cb, pb) / dot2(cb), 0.0, 1.0) - pb)),
            dot2(ac * clamp(dot(ac, pc) / dot2(ac), 0.0, 1.0) - pc)));
    }
    return sqrt(dot(nor, pa) * dot(nor, pa) / max(dot2(nor), 1e-20));
}

@compute @workgroup_size(256)
fn clear(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let n = vol.dims.x * vol.dims.y * vol.dims.z;
    // Rows of 65535 groups: a fine glass grid has more than 16.7M voxels.
    let i = id.x + id.y * groups.x * 256u;
    if (i >= n) { return; }
    atomicStore(&field[i], bitcast<u32>(vx.params.x));
    atomicStore(&parity[i], 0u);
}

@compute @workgroup_size(64)
fn splat(@builtin(global_invocation_id) gid: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let tri = gid.x + gid.y * groups.x * 64u;
    if (tri >= vx.counts.x) { return; }
    let a = vertex(tri * 3u);
    let b = vertex(tri * 3u + 1u);
    let c = vertex(tri * 3u + 2u);
    let vox = vol.bmin.w;
    let dims = vec3i(vol.dims.xyz);
    let band = vx.params.x;
    let lo = vec3i(floor((min(a, min(b, c)) - band - vol.bmin.xyz) / vox - 0.5));
    let hi = vec3i(ceil((max(a, max(b, c)) + band - vol.bmin.xyz) / vox - 0.5));
    if (any(hi < vec3i(0)) || any(lo >= dims)) {
        if (vx.params.y > 0.0) { return; }
    }
    let l = clamp(lo, vec3i(0), dims - 1);
    // A single plane or plinth spans many cells. Keep the work bound on
    // dense meshes but cover large primitive faces all the way to the edge.
    let limit = select(lo + 40, dims - 1, vx.counts.x <= 12u && vx.params.y > 0.);
    let h = clamp(min(hi, limit), vec3i(0), dims - 1);
    for (var z = l.z; z <= h.z; z++) {
        for (var y = l.y; y <= h.y; y++) {
            for (var x = l.x; x <= h.x; x++) {
                let p = vol.bmin.xyz + (vec3f(f32(x), f32(y), f32(z)) + 0.5) * vox;
                let d = triangle_distance(p, a, b, c);
                if (d < band) { atomicMin(&field[index_of(vec3i(x, y, z))], bitcast<u32>(d)); }
            }
        }
    }
    if (vx.params.y > 0.0) { return; }
    // Parity: where this triangle crosses each +x voxel row, flip the first
    // voxel centre past the crossing; a running xor along x is then inside.
    // Each part flips its own bit: inside any part is inside (their union),
    // where one count over overlapping parts would cancel.
    var part = 0u;
    for (var j = 1u; j < min(vx.counts.y, 32u); j++) {
        if (tri < vx.parts[j / 4u][j % 4u]) { break; }
        part = j;
    }
    let bit = 1u << part;
    let a2 = a.yz; let b2 = b.yz; let c2 = c.yz;
    let area = (b2.x - a2.x) * (c2.y - a2.y) - (b2.y - a2.y) * (c2.x - a2.x);
    if (abs(area) < 1e-12) { return; }
    let ly = clamp(i32(floor((min(a.y, min(b.y, c.y)) - vol.bmin.y) / vox - 0.5)), 0, dims.y - 1);
    let hy = clamp(i32(ceil((max(a.y, max(b.y, c.y)) - vol.bmin.y) / vox - 0.5)), 0, dims.y - 1);
    let lz = clamp(i32(floor((min(a.z, min(b.z, c.z)) - vol.bmin.z) / vox - 0.5)), 0, dims.z - 1);
    let hz = clamp(i32(ceil((max(a.z, max(b.z, c.z)) - vol.bmin.z) / vox - 0.5)), 0, dims.z - 1);
    for (var z = lz; z <= hz; z++) {
        for (var y = ly; y <= hy; y++) {
            // A tiny irrational offset keeps rows off shared edges.
            let q = vol.bmin.yz + (vec2f(f32(y), f32(z)) + 0.5) * vox + vec2f(1.37e-5, 2.11e-5);
            let w0 = ((b2.x - q.x) * (c2.y - q.y) - (b2.y - q.y) * (c2.x - q.x)) / area;
            let w1 = ((c2.x - q.x) * (a2.y - q.y) - (c2.y - q.y) * (a2.x - q.x)) / area;
            let w2 = 1.0 - w0 - w1;
            if (w0 < 0.0 || w1 < 0.0 || w2 < 0.0) { continue; }
            let xh = w0 * a.x + w1 * b.x + w2 * c.x;
            let ix = i32(ceil((xh - vol.bmin.x) / vox - 0.5));
            if (ix >= dims.x) { continue; }
            atomicXor(&parity[index_of(vec3i(max(ix, 0), y, z))], bit);
        }
    }
}

// One thread per +x row: the running parity signs the distance (closed
// meshes); a shell subtracts its thickness (open surfaces).
@compute @workgroup_size(8, 8)
fn resolve(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= vol.dims.y || id.y >= vol.dims.z) { return; }
    var inside = 0u;
    for (var x = 0; x < i32(vol.dims.x); x++) {
        let i = index_of(vec3i(x, i32(id.x), i32(id.y)));
        inside ^= atomicLoad(&parity[i]);
        let d = bitcast<f32>(atomicLoad(&field[i]));
        var s = d;
        if (vx.params.y > 0.0) {
            s = d - vx.params.y;
        } else if (inside != 0u) {
            s = -d;
        }
        atomicStore(&field[i], bitcast<u32>(s));
    }
}

// A liquid's surface from its particles (`verts` holds MPM particles, 32
// floats each, positions in solver cells; `vx.model` takes cells to
// world). Quadratic B-spline mass into `parity` (fixed point), then a
// 3x3x3 blur and density to an approximate distance into `field`.
const LIQUID_FIXED: f32 = 1024.0;

// Each particle is a radial quadratic B-spline (support 1.5 cells),
// stretched along its velocity into a volume-preserving ellipsoid
// (`a` along, `1 / sqrt(a)` across): falling streams and sheets fuse into
// ribbons instead of strings of beads.
@compute @workgroup_size(64)
fn liquid_splat(@builtin(global_invocation_id) gid: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let i = gid.x + gid.y * groups.x * 64u;
    if (i >= vx.counts.x) { return; }
    let b = i * 32u;
    let w = (vx.model * vec4f(verts[b], verts[b + 1u], verts[b + 2u], 1.0)).xyz;
    let g = (w - vol.bmin.xyz) / vol.bmin.w - 0.5;
    // Velocity in cells/s; `vx.model[0].x` is metres a cell.
    let v = vec3f(verts[b + 4u], verts[b + 5u], verts[b + 6u]);
    let speed = length(v) * vx.model[0].x;
    let s = clamp(1.0 + speed * 0.65, 1.0, 2.0);
    let a = pow(s, 2.0 / 3.0);
    let bq = inverseSqrt(a);
    var u = vec3f(0.0, 1.0, 0.0);
    if (speed > 1e-4) { u = v / length(v); }
    // Per-axis reach of the ellipsoid.
    let e = 1.5 * sqrt(a * a * u * u + bq * bq * (1.0 - u * u));
    let lo = max(vec3i(ceil(g - e)), vec3i(0));
    let hi = min(vec3i(floor(g + e)), vec3i(vol.dims.xyz) - 1);
    let inv_a2 = 1.0 / (a * a);
    let inv_b2 = 1.0 / (bq * bq);
    for (var z = lo.z; z <= hi.z; z++) {
        for (var y = lo.y; y <= hi.y; y++) {
            for (var x = lo.x; x <= hi.x; x++) {
                let d = vec3f(f32(x), f32(y), f32(z)) - g;
                let along = dot(d, u);
                let r = sqrt(along * along * inv_a2 + (dot(d, d) - along * along) * inv_b2);
                if (r >= 1.5) { continue; }
                var wt = 0.5 * (1.5 - r) * (1.5 - r);
                if (r < 0.5) { wt = 0.75 - r * r; }
                // The radial kernel integrates to pi / 2.
                wt *= 0.63662;
                atomicAdd(&parity[index_of(vec3i(x, y, z))], u32(wt * LIQUID_FIXED + 0.5));
            }
        }
    }
}

// params: band (m), iso (relative density), 1 / particles per voxel at
// rest, metres of distance per unit of relative density.
@compute @workgroup_size(4, 4, 4)
fn liquid_resolve(@builtin(global_invocation_id) id: vec3u) {
    let dims = vec3i(vol.dims.xyz);
    let c = vec3i(id);
    if (any(c >= dims)) { return; }
    var acc = 0.0;
    for (var z = -1; z <= 1; z++) {
        for (var y = -1; y <= 1; y++) {
            for (var x = -1; x <= 1; x++) {
                let o = vec3i(x, y, z);
                let n = clamp(c + o, vec3i(0), dims - 1);
                let wt = f32((2 - abs(x)) * (2 - abs(y)) * (2 - abs(z))) / 64.0;
                acc += wt * f32(atomicLoad(&parity[index_of(n)]));
            }
        }
    }
    let rel = acc / LIQUID_FIXED * vx.params.z;
    let band = vx.params.x;
    var d = band;
    if (rel > 1e-4) { d = clamp((vx.params.y - rel) * vx.params.w, -band, band); }
    atomicStore(&field[index_of(c)], bitcast<u32>(d));
}
"#;

/// Marching and shading, shared by the opaque, glass and shadow passes.
pub(crate) const MARCH_WGSL: &str = r#"
@group(1) @binding(0) var<uniform> vol: Volume;
@group(1) @binding(1) var sdf_tex: texture_3d<f32>;
@group(1) @binding(2) var sdf_sampler: sampler;

fn sdf(p: vec3f) -> f32 {
    let uvw = ((vol.unplace * vec4f(p, 1.0)).xyz - vol.bmin.xyz) / (vol.bmax.xyz - vol.bmin.xyz);
    let raw = textureSampleLevel(sdf_tex, sdf_sampler, uvw, 0.0).r * vol.mill_scale.y;
    // A cavity drawn as the wall round it (a filled model's glass).
    if (vol.liquid.y > 0.0) { return abs(raw + vol.liquid.y) - vol.liquid.y; }
    return raw;
}

// Empty-space skipping (volumes with a coarse map, `emissive.w`): mip 3
// holds each 8³ brick's smallest distance (a voxel of margin round it).
// A brick with no surface near it is crossed in one step: where `p` lies
// in one, the ray parameter where it leaves; else -1.
fn skip_brick(ro: vec3f, rd: vec3f, t: f32) -> f32 {
    if (vol.emissive.w < 0.5) { return -1.0; }
    let vox = vol.bmin.w;
    let b = vec3i(floor((ro + rd * t - vol.bmin.xyz) / (vox * 8.0)));
    let cd = vec3i(textureDimensions(sdf_tex, 3));
    if (any(b < vec3i(0)) || any(b >= cd)) { return -1.0; }
    if (textureLoad(sdf_tex, b, 3).r < vox * 2.5) { return -1.0; }
    let lo = vol.bmin.xyz + vec3f(b) * vox * 8.0;
    let inv = 1.0 / select(rd, vec3f(1e-6), abs(rd) < vec3f(1e-6));
    let far = max((lo - ro) * inv, (lo + vox * 8.0 - ro) * inv);
    return max(min(far.x, min(far.y, far.z)) + vox * 0.05, t + vox * 0.2);
}

fn box_hit(origin: vec3f, direction: vec3f) -> vec2f {
    // Keep t in world units. The inverse direction includes the reciprocal scale.
    let ro = (vol.unplace * vec4f(origin, 1.0)).xyz;
    let rd = (vol.unplace * vec4f(direction, 0.0)).xyz;
    let inv = 1.0 / rd;
    let a = (vol.bmin.xyz - ro) * inv;
    let b = (vol.bmax.xyz - ro) * inv;
    let lo = min(a, b);
    let hi = max(a, b);
    return vec2f(max(max(lo.x, lo.y), max(lo.z, 0.0)), min(min(hi.x, hi.y), hi.z));
}

// Sphere trace from `t` to `t_end`; returns the hit distance or -1.
fn march(ro: vec3f, rd: vec3f, t_start: f32, t_end: f32, steps: i32) -> f32 {
    let vox = (vol.bmin.w * vol.mill_scale.y);
    var t = t_start;
    var prev_t = t;
    var prev_d = 1.0;
    for (var i = 0; i < steps; i++) {
        let skip = skip_brick(ro, rd, t);
        if (skip > 0.0) {
            prev_t = t;
            prev_d = vox * 2.5;
            t = skip;
            if (t > t_end) { break; }
            continue;
        }
        let d = sdf(ro + rd * t);
        if (d < vox * 0.04) {
            // Secant refinement between the last outside sample and here.
            var a = prev_t;
            var b = t;
            var da = prev_d;
            var db = d;
            for (var k = 0; k < 4; k++) {
                let m = mix(a, b, clamp(da / max(da - db, 1e-6), 0.0, 1.0));
                let dm = sdf(ro + rd * m);
                if (dm > 0.0) { a = m; da = dm; } else { b = m; db = dm; }
            }
            return mix(a, b, clamp(da / max(da - db, 1e-6), 0.0, 1.0));
        }
        prev_t = t;
        prev_d = d;
        t += max(d * 0.9, vox * 0.2);
        if (t > t_end) { break; }
    }
    return -1.0;
}

fn sdf_normal(p: vec3f) -> vec3f {
    return sdf_normal_h(p, (vol.bmin.w * vol.mill_scale.y) * 0.8);
}

fn sdf_normal_h(p: vec3f, h: f32) -> vec3f {
    let k = vec2f(1.0, -1.0);
    let g = k.xyy * sdf(p + k.xyy * h) + k.yyx * sdf(p + k.yyx * h) + k.yxy * sdf(p + k.yxy * h) + k.xxx * sdf(p + k.xxx * h);
    // Where the field is flat (clamped deep inside a thick pool, or a
    // point that strayed off the grid) there is no normal: say up, never
    // a NaN that the screen passes would smear into a block.
    let g2 = dot(g, g);
    if (!(g2 > 1e-14) || !(g2 < 1e30)) { return vec3f(0.0, 1.0, 0.0); }
    return g * inverseSqrt(g2);
}

// Any NaN or infinity in `v` (by its bits: fast maths may fold `x != x`).
fn non_finite3(v: vec3f) -> bool {
    let e = bitcast<vec3u>(v) & vec3u(0x7f800000u);
    return any(e == vec3u(0x7f800000u));
}
"#;

const SHADE_WGSL: &str = r#"
@group(1) @binding(3) var picture: texture_2d<f32>;
// The drawn box's frame uv (lo, hi); half width, half height, half depth,
// lift; turn, shown flag, centre x, z (see logo.rs).
struct PictureMap { uv: vec4f, size: vec4f, turn: vec4f };
@group(1) @binding(4) var<uniform> pmap: PictureMap;

// A logo slab's own colour at `p` (normal `n`): its picture on the faces,
// on the walls the colour just inside the outline they stand on.
const PICTURE_GAIN: f32 = 0.6;

// rgb, and how much of the picture covers this point (its own colour
// replaces the plain look's milky glaze there).
fn picture_albedo(p: vec3f, n: vec3f, plain: vec3f) -> vec4f {
    if (pmap.turn.y < 0.5) { return vec4f(plain, 0.0); }
    let ct = cos(pmap.turn.x);
    let st = sin(pmap.turn.x);
    let w = p - vec3f(pmap.turn.z, pmap.size.w, pmap.turn.w);
    let local = vec3f(ct * w.x - st * w.z, w.y, st * w.x + ct * w.z);
    let ln = vec3f(ct * n.x - st * n.z, n.y, st * n.x + ct * n.z);
    var box = vec2f(local.x / (2.0 * pmap.size.x) + 0.5, 0.5 - local.y / (2.0 * pmap.size.y));
    let px = 1.0 / vec2f(textureDimensions(picture));
    // Walls: step in from the outline, about three frame pixels.
    let wall = 1.0 - smoothstep(0.35, 0.75, abs(ln.z));
    let uv = mix(pmap.uv.xy, pmap.uv.zw, box) - vec2f(ln.x, -ln.y) * px * 3.0 * wall;
    let c = textureSampleLevel(picture, sdf_sampler, clamp(uv, vec2f(0.0), vec2f(1.0)), 0.0);
    if (c.a < 0.02) { return vec4f(plain, 0.0); }
    // Display-encoded: back to linear light.
    let rgb = select(pow((c.rgb + 0.055) / 1.055, vec3f(2.4)), c.rgb / 12.92, c.rgb <= vec3f(0.04045));
    // The ink stage's lamps are set for near-black liquid: at full albedo
    // a bright picture burns to white.
    let cover = smoothstep(0.1, 0.6, c.a);
    return vec4f(mix(plain, rgb * PICTURE_GAIN, cover), cover);
}
// Five taps out along the normal: how much the form crowds this point.
fn sdf_occlusion(p: vec3f, n: vec3f) -> f32 {
    var occ = 0.0;
    var w = 1.0;
    let base = (vol.bmin.w * vol.mill_scale.y) * 1.5;
    for (var i = 1; i <= 5; i++) {
        let h = base * f32(i * i);
        occ += (h - sdf(p + n * h)) * w;
        w *= 0.6;
    }
    return clamp(1.0 - occ * 1.6 / (base * 6.0), 0.15, 1.0);
}

// Light through a film of index `n1`, `nm` thick, over a base of index
// `n2` (or a metal reflectance `base_f0`), per wavelength: the
// two-beam interference of the top and bottom reflections (Airy, one
// bounce), averaged over s and p.
fn film_reflectance(cos_i: f32, nm: f32, n1: f32, base_f0: vec3f) -> vec3f {
    let sin2_t = (1.0 - cos_i * cos_i) / (n1 * n1);
    let cos_t = sqrt(max(1.0 - sin2_t, 0.0));
    let r12s = (cos_i - n1 * cos_t) / (cos_i + n1 * cos_t);
    let r12p = (n1 * cos_i - cos_t) / (n1 * cos_i + cos_t);
    let r12 = 0.5 * (abs(r12s) + abs(r12p));
    let r23 = sqrt(clamp(base_f0, vec3f(0.0), vec3f(0.999)));
    let lambda = vec3f(650.0, 532.0, 450.0);
    let phase = 4.0 * PI * n1 * nm * cos_t / lambda;
    let num = r12 * r12 + r23 * r23 + 2.0 * r12 * r23 * cos(phase);
    let den = 1.0 + r12 * r12 * r23 * r23 + 2.0 * r12 * r23 * cos(phase);
    return clamp(num / den, vec3f(0.0), vec3f(1.0));
}

fn d_ggx(n_h: f32, a: f32) -> f32 {
    let a2 = a * a;
    let d = n_h * n_h * (a2 - 1.0) + 1.0;
    return a2 / (PI * d * d);
}

fn v_smith(n_v: f32, n_l: f32, a: f32) -> f32 {
    let k = a * 0.5;
    return 0.25 / ((n_v * (1.0 - k) + k) * (n_l * (1.0 - k) + k));
}

fn bumped(p: vec3f, n: vec3f) -> vec3f {
    if (vol.glass.z <= 0.0) { return n; }
    let g = noised(p * vol.glass.w).yzw + 0.5 * noised(p * vol.glass.w * 2.3 + 7.1).yzw;
    let t = g - n * dot(g, n);
    return normalize(n - t * vol.glass.z);
}

fn film_nm(p: vec3f) -> f32 {
    let t = vol.bmax.w;
    let swirl = noised(p * 2.2 + vec3f(0.0, -t * 0.35, t * 0.1)).x + 0.5 * noised(p * 5.1 + vec3f(t * 0.2, 0.0, 0.0)).x;
    // Thinner towards the top, like a draining film.
    return max(vol.film.y + vol.film.w * swirl - p.y * vol.film.w * 0.4, 20.0);
}

// Specular reflectance at this point and angle.
fn surface_fresnel(p: vec3f, f0: vec3f, v_h: f32) -> vec3f {
    if (vol.film.y > 0.0) {
        return film_reflectance(max(v_h, 1e-3), film_nm(p), vol.film.z, f0);
    }
    return f0 + (vec3f(1.0) - f0) * pow(1.0 - v_h, 5.0);
}

fn seam_light(p: vec3f) -> vec3f {
    if (vol.voronoi.z <= 0.0 || dot(vol.glow.rgb, vec3f(1.0)) <= 0.0) { return vec3f(0.0); }
    let seam = seam_distance(p, vol.voronoi.x);
    let g = 1.0 - smoothstep(vol.voronoi.y * 1.0, vol.voronoi.y * 3.5, seam);
    return vol.glow.rgb * g * g;
}

// The opaque surface under every spot and the environment.
fn shade(p: vec3f, n: vec3f, v: vec3f) -> vec3f {
    let pic = picture_albedo(p, n, vol.albedo_rough.rgb);
    let albedo = pic.rgb;
    let rough = clamp(vol.albedo_rough.w, 0.03, 1.0);
    let a = rough * rough;
    let metal = vol.film.x;
    let f0 = mix(vec3f(0.04), albedo, metal);
    let n_v = max(dot(n, v), 1e-4);
    let ao = sdf_occlusion(p, n);
    let sss = vol.sss.rgb * vol.sss.w * (1.0 - pic.a);
    var color = vec3f(0.0);
    for (var i = 0u; i < light_count(); i++) {
        let l = normalize(lights[i].pos.xyz - p);
        let n_l_raw = dot(n, l);
        let wrap = select(0.0, 0.5, vol.sss.w > 0.0);
        if (n_l_raw <= -wrap) { continue; }
        let radiance = spot_radiance(i, p, n, 12);
        if (dot(radiance, vec3f(1.0)) <= 0.0) { continue; }
        let n_l = max(n_l_raw, 0.0);
        let h = normalize(l + v);
        let n_h = max(dot(n, h), 0.0);
        let f = surface_fresnel(p, f0, max(dot(v, h), 0.0));
        let spec = f * d_ggx(n_h, a) * v_smith(n_v, max(n_l, 1e-3), a) * n_l;
        let kd = (vec3f(1.0) - f) * (1.0 - metal);
        let diffuse = kd * albedo / PI * n_l;
        // Wrapped light under the skin, tinted by the scattering colour.
        let under = kd * sss / PI * max((n_l_raw + wrap) / (1.0 + wrap), 0.0) * (1.0 - n_l * 0.5);
        color += (diffuse + spec + under) * radiance;
    }
    let r = reflect(-v, n);
    let fe = surface_fresnel(p, f0, n_v);
    let spec_env = select(env_brdf(f0, rough, n_v), fe * (1.0 - rough * 0.5), vol.film.y > 0.0);
    color += (vec3f(1.0) - spec_env) * (1.0 - metal) * (albedo + sss) * env_diffuse(n) * ao;
    // Horizon occlusion: reflections that dip into the form go dark.
    let horizon = clamp(1.0 + dot(r, n) * 1.5, 0.0, 1.0);
    color += env_specular(r, rough) * spec_env * ao * horizon * horizon;
    color += seam_light(p) + vol.emissive.rgb * lava_glow(p);
    if (vol.liquid.z > 0.0) {
        // Opaque water (behind glass): the caustics play on its body.
        color += vec3f(0.25, 0.6, 0.85) * (0.02 + 1.3 * caustic(p, vol.liquid.w)) * vol.liquid.z;
    }
    return color;
}

// Light through moving water: bright lines where warped waves cross, as
// on the bed of a pool.
fn caustic(p: vec3f, t: f32) -> f32 {
    var q = p.xz * 7.0 + vec2f(p.y * 2.0, -p.y * 1.5);
    var a = 0.0;
    for (var k = 0; k < 3; k++) {
        let fk = f32(k);
        q = vec2f(q.x + 0.7 * sin(q.y * 1.3 + t * 0.9 + fk), q.y + 0.7 * sin(q.x * 1.1 - t * 0.8 + fk * 1.7));
        a += abs(sin(q.x) * sin(q.y));
    }
    return pow(1.0 - clamp(a / 3.0, 0.0, 1.0), 6.0);
}

// Lava: a dark crust that cracks over the glow and drifts as it flows.
fn lava_glow(p: vec3f) -> f32 {
    if (vol.liquid.z >= 0.0) { return 1.0; }
    let t = vol.liquid.w;
    let n = noised(p * 9.0 + vec3f(0.0, -t * 0.25, t * 0.1)).x * 0.6 + noised(p * 23.0 - vec3f(t * 0.2)).x * 0.4;
    let crack = 1.0 - smoothstep(0.0, 0.18, abs(n));
    return mix(0.08, 1.4, crack) + 0.25 * smoothstep(0.2, 0.6, n);
}
"#;

const RENDER_SHADER: &str = r#"
struct BoxOut {
    @builtin(position) clip: vec4f,
    @location(0) world: vec3f,
};

fn box_corner(v: u32) -> vec3f {
    // 36 vertices: 12 triangles of the unit cube.
    let idx = array<u32, 36>(0u, 2u, 1u, 1u, 2u, 3u, 4u, 5u, 6u, 5u, 7u, 6u, 0u, 1u, 4u, 1u, 5u, 4u,
                             2u, 6u, 3u, 3u, 6u, 7u, 0u, 4u, 2u, 2u, 4u, 6u, 1u, 3u, 5u, 3u, 7u, 5u);
    let c = idx[v];
    let unit = vec3f(f32(c & 1u), f32((c >> 1u) & 1u), f32((c >> 2u) & 1u));
    return (vol.place * vec4f(mix(vol.bmin.xyz, vol.bmax.xyz, unit), 1.0)).xyz;
}

@vertex
fn vs_box(@builtin(vertex_index) v: u32) -> BoxOut {
    var out: BoxOut;
    out.world = box_corner(v);
    out.clip = frame.view_proj * vec4f(out.world, 1.0);
    return out;
}

struct SdfOut {
    @builtin(frag_depth) depth: f32,
    @location(0) color: vec4f,
    @location(1) norm_rough: vec4f,
    @location(2) velocity: vec2f,
};

fn finish(p: vec3f, n: vec3f, color: vec3f, rough: f32) -> SdfOut {
    // A stray non-finite sample must never reach the frame: TAA and bloom
    // would spread it into a black block.
    if (non_finite3(p) || non_finite3(n) || non_finite3(color)) { discard; }
    var out: SdfOut;
    let clip = frame.view_proj * vec4f(p, 1.0);
    let prev = frame.prev_view_proj * vec4f(p, 1.0);
    out.depth = clamp(clip.z / clip.w, 0.0, 1.0);
    out.color = vec4f(color, 1.0);
    out.norm_rough = vec4f(n, rough);
    out.velocity = (clip.xy / clip.w - prev.xy / prev.w) * vec2f(0.5, -0.5);
    return out;
}

@fragment
fn fs_opaque(in: BoxOut) -> SdfOut {
    let ro = frame.cam_pos.xyz;
    let rd = normalize(in.world - ro);
    let span = box_hit(ro, rd);
    if (span.x >= span.y) { discard; }
    let t = march(ro, rd, span.x, span.y, 192);
    if (t < 0.0) { discard; }
    let p = ro + rd * t;
    let n = bumped(p, sdf_normal(p));
    return finish(p, n, shade(p, n, -rd), vol.albedo_rough.w);
}

@group(2) @binding(0) var scene_tex: texture_2d<f32>;
@group(2) @binding(1) var scene_depth: texture_depth_2d;

fn screen_uv(p: vec3f) -> vec3f {
    let c = frame.view_proj * vec4f(p, 1.0);
    let ndc = c.xyz / c.w;
    return vec3f(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5, ndc.z);
}

fn fresnel_dielectric(cos_i: f32, eta: f32) -> f32 {
    let sin2_t = (1.0 - cos_i * cos_i) / (eta * eta);
    if (sin2_t >= 1.0) { return 1.0; }
    let cos_t = sqrt(1.0 - sin2_t);
    let rs = (cos_i - eta * cos_t) / (cos_i + eta * cos_t);
    let rp = (eta * cos_i - cos_t) / (eta * cos_i + cos_t);
    return 0.5 * (rs * rs + rp * rp);
}

// What lies along `dir` from `start` behind the glass: the lit frame where
// the ray lands on it (a screen-space estimate), the environment if off it.
// `blur` > 0 (frost, over a backdrop): four taps on a disk of that radius
// (uv), turned by `turn`, so each wavelength's taps fill in the others'.
fn refraction_reach(start: vec3f) -> f32 {
    let size = vec2f(textureDimensions(scene_tex));
    let s0 = screen_uv(start);
    let d0 = linear_depth(s0.z);
    let texel0 = clamp(vec2i(s0.xy * size), vec2i(0), vec2i(size) - 1);
    let scene0 = linear_depth(textureLoad(scene_depth, texel0, 0));
    // A liquid coats what is behind it: the bend shrinks to nothing as the
    // gap does, rather than reading the picture 10 cm off.
    let gap = scene0 - d0;
    let reach = select(clamp(gap, 0.1, 6.0), clamp(gap, 0.0, 6.0), vol.liquid.x > 0.5);
    return reach;
}

fn behind(start: vec3f, reach: f32, dir: vec3f, blur: f32, turn: f32) -> vec3f {
    let size = vec2f(textureDimensions(scene_tex));
    let landing = start + dir * reach;
    var s = screen_uv(landing);
    if (s.x < 0.0 || s.y < 0.0 || s.x > 1.0 || s.y > 1.0 || s.z <= 0.0) {
        // Over a backdrop picture the world behind is that picture: hold
        // its edge rather than show a sky that is not there.
        if (vol.glow.w > 0.5 && s.z > 0.0) {
            s = vec3f(clamp(s.xy, vec2f(0.0), vec2f(1.0)), s.z);
        } else {
            return env_specular(dir, 0.0);
        }
    }
    if (blur <= 0.0) {
        return textureSampleLevel(scene_tex, sdf_sampler, s.xy, 0.0).rgb;
    }
    let aspect = vec2f(size.y / size.x, 1.0);
    var sum = vec3f(0.0);
    for (var j = 0; j < 4; j++) {
        let a = turn + f32(j) * 2.39996;
        let r = blur * sqrt((f32(j) + 0.5) / 4.0);
        let uv = clamp(s.xy + vec2f(cos(a), sin(a)) * r * aspect, vec2f(0.0), vec2f(1.0));
        sum += textureSampleLevel(scene_tex, sdf_sampler, uv, 0.0).rgb;
    }
    return sum * 0.25;
}

// The world round the glass along `dir` from `p`. Over a backdrop that is
// the picture itself (a mirror-repeated screen-space look-up), so the
// reflections and bounced rays show the user's content; else the environment.
fn surround(p: vec3f, dir: vec3f, rough: f32) -> vec3f {
    if (vol.glow.w < 0.5) { return env_specular(dir, rough); }
    let s = screen_uv(p).xy + vec2f(dir.x, -dir.y) * 0.45;
    let m = 1.0 - abs(1.0 - fract(s * 0.5) * 2.0);
    return textureSampleLevel(scene_tex, sdf_sampler, m, 0.0).rgb * 0.85;
}

@fragment
fn fs_glass(in: BoxOut) -> SdfOut {
    let ro = frame.cam_pos.xyz;
    let rd = normalize(in.world - ro);
    let span = box_hit(ro, rd);
    if (span.x >= span.y) { discard; }
    let t = march(ro, rd, span.x, span.y, 192);
    if (t < 0.0) { discard; }
    // Refine the hit along the ray (secant on the field): the march lands
    // within a fraction of a voxel, which at grazing angles steps visibly.
    var th = t;
    for (var i = 0; i < 3; i++) {
        th += sdf(ro + rd * th) / max(abs(dot(rd, sdf_normal(ro + rd * th))), 0.25);
    }
    let p = ro + rd * th;
    let normal_w = select(1.2, vol.mill_scale.w, vol.mill_scale.w > 0.0);
    let n = bumped(p, sdf_normal_h(p, (vol.bmin.w * vol.mill_scale.y) * normal_w));
    let v = -rd;
    let n_v = max(dot(n, v), 1e-4);
    let ior = vol.glass.x;
    let rough = clamp(vol.albedo_rough.w, 0.02, 1.0);
    var reflectance = vec3f(fresnel_dielectric(n_v, ior));
    if (vol.film.y > 0.0) { reflectance = film_reflectance(n_v, film_nm(p), vol.film.z, vec3f(0.04)); }
    // Into the glass, along its interior to the far side.
    let into = refract(rd, n, 1.0 / ior);
    let vox = (vol.bmin.w * vol.mill_scale.y);
    var q = p - n * vox * 0.6;
    var travelled = 0.0;
    let inner_end = box_hit(q, into).y;
    for (var i = 0; i < 96; i++) {
        let d = -sdf(q);
        if (d < vox * 0.05 || travelled > inner_end) { break; }
        let step = max(d * 0.9, vox * 0.3);
        q += into * step;
        travelled += step;
    }
    // Snap the exit point onto the surface (the march stops within a step
    // of it), and read its normal over a wider span: neighbouring pixels
    // then leave through smoothly varying normals, not voxel-stepped ones.
    for (var i = 0; i < 3; i++) {
        let d = sdf(q);
        q -= sdf_normal(q) * d;
    }
    let n_out = sdf_normal_h(q, vox * max(1.6, vol.mill_scale.w));
    let absorb = exp(-vol.absorb.rgb * travelled);
    // Dispersion over seven wavelengths, red (k = 0) to violet (k = 6),
    // each weighted into rgb: a smooth rainbow at the edges rather than
    // three separate copies of what is behind.
    // Frost over a backdrop: a smooth blur of what lies behind.
    let frost = select(0.0, rough * 0.12, vol.glow.w > 0.5 && rough > 0.03);
    var through = vec3f(0.0);
    var weight = vec3f(0.0);
    // No dispersion: one wavelength stands for them all.
    // Exit depth is independent of wavelength. Avoid repeated dependent reads.
    let start = q + n_out * vox;
    let reach = refraction_reach(start);
    let samples = select(7, select(5, 3, vol.dims.x <= 96u), vol.mill.x > 0.0 && vol.dims.x < 144u);
    let waves = select(samples, 1, vol.glass.y == 0.0);
    for (var k = 0; k < waves; k++) {
        let f = select(f32(k) / f32(max(1,waves-1)), 0.5, waves == 1);
        let w = select(exp(-pow(vec3f(f) - vec3f(0.08, 0.5, 0.92), vec3f(2.0)) / 0.045), vec3f(1.0), waves == 1);
        let eta = ior + (f - 0.5) * 2.0 * vol.glass.y;
        var out_dir = refract(into, -n_out, eta);
        var seen: vec3f;
        if (dot(out_dir, out_dir) < 1e-6) {
            // Total internal reflection: follow a chromatic internal reflection glint
            // so curved crystal prisms and crown lenses flash with spectral fire.
            out_dir = reflect(into, -n_out);
            let tir_spec = 0.72 + 0.55 * cos(6.2831853 * (f + vec3f(0.0, 0.33, 0.67)));
            seen = surround(q, out_dir, rough * 0.65) * mix(vec3f(0.9), tir_spec, clamp(vol.glass.y * 12.0, 0.0, 0.75));
        } else {
            seen = behind(start, reach, out_dir, frost, f32(k) * 0.9);
        }
        through += seen * w;
        weight += w;
    }
    through /= max(weight, vec3f(1e-4));
    if (vol.liquid.z > 0.0) {
        // Water: the light through it gathers into moving caustics, and
        // the lamps' own light plays in it even over black.
        let c = caustic(q, vol.liquid.w);
        through = through * mix(1.0, 0.6 + 2.2 * c, vol.liquid.z) + vec3f(0.35, 0.62, 0.8) * (0.04 + 0.5 * c) * vol.liquid.z;
    }
    var spec = vec3f(0.0);
    var wrapped = vec3f(0.0);
    let a = rough * rough;
    let milky = vol.sss.w > 0.0;
    for (var i = 0u; i < light_count(); i++) {
        let l = normalize(lights[i].pos.xyz - p);
        let n_l = dot(n, l);
        if (n_l <= select(0.0, -0.5, milky)) { continue; }
        let radiance = spot_radiance(i, p, n, 4);
        wrapped += radiance * (n_l + 0.5) / 1.5;
        if (n_l <= 0.0) { continue; }
        let h = normalize(l + v);
        spec += reflectance * d_ggx(max(dot(n, h), 0.0), a) * v_smith(n_v, n_l, a) * n_l * radiance;
    }
    let horizon = clamp(1.0 + dot(reflect(rd, n), n) * 1.5, 0.0, 1.0);
    let mirrored = surround(p, reflect(rd, n), rough) * reflectance * horizon;
    // Ray-wave grazing optical diffraction sheen along dispersive glass rims.
    var wave_sheen = vec3f(0.0);
    if (vol.glass.y > 0.012) {
        let rim = pow(1.0 - n_v, 3.2);
        let phase = n_v * 5.2 + dot(p, vec3f(1.3, 1.7, 1.1));
        let rainbow = 0.5 + 0.5 * cos(phase + vec3f(0.0, 2.094, 4.188));
        wave_sheen = rainbow * rim * clamp(vol.glass.y * 5.5, 0.0, 0.55) * (0.28 + 0.72 * length(mirrored));
    }
    // A liquid's colour is its absorption; glass also takes its tint.
    let tint = select(vol.albedo_rough.rgb, vec3f(1.0), vol.liquid.x > 0.5);
    var color = through * absorb * tint * (vec3f(1.0) - reflectance) + mirrored + spec + wave_sheen + vol.emissive.rgb;
    // A milky liquid scatters light inside it: what the absorption takes
    // from the light behind comes back as its own colour, lit (wrapped)
    // by the lamps and the room. Thin coats stay clear, thick runs glow.
    if (milky) {
        let cloud = 1.0 - dot(absorb, vec3f(1.0 / 3.0));
        color += vol.sss.rgb * vol.sss.w * cloud * (vec3f(1.0) - reflectance) * (wrapped / PI + env_diffuse(n));
    }
    // Reactive for temporal AA (roughness + 2): animated glass sparkles
    // somewhere new each frame and must not be averaged away.
    var out = finish(p, n, color, rough);
    out.norm_rough.w += 2.0;
    return out;
}
"#;

const COARSE_SHADER: &str = r#"
@group(0) @binding(0) var fine: texture_3d<f32>;
@group(0) @binding(1) var coarse: texture_storage_3d<FORMAT, write>;

@compute @workgroup_size(4, 4, 4)
fn coarse_build(@builtin(global_invocation_id) id: vec3u) {
    let cd = textureDimensions(coarse);
    if (any(id >= cd)) { return; }
    let fd = vec3i(textureDimensions(fine)) - 1;
    let lo = vec3i(id) * 8 - 1;
    var m = 1e9;
    for (var z = 0; z < 10; z++) {
        for (var y = 0; y < 10; y++) {
            for (var x = 0; x < 10; x++) {
                m = min(m, textureLoad(fine, clamp(lo + vec3i(x, y, z), vec3i(0), fd), 0).r);
            }
        }
    }
    textureStore(coarse, id, vec4f(m));
}
"#;

const SHADOW_SHADER: &str = r#"
struct LightView { view_proj: mat4x4f, pos: vec4f };
@group(0) @binding(0) var<uniform> light: LightView;

struct BoxOut {
    @builtin(position) clip: vec4f,
    @location(0) world: vec3f,
};

@vertex
fn vs_shadow_box(@builtin(vertex_index) v: u32) -> BoxOut {
    let idx = array<u32, 36>(0u, 2u, 1u, 1u, 2u, 3u, 4u, 5u, 6u, 5u, 7u, 6u, 0u, 1u, 4u, 1u, 5u, 4u,
                             2u, 6u, 3u, 3u, 6u, 7u, 0u, 4u, 2u, 2u, 4u, 6u, 1u, 3u, 5u, 3u, 7u, 5u);
    let c = idx[v];
    let unit = vec3f(f32(c & 1u), f32((c >> 1u) & 1u), f32((c >> 2u) & 1u));
    var out: BoxOut;
    out.world = (vol.place * vec4f(mix(vol.bmin.xyz, vol.bmax.xyz, unit), 1.0)).xyz;
    out.clip = light.view_proj * vec4f(out.world, 1.0);
    return out;
}

@fragment
fn fs_shadow(in: BoxOut) -> @builtin(frag_depth) f32 {
    let ro = light.pos.xyz;
    let rd = normalize(in.world - ro);
    let span = box_hit(ro, rd);
    if (span.x >= span.y) { discard; }
    // Coarse: a shadow edge needs a voxel, not the secant-refined hit.
    var t = span.x;
    var hit = false;
    let vox = (vol.bmin.w * vol.mill_scale.y);
    for (var i = 0; i < 64; i++) {
        let skip = skip_brick(ro, rd, t);
        if (skip > 0.0) {
            t = skip;
            if (t > span.y) { break; }
            continue;
        }
        let d = sdf(ro + rd * t);
        if (d < vox * 0.5) { hit = true; break; }
        t += max(d, vox * 0.75);
        if (t > span.y) { break; }
    }
    if (!hit) { discard; }
    // A voxel past the surface: the bias a rasterised caster gets.
    let c = light.view_proj * vec4f(ro + rd * (t + (vol.bmin.w * vol.mill_scale.y) * 0.75), 1.0);
    return clamp(c.z / c.w, 0.0, 1.0);
}
"#;

/// The storage format the build pass writes.
fn volume_format(device: &wgpu::Device, adapter_r16: bool) -> wgpu::TextureFormat {
    if adapter_r16 && device.features().contains(wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES) {
        wgpu::TextureFormat::R16Float
    } else {
        wgpu::TextureFormat::Rgba16Float
    }
}

fn wgsl_format(format: wgpu::TextureFormat) -> &'static str {
    if format == wgpu::TextureFormat::R16Float { "r16float" } else { "rgba16float" }
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct VoxelizeUniforms {
    model: Mat4,
    params: [f32; 4],
    /// Triangles, parts (0/1: one), _, _.
    counts: [u32; 4],
    /// Each part's first triangle (up to 32): a part's inside is its own
    /// parity bit, so overlapping closed parts union instead of cancelling.
    parts: [[u32; 4]; 8],
}

/// Up to 32 part starts (triangle offsets, ascending, first 0). More parts
/// group into 32 runs of neighbours; 0 or 1 part is the whole mesh.
fn part_slots(parts: &[u32], triangles: u32) -> ([[u32; 4]; 8], u32) {
    let mut starts: Vec<u32> = parts.iter().copied().filter(|&t| t < triangles).collect();
    starts.sort_unstable();
    starts.dedup();
    if starts.first() != Some(&0) {
        starts.insert(0, 0);
    }
    if starts.len() > 32 {
        let n = starts.len();
        starts = (0..32).map(|k| starts[k * n / 32]).collect();
    }
    let mut slots = [[0u32; 4]; 8];
    for (k, &t) in starts.iter().enumerate() {
        slots[k / 4][k % 4] = t;
    }
    (slots, starts.len() as u32)
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct LightView {
    view_proj: Mat4,
    pos: [f32; 4],
}

/// One sculpted volume: its grid, the sources it is built from and the
/// bind group the passes read it through.
pub(crate) struct SdfVolume {
    pub(super) place: Mat4,
    pub(crate) dims: [u32; 3],
    pub(crate) format: wgpu::TextureFormat,
    pub(crate) texture: wgpu::Texture,
    pub(crate) view: wgpu::TextureView,
    uniforms: wgpu::Buffer,
    forms: wgpu::Buffer,
    mesh_field: wgpu::Buffer,
    mesh_parity: wgpu::Buffer,
    depth: wgpu::Texture,
    build: wgpu::ComputePipeline,
    build_group: wgpu::BindGroup,
    coarse_pipeline: wgpu::ComputePipeline,
    coarse_group: wgpu::BindGroup,
    /// Build the coarse map of empty bricks after the grid, and let the
    /// marches skip them (big, mostly empty volumes: a liquid's).
    pub(crate) coarse: bool,
    vox_layout: wgpu::BindGroupLayout,
    vox_clear: wgpu::ComputePipeline,
    vox_splat: wgpu::ComputePipeline,
    vox_resolve: wgpu::ComputePipeline,
    liquid_splat: wgpu::ComputePipeline,
    liquid_resolve: wgpu::ComputePipeline,
    pub(crate) group: wgpu::BindGroup,
    has_mesh: bool,
    stage_contact: bool,
    /// Per voxelize pass in a frame (a stage's meshes, or one model, or a
    /// liquid's particles): the source it bound (vertices, indices), its
    /// parameters and bind group, kept while the source is the same.
    vox_slots: Vec<(wgpu::Buffer, wgpu::Buffer, wgpu::Buffer, wgpu::BindGroup)>,
    desc: Option<SdfDesc>,
    /// Drawn over a backdrop picture (`backdrop.rs`): rays that leave the
    /// screen take the picture's edge, not the environment.
    pub(crate) over_backdrop: bool,
    /// A poured liquid's surface: tinted once (by its absorption alone),
    /// and what is behind it read from just past the skin it coats.
    pub(crate) liquid: bool,
    /// Above 0: the field is a cavity (`cavity.rs`) and draws as its wall,
    /// this thick (m).
    pub(crate) hollow: f32,
    /// Glass shading normal's gradient width in voxels (0: the presets' 1.2).
    /// A fine model grid needs a wider one: trilinear filtering's few bits
    /// of fraction ripple a narrow gradient at the voxel rate.
    pub(crate) normal_voxels: f32,
    /// A liquid's light: > 0 water caustics this strong, < 0 lava (a
    /// cooling crust over its glow); and the clock they move by (s).
    pub(crate) caustics: f32,
    pub(crate) caustic_time: f32,
    /// Where a logo's picture lies on its slab (`logo.rs` writes it; all
    /// zero = none): the drawn box's frame uv, half extents and lift, turn.
    picture_map: wgpu::Buffer,
}

/// The passes every volume draws through (one set per forge).
pub(crate) struct SdfPasses {
    pub(crate) volume_layout: wgpu::BindGroupLayout,
    /// Bound where a volume shows no picture of its own.
    no_picture: wgpu::TextureView,
    pub(crate) scene_layout: wgpu::BindGroupLayout,
    pub(crate) light_layout: wgpu::BindGroupLayout,
    opaque: wgpu::RenderPipeline,
    glass: wgpu::RenderPipeline,
    shadow: wgpu::RenderPipeline,
    sampler: wgpu::Sampler,
    light_views: Vec<wgpu::Buffer>,
    light_groups: Vec<wgpu::BindGroup>,
    /// The lit frame and depth before the glass, for refraction.
    scene_copy: Option<(u32, u32, wgpu::Texture, wgpu::Texture, wgpu::BindGroup)>,
}

fn storage_entry(binding: u32, read_only: bool) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::COMPUTE,
        ty: wgpu::BindingType::Buffer {
            ty: wgpu::BufferBindingType::Storage { read_only },
            has_dynamic_offset: false,
            min_binding_size: None,
        },
        count: None,
    }
}

impl SdfPasses {
    pub(crate) fn new(device: &wgpu::Device, lit_layout: &wgpu::BindGroupLayout) -> Self {
        // Compute too: caustics march the volumes (caustics.rs).
        let stages = wgpu::ShaderStages::VERTEX | wgpu::ShaderStages::FRAGMENT | wgpu::ShaderStages::COMPUTE;
        let volume_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge SDF Volume"),
            entries: &[
                super::uniform_layout_entry(0, stages),
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: stages,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D3,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: stages,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
                // A logo slab's own picture and where it lies on the slab.
                wgpu::BindGroupLayoutEntry {
                    binding: 3,
                    visibility: stages,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                super::uniform_layout_entry(4, stages),
            ],
        });
        let scene_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge SDF Scene Copy"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Depth,
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
            ],
        });
        let light_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge SDF Light View"),
            entries: &[super::uniform_layout_entry(0, stages)],
        });
        let module = |label: &str, body: String| {
            device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some(label), source: wgpu::ShaderSource::Wgsl(body.into()) })
        };
        let render_src = format!("{FRAME_PRELUDE}{LIGHT_FNS}{VOLUME_STRUCT}{NOISE_WGSL}{MARCH_WGSL}{SHADE_WGSL}{RENDER_SHADER}");
        let render_module = module("Forge SDF Render", render_src);
        let shadow_module = module("Forge SDF Shadow", format!("{VOLUME_STRUCT}{MARCH_WGSL}{SHADOW_SHADER}"));
        let targets = [
            Some(wgpu::ColorTargetState { format: HDR_FORMAT, blend: None, write_mask: wgpu::ColorWrites::ALL }),
            Some(wgpu::ColorTargetState { format: NORMAL_FORMAT, blend: None, write_mask: wgpu::ColorWrites::ALL }),
            Some(wgpu::ColorTargetState { format: VELOCITY_FORMAT, blend: None, write_mask: wgpu::ColorWrites::ALL }),
        ];
        let depth = |bias| {
            Some(wgpu::DepthStencilState {
                format: DEPTH_FORMAT,
                depth_write_enabled: Some(true),
                depth_compare: Some(wgpu::CompareFunction::Less),
                stencil: Default::default(),
                bias,
            })
        };
        let layout = |groups: &[Option<&wgpu::BindGroupLayout>]| {
            device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: None, bind_group_layouts: groups, immediate_size: 0 })
        };
        let opaque_layout = layout(&[Some(lit_layout), Some(&volume_layout)]);
        let glass_layout = layout(&[Some(lit_layout), Some(&volume_layout), Some(&scene_layout)]);
        let back_faces = wgpu::PrimitiveState { cull_mode: Some(wgpu::Face::Front), ..Default::default() };
        let pipeline = |label: &str, layout: &wgpu::PipelineLayout, entry: &str| {
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some(label),
                layout: Some(layout),
                vertex: wgpu::VertexState { module: &render_module, entry_point: Some("vs_box"), compilation_options: Default::default(), buffers: &[] },
                primitive: back_faces,
                depth_stencil: depth(Default::default()),
                multisample: Default::default(),
                fragment: Some(wgpu::FragmentState {
                    module: &render_module,
                    entry_point: Some(entry),
                    compilation_options: Default::default(),
                    targets: &targets,
                }),
                multiview_mask: None,
                cache: None,
            })
        };
        let opaque = pipeline("Forge SDF Opaque", &opaque_layout, "fs_opaque");
        let glass = pipeline("Forge SDF Glass", &glass_layout, "fs_glass");
        let shadow_layout = layout(&[Some(&light_layout), Some(&volume_layout)]);
        let shadow = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Forge SDF Shadow"),
            layout: Some(&shadow_layout),
            vertex: wgpu::VertexState { module: &shadow_module, entry_point: Some("vs_shadow_box"), compilation_options: Default::default(), buffers: &[] },
            primitive: back_faces,
            depth_stencil: depth(Default::default()),
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState { module: &shadow_module, entry_point: Some("fs_shadow"), compilation_options: Default::default(), targets: &[] }),
            multiview_mask: None,
            cache: None,
        });
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("Forge SDF Sampler"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            address_mode_w: wgpu::AddressMode::ClampToEdge,
            ..Default::default()
        });
        let light_views: Vec<wgpu::Buffer> = (0..super::MAX_SHADOWED)
            .map(|_| {
                device.create_buffer(&wgpu::BufferDescriptor {
                    label: Some("Forge SDF Light View"),
                    size: std::mem::size_of::<LightView>() as u64,
                    usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                    mapped_at_creation: false,
                })
            })
            .collect();
        let light_groups = light_views
            .iter()
            .map(|buffer| {
                device.create_bind_group(&wgpu::BindGroupDescriptor {
                    label: None,
                    layout: &light_layout,
                    entries: &[wgpu::BindGroupEntry { binding: 0, resource: buffer.as_entire_binding() }],
                })
            })
            .collect();
        let no_picture = device
            .create_texture(&wgpu::TextureDescriptor {
                label: Some("Forge SDF No Picture"),
                size: wgpu::Extent3d { width: 1, height: 1, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba8Unorm,
                usage: wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            })
            .create_view(&Default::default());
        Self { volume_layout, scene_layout, light_layout, opaque, glass, shadow, sampler, no_picture, light_views, light_groups, scene_copy: None }
    }

    /// The shadow-casting lights' views, for `draw_shadow` (one per layer).
    pub(crate) fn write_lights(&self, queue: &wgpu::Queue, lights: &[super::SpotLight]) {
        for light in super::pack_lights(lights).iter().filter(|light| light.pos[3] >= 0.0) {
            let layer = light.pos[3] as usize;
            let view = LightView { view_proj: light.view_proj, pos: [light.pos[0], light.pos[1], light.pos[2], 1.0] };
            queue.write_buffer(&self.light_views[layer], 0, bytemuck::bytes_of(&view));
        }
    }

    /// Group 0 of a shadow draw from layer `layer`'s light (after `write_lights`).
    pub(crate) fn light_group(&self, layer: usize) -> &wgpu::BindGroup {
        &self.light_groups[layer]
    }

    /// GPU bytes of the copied lit frame and depth.
    pub(crate) fn memory_bytes(&self) -> u64 {
        self.scene_copy.as_ref().map_or(0, |(_, _, color, depth, _)| super::mpm_solver::texture_bytes(color) + super::mpm_solver::texture_bytes(depth))
    }

    /// The copied lit frame and depth (after `copy_scene`).
    pub(crate) fn scene_group(&self) -> Option<&wgpu::BindGroup> {
        self.scene_copy.as_ref().map(|(.., group)| group)
    }

    /// Into an open shadow pass for `layer`.
    pub(crate) fn draw_shadow(&self, pass: &mut wgpu::RenderPass, layer: usize, volume: &SdfVolume) {
        pass.set_pipeline(&self.shadow);
        pass.set_bind_group(0, &self.light_groups[layer], &[]);
        pass.set_bind_group(1, &volume.group, &[]);
        pass.draw(0..36, 0..1);
    }

    /// Into the open G-buffer pass (group 0 already the lit frame).
    pub(crate) fn draw_opaque(&self, pass: &mut wgpu::RenderPass, lit_group: &wgpu::BindGroup, volume: &SdfVolume) {
        pass.set_pipeline(&self.opaque);
        pass.set_bind_group(0, lit_group, &[]);
        pass.set_bind_group(1, &volume.group, &[]);
        pass.draw(0..36, 0..1);
    }

    /// Copy the lit frame and depth for the glass to look through.
    pub(crate) fn copy_scene(&mut self, device: &wgpu::Device, encoder: &mut wgpu::CommandEncoder, targets: &FrameTargets) {
        let (w, h) = (targets.width, targets.height);
        if self.scene_copy.as_ref().is_none_or(|(cw, ch, ..)| *cw != w || *ch != h) {
            let make = |label, format| {
                device.create_texture(&wgpu::TextureDescriptor {
                    label: Some(label),
                    size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format,
                    usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
                    view_formats: &[],
                })
            };
            let color = make("Forge SDF Scene Copy", HDR_FORMAT);
            let depth = make("Forge SDF Depth Copy", DEPTH_FORMAT);
            let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("Forge SDF Scene Copy"),
                layout: &self.scene_layout,
                entries: &[
                    wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(&color.create_view(&Default::default())) },
                    wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&depth.create_view(&Default::default())) },
                ],
            });
            self.scene_copy = Some((w, h, color, depth, group));
        }
        let (_, _, color, depth, _) = self.scene_copy.as_ref().unwrap();
        let size = wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 };
        encoder.copy_texture_to_texture(targets.hdr_color.0.as_image_copy(), color.as_image_copy(), size);
        encoder.copy_texture_to_texture(targets.depth.0.as_image_copy(), depth.as_image_copy(), size);
    }

    /// Into an open G-buffer pass after `copy_scene`.
    pub(crate) fn draw_glass(&self, pass: &mut wgpu::RenderPass, lit_group: &wgpu::BindGroup, volume: &SdfVolume) {
        let Some((.., group)) = self.scene_copy.as_ref() else { return };
        pass.set_pipeline(&self.glass);
        pass.set_bind_group(0, lit_group, &[]);
        pass.set_bind_group(1, &volume.group, &[]);
        pass.set_bind_group(2, group, &[]);
        pass.draw(0..36, 0..1);
    }
}

impl SdfVolume {
    /// A grid of `dims` voxels; R16Float when `adapter_r16` (the adapter can
    /// write it as storage), Rgba16Float otherwise.
    pub(crate) fn new(device: &wgpu::Device, passes: &SdfPasses, dims: [u32; 3], adapter_r16: bool) -> Self {
        let format = volume_format(device, adapter_r16);
        let texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Forge SDF Volume"),
            size: wgpu::Extent3d { width: dims[0], height: dims[1], depth_or_array_layers: dims[2] },
            // Mip 3: the coarse map of empty bricks (levels 1-2 unused).
            mip_level_count: 4,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D3,
            format,
            usage: wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
        });
        let view = texture.create_view(&Default::default());
        let mip = |level| texture.create_view(&wgpu::TextureViewDescriptor { base_mip_level: level, mip_level_count: Some(1), ..Default::default() });
        let (store_view, coarse_view) = (mip(0), mip(3));
        let buffer = |label, size: u64, usage| {
            device.create_buffer(&wgpu::BufferDescriptor { label: Some(label), size, usage: usage | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false })
        };
        let voxels = (dims[0] * dims[1] * dims[2]) as u64;
        let uniforms = buffer("Forge SDF Uniforms", std::mem::size_of::<VolumeUniforms>() as u64, wgpu::BufferUsages::UNIFORM);
        let picture_map = buffer("Forge SDF Picture Map", PICTURE_MAP_BYTES, wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::STORAGE);
        let forms = buffer("Forge SDF Forms", (std::mem::size_of::<GpuForm>() * MAX_FORMS) as u64, wgpu::BufferUsages::STORAGE);
        let mesh_field = buffer("Forge SDF Mesh Field", voxels * 4, wgpu::BufferUsages::STORAGE);
        let mesh_parity = buffer("Forge SDF Mesh Parity", voxels * 4, wgpu::BufferUsages::STORAGE);
        let depth = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Forge SDF Depth Source"),
            size: wgpu::Extent3d { width: 2, height: 2, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::R32Float,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        });
        let build_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge SDF Build"),
            entries: &[
                super::uniform_layout_entry(0, wgpu::ShaderStages::COMPUTE),
                storage_entry(1, true),
                storage_entry(2, true),
                wgpu::BindGroupLayoutEntry {
                    binding: 3,
                    visibility: wgpu::ShaderStages::COMPUTE,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: false },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 4,
                    visibility: wgpu::ShaderStages::COMPUTE,
                    ty: wgpu::BindingType::StorageTexture {
                        access: wgpu::StorageTextureAccess::WriteOnly,
                        format,
                        view_dimension: wgpu::TextureViewDimension::D3,
                    },
                    count: None,
                },
            ],
        });
        let build_src = format!("{VOLUME_STRUCT}{NOISE_WGSL}{MILL_CORE}{}", BUILD_SHADER.replace("FORMAT", wgsl_format(format)));
        let build_module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("Forge SDF Build"), source: wgpu::ShaderSource::Wgsl(build_src.into()) });
        let compute = |layout: &wgpu::BindGroupLayout, module: &wgpu::ShaderModule, entry: &str| {
            let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: None, bind_group_layouts: &[Some(layout)], immediate_size: 0 });
            device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: Some(entry),
                layout: Some(&pipeline_layout),
                module,
                entry_point: Some(entry),
                compilation_options: Default::default(),
                cache: None,
            })
        };
        let build = compute(&build_layout, &build_module, "build");
        let coarse_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge SDF Coarse"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::COMPUTE,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: false },
                        view_dimension: wgpu::TextureViewDimension::D3,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::COMPUTE,
                    ty: wgpu::BindingType::StorageTexture { access: wgpu::StorageTextureAccess::WriteOnly, format, view_dimension: wgpu::TextureViewDimension::D3 },
                    count: None,
                },
            ],
        });
        let coarse_module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Forge SDF Coarse"),
            source: wgpu::ShaderSource::Wgsl(COARSE_SHADER.replace("FORMAT", wgsl_format(format)).into()),
        });
        let coarse_pipeline = compute(&coarse_layout, &coarse_module, "coarse_build");
        let coarse_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Forge SDF Coarse"),
            layout: &coarse_layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(&store_view) },
                wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&coarse_view) },
            ],
        });
        let vox_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge SDF Voxelize"),
            entries: &[
                super::uniform_layout_entry(0, wgpu::ShaderStages::COMPUTE),
                super::uniform_layout_entry(1, wgpu::ShaderStages::COMPUTE),
                storage_entry(2, true),
                storage_entry(3, true),
                storage_entry(4, false),
                storage_entry(5, false),
            ],
        });
        let vox_module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Forge SDF Voxelize"),
            source: wgpu::ShaderSource::Wgsl(format!("{VOLUME_STRUCT}{VOXELIZE_SHADER}").into()),
        });
        Self {
            over_backdrop: false,
            liquid: false,
            hollow: 0.0,
            normal_voxels: 0.0,
            caustics: 0.0,
            caustic_time: 0.0,
            dims,
            format,
            build_group: device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: None,
                layout: &build_layout,
                entries: &[
                    wgpu::BindGroupEntry { binding: 0, resource: uniforms.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 1, resource: forms.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 2, resource: mesh_field.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::TextureView(&depth.create_view(&Default::default())) },
                    wgpu::BindGroupEntry { binding: 4, resource: wgpu::BindingResource::TextureView(&store_view) },
                ],
            }),
            group: device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("Forge SDF Volume"),
                layout: &passes.volume_layout,
                entries: &[
                    wgpu::BindGroupEntry { binding: 0, resource: uniforms.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&view) },
                    wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::Sampler(&passes.sampler) },
                    wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::TextureView(&passes.no_picture) },
                    wgpu::BindGroupEntry { binding: 4, resource: picture_map.as_entire_binding() },
                ],
            }),
            picture_map,
            vox_clear: compute(&vox_layout, &vox_module, "clear"),
            vox_splat: compute(&vox_layout, &vox_module, "splat"),
            vox_resolve: compute(&vox_layout, &vox_module, "resolve"),
            liquid_splat: compute(&vox_layout, &vox_module, "liquid_splat"),
            liquid_resolve: compute(&vox_layout, &vox_module, "liquid_resolve"),
            vox_layout,
            build,
            coarse_pipeline,
            coarse_group,
            coarse: false,
            texture,
            view,
            uniforms,
            forms,
            mesh_field,
            mesh_parity,
            depth,
            has_mesh: false,
            stage_contact: false,
            vox_slots: Vec::new(),
            place: super::camera::IDENTITY,
            desc: None,
        }
    }

    /// The voxel edge (m) for bounds `min..max`: the grid is isotropic, so
    /// the largest axis sets it.
    pub(crate) fn voxel_size(&self, min: Vec3, max: Vec3) -> f32 {
        (0..3).map(|k| (max[k] - min[k]) / self.dims[k] as f32).fold(0.0, f32::max)
    }

    /// A live depth frame (`width * height` metres, 0 = none) for
    /// `DepthSource`. Re-made when its size changes.
    pub(crate) fn set_depth(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, width: u32, height: u32, depth: &[f32]) {
        let size = self.depth.size();
        if size.width != width || size.height != height {
            self.depth = device.create_texture(&wgpu::TextureDescriptor {
                label: Some("Forge SDF Depth Source"),
                size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::R32Float,
                usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
                view_formats: &[],
            });
            self.rebind_build(device);
        }
        queue.write_texture(
            self.depth.as_image_copy(),
            bytemuck::cast_slice(&depth[..(width * height) as usize]),
            wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(width * 4), rows_per_image: None },
            wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
        );
    }

    fn rebind_build(&mut self, device: &wgpu::Device) {
        let layout = self.build.get_bind_group_layout(0);
        self.build_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: None,
            layout: &layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: self.uniforms.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: self.forms.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 2, resource: self.mesh_field.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::TextureView(&self.depth.create_view(&Default::default())) },
                wgpu::BindGroupEntry {
                    binding: 4,
                    resource: wgpu::BindingResource::TextureView(&self.texture.create_view(&wgpu::TextureViewDescriptor { mip_level_count: Some(1), ..Default::default() })),
                },
            ],
        });
    }

    /// Upload this frame's description.
    pub(crate) fn update(&mut self, queue: &wgpu::Queue, desc: &SdfDesc) {
        let vox = self.voxel_size(desc.min, desc.max);
        // Isotropic voxels: grow the bounds to the grid.
        let center: Vec3 = std::array::from_fn(|k| (desc.min[k] + desc.max[k]) * 0.5);
        let half: Vec3 = std::array::from_fn(|k| self.dims[k] as f32 * vox * 0.5);
        let (min, max): (Vec3, Vec3) = (std::array::from_fn(|k| center[k] - half[k]), std::array::from_fn(|k| center[k] + half[k]));
        let s = desc.sculpt;
        let l = desc.look;
        let forms: Vec<GpuForm> = desc.forms.iter().take(MAX_FORMS).map(GpuForm::new).collect();
        if !forms.is_empty() {
            queue.write_buffer(&self.forms, 0, bytemuck::cast_slice(&forms));
        }
        let (world_to_sensor, sensor, depth_on, depth_thick) = match desc.depth {
            Some(d) => (inverse(&d.sensor_to_world), [(d.lens.fov_x * 0.5).tan(), (d.lens.fov_y * 0.5).tan(), d.lens.near, d.lens.far], 1.0, d.thickness),
            None => (super::camera::IDENTITY, [1.0, 1.0, 0.1, 10.0], 0.0, 0.0),
        };
        let uniforms = VolumeUniforms {
            bmin: [min[0], min[1], min[2], vox],
            bmax: [max[0], max[1], max[2], desc.time],
            dims: [self.dims[0], self.dims[1], self.dims[2], forms.len() as u32],
            warp: [s.curl, s.curl_frequency, s.curl_speed, s.erosion],
            mill: s.mill,
            gyroid: [s.gyroid_cell, s.gyroid_thickness, s.gyroid, s.erosion_frequency],
            voronoi: [s.voronoi_cell, s.voronoi_gap, s.voronoi, s.shell],
            extra: [s.merge, if self.stage_contact { 2.0 } else if self.has_mesh { 1.0 } else { 0.0 }, depth_on, depth_thick],
            world_to_sensor,
            sensor,
            albedo_rough: [l.albedo[0], l.albedo[1], l.albedo[2], l.roughness],
            film: [l.metallic, l.film_nm, l.film_ior, l.film_swirl],
            sss: [l.subsurface[0], l.subsurface[1], l.subsurface[2], l.subsurface_amount],
            glass: [l.ior, l.dispersion, l.bump, l.bump_frequency],
            absorb: [l.absorption[0], l.absorption[1], l.absorption[2], if l.glass { 1.0 } else { 0.0 }],
            glow: [l.seam_glow[0], l.seam_glow[1], l.seam_glow[2], if self.over_backdrop { 1.0 } else { 0.0 }],
            emissive: [l.emissive[0], l.emissive[1], l.emissive[2], if self.coarse { 1.0 } else { 0.0 }],
            liquid: [if self.liquid { 1.0 } else { 0.0 }, self.hollow, self.caustics, self.caustic_time % 600.0],
            mill_scale: [s.mill_scale, self.place[1][1], s.mill_loop_period, self.normal_voxels],
            place: self.place,
            unplace: inverse(&self.place),
        };
        queue.write_buffer(&self.uniforms, 0, bytemuck::bytes_of(&uniforms));
        // Keep the request as the cache key. The isotropic GPU box can expand
        // a shorter axis and round its endpoints even for a stationary field.
        self.desc = Some(desc.clone());
    }

    pub(crate) fn uniforms_buffer(&self) -> &wgpu::Buffer {
        &self.uniforms
    }

    pub(crate) fn desc(&self) -> Option<&SdfDesc> {
        self.desc.as_ref()
    }

    /// Rebuild the grid (every frame the forms move).
    pub(crate) fn encode_build(&self, encoder: &mut wgpu::CommandEncoder) {
        let slot = crate::pass_timing::slot("matter-sdf-build");
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Forge SDF Build"), timestamp_writes: crate::pass_timing::compute_writes(&slot) });
        pass.set_pipeline(&self.build);
        pass.set_bind_group(0, &self.build_group, &[]);
        pass.dispatch_workgroups(self.dims[0].div_ceil(4), self.dims[1].div_ceil(4), self.dims[2].div_ceil(4));
        if self.coarse {
            pass.set_pipeline(&self.coarse_pipeline);
            pass.set_bind_group(0, &self.coarse_group, &[]);
            let c = self.dims.map(|d| (d >> 3).max(1));
            pass.dispatch_workgroups(c[0].div_ceil(4), c[1].div_ceil(4), c[2].div_ceil(4));
        }
    }

    /// Voxelize a mesh (the core's model vertex layout, u32 indices; both
    /// buffers need STORAGE) placed by `model` into the mesh source. A
    /// closed mesh is signed by parity; `shell > 0` treats it as an open
    /// surface that thick. Call `update` first (it sets the grid bounds),
    /// then again after (it marks the mesh present).
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn encode_voxelize(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        vertices: &wgpu::Buffer,
        indices: &wgpu::Buffer,
        index_count: u32,
        model: Mat4,
        shell: f32,
        parts: &[u32],
    ) {
        self.voxelize_part(device, queue, encoder, 0, vertices, indices, index_count, model, shell, parts, true, true);
    }

    /// Mark the stage's contact shells present before the `update` that
    /// precedes `stage_shells`, so that one upload carries them.
    pub(crate) fn mark_stage_contact(&mut self) {
        self.stage_contact = true;
        self.has_mesh = true;
    }

    /// Mark a mesh source present (a liquid's field) before its `update`.
    pub(crate) fn mark_mesh(&mut self) {
        self.has_mesh = true;
    }

    /// Accumulate unsigned triangle distances in one field. Resolve the shell
    /// once after the last mesh so overlapping pieces never cancel by parity.
    pub(crate) fn stage_shells(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, encoder: &mut wgpu::CommandEncoder,
        meshes: &[(&super::gbuffer::GpuMesh, Mat4)]) {
        // Stage geometry is already in world space. Warp the preset forms only.
        self.stage_contact = true;
        for (i, (mesh, model)) in meshes.iter().enumerate() {
            self.voxelize_part(device, queue, encoder, i, &mesh.vertices, &mesh.indices, mesh.index_count,
                *model, 0.027, &[], i == 0, i + 1 == meshes.len());
        }
        // A stage that lost meshes lets their buffers go.
        self.vox_slots.truncate(meshes.len());
    }

    /// Voxelize pass `slot`'s bind group, its parameters uploaded: made
    /// once per source, not every pass.
    fn vox_slot(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, slot: usize, vertices: &wgpu::Buffer, indices: &wgpu::Buffer, params: &VoxelizeUniforms) -> wgpu::BindGroup {
        let fresh = self.vox_slots.get(slot).is_none_or(|(v, i, ..)| v != vertices || i != indices);
        if fresh {
            super::mpm_solver::note_made();
            let uniforms = device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("Forge SDF Voxelize"),
                size: std::mem::size_of::<VoxelizeUniforms>() as u64,
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            });
            let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("Forge SDF Voxelize"),
                layout: &self.vox_layout,
                entries: &[
                    wgpu::BindGroupEntry { binding: 0, resource: self.uniforms.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 1, resource: uniforms.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 2, resource: vertices.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 3, resource: indices.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 4, resource: self.mesh_field.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 5, resource: self.mesh_parity.as_entire_binding() },
                ],
            });
            let entry = (vertices.clone(), indices.clone(), uniforms, group);
            if slot < self.vox_slots.len() {
                self.vox_slots[slot] = entry;
            } else {
                self.vox_slots.push(entry);
            }
        }
        let (_, _, uniforms, group) = &self.vox_slots[slot.min(self.vox_slots.len() - 1)];
        queue.write_buffer(uniforms, 0, bytemuck::bytes_of(params));
        group.clone()
    }

    #[allow(clippy::too_many_arguments)]
    fn voxelize_part(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, encoder: &mut wgpu::CommandEncoder, slot: usize,
        vertices: &wgpu::Buffer, indices: &wgpu::Buffer, index_count: u32, model: Mat4,
        shell: f32, parts: &[u32], first: bool, last: bool) {
        // Three voxels, but never under 3 cm: on a fine glass grid the march
        // inside the glass steps by the band, and a thin band never gets through.
        let band = self.desc.as_ref().map_or(0.05, |d| (self.voxel_size(d.min, d.max) * 3.0).max(0.03));
        let triangles = index_count / 3;
        let (slots, part_count) = part_slots(parts, triangles);
        let params = VoxelizeUniforms { model, params: [band, shell.max(0.0), 0.0, 0.0], counts: [triangles, part_count, 0, 0], parts: slots };
        let group = self.vox_slot(device, queue, slot, vertices, indices, &params);
        let voxels = self.dims[0] * self.dims[1] * self.dims[2];
        let slot = crate::pass_timing::slot("matter-voxelize");
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Forge SDF Voxelize"), timestamp_writes: crate::pass_timing::compute_writes(&slot) });
        pass.set_bind_group(0, &group, &[]);
        if first {
            pass.set_pipeline(&self.vox_clear);
            let clear_groups = voxels.div_ceil(256);
            pass.dispatch_workgroups(clear_groups.min(65_535), clear_groups.div_ceil(65_535), 1);
        }
        pass.set_pipeline(&self.vox_splat);
        let groups = triangles.div_ceil(64);
        pass.dispatch_workgroups(groups.min(65_535), groups.div_ceil(65_535), 1);
        if !last { return; }
        pass.set_pipeline(&self.vox_resolve);
        pass.dispatch_workgroups(self.dims[1].div_ceil(8), self.dims[2].div_ceil(8), 1);
        self.has_mesh = true;
    }

    /// A flat layer's picture extruded into a slab as this volume's mesh
    /// source (`logo.rs`). Call `update` first (it sets the grid bounds),
    /// then again after (it marks the mesh present), then `encode_build`.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn encode_extrude(
        &mut self,
        device: &wgpu::Device,
        encoder: &mut wgpu::CommandEncoder,
        passes: &super::logo::LogoPasses,
        frame: &wgpu::TextureView,
        frame_px: (u32, u32),
        rect: [f32; 4],
        logo: &super::logo::LogoDesc,
        band_voxels: f32,
    ) {
        let band = self.desc.as_ref().map_or(0.05, |d| self.voxel_size(d.min, d.max) * band_voxels);
        passes.encode(device, encoder, &self.uniforms, &self.mesh_field, &self.picture_map, self.dims, band, frame, frame_px, rect, logo);
        self.has_mesh = true;
    }

    /// A liquid's surface as this volume's mesh source: `particles` (an
    /// MPM particle buffer, `count` live) placed by `cells_to_world`, at
    /// `per_voxel` particles a voxel at rest (`slot`: which of the
    /// solver's two particle buffers it is), the skin at relative density
    /// `iso`. Call `mark_mesh` and `update` first (the grid bounds and the
    /// mesh present in one upload), then `encode_build`.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn encode_liquid_field(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        particles: &wgpu::Buffer,
        slot: usize,
        count: u32,
        cells_to_world: Mat4,
        per_voxel: f32,
        iso: f32,
    ) {
        let vox = self.desc.as_ref().map_or(0.01, |d| self.voxel_size(d.min, d.max));
        let band = vox * 3.0;
        let params = VoxelizeUniforms { model: cells_to_world, params: [band, iso, 1.0 / per_voxel.max(1e-3), vox * 2.5], counts: [count, 0, 0, 0], parts: [[0; 4]; 8] };
        let group = self.vox_slot(device, queue, slot, particles, particles, &params);
        let voxels = self.dims[0] * self.dims[1] * self.dims[2];
        let slot = crate::pass_timing::slot("matter-liquid-field");
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Forge Liquid Field"), timestamp_writes: crate::pass_timing::compute_writes(&slot) });
        pass.set_bind_group(0, &group, &[]);
        pass.set_pipeline(&self.vox_clear);
        let clear_groups = voxels.div_ceil(256);
        pass.dispatch_workgroups(clear_groups.min(65_535), clear_groups.div_ceil(65_535), 1);
        if count > 0 {
            pass.set_pipeline(&self.liquid_splat);
            let groups = count.div_ceil(64);
            pass.dispatch_workgroups(groups.min(65_535), groups.div_ceil(65_535), 1);
        }
        pass.set_pipeline(&self.liquid_resolve);
        pass.dispatch_workgroups(self.dims[0].div_ceil(4), self.dims[1].div_ceil(4), self.dims[2].div_ceil(4));
        self.has_mesh = true;
    }

    /// Make the voxelized shell (`encode_voxelize` with `shell`), or a
    /// signed solid (`signed`: a logo slab), the field of its inside (see
    /// `cavity.rs`). Call `update` and `encode_build`
    /// after.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn encode_cavity(&mut self, device: &wgpu::Device, encoder: &mut wgpu::CommandEncoder, passes: &mut super::cavity::CavityPasses, shell: f32, clearance: f32, signed: bool) {
        debug_assert!(self.dims.iter().product::<u32>() < 1 << 25, "the pick packs a voxel in 25 bits");
        passes.encode(device, encoder, &self.uniforms, &self.mesh_field, &self.mesh_parity, self.dims, shell, clearance, signed);
    }

    pub(crate) fn clear_mesh(&mut self) {
        self.has_mesh = false;
    }

    /// Show `picture` (a display-encoded, filterable colour texture) on
    /// this volume's logo slab, where `picture_map` says (see `logo.rs`);
    /// `None` puts the plain look back.
    pub(crate) fn set_picture(&mut self, device: &wgpu::Device, encoder: &mut wgpu::CommandEncoder, passes: &SdfPasses, picture: Option<&wgpu::TextureView>) {
        if picture.is_none() {
            encoder.clear_buffer(&self.picture_map, 0, None);
        }
        self.group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Forge SDF Volume"),
            layout: &passes.volume_layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: self.uniforms.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&self.view) },
                wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::Sampler(&passes.sampler) },
                wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::TextureView(picture.unwrap_or(&passes.no_picture)) },
                wgpu::BindGroupEntry { binding: 4, resource: self.picture_map.as_entire_binding() },
            ],
        });
    }

    pub(crate) fn picture_map(&self) -> &wgpu::Buffer {
        &self.picture_map
    }

    pub(crate) fn is_glass(&self) -> bool {
        self.desc.as_ref().is_some_and(|d| d.look.glass)
    }

    /// The volume's box in world space (none before its first build).
    pub(crate) fn bounds(&self) -> Option<([f32; 3], [f32; 3])> {
        self.desc.as_ref().map(|d| placed_bounds(&self.place, d.min, d.max))
    }

    pub(crate) fn memory_bytes(&self) -> u64 {
        let voxels = u64::from(self.dims[0]) * u64::from(self.dims[1]) * u64::from(self.dims[2]);
        let texel = if self.format == wgpu::TextureFormat::R16Float { 2u64 } else { 8u64 };
        (voxels * texel * 8 / 7) + self.mesh_field.size() + self.mesh_parity.size() + self.forms.size()
    }

    pub(crate) fn casts_shadow(&self) -> bool {
        self.desc.as_ref().is_some_and(|d| d.casts_shadow)
    }
}

/// Whether the adapter can write R16Float as storage (else the volume
/// falls back to Rgba16Float).
pub(crate) fn adapter_r16_storage(adapter: &wgpu::Adapter) -> bool {
    adapter
        .get_texture_format_features(wgpu::TextureFormat::R16Float)
        .allowed_usages
        .contains(wgpu::TextureUsages::STORAGE_BINDING)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ghost_forge::{half_to_f32, read_texture, test_gpu};

    fn read_volume(gpu: &crate::ghost_forge::TestGpu, volume: &SdfVolume) -> Vec<f32> {
        let bpt = if volume.format == wgpu::TextureFormat::R16Float { 2 } else { 8 };
        read_texture(gpu, &volume.texture, bpt)
            .chunks(bpt as usize)
            .map(|t| half_to_f32(u16::from_le_bytes([t[0], t[1]])))
            .collect()
    }

    #[test]
    fn sdf_volume_builds_signed_distance_from_forms_and_a_mesh() {
        let Some(gpu) = test_gpu() else {
            eprintln!("no GPU adapter: skipped");
            return;
        };
        let scope = gpu.device.push_error_scope(wgpu::ErrorFilter::Validation);
        let lit = crate::ghost_forge::gbuffer::lit_frame_layout(&gpu.device);
        let passes = SdfPasses::new(&gpu.device, &lit);
        let n = 48u32;
        let mut volume = SdfVolume::new(&gpu.device, &passes, [n, n, n], adapter_r16_storage(&gpu.adapter));
        let mut desc = SdfDesc {
            min: [-1.0, -1.0, -1.0],
            max: [1.0, 1.0, 1.0],
            forms: vec![Form::new(Shape::Sphere { radius: 0.5 }, [0.0, 0.0, 0.0])],
            sculpt: Sculpt::default(),
            look: Look::default(),
            casts_shadow: true,
            time: 0.0,
            depth: None,
        };
        let mut narrow = desc.clone();
        narrow.min[2] = -0.4;
        narrow.max[2] = 0.4;
        volume.update(&gpu.queue, &narrow);
        assert_eq!(volume.desc(), Some(&narrow));
        volume.update(&gpu.queue, &desc);
        let mut encoder = gpu.device.create_command_encoder(&Default::default());
        volume.encode_build(&mut encoder);
        gpu.queue.submit([encoder.finish()]);
        let field = read_volume(&gpu, &volume);
        let at = |x: u32, y: u32, z: u32| field[((z * n + y) * n + x) as usize];
        let vox = 2.0 / n as f32;
        // Centre voxel (24,24,24) sits half a voxel off the origin.
        let expect = |x: u32, y: u32, z: u32| {
            let p = [x, y, z].map(|c| -1.0 + (c as f32 + 0.5) * vox);
            (p[0] * p[0] + p[1] * p[1] + p[2] * p[2]).sqrt() - 0.5
        };
        for (x, y, z) in [(24, 24, 24), (40, 24, 24), (24, 6, 30), (10, 10, 10)] {
            let (got, want) = (at(x, y, z), expect(x, y, z));
            assert!((got - want).abs() < 0.01, "sphere distance at {x},{y},{z}: {got} vs {want}");
        }

        // A closed mesh: a cube of half-size 0.3 voxelized and signed by parity.
        use wgpu::util::DeviceExt;
        let (verts, idx) = crate::ghost_forge::layer::cuboid();
        let usage = wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::VERTEX;
        let vb = gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: None, contents: bytemuck::cast_slice(&verts), usage });
        let ib = gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: None, contents: bytemuck::cast_slice(&idx), usage });
        desc.forms.clear();
        volume.update(&gpu.queue, &desc);
        let mut encoder = gpu.device.create_command_encoder(&Default::default());
        let model = crate::ghost_forge::camera::scale([0.6, 0.6, 0.6]);
        volume.encode_voxelize(&gpu.device, &gpu.queue, &mut encoder, &vb, &ib, idx.len() as u32, model, 0.0, &[]);
        gpu.queue.submit([encoder.finish()]);
        volume.update(&gpu.queue, &desc);
        let mut encoder = gpu.device.create_command_encoder(&Default::default());
        volume.encode_build(&mut encoder);
        gpu.queue.submit([encoder.finish()]);
        let field = read_volume(&gpu, &volume);
        let at = |x: u32, y: u32, z: u32| field[((z * n + y) * n + x) as usize];
        // Narrow band: deep inside reads as minus the band (3 voxels).
        assert!(at(24, 24, 24) < -0.1, "inside the cube: {}", at(24, 24, 24));
        assert!(at(24, 24, 40) > 0.0, "outside the cube: {}", at(24, 24, 40));
        // Face at 0.3: voxel 31 centre is at 0.3125 (just outside).
        assert!(at(31, 24, 24).abs() < 0.03, "on the face: {}", at(31, 24, 24));

        // Two distinct stage draws accumulate in one shell, with clear space between.
        let cube = crate::ghost_forge::gbuffer::GpuMesh::new(&gpu.device, &verts, &idx);
        let mut shells = SdfVolume::new(&gpu.device, &passes, [n; 3], adapter_r16_storage(&gpu.adapter));
        let mut encoder = gpu.device.create_command_encoder(&Default::default());
        shells.update(&gpu.queue, &desc);
        shells.stage_shells(&gpu.device, &gpu.queue, &mut encoder, &[
            (&cube, model), (&cube, crate::ghost_forge::camera::scale([1.4; 3])),
        ]);
        shells.update(&gpu.queue, &desc);
        shells.encode_build(&mut encoder);
        gpu.queue.submit([encoder.finish()]);
        let sampled = read_volume(&gpu, &shells);
        let shell = |x: usize| sampled[(24 * 48 + 24) * 48 + x];
        assert!(shell(31) < 0. && shell(36) > 0. && shell(40) < 0.,
            "contact field samples {:?}", [shell(31), shell(36), shell(40)]);

        // Two closed cubes overlapping (a model's separate parts): one count
        // over both cancels in the overlap; a bit per part keeps the union.
        let mut both = verts.clone();
        both.extend(verts.iter().map(|v| { let mut w = *v; w.position[0] += 0.25; w }));
        let mut both_idx = idx.clone();
        both_idx.extend(idx.iter().map(|i| i + verts.len() as u32));
        let vb2 = gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: None, contents: bytemuck::cast_slice(&both), usage });
        let ib2 = gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: None, contents: bytemuck::cast_slice(&both_idx), usage });
        let mut overlap = |parts: &[u32]| {
            let mut encoder = gpu.device.create_command_encoder(&Default::default());
            volume.encode_voxelize(&gpu.device, &gpu.queue, &mut encoder, &vb2, &ib2, both_idx.len() as u32, model, 0.0, parts);
            gpu.queue.submit([encoder.finish()]);
            volume.update(&gpu.queue, &desc);
            let mut encoder = gpu.device.create_command_encoder(&Default::default());
            volume.encode_build(&mut encoder);
            gpu.queue.submit([encoder.finish()]);
            let field = read_volume(&gpu, &volume);
            // x = 0.0625 (voxel 24 is half a voxel past -0.0): inside both cubes.
            field[((24 * n + 24) * n + 25) as usize]
        };
        let one = overlap(&[]);
        let union = overlap(&[0, idx.len() as u32 / 3]);
        assert!(one > 0.0, "one parity count cancels inside the overlap: {one}");
        assert!(union < -0.1, "a bit per part: the overlap is inside ({union})");

        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
        let scoped = pollster::block_on(scope.pop());
        assert!(scoped.is_none(), "validation error: {scoped:?}");
    }
}

#[test]
fn mill_volume_shader() {
    let code = format!("{VOLUME_STRUCT}{NOISE_WGSL}{MILL_CORE}{}", BUILD_SHADER.replace("FORMAT", "r32float"));
    let module = naga::front::wgsl::parse_str(&code).unwrap_or_else(|e| panic!("{}", e.emit_to_string(&code)));
    naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::empty())
        .validate(&module).unwrap();
}

#[test]
fn kinetic_glass_shader() {
    let code = format!("{FRAME_PRELUDE}{LIGHT_FNS}{VOLUME_STRUCT}{NOISE_WGSL}{MARCH_WGSL}{SHADE_WGSL}{RENDER_SHADER}");
    let module = naga::front::wgsl::parse_str(&code).unwrap_or_else(|e| panic!("{}", e.emit_to_string(&code)));
    naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::empty())
        .validate(&module).unwrap();
}

fn placed_bounds(place: &Mat4, min: Vec3, max: Vec3) -> (Vec3, Vec3) {
    let center = std::array::from_fn(|i| (min[i] + max[i]) * 0.5);
    let c = super::camera::transform_point(place, center);
    let half: Vec3 = std::array::from_fn(|i| {
        (0..3).map(|j| place[j][i].abs() * (max[j] - min[j]) * 0.5).sum()
    });
    (std::array::from_fn(|i| c[i] - half[i]), std::array::from_fn(|i| c[i] + half[i]))
}

#[test]
fn placed_glass_caustic_bounds() {
    use super::camera::{mul, rotation_y, scale, translation};
    let m = mul(&translation([3., 1., -2.]), &mul(&rotation_y(std::f32::consts::FRAC_PI_2), &scale([2.; 3])));
    let (lo, hi) = placed_bounds(&m, [-1., 0., -0.5], [1., 2., 0.5]);
    for i in 0..3 {
        assert!((lo[i] - [2., 1., -4.][i]).abs() < 1e-5);
        assert!((hi[i] - [4., 5., 0.][i]).abs() < 1e-5);
    }
}

#[test]
fn placed_glass_shadow_shader() {
    let code = format!("{VOLUME_STRUCT}{MARCH_WGSL}{SHADOW_SHADER}");
    let module = naga::front::wgsl::parse_str(&code).unwrap_or_else(|e| panic!("{}", e.emit_to_string(&code)));
    naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::empty())
        .validate(&module).unwrap();
}
