//! The Ghost Forge layer: one scene description, read from a native graph
//! layer's JSON params, rendered by `GhostForge` into that layer's source
//! frame (kind `forge`).
//!
//! The description is the seam every 3D producer shares: camera, up to
//! `MAX_LIGHTS` beams, fog, optics, ambient, and a list of producers that
//! draw into the one HDR + depth G-buffer. Producers:
//! - `primitive`: a cube, sphere or plane with a transform and material.
//! - `mesh`: geometry another engine producer registered by id with
//!   `ForgeLayer::set_mesh` (a LiDAR room mesh, a generated shape).
//! - `model`: a model the app loaded into a `model3d` source (`sourceId`):
//!   its GPU vertex and index buffers copy into the layer each frame, so
//!   skinned and morphing poses follow.
//! - `depth` (or `lidar`): a depth image registered by id with
//!   `ForgeLayer::set_depth`, meshed on the GPU (`depth.rs`): a performer
//!   that hides what is behind them and shadows the beams.
//! - `particles`: a GPU swarm (`swarm.rs`, up to 4M), lit by every beam,
//!   depth-tested, drawn indirect.
//! - `splat`: a Gaussian splat cloud (`splat_4d.rs`) registered by id with
//!   `ForgeLayer::set_splats` or read from `path` (a splat or point-cloud
//!   PLY): relit by the beams, shadowing, and shattered by `impulse`.
//! - `matter`: a glass or liquid preset (`matter_layer.rs`): a sculpted
//!   SDF volume and, for the liquids, an MLS-MPM pour onto it.
//!
//! `environment: {"kind": "dusk" | "studio", "sun": [azimuth, elevation,
//! intensity, strips]}` swaps the reflected studio for a generated sky.
//!
//! Every field has a default, so `{}` is a lit, hazy studio.

use super::gbuffer::{Finish as MaterialFinish, MicroPattern};
use std::collections::HashMap;
use std::sync::Arc;

use serde_json::Value;

use super::camera::{inverse, mul, rotation_x, rotation_y, rotation_z, scale, transform_point, translation, Camera, Mat4, Vec3};
use super::depth::{DepthLens, DepthSilhouette};
use super::gbuffer::{GpuMesh, Material, MeshDraw, ModelLook, Vertex, VERTEX_BYTES};
use super::splat_4d::{Brush, GaussianCloud, Kick, SplatCloud, SplatDraw, SplatLoad, SplatLook, SplatStyle};
use super::swarm::{dust, Conduct, Swarm};
use super::kinetic::AudioMotion;
use super::ibl::Environment;
use super::matter_layer::{dusk_hdri, ColliderMesh, MatterDesc, MatterLayer};
use super::{Ambient, FogSettings, ForgeScene, GhostForge, OpticsSettings, SpotLight, MAX_LIGHTS};

fn f(v: &Value, key: &str, min: f32, max: f32, fallback: f32) -> f32 {
    v.get(key)
        .and_then(Value::as_f64)
        .map(|x| x as f32)
        .filter(|x| x.is_finite())
        .unwrap_or(fallback)
        .clamp(min, max)
}

fn v3(v: &Value, key: &str, fallback: Vec3) -> Vec3 {
    match v.get(key).and_then(Value::as_array) {
        Some(a) if a.len() >= 3 => std::array::from_fn(|i| {
            a[i].as_f64().map(|x| x as f32).filter(|x| x.is_finite()).unwrap_or(fallback[i])
        }),
        _ => fallback,
    }
}

fn b(v: &Value, key: &str, fallback: bool) -> bool {
    v.get(key).and_then(Value::as_bool).unwrap_or(fallback)
}

fn s<'a>(v: &'a Value, key: &str, fallback: &'a str) -> &'a str {
    v.get(key).and_then(Value::as_str).unwrap_or(fallback)
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Shape {
    Cube,
    Sphere,
    Plane,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Producer {
    Primitive { shape: Shape, transform: Transform, material: Material, casts_shadow: bool },
    /// A sheet of cloth (xpbd.rs).
    Cloth(super::xpbd::ClothSettings),
    Mesh { id: String, transform: Transform, material: Material, casts_shadow: bool },
    /// `look`: the model layer's own material (mode and settings), drawn
    /// with its texture when it has one.
    /// `deform`: the classic model3d shader's deformation (type, intensity,
    /// speed, scale, spread, to canonical, axis), run by `model_deform.rs`.
    Model { source_id: String, transform: Transform, material: Material, casts_shadow: bool, look: Option<ModelLook>, deform: Option<[f32; 7]> },
    Depth { id: String, transform: Transform, material: Material, casts_shadow: bool },
    /// Dust in the beams. `conduct` is the Touch Stage's fingers (`swarm::Conduct`).
    Particles { count: u32, center: Vec3, extent: Vec3, size: f32, color: Vec3, flow: f32, conduct: Conduct },
    /// Reusable GPU particle system (emitters, clusters, PBR spheres, volumetrics).
    ParticleSystem(Box<super::particles::ParticleSpec>),
    /// A particle field (particle_field.rs), as Apparition Studio's particle nodes describe it.
    Field(Box<super::particle_field_scene::FieldDesc>),
    /// Primary glass or liquid, plus placed Stage glass cores.
    Matter(MatterDesc),
    Orrery(super::orrery::Settings),
    Flora(super::flora::Settings),
    Tectonic(super::tectonic::Settings),
    Loom(super::loom::Settings),
    Mill(super::mill::Settings),
    /// A `.apparition` bundle's kernels (`apparition/`).
    Apparition(Box<super::apparition::Spec>),
    /// The Interactive Studio's world as beveled colliders with orbs (`interactive_stage.rs`).
    Interactive(Box<super::interactive_stage::Settings>),
    /// A mapped facade of stones over a recessed live room (`blocks.rs`).
    Blocks(super::blocks::Settings),
    /// Pelagic mirror bodies, medusae, silk and schooling rays.
    Mercurial(super::mercurial::Settings),
    /// Stylised zero-gravity liquid, traced exactly per pixel (`goo.rs`).
    Goo(Box<super::goo::Settings>),
    /// A world traced per pixel: surface, weather, air, rings, moons and sky (`planet.rs`).
    Planet(Box<super::planet::Settings>),
    /// Coloured smoke as a lit medium: a fluid grid marched per pixel (`smoke_volume.rs`).
    SmokeVolume(Box<super::smoke_volume::Settings>),
    /// Volumetric Nodes: glass, chrome, lacquer and lantern nodes joined by filaments (`nodes.rs`).
    Nodes(Box<super::nodes::Settings>),
    /// A Gaussian splat cloud. `impulse` (0..1) is the beat: each rise
    /// shatters the cloud from `origin` (cloud units) and it springs back
    /// within `look.bar` seconds. `impulse_age` pins the time since the
    /// kick (scrubbing, stills) instead of watching for rises.
    Splat {
        id: String, path: String, max: u32, transform: Transform, look: SplatLook, impulse: f32, impulse_age: Option<f32>, origin: Vec3,
        brush: Option<([f32; 3], f32, f32)>, fit_box: bool,
        /// The cloud's effect and its drive (splat_fx.rs).
        fx: super::splat_fx::SplatFx,
        /// The point graph's uniform block this frame (its live values), so its
        /// animations, displacement and the rest move the cloud here too.
        classic: Option<Vec<f32>>,
        /// Point Size as a Gaussian scale (1 = as captured).
        point_scale: f32,
    },
    /// A data sculpture (`data_sculpture.rs`): `rows` are DataHub history
    /// rows (one series each, < 0 = demo).
    Sculpture { count: u32, rows: Vec<i32>, params: super::data_sculpture::SculptParams },
    /// A data room (`data_room.rs`): bars from DataHub history rows.
    Room { rows: Vec<i32>, params: super::data_room::RoomParams, body: Material, glow: f32 },
    /// A Lines, Light Painting, Text or SVG layer in Apparition 3D (`creative3d.rs`).
    Creative(Box<super::creative3d::Spec>),
    /// Known producer kinds that have no Forge geometry yet.
    Pending { kind: String, source_id: String },
}

/// Position, scale, a fixed tilt and a spin about Y (radians per second).
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Transform {
    pub(crate) position: Vec3,
    pub(crate) scale: Vec3,
    pub(crate) rotation_x: f32,
    pub(crate) rotation_y: f32,
    pub(crate) rotation_z: f32,
    pub(crate) spin: f32,
    /// An explicit model matrix (column-major), placed after the spin and
    /// before `position`: `translate(position) * rotY(spin t) * matrix`.
    /// The rotations and scale are then unused. Layers whose own transform
    /// order the forge's Euler order cannot express send it (model3dApparition.ts).
    pub(crate) matrix: Option<Mat4>,
}

impl Transform {
    fn parse(v: &Value) -> Self {
        Self {
            matrix: v.get("matrix").and_then(Value::as_array).filter(|a| a.len() == 16).and_then(|a| {
                let m: Vec<f32> = a.iter().filter_map(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite()).collect();
                (m.len() == 16).then(|| std::array::from_fn(|c| std::array::from_fn(|r| m[c * 4 + r])))
            }),
            position: v3(v, "position", [0.0; 3]),
            scale: v3(v, "scale", [1.0; 3]),
            rotation_x: f(v, "rotationX", -10.0, 10.0, 0.0),
            rotation_y: f(v, "rotationY", -10.0, 10.0, 0.0),
            rotation_z: f(v, "rotationZ", -10.0, 10.0, 0.0),
            spin: f(v, "spin", -20.0, 20.0, 0.0),
        }
    }

    pub(crate) fn at(&self, time: f32) -> Mat4 {
        if let Some(m) = &self.matrix {
            return mul(&translation(self.position), &mul(&rotation_y(self.spin * time), m));
        }
        mul(
            &translation(self.position),
            &mul(&rotation_y(self.rotation_y + self.spin * time), &mul(&rotation_x(self.rotation_x), &mul(&rotation_z(self.rotation_z), &scale(self.scale)))),
        )
    }
}

/// A kinetic scene's surface finish (Chrono Orrery's, on the others): each
/// value given replaces the scene's own; left out, the scene keeps its look.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(super) struct Finish {
    albedo: Option<Vec3>,
    metallic: Option<f32>,
    roughness: Option<f32>,
    clearcoat: Option<f32>,
}

impl Finish {
    pub(super) fn parse(v: &Value) -> Self {
        // The app sends them under "surface".
        let v = v.get("surface").unwrap_or(v);
        let num = |key: &str, min: f32, max: f32| v.get(key).and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite()).map(|x| x.clamp(min, max));
        Self {
            albedo: v.get("surfaceColor").and_then(Value::as_array).filter(|a| a.len() >= 3).map(|_| v3(v, "surfaceColor", [0.5; 3]).map(|c| c.clamp(0., 1.))),
            metallic: num("surfaceMetal", 0., 1.),
            roughness: num("surfaceRough", 0.04, 0.96),
            clearcoat: num("surfaceGlaze", 0., 1.),
        }
    }
    pub(super) fn on(self, m: Material) -> Material {
        Material {
            albedo: self.albedo.unwrap_or(m.albedo),
            metallic: self.metallic.unwrap_or(m.metallic),
            roughness: self.roughness.unwrap_or(m.roughness),
            clearcoat: self.clearcoat.unwrap_or(m.clearcoat),
            ..m
        }
    }
}

fn material(v: &Value, fallback: Material) -> Material {
    let Some(m) = v.get("material") else { return fallback };
    Material {
        albedo: v3(m, "albedo", fallback.albedo),
        roughness: f(m, "roughness", 0.02, 1.0, fallback.roughness),
        metallic: f(m, "metallic", 0.0, 1.0, fallback.metallic),
        emissive: v3(m, "emissive", fallback.emissive),
        clearcoat: f(m, "clearcoat", 0.0, 1.0, fallback.clearcoat),
        fade: f(m, "fade", 0.0, 100.0, fallback.fade),
        finish: finish(m, fallback.finish),
    }
}

/// The finish keys of a material (or a scene's `finish`), over `fallback`.
pub(crate) fn finish(m: &Value, fallback: MaterialFinish) -> MaterialFinish {
    let sss_color = m.get("sssColor").map_or(fallback.sss_color, |_| v3(m, "sssColor", fallback.sss_color));
    MaterialFinish {
        iridescence: f(m, "iridescence", 0.0, 1.0, fallback.iridescence),
        film_thickness_nm: f(m, "filmThicknessNm", 50.0, 1200.0, f(m, "filmThickness", 50.0, 1200.0, fallback.film_thickness_nm)),
        film_ior: f(m, "filmIor", 1.0, 3.0, fallback.film_ior),
        anisotropy: f(m, "anisotropy", -1.0, 1.0, fallback.anisotropy),
        anisotropy_rotation: f(m, "anisotropyRotation", -360.0, 360.0, fallback.anisotropy_rotation.to_degrees()).to_radians(),
        sss: f(m, "sss", 0.0, 1.0, fallback.sss),
        sss_color,
        attenuation: f(m, "attenuation", 1., 200., fallback.attenuation),
        sheen: f(m, "sheen", 0., 1., fallback.sheen),
        coating: [
            f(m, "coverage", 0., 1., fallback.coating[0]),
            f(m, "coatRoughness", 0.03, 1., fallback.coating[1]),
            f(m, "coatGlaze", 0., 1., fallback.coating[2]),
        ],
        coat_metal: f(m, "coatMetal", 0., 1., fallback.coat_metal),
        tint: v3(m, "coatTint", fallback.tint).map(|c| c.clamp(0., 1.)),
        micro: m.get("microPattern").and_then(Value::as_str).map_or(fallback.micro, MicroPattern::parse),
        micro_scale: f(m, "microScale", 1.0, 400.0, fallback.micro_scale),
        micro_strength: f(m, "microStrength", 0.0, 1.0, fallback.micro_strength),
        catcher: fallback.catcher,
        shadow_only: fallback.shadow_only,
        cloth: f(m, "cloth", 0., 1., fallback.cloth),
        sheen_color: m.get("sheenColor").map_or(fallback.sheen_color, |_| v3(m, "sheenColor", [-1.0; 3]).map(|c| c.clamp(0., 1.))),
        sheen_roughness: f(m, "sheenRoughness", 0.07, 1., fallback.sheen_roughness),
        translucency: f(m, "translucency", 0., 1., fallback.translucency),
        translucency_color: m.get("translucencyColor").map_or(fallback.translucency_color, |_| v3(m, "translucencyColor", [1.0; 3]).map(|c| c.clamp(0., 1.))),
        fuzz: f(m, "fuzz", 0., 1., fallback.fuzz),
        wrap: f(m, "wrap", 0., 1., fallback.wrap),
        cloth_roughness: f(m, "clothRoughness", 0., 1., fallback.cloth_roughness),
        glitter: f(m, "glitter", 0., 2., fallback.glitter),
        glitter_scale: f(m, "glitterScale", 4., 500., fallback.glitter_scale),
        glitter_spread: f(m, "glitterSpread", 0.05, 1.0, fallback.glitter_spread),
        glitter_color: m.get("glitterColor").map_or(fallback.glitter_color, |_| v3(m, "glitterColor", fallback.glitter_color).map(|c| c.clamp(0., 4.))),
        diffraction: f(m, "diffraction", 0., 2., fallback.diffraction),
        grating_spacing_nm: f(m, "gratingSpacingNm", 400., 3500., fallback.grating_spacing_nm),
        grating_angle: f(m, "gratingAngle", -360., 360., fallback.grating_angle.to_degrees()).to_radians(),
        hair: f(m, "hair", 0., 1., fallback.hair),
        hair_shift: f(m, "hairShift", -0.35, 0.35, fallback.hair_shift),
        hair_roughness: f(m, "hairRoughness", 0.06, 0.85, fallback.hair_roughness),
        growth_mode: m.get("growthMode").and_then(Value::as_str)
            .map_or(fallback.growth_mode, |s| super::material_layers::GrowthMode::parse(s) as u32),
        growth_amount: f(m, "growthAmount", 0., 1., fallback.growth_amount),
        growth_scale: f(m, "growthScale", 0.1, 20., fallback.growth_scale),
        growth_tint: m.get("growthTint").map_or(fallback.growth_tint, |_| v3(m, "growthTint", fallback.growth_tint).map(|c| c.clamp(0., 4.))),
        pom_scale: f(m, "pomScale", 0., 0.25, fallback.pom_scale),
    }
}

const PERFORMER: Material = Material { albedo: [0.035, 0.032, 0.03], roughness: 0.7, metallic: 0.0, emissive: [0.0; 3], clearcoat: 0.0, fade: 0.0, finish: MaterialFinish::NONE };

const MATTE: Material = Material { albedo: [0.06, 0.058, 0.055], roughness: 0.42, metallic: 0.0, emissive: [0.0; 3], clearcoat: 0.0, fade: 0.0, finish: MaterialFinish::NONE };

/// Temporal antialiasing when a scene does not say (`optics.taa`). Off, so a
/// scene keeps the picture it was made with; the kinetic systems turn it on
/// (0.15-0.26 ms at 1080p on an RTX 4070 Laptop GPU).
pub(crate) const TAA_BY_DEFAULT: bool = false;

/// Screen-space reflections (0..1) when a scene does not say (`optics.ssr`).
pub(crate) const SSR_BY_DEFAULT: f32 = 0.0;

impl Producer {
    fn parse(v: &Value) -> Option<Self> {
        let transform = Transform::parse(v);
        let casts_shadow = b(v, "shadow", true);
        Some(match s(v, "kind", "") {
            "cloth" => Producer::Cloth(super::xpbd::ClothSettings::parse(v, material(v, Material {
                albedo: [0.42, 0.05, 0.07], roughness: 0.62, metallic: 0.0, emissive: [0.0; 3], clearcoat: 0.0, fade: 0.0,
                finish: MaterialFinish { sss: 0.35, sss_color: [1.0, 0.2, 0.18], ..MaterialFinish::NONE },
            }))),
            "primitive" => Producer::Primitive {
                shape: match s(v, "shape", "cube") {
                    "sphere" => Shape::Sphere,
                    "plane" => Shape::Plane,
                    _ => Shape::Cube,
                },
                transform,
                material: material(v, MATTE),
                casts_shadow,
            },
            "mesh" => Producer::Mesh { id: s(v, "id", "").to_string(), transform, material: material(v, MATTE), casts_shadow },
            "model" => Producer::Model {
                source_id: s(v, "sourceId", "").to_string(),
                transform,
                material: material(v, MATTE),
                casts_shadow,
                look: v.get("look").map(|l| {
                    let v4 = |key: &str| -> [f32; 4] {
                        let a = l.get(key).and_then(Value::as_array);
                        std::array::from_fn(|i| a.and_then(|a| a.get(i)).and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite()).unwrap_or(0.0))
                    };
                    ModelLook { mode: l.get("mode").and_then(Value::as_u64).unwrap_or(0).min(16) as u32, p: v4("p"), rim: v4("rim"), aux: v4("aux") }
                }),
                deform: v.get("deform").and_then(Value::as_array).filter(|a| a.len() >= 7).and_then(|a| {
                    let d: Vec<f32> = a.iter().take(7).filter_map(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite()).collect();
                    (d.len() == 7 && d[0] >= 1.0).then(|| std::array::from_fn(|i| d[i]))
                }),
            },
            "depth" | "lidar" => Producer::Depth { id: s(v, "id", "").to_string(), transform, material: material(v, PERFORMER), casts_shadow },
            "particles" => Producer::Particles {
                count: f(v, "count", 0.0, 4_000_000.0, 200_000.0) as u32,
                center: v3(v, "center", [0.0, 3.5, -0.5]),
                extent: v3(v, "extent", [5.0, 3.5, 5.0]),
                size: f(v, "size", 0.0005, 0.1, 0.004),
                color: v3(v, "color", [0.7, 0.68, 0.64]),
                flow: f(v, "flow", 0.0, 10.0, 0.08),
                conduct: Conduct::parse(v),
            },
            "matter" => Producer::Matter(MatterDesc::parse(v)),
            "orrery" => Producer::Orrery(super::orrery::Settings {
                body:v3(v,"body",[0.88,0.76,0.58]), accent:v3(v,"accent",[0.1,0.29,0.27]),
                metal:f(v,"metal",0.,1.,0.03), rough:f(v,"rough",0.04,0.96,0.39),
                glaze:f(v,"glaze",0.,1.,0.52), roundness:f(v,"roundness",0.,1.,0.82),
                rings:f(v,"rings",3.,12.,7.).round() as u32, width:f(v,"width",0.3,1.55,1.12),
                teeth:f(v,"teeth",0.,1.,0.08), marks:f(v,"marks",0.,1.,0.32),
                flow:f(v,"flow",0.,1.,0.13), tilt:f(v,"tilt",0.,1.4,0.82),
                speed:f(v,"speed",0.,3.,0.72), drive:f(v,"drive",0.,2.,0.).round() as u32,
                audio:f(v,"audio",0.,4.,1.4), memory:f(v,"memory",0.,1.,0.38),
                glow:f(v,"glow",0.,5.,0.35), conduct:Conduct::parse(v), bands:[0.;2], motion:AudioMotion::parse(v),
            }),
            "flora" => Producer::Flora(super::flora::Settings {
                petals:f(v,"petals",5.,55.,29.).round() as u32,
                pollen:f(v,"pollen",0.,96.,64.).round() as u32,
                open:f(v,"open",0.,1.,0.42), breath:f(v,"breath",0.,1.,0.46),
                speed:f(v,"speed",0.,3.,0.77), spin:f(v,"spin",-36.,36.,4.).to_radians(),
                width:f(v,"width",0.2,1.9,1.), curl:f(v,"curl",-1.,1.,0.44),
                teeth:f(v,"teeth",0.,1.,0.45), cilia:f(v,"cilia",0.,2.,0.86),
                audio:f(v,"audio",0.,4.,1.34), memory:f(v,"memory",0.,1.,0.42),
                silver:f(v,"silver",0.,1.,0.28), roughness:f(v,"roughness",0.045,0.55,0.145),
                glow:f(v,"glow",0.,12.,2.1), conduct:Conduct::parse(v), bands:[0.;2],
                finish: Finish::parse(v),
                motion: AudioMotion::parse(v),
            }),
            "tectonic" => Producer::Tectonic(super::tectonic::Settings {
                shell:f(v,"shell",0.,2.,0.).round() as u32,
                tiles:f(v,"tiles",2.,10.,4.).round() as u32,
                columns:f(v,"columns",1.,10.,4.).round() as u32,
                rows:f(v,"rows",1.,12.,6.).round() as u32,
                banks:f(v,"banks",1.,2.,2.).round() as u32,
                cut:f(v,"cut",0.,3.,0.).round(), silhouette:f(v,"silhouette",0.,4.,0.).round(),
                width:f(v,"width",0.35,2.4,1.), height:f(v,"height",0.35,1.6,1.),
                depth:f(v,"depth",0.2,2.,1.), gap:f(v,"gap",0.,0.65,0.),
                bevel:f(v,"bevel",0.01,0.99,0.11),
                spin:f(v,"spin",-45.,45.,5.).to_radians(), yaw:f(v,"yaw",-180.,180.,0.).to_radians(),
                speed:f(v,"speed",0.,3.,0.7), pressure:f(v,"pressure",0.,1.,0.),
                cleavage:f(v,"cleavage",0.,0.86,0.48), cycle:f(v,"cycle",0.,1.,1.),
                memory:f(v,"memory",0.,1.,0.45), audio:f(v,"audio",0.,4.,1.5),
                spread:f(v,"spread",0.,1.6,1.), torque:f(v,"torque",0.,2.,1.),
                spines:f(v,"spines",0.,2.,1.), glow:f(v,"glow",0.,12.,4.),
                conduct:Conduct::parse(v), bands:[0.;2],
                finish: Finish::parse(v),
                motion: AudioMotion::parse(v),
            }),
            "blocks" => Producer::Blocks(super::blocks::Settings::parse(v)),
            "interactive" => Producer::Interactive(Box::new(super::interactive_stage::Settings::parse(v))),
            "mercurial" => Producer::Mercurial(super::mercurial::Settings::parse(v)),
            "goo" => Producer::Goo(Box::new(super::goo::Settings::parse(v))),
            "planet" => Producer::Planet(Box::new(super::planet::Settings::parse(v))),
            "smokeVolume" => Producer::SmokeVolume(Box::new(super::smoke_volume::Settings::parse(v))),
            "nodes" => Producer::Nodes(Box::new(super::nodes::Settings::parse(v))),
            "loom" => Producer::Loom(super::loom::Settings {
                speed: f(v,"speed",0.,3.,0.9), tension: f(v,"tension",0.,1.,0.2),
                memory: f(v,"memory",0.,1.,0.45), audio: f(v,"audio",0.,4.,1.5),
                amplitude: f(v,"amplitude",0.,2.,1.), mode: f(v,"mode",1.,7.,3.),
                gauge: f(v,"gauge",0.3,4.,1.), swing: f(v,"swing",0.,1.35,0.78),
                strum: f(v,"strum",-1.,1.,-1.), glow: f(v,"glow",0.,8.,2.),
                color: v3(v,"color",[1.,0.5,0.1]), conduct: Conduct::parse(v), bands:[0.;2],
                finish: Finish::parse(v),
                motion: AudioMotion::parse(v),
            }),
            "apparition" => Producer::Apparition(Box::new(super::apparition::Spec::parse(v))),
            "particleSystem" => Producer::ParticleSystem(Box::new(super::particles::ParticleSpec::parse(v))),
            "particleField" => Producer::Field(Box::new(super::particle_field_scene::FieldDesc::parse(v))),
            "creative" => Producer::Creative(Box::new(super::creative3d::Spec::parse(v))),
            "mill" => Producer::Mill(super::mill::Settings {
                speed: f(v, "speed", 0., 2., 0.72),
                pressure: f(v, "pressure", 0., 1., 0.43),
                fracture: f(v, "fracture", 0., 1., 0.65),
                memory: f(v, "memory", 0., 1., 0.65),
                cohesion: f(v, "cohesion", 0., 1., 0.76),
                regrowth: f(v, "regrowth", 0., 1., 0.54),
                // 0 turns the foil ribbons or the fine tendrils off.
                foil: f(v, "foil", 0., 2., 0.94),
                thickness: f(v, "thickness", 0., 14., 1.),
                length: f(v, "length", 0.1, 3., 1.),
                finish: Finish::parse(v),
                sweep: f(v, "sweep", 0., 2., 0.),
                beads: f(v, "beads", 0., 64., 0.),
                radius: f(v, "radius", 0.005, 0.15, 0.055),
                wire: f(v, "wire", 0., 1., 0.68),
                current: f(v, "current", 0., 2., 0.64),
                accent: v3(v, "accent", [0.5, 1., 0.01]).map(|x| x.clamp(0., 1.)),
                core_scale: f(v, "coreScale", 0.5, 1.5, 1.),
                motion: AudioMotion::parse(v),
            }),
            "room" => {
                let d = super::data_room::RoomParams::default();
                let rows: Vec<i32> = v
                    .get("rows")
                    .and_then(Value::as_array)
                    .map(|a| a.iter().take(super::data_sculpture::MAX_SERIES).map(|x| x.as_f64().unwrap_or(-1.0) as i32).collect())
                    .unwrap_or_default();
                let pal = v.get("palette").and_then(Value::as_array);
                let palette = std::array::from_fn(|i| {
                    pal.and_then(|a| a.get(i)).and_then(Value::as_array).map_or(d.palette[i], |c| {
                        std::array::from_fn(|k| c.get(k).and_then(Value::as_f64).unwrap_or(d.palette[i][k] as f64).clamp(0.0, 1.0) as f32)
                    })
                });
                let span = v.get("span").and_then(Value::as_array);
                Producer::Room {
                    rows: if rows.is_empty() { vec![-1, -1, -1] } else { rows },
                    params: super::data_room::RoomParams {
                        layout: f(v, "layout", 0.0, 5.0, 0.0) as u32,
                        columns: f(v, "columns", 2.0, super::data_room::MAX_COLUMNS as f32, d.columns as f32) as u32,
                        rows: f(v, "rowCount", 1.0, super::data_room::MAX_ROWS as f32, d.rows as f32) as u32,
                        span: [
                            span.and_then(|a| a.first()).and_then(Value::as_f64).map_or(d.span[0], |x| (x as f32).clamp(0.5, 100.0)),
                            span.and_then(|a| a.get(1)).and_then(Value::as_f64).map_or(d.span[1], |x| (x as f32).clamp(0.5, 100.0)),
                        ],
                        center: v3(v, "center", d.center),
                        fill: f(v, "fill", 0.05, 1.0, d.fill),
                        min_height: f(v, "minHeight", 0.0, 10.0, d.min_height),
                        max_height: f(v, "maxHeight", 0.0, 30.0, d.max_height),
                        echo: f(v, "echo", 0.0, 64.0, d.echo),
                        cap: f(v, "cap", 0.0, 1.0, d.cap),
                        ease: f(v, "ease", 0.01, 1.0, d.ease),
                        palette,
                        shift: f(v, "shift", 0.0, 1.0, 0.0),
                        glow_above: f(v, "glowAbove", 0.0, 1.0, 1.0),
                        auto_range: f(v, "autoRange", 0.0, 1.0, d.auto_range),
                        pulse: f(v, "pulse", 0.0, 2.0, d.pulse),
                        wave: f(v, "wave", 0.0, 1.0, d.wave),
                        scroll: f(v, "scroll", -20.0, 20.0, d.scroll),
                    },
                    body: material(v, Material { albedo: [0.02, 0.02, 0.025], roughness: 0.25, metallic: 0.6, emissive: [0.0; 3], clearcoat: 0.5, fade: 0.0, finish: MaterialFinish::NONE }),
                    glow: f(v, "glow", 0.0, 400.0, 30.0),
                }
            }
            "sculpture" => {
                let d = super::data_sculpture::SculptParams::default();
                let rows: Vec<i32> = v
                    .get("rows")
                    .and_then(Value::as_array)
                    .map(|a| a.iter().take(super::data_sculpture::MAX_SERIES).map(|x| x.as_f64().unwrap_or(-1.0) as i32).collect())
                    .unwrap_or_default();
                let pal = v.get("palette").and_then(Value::as_array);
                let palette = std::array::from_fn(|i| {
                    pal.and_then(|a| a.get(i)).and_then(Value::as_array).map_or(d.palette[i], |c| {
                        std::array::from_fn(|k| c.get(k).and_then(Value::as_f64).unwrap_or(d.palette[i][k] as f64).clamp(0.0, 4.0) as f32)
                    })
                });
                let drive = v.get("drive").and_then(Value::as_array);
                Producer::Sculpture {
                    count: f(v, "count", 1000.0, 4_000_000.0, 600_000.0) as u32,
                    rows: if rows.is_empty() { vec![-1, -1, -1] } else { rows },
                    params: super::data_sculpture::SculptParams {
                        form: f(v, "form", 0.0, 5.0, 3.0) as u32,
                        scale: f(v, "scale", 0.1, 20.0, 1.3),
                        thickness: f(v, "thickness", 0.0, 5.0, 0.14),
                        center: v3(v, "center", [0.0, 1.6, 0.0]),
                        turns: f(v, "turns", 0.25, 12.0, 2.5),
                        flow: f(v, "flow", 0.0, 6.0, 0.7),
                        flow_scale: f(v, "flowScale", 0.05, 10.0, d.flow_scale),
                        spring: f(v, "spring", 0.0, 20.0, d.spring),
                        size: f(v, "size", 0.0005, 0.2, 0.006),
                        brightness: f(v, "brightness", 0.0, 4.0, 0.05),
                        speed_tint: f(v, "speedTint", 0.0, 4.0, d.speed_tint),
                        drive: std::array::from_fn(|i| drive.and_then(|a| a.get(i)).and_then(Value::as_f64).unwrap_or(0.5).clamp(0.0, 1.0) as f32),
                        events: [f(v, "surge", 0.0, 2.0, 0.0), f(v, "swirl", 0.0, 2.0, 0.0)],
                        style: f(v, "style", 0.0, 2.0, 0.0) as u32,
                        ribbon: f(v, "ribbon", 0.0, 3.9, d.ribbon),
                        hold: f(v, "hold", 0.0, 1.0, 1.0),
                        life: f(v, "life", 0.5, 60.0, d.life),
                        orbit: f(v, "orbit", -3.0, 3.0, 0.0),
                        accent_style: match f(v, "accent", -1.0, 2.0, -1.0) {
                            a if a < 0.0 => None,
                            a => Some(a as u32),
                        },
                        accent_threshold: f(v, "accentAbove", 0.0, 1.0, d.accent_threshold),
                        accent_size: f(v, "accentSize", 0.1, 20.0, d.accent_size),
                        accent_glow: f(v, "accentGlow", 0.0, 10.0, d.accent_glow),
                        accent_share: f(v, "accentShare", 0.0, 1.0, d.accent_share),
                        scan: [f(v, "scan", 0.0, 4.0, 0.0), f(v, "scanSpeed", 0.0, 2.0, d.scan[1]), f(v, "scanWidth", 0.005, 2.0, d.scan[2])],
                        filament_every: match f(v, "filaments", 0.0, 1.0, 0.0) {
                            x if x <= 0.0 => 0,
                            // 1 = a thread from every 4th particle, toward 0 sparser (every 256th).
                            x => (256.0 * (64.0f32).powf(-x)).round().clamp(4.0, 256.0) as u32,
                        },
                        filament_len: f(v, "filamentLength", 0.01, 2.0, d.filament_len),
                        filament_glow: f(v, "filamentGlow", 0.0, 8.0, d.filament_glow),
                        labels: b(v, "labels", false),
                        label_size: f(v, "labelSize", 0.01, 1.0, d.label_size),
                        decimals: f(v, "decimals", 0.0, 2.0, 1.0) as u32,
                        flock: [
                            f(v, "flockSpeed", 0.0, 3.0, d.flock[0]),
                            f(v, "flockRange", 0.0, 6.0, d.flock[1]),
                            f(v, "predatorSize", 0.02, 3.0, d.flock[2]),
                            f(v, "predator", 0.0, 4.0, d.flock[3]),
                        ],
                        marks: [
                            match f(v, "vectors", 0.0, 1.0, 0.0) {
                                x if x <= 0.0 => 0.0,
                                x => (4096.0 * (256.0f32).powf(-x)).round().clamp(16.0, 4096.0),
                            },
                            f(v, "vectorLength", 0.01, 3.0, d.marks[1]),
                            match f(v, "boxes", 0.0, 1.0, 0.0) {
                                x if x <= 0.0 => 0.0,
                                x => (60000.0 * (60.0f32).powf(-x)).round().clamp(1000.0, 60000.0),
                            },
                            f(v, "boxSize", 0.01, 1.0, d.marks[3]),
                        ],
                        diagram: v3(v, "diagram", d.diagram),
                        crosshair: b(v, "crosshair", true),
                        palette,
                    },
                }
            }
            "splat" => {
                let d = SplatLook::default();
                let id = match s(v, "id", "") {
                    "" => s(v, "sourceId", ""),
                    id => id,
                };
                Producer::Splat {
                    id: id.to_string(),
                    path: s(v, "path", "").to_string(),
                    max: f(v, "maxSplats", 1000.0, super::splat_4d::SPLAT_MAX as f32, 2_000_000.0) as u32,
                    transform,
                    look: SplatLook {
                        relight: f(v, "relight", 0.0, 1.0, d.relight),
                        roughness: f(v, "roughness", 0.04, 1.0, d.roughness),
                        specular: f(v, "specular", 0.0, 4.0, d.specular),
                        baked_gain: f(v, "bakedGain", 0.0, 64.0, d.baked_gain),
                        subsurface: f(v, "subsurface", 0.0, 4.0, d.subsurface),
                        curl: f(v, "curl", 0.0, 0.5, d.curl),
                        curl_scale: f(v, "curlScale", 0.05, 40.0, d.curl_scale),
                        shard: f(v, "shardSize", 0.005, 1.0, d.shard),
                        bar: f(v, "bar", 0.1, 16.0, d.bar),
                        // Not `spin`: that is the transform's turntable (rad/s).
                        spin: f(v, "shardSpin", 0.0, 12.0, d.spin),
                        core_alpha: f(v, "coreAlpha", 0.05, 0.99, d.core_alpha),
                        flow: f(v, "flow", 0.0, 10.0, d.flow),
                        style: SplatStyle::parse(v),
                    },
                    impulse: f(v, "impulse", 0.0, 4.0, 0.0),
                    impulse_age: v.get("impulseAge").and_then(Value::as_f64).map(|a| a as f32).filter(|a| a.is_finite()),
                    origin: v3(v, "origin", [0.0, 0.0, 0.0]),
                    brush: shatter_brush(v),
                    fit_box: s(v, "fit", "") == "box",
                    fx: super::splat_fx::SplatFx::parse(v),
                    classic: v.get("classic").and_then(Value::as_array).filter(|a| a.len() == super::splat_4d::SPLAT_CLASSIC_FLOATS).map(|a| {
                        a.iter().map(|x| x.as_f64().map_or(0.0, |x| x as f32)).map(|x| if x.is_finite() { x } else { 0.0 }).collect()
                    }),
                    point_scale: f(v, "pointScale", 0.05, 8.0, 1.0),
                }
            }
            _ => return None,
        })
    }
}

/// Everything a Forge frame needs, owned, so a show driver can animate it.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct ForgeSceneDesc {
    ink: Option<super::ink_art::Spec>,
    pub(crate) camera: Camera,
    pub(crate) lights: Vec<SpotLight>,
    /// Theatrical fixture shaping per spotlight (IES profile, barn doors, iris, frost, gobo blur).
    pub(crate) spot_fixtures: Vec<super::ies_profiles::SpotFixture>,
    /// Animated procedural gobos per spotlight index (gobo_proc.wgsl).
    pub(crate) proc_gobos: Vec<(usize, super::gobo::ProcGoboSpec)>,
    /// Analytical LTC Area Lights (Rect, Strip, Disc, Tube).
    pub(crate) area_lights: Vec<super::ltc_lights::AreaLight>,
    /// Physical Atmospheric Sky Dome (sky.rs), feeding IBL automatically.
    pub(crate) physical_sky: Option<super::sky::PhysicalSkyParams>,
    pub(crate) skydome: Option<super::skydome::SkydomeParams>,
    pub(crate) fog: FogSettings,
    smoke: [[f32; 4]; 5],
    pub(crate) optics: OpticsSettings,
    pub(crate) ambient: Ambient,
    pub(crate) producers: Vec<Producer>,
    /// A generated sky (`dusk_hdri`: azimuth, elevation, sun, strips; a
    /// negative sun is a dark studio); `None` is the ambient studio.
    pub(crate) environment: Option<[f32; 4]>,
    /// A preset room instead (`environment.preset` or `.kind`, ibl.rs), which wins.
    pub(crate) room: Option<super::ibl::PresetRoom>,
    /// Camera motion: orbit (rad/s about the target), dolly (m, toward and
    /// away from the target), dolly period (s), drift (m of slow wander).
    pub(crate) motion: [f32; 4],
    /// The scene's metal finish (`finish`): laid over every metal surface
    /// that has none of its own (a kinetic system's skins, wires, gears).
    pub(crate) finish: Option<MaterialFinish>,
    /// Live gobos: (light index, layer id, strength), at most `GOBO_SLOTS`.
    pub(crate) gobos: Vec<(usize, String, f32)>,
    /// A scene's own stirs of the shared fluid (`smoke.impulses`).
    pub(crate) impulses: Vec<super::fluid::Impulse>,
    /// Crisp analytic beams through the haze (`beams`, beams.rs), drawn
    /// after the fog and before the lens.
    pub(crate) beams: Vec<super::beams::Beam>,
    /// Apparition Stage: placed producer kinds and their lamps (stage.rs).
    pub(crate) places: super::stage::Placements,
    /// A camera rig (`camera.rig`), when the scene asks for one.
    pub(crate) rig: Option<super::stage::CameraRig>,
    /// 2D passes over the finished picture (`post`: Feedback, Warp, custom fx).
    pub(crate) post: Option<super::apparition::post::PostSpec>,
    /// The music's spectrum (256) then waveform (256), for the 2D passes.
    pub(crate) audio_shape: Option<Box<[f32; 512]>>,
    /// Refractive caustics (`optics.caustics`, `"auto"` by `qualityTier`)
    /// and their strength (`optics.causticStrength`).
    pub(crate) caustics: (super::caustics::CausticMode, f32),
    /// Holographic Radiance Cascades 2.5D GI (`optics.hrc`).
    pub(crate) hrc: Option<super::hrc::HrcParams>,
    /// Screen-Space Separable Subsurface Scattering (`optics.sssss`).
    pub(crate) sssss: super::sssss::SssssParams,
    /// Optional GPU Shell Fur extrusion (`fur` / `shellFur`).
    pub(crate) fur: Option<super::shell_fur::ShellFurSpec>,
    /// Pluggable 3D Art Medium (`optics.medium` / `optics.artMedium`).
    pub(crate) art_medium: super::art_medium::ArtMediumParams,
    /// Optional 3D Painterly Brush Splatting (`painterlySplats`).
    pub(crate) painterly_splats: Option<super::painterly_splats::PainterlySplatSpec>,
    /// Optional Online Tiny-MLP Neural Radiance Cache (`optics.nrc`).
    pub(crate) nrc: super::nrc::NrcParams,
    /// Exact loop duration in seconds (`0` = live un-looped playback).
    pub(crate) loop_period: f32,
    /// Perfect Loop export camera (`loopCamera`), used only while `loop_period > 0`.
    pub(crate) loop_camera: LoopCamera,
}

/// How the camera moves in a Perfect Loop export.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub(crate) enum LoopCamera {
    /// The scene's own camera motion, snapped to the loop.
    #[default]
    Scene,
    /// The camera holds its base framing.
    Static,
    /// One full orbit about the target per loop.
    Turntable,
    /// A gentle orbit back and forth, once per loop.
    Sway,
}

impl LoopCamera {
    pub(crate) fn parse(v: Option<&str>) -> Self {
        match v.map(str::trim) {
            Some("static") => Self::Static,
            Some("turntable") => Self::Turntable,
            Some("sway") => Self::Sway,
            _ => Self::Scene,
        }
    }
}

/// Orbit half-width of [`LoopCamera::Sway`], radians.
pub(super) const LOOP_SWAY_RADIANS: f32 = 0.3;

/// The export camera at `time`: `mode` replaces the scene's own motion
/// while a loop is set, so frame N lands on frame 0.
pub(super) fn loop_camera(base: Camera, motion: [f32; 4], mode: LoopCamera, time: f32, loop_period: f32) -> Camera {
    if loop_period <= 0.0 || mode == LoopCamera::Scene {
        return moving_camera(base, motion, time, loop_period);
    }
    let phase = super::loop_time(time, loop_period) / loop_period * std::f32::consts::TAU;
    let a = match mode {
        LoopCamera::Turntable => phase,
        LoopCamera::Sway => LOOP_SWAY_RADIANS * phase.sin(),
        _ => return base,
    };
    let t = base.target;
    let off = [base.position[0] - t[0], base.position[1] - t[1], base.position[2] - t[2]];
    let (s, c) = a.sin_cos();
    let position = [t[0] + off[0] * c - off[2] * s, t[1] + off[1], t[2] + off[0] * s + off[2] * c];
    Camera { position, ..base }
}

/// The camera `motion` moves it to at `time` (snapped to exact harmonics when `loop_period > 0`).
pub(super) fn moving_camera(base: Camera, motion: [f32; 4], time: f32, loop_period: f32) -> Camera {
    let [orbit, dolly, period, drift] = motion;
    if orbit == 0.0 && dolly == 0.0 && drift == 0.0 {
        return base;
    }
    let t = base.target;
    let mut off = [base.position[0] - t[0], base.position[1] - t[1], base.position[2] - t[2]];
    // Folded into the loop, so frame N lands on frame 0 to the last bit.
    let time = super::loop_time(time, loop_period);
    let a = super::loop_freq(orbit, loop_period) * time;
    off = [off[0] * a.cos() - off[2] * a.sin(), off[1], off[0] * a.sin() + off[2] * a.cos()];
    let len = (off[0] * off[0] + off[1] * off[1] + off[2] * off[2]).sqrt().max(1e-3);
    let push_w = super::loop_freq(std::f32::consts::TAU / period.max(1.0), loop_period);
    let push = dolly * (push_w * time).sin();
    let k = ((len - push).max(0.3)) / len;
    off = [off[0] * k, off[1] * k, off[2] * k];
    let w = |f: f32, ph: f32| drift * (time * super::loop_freq(f, loop_period) + ph).sin();
    let position = [t[0] + off[0] + w(0.13, 0.0), t[1] + off[1] + w(0.11, 1.7) * 0.5, t[2] + off[2] + w(0.09, 3.1)];
    let target = [t[0] + w(0.07, 2.2) * 0.5, t[1] + w(0.05, 0.4) * 0.3, t[2] + w(0.06, 4.0) * 0.5];
    Camera { position, target, ..base }
}

fn light(v: &Value) -> SpotLight {
    let base_rgb = v.get("color").and_then(Value::as_array).filter(|a| a.len() >= 3).map(|_| v3(v, "color", [1.0, 1.0, 1.0]));
    let kelvin = v.get("kelvin").and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite());
    let gel = v.get("gel").and_then(Value::as_str);
    let color = super::color_science::resolve_light_color(base_rgb, kelvin, gel);
    SpotLight {
        position: v3(v, "position", [3.6, 7.2, -3.2]),
        target: v3(v, "target", [0.0, 0.0, 0.0]),
        color,
        intensity: f(v, "intensity", 0.0, 100_000.0, 1400.0),
        outer_angle: f(v, "angle", 0.005, 1.4, 0.075),
        inner_angle: f(v, "innerAngle", 0.0, 1.4, 0.03),
        gobo: f(v, "gobo", 0.0, 1.0, 0.0),
        gobo_scale: f(v, "goboScale", 0.1, 20.0, 1.0),
        softness: f(v, "softness", 0.0, 4.0, 1.2),
        casts_shadow: b(v, "shadow", true),
    }
}

fn spot_fixture(v: &Value) -> super::ies_profiles::SpotFixture {
    let doors = match v.get("barnDoors").and_then(Value::as_array) {
        Some(a) if a.len() >= 4 => std::array::from_fn(|i| {
            a[i].as_f64().map(|x| (x as f32).clamp(0.0, 0.95)).unwrap_or(0.0)
        }),
        _ => [0.0; 4],
    };
    super::ies_profiles::SpotFixture {
        ies_profile: v.get("iesProfile").or_else(|| v.get("ies")).and_then(Value::as_str)
            .map_or(super::ies_profiles::IesProfile::Uniform, super::ies_profiles::IesProfile::parse),
        frost: f(v, "frost", 0.0, 1.0, 0.0),
        barn_doors: doors,
        iris: f(v, "iris", 0.05, 1.0, 1.0),
        gobo_blur: f(v, "goboBlur", 0.0, 3.0, 0.0),
    }
}

fn proc_gobo(v: &Value) -> Option<super::gobo::ProcGoboSpec> {
    let kind = v.get("procGobo").or_else(|| v.get("goboPreset")).and_then(Value::as_str)
        .and_then(super::gobo::ProcGoboKind::parse)?;
    let d = super::gobo::ProcGoboSpec::default();
    Some(super::gobo::ProcGoboSpec {
        kind,
        scale: f(v, "goboScale", 0.2, 8.0, d.scale),
        speed: f(v, "goboSpeed", -4.0, 4.0, d.speed),
        contrast: f(v, "goboContrast", 0.2, 3.0, d.contrast),
        color_mix: f(v, "goboColorMix", 0.0, 1.0, d.color_mix),
        tint_a: v3(v, "goboTintA", d.tint_a),
        tint_b: v3(v, "goboTintB", d.tint_b),
        strength: f(v, "goboAmount", 0.0, 1.0, d.strength),
    })
}

/// The scene description inside a graph layer's params: `params["apparition"]`,
/// the saved-project key `params["forge"]`, or `params` itself.
pub(crate) fn scene_params(params: &Value) -> &Value {
    params.get("apparition").or_else(|| params.get("forge")).unwrap_or(params)
}

/// `p` with every signal binding (`{"$sig": n}`) replaced by `p.signals[n]`,
/// or None when the scene carries no signals. The app resolves bindings
/// itself; this lets a hand-written or agent-written scene use them too.
pub(crate) fn bind_signals(p: &Value) -> Option<Value> {
    let list: Vec<f64> = p.get("signals")?.as_array()?.iter().take(super::apparition::SIGNAL_SLOTS).map(|x| x.as_f64().filter(|n| n.is_finite()).unwrap_or(0.)).collect();
    fn walk(v: &mut Value, s: &[f64], depth: u32) {
        if depth > 10 {
            return;
        }
        match v {
            Value::Object(o) => {
                if o.len() == 1 {
                    if let Some(slot) = o.get("$sig").and_then(Value::as_u64) {
                        *v = serde_json::json!(s.get(slot as usize).copied().unwrap_or(0.));
                        return;
                    }
                }
                for x in o.values_mut() {
                    walk(x, s, depth + 1);
                }
            }
            Value::Array(a) => {
                for x in a.iter_mut() {
                    walk(x, s, depth + 1);
                }
            }
            _ => {}
        }
    }
    let mut out = p.clone();
    walk(&mut out, &list, 0);
    Some(out)
}

/// Particle fields one scene may run.
pub(crate) const MAX_FIELDS: usize = 4;

impl ForgeSceneDesc {
    /// The particle fields a scene runs, in order (a Sun is three: surface,
    /// prominences and corona).
    pub(crate) fn field_descs(&self) -> Vec<&super::particle_field_scene::FieldDesc> {
        self.producers.iter().filter_map(|p| match p {
            Producer::Field(d) => Some(d.as_ref()),
            _ => None,
        }).take(MAX_FIELDS).collect()
    }

    /// Consume an unmodulated scene so motion rates never compound between frames.
    pub(crate) fn with_master_audio(mut self, [audio0, audio1, audio2]: [[f32; 4]; 3]) -> Self {
        // A preview without the analyser's spectrum: one shaped from the bands.
        if self.post.is_some() && self.audio_shape.is_none() {
            let mut shape = Box::new([0f32; 512]);
            for x in 0..256 {
                let f = x as f32 / 255.;
                let band = if f < 0.12 { audio0[1] } else if f < 0.5 { audio0[2] } else { audio1[0] };
                shape[x] = (band * (1.0 - 0.5 * f) * (0.8 + 0.2 * (x as f32 * 0.7).sin())).clamp(0., 1.);
                shape[256 + x] = (audio0[0] * (f * 40.0).sin()).clamp(-1., 1.);
            }
            self.audio_shape = Some(shape);
        }
        let raw_bands = [audio0[1], audio2[1].max(audio0[3])];
        for producer in &mut self.producers {
            producer.hear(raw_bands);
            if let Producer::Mercurial(p) = producer {
                p.bands = [audio0[1], audio2[1], audio0[2], audio0[3].max(audio2[2])];
            }
            if let Producer::Apparition(a) = producer {
                // level, bass, mid, high (the high band, not treble) / kick, snare, beat phase, bpm.
                a.audio = [[audio0[0], audio0[1], audio0[2], audio1[0]], [audio2[1], audio2[2], audio1[2], audio1[3]]];
            }
            if let Producer::Goo(g) = producer {
                g.beat = audio2[1].max(audio0[3]);
            }
        }
        self
    }

    /// Read the scene description (see [`scene_params`]).
    pub(crate) fn from_params(params: &Value) -> Self {
        let p = scene_params(params);
        // A scene carrying its signal bus: every `{"$sig": n}` binding takes this frame's value.
        let bound = bind_signals(p);
        let p = bound.as_ref().unwrap_or(p);
        // An Interactive Stage brings its own haze, optics and dust.
        let staged = p.get("interactiveStage").map(|stage| {
            let mut scene = super::interactive_stage::scene(stage, p.get("qualityTier").or_else(|| params.get("qualityTier")).and_then(Value::as_str));
            // The export's loop and the quality tier ride on the app's scene, outside the stage.
            if let Some(o) = scene.as_object_mut() {
                for key in ["loopPeriod", "loopCamera", "qualityTier"] {
                    if let Some(v) = p.get(key) {
                        o.insert(key.into(), v.clone());
                    }
                }
            }
            scene
        });
        let p = staged.as_ref().unwrap_or(p);
        let null = Value::Null;
        let cam = p.get("camera").unwrap_or(&null);
        let base = Camera::default();
        let camera = Camera {
            position: v3(cam, "position", [0.9, 1.75, 5.6]),
            target: v3(cam, "target", [0.0, 1.55, 0.0]),
            focal_length_mm: f(cam, "focalLength", 8.0, 600.0, 45.0),
            roll: f(cam, "roll", -360.0, 360.0, 0.0).to_radians(),
            sensor_width_mm: f(cam, "sensorWidth", 4.0, 70.0, base.sensor_width_mm),
            f_stop: f(cam, "fStop", 0.7, 64.0, 2.0),
            focus_distance: f(cam, "focusDistance", 0.1, 1000.0, 5.65),
            near: base.near,
            far: base.far,
            // An exact field of view and lens shift (Auto Map cameras, splatForge.ts).
            fov_y_exact: cam.get("fovY").and_then(Value::as_f64).filter(|v| v.is_finite()).map_or(0.0, |v| (v as f32).clamp(1.0, 170.0).to_radians()),
            shift: {
                let a = cam.get("shift").and_then(Value::as_array);
                std::array::from_fn(|i| a.and_then(|a| a.get(i)).and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite()).unwrap_or(0.0).clamp(-8.0, 8.0))
            },
        };
        let motion_v = cam.get("motion").unwrap_or(&null);
        let motion = [
            f(motion_v, "orbit", -3.0, 3.0, 0.0),
            f(motion_v, "dolly", 0.0, 50.0, 0.0),
            f(motion_v, "period", 1.0, 600.0, 30.0),
            f(motion_v, "drift", 0.0, 10.0, 0.0),
        ];
        let (lights, spot_fixtures, proc_gobos) = match p.get("lights").and_then(Value::as_array) {
            Some(list) => {
                let lights = list.iter().take(MAX_LIGHTS).map(light).collect();
                let fixtures = list.iter().take(MAX_LIGHTS).map(spot_fixture).collect();
                let pg = list.iter().take(MAX_LIGHTS).enumerate()
                    .filter_map(|(i, l)| proc_gobo(l).map(|spec| (i, spec)))
                    .take(super::gobo::GOBO_SLOTS as usize)
                    .collect();
                (lights, fixtures, pg)
            }
            None => (default_rig(), Vec::new(), Vec::new()),
        };
        let area_lights = p.get("areaLights").and_then(Value::as_array).map_or_else(Vec::new, |list| {
            list.iter().take(super::ltc_lights::MAX_AREA_LIGHTS).filter_map(super::ltc_lights::AreaLight::parse).collect()
        });
        let physical_sky = p.get("environment").and_then(super::sky::PhysicalSkyParams::parse)
            .or_else(|| super::sky::PhysicalSkyParams::parse(p));
        let skydome = super::skydome::SkydomeParams::parse(p);
        let fog_v = p.get("fog").unwrap_or(&null);
        let fog = FogSettings {
            density: f(fog_v, "density", 0.0, 1.0, 0.03),
            height_falloff: f(fog_v, "heightFalloff", 0.0, 4.0, 0.18),
            anisotropy: f(fog_v, "anisotropy", -0.95, 0.95, 0.35),
            noise: f(fog_v, "noise", 0.0, 1.0, 0.8),
            albedo: v3(fog_v, "albedo", [0.92, 0.92, 0.95]),
            ambient: f(fog_v, "ambient", 0.0, 1.0, 0.05),
            ground: f(fog_v, "ground", -100.0, 100.0, 0.0),
            far: f(fog_v, "far", 4.0, 200.0, 40.0),
        };
        let o = p.get("optics").unwrap_or(&null);
        let d = OpticsSettings::default();
        let tier = params.get("qualityTier").or_else(|| p.get("qualityTier")).and_then(Value::as_str);
        let offline = params.get("offlineRender").or_else(|| p.get("offlineRender")).and_then(Value::as_bool).unwrap_or(false);
        let mut cinema = super::cinema::CinemaLighting::parse_render(tier, o, offline);
        cinema.mist = f(fog_v, "mist", 0.0, 1.0, 0.0);
        cinema.full_resolution = params.get("fullResolution").or_else(|| p.get("fullResolution")).and_then(Value::as_bool).unwrap_or(false);
        let optics = OpticsSettings {
            bloom: f(o, "bloom", 0.0, 1.0, d.bloom),
            streak: f(o, "streak", 0.0, 1.0, d.streak),
            dispersion: f(o, "dispersion", 0.0, 0.05, d.dispersion),
            exposure: f(o, "exposure", 0.0, 64.0, d.exposure),
            shutter: f(o, "shutter", 0.0, 1.0, d.shutter),
            vignette: f(o, "vignette", 0.0, 2.0, d.vignette),
            dither: f(o, "dither", 0.0, 1.0, d.dither),
            max_coc: f(o, "maxCoc", 0.0, 64.0, d.max_coc),
            aa: o.get("aa").and_then(Value::as_bool).unwrap_or(false),
            taa: o.get("taa").and_then(Value::as_bool).unwrap_or(TAA_BY_DEFAULT),
            reactive_glass: o.get("reactiveGlass").and_then(Value::as_bool).unwrap_or(false),
            render_scale: f(o, "renderScale", 0.5, 1.0, 1.0),
            cutout: o.get("cutout").and_then(Value::as_bool).unwrap_or(false),
            // `background: [r, g, b]` (linear HDR): the clear colour of a mesh system.
            clear_color: o.get("background").and_then(Value::as_array).filter(|a| a.len() >= 3).map(|_| {
                let c = v3(o, "background", [0.0; 3]);
                c.map(|x| x.clamp(0.0, 64.0))
            }),
            // `background: { fill: 0..1, color: [r, g, b] (display), glow }`.
            background: o.get("background").filter(|b| b.is_object()).map_or([0.0; 8], |b| {
                let c = v3(b, "color", [0.0, 0.0, 0.0]);
                [1.0, f(b, "glow", 0.0, 16.0, 2.5), f(b, "fill", 0.0, 1.0, 0.0), 0.0, c[0], c[1], c[2], 0.0]
            }),
            mirrors: {
                let floor = o.get("mirrorFloor").and_then(Value::as_str).unwrap_or("off");
                let ceiling = o.get("mirrorCeiling").and_then(Value::as_bool).unwrap_or(false);
                let mode = match (matches!(floor, "water" | "mirror"), ceiling) {
                    (false, false) => 0., (true, false) => 1., (false, true) => 2.,
                    (true, true) => 2. + f(o, "mirrorOrders", 1., 4., 2.).round(),
                };
                // Defaults match the layer's Reflections controls (apparition/scene.ts).
                [f(o, "mirrorLow", -5., 0., -0.65), f(o, "mirrorHigh", 3.5, 12., 4.35), mode,
                 if floor == "water" { f(o, "mirrorWaves", 0., 2., 0.85) } else { 0. }]
            },
            cinematic: o.get("cinematic").and_then(Value::as_bool).unwrap_or(false),
            grain: f(o, "grain", 0.0, 1.0, 0.0),
            tone: super::optics::ToneLook::parse(o.get("tone").and_then(Value::as_str).unwrap_or("punchy")),
            rack_time: f(o, "rackTime", 0.0, 10.0, 0.0),
            ssr: match o.get("ssr") {
                Some(Value::Bool(on)) => if *on { 1.0 } else { 0.0 },
                _ => f(o, "ssr", 0.0, 1.0, SSR_BY_DEFAULT),
            },
            cinema,
            halation: f(o, "halation", 0.0, 2.0, 0.0),
            starburst: f(o, "starburst", 0.0, 2.0, 0.0),
            cats_eye: f(o, "catsEye", 0.0, 1.0, 0.0),
            denoise: f(o, "denoise", 0.0, 1.0, 0.0),
        };
        let a = p.get("ambient").unwrap_or(&null);
        let ambient = Ambient {
            sky: v3(a, "sky", [0.004, 0.0045, 0.006]),
            ground: v3(a, "ground", [0.002, 0.0018, 0.0016]),
            strips: f(a, "strips", 0.0, 10.0, 0.18),
        };
        let producers = match p.get("producers").and_then(Value::as_array) {
            Some(list) => list.iter().filter_map(Producer::parse).collect(),
            None => default_stage(),
        };
        let room = p.get("environment").and_then(|e| {
            // `preset`, or a room named as the environment's `kind`.
            let preset = super::ibl::IblPreset::parse(e.get("preset").or_else(|| e.get("kind"))?.as_str()?)?;
            Some(super::ibl::PresetRoom {
                preset,
                intensity: f(e, "intensity", 0.0, 16.0, 1.0),
                rotation: f(e, "rotation", -4.0, 4.0, 0.0),
                tint: v3(e, "tint", [1.0, 1.0, 1.0]).map(|c| c.clamp(0.0, 4.0)),
            })
        });
        let environment = p.get("environment").and_then(|e| {
            let sun = e.get("sun").and_then(Value::as_array)?;
            let at = |i: usize, fallback: f32| sun.get(i).and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite()).unwrap_or(fallback);
            let intensity = at(2, 200.0).abs().clamp(0.0, 2000.0);
            let studio = e.get("kind").and_then(Value::as_str) == Some("studio");
            Some([at(0, 0.4), at(1, 0.1).clamp(-0.2, 1.5), if studio { -intensity.max(0.001) } else { intensity }, at(3, 3.0).clamp(0.0, 50.0)])
        });
        let v = p.get("smoke").unwrap_or(&null);
        let source = v3(v, "source", [0.0, 0.19, 0.08]);
        let tint = v3(v, "tint", [0.52, 0.66, 0.91]);
        let smoke = [
            [f(v,"density",0.0,3.0,0.0), f(v,"speed",0.0,3.0,1.0), 0.0, 0.0],
            [f(v,"wind",-1.5,1.5,0.08), f(v,"lift",-1.5,1.5,0.48), f(v,"swirl",-3.0,3.0,1.15), f(v,"wrap",0.0,1.0,0.88)],
            [source[0], source[1], source[2], f(v,"life",0.2,8.0,2.8)],
            [tint[0], tint[1], tint[2], f(v,"turbulence",0.0,2.0,0.67)],
            [f(v,"width",0.08,1.4,0.58),0.0,0.0,0.0],
        ];
        let finish = p.get("finish").filter(|v| v.is_object()).map(|v| finish(v, MaterialFinish::NONE)).filter(|f| !f.is_none());
        // Live gobos: a spot's `goboSource` (`layer-frame:<id>`) and
        // `goboAmount`, the first `GOBO_SLOTS` spots that name one.
        let gobos = p.get("lights").and_then(Value::as_array).map_or_else(Vec::new, |list| {
            list.iter().take(MAX_LIGHTS).enumerate()
                .filter_map(|(i, l)| {
                    let id = l.get("goboSource").and_then(Value::as_str)?.strip_prefix("layer-frame:")?.trim();
                    (!id.is_empty()).then(|| (i, id.to_string(), f(l, "goboAmount", 0.0, 1.0, 1.0)))
                })
                .take(super::gobo::GOBO_SLOTS as usize)
                .collect()
        });
        let caustics = (
            super::caustics::CausticMode::parse(o.get("caustics").and_then(Value::as_str), params.get("qualityTier").or_else(|| p.get("qualityTier")).and_then(Value::as_str)),
            f(o, "causticStrength", 0.0, 4.0, 1.0),
        );
        let hrc = super::hrc::HrcParams::parse(o).or_else(|| super::hrc::HrcParams::parse(p));
        let sssss = super::sssss::SssssParams::parse(o);
        let fur = super::shell_fur::ShellFurSpec::parse(p, tier);
        let art_medium = super::art_medium::ArtMediumParams::parse(o);
        let painterly_splats = super::painterly_splats::PainterlySplatSpec::parse(p, tier);
        let nrc = super::nrc::NrcParams::parse(o);
        let impulses = v.get("impulses").and_then(Value::as_array).map_or_else(Vec::new, |list| list.iter().take(16).filter_map(super::fluid::Impulse::parse).collect());
        let places = super::stage::Placements::parse(p.get("producers"));
        let rig = super::stage::CameraRig::parse(cam);
        let loop_period = f(p, "loopPeriod", 0.0, 600.0, 0.0);
        let loop_camera = LoopCamera::parse(p.get("loopCamera").and_then(Value::as_str));
        let beams = p.get("beams").and_then(Value::as_array).map_or_else(Vec::new, |list| list.iter().take(MAX_BEAMS).filter_map(beam).collect());
        Self { ink: p.get("inkPlate").filter(|v| v.is_object()).map(super::ink_art::Spec::read), camera, lights, spot_fixtures, proc_gobos, area_lights, physical_sky, skydome, fog, smoke, optics, ambient, producers, environment, room, motion, finish, gobos, caustics, hrc, sssss, fur, art_medium, painterly_splats, nrc, impulses, beams, places, rig, loop_period, loop_camera,
            post: p.get("post").and_then(super::apparition::post::PostSpec::parse), audio_shape: None }
    }

    /// The music's spectrum (any length, 0..1) and waveform (any length, -1..1) for the 2D passes.
    pub(crate) fn with_audio_shape(mut self, spectrum: &[f32], wave: &[f32]) -> Self {
        if self.post.is_none() {
            return self;
        }
        let mut shape = Box::new([0f32; 512]);
        let sample = |list: &[f32], x: usize| -> f32 {
            if list.is_empty() {
                return 0.;
            }
            let at = x as f32 / 255. * (list.len() - 1) as f32;
            let i = at.floor() as usize;
            let t = at - i as f32;
            let b = list[(i + 1).min(list.len() - 1)];
            list[i] * (1. - t) + b * t
        };
        for x in 0..256 {
            shape[x] = sample(spectrum, x).clamp(0., 1.);
            shape[256 + x] = sample(wave, x).clamp(-1., 1.);
        }
        self.audio_shape = Some(shape);
        self
    }

    /// Producers named in the description that draw nothing yet.
    pub(crate) fn pending(&self) -> impl Iterator<Item = (&str, &str)> {
        self.producers.iter().filter_map(|p| match p {
            Producer::Pending { kind, source_id } => Some((kind.as_str(), source_id.as_str())),
            _ => None,
        })
    }
}

/// Beams a scene draws at most.
const MAX_BEAMS: usize = 64;

/// One analytic beam: `{ apex: [x,y,z], dir: [x,y,z], throw, angle (half,
/// radians), radius, color: [r,g,b], power, breakup, hot, minPx, haze }`.
fn beam(v: &Value) -> Option<super::beams::Beam> {
    let a = v.get("apex").and_then(Value::as_array)?;
    let d = v.get("dir").and_then(Value::as_array)?;
    let at = |a: &Vec<Value>, i: usize| a.get(i).and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite());
    let apex = [at(a, 0)?, at(a, 1)?, at(a, 2)?];
    let dir = [at(d, 0)?, at(d, 1)?, at(d, 2)?];
    let len = (dir[0] * dir[0] + dir[1] * dir[1] + dir[2] * dir[2]).sqrt();
    if len < 1e-5 {
        return None;
    }
    let c = v3(v, "color", [1.0, 1.0, 1.0]);
    let power = f(v, "power", 0.0, 1000.0, 1.0);
    Some(super::beams::Beam {
        apex: [apex[0].clamp(-1e3, 1e3), apex[1].clamp(-1e3, 1e3), apex[2].clamp(-1e3, 1e3), f(v, "throw", 0.1, 200.0, 20.0)],
        dir: [dir[0] / len, dir[1] / len, dir[2] / len, f(v, "angle", 0.0005, 1.2, 0.05).tan()],
        color: [c[0] * power, c[1] * power, c[2] * power, f(v, "radius", 0.0, 2.0, 0.02)],
        params: [f(v, "breakup", 0.0, 1.0, 0.5), f(v, "hot", 0.0, 10.0, 1.0), f(v, "minPx", 0.0, 8.0, 0.0), f(v, "haze", 0.0, 4.0, 1.0)],
    })
}

/// A warm gobo key and three narrow coloured beams from the rig.
pub(crate) fn default_rig() -> Vec<SpotLight> {
    let beam = |position, target, color| SpotLight {
        position,
        target,
        color,
        intensity: 1400.0,
        outer_angle: 0.075,
        inner_angle: 0.03,
        gobo: 0.0,
        gobo_scale: 1.0,
        softness: 1.2,
        casts_shadow: true,
    };
    vec![
        SpotLight {
            position: [-5.0, 7.6, -1.6],
            target: [0.1, 1.5, 0.2],
            color: [1.0, 0.86, 0.68],
            intensity: 2600.0,
            outer_angle: 0.2,
            inner_angle: 0.1,
            gobo: 0.85,
            gobo_scale: 3.2,
            softness: 1.6,
            casts_shadow: true,
        },
        beam([3.6, 7.2, -3.2], [-0.3, 0.0, 0.9], [1.0, 0.16, 0.62]),
        beam([-1.2, 7.6, -4.4], [0.9, 0.0, 1.2], [0.12, 0.62, 1.0]),
        beam([1.0, 7.8, -5.0], [-1.6, 0.0, 0.4], [1.0, 0.55, 0.12]),
    ]
}

/// Floor, back wall, a lacquered plinth with a gold sphere, and dust.
fn default_stage() -> Vec<Producer> {
    let prim = |shape, position, scale: Vec3, material, spin| Producer::Primitive {
        shape,
        transform: Transform { position, scale, rotation_x: 0.0, rotation_y: 0.0, rotation_z: 0.0, spin, matrix: None },
        material,
        casts_shadow: true,
    };
    let wall = Material { albedo: [0.05, 0.05, 0.052], roughness: 0.9, ..MATTE };
    let lacquer = Material { albedo: [0.012, 0.012, 0.014], roughness: 0.35, metallic: 0.0, emissive: [0.0; 3], clearcoat: 1.0, fade: 0.0, finish: MaterialFinish::NONE };
    let gold = Material { albedo: [1.0, 0.68, 0.26], roughness: 0.2, metallic: 1.0, emissive: [0.0; 3], clearcoat: 0.0, fade: 0.0, finish: MaterialFinish::NONE };
    vec![
        prim(Shape::Plane, [0.0, 0.0, 0.0], [40.0, 1.0, 40.0], MATTE, 0.0),
        prim(Shape::Cube, [0.0, 6.0, -7.0], [40.0, 12.0, 0.2], wall, 0.0),
        prim(Shape::Cube, [0.0, 0.5, 0.0], [1.3, 1.0, 1.3], lacquer, 0.0),
        prim(Shape::Sphere, [0.0, 1.75, 0.0], [0.75; 3], gold, 0.3),
        Producer::Particles { count: 200_000, center: [0.0, 3.5, -0.5], extent: [5.0, 3.5, 5.0], size: 0.004, color: [0.7, 0.68, 0.64], flow: 0.08, conduct: Conduct::default() },
    ]
}

pub(crate) fn cuboid() -> (Vec<Vertex>, Vec<u32>) {
    let mut vertices = Vec::new();
    let mut indices = Vec::new();
    let faces: [(Vec3, Vec3, Vec3); 6] = [
        ([1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]),
        ([-1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, -1.0]),
        ([0.0, 1.0, 0.0], [0.0, 0.0, 1.0], [1.0, 0.0, 0.0]),
        ([0.0, -1.0, 0.0], [0.0, 0.0, -1.0], [1.0, 0.0, 0.0]),
        ([0.0, 0.0, 1.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]),
        ([0.0, 0.0, -1.0], [-1.0, 0.0, 0.0], [0.0, 1.0, 0.0]),
    ];
    for (n, u, v) in faces {
        let base = vertices.len() as u32;
        for (su, sv) in [(-1.0, -1.0), (1.0, -1.0), (1.0, 1.0), (-1.0, 1.0)] {
            let position = std::array::from_fn(|k| (n[k] + u[k] * su + v[k] * sv) * 0.5);
            vertices.push(Vertex::new(position, n));
        }
        indices.extend_from_slice(&[base, base + 1, base + 2, base, base + 2, base + 3]);
    }
    (vertices, indices)
}

/// A unit-diameter UV sphere.
pub(crate) fn sphere(rings: u32, segments: u32) -> (Vec<Vertex>, Vec<u32>) {
    let mut vertices = Vec::new();
    for r in 0..=rings {
        let theta = std::f32::consts::PI * r as f32 / rings as f32;
        for sgm in 0..=segments {
            let phi = std::f32::consts::TAU * sgm as f32 / segments as f32;
            let n = [theta.sin() * phi.cos(), theta.cos(), theta.sin() * phi.sin()];
            vertices.push(Vertex::new(n.map(|x| x * 0.5), n));
        }
    }
    let row = segments + 1;
    let mut indices = Vec::new();
    for r in 0..rings {
        for sgm in 0..segments {
            let a = r * row + sgm;
            let c = a + row;
            indices.extend_from_slice(&[a, a + 1, c, a + 1, c + 1, c]);
        }
    }
    (vertices, indices)
}

/// A Forge renderer bound to one layer: its targets, history and the
/// geometry its producers registered.
pub(crate) struct ForgeLayer {
    /// Frames this layer has drawn into its slot. The app's start-up
    /// loader waits for the first (status `forge_layer_frames`).
    pub(crate) frames_drawn: u64,
    ink: Option<super::ink::Press>,
    ink_backdrop: Option<(wgpu::Texture, wgpu::TextureView, u32, u32, wgpu::TextureFormat)>,
    forge: GhostForge,
    /// The base colour map of the model a `model` producer draws in its
    /// own look (the app's `<source>:model3d-texture` frame), when set.
    pub(crate) model_texture: Option<wgpu::TextureView>,
    /// The `forge_models` upload each model mesh was last built from.
    model_generations: HashMap<String, u64>,
    /// The graph-buffer revisions each synced model mesh was last copied
    /// from: an unchanged static model is not copied again every frame.
    model_sync_revisions: HashMap<String, u64>,
    /// Deforming models' posed copies (`model_deform.rs`), by mesh key.
    deformed: HashMap<String, Option<super::model_deform::Deformed>>,
    deform_pipe: Option<super::model_deform::DeformPipeline>,
    /// Each uploaded model's part starts (`upload_forge_model` `parts`).
    model_parts: HashMap<String, Vec<u32>>,
    /// A logo pour's flat layer: its frame, size in pixels and source rect.
    pub(crate) logo_frame: Option<(wgpu::TextureView, (u32, u32), [f32; 4])>,
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) format: wgpu::TextureFormat,
    cube: GpuMesh,
    ball: GpuMesh,
    meshes: HashMap<String, GpuMesh>,
    depths: HashMap<String, DepthSilhouette>,
    swarm: Option<(Swarm, Producer)>,
    /// Reusable GPU particle systems (`particles.rs`), up to 4 per scene.
    particle_systems: Vec<super::particles::ParticleSystem>,
    /// Particle fields, and the layer frame a field is born from.
    pub(crate) fields: super::particle_field_scene::FieldLayer,
    pub(crate) field_frame: Option<(wgpu::TextureView, [f32; 4])>,
    /// The data sculpture's swarm, its particle count and series count.
    sculpture: Option<(Swarm, u32, u32)>,
    /// Series for the sculpture (see `set_sculpture_series`).
    sculpture_series: Vec<f32>,
    sculpture_live: Vec<bool>,
    sculpture_raw: [f32; 8],
    room: Option<super::data_room::DataRoom>,
    orrery: Option<super::orrery::Orrery>,
    flora: Option<super::flora::Flower>,
    tectonic: Option<super::tectonic::Engine>,
    loom: Option<super::loom::Loom>,
    mill: Option<super::mill::Mill>,
    creative: Option<super::creative3d::Creative3d>,
    /// Lines and Light Painting in 3D: the layer's own 2D frame (`emissionSource`), every mip.
    pub(crate) creative_emission: Option<wgpu::TextureView>,
    /// Lines and Light Painting in 3D: the particles they shed.
    creative_sparks: Option<super::creative_sparks::CreativeSparks>,
    /// A lyric line as particles (creative `swarm`), and the line it was built for.
    lyric_field: Option<(String, super::particle_field::ParticleField)>,
    apparition: Vec<super::apparition::Runtime>,
    blocks: Option<super::blocks::Engine>,
    interactive: Option<super::interactive_stage::Engine>,
    goo: Option<super::goo::Engine>,
    planet: Option<super::planet::Engine>,
    smoke_volume: Option<super::smoke_volume::Engine>,
    nodes: Option<super::nodes::Engine>,
    /// The picture riding a goo: a layer's current frame (`gooSource`).
    pub(crate) goo_frame: Option<wgpu::TextureView>,
    /// The 2D passes over the finished picture, and the picture they may read (`post.picture`).
    post: Option<super::apparition::post::PostChain>,
    pub(crate) post_picture: Option<wgpu::TextureView>,
    /// An Interactive layer's flat effects: its 2D graph's frame
    /// (`interactiveStage.flatSource`), thrown onto the stage by a projector
    /// at the eye, so they land on the blocks as light.
    pub(crate) interactive_flat: Option<wgpu::TextureView>,
    mercurial: Option<(u64, super::mercurial::MercurialRuntime)>,
    /// Map Blocks' room: a layer's frame (every mip level) and source rect.
    pub(crate) reveal: Option<(wgpu::TextureView, [f32; 4])>,
    /// This frame's live gobo pictures: (light index, frame, uv rect, strength).
    pub(crate) gobo_frames: Vec<(usize, wgpu::TextureView, [f32; 4], f32)>,
    cutout: Option<super::blocks::Cutout>,
    /// Draws at 2x and averages down (scenes with hard edges: data rooms).
    supersample: Option<super::supersample::Supersample>,
    /// The camera under a HandFX look (`underlay`), made on first use.
    underlay: Option<super::underlay::Underlay>,
    /// The scene's own beams (`beams`), made on first use.
    beam_pass: Option<super::beams::BeamPass>,
    matter: Option<MatterLayer>,
    runoff: Option<super::runoff::Runoff>,
    splat_clouds: HashMap<String, SplatCloud>,
    /// The file each registered cloud came from (a new file loads behind it).
    splat_cloud_paths: HashMap<String, String>,
    splat_loads: HashMap<String, Arc<SplatLoad>>,
    /// Per splat id: last impulse seen, the running kick, last model, last time.
    splat_state: HashMap<String, SplatState>,
    /// The last splat file that failed to read, or bundle that failed to compile.
    pub(crate) splat_error: Option<String>,
    ambient: Ambient,
    environment: Option<[f32; 4]>,
    env_room: Option<super::ibl::PresetRoom>,
    physical_sky: Option<super::sky::PhysicalSkyParams>,
    /// Stages a frame runs: 1 surfaces, 2 + fog, 3 + optics (timing).
    pub(crate) stages: u8,
    /// Cloth sheets (xpbd.rs), one per `cloth` producer in order.
    cloths: Vec<super::xpbd::Cloth>,
    /// Last frame's lamp positions and scene time (what moved stirs the fluid).
    prev_lamps: Vec<[f32; 3]>,
    prev_time: f32,
    /// A rig's eased focus distance between frames.
    rig_focus: Option<f32>,
    /// The eased focus distance while a rack is in progress (`optics.rackTime`).
    rack_focus: Option<f32>,
    last_angle: Option<f32>,
    stage_owner: Option<String>,
    glass_budget: GlassBudget,
    /// Live render scale steps under GPU load (resolution.rs).
    pub(crate) resolution: super::resolution::Governor,
    /// Last frame's camera and model matrices, for velocity.
    prev: Option<(Camera, Vec<Mat4>)>,
    /// A one-thread no-op dispatch that carries the `forge-layer` timestamps
    /// (Metal gives no usable stamps for an empty pass). Made on first use.
    timing_fence: Option<wgpu::ComputePipeline>,
}

impl ForgeLayer {
    fn update_apparitions(&mut self, device: &wgpu::Device, queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder, desc: &ForgeSceneDesc, time: f32) {
        let specs: Vec<_> = desc.producers.iter().filter_map(|p| match p {
            Producer::Apparition(s) => Some(s), _ => None,
        }).take(4).collect();
        self.apparition.resize_with(specs.len(), Default::default);
        for (runtime, spec) in self.apparition.iter_mut().zip(specs) {
            let core = self.matter.as_ref().map_or([0.; 4], |m| m.mill_anchor());
            runtime.update_looped(device, queue, encoder, spec, time, core, desc.loop_period);
            if let Some(err) = runtime.error.take() {
                self.splat_error = Some(err);
            }
        }
    }


    /// Encode the no-op dispatch with a begin or end `forge-layer` timestamp.
    pub(crate) fn timing_stamp(&mut self, device: &wgpu::Device, encoder: &mut wgpu::CommandEncoder, set: &wgpu::QuerySet, begin: Option<u32>, end: Option<u32>) {
        let pipeline = self.timing_fence.get_or_insert_with(|| {
            let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some("Forge Layer Timing Fence"),
                source: wgpu::ShaderSource::Wgsl("@compute @workgroup_size(1) fn main() {}".into()),
            });
            device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: Some("Forge Layer Timing Fence"),
                layout: None,
                module: &module,
                entry_point: Some("main"),
                compilation_options: Default::default(),
                cache: None,
            })
        });
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
            label: Some("Forge Layer Timing"),
            timestamp_writes: Some(wgpu::ComputePassTimestampWrites { query_set: set, beginning_of_pass_write_index: begin, end_of_pass_write_index: end }),
        });
        pass.set_pipeline(pipeline);
        pass.dispatch_workgroups(1, 1, 1);
    }

    pub(crate) fn new(device: &wgpu::Device, queue: &wgpu::Queue, width: u32, height: u32, format: wgpu::TextureFormat) -> Self {
        let (cv, ci) = cuboid();
        let (sv, si) = sphere(48, 96);
        let forge = GhostForge::with_output(device, queue, width.max(1), height.max(1), format);
        Self {
            frames_drawn: 0,
            forge,
            ink: None,
            ink_backdrop: None,
            width,
            height,
            format,
            cube: GpuMesh::new(device, &cv, &ci),
            ball: GpuMesh::new(device, &sv, &si),
            meshes: HashMap::new(),
            depths: HashMap::new(),
            swarm: None,
            particle_systems: Vec::new(),
            fields: Default::default(),
            field_frame: None,
            sculpture: None,
            sculpture_series: Vec::new(),
            sculpture_live: Vec::new(),
            sculpture_raw: [0.0; 8],
            room: None,
            orrery: None,
            flora: None,
            tectonic: None,
            loom: None,
            mill: None,
            creative: None,
            creative_emission: None,
            creative_sparks: None,
            lyric_field: None,
            apparition: Vec::new(),
            blocks: None,
            interactive: None,
            goo: None,
            planet: None,
            smoke_volume: None,
            nodes: None,
            goo_frame: None,
            post: None,
            post_picture: None,
            interactive_flat: None,
            mercurial: None,
            reveal: None,
            gobo_frames: Vec::new(),
            cutout: None,
            supersample: None,
            underlay: None,
            beam_pass: None,
            matter: None,
            runoff: None,
            environment: None,
            env_room: None,
            physical_sky: None,
            splat_clouds: HashMap::new(),
            splat_cloud_paths: HashMap::new(),
            splat_loads: HashMap::new(),
            splat_state: HashMap::new(),
            splat_error: None,
            model_texture: None,
            model_generations: HashMap::new(),
            model_sync_revisions: HashMap::new(),
            deformed: HashMap::new(),
            deform_pipe: None,
            model_parts: HashMap::new(),
            logo_frame: None,
            stages: 3,
            ambient: Ambient { sky: [0.004, 0.0045, 0.006], ground: [0.002, 0.0018, 0.0016], strips: 0.18 },
            prev: None,
            timing_fence: None,
            cloths: Vec::new(),
            prev_lamps: Vec::new(),
            prev_time: 0.0,
            rig_focus: None,
            rack_focus: None,
            last_angle: None,
            stage_owner: None,
            glass_budget: GlassBudget::default(),
            resolution: Default::default(),
        }
    }

    /// Geometry from another producer (a model, a LiDAR room), drawn by
    /// `mesh` producers with this id.
    pub(crate) fn set_mesh(&mut self, device: &wgpu::Device, id: &str, vertices: &[Vertex], indices: &[u32]) {
        self.meshes.insert(id.to_string(), GpuMesh::new(device, vertices, indices));
    }

    /// A Gaussian cloud for `splat` producers with this id.
    pub(crate) fn set_splats(&mut self, device: &wgpu::Device, id: &str, cloud: &GaussianCloud) {
        self.splat_clouds.insert(id.to_string(), SplatCloud::new(device, cloud));
        self.splat_state.remove(id);
    }

    /// The file a registered cloud came from (tests).
    #[cfg(test)]
    pub(crate) fn splat_cloud_path(&self, id: &str) -> Option<String> {
        self.splat_clouds.contains_key(id).then(|| self.splat_cloud_paths.get(id).cloned()).flatten()
    }

    /// The read of this layer's splat file, for the status (`forge_splat_loads`):
    /// ready once its cloud is on the GPU.
    pub(crate) fn splat_load_status(&self) -> Option<Value> {
        let (key, load) = self.splat_loads.iter().next()?;
        if self.splat_clouds.contains_key(key) && self.splat_cloud_paths.get(key) == Some(&load.path) {
            let points = self.splat_clouds.get(key).map_or(0, |c| c.count);
            return Some(serde_json::json!({ "path": load.path, "state": "ready", "points": points }));
        }
        let status = load.status();
        // Read but not uploaded yet (the next frame does): still loading.
        if status.get("state").and_then(Value::as_str) == Some("ready") {
            return Some(serde_json::json!({ "path": load.path, "state": "loading", "stage": "upload", "progress": 1.0 }));
        }
        Some(status)
    }

    /// A registered cloud (to give it a velocity grid).
    pub(crate) fn splat_cloud_mut(&mut self, id: &str) -> Option<&mut SplatCloud> {
        self.splat_clouds.get_mut(id)
    }

    /// The current pose of a model the app loaded (`model` producers with
    /// this `source_id`): its GPU buffers (`Vertex` layout, u32 indices)
    /// copy into the layer's mesh, reused while the sizes hold.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn sync_model(
        &mut self,
        device: &wgpu::Device,
        encoder: &mut wgpu::CommandEncoder,
        source_id: &str,
        vertices: &wgpu::Buffer,
        vertex_bytes: u64,
        indices: &wgpu::Buffer,
        index_bytes: u64,
    ) {
        self.sync_model_revision(device, encoder, source_id, vertices, vertex_bytes, indices, index_bytes, None);
    }

    /// `sync_model`, skipping the copy when `revision` (the source buffers'
    /// content revision, `None` when a GPU pass may write them) has not
    /// moved since the last copy. Animated uploads bump it, so they still
    /// copy every time they change.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn sync_model_revision(
        &mut self,
        device: &wgpu::Device,
        encoder: &mut wgpu::CommandEncoder,
        source_id: &str,
        vertices: &wgpu::Buffer,
        vertex_bytes: u64,
        indices: &wgpu::Buffer,
        index_bytes: u64,
        revision: Option<u64>,
    ) {
        let key = format!("model:{source_id}");
        let vertex_bytes = vertex_bytes.min(vertices.size()) / VERTEX_BYTES * VERTEX_BYTES;
        let index_count = (index_bytes.min(indices.size()) / 4 / 3 * 3) as u32;
        match self.meshes.get(&key) {
            Some(mesh) if mesh.vertices.size() == vertex_bytes.max(4) && mesh.index_count == index_count => {
                if revision.is_some() && self.model_sync_revisions.get(&key) == revision.as_ref() {
                    return;
                }
                if vertex_bytes > 0 && index_count > 0 {
                    encoder.copy_buffer_to_buffer(vertices, 0, &mesh.vertices, 0, vertex_bytes);
                    encoder.copy_buffer_to_buffer(indices, 0, &mesh.indices, 0, index_count as u64 * 4);
                    #[cfg(test)]
                    MODEL_COPIES.with(|c| c.set(c.get() + 1));
                }
            }
            _ => {
                let mesh = GpuMesh::copy_from(device, encoder, vertices, vertex_bytes, indices, index_count);
                self.meshes.insert(key.clone(), mesh);
                #[cfg(test)]
                MODEL_COPIES.with(|c| c.set(c.get() + 1));
            }
        }
        match revision {
            Some(revision) => self.model_sync_revisions.insert(key, revision),
            None => self.model_sync_revisions.remove(&key),
        };
    }

    /// Drop the assets of producers that left the scene: file splat loads,
    /// their clouds and state, and model meshes with their parts. A stable
    /// layer can live through many graph changes, and without this every
    /// cloud and model it ever drew stayed resident (and a held splat load
    /// escaped the idle-load limit). Assets set from outside the scene
    /// (`set_mesh`, `set_splats`, the built-in spores) are left alone.
    pub(crate) fn release_departed_assets(&mut self, desc: &ForgeSceneDesc) {
        let mut splats: Vec<String> = Vec::new();
        let mut models: Vec<String> = Vec::new();
        for producer in &desc.producers {
            match producer {
                Producer::Splat { id, path, .. } if !path.is_empty() => splats.push(if id.is_empty() { path.clone() } else { id.clone() }),
                Producer::Model { source_id, .. } => models.push(format!("model:{source_id}")),
                _ => {}
            }
        }
        // Only file-backed clouds have a load: those are the ones the scene owns.
        let departed: Vec<String> = self.splat_loads.keys().filter(|key| !splats.contains(key)).cloned().collect();
        for key in departed {
            self.splat_loads.remove(&key);
            self.splat_clouds.remove(&key);
            self.splat_cloud_paths.remove(&key);
            self.splat_state.remove(&key);
        }
        let departed: Vec<String> = self.model_generations.keys().chain(self.model_sync_revisions.keys())
            .filter(|key| !models.contains(key)).cloned().collect();
        for key in departed {
            self.meshes.remove(&key);
            self.model_parts.remove(&key);
            self.model_generations.remove(&key);
            self.model_sync_revisions.remove(&key);
        }
    }

    /// What the layer holds, for leak checks: (file splat loads, clouds,
    /// model meshes).
    #[cfg(test)]
    pub(crate) fn asset_counts(&self) -> (usize, usize, usize) {
        (self.splat_loads.len(), self.splat_clouds.len(), self.meshes.keys().filter(|k| k.starts_with("model:")).count())
    }

    /// A model's mesh from `forge_models` (`upload_forge_model`), rebuilt
    /// when a newer upload replaced it.
    pub(crate) fn set_model_asset(&mut self, device: &wgpu::Device, source_id: &str, asset: &super::forge_models::ModelAsset) {
        let key = format!("model:{source_id}");
        if self.model_generations.get(&key) == Some(&asset.generation) && self.meshes.contains_key(&key) {
            return;
        }
        if asset.vertices.is_empty() || asset.indices.is_empty() {
            self.meshes.remove(&key);
        } else {
            // STORAGE too: a glass finish voxelizes the mesh (matter_layer.rs fill).
            use wgpu::util::DeviceExt;
            let buffer = |label, contents: &[u8], usage| device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some(label), contents, usage: usage | wgpu::BufferUsages::STORAGE });
            let mesh = GpuMesh {
                vertices: buffer("Forge Model Vertices", bytemuck::cast_slice(&asset.vertices), wgpu::BufferUsages::VERTEX),
                indices: buffer("Forge Model Indices", bytemuck::cast_slice(&asset.indices), wgpu::BufferUsages::INDEX),
                index_count: asset.indices.len() as u32,
                generation: asset.generation,
            };
            self.meshes.insert(key.clone(), mesh);
        }
        self.model_parts.insert(key.clone(), asset.parts.clone());
        self.model_generations.insert(key, asset.generation);
    }

    /// A depth frame for `depth` producers with this id (`width * height`
    /// metres, 0 = no return).
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn set_depth(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, id: &str, width: u32, height: u32, depth: &[f32], lens: &DepthLens) {
        let silhouette = self.depths.entry(id.to_string()).or_insert_with(|| DepthSilhouette::new(device, width, height));
        if (silhouette.width, silhouette.height) != (width, height) {
            *silhouette = DepthSilhouette::new(device, width, height);
        }
        silhouette.upload(queue, depth, lens);
    }

    /// The shared G-buffer the last frame drew into.
    pub(crate) fn targets(&self) -> &super::gbuffer::FrameTargets {
        &self.forge.targets
    }

    /// The aspect the picture is shown at, when the layer's frame has
    /// another shape (a square shared source frame stretched to the output).
    /// Whether the Interactive Stage's glass pass holds its frame copies (tests).
    #[cfg(test)]
    pub(crate) fn interactive_glass_copies(&self) -> Option<bool> {
        self.interactive.as_ref().map(|e| e.glass_copies())
    }

    pub(crate) fn set_display_aspect(&mut self, aspect: Option<f32>) {
        self.forge.display_aspect = aspect.filter(|a| a.is_finite() && *a > 0.0);
    }

    /// Particles in the layer's matter solver (0 without one).
    pub(crate) fn matter_particles(&self) -> u32 {
        self.matter.as_ref().map_or(0, MatterLayer::particles)
    }

    #[cfg(test)]
    pub(crate) fn matter_layer(&self) -> Option<&MatterLayer> {
        self.matter.as_ref()
    }

    #[cfg(test)]
    pub(crate) fn goo_engine(&self) -> Option<&super::goo::Engine> {
        self.goo.as_ref()
    }

    /// Forget temporal history (a cut).
    pub(crate) fn reset_history(&mut self) {
        self.forge.reset_history();
        self.prev = None;
    }

    /// The studio (or a loaded HDRI) the surfaces reflect.
    pub(crate) fn set_environment(&mut self, environment: Environment) {
        self.forge.environment = environment;
    }

    /// Render `desc` at `time` seconds into `output` (this layer's format
    /// and size).
    #[allow(clippy::too_many_arguments)]
    /// The sculpture's live series (DataHub history rows, read by the core
    /// from its data texture bank before `render`); rows the bank lacks are
    /// filled with a demo that scrolls like a feed.
    pub(crate) fn set_sculpture_series(&mut self, bank: &crate::data_texture::DataTextureBank, rows: &[i32]) {
        let mut out = std::mem::take(&mut self.sculpture_series);
        self.sculpture_live = bank.rows(1, rows, super::data_sculpture::SERIES_LEN, &mut out);
        self.sculpture_series = out;
        // The newest raw reading of each row (texel channel 1) for labels.
        let mut raw = Vec::new();
        let _ = bank.rows_channel(1, rows, 1, 1, &mut raw);
        self.sculpture_raw = [0.0; 8];
        for (i, v) in raw.iter().take(8).enumerate() {
            self.sculpture_raw[i] = *v;
        }
    }

    fn sculpture_frame_series(&self, lanes: usize, time: f32) -> Vec<f32> {
        let n = super::data_sculpture::SERIES_LEN;
        let mut series = vec![0.0f32; lanes * n];
        for lane in 0..lanes {
            let live = self.sculpture_live.get(lane).copied().unwrap_or(false);
            for i in 0..n {
                series[lane * n + i] = if live {
                    self.sculpture_series.get(lane * n + i).copied().unwrap_or(0.0).clamp(0.0, 1.0)
                } else {
                    // Demo: a gusty signal scrolling one sample every half second.
                    let t = i as f32 + time * 2.0;
                    let seed = lane as f32 * 1.7 + 0.9;
                    let slow = (t * 0.021 + seed).sin() * 0.6 + (t * 0.047 + seed * 2.3).sin() * 0.4;
                    let fast = ((t * 0.31 + seed * 7.1).sin() * (t * 0.19 + seed).cos()).max(0.0);
                    (0.5 + 0.3 * slow + 0.2 * fast * fast).clamp(0.0, 1.0)
                };
            }
        }
        series
    }

    pub(crate) fn render(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        desc: &ForgeSceneDesc,
        time: f32,
        output: &wgpu::TextureView,
        backdrop: Option<(&wgpu::TextureView, [f32; 4])>,
        collider: Option<(&wgpu::Buffer, &wgpu::Buffer, u32)>,
    ) {
        if let Some(spec) = &desc.ink {
            if desc.producers.is_empty() {
                self.release_departed_assets(desc);
                let aspect = self.forge.display_aspect.unwrap_or(self.width as f32 / self.height.max(1) as f32);
                let press = self.ink.get_or_insert_with(|| super::ink::Press::new(device, self.width, self.height, self.format));
                match desc.post.as_ref() {
                    // Picture effects over the illustration.
                    Some(post) => {
                        let (w, h, format) = (self.width, self.height, self.format);
                        if self.post.as_ref().is_none_or(|c| !c.matches(w, h, format)) {
                            self.post = Some(super::apparition::post::PostChain::new(device, w, h, format));
                        }
                        let chain = self.post.as_mut().unwrap();
                        press.render(device, queue, encoder, spec, time, aspect, chain.scene_view());
                        if let Some(shape) = desc.audio_shape.as_deref() {
                            chain.upload_audio(queue, shape);
                        }
                        chain.encode(device, queue, encoder, post, time, 0., self.post_picture.as_ref(), output);
                    }
                    None => press.render(device, queue, encoder, spec, time, aspect, output),
                }
                return;
            }
        } else {
            if self.ink.take().is_some() { self.reset_history(); }
            self.ink_backdrop = None;
        }
        let o = &desc.optics;
        self.forge.set_render_scale(device, super::resolution::render_scale(o.render_scale, o.cinema.auto_scale, o.cinema.offline || o.cinema.full_resolution, self.height, &self.resolution));
        if desc.ambient != self.ambient || desc.environment != self.environment || desc.room != self.env_room || desc.physical_sky != self.physical_sky {
            self.ambient = desc.ambient;
            self.environment = desc.environment;
            self.env_room = desc.room;
            self.physical_sky = desc.physical_sky;
            self.forge.environment = if let Some(sky_params) = desc.physical_sky {
                let sky = self.forge.sky.get_or_insert_with(|| super::sky::PhysicalSky::new(device));
                sky.update(device, queue, sky_params);
                sky.bake_environment(device, queue)
            } else {
                match (desc.room, desc.environment) {
                    (Some(room), _) => Environment::preset(device, queue, room),
                    (None, Some([azimuth, elevation, sun, strips])) => {
                        let (w, h, sky) = dusk_hdri(azimuth, elevation, sun, strips);
                        Environment::from_equirect(device, queue, w, h, &sky, 1.0, 0.0)
                    }
                    (None, None) => Environment::studio(device, queue, &desc.ambient),
                }
            };
        }
        let primary = desc.producers.iter().find_map(|p| if let Producer::Matter(m) = p { Some(m) } else { None });
        let owner = primary.and_then(|m| m.stage_key.as_deref());
        let angle = desc.rig.as_ref().filter(|r| !r.angles.is_empty()).map(|r| r.angle);
        if self.mercurial.is_some() && !(0.0..0.5).contains(&(time-self.prev_time)) {
            self.reset_history();
        }
        // A one-step switch is a cut. Fractional moves retain temporal continuity.
        if owner != self.stage_owner.as_deref() || self.last_angle.zip(angle).is_some_and(|(a,b)| (a-b).abs() >= 1.0) {
            self.reset_history();
            self.rig_focus = None;
            self.rack_focus = None;
            self.stage_owner = owner.map(str::to_owned);
        }
        self.last_angle = angle;
        // Assets of producers no longer in the scene are let go.
        self.release_departed_assets(desc);
        // Deforming models: pose each one's rest vertices into its copy,
        // before glass voxelizes a model, so it takes the posed shape.
        self.deformed.retain(|key, _| desc.producers.iter().any(|p| matches!(p, Producer::Model { source_id, deform: Some(_), .. } if format!("model:{source_id}") == *key)));
        for producer in &desc.producers {
            let Producer::Model { source_id, deform: Some(deform), .. } = producer else { continue };
            let key = format!("model:{source_id}");
            let Some(rest) = self.meshes.get(&key) else { continue };
            let pipe = self.deform_pipe.get_or_insert_with(|| super::model_deform::DeformPipeline::new(device));
            let slot = self.deformed.entry(key).or_default();
            super::model_deform::Deformed::ensure(slot, device, pipe, rest);
            if let Some(posed) = slot.as_ref() {
                posed.encode(queue, encoder, pipe, deform, time);
            }
        }
        // A pouring graph needs this frame's deformed vertices before P2G.
        let contact = primary.is_some_and(|m| m.contact && m.poured().is_some() && m.collider.is_none() && m.logo.is_none());
        if contact { self.update_apparitions(device, queue, encoder, desc, time); }
        match primary {
            Some(m) => {
                let matter = self.matter.get_or_insert_with(|| MatterLayer::new(device, &self.forge));
                matter.migrate_primary(owner);
                let aspect = self.forge.display_aspect.unwrap_or(self.width as f32 / self.height.max(1) as f32);
                matter.set_backdrop(device, queue, &m.glass, backdrop, &desc.camera, aspect, time);
                // The model the liquid pours over stands where its `model`
                // producer puts it; a turning model re-voxelizes at 15 Hz
                // (the drawn model turns smoothly).
                let collider_time = (time * 15.0).floor() / 15.0;
                let model = m.collider.as_ref().and_then(|id| {
                    desc.producers.iter().find_map(|p| match p {
                        Producer::Model { source_id, transform, .. } if source_id == id => Some(transform.at(collider_time)),
                        _ => None,
                    })
                });
                // No model3d graph buffers: the mesh the layer holds (`upload_forge_model`).
                let own_key = m.collider.as_ref().map(|id| format!("model:{id}"));
                let own = own_key.as_ref().and_then(|k| self.meshes.get(k)).map(|g| (&g.vertices, &g.indices, g.index_count));
                // A deforming model: its posed copy (same triangles as the rest mesh).
                let posed = own_key.as_ref().and_then(|k| self.deformed.get(k)).and_then(Option::as_ref)
                    .map(|d| (&d.mesh.vertices, &d.mesh.indices, d.mesh.index_count));
                // Its parts (the file's meshes): glass voxelizes their union.
                let parts: &[u32] = match (posed.is_some() || collider.is_none(), &own_key) {
                    (true, Some(k)) => self.model_parts.get(k).map_or(&[], Vec::as_slice),
                    _ => &[],
                };
                let mesh = posed.or(collider).or(own).zip(model).map(|((vertices, indices, index_count), model)| ColliderMesh { vertices, indices, index_count, model, parts });
                matter.logo_frame = self.logo_frame.clone();
                matter.loop_period = desc.loop_period;
                let mut solids = Vec::new();
                if contact {
                    for (i, runtime) in self.apparition.iter().enumerate() {
                        let model = desc.places.instance("apparition", i);
                        solids.extend(runtime.draws().map(|(mesh, _, _)| (mesh, model)));
                    }
                    // Kernels rewrite their meshes every frame: no still contact field.
                    matter.contact_animated = !solids.is_empty();
                    for producer in &desc.producers {
                        if let Producer::Primitive { shape, transform, .. } = producer {
                            let mut t = *transform;
                            if *shape == Shape::Plane {
                                t.scale[1] = 0.1;
                                t.position[1] -= 0.05;
                            }
                            solids.push((if *shape == Shape::Sphere { &self.ball } else { &self.cube }, t.at(time)));
                        }
                    }
                }
                matter.step(device, queue, encoder, m, time, mesh, &solids);
                if m.preset.liquid().is_none() {
                    matter.set_primary_place(queue, desc.places.instance("matter", 0));
                }
                let extras = desc.producers.iter().filter_map(|p| match p {
                    Producer::Matter(d) => Some(d), _ => None,
                }).enumerate().skip(1).map(|(i, d)| (d, desc.places.instance("matter", i)));
                matter.stage_cores(device, queue, encoder, time, self.glass_budget.quarters(), extras);
            }
            None => self.matter = None,
        }
        if !contact {
            self.update_apparitions(device, queue, encoder, desc, time);
        }
        let wanted = desc.producers.iter().find(|p| matches!(p, Producer::Particles { .. }));
        match wanted {
            Some(p @ Producer::Particles { count, center, extent, size, color, flow, conduct }) if *count > 0 => {
                let same_cloud = |have: &Producer| matches!(have, Producer::Particles { count: c, center: o, extent: e, size: z, color: k, .. }
                    if c == count && o == center && e == extent && z == size && k == color);
                if self.swarm.as_ref().is_none_or(|(_, have)| !same_cloud(have)) {
                    let data = dust(*count, *center, *extent, *size, *color, 0x2545_f491_4f6c_dd1d);
                    self.swarm = Some((Swarm::new(device, self.forge.swarm_pass(), &data, *center, *extent, *flow), p.clone()));
                }
                if let Some((swarm, _)) = self.swarm.as_mut() {
                    swarm.flow = *flow;
                    swarm.conduct(conduct);
                    swarm.wake = [0.; 2];
                    swarm.advance = 0.;
                    swarm.current[3] = *size;
                    if !desc.producers.iter().any(|p| matches!(p, Producer::Mercurial(_))) {
                        swarm.links = None;
                        swarm.current = [0.;4];
                        swarm.update(queue, time);
                    }
                }
            }
            _ => self.swarm = None,
        }
        match desc.producers.iter().find_map(|p| if let Producer::Sculpture { count, rows, params } = p { Some((*count, rows, params)) } else { None }) {
            Some((count, rows, params)) => {
                let lanes = rows.len().clamp(1, super::data_sculpture::MAX_SERIES) as u32;
                if self.sculpture.as_ref().is_none_or(|(_, c, l)| *c != count || *l != lanes) {
                    self.sculpture = Some((Swarm::sculpture(device, self.forge.swarm_pass(), count, lanes, 0x9e37_79b9_7f4a_7c15), count, lanes));
                }
                let series = self.sculpture_frame_series(rows.len(), time);
                if let Some((swarm, _, _)) = self.sculpture.as_mut()
                    && let Some(state) = swarm.sculpt.as_mut()
                {
                    state.params = *params;
                    // Labels on demo strands show the demo's own value (0-100).
                    state.raw = std::array::from_fn(|i| {
                        if self.sculpture_live.get(i).copied().unwrap_or(false) {
                            self.sculpture_raw[i]
                        } else {
                            series.get(i * super::data_sculpture::SERIES_LEN + super::data_sculpture::SERIES_LEN - 1).copied().unwrap_or(0.0) * 100.0
                        }
                    });
                    state.update(queue, time, &series, lanes);
                }
            }
            None => self.sculpture = None,
        }
        match desc.producers.iter().find_map(|p| if let Producer::Room { rows, params, .. } = p { Some((rows, params)) } else { None }) {
            Some((rows, params)) => {
                let series = self.sculpture_frame_series(rows.len(), time);
                let room = self.room.get_or_insert_with(|| super::data_room::DataRoom::new(device));
                room.update(queue, params, &series, rows.len().max(1), super::data_sculpture::SERIES_LEN, time);
            }
            None => self.room = None,
        }
        for producer in &desc.producers {
            if let Producer::Depth { id, .. } = producer
                && let Some(silhouette) = self.depths.get(id)
            {
                silhouette.encode(encoder);
            }
        }
        // Cloth: step each sheet in the shared fluid's wind.
        let sheets: Vec<&super::xpbd::ClothSettings> = desc.producers.iter().filter_map(|p| if let Producer::Cloth(c) = p { Some(c) } else { None }).collect();
        self.cloths.truncate(sheets.len());
        for (i, settings) in sheets.iter().enumerate() {
            let fits = self.cloths.get(i).is_some_and(|c| c.settings().cols == settings.cols && c.settings().rows == settings.rows);
            if !fits {
                let cloth = super::xpbd::Cloth::new(device, settings);
                if i < self.cloths.len() { self.cloths[i] = cloth; } else { self.cloths.push(cloth); }
            }
            let field = self.forge.fluid_field().cloned();
            let stand_in = self.forge.dummy_volume().clone();
            self.cloths[i].step(device, queue, encoder, settings, time, field.as_ref(), &stand_in, desc.fog.ground);
        }
        let mut models = Vec::new();
        let mut meshes = Vec::new();
        let mut fur_target: Option<usize> = None;
        let mut fur_target_is_scalp = false;
        self.forge.geometry.film = None;
        if let Some((m,(solver,shape,water,gravity))) = primary.and_then(|m| {
            Some((m, self.matter.as_ref()?.runoff_inputs(m)?))
        }) {
            use super::matter_layer::LiquidStyle;
            let r = self.runoff.get_or_insert_with(|| super::runoff::Runoff::new(device));
            r.step(device, queue, encoder, solver, shape, water, m, gravity);
            if m.detail[0] > 0. { self.forge.geometry.film = Some(r.film.clone()); }
            let id = super::camera::IDENTITY;
            if m.detail[1] > 0. {
                let material = Material { albedo: [0.76,0.89,0.96], roughness: 0.32, clearcoat: 0.65, ..MATTE };
                meshes.push(MeshDraw { mesh: &r.foam, model: id, prev_model: id, material, casts_shadow: false, look: None, texture: None });
            }
            if m.detail[2] > 0. || m.detail[3] > 0. {
                let material = match m.style {
                    LiquidStyle::Mercury => Material { albedo: [0.86,0.92,1.], metallic: 1., ..MATTE },
                    LiquidStyle::Lava => Material { albedo: [0.16,0.03,0.], emissive: [2.4,0.55,0.06], ..MATTE },
                    LiquidStyle::Chocolate => Material { albedo: [0.03,0.012,0.006], ..MATTE },
                    LiquidStyle::Water => Material { albedo: [0.14,0.29,0.38], metallic: 0.55, ..MATTE },
                    _ => Material { albedo: m.liquid_colour.unwrap_or([1.,0.74,0.32]), ..MATTE },
                };
                let material = Material { roughness: 0.045, clearcoat: 1., ..material };
                meshes.push(MeshDraw { mesh: &r.beads, model: id, prev_model: id, material, casts_shadow: false, look: None, texture: None });
            }
        } else {
            self.runoff = None;
        }
        for (cloth, settings) in self.cloths.iter().zip(&sheets) {
            let id = super::camera::IDENTITY;
            let model = desc.places.matrix("cloth", &id);
            meshes.push(MeshDraw { mesh: &cloth.mesh, model, prev_model: model, material: settings.material, casts_shadow: settings.casts_shadow, look: None, texture: None });
        }
        // A model being filled draws as its glass shell (the matter's), not itself.
        let filled = desc.producers.iter().find_map(|p| match p {
            Producer::Matter(m) if m.fill => m.collider.as_deref(),
            _ => None,
        });
        for producer in &desc.producers {
            if let Producer::Model { source_id, .. } = producer
                && Some(source_id.as_str()) == filled
            {
                continue;
            }
            let mut model_look = (None, None);
            let (mesh, transform, material, casts_shadow) = match producer {
                Producer::Primitive { shape, transform, material, casts_shadow } => {
                    let mesh = if *shape == Shape::Sphere { &self.ball } else { &self.cube };
                    let mut t = *transform;
                    if *shape == Shape::Plane {
                        // A thin slab whose top face sits at `position`.
                        t.scale[1] = 0.1;
                        t.position[1] -= 0.05;
                    }
                    (mesh, t, *material, *casts_shadow)
                }
                Producer::Mesh { id, transform, material, casts_shadow } => match self.meshes.get(id) {
                    Some(mesh) => (mesh, *transform, *material, *casts_shadow),
                    None => continue,
                },
                Producer::Model { source_id, transform, material, casts_shadow, look, deform } => match deform
                    .and_then(|_| self.deformed.get(&format!("model:{source_id}")))
                    .and_then(Option::as_ref)
                    .map(|posed| &posed.mesh)
                    .or_else(|| self.meshes.get(&format!("model:{source_id}")))
                {
                    Some(mesh) => {
                        model_look = (*look, if look.is_some_and(|l| l.mode == 0) { self.model_texture.as_ref() } else { None });
                        (mesh, *transform, *material, *casts_shadow)
                    }
                    None => continue,
                },
                Producer::Depth { id, transform, material, casts_shadow } => match self.depths.get(id) {
                    Some(silhouette) => (&silhouette.mesh, *transform, *material, *casts_shadow),
                    None => continue,
                },
                _ => continue,
            };
            let model = transform.at(time);
            let prev_model = self
                .prev
                .as_ref()
                .and_then(|(_, list)| list.get(models.len()).copied())
                .unwrap_or(model);
            models.push(model);
            meshes.push(MeshDraw { mesh, model, prev_model, material, casts_shadow, look: model_look.0, texture: model_look.1 });
        }
        let mut creative_camera = None;
        match desc.producers.iter().find_map(|p| if let Producer::Creative(c) = p { Some(c) } else { None }) {
            Some(spec) => {
                // Framed on the layer's own surface, as the 2D layer drew it.
                let aspect = self.forge.display_aspect.unwrap_or(self.width as f32 / self.height.max(1) as f32);
                let spec = super::creative3d::Spec { aspect, ..(**spec).clone() };
                // Framed on the surface, unless the scene moves its own camera (a lyric look's travel).
                if !spec.scene_camera {
                    let (position, target, focal_length_mm) = super::creative3d::surface_camera(aspect);
                    creative_camera = Some(Camera { position, target, focal_length_mm, roll: 0.0, sensor_width_mm: 36.0, focus_distance: position[2], ..desc.camera });
                }
                let creative = self.creative.get_or_insert_with(Default::default);
                creative.update(device, queue, &spec, time);
                if matches!(spec.body, super::creative3d::Body::Lines(_) | super::creative3d::Body::Paint(_)) {
                    // The music pushes the particles: its swell and its hits.
                    let [swell, hit] = creative.eased().map(|x| x * spec.music);
                    let sparks = self.creative_sparks.get_or_insert_with(|| super::creative_sparks::CreativeSparks::new(device, queue));
                    sparks.update(device, queue, encoder, &spec, time, swell * 0.8 + hit * 1.2, self.creative_emission.as_ref());
                } else {
                    self.creative_sparks = None;
                }
                meshes.extend(creative.draws(&spec, self.creative_emission.as_ref()));
            }
            None => {
                self.creative = None;
                self.creative_sparks = None;
            }
        }
        if let Some(settings) = desc.producers.iter().find_map(|p| match p {
            Producer::Mill(settings) => Some(settings),
            _ => None,
        }) {
            let mill = self.mill.get_or_insert_with(|| super::mill::Mill::new(device));
            mill.update(
                queue,
                encoder,
                settings,
                time,
                self.matter.as_ref().map_or([0.; 4], |m| m.mill_anchor()),
                desc.loop_period,
                self.matter.as_ref().map_or(0.0, |m| m.mill_core_loop_period()),
            );
            let placed = desc.places.matrix("mill", &super::camera::IDENTITY);
            meshes.push(MeshDraw {
                mesh: &mill.grid.mesh, model: placed, prev_model: placed,
                material: settings.finish.on(Material { albedo: [0.64, 0.68, 0.73], roughness: 0.085, metallic: 1.0,
                    emissive: [settings.current * 3.2; 3], clearcoat: 0.3, fade: 0.0, finish: MaterialFinish::NONE }),
                casts_shadow: true, look: None, texture: None,
            });
        } else {
            self.mill = None;
        }
        for (index, runtime) in self.apparition.iter().enumerate() {
            let model = desc.places.instance("apparition", index);
            for (mesh, material, casts_shadow) in runtime.draws() {
                if !material.finish.shadow_only && mesh.index_count >= 3 {
                    // Prefer the dedicated 8192-triangle spherical scalp (Soft Signal) when present,
                    // otherwise lock onto the first visible apparition mesh ahead of stage primitives.
                    let is_scalp = mesh.index_count == 8192 * 3;
                    if fur_target.is_none() || (is_scalp && !fur_target_is_scalp) {
                        fur_target = Some(meshes.len());
                        fur_target_is_scalp = is_scalp;
                    }
                }
                meshes.push(MeshDraw { mesh, model, prev_model: model, material, casts_shadow, look: None, texture: None });
            }
        }
        let mut lights = desc.lights.clone();
        if let Some(p) = desc.producers.iter().find_map(|p| if let Producer::Orrery(p) = p { Some(p) } else { None }) {
            let rig = self.orrery.get_or_insert_with(|| super::orrery::Orrery::new(device));
            let lamp = rig.update(queue, encoder, p, time, desc.loop_period);
            let mut scale_light = [0.;3];
            let mut bulb = [0.;3];
            if let Some(spot) = lights.get_mut(desc.places.hero("orrery")) {
                spot.position = desc.places.point("orrery", lamp);
                scale_light = spot.color.map(|c| c*p.glow);
                bulb = spot.color.map(|c| c*spot.intensity*0.95);
            }
            let finish = |albedo| Material {albedo,metallic:p.metal,roughness:p.rough,clearcoat:p.glaze,emissive:scale_light,..MATTE};
            let id = super::camera::IDENTITY;
            let beacon = mul(&translation(lamp), &scale([0.047;3]));
            for (mesh,model,material,casts_shadow) in [
                (&rig.body.mesh,id,finish(p.body),true),
                (&rig.detail.mesh,id,finish(p.accent),true),
                (&self.ball,beacon,Material {emissive:bulb,..MATTE},false),
            ] {
                let model = desc.places.matrix("orrery", &model);
                meshes.push(MeshDraw {mesh,model,prev_model:model,material,casts_shadow,look:None,texture:None});
            }
        } else { self.orrery=None; }
        if let Some(p) = desc.producers.iter().find_map(|p| if let Producer::Flora(p) = p { Some(p) } else { None }) {
            let flower = self.flora.get_or_insert_with(|| super::flora::Flower::new(device));
            let energy = flower.update(queue, encoder, p, time, desc.loop_period);
            let mut vein = [0.;3];
            let mut heart = [0.;3];
            if let Some(spot) = lights.get_mut(desc.places.hero("flora")) {
                spot.intensity *= 0.62 + 0.7*energy;
                vein = spot.color.map(|c| c*p.glow);
                heart = spot.color.map(|c| c*spot.intensity*0.64);
            }
            let v = 0.085 + p.silver*0.79;
            let id = super::camera::IDENTITY;
            let pearl = mul(&translation([0.,0.94,0.]), &scale([0.092;3]));
            for (mesh,model,material,casts_shadow) in [
                (&flower.blades.mesh,id, p.finish.on(Material {albedo:[v*0.87,v*0.94,v],metallic:1.,roughness:p.roughness,clearcoat:0.38,emissive:vein,..MATTE}),true),
                (&flower.filaments.mesh,id, Material {albedo:[0.68,0.52,0.41],metallic:1.,roughness:0.16,emissive:vein,..MATTE},true),
                (&flower.pollen.mesh,id, Material {albedo:[0.92,0.95,1.],metallic:1.,roughness:0.067,clearcoat:0.36,..MATTE},true),
                (&self.ball,pearl,Material {emissive:heart,..MATTE},false),
            ] {
                if mesh.index_count>0 {
                    let model = desc.places.matrix("flora", &model);
                    meshes.push(MeshDraw {mesh,model,prev_model:model,material,casts_shadow,look:None,texture:None});
                }
            }
        } else { self.flora=None; }
        if let Some(p) = desc.producers.iter().find_map(|p| if let Producer::Tectonic(p) = p { Some(p) } else { None }) {
            let engine = self.tectonic.get_or_insert_with(Default::default);
            let (slabs, needles, opening, yaw, previous) = engine.update(device, queue, encoder, p, time, desc.loop_period);
            let mut emission = [0.;3];
            if let Some(spot) = lights.get_mut(desc.places.hero("tectonic")) {
                spot.intensity *= 0.16 + opening;
                emission = spot.color.map(|c| c*p.glow);
            }
            let model = desc.places.matrix("tectonic", &rotation_y(yaw));
            let prev_model = desc.places.matrix("tectonic", &rotation_y(previous));
            for (mesh, material) in [
                (slabs, p.finish.on(Material { albedo:[0.068,0.079,0.098], metallic:0.82, roughness:0.26, clearcoat:0.24, emissive:emission, ..MATTE })),
                (needles, Material { albedo:[0.65,0.71,0.77], metallic:1., roughness:0.095, clearcoat:0.32, ..MATTE }),
            ] {
                if mesh.index_count > 0 {
                    meshes.push(MeshDraw {mesh,model,prev_model,material,casts_shadow:true,look:None,texture:None});
                }
            }
        } else { self.tectonic = None; }
        if let Some(p) = desc.producers.iter().find_map(|p| if let Producer::Loom(p) = p { Some(p) } else { None }) {
            let loom = self.loom.get_or_insert_with(|| super::loom::Loom::new(device));
            let (lamp, aim) = loom.update(queue, encoder, p, time, desc.loop_period);
            let hero = desc.places.hero("loom");
            if let Some(spot) = lights.get_mut(hero) {
                spot.position = desc.places.point("loom", lamp);
                spot.target = desc.places.point("loom", aim);
            }
            let id = super::camera::IDENTITY;
            let bulb = mul(&translation(lamp), &scale([0.078; 3]));
            for (mesh,model,material,casts_shadow) in [
                (&loom.strings.mesh,id, p.finish.on(Material { albedo:[0.74,0.81,0.9], metallic:1., roughness:0.1, clearcoat:0.35, emissive:[p.glow;3], ..MATTE }),true),
                (&loom.brass.mesh,id, Material { albedo:[0.94,0.52,0.18], metallic:1., roughness:0.19, clearcoat:0.17, ..MATTE },true),
                (&self.ball,bulb, Material { emissive:p.color.map(|c| c * lights.get(hero).map_or(0.,|l|l.intensity)*0.18), ..MATTE },false),
            ] {
                let model = desc.places.matrix("loom", &model);
                meshes.push(MeshDraw {mesh,model,prev_model:model,material,casts_shadow,look:None,texture:None});
            }
        } else { self.loom = None; }
        // Volumetric Nodes: the field's meshes, and its camera when it spins about X or Z.
        let mut nodes_camera = None;
        if let Some(p) = desc.producers.iter().find_map(|p| if let Producer::Nodes(p) = p { Some(p) } else { None }) {
            let engine = self.nodes.get_or_insert_with(|| super::nodes::Engine::new(device));
            let eye = loop_camera(desc.camera, desc.motion, desc.loop_camera, time, desc.loop_period).position;
            if let Some((position, roll)) = engine.update(device, queue, encoder, p, time, desc.loop_period, eye) {
                nodes_camera = Some(Camera { position, target: [0.0; 3], roll, ..desc.camera });
            }
            meshes.extend(engine.draws(p));
        } else {
            self.nodes = None;
        }
        // Map Blocks: the camera and key are solved from the wall itself.
        let mut blocks_camera = None;
        let mut blocks_alpha = false;
        if let Some(p) = desc.producers.iter().find_map(|p| if let Producer::Blocks(p) = p { Some(p) } else { None }) {
            let aspect = self.forge.display_aspect.unwrap_or(self.width as f32 / self.height.max(1) as f32);
            let engine = self.blocks.get_or_insert_with(|| super::blocks::Engine::new(device));
            engine.update(device, queue, encoder, p, time, aspect, desc.loop_period);
            blocks_camera = Some(p.camera(aspect));
            blocks_alpha = p.room == super::blocks::Room::Alpha;
            let unit = engine.topology.as_ref().map_or(0.5, |t| t.unit);
            lights = p.lighting_rig(aspect, engine.last_open, unit);
            meshes.extend(engine.draws(p, self.reveal.as_ref()));
        } else {
            self.blocks = None;
        }
        let mut interactive_camera = None;
        // The flat effects' projector: its light index this frame.
        let mut flat_light: Option<usize> = None;
        if let Some(p) = desc.producers.iter().find_map(|p| if let Producer::Interactive(p) = p { Some(p) } else { None }) {
            let aspect = self.forge.display_aspect.unwrap_or(self.width as f32 / self.height.max(1) as f32);
            let mut p = p.at_aspect(aspect);
            p.time = time;
            self.interactive.get_or_insert_with(|| super::interactive_stage::Engine::new(device)).update(device, queue, encoder, &p, time);
            let engine = self.interactive.as_ref().expect("interactive engine");
            interactive_camera = Some(p.camera());
            lights = p.rig();
            if self.interactive_flat.is_some() && p.flat_light > 0.0 && lights.len() < super::MAX_LIGHTS {
                flat_light = Some(lights.len());
                lights.push(p.flat_projector());
            }
            meshes.extend(engine.draws(&p));
        } else {
            self.interactive = None;
        }
        if let Some(p) = desc.producers.iter().find_map(|p| if let Producer::Goo(p) = p { Some(p) } else { None }) {
            let has_picture = self.goo_frame.is_some();
            self.goo.get_or_insert_with(|| super::goo::Engine::new(device, &self.forge.lit_layout)).update(queue, encoder, p, time, has_picture);
        } else {
            self.goo = None;
        }
        if let Some(p) = desc.producers.iter().find_map(|p| if let Producer::Planet(p) = p { Some(p) } else { None }) {
            self.planet.get_or_insert_with(|| super::planet::Engine::new(device, queue)).update(queue, p, time, desc.loop_period);
        } else {
            self.planet = None;
        }
        if let Some(p) = desc.producers.iter().find_map(|p| if let Producer::SmokeVolume(p) = p { Some(p) } else { None }) {
            self.smoke_volume.get_or_insert_with(|| super::smoke_volume::Engine::new(device, &self.forge.lit_layout)).update(device, queue, p, time);
        } else {
            self.smoke_volume = None;
        }
        // The data room's bars: dark bodies, glowing caps.
        if let (Some(room), Some((body, glow))) = (
            self.room.as_ref(),
            desc.producers.iter().find_map(|p| if let Producer::Room { body, glow, .. } = p { Some((*body, *glow)) } else { None }),
        ) {
            let id = super::camera::IDENTITY;
            meshes.push(MeshDraw { mesh: &room.bodies, model: id, prev_model: id, material: Material { emissive: [glow; 3], ..body }, casts_shadow: true, look: None, texture: None });
            meshes.push(MeshDraw {
                mesh: &room.caps,
                model: id,
                prev_model: id,
                material: Material { albedo: [0.0; 3], roughness: 0.4, metallic: 0.0, emissive: [glow; 3], clearcoat: 0.0, fade: 0.0, finish: MaterialFinish::NONE },
                casts_shadow: false,
                look: None,
                texture: None,
            });
        }
        let mut mercurial_camera = None;
        if let Some(settings) = desc.producers.iter().find_map(|p| match p { Producer::Mercurial(s) => Some(s), _ => None }) {
            let aspect = self.forge.display_aspect.unwrap_or(self.width as f32 / self.height.max(1) as f32);
            if self.mercurial.as_ref().is_none_or(|(s, _)| *s != settings.seed) {
                self.mercurial = Some((settings.seed, super::mercurial::MercurialRuntime::new(device, settings.seed)));
            }
            if let Some((_, rt)) = self.mercurial.as_mut() {
                let view = rt.update(queue, encoder, settings, desc.camera, time, aspect, desc.loop_period);
                if let Some((swarm, _)) = self.swarm.as_mut() {
                    swarm.wake = rt.wake(settings, desc.loop_period);
                    swarm.advance = rt.advance;
                    let [bass, kick, mid, high] = rt.bands();
                    swarm.flow *= 1. + bass * 1.2 + high;
                    swarm.current = [settings.turbulence * (0.35 + kick * 1.5 + mid), settings.noise_scale, settings.scale_variety, swarm.current[3]];
                    if settings.nodes >= 1. && settings.electric > 0. && self.sculpture.is_none() {
                        let link = swarm.links.get_or_insert_with(|| super::mercurial_links::Links::new(device, &swarm._particles));
                        link.update(queue, if settings.stage_camera { desc.camera } else { view }, settings, rt.bands(), swarm.count);
                    } else {
                        swarm.links = None;
                    }
                    swarm.update(queue, time);
                }
                rt.illuminate(settings, &mut lights);
                if !settings.stage_camera { mercurial_camera = Some(view); }
            }
            if let Some((_, rt)) = self.mercurial.as_ref() {
                if let Some(link) = self.swarm.as_ref().and_then(|(sw,_)| sw.links.as_ref()) {
                    let id = super::camera::IDENTITY;
                    let [_, kick, _, high] = rt.bands();
                    let look = ModelLook { mode:44, p:[settings.electric, kick, high, time], ..Default::default() };
                    meshes.push(MeshDraw { mesh:&link.mesh, model:id, prev_model:id, material:MATTE, casts_shadow:false, look:Some(look), texture:None });
                }
                for (mesh, model, material, casts_shadow, look) in rt.draws(settings) {
                    meshes.push(MeshDraw { mesh, model, prev_model: model, material, casts_shadow, look, texture: None });
                }
            }
        } else {
            self.mercurial = None;
        }
        // Splat files read on a worker; registered clouds draw.
        for producer in &desc.producers {
            if let Producer::Splat { id, path, max, .. } = producer
                && !path.is_empty()
            {
                let key = if id.is_empty() { path.clone() } else { id.clone() };
                let load = self.splat_loads.entry(key.clone()).or_insert_with(|| SplatLoad::start(path.clone(), *max as usize));
                if load.path != *path {
                    // A new file: the old cloud keeps drawing until it is read.
                    *load = SplatLoad::start(path.clone(), *max as usize);
                } else if load.ready().is_ok() && !load.serves(*max as usize) {
                    // A new Point Density: read again at it; the cloud drawing
                    // now keeps drawing until that read is on the GPU.
                    *load = SplatLoad::start(path.clone(), *max as usize);
                    self.splat_cloud_paths.remove(&key);
                }
                let current = self.splat_clouds.contains_key(&key) && self.splat_cloud_paths.get(&key) == Some(path);
                if !current {
                    match load.ready() {
                        Ok(Some(cloud)) => {
                            self.splat_clouds.insert(key.clone(), SplatCloud::new(device, &cloud));
                            self.splat_cloud_paths.insert(key.clone(), path.clone());
                            self.splat_state.remove(&key);
                        }
                        Ok(None) => {}
                        Err(err) => {
                            self.splat_error = Some(err);
                            // Try again shortly (a path granted later, a file still being written).
                            if load.started.elapsed() > std::time::Duration::from_secs(2) {
                                *load = SplatLoad::start(path.clone(), *max as usize);
                            }
                        }
                    }
                }
            }
        }
        const SPORES: &str = "builtin:thermocline";
        if desc.producers.iter().any(|p| matches!(p, Producer::Splat { id, path, .. } if id == SPORES && path.is_empty())) {
            if !self.splat_clouds.contains_key(SPORES) {
                self.splat_clouds.insert(SPORES.to_string(), SplatCloud::new(device, &GaussianCloud::thermocline()));
            }
            if let Some(cloud) = self.splat_clouds.get_mut(SPORES) {
                cloud.passage = self.mercurial.as_ref().map(|(_, rt)| rt.splat_travel());
            }
        } else {
            self.splat_clouds.remove(SPORES);
            self.splat_state.remove(SPORES);
        }
        let mut splats = Vec::new();
        for producer in &desc.producers {
            let Producer::Splat { id, path, transform, look, impulse, impulse_age, origin, brush, fit_box, fx, classic, point_scale, .. } = producer else { continue };
            let key = if id.is_empty() { path } else { id };
            let Some(cloud) = self.splat_clouds.get(key) else { continue };
            // `fit: "box"`: the transform places the point graph's framing (splatForge.ts).
            let model = if *fit_box { mul(&transform.at(time), &cloud.box_fit) } else { transform.at(time) };
            let state = self.splat_state.entry(key.clone()).or_insert(SplatState { fx: Default::default(), edge: ImpulseEdge::default(), kick: Kick { age: 1e3, ..Default::default() }, brush: Brush::default(), model, time });
            let dt = if time > state.time { (time - state.time).min(0.1) } else { 1.0 / 60.0 };
            state.kick.age += dt.max(0.0);
            let mut beat = false;
            if let Some(age) = impulse_age {
                beat = *age < state.kick.age;
                state.kick = Kick { age: *age, amount: *impulse, origin: *origin };
            } else if state.edge.kicks(*impulse) {
                beat = true;
                state.kick = Kick { age: 0.0, amount: *impulse, origin: *origin };
            }
            state.brush.step(brush.map(|b| brush_in_cloud(&model, b)), beat, look.bar, dt);
            let prev_model = if self.prev.is_some() { state.model } else { model };
            state.fx.step(fx, time, dt);
            let fx_now = [fx.kind as u32 as f32, state.fx.x, state.fx.prev, fx.shape];
            // Point sizes are the point graph's pixels of the layer's own output.
            let px_scale = self.forge.targets.width as f32 / self.width.max(1) as f32;
            splats.push(SplatDraw { cloud, fx: fx_now, classic: classic.as_deref(), point_scale: *point_scale, px_scale, model, prev_model, look: *look, kick: state.kick, brush: state.brush, time, dt });
            state.model = model;
            state.time = time;
        }
        if let Some(scene_finish) = desc.finish {
            for draw in meshes.iter_mut().filter(|d| d.material.finish.is_none() &&
                (d.material.metallic >= 0.5 || (scene_finish.coating[0] > 0. && d.material.fade == 0.
                    && d.material.emissive == [0.; 3] && d.look.is_none()))) {
                draw.material.finish = scene_finish;
            }
        }
        // The shared fluid: the scene's own stirs, then lamps and meshes that moved.
        let frame_dt = time - self.prev_time;
        {
            let lamps: Vec<[f32; 3]> = lights.iter().map(|l| l.position).collect();
            let dt = frame_dt;
            let fresh = self.prev.is_none() || dt <= 0.0 || dt > 0.25;
            let moved_lamps: Vec<_> = if fresh { Vec::new() } else { lamps.iter().zip(&self.prev_lamps).map(|(a, b)| (*a, *b)).collect() };
            let moved_meshes: Vec<_> = if fresh { Vec::new() } else {
                meshes.iter().filter(|d| d.model != d.prev_model).map(|d| ([d.model[3][0], d.model[3][1], d.model[3][2]], [d.prev_model[3][0], d.prev_model[3][1], d.prev_model[3][2]])).collect()
            };
            let mut impulses = desc.impulses.clone();
            impulses.extend(super::fluid::motion_impulses(&moved_lamps, &moved_meshes, dt));
            self.forge.set_fluid_impulses(queue, &impulses);
            self.prev_lamps = lamps;
            self.prev_time = time;
        }
        let mut camera = blocks_camera.or(interactive_camera).or(mercurial_camera).or(creative_camera).or(nodes_camera).unwrap_or_else(|| loop_camera(desc.camera, desc.motion, desc.loop_camera, time, desc.loop_period));
        if let Some(rig) = desc.rig.as_ref().filter(|_| blocks_camera.is_none() && interactive_camera.is_none() && mercurial_camera.is_none() && creative_camera.is_none() && nodes_camera.is_none() && (desc.loop_period <= 0.0 || desc.loop_camera == LoopCamera::Scene)) {
            let lamps: Vec<[f32; 3]> = lights.iter().map(|l| l.position).collect();
            let dt = if self.prev.is_some() { frame_dt } else { 0.0 };
            camera = rig.apply(camera, time, &lamps, &mut self.rig_focus, dt, desc.loop_period);
        }
        // Rack focus: the focus distance eases to a new mark over `rackTime`
        // seconds (in log distance, as a focus puller's ring turns), so a
        // jumped slider or a cut between saved focus marks pulls instead of
        // popping. TAA history holds depth, not focus, so the pull stays clean.
        if desc.optics.rack_time > 0.0 {
            let target = camera.focus_distance.max(0.05);
            let eased = match self.rack_focus {
                Some(held) if self.prev.is_some() && (0.0..0.5).contains(&frame_dt) => {
                    let k = 1.0 - (-4.0 * frame_dt / desc.optics.rack_time).exp();
                    (held.ln() + (target.ln() - held.ln()) * k).exp()
                }
                _ => target,
            };
            self.rack_focus = Some(eased);
            camera.focus_distance = eased;
        } else {
            self.rack_focus = None;
        }
        let prev_camera = self.prev.as_ref().map_or(camera, |(camera, _)| *camera);
        // Reusable GPU particle systems (up to 4 per scene, with Stage placement & fluid coupling).
        let particle_specs: Vec<&super::particles::ParticleSpec> = desc
            .producers
            .iter()
            .filter_map(|p| match p {
                Producer::ParticleSystem(spec) => Some(spec.as_ref()),
                _ => None,
            })
            .take(4)
            .collect();
        self.particle_systems.truncate(particle_specs.len());
        let has_fluid = self.forge.fluid_field().is_some();
        for (i, spec) in particle_specs.iter().enumerate() {
            let fits = self.particle_systems.get(i).is_some_and(|s| s.matches_pool(spec));
            if !fits {
                let fresh = super::particles::ParticleSystem::new(device, self.forge.particle_pass(), spec);
                if i < self.particle_systems.len() {
                    self.particle_systems[i] = fresh;
                } else {
                    self.particle_systems.push(fresh);
                }
            }
            let model = desc.places.instance("particleSystem", i);
            self.particle_systems[i].update(queue, spec, model, time, has_fluid, desc.loop_period);
        }
        let field_descs = desc.field_descs();
        let picture = self.field_frame.as_ref().map(|(view, rect)| (view, *rect));
        self.fields.update(device, queue, encoder, self.forge.field_pass(), &field_descs, time, desc.loop_period, picture);
        // A lyric line as particles (the Swarm look): built once per line and
        // grain count, moved and coloured each frame.
        let swarm_spec = desc.producers.iter().find_map(|p| if let Producer::Creative(c) = p { c.swarm.clone().map(|s| (s, (**c).clone())) } else { None });
        match swarm_spec {
            Some((sw, spec)) => {
                let aspect = self.forge.display_aspect.unwrap_or(self.width as f32 / self.height.max(1) as f32);
                let spec = super::creative3d::Spec { aspect, ..spec };
                let alpha = super::creative3d::cached_mask(&sw.key, sw.mask.as_ref());
                let words = super::creative3d::cached_mask(&format!("{}:w", sw.key), sw.words.as_ref());
                let build = format!("{}#{}#{}#{}", sw.key, sw.count, sw.size, sw.preformed);
                if self.lyric_field.as_ref().is_none_or(|(key, _)| *key != build) {
                    if let (Some(alpha), Some(words)) = (alpha, words) {
                        let init = super::creative3d::swarm_points(&alpha, &words, &spec, sw.count as usize, sw.key.len() as u64 * 0x9e37_79b9 + 7);
                        let n = init.pos.len() as u32;
                        if n > 0 {
                            let fspec = super::particle_field::FieldSpec {
                                count: n,
                                splat: 0..n,
                                volume_center: [0.0, super::creative3d::SURFACE_Y, 0.0],
                                volume_half: aspect * super::creative3d::SURFACE_H * 0.62,
                                volume_res: 96,
                                density: 0.012,
                                extinction: 3.0,
                                occlusion: 0.6,
                                curl: [0.35, 0.9, 0.12, 0.35],
                                drift: [0.0, 0.05, 0.0, 1.2],
                                target: [1.0, sw.seek, sw.morph, sw.spread],
                                target2: [sw.damping, 0.0, 0.0, 0.0],
                                phys: [0.0, -10.0, 0.0, 0.08],
                                palette: [[0.5, 0.5, 0.5, 0.0], [0.0; 4], [0.0, 0.0, 0.0, 1.0], [0.0; 4]],
                                look: [0.08, 0.6, 1.0, 0.4],
                                look2: [0.85, 0.05, 1.0, 0.7],
                                look3: [0.4, 0.4, sw.glow, 0.0],
                                ..Default::default()
                            };
                            self.lyric_field = Some((build, super::particle_field::ParticleField::new(device, queue, self.forge.field_pass(), fspec, init)));
                        }
                    }
                }
                if let Some((_, field)) = self.lyric_field.as_mut() {
                    field.spec.target = [1.0, sw.seek, sw.morph, sw.spread];
                    // Held to be read: the flow stills and the springs settle without ringing.
                    field.spec.target2[0] = sw.damping;
                    field.spec.curl[0] = 0.35 * (1.0 - sw.hold);
                    field.spec.drift[3] = 1.2 * (1.0 - sw.hold);
                    field.spec.look3[2] = sw.glow;
                    // The grains' colour from the palette (flat: a), not the one baked in at build.
                    field.spec.palette[0] = [sw.color[0], sw.color[1], sw.color[2], 0.0];
                    field.spec.palette[2][3] = 0.0;
                    // The music moves the grains only while they are free, never while the line is read.
                    field.spec.motion = if sw.hold > 0.5 { Default::default() } else { spec.motion };
                    let [sx, sy] = [(sw.shock[0] - 0.5) * aspect * super::creative3d::SURFACE_H, super::creative3d::SURFACE_Y + (0.5 - sw.shock[1]) * super::creative3d::SURFACE_H];
                    field.spec.shock_origin = [sx, sy, 0.0];
                    field.update(queue, frame_dt.clamp(0.0, 0.1));
                }
            }
            None => self.lyric_field = None,
        }
        let scene = ForgeScene {
            camera,
            prev_camera,
            lights,
            fog: desc.fog,
            optics: desc.optics,
            ambient: desc.ambient,
            meshes,
            particles: self.creative_sparks.as_ref().and_then(|s| s.drawn()),
            swarm: self.sculpture.as_ref().map(|(swarm, _, _)| swarm).or(self.swarm.as_ref().map(|(swarm, _)| swarm)),
            particle_systems: self.particle_systems.iter().collect(),
            splats,
            fields: self.fields.fields().chain(self.lyric_field.as_ref().map(|(_, f)| f)).collect(),
            time,
        };
        {
            self.forge.plume = desc.smoke;
            self.forge.loop_period = desc.loop_period;
            let mut gobos: Vec<_> = self.gobo_frames.iter().map(|(light, view, rect, strength)| (*light, view, *rect, *strength)).collect();
            // The Interactive stage's flat effects: a projector at the eye
            // whose frustum is the camera's, so each effect lands on the
            // surface seen under it, lit like any light.
            self.forge.projector_frusta = [None; super::MAX_LIGHTS];
            if let (Some(index), Some(view)) = (flat_light, self.interactive_flat.as_ref()) {
                let aspect = self.forge.display_aspect.unwrap_or(self.width as f32 / self.height.max(1) as f32);
                self.forge.projector_frusta[index] = Some(scene.camera.view_projection(aspect));
                gobos.insert(0, (index, view, [0.0, 0.0, 1.0, 1.0], 1.0));
            }
            self.forge.set_gobos(device, encoder, &gobos);
            if !desc.proc_gobos.is_empty() {
                self.forge.set_procedural_gobos(device, encoder, &desc.proc_gobos, time);
            }
            self.forge.spot_fixtures = [super::ies_profiles::SpotFixture::default(); super::MAX_LIGHTS];
            for (dst, src) in self.forge.spot_fixtures.iter_mut().zip(desc.spot_fixtures.iter()) {
                *dst = *src;
            }
            self.forge.area_lights = desc.area_lights.clone();
            self.forge.hrc_params = desc.hrc;
            self.forge.sssss_params = desc.sssss;
            self.forge.skydome_params = desc.skydome;
            self.forge.fur_spec = desc.fur;
            self.forge.fur_target = fur_target;
            self.forge.art_medium_params = desc.art_medium;
            self.forge.painterly_spec = desc.painterly_splats;
            self.forge.nrc_params = desc.nrc;
            // Caustics: the shadowed spots whose cone holds glass in view.
            let (mode, strength) = desc.caustics;
            let volumes: Vec<&super::sdf_volume::SdfVolume> = match (&self.matter, mode) {
                (Some(matter), m) if m != super::caustics::CausticMode::Off => matter.drawn_volumes(),
                _ => Vec::new(),
            };
            let aspect = self.forge.display_aspect.unwrap_or(self.width as f32 / self.height.max(1) as f32);
            let camera_vp = scene.camera.view_projection(aspect);
            let shadow_layers = self.forge.assign_shadows(&scene.lights, &scene.camera, aspect);
            let mut spots = Vec::new();
            self.forge.caustic_lights = [0.0; super::MAX_LIGHTS];
            for (i, light) in scene.lights.iter().take(super::MAX_LIGHTS).enumerate() {
                let Some(layer) = shadow_layers[i] else {
                    continue;
                };
                let vp = light.view_projection();
                if volumes.iter().filter_map(|v| v.bounds()).any(|(lo, hi)| super::caustics::box_in_view(lo, hi, &vp, &camera_vp)) {
                    spots.push(super::caustics::CausticSpot { layer, view_proj: vp, position: light.position });
                    self.forge.caustic_lights[i] = strength;
                }
            }
            if mode == super::caustics::CausticMode::Off || self.matter.is_none() {
                self.forge.caustics = None;
            } else if !spots.is_empty() && self.forge.caustics.is_none()
                && let Some(matter) = &self.matter
            {
                let grid = if mode == super::caustics::CausticMode::Floor {
                    super::caustics::MAP_BALANCED
                } else {
                    super::caustics::MAP
                };
                self.forge.caustics = Some(super::caustics::Caustics::with_grid(
                    device,
                    matter.volume_layout(),
                    self.forge.targets.width.max(1),
                    self.forge.targets.height.max(1),
                    grid,
                ));
            }
            let prepared = self.forge.prepare(device, queue, &scene);
            if let Some(caustics) = &self.forge.caustics {
                caustics.encode(device, queue, encoder, self.forge.frame_buffer(), &spots, &volumes, mode, desc.fog.ground);
            }
            match self.matter.as_mut() {
                Some(matter) => {
                    let aspect = self.forge.display_aspect.unwrap_or(self.width as f32 / self.height.max(1) as f32);
                    matter.encode_surfaces(device, queue, encoder, &self.forge, &prepared, &scene.lights, &camera, self.forge.targets.height, aspect)
                }
                None => self.forge.encode_surfaces(encoder, &prepared),
            }
            if let Some(stage) = self.interactive.as_ref() {
                stage.encode_glass(device, queue, encoder, &self.forge, &prepared);
            }
            if let Some(planet) = self.planet.as_mut() {
                planet.encode(device, encoder, &self.forge.targets, self.forge.frame_buffer());
            }
            if let Some(smoke) = self.smoke_volume.as_mut() {
                smoke.encode(device, encoder, &self.forge.targets, &prepared.lit_group);
            }
            if let Some(goo) = self.goo.as_mut() {
                let focal_px = self.forge.targets.height as f32 * 0.5 / (scene.camera.fov_y(aspect) * 0.5).tan();
                goo.encode(device, queue, encoder, &self.forge.targets, &prepared.lit_group, self.goo_frame.as_ref(), camera_vp, focal_px, scene.camera.position);
            }
            if scene.optics.taa || scene.optics.render_scale < 0.999 || scene.optics.shutter > 0.0 {
                self.forge.geometry.snapshot(device, encoder, &scene.meshes);
            }
            if self.stages >= 2 {
                self.forge.encode_fog(device, encoder, &prepared);
            }
            if !desc.beams.is_empty() {
                let pass = self.beam_pass.get_or_insert_with(|| super::beams::BeamPass::new(device));
                pass.encode(device, queue, encoder, &self.forge, &desc.beams);
            }
        }
        for ps in &mut self.particle_systems {
            ps.mark_initialized();
        }
        if self.stages >= 3 {
            let (w, h, format) = (self.width, self.height, self.format);
            let has_post = desc.post.is_some();
            if has_post {
                if self.post.as_ref().is_none_or(|c| !c.matches(w, h, format)) {
                    self.post = Some(super::apparition::post::PostChain::new(device, w, h, format));
                }
            } else {
                self.post = None;
            }
            {
                let scene_target = match self.post.as_ref() {
                    Some(chain) => chain.scene_view(),
                    None => output,
                };
                self.forge.encode_optics(device, encoder, scene_target);
                // When an Ink World acts as the 3D scene's live backdrop, key out empty
                // depth pixels and draw the illustrated Ink World underneath before 2D Post FX.
                if let Some(ink_spec) = &desc.ink {
                    if self.cutout.as_ref().is_none_or(|c| !c.matches(format)) {
                        self.cutout = Some(super::blocks::Cutout::new(device, format));
                    }
                    if let Some(cutout) = self.cutout.as_ref() {
                        cutout.encode(device, encoder, &self.forge.targets.depth.1, scene_target);
                    }
                    let aspect = self.forge.display_aspect.unwrap_or(w as f32 / h.max(1) as f32);
                    let press = self.ink.get_or_insert_with(|| super::ink::Press::new(device, w, h, format));
                    let needs_tex = self.ink_backdrop.as_ref().is_none_or(|(_, _, bw, bh, bf)| *bw != w || *bh != h || *bf != format);
                    if needs_tex {
                        let tex = device.create_texture(&wgpu::TextureDescriptor {
                            label: Some("Forge Ink Backdrop"),
                            size: wgpu::Extent3d { width: w.max(1), height: h.max(1), depth_or_array_layers: 1 },
                            mip_level_count: 1,
                            sample_count: 1,
                            dimension: wgpu::TextureDimension::D2,
                            format,
                            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
                            view_formats: &[],
                        });
                        let view = tex.create_view(&Default::default());
                        self.ink_backdrop = Some((tex, view, w, h, format));
                    }
                    if let Some((_, backdrop_view, _, _, _)) = self.ink_backdrop.as_ref() {
                        press.render(device, queue, encoder, ink_spec, time, aspect, backdrop_view);
                        if self.underlay.as_ref().is_none_or(|u| !u.matches(format)) {
                            self.underlay = Some(super::underlay::Underlay::new(device, format));
                        }
                        if let Some(underlay) = self.underlay.as_ref() {
                            underlay.draw(device, queue, encoder, scene_target, backdrop_view, super::underlay::UnderlaySettings { opacity: 1.0, mirror: false });
                        }
                    }
                }
            }
            if let (Some(spec), Some(chain)) = (desc.post.as_ref(), self.post.as_mut()) {
                if let Some(shape) = desc.audio_shape.as_deref() {
                    chain.upload_audio(queue, shape);
                }
                let beat = desc.producers.iter().find_map(|p| if let Producer::Apparition(a) = p { Some(a.audio[1][2]) } else { None }).unwrap_or(0.);
                chain.encode(device, queue, encoder, spec, time, beat, self.post_picture.as_ref(), output);
            }
            if (blocks_alpha || desc.optics.cutout) && desc.ink.is_none() {
                if self.cutout.as_ref().is_none_or(|c| !c.matches(format)) {
                    self.cutout = Some(super::blocks::Cutout::new(device, format));
                }
                if let Some(cutout) = self.cutout.as_ref() {
                    cutout.encode(device, encoder, &self.forge.targets.depth.1, output);
                }
            }
        }
        self.prev = Some((camera, models));
        crate::pass_timing::record_forge_telemetry(crate::pass_timing::ForgeTelemetry {
            render_width: self.forge.targets.width,
            render_height: self.forge.targets.height,
            output_width: self.width,
            output_height: self.height,
            glass_tier: self.glass_budget.label().to_string(),
            glass_auto: self.glass_budget.is_auto(),
            memory_mb: self.memory_bytes() as f32 / (1024.0 * 1024.0),
        });
    }

    pub(crate) fn memory_bytes(&self) -> u64 {
        let mut total = self.forge.memory_bytes() + self.ink.as_ref().map_or(0, |p| p.bytes());
        if let Some(m) = &self.matter { total += m.memory_bytes(); }
        if let Some(p) = &self.post { total += p.memory_bytes(); }
        if let Some(r) = &self.runoff { total += r.memory_bytes(); }
        for mesh in self.meshes.values() { total += mesh.memory_bytes(); }
        for depth in self.depths.values() { total += depth.mesh.memory_bytes(); }
        for cloth in &self.cloths { total += cloth.mesh.memory_bytes(); }
        for ps in &self.particle_systems { total += ps.memory_bytes(); }
        total += self.fields.memory_bytes();
        if let Some((_, m)) = &self.mercurial { total += m.memory_bytes(); }
        // The swarm counts its links too.
        if let Some((swarm, _)) = &self.swarm { total += swarm.memory_bytes(); }
        if let Some((swarm, _, _)) = &self.sculpture { total += swarm.memory_bytes(); }
        for cloud in self.splat_clouds.values() { total += cloud.memory_bytes(); }
        for deformed in self.deformed.values().flatten() { total += deformed.memory_bytes(); }
        if let Some(s) = &self.supersample { total += s.memory_bytes(); }
        if let Some((_, field)) = &self.lyric_field { total += field.memory_bytes(); }
        total += self.cube.memory_bytes() + self.ball.memory_bytes();
        total
    }
}

/// A rise this far above the lowest value since the drive last fell fires a kick.
const KICK_RISE: f32 = 0.25;
/// After a kick the drive must fall this far below its peak to re-arm.
const KICK_REARM: f32 = 0.1;

/// The Touch Stage's shatter brush on a splat producer: `brush` is
/// `[x, y, z, radius]` in world metres while the Pencil is down, with
/// `brushAmount` (default 1) for how hard it breaks.
fn shatter_brush(v: &Value) -> Option<([f32; 3], f32, f32)> {
    let b = v.get("brush")?.as_array()?;
    let n = |k: usize| b.get(k).and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite());
    let amount = v.get("brushAmount").and_then(Value::as_f64).map_or(1.0, |a| a as f32);
    let amount = if amount.is_finite() { amount.clamp(0.0, 2.0) } else { 1.0 };
    let at = [n(0)?.clamp(-1e3, 1e3), n(1)?.clamp(-1e3, 1e3), n(2)?.clamp(-1e3, 1e3)];
    (amount > 0.0).then_some((at, n(3)?.clamp(0.01, 10.0), amount))
}

/// A world-space brush in a cloud's own units (its model's inverse; the
/// radius by the model's mean scale).
fn brush_in_cloud(model: &Mat4, (at, radius, amount): ([f32; 3], f32, f32)) -> ([f32; 3], f32, f32) {
    let local = transform_point(&inverse(model), at);
    let w = if local[3].abs() > 1e-6 { local[3] } else { 1.0 };
    let len = |c: usize| (model[c][0].powi(2) + model[c][1].powi(2) + model[c][2].powi(2)).sqrt();
    let scale = ((len(0) + len(1) + len(2)) / 3.0).max(1e-4);
    ([local[0] / w, local[1] / w, local[2] / w], radius / scale, amount)
}

/// Edge detection on a driven `impulse` (a bass envelope, a beat pulse, a
/// smoothed stem): one kick per rise of `KICK_RISE`, however many frames the
/// climb takes; then held until the value falls `KICK_REARM` from its peak.
#[derive(Clone, Copy, Debug, Default)]
struct ImpulseEdge {
    /// Armed: the lowest value seen. Held: the highest since the kick.
    level: f32,
    held: bool,
}

impl ImpulseEdge {
    fn kicks(&mut self, impulse: f32) -> bool {
        if self.held {
            if impulse < self.level - KICK_REARM {
                *self = Self { level: impulse, held: false };
            } else {
                self.level = self.level.max(impulse);
            }
            return false;
        }
        if impulse - self.level > KICK_RISE {
            *self = Self { level: impulse, held: true };
            return true;
        }
        self.level = self.level.min(impulse);
        false
    }
}

/// A splat producer's beat and motion state between frames.
#[derive(Clone, Copy, Debug)]
struct SplatState {
    fx: super::splat_fx::FxState,
    edge: ImpulseEdge,
    kick: Kick,
    brush: Brush,
    model: Mat4,
    time: f32,
}

/// `nativeGraphBufferSafeId` (nativeRendererSync.ts): each run of other
/// characters becomes one `_`, at most 160 characters.
pub(crate) fn graph_buffer_safe_id(value: &str) -> String {
    let value = if value.is_empty() { "source" } else { value };
    let mut out = String::new();
    let mut in_run = false;
    for c in value.chars() {
        if c.is_ascii_alphanumeric() || matches!(c, ':' | '_' | '-') {
            out.push(c);
            in_run = false;
        } else if !in_run {
            out.push('_');
            in_run = true;
        }
    }
    out.chars().take(160).collect()
}

impl crate::App {
    /// `forge_splat_preload { layer_id, path, max }`: read a Splat layer's
    /// file for Apparition before the layer switches to it (the app keeps
    /// the point graph drawing until this reports ready). `remove: true`
    /// lets the read go (a finished cloud is still kept a while).
    pub(crate) fn apply_forge_splat_preload(&mut self, command: &Value) {
        let Some(layer_id) = command.get("layer_id").and_then(Value::as_str).filter(|s| !s.is_empty()) else { return };
        let path = command.get("path").and_then(Value::as_str).unwrap_or("");
        if command.get("remove").and_then(Value::as_bool) == Some(true) || path.is_empty() {
            self.forge_splat_preloads.remove(layer_id);
            return;
        }
        let max = command.get("max").and_then(Value::as_u64).unwrap_or(2_000_000).clamp(1, super::splat_4d::SPLAT_MAX as u64) as usize;
        let stale = self.forge_splat_preloads.get(layer_id).is_none_or(|load| load.path != path || load.ready().is_err() || !load.serves(max));
        if stale {
            self.forge_splat_preloads.insert(layer_id.to_string(), SplatLoad::start(path.to_string(), max));
        }
    }

    /// Frames each Forge layer has drawn, for the status: the app shows its
    /// start-up loader until a layer's first frame (`apparitionWarmup.ts`).
    pub(crate) fn forge_layer_frames(&self) -> std::collections::BTreeMap<String, u64> {
        self.forge_layers.iter().map(|(id, layer)| (id.clone(), layer.frames_drawn)).collect()
    }

    /// Each Splat layer's Apparition read, for the status: its Forge layer's
    /// once it has one, else the preload.
    pub(crate) fn forge_splat_loads(&self) -> std::collections::BTreeMap<String, Value> {
        let mut out = std::collections::BTreeMap::new();
        for (layer_id, load) in &self.forge_splat_preloads {
            out.insert(layer_id.clone(), load.status());
        }
        for (layer_id, layer) in &self.forge_layers {
            if let Some(status) = layer.splat_load_status() {
                out.insert(layer_id.clone(), status);
            }
        }
        out
    }

    /// Render a `forge` graph layer's description into its source frame.
    pub(crate) fn render_forge_layer(&mut self, graph_layer: &crate::NativeGraphLayer) {
        let source_id = graph_layer.source_id.clone();
        let slot = match self.assign_source_frame_slot(&source_id) {
            Ok(slot) => slot,
            Err(err) => {
                self.last_shader_error = Some(format!("forge layer `{}`: {err}", graph_layer.layer_id));
                return;
            }
        };
        let time = self.native_graph_time_seconds();
        let seq = self.native_frame_index();
        let Some(renderer) = self.renderer.as_ref() else { return };
        let (width, height) = renderer.generated_frame_size();
        let target = renderer.slots.ensure_generated(slot, width, height);
        let format = target.texture.format();
        let desc = ForgeSceneDesc::from_params(&graph_layer.params)
            .with_audio_shape(self.audio_visual.spectrum(), self.audio_visual.waveform())
            .with_master_audio([self.audio0, self.audio1, self.audio2]);
        // Data rooms are hard-edged boxes: draw them at 2x and average down,
        // when the doubled size fits the GPU.
        use super::supersample::Supersample;
        let limit = renderer.device.limits().max_texture_dimension_2d;
        let supersampled = desc.producers.iter().any(|p| matches!(p, Producer::Room { .. }))
            && target.width.max(target.height) * Supersample::FACTOR <= limit;
        let factor = if supersampled { Supersample::FACTOR } else { 1 };
        let (inner_w, inner_h) = (target.width * factor, target.height * factor);
        let layer = self
            .forge_layers
            .entry(graph_layer.layer_id.clone())
            .or_insert_with(|| ForgeLayer::new(&renderer.device, &renderer.queue, inner_w, inner_h, format));
        if (layer.width, layer.height, layer.format) != (inner_w, inner_h, format) {
            *layer = ForgeLayer::new(&renderer.device, &renderer.queue, inner_w, inner_h, format);
        }
        if supersampled {
            if layer.supersample.as_ref().is_none_or(|s| !s.matches(target.width, target.height, format)) {
                layer.supersample = Some(Supersample::new(&renderer.device, target.width, target.height, format));
            }
        } else {
            layer.supersample = None;
        }
        let quality = scene_params(&graph_layer.params).get("secondaryGlass").and_then(Value::as_str);
        let (_, last, _, _, sample, _) = renderer.gpu_timing_stats();
        layer.glass_budget.observe(quality, sample, last.max(renderer.frame_gpu_ms()), self.target_fps);
        layer.resolution.observe(sample, last.max(renderer.frame_gpu_ms()), self.target_fps);
        // The frame is stretched to the output: draw at the output's shape.
        let (out_w, out_h) = (renderer.config.width.max(1), renderer.config.height.max(1));
        layer.set_display_aspect(((target.width, target.height) != (out_w, out_h)).then_some(out_w as f32 / out_h as f32));
        let view = target.target_view("Forge Layer Output", 0);
        let mut encoder = renderer.device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some("Forge Layer") });
        // `GA_CORE_PASS_TIMING=1`: the layer's whole GPU span as one entry
        // (`forge-layer`), from a timestamp before its first pass to one
        // after its last. Off, this is one flag check.
        let span = crate::pass_timing::slot("forge-layer");
        if let Some((set, index)) = &span {
            layer.timing_stamp(&renderer.device, &mut encoder, set, Some(*index), None);
        }
        // Models the app loaded: their graph buffers (model3dNative.ts).
        for producer in &desc.producers {
            if let Producer::Model { source_id, .. } = producer {
                let safe = graph_buffer_safe_id(source_id);
                let buffers = &renderer.native_compute_graph_buffers;
                if let (Some(vertices), Some(indices)) =
                    (buffers.get(&format!("model3d:{safe}:mesh")), buffers.get(&format!("model3d:{safe}:indices")))
                {
                    // Read-only model buffers change only by upload: copy them only when one landed.
                    let read_only = |b: &crate::NativeComputeGraphGpuBuffer| matches!(b.kind, crate::NativeComputeBufferBindingKind::StorageRead);
                    let revision = (read_only(vertices) && read_only(indices))
                        .then(|| vertices.revision.wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ indices.revision);
                    layer.sync_model_revision(&renderer.device, &mut encoder, source_id, &vertices.buffer, vertices.byte_length, &indices.buffer, indices.byte_length, revision);
                } else if let Some(asset) = super::forge_models::get(source_id) {
                    // A model layer drawn by the Forge: its mesh came by `upload_forge_model`.
                    layer.set_model_asset(&renderer.device, source_id, &asset);
                }
            }
        }
        // A model drawn in its own look: its texture, uploaded by the app.
        layer.model_texture = desc.producers.iter().find_map(|p| match p {
            Producer::Model { source_id, look: Some(look), .. } if look.mode == 0 => Some(source_id.as_str()),
            _ => None,
        })
        .and_then(|id| self.source_frame_slots.get(&format!("{id}:model3d-texture")).copied())
        .map(|slot| renderer.slots.slot(slot).view("Forge Model Texture", 0, 1));
        // A logo pour: the flat layer's current frame (`logoSource`).
        let logo_params = scene_params(&graph_layer.params);
        // Lines and Light Painting in 3D: the 2D graph's own frame, which the
        // app renders into `emissionSource` with every animation applied.
        layer.creative_emission = logo_params.get("emissionSource").and_then(serde_json::Value::as_str)
            .and_then(|id| self.source_frame_slots.get(id).copied())
            .map(|slot| renderer.slots.slot(slot).sample_view("Forge Creative Emission"));
        // An Interactive stage's flat effects: its 2D graph's frame (`flatSource`).
        layer.interactive_flat = logo_params.get("interactiveStage").and_then(|s| s.get("flatSource")).and_then(serde_json::Value::as_str)
            .and_then(|id| self.source_frame_slots.get(id).copied())
            .map(|slot| renderer.slots.slot(slot).view("Interactive Flat Effects", 0, 1));
        // Goo wears a layer's current frame (`gooSource`): a picture, a video, any layer.
        layer.goo_frame = logo_params.get("gooSource").and_then(serde_json::Value::as_str)
            .and_then(|id| id.strip_prefix("layer-frame:"))
            .and_then(|id| self.scene_layers.get(id))
            .and_then(|scene| scene.frame_slot.map(|slot| renderer.slots.slot(slot)))
            .map(|slot| slot.view("Forge Goo Picture", 0, 1));
        layer.logo_frame = logo_params.get("logoSource").and_then(serde_json::Value::as_str)
            .and_then(|id| id.strip_prefix("layer-frame:"))
            .and_then(|id| self.scene_layers.get(id))
            .and_then(|scene| scene.frame_slot.map(|slot| (renderer.slots.slot(slot), scene.source_rect)))
            .map(|(slot, rect)| (slot.view("Forge Logo Layer", 0, 1), (slot.width, slot.height), rect));
        // Glass over the layer below: that layer's current frame, named
        // `layer-frame:<id>` in the description (or as the graph's input).
        let params = scene_params(&graph_layer.params);
        let backdrop_id = params.get("backdropSource").and_then(serde_json::Value::as_str).unwrap_or(&graph_layer.input_source_id);
        let below = backdrop_id.strip_prefix("layer-frame:").and_then(|id| self.scene_layers.get(id))
            .and_then(|scene| scene.frame_slot.map(|slot| (renderer.slots.slot(slot), scene.source_rect)))
            .map(|(slot, rect)| (slot.view("Forge Backdrop Layer", 0, 1), rect));
        // Map Blocks' room: a layer's frame before its placement and warp,
        // every mip level (the stones' returns read a blurred level).
        layer.forge.geometry.facade = params.get("facadeSource").and_then(serde_json::Value::as_str)
            .and_then(|id| id.strip_prefix("layer-frame:"))
            .filter(|id| *id != graph_layer.layer_id)
            .and_then(|id| self.scene_layers.get(id))
            .and_then(|scene| scene.frame_slot.map(|slot| (renderer.slots.slot(slot), scene.source_rect)))
            .map(|(slot, rect)| (slot.sample_view("Map Blocks Facade"), rect,
                f(params, "facadeMix", 0., 1., 1.), f(params, "facadeEmission", 0., 1., 0.25)));
        layer.reveal = params.get("revealSource").and_then(serde_json::Value::as_str)
            .and_then(|id| id.strip_prefix("layer-frame:"))
            .and_then(|id| self.scene_layers.get(id))
            .and_then(|scene| scene.frame_slot.map(|slot| (renderer.slots.slot(slot), scene.source_rect)))
            .map(|(slot, rect)| (slot.sample_view("Forge Map Blocks Room"), rect));
        // A 2D pass's second picture: a layer's current frame (never this layer's own).
        layer.post_picture = desc.post.as_ref().and_then(|p| p.picture.as_deref())
            .and_then(|id| id.strip_prefix("layer-frame:"))
            .filter(|id| *id != graph_layer.layer_id)
            .and_then(|id| self.scene_layers.get(id))
            .and_then(|scene| scene.frame_slot.map(|slot| renderer.slots.slot(slot)))
            .map(|slot| slot.view("Forge Post Picture", 0, 1));
        // A particle field born from a layer: that layer's current frame.
        let field_picture = desc.producers.iter().find_map(|p| match p {
            Producer::Field(d) => d.picture.as_deref(),
            _ => None,
        });
        layer.field_frame = if field_picture == Some("input") {
            // The layer's own picked source (Flythrough, Pixel Particles): its input frame.
            self.source_frame_slots.get(&graph_layer.input_source_id)
                .map(|&slot| (renderer.slots.slot(slot).view("Forge Field Input", 0, 1), [0.0, 0.0, 1.0, 1.0]))
        } else {
            field_picture
                .and_then(|id| id.strip_prefix("layer-frame:"))
                .filter(|id| *id != graph_layer.layer_id)
                .and_then(|id| self.scene_layers.get(id))
                .and_then(|scene| scene.frame_slot.map(|slot| (renderer.slots.slot(slot), scene.source_rect)))
                .map(|(slot, rect)| (slot.view("Forge Field Layer", 0, 1), rect))
        };
        // Live gobos: each picked layer's current frame (never this layer's
        // own: it would light itself with its last picture).
        layer.gobo_frames = desc.gobos.iter()
            .filter(|(_, id, _)| *id != graph_layer.layer_id)
            .filter_map(|(light, id, strength)| {
                let scene = self.scene_layers.get(id.as_str())?;
                let slot = renderer.slots.slot(scene.frame_slot?);
                Some((*light, slot.view("Forge Gobo Layer", 0, 1), scene.source_rect, *strength))
            })
            .collect();
        // A liquid poured over a loaded model: that model's graph buffers.
        let collider = desc.producers.iter().find_map(|p| match p {
            Producer::Matter(m) => m.collider.as_deref(),
            _ => None,
        }).and_then(|id| {
            let safe = graph_buffer_safe_id(id);
            let buffers = &renderer.native_compute_graph_buffers;
            let vertices = buffers.get(&format!("model3d:{safe}:mesh"))?;
            let indices = buffers.get(&format!("model3d:{safe}:indices"))?;
            Some((&vertices.buffer, &indices.buffer, (indices.byte_length.min(indices.buffer.size()) / 4 / 3 * 3) as u32))
        });
        // Data sculptures read their DataHub history rows from the core's copy.
        if let Some(rows) = desc.producers.iter().find_map(|p| match p {
            Producer::Sculpture { rows, .. } | Producer::Room { rows, .. } => Some(rows),
            _ => None,
        }) {
            layer.set_sculpture_series(&renderer.data_textures, rows);
        }
        let below = below.as_ref().map(|(view, rect)| (view, *rect));
        match layer.supersample.take() {
            Some(ss) => {
                layer.render(&renderer.device, &renderer.queue, &mut encoder, &desc, time, ss.view(), below, collider);
                ss.resolve(&mut encoder, &view);
                layer.supersample = Some(ss);
            }
            None => layer.render(&renderer.device, &renderer.queue, &mut encoder, &desc, time, &view, below, collider),
        }
        // Show camera: the layer's input (the camera) under the finished frame.
        if let Some(settings) = super::underlay::UnderlaySettings::parse(scene_params(&graph_layer.params))
            && let Some(&picture_slot) = self.source_frame_slots.get(&graph_layer.input_source_id)
        {
            let picture = renderer.slots.slot(picture_slot).view("Forge Underlay Picture", 0, 1);
            if layer.underlay.as_ref().is_none_or(|u| !u.matches(format)) {
                layer.underlay = Some(super::underlay::Underlay::new(&renderer.device, format));
            }
            if let Some(underlay) = &layer.underlay {
                underlay.draw(&renderer.device, &renderer.queue, &mut encoder, &view, &picture, settings);
            }
        }
        if let Some(err) = layer.splat_error.take() {
            let message = format!("forge layer `{}`: {err}", graph_layer.layer_id);
            if self.last_shader_error.as_deref() != Some(message.as_str()) {
                self.last_shader_error = Some(message);
            }
        }
        if let Some((set, index)) = &span {
            layer.timing_stamp(&renderer.device, &mut encoder, set, None, Some(index + 1));
        }
        renderer.generate_source_frame_mips(&mut encoder, slot);
        renderer.queue.submit([encoder.finish()]);
        renderer.mark_source_frame_slots_submitted([slot]);
        if let Some(layer) = self.forge_layers.get_mut(&graph_layer.layer_id) {
            layer.frames_drawn = layer.frames_drawn.saturating_add(1);
        }
        self.source_frames.insert(source_id.clone(), crate::SourceFrame::full(seq));
        for scene_layer in self.scene_layers.values_mut() {
            if scene_layer.source_id.as_deref() == Some(source_id.as_str()) {
                scene_layer.frame_slot = Some(slot);
                scene_layer.source_rect = [0.0, 0.0, 1.0, 1.0];
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_audio_refreshes_without_a_new_graph_revision() {
        let draft = ForgeSceneDesc::from_params(&serde_json::json!({
            "producers": [{"kind":"mercurial"}, {"kind":"apparition", "meshes":[{"kind":"blocks","strips":8}]}]
        }));
        let bands = [[0.9, 0.6, 0.3, 0.1], [0., 1., 0.25, 120.], [0., 0.8, 0.4, 1.]];
        let live = draft.clone().with_master_audio(bands);
        let Producer::Mercurial(world) = &live.producers[0] else { panic!() };
        assert_eq!(world.bands, [0.6, 0.8, 0.3, 0.4]);
        let Producer::Apparition(mesh) = &live.producers[1] else { panic!() };
        // level, bass, mid, high (audio1.x, the high band, not treble) / kick, snare, beat phase, bpm.
        assert_eq!(mesh.audio, [[0.9, 0.6, 0.3, bands[1][0]], [0.8, 0.4, 0.25, 120.]]);
        let quiet = draft.with_master_audio([[0.; 4]; 3]);
        let Producer::Mercurial(world) = &quiet.producers[0] else { panic!() };
        assert_eq!(world.bands, [0.; 4]);
    }

    #[test]
    fn a_scene_runs_all_three_sun_fields() {
        let field = |count: u32| serde_json::json!({ "kind": "particleField", "count": count });
        let desc = ForgeSceneDesc::from_params(&serde_json::json!({ "producers": [field(393_216), field(131_072), {"kind":"mercurial"}, field(196_608)] }));
        let counts: Vec<u32> = desc.field_descs().iter().map(|d| d.spec.count).collect();
        assert_eq!(counts, [393_216, 131_072, 196_608]);
        let many: Vec<_> = (0..6).map(|i| field(1000 + i)).collect();
        assert_eq!(ForgeSceneDesc::from_params(&serde_json::json!({ "producers": many })).field_descs().len(), MAX_FIELDS);
    }

    #[test]
    fn spots_take_up_to_four_live_gobos_by_layer_frame() {
        let lights: Vec<_> = (0..6).map(|i| serde_json::json!({ "goboSource": format!("layer-frame:L{i}"), "goboAmount": 0.25 * i as f64 })).collect();
        let desc = ForgeSceneDesc::from_params(&serde_json::json!({ "forge": { "lights": lights } }));
        assert_eq!(desc.gobos.len(), super::super::gobo::GOBO_SLOTS as usize);
        assert_eq!(desc.gobos[1], (1, "L1".to_string(), 0.25));
        assert_eq!(desc.gobos[3].2, 0.75);
        let none = ForgeSceneDesc::from_params(&serde_json::json!({ "forge": { "lights": [{ "goboSource": "nope" }, { "goboSource": "layer-frame:" }] } }));
        assert!(none.gobos.is_empty());
    }

    #[test]
    fn mirror_room_bounds_the_repeat_count_and_only_ripples_water() {
        let settings = |floor: &str, ceiling: bool| {
            ForgeSceneDesc::from_params(&serde_json::json!({"forge":{"optics":{
                "mirrorFloor":floor, "mirrorCeiling":ceiling, "mirrorOrders":20,
                "mirrorLow":1, "mirrorHigh":0, "mirrorWaves":3
            }}})).optics.mirrors
        };
        assert_eq!(settings("off", false), [0., 3.5, 0., 0.]);
        assert_eq!(settings("water", false), [0., 3.5, 1., 2.]);
        assert_eq!(settings("off", true), [0., 3.5, 2., 0.]);
        assert_eq!(settings("mirror", true), [0., 3.5, 6., 0.]);
        assert_eq!(settings("water", true), [0., 3.5, 6., 2.]);
    }

    #[test]
    fn a_scene_keeps_todays_picture_until_it_asks_for_the_upgrades() {
        let plain = ForgeSceneDesc::from_params(&serde_json::json!({ "forge": {} }));
        assert!(!plain.optics.taa);
        assert_eq!(plain.optics.ssr, 0.0);
        assert!(plain.finish.is_none());
        let asked = ForgeSceneDesc::from_params(&serde_json::json!({ "forge": {
            "optics": { "taa": true, "ssr": true },
            "finish": { "anisotropy": 0.6, "anisotropyRotation": 90, "microPattern": "Hammered", "microStrength": 7 },
            "producers": [{ "kind": "primitive", "shape": "sphere", "material": { "iridescence": 0.5, "filmThicknessNm": 9000, "sss": 0.3, "sssColor": [1.0, 0.5, 0.2] } }],
        }}));
        assert!(asked.optics.taa);
        assert_eq!(asked.optics.ssr, 1.0);
        let f = asked.finish.expect("scene finish");
        assert_eq!(f.anisotropy, 0.6);
        assert!((f.anisotropy_rotation - std::f32::consts::FRAC_PI_2).abs() < 1e-5);
        assert_eq!(f.micro, MicroPattern::Hammered);
        assert_eq!(f.micro_strength, 1.0, "clamped");
        let Some(Producer::Primitive { material, .. }) = asked.producers.first() else { panic!("primitive") };
        assert_eq!(material.finish.iridescence, 0.5);
        assert_eq!(material.finish.film_thickness_nm, 1200.0, "clamped");
        assert_eq!(material.finish.sss_color, [1.0, 0.5, 0.2]);
        let coat = finish(&serde_json::json!({
            "coverage": 2, "coatTint": [-1, 0.2, 3], "coatGlaze": 0.8,
            "coatRoughness": 0.25, "sheen": 4, "attenuation": -1
        }), MaterialFinish::NONE);
        assert_eq!(coat.coating, [1., 0.25, 0.8]);
        assert_eq!(coat.tint, [0., 0.2, 1.]);
        assert_eq!((coat.sheen, coat.attenuation), (1., 1.));
        assert!(!coat.is_none());
        let mercury = finish(&serde_json::json!({
            "coverage": 1, "coatMetal": 2, "coatRoughness": 0.03, "microPattern": "liquid", "microStrength": 0.2
        }), MaterialFinish::NONE);
        assert_eq!(mercury.coat_metal, 1.0);
        assert_eq!(mercury.micro, MicroPattern::Liquid);
        // A finish of all zeros is no finish.
        let none = ForgeSceneDesc::from_params(&serde_json::json!({ "forge": { "finish": { "anisotropy": 0 } } }));
        assert!(none.finish.is_none());
    }

    #[test]
    fn saved_forge_projects_and_the_apparition_key_read_the_same_scene() {
        // Saved projects nest the scene under `params.forge`; `apparition`
        // is an alias (the graph kind's aliases: graph_layers.rs tests).
        let scene = serde_json::json!({
            "camera": { "position": [1.0, 2.0, 6.0], "focalLength": 31.0 },
            "fog": { "density": 0.031 },
            "optics": { "exposure": 1.3 },
        });
        let legacy = ForgeSceneDesc::from_params(&serde_json::json!({ "forge": scene.clone() }));
        let renamed = ForgeSceneDesc::from_params(&serde_json::json!({ "apparition": scene.clone() }));
        let bare = ForgeSceneDesc::from_params(&scene);
        for desc in [&renamed, &bare] {
            assert_eq!(desc.camera.position, legacy.camera.position);
            assert_eq!(desc.camera.focal_length_mm, legacy.camera.focal_length_mm);
            assert_eq!(desc.fog.density, legacy.fog.density);
            assert_eq!(desc.optics.exposure, legacy.optics.exposure);
        }
        assert_eq!(legacy.camera.position, [1.0, 2.0, 6.0]);
        assert_eq!(legacy.camera.focal_length_mm, 31.0);
    }

    #[test]
    fn a_driven_impulse_kicks_once_per_rise_however_slow() {
        let mut edge = ImpulseEdge::default();
        // A smoothed bass climbing 0.04 a frame still fires, once.
        let kicks: Vec<bool> = (0..20).map(|k| edge.kicks(k as f32 * 0.04)).collect();
        assert_eq!(kicks.iter().filter(|k| **k).count(), 1);
        // Holding high, or wobbling a little, does not re-fire.
        assert!(!(0..10).any(|k| edge.kicks(0.75 + 0.05 * (k as f32).sin())));
        // It falls, then rises again: a second kick.
        assert!(!edge.kicks(0.1));
        assert!(edge.kicks(0.9));
        // A beat pulse 0 → 1 → 0 → 1 fires on every rise.
        let mut edge = ImpulseEdge::default();
        let pulses: Vec<bool> = [0.0, 1.0, 0.0, 1.0, 1.0, 0.0, 1.0].iter().map(|v| edge.kicks(*v)).collect();
        assert_eq!(pulses, [false, true, false, true, false, false, true]);
    }

    #[test]
    fn the_shatter_brush_holds_while_touched_and_springs_home_on_the_beat() {
        let dt = 1.0 / 60.0;
        let mut brush = Brush::default();
        let touch = Some(([0.1, 0.2, 0.0], 0.3, 1.0));
        for _ in 0..60 {
            brush.step(touch, false, 2.0, dt);
        }
        assert!(brush.x > 0.95 && brush.origin == [0.1, 0.2, 0.0]);
        // Let go: it stays broken until the beat.
        for _ in 0..30 {
            brush.step(None, false, 2.0, dt);
        }
        assert!(brush.x > 0.95);
        brush.step(None, true, 2.0, dt);
        let mut lowest = f32::MAX;
        for _ in 0..(2.5 * 2.0 * 60.0) as usize + 2 {
            brush.step(None, false, 2.0, dt);
            lowest = lowest.min(brush.x);
        }
        // Home with a soft overshoot, then at rest.
        assert!(lowest < 0.0 && lowest > -0.5);
        assert_eq!(brush.x, 0.0);
        // No beat at all: home after two bars anyway.
        for _ in 0..60 {
            brush.step(touch, false, 1.0, dt);
        }
        for _ in 0..(5.0 * 60.0) as usize {
            brush.step(None, false, 1.0, dt);
        }
        assert_eq!(brush.x, 0.0);
    }

    #[test]
    fn a_splat_producer_reads_the_brush_in_world_metres() {
        let v = serde_json::json!({ "brush": [0.0, 1.68, 0.2, 0.3], "brushAmount": 0.5 });
        assert_eq!(shatter_brush(&v), Some(([0.0, 1.68, 0.2], 0.3, 0.5)));
        assert_eq!(shatter_brush(&serde_json::json!({ "brush": [0.0, 1.0, 0.0, 0.3], "brushAmount": 0 })), None);
        assert_eq!(shatter_brush(&serde_json::json!({ "brush": [0.0, "x", 0.0, 0.3] })), None);
        assert_eq!(shatter_brush(&serde_json::json!({})), None);
        // Into the cloud's units: a cloud 2x larger at y 1.68.
        let model = mul(&translation([0.0, 1.68, 0.0]), &scale([2.0, 2.0, 2.0]));
        let (at, r, _) = brush_in_cloud(&model, ([0.0, 1.68, 0.2], 0.3, 1.0));
        assert!((at[2] - 0.1).abs() < 1e-5 && at[1].abs() < 1e-5 && (r - 0.15).abs() < 1e-5);
    }

    #[test]
    fn model_buffer_ids_match_the_app() {
        assert_eq!(graph_buffer_safe_id("model3d native/clip #2"), "model3d_native_clip_2");
        assert_eq!(graph_buffer_safe_id(""), "source");
    }

    #[test]
    fn an_empty_description_is_the_default_studio() {
        let bound = bind_signals(&serde_json::json!({ "signals": [0.25, 3.5], "producers": [{ "kind": "goo", "glow": { "$sig": 1 }, "n": [{ "$sig": 0 }, 2] }] })).unwrap();
        assert_eq!(bound["producers"][0]["glow"], serde_json::json!(3.5));
        assert_eq!(bound["producers"][0]["n"][0], serde_json::json!(0.25));
        assert!(bind_signals(&serde_json::json!({ "producers": [] })).is_none());
        let desc = ForgeSceneDesc::from_params(&serde_json::json!({}));
        assert_eq!(desc.lights.len(), 4);
        assert_eq!(desc.producers.len(), 5);
        assert_eq!(desc.pending().count(), 0);
    }

    #[test]
    fn full_resolution_reads_beside_any_scene_and_keeps_the_lighting() {
        let auto = ForgeSceneDesc::from_params(&serde_json::json!({ "forge": { "qualityTier": "balanced" } }));
        assert!(!auto.optics.cinema.full_resolution);
        let full = ForgeSceneDesc::from_params(&serde_json::json!({ "forge": { "qualityTier": "balanced" }, "fullResolution": true }));
        assert!(full.optics.cinema.full_resolution && !full.optics.cinema.offline);
        assert_eq!(full.optics.cinema.ao_quality, auto.optics.cinema.ao_quality, "native size only, not the export lighting");
        let stage = ForgeSceneDesc::from_params(&serde_json::json!({ "apparition": { "interactiveStage": {} }, "fullResolution": true }));
        assert!(stage.optics.cinema.full_resolution);
    }

    #[test]
    fn the_description_reads_lights_producers_and_clamps() {
        let desc = ForgeSceneDesc::from_params(&serde_json::json!({ "forge": {
            "camera": { "fStop": 0.01, "focusDistance": 3.0 },
            "lights": [{ "color": [0.0, 1.0, 0.0], "intensity": 900.0, "shadow": false }],
            "fog": { "density": 5.0 },
            "producers": [
                { "kind": "primitive", "shape": "sphere", "position": [1, 2, 3] },
                { "kind": "mesh", "id": "lidar-room" },
                { "kind": "splat", "sourceId": "room-scan" },
                { "kind": "nonsense" }
            ]
        }}));
        assert_eq!(desc.camera.f_stop, 0.7);
        assert_eq!(desc.camera.focus_distance, 3.0);
        assert_eq!(desc.lights.len(), 1);
        assert!(!desc.lights[0].casts_shadow);
        assert_eq!(desc.fog.density, 1.0);
        assert_eq!(desc.producers.len(), 3);
        assert_eq!(desc.pending().count(), 0);
        assert!(matches!(&desc.producers[2], Producer::Splat { id, impulse_age: None, .. } if id == "room-scan"));
        assert!(matches!(desc.producers[0], Producer::Primitive { shape: Shape::Sphere, transform: Transform { position: [1.0, 2.0, 3.0], .. }, .. }));
    }

    #[test]
    fn a_forge_layer_renders_its_description_into_an_hdr_slot() {
        let Some(gpu) = super::super::test_gpu() else {
            eprintln!("no GPU adapter: skipped");
            return;
        };
        let device = &gpu.device;
        let scope = device.push_error_scope(wgpu::ErrorFilter::Validation);
        let (width, height) = (320u32, 180u32);
        let format = wgpu::TextureFormat::Rgba16Float;
        let mut layer = ForgeLayer::new(device, &gpu.queue, width, height, format);
        let (v, i) = cuboid();
        layer.set_mesh(device, "room", &v, &i);
        let mut params = serde_json::json!({});
        let desc = ForgeSceneDesc::from_params(&params);
        let mut producers = serde_json::to_value(Vec::<Value>::new()).unwrap();
        producers.as_array_mut().unwrap().push(serde_json::json!({ "kind": "mesh", "id": "room", "position": [2, 0.5, 0] }));
        params["producers"] = producers;
        let with_mesh = ForgeSceneDesc::from_params(&params);
        assert!(matches!(with_mesh.producers[0], Producer::Mesh { .. }));
        let output = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Forge Layer Test Slot"),
            size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let view = output.create_view(&Default::default());
        params["smoke"] = serde_json::json!({"density": 0.7, "swirl": -1.4});
        let smoky = ForgeSceneDesc::from_params(&params);
        assert_eq!(smoky.smoke[1][2], -1.4);
        for (frame, desc) in [&desc, &desc, &with_mesh, &smoky, &smoky, &with_mesh].into_iter().enumerate() {
            let mut encoder = device.create_command_encoder(&Default::default());
            layer.render(device, &gpu.queue, &mut encoder, desc, frame as f32 / 60.0, &view, None, None);
            gpu.queue.submit([encoder.finish()]);
        }
        let _ = device.poll(wgpu::PollType::wait_indefinitely());
        assert!(pollster::block_on(scope.pop()).is_none(), "validation errors");
    }

    #[test]
    fn a_matter_preset_pours_and_kicks_in_a_forge_layer() {
        // The core's limits, not the adapter's: the app's device has them.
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
            label: Some("Forge Matter Test Slot"),
            size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let view = output.create_view(&Default::default());
        let scene = |preset: &str, impulse: f32| {
            ForgeSceneDesc::from_params(&serde_json::json!({ "forge": {
                "environment": { "kind": "studio", "sun": [1.28, 0.35, 40, 5] },
                "producers": [
                    { "kind": "primitive", "shape": "plane", "position": [0, 0, 0], "scale": [40, 1, 40] },
                    { "kind": "primitive", "shape": "sphere", "position": [0, 1, 0], "scale": [0.3, 0.3, 0.3] },
                    { "kind": "apparition", "id": "silver-spillway",
                      "mesh": include_str!("apparition/fixtures/silver-spillway.mesh.wgsl"),
                      "field": include_str!("apparition/fixtures/silver-spillway.field.wgsl"),
                      "meshes": [{ "kind": "blocks", "strips": 72, "steps": 1, "lanes": 1, "count": 72 }] },
                    { "kind": "matter", "preset": preset, "impulse": impulse, "maxParticles": 40000,
                      "wetness": 1, "foam": 1, "drips": 1, "spray": 1,
                      "nozzle": [impulse, 1.33, 0], "gravity": [2, -6, 0], "jet": [0,-2,0],
                      "stageCollision": true, "liquidSurface": true, "style": "mercury" }
                ]
            }}))
        };
        assert_eq!(scene("gold-pour", 0.0).environment, Some([1.28, 0.35, -40.0, 5.0]));
        for frame in 0..12 {
            let desc = scene(if frame < 8 { "gold-pour" } else { "morph-glass" }, if frame % 4 == 2 { 1.0 } else { 0.0 });
            let mut encoder = device.create_command_encoder(&Default::default());
            layer.render(device, &gpu.queue, &mut encoder, &desc, frame as f32 / 60.0, &view, None, None);
            gpu.queue.submit([encoder.finish()]);
            if frame == 7 {
                assert!(layer.matter_particles() > 0, "the pour emits");
                assert!(layer.splat_error.is_none(), "{:?}", layer.splat_error);
                assert!(layer.runoff.is_some());
                assert_eq!(layer.apparition[0].draws().count(), 1);
                assert_eq!(layer.matter.as_ref().unwrap().drawn_volumes().len(), 2);
            }
        }
        assert_eq!(layer.matter_particles(), 0, "glass has no solver");
        let _ = device.poll(wgpu::PollType::wait_indefinitely());
        if let Some(err) = pollster::block_on(scope.pop()) { panic!("{err}"); }
    }

    #[test]
    fn ink_pours_over_a_loaded_model_and_the_glass_takes_a_light_sphere() {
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
            label: Some("Forge Collider Test Slot"),
            size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let view = output.create_view(&Default::default());
        // A loaded model's graph buffers: a cube, as the app uploads them.
        let (vertices, indices) = cuboid();
        use wgpu::util::DeviceExt;
        let storage = |label, bytes: &[u8]| device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some(label),
            contents: bytes,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC | wgpu::BufferUsages::COPY_DST,
        });
        let vb = storage("Collider Vertices", bytemuck::cast_slice(&vertices));
        let ib = storage("Collider Indices", bytemuck::cast_slice(&indices));
        let ink = ForgeSceneDesc::from_params(&serde_json::json!({ "forge": { "producers": [
            { "kind": "model", "sourceId": "gpu:statue:model3d", "position": [0, 0.6, 0], "scale": [0.6, 0.6, 0.6] },
            { "kind": "matter", "preset": "viscous-ink", "collider": "gpu:statue:model3d", "maxParticles": 40000 }
        ]}}));
        for frame in 0..8 {
            let mut encoder = device.create_command_encoder(&Default::default());
            layer.render(device, &gpu.queue, &mut encoder, &ink, frame as f32 / 60.0, &view, None, Some((&vb, &ib, indices.len() as u32)));
            gpu.queue.submit([encoder.finish()]);
        }
        assert!(layer.matter_particles() > 0, "the ink pours over the model");
        assert!(layer.matter.as_ref().is_some_and(|m| m.voxelized_model()), "the model is the collider");
        let sphere = ForgeSceneDesc::from_params(&serde_json::json!({ "forge": { "lights": [], "producers": [
            { "kind": "matter", "preset": "morph-glass", "backdrop": "space", "size": 1.5, "deform": 0.6 }
        ]}}));
        for frame in 0..3 {
            let mut encoder = device.create_command_encoder(&Default::default());
            layer.render(device, &gpu.queue, &mut encoder, &sphere, frame as f32 / 60.0, &view, None, None);
            gpu.queue.submit([encoder.finish()]);
        }
        let _ = device.poll(wgpu::PollType::wait_indefinitely());
        assert!(pollster::block_on(scope.pop()).is_none(), "validation errors");
    }

    /// The app's Glass & Liquid scenes (forgeMatterParams JSON in
    /// `GA_FORGE_BENCH_DIR/<preset>.json`) at the Mac's shared 1024² frame
    /// shown 16:9; wall ms per synced frame over time.
    /// `cargo test --release forge_matter_layer_bench -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn forge_matter_layer_bench() {
        let Some(gpu) = super::super::test_gpu_core_limits() else { return };
        let device = &gpu.device;
        let dir = std::env::var("GA_FORGE_BENCH_DIR").expect("GA_FORGE_BENCH_DIR");
        let presets = std::env::var("GA_FORGE_BENCH_PRESETS").unwrap_or_else(|_| "gold-pour,viscous-ink".into());
        let frames: u32 = std::env::var("GA_FORGE_BENCH_FRAMES").ok().and_then(|f| f.parse().ok()).unwrap_or(1200);
        let (width, height) = (1024u32, 1024u32);
        let format = wgpu::TextureFormat::Rgba16Float;
        let output = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Forge Bench Slot"),
            size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let view = output.create_view(&Default::default());
        for preset in presets.split(',') {
            let (file, bare) = match preset.strip_suffix("-bare") {
                Some(file) => (file, true),
                None => (preset, false),
            };
            let mut json: Value = serde_json::from_str(&std::fs::read_to_string(format!("{dir}/{file}.json")).unwrap()).unwrap();
            if let Some(max) = std::env::var("GA_FORGE_BENCH_MAX").ok().and_then(|m| m.parse::<u32>().ok()) {
                for p in json["forge"]["producers"].as_array_mut().unwrap() {
                    if p["kind"] == "matter" {
                        p["maxParticles"] = max.into();
                    }
                }
            }
            if bare {
                // The stage without its matter: the Forge's own cost.
                json["forge"]["producers"].as_array_mut().unwrap().retain(|p| p["kind"] != "matter");
            }
            let desc = ForgeSceneDesc::from_params(&json);
            let mut layer = ForgeLayer::new(device, &gpu.queue, width, height, format);
            layer.set_display_aspect(Some(16.0 / 9.0));
            if let Some(stages) = std::env::var("GA_FORGE_BENCH_STAGES").ok().and_then(|s| s.parse().ok()) {
                layer.stages = stages;
            }
            let mut window = Vec::new();
            for frame in 0..frames {
                let start = std::time::Instant::now();
                let mut encoder = device.create_command_encoder(&Default::default());
                layer.render(device, &gpu.queue, &mut encoder, &desc, frame as f32 / 60.0, &view, None, None);
                gpu.queue.submit([encoder.finish()]);
                let _ = device.poll(wgpu::PollType::wait_indefinitely());
                window.push(start.elapsed().as_secs_f32() * 1000.0);
                if window.len() == 120 {
                    window.sort_by(f32::total_cmp);
                    let mean = window.iter().sum::<f32>() / window.len() as f32;
                    eprintln!("{preset} t={:>5.1}s substeps={} particles={:>7} mean={mean:>5.2} ms p90={:>5.2} ms", frame as f32 / 60.0, layer.matter.as_ref().map_or(0, |m| m.substeps()), layer.matter_particles(), window[107]);
                    window.clear();
                }
            }
        }
    }
}

/// Only secondary Stage fields change resolution. Each step allocates a
/// volume, so require sustained pressure and a much longer recovery.
#[derive(Default)]
struct GlassBudget {
    level: u32,
    sample: u64,
    pressure: u32,
    headroom: u32,
    auto_target: u32,
}

impl GlassBudget {
    fn quarters(&self) -> u32 { 4 - self.level }

    fn is_auto(&self) -> bool { self.auto_target > 0 }

    fn label(&self) -> &'static str {
        match self.level {
            1 => "75%",
            2 => "50%",
            _ => "100%",
        }
    }

    fn observe(&mut self, mode: Option<&str>, sample: u64, ms: f64, fps: u32) {
        if mode != Some("auto") || fps == 0 {
            let level = match mode { Some("medium") => 1, Some("low") => 2, _ => 0 };
            *self = Self { level, ..Default::default() };
            return;
        }
        if self.auto_target != fps || sample < self.sample {
            *self = Self { auto_target: fps, ..Default::default() };
        }
        if sample == self.sample || !ms.is_finite() || ms <= 0. { return; }
        self.sample = sample;
        let load = ms * fps as f64 / 1000.;
        self.pressure = if load > 1.03 { self.pressure.saturating_add(1) } else { 0 };
        self.headroom = if load < 0.70 { self.headroom.saturating_add(1) } else { 0 };
        if self.pressure >= 45 && self.level < 2 {
            self.level += 1;
            self.pressure = 0;
        } else if self.headroom >= 300 && self.level > 0 {
            self.level -= 1;
            self.headroom = 0;
        }
    }
}

#[test]
fn glass_budget_requires_fresh_samples_and_sustained_load() {
    let mut b = GlassBudget::default();
    for _ in 0..100 { b.observe(Some("auto"), 1, 22., 60); }
    assert_eq!(b.quarters(), 4);
    for i in 2..=45 { b.observe(Some("auto"), i, 22., 60); }
    assert_eq!(b.quarters(), 3);
    for i in 46..=344 { b.observe(Some("auto"), i, 8., 60); }
    assert_eq!(b.quarters(), 3);
    b.observe(Some("auto"), 345, 8., 60);
    assert_eq!(b.quarters(), 4);
    b.observe(Some("low"), 346, 8., 60);
    assert_eq!(b.quarters(), 2);
    b.observe(None, 347, 25., 60);
    assert_eq!(b.quarters(), 4);
}

#[cfg(test)]
thread_local! {
    /// Model syncs that copied (tests).
    static MODEL_COPIES: std::cell::Cell<u64> = const { std::cell::Cell::new(0) };
}

#[cfg(test)]
mod asset_lifetime_tests {
    use super::*;
    use wgpu::util::DeviceExt;

    fn model_buffers(device: &wgpu::Device, fill: f32) -> (wgpu::Buffer, wgpu::Buffer) {
        let usage = wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC | wgpu::BufferUsages::COPY_DST;
        let vertices = vec![fill; 8 * 3];
        let vb = device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: None, contents: bytemuck::cast_slice(&vertices), usage });
        let ib = device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: None, contents: bytemuck::cast_slice(&[0u32, 1, 2]), usage });
        (vb, ib)
    }

    #[test]
    fn producers_cycled_through_one_layer_leave_no_assets_behind() {
        let Some(gpu) = crate::ghost_forge::test_gpu() else { return };
        let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, 64, 64, wgpu::TextureFormat::Rgba8Unorm);
        for i in 0..20 {
            let model = format!("model-{i}");
            let (vb, ib) = model_buffers(&gpu.device, i as f32);
            let mut encoder = gpu.device.create_command_encoder(&Default::default());
            layer.sync_model_revision(&gpu.device, &mut encoder, &model, &vb, 96, &ib, 12, Some(i + 1));
            gpu.queue.submit([encoder.finish()]);
            // A file splat that never finishes reading holds a load.
            layer.splat_loads.insert(format!("splat-{i}"), SplatLoad::start(format!("/nonexistent/ga-{i}.ply"), 1000));
            let desc = ForgeSceneDesc::from_params(&serde_json::json!({ "forge": { "producers": [
                { "kind": "model", "sourceId": model },
                { "kind": "splat", "id": format!("splat-{i}"), "path": format!("/nonexistent/ga-{i}.ply") },
            ] } }));
            layer.release_departed_assets(&desc);
            let (loads, _clouds, models) = layer.asset_counts();
            assert_eq!((loads, models), (1, 1), "after producer {i}");
        }
        // The scene empties: nothing it loaded stays.
        layer.release_departed_assets(&ForgeSceneDesc::from_params(&serde_json::json!({ "forge": { "producers": [] } })));
        assert_eq!(layer.asset_counts(), (0, 0, 0));
    }

    #[test]
    fn an_unchanged_static_model_is_not_copied_again() {
        let Some(gpu) = crate::ghost_forge::test_gpu() else { return };
        let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, 64, 64, wgpu::TextureFormat::Rgba8Unorm);
        let (vb, ib) = model_buffers(&gpu.device, 1.0);
        let sync = |layer: &mut ForgeLayer, revision: Option<u64>| {
            let mut encoder = gpu.device.create_command_encoder(&Default::default());
            layer.sync_model_revision(&gpu.device, &mut encoder, "m", &vb, 96, &ib, 12, revision);
            gpu.queue.submit([encoder.finish()]);
        };
        let copies = || MODEL_COPIES.with(|c| c.get());
        let before = copies();
        sync(&mut layer, Some(7));
        assert_eq!(copies() - before, 1, "the first sync builds the mesh");
        // Sixty frames with the same upload revision: no copy.
        for _ in 0..60 {
            sync(&mut layer, Some(7));
        }
        assert_eq!(copies() - before, 1);
        // An upload moved the revision: copied once.
        sync(&mut layer, Some(8));
        assert_eq!(copies() - before, 2);
        // A buffer a GPU pass may write (no revision) copies every time.
        sync(&mut layer, None);
        sync(&mut layer, None);
        assert_eq!(copies() - before, 4);
    }
}
