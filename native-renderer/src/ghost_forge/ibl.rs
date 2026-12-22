//! Image-based light: an HDR environment, prefiltered once (not per frame)
//! into what the lit passes read.
//!
//! The source is an equirectangular 1024x512 radiance map with a mip chain:
//! either a procedural studio (a dark room with rectangular softboxes, so
//! metal shows proper highlights instead of a hard band) or an HDRI the
//! caller hands in as linear RGBA floats. From it:
//! - `radiance` 512x256, `RADIANCE_MIPS` levels: level m is the source
//!   convolved with GGX at roughness m / (levels - 1), importance sampled
//!   with filtered lookups (the sample's solid angle picks the source mip);
//! - `irradiance` 64x32: the cosine-weighted (diffuse) convolution.
//!   Shaders sample both with `env_specular` / `env_diffuse` and the
//!   split-sum `env_brdf` (see `LIGHT_FNS`).
//!
//! Besides the ambient-driven studio and an HDRI, six rooms drawn here
//! (`IblPreset`): a studio of softboxes, a clerestory, a neon corridor, a
//! concrete hall under a skylight, a concert rig and a black void. Each is
//! a box room around the camera with its lights on its walls, so what a
//! mirror shows moves like a room rather than a painted sky.

use super::Ambient;

pub(crate) const RADIANCE_MIPS: u32 = 6;
const SOURCE: (u32, u32) = (1024, 512);
const SOURCE_MIPS: u32 = 10;
const RADIANCE: (u32, u32) = (512, 256);
const IRRADIANCE: (u32, u32) = (64, 32);
const FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;

const SHADER: &str = r#"
const PI: f32 = 3.14159265;
@group(0) @binding(0) var<uniform> params: array<vec4f, 4>;
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var lin: sampler;
@group(0) @binding(3) var dst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(4) var hdri: texture_2d<f32>;

fn dir_of(uv: vec2f) -> vec3f {
    let phi = (uv.x - 0.5) * 2.0 * PI;
    let theta = uv.y * PI;
    return vec3f(sin(theta) * cos(phi), cos(theta), sin(theta) * sin(phi));
}
fn uv_of(d: vec3f) -> vec2f {
    return vec2f(atan2(d.z, d.x) / (2.0 * PI) + 0.5, acos(clamp(d.y, -1.0, 1.0)) / PI);
}
fn texel_uv(id: vec2u) -> vec2f { return (vec2f(id) + 0.5) / vec2f(textureDimensions(dst)); }
fn basis(n: vec3f) -> mat3x3f {
    let up = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(n.y) > 0.99);
    let t = normalize(cross(up, n));
    return mat3x3f(t, cross(n, t), n);
}
fn hammersley(i: u32, n: u32) -> vec2f {
    return vec2f((f32(i) + 0.5) / f32(n), f32(reverseBits(i)) * 2.3283064e-10);
}

// A rectangular softbox seen from the centre: facing direction c, half
// extents (tangent-plane units) e, slightly hotter in the middle.
fn softbox(d: vec3f, c: vec3f, e: vec2f) -> f32 {
    let t = dot(d, c);
    if (t <= 0.0) { return 0.0; }
    let b = basis(c);
    let p = d / t - c;
    let u = abs(dot(p, b[0])) / e.x;
    let v = abs(dot(p, b[1])) / e.y;
    let edge = (1.0 - smoothstep(0.94, 1.0, u)) * (1.0 - smoothstep(0.94, 1.0, v));
    return edge * (1.0 - 0.25 * (u * u + v * v) * 0.5);
}

// params[0]: sky rgb, strip strength; params[1]: ground rgb.
@compute @workgroup_size(8, 8)
fn studio(@builtin(global_invocation_id) id: vec3u) {
    if (any(id.xy >= textureDimensions(dst))) { return; }
    let d = dir_of(texel_uv(id.xy));
    let s = params[0].w;
    var c = mix(params[1].rgb, params[0].rgb, smoothstep(-0.25, 0.6, d.y));
    c += vec3f(1.0, 0.97, 0.93) * 14.0 * s * softbox(d, normalize(vec3f(0.15, 1.0, -0.25)), vec2f(0.42, 0.3));
    c += vec3f(1.0, 0.9, 0.78) * 24.0 * s * softbox(d, normalize(vec3f(-1.0, 0.25, -0.35)), vec2f(0.09, 0.62));
    c += vec3f(0.84, 0.92, 1.0) * 18.0 * s * softbox(d, normalize(vec3f(0.9, 0.2, -0.9)), vec2f(0.06, 0.5));
    c += vec3f(1.0, 0.96, 0.9) * 4.0 * s * softbox(d, normalize(vec3f(0.25, 0.18, 1.0)), vec2f(0.8, 0.3));
    textureStore(dst, id.xy, vec4f(c, 1.0));
}

// ── Rooms (IblPreset) ──
// The camera stands 1.5 m over the floor of a box room `half` wide/deep,
// `up` metres to the ceiling. Where `d` meets it: the point and the face
// (0 floor, 1 ceiling, 2 -x, 3 +x, 4 -z, 5 +z).
struct Hit { p: vec3f, face: u32 };
fn room(d: vec3f, half: vec2f, up: f32) -> Hit {
    let lo = vec3f(-half.x, -1.5, -half.y);
    let hi = vec3f(half.x, up, half.y);
    let safe = select(d, vec3f(1e-6), abs(d) < vec3f(1e-6));
    let t1 = hi / safe;
    let t0 = lo / safe;
    let tx = max(t0.x, t1.x);
    let ty = max(t0.y, t1.y);
    let tz = max(t0.z, t1.z);
    var t = tx;
    var face = select(2u, 3u, d.x > 0.0);
    if (ty < t) { t = ty; face = select(0u, 1u, d.y > 0.0); }
    if (tz < t) { t = tz; face = select(4u, 5u, d.z > 0.0); }
    return Hit(d * t, face);
}
// A lit rectangle on a face: `q` the point in the face's two axes, centre
// `c`, half size `e`, edges `soft` metres wide.
fn panel(q: vec2f, c: vec2f, e: vec2f, soft: f32) -> f32 {
    let a = abs(q - c) - e;
    return 1.0 - smoothstep(-soft, soft * 0.25, max(a.x, a.y));
}
// A thin tube: distance `dist` from its axis, radius `r`, with a little
// glow around it.
fn tube(dist: f32, r: f32) -> f32 {
    return (1.0 - smoothstep(r * 0.7, r, dist)) + 0.04 * exp(-dist / (r * 6.0));
}

fn neon_lights(d: vec3f) -> vec3f {
    let h = room(d, vec2f(2.4, 40.0), 3.0);
    let p = h.p;
    var c = vec3f(0.0025, 0.0022, 0.003);
    let magenta = vec3f(1.0, 0.08, 0.55);
    let cyan = vec3f(0.05, 0.75, 1.0);
    if (h.face == 2u) {
        c += magenta * 7.0 * tube(abs(p.y - 1.25), 0.035);
        c += magenta * 2.5 * tube(abs(p.y + 0.55), 0.02);
    } else if (h.face == 3u) {
        c += cyan * 7.0 * tube(abs(p.y - 0.35), 0.035);
        // Uprights every four metres.
        c += cyan * 4.0 * tube(abs(fract(p.z / 4.0 + 0.5) - 0.5) * 4.0, 0.03) * step(-1.2, p.y) * step(p.y, 2.6);
    } else if (h.face == 1u) {
        // Cross bars down the ceiling, alternating colour.
        let k = floor(p.z / 3.0 + 0.5);
        let bar = tube(abs(p.z - k * 3.0), 0.03) * step(abs(p.x), 1.9);
        c += mix(cyan, magenta, step(0.5, fract(k * 0.5))) * 5.0 * bar;
    } else if (h.face >= 4u) {
        // Far down the corridor: a soft haze of the colours.
        c += (magenta * 0.06 + cyan * 0.05) * exp(-abs(p.y - 0.6) * 0.8);
    }
    return c;
}

// params[0]: preset (0..5), intensity, rotation (turns); params[1]: tint rgb.
@compute @workgroup_size(8, 8)
fn preset(@builtin(global_invocation_id) id: vec3u) {
    if (any(id.xy >= textureDimensions(dst))) { return; }
    let raw = dir_of(texel_uv(id.xy));
    let turn = params[0].z * 2.0 * PI;
    let d = vec3f(raw.x * cos(turn) - raw.z * sin(turn), raw.y, raw.x * sin(turn) + raw.z * cos(turn));
    let kind = u32(params[0].x + 0.5);
    var c = vec3f(0.0);
    if (kind == 0u) {
        // Studio softbox: an overhead scrim, two tall strips, a dark floor.
        let h = room(d, vec2f(6.0, 6.0), 4.5);
        let p = h.p;
        c = vec3f(0.006, 0.0058, 0.0055);
        if (h.face == 1u) {
            c += vec3f(1.0, 0.97, 0.93) * 4.2 * panel(p.xz, vec2f(0.0, -0.6), vec2f(1.6, 1.1), 0.25);
            c += vec3f(1.0, 0.97, 0.93) * 0.05 * exp(-length(p.xz - vec2f(0.0, -0.6)) * 0.4);
        } else if (h.face == 2u) {
            c += vec3f(1.0, 0.9, 0.78) * 6.0 * panel(p.zy, vec2f(-1.8, 1.2), vec2f(0.28, 1.9), 0.05);
        } else if (h.face == 3u) {
            c += vec3f(0.84, 0.92, 1.0) * 5.0 * panel(p.zy, vec2f(-2.6, 1.0), vec2f(0.2, 1.7), 0.05);
        } else if (h.face == 5u) {
            c += vec3f(1.0, 0.96, 0.9) * 0.9 * panel(p.xy, vec2f(0.8, 0.6), vec2f(2.4, 0.9), 0.4);
        } else if (h.face == 0u) {
            c += vec3f(0.02, 0.019, 0.018) * exp(-length(p.xz - vec2f(0.0, -0.6)) * 0.35);
        }
    } else if (kind == 1u) {
        // Cathedral clerestory: tall arched windows high on both sides, a
        // rose at the end, deep stone below.
        let h = room(d, vec2f(8.0, 18.0), 14.0);
        let p = h.p;
        c = vec3f(0.009, 0.0085, 0.008) * (0.4 + 0.6 * smoothstep(-1.5, 12.0, p.y));
        let day = vec3f(0.82, 0.9, 1.0);
        if (h.face == 2u || h.face == 3u) {
            let z = p.z - floor(p.z / 4.0 + 0.5) * 4.0;
            let shaft = panel(vec2f(z, p.y), vec2f(0.0, 8.0), vec2f(0.7, 2.2), 0.06);
            let arch = 1.0 - smoothstep(0.62, 0.7, length(vec2f(z, max(p.y - 10.2, 0.0))));
            let lit = max(shaft, arch * step(10.2, p.y)) * step(abs(p.z), 16.0);
            c += day * 5.0 * lit;
        } else if (h.face == 4u) {
            let r = length(p.xy - vec2f(0.0, 9.5));
            let rose = (1.0 - smoothstep(2.0, 2.1, r)) * (0.6 + 0.4 * cos(atan2(p.y - 9.5, p.x) * 12.0));
            c += mix(vec3f(1.0, 0.55, 0.25), vec3f(0.35, 0.45, 1.0), smoothstep(0.4, 1.8, r)) * 2.2 * rose;
        } else if (h.face == 0u) {
            c += day * 0.012;
        }
    } else if (kind == 2u) {
        // Neon corridor: magenta and cyan tubes and a wet floor that
        // mirrors them.
        let h = room(d, vec2f(2.4, 40.0), 3.0);
        if (h.face == 0u) {
            let mirrored = neon_lights(vec3f(d.x, -d.y, d.z));
            c = vec3f(0.0015) + mirrored * 0.32;
        } else {
            c = neon_lights(d);
        }
    } else if (kind == 3u) {
        // Brutalist hall: a broad overcast skylight, board-formed concrete,
        // one warm tungsten strip.
        let h = room(d, vec2f(10.0, 10.0), 8.0);
        let p = h.p;
        let concrete = vec3f(0.032, 0.033, 0.036);
        let seams = 1.0 - 0.35 * (1.0 - smoothstep(0.0, 0.03, abs(fract(p.y / 1.2) - 0.5) * 1.2));
        c = concrete * seams * (0.55 + 0.45 * smoothstep(-1.5, 8.0, p.y));
        if (h.face == 1u) {
            let sky = panel(p.xz, vec2f(0.0), vec2f(4.5, 4.5), 1.2);
            c = mix(c, vec3f(0.75, 0.82, 0.95) * 2.4, sky);
        } else if (h.face == 2u) {
            c += vec3f(1.0, 0.68, 0.38) * 6.0 * panel(p.zy, vec2f(0.0, 0.4), vec2f(3.0, 0.05), 0.02);
            c += vec3f(1.0, 0.68, 0.38) * 0.15 * exp(-abs(p.y - 0.4) * 1.5) * step(abs(p.z), 4.0);
        } else if (h.face == 0u) {
            c = concrete * 0.6;
        }
    } else if (kind == 4u) {
        // Concert rig: rows of lamps on overhead truss, a warm backlight
        // wash, cool side washes, haze.
        let h = room(d, vec2f(14.0, 14.0), 9.0);
        let p = h.p;
        c = vec3f(0.0016, 0.0016, 0.002);
        if (h.face == 1u) {
            for (var row = 0; row < 4; row++) {
                let z = -6.0 + f32(row) * 4.0;
                let bar = (1.0 - smoothstep(0.06, 0.1, abs(p.z - z))) * step(abs(p.x), 9.0);
                c += vec3f(0.05, 0.05, 0.055) * bar;
                let lamp = length(vec2f(p.x - floor(p.x / 1.2 + 0.5) * 1.2, p.z - z));
                c += vec3f(1.0, 0.88, 0.7) * 9.0 * (1.0 - smoothstep(0.1, 0.14, lamp)) * step(abs(p.x), 8.5);
                c += vec3f(1.0, 0.8, 0.6) * 0.05 * exp(-lamp * 2.5) * step(abs(p.x), 9.0);
            }
        } else if (h.face == 4u) {
            c += vec3f(1.0, 0.42, 0.12) * 0.15 * exp(-pow(length((p.xy - vec2f(0.0, 2.0)) / vec2f(9.0, 4.0)), 2.0));
        } else if (h.face == 2u || h.face == 3u) {
            c += vec3f(0.15, 0.32, 1.0) * 0.45 * exp(-pow(length((p.zy - vec2f(-2.0, 3.0)) / vec2f(6.0, 3.5)), 2.0));
        }
        // Haze: the room's light scattered toward the camera near the lamps.
        c += vec3f(0.012, 0.01, 0.009) * smoothstep(0.0, 0.8, d.y);
    } else {
        // Void: near black, a faint horizon so a mirror still has an edge.
        c = vec3f(0.0008, 0.0008, 0.001) + vec3f(0.003, 0.0034, 0.004) * exp(-abs(d.y) * 18.0);
    }
    textureStore(dst, id.xy, vec4f(c * params[0].y * params[1].rgb, 1.0));
}

// An HDRI resampled into the source: a box average of the texels each
// output texel covers. params[0].x: intensity, .y: rotation (turns).
@compute @workgroup_size(8, 8)
fn resample(@builtin(global_invocation_id) id: vec3u) {
    let size = textureDimensions(dst);
    if (any(id.xy >= size)) { return; }
    let in_size = textureDimensions(hdri);
    let ratio = max(in_size / size, vec2u(1u));
    let shift = u32(fract(params[0].y) * f32(in_size.x));
    var sum = vec3f(0.0);
    for (var y = 0u; y < ratio.y; y++) {
        for (var x = 0u; x < ratio.x; x++) {
            let p = vec2u((id.x * in_size.x / size.x + x + shift) % in_size.x, min(id.y * in_size.y / size.y + y, in_size.y - 1u));
            sum += textureLoad(hdri, p, 0).rgb;
        }
    }
    textureStore(dst, id.xy, vec4f(sum / f32(ratio.x * ratio.y) * params[0].x, 1.0));
}

// One mip from the level above (src is that level's view).
@compute @workgroup_size(8, 8)
fn downsample(@builtin(global_invocation_id) id: vec3u) {
    if (any(id.xy >= textureDimensions(dst))) { return; }
    let p = vec2i(id.xy) * 2;
    let c = textureLoad(src, p, 0) + textureLoad(src, p + vec2i(1, 0), 0)
        + textureLoad(src, p + vec2i(0, 1), 0) + textureLoad(src, p + vec2i(1, 1), 0);
    textureStore(dst, id.xy, c * 0.25);
}

// GGX prefilter. params[0].x: roughness.
@compute @workgroup_size(8, 8)
fn prefilter(@builtin(global_invocation_id) id: vec3u) {
    let size = textureDimensions(dst);
    if (any(id.xy >= size)) { return; }
    let n = dir_of(texel_uv(id.xy));
    let src_size = vec2f(textureDimensions(src));
    let rough = params[0].x;
    if (rough < 0.01) {
        let lod = log2(src_size.x / f32(size.x));
        textureStore(dst, id.xy, vec4f(textureSampleLevel(src, lin, uv_of(n), lod).rgb, 1.0));
        return;
    }
    let a = rough * rough;
    let b = basis(n);
    let texel_solid = 4.0 * PI / (src_size.x * src_size.y) * 1.5;
    let count = 96u;
    var sum = vec3f(0.0);
    var weight = 0.0;
    for (var i = 0u; i < count; i++) {
        let xi = hammersley(i, count);
        let phi = 2.0 * PI * xi.x;
        let cos_t = sqrt((1.0 - xi.y) / (1.0 + (a * a - 1.0) * xi.y));
        let sin_t = sqrt(1.0 - cos_t * cos_t);
        let h = b * vec3f(sin_t * cos(phi), sin_t * sin(phi), cos_t);
        let l = 2.0 * dot(n, h) * h - n;
        let n_l = dot(n, l);
        if (n_l <= 0.0) { continue; }
        let d = (a * a) / (PI * pow(cos_t * cos_t * (a * a - 1.0) + 1.0, 2.0));
        let pdf = d * 0.25;
        let sample_solid = 1.0 / (f32(count) * pdf + 1e-4);
        let lod = clamp(0.5 * log2(sample_solid / texel_solid) + 1.0, 0.0, f32(textureNumLevels(src) - 1u));
        sum += textureSampleLevel(src, lin, uv_of(l), lod).rgb * n_l;
        weight += n_l;
    }
    textureStore(dst, id.xy, vec4f(sum / max(weight, 1e-4), 1.0));
}

// Cosine-weighted irradiance (as radiance: E / pi).
@compute @workgroup_size(8, 8)
fn irradiance(@builtin(global_invocation_id) id: vec3u) {
    if (any(id.xy >= textureDimensions(dst))) { return; }
    let n = dir_of(texel_uv(id.xy));
    let b = basis(n);
    let count = 256u;
    var sum = vec3f(0.0);
    for (var i = 0u; i < count; i++) {
        let xi = hammersley(i, count);
        let r = sqrt(xi.y);
        let phi = 2.0 * PI * xi.x;
        let l = b * vec3f(r * cos(phi), r * sin(phi), sqrt(1.0 - xi.y));
        sum += textureSampleLevel(src, lin, uv_of(l), 5.0).rgb;
    }
    textureStore(dst, id.xy, vec4f(sum / f32(count), 1.0));
}
"#;

thread_local! {
    /// Compute pipelines the last bake on this thread made (tests).
    static PIPELINES_MADE: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// The prefiltered environment the lit passes sample.
pub(crate) struct Environment {
    pub(crate) radiance: wgpu::TextureView,
    pub(crate) irradiance: wgpu::TextureView,
    pub(crate) sampler: wgpu::Sampler,
}

/// The rooms drawn here, by name (`environment.preset`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum IblPreset {
    StudioSoftbox,
    Cathedral,
    NeonCorridor,
    Brutalist,
    StageRig,
    Void,
}

impl IblPreset {
    pub(crate) const ALL: [Self; 6] = [Self::StudioSoftbox, Self::Cathedral, Self::NeonCorridor, Self::Brutalist, Self::StageRig, Self::Void];

    pub(crate) fn parse(name: &str) -> Option<Self> {
        Some(match name.trim() {
            // Only these names: `studio` and `dusk` stay the generated skies.
            "studio-softbox" => Self::StudioSoftbox,
            "cathedral" => Self::Cathedral,
            "neon-corridor" => Self::NeonCorridor,
            "brutalist" => Self::Brutalist,
            "stage-rig" => Self::StageRig,
            "void" => Self::Void,
            _ => return None,
        })
    }

    pub(crate) fn name(self) -> &'static str {
        match self {
            Self::StudioSoftbox => "studio-softbox",
            Self::Cathedral => "cathedral",
            Self::NeonCorridor => "neon-corridor",
            Self::Brutalist => "brutalist",
            Self::StageRig => "stage-rig",
            Self::Void => "void",
        }
    }
}

/// A preset room as a scene asks for it: which, how bright, turned how far
/// (turns about +y), tinted (linear rgb).
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct PresetRoom {
    pub(crate) preset: IblPreset,
    pub(crate) intensity: f32,
    pub(crate) rotation: f32,
    pub(crate) tint: [f32; 3],
}

/// How the source is filled.
enum Source<'a> {
    Studio(&'a Ambient),
    Preset(PresetRoom),
    Hdri { texture: &'a wgpu::TextureView, intensity: f32, rotation: f32 },
}

fn texture(device: &wgpu::Device, label: &str, (width, height): (u32, u32), mips: u32) -> wgpu::Texture {
    device.create_texture(&wgpu::TextureDescriptor {
        label: Some(label),
        size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
        mip_level_count: mips,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: FORMAT,
        usage: wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::TEXTURE_BINDING,
        view_formats: &[],
    })
}

fn mip_view(texture: &wgpu::Texture, level: u32) -> wgpu::TextureView {
    texture.create_view(&wgpu::TextureViewDescriptor { base_mip_level: level, mip_level_count: Some(1), ..Default::default() })
}

impl Environment {
    /// The procedural studio, lit by `ambient` (sky, ground, softbox
    /// strength).
    pub(crate) fn studio(device: &wgpu::Device, queue: &wgpu::Queue, ambient: &Ambient) -> Self {
        Self::bake(device, queue, Source::Studio(ambient))
    }

    /// One of the preset rooms.
    pub(crate) fn preset(device: &wgpu::Device, queue: &wgpu::Queue, room: PresetRoom) -> Self {
        Self::bake(device, queue, Source::Preset(room))
    }

    /// An equirectangular HDRI: `rgba` is linear radiance, row-major from
    /// the top (+y), `width x height` texels; `rotation` in turns about +y.
    pub(crate) fn from_equirect(
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        width: u32,
        height: u32,
        rgba: &[f32],
        intensity: f32,
        rotation: f32,
    ) -> Self {
        use wgpu::util::DeviceExt;
        assert_eq!(rgba.len(), (width * height * 4) as usize, "HDRI size");
        let hdri = device
            .create_texture_with_data(
                queue,
                &wgpu::TextureDescriptor {
                    label: Some("Forge HDRI"),
                    size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format: wgpu::TextureFormat::Rgba32Float,
                    usage: wgpu::TextureUsages::TEXTURE_BINDING,
                    view_formats: &[],
                },
                wgpu::util::TextureDataOrder::LayerMajor,
                bytemuck::cast_slice(rgba),
            )
            .create_view(&Default::default());
        Self::bake(device, queue, Source::Hdri { texture: &hdri, intensity, rotation })
    }

    /// Prefilter an existing GPU equirectangular texture view (e.g. from `sky::PhysicalSky`).
    pub(crate) fn from_equirect_view(
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        texture: &wgpu::TextureView,
        intensity: f32,
        rotation: f32,
    ) -> Self {
        Self::bake(device, queue, Source::Hdri { texture, intensity, rotation })
    }

    fn bake(device: &wgpu::Device, queue: &wgpu::Queue, source: Source) -> Self {
        PIPELINES_MADE.with(|n| n.set(0));
        use wgpu::util::DeviceExt;
        let compute = wgpu::ShaderStages::COMPUTE;
        let float = |filterable| wgpu::BindingType::Texture {
            sample_type: wgpu::TextureSampleType::Float { filterable },
            view_dimension: wgpu::TextureViewDimension::D2,
            multisampled: false,
        };
        let entry = |binding, ty| wgpu::BindGroupLayoutEntry { binding, visibility: compute, ty, count: None };
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge IBL Layout"),
            entries: &[
                super::uniform_layout_entry(0, compute),
                entry(1, float(true)),
                entry(2, wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering)),
                entry(
                    3,
                    wgpu::BindingType::StorageTexture {
                        access: wgpu::StorageTextureAccess::WriteOnly,
                        format: FORMAT,
                        view_dimension: wgpu::TextureViewDimension::D2,
                    },
                ),
                entry(4, float(false)),
            ],
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: None,
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Forge IBL"),
            source: wgpu::ShaderSource::Wgsl(SHADER.into()),
        });
        // Called once per entry point below (not once per mip it runs).
        let pipeline = |entry: &str| {
            PIPELINES_MADE.with(|n| n.set(n.get() + 1));
            device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: Some(entry),
                layout: Some(&pipeline_layout),
                module: &module,
                entry_point: Some(entry),
                compilation_options: Default::default(),
                cache: None,
            })
        };
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("Forge Environment"),
            address_mode_u: wgpu::AddressMode::Repeat,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            mipmap_filter: wgpu::MipmapFilterMode::Linear,
            ..Default::default()
        });
        let source_texture = texture(device, "Forge Environment Source", SOURCE, SOURCE_MIPS);
        let radiance = texture(device, "Forge Environment Radiance", RADIANCE, RADIANCE_MIPS);
        let irradiance = texture(device, "Forge Environment Irradiance", IRRADIANCE, 1);
        // Placeholders for slots a pass does not read.
        let dummy = |format| {
            device
                .create_texture(&wgpu::TextureDescriptor {
                    label: Some("Forge IBL Dummy"),
                    size: wgpu::Extent3d { width: 1, height: 1, depth_or_array_layers: 1 },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format,
                    usage: wgpu::TextureUsages::TEXTURE_BINDING,
                    view_formats: &[],
                })
                .create_view(&Default::default())
        };
        let dummy_src = dummy(FORMAT);
        let dummy_hdri = dummy(wgpu::TextureFormat::Rgba32Float);
        // Each entry point compiled once per bake (not once per mip it runs).
        let source_entry = match source {
            Source::Studio(_) => "studio",
            Source::Preset(_) => "preset",
            Source::Hdri { .. } => "resample",
        };
        let pipelines: std::collections::HashMap<&str, wgpu::ComputePipeline> =
            [source_entry, "downsample", "prefilter", "irradiance"].into_iter().map(|entry| (entry, pipeline(entry))).collect();
        let mut encoder = device.create_command_encoder(&Default::default());
        let mut run = |entry: &str, params: [f32; 16], src: &wgpu::TextureView, hdri: &wgpu::TextureView, dst: &wgpu::TextureView, size: (u32, u32)| {
            let buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: None,
                contents: bytemuck::cast_slice(&params),
                usage: wgpu::BufferUsages::UNIFORM,
            });
            let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: None,
                layout: &layout,
                entries: &[
                    wgpu::BindGroupEntry { binding: 0, resource: buffer.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(src) },
                    wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::Sampler(&sampler) },
                    wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::TextureView(dst) },
                    wgpu::BindGroupEntry { binding: 4, resource: wgpu::BindingResource::TextureView(hdri) },
                ],
            });
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some(entry), timestamp_writes: None });
            pass.set_pipeline(&pipelines[entry]);
            pass.set_bind_group(0, &group, &[]);
            pass.dispatch_workgroups(size.0.div_ceil(8), size.1.div_ceil(8), 1);
        };
        let top = mip_view(&source_texture, 0);
        match source {
            Source::Studio(ambient) => {
                let mut p = [0.0f32; 16];
                p[..4].copy_from_slice(&[ambient.sky[0], ambient.sky[1], ambient.sky[2], ambient.strips]);
                p[4..7].copy_from_slice(&ambient.ground);
                run("studio", p, &dummy_src, &dummy_hdri, &top, SOURCE);
            }
            Source::Preset(room) => {
                let mut p = [0.0f32; 16];
                let index = IblPreset::ALL.iter().position(|x| *x == room.preset).unwrap_or(0);
                p[..3].copy_from_slice(&[index as f32, room.intensity, room.rotation]);
                p[4..7].copy_from_slice(&room.tint);
                run("preset", p, &dummy_src, &dummy_hdri, &top, SOURCE);
            }
            Source::Hdri { texture, intensity, rotation } => {
                let mut p = [0.0f32; 16];
                p[0] = intensity;
                p[1] = rotation;
                run("resample", p, &dummy_src, texture, &top, SOURCE);
            }
        }
        for level in 1..SOURCE_MIPS {
            let size = ((SOURCE.0 >> level).max(1), (SOURCE.1 >> level).max(1));
            run("downsample", [0.0; 16], &mip_view(&source_texture, level - 1), &dummy_hdri, &mip_view(&source_texture, level), size);
        }
        let full = source_texture.create_view(&Default::default());
        for level in 0..RADIANCE_MIPS {
            let mut p = [0.0f32; 16];
            p[0] = level as f32 / (RADIANCE_MIPS - 1) as f32;
            let size = ((RADIANCE.0 >> level).max(1), (RADIANCE.1 >> level).max(1));
            run("prefilter", p, &full, &dummy_hdri, &mip_view(&radiance, level), size);
        }
        run("irradiance", [0.0; 16], &full, &dummy_hdri, &irradiance.create_view(&Default::default()), IRRADIANCE);
        queue.submit([encoder.finish()]);
        Self {
            radiance: radiance.create_view(&Default::default()),
            irradiance: irradiance.create_view(&Default::default()),
            sampler,
        }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_bake_compiles_each_pass_once() {
        let Some(gpu) = super::super::test_gpu() else { return };
        let ambient = super::super::Ambient { sky: [0.2; 3], ground: [0.05; 3], strips: 0.3 };
        let _env = super::Environment::studio(&gpu.device, &gpu.queue, &ambient);
        // studio, downsample, prefilter, irradiance: four, not one a mip level.
        assert_eq!(super::PIPELINES_MADE.with(|n| n.get()), 4);
        assert!(gpu.errors.lock().unwrap().is_empty());
    }
}
