//! Apparition 3D creative layers (AL3D-1..4): a gate on real frames and
//! the review stills with per-frame milliseconds at 1080p.
//!
//! `creative3d_gate_draws_on_its_surface` checks, from the G-buffer, that a
//! lines layer's tubes land where the 2D layer drew them and nothing else
//! stands out of the wall. `creative3d_stills_and_budget` (ignored: a
//! benchmark) writes the stills to `GA_FORGE_STILLS_DIR`; text and logo
//! masks come from `GA_CREATIVE_MASKS` (text.png, logo.png, grey alpha) or
//! a built-in block mask.

use serde_json::{json, Value};

use super::creative3d::{surface_camera, SURFACE_Y};
use super::layer::{ForgeLayer, ForgeSceneDesc};
use super::{caption, half_to_f32, read_texture, test_gpu, TestGpu};

/// The scene the app sends (src/lib/forge/creative3d.ts `creative3dScene`).
pub(super) fn scene(producer: Value, aspect: f32, haze: f32, backlight: bool) -> ForgeSceneDesc {
    let (position, target, focal) = surface_camera(aspect);
    let width = aspect * 2.0;
    let mut lights = vec![
        json!({ "position": [-width * 0.75, SURFACE_Y + 1.9, 2.6], "target": [0.1, SURFACE_Y - 0.1, 0.0], "angle": 0.85, "innerAngle": 0.4, "intensity": 260, "color": [1.0, 0.93, 0.84], "softness": 0.8 }),
        json!({ "position": [width * 0.8, SURFACE_Y - 0.6, 3.4], "target": [0.0, SURFACE_Y, 0.0], "angle": 0.8, "innerAngle": 0.3, "intensity": 90, "color": [0.62, 0.74, 1.0], "softness": 1.6 }),
    ];
    if backlight {
        lights.push(json!({ "position": [0.0, SURFACE_Y + 0.15, -1.6], "target": [0.0, SURFACE_Y - 0.2, position[2]], "angle": 0.45, "innerAngle": 0.15, "intensity": 160, "color": [1.0, 0.42, 0.2], "softness": 0.5 }));
    }
    let mut forge = json!({
        "camera": { "position": position, "target": target, "focalLength": focal, "fStop": 4.0, "focusDistance": position[2] },
        "lights": lights,
        "ambient": { "sky": [0.01, 0.011, 0.013], "ground": [0.004, 0.004, 0.004], "strips": 0.12 },
        "fog": { "density": haze * 0.012, "heightFalloff": 0.04, "anisotropy": 0.62, "noise": 0.55, "albedo": [0.9, 0.92, 0.96], "ambient": 0.0, "far": position[2] + 8.0 },
        "smoke": { "density": 0 },
        "optics": { "taa": true, "ssr": 0.7, "bloom": 0.32, "streak": 0.06, "dispersion": 0, "vignette": 0.0, "maxCoc": 3, "shutter": 0, "exposure": 1.0 },
        "producers": [producer],
    });
    // Look development: `GA_CREATIVE_SCENE` (a JSON object) replaces scene keys.
    if let Ok(extra) = std::env::var("GA_CREATIVE_SCENE")
        && let Ok(Value::Object(extra)) = serde_json::from_str::<Value>(&extra)
        && let Some(f) = forge.as_object_mut()
    {
        for (k, v) in extra {
            f.insert(k, v);
        }
    }
    ForgeSceneDesc::from_params(&json!({ "forge": forge }))
}

fn output(gpu: &TestGpu, width: u32, height: u32) -> (wgpu::Texture, wgpu::TextureView) {
    let texture = gpu.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("Creative 3D Test Output"),
        size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: super::optics::OUTPUT_FORMAT,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let view = texture.create_view(&Default::default());
    (texture, view)
}

fn frame(gpu: &TestGpu, layer: &mut ForgeLayer, desc: &ForgeSceneDesc, time: f32, view: &wgpu::TextureView) -> wgpu::SubmissionIndex {
    let mut encoder = gpu.device.create_command_encoder(&Default::default());
    layer.render(&gpu.device, &gpu.queue, &mut encoder, desc, time, view, None, None);
    gpu.queue.submit([encoder.finish()])
}

/// A lines layer the way linesCreative3d sends it: a frame, a diagonal
/// lattice and a chevron, some mid pattern (trimmed, feathered, dimmed).
fn lines_producer(material: &str) -> Value {
    let mut lines = vec![
        json!({ "p": [0.08, 0.12, 0.92, 0.12, 0.92, 0.88, 0.08, 0.88], "closed": true, "w": 0.012, "c": [1.0, 0.25, 0.08] }),
        json!({ "p": [0.14, 0.2, 0.86, 0.2, 0.86, 0.8, 0.14, 0.8], "closed": true, "w": 0.008, "c": [0.1, 0.55, 1.0], "from": 0.08, "to": 0.72, "f": 0.3 }),
    ];
    for i in 0..7 {
        let x = 0.2 + i as f32 * 0.1;
        lines.push(json!({ "p": [x - 0.05, 0.7, x, 0.3, x + 0.05, 0.7], "w": 0.01, "c": [1.0, 0.25 + 0.1 * i as f32, 0.08], "o": 0.4 + 0.1 * i as f32, "from": 0.0, "to": (0.35 + 0.1 * i as f32).min(1.0) }));
    }
    json!({ "kind": "creative", "mode": "lines", "aspect": 16.0 / 9.0, "material": material, "lines": lines, "glow": 1.0, "wall": 0.04 })
}

/// Three swooshes: pressure swelling, tilt turning, speed rising.
fn paint_producer(material: &str) -> Value {
    let strokes: Vec<Value> = (0..3).map(|k| {
        let mut p = Vec::new();
        for i in 0..=80 {
            let t = i as f32 / 80.0;
            let x = 0.12 + 0.76 * t;
            let y = 0.3 + 0.2 * k as f32 + 0.09 * (t * 6.0 + k as f32).sin();
            p.extend_from_slice(&[x, y, 0.35 + 0.65 * (t * 3.14).sin(), (t * 2.0 - 1.0) * 0.8, (0.6 * t).min(1.0)]);
        }
        let c = [[1.0, 0.3, 0.1], [0.2, 0.6, 1.0], [0.95, 0.2, 0.8]][k];
        json!({ "p": p, "w": 0.06, "c": c })
    }).collect();
    json!({ "kind": "creative", "mode": "paint", "aspect": 16.0 / 9.0, "material": material, "strokes": strokes, "glow": 1.0, "wall": 0.04 })
}

/// A mask from `GA_CREATIVE_MASKS/<name>`, else a block letter frame.
fn mask(name: &str) -> (u32, u32, Vec<u8>) {
    if let Ok(dir) = std::env::var("GA_CREATIVE_MASKS")
        && let Ok(img) = image::open(std::path::Path::new(&dir).join(name))
    {
        let img = img.to_luma8();
        return (img.width(), img.height(), img.into_raw());
    }
    let (w, h) = (256u32, 128u32);
    (w, h, (0..w * h).map(|i| { let (x, y) = (i % w, i / w); if (20..236).contains(&x) && (20..108).contains(&y) && !((60..196).contains(&x) && (50..78).contains(&y)) { 255 } else { 0 } }).collect())
}

fn extrude_producer(name: &str, front: &str, bevel: &str, side: &str, depth: f32, wall: f32, color: [f32; 3]) -> Value {
    use base64::Engine as _;
    let (w, h, alpha) = mask(name);
    let aspect = 16.0 / 9.0;
    // Centred, 70% of the surface wide (or 64% high), keeping the mask's shape.
    let mut rw = 0.7;
    let mut rh = rw * aspect * h as f32 / w as f32;
    if rh > 0.64 { rw *= 0.64 / rh; rh = 0.64; }
    json!({ "kind": "creative", "mode": "extrude", "aspect": aspect, "material": front, "bevelMaterial": bevel, "sideMaterial": side,
        "depth": depth, "bevel": depth * 0.22, "color": color, "glow": 1.0, "wall": wall,
        "mask": { "w": w, "h": h, "b64": base64::engine::general_purpose::STANDARD.encode(&alpha), "rect": [0.5 - rw / 2.0, 0.5 - rh / 2.0, rw, rh] } })
}

#[test]
fn creative3d_gate_draws_on_its_surface() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    let scope = gpu.device.push_error_scope(wgpu::ErrorFilter::Validation);
    let (w, h) = (320u32, 180u32);
    // One horizontal tube across the middle, no wall.
    let d = scene(json!({ "kind": "creative", "mode": "lines", "aspect": 16.0 / 9.0, "material": "frosted-neon", "wall": 0,
        "lines": [{ "p": [0.2, 0.5, 0.8, 0.5], "w": 0.04, "c": [1, 0.3, 0.1] }] }), 16.0 / 9.0, 0.0, false);
    let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, w, h, super::optics::OUTPUT_FORMAT);
    let (_out, view) = output(&gpu, w, h);
    for f in 0..3 {
        frame(&gpu, &mut layer, &d, 1.0 + f as f32 / 60.0, &view);
    }
    let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
    let targets = layer.targets();
    let hdr: Vec<f32> = read_texture(&gpu, &targets.hdr_color.0, 8).chunks(8)
        .map(|c| (0..3).map(|k| half_to_f32(u16::from_le_bytes([c[k * 2], c[k * 2 + 1]]))).sum::<f32>()).collect();
    let at = |x: f32, y: f32| hdr[(y * h as f32) as usize * w as usize + (x * w as f32) as usize];
    // Bright on the line, dark off it (above, below, past its ends).
    assert!(at(0.5, 0.5) > 1.0, "tube missing: {}", at(0.5, 0.5));
    for (x, y) in [(0.5, 0.3), (0.5, 0.7), (0.1, 0.5), (0.9, 0.5)] {
        assert!(at(x, y) < 0.2 * at(0.5, 0.5), "light off the line at {x},{y}: {}", at(x, y));
    }
    let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
    let scoped = pollster::block_on(scope.pop());
    assert!(scoped.is_none(), "validation error: {scoped:?}");
}

/// Pipelined wall time per frame (GPU-bound: the layer's GPU cost).
fn time_frames(gpu: &TestGpu, layer: &mut ForgeLayer, desc: &ForgeSceneDesc, view: &wgpu::TextureView, frames: usize) -> (f64, f64) {
    let mut in_flight = std::collections::VecDeque::new();
    for f in 0..30 {
        frame(gpu, layer, desc, 1.0 + f as f32 / 60.0, view);
    }
    let mut samples = Vec::new();
    for block in 0..5 {
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
        let start = std::time::Instant::now();
        for f in 0..frames {
            in_flight.push_back(frame(gpu, layer, desc, 2.0 + (block * frames + f) as f32 / 60.0, view));
            if in_flight.len() > 2 {
                let index = in_flight.pop_front().unwrap();
                let _ = gpu.device.poll(wgpu::PollType::Wait { submission_index: Some(index), timeout: None });
            }
        }
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
        in_flight.clear();
        samples.push(start.elapsed().as_secs_f64() * 1000.0 / frames as f64);
    }
    samples.sort_by(|a, b| a.partial_cmp(b).unwrap());
    (samples[0], samples[samples.len() / 2])
}

/// GPU time per frame (ms, median of `frames`): timestamps at the start
/// and end of each frame's work, so other processes' CPU load does not count.
fn gpu_frame_ms(gpu: &TestGpu, layer: &mut ForgeLayer, desc: &ForgeSceneDesc, view: &wgpu::TextureView, frames: usize) -> Option<f64> {
    if !gpu.device.features().contains(wgpu::Features::TIMESTAMP_QUERY) {
        return None;
    }
    let set = gpu.device.create_query_set(&wgpu::QuerySetDescriptor { label: Some("Creative 3D Frame Time"), ty: wgpu::QueryType::Timestamp, count: 2 });
    let resolve = gpu.device.create_buffer(&wgpu::BufferDescriptor { label: None, size: 16, usage: wgpu::BufferUsages::QUERY_RESOLVE | wgpu::BufferUsages::COPY_SRC, mapped_at_creation: false });
    let read = gpu.device.create_buffer(&wgpu::BufferDescriptor { label: None, size: 16, usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
    let period = gpu.queue.get_timestamp_period() as f64;
    // Metal drops the timestamps of an empty pass: each marker runs one thread.
    let module = gpu.device.create_shader_module(wgpu::ShaderModuleDescriptor { label: None, source: wgpu::ShaderSource::Wgsl("@compute @workgroup_size(1) fn main() {}".into()) });
    let pipeline = gpu.device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor { label: None, layout: None, module: &module, entry_point: Some("main"), compilation_options: Default::default(), cache: None });
    let mut samples = Vec::new();
    for f in 0..frames {
        let mut encoder = gpu.device.create_command_encoder(&Default::default());
        let mark = |encoder: &mut wgpu::CommandEncoder, start: bool| {
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: None,
                timestamp_writes: Some(wgpu::ComputePassTimestampWrites {
                    query_set: &set,
                    beginning_of_pass_write_index: start.then_some(0),
                    end_of_pass_write_index: (!start).then_some(1),
                }),
            });
            pass.set_pipeline(&pipeline);
            pass.dispatch_workgroups(1, 1, 1);
        };
        mark(&mut encoder, true);
        layer.render(&gpu.device, &gpu.queue, &mut encoder, desc, 3.0 + f as f32 / 60.0, view, None, None);
        mark(&mut encoder, false);
        encoder.resolve_query_set(&set, 0..2, &resolve, 0);
        encoder.copy_buffer_to_buffer(&resolve, 0, &read, 0, 16);
        gpu.queue.submit([encoder.finish()]);
        read.slice(..).map_async(wgpu::MapMode::Read, |_| {});
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
        let ticks: Vec<u64> = read.slice(..).get_mapped_range().ok()?.chunks(8).map(|c| u64::from_le_bytes(c.try_into().unwrap())).collect();
        read.unmap();
        if ticks[1] > ticks[0] {
            samples.push((ticks[1] - ticks[0]) as f64 * period / 1e6);
        }
    }
    if samples.is_empty() { eprintln!("[creative3d] no GPU timestamps (feature: {})", gpu.device.features().contains(wgpu::Features::TIMESTAMP_QUERY)); }
    samples.sort_by(|a, b| a.partial_cmp(b).unwrap());
    samples.get(samples.len() / 2).copied()
}

#[test]
#[ignore = "benchmark: writes the creative 3D review stills with per-frame ms"]
fn creative3d_stills_and_budget() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    let scope = gpu.device.push_error_scope(wgpu::ErrorFilter::Validation);
    let dir = std::env::var("GA_FORGE_STILLS_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|_| std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/forge-stills"));
    std::fs::create_dir_all(&dir).unwrap();
    let only = std::env::var("GA_CREATIVE_ONLY").unwrap_or_default();
    let (width, height) = (1920u32, 1080u32);
    let aspect = 16.0 / 9.0;
    let (_out, view) = output(&gpu, width, height);
    let cases: Vec<(&str, Value, f32, bool)> = vec![
        // The same scene with nothing in it: subtract for the geometry's own cost.
        ("al3d-0-baseline-empty", json!({ "kind": "creative", "mode": "lines", "lines": [], "wall": 0.04 }), 0.3, false),
        ("al3d-1-lines-fluted-chrome", lines_producer("fluted-chrome"), 0.3, false),
        ("al3d-1-lines-frosted-neon", lines_producer("frosted-neon"), 0.6, false),
        ("al3d-1-lines-burnished-brass", lines_producer("brass"), 0.3, false),
        ("al3d-1-lines-laser", lines_producer("laser"), 1.0, false),
        ("al3d-2-paint-liquid-chrome", paint_producer("liquid-chrome"), 0.3, false),
        ("al3d-2-paint-neon-filament", paint_producer("neon-filament"), 0.6, false),
        ("al3d-2-paint-glass-beads", paint_producer("glass-beads"), 0.3, false),
        ("al3d-2-paint-gold-leaf", paint_producer("gold-leaf"), 0.3, false),
        ("al3d-3-text-mirror-chrome", extrude_producer("text.png", "chrome", "chrome", "brass", 0.16, 0.045, [1.0, 0.5, 0.2]), 0.3, false),
        ("al3d-3-text-backlit-neon", extrude_producer("text.png", "neon", "chrome", "chrome", 0.14, 0.0, [1.0, 0.32, 0.12]), 1.0, true),
        ("al3d-3-text-frosted-glass", extrude_producer("text.png", "frosted-glass", "chrome", "chrome", 0.16, 0.045, [1.0, 0.5, 0.2]), 0.3, false),
        ("al3d-4-svg-brushed-brass", extrude_producer("logo.png", "brass", "chrome", "brass", 0.12, 0.045, [1.0, 0.6, 0.3]), 0.3, false),
        ("al3d-4-svg-glass", extrude_producer("logo.png", "glass", "glass", "glass", 0.12, 0.05, [0.4, 0.7, 1.0]), 0.3, false),
        ("al3d-4-svg-emissive", extrude_producer("logo.png", "emissive", "chrome", "chrome", 0.1, 0.0, [0.15, 0.6, 1.0]), 0.8, true),
    ];
    let empty_desc = scene(json!({ "kind": "creative", "mode": "lines", "lines": [], "wall": 0.04 }), aspect, 0.3, false);
    let mut empty = ForgeLayer::new(&gpu.device, &gpu.queue, width, height, super::optics::OUTPUT_FORMAT);
    for (name, producer, haze, backlight) in cases {
        if !only.is_empty() && !name.contains(only.as_str()) {
            continue;
        }
        let d = scene(producer, aspect, haze, backlight);
        let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, width, height, super::optics::OUTPUT_FORMAT);
        let (best, median) = time_frames(&gpu, &mut layer, &d, &view, 30);
        // The empty scene timed right before: on a shared GPU only the difference is the layer's.
        let base = gpu_frame_ms(&gpu, &mut empty, &empty_desc, &view, 40).unwrap_or(f64::NAN);
        let gpu_ms = gpu_frame_ms(&gpu, &mut layer, &d, &view, 40).unwrap_or(f64::NAN);
        eprintln!("[creative3d] {name}: GPU {gpu_ms:.2} ms median per frame (empty scene {base:.2} ms, +{:.2} ms for the geometry); wall {best:.2} ms best, {median:.2} ms median at {width}x{height}", gpu_ms - base);
        for f in 0..8 {
            frame(&gpu, &mut layer, &d, 2.0 + f as f32 / 60.0, &view);
        }
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
        let mut pixels = read_texture(&gpu, &_out, 4);
        caption(&mut pixels, width, height, &format!("{} - GPU {gpu_ms:.2} MS AT 1080P (+{:.2} OVER EMPTY SCENE)", name.to_uppercase(), gpu_ms - base));
        let path = dir.join(format!("{name}.png"));
        image::save_buffer(&path, &pixels, width, height, image::ColorType::Rgba8).unwrap();
        eprintln!("[creative3d] wrote {}", path.display());
    }
    let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
    let scoped = pollster::block_on(scope.pop());
    assert!(scoped.is_none(), "validation error: {scoped:?}");
}
