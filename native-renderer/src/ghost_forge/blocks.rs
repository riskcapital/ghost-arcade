//! Map Blocks: a mapped facade of beveled stones in front of a recessed room.
//!
//! The wall is one topology, built when the layout changes: convex cells
//! that tile the elevation exactly, their shared edges and neighbours, and
//! rest vertices (sculpted and flush positions, face part, the room point
//! each face looks into). Each frame the CPU poses every cell once (its
//! behavior, the wave, locks and roles) and `blocks.wgsl` skins the rest
//! vertices into the mesh that the shadow and surface passes both draw.
//!
//! The room is a plane behind the wall showing a live layer, darkened where
//! the stones shadow it from the key. The stones' bevels and returns pick up
//! the room's color where a neighbour has moved and opened the seam.
//!
//! Spaces: elevation UV (0..1 from top left) is where the app authors;
//! facade metres put the wall at z = 0 (positive z toward the audience),
//! `FACADE_HEIGHT` tall and as wide as the frame's aspect, and the camera is
//! solved so the rest wall fills the frame exactly.

use serde_json::Value;

use super::camera::{mul, translation, Camera, Mat4, IDENTITY};
use super::gbuffer::{GpuMesh, Material, MeshDraw, ModelLook, Vertex, VERTEX_BYTES};
use super::kinetic::AsymmetricMemory;
use super::SpotLight;

/// Wall height in metres (scale for light, shadow bias and depth).
pub(crate) const FACADE_HEIGHT: f32 = 4.0;
/// The wall's centre height: its foot clear of the forge's floor occlusion.
const FACADE_CENTER_Y: f32 = 0.6 + FACADE_HEIGHT * 0.5;
pub(crate) const MAX_CELLS: usize = 2048;
/// `ModelLook::mode` the surface pass reads as a Map Blocks surface.
pub(crate) const LOOK_MODE: u32 = 40;
const SHADER: &str = include_str!("blocks.wgsl");

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub(crate) enum Layout {
    Grid,
    Brick,
    Louvers,
    Hex,
    Voronoi,
    Triangles,
    Ashlar,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Behavior {
    Crumble,
    Explode,
    Louvers,
    Pistons,
    /// Hinged stones (Domino Flip).
    Tiles,
    /// Alternating geometric origami fold along shared edges.
    Origami,
    /// Concentric seismic ripple wave tilting stones along the slope.
    Ripple,
    /// Stones spiral inward toward a glowing portal chamber.
    Vortex,
    Gills,
    Suture,
    FaultChoir,
    Vesper,
    SplitFlap,
    /// Pure Cinema-4D-grade kinetic architectural relief wave (no gaps).
    Sculpt,
    /// Clean 3D scale-to-zero dissolve revealing transparent void below.
    Dissolve,
    /// Staggered architectural bars/blocks sliding & retracting like a curtain.
    Curtain,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum PlayMode {
    Manual,
    PingPong,
    Loop,
    Once,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Ease {
    Smooth,
    Bounce,
    Sharp,
    Linear,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub(crate) enum Symmetry {
    Off,
    MirrorX,
    MirrorY,
    Quad,
    Radial6,
    Radial8,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum WaveShape {
    Radial,
    Linear,
    Noise,
    Rings,
    Diamond,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Room {
    /// A live layer on the recessed plane.
    Layer,
    /// Nothing: the opening is transparent (reveals layers below).
    Alpha,
    /// Pure pitch-black gallery void (opaque black, standalone art).
    Black,
    /// A standalone glowing room.
    Glow,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Role {
    /// Never moves; casts shadows.
    Structure,
    /// Always moves, inside a locked perimeter too.
    Mover,
    /// No masonry: the room shows.
    Opening,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Settings {
    pub(crate) layout: Layout,
    pub(crate) cols: u32,
    pub(crate) rows: u32,
    /// Louver blades run across (rows) instead of up (columns).
    pub(crate) horizontal: bool,
    /// Thickness in cell widths.
    pub(crate) depth: f32,
    /// Chamfer width, fraction of the cell's smaller side.
    pub(crate) bevel: f32,
    /// Groove darkness 0..1.
    pub(crate) grout: f32,
    pub(crate) behavior: Behavior,
    pub(crate) play_mode: PlayMode,
    pub(crate) ease: Ease,
    /// Whether the built-in transport is actively playing.
    pub(crate) playing: bool,
    /// Transport phase offset (seconds) used for One-Shot / Retrigger.
    pub(crate) play_origin: f32,
    pub(crate) symmetry: Symmetry,
    pub(crate) wave_shape: WaveShape,
    pub(crate) open: f32,
    /// 0 top, 1 bottom, 2 left, 3 right.
    pub(crate) hinge: u8,
    /// Louver turn at Open = 1, degrees.
    pub(crate) turn: f32,
    /// Piston travel in cell widths (negative: into the wall).
    pub(crate) extrusion: f32,
    pub(crate) speed: f32,
    pub(crate) radial: bool,
    /// Linear wave direction, degrees (0: left to right, 90: top down).
    pub(crate) wave_angle: f32,
    pub(crate) wave_origin: [f32; 2],
    pub(crate) spread: f32,
    pub(crate) lock: f32,
    /// Perimeter width in cells.
    pub(crate) lock_width: f32,
    pub(crate) jagged: f32,
    pub(crate) regions: Vec<(Role, [f32; 4])>,
    pub(crate) gravity: f32,
    pub(crate) tumble: f32,
    pub(crate) audio: f32,
    pub(crate) memory: f32,
    /// Native bass and kick (set by the core each frame).
    pub(crate) bands: [f32; 2],
    /// Smooth music from the app (`audioMotion`): rate glides speed, swell/pulse breathe openings without strobing.
    pub(crate) motion: super::kinetic::AudioMotion,
    pub(crate) seed: u32,
    /// Exact rest: one flat front at Open = 0, seams fade in with travel.
    pub(crate) exact: bool,
    pub(crate) room: Room,
    /// Room plane depth behind the front, cell widths.
    pub(crate) cavity: f32,
    pub(crate) room_gain: f32,
    pub(crate) room_shadow: f32,
    pub(crate) bounce: f32,
    pub(crate) seam_glow: f32,
    pub(crate) recess_ao: f32,
    pub(crate) glow_color: [f32; 3],
    pub(crate) material: Material,
    /// 0 near-orthographic .. 1 wide lens.
    pub(crate) perspective: f32,
    /// Key azimuth (negative: from the left) and elevation, degrees.
    pub(crate) light_angle: f32,
    pub(crate) light_elevation: f32,
    pub(crate) light_color: [f32; 3],
    pub(crate) light_power: f32,
    pub(crate) softness: f32,
    /// Subtle per-stone Z relief jitter in cell widths when sculpted.
    pub(crate) relief: f32,
    /// Grazing bevel rim light multiplier (0..3).
    pub(crate) rim_power: f32,
    /// Dynamic interior chamber light shining outward through cracks (0..3).
    pub(crate) chamber_light: f32,
    /// Real blurred room transmission on front faces (0 opaque .. 1 frosted glass).
    pub(crate) translucency: f32,
}

fn num(v: &Value, key: &str, min: f32, max: f32, fallback: f32) -> f32 {
    v.get(key).and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite()).map_or(fallback, |x| x.clamp(min, max))
}

fn rgb(v: &Value, key: &str, fallback: [f32; 3]) -> [f32; 3] {
    match v.get(key).and_then(Value::as_array) {
        Some(a) if a.len() >= 3 => std::array::from_fn(|i| a[i].as_f64().map_or(fallback[i], |x| (x as f32).clamp(0.0, 64.0))),
        _ => fallback,
    }
}

impl Settings {
    pub(crate) fn parse(v: &Value) -> Self {
        let text = |key: &str| v.get(key).and_then(Value::as_str).unwrap_or("");
        let layout = match text("layout") {
            "brick" => Layout::Brick,
            "louvers" => Layout::Louvers,
            "hex" => Layout::Hex,
            "voronoi" => Layout::Voronoi,
            "triangles" => Layout::Triangles,
            "ashlar" => Layout::Ashlar,
            _ => Layout::Grid,
        };
        let behavior = match text("behavior") {
            "crumble" => Behavior::Crumble,
            "explode" => Behavior::Explode,
            "louvers" => Behavior::Louvers,
            "pistons" => Behavior::Pistons,
            "origami" => Behavior::Origami,
            "ripple" => Behavior::Ripple,
            "vortex" => Behavior::Vortex,
            "suture" => Behavior::Suture,
            "faultChoir" => Behavior::FaultChoir,
            "vesper" => Behavior::Vesper,
            "gills" => Behavior::Gills,
            "splitFlap" => Behavior::SplitFlap,
            "sculpt" => Behavior::Sculpt,
            "dissolve" => Behavior::Dissolve,
            "curtain" => Behavior::Curtain,
            _ => Behavior::Tiles,
        };
        let play_mode = match text("playMode") {
            "pingpong" => PlayMode::PingPong,
            "loop" => PlayMode::Loop,
            "once" => PlayMode::Once,
            _ => PlayMode::Manual,
        };
        let ease = match text("ease") {
            "bounce" => Ease::Bounce,
            "sharp" => Ease::Sharp,
            "linear" => Ease::Linear,
            _ => Ease::Smooth,
        };
        let symmetry = match text("symmetry") {
            "mirrorX" => Symmetry::MirrorX,
            "mirrorY" => Symmetry::MirrorY,
            "quad" => Symmetry::Quad,
            "radial6" => Symmetry::Radial6,
            "radial8" => Symmetry::Radial8,
            _ => Symmetry::Off,
        };
        let wave_shape = match text("waveShape") {
            "radial" => WaveShape::Radial,
            "noise" => WaveShape::Noise,
            "rings" => WaveShape::Rings,
            "diamond" => WaveShape::Diamond,
            _ => WaveShape::Linear,
        };
        let room = match text("room") {
            "alpha" => Room::Alpha,
            "black" => Room::Black,
            "glow" => Room::Glow,
            _ => Room::Layer,
        };
        let m = v.get("material").unwrap_or(&Value::Null);
        let regions = v.get("regions").and_then(Value::as_array).map_or_else(Vec::new, |list| {
            list.iter()
                .filter_map(|r| {
                    let role = match r.get("role").and_then(Value::as_str)? {
                        "structure" => Role::Structure,
                        "mover" => Role::Mover,
                        "opening" => Role::Opening,
                        _ => return None,
                    };
                    let rect = r.get("rect")?.as_array()?;
                    let at = |i: usize| rect.get(i).and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite());
                    Some((role, [at(0)?, at(1)?, at(2)?, at(3)?]))
                })
                .take(4096)
                .collect()
        });
        let origin = v.get("waveOrigin").and_then(Value::as_array);
        let o = |i: usize, d: f32| origin.and_then(|a| a.get(i)).and_then(Value::as_f64).map_or(d, |x| (x as f32).clamp(-1.0, 2.0));
        let mut s = Self {
            layout,
            cols: num(v, "cols", 1.0, 64.0, 6.0).round() as u32,
            rows: num(v, "rows", 1.0, 64.0, 4.0).round() as u32,
            horizontal: text("louverAxis") == "horizontal",
            depth: num(v, "depth", 0.05, 3.0, 0.5),
            bevel: num(v, "bevel", 0.0, 0.3, 0.06),
            grout: num(v, "grout", 0.0, 1.0, 0.3),
            behavior,
            play_mode,
            ease,
            playing: v.get("playing").and_then(Value::as_bool).unwrap_or(false),
            play_origin: num(v, "playOrigin", -1.0e6, 1.0e6, 0.0),
            symmetry,
            wave_shape,
            open: num(v, "open", 0.0, 1.0, 0.0),
            hinge: match text("hinge") {
                "bottom" => 1,
                "left" => 2,
                "right" => 3,
                _ => 0,
            },
            turn: num(v, "turn", 0.0, 360.0, 90.0),
            extrusion: num(v, "extrusion", -3.0, 3.0, 0.6),
            speed: num(v, "speed", 0.0, 4.0, 0.5),
            radial: text("waveShape") == "radial",
            wave_angle: num(v, "waveAngle", -360.0, 360.0, 90.0),
            wave_origin: [o(0, 0.5), o(1, 0.5)],
            spread: num(v, "waveSpread", 0.0, 0.95, 0.5),
            lock: num(v, "perimeterLock", 0.0, 1.0, 0.0),
            lock_width: num(v, "perimeterWidth", 0.0, 16.0, 1.0),
            jagged: num(v, "perimeterJagged", 0.0, 1.0, 0.0),
            regions,
            gravity: num(v, "gravity", 0.0, 3.0, 1.0),
            tumble: num(v, "tumble", 0.0, 3.0, 1.0),
            audio: num(v, "audio", 0.0, 2.0, 0.0),
            memory: num(v, "memory", 0.0, 1.0, 0.4),
            bands: [0.0; 2],
            motion: super::kinetic::AudioMotion::parse(v),
            seed: num(v, "seed", 0.0, 1.0e6, 7.0) as u32,
            exact: text("restMode") != "sculpted",
            room,
            cavity: num(v, "cavityDepth", 0.0, 8.0, 1.5),
            room_gain: num(v, "roomGain", 0.0, 8.0, 1.0),
            room_shadow: num(v, "roomShadow", 0.0, 1.0, 0.7),
            bounce: num(v, "edgeBounce", 0.0, 4.0, 0.6),
            seam_glow: num(v, "seamGlow", 0.0, 2.0, 0.0),
            recess_ao: num(v, "recessAO", 0.0, 1.0, 0.4),
            glow_color: rgb(v, "glowColor", [0.25, 0.45, 1.0]),
            material: Material {
                albedo: rgb(m, "albedo", [0.78, 0.74, 0.66]),
                roughness: num(m, "roughness", 0.03, 1.0, 0.9),
                metallic: num(m, "metallic", 0.0, 1.0, 0.0),
                emissive: [0.0; 3],
                clearcoat: num(m, "clearcoat", 0.0, 1.0, 0.0),
                fade: 0.0,
                finish: super::layer::finish(m, super::gbuffer::Finish::NONE),
            },
            perspective: num(v, "perspective", 0.0, 1.0, 0.15),
            light_angle: num(v, "lightAngle", -89.0, 89.0, -55.0),
            light_elevation: num(v, "lightElevation", -60.0, 89.0, 35.0),
            light_color: rgb(v, "lightColor", [1.0, 0.95, 0.88]),
            light_power: num(v, "lightPower", 0.0, 8.0, 1.0),
            softness: num(v, "shadowSoftness", 0.0, 4.0, 0.8),
            relief: num(v, "relief", 0.0, 0.6, 0.0),
            rim_power: num(v, "rimPower", 0.0, 3.0, 0.55),
            chamber_light: num(v, "chamberLight", 0.0, 3.0, 0.9),
            translucency: num(v, "translucency", 0.0, 1.0, 0.0),
        };
        // Keep the wall within the cell budget.
        while (s.cols * s.rows) as usize > MAX_CELLS {
            if s.cols >= s.rows { s.cols -= 1 } else { s.rows -= 1 }
        }
        s.cavity = s.cavity.max(s.depth + 0.05);
        s
    }

    /// The lens: near-orthographic (800 mm) to wide (28 mm) on a 36 mm sensor.
    fn focal_mm(&self) -> f32 {
        800.0 * (28.0f32 / 800.0).powf(self.perspective.sqrt())
    }

    /// Eye distance from the front at which the rest wall fills the frame.
    pub(crate) fn eye_distance(&self, aspect: f32) -> f32 {
        let camera = Camera { focal_length_mm: self.focal_mm(), ..Camera::default() };
        FACADE_HEIGHT * 0.5 / (camera.fov_y(aspect) * 0.5).tan()
    }

    /// The camera whose frame is exactly the rest wall.
    pub(crate) fn camera(&self, aspect: f32) -> Camera {
        let d = self.eye_distance(aspect);
        Camera {
            position: [0.0, FACADE_CENTER_Y, d],
            target: [0.0, FACADE_CENTER_Y, 0.0],
            focal_length_mm: self.focal_mm(),
            roll: 0.0,
            sensor_width_mm: 36.0,
            f_stop: 64.0,
            focus_distance: d,
            near: (d - 3.0 * FACADE_HEIGHT).max(0.05),
            far: d + 4.0 * FACADE_HEIGHT,
            ..Camera::default()
        }
    }

    /// The key: a tight shadow-casting spot from `light_angle` / `light_elevation`.
    pub(crate) fn key_light(&self, aspect: f32) -> SpotLight {
        let (w, h) = (FACADE_HEIGHT * aspect.max(0.05), FACADE_HEIGHT);
        let reach = 1.65 * w.max(h);
        let (az, el) = (self.light_angle.to_radians(), self.light_elevation.to_radians());
        let dir = [az.sin() * el.cos(), el.sin(), az.cos() * el.cos()];
        let position = [dir[0] * reach, FACADE_CENTER_Y + dir[1] * reach, dir[2] * reach];
        let half = (0.5 * (w * w + h * h).sqrt() / reach).atan();
        SpotLight {
            position,
            target: [0.0, FACADE_CENTER_Y, 0.0],
            color: self.light_color,
            intensity: 10.5 * reach * reach * self.light_power,
            outer_angle: (half * 1.24).min(1.25),
            inner_angle: half * 0.98,
            gobo: 0.0,
            gobo_scale: 1.0,
            softness: self.softness,
            casts_shadow: true,
        }
    }

    /// Pro 4-light architectural rig: tight key + grazing bevel rim + soft fill
    /// + dynamic interior chamber light shining outward through opening cracks.
    pub(crate) fn lighting_rig(&self, aspect: f32, open_amount: f32, unit: f32) -> Vec<SpotLight> {
        let (w, h) = (FACADE_HEIGHT * aspect.max(0.05), FACADE_HEIGHT);
        let key = self.key_light(aspect);
        let mut lights = vec![key];

        // Grazing bevel rim light on the opposite flank: carves crisp chamfers
        // and silhouettes on rotating stones and louvers.
        if self.rim_power > 0.01 {
            let rim_reach = 1.85 * w.max(h);
            let rim_side = if self.light_angle <= 0.0 { 1.0f32 } else { -1.0f32 };
            let rim_az = (rim_side * 74.0f32).to_radians();
            let rim_el = 18.0f32.to_radians();
            let dir = [rim_az.sin() * rim_el.cos(), rim_el.sin(), rim_az.cos() * rim_el.cos()];
            // Subtle cool/warm architectural complement against the key.
            let warm_key = self.light_color[0] >= self.light_color[2];
            let rim_color = if warm_key { [0.68, 0.84, 1.0] } else { [1.0, 0.86, 0.68] };
            let half = (0.5 * (w * w + h * h).sqrt() / rim_reach).atan();
            lights.push(SpotLight {
                position: [dir[0] * rim_reach, FACADE_CENTER_Y + dir[1] * rim_reach, dir[2] * rim_reach],
                target: [0.0, FACADE_CENTER_Y, 0.0],
                color: rim_color,
                intensity: 6.5 * rim_reach * rim_reach * self.rim_power,
                outer_angle: (half * 1.35).min(1.32),
                inner_angle: half * 0.9,
                gobo: 0.0,
                gobo_scale: 1.0,
                softness: 1.2,
                casts_shadow: false,
            });
        }

        // Low soft architectural fill so recessed faces keep sculptural depth.
        if self.light_power > 0.01 {
            let fill_reach = 2.4 * w.max(h);
            let fill_az = (-self.light_angle * 0.5).to_radians();
            let fill_el = (-18.0f32).to_radians();
            let dir = [fill_az.sin() * fill_el.cos(), fill_el.sin(), fill_az.cos() * fill_el.cos()];
            lights.push(SpotLight {
                position: [dir[0] * fill_reach, FACADE_CENTER_Y + dir[1] * fill_reach, dir[2] * fill_reach],
                target: [0.0, FACADE_CENTER_Y, 0.0],
                color: [0.72, 0.78, 0.88],
                intensity: 1.8 * fill_reach * fill_reach * self.light_power.min(2.0),
                outer_angle: 1.25,
                inner_angle: 0.85,
                gobo: 0.0,
                gobo_scale: 1.0,
                softness: 2.0,
                casts_shadow: false,
            });
        }

        // Dynamic interior chamber light: sits inside the recessed vault behind
        // the wall and shines outward through opening fissures and breaches,
        // driving real backlighting and volumetric light shafts.
        let breach = (open_amount + self.seam_glow * 0.35).clamp(0.0, 1.5);
        if !matches!(self.room, Room::Alpha | Room::Black) && self.chamber_light > 0.01 && breach > 0.01 {
            let ox = (self.wave_origin[0] - 0.5) * w * 0.65;
            let oy = FACADE_CENTER_Y + (0.5 - self.wave_origin[1]) * h * 0.65;
            let cavity_m = (self.cavity * unit).max(0.6);
            let chamber_z = -(cavity_m * 0.65).clamp(0.45, 3.2);
            let c_norm = self.glow_color[0].max(self.glow_color[1]).max(self.glow_color[2]).max(0.15);
            let chamber_color = [
                (self.glow_color[0] / c_norm).max(0.18),
                (self.glow_color[1] / c_norm).max(0.18),
                (self.glow_color[2] / c_norm).max(0.18),
            ];
            lights.push(SpotLight {
                position: [ox, oy, chamber_z],
                target: [ox * 0.4, oy * 0.95 + FACADE_CENTER_Y * 0.05, 4.5],
                color: chamber_color,
                intensity: 28.0 * breach * self.chamber_light * self.room_gain.clamp(0.35, 3.0),
                outer_angle: 1.18,
                inner_angle: 0.65,
                gobo: 0.0,
                gobo_scale: 1.0,
                softness: 1.4,
                casts_shadow: true,
            });
        }

        lights
    }
}

/// One stone: its outline (facade metres, counter-clockwise) and the cells
/// across each edge.
#[derive(Clone, Debug)]
pub(crate) struct Cell {
    pub(crate) poly: Vec<[f32; 2]>,
    pub(crate) neighbors: Vec<Option<u32>>,
    pub(crate) center: [f32; 2],
    /// Rest centre in elevation UV.
    pub(crate) uv: [f32; 2],
    /// Distance to the frame edge, cells.
    pub(crate) edge: f32,
    pub(crate) hash: [f32; 3],
}

#[repr(C)]
#[derive(Clone, Copy, Debug, bytemuck::Pod, bytemuck::Zeroable)]
pub(crate) struct RestVertex {
    pos: [f32; 4],
    flush: [f32; 4],
    normal: [f32; 4],
    info: [u32; 4],
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq, bytemuck::Pod, bytemuck::Zeroable)]
pub(crate) struct Pose {
    rows: [[f32; 4]; 3],
    extra: [f32; 4],
}

impl Pose {
    fn from_mat(m: &Mat4, moved: f32) -> Self {
        Self::from_mat_full(m, moved, 0.5, 0.0, 0.0)
    }

    fn from_mat_full(m: &Mat4, moved: f32, stone_seed: f32, stress: f32, z_rel: f32) -> Self {
        Self {
            rows: std::array::from_fn(|r| [m[0][r], m[1][r], m[2][r], m[3][r]]),
            extra: [moved.clamp(0.0, 1.0), stone_seed.clamp(0.0, 1.0), stress.clamp(0.0, 1.0), z_rel],
        }
    }

    fn apply(&self, p: [f32; 3]) -> [f32; 3] {
        std::array::from_fn(|r| self.rows[r][0] * p[0] + self.rows[r][1] * p[1] + self.rows[r][2] * p[2] + self.rows[r][3])
    }

    pub(crate) fn moved(&self) -> f32 {
        self.extra[0]
    }
}

pub(crate) struct Topology {
    pub(crate) cells: Vec<Cell>,
    pub(crate) width: f32,
    pub(crate) height: f32,
    /// Cell width, the unit for depth, bevel, travel.
    pub(crate) unit: f32,
    pub(crate) depth: f32,
    vertices: Vec<RestVertex>,
    indices: Vec<u32>,
}

fn hash(seed: u32, i: u32, k: u32) -> f32 {
    let mut x = seed.wrapping_mul(0x9E37_79B9) ^ i.wrapping_mul(0x85EB_CA6B) ^ k.wrapping_mul(0xC2B2_AE35);
    x ^= x >> 16;
    x = x.wrapping_mul(0x7FEB_352D);
    x ^= x >> 15;
    x = x.wrapping_mul(0x846C_A68B);
    x ^= x >> 16;
    (x >> 8) as f32 / (1u32 << 24) as f32
}

fn area(poly: &[[f32; 2]]) -> f32 {
    let n = poly.len();
    (0..n).map(|i| poly[i][0] * poly[(i + 1) % n][1] - poly[(i + 1) % n][0] * poly[i][1]).sum::<f32>() * 0.5
}

/// Sutherland-Hodgman against the frame rectangle.
fn clip(poly: Vec<[f32; 2]>, w: f32, h: f32) -> Vec<[f32; 2]> {
    let planes: [(usize, f32, f32); 4] = [(0, -w * 0.5, 1.0), (0, w * 0.5, -1.0), (1, -h * 0.5, 1.0), (1, h * 0.5, -1.0)];
    let mut out = poly;
    for (axis, at, sign) in planes {
        let input = std::mem::take(&mut out);
        let inside = |p: &[f32; 2]| (p[axis] - at) * sign >= -1e-6;
        for i in 0..input.len() {
            let (a, b) = (input[i], input[(i + 1) % input.len()]);
            if inside(&a) {
                out.push(a);
            }
            if inside(&a) != inside(&b) {
                let t = (at - a[axis]) / (b[axis] - a[axis]);
                let mut p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
                p[axis] = at;
                out.push(p);
            }
        }
    }
    // Drop repeated points.
    out.dedup_by(|a, b| (a[0] - b[0]).abs() < 1e-6 && (a[1] - b[1]).abs() < 1e-6);
    while out.len() > 1 && (out[0][0] - out[out.len() - 1][0]).abs() < 1e-6 && (out[0][1] - out[out.len() - 1][1]).abs() < 1e-6 {
        out.pop();
    }
    out
}

fn rect(x0: f32, y0: f32, x1: f32, y1: f32) -> Vec<[f32; 2]> {
    vec![[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
}

/// Clip a convex polygon against half-plane `dot(p - origin, normal) <= 0`.
fn clip_half_plane(poly: Vec<[f32; 2]>, origin: [f32; 2], normal: [f32; 2]) -> Vec<[f32; 2]> {
    let mut out = Vec::with_capacity(poly.len() + 1);
    let n = poly.len();
    if n < 3 {
        return out;
    }
    let dist = |p: [f32; 2]| (p[0] - origin[0]) * normal[0] + (p[1] - origin[1]) * normal[1];
    for i in 0..n {
        let (a, b) = (poly[i], poly[(i + 1) % n]);
        let (da, db) = (dist(a), dist(b));
        let in_a = da <= 1e-6;
        let in_b = db <= 1e-6;
        if in_a {
            out.push(a);
        }
        if in_a != in_b {
            let denom = da - db;
            if denom.abs() > 1e-9 {
                let t = (da / denom).clamp(0.0, 1.0);
                out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
            }
        }
    }
    out.dedup_by(|a, b| (a[0] - b[0]).abs() < 1e-5 && (a[1] - b[1]).abs() < 1e-5);
    while out.len() > 1 && (out[0][0] - out[out.len() - 1][0]).abs() < 1e-5 && (out[0][1] - out[out.len() - 1][1]).abs() < 1e-5 {
        out.pop();
    }
    out
}

/// The cells' outlines for a layout, tiling the `w` x `h` frame (centred).
fn outlines(layout: Layout, cols: u32, rows: u32, horizontal: bool, seed: u32, symmetry: Symmetry, w: f32, h: f32) -> Vec<Vec<[f32; 2]>> {
    let (x0, y0) = (-w * 0.5, -h * 0.5);
    let mut cells = Vec::new();
    match layout {
        Layout::Grid | Layout::Louvers => {
            let (c, r) = match layout {
                Layout::Louvers if horizontal => (1, rows),
                Layout::Louvers => (cols, 1),
                _ => (cols, rows),
            };
            let (cw, ch) = (w / c as f32, h / r as f32);
            // Rows from the top, so cell ids read like text.
            for row in 0..r {
                for col in 0..c {
                    let top = y0 + h - row as f32 * ch;
                    cells.push(rect(x0 + col as f32 * cw, top - ch, x0 + (col + 1) as f32 * cw, top));
                }
            }
        }
        Layout::Brick => {
            let (cw, ch) = (w / cols as f32, h / rows as f32);
            for row in 0..rows {
                let top = y0 + h - row as f32 * ch;
                let bottom = top - ch;
                let offset = if row % 2 == 1 { cw * 0.5 } else { 0.0 };
                let count = cols + u32::from(offset > 0.0);
                for k in 0..count {
                    let left = (x0 - offset + k as f32 * cw).max(x0);
                    let right = (x0 - offset + (k + 1) as f32 * cw).min(x0 + w);
                    if right - left < 1e-5 {
                        continue;
                    }
                    let full = right - left > cw * 0.75;
                    // Full bricks carry the joints of the courses above and
                    // below at their middle, so every edge has one neighbour.
                    let mid = (left + right) * 0.5;
                    let mut p = vec![[left, bottom]];
                    if full && row + 1 < rows {
                        p.push([mid, bottom]);
                    }
                    p.push([right, bottom]);
                    p.push([right, top]);
                    if full && row > 0 {
                        p.push([mid, top]);
                    }
                    p.push([left, top]);
                    cells.push(p);
                }
            }
        }
        Layout::Hex => {
            // Flat-topped hexagons in columns (basalt), sized by the columns.
            let radius = (w / (1.5 * cols as f32 + 0.5)).max(h / (3f32.sqrt() * rows as f32 + 0.866));
            let step_y = 3f32.sqrt() * radius;
            let ncols = (w / (1.5 * radius)).ceil() as i32 + 2;
            let nrows = (h / step_y).ceil() as i32 + 2;
            for row in -1..nrows {
                for col in -1..ncols {
                    let cx = x0 + radius + col as f32 * 1.5 * radius;
                    let cy = y0 + h - step_y * 0.5 - row as f32 * step_y - if col.rem_euclid(2) == 1 { step_y * 0.5 } else { 0.0 };
                    let hexagon = (0..6)
                        .map(|k| {
                            let a = k as f32 * std::f32::consts::FRAC_PI_3;
                            [cx + radius * a.cos(), cy + radius * a.sin()]
                        })
                        .collect();
                    let p = clip(hexagon, w, h);
                    if p.len() >= 3 && area(&p) > 1e-7 {
                        cells.push(p);
                    }
                }
            }
            // Text order: top to bottom, left to right.
            cells.sort_by(|a, b| {
                let ca = centroid(a);
                let cb = centroid(b);
                (-(ca[1] * 1e3).round(), (ca[0] * 1e3).round()).partial_cmp(&(-(cb[1] * 1e3).round(), (cb[0] * 1e3).round())).unwrap()
            });
        }
        Layout::Voronoi => {
            // Seeded stratified Voronoi fracture: watertight convex stones clipped
            // cleanly to the facade rectangle. Respects MirrorX / MirrorY / Quad
            // symmetry so fractures form striking symmetric geometric mandalas.
            let c = cols.max(1) as i32;
            let r = rows.max(1) as i32;
            let (cw, ch) = (w / c as f32, h / r as f32);
            let sym_x = matches!(symmetry, Symmetry::MirrorX | Symmetry::Quad | Symmetry::Radial6 | Symmetry::Radial8);
            let sym_y = matches!(symmetry, Symmetry::MirrorY | Symmetry::Quad | Symmetry::Radial6 | Symmetry::Radial8);
            let mut sites = Vec::with_capacity((c * r) as usize);
            for row in 0..r {
                for col in 0..c {
                    let sc = if sym_x { col.min(c - 1 - col) } else { col };
                    let sr = if sym_y { row.min(r - 1 - row) } else { row };
                    let flip_x = sym_x && col > c - 1 - col;
                    let flip_y = sym_y && row > r - 1 - row;
                    let idx = (sr * c + sc) as u32;
                    let mut jx = 0.16 + 0.68 * hash(seed, idx, 0);
                    let mut jy = 0.16 + 0.68 * hash(seed, idx, 1);
                    if flip_x { jx = 1.0 - jx; }
                    if flip_y { jy = 1.0 - jy; }
                    let sx = x0 + (col as f32 + jx) * cw;
                    let sy = y0 + h - (row as f32 + jy) * ch;
                    sites.push([sx, sy]);
                }
            }
            for row in 0..r {
                for col in 0..c {
                    let i = (row * c + col) as usize;
                    let si = sites[i];
                    let mut poly = rect(x0, y0, x0 + w, y0 + h);
                    for dr in -2..=2 {
                        for dc in -2..=2 {
                            if dr == 0 && dc == 0 {
                                continue;
                            }
                            let nr = row + dr;
                            let nc = col + dc;
                            if nr < 0 || nr >= r || nc < 0 || nc >= c {
                                continue;
                            }
                            let sj = sites[(nr * c + nc) as usize];
                            let mid = [(si[0] + sj[0]) * 0.5, (si[1] + sj[1]) * 0.5];
                            let nrm = [sj[0] - si[0], sj[1] - si[1]];
                            poly = clip_half_plane(poly, mid, nrm);
                            if poly.len() < 3 {
                                break;
                            }
                        }
                        if poly.len() < 3 {
                            break;
                        }
                    }
                    if poly.len() >= 3 && area(&poly) > 1e-6 {
                        cells.push(poly);
                    }
                }
            }
        }
        Layout::Triangles => {
            // Alternating diagonal origami/crystal facets tiling the facade.
            let (cw, ch) = (w / cols as f32, h / rows as f32);
            for row in 0..rows {
                for col in 0..cols {
                    let left = x0 + col as f32 * cw;
                    let right = left + cw;
                    let top = y0 + h - row as f32 * ch;
                    let bottom = top - ch;
                    if (row + col) % 2 == 0 {
                        cells.push(vec![[left, bottom], [right, bottom], [right, top]]);
                        cells.push(vec![[left, bottom], [right, top], [left, top]]);
                    } else {
                        cells.push(vec![[left, bottom], [right, bottom], [left, top]]);
                        cells.push(vec![[right, bottom], [right, top], [left, top]]);
                    }
                }
            }
        }
        Layout::Ashlar => {
            // Irregular architectural coursework: varied stone widths per course
            // with staggered vertical joints (historic carved masonry look).
            let ch = h / rows as f32;
            for row in 0..rows {
                let top = y0 + h - row as f32 * ch;
                let bottom = top - ch;
                let mut weights = Vec::with_capacity(cols as usize);
                let mut sum = 0.0f32;
                for col in 0..cols {
                    let idx = row * 97 + col;
                    let factor = 0.58 + 0.84 * hash(seed.wrapping_add(19), idx, 0);
                    weights.push(factor);
                    sum += factor;
                }
                let mut cursor = x0;
                for (col, weight) in weights.into_iter().enumerate() {
                    let next = if col + 1 == cols as usize { x0 + w } else { cursor + w * (weight / sum) };
                    if next - cursor > 1e-5 {
                        cells.push(rect(cursor, bottom, next, top));
                    }
                    cursor = next;
                }
            }
        }
    }
    cells
}

fn centroid(poly: &[[f32; 2]]) -> [f32; 2] {
    let n = poly.len() as f32;
    [poly.iter().map(|p| p[0]).sum::<f32>() / n, poly.iter().map(|p| p[1]).sum::<f32>() / n]
}

fn normalize2(v: [f32; 2]) -> [f32; 2] {
    let l = (v[0] * v[0] + v[1] * v[1]).sqrt().max(1e-12);
    [v[0] / l, v[1] / l]
}

impl Topology {
    pub(crate) fn build(s: &Settings, aspect: f32) -> Self {
        let (w, h) = (FACADE_HEIGHT * aspect.clamp(0.05, 20.0), FACADE_HEIGHT);
        let mut polys = outlines(s.layout, s.cols, s.rows, s.horizontal, s.seed, s.symmetry, w, h);
        polys.truncate(MAX_CELLS);
        let unit = match s.layout {
            Layout::Louvers if s.horizontal => h / s.rows as f32,
            Layout::Louvers => w / s.cols as f32,
            Layout::Hex | Layout::Voronoi => w / s.cols as f32,
            _ => (w / s.cols as f32).min(h / s.rows as f32),
        };
        // Shared edges by their midpoint (millimetres).
        let key = |a: [f32; 2], b: [f32; 2]| (((a[0] + b[0]) * 500.0).round() as i64, ((a[1] + b[1]) * 500.0).round() as i64);
        let mut edges: std::collections::HashMap<(i64, i64), Vec<u32>> = std::collections::HashMap::new();
        for (i, p) in polys.iter().enumerate() {
            for k in 0..p.len() {
                edges.entry(key(p[k], p[(k + 1) % p.len()])).or_default().push(i as u32);
            }
        }
        let cells: Vec<Cell> = polys
            .into_iter()
            .enumerate()
            .map(|(i, poly)| {
                let neighbors = (0..poly.len())
                    .map(|k| edges.get(&key(poly[k], poly[(k + 1) % poly.len()])).and_then(|list| list.iter().copied().find(|&j| j != i as u32)))
                    .collect();
                let center = centroid(&poly);
                let edge = (center[0] + w * 0.5).min(w * 0.5 - center[0]).min(center[1] + h * 0.5).min(h * 0.5 - center[1]) / unit - 0.5;
                Cell {
                    neighbors,
                    center,
                    uv: [center[0] / w + 0.5, 0.5 - center[1] / h],
                    edge: edge.max(0.0),
                    hash: std::array::from_fn(|k| hash(s.seed, i as u32, k as u32)),
                    poly,
                }
            })
            .collect();
        let mut topo = Self { cells, width: w, height: h, unit, depth: s.depth * unit, vertices: Vec::new(), indices: Vec::new() };
        topo.mesh(s);
        topo
    }

    fn uv(&self, p: [f32; 2]) -> [f32; 2] {
        [p[0] / self.width + 0.5, 0.5 - p[1] / self.height]
    }

    /// Rest vertices and indices: front, chamfer ring, returns, back.
    fn mesh(&mut self, s: &Settings) {
        let depth = self.depth;
        let mirror_back = matches!(s.behavior, Behavior::Louvers | Behavior::SplitFlap);
        let mut vertices = Vec::new();
        let mut indices = Vec::new();
        for (ci, cell) in self.cells.iter().enumerate() {
            let poly = &cell.poly;
            let n = poly.len();
            let c = cell.center;
            // Inset front outline: each corner moved in along its bisector.
            let span = poly.iter().map(|p| ((p[0] - c[0]).powi(2) + (p[1] - c[1]).powi(2)).sqrt()).fold(f32::MAX, f32::min);
            let min_side = (0..n)
                .map(|k| {
                    let (a, b) = (poly[k], poly[(k + 1) % n]);
                    ((b[0] - a[0]).powi(2) + (b[1] - a[1]).powi(2)).sqrt()
                })
                .fold(f32::MAX, f32::min);
            let bevel = (s.bevel * self.unit).min(span * 0.35).min(min_side * 0.45).min(depth * 0.45);
            let outward = |k: usize| {
                let (a, b) = (poly[k], poly[(k + 1) % n]);
                normalize2([b[1] - a[1], a[0] - b[0]])
            };
            let inset: Vec<[f32; 2]> = (0..n)
                .map(|k| {
                    let (n0, n1) = (outward((k + n - 1) % n), outward(k));
                    let bis = normalize2([n0[0] + n1[0], n0[1] + n1[1]]);
                    let cos_half = (bis[0] * n1[0] + bis[1] * n1[1]).max(0.3);
                    [poly[k][0] - bis[0] * bevel / cos_half, poly[k][1] - bis[1] * bevel / cos_half]
                })
                .collect();
            let nb = |k: usize| cell.neighbors[k].unwrap_or(u32::MAX);
            let ci = ci as u32;
            let rv = |pos: [f32; 3], flush: [f32; 3], normal: [f32; 3], depth_frac: f32, look: [f32; 2], neighbor: u32, part: u32| RestVertex {
                pos: [pos[0], pos[1] + FACADE_CENTER_Y, pos[2], look[0]],
                flush: [flush[0], flush[1] + FACADE_CENTER_Y, flush[2], look[1]],
                normal: [normal[0], normal[1], normal[2], depth_frac],
                info: [ci, neighbor, part, pack_half2(look[0], look[1])],
            };
            // Front: a fan over the inset outline.
            let base = vertices.len() as u32;
            for k in 0..n {
                vertices.push(rv([inset[k][0], inset[k][1], 0.0], [poly[k][0], poly[k][1], 0.0], [0.0, 0.0, 1.0], 0.0, self.uv(poly[k]), u32::MAX, 0));
            }
            for k in 1..n as u32 - 1 {
                indices.extend([base, base + k, base + k + 1]);
            }
            let reach = 0.5 * self.unit;
            let bevel_frac = (bevel / depth.max(1e-4)).clamp(0.0, 0.5);
            for k in 0..n {
                let (a, b) = (poly[k], poly[(k + 1) % n]);
                let (ia, ib) = (inset[k], inset[(k + 1) % n]);
                let o = outward(k);
                // The room just inside the opening this edge faces.
                let look = |p: [f32; 2]| self.uv([p[0] + o[0] * reach, p[1] + o[1] * reach]);
                let chamfer = super::camera::normalize([o[0], o[1], 1.0]);
                let q = vertices.len() as u32;
                vertices.extend([
                    rv([ia[0], ia[1], 0.0], [a[0], a[1], 0.0], chamfer, 0.0, look(a), nb(k), 1),
                    rv([ib[0], ib[1], 0.0], [b[0], b[1], 0.0], chamfer, 0.0, look(b), nb(k), 1),
                    rv([b[0], b[1], -bevel], [b[0], b[1], 0.0], chamfer, bevel_frac, look(b), nb(k), 1),
                    rv([a[0], a[1], -bevel], [a[0], a[1], 0.0], chamfer, bevel_frac, look(a), nb(k), 1),
                ]);
                indices.extend([q, q + 3, q + 2, q, q + 2, q + 1]);
                let side = [o[0], o[1], 0.0];
                let q = vertices.len() as u32;
                vertices.extend([
                    rv([a[0], a[1], -bevel], [a[0], a[1], 0.0], side, bevel_frac, look(a), nb(k), 2),
                    rv([b[0], b[1], -bevel], [b[0], b[1], 0.0], side, bevel_frac, look(b), nb(k), 2),
                    rv([b[0], b[1], -depth], [b[0], b[1], -depth], side, 1.0, look(b), nb(k), 2),
                    rv([a[0], a[1], -depth], [a[0], a[1], -depth], side, 1.0, look(a), nb(k), 2),
                ]);
                indices.extend([q, q + 3, q + 2, q, q + 2, q + 1]);
            }
            // Back: reversed. A louver blade's back is mirrored across its
            // axis so the picture reads right once it has turned over.
            let base = vertices.len() as u32;
            for p in poly {
                let look = if mirror_back {
                    if s.horizontal { self.uv([p[0], 2.0 * c[1] - p[1]]) } else { self.uv([2.0 * c[0] - p[0], p[1]]) }
                } else {
                    self.uv(*p)
                };
                vertices.push(rv([p[0], p[1], -depth], [p[0], p[1], -depth], [0.0, 0.0, -1.0], 1.0, look, u32::MAX, 3));
            }
            for k in 1..n as u32 - 1 {
                indices.extend([base, base + k + 1, base + k]);
            }
        }
        self.vertices = vertices;
        self.indices = indices;
    }

    pub(crate) fn vertex_count(&self) -> usize {
        self.vertices.len()
    }
}

/// `t` eased in and out.
fn smooth(t: f32) -> f32 {
    let t = t.clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

fn apply_ease(ease: Ease, t: f32) -> f32 {
    let t = t.clamp(0.0, 1.0);
    match ease {
        Ease::Linear => t,
        Ease::Smooth => smooth(t),
        Ease::Sharp => {
            if t < 0.5 { 4.0 * t * t * t } else { 1.0 - (-2.0 * t + 2.0).powi(3) * 0.5 }
        }
        Ease::Bounce => {
            // Subtle elastic architectural settle without popping past [0..1].
            let s = smooth(t);
            (s + (t * std::f32::consts::TAU * 1.5).sin() * 0.06 * (1.0 - t) * t * 4.0).clamp(0.0, 1.0)
        }
    }
}

/// Scale, rotate about `axis` through `pivot`, then move by `offset`.
fn scale_about(pivot: [f32; 3], axis: [f32; 3], angle: f32, s: [f32; 3], offset: [f32; 3]) -> Mat4 {
    let back = translation([-pivot[0], -pivot[1], -pivot[2]]);
    let sc = super::camera::scale(s);
    let rot = axis_angle(axis, angle);
    let forth = translation([pivot[0] + offset[0], pivot[1] + offset[1], pivot[2] + offset[2]]);
    mul(&forth, &mul(&rot, &mul(&sc, &back)))
}

/// Rotation by `angle` about a unit `axis` (column-major).
fn axis_angle(axis: [f32; 3], angle: f32) -> Mat4 {
    let [x, y, z] = super::camera::normalize(axis);
    let (s, c) = angle.sin_cos();
    let t = 1.0 - c;
    [
        [t * x * x + c, t * x * y + s * z, t * x * z - s * y, 0.0],
        [t * x * y - s * z, t * y * y + c, t * y * z + s * x, 0.0],
        [t * x * z + s * y, t * y * z - s * x, t * z * z + c, 0.0],
        [0.0, 0.0, 0.0, 1.0],
    ]
}

/// Turn about `axis` through `pivot`, then move by `offset`.
fn about(pivot: [f32; 3], axis: [f32; 3], angle: f32, offset: [f32; 3]) -> Mat4 {
    let back = translation([-pivot[0], -pivot[1], -pivot[2]]);
    let forth = translation([pivot[0] + offset[0], pivot[1] + offset[1], pivot[2] + offset[2]]);
    mul(&forth, &mul(&axis_angle(axis, angle), &back))
}

impl Settings {
    /// What a cell does: its role from the painted regions and the
    /// perimeter lock (0 anchored .. 1 free), or `None` for an opening.
    fn freedom(&self, cell: &Cell) -> Option<f32> {
        let mut role = None;
        for (r, [u0, v0, u1, v1]) in &self.regions {
            let (u, v) = (cell.uv[0], cell.uv[1]);
            if u >= u0.min(*u1) && u <= u0.max(*u1) && v >= v0.min(*v1) && v <= v0.max(*v1) {
                role = Some(*r);
            }
        }
        match role {
            Some(Role::Opening) => None,
            Some(Role::Structure) => Some(0.0),
            Some(Role::Mover) => Some(1.0),
            None => {
                let jag = self.jagged * (cell.hash[2] - 0.5) * 2.0;
                let locked = self.lock > 0.0 && cell.edge + jag < self.lock_width;
                Some(if locked { 1.0 - self.lock } else { 1.0 })
            }
        }
    }

    /// Effective `open` progress from the built-in transport (Ping-Pong, Loop, Once, Manual).
    pub(crate) fn animated_open(&self, time: f32, loop_period: f32) -> f32 {
        self.animated_open_from(time, self.play_origin, loop_period)
    }

    pub(crate) fn animated_open_from(&self, time: f32, origin_time: f32, loop_period: f32) -> f32 {
        if !self.playing || self.play_mode == PlayMode::Manual {
            return self.open;
        }
        // Continuous travelling-wave behaviors keep full depth on Loop so the wave
        // flows endlessly without a sawtooth reset at the loop boundary.
        let continuous_wave = matches!(self.behavior, Behavior::Sculpt | Behavior::Ripple | Behavior::Gills | Behavior::Suture | Behavior::FaultChoir | Behavior::Vesper);
        if continuous_wave && self.play_mode == PlayMode::Loop {
            return if self.open > 0.05 { self.open } else { 0.85 };
        }
        // Cycle speed: at speed = 0.5, one full sweep takes ~4.0 seconds (ping-pong cycle ~8 s).
        let base_hz = (self.speed * 0.25).max(0.0);
        if base_hz <= 1e-6 {
            return self.open;
        }
        let hz = super::loop_rate(base_hz, loop_period);
        let raw = match self.play_mode {
            PlayMode::Manual => self.open,
            PlayMode::PingPong => {
                // Smooth 0 -> 1 -> 0 cycle; Sculpt breathes between 0.25 and 1.0 to stay sculptural.
                let phase = ((time - origin_time).rem_euclid(1.0 / hz)) * hz;
                let tri = if phase < 0.5 { phase * 2.0 } else { (1.0 - phase) * 2.0 };
                let eased = apply_ease(self.ease, tri);
                if self.behavior == Behavior::Sculpt { 0.25 + 0.75 * eased } else { eased }
            }
            PlayMode::Loop => {
                let phase = ((time - origin_time) * hz).rem_euclid(1.0);
                apply_ease(self.ease, phase)
            }
            PlayMode::Once => {
                let elapsed = ((time - origin_time) * hz * 1.6).clamp(0.0, 1.0);
                apply_ease(self.ease, elapsed)
            }
        };
        raw.clamp(0.0, 1.0)
    }

    /// Fold elevation UV (0..1) through the active Symmetry mode.
    fn fold_uv(&self, uv: [f32; 2], aspect: f32) -> ([f32; 2], f32, f32) {
        let sx = if uv[0] < 0.5 { -1.0f32 } else { 1.0f32 };
        let sy = if uv[1] < 0.5 { -1.0f32 } else { 1.0f32 };
        match self.symmetry {
            Symmetry::Off => (uv, 1.0, 1.0),
            Symmetry::MirrorX => ([0.5 + (uv[0] - 0.5).abs(), uv[1]], sx, 1.0),
            Symmetry::MirrorY => ([uv[0], 0.5 + (uv[1] - 0.5).abs()], 1.0, sy),
            Symmetry::Quad => ([0.5 + (uv[0] - 0.5).abs(), 0.5 + (uv[1] - 0.5).abs()], sx, sy),
            Symmetry::Radial6 | Symmetry::Radial8 => {
                let folds = if self.symmetry == Symmetry::Radial6 { 6.0f32 } else { 8.0f32 };
                let dx = (uv[0] - self.wave_origin[0]) * aspect;
                let dy = uv[1] - self.wave_origin[1];
                let r = (dx * dx + dy * dy).sqrt();
                let sector = std::f32::consts::TAU / folds;
                let mut a = dy.atan2(dx).rem_euclid(sector);
                if a > sector * 0.5 {
                    a = sector - a;
                }
                let fu = self.wave_origin[0] + (r * a.cos()) / aspect.max(0.1);
                let fv = self.wave_origin[1] + r * a.sin();
                ([fu, fv], sx, sy)
            }
        }
    }

    /// Each cell's wave arrival, 0 (first) .. 1 (last), respecting Symmetry and WaveShape.
    fn arrivals(&self, topo: &Topology) -> Vec<f32> {
        let aspect = topo.width / topo.height;
        let shape = if self.radial && self.wave_shape == WaveShape::Linear {
            WaveShape::Radial
        } else {
            self.wave_shape
        };
        let raw: Vec<f32> = topo
            .cells
            .iter()
            .map(|c| {
                let (uv, _, _) = self.fold_uv(c.uv, aspect);
                let dx = (uv[0] - self.wave_origin[0]) * aspect;
                let dy = uv[1] - self.wave_origin[1];
                match shape {
                    WaveShape::Radial => (dx * dx + dy * dy).sqrt(),
                    WaveShape::Diamond => dx.abs() + dy.abs(),
                    WaveShape::Rings => {
                        let r = (dx * dx + dy * dy).sqrt();
                        (r * 3.2).sin() * 0.5 + 0.5
                    }
                    WaveShape::Noise => {
                        let qx = (uv[0] * 128.0).round() as u32;
                        let qy = (uv[1] * 128.0).round() as u32;
                        let key = qx.wrapping_mul(73856093) ^ qy.wrapping_mul(19349663);
                        hash(self.seed, key, 0)
                    }
                    WaveShape::Linear => {
                        let a = self.wave_angle.to_radians();
                        uv[0] * aspect * a.cos() + uv[1] * a.sin()
                    }
                }
            })
            .collect();
        let (lo, hi) = raw.iter().fold((f32::MAX, f32::MIN), |(lo, hi), &x| (lo.min(x), hi.max(x)));
        let span = (hi - lo).max(1e-6);
        raw.iter().map(|x| if hi - lo < 1e-6 { 0.0 } else { (x - lo) / span }).collect()
    }

    /// Every cell's pose at `time` for an effective Open of `open`.
    pub(crate) fn poses(&self, topo: &Topology, open: f32, time: f32) -> Vec<Pose> {
        self.poses_loop(topo, open, time, 0.0)
    }

    pub(crate) fn poses_loop(&self, topo: &Topology, open: f32, time: f32, loop_period: f32) -> Vec<Pose> {
        let arrivals = self.arrivals(topo);
        let unit = topo.unit;
        let depth = topo.depth;
        let spread = self.spread.min(0.95);
        let (w, h) = (topo.width, topo.height);
        let origin = if self.radial {
            [(self.wave_origin[0] - 0.5) * w, (0.5 - self.wave_origin[1]) * h]
        } else {
            [0.0, 0.0]
        };
        let loop_rate = super::loop_rate(self.speed * 0.5, loop_period);
        let floor_y = FACADE_CENTER_Y - h * 0.52;
        let aspect = w / h.max(1e-4);
        let is_sculpt_family = matches!(self.behavior, Behavior::Sculpt | Behavior::Pistons | Behavior::Ripple);
        let mut poses: Vec<Pose> = topo
            .cells
            .iter()
            .enumerate()
            .zip(arrivals)
            .map(|((idx, cell), arrival)| {
                let (fuv, sym_sx, sym_sy) = self.fold_uv(cell.uv, aspect);
                // When symmetry is active, derive cell randomness from folded coordinates so
                // mirrored blocks move in crisp geometric unison.
                let [h0, h1, h2] = if self.symmetry == Symmetry::Off {
                    cell.hash
                } else {
                    let qx = (fuv[0] * 128.0).round() as u32;
                    let qy = (fuv[1] * 128.0).round() as u32;
                    let key = qx.wrapping_mul(73856093) ^ qy.wrapping_mul(19349663);
                    [hash(self.seed, key, 0), hash(self.seed, key, 1), hash(self.seed, key, 2)]
                };
                let Some(free) = self.freedom(cell) else {
                    // An opening: no masonry.
                    return Pose { rows: [[0.0; 4]; 3], extra: [1.0, h0, 0.0, 0.0] };
                };
                let p = ((open - arrival * spread) / (1.0 - spread)).clamp(0.0, 1.0) * free;
                // Exact rest invariant: when p == 0 (or open == 0), identity pose & zero travel.
                if p <= 1e-6 && open <= 1e-6 {
                    return Pose::from_mat_full(&IDENTITY, 0.0, h0, 0.0, 0.0);
                }
                let [cx, cy] = cell.center;
                let cy = cy + FACADE_CENTER_Y;
                // Pre-crack seismic stress envelope: peaks as a stone is about to break loose.
                let stress = if p > 0.0 && matches!(self.behavior, Behavior::Crumble | Behavior::Explode | Behavior::Vortex) {
                    (p / 0.18).min(1.0) * (1.0 - ((p - 0.18) / 0.35).clamp(0.0, 1.0))
                } else {
                    (p * 2.5).min(1.0) * (1.0 - p * 0.5)
                };
                let mut stress = stress;
                let m = match self.behavior {
                    Behavior::Sculpt => {
                        // Pure Cinema-4D-grade kinetic cube relief wave (no holes/gaps):
                        // silky multi-harmonic architectural extrusion driven by time & open.
                        let t_wave = time * loop_rate * 1.15;
                        let u_s = fuv[0];
                        let v_s = fuv[1];
                        let w1 = (std::f32::consts::TAU * (arrival * 1.65 - t_wave)).sin();
                        let w2 = (std::f32::consts::TAU * (u_s * 1.4 + v_s * 0.9 - t_wave * 0.65)).cos();
                        let w3 = (std::f32::consts::TAU * (v_s * 2.2 - u_s * 1.1 + t_wave * 0.5)).sin();
                        let combined = (0.58 * w1 + 0.27 * w2 + 0.15 * w3) * 0.5 + 0.5;
                        let amp = (0.25 + 0.75 * open) * free;
                        let z = self.extrusion * unit * 1.15 * amp * combined;
                        stress = 0.0;
                        translation([0.0, 0.0, z])
                    }
                    Behavior::Dissolve => {
                        // Razor-sharp graphic 3D scale-to-zero dissolve revealing transparent void.
                        let t = apply_ease(self.ease, p);
                        let s_val = (1.0 - t).powf(1.25);
                        if s_val < 0.012 {
                            return Pose { rows: [[0.0; 4]; 3], extra: [1.0, h0, 0.0, -2.0] };
                        }
                        let twist = t * self.turn.min(180.0).to_radians() * 0.5 * sym_sx;
                        let retract = -t * unit * 0.55 * self.extrusion.abs().max(0.4);
                        scale_about([cx, cy, -depth * 0.5], [0.2 * sym_sy, 1.0, 0.35 * sym_sx], twist, [s_val, s_val, s_val], [0.0, 0.0, retract])
                    }
                    Behavior::Curtain => {
                        // Staggered architectural bars/blocks sliding & retracting like a kinetic shutter.
                        let t = apply_ease(self.ease, p);
                        let s_axis = (1.0 - t * 0.99).max(0.0);
                        if s_axis < 0.015 {
                            return Pose { rows: [[0.0; 4]; 3], extra: [1.0, h0, 0.0, -2.0] };
                        }
                        let slide = t * unit * (1.2 + 0.9 * h0) * if self.horizontal { sym_sx } else { sym_sy };
                        let (scale_v, off) = if self.horizontal {
                            ([s_axis, 1.0 - t * 0.25, 1.0], [slide, 0.0, -t * unit * 0.35])
                        } else {
                            ([1.0 - t * 0.25, s_axis, 1.0], [0.0, -slide, -t * unit * 0.35])
                        };
                        scale_about([cx, cy, -depth * 0.5], [0.0, 0.0, 1.0], 0.0, scale_v, off)
                    }
                    Behavior::Suture | Behavior::FaultChoir | Behavior::Vesper => {
                        let phase = std::f32::consts::TAU * (time * loop_rate - arrival * (0.5 + 3.0 * spread));
                        let power = open * free;
                        let wave = 0.5 + 0.5 * phase.cos();
                        let depth = self.extrusion * unit * power;
                        if matches!(self.behavior, Behavior::Suture) {
                            stress = wave.powi(12) * power;
                            translation([0., 0., depth * wave.powi(3)])
                        } else if matches!(self.behavior, Behavior::FaultChoir) {
                            let fault = (fuv[0] - 0.5 - 0.17 * (fuv[1] * std::f32::consts::TAU + phase).sin()).abs();
                            stress = (1. - fault * 16.).max(0.) * power;
                            let step = wave * 4.;
                            let shelf = (step.floor() + smooth((step.fract() * 3.).min(1.))) * 0.25;
                            translation([0., 0., depth * shelf * (1. - fault)])
                        } else {
                            let side = if fuv[0] < 0.5 { sym_sx } else { -sym_sx };
                            let edge = side * cell.poly.iter().map(|v| side * v[0]).fold(f32::INFINITY, f32::min);
                            let lift = smooth(wave);
                            stress = phase.sin().abs() * power;
                            about([edge, cy, 0.], [0., -side, 0.], lift * power * self.turn.to_radians(), [0., 0., depth * lift])
                        }
                    }
                    Behavior::Gills => {
                        // A travelling inhale opens the scales, followed by a
                        // longer release. The joint glows just ahead of the lift.
                        let phase = std::f32::consts::TAU * (time * loop_rate
                            - arrival * (0.5 + 3.0 * spread) + 0.035 * h1);
                        let breath = |t: f32| smooth((0.5 + 0.5 * (t + 0.38 * t.sin()).sin()).clamp(0., 1.));
                        let power = open * free;
                        let lift = breath(phase) * power;
                        stress = (breath(phase + 0.75) - breath(phase)).max(0.) * power;
                        let top = cell.poly.iter().map(|v| v[1]).fold(f32::NEG_INFINITY, f32::max);
                        let yaw = 0.22 * (cell.uv[0] * std::f32::consts::TAU).sin();
                        about([cx, top + FACADE_CENTER_Y, 0.], [-1., yaw, 0.],
                            lift * self.turn.to_radians(), [0., 0., self.extrusion * unit * lift])
                    }
                    Behavior::SplitFlap => {
                        // Pull out before rotation. The reverse side lands flush
                        // and carries the independently registered second image.
                        let t = smooth(p);
                        let lift = (std::f32::consts::PI * t).sin().max(0.);
                        let axis = if self.horizontal { [1., 0., 0.] } else { [0., 1., 0.] };
                        stress = lift * lift;
                        about([cx, cy, -depth * 0.5], axis, t * std::f32::consts::PI,
                            [0., 0., self.extrusion * unit * lift])
                    }
                    Behavior::Tiles => {
                        // Swing out about one front edge, up to 100 degrees, with gentle settle.
                        let half = cell.poly.iter().fold([0.0f32; 2], |e, q| [e[0].max((q[0] - cx).abs()), e[1].max((q[1] + FACADE_CENTER_Y - cy).abs())]);
                        let angle = smooth(p) * 100f32.to_radians();
                        let (pivot, axis) = match self.hinge {
                            1 => ([cx, cy - half[1], 0.0], [1.0, 0.0, 0.0]),
                            2 => ([cx - half[0], cy, 0.0], [0.0, -1.0, 0.0]),
                            3 => ([cx + half[0], cy, 0.0], [0.0, 1.0, 0.0]),
                            _ => ([cx, cy + half[1], 0.0], [-1.0, 0.0, 0.0]),
                        };
                        about(pivot, axis, angle, [0.0; 3])
                    }
                    Behavior::Louvers => {
                        let axis = if self.horizontal { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] };
                        about([cx, cy, -depth * 0.5], axis, smooth(p) * self.turn.to_radians(), [0.0; 3])
                    }
                    Behavior::Pistons => {
                        // Multi-harmonic architectural traveling wave with crisp crests.
                        let phase = arrival * 2.0 - time * loop_rate;
                        let w1 = (std::f32::consts::TAU * phase).sin() * 0.5 + 0.5;
                        let w2 = (std::f32::consts::TAU * (phase * 2.0 + h0 * 0.35)).sin() * 0.5 + 0.5;
                        let wave = (w1 * 0.78 + w2 * 0.22).powf(1.15);
                        let z = self.extrusion * unit * open * free * wave;
                        translation([0.0, 0.0, z])
                    }
                    Behavior::Crumble => {
                        // Seismic pre-crack tremor -> heavy tip -> ballistic drop with floor sill bounce.
                        let tremor_amp = stress * unit * 0.035;
                        let tremor = [
                            (time * 47.0 + h0 * 31.0).sin() * tremor_amp,
                            (time * 53.0 + h1 * 29.0).cos() * tremor_amp * 0.6,
                            stress * unit * 0.06,
                        ];
                        let tip = smooth(p / 0.28) * (14.0 + 16.0 * h0).to_radians();
                        let fall = ((p - 0.24) / 0.76).clamp(0.0, 1.0);
                        let raw_drop = fall * fall * h * (1.15 + 0.45 * h1) * self.gravity.max(0.05);
                        // Virtual sill rebound near bottom of facade for cinematic physical weight.
                        let hit_dist = (cy - floor_y).max(0.25);
                        let drop = if raw_drop > hit_dist {
                            let over = raw_drop - hit_dist;
                            let bounce = (over * 4.5).sin().abs() * (-over * 1.4).exp() * unit * 0.55;
                            hit_dist + over * 0.55 - bounce
                        } else {
                            raw_drop
                        };
                        let half_h = cell.poly.iter().fold(0.0f32, |e, q| e.max((q[1] + FACADE_CENTER_Y - cy).abs()));
                        let spin = fall * self.tumble * std::f32::consts::PI * (h2 - 0.5) * 2.2;
                        let tipped = about([cx, cy - half_h, 0.0], [1.0, 0.0, 0.0], tip, [0.0; 3]);
                        let tumble = about(
                            [cx, cy, -depth * 0.5],
                            [h1 - 0.5, 0.35, h2 - 0.5],
                            spin,
                            [(h0 - 0.5) * fall * unit + tremor[0], -drop + tremor[1], fall * unit * (0.9 + h2) + tremor[2]],
                        );
                        mul(&tumble, &tipped)
                    }
                    Behavior::Explode => {
                        // Pre-blast tremor -> shockwave impulse -> dramatic hang-time expansion.
                        let tremor_amp = stress * unit * 0.04;
                        let tremor = [
                            (time * 59.0 + h0 * 19.0).sin() * tremor_amp,
                            (time * 61.0 + h1 * 23.0).cos() * tremor_amp,
                            stress * unit * 0.08,
                        ];
                        let t = 1.0 - (1.0 - p).powi(3);
                        let away = normalize2([cx - origin[0] + (h0 - 0.5) * 0.22 * unit, cy - FACADE_CENTER_Y - origin[1] + (h1 - 0.5) * 0.22 * unit]);
                        let reach = (w.max(h)) * (0.68 + 0.62 * h2) * t;
                        let arc_lift = (t * std::f32::consts::PI).sin() * unit * 0.45 * (0.5 + h1);
                        about(
                            [cx, cy, -depth * 0.5],
                            [h1 - 0.5, h2 - 0.5, 0.4],
                            t * self.tumble * std::f32::consts::PI * (h0 - 0.5) * 2.6,
                            [away[0] * reach + tremor[0], away[1] * reach + arc_lift + tremor[1], t * unit * (2.2 + 4.0 * h1) + tremor[2]],
                        )
                    }
                    Behavior::Origami => {
                        // Alternating geometric folds along shared diagonals/edges into sculpted relief.
                        let fold_dir = if idx % 2 == 0 { 1.0f32 } else { -1.0f32 };
                        let (a, b) = (cell.poly[0], cell.poly[1 % cell.poly.len()]);
                        let edge_dir = normalize2([b[0] - a[0], b[1] - a[1]]);
                        let pivot = [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5 + FACADE_CENTER_Y, 0.0];
                        let angle = smooth(p) * self.turn.min(135.0).to_radians() * fold_dir;
                        let lift = smooth(p) * self.extrusion * unit * 0.35;
                        about(pivot, [edge_dir[0], edge_dir[1], 0.0], angle, [0.0, 0.0, lift])
                    }
                    Behavior::Ripple => {
                        // Concentric damped seismic rings tilting stones along the wave slope.
                        let dx = cx - origin[0];
                        let dy = (cy - FACADE_CENTER_Y) - origin[1];
                        let dist = (dx * dx + dy * dy).sqrt();
                        let ring_phase = dist / (unit * 2.6).max(0.25) - time * loop_rate * 2.0;
                        let env = (-dist / (w.max(h) * 0.85)).exp() * open * free;
                        let height = (std::f32::consts::TAU * ring_phase).sin() * self.extrusion * unit * 0.85 * env;
                        let slope = (std::f32::consts::TAU * ring_phase).cos() * env * 0.42 * self.extrusion.signum();
                        let radial = normalize2([dx, dy]);
                        let tangent = [-radial[1], radial[0], 0.0];
                        about([cx, cy, -depth * 0.5], tangent, slope, [0.0, 0.0, height])
                    }
                    Behavior::Vortex => {
                        // Stones peel away, spiral around the breach origin, and dive into the chamber.
                        let t = smooth(p);
                        let dx = cx - origin[0];
                        let dy = (cy - FACADE_CENTER_Y) - origin[1];
                        let swirl = t * (1.8 + 1.4 * h0) * self.tumble.max(0.35);
                        let (s, c) = swirl.sin_cos();
                        let shrink = 1.0 - t * 0.68;
                        let nx = origin[0] + (dx * c - dy * s) * shrink;
                        let ny = origin[1] + (dx * s + dy * c) * shrink;
                        let nz = -t * t * (self.cavity * unit * 0.85 + unit * 1.4);
                        about(
                            [cx, cy, -depth * 0.5],
                            [h1 - 0.5, h2 - 0.5, 1.0],
                            swirl * 1.5,
                            [nx - cx, ny - (cy - FACADE_CENTER_Y), nz],
                        )
                    }
                };
                // How far it has moved: travel against half a cell, or turn against 30 degrees.
                let pose = Pose::from_mat(&m, 0.0);
                let c0 = [cx, cy, 0.0];
                let c1 = pose.apply(c0);
                let travel = ((c1[0] - c0[0]).powi(2) + (c1[1] - c0[1]).powi(2) + (c1[2] - c0[2]).powi(2)).sqrt();
                let trace = m[0][0] + m[1][1] + m[2][2];
                let turn = ((trace - 1.0) * 0.5).clamp(-1.0, 1.0).acos();
                let moved = (travel / (0.5 * unit)).max(turn / 30f32.to_radians());
                Pose::from_mat_full(&m, moved, h0, stress, (c1[2] - c0[2]) / unit.max(0.05))
            })
            .collect();
        // Second pass for sculptural relief walls (Sculpt / Pistons / Ripple): compute silky
        // neighbor-height Ambient Occlusion per cell and pack into `extra[2]` for front faces.
        if is_sculpt_family {
            let zs: Vec<f32> = poses.iter().map(|p| p.extra[3]).collect();
            for (i, cell) in topo.cells.iter().enumerate() {
                let z_self = zs[i];
                let mut sum_higher = 0.0f32;
                let mut max_higher = 0.0f32;
                let mut count = 0.0f32;
                for nb in &cell.neighbors {
                    if let Some(j) = nb {
                        let diff = (zs[*j as usize] - z_self).max(0.0);
                        sum_higher += diff;
                        max_higher = max_higher.max(diff);
                        count += 1.0;
                    }
                }
                let avg = if count > 0.0 { sum_higher / count } else { 0.0 };
                poses[i].extra[2] = (avg * 0.7 + max_higher * 0.45).clamp(0.0, 0.88);
            }
        }
        poses
    }
}

/// The GPU side: rest vertices, poses, the skinned wall and the room plane.
pub(crate) struct Engine {
    key: Option<(Layout, u32, u32, bool, u32, u32, u32, u32, bool, Symmetry)>,
    pub(crate) topology: Option<Topology>,
    pipeline: wgpu::ComputePipeline,
    buffers: Option<(wgpu::Buffer, wgpu::Buffer, wgpu::Buffer, wgpu::BindGroup)>,
    pub(crate) wall: Option<GpuMesh>,
    pub(crate) room: GpuMesh,
    memory: AsymmetricMemory,
    vertices: u32,
    pub(crate) last_open: f32,
    once_anchor: Option<(u32, f32)>,
}

impl Engine {
    pub(crate) fn new(device: &wgpu::Device) -> Self {
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("Map Blocks Skin"), source: wgpu::ShaderSource::Wgsl(SHADER.into()) });
        let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("Map Blocks Skin"),
            layout: None,
            module: &module,
            entry_point: Some("skin"),
            compilation_options: Default::default(),
            cache: None,
        });
        // 5-sided 3D recessed architectural chamber: back wall + 4 jamb/ceiling/floor walls.
        let room_verts = [Vertex::new([0.0; 3], [0.0, 0.0, 1.0]); 20];
        let mut room_indices = Vec::with_capacity(30);
        for face in 0..5u32 {
            let b = face * 4;
            room_indices.extend([b, b + 1, b + 2, b, b + 2, b + 3]);
        }
        Self {
            key: None,
            topology: None,
            pipeline,
            buffers: None,
            wall: None,
            room: GpuMesh::new_writable(device, &room_verts, &room_indices),
            memory: AsymmetricMemory::default(),
            vertices: 0,
            last_open: 0.0,
            once_anchor: None,
        }
    }

    fn rebuild(&mut self, device: &wgpu::Device, s: &Settings, aspect: f32) {
        use wgpu::util::DeviceExt;
        let topo = Topology::build(s, aspect);
        let count = topo.vertices.len().max(1);
        let rest = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("Map Blocks Rest"),
            contents: bytemuck::cast_slice(&topo.vertices),
            usage: wgpu::BufferUsages::STORAGE,
        });
        let poses = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Map Blocks Poses"),
            size: (topo.cells.len().max(1) * std::mem::size_of::<Pose>()) as u64,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let params = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Map Blocks Params"),
            size: 16,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let wall = GpuMesh {
            vertices: device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("Map Blocks Wall"),
                size: count as u64 * VERTEX_BYTES,
                usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_SRC,
                mapped_at_creation: false,
            }),
            indices: device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("Map Blocks Wall Indices"),
                contents: bytemuck::cast_slice(&topo.indices),
                usage: wgpu::BufferUsages::INDEX,
            }),
            index_count: topo.indices.len() as u32,
            generation: 0,
        };
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Map Blocks Skin"),
            layout: &self.pipeline.get_bind_group_layout(0),
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: params.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: rest.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 2, resource: poses.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 3, resource: wall.vertices.as_entire_binding() },
            ],
        });
        self.vertices = topo.vertices.len() as u32;
        self.buffers = Some((rest, poses, params, group));
        self.wall = Some(wall);
        self.topology = Some(topo);
    }

    /// Pose the wall for this frame and skin it on the GPU.
    pub(crate) fn update(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, encoder: &mut wgpu::CommandEncoder, s: &Settings, time: f32, aspect: f32, loop_period: f32) {
        let key = (s.layout, s.cols, s.rows, s.horizontal, aspect.to_bits(), s.depth.to_bits(), s.bevel.to_bits(), s.seed, matches!(s.behavior, Behavior::Louvers | Behavior::SplitFlap), s.symmetry);
        if self.key != Some(key) {
            self.rebuild(device, s, aspect);
            self.key = Some(key);
        }
        let origin_time = if s.play_mode == PlayMode::Once && s.playing {
            let token = s.play_origin.to_bits();
            match self.once_anchor {
                Some((t, anchor)) if t == token => anchor,
                _ => {
                    self.once_anchor = Some((token, time));
                    time
                }
            }
        } else {
            self.once_anchor = None;
            0.0
        };
        let base_open = s.animated_open_from(time, origin_time, loop_period);
        // Smooth Music motion breathes openings cleanly with swell & soft-attack pulse;
        // otherwise legacy raw audio pushes the wall open and lets it heal with Memory.
        let open = if s.motion.active {
            let smooth_drive = (s.motion.swell * 0.5 + s.motion.pulse * 0.45).clamp(0.0, 1.0);
            (base_open + smooth_drive * 0.55).min(1.0)
        } else if s.audio > 0.0 {
            let [_, _, released, _] = self.memory.advance_loop(time, 1.0, s.bands[0] * s.audio, (s.bands[1] * s.audio).min(1.0), s.memory, 0.0, loop_period);
            (base_open + released * 0.5).min(1.0)
        } else {
            base_open
        };
        self.last_open = open;
        let (Some(topo), Some((_, poses, params, group))) = (self.topology.as_ref(), self.buffers.as_ref()) else { return };
        queue.write_buffer(poses, 0, bytemuck::cast_slice(&s.poses_loop(topo, open, time, loop_period)));
        let seam = if s.exact { smooth(open / 0.04) } else { 1.0 };
        let relief_m = s.relief * topo.unit;
        queue.write_buffer(params, 0, bytemuck::cast_slice(&[seam.to_bits(), self.vertices, relief_m.to_bits(), 0]));
        // True 5-sided 3D recessed architectural chamber: back wall fits the
        // perspective frustum cleanly, and 4 interior jamb/ceiling/floor walls
        // bridge from the facade aperture (z = -0.02) back to the chamber plane.
        let d = s.eye_distance(aspect);
        let z = -s.cavity * topo.unit;
        let k = (d - z) / d;
        let (fw, fh) = (topo.width * 0.5, topo.height * 0.5);
        let (hw, hh) = (fw * k, fh * k);
        let z0 = -0.02f32;
        let k0 = (d - z0) / d;
        let (fw0, fh0) = (fw * k0, fh * k0);
        let pack_col = |r: f32, g: f32, b: f32, a: f32| -> u32 {
            let b8 = |x: f32| (x.clamp(0.0, 1.0) * 255.0).round() as u32;
            b8(r) | (b8(g) << 8) | (b8(b) << 16) | (b8(a) << 24)
        };
        // color.r = 0.0 back wall, 1.0 architectural chamber wall; color.g = depth fraction (0 front .. 1 back).
        let back_v = |u: f32, v: f32| Vertex {
            uv: pack_half2(u, v),
            color: pack_col(0.0, 1.0, 0.0, 1.0),
            ..Vertex::new([(u - 0.5) * 2.0 * hw, FACADE_CENTER_Y + (0.5 - v) * 2.0 * hh, z], [0.0, 0.0, 1.0])
        };
        let wall_v = |pos: [f32; 3], n: [f32; 3], u: f32, v: f32, depth_f: f32| Vertex {
            uv: pack_half2(u, v),
            color: pack_col(1.0, depth_f, 0.0, 1.0),
            ..Vertex::new(pos, n)
        };
        let cy = FACADE_CENTER_Y;
        let room_verts: [Vertex; 20] = [
            // 0: Back wall (live layer / chamber glow)
            back_v(0.0, 1.0), back_v(1.0, 1.0), back_v(1.0, 0.0), back_v(0.0, 0.0),
            // 1: Left interior jamb wall (faces +X)
            wall_v([-fw0, cy - fh0, z0], [1.0, 0.0, 0.0], 0.02, 1.0, 0.0),
            wall_v([-hw,  cy - hh,  z],  [1.0, 0.0, 0.0], 0.02, 1.0, 1.0),
            wall_v([-hw,  cy + hh,  z],  [1.0, 0.0, 0.0], 0.02, 0.0, 1.0),
            wall_v([-fw0, cy + fh0, z0], [1.0, 0.0, 0.0], 0.02, 0.0, 0.0),
            // 2: Right interior jamb wall (faces -X)
            wall_v([hw,  cy - hh,  z],  [-1.0, 0.0, 0.0], 0.98, 1.0, 1.0),
            wall_v([fw0, cy - fh0, z0], [-1.0, 0.0, 0.0], 0.98, 1.0, 0.0),
            wall_v([fw0, cy + fh0, z0], [-1.0, 0.0, 0.0], 0.98, 0.0, 0.0),
            wall_v([hw,  cy + hh,  z],  [-1.0, 0.0, 0.0], 0.98, 0.0, 1.0),
            // 3: Interior floor (faces +Y)
            wall_v([-fw0, cy - fh0, z0], [0.0, 1.0, 0.0], 0.0, 0.98, 0.0),
            wall_v([fw0,  cy - fh0, z0], [0.0, 1.0, 0.0], 1.0, 0.98, 0.0),
            wall_v([hw,   cy - hh,  z],  [0.0, 1.0, 0.0], 1.0, 0.98, 1.0),
            wall_v([-hw,  cy - hh,  z],  [0.0, 1.0, 0.0], 0.0, 0.98, 1.0),
            // 4: Interior ceiling (faces -Y)
            wall_v([-hw,  cy + hh,  z],  [0.0, -1.0, 0.0], 0.0, 0.02, 1.0),
            wall_v([hw,   cy + hh,  z],  [0.0, -1.0, 0.0], 1.0, 0.02, 1.0),
            wall_v([fw0,  cy + fh0, z0], [0.0, -1.0, 0.0], 1.0, 0.02, 0.0),
            wall_v([-fw0, cy + fh0, z0], [0.0, -1.0, 0.0], 0.0, 0.02, 0.0),
        ];
        queue.write_buffer(&self.room.vertices, 0, bytemuck::cast_slice(&room_verts));
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Map Blocks Skin"), timestamp_writes: None });
        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, group, &[]);
        pass.dispatch_workgroups(self.vertices.div_ceil(64), 1, 1);
    }

    /// The wall and the room as forge draws. `room` is the live layer's
    /// frame (every level) and its source rectangle.
    pub(crate) fn draws<'a>(&'a self, s: &Settings, room: Option<&'a (wgpu::TextureView, [f32; 4])>) -> Vec<MeshDraw<'a>> {
        let Some(wall) = self.wall.as_ref() else { return Vec::new() };
        // Alpha / Black: nothing behind the wall, and nothing borrowed from it.
        let no_room = matches!(s.room, Room::Alpha | Room::Black);
        let room = if s.room == Room::Layer { room } else { None };
        let source = room.map(|(_, rect)| *rect).unwrap_or([s.glow_color[0], s.glow_color[1], s.glow_color[2], 0.0]);
        let gain = if no_room { 0.0 } else { s.room_gain };
        let back_shows_room = if matches!(s.behavior, Behavior::Louvers | Behavior::SplitFlap) && !no_room { 1.0 } else { 0.0 };
        let trans = if !no_room { s.translucency } else { 0.0 };
        let look = |kind: f32| ModelLook {
            mode: LOOK_MODE,
            p: [kind, gain, s.room_shadow, s.bounce],
            rim: source,
            // For wall (kind == 1.0): aux.w carries front translucency (frosted glass);
            // for room (kind == 0.0): aux.w carries recess AO.
            aux: [s.seam_glow, s.grout, back_shows_room, if kind > 0.5 { trans } else { s.recess_ao }],
        };
        let texture = room.map(|(view, _)| view);
        let mut draws = vec![MeshDraw {
            mesh: wall,
            model: IDENTITY,
            prev_model: IDENTITY,
            material: s.material,
            casts_shadow: true,
            look: Some(look(1.0)),
            texture,
        }];
        if !no_room {
            draws.push(MeshDraw {
                mesh: &self.room,
                model: IDENTITY,
                prev_model: IDENTITY,
                material: Material { albedo: s.glow_color, ..s.material },
                casts_shadow: false,
                look: Some(look(0.0)),
                texture,
            });
        }
        draws
    }
}

/// Alpha mode: after the optics, multiply the layer's output by coverage
/// (anything the wall or room drew), so the open void is zero RGB at zero
/// alpha and the layers below show through.
pub(crate) struct Cutout {
    pipeline: wgpu::RenderPipeline,
    format: wgpu::TextureFormat,
}

const CUTOUT: &str = r#"
@group(0) @binding(0) var depth: texture_depth_2d;

struct CutOut {
    @builtin(position) pos: vec4f,
    @location(0) uv: vec2f,
};

@vertex
fn vs_cutout(@builtin(vertex_index) i: u32) -> CutOut {
    let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
    return CutOut(vec4f(p * 2.0 - 1.0, 0.0, 1.0), vec2f(p.x, 1.0 - p.y));
}

@fragment
fn fs_cutout(in: CutOut) -> @location(0) vec4f {
    // The depth is at the render scale, which can be below the output's
    // (resolution governor): read it where this output pixel lands on it.
    let size = vec2i(textureDimensions(depth)) - 1;
    let p = clamp(vec2i(in.uv * vec2f(textureDimensions(depth))), vec2i(0), size);
    if (textureLoad(depth, p, 0) < 1.0) { return vec4f(1.0); }
    // A pinhole (a pixel between splats that wrote no depth, its neighbours
    // nearly all did) is part of the surface, not a hole to the layer below.
    var covered = 0;
    for (var k = 0; k < 9; k++) {
        if (k == 4) { continue; }
        covered += i32(textureLoad(depth, clamp(p + vec2i(k % 3 - 1, k / 3 - 1), vec2i(0), size), 0) < 1.0);
    }
    return vec4f(select(0.0, 1.0, covered >= 6));
}
"#;

impl Cutout {
    pub(crate) fn new(device: &wgpu::Device, format: wgpu::TextureFormat) -> Self {
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("Map Blocks Cutout"), source: wgpu::ShaderSource::Wgsl(CUTOUT.into()) });
        let keep = wgpu::BlendComponent { src_factor: wgpu::BlendFactor::Zero, dst_factor: wgpu::BlendFactor::SrcAlpha, operation: wgpu::BlendOperation::Add };
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Map Blocks Cutout"),
            layout: None,
            vertex: wgpu::VertexState { module: &module, entry_point: Some("vs_cutout"), buffers: &[], compilation_options: Default::default() },
            fragment: Some(wgpu::FragmentState {
                module: &module,
                entry_point: Some("fs_cutout"),
                targets: &[Some(wgpu::ColorTargetState { format, blend: Some(wgpu::BlendState { color: keep, alpha: keep }), write_mask: wgpu::ColorWrites::ALL })],
                compilation_options: Default::default(),
            }),
            primitive: Default::default(),
            depth_stencil: None,
            multisample: Default::default(),
            multiview_mask: None,
            cache: None,
        });
        Self { pipeline, format }
    }

    pub(crate) fn matches(&self, format: wgpu::TextureFormat) -> bool {
        self.format == format
    }

    pub(crate) fn encode(&self, device: &wgpu::Device, encoder: &mut wgpu::CommandEncoder, depth: &wgpu::TextureView, output: &wgpu::TextureView) {
        let group = crate::gpu_object_cache::bind_group(device, Some("Map Blocks Cutout"), &self.pipeline.get_bind_group_layout(0), &[wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(depth) }]);
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("Map Blocks Cutout"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: output,
                depth_slice: None,
                resolve_target: None,
                ops: wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store },
            })],
            depth_stencil_attachment: None,
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });
        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, &group, &[]);
        pass.draw(0..3, 0..1);
    }
}

/// Two floats as the vertex's packed half2 uv.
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

/// The Map Blocks surface (the forge's mesh pass, `LOOK_MODE`): the room and
/// the stones. Reads the mesh pass's `draw`, `base_tex` and `base_smp`.
pub(crate) const SURFACE_FNS: &str = r#"
struct BlocksSurface { albedo: vec3f, glow: vec3f, matte: f32 };

// look1: kind (0 room, 1 wall), room gain, room shadow, edge bounce.
// look2: the live layer's source rect (or the standalone room's color).
// look3: seam glow, groove darkness, backs show the room, recess shade.
fn map_blocks_room(uv: vec2f, level: f32) -> vec3f {
    if (draw.look0.y > 0.5) {
        let rect = draw.look2;
        let size = vec2f(textureDimensions(base_tex));
        let lo = rect.xy + 0.5 / size;
        let hi = rect.xy + rect.zw - 0.5 / size;
        let at = clamp(rect.xy + clamp(uv, vec2f(0.0), vec2f(1.0)) * rect.zw, lo, hi);
        let c = textureSampleLevel(base_tex, base_smp, at, level).rgb;
        return pow(max(c, vec3f(0.0)), vec3f(2.2)) * draw.look1.y;
    }
    // A standalone room: its color, brightest in the middle.
    let d = uv - 0.5;
    return draw.look2.rgb * (1.0 - 1.2 * dot(d, d)) * draw.look1.y;
}

// The key's shadow alone at a point: 1 lit .. 0 shadowed.
fn map_blocks_lit(world: vec3f, n: vec3f) -> f32 {
    if (light_count() == 0u) { return 1.0; }
    let li = lights[0];
    let to_light = li.pos.xyz - world;
    let d2 = max(dot(to_light, to_light), 1e-4);
    let cone = smoothstep(li.dir.w, li.color.w, dot(-to_light * inverseSqrt(d2), li.dir.xyz));
    let open = dot(li.color.rgb, vec3f(1.0)) * cone / d2;
    if (open <= 1e-9) { return 1.0; }
    return clamp(dot(spot_radiance(0u, world, n, 12), vec3f(1.0)) / open, 0.0, 1.0);
}

fn map_blocks_surface(world: vec3f, n: vec3f, uv: vec2f, color: vec4f) -> BlocksSurface {
    var s: BlocksSurface;
    let p = draw.look1;
    let aux = draw.look3;
    s.albedo = draw.albedo_rough.rgb;
    s.glow = vec3f(0.0);
    s.matte = 0.0;
    if (p.x < 0.5) {
        // 3D Chamber geometry: color.r > 0.5 is a recessed architectural side/ceiling/floor wall;
        // color.r < 0.5 is the back live-layer / glowing chamber plane.
        let shade = mix(1.0, map_blocks_lit(world, n), clamp(p.z, 0.0, 1.0));
        if (color.r > 0.5) {
            let depth_f = color.g;
            let wall_ao = mix(1.0, 0.35 + 0.65 * (1.0 - depth_f * 0.5), clamp(aux.w, 0.0, 1.0));
            s.albedo = vec3f(0.11, 0.115, 0.125) * wall_ao;
            // Subtle architectural coffer ribs along chamber depth + soft reflected bounce from back wall.
            let rib = 0.86 + 0.14 * smoothstep(0.0, 0.2, abs(fract(depth_f * 4.0) - 0.5));
            let bounce_col = map_blocks_room(uv, 3.0);
            s.albedo *= rib;
            s.glow = bounce_col * (0.28 + 0.52 * depth_f) * p.w * 0.45 * shade;
            s.matte = 0.35;
            return s;
        }
        // Back room plane: live layer darkened by wall shadows & deep corner recess AO.
        let e = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
        let recess = mix(1.0, smoothstep(0.0, 0.18, e), clamp(aux.w, 0.0, 1.0));
        s.albedo = vec3f(0.0);
        s.glow = map_blocks_room(uv, 0.0) * shade * recess;
        s.matte = 1.0;
        return s;
    }
    let part = u32(color.r * 3.0 + 0.5);
    let exposure = color.g;
    let stone_seed = color.b;
    let extra_a = color.a;
    // Organic per-stone tonal & warm/cool shift scaled gently by groove shade so pure gallery white stays clean.
    let var_amt = 0.25 + 0.75 * clamp(aux.y, 0.0, 1.0);
    let tone = mix(1.0, 0.92 + 0.16 * stone_seed, var_amt);
    let warmth = mix(vec3f(1.0), mix(vec3f(0.97, 0.99, 1.02), vec3f(1.03, 1.0, 0.96), fract(stone_seed * 3.73)), var_amt);
    s.albedo *= tone * warmth;
    // Distance attenuation: blocks that fly far forward lose interior chamber glow naturally.
    let dist_atten = exp(-max(0.0, world.z) * 1.15);
    if (part == 0u) {
        // Silky inter-block ambient occlusion when recessed next to protruding neighbors (C4D clay look).
        s.albedo *= 1.0 - 0.42 * extra_a;
        // Sample the original facade coordinates carried by each vertex.
        // Pigment receives the rig and shadows. Emission preserves video in darkness.
        if (draw.facade_params.x > 0.0) {
            let rect = draw.facade_rect;
            let inset = min(0.5 / vec2f(textureDimensions(facade_tex)), rect.zw * 0.5);
            let at = rect.xy + clamp(uv * rect.zw, inset, rect.zw - inset);
            let ink = textureSampleLevel(facade_tex, base_smp, at, 0.0);
            let coverage = clamp(ink.a * draw.facade_params.x, 0.0, 1.0);
            let linear_ink = srgb_to_linear(clamp(ink.rgb, vec3f(0.0), vec3f(1.0)));
            s.albedo = mix(s.albedo, linear_ink * (1.0 - draw.facade_params.y), coverage);
            s.glow = linear_ink * coverage * draw.facade_params.y;
            s.matte = coverage * draw.facade_params.y;
        }
        // Front face: support true translucent frosted glass transmitting blurred room light.
        let trans = clamp(aux.w, 0.0, 1.0);
        if (trans > 0.01) {
            let view_dir = normalize(frame.cam_pos.xyz - world);
            let ndv = max(dot(normalize(n), view_dir), 0.0);
            let fres = pow(1.0 - ndv, 3.0);
            let transmitted = map_blocks_room(uv, 2.2) * (1.0 - 0.55 * fres);
            s.albedo *= (1.0 - 0.65 * trans);
            s.glow += transmitted * trans * 0.95;
        }
    } else if (part == 1u) {
        // Bevels: darkened mortar groove + incandescent pre-crack stress + distance-attenuated room bounce.
        s.albedo *= 1.0 - 0.68 * clamp(aux.y, 0.0, 1.0);
        let fissure = extra_a * 0.85 * (aux.x + p.w * 0.6);
        s.glow = map_blocks_room(uv, 3.5) * ((p.w * exposure * dist_atten) + aux.x + fissure);
    } else if (part == 2u) {
        // Side returns: crevice contact AO deeper into the wall + distance-attenuated chamber bounce.
        let crevice = 1.0 - 0.55 * extra_a;
        s.albedo *= 0.82 * crevice;
        s.glow = map_blocks_room(uv, 3.5) * p.w * exposure * dist_atten * (0.55 + 0.45 * (1.0 - extra_a));
    } else if (part == 3u && aux.z > 0.5) {
        // A turned louver shows the room cleanly on its back.
        s.albedo *= 0.15;
        s.glow = map_blocks_room(uv, 0.0);
    }
    return s;
}
"#;

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn settings(extra: Value) -> Settings {
        let mut base = json!({ "layout": "grid", "cols": 6, "rows": 4, "behavior": "tiles", "open": 0.0 });
        if let (Some(b), Some(e)) = (base.as_object_mut(), extra.as_object()) {
            for (k, v) in e {
                b.insert(k.clone(), v.clone());
            }
        }
        Settings::parse(&base)
    }

    #[test]
    fn blocks_wgsl_validates() {
        let module = naga::front::wgsl::parse_str(SHADER).expect("blocks.wgsl parses");
        naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::empty())
            .validate(&module)
            .expect("blocks.wgsl validates");
    }

    #[test]
    fn blocks_surface_validates_inside_the_mesh_pass() {
        for source in [super::super::gbuffer::mesh_shader_source(), super::super::gbuffer::lean_mesh_shader_source(), super::super::gbuffer::bare_mesh_shader_source(), super::super::gbuffer::cloth_mesh_shader_source()] {
            let module = naga::front::wgsl::parse_str(&source).expect("mesh pass parses");
            naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::all())
                .validate(&module)
                .expect("mesh pass validates");
        }
        let lean = super::super::gbuffer::lean_mesh_shader_source();
        assert!(lean.contains("(mode == 40)") && !lean.contains("mode == 44"), "the lean pass keeps Map Blocks only");
        assert!(lean.contains("let cloth_on = false;") && super::super::gbuffer::cloth_mesh_shader_source().contains("let cloth_on = draw.cloth1.x > 0.0;"), "cloth is compiled into its own pass only");
    }

    #[test]
    fn blocks_cells_tile_the_frame_exactly() {
        for layout in ["grid", "brick", "louvers", "hex", "voronoi", "triangles", "ashlar"] {
            let s = settings(json!({ "layout": layout, "cols": 16, "rows": 10 }));
            let topo = Topology::build(&s, 16.0 / 9.0);
            let total: f32 = topo.cells.iter().map(|c| area(&c.poly)).sum();
            let frame = topo.width * topo.height;
            assert!((total - frame).abs() < frame * 1e-3, "{layout}: cells cover {total} of {frame}");
            assert!(topo.cells.iter().all(|c| area(&c.poly) > 0.0), "{layout}: a cell winds clockwise");
        }
    }

    #[test]
    fn blocks_inner_edges_have_one_neighbour_each() {
        for layout in ["grid", "brick", "hex"] {
            let s = settings(json!({ "layout": layout, "cols": 12, "rows": 8 }));
            let topo = Topology::build(&s, 16.0 / 9.0);
            let (w, h) = (topo.width * 0.5, topo.height * 0.5);
            for (i, cell) in topo.cells.iter().enumerate() {
                for (k, n) in cell.neighbors.iter().enumerate() {
                    let (a, b) = (cell.poly[k], cell.poly[(k + 1) % cell.poly.len()]);
                    let on_frame = |p: [f32; 2]| (p[0].abs() - w).abs() < 1e-4 || (p[1].abs() - h).abs() < 1e-4;
                    let boundary = on_frame(a) && on_frame(b) && (((a[0] - b[0]).abs() < 1e-4 && (a[0].abs() - w).abs() < 1e-4) || ((a[1] - b[1]).abs() < 1e-4 && (a[1].abs() - h).abs() < 1e-4));
                    assert_eq!(n.is_none(), boundary, "{layout}: cell {i} edge {k}");
                    if let Some(j) = n {
                        assert!(topo.cells[*j as usize].neighbors.contains(&Some(i as u32)), "{layout}: {i} and {j} disagree");
                    }
                }
            }
        }
    }

    #[test]
    fn blocks_rest_pose_is_identity_and_flush() {
        for behavior in ["tiles", "crumble", "explode", "louvers", "pistons", "origami", "ripple", "vortex", "gills", "suture", "faultChoir", "vesper", "splitFlap", "sculpt", "dissolve", "curtain"] {
            let s = settings(json!({ "behavior": behavior }));
            let topo = Topology::build(&s, 16.0 / 9.0);
            for pose in s.poses(&topo, 0.0, 3.0) {
                assert_eq!(pose.rows, [[1.0, 0.0, 0.0, 0.0], [0.0, 1.0, 0.0, 0.0], [0.0, 0.0, 1.0, 0.0]], "{behavior}");
                assert_eq!(pose.moved(), 0.0);
            }
        }
        // Exact rest: with the seams closed, every front vertex sits on the
        // outline, so the fronts cover the frame edge to edge.
        let s = settings(json!({ "bevel": 0.2 }));
        let topo = Topology::build(&s, 16.0 / 9.0);
        let xs = topo.vertices.iter().filter(|v| v.info[2] == 0).map(|v| v.flush[0]);
        let (lo, hi) = xs.fold((f32::MAX, f32::MIN), |(lo, hi), x| (lo.min(x), hi.max(x)));
        assert!((lo + topo.width * 0.5).abs() < 1e-5 && (hi - topo.width * 0.5).abs() < 1e-5);
    }

    #[test]
    fn kinetic_facades_loop_and_reseat() {
        for behavior in ["gills", "suture", "faultChoir", "vesper"] {
            let g = settings(json!({"behavior":behavior, "speed":0.63, "perimeterLock":0}));
            let topo = Topology::build(&g, 9. / 16.);
            let first = g.poses_loop(&topo, 0.8, 0.75, 8.);
            assert!(first.iter().any(|p| p.moved() > 0.1));
            for (a,b) in first.iter().zip(g.poses_loop(&topo, 0.8, 8.75, 8.)) {
                for (x,y) in a.rows.iter().flatten().zip(b.rows.iter().flatten()) {
                    assert!((x-y).abs() < 1e-4);
                }
            }
            assert!(g.poses(&topo, 0., 1.).iter().all(|p| p.moved() < 1e-5));
        }
        let s = settings(json!({"behavior":"splitFlap", "perimeterLock":0}));
        let t = Topology::build(&s, 16. / 9.);
        for (cell, pose) in t.cells.iter().zip(s.poses(&t, 1., 1.)) {
            let c = [cell.center[0], cell.center[1] + FACADE_CENTER_Y, -t.depth];
            let back = pose.apply(c);
            assert!(back[2].abs() < 1e-5 && (back[0]-c[0]).abs() < 1e-5 && (back[1]-c[1]).abs() < 1e-5);
        }
    }

    #[test]
    fn blocks_a_hinged_stone_swings_toward_the_audience_and_back() {
        let s = settings(json!({ "regions": [{ "role": "structure", "rect": [0, 0, 1, 1] }, { "role": "mover", "rect": [0.34, 0.26, 0.49, 0.49] }], "waveSpread": 0 }));
        let topo = Topology::build(&s, 16.0 / 9.0);
        let movers: Vec<usize> = (0..topo.cells.len()).filter(|&i| s.freedom(&topo.cells[i]) == Some(1.0)).collect();
        assert_eq!(movers, vec![8], "the one stone at column 3, row 2");
        let half = s.poses(&topo, 0.5, 0.0);
        let full = s.poses(&topo, 1.0, 0.0);
        let cell = &topo.cells[8];
        let foot = [cell.center[0], cell.poly.iter().map(|p| p[1]).fold(f32::MAX, f32::min) + FACADE_CENTER_Y, 0.0];
        assert!(half[8].apply(foot)[2] > 0.0 && full[8].apply(foot)[2] > half[8].apply(foot)[2], "the foot comes out");
        assert!(half[8].moved() > 0.9 && half.iter().enumerate().all(|(i, p)| i == 8 || p.moved() == 0.0));
        // Reversing samples the same path backwards.
        assert_eq!(s.poses(&topo, 0.5, 0.0), half);
    }

    #[test]
    fn blocks_the_perimeter_holds_and_openings_vanish() {
        let s = settings(json!({ "behavior": "explode", "cols": 8, "rows": 6, "perimeterLock": 1, "perimeterWidth": 1,
            "regions": [{ "role": "opening", "rect": [0.4, 0.4, 0.6, 0.6] }] }));
        let topo = Topology::build(&s, 16.0 / 9.0);
        let poses = s.poses(&topo, 1.0, 0.0);
        for (cell, pose) in topo.cells.iter().zip(&poses) {
            if cell.edge < 1.0 {
                assert_eq!(pose.moved(), 0.0, "a frame stone moved");
            } else if s.freedom(cell).is_some() {
                assert!(pose.moved() > 0.99, "an inner stone stayed");
            } else {
                assert_eq!(pose.rows, [[0.0; 4]; 3]);
            }
        }
    }

    #[test]
    fn blocks_the_camera_fits_the_rest_wall_to_the_frame() {
        for perspective in [0.0, 0.5, 1.0] {
            let s = settings(json!({ "perspective": perspective }));
            let aspect = 16.0 / 9.0;
            let vp = s.camera(aspect).view_projection(aspect);
            let (w, h) = (FACADE_HEIGHT * aspect * 0.5, FACADE_HEIGHT * 0.5);
            for (x, y, nx, ny) in [(-w, h, -1.0, 1.0), (w, -h, 1.0, -1.0)] {
                let p = super::super::camera::transform_point(&vp, [x, y + FACADE_CENTER_Y, 0.0]);
                assert!((p[0] / p[3] - nx).abs() < 1e-4 && (p[1] / p[3] - ny).abs() < 1e-4, "{perspective}: {p:?}");
            }
        }
    }

    #[test]
    fn blocks_settings_clamp_to_the_cell_budget() {
        let s = settings(json!({ "cols": 64, "rows": 64, "open": 7, "depth": -1 }));
        assert!((s.cols * s.rows) as usize <= MAX_CELLS);
        assert_eq!(s.open, 1.0);
        assert_eq!(s.depth, 0.05);
        assert!(s.cavity > s.depth);
    }

    #[test]
    fn blocks_transport_symmetry_and_sculpt_ao() {
        // Ping-Pong starts at 0, peaks at 1 mid-cycle, returns to 0.
        let pp = settings(json!({ "playing": true, "playMode": "pingpong", "speed": 1.0, "ease": "linear", "behavior": "dissolve" }));
        assert!(pp.animated_open(0.0, 0.0) < 1e-4);
        assert!((pp.animated_open(2.0, 0.0) - 1.0).abs() < 1e-4);
        assert!(pp.animated_open(4.0, 0.0) < 1e-4);
        // Sculpt on Loop holds continuous sculptural depth without a sawtooth reset.
        let sc = settings(json!({ "playing": true, "playMode": "loop", "behavior": "sculpt", "open": 0.85, "cols": 10, "rows": 6 }));
        assert!((sc.animated_open(0.0, 0.0) - 0.85).abs() < 1e-4);
        assert!((sc.animated_open(3.99, 0.0) - 0.85).abs() < 1e-4);
        // Sculpt neighbor AO pass populates crevice darkness for recessed blocks.
        let topo = Topology::build(&sc, 16.0 / 9.0);
        let poses = sc.poses(&topo, 0.85, 1.2);
        assert!(poses.iter().any(|p| p.extra[2] > 0.05), "sculpt must compute neighbor crevice AO");
        // Quad-symmetric Voronoi still tiles the frame exactly.
        let vor = settings(json!({ "layout": "voronoi", "symmetry": "quad", "cols": 8, "rows": 5 }));
        let vtopo = Topology::build(&vor, 16.0 / 9.0);
        let area: f32 = vtopo.cells.iter().map(|c| {
            let n = c.poly.len();
            0.5 * (0..n).map(|i| c.poly[i][0] * c.poly[(i + 1) % n][1] - c.poly[(i + 1) % n][0] * c.poly[i][1]).sum::<f32>().abs()
        }).sum();
        assert!((area - vtopo.width * vtopo.height).abs() < 1e-2, "quad Voronoi area mismatch: {area}");
    }

    #[test]
    fn blocks_smooth_audio_motion_parses_and_glides_speed() {
        let s = settings(json!({ "speed": 0.5, "audioMotion": { "active": true, "rate": 1.8, "swell": 0.65, "pulse": 0.4 } }));
        assert!(s.motion.active);
        assert!((s.motion.swell - 0.65).abs() < 1e-4);
        assert!((s.motion.pulse - 0.4).abs() < 1e-4);
        let mut prod = super::super::layer::Producer::Blocks(s);
        prod.hear([0.9, 0.9]);
        if let super::super::layer::Producer::Blocks(b) = prod {
            assert!((b.speed - 0.9).abs() < 1e-4, "expected rate-scaled speed 0.9, got {}", b.speed);
            assert!((b.bands[0] - 0.65).abs() < 1e-4);
            assert!((b.bands[1] - 0.4).abs() < 1e-4);
        } else {
            panic!("expected Blocks producer");
        }
    }
}
