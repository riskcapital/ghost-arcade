//! Glass and liquid matter as a Forge layer producer (`{"kind": "matter"}`).
//!
//! A preset names the sculpted volume and, for the liquids, the MLS-MPM
//! solver that pours onto it (the volume is the collider). The layer
//! params tune it live: the liquid, its viscosity, the pour rate, the
//! morph speed, and an `impulse` (0..1, a signal-bus target): a rising
//! edge kicks the glass forward through its morph and splashes the pool;
//! the level itself thickens the pour.
//!
//! A full solver recycles: the nozzle takes back the oldest particles (by
//! then run off the form) as fast as it pours, so the pool stays its size.
//! The solver steps at 30 Hz (two shown frames a step) and the liquid
//! surface refilters on the frames between, so no frame carries both.

use serde_json::Value;

use super::camera::Camera;
use super::matter::Matter;
use super::mpm_solver::{Appearance, Emitter, ForceField, MpmDomain, MpmMaterial, MpmSolver};
use super::sdf_volume::{Blend, Form, Look, Sculpt, SdfDesc, SdfVolume, Shape};
use super::cavity::CavityPasses;
use super::logo::{LogoDesc, LogoPasses};
use super::camera::Vec3;
use super::{GhostForge, PreparedFrame, SpotLight};

/// Shown frames per solver step.
const SIM_EVERY: u32 = 2;
/// Substeps per solver step.
const SIM_SUBSTEPS: u32 = 2;
/// A fill pools deep and takes the pour's full weight: softened to two
/// substeps it would crush flat, so it takes more.
const FILL_SUBSTEPS: u32 = 4;
/// Frames a splash pushes the pool outward.
const SPLASH_FRAMES: u32 = 10;
/// How far one kick moves the glass through its morph (volume seconds).
const KICK_PHASE: f32 = 0.9;
const KICK_RISE: f32 = 0.5;
const KICK_REARM: f32 = 0.25;
/// Rebuilds per volume second of a moving collider under a pour.
const COLLIDER_HZ: f32 = 15.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum MatterPreset {
    GyroidGlass,
    MorphGlass,
    GoldPour,
    ViscousInk,
    GoldOverGlass,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Liquid {
    Gold,
    Ink,
    Jelly,
}

impl MatterPreset {
    fn parse(name: &str) -> Self {
        match name {
            "gyroid-glass" => Self::GyroidGlass,
            "gold-pour" => Self::GoldPour,
            "viscous-ink" => Self::ViscousInk,
            "gold-over-glass" => Self::GoldOverGlass,
            _ => Self::MorphGlass,
        }
    }

    /// Particles in a full pool (then the nozzle recycles the oldest): what
    /// the look needs and a frame can carry. Gold over glass keeps a thin
    /// stream: a long pour coats the whole form and breaks up.
    fn max_particles(self) -> u32 {
        match self {
            Self::GoldOverGlass => 12_000,
            // Ink films thin out and bead below this.
            Self::ViscousInk => 120_000,
            _ => 100_000,
        }
    }

    /// Morph speed against the layer's: the glass under a pour moves slowly
    /// (a fast collider flings the liquid off).
    fn morph_rate(self) -> f32 {
        match self {
            Self::GoldOverGlass => 0.25,
            _ => 1.0,
        }
    }

    /// The liquid it pours, if any.
    pub(super) fn liquid(self) -> Option<Liquid> {
        match self {
            Self::GoldPour | Self::GoldOverGlass => Some(Liquid::Gold),
            Self::ViscousInk => Some(Liquid::Ink),
            Self::GyroidGlass | Self::MorphGlass => None,
        }
    }
}

impl Liquid {
    fn material(self) -> MpmMaterial {
        match self {
            Self::Gold => MpmMaterial::liquid_gold(),
            Self::Ink => MpmMaterial::viscous_ink(),
            Self::Jelly => MpmMaterial::jelly(),
        }
    }
}

fn num(v: &Value, key: &str, min: f32, max: f32, fallback: f32) -> f32 {
    v.get(key).and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite()).unwrap_or(fallback).clamp(min, max)
}

/// How the layer reshapes and colours a glass preset. Every field at its
/// default leaves the preset exactly as designed.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct GlassShape {
    /// Scale of the whole form about its centre.
    pub(crate) size: f32,
    /// 0..1: extra curl warp of the skin (metres at size 1: `deform * 0.35`).
    pub(crate) deform: f32,
    /// Warp cells per metre at size 1 (`None`: the preset's).
    pub(crate) detail: Option<f32>,
    /// Multiplies how far the drops orbit (0 holds them still in place).
    pub(crate) drift: f32,
    /// Multiplies how gooily the forms melt into each other.
    pub(crate) goo: f32,
    /// Multiplies the column's twist.
    pub(crate) twist: f32,
    /// Moves the form (metres, x right, y up).
    pub(crate) offset: [f32; 2],
    /// Surface roughness: frosted glass (`None`: the preset's).
    pub(crate) frost: Option<f32>,
    /// A colour the glass absorbs toward, and how strongly (0 clear).
    pub(crate) tint: Option<([f32; 3], f32)>,
    /// Refract the layer under it (the core binds its frame as a backdrop).
    pub(crate) over_layer: bool,
    /// Refract the sphere space (`backdrop.rs`): rings of light round it.
    pub(crate) over_space: bool,
    pub(crate) over_black: bool,
    mill: [f32; 3],
    crown: f32,
    lens_style: u8,
    lens_thickness: f32,
    lens_warp: f32,
    lens_warp_freq: f32,
    lens_warp_speed: f32,
    lens_erode: f32,
    lens_spin: f32,
    flora: bool,
    tectonic: bool,
    core_form: u8,
    core_size: f32,
    wrapped: bool,
    loom: bool,
    loom_form: u8,
    mill_grid: u32,
    /// Molting Mill: the core's size about its hub (1 = as designed).
    mill_scale: f32,
}

impl Default for GlassShape {
    fn default() -> Self {
        Self { size: 1.0, deform: 0.0, detail: None, drift: 1.0, goo: 1.0, twist: 1.0, offset: [0.0; 2], frost: None, tint: None, over_layer: false, over_space: false, over_black: false, mill: [0.; 3], mill_grid: 144, crown: 0., lens_style: 0, lens_thickness: 1.0, lens_warp: 0.0, lens_warp_freq: 2.2, lens_warp_speed: 0.55, lens_erode: 0.0, lens_spin: 0.0, flora: false, tectonic: false, core_form: 0, core_size: 1., wrapped: false, loom: false, loom_form: 0, mill_scale: 1. }
    }
}

/// Where a glass form's scale and offset pivot (the morph's centre).
const GLASS_PIVOT: [f32; 3] = [0.0, 1.0, 0.0];
/// The far face of a glass volume stays this side of z (the app's glass
/// camera sits at z = 3.2): a grown form is cut flat rather than reach it.
const GLASS_MAX_Z: f32 = 2.3;
/// The farthest any preset drop orbits (metres at size 1).
const GLASS_ORBIT: f32 = 0.12;

impl GlassShape {
    fn parse(v: &Value) -> Self {
        let opt = |key: &str, min: f32, max: f32| v.get(key).and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite()).map(|x| x.clamp(min, max));
        let tint = v.get("tint").and_then(Value::as_array).filter(|a| a.len() >= 3).map(|a| {
            let c = |i: usize| a[i].as_f64().unwrap_or(1.0).clamp(0.0, 1.0) as f32;
            ([c(0), c(1), c(2)], num(v, "tintAmount", 0.0, 1.0, 0.5))
        });
        Self {
            size: num(v, "size", 0.2, 3.0, 1.0),
            deform: num(v, "deform", 0.0, 1.0, 0.0),
            detail: opt("detail", 0.3, 8.0),
            drift: num(v, "drift", 0.0, 5.0, 1.0),
            goo: num(v, "goo", 0.1, 3.0, 1.0),
            twist: num(v, "twist", -4.0, 4.0, 1.0),
            offset: [num(v, "offsetX", -3.0, 3.0, 0.0), num(v, "offsetY", -2.0, 2.0, 0.0)],
            frost: opt("frost", 0.0, 0.6),
            tint,
            over_layer: v.get("backdrop").and_then(Value::as_str) == Some("layer"),
            core_form: match v.get("coreForm").and_then(Value::as_str) {
                Some("blob") => 1, Some("sphere") => 2, Some("cube") => 3, _ => 0,
            },
            core_size: num(v,"coreSize",0.45,1.15,1.),
            wrapped: v.get("wrapped").and_then(Value::as_bool).unwrap_or(false),
            crown: num(v, "crownRadius", 0., 1.4, 0.),
            lens_style: match v.get("lensStyle").and_then(Value::as_str) {
                Some("concave") | Some("meniscus") => 1,
                Some("toric") | Some("halo") => 2,
                Some("prism") => 3,
                Some("droplet") | Some("cluster") => 4,
                Some("pill") | Some("anamorphic") => 5,
                Some("eye") | Some("compound") => 6,
                _ => v.get("lensStyle").and_then(Value::as_u64).unwrap_or(0).min(6) as u8,
            },
            lens_thickness: num(v, "lensThickness", 0.35, 2.0, 1.0),
            lens_warp: num(v, "lensWarp", 0.0, 1.0, 0.0),
            lens_warp_freq: num(v, "lensWarpFreq", 0.5, 6.0, 2.2),
            lens_warp_speed: num(v, "lensWarpSpeed", 0.0, 2.5, 0.55),
            lens_erode: num(v, "lensErode", 0.0, 0.45, 0.0),
            lens_spin: num(v, "lensSpin", -3.0, 3.0, 0.0),
            flora: v.get("floraHeart").and_then(Value::as_bool).unwrap_or(false),
            tectonic: v.get("tectonicCore").and_then(Value::as_bool).unwrap_or(false),
            loom_form: match v.get("loomForm").and_then(Value::as_str) {
                Some("vault") => 1, Some("twist") => 2, _ => 0,
            },
            loom: v.get("loomColumns").and_then(Value::as_bool).unwrap_or(false),
            mill_scale: num(v, "coreScale", 0.5, 1.5, 1.),
            mill_grid: match v.get("millGrid").and_then(Value::as_u64) { Some(96) => 96, Some(128) => 128, _ => 144 },
            mill: [num(v, "millCore", 0., 3., 0.), num(v, "rotation", -2., 2., 0.), num(v, "evolution", 0., 1., 0.)],
            over_black: v.get("backdrop").and_then(Value::as_str) == Some("black"),
            over_space: v.get("backdrop").and_then(Value::as_str) == Some("space"),
        }
    }

    /// Over a picture (a layer or the sphere space) rather than the room.
    pub(crate) fn over_picture(&self) -> bool {
        self.over_layer || self.over_space || self.over_black
    }

    /// Reshape a glass preset's form for this frame.
    pub(crate) fn apply(&self, sdf: &mut SdfDesc) {
        if *self == Self::default() {
            return;
        }
        let s = self.size;
        let c = GLASS_PIVOT;
        let at = |p: [f32; 3]| [c[0] + (p[0] - c[0]) * s + self.offset[0], c[1] + (p[1] - c[1]) * s + self.offset[1], c[2] + (p[2] - c[2]) * s];
        for form in &mut sdf.forms {
            form.center = at(form.center);
            form.k *= s * self.goo;
            form.orbit[0] *= s * self.drift;
            form.shape = match form.shape {
                Shape::Sphere { radius } => Shape::Sphere { radius: radius * s },
                Shape::RoundBox { half, round } => Shape::RoundBox { half: half.map(|h| h * s), round: round * s },
                Shape::Torus { major, minor } => Shape::Torus { major: major * s, minor: minor * s },
                Shape::Capsule { half_axis, radius } => Shape::Capsule { half_axis: half_axis.map(|h| h * s), radius: radius * s },
                Shape::Blob { radius, bumps, frequency } => Shape::Blob { radius: radius * s, bumps: bumps * s, frequency: frequency / s },
                // Twist is per metre: a scaled column keeps its turns.
                Shape::Vault { height } => Shape::Vault { height: height*s },
                Shape::FlutedColumn { radius, height } => Shape::FlutedColumn { radius: radius*s, height: height*s },
                Shape::TwistBox { half, round, twist } => Shape::TwistBox { half: half.map(|h| h * s), round: round * s, twist: twist / s * self.twist },
            };
        }
        let sc = &mut sdf.sculpt;
        let detail = self.detail.unwrap_or(sc.curl_frequency);
        sc.curl = (sc.curl + self.deform * 0.35) * s;
        sc.curl_frequency = detail / s;
        sc.curl_speed += self.deform * 0.3;
        sc.merge *= s;
        // Room for the warp, wider orbits and gooier blends, plus a margin:
        // the noise and the spinning column reach past the preset's bounds.
        let grow = sc.curl * 2.5 + (self.drift - 1.0).max(0.0) * GLASS_ORBIT * s + (self.goo - 1.0).max(0.0) * 0.1 * s + 0.12 * s;
        sdf.min = at(sdf.min).map(|x| x - grow);
        sdf.max = at(sdf.max).map(|x| x + grow);
        sdf.max[2] = sdf.max[2].min(GLASS_MAX_Z);
        sdf.min[2] = sdf.min[2].min(sdf.max[2] - 0.2);
        if let Some(frost) = self.frost {
            sdf.look.roughness = frost.max(0.015);
        }
        if self.over_picture() {
            // Clear glass: the picture through it keeps its colours.
            sdf.look.absorption = [0.06, 0.05, 0.04];
            sdf.casts_shadow = false;
        }
        if let Some((rgb, amount)) = self.tint {
            // Absorb the complement; thicker glass (a bigger form) would
            // darken, so the rate falls with size.
            let base = sdf.look.absorption;
            sdf.look.absorption = [0, 1, 2].map(|k| base[k] + (1.0 - rgb[k]) * amount * 2.5 / s);
        }
    }
}

/// Studio controls stay outside SolverKey so a performed gesture preserves the pool.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Jet {
    flow: f32,
    position: Vec3,
    velocity: Vec3,
    radius: f32,
    sheet: f32,
    gravity: Vec3,
    adhesion: f32,
    cohesion: f32,
    swirl: f32,
    turbulence: f32,
    speed: f32,
}

impl Jet {
    fn parse(v: &Value) -> Self {
        Self {
            flow: num(v,"primaryFlow",0.,2.,1.),
            position: vec3_of(&v["nozzle"], 2.4).unwrap_or([0., 1.85, 0.]),
            velocity: vec3_of(&v["jet"], 4.).unwrap_or([0., -1.2, 0.]),
            radius: num(v, "jetRadius", 0.0125, 0.14, 0.055),
            sheet: num(v, "sheet", 0., 0.5, 0.),
            gravity: vec3_of(&v["gravity"], 24.).unwrap_or([0., -9.8, 0.]),
            adhesion: num(v, "adhesion", 0., 24., 3.),
            cohesion: num(v, "cohesion", 0., 8., 1.),
            swirl: num(v, "swirl", -20., 20., 0.),
            turbulence: num(v, "turbulence", 0., 12., 0.),
            speed: num(v, "simSpeed", 0.1, 2., 1.),
        }
    }

    fn constrain(&self, nozzle: &mut Emitter, d: MpmDomain) {
        let margin = nozzle.radius + 4. * d.dx;
        for i in 0..3 {
            let m = margin + nozzle.extent[i];
            nozzle.position[i] = nozzle.position[i].clamp(d.origin[i]+m, d.origin[i]+d.dims[i] as f32*d.dx-m);
        }
    }
}

/// One `matter` producer, as the layer params describe it.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct MatterDesc {
    pub(super) stage_key: Option<String>,
    /// Smooth music from the app (`audioMotion`): surges kick, swell feeds the pour, rate the morph.
    pub(crate) motion: super::kinetic::AudioMotion,
    pub(crate) preset: MatterPreset,
    /// `None`: the preset's own liquid (or none, for the glass presets).
    pub(crate) liquid: Option<Liquid>,
    /// Multiplies the liquid's viscosity (1 = the preset).
    pub(crate) viscosity: f32,
    /// Multiplies the pour (0 stops it).
    pub(crate) pour: f32,
    pub(crate) contact: bool,
    surface: bool,
    jet: Option<Jet>,
    auxiliaries: [Option<Emitter>; 2],
    pub(super) detail: [f32; 4],
    pub(super) dry_seconds: f32,
    /// Morph speed (volume seconds per second).
    pub(crate) morph_speed: f32,
    /// 0..1: rising edges kick the morph and splash the pool.
    pub(crate) impulse: f32,
    pub(crate) ior: Option<f32>,
    pub(crate) dispersion: Option<f32>,
    pub(crate) max_particles: u32,
    /// Live forces from a performer (the iPad's Touch Stage): up to four at a time.
    pub(crate) forces: [Option<ForceField>; MAX_LIVE_FORCES],
    /// Where the iPad's Pencil holds the spout over the floor (x, z), in
    /// place of the preset's or the set spout.
    pub(crate) live_pour_at: Option<[f32; 2]>,
    /// The pool's sideways slosh (m/s², x and z): the iPad tilted.
    pub(crate) tilt: Option<[f32; 2]>,
    /// Glass presets: shape, colour and backdrop.
    pub(crate) glass: GlassShape,
    /// Liquid presets: the `model` producer (its `sourceId`) the liquid pours
    /// over in place of the preset's form.
    pub(crate) collider: Option<String>,
    /// A liquid over a model: its colour (linear rgb; `None` = the liquid's
    /// own) and clarity (0 glossy opaque .. 1 clear, refracting what is
    /// under it).
    pub(crate) liquid_colour: Option<[f32; 3]>,
    pub(crate) clarity: f32,
    /// Over a model: how much the pour holds (0..1), whether a floor
    /// catches it (off: it drips away below the frame and pours again), a
    /// counter that starts the pour over, and where the nozzle stands.
    pub(crate) amount: f32,
    pub(crate) floor: bool,
    pub(crate) pour_take: u32,
    pub(crate) pour_at: [f32; 2],
    /// Pouring over a flat layer extruded into a slab (its frame comes to
    /// `MatterLayer::logo_frame`).
    pub(crate) logo: Option<LogoDesc>,
    /// Fill the model or logo (its inside a room the liquid pours into)
    /// instead of pouring over it.
    pub(crate) fill: bool,
    /// With `fill`: solid glass through and through (no inside measured,
    /// nothing poured): a model in a glass finish (model3dApparition.ts).
    pub(crate) solid: bool,
    /// The spout's width over the target (0 a round stream .. 1 its whole
    /// width).
    pub(crate) pour_width: f32,
    /// Filling: the container is not drawn (the liquid alone, for mapping
    /// onto a real object).
    pub(crate) walls_hidden: bool,
    pub(crate) style: LiquidStyle,
}

pub(crate) const MAX_LIVE_FORCES: usize = 4;

fn vec3_of(v: &Value, limit: f32) -> Option<[f32; 3]> {
    let a = v.as_array()?;
    if a.len() != 3 {
        return None;
    }
    let mut out = [0.0; 3];
    for (o, x) in out.iter_mut().zip(a) {
        let f = x.as_f64()? as f32;
        if !f.is_finite() {
            return None;
        }
        *o = f.clamp(-limit, limit);
    }
    Some(out)
}

fn pair_of(v: Option<&Value>, limit: f32) -> Option<[f32; 2]> {
    let a = v?.as_array()?;
    let x = a.first()?.as_f64()? as f32;
    let z = a.get(1)?.as_f64()? as f32;
    (x.is_finite() && z.is_finite()).then(|| [x.clamp(-limit, limit), z.clamp(-limit, limit)])
}

/// One live force: `{kind: attract|vortex|wind|turbulence, position:[x,y,z], strength, radius}`.
fn force_of(v: &Value) -> Option<ForceField> {
    let strength = num(v, "strength", -200.0, 200.0, 0.0);
    let radius = num(v, "radius", 0.02, 2.0, 0.3);
    Some(match v.get("kind")?.as_str()? {
        "attract" => ForceField::Attract { position: vec3_of(v.get("position")?, 4.0)?, strength, radius },
        "vortex" => ForceField::Vortex { position: vec3_of(v.get("position")?, 4.0)?, strength, radius },
        "wind" => ForceField::Wind { acceleration: vec3_of(v.get("acceleration")?, 20.0)? },
        "turbulence" => ForceField::Turbulence { strength, frequency: num(v, "frequency", 0.1, 20.0, 2.0) },
        _ => return None,
    })
}


/// What the poured liquid is like over a model or logo.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) enum LiquidStyle {
    /// Its colour and clarity as set.
    #[default]
    Ink,
    Mercury,
    /// Clear, thin, with light dancing through it.
    Water,
    /// Thick and glowing.
    Lava,
    /// Thick, glossy brown.
    Chocolate,
}

impl LiquidStyle {
    fn parse(s: &str) -> Self {
        match s {
            "water" => Self::Water,
            "lava" => Self::Lava,
            "mercury" => Self::Mercury,
            "chocolate" => Self::Chocolate,
            _ => Self::Ink,
        }
    }

    /// Its viscosity against the ink's.
    fn thickness(self) -> f32 {
        match self {
            Self::Ink | Self::Mercury => 1.0,
            Self::Water => 0.3,
            Self::Lava => 3.0,
            Self::Chocolate => 2.0,
        }
    }
}

impl MatterDesc {
    pub(crate) fn parse(v: &Value) -> Self {
        let preset = MatterPreset::parse(v.get("preset").and_then(Value::as_str).unwrap_or(""));
        let liquid = match v.get("material").and_then(Value::as_str).unwrap_or("auto") {
            "gold" => Some(Liquid::Gold),
            "ink" => Some(Liquid::Ink),
            "jelly" => Some(Liquid::Jelly),
            _ => None,
        };
        let opt = |key: &str, min: f32, max: f32| v.get(key).and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite()).map(|x| x.clamp(min, max));
        Self {
            preset,
            liquid,
            viscosity: num(v, "viscosity", 0.1, 8.0, 1.0),
            contact: v["stageCollision"].as_bool().unwrap_or(false),
            surface: v["liquidSurface"].as_bool().unwrap_or(false),
            auxiliaries: std::array::from_fn(|i| {
                let j = v.get("auxiliaries")?.get(i)?;
                let flow = num(j, "flow", 0., 2., 0.);
                if flow <= 0. { return None; }
                Some(Emitter { position: vec3_of(&j["nozzle"], 2.4)?, velocity: vec3_of(&j["jet"], 4.)?,
                    radius: num(j, "radius", 0.0125, 0.14, 0.045) * flow.sqrt(), rate: 0., extent: [0.; 3], inside: false })
            }),
            detail: ["wetness", "foam", "spray", "drips"].map(|k| num(v, k, 0., 1., 0.)),
            dry_seconds: num(v, "drySeconds", 0.2, 30., 5.),
            jet: v.get("nozzle").map(|_| Jet::parse(v)),
            pour: num(v, "pour", 0.0, 3.0, 1.0),
            morph_speed: num(v, "morphSpeed", 0.0, 4.0, 1.0),
            impulse: num(v, "impulse", 0.0, 1.0, 0.0),
            ior: opt("ior", 1.0, 2.6),
            dispersion: opt("dispersion", 0.0, 0.12),
            max_particles: num(v, "maxParticles", 10_000.0, 1_000_000.0, preset.max_particles() as f32) as u32,
            forces: {
                let mut out = [None; MAX_LIVE_FORCES];
                let list = v.get("forces").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]);
                for (slot, f) in out.iter_mut().zip(list.iter().filter_map(force_of)) {
                    *slot = Some(f);
                }
                out
            },
            live_pour_at: pair_of(v.get("pourAt"), 0.95),
            tilt: pair_of(v.get("tilt"), 9.8),
            glass: GlassShape::parse(v),
            collider: v.get("collider").and_then(Value::as_str).filter(|id| !id.is_empty()).map(str::to_string),
            liquid_colour: v.get("liquidColour").and_then(Value::as_array).filter(|a| a.len() >= 3).map(|a| {
                std::array::from_fn(|k| a[k].as_f64().unwrap_or(0.0).clamp(0.0, 1.0) as f32)
            }),
            clarity: num(v, "clarity", 0.0, 1.0, 0.0),
            amount: num(v, "amount", 0.05, 1.0, 0.4),
            floor: v.get("floor").and_then(Value::as_bool).unwrap_or(true),
            pour_take: num(v, "pourTake", 0.0, 1.0e6, 0.0) as u32,
            pour_at: [num(v, "pourX", -0.7, 0.7, 0.0), num(v, "pourZ", -0.7, 0.7, 0.0)],
            logo: v.get("logo").filter(|l| l.is_object()).map(|l| LogoDesc {
                size: num(l, "size", 0.2, 1.8, 1.2),
                depth: num(l, "depth", 0.02, 0.8, 0.16),
                bevel: num(l, "bevel", 0.0, 0.1, 0.012),
                height: num(l, "height", 0.1, 1.8, 0.8),
                turn: num(l, "turn", -std::f32::consts::PI, std::f32::consts::PI, 0.0),
                x: num(l, "x", -0.8, 0.8, 0.0),
                z: num(l, "z", -0.8, 0.8, 0.0),
            }),
            fill: v.get("fill").and_then(Value::as_bool).unwrap_or(false),
            solid: v.get("solid").and_then(Value::as_bool).unwrap_or(false),
            pour_width: num(v, "pourWidth", 0.0, 1.0, 0.0),
            walls_hidden: v.get("walls").and_then(Value::as_str) == Some("hidden"),
            style: LiquidStyle::parse(v.get("style").and_then(Value::as_str).unwrap_or("")),
            stage_key: v.get("stageCore").and_then(Value::as_str).map(str::to_owned),
            motion: super::kinetic::AudioMotion::parse(v),
        }
    }

    /// The liquid this frame pours: the chosen one in a liquid preset; a
    /// glass preset stays glass (its `material` tints the glass instead).
    pub(crate) fn poured(&self) -> Option<Liquid> {
        self.preset.liquid().map(|own| self.liquid.unwrap_or(own))
    }
}

/// A dusk sky with a low sun and two tall softbox strips behind the
/// camera: what polished matter reflects. A negative `sun` is a near-black
/// studio with the same sun and strips (what metal needs).
pub(crate) fn dusk_hdri(sun_azimuth: f32, sun_elevation: f32, sun: f32, strips: f32) -> (u32, u32, Vec<f32>) {
    let (w, h) = (512u32, 256u32);
    let sun_dir = [sun_elevation.cos() * sun_azimuth.cos(), sun_elevation.sin(), sun_elevation.cos() * sun_azimuth.sin()];
    let studio = sun < 0.0;
    let sun = sun.abs();
    let mut out = Vec::with_capacity((w * h * 4) as usize);
    for y in 0..h {
        for x in 0..w {
            let (u, v) = ((x as f32 + 0.5) / w as f32, (y as f32 + 0.5) / h as f32);
            let theta = v * std::f32::consts::PI;
            let az = (u - 0.5) * std::f32::consts::TAU;
            let d = [theta.sin() * az.cos(), theta.cos(), theta.sin() * az.sin()];
            let elevation = d[1].clamp(-1.0, 1.0).asin();
            let mut c = if studio {
                [0.004, 0.0035, 0.003]
            } else if elevation >= 0.0 {
                let t = (elevation / 0.6).min(1.0).powf(0.45);
                let horizon = [1.0, 0.42, 0.16];
                let zenith = [0.025, 0.03, 0.075];
                [0, 1, 2].map(|k| (horizon[k] * (1.0 - t) + zenith[k] * t) * 0.55)
            } else {
                let t = (-elevation / 0.25).min(1.0);
                [0, 1, 2].map(|k| [0.09, 0.045, 0.025][k] * (1.0 - t) + [0.006, 0.005, 0.004][k] * t)
            };
            let cos_sun = d[0] * sun_dir[0] + d[1] * sun_dir[1] + d[2] * sun_dir[2];
            let disc = if cos_sun > (0.012f32).cos() { sun } else { 0.0 };
            let broad = if studio { 0.0 } else { (cos_sun.max(0.0)).powf(8.0) * 0.6 };
            let glow = (cos_sun.max(0.0)).powf(64.0) * 6.0 + broad;
            for (k, tint) in [1.0, 0.72, 0.45].iter().enumerate() {
                c[k] += (disc + glow) * tint;
            }
            for strip_az in [sun_azimuth + 2.6, sun_azimuth + 3.7] {
                let da = ((az - strip_az + std::f32::consts::PI).rem_euclid(std::f32::consts::TAU) - std::f32::consts::PI).abs();
                if da < 0.05 && elevation > 0.05 && elevation < 0.9 {
                    for v in &mut c {
                        *v += strips;
                    }
                }
            }
            out.extend_from_slice(&[c[0], c[1], c[2], 1.0]);
        }
    }
    (w, h, out)
}

/// Twisted column, ring and drops caught mid smooth-union, in clear dispersive glass.
pub(crate) fn morph_glass(t: f32) -> SdfDesc {
    SdfDesc {
        min: [-0.85, 0.15, -0.85],
        max: [0.85, 1.85, 0.85],
        forms: vec![
            Form::new(Shape::TwistBox { half: [0.24, 0.5, 0.24], round: 0.08, twist: 1.6 }, [-0.12, 0.95, 0.0]).spin(0.4),
            Form::new(Shape::Torus { major: 0.42, minor: 0.1 }, [0.18, 1.05, 0.0]).rotate([0.3, 0.1, 1.0], 1.1).orbit(0.08, 0.6, 0.4).blend(Blend::Union, 0.38),
            Form::new(Shape::Sphere { radius: 0.2 }, [0.42, 1.5, 0.1]).orbit(0.12, 0.9, 1.7).blend(Blend::Union, 0.34),
            Form::new(Shape::Sphere { radius: 0.16 }, [-0.4, 0.5, 0.12]).orbit(0.1, 1.1, 3.1).blend(Blend::Union, 0.3),
        ],
        sculpt: Sculpt { curl: 0.03, curl_frequency: 1.6, curl_speed: 0.2, ..Sculpt::default() },
        look: Look { albedo: [1.0, 1.0, 1.0], roughness: 0.015, glass: true, ior: 1.55, dispersion: 0.055, absorption: [0.55, 0.12, 0.2], ..Look::default() },
        casts_shadow: true,
        time: t,
        depth: None,
    }
}

/// The dispersive gyroid sphere: the glass model.
pub(crate) fn gyroid_glass(t: f32) -> SdfDesc {
    SdfDesc {
        min: [-0.75, 0.05, -0.75],
        max: [0.75, 1.55, 0.75],
        forms: vec![
            Form::new(Shape::Sphere { radius: 0.6 }, [0.0, 0.8, 0.0]),
            Form::new(Shape::Torus { major: 0.6, minor: 0.045 }, [0.0, 0.8, 0.0]).rotate([1.0, 0.0, 0.2], 1.3).blend(Blend::Union, 0.05),
        ],
        sculpt: Sculpt { gyroid_cell: 0.46, gyroid_thickness: 0.032, gyroid: 1.0, curl: 0.0, ..Sculpt::default() },
        look: Look { albedo: [1.0, 1.0, 1.0], roughness: 0.02, glass: true, ior: 1.52, dispersion: 0.045, absorption: [0.9, 0.35, 0.15], ..Look::default() },
        casts_shadow: true,
        time: t,
        depth: None,
    }
}

/// A low, dark, mirror-polished slab the gold pools on and sheets off.
pub(crate) fn dark_plinth(t: f32) -> SdfDesc {
    SdfDesc {
        min: [-1.0, 0.0, -1.0],
        max: [1.0, 0.5, 1.0],
        forms: vec![Form::new(Shape::RoundBox { half: [0.62, 0.13, 0.62], round: 0.08 }, [0.0, 0.13, 0.0])],
        sculpt: Sculpt::default(),
        look: Look { albedo: [0.012, 0.012, 0.013], roughness: 0.05, ..Look::default() },
        casts_shadow: true,
        time: t,
        depth: None,
    }
}

/// The white ceramic form the ink runs over.
pub(crate) fn ink_form(t: f32) -> SdfDesc {
    SdfDesc {
        min: [-0.75, 0.0, -0.75],
        max: [0.75, 1.3, 0.75],
        forms: vec![
            Form::new(Shape::Blob { radius: 0.42, bumps: 0.05, frequency: 2.2 }, [0.0, 0.55, 0.0]),
            Form::new(Shape::Torus { major: 0.38, minor: 0.09 }, [0.0, 0.95, 0.0]).rotate([1.0, 0.0, 0.3], 0.5).blend(Blend::Union, 0.22),
            Form::new(Shape::Sphere { radius: 0.5 }, [0.0, -0.3, 0.0]).blend(Blend::Union, 0.25),
        ],
        sculpt: Sculpt::default(),
        look: Look { albedo: [0.86, 0.85, 0.82], roughness: 0.12, subsurface: [1.0, 0.95, 0.9], subsurface_amount: 0.25, ..Look::default() },
        casts_shadow: true,
        time: t,
        depth: None,
    }
}

/// 2 substeps of slow motion (0.2x): molten metal pours like syrup.
pub(crate) const POUR_DOMAIN: MpmDomain = MpmDomain { origin: [-1.0, 0.0, -1.0], dx: 0.0125, dims: [160, 192, 160], substeps: 2, gravity: 9.8, time_scale: 0.2 };

/// A preset's volume: grid dims and its form at a volume time.
pub(crate) fn preset_volume(preset: MatterPreset, t: f32) -> ([u32; 3], SdfDesc) {
    match preset {
        MatterPreset::GyroidGlass => ([176, 176, 176], gyroid_glass(t)),
        MatterPreset::MorphGlass | MatterPreset::GoldOverGlass => ([160, 176, 160], morph_glass(t)),
        MatterPreset::GoldPour => ([144, 64, 144], dark_plinth(t)),
        MatterPreset::ViscousInk => ([128, 112, 128], ink_form(t)),
    }
}

/// Cells on the longest side of a filled model's glass (about 7 mm on a
/// 1.4 m model; the preset grids give 1.1-1.3 cm, which bands in refraction).
pub(crate) const FILL_GRID: u32 = 208;

/// A grid for `min..max` with cubic cells, `FILL_GRID` on the longest side,
/// each side a multiple of 8.
pub(crate) fn fill_dims(min: Vec3, max: Vec3) -> [u32; 3] {
    let ext: Vec3 = std::array::from_fn(|k| (max[k] - min[k]).max(1e-3));
    let longest = ext.iter().copied().fold(0.0f32, f32::max);
    ext.map(|e| (((e / longest * FILL_GRID as f32) / 8.0).ceil() as u32 * 8).clamp(16, FILL_GRID))
}

/// A preset's solver domain and nozzle.
pub(crate) fn preset_pour(preset: MatterPreset) -> (MpmDomain, Emitter) {
    match preset {
        MatterPreset::ViscousInk => (
            MpmDomain { origin: [-0.9, 0.0, -0.9], dims: [144, 160, 144], ..POUR_DOMAIN },
            Emitter { position: [0.04, 1.8, 0.03], velocity: [0.0, -0.9, 0.0], radius: 0.07, rate: 0.0, extent: [0.0; 3], inside: false },
        ),
        MatterPreset::GoldOverGlass => (
            MpmDomain { origin: [-0.85, 0.0, -0.85], dims: [136, 176, 136], ..POUR_DOMAIN },
            Emitter { position: [0.3, 2.1, 0.05], velocity: [0.0, -1.0, 0.0], radius: 0.04, rate: 0.0, extent: [0.0; 3], inside: false },
        ),
        _ => (POUR_DOMAIN, Emitter { position: [0.06, 2.2, 0.02], velocity: [0.0, -1.3, 0.0], radius: 0.075, rate: 0.0, extent: [0.0; 3], inside: false }),
    }
}

/// A loaded model the liquid pours over: its graph buffers (the core's
/// model vertex layout, u32 indices, both STORAGE) and where it stands.
pub(crate) struct ColliderMesh<'a> {
    pub(crate) vertices: &'a wgpu::Buffer,
    pub(crate) indices: &'a wgpu::Buffer,
    pub(crate) index_count: u32,
    pub(crate) model: super::camera::Mat4,
    /// Each part's first triangle (empty: one part): voxelized as a union.
    pub(crate) parts: &'a [u32],
}

/// Frames between re-voxelizing a model collider that has not visibly
/// changed (an animated model re-poses its buffers in place).
const REVOXELIZE_FRAMES: u32 = 15;
/// `voxelized`'s count when the volume holds a logo slab, not a model.
const LOGO_MARK: u32 = u32::MAX;

/// What a solver is made for: preset, liquid, pool size, the model it
/// pours over, its floor and the take (a change starts the pour over).
type SolverKey = (MatterPreset, Liquid, u32, Option<String>, bool, u32, bool, bool);

/// How full `amount` 1 fills a model (the rest is room to slosh).
const FILL_SHARE: f32 = 0.85;
/// The spout inside a filled model (m).
const FILL_SPOUT_RADIUS: f32 = 0.035;

/// Particles a pour over a model holds at amount 0 and 1.
const MODEL_POUR_MIN: f32 = 30_000.0;
const MODEL_POUR_MAX: f32 = 260_000.0;
/// With no floor the domain reaches this far below it (out of frame) and
/// what falls past `ABYSS_RECYCLE` pours again.
const ABYSS_DEPTH: f32 = 0.6;
const ABYSS_RECYCLE: f32 = -0.3;

/// Solver particles a cell at rest (the solver's own seeding density).
const LIQUID_PPC: f32 = 8.0;
/// The surfaced liquid's skin, as a share of rest density: low, so thin
/// films and single drips still show.
const LIQUID_ISO: f32 = 0.22;

/// A liquid surface over the solver's grid: no forms (the particles are
/// the whole field), the liquid's own look or the chosen colour.
fn liquid_surface(d: &MpmDomain, liquid: Liquid, colour: Option<[f32; 3]>, clarity: f32, style: LiquidStyle) -> SdfDesc {
    let max: Vec3 = std::array::from_fn(|k| d.origin[k] + d.dims[k] as f32 * d.dx);
    let mut look = match liquid {
        Liquid::Gold => Look { albedo: [1.0, 0.74, 0.32], roughness: 0.06, metallic: 1.0, ..Look::default() },
        Liquid::Ink => Look { albedo: [0.012, 0.011, 0.013], roughness: 0.035, ..Look::default() },
        Liquid::Jelly => Look { albedo: [1.0, 0.3, 0.6], roughness: 0.05, glass: true, ior: 1.36, absorption: [0.6, 9.0, 4.0], ..Look::default() },
    };
    if let Some(c) = colour {
        look.albedo = c;
        look.metallic = if liquid == Liquid::Gold && style == LiquidStyle::Ink { 1.0 } else { 0.0 };
        look.roughness = 0.035;
    }
    match style {
        LiquidStyle::Ink => {}
        LiquidStyle::Mercury => {
            look = Look { albedo: [0.86, 0.92, 1.], metallic: 1., roughness: 0.035, ..Look::default() };
            return SdfDesc { look, ..liquid_surface(d, liquid, None, 0., LiquidStyle::Ink) };
        }
        // Nearly clear, faintly blue (its colour, if set, tints it). Behind
        // glass (a fill) clear would vanish: deep glossy water instead,
        // the caustics playing on it.
        LiquidStyle::Water if clarity <= 0.02 => {
            look = Look { albedo: [0.006, 0.025, 0.04], roughness: 0.02, ..Look::default() };
            return SdfDesc { look, ..liquid_surface(d, liquid, None, 0.0, LiquidStyle::Ink) };
        }
        LiquidStyle::Water => {
            let c = colour.unwrap_or([0.8, 0.92, 1.0]);
            let c: Vec3 = std::array::from_fn(|k| 0.7 + 0.3 * c[k]);
            return SdfDesc { look: water_look(c, clarity), ..liquid_surface(d, liquid, None, 0.0, LiquidStyle::Ink) };
        }
        // Dark crust, bright core: it glows from within.
        LiquidStyle::Lava => {
            look = Look { albedo: [0.05, 0.012, 0.004], roughness: 0.35, emissive: [2.4, 0.55, 0.06], ..Look::default() };
            return SdfDesc { look, ..liquid_surface(d, liquid, None, 0.0, LiquidStyle::Ink) };
        }
        LiquidStyle::Chocolate => {
            look = Look { albedo: [0.03, 0.012, 0.006], roughness: 0.16, subsurface: [0.12, 0.04, 0.015], subsurface_amount: 0.06, ..Look::default() };
            return SdfDesc { look, ..liquid_surface(d, liquid, None, 0.0, LiquidStyle::Ink) };
        }
    }
    if clarity > 0.02 {
        // Clear liquid: a coloured glass whose absorption deepens where it
        // is thick (pools, runs) and stays light in thin coats.
        let c = colour.unwrap_or(look.albedo);
        look.glass = true;
        look.ior = 1.38;
        look.dispersion = 0.0;
        // Per metre: a 2 cm coat keeps its colour at any clarity.
        let depth = 320.0 * (1.0 - clarity) + 60.0;
        look.absorption = std::array::from_fn(|k| (1.0 - c[k].clamp(0.02, 1.0)) * depth);
        // Not clear water: it scatters some of its own colour back, more
        // the less clear it is.
        look.subsurface = c;
        look.subsurface_amount = 0.06 + 0.45 * (1.0 - clarity);
    }
    SdfDesc {
        min: d.origin,
        max,
        forms: Vec::new(),
        sculpt: Sculpt { merge: 0.0, ..Sculpt::default() },
        look,
        casts_shadow: true,
        time: 0.0,
        depth: None,
    }
}

/// A liquid's look for the screen-space surface: clear looks absorb by
/// their depth, metals mirror, anything else is opaque; light from within
/// becomes the surface's glow.
fn screen_look(l: &Look) -> (Appearance, f32) {
    let absorption = if l.glass {
        l.absorption
    } else if l.metallic > 0.5 {
        [0.0; 3]
    } else {
        [900.0; 3]
    };
    // The surface shader's heat is already bright: a third of the look's light.
    let glow = (l.emissive[0] + l.emissive[1] + l.emissive[2]) / 9.0;
    (Appearance::Liquid { albedo: l.albedo, roughness: l.roughness.max(0.03), metallic: l.metallic, absorption, subsurface: l.subsurface_amount }, glow)
}

/// Water: clear glass of water's bend, its tint only in deep pools.
fn water_look(c: Vec3, clarity: f32) -> Look {
    Look {
        albedo: [1.0; 3],
        roughness: 0.02,
        glass: true,
        ior: 1.33,
        absorption: std::array::from_fn(|k| (1.0 - c[k]) * (6.0 + 40.0 * (1.0 - clarity))),
        ..Look::default()
    }
}

/// How hard a liquid poured over a model clings to it (m/s², a little over
/// 1 g within a cell and a half of it; a quarter of that under overhangs).
const MODEL_ADHESION: f32 = 12.0;
/// Its surface pull (m/s² per step of density a cell): runs bead into drips.
const MODEL_COHESION: f32 = 2.5;

/// Margin round a collider's own box: the shell, the contact band and the
/// bevel stay inside the grid.
const COLLIDER_PAD: f32 = 0.06;

/// The box a model stands in: its mesh is centred with a 4-unit longest
/// side, so the transformed corners of that cube hold it however it turns.
fn model_bounds(model: &super::camera::Mat4) -> (Vec3, Vec3) {
    let mut lo = [f32::MAX; 3];
    let mut hi = [f32::MIN; 3];
    for k in 0..8 {
        let corner = [if k & 1 == 0 { -2.0 } else { 2.0 }, if k & 2 == 0 { -2.0 } else { 2.0 }, if k & 4 == 0 { -2.0 } else { 2.0 }];
        let p = super::camera::transform_point(model, corner);
        for a in 0..3 {
            lo[a] = lo[a].min(p[a]);
            hi[a] = hi[a].max(p[a]);
        }
    }
    (lo, hi)
}

/// The box a logo slab stands in: its picture's longest side is `size`
/// (the other no longer), centred at `height`, turned about its upright.
fn logo_bounds(l: &LogoDesc) -> (Vec3, Vec3) {
    let (hx, hy, hz) = (l.size * 0.5, l.size * 0.5, l.depth * 0.5);
    let (c, s) = (l.turn.cos().abs(), l.turn.sin().abs());
    let (ex, ez) = (c * hx + s * hz, s * hx + c * hz);
    ([l.x - ex, l.height - hy, l.z - ez], [l.x + ex, l.height + hy, l.z + ez])
}

/// The volume a liquid pours over a model in: no forms of its own (the
/// voxelized model is the whole field), never drawn (the model draws itself).
/// Fitted to `bounds` when known (finer cells on the same grid), else the
/// whole pour.
pub(crate) fn model_collider_form(bounds: Option<(Vec3, Vec3)>) -> SdfDesc {
    let mut form = ink_form(0.0);
    form.min = [-0.95, 0.0, -0.95];
    form.max = [0.95, 1.9, 0.95];
    if let Some((lo, hi)) = bounds {
        // On a centimetre lattice: a model nudged by a hair keeps its grid.
        let snap = |v: f32, up: bool| if up { (v * 100.0).ceil() / 100.0 } else { (v * 100.0).floor() / 100.0 };
        for k in 0..3 {
            form.min[k] = snap((lo[k] - COLLIDER_PAD).max(form.min[k]), false);
            form.max[k] = snap((hi[k] + COLLIDER_PAD).min(form.max[k]), true);
        }
        // Below the floor only matters as far as the pool reaches.
        form.min[1] = form.min[1].max(-0.05);
        if (0..3).any(|k| form.max[k] - form.min[k] < 0.05) {
            form.min = [-0.95, 0.0, -0.95];
            form.max = [0.95, 1.9, 0.95];
        }
    }
    form.forms.clear();
    form.sculpt = Sculpt { merge: 0.02, ..Sculpt::default() };
    form.casts_shadow = false;
    form
}

/// Rising edges of a 0..1 level, with hysteresis.
#[derive(Clone, Copy, Default)]
struct KickEdge {
    armed: bool,
}

impl KickEdge {
    fn rose(&mut self, level: f32) -> bool {
        if level < KICK_REARM {
            self.armed = true;
            false
        } else if self.armed && level >= KICK_RISE {
            self.armed = false;
            true
        } else {
            false
        }
    }
}

fn shape_glass(desc: &MatterDesc, dims: [u32; 3], mut sdf: SdfDesc, phase: f32, kick: f32, loop_period: f32)
    -> ([u32; 3], SdfDesc, [f32; 4], f32) {
    if let Some(ior) = desc.ior {
        sdf.look.ior = ior;
    }
    if let Some(dispersion) = desc.dispersion {
        sdf.look.dispersion = dispersion;
    }
    if sdf.look.glass && desc.preset.liquid().is_none() {
        // Glass presets: `material` tints the glass.
        match desc.liquid {
            Some(Liquid::Gold) => sdf.look.absorption = [0.15, 0.6, 2.4],
            Some(Liquid::Ink) => sdf.look.absorption = [2.2, 2.0, 1.8],
            Some(Liquid::Jelly) => sdf.look.absorption = [1.6, 0.2, 1.1],
            None => {}
        }
    }
    if sdf.look.glass && desc.preset.liquid().is_none() {
        desc.glass.apply(&mut sdf);
    }
    let mut mill_field = [0.; 4];
    let mut mill_core_loop_period = 0.0;
    let [mode, rotation, evolution] = desc.glass.mill;
    let dims = if desc.glass.crown > 0. && desc.preset == MatterPreset::GyroidGlass {
        // Optical Crown Lens family: biconvex (Chrono Orrery default), concave meniscus,
        // toric halo, twisted prism bar, morphing droplet cluster, anamorphic pill, compound eye.
        let g = &desc.glass;
        let r = g.crown.max(0.22);
        let thick = g.lens_thickness.clamp(0.35, 2.0);
        let warp = g.lens_warp.clamp(0.0, 1.0);
        let erode = g.lens_erode.clamp(0.0, 0.45);
        let spin_w = if g.lens_spin.abs() > 1e-4 { super::loop_freq(g.lens_spin, loop_period) } else { 0.0 };
        let center_y = 0.94;
        sdf.sculpt = Sculpt::default();
        if warp > 1e-4 {
            sdf.sculpt.curl = warp * 0.16 * r;
            sdf.sculpt.curl_frequency = g.lens_warp_freq / r.max(0.35);
            sdf.sculpt.curl_speed = g.lens_warp_speed;
        }
        if erode > 1e-4 {
            sdf.sculpt.erosion = erode * 0.12 * r;
            sdf.sculpt.erosion_frequency = g.lens_warp_freq * 1.4 / r.max(0.35);
        }
        let grow = sdf.sculpt.curl * 2.2 + sdf.sculpt.erosion * 1.5;
        let dims = match g.lens_style {
            1 => {
                // Concave meniscus gravity dish: wide lens carved out on the front face.
                let span = 1.12 * r + grow;
                let zspan = (0.68 * thick * r).max(0.25 * r) + grow;
                sdf.min = [-span, center_y - span, -zspan];
                sdf.max = [span, center_y + span, zspan];
                let outer = Shape::Sphere { radius: r * 1.18 };
                let carve = Shape::Sphere { radius: r * 1.05 };
                let off = (0.78 / thick.sqrt()).clamp(0.35, 1.05) * r;
                sdf.forms = vec![
                    Form::new(outer, [0., center_y, -0.45 * r]).spin(spin_w),
                    Form::new(outer, [0., center_y, 0.45 * r]).blend(Blend::Intersect, 0.02 * r).spin(spin_w),
                    Form::new(carve, [0., center_y, off + 0.52 * r]).blend(Blend::Subtract, 0.03 * r).spin(spin_w),
                ];
                [120, 120, 80]
            }
            2 => {
                // Toric optical halo ring: crystal doughnut lens with crisp annular refraction.
                let major = r * 0.82;
                let minor = (r * 0.24 * thick).clamp(0.06 * r, 0.42 * r);
                let span = major + minor + 0.12 * r + grow;
                let zspan = minor + 0.14 * r + grow;
                sdf.min = [-span, center_y - span, -zspan];
                sdf.max = [span, center_y + span, zspan];
                let torus = Form::new(Shape::Torus { major, minor }, [0., center_y, 0.])
                    .rotate([1., 0., 0.], std::f32::consts::FRAC_PI_2)
                    .spin(spin_w);
                sdf.forms = vec![torus];
                [120, 120, 72]
            }
            3 => {
                // Twisted crystalline optical prism bar.
                let hx = (0.34 * thick * r).clamp(0.14 * r, 0.65 * r);
                let hy = 1.12 * r;
                let hz = (0.28 * thick * r).clamp(0.12 * r, 0.55 * r);
                let span_x = (hx.hypot(hz) * 1.15) + grow + 0.08 * r;
                let span_y = hy + grow + 0.1 * r;
                sdf.min = [-span_x, center_y - span_y, -span_x];
                sdf.max = [span_x, center_y + span_y, span_x];
                let twist = (g.twist * 1.8) / r.max(0.3);
                sdf.forms = vec![
                    Form::new(Shape::TwistBox { half: [hx, hy, hz], round: 0.055 * r, twist }, [0., center_y, 0.]).spin(spin_w),
                ];
                [96, 136, 96]
            }
            4 => {
                // Gravity droplet cluster: central optical sphere + 3 smooth-min orbiting drops.
                let orbit_r = (0.62 * r * g.drift.clamp(0.2, 1.8)).min(1.15 * r);
                let drop_r = 0.34 * r * thick.sqrt();
                let span = orbit_r + drop_r + 0.16 * r + grow;
                sdf.min = [-span, center_y - span, -span];
                sdf.max = [span, center_y + span, span];
                let orb_w = if spin_w.abs() > 1e-4 { spin_w } else { super::loop_freq(0.65, loop_period) };
                let k = 0.24 * r * g.goo.clamp(0.3, 2.0);
                sdf.forms = vec![
                    Form::new(Shape::Sphere { radius: 0.56 * r * thick.sqrt().min(1.3) }, [0., center_y, 0.]),
                    Form::new(Shape::Sphere { radius: drop_r }, [0., center_y + 0.18 * r, 0.]).orbit(orbit_r, orb_w, 0.0).blend(Blend::Union, k),
                    Form::new(Shape::Sphere { radius: drop_r * 0.85 }, [0., center_y - 0.16 * r, 0.]).orbit(orbit_r * 0.9, -orb_w * 0.85, 2.094).blend(Blend::Union, k),
                    Form::new(Shape::Sphere { radius: drop_r * 0.72 }, [0., center_y + 0.06 * r, 0.]).orbit(orbit_r * 0.8, orb_w * 1.15, 4.188).blend(Blend::Union, k),
                ];
                [108, 108, 108]
            }
            5 => {
                // Anamorphic cylindrical bar lens (horizontal optical rod).
                let half_len = 0.95 * r;
                let rad = (0.28 * thick * r).clamp(0.1 * r, 0.52 * r);
                let span_x = half_len + rad + 0.12 * r + grow;
                let span_yz = rad + 0.16 * r + grow;
                sdf.min = [-span_x, center_y - span_yz, -span_yz];
                sdf.max = [span_x, center_y + span_yz, span_yz];
                sdf.forms = vec![
                    Form::new(Shape::Capsule { half_axis: [half_len, 0., 0.], radius: rad }, [0., center_y, 0.]).spin(spin_w),
                ];
                [136, 80, 80]
            }
            6 => {
                // Compound optical eye: biconvex core framed by a concentric glass halo ring.
                let ring_major = r * 0.96;
                let ring_minor = (0.12 * r * thick).clamp(0.05 * r, 0.22 * r);
                let span = ring_major + ring_minor + 0.12 * r + grow;
                let zspan = (0.62 * r * thick).max(ring_minor + 0.12 * r) + grow;
                sdf.min = [-span, center_y - span, -zspan];
                sdf.max = [span, center_y + span, zspan];
                let core_r = r * 0.62;
                let cap = Shape::Sphere { radius: core_r * 1.25 };
                let cap_off = (0.75 / thick.sqrt()).clamp(0.32, 1.05) * core_r;
                sdf.forms = vec![
                    Form::new(cap, [0., center_y, -cap_off]).spin(spin_w),
                    Form::new(cap, [0., center_y, cap_off]).blend(Blend::Intersect, 0.012 * r).spin(spin_w),
                    Form::new(Shape::Torus { major: ring_major, minor: ring_minor }, [0., center_y, 0.])
                        .rotate([1., 0., 0.], std::f32::consts::FRAC_PI_2)
                        .blend(Blend::Union, 0.02 * r)
                        .spin(-spin_w),
                ];
                [120, 120, 76]
            }
            _ => {
                // Classic biconvex crown lens (exact Chrono Orrery geometry at thickness=1, warp=0).
                let span = 1.08 * r + grow;
                let zspan = (0.6 * 1.08 * r * thick.sqrt()).max(0.35 * r) + grow;
                let cap_r = r * (1.25 / thick.sqrt()).max(0.75);
                let cap_off = (0.75 * r / thick.sqrt()).clamp(0.2 * r, cap_r * 0.9);
                let cap = Shape::Sphere { radius: cap_r };
                sdf.min = [-span, center_y - span, -zspan];
                sdf.max = [span, center_y + span, zspan];
                sdf.forms = vec![
                    Form::new(cap, [0., center_y, -cap_off]).spin(spin_w),
                    Form::new(cap, [0., center_y, cap_off]).blend(Blend::Intersect, 0.012).spin(spin_w),
                ];
                [120, 120, 72]
            }
        };
        sdf.look.absorption = if let Some((rgb, amount)) = g.tint {
            let base = [0.28f32, 0.16, 0.1];
            let rate = 3.2 * amount / r.max(0.45);
            [
                base[0] + (1.0 - rgb[0]) * rate,
                base[1] + (1.0 - rgb[1]) * rate,
                base[2] + (1.0 - rgb[2]) * rate,
            ]
        } else {
            [0.28, 0.16, 0.1]
        };
        dims
    } else if desc.glass.flora && desc.preset == MatterPreset::GyroidGlass {
        sdf.min = [-0.34,0.60,-0.34];
        sdf.max = [0.34,1.28,0.34];
        sdf.sculpt = Sculpt::default();
        sdf.forms = vec![Form::new(Shape::Sphere { radius:0.223 },[0.,0.94,0.])];
        for i in 0..8 {
            let angle = i as f32 * std::f32::consts::FRAC_PI_4;
            sdf.forms.push(Form::new(Shape::Capsule {
                half_axis:[0.049*angle.cos(),0.049*angle.sin(),0.115],
                radius:0.086,
            },[0.156*angle.cos(),0.94+0.156*angle.sin(),0.035]));
        }
        sdf.look.absorption=[0.61,0.79,0.98];
        [88;3]
    } else if desc.glass.tectonic && desc.preset == MatterPreset::GyroidGlass {
        let g = &desc.glass;
        let size = g.core_size;
        let center = [0.,0.94,0.];
        sdf.sculpt = Sculpt::default();
        sdf.look.absorption = [0.42,1.2,1.7];
        if g.core_form == 0 {
            let scale = size * if g.wrapped { 0.76 } else { 1. };
            sdf.min = [-0.34*scale,0.94-0.72*scale,-0.34*scale];
            sdf.max = [0.34*scale,0.94+0.72*scale,0.34*scale];
            sdf.forms = vec![Form::new(Shape::TwistBox {
                half:[0.19*scale,0.64*scale,0.19*scale], round:0.032*scale, twist:2.7/scale,
            }, center)];
            [72,144,72]
        } else {
            // Fit the narrower cavity between the original two panels.
            let radius = size * if g.wrapped { 0.52 } else { 0.225 };
            let extent = 1.14*radius;
            sdf.min = [-extent,0.94-extent,-extent];
            sdf.max = [extent,0.94+extent,extent];
            sdf.forms = vec![Form::new(if g.core_form == 3 {
                Shape::RoundBox { half:[0.63*radius;3], round:0.065*radius }
            } else { Shape::Sphere { radius } },center)];
            if g.core_form == 1 {
                // Mode 4 carries a local scale for the shared six-lobe field.
                sdf.sculpt.mill = [4.,phase*0.62,radius/0.72,phase*1.25];
            }
            [80;3]
        }
    } else if desc.glass.loom && desc.preset == MatterPreset::GyroidGlass {
        sdf.min = [-1.8, -0.24, -0.72];
        sdf.max = [1.8, 2.16, 0.0];
        sdf.sculpt = Sculpt::default();
        sdf.forms = (-2..=2).map(|bank: i32| {
            let half = 1.04 - 0.079 * bank.abs() as f32;
            let shape = match desc.glass.loom_form {
                1 => Shape::Vault { height: half },
                2 => Shape::TwistBox { half: [0.19,half,0.135], round: 0.028,
                    twist: if bank % 2 == 0 { 1.7 } else { -1.7 } },
                _ => Shape::FlutedColumn { radius: 0.225, height: half },
            };
            Form::new(shape, [bank as f32 * 0.7, half - 0.12, -0.36])
        }).collect();
        sdf.look.absorption = [2.3, 1.45, 0.96];
        [240, 160, 48]
    } else if mode > 0. && desc.preset == MatterPreset::GyroidGlass {
        let phase_period = if loop_period > 0.0 && desc.morph_speed > 0.0 && desc.preset.morph_rate() > 0.0 {
            loop_period * desc.morph_speed * desc.preset.morph_rate()
        } else {
            0.0
        };
        let rot_w = super::loop_freq(rotation, phase_period);
        mill_field = [mode, phase * rot_w, evolution, if evolution == 0. { 0. } else { phase * 1.25 }];
        mill_core_loop_period = if evolution == 0. || phase_period <= 0.0 { 0.0 } else { phase_period * 1.25 };
        sdf.sculpt.mill = mill_field;
        sdf.sculpt.mill_loop_period = mill_core_loop_period;
        sdf.sculpt.gyroid = 0.;
        // Core size: the field is scaled about its hub, and so is the box it is built in.
        let k = desc.glass.mill_scale;
        sdf.sculpt.mill_scale = k;
        if k != 1. {
            let hub = [0., 0.8, 0.];
            sdf.min = std::array::from_fn(|i| hub[i] + (sdf.min[i] - hub[i]) * k);
            sdf.max = std::array::from_fn(|i| hub[i] + (sdf.max[i] - hub[i]) * k);
            sdf.max[2] = sdf.max[2].min(GLASS_MAX_Z);
        }
        [desc.glass.mill_grid; 3]
    } else { dims };
    // Glass ripples while a kick plays out (also ripples warped optical lenses).
    if kick > 0.01 && sdf.look.glass && (desc.glass.crown == 0. || desc.glass.lens_warp > 0.01) && !desc.glass.flora && !desc.glass.tectonic {
        sdf.sculpt.curl += 0.05 * desc.glass.size * kick / KICK_PHASE;
    }
    if !sdf.moves() {
        // A still form builds once.
        sdf.time = 0.0;
    } else if desc.preset.liquid().is_some() {
        // A slow collider under a pour rebuilds at 15 Hz.
        sdf.time = (sdf.time * COLLIDER_HZ).floor() / COLLIDER_HZ;
    }
    (dims, sdf, mill_field, mill_core_loop_period)
}

#[derive(Clone, Default)]
struct CoreClock {
    phase: f32,
    last: Option<f32>,
    edge: KickEdge,
    kick: f32,
    field: [f32; 4],
}

#[derive(Default)]
struct StageCore {
    key: String,
    volume: Option<SdfVolume>,
    clock: CoreClock,
}

/// A Forge layer's matter: its passes, volume and solver, and the state
/// the impulse drives.
pub(crate) struct MatterLayer {
    cores: Vec<StageCore>,
    primary_key: Option<String>,
    parked_clocks: std::collections::HashMap<String, CoreClock>,
    matter: Matter,
    volume: Option<(MatterPreset, SdfVolume)>,
    contact_volume: Option<SdfVolume>,
    /// What the contact field was last voxelized from (each stage mesh's
    /// buffer, topology and placement, and the grid's bounds); a still
    /// stage is not voxelized again.
    contact_built: Option<(Vec<(wgpu::Buffer, u32, u64, super::camera::Mat4)>, [f32; 3], [f32; 3])>,
    /// Some stage meshes are rewritten in place every frame (Apparition
    /// kernels): set by the layer before `step`, the contact field is then
    /// voxelized every step.
    pub(crate) contact_animated: bool,
    /// Stage contact voxelizations so far (tests).
    pub(crate) contact_voxelized: u32,
    /// Keyed by preset, liquid, pool size and the model it pours over (a
    /// new collider starts a fresh pour: the old coat would hold its shape).
    solver: Option<(SolverKey, MpmSolver)>,
    adapter_r16: bool,
    phase: f32,
    pub(super) mill_field: [f32; 4],
    kick: f32,
    edge: KickEdge,
    splash: u32,
    last_time: Option<f32>,
    /// Shown frames since the solver last stepped.
    since_step: u32,
    /// The view the liquid surface was filtered for.
    surface_view: Option<(Camera, u32, u32)>,
    /// The model collider last voxelized (its matrix and index count) and
    /// frames since; `None` when the volume holds no mesh.
    voxelized: Option<(super::camera::Mat4, u32, u32)>,
    /// A liquid over a model drawn as a surface from its particles (an SDF
    /// volume over the solver's grid) instead of smoothed splats.
    liquid: Option<SdfVolume>,
    /// The flat layer a logo pour stands up (its frame view, size in
    /// pixels and source rect), set before each step.
    pub(crate) logo_frame: Option<(wgpu::TextureView, (u32, u32), [f32; 4])>,
    logo_passes: Option<LogoPasses>,
    /// Filling a model: the volume holds its cavity and draws as glass.
    filling: bool,
    cavity_passes: Option<CavityPasses>,
    /// The cavity's size and spout, read back once per voxelized model.
    cavity: Option<((super::camera::Mat4, u32), Cavity)>,
    cavity_read: Option<CavityRead>,
    /// The logo the slab was last built from.
    logo_built: Option<LogoDesc>,
    /// Filling with the container not drawn.
    walls_hidden: bool,
    /// Exact loop period in seconds (`0.0` = live playback).
    pub(crate) loop_period: f32,
    /// Evolution loop period for `millFieldLoop`, shared with `Mill`.
    mill_core_loop_period: f32,
}

/// A filled model's inside: its volume (m³) and where the spout goes.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Cavity {
    volume: f32,
    spout: Option<Vec3>,
}

/// The cavity's count and pick on their way back from the GPU, with what
/// they were measured on (model key, grid min, voxel size, dims).
struct CavityRead {
    buffer: wgpu::Buffer,
    /// Set the frame its copy is encoded: the copy must be submitted
    /// before the buffer is mapped.
    fresh: bool,
    mapped: Option<std::sync::Arc<std::sync::atomic::AtomicBool>>,
    key: (super::camera::Mat4, u32),
    min: Vec3,
    vox: f32,
    dims: [u32; 3],
    /// A logo's letters are separate rooms the wide spout fills together:
    /// count them all, not the biggest alone.
    whole: bool,
}

impl CavityRead {
    /// The result once it is back (map it the frame after its copy).
    fn poll(&mut self) -> Option<Cavity> {
        use std::sync::atomic::{AtomicBool, Ordering};
        if std::mem::take(&mut self.fresh) {
            return None;
        }
        let Some(flag) = &self.mapped else {
            let flag = std::sync::Arc::new(AtomicBool::new(false));
            let set = flag.clone();
            self.buffer.slice(..).map_async(wgpu::MapMode::Read, move |r| set.store(r.is_ok(), Ordering::Release));
            self.mapped = Some(flag);
            return None;
        };
        if !flag.load(Ordering::Acquire) {
            return None;
        }
        let raw: [u32; 3] = {
            let Ok(view) = self.buffer.slice(..).get_mapped_range() else {
                self.buffer.unmap();
                return Some(Cavity { volume: 0.0, spout: None });
            };
            let words: &[u32] = bytemuck::cast_slice(&view);
            [words[0], words[1], words[2]]
        };
        self.buffer.unmap();
        let (count, pick) = super::cavity::unpack([raw[0], raw[1]], self.dims);
        let count = if self.whole { raw[2] } else { count };
        Some(Cavity {
            volume: count as f32 * self.vox.powi(3),
            spout: pick.map(|c| std::array::from_fn(|k| self.min[k] + (c[k] as f32 + 0.5) * self.vox)),
        })
    }
}

/// Copy the cavity's result (written by `encode_cavity` this frame) out
/// for reading back, with what it was measured on.
fn cavity_read(
    device: &wgpu::Device,
    encoder: &mut wgpu::CommandEncoder,
    result: &wgpu::Buffer,
    volume: &SdfVolume,
    sdf: &SdfDesc,
    key: (super::camera::Mat4, u32),
    whole: bool,
) -> CavityRead {
    let bytes = super::cavity::RESULT_BYTES;
    let buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("Forge Cavity Readback"),
        size: bytes,
        usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    encoder.copy_buffer_to_buffer(result, 0, &buffer, 0, bytes);
    // `update` recentres the grid on cubic voxels: the pick is a cell of
    // that grid.
    let vox = volume.voxel_size(sdf.min, sdf.max);
    let half: Vec3 = std::array::from_fn(|k| volume.dims[k] as f32 * vox * 0.5);
    let min = std::array::from_fn(|k| (sdf.min[k] + sdf.max[k]) * 0.5 - half[k]);
    CavityRead { buffer, fresh: true, mapped: None, key, min, vox, dims: volume.dims, whole }
}

impl MatterLayer {
    /// Migrate the primary Stage glass clock when the owning slot changes
    /// (e.g. slot 0 hidden or reordered) so neither the newly promoted primary
    /// nor the demoted sibling jumps back to phase 0.
    pub(super) fn migrate_primary(&mut self, next_key: Option<&str>) {
        if self.primary_key.as_deref() == next_key {
            return;
        }
        if let Some(prev_key) = self.primary_key.take() {
            let outgoing = CoreClock {
                phase: self.phase,
                last: self.last_time,
                edge: self.edge,
                kick: self.kick,
                field: self.mill_field,
            };
            if self.parked_clocks.len() >= 16 {
                self.parked_clocks.clear();
            }
            self.parked_clocks.insert(prev_key, outgoing);
        }
        if let Some(key) = next_key {
            let restored = self.cores.iter().position(|c| c.key == key)
                .map(|i| self.cores.swap_remove(i).clock)
                .or_else(|| self.parked_clocks.remove(key));
            if let Some(clock) = restored {
                self.phase = clock.phase;
                self.last_time = clock.last;
                self.edge = clock.edge;
                self.kick = clock.kick;
                self.mill_field = clock.field;
            }
            self.primary_key = Some(key.to_string());
        }
    }

    pub(super) fn set_primary_place(&mut self, queue: &wgpu::Queue, place: super::camera::Mat4) {
        if let Some((_, v)) = self.volume.as_mut() {
            if v.place != place {
                v.place = place;
                if let Some(sdf) = v.desc().cloned() {
                    v.update(queue, &sdf);
                }
            }
        }
    }

    pub(super) fn stage_cores<'a>(&mut self, device: &wgpu::Device, queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder, time: f32,
        quality: u32, extras: impl Iterator<Item = (&'a MatterDesc, super::camera::Mat4)>) {
        let mut old = std::mem::take(&mut self.cores);
        for (desc, place) in extras.take(7) {
            let Some(key) = &desc.stage_key else { continue };
            if desc.preset != MatterPreset::GyroidGlass { continue; }
            let mut core = match old.iter().position(|c| &c.key == key) {
                Some(i) => old.swap_remove(i),
                None => StageCore {
                    key: key.clone(),
                    volume: None,
                    clock: self.parked_clocks.remove(key).unwrap_or_default(),
                },
            };
            let dt = (time - core.clock.last.replace(time).unwrap_or(time)).clamp(0., 0.1);
            if core.clock.edge.rose(desc.impulse) { core.clock.kick = KICK_PHASE; }
            let step = core.clock.kick * (1. - (-dt * 6.).exp());
            core.clock.kick -= step;
            if self.loop_period > 0.0 {
                core.clock.phase = time * desc.morph_speed * desc.preset.morph_rate();
            } else {
                core.clock.phase += dt * desc.morph_speed * desc.preset.morph_rate() + step;
            }
            let (dims, sdf) = preset_volume(desc.preset, core.clock.phase);
            let (dims, sdf, field, _) = shape_glass(desc, dims, sdf, core.clock.phase, core.clock.kick, self.loop_period);
            // Fixed ratios preserve the isotropic box even for thin Loom columns.
            let dims = dims.map(|n| n * quality / 4);
            core.clock.field = field;
            if core.volume.as_ref().is_none_or(|v| v.dims != dims) {
                core.volume = Some(SdfVolume::new(device, &self.matter.sdf, dims, self.adapter_r16));
            }
            if let Some(v) = core.volume.as_mut() {
                let rebuild = v.desc() != Some(&sdf);
                if rebuild || v.place != place {
                    v.place = place;
                    v.over_backdrop = desc.glass.over_picture();
                    v.update(queue, &sdf);
                    if rebuild { v.encode_build(encoder); }
                }
            }
            self.cores.push(core);
        }
        // Park clocks of any secondary cores that were temporarily hidden.
        for leftover in old {
            if self.parked_clocks.len() < 16 {
                self.parked_clocks.insert(leftover.key, leftover.clock);
            }
        }
    }

    pub(super) fn mill_anchor(&self) -> [f32; 4] {
        self.cores.iter().find(|c| c.clock.field[0] > 0.).map_or(self.mill_field, |c| c.clock.field)
    }

    pub(super) fn mill_core_loop_period(&self) -> f32 {
        self.mill_core_loop_period
    }

    pub(crate) fn memory_bytes(&self) -> u64 {
        let mut total = 0u64;
        if let Some((_, v)) = &self.volume { total += v.memory_bytes(); }
        if let Some(v) = &self.contact_volume { total += v.memory_bytes(); }
        if let Some(v) = &self.liquid { total += v.memory_bytes(); }
        for core in &self.cores {
            if let Some(v) = &core.volume { total += v.memory_bytes(); }
        }
        if let Some((_, solver)) = &self.solver { total += solver.memory_bytes(); }
        total + self.matter.memory_bytes()
    }

    /// The glass and liquid volumes it draws (what caustics refract through).
    pub(crate) fn drawn_volumes(&self) -> Vec<&SdfVolume> {
        let model_collider = !self.filling && self.voxelized.is_some_and(|(_, count, _)| count != LOGO_MARK);
        let mut volumes: Vec<&SdfVolume> = if model_collider || self.walls_hidden { Vec::new() } else { self.volume.iter().map(|(_, v)| v).collect() };
        volumes.extend(self.liquid.iter());
        volumes.extend(self.cores.iter().filter_map(|c| c.volume.as_ref()));
        volumes
    }

    /// The SDF volume layout (group 1 of a pass that marches the volumes).
    pub(crate) fn volume_layout(&self) -> &wgpu::BindGroupLayout {
        &self.matter.sdf.volume_layout
    }

    pub(crate) fn new(device: &wgpu::Device, forge: &GhostForge) -> Self {
        Self {
            cores: Vec::new(),
            primary_key: None,
            parked_clocks: std::collections::HashMap::new(),
            matter: Matter::new(device, forge),
            volume: None,
            contact_volume: None,
            contact_built: None,
            contact_animated: false,
            contact_voxelized: 0,
            solver: None,
            // R16Float storage where the device lets the adapter's formats
            // in; `SdfVolume` falls back to Rgba16Float otherwise.
            adapter_r16: true,
            phase: 0.0,
            mill_field: [0.; 4],
            kick: 0.0,
            edge: KickEdge::default(),
            splash: 0,
            last_time: None,
            since_step: 0,
            surface_view: None,
            voxelized: None,
            liquid: None,
            logo_frame: None,
            logo_passes: None,
            filling: false,
            cavity_passes: None,
            cavity: None,
            cavity_read: None,
            logo_built: None,
            walls_hidden: false,
            loop_period: 0.0,
            mill_core_loop_period: 0.0,
        }
    }

    /// The picture behind the matter: a layer's frame (`rect` [x, y, w, h]
    /// of `view`), or none.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn set_backdrop(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        glass: &GlassShape,
        frame: Option<(&wgpu::TextureView, [f32; 4])>,
        camera: &Camera,
        aspect: f32,
        time: f32,
    ) {
        match frame {
            Some((view, rect)) if glass.over_layer => self.matter.backdrop.set_layer_frame(device, queue, view, rect),
            _ if glass.over_black => self.matter.backdrop.set_black(device, queue),
            _ if glass.over_space => self.matter.backdrop.set_sphere_space(device, queue, camera, aspect, time),
            _ => self.matter.backdrop.clear(),
        }
    }

    /// A loaded model is the liquid's collider.
    pub(crate) fn voxelized_model(&self) -> bool {
        self.voxelized.is_some()
    }

    /// The solver's substeps per frame (0 without one).
    pub(crate) fn substeps(&self) -> u32 {
        self.solver.as_ref().map_or(0, |(_, s)| s.substeps())
    }

    /// Particles live in the solver (0 without one).
    pub(crate) fn particles(&self) -> u32 {
        self.solver.as_ref().map_or(0, |(_, s)| s.active)
    }

    pub(super) fn runoff_inputs(&self, desc: &MatterDesc) -> Option<(&MpmSolver, &SdfVolume, &SdfVolume, Vec3)> {
        if !desc.surface || !desc.detail.iter().any(|v| *v > 0.) { return None; }
        let jet = desc.jet?;
        let solver = &self.solver.as_ref()?.1;
        if solver.active == 0 { return None; }
        let shape = self.contact_volume.as_ref().or_else(|| self.volume.as_ref().map(|v| &v.1))?;
        let mut gravity = jet.gravity;
        if let Some([x,z]) = desc.tilt { gravity[0] += x; gravity[2] += z; }
        Some((solver, shape, self.liquid.as_ref()?, gravity))
    }

    /// Build the volume and step the solver for this frame.
    pub(crate) fn step(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        desc: &MatterDesc,
        time: f32,
        collider: Option<ColliderMesh<'_>>,
        solids: &[(&super::gbuffer::GpuMesh, super::camera::Mat4)],
    ) {
        let dt = match self.last_time {
            Some(last) if time > last => (time - last).min(0.1),
            Some(_) => 0.0,
            None => 1.0 / 60.0,
        };
        self.last_time = Some(time);
        let kicked = self.edge.rose(desc.impulse);
        if kicked {
            self.kick = KICK_PHASE;
            self.splash = SPLASH_FRAMES;
        }
        // The kick eases out over about half a second.
        let kick_step = (self.kick * (1.0 - (-dt * 6.0).exp())).min(self.kick);
        self.kick -= kick_step;
        if self.loop_period > 0.0 {
            self.phase = time * desc.morph_speed * desc.preset.morph_rate();
        } else {
            self.phase += dt * desc.morph_speed * desc.preset.morph_rate() + kick_step;
        }

        let (mut dims, mut sdf) = preset_volume(desc.preset, self.phase);
        // A liquid over a model: the model's field replaces the preset form.
        // A model picked but not loaded yet (or gone): an empty stage, never
        // the preset form flashing in under the pour.
        let collider = collider.filter(|c| desc.preset.liquid().is_some() && c.index_count >= 3);
        let logo = desc.logo.filter(|_| desc.preset.liquid().is_some() && self.logo_frame.is_some());
        let bounds = match (&collider, &logo) {
            (Some(c), _) => Some(model_bounds(&c.model)),
            (None, Some(l)) => Some(logo_bounds(l)),
            _ => None,
        };
        if collider.is_some() || logo.is_some() || (desc.collider.is_some() && desc.preset.liquid().is_some()) {
            sdf = model_collider_form(bounds);
        }
        if logo.is_some() {
            // The slab draws itself (glazed white) and shades the pour.
            sdf.casts_shadow = true;
        }
        // Filling a model or logo: its skin is clear glass (no shadow: the
        // liquid inside is lit through it).
        let fill = desc.fill && (collider.is_some() || logo.is_some());
        self.walls_hidden = fill && desc.walls_hidden;
        if fill {
            sdf.look = Look { albedo: [1.0; 3], roughness: 0.02, glass: true, ior: 1.5, absorption: [0.35, 0.25, 0.2], ..Look::default() };
            sdf.casts_shadow = false;
            // Glass shows every step of its field in the refraction: a grid
            // fitted to the model's own box, `FILL_GRID` cells on its longest
            // side, in place of the preset's coarser one.
            dims = fill_dims(sdf.min, sdf.max);
        }
        if fill != self.filling {
            // Mode change: voxelize afresh (shell or cavity).
            self.filling = fill;
            self.voxelized = None;
            self.cavity = None;
            self.cavity_read = None;
            self.logo_built = None;
        }
        let (dims, sdf, field, core_lp) = shape_glass(desc, dims, sdf, self.phase, self.kick, self.loop_period);
        self.mill_core_loop_period = core_lp;
        self.mill_field = field;
        if self.volume.as_ref().is_none_or(|(preset, v)| *preset != desc.preset || v.dims != dims) {
            self.volume = Some((desc.preset, SdfVolume::new(device, &self.matter.sdf, dims, self.adapter_r16)));
            self.voxelized = None;
        }
        let over = desc.glass.over_picture() && self.matter.backdrop.is_set() && sdf.look.glass;
        // Re-voxelize a model collider when it moves or changes, and now and
        // then in case it animates.
        let revoxelize = match (&collider, self.voxelized) {
            // A filled model holds still (its cavity is measured once).
            (Some(c), Some((model, count, age))) => model != c.model || count != c.index_count || (!fill && age + 1 >= REVOXELIZE_FRAMES),
            (Some(_), None) => true,
            // A logo follows its layer's frame (filled too: an unchanged
            // shape measures the same room, so the pour goes on).
            (None, Some((_, count, age))) if logo.is_some() && count == LOGO_MARK => self.logo_built != logo || age + 1 >= REVOXELIZE_FRAMES,
            (None, Some(_)) => true,
            (None, None) => logo.is_some(),
        };
        // A logo's clock runs every frame it is not rebuilt (its volume is
        // updated most frames, so the plain clock below rarely ticks).
        if !revoxelize
            && logo.is_some()
            && let Some((_, count, age)) = self.voxelized.as_mut()
            && *count == LOGO_MARK
        {
            *age += 1;
        }
        if let Some((_, volume)) = self.volume.as_mut()
            && (volume.desc() != Some(&sdf) || volume.over_backdrop != over || revoxelize)
        {
            volume.over_backdrop = over;
            // `update` sets the grid bounds the voxelizer reads.
            volume.update(queue, &sdf);
            match &collider {
                Some(c) if revoxelize => {
                    // As a shell a voxel and a half thick: models are rarely
                    // sealed (separate parts, open seams), and inside/outside
                    // by ray parity then fills whole columns under them.
                    let shell = volume.voxel_size(sdf.min, sdf.max) * 1.5;
                    volume.encode_voxelize(device, queue, encoder, c.vertices, c.indices, c.index_count, c.model, shell, c.parts);
                    volume.set_picture(device, encoder, &self.matter.sdf, None);
                    volume.hollow = 0.0;
                    // Its fine glass grid (FILL_GRID) shades with a wider gradient.
                    volume.normal_voxels = if fill { 2.5 } else { 0.0 };
                    if fill && !desc.solid {
                        // Its inside, drawn as the shell round it. The
                        // voxelizer measures 3 voxels out: the spout goes
                        // where the inside is at least that far from the skin.
                        let passes = self.cavity_passes.get_or_insert_with(|| CavityPasses::new(device));
                        let vox = volume.voxel_size(sdf.min, sdf.max);
                        volume.encode_cavity(device, encoder, passes, shell, (3.0 * vox - shell) * 0.95, false);
                        volume.hollow = shell;
                        self.cavity_read = Some(cavity_read(device, encoder, &passes.result, volume, &sdf, (c.model, c.index_count), false));
                    }
                    volume.update(queue, &sdf);
                    self.voxelized = Some((c.model, c.index_count, 0));
                }
                Some(_) => {}
                None if logo.is_some() => {
                    if revoxelize && let (Some(l), Some((frame, px, rect))) = (logo.as_ref(), self.logo_frame.as_ref()) {
                        let passes = self.logo_passes.get_or_insert_with(|| LogoPasses::new(device));
                        // Filled, its walls are a room's: sloped all through (no
                        // flat clamp), so liquid the pool's weight squeezes
                        // into them is always pushed back in.
                        volume.encode_extrude(device, encoder, passes, frame, *px, *rect, l, if fill { 1.0e4 } else { 3.0 });
                        // Its own colours on the faces (the live frame).
                        volume.set_picture(device, encoder, &self.matter.sdf, Some(frame));
                        volume.hollow = 0.0;
                        self.logo_built = Some(*l);
                        if fill {
                            // The shape is a room: its inside (the slab,
                            // signed already) is where the liquid goes, the
                            // rest of the grid is wall.
                            let vox = volume.voxel_size(sdf.min, sdf.max);
                            // A thin wall and a spout a voxel clear: letter
                            // strokes are only a few voxels wide.
                            let wall = vox;
                            let cavity = self.cavity_passes.get_or_insert_with(|| CavityPasses::new(device));
                            volume.encode_cavity(device, encoder, cavity, wall, vox * 0.75, true);
                            volume.hollow = wall;
                            self.cavity_read = Some(cavity_read(device, encoder, &cavity.result, volume, &sdf, (super::camera::IDENTITY, LOGO_MARK), true));
                        }
                        volume.update(queue, &sdf);
                        self.voxelized = Some((super::camera::IDENTITY, LOGO_MARK, 0));
                    }
                }
                None => {
                    if self.voxelized.take().is_some() {
                        volume.clear_mesh();
                        volume.set_picture(device, encoder, &self.matter.sdf, None);
                        volume.update(queue, &sdf);
                    }
                }
            }
            volume.encode_build(encoder);
        } else if let Some((_, count, age)) = self.voxelized.as_mut()
            && *count != LOGO_MARK
        {
            *age += 1;
        }

        if solids.is_empty() {
            self.contact_volume = None;
            self.contact_built = None;
        }
        let Some(liquid) = desc.poured() else {
            self.liquid = None;
            self.solver = None;
            return;
        };
        if let Some(read) = self.cavity_read.as_mut()
            && let Some(cavity) = read.poll()
        {
            // The same room measured again (a logo re-extruded as its layer
            // plays): keep the old measure, so the pour goes on.
            let same = self.cavity.is_some_and(|(key, old)| {
                key == read.key && old.spout.is_some() == cavity.spout.is_some() && (old.volume - cavity.volume).abs() <= 0.05 * old.volume.max(1e-6)
            });
            if !same {
                self.cavity = Some((read.key, cavity));
            }
            self.cavity_read = None;
        }
        // Filling waits for its cavity; one too small (or open) holds nothing.
        let cavity = self.cavity.filter(|(key, _)| fill && self.voxelized.is_some_and(|(m, n, _)| (m, n) == *key)).map(|(_, c)| c);
        if fill && cavity.is_none_or(|c| c.spout.is_none() || c.volume < 1e-4) {
            self.solver = None;
            self.liquid = None;
            return;
        }
        // Over a model the amount sets the pool; with a floor the pour
        // stops when it is all out, without one it falls away and pours on.
        let over_model = self.voxelized.is_some() && desc.collider.is_some();
        let capacity = match cavity {
            // Filled to `amount` of the inside, at the solver's rest density.
            Some(c) => (desc.amount * FILL_SHARE * c.volume / POUR_DOMAIN.dx.powi(3) * LIQUID_PPC).clamp(2_000.0, MODEL_POUR_MAX) as u32,
            None if over_model => (MODEL_POUR_MIN + desc.amount * (MODEL_POUR_MAX - MODEL_POUR_MIN)) as u32,
            // The legacy 12k glass pool can recycle a three-way jet before
            // it reaches the glass. Keep the allocation fixed across live edits.
            None if desc.jet.is_some() && desc.preset == MatterPreset::GoldOverGlass => desc.max_particles.max(100_000),
            None => desc.max_particles,
        };
        let floor = (!over_model && desc.jet.is_none()) || desc.floor || fill;
        let key = (desc.preset, liquid, capacity, self.voxelized.and(desc.collider.clone()), floor, if over_model { desc.pour_take } else { 0 }, fill, desc.jet.is_some());
        let fresh = self.solver.as_ref().is_none_or(|(have, _)| *have != key);
        if fresh {
            let (mut domain, _) = preset_pour(desc.preset);
            if !floor {
                let extra = (ABYSS_DEPTH / domain.dx).ceil() as u32;
                domain.origin[1] -= extra as f32 * domain.dx;
                domain.dims[1] += extra;
            }
            let mut solver = MpmSolver::new(device, domain, liquid.material(), &[], capacity);
            solver.frame_span = SIM_EVERY as f32;
            solver.recycle = !over_model || !floor;
            // The floor is y = 0; a few cells up catches the run-off.
            solver.recycle_floor = if floor { 0.06 } else { ABYSS_RECYCLE };
            // Two substeps a step whatever the span: past the wave limit the
            // solver softens the bulk stiffness (a little more give in the pool).
            solver.max_substeps = if fill { FILL_SUBSTEPS } else { SIM_SUBSTEPS };
            // Over a model the ink wets it: it clings and runs down the
            // form rather than leaving the top as a free sheet.
            if self.voxelized.is_some() {
                solver.adhesion = if fill { 0.0 } else { MODEL_ADHESION };
                solver.cohesion = MODEL_COHESION;
            }
            self.solver = Some((key, solver));
            self.since_step = u32::MAX / 2;
        }
        self.since_step += 1;
        if self.since_step < SIM_EVERY {
            return;
        }
        self.since_step = 0;
        let (_, mut nozzle) = preset_pour(desc.preset);
        // The target's half-width (x) and half-depth (z).
        let half = bounds.map_or([0.7, 0.0, 0.7], |(lo, hi)| std::array::from_fn(|k| (hi[k] - lo[k]) * 0.5));
        if let (Some(spout), Some(l)) = (cavity.and_then(|c| c.spout), logo.filter(|_| fill)) {
            // A shape filled: a line of spouts across it at the spout's
            // height, each drop placed where the line is inside (in every
            // letter that reaches it).
            nozzle = Emitter {
                position: [l.x, spout[1], spout[2]],
                velocity: [0.0, -1.0, 0.0],
                radius: FILL_SPOUT_RADIUS * 0.5,
                rate: 0.0,
                extent: [half[0], 0.0, 0.0],
                inside: true,
            };
        } else if let Some(spout) = cavity.and_then(|c| c.spout) {
            // Inside, at the top of the cavity: a gentle stream down, as
            // wide across as asked (each drop placed inside).
            nozzle = Emitter {
                position: spout,
                velocity: [0.0, -1.0, 0.0],
                radius: FILL_SPOUT_RADIUS,
                rate: 0.0,
                extent: [half[0] * desc.pour_width, 0.0, half[2] * desc.pour_width * 0.5],
                // Flagged inside even as one stream: a fill's pool keeps
                // its volume (see the solver's G2P).
                inside: true,
            };
        } else if over_model {
            nozzle.position[0] += desc.pour_at[0];
            nozzle.position[2] += desc.pour_at[1];
            // A wide spout: a curtain across the target.
            nozzle.extent = [half[0] * desc.pour_width, 0.0, 0.0];
        }
        if let Some(j) = desc.jet {
            nozzle.position = j.position;
            nozzle.velocity = j.velocity;
            nozzle.radius = j.radius;
            nozzle.extent = [j.sheet, 0., 0.];
        }
        // The iPad's Pencil moves the spout while it pours.
        if let Some([x, z]) = desc.live_pour_at {
            nozzle.position[0] = x;
            nozzle.position[2] = z;
        }
        let Some((_, solver)) = self.solver.as_mut() else { return };
        let base = liquid.material();
        solver.material.viscosity = base.viscosity * desc.viscosity * if desc.collider.is_some() || desc.jet.is_some() { desc.style.thickness() } else { 1.0 };
        // A room's walls are slick glass: a fill runs down them to the pool
        // (a thin room is mostly wall).
        if fill {
            solver.material.friction = 0.0;
        }
        // The level thickens the pour; a kick adds a burst.
        let rate = desc.pour * (1.0 + desc.impulse) * if self.splash > 0 { 1.6 } else { 1.0 };
        let primary_flow = desc.jet.map_or(1., |j| j.flow);
        solver.emitter = if rate > 0.01 && primary_flow > 0. {
            nozzle.velocity = nozzle.velocity.map(|v| v * rate.sqrt());
            nozzle.radius *= rate.sqrt().clamp(0.5, 1.6);
            if let Some(j) = desc.jet {
                nozzle.radius = (nozzle.radius * primary_flow.sqrt()).min(0.14);
                j.constrain(&mut nozzle, solver.domain);
            }
            Some(nozzle)
        } else {
            None
        };
        solver.auxiliaries = desc.auxiliaries.map(|source| {
            let j = desc.jet?;
            if rate <= 0.01 { return None; }
            let mut e = source?;
            e.velocity = e.velocity.map(|v| v * rate.sqrt());
            e.radius = (e.radius * rate.sqrt().clamp(0.5, 1.6)).min(0.14);
            j.constrain(&mut e, solver.domain);
            Some(e)
        });
        solver.fields.clear();
        if self.splash > 0 && fill {
            // Inside a model a kick sloshes the fill.
            let at = [nozzle.position[0], nozzle.position[1] - 0.25, nozzle.position[2]];
            solver.fields.push(ForceField::Attract { position: at, strength: -40.0 * self.splash as f32 / SPLASH_FRAMES as f32, radius: 0.3 });
            self.splash = self.splash.saturating_sub(SIM_EVERY);
        } else if self.splash > 0 {
            // Push the pool out from under the nozzle: a crown.
            let at = [nozzle.position[0], 0.3, nozzle.position[2]];
            solver.fields.push(ForceField::Attract { position: at, strength: -90.0 * self.splash as f32 / SPLASH_FRAMES as f32, radius: 0.45 });
            self.splash = self.splash.saturating_sub(SIM_EVERY);
        }
        // A performer's hands on the liquid, and the stage tilted under it.
        solver.fields.extend(desc.forces.iter().flatten().copied());
        if let Some([x, z]) = desc.tilt {
            solver.fields.push(ForceField::Wind { acceleration: [x, 0.0, z] });
        }
        if let Some(j) = desc.jet {
            solver.domain.gravity = -j.gravity[1];
            solver.domain.time_scale = POUR_DOMAIN.time_scale * j.speed;
            solver.adhesion = j.adhesion;
            solver.cohesion = j.cohesion;
            if j.gravity[0] != 0. || j.gravity[2] != 0. {
                solver.fields.push(ForceField::Wind { acceleration: [j.gravity[0], 0., j.gravity[2]] });
            }
            if j.swirl != 0. {
                solver.fields.push(ForceField::Vortex { position: [nozzle.position[0], 0.8, nozzle.position[2]], strength: j.swirl, radius: 0.7 });
            }
            if j.turbulence > 0. {
                solver.fields.push(ForceField::Turbulence { strength: j.turbulence, frequency: 4. });
            }
        }
        // Bake the contact field separately so the visible mesh never gets
        // a second opaque SDF skin. Reuse the GPU grid between steps.
        if !solids.is_empty() {
            let volume = self.contact_volume.get_or_insert_with(||
                SdfVolume::new(device, &self.matter.sdf, [80, 96, 80], self.adapter_r16));
            let mut contact = sdf.clone();
            contact.min = [-1., 0., -1.];
            contact.max = [1., 2.4, 1.];
            contact.sculpt.merge = 0.005;
            let key: Vec<_> = solids.iter().map(|(mesh, model)| (mesh.vertices.clone(), mesh.index_count, mesh.generation, *model)).collect();
            let still = !self.contact_animated && self.contact_built.as_ref().is_some_and(|(k, lo, hi)| *k == key && *lo == contact.min && *hi == contact.max);
            if !still {
                // One upload: the bounds the voxelizer reads and the shells present.
                volume.mark_stage_contact();
                volume.update(queue, &contact);
                volume.stage_shells(device, queue, encoder, solids);
                volume.encode_build(encoder);
                self.contact_voxelized += 1;
                self.contact_built = Some((key, contact.min, contact.max));
            } else if volume.desc() != Some(&contact) {
                // The forms moved over the same shells: build, no voxelizing.
                volume.update(queue, &contact);
                volume.encode_build(encoder);
            }
        }
        let collider = self.contact_volume.as_ref().or_else(|| self.volume.as_ref().map(|(_, v)| v));
        solver.encode_frame(device, queue, encoder, collider);

        // Over a model the liquid is a real surface: its particles into a
        // field on the solver's grid, marched and shaded like the forms.
        if (desc.collider.is_some() || desc.surface) && solver.active > 0 {
            let d = solver.domain;
            if self.liquid.as_ref().is_none_or(|v| v.dims != d.dims) {
                let mut volume = SdfVolume::new(device, &self.matter.sdf, d.dims, self.adapter_r16);
                volume.coarse = true;
                volume.liquid = true;
                self.liquid = Some(volume);
            }
            let volume = self.liquid.as_mut().expect("made above");
            // Inside glass the liquid is opaque: the glass refracts it.
            // Inside glass the liquid is opaque (the glass refracts it);
            // water poured over stays clear.
            let clarity = match desc.style {
                _ if fill => 0.0,
                LiquidStyle::Water => desc.clarity.max(0.9),
                _ => desc.clarity,
            };
            let mut sdf = liquid_surface(&d, liquid, desc.liquid_colour, clarity, desc.style);
            if desc.jet.is_some() && sdf.look.glass {
                sdf.look.ior = desc.ior.unwrap_or(sdf.look.ior);
                sdf.look.dispersion = desc.dispersion.unwrap_or(0.);
            }
            volume.caustics = match desc.style {
                LiquidStyle::Water => 1.0,
                LiquidStyle::Lava => -1.0,
                _ => 0.0,
            };
            volume.caustic_time = time;
            volume.mark_mesh();
            volume.update(queue, &sdf);
            let cells_to_world = [[d.dx, 0.0, 0.0, 0.0], [0.0, d.dx, 0.0, 0.0], [0.0, 0.0, d.dx, 0.0], [d.origin[0], d.origin[1], d.origin[2], 1.0]];
            let (_, slot) = solver.particle_buffers();
            volume.encode_liquid_field(device, queue, encoder, solver.particles(), slot, solver.active, cells_to_world, LIQUID_PPC, LIQUID_ISO);
            volume.encode_build(encoder);
        } else {
            self.liquid = None;
            // The glossy screen-space surface wears the same liquid as the
            // volume would: mercury, water, lava, chocolate or a colour.
            if desc.jet.is_some() {
                let clarity = if desc.style == LiquidStyle::Water { desc.clarity.max(0.9) } else { desc.clarity };
                let mut look = liquid_surface(&solver.domain, liquid, desc.liquid_colour, clarity, desc.style).look;
                if look.glass {
                    look.ior = desc.ior.unwrap_or(look.ior);
                }
                let (appearance, glow) = screen_look(&look);
                solver.material.appearance = appearance;
                solver.material.glow = glow;
            }
        }
    }

    /// Shadows and every surface into the forge's G-buffer, matter included.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn encode_surfaces(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        forge: &GhostForge,
        frame: &PreparedFrame,
        lights: &[SpotLight],
        camera: &Camera,
        height: u32,
        aspect: f32,
    ) {
        let focal_px = height as f32 * 0.5 / (camera.fov_y(aspect) * 0.5).tan();
        // A model collider is never drawn (the model draws itself), unless
        // filled: then it is the model, as glass.
        let model_collider = !self.filling && self.voxelized.is_some_and(|(_, count, _)| count != LOGO_MARK);
        let mut volumes: Vec<&SdfVolume> = if model_collider || self.walls_hidden { Vec::new() } else { self.volume.iter().map(|(_, v)| v).collect() };
        // A surfaced liquid draws as its volume, not as splats.
        let solvers: Vec<&MpmSolver> = if self.liquid.is_some() { Vec::new() } else { self.solver.iter().map(|(_, s)| s).collect() };
        volumes.extend(self.liquid.iter());
        volumes.extend(self.cores.iter().filter_map(|c| c.volume.as_ref()));
        let view = (*camera, height, aspect.to_bits());
        // The surface refilters the frame after a step, so no frame carries
        // both the step and the filter.
        let fresh = self.since_step == 1 || self.surface_view != Some(view);
        self.surface_view = Some(view);
        self.matter.encode_surfaces(device, queue, encoder, forge, frame, lights, &volumes, &solvers, focal_px, fresh);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn screen_surface_wears_the_liquid_style() {
        let (d, _) = preset_pour(MatterPreset::GoldOverGlass);
        let look = |style| screen_look(&liquid_surface(&d, Liquid::Gold, None, 0.0, style).look);
        let Appearance::Liquid { albedo, metallic, .. } = look(LiquidStyle::Mercury).0 else { panic!() };
        assert!(metallic > 0.5 && albedo[2] > albedo[0], "mercury is a cool mirror: {albedo:?}");
        let (lava, glow) = look(LiquidStyle::Lava);
        let Appearance::Liquid { albedo, metallic, .. } = lava else { panic!() };
        assert!(metallic < 0.5 && albedo[0] < 0.1 && glow > 0.1, "lava is a dark crust that glows: {albedo:?} {glow}");
        let Appearance::Liquid { absorption, .. } = screen_look(&liquid_surface(&d, Liquid::Gold, None, 0.9, LiquidStyle::Water).look).0 else { panic!() };
        assert!(absorption.iter().all(|a| *a < 100.0), "water stays clear: {absorption:?}");
    }

    #[test]
    fn matter_params_read_with_defaults_and_clamps() {
        let d = MatterDesc::parse(&serde_json::json!({ "preset": "viscous-ink", "viscosity": 50, "pour": -1, "impulse": 0.4 }));
        assert_eq!(d.preset, MatterPreset::ViscousInk);
        assert_eq!(d.poured(), Some(Liquid::Ink));
        assert_eq!(d.viscosity, 8.0);
        assert_eq!(d.pour, 0.0);
        assert_eq!(d.impulse, 0.4);
        let glass = MatterDesc::parse(&serde_json::json!({ "preset": "gyroid-glass", "material": "gold" }));
        assert_eq!(glass.poured(), None, "glass presets never pour");
        let swapped = MatterDesc::parse(&serde_json::json!({ "preset": "gold-pour", "material": "ink" }));
        assert_eq!(swapped.poured(), Some(Liquid::Ink));
        assert_eq!(MatterDesc::parse(&serde_json::json!({})).preset, MatterPreset::MorphGlass);
    }

    #[test]
    fn directed_sheet_stays_in_the_ink_tank() {
        let j = Jet::parse(&serde_json::json!({
            "nozzle": [-3, 3, 1], "jet": [5, 0, -8], "gravity": [0, 12, 0],
            "jetRadius": 1, "sheet": 2
        }));
        let (d, mut e) = preset_pour(MatterPreset::ViscousInk);
        e.position = j.position;
        e.radius = j.radius;
        e.extent[0] = j.sheet;
        j.constrain(&mut e, d);
        assert!(e.position[0] >= -0.211 && e.position[1] <= 1.811 && e.position[2] <= 0.711);
        assert_eq!(j.velocity, [4., 0., -4.]);
        assert_eq!(j.gravity, [0., 12., 0.]);
    }

    #[test]
    fn live_forces_spout_and_tilt_read_and_clamp() {
        let d = MatterDesc::parse(&serde_json::json!({
            "preset": "gold-pour",
            "forces": [
                { "kind": "attract", "position": [0.1, 0.3, 9.0], "strength": -500, "radius": 0.2 },
                { "kind": "nope", "strength": 1 },
                { "kind": "vortex", "position": [0, 0.3, 0], "strength": 40 },
                { "kind": "attract", "position": [0, 0], "strength": 1 },
                { "kind": "turbulence", "strength": 3 },
                { "kind": "vortex", "position": [0, 0, 0], "strength": 1 },
                { "kind": "vortex", "position": [0, 0, 0], "strength": 2 }
            ],
            "pourAt": [3, -0.2],
            "tilt": [20, 1]
        }));
        assert_eq!(d.forces[0], Some(ForceField::Attract { position: [0.1, 0.3, 4.0], strength: -200.0, radius: 0.2 }));
        assert_eq!(d.forces[1], Some(ForceField::Vortex { position: [0.0, 0.3, 0.0], strength: 40.0, radius: 0.3 }));
        assert!(matches!(d.forces[2], Some(ForceField::Turbulence { .. })));
        assert!(matches!(d.forces[3], Some(ForceField::Vortex { strength, .. }) if strength == 1.0), "at most four, in order");
        assert_eq!(d.live_pour_at, Some([0.95, -0.2]));
        assert_eq!(d.tilt, Some([9.8, 1.0]));
        let none = MatterDesc::parse(&serde_json::json!({}));
        assert_eq!(none.forces, [None; MAX_LIVE_FORCES]);
        assert_eq!((none.live_pour_at, none.tilt), (None, None));

    }

    #[test]
    fn glass_shape_scales_and_warps_the_form_and_defaults_change_nothing() {
        let plain = MatterDesc::parse(&serde_json::json!({ "preset": "morph-glass" }));
        let mut untouched = morph_glass(1.0);
        plain.glass.apply(&mut untouched);
        assert_eq!(untouched, morph_glass(1.0), "default shape is the preset");

        let wild = MatterDesc::parse(&serde_json::json!({
            "preset": "morph-glass", "size": 2.5, "deform": 1, "drift": 3, "offsetX": 0.5,
            "backdrop": "layer", "tint": [1, 0.2, 0.6], "tintAmount": 1, "frost": 0.3
        }));
        assert!(wild.glass.over_layer);
        let mut big = morph_glass(1.0);
        wild.glass.apply(&mut big);
        let base = morph_glass(1.0);
        assert!(big.max[0] - big.min[0] > 2.5 * (base.max[0] - base.min[0]), "grows with size and warp");
        assert!(big.max[2] <= GLASS_MAX_Z && big.min[2] < big.max[2], "stays in front of the camera");
        assert!(big.sculpt.curl > 0.8, "deform warps hard");
        assert_eq!(big.look.roughness, 0.3);
        assert!(big.look.absorption[1] > big.look.absorption[0], "tint absorbs its complement");
        assert!((big.forms[0].center[0] - (base.forms[0].center[0] * 2.5 + 0.5)).abs() < 1e-5);
    }

    #[test]
    fn a_running_pour_makes_no_gpu_objects_and_counts_its_memory() {
        use super::super::layer::{ForgeLayer, ForgeSceneDesc};
        use super::super::mpm_solver::MADE;
        let Some(gpu) = super::super::test_gpu_core_limits() else {
            eprintln!("no GPU adapter: skipped");
            return;
        };
        let device = &gpu.device;
        let scope = device.push_error_scope(wgpu::ErrorFilter::Validation);
        let (width, height) = (320u32, 180u32);
        let format = wgpu::TextureFormat::Rgba16Float;
        let mut layer = ForgeLayer::new(device, &gpu.queue, width, height, format);
        let output = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Pour Alloc Test Slot"),
            size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let view = output.create_view(&Default::default());
        // A pour over a still stage (a floor and a ball), splashing.
        let scene = |surface: bool| ForgeSceneDesc::from_params(&serde_json::json!({ "forge": { "producers": [
            { "kind": "primitive", "shape": "plane", "position": [0, 0, 0], "scale": [40, 1, 40] },
            { "kind": "primitive", "shape": "sphere", "position": [0, 1, 0], "scale": [0.3, 0.3, 0.3] },
            { "kind": "matter", "preset": "gold-pour", "maxParticles": 40000, "wetness": 1, "foam": 1, "drips": 1, "spray": 1,
              "stageCollision": true, "liquidSurface": surface }
        ]}}));
        let mut frame = 0;
        let mut run = |layer: &mut ForgeLayer, desc: &ForgeSceneDesc, frames: u32| {
            for _ in 0..frames {
                let mut encoder = device.create_command_encoder(&Default::default());
                layer.render(device, &gpu.queue, &mut encoder, desc, frame as f32 / 60.0, &view, None, None);
                gpu.queue.submit([encoder.finish()]);
                frame += 1;
            }
        };
        let made = || MADE.with(std::cell::Cell::get);
        for surface in [false, true] {
            let desc = scene(surface);
            run(&mut layer, &desc, 10);
            let (before, voxelized) = (made(), layer.matter_layer().unwrap().contact_voxelized);
            assert!(before > 0 && voxelized > 0, "the probes see the first frames' objects");
            run(&mut layer, &desc, 12);
            let m = layer.matter_layer().unwrap();
            assert!(m.particles() > 0, "the pour runs");
            assert_eq!(made(), before, "no buffers or bind groups made per frame (surface {surface})");
            assert_eq!(m.contact_voxelized, voxelized, "a still stage is voxelized once");
            let solver = m.solver.as_ref().unwrap().1.memory_bytes();
            assert!(solver > 1 << 20 && m.memory_bytes() > solver, "the solver counts: {solver} of {}", m.memory_bytes());
            if surface {
                // Drawn as a volume: the screen-space surface's targets are gone.
                assert!(!m.matter.mpm.has_liquid_surface());
            } else {
                assert!(m.matter.mpm.has_liquid_surface());
                assert!(m.memory_bytes() >= solver + m.matter.mpm.memory_bytes() && m.matter.mpm.memory_bytes() > 0);
            }
        }
        let _ = device.poll(wgpu::PollType::wait_indefinitely());
        if let Some(err) = pollster::block_on(scope.pop()) { panic!("{err}"); }
    }

    #[test]
    fn the_impulse_kicks_once_per_rising_edge() {
        let mut edge = KickEdge::default();
        let kicks: Vec<bool> = [0.0, 0.6, 0.9, 0.4, 0.6, 0.1, 0.7].iter().map(|&l| edge.rose(l)).collect();
        assert_eq!(kicks, [false, true, false, false, false, false, true]);
    }

    #[test]
    fn clock_migration_preserves_phase_when_owner_changes() {
        let mut parked = std::collections::HashMap::new();
        let mut cores = vec![StageCore {
            key: "forge-mill#slot-1".into(),
            volume: None,
            clock: CoreClock { phase: 4.25, last: Some(12.0), kick: 0.3, field: [1.0, 0.0, 0.0, 0.0], ..Default::default() },
        }];
        // Simulate hiding slot-0 (primary phase 9.5) so slot-1 becomes primary.
        parked.insert("forge-mill#slot-0".to_string(), CoreClock { phase: 9.5, last: Some(12.0), ..Default::default() });
        let promoted = cores.iter().position(|c| c.key == "forge-mill#slot-1").map(|i| cores.swap_remove(i).clock).unwrap();
        assert_eq!(promoted.phase, 4.25);
        assert_eq!(promoted.kick, 0.3);
        // Unhiding slot-0 recovers its parked clock.
        let restored = parked.remove("forge-mill#slot-0").unwrap();
        assert_eq!(restored.phase, 9.5);
    }

    #[test]
    fn optical_lens_variations_and_warp_shape_cleanly() {
        for style in ["biconvex", "concave", "toric", "prism", "droplet", "pill", "eye"] {
            let desc = MatterDesc::parse(&serde_json::json!({
                "preset": "gyroid-glass",
                "crownRadius": 0.65,
                "lensStyle": style,
                "lensThickness": 1.15,
                "lensWarp": 0.45,
                "lensWarpFreq": 2.6,
                "lensWarpSpeed": 0.8,
                "lensErode": 0.12,
                "lensSpin": 0.5,
                "tint": [0.4, 0.7, 1.0],
                "tintAmount": 0.5,
                "ior": 1.56,
                "dispersion": 0.045,
            }));
            let (dims, sdf) = preset_volume(desc.preset, 1.0);
            let (out_dims, out_sdf, _, _) = shape_glass(&desc, dims, sdf, 1.0, 0.0, 0.0);
            assert!(out_dims[0] >= 72 && out_dims[1] >= 72 && out_dims[2] >= 72, "valid dims for {style}");
            assert!(!out_sdf.forms.is_empty(), "forms populated for {style}");
            assert!(out_sdf.sculpt.curl > 0.0, "warp applied for {style}");
            assert!(out_sdf.sculpt.erosion > 0.0, "erode applied for {style}");
            assert!(out_sdf.max[0] > out_sdf.min[0] && out_sdf.max[1] > out_sdf.min[1] && out_sdf.max[2] > out_sdf.min[2]);
            assert!((out_sdf.look.ior - 1.56).abs() < 1e-4);
            assert!((out_sdf.look.dispersion - 0.045).abs() < 1e-4);
        }
        // Default Chrono Orrery crown lens has zero warp and exact classic absorption.
        let classic = MatterDesc::parse(&serde_json::json!({
            "preset": "gyroid-glass",
            "crownRadius": 0.48,
        }));
        let (dims, sdf) = preset_volume(classic.preset, 0.0);
        let (_, out_sdf, _, _) = shape_glass(&classic, dims, sdf, 0.0, 0.0, 0.0);
        assert_eq!(out_sdf.forms.len(), 2);
        assert_eq!(out_sdf.sculpt.curl, 0.0);
        assert!((out_sdf.look.absorption[0] - 0.28).abs() < 1e-4);
    }
}
