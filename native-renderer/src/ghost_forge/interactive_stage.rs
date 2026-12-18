//! Apparition Interactive Stage (`kind: "interactive"`): the Interactive
//! Studio's world (mapped outlines on a wall, or a scanned room's faces) as
//! beveled colliders in the shared forge frame, with orbs that bounce off
//! them, theatrical light, haze and lens.
//!
//! The world is the Studio's own (`worldGeometry.ts`): faces, each a flat
//! outline on a plane with a solid behind it, which way is down, the plane
//! behind or under everything, and for the wall the floor ledge and the
//! front pane. Each face becomes a beveled prism (chamfered front edges, so
//! the rim light draws a line along every ledge); the orbs collide with the
//! exact same prisms on the GPU (`interactive_stage.wgsl`, the maths of the
//! Studio's `cs_balls_step`) and are skinned into forge meshes, so they
//! land in the G-buffer, cast shadows and pick up SSR like any surface.
//!
//! Two looks: `sculpture` shades the faces with a material preset in a
//! studio environment; `realObjects` makes every surface a black catcher
//! (no ambient, no environment) that shows only the light and shadow falling
//! on it, for projection onto the real objects.
//!
//! `scene` expands the app's `interactiveStage` description into a whole
//! forge scene (fog, optics, ambient, the dust), so the look's defaults live
//! here and the app sends only the world and its choices.

use serde_json::{json, Value};

use super::camera::{Camera, Vec3, cross, dot, normalize, sub};
use super::gbuffer::{GpuMesh, Material, MeshDraw, Vertex, VERTEX_BYTES};
use super::kinetic::AudioMotion;
use super::SpotLight;

const SHADER: &str = include_str!("interactive_stage.wgsl");
pub(crate) const MAX_FACES: usize = 64;
pub(crate) const MAX_POINTS: usize = 64;
pub(crate) const MAX_ORBS: u32 = 1024;
/// Grains the swarm holds at most.
pub(crate) const MAX_SWARM: u32 = 16_384;
const SUBSTEPS: u32 = 4;
/// Wet marks kept at once (a ring), and vertices per mark (centre + rim).
const STAMPS: u32 = 1536;
const STAMP_VERTS: u32 = 13;
/// Touches the orbs feel at once.
pub(crate) const MAX_TOUCHES: usize = 8;
/// Shell sphere: rings x segments (smooth enough for a mirror at 1080p).
const RINGS: u32 = 20;
const SEGMENTS: u32 = 32;
/// Small orbs (snow, sand, marbles under 7 cm): a lighter shell, a sixth of the triangles.
const RINGS_LO: u32 = 8;
const SEGMENTS_LO: u32 = 12;
const SMALL_ORB: f32 = 0.07;
/// Band ring: segments around x tube sides.
const BAND_SEGMENTS: u32 = 40;
const BAND_SIDES: u32 = 4;
/// The wall relief's height (relief.ts `WALL_HEIGHT`).
pub(crate) const WALL_HEIGHT: f32 = 4.0;
/// How far the wall world is lifted when drawn: its foot clear of the
/// forge's ground (fog height, floor occlusion). Physics stays in the
/// Studio's own frame.
const WALL_LIFT: f32 = WALL_HEIGHT * 0.5 + 0.6;
/// The rig's own key, as a direction: about 49 degrees left of straight
/// up, 11 degrees off the wall, 2.31 reaches out (`Settings::rig`).
const KEY_AZIMUTH: f32 = -48.6;
const KEY_ELEVATION: f32 = 11.2;
const KEY_REACH: f32 = 2.311;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Surface {
    Obsidian,
    Limestone,
    Chrome,
    Brass,
    CrystalGlass,
    Alabaster,
    /// A real object in front of the projector: black, shows only light.
    RealObject,
}

impl Surface {
    pub(crate) fn parse(name: &str) -> Self {
        match name.trim().to_ascii_lowercase().replace(['_', ' '], "-").as_str() {
            "obsidian" | "basalt" => Self::Obsidian,
            "chrome" | "mirror" => Self::Chrome,
            "brass" | "gold" => Self::Brass,
            "crystal-glass" | "crystal" | "glass" => Self::CrystalGlass,
            "alabaster" | "porcelain" => Self::Alabaster,
            "real-object" | "light" | "catcher" => Self::RealObject,
            // The Studio's legacy finishes: stone, matte, neon, ink.
            "matte" | "ink" => Self::Obsidian,
            _ => Self::Limestone,
        }
    }

    pub(crate) fn material(self) -> Material {
        use super::gbuffer::{Finish, MicroPattern};
        let base = Material { albedo: [0.5; 3], roughness: 0.5, metallic: 0.0, emissive: [0.0; 3], clearcoat: 0.0, fade: 0.0, finish: Finish::NONE };
        match self {
            Self::Obsidian => Material {
                albedo: [0.006, 0.006, 0.007], roughness: 0.04, clearcoat: 1.0, ..base
            },
            Self::Limestone => Material {
                albedo: [0.58, 0.54, 0.47], roughness: 0.8,
                finish: Finish { micro: MicroPattern::Stone, micro_scale: 22.0, micro_strength: 0.55, sss: 0.08, ..Finish::NONE }, ..base
            },
            Self::Chrome => Material { albedo: [0.9, 0.91, 0.93], roughness: 0.05, metallic: 1.0, ..base },
            Self::Brass => Material {
                albedo: [0.93, 0.64, 0.3], roughness: 0.24, metallic: 1.0, clearcoat: 0.2,
                finish: Finish { anisotropy: 0.75, micro: MicroPattern::Brushed, micro_scale: 60.0, micro_strength: 0.35, ..Finish::NONE }, ..base
            },
            Self::CrystalGlass => Material {
                albedo: [0.018, 0.022, 0.028], roughness: 0.04, clearcoat: 1.0,
                finish: Finish { iridescence: 0.22, film_thickness_nm: 540.0, film_ior: 1.52, micro: MicroPattern::Frost, micro_scale: 30.0, micro_strength: 0.12, ..Finish::NONE }, ..base
            },
            Self::Alabaster => Material {
                albedo: [0.86, 0.82, 0.76], roughness: 0.42, clearcoat: 0.3,
                finish: Finish { sss: 0.85, sss_color: [1.0, 0.76, 0.58], attenuation: 6.0, ..Finish::NONE }, ..base
            },
            Self::RealObject => Material { albedo: [0.62; 3], roughness: 0.95, finish: Finish { catcher: true, ..Finish::NONE }, ..base },
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum OrbFinish {
    Mercury,
    Crystal,
    Obsidian,
    Emissive,
    SoapFilm,
    /// Soft white, lit by the rig: snow and sand that settle and pile.
    Snow,
}

impl OrbFinish {
    pub(crate) fn parse(name: &str) -> Self {
        match name.trim().to_ascii_lowercase().replace(['_', ' '], "-").as_str() {
            "crystal" | "glass" => Self::Crystal,
            "obsidian" | "volcanic" => Self::Obsidian,
            "emissive" | "filament" | "filaments" | "neon" => Self::Emissive,
            "soap" | "soap-film" | "oil" | "iridescent" => Self::SoapFilm,
            "snow" | "powder" => Self::Snow,
            _ => Self::Mercury,
        }
    }

    /// The shell, and the band about it (none: no band).
    pub(crate) fn materials(self, glow: Vec3) -> (Material, Option<Material>) {
        use super::gbuffer::Finish;
        let base = Material { albedo: [0.5; 3], roughness: 0.5, metallic: 0.0, emissive: [0.0; 3], clearcoat: 0.0, fade: 0.0, finish: Finish::NONE };
        match self {
            Self::Mercury => (Material { albedo: [0.9, 0.91, 0.93], roughness: 0.03, metallic: 1.0, ..base }, None),
            Self::Crystal => (Material {
                albedo: [0.02, 0.024, 0.03], roughness: 0.03, clearcoat: 1.0,
                finish: Finish { iridescence: 0.35, film_thickness_nm: 620.0, film_ior: 1.6, ..Finish::NONE }, ..base
            }, None),
            Self::Obsidian => (
                Material { albedo: [0.014, 0.013, 0.012], roughness: 0.3, clearcoat: 0.8, ..base },
                Some(Material { albedo: [0.05, 0.02, 0.01], roughness: 0.6, emissive: [3.2, 0.9, 0.18], ..base }),
            ),
            Self::Emissive => (
                Material { albedo: [0.08, 0.085, 0.09], roughness: 0.22, metallic: 1.0, ..base },
                Some(Material { albedo: [0.02; 3], roughness: 0.4, emissive: glow, ..base }),
            ),
            Self::SoapFilm => (Material {
                albedo: [0.03, 0.03, 0.035], roughness: 0.04, clearcoat: 1.0,
                finish: Finish { iridescence: 1.0, film_thickness_nm: 420.0, film_ior: 1.33, ..Finish::NONE }, ..base
            }, None),
            // Powder: matte, a little light through it, a faint glow of its own (`glow` tints it: sand).
            Self::Snow => (Material {
                albedo: glow.map(|c| (0.55 + 0.4 * c.min(1.0)).min(0.96)), roughness: 0.9,
                emissive: glow.map(|c| 0.03 * c.min(1.0)),
                finish: Finish { sss: 0.5, sss_color: [0.92, 0.95, 1.0], ..Finish::NONE }, ..base
            }, None),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Look {
    /// Shaded Sculpture: the faces in their material, a studio around them.
    Sculpture,
    /// Real Objects: every surface a black catcher of light and shadow.
    RealObjects,
}

/// A face of the world: an outline on a plane with a solid `depth` behind it.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Face {
    pub(crate) origin: Vec3,
    pub(crate) u: Vec3,
    pub(crate) v: Vec3,
    pub(crate) points: Vec<[f32; 2]>,
    pub(crate) depth: f32,
    pub(crate) surface: Option<Surface>,
}

impl Face {
    pub(crate) fn n(&self) -> Vec3 {
        normalize(cross(self.u, self.v))
    }
    fn at(&self, p: [f32; 2], z: f32) -> Vec3 {
        let n = self.n();
        std::array::from_fn(|k| self.origin[k] + self.u[k] * p[0] + self.v[k] * p[1] + n[k] * z)
    }
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Orbs {
    pub(crate) count: u32,
    pub(crate) radius: f32,
    pub(crate) variety: f32,
    pub(crate) bounce: f32,
    pub(crate) friction: f32,
    pub(crate) finish: OrbFinish,
    /// Snow: what melts it away (then it falls afresh): 1 the beat, 2 a touch, 3 either, 0 never.
    pub(crate) melt: u8,
    pub(crate) glow: Vec3,
    /// Seconds an orb lives before it shrinks out and falls in again (0: forever).
    pub(crate) lifetime: f32,
    /// Share of hero orbs, a little over twice the size.
    pub(crate) hero: f32,
    /// Spawn box: centre and half extent (Studio frame).
    pub(crate) spawn: (Vec3, Vec3),
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Settings {
    pub(crate) look: Look,
    pub(crate) surface: Surface,
    pub(crate) wall_surface: Surface,
    pub(crate) faces: Vec<Face>,
    /// `true`: the wall relief (wall plane, floor ledge, front pane).
    pub(crate) wall: bool,
    pub(crate) aspect: f32,
    pub(crate) bevel: f32,
    pub(crate) down: Vec3,
    pub(crate) gravity: f32,
    pub(crate) plane: Option<(Vec3, f32)>,
    pub(crate) pane: f32,
    pub(crate) floor: Option<(f32, f32)>,
    pub(crate) center: Vec3,
    pub(crate) radius: f32,
    /// The projector the output is seen from: position, target, vertical fov (degrees).
    pub(crate) eye: (Vec3, Vec3, f32),
    pub(crate) f_stop: f32,
    pub(crate) orbs: Orbs,
    /// Key, rim and practical power (0..), the practical's procedural gobo (0..1).
    pub(crate) key: f32,
    /// Key and rim colours (linear rgb): the world's sun and fill.
    pub(crate) key_color: Vec3,
    pub(crate) rim_color: Vec3,
    pub(crate) rim: f32,
    /// The key's direction (degrees round the wall from 12 o'clock, degrees
    /// up off it); none: the rig's raking key.
    pub(crate) key_dir: Option<(f32, f32)>,
    pub(crate) practical: f32,
    pub(crate) gobo: f32,
    pub(crate) motion: AudioMotion,
    /// The wall was laid out at aspect 1: its x scales to the output's.
    pub(crate) aspect_free: bool,
    /// Fingers on the output this frame (0..1, y down): x, y, velocity x, y (per second), tool, strength.
    pub(crate) touches: Vec<[f32; 6]>,
    /// Orbs thrown from the output: number (only grows), x, y, velocity x, y.
    pub(crate) throws: Vec<(u32, [f32; 4])>,
    /// Seconds a wet mark takes to dry (0: no marks).
    pub(crate) wet: f32,
    /// Moving light beams through the haze (none: count 0).
    pub(crate) beams: Beams,
    /// Seconds of the stage's clock (the beams' sweep), set each frame.
    pub(crate) time: f32,
    /// How bright the flat effects' projector throws them (0: none sent).
    pub(crate) flat_light: f32,
    /// The swarm: thousands of glowing grains on the orbs' kernels.
    pub(crate) swarm: Swarm,
    /// Embers: a swarm that rises (buoyant), born along the floor and the
    /// blocks' feet, catching under every overhang; with a flickering firelight.
    pub(crate) embers: Swarm,
    /// Goo on the stage (goo.rs), its wells the touches: the raw `goo` object.
    pub(crate) goo: Option<Value>,
    /// Real objects: a faint wall light the projector throws on them, with
    /// the shadows of everything floating in front cut out of it (you can't
    /// project darkness). None: no light on the objects, no shadows.
    pub(crate) shadows: Option<WallLight>,
    /// The swarm as a plexus: grains joined by lines to every neighbour
    /// nearer than this (metres; 0: no lines), nodes and lines casting shadows.
    pub(crate) links: f32,
}

/// The wall light behind the shadows: how bright against the effects (0..1),
/// how soft the shadow edges, where it comes from, and its colour (the wall's tone).
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct WallLight {
    pub(crate) light: f32,
    pub(crate) soft: f32,
    pub(crate) dir: (f32, f32),
    pub(crate) color: Vec3,
}

/// The swarm: a cloud of tiny glowing grains that drift on a curling
/// current, fall, bounce off and slide along the exact same beveled prisms
/// as the orbs, and swirl round touches and tracked hands. Grains pass
/// through each other (no pair collisions), so thousands stay cheap.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Swarm {
    pub(crate) count: u32,
    /// Grain radius, metres.
    pub(crate) size: f32,
    /// Emissive colour (linear, already times its glow).
    pub(crate) color: Vec3,
    pub(crate) drift: f32,
    /// Share of the stage's gravity.
    pub(crate) gravity: f32,
    pub(crate) lifetime: f32,
    /// Held in one place: a cloud `spread` metres across round this point
    /// (the stage's frame; the app puts it over an object, in front of the
    /// wall): a spirit drifting there. None: over the whole stage.
    pub(crate) home: Option<(Vec3, f32)>,
    /// Held as a spectral figure rather than a cloud.
    pub(crate) figure: bool,
    /// Drawn only into the shadow maps (the shape of a soft body's shadow).
    pub(crate) hidden: bool,
}

/// The stage's moving beams: narrow spots from above that sweep the stage
/// through the haze, casting the blocks' shadows, and swing to the touches
/// (fingers, tracked hands, the iPad) when there are any.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Beams {
    pub(crate) count: u32,
    pub(crate) color: Vec3,
    pub(crate) power: f32,
    /// Cone half angle, radians.
    pub(crate) spread: f32,
    /// Sweeps a second.
    pub(crate) speed: f32,
    pub(crate) follow: bool,
}

fn num(v: &Value, key: &str, lo: f32, hi: f32, fallback: f32) -> f32 {
    v.get(key).and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite()).map_or(fallback, |x| x.clamp(lo, hi))
}
fn vec3(v: Option<&Value>, fallback: Vec3) -> Vec3 {
    let Some(a) = v.and_then(Value::as_array) else { return fallback };
    std::array::from_fn(|i| a.get(i).and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite()).unwrap_or(fallback[i]))
}

impl Settings {
    pub(crate) fn parse(v: &Value) -> Self {
        let null = Value::Null;
        let look = match v.get("look").and_then(Value::as_str).unwrap_or("") {
            "realObjects" | "real-objects" | "effects" | "catcher" => Look::RealObjects,
            _ => Look::Sculpture,
        };
        let surface = match look {
            Look::RealObjects => Surface::RealObject,
            Look::Sculpture => Surface::parse(v.get("surface").and_then(Value::as_str).unwrap_or("obsidian")),
        };
        let wall_surface = match look {
            Look::RealObjects => Surface::RealObject,
            Look::Sculpture => Surface::parse(v.get("wallSurface").and_then(Value::as_str).unwrap_or("limestone")),
        };
        let wall = v.get("mode").and_then(Value::as_str) != Some("room");
        // A wall laid out at aspect 1 (`aspectFree`) says so by default.
        let laid_out_free = wall && v.get("aspectFree").and_then(Value::as_bool).unwrap_or(false);
        let aspect = num(v, "aspect", 0.1, 10.0, if laid_out_free { 1.0 } else { 16.0 / 9.0 });
        let faces = v.get("faces").and_then(Value::as_array).map_or_else(Vec::new, |list| {
            list.iter().take(MAX_FACES).filter_map(|f| {
                let points: Vec<[f32; 2]> = f.get("points")?.as_array()?.iter().take(MAX_POINTS).filter_map(|p| {
                    let x = p.get("x").or_else(|| p.get(0)).and_then(Value::as_f64)? as f32;
                    let y = p.get("y").or_else(|| p.get(1)).and_then(Value::as_f64)? as f32;
                    (x.is_finite() && y.is_finite()).then_some([x, y])
                }).collect();
                (points.len() >= 3).then(|| Face {
                    origin: vec3(f.get("origin"), [0.0; 3]),
                    u: normalize(vec3(f.get("u"), [1.0, 0.0, 0.0])),
                    v: normalize(vec3(f.get("v"), [0.0, 1.0, 0.0])),
                    points,
                    depth: num(f, "depth", 0.005, 20.0, 0.3),
                    surface: f.get("surface").and_then(Value::as_str).map(Surface::parse).filter(|_| look == Look::Sculpture),
                })
            }).collect()
        });
        let h = WALL_HEIGHT;
        let w = h * aspect;
        let cam_z = h / 2.0 / (17.6f32.to_radians() / 2.0).tan();
        let eye_v = v.get("eye").unwrap_or(&null);
        let eye = (
            vec3(eye_v.get("position"), [0.0, 0.0, cam_z]),
            vec3(eye_v.get("target"), [0.0; 3]),
            num(eye_v, "fov", 4.0, 120.0, 17.6),
        );
        let plane = v.get("plane").filter(|p| p.is_object()).map(|p| (normalize(vec3(p.get("n"), [0.0, 0.0, 1.0])), num(p, "offset", -1e4, 1e4, 0.0)));
        let plane = if v.get("plane").is_some_and(Value::is_null) { None } else { plane.or(wall.then_some(([0.0, 0.0, 1.0], 0.0))) };
        let floor = v.get("floor").filter(|f| f.is_object()).map(|f| (num(f, "top", -1e3, 1e3, -h / 2.0), num(f, "depth", 0.0, 1e3, 1.2)));
        let floor = if v.get("floor").is_some_and(|f| f == &Value::Bool(false)) { None } else { floor.or(wall.then_some((-h / 2.0, 1.4))) };
        let o = v.get("orbs").unwrap_or(&null);
        let spawn = o.get("spawn").unwrap_or(&null);
        let orbs = Orbs {
            count: num(o, "count", 0.0, MAX_ORBS as f32, 96.0) as u32,
            radius: num(o, "radius", 0.01, 0.4, 0.075),
            variety: num(o, "variety", 0.0, 1.0, 0.5),
            lifetime: num(o, "lifetime", 0.0, 120.0, 16.0),
            hero: num(o, "hero", 0.0, 1.0, 0.1),
            bounce: num(o, "bounce", 0.0, 0.98, 0.55),
            friction: num(o, "friction", 0.0, 1.0, 0.25),
            finish: OrbFinish::parse(o.get("finish").and_then(Value::as_str).unwrap_or("mercury")),
            melt: match o.get("melt").and_then(Value::as_str).unwrap_or("either") { "never" => 0, "beat" => 1, "touch" => 2, _ => 3 },
            glow: vec3(o.get("glow"), [0.2, 2.6, 3.2]),
            spawn: (vec3(spawn.get("center"), [0.0, h * 0.42, 0.45]), vec3(spawn.get("extent"), [w * 0.4, h * 0.06, 0.3])),
        };
        Self {
            look,
            surface,
            wall_surface,
            faces,
            wall,
            aspect,
            bevel: num(v, "bevel", 0.0, 0.08, 0.035),
            down: normalize(vec3(v.get("down"), [0.0, -1.0, 0.0])),
            gravity: num(v, "gravity", 0.0, 30.0, 9.81),
            plane,
            pane: num(v, "pane", 0.0, 100.0, if wall { 1.0 } else { 0.0 }),
            floor,
            center: vec3(v.get("center"), [0.0; 3]),
            radius: num(v, "radius", 1.0, 1e4, 30.0),
            eye,
            f_stop: num(v, "fStop", 1.0, 32.0, 5.6),
            orbs,
            key: num(v, "key", 0.0, 4.0, 1.0),
            key_color: vec3(v.get("keyColor"), [1.0, 0.8, 0.6]).map(|c| c.clamp(0.0, 4.0)),
            rim_color: vec3(v.get("rimColor"), [0.45, 0.74, 1.0]).map(|c| c.clamp(0.0, 4.0)),
            rim: num(v, "rim", 0.0, 4.0, 1.0),
            key_dir: (v.get("keyAzimuth").is_some() || v.get("keyElevation").is_some())
                .then(|| (num(v, "keyAzimuth", -180.0, 180.0, KEY_AZIMUTH), num(v, "keyElevation", 5.0, 85.0, KEY_ELEVATION))),
            practical: num(v, "practical", 0.0, 4.0, 0.6),
            gobo: num(v, "gobo", 0.0, 1.0, if look == Look::Sculpture { 0.65 } else { 0.0 }),
            motion: AudioMotion::parse(v),
            aspect_free: wall && v.get("aspectFree").and_then(Value::as_bool).unwrap_or(false),
            touches: parse_touches(v.get("input")),
            throws: parse_throws(v.get("input")),
            wet: num(v, "wet", 0.0, 30.0, 9.0),
            beams: {
                let b = v.get("beams").unwrap_or(&null);
                Beams {
                    count: num(b, "count", 0.0, 4.0, 0.0) as u32,
                    color: vec3(b.get("color"), [1.0, 0.82, 0.6]).map(|c| c.clamp(0.0, 4.0)),
                    power: num(b, "power", 0.0, 4.0, 1.0),
                    spread: num(b, "spread", 1.0, 30.0, 6.0).to_radians(),
                    speed: num(b, "speed", 0.0, 2.0, 0.25),
                    follow: b.get("follow").and_then(Value::as_bool).unwrap_or(true),
                }
            },
            time: 0.0,
            swarm: {
                let w = v.get("swarm").unwrap_or(&null);
                let glow = num(w, "glow", 0.0, 12.0, 3.0);
                Swarm {
                    count: num(w, "count", 0.0, MAX_SWARM as f32, 0.0) as u32,
                    size: num(w, "size", 0.004, 0.06, 0.016),
                    color: vec3(w.get("color"), [1.0, 0.55, 0.25]).map(|c| c.clamp(0.0, 4.0) * glow),
                    drift: num(w, "drift", 0.0, 8.0, 2.0),
                    gravity: num(w, "gravity", 0.0, 1.0, 0.25),
                    lifetime: num(w, "lifetime", 1.0, 60.0, 12.0),
                    home: w.get("center").and_then(Value::as_array).filter(|a| a.len() >= 3).map(|_| (vec3(w.get("center"), [0.0; 3]), num(w, "spread", 0.05, 2.0, 0.4))),
                    figure: w.get("form").and_then(Value::as_str) == Some("figure"),
                    hidden: w.get("hidden").and_then(Value::as_bool).unwrap_or(false),
                }
            },
            embers: {
                let w = v.get("embers").unwrap_or(&null);
                let glow = num(w, "glow", 0.0, 12.0, 5.0);
                Swarm {
                    count: num(w, "count", 0.0, MAX_SWARM as f32, 0.0) as u32,
                    size: num(w, "size", 0.004, 0.06, 0.012),
                    color: vec3(w.get("color"), [1.0, 0.42, 0.08]).map(|c| c.clamp(0.0, 4.0) * glow),
                    drift: num(w, "drift", 0.0, 8.0, 3.0),
                    gravity: num(w, "rise", 0.0, 1.0, 0.18),
                    lifetime: num(w, "lifetime", 0.5, 20.0, 3.5),
                    home: None,
                    figure: false,
                    hidden: false,
                }
            },
            goo: v.get("goo").filter(|g| g.get("count").and_then(Value::as_f64).unwrap_or(0.0) > 0.0).cloned(),
            shadows: v.get("shadows").filter(|w| num(w, "light", 0.0, 1.0, 0.0) > 0.0).map(|w| WallLight {
                light: num(w, "light", 0.0, 1.0, 0.0),
                soft: num(w, "soft", 0.0, 1.0, 0.4),
                dir: (num(w, "azimuth", -180.0, 180.0, -25.0), num(w, "elevation", 5.0, 85.0, 35.0)),
                color: vec3(w.get("color"), [1.0, 0.94, 0.86]).map(|c| c.clamp(0.0, 1.0)),
            }),
            links: v.get("swarm").map_or(0.0, |w| num(w, "links", 0.0, 1.5, 0.0)),
            flat_light: if v.get("flatSource").and_then(Value::as_str).is_some() { num(v, "flatLight", 0.0, 4.0, 1.0) } else { 0.0 },
        }
    }

    /// The settings for an output of `aspect`: a wall laid out at aspect 1
    /// has every x (faces, spawn) scaled to it.
    pub(crate) fn at_aspect(&self, aspect: f32) -> Self {
        let mut out = self.clone();
        if !self.aspect_free || !aspect.is_finite() || aspect <= 0.0 {
            return out;
        }
        let k = aspect / self.aspect.max(1e-3);
        out.aspect = aspect;
        out.aspect_free = false;
        for f in &mut out.faces {
            f.origin[0] *= k;
            let (u, v) = (f.u, f.v);
            // A face's x in the plane: scale along whichever axis carries world x.
            for p in &mut f.points {
                let x = u[0] * p[0] + v[0] * p[1];
                let dx = x * (k - 1.0);
                let (a, b) = (u[0], v[0]);
                let n2 = (a * a + b * b).max(1e-9);
                p[0] += dx * a / n2;
                p[1] += dx * b / n2;
            }
        }
        out.orbs.spawn.0[0] *= k;
        if let Some((c, _)) = out.swarm.home.as_mut() { c[0] *= k; }
        out.orbs.spawn.1[0] *= k;
        out
    }

    /// A point of the output (0..1, y down) on the plane the orbs spawn in,
    /// and a velocity on the output (per second) there, in the Studio frame.
    pub(crate) fn output_to_world(&self, uv: [f32; 2], vel: [f32; 2]) -> (Vec3, Vec3) {
        let (eye, target, fov) = self.eye;
        let fwd = normalize(sub(target, eye));
        let right = normalize(cross(fwd, [0.0, 1.0, 0.0]));
        let up = cross(right, fwd);
        let t = (fov.to_radians() * 0.5).tan();
        let depth = dot(sub(self.orbs.spawn.0, eye), fwd).max(0.5);
        let (sx, sy) = (2.0 * t * self.aspect * depth, 2.0 * t * depth);
        let at = std::array::from_fn(|k| eye[k] + (fwd[k] + right[k] * (2.0 * uv[0] - 1.0) * t * self.aspect + up[k] * (1.0 - 2.0 * uv[1]) * t) * depth);
        let v = std::array::from_fn(|k| right[k] * vel[0] * sx - up[k] * vel[1] * sy);
        (at, v)
    }

    /// How far the world is lifted when drawn.
    pub(crate) fn lift(&self) -> f32 {
        if self.wall { WALL_LIFT } else { 0.0 }
    }

    fn lifted(&self, p: Vec3) -> Vec3 {
        [p[0], p[1] + self.lift(), p[2]]
    }

    /// The forge camera that sees what the Studio's projector sees.
    pub(crate) fn camera(&self) -> Camera {
        let (position, target, fov) = self.eye;
        let base = Camera::default();
        let sensor_h = base.sensor_width_mm / self.aspect.max(0.1);
        let focal = sensor_h * 0.5 / (fov.to_radians() * 0.5).tan();
        // Focus on the world (the app's target is only a direction).
        let fwd = normalize(sub(target, position));
        let (c, _) = self.extent();
        let focus = dot(sub(c, self.lifted(position)), fwd).max(0.5);
        Camera {
            position: self.lifted(position),
            target: self.lifted(target),
            focal_length_mm: focal.clamp(8.0, 600.0),
            f_stop: self.f_stop,
            focus_distance: focus,
            ..base
        }
    }

    /// Bounds of the drawn world (lifted): centre and half size.
    fn extent(&self) -> (Vec3, Vec3) {
        if self.wall {
            let h = WALL_HEIGHT;
            return (self.lifted([0.0, 0.0, 0.3]), [h * self.aspect * 0.5, h * 0.5, 1.0]);
        }
        let mut lo = [f32::MAX; 3];
        let mut hi = [f32::MIN; 3];
        for f in &self.faces {
            for p in &f.points {
                let q = f.at(*p, 0.0);
                for k in 0..3 {
                    lo[k] = lo[k].min(q[k]);
                    hi[k] = hi[k].max(q[k]);
                }
            }
        }
        if lo[0] > hi[0] {
            return (self.center, [1.5; 3]);
        }
        (std::array::from_fn(|k| (lo[k] + hi[k]) * 0.5), std::array::from_fn(|k| ((hi[k] - lo[k]) * 0.5).max(0.4)))
    }

    /// The theatrical rig: a warm key from high front left, a cool rim
    /// grazing across from the right (it draws the bevels), and a narrow
    /// practical from above, with a procedural gobo when asked.
    pub(crate) fn rig(&self) -> Vec<SpotLight> {
        let (c, e) = self.extent();
        let up = normalize([-self.down[0], -self.down[1], -self.down[2]]);
        let (eye, _, _) = self.eye;
        let eye = self.lifted(eye);
        let toward = normalize(sub(eye, c));
        let side = normalize(cross(up, toward));
        let reach = e[0].max(e[1]).max(1.0);
        let at = |s: f32, u: f32, t: f32| -> Vec3 { std::array::from_fn(|k| c[k] + side[k] * s * reach + up[k] * u * reach + toward[k] * t * reach) };
        let swell = if self.motion.active { self.motion.swell } else { 0.0 };
        let pulse = if self.motion.active { self.motion.pulse } else { 0.0 };
        let spot = |position: Vec3, target: Vec3, color: Vec3, power: f32, outer: f32, gobo: f32, scale: f32| {
            let d = sub(position, target);
            SpotLight {
                position, target, color,
                intensity: power * dot(d, d),
                outer_angle: outer, inner_angle: outer * 0.55,
                gobo, gobo_scale: scale, softness: 1.4, casts_shadow: true,
            }
        };
        let catcher = self.look == Look::RealObjects;
        // Intensity per square metre of throw (blocks.rs lights a pale wall at 10.5).
        let key_power = 6.5 * self.key * (0.88 + 0.24 * swell);
        let rim_power = 8.0 * self.rim;
        // A chosen direction: the same reach, round the wall and up off it.
        let key_at = |reach_k: f32, fallback: Vec3| -> Vec3 {
            let Some((az, el)) = self.key_dir else { return fallback };
            let (az, el) = (az.to_radians(), el.to_radians());
            at(az.sin() * el.cos() * reach_k, az.cos() * el.cos() * reach_k, el.sin() * reach_k)
        };
        let mut lights = vec![
            spot(if catcher { key_at(2.39, at(-1.25, 1.35, 1.6)) } else { key_at(KEY_REACH, at(-1.7, 1.5, 0.45)) }, at(0.05, -0.1, 0.0), self.key_color, key_power * if catcher { 1.0 } else { 1.5 }, if catcher { 0.2 } else { 0.32 }, if catcher { 0.5 } else { 0.0 }, 2.2),
            spot(at(2.1, 1.0, 0.06), at(-0.4, -0.15, 0.12), self.rim_color, rim_power, if catcher { 0.16 } else { 0.3 }, 0.0, 1.0),
        ];
        if self.practical > 0.0 {
            lights.push(spot(at(0.35, 2.2, 0.75), at(0.2, -0.35, 0.0), [1.0, 0.9, 0.74], 14.0 * self.practical * (1.0 + 0.6 * pulse), 0.2, self.gobo, 3.0));
        }
        // Real objects: the rig lights the effects (orbs, goo, grains) and
        // never the objects themselves (a negative softness marks a rig
        // light; the catchers skip it), so the projector throws no key or
        // rim onto the real wall. Firelight and beams below do reach them.
        if catcher {
            // Their shadows would only fall on the effects themselves: no shadow maps for them
            // (the wall light below throws the shadows that matter, onto the objects).
            for light in lights.iter_mut() { light.softness = -light.softness.abs(); light.casts_shadow = false; }
            // The wall light: a soft, even throw over the objects (an effect
            // light, so the catchers take it), the floating things' shadows
            // cut out of it. First in the list, so it always has a shadow map.
            if let Some(w) = &self.shadows {
                let (az, el) = (w.dir.0.to_radians(), w.dir.1.to_radians());
                let from = at(az.sin() * el.cos() * 2.6, az.cos() * el.cos() * 2.6 * 0.6 + el.sin() * 0.8, 2.6);
                let mut wall = spot(from, at(0.0, -0.05, 0.0), w.color, 1.5 * w.light, 0.95, 0.0, 1.0);
                wall.softness = 0.8 + 4.0 * w.soft;
                lights.insert(0, wall);
            }
        }
        lights.extend(self.beam_lights(&at, swell, pulse));
        // Embers bring their fire's light: low, warm, flickering up the blocks.
        if self.embers.count > 0 {
            let t = self.time;
            let flicker = 0.78 + 0.12 * (t * 9.1).sin() + 0.07 * (t * 23.7 + 1.3).sin() + 0.05 * (t * 41.0).sin() + 0.4 * pulse;
            let warm = self.embers.color.map(|c| (c / self.embers.color.iter().cloned().fold(1e-3, f32::max)).clamp(0.0, 1.0));
            // On real objects a gentle, local glow: the embers light what is near them, not the room.
            let (power, cone) = if catcher { (0.45, 0.4) } else { (7.0, 0.75) };
            lights.push(spot(at(0.0, -1.35, 0.9), at(0.0, 0.4, 0.0), warm, power * flicker * (self.embers.count as f32 / 4000.0).sqrt().min(1.6), cone, 0.0, 1.0));
        }
        lights
    }

    /// The projector that throws the flat effects: at the eye, looking where
    /// the camera looks (the forge layer gives it the camera's frustum), so a
    /// full-white effect lights a surface about as the key does.
    pub(crate) fn flat_projector(&self) -> SpotLight {
        let camera = self.camera();
        // Power per square metre at the world (the app's target is only a direction).
        let reach = camera.focus_distance.max(0.5);
        let catcher = self.look == Look::RealObjects;
        SpotLight {
            position: camera.position, target: camera.target, color: [1.0, 1.0, 1.0],
            intensity: 9.0 * self.flat_light * if catcher { 1.3 } else { 1.0 } * reach * reach,
            outer_angle: 1.4, inner_angle: 1.2,
            gobo: 0.0, gobo_scale: 1.0, softness: 0.3, casts_shadow: false,
        }
    }

    /// Goo on the stage: its blobs drift round a home in the middle of the
    /// world; a touch that pulls (attract, vortex, push) moves the home under
    /// it, a touch that repels stands a collider there, so hands and fingers
    /// gather the goo or part it. The floor ledge is its floor.
    fn goo_producer(&self, centre: Vec3) -> Option<Value> {
        let g = self.goo.as_ref()?;
        let mut goo = g.clone();
        let o = goo.as_object_mut()?;
        o.insert("kind".into(), json!("goo"));
        // Floating in front of the wall: the app's point (`home`, the stage's frame, x at aspect 1 on a wall).
        let mut centre = centre;
        if g.get("home").and_then(Value::as_array).is_some_and(|a| a.len() >= 3) {
            let mut h = vec3(g.get("home"), [0.0; 3]);
            if self.wall { h[0] *= self.aspect; }
            centre = self.lifted(h);
        }
        let mut home = centre;
        let mut colliders: Vec<Value> = Vec::new();
        for touch in self.touches.iter().take(MAX_TOUCHES) {
            let (p, _) = self.output_to_world([touch[0], touch[1]], [0.0, 0.0]);
            let p = self.lifted(p);
            if touch[4] == 3.0 {
                if colliders.len() < 4 { colliders.push(json!([p[0], p[1], p[2], 0.45])); }
            } else if home == centre {
                home = p;
            }
        }
        o.insert("center".into(), json!(home));
        if !colliders.is_empty() { o.insert("colliders".into(), json!(colliders)); }
        if let Some((top, _)) = self.floor { o.entry("floor").or_insert(json!(top + self.lift())); }
        o.entry("spread").or_insert(json!(if self.wall { 1.3 } else { 0.9 }));
        Some(goo)
    }

    /// The moving beams: hung in a row above the stage, each sweeping its own
    /// lissajous over the stage, or swung to a touch (in turn) when there are
    /// touches. The music opens them up and pulses them.
    fn beam_lights(&self, at: &dyn Fn(f32, f32, f32) -> Vec3, swell: f32, pulse: f32) -> Vec<SpotLight> {
        let b = &self.beams;
        if b.count == 0 || b.power <= 0.0 {
            return Vec::new();
        }
        let t = self.time * b.speed * std::f32::consts::TAU;
        (0..b.count).map(|i| {
            let k = if b.count > 1 { i as f32 / (b.count - 1) as f32 * 2.0 - 1.0 } else { 0.0 };
            let position = at(k * 1.1, 2.3, 0.9);
            let phase = i as f32 * 1.7;
            let swept = at((t * 0.61 + phase).sin() * 0.9, -0.35 + (t * 0.37 + phase * 0.5).cos() * 0.45, 0.05);
            let target = match self.touches.get(i as usize % self.touches.len().max(1)).filter(|_| b.follow && !self.touches.is_empty()) {
                Some(touch) => {
                    let (p, _) = self.output_to_world([touch[0], touch[1]], [0.0, 0.0]);
                    self.lifted(p)
                }
                None => swept,
            };
            let d = sub(position, target);
            SpotLight {
                position, target, color: b.color,
                intensity: 55.0 * b.power * (1.0 + 0.5 * swell + 0.8 * pulse) * dot(d, d),
                outer_angle: b.spread * (1.0 + 0.3 * swell), inner_angle: b.spread * 0.6,
                gobo: 0.0, gobo_scale: 1.0, softness: 0.8, casts_shadow: true,
            }
        }).collect()
    }

    /// The whole forge scene for this stage: haze, optics, ambient, dust.
    pub(crate) fn scene(&self, producer: &Value, tier: Option<&str>) -> Value {
        let catcher = self.look == Look::RealObjects;
        // Below balanced: fewer motes, softer reflections and blur (the look's shape stays).
        let low = matches!(tier, Some("low" | "performance" | "minimal"));
        let (c, mut e) = self.extent();
        // A wall laid out at aspect 1 is drawn about 16:9 wide.
        if self.aspect_free {
            e[0] *= 16.0 / 9.0;
        }
        // On a catcher, dust in front of a lit wall would project dark specks: none unless asked.
        let low_dust = json!({ "count": 1200 });
        let dust_v = producer.get("dust").or(if low { Some(&low_dust) } else { None });
        let dust = if catcher && producer.get("dust").is_none() { None } else { dust(c, e, catcher, dust_v) };
        let mut producers = vec![producer.clone()];
        producers.extend(dust);
        if let Some(goo) = self.goo_producer(c) {
            producers.push(goo);
        }
        let haze = num(producer, "haze", 0.0, 1.0, if catcher { 0.25 } else { 0.65 });
        json!({
            "fog": {
                "density": 0.07 * haze, "heightFalloff": 0.05, "anisotropy": 0.72, "noise": 0.9,
                "albedo": [0.9, 0.9, 0.92], "ambient": if catcher { 0.0 } else { 0.03 }, "ground": -50.0, "far": 40.0,
            },
            "smoke": { "density": 0 },
            "optics": {
                "bloom": num(producer, "bloom", 0.0, 0.2, 0.04), "streak": 0.0, "dispersion": 0.0015,
                "vignette": if catcher { 0.0 } else { 0.4 }, "shutter": 0.35, "maxCoc": num(producer, "maxCoc", 0.0, 32.0, if low { 6.0 } else { 10.0 }),
                "taa": producer.get("taa").and_then(Value::as_bool).unwrap_or(true),
                "ssr": num(producer, "ssr", 0.0, 1.0, if low { 0.3 } else { 0.6 }),
                "exposure": num(producer, "exposure", 0.1, 8.0, 1.0),
            },
            // Real objects take no environment (the catcher skips it), so the
            // effects keep the studio's: orbs and goo still read on black.
            "ambient": if catcher {
                json!({ "sky": [0.004, 0.0045, 0.006], "ground": [0.002, 0.0018, 0.0016], "strips": 0.12 })
            } else {
                json!({ "sky": [0.004, 0.0045, 0.006], "ground": [0.002, 0.0018, 0.0016], "strips": 0.12 })
            },
            "producers": producers,
        })
    }
}

/// The dust in the beams, through the Apparition particle engine
/// (`particles.rs`). Kept behind this one function so a later engine can
/// take its place without touching the stage.
pub(crate) fn dust(center: Vec3, half: Vec3, catcher: bool, v: Option<&Value>) -> Option<Value> {
    let count = v.map_or(3_000.0, |v| num(v, "count", 0.0, 262_144.0, 3_000.0));
    if count < 256.0 {
        return None;
    }
    Some(json!({
        "kind": "particleSystem", "count": count, "emitter": "volume",
        "emitterPos": [center[0], center[1], center[2] + 0.5], "emitterRadius": half[0].max(half[1]) * 0.9,
        "emitterSpread": 0.6, "initialSpeed": 0.02, "lifeMin": 14.0, "lifeMax": 26.0,
        "speed": 0.12, "curlStrength": 0.35, "curlScale": 0.6, "curlSpeed": 0.08, "vortexStrength": 0.0, "vortexPull": 0.0,
        "gravity": -0.004, "drag": 1.2, "boundsRadius": (half[0].max(half[1]) * 1.6).max(2.0), "audio": 0.25,
        "clusterCount": 0, "renderMode": "spheres", "sphereShare": 1.0, "sphereSize": 0.0026, "sphereSizeVar": 0.8,
        "sphereMetallic": 0.0, "sphereRoughness": 0.55, "sphereClearcoat": 0.0, "sphereIridescence": 0.0,
        "sphereSss": 0.6, "sphereGlow": 0.0, "sphereShadows": false, "brightness": if catcher { 0.3 } else { 0.04 },
        "colorMode": "palette", "colorA": [0.9, 0.86, 0.8], "colorB": [0.8, 0.84, 0.9], "colorC": [1.0, 0.96, 0.9],
    }))
}

/// The app's `interactiveStage` description as a whole forge scene.
pub(crate) fn scene(stage: &Value, tier: Option<&str>) -> Value {
    let mut producer = stage.clone();
    if let Some(p) = producer.as_object_mut() {
        p.insert("kind".into(), json!("interactive"));
    }
    Settings::parse(&producer).scene(&producer, tier)
}

fn parse_touches(v: Option<&Value>) -> Vec<[f32; 6]> {
    let Some(list) = v.and_then(|v| v.get("pointers")).and_then(Value::as_array) else { return Vec::new() };
    list.iter().take(MAX_TOUCHES).filter_map(|p| {
        let g = |k: &str| p.get(k).and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite());
        let tool = match p.get("tool").and_then(Value::as_str).unwrap_or("push") {
            "attract" => 2.0,
            "repel" => 3.0,
            "vortex" => 4.0,
            _ => 1.0,
        };
        Some([g("x")?.clamp(0.0, 1.0), g("y")?.clamp(0.0, 1.0), g("vx").unwrap_or(0.0).clamp(-20.0, 20.0), g("vy").unwrap_or(0.0).clamp(-20.0, 20.0), tool, g("strength").unwrap_or(1.0).clamp(0.0, 1.0)])
    }).collect()
}

fn parse_throws(v: Option<&Value>) -> Vec<(u32, [f32; 4])> {
    let Some(list) = v.and_then(|v| v.get("throws")).and_then(Value::as_array) else { return Vec::new() };
    list.iter().take(8).filter_map(|p| {
        let g = |k: &str| p.get(k).and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite());
        Some((g("n")? as u32, [g("x")?.clamp(0.0, 1.0), g("y")?.clamp(0.0, 1.0), g("vx").unwrap_or(0.0).clamp(-20.0, 20.0), g("vy").unwrap_or(0.0).clamp(-20.0, 20.0)]))
    }).collect()
}

// ── Geometry ────────────────────────────────────────────────────────────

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
fn pack_half2(u: f32, v: f32) -> u32 {
    half(u) | (half(v) << 16)
}

fn signed_area(p: &[[f32; 2]]) -> f32 {
    let mut a = 0.0;
    for i in 0..p.len() {
        let (q, r) = (p[i], p[(i + 1) % p.len()]);
        a += q[0] * r[1] - r[0] * q[1];
    }
    a * 0.5
}

/// Ear clipping (counter-clockwise outline): triangles as indices.
pub(crate) fn triangulate(p: &[[f32; 2]]) -> Vec<[u32; 3]> {
    let mut idx: Vec<usize> = (0..p.len()).collect();
    let mut out = Vec::new();
    let cross2 = |a: [f32; 2], b: [f32; 2], c: [f32; 2]| (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    let mut guard = 0;
    while idx.len() > 3 && guard < 10_000 {
        guard += 1;
        let n = idx.len();
        let mut clipped = false;
        for i in 0..n {
            let (ia, ib, ic) = (idx[(i + n - 1) % n], idx[i], idx[(i + 1) % n]);
            let (a, b, c) = (p[ia], p[ib], p[ic]);
            if cross2(a, b, c) <= 1e-9 {
                continue;
            }
            let inside = idx.iter().any(|&j| {
                j != ia && j != ib && j != ic && cross2(a, b, p[j]) >= 0.0 && cross2(b, c, p[j]) >= 0.0 && cross2(c, a, p[j]) >= 0.0
            });
            if inside {
                continue;
            }
            out.push([ia as u32, ib as u32, ic as u32]);
            idx.remove(i);
            clipped = true;
            break;
        }
        if !clipped {
            // Degenerate: fan the rest.
            for k in 1..idx.len() - 1 {
                out.push([idx[0] as u32, idx[k] as u32, idx[k + 1] as u32]);
            }
            return out;
        }
    }
    if idx.len() == 3 {
        out.push([idx[0] as u32, idx[1] as u32, idx[2] as u32]);
    }
    out
}

/// A face as a beveled prism: an inset front cap, a 45° chamfer of `bevel`
/// round every front edge, the sides back to `depth`, and (`back`) a back cap.
/// Edges that turn less than 35° share their normal, so a curve stays smooth
/// and a corner stays crisp.
/// `tag` rides in every vertex's colour word (the glass pass reads the face index).
pub(crate) fn beveled_prism(face: &Face, bevel: f32, back: bool, tag: u32, vertices: &mut Vec<Vertex>, indices: &mut Vec<u32>) {
    let mut pts = face.points.clone();
    if signed_area(&pts) < 0.0 {
        pts.reverse();
    }
    let n = pts.len();
    if n < 3 {
        return;
    }
    let nrm = face.n();
    // Bevel no deeper than half the depth or a fifth of the smallest span.
    let (mut lo, mut hi) = ([f32::MAX; 2], [f32::MIN; 2]);
    for p in &pts {
        lo = [lo[0].min(p[0]), lo[1].min(p[1])];
        hi = [hi[0].max(p[0]), hi[1].max(p[1])];
    }
    let b = bevel.min(face.depth * 0.45).min((hi[0] - lo[0]).min(hi[1] - lo[1]) * 0.2).max(0.0);
    let edge_out: Vec<[f32; 2]> = (0..n).map(|i| {
        let (a, c) = (pts[i], pts[(i + 1) % n]);
        let (dx, dy) = (c[0] - a[0], c[1] - a[1]);
        let l = (dx * dx + dy * dy).sqrt().max(1e-9);
        [dy / l, -dx / l]
    }).collect();
    let smooth_at = |i: usize| -> Option<[f32; 2]> {
        let (a, c) = (edge_out[(i + n - 1) % n], edge_out[i]);
        (a[0] * c[0] + a[1] * c[1] > 35f32.to_radians().cos()).then(|| {
            let m = [a[0] + c[0], a[1] + c[1]];
            let l = (m[0] * m[0] + m[1] * m[1]).sqrt().max(1e-9);
            [m[0] / l, m[1] / l]
        })
    };
    let inset: Vec<[f32; 2]> = (0..n).map(|i| {
        let (a, c) = (edge_out[(i + n - 1) % n], edge_out[i]);
        let m = [a[0] + c[0], a[1] + c[1]];
        let l = (m[0] * m[0] + m[1] * m[1]).sqrt().max(1e-6);
        let m = [m[0] / l, m[1] / l];
        let miter = b / (m[0] * c[0] + m[1] * c[1]).max(0.35);
        [pts[i][0] - m[0] * miter, pts[i][1] - m[1] * miter]
    }).collect();
    let dir = |o: [f32; 2], z: f32| -> Vec3 {
        let w = std::array::from_fn(|k| face.u[k] * o[0] + face.v[k] * o[1] + nrm[k] * z);
        normalize(w)
    };
    let mut put = |p: Vec3, normal: Vec3, uv: [f32; 2]| -> u32 {
        vertices.push(Vertex { uv: pack_half2(uv[0], uv[1]), color: tag, ..Vertex::new(p, normal) });
        vertices.len() as u32 - 1
    };
    // Front cap.
    let cap: Vec<u32> = inset.iter().map(|q| put(face.at(*q, 0.0), nrm, *q)).collect();
    for t in triangulate(&inset) {
        indices.extend([cap[t[0] as usize], cap[t[1] as usize], cap[t[2] as usize]]);
    }
    // Chamfer and sides, a quad per edge.
    let mut run = 0.0f32;
    for i in 0..n {
        let j = (i + 1) % n;
        let e = edge_out[i];
        let ni = smooth_at(i).unwrap_or(e);
        let nj = smooth_at(j).unwrap_or(e);
        let len = ((pts[j][0] - pts[i][0]).powi(2) + (pts[j][1] - pts[i][1]).powi(2)).sqrt();
        if b > 1e-5 {
            let (ci, cj) = (dir(ni, 1.0), dir(nj, 1.0));
            let a0 = put(face.at(inset[i], 0.0), ci, [run, 0.0]);
            let a1 = put(face.at(inset[j], 0.0), cj, [run + len, 0.0]);
            let a2 = put(face.at(pts[j], -b), cj, [run + len, b]);
            let a3 = put(face.at(pts[i], -b), ci, [run, b]);
            indices.extend([a0, a2, a1, a0, a3, a2]);
        }
        let (si, sj) = (dir(ni, 0.0), dir(nj, 0.0));
        let s0 = put(face.at(pts[i], -b), si, [run, b]);
        let s1 = put(face.at(pts[j], -b), sj, [run + len, b]);
        let s2 = put(face.at(pts[j], -face.depth), sj, [run + len, face.depth]);
        let s3 = put(face.at(pts[i], -face.depth), si, [run, face.depth]);
        indices.extend([s0, s2, s1, s0, s3, s2]);
        run += len;
    }
    if back {
        let back_n = [-nrm[0], -nrm[1], -nrm[2]];
        let cap: Vec<u32> = pts.iter().map(|q| put(face.at(*q, -face.depth), back_n, *q)).collect();
        for t in triangulate(&pts) {
            indices.extend([cap[t[0] as usize], cap[t[2] as usize], cap[t[1] as usize]]);
        }
    }
}

/// The faces' collision records, laid out as the Studio's `Block`
/// (box, info, o, u, v, n, 32 vec4 holding 64 points): 38 vec4.
pub(crate) fn block_records(faces: &[Face]) -> Vec<[f32; 4]> {
    let mut out = Vec::with_capacity(faces.len().max(1) * 38);
    for f in faces {
        let (mut lo, mut hi) = ([f32::MAX; 2], [f32::MIN; 2]);
        for p in &f.points {
            lo = [lo[0].min(p[0]), lo[1].min(p[1])];
            hi = [hi[0].max(p[0]), hi[1].max(p[1])];
        }
        let n = f.n();
        out.push([lo[0], lo[1], hi[0], hi[1]]);
        out.push([f.depth, f.points.len() as f32, 0.0, 0.0]);
        out.push([f.origin[0], f.origin[1], f.origin[2], 0.0]);
        out.push([f.u[0], f.u[1], f.u[2], 0.0]);
        out.push([f.v[0], f.v[1], f.v[2], 0.0]);
        out.push([n[0], n[1], n[2], 0.0]);
        for k in 0..32 {
            let a = f.points.get(k * 2).copied().unwrap_or([0.0; 2]);
            let b = f.points.get(k * 2 + 1).copied().unwrap_or([0.0; 2]);
            out.push([a[0], a[1], b[0], b[1]]);
        }
    }
    if out.is_empty() {
        out.resize(38, [0.0; 4]);
    }
    out
}

/// The world's keys: what the orbs collide with, and how it is drawn.
fn world_keys(s: &Settings) -> (Vec<u8>, Vec<u8>) {
    let geometry: Vec<_> = s.faces.iter().map(|f| (f.origin, f.u, f.v, &f.points, f.depth.to_bits())).collect();
    let physics = format!("{geometry:?}|{}|{}|{:?}|{:?}", s.wall, s.aspect.to_bits(), s.floor, s.plane).into_bytes();
    let surfaces: Vec<_> = s.faces.iter().map(|f| f.surface.map(|x| x as u8)).collect();
    let mesh = format!("{surfaces:?}|{}|{}|{}|{}", s.bevel.to_bits(), s.surface as u8, s.wall_surface as u8, s.look as u8).into_bytes();
    (physics, mesh)
}

/// The wall and the floor ledge of the relief, as faces (drawn, not
/// collided: the plane and floor have their own exact distances).
fn relief_backdrop(s: &Settings) -> Vec<Face> {
    let mut out = Vec::new();
    if !s.wall {
        return out;
    }
    let (w, h) = (WALL_HEIGHT * s.aspect, WALL_HEIGHT);
    let m = 1.6;
    out.push(Face {
        origin: [0.0, 0.0, 0.0], u: [1.0, 0.0, 0.0], v: [0.0, 1.0, 0.0],
        points: vec![[-w * m, -h * m], [w * m, -h * m], [w * m, h * m], [-w * m, h * m]],
        depth: 0.05, surface: Some(s.wall_surface),
    });
    if let Some((top, depth)) = s.floor {
        // Top face up (+y): u = +x, v = -z, so n = u x v = +y.
        out.push(Face {
            origin: [0.0, top, 0.0], u: [1.0, 0.0, 0.0], v: [0.0, 0.0, -1.0],
            points: vec![[-w * m, -depth], [w * m, -depth], [w * m, 0.0], [-w * m, 0.0]],
            depth: 0.35, surface: Some(s.wall_surface),
        });
    }
    out
}

/// A unit sphere (positions = normals) and a thin ring about its equator.
fn sphere(rings: u32, segments: u32) -> (Vec<[f32; 4]>, Vec<u32>) {
    let mut shell = Vec::new();
    for r in 0..=rings {
        let th = std::f32::consts::PI * r as f32 / rings as f32;
        for s in 0..=segments {
            let ph = std::f32::consts::TAU * s as f32 / segments as f32;
            shell.push([th.sin() * ph.cos(), th.cos(), th.sin() * ph.sin(), 0.0]);
        }
    }
    let mut shell_idx = Vec::new();
    for r in 0..rings {
        for s in 0..segments {
            let a = r * (segments + 1) + s;
            let b = a + segments + 1;
            shell_idx.extend([a, b, a + 1, a + 1, b, b + 1]);
        }
    }
    (shell, shell_idx)
}

fn templates() -> (Vec<[f32; 4]>, Vec<u32>, Vec<[f32; 4]>, Vec<u32>) {
    let (shell, shell_idx) = sphere(RINGS, SEGMENTS);
    let mut band = Vec::new();
    let (major, minor) = (1.012f32, 0.032f32);
    for s in 0..=BAND_SEGMENTS {
        let ph = std::f32::consts::TAU * s as f32 / BAND_SEGMENTS as f32;
        for k in 0..=BAND_SIDES {
            let tu = std::f32::consts::TAU * k as f32 / BAND_SIDES as f32;
            let radial = [ph.cos(), 0.0, ph.sin()];
            let nrm = [radial[0] * tu.cos(), tu.sin(), radial[2] * tu.cos()];
            let p = [radial[0] * major + nrm[0] * minor, nrm[1] * minor, radial[2] * major + nrm[2] * minor];
            band.push([p[0], p[1], p[2], 0.0]);
            band.push([nrm[0], nrm[1], nrm[2], 0.0]);
        }
    }
    let mut band_idx = Vec::new();
    for s in 0..BAND_SEGMENTS {
        for k in 0..BAND_SIDES {
            let a = s * (BAND_SIDES + 1) + k;
            let b = a + BAND_SIDES + 1;
            band_idx.extend([a, b, a + 1, a + 1, b, b + 1]);
        }
    }
    (shell, shell_idx, band, band_idx)
}

// ── Engine ──────────────────────────────────────────────────────────────

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct Params {
    down: [f32; 4],
    counts: [f32; 4],
    bounds: [f32; 4],
    plane: [f32; 4],
    kill: [f32; 4],
    middle: [f32; 4],
    spawn_c: [f32; 4],
    spawn_e: [f32; 4],
    look: [f32; 4],
    drive: [f32; 4],
    input: [f32; 4],
    touch: [[f32; 4]; 16],
    flags: [f32; 4],
}

/// A grain: the six tips of an octahedron, and its eight faces.
const GRAIN: [[f32; 3]; 6] = [[1.0, 0.0, 0.0], [-1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, -1.0, 0.0], [0.0, 0.0, 1.0], [0.0, 0.0, -1.0]];
const GRAIN_IDX: [u32; 24] = [0, 2, 4, 2, 1, 4, 1, 3, 4, 3, 0, 4, 2, 0, 5, 1, 2, 5, 3, 1, 5, 0, 3, 5];

struct SwarmBuffers {
    count: u32,
    balls: wgpu::Buffer,
    prev: wgpu::Buffer,
    step: wgpu::BindGroup,
    skin: wgpu::BindGroup,
    mesh: GpuMesh,
    /// Plexus lines: a quad per pair of grains, and their skinning.
    links: Option<(GpuMesh, wgpu::BindGroup)>,
}

/// The most plexus nodes (lines are a quad per pair: n(n-1)/2 of them).
pub(crate) const MAX_PLEXUS: u32 = 160;

struct OrbBuffers {
    count: u32,
    /// The light shell (small orbs).
    small: bool,
    balls: wgpu::Buffer,
    prev: wgpu::Buffer,
    step: wgpu::BindGroup,
    skin: wgpu::BindGroup,
    band: wgpu::BindGroup,
    shell: GpuMesh,
    ring: GpuMesh,
    trail: wgpu::BindGroup,
}

pub(crate) struct Engine {
    step: wgpu::ComputePipeline,
    skin_shell: wgpu::ComputePipeline,
    skin_band: wgpu::ComputePipeline,
    skin_trail: wgpu::ComputePipeline,
    skin_links: wgpu::ComputePipeline,
    stamps: wgpu::Buffer,
    stamp_head: wgpu::Buffer,
    /// The wet marks, skinned each frame.
    pub(crate) trails: GpuMesh,
    last_throw: u32,
    params: wgpu::Buffer,
    shell_t: wgpu::Buffer,
    band_t: wgpu::Buffer,
    shell_idx: Vec<u32>,
    band_idx: Vec<u32>,
    shell_verts: u32,
    shell_t_lo: wgpu::Buffer,
    shell_idx_lo: Vec<u32>,
    shell_verts_lo: u32,
    band_verts: u32,
    blocks: wgpu::Buffer,
    /// What the orbs collide with (faces, wall, floor, plane, aspect): a
    /// change rebuilds the colliders and starts the orbs again.
    physics_key: Option<Vec<u8>>,
    /// How the world is drawn (bevel, materials, look): a change rebuilds
    /// only the meshes, and the orbs carry on where they are.
    mesh_key: Option<Vec<u8>>,
    /// Bumped whenever the blocks or orb buffers are made again (the glass
    /// pass keeps its bind group until then).
    buffers_gen: u64,
    /// The beveled world: a mesh per surface preset (and the backdrop's own).
    pub(crate) world: Vec<(GpuMesh, Surface, bool)>,
    orbs: Option<OrbBuffers>,
    /// The swarm's grains: their own population, params and mesh on the orbs' kernels.
    /// The swarm and the embers (each its own population, params and mesh).
    swarms: [Option<SwarmBuffers>; 2],
    swarm_params: [wgpu::Buffer; 2],
    /// A grain's shape: an octahedron (positions = normals), and its triangles.
    grain_t: wgpu::Buffer,
    grain_idx: Vec<u32>,
    /// The glass pass (in a cell: it runs while this frame's draws borrow the engine).
    glass: std::cell::RefCell<Option<super::interactive_glass::GlassPass>>,
    /// This frame's glass: lift, and whether the blocks and the orbs are crystal.
    glass_frame: Option<(f32, bool, bool)>,
    last_time: Option<f32>,
    /// Snow melting away: 0 settled, rising to 1 (gone), then it falls afresh.
    melt: f32,
    pub(crate) stepped: u32,
}

impl Engine {
    pub(crate) fn new(device: &wgpu::Device) -> Self {
        use wgpu::util::DeviceExt;
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("Interactive Stage Orbs"), source: wgpu::ShaderSource::Wgsl(SHADER.into()) });
        let pipe = |entry: &str| device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some(entry), layout: None, module: &module, entry_point: Some(entry), compilation_options: Default::default(), cache: None,
        });
        let (shell, shell_idx, band, band_idx) = templates();
        let storage = |label: &str, data: &[[f32; 4]]| device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some(label), contents: bytemuck::cast_slice(data), usage: wgpu::BufferUsages::STORAGE,
        });
        Self {
            step: pipe("step"),
            skin_shell: pipe("skin_shell"),
            skin_band: pipe("skin_band"),
            skin_trail: pipe("skin_trail"),
            skin_links: pipe("skin_links"),
            stamps: {
                // Unborn marks: radius 0 and no normal, drawn as nothing.
                device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                    label: Some("Interactive Wet Marks"), contents: bytemuck::cast_slice(&vec![[0.0f32; 4]; STAMPS as usize * 2]), usage: wgpu::BufferUsages::STORAGE,
                })
            },
            stamp_head: device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("Interactive Wet Head"), contents: &[0u8; 4], usage: wgpu::BufferUsages::STORAGE }),
            trails: {
                let idx: Vec<u32> = (0..STAMPS).flat_map(|m| (0..STAMP_VERTS - 1).flat_map(move |k| {
                    let b = m * STAMP_VERTS;
                    [b, b + 1 + k, b + 1 + (k + 1) % (STAMP_VERTS - 1)]
                })).collect();
                GpuMesh {
                    vertices: device.create_buffer(&wgpu::BufferDescriptor {
                        label: Some("Interactive Wet Marks Mesh"), size: (STAMPS * STAMP_VERTS) as u64 * VERTEX_BYTES,
                        usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_SRC, mapped_at_creation: false,
                    }),
                    indices: device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("Interactive Wet Marks Mesh"), contents: bytemuck::cast_slice(&idx), usage: wgpu::BufferUsages::INDEX }),
                    index_count: idx.len() as u32,
                    generation: 0,
                }
            },
            last_throw: 0,
            params: device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("Interactive Stage Params"), size: std::mem::size_of::<Params>() as u64,
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false,
            }),
            shell_t: storage("Interactive Orb Shell", &shell),
            band_t: storage("Interactive Orb Band", &band),
            shell_verts: shell.len() as u32,
            shell_t_lo: storage("Interactive Orb Shell (small)", &sphere(RINGS_LO, SEGMENTS_LO).0),
            shell_idx_lo: sphere(RINGS_LO, SEGMENTS_LO).1,
            shell_verts_lo: sphere(RINGS_LO, SEGMENTS_LO).0.len() as u32,
            band_verts: (band.len() / 2) as u32,
            shell_idx,
            band_idx,
            blocks: storage("Interactive Stage Blocks", &block_records(&[])),
            physics_key: None,
            mesh_key: None,
            buffers_gen: 0,
            world: Vec::new(),
            orbs: None,
            swarms: [None, None],
            swarm_params: std::array::from_fn(|_| device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("Interactive Swarm Params"), size: std::mem::size_of::<Params>() as u64,
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false,
            })),
            grain_t: storage("Interactive Swarm Grain", &GRAIN.iter().map(|p| [p[0], p[1], p[2], 0.0]).collect::<Vec<_>>()),
            grain_idx: GRAIN_IDX.to_vec(),
            glass: std::cell::RefCell::new(None),
            glass_frame: None,
            last_time: None,
            melt: 0.0,
            stepped: 0,
        }
    }

    /// The colliders: the faces' records. The orbs start again.
    fn rebuild_blocks(&mut self, device: &wgpu::Device, s: &Settings) {
        use wgpu::util::DeviceExt;
        self.blocks = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("Interactive Stage Blocks"), contents: bytemuck::cast_slice(&block_records(&s.faces)), usage: wgpu::BufferUsages::STORAGE,
        });
        self.orbs = None;
        self.swarms = [None, None];
        self.buffers_gen += 1;
    }

    /// The drawn world: a beveled mesh per material.
    fn rebuild_meshes(&mut self, device: &wgpu::Device, s: &Settings) {
        let mut groups: Vec<(Surface, bool, Vec<Vertex>, Vec<u32>)> = Vec::new();
        let mut add = |face: &Face, surface: Surface, back: bool, backdrop: bool, tag: u32| {
            let k = match groups.iter().position(|g| g.0 == surface && g.1 == backdrop) {
                Some(k) => k,
                None => { groups.push((surface, backdrop, Vec::new(), Vec::new())); groups.len() - 1 }
            };
            let (_, _, v, i) = &mut groups[k];
            beveled_prism(face, s.bevel, back, tag, v, i);
        };
        for f in relief_backdrop(s) {
            add(&f, f.surface.unwrap_or(s.wall_surface), false, true, u32::MAX);
        }
        for (index, f) in s.faces.iter().enumerate() {
            add(f, f.surface.unwrap_or(s.surface), !s.wall, false, index as u32);
        }
        self.world = groups.into_iter().filter(|g| !g.3.is_empty()).map(|(surface, backdrop, v, i)| (GpuMesh::new(device, &v, &i), surface, backdrop)).collect();
    }

    fn rebuild_orbs(&mut self, device: &wgpu::Device, count: u32, small: bool) {
        let ball_bytes = 64u64;
        let mut init = vec![[0.0f32; 16]; count.max(1) as usize];
        // Born staggered, so they rain in rather than pop in together.
        for (i, b) in init.iter_mut().enumerate() {
            b[7] = -(i as f32 / count.max(1) as f32) * 2.5 - 0.001;
        }
        use wgpu::util::DeviceExt;
        let balls = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("Interactive Orbs"), contents: bytemuck::cast_slice(&init),
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC | wgpu::BufferUsages::COPY_DST,
        });
        let prev = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Interactive Orbs Prev"), size: count.max(1) as u64 * ball_bytes,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false,
        });
        let mesh = |label: &str, per: u32, template_idx: &[u32]| {
            let idx: Vec<u32> = (0..count.max(1)).flat_map(|o| template_idx.iter().map(move |k| k + o * per)).collect();
            GpuMesh {
                vertices: device.create_buffer(&wgpu::BufferDescriptor {
                    label: Some(label), size: (count.max(1) * per) as u64 * VERTEX_BYTES,
                    usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_SRC, mapped_at_creation: false,
                }),
                indices: device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some(label), contents: bytemuck::cast_slice(&idx), usage: wgpu::BufferUsages::INDEX }),
                index_count: if count == 0 { 0 } else { idx.len() as u32 },
                generation: 0,
            }
        };
        let (shell_t, shell_idx, shell_verts) = if small { (&self.shell_t_lo, &self.shell_idx_lo, self.shell_verts_lo) } else { (&self.shell_t, &self.shell_idx, self.shell_verts) };
        let shell = mesh("Interactive Orb Shells", shell_verts, shell_idx);
        let ring = mesh("Interactive Orb Bands", self.band_verts, &self.band_idx);
        let group = |pipeline: &wgpu::ComputePipeline, entries: &[(u32, &wgpu::Buffer)]| device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: None, layout: &pipeline.get_bind_group_layout(0),
            entries: &entries.iter().map(|(b, buf)| wgpu::BindGroupEntry { binding: *b, resource: buf.as_entire_binding() }).collect::<Vec<_>>(),
        });
        let step = group(&self.step, &[(0, &self.params), (1, &balls), (2, &prev), (3, &self.blocks), (8, &self.stamps), (9, &self.stamp_head)]);
        let trail = group(&self.skin_trail, &[(0, &self.params), (8, &self.stamps), (10, &self.trails.vertices)]);
        let skin = group(&self.skin_shell, &[(0, &self.params), (1, &balls), (4, shell_t), (6, &shell.vertices)]);
        let band = group(&self.skin_band, &[(0, &self.params), (1, &balls), (5, &self.band_t), (7, &ring.vertices)]);
        self.orbs = Some(OrbBuffers { count, small, balls, prev, step, skin, band, shell, ring, trail });
        self.buffers_gen += 1;
    }

    /// Step the orbs to `time` (paused or scrubbed back: no step) and skin them.
    pub(crate) fn update(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, encoder: &mut wgpu::CommandEncoder, s: &Settings, time: f32) {
        let (physics, mesh) = world_keys(s);
        let physics_changed = self.physics_key.as_ref() != Some(&physics);
        if physics_changed {
            self.rebuild_blocks(device, s);
            self.physics_key = Some(physics);
        }
        if physics_changed || self.mesh_key.as_ref() != Some(&mesh) {
            self.rebuild_meshes(device, s);
            self.mesh_key = Some(mesh);
        }
        let count = s.orbs.count.min(MAX_ORBS);
        let small = s.orbs.finish == OrbFinish::Snow || s.orbs.radius < SMALL_ORB;
        if self.orbs.as_ref().map(|o| (o.count, o.small)) != Some((count, small)) {
            self.rebuild_orbs(device, count, small);
        }
        self.glass_frame = Some((s.lift(), s.surface == Surface::CrystalGlass || s.faces.iter().any(|f| f.surface == Some(Surface::CrystalGlass)), s.orbs.finish == OrbFinish::Crystal));
        let dt = self.last_time.map_or(1.0 / 60.0, |t| time - t);
        self.last_time = Some(time);
        let dt = if (0.0..0.5).contains(&dt) { dt.min(1.0 / 30.0) } else { 0.0 };
        let h = dt / SUBSTEPS as f32;
        let (w, hgt) = (WALL_HEIGHT * s.aspect, WALL_HEIGHT);
        let pulse = if s.motion.active { s.motion.pulse } else { 0.0 };
        // Snow melts away on a strong beat or a touch (as set), over a second
        // and a half, then falls afresh and builds up again.
        let flakes = s.orbs.finish == OrbFinish::Snow;
        if flakes {
            let beat = s.orbs.melt & 1 != 0 && pulse > 0.75;
            let touched = s.orbs.melt & 2 != 0 && !s.touches.is_empty();
            if self.melt > 0.0 || beat || touched { self.melt += dt / 1.5; }
            if self.melt >= 1.0 {
                self.melt = 0.0;
                self.rebuild_orbs(device, count, true);
            }
        } else {
            self.melt = 0.0;
        }
        let (plane_n, plane_o) = s.plane.map_or(([0.0; 3], 0.0), |p| p);
        let (floor_top, floor_depth) = s.floor.unwrap_or((-1e4, -1e4));
        let o = &s.orbs;
        let params = Params {
            down: [s.down[0], s.down[1], s.down[2], s.gravity],
            counts: [count as f32, s.faces.len() as f32, h, time],
            bounds: [s.pane, floor_top, floor_depth, if s.wall { 1.0 } else { 0.0 }],
            plane: [plane_n[0], plane_n[1], plane_n[2], plane_o],
            kill: [-hgt * 0.5 - 2.0, w * 0.5 + 1.5, (s.pane.max(1.0)) + 2.0, o.hero],
            middle: [s.center[0], s.center[1], s.center[2], s.radius],
            spawn_c: [o.spawn.0[0], o.spawn.0[1], o.spawn.0[2], o.bounce],
            spawn_e: [o.spawn.1[0], o.spawn.1[1], o.spawn.1[2], o.friction],
            look: [s.lift(), if self.orbs.as_ref().is_some_and(|b| b.small) { self.shell_verts_lo } else { self.shell_verts } as f32, self.band_verts as f32, o.radius],
            drive: [pulse * 14.0, o.variety, 0.35, o.lifetime],
            input: [s.touches.len().min(MAX_TOUCHES) as f32, s.wet, STAMP_VERTS as f32, if s.wet > 0.0 { STAMPS as f32 } else { 0.0 }],
            touch: {
                let mut t = [[0.0f32; 4]; 16];
                for (i, touch) in s.touches.iter().take(MAX_TOUCHES).enumerate() {
                    let (at, vel) = s.output_to_world([touch[0], touch[1]], [touch[2], touch[3]]);
                    t[i * 2] = [at[0], at[1], at[2], touch[4]];
                    t[i * 2 + 1] = [vel[0], vel[1], vel[2], touch[5]];
                }
                t
            },
            // w: snow flakes (1 + how far melted).
            flags: [0.0, 0.0, 0.0, if flakes { 1.0 + self.melt.min(0.999) } else { 0.0 }],
        };
        self.update_swarm(device, queue, encoder, s, &params, h, 0);
        self.update_swarm(device, queue, encoder, s, &params, h, 1);
        let Some(orbs) = self.orbs.as_ref() else { return };
        if count == 0 {
            return;
        }
        // Throws: each new one takes an orb and sends it from the finger.
        for (number, [x, y, vx, vy]) in s.throws.iter().copied() {
            if number <= self.last_throw {
                continue;
            }
            let (at, vel) = s.output_to_world([x, y], [vx, vy]);
            let slot = (number.wrapping_mul(2_654_435_761) % count) as u64;
            let seed = ((number.wrapping_mul(747_796_405) >> 8) & 0xffff) as f32 / 65_536.0;
            let ball: [f32; 16] = [at[0], at[1], at[2], o.radius * (1.0 + (seed - 0.5) * o.variety * 0.7), vel[0], vel[1], vel[2], 0.0, seed, number as f32, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0];
            queue.write_buffer(&orbs.balls, slot * 64, bytemuck::cast_slice(&ball));
        }
        self.last_throw = self.last_throw.max(s.throws.iter().map(|t| t.0).max().unwrap_or(0));
        queue.write_buffer(&self.params, 0, bytemuck::bytes_of(&params));
        if h > 0.0 {
            for _ in 0..SUBSTEPS {
                encoder.copy_buffer_to_buffer(&orbs.balls, 0, &orbs.prev, 0, count as u64 * 64);
                let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Interactive Orbs Step"), timestamp_writes: None });
                pass.set_pipeline(&self.step);
                pass.set_bind_group(0, &orbs.step, &[]);
                pass.dispatch_workgroups(count.div_ceil(64), 1, 1);
            }
            self.stepped += 1;
        }
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Interactive Orbs Skin"), timestamp_writes: None });
        pass.set_pipeline(&self.skin_shell);
        pass.set_bind_group(0, &orbs.skin, &[]);
        pass.dispatch_workgroups((count * if orbs.small { self.shell_verts_lo } else { self.shell_verts }).div_ceil(64), 1, 1);
        if o.finish.materials(o.glow).1.is_some() {
            pass.set_pipeline(&self.skin_band);
            pass.set_bind_group(0, &orbs.band, &[]);
            pass.dispatch_workgroups((count * self.band_verts).div_ceil(64), 1, 1);
        }
        if s.wet > 0.0 {
            pass.set_pipeline(&self.skin_trail);
            pass.set_bind_group(0, &orbs.trail, &[]);
            pass.dispatch_workgroups((STAMPS * STAMP_VERTS).div_ceil(64), 1, 1);
        }
    }

    /// The swarm: its own copy of the stage's params (its count, grain
    /// size and spawn over the whole stage, no hero, no wet marks, no pair
    /// collisions, the curl drift), stepped and skinned like the orbs.
    fn update_swarm(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, encoder: &mut wgpu::CommandEncoder, s: &Settings, base: &Params, h: f32, which: usize) {
        let embers = which == 1;
        let w = if embers { &s.embers } else { &s.swarm };
        let count = w.count.min(MAX_SWARM);
        if count == 0 {
            self.swarms[which] = None;
            return;
        }
        let plexus = which == 0 && s.links > 0.0;
        let count = if plexus { count.min(MAX_PLEXUS) } else { count };
        if self.swarms[which].as_ref().map(|b| (b.count, b.links.is_some())) != Some((count, plexus)) {
            use wgpu::util::DeviceExt;
            let mut init = vec![[0.0f32; 16]; count as usize];
            for (i, b) in init.iter_mut().enumerate() {
                b[7] = -(i as f32 / count as f32) * 4.0 - 0.001;
            }
            let balls = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("Interactive Swarm"), contents: bytemuck::cast_slice(&init),
                usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC | wgpu::BufferUsages::COPY_DST,
            });
            let prev = device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("Interactive Swarm Prev"), size: count as u64 * 64,
                usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false,
            });
            let per = GRAIN.len() as u32;
            let idx: Vec<u32> = (0..count).flat_map(|o| self.grain_idx.iter().map(move |k| k + o * per)).collect();
            let mesh = GpuMesh {
                vertices: device.create_buffer(&wgpu::BufferDescriptor {
                    label: Some("Interactive Swarm Grains"), size: (count * per) as u64 * VERTEX_BYTES,
                    usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_SRC, mapped_at_creation: false,
                }),
                indices: device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("Interactive Swarm Grains"), contents: bytemuck::cast_slice(&idx), usage: wgpu::BufferUsages::INDEX }),
                index_count: idx.len() as u32,
                generation: 0,
            };
            let group = |pipeline: &wgpu::ComputePipeline, entries: &[(u32, &wgpu::Buffer)]| device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: None, layout: &pipeline.get_bind_group_layout(0),
                entries: &entries.iter().map(|(b, buf)| wgpu::BindGroupEntry { binding: *b, resource: buf.as_entire_binding() }).collect::<Vec<_>>(),
            });
            let params = &self.swarm_params[which];
            let step = group(&self.step, &[(0, params), (1, &balls), (2, &prev), (3, &self.blocks), (8, &self.stamps), (9, &self.stamp_head)]);
            let skin = group(&self.skin_shell, &[(0, params), (1, &balls), (4, &self.grain_t), (6, &mesh.vertices)]);
            let links = plexus.then(|| {
                let pairs = count * (count - 1) / 2;
                let idx: Vec<u32> = (0..pairs).flat_map(|q| [0, 1, 2, 0, 2, 3].map(|c| q * 4 + c)).collect();
                let lines = GpuMesh {
                    vertices: device.create_buffer(&wgpu::BufferDescriptor {
                        label: Some("Interactive Plexus Lines"), size: (pairs * 4).max(1) as u64 * VERTEX_BYTES,
                        usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_SRC, mapped_at_creation: false,
                    }),
                    indices: device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("Interactive Plexus Lines"), contents: bytemuck::cast_slice(&idx), usage: wgpu::BufferUsages::INDEX }),
                    index_count: idx.len() as u32,
                    generation: 0,
                };
                let bind = group(&self.skin_links, &[(0, params), (1, &balls), (7, &lines.vertices)]);
                (lines, bind)
            });
            self.swarms[which] = Some(SwarmBuffers { count, balls, prev, step, skin, mesh, links });
        }
        let Some(swarm) = self.swarms[which].as_ref() else { return };
        let (c, e) = (s.orbs.spawn.0, s.orbs.spawn.1);
        let wide = if s.wall { WALL_HEIGHT * s.aspect * 0.48 } else { e[0].max(s.radius * 0.5) };
        let mut p = *base;
        p.counts[0] = count as f32;
        p.kill[3] = 0.0;
        if embers {
            // Born along the bottom of the stage (the floor ledge, the blocks'
            // feet), rising: gravity turned round, so they gather under overhangs.
            let floor = s.floor.map_or(-WALL_HEIGHT * 0.45, |(top, _)| top + 0.1);
            let (bottom, depth) = if s.wall { (floor, 0.45) } else { (s.center[1] - s.radius * 0.3, s.radius * 0.3) };
            p.down = [-s.down[0], -s.down[1], -s.down[2], s.gravity.max(1.0) * w.gravity];
            p.spawn_c = [0.0, bottom, depth, 0.2];
            p.spawn_e = [wide, 0.05, 0.35, 0.05];
        } else if let Some((home, spread)) = w.home {
            // A cloud held over one spot, floating in front of the wall.
            p.down[3] = s.gravity * w.gravity;
            p.spawn_c = [home[0], home[1], home[2], 0.2];
            p.spawn_e = [spread * 0.5, spread * 0.7, spread * 0.3, 0.1];
        } else if plexus {
            // A plexus fills the stage, a little in front of the blocks.
            p.down[3] = s.gravity * w.gravity;
            p.spawn_c = [c[0] * 0.2, 0.0, c[2], 0.6];
            p.spawn_e = [wide * 0.9, WALL_HEIGHT * 0.38, e[2] + 0.25, 0.1];
        } else {
            // Spawn over the whole stage, high up, a little in front of the blocks.
            p.down[3] = s.gravity * w.gravity;
            p.spawn_c = [c[0] * 0.2, c[1], c[2], 0.35];
            p.spawn_e = [wide, e[1] + 0.4, e[2] + 0.25, 0.1];
        }
        p.look = [s.lift(), GRAIN.len() as f32, 0.0, w.size];
        p.drive = [base.drive[0] * 0.6, 0.6, if plexus { s.links } else { 0.0 }, w.lifetime];
        p.input[3] = 0.0;
        p.flags = [1.0, w.drift, 0.4, if w.figure && w.home.is_some() { -1.0 } else { 0.0 }];
        queue.write_buffer(&self.swarm_params[which], 0, bytemuck::bytes_of(&p));
        if h > 0.0 {
            for _ in 0..SUBSTEPS {
                encoder.copy_buffer_to_buffer(&swarm.balls, 0, &swarm.prev, 0, count as u64 * 64);
                let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Interactive Swarm Step"), timestamp_writes: None });
                pass.set_pipeline(&self.step);
                pass.set_bind_group(0, &swarm.step, &[]);
                pass.dispatch_workgroups(count.div_ceil(64), 1, 1);
            }
        }
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Interactive Swarm Skin"), timestamp_writes: None });
        pass.set_pipeline(&self.skin_shell);
        pass.set_bind_group(0, &swarm.skin, &[]);
        pass.dispatch_workgroups((count * GRAIN.len() as u32).div_ceil(64), 1, 1);
        if let Some((_, bind)) = swarm.links.as_ref() {
            pass.set_pipeline(&self.skin_links);
            pass.set_bind_group(0, bind, &[]);
            pass.dispatch_workgroups((count * (count - 1) * 2).div_ceil(64), 1, 1);
        }
    }

    /// Crystal blocks and orbs, refracting the lit frame: after the opaque
    /// surfaces, before the fog (`interactive_glass.rs`).
    pub(crate) fn encode_glass(&self, device: &wgpu::Device, queue: &wgpu::Queue, encoder: &mut wgpu::CommandEncoder, forge: &super::GhostForge, prepared: &super::PreparedFrame) {
        let mut cell = self.glass.borrow_mut();
        let Some((lift, blocks_glass, orbs_glass)) = self.glass_frame else {
            if let Some(pass) = cell.as_mut() { pass.release(); }
            return;
        };
        let world = self.world.iter().find(|(_, surface, backdrop)| *surface == Surface::CrystalGlass && !backdrop).map(|(m, _, _)| m).filter(|_| blocks_glass);
        let orbs = self.orbs.as_ref().filter(|o| o.count > 0 && orbs_glass);
        if world.is_none() && orbs.is_none() {
            // No crystal on the stage: give the frame copies back (the pipelines stay, for the next time).
            if let Some(pass) = cell.as_mut() { pass.release(); }
            return;
        }
        let pass = cell.get_or_insert_with(|| super::interactive_glass::GlassPass::new(device, &forge.lit_layout));
        let balls = self.orbs.as_ref().map_or(&self.blocks, |o| &o.balls);
        let uniform = super::interactive_glass::GlassUniform { lift: [lift, 1.52, 0.022, 0.035], absorb: [0.32, 0.1, 0.06, 0.0] };
        pass.encode(device, queue, encoder, &forge.targets, &prepared.lit_group, uniform, &self.blocks, balls, self.buffers_gen, (world, orbs.map(|o| &o.shell)));
    }

    /// The world and the orbs as forge draws (the world lifted like the orbs).
    pub(crate) fn draws<'a>(&'a self, s: &Settings) -> Vec<MeshDraw<'a>> {
        let lift = super::camera::translation([0.0, s.lift(), 0.0]);
        let id = super::camera::IDENTITY;
        // Crystal blocks are drawn by the glass pass, not here. A crystal
        // backdrop has nothing behind it to refract: it is drawn here, as dark glass.
        let mut out: Vec<MeshDraw<'a>> = self.world.iter().filter(|(_, surface, backdrop)| *surface != Surface::CrystalGlass || *backdrop).map(|(mesh, surface, backdrop)| {
            let mut material = surface.material();
            // The wall behind a sculpture recedes: the same stone, in shade.
            if *backdrop && s.look == Look::Sculpture {
                material.albedo = material.albedo.map(|c| c * 0.2);
                material.finish.micro_strength = 0.85;
            }
            MeshDraw { mesh, model: lift, prev_model: lift, material, casts_shadow: true, look: None, texture: None }
        }).collect();
        for (which, (swarm, color)) in self.swarms.iter().zip([s.swarm.color, s.embers.color]).enumerate() {
            let Some(swarm) = swarm.as_ref() else { continue };
            // Glowing grains: dark bodies, their light all emission (no shadows: thousands of specks).
            // A plexus is a few nodes and their lines: those do cast shadows on the wall.
            let glow = if s.motion.active { 0.8 + 0.4 * s.motion.swell + 0.5 * s.motion.pulse } else { 1.0 };
            let grain = Material { albedo: [0.02; 3], roughness: 0.5, metallic: 0.0, emissive: color.map(|c| c * glow), clearcoat: 0.0, fade: 0.0, finish: super::gbuffer::Finish::NONE };
            let plexus = swarm.links.is_some();
            let held = which == 0 && s.swarm.home.is_some() && s.shadows.is_some();
            let mut grain = grain;
            grain.finish.shadow_only = which == 0 && s.swarm.hidden;
            out.push(MeshDraw { mesh: &swarm.mesh, model: id, prev_model: id, material: grain, casts_shadow: plexus || held, look: None, texture: None });
            if let Some((lines, _)) = swarm.links.as_ref() {
                let line = Material { emissive: color.map(|c| c * glow * 0.55), ..grain };
                out.push(MeshDraw { mesh: lines, model: id, prev_model: id, material: line, casts_shadow: true, look: None, texture: None });
            }
        }
        if let Some(orbs) = self.orbs.as_ref().filter(|o| o.count > 0) {
            let (shell, band) = s.orbs.finish.materials(s.orbs.glow);
            let glow = if s.motion.active { 0.75 + 0.5 * s.motion.swell + 0.4 * s.motion.pulse } else { 1.0 };
            if s.orbs.finish != OrbFinish::Crystal {
                out.push(MeshDraw { mesh: &orbs.shell, model: id, prev_model: id, material: shell, casts_shadow: true, look: None, texture: None });
            }
            if let Some(band) = band {
                let band = Material { emissive: band.emissive.map(|c| c * glow), ..band };
                out.push(MeshDraw { mesh: &orbs.ring, model: id, prev_model: id, material: band, casts_shadow: false, look: None, texture: None });
            }
            // Wet marks: the stage's own material, darkened and glass-smooth
            // (wet stone darkens, wet metal only gets glossier), catching every highlight.
            if s.wet > 0.0 {
                let dry = s.surface.material();
                let darken = if dry.metallic > 0.5 { 0.85 } else { 0.5 };
                let wet = Material {
                    albedo: dry.albedo.map(|c| c * darken), roughness: dry.roughness.min(0.06), metallic: dry.metallic,
                    emissive: [0.0; 3], clearcoat: 1.0, fade: 0.0, finish: super::gbuffer::Finish::NONE,
                };
                out.push(MeshDraw { mesh: &self.trails, model: id, prev_model: id, material: wet, casts_shadow: false, look: None, texture: None });
            }
        }
        out
    }

    /// The glass pass's frame copies (tests: none while no crystal is on the stage).
    #[cfg(test)]
    pub(crate) fn glass_copies(&self) -> bool {
        self.glass.borrow().as_ref().is_some_and(|g| g.holds_copies())
    }

    /// Read the swarm back (tests).
    #[cfg(test)]
    pub(crate) fn read_swarm(&self, device: &wgpu::Device, queue: &wgpu::Queue) -> Vec<[f32; 16]> {
        let Some(swarm) = self.swarms[0].as_ref() else { return Vec::new() };
        let size = swarm.count as u64 * 64;
        let staging = device.create_buffer(&wgpu::BufferDescriptor { label: None, size, usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        let mut encoder = device.create_command_encoder(&Default::default());
        encoder.copy_buffer_to_buffer(&swarm.balls, 0, &staging, 0, size);
        queue.submit([encoder.finish()]);
        staging.slice(..).map_async(wgpu::MapMode::Read, |_| {});
        let _ = device.poll(wgpu::PollType::wait_indefinitely());
        let mapped = staging.slice(..).get_mapped_range().expect("mapped swarm");
        bytemuck::cast_slice::<u8, [f32; 16]>(&mapped).to_vec()
    }

    /// Read the orbs back (tests): position and radius of each.
    #[cfg(test)]
    pub(crate) fn read_orbs(&self, device: &wgpu::Device, queue: &wgpu::Queue) -> Vec<[f32; 16]> {
        let Some(orbs) = self.orbs.as_ref() else { return Vec::new() };
        let size = orbs.count as u64 * 64;
        let staging = device.create_buffer(&wgpu::BufferDescriptor { label: None, size, usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        let mut encoder = device.create_command_encoder(&Default::default());
        encoder.copy_buffer_to_buffer(&orbs.balls, 0, &staging, 0, size);
        queue.submit([encoder.finish()]);
        staging.slice(..).map_async(wgpu::MapMode::Read, |_| {});
        let _ = device.poll(wgpu::PollType::wait_indefinitely());
        let mapped = staging.slice(..).get_mapped_range().expect("mapped orbs");
        bytemuck::cast_slice::<u8, [f32; 16]>(&mapped).to_vec()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_concave_outline_triangulates_inside_itself() {
        let l = [[0.0, 0.0], [2.0, 0.0], [2.0, 1.0], [1.0, 1.0], [1.0, 2.0], [0.0, 2.0]];
        let tris = triangulate(&l);
        assert_eq!(tris.len(), 4);
        let area: f32 = tris.iter().map(|t| {
            let (a, b, c) = (l[t[0] as usize], l[t[1] as usize], l[t[2] as usize]);
            ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) * 0.5
        }).sum();
        assert!((area - 3.0).abs() < 1e-4, "area {area}");
    }

    #[test]
    fn a_beveled_prism_has_a_chamfer_between_front_and_sides() {
        let face = Face { origin: [0.0; 3], u: [1.0, 0.0, 0.0], v: [0.0, 1.0, 0.0], points: vec![[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]], depth: 0.5, surface: None };
        let (mut v, mut i) = (Vec::new(), Vec::new());
        beveled_prism(&face, 0.03, false, 0, &mut v, &mut i);
        // Front cap inset by the bevel, at the face.
        assert!(v.iter().any(|x| (x.position[0] - 0.03).abs() < 1e-5 && (x.position[1] - 0.03).abs() < 1e-5 && x.position[2] == 0.0));
        // Chamfer normals lean 45 degrees out of the face.
        assert!(v.iter().any(|x| (x.normal[2] - std::f32::consts::FRAC_1_SQRT_2).abs() < 1e-4 && x.normal[0].abs() > 0.7));
        // Sides reach back to the depth.
        assert!(v.iter().any(|x| (x.position[2] + 0.5).abs() < 1e-5));
        assert_eq!(i.len() % 3, 0);
    }

    #[test]
    fn a_wall_laid_out_at_aspect_one_widens_to_the_output() {
        let s = Settings::parse(&json!({ "aspectFree": true, "faces": [{ "origin": [1, 0, 0.3], "u": [1, 0, 0], "v": [0, 1, 0], "depth": 0.3,
            "points": [[-0.5, 0], [0.5, 0], [0.5, 1], [-0.5, 1]] }] }));
        assert_eq!(s.aspect, 1.0);
        let w = s.at_aspect(2.0);
        assert_eq!(w.aspect, 2.0);
        assert!((w.faces[0].origin[0] - 2.0).abs() < 1e-6);
        assert!((w.faces[0].points[1][0] - 1.0).abs() < 1e-6 && (w.faces[0].points[2][1] - 1.0).abs() < 1e-6);
    }

    #[test]
    fn legacy_finishes_and_saved_scenes_map_to_presets() {
        assert_eq!(Surface::parse("stone"), Surface::Limestone);
        assert_eq!(Surface::parse("light"), Surface::RealObject);
        assert_eq!(Surface::parse("glass"), Surface::CrystalGlass);
        assert_eq!(Surface::parse("crystal-glass"), Surface::CrystalGlass);
        let s = Settings::parse(&json!({ "look": "effects", "surface": "chrome" }));
        assert_eq!(s.surface, Surface::RealObject);
        assert!(s.wall && s.floor.is_some() && s.plane.is_some());
        let room = Settings::parse(&json!({ "mode": "room", "plane": null, "floor": false }));
        assert!(!room.wall && room.plane.is_none() && room.floor.is_none());
    }

    #[test]
    fn the_scene_brings_taa_haze_and_dust_and_real_objects_drop_the_ambient() {
        let lit = scene(&json!({ "look": "sculpture" }), None);
        assert_eq!(lit["optics"]["taa"], json!(true));
        assert!(lit["fog"]["density"].as_f64().unwrap() > 0.0);
        assert!(lit["producers"].as_array().unwrap().iter().any(|p| p["kind"] == "particleSystem"));
        let dark = scene(&json!({ "look": "realObjects" }), None);
        // The effects keep the studio's light; the real objects skip it (catcher), so nothing floods them.
        assert_eq!(dark["ambient"]["strips"], json!(0.12));
        assert_eq!(dark["fog"]["ambient"], json!(0.0));
        assert!(Surface::RealObject.material().finish.catcher);
    }

    #[test]
    fn shadows_come_from_a_wall_light_the_objects_take_and_a_plexus_or_spirit_is_parsed() {
        let s = Settings::parse(&json!({ "look": "realObjects", "shadows": { "light": 0.2, "soft": 0.5 },
            "swarm": { "count": 500, "links": 0.6, "center": [-1.0, 0.5, 0.9], "spread": 0.7 } }));
        let rig = s.rig();
        // First (so it always has a shadow map), casting shadows, and an effect light: the catchers take it.
        assert!(rig[0].casts_shadow && rig[0].softness > 0.0);
        assert!(rig[1..].iter().take(2).all(|l| l.softness < 0.0));
        assert_eq!(s.links, 0.6);
        assert_eq!(s.swarm.home, Some(([-1.0, 0.5, 0.9], 0.7)));
        // No light asked for: no wall light, and nothing else lights the objects.
        let none = Settings::parse(&json!({ "look": "realObjects", "shadows": { "light": 0 } }));
        assert!(none.shadows.is_none() && none.rig().iter().all(|l| l.softness < 0.0));
        // Outside real objects the wall light is not added.
        assert_eq!(Settings::parse(&json!({ "look": "sculpture", "shadows": { "light": 0.2 } })).rig().len(), Settings::parse(&json!({ "look": "sculpture" })).rig().len());
    }

    #[test]
    fn on_real_objects_the_rig_lights_only_the_effects_and_firelight_reaches_the_objects() {
        let real = Settings::parse(&json!({ "look": "realObjects", "practical": 0.5, "embers": { "count": 2000 } }));
        let rig = real.rig();
        // Key, rim and practical: marked rig (negative softness), skipped by the catchers.
        assert!(rig[..3].iter().all(|l| l.softness < 0.0));
        // The embers' firelight is the effect's own: it lights the real objects.
        assert!(rig.last().unwrap().softness > 0.0);
        let sculpture = Settings::parse(&json!({ "look": "sculpture", "practical": 0.5 }));
        assert!(sculpture.rig().iter().all(|l| l.softness > 0.0));
    }

    #[test]
    fn a_throw_sends_an_orb_from_the_finger_and_touches_map_onto_the_spawn_plane() {
        let Some(gpu) = super::super::test_gpu() else { eprintln!("no GPU adapter: skipped"); return };
        let mut s = Settings::parse(&json!({ "aspectFree": true, "orbs": { "count": 32, "radius": 0.08 },
            "input": { "throws": [{ "n": 5, "x": 0.5, "y": 0.5, "vx": 0, "vy": 0 }], "pointers": [{ "x": 0.5, "y": 0.5, "tool": "attract" }] } })).at_aspect(16.0 / 9.0);
        assert_eq!(s.touches.len(), 1);
        let (at, _) = s.output_to_world([0.5, 0.5], [0.0, 0.0]);
        assert!(at[0].abs() < 1e-4 && at[1].abs() < 1e-4, "the middle of the output is the middle of the wall: {at:?}");
        let mut engine = Engine::new(&gpu.device);
        let mut encoder = gpu.device.create_command_encoder(&Default::default());
        engine.update(&gpu.device, &gpu.queue, &mut encoder, &s, 0.0);
        gpu.queue.submit([encoder.finish()]);
        let orbs = engine.read_orbs(&gpu.device, &gpu.queue);
        assert!(orbs.iter().any(|b| b[3] > 0.0 && b[9] == 5.0 && (b[0] - at[0]).abs() < 0.05 && (b[1] - at[1]).abs() < 0.05), "a thrown orb at the finger");
        // The same throw listed again next frame spawns nothing more.
        s.throws.clear();
        assert_eq!(engine.last_throw, 5);
    }

    #[test]
    fn orbs_fall_land_on_a_block_and_stay_in_the_world() {
        let Some(gpu) = super::super::test_gpu() else { eprintln!("no GPU adapter: skipped"); return };
        // One wide ledge across the middle of the wall, 0.6 m deep.
        let s = Settings::parse(&json!({
            "faces": [{ "origin": [0, 0, 0.6], "u": [1, 0, 0], "v": [0, 1, 0], "depth": 0.6,
                "points": [[-3.0, -0.2], [3.0, -0.2], [3.0, 0.0], [-3.0, 0.0]] }],
            "orbs": { "count": 64, "radius": 0.08, "spawn": { "center": [0, 1.5, 0.3], "extent": [1.5, 0.1, 0.2] } },
        }));
        let mut engine = Engine::new(&gpu.device);
        for f in 0..300 {
            let mut encoder = gpu.device.create_command_encoder(&Default::default());
            engine.update(&gpu.device, &gpu.queue, &mut encoder, &s, f as f32 / 60.0);
            gpu.queue.submit([encoder.finish()]);
        }
        let orbs = engine.read_orbs(&gpu.device, &gpu.queue);
        assert_eq!(orbs.len(), 64);
        let resting = orbs.iter().filter(|b| b[3] > 0.0 && b[7] >= 0.0 && b[1] > -0.05 && b[1] < 0.6 && b[2] < 0.7).count();
        assert!(resting > 20, "orbs resting on the ledge: {resting}");
        for b in &orbs {
            assert!(b.iter().all(|x| x.is_finite()));
            // Never inside the ledge.
            if b[3] > 0.0 && b[2] > 0.05 && b[2] < 0.55 && b[0].abs() < 2.8 {
                assert!(b[1] > -0.2 + 0.0 || b[1] < -0.2 - b[3] * 0.5, "orb inside the ledge: {b:?}");
            }
        }
    }

    #[test]
    fn a_look_change_keeps_the_orbs_where_they_are_and_a_new_shape_starts_them_again() {
        let Some(gpu) = super::super::test_gpu() else { eprintln!("no GPU adapter: skipped"); return };
        let base = json!({
            "faces": [{ "origin": [0, 0, 0.6], "u": [1, 0, 0], "v": [0, 1, 0], "depth": 0.6,
                "points": [[-3.0, -0.2], [3.0, -0.2], [3.0, 0.0], [-3.0, 0.0]] }],
            "orbs": { "count": 64, "radius": 0.08, "spawn": { "center": [0, 1.5, 0.3], "extent": [1.5, 0.1, 0.2] } },
        });
        let mut engine = Engine::new(&gpu.device);
        let run = |engine: &mut Engine, s: &Settings, from: u32, frames: u32| {
            for f in from..from + frames {
                let mut encoder = gpu.device.create_command_encoder(&Default::default());
                engine.update(&gpu.device, &gpu.queue, &mut encoder, s, f as f32 / 60.0);
                gpu.queue.submit([encoder.finish()]);
            }
        };
        run(&mut engine, &Settings::parse(&base), 0, 120);
        let before = engine.read_orbs(&gpu.device, &gpu.queue);
        // Every look change at once: material, backdrop, orb finish, glow, bevel, light, haze, wet.
        let mut look = base.clone();
        let o = look.as_object_mut().unwrap();
        for (k, v) in [("surface", json!("brass")), ("wallSurface", json!("chrome")), ("bevel", json!(0.07)), ("keyAzimuth", json!(60)), ("keyElevation", json!(40)),
            ("keyColor", json!([0.2, 0.4, 1.0])), ("rimColor", json!([1.0, 0.2, 0.2])), ("haze", json!(0.1)), ("gobo", json!(0.1)), ("wet", json!(20))] {
            o.insert(k.into(), v);
        }
        o.get_mut("orbs").unwrap().as_object_mut().unwrap().insert("finish".into(), json!("emissive"));
        o.get_mut("orbs").unwrap().as_object_mut().unwrap().insert("glow".into(), json!([3.0, 0.2, 1.0]));
        let looked = Settings::parse(&look);
        // One frame with the new look: positions carry on from where they were (no respawn).
        run(&mut engine, &looked, 120, 1);
        let after = engine.read_orbs(&gpu.device, &gpu.queue);
        let alive: Vec<_> = before.iter().zip(&after).filter(|(b, _)| b[3] > 0.0 && b[7] >= 0.0).collect();
        assert!(alive.len() > 20, "orbs alive before the change: {}", alive.len());
        let moved_far = alive.iter().filter(|(b, a)| ((a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2) + (a[2] - b[2]).powi(2)).sqrt() > 0.3).count();
        assert_eq!(moved_far, 0, "a look change must not respawn orbs");
        // A new shape is new physics: the orbs start again.
        let mut moved = look.clone();
        moved["faces"][0]["origin"] = json!([0, -0.5, 0.6]);
        run(&mut engine, &Settings::parse(&moved), 121, 1);
        let fresh = engine.read_orbs(&gpu.device, &gpu.queue);
        assert!(fresh.iter().filter(|b| b[7] < 0.0).count() > 32, "a geometry change starts the orbs again");
    }

    #[test]
    fn the_key_direction_defaults_to_the_rigs_own_key() {
        let plain = Settings::parse(&json!({}));
        let aimed = Settings::parse(&json!({ "keyAzimuth": KEY_AZIMUTH, "keyElevation": KEY_ELEVATION }));
        let (a, b) = (plain.rig()[0].position, aimed.rig()[0].position);
        for k in 0..3 { assert!((a[k] - b[k]).abs() < 0.05, "key {a:?} vs {b:?}"); }
        let high = Settings::parse(&json!({ "keyAzimuth": 0, "keyElevation": 80 }));
        assert!(high.rig()[0].position[2] > a[2] + 1.0, "a high key stands off the wall");
        // Quality: low trims the dust and the reflections.
        let low = scene(&json!({ "look": "sculpture" }), Some("low"));
        assert!(low["optics"]["ssr"].as_f64().unwrap() < 0.6);
        assert_eq!(scene(&json!({}), Some("balanced"))["optics"]["ssr"], scene(&json!({}), None)["optics"]["ssr"]);
    }

    #[test]
    fn crystal_off_gives_the_glass_copies_back() {
        let Some(gpu) = super::super::test_gpu() else { eprintln!("no GPU adapter: skipped"); return };
        let (w, h) = (320u32, 180u32);
        let out = gpu.device.create_texture(&wgpu::TextureDescriptor {
            label: None, size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 }, mip_level_count: 1, sample_count: 1,
            dimension: wgpu::TextureDimension::D2, format: super::super::optics::OUTPUT_FORMAT,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC, view_formats: &[],
        });
        let view = out.create_view(&Default::default());
        let mut layer = super::super::layer::ForgeLayer::new(&gpu.device, &gpu.queue, w, h, super::super::optics::OUTPUT_FORMAT);
        let desc = |surface: &str| super::super::layer::ForgeSceneDesc::from_params(&json!({ "apparition": { "interactiveStage": {
            "aspectFree": true, "surface": surface,
            "faces": [{ "origin": [0, 0, 0.5], "u": [1, 0, 0], "v": [0, 1, 0], "depth": 0.5, "points": [[-1.5, -0.3], [1.5, -0.3], [1.5, 0.0], [-1.5, 0.0]] }],
            "orbs": { "count": 16 } } } }));
        let mut t = 0.0;
        for (surface, copies) in [("crystal-glass", true), ("obsidian", false), ("crystal-glass", true), ("obsidian", false)] {
            let d = desc(surface);
            for _ in 0..3 {
                t += 1.0 / 60.0;
                let mut encoder = gpu.device.create_command_encoder(&Default::default());
                layer.render(&gpu.device, &gpu.queue, &mut encoder, &d, t, &view, None, None);
                gpu.queue.submit([encoder.finish()]);
            }
            assert_eq!(layer.interactive_glass_copies(), Some(copies), "{surface}");
        }
    }

    #[test]
    fn beams_sweep_the_stage_and_swing_to_a_touch() {
        let none = Settings::parse(&json!({}));
        let base = none.rig().len();
        let mut s = Settings::parse(&json!({ "beams": { "count": 3, "power": 1.5 } }));
        assert_eq!(s.rig().len(), base + 3);
        let a = s.rig()[base].target;
        s.time = 1.0;
        let b = s.rig()[base].target;
        assert!(sub(a, b).iter().any(|x| x.abs() > 0.05), "the beams sweep");
        let touched = Settings::parse(&json!({ "aspectFree": true, "beams": { "count": 1 }, "input": { "pointers": [{ "x": 0.5, "y": 0.5, "tool": "attract" }] } })).at_aspect(16.0 / 9.0);
        let (at, _) = touched.output_to_world([0.5, 0.5], [0.0, 0.0]);
        let aim = touched.rig().last().unwrap().target;
        assert!((aim[0] - at[0]).abs() < 1e-3 && (aim[1] - at[1] - touched.lift()).abs() < 1e-3, "a beam swings to the finger");
    }

    #[test]
    fn the_swarm_lands_on_the_blocks_and_passes_through_itself() {
        let Some(gpu) = super::super::test_gpu() else { eprintln!("no GPU adapter: skipped"); return };
        let s = Settings::parse(&json!({
            "faces": [{ "origin": [0, 0, 0.6], "u": [1, 0, 0], "v": [0, 1, 0], "depth": 0.6, "points": [[-3.0, -0.2], [3.0, -0.2], [3.0, 0.0], [-3.0, 0.0]] }],
            "orbs": { "count": 0, "spawn": { "center": [0, 1.5, 0.3], "extent": [1.5, 0.1, 0.2] } },
            "swarm": { "count": 2048, "size": 0.02, "gravity": 1.0, "drift": 0.0 },
        }));
        assert_eq!(s.swarm.count, 2048);
        let mut engine = Engine::new(&gpu.device);
        for f in 0..360 {
            let mut encoder = gpu.device.create_command_encoder(&Default::default());
            engine.update(&gpu.device, &gpu.queue, &mut encoder, &s, f as f32 / 60.0);
            gpu.queue.submit([encoder.finish()]);
        }
        let grains = engine.read_swarm(&gpu.device, &gpu.queue);
        assert_eq!(grains.len(), 2048);
        assert!(grains.iter().all(|b| b.iter().all(|x| x.is_finite())));
        let on_ledge = grains.iter().filter(|b| b[3] > 0.0 && b[7] >= 0.0 && b[2] > 0.05 && b[2] < 0.55 && b[0].abs() < 2.9 && b[1] > -0.02 && b[1] < 0.15).count();
        assert!(on_ledge > 200, "grains resting on the ledge: {on_ledge}");
        let inside = grains.iter().filter(|b| b[3] > 0.0 && b[2] > 0.05 && b[2] < 0.55 && b[0].abs() < 2.9 && b[1] < -0.03 && b[1] > -0.17).count();
        assert!(inside < 20, "grains inside the ledge: {inside}");
    }

    #[test]
    fn embers_rise_and_goo_wells_follow_the_touches() {
        let s = Settings::parse(&json!({ "aspectFree": true, "embers": { "count": 3000 },
            "goo": { "count": 40, "finish": "chrome" },
            "input": { "pointers": [{ "x": 0.25, "y": 0.5, "tool": "attract" }, { "x": 0.75, "y": 0.5, "tool": "repel" }] } })).at_aspect(16.0 / 9.0);
        assert_eq!(s.embers.count, 3000);
        // A firelight joins the rig.
        let plain = Settings::parse(&json!({})).rig().len();
        assert_eq!(Settings::parse(&json!({ "embers": { "count": 100 } })).rig().len(), plain + 1);
        let scene = s.scene(&json!({}), None);
        let goo = scene["producers"].as_array().unwrap().iter().find(|p| p["kind"] == "goo").expect("goo on the stage");
        let (well, _) = s.output_to_world([0.25, 0.5], [0.0, 0.0]);
        assert!((goo["center"][0].as_f64().unwrap() as f32 - well[0]).abs() < 1e-3, "the home follows the pulling touch");
        assert_eq!(goo["colliders"].as_array().unwrap().len(), 1, "the repelling touch parts it");
        assert!(Settings::parse(&json!({ "goo": { "count": 0 } })).goo.is_none());
        let Some(gpu) = super::super::test_gpu() else { return };
        let rising = Settings::parse(&json!({ "orbs": { "count": 0 }, "embers": { "count": 1024, "drift": 0.0, "rise": 0.5 } }));
        let mut engine = Engine::new(&gpu.device);
        for f in 0..90 {
            let mut encoder = gpu.device.create_command_encoder(&Default::default());
            engine.update(&gpu.device, &gpu.queue, &mut encoder, &rising, f as f32 / 60.0);
            gpu.queue.submit([encoder.finish()]);
        }
        assert!(engine.swarms[1].is_some() && engine.swarms[0].is_none());
    }
}
