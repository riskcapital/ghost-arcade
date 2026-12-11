//! Look-development stills for data rooms (`data_room.rs`), rendered
//! through the Forge layer from scene JSON the way the app sends it (demo
//! series, since no DataHub runs here). Ignored by default:
//! `cargo test --release room_stills -- --ignored --nocapture`.

use super::layer::{ForgeLayer, ForgeSceneDesc};
use super::{read_texture, test_gpu};
use serde_json::{Value, json};

fn beams(color_a: [f32; 3], color_b: [f32; 3]) -> Value {
    json!([
        { "position": [-4.0, 7.5, -4.0], "target": [-1.0, 0.0, 1.0], "color": color_a, "intensity": 2200, "angle": 0.09, "innerAngle": 0.03, "softness": 1.4 },
        { "position": [4.0, 7.5, -4.0], "target": [1.0, 0.0, 1.0], "color": color_b, "intensity": 2200, "angle": 0.09, "innerAngle": 0.03, "softness": 1.4 },
        { "position": [0.0, 8.0, 5.0], "target": [0.0, 0.0, -1.0], "color": [1.0, 0.95, 0.9], "intensity": 220, "angle": 0.35, "innerAngle": 0.1, "softness": 2.0, "gobo": 0.5, "goboScale": 3.0 }
    ])
}

fn looks() -> Vec<(&'static str, Value)> {
    let floor = json!({ "kind": "primitive", "shape": "plane", "position": [0.0, 0.0, 0.0], "scale": [60.0, 1.0, 60.0],
        "material": { "albedo": [0.015, 0.015, 0.018], "roughness": 0.12, "metallic": 0.0, "clearcoat": 1.0 } });
    let ocean = json!([[0.0, 0.25, 0.35], [0.0, 0.8, 0.75], [0.4, 1.0, 0.85], [0.95, 1.0, 1.0]]);
    let ember = json!([[0.5, 0.05, 0.02], [1.0, 0.35, 0.08], [1.0, 0.72, 0.3], [1.0, 0.97, 0.85]]);
    let aurora = json!([[0.25, 0.05, 0.45], [0.9, 0.2, 0.55], [1.0, 0.6, 0.3], [1.0, 0.95, 0.85]]);
    let fog = json!({ "density": 0.045, "heightFalloff": 0.12, "anisotropy": 0.5, "noise": 0.7 });
    let optics = json!({ "bloom": 0.18, "exposure": 1.1, "vignette": 0.45 });
    let dark = json!({ "sky": [0.0006, 0.0006, 0.0009], "ground": [0.0002, 0.0002, 0.0002], "strips": 0.02 });
    let mono = json!([[0.55, 0.6, 0.7], [0.8, 0.85, 0.95], [0.95, 0.97, 1.0], [1.0, 1.0, 1.0]]);
    vec![
        ("matrix-01-lattice", json!({ "forge": {
            "camera": { "position": [7.0, 3.4, 8.0], "target": [0.0, 1.3, 0.0], "focalLength": 26, "fStop": 8, "focusDistance": 11, "motion": { "orbit": 0.05, "drift": 0.3 } },
            "lights": json!([]), "fog": json!({ "density": 0.02, "heightFalloff": 0.1, "anisotropy": 0.4, "noise": 0.5 }), "optics": optics, "ambient": dark,
            "producers": [floor, { "kind": "room", "layout": 4, "columns": 96, "rowCount": 32, "span": [11.0, 7.0], "maxHeight": 2.8, "minHeight": 0.0, "echo": 3, "fill": 0.55, "glow": 30, "palette": aurora }]
        }})),
        ("matrix-02-barcode", json!({ "forge": {
            "camera": { "position": [2.5, 2.2, 7.5], "target": [-0.5, 1.1, -6.0], "focalLength": 28, "fStop": 8, "focusDistance": 10, "motion": { "dolly": 1.0, "period": 20, "drift": 0.2 } },
            "lights": json!([]), "fog": json!({ "density": 0.035, "heightFalloff": 0.05, "anisotropy": 0.4, "noise": 0.4 }), "optics": optics, "ambient": dark,
            "producers": [floor, { "kind": "room", "layout": 5, "columns": 96, "rowCount": 14, "span": [8.0, 16.0], "maxHeight": 2.2, "echo": 2, "glow": 4, "glowAbove": 0.6, "palette": mono }]
        }})),
        ("room-01-city", json!({ "forge": {
            "camera": { "position": [7.5, 3.2, 8.5], "target": [0.0, 0.8, 0.0], "focalLength": 28, "fStop": 8, "focusDistance": 11 },
            "lights": beams([0.2, 0.6, 1.0], [1.0, 0.3, 0.7]), "fog": fog, "optics": optics, "ambient": dark,
            "producers": [floor, { "kind": "room", "layout": 0, "columns": 64, "rowCount": 24, "span": [10.0, 7.0], "maxHeight": 2.6, "echo": 5, "glow": 30, "palette": ocean, "glowAbove": 0.8 }]
        }})),
        ("room-02-arena", json!({ "forge": {
            "camera": { "position": [0.0, 1.6, 0.0], "target": [3.0, 1.4, -5.0], "focalLength": 18, "fStop": 8, "focusDistance": 6 },
            "lights": beams([1.0, 0.4, 0.1], [1.0, 0.2, 0.5]), "fog": fog, "optics": optics, "ambient": dark,
            "producers": [floor, { "kind": "room", "layout": 1, "columns": 96, "rowCount": 10, "span": [16.0, 6.0], "maxHeight": 4.0, "echo": 4, "glow": 30, "palette": ember }]
        }})),
        ("room-03-tunnel", json!({ "forge": {
            "camera": { "position": [0.0, 2.5, 1.0], "target": [0.0, 2.5, -10.0], "focalLength": 22, "fStop": 8, "focusDistance": 6 },
            "lights": json!([{ "position": [0.0, 2.5, 2.0], "target": [0.0, 2.5, -10.0], "color": [0.9, 0.95, 1.0], "intensity": 120, "angle": 0.6, "innerAngle": 0.2, "softness": 2.0 }]), "fog": json!({ "density": 0.03, "heightFalloff": 0.0, "anisotropy": 0.6, "noise": 0.5 }), "optics": optics, "ambient": dark,
            "producers": [{ "kind": "room", "layout": 2, "columns": 72, "rowCount": 40, "span": [5.0, 6.0], "center": [0.0, 0.0, 0.0], "maxHeight": 1.4, "minHeight": 0.03, "echo": 3, "glow": 5, "palette": aurora }]
        }})),
        ("room-04-wall", json!({ "forge": {
            "camera": { "position": [4.5, 2.4, 7.0], "target": [0.0, 2.2, 0.0], "focalLength": 30, "fStop": 8, "focusDistance": 8 },
            "lights": beams([0.2, 0.6, 1.0], [0.6, 0.3, 1.0]), "fog": fog, "optics": optics, "ambient": dark,
            "producers": [floor, { "kind": "room", "layout": 3, "columns": 80, "rowCount": 36, "span": [9.0, 4.6], "center": [0.0, 0.0, -1.0], "maxHeight": 1.2, "minHeight": 0.02, "echo": 4, "glow": 30, "palette": ocean }]
        }})),
    ]
}

#[test]
#[ignore]
fn room_stills() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    let (width, height) = (1920u32, 1080u32);
    let out = gpu.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("Room Still"),
        size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: super::optics::OUTPUT_FORMAT,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let view = out.create_view(&Default::default());
    let dir = std::env::var("GA_FORGE_STILLS_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|_| std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/forge-stills"));
    std::fs::create_dir_all(&dir).unwrap();
    for (name, params) in looks() {
        let desc = ForgeSceneDesc::from_params(&params);
        let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, width, height, super::optics::OUTPUT_FORMAT);
        let start = std::time::Instant::now();
        for k in 0..240 {
            let mut encoder = gpu.device.create_command_encoder(&Default::default());
            layer.render(&gpu.device, &gpu.queue, &mut encoder, &desc, 3.0 + k as f32 / 60.0, &view, None, None);
            gpu.queue.submit([encoder.finish()]);
            if k % 8 == 0 {
                let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
            }
        }
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
        let ms = start.elapsed().as_secs_f64() * 1000.0 / 240.0;
        let pixels = read_texture(&gpu, &out, 4);
        let path = dir.join(format!("{name}.png"));
        image::save_buffer(&path, &pixels, width, height, image::ColorType::Rgba8).unwrap();
        eprintln!("[room] {name}: {ms:.2} ms/frame -> {}", path.display());
    }
    assert!(gpu.errors.lock().unwrap().is_empty(), "uncaptured errors: {:?}", gpu.errors.lock().unwrap());
}
