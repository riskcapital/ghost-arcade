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
}

impl Builder {
    fn vertex(&mut self, m: &Mat4, p: Vec3, n: Vec3, uv: [f32; 2]) -> u32 {
        let w = camera::transform_point(m, p);
        let wn = [
            m[0][0] * n[0] + m[1][0] * n[1] + m[2][0] * n[2],
            m[0][1] * n[0] + m[1][1] * n[1] + m[2][1] * n[2],
            m[0][2] * n[0] + m[1][2] * n[1] + m[2][2] * n[2],
        ];
        self.v.push(Vertex { position: [w[0], w[1], w[2]], uv: pack_half2(uv[0], uv[1]), normal: camera::normalize(wn), color: 0 });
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
            self.v.push(Vertex { position: p, uv: 0, normal: n, color: self.tag });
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
        for key in ["nodes", "elements", "children", "screens"] {
            collect_screens(scene.get(key), &mut screens, &mut lamps);
        }
        if screens.is_empty() {
            let (centre, width, height) = venue_wall(&venue);
            screens.push(Screen { position: centre, rotation: [0.0; 3], width, height, brightness: 1.0, source: None });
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
            crowd_motion: num(look, "crowdMotion", 0.0, 2.0, 1.0),
        }
    }

    /// The main wall: the widest screen.
    fn main_wall(&self) -> &Screen {
        self.screens.iter().max_by(|a, b| a.width.total_cmp(&b.width)).expect("a stage always has a screen")
    }
}

/// The venue's static geometry, built once per venue and wall.
struct Venue {
    key: (String, [i32; 4]),
    /// Deck, risers, DJ riser, walls: dark satin (one mesh).
    hard: GpuMesh,
    /// The polished floor, house to stage.
    floor: GpuMesh,
    /// Box truss: chords, ladders and towers (brushed aluminium).
    truss: GpuMesh,
    /// The audience: faceted figures, and the phones some hold up.
    crowd: GpuMesh,
    phones: GpuMesh,
    /// Screen frames (black boxes behind the faces).
    frames: GpuMesh,
    deck_top: f32,
    deck_front: f32,
    truss_height: f32,
    stage_width: f32,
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

/// One abstract figure at `base` (feet), seeded by `n`, after faceted
/// low-poly mannequins: two legs, a torso lofted through hips, waist,
/// chest and shoulders, a jittered head, and arms in one of four poses
/// (down, a hand on the hip, one up, both up), some holding a phone that
/// glows back at the house (into `phones`). Flat shaded, deliberately
/// coarse and a little irregular: about 180 facets.
fn figure(b: &mut Builder, phones: &mut Builder, base: Vec3, n: u32) {
    let tall = 1.55 + hash(n * 5) * 0.35;
    let broad = 0.85 + hash(n * 23) * 0.35;
    let yaw = (hash(n * 11) - 0.5) * 0.9;
    let lean = (hash(n * 29) - 0.5) * 0.1;
    let m = mul(&translation(base), &mul(&rotation_y(yaw), &rotation_z(lean)));
    let h = |f: f32| f * tall;
    let wob = 0.012;
    // Motion tag: this figure's seed (1..255) in the red byte.
    let seed = 1 + (hash(n * 53) * 254.0) as u32;
    b.tag = seed;
    phones.tag = seed | 0xff << 16;
    // Legs, a little apart, one sometimes forward.
    let stance = 0.07 + hash(n * 41) * 0.05;
    for (i, side) in [-1.0f32, 1.0].into_iter().enumerate() {
        let step = if hash(n * 43 + i as u32) > 0.7 { -0.08 } else { 0.0 };
        loft(b, &m, &[
            ([side * stance, 0.0, step], 0.04, 0.06),
            ([side * stance * 0.9, h(0.27), step * 0.5], 0.05, 0.055),
            ([side * 0.085 * broad, h(0.5), 0.0], 0.085 * broad, 0.08),
        ], 5, wob, n * 101 + i as u32);
    }
    // Torso to the neck.
    loft(b, &m, &[
        ([0.0, h(0.47), 0.0], 0.17 * broad, 0.1),
        ([0.0, h(0.6), 0.0], 0.14 * broad, 0.09),
        ([0.0, h(0.71), -0.01], 0.18 * broad, 0.11),
        ([0.0, h(0.79), 0.0], 0.21 * broad, 0.1),
        ([0.0, h(0.85), -0.01], 0.055, 0.05),
    ], 6, wob, n * 211);
    head(b, &m, [0.0, h(0.92), -0.01], n * 17 + 5);
    // Arms.
    let pose = hash(n * 13);
    for (i, side) in [-1.0f32, 1.0].into_iter().enumerate() {
        let up = (pose > 0.97) || (pose > 0.9 && i == 0);
        let hip = !up && pose > 0.75 && i == 1;
        let shoulder = [side * 0.19 * broad, h(0.79), 0.0];
        let (elbow, hand) = if up {
            ([side * 0.27, h(0.97), 0.02], [side * (0.2 + hash(n * 19 + i as u32) * 0.15), h(1.2), (hash(n * 31) - 0.5) * 0.15])
        } else if hip {
            ([side * 0.34 * broad, h(0.62), 0.06], [side * 0.17 * broad, h(0.52), 0.0])
        } else {
            ([side * 0.25 * broad, h(0.6), 0.03], [side * 0.24 * broad, h(0.43), -0.02 + hash(n * 47 + i as u32) * 0.06])
        };
        b.tag = if up { seed | 0xff << 16 } else { seed };
        loft(b, &m, &[(shoulder, 0.05, 0.05), (elbow, 0.04, 0.04), (hand, 0.014, 0.014)], 4, wob * 0.6, n * 307 + i as u32);
        b.tag = seed;
        // A phone in a raised hand, filming the stage: its screen faces its
        // owner, so the house sees a scatter of small lights.
        if up && hash(n * 37 + i as u32) > 0.4 {
            let (pw, ph) = (0.035, 0.07);
            let quad = [add(hand, [-pw, -ph, 0.02]), add(hand, [pw, -ph, 0.02]), add(hand, [pw, ph, 0.02]), add(hand, [-pw, ph, 0.02])];
            phones.facet(&m, quad[0], quad[1], quad[2]);
            phones.facet(&m, quad[0], quad[2], quad[3]);
        }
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
        hard.cube(&place([0.0, deck_top + 1.4, cz + 1.4], IDENTITY, [2.6, 1.0, 0.9]));
        // The room: back wall, side walls and a far house wall.
        let room_w = stage_width * 2.6;
        let room_far = deck_front + 46.0;
        let room_h = truss_height + 8.0;
        hard.cube(&place([0.0, room_h * 0.5, deck_back - 3.0], IDENTITY, [room_w, room_h, 0.6]));
        for x in [-0.5f32, 0.5] {
            hard.cube(&place([x * room_w, room_h * 0.5, (deck_back + room_far) * 0.5], IDENTITY, [0.6, room_h, room_far - deck_back + 6.0]));
        }
        hard.cube(&place([0.0, room_h * 0.5, room_far], IDENTITY, [room_w, room_h, 0.6]));
        // Delay towers and a FOH riser in the house.
        hard.cube(&place([0.0, 0.5, deck_front + 30.0], IDENTITY, [7.0, 1.0, 4.0]));
        hard.cube(&place([0.0, 1.5, deck_front + 30.0], IDENTITY, [5.0, 1.0, 1.2]));

        let mut floor = Builder::default();
        floor.cube(&place([0.0, -0.05, (deck_back + room_far) * 0.5], IDENTITY, [room_w, 0.1, room_far - deck_back + 6.0]));

        // Box truss: four chords per span with cross lacing, two towers.
        let mut truss = Builder::default();
        let chord = 0.05;
        let size = 0.52;
        let span = |b: &mut Builder, a: Vec3, z: Vec3| {
            let len = length(camera::sub(z, a));
            let dir = camera::normalize(camera::sub(z, a));
            // Orient the cylinder's y onto the span.
            let rot = if dir[1].abs() > 0.9 { IDENTITY } else { rotation_z(std::f32::consts::FRAC_PI_2) };
            for (dy, dz) in [(-0.5f32, -0.5f32), (0.5, -0.5), (0.5, 0.5), (-0.5, 0.5)] {
                let off = if dir[1].abs() > 0.9 { [dy * size, 0.0, dz * size] } else { [0.0, dy * size, dz * size] };
                let mid = add(scaled(add(a, z), 0.5), off);
                b.cylinder(&place(mid, rot, [chord * 2.0, len, chord * 2.0]), 10);
            }
            // Lacing every half metre.
            let steps = (len / 0.5) as i32;
            for k in 0..=steps {
                let p = add(a, scaled(dir, k as f32 * 0.5));
                let lace = if dir[1].abs() > 0.9 { [size, 0.03, 0.03] } else { [0.03, size, 0.03] };
                b.cube(&place(add(p, if dir[1].abs() > 0.9 { [0.0, 0.0, size * 0.5] } else { [0.0, 0.0, size * 0.5] }), IDENTITY, lace));
                b.cube(&place(add(p, [0.0, 0.0, -size * 0.5]), IDENTITY, lace));
            }
        };
        let half = stage_width * 0.5;
        let front_z = deck_front - 1.5;
        span(&mut truss, [-half, truss_height, front_z], [half, truss_height, front_z]);
        span(&mut truss, [-half, truss_height, wall_z + 2.0], [half, truss_height, wall_z + 2.0]);
        for x in [-half, half] {
            span(&mut truss, [x, deck_top, front_z], [x, truss_height, front_z]);
            span(&mut truss, [x, deck_top, wall_z + 2.0], [x, truss_height, wall_z + 2.0]);
        }

        // The audience: abstract faceted figures (figure() below), packed
        // denser near the barrier, a centre aisle, some arms and phones up.
        let mut crowd = Builder::default();
        let mut phones = Builder::default();
        let mut n = 0u32;
        let rows = 24;
        for r in 0..rows {
            let z = deck_front + 3.0 + r as f32 * 0.85;
            let width = (stage_width * 0.6 + r as f32 * 0.6).min(room_w - 4.0);
            let count = (width / 0.62) as i32;
            for c in 0..count {
                n += 1;
                if hash(n * 7 + 3) < 0.06 + r as f32 * 0.012 {
                    continue;
                }
                let x = -width * 0.5 + (c as f32 + 0.5 + (hash(n) - 0.5) * 0.6) * width / count as f32;
                if x.abs() < 1.3 {
                    continue;
                }
                let z = z + (hash(n * 3) - 0.5) * 0.45;
                figure(&mut crowd, &mut phones, [x, 0.0, z], n);
            }
        }

        let mut frames = Builder::default();
        for screen in &desc.screens {
            let rot = euler(screen.rotation);
            let back = camera::transform_point(&rot, [0.0, 0.0, -0.12]);
            frames.cube(&place(add(screen.position, [back[0], back[1], back[2]]), rot, [screen.width + 0.2, screen.height + 0.2, 0.2]));
        }

        let key_wall = [wall.position[0], wall.position[1], wall.position[2], wall.width].map(|x| (x * 100.0) as i32);
        Self {
            key: (desc.venue.clone(), key_wall),
            hard: hard.build(device),
            floor: floor.build(device),
            truss: truss.build(device),
            crowd: crowd.build(device),
            phones: phones.build(device),
            frames: frames.build(device),
            deck_top,
            deck_front,
            truss_height,
            stage_width,
        }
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
        Self { forge, width: width.max(16), height: height.max(16), output, output_view, meshes: HashMap::new(), quad: quad.build(device), venue: None, prev_camera: None, prev_beat: None, black }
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

    fn take_prev(&mut self, cam: Camera) -> Camera {
        let prev = self.prev_camera.filter(|p| p.position == cam.position && p.target == cam.target).unwrap_or(cam);
        if prev != cam || self.prev_camera.is_none() {
            // A cut: the temporal history is somewhere else.
            if self.prev_camera.is_some_and(|p| length(camera::sub(p.position, cam.position)) > 2.0) {
                self.forge.reset_history();
            }
        }
        self.prev_camera = Some(cam);
        prev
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
        let wall = desc.main_wall();
        let key_wall = [wall.position[0], wall.position[1], wall.position[2], wall.width].map(|x| (x * 100.0) as i32);
        if self.venue.as_ref().is_none_or(|v| v.key != (desc.venue.clone(), key_wall)) {
            self.venue = Some(Venue::build(device, desc));
        }
        let venue = self.venue.take().expect("venue built above");
        // The venue's many lights and its haze: shaded at a lower internal
        // resolution, then resolved to full size by the temporal AA.
        self.forge.set_render_scale(device, STAGE_RENDER_SCALE);
        let camera = self.stage_camera(desc, &venue, time);
        let prev_camera = self.take_prev(camera);

        // Lights: each screen throws its picture forward (first, so they
        // take the gobo slots), then the rig's beams, then the scene's lamps.
        let mut lights = Vec::new();
        let mut gobos = Vec::new();
        for (i, screen) in desc.screens.iter().enumerate() {
            if lights.len() >= MAX_LIGHTS {
                break;
            }
            let rot = euler(screen.rotation);
            let normal = camera::transform_point(&rot, [0.0, 0.0, 1.0]);
            let normal = [normal[0], normal[1], normal[2]];
            let area = screen.width * screen.height;
            let origin = add(screen.position, scaled(normal, 0.4));
            if let Some(Some(view)) = screens.get(i) && gobos.len() < gobo::GOBO_SLOTS as usize {
                gobos.push((lights.len(), *view, [0.0, 0.0, 1.0, 1.0], 1.0f32));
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
        let beams = (desc.haze * 8.0).round() as usize;
        let colors = [[0.25, 0.45, 1.0], [1.0, 0.25, 0.55], [0.3, 1.0, 0.85], [1.0, 0.7, 0.3]];
        for k in 0..beams.min(MAX_LIGHTS.saturating_sub(lights.len() + desc.lamps.len().min(4))) {
            let x = (k as f32 / (beams.max(2) - 1) as f32 - 0.5) * venue.stage_width * 0.9;
            let sweep = (time * 0.35 + k as f32 * 0.8).sin() * 4.0;
            let position = [x, venue.truss_height - 0.5, venue.deck_front - 1.5];
            lights.push(SpotLight {
                position,
                target: [x * 0.4 + sweep, 0.0, venue.deck_front + 10.0 + (k % 3) as f32 * 4.0],
                color: colors[k % colors.len()],
                intensity: 4200.0,
                outer_angle: 0.055,
                inner_angle: 0.02,
                gobo: 0.0,
                gobo_scale: 1.0,
                softness: 1.0,
                casts_shadow: k < 2,
            });
        }
        lights.extend(desc.lamps.iter().copied());
        lights.truncate(MAX_LIGHTS);
        self.forge.projector_frusta = [None; MAX_LIGHTS];
        self.forge.set_gobos(device, encoder, &gobos);

        let satin = Material { albedo: [0.03, 0.03, 0.032], roughness: 0.4, metallic: 0.0, emissive: [0.0; 3], clearcoat: 0.3, fade: 0.0, finish: Finish::NONE };
        // Polished, sealed concrete: dark, glossy, the screens in it.
        let floor = Material { albedo: [0.05, 0.05, 0.052], roughness: 0.16, clearcoat: 1.0, finish: Finish { micro: MicroPattern::Concrete, micro_scale: 3.0, micro_strength: 0.12, ..Finish::NONE }, ..satin };
        let aluminium = Material { albedo: [0.82, 0.83, 0.85], roughness: 0.28, metallic: 1.0, clearcoat: 0.0, finish: Finish { anisotropy: 0.5, ..Finish::NONE }, ..satin };
        let beat = desc.beat.unwrap_or(time * 124.0 / 60.0);
        let prev_beat = self.prev_beat.filter(|p| (beat - p).abs() < 1.0).unwrap_or(beat);
        self.prev_beat = Some(beat);
        let dance = Some(ModelLook { mode: CROWD_MODE, p: [beat, prev_beat, desc.crowd_motion, 0.0], ..ModelLook::default() });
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
                look: Some(ModelLook { mode: SCREEN_MODE, p: [screen.brightness * 3.0, 0.0, 0.0, 0.0], ..ModelLook::default() }),
                texture: Some(texture),
            });
        }
        let h = desc.haze;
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
            splats: Vec::new(),
            time,
        };
        self.forge.render(device, queue, encoder, &scene, &self.output_view);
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
