//! Map Blocks review gate (MB-1..MB-3): a hinged stone in a plaster wall
//! over a live room, through the whole Forge layer.
//!
//! `blocks_gate_rest_room_shadow_and_returns` checks, from the G-buffer:
//! the rest wall covers every pixel at the front plane (no border gap, no
//! seams), the open stone shows the room at its depth, the wall's shadow
//! falls on the room, and the exposed returns take the room's color.
//! `blocks_stills_and_budget` (ignored: a benchmark) writes review stills
//! and per-frame timings at 1080p.

use serde_json::{json, Value};

use super::camera::transform_point;
use super::layer::{ForgeLayer, ForgeSceneDesc};
use super::{caption, half_to_f32, read_texture, test_gpu, TestGpu};

/// The scene the app sends (mapBlocks.ts `mapBlocksForgeParams`).
fn desc(blocks: Value) -> ForgeSceneDesc {
    let mut producer = json!({
        "kind": "blocks", "layout": "grid", "cols": 6, "rows": 4, "behavior": "tiles", "hinge": "right",
        "depth": 0.5, "bevel": 0.06, "grout": 0.3, "restMode": "exact", "room": "layer", "cavityDepth": 1.0,
        "roomGain": 1.0, "roomShadow": 0.75, "edgeBounce": 0.7, "recessAO": 0.4, "waveSpread": 0,
        "material": { "albedo": [0.8, 0.77, 0.7], "roughness": 0.95, "metallic": 0, "clearcoat": 0 },
        "perspective": 0.15, "lightAngle": -40, "lightElevation": 25,
        "regions": [{ "role": "structure", "rect": [0, 0, 1, 1] }, { "role": "mover", "rect": [0.34, 0.26, 0.49, 0.49] }],
    });
    if let (Some(p), Some(extra)) = (producer.as_object_mut(), blocks.as_object()) {
        for (k, v) in extra {
            p.insert(k.clone(), v.clone());
        }
    }
    ForgeSceneDesc::from_params(&json!({ "forge": {
        "ambient": { "sky": [0.15, 0.155, 0.165], "ground": [0.06, 0.055, 0.05], "strips": 0 },
        "fog": { "density": 0 },
        "smoke": { "density": 0 },
        "optics": { "bloom": 0, "streak": 0, "dispersion": 0, "vignette": 0, "maxCoc": 0, "shutter": 0, "exposure": 1 },
        "producers": [producer],
    }}))
}

/// A room picture with every mip level: a cold blue interior with a narrow
/// amber strip at `strip` (0..1, < 0: none), or one flat color.
fn room(gpu: &TestGpu, flat: Option<[u8; 3]>, strip: f32) -> (wgpu::Texture, wgpu::TextureView) {
    let (w, h) = (256u32, 144u32);
    let mut level: Vec<[u8; 4]> = (0..w * h)
        .map(|i| {
            let (x, y) = ((i % w) as f32 / w as f32, (i / w) as f32 / h as f32);
            match flat {
                Some([r, g, b]) => [r, g, b, 255],
                None if strip >= 0.0 && (x - strip).abs() < 0.03 => [255, 168, 46, 255],
                None => {
                    let v = 0.75 + 0.25 * (1.0 - y);
                    [(28.0 * v) as u8, (64.0 * v) as u8, (150.0 * v) as u8, 255]
                }
            }
        })
        .collect();
    let mips = 1 + w.max(h).ilog2();
    let texture = gpu.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("Map Blocks Test Room"),
        size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
        mip_level_count: mips,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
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
        level = (0..nw * nh)
            .map(|i| {
                let (x, y) = (i % nw, i / nw);
                let at = |dx: u32, dy: u32| level[((y * 2 + dy).min(lh - 1) * lw + (x * 2 + dx).min(lw - 1)) as usize];
                std::array::from_fn(|k| ((at(0, 0)[k] as u32 + at(1, 0)[k] as u32 + at(0, 1)[k] as u32 + at(1, 1)[k] as u32) / 4) as u8)
            })
            .collect();
        (lw, lh) = (nw, nh);
    }
    let view = texture.create_view(&Default::default());
    (texture, view)
}

fn output(gpu: &TestGpu, width: u32, height: u32) -> (wgpu::Texture, wgpu::TextureView) {
    let texture = gpu.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("Map Blocks Test Output"),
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

/// HDR radiance and depth per pixel after one frame.
fn gbuffer(gpu: &TestGpu, desc: &ForgeSceneDesc, room_view: Option<&wgpu::TextureView>, width: u32, height: u32) -> (Vec<[f32; 3]>, Vec<f32>) {
    let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, width, height, super::optics::OUTPUT_FORMAT);
    layer.reveal = room_view.map(|v| (v.clone(), [0.0, 0.0, 1.0, 1.0]));
    let (_out, view) = output(gpu, width, height);
    frame(gpu, &mut layer, desc, 2.0, &view);
    let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
    let targets = layer.targets();
    let hdr = read_texture(gpu, &targets.hdr_color.0, 8)
        .chunks(8)
        .map(|c| std::array::from_fn(|k| half_to_f32(u16::from_le_bytes([c[k * 2], c[k * 2 + 1]]))))
        .collect();
    let depth = read_texture(gpu, &targets.depth.0, 4).chunks(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect();
    (hdr, depth)
}

/// Depth of the plane z (facade metres) as the wall's camera sees it.
fn plane_depth(desc: &ForgeSceneDesc, aspect: f32, z_cells: f32) -> f32 {
    let Some(super::layer::Producer::Blocks(s)) = desc.producers.first() else { panic!("no blocks") };
    let unit = (super::blocks::FACADE_HEIGHT * aspect / s.cols as f32).min(super::blocks::FACADE_HEIGHT / s.rows as f32);
    let camera = s.camera(aspect);
    let p = transform_point(&camera.view_projection(aspect), [0.0, camera.target[1], z_cells * unit]);
    p[2] / p[3]
}

#[test]
fn blocks_gate_rest_room_shadow_and_returns() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    if crate::ghost_forge::skip_full_frames_on_software(&gpu) {
        return;
    }
    let scope = gpu.device.push_error_scope(wgpu::ErrorFilter::Validation);
    let (width, height) = (480u32, 270u32);
    let aspect = width as f32 / height as f32;
    let (_room, room_view) = room(&gpu, None, 0.45);

    // Rest: every pixel is the front plane, edge to edge.
    let rest = desc(json!({ "open": 0.0 }));
    let (_, depth) = gbuffer(&gpu, &rest, Some(&room_view), width, height);
    let front = plane_depth(&rest, aspect, 0.0);
    let off = depth.iter().filter(|d| (**d - front).abs() > 2e-6).count();
    assert_eq!(off, 0, "{off} pixels are not the flush front at Open 0");

    // Open: the stone swings out and the room shows at its depth.
    // A low, near-frontal key: most of the opening lit, the jamb's shadow
    // a band along its left and top.
    let open = desc(json!({ "open": 1.0, "lightAngle": -25, "lightElevation": 15 }));
    let (lit, depth) = gbuffer(&gpu, &open, Some(&room_view), width, height);
    let back = plane_depth(&open, aspect, -1.0);
    let room_px: Vec<usize> = (0..depth.len()).filter(|&i| (depth[i] - back).abs() < 2e-6).collect();
    let cell = (width * height) as usize / 24;
    assert!(room_px.len() > cell / 4 && room_px.len() < cell, "room shows on {} px (a cell is {cell})", room_px.len());

    // The key's shadow on the room: some of the opening lit, some shaded.
    let (unshaded, _) = gbuffer(&gpu, &desc(json!({ "open": 1.0, "lightAngle": -25, "lightElevation": 15, "roomShadow": 0.0 })), Some(&room_view), width, height);
    let luma = |c: [f32; 3]| c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
    let ratios: Vec<f32> = room_px.iter().map(|&i| luma(lit[i]) / luma(unshaded[i]).max(1e-6)).collect();
    let shaded = ratios.iter().filter(|r| **r < 0.5).count();
    let full = ratios.iter().filter(|r| **r > 0.95).count();
    eprintln!("[map-blocks] room {} px: {shaded} in shadow, {full} in the key", room_px.len());
    assert!(shaded > room_px.len() / 20 && full > room_px.len() / 20, "no readable shadow edge on the room ({shaded} shaded, {full} lit)");

    // Returns: the faces between the front and the back of the wall, half
    // open, take the room's color.
    let half = desc(json!({ "open": 0.5 }));
    let (_red_room, red_view) = room(&gpu, Some([230, 20, 20]), -1.0);
    let (_blue_room, blue_view) = room(&gpu, Some([20, 20, 230]), -1.0);
    let (white_room, white_view) = room(&gpu, Some([255, 255, 255]), -1.0);
    let (red, depth) = gbuffer(&gpu, &half, Some(&red_view), width, height);
    let (blue, _) = gbuffer(&gpu, &half, Some(&blue_view), width, height);
    let (white, _) = gbuffer(&gpu, &half, Some(&white_view), width, height);
    drop(white_room);
    let behind = plane_depth(&half, aspect, -0.5);
    let walls: Vec<usize> = (0..depth.len()).filter(|&i| depth[i] > front + 2e-6 && depth[i] < behind && (depth[i] - back).abs() > 2e-6).collect();
    // The returns that take room light at all (an open neighbour).
    let returns: Vec<usize> = walls.iter().copied().filter(|&i| (0..3).map(|k| (red[i][k] - blue[i][k]).abs()).sum::<f32>() > 0.02).collect();
    assert!(returns.len() > 50, "too few return pixels ({})", returns.len());
    let tilt = |img: &[[f32; 3]]| returns.iter().map(|&i| img[i][0] - img[i][2]).sum::<f32>() / returns.len() as f32;
    let (r, b) = (tilt(&red), tilt(&blue));
    eprintln!("[map-blocks] {} return px: red-room tilt {r:.4}, blue-room tilt {b:.4}", returns.len());
    assert!(r > b + 0.01, "returns do not follow the room color ({r} vs {b})");
    // A white room leaves the returns darker than the room.
    let room_white = room_px.iter().map(|&i| luma(white[i])).fold(0.0f32, f32::max);
    let returns_white = returns.iter().map(|&i| luma(white[i])).sum::<f32>() / returns.len() as f32;
    eprintln!("[map-blocks] white room: returns {returns_white:.3}, room up to {room_white:.3}");
    assert!(returns_white < 0.8 * room_white.max(1e-3), "a white room washes out the returns ({returns_white} vs {room_white})");
    assert!(walls.len() > returns.len(), "closed seams took room light");

    let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
    let scoped = pollster::block_on(scope.pop());
    assert!(scoped.is_none(), "validation error: {scoped:?}");
    assert!(gpu.errors.lock().unwrap().is_empty(), "uncaptured errors: {:?}", gpu.errors.lock().unwrap());
}

/// Pipelined wall time per frame (GPU-bound: the layer's GPU cost).
fn time_frames(gpu: &TestGpu, layer: &mut ForgeLayer, desc: &ForgeSceneDesc, view: &wgpu::TextureView, frames: usize) -> (f64, f64) {
    let mut in_flight = std::collections::VecDeque::new();
    for f in 0..30 {
        frame(gpu, layer, desc, 1.0 + f as f32 / 60.0, view);
    }
    let mut samples = Vec::new();
    for block in 0..6 {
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

#[test]
#[ignore = "benchmark: writes the Map Blocks review stills with per-frame ms"]
fn blocks_stills_and_budget() {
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
    let (_room, room_view) = room(&gpu, None, 0.42);
    let (_out, view) = output(&gpu, width, height);
    let cases = [
        ("map-blocks-hinged-0", json!({ "open": 0.0 })),
        ("map-blocks-hinged-050", json!({ "open": 0.5 })),
        ("map-blocks-hinged-100", json!({ "open": 1.0 })),
        ("map-blocks-hinged-low-key", json!({ "open": 1.0, "lightAngle": -25, "lightElevation": 15, "roomShadow": 1.0 })),
        ("map-blocks-vault-breach", json!({ "layout": "brick", "cols": 18, "rows": 12, "behavior": "explode", "perimeterLock": 1, "perimeterWidth": 2,
            "perimeterJagged": 0.6, "waveShape": "radial", "waveSpread": 0.6, "open": 0.42, "regions": [], "edgeBounce": 1.1, "lightAngle": -40, "lightElevation": 30,
            "material": { "albedo": [0.38, 0.38, 0.37], "roughness": 0.92 } })),
        ("map-blocks-falling-masonry", json!({ "layout": "brick", "cols": 20, "rows": 14, "behavior": "crumble", "waveAngle": 90, "waveSpread": 0.7, "open": 0.45,
            "regions": [], "grout": 0.8, "lightAngle": -60, "lightElevation": 40, "material": { "albedo": [0.72, 0.62, 0.47], "roughness": 0.78 } })),
        ("map-blocks-chrome-louvers", json!({ "layout": "louvers", "cols": 24, "behavior": "louvers", "turn": 180, "waveAngle": 0, "waveSpread": 0.6, "open": 0.5,
            "regions": [], "depth": 0.25, "lightAngle": 50, "lightElevation": 25, "material": { "albedo": [0.9, 0.9, 0.92], "roughness": 0.09, "metallic": 1 } })),
        ("map-blocks-breathing-monolith", json!({ "cols": 16, "rows": 10, "behavior": "pistons", "extrusion": 0.6, "waveShape": "radial", "open": 1.0, "regions": [],
            "depth": 0.8, "lightAngle": -70, "lightElevation": 20, "lightPower": 1.3 })),
        ("map-blocks-see-through", json!({ "open": 1.0, "room": "alpha" })),
    ];
    for (name, extra) in cases {
        let d = desc(extra);
        let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, width, height, super::optics::OUTPUT_FORMAT);
        layer.reveal = Some((room_view.clone(), [0.0, 0.0, 1.0, 1.0]));
        let (best, median) = time_frames(&gpu, &mut layer, &d, &view, 30);
        let cells = match d.producers.first() {
            Some(super::layer::Producer::Blocks(s)) => s.cols * s.rows,
            _ => 0,
        };
        eprintln!("[map-blocks] {name}: {best:.2} ms best, {median:.2} ms median per frame at {width}x{height} ({cells} cells)");
        frame(&gpu, &mut layer, &d, 2.0, &view);
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
        let mut pixels = read_texture(&gpu, &_out, 4);
        caption(&mut pixels, width, height, &format!("{} - {median:.2} MS", name.to_uppercase()));
        let path = dir.join(format!("{name}.png"));
        image::save_buffer(&path, &pixels, width, height, image::ColorType::Rgba8).unwrap();
        eprintln!("[map-blocks] wrote {}", path.display());
    }
    // The cell budget: 64 x 32 stones breaching.
    let big = desc(json!({ "cols": 64, "rows": 32, "behavior": "explode", "waveShape": "radial", "open": 0.5, "regions": [], "perimeterLock": 1, "perimeterWidth": 3 }));
    let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, width, height, super::optics::OUTPUT_FORMAT);
    layer.reveal = Some((room_view.clone(), [0.0, 0.0, 1.0, 1.0]));
    let (best, median) = time_frames(&gpu, &mut layer, &big, &view, 30);
    eprintln!("[map-blocks] 2048 cells: {best:.2} ms best, {median:.2} ms median per frame at {width}x{height}");
    let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
    let scoped = pollster::block_on(scope.pop());
    assert!(scoped.is_none(), "validation error: {scoped:?}");
}

/// A see-through wall keeps the same cut-out at any render scale: the
/// cut-out reads the scaled depth where each output pixel lands on it
/// (the resolution governor stepping the scale must not punch holes).
#[test]
fn blocks_cutout_holds_at_every_render_scale() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    if crate::ghost_forge::skip_full_frames_on_software(&gpu) {
        return;
    }
    let (width, height) = (640u32, 360u32);
    let coverage = |scale: f32| {
        let mut d = desc(json!({ "open": 0.5, "room": "alpha", "cols": 8, "rows": 5, "behavior": "explode", "waveShape": "radial", "waveSpread": 0.6, "regions": [] }));
        d.optics.render_scale = scale;
        d.optics.cinema.auto_scale = false;
        let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, width, height, super::optics::OUTPUT_FORMAT);
        let (out, view) = output(&gpu, width, height);
        for f in 0..4 {
            frame(&gpu, &mut layer, &d, 2.0 + f as f32 / 60.0, &view);
        }
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
        let px = read_texture(&gpu, &out, 4);
        // Covered share per quadrant.
        let mut q = [0.0f32; 4];
        for y in 0..height {
            for x in 0..width {
                let a = px[((y * width + x) * 4 + 3) as usize];
                q[((y >= height / 2) as usize) * 2 + (x >= width / 2) as usize] += (a > 127) as u32 as f32;
            }
        }
        q.map(|c| c / (width * height / 4) as f32)
    };
    let native = coverage(1.0);
    eprintln!("native coverage per quadrant {native:?}");
    assert!(native.iter().all(|c| *c > 0.1 && *c < 0.95), "the open wall shows holes in each quadrant: {native:?}");
    for scale in [0.9, 0.7, 0.6] {
        let scaled = coverage(scale);
        for k in 0..4 {
            assert!((scaled[k] - native[k]).abs() < 0.03, "scale {scale}, quadrant {k}: {:?} vs native {:?}", scaled, native);
        }
    }
}
