//! HandFX and GhostFX in Apparition: review stills and frame cost from the
//! scenes the app itself builds (src/lib/forge/apparitionFx.ts).
//!
//! The look-dev script writes one JSON file a look into `GA_FX_FRAMES`:
//! `{ name, width, height, frames: [{ t, params, shot }] }`, the layer's
//! params frame by frame as the app would send them (tracked hands or a body
//! moving through a pose sequence, or the music). Every frame is rendered in
//! order on one layer, so simulations carry over exactly as live; frames
//! marked `shot` are written as PNGs to `GA_FORGE_STILLS_DIR`, then the last
//! frame is held for 60 more frames to measure the GPU time per frame.

use serde_json::Value;

use super::layer::{ForgeLayer, ForgeSceneDesc};
use super::{read_texture, test_gpu, TestGpu};

fn output(gpu: &TestGpu, width: u32, height: u32) -> (wgpu::Texture, wgpu::TextureView) {
    let texture = gpu.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("FX Stills Output"),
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

/// GPU milliseconds per frame (median), timestamps around each frame's work.
fn gpu_ms(gpu: &TestGpu, layer: &mut ForgeLayer, desc: &ForgeSceneDesc, view: &wgpu::TextureView, start: f32, frames: usize) -> Option<f64> {
    if !gpu.device.features().contains(wgpu::Features::TIMESTAMP_QUERY) {
        return None;
    }
    let set = gpu.device.create_query_set(&wgpu::QuerySetDescriptor { label: None, ty: wgpu::QueryType::Timestamp, count: 2 });
    let resolve = gpu.device.create_buffer(&wgpu::BufferDescriptor { label: None, size: 16, usage: wgpu::BufferUsages::QUERY_RESOLVE | wgpu::BufferUsages::COPY_SRC, mapped_at_creation: false });
    let read = gpu.device.create_buffer(&wgpu::BufferDescriptor { label: None, size: 16, usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
    let period = gpu.queue.get_timestamp_period() as f64;
    let module = gpu.device.create_shader_module(wgpu::ShaderModuleDescriptor { label: None, source: wgpu::ShaderSource::Wgsl("@compute @workgroup_size(1) fn main() {}".into()) });
    let pipeline = gpu.device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor { label: None, layout: None, module: &module, entry_point: Some("main"), compilation_options: Default::default(), cache: None });
    let mut samples = Vec::new();
    for f in 0..frames {
        let mut encoder = gpu.device.create_command_encoder(&Default::default());
        let mark = |encoder: &mut wgpu::CommandEncoder, first: bool| {
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: None,
                timestamp_writes: Some(wgpu::ComputePassTimestampWrites {
                    query_set: &set,
                    beginning_of_pass_write_index: first.then_some(0),
                    end_of_pass_write_index: (!first).then_some(1),
                }),
            });
            pass.set_pipeline(&pipeline);
            pass.dispatch_workgroups(1, 1, 1);
        };
        mark(&mut encoder, true);
        layer.render(&gpu.device, &gpu.queue, &mut encoder, desc, start + f as f32 / 60.0, view, None, None);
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
    samples.sort_by(|a, b| a.partial_cmp(b).unwrap());
    samples.get(samples.len() / 2).copied()
}

#[test]
#[ignore = "look development: renders the app's HandFX and GhostFX Apparition scenes from GA_FX_FRAMES"]
fn apparition_fx_stills() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    let Ok(frames_dir) = std::env::var("GA_FX_FRAMES") else {
        eprintln!("GA_FX_FRAMES not set: skipped");
        return;
    };
    let out_dir = std::env::var("GA_FORGE_STILLS_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|_| std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/forge-stills"));
    std::fs::create_dir_all(&out_dir).unwrap();
    let only = std::env::var("GA_FX_ONLY").unwrap_or_default();
    // A picture for fields born from one (`pictureSource`), as the layer's source frame.
    let picture = std::env::var("GA_FX_PICTURE").ok().and_then(|p| image::open(p).ok()).map(|img| {
        use wgpu::util::DeviceExt;
        let rgba = img.to_rgba8();
        let tex = gpu.device.create_texture_with_data(&gpu.queue, &wgpu::TextureDescriptor {
            label: Some("FX Stills Picture"),
            size: wgpu::Extent3d { width: rgba.width(), height: rgba.height(), depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8UnormSrgb,
            usage: wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        }, wgpu::util::TextureDataOrder::LayerMajor, &rgba);
        tex.create_view(&Default::default())
    });
    let mut files: Vec<_> = std::fs::read_dir(&frames_dir).unwrap().filter_map(|e| e.ok()).map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "json")).collect();
    files.sort();
    let mut summary = Vec::new();
    for path in files {
        let doc: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        let name = doc["name"].as_str().unwrap_or("fx").to_string();
        if !only.is_empty() && !only.split(',').any(|o| name.contains(o.trim())) {
            continue;
        }
        let width = doc["width"].as_u64().unwrap_or(1920) as u32;
        let height = doc["height"].as_u64().unwrap_or(1080) as u32;
        let scope = gpu.device.push_error_scope(wgpu::ErrorFilter::Validation);
        let (out, view) = output(&gpu, width, height);
        let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, width, height, super::optics::OUTPUT_FORMAT);
        layer.field_frame = picture.as_ref().map(|v| (v.clone(), [0.0, 0.0, 1.0, 1.0]));
        let frames = doc["frames"].as_array().cloned().unwrap_or_default();
        let mut shot = 0;
        let mut last: Option<(ForgeSceneDesc, f32)> = None;
        for frame in &frames {
            let t = frame["t"].as_f64().unwrap_or(0.0) as f32;
            let desc = ForgeSceneDesc::from_params(&frame["params"]);
            let mut encoder = gpu.device.create_command_encoder(&Default::default());
            layer.render(&gpu.device, &gpu.queue, &mut encoder, &desc, t, &view, None, None);
            gpu.queue.submit([encoder.finish()]);
            if frame["shot"].as_bool().unwrap_or(false) {
                let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
                let pixels = read_texture(&gpu, &out, 4);
                let file = out_dir.join(format!("{name}-{shot}.png"));
                image::save_buffer(&file, &pixels, width, height, image::ColorType::Rgba8).unwrap();
                shot += 1;
            }
            last = Some((desc, t));
        }
        let ms = last.and_then(|(desc, t)| gpu_ms(&gpu, &mut layer, &desc, &view, t + 1.0 / 60.0, 60));
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
        let scoped = pollster::block_on(scope.pop());
        assert!(scoped.is_none(), "{name}: validation error: {scoped:?}");
        let line = format!("{name}\t{}\t{width}x{height}", ms.map_or("n/a".to_string(), |m| format!("{m:.2}")));
        eprintln!("[fx] {line}");
        summary.push(line);
    }
    std::fs::write(out_dir.join("fx-ms.tsv"), summary.join("\n") + "\n").unwrap();
}
