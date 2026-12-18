//! Lighting before/after harness: the shipped Apparition looks rendered
//! through the whole Forge layer at 1920x1080, one still each plus the GPU
//! time of the layer and of its lighting passes, so a lighting change can be
//! judged on the same frame of every look and on its cost.
//!
//! Scenes: every `*.json` in `GA_CINEMA_SCENES` (the app's own, written by
//! src/lib/forge/cinemaScenes.test.ts: Map Blocks, the Interactive default,
//! Goo, particle Specters, a 3D model), plus a Lines look and a 3D text look
//! built here as creative3d.ts builds them. A `model-*` scene draws a torus
//! knot as its model. `GA_CINEMA_TIER` sets `qualityTier` as the app does
//! (default `high`).
//!
//! `GA_CORE_PASS_TIMING=1 GA_CINEMA_SCENES=<dir> GA_CINEMA_OUT=<dir> cargo test --release --offline cinema_stills -- --ignored --nocapture`
//!
//! With `GA_CINEMA_BEFORE=<dir of an earlier run>` it also writes
//! `contact-sheet.png` in the output folder: each look before | after |
//! the difference x4.

use serde_json::{Value, json};

use super::gbuffer::Vertex;
use super::layer::{ForgeLayer, ForgeSceneDesc};
use super::{read_texture, test_gpu};

const MODEL_SOURCE: &str = "gpu:model:model3d";

/// A (2, 3) torus knot: a tube that passes close to itself, so its
/// crossings show contact and occlusion. Centred where the model scenes aim.
fn knot_model() {
    let (rings, sides) = (360u32, 28u32);
    let (big, small, tube) = (0.84f32, 0.36f32, 0.22f32);
    let curve = |t: f32| {
        let (p, q) = (2.0f32, 3.0f32);
        let r = big + small * (q * t).cos();
        [r * (p * t).cos(), 1.05 + small * (q * t).sin() * 1.4, r * (p * t).sin()]
    };
    let sub = |a: [f32; 3], b: [f32; 3]| [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    let cross = |a: [f32; 3], b: [f32; 3]| [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    let norm = |a: [f32; 3]| {
        let l = (a[0] * a[0] + a[1] * a[1] + a[2] * a[2]).sqrt().max(1e-6);
        [a[0] / l, a[1] / l, a[2] / l]
    };
    // Clay: rgba8 (r in the low byte).
    let clay = u32::from_le_bytes([196, 186, 172, 255]);
    let mut vertices = Vec::new();
    for i in 0..rings {
        let t = i as f32 / rings as f32 * std::f32::consts::TAU;
        let dt = std::f32::consts::TAU / rings as f32;
        let c = curve(t);
        let tangent = norm(sub(curve(t + dt * 0.5), curve(t - dt * 0.5)));
        let side = norm(cross(tangent, [0.0, 1.0, 0.0]));
        let up = cross(side, tangent);
        for j in 0..sides {
            let a = j as f32 / sides as f32 * std::f32::consts::TAU;
            let n = [0, 1, 2].map(|k| side[k] * a.cos() + up[k] * a.sin());
            let mut v = Vertex::new([0, 1, 2].map(|k| c[k] + n[k] * tube), n);
            v.color = clay;
            vertices.push(v);
        }
    }
    let mut indices = Vec::new();
    for i in 0..rings {
        for j in 0..sides {
            let (i1, j1) = ((i + 1) % rings, (j + 1) % sides);
            let (a, b, c, d) = (i * sides + j, i1 * sides + j, i1 * sides + j1, i * sides + j1);
            indices.extend_from_slice(&[a, b, c, a, c, d]);
        }
    }
    super::forge_models::put(MODEL_SOURCE, bytemuck::cast_slice(&vertices), bytemuck::cast_slice(&indices), Vec::new()).unwrap();
}

/// A Lines layer in 3D (creative3d.ts `linesCreative3dProducer`): a frame,
/// an inner frame and a row of chevrons, in fluted chrome.
fn lines_scene() -> Value {
    let mut lines = vec![
        json!({ "p": [0.08, 0.12, 0.92, 0.12, 0.92, 0.88, 0.08, 0.88], "closed": true, "w": 0.012 }),
        json!({ "p": [0.14, 0.2, 0.86, 0.2, 0.86, 0.8, 0.14, 0.8], "closed": true, "w": 0.008 }),
    ];
    for i in 0..7 {
        let x = 0.2 + i as f32 * 0.1;
        lines.push(json!({ "p": [x - 0.05, 0.7, x, 0.3, x + 0.05, 0.7], "w": 0.01 }));
    }
    creative(json!({ "kind": "creative", "mode": "lines", "aspect": 16.0 / 9.0, "material": "fluted-chrome", "lines": lines, "glow": 1.0, "wall": 0.05 }))
}

/// A Text layer in 3D: block letters, mirror chrome face, chrome bevel,
/// brass sides (creative3d.ts defaults for text).
fn text_scene() -> Value {
    use base64::Engine as _;
    let (w, h) = (256u32, 128u32);
    let alpha: Vec<u8> = (0..w * h)
        .map(|i| {
            let (x, y) = (i % w, i / w);
            // "GA" in blocks: a G and an A, 20 px strokes.
            let g = (16..112).contains(&x) && (16..112).contains(&y) && !((36..112).contains(&x) && (36..92).contains(&y)) || (64..112).contains(&x) && (60..112).contains(&y) && !((64..92).contains(&x) && (60..92).contains(&y));
            let a = (144..240).contains(&x) && (16..112).contains(&y) && !((164..220).contains(&x) && (36..56).contains(&y)) && !((164..220).contains(&x) && (76..112).contains(&y));
            if g || a { 255 } else { 0 }
        })
        .collect();
    let aspect = 16.0f32 / 9.0;
    let rw = 0.6f32;
    let rh = rw * aspect * h as f32 / w as f32;
    creative(json!({ "kind": "creative", "mode": "extrude", "aspect": aspect, "material": "chrome", "bevelMaterial": "chrome", "sideMaterial": "brass",
        "depth": 0.08, "bevel": 0.08 * 0.22, "color": [1.0, 0.5, 0.2], "glow": 1.0, "wall": 0.05,
        "mask": { "w": w, "h": h, "b64": base64::engine::general_purpose::STANDARD.encode(&alpha), "rect": [0.5 - rw / 2.0, 0.5 - rh / 2.0, rw, rh] } }))
}

/// What a room shows on materials: a chrome knot, a satin sphere and a
/// gloss black floor under one dim key, nothing behind them.
fn lookdev_scene() -> Value {
    json!({ "forge": {
        "camera": { "position": [0.0, 1.45, 4.0], "target": [0.0, 0.95, 0.0], "focalLength": 40, "fStop": 8, "focusDistance": 4.0 },
        "lights": [{ "position": [2.0, 3.5, 2.5], "target": [0.0, 1.0, 0.0], "angle": 0.5, "innerAngle": 0.25, "intensity": 40, "color": [1.0, 0.96, 0.9], "softness": 1.2, "shadow": true }],
        "ambient": { "sky": [0.004, 0.0045, 0.006], "ground": [0.002, 0.0018, 0.0016], "strips": 0.18 },
        "fog": { "density": 0 },
        "smoke": { "density": 0 },
        "optics": { "taa": true, "ssr": 0.6, "bloom": 0.04, "streak": 0.0, "vignette": 0.2, "maxCoc": 0, "shutter": 0, "exposure": 1.4 },
        "producers": [
            { "kind": "primitive", "shape": "plane", "position": [0.0, 0.35, 0.0], "scale": [40, 1, 40], "material": { "albedo": [0.03, 0.03, 0.032], "roughness": 0.12 } },
            { "kind": "model", "sourceId": MODEL_SOURCE, "position": [-0.55, 0.68, 0.0], "scale": [0.3, 0.3, 0.3], "spin": 0, "shadow": true,
              "material": { "albedo": [0.97, 0.96, 0.94], "metallic": 1, "roughness": 0.04 } },
            { "kind": "primitive", "shape": "sphere", "position": [0.6, 0.72, 0.1], "scale": [0.37, 0.37, 0.37], "material": { "albedo": [0.6, 0.6, 0.62], "roughness": 0.35 } },
        ],
    } })
}

/// creative3d.ts `creative3dScene` with the default settings (haze 0.3,
/// focus 0.3, no backlight).
fn creative(producer: Value) -> Value {
    let (surface_h, surface_y) = (2.0f32, 1.2f32);
    let aspect = 16.0f32 / 9.0;
    let width = aspect * surface_h;
    let distance = aspect * surface_h * 85.0 / 36.0;
    json!({ "forge": {
        "camera": { "position": [0.0, surface_y, distance], "target": [0.0, surface_y, 0.0], "focalLength": 85, "fStop": 16.0 - 14.0 * 0.3, "focusDistance": distance },
        "lights": [
            { "position": [-width * 0.75, surface_y + 1.9, 2.6], "target": [0.1, surface_y - 0.1, 0.0], "angle": 0.85, "innerAngle": 0.4, "intensity": 260, "color": [1.0, 0.93, 0.84], "softness": 0.8 },
            { "position": [width * 0.8, surface_y - 0.6, 3.4], "target": [0.0, surface_y, 0.0], "angle": 0.8, "innerAngle": 0.3, "intensity": 90, "color": [0.62, 0.74, 1.0], "softness": 1.6 },
        ],
        "ambient": { "sky": [0.01, 0.011, 0.013], "ground": [0.004, 0.004, 0.004], "strips": 0.12 },
        "fog": { "density": 0.3 * 0.012, "heightFalloff": 0.04, "anisotropy": 0.62, "noise": 0.55, "albedo": [0.9, 0.92, 0.96], "ambient": 0.0, "far": distance + 8.0 },
        "smoke": { "density": 0 },
        "optics": { "taa": true, "ssr": 0.7, "bloom": 0.32, "streak": 0.06, "dispersion": 0, "vignette": 0, "maxCoc": 3, "shutter": 0, "exposure": 1 },
        "producers": [producer],
    } })
}

fn shrink(img: &image::RgbaImage, w: u32, h: u32) -> image::RgbaImage {
    image::imageops::resize(img, w, h, image::imageops::FilterType::Triangle)
}

#[test]
#[ignore = "review stills: GA_CINEMA_SCENES=<dir> GA_CINEMA_OUT=<dir> cargo test --release cinema_stills -- --ignored --nocapture"]
fn cinema_stills() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    crate::pass_timing::init(&gpu.device, &gpu.queue);
    let (width, height) = review_size();
    let out = gpu.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("Cinema Stills"),
        size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: super::optics::OUTPUT_FORMAT,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let view = out.create_view(&Default::default());
    let dir = std::path::PathBuf::from(std::env::var("GA_CINEMA_OUT").unwrap_or_else(|_| format!("{}/target/cinema-stills", env!("CARGO_MANIFEST_DIR"))));
    std::fs::create_dir_all(&dir).unwrap();
    let tier = std::env::var("GA_CINEMA_TIER").unwrap_or_else(|_| "high".into());
    let only: Option<Vec<String>> = std::env::var("GA_CINEMA_ONLY").ok().map(|v| v.split(',').map(str::to_string).collect());
    let mut scenes: Vec<(String, Value)> = Vec::new();
    if let Ok(src) = std::env::var("GA_CINEMA_SCENES") {
        let mut files: Vec<_> = std::fs::read_dir(&src).expect("scene dir").filter_map(|e| e.ok().map(|e| e.path())).filter(|p| p.extension().is_some_and(|x| x == "json")).collect();
        files.sort();
        for file in files {
            scenes.push((file.file_stem().unwrap().to_string_lossy().to_string(), serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap()));
        }
    }
    scenes.push(("lines-fluted-chrome".into(), lines_scene()));
    scenes.push(("text-chrome".into(), text_scene()));
    knot_model();
    let (warm, timed) = std::env::var("GA_CINEMA_FRAMES").ok()
        .and_then(|v| v.split_once(',').and_then(|(a, b)| Some((a.trim().parse().ok()?, b.trim().parse::<u32>().ok()?.max(1)))))
        .unwrap_or((90u32, 120u32));
    let mut report = Vec::new();
    for (name, mut params) in scenes {
        if only.as_ref().is_some_and(|o| !o.contains(&name)) {
            continue;
        }
        params["qualityTier"] = json!(tier);
        // Look development: `GA_CINEMA_PATCH` (JSON) merged into the forge scene.
        if let Ok(patch) = std::env::var("GA_CINEMA_PATCH")
            && let Ok(patch) = serde_json::from_str::<Value>(&patch)
        {
            merge(forge_of(&mut params), &patch);
        }
        let desc = ForgeSceneDesc::from_params(&params);
        let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, width, height, super::optics::OUTPUT_FORMAT);
        layer.set_display_aspect(Some(width as f32 / height as f32));
        if let Some(asset) = super::forge_models::get(MODEL_SOURCE) {
            layer.set_model_asset(&gpu.device, MODEL_SOURCE, &asset);
        }
        let mut before = None;
        let mut last: Option<crate::pass_timing::PassTimingReport> = None;
        let mut per_frame = Vec::new();
        // The lighting passes on their own, per frame: their least time is
        // what they cost when nothing else holds the GPU.
        let lighting = ["forge-gtao", "forge-gtao-filter", "forge-ssr-hiz"];
        let mut per_pass: Vec<Vec<f64>> = vec![Vec::new(); lighting.len()];
        for k in 0..warm + timed {
            if k == warm {
                before = crate::pass_timing::report();
            }
            crate::pass_timing::begin_frame(true);
            let mut encoder = gpu.device.create_command_encoder(&Default::default());
            let span = crate::pass_timing::slot("forge-layer");
            if let Some((set, index)) = &span {
                layer.timing_stamp(&gpu.device, &mut encoder, set, Some(*index), None);
            }
            // The still is frame `warm - 1` on every run; timed frames go on from it.
            let t = 3.0 + k as f32 / 60.0;
            layer.render(&gpu.device, &gpu.queue, &mut encoder, &desc, t, &view, None, None);
            if let Some((set, index)) = &span {
                layer.timing_stamp(&gpu.device, &mut encoder, set, None, Some(index + 1));
            }
            crate::pass_timing::resolve(&mut encoder);
            gpu.queue.submit([encoder.finish()]);
            crate::pass_timing::after_submit();
            let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
            if k >= warm {
                // Per frame, so other work on a shared GPU shows as outliers
                // the median ignores.
                let now = crate::pass_timing::report();
                if let (Some(a), Some(b)) = (&last, &now)
                    && let (Some(x), Some(y)) = (a.passes.get("forge-layer"), b.passes.get("forge-layer"))
                    && y.1 > x.1
                {
                    per_frame.push((y.0 - x.0) / (y.1 - x.1) as f64);
                }
                if let (Some(a), Some(b)) = (&last, &now) {
                    for (pass, out) in lighting.iter().zip(per_pass.iter_mut()) {
                        if let (Some(x), Some(y)) = (a.passes.get(*pass), b.passes.get(*pass))
                            && y.1 > x.1
                        {
                            out.push((y.0 - x.0) / (y.1 - x.1) as f64);
                        }
                    }
                }
                last = now;
            }
            if k + 1 == warm {
                let pixels = read_texture(&gpu, &out, 4);
                image::save_buffer(dir.join(format!("{name}.png")), &pixels, width, height, image::ColorType::Rgba8).unwrap();
            }
        }
        crate::pass_timing::begin_frame(true);
        let after = crate::pass_timing::report();
        let mut line = format!("[cinema] {name:22} tier={tier}");
        let mut row = json!({ "scene": name, "tier": tier });
        per_frame.sort_by(f64::total_cmp);
        if !per_frame.is_empty() {
            let (p25, p50) = (per_frame[per_frame.len() / 4], per_frame[per_frame.len() / 2]);
            line += &format!(" layer-median={p50:.3} p25={p25:.3}");
            row["median"] = json!((p50 * 1000.0).round() / 1000.0);
            row["p25"] = json!((p25 * 1000.0).round() / 1000.0);
        }
        for (pass, mut v) in lighting.iter().zip(per_pass) {
            v.sort_by(f64::total_cmp);
            if !v.is_empty() {
                let (least, median) = (v[0], v[v.len() / 2]);
                line += &format!(" {pass}:least={least:.3},median={median:.3}");
                row[format!("{pass}-least")] = json!((least * 1000.0).round() / 1000.0);
                row[format!("{pass}-median")] = json!((median * 1000.0).round() / 1000.0);
            }
        }
        if let (Some(a), Some(b)) = (&before, &after) {
            let mut keys: Vec<_> = b.passes.keys().cloned().collect();
            keys.sort();
            for key in keys {
                let (sum_b, n_b) = b.passes[&key];
                let (sum_a, n_a) = a.passes.get(&key).copied().unwrap_or((0.0, 0));
                if n_b > n_a {
                    // Mean ms per frame (a pass run twice a frame counts twice).
                    let ms = (sum_b - sum_a) / timed as f64;
                    row[key.as_str()] = json!((ms * 1000.0).round() / 1000.0);
                    if key == "forge-layer" || ms >= 0.05 {
                        line += &format!(" {key}={ms:.3}");
                    }
                }
            }
        } else {
            line += " (set GA_CORE_PASS_TIMING=1 for GPU times)";
        }
        eprintln!("{line}");
        report.push(row);
    }
    std::fs::write(dir.join("timings.json"), serde_json::to_string_pretty(&report).unwrap()).unwrap();
    crate::pass_timing::shutdown();
    if let Ok(before) = std::env::var("GA_CINEMA_BEFORE") {
        let before = std::path::PathBuf::from(before);
        let (tw, th) = (640u32, 360u32);
        let names: Vec<String> = report.iter().map(|r| r["scene"].as_str().unwrap().to_string()).filter(|n| before.join(format!("{n}.png")).exists()).collect();
        let mut sheet = image::RgbaImage::from_pixel(tw * 3 + 8, (th + 4) * names.len() as u32, image::Rgba([16, 16, 18, 255]));
        for (i, name) in names.iter().enumerate() {
            let a = image::open(before.join(format!("{name}.png"))).unwrap().to_rgba8();
            let b = image::open(dir.join(format!("{name}.png"))).unwrap().to_rgba8();
            let mut diff = image::RgbaImage::new(a.width(), a.height());
            let mut sum = 0f64;
            for (p, (x, y)) in diff.pixels_mut().zip(a.pixels().zip(b.pixels())) {
                let d: [u8; 3] = std::array::from_fn(|k| ((x[k] as i32 - y[k] as i32).unsigned_abs() * 4).min(255) as u8);
                sum += (0..3).map(|k| (x[k] as f64 - y[k] as f64).abs()).sum::<f64>() / 3.0;
                *p = image::Rgba([d[0], d[1], d[2], 255]);
            }
            eprintln!("[cinema] {name:22} mean |after - before| = {:.2} / 255", sum / (a.width() * a.height()) as f64);
            let y = i as u32 * (th + 4);
            image::imageops::overlay(&mut sheet, &shrink(&a, tw, th), 0, y as i64);
            image::imageops::overlay(&mut sheet, &shrink(&b, tw, th), (tw + 4) as i64, y as i64);
            image::imageops::overlay(&mut sheet, &shrink(&diff, tw, th), (tw * 2 + 8) as i64, y as i64);
        }
        sheet.save(dir.join("contact-sheet.png")).unwrap();
        eprintln!("[cinema] wrote {}", dir.join("contact-sheet.png").display());
    }
    assert!(gpu.errors.lock().unwrap().is_empty(), "uncaptured errors: {:?}", gpu.errors.lock().unwrap());
}

/// The output size (`GA_CINEMA_SIZE=2560x1440`; 1080p by default).
fn review_size() -> (u32, u32) {
    std::env::var("GA_CINEMA_SIZE").ok().and_then(|v| v.split_once('x').and_then(|(w, h)| Some((w.parse().ok()?, h.parse().ok()?)))).unwrap_or((1920, 1080))
}

/// The scenes the harness draws: `GA_CINEMA_SCENES`' files, then the
/// built-in Lines and text looks (filtered by `GA_CINEMA_ONLY`).
fn review_scenes() -> Vec<(String, Value)> {
    let only: Option<Vec<String>> = std::env::var("GA_CINEMA_ONLY").ok().map(|v| v.split(',').map(str::to_string).collect());
    let mut scenes: Vec<(String, Value)> = Vec::new();
    if let Ok(src) = std::env::var("GA_CINEMA_SCENES") {
        let mut files: Vec<_> = std::fs::read_dir(&src).expect("scene dir").filter_map(|e| e.ok().map(|e| e.path())).filter(|p| p.extension().is_some_and(|x| x == "json")).collect();
        files.sort();
        for file in files {
            scenes.push((file.file_stem().unwrap().to_string_lossy().to_string(), serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap()));
        }
    }
    scenes.push(("lines-fluted-chrome".into(), lines_scene()));
    scenes.push(("text-chrome".into(), text_scene()));
    knot_model();
    scenes.retain(|(name, _)| only.as_ref().is_none_or(|o| o.contains(name)));
    scenes
}

fn merge(into: &mut Value, patch: &Value) {
    match (into, patch) {
        (Value::Object(a), Value::Object(b)) => {
            for (k, v) in b {
                merge(a.entry(k.clone()).or_insert(Value::Null), v);
            }
        }
        (slot, v) => *slot = v.clone(),
    }
}

/// The forge description inside a scene's params (`forge`, or an
/// Interactive Stage's own).
fn forge_of(params: &mut Value) -> &mut Value {
    if params.pointer("/apparition/interactiveStage").is_some() {
        params.pointer_mut("/apparition/interactiveStage").unwrap()
    } else {
        params.get_mut("forge").unwrap()
    }
}

fn layer_for(gpu: &super::TestGpu, desc: &ForgeSceneDesc, width: u32, height: u32) -> ForgeLayer {
    let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, width, height, super::optics::OUTPUT_FORMAT);
    layer.set_display_aspect(Some(width as f32 / height as f32));
    if let Some(asset) = super::forge_models::get(MODEL_SOURCE) {
        layer.set_model_asset(&gpu.device, MODEL_SOURCE, &asset);
    }
    let _ = desc;
    layer
}

/// One frame, timed as a whole layer when timing is on.
fn timed_frame(gpu: &super::TestGpu, layer: &mut ForgeLayer, desc: &ForgeSceneDesc, t: f32, view: &wgpu::TextureView) {
    crate::pass_timing::begin_frame(true);
    let mut encoder = gpu.device.create_command_encoder(&Default::default());
    let span = crate::pass_timing::slot("forge-layer");
    if let Some((set, index)) = &span {
        layer.timing_stamp(&gpu.device, &mut encoder, set, Some(*index), None);
    }
    layer.render(&gpu.device, &gpu.queue, &mut encoder, desc, t, view, None, None);
    if let Some((set, index)) = &span {
        layer.timing_stamp(&gpu.device, &mut encoder, set, None, Some(index + 1));
    }
    crate::pass_timing::resolve(&mut encoder);
    gpu.queue.submit([encoder.finish()]);
    crate::pass_timing::after_submit();
    let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
}

fn output(gpu: &super::TestGpu, width: u32, height: u32) -> (wgpu::Texture, wgpu::TextureView) {
    let out = gpu.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("Cinema Stills"),
        size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: super::optics::OUTPUT_FORMAT,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let view = out.create_view(&Default::default());
    (out, view)
}

/// What the new lighting costs on each look, on a GPU other work shares:
/// the same scene with the new lighting off (A) and on (B, the tier's
/// default), drawn in alternating blocks of frames at the same times, the
/// median whole-layer GPU ms of each. `GA_CINEMA_TIER` as above.
/// `GA_CORE_PASS_TIMING=1 GA_CINEMA_SCENES=<dir> cargo test --release cinema_ab -- --ignored --nocapture`
#[test]
#[ignore = "benchmark: GA_CORE_PASS_TIMING=1 GA_CINEMA_SCENES=<dir> cargo test --release cinema_ab -- --ignored --nocapture"]
fn cinema_ab() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    crate::pass_timing::init(&gpu.device, &gpu.queue);
    let (width, height) = review_size();
    let (_out, view) = output(&gpu, width, height);
    let tier = std::env::var("GA_CINEMA_TIER").unwrap_or_else(|_| "high".into());
    let blocks: usize = std::env::var("GA_CINEMA_BLOCKS").ok().and_then(|v| v.parse().ok()).unwrap_or(8);
    let block = 12usize;
    let mut rows = Vec::new();
    for (name, mut params) in review_scenes() {
        params["qualityTier"] = json!(tier);
        let mut off = params.clone();
        if off.pointer("/apparition/interactiveStage").is_some() {
            // A stage writes its own optics: the Low tier turns both off.
            off["qualityTier"] = json!("low");
        } else {
            merge(forge_of(&mut off), &json!({ "optics": { "ambientOcclusion": 0, "contactShadows": false } }));
        }
        let descs = [ForgeSceneDesc::from_params(&off), ForgeSceneDesc::from_params(&params)];
        let mut layers = [layer_for(&gpu, &descs[0], width, height), layer_for(&gpu, &descs[1], width, height)];
        let mut ms: [Vec<f64>; 2] = [Vec::new(), Vec::new()];
        for k in 0..45 {
            for v in 0..2 {
                timed_frame(&gpu, &mut layers[v], &descs[v], 3.0 + k as f32 / 60.0, &view);
            }
        }
        for b in 0..blocks {
            for v in 0..2 {
                let mut last = crate::pass_timing::report();
                for i in 0..block {
                    let t = 4.0 + (b * block + i) as f32 / 60.0;
                    timed_frame(&gpu, &mut layers[v], &descs[v], t, &view);
                    let now = crate::pass_timing::report();
                    // Timings land a frame late: the first of a block is the other variant's.
                    if i > 0
                        && let (Some(a), Some(n)) = (&last, &now)
                        && let (Some(x), Some(y)) = (a.passes.get("forge-layer"), n.passes.get("forge-layer"))
                        && y.1 > x.1
                    {
                        ms[v].push((y.0 - x.0) / (y.1 - x.1) as f64);
                    }
                    last = now;
                }
            }
        }
        let median = |v: &mut Vec<f64>| {
            v.sort_by(f64::total_cmp);
            if v.is_empty() { f64::NAN } else { v[v.len() / 2] }
        };
        let (a, b) = (median(&mut ms[0]), median(&mut ms[1]));
        eprintln!("[cinema-ab] {name:26} tier={tier} off={a:.3} ms on={b:.3} ms delta={:+.3} ms (n={}/{})", b - a, ms[0].len(), ms[1].len());
        rows.push(json!({ "scene": name, "tier": tier, "off": a, "on": b, "delta": b - a }));
    }
    let dir = std::path::PathBuf::from(std::env::var("GA_CINEMA_OUT").unwrap_or_else(|_| format!("{}/target/cinema-stills", env!("CARGO_MANIFEST_DIR"))));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join(format!("ab-{tier}.json")), serde_json::to_string_pretty(&rows).unwrap()).unwrap();
    crate::pass_timing::shutdown();
    assert!(gpu.errors.lock().unwrap().is_empty(), "uncaptured errors: {:?}", gpu.errors.lock().unwrap());
}

/// The six preset rooms (ibl.rs) on the 3D model and text looks:
/// `<scene>-<preset>.png` and `presets-sheet.png` in `GA_CINEMA_OUT`.
#[test]
#[ignore = "review stills: GA_CINEMA_SCENES=<dir> GA_CINEMA_OUT=<dir> cargo test --release cinema_presets -- --ignored --nocapture"]
fn cinema_presets() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    let (width, height) = review_size();
    let (out, view) = output(&gpu, width, height);
    let dir = std::path::PathBuf::from(std::env::var("GA_CINEMA_OUT").unwrap_or_else(|_| format!("{}/target/cinema-stills", env!("CARGO_MANIFEST_DIR"))));
    std::fs::create_dir_all(&dir).unwrap();
    let mut scenes: Vec<_> = review_scenes().into_iter().filter(|(n, _)| n.starts_with("text-")).collect();
    scenes.insert(0, ("lookdev".into(), lookdev_scene()));
    let presets = super::ibl::IblPreset::ALL;
    let (tw, th) = (480u32, 270u32);
    let mut sheet = image::RgbaImage::from_pixel(tw * presets.len() as u32 + 4 * (presets.len() as u32 - 1), (th + 4) * scenes.len() as u32, image::Rgba([16, 16, 18, 255]));
    for (row, (name, params)) in scenes.iter().enumerate() {
        for (col, preset) in presets.iter().enumerate() {
            let mut p = params.clone();
            p["qualityTier"] = json!("high");
            forge_of(&mut p)["environment"] = json!({ "preset": preset.name() });
            let desc = ForgeSceneDesc::from_params(&p);
            let mut layer = layer_for(&gpu, &desc, width, height);
            for k in 0..60 {
                timed_frame(&gpu, &mut layer, &desc, 3.0 + k as f32 / 60.0, &view);
            }
            let pixels = read_texture(&gpu, &out, 4);
            image::save_buffer(dir.join(format!("{name}-{}.png", preset.name())), &pixels, width, height, image::ColorType::Rgba8).unwrap();
            let img = image::RgbaImage::from_raw(width, height, pixels).unwrap();
            image::imageops::overlay(&mut sheet, &shrink(&img, tw, th), (col as u32 * (tw + 4)) as i64, (row as u32 * (th + 4)) as i64);
        }
    }
    sheet.save(dir.join("presets-sheet.png")).unwrap();
    eprintln!("[cinema] wrote {}", dir.join("presets-sheet.png").display());
    assert!(gpu.errors.lock().unwrap().is_empty(), "uncaptured errors: {:?}", gpu.errors.lock().unwrap());
}

/// Frame after frame the Forge layer binds what it made before: once a
/// scene is running (lit meshes with reflections, occlusion and contact
/// shadows, Map Blocks, Goo) a frame makes no bind group and no buffer of
/// its own.
/// Counted by wgpu itself (live objects, `counters`): what a frame made and
/// dropped is still alive between its submit and the device poll that
/// frees it, so live-after-submit minus live-after-poll is the frame's
/// churn, whichever way it was made.
#[test]
fn forge_frames_reuse_their_bind_groups() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    if crate::ghost_forge::skip_full_frames_on_software(&gpu) {
        return;
    }
    let (width, height) = (320u32, 180u32);
    let out = gpu.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("Churn"),
        size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: super::optics::OUTPUT_FORMAT,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
        view_formats: &[],
    });
    let view = out.create_view(&Default::default());
    let desc = ForgeSceneDesc::from_params(&json!({ "qualityTier": "high", "forge": {
        "optics": { "taa": true, "ssr": 0.5 },
        "producers": [
            { "kind": "blocks", "layout": "grid", "cols": 6, "rows": 4, "behavior": "tiles", "depth": 0.5, "bevel": 0.06, "room": "black", "open": 0.5 },
            { "kind": "goo", "count": 64, "seed": 3 },
        ],
    } }));
    assert!(desc.optics.cinema.ambient_occlusion > 0.0 && desc.optics.cinema.contact_shadows);
    let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, width, height, super::optics::OUTPUT_FORMAT);
    let live = || {
        let c = gpu.device.get_internal_counters();
        (c.hal.bind_groups.read(), c.hal.buffers.read())
    };
    let mut churn = Vec::new();
    let mut settled = Vec::new();
    for k in 0..14 {
        crate::gpu_object_cache::begin_frame();
        let mut encoder = gpu.device.create_command_encoder(&Default::default());
        layer.render(&gpu.device, &gpu.queue, &mut encoder, &desc, 1.0 + k as f32 / 60.0, &view, None, None);
        gpu.queue.submit([encoder.finish()]);
        let during = live();
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
        let after = live();
        churn.push((during.0 - after.0, during.1 - after.1));
        settled.push(after);
    }
    // wgpu counts on a device with the `counters` feature only (tests).
    assert!(settled[13].0 > 0, "no live bind groups counted: is the counters feature on?");
    // History, reflections and ping-pong buffers settle within a few frames.
    // No bind group at all. The buffers that come and go are wgpu's own
    // staging copies behind `queue.write_buffer` (one per upload: frame,
    // lights, clusters, each draw's and each pass's uniforms), the same
    // number every frame; none is the forge's.
    assert!(churn[6..].iter().all(|c| c.0 == 0), "bind groups made per frame: {churn:?}");
    assert!(churn[6..].iter().all(|c| c.1 == churn[6].1), "buffers made per frame vary: {churn:?}");
    assert_eq!(settled[6], settled[13], "live bind groups and buffers grow: {settled:?}");
    assert!(gpu.errors.lock().unwrap().is_empty(), "uncaptured errors: {:?}", gpu.errors.lock().unwrap());
}

/// A Perfect Loop still closes with occlusion and contact shadows on:
/// rendered through one warm-up period and the loop at 60 fps, the frame
/// at `t = L` matches `t = 0` (their noise follows the loop's own frame).
#[test]
fn perfect_loop_closes_with_occlusion_and_contact_shadows() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    knot_model();
    let (width, height) = (320u32, 180u32);
    let out = gpu.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("Loop"),
        size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: super::optics::OUTPUT_FORMAT,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let view = out.create_view(&Default::default());
    let period = 1.0f32;
    let closure = |on: bool| {
        let mut scene = lookdev_scene();
        scene["forge"]["loopPeriod"] = json!(period);
        scene["qualityTier"] = json!(if on { "high" } else { "low" });
        let desc = ForgeSceneDesc::from_params(&scene);
        assert_eq!(on, desc.optics.cinema.ambient_occlusion > 0.0 && desc.optics.cinema.contact_shadows);
        let mut layer = layer_for(&gpu, &desc, width, height);
        let n = (period * 60.0).round() as i32;
        let (mut head, mut tail) = (Vec::new(), Vec::new());
        for k in -n..=n {
            let mut encoder = gpu.device.create_command_encoder(&Default::default());
            layer.render(&gpu.device, &gpu.queue, &mut encoder, &desc, k as f32 / 60.0, &view, None, None);
            gpu.queue.submit([encoder.finish()]);
            let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
            if k == 0 {
                head = read_texture(&gpu, &out, 4);
            } else if k == n {
                tail = read_texture(&gpu, &out, 4);
            }
        }
        // Channels more than 8 steps apart (a single worst pixel is noise: the
        // loop's last frame and its first differ by a few dithered specks already).
        let worst = head.iter().zip(&tail).filter(|(a, b)| a.abs_diff(**b) > 8).count();
        let mean = head.iter().zip(&tail).map(|(a, b)| a.abs_diff(*b) as f64).sum::<f64>() / head.len() as f64;
        (mean, worst)
    };
    let (off_mean, off_worst) = closure(false);
    let (on_mean, on_worst) = closure(true);
    eprintln!("[loop] frame L vs frame 0: without {off_mean:.4}/255 mean, {off_worst} channels > 8; with {on_mean:.4}/255 mean, {on_worst} channels > 8");
    // The new lighting adds nothing to what already differs.
    let total = (width * height * 4) as usize;
    assert!(on_mean <= off_mean + 0.01 && on_worst <= off_worst + total / 2000, "the loop does not close with occlusion on");
    assert!(gpu.errors.lock().unwrap().is_empty(), "uncaptured errors: {:?}", gpu.errors.lock().unwrap());
}

/// The rooms are picked by name as the environment's kind (what the Studio
/// node and the model panel send) or as `preset`; studio and dusk stay skies.
#[test]
fn environment_rooms_parse_by_kind() {
    use super::ibl::IblPreset;
    let room = |env: Value| ForgeSceneDesc::from_params(&json!({ "forge": { "environment": env } })).room.map(|r| r.preset);
    for preset in IblPreset::ALL {
        assert_eq!(room(json!({ "kind": preset.name(), "sun": [1.0, 0.3, 40, 6] })), Some(preset));
        assert_eq!(room(json!({ "preset": preset.name() })), Some(preset));
    }
    assert_eq!(room(json!({ "kind": "studio", "sun": [1.0, 0.3, 40, 6] })), None);
    assert_eq!(room(json!({ "kind": "dusk", "sun": [1.0, 0.3, 40, 6] })), None);
}
