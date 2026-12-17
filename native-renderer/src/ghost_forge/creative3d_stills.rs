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

/// A 2D Lines or Light Painting frame as the app's graph leaves it (sRGB,
/// every mip level): each path with its colour running from `a` to `b`
/// along it, drawn on from `from` to `to`, dashed every `dash` of its length.
struct Drawn { pts: Vec<[f32; 2]>, width_px: f32, a: [f32; 3], b: [f32; 3], from: f32, to: f32, dash: Option<f32> }

fn emission_frame(gpu: &TestGpu, paths: &[Drawn]) -> (wgpu::Texture, wgpu::TextureView) {
    let (w, h) = (960u32, 540u32);
    let mut px = vec![[0f32; 4]; (w * h) as usize];
    for d in paths {
        let pts: Vec<[f32; 2]> = d.pts.iter().map(|p| [p[0] * w as f32, p[1] * h as f32]).collect();
        let lens: Vec<f32> = pts.windows(2).map(|s| ((s[1][0] - s[0][0]).powi(2) + (s[1][1] - s[0][1]).powi(2)).sqrt()).collect();
        let total: f32 = lens.iter().sum::<f32>().max(1e-3);
        let r = d.width_px * 0.5;
        let reach = r * 4.0;
        let mut walked = 0.0;
        for (k, seg) in pts.windows(2).enumerate() {
            let (p, q) = (seg[0], seg[1]);
            let len = lens[k].max(1e-6);
            let (x0, x1) = ((p[0].min(q[0]) - reach).max(0.0) as u32, (p[0].max(q[0]) + reach).min(w as f32 - 1.0) as u32);
            let (y0, y1) = ((p[1].min(q[1]) - reach).max(0.0) as u32, (p[1].max(q[1]) + reach).min(h as f32 - 1.0) as u32);
            for y in y0..=y1 {
                for x in x0..=x1 {
                    let (dx, dy) = (x as f32 + 0.5 - p[0], y as f32 + 0.5 - p[1]);
                    let t = ((dx * (q[0] - p[0]) + dy * (q[1] - p[1])) / (len * len)).clamp(0.0, 1.0);
                    let dist = ((dx - t * (q[0] - p[0])).powi(2) + (dy - t * (q[1] - p[1])).powi(2)).sqrt();
                    let u = (walked + t * len) / total;
                    if u < d.from || u > d.to { continue; }
                    if let Some(dash) = d.dash && ((u / dash).fract() > 0.55) { continue; }
                    let core = 1.0 - ((dist - r * 0.7) / (r * 0.6)).clamp(0.0, 1.0);
                    let halo = (-dist / (r * 1.6)).exp() * 0.35;
                    let a = (core + halo).min(1.0);
                    if a <= 0.004 { continue; }
                    let c: [f32; 3] = std::array::from_fn(|i| d.a[i] + (d.b[i] - d.a[i]) * u);
                    let o = &mut px[(y * w + x) as usize];
                    for i in 0..3 { o[i] = o[i].max(c[i] * a); }
                    o[3] = o[3].max(a);
                }
            }
            walked += len;
        }
    }
    let to8 = |v: f32| (v.clamp(0.0, 1.0).powf(1.0 / 2.2) * 255.0).round() as u8;
    // Rows top down, as the app's Lines and Light Painting graphs leave them.
    let mut level: Vec<[u8; 4]> = (0..w * h).map(|i| {
        let p = px[i as usize];
        [to8(p[0]), to8(p[1]), to8(p[2]), (p[3].clamp(0.0, 1.0) * 255.0) as u8]
    }).collect();
    let mips = 1 + w.max(h).ilog2();
    let texture = gpu.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("Creative Light Test Emission"),
        size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
        mip_level_count: mips, sample_count: 1, dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba8Unorm,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });
    let (mut lw, mut lh) = (w, h);
    for mip in 0..mips {
        gpu.queue.write_texture(
            wgpu::TexelCopyTextureInfo { texture: &texture, mip_level: mip, origin: wgpu::Origin3d::ZERO, aspect: wgpu::TextureAspect::All },
            bytemuck::cast_slice(&level),
            wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(lw * 4), rows_per_image: Some(lh) },
            wgpu::Extent3d { width: lw, height: lh, depth_or_array_layers: 1 },
        );
        let (nw, nh) = ((lw / 2).max(1), (lh / 2).max(1));
        level = (0..nw * nh).map(|i| {
            let (x, y) = (i % nw, i / nw);
            let at = |dx: u32, dy: u32| level[((y * 2 + dy).min(lh - 1) * lw + (x * 2 + dx).min(lw - 1)) as usize];
            std::array::from_fn(|k| ((at(0, 0)[k] as u32 + at(1, 0)[k] as u32 + at(0, 1)[k] as u32 + at(1, 1)[k] as u32) / 4) as u8)
        }).collect();
        (lw, lh) = (nw, nh);
    }
    let view = texture.create_view(&Default::default());
    (texture, view)
}

/// The scene for light: the fixtures light the stage; a dim key and the
/// studio's strips only shape the housings (creative3d.ts `creative3dScene`).
fn light_scene(producer: Value, haze: f32) -> ForgeSceneDesc {
    let (position, target, focal) = surface_camera(16.0 / 9.0);
    let mut forge = json!({
        "camera": { "position": position, "target": target, "focalLength": focal, "fStop": 2.8, "focusDistance": position[2] },
        "lights": [{ "position": [-2.6, SURFACE_Y + 1.9, 2.6], "target": [0.1, SURFACE_Y - 0.1, 0.0], "angle": 0.85, "innerAngle": 0.4, "intensity": 170, "color": [1.0, 0.93, 0.84], "softness": 1.2 }],
        "ambient": { "sky": [0.002, 0.002, 0.0025], "ground": [0.001, 0.001, 0.001], "strips": 0.0 },
        "fog": { "density": haze * 0.012, "heightFalloff": 0.04, "anisotropy": 0.62, "noise": 0.55, "albedo": [0.9, 0.92, 0.96], "ambient": 0.0, "far": position[2] + 8.0 },
        "smoke": { "density": 0 },
        "optics": { "taa": true, "ssr": 0.8, "bloom": 0.55, "streak": 0.02, "dispersion": 0, "vignette": 0.15, "maxCoc": 4, "shutter": 0, "exposure": 1.0 },
        "producers": [producer],
    });
    if let Ok(extra) = std::env::var("GA_CREATIVE_SCENE")
        && let Ok(Value::Object(extra)) = serde_json::from_str::<Value>(&extra)
        && let Some(f) = forge.as_object_mut()
    {
        for (k, v) in extra { f.insert(k, v); }
    }
    ForgeSceneDesc::from_params(&json!({ "forge": forge }))
}

/// A mapped-sign design: a frame, a lattice drawing on, a dashed run and a
/// rainbow sweep, as the 2D lines would show them mid-animation.
fn light_lines() -> Vec<Drawn> {
    let mut d = vec![
        Drawn { pts: vec![[0.08, 0.12], [0.92, 0.12], [0.92, 0.88], [0.08, 0.88], [0.08, 0.12]], width_px: 5.0, a: [1.0, 0.18, 0.05], b: [1.0, 0.55, 0.1], from: 0.0, to: 1.0, dash: None },
        Drawn { pts: vec![[0.14, 0.2], [0.86, 0.2], [0.86, 0.8], [0.14, 0.8], [0.14, 0.2]], width_px: 3.5, a: [0.05, 0.45, 1.0], b: [0.05, 0.45, 1.0], from: 0.0, to: 1.0, dash: Some(0.025) },
        Drawn { pts: vec![[0.2, 0.5], [0.8, 0.5]], width_px: 4.0, a: [0.0, 1.0, 0.6], b: [0.9, 0.1, 1.0], from: 0.0, to: 1.0, dash: None },
    ];
    for i in 0..7 {
        let x = 0.2 + i as f32 * 0.1;
        d.push(Drawn { pts: vec![[x - 0.05, 0.72], [x, 0.3], [x + 0.05, 0.72]], width_px: 4.5, a: [1.0, 0.85, 0.6], b: [1.0, 0.5, 0.15], from: 0.0, to: (0.25 + 0.12 * i as f32).min(1.0), dash: None });
    }
    d
}

fn light_strokes() -> Vec<(Vec<[f32; 5]>, Drawn)> {
    (0..3).map(|k| {
        let mut p = Vec::new();
        let mut pts = Vec::new();
        for i in 0..=80 {
            let t = i as f32 / 80.0;
            let (x, y) = (0.12 + 0.76 * t, 0.3 + 0.2 * k as f32 + 0.09 * (t * 6.0 + k as f32).sin());
            p.push([x, y, 0.35 + 0.65 * (t * 3.14).sin(), (t * 2.0 - 1.0) * 0.8, (0.6 * t).min(1.0)]);
            pts.push([x, y]);
        }
        let c = [[[1.0, 0.25, 0.06], [1.0, 0.7, 0.1]], [[0.1, 0.55, 1.0], [0.4, 1.0, 0.9]], [[0.95, 0.15, 0.8], [0.5, 0.2, 1.0]]][k];
        // A snake mid-run on the middle stroke; the others fully drawn.
        let (from, to) = if k == 1 { (0.1, 0.7) } else { (0.0, 1.0) };
        (p, Drawn { pts, width_px: 14.0, a: c[0], b: c[1], from, to, dash: None })
    }).collect()
}

#[test]
#[ignore = "benchmark: writes the light-emitting Lines and Light Painting stills"]
fn creative_light_stills() {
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
    let (_out, view) = output(&gpu, width, height);
    let lines = light_lines();
    let lines_json: Vec<Value> = lines.iter().map(|d| json!({ "p": d.pts.iter().flatten().collect::<Vec<_>>(), "w": d.width_px / 1080.0 * 3.2 })).collect();
    let (_lt, lines_view) = emission_frame(&gpu, &lines);
    let strokes = light_strokes();
    let strokes_json: Vec<Value> = strokes.iter().map(|(p, _)| json!({ "p": p.iter().flatten().collect::<Vec<_>>(), "w": 0.05 })).collect();
    let drawn: Vec<Drawn> = strokes.into_iter().map(|(_, d)| d).collect();
    let (_pt, paint_view) = emission_frame(&gpu, &drawn);
    let mut cases: Vec<(String, Value, f32)> = Vec::new();
    for (m, haze) in [("frosted-neon", 0.5), ("fluted-chrome", 0.3), ("brass", 0.3), ("laser", 1.0)] {
        cases.push((format!("al3d-1-light-lines-{m}"), json!({ "kind": "creative", "mode": "lines", "material": m, "lines": lines_json, "wall": 0.02, "glow": 1.0 }), haze));
    }
    for (m, haze) in [("neon-filament", 0.5), ("liquid-chrome", 0.3), ("glass-beads", 0.3), ("gold-leaf", 0.3)] {
        cases.push((format!("al3d-2-light-paint-{m}"), json!({ "kind": "creative", "mode": "paint", "material": m, "strokes": strokes_json, "wall": 0.02, "glow": 1.0 }), haze));
    }
    // The live app's test layer: a frame and a zig-zag, 6 px lines.
    let repro = [
        Drawn { pts: vec![[0.08, 0.12], [0.92, 0.12], [0.92, 0.88], [0.08, 0.88], [0.08, 0.12]], width_px: 6.0, a: [1.0, 0.35, 0.08], b: [1.0, 0.35, 0.08], from: 0.0, to: 1.0, dash: None },
        Drawn { pts: vec![[0.15, 0.7], [0.3, 0.3], [0.45, 0.7], [0.6, 0.3], [0.75, 0.7], [0.85, 0.3]], width_px: 6.0, a: [0.1, 0.6, 1.0], b: [0.1, 0.6, 1.0], from: 0.0, to: 1.0, dash: None },
    ];
    let (_rt, repro_view) = emission_frame(&gpu, &repro);
    cases.push(("al3d-9-repro-zigzag".into(), json!({ "kind": "creative", "mode": "lines", "material": "frosted-neon", "wall": 0.05, "glow": 1.0,
        "lines": [{ "p": [0.08, 0.12, 0.92, 0.12, 0.92, 0.88, 0.08, 0.88], "closed": true, "w": 0.0056 }, { "p": [0.15, 0.7, 0.3, 0.3, 0.45, 0.7, 0.6, 0.3, 0.75, 0.7, 0.85, 0.3], "w": 0.0056 }] }), 0.3));
    for (name, producer, haze) in cases {
        if !only.is_empty() && !name.contains(only.as_str()) { continue; }
        let d = light_scene(producer, haze);
        let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, width, height, super::optics::OUTPUT_FORMAT);
        layer.creative_emission = Some(if name.contains("paint") { paint_view.clone() } else if name.contains("repro") { repro_view.clone() } else { lines_view.clone() });
        let gpu_ms = gpu_frame_ms(&gpu, &mut layer, &d, &view, 20).unwrap_or(f64::NAN);
        for f in 0..10 { frame(&gpu, &mut layer, &d, 2.0 + f as f32 / 60.0, &view); }
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
        let mut pixels = read_texture(&gpu, &_out, 4);
        caption(&mut pixels, width, height, &format!("{} - GPU {gpu_ms:.2} MS AT 1080P", name.to_uppercase()));
        let path = dir.join(format!("{name}.png"));
        image::save_buffer(&path, &pixels, width, height, image::ColorType::Rgba8).unwrap();
        eprintln!("[creative-light] {name}: GPU {gpu_ms:.2} ms; wrote {}", path.display());
    }
    let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
    let scoped = pollster::block_on(scope.pop());
    assert!(scoped.is_none(), "validation error: {scoped:?}");
}

/// Light fixtures carry no state of their own: a frame reached by stepping
/// every frame (an offline render) matches the same time reached in one jump
/// (scrubbing). And only the part of a line its 2D frame lights is drawn.
#[test]
fn creative_light_offline_matches_scrub_and_draws_only_what_is_lit() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    let (w, h) = (480u32, 270u32);
    // One line across the middle, its 2D frame lit on the left half only.
    let drawn = [Drawn { pts: vec![[0.1, 0.5], [0.9, 0.5]], width_px: 8.0, a: [1.0, 0.3, 0.1], b: [1.0, 0.3, 0.1], from: 0.0, to: 0.5, dash: None }];
    let (_t, emission) = emission_frame(&gpu, &drawn);
    let producer = json!({ "kind": "creative", "mode": "lines", "material": "frosted-neon", "wall": 0.0, "music": 0.0,
        "lines": [{ "p": [0.1, 0.5, 0.9, 0.5], "w": 0.03 }] });
    let mut d = light_scene(producer, 0.0);
    d.optics.taa = false;
    let hdr = |layer: &mut ForgeLayer| -> Vec<f32> {
        let targets = layer.targets();
        read_texture(&gpu, &targets.hdr_color.0, 8).chunks(8).map(|c| (0..3).map(|k| half_to_f32(u16::from_le_bytes([c[k * 2], c[k * 2 + 1]]))).sum::<f32>()).collect()
    };
    let (_out, view) = output(&gpu, w, h);
    let mut stepped = ForgeLayer::new(&gpu.device, &gpu.queue, w, h, super::optics::OUTPUT_FORMAT);
    stepped.creative_emission = Some(emission.clone());
    for f in 0..=60 { frame(&gpu, &mut stepped, &d, f as f32 / 60.0, &view); }
    let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
    let a = hdr(&mut stepped);
    let mut jumped = ForgeLayer::new(&gpu.device, &gpu.queue, w, h, super::optics::OUTPUT_FORMAT);
    jumped.creative_emission = Some(emission);
    frame(&gpu, &mut jumped, &d, 1.0, &view);
    let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
    let b = hdr(&mut jumped);
    let worst = a.iter().zip(&b).map(|(x, y)| (x - y).abs() / (1.0 + x.abs())).fold(0.0f32, f32::max);
    assert!(worst < 0.02, "stepped and jumped frames differ by {worst}");
    let at = |img: &[f32], x: f32| img[(0.5 * h as f32) as usize * w as usize + (x * w as f32) as usize];
    assert!(at(&a, 0.3) > 0.5, "the lit half glows: {}", at(&a, 0.3));
    assert!(at(&a, 0.75) < 0.1 * at(&a, 0.3), "the unlit half is not drawn: {}", at(&a, 0.75));
}

/// A line drawn on the left of the 2D frame lights on the left in 3D, and
/// one near the top stays near the top: the 3D path matches 2D, unmirrored.
#[test]
fn creative_light_lands_where_2d_drew_it() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    let (w, h) = (480u32, 270u32);
    // An L in the upper-left quadrant (surface uv, y down), as the app sends it.
    let drawn = [Drawn { pts: vec![[0.1, 0.15], [0.1, 0.4], [0.35, 0.4]], width_px: 8.0, a: [0.1, 1.0, 0.5], b: [0.1, 1.0, 0.5], from: 0.0, to: 1.0, dash: None }];
    let (_t, emission) = emission_frame(&gpu, &drawn);
    for material in ["frosted-neon", "fluted-chrome", "laser"] {
        let producer = json!({ "kind": "creative", "mode": "lines", "material": material, "wall": 0.0, "music": 0.0,
            "lines": [{ "p": [0.1, 0.15, 0.1, 0.4, 0.35, 0.4], "w": 0.03 }] });
        let mut d = light_scene(producer, 0.0);
        d.optics.taa = false;
        let (_out, view) = output(&gpu, w, h);
        let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, w, h, super::optics::OUTPUT_FORMAT);
        layer.creative_emission = Some(emission.clone());
        for f in 0..3 { frame(&gpu, &mut layer, &d, 1.0 + f as f32 / 60.0, &view); }
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
        let targets = layer.targets();
        let hdr: Vec<f32> = read_texture(&gpu, &targets.hdr_color.0, 8).chunks(8)
            .map(|c| (0..3).map(|k| half_to_f32(u16::from_le_bytes([c[k * 2], c[k * 2 + 1]]))).sum::<f32>()).collect();
        let (mut quad, mut total) = ([0f32; 4], 0f32);
        for y in 0..h {
            for x in 0..w {
                let v = hdr[(y * w + x) as usize];
                quad[(if y < h / 2 { 0 } else { 2 }) + if x < w / 2 { 0 } else { 1 }] += v;
                total += v;
            }
        }
        // Top-left holds the light; its mirror images (top-right, bottom-left) stay dark.
        assert!(total > 1.0, "{material}: nothing drawn");
        assert!(quad[0] > 0.8 * total, "{material}: light not in the top-left: {quad:?}");
        assert!(quad[1] < 0.05 * total && quad[2] < 0.1 * total, "{material}: mirrored: {quad:?}");
        // Its vertical stroke is at the left edge of the quadrant (x ~ 0.1).
        let col = |x: f32| (0..h / 2).map(|y| hdr[(y * w + (x * w as f32) as u32) as usize]).sum::<f32>();
        assert!(col(0.1) > 4.0 * col(0.4), "{material}: the vertical stroke is not on the left");
    }
}


/// A dark-room test drawing for the Lines looks: a wave, a frame and a
/// zig-zag, in three colours (surface uv, y down), as drawn in 2D.
fn sheet_lines() -> Vec<Drawn> {
    let wave: Vec<[f32; 2]> = (0..=60).map(|i| { let t = i as f32 / 60.0; [0.1 + 0.8 * t, 0.3 + 0.08 * (t * 9.0).sin()] }).collect();
    vec![
        Drawn { pts: wave, width_px: 6.0, a: [1.0, 0.18, 0.55], b: [1.0, 0.35, 0.2], from: 0.0, to: 1.0, dash: None },
        Drawn { pts: vec![[0.2, 0.48], [0.8, 0.48], [0.8, 0.86], [0.2, 0.86], [0.2, 0.48]], width_px: 6.0, a: [0.1, 0.55, 1.0], b: [0.3, 0.9, 1.0], from: 0.0, to: 1.0, dash: None },
        Drawn { pts: vec![[0.28, 0.76], [0.38, 0.58], [0.48, 0.76], [0.58, 0.58], [0.68, 0.76], [0.72, 0.68]], width_px: 6.0, a: [1.0, 0.7, 0.15], b: [1.0, 0.5, 0.05], from: 0.0, to: 1.0, dash: None },
    ]
}

fn drawn_json(d: &[Drawn], closed_last: bool) -> Vec<Value> {
    d.iter().enumerate().map(|(i, x)| {
        let closed = closed_last && i == 1;
        let pts: Vec<[f32; 2]> = if closed { x.pts[..x.pts.len() - 1].to_vec() } else { x.pts.clone() };
        json!({ "p": pts.iter().flatten().collect::<Vec<_>>(), "w": x.width_px / 1080.0 * 1.6, "closed": closed })
    }).collect()
}

/// Render a scene at 1080p and return (pixels, GPU ms), capturing at `time`.
fn shoot(gpu: &TestGpu, d: &ForgeSceneDesc, emission: &wgpu::TextureView, time: f32, timed: bool) -> (Vec<u8>, f64) {
    let (w, h) = (1920u32, 1080u32);
    let (out, view) = output(gpu, w, h);
    let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, w, h, super::optics::OUTPUT_FORMAT);
    layer.creative_emission = Some(emission.clone());
    // The layer's own cost: its median GPU time over an empty light scene
    // timed right before (on a shared GPU only the difference is the layer's).
    let ms = if timed {
        let empty = light_scene(json!({ "kind": "creative", "mode": "lines", "lines": [], "wall": 0.0, "haze": 0.3 }), 0.3);
        let mut base = ForgeLayer::new(&gpu.device, &gpu.queue, w, h, super::optics::OUTPUT_FORMAT);
        base.creative_emission = Some(emission.clone());
        let b = gpu_frame_ms(gpu, &mut base, &empty, &view, 30).unwrap_or(f64::NAN);
        let full = gpu_frame_ms(gpu, &mut layer, d, &view, 30).unwrap_or(f64::NAN);
        eprintln!("[sheet]   empty {b:.2} ms, with the layer {full:.2} ms");
        full - b
    } else { f64::NAN };
    for f in 0..12 { frame(gpu, &mut layer, d, time - (11 - f) as f32 / 60.0, &view); }
    let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
    (read_texture(gpu, &out, 4), ms)
}

/// A tile: the 1080p shot shrunk to `tw` wide, captioned.
fn tile(px: Vec<u8>, tw: u32, label: &str) -> image::RgbaImage {
    let img = image::RgbaImage::from_raw(1920, 1080, px).unwrap();
    let th = tw * 9 / 16;
    let mut small = image::imageops::resize(&img, tw, th, image::imageops::FilterType::Triangle);
    for p in small.pixels_mut() { p[3] = 255; }
    let (w, h) = small.dimensions();
    let mut raw = small.into_raw();
    caption(&mut raw, w, h, &label.to_uppercase());
    image::RgbaImage::from_raw(w, h, raw).unwrap()
}

fn sheet(tiles: &[image::RgbaImage], cols: u32) -> image::RgbaImage {
    let (tw, th) = tiles[0].dimensions();
    let rows = (tiles.len() as u32).div_ceil(cols);
    let gap = 6;
    let mut out = image::RgbaImage::from_pixel(cols * tw + (cols + 1) * gap, rows * th + (rows + 1) * gap, image::Rgba([40, 40, 44, 255]));
    for (i, t) in tiles.iter().enumerate() {
        let (c, r) = (i as u32 % cols, i as u32 / cols);
        image::imageops::overlay(&mut out, t, (gap + c * (tw + gap)) as i64, (gap + r * (th + gap)) as i64);
    }
    out
}

/// The review sheets: the ten Lines looks, every Light Painting brush, and
/// each particle style as a three-frame strip (wall 0, default framing).
#[test]
#[ignore = "benchmark: writes the Lines and Light Painting contact sheets"]
fn creative_light_contact_sheets() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    let dir = std::env::var("GA_FORGE_STILLS_DIR").map(std::path::PathBuf::from)
        .unwrap_or_else(|_| std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/forge-stills"));
    std::fs::create_dir_all(&dir).unwrap();
    let only = std::env::var("GA_CREATIVE_ONLY").unwrap_or_default();
    let defaults = |mode: &str| json!({ "kind": "creative", "mode": mode, "wall": 0.0, "glow": 1.0, "haze": 0.3, "music": 0.0, "spill": 1.0 });
    // Lines.
    if only.is_empty() || only.contains("lines") {
        let drawn = sheet_lines();
        let (_t, emission) = emission_frame(&gpu, &drawn);
        let lines = drawn_json(&drawn, true);
        let mut tiles = Vec::new();
        let looks = ["neon-glass", "laser", "liquid-chrome", "plasma", "fibre-optic", "led-tape", "molten-core", "electric-arc", "hologram", "volumetric"];
        let n = std::env::var("GA_CREATIVE_LOOKS").ok().and_then(|v| v.parse().ok()).unwrap_or(looks.len());
        for look in looks.into_iter().take(n) {
            let mut p = defaults("lines");
            p["material"] = json!(look);
            p["lines"] = json!(lines);
            let d = light_scene(p, 0.3);
            let (px, ms) = shoot(&gpu, &d, &emission, 3.0, true);
            eprintln!("[sheet] lines {look}: GPU {ms:.2} ms at 1080p");
            image::save_buffer(dir.join(format!("lines-{look}.png")), &px, 1920, 1080, image::ColorType::Rgba8).unwrap();
            tiles.push(tile(px, 640, &format!("{look}  +{ms:.1} ms")));
        }
        sheet(&tiles, 5).save(dir.join("sheet-lines-10-looks.png")).unwrap();
    }
    // Light Painting: three swooshes per brush.
    let strokes = light_strokes();
    let strokes_drawn: Vec<Drawn> = strokes.iter().map(|(_, d)| Drawn { from: 0.0, to: 1.0, ..Drawn { pts: d.pts.clone(), width_px: d.width_px, a: d.a, b: d.b, from: 0.0, to: 1.0, dash: None } }).collect();
    let (_pt, paint_emission) = emission_frame(&gpu, &strokes_drawn);
    let strokes_with = |brush: &str| -> Vec<Value> {
        strokes.iter().map(|(p, _)| json!({ "p": p.iter().flatten().collect::<Vec<_>>(), "w": 0.02, "b": brush })).collect()
    };
    if only.is_empty() || only.contains("paint") {
        let brushes = ["glow", "neon", "flame", "electric", "laser", "particle", "smoke", "lightning", "plasma", "aurora",
            "ribbon", "calligraphy", "spray", "paintbrush", "marker", "watercolor", "spiral", "firefly", "sap-flow", "water",
            "galaxy", "nebula", "sparkle", "vortex", "kaleido", "ink", "crystal", "bubbles", "orbit", "helix"];
        let mut tiles = Vec::new();
        for b in brushes {
            let mut p = defaults("paint");
            p["strokes"] = json!(strokes_with(b));
            let d = light_scene(p, 0.3);
            let (px, ms) = shoot(&gpu, &d, &paint_emission, 3.0, true);
            eprintln!("[sheet] paint {b}: GPU {ms:.2} ms at 1080p");
            if brushes[..10].contains(&b) { image::save_buffer(dir.join(format!("paint-{b}.png")), &px, 1920, 1080, image::ColorType::Rgba8).unwrap(); }
            tiles.push(tile(px, 480, &format!("{b}  +{ms:.1} ms")));
        }
        sheet(&tiles[..10], 5).save(dir.join("sheet-paint-top10.png")).unwrap();
        sheet(&tiles[10..], 5).save(dir.join("sheet-paint-other20.png")).unwrap();
    }
    if only.is_empty() || only.contains("particles") {
        let mut tiles = Vec::new();
        for shed in ["embers", "sparks", "pollen", "streamers", "glitter", "dissolve", "fireflies", "orbit", "motes", "smoke"] {
            let mut p = defaults("paint");
            p["strokes"] = json!(strokes_with("glow"));
            p["particles"] = json!(shed);
            let d = light_scene(p, 0.3);
            for (k, t) in [3.0f32, 4.0, 5.0].into_iter().enumerate() {
                let (px, ms) = shoot(&gpu, &d, &paint_emission, t, k == 0);
                if k == 0 { eprintln!("[sheet] particles {shed}: GPU {ms:.2} ms at 1080p"); }
                tiles.push(tile(px, 480, &format!("{shed}  t+{:.1}s", t - 3.0)));
            }
        }
        sheet(&tiles, 3).save(dir.join("sheet-particles-strips.png")).unwrap();
    }
}
