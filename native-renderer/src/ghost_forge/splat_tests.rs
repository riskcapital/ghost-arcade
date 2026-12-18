//! W3-5 checks and look-development stills for `splat_4d`.
//!
//! `splat_clouds_relight_occlude_and_reform` (fast) checks the seams: cores
//! write depth, relighting follows the beams, a shatter moves the cloud and
//! it is home again after a bar. `splat_4d_stills_and_budget` (ignored: a
//! benchmark) writes the stills with the splat stages' GPU ms on each, from
//! the bundled CC0 marble bust and, when `GA_SPLAT_GATE_PLY` names one, a
//! 3DGS scan cropped to ~500k Gaussians.

use serde_json::{json, Value};

use super::layer::{ForgeLayer, ForgeSceneDesc};
use super::splat_4d::GaussianCloud;
use super::{caption, half_to_f32, read_texture, test_gpu, TestGpu};

const ID: &str = "scan";

/// One stills run: name, cloud, its report entry and its (file, caption, shot) list.
type Run<'a> = (String, GaussianCloud, Value, Vec<(&'a str, &'a str, Shot)>);

#[derive(Clone)]
struct Shot {
    relight: f32,
    key: [f32; 3],
    impulse: f32,
    age: f32,
    splat: bool,
}

impl Shot {
    fn lit(key: [f32; 3]) -> Self {
        Self { relight: 1.0, key, impulse: 0.0, age: 100.0, splat: true }
    }
}

const KEY_LEFT: [f32; 3] = [-3.4, 5.2, 2.6];
const KEY_RIGHT: [f32; 3] = [3.6, 2.6, 2.4];

/// The stage: a dark floor and wall, a lacquer plinth, the scan above it,
/// a moving warm key, a cool rim and two coloured beams in the haze.
fn desc(shot: &Shot, scan: &Value) -> ForgeSceneDesc {
    let mut producers = vec![
        json!({ "kind": "primitive", "shape": "plane", "position": [0, 0, 0], "scale": [40, 1, 40],
                "material": { "albedo": [0.03, 0.03, 0.032], "roughness": 0.55 } }),
        json!({ "kind": "primitive", "shape": "cube", "position": [0, 6, -5], "scale": [40, 12, 0.2],
                "material": { "albedo": [0.025, 0.025, 0.028], "roughness": 0.9 } }),
        json!({ "kind": "primitive", "shape": "cube", "position": [0, 0.45, 0], "scale": [0.9, 0.9, 0.9],
                "material": { "albedo": [0.01, 0.01, 0.012], "roughness": 0.3, "clearcoat": 1.0 } }),
    ];
    if shot.splat {
        let mut s = scan.clone();
        s["relight"] = json!(shot.relight);
        s["impulse"] = json!(shot.impulse);
        if shot.age.is_finite() {
            s["impulseAge"] = json!(shot.age); // stills pin the age; NaN = edge-detected
        }
        producers.push(s);
    }
    ForgeSceneDesc::from_params(&json!({ "forge": {
        "camera": { "position": [0.55, 1.75, 4.3], "target": [0.0, 1.62, 0.0], "focalLength": 50, "fStop": 2.4, "focusDistance": 4.25 },
        "lights": [
            { "position": shot.key, "target": [0.0, 1.6, 0.0], "color": [1.0, 0.86, 0.7], "intensity": 1500,
              "angle": 0.2, "innerAngle": 0.11, "gobo": 0.25, "goboScale": 2.6, "softness": 1.5 },
            { "position": [2.6, 4.6, -3.6], "target": [0.0, 1.7, 0.0], "color": [0.55, 0.72, 1.0], "intensity": 1300,
              "angle": 0.14, "innerAngle": 0.06, "softness": 1.2 },
            { "position": [-1.8, 7.4, -3.8], "target": [0.9, 0.0, 1.4], "color": [1.0, 0.2, 0.55], "intensity": 1100,
              "angle": 0.06, "innerAngle": 0.025 },
            { "position": [1.6, 7.6, -4.2], "target": [-1.3, 0.0, 1.0], "color": [0.15, 0.6, 1.0], "intensity": 1100,
              "angle": 0.06, "innerAngle": 0.025 },
        ],
        "fog": { "density": 0.028, "anisotropy": 0.45 },
        "optics": { "exposure": 1.1, "bloom": 0.07 },
        "producers": producers,
    }}))
}

fn output(gpu: &TestGpu, width: u32, height: u32) -> wgpu::Texture {
    gpu.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("Splat Still"),
        size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: super::optics::OUTPUT_FORMAT,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    })
}

fn frame(gpu: &TestGpu, layer: &mut ForgeLayer, desc: &ForgeSceneDesc, time: f32, view: &wgpu::TextureView) -> wgpu::SubmissionIndex {
    let mut encoder = gpu.device.create_command_encoder(&Default::default());
    layer.render(&gpu.device, &gpu.queue, &mut encoder, desc, time, view, None, None);
    gpu.queue.submit([encoder.finish()])
}

/// Several frames (the fog's history settles), then the HDR and depth.
fn render(gpu: &TestGpu, layer: &mut ForgeLayer, desc: &ForgeSceneDesc, view: &wgpu::TextureView, frames: u32) -> (Vec<[f32; 4]>, Vec<f32>) {
    layer.reset_history();
    for k in 0..frames {
        frame(gpu, layer, desc, 3.0 + k as f32 / 60.0, view);
    }
    let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
    let targets = layer.targets();
    let hdr = read_texture(gpu, &targets.hdr_color.0, 8)
        .chunks(8)
        .map(|p| std::array::from_fn(|k| half_to_f32(u16::from_le_bytes([p[k * 2], p[k * 2 + 1]]))))
        .collect();
    let depth = read_texture(gpu, &targets.depth.0, 4).chunks(4).map(|p| f32::from_le_bytes([p[0], p[1], p[2], p[3]])).collect();
    (hdr, depth)
}

fn scan_params(scale: f32, y: f32) -> Value {
    json!({ "kind": "splat", "id": ID, "position": [0.0, y, 0.0], "scale": [scale, scale, scale],
            "roughness": 0.38, "specular": 0.6, "subsurface": 0.45, "bakedGain": 0.9, "shardSize": 0.06, "bar": 2.0 })
}

#[test]
fn splat_clouds_relight_occlude_and_reform() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    let scope = gpu.device.push_error_scope(wgpu::ErrorFilter::Validation);
    let (width, height) = (320u32, 180u32);
    let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, width, height, super::optics::OUTPUT_FORMAT);
    let cloud = GaussianCloud::test_sphere(40_000);
    assert!(cloud.dc_color(0)[0] > 0.7);
    layer.set_splats(&gpu.device, ID, &cloud);
    let out = output(&gpu, width, height);
    let view = out.create_view(&Default::default());
    let scan = scan_params(1.0, 1.65);

    let (_, empty_depth) = render(&gpu, &mut layer, &desc(&Shot { splat: false, ..Shot::lit(KEY_LEFT) }, &scan), &view, 2);
    let (left, depth) = render(&gpu, &mut layer, &desc(&Shot::lit(KEY_LEFT), &scan), &view, 2);
    let (right, _) = render(&gpu, &mut layer, &desc(&Shot::lit(KEY_RIGHT), &scan), &view, 2);
    let (baked, _) = render(&gpu, &mut layer, &desc(&Shot { relight: 0.0, ..Shot::lit(KEY_LEFT) }, &scan), &view, 2);
    let (_, shattered) = render(&gpu, &mut layer, &desc(&Shot { impulse: 1.0, age: 0.25, ..Shot::lit(KEY_LEFT) }, &scan), &view, 2);
    let (_, reformed) = render(&gpu, &mut layer, &desc(&Shot { impulse: 1.0, age: 2.0 * 2.0, ..Shot::lit(KEY_LEFT) }, &scan), &view, 2);

    // The cores write depth in front of the wall.
    let covered: Vec<usize> = (0..depth.len()).filter(|&i| depth[i] + 1e-5 < empty_depth[i]).collect();
    assert!(covered.len() > 2000, "the splat cloud wrote too little depth ({} px)", covered.len());
    // A moving key relights it: the left and right halves swap brightness.
    let half = |img: &[[f32; 4]], right_side: bool| {
        covered.iter().filter(|&&i| ((i as u32 % width) > width / 2) == right_side).map(|&i| img[i][0] as f64).sum::<f64>()
    };
    let (ll, lr) = (half(&left, false), half(&left, true));
    let (rl, rr) = (half(&right, false), half(&right, true));
    eprintln!("[splat-4d] key left: L {ll:.1} R {lr:.1}; key right: L {rl:.1} R {rr:.1}");
    assert!(ll / lr.max(1e-6) > rl / rr.max(1e-6) * 1.2, "moving the key did not relight the cloud");
    // Baked light is not the relit picture.
    let diff: f64 = covered.iter().map(|&i| (baked[i][0] - left[i][0]).abs() as f64).sum::<f64>() / covered.len() as f64;
    assert!(diff > 1e-3, "relight changed nothing ({diff})");
    // A shatter moves the cores; a bar later they are home.
    let moved = |d: &[f32]| (0..d.len()).filter(|&i| (d[i] - depth[i]).abs() > 1e-4).count();
    let (flying, home) = (moved(&shattered), moved(&reformed));
    eprintln!("[splat-4d] depth px changed: mid-shatter {flying}, a bar later {home}");
    assert!(flying > covered.len() / 5, "the shatter barely moved ({flying} px)");
    assert!(home < flying / 20 + 20, "the cloud did not reform ({home} px still off)");

    let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
    let scoped = pollster::block_on(scope.pop());
    assert!(scoped.is_none(), "validation error: {scoped:?}");
    assert!(gpu.errors.lock().unwrap().is_empty(), "uncaptured errors: {:?}", gpu.errors.lock().unwrap());
}

#[test]
fn point_clouds_become_oriented_surfels() {
    let cloud = GaussianCloud::test_sphere(20_000);
    // On a sphere the shortest axis is radial.
    let mut aligned = 0;
    for g in cloud.gaussians.iter().step_by(97) {
        let q = g.rot;
        // Third column of the rotation (z axis), the shortest by construction.
        let z = [2.0 * (q[0] * q[2] + q[3] * q[1]), 2.0 * (q[1] * q[2] - q[3] * q[0]), 1.0 - 2.0 * (q[0] * q[0] + q[1] * q[1])];
        let p = [g.home[0], g.home[1], g.home[2]];
        let len = (p[0] * p[0] + p[1] * p[1] + p[2] * p[2]).sqrt();
        let c = (z[0] * p[0] + z[1] * p[1] + z[2] * p[2]).abs() / len;
        assert!(g.scale[2] < g.scale[1] && g.scale[1] <= g.scale[0] * 1.0001);
        if c > 0.95 {
            aligned += 1;
        }
    }
    assert!(aligned as f32 > 0.9 * (20_000 / 97) as f32, "surfel normals are not radial ({aligned})");
}

#[test]
fn splat_files_read_their_covariances_and_bands() {
    // Two Gaussians, binary 3DGS layout with band-1 rest values.
    let mut props = String::new();
    let names: Vec<String> = ["x", "y", "z", "f_dc_0", "f_dc_1", "f_dc_2"]
        .iter()
        .map(|s| s.to_string())
        .chain((0..9).map(|k| format!("f_rest_{k}")))
        .chain(["opacity", "scale_0", "scale_1", "scale_2", "rot_0", "rot_1", "rot_2", "rot_3"].iter().map(|s| s.to_string()))
        .collect();
    for n in &names {
        props.push_str(&format!("property float {n}\n"));
    }
    let mut bytes = format!("ply\nformat binary_little_endian 1.0\nelement vertex 2\n{props}end_header\n").into_bytes();
    for i in 0..2 {
        let mut row = vec![i as f32, 0.0, 0.0, 1.0, 0.0, -1.0];
        row.extend((0..9).map(|k| k as f32 * 0.1));
        row.extend([0.0, -3.0, -4.0, -5.0, 1.0, 0.0, 0.0, 0.0]);
        for v in row {
            bytes.extend_from_slice(&v.to_le_bytes());
        }
    }
    let cloud = GaussianCloud::from_reader(&bytes[..], 10).unwrap();
    assert!(cloud.native);
    assert_eq!(cloud.gaussians.len(), 2);
    let g = cloud.gaussians[0];
    assert!((g.home[3] - 0.5).abs() < 1e-4, "opacity is a logit");
    assert_eq!(g.rot, [0.0, 0.0, 0.0, 1.0], "rot_0 is w");
    assert!(g.scale[2] < g.scale[1], "scales are logs");
    // f_rest is channel-major: R holds f_rest_0..2 as coefficients 1..3.
    assert!((g.sh[0][3] - 0.0).abs() < 1e-6 && (g.sh[1][0] - 0.3).abs() < 1e-6, "{:?}", g.sh);
}

/// Pipelined wall ms a frame, best block of `frames`.
fn time_frames(gpu: &TestGpu, layer: &mut ForgeLayer, desc: &ForgeSceneDesc, view: &wgpu::TextureView, stages: u8, frames: usize) -> f64 {
    layer.stages = stages;
    for k in 0..6 {
        frame(gpu, layer, desc, 1.0 + k as f32 / 60.0, view);
    }
    let mut best = f64::MAX;
    for block in 0..7 {
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
        let start = std::time::Instant::now();
        let mut in_flight = std::collections::VecDeque::new();
        for k in 0..frames {
            in_flight.push_back(frame(gpu, layer, desc, 2.0 + (block * frames + k) as f32 / 60.0, view));
            if in_flight.len() > 2 {
                let index = in_flight.pop_front().unwrap();
                let _ = gpu.device.poll(wgpu::PollType::Wait { submission_index: Some(index), timeout: None });
            }
        }
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
        best = best.min(start.elapsed().as_secs_f64() * 1000.0 / frames as f64);
    }
    layer.stages = 3;
    best
}

/// A 3DGS file's Gaussians nearest its median, `keep` of them.
fn crop(mut cloud: GaussianCloud, keep: usize) -> GaussianCloud {
    if cloud.gaussians.len() > keep {
        cloud.gaussians.select_nth_unstable_by(keep, |a, b| {
            let d = |g: &super::splat_4d::GpuGaussian| g.home[0].powi(2) + g.home[1].powi(2) + g.home[2].powi(2);
            d(a).total_cmp(&d(b))
        });
        cloud.gaussians.truncate(keep);
    }
    cloud
}

#[test]
#[ignore = "benchmark: writes the W3-5 stills with GPU ms"]
fn splat_4d_stills_and_budget() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    let scope = gpu.device.push_error_scope(wgpu::ErrorFilter::Validation);
    let dir = std::env::var("GA_SPLAT_STILLS_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|_| std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/splat-stills"));
    std::fs::create_dir_all(&dir).unwrap();
    let (width, height) = (1920u32, 1080u32);
    let out = output(&gpu, width, height);
    let view = out.create_view(&Default::default());
    let only = std::env::var("GA_SPLAT_ONLY").unwrap_or_default();

    let mut runs: Vec<Run<'_>> = Vec::new();
    if only.is_empty() || only == "bust" {
        let bust = GaussianCloud::read_ply(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("assets/default-scan.ply"), 2_000_000).unwrap();
        runs.push((
            "MARBLE BUST (CC0 POLY HAVEN) AS SURFEL GAUSSIANS".to_string(),
            bust,
            scan_params(1.55, 1.68),
            vec![
                ("01-baked-unlit", "BAKED - CAPTURE LIGHT ONLY", Shot { relight: 0.0, ..Shot::lit(KEY_LEFT) }),
                ("02-relit-key-left", "RELIT - KEY HIGH LEFT", Shot::lit(KEY_LEFT)),
                ("03-relit-key-right", "RELIT - KEY SWUNG LOW RIGHT", Shot::lit(KEY_RIGHT)),
                ("04-shatter-0.06s", "SHATTER ON BASS - 0.06 S", Shot { impulse: 1.0, age: 0.06, ..Shot::lit(KEY_LEFT) }),
                ("05-shatter-0.25s", "SHATTER - 0.25 S (PEAK)", Shot { impulse: 1.0, age: 0.25, ..Shot::lit(KEY_LEFT) }),
                ("06-reformed-1-bar", "REFORMED - 1 BAR LATER (2.0 S)", Shot { impulse: 1.0, age: 2.0, ..Shot::lit(KEY_LEFT) }),
            ],
        ));
    }
    if only.is_empty() || only == "dense" {
        let bust = GaussianCloud::read_ply(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("assets/default-scan.ply"), 2_000_000).unwrap();
        runs.push((
            "MARBLE BUST X3 DENSE".to_string(),
            bust.densify(3),
            scan_params(1.55, 1.68),
            vec![
                ("07-gate-510k-relit-key-right", "500K GATE - RELIT, KEY LOW RIGHT", Shot::lit(KEY_RIGHT)),
                ("08-gate-510k-overshoot-0.85s", "500K GATE - ELASTIC OVERSHOOT 0.85 S", Shot { impulse: 1.0, age: 0.85, ..Shot::lit(KEY_RIGHT) }),
            ],
        ));
    }
    if let Ok(path) = std::env::var("GA_SPLAT_GATE_PLY")
        && (only.is_empty() || only == "gate")
    {
        let keep: usize = std::env::var("GA_SPLAT_GATE_COUNT").ok().and_then(|v| v.parse().ok()).unwrap_or(500_000);
        let read: usize = std::env::var("GA_SPLAT_GATE_READ").ok().and_then(|v| v.parse().ok()).unwrap_or(2_000_000);
        let cloud = crop(GaussianCloud::read_ply(std::path::Path::new(&path), read).unwrap(), keep);
        let mut params = scan_params(1.6, 1.7);
        if let Ok(extra) = std::env::var("GA_SPLAT_GATE_JSON") {
            let extra: Value = serde_json::from_str(&extra).unwrap();
            for (k, v) in extra.as_object().unwrap() {
                params[k] = v.clone();
            }
        }
        runs.push((
            format!("3DGS SCAN {}K", cloud.gaussians.len() / 1000),
            cloud,
            params,
            vec![
                ("09-scan-crop-relit", "3DGS SCAN CROP - RELIT (TIMING CROSS-CHECK)", Shot::lit(KEY_LEFT)),
            ],
        ));
    }
    for (label, cloud, scan, shots) in runs {
        let count = cloud.gaussians.len();
        let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, width, height, super::optics::OUTPUT_FORMAT);
        layer.set_splats(&gpu.device, ID, &cloud);
        drop(cloud);
        for (name, title, shot) in shots {
            let with = desc(&shot, &scan);
            let without = desc(&Shot { splat: false, ..shot.clone() }, &scan);
            // Interleaved rounds, best of each: the GPU is shared with other
            // work, so a single pair of measurements can invert.
            let frames = 12;
            let (mut base, mut surfaces, mut total) = (f64::MAX, f64::MAX, f64::MAX);
            for _ in 0..3 {
                base = base.min(time_frames(&gpu, &mut layer, &without, &view, 1, frames));
                surfaces = surfaces.min(time_frames(&gpu, &mut layer, &with, &view, 1, frames));
                total = total.min(time_frames(&gpu, &mut layer, &with, &view, 3, frames));
            }
            let splat_ms = surfaces - base;
            eprintln!("[splat-4d] {name}: {count} gaussians, splat stages {splat_ms:.2} ms, whole frame {total:.2} ms");
            let _ = render(&gpu, &mut layer, &with, &view, 16);
            let mut pixels = read_texture(&gpu, &out, 4);
            caption(
                &mut pixels,
                width,
                height,
                &format!("W3-5 SPLAT 4D - {title} - {label} - {count} - SPLAT GPU {splat_ms:.2} MS / FRAME {total:.1} MS - 1080P M1 MAX"),
            );
            let path = dir.join(format!("{name}.png"));
            image::save_buffer(&path, &pixels, width, height, image::ColorType::Rgba8).unwrap();
            eprintln!("[splat-4d] wrote {}", path.display());
        }
    }
    let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
    let scoped = pollster::block_on(scope.pop());
    assert!(scoped.is_none(), "validation error: {scoped:?}");
}

/// Each splat stage alone, repeated in one submit: where the time goes.
#[test]
#[ignore = "benchmark: per-stage splat GPU ms"]
fn splat_4d_stage_profile() {
    use super::splat_4d::{Kick, SplatCloud, SplatDraw, SplatLook};
    let Some(gpu) = test_gpu() else { return };
    let path = std::env::var("GA_SPLAT_GATE_PLY")
        .unwrap_or_else(|_| format!("{}/assets/default-scan.ply", env!("CARGO_MANIFEST_DIR")));
    let keep: usize = std::env::var("GA_SPLAT_GATE_COUNT").ok().and_then(|v| v.parse().ok()).unwrap_or(500_000);
    let mut cloud = crop(GaussianCloud::read_ply(std::path::Path::new(&path), 2_000_000).unwrap(), keep);
    if let Some(k) = std::env::var("GA_SPLAT_DENSIFY").ok().and_then(|v| v.parse().ok()) {
        cloud = cloud.densify(k);
    }
    let gpu_cloud = SplatCloud::new(&gpu.device, &cloud);
    let mut forge = super::GhostForge::new(&gpu.device, &gpu.queue, 1920, 1080);
    let mut params = scan_params(1.55, 1.68);
    if let Ok(extra) = std::env::var("GA_SPLAT_GATE_JSON") {
        for (k, v) in serde_json::from_str::<Value>(&extra).unwrap().as_object().unwrap() {
            params[k] = v.clone();
        }
    }
    let d = desc(&Shot::lit(KEY_LEFT), &params);
    let super::layer::Producer::Splat { transform, look, .. } = d.producers.last().unwrap().clone() else { panic!() };
    let _ = transform;
    let model = super::camera::mul(
        &super::camera::translation([0.0, 1.68, 0.0]),
        &super::camera::scale([1.55; 3]),
    );
    for (label, impulse) in [("still", 0.0f32), ("mid-shatter", 1.0)] {
        let draw = SplatDraw { cloud: &gpu_cloud, fx: [0.0; 4], classic: None, point_scale: 1.0, px_scale: 1.0, model, prev_model: model, look: SplatLook { ..look }, kick: Kick { age: 0.25, amount: impulse, origin: [0.0; 3] }, brush: Default::default(), time: 2.0, dt: 1.0 / 60.0 };
        let scene = super::ForgeScene {
            camera: d.camera,
            prev_camera: d.camera,
            lights: d.lights.clone(),
            fog: d.fog,
            optics: d.optics,
            ambient: d.ambient,
            meshes: Vec::new(),
            particles: None,
            swarm: None,
            particle_systems: Vec::new(),
            splats: vec![draw],
            fields: Vec::new(),
            time: 2.0,
        };
        let prepared = forge.prepare(&gpu.device, &gpu.queue, &scene);
        let reps = 40;
        let run = |name: &str, f: &dyn Fn(&mut wgpu::CommandEncoder)| -> f64 {
            let mut best = f64::MAX;
            for _ in 0..4 {
                let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
                let start = std::time::Instant::now();
                let mut encoder = gpu.device.create_command_encoder(&Default::default());
                for _ in 0..reps {
                    f(&mut encoder);
                }
                gpu.queue.submit([encoder.finish()]);
                let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
                best = best.min(start.elapsed().as_secs_f64() * 1000.0 / reps as f64);
            }
            eprintln!("[splat-profile] {label} {} gaussians: {name} {best:.3} ms", gpu_cloud.count);
            best
        };
        let sp = &forge.splat_pass;
        let deform = run("deform", &|e| sp.encode_deform(e, &prepared.lit_group, &prepared.splats));
        let mut shadow = 0.0;
        for (layer, group) in &prepared.shadow_groups {
            shadow += run("shadow (one light)", &|e| sp.encode_shadow(e, *layer, &forge.shadow.layers[*layer], group, &prepared.splats));
        }
        let shade = run("relight+project+sort", &|e| sp.encode_shade_sort(e, &prepared.lit_group, &prepared.splats));
        for (k, name) in ["shade", "shade+scan", "shade+scan+scatter"].iter().enumerate() {
            run(name, &|e| sp.encode_sub_stages(e, &prepared.lit_group, &prepared.splats, k as u32 + 1));
        }
        let empty = run("empty g-buffer pass", &|e| {
            let _pass = forge.targets.begin_pass(e, true);
        });
        let draw = run("g-buffer pass with splats", &|e| {
            let mut pass = forge.targets.begin_pass(e, true);
            sp.draw(&mut pass, &prepared.lit_group, &prepared.splats);
        }) - empty;
        for (name, core, tiny) in [("core only", true, false), ("colour only", false, false), ("core, 1px scissor", true, true), ("colour, 1px scissor", false, true)] {
            run(name, &|e| {
                let mut pass = forge.targets.begin_pass(e, true);
                if tiny {
                    pass.set_scissor_rect(0, 0, 1, 1);
                }
                sp.draw_part(&mut pass, &prepared.lit_group, &prepared.splats, core);
            });
        }
        eprintln!(
            "[splat-profile] {label}: total {:.2} ms = deform {deform:.2} + shadows {shadow:.2} + relight/sort {shade:.2} + draw {draw:.2}",
            deform + shadow + shade + draw
        );
    }
}

/// Luma of an RGBA8 frame, 0–255.
fn luma(pixels: &[u8]) -> Vec<f32> {
    pixels.chunks(4).map(|p| 0.2126 * p[0] as f32 + 0.7152 * p[1] as f32 + 0.0722 * p[2] as f32).collect()
}

/// W3-5 motion preview: the bust at 120 BPM under a slowly orbiting key,
/// shattered by a bass envelope on bars 2 and 4 (through the producer's
/// edge-detected `impulse`, as the app will drive it). Frames are piped to
/// `GA_SPLAT_FFMPEG` (H.264) and checked frame to frame: the step between
/// frames (motion + artefacts) and the temporal second difference
/// |2·f(t) − f(t−1) − f(t+1)|, which stays low for smooth motion and spikes
/// on flicker, popping or sort flips.
#[test]
#[ignore = "preview: renders the W3-5 motion clip"]
fn splat_4d_motion_preview() {
    use std::io::Write;
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    let scope = gpu.device.push_error_scope(wgpu::ErrorFilter::Validation);
    let dir = std::env::var("GA_SPLAT_MOTION_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|_| std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/splat-motion"));
    std::fs::create_dir_all(&dir).unwrap();
    let (width, height, fps) = (1920u32, 1080u32, 30u32);
    let seconds: f32 = std::env::var("GA_SPLAT_SECONDS").ok().and_then(|v| v.parse().ok()).unwrap_or(10.0);
    let frames = (seconds * fps as f32).round() as usize;
    let out = output(&gpu, width, height);
    let view = out.create_view(&Default::default());
    let bust = GaussianCloud::read_ply(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("assets/default-scan.ply"), 2_000_000).unwrap();
    let count = bust.gaussians.len();
    let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, width, height, super::optics::OUTPUT_FORMAT);
    layer.set_splats(&gpu.device, ID, &bust);
    drop(bust);
    let scan = scan_params(1.55, 1.68);

    let mut ffmpeg = std::env::var("GA_SPLAT_FFMPEG").ok().map(|bin| {
        std::process::Command::new(bin)
            .args(["-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s"])
            .arg(format!("{width}x{height}"))
            .args(["-r", &fps.to_string(), "-i", "-", "-c:v", "libx264", "-preset", "slow", "-crf", "14", "-pix_fmt", "yuv420p", "-movflags", "+faststart"])
            .arg(dir.join("splat-4d-motion.mp4"))
            .stdin(std::process::Stdio::piped())
            .spawn()
            .expect("ffmpeg")
    });

    // 120 BPM: a beat is 0.5 s, a bar 2 s. Bass hits open bars 2 and 4.
    let kicks = [2.0f32, 6.0];
    let bass = |t: f32| kicks.iter().map(|&k| if t >= k { (-(t - k) / 0.12).exp() } else { 0.0 }).fold(0.0f32, f32::max);
    let key = |t: f32| {
        let a = -1.15 + 2.3 * t / seconds; // front-left → front-right
        [4.2 * a.sin(), 4.6 - 0.8 * (a * 0.5).cos(), 3.2 * a.cos()]
    };
    // Warm the fog history on the first pose, unrecorded.
    let warm = desc(&Shot { impulse: 0.0, age: 100.0, ..Shot::lit(key(0.0)) }, &scan);
    for k in 0..30 {
        frame(&gpu, &mut layer, &warm, -1.0 + k as f32 / fps as f32, &view);
    }

    struct Stat { frame: usize, step: f32, flicker: f32, pops: usize }
    let mut stats: Vec<Stat> = Vec::new();
    let mut lumas: std::collections::VecDeque<Vec<f32>> = std::collections::VecDeque::new();
    let mut rgba: std::collections::VecDeque<Vec<u8>> = std::collections::VecDeque::new();
    let mut worst = (0.0f32, 0usize);
    for f in 0..frames {
        let t = f as f32 / fps as f32;
        let d = desc(&Shot { impulse: bass(t), age: f32::NAN, ..Shot::lit(key(t)) }, &scan);
        frame(&gpu, &mut layer, &d, t, &view);
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
        let pixels = read_texture(&gpu, &out, 4);
        if let Some(child) = ffmpeg.as_mut() {
            child.stdin.as_mut().unwrap().write_all(&pixels).unwrap();
        }
        lumas.push_back(luma(&pixels));
        rgba.push_back(pixels);
        if lumas.len() > 3 {
            lumas.pop_front();
            rgba.pop_front();
        }
        if lumas.len() == 3 {
            let (a, b, c) = (&lumas[0], &lumas[1], &lumas[2]);
            let n = b.len() as f32;
            let step = b.iter().zip(c).map(|(x, y)| (x - y).abs()).sum::<f32>() / n;
            let mut flicker = 0.0;
            let mut pops = 0;
            for i in 0..b.len() {
                let d2 = (2.0 * b[i] - a[i] - c[i]).abs();
                flicker += d2;
                if d2 > 48.0 && (a[i] - c[i]).abs() < 16.0 {
                    pops += 1; // a pixel that jumps and comes straight back
                }
            }
            let flicker = flicker / n;
            let index = f - 1;
            if flicker > worst.0 {
                worst = (flicker, index);
                for (k, p) in rgba.iter().enumerate() {
                    image::save_buffer(dir.join(format!("worst-{k}.png")), p, width, height, image::ColorType::Rgba8).unwrap();
                }
            }
            stats.push(Stat { frame: index, step, flicker, pops });
        }
        if f % 60 == 0 || [59, 64, 75, 120, 180, 239].contains(&f) {
            image::save_buffer(dir.join(format!("frame-{f:03}.png")), rgba.back().unwrap(), width, height, image::ColorType::Rgba8).unwrap();
        }
    }
    if let Some(mut child) = ffmpeg {
        drop(child.stdin.take());
        assert!(child.wait().unwrap().success(), "ffmpeg failed");
    }
    let phase = |f: usize| {
        let t = f as f32 / fps as f32;
        if kicks.iter().any(|&k| t >= k && t < k + 2.0) { "shatter" } else { "rest" }
    };
    let mut report = String::new();
    for name in ["rest", "shatter"] {
        let mut s: Vec<&Stat> = stats.iter().filter(|s| phase(s.frame) == name).collect();
        let mean_step = s.iter().map(|s| s.step).sum::<f32>() / s.len().max(1) as f32;
        let mean_flicker = s.iter().map(|s| s.flicker).sum::<f32>() / s.len().max(1) as f32;
        s.sort_by(|a, b| b.flicker.total_cmp(&a.flicker));
        report += &format!("[splat-motion] {name}: {} frames, mean step {mean_step:.3}, mean 2nd-diff {mean_flicker:.3}\n", s.len());
        for w in s.iter().take(4) {
            report += &format!(
                "[splat-motion]   worst {name} frame {} (t {:.2}s): step {:.3}, 2nd-diff {:.3}, pop px {}\n",
                w.frame,
                w.frame as f32 / fps as f32,
                w.step,
                w.flicker,
                w.pops
            );
        }
        let pops = s.iter().map(|s| s.pops).max().unwrap_or(0);
        report += &format!("[splat-motion]   max pop px in one {name} frame: {pops}\n");
    }
    report += &format!("[splat-motion] worst 2nd-diff overall: frame {} ({:.3}); worst-0/1/2.png are frames {}..={}\n", worst.1, worst.0, worst.1 - 1, worst.1 + 1);
    report += &format!("[splat-motion] {count} gaussians, {frames} frames at {fps} fps, 1080p\n");
    eprint!("{report}");
    std::fs::write(dir.join("motion-report.txt"), &report).unwrap();
    let csv: String = stats.iter().map(|s| format!("{},{:.4},{:.4},{}\n", s.frame, s.step, s.flicker, s.pops)).collect();
    std::fs::write(dir.join("frame-diffs.csv"), format!("frame,step,second_diff,pop_px\n{csv}")).unwrap();
    let scoped = pollster::block_on(scope.pop());
    assert!(scoped.is_none(), "validation error: {scoped:?}");
}

/// Point Density: a lower count asked of a Splat layer reads the file again
/// at that count (the cloud drawing now stays until it is on the GPU).
#[test]
fn splat_point_density_takes_effect() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    let dir = std::env::temp_dir().join(format!("ga-splat-density-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let a = dir.join("density.ply");
    std::fs::copy(format!("{}/assets/default-scan.ply", env!("CARGO_MANIFEST_DIR")), &a).unwrap();
    let a = a.to_string_lossy().to_string();
    let (width, height) = (160u32, 90u32);
    let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, width, height, super::optics::OUTPUT_FORMAT);
    let out = output(&gpu, width, height);
    let view = out.create_view(&Default::default());
    let scene = |max: u32| {
        let mut scan = scan_params(1.55, 1.68);
        scan["path"] = json!(a.clone());
        scan["maxSplats"] = json!(max);
        desc(&Shot::lit(KEY_LEFT), &scan)
    };
    let settle = |layer: &mut ForgeLayer, max: u32| {
        let start = std::time::Instant::now();
        loop {
            render(&gpu, layer, &scene(max), &view, 1);
            let status = layer.splat_load_status().unwrap();
            if status["state"].as_str() == Some("ready") { return status["points"].as_u64().unwrap(); }
            assert!(start.elapsed().as_secs() < 60, "never loaded: {status}");
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
    };
    assert_eq!(settle(&mut layer, 170_000), 170_000);
    let fewer = settle(&mut layer, 20_000);
    assert!(fewer <= 40_000, "Point Density 20000 still draws {fewer} points");
    let _ = std::fs::remove_dir_all(&dir);
}

/// Loading order: the app's preload and the Forge layer that then asks for
/// the same file share one read; a layer reports it loading, then ready
/// once on the GPU; a new file loads behind the old cloud, which keeps
/// drawing; going back to the first file is instant (the read is kept).
#[test]
fn splat_files_load_once_and_hand_over() {
    use super::splat_4d::SplatLoad;
    use std::sync::Arc;
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    let dir = std::env::temp_dir().join(format!("ga-splat-load-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let bundled = format!("{}/assets/default-scan.ply", env!("CARGO_MANIFEST_DIR"));
    let a = dir.join("a.ply");
    let b = dir.join("b.ply");
    std::fs::copy(&bundled, &a).unwrap();
    std::fs::copy(&bundled, &b).unwrap();
    let (a, b) = (a.to_string_lossy().to_string(), b.to_string_lossy().to_string());

    // The preload (a big max: the file's count was not known yet) serves the
    // layer's later ask for the file's own count: one read.
    let preload = SplatLoad::start(a.clone(), 2_000_000);
    let asked = SplatLoad::start(a.clone(), 170_000);
    assert!(Arc::ptr_eq(&preload, &asked), "the layer read the file a second time");
    let wait = |load: &SplatLoad| {
        let start = std::time::Instant::now();
        loop {
            let status = load.status();
            match status["state"].as_str() {
                Some("ready") => return status,
                Some("failed") => panic!("read failed: {status}"),
                _ => {
                    let progress = status["progress"].as_f64().unwrap();
                    assert!((0.0..=1.0).contains(&progress), "{status}");
                }
            }
            assert!(start.elapsed().as_secs() < 60, "read never finished");
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
    };
    let status = wait(&preload);
    assert_eq!(status["points"].as_u64(), Some(170_000));
    assert_eq!(status["path"].as_str(), Some(a.as_str()));

    let (width, height) = (320u32, 180u32);
    let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, width, height, super::optics::OUTPUT_FORMAT);
    let out = output(&gpu, width, height);
    let view = out.create_view(&Default::default());
    let scene = |path: &str| {
        let mut scan = scan_params(1.55, 1.68);
        scan["path"] = json!(path);
        scan["maxSplats"] = json!(170_000);
        desc(&Shot::lit(KEY_LEFT), &scan)
    };
    // Already read: ready on the first frame.
    render(&gpu, &mut layer, &scene(&a), &view, 1);
    let status = layer.splat_load_status().unwrap();
    assert_eq!(status["state"].as_str(), Some("ready"), "{status}");
    assert_eq!(layer.splat_cloud_path(ID).as_deref(), Some(a.as_str()));

    // A new file: the old cloud draws until the new one is read.
    render(&gpu, &mut layer, &scene(&b), &view, 1);
    let status = layer.splat_load_status().unwrap();
    assert_eq!(status["path"].as_str(), Some(b.as_str()));
    if status["state"].as_str() != Some("ready") {
        assert_eq!(layer.splat_cloud_path(ID).as_deref(), Some(a.as_str()), "the old cloud went before the new one was read");
    }
    let start = std::time::Instant::now();
    while layer.splat_load_status().unwrap()["state"].as_str() != Some("ready") {
        assert!(start.elapsed().as_secs() < 60, "the new file never loaded");
        std::thread::sleep(std::time::Duration::from_millis(20));
        render(&gpu, &mut layer, &scene(&b), &view, 1);
    }
    assert_eq!(layer.splat_cloud_path(ID).as_deref(), Some(b.as_str()));

    // Back to the first file (Relight off and on, or an undo): kept, ready at once.
    render(&gpu, &mut layer, &scene(&a), &view, 1);
    assert_eq!(layer.splat_load_status().unwrap()["state"].as_str(), Some("ready"));
    assert_eq!(layer.splat_cloud_path(ID).as_deref(), Some(a.as_str()));
    let _ = std::fs::remove_dir_all(&dir);
}
