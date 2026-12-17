//! The cinematic finishing chain on the GPU: what the optics cost on their
//! own (classic against cinematic, 1080p, TAA on, the camera moving so
//! motion blur runs), and a swarm of tiny emissive points drifting under a
//! still camera, whose bloom must not flicker from frame to frame.
//! Ignored by default (needs a GPU; writes PNGs to `GA_FORGE_STILLS_DIR`):
//! `cargo test --release cinematic_ -- --ignored --nocapture --test-threads 1`

use super::camera::{Camera, mul, rotation_x, scale, translation};
use super::gbuffer::{Finish, GpuMesh, Material, MeshDraw, Particle};
use super::ibl::Environment;
use super::optics::ToneLook;
use super::{Ambient, FogSettings, ForgeScene, GhostForge, OpticsSettings, SpotLight, read_texture, test_gpu};

const W: u32 = 1920;
const H: u32 = 1080;

fn out_dir() -> std::path::PathBuf {
    let dir = std::env::var("GA_FORGE_STILLS_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|_| std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/cinematic"));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn output(device: &wgpu::Device) -> (wgpu::Texture, wgpu::TextureView) {
    let t = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("Cinematic Output"),
        size: wgpu::Extent3d { width: W, height: H, depth_or_array_layers: 1 },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: super::optics::OUTPUT_FORMAT,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let v = t.create_view(&Default::default());
    (t, v)
}

fn lens(on: bool, taa: bool) -> OpticsSettings {
    OpticsSettings {
        taa,
        bloom: 0.08,
        streak: 0.03,
        exposure: 1.2,
        cinematic: on,
        grain: if on { 0.3 } else { 0.0 },
        tone: ToneLook::Punchy,
        ..OpticsSettings::default()
    }
}

fn dark_fog() -> FogSettings {
    FogSettings { density: 0.0, height_falloff: 0.1, anisotropy: 0.3, noise: 0.0, albedo: [1.0; 3], ambient: 0.0, ground: 0.0, far: 20.0 }
}

/// A swarm: `n` tiny hot points in a slab in front of the camera, drifting
/// right by `drift` m per frame (sub-pixel), the same points every call.
fn swarm(n: usize, frame: u32, drift: f32) -> Vec<Particle> {
    let mut s = 0x9e37_79b9_7f4a_7c15u64;
    let mut next = move || {
        s ^= s << 13;
        s ^= s >> 7;
        s ^= s << 17;
        (s >> 40) as f32 / (1u64 << 24) as f32
    };
    (0..n)
        .map(|_| {
            let (x, y, z) = (next() * 6.0 - 3.0, next() * 3.2 + 0.2, next() * 3.0 - 2.0);
            let heat = 0.3 + 0.7 * next();
            let glow = 120.0 * heat * heat;
            let tint = next();
            let size = 0.0015 + 0.0025 * next();
            Particle {
                pos_size: [x + drift * frame as f32, y, z, size],
                color: [glow, glow * (0.35 + 0.5 * tint), glow * (0.9 - 0.6 * tint), 0.0],
            }
        })
        .collect()
}

#[test]
#[ignore]
fn cinematic_chain_timing() {
    let Some(gpu) = test_gpu() else { return };
    let device = &gpu.device;
    let (tex, view) = output(device);
    let ambient = Ambient { sky: [0.01, 0.011, 0.014], ground: [0.004, 0.004, 0.004], strips: 0.3 };
    let (kv, ki) = super::stills::torus_knot(2.0, 3.0, 0.32, 720, 48);
    let knot = GpuMesh::new(device, &kv, &ki);
    let gold = Material { albedo: [1.0, 0.68, 0.26], roughness: 0.2, metallic: 1.0, emissive: [0.0; 3], clearcoat: 0.0, fade: 0.0, finish: Finish::NONE };
    let model = mul(&translation([0.0, 1.5, 0.0]), &mul(&rotation_x(1.2), &scale([0.3; 3])));
    let dots = swarm(20_000, 0, 0.0);
    let buffer = {
        use wgpu::util::DeviceExt;
        device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: None, contents: bytemuck::cast_slice(&dots), usage: wgpu::BufferUsages::STORAGE })
    };
    let key = SpotLight { position: [-3.0, 5.0, 3.0], target: [0.0, 1.5, 0.0], color: [1.0, 0.9, 0.8], intensity: 900.0, outer_angle: 0.5, inner_angle: 0.3, gobo: 0.0, gobo_scale: 1.0, softness: 1.2, casts_shadow: true };
    // (label, optics, f-stop, camera moving)
    let variants = [
        ("classic", lens(false, true), 1.8, true),
        ("cinematic", lens(true, true), 1.8, true),
        ("cinematic-nostreak", OpticsSettings { streak: 0.0, ..lens(true, true) }, 1.8, true),
        ("cinematic-f16", lens(true, true), 16.0, true),
        ("cinematic-f16-still", lens(true, true), 16.0, false),
        ("cinematic-f16-still-noTAA", lens(true, false), 16.0, false),
        ("classic-f16-still-noTAA", lens(false, false), 16.0, false),
    ];
    for (label, optics, stop, moving) in variants {
        let mut forge = GhostForge::new(device, &gpu.queue, W, H);
        forge.environment = Environment::studio(device, &gpu.queue, &ambient);
        let cam = |t: f32| Camera { position: [0.4 + if moving { 0.3 * t } else { 0.0 }, 1.6, 4.5], target: [0.0, 1.5, 0.0], focal_length_mm: 50.0, f_stop: stop, focus_distance: 4.4, ..Camera::default() };
        let scene = |t: f32| ForgeScene {
            camera: cam(t),
            prev_camera: cam(t - 1.0 / 60.0),
            lights: vec![key],
            fog: dark_fog(),
            optics,
            ambient,
            meshes: vec![MeshDraw { mesh: &knot, model, prev_model: model, material: gold, casts_shadow: true, look: None, texture: None }],
            particles: Some((&buffer, dots.len() as u32)),
            swarm: None,
            splats: Vec::new(),
            particle_systems: Vec::new(),
            fields: Vec::new(),
            time: t,
        };
        for f in 0..20 {
            let mut e = device.create_command_encoder(&Default::default());
            forge.render(device, &gpu.queue, &mut e, &scene(1.0 + f as f32 / 60.0), &view);
            gpu.queue.submit([e.finish()]);
        }
        let _ = device.poll(wgpu::PollType::wait_indefinitely());
        // The fastest of several blocks of 20 pipelined frames: other work
        // on this GPU (other apps, other sessions) otherwise lands in them.
        let mut cpu = 0.0f64;
        let mut time = |optics_only: bool| {
            let mut best = f64::MAX;
            for _ in 0..8 {
                let _ = device.poll(wgpu::PollType::wait_indefinitely());
                let start = std::time::Instant::now();
                for f in 0..20 {
                    let s = scene(2.0 + f as f32 / 60.0);
                    let mut e = device.create_command_encoder(&Default::default());
                    if !optics_only {
                        let p = forge.prepare(device, &gpu.queue, &s);
                        forge.encode_surfaces(&mut e, &p);
                        forge.encode_fog(device, &mut e, &p);
                    }
                    let c = std::time::Instant::now();
                    forge.encode_optics(device, &mut e, &view);
                    let cb = e.finish();
                    if optics_only { cpu += c.elapsed().as_secs_f64() * 1000.0 / 160.0; }
                    gpu.queue.submit([cb]);
                }
                let _ = device.poll(wgpu::PollType::wait_indefinitely());
                best = best.min(start.elapsed().as_secs_f64() * 1000.0 / 20.0);
            }
            best
        };
        let optics_ms = time(true);
        let frame_ms = time(false);
        eprintln!("[cinematic] {label:20} optics CPU encode {cpu:.3} ms/frame");
        let px = read_texture(&gpu, &tex, 4);
        image::save_buffer(out_dir().join(format!("timing-{label}.png")), &px, W, H, image::ColorType::Rgba8).unwrap();
        eprintln!("[cinematic] {label:20} optics chain {optics_ms:.3} ms   whole frame {frame_ms:.3} ms   (1920x1080, TAA, moving camera, 20k emissive points)");
    }
    assert!(gpu.errors.lock().unwrap().is_empty(), "{:?}", gpu.errors.lock().unwrap());
}

#[test]
#[ignore]
fn cinematic_swarm_bloom_is_stable() {
    let Some(gpu) = test_gpu() else { return };
    let device = &gpu.device;
    let (tex, view) = output(device);
    let ambient = Ambient { sky: [0.0005; 3], ground: [0.0003; 3], strips: 0.0 };
    let n = 6000;
    let dir = out_dir();
    for (label, optics) in [("classic-noTAA", lens(false, false)), ("classic-TAA", lens(false, true)), ("cinematic-TAA", lens(true, true)), ("cinematic-TAA-nobloom", OpticsSettings { bloom: 0.0, ..lens(true, true) })] {
        let mut forge = GhostForge::new(device, &gpu.queue, W, H);
        forge.environment = Environment::studio(device, &gpu.queue, &ambient);
        let cam = Camera { position: [0.0, 1.8, 5.0], target: [0.0, 1.7, 0.0], focal_length_mm: 35.0, f_stop: 8.0, focus_distance: 5.0, ..Camera::default() };
        let buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: None,
            size: (n * std::mem::size_of::<Particle>()) as u64,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let mut frames = Vec::new();
        for f in 0..48u32 {
            // About 0.3 px a frame at this distance: every point crosses
            // pixel boundaries at a different moment.
            gpu.queue.write_buffer(&buffer, 0, bytemuck::cast_slice(&swarm(n, f, 0.0011)));
            let scene = ForgeScene {
                camera: cam,
                prev_camera: cam,
                lights: Vec::new(),
                fog: dark_fog(),
                optics: OpticsSettings { grain: 0.0, dither: 0.0, ..optics },
                ambient,
                meshes: Vec::new(),
                particles: Some((&buffer, n as u32)),
                swarm: None,
                splats: Vec::new(),
                particle_systems: Vec::new(),
                fields: Vec::new(),
                time: f as f32 / 60.0,
            };
            let mut e = device.create_command_encoder(&Default::default());
            forge.render(device, &gpu.queue, &mut e, &scene, &view);
            gpu.queue.submit([e.finish()]);
            if f >= 40 {
                let px = read_texture(&gpu, &tex, 4);
                if f < 43 {
                    image::save_buffer(dir.join(format!("swarm-{label}-{}.png", f - 40)), &px, W, H, image::ColorType::Rgba8).unwrap();
                }
                frames.push(px);
            }
        }
        // The bloom's halo alone: dim pixels at least 4 px from any point's
        // core (in any of the frames). Its total light from frame to frame.
        let luma = |p: &[u8]| 0.2126 * p[0] as f64 + 0.7152 * p[1] as f64 + 0.0722 * p[2] as f64;
        let (w, h) = (W as i32, H as i32);
        let mut near_core = vec![false; (W * H) as usize];
        for px in &frames {
            for (i, p) in px.chunks_exact(4).enumerate() {
                if luma(p) > 20.0 {
                    let (x, y) = (i as i32 % w, i as i32 / w);
                    for dy in -4..=4 {
                        for dx in -4..=4 {
                            let (u, v) = (x + dx, y + dy);
                            if u >= 0 && v >= 0 && u < w && v < h {
                                near_core[(v * w + u) as usize] = true;
                            }
                        }
                    }
                }
            }
        }
        let halo: Vec<f64> = frames.iter().map(|px| px.chunks_exact(4).enumerate().filter(|(i, _)| !near_core[*i]).map(|(_, p)| luma(p)).sum::<f64>()).collect();
        let mean = halo.iter().sum::<f64>() / halo.len() as f64;
        let spread = halo.iter().map(|h| (h - mean).abs()).fold(0.0, f64::max) / mean;
        let step = |a: &[u8], b: &[u8]| a.chunks_exact(4).zip(b.chunks_exact(4)).map(|(x, y)| (luma(x) - luma(y)).abs()).sum::<f64>() / (W * H) as f64;
        let mean3 = halo[..3].iter().sum::<f64>() / 3.0;
        let three = halo[..3].iter().map(|h| (h - mean3).abs()).fold(0.0, f64::max) / mean3;
        eprintln!("[cinematic] swarm {label:14} halo series {:?}", halo.iter().map(|h| format!("{:.4}", h / mean)).collect::<Vec<_>>());
        // Per halo pixel, frame to frame (8-bit levels): mean and 99th percentile.
        let halo_step = |a: &[u8], b: &[u8]| {
            let mut d: Vec<f64> = a.chunks_exact(4).zip(b.chunks_exact(4)).enumerate().filter(|(i, _)| !near_core[*i]).map(|(_, (x, y))| (luma(x) - luma(y)).abs()).collect();
            d.sort_by(f64::total_cmp);
            (d.iter().sum::<f64>() / d.len() as f64, d[(d.len() as f64 * 0.99) as usize], d[d.len() - 1])
        };
        let hs: Vec<String> = frames.windows(2).take(2).map(|w| { let (m, p, x) = halo_step(&w[0], &w[1]); format!("mean {m:.3} p99 {p:.1} max {x:.1}") }).collect();
        eprintln!("[cinematic] swarm {label:14} halo pixels frame to frame (3 frames): {}", hs.join(" | "));
        let steps: Vec<String> = frames.windows(2).take(3).map(|w| format!("{:.2}", step(&w[0], &w[1]))).collect();
        eprintln!("[cinematic] swarm {label:14} halo light within {:.2}% over 8 frames ({:.2}% first 3)   mean |change| per pixel {} (8-bit levels)", spread * 100.0, three * 100.0, steps.join(" "));
        let diff: Vec<u8> = frames[1]
            .chunks_exact(4)
            .zip(frames[0].chunks_exact(4))
            .flat_map(|(a, b)| {
                let d = ((luma(a) - luma(b)).abs() * 16.0).min(255.0) as u8;
                [d, d, d, 255]
            })
            .collect();
        image::save_buffer(dir.join(format!("swarm-{label}-diff16.png")), &diff, W, H, image::ColorType::Rgba8).unwrap();
    }
    assert!(gpu.errors.lock().unwrap().is_empty(), "{:?}", gpu.errors.lock().unwrap());
}
