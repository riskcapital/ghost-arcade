//! Review stills for the illustrated Specters (ignored: writes PNGs).
//! GA_INK_CASES: a JSON array of `{ name, plate }` (the app's `inkPlate`),
//! GA_INK_STILLS_DIR: output folder, GA_INK_TIMES: comma-separated seconds.
use super::ink::Press;
use super::ink_art::{self, Spec};
use super::{read_texture, test_gpu};

#[test]
#[ignore = "writes the illustrated Specter review stills with per-frame timings"]
fn ink_stills() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    let cases: Vec<serde_json::Value> = std::env::var("GA_INK_CASES")
        .ok()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    let dir = std::env::var("GA_INK_STILLS_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|_| std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/ink-stills"));
    std::fs::create_dir_all(&dir).unwrap();
    let only = std::env::var("GA_INK_ONLY").unwrap_or_default();
    let times: Vec<f32> = std::env::var("GA_INK_TIMES")
        .unwrap_or_else(|_| "6".into())
        .split(',')
        .filter_map(|t| t.trim().parse().ok())
        .collect();
    let (width, height) = (
        std::env::var("GA_INK_W").ok().and_then(|v| v.parse().ok()).unwrap_or(1920u32),
        std::env::var("GA_INK_H").ok().and_then(|v| v.parse().ok()).unwrap_or(1080u32),
    );
    let format = wgpu::TextureFormat::Rgba8Unorm;
    let texture = gpu.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("Ink still"),
        size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let view = texture.create_view(&Default::default());
    let aspect = width as f32 / height as f32;
    for case in cases {
        let name = case["name"].as_str().unwrap_or("ink").to_string();
        if !only.is_empty() && !only.split(',').any(|o| name.contains(o)) {
            continue;
        }
        let spec = Spec::read(&case["plate"]);
        // CPU cost of building one frame's strokes (the dominant cost).
        let mut scratch = vec![];
        let start = std::time::Instant::now();
        for f in 0..30 {
            ink_art::draw(&mut scratch, &spec, 6. + f as f32 / 60., aspect);
        }
        let cpu = start.elapsed().as_secs_f64() * 1000. / 30.;
        let verts = scratch.len();
        let mut press = Press::new(&gpu.device, width, height, format);
        // GPU: 30 consecutive frames.
        let start = std::time::Instant::now();
        for f in 0..30 {
            let mut enc = gpu.device.create_command_encoder(&Default::default());
            press.render(&gpu.device, &gpu.queue, &mut enc, &spec, 6. + f as f32 / 60., aspect, &view);
            gpu.queue.submit([enc.finish()]);
        }
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
        let total = start.elapsed().as_secs_f64() * 1000. / 30.;
        eprintln!("[ink] {name}: {cpu:.2} ms cpu build, {total:.2} ms per frame, {verts} vertices");
        for &t in &times {
            let mut press = Press::new(&gpu.device, width, height, format);
            let mut enc = gpu.device.create_command_encoder(&Default::default());
            press.render(&gpu.device, &gpu.queue, &mut enc, &spec, t, aspect, &view);
            gpu.queue.submit([enc.finish()]);
            let pixels = read_texture(&gpu, &texture, 4);
            let path = dir.join(format!("{name}@{t}.png"));
            image::save_buffer(&path, &pixels, width, height, image::ColorType::Rgba8).unwrap();
        }
    }
    assert!(gpu.errors.lock().unwrap().is_empty(), "{:?}", gpu.errors.lock().unwrap());
}
