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
use super::mpm_solver::{Emitter, ForceField, MpmDomain, MpmMaterial, MpmSolver};
use super::sdf_volume::{Blend, Form, Look, Sculpt, SdfDesc, SdfVolume, Shape};
use super::{GhostForge, PreparedFrame, SpotLight};

/// Shown frames per solver step.
const SIM_EVERY: u32 = 2;
/// Substeps per solver step.
const SIM_SUBSTEPS: u32 = 2;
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
    fn liquid(self) -> Option<Liquid> {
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

/// One `matter` producer, as the layer params describe it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct MatterDesc {
    pub(crate) preset: MatterPreset,
    /// `None`: the preset's own liquid (or none, for the glass presets).
    pub(crate) liquid: Option<Liquid>,
    /// Multiplies the liquid's viscosity (1 = the preset).
    pub(crate) viscosity: f32,
    /// Multiplies the pour (0 stops it).
    pub(crate) pour: f32,
    /// Morph speed (volume seconds per second).
    pub(crate) morph_speed: f32,
    /// 0..1: rising edges kick the morph and splash the pool.
    pub(crate) impulse: f32,
    pub(crate) ior: Option<f32>,
    pub(crate) dispersion: Option<f32>,
    pub(crate) max_particles: u32,
    /// Live forces from a performer (the iPad's Touch Stage): up to four at a time.
    pub(crate) forces: [Option<ForceField>; MAX_LIVE_FORCES],
    /// Where the spout pours over the floor (x, z), in place of the preset's.
    pub(crate) pour_at: Option<[f32; 2]>,
    /// The pool's sideways slosh (m/s², x and z): the iPad tilted.
    pub(crate) tilt: Option<[f32; 2]>,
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
            pour_at: pair_of(v.get("pourAt"), 0.95),
            tilt: pair_of(v.get("tilt"), 9.8),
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

/// A preset's solver domain and nozzle.
pub(crate) fn preset_pour(preset: MatterPreset) -> (MpmDomain, Emitter) {
    match preset {
        MatterPreset::ViscousInk => (
            MpmDomain { origin: [-0.9, 0.0, -0.9], dims: [144, 160, 144], ..POUR_DOMAIN },
            Emitter { position: [0.04, 1.8, 0.03], velocity: [0.0, -0.9, 0.0], radius: 0.07, rate: 0.0 },
        ),
        MatterPreset::GoldOverGlass => (
            MpmDomain { origin: [-0.85, 0.0, -0.85], dims: [136, 176, 136], ..POUR_DOMAIN },
            Emitter { position: [0.3, 2.1, 0.05], velocity: [0.0, -1.0, 0.0], radius: 0.04, rate: 0.0 },
        ),
        _ => (POUR_DOMAIN, Emitter { position: [0.06, 2.2, 0.02], velocity: [0.0, -1.3, 0.0], radius: 0.075, rate: 0.0 }),
    }
}

/// Rising edges of a 0..1 level, with hysteresis.
#[derive(Default)]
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

/// A Forge layer's matter: its passes, volume and solver, and the state
/// the impulse drives.
pub(crate) struct MatterLayer {
    matter: Matter,
    volume: Option<(MatterPreset, SdfVolume)>,
    solver: Option<((MatterPreset, Liquid, u32), MpmSolver)>,
    adapter_r16: bool,
    phase: f32,
    kick: f32,
    edge: KickEdge,
    splash: u32,
    last_time: Option<f32>,
    /// Shown frames since the solver last stepped.
    since_step: u32,
    /// The view the liquid surface was filtered for.
    surface_view: Option<(Camera, u32, u32)>,
}

impl MatterLayer {
    pub(crate) fn new(device: &wgpu::Device, forge: &GhostForge) -> Self {
        Self {
            matter: Matter::new(device, forge),
            volume: None,
            solver: None,
            // R16Float storage where the device lets the adapter's formats
            // in; `SdfVolume` falls back to Rgba16Float otherwise.
            adapter_r16: true,
            phase: 0.0,
            kick: 0.0,
            edge: KickEdge::default(),
            splash: 0,
            last_time: None,
            since_step: 0,
            surface_view: None,
        }
    }

    /// The solver's substeps per frame (0 without one).
    pub(crate) fn substeps(&self) -> u32 {
        self.solver.as_ref().map_or(0, |(_, s)| s.substeps())
    }

    /// Particles live in the solver (0 without one).
    pub(crate) fn particles(&self) -> u32 {
        self.solver.as_ref().map_or(0, |(_, s)| s.active)
    }

    /// Build the volume and step the solver for this frame.
    pub(crate) fn step(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, encoder: &mut wgpu::CommandEncoder, desc: &MatterDesc, time: f32) {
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
        self.phase += dt * desc.morph_speed * desc.preset.morph_rate() + kick_step;

        let (dims, mut sdf) = preset_volume(desc.preset, self.phase);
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
        // Glass ripples while a kick plays out.
        if self.kick > 0.01 && sdf.look.glass {
            sdf.sculpt.curl += 0.05 * self.kick / KICK_PHASE;
        }
        if !sdf.moves() {
            // A still form builds once.
            sdf.time = 0.0;
        } else if desc.preset.liquid().is_some() {
            // A slow collider under a pour rebuilds at 15 Hz.
            sdf.time = (sdf.time * COLLIDER_HZ).floor() / COLLIDER_HZ;
        }
        if self.volume.as_ref().is_none_or(|(preset, v)| *preset != desc.preset || v.dims != dims) {
            self.volume = Some((desc.preset, SdfVolume::new(device, &self.matter.sdf, dims, self.adapter_r16)));
        }
        if let Some((_, volume)) = self.volume.as_mut()
            && volume.desc() != Some(&sdf)
        {
            volume.update(queue, &sdf);
            volume.encode_build(encoder);
        }

        let Some(liquid) = desc.poured() else {
            self.solver = None;
            return;
        };
        let key = (desc.preset, liquid, desc.max_particles);
        let fresh = self.solver.as_ref().is_none_or(|(have, _)| *have != key);
        if fresh {
            let (domain, _) = preset_pour(desc.preset);
            let mut solver = MpmSolver::new(device, domain, liquid.material(), &[], desc.max_particles);
            solver.frame_span = SIM_EVERY as f32;
            solver.recycle = true;
            // The floor is y = 0; a few cells up catches the run-off.
            solver.recycle_floor = 0.06;
            // Two substeps a step whatever the span: past the wave limit the
            // solver softens the bulk stiffness (a little more give in the pool).
            solver.max_substeps = SIM_SUBSTEPS;
            self.solver = Some((key, solver));
            self.since_step = u32::MAX / 2;
        }
        self.since_step += 1;
        if self.since_step < SIM_EVERY {
            return;
        }
        self.since_step = 0;
        let (_, mut nozzle) = preset_pour(desc.preset);
        if let Some([x, z]) = desc.pour_at {
            nozzle.position[0] = x;
            nozzle.position[2] = z;
        }
        let Some((_, solver)) = self.solver.as_mut() else { return };
        let base = liquid.material();
        solver.material.viscosity = base.viscosity * desc.viscosity;
        // The level thickens the pour; a kick adds a burst.
        let rate = desc.pour * (1.0 + desc.impulse) * if self.splash > 0 { 1.6 } else { 1.0 };
        solver.emitter = if rate > 0.01 {
            nozzle.velocity = nozzle.velocity.map(|v| v * rate.sqrt());
            nozzle.radius *= rate.sqrt().clamp(0.5, 1.6);
            Some(nozzle)
        } else {
            None
        };
        solver.fields.clear();
        if self.splash > 0 {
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
        let collider = self.volume.as_ref().map(|(_, v)| v);
        solver.encode_frame(device, queue, encoder, collider);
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
        let volumes: Vec<&SdfVolume> = self.volume.iter().map(|(_, v)| v).collect();
        let solvers: Vec<&MpmSolver> = self.solver.iter().map(|(_, s)| s).collect();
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
        assert_eq!(d.pour_at, Some([0.95, -0.2]));
        assert_eq!(d.tilt, Some([9.8, 1.0]));
        let none = MatterDesc::parse(&serde_json::json!({}));
        assert_eq!(none.forces, [None; MAX_LIVE_FORCES]);
        assert_eq!((none.pour_at, none.tilt), (None, None));
    }

    #[test]
    fn the_impulse_kicks_once_per_rising_edge() {
        let mut edge = KickEdge::default();
        let kicks: Vec<bool> = [0.0, 0.6, 0.9, 0.4, 0.6, 0.1, 0.7].iter().map(|&l| edge.rose(l)).collect();
        assert_eq!(kicks, [false, true, false, false, false, false, true]);
    }
}
