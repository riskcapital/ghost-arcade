//! Interactive Stage review stills and budget (ignored: a benchmark).
//!
//! The scenes are the app's own (`interactiveStage.test.ts` writes them with
//! `GA_INTERACTIVE_STAGE_OUT`): the same mapped facade as Mercury Cascade
//! (obsidian ledges, mercury orbs) and Real Objects (black catchers). Each is
//! run for eight simulated seconds, timed at 1080p, and written as a PNG to
//! `GA_FORGE_STILLS_DIR`.

use serde_json::{json, Value};

use super::layer::{ForgeLayer, ForgeSceneDesc};
use super::{caption, read_texture, test_gpu, TestGpu};

fn output(gpu: &TestGpu, width: u32, height: u32) -> (wgpu::Texture, wgpu::TextureView) {
    let texture = gpu.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("Interactive Stage Test Output"),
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

/// GPU milliseconds of one frame (timestamps round the whole layer), or
/// none without timestamp queries. The GPU here is shared with other apps,
/// so wall time says little; the median of these is the frame's own cost.
fn gpu_ms(gpu: &TestGpu, layer: &mut ForgeLayer, desc: &ForgeSceneDesc, time: f32, view: &wgpu::TextureView) -> Option<f64> {
    if !gpu.device.features().contains(wgpu::Features::TIMESTAMP_QUERY) {
        return None;
    }
    let set = gpu.device.create_query_set(&wgpu::QuerySetDescriptor { label: None, ty: wgpu::QueryType::Timestamp, count: 2 });
    let resolve = gpu.device.create_buffer(&wgpu::BufferDescriptor { label: None, size: 16, usage: wgpu::BufferUsages::QUERY_RESOLVE | wgpu::BufferUsages::COPY_SRC, mapped_at_creation: false });
    let read = gpu.device.create_buffer(&wgpu::BufferDescriptor { label: None, size: 16, usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
    let mut encoder = gpu.device.create_command_encoder(&Default::default());
    layer.timing_stamp(&gpu.device, &mut encoder, &set, Some(0), None);
    layer.render(&gpu.device, &gpu.queue, &mut encoder, desc, time, view, None, None);
    layer.timing_stamp(&gpu.device, &mut encoder, &set, None, Some(1));
    encoder.resolve_query_set(&set, 0..2, &resolve, 0);
    encoder.copy_buffer_to_buffer(&resolve, 0, &read, 0, 16);
    gpu.queue.submit([encoder.finish()]);
    read.slice(..).map_async(wgpu::MapMode::Read, |_| {});
    let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
    let stamps: Vec<u64> = bytemuck::cast_slice::<u8, u64>(&read.slice(..).get_mapped_range().ok()?).to_vec();
    Some(stamps[1].saturating_sub(stamps[0]) as f64 * gpu.queue.get_timestamp_period() as f64 / 1e6)
}

fn median_gpu_ms(gpu: &TestGpu, layer: &mut ForgeLayer, desc: &ForgeSceneDesc, t: &mut f32, view: &wgpu::TextureView, frames: usize) -> (f64, f64) {
    let mut ms: Vec<f64> = (0..frames).filter_map(|_| { *t += 1.0 / 60.0; gpu_ms(gpu, layer, desc, *t, view) }).collect();
    ms.sort_by(|a, b| a.partial_cmp(b).unwrap());
    if ms.is_empty() { return (f64::NAN, f64::NAN); }
    (ms[0], ms[ms.len() / 2])
}

/// A scene the app wrote, or a small stand-in when it has not.
fn stage(dir: &std::path::Path, name: &str, look: &str) -> Value {
    std::fs::read_to_string(dir.join(format!("{name}.json")))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_else(|| json!({
            "look": look, "aspectFree": true,
            "faces": [{ "origin": [0, 0, 0.5], "u": [1, 0, 0], "v": [0, 1, 0], "depth": 0.5, "points": [[-1.5, -0.3], [1.5, -0.3], [1.5, 0.0], [-1.5, 0.0]] }],
            "orbs": { "count": 256, "radius": 0.075, "spawn": { "center": [0, 1.6, 0.5], "extent": [1.6, 0.08, 0.2] } },
        }))
}

#[test]
#[ignore = "benchmark: writes the Interactive Stage review stills with per-frame ms"]
fn interactive_stage_stills_and_budget() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    let scope = gpu.device.push_error_scope(wgpu::ErrorFilter::Validation);
    let dir = std::env::var("GA_FORGE_STILLS_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|_| std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/forge-stills"));
    std::fs::create_dir_all(&dir).unwrap();
    let (width, height) = (1920u32, 1080u32);
    let (out, view) = output(&gpu, width, height);
    if std::env::var("GA_INTERACTIVE_STAGE_PROFILE").is_ok() {
        let base = stage(&dir, "mercury-cascade", "sculpture");
        let off = json!({ "dust": { "count": 0 }, "orbs": { "count": 0 }, "haze": 0, "ssr": 0, "taa": false, "maxCoc": 0 });
        let mut patches: Vec<(Value, u8)> = vec![(json!(null), 3), (json!("blocks"), 3), (off.clone(), 3), (json!({ "practical": 0 }), 3), (json!({ "key": 0, "rim": 0, "practical": 0 }), 3), (json!({}), 3), (json!(null), 3), (json!("blocks"), 3)];
        if let Ok(extra) = std::env::var("GA_INTERACTIVE_STAGE_PROFILE_PATCH") { patches.push((serde_json::from_str(&extra).unwrap(), 3)); }
        for (patch, stages) in patches {
            let mut s = base.clone();
            if let (Some(o), Value::Object(p)) = (s.as_object_mut(), patch.clone()) { o.extend(p); }
            // null: an empty forge scene, the cost of the frame itself on this GPU right now.
            let desc = if patch == json!("blocks") {
                // Reference: a Map Blocks wall (a shipped 60 fps scene), as blocks_stills.rs draws it.
                ForgeSceneDesc::from_params(&json!({ "forge": {
                    "fog": { "density": 0 }, "smoke": { "density": 0 },
                    "producers": [{ "kind": "blocks", "layout": "grid", "cols": 6, "rows": 4, "behavior": "tiles", "depth": 0.5, "bevel": 0.06, "room": "black", "open": 0.5,
                        "material": { "albedo": [0.8, 0.77, 0.7], "roughness": 0.95 } }],
                }}))
            } else if patch.is_null() {
                ForgeSceneDesc::from_params(&json!({ "forge": { "producers": [], "fog": { "density": 0 }, "lights": [] } }))
            } else {
                ForgeSceneDesc::from_params(&json!({ "apparition": { "interactiveStage": s } }))
            };
            let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, width, height, super::optics::OUTPUT_FORMAT);
            layer.set_display_aspect(Some(width as f32 / height as f32));
            layer.stages = stages;
            for f in 0..40 { frame(&gpu, &mut layer, &desc, f as f32 / 60.0, &view); }
            let mut t = 1.0;
            let (best, median) = median_gpu_ms(&gpu, &mut layer, &desc, &mut t, &view, 30);
            eprintln!("[interactive-stage] profile {patch} stages {stages}: GPU {best:.2} ms best, {median:.2} ms median");
        }
        if std::env::var("GA_INTERACTIVE_STAGE_PROFILE").as_deref() == Ok("only") {
            return;
        }
    }
    let only = std::env::var("GA_INTERACTIVE_STAGE_ONLY").ok();
    // GA_INTERACTIVE_STAGE_NAMES=a,b: other scenes the app wrote (presets, elements).
    let named: Vec<(String, &str)> = std::env::var("GA_INTERACTIVE_STAGE_NAMES").ok()
        .map(|list| list.split(',').filter(|n| !n.is_empty()).map(|n| (n.to_string(), "sculpture")).collect())
        .unwrap_or_else(|| [("mercury-cascade", "sculpture"), ("crystal", "sculpture"), ("real-objects", "realObjects"), ("default-3d", "sculpture")].map(|(n, l)| (n.to_string(), l)).to_vec());
    for (name, look) in named.iter().map(|(n, l)| (n.as_str(), *l)) {
        if only.as_deref().is_some_and(|o| o != name) { continue; }
        let mut s = stage(&dir, name, look);
        if let Ok(extra) = std::env::var("GA_INTERACTIVE_STAGE_PATCH")
            && let (Some(o), Ok(Value::Object(p))) = (s.as_object_mut(), serde_json::from_str::<Value>(&extra))
        {
            o.extend(p);
        }
        let desc = ForgeSceneDesc::from_params(&json!({ "apparition": { "interactiveStage": s } }));
        let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, width, height, super::optics::OUTPUT_FORMAT);
        layer.set_display_aspect(Some(width as f32 / height as f32));
        // Eight seconds of rain, settling on the ledges.
        let mut t = 0.0f32;
        for f in 0..480 {
            t = f as f32 / 60.0;
            frame(&gpu, &mut layer, &desc, t, &view);
            if f % 30 == 0 {
                let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
            }
        }
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
        // GA_INTERACTIVE_STAGE_STRIP=<frames>: three frames that far apart, for motion strips.
        if let Some(step) = std::env::var("GA_INTERACTIVE_STAGE_STRIP").ok().and_then(|s| s.parse::<u32>().ok()) {
            for k in 0..3 {
                for _ in 0..if k == 0 { 1 } else { step } {
                    t += 1.0 / 60.0;
                    frame(&gpu, &mut layer, &desc, t, &view);
                }
                let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
                let pixels = read_texture(&gpu, &out, 4);
                image::save_buffer(dir.join(format!("{name}-{k}.png")), &pixels, width, height, image::ColorType::Rgba8).unwrap();
            }
        }
        // GA_INTERACTIVE_STAGE_QUICK: stills only, no timing.
        let quick = std::env::var("GA_INTERACTIVE_STAGE_QUICK").is_ok();
        // Throughput with two frames in flight: GPU-bound frame time.
        let mut samples = Vec::new();
        let mut in_flight = std::collections::VecDeque::new();
        for block in 0..if quick { 0 } else { 5 } {
            let start = std::time::Instant::now();
            for f in 0..30 {
                t += 1.0 / 60.0;
                in_flight.push_back(frame(&gpu, &mut layer, &desc, t, &view));
                if in_flight.len() > 2 {
                    let index = in_flight.pop_front().unwrap();
                    let _ = gpu.device.poll(wgpu::PollType::Wait { submission_index: Some(index), timeout: None });
                }
                let _ = (block, f);
            }
            let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
            in_flight.clear();
            samples.push(start.elapsed().as_secs_f64() * 1000.0 / 30.0);
        }
        samples.sort_by(|a, b| a.partial_cmp(b).unwrap());
        let (best, median) = if samples.is_empty() { (f64::NAN, f64::NAN) } else { (samples[0], samples[samples.len() / 2]) };
        let (gpu_best, gpu_median) = if quick { (f64::NAN, f64::NAN) } else { median_gpu_ms(&gpu, &mut layer, &desc, &mut t, &view, 60) };
        eprintln!("[interactive-stage] {name}: GPU {gpu_best:.2} ms best, {gpu_median:.2} ms median (timestamps)");
        let orbs = s["orbs"]["count"].as_u64().unwrap_or(0);
        let faces = s["faces"].as_array().map_or(0, Vec::len);
        eprintln!("[interactive-stage] {name}: wall {best:.2} ms best, {median:.2} ms median per frame (shared GPU) at {width}x{height} ({orbs} orbs, {faces} faces)");
        // Still: a few settled frames so TAA converges on the final one.
        for _ in 0..8 {
            t += 1.0 / 60.0;
            frame(&gpu, &mut layer, &desc, t, &view);
        }
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
        let mut pixels = read_texture(&gpu, &out, 4);
        if std::env::var("GA_INTERACTIVE_STAGE_CAPTION").is_ok() {
            caption(&mut pixels, width, height, &format!("{} - {gpu_median:.2} MS GPU", name.to_uppercase()));
        }
        let path = dir.join(format!("after-{name}.png"));
        image::save_buffer(&path, &pixels, width, height, image::ColorType::Rgba8).unwrap();
        eprintln!("[interactive-stage] wrote {}", path.display());
    }
    let scoped = pollster::block_on(scope.pop());
    assert!(scoped.is_none(), "validation error: {scoped:?}");
}
