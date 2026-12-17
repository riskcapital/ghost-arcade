//! Map Sim and Stage Sim drawn by the forge: the same G-buffer, shadow
//! maps, froxel haze, screen-space reflections, temporal AA and lens as
//! every other Apparition scene.
//!
//! Map Sim: the editor's Map Sim meshes and projector lenses (the payloads
//! `set_projection_sim_meshes` / `set_projection_sim_view` already carry,
//! `projector_view.rs`) become a scene. Each projector is a shadow-mapped
//! light whose cone is its lens frustum (the view-projection the editor
//! built from throw ratio and lens shift, `projector_frusta` in the forge)
//! and whose gobo is the live master in its crop, so a surface the lens
//! cannot see falls into the projector's shadow and its light falls off
//! with the square of the throw. Surfaces take a physical finish (plaster,
//! limestone, brick, concrete, brushed steel, glass). Beams show in haze
//! when asked.
//!
//! Stage Sim: the venue (deck, risers, DJ riser, walls, truss, audience)
//! is real geometry in the G-buffer. Each LED wall or screen samples its
//! live frame slot as emitted light (mesh mode 60) and throws that picture
//! forward as a soft wide light, so the floor and venue take the screens'
//! colours. The floor and truss are glossy enough for the forge's
//! screen-space reflections; the rig's beams cut the haze. Four lenses:
//! FOH wide 24 mm, crowd 50 mm, artist 85 mm f/1.8 and a drone orbit, all
//! through temporal AA and the thin-lens depth of field.

use std::collections::HashMap;
use std::sync::Arc;

use serde_json::Value;

use super::camera::{self, Camera, Mat4, Vec3, mul, rotation_x, rotation_y, rotation_z, scale, translation};
use super::finish::{Finish, MicroPattern};
use super::gbuffer::{GpuMesh, Material, MeshDraw, ModelLook, Vertex};
use super::beams::Beam;
use super::{Ambient, FogSettings, ForgeScene, GhostForge, MAX_LIGHTS, OpticsSettings, SpotLight, gobo};
use crate::projector_view::{ProjectorViewMeshData, ProjectorViewScene};

/// Gobo slots for the sims: a projector throws a whole picture.
const SIM_GOBO_SIZE: u32 = 1024;
/// Scene radiance per lumen per steradian (one exposure for both sims):
/// a 20,000 lm projector at a 1.5 throw lights a facade 15 m away to a
/// brightness the lens's exposure 1 shows as a bright, unclipped wall.
const LUMEN_SCALE: f32 = 0.02;
/// Default projector output when the scene does not say (ANSI lumens).
pub(crate) const DEFAULT_LUMENS: f32 = 12_000.0;
/// Stage Sim's internal render scale (temporal upscaling to the output).
const STAGE_RENDER_SCALE: f32 = 0.75;
/// Mesh mode of the moving crowd (gbuffer.rs `crowd_move`).
const CROWD_MODE: u32 = 61;
/// Mesh mode of a live screen surface (gbuffer.rs).
const SCREEN_MODE: u32 = 60;

// ---------------------------------------------------------------- surfaces

/// A physical finish for a Map Sim surface.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub(crate) enum Surface {
    /// The object's own colour and roughness.
    Original,
    #[default]
    Plaster,
    Limestone,
    Brick,
    Concrete,
    Steel,
    Glass,
}

impl Surface {
    pub(crate) fn parse(name: &str) -> Self {
        match name.trim().to_ascii_lowercase().as_str() {
            "plaster" | "white" | "white-plaster" => Self::Plaster,
            "limestone" => Self::Limestone,
            "brick" | "red-brick" | "dark-red-brick" => Self::Brick,
            "concrete" | "raw-concrete" => Self::Concrete,
            "steel" | "brushed-steel" => Self::Steel,
            "glass" | "glass-windows" => Self::Glass,
            _ => Self::Original,
        }
    }

    /// The finish over an object's own colour (linear) and roughness.
    pub(crate) fn material(self, color: Vec3, roughness: f32) -> Material {
        let micro = |pattern: MicroPattern, cells: f32, strength: f32| Finish { micro: pattern, micro_scale: cells, micro_strength: strength, ..Finish::NONE };
        let m = |albedo: Vec3, roughness: f32, metallic: f32, clearcoat: f32, finish: Finish| Material { albedo, roughness, metallic, emissive: [0.0; 3], clearcoat, fade: 0.0, finish };
        match self {
            Self::Original => m(color, roughness.clamp(0.05, 1.0), 0.0, 0.0, Finish::NONE),
            // Measured diffuse reflectances: fresh white plaster ~0.8,
            // Portland limestone ~0.55, red brick ~0.2, concrete ~0.35.
            Self::Plaster => m([0.80, 0.78, 0.74], 0.92, 0.0, 0.0, micro(MicroPattern::Stone, 22.0, 0.08)),
            Self::Limestone => m([0.60, 0.55, 0.45], 0.86, 0.0, 0.0, micro(MicroPattern::Stone, 7.0, 0.3)),
            Self::Brick => m([0.26, 0.075, 0.05], 0.9, 0.0, 0.0, micro(MicroPattern::Concrete, 9.0, 0.4)),
            Self::Concrete => m([0.36, 0.35, 0.33], 0.95, 0.0, 0.0, micro(MicroPattern::Concrete, 14.0, 0.35)),
            Self::Steel => m([0.62, 0.63, 0.65], 0.3, 1.0, 0.0, Finish { anisotropy: 0.6, ..micro(MicroPattern::Brushed, 60.0, 0.3) }),
            // Glass passes most light: a dark body under a sharp lacquer
            // that mirrors the room (ior 1.5: 4% at normal incidence).
            Self::Glass => m([0.015, 0.018, 0.02], 0.04, 0.0, 1.0, Finish::NONE),
        }
    }
}

// ---------------------------------------------------------------- geometry

fn pack_half2(u: f32, v: f32) -> u32 {
    fn half(x: f32) -> u32 {
        let bits = x.to_bits();
        let sign = (bits >> 16) & 0x8000;
        let exp = ((bits >> 23) & 0xff) as i32 - 127 + 15;
        if x == 0.0 || exp <= 0 {
            return sign;
        }
        if exp >= 31 {
            return sign | 0x7c00;
        }
        sign | ((exp as u32) << 10) | ((bits >> 13) & 0x3ff)
    }
    half(u) | (half(v) << 16)
}

/// Triangles being gathered into one mesh, each part under its own matrix.
#[derive(Default)]
struct Builder {
    v: Vec<Vertex>,
    i: Vec<u32>,
    /// Vertex colour bytes for the facets that follow (the crowd's motion
    /// tags: seed in r, raised arm in b; see `crowd_move` in gbuffer.rs).
    tag: u32,
    /// A pivot (world) the facets that follow swing about: their offset
    /// from it goes in the uv (a phone arm, `crowd_move`).
    pivot: Option<Vec3>,
}

impl Builder {
    fn vertex(&mut self, m: &Mat4, p: Vec3, n: Vec3, uv: [f32; 2]) -> u32 {
        let w = camera::transform_point(m, p);
        let wn = [
            m[0][0] * n[0] + m[1][0] * n[1] + m[2][0] * n[2],
            m[0][1] * n[0] + m[1][1] * n[1] + m[2][1] * n[2],
            m[0][2] * n[0] + m[1][2] * n[1] + m[2][2] * n[2],
        ];
        self.v.push(Vertex { position: [w[0], w[1], w[2]], uv: pack_half2(uv[0], uv[1]), normal: camera::normalize(wn), color: self.tag });
        (self.v.len() - 1) as u32
    }

    /// One flat-shaded triangle under `m` (its normal from the winding,
    /// counter-clockwise seen from outside).
    fn facet(&mut self, m: &Mat4, a: Vec3, b: Vec3, c: Vec3) {
        let w = |p: Vec3| {
            let q = camera::transform_point(m, p);
            [q[0], q[1], q[2]]
        };
        let (a, b, c) = (w(a), w(b), w(c));
        let n = camera::normalize(camera::cross(camera::sub(b, a), camera::sub(c, a)));
        let base = self.v.len() as u32;
        for p in [a, b, c] {
            let uv = self.pivot.map_or(0, |o| pack_half2(p[0] - o[0], p[1] - o[1]));
            self.v.push(Vertex { position: p, uv, normal: n, color: self.tag });
        }
        self.i.extend([base, base + 1, base + 2]);
    }

    /// The unit box (-0.5..0.5) under `m`; each face's uv spans 0..1.
    fn cube(&mut self, m: &Mat4) {
        const FACES: [(Vec3, Vec3, Vec3); 6] = [
            ([0.0, 0.0, 1.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]),
            ([0.0, 0.0, -1.0], [-1.0, 0.0, 0.0], [0.0, 1.0, 0.0]),
            ([1.0, 0.0, 0.0], [0.0, 0.0, -1.0], [0.0, 1.0, 0.0]),
            ([-1.0, 0.0, 0.0], [0.0, 0.0, 1.0], [0.0, 1.0, 0.0]),
            ([0.0, 1.0, 0.0], [1.0, 0.0, 0.0], [0.0, 0.0, -1.0]),
            ([0.0, -1.0, 0.0], [1.0, 0.0, 0.0], [0.0, 0.0, 1.0]),
        ];
        for (n, u, v) in FACES {
            let base = self.v.len() as u32;
            for (a, b) in [(-0.5f32, -0.5f32), (0.5, -0.5), (0.5, 0.5), (-0.5, 0.5)] {
                let p = [n[0] * 0.5 + u[0] * a + v[0] * b, n[1] * 0.5 + u[1] * a + v[1] * b, n[2] * 0.5 + u[2] * a + v[2] * b];
                self.vertex(m, p, n, [a + 0.5, b + 0.5]);
            }
            self.i.extend([base, base + 1, base + 2, base, base + 2, base + 3]);
        }
    }

    /// A capped cylinder along y, radius 0.5 and height 1, under `m`.
    fn cylinder(&mut self, m: &Mat4, segments: u32) {
        let base = self.v.len() as u32;
        for k in 0..=segments {
            let a = k as f32 / segments as f32 * std::f32::consts::TAU;
            let (s, c) = a.sin_cos();
            for y in [-0.5f32, 0.5] {
                self.vertex(m, [c * 0.5, y, s * 0.5], [c, 0.0, s], [k as f32 / segments as f32, y + 0.5]);
            }
        }
        for k in 0..segments {
            let a = base + k * 2;
            self.i.extend([a, a + 1, a + 3, a, a + 3, a + 2]);
        }
        for (y, ny) in [(0.5f32, 1.0f32), (-0.5, -1.0)] {
            let centre = self.vertex(m, [0.0, y, 0.0], [0.0, ny, 0.0], [0.5, 0.5]);
            let ring = self.v.len() as u32;
            for k in 0..segments {
                let a = k as f32 / segments as f32 * std::f32::consts::TAU;
                self.vertex(m, [a.cos() * 0.5, y, a.sin() * 0.5], [0.0, ny, 0.0], [0.5, 0.5]);
            }
            for k in 0..segments {
                let (a, b) = (ring + k, ring + (k + 1) % segments);
                if ny > 0.0 { self.i.extend([centre, b, a]) } else { self.i.extend([centre, a, b]) }
            }
        }
    }

    /// A unit sphere (radius 0.5) under `m`.
    fn sphere(&mut self, m: &Mat4, rings: u32, segments: u32) {
        let base = self.v.len() as u32;
        for r in 0..=rings {
            let phi = r as f32 / rings as f32 * std::f32::consts::PI;
            for k in 0..=segments {
                let theta = k as f32 / segments as f32 * std::f32::consts::TAU;
                let n = [phi.sin() * theta.cos(), phi.cos(), phi.sin() * theta.sin()];
                self.vertex(m, [n[0] * 0.5, n[1] * 0.5, n[2] * 0.5], n, [k as f32 / segments as f32, r as f32 / rings as f32]);
            }
        }
        let row = segments + 1;
        for r in 0..rings {
            for k in 0..segments {
                let a = base + r * row + k;
                self.i.extend([a, a + 1, a + row + 1, a, a + row + 1, a + row]);
            }
        }
    }

    fn build(&self, device: &wgpu::Device) -> GpuMesh {
        GpuMesh::new(device, &self.v, &self.i)
    }
}

fn place(position: Vec3, rotation: Mat4, size: Vec3) -> Mat4 {
    mul(&translation(position), &mul(&rotation, &scale(size)))
}

/// Euler angles (radians) in three.js's default XYZ order.
fn euler(r: Vec3) -> Mat4 {
    mul(&rotation_x(r[0]), &mul(&rotation_y(r[1]), &rotation_z(r[2])))
}

const IDENTITY: Mat4 = [[1.0, 0.0, 0.0, 0.0], [0.0, 1.0, 0.0, 0.0], [0.0, 0.0, 1.0, 0.0], [0.0, 0.0, 0.0, 1.0]];

fn length(a: Vec3) -> f32 {
    camera::dot(a, a).sqrt()
}

fn add(a: Vec3, b: Vec3) -> Vec3 {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

fn scaled(a: Vec3, s: f32) -> Vec3 {
    [a[0] * s, a[1] * s, a[2] * s]
}

/// The point a clip-space position comes from (`m` a view-projection).
fn unproject(inverse: &Mat4, ndc: [f32; 3]) -> Vec3 {
    let p = camera::transform_point(inverse, ndc);
    [p[0] / p[3], p[1] / p[3], p[2] / p[3]]
}

/// Solid angle of the triangle of unit directions a, b, c (Van Oosterom
/// and Strackee).
fn solid_angle(a: Vec3, b: Vec3, c: Vec3) -> f32 {
    let numerator = camera::dot(a, camera::cross(b, c)).abs();
    let denominator = 1.0 + camera::dot(a, b) + camera::dot(b, c) + camera::dot(c, a);
    2.0 * numerator.atan2(denominator)
}

// ---------------------------------------------------------------- map sim

/// One Map Sim projector as the sim lights it.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Projector {
    pub(crate) position: Vec3,
    /// wgpu-depth view-projection of its lens.
    pub(crate) view_proj: Mat4,
    /// Its picture on the master: x, y, w, h in uv, y down.
    pub(crate) crop: [f32; 4],
    pub(crate) lumens: f32,
}

impl Projector {
    /// The light: aimed down the frustum's centre, its round cone wide
    /// enough to hold the rectangle (so the light clusters keep it), its
    /// radiant intensity the lumens spread over the frustum's solid angle.
    pub(crate) fn light(&self) -> SpotLight {
        let inverse = camera::inverse(&self.view_proj);
        let centre = unproject(&inverse, [0.0, 0.0, 0.5]);
        let axis = camera::normalize(camera::sub(centre, self.position));
        let corners: Vec<Vec3> = [[-1.0f32, -1.0], [1.0, -1.0], [1.0, 1.0], [-1.0, 1.0]]
            .iter()
            .map(|c| camera::normalize(camera::sub(unproject(&inverse, [c[0], c[1], 0.5]), self.position)))
            .collect();
        let half = corners.iter().map(|d| camera::dot(*d, axis).clamp(-1.0, 1.0).acos()).fold(0.0f32, f32::max);
        let omega = (solid_angle(corners[0], corners[1], corners[2]) + solid_angle(corners[0], corners[2], corners[3])).max(1e-4);
        SpotLight {
            position: self.position,
            target: add(self.position, axis),
            // A projector lamp is close to D65.
            color: [1.0, 0.98, 0.96],
            intensity: self.lumens * LUMEN_SCALE / omega,
            outer_angle: (half + 0.02).min(1.5),
            inner_angle: half * 0.5,
            gobo: 0.0,
            gobo_scale: 1.0,
            // A lens's shadows: sharp, a texel or so of filter.
            softness: 0.8,
            casts_shadow: true,
        }
    }
}

/// What the Map Sim view asks for besides the core's stored view: the
/// viewer's lens and the look of each object and projector.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct MapLook {
    pub(crate) camera: Camera,
    pub(crate) beams: bool,
    pub(crate) haze: f32,
    /// Default finish for every object without its own.
    pub(crate) surface: Surface,
    /// Per object id (the view's `id`; the floor's is `floor`): finish,
    /// linear colour, roughness.
    pub(crate) objects: HashMap<String, (Surface, Vec3, f32)>,
    /// Per projector of the view: lumens and whether it is on.
    pub(crate) projectors: Vec<(f32, bool)>,
    pub(crate) ambient: f32,
    pub(crate) exposure: f32,
}

impl Default for MapLook {
    fn default() -> Self {
        Self { camera: Camera::default(), beams: false, haze: 0.5, surface: Surface::Plaster, objects: HashMap::new(), projectors: Vec::new(), ambient: 0.25, exposure: 1.0 }
    }
}

fn v3(v: Option<&Value>) -> Option<Vec3> {
    let a = v?.as_array()?;
    let f = |i: usize| a.get(i).and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite());
    Some([f(0)?, f(1)?, f(2)?])
}

fn num(v: &Value, key: &str, lo: f32, hi: f32, default: f32) -> f32 {
    v.get(key).and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite()).map_or(default, |x| x.clamp(lo, hi))
}

/// `#rrggbb` (sRGB) to linear.
pub(crate) fn hex_linear(text: &str) -> Option<Vec3> {
    let hex = text.trim().strip_prefix('#')?;
    if hex.len() != 6 {
        return None;
    }
    let c = |i: usize| u8::from_str_radix(&hex[i..i + 2], 16).ok().map(|b| (b as f32 / 255.0).powf(2.2));
    Some([c(0)?, c(2)?, c(4)?])
}

/// A viewer lens from `{position, target, fov}` (vertical degrees, as
/// three.js), for an image `aspect` wide.
pub(crate) fn viewer_camera(v: Option<&Value>, aspect: f32, fallback: Camera) -> Camera {
    let Some(v) = v else { return fallback };
    let mut cam = fallback;
    if let Some(p) = v3(v.get("position")) {
        cam.position = p;
    }
    if let Some(t) = v3(v.get("target")) {
        cam.target = t;
    }
    if let Some(fov) = v.get("fov").and_then(Value::as_f64).filter(|f| f.is_finite()) {
        let half = (fov as f32).clamp(5.0, 150.0).to_radians() * 0.5;
        cam.focal_length_mm = cam.sensor_width_mm / aspect.max(1e-3) * 0.5 / half.tan();
    }
    cam.focus_distance = length(camera::sub(cam.target, cam.position)).max(0.5);
    cam
}

impl MapLook {
    /// `{camera, beams, haze, surface, ambient, exposure, objects:[{id,
    /// surface, color, roughness}], projectors:[{lumens, enabled}]}`
    /// (projectors in the view's order).
    pub(crate) fn parse(v: &Value, aspect: f32) -> Self {
        let mut look = Self::default();
        look.camera = viewer_camera(v.get("camera"), aspect, Camera { position: [0.0, 3.0, 14.0], target: [0.0, 3.0, 0.0], f_stop: 8.0, ..Camera::default() });
        look.camera.f_stop = num(v, "fStop", 1.0, 22.0, 8.0);
        look.beams = v.get("beams").and_then(Value::as_bool).unwrap_or(false);
        look.haze = num(v, "haze", 0.0, 1.0, 0.5);
        look.surface = v.get("surface").and_then(Value::as_str).map_or(Surface::Plaster, Surface::parse);
        look.ambient = num(v, "ambient", 0.0, 2.0, 0.25);
        look.exposure = num(v, "exposure", 0.1, 8.0, 1.0);
        look.objects = v.get("objects").and_then(Value::as_array).map_or_else(HashMap::new, |list| {
            list.iter()
                .filter_map(|o| {
                    let id = o.get("id")?.as_str()?.to_string();
                    let surface = o.get("surface").and_then(Value::as_str).map_or(look.surface, Surface::parse);
                    let color = o.get("color").and_then(Value::as_str).and_then(hex_linear).unwrap_or([0.7, 0.7, 0.7]);
                    Some((id, (surface, color, num(o, "roughness", 0.0, 1.0, 0.8))))
                })
                .collect()
        });
        look.projectors = v.get("projectors").and_then(Value::as_array).map_or_else(Vec::new, |list| {
            list.iter()
                .map(|p| (num(p, "lumens", 100.0, 100_000.0, DEFAULT_LUMENS), p.get("enabled").and_then(Value::as_bool).unwrap_or(true)))
                .collect()
        });
        look
    }
}

// ---------------------------------------------------------------- stage sim

/// A Stage Sim screen (LED wall or projection screen).
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Screen {
    pub(crate) position: Vec3,
    pub(crate) rotation: Vec3,
    pub(crate) width: f32,
    pub(crate) height: f32,
    pub(crate) brightness: f32,
    /// The scene's `source` (the core resolves it to a frame slot).
    pub(crate) source: Option<Value>,
    /// The part of the picture it shows (x, y, w, h in uv): a Screen
    /// (output slice) of the master, after "Sync screens".
    pub(crate) crop: [f32; 4],
}

/// The cinema lenses Stage Sim offers.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub(crate) enum StageLens {
    #[default]
    FohWide,
    Crowd,
    Artist,
    Drone,
}

impl StageLens {
    pub(crate) fn parse(name: &str) -> Self {
        match name {
            "crowd" | "crowd-50" => Self::Crowd,
            "artist" | "artist-85" => Self::Artist,
            "drone" | "drone-orbit" => Self::Drone,
            _ => Self::FohWide,
        }
    }
}

/// A venue as the sim builds it.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct StageDesc {
    pub(crate) venue: String,
    pub(crate) screens: Vec<Screen>,
    /// The scene's own lamps (spot/point lights).
    pub(crate) lamps: Vec<SpotLight>,
    pub(crate) lens: StageLens,
    /// 0..1: rig beams and haze.
    pub(crate) haze: f32,
    pub(crate) exposure: f32,
    /// An explicit viewer camera instead of a preset lens.
    pub(crate) camera: Option<Value>,
    /// The show's beat (continuous) the crowd moves to; none: 124 BPM from
    /// the render time.
    pub(crate) beat: Option<f32>,
    /// How much the crowd moves, 0 (still) .. 2.
    pub(crate) crowd_motion: f32,
    /// The Stage Sim's FX panel (beams, haze, lasers, LED strips); none:
    /// the sim's own haze and beams.
    pub(crate) atmosphere: Option<Atmosphere>,
    pub(crate) crowd: CrowdParams,
    /// Who is on stage: `dj`, `band` or `none` (stage3d `performers`).
    pub(crate) performers: String,
    /// Library gear placed in the scene (truss, decks, barriers, strips).
    pub(crate) elements: Vec<Placed>,
    /// Live audio: level and kick, 0..1 (the core's audio state).
    pub(crate) audio: [f32; 2],
    /// Changes when anything the venue geometry is built from changes.
    pub(crate) layout_key: u64,
}

/// A colour of a palette by index (the FX panel's palettes). `screen`
/// follows the show's usual LED colours (the sim cannot see the picture
/// on the CPU).
fn palette(name: &str, custom: Vec3, i: usize) -> Vec3 {
    const SHOW: [Vec3; 4] = [[0.25, 0.45, 1.0], [1.0, 0.25, 0.55], [0.3, 1.0, 0.85], [1.0, 0.7, 0.3]];
    match name {
        "custom" => custom,
        "white" => [1.0, 0.95, 0.88],
        "cyan-magenta" => [[0.1, 0.9, 1.0], [1.0, 0.15, 0.8]][i % 2],
        "amber-blue" => [[1.0, 0.55, 0.12], [0.15, 0.35, 1.0]][i % 2],
        "rainbow" => hue((i as f32 * 0.137).fract()),
        _ => SHOW[i % SHOW.len()],
    }
}

/// A fully saturated colour at hue `h` (0..1).
fn hue(h: f32) -> Vec3 {
    let f = |n: f32| {
        let k = (n + h * 6.0) % 6.0;
        1.0 - k.min(4.0 - k).clamp(0.0, 1.0)
    };
    [f(5.0), f(3.0), f(1.0)]
}

/// The FX panel (stage3d `atmosphere`): what the Apparition stage draws.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Atmosphere {
    pub(crate) beams: bool,
    pub(crate) beam_brightness: f32,
    pub(crate) beam_color: Vec3,
    pub(crate) beam_palette: String,
    pub(crate) beam_pattern: String,
    pub(crate) haze: bool,
    pub(crate) haze_density: f32,
    pub(crate) lasers: bool,
    pub(crate) laser_brightness: f32,
    pub(crate) laser_heads: u32,
    pub(crate) laser_floor: bool,
    pub(crate) laser_color: Vec3,
    pub(crate) laser_palette: String,
    pub(crate) laser_pattern: String,
    pub(crate) strips: bool,
    pub(crate) strip_brightness: f32,
    pub(crate) strip_pattern: String,
    /// The rig's style: `arena`, `pyramid`, `sky`, `cross`.
    pub(crate) rig: String,
    /// Where the LED strips run: `edge`, `pillars`, `outline`, `all`.
    pub(crate) strip_layout: String,
}

impl Atmosphere {
    pub(crate) fn parse(v: &Value) -> Self {
        let on = |k: &str| v.get(k).and_then(Value::as_bool).unwrap_or(false);
        let text = |k: &str, d: &str| v.get(k).and_then(Value::as_str).unwrap_or(d).to_string();
        let color = |k: &str, d: Vec3| v.get(k).and_then(Value::as_str).and_then(hex_linear).unwrap_or(d);
        Self {
            beams: on("beams"),
            beam_brightness: num(v, "beamBrightness", 0.0, 3.0, 1.0),
            beam_color: color("beamColor", [0.06, 0.9, 1.0]),
            beam_palette: text("beamPalette", "screen"),
            beam_pattern: text("beamPattern", "auto"),
            haze: on("haze"),
            haze_density: num(v, "hazeDensity", 0.0, 3.0, 1.0),
            lasers: on("lasers"),
            laser_brightness: num(v, "laserBrightness", 0.0, 3.0, 1.0),
            laser_heads: num(v, "laserHeads", 1.0, 16.0, 6.0) as u32,
            laser_floor: v.get("laserFloor").and_then(Value::as_bool).unwrap_or(true),
            laser_color: color("laserColor", [1.0, 0.05, 0.87]),
            laser_palette: text("laserPalette", "screen"),
            laser_pattern: text("laserPattern", "auto"),
            strips: on("strips"),
            strip_brightness: num(v, "stripBrightness", 0.0, 3.0, 1.0),
            strip_pattern: text("stripPattern", "auto"),
            rig: text("rig", "arena"),
            strip_layout: text("stripLayout", "edge"),
        }
    }
}

/// The audience (stage3d `crowd`, new with the Apparition stage).
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct CrowdParams {
    pub(crate) enabled: bool,
    /// 0..1: how full the floor is.
    pub(crate) density: f32,
    /// A barricaded lane down the centre (else the crowd fills it).
    pub(crate) barricade: bool,
    /// Move harder with the music's level and kick.
    pub(crate) audio: bool,
    pub(crate) phones: bool,
    /// 0..1: the share of people with a phone, raised now and then.
    pub(crate) phone_amount: f32,
}

impl CrowdParams {
    pub(crate) fn parse(v: Option<&Value>) -> Self {
        let v = v.unwrap_or(&Value::Null);
        let on = |k: &str, d: bool| v.get(k).and_then(Value::as_bool).unwrap_or(d);
        Self {
            enabled: on("enabled", true),
            density: num(v, "density", 0.0, 1.0, 0.85),
            barricade: on("barricade", true),
            audio: on("audio", true),
            phones: on("phones", true),
            phone_amount: num(v, "phoneAmount", 0.0, 1.0, 0.2),
        }
    }
}

/// A piece of library gear (stage3d `userElements`), as the sim draws it.
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Gear {
    /// Box truss along local x, centred on the position.
    Truss(f32),
    /// A truss tower standing on the position.
    Tower(f32),
    /// A solid block standing on the position: deck, riser, booth, stairs.
    Block(Vec3),
    /// A crowd barrier along local x.
    Barrier(f32),
    /// A pixel LED strip along local x: length, colour, pixels.
    Strip(f32, Vec3, u32),
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Placed {
    pub(crate) gear: Gear,
    pub(crate) position: Vec3,
    pub(crate) yaw: f32,
    pub(crate) scale: f32,
}

impl Placed {
    fn matrix(&self) -> Mat4 {
        mul(&translation(self.position), &mul(&rotation_y(self.yaw), &scale([self.scale; 3])))
    }
}

/// `crop: [x, y, w, h]` on a screen node (uv, y down), else the whole picture.
fn crop_of(node: &Value) -> [f32; 4] {
    node.get("crop")
        .and_then(Value::as_array)
        .and_then(|a| {
            let f = |i: usize| a.get(i).and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite());
            Some([f(0)?.clamp(0.0, 1.0), f(1)?.clamp(0.0, 1.0), f(2)?.clamp(0.001, 1.0), f(3)?.clamp(0.001, 1.0)])
        })
        .unwrap_or([0.0, 0.0, 1.0, 1.0])
}

/// The scene's library elements: gear for the venue, and its visual
/// panels and boxes as screens.
fn collect_elements(list: Option<&Value>, gear: &mut Vec<Placed>, screens: &mut Vec<Screen>) {
    let Some(list) = list.and_then(Value::as_array) else { return };
    for e in list {
        let p = e.get("params").unwrap_or(&Value::Null);
        let position = v3(e.get("position")).unwrap_or([0.0; 3]);
        let yaw = num(e, "rotationY", -100.0, 100.0, 0.0);
        let s = num(e, "scale", 0.05, 20.0, 1.0);
        let at = |g: Gear| Placed { gear: g, position, yaw, scale: s };
        match e.get("type").and_then(Value::as_str).unwrap_or_default() {
            "truss" => gear.push(at(Gear::Truss(num(p, "len", 1.0, 80.0, 16.0)))),
            "tower" => gear.push(at(Gear::Tower(num(p, "h", 1.0, 40.0, 14.0)))),
            "deck" => gear.push(at(Gear::Block([num(p, "w", 1.0, 80.0, 24.0), num(p, "h", 0.1, 6.0, 1.4), num(p, "d", 1.0, 60.0, 14.0)]))),
            "riser" => gear.push(at(Gear::Block([num(p, "w", 1.0, 40.0, 8.0), num(p, "h", 0.1, 4.0, 1.0), num(p, "d", 1.0, 40.0, 6.0)]))),
            "djbooth" => gear.push(at(Gear::Block([num(p, "w", 1.0, 20.0, 5.0), 1.1, num(p, "d", 0.5, 10.0, 2.4)]))),
            "stairs" => gear.push(at(Gear::Block([num(p, "w", 1.0, 20.0, 4.0), num(p, "h", 0.2, 4.0, 1.4) * 0.5, 2.0]))),
            "barrier" => gear.push(at(Gear::Barrier(num(p, "len", 1.0, 80.0, 14.0)))),
            "ledstrip" => gear.push(at(Gear::Strip(
                num(p, "len", 0.5, 80.0, 12.0),
                p.get("color").and_then(Value::as_str).and_then(hex_linear).unwrap_or([0.06, 0.9, 1.0]),
                num(p, "pixels", 2.0, 64.0, 24.0) as u32,
            ))),
            kind @ ("visualpanel" | "visualbox" | "visualmonolith") => {
                let (w, h) = match kind {
                    "visualmonolith" => (num(p, "w", 0.2, 40.0, 2.4), num(p, "h", 0.2, 60.0, 12.0)),
                    "visualbox" => (num(p, "w", 0.2, 80.0, 8.0), num(p, "h", 0.2, 60.0, 4.0)),
                    _ => (num(p, "w", 0.2, 80.0, 10.0), num(p, "h", 0.2, 60.0, 5.0)),
                };
                let source = p.get("vjSource").filter(|v| v.as_str() != Some("master")).cloned();
                screens.push(Screen {
                    position: add(position, [0.0, h * s * 0.5, 0.0]),
                    rotation: [0.0, yaw, 0.0],
                    width: w * s,
                    height: h * s,
                    brightness: num(p, "brightness", 0.1, 4.0, 1.25),
                    source,
                    crop: crop_of(p),
                });
            }
            _ => {}
        }
    }
}

/// LED wall mounts by venue (nativeSceneBridge.ts `SCREEN_MOUNTS`):
/// centre and width of the main wall, for venues whose scene has none.
fn venue_wall(venue: &str) -> (Vec3, f32, f32) {
    match venue {
        "festival" => ([0.0, 9.7, -14.4], 28.0, 15.75),
        "club" => ([0.0, 6.9, -21.55], 16.0, 9.0),
        "nightclub" => ([0.0, 5.2, -17.55], 13.0, 7.3125),
        "empty" => ([0.0, 7.0, -18.0], 28.0, 12.0),
        _ => ([0.0, 9.9, -17.3], 26.0, 14.625),
    }
}

fn collect_screens(nodes: Option<&Value>, out: &mut Vec<Screen>, lamps: &mut Vec<SpotLight>) {
    let Some(nodes) = nodes.and_then(Value::as_array) else { return };
    for node in nodes {
        if node.get("visible").and_then(Value::as_bool) == Some(false) {
            continue;
        }
        let position = v3(node.get("position"));
        let rotation = v3(node.get("rotation")).unwrap_or([0.0; 3]);
        let s = v3(node.get("scale")).unwrap_or([1.0; 3]);
        match node.get("type").and_then(Value::as_str).unwrap_or_default() {
            "led-screen" => out.push(Screen {
                position: position.unwrap_or([0.0, 2.4, 0.0]),
                rotation,
                width: (num(node, "width", 0.05, 200.0, 4.0) * s[0].abs()).max(0.05),
                height: (num(node, "height", 0.05, 200.0, 2.25) * s[1].abs()).max(0.05),
                brightness: num(node, "brightness", 0.1, 4.0, 1.0),
                source: node.get("source").cloned(),
                crop: crop_of(node),
            }),
            "spot-light" | "point-light" => {
                let position = position.unwrap_or([0.0, 6.0, 0.0]);
                let color = node.get("color").and_then(Value::as_str).and_then(hex_linear).unwrap_or([1.0, 0.86, 0.55]);
                let target = v3(node.get("target")).unwrap_or([position[0], 0.0, position[2] + 2.0]);
                let angle = num(node, "angle", 0.02, 1.4, 0.35);
                lamps.push(SpotLight {
                    position,
                    target,
                    color,
                    intensity: num(node, "intensity", 0.1, 5.0, 1.0) * 900.0,
                    outer_angle: angle,
                    inner_angle: angle * 0.6,
                    gobo: 0.0,
                    gobo_scale: 1.0,
                    softness: 1.5,
                    casts_shadow: true,
                });
            }
            _ => {}
        }
        collect_screens(node.get("children"), out, lamps);
    }
}

impl StageDesc {
    /// From the Stage Sim scene (`set_stage3d_scene`'s `scene`) and the
    /// sim's own `{lens, haze, exposure, camera}`.
    pub(crate) fn parse(scene: &Value, look: &Value) -> Self {
        let venue = scene.get("venue").and_then(Value::as_str).unwrap_or("arena").to_string();
        let mut screens = Vec::new();
        let mut lamps = Vec::new();
        let mut elements = Vec::new();
        for key in ["nodes", "elements", "children", "screens"] {
            collect_screens(scene.get(key), &mut screens, &mut lamps);
        }
        collect_elements(scene.get("userElements"), &mut elements, &mut screens);
        let crowd = CrowdParams::parse(scene.get("crowd"));
        let layout_key = {
            use std::hash::{Hash, Hasher};
            let mut h = std::collections::hash_map::DefaultHasher::new();
            venue.hash(&mut h);
            format!("{screens:?}{elements:?}{crowd:?}{:?}{:?}", scene.get("atmosphere").and_then(|a| a.get("laserHeads")), scene.get("performers")).hash(&mut h);
            h.finish()
        };
        if screens.is_empty() {
            let (centre, width, height) = venue_wall(&venue);
            screens.push(Screen { position: centre, rotation: [0.0; 3], width, height, brightness: 1.0, source: None, crop: [0.0, 0.0, 1.0, 1.0] });
        }
        Self {
            venue,
            screens,
            lamps,
            lens: look.get("lens").and_then(Value::as_str).map_or(StageLens::FohWide, StageLens::parse),
            haze: num(look, "haze", 0.0, 1.0, 0.6),
            exposure: num(look, "exposure", 0.1, 8.0, 1.0),
            camera: look.get("camera").cloned(),
            beat: look.get("beat").and_then(Value::as_f64).map(|b| b as f32).filter(|b| b.is_finite()),
            crowd_motion: num(look, "crowdMotion", 0.0, 2.0, num(scene.get("crowd").unwrap_or(&Value::Null), "motion", 0.0, 2.0, 1.0)),
            atmosphere: scene.get("atmosphere").filter(|a| a.is_object()).map(Atmosphere::parse),
            crowd,
            performers: scene.get("performers").and_then(Value::as_str).unwrap_or("dj").to_string(),
            elements,
            audio: [0.0; 2],
            layout_key,
        }
    }

    /// The main wall: the widest screen.
    fn main_wall(&self) -> &Screen {
        self.screens.iter().max_by(|a, b| a.width.total_cmp(&b.width)).expect("a stage always has a screen")
    }
}

/// The venue's static geometry, built once per layout (`layout_key`).
struct Venue {
    key: u64,
    /// Deck, risers, DJ riser, walls: dark satin (one mesh).
    hard: GpuMesh,
    /// The polished floor, house to stage.
    floor: GpuMesh,
    /// Box truss, towers and barricades (brushed aluminium).
    truss: GpuMesh,
    /// The audience: faceted figures, and the phones some hold up.
    crowd: GpuMesh,
    phones: GpuMesh,
    /// Screen frames (black boxes behind the faces).
    frames: GpuMesh,
    /// LED strips: start, end, colour (none: the palette), pixels, and
    /// whether it is the venue's own (drawn when the FX panel's strips are on).
    strips: Vec<(Vec3, Vec3, Option<Vec3>, u32, bool)>,
    /// Laser heads: position, and whether it sits on the stage lip.
    lasers: Vec<(Vec3, bool)>,
    deck_top: f32,
    deck_front: f32,
    /// The back truss line (z).
    back_z: f32,
    truss_height: f32,
    stage_width: f32,
}

/// Box truss along local x, centred, `len` long (0.52 m square, four
/// chords, laced every half metre), under `m`.
fn truss_x(b: &mut Builder, m: &Mat4, len: f32) {
    let (chord, size) = (0.05, 0.52);
    for (dy, dz) in [(-0.5f32, -0.5f32), (0.5, -0.5), (0.5, 0.5), (-0.5, 0.5)] {
        b.cylinder(&mul(m, &place([0.0, dy * size, dz * size], rotation_z(std::f32::consts::FRAC_PI_2), [chord * 2.0, len, chord * 2.0])), 10);
    }
    let steps = (len / 0.5) as i32;
    for k in 0..=steps {
        let x = -len * 0.5 + k as f32 * 0.5;
        for dz in [-0.5f32, 0.5] {
            b.cube(&mul(m, &place([x, 0.0, dz * size], IDENTITY, [0.03, size, 0.03])));
        }
    }
}

/// A crowd barrier along local x, centred, standing on y = 0 (posts,
/// top and mid rails, splayed foot plates), under `m`.
fn barrier_x(b: &mut Builder, m: &Mat4, len: f32) {
    let rail = |b: &mut Builder, y: f32, r: f32| b.cylinder(&mul(m, &place([0.0, y, 0.0], rotation_z(std::f32::consts::FRAC_PI_2), [r, len, r])), 8);
    rail(b, 1.1, 0.07);
    rail(b, 0.62, 0.04);
    let posts = (len / 1.2).ceil().max(1.0) as i32;
    for k in 0..=posts {
        let x = -len * 0.5 + k as f32 * len / posts as f32;
        b.cylinder(&mul(m, &place([x, 0.56, 0.0], IDENTITY, [0.06, 1.12, 0.06])), 6);
        b.cube(&mul(m, &place([x, 0.025, 0.25], rotation_x(-0.25), [0.06, 0.05, 1.0])));
    }
    b.cube(&mul(m, &place([0.0, 0.03, 0.45], IDENTITY, [len, 0.04, 0.9])));
}

/// Distance in the floor plane from `p` to the segment `a`..`z`.
fn plane_distance(p: Vec3, a: Vec3, z: Vec3) -> f32 {
    let (dx, dz) = (z[0] - a[0], z[2] - a[2]);
    let t = (((p[0] - a[0]) * dx + (p[2] - a[2]) * dz) / (dx * dx + dz * dz).max(1e-6)).clamp(0.0, 1.0);
    ((p[0] - a[0] - dx * t).powi(2) + (p[2] - a[2] - dz * t).powi(2)).sqrt()
}

/// A random offset up to `amount` per axis, seeded.
fn jitter(seed: u32, amount: f32) -> Vec3 {
    [(hash(seed) - 0.5) * 2.0 * amount, (hash(seed ^ 0x5bd1) - 0.5) * 2.0 * amount, (hash(seed ^ 0x9e37) - 0.5) * 2.0 * amount]
}

/// A faceted tube through `rings` (centre, half width, half depth), each
/// ring `sides` points, every point nudged by up to `wobble` so the facets
/// come out irregular. Open ends (they sit inside the body or taper shut).
fn loft(b: &mut Builder, m: &Mat4, rings: &[(Vec3, f32, f32)], sides: u32, wobble: f32, seed: u32) {
    let points: Vec<Vec<Vec3>> = rings
        .iter()
        .enumerate()
        .map(|(r, &(centre, w, d))| {
            let prev = rings[r.saturating_sub(1)].0;
            let next = rings[(r + 1).min(rings.len() - 1)].0;
            let t = camera::normalize(camera::sub(next, prev));
            let reference = if t[1].abs() > 0.7 { [0.0, 0.0, 1.0] } else { [0.0, 1.0, 0.0] };
            let u = camera::normalize(camera::cross(t, reference));
            let v = camera::cross(t, u);
            (0..sides)
                .map(|k| {
                    let a = k as f32 / sides as f32 * std::f32::consts::TAU + 0.4;
                    let p = add(centre, add(scaled(u, a.cos() * w), scaled(v, a.sin() * d)));
                    add(p, jitter(seed.wrapping_add(r as u32 * 97 + k * 13), wobble))
                })
                .collect()
        })
        .collect();
    for pair in points.windows(2) {
        for k in 0..sides as usize {
            let k1 = (k + 1) % sides as usize;
            let (a, a1, c, c1) = (pair[0][k], pair[0][k1], pair[1][k], pair[1][k1]);
            b.facet(m, a, a1, c);
            b.facet(m, a1, c1, c);
        }
    }
}

/// A head: a coarse, jittered sphere, taller than wide, the jaw narrower
/// and forward (towards the stage, -z), tilted at random. Never the same
/// twice: 7 segments by 5 bands, about 56 facets.
fn head(b: &mut Builder, m: &Mat4, centre: Vec3, seed: u32) {
    let (rx, ry, rz) = (0.078 + hash(seed) * 0.02, 0.112 + hash(seed * 3) * 0.02, 0.09 + hash(seed * 5) * 0.015);
    let tilt = mul(&rotation_x((hash(seed * 7) - 0.5) * 0.5), &rotation_z((hash(seed * 11) - 0.5) * 0.45));
    let m = mul(m, &mul(&translation(centre), &tilt));
    let (bands, segments) = (5u32, 7u32);
    let point = |r: u32, k: u32| -> Vec3 {
        let phi = r as f32 / bands as f32 * std::f32::consts::PI;
        let theta = k as f32 / segments as f32 * std::f32::consts::TAU + hash(seed * 13) * 3.0;
        let (sp, cp) = phi.sin_cos();
        let jaw = if cp < 0.0 { 1.0 + cp * 0.3 } else { 1.0 };
        let mut p = [sp * theta.cos() * rx * jaw, cp * ry, sp * theta.sin() * rz * jaw];
        if cp < 0.0 {
            p[2] -= -cp * 0.025;
        }
        let key = if r == 0 || r == bands { r * 1000 } else { r * 1000 + k };
        add(p, jitter(seed.wrapping_mul(31).wrapping_add(key), 0.014))
    };
    for r in 0..bands {
        for k in 0..segments {
            let k1 = (k + 1) % segments;
            let (a, a1, c, c1) = (point(r, k), point(r, k1), point(r + 1, k), point(r + 1, k1));
            if r != 0 {
                b.facet(&m, a, a1, c);
            }
            if r != bands - 1 {
                b.facet(&m, a1, c1, c);
            }
        }
    }
}

/// How a figure holds itself.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Pose {
    /// In the crowd, or a guitarist: arms down, on a hip, up or filming.
    Stand,
    /// On a stool, hands forward at drum height, sticks in them.
    Sit,
    /// One hand on the mic at the mouth, the other down.
    Sing,
}

/// A figure's height (metres), from its seed.
fn tall_of(n: u32) -> f32 {
    1.55 + hash(n * 5) * 0.35
}

/// A foot under `ankle` (local), a faceted wedge from heel to toe pointing
/// forward (-z): a shoe, low and a little irregular.
fn foot(b: &mut Builder, m: &Mat4, ankle: Vec3, seed: u32) {
    let x = ankle[0];
    loft(b, m, &[
        ([x, ankle[1].max(0.07), ankle[2] + 0.07], 0.045, 0.04),
        ([x, 0.05, ankle[2] - 0.06], 0.055, 0.045),
        ([x, 0.035, ankle[2] - 0.17], 0.048, 0.03),
        ([x, 0.025, ankle[2] - 0.22], 0.02, 0.015),
    ], 5, 0.006, seed);
}

/// One abstract figure at `base` (feet), seeded by `n`, after faceted
/// low-poly mannequins: legs with a soft knee and shoes, a torso lofted
/// through hips, waist, chest and shoulders, a jittered head, and arms
/// bent at the elbow in the pose's way (standing: down, a hand on the hip,
/// one up, both up, or filming on a phone that glows back at the house,
/// into `phones`). Flat shaded, deliberately coarse and a little
/// irregular: about 200 facets. `face`: the way the figure faces (0: the
/// stage, -z; PI: the house). Returns its matrix.
fn figure(b: &mut Builder, phones: &mut Builder, base: Vec3, n: u32, phone: bool, face: f32, pose: Pose) -> Mat4 {
    let tall = tall_of(n);
    let broad = 0.85 + hash(n * 23) * 0.35;
    let spread = if face == 0.0 { 0.9 } else if pose == Pose::Stand { 0.3 } else { 0.0 };
    let yaw = face + (hash(n * 11) - 0.5) * spread;
    let lean = if pose == Pose::Stand { (hash(n * 29) - 0.5) * 0.1 } else { 0.0 };
    let m = mul(&translation(base), &mul(&rotation_y(yaw), &rotation_z(lean)));
    let h = |f: f32| f * tall;
    // Seated, everything from the hips up sits on the stool.
    let seat_drop = if pose == Pose::Sit { h(0.47) - 0.55 } else { 0.0 };
    let hy = |f: f32| h(f) - seat_drop;
    let wob = 0.012;
    // Motion tag: this figure's seed (1..255) in the red byte, the floor it
    // stands on (4 cm steps) in alpha's upper seven bits.
    let seed = 1 + (hash(n * 53) * 254.0) as u32 | ((base[1] / 0.04).round().clamp(0.0, 127.0) as u32) << 25;
    b.tag = seed;
    // Legs with a soft knee forward, and shoes. Seated: thighs forward to
    // the knee, shins down to the floor.
    let stance = 0.07 + hash(n * 41) * 0.05;
    for (i, side) in [-1.0f32, 1.0].into_iter().enumerate() {
        let leg_seed = n * 101 + i as u32;
        let ankle = if pose == Pose::Sit {
            let ankle = [side * 0.16, 0.08, -0.5];
            loft(b, &m, &[
                (ankle, 0.045, 0.055),
                ([side * 0.15, 0.5, -0.47], 0.055, 0.06),
                ([side * 0.11 * broad, 0.56, -0.18], 0.08, 0.075),
                ([side * 0.085 * broad, 0.56, 0.0], 0.085 * broad, 0.08),
            ], 5, wob, leg_seed);
            ankle
        } else {
            let step = if hash(n * 43 + i as u32) > 0.7 { -0.08 } else { 0.0 };
            let ankle = [side * stance, 0.08, step];
            loft(b, &m, &[
                (ankle, 0.04, 0.05),
                ([side * stance * 0.95, h(0.15), step * 0.7 + 0.01], 0.045, 0.05),
                ([side * stance * 0.9, h(0.28), step * 0.5 - 0.04], 0.052, 0.055),
                ([side * 0.085 * broad, h(0.5), 0.0], 0.085 * broad, 0.08),
            ], 5, wob, leg_seed);
            ankle
        };
        foot(b, &m, ankle, leg_seed * 7);
    }
    // Torso to the neck.
    loft(b, &m, &[
        ([0.0, hy(0.47), 0.0], 0.17 * broad, 0.1),
        ([0.0, hy(0.6), 0.0], 0.14 * broad, 0.09),
        ([0.0, hy(0.71), -0.01], 0.18 * broad, 0.11),
        ([0.0, hy(0.79), 0.0], 0.21 * broad, 0.1),
        ([0.0, hy(0.85), -0.01], 0.055, 0.05),
    ], 6, wob, n * 211);
    head(b, &m, [0.0, hy(0.92), -0.01], n * 17 + 5);
    if pose == Pose::Sit {
        // The stool.
        b.tag = 0;
        b.cylinder(&mul(&m, &place([0.0, 0.27, 0.02], IDENTITY, [0.36, 0.54, 0.36])), 7);
        b.tag = seed;
    }
    // Arms, bent at the elbow. A phone holder's phone arm is built raised
    // and tagged (green byte, side in alpha's low bit, the shoulder as its
    // pivot): the shader swings it down to the side and up again on that
    // person's own slow schedule.
    let pose_roll = hash(n * 13);
    let phone_side = if hash(n * 61) > 0.5 { 1 } else { 0 };
    for (i, side) in [-1.0f32, 1.0].into_iter().enumerate() {
        let phone_arm = phone && pose == Pose::Stand && i == phone_side;
        let shoulder = [side * 0.19 * broad, hy(0.79), 0.0];
        let mut up = false;
        let (elbow, hand) = match pose {
            Pose::Sit => ([side * 0.25, hy(0.6), -0.16], [side * 0.17, hy(0.53), -0.4]),
            Pose::Sing if i == 1 => ([side * 0.24, hy(0.68), -0.1], [side * 0.03, hy(0.88), -0.2]),
            _ => {
                up = phone_arm || (!phone && ((pose_roll > 0.97) || (pose_roll > 0.9 && i == 0)));
                let hip = !up && pose_roll > 0.75 && i == 1;
                if up {
                    ([side * 0.27, h(0.97), 0.0], [side * (0.2 + hash(n * 19 + i as u32) * 0.15), h(1.2), -0.04 - hash(n * 31) * 0.12])
                } else if hip {
                    ([side * 0.34 * broad, hy(0.62), 0.06], [side * 0.17 * broad, hy(0.52), 0.0])
                } else {
                    ([side * 0.25 * broad, hy(0.6), 0.05], [side * 0.23 * broad, hy(0.44), -0.06 - hash(n * 47 + i as u32) * 0.06])
                }
            }
        };
        let swing = seed | 0xff << 8 | if side > 0.0 { 1 << 24 } else { 0 };
        b.tag = if phone_arm { swing } else if up { seed | 0xff << 16 } else { seed };
        if phone_arm {
            let w = camera::transform_point(&m, shoulder);
            b.pivot = Some([w[0], w[1], w[2]]);
        }
        loft(b, &m, &[(shoulder, 0.05, 0.05), (elbow, 0.042, 0.042), (hand, 0.03, 0.03), (add(hand, [0.0, -0.02, -0.06]), 0.012, 0.012)], 4, wob * 0.6, n * 307 + i as u32);
        if pose == Pose::Sit {
            // A stick, tip forward and down to the drums.
            let tip = add(hand, [-side * 0.1, 0.06, -0.36]);
            loft(b, &m, &[(add(hand, [0.0, -0.02, 0.05]), 0.012, 0.012), (tip, 0.008, 0.008)], 4, 0.0, n * 331 + i as u32);
        }
        // The phone, filming the stage: its screen faces its owner, so the
        // house sees a scatter of small lights.
        if phone_arm {
            phones.tag = swing;
            phones.pivot = b.pivot;
            let (pw, ph) = (0.035, 0.07);
            let quad = [add(hand, [-pw, -ph, 0.02]), add(hand, [pw, -ph, 0.02]), add(hand, [pw, ph, 0.02]), add(hand, [-pw, ph, 0.02])];
            phones.facet(&m, quad[0], quad[1], quad[2]);
            phones.facet(&m, quad[0], quad[2], quad[3]);
            phones.pivot = None;
        }
        b.tag = seed;
        b.pivot = None;
    }
    b.tag = seed;
    m
}

/// A guitar (or, `bass`, a bass) in its own frame: the body a cut-out
/// outline (double cutaway, the upper horn longer; the bass larger with an
/// offset waist) extruded and faceted, front facing -z; pickups and bridge
/// standing proud of the top; a tapered neck along +y `neck` long, and a
/// headstock tipped back.
fn instrument(b: &mut Builder, m: &Mat4, bass: bool, neck: f32) {
    // Half outlines, bottom centre up the right side, then down the left
    // (counter-clockwise seen from the front).
    let guitar: [[f32; 2]; 18] = [
        [0.0, -0.235], [0.1, -0.225], [0.165, -0.17], [0.18, -0.08], [0.15, -0.01], [0.13, 0.04], [0.15, 0.1], [0.135, 0.165],
        [0.085, 0.15], [0.045, 0.1], [-0.045, 0.1], [-0.085, 0.19], [-0.15, 0.2], [-0.16, 0.1], [-0.13, 0.03], [-0.17, -0.05],
        [-0.175, -0.15], [-0.11, -0.22],
    ];
    let (scale, stretch) = if bass { (1.14, 1.08) } else { (1.0, 1.0) };
    let outline: Vec<Vec3> = guitar
        .iter()
        .map(|p| {
            // The bass's waist sits off centre and its horns reach further.
            let horn = if bass && p[1] > 0.12 { 1.12 } else { 1.0 };
            [p[0] * scale + if bass && p[1] < 0.0 { 0.012 } else { 0.0 }, p[1] * scale * stretch * horn, 0.0]
        })
        .collect();
    let half = 0.024;
    let centre = [0.0, -0.035, 0.0];
    let count = outline.len();
    for i in 0..count {
        let (a, c) = (outline[i], outline[(i + 1) % count]);
        let (fa, fc) = ([a[0], a[1], -half], [c[0], c[1], -half]);
        let (ba, bc) = ([a[0], a[1], half], [c[0], c[1], half]);
        b.facet(m, [centre[0], centre[1], -half - 0.006], fc, fa);
        b.facet(m, [centre[0], centre[1], half + 0.006], ba, bc);
        b.facet(m, fa, fc, ba);
        b.facet(m, fc, bc, ba);
    }
    // Pickups and the bridge, proud of the top.
    let front = -half - 0.008;
    for (y, w) in [(0.02f32, 0.075f32), (-0.055, 0.075), (-0.13, 0.09)] {
        b.cube(&mul(m, &place([0.0, y * scale, front], IDENTITY, [w * scale, 0.022, 0.016])));
    }
    // The neck, tapering, and the headstock tipped back.
    let top = 0.1 * scale * stretch;
    let (w0, w1) = if bass { (0.032, 0.026) } else { (0.028, 0.022) };
    loft(b, m, &[([0.0, top - 0.02, -0.004], w0, 0.014), ([0.0, top + neck, -0.004], w1, 0.012)], 4, 0.0, 77);
    let head = if bass { [0.06, 0.2, 0.018] } else { [0.055, 0.16, 0.016] };
    b.cube(&mul(m, &mul(&translation([0.006, top + neck + head[1] * 0.45, 0.012]), &mul(&rotation_x(0.22), &place([0.0, 0.0, 0.0], IDENTITY, head)))));
}

/// Who plays: `dj` behind decks on the centre riser, `band` (singer, guitar,
/// bass, keys and a drummer on the riser), or nobody. Players are the
/// crowd's faceted figures facing the house, moving to the same beat; what
/// they hold moves with them (`crowd`), the rest stands (`hard`, `metal`).
fn performers(kind: &str, crowd: &mut Builder, hard: &mut Builder, metal: &mut Builder, deck_top: f32, cz: f32) {
    let riser = deck_top + 0.9;
    let face = std::f32::consts::PI;
    let mut unused = Builder::default();
    match kind {
        "dj" => {
            let m = figure(crowd, &mut unused, [0.0, riser, cz + 0.65], 9001, false, face, Pose::Stand);
            // Booth top: two decks and a mixer.
            let top = riser + 1.0 + 0.04;
            for x in [-0.75f32, 0.75] {
                hard.cylinder(&place([x, top, cz + 1.4], IDENTITY, [0.42, 0.04, 0.42]), 12);
            }
            hard.cube(&place([0.0, top, cz + 1.4], IDENTITY, [0.4, 0.06, 0.35]));
            let _ = m;
        }
        "band" => {
            // Singer, a hand on the mic at the mouth, the stand in front.
            let singer = 9101;
            figure(crowd, &mut unused, [0.0, deck_top, cz + 4.6], singer, false, face, Pose::Sing);
            let mouth = deck_top + tall_of(singer) * 0.88;
            metal.cylinder(&place([-0.03, deck_top + mouth * 0.5 - deck_top * 0.5 - 0.04, cz + 4.88], IDENTITY, [0.03, mouth - deck_top - 0.08, 0.03]), 6);
            metal.cylinder(&place([-0.03, deck_top + 0.01, cz + 4.88], IDENTITY, [0.5, 0.02, 0.5]), 10);
            metal.sphere(&place([-0.03, mouth, cz + 4.84], rotation_x(0.6), [0.055, 0.12, 0.055]), 4, 6);
            // Guitar and bass: a faceted body at the hip, a neck across.
            for (x, n, neck) in [(-4.2f32, 9102u32, 0.75f32), (4.2, 9103, 0.95)] {
                let m = figure(crowd, &mut unused, [x, deck_top, cz + 3.6], n, false, face, Pose::Stand);
                let body = mul(&m, &mul(&translation([0.02, 0.9, -0.17]), &rotation_z(1.05)));
                instrument(crowd, &body, neck > 0.8, neck);
            }
            // Keys on a stand.
            figure(crowd, &mut unused, [-2.4, riser, cz + 0.9], 9104, false, face, Pose::Stand);
            hard.cube(&place([-2.4, riser + 0.95, cz + 1.4], IDENTITY, [1.3, 0.08, 0.35]));
            metal.cube(&place([-2.4, riser + 0.45, cz + 1.4], rotation_z(0.0), [0.06, 0.9, 0.06]));
            // Drummer behind a kit: kick, snare, toms, cymbals.
            figure(crowd, &mut unused, [1.2, riser, cz + 0.2], 9105, false, face, Pose::Sit);
            let kit = |x: f32, z: f32| [1.2 + x, riser, cz + 0.2 + z];
            hard.cylinder(&place(add(kit(0.0, 0.75), [0.0, 0.28, 0.0]), rotation_x(std::f32::consts::FRAC_PI_2), [0.56, 0.4, 0.56]), 12);
            for (x, z, y, d) in [(-0.35f32, 0.45f32, 0.65f32, 0.34f32), (0.18, 0.55, 0.75, 0.26), (0.45, 0.4, 0.75, 0.28), (0.55, 0.1, 0.55, 0.4)] {
                hard.cylinder(&place(add(kit(x, z), [0.0, y, 0.0]), IDENTITY, [d, 0.2, d]), 10);
            }
            for (x, z) in [(-0.6f32, 0.6f32), (0.75, 0.55)] {
                metal.cylinder(&place(add(kit(x, z), [0.0, 0.5, 0.0]), IDENTITY, [0.025, 1.0, 0.025]), 6);
                metal.cylinder(&place(add(kit(x, z), [0.0, 1.0, 0.0]), rotation_x(0.15), [0.42, 0.012, 0.42]), 12);
            }
        }
        _ => {}
    }
}

fn hash(n: u32) -> f32 {
    let mut x = n.wrapping_mul(0x9E37_79B9) ^ 0x85EB_CA6B;
    x ^= x >> 15;
    x = x.wrapping_mul(0x2C1B_3C6D);
    x ^= x >> 12;
    (x & 0xFFFF) as f32 / 65535.0
}

impl Venue {
    fn build(device: &wgpu::Device, desc: &StageDesc) -> Self {
        let wall = desc.main_wall();
        let w = wall.width.max(6.0);
        let wall_bottom = wall.position[1] - wall.height * 0.5;
        let wall_z = wall.position[2];
        let stage_width = w * 1.25;
        let deck_top = (wall_bottom - 0.6).clamp(1.0, 2.0);
        let deck_back = wall_z - 1.0;
        let deck_front = wall_z + 13.0;
        let deck_depth = deck_front - deck_back;
        let cz = (deck_front + deck_back) * 0.5;
        let truss_height = wall.position[1] + wall.height * 0.5 + 2.0;

        let mut hard = Builder::default();
        // Deck, its black skirt flush to the floor.
        hard.cube(&place([0.0, deck_top * 0.5, cz], IDENTITY, [stage_width, deck_top, deck_depth]));
        // Risers either side and a DJ riser centre stage.
        for x in [-0.28f32, 0.28] {
            hard.cube(&place([x * stage_width, deck_top + 0.3, cz - 1.5], IDENTITY, [4.0, 0.6, 3.0]));
        }
        hard.cube(&place([0.0, deck_top + 0.45, cz + 1.0], IDENTITY, [5.0, 0.9, 3.0]));
        if desc.performers != "band" {
            hard.cube(&place([0.0, deck_top + 1.4, cz + 1.4], IDENTITY, [2.6, 1.0, 0.9]));
        }
        // The room: back wall, side walls and a far house wall.
        let room_w = stage_width * 2.6;
        let room_far = deck_front + 46.0;
        let room_h = truss_height + 8.0;
        hard.cube(&place([0.0, room_h * 0.5, deck_back - 3.0], IDENTITY, [room_w, room_h, 0.6]));
        for x in [-0.5f32, 0.5] {
            hard.cube(&place([x * room_w, room_h * 0.5, (deck_back + room_far) * 0.5], IDENTITY, [0.6, room_h, room_far - deck_back + 6.0]));
        }
        hard.cube(&place([0.0, room_h * 0.5, room_far], IDENTITY, [room_w, room_h, 0.6]));
        // FOH riser and desk in the house.
        let foh_z = deck_front + 30.0;
        hard.cube(&place([0.0, 0.5, foh_z], IDENTITY, [7.0, 1.0, 4.0]));
        hard.cube(&place([0.0, 1.5, foh_z], IDENTITY, [5.0, 1.0, 1.2]));

        let mut floor = Builder::default();
        floor.cube(&place([0.0, -0.05, (deck_back + room_far) * 0.5], IDENTITY, [room_w, 0.1, room_far - deck_back + 6.0]));

        // Truss: a front and a back span on four towers.
        let mut truss = Builder::default();
        let front_z = deck_front - 1.5;
        let back_z = wall_z + 2.0;
        let tower = |b: &mut Builder, x: f32, z: f32, from: f32, to: f32| {
            truss_x(b, &mul(&translation([x, (from + to) * 0.5, z]), &rotation_z(std::f32::consts::FRAC_PI_2)), to - from);
        };
        for z in [front_z, back_z] {
            truss_x(&mut truss, &translation([0.0, truss_height, z]), stage_width);
        }
        let half = stage_width * 0.5;
        for x in [-half, half] {
            tower(&mut truss, x, front_z, deck_top, truss_height);
            tower(&mut truss, x, back_z, deck_top, truss_height);
        }

        // Barricades: the pit barrier across the front, and (when asked) a
        // lane down the centre from the pit to FOH. Each keeps the crowd off.
        let mut keep_out: Vec<(Vec3, Vec3)> = Vec::new();
        let pit_z = deck_front + 2.2;
        barrier_x(&mut truss, &translation([0.0, 0.0, pit_z]), stage_width);
        keep_out.push(([-half, 0.0, pit_z], [half, 0.0, pit_z]));
        if desc.crowd.barricade {
            let (z0, z1) = (pit_z, foh_z - 2.0);
            for x in [-1.3f32, 1.3] {
                let rot = mul(&translation([x, 0.0, (z0 + z1) * 0.5]), &rotation_y(std::f32::consts::FRAC_PI_2));
                barrier_x(&mut truss, &rot, z1 - z0);
            }
            keep_out.push(([-1.3, 0.0, z0], [-1.3, 0.0, z1]));
            keep_out.push(([1.3, 0.0, z0], [1.3, 0.0, z1]));
        }

        // The scene's own gear.
        let mut strips: Vec<(Vec3, Vec3, Option<Vec3>, u32, bool)> = Vec::new();
        for placed in &desc.elements {
            let m = placed.matrix();
            let along = |len: f32| {
                let a = camera::transform_point(&m, [-len * 0.5, 0.0, 0.0]);
                let z = camera::transform_point(&m, [len * 0.5, 0.0, 0.0]);
                ([a[0], a[1], a[2]], [z[0], z[1], z[2]])
            };
            match placed.gear {
                Gear::Truss(len) => truss_x(&mut truss, &m, len),
                Gear::Tower(h) => truss_x(&mut truss, &mul(&m, &mul(&translation([0.0, h * 0.5, 0.0]), &rotation_z(std::f32::consts::FRAC_PI_2))), h),
                Gear::Block(size) => hard.cube(&mul(&m, &place([0.0, size[1] * 0.5, 0.0], IDENTITY, size))),
                Gear::Barrier(len) => {
                    barrier_x(&mut truss, &m, len);
                    keep_out.push(along(len));
                }
                Gear::Strip(len, color, pixels) => {
                    let (a, z) = along(len);
                    strips.push((a, z, Some(color), pixels, false));
                }
            }
        }
        // The venue's strips: the deck's front edge and under the front truss.
        strips.push(([-half, deck_top + 0.02, deck_front + 0.03], [half, deck_top + 0.02, deck_front + 0.03], None, 32, true));
        strips.push(([-half, truss_height - 0.3, front_z + 0.3], [half, truss_height - 0.3, front_z + 0.3], None, 32, true));
        // Laser heads: along the front truss, and a pair on the stage lip.
        let heads = desc.atmosphere.as_ref().map_or(6, |a| a.laser_heads).clamp(1, 16);
        let mut lasers: Vec<(Vec3, bool)> = (0..heads)
            .map(|k| ([(k as f32 + 0.5) / heads as f32 * stage_width * 0.9 - stage_width * 0.45, truss_height - 0.45, front_z], false))
            .collect();
        for x in [-0.3f32, 0.3] {
            lasers.push(([x * stage_width, deck_top + 0.15, deck_front - 0.2], true));
        }

        // The audience: abstract faceted figures (figure() below), packed
        // denser near the barrier and thinning toward FOH; a lane down the
        // centre only when it is barricaded.
        let mut crowd = Builder::default();
        let mut phones = Builder::default();
        if desc.crowd.enabled && desc.crowd.density > 0.0 {
            let mut n = 0u32;
            let density = desc.crowd.density;
            let rows = (8.0 + 18.0 * density).round() as i32;
            for r in 0..rows {
                let z = pit_z + 0.9 + r as f32 * 0.85;
                let width = (stage_width * 0.6 + r as f32 * 0.6).min(room_w - 4.0);
                let count = (width / 0.62) as i32;
                for c in 0..count {
                    n += 1;
                    let gap = (1.0 - density) * 0.85 + 0.04 + r as f32 * 0.012;
                    if hash(n * 7 + 3) < gap {
                        continue;
                    }
                    let x = -width * 0.5 + (c as f32 + 0.5 + (hash(n) - 0.5) * 0.6) * width / count as f32;
                    let z = z + (hash(n * 3) - 0.5) * 0.45;
                    let p = [x, 0.0, z];
                    let in_lane = desc.crowd.barricade && x.abs() < 1.75 && z < foh_z;
                    if in_lane || keep_out.iter().any(|(a, b)| plane_distance(p, *a, *b) < 0.45) {
                        continue;
                    }
                    let phone = desc.crowd.phones && hash(n * 59 + 1) < desc.crowd.phone_amount;
                    figure(&mut crowd, &mut phones, p, n, phone, 0.0, Pose::Stand);
                }
            }
        }

        performers(&desc.performers, &mut crowd, &mut hard, &mut truss, deck_top, cz);

        let mut frames = Builder::default();
        for screen in &desc.screens {
            let rot = euler(screen.rotation);
            let back = camera::transform_point(&rot, [0.0, 0.0, -0.12]);
            frames.cube(&place(add(screen.position, [back[0], back[1], back[2]]), rot, [screen.width + 0.2, screen.height + 0.2, 0.2]));
        }

        Self {
            key: desc.layout_key,
            hard: hard.build(device),
            floor: floor.build(device),
            truss: truss.build(device),
            crowd: crowd.build(device),
            phones: phones.build(device),
            frames: frames.build(device),
            strips,
            lasers,
            deck_top,
            deck_front,
            back_z,
            truss_height,
            stage_width,
        }
    }
}

/// A moving head on the rig: where it hangs, its rest aim (pan from the
/// house direction +z, tilt up from level), its group and place in it.
struct Fixture {
    pos: Vec3,
    pan: f32,
    tilt: f32,
    group: usize,
    k: usize,
}

/// The rig's fixtures by style (the FX panel's `rig`): `arena` (a down row
/// on the front truss, an out row on the back truss, a sky row on the
/// floor behind the band), `pyramid` (clusters on the back truss fanning
/// to the floor), `sky` (floor rows throwing up and over), `cross` (side
/// towers crossing over the crowd).
fn rig_fixtures(style: &str, v: &Venue) -> Vec<Fixture> {
    let mut out = Vec::new();
    let w = v.stage_width;
    let front_z = v.deck_front - 1.5;
    let hang = v.truss_height - 0.45;
    let mut row = |out: &mut Vec<Fixture>, count: usize, y: f32, z: f32, width: f32, spread: f32, tilt: f32, group: usize| {
        for k in 0..count {
            let u = (k as f32 + 0.5) / count as f32 - 0.5;
            out.push(Fixture { pos: [u * width, y, z], pan: u * spread, tilt, group, k });
        }
    };
    match style {
        "pyramid" => {
            for c in 0..6 {
                let x = ((c as f32 + 0.5) / 6.0 - 0.5) * w * 0.85;
                for k in 0..7 {
                    let u = k as f32 / 6.0 - 0.5;
                    out.push(Fixture { pos: [x, hang, v.back_z + 0.6], pan: u * 0.75, tilt: -1.05 + u.abs() * 0.25, group: c % 2, k });
                }
            }
        }
        "sky" => {
            row(&mut out, 12, v.deck_top + 0.25, v.deck_front - 0.5, w * 0.9, 0.9, 1.15, 0);
            row(&mut out, 8, v.deck_top + 0.25, v.back_z + 1.2, w * 0.8, 0.6, 1.3, 1);
        }
        "cross" => {
            for (side, x) in [(1.0f32, -w * 0.5), (-1.0, w * 0.5)] {
                for k in 0..9 {
                    let y = v.deck_top + 1.0 + (k / 3) as f32 * (hang - v.deck_top - 1.0) / 2.0;
                    let z = front_z - (k % 3) as f32 * 2.5;
                    out.push(Fixture { pos: [x, y, z], pan: side * (0.75 + (k % 3) as f32 * 0.15), tilt: -0.05 - (k / 3) as f32 * 0.12, group: if side > 0.0 { 0 } else { 1 }, k });
                }
            }
        }
        _ => {
            row(&mut out, 10, hang, front_z, w * 0.9, 0.9, -0.55, 0);
            row(&mut out, 10, hang, v.back_z, w * 0.85, 0.6, 0.3, 1);
            row(&mut out, 8, v.deck_top + 0.25, v.back_z + 1.2, w * 0.8, 1.0, 0.95, 2);
        }
    }
    out
}

/// A fixture's aim (pan, tilt) and level this moment, in the FX panel's
/// pattern; `auto` runs the looks in turn, eight bars each.
fn rig_aim(pattern: &str, f: &Fixture, beat: f32, time: f32) -> (f32, f32, f32) {
    let looks = ["fan", "alternate", "chase", "unison", "searchlight"];
    let pattern = if pattern == "auto" { looks[(beat / 32.0).floor().rem_euclid(5.0) as usize] } else { pattern };
    let pi = std::f32::consts::PI;
    let odd = if f.k % 2 == 0 { 1.0 } else { -1.0 };
    let k = f.k as f32;
    match pattern {
        "unison" => (f.pan * 0.3 + 0.45 * (beat * pi / 8.0).sin(), f.tilt + 0.25 * (beat * pi / 4.0).sin(), 1.0),
        "fan" => (f.pan * (1.0 + 0.7 * (beat * pi / 8.0).sin()), f.tilt + 0.1 * (beat * pi / 16.0).sin(), 1.0),
        "alternate" => (f.pan + odd * 0.35 * (beat * pi / 4.0).sin(), f.tilt + odd * 0.15 * (beat * pi / 4.0).cos(), 1.0),
        "chase" => (f.pan, f.tilt, (1.0 - ((beat * 0.5 - k * 0.1).rem_euclid(1.0)) * 2.5).clamp(0.08, 1.0)),
        "punch" => (f.pan * 1.3, f.tilt, 0.15 + 0.85 * (1.0 - beat.fract()).powi(3)),
        "searchlight" => (f.pan + 0.7 * (time * 0.4 + k * 1.7).sin(), f.tilt + 0.3 * (time * 0.3 + k).sin(), 1.0),
        _ => (f.pan + 0.2 * (time * 0.35 + k * 0.8).sin(), f.tilt, 1.0),
    }
}

/// How far a beam throws from `p` along `dir` before the floor, up to `max`.
fn throw(p: Vec3, dir: Vec3, max: f32) -> f32 {
    if dir[1] < -0.01 { (p[1] / -dir[1]).min(max) } else { max }
}

/// An LED pixel's level at `u` (0..1 along its strip) in the FX panel's
/// strip pattern.
fn strip_level(pattern: &str, u: f32, beat: f32, kick: f32) -> f32 {
    match pattern {
        "fill" => 1.0,
        "pulse" => 0.25 + 0.75 * (1.0 - beat.fract()).powi(2),
        "kickflash" => 0.15 + 0.85 * kick.max((1.0 - beat.fract()).powi(6)),
        _ => (1.0 - ((u * 2.0 - beat * 0.5).rem_euclid(1.0)) * 1.6).clamp(0.08, 1.0),
    }
}

// ---------------------------------------------------------------- renderer

/// The forge for one sim view, its meshes and its output picture.
pub(crate) struct SimRenderer {
    forge: GhostForge,
    width: u32,
    height: u32,
    pub(crate) output: wgpu::Texture,
    output_view: wgpu::TextureView,
    /// Map Sim meshes by key, with the data they were built from.
    meshes: HashMap<String, (Arc<ProjectorViewMeshData>, GpuMesh)>,
    quad: GpuMesh,
    /// A unit box (LED strip pixels) and a laser head's fan of beams.
    cube: GpuMesh,
    laser_fan: GpuMesh,
    /// A unit sphere (pillar tops) and the beam pass (beams.rs).
    ball: GpuMesh,
    beam_pass: super::beams::BeamPass,
    venue: Option<Venue>,
    /// Map Sim models of the last frame (motion vectors).
    prev_camera: Option<Camera>,
    /// The beat the crowd stood at last frame (its motion vectors).
    prev_beat: Option<f32>,
    /// A black frame for a screen whose source has no picture yet.
    black: wgpu::TextureView,
}

impl SimRenderer {
    pub(crate) fn new(device: &wgpu::Device, queue: &wgpu::Queue, width: u32, height: u32) -> Self {
        let mut forge = GhostForge::new(device, queue, width.max(16), height.max(16));
        forge.gobos = gobo::GoboAtlas::with_size(device, SIM_GOBO_SIZE);
        // Night outside or a dark venue: the only real light is the sims' own.
        forge.environment = super::ibl::Environment::studio(device, queue, &Ambient { sky: [0.0012, 0.0014, 0.002], ground: [0.0005, 0.0005, 0.0005], strips: 0.03 });
        let output = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Apparition Sim Output"),
            size: wgpu::Extent3d { width: width.max(16), height: height.max(16), depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: super::optics::OUTPUT_FORMAT,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let output_view = output.create_view(&Default::default());
        let mut quad = Builder::default();
        // A unit quad facing +z, uv 0..1 (the front face of a thin box).
        quad.cube(&place([0.0, 0.0, 0.0], IDENTITY, [1.0, 1.0, 0.002]));
        let mut cube = Builder::default();
        cube.cube(&IDENTITY);
        let mut ball = Builder::default();
        ball.sphere(&IDENTITY, 8, 12);
        // Seven beams, 45 m, spread across 0.7 rad, pointing down -z.
        let mut fan = Builder::default();
        for k in 0..7 {
            let a = (k as f32 / 6.0 - 0.5) * 0.7;
            fan.cube(&mul(&rotation_y(a), &place([0.0, 0.0, -22.5], IDENTITY, [0.018, 0.018, 45.0])));
        }
        let black = device
            .create_texture(&wgpu::TextureDescriptor {
                label: Some("Apparition Sim Black"),
                size: wgpu::Extent3d { width: 1, height: 1, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba8Unorm,
                usage: wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            })
            .create_view(&Default::default());
        Self { forge, width: width.max(16), height: height.max(16), output, output_view, meshes: HashMap::new(), quad: quad.build(device), cube: cube.build(device), laser_fan: fan.build(device), ball: ball.build(device), beam_pass: super::beams::BeamPass::new(device), venue: None, prev_camera: None, prev_beat: None, black }
    }

    pub(crate) fn size(&self) -> (u32, u32) {
        (self.width, self.height)
    }

    pub(crate) fn output_view(&self) -> &wgpu::TextureView {
        &self.output_view
    }

    /// Bring the GPU meshes in line with the Map Sim meshes the core holds.
    pub(crate) fn sync_meshes(&mut self, device: &wgpu::Device, meshes: &HashMap<String, Arc<ProjectorViewMeshData>>) {
        self.meshes.retain(|key, _| meshes.contains_key(key));
        for (key, data) in meshes {
            if self.meshes.get(key).is_some_and(|(held, _)| Arc::ptr_eq(held, data)) {
                continue;
            }
            let count = data.positions.len() / 3;
            let mut vertices = Vec::with_capacity(count);
            for k in 0..count {
                let p = [data.positions[k * 3], data.positions[k * 3 + 1], data.positions[k * 3 + 2]];
                let n = if data.normals.len() >= (k + 1) * 3 { [data.normals[k * 3], data.normals[k * 3 + 1], data.normals[k * 3 + 2]] } else { [0.0, 1.0, 0.0] };
                vertices.push(Vertex::new(p, n));
            }
            let indices: Vec<u32> = if data.indices.is_empty() { (0..count as u32).collect() } else { data.indices.clone() };
            self.meshes.insert(key.clone(), (data.clone(), GpuMesh::new(device, &vertices, &indices)));
        }
    }

    fn optics(exposure: f32) -> OpticsSettings {
        OpticsSettings { bloom: 0.05, streak: 0.02, dispersion: 0.0015, exposure, vignette: 0.3, max_coc: 40.0, taa: true, ssr: 0.8, shutter: 0.0, ..OpticsSettings::default() }
    }

    /// Last frame's camera (this frame's on the first frame or after a
    /// cut), so a moving camera gives TAA its motion vectors.
    fn take_prev(&mut self, cam: Camera) -> Camera {
        match self.prev_camera.replace(cam) {
            // A cut: the temporal history is somewhere else.
            Some(p) if length(camera::sub(p.position, cam.position)) > 2.0 => {
                self.forge.reset_history();
                cam
            }
            Some(p) => p,
            None => cam,
        }
    }

    /// Render the Map Sim: the view's objects under its projectors, from
    /// `look.camera`. `content`: the live master the projectors throw.
    pub(crate) fn render_map(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        view: &ProjectorViewScene,
        look: &MapLook,
        content: &wgpu::TextureView,
        time: f32,
    ) {
        let projectors: Vec<Projector> = view
            .cameras
            .iter()
            .enumerate()
            .filter(|(i, _)| look.projectors.get(*i).is_none_or(|p| p.1))
            .take(MAX_LIGHTS)
            .map(|(i, cam)| Projector {
                position: cam.position.map(|x| x as f32),
                view_proj: to_f32(&cam.view_proj),
                crop: cam.crop,
                lumens: look.projectors.get(i).map_or(DEFAULT_LUMENS, |p| p.0),
            })
            .collect();
        let lights: Vec<SpotLight> = projectors.iter().map(Projector::light).collect();
        self.forge.projector_frusta = [None; MAX_LIGHTS];
        for (slot, projector) in projectors.iter().enumerate() {
            self.forge.projector_frusta[slot] = Some(projector.view_proj);
        }
        let gobos: Vec<_> = projectors.iter().enumerate().take(gobo::GOBO_SLOTS as usize).map(|(i, p)| (i, content, p.crop, 1.0f32)).collect();
        self.forge.set_gobos(device, encoder, &gobos);

        let camera = look.camera;
        let prev_camera = self.take_prev(camera);
        let mut draws = Vec::new();
        for object in &view.objects {
            let Some((_, mesh)) = self.meshes.get(&object.mesh) else { continue };
            let floor = object.mesh == "floor";
            let (surface, color, roughness) = object.id.as_ref().and_then(|id| look.objects.get(id)).copied().unwrap_or(if floor { (Surface::Concrete, [0.1; 3], 0.9) } else { (look.surface, [0.7; 3], 0.8) });
            let mut material = surface.material(color, roughness);
            if floor && surface == Surface::Original {
                material.roughness = material.roughness.max(0.6);
            }
            let model = to_f32(&object.model);
            draws.push(MeshDraw { mesh, model, prev_model: model, material, casts_shadow: !floor, look: None, texture: None });
        }
        let haze = if look.beams { look.haze.max(0.05) } else { 0.0 };
        let a = look.ambient * 0.004;
        let scene = ForgeScene {
            camera,
            prev_camera,
            lights,
            fog: FogSettings { density: 0.09 * haze, height_falloff: 0.04, anisotropy: 0.55, noise: 0.45, albedo: [0.9, 0.92, 0.95], ambient: 0.05, ground: 0.0, far: 90.0 },
            optics: Self::optics(look.exposure),
            ambient: Ambient { sky: [a * 0.7, a * 0.78, a], ground: [a * 0.3, a * 0.28, a * 0.25], strips: 0.04 },
            meshes: draws,
            particles: None,
            swarm: None,
            particle_systems: Vec::new(),
            fields: Vec::new(),
            splats: Vec::new(),
            time,
        };
        self.forge.render(device, queue, encoder, &scene, &self.output_view);
    }

    /// The Stage Sim lens for this frame.
    fn stage_camera(&self, desc: &StageDesc, venue: &Venue, time: f32) -> Camera {
        let aspect = self.width as f32 / self.height as f32;
        let wall = desc.main_wall();
        let booth = [0.0, venue.deck_top + 1.6, venue.deck_front - 5.5];
        let base = Camera { near: 0.1, far: 400.0, ..Camera::default() };
        if desc.camera.is_some() {
            return viewer_camera(desc.camera.as_ref(), aspect, base);
        }
        let (position, target, focal, f_stop, focus) = match desc.lens {
            StageLens::FohWide => {
                let p = [0.0, 4.2, venue.deck_front + 31.0];
                let t = [0.0, wall.position[1] * 0.62, wall.position[2]];
                (p, t, 24.0, 5.6, length(camera::sub(t, p)))
            }
            StageLens::Crowd => {
                let p = [2.2, 2.0, venue.deck_front + 19.0];
                let t = [0.0, wall.position[1] * 0.45, wall.position[2]];
                (p, t, 50.0, 2.8, length(camera::sub(booth, p)))
            }
            StageLens::Artist => {
                let p = [-5.5, venue.deck_top + 2.4, venue.deck_front + 9.0];
                (p, booth, 85.0, 1.8, length(camera::sub(booth, p)))
            }
            StageLens::Drone => {
                let a = time * 0.06 + 0.5;
                let r = venue.stage_width * 1.3 + 8.0;
                let c = [0.0, venue.deck_top, (venue.deck_front + wall.position[2]) * 0.5];
                let p = [c[0] + a.sin() * r, venue.truss_height + 6.0, c[2] + a.cos() * r];
                (p, [c[0], c[1] + 3.0, c[2]], 20.0, 8.0, r)
            }
        };
        Camera { position, target, focal_length_mm: focal, f_stop, focus_distance: focus, ..base }
    }

    /// Render the Stage Sim. `screens[i]`: the live picture of
    /// `desc.screens[i]` (none: dark).
    pub(crate) fn render_stage(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        desc: &StageDesc,
        screens: &[Option<&wgpu::TextureView>],
        time: f32,
    ) {
        if self.venue.as_ref().is_none_or(|v| v.key != desc.layout_key) {
            self.venue = Some(Venue::build(device, desc));
        }
        let venue = self.venue.take().expect("venue built above");
        // The venue's many lights and its haze: shaded at a lower internal
        // resolution, then resolved to full size by the temporal AA.
        self.forge.set_render_scale(device, STAGE_RENDER_SCALE);
        let camera = self.stage_camera(desc, &venue, time);
        let prev_camera = self.take_prev(camera);
        let beat = desc.beat.unwrap_or(time * 124.0 / 60.0);
        // The FX panel, or (no panel yet) the sim's own haze and beams.
        let fx = desc.atmosphere.clone().unwrap_or_else(|| Atmosphere {
            beams: desc.haze > 0.05,
            haze: desc.haze > 0.0,
            haze_density: desc.haze / 0.7,
            ..Atmosphere::parse(&Value::Null)
        });
        let kick = desc.audio[1].clamp(0.0, 1.0);

        // Lights: each screen throws its picture forward (first, so they
        // take the gobo slots), then the rig's beams, then the scene's lamps.
        let mut lights = Vec::new();
        let mut gobos = Vec::new();
        for (i, screen) in desc.screens.iter().enumerate() {
            if lights.len() >= MAX_LIGHTS / 2 {
                break;
            }
            let rot = euler(screen.rotation);
            let normal = camera::transform_point(&rot, [0.0, 0.0, 1.0]);
            let normal = [normal[0], normal[1], normal[2]];
            let area = screen.width * screen.height;
            let origin = add(screen.position, scaled(normal, 0.4));
            if let Some(Some(view)) = screens.get(i) && gobos.len() < gobo::GOBO_SLOTS as usize {
                gobos.push((lights.len(), *view, screen.crop, 1.0f32));
            }
            lights.push(SpotLight {
                position: origin,
                target: add(origin, normal),
                color: [1.0; 3],
                // An LED wall of ~1,500 nits, as radiant intensity of a
                // Lambertian panel (L * A), at the sim's exposure.
                intensity: area * screen.brightness * 1.3,
                outer_angle: 1.35,
                inner_angle: 0.5,
                gobo: 0.0,
                gobo_scale: 1.0,
                softness: 4.0,
                casts_shadow: false,
            });
        }
        // The rig: every fixture's shaft goes to the beam pass (beams.rs);
        // the first few down-facing ones also light what they hit (forge
        // spots), so the floor and crowd take the pools.
        let haze_amount = if fx.haze { (fx.haze_density * 0.9).clamp(0.0, 2.5) } else { 0.12 };
        let mut shafts: Vec<Beam> = Vec::new();
        if fx.beams {
            let room = MAX_LIGHTS.saturating_sub(lights.len() + desc.lamps.len().min(4)).min(6);
            let mut pools = 0;
            for f in rig_fixtures(&fx.rig, &venue) {
                let (pan, tilt, level) = rig_aim(&fx.beam_pattern, &f, beat, time);
                if level <= 0.01 {
                    continue;
                }
                let dir = [pan.sin() * tilt.cos(), tilt.sin(), pan.cos() * tilt.cos()];
                let color = palette(&fx.beam_palette, fx.beam_color, f.k % 2 + f.group * 2);
                // Pyramid clusters: tight beams (they overlap at the lens).
                let (width, gain) = if fx.rig == "pyramid" { (0.02, 0.55) } else { (0.04, 1.0) };
                let power = 2.6 * fx.beam_brightness * level * gain;
                shafts.push(Beam {
                    apex: [f.pos[0], f.pos[1], f.pos[2], throw(f.pos, dir, 48.0)],
                    dir: [dir[0], dir[1], dir[2], width],
                    color: [color[0] * power, color[1] * power, color[2] * power, 0.09],
                    params: [0.55, 1.6, 0.0, haze_amount],
                });
                if pools < room && dir[1] < -0.3 {
                    pools += 1;
                    lights.push(SpotLight {
                        position: f.pos,
                        target: add(f.pos, dir),
                        color,
                        intensity: 2600.0 * fx.beam_brightness * level,
                        outer_angle: 0.06,
                        inner_angle: 0.025,
                        gobo: 0.0,
                        gobo_scale: 1.0,
                        softness: 1.0,
                        casts_shadow: pools <= 2,
                    });
                }
            }
        }
        // Lasers: fans and sheets of lines from each head, in the panel's
        // pattern, drawn as hair-thin beams that stay a pixel wide.
        if fx.lasers {
            for (k, (head, lip)) in venue.lasers.iter().enumerate() {
                if *lip && !fx.laser_floor {
                    continue;
                }
                let side = if k % 2 == 0 { 1.0 } else { -1.0 };
                let phase = beat * 0.25 + k as f32 * 0.31;
                let wave = (phase * std::f32::consts::TAU).sin();
                let (lines, spread, pan, tilt, on) = match fx.laser_pattern.as_str() {
                    "fan" => (13, 1.1, 0.0, -0.12 + 0.1 * wave, 1.0),
                    "sheet" => (31, 0.75, side * 0.25 * wave, -0.05 - 0.12 * (phase * 3.1).cos().abs(), 1.0),
                    "strobe" => (11, 0.9, wave * 0.4, -0.1, if beat.fract() < 0.2 { 1.0 } else { 0.0 }),
                    "sweep" => (7, 0.4, side * wave * 0.8, -0.1 - 0.1 * (phase * 3.1).cos().abs(), 1.0),
                    // Auto: the looks in turn, every eight bars.
                    _ => match (beat / 32.0).floor() as i32 % 3 {
                        0 => (13, 1.1, 0.0, -0.12 + 0.1 * wave, 1.0),
                        1 => (31, 0.75, side * 0.25 * wave, -0.08, 1.0),
                        _ => (7, 0.4, side * wave * 0.8, -0.15, 1.0),
                    },
                };
                if on <= 0.0 {
                    continue;
                }
                let tilt = if *lip { 0.08 + tilt.abs() * 0.6 } else { tilt };
                let color = palette(&fx.laser_palette, fx.laser_color, k);
                let power = 4.0 * fx.laser_brightness;
                for l in 0..lines {
                    let u = l as f32 / (lines - 1).max(1) as f32 - 0.5;
                    let p = pan + u * spread;
                    let dir = [p.sin() * tilt.cos(), tilt.sin(), p.cos() * tilt.cos()];
                    shafts.push(Beam {
                        apex: [head[0], head[1], head[2], throw(*head, dir, 55.0)],
                        dir: [dir[0], dir[1], dir[2], 0.0006],
                        color: [color[0] * power, color[1] * power, color[2] * power, 0.004],
                        params: [0.35, 0.5, 0.65, haze_amount],
                    });
                }
            }
        }
        lights.extend(desc.lamps.iter().copied());
        lights.truncate(MAX_LIGHTS);
        self.forge.projector_frusta = [None; MAX_LIGHTS];
        self.forge.set_gobos(device, encoder, &gobos);

        let satin = Material { albedo: [0.03, 0.03, 0.032], roughness: 0.4, metallic: 0.0, emissive: [0.0; 3], clearcoat: 0.3, fade: 0.0, finish: Finish::NONE };
        // Polished, sealed concrete: dark, glossy, the screens in it.
        let floor = Material { albedo: [0.05, 0.05, 0.052], roughness: 0.16, clearcoat: 1.0, finish: Finish { micro: MicroPattern::Concrete, micro_scale: 3.0, micro_strength: 0.12, ..Finish::NONE }, ..satin };
        let aluminium = Material { albedo: [0.82, 0.83, 0.85], roughness: 0.28, metallic: 1.0, clearcoat: 0.0, finish: Finish { anisotropy: 0.5, ..Finish::NONE }, ..satin };
        let prev_beat = self.prev_beat.filter(|p| (beat - p).abs() < 1.0).unwrap_or(beat);
        self.prev_beat = Some(beat);
        // The crowd moves harder with the music when asked (and a little
        // even in silence).
        let drive = if desc.crowd.audio { 0.45 + 1.3 * (desc.audio[0] * 1.4 + kick * 0.8).clamp(0.0, 1.2) } else { 1.0 };
        let dance = Some(ModelLook { mode: CROWD_MODE, p: [beat, prev_beat, desc.crowd_motion * drive, 0.0], ..ModelLook::default() });
        // Dark graphite under a lacquer: each facet catches the screens'
        // colour as a flat plane of light, so the crowd reads as a designed,
        // crystalline mass against the wall rather than as people.
        let people = Material { albedo: [0.018, 0.019, 0.022], roughness: 0.3, clearcoat: 0.7, finish: Finish::NONE, ..satin };
        let glow = Material { albedo: [0.0; 3], roughness: 0.5, emissive: [1.3, 1.45, 1.7], clearcoat: 0.0, ..satin };
        let mut draws = vec![
            MeshDraw { mesh: &venue.floor, model: IDENTITY, prev_model: IDENTITY, material: floor, casts_shadow: false, look: None, texture: None },
            MeshDraw { mesh: &venue.hard, model: IDENTITY, prev_model: IDENTITY, material: satin, casts_shadow: true, look: None, texture: None },
            MeshDraw { mesh: &venue.truss, model: IDENTITY, prev_model: IDENTITY, material: aluminium, casts_shadow: true, look: None, texture: None },
            MeshDraw { mesh: &venue.crowd, model: IDENTITY, prev_model: IDENTITY, material: people, casts_shadow: true, look: dance, texture: None },
            MeshDraw { mesh: &venue.phones, model: IDENTITY, prev_model: IDENTITY, material: glow, casts_shadow: false, look: dance, texture: None },
            MeshDraw { mesh: &venue.frames, model: IDENTITY, prev_model: IDENTITY, material: satin, casts_shadow: true, look: None, texture: None },
        ];
        for (i, screen) in desc.screens.iter().enumerate() {
            let model = place(screen.position, euler(screen.rotation), [screen.width, screen.height, 1.0]);
            let texture = screens.get(i).copied().flatten().unwrap_or(&self.black);
            draws.push(MeshDraw {
                mesh: &self.quad,
                model,
                prev_model: model,
                material: satin,
                casts_shadow: false,
                look: Some(ModelLook { mode: SCREEN_MODE, p: [screen.brightness * 3.0, 0.0, 0.0, 0.0], rim: screen.crop, ..ModelLook::default() }),
                texture: Some(texture),
            });
        }
        // LED strips: the venue's (when the panel's strips are on) and the
        // scene's own, each pixel lit by the panel's pattern on the beat.
        let mut pixels = 0;
        for (index, (a, z, color, count, venue_strip)) in venue.strips.iter().enumerate() {
            if *venue_strip && (!fx.strips || !matches!(fx.strip_layout.as_str(), "edge" | "all")) {
                continue;
            }
            let dir = camera::sub(*z, *a);
            let len = length(dir);
            let yaw = (-dir[2]).atan2(dir[0]);
            for p in 0..*count {
                if pixels >= 160 {
                    break;
                }
                pixels += 1;
                let u = (p as f32 + 0.5) / *count as f32;
                let level = strip_level(&fx.strip_pattern, u, beat, kick);
                let c = color.unwrap_or_else(|| palette(&fx.beam_palette, fx.beam_color, index + p as usize / 8));
                let e = 4.0 * fx.strip_brightness * level;
                let centre = add(*a, scaled(dir, u));
                let model = place(centre, rotation_y(yaw), [len / *count as f32 * 0.82, 0.05, 0.05]);
                draws.push(MeshDraw {
                    mesh: &self.cube,
                    model,
                    prev_model: model,
                    material: Material { albedo: [0.0; 3], roughness: 0.5, emissive: [c[0] * e, c[1] * e, c[2] * e], clearcoat: 0.0, ..satin },
                    casts_shadow: false,
                    look: None,
                    texture: None,
                });
            }
        }
        // LED layouts beyond the edges: glowing pillars with lit tops along
        // the deck's front and behind the band, and every screen outlined.
        if fx.strips && matches!(fx.strip_layout.as_str(), "pillars" | "all") {
            let rows = [(venue.deck_front - 0.7, 10usize, 2.0f32), (venue.back_z + 1.6, 8, 2.8)];
            for (row, (z, count, tall)) in rows.into_iter().enumerate() {
                for k in 0..count {
                    let u = (k as f32 + 0.5) / count as f32 - 0.5;
                    let x = u * venue.stage_width * 0.88;
                    let level = strip_level(&fx.strip_pattern, (k as f32 + 0.5) / count as f32, beat, kick);
                    let c = palette(&fx.beam_palette, fx.beam_color, k + row);
                    let e = 3.5 * fx.strip_brightness * level;
                    let base = [x, venue.deck_top, z];
                    let tube = place(add(base, [0.0, tall * 0.5, 0.0]), IDENTITY, [0.08, tall, 0.08]);
                    let ball = place(add(base, [0.0, tall + 0.08, 0.0]), IDENTITY, [0.22, 0.22, 0.22]);
                    let glow = Material { albedo: [0.0; 3], roughness: 0.5, emissive: [c[0] * e, c[1] * e, c[2] * e], clearcoat: 0.0, ..satin };
                    draws.push(MeshDraw { mesh: &self.cube, model: tube, prev_model: tube, material: glow, casts_shadow: false, look: None, texture: None });
                    let hot = Material { emissive: [c[0] * e * 1.6, c[1] * e * 1.6, c[2] * e * 1.6], ..glow };
                    draws.push(MeshDraw { mesh: &self.ball, model: ball, prev_model: ball, material: hot, casts_shadow: false, look: None, texture: None });
                }
            }
        }
        if fx.strips && matches!(fx.strip_layout.as_str(), "outline" | "all") {
            for (i, screen) in desc.screens.iter().enumerate() {
                let rot = euler(screen.rotation);
                let (hw, hh) = (screen.width * 0.5 + 0.12, screen.height * 0.5 + 0.12);
                let level = strip_level(&fx.strip_pattern, i as f32 * 0.17, beat, kick);
                let c = palette(&fx.beam_palette, fx.beam_color, i);
                let e = 4.0 * fx.strip_brightness * level;
                for (centre, size) in [([0.0, hh, 0.02], [hw * 2.0, 0.06, 0.06]), ([0.0, -hh, 0.02], [hw * 2.0, 0.06, 0.06]), ([hw, 0.0, 0.02], [0.06, hh * 2.0, 0.06]), ([-hw, 0.0, 0.02], [0.06, hh * 2.0, 0.06])] {
                    let model = mul(&translation(screen.position), &mul(&rot, &place(centre, IDENTITY, size)));
                    draws.push(MeshDraw {
                        mesh: &self.cube,
                        model,
                        prev_model: model,
                        material: Material { albedo: [0.0; 3], roughness: 0.5, emissive: [c[0] * e, c[1] * e, c[2] * e], clearcoat: 0.0, ..satin },
                        casts_shadow: false,
                        look: None,
                        texture: None,
                    });
                }
            }
        }
        draws.retain(|d| d.mesh.index_count > 0);
        let h = if fx.haze { (fx.haze_density * 0.2).clamp(0.0, 1.0) } else { 0.0 };
        let scene = ForgeScene {
            camera,
            prev_camera,
            lights,
            fog: FogSettings { density: 0.011 * h, height_falloff: 0.03, anisotropy: 0.6, noise: 0.55, albedo: [0.92, 0.93, 0.95], ambient: 0.04, ground: 0.0, far: 120.0 },
            optics: OpticsSettings { render_scale: STAGE_RENDER_SCALE, ..Self::optics(desc.exposure) },
            ambient: Ambient { sky: [0.0008, 0.0009, 0.0013], ground: [0.0004, 0.0004, 0.0004], strips: 0.03 },
            meshes: draws,
            particles: None,
            swarm: None,
            particle_systems: Vec::new(),
            fields: Vec::new(),
            splats: Vec::new(),
            time,
        };
        // The forge's stages, with the beams added into the HDR scene
        // after its haze and before its lens.
        let frame = self.forge.prepare(device, queue, &scene);
        self.forge.encode_surfaces(encoder, &frame);
        if scene.optics.taa || scene.optics.shutter > 0.0 {
            self.forge.geometry.snapshot(device, encoder, &scene.meshes);
        }
        self.forge.encode_fog(device, encoder, &frame);
        drop(frame);
        self.beam_pass.encode(device, queue, encoder, &self.forge, &shafts);
        self.forge.encode_optics(device, encoder, &self.output_view);
        drop(scene);
        self.venue = Some(venue);
    }
}

fn to_f32(m: &[[f64; 4]; 4]) -> Mat4 {
    m.map(|c| c.map(|x| x as f32))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn surfaces_parse_the_six_finishes_and_keep_unknown_as_original() {
        assert_eq!(Surface::parse("White Plaster"), Surface::Original);
        assert_eq!(Surface::parse("plaster"), Surface::Plaster);
        assert_eq!(Surface::parse("limestone"), Surface::Limestone);
        assert_eq!(Surface::parse("brick"), Surface::Brick);
        assert_eq!(Surface::parse("raw-concrete"), Surface::Concrete);
        assert_eq!(Surface::parse("brushed-steel"), Surface::Steel);
        assert_eq!(Surface::parse("glass"), Surface::Glass);
        let steel = Surface::Steel.material([0.0; 3], 0.5);
        assert_eq!(steel.metallic, 1.0);
        assert!(Surface::Glass.material([1.0; 3], 1.0).clearcoat > 0.9, "glass reflects under a lacquer");
        assert!(Surface::Brick.material([1.0; 3], 0.0).albedo[0] < 0.3, "brick absorbs");
    }

    fn projector(throw: f32, shift_y: f32, lumens: f32) -> Projector {
        // 16:9 image, throw ratio = distance / width.
        let (near, far) = (0.1, 100.0);
        let half_w = 0.5 / throw * near;
        let half_h = half_w * 9.0 / 16.0;
        let (b, t) = (-half_h + shift_y * 2.0 * half_h, half_h + shift_y * 2.0 * half_h);
        let (l, r) = (-half_w, half_w);
        // wgpu-depth off-axis frustum.
        let proj = [
            [2.0 * near / (r - l), 0.0, 0.0, 0.0],
            [0.0, 2.0 * near / (t - b), 0.0, 0.0],
            [(r + l) / (r - l), (t + b) / (t - b), far / (near - far), -1.0],
            [0.0, 0.0, far * near / (near - far), 0.0],
        ];
        let view = camera::look_at([0.0, 2.0, 15.0], [0.0, 2.0, 0.0], [0.0, 1.0, 0.0]);
        Projector { position: [0.0, 2.0, 15.0], view_proj: mul(&proj, &view), crop: [0.0, 0.0, 1.0, 1.0], lumens }
    }

    #[test]
    fn projector_light_takes_its_frustum_axis_and_spreads_lumens_over_the_solid_angle() {
        let p = projector(1.5, 0.0, 20_000.0);
        let light = p.light();
        let axis = camera::normalize(camera::sub(light.target, light.position));
        assert!((axis[2] + 1.0).abs() < 1e-3, "aims down -z: {axis:?}");
        // 1.5 throw: half widths 1/3 and 0.1875: solid angle ~0.237 sr.
        let omega = 20_000.0 * LUMEN_SCALE / light.intensity;
        assert!((omega - 0.237).abs() < 0.01, "solid angle {omega}");
        // The cone holds the corners: atan(hypot(1/3, 0.1875)) ~ 0.366.
        assert!(light.outer_angle > 0.36 && light.outer_angle < 0.42, "{}", light.outer_angle);
        // Twice the throw: about a quarter of the solid angle (exactly so only
        // as the frustum narrows), so close to four times the intensity.
        let long = projector(3.0, 0.0, 20_000.0).light();
        let ratio = long.intensity / light.intensity;
        assert!((3.6..4.0).contains(&ratio), "{ratio}");
        // Lens shift tilts the beam's centre up.
        let shifted = projector(1.5, 0.5, 20_000.0).light();
        assert!(shifted.target[1] > shifted.position[1]);
    }

    #[test]
    fn map_look_reads_per_object_finishes_and_projector_lumens() {
        let look = MapLook::parse(&serde_json::json!({
            "camera": { "position": [0, 2, 10], "target": [0, 2, 0], "fov": 50 },
            "beams": true, "surface": "limestone",
            "objects": [{ "id": "floor", "surface": "concrete" }, { "id": "o1", "color": "#ff0000" }, { "surface": "brick" }],
            "projectors": [{ "lumens": 30000 }, { "enabled": false }]
        }), 16.0 / 9.0);
        assert!(look.beams);
        assert_eq!(look.objects["floor"].0, Surface::Concrete);
        assert_eq!(look.objects["o1"].0, Surface::Limestone);
        assert!((look.objects["o1"].1[0] - 1.0).abs() < 1e-4 && look.objects["o1"].1[1] == 0.0);
        assert_eq!(look.objects.len(), 2, "an object without an id is skipped");
        assert_eq!(look.projectors, vec![(30_000.0, true), (DEFAULT_LUMENS, false)]);
        let fov = look.camera.fov_y(16.0 / 9.0).to_degrees();
        assert!((fov - 50.0).abs() < 0.1, "viewer fov {fov}");
    }

    #[test]
    fn stage_desc_finds_screens_in_the_tree_and_falls_back_to_the_venue_wall() {
        let scene = serde_json::json!({ "venue": "club", "nodes": [
            { "type": "group", "children": [{ "type": "led-screen", "position": [0, 5, -20], "width": 10, "height": 5, "source": "master" }] },
            { "type": "led-screen", "visible": false, "position": [9, 5, -20] },
            { "type": "spot-light", "position": [0, 8, 0], "color": "#ffffff" }
        ]});
        let desc = StageDesc::parse(&scene, &serde_json::json!({ "lens": "artist" }));
        assert_eq!(desc.screens.len(), 1);
        assert_eq!(desc.lamps.len(), 1);
        assert_eq!(desc.lens, StageLens::Artist);
        assert_eq!(desc.beat, None, "no beat: the core's clock");
        assert_eq!(desc.crowd_motion, 1.0);
        let pinned = StageDesc::parse(&scene, &serde_json::json!({ "beat": 3.5, "crowdMotion": 0 }));
        assert_eq!((pinned.beat, pinned.crowd_motion), (Some(3.5), 0.0));
        let empty = StageDesc::parse(&serde_json::json!({ "venue": "club" }), &Value::Null);
        assert_eq!(empty.screens[0].width, 16.0);
    }
}
