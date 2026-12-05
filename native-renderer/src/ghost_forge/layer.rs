//! The Ghost Forge layer: one scene description, read from a native graph
//! layer's JSON params, rendered by `GhostForge` into that layer's source
//! frame (kind `forge`).
//!
//! The description is the seam every 3D producer shares: camera, up to
//! `MAX_LIGHTS` beams, fog, optics, ambient, and a list of producers that
//! draw into the one HDR + depth G-buffer. Producers:
//! - `primitive`: a cube, sphere or plane with a transform and material.
//! - `mesh`: geometry another engine producer registered by id with
//!   `ForgeLayer::set_mesh` (a loaded model, a LiDAR room mesh).
//! - `particles`: GPU point sprites, lit by every beam and the fog.
//! - `model`, `splat`: references kept in the description; they draw once
//!   their producer registers geometry (`mesh`) or a splat pass exists.
//!
//! Every field has a default, so `{}` is a lit, hazy studio.

use std::collections::HashMap;

use serde_json::Value;

use super::camera::{mul, rotation_x, rotation_y, scale, translation, Camera, Mat4, Vec3};
use super::gbuffer::{GpuMesh, Material, MeshDraw, Particle, Vertex};
use super::ibl::Environment;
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
    Mesh { id: String, transform: Transform, material: Material, casts_shadow: bool },
    Particles { count: u32, center: Vec3, extent: Vec3, size: f32, color: Vec3 },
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
    pub(crate) spin: f32,
}

impl Transform {
    fn parse(v: &Value) -> Self {
        Self {
            position: v3(v, "position", [0.0; 3]),
            scale: v3(v, "scale", [1.0; 3]),
            rotation_x: f(v, "rotationX", -10.0, 10.0, 0.0),
            rotation_y: f(v, "rotationY", -10.0, 10.0, 0.0),
            spin: f(v, "spin", -20.0, 20.0, 0.0),
        }
    }

    fn at(&self, time: f32) -> Mat4 {
        mul(
            &translation(self.position),
            &mul(&rotation_y(self.rotation_y + self.spin * time), &mul(&rotation_x(self.rotation_x), &scale(self.scale))),
        )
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
    }
}

const MATTE: Material = Material { albedo: [0.06, 0.058, 0.055], roughness: 0.42, metallic: 0.0, emissive: [0.0; 3], clearcoat: 0.0 };

impl Producer {
    fn parse(v: &Value) -> Option<Self> {
        let transform = Transform::parse(v);
        let casts_shadow = b(v, "shadow", true);
        Some(match s(v, "kind", "") {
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
            "particles" => Producer::Particles {
                count: f(v, "count", 0.0, 500_000.0, 30_000.0) as u32,
                center: v3(v, "center", [0.0, 3.5, -0.5]),
                extent: v3(v, "extent", [5.0, 3.5, 5.0]),
                size: f(v, "size", 0.0005, 0.1, 0.004),
                color: v3(v, "color", [0.7, 0.68, 0.64]),
            },
            kind @ ("model" | "splat" | "lidar") => {
                Producer::Pending { kind: kind.to_string(), source_id: s(v, "sourceId", "").to_string() }
            }
            _ => return None,
        })
    }
}

/// Everything a Forge frame needs, owned, so a show driver can animate it.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct ForgeSceneDesc {
    pub(crate) camera: Camera,
    pub(crate) lights: Vec<SpotLight>,
    pub(crate) fog: FogSettings,
    pub(crate) optics: OpticsSettings,
    pub(crate) ambient: Ambient,
    pub(crate) producers: Vec<Producer>,
}

fn light(v: &Value) -> SpotLight {
    SpotLight {
        position: v3(v, "position", [3.6, 7.2, -3.2]),
        target: v3(v, "target", [0.0, 0.0, 0.0]),
        color: v3(v, "color", [1.0, 1.0, 1.0]),
        intensity: f(v, "intensity", 0.0, 100_000.0, 1400.0),
        outer_angle: f(v, "angle", 0.005, 1.4, 0.075),
        inner_angle: f(v, "innerAngle", 0.0, 1.4, 0.03),
        gobo: f(v, "gobo", 0.0, 1.0, 0.0),
        gobo_scale: f(v, "goboScale", 0.1, 20.0, 1.0),
        softness: f(v, "softness", 0.0, 4.0, 1.2),
        casts_shadow: b(v, "shadow", true),
    }
}

impl ForgeSceneDesc {
    /// Read `params["forge"]` (or `params` itself).
    pub(crate) fn from_params(params: &Value) -> Self {
        let p = params.get("forge").unwrap_or(params);
        let null = Value::Null;
        let cam = p.get("camera").unwrap_or(&null);
        let base = Camera::default();
        let camera = Camera {
            position: v3(cam, "position", [0.9, 1.75, 5.6]),
            target: v3(cam, "target", [0.0, 1.55, 0.0]),
            focal_length_mm: f(cam, "focalLength", 8.0, 600.0, 45.0),
            sensor_width_mm: f(cam, "sensorWidth", 4.0, 70.0, base.sensor_width_mm),
            f_stop: f(cam, "fStop", 0.7, 64.0, 2.0),
            focus_distance: f(cam, "focusDistance", 0.1, 1000.0, 5.65),
            near: base.near,
            far: base.far,
        };
        let lights = match p.get("lights").and_then(Value::as_array) {
            Some(list) => list.iter().take(MAX_LIGHTS).map(light).collect(),
            None => default_rig(),
        };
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
        let optics = OpticsSettings {
            bloom: f(o, "bloom", 0.0, 1.0, d.bloom),
            streak: f(o, "streak", 0.0, 1.0, d.streak),
            dispersion: f(o, "dispersion", 0.0, 0.05, d.dispersion),
            exposure: f(o, "exposure", 0.0, 64.0, d.exposure),
            shutter: f(o, "shutter", 0.0, 1.0, d.shutter),
            vignette: f(o, "vignette", 0.0, 2.0, d.vignette),
            dither: f(o, "dither", 0.0, 1.0, d.dither),
            max_coc: f(o, "maxCoc", 0.0, 64.0, d.max_coc),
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
        Self { camera, lights, fog, optics, ambient, producers }
    }

    /// Producers named in the description that draw nothing yet.
    pub(crate) fn pending(&self) -> impl Iterator<Item = (&str, &str)> {
        self.producers.iter().filter_map(|p| match p {
            Producer::Pending { kind, source_id } => Some((kind.as_str(), source_id.as_str())),
            _ => None,
        })
    }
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
        transform: Transform { position, scale, rotation_x: 0.0, rotation_y: 0.0, spin },
        material,
        casts_shadow: true,
    };
    let wall = Material { albedo: [0.05, 0.05, 0.052], roughness: 0.9, ..MATTE };
    let lacquer = Material { albedo: [0.012, 0.012, 0.014], roughness: 0.35, metallic: 0.0, emissive: [0.0; 3], clearcoat: 1.0 };
    let gold = Material { albedo: [1.0, 0.68, 0.26], roughness: 0.2, metallic: 1.0, emissive: [0.0; 3], clearcoat: 0.0 };
    vec![
        prim(Shape::Plane, [0.0, 0.0, 0.0], [40.0, 1.0, 40.0], MATTE, 0.0),
        prim(Shape::Cube, [0.0, 6.0, -7.0], [40.0, 12.0, 0.2], wall, 0.0),
        prim(Shape::Cube, [0.0, 0.5, 0.0], [1.3, 1.0, 1.3], lacquer, 0.0),
        prim(Shape::Sphere, [0.0, 1.75, 0.0], [0.75; 3], gold, 0.3),
        Producer::Particles { count: 30_000, center: [0.0, 3.5, -0.5], extent: [5.0, 3.5, 5.0], size: 0.004, color: [0.7, 0.68, 0.64] },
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
            vertices.push(Vertex { position, normal: n });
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
            vertices.push(Vertex { position: n.map(|x| x * 0.5), normal: n });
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

fn dust(count: u32, center: Vec3, extent: Vec3, size: f32, color: Vec3) -> Vec<Particle> {
    let mut state = 0x2545_f491_4f6c_dd1du64;
    let mut next = move || {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        (state >> 40) as f32 / (1u64 << 24) as f32
    };
    (0..count)
        .map(|_| {
            let p: Vec3 = std::array::from_fn(|i| center[i] + (next() * 2.0 - 1.0) * extent[i]);
            Particle { pos_size: [p[0], p[1].max(0.02), p[2], size * (0.5 + next())], color: [color[0], color[1], color[2], 1.0] }
        })
        .collect()
}

/// A Forge renderer bound to one layer: its targets, history and the
/// geometry its producers registered.
pub(crate) struct ForgeLayer {
    forge: GhostForge,
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) format: wgpu::TextureFormat,
    cube: GpuMesh,
    ball: GpuMesh,
    meshes: HashMap<String, GpuMesh>,
    particles: Option<(wgpu::Buffer, u32, Producer)>,
    ambient: Ambient,
    /// Last frame's camera and model matrices, for velocity.
    prev: Option<(Camera, Vec<Mat4>)>,
}

impl ForgeLayer {
    pub(crate) fn new(device: &wgpu::Device, queue: &wgpu::Queue, width: u32, height: u32, format: wgpu::TextureFormat) -> Self {
        let (cv, ci) = cuboid();
        let (sv, si) = sphere(48, 96);
        let forge = GhostForge::with_output(device, queue, width.max(1), height.max(1), format);
        Self {
            forge,
            width,
            height,
            format,
            cube: GpuMesh::new(device, &cv, &ci),
            ball: GpuMesh::new(device, &sv, &si),
            meshes: HashMap::new(),
            particles: None,
            ambient: Ambient { sky: [0.004, 0.0045, 0.006], ground: [0.002, 0.0018, 0.0016], strips: 0.18 },
            prev: None,
        }
    }

    /// Geometry from another producer (a model, a LiDAR room), drawn by
    /// `mesh` producers with this id.
    pub(crate) fn set_mesh(&mut self, device: &wgpu::Device, id: &str, vertices: &[Vertex], indices: &[u32]) {
        self.meshes.insert(id.to_string(), GpuMesh::new(device, vertices, indices));
    }

    /// The studio (or a loaded HDRI) the surfaces reflect.
    pub(crate) fn set_environment(&mut self, environment: Environment) {
        self.forge.environment = environment;
    }

    /// Render `desc` at `time` seconds into `output` (this layer's format
    /// and size).
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn render(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        desc: &ForgeSceneDesc,
        time: f32,
        output: &wgpu::TextureView,
    ) {
        if desc.ambient != self.ambient {
            self.ambient = desc.ambient;
            self.forge.environment = Environment::studio(device, queue, &desc.ambient);
        }
        let wanted = desc.producers.iter().find(|p| matches!(p, Producer::Particles { .. }));
        match wanted {
            Some(p @ Producer::Particles { count, center, extent, size, color }) if *count > 0 => {
                if self.particles.as_ref().is_none_or(|(_, _, have)| have != p) {
                    use wgpu::util::DeviceExt;
                    let data = dust(*count, *center, *extent, *size, *color);
                    let buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                        label: Some("Forge Layer Particles"),
                        contents: bytemuck::cast_slice(&data),
                        usage: wgpu::BufferUsages::STORAGE,
                    });
                    self.particles = Some((buffer, *count, p.clone()));
                }
            }
            _ => self.particles = None,
        }
        let mut models = Vec::new();
        let mut meshes = Vec::new();
        for producer in &desc.producers {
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
                _ => continue,
            };
            let model = transform.at(time);
            let prev_model = self
                .prev
                .as_ref()
                .and_then(|(_, list)| list.get(models.len()).copied())
                .unwrap_or(model);
            models.push(model);
            meshes.push(MeshDraw { mesh, model, prev_model, material, casts_shadow });
        }
        let prev_camera = self.prev.as_ref().map_or(desc.camera, |(camera, _)| *camera);
        let scene = ForgeScene {
            camera: desc.camera,
            prev_camera,
            lights: desc.lights.clone(),
            fog: desc.fog,
            optics: desc.optics,
            ambient: desc.ambient,
            meshes,
            particles: self.particles.as_ref().map(|(buffer, count, _)| (buffer, *count)),
            time,
        };
        self.forge.render(device, queue, encoder, &scene, output);
        self.prev = Some((desc.camera, models));
    }
}

impl crate::App {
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
        let layer = self
            .forge_layers
            .entry(graph_layer.layer_id.clone())
            .or_insert_with(|| ForgeLayer::new(&renderer.device, &renderer.queue, target.width, target.height, format));
        if (layer.width, layer.height, layer.format) != (target.width, target.height, format) {
            *layer = ForgeLayer::new(&renderer.device, &renderer.queue, target.width, target.height, format);
        }
        let desc = ForgeSceneDesc::from_params(&graph_layer.params);
        let view = target.target_view("Forge Layer Output", 0);
        let mut encoder = renderer.device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some("Forge Layer") });
        layer.render(&renderer.device, &renderer.queue, &mut encoder, &desc, time, &view);
        renderer.generate_source_frame_mips(&mut encoder, slot);
        renderer.queue.submit([encoder.finish()]);
        renderer.mark_source_frame_slots_submitted([slot]);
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
    fn an_empty_description_is_the_default_studio() {
        let desc = ForgeSceneDesc::from_params(&serde_json::json!({}));
        assert_eq!(desc.lights.len(), 4);
        assert_eq!(desc.producers.len(), 5);
        assert_eq!(desc.pending().count(), 0);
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
        assert_eq!(desc.pending().collect::<Vec<_>>(), vec![("splat", "room-scan")]);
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
        for (frame, desc) in [&desc, &desc, &with_mesh].into_iter().enumerate() {
            let mut encoder = device.create_command_encoder(&Default::default());
            layer.render(device, &gpu.queue, &mut encoder, desc, frame as f32 / 60.0, &view);
            gpu.queue.submit([encoder.finish()]);
        }
        let _ = device.poll(wgpu::PollType::wait_indefinitely());
        assert!(pollster::block_on(scope.pop()).is_none(), "validation errors");
    }
}
