//! Reusable GPU particle engine for Apparition (`kind: "particleSystem"`).
//!
//! Designed as a first-class `GhostForge` producer that any Specter, Stage
//! composition, or Apparition Studio graph can instantiate (up to 4 independent
//! systems per scene):
//! - **8 GPU emitter topologies**: Sphere, Ring, Fountain, Ribbon, Volume,
//!   VortexDisc, Burst, and ClusterWells — with pre-integrated frame-1 seeding
//!   so scenes launch immediately as lush 3D sculptures.
//! - **Multi-force GPU motion**: 2-octave divergence-free 3D curl turbulence,
//!   helical vortex spin + pull, up to 16 dynamic orbital cluster nuclei with
//!   inter-cluster migration filaments, shared stage fluid-tank coupling,
//!   gravity + floor bounce, smooth `AudioMotion` reactivity, and iPad Touch
//!   Stage `Conduct` forces + shockwaves.
//! - **Ray-traced 3D PBR sphere impostors**: exact analytic ray-sphere
//!   intersection writing `@builtin(frag_depth)`, world normals, roughness, and
//!   TAA/motion-blur velocity into the shared G-buffer, shaded with full GGX
//!   PBR, clearcoat, Airy thin-film iridescence, subsurface scattering, IBL,
//!   incandescent glow, and real spotlight shadow casting.
//! - **Volumetric clouds & velocity-aligned streaks**: premultiplied HDR
//!   billowing 3D-fBm puffs with Henyey-Greenstein Mie forward scattering and
//!   Beer-Lambert directional self-shading, plus motion-stretched kinetic light
//!   ribbons — freely combinable with PBR spheres in `Hybrid` mode.

use serde_json::Value;
use wgpu::util::DeviceExt;

use super::camera::{IDENTITY, Mat4};
use super::gbuffer::{DEPTH_FORMAT, HDR_FORMAT, NORMAL_FORMAT, VELOCITY_FORMAT};
use super::kinetic::AudioMotion;
use super::swarm::{Conduct, Shock};
use super::{FRAME_PRELUDE, LIGHT_FNS, loop_freq, uniform_layout_entry};

pub(crate) const MIN_PARTICLES: u32 = 256;
pub(crate) const MAX_PARTICLES: u32 = 262_144;
pub(crate) const MAX_CLUSTERS: usize = 16;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) enum EmitterShape {
    #[default]
    Sphere = 0,
    Ring = 1,
    Fountain = 2,
    Ribbon = 3,
    Volume = 4,
    VortexDisc = 5,
    Burst = 6,
    ClusterWells = 7,
}

impl EmitterShape {
    pub(crate) fn parse(v: &Value) -> Self {
        if let Some(s) = v.as_str() {
            match s.trim().to_ascii_lowercase().as_str() {
                "sphere" | "orb" => Self::Sphere,
                "ring" | "torus" | "halo" => Self::Ring,
                "fountain" | "geyser" | "jet" => Self::Fountain,
                "ribbon" | "knot" | "lissajous" => Self::Ribbon,
                "volume" | "box" | "field" => Self::Volume,
                "vortex" | "vortexdisc" | "disc" | "galaxy" | "spiral" => Self::VortexDisc,
                "burst" | "supernova" | "shell" | "pulse" => Self::Burst,
                "clusters" | "clusterwells" | "wells" | "nuclei" => Self::ClusterWells,
                _ => Self::Sphere,
            }
        } else if let Some(n) = v.as_u64() {
            match n {
                1 => Self::Ring,
                2 => Self::Fountain,
                3 => Self::Ribbon,
                4 => Self::Volume,
                5 => Self::VortexDisc,
                6 => Self::Burst,
                7 => Self::ClusterWells,
                _ => Self::Sphere,
            }
        } else {
            Self::Sphere
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) enum RenderMode {
    #[default]
    Hybrid = 0,
    Spheres = 1,
    Volumetric = 2,
    Streaks = 3,
}

impl RenderMode {
    pub(crate) fn parse(v: &Value) -> Self {
        if let Some(s) = v.as_str() {
            match s.trim().to_ascii_lowercase().as_str() {
                "spheres" | "sphere" | "pbr" | "solid" => Self::Spheres,
                "volumetric" | "cloud" | "clouds" | "nebula" | "smoke" => Self::Volumetric,
                "streaks" | "streak" | "trails" | "sparks" | "ribbons" => Self::Streaks,
                _ => Self::Hybrid,
            }
        } else if let Some(n) = v.as_u64() {
            match n {
                1 => Self::Spheres,
                2 => Self::Volumetric,
                3 => Self::Streaks,
                _ => Self::Hybrid,
            }
        } else {
            Self::Hybrid
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) enum ColorMode {
    #[default]
    Palette = 0,
    Cluster = 1,
    Velocity = 2,
    Temperature = 3,
    Iridescent = 4,
}

impl ColorMode {
    pub(crate) fn parse(v: &Value) -> Self {
        if let Some(s) = v.as_str() {
            match s.trim().to_ascii_lowercase().as_str() {
                "cluster" | "clusters" => Self::Cluster,
                "velocity" | "speed" | "kinetic" => Self::Velocity,
                "temperature" | "thermal" | "blackbody" | "fire" => Self::Temperature,
                "iridescent" | "pearl" | "spectral" | "prism" => Self::Iridescent,
                _ => Self::Palette,
            }
        } else if let Some(n) = v.as_u64() {
            match n {
                1 => Self::Cluster,
                2 => Self::Velocity,
                3 => Self::Temperature,
                4 => Self::Iridescent,
                _ => Self::Palette,
            }
        } else {
            Self::Palette
        }
    }
}

/// Complete scene specification for a GPU particle system (`"kind": "particleSystem"`).
/// Any Specter can construct this in Rust or emit it in Forge scene JSON.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct ParticleSpec {
    // Pool & emitter
    pub(crate) count: u32,
    pub(crate) emitter: EmitterShape,
    pub(crate) emitter_pos: [f32; 3],
    pub(crate) emitter_radius: f32,
    pub(crate) emitter_spread: f32,
    pub(crate) initial_speed: f32,
    pub(crate) life_min: f32,
    pub(crate) life_max: f32,
    pub(crate) rate: f32,
    pub(crate) burst: f32,
    pub(crate) seed: u32,
    // Motion & forces
    pub(crate) speed: f32,
    pub(crate) curl_strength: f32,
    pub(crate) curl_scale: f32,
    pub(crate) curl_speed: f32,
    pub(crate) vortex_strength: f32,
    pub(crate) vortex_pull: f32,
    pub(crate) gravity: f32,
    pub(crate) drag: f32,
    pub(crate) fluid_drag: f32,
    pub(crate) bounds_radius: f32,
    pub(crate) audio: f32,
    pub(crate) memory: f32,
    pub(crate) bands: [f32; 2],
    pub(crate) motion: AudioMotion,
    pub(crate) conduct: Conduct,
    // Dynamic orbital clusters
    pub(crate) cluster_count: u32,
    pub(crate) cluster_cohesion: f32,
    pub(crate) cluster_orbit: f32,
    pub(crate) cluster_spread: f32,
    pub(crate) cluster_speed: f32,
    pub(crate) cluster_radius: f32,
    pub(crate) cluster_migration: f32,
    // Rendering: spheres + volumetric clouds + kinetic streaks
    pub(crate) render_mode: RenderMode,
    pub(crate) sphere_share: f32,
    pub(crate) sphere_size: f32,
    pub(crate) sphere_size_var: f32,
    pub(crate) sphere_metallic: f32,
    pub(crate) sphere_roughness: f32,
    pub(crate) sphere_clearcoat: f32,
    pub(crate) sphere_iridescence: f32,
    pub(crate) film_thickness_nm: f32,
    pub(crate) film_ior: f32,
    pub(crate) sphere_sss: f32,
    pub(crate) sphere_glow: f32,
    pub(crate) sphere_shadows: bool,
    pub(crate) vol_size: f32,
    pub(crate) vol_opacity: f32,
    pub(crate) vol_density: f32,
    pub(crate) vol_scatter: f32,
    pub(crate) vol_billow: f32,
    pub(crate) streak_length: f32,
    pub(crate) brightness: f32,
    pub(crate) color_mode: ColorMode,
    pub(crate) color_a: [f32; 3],
    pub(crate) color_b: [f32; 3],
    pub(crate) color_c: [f32; 3],
}

impl Default for ParticleSpec {
    fn default() -> Self {
        Self {
            count: 24_000,
            emitter: EmitterShape::ClusterWells,
            emitter_pos: [0.0, 1.45, 0.0],
            emitter_radius: 1.35,
            emitter_spread: 0.55,
            initial_speed: 0.75,
            life_min: 5.0,
            life_max: 11.0,
            rate: 1.0,
            burst: 0.0,
            seed: 42,
            speed: 0.85,
            curl_strength: 1.05,
            curl_scale: 0.72,
            curl_speed: 0.35,
            vortex_strength: 0.65,
            vortex_pull: 0.35,
            gravity: 0.0,
            drag: 0.72,
            fluid_drag: 0.45,
            bounds_radius: 4.2,
            audio: 1.15,
            memory: 0.62,
            bands: [0.0; 2],
            motion: AudioMotion::default(),
            conduct: Conduct::default(),
            cluster_count: 5,
            cluster_cohesion: 1.65,
            cluster_orbit: 1.45,
            cluster_spread: 1.45,
            cluster_speed: 0.38,
            cluster_radius: 0.42,
            cluster_migration: 0.28,
            render_mode: RenderMode::Hybrid,
            sphere_share: 0.34,
            sphere_size: 0.036,
            sphere_size_var: 0.65,
            sphere_metallic: 0.88,
            sphere_roughness: 0.14,
            sphere_clearcoat: 0.75,
            sphere_iridescence: 0.48,
            film_thickness_nm: 430.0,
            film_ior: 1.48,
            sphere_sss: 0.18,
            sphere_glow: 0.55,
            sphere_shadows: true,
            vol_size: 0.24,
            vol_opacity: 0.36,
            vol_density: 0.78,
            vol_scatter: 0.72,
            vol_billow: 0.75,
            streak_length: 0.65,
            brightness: 1.25,
            color_mode: ColorMode::Cluster,
            color_a: [0.18, 0.66, 0.98],
            color_b: [0.96, 0.54, 0.22],
            color_c: [0.88, 0.94, 1.0],
        }
    }
}

impl ParticleSpec {
    pub(crate) fn parse(v: &Value) -> Self {
        let d = Self::default();
        let f = |key: &str, lo: f32, hi: f32, fallback: f32| {
            v.get(key)
                .and_then(Value::as_f64)
                .map(|x| x as f32)
                .filter(|x| x.is_finite())
                .map_or(fallback, |x| x.clamp(lo, hi))
        };
        let b = |key: &str, fallback: bool| v.get(key).and_then(Value::as_bool).unwrap_or(fallback);
        let v3 = |key: &str, fallback: [f32; 3]| {
            v.get(key).and_then(Value::as_array).map_or(fallback, |a| {
                std::array::from_fn(|i| {
                    a.get(i)
                        .and_then(Value::as_f64)
                        .map(|x| x as f32)
                        .filter(|x| x.is_finite())
                        .unwrap_or(fallback[i])
                })
            })
        };
        let rgb = |key: &str, fallback: [f32; 3]| v3(key, fallback).map(|c| c.clamp(0.0, 2.0));
        let life_min = f("lifeMin", 0.5, 40.0, f("life", 0.8, 40.0, d.life_min));
        let life_max = f("lifeMax", life_min.max(0.6), 60.0, (life_min * 1.9).clamp(life_min, 60.0));
        let count = f("count", MIN_PARTICLES as f32, MAX_PARTICLES as f32, d.count as f32).round() as u32;
        let emitter = v.get("emitter").map_or(d.emitter, EmitterShape::parse);
        let render_mode = v.get("renderMode").map_or(d.render_mode, RenderMode::parse);
        let color_mode = v.get("colorMode").map_or(d.color_mode, ColorMode::parse);
        let seed = f("seed", 0.0, 1_000_000.0, d.seed as f32) as u32;
        Self {
            count,
            emitter,
            emitter_pos: v3("emitterPos", d.emitter_pos).map(|x| x.clamp(-30.0, 30.0)),
            emitter_radius: f("emitterRadius", 0.05, 12.0, d.emitter_radius),
            emitter_spread: f("emitterSpread", 0.02, 2.0, d.emitter_spread),
            initial_speed: f("initialSpeed", 0.0, 12.0, d.initial_speed),
            life_min,
            life_max,
            rate: f("rate", 0.05, 1.0, d.rate),
            burst: f("burst", 0.0, 2.0, d.burst),
            seed,
            speed: f("speed", 0.0, 4.0, d.speed),
            curl_strength: f("curlStrength", 0.0, 6.0, d.curl_strength),
            curl_scale: f("curlScale", 0.08, 4.0, d.curl_scale),
            curl_speed: f("curlSpeed", 0.0, 3.0, d.curl_speed),
            vortex_strength: f("vortexStrength", -5.0, 5.0, d.vortex_strength),
            vortex_pull: f("vortexPull", -2.0, 4.0, d.vortex_pull),
            gravity: f("gravity", -6.0, 6.0, d.gravity),
            drag: f("drag", 0.02, 6.0, d.drag),
            fluid_drag: f("fluidDrag", 0.0, 4.0, d.fluid_drag),
            bounds_radius: f("boundsRadius", 0.8, 18.0, d.bounds_radius),
            audio: f("audio", 0.0, 4.0, d.audio),
            memory: f("memory", 0.0, 0.96, d.memory),
            bands: [0.0; 2],
            motion: AudioMotion::parse(v),
            conduct: Conduct::parse(v),
            cluster_count: f("clusterCount", 0.0, MAX_CLUSTERS as f32, d.cluster_count as f32).round() as u32,
            cluster_cohesion: f("clusterCohesion", 0.0, 8.0, d.cluster_cohesion),
            cluster_orbit: f("clusterOrbit", -6.0, 6.0, d.cluster_orbit),
            cluster_spread: f("clusterSpread", 0.2, 6.0, d.cluster_spread),
            cluster_speed: f("clusterSpeed", 0.0, 3.0, d.cluster_speed),
            cluster_radius: f("clusterRadius", 0.08, 2.5, d.cluster_radius),
            cluster_migration: f("clusterMigration", 0.0, 1.0, d.cluster_migration),
            render_mode,
            sphere_share: f("sphereShare", 0.0, 1.0, d.sphere_share),
            sphere_size: f("sphereSize", 0.006, 0.22, d.sphere_size),
            sphere_size_var: f("sphereSizeVar", 0.0, 1.0, d.sphere_size_var),
            sphere_metallic: f("sphereMetallic", 0.0, 1.0, d.sphere_metallic),
            sphere_roughness: f("sphereRoughness", 0.03, 0.98, d.sphere_roughness),
            sphere_clearcoat: f("sphereClearcoat", 0.0, 1.0, d.sphere_clearcoat),
            sphere_iridescence: f("sphereIridescence", 0.0, 1.0, d.sphere_iridescence),
            film_thickness_nm: f("filmThicknessNm", 80.0, 1100.0, d.film_thickness_nm),
            film_ior: f("filmIor", 1.1, 2.6, d.film_ior),
            sphere_sss: f("sphereSss", 0.0, 1.0, d.sphere_sss),
            sphere_glow: f("sphereGlow", 0.0, 8.0, d.sphere_glow),
            sphere_shadows: b("sphereShadows", d.sphere_shadows),
            vol_size: f("volSize", 0.02, 1.1, d.vol_size),
            vol_opacity: f("volOpacity", 0.0, 0.9, d.vol_opacity),
            vol_density: f("volDensity", 0.05, 3.0, d.vol_density),
            vol_scatter: f("volScatter", 0.0, 1.0, d.vol_scatter),
            vol_billow: f("volBillow", 0.0, 1.0, d.vol_billow),
            streak_length: f("streakLength", 0.05, 3.0, d.streak_length),
            brightness: f("brightness", 0.05, 5.0, d.brightness),
            color_mode,
            color_a: rgb("colorA", d.color_a),
            color_b: rgb("colorB", d.color_b),
            color_c: rgb("colorC", d.color_c),
        }
    }
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct SimParticle {
    pos_age: [f32; 4],
    vel_life: [f32; 4],
    prev_size: [f32; 4],
    meta: [f32; 4],
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct DrawParticle {
    pos_size: [f32; 4],
    prev_energy: [f32; 4],
    vel_seed: [f32; 4],
    color_alpha: [f32; 4],
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct ParticleUniforms {
    model: Mat4,
    prev_model: Mat4,
    time_dt: [f32; 4],
    emitter0: [f32; 4],
    emitter1: [f32; 4],
    life_burst: [f32; 4],
    motion0: [f32; 4],
    motion1: [f32; 4],
    motion2: [f32; 4],
    audio_ext: [f32; 4],
    cluster0: [f32; 4],
    cluster1: [f32; 4],
    render0: [f32; 4],
    sphere_mat0: [f32; 4],
    sphere_mat1: [f32; 4],
    vol0: [f32; 4],
    vol1: [f32; 4],
    color_a: [f32; 4],
    color_b: [f32; 4],
    color_c: [f32; 4],
    forces: [[f32; 4]; 4],
    shock: [f32; 4],
    clusters: [[f32; 4]; MAX_CLUSTERS],
}

const COMMON_STRUCTS_WGSL: &str = r#"
struct SimParticle {
    pos_age: vec4f,   // xyz local pos, w normalized age 0..1
    vel_life: vec4f,  // xyz local vel, w lifetime s
    prev_size: vec4f, // xyz prev local pos, w base size factor 0.35..1.85
    tags: vec4f,      // x seed 0..1, y cluster idx, z role 0..1, w energy 0..2
};

struct DrawParticle {
    pos_size: vec4f,    // xyz world pos, w radius m
    prev_energy: vec4f, // xyz prev world pos, w energy 0..2
    vel_seed: vec4f,    // xyz world vel, w seed 0..1 (plus kind sign: >= 0 puff, < 0 streak)
    color_alpha: vec4f, // rgb linear color, w alpha / life envelope 0..1
};

struct ParticleUniforms {
    model: mat4x4f,
    prev_model: mat4x4f,
    time_dt: vec4f,      // time, dt, sim_time, seed_f32
    emitter0: vec4f,     // emitter_pos.xyz, emitter_shape (0..7)
    emitter1: vec4f,     // emitter_radius, emitter_spread, initial_speed, rate
    life_burst: vec4f,   // life_min, life_max, burst_now, count_f32
    motion0: vec4f,      // speed, curl_strength, curl_scale, curl_speed
    motion1: vec4f,      // vortex_strength, vortex_pull, gravity, drag
    motion2: vec4f,      // fluid_drag, bounds_radius, audio_swell, audio_pulse
    audio_ext: vec4f,    // audio_gain, memory, glide, morph
    cluster0: vec4f,     // cluster_count, cohesion, orbit, spread
    cluster1: vec4f,     // cluster_speed, cluster_radius, migration, loop_period
    render0: vec4f,      // render_mode (0..3), sphere_share, sphere_size, sphere_size_var
    sphere_mat0: vec4f,  // metallic, roughness, clearcoat, iridescence
    sphere_mat1: vec4f,  // film_thickness_nm, film_ior, sss, sphere_glow
    vol0: vec4f,         // vol_size, vol_opacity, vol_density, vol_scatter
    vol1: vec4f,         // vol_billow, streak_length, brightness, color_mode (0..4)
    color_a: vec4f,      // linear rgb, has_fluid (0/1)
    color_b: vec4f,      // linear rgb, sphere_shadows (0/1)
    color_c: vec4f,      // linear rgb, swirl_conduct (0/1)
    forces: array<vec4f, 4>,
    shock: vec4f,
    clusters: array<vec4f, 16>,
};
"#;

const SIM_WGSL: &str = r#"
struct IndirectArgs {
    sphere_vertex_count: u32,
    sphere_instance_count: atomic<u32>,
    sphere_first_vertex: u32,
    sphere_first_instance: u32,
    vol_vertex_count: u32,
    vol_instance_count: atomic<u32>,
    vol_first_vertex: u32,
    vol_first_instance: u32,
};

@group(1) @binding(0) var<uniform> u: ParticleUniforms;
@group(1) @binding(1) var<storage, read_write> state: array<SimParticle>;
@group(1) @binding(2) var<storage, read_write> spheres: array<DrawParticle>;
@group(1) @binding(3) var<storage, read_write> volumetrics: array<DrawParticle>;
@group(1) @binding(4) var<storage, read_write> args: IndirectArgs;
@group(1) @binding(5) var fluid_tex: texture_3d<f32>;
@group(1) @binding(6) var fluid_smp: sampler;

fn pcg(n_in: u32) -> u32 {
    var s = n_in * 747796405u + 2891336453u;
    let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
    return (w >> 22u) ^ w;
}

fn rand01(seed: u32) -> f32 {
    return f32(pcg(seed) & 0x00ffffffu) / 16777216.0;
}

fn rand_dir(s0: u32, s1: u32) -> vec3f {
    let z = rand01(s0) * 2.0 - 1.0;
    let phi = rand01(s1) * 6.2831853;
    let r = sqrt(max(0.0, 1.0 - z * z));
    return vec3f(r * cos(phi), z, r * sin(phi));
}

// Divergence-light smooth 2-octave 3D curl velocity field.
fn curl_potential(p: vec3f, t: f32) -> vec3f {
    let a = sin(p.yzx * 1.15 + vec3f(t * 0.71, -t * 0.53, t * 0.63));
    let b = cos(p.zxy * 2.13 + vec3f(-t * 0.47, t * 0.89, -t * 0.61) + a * 0.65);
    return a * 0.62 + b * 0.38;
}

fn curl_3d(p: vec3f, t: f32) -> vec3f {
    let e = 0.045;
    let dx = (curl_potential(p + vec3f(e, 0.0, 0.0), t) - curl_potential(p - vec3f(e, 0.0, 0.0), t)) / (2.0 * e);
    let dy = (curl_potential(p + vec3f(0.0, e, 0.0), t) - curl_potential(p - vec3f(0.0, e, 0.0), t)) / (2.0 * e);
    let dz = (curl_potential(p + vec3f(0.0, 0.0, e), t) - curl_potential(p - vec3f(0.0, 0.0, e), t)) / (2.0 * e);
    return vec3f(dy.z - dz.y, dz.x - dx.z, dx.y - dy.x);
}

fn sample_fluid(world_pos: vec3f) -> vec3f {
    if (u.color_a.w < 0.5) { return vec3f(0.0); }
    let tank = vec3f(0.0, 1.0, 0.0);
    let span = 3.2;
    let uv = (world_pos - tank) / span + vec3f(0.5);
    if (any(uv < vec3f(0.01)) || any(uv > vec3f(0.99))) { return vec3f(0.0); }
    return textureSampleLevel(fluid_tex, fluid_smp, uv, 0.0).xyz;
}

fn conducted_force(world_pos: vec3f) -> vec3f {
    var f_acc = vec3f(0.0);
    let swirl = u.color_c.w > 0.5;
    for (var k = 0u; k < 4u; k++) {
        let f = u.forces[k];
        if (f.w == 0.0) { continue; }
        let d = f.xyz - world_pos;
        let r2 = dot(d, d) + 0.08;
        let dir = d * inverseSqrt(r2);
        let around = cross(vec3f(0.0, 1.0, 0.0), dir);
        if (swirl) {
            f_acc += (around + dir * 0.2) * abs(f.w) / r2;
        } else {
            f_acc += (dir * f.w + around * 0.4 * abs(f.w)) / r2;
        }
    }
    let mag = length(f_acc);
    if (mag > 14.0) { f_acc *= 14.0 / mag; }
    if (u.shock.w > 0.0) {
        let d = world_pos - u.shock.xyz;
        let r = length(d) + 0.05;
        f_acc += (d / r) * u.shock.w / (0.25 + r * r);
    }
    return f_acc;
}

fn spawn_particle(i: u32, salt: u32, initial_stagger: bool) -> SimParticle {
    let base_seed = i * 9781u + u32(u.time_dt.w) * 6271u + salt * 13007u + 17u;
    let r0 = rand01(base_seed + 1u);
    let r1 = rand01(base_seed + 2u);
    let r2 = rand01(base_seed + 3u);
    let r3 = rand01(base_seed + 4u);
    let dir = rand_dir(base_seed + 5u, base_seed + 6u);

    let shape = u32(u.emitter0.w + 0.5);
    let origin = u.emitter0.xyz;
    let rad = max(u.emitter1.x, 0.05);
    let spread = clamp(u.emitter1.y, 0.02, 2.0);
    let init_spd = u.emitter1.z;
    let t = u.time_dt.z;
    let c_count = u32(max(0.0, u.cluster0.x + 0.5));
    let cid = select(0u, i % max(c_count, 1u), c_count > 0u);

    var pos = origin;
    var vel = dir * init_spd;

    if (shape == 0u) {
        // Sphere shell + lush core
        let shell = mix(pow(r0, 0.38), 1.0, 1.0 - clamp(spread * 0.5, 0.0, 0.9));
        pos = origin + dir * (rad * shell);
        let swirl = normalize(cross(vec3f(0.0, 1.0, 0.0), dir) + vec3f(0.001, 0.0, 0.001));
        vel = (dir * 0.45 + swirl * 0.85) * init_spd * (0.55 + r1 * 0.9);
    } else if (shape == 1u) {
        // Tilted sculptural torus ring
        let ang = r0 * 6.2831853 + t * 0.35;
        let tube = rad * 0.28 * spread;
        let minor = r1 * 6.2831853;
        let r_maj = rad + cos(minor) * tube * sqrt(r2);
        let local = vec3f(cos(ang) * r_maj, sin(minor) * tube * sqrt(r2), sin(ang) * r_maj);
        // Gentle 22-degree tilt for dramatic perspective
        let ca = 0.927; let sa = 0.375;
        pos = origin + vec3f(local.x, local.y * ca - local.z * sa, local.y * sa + local.z * ca);
        let tang = vec3f(-sin(ang), 0.0, cos(ang));
        let tang_t = vec3f(tang.x, -tang.z * sa, tang.z * ca);
        vel = (tang_t * 1.15 + dir * 0.25 * spread) * init_spd;
    } else if (shape == 2u) {
        // Kinetic upward fountain geyser
        let nozzle_r = rad * 0.16 * sqrt(r0);
        let ang = r1 * 6.2831853;
        pos = vec3f(origin.x + cos(ang) * nozzle_r, max(frame.fog_range.z + 0.08, origin.y - rad * 0.65), origin.z + sin(ang) * nozzle_r);
        let cone = spread * 0.55;
        let spray = normalize(vec3f(cos(ang) * cone * (0.3 + r2), 1.0 + r3 * 0.4, sin(ang) * cone * (0.3 + r2)));
        vel = spray * (init_spd * (1.5 + r0 * 1.3));
    } else if (shape == 3u) {
        // Sweeping 3D Lissajous braided ribbon
        let phase = select(t * 0.65 + (r0 - 0.5) * 0.45, r0 * 6.2831853 + t * 0.55, initial_stagger);
        let knot = vec3f(
            sin(phase * 2.0) * rad * 1.15,
            sin(phase * 3.0 + 0.7) * rad * 0.68,
            cos(phase * 1.0 - 0.4) * rad * 0.95,
        );
        let tang = normalize(vec3f(
            2.0 * cos(phase * 2.0) * 1.15,
            3.0 * cos(phase * 3.0 + 0.7) * 0.68,
            -sin(phase * 1.0 - 0.4) * 0.95,
        ));
        pos = origin + knot + dir * (rad * 0.18 * spread * sqrt(r1));
        vel = (tang * 0.85 + dir * 0.4 * spread) * init_spd;
    } else if (shape == 4u) {
        // Wide atmospheric stage volume
        let bx = (r0 * 2.0 - 1.0) * rad * 1.7;
        let by = (r1 * 2.0 - 1.0) * rad * 0.95;
        let bz = (r2 * 2.0 - 1.0) * rad * 1.45;
        pos = origin + vec3f(bx, by, bz);
        vel = dir * (init_spd * 0.55);
    } else if (shape == 5u) {
        // Logarithmic spiral vortex galaxy disc
        let arm = f32(i % 3u) * 2.0943951;
        let rr = rad * (0.14 + pow(r0, 0.72) * 1.35);
        let theta = arm + rr * 2.1 + (r1 - 0.5) * spread * 1.1 + t * 0.25;
        let thick = (r2 - 0.5) * rad * 0.28 * spread * exp(-rr / (rad * 1.2));
        pos = origin + vec3f(cos(theta) * rr, thick, sin(theta) * rr);
        let tang = vec3f(-sin(theta), 0.08 * sin(theta * 2.0), cos(theta));
        let kep = 1.0 / sqrt(0.35 + rr / rad);
        vel = tang * (init_spd * 1.25 * kep) + dir * (0.15 * init_spd * spread);
    } else if (shape == 6u) {
        // Rhythmic supernova burst shell
        let pulse_r = rad * (0.12 + 0.22 * r0);
        pos = origin + dir * pulse_r;
        let burst_spd = init_spd * (1.35 + u.life_burst.z * 1.25 + r1 * 0.9);
        vel = dir * burst_spd;
    } else {
        // ClusterWells: spawn directly into orbiting cluster galaxies!
        let center = select(origin, u.clusters[cid].xyz, c_count > 0u);
        let cr = max(u.cluster1.y, 0.14) * (0.55 + spread * 0.95);
        let shell_r = cr * (0.28 + pow(r0, 0.55) * 1.15);
        let axis = normalize(vec3f(sin(f32(cid) * 2.17 + 0.5) * 0.7, 1.0, cos(f32(cid) * 1.73 - 0.3) * 0.7));
        pos = center + dir * shell_r;
        let tang = normalize(cross(axis, dir) + vec3f(0.001, 0.002, 0.001));
        vel = tang * (init_spd * (0.85 + r1 * 0.65)) + dir * (init_spd * 0.18);
    }

    let life = mix(u.life_burst.x, u.life_burst.y, r2);
    var age = 0.0;
    if (initial_stagger) {
        // Pre-stagger age & integrate slightly so Frame 1 is immediately a lush 3D sculpture!
        age = fract(r3 + f32(i % 1024u) / 1024.0);
        let pre_t = age * min(life * 0.32, 1.6) * max(u.motion0.x, 0.25);
        let curl0 = curl_3d(pos * u.motion0.z, t) * u.motion0.y * 0.22;
        pos += (vel + curl0) * pre_t * 0.55;
        if (abs(u.motion1.z) > 0.05) {
            pos.y -= 0.5 * u.motion1.z * pre_t * pre_t * 0.28;
            pos.y = max(pos.y, frame.fog_range.z + 0.04);
        }
    }

    // Power-law size distribution: many crisp pearls/motes + sculptural hero spheres!
    let size_seed = rand01(base_seed + 9u);
    let size_curve = mix(1.0, 0.42 + pow(size_seed, 2.35) * 2.25, u.render0.w);
    let role = rand01(base_seed + 11u);
    let seed_f = rand01(base_seed + 13u);

    var p: SimParticle;
    p.pos_age = vec4f(pos, age);
    p.vel_life = vec4f(vel, max(life, 0.4));
    p.prev_size = vec4f(pos, size_curve);
    p.tags = vec4f(seed_f, f32(cid), role, 0.35 + 0.5 * r1);
    return p;
}

fn eval_palette_color(age: f32, speed_n: f32, cid: u32, c_count: u32, seed: f32, energy: f32) -> vec3f {
    let mode = u32(u.vol1.w + 0.5);
    let ca = u.color_a.rgb;
    let cb = u.color_b.rgb;
    let cc = u.color_c.rgb;

    if (mode == 1u) {
        // Cluster identity with subtle per-particle shimmer
        let frac = select(seed, (f32(cid) + 0.5) / f32(max(c_count, 1u)), c_count > 1u);
        let t = fract(frac + seed * 0.14 + u.audio_ext.z * 0.08);
        let base = select(mix(cb, cc, (t - 0.5) * 2.0), mix(ca, cb, t * 2.0), t < 0.5);
        return mix(base, cc, clamp(energy * 0.22, 0.0, 0.45));
    }
    if (mode == 2u) {
        // Velocity spectrum: cool resting -> vivid mid -> luminous fast stream
        let v = clamp(speed_n * 0.72 + energy * 0.28, 0.0, 1.0);
        return select(mix(cb, cc, (v - 0.5) * 2.0), mix(ca, cb, v * 2.0), v < 0.5);
    }
    if (mode == 3u) {
        // Blackbody thermal ember -> gold -> blue-white plasma core
        let h = clamp((1.0 - age * 0.65) * 0.65 + speed_n * 0.35 + energy * 0.25, 0.0, 1.0);
        let cold = ca * 0.55;
        let mid = mix(cb, vec3f(1.0, 0.52, 0.12), 0.4);
        let hot = mix(cc, vec3f(1.0, 0.94, 0.84), 0.5);
        return select(mix(mid, hot, (h - 0.5) * 2.0), mix(cold, mid, h * 2.0), h < 0.5);
    }
    if (mode == 4u) {
        // Pearlescent spectral drift
        let ph = (seed * 6.2831853 + age * 2.8 + u.time_dt.z * 0.45 + f32(cid) * 0.7);
        let prism = vec3f(0.55 + 0.45 * sin(ph), 0.55 + 0.45 * sin(ph + 2.094), 0.55 + 0.45 * sin(ph + 4.188));
        let tint = select(mix(cb, cc, (seed - 0.5) * 2.0), mix(ca, cb, seed * 2.0), seed < 0.5);
        return mix(tint, prism, 0.52);
    }
    // Mode 0: Smooth 3-stop Palette along life + seed variation
    let t = clamp(age * 0.75 + seed * 0.28, 0.0, 1.0);
    return select(mix(cb, cc, (t - 0.5) * 2.0), mix(ca, cb, t * 2.0), t < 0.5);
}

@compute @workgroup_size(1)
fn reset() {
    args.sphere_vertex_count = 4u;
    atomicStore(&args.sphere_instance_count, 0u);
    args.sphere_first_vertex = 0u;
    args.sphere_first_instance = 0u;
    args.vol_vertex_count = 4u;
    atomicStore(&args.vol_instance_count, 0u);
    args.vol_first_vertex = 0u;
    args.vol_first_instance = 0u;
}

@compute @workgroup_size(256)
fn init(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let i = id.x + id.y * groups.x * 256u;
    if (i >= arrayLength(&state)) { return; }
    state[i] = spawn_particle(i, 0u, true);
}

@compute @workgroup_size(256)
fn simulate(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let i = id.x + id.y * groups.x * 256u;
    let total = arrayLength(&state);
    if (i >= total) { return; }

    var p = state[i];
    let dt_raw = u.time_dt.y;
    let sim_speed = u.motion0.x;
    let dt = clamp(dt_raw, 0.0, 0.05) * sim_speed;
    let sim_t = u.time_dt.z;
    let audio_gain = u.audio_ext.x;
    let swell = u.motion2.z * audio_gain;
    let pulse = u.motion2.w * audio_gain;

    var pos = p.pos_age.xyz;
    var age = p.pos_age.w;
    var vel = p.vel_life.xyz;
    let life = max(p.vel_life.w, 0.4);
    var prev_pos = pos;
    let size_mult = p.prev_size.w;
    let seed = p.tags.x;
    var cid_f = p.tags.y;
    let role = p.tags.z;
    var energy = p.tags.w;

    // Advance age; respawn seamlessly when expired (or on strong burst surge for oldest slice).
    age += dt / life;
    let burst_trigger = (u.life_burst.z + pulse * 0.45) > 0.72 && age > 0.78 && rand01(i + u32(sim_t * 60.0) * 19u) < 0.08;
    if (age >= 1.0 || burst_trigger) {
        let salt = u32(sim_t * 31.0) + 1u;
        p = spawn_particle(i, salt, false);
        pos = p.pos_age.xyz;
        age = 0.0;
        vel = p.vel_life.xyz;
        prev_pos = pos;
        cid_f = p.tags.y;
        energy = 0.85 + pulse * 0.55;
    } else if (dt > 1e-6) {
        var acc = vec3f(0.0);

        // 1. Divergence-free 3D curl turbulence
        let curl_s = u.motion0.y * (1.0 + swell * 0.45);
        if (curl_s > 1e-4) {
            let c_vel = curl_3d(pos * u.motion0.z + vec3f(0.0, sim_t * u.motion0.w * 0.35, 0.0), sim_t * u.motion0.w);
            acc += c_vel * curl_s * 1.45;
        }

        // 2. Helical stage vortex around emitter center
        let v_spin = u.motion1.x;
        let v_pull = u.motion1.y;
        if (abs(v_spin) > 1e-4 || abs(v_pull) > 1e-4) {
            let rel = pos - u.emitter0.xyz;
            let xz = vec2f(rel.x, rel.z);
            let r_xz = length(xz) + 0.12;
            let tang = vec3f(-rel.z, 0.0, rel.x) / r_xz;
            let inward = vec3f(-rel.x, -rel.y * 0.32, -rel.z) / (r_xz + 0.35);
            let falloff = 1.0 / (0.45 + r_xz * 0.42);
            acc += tang * v_spin * (1.35 + swell * 0.35) * falloff;
            acc += inward * v_pull * (0.95 + 0.35 * r_xz);
        }

        // 3. Dynamic orbital cluster nuclei + inter-cluster migration filaments
        let c_count = u32(max(0.0, u.cluster0.x + 0.5));
        if (c_count > 0u) {
            var cid = u32(cid_f) % c_count;
            let nucleus = u.clusters[cid];
            let d = nucleus.xyz - pos;
            let dist = length(d) + 1e-4;
            let dir_to = d / dist;
            let target_r = max(u.cluster1.y * nucleus.w, 0.12) * (0.65 + seed * 0.75);
            // Spring cohesion outside target shell, soft pressure inside so clusters breathe as 3D rings/shells
            let shell_err = dist - target_r;
            let pull_f = clamp(shell_err * 2.2, -1.6, 3.8);
            acc += dir_to * (pull_f * u.cluster0.y);

            // Unique tilted orbital axis per cluster
            let axis = normalize(vec3f(sin(f32(cid) * 2.17 + 0.5) * 0.65, 1.0, cos(f32(cid) * 1.73 - 0.3) * 0.65));
            let orbit_dir = normalize(cross(axis, -dir_to) + vec3f(0.001, 0.002, 0.001));
            let orbit_band = exp(-abs(shell_err) * 0.75);
            acc += orbit_dir * (u.cluster0.z * (0.65 + orbit_band * 1.15) * (1.0 + swell * 0.4));

            // Audio pulse gently expands cluster shells outward in a clean kinetic ripple
            if (pulse > 0.04) {
                acc -= dir_to * (pulse * 2.2 * exp(-dist * 0.85));
            }

            // Inter-cluster migration weaves glowing filaments between neighboring clusters
            if (c_count > 1u && u.cluster1.z > 0.01) {
                let mig_wave = sin(sim_t * 0.75 + seed * 47.0 + f32(cid) * 1.9);
                if (mig_wave > (1.0 - u.cluster1.z * 0.09) && dist > target_r * 0.75) {
                    cid = (cid + 1u) % c_count;
                    cid_f = f32(cid);
                    energy = min(2.0, energy + 0.45);
                }
            }
        }

        // 4. Gravity / buoyancy
        acc.y -= u.motion1.z;

        // 5. Shared stage fluid-tank velocity coupling + Conduct touch forces
        let world_p = (u.model * vec4f(pos, 1.0)).xyz;
        if (u.motion2.x > 1e-4) {
            let f_vel = sample_fluid(world_p);
            acc += (f_vel * 2.4 - vel * 0.35) * u.motion2.x;
        }
        acc += conducted_force(world_p);

        // 6. Soft spherical containment boundary
        let rel_b = pos - u.emitter0.xyz;
        let dist_b = length(rel_b);
        let max_r = max(u.motion2.y, 0.8);
        if (dist_b > max_r) {
            acc -= normalize(rel_b) * ((dist_b - max_r) * 4.5);
        }

        // Semi-implicit Euler integration with frame-rate-independent drag
        vel += acc * dt;
        let damp = exp(-u.motion1.w * dt);
        vel *= damp;
        let spd = length(vel);
        if (spd > 12.0) { vel *= 12.0 / spd; }
        pos += vel * dt;

        // Smooth floor bounce when descending toward the stage deck
        let floor_y = frame.fog_range.z + 0.03;
        if (pos.y < floor_y) {
            pos.y = floor_y;
            if (vel.y < 0.0) {
                vel.y = -vel.y * 0.42;
                vel.x *= 0.86;
                vel.z *= 0.86;
            }
        }

        // Smooth energy envelope (kinetic speed + audio pulse + smooth memory decay)
        let target_e = clamp(spd * 0.24 + swell * 0.42 + pulse * 0.68, 0.0, 2.0);
        let mem = clamp(u.audio_ext.y, 0.0, 0.96);
        let blend_e = 1.0 - pow(mem, max(dt * 8.0, 0.05));
        energy = mix(energy, target_e, clamp(blend_e, 0.04, 0.45));
    }

    p.pos_age = vec4f(pos, age);
    p.vel_life = vec4f(vel, life);
    p.prev_size = vec4f(prev_pos, size_mult);
    p.tags = vec4f(seed, cid_f, role, energy);
    state[i] = p;

    // Emission rate gating (fraction of pool active)
    if (f32(i) > u.life_burst.w * u.emitter1.w) { return; }

    // Smooth fade-in and fade-out envelope so particles never pop
    let life_env = smoothstep(0.0, 0.12, age) * (1.0 - smoothstep(0.82, 1.0, age));
    if (life_env <= 0.004) { return; }

    let world = (u.model * vec4f(pos, 1.0)).xyz;
    let prev_world = (u.prev_model * vec4f(prev_pos, 1.0)).xyz;
    let world_vel = (u.model * vec4f(vel, 0.0)).xyz;

    // Determine particle class from RenderMode + sphere_share
    let rmode = u32(u.render0.x + 0.5);
    var is_sphere = false;
    var is_streak = false;
    if (rmode == 1u) {
        is_sphere = true;
    } else if (rmode == 2u) {
        is_sphere = false;
        is_streak = false;
    } else if (rmode == 3u) {
        is_sphere = false;
        is_streak = true;
    } else {
        // Hybrid: spheres + volumetric cloud puffs + fast kinetic spark streaks!
        if (role < u.render0.y) {
            is_sphere = true;
        } else {
            let rem = (role - u.render0.y) / max(1.0 - u.render0.y, 0.001);
            is_streak = rem > 0.72 && u.vol1.y > 0.15;
        }
    }

    let c_count = u32(max(0.0, u.cluster0.x + 0.5));
    let cid = select(0u, u32(cid_f) % max(c_count, 1u), c_count > 0u);
    let spd_n = clamp(length(vel) * 0.42, 0.0, 1.6);
    let color = eval_palette_color(age, spd_n, cid, c_count, seed, energy);

    let radius = select(
        u.vol0.x * mix(0.6, 1.45, seed) * select(1.0, 0.22, is_streak),
        u.render0.z * size_mult * (0.85 + 0.28 * swell),
        is_sphere,
    ) * (0.35 + 0.65 * life_env);

    // Camera frustum culling (generous margin for sphere shadows & volumetric puffs)
    let clip = frame.view_proj * vec4f(world, 1.0);
    let margin_scale = select(1.35, 1.18, is_sphere);
    let pad = radius * 3.5;
    let in_view = clip.w > frame.cam_pos.w * 0.5
        && abs(clip.x) <= clip.w * margin_scale + pad
        && abs(clip.y) <= clip.w * margin_scale + pad
        && clip.z <= clip.w + pad;

    // Spheres that cast shadows stay in the sphere list even slightly outside camera frustum
    // so off-screen spheres still cast shadows into frame; cap at 2.4x frustum.
    let in_shadow_reach = is_sphere && u.color_b.w > 0.5
        && clip.w > -radius * 4.0
        && length(world - u.emitter0.xyz) < u.motion2.y * 1.45;
    if (!in_view && !in_shadow_reach) { return; }

    var d_out: DrawParticle;
    d_out.pos_size = vec4f(world, max(radius, 0.002));
    d_out.prev_energy = vec4f(prev_world, energy);
    d_out.vel_seed = vec4f(world_vel, select(seed, -(seed + 0.001), is_streak));
    d_out.color_alpha = vec4f(color, life_env);

    if (is_sphere) {
        let slot = atomicAdd(&args.sphere_instance_count, 1u);
        if (slot < arrayLength(&spheres)) {
            spheres[slot] = d_out;
        }
    } else if (in_view) {
        let slot = atomicAdd(&args.vol_instance_count, 1u);
        if (slot < arrayLength(&volumetrics)) {
            volumetrics[slot] = d_out;
        }
    }
}
"#;

const SPHERE_WGSL: &str = r#"
@group(1) @binding(0) var<uniform> u: ParticleUniforms;
@group(1) @binding(1) var<storage, read> spheres: array<DrawParticle>;

struct SphereVsOut {
    @builtin(position) clip: vec4f,
    @location(0) quad_world: vec3f,
    @location(1) @interpolate(flat) center_r: vec4f,
    @location(2) @interpolate(flat) prev_energy: vec4f,
    @location(3) @interpolate(flat) color_seed: vec4f,
};

struct SphereFragOut {
    @location(0) color: vec4f,
    @location(1) norm_rough: vec4f,
    @location(2) velocity: vec2f,
    @builtin(frag_depth) depth: f32,
};

fn p_d_ggx(n_h: f32, a: f32) -> f32 {
    let a2 = a * a;
    let d = n_h * n_h * (a2 - 1.0) + 1.0;
    return a2 / (PI * d * d);
}

fn p_v_smith(n_v: f32, n_l: f32, a: f32) -> f32 {
    let k = a * 0.5;
    return 0.25 / ((n_v * (1.0 - k) + k) * (n_l * (1.0 - k) + k));
}

fn p_fresnel(f0: vec3f, v_h: f32) -> vec3f {
    return f0 + (vec3f(1.0) - f0) * pow(clamp(1.0 - v_h, 0.0, 1.0), 5.0);
}

fn p_env_brdf(f0: vec3f, rough: f32, n_v: f32) -> vec3f {
    let c0 = vec4f(-1.0, -0.0275, -0.572, 0.022);
    let c1 = vec4f(1.0, 0.0425, 1.04, -0.04);
    let r = rough * c0 + c1;
    let a004 = min(r.x * r.x, exp2(-9.28 * n_v)) * r.x + r.y;
    let ab = vec2f(-1.04, 1.04) * a004 + r.zw;
    return f0 * ab.x + ab.y;
}

fn p_thin_film(cos_i: f32, thickness_nm: f32, film_ior: f32) -> vec3f {
    let sin_t2 = (1.0 - cos_i * cos_i) / (film_ior * film_ior);
    let cos_t = sqrt(max(1.0 - sin_t2, 0.0));
    let opd = 2.0 * film_ior * thickness_nm * cos_t;
    let phase = 2.0 * PI * opd / vec3f(650.0, 532.0, 450.0) + PI;
    return 0.5 + 0.5 * cos(phase);
}

@vertex
fn vs_sphere(@builtin(vertex_index) v: u32, @builtin(instance_index) inst: u32) -> SphereVsOut {
    let p = spheres[inst];
    let c = p.pos_size.xyz;
    let r = p.pos_size.w;
    var out: SphereVsOut;
    out.center_r = p.pos_size;
    out.prev_energy = p.prev_energy;
    out.color_seed = vec4f(p.color_alpha.rgb, abs(p.vel_seed.w));

    let to_cam = frame.cam_pos.xyz - c;
    let dist = length(to_cam);
    if (dist <= r * 1.08 || r < 1e-4) {
        out.clip = vec4f(2.0, 2.0, 2.0, 1.0);
        out.quad_world = c;
        return out;
    }

    let fwd = to_cam / dist;
    let ref_up = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(fwd.y) > 0.96);
    let right = normalize(cross(ref_up, fwd));
    let up = cross(fwd, right);

    // Exact tangent-cone half-size at the sphere's front plane (c + fwd * r)
    // so perspective silhouettes never clip even at wide focal lengths.
    let corner = array(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0), vec2f(1.0, 1.0))[v];
    let h = r * sqrt(max((dist - r) / (dist + r), 1e-5)) * 1.06;
    let q_world = c + fwd * r + (right * corner.x + up * corner.y) * h;

    out.quad_world = q_world;
    out.clip = frame.view_proj * vec4f(q_world, 1.0);
    return out;
}

@fragment
fn fs_sphere(in: SphereVsOut) -> SphereFragOut {
    let center = in.center_r.xyz;
    let r = in.center_r.w;
    let ro = frame.cam_pos.xyz;
    let rd = normalize(in.quad_world - ro);

    // Exact analytic ray-sphere intersection
    let oc = ro - center;
    let b = dot(oc, rd);
    let c_term = dot(oc, oc) - r * r;
    let disc = b * b - c_term;
    if (disc < 0.0) { discard; }

    let t_hit = -b - sqrt(disc);
    if (t_hit <= frame.cam_pos.w) { discard; }

    let hit = ro + rd * t_hit;
    let n = (hit - center) / r;
    let v = -rd;
    let n_v = max(dot(n, v), 1e-3);

    let seed = in.color_seed.w;
    let energy = in.prev_energy.w;
    let albedo = in.color_seed.rgb;
    let metal = clamp(u.sphere_mat0.x, 0.0, 1.0);
    let rough = clamp(u.sphere_mat0.y * (0.85 + seed * 0.3), 0.04, 0.98);
    let clearcoat = clamp(u.sphere_mat0.z, 0.0, 1.0);
    let irid = clamp(u.sphere_mat0.w, 0.0, 1.0);
    let film_nm = u.sphere_mat1.x + (seed - 0.5) * 110.0;
    let film_ior = u.sphere_mat1.y;
    let sss = clamp(u.sphere_mat1.z, 0.0, 1.0);
    let glow_amt = u.sphere_mat1.w;

    let a = rough * rough;
    let f0_base = mix(vec3f(0.04), albedo, metal);
    let film_tint = p_thin_film(n_v, film_nm, film_ior);
    let f0 = mix(f0_base, mix(f0_base, film_tint, 0.72), irid);
    let diffuse_albedo = albedo * (1.0 - metal);

    var color = vec3f(0.0);
    let n_lights = light_count();
    for (var i = 0u; i < n_lights; i++) {
        let to_l = lights[i].pos.xyz - hit;
        let l = normalize(to_l);
        let raw_nl = dot(n, l);
        let n_l = max(raw_nl, 0.0);
        let rad = spot_radiance(i, hit, n, 4);

        if (n_l > 0.0) {
            let h_vec = normalize(l + v);
            let n_h = max(dot(n, h_vec), 0.0);
            let v_h = max(dot(v, h_vec), 0.0);
            let f_term = p_fresnel(f0, v_h);
            let spec = f_term * (p_d_ggx(n_h, a) * p_v_smith(n_v, n_l, a));
            let diff = diffuse_albedo * (vec3f(1.0) - f_term) / PI;
            var lobe = (diff + spec) * n_l;

            if (clearcoat > 0.01) {
                let cc_a = 0.04 * 0.04;
                let cc_f = 0.04 + 0.96 * pow(1.0 - v_h, 5.0);
                let cc_spec = cc_f * p_d_ggx(n_h, cc_a) * p_v_smith(n_v, n_l, cc_a) * clearcoat;
                lobe = lobe * (1.0 - clearcoat * cc_f * 0.35) + vec3f(cc_spec) * n_l;
            }
            color += rad * lobe;
        }

        // Subsurface scattering: soft wrap + luminous backlit translucency (pearls / jade / amber)
        if (sss > 0.01) {
            let wrap = clamp((raw_nl + 0.55) / 1.55, 0.0, 1.0);
            let back = pow(clamp(dot(v, -l), 0.0, 1.0), 3.0);
            let sss_tint = mix(albedo, vec3f(1.0, 0.62, 0.38), 0.25);
            color += rad * sss_tint * sss * (wrap * 0.22 + back * 0.65);
        }
    }

    // Image-based environment lighting + studio reflection + stage emissive bounce
    let r_dir = reflect(-v, n);
    let spec_env = env_specular(r_dir, rough) * p_env_brdf(f0, rough, n_v);
    let diff_env = diffuse_albedo * (env_diffuse(n) + frame.plume_width.yzw * 0.35);
    color += diff_env + spec_env;

    if (clearcoat > 0.01) {
        let cc_f = 0.04 + 0.96 * pow(1.0 - n_v, 5.0);
        color += env_specular(r_dir, 0.04) * cc_f * clearcoat * 0.85;
    }

    // Sculptural incandescent core + crisp Fresnel rim spark for bloom & energy read
    if (glow_amt > 0.001) {
        let rim = pow(clamp(1.0 - n_v, 0.0, 1.0), 2.8);
        let core_pulse = 0.28 + energy * 0.85;
        let glow_tint = mix(albedo, film_tint, irid * 0.45);
        color += glow_tint * glow_amt * (core_pulse * 0.45 + rim * (0.85 + energy * 0.55)) * u.vol1.z;
    }

    // Exact clip depth & motion vector for TAA, DoF, SSR, and volumetric fog occlusion
    let cur_clip = frame.view_proj * vec4f(hit, 1.0);
    let prev_hit = in.prev_energy.xyz + n * r;
    let prev_clip = frame.prev_view_proj * vec4f(prev_hit, 1.0);
    let cur_ndc = cur_clip.xy / cur_clip.w;
    let prev_ndc = prev_clip.xy / prev_clip.w;

    var out: SphereFragOut;
    out.color = vec4f(max(color, vec3f(0.0)), 1.0);
    out.norm_rough = vec4f(n, rough);
    out.velocity = (cur_ndc - prev_ndc) * vec2f(0.5, -0.5);
    out.depth = clamp(cur_clip.z / cur_clip.w, 0.0, 1.0);
    return out;
}
"#;

const SPHERE_SHADOW_WGSL: &str = r#"
@group(0) @binding(0) var<uniform> light_view_proj: mat4x4f;
@group(1) @binding(0) var<storage, read> spheres: array<DrawParticle>;

struct ShadowOut {
    @builtin(position) clip: vec4f,
    @location(0) uv: vec2f,
};

@vertex
fn vs_sphere_shadow(@builtin(vertex_index) v: u32, @builtin(instance_index) inst: u32) -> ShadowOut {
    let p = spheres[inst];
    let c = p.pos_size.xyz;
    let r = p.pos_size.w;
    let center_clip = light_view_proj * vec4f(c, 1.0);
    var out: ShadowOut;
    if (center_clip.w <= 0.1 || r < 1e-4) {
        out.clip = vec4f(2.0, 2.0, 2.0, 1.0);
        out.uv = vec2f(0.0);
        return out;
    }
    let corner = array(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0), vec2f(1.0, 1.0))[v];
    // Exact perspective clip-space extents of a sphere of radius r under an orthonormal look_at * perspective matrix.
    let rx = length(vec3f(light_view_proj[0][0], light_view_proj[1][0], light_view_proj[2][0])) * r;
    let ry = length(vec3f(light_view_proj[0][1], light_view_proj[1][1], light_view_proj[2][1])) * r;
    out.clip = vec4f(center_clip.x + corner.x * rx, center_clip.y + corner.y * ry, center_clip.z, center_clip.w);
    out.uv = corner;
    return out;
}

@fragment
fn fs_sphere_shadow(in: ShadowOut) {
    if (dot(in.uv, in.uv) > 1.0) { discard; }
}
"#;

const VOLUMETRIC_WGSL: &str = r#"
@group(1) @binding(0) var<uniform> u: ParticleUniforms;
@group(1) @binding(1) var<storage, read> volumetrics: array<DrawParticle>;

struct VolVsOut {
    @builtin(position) clip: vec4f,
    @location(0) uv: vec2f,
    @location(1) world: vec3f,
    @location(2) @interpolate(flat) color_alpha: vec4f,
    @location(3) @interpolate(flat) tags: vec4f, // x = seed, y = energy, z = kind (0 puff, 1 streak), w = radius
};

@vertex
fn vs_volumetric(@builtin(vertex_index) v: u32, @builtin(instance_index) inst: u32) -> VolVsOut {
    let p = volumetrics[inst];
    let c = p.pos_size.xyz;
    let r = p.pos_size.w;
    let vel = p.vel_seed.xyz;
    let is_streak = p.vel_seed.w < 0.0;
    let seed = abs(p.vel_seed.w);

    let cam_right = vec3f(frame.view[0][0], frame.view[1][0], frame.view[2][0]);
    let cam_up = vec3f(frame.view[0][1], frame.view[1][1], frame.view[2][1]);
    let corner = array(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0), vec2f(1.0, 1.0))[v];

    var offset = vec3f(0.0);
    if (is_streak) {
        let vx = dot(vel, cam_right);
        let vy = dot(vel, cam_up);
        let v2 = vec2f(vx, vy);
        let spd2 = length(v2);
        let axis2 = select(vec2f(0.0, 1.0), v2 / spd2, spd2 > 1e-3);
        let perp2 = vec2f(-axis2.y, axis2.x);
        let along = cam_right * axis2.x + cam_up * axis2.y;
        let across = cam_right * perp2.x + cam_up * perp2.y;
        let half_len = r * (1.35 + min(spd2 * u.vol1.y * 4.2, 22.0));
        let half_w = r * 0.55;
        // Trail behind the moving head
        offset = along * (corner.x * half_len - half_len * 0.35) + across * (corner.y * half_w);
    } else {
        // Gentle per-puff billboard spin so neighboring volumetric clouds never align
        let ang = seed * 6.2831853 + u.time_dt.z * (0.12 + 0.14 * (seed - 0.5));
        let ca = cos(ang); let sa = sin(ang);
        let rc = vec2f(corner.x * ca - corner.y * sa, corner.x * sa + corner.y * ca);
        let puff_r = r * 1.95;
        offset = (cam_right * rc.x + cam_up * rc.y) * puff_r;
    }

    let world = c + offset;
    var out: VolVsOut;
    out.clip = frame.view_proj * vec4f(world, 1.0);
    out.uv = corner;
    out.world = world;
    out.color_alpha = p.color_alpha;
    out.tags = vec4f(seed, p.prev_energy.w, select(0.0, 1.0, is_streak), r);
    return out;
}

@fragment
fn fs_volumetric(in: VolVsOut) -> @location(0) vec4f {
    let seed = in.tags.x;
    let energy = in.tags.y;
    let is_streak = in.tags.z > 0.5;
    let base_color = in.color_alpha.rgb;
    let life_env = in.color_alpha.w;
    let brightness = u.vol1.z;

    if (is_streak) {
        // Velocity-aligned luminous filament: bright head, silky plasma tail
        let x = in.uv.x; // -1 tail .. +1 head
        let y2 = in.uv.y * in.uv.y;
        let taper = smoothstep(-1.0, 0.55, x) * (1.0 - smoothstep(0.65, 1.0, x));
        let core = exp(-y2 * 14.0) * smoothstep(-0.6, 0.8, x);
        let halo = exp(-y2 * 2.6) * taper;
        let shimmer = 0.82 + 0.18 * sin(x * 11.0 - u.time_dt.z * 9.0 + seed * 31.0);
        let hot = mix(base_color, vec3f(1.0, 0.98, 0.94), clamp(core * 0.72 + energy * 0.2, 0.0, 0.85));
        let rad = hot * (core * 1.85 + halo * 0.65) * shimmer * life_env * brightness * (0.85 + energy * 0.75);
        if (max(rad.r, max(rad.g, rad.b)) < 1e-4) { discard; }
        // Pure additive premultiplied HDR
        return vec4f(rad, 0.0);
    }

    // Backlit 3D Volumetric Cloud / Nebula Puff
    let r2 = dot(in.uv, in.uv);
    if (r2 >= 1.0) { discard; }
    let z = sqrt(max(0.0, 1.0 - r2));
    let radial = pow(1.0 - r2, 1.55);

    // 3D billowing fBm cloud structure inside the spherical puff
    let billow_amt = clamp(u.vol1.x, 0.0, 1.0);
    var density = radial;
    var n_bend = vec3f(0.0);
    if (billow_amt > 0.01) {
        let p3 = vec3f(in.uv * 2.15, z * 1.45) + vec3f(seed * 17.3, seed * 29.1 - u.time_dt.z * 0.18, seed * 11.7);
        let n0 = fbm(p3);
        let nx = fbm(p3 + vec3f(0.18, 0.0, 0.0)) - n0;
        let ny = fbm(p3 + vec3f(0.0, 0.18, 0.0)) - n0;
        let billow_mask = smoothstep(0.24, 0.78, n0 * 0.88 + radial * 0.42);
        density = radial * mix(1.0, billow_mask * 1.45, billow_amt);
        n_bend = vec3f(-nx, -ny, 0.0) * (2.6 * billow_amt);
    }
    if (density <= 0.004) { discard; }

    // Camera-aligned spherical puff normal bent by billow gradient into world space
    let cam_right = vec3f(frame.view[0][0], frame.view[1][0], frame.view[2][0]);
    let cam_up = vec3f(frame.view[0][1], frame.view[1][1], frame.view[2][1]);
    let cam_fwd = -vec3f(frame.view[0][2], frame.view[1][2], frame.view[2][2]);
    let n_local = normalize(vec3f(in.uv, z) + n_bend);
    let n_world = normalize(cam_right * n_local.x + cam_up * n_local.y - cam_fwd * n_local.z);
    let v = normalize(frame.cam_pos.xyz - in.world);

    // Volumetric lighting: Henyey-Greenstein Mie forward scatter + Beer-Lambert self-shadowing
    let g = mix(0.24, 0.78, clamp(u.vol0.w, 0.0, 1.0));
    let optical = density * u.vol0.z * 2.2;
    var scatter = vec3f(0.0);
    let n_lights = light_count();
    for (var i = 0u; i < n_lights; i++) {
        let l = normalize(lights[i].pos.xyz - in.world);
        let rad = spot_radiance(i, in.world, l, 1);
        let cos_t = dot(-l, -v);
        let phase = henyey_greenstein(cos_t, g) * 5.2;
        let crown = clamp(dot(n_world, l) * 0.5 + 0.5, 0.0, 1.0);
        let self_trans = exp(-optical * (0.78 - 0.58 * crown));
        let silver_lining = pow(clamp(cos_t, 0.0, 1.0), 4.0) * (1.0 - density * 0.55) * u.vol0.w * 1.4;
        scatter += rad * (phase * self_trans + silver_lining) * (0.35 + 0.65 * crown);
    }

    // Soft ambient sky scatter + gentle incandescent nebula core
    let amb = env_diffuse(n_world) * 0.85;
    let core_glow = base_color * (0.14 + energy * 0.38) * pow(z, 1.6) * brightness;
    let lit = base_color * (scatter + amb) * brightness + core_glow;

    // Premultiplied alpha: vol_opacity 0 = pure additive plasma; 0.35..0.85 = backlit 3D clouds!
    let alpha_eff = clamp(density * life_env * u.vol0.z * 0.42, 0.0, 0.92);
    let absorb = clamp(alpha_eff * u.vol0.y, 0.0, 0.88);
    return vec4f(lit * alpha_eff, absorb);
}
"#;

fn groups_2d(count: u32) -> (u32, u32) {
    let total = count.div_ceil(256).max(1);
    let x = total.min(65_535);
    let y = total.div_ceil(x);
    (x, y)
}

/// Shared pipelines owned by `GhostForge` for all `ParticleSystem` instances.
pub(crate) struct ParticlePass {
    sim_layout: wgpu::BindGroupLayout,
    draw_layout: wgpu::BindGroupLayout,
    shadow_layout: wgpu::BindGroupLayout,
    fluid_sampler: wgpu::Sampler,
    reset: wgpu::ComputePipeline,
    init: wgpu::ComputePipeline,
    simulate: wgpu::ComputePipeline,
    spheres: wgpu::RenderPipeline,
    sphere_shadows: wgpu::RenderPipeline,
    volumetrics: wgpu::RenderPipeline,
}

impl ParticlePass {
    pub(crate) fn new(
        device: &wgpu::Device,
        lit_layout: &wgpu::BindGroupLayout,
        shadow_frame_layout: &wgpu::BindGroupLayout,
    ) -> Self {
        let storage_rw = |binding| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::COMPUTE,
            ty: wgpu::BindingType::Buffer {
                ty: wgpu::BufferBindingType::Storage { read_only: false },
                has_dynamic_offset: false,
                min_binding_size: None,
            },
            count: None,
        };
        let sim_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Particle Sim Layout"),
            entries: &[
                uniform_layout_entry(0, wgpu::ShaderStages::COMPUTE),
                storage_rw(1),
                storage_rw(2),
                storage_rw(3),
                storage_rw(4),
                wgpu::BindGroupLayoutEntry {
                    binding: 5,
                    visibility: wgpu::ShaderStages::COMPUTE,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D3,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 6,
                    visibility: wgpu::ShaderStages::COMPUTE,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
            ],
        });
        let draw_vis = wgpu::ShaderStages::VERTEX | wgpu::ShaderStages::FRAGMENT;
        let draw_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Particle Draw Layout"),
            entries: &[
                uniform_layout_entry(0, draw_vis),
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::VERTEX,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Storage { read_only: true },
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
            ],
        });
        let shadow_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Particle Shadow Layout"),
            entries: &[wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::VERTEX,
                ty: wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Storage { read_only: true },
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
                count: None,
            }],
        });
        let fluid_sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("Forge Particle Fluid Sampler"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            mipmap_filter: wgpu::MipmapFilterMode::Linear,
            ..Default::default()
        });

        let sim_src = format!("{FRAME_PRELUDE}{LIGHT_FNS}{COMMON_STRUCTS_WGSL}{SIM_WGSL}");
        let sim_module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Forge Particle Compute"),
            source: wgpu::ShaderSource::Wgsl(sim_src.into()),
        });
        let sim_pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("Forge Particle Compute Layout"),
            bind_group_layouts: &[Some(lit_layout), Some(&sim_layout)],
            immediate_size: 0,
        });
        let make_cp = |label: &str, entry: &str| {
            device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: Some(label),
                layout: Some(&sim_pl),
                module: &sim_module,
                entry_point: Some(entry),
                compilation_options: Default::default(),
                cache: None,
            })
        };
        let reset = make_cp("Forge Particle Reset", "reset");
        let init = make_cp("Forge Particle Init", "init");
        let simulate = make_cp("Forge Particle Simulate", "simulate");

        let sphere_src = format!("{FRAME_PRELUDE}{LIGHT_FNS}{COMMON_STRUCTS_WGSL}{SPHERE_WGSL}");
        let sphere_module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Forge Particle Spheres"),
            source: wgpu::ShaderSource::Wgsl(sphere_src.into()),
        });
        let draw_pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("Forge Particle Draw Pipeline Layout"),
            bind_group_layouts: &[Some(lit_layout), Some(&draw_layout)],
            immediate_size: 0,
        });
        let sphere_targets = [
            Some(wgpu::ColorTargetState { format: HDR_FORMAT, blend: None, write_mask: wgpu::ColorWrites::ALL }),
            Some(wgpu::ColorTargetState { format: NORMAL_FORMAT, blend: None, write_mask: wgpu::ColorWrites::ALL }),
            Some(wgpu::ColorTargetState { format: VELOCITY_FORMAT, blend: None, write_mask: wgpu::ColorWrites::ALL }),
        ];
        let spheres = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Forge Particle Spheres"),
            layout: Some(&draw_pl),
            vertex: wgpu::VertexState {
                module: &sphere_module,
                entry_point: Some("vs_sphere"),
                compilation_options: Default::default(),
                buffers: &[],
            },
            primitive: wgpu::PrimitiveState {
                topology: wgpu::PrimitiveTopology::TriangleStrip,
                ..Default::default()
            },
            depth_stencil: Some(wgpu::DepthStencilState {
                format: DEPTH_FORMAT,
                depth_write_enabled: Some(true),
                depth_compare: Some(wgpu::CompareFunction::Less),
                stencil: Default::default(),
                bias: Default::default(),
            }),
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &sphere_module,
                entry_point: Some("fs_sphere"),
                compilation_options: Default::default(),
                targets: &sphere_targets,
            }),
            multiview_mask: None,
            cache: None,
        });

        let shadow_src = format!("{COMMON_STRUCTS_WGSL}{SPHERE_SHADOW_WGSL}");
        let shadow_module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Forge Particle Sphere Shadow"),
            source: wgpu::ShaderSource::Wgsl(shadow_src.into()),
        });
        let shadow_pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("Forge Particle Shadow Pipeline Layout"),
            bind_group_layouts: &[Some(shadow_frame_layout), Some(&shadow_layout)],
            immediate_size: 0,
        });
        let sphere_shadows = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Forge Particle Sphere Shadows"),
            layout: Some(&shadow_pl),
            vertex: wgpu::VertexState {
                module: &shadow_module,
                entry_point: Some("vs_sphere_shadow"),
                compilation_options: Default::default(),
                buffers: &[],
            },
            primitive: wgpu::PrimitiveState {
                topology: wgpu::PrimitiveTopology::TriangleStrip,
                ..Default::default()
            },
            depth_stencil: Some(wgpu::DepthStencilState {
                format: DEPTH_FORMAT,
                depth_write_enabled: Some(true),
                depth_compare: Some(wgpu::CompareFunction::Less),
                stencil: Default::default(),
                bias: wgpu::DepthBiasState { constant: 2, slope_scale: 2.0, clamp: 0.0 },
            }),
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &shadow_module,
                entry_point: Some("fs_sphere_shadow"),
                compilation_options: Default::default(),
                targets: &[],
            }),
            multiview_mask: None,
            cache: None,
        });

        let vol_src = format!("{FRAME_PRELUDE}{LIGHT_FNS}{COMMON_STRUCTS_WGSL}{VOLUMETRIC_WGSL}");
        let vol_module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Forge Particle Volumetrics"),
            source: wgpu::ShaderSource::Wgsl(vol_src.into()),
        });
        let premul = wgpu::BlendState {
            color: wgpu::BlendComponent {
                src_factor: wgpu::BlendFactor::One,
                dst_factor: wgpu::BlendFactor::OneMinusSrcAlpha,
                operation: wgpu::BlendOperation::Add,
            },
            alpha: wgpu::BlendComponent {
                src_factor: wgpu::BlendFactor::One,
                dst_factor: wgpu::BlendFactor::OneMinusSrcAlpha,
                operation: wgpu::BlendOperation::Add,
            },
        };
        let vol_targets = [
            Some(wgpu::ColorTargetState { format: HDR_FORMAT, blend: Some(premul), write_mask: wgpu::ColorWrites::ALL }),
            Some(wgpu::ColorTargetState { format: NORMAL_FORMAT, blend: None, write_mask: wgpu::ColorWrites::empty() }),
            Some(wgpu::ColorTargetState { format: VELOCITY_FORMAT, blend: None, write_mask: wgpu::ColorWrites::empty() }),
        ];
        let volumetrics = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Forge Particle Volumetrics"),
            layout: Some(&draw_pl),
            vertex: wgpu::VertexState {
                module: &vol_module,
                entry_point: Some("vs_volumetric"),
                compilation_options: Default::default(),
                buffers: &[],
            },
            primitive: wgpu::PrimitiveState {
                topology: wgpu::PrimitiveTopology::TriangleStrip,
                ..Default::default()
            },
            depth_stencil: Some(wgpu::DepthStencilState {
                format: DEPTH_FORMAT,
                depth_write_enabled: Some(false),
                depth_compare: Some(wgpu::CompareFunction::LessEqual),
                stencil: Default::default(),
                bias: Default::default(),
            }),
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &vol_module,
                entry_point: Some("fs_volumetric"),
                compilation_options: Default::default(),
                targets: &vol_targets,
            }),
            multiview_mask: None,
            cache: None,
        });

        Self {
            sim_layout,
            draw_layout,
            shadow_layout,
            fluid_sampler,
            reset,
            init,
            simulate,
            spheres,
            sphere_shadows,
            volumetrics,
        }
    }

    pub(crate) fn prepare<'a>(
        &self,
        device: &wgpu::Device,
        sys: &'a ParticleSystem,
        fluid_view: &wgpu::TextureView,
    ) -> PreparedParticleSystem<'a> {
        let sim_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Forge Particle Sim Bind"),
            layout: &self.sim_layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: sys.uniforms.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: sys.state.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 2, resource: sys.spheres.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 3, resource: sys.volumetrics.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 4, resource: sys.args.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 5, resource: wgpu::BindingResource::TextureView(fluid_view) },
                wgpu::BindGroupEntry { binding: 6, resource: wgpu::BindingResource::Sampler(&self.fluid_sampler) },
            ],
        });
        PreparedParticleSystem { sys, sim_group }
    }

    pub(crate) fn encode_simulate(
        &self,
        encoder: &mut wgpu::CommandEncoder,
        lit_group: &wgpu::BindGroup,
        systems: &[PreparedParticleSystem<'_>],
    ) {
        if systems.is_empty() {
            return;
        }
        let slot = crate::pass_timing::slot("forge-particles-sim");
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
            label: Some("Forge Particle Systems"),
            timestamp_writes: crate::pass_timing::compute_writes(&slot),
        });
        pass.set_bind_group(0, lit_group, &[]);
        for item in systems {
            let (x, y) = groups_2d(item.sys.count);
            pass.set_bind_group(1, &item.sim_group, &[]);
            pass.set_pipeline(&self.reset);
            pass.dispatch_workgroups(1, 1, 1);
            if item.sys.needs_init {
                pass.set_pipeline(&self.init);
                pass.dispatch_workgroups(x, y, 1);
            }
            pass.set_pipeline(&self.simulate);
            pass.dispatch_workgroups(x, y, 1);
        }
    }

    pub(crate) fn encode_shadows(
        &self,
        encoder: &mut wgpu::CommandEncoder,
        shadow_view: &wgpu::TextureView,
        light_group: &wgpu::BindGroup,
        systems: &[PreparedParticleSystem<'_>],
    ) {
        if !systems.iter().any(|s| s.sys.casts_sphere_shadows()) {
            return;
        }
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("Forge Particle Sphere Shadow"),
            color_attachments: &[],
            depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                view: shadow_view,
                depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store }),
                stencil_ops: None,
            }),
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });
        pass.set_pipeline(&self.sphere_shadows);
        pass.set_bind_group(0, light_group, &[]);
        for item in systems.iter().filter(|s| s.sys.casts_sphere_shadows()) {
            pass.set_bind_group(1, &item.sys.shadow_group, &[]);
            pass.draw_indirect(&item.sys.args, 0);
        }
    }

    pub(crate) fn draw_spheres(
        &self,
        pass: &mut wgpu::RenderPass,
        lit_group: &wgpu::BindGroup,
        systems: &[PreparedParticleSystem<'_>],
    ) {
        if !systems.iter().any(|s| s.sys.has_spheres()) {
            return;
        }
        pass.set_bind_group(0, lit_group, &[]);
        pass.set_pipeline(&self.spheres);
        for item in systems.iter().filter(|s| s.sys.has_spheres()) {
            pass.set_bind_group(1, &item.sys.sphere_draw_group, &[]);
            pass.draw_indirect(&item.sys.args, 0);
        }
    }

    pub(crate) fn draw_volumetrics(
        &self,
        pass: &mut wgpu::RenderPass,
        lit_group: &wgpu::BindGroup,
        systems: &[PreparedParticleSystem<'_>],
    ) {
        if !systems.iter().any(|s| s.sys.has_volumetrics()) {
            return;
        }
        pass.set_bind_group(0, lit_group, &[]);
        pass.set_pipeline(&self.volumetrics);
        for item in systems.iter().filter(|s| s.sys.has_volumetrics()) {
            pass.set_bind_group(1, &item.sys.vol_draw_group, &[]);
            pass.draw_indirect(&item.sys.args, 16);
        }
    }
}

pub(crate) struct PreparedParticleSystem<'a> {
    sys: &'a ParticleSystem,
    sim_group: wgpu::BindGroup,
}

/// Live GPU state for one particle system instance.
pub(crate) struct ParticleSystem {
    count: u32,
    seed: u32,
    last_emitter: EmitterShape,
    render_mode: RenderMode,
    sphere_share: f32,
    sphere_shadows: bool,
    needs_init: bool,
    last_time: Option<f32>,
    sim_time: f32,
    prev_model: Mat4,
    shock: Shock,
    smooth_swell: f32,
    smooth_pulse: f32,
    state: wgpu::Buffer,
    spheres: wgpu::Buffer,
    volumetrics: wgpu::Buffer,
    args: wgpu::Buffer,
    uniforms: wgpu::Buffer,
    sphere_draw_group: wgpu::BindGroup,
    vol_draw_group: wgpu::BindGroup,
    shadow_group: wgpu::BindGroup,
}

impl ParticleSystem {
    pub(crate) fn new(device: &wgpu::Device, pass: &ParticlePass, spec: &ParticleSpec) -> Self {
        let count = spec.count.clamp(MIN_PARTICLES, MAX_PARTICLES);
        let sim_bytes = (count as u64) * (std::mem::size_of::<SimParticle>() as u64);
        let draw_bytes = (count as u64) * (std::mem::size_of::<DrawParticle>() as u64);
        let state = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge Particle State"),
            size: sim_bytes,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let spheres = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge Particle Spheres"),
            size: draw_bytes,
            usage: wgpu::BufferUsages::STORAGE,
            mapped_at_creation: false,
        });
        let volumetrics = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge Particle Volumetrics"),
            size: draw_bytes,
            usage: wgpu::BufferUsages::STORAGE,
            mapped_at_creation: false,
        });
        let initial_args: [u32; 8] = [4, 0, 0, 0, 4, 0, 0, 0];
        let args = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("Forge Particle Indirect Args"),
            contents: bytemuck::cast_slice(&initial_args),
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::INDIRECT | wgpu::BufferUsages::COPY_SRC,
        });
        let uniforms = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge Particle Uniforms"),
            size: std::mem::size_of::<ParticleUniforms>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let sphere_draw_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Forge Particle Sphere Draw Bind"),
            layout: &pass.draw_layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: uniforms.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: spheres.as_entire_binding() },
            ],
        });
        let vol_draw_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Forge Particle Vol Draw Bind"),
            layout: &pass.draw_layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: uniforms.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: volumetrics.as_entire_binding() },
            ],
        });
        let shadow_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Forge Particle Shadow Bind"),
            layout: &pass.shadow_layout,
            entries: &[wgpu::BindGroupEntry { binding: 0, resource: spheres.as_entire_binding() }],
        });
        Self {
            count,
            seed: spec.seed,
            last_emitter: spec.emitter,
            render_mode: spec.render_mode,
            sphere_share: spec.sphere_share,
            sphere_shadows: spec.sphere_shadows,
            needs_init: true,
            last_time: None,
            sim_time: 0.0,
            prev_model: IDENTITY,
            shock: Shock::default(),
            smooth_swell: 0.0,
            smooth_pulse: 0.0,
            state,
            spheres,
            volumetrics,
            args,
            uniforms,
            sphere_draw_group,
            vol_draw_group,
            shadow_group,
        }
    }

    pub(crate) fn matches_pool(&self, spec: &ParticleSpec) -> bool {
        self.count == spec.count.clamp(MIN_PARTICLES, MAX_PARTICLES)
    }

    pub(crate) fn has_spheres(&self) -> bool {
        match self.render_mode {
            RenderMode::Spheres => true,
            RenderMode::Hybrid => self.sphere_share > 0.005,
            RenderMode::Volumetric | RenderMode::Streaks => false,
        }
    }

    pub(crate) fn casts_sphere_shadows(&self) -> bool {
        self.sphere_shadows && self.has_spheres()
    }

    pub(crate) fn has_volumetrics(&self) -> bool {
        match self.render_mode {
            RenderMode::Volumetric | RenderMode::Streaks => true,
            RenderMode::Hybrid => self.sphere_share < 0.995,
            RenderMode::Spheres => false,
        }
    }

    pub(crate) fn memory_bytes(&self) -> u64 {
        self.state.size() + self.spheres.size() + self.volumetrics.size() + self.args.size() + self.uniforms.size()
    }

    /// Update uniforms, dynamic orbital cluster nuclei, smooth audio envelopes,
    /// and Conduct shockwaves for the current frame.
    pub(crate) fn update(
        &mut self,
        queue: &wgpu::Queue,
        spec: &ParticleSpec,
        model: Mat4,
        time: f32,
        has_fluid: bool,
        loop_period: f32,
    ) {
        let dt = match self.last_time {
            Some(prev) if time >= prev && (time - prev) < 0.5 => (time - prev).min(0.05),
            Some(_) => {
                // Seek or backwards jump: re-seed cleanly so scrub/loop never stalls.
                self.needs_init = true;
                1.0 / 60.0
            }
            None => {
                self.needs_init = true;
                1.0 / 60.0
            }
        };
        if self.seed != spec.seed || self.last_emitter != spec.emitter {
            self.seed = spec.seed;
            self.last_emitter = spec.emitter;
            self.needs_init = true;
        }
        self.last_time = Some(time);
        self.sim_time += dt * spec.speed.max(0.05);
        self.render_mode = spec.render_mode;
        self.sphere_share = spec.sphere_share;
        self.sphere_shadows = spec.sphere_shadows;

        // Smooth audio envelopes (when AudioMotion is active it's already eased;
        // raw bands get gentle memory smoothing so particles never jitter).
        let raw_swell = if spec.motion.active { spec.motion.swell } else { spec.bands[0] };
        let raw_pulse = if spec.motion.active { spec.motion.pulse } else { spec.bands[1] };
        let alpha = (1.0 - spec.memory.clamp(0.0, 0.96).powf((dt * 12.0).max(0.05))).clamp(0.05, 1.0);
        self.smooth_swell += (raw_swell - self.smooth_swell) * alpha;
        self.smooth_pulse += (raw_pulse - self.smooth_pulse) * (alpha * 1.4).min(1.0);

        let shock_origin = active_conduct_center(&spec.conduct).unwrap_or(spec.emitter_pos);
        self.shock.step(spec.conduct.shake, shock_origin, dt);

        let clusters = compute_clusters(spec, self.sim_time, self.smooth_swell, self.smooth_pulse, loop_period);
        let uniforms = ParticleUniforms {
            model,
            prev_model: if self.needs_init { model } else { self.prev_model },
            time_dt: [time, dt, self.sim_time, spec.seed as f32],
            emitter0: [spec.emitter_pos[0], spec.emitter_pos[1], spec.emitter_pos[2], spec.emitter as u32 as f32],
            emitter1: [spec.emitter_radius, spec.emitter_spread, spec.initial_speed, spec.rate],
            life_burst: [spec.life_min, spec.life_max, spec.burst, self.count as f32],
            motion0: [spec.speed, spec.curl_strength, spec.curl_scale, spec.curl_speed],
            motion1: [spec.vortex_strength, spec.vortex_pull, spec.gravity, spec.drag],
            motion2: [spec.fluid_drag, spec.bounds_radius, self.smooth_swell, self.smooth_pulse],
            audio_ext: [spec.audio, spec.memory, spec.motion.glide, spec.motion.morph],
            cluster0: [spec.cluster_count as f32, spec.cluster_cohesion, spec.cluster_orbit, spec.cluster_spread],
            cluster1: [spec.cluster_speed, spec.cluster_radius, spec.cluster_migration, loop_period.max(0.0)],
            render0: [spec.render_mode as u32 as f32, spec.sphere_share, spec.sphere_size, spec.sphere_size_var],
            sphere_mat0: [spec.sphere_metallic, spec.sphere_roughness, spec.sphere_clearcoat, spec.sphere_iridescence],
            sphere_mat1: [spec.film_thickness_nm, spec.film_ior, spec.sphere_sss, spec.sphere_glow],
            vol0: [spec.vol_size, spec.vol_opacity, spec.vol_density, spec.vol_scatter],
            vol1: [spec.vol_billow, spec.streak_length, spec.brightness, spec.color_mode as u32 as f32],
            color_a: [spec.color_a[0], spec.color_a[1], spec.color_a[2], if has_fluid { 1.0 } else { 0.0 }],
            color_b: [spec.color_b[0], spec.color_b[1], spec.color_b[2], if spec.sphere_shadows { 1.0 } else { 0.0 }],
            color_c: [spec.color_c[0], spec.color_c[1], spec.color_c[2], if spec.conduct.swirl { 1.0 } else { 0.0 }],
            forces: spec.conduct.forces,
            shock: [self.shock.origin[0], self.shock.origin[1], self.shock.origin[2], self.shock.speed],
            clusters,
        };
        queue.write_buffer(&self.uniforms, 0, bytemuck::bytes_of(&uniforms));
        self.prev_model = model;
    }

    pub(crate) fn mark_initialized(&mut self) {
        self.needs_init = false;
    }
}

fn active_conduct_center(c: &Conduct) -> Option<[f32; 3]> {
    let mut sum = [0.0f32; 3];
    let mut n = 0.0f32;
    for f in c.forces {
        if f[3] != 0.0 {
            sum[0] += f[0];
            sum[1] += f[1];
            sum[2] += f[2];
            n += 1.0;
        }
    }
    (n > 0.0).then_some([sum[0] / n, sum[1] / n, sum[2] / n])
}

/// Choreographed 3D orbital paths for up to `MAX_CLUSTERS` dynamic nuclei.
/// Uses golden-angle spherical harmonics + smooth audio breathing (plus exact
/// harmonic snapping when `loop_period > 0`).
fn compute_clusters(
    spec: &ParticleSpec,
    sim_time: f32,
    swell: f32,
    pulse: f32,
    loop_period: f32,
) -> [[f32; 4]; MAX_CLUSTERS] {
    let mut out = [[spec.emitter_pos[0], spec.emitter_pos[1], spec.emitter_pos[2], 1.0]; MAX_CLUSTERS];
    let n = (spec.cluster_count as usize).clamp(1, MAX_CLUSTERS);
    let w_base = loop_freq(spec.cluster_speed.max(0.02) * 0.9, loop_period);
    let breath = 1.0 + swell * 0.22 * spec.audio.min(2.0) + pulse * 0.14 * spec.audio.min(2.0);
    let spread = spec.cluster_spread * breath;
    let golden = 2.399_963_2_f32;

    for (k, slot) in out.iter_mut().take(n).enumerate() {
        if n == 1 {
            *slot = [
                spec.emitter_pos[0],
                spec.emitter_pos[1] + (sim_time * w_base).sin() * 0.14 * spread,
                spec.emitter_pos[2],
                1.0,
            ];
            continue;
        }
        let kf = k as f32;
        let frac = (kf + 0.5) / (n as f32);
        let dir_sign = if k % 2 == 0 { 1.0 } else { -1.0 };
        let w1 = loop_freq(w_base * (0.72 + (k % 4) as f32 * 0.19) * dir_sign, loop_period);
        let w2 = loop_freq(w_base * (0.48 + (k % 3) as f32 * 0.23), loop_period);
        let az = kf * golden + sim_time * w1;
        let elev = (frac * 2.0 - 1.0) * 0.62 + (sim_time * w2 + kf * 1.37).sin() * 0.28;
        let ring_r = spread * (0.58 + 0.42 * (kf * 1.618 + sim_time * w2 * 0.5).cos().abs());
        // Audio Lab polyphonic notes gently lift individual clusters
        let note_lift = if spec.motion.active {
            let note = spec.motion.notes[k % 4];
            (note[0] - 0.5) * note[1] * 0.55
        } else {
            0.0
        };
        let x = spec.emitter_pos[0] + az.cos() * elev.cos() * ring_r;
        let y = (spec.emitter_pos[1] + elev.sin() * spread * 0.62 + note_lift).max(0.32);
        let z = spec.emitter_pos[2] + az.sin() * elev.cos() * ring_r * 0.88;
        let radius_scale = 0.78 + 0.42 * ((kf * 1.9 + sim_time * w2).sin() * 0.5 + 0.5);
        *slot = [x, y, z, radius_scale];
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ghost_forge::{Ambient, FogSettings, ForgeScene, GhostForge, OpticsSettings, SpotLight, camera::Camera, gbuffer, read_texture, test_gpu_core_limits};

    fn validate_wgsl(label: &str, src: &str) {
        let module = naga::front::wgsl::parse_str(src)
            .unwrap_or_else(|e| panic!("{label} WGSL parse failed:\n{}", e.emit_to_string(src)));
        let mut validator = naga::valid::Validator::new(
            naga::valid::ValidationFlags::all(),
            naga::valid::Capabilities::all(),
        );
        validator
            .validate(&module)
            .unwrap_or_else(|e| panic!("{label} WGSL validation failed:\n{e:?}"));
    }

    #[test]
    fn particles_wgsl_validates() {
        validate_wgsl(
            "particles sim",
            &format!("{FRAME_PRELUDE}{LIGHT_FNS}{COMMON_STRUCTS_WGSL}{SIM_WGSL}"),
        );
        validate_wgsl(
            "particles spheres",
            &format!("{FRAME_PRELUDE}{LIGHT_FNS}{COMMON_STRUCTS_WGSL}{SPHERE_WGSL}"),
        );
        validate_wgsl(
            "particles sphere shadow",
            &format!("{COMMON_STRUCTS_WGSL}{SPHERE_SHADOW_WGSL}"),
        );
        validate_wgsl(
            "particles volumetrics",
            &format!("{FRAME_PRELUDE}{LIGHT_FNS}{COMMON_STRUCTS_WGSL}{VOLUMETRIC_WGSL}"),
        );
    }

    #[test]
    fn particles_spec_parses_and_clamps() {
        let v = serde_json::json!({
            "kind": "particleSystem",
            "count": 9999999,
            "emitter": "vortexDisc",
            "renderMode": "hybrid",
            "colorMode": "temperature",
            "clusterCount": 99,
            "sphereShare": 0.45,
            "sphereSize": 0.04,
            "sphereIridescence": 0.8,
            "volOpacity": 0.42,
            "volScatter": 0.85,
            "colorA": [0.1, 0.5, 1.0],
            "colorB": [1.0, 0.4, 0.1],
            "colorC": [1.0, 1.0, 0.9]
        });
        let spec = ParticleSpec::parse(&v);
        assert_eq!(spec.count, MAX_PARTICLES);
        assert_eq!(spec.emitter, EmitterShape::VortexDisc);
        assert_eq!(spec.render_mode, RenderMode::Hybrid);
        assert_eq!(spec.color_mode, ColorMode::Temperature);
        assert_eq!(spec.cluster_count, MAX_CLUSTERS as u32);
        assert!((spec.sphere_share - 0.45).abs() < 1e-5);
        assert!((spec.vol_opacity - 0.42).abs() < 1e-5);
    }

    fn flagship_lights() -> Vec<SpotLight> {
        vec![
            SpotLight {
                position: [-3.4, 4.6, 3.2],
                target: [0.0, 1.4, 0.0],
                color: [1.0, 0.92, 0.82],
                intensity: 34.0,
                inner_angle: 18.0f32.to_radians(),
                outer_angle: 46.0f32.to_radians(),
                gobo: 0.0,
                gobo_scale: 2.0,
                softness: 1.8,
                casts_shadow: true,
            },
            SpotLight {
                position: [3.6, 3.8, -2.4],
                target: [0.0, 1.4, 0.0],
                color: [0.36, 0.72, 1.0],
                intensity: 28.0,
                inner_angle: 20.0f32.to_radians(),
                outer_angle: 52.0f32.to_radians(),
                gobo: 0.0,
                gobo_scale: 2.0,
                softness: 1.8,
                casts_shadow: true,
            },
            SpotLight {
                position: [0.4, 2.8, -4.4],
                target: [0.0, 1.4, 0.0],
                color: [1.0, 0.46, 0.24],
                intensity: 32.0,
                inner_angle: 18.0f32.to_radians(),
                outer_angle: 48.0f32.to_radians(),
                gobo: 0.0,
                gobo_scale: 2.0,
                softness: 1.8,
                casts_shadow: false,
            },
        ]
    }

    fn flagship_fog(density: f32, anisotropy: f32) -> FogSettings {
        FogSettings {
            density,
            height_falloff: 0.22,
            anisotropy,
            noise: 0.55,
            albedo: [0.9, 0.94, 1.0],
            ambient: 0.04,
            ground: 0.0,
            far: 40.0,
        }
    }

    #[test]
    fn particles_gpu_simulates_and_renders_spheres_and_volumetrics() {
        let Some(gpu) = test_gpu_core_limits() else {
            eprintln!("skipping GPU test: no adapter");
            return;
        };
        let (w, h) = (320u32, 180u32);
        let mut forge = GhostForge::new(&gpu.device, &gpu.queue, w, h);
        let output = gpu.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Particles Test Out"),
            size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: crate::ghost_forge::optics::OUTPUT_FORMAT,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
        });
        let view = output.create_view(&Default::default());
        let camera = Camera {
            position: [0.0, 1.9, 5.2],
            target: [0.0, 1.45, 0.0],
            roll: 0.0,
            focal_length_mm: 35.0,
            sensor_width_mm: 36.0,
            f_stop: 4.0,
            focus_distance: 5.2,
            near: 0.1,
            far: 40.0,
            ..Camera::default()
        };

        for mode in [RenderMode::Hybrid, RenderMode::Spheres, RenderMode::Volumetric, RenderMode::Streaks] {
            let mut spec = ParticleSpec::default();
            spec.count = 8_000;
            spec.render_mode = mode;
            let mut sys = ParticleSystem::new(&gpu.device, forge.particle_pass(), &spec);
            for step in 0..3 {
                let t = step as f32 * (1.0 / 30.0);
                sys.update(&gpu.queue, &spec, IDENTITY, t, false, 0.0);
                let scene = ForgeScene {
                    camera,
                    prev_camera: camera,
                    lights: flagship_lights(),
                    fog: flagship_fog(0.015, 0.6),
                    optics: OpticsSettings { taa: false, bloom: 0.45, exposure: 1.15, ..OpticsSettings::default() },
                    ambient: Ambient { sky: [0.02, 0.028, 0.045], ground: [0.008, 0.007, 0.008], strips: 0.35 },
                    meshes: Vec::new(),
                    particles: None,
                    swarm: None,
                    particle_systems: vec![&sys],
                    fields: Vec::new(),
                    splats: Vec::new(),
                    time: t,
                };
                let mut encoder = gpu.device.create_command_encoder(&Default::default());
                forge.render(&gpu.device, &gpu.queue, &mut encoder, &scene, &view);
                gpu.queue.submit(Some(encoder.finish()));
                sys.mark_initialized();
            }
            let bytes = read_texture(&gpu, &output, 4);
            let lit_pixels = bytes.chunks_exact(4).filter(|px| px[0] > 18 || px[1] > 18 || px[2] > 18).count();
            assert!(
                lit_pixels > 400,
                "mode {mode:?} rendered too few lit pixels ({lit_pixels})"
            );
            let errs = gpu.errors.lock().unwrap();
            assert!(errs.is_empty(), "wgpu validation errors in {mode:?}: {errs:?}");
        }
    }

    /// Generates the real Metal-rendered thumbnail (`public/gpu-shader-thumbs/forge-particles.jpg`)
    /// for the flagship *Aether Swarm* Specter. Run with:
    /// `cargo test --release particles_render_thumbnail -- --ignored`
    #[test]
    #[ignore]
    fn particles_render_thumbnail() {
        let Some(gpu) = test_gpu_core_limits() else {
            panic!("no GPU adapter available");
        };
        let (w, h) = (640u32, 360u32);
        let mut forge = GhostForge::new(&gpu.device, &gpu.queue, w, h);
        let output = gpu.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Aether Swarm Thumbnail"),
            size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: crate::ghost_forge::optics::OUTPUT_FORMAT,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
        });
        let view = output.create_view(&Default::default());

        // Reflective dark stage floor slab so spheres cast crisp shadows and bounce reflections
        let floor_verts = [
            gbuffer::Vertex::new([-7.0, 0.0, -7.0], [0.0, 1.0, 0.0]),
            gbuffer::Vertex::new([7.0, 0.0, -7.0], [0.0, 1.0, 0.0]),
            gbuffer::Vertex::new([7.0, 0.0, 7.0], [0.0, 1.0, 0.0]),
            gbuffer::Vertex::new([-7.0, 0.0, 7.0], [0.0, 1.0, 0.0]),
        ];
        let floor_idx = [0u32, 2, 1, 0, 3, 2];
        let floor_mesh = gbuffer::GpuMesh::new(&gpu.device, &floor_verts, &floor_idx);
        let floor_mat = gbuffer::Material {
            albedo: [0.02, 0.024, 0.032],
            roughness: 0.22,
            metallic: 0.2,
            emissive: [0.0; 3],
            clearcoat: 0.6,
            fade: 6.5,
            finish: super::super::finish::Finish::NONE,
        };

        let mut spec = ParticleSpec::default();
        spec.count = 36_000;
        spec.cluster_count = 5;
        spec.sphere_share = 0.36;
        spec.sphere_size = 0.042;
        spec.sphere_iridescence = 0.55;
        spec.vol_size = 0.24;
        spec.vol_opacity = 0.38;
        spec.vol_density = 0.85;
        spec.vol_scatter = 0.78;
        spec.brightness = 1.35;

        let mut sys = ParticleSystem::new(&gpu.device, forge.particle_pass(), &spec);
        let mut prev_cam: Option<Camera> = None;
        for step in 0..36 {
            let t = step as f32 * (1.0 / 30.0);
            let ang = 0.35 + t * 0.22;
            let cam = Camera {
                position: [ang.sin() * 4.7, 1.95, ang.cos() * 4.7],
                target: [0.0, 1.48, 0.0],
                roll: 0.0,
                focal_length_mm: 38.0,
                sensor_width_mm: 36.0,
                f_stop: 4.5,
                focus_distance: 4.7,
                near: 0.1,
                far: 40.0,
                ..Camera::default()
            };
            sys.update(&gpu.queue, &spec, IDENTITY, t, false, 0.0);
            let scene = ForgeScene {
                camera: cam,
                prev_camera: prev_cam.unwrap_or(cam),
                lights: flagship_lights(),
                fog: flagship_fog(0.022, 0.68),
                optics: OpticsSettings {
                    taa: true,
                    bloom: 0.52,
                    streak: 0.28,
                    exposure: 1.25,
                    vignette: 0.22,
                    ..OpticsSettings::default()
                },
                ambient: Ambient { sky: [0.022, 0.032, 0.056], ground: [0.008, 0.008, 0.012], strips: 0.42 },
                meshes: vec![gbuffer::MeshDraw {
                    mesh: &floor_mesh,
                    model: IDENTITY,
                    prev_model: IDENTITY,
                    material: floor_mat,
                    casts_shadow: false,
                    look: None,
                    texture: None,
                }],
                particles: None,
                swarm: None,
                particle_systems: vec![&sys],
                fields: Vec::new(),
                splats: Vec::new(),
                time: t,
            };
            let mut encoder = gpu.device.create_command_encoder(&Default::default());
            forge.render(&gpu.device, &gpu.queue, &mut encoder, &scene, &view);
            gpu.queue.submit(Some(encoder.finish()));
            sys.mark_initialized();
            prev_cam = Some(cam);
        }

        let rgba = read_texture(&gpu, &output, 4);
        let img = image::RgbaImage::from_raw(w, h, rgba).expect("valid rgba");
        let rgb = image::DynamicImage::ImageRgba8(img).to_rgb8();
        let out_path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../public/gpu-shader-thumbs/forge-particles.jpg");
        rgb.save_with_format(&out_path, image::ImageFormat::Jpeg).expect("save thumbnail jpg");
        eprintln!("Saved Metal thumbnail to {}", out_path.display());
    }
}
