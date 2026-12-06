//! Look-development stills for sculpted SDF volumes and MPM matter, with
//! per-pass GPU ms. `forge_matter_stills_and_budget` is ignored (a
//! benchmark: run it on purpose); `GA_MATTER_STILL=<part of a name>` renders
//! one, `GA_FORGE_STILLS_DIR` picks the folder.

use super::camera::{Camera, Mat4, mul, rotation_x, rotation_y, scale, translation};
use super::depth::synthetic_performer;
use super::gbuffer::{GpuMesh, Material, MeshDraw};
use super::ibl::Environment;
use super::matter::Matter;
use super::mpm_solver::{Emitter, ForceField, GpuParticle, MpmDomain, MpmMaterial, MpmSolver, fill_where};
use super::sdf_volume::{Blend, Form, Look, Sculpt, SdfDesc, SdfVolume, Shape, adapter_r16_storage};
use super::{Ambient, FogSettings, ForgeScene, GhostForge, OpticsSettings, SpotLight, caption, read_texture, test_gpu};

const WIDTH: u32 = 1920;
const HEIGHT: u32 = 1080;

/// A dusk sky with a low sun and two tall softbox strips behind the
/// camera: what polished matter reflects.
fn dusk_hdri(sun_azimuth: f32, sun_elevation: f32, sun: f32, strips: f32) -> (u32, u32, Vec<f32>) {
    let (w, h) = (512u32, 256u32);
    let sun_dir = [sun_elevation.cos() * sun_azimuth.cos(), sun_elevation.sin(), sun_elevation.cos() * sun_azimuth.sin()];
    let mut out = Vec::with_capacity((w * h * 4) as usize);
    for y in 0..h {
        for x in 0..w {
            let (u, v) = ((x as f32 + 0.5) / w as f32, (y as f32 + 0.5) / h as f32);
            let theta = v * std::f32::consts::PI;
            let az = (u - 0.5) * std::f32::consts::TAU;
            let d = [theta.sin() * az.cos(), theta.cos(), theta.sin() * az.sin()];
            let elevation = d[1].clamp(-1.0, 1.0).asin();
            let mut c = if elevation >= 0.0 {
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
            let glow = (cos_sun.max(0.0)).powf(64.0) * 6.0 + (cos_sun.max(0.0)).powf(8.0) * 0.6;
            for (k, tint) in [1.0, 0.72, 0.45].iter().enumerate() {
                c[k] += (disc + glow) * tint;
            }
            // Two tall strips, opposite the sun, for crisp highlights.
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

fn compose(a: &Mat4, b: &Mat4) -> Mat4 {
    mul(a, b)
}

fn spot(position: [f32; 3], target: [f32; 3], color: [f32; 3], intensity: f32, angle: f32, softness: f32) -> SpotLight {
    SpotLight {
        position,
        target,
        color,
        intensity,
        outer_angle: angle,
        inner_angle: angle * 0.55,
        gobo: 0.0,
        gobo_scale: 1.0,
        softness,
        casts_shadow: true,
    }
}

struct SolverSetup {
    domain: MpmDomain,
    material: MpmMaterial,
    initial: Vec<GpuParticle>,
    capacity: u32,
    emitter: Option<Emitter>,
    fields: Vec<ForceField>,
}

type VolumeFn = Box<dyn Fn(f32) -> SdfDesc>;

struct MatterStill {
    name: &'static str,
    camera: Camera,
    lights: Vec<SpotLight>,
    fog: FogSettings,
    optics: OpticsSettings,
    sun: (f32, f32, f32, f32),
    /// Extra emissive / dark meshes beside the floor: (model, material).
    props: Vec<(Mat4, Material)>,
    volume: Option<([u32; 3], VolumeFn)>,
    solver: Option<Box<dyn Fn() -> SolverSetup>>,
    /// Sim frames (1/60 s) before the still.
    preroll: u32,
    /// The volume's time at the still.
    time: f32,
}

fn fog(density: f32, albedo: [f32; 3]) -> FogSettings {
    FogSettings { density, height_falloff: 0.22, anisotropy: 0.55, noise: 0.7, albedo, ambient: 0.04, ground: 0.0, far: 30.0 }
}

fn camera(position: [f32; 3], target: [f32; 3], focal: f32, f_stop: f32) -> Camera {
    let d = (0..3).map(|k| (position[k] - target[k]).powi(2)).sum::<f32>().sqrt();
    Camera { position, target, focal_length_mm: focal, f_stop, focus_distance: d, near: 0.05, far: 60.0, ..Camera::default() }
}

fn neon_strips(neon: impl Fn([f32; 3]) -> Material, backdrop: &[(Mat4, Material)]) -> Vec<(Mat4, Material)> {
    let mut p = backdrop.to_vec();
    for (x, z, rgb) in [(-0.9, -1.6, [9.0, 0.6, 3.2]), (-0.25, -2.1, [0.5, 4.0, 9.0]), (0.45, -1.8, [9.0, 4.2, 0.6]), (1.1, -2.4, [3.0, 0.6, 9.0])] {
        p.push((compose(&translation([x, 1.1, z]), &scale([0.035, 2.2, 0.035])), neon(rgb)));
    }
    p.push((compose(&translation([0.0, 0.08, -1.9]), &scale([3.0, 0.03, 0.03])), neon([6.0, 5.0, 4.0])));
    p
}

/// Twisted column, ring and drops caught mid smooth-union, in clear dispersive glass.
fn morph_glass(t: f32) -> SdfDesc {
    SdfDesc {
        min: [-0.85, 0.15, -0.85],
        max: [0.85, 1.85, 0.85],
        forms: vec![
            // A twisted column melting into a ring and two drops:
            // caught halfway through the smooth union.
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
fn gyroid_glass(t: f32) -> SdfDesc {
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

/// A dark basalt plinth with a basin, for pours.
fn plinth(t: f32) -> SdfDesc {
    SdfDesc {
        min: [-1.0, 0.0, -1.0],
        max: [1.0, 1.5, 1.0],
        forms: vec![
            Form::new(Shape::TwistBox { half: [0.26, 0.62, 0.22], round: 0.06, twist: 0.9 }, [0.0, 0.62, 0.0]),
            Form::new(Shape::Blob { radius: 0.3, bumps: 0.06, frequency: 3.0 }, [0.02, 1.2, 0.0]).blend(Blend::Union, 0.26),
            Form::new(Shape::Sphere { radius: 0.55 }, [0.0, -0.22, 0.0]).blend(Blend::Union, 0.28),
            Form::new(Shape::Torus { major: 0.84, minor: 0.07 }, [0.0, 0.07, 0.0]).blend(Blend::Union, 0.06),
        ],
        sculpt: Sculpt { curl: 0.035, curl_frequency: 1.5, curl_speed: 0.06, erosion: 0.02, erosion_frequency: 7.0, ..Sculpt::default() },
        look: Look { albedo: [0.035, 0.033, 0.032], roughness: 0.42, bump: 0.3, bump_frequency: 26.0, ..Look::default() },
        casts_shadow: true,
        time: t,
        depth: None,
    }
}

fn stills() -> Vec<MatterStill> {
    let wall = Material { albedo: [0.03, 0.03, 0.032], roughness: 0.9, metallic: 0.0, emissive: [0.0; 3], clearcoat: 0.0 };
    let neon = |rgb: [f32; 3]| Material { albedo: [0.0; 3], roughness: 0.5, metallic: 0.0, emissive: rgb, clearcoat: 0.0 };
    let backdrop = vec![(compose(&translation([0.0, 4.0, -6.0]), &scale([30.0, 8.0, 0.2])), wall)];
    let glass_lights = || {
        vec![
            spot([-1.8, 4.4, 1.2], [0.0, 0.8, 0.0], [1.0, 0.96, 0.9], 2200.0, 0.2, 1.2),
            spot([0.4, 5.0, -2.6], [0.0, 0.8, 0.0], [0.85, 0.9, 1.0], 2600.0, 0.16, 1.2),
        ]
    };
    // 2 substeps of slow motion (0.2x): molten metal pours like syrup.
    let pour_domain = MpmDomain { origin: [-1.0, 0.0, -1.0], dx: 0.0125, dims: [160, 192, 160], substeps: 2, gravity: 9.8, time_scale: 0.2 };
    vec![
        MatterStill {
            name: "v2-01-dispersive-gyroid-glass",
            camera: camera([0.5, 1.05, 3.1], [0.0, 0.8, 0.0], 50.0, 2.8),
            lights: glass_lights(),
            fog: fog(0.025, [0.9, 0.9, 1.0]),
            optics: OpticsSettings { exposure: 1.3, bloom: 0.09, streak: 0.06, ..OpticsSettings::default() },
            sun: (0.4, 0.1, 400.0, 3.0),
            props: neon_strips(neon, &backdrop),
            volume: Some(([176, 176, 176], Box::new(gyroid_glass))),
            solver: None,
            preroll: 0,
            time: 0.0,
        },
        MatterStill {
            name: "v2-02-anodised-morph",
            camera: camera([0.0, 1.55, 3.5], [0.0, 1.45, 0.0], 50.0, 2.8),
            lights: vec![
                spot([-2.4, 4.8, 1.6], [0.0, 1.4, 0.0], [1.0, 0.97, 0.94], 2600.0, 0.2, 1.4),
                spot([1.2, 4.0, -3.4], [0.0, 1.5, 0.0], [0.9, 0.95, 1.0], 3600.0, 0.18, 1.2),
                spot([3.0, 0.6, 1.2], [0.0, 1.5, 0.0], [1.0, 0.55, 0.35], 900.0, 0.14, 1.6),
                spot([-3.2, 0.9, -1.0], [0.0, 1.5, 0.0], [0.35, 0.7, 1.0], 900.0, 0.14, 1.6),
            ],
            fog: fog(0.015, [0.85, 0.88, 1.0]),
            optics: OpticsSettings { exposure: 1.5, bloom: 0.035, streak: 0.0, ..OpticsSettings::default() },
            sun: (1.1, 0.25, 110.0, 4.0),
            props: backdrop.clone(),
            volume: Some((
                [160, 160, 160],
                Box::new(|t| SdfDesc {
                    min: [-1.1, 0.4, -1.1],
                    max: [1.1, 2.6, 1.1],
                    forms: vec![
                        Form::new(Shape::Blob { radius: 0.34, bumps: 0.03, frequency: 2.5 }, [0.0, 1.5, 0.0]).orbit(0.12, 0.7, 0.0),
                        Form::new(Shape::Sphere { radius: 0.21 }, [0.42, 1.72, 0.1]).orbit(0.22, 0.9, 1.1).blend(Blend::Union, 0.32),
                        Form::new(Shape::Sphere { radius: 0.17 }, [-0.4, 1.28, 0.15]).orbit(0.25, 1.1, 2.3).blend(Blend::Union, 0.3),
                        Form::new(Shape::Sphere { radius: 0.24 }, [0.15, 1.0, -0.2]).orbit(0.2, 0.8, 4.0).blend(Blend::Union, 0.34),
                        Form::new(Shape::Sphere { radius: 0.13 }, [-0.25, 1.95, -0.1]).orbit(0.3, 1.3, 5.1).blend(Blend::Union, 0.26),
                        Form::new(Shape::Torus { major: 0.66, minor: 0.075 }, [0.0, 1.5, 0.0]).rotate([1.0, 0.2, 0.4], 1.05).spin(0.3).blend(Blend::Union, 0.24),
                    ],
                    sculpt: Sculpt { curl: 0.07, curl_frequency: 1.7, curl_speed: 0.25, ..Sculpt::default() },
                    // Anodised titanium: a high-index oxide film over grey metal.
                    // Both reflections are strong, so interference swings the
                    // colour hard; the oxide thickness drifts across the form.
                    look: Look { albedo: [0.4, 0.4, 0.42], roughness: 0.06, metallic: 1.0, film_nm: 210.0, film_ior: 2.4, film_swirl: 150.0, ..Look::default() },
                    casts_shadow: true,
                    time: t,
                    depth: None,
                }),
            )),
            solver: None,
            preroll: 0,
            time: 2.4,
        },
        MatterStill {
            name: "v2-03-glass-mid-morph",
            camera: camera([0.4, 1.15, 3.2], [0.0, 0.95, 0.0], 50.0, 2.8),
            lights: glass_lights(),
            fog: fog(0.02, [0.9, 0.9, 1.0]),
            optics: OpticsSettings { exposure: 1.3, bloom: 0.08, streak: 0.04, ..OpticsSettings::default() },
            sun: (0.6, 0.12, 380.0, 3.0),
            props: neon_strips(neon, &backdrop),
            volume: Some((
                [160, 176, 160],
                Box::new(morph_glass),
            )),
            solver: None,
            preroll: 0,
            time: 1.6,
        },
        MatterStill {
            name: "v2-04-molten-gold-pour",
            camera: camera([2.1, 1.05, 3.6], [0.0, 0.75, 0.0], 40.0, 4.0),
            lights: vec![
                spot([-2.2, 5.2, -3.6], [0.0, 0.8, 0.0], [1.0, 0.72, 0.42], 3800.0, 0.22, 1.4),
                spot([0.15, 6.0, 0.6], [0.0, 1.0, 0.0], [1.0, 0.93, 0.8], 1800.0, 0.12, 1.2),
                spot([3.4, 2.6, 3.8], [0.0, 0.8, 0.0], [0.42, 0.55, 0.9], 900.0, 0.3, 2.0),
            ],
            fog: fog(0.02, [1.0, 0.82, 0.62]),
            optics: OpticsSettings { exposure: 1.3, bloom: 0.08, streak: 0.0, ..OpticsSettings::default() },
            sun: (-2.2, 0.05, 120.0, 2.5),
            props: backdrop.clone(),
            volume: Some(([144, 112, 144], Box::new(plinth))),
            solver: Some(Box::new(move || {
                let domain = pour_domain;
                // A pool already in the basin, and the stream feeding it.
                let initial = fill_where(&domain, [-0.8, 0.03, -0.8], [0.8, 0.09, 0.8], [0.0; 3], 0x60_1d, |p| {
                    let r = (p[0] * p[0] + p[2] * p[2]).sqrt();
                    r > 0.6 && r < 0.77
                });
                SolverSetup {
                    domain,
                    material: MpmMaterial::liquid_gold(),
                    capacity: initial.len() as u32 + 600_000,
                    initial,
                    emitter: Some(Emitter { position: [0.06, 2.2, 0.02], velocity: [0.0, -1.3, 0.0], radius: 0.075, rate: 0.0 }),
                    fields: Vec::new(),
                }
            })),
            preroll: 170,
            time: 1.0,
        },
        MatterStill {
            name: "v2-05-viscous-ink",
            camera: camera([1.6, 1.1, 3.2], [0.0, 0.7, 0.0], 45.0, 4.0),
            lights: vec![
                spot([-2.0, 4.6, 1.8], [0.0, 0.7, 0.0], [1.0, 0.97, 0.94], 2600.0, 0.22, 1.3),
                spot([1.6, 4.4, -2.8], [0.0, 0.8, 0.0], [0.85, 0.9, 1.0], 2400.0, 0.2, 1.3),
            ],
            fog: fog(0.012, [0.95, 0.95, 1.0]),
            optics: OpticsSettings { exposure: 1.2, bloom: 0.05, streak: 0.0, ..OpticsSettings::default() },
            sun: (0.8, 0.3, 60.0, 4.0),
            props: backdrop.clone(),
            volume: Some((
                [128, 112, 128],
                Box::new(|t| SdfDesc {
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
                }),
            )),
            solver: Some(Box::new(move || SolverSetup {
                domain: MpmDomain { origin: [-0.9, 0.0, -0.9], dims: [144, 160, 144], ..pour_domain },
                material: MpmMaterial::viscous_ink(),
                initial: Vec::new(),
                capacity: 600_000,
                emitter: Some(Emitter { position: [0.04, 1.8, 0.03], velocity: [0.0, -0.9, 0.0], radius: 0.07, rate: 0.0 }),
                fields: Vec::new(),
            })),
            preroll: 300,
            time: 0.0,
        },
        MatterStill {
            name: "v2-06-gold-through-glass",
            camera: camera([0.4, 1.15, 3.2], [0.0, 0.95, 0.0], 50.0, 2.8),
            lights: {
                let mut l = glass_lights();
                l.push(spot([2.6, 2.4, 2.8], [0.0, 0.8, 0.0], [1.0, 0.7, 0.4], 900.0, 0.25, 1.8));
                l
            },
            fog: fog(0.02, [0.9, 0.9, 1.0]),
            optics: OpticsSettings { exposure: 1.3, bloom: 0.09, streak: 0.04, ..OpticsSettings::default() },
            sun: (0.4, 0.1, 400.0, 3.0),
            props: neon_strips(neon, &backdrop),
            volume: Some(([160, 176, 160], Box::new(morph_glass))),
            solver: Some(Box::new(move || SolverSetup {
                // Gold poured just behind the lattice, seen bent through the glass.
                domain: MpmDomain { origin: [-0.8, 0.0, -1.3], dims: [128, 160, 168], ..pour_domain },
                material: MpmMaterial::liquid_gold(),
                initial: Vec::new(),
                capacity: 600_000,
                emitter: Some(Emitter { position: [0.22, 1.95, -0.5], velocity: [0.0, -1.2, 0.0], radius: 0.1, rate: 0.0 }),
                fields: Vec::new(),
            })),
            preroll: 260,
            time: 1.6,
        },
    ]
}

#[test]
#[ignore = "benchmark: writes the matter look-development stills with per-pass ms"]
fn forge_matter_stills_and_budget() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    let device = &gpu.device;
    let queue = &gpu.queue;
    let scope = device.push_error_scope(wgpu::ErrorFilter::Validation);
    let dir = std::env::var("GA_FORGE_STILLS_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|_| std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/forge-stills"));
    std::fs::create_dir_all(&dir).unwrap();
    let only = std::env::var("GA_MATTER_STILL").ok();
    let r16 = adapter_r16_storage(&gpu.adapter);
    let output = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("Forge Matter Still"),
        size: wgpu::Extent3d { width: WIDTH, height: HEIGHT, depth_or_array_layers: 1 },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: super::optics::OUTPUT_FORMAT,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let output_view = output.create_view(&Default::default());
    let (cube_v, cube_i) = super::layer::cuboid();
    let cube = GpuMesh::new(device, &cube_v, &cube_i);
    let floor_mat = Material { albedo: [0.02, 0.019, 0.018], roughness: 0.22, metallic: 0.0, emissive: [0.0; 3], clearcoat: 0.6 };
    let floor_model = compose(&translation([0.0, -0.05, 0.0]), &scale([40.0, 0.1, 40.0]));
    let ambient = Ambient { sky: [0.004, 0.0045, 0.006], ground: [0.002, 0.0018, 0.0016], strips: 0.18 };
    let _ = (rotation_x(0.0), rotation_y(0.0));

    for still in stills() {
        if only.as_deref().is_some_and(|o| !still.name.contains(o)) {
            continue;
        }
        let mut forge = GhostForge::new(device, queue, WIDTH, HEIGHT);
        let (hw, hh, hdri) = dusk_hdri(still.sun.0, still.sun.1, still.sun.2, still.sun.3);
        forge.environment = Environment::from_equirect(device, queue, hw, hh, &hdri, 1.0, 0.0);
        let mut matter = Matter::new(device, &forge);
        let mut volume = still.volume.as_ref().map(|(dims, _)| SdfVolume::new(device, &matter.sdf, *dims, r16));
        if let (Some(v), Some((_, make))) = (volume.as_mut(), still.volume.as_ref())
            && let Some(depth) = make(0.0).depth
        {
            let (dw, dh) = (512u32, 384u32);
            let _ = depth;
            v.set_depth(device, queue, dw, dh, &synthetic_performer(dw, dh, 3.0));
        }
        let mut solver = still.solver.as_ref().map(|make| {
            let setup = make();
            let mut s = MpmSolver::new(device, setup.domain, setup.material, &setup.initial, setup.capacity);
            s.emitter = setup.emitter;
            s.fields = setup.fields;
            s
        });
        let volume_desc = |t: f32| still.volume.as_ref().map(|(_, make)| make(t));
        // Pre-roll the matter (the volume holds still as the collider).
        let started = std::time::Instant::now();
        let preroll = std::env::var("GA_MATTER_PREROLL").ok().and_then(|v| v.parse().ok()).unwrap_or(still.preroll);
        for frame in 0..preroll {
            let mut encoder = device.create_command_encoder(&Default::default());
            if frame == 0
                && let (Some(v), Some(desc)) = (volume.as_mut(), volume_desc(still.time))
            {
                v.update(queue, &desc);
                v.encode_build(&mut encoder);
            }
            if let Some(s) = solver.as_mut() {
                s.encode_frame(device, queue, &mut encoder, volume.as_ref());
            }
            queue.submit([encoder.finish()]);
            if frame % 8 == 7 {
                let _ = device.poll(wgpu::PollType::wait_indefinitely());
            }
        }
        let _ = device.poll(wgpu::PollType::wait_indefinitely());
        eprintln!("[forge-matter] {}: pre-rolled {} frames in {:.1} s", still.name, still.preroll, started.elapsed().as_secs_f64());

        let meshes = || {
            let mut list = vec![MeshDraw { mesh: &cube, model: floor_model, prev_model: floor_model, material: floor_mat, casts_shadow: true }];
            for (model, material) in &still.props {
                list.push(MeshDraw { mesh: &cube, model: *model, prev_model: *model, material: *material, casts_shadow: material.emissive == [0.0; 3] });
            }
            list
        };
        let aspect = WIDTH as f32 / HEIGHT as f32;
        let focal_px = HEIGHT as f32 * 0.5 / (still.camera.fov_y(aspect) * 0.5).tan();
        // cut 0: scene only; 1: + volume build and draw; 2: + MPM sim; 3: + MPM draw.
        let frame = |forge: &mut GhostForge, matter: &mut Matter, volume: &mut Option<SdfVolume>, solver: &mut Option<MpmSolver>, t: f32, cut: u32, step: bool| {
            let mut encoder = device.create_command_encoder(&Default::default());
            let mut vols = Vec::new();
            if cut >= 1
                && let (Some(v), Some(desc)) = (volume.as_mut(), volume_desc(t))
            {
                v.update(queue, &desc);
                v.encode_build(&mut encoder);
            }
            if cut >= 2 && step
                && let Some(s) = solver.as_mut()
            {
                s.encode_frame(device, queue, &mut encoder, volume.as_ref());
            }
            if cut >= 1
                && let Some(v) = volume.as_ref()
            {
                vols.push(v);
            }
            let sols: Vec<&MpmSolver> = if cut >= 3 { solver.iter().collect() } else { Vec::new() };
            let scene = ForgeScene {
                camera: still.camera,
                prev_camera: still.camera,
                lights: still.lights.clone(),
                fog: still.fog,
                optics: still.optics,
                ambient,
                meshes: meshes(),
                particles: None,
                swarm: None,
                time: t,
            };
            {
                let prepared = forge.prepare(device, queue, &scene);
                matter.encode_surfaces(device, queue, &mut encoder, forge, &prepared, &still.lights, &vols, &sols, focal_px);
                forge.encode_fog(device, &mut encoder, &prepared);
            }
            forge.encode_optics(device, &mut encoder, &output_view);
            queue.submit([encoder.finish()])
        };
        // The still: the fog history settles over held frames.
        forge.reset_history();
        for k in 0..24 {
            frame(&mut forge, &mut matter, &mut volume, &mut solver, still.time, 3, k == 23);
        }
        let _ = device.poll(wgpu::PollType::wait_indefinitely());
        let mut pixels = read_texture(&gpu, &output, 4);

        // Per-stage GPU ms by difference: the fastest of several pipelined
        // blocks at each cut (the GPU is shared with other work).
        let mut cut_ms = [0.0f64; 4];
        for (cut, ms_out) in cut_ms.iter_mut().enumerate() {
            *ms_out = f64::MAX;
            for _block in 0..5 {
                let frames = 8;
                let mut in_flight = std::collections::VecDeque::new();
                let _ = device.poll(wgpu::PollType::wait_indefinitely());
                let start = std::time::Instant::now();
                for f in 0..frames {
                    in_flight.push_back(frame(&mut forge, &mut matter, &mut volume, &mut solver, still.time + f as f32 / 60.0, cut as u32, true));
                    if in_flight.len() > 2 {
                        let index = in_flight.pop_front().unwrap();
                        let _ = device.poll(wgpu::PollType::Wait { submission_index: Some(index), timeout: None });
                    }
                }
                let _ = device.poll(wgpu::PollType::wait_indefinitely());
                *ms_out = ms_out.min(start.elapsed().as_secs_f64() * 1000.0 / frames as f64);
            }
        }
        let sdf_ms = (cut_ms[1] - cut_ms[0]).max(0.0);
        let sim_ms = (cut_ms[2] - cut_ms[1]).max(0.0);
        let draw_ms = (cut_ms[3] - cut_ms[2]).max(0.0);
        let new_ms = sdf_ms + sim_ms + draw_ms;
        let particles = solver.as_ref().map_or(0, |s| s.active);
        let substeps = solver.as_ref().map_or(0, |s| s.substeps());
        let grid = volume.as_ref().map_or(String::from("-"), |v| format!("{}X{}X{}", v.dims[0], v.dims[1], v.dims[2]));
        eprintln!(
            "[forge-matter] {}: full frame {:.2} ms; new passes {new_ms:.2} ms = SDF build+draw {sdf_ms:.2}, MPM sim {sim_ms:.2}, MPM draw {draw_ms:.2}; {particles} particles x {substeps} substeps; volume {grid}",
            still.name, cut_ms[3]
        );
        for e in gpu.errors.lock().unwrap().iter().take(3) {
            eprintln!("[forge-matter] GPU error: {e}");
        }
        let mean = pixels.iter().step_by(4).map(|&v| v as f64).sum::<f64>() / (WIDTH * HEIGHT) as f64;
        assert!(mean > 1.0 && mean < 220.0, "{} is blank or blown out (mean {mean})", still.name);
        let mut text = format!(
            "NEW PASSES {new_ms:.1} MS (SDF {sdf_ms:.1} / MPM SIM {sim_ms:.1} / MPM DRAW {draw_ms:.1}) - FRAME {:.1} MS - SDF {grid}",
            cut_ms[3]
        );
        if particles > 0 {
            text.push_str(&format!(" - {:.2}M PARTICLES X {substeps} SUBSTEPS", particles as f64 / 1e6));
        }
        text.push_str(&format!(" - {}", still.name.to_uppercase()));
        caption(&mut pixels, WIDTH, HEIGHT, &text);
        let path = dir.join(format!("{}.png", still.name));
        image::save_buffer(&path, &pixels, WIDTH, HEIGHT, image::ColorType::Rgba8).unwrap();
        eprintln!("[forge-matter] wrote {}", path.display());
    }
    let _ = device.poll(wgpu::PollType::wait_indefinitely());
    let scoped = pollster::block_on(scope.pop());
    assert!(scoped.is_none(), "validation error: {scoped:?}");
    assert!(gpu.errors.lock().unwrap().is_empty(), "uncaptured errors: {:?}", gpu.errors.lock().unwrap());
}
