//! Ghost Forge: the shared 3D HDR frame (linear colour, depth, normals with
//! roughness, velocity) and the physical cinema optics that finish it.
//!
//! Every 3D producer (models, particles, SDFs, splats, LiDAR meshes) draws
//! into one `gbuffer::FrameTargets`, so they share depth. Surfaces are lit
//! by up to `MAX_LIGHTS` spot lights (a storage buffer, so a show can drive
//! them) and a prefiltered HDR environment (`ibl`). `volumetrics` adds
//! temporal froxel fog lit by the same lights through their shadow maps,
//! and `optics`
//! turns the HDR frame into the picture: depth of field, motion blur,
//! bloom with an anamorphic streak and chromatic dispersion, AgX and a
//! blue-noise dither.
//!
//! Plain wgpu (device, queue, encoder), so a test renders it headless and the
//! core can drive it from any layer: `layer` renders a JSON scene
//! description into a native graph layer's source frame (kind `forge`).
#![allow(dead_code)]

pub(crate) mod apparition;
pub(crate) mod backdrop;
pub(crate) mod underlay;
pub(crate) mod camera;
pub(crate) mod depth;
pub(crate) mod gbuffer;
pub(crate) mod ibl;
pub(crate) mod interactive_stage;
pub(crate) mod interactive_glass;
pub(crate) mod goo;
pub(crate) mod planet;
pub(crate) mod smoke_volume;
pub(crate) mod nodes;
pub(crate) mod layer;
pub(crate) mod lighting;
pub(crate) mod cavity;
pub(crate) mod logo;
pub(crate) mod matter;
pub(crate) mod matter_layer;
pub(crate) mod mpm_solver;
mod runoff;
pub(crate) mod optics;
pub(crate) mod particles;
pub(crate) mod pathtrace;
pub(crate) mod swarm;
pub(crate) mod particle_field;
pub(crate) mod particle_field_scene;
pub(crate) mod particle_field_skin;
mod particle_forms;
mod ink;
mod ink_art;
#[cfg(test)]
mod ink_stills;
pub(crate) mod data_sculpture;
pub(crate) mod data_room;
mod kinetic;
pub(crate) use kinetic::AudioMotion;
mod blocks;
mod orrery;
mod flora;
mod tectonic;
mod loom;
mod mill;
pub(crate) mod supersample;
pub(crate) mod radiance_cascades;
pub(crate) mod hrc;
/// The ids the `forge` graph instrument lists in the native graph manifest:
/// its G-buffer/fog/optics passes, the matter (SDF + MPM) passes and the 4D splat passes, built in here.
pub(crate) const CORE_SHADER_IDS: &[&str] = &["forge/gbuffer-v1", "forge/matter-v1", "forge/splat-4d-v1"];
pub(crate) mod splat_4d;
pub(crate) mod splat_frame;
pub(crate) mod splat_fx;
pub(crate) mod forge_models;
pub(crate) mod model_deform;
pub(crate) mod ssr;
pub(crate) mod gtao;
pub(crate) mod cinema;
pub(crate) mod color_science;
pub(crate) mod ies_profiles;
pub(crate) mod ltc_lights;
pub(crate) mod sky;
mod skydome;
pub(crate) mod resolution;
pub(crate) mod taa;
pub(crate) mod finish;
pub(crate) mod hair;
pub(crate) mod shell_fur;
mod strand_fur;
pub(crate) mod material_layers;
pub(crate) mod sssss;
pub(crate) mod art_medium;
pub(crate) mod painterly_splats;
pub(crate) mod nrc;
pub(crate) mod gobo;
pub(crate) mod caustics;
pub(crate) mod fluid;
pub(crate) mod xpbd;
pub(crate) mod stage;
pub(crate) mod sim;
pub(crate) mod beams;
pub(crate) mod world;
pub(crate) mod ecology;
pub(crate) mod flight_camera;
pub(crate) mod mercurial;
mod mercurial_links;
mod radiance_wgsl;
pub(crate) mod sdf_volume;
pub(crate) mod creative3d;
pub(crate) mod creative_light;
pub(crate) mod creative_sparks;
pub(crate) mod volumetrics;

#[cfg(test)]
mod stills;

#[cfg(test)]
#[test]
fn harmonic_loop_snap_closes_exactly_at_period() {
    assert_eq!(loop_freq(0.37, 0.0), 0.37);
    assert_eq!(loop_rate(0.19, 0.0), 0.19);
    for period in [8.0f32, 12.0, 24.0] {
        let w = loop_freq(0.41, period);
        assert!(((w * period).sin()).abs() < 1e-4, "sin(w*T) must close at T={period}");
        assert!(((w * period).cos() - 1.0).abs() < 1e-4, "cos(w*T) must close at T={period}");
        let r = loop_rate(0.23, period);
        let cycles = r * period;
        assert!((cycles - cycles.round()).abs() < 1e-4, "r*T must be integer cycles at T={period}");
    }
}
#[cfg(test)]
mod sculpture_stills;
#[cfg(test)]
mod room_stills;
#[cfg(test)]
mod sim_stills;
#[cfg(test)]
mod apparition_bench;
#[cfg(test)]
mod cloth_stills;
#[cfg(test)]
mod speed_bench;
#[cfg(test)]
mod shot_stills;
#[cfg(test)]
mod cinematic_tests;
#[cfg(test)]
mod bench;
#[cfg(test)]
mod gate;
#[cfg(test)]
mod blocks_stills;
#[cfg(test)]
mod interactive_stills;
#[cfg(test)]
mod creative3d_stills;
#[cfg(test)]
mod fx_stills;
#[cfg(test)]
mod cinema_stills;
#[cfg(test)]
mod matter_stills;
#[cfg(test)]
mod splat_tests;
#[cfg(test)]
mod particle_field_stills;
#[cfg(test)]
mod au_stills;
#[cfg(test)]
mod pc_stills;
#[cfg(test)]
mod loop_closure_tests;

use camera::{Camera, Mat4, Vec3, inverse, mul};

/// Everything a forge pass may read about the frame: camera, lens, fog and
/// optics settings, how many lights. One uniform for every pass.
#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
pub(crate) struct FrameUniforms {
    view_proj: Mat4,
    inv_view_proj: Mat4,
    prev_view_proj: Mat4,
    view: Mat4,
    proj: Mat4,
    cam_pos: [f32; 4],
    cam_params: [f32; 4],
    lens: [f32; 4],
    misc: [f32; 4],
    fog: [f32; 4],
    fog_albedo: [f32; 4],
    fog_range: [f32; 4],
    ambient_sky: [f32; 4],
    ambient_ground: [f32; 4],
    optics: [f32; 4],
    optics2: [f32; 4],
    plume: [[f32; 4]; 5],
    taa: [f32; 4],
    mirrors: [f32; 4],
    key: [f32; 4],
    key_color: [f32; 4],
    cinema: [f32; 4],
    cinema2: [f32; 4],
}

pub(crate) const FRAME_PRELUDE: &str = r#"
const PI: f32 = 3.14159265;

struct Frame {
    view_proj: mat4x4f,
    inv_view_proj: mat4x4f,
    prev_view_proj: mat4x4f,
    view: mat4x4f,
    proj: mat4x4f,
    cam_pos: vec4f,       // xyz, near
    cam_params: vec4f,    // far, width, height, time
    lens: vec4f,          // focus distance m, focal length m, f-stop, sensor width m
    misc: vec4f,          // light count, shadow texel size, frame index, environment mips
    fog: vec4f,           // density /m, height falloff, anisotropy g, noise amount
    fog_albedo: vec4f,    // rgb, ambient amount
    fog_range: vec4f,     // froxel near, froxel far, ground height, _
    ambient_sky: vec4f,   // rgb, studio strip strength
    ambient_ground: vec4f,
    optics: vec4f,        // bloom, streak, dispersion, exposure
    optics2: vec4f,       // motion blur shutter, vignette, dither, max coc px
    plume: vec4f,        // density, simulation dt, accumulated time, reset
    plume_motion: vec4f, // wind, lift, swirl, surface deflection
    plume_source: vec4f, // source xyz, persistence
    plume_tint: vec4f,   // linear tint, turbulence
    plume_width: vec4f,   // source width in metres, reserved
    taa: vec4f,           // jitter xy, temporal AA, SSR
    mirrors: vec4f,       // floor, ceiling, reflection mode, wave strength
    key: vec4f,           // keyed background on, glow gain, fill opacity, _
    key_color: vec4f,     // the fill colour, display space
    cinema: vec4f,        // ambient occlusion strength (0 off), contact shadows (0: with reflections only), occlusion slices, steps
    cinema2: vec4f,       // bounce light strength (0 off), soft shadows (0: fixed filter), floor mist density, _
};

@group(0) @binding(0) var<uniform> frame: Frame;

fn linear_depth(ndc_z: f32) -> f32 {
    let near = frame.cam_pos.w;
    let far = frame.cam_params.x;
    let range = far / (near - far);
    return range * near / (ndc_z + range);
}

fn coc_pixels(depth: f32) -> f32 {
    let f = frame.lens.y;
    let aperture = f / max(frame.lens.z, 0.5);
    let s = max(frame.lens.x, f * 1.01);
    let coc = aperture * f * (depth - s) / (max(depth, 1e-4) * (s - f));
    return clamp(coc / frame.lens.w * frame.cam_params.y, -frame.optics2.w, frame.optics2.w);
}

fn henyey_greenstein(cos_theta: f32, g: f32) -> f32 {
    let g2 = g * g;
    return (1.0 - g2) / (4.0 * PI * pow(max(1.0 + g2 - 2.0 * g * cos_theta, 1e-4), 1.5));
}

fn hash3(p: vec3f) -> f32 {
    var q = fract(p * vec3f(0.1031, 0.1030, 0.0973));
    q += dot(q, q.yxz + 33.33);
    return fract((q.x + q.y) * q.z);
}

fn value_noise(p: vec3f) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let u = f * f * (3.0 - 2.0 * f);
    return mix(
        mix(mix(hash3(i), hash3(i + vec3f(1.0, 0.0, 0.0)), u.x),
            mix(hash3(i + vec3f(0.0, 1.0, 0.0)), hash3(i + vec3f(1.0, 1.0, 0.0)), u.x), u.y),
        mix(mix(hash3(i + vec3f(0.0, 0.0, 1.0)), hash3(i + vec3f(1.0, 0.0, 1.0)), u.x),
            mix(hash3(i + vec3f(0.0, 1.0, 1.0)), hash3(i + vec3f(1.0, 1.0, 1.0)), u.x), u.y),
        u.z);
}

fn fbm(p: vec3f) -> f32 {
    var sum = 0.0;
    var amp = 0.5;
    var q = p;
    for (var i = 0; i < 4; i++) {
        sum += amp * value_noise(q);
        q = q * 2.03 + vec3f(1.7, 9.2, 3.1);
        amp *= 0.5;
    }
    return sum;
}
"#;

/// The lights (group 0: shadow array 1, comparison sampler 2, lights 3) and
/// the environment (prefiltered radiance 4, irradiance 5, sampler 6).
pub(crate) const LIGHT_FNS: &str = r#"
@group(0) @binding(1) var shadow_map: texture_depth_2d_array;
@group(0) @binding(2) var shadow_sampler: sampler_comparison;
@group(0) @binding(3) var<storage, read> lights: array<Light>;
@group(0) @binding(4) var env_radiance: texture_2d<f32>;
@group(0) @binding(5) var env_irradiance: texture_2d<f32>;
@group(0) @binding(6) var env_sampler: sampler;
@group(0) @binding(7) var gobo_tex: texture_2d_array<f32>;
@group(0) @binding(8) var caustic_tex: texture_2d_array<f32>;
@group(0) @binding(13) var ies_atlas: texture_2d<f32>;

struct Light {
    view_proj: mat4x4f,
    pos: vec4f,        // xyz, shadow layer (< 0: no shadow)
    dir: vec4f,        // xyz (where it points), cos outer
    color: vec4f,      // rgb * intensity (radiance at 1 m), cos inner
    params: vec4f,     // gobo amount, pcf radius (texels), gobo scale, depth bias
    gobo: vec4f,       // live gobo slot (< 0: none), strength, caustics on, caustic strength
    shaping: vec4f,    // ies_profile (0..15), frost (0..1), iris (0.05..1), gobo_blur (0..3)
    barn_doors: vec4f, // top, bottom, left, right shutter cut (0..0.95)
};

fn light_count() -> u32 { return min(u32(frame.misc.x), arrayLength(&lights)); }

fn fixture_shaping(ndc_xy: vec2f, shaping: vec4f, doors: vec4f) -> f32 {
    let profile = shaping.x;
    let frost = clamp(shaping.y, 0.0, 1.0);
    let iris = clamp(shaping.z, 0.05, 1.0);
    let has_doors = (doors.x + doors.y + doors.z + doors.w) > 1e-4;
    if (profile < 0.5 && frost <= 1e-4 && iris >= 0.999 && !has_doors) {
        return 1.0;
    }
    let feather = mix(0.015, 0.28, frost);
    var mask = 1.0;
    let r = length(ndc_xy);
    if (iris < 0.999) {
        mask *= 1.0 - smoothstep(max(iris - feather, 0.0), iris + feather, r);
    }
    if (has_doors) {
        let top_cut = 1.0 - clamp(doors.x, 0.0, 0.95) * 1.9;
        let bot_cut = -1.0 + clamp(doors.y, 0.0, 0.95) * 1.9;
        let left_cut = -1.0 + clamp(doors.z, 0.0, 0.95) * 1.9;
        let right_cut = 1.0 - clamp(doors.w, 0.0, 0.95) * 1.9;
        mask *= 1.0 - smoothstep(top_cut - feather, top_cut + feather, ndc_xy.y);
        mask *= smoothstep(bot_cut - feather, bot_cut + feather, ndc_xy.y);
        mask *= smoothstep(left_cut - feather, left_cut + feather, ndc_xy.x);
        mask *= 1.0 - smoothstep(right_cut - feather, right_cut + feather, ndc_xy.x);
    }
    if (profile >= 0.5) {
        let row = (clamp(floor(profile + 0.5), 0.0, 15.0) + 0.5) / 16.0;
        let u = clamp(r / max(iris, 0.05), 0.0, 1.0);
        let sample_ies = textureSampleLevel(ies_atlas, env_sampler, vec2f(u, row), 0.0);
        let phi = atan2(ndc_xy.y, ndc_xy.x);
        let azim = 1.0 + sample_ies.g * cos(phi * sample_ies.b) * smoothstep(0.05, 0.45, u);
        let ies_val = max(sample_ies.r * azim, 0.0);
        mask *= mix(ies_val, mix(ies_val, 0.85 * (1.0 - smoothstep(0.5, 1.0, u)), 0.65), frost);
    }
    return max(mask, 0.0);
}

fn gobo(li: Light, p: vec2f) -> vec3f {
    var g = vec3f(1.0);
    if (li.params.x > 0.0) {
        // A breakup gobo: soft leafy openings, as a stage lamp throws.
        let n = fbm(vec3f(p * li.params.z, 0.5));
        g = vec3f(mix(1.0, smoothstep(0.42, 0.58, n), li.params.x));
    }
    if (li.gobo.x >= 0.0) {
        // A live or procedural gobo (gobo.rs) through the lens, with optional
        // mip-level blur (`li.shaping.w`).
        let mip = clamp(li.shaping.w, 0.0, 3.0);
        let pic = textureSampleLevel(gobo_tex, env_sampler, p * vec2f(0.5, -0.5) + 0.5, i32(li.gobo.x), mip).rgb;
        g *= mix(vec3f(1.0), pic, li.gobo.y);
    }
    return g;
}

const PCF_TAPS = array(
    vec2f(-0.94, -0.40), vec2f(0.95, -0.77), vec2f(-0.09, -0.93), vec2f(0.34, 0.29),
    vec2f(-0.92, 0.46), vec2f(-0.38, 0.27), vec2f(0.12, 0.98), vec2f(0.81, 0.50),
    vec2f(-0.52, -0.84), vec2f(0.54, -0.19), vec2f(-0.14, -0.40), vec2f(0.44, 0.88));

/// A spot's depth (its frustum spans 0.2..60 m) in metres.
fn spot_depth(z: f32) -> f32 {
    let range = 60.0 / (0.2 - 60.0);
    return range * 0.2 / (z + range);
}

/// Contact-hardening shadow (`frame.cinema2.y`): the average depth of what
/// blocks the light near this point sets how wide the filter is, sharp
/// where a caster meets its receiver and softer the further it stands off,
/// about the light's authored softness (`texel`). Taps on a Vogel spiral.
fn soft_shadow(layer: i32, uv: vec2f, reference: f32, texel: f32, world: vec3f) -> f32 {
    let size = vec2f(textureDimensions(shadow_map));
    // One fixed spiral: turned per pixel or per frame it reads as grain
    // wherever temporal AA cannot settle a moving surface.
    let turn = 0.0 * world.x;
    let golden = 2.3999632;
    let search = texel * 2.5;
    var blockers = 0.0;
    var depth_sum = 0.0;
    for (var k = 0; k < 8; k++) {
        let a = f32(k) * golden + turn;
        let o = vec2f(cos(a), sin(a)) * sqrt((f32(k) + 0.5) / 8.0) * search;
        let p = clamp(vec2i((uv + o) * size), vec2i(0), vec2i(size) - 1);
        let d = textureLoad(shadow_map, p, layer, 0);
        if (d < reference) {
            blockers += 1.0;
            depth_sum += d;
        }
    }
    if (blockers < 0.5) { return 1.0; }
    let receiver = spot_depth(reference);
    let blocker = spot_depth(depth_sum / blockers);
    let gap = clamp((receiver - blocker) / max(blocker, 0.05), 0.0, 4.0);
    let radius = texel * mix(0.6, 1.6, smoothstep(0.0, 0.6, gap));
    var lit = 0.0;
    for (var k = 0; k < 12; k++) {
        let a = f32(k) * golden + turn;
        let o = vec2f(cos(a), sin(a)) * sqrt((f32(k) + 0.5) / 12.0) * radius;
        lit += textureSampleCompareLevel(shadow_map, shadow_sampler, uv + o, layer, reference);
    }
    return lit / 12.0;
}

/// Light `i`'s radiance at a point, through its shadow map and gobo. `taps`:
/// shadow-map samples (12 for surfaces; the haze takes 1 and lets temporal
/// accumulation soften it).
fn spot_radiance(i: u32, world: vec3f, n: vec3f, taps: i32) -> vec3f {
    let li = lights[i];
    let to_light = li.pos.xyz - world;
    let d2 = max(dot(to_light, to_light), 1e-4);
    let l = to_light * inverseSqrt(d2);
    var cone = smoothstep(li.dir.w, li.color.w, dot(-l, li.dir.xyz));
    if (li.params.x < 0.0) { cone = 1.0; }
    if (cone <= 0.0) { return vec3f(0.0); }
    let offset = n * (0.02 + 0.02 * (1.0 - abs(dot(n, l))));
    let lp = li.view_proj * vec4f(world + offset, 1.0);
    let ndc = lp.xyz / lp.w;
    let uv = ndc.xy * vec2f(0.5, -0.5) + 0.5;
    if (li.params.x < 0.0) {
        // A projector (sim.rs): its lens frustum (throw ratio, lens shift)
        // is the picture's rectangle, edges a fraction of a pixel soft.
        let edge = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
        cone = smoothstep(0.0, 0.002, edge) * step(0.0, lp.w) * step(0.0, ndc.z) * step(ndc.z, 1.0);
        if (cone <= 0.0) { return vec3f(0.0); }
    } else {
        cone *= fixture_shaping(ndc.xy, li.shaping, li.barn_doors);
        if (cone <= 0.0) { return vec3f(0.0); }
    }
    var visibility = 1.0;
    if (li.pos.w >= 0.0) {
        let layer = i32(li.pos.w);
        let texel = frame.misc.y * li.params.y;
        let reference = ndc.z - abs(li.params.w);
        if (taps <= 1) {
            visibility = textureSampleCompareLevel(shadow_map, shadow_sampler, uv, layer, reference);
        } else if (frame.cinema2.y > 0.0) {
            visibility = soft_shadow(layer, uv, reference, texel, world);
        } else {
            visibility = 0.0;
            for (var k = 0; k < 12; k++) {
                visibility += textureSampleCompareLevel(shadow_map, shadow_sampler, uv + PCF_TAPS[k] * texel, layer, reference);
            }
            visibility /= 12.0;
        }
        visibility *= step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
    }
    // Light the glass focused here (caustics.rs): on surfaces only, where
    // the glass's own shadow took the direct light away.
    var caustic = vec3f(0.0);
    if (taps > 1 && li.gobo.z > 0.5 && li.pos.w >= 0.0) {
        let c = textureSampleLevel(caustic_tex, env_sampler, uv, i32(li.pos.w), 0.0);
        // Only where the light landed: within a few centimetres of its depth
        // from the lamp (spot frusta span 0.2..60 m), not along the whole ray.
        let range = 60.0 / (0.2 - 60.0);
        let gap = abs(range * 0.2 / (ndc.z + range) - range * 0.2 / (c.a + range));
        caustic = c.rgb * li.gobo.w * (1.0 - smoothstep(0.06, 0.3, gap));
    }
    return li.color.rgb * cone * (visibility * gobo(li, ndc.xy) + caustic) / d2;
}

/// Equirectangular lookup direction -> uv.
fn env_uv(d: vec3f) -> vec2f {
    return vec2f(atan2(d.z, d.x) / (2.0 * PI) + 0.5, acos(clamp(d.y, -1.0, 1.0)) / PI);
}

/// Prefiltered radiance along `r` for a GGX roughness.
fn env_specular(r: vec3f, roughness: f32) -> vec3f {
    return textureSampleLevel(env_radiance, env_sampler, env_uv(r), roughness * (frame.misc.w - 1.0)).rgb;
}

fn env_diffuse(n: vec3f) -> vec3f {
    return textureSampleLevel(env_irradiance, env_sampler, env_uv(n), 0.0).rgb;
}

/// Split-sum environment BRDF (Karis' analytic fit).
fn env_brdf(f0: vec3f, roughness: f32, n_v: f32) -> vec3f {
    let c0 = vec4f(-1.0, -0.0275, -0.572, 0.022);
    let c1 = vec4f(1.0, 0.0425, 1.04, -0.04);
    let r = roughness * c0 + c1;
    let a004 = min(r.x * r.x, exp2(-9.28 * n_v)) * r.x + r.y;
    let ab = vec2f(-1.04, 1.04) * a004 + r.zw;
    return f0 * ab.x + ab.y;
}
"#;

pub(crate) fn uniform_layout_entry(binding: u32, visibility: wgpu::ShaderStages) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility,
        ty: wgpu::BindingType::Buffer {
            ty: wgpu::BufferBindingType::Uniform,
            has_dynamic_offset: false,
            min_binding_size: None,
        },
        count: None,
    }
}

/// Most lights a frame takes, and how many of them may cast shadows.
pub(crate) const MAX_LIGHTS: usize = 16;
pub(crate) const MAX_SHADOWED: usize = 4;

/// A spot light (a beam, a moving head): position, aim, cone, colour and
/// intensity (radiant intensity: radiance at 1 m), soft shadows, optional
/// breakup gobo. Everything a show driver (audio, timeline, DMX) animates.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct SpotLight {
    pub(crate) position: Vec3,
    pub(crate) target: Vec3,
    pub(crate) color: Vec3,
    pub(crate) intensity: f32,
    pub(crate) outer_angle: f32,
    pub(crate) inner_angle: f32,
    pub(crate) gobo: f32,
    pub(crate) gobo_scale: f32,
    pub(crate) softness: f32,
    /// Takes one of the `MAX_SHADOWED` shadow layers (first come).
    pub(crate) casts_shadow: bool,
}

/// `SpotLight` as the shaders read it (160 bytes).
#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
pub(crate) struct GpuLight {
    pub(crate) view_proj: Mat4,
    pos: [f32; 4],
    dir: [f32; 4],
    color: [f32; 4],
    params: [f32; 4],
    /// Live gobo slot (< 0: none) and strength; set per frame by the forge.
    pub(crate) gobo: [f32; 4],
    /// IES profile id, frost diffusion, iris aperture, gobo mip blur.
    pub(crate) shaping: [f32; 4],
    /// Theatrical barn doors (top, bottom, left, right).
    pub(crate) barn_doors: [f32; 4],
}

/// The lights packed for the GPU, shadow layers handed out in order.
pub(crate) fn pack_lights(lights: &[SpotLight]) -> Vec<GpuLight> {
    let mut layer = 0usize;
    lights
        .iter()
        .take(MAX_LIGHTS)
        .map(|spot| {
            let shadow = if spot.casts_shadow && layer < MAX_SHADOWED {
                layer += 1;
                (layer - 1) as f32
            } else {
                -1.0
            };
            let dir = camera::normalize(camera::sub(spot.target, spot.position));
            GpuLight {
                view_proj: spot.view_projection(),
                pos: [spot.position[0], spot.position[1], spot.position[2], shadow],
                dir: [dir[0], dir[1], dir[2], spot.outer_angle.cos()],
                color: [
                    spot.color[0] * spot.intensity,
                    spot.color[1] * spot.intensity,
                    spot.color[2] * spot.intensity,
                    spot.inner_angle.cos(),
                ],
                params: [spot.gobo, spot.softness.abs(), spot.gobo_scale, if spot.softness < 0.0 { -0.0006 } else { 0.0006 }],
                gobo: [-1.0, 0.0, 0.0, 0.0],
                shaping: [0.0, 0.0, 1.0, 0.0],
                barn_doors: [0.0; 4],
            }
        })
        .collect()
}

impl SpotLight {
    pub(crate) fn view_projection(&self) -> Mat4 {
        let dir = camera::normalize(camera::sub(self.target, self.position));
        let up = if dir[1].abs() > 0.95 { [0.0, 0.0, 1.0] } else { [0.0, 1.0, 0.0] };
        mul(
            &camera::perspective(self.outer_angle * 2.0 + 0.05, 1.0, 0.2, 60.0),
            &camera::look_at(self.position, self.target, up),
        )
    }
}

/// Participating media: a ground-hugging haze with noise.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct FogSettings {
    pub(crate) density: f32,
    pub(crate) height_falloff: f32,
    pub(crate) anisotropy: f32,
    pub(crate) noise: f32,
    pub(crate) albedo: Vec3,
    pub(crate) ambient: f32,
    pub(crate) ground: f32,
    pub(crate) far: f32,
}

/// The look of the lens and the film.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct OpticsSettings {
    pub(crate) bloom: f32,
    pub(crate) streak: f32,
    pub(crate) dispersion: f32,
    pub(crate) exposure: f32,
    /// Fraction of the frame interval the shutter is open (0.5 = 180°).
    pub(crate) shutter: f32,
    pub(crate) vignette: f32,
    pub(crate) dither: f32,
    pub(crate) max_coc: f32,
    /// Edge antialiasing (FXAA) before the composite.
    pub(crate) aa: bool,
    /// Temporal antialiasing: subpixel jitter resolved against history.
    pub(crate) taa: bool,
    /// Screen-space reflections on glossy metal and lacquer, 0 (off)..1.
    pub(crate) ssr: f32,
    // Floor Y, ceiling Y, mode (0 off, 1 floor, 2 ceiling, 2 + paired orders), wave strength.
    pub(crate) mirrors: [f32; 4],
    /// Temporal AA takes mostly the current frame on glass marked reactive
    /// (a scene whose glass sparkles somewhere new each frame).
    pub(crate) reactive_glass: bool,
    /// Internal render scale for temporal upscaling (0.5..=1.0; 1.0 = native).
    /// Values below 1.0 automatically enable TAA resolve to full output size.
    pub(crate) render_scale: f32,
    /// Coverage alpha: what the scene drew is opaque, the empty background
    /// zero RGB at zero alpha, so the layers below show (a 3D model layer
    /// without its stage, model3dApparition.ts).
    pub(crate) cutout: bool,
    /// What the empty background clears to (linear HDR), instead of black.
    pub(crate) clear_color: Option<[f32; 3]>,
    /// A keyed background (particle Specters): what the scene drew keeps
    /// its colour, empty space is see-through, and glow fades out by its
    /// brightness rather than cutting off; then an optional fill colour
    /// under it. [on, glow gain, fill opacity, _, fill r, g, b, _].
    pub(crate) background: [f32; 8],
    /// The cinematic finishing chain (`optics.rs`): everything after bloom in
    /// one fused pass (focus, motion blur, bloom, lens, AgX from a baked 3D
    /// LUT, display-space grain and temporal dither). Off: today's chain,
    /// unchanged, so existing looks keep their picture.
    pub(crate) cinematic: bool,
    /// Film grain in display space (0..1), mids only, new every frame.
    pub(crate) grain: f32,
    /// The AgX look baked into the LUT (`optics::ToneLook`).
    pub(crate) tone: optics::ToneLook,
    /// Rack focus: seconds for the focus distance to ease to a new mark
    /// (0 = it jumps, as before).
    pub(crate) rack_time: f32,
    /// Occlusion, contact and soft shadows, bounce light (`cinema.rs`). Off
    /// by default; a Forge layer's quality tier turns it on.
    pub(crate) cinema: cinema::CinemaLighting,
    /// Film halation (Kodak Vision3 red-amber highlight bleed, 0..1).
    pub(crate) halation: f32,
    /// 6-point aperture diffraction starbursts on super-bright glints (0..1).
    pub(crate) starburst: f32,
    /// Swirled radial Cat's-Eye anamorphic bokeh corner clipping (0..1).
    pub(crate) cats_eye: f32,
    /// Edge-preserving HDR firefly suppression & joint bilateral denoise (0..1).
    pub(crate) denoise: f32,
}

impl Default for OpticsSettings {
    fn default() -> Self {
        Self { bloom: 0.06, streak: 0.04, dispersion: 0.0025, exposure: 1.0, shutter: 0.5, vignette: 0.35, dither: 1.0, max_coc: 28.0, aa: false, taa: false, ssr: 0.0, mirrors: [0.; 4], reactive_glass: false, render_scale: 1.0, cutout: false, clear_color: None, background: [0.0; 8], cinematic: false, grain: 0.0, tone: optics::ToneLook::Punchy, rack_time: 0.0, cinema: cinema::CinemaLighting::default(), halation: 0.0, starburst: 0.0, cats_eye: 0.0, denoise: 0.0 }
    }
}

/// The room's ambient light (sky above, bounce below) and the studio strips
/// metal reflects.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Ambient {
    pub(crate) sky: Vec3,
    pub(crate) ground: Vec3,
    pub(crate) strips: f32,
}

pub(crate) struct ForgeScene<'a> {
    pub(crate) camera: Camera,
    pub(crate) prev_camera: Camera,
    /// Up to `MAX_LIGHTS`; the first `MAX_SHADOWED` that ask get shadows.
    pub(crate) lights: Vec<SpotLight>,
    pub(crate) fog: FogSettings,
    pub(crate) optics: OpticsSettings,
    pub(crate) ambient: Ambient,
    pub(crate) meshes: Vec<gbuffer::MeshDraw<'a>>,
    /// A storage buffer of `gbuffer::Particle` and how many to draw.
    pub(crate) particles: Option<(&'a wgpu::Buffer, u32)>,
    /// A GPU swarm (millions), simulated, lit and drawn indirect.
    pub(crate) swarm: Option<&'a swarm::Swarm>,
    /// Reusable GPU particle systems (emitters, clusters, PBR spheres & volumetrics).
    pub(crate) particle_systems: Vec<&'a particles::ParticleSystem>,
    /// Gaussian splat clouds (`splat_4d`), relit and deformed on the GPU.
    pub(crate) splats: Vec<splat_4d::SplatDraw<'a>>,
    /// GPU particle fields (`particle_field`): simulated, shadowed and
    /// drawn with the frame.
    pub(crate) fields: Vec<&'a particle_field::ParticleField>,
    pub(crate) time: f32,
}

impl FrameUniforms {
    /// `aspect`: the picture's display aspect (the targets' own, unless a
    /// layer draws into a frame of another shape that is stretched back).
    pub(crate) fn new(scene: &ForgeScene, width: u32, height: u32, aspect: f32) -> Self {
        let cam = scene.camera;
        let view_proj = cam.view_projection(aspect);
        let fog = scene.fog;
        let o = scene.optics;
        let a = scene.ambient;
        Self {
            view_proj,
            inv_view_proj: inverse(&view_proj),
            prev_view_proj: scene.prev_camera.view_projection(aspect),
            view: cam.view(),
            proj: cam.projection(aspect),
            cam_pos: [cam.position[0], cam.position[1], cam.position[2], cam.near],
            cam_params: [cam.far, width as f32, height as f32, scene.time],
            lens: [cam.focus_distance, cam.focal_length_mm / 1000.0, cam.f_stop, cam.sensor_width_mm / 1000.0],
            misc: [
                scene.lights.len().min(MAX_LIGHTS) as f32,
                1.0 / volumetrics::SHADOW_SIZE as f32,
                0.0,
                ibl::RADIANCE_MIPS as f32,
            ],
            fog: [fog.density, fog.height_falloff, fog.anisotropy, fog.noise],
            fog_albedo: [fog.albedo[0], fog.albedo[1], fog.albedo[2], fog.ambient],
            fog_range: [cam.near.max(0.1), fog.far, fog.ground, 0.0],
            ambient_sky: [a.sky[0], a.sky[1], a.sky[2], a.strips],
            ambient_ground: [a.ground[0], a.ground[1], a.ground[2], 0.0],
            optics: [o.bloom, o.streak, o.dispersion, o.exposure],
            plume: [[0.0; 4]; 5],
            optics2: [o.shutter, o.vignette, o.dither, o.max_coc],
            taa: [0.0; 4],
            mirrors: o.mirrors,
            key: [o.background[0], o.background[1], o.background[2], 0.0],
            key_color: [o.background[4], o.background[5], o.background[6], 0.0],
            cinema: [0.0; 4],
            cinema2: [0.0, if o.cinema.soft_shadows { 1.0 } else { 0.0 }, o.cinema.mist, 0.0],
        }
    }
}

impl FrameUniforms {
    /// Only what the optics read (lens, size, optics settings): for producers
    /// other than the raster G-buffer (the path tracer).
    pub(crate) fn for_optics(camera: &Camera, optics: &OpticsSettings, width: u32, height: u32) -> Self {
        let mut uniforms: Self = bytemuck::Zeroable::zeroed();
        uniforms.cam_pos = [camera.position[0], camera.position[1], camera.position[2], camera.near];
        uniforms.cam_params = [camera.far, width as f32, height as f32, 0.0];
        uniforms.lens = [camera.focus_distance, camera.focal_length_mm / 1000.0, camera.f_stop, camera.sensor_width_mm / 1000.0];
        uniforms.optics = [optics.bloom, optics.streak, optics.dispersion, optics.exposure];
        uniforms.optics2 = [optics.shutter, optics.vignette, optics.dither, optics.max_coc];
        uniforms
    }
}

/// Fullscreen passes share one layout: frame (0), three colour textures (1,
/// 2, 8), scene depth (3), a linear clamp sampler (4), blue noise (5), the
/// pass's own parameters (6) and a volume (7). Unused slots get dummies.
pub(crate) struct PostKit {
    pub(crate) layout: wgpu::BindGroupLayout,
    pipeline_layout: wgpu::PipelineLayout,
    pub(crate) sampler: wgpu::Sampler,
    pub(crate) dummy_2d: wgpu::TextureView,
    pub(crate) dummy_3d: wgpu::TextureView,
    pub(crate) noise: wgpu::TextureView,
    /// Each pass's parameters: one buffer per pass of a frame, reused frame
    /// to frame (`begin_frame` starts the count again), written before the
    /// frame's one submit.
    queue: wgpu::Queue,
    params: std::cell::RefCell<Vec<wgpu::Buffer>>,
    next_params: std::cell::Cell<usize>,
}

/// Passes a frame may take buffers from the pool for; past it (a kit whose
/// frames are never started again) each pass makes its own, as before.
const POST_PARAM_SLOTS: usize = 256;

pub(crate) const POST_PRELUDE: &str = r#"
@group(0) @binding(1) var tex_a: texture_2d<f32>;
@group(0) @binding(2) var tex_b: texture_2d<f32>;
@group(0) @binding(3) var depth_tex: texture_depth_2d;
@group(0) @binding(4) var lin: sampler;
@group(0) @binding(5) var noise_tex: texture_2d<f32>;
@group(0) @binding(6) var<uniform> params: array<vec4f, 2>;
@group(0) @binding(7) var volume: texture_3d<f32>;
@group(0) @binding(8) var tex_c: texture_2d<f32>;
@group(0) @binding(9) var tex_d: texture_2d<f32>;
@group(0) @binding(10) var tex_e: texture_2d<f32>;
@group(0) @binding(11) var tex_f: texture_2d<f32>;

struct FullOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };

@vertex
fn vs_full(@builtin(vertex_index) v: u32) -> FullOut {
    let p = vec2f(f32((v << 1u) & 2u), f32(v & 2u));
    var out: FullOut;
    out.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0);
    out.uv = vec2f(p.x, 1.0 - p.y);
    return out;
}

fn blue_noise(pixel: vec2f, channel: u32) -> f32 {
    let offset = vec2i(i32(channel) * 23, i32(channel) * 41);
    return textureLoad(noise_tex, (vec2i(pixel) + offset) & vec2i(63), 0).r;
}
"#;

pub(crate) struct PostBindings<'a> {
    pub(crate) a: Option<&'a wgpu::TextureView>,
    pub(crate) b: Option<&'a wgpu::TextureView>,
    pub(crate) c: Option<&'a wgpu::TextureView>,
    pub(crate) depth: &'a wgpu::TextureView,
    pub(crate) volume: Option<&'a wgpu::TextureView>,
    pub(crate) params: [[f32; 4]; 2],
    /// A label to time the pass under (GA_CORE_PASS_TIMING), or none.
    pub(crate) timing: Option<&'static str>,
    /// A fourth picture (binding 9, `tex_d`): the G-buffer's normal and
    /// roughness for temporal AA's reactive mask.
    pub(crate) d: Option<&'a wgpu::TextureView>,
    /// Two more pictures (bindings 10 and 11, `tex_e`, `tex_f`): the fused
    /// cinematic pass reads the velocity and the streak through them.
    pub(crate) e: Option<&'a wgpu::TextureView>,
    pub(crate) f: Option<&'a wgpu::TextureView>,
}

impl PostKit {
    pub(crate) fn new(device: &wgpu::Device, queue: &wgpu::Queue) -> Self {
        let stages = wgpu::ShaderStages::VERTEX | wgpu::ShaderStages::FRAGMENT;
        let texture = |binding, view_dimension, sample_type| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: stages,
            ty: wgpu::BindingType::Texture { sample_type, view_dimension, multisampled: false },
            count: None,
        };
        let float = wgpu::TextureSampleType::Float { filterable: true };
        let d2 = wgpu::TextureViewDimension::D2;
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Post Layout"),
            entries: &[
                uniform_layout_entry(0, stages),
                texture(1, d2, float),
                texture(2, d2, float),
                texture(3, d2, wgpu::TextureSampleType::Depth),
                wgpu::BindGroupLayoutEntry {
                    binding: 4,
                    visibility: stages,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
                texture(5, d2, float),
                uniform_layout_entry(6, stages),
                texture(7, wgpu::TextureViewDimension::D3, float),
                texture(8, d2, float),
                texture(9, d2, float),
                texture(10, d2, float),
                texture(11, d2, float),
            ],
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("Forge Post Pipeline Layout"),
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("Forge Linear Clamp"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            mipmap_filter: wgpu::MipmapFilterMode::Linear,
            ..Default::default()
        });
        let small = |dimension, depth| {
            device
                .create_texture(&wgpu::TextureDescriptor {
                    label: Some("Forge Dummy"),
                    size: wgpu::Extent3d { width: 1, height: 1, depth_or_array_layers: depth },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension,
                    format: wgpu::TextureFormat::Rgba16Float,
                    usage: wgpu::TextureUsages::TEXTURE_BINDING,
                    view_formats: &[],
                })
                .create_view(&Default::default())
        };
        use wgpu::util::DeviceExt;
        let noise = device
            .create_texture_with_data(
                queue,
                &wgpu::TextureDescriptor {
                    label: Some("Forge Blue Noise"),
                    size: wgpu::Extent3d { width: 64, height: 64, depth_or_array_layers: 1 },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format: wgpu::TextureFormat::Rgba8Unorm,
                    usage: wgpu::TextureUsages::TEXTURE_BINDING,
                    view_formats: &[],
                },
                wgpu::util::TextureDataOrder::LayerMajor,
                &blue_noise_rgba(),
            )
            .create_view(&Default::default());
        Self {
            layout,
            pipeline_layout,
            sampler,
            dummy_2d: small(wgpu::TextureDimension::D2, 1),
            dummy_3d: small(wgpu::TextureDimension::D3, 1),
            noise,
            queue: queue.clone(),
            params: Default::default(),
            next_params: Default::default(),
        }
    }

    pub(crate) fn pipeline(
        &self,
        device: &wgpu::Device,
        module: &wgpu::ShaderModule,
        entry: &str,
        format: wgpu::TextureFormat,
    ) -> wgpu::RenderPipeline {
        device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some(entry),
            layout: Some(&self.pipeline_layout),
            vertex: wgpu::VertexState {
                module,
                entry_point: Some("vs_full"),
                compilation_options: Default::default(),
                buffers: &[],
            },
            primitive: Default::default(),
            depth_stencil: None,
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module,
                entry_point: Some(entry),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState { format, blend: None, write_mask: wgpu::ColorWrites::ALL })],
            }),
            multiview_mask: None,
            cache: None,
        })
    }

    pub(crate) fn module(&self, device: &wgpu::Device, label: &str, body: &str) -> wgpu::ShaderModule {
        device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some(label),
            source: wgpu::ShaderSource::Wgsl(format!("{FRAME_PRELUDE}{POST_PRELUDE}{body}").into()),
        })
    }

    /// A new frame: its passes take the pooled parameter buffers from the first.
    pub(crate) fn begin_frame(&self) {
        self.next_params.set(0);
    }

    /// One fullscreen pass into `target`.
    pub(crate) fn run(
        &self,
        device: &wgpu::Device,
        encoder: &mut wgpu::CommandEncoder,
        pipeline: &wgpu::RenderPipeline,
        frame: &wgpu::Buffer,
        bindings: PostBindings,
        target: &wgpu::TextureView,
    ) {
        let slot = self.next_params.get();
        self.next_params.set(slot + 1);
        let params = if slot < POST_PARAM_SLOTS {
            let mut pool = self.params.borrow_mut();
            while pool.len() <= slot {
                pool.push(device.create_buffer(&wgpu::BufferDescriptor {
                    label: Some("Forge Post Params"),
                    size: std::mem::size_of::<[[f32; 4]; 2]>() as u64,
                    usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                    mapped_at_creation: false,
                }));
            }
            let buffer = pool[slot].clone();
            self.queue.write_buffer(&buffer, 0, bytemuck::cast_slice(&bindings.params));
            buffer
        } else {
            use wgpu::util::DeviceExt;
            device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("Forge Post Params"),
                contents: bytemuck::cast_slice(&bindings.params),
                usage: wgpu::BufferUsages::UNIFORM,
            })
        };
        let view = |slot: Option<&'_ wgpu::TextureView>| slot.unwrap_or(&self.dummy_2d).clone();
        let (a, b, c, d) = (view(bindings.a), view(bindings.b), view(bindings.c), view(bindings.d));
        let (e, f) = (view(bindings.e), view(bindings.f));
        let volume = bindings.volume.unwrap_or(&self.dummy_3d);
        let group = crate::gpu_object_cache::bind_group(device, None, &self.layout, &[
            wgpu::BindGroupEntry { binding: 0, resource: frame.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&a) },
            wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::TextureView(&b) },
            wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::TextureView(bindings.depth) },
            wgpu::BindGroupEntry { binding: 4, resource: wgpu::BindingResource::Sampler(&self.sampler) },
            wgpu::BindGroupEntry { binding: 5, resource: wgpu::BindingResource::TextureView(&self.noise) },
            wgpu::BindGroupEntry { binding: 6, resource: params.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 7, resource: wgpu::BindingResource::TextureView(volume) },
            wgpu::BindGroupEntry { binding: 8, resource: wgpu::BindingResource::TextureView(&c) },
            wgpu::BindGroupEntry { binding: 9, resource: wgpu::BindingResource::TextureView(&d) },
            wgpu::BindGroupEntry { binding: 10, resource: wgpu::BindingResource::TextureView(&e) },
            wgpu::BindGroupEntry { binding: 11, resource: wgpu::BindingResource::TextureView(&f) },
        ]);
        let slot = bindings.timing.and_then(crate::pass_timing::slot);
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("Forge Post"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: target,
                resolve_target: None,
                ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT), store: wgpu::StoreOp::Store },
                depth_slice: None,
            })],
            depth_stencil_attachment: None,
            timestamp_writes: crate::pass_timing::render_writes(&slot),
            occlusion_query_set: None,
            multiview_mask: None,
        });
        pass.set_pipeline(pipeline);
        pass.set_bind_group(0, &group, &[]);
        pass.draw(0..3, 0..1);
    }
}

/// A 64x64 blue-noise tile (void-and-cluster style: each new rank goes to
/// the emptiest spot under a toroidal Gaussian), in every RGBA channel.
/// Computed once per process and reused across preview / layer rebuilds.
pub(crate) fn blue_noise_rgba() -> Vec<u8> {
    static CACHED: std::sync::OnceLock<Vec<u8>> = std::sync::OnceLock::new();
    CACHED.get_or_init(|| {
        const N: usize = 64;
        const R: i32 = 9;
        let sigma2 = 2.0 * 1.9f32 * 1.9;
        let kernel: Vec<f32> = (-R..=R)
            .flat_map(|y| (-R..=R).map(move |x| (-((x * x + y * y) as f32) / sigma2).exp()))
            .collect();
        let mut energy = vec![0.0f32; N * N];
        let mut rank = vec![u32::MAX; N * N];
        let mut seed = 0x9e37_79b9u32;
        for order in 0..(N * N) as u32 {
            // Lowest energy among free texels; tiny hash noise breaks ties.
            let mut best = 0;
            let mut best_energy = f32::MAX;
            for (i, e) in energy.iter().enumerate() {
                if rank[i] != u32::MAX {
                    continue;
                }
                seed ^= seed << 13;
                seed ^= seed >> 17;
                seed ^= seed << 5;
                let e = e + (seed as f32 / u32::MAX as f32) * 1e-4;
                if e < best_energy {
                    best_energy = e;
                    best = i;
                }
            }
            rank[best] = order;
            let (bx, by) = ((best % N) as i32, (best / N) as i32);
            for dy in -R..=R {
                for dx in -R..=R {
                    let x = (bx + dx).rem_euclid(N as i32) as usize;
                    let y = (by + dy).rem_euclid(N as i32) as usize;
                    energy[y * N + x] += kernel[((dy + R) * (2 * R + 1) + dx + R) as usize];
                }
            }
        }
        rank.iter()
            .flat_map(|&r| {
                let v = ((r as f32 + 0.5) / (N * N) as f32 * 255.0) as u8;
                [v, v, v, 255]
            })
            .collect()
    }).clone()
}

/// Snap an angular frequency `w` (rad/s) to the nearest non-zero integer
/// harmonic of `2*pi / period` so periodic motion closes seamlessly at `t = period`.
/// Returns `w` unchanged when `period <= 0` (live playback).
pub(crate) fn loop_freq(w: f32, period: f32) -> f32 {
    if period <= 0.0 || !period.is_finite() || w == 0.0 {
        return w;
    }
    let base = std::f32::consts::TAU / period;
    let n = (w.abs() / base).round().max(1.0);
    if w >= 0.0 { n * base } else { -n * base }
}

/// Snap a unit-cycle rate `r` (cycles/s) to an integer multiple of `1 / period`.
pub(crate) fn loop_rate(r: f32, period: f32) -> f32 {
    if period <= 0.0 || !period.is_finite() || r == 0.0 {
        return r;
    }
    let n = (r.abs() * period).round().max(1.0);
    if r >= 0.0 { n / period } else { -n / period }
}

/// `t` folded into one loop (`lt` in the WGSL prelude): every snapped term
/// is periodic in `period`, so this changes nothing but rounding, and the
/// same angle comes out at `t = L` as at `t = 0`. `t` itself when live.
pub(crate) fn loop_time(t: f32, period: f32) -> f32 {
    if period <= 0.0 || !period.is_finite() {
        return t;
    }
    t - period * (t / period).floor()
}

/// The forge: shared targets, the lights and their shadows, the
/// environment, temporal froxel fog and optics.
pub(crate) struct GhostForge {
    pub(crate) targets: gbuffer::FrameTargets,
    lit_layout: wgpu::BindGroupLayout,
    geometry: gbuffer::GeometryPasses,
    swarm_pass: swarm::SwarmPass,
    field_pass: particle_field::FieldPass,
    particle_pass: particles::ParticlePass,
    splat_pass: splat_4d::SplatPass,
    shadow: volumetrics::ShadowMap,
    fog: volumetrics::FroxelFog,
    plume: [[f32; 4]; 5],
    kit: PostKit,
    optics: optics::Optics,
    frame: wgpu::Buffer,
    lights: wgpu::Buffer,
    light_clusters: wgpu::Buffer,
    shadow_priority: lighting::ShadowPriority,
    shadow_layers: Option<[Option<usize>; MAX_LIGHTS]>,
    /// One view-projection uniform per shadow layer.
    shadow_views: Vec<wgpu::Buffer>,
    pub(crate) environment: ibl::Environment,
    frame_index: u32,
    /// Whether the prepared frame moved (camera or a mesh): motion blur.
    moving: bool,
    /// Live gobos: the slots, and which light shows which (slot, strength).
    pub(crate) gobos: gobo::GoboAtlas,
    gobo_lights: [Option<(usize, f32)>; MAX_LIGHTS],
    /// Theatrical fixture shaping per spotlight (IES profile, barn doors, iris, frost, gobo blur).
    pub(crate) spot_fixtures: [ies_profiles::SpotFixture; MAX_LIGHTS],
    /// IES photometric lookup atlas (binding 13).
    ies: ies_profiles::IesAtlas,
    /// Analytical LTC Area Lights system & uniform buffer (bindings 12, 14).
    ltc: ltc_lights::LtcSystem,
    area_lights_buf: wgpu::Buffer,
    pub(crate) area_lights: Vec<ltc_lights::AreaLight>,
    /// Cached Physical Atmospheric Sky generator (updated only on param change).
    pub(crate) sky: Option<sky::PhysicalSky>,
    /// Lazy Animated 360° Procedural 3D Skydome pass (skydome.rs).
    skydome_pass: Option<skydome::SkydomePass>,
    pub(crate) skydome_params: Option<skydome::SkydomeParams>,
    /// Lazy Screen-Space Separable Subsurface Scattering pass (sssss.rs).
    sssss_pass: Option<sssss::SssssPass>,
    pub(crate) sssss_params: sssss::SssssParams,
    /// Lazy GPU Instanced Shell Fur pass (shell_fur.rs).
    strand_fur: Option<strand_fur::Pass>,
    shell_fur: Option<shell_fur::ShellFurPass>,
    pub(crate) fur_spec: Option<shell_fur::ShellFurSpec>,
    /// Preferred `scene.meshes` index for GPU strand hair so stage primitives
    /// (Mirror Floor, Plinth, Cloth, Lamps) or extra objects never steal the groom.
    pub(crate) fur_target: Option<usize>,
    /// Lazy Pluggable 3D Art Medium pass (art_medium.rs).
    art_medium: Option<art_medium::ArtMediumPass>,
    pub(crate) art_medium_params: art_medium::ArtMediumParams,
    /// Lazy 3D Painterly Brush Splatting pass (painterly_splats.rs).
    painterly_splats: Option<painterly_splats::PainterlySplatPass>,
    painterly_cards: Option<(painterly_splats::PainterlySplatSpec, wgpu::Buffer, u32)>,
    pub(crate) painterly_spec: Option<painterly_splats::PainterlySplatSpec>,
    /// Lazy Online Tiny-MLP Neural Radiance Cache (nrc.rs).
    nrc: Option<nrc::NeuralRadianceCache>,
    pub(crate) nrc_params: nrc::NrcParams,
    last_inv_view_proj: Mat4,
    /// Projector lights (sim.rs): the lens frustum that replaces a light's
    /// round cone, its picture filling the rectangle.
    pub(crate) projector_frusta: [Option<Mat4>; MAX_LIGHTS],
    /// Caustics: the maps (made with the first glass volume), which lights
    /// show theirs this frame and how strongly, and a stand-in when off.
    pub(crate) caustics: Option<caustics::Caustics>,
    pub(crate) caustic_lights: [f32; MAX_LIGHTS],
    no_caustics: wgpu::TextureView,
    /// The last prepared scene time: a step back or a jump resets the
    /// temporal antialiasing history (a seek).
    last_time: Option<f32>,
    /// Last frame's depth pyramid, while reflections or contact shadows are on.
    hiz: Option<ssr::HiZ>,
    /// Last frame's ambient occlusion, while it is on, and whether this
    /// frame's pass also traces bounce light.
    gtao: Option<gtao::Gtao>,
    /// Holographic Radiance Cascades (2.5D screen-space GI, hrc.rs).
    pub(crate) hrc: Option<hrc::HrcEngine>,
    pub(crate) hrc_params: Option<hrc::HrcParams>,
    bounce_on: bool,
    /// This frame's scene has haze to draw (fog, floor mist or smoke): the
    /// froxel volume and its composite run. Without it they are skipped
    /// (the picture is the same: no haze leaves every pixel as it was).
    haze_on: bool,
    /// The froxel history is stale (the volume skipped frames).
    haze_stale: bool,
    /// Targets of the last render scales (`set_render_scale`).
    scale_cache: Vec<gbuffer::FrameTargets>,
    /// The display aspect when it differs from the targets' (a Forge layer
    /// in a square shared source frame, stretched back to the output).
    pub(crate) display_aspect: Option<f32>,
    /// Exact loop duration in seconds (`0` = live un-looped playback).
    pub(crate) loop_period: f32,
}

impl GhostForge {
    pub(crate) fn new(device: &wgpu::Device, queue: &wgpu::Queue, width: u32, height: u32) -> Self {
        Self::with_output(device, queue, width, height, optics::OUTPUT_FORMAT)
    }

    /// Finishing into `output_format` (a layer's source-frame slot format).
    pub(crate) fn with_output(device: &wgpu::Device, queue: &wgpu::Queue, width: u32, height: u32, output_format: wgpu::TextureFormat) -> Self {
        let lit_layout = gbuffer::lit_frame_layout(device);
        let kit = PostKit::new(device, queue);
        let uniform = |label: &str, size: usize, usage: wgpu::BufferUsages| {
            device.create_buffer(&wgpu::BufferDescriptor {
                label: Some(label),
                size: size as u64,
                usage: usage | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            })
        };
        let geometry = gbuffer::GeometryPasses::new(device, &lit_layout);
        let ies = ies_profiles::IesAtlas::new(device, queue);
        let ltc = ltc_lights::LtcSystem::new(device, queue, &lit_layout);
        let area_lights_buf = uniform("Forge Area Lights", std::mem::size_of::<ltc_lights::GpuAreaLights>(), wgpu::BufferUsages::UNIFORM);
        Self {
            targets: gbuffer::FrameTargets::new(device, width, height),
            particle_pass: particles::ParticlePass::new(device, &lit_layout, geometry.shadow_frame_layout()),
            splat_pass: splat_4d::SplatPass::new(device, &lit_layout, geometry.shadow_frame_layout()),
            field_pass: particle_field::FieldPass::new(device, &lit_layout, geometry.shadow_frame_layout(), kit.dummy_2d.clone()),
            geometry,
            swarm_pass: swarm::SwarmPass::new(device, &lit_layout),
            shadow: volumetrics::ShadowMap::new(device),
            plume: [[0.0; 4]; 5],
            fog: volumetrics::FroxelFog::new(device, &lit_layout, &kit),
            optics: optics::Optics::new(device, &kit, width, height, output_format),
            kit,
            lit_layout,
            frame: uniform("Forge Frame Uniforms", std::mem::size_of::<FrameUniforms>(), wgpu::BufferUsages::UNIFORM),
            lights: uniform("Forge Lights", std::mem::size_of::<GpuLight>() * MAX_LIGHTS, wgpu::BufferUsages::STORAGE),
            light_clusters: uniform("Forge Light Clusters", std::mem::size_of::<[[u32; 4]; lighting::CLUSTER_VEC4S]>(), wgpu::BufferUsages::UNIFORM),
            shadow_priority: lighting::ShadowPriority::default(),
            shadow_layers: None,
            shadow_views: (0..MAX_SHADOWED)
                .map(|_| uniform("Forge Shadow View", std::mem::size_of::<Mat4>(), wgpu::BufferUsages::UNIFORM))
                .collect(),
            environment: ibl::Environment::studio(device, queue, &Ambient { sky: [0.004, 0.0045, 0.006], ground: [0.002, 0.0018, 0.0016], strips: 0.18 }),
            frame_index: 0,
            moving: true,
            last_time: None,
            gobos: gobo::GoboAtlas::new(device),
            gobo_lights: [None; MAX_LIGHTS],
            spot_fixtures: [ies_profiles::SpotFixture::default(); MAX_LIGHTS],
            ies,
            ltc,
            area_lights_buf,
            area_lights: Vec::new(),
            sky: None,
            skydome_pass: None,
            skydome_params: None,
            sssss_pass: None,
            sssss_params: sssss::SssssParams::default(),
            strand_fur: None,
            shell_fur: None,
            fur_spec: None,
            fur_target: None,
            art_medium: None,
            art_medium_params: art_medium::ArtMediumParams::default(),
            painterly_splats: None,
            painterly_cards: None,
            painterly_spec: None,
            nrc: None,
            nrc_params: nrc::NrcParams::default(),
            last_inv_view_proj: camera::IDENTITY,
            projector_frusta: [None; MAX_LIGHTS],
            caustics: None,
            caustic_lights: [0.0; MAX_LIGHTS],
            no_caustics: device
                .create_texture(&wgpu::TextureDescriptor {
                    label: Some("Forge No Caustics"),
                    size: wgpu::Extent3d { width: 1, height: 1, depth_or_array_layers: 1 },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format: wgpu::TextureFormat::Rgba16Float,
                    usage: wgpu::TextureUsages::TEXTURE_BINDING,
                    view_formats: &[],
                })
                .create_view(&wgpu::TextureViewDescriptor { dimension: Some(wgpu::TextureViewDimension::D2Array), ..Default::default() }),
            hiz: None,
            gtao: None,
            hrc: None,
            hrc_params: None,
            bounce_on: false,
            haze_on: true,
            haze_stale: false,
            scale_cache: Vec::new(),
            display_aspect: None,
            loop_period: 0.0,
        }
    }

    pub(crate) fn swarm_pass(&self) -> &swarm::SwarmPass {
        &self.swarm_pass
    }

    pub(crate) fn field_pass(&self) -> &particle_field::FieldPass {
        &self.field_pass
    }

    pub(crate) fn particle_pass(&self) -> &particles::ParticlePass {
        &self.particle_pass
    }

    /// This frame's live gobos: `(light index, picture, its uv rect,
    /// strength)`, up to `GOBO_SLOTS`, blitted into the slots.
    pub(crate) fn set_gobos(&mut self, device: &wgpu::Device, encoder: &mut wgpu::CommandEncoder, gobos: &[(usize, &wgpu::TextureView, [f32; 4], f32)]) {
        self.gobo_lights = [None; MAX_LIGHTS];
        for (slot, (light, view, rect, strength)) in gobos.iter().take(gobo::GOBO_SLOTS as usize).enumerate() {
            if *light < MAX_LIGHTS {
                self.gobos.update(device, &self.kit.queue, encoder, slot, view, *rect);
                self.gobo_lights[*light] = Some((slot, *strength));
            }
        }
    }

    /// Render procedural animated gobos into free `GoboAtlas` slots for spotlights
    /// that asked for one (without overriding any live layer gobo already bound).
    pub(crate) fn set_procedural_gobos(
        &mut self,
        device: &wgpu::Device,
        encoder: &mut wgpu::CommandEncoder,
        proc_gobos: &[(usize, gobo::ProcGoboSpec)],
        time: f32,
    ) {
        let mut next_slot = self.gobo_lights.iter().filter(|x| x.is_some()).count();
        for (light, spec) in proc_gobos {
            if next_slot >= gobo::GOBO_SLOTS as usize {
                break;
            }
            if *light < MAX_LIGHTS && self.gobo_lights[*light].is_none() {
                self.gobos.update_procedural(device, &self.kit.queue, encoder, next_slot, spec, time, self.loop_period);
                self.gobo_lights[*light] = Some((next_slot, spec.strength));
                next_slot += 1;
            }
        }
    }

    /// Stir the shared fluid this frame (fluid.rs).
    pub(crate) fn set_fluid_impulses(&self, queue: &wgpu::Queue, impulses: &[fluid::Impulse]) {
        self.fog.set_impulses(queue, impulses);
    }

    /// The shared fluid's field while the stage smoke runs, else none.
    pub(crate) fn fluid_field(&self) -> Option<&wgpu::TextureView> {
        self.fog.field()
    }

    /// A 1³ stand-in volume (a binding with nothing to read).
    pub(crate) fn dummy_volume(&self) -> &wgpu::TextureView {
        &self.kit.dummy_3d
    }

    /// The frame uniform buffer (passes outside the forge that read `frame`).
    pub(crate) fn frame_buffer(&self) -> &wgpu::Buffer {
        &self.frame
    }

    /// During a loop export, this frame's index within the loop (offset by
    /// one loop so it is never 0), from the time folded into the period and
    /// the step since the last frame. None live, or across a seek.
    fn loop_jitter_frame(&self, time: f32) -> Option<u32> {
        let period = self.loop_period;
        let dt = time - self.last_time?;
        if period <= 0.0 || !(1e-4..=0.5).contains(&dt) {
            return None;
        }
        let frames = (period / dt).round().max(1.0) as u32;
        let index = (loop_time(time, period) / dt).round() as u32 % frames;
        Some(index + frames)
    }

    /// Forget temporal history (a camera cut).
    pub(crate) fn reset_history(&mut self) {
        self.frame_index = 0;
        self.haze_stale = true;
        self.optics.reset_history();
        self.shadow_priority.reset();
        if let Some(hiz) = self.hiz.as_mut() {
            hiz.valid = false;
        }
        if let Some(gtao) = self.gtao.as_mut() {
            gtao.valid = false;
        }
        if let Some(hrc) = self.hrc.as_mut() {
            hrc.valid = false;
        }
        self.nrc = None;
        if let Some(art) = self.art_medium.as_mut() {
            art.reset();
        }
    }

    /// Pre-assign shadow layers for this frame (so caustics and `prepare` agree
    /// on the exact prioritized shadow layer per light).
    pub(crate) fn assign_shadows(&mut self, lights: &[SpotLight], camera: &Camera, aspect: f32) -> [Option<usize>; MAX_LIGHTS] {
        let layers = self.shadow_priority.assign(lights, camera, aspect);
        self.shadow_layers = Some(layers);
        layers
    }

    /// Adjust the internal G-buffer render scale (`0.5..=1.0`) while keeping
    /// temporal history and lens output at full output resolution.
    pub(crate) fn set_render_scale(&mut self, device: &wgpu::Device, render_scale: f32) {
        let ow = self.optics.output_width();
        let oh = self.optics.output_height();
        let (rw, rh) = taa::scaled_dimensions(ow, oh, render_scale);
        if self.targets.width == rw && self.targets.height == rh {
            return;
        }
        // The targets of the last scales stay (the governor steps back and
        // forth between neighbours): swapped in, not made again.
        let cached = self.scale_cache.iter().position(|t| t.width == rw && t.height == rh);
        let next = match cached {
            Some(at) => self.scale_cache.remove(at),
            None => gbuffer::FrameTargets::new(device, rw, rh),
        };
        let clear = self.targets.clear;
        let old = std::mem::replace(&mut self.targets, next);
        self.targets.clear = clear;
        self.scale_cache.push(old);
        if self.scale_cache.len() > 2 {
            self.scale_cache.remove(0);
        }
        self.optics.set_render_size(device, rw, rh);
        self.hiz = None;
        self.gtao = None;
        self.hrc = None;
        self.nrc = None;
        self.caustics = None;
        self.sssss_pass = None;
        self.art_medium = None;
        self.reset_history();
    }

    /// Estimated GPU memory owned by this Forge instance (targets, history,
    /// optics, shadow array, froxel fog, Hi-Z, caustics and pose history).
    pub(crate) fn memory_bytes(&self) -> u64 {
        let rw = u64::from(self.targets.width);
        let rh = u64::from(self.targets.height);
        // G-buffer: hdr(8) + depth(4) + norm_rough(8) + velocity(4) = 24 B/px
        let gbuffer = rw * rh * 24;
        // Optics: 2x history(8) + 2x scene(8) + 2x half DoF(8) + bloom pyramid (~0.67x8)
        let ow = u64::from(self.optics.output_width());
        let oh = u64::from(self.optics.output_height());
        let optics = ow * oh * 38;
        // Shadow array: 4 layers x 1024^2 x 4 B = 16 MiB
        let shadows = (MAX_SHADOWED as u64) * u64::from(volumetrics::SHADOW_SIZE).pow(2) * 4;
        // Froxel fog (160x90x64 x 8 B x 2 ping-pong ~14.7 MiB)
        let fog = 160 * 90 * 64 * 8 * 2;
        let hiz = if self.hiz.is_some() { rw * rh * 5 } else { 0 };
        let hiz = hiz + self.gtao.as_ref().map_or(0, gtao::Gtao::memory_bytes)
            + self.hrc.as_ref().map_or(0, hrc::HrcEngine::memory_bytes);
        let caustics = if self.caustics.is_some() { (MAX_SHADOWED as u64) * 512 * 512 * 8 } else { 0 };
        gbuffer + optics + shadows + fog + hiz + caustics + self.geometry.pose_memory_bytes()
            + self.strand_fur.as_ref().map_or(0, strand_fur::Pass::memory_bytes)
    }

    /// Draw the scene and finish it into `output` (an Rgba8Unorm view the
    /// size of the targets, display-encoded).
    pub(crate) fn render(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        scene: &ForgeScene,
        output: &wgpu::TextureView,
    ) {
        let frame = self.prepare(device, queue, scene);
        self.encode_surfaces(encoder, &frame);
        if scene.optics.taa || scene.optics.shutter > 0.0 {
            self.geometry.snapshot(device, encoder, &scene.meshes);
        }
        self.encode_fog(device, encoder, &frame);
        self.encode_optics(device, encoder, output);
    }

    /// Upload the frame (uniforms, lights, shadow views) and build its bind
    /// groups. The stages below then encode it; `render` runs them all.
    pub(crate) fn prepare<'s>(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, scene: &'s ForgeScene<'s>) -> PreparedFrame<'s> {
        self.targets.clear = scene.optics.clear_color.unwrap_or([0.0; 3]);
        self.kit.begin_frame();
        let ow = self.optics.output_width();
        let oh = self.optics.output_height();
        let upscaling = self.targets.width != ow || self.targets.height != oh;
        let taa_on = scene.optics.taa || upscaling;
        let aspect = self.display_aspect.unwrap_or(ow as f32 / oh.max(1) as f32);
        let mut uniforms = FrameUniforms::new(scene, self.targets.width, self.targets.height, aspect);
        uniforms.fog_range[3] = self.loop_period.max(0.0);
        // Perfect Loop: the temporal jitter (TAA, fog, contact shadows, SSR)
        // follows the loop's own frame, so frame N jitters like frame 0 and
        // the history it accumulates closes too. 0 still means "no history".
        let seek = self.last_time.is_some_and(|last| scene.time < last - 1e-4 || scene.time > last + 0.5);
        let jitter_frame = self.loop_jitter_frame(scene.time).unwrap_or(self.frame_index);
        uniforms.plume = self.plume;
        self.fog.prepare_smoke(device, scene.time, &mut uniforms.plume);
        self.haze_on = scene.fog.density > 0.0 || scene.optics.cinema.mist > 0.0 || uniforms.plume[0][0] > 0.0 || self.fog.field().is_some();
        let reset_temporal = self.frame_index == 0 || seek || (self.haze_stale && self.haze_on);
        uniforms.misc[2] = if reset_temporal { 0.0 } else { jitter_frame as f32 };
        // Lens passes with nothing to do this frame (optics.rs `encode`).
        self.optics.focus_on = scene.optics.max_coc > 0.0;
        self.optics.bloom_on = scene.optics.bloom > 0.0;
        self.optics.streak_on = scene.optics.streak > 0.0;
        self.optics.halation = scene.optics.halation;
        self.optics.starburst = scene.optics.starburst;
        self.optics.cats_eye = scene.optics.cats_eye;
        self.optics.denoise = scene.optics.denoise;
        self.optics.aa = scene.optics.aa;
        self.last_inv_view_proj = uniforms.inv_view_proj;
        if self.nrc_params.active() {
            if seek {
                self.nrc = None;
            }
            self.nrc.get_or_insert_with(|| nrc::NeuralRadianceCache::new(device, self.targets.width, self.targets.height));
            // NRC query already applies `nrc_params.strength`, so pass unit gain
            // to `gbuffer.rs` (avoiding strength^2 attenuation) and mark cinema2.y = 0
            // so GI uses `gi_at()` at `gtao_gi_tex` dimensions independent of GTAO.
            if self.hrc_params.is_none() && self.nrc_params.strength > 0.0 {
                uniforms.cinema2[0] = 1.0;
                uniforms.cinema2[1] = 0.0;
            }
        } else {
            self.nrc = None;
        }
        if let Some(dome_p) = self.skydome_params.filter(skydome::SkydomeParams::active) {
            let pass = self.skydome_pass.get_or_insert_with(|| skydome::SkydomePass::new(device, &self.lit_layout));
            pass.update(queue, dome_p);
        } else {
            self.skydome_pass = None;
        }
        if let Some(pspec) = self.painterly_spec {
            self.painterly_splats.get_or_insert_with(|| painterly_splats::PainterlySplatPass::new(device, &self.lit_layout));
            if self.painterly_cards.as_ref().is_none_or(|(s, _, _)| *s != pspec) {
                let (buf, n) = painterly_splats::PainterlySplatPass::build_surface_cards(device, pspec, [0.75, 0.42, 0.25], 1.15);
                self.painterly_cards = Some((pspec, buf, n));
            }
        } else {
            self.painterly_cards = None;
        }
        self.optics.finish = scene.optics.cinematic.then_some(optics::FinishPass { grain: scene.optics.grain, tone: scene.optics.tone, streak: scene.optics.streak > 0.0 });
        if scene.optics.cinematic {
            self.optics.ensure_lut(device, queue, scene.optics.tone);
        }
        self.moving = uniforms.view_proj != uniforms.prev_view_proj
            || scene.meshes.iter().any(|draw| draw.model != draw.prev_model)
            || !scene.splats.is_empty()
            || !scene.fields.is_empty()
            || !scene.particle_systems.is_empty();
        let history = taa_on || scene.optics.shutter > 0.0;
        let deforming = self.geometry.prepare_motion(&scene.meshes, self.frame_index == 0 || seek || !history);
        self.moving = (self.moving || deforming) && scene.optics.shutter > 0.0 && !seek && self.frame_index != 0;
        self.last_time = Some(scene.time);
        self.optics.taa = taa_on.then(|| {
            let jitter = taa::taa_jitter(jitter_frame, self.targets.width, self.targets.height);
            uniforms.jitter(jitter);
            taa::TaaFrame { reset: self.frame_index == 0 || seek, reactive: scene.optics.reactive_glass }
        });
        // Reflections: last frame's picture and depth, once there is one
        // (not across a cut or a seek, whose last frame is elsewhere).
        // Contact shadows march the same depth, reflections or not.
        let mut ssr_views = None;
        // Only surfaces (and a particle field's reflections) read the depth
        // pyramid and the occlusion: with none in the frame they are not made.
        let surfaces = !scene.meshes.is_empty();
        let reflects = scene.optics.ssr > 0.0 && (surfaces || !scene.fields.is_empty());
        if reflects || (scene.optics.cinema.contact_shadows && surfaces) {
            let hiz = self.hiz.get_or_insert_with(|| ssr::HiZ::new(device, self.targets.width, self.targets.height));
            if seek {
                hiz.valid = false;
            }
            hiz.full = scene.optics.ssr > 0.0;
            if hiz.valid {
                if scene.optics.ssr > 0.0 {
                    uniforms.taa[3] = scene.optics.ssr;
                    ssr_views = Some((self.optics.previous_scene().clone(), hiz.view.clone()));
                    self.geometry.set_ssr_inputs(ssr_views.clone());
                } else {
                    self.geometry.set_depth_only_input(hiz.view.clone());
                }
                uniforms.cinema[1] = if scene.optics.cinema.contact_shadows { 1.0 } else { 0.0 };
            } else {
                self.geometry.set_ssr_inputs(None);
            }
        } else {
            self.hiz = None;
            self.geometry.set_ssr_inputs(None);
        }
        self.optics.keep_scene = scene.optics.ssr > 0.0 && self.hiz.is_some();
        // Ambient occlusion & Holographic Radiance Cascades GI.
        if let Some(hrc_p) = self.hrc_params {
            let hrc = self.hrc.get_or_insert_with(|| hrc::HrcEngine::new(device, self.targets.width, self.targets.height));
            if seek || self.frame_index == 0 {
                hrc.valid = false;
            }
            if hrc.valid && hrc_p.intensity > 0.0 {
                // `hrc_solve` already applies `hrc_p.intensity`; pass unit gain here.
                uniforms.cinema2[0] = 1.0;
                uniforms.cinema2[1] = 0.0;
            }
        } else {
            self.hrc = None;
        }
        if scene.optics.cinema.ambient_occlusion > 0.0 && surfaces {
            let gtao = self.gtao.get_or_insert_with(|| gtao::Gtao::new(device, self.targets.width, self.targets.height));
            if seek || self.frame_index == 0 {
                gtao.valid = false;
            }
            if gtao.valid {
                uniforms.cinema[0] = scene.optics.cinema.ambient_occlusion;
            }
            // The bounce is traced at the frame's end too: on only when neither HRC nor NRC owns GI.
            if self.hrc_params.is_none() && !self.nrc_params.active() {
                uniforms.cinema2[0] = scene.optics.cinema.bounce;
                uniforms.cinema2[1] = 1.0;
                self.bounce_on = scene.optics.cinema.bounce > 0.0;
            } else {
                self.bounce_on = false;
            }
            let (slices, steps) = scene.optics.cinema.ao_quality.work();
            uniforms.cinema[2] = slices;
            uniforms.cinema[3] = steps;
        } else {
            self.gtao = None;
            self.bounce_on = false;
        }
        let bounce = lighting::emissive_bounce(&scene.meshes);
        uniforms.plume[4][1] = bounce[0];
        uniforms.plume[4][2] = bounce[1];
        uniforms.plume[4][3] = bounce[2];
        queue.write_buffer(&self.frame, 0, bytemuck::bytes_of(&uniforms));
        let clusters = lighting::build_clusters(&scene.lights, &scene.camera, aspect);
        queue.write_buffer(&self.light_clusters, 0, bytemuck::cast_slice(&clusters));
        let layers = self.shadow_layers.take().unwrap_or_else(|| self.shadow_priority.assign(&scene.lights, &scene.camera, aspect));
        let mut packed = lighting::pack_lights_with_layers(&scene.lights, &layers);
        for (light, gobo) in packed.iter_mut().zip(self.gobo_lights.iter()) {
            light.gobo = gobo.map_or([-1.0, 0.0, 0.0, 0.0], |(slot, strength)| [slot as f32, strength, 0.0, 0.0]);
        }
        for (light, frustum) in packed.iter_mut().zip(self.projector_frusta.iter()) {
            if let Some(view_proj) = frustum {
                light.view_proj = *view_proj;
                light.params[0] = -1.0;
            }
        }
        for (light, strength) in packed.iter_mut().zip(self.caustic_lights.iter()) {
            if *strength > 0.0 && self.caustics.is_some() {
                light.gobo[2] = 1.0;
                light.gobo[3] = *strength;
            }
        }
        for (light, fixture) in packed.iter_mut().zip(self.spot_fixtures.iter()) {
            light.shaping = fixture.shaping_vec();
            light.barn_doors = fixture.barn_doors;
        }
        if !packed.is_empty() {
            queue.write_buffer(&self.lights, 0, bytemuck::cast_slice(&packed));
        }
        let packed_areas = ltc_lights::GpuAreaLights::pack(&self.area_lights);
        queue.write_buffer(&self.area_lights_buf, 0, bytemuck::bytes_of(&packed_areas));
        let mut shadowed = Vec::new();
        for light in packed.iter().filter(|light| light.pos[3] >= 0.0) {
            let layer = light.pos[3] as usize;
            queue.write_buffer(&self.shadow_views[layer], 0, bytemuck::bytes_of(&light.view_proj));
            shadowed.push(layer);
        }
        let lit_group = crate::gpu_object_cache::bind_group(device, Some("Forge Lit Frame"), &self.lit_layout, &[
            wgpu::BindGroupEntry { binding: 0, resource: self.frame.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&self.shadow.array) },
            wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::Sampler(&self.shadow.sampler) },
            wgpu::BindGroupEntry { binding: 3, resource: self.lights.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 4, resource: wgpu::BindingResource::TextureView(&self.environment.radiance) },
            wgpu::BindGroupEntry { binding: 5, resource: wgpu::BindingResource::TextureView(&self.environment.irradiance) },
            wgpu::BindGroupEntry { binding: 6, resource: wgpu::BindingResource::Sampler(&self.environment.sampler) },
            wgpu::BindGroupEntry { binding: 7, resource: wgpu::BindingResource::TextureView(&self.gobos.view) },
            wgpu::BindGroupEntry { binding: 8, resource: wgpu::BindingResource::TextureView(self.caustics.as_ref().map_or(&self.no_caustics, |c| &c.view)) },
            wgpu::BindGroupEntry { binding: 9, resource: self.light_clusters.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 10, resource: wgpu::BindingResource::TextureView(self.gtao.as_ref().map_or(&self.kit.dummy_2d, |g| &g.view)) },
            wgpu::BindGroupEntry { binding: 11, resource: wgpu::BindingResource::TextureView(
                self.hrc.as_ref().filter(|h| h.valid).map(|h| h.gi_view())
                    .or_else(|| self.nrc.as_ref().filter(|_| self.nrc_params.active()).map(|n| n.gi_view()))
                    .or_else(|| self.gtao.as_ref().map(|g| &g.gi))
                    .unwrap_or(&self.kit.dummy_2d)
            ) },
            wgpu::BindGroupEntry { binding: 12, resource: self.area_lights_buf.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 13, resource: wgpu::BindingResource::TextureView(&self.ies.view) },
            wgpu::BindGroupEntry { binding: 14, resource: wgpu::BindingResource::TextureView(&self.ltc.lut_view) },
        ]);
        let draws = scene.meshes.iter().enumerate().map(|(slot, draw)| (draw, self.geometry.draw_bind_group(device, queue, slot, draw))).collect();
        let shadow_groups = shadowed
            .into_iter()
            .map(|layer| (layer, self.geometry.shadow_frame_group(device, &self.shadow_views[layer])))
            .collect();
        let particles = scene.particles.map(|(buffer, count)| (self.geometry.particle_bind_group(device, buffer), count));
        let swarm = scene.swarm.map(|swarm| (swarm, self.geometry.particle_bind_group(device, &swarm.visible)));
        let fluid_view = self.fog.field().unwrap_or(&self.kit.dummy_3d);
        let particle_systems = scene
            .particle_systems
            .iter()
            .map(|sys| self.particle_pass.prepare(device, sys, fluid_view))
            .collect();
        let splats = scene.splats.iter().map(|draw| self.splat_pass.prepare(device, queue, draw, &scene.camera, &packed)).collect();
        let (tw, th) = (self.targets.width, self.targets.height);
        let fields = scene
            .fields
            .iter()
            .map(|field| self.field_pass.prepare(device, field, &self.targets.depth.1, ssr_views.as_ref(), tw, th))
            .collect();
        // Strand dynamics read the indexed emitter after deformation. Prefer the
        // layer's explicit scalp target (e.g. Soft Signal / hair-coated apparition mesh)
        // so adding a Mirror Floor, Plinth, Cloth, or extra object never steals the groom.
        let is_strand_host = |d: &&gbuffer::MeshDraw| {
            !d.material.finish.shadow_only
                && d.mesh.index_count >= 3
                && d.mesh.vertices.usage().contains(wgpu::BufferUsages::STORAGE)
                && d.mesh.indices.usage().contains(wgpu::BufferUsages::STORAGE)
        };
        let strands = if let Some((spec, draw)) = self.fur_spec.filter(|s| s.groom.is_some()).and_then(|spec| {
            let picked = self
                .fur_target
                .and_then(|idx| scene.meshes.get(idx))
                .filter(is_strand_host)
                .or_else(|| scene.meshes.iter().find(|d| is_strand_host(d) && d.mesh.index_count > 36))
                .or_else(|| scene.meshes.iter().find(is_strand_host));
            picked.map(|d| (spec, d))
        }) {
            let pass = self.strand_fur.get_or_insert_with(|| strand_fur::Pass::new(device, &self.lit_layout, self.geometry.shadow_frame_layout()));
            Some(pass.prepare(device, queue, draw, spec, scene.time, self.loop_period))
        } else {
            self.strand_fur = None;
            None
        };
        let fur_draws: Vec<(&'s gbuffer::GpuMesh, wgpu::BindGroup, u32)> = if let Some(fur_spec) = self.fur_spec.filter(|s| s.groom.is_none()) {
            let fur_pass = self.shell_fur.get_or_insert_with(|| shell_fur::ShellFurPass::new(device, &self.lit_layout));
            scene.meshes.iter().enumerate().filter(|(_, d)| !d.material.finish.shadow_only).map(|(slot, d)| {
                let bg = fur_pass.prepare(device, queue, slot, d.model, d.prev_model, fur_spec);
                (d.mesh, bg, fur_spec.shells)
            }).collect()
        } else {
            Vec::new()
        };
        let painterly_draw = if let (Some(ps_pass), Some((ps_spec, ps_buf, ps_count))) = (self.painterly_splats.as_ref(), self.painterly_cards.as_ref()) {
            let model = camera::translation([0.0, 1.2, 0.0]);
            Some((ps_pass.prepare(device, queue, ps_buf, *ps_count, model, model, *ps_spec), *ps_count))
        } else {
            None
        };
        PreparedFrame { mirror_instances: match scene.optics.mirrors[2] as u32 {
            0 => 1, 1 | 2 => 2, m => 1 + 2 * (m - 2).min(4),
        }, area_light_count: packed_areas.count_pad[0], lit_group, draws, strands, fur_draws, painterly_draw, shadow_groups, particles, swarm, particle_systems, splats, fields }
    }

    /// Shadow maps, then every surface lit into the shared G-buffer.
    /// Splats deform first, so the shadow maps and the relight see this
    /// frame's pose; they draw after the opaque meshes and before the
    /// additive particles.
    pub(crate) fn encode_surfaces(&self, encoder: &mut wgpu::CommandEncoder, frame: &PreparedFrame) {
        self.particle_pass.encode_simulate(encoder, &frame.lit_group, &frame.particle_systems);
        self.splat_pass.encode_deform(encoder, &frame.lit_group, &frame.splats);
        for field in &frame.fields {
            self.field_pass.encode_simulate(encoder, &frame.lit_group, field);
        }
        let hair = self.strand_fur.as_ref().zip(frame.strands.as_ref());
        if let Some((pass, groom)) = hair {
            pass.integrate(encoder, groom);
        }
        for (layer, group) in &frame.shadow_groups {
            self.geometry.encode_shadows(encoder, &self.shadow.layers[*layer], group, &frame.draws);
            if let Some((pass, groom)) = hair {
                pass.shadow(encoder, groom, &self.shadow.layers[*layer], group);
            }
            self.particle_pass.encode_shadows(encoder, &self.shadow.layers[*layer], group, &frame.particle_systems);
            self.splat_pass.encode_shadow(encoder, *layer, &self.shadow.layers[*layer], group, &frame.splats);
            for field in &frame.fields {
                self.field_pass.encode_shadow(encoder, &self.shadow.layers[*layer], group, field);
            }
        }
        if let Some((swarm, _)) = &frame.swarm {
            self.swarm_pass.encode(encoder, &frame.lit_group, swarm);
        }
        self.splat_pass.encode_shade_sort(encoder, &frame.lit_group, &frame.splats);
        let prepassed = self.geometry.encode_prepass(encoder, &self.targets.depth.1, &frame.lit_group, &frame.draws, frame.mirror_instances);
        let mut pass = if prepassed { self.targets.begin_pass_prepassed(encoder) } else { self.targets.begin_pass(encoder, true) };
        if let Some(dome) = self.skydome_pass.as_ref() {
            dome.draw(&mut pass, &frame.lit_group);
        }
        self.geometry.draw_meshes(&mut pass, &frame.lit_group, &frame.draws, frame.mirror_instances, prepassed);
        if let Some((strands, groom)) = hair {
            strands.render(&mut pass, groom, &frame.lit_group);
        }
        if let Some(fur_pass) = self.shell_fur.as_ref() {
            for (mesh, bg, shells) in &frame.fur_draws {
                fur_pass.draw(&mut pass, &frame.lit_group, mesh, bg, *shells);
            }
        }
        self.ltc.draw_cards(&mut pass, &frame.lit_group, frame.area_light_count);
        if let (Some(ps_pass), Some((ps_group, ps_count))) = (self.painterly_splats.as_ref(), frame.painterly_draw.as_ref()) {
            ps_pass.draw(&mut pass, &frame.lit_group, ps_group, *ps_count);
        }
        for field in &frame.fields {
            self.field_pass.draw_surfaces(&mut pass, &frame.lit_group, field);
        }
        self.particle_pass.draw_spheres(&mut pass, &frame.lit_group, &frame.particle_systems);
        self.splat_pass.draw(&mut pass, &frame.lit_group, &frame.splats);
        self.geometry.draw_particles(
            &mut pass,
            &frame.lit_group,
            frame.particles.as_ref().map(|(group, count)| (group, *count)),
            frame.swarm.as_ref().map(|(swarm, group)| (group, &swarm.args, swarm.sculpt.is_some())),
        );
        self.particle_pass.draw_volumetrics(&mut pass, &frame.lit_group, &frame.particle_systems);
        drop(pass);
        for field in &frame.fields {
            self.field_pass.encode_points(encoder, &frame.lit_group, field, &self.targets);
        }
    }

    /// The froxel volume (with history) and its composite over the frame.
    pub(crate) fn encode_fog(&mut self, device: &wgpu::Device, encoder: &mut wgpu::CommandEncoder, frame: &PreparedFrame) {
        if self.sssss_params.active() {
            let pass = self.sssss_pass.get_or_insert_with(|| sssss::SssssPass::new(device, &self.kit, self.targets.width, self.targets.height));
            pass.encode(
                device,
                encoder,
                &self.kit,
                &self.frame,
                &self.targets.hdr_color.0,
                &self.targets.hdr_color.1,
                &self.targets.norm_rough.1,
                &self.targets.depth.1,
                self.sssss_params,
            );
        } else {
            self.sssss_pass = None;
        }
        if self.art_medium_params.active() {
            let art = self.art_medium.get_or_insert_with(|| art_medium::ArtMediumPass::new(device, &self.kit, self.targets.width, self.targets.height));
            art.encode(
                device,
                encoder,
                &self.kit,
                &self.frame,
                &self.targets.hdr_color.0,
                &self.targets.hdr_color.1,
                &self.targets.norm_rough.1,
                &self.targets.velocity.1,
                &self.targets.depth.1,
                self.art_medium_params,
            );
        } else {
            self.art_medium = None;
        }
        // No haze and no depth of field (whose circle of confusion the
        // composite writes): the optics start from the G-buffer itself.
        if !self.haze_on && !self.optics.focus_on {
            self.optics.direct = Some((self.targets.hdr_color.0.clone(), self.targets.hdr_color.1.clone()));
            self.haze_stale = true;
            return;
        }
        self.optics.direct = None;
        // Coming back after skipped frames: start the volume afresh.
        let index = if std::mem::take(&mut self.haze_stale) { 0 } else { self.frame_index };
        self.fog.encode_volume(device, encoder, &frame.lit_group, index, &self.targets.depth.1);
        self.fog.encode_apply(device, encoder, &self.kit, &self.frame, &self.targets, self.optics.scene_view());
    }

    /// The optics into `output`; ends the frame.
    pub(crate) fn encode_optics(&mut self, device: &wgpu::Device, encoder: &mut wgpu::CommandEncoder, output: &wgpu::TextureView) {
        self.optics.encode(device, encoder, &self.kit, &self.frame, &self.targets, output, self.moving);
        // Next frame's caustics land on this frame's depth (glass made clear).
        if let Some(caustics) = self.caustics.as_mut() {
            caustics.encode_receivers(device, encoder, &self.targets.depth.1, &self.targets.norm_rough.1);
        }
        // Next frame's reflections and contact shadows march this frame's depth.
        if let Some(hiz) = self.hiz.as_mut() {
            hiz.encode(device, encoder, &self.targets.depth.1, &self.kit.dummy_2d);
            hiz.valid = true;
        }
        // And its surfaces find their occlusion in it.
        if let Some(gtao) = self.gtao.as_mut() {
            gtao.encode(device, encoder, &self.frame, &self.targets.depth.1, &self.targets.hdr_color.1, self.bounce_on);
        }
        // Holographic Radiance Cascades: instant noiseless colored bounce light for next frame.
        if let (Some(hrc), Some(hrc_p)) = (self.hrc.as_mut(), self.hrc_params) {
            hrc.encode_screen_gi(
                device,
                &self.kit.queue,
                encoder,
                &self.targets.hdr_color.1,
                &self.targets.depth.1,
                &self.targets.norm_rough.1,
                self.targets.width,
                self.targets.height,
                hrc_p,
            );
        }
        // Online Tiny-MLP Neural Radiance Cache update for next frame.
        if let Some(nrc) = self.nrc.as_mut() {
            nrc.encode(
                device,
                &self.kit.queue,
                encoder,
                self.last_inv_view_proj,
                &self.targets.hdr_color.1,
                &self.targets.depth.1,
                &self.targets.norm_rough.1,
                self.targets.width,
                self.targets.height,
                self.nrc_params,
            );
        }
        self.frame_index += 1;
    }
}

/// One frame's uploads and bind groups, between `prepare` and the stages.
pub(crate) struct PreparedFrame<'s> {
    mirror_instances: u32,
    area_light_count: u32,
    lit_group: wgpu::BindGroup,
    draws: Vec<(&'s gbuffer::MeshDraw<'s>, wgpu::BindGroup)>,
    strands: Option<strand_fur::Frame>,
    fur_draws: Vec<(&'s gbuffer::GpuMesh, wgpu::BindGroup, u32)>,
    painterly_draw: Option<(wgpu::BindGroup, u32)>,
    shadow_groups: Vec<(usize, wgpu::BindGroup)>,
    particles: Option<(wgpu::BindGroup, u32)>,
    swarm: Option<(&'s swarm::Swarm, wgpu::BindGroup)>,
    particle_systems: Vec<particles::PreparedParticleSystem<'s>>,
    splats: Vec<splat_4d::PreparedSplat<'s>>,
    fields: Vec<particle_field::PreparedField<'s>>,
}

/// A headless device on the platform's own backend (Metal, D3D12, Vulkan),
/// falling back to its software adapter (WARP, lavapipe) on a GPU-less CI
/// runner. Asks for adapter format features when offered (R16Float storage).
/// Validation errors are collected rather than panicking, so a test can
/// assert there were none.
#[cfg(test)]
pub(crate) struct TestGpu {
    pub(crate) device: wgpu::Device,
    pub(crate) queue: wgpu::Queue,
    pub(crate) adapter: wgpu::Adapter,
    pub(crate) errors: std::sync::Arc<std::sync::Mutex<Vec<String>>>,
    /// On a software adapter (WARP, lavapipe on CI) GPU tests run one at a
    /// time: several heavy ones at once on a CPU rasterizer can keep a
    /// submission running past the driver's timeout, and the device removed
    /// then invalidates every test's device at once.
    _software_serial: Option<std::sync::MutexGuard<'static, ()>>,
}

/// Whole Forge frames (every pass, at stills sizes) take a CPU rasterizer
/// (WARP, lavapipe) past the driver's timeout, which removes the device for
/// every test. Such tests skip on a software adapter, saying so; the
/// kernel-level tests still run there.
#[cfg(test)]
pub(crate) fn skip_full_frames_on_software(gpu: &TestGpu) -> bool {
    let software = gpu.adapter.get_info().device_type == wgpu::DeviceType::Cpu;
    if software {
        eprintln!("[ghost-forge test] skipped on a software adapter: whole Forge frames exceed its driver timeout");
    }
    software
}

#[cfg(test)]
static SOFTWARE_GPU_SERIAL: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[cfg(test)]
pub(crate) fn test_gpu() -> Option<TestGpu> {
    // The render core's own limits (`gpu/device.rs` `core_device_limits`):
    // what every layer meets in the app. GA_TEST_ADAPTER_LIMITS=1 runs on
    // the adapter's full limits instead (look development only).
    if std::env::var("GA_TEST_ADAPTER_LIMITS").as_deref() == Ok("1") {
        return test_gpu_with(wgpu::Adapter::limits);
    }
    test_gpu_core_limits()
}

/// A test device with the render core's own limits (`gpu/device.rs`:
/// wgpu defaults, e.g. 8 storage buffers per stage), not the adapter's:
/// what a layer meets in the app. GA_TEST_DEFAULT_LIMITS=1 keeps the buffer
/// sizes at the portable defaults too (the smallest a D3D12/Vulkan software
/// adapter offers).
#[cfg(test)]
pub(crate) fn test_gpu_core_limits() -> Option<TestGpu> {
    if std::env::var("GA_TEST_DEFAULT_LIMITS").as_deref() == Ok("1") {
        return test_gpu_with(|adapter| wgpu::Limits { max_texture_array_layers: adapter.limits().max_texture_array_layers, ..wgpu::Limits::default() });
    }
    test_gpu_with(|adapter| crate::gpu::core_device_limits(&adapter.limits(), 0))
}

#[cfg(test)]
fn test_gpu_with(limits: impl Fn(&wgpu::Adapter) -> wgpu::Limits) -> Option<TestGpu> {
    let mut descriptor = wgpu::InstanceDescriptor::new_without_display_handle();
    descriptor.backends = if std::env::var("WGPU_BACKEND").as_deref() == Ok("vulkan") {
        wgpu::Backends::VULKAN
    } else if cfg!(target_os = "windows") {
        wgpu::Backends::DX12
    } else if cfg!(target_vendor = "apple") {
        wgpu::Backends::METAL
    } else {
        wgpu::Backends::VULKAN
    };
    let instance = wgpu::Instance::new(descriptor);
    let adapter = [false, true].into_iter().find_map(|fallback| {
        pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::HighPerformance,
            force_fallback_adapter: fallback,
            compatible_surface: None,
            apply_limit_buckets: false,
        }))
        .ok()
    })?;
    let info = adapter.get_info();
    eprintln!("[ghost-forge test] adapter {} ({:?}, {:?})", info.name, info.backend, info.device_type);
    let wanted = wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES
        | wgpu::Features::FLOAT32_FILTERABLE
        | wgpu::Features::INDIRECT_FIRST_INSTANCE
        | wgpu::Features::TIMESTAMP_QUERY;
    let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor {
        label: Some("Ghost Forge Test Device"),
        required_features: adapter.features() & wanted,
        required_limits: limits(&adapter),
        ..Default::default()
    }))
    .ok()?;
    let errors = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
    let sink = errors.clone();
    device.on_uncaptured_error(std::sync::Arc::new(move |error: wgpu::Error| {
        eprintln!("[ghost-forge test] GPU error: {error}");
        sink.lock().unwrap().push(error.to_string());
    }));
    // Say so when the driver removes the device: every later buffer reads
    // as "invalid", which otherwise hides the cause.
    device.set_device_lost_callback(|reason, message| {
        eprintln!("[ghost-forge test] device lost ({reason:?}): {message}");
    });
    let software = adapter.get_info().device_type == wgpu::DeviceType::Cpu;
    let _software_serial = software.then(|| {
        let guard = SOFTWARE_GPU_SERIAL.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        // Which test holds the software GPU, so a device loss names its test.
        eprintln!("[ghost-forge test] software GPU: {}", std::thread::current().name().unwrap_or("?"));
        guard
    });
    Some(TestGpu { device, queue, adapter, errors, _software_serial })
}

/// Read a texture's level 0 (2D, or every slice of a volume) back to bytes,
/// rows packed tightly.
#[cfg(test)]
pub(crate) fn read_texture(gpu: &TestGpu, texture: &wgpu::Texture, bytes_per_texel: u32) -> Vec<u8> {
    let size = texture.size();
    let row = size.width * bytes_per_texel;
    let padded = row.div_ceil(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT) * wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
    let layers = size.depth_or_array_layers;
    let buffer = gpu.device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("Ghost Forge Test Readback"),
        size: (padded * size.height * layers) as u64,
        usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    let mut encoder = gpu.device.create_command_encoder(&Default::default());
    encoder.copy_texture_to_buffer(
        texture.as_image_copy(),
        wgpu::TexelCopyBufferInfo {
            buffer: &buffer,
            layout: wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(padded),
                rows_per_image: Some(size.height),
            },
        },
        size,
    );
    gpu.queue.submit([encoder.finish()]);
    buffer.slice(..).map_async(wgpu::MapMode::Read, |_| {});
    let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
    let mapped = buffer.slice(..).get_mapped_range().expect("mapped readback");
    let mut out = Vec::with_capacity((row * size.height * layers) as usize);
    for chunk in mapped.chunks(padded as usize) {
        out.extend_from_slice(&chunk[..row as usize]);
    }
    out
}

/// IEEE half to f32.
#[cfg(test)]
pub(crate) fn half_to_f32(bits: u16) -> f32 {
    let sign = if bits & 0x8000 != 0 { -1.0 } else { 1.0 };
    let exponent = ((bits >> 10) & 0x1f) as i32;
    let mantissa = (bits & 0x3ff) as f32;
    match exponent {
        0 => sign * mantissa * 2f32.powi(-24),
        31 => if mantissa == 0.0 { sign * f32::INFINITY } else { f32::NAN },
        _ => sign * (1.0 + mantissa / 1024.0) * 2f32.powi(exponent - 15),
    }
}

/// A 5x7 debug font, A-Z, 0-9 and a little punctuation (stills captions).
// Also the particle field's text point sets.
pub(crate) fn glyph(c: char) -> [u8; 7] {
    match c.to_ascii_uppercase() {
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
        'A' => [0x0E, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11],
        'B' => [0x1E, 0x11, 0x11, 0x1E, 0x11, 0x11, 0x1E],
        'C' => [0x0E, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0E],
        'D' => [0x1E, 0x11, 0x11, 0x11, 0x11, 0x11, 0x1E],
        'E' => [0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x1F],
        'F' => [0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x10],
        'G' => [0x0E, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0F],
        'H' => [0x11, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11],
        'I' => [0x0E, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0E],
        'J' => [0x07, 0x02, 0x02, 0x02, 0x02, 0x12, 0x0C],
        'K' => [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
        'L' => [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1F],
        'M' => [0x11, 0x1B, 0x15, 0x15, 0x11, 0x11, 0x11],
        'N' => [0x11, 0x11, 0x19, 0x15, 0x13, 0x11, 0x11],
        'O' => [0x0E, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E],
        'P' => [0x1E, 0x11, 0x11, 0x1E, 0x10, 0x10, 0x10],
        'Q' => [0x0E, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0D],
        'R' => [0x1E, 0x11, 0x11, 0x1E, 0x14, 0x12, 0x11],
        'S' => [0x0F, 0x10, 0x10, 0x0E, 0x01, 0x01, 0x1E],
        'T' => [0x1F, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
        'U' => [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E],
        'V' => [0x11, 0x11, 0x11, 0x11, 0x11, 0x0A, 0x04],
        'W' => [0x11, 0x11, 0x11, 0x15, 0x15, 0x15, 0x0A],
        'X' => [0x11, 0x11, 0x0A, 0x04, 0x0A, 0x11, 0x11],
        'Y' => [0x11, 0x11, 0x0A, 0x04, 0x04, 0x04, 0x04],
        'Z' => [0x1F, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1F],
        '.' => [0, 0, 0, 0, 0, 0x0C, 0x0C],
        '/' => [0x01, 0x01, 0x02, 0x04, 0x08, 0x10, 0x10],
        '(' => [0x02, 0x04, 0x08, 0x08, 0x08, 0x04, 0x02],
        ')' => [0x08, 0x04, 0x02, 0x02, 0x02, 0x04, 0x08],
        '-' => [0, 0, 0, 0x1F, 0, 0, 0],
        '+' => [0, 0x04, 0x04, 0x1F, 0x04, 0x04, 0],
        ':' => [0, 0x0C, 0x0C, 0, 0x0C, 0x0C, 0],
        ',' => [0, 0, 0, 0, 0x0C, 0x04, 0x08],
        _ => [0; 7],
    }
}

/// Burn a caption into the bottom-left corner of an RGBA8 image.
#[cfg(test)]
pub(crate) fn caption(pixels: &mut [u8], width: u32, height: u32, text: &str) {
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
        for (r, bits) in glyph(ch).iter().enumerate() {
            for col in 0..5u32 {
                if bits & (0x10 >> col) == 0 {
                    continue;
                }
                for sy in 0..scale {
                    for sx in 0..scale {
                        let x = x0 + (k as u32 * 6 + col) * scale + sx;
                        let y = y0 + r as u32 * scale + sy;
                        if x >= width {
                            continue;
                        }
                        let i = ((y * width + x) * 4) as usize;
                        pixels[i..i + 3].copy_from_slice(&[235, 235, 230]);
                    }
                }
            }
        }
    }
}
