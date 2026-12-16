//! Look-development stills for sculpted SDF volumes and MPM matter, with
//! per-pass GPU ms. `forge_matter_stills_and_budget` is ignored (a
//! benchmark: run it on purpose); `GA_MATTER_STILL=<part of a name>` renders
//! one, `GA_FORGE_STILLS_DIR` picks the folder.

use super::gbuffer::Finish;
use super::camera::{Camera, Mat4, mul, rotation_x, rotation_y, scale, translation};
use super::depth::synthetic_performer;
use super::gbuffer::{GpuMesh, Material, MeshDraw};
use super::ibl::Environment;
use super::matter::Matter;
use super::mpm_solver::{Emitter, ForceField, GpuParticle, MpmDomain, MpmMaterial, MpmSolver};
use super::matter_layer::{POUR_DOMAIN, dark_plinth, dusk_hdri, gyroid_glass, ink_form, morph_glass};
use super::sdf_volume::{SdfDesc, SdfVolume, adapter_r16_storage};
use super::{Ambient, FogSettings, ForgeScene, GhostForge, OpticsSettings, SpotLight, caption, read_texture, test_gpu};

const WIDTH: u32 = 1920;
const HEIGHT: u32 = 1080;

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
    /// Sun azimuth, elevation, intensity, strip brightness; negative
    /// intensity: a dark studio (no dusk horizon) with the same strips.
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

fn stills() -> Vec<MatterStill> {
    let wall = Material { albedo: [0.03, 0.03, 0.032], roughness: 0.9, metallic: 0.0, emissive: [0.0; 3], clearcoat: 0.0, fade: 0.0, finish: Finish::NONE };
    let neon = |rgb: [f32; 3]| Material { albedo: [0.0; 3], roughness: 0.5, metallic: 0.0, emissive: rgb, clearcoat: 0.0, fade: 0.0, finish: Finish::NONE };
    let backdrop = vec![(compose(&translation([0.0, 4.0, -6.0]), &scale([30.0, 8.0, 0.2])), wall)];
    let glass_lights = || {
        vec![
            spot([-1.8, 4.4, 1.2], [0.0, 0.8, 0.0], [1.0, 0.96, 0.9], 2200.0, 0.2, 1.2),
            spot([0.4, 5.0, -2.6], [0.0, 0.8, 0.0], [0.85, 0.9, 1.0], 2600.0, 0.16, 1.2),
        ]
    };
    let pour_domain = POUR_DOMAIN;
    vec![
        MatterStill {
            name: "v4-01-dispersive-gyroid-glass",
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
            name: "v4-02-glass-mid-morph",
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
            name: "v4-03-molten-gold-pour",
            camera: camera([2.0, 0.85, 3.3], [0.0, 0.55, 0.0], 40.0, 3.8),
            lights: vec![
                spot([-2.2, 5.2, -3.6], [0.0, 0.8, 0.0], [1.0, 0.72, 0.42], 3800.0, 0.22, 1.4),
                spot([0.15, 6.0, 0.6], [0.0, 1.0, 0.0], [1.0, 0.93, 0.8], 1800.0, 0.12, 1.2),
                spot([3.4, 2.6, 3.8], [0.0, 0.8, 0.0], [0.42, 0.55, 0.9], 900.0, 0.3, 2.0),
            ],
            fog: fog(0.004, [1.0, 0.82, 0.62]),
            optics: OpticsSettings { exposure: 0.9, bloom: 0.06, streak: 0.0, ..OpticsSettings::default() },
            sun: (1.28, 0.35, -40.0, 5.0),
            props: backdrop.clone(),
            volume: Some(([144, 64, 144], Box::new(dark_plinth))),
            solver: Some(Box::new(move || {
                let domain = pour_domain;
                // The stream builds its own pool on the slab.
                let initial = Vec::new();
                SolverSetup {
                    domain,
                    material: MpmMaterial::liquid_gold(),
                    capacity: initial.len() as u32 + 600_000,
                    initial,
                    emitter: Some(Emitter { position: [0.06, 2.2, 0.02], velocity: [0.0, -1.3, 0.0], radius: 0.075, rate: 0.0, extent: [0.0; 3], inside: false }),
                    fields: Vec::new(),
                }
            })),
            preroll: 300,
            time: 1.0,
        },
        MatterStill {
            name: "v4-04-viscous-ink",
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
                Box::new(ink_form),
            )),
            solver: Some(Box::new(move || SolverSetup {
                domain: MpmDomain { origin: [-0.9, 0.0, -0.9], dims: [144, 160, 144], ..pour_domain },
                material: MpmMaterial::viscous_ink(),
                initial: Vec::new(),
                capacity: 600_000,
                emitter: Some(Emitter { position: [0.04, 1.8, 0.03], velocity: [0.0, -0.9, 0.0], radius: 0.07, rate: 0.0, extent: [0.0; 3], inside: false }),
                fields: Vec::new(),
            })),
            preroll: 300,
            time: 0.0,
        },
        MatterStill {
            name: "v4-05-gold-over-glass",
            camera: camera([0.4, 1.15, 3.2], [0.0, 0.95, 0.0], 50.0, 2.8),
            lights: {
                let mut l = glass_lights();
                l.push(spot([2.6, 2.4, 2.8], [0.0, 0.8, 0.0], [1.0, 0.7, 0.4], 900.0, 0.25, 1.8));
                l
            },
            fog: fog(0.02, [0.9, 0.9, 1.0]),
            optics: OpticsSettings { exposure: 1.0, bloom: 0.06, streak: 0.0, ..OpticsSettings::default() },
            sun: (0.4, 0.1, 150.0, 3.0),
            props: neon_strips(neon, &backdrop),
            volume: Some(([160, 176, 160], Box::new(morph_glass))),
            solver: Some(Box::new(move || SolverSetup {
                // Gold poured over the glass sheets down the form; what runs
                // behind it is seen bent through the glass.
                domain: MpmDomain { origin: [-0.85, 0.0, -0.85], dims: [136, 176, 136], ..pour_domain },
                material: MpmMaterial::liquid_gold(),
                initial: Vec::new(),
                capacity: 600_000,
                emitter: Some(Emitter { position: [0.3, 2.1, 0.05], velocity: [0.0, -1.0, 0.0], radius: 0.04, rate: 0.0, extent: [0.0; 3], inside: false }),
                fields: Vec::new(),
            })),
            preroll: 130,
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
    let floor_mat = Material { albedo: [0.02, 0.019, 0.018], roughness: 0.22, metallic: 0.0, emissive: [0.0; 3], clearcoat: 0.6, fade: 0.0, finish: Finish::NONE };
    let floor_model = compose(&translation([0.0, -0.05, 0.0]), &scale([40.0, 0.1, 40.0]));
    let ambient = Ambient { sky: [0.004, 0.0045, 0.006], ground: [0.002, 0.0018, 0.0016], strips: 0.18 };
    let _ = (rotation_x(0.0), rotation_y(0.0));

    // GA_CORE_PASS_TIMING=1: real GPU ms per pass from timestamp queries.
    let timed = std::env::var("GA_CORE_PASS_TIMING").is_ok_and(|v| v == "1");
    if timed {
        crate::pass_timing::init(device, queue);
    }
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
            let mut list = vec![MeshDraw { mesh: &cube, model: floor_model, prev_model: floor_model, material: floor_mat, casts_shadow: true, look: None, texture: None }];
            for (model, material) in &still.props {
                list.push(MeshDraw { mesh: &cube, model: *model, prev_model: *model, material: *material, casts_shadow: material.emissive == [0.0; 3], look: None, texture: None });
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
                particle_systems: Vec::new(),
                splats: Vec::new(),
                fields: Vec::new(),
                time: t,
            };
            {
                let prepared = forge.prepare(device, queue, &scene);
                matter.encode_surfaces(device, queue, &mut encoder, forge, &prepared, &still.lights, &vols, &sols, focal_px, true);
                forge.encode_fog(device, &mut encoder, &prepared);
            }
            forge.encode_optics(device, &mut encoder, &output_view);
            crate::pass_timing::resolve(&mut encoder);
            let index = queue.submit([encoder.finish()]);
            crate::pass_timing::after_submit();
            index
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
        if timed {
            // Per-pass GPU timestamps, averaged over frames: the scene alone
            // (cut 0) against everything (cut 3). Printed for discrete GPUs.
            let mut run = |cut: u32| {
                let _ = device.poll(wgpu::PollType::wait_indefinitely());
                crate::pass_timing::begin_frame(true);
                let before = crate::pass_timing::report();
                for f in 0..30 {
                    crate::pass_timing::begin_frame(true);
                    frame(&mut forge, &mut matter, &mut volume, &mut solver, still.time + f as f32 / 60.0, cut, true);
                    let _ = device.poll(wgpu::PollType::wait_indefinitely());
                }
                crate::pass_timing::begin_frame(true);
                let after = crate::pass_timing::report();
                let (Some(before), Some(after)) = (before, after) else { return std::collections::BTreeMap::new() };
                let frames = (after.frames - before.frames).max(1) as f64;
                after
                    .passes
                    .iter()
                    .map(|(name, (ms, _))| (name.clone(), (ms - before.passes.get(name).map_or(0.0, |p| p.0)) / frames))
                    .collect::<std::collections::BTreeMap<String, f64>>()
            };
            let base = run(0);
            let full = run(3);
            let get = |m: &std::collections::BTreeMap<String, f64>, k: &str| m.get(k).copied().unwrap_or(0.0);
            for (name, ms) in &full {
                eprintln!("[forge-matter]   gpu {name}: {ms:.2} ms (scene only {:.2})", get(&base, name));
            }
            // Not summed into the caption: on Apple GPUs pass timestamps
            // overlap (tile-based passes straddle work before them).
        }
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

/// Glass over the user's own picture: the morphing glass with no room, its
/// backdrop a picture (`backdrop.rs`) that it refracts, and an environment
/// made from the same picture for its reflections. One still per picture in
/// `GA_GLASS_INPUTS` (a folder of PNG/JPG) per shot, into `GA_FORGE_STILLS_DIR`.
#[test]
#[ignore = "look development: glass over a layer's picture"]
fn forge_glass_over_layer_stills() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    let Ok(inputs) = std::env::var("GA_GLASS_INPUTS") else {
        eprintln!("GA_GLASS_INPUTS not set: skipped");
        return;
    };
    let device = &gpu.device;
    let queue = &gpu.queue;
    let dir = std::env::var("GA_FORGE_STILLS_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|_| std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/forge-stills"));
    std::fs::create_dir_all(&dir).unwrap();
    let r16 = adapter_r16_storage(&gpu.adapter);
    let output = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("Forge Glass Still"),
        size: wgpu::Extent3d { width: WIDTH, height: HEIGHT, depth_or_array_layers: 1 },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: super::optics::OUTPUT_FORMAT,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let output_view = output.create_view(&Default::default());
    let ambient = Ambient { sky: [0.0; 3], ground: [0.0; 3], strips: 0.0 };
    let gain: f32 = std::env::var("GA_GLASS_GAIN").ok().and_then(|v| v.parse().ok()).unwrap_or(1.0);
    let clear = |t: f32| {
        let mut d = morph_glass(t);
        d.look.absorption = [0.06, 0.05, 0.04];
        d.look.dispersion = std::env::var("GA_GLASS_DISPERSION").ok().and_then(|v| v.parse().ok()).unwrap_or(0.03);
        d.casts_shadow = false;
        d
    };
    // (name, camera, form, time)
    type Shot = (&'static str, Camera, Box<dyn Fn(f32) -> SdfDesc>, f32);
    let shots: Vec<Shot> = vec![
        ("mid", camera([0.35, 1.0, 3.0], [0.0, 1.0, 0.0], 50.0, 16.0), Box::new(clear), 1.6),
        ("close", camera([0.2, 1.0, 1.75], [0.05, 1.0, 0.0], 45.0, 16.0), Box::new(clear), 2.6),
        ("tinted", camera([0.35, 1.0, 3.0], [0.0, 1.0, 0.0], 50.0, 16.0), Box::new(morph_glass), 4.2),
    ];
    // No spot lights: their pin-point highlights read as cheap; the glass
    // reflects the picture's own world instead.
    let lights: Vec<SpotLight> = Vec::new();
    let mut files: Vec<_> = std::fs::read_dir(&inputs).unwrap().filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().is_some_and(|x| x == "png" || x == "jpg" || x == "jpeg")).collect();
    files.sort();
    for file in files {
        let picture = image::open(&file).unwrap().to_rgba8();
        let (pw, ph) = picture.dimensions();
        let texture = {
            use wgpu::util::DeviceExt;
            device.create_texture_with_data(queue, &wgpu::TextureDescriptor {
                label: Some("Glass Backdrop Picture"),
                size: wgpu::Extent3d { width: pw, height: ph, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba8UnormSrgb,
                usage: wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            }, wgpu::util::TextureDataOrder::LayerMajor, picture.as_raw())
        };
        let picture_view = texture.create_view(&Default::default());
        // The reflections' world: the picture wrapped round (mirrored at the
        // seam), linear, dimmed toward the poles.
        let (ew, eh) = (512u32, 256u32);
        let small = image::imageops::resize(&picture, ew / 2, eh, image::imageops::FilterType::Triangle);
        let mut hdri = Vec::with_capacity((ew * eh * 4) as usize);
        for y in 0..eh {
            let pole = (std::f32::consts::PI * (y as f32 + 0.5) / eh as f32).sin().powf(0.6);
            for x in 0..ew {
                let sx = if x < ew / 2 { x } else { ew - 1 - x };
                let p = small.get_pixel(sx, y);
                for c in 0..3 {
                    hdri.push((p[c] as f32 / 255.0).powf(2.2) * pole * gain);
                }
                hdri.push(1.0);
            }
        }
        let stem = file.file_stem().unwrap().to_string_lossy().to_string();
        for (shot, cam, form, t) in &shots {
            let mut forge = GhostForge::new(device, queue, WIDTH, HEIGHT);
            forge.environment = Environment::from_equirect(device, queue, ew, eh, &hdri, 1.0, 0.0);
            let mut matter = Matter::new(device, &forge);
            matter.backdrop.set(device, queue, Some(&picture_view), [pw, ph], [WIDTH, HEIGHT], gain);
            let desc = form(*t);
            let res: u32 = std::env::var("GA_GLASS_RES").ok().and_then(|v| v.parse().ok()).unwrap_or(224);
            let mut volume = SdfVolume::new(device, &matter.sdf, [res, res, res], r16);
            volume.over_backdrop = true;
            let aspect = WIDTH as f32 / HEIGHT as f32;
            let focal_px = HEIGHT as f32 * 0.5 / (cam.fov_y(aspect) * 0.5).tan();
            forge.reset_history();
            for k in 0..12 {
                let mut encoder = device.create_command_encoder(&Default::default());
                volume.update(queue, &desc);
                volume.encode_build(&mut encoder);
                let scene = ForgeScene {
                    camera: *cam,
                    prev_camera: *cam,
                    lights: lights.clone(),
                    fog: fog(0.0, [1.0, 1.0, 1.0]),
                    optics: OpticsSettings { exposure: 1.0, bloom: 0.03, streak: 0.0, dispersion: 0.0, vignette: 0.0, ..OpticsSettings::default() },
                    ambient,
                    meshes: Vec::new(),
                    particles: None,
                    swarm: None,
                    particle_systems: Vec::new(),
                    splats: Vec::new(),
                    fields: Vec::new(),
                    time: *t,
                };
                {
                    let prepared = forge.prepare(device, queue, &scene);
                    matter.encode_surfaces(device, queue, &mut encoder, &forge, &prepared, &lights, &[&volume], &[], focal_px, true);
                    forge.encode_fog(device, &mut encoder, &prepared);
                }
                forge.encode_optics(device, &mut encoder, &output_view);
                queue.submit([encoder.finish()]);
                if k % 4 == 3 {
                    let _ = device.poll(wgpu::PollType::wait_indefinitely());
                }
            }
            let _ = device.poll(wgpu::PollType::wait_indefinitely());
            let pixels = read_texture(&gpu, &output, 4);
            let path = dir.join(format!("glass-{stem}-{shot}.png"));
            image::save_buffer(&path, &pixels, WIDTH, HEIGHT, image::ColorType::Rgba8).unwrap();
            eprintln!("[forge-glass] wrote {}", path.display());
        }
    }
    for e in gpu.errors.lock().unwrap().iter().take(3) {
        eprintln!("[forge-glass] GPU error: {e}");
    }
}
