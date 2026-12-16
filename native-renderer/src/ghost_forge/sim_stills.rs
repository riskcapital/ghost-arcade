//! Stills and GPU timing for the Apparition sims (`sim.rs`), rendered on
//! the platform's GPU from the payloads the editor sends. Ignored by
//! default: `cargo test --release sim_stills -- --ignored --nocapture`
//! (`GA_SIM_STILLS_DIR` picks the folder).
//!
//! Map Sim: a facade `.glb` (tests/fixtures/facade.glb: pilasters, a deep
//! balcony, recessed glass) under two projectors whose lenses come through
//! `parse_projector_view_scene` exactly as `set_projection_sim_view` sends
//! them. The old native path (`projector_view.rs`) renders the same view
//! for the before/after pair. Stage Sim: a four-screen arena.

use std::collections::HashMap;
use std::sync::Arc;

use serde_json::{Value, json};

use super::camera::{self, Mat4};
use super::sim::{MapLook, SimRenderer, StageDesc};
use super::{TestGpu, read_texture, test_gpu};
use crate::projector_view::{self, ProjectorViewMeshData};

const W: u32 = 1920;
const H: u32 = 1080;

fn out_dir() -> std::path::PathBuf {
    let dir = std::env::var("GA_SIM_STILLS_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|_| std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/sim-stills"));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// The meshes of a `.glb` (positions, normals, u32 or u16 indices), by
/// mesh name: what the editor's GLTF loader hands `set_projection_sim_meshes`.
fn read_glb(bytes: &[u8]) -> HashMap<String, Arc<ProjectorViewMeshData>> {
    let u32_at = |o: usize| u32::from_le_bytes(bytes[o..o + 4].try_into().unwrap()) as usize;
    assert_eq!(u32_at(0), 0x4654_6C67, "glTF magic");
    let json_len = u32_at(12);
    let doc: Value = serde_json::from_slice(&bytes[20..20 + json_len]).unwrap();
    let bin = &bytes[20 + json_len + 8..];
    let accessor = |index: &Value| -> (Vec<u8>, u64, usize, usize) {
        let a = &doc["accessors"][index.as_u64().unwrap() as usize];
        let view = &doc["bufferViews"][a["bufferView"].as_u64().unwrap() as usize];
        let offset = view["byteOffset"].as_u64().unwrap_or(0) as usize + a["byteOffset"].as_u64().unwrap_or(0) as usize;
        let count = a["count"].as_u64().unwrap() as usize;
        let comps = match a["type"].as_str().unwrap() { "VEC3" => 3, _ => 1 };
        (bin[offset..offset + view["byteLength"].as_u64().unwrap() as usize].to_vec(), a["componentType"].as_u64().unwrap(), count, comps)
    };
    let floats = |(data, _, count, comps): (Vec<u8>, u64, usize, usize)| -> Vec<f32> {
        (0..count * comps).map(|k| f32::from_le_bytes(data[k * 4..k * 4 + 4].try_into().unwrap())).collect()
    };
    let mut out = HashMap::new();
    for mesh in doc["meshes"].as_array().unwrap() {
        let prim = &mesh["primitives"][0];
        let positions = floats(accessor(&prim["attributes"]["POSITION"]));
        let normals = floats(accessor(&prim["attributes"]["NORMAL"]));
        let (data, kind, count, _) = accessor(&prim["indices"]);
        let indices = (0..count)
            .map(|k| if kind == 5125 { u32::from_le_bytes(data[k * 4..k * 4 + 4].try_into().unwrap()) } else { u16::from_le_bytes(data[k * 2..k * 2 + 2].try_into().unwrap()) as u32 })
            .collect();
        out.insert(mesh["name"].as_str().unwrap().to_string(), Arc::new(ProjectorViewMeshData { positions, normals, indices }));
    }
    out
}

fn floor_mesh() -> Arc<ProjectorViewMeshData> {
    let s = 40.0;
    Arc::new(ProjectorViewMeshData {
        positions: vec![-s, 0.0, -s, s, 0.0, -s, s, 0.0, s, -s, 0.0, s],
        normals: vec![0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0],
        indices: vec![0, 2, 1, 0, 3, 2],
    })
}

fn flat(m: &Mat4) -> Vec<f32> {
    m.iter().flatten().copied().collect()
}

/// A GL (clip z -1..1) projector lens as projectorLens.ts builds it: 16:9,
/// `throw` = distance / image width, lens shift in image heights.
fn gl_projection(throw: f32, shift: [f32; 2], near: f32, far: f32) -> Mat4 {
    let half_w = 0.5 / throw * near;
    let half_h = half_w * 9.0 / 16.0;
    let (l, r) = (-half_w + shift[0] * 2.0 * half_w, half_w + shift[0] * 2.0 * half_w);
    let (b, t) = (-half_h + shift[1] * 2.0 * half_h, half_h + shift[1] * 2.0 * half_h);
    [
        [2.0 * near / (r - l), 0.0, 0.0, 0.0],
        [0.0, 2.0 * near / (t - b), 0.0, 0.0],
        [(r + l) / (r - l), (t + b) / (t - b), -(far + near) / (far - near), -1.0],
        [0.0, 0.0, -2.0 * far * near / (far - near), 0.0],
    ]
}

/// The `set_projection_sim_view` payload: floor, facade, windows and the
/// projectors (id, position, aim, throw, shift; `content_from` optional).
fn map_view(projectors: &[(&str, [f32; 3], [f32; 3], f32, [f32; 2], Option<&str>)]) -> Value {
    let identity = flat(&[[1.0, 0.0, 0.0, 0.0], [0.0, 1.0, 0.0, 0.0], [0.0, 0.0, 1.0, 0.0], [0.0, 0.0, 0.0, 1.0]]);
    json!({ "view": {
        "objects": [
            { "mesh": "floor", "id": "floor", "matrix": identity, "receive": true },
            { "mesh": "facade", "id": "facade", "matrix": identity, "receive": true },
            { "mesh": "windows", "id": "windows", "matrix": identity, "receive": false }
        ],
        "projectors": projectors.iter().map(|(id, position, target, throw, shift, from)| json!({
            "id": id,
            "view": flat(&camera::look_at(*position, *target, [0.0, 1.0, 0.0])),
            "projection": flat(&gl_projection(*throw, *shift, 0.3, 120.0)),
            "position": position,
            "near": 0.3, "far": 120.0,
            "crop": [0, 0, 1, 1],
            "content_from": from,
        })).collect::<Vec<_>>()
    }})
}

/// A bright graphic programme frame (sRGB bytes): bands, rings and a grid,
/// so coverage and shadows read at a glance.
fn programme(width: u32, height: u32, hue: f32) -> Vec<u8> {
    let mut px = vec![0u8; (width * height * 4) as usize];
    for y in 0..height {
        for x in 0..width {
            let (u, v) = (x as f32 / width as f32, y as f32 / height as f32);
            let wave = (u * 9.0 + (v * 6.0).sin() * 0.8 + hue * 6.0).sin() * 0.5 + 0.5;
            let ring = ((((u - 0.5) * 1.78).hypot(v - 0.5) * 22.0 - hue * 4.0).sin() * 0.5 + 0.5).powf(6.0);
            let grid = if (x % 120) < 4 || (y % 120) < 4 { 1.0 } else { 0.0 };
            let h = (hue + u * 0.35 + v * 0.15 + wave * 0.12).fract();
            let (r, g, b) = hsv(h, 0.85, 0.35 + 0.65 * wave);
            let k = ((y * width + x) * 4) as usize;
            let mix = |c: f32| ((c * (1.0 - ring * 0.6) + ring * 0.9).max(grid * 0.95).min(1.0) * 255.0) as u8;
            px[k] = mix(r);
            px[k + 1] = mix(g);
            px[k + 2] = mix(b);
            px[k + 3] = 255;
        }
    }
    px
}

fn hsv(h: f32, s: f32, v: f32) -> (f32, f32, f32) {
    let i = (h * 6.0).floor();
    let f = h * 6.0 - i;
    let (p, q, t) = (v * (1.0 - s), v * (1.0 - s * f), v * (1.0 - s * (1.0 - f)));
    match i as i32 % 6 {
        0 => (v, t, p),
        1 => (q, v, p),
        2 => (p, v, t),
        3 => (p, q, v),
        4 => (t, p, v),
        _ => (v, p, q),
    }
}

fn texture(gpu: &TestGpu, width: u32, height: u32, pixels: &[u8], usage: wgpu::TextureUsages) -> wgpu::Texture {
    let texture = gpu.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("Sim Still Texture"),
        size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba8Unorm,
        usage: usage | wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });
    if !pixels.is_empty() {
        gpu.queue.write_texture(
            wgpu::TexelCopyTextureInfo { texture: &texture, mip_level: 0, origin: wgpu::Origin3d::ZERO, aspect: wgpu::TextureAspect::All },
            pixels,
            wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(width * 4), rows_per_image: Some(height) },
            wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
        );
    }
    texture
}

fn save(gpu: &TestGpu, texture: &wgpu::Texture, width: u32, height: u32, name: &str) {
    let pixels = read_texture(gpu, texture, 4);
    let path = out_dir().join(format!("{name}.png"));
    image::save_buffer(&path, &pixels, width, height, image::ColorType::Rgba8).unwrap();
    eprintln!("[sim] {name} -> {}", path.display());
}

/// Run `frame` until the temporal history settles, then time 60 frames on
/// the GPU (timestamps around each frame's work, median): the GPU's own
/// milliseconds, apart from whatever else shares it. Wall clock when the
/// adapter has no timestamps.
fn settle_and_time(gpu: &TestGpu, mut frame: impl FnMut(&mut wgpu::CommandEncoder, f32)) -> f64 {
    for k in 0..30 {
        let mut encoder = gpu.device.create_command_encoder(&Default::default());
        frame(&mut encoder, 2.0 + k as f32 / 60.0);
        gpu.queue.submit([encoder.finish()]);
    }
    let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
    let stamps = gpu.device.features().contains(wgpu::Features::TIMESTAMP_QUERY);
    let set = gpu.device.create_query_set(&wgpu::QuerySetDescriptor { label: Some("Sim Timing"), ty: wgpu::QueryType::Timestamp, count: 2 });
    let resolve = gpu.device.create_buffer(&wgpu::BufferDescriptor { label: None, size: 16, usage: wgpu::BufferUsages::QUERY_RESOLVE | wgpu::BufferUsages::COPY_SRC, mapped_at_creation: false });
    let read = gpu.device.create_buffer(&wgpu::BufferDescriptor { label: None, size: 16, usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
    let module = gpu.device.create_shader_module(wgpu::ShaderModuleDescriptor { label: None, source: wgpu::ShaderSource::Wgsl("@compute @workgroup_size(1) fn main() {}".into()) });
    let fence = gpu.device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor { label: None, layout: None, module: &module, entry_point: Some("main"), compilation_options: Default::default(), cache: None });
    let stamp = |encoder: &mut wgpu::CommandEncoder, begin: Option<u32>, end: Option<u32>| {
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
            label: None,
            timestamp_writes: Some(wgpu::ComputePassTimestampWrites { query_set: &set, beginning_of_pass_write_index: begin, end_of_pass_write_index: end }),
        });
        pass.set_pipeline(&fence);
        pass.dispatch_workgroups(1, 1, 1);
    };
    let mut samples = Vec::new();
    for k in 0..60 {
        let mut encoder = gpu.device.create_command_encoder(&Default::default());
        if stamps { stamp(&mut encoder, Some(0), None); }
        frame(&mut encoder, 2.5 + k as f32 / 600.0);
        let start = std::time::Instant::now();
        if stamps {
            stamp(&mut encoder, None, Some(1));
            encoder.resolve_query_set(&set, 0..2, &resolve, 0);
            encoder.copy_buffer_to_buffer(&resolve, 0, &read, 0, 16);
        }
        gpu.queue.submit([encoder.finish()]);
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
        if stamps {
            read.slice(..).map_async(wgpu::MapMode::Read, |_| {});
            let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
            let t: Vec<u64> = { let range = read.slice(..).get_mapped_range().expect("mapped"); range.chunks_exact(8).map(|c| u64::from_le_bytes(c.try_into().unwrap())).collect() };
            read.unmap();
            samples.push(t[1].saturating_sub(t[0]) as f64 * gpu.queue.get_timestamp_period() as f64 / 1e6);
        } else {
            samples.push(start.elapsed().as_secs_f64() * 1000.0);
        }
    }
    samples.sort_by(f64::total_cmp);
    samples[samples.len() / 2]
}

const PROJ_A: (&str, [f32; 3], [f32; 3], f32, [f32; 2], Option<&str>) = ("A", [-7.0, 1.6, 21.0], [0.0, 6.5, 0.0], 0.95, [0.0, 0.0], None);
const PROJ_B: (&str, [f32; 3], [f32; 3], f32, [f32; 2], Option<&str>) = ("B", [6.5, 13.5, 20.0], [0.0, 6.5, 0.0], 0.95, [0.0, 0.0], None);

fn map_look(beams: bool, projectors: usize, surface: &str) -> Value {
    json!({
        "camera": { "position": [11.0, 5.0, 25.0], "target": [-1.0, 5.8, 0.0], "fov": 42 },
        "beams": beams, "haze": 0.7, "surface": surface,
        "objects": [{ "id": "floor", "surface": "concrete" }, { "id": "windows", "surface": "glass" }],
        "projectors": (0..2).map(|i| json!({ "lumens": 22000, "enabled": i < projectors })).collect::<Vec<_>>(),
        "ambient": 0.35, "exposure": 1.0
    })
}

#[test]
#[ignore]
fn sim_stills() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    let glb = std::fs::read(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/facade.glb")).unwrap();
    let mut meshes = read_glb(&glb);
    meshes.insert("floor".to_string(), floor_mesh());
    let content = texture(&gpu, W, H, &programme(W, H, 0.55), wgpu::TextureUsages::empty());
    let content_view = content.create_view(&Default::default());
    let mut report = Vec::new();

    // `GA_SIM_ONLY=map` or `stage` renders just that sim.
    let only = std::env::var("GA_SIM_ONLY").unwrap_or_default();
    // ---- Map Sim.
    if only != "stage" {
    let two = projector_view::parse_projector_view_scene(&map_view(&[PROJ_A, PROJ_B])).unwrap().unwrap();
    let mut sim = SimRenderer::new(&gpu.device, &gpu.queue, W, H);
    sim.sync_meshes(&gpu.device, &meshes);
    let shots: [(&str, usize, bool, &str); 5] = [
        ("map-01-projector-A-only-occlusion", 1, false, "limestone"),
        ("map-02-two-projectors-filled", 2, false, "limestone"),
        ("map-03-two-projectors-beams-on", 2, true, "limestone"),
        ("map-04-two-projectors-plaster", 2, false, "plaster"),
        ("map-05-two-projectors-brick", 2, false, "brick"),
    ];
    for (name, count, beams, surface) in shots {
        let look = MapLook::parse(&map_look(beams, count, surface), W as f32 / H as f32);
        let ms = settle_and_time(&gpu, |encoder, t| sim.render_map(&gpu.device, &gpu.queue, encoder, &two, &look, &content_view, t));
        save(&gpu, &sim.output, W, H, name);
        report.push(format!("{name}: {ms:.2} ms/frame at {W}x{H}"));
    }

    // ---- The old native path for the same view: projector_view.rs
    // rendering the viewer's eye, content mapped through lens A.
    {
        let look = MapLook::parse(&map_look(false, 2, "limestone"), W as f32 / H as f32);
        let cam = look.camera;
        let viewer = ("viewer", cam.position, cam.target, 0.0, [0.0, 0.0], Some("A"));
        let mut payload = map_view(&[PROJ_A, PROJ_B]);
        // The viewer's own lens: its vertical fov over a 16:9 image.
        let aspect = W as f32 / H as f32;
        let fov = cam.fov_y(aspect);
        let near = 0.3;
        let proj = {
            let top = near * (fov * 0.5).tan();
            let right = top * aspect;
            let (far, n) = (120.0f32, near);
            [[n / right, 0.0, 0.0, 0.0], [0.0, n / top, 0.0, 0.0], [0.0, 0.0, -(far + n) / (far - n), -1.0], [0.0, 0.0, -2.0 * far * n / (far - n), 0.0]]
        };
        payload["view"]["projectors"].as_array_mut().unwrap().push(json!({
            "id": viewer.0, "view": flat(&camera::look_at(viewer.1, viewer.2, [0.0, 1.0, 0.0])), "projection": flat(&proj),
            "position": viewer.1, "near": near, "far": 120.0, "crop": [0, 0, 1, 1], "content_from": "A"
        }));
        let scene = projector_view::parse_projector_view_scene(&payload).unwrap().unwrap();
        let format = wgpu::TextureFormat::Rgba8Unorm;
        let target = texture(&gpu, W, H, &[], wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC);
        let view = target.create_view(&Default::default());
        let mut renderer = projector_view::ProjectorViewRenderer::new(&gpu.device, &gpu.queue, format);
        renderer.sync_meshes(&gpu.device, &meshes);
        let mut encoder = gpu.device.create_command_encoder(&Default::default());
        renderer.render(&gpu.device, &gpu.queue, &mut encoder, &view, &projector_view::ProjectorViewRequest {
            scene: &scene, projector_id: "viewer", content: Some(&content_view), overlay: None, width: W, height: H, own_blend: true, slot: 0,
        });
        gpu.queue.submit([encoder.finish()]);
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
        save(&gpu, &target, W, H, "map-00-before-old-native-path");
    }

    }

    // ---- Stage Sim: an arena with four screens.
    if only != "map" {
    let frames: Vec<wgpu::Texture> = [0.55, 0.0, 0.8, 0.3]
        .iter()
        .map(|hue| texture(&gpu, 1280, 720, &programme(1280, 720, *hue), wgpu::TextureUsages::empty()))
        .collect();
    let views: Vec<wgpu::TextureView> = frames.iter().map(|t| t.create_view(&Default::default())).collect();
    let arena = json!({ "venue": "arena",
        "atmosphere": { "beams": true, "haze": true, "hazeDensity": 1.0, "lasers": true, "laserHeads": 6, "laserFloor": true, "laserPalette": "cyan-magenta", "strips": true, "stripPattern": "chase" },
        "crowd": { "density": 0.85, "barricade": true, "phones": true, "phoneAmount": 0.25 },
        "performers": "dj",
        "nodes": [
        { "type": "led-screen", "position": [0, 9.9, -17.3], "width": 26, "height": 14.625, "source": "master" },
        { "type": "led-screen", "position": [-19.5, 8.5, -12.5], "rotation": [0, 0.45, 0], "width": 9, "height": 5.0625, "source": "slice:L" },
        { "type": "led-screen", "position": [19.5, 8.5, -12.5], "rotation": [0, -0.45, 0], "width": 9, "height": 5.0625, "source": "slice:R" },
        { "type": "led-screen", "position": [0, 1.0, -4.45], "width": 20, "height": 0.9, "source": "slice:deck" }
    ]});
    let slots: Vec<Option<&wgpu::TextureView>> = views.iter().map(Some).collect();
    let mut stage = SimRenderer::new(&gpu.device, &gpu.queue, W, H);
    for (name, lens) in [("stage-01-foh-wide-24mm", "foh"), ("stage-02-crowd-50mm", "crowd"), ("stage-03-artist-85mm-f1.8", "artist"), ("stage-04-drone-orbit", "drone")] {
        let desc = StageDesc::parse(&arena, &json!({ "lens": lens, "haze": 0.7 }));
        let ms = settle_and_time(&gpu, |encoder, t| stage.render_stage(&gpu.device, &gpu.queue, encoder, &desc, &slots, t));
        save(&gpu, &stage.output, W, H, name);
        report.push(format!("{name}: {ms:.2} ms/frame at {W}x{H}"));
    }
    {
        // From the deck edge back at the front rows: the figures' faces.
        let desc = StageDesc::parse(&arena, &json!({ "haze": 0.5, "camera": { "position": [3.0, 2.6, -2.0], "target": [-1.0, 1.3, 6.0], "fov": 34 } }));
        settle_and_time(&gpu, |encoder, t| stage.render_stage(&gpu.device, &gpu.queue, encoder, &desc, &slots, t));
        save(&gpu, &stage.output, W, H, "stage-05-crowd-from-stage");
    }
    for (name, beat) in [("stage-06-crowd-on-the-beat", 0.0), ("stage-07-crowd-off-the-beat", 0.5)] {
        // The same view frozen on the beat (knees bent) and between beats.
        let desc = StageDesc::parse(&arena, &json!({ "haze": 0.5, "beat": beat, "camera": { "position": [3.0, 2.6, -2.0], "target": [-1.0, 1.3, 6.0], "fov": 34 } }));
        settle_and_time(&gpu, |encoder, t| stage.render_stage(&gpu.device, &gpu.queue, encoder, &desc, &slots, t));
        save(&gpu, &stage.output, W, H, name);
    }
    {
        // A band, no centre barricade (the crowd fills the lane), seen from
        // the crowd.
        let mut band = arena.clone();
        band["performers"] = json!("band");
        band["crowd"]["barricade"] = json!(false);
        band["atmosphere"]["lasers"] = json!(false);
        let desc = StageDesc::parse(&band, &json!({ "lens": "crowd" }));
        settle_and_time(&gpu, |encoder, t| stage.render_stage(&gpu.device, &gpu.queue, encoder, &desc, &slots, t));
        save(&gpu, &stage.output, W, H, "stage-08-band-no-barricade");
        let desc = StageDesc::parse(&band, &json!({ "camera": { "position": [-3.0, 3.2, 3.5], "target": [0.0, 2.6, -10.0], "fov": 40 } }));
        settle_and_time(&gpu, |encoder, t| stage.render_stage(&gpu.device, &gpu.queue, encoder, &desc, &slots, t));
        save(&gpu, &stage.output, W, H, "stage-09-band-on-stage");
    }
    // Rig styles and LED layouts, FOH.
    for (name, rig, lasers, layout, pattern, palette) in [
        ("stage-10-rig-pyramid", "pyramid", false, "pillars", "fan", "white"),
        ("stage-11-rig-sky-lasers", "sky", true, "pillars", "alternate", "cyan-magenta"),
        ("stage-12-rig-cross-outline", "cross", true, "outline", "searchlight", "amber-blue"),
    ] {
        let mut scene = arena.clone();
        scene["atmosphere"]["rig"] = json!(rig);
        scene["atmosphere"]["lasers"] = json!(lasers);
        scene["atmosphere"]["laserPattern"] = json!("sheet");
        scene["atmosphere"]["laserPalette"] = json!("custom");
        scene["atmosphere"]["laserColor"] = json!("#39ff4a");
        scene["atmosphere"]["stripLayout"] = json!(layout);
        scene["atmosphere"]["beamPattern"] = json!(pattern);
        scene["atmosphere"]["beamPalette"] = json!(palette);
        scene["performers"] = json!("band");
        let desc = StageDesc::parse(&scene, &json!({ "lens": "foh" }));
        let ms = settle_and_time(&gpu, |encoder, t| stage.render_stage(&gpu.device, &gpu.queue, encoder, &desc, &slots, t));
        save(&gpu, &stage.output, W, H, name);
        report.push(format!("{name}: {ms:.2} ms/frame at {W}x{H}"));
    }
    for (name, look) in [("stage-foh-no-haze", json!({ "lens": "foh", "haze": 0.0 }))] {
        let desc = StageDesc::parse(&arena, &look);
        let ms = settle_and_time(&gpu, |encoder, t| stage.render_stage(&gpu.device, &gpu.queue, encoder, &desc, &slots, t));
        report.push(format!("{name}: {ms:.2} ms/frame at {W}x{H}"));
    }
    }
    let report = report.join("\n");
    eprintln!("{report}");
    std::fs::write(out_dir().join("timings.txt"), &report).unwrap();
    assert!(gpu.errors.lock().unwrap().is_empty(), "uncaptured errors: {:?}", gpu.errors.lock().unwrap());
}
