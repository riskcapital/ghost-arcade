//! Look-development stills for the data sculpture (`data_sculpture.rs`):
//! each form over synthetic feeds shaped like real ones, settled for a few
//! seconds of simulation, rendered through the full Forge (fog, bloom,
//! optics) and written to `GA_FORGE_STILLS_DIR` (default
//! `target/forge-stills`). Ignored by default: `cargo test --release
//! sculpture_stills -- --ignored --nocapture`.

use super::camera::Camera;
use super::data_sculpture::{SculptParams, SERIES_LEN};
use super::ibl::Environment;
use super::swarm::Swarm;
use super::{Ambient, FogSettings, ForgeScene, GhostForge, OpticsSettings, read_texture, test_gpu};

/// A gusty, drifting signal 0..1: `SERIES_LEN` samples, oldest first.
fn signal(seed: f32, base: f32, swing: f32, gust: f32) -> Vec<f32> {
    (0..SERIES_LEN)
        .map(|i| {
            let t = i as f32;
            let slow = (t * 0.021 + seed).sin() * 0.6 + (t * 0.047 + seed * 2.3).sin() * 0.4;
            let fast = ((t * 0.31 + seed * 7.1).sin() * (t * 0.19 + seed).cos()).max(0.0);
            (base + swing * slow * 0.5 + gust * fast * fast).clamp(0.0, 1.0)
        })
        .collect()
}

struct Look {
    name: &'static str,
    count: u32,
    params: SculptParams,
    series: Vec<Vec<f32>>,
    camera: Camera,
    fog: f32,
    exposure: f32,
}

fn looks() -> Vec<Look> {
    let cam = |position: [f32; 3], target: [f32; 3], focal: f32| Camera {
        position,
        target,
        focal_length_mm: focal,
        f_stop: 5.6,
        focus_distance: 7.0,
        ..Camera::default()
    };
    let ocean = vec![signal(0.9, 0.55, 0.7, 0.05), signal(3.3, 0.4, 0.5, 0.25), signal(5.0, 0.5, 0.4, 0.0)];
    let teal = [[0.0, 0.25, 0.35], [0.0, 0.8, 0.75], [0.4, 1.0, 0.85], [0.95, 1.0, 1.0]];
    let helix = SculptParams { form: 3, scale: 1.3, thickness: 0.14, turns: 2.5, flow: 0.7, brightness: 0.05, center: [0.0, 1.6, 0.0], palette: teal, ..SculptParams::default() };
    let view = cam([2.6, 1.9, 8.0], [0.0, 1.6, 0.0], 30.0);
    let mono = [[0.35, 0.36, 0.4], [0.7, 0.72, 0.78], [0.92, 0.93, 0.96], [1.0, 1.0, 1.0]];
    let flock = SculptParams {
        form: 5,
        scale: 1.6,
        flow: 1.3,
        flow_scale: 1.3,
        spring: 1.4,
        hold: 1.0,
        size: 0.004,
        brightness: 0.05,
        speed_tint: 0.0,
        flock: [0.35, 1.6, 0.45, 1.6],
        palette: mono,
        ..SculptParams::default()
    };
    let wide = cam([0.0, 2.2, 9.5], [0.0, 1.6, 0.0], 24.0);
    vec![
        Look { name: "vision-01-murmuration", count: 600_000, params: flock, series: ocean.clone(), camera: wide, fog: 0.01, exposure: 1.1 },
        Look {
            name: "vision-02-murmuration-read",
            count: 600_000,
            params: SculptParams { marks: [2048.0, 0.5, 40000.0, 0.16], diagram: [1.0, 0.22, 0.18], crosshair: true, ..flock },
            series: ocean.clone(),
            camera: wide,
            fog: 0.01,
            exposure: 1.1,
        },
        Look {
            name: "vision-03-long-exposure",
            count: 250_000,
            params: SculptParams { style: 2, ribbon: 0.9, size: 0.003, brightness: 0.07, marks: [0.0, 0.3, 40000.0, 0.16], ..flock },
            series: ocean.clone(),
            camera: wide,
            fog: 0.01,
            exposure: 1.1,
        },
        Look {
            name: "vision-04-flock-ember",
            count: 600_000,
            params: SculptParams {
                palette: [[0.5, 0.05, 0.02], [1.0, 0.35, 0.08], [1.0, 0.72, 0.3], [1.0, 0.97, 0.85]],
                speed_tint: 0.4,
                marks: [3000.0, 0.5, 0.0, 0.09],
                diagram: [0.4, 0.9, 1.0],
                ..flock
            },
            series: ocean,
            camera: wide,
            fog: 0.01,
            exposure: 1.1,
        },
    ]
}

#[test]
#[ignore]
fn sculpture_stills() {
    render_looks(looks());
}

#[test]
#[ignore]
fn unowned_stills() {
    let mut shots = Vec::new();
    for (gait, name) in ["unowned-idle", "unowned-walk", "unowned-run"].into_iter().enumerate() {
        let mut shot = looks().remove(0);
        shot.name = name;
        shot.count = 400_000;
        shot.camera.position = [0.0, 1.6, 8.0];
        shot.params = SculptParams {
            form: 6, style: 2, ribbon: 0.19, size: 0.0039, brightness: 0.106,
            flow: 1.15, spring: 2.4, orbit: 0.0,
            figure: super::unowned::Figure {
                height: 0.78, white: gait != 1, build: 1.0, shoulders: 1.0,
                hips: 1.0, gait: gait as u32, pace: 1.0, x: 0.0, wake: 1.0,
            },
            palette: [[0.1;3], [0.45;3], [0.8;3], [1.0;3]],
            ..shot.params
        };
        shots.push(shot);
    }
    render_looks(shots);
}

fn render_looks(shots: Vec<Look>) {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    let (width, height) = (1920u32, 1080u32);
    let device = &gpu.device;
    let mut forge = GhostForge::new(device, &gpu.queue, width, height);
    let ambient = Ambient { sky: [0.0005, 0.0005, 0.0008], ground: [0.0002, 0.0002, 0.0002], strips: 0.0 };
    forge.environment = Environment::studio(device, &gpu.queue, &ambient);
    let output = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("Sculpture Still"),
        size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: super::optics::OUTPUT_FORMAT,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let output_view = output.create_view(&Default::default());
    let dir = std::env::var("GA_FORGE_STILLS_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|_| std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/forge-stills"));
    std::fs::create_dir_all(&dir).unwrap();
    
    for look in shots {
        let count = look.count;
        let lanes = look.series.len() as u32;
        let mut swarm = Swarm::sculpture(device, forge.swarm_pass(), count, lanes, 0x9e37_79b9_7f4a_7c15);
        swarm.sculpt.as_mut().unwrap().params = look.params;
        let flat: Vec<f32> = look.series.iter().flatten().copied().collect();
        let fog = FogSettings { density: look.fog, height_falloff: 0.2, anisotropy: 0.3, noise: 0.6, albedo: [0.9, 0.9, 0.95], ambient: 0.02, ground: 0.0, far: 40.0 };
        let optics = OpticsSettings { bloom: 0.16, exposure: look.exposure, vignette: 0.45, ..OpticsSettings::default() };
        forge.reset_history();
        let frames = 360;
        let mut in_flight = std::collections::VecDeque::new();
        let mut start = std::time::Instant::now();
        for frame in 0..frames {
            if frame == frames - 60 {
                let _ = device.poll(wgpu::PollType::wait_indefinitely());
                in_flight.clear();
                start = std::time::Instant::now();
            }
            let time = frame as f32 / 60.0;
            swarm.sculpt.as_mut().unwrap().update(&gpu.queue, time, &flat, lanes);
            let scene = ForgeScene {
                camera: look.camera,
                prev_camera: look.camera,
                lights: Vec::new(),
                fog,
                optics,
                ambient,
                meshes: Vec::new(),
                particles: None,
                swarm: Some(&swarm),
                splats: Vec::new(),
                time,
            };
            let mut encoder = device.create_command_encoder(&Default::default());
            forge.figure = (look.params.form == 6).then_some(look.params.figure);
            forge.render(device, &gpu.queue, &mut encoder, &scene, &output_view);
            in_flight.push_back(gpu.queue.submit([encoder.finish()]));
            if in_flight.len() > 2 {
                let index = in_flight.pop_front().unwrap();
                let _ = device.poll(wgpu::PollType::Wait { submission_index: Some(index), timeout: None });
            }
        }
        let _ = device.poll(wgpu::PollType::wait_indefinitely());
        let ms = start.elapsed().as_secs_f64() * 1000.0 / 60.0;
        let pixels = read_texture(&gpu, &output, 4);
        let path = dir.join(format!("{}.png", look.name));
        image::save_buffer(&path, &pixels, width, height, image::ColorType::Rgba8).unwrap();
        eprintln!("[sculpture] {} {count} particles: {ms:.2} ms/frame -> {}", look.name, path.display());
    }
    assert!(gpu.errors.lock().unwrap().is_empty(), "uncaptured errors: {:?}", gpu.errors.lock().unwrap());
}
