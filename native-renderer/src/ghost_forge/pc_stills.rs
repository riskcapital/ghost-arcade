//! Point cloud review stills (ignored): the scenes the app builds for a scan
//! in Apparition (`GA_PC_DIR/pc-scenes.json`, written by
//! src/lib/splat/splatForgeExport.test.ts), each effect part-way through and
//! the depth of field looks, on the bundled scan (or `GA_PC_PLY`), at 1080p
//! with the GPU time of a frame.
//!
//! `GA_PC_DIR=<dir> cargo test --release pc_stills -- --ignored --nocapture`

use serde_json::Value;

use super::layer::{ForgeLayer, ForgeSceneDesc};
use super::splat_4d::GaussianCloud;
use super::{caption, read_texture, test_gpu, TestGpu};

fn output(gpu: &TestGpu, width: u32, height: u32) -> (wgpu::Texture, wgpu::TextureView) {
    let texture = gpu.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("PC Stills Output"),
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

/// One frame; returns its GPU time in ms when `timing` is given.
fn frame(gpu: &TestGpu, layer: &mut ForgeLayer, desc: &ForgeSceneDesc, time: f32, view: &wgpu::TextureView, timing: Option<(&wgpu::QuerySet, &wgpu::Buffer, &wgpu::Buffer)>) -> Option<f64> {
    let mut encoder = gpu.device.create_command_encoder(&Default::default());
    if let Some((set, _, _)) = timing {
        layer.timing_stamp(&gpu.device, &mut encoder, set, Some(0), None);
    }
    layer.render(&gpu.device, &gpu.queue, &mut encoder, desc, time, view, None, None);
    let (set, resolve, read) = timing?;
    layer.timing_stamp(&gpu.device, &mut encoder, set, None, Some(1));
    encoder.resolve_query_set(set, 0..2, resolve, 0);
    encoder.copy_buffer_to_buffer(resolve, 0, read, 0, 16);
    gpu.queue.submit([encoder.finish()]);
    read.slice(..).map_async(wgpu::MapMode::Read, |_| {});
    let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
    let t: Vec<u64> = read.slice(..).get_mapped_range().unwrap().chunks(8).map(|c| u64::from_le_bytes(c.try_into().unwrap())).collect();
    read.unmap();
    Some(t[1].saturating_sub(t[0]) as f64 * gpu.queue.get_timestamp_period() as f64 / 1e6)
}

#[test]
#[ignore = "review stills: GA_PC_DIR=<dir with pc-scenes.json> cargo test --release pc_stills -- --ignored --nocapture"]
fn pc_stills() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    let dir = std::path::PathBuf::from(std::env::var("GA_PC_DIR").expect("GA_PC_DIR"));
    let scenes: Value = serde_json::from_str(&std::fs::read_to_string(dir.join("pc-scenes.json")).unwrap()).unwrap();
    let ply = std::env::var("GA_PC_PLY").unwrap_or_else(|_| concat!(env!("CARGO_MANIFEST_DIR"), "/assets/default-scan.ply").to_string());
    let cloud = GaussianCloud::from_reader(std::io::BufReader::new(std::fs::File::open(&ply).unwrap()), 2_000_000).unwrap();
    let only = std::env::var("GA_PC_ONLY").ok();
    let (width, height) = (1920u32, 1080u32);
    let set = gpu.device.create_query_set(&wgpu::QuerySetDescriptor { label: None, ty: wgpu::QueryType::Timestamp, count: 2 });
    let resolve = gpu.device.create_buffer(&wgpu::BufferDescriptor { label: None, size: 16, usage: wgpu::BufferUsages::QUERY_RESOLVE | wgpu::BufferUsages::COPY_SRC, mapped_at_creation: false });
    let read = gpu.device.create_buffer(&wgpu::BufferDescriptor { label: None, size: 16, usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
    let scope = gpu.device.push_error_scope(wgpu::ErrorFilter::Validation);
    let mut names: Vec<&String> = scenes["scenes"].as_object().unwrap().keys().collect();
    names.sort();
    for name in names {
        if only.as_ref().is_some_and(|o| !o.split(',').any(|n| n == name)) {
            continue;
        }
        let desc = ForgeSceneDesc::from_params(&scenes["scenes"][name]);
        let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, width, height, super::optics::OUTPUT_FORMAT);
        layer.set_splats(&gpu.device, "splat", &cloud);
        let (out, view) = output(&gpu, width, height);
        // Settle a second (TAA, the effect's ease), time a dozen frames.
        for f in 0..60 {
            frame(&gpu, &mut layer, &desc, 1.0 + f as f32 / 60.0, &view, None);
        }
        let mut ms: Vec<f64> = (0..12).filter_map(|f| frame(&gpu, &mut layer, &desc, 2.0 + f as f32 / 60.0, &view, Some((&set, &resolve, &read)))).collect();
        ms.sort_by(|a, b| a.partial_cmp(b).unwrap());
        frame(&gpu, &mut layer, &desc, 2.25, &view, None);
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
        let mut pixels = read_texture(&gpu, &out, 4);
        caption(&mut pixels, width, height, &format!("{} - {:.2} MS GPU", name.to_uppercase(), ms[0]));
        let path = dir.join(format!("{name}.png"));
        image::save_buffer(&path, &pixels, width, height, image::ColorType::Rgba8).unwrap();
        eprintln!("[pc] {name}: {:.2} ms best, {:.2} ms median GPU at {width}x{height} -> {}", ms[0], ms[ms.len() / 2], path.display());
    }
    let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
    let scoped = pollster::block_on(scope.pop());
    assert!(scoped.is_none(), "validation error: {scoped:?}");
}
