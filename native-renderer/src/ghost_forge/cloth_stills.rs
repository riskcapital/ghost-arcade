//! Look-development stills and A/B checks for the cloth shading model
//! (finish.rs `CLOTH_WGSL`). Ignored by default; both write PNGs to
//! `GA_FORGE_STILLS_DIR` (default `target/cloth-stills`).
//!
//! `cloth_swatches`: eight fabrics hung side by side under a key and a rim
//! light, at viewing distance, close up, and lit from behind.
//! `cloth_scenes`: any Forge scenes (JSON, as the app sends them) from
//! `GA_CLOTH_SCENES`, for before/after comparisons of existing looks.
//! `GA_CORE_PASS_TIMING=1` adds GPU times.

use super::layer::{ForgeLayer, ForgeSceneDesc};
use super::{read_texture, test_gpu};
use serde_json::{Value, json};

/// The fabrics: name, albedo (linear) and the material's finish keys.
pub(crate) fn fabrics() -> Vec<(&'static str, [f32; 3], Value)> {
    vec![
        ("felt", [0.42, 0.045, 0.04], json!({ "fabric": "felt", "microPattern": "felt", "microStrength": 0.94, "microScale": 16, "sheen": 0.64 })),
        ("wool", [0.52, 0.44, 0.33], json!({ "fabric": "wool", "microPattern": "felt", "microStrength": 0.94, "microScale": 16, "sheen": 0.64 })),
        ("velvet", [0.16, 0.012, 0.05], json!({ "fabric": "velvet" })),
        ("silk", [0.62, 0.4, 0.17], json!({ "fabric": "silk" })),
        ("satin", [0.02, 0.2, 0.12], json!({ "fabric": "satin" })),
        ("denim", [0.05, 0.085, 0.2], json!({ "fabric": "denim", "microPattern": "denim", "microStrength": 0.94, "microScale": 16, "sheen": 0.3 })),
        ("cotton", [0.66, 0.66, 0.63], json!({ "fabric": "cotton" })),
        ("linen", [0.55, 0.49, 0.38], json!({ "fabric": "linen" })),
    ]
}

/// The finish keys a fabric preset expands to (src/lib/forge/apparitionLook.ts
/// `clothFinish` writes the same, so app and stills agree).
pub(crate) fn fabric_finish(name: &str) -> Value {
    match name {
        "felt" => json!({ "cloth": 0.55, "sheenRoughness": 0.85, "fuzz": 0.45, "wrap": 0.3, "translucency": 0.04, "microPattern": "felt", "microStrength": 0.85, "microScale": 16 }),
        "wool" => json!({ "cloth": 0.7, "sheenRoughness": 0.7, "fuzz": 0.6, "wrap": 0.32, "translucency": 0.08, "microPattern": "felt", "microStrength": 0.9, "microScale": 11 }),
        "velvet" => json!({ "cloth": 1.0, "sheenRoughness": 0.3, "fuzz": 0.2, "wrap": 0.12, "clothRoughness": 1.0 }),
        "silk" => json!({ "cloth": 0.45, "sheenRoughness": 0.3, "translucency": 0.4, "wrap": 0.3, "anisotropy": 0.55, "clothRoughness": 0.4, "microPattern": "plain", "microStrength": 0.2, "microScale": 90 }),
        "satin" => json!({ "cloth": 0.3, "sheenRoughness": 0.3, "translucency": 0.2, "wrap": 0.2, "anisotropy": 0.7, "clothRoughness": 0.36, "microPattern": "satin", "microStrength": 0.25, "microScale": 48 }),
        "denim" => json!({ "cloth": 0.3, "sheenRoughness": 0.6, "fuzz": 0.25, "wrap": 0.2, "anisotropy": 0.1, "microPattern": "denim", "microStrength": 0.9, "microScale": 16 }),
        "cotton" => json!({ "cloth": 0.35, "sheenRoughness": 0.7, "fuzz": 0.3, "wrap": 0.35, "translucency": 0.25, "microPattern": "plain", "microStrength": 0.6, "microScale": 40 }),
        "linen" => json!({ "cloth": 0.22, "sheenRoughness": 0.6, "fuzz": 0.15, "wrap": 0.3, "translucency": 0.3, "anisotropy": 0.1, "microPattern": "plain", "microStrength": 0.85, "microScale": 22 }),
        _ => json!({}),
    }
}

fn merge(into: &mut Value, patch: &Value) {
    if let (Value::Object(a), Value::Object(b)) = (into, patch) {
        for (k, v) in b {
            a.insert(k.clone(), v.clone());
        }
    }
}

/// The swatch scene: `cloth` false gives today's surfaces (no cloth keys).
fn swatch_scene(cloth: bool, backlit: bool) -> Value {
    let list = fabrics();
    let spacing = 0.66;
    let x0 = -spacing * (list.len() as f32 - 1.0) * 0.5;
    let mut producers = vec![json!({ "kind": "primitive", "shape": "plane", "position": [0, 0, 0], "scale": [14, 1, 14],
        "material": { "albedo": [0.05, 0.048, 0.046], "roughness": 0.6, "metallic": 0 } })];
    for (i, (name, albedo, keys)) in list.iter().enumerate() {
        let x = x0 + spacing * i as f32;
        // No subsurface: the cloth producer's own default has some.
        let mut material = json!({ "albedo": albedo, "roughness": 0.85, "metallic": 0, "clearcoat": 0, "sss": 0 });
        merge(&mut material, keys);
        if cloth {
            merge(&mut material, &fabric_finish(name));
        }
        if let Some(m) = material.as_object_mut() {
            m.remove("fabric");
        }
        // Hung from the top edge, pushed forward over a ball: a soft
        // swell with folds running off it to the hem.
        producers.push(json!({ "kind": "cloth", "position": [x, 1.6, 0], "size": [0.52, 1.15], "cols": 44, "rows": 64,
            "pin": "top", "stretch": 0.0, "bend": 0.85, "drag": 1.0,
            "spheres": [[x + 0.02, 1.12, 0.12, 0.21], [x - 0.09, 0.62, 0.1, 0.12], [x + 0.13, 0.5, -0.02, 0.08]], "material": material }));
        // A square dropped over a ball in front: a draped cushion.
        producers.push(json!({ "kind": "cloth", "position": [x, 0.5, 0.8], "size": [0.6, 0.6], "cols": 48, "rows": 48,
            "pin": "none", "lay": "flat", "stretch": 0.0, "bend": 0.6, "drag": 1.0,
            "spheres": [[x, 0.18, 0.8, 0.18]], "material": material }));
    }
    let lights = if backlit {
        json!([
            { "position": [0.4, 1.4, -2.6], "target": [0, 1.0, 0], "color": [1.0, 0.86, 0.68], "intensity": 70, "angle": 1.1, "innerAngle": 0.5, "softness": 2.0, "shadow": true },
            { "position": [-2.5, 3.6, 3.0], "target": [0, 1.0, 0], "color": [0.62, 0.74, 1.0], "intensity": 8, "angle": 1.2, "innerAngle": 0.6, "softness": 2.6, "shadow": true }
        ])
    } else {
        json!([
            { "position": [-2.4, 3.8, 3.0], "target": [0, 1.0, 0], "color": [1.0, 0.9, 0.78], "intensity": 60, "angle": 1.15, "innerAngle": 0.55, "softness": 2.6, "shadow": true },
            { "position": [2.6, 2.4, -2.4], "target": [0, 1.0, 0], "color": [0.66, 0.8, 1.0], "intensity": 55, "angle": 0.9, "innerAngle": 0.4, "softness": 1.6, "shadow": true }
        ])
    };
    json!({ "forge": {
        "camera": { "position": [0.9, 1.45, 5.2], "target": [0.15, 0.75, 0.3], "focalLength": 35, "fStop": 16, "focusDistance": 4.9 },
        "environment": { "kind": "studio" },
        "lights": lights,
        "fog": { "density": 0.0002, "far": 9 },
        "optics": { "taa": true, "ssr": 0.6, "bloom": 0.02, "exposure": 0.85, "vignette": 0.12 },
        "producers": producers,
    }})
}

struct Target {
    texture: wgpu::Texture,
    view: wgpu::TextureView,
}

fn target(gpu: &super::TestGpu, width: u32, height: u32) -> Target {
    let texture = gpu.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("Cloth Stills"),
        size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: super::optics::OUTPUT_FORMAT,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let view = texture.create_view(&Default::default());
    Target { texture, view }
}

fn out_dir() -> std::path::PathBuf {
    let dir = std::env::var("GA_FORGE_STILLS_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|_| std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/cloth-stills"));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// Render `frames` of `params` (from `start` s) and return the GPU ms of the
/// forge passes over the last `timed` of them.
#[allow(clippy::too_many_arguments)]
fn run(gpu: &super::TestGpu, layer: &mut ForgeLayer, out: &Target, params: &Value, start: f32, frames: u32, timed: u32) -> String {
    let desc = ForgeSceneDesc::from_params(params);
    let mut before = None;
    for k in 0..frames {
        if k + timed == frames {
            before = crate::pass_timing::report();
        }
        crate::pass_timing::begin_frame(true);
        let mut encoder = gpu.device.create_command_encoder(&Default::default());
        let span = crate::pass_timing::slot("forge-layer");
        if let Some((set, index)) = &span {
            layer.timing_stamp(&gpu.device, &mut encoder, set, Some(*index), None);
        }
        layer.render(&gpu.device, &gpu.queue, &mut encoder, &desc, start + k as f32 / 60.0, &out.view, None, None);
        if let Some((set, index)) = &span {
            layer.timing_stamp(&gpu.device, &mut encoder, set, None, Some(index + 1));
        }
        crate::pass_timing::resolve(&mut encoder);
        gpu.queue.submit([encoder.finish()]);
        crate::pass_timing::after_submit();
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
    }
    crate::pass_timing::begin_frame(true);
    let after = crate::pass_timing::report();
    let mut line = String::new();
    if let (Some(a), Some(b)) = (&before, &after) {
        let mut keys: Vec<_> = b.passes.keys().filter(|k| *k == "forge-layer" || k.starts_with("forge-gbuffer") || k.starts_with("forge-mesh")).cloned().collect();
        keys.sort();
        for key in keys {
            let (sum_b, n_b) = b.passes[&key];
            let (sum_a, n_a) = a.passes.get(&key).copied().unwrap_or((0.0, 0));
            if n_b > n_a {
                line += &format!(" {key}={:.3}ms", (sum_b - sum_a) / (n_b - n_a) as f64);
            }
        }
    }
    line
}

fn save(gpu: &super::TestGpu, out: &Target, width: u32, height: u32, path: &std::path::Path) {
    let pixels = read_texture(gpu, &out.texture, 4);
    image::save_buffer(path, &pixels, width, height, image::ColorType::Rgba8).unwrap();
}

/// `GA_CLOTH_TAG` names the run (before / after) in the file names.
#[test]
#[ignore]
fn cloth_swatches() {
    let Some(gpu) = test_gpu() else { return };
    crate::pass_timing::init(&gpu.device, &gpu.queue);
    let tag = std::env::var("GA_CLOTH_TAG").unwrap_or_else(|_| "after".into());
    let cloth = tag != "before";
    let dir = out_dir();
    let (width, height) = (1600u32, 900u32);
    let out = target(&gpu, width, height);
    let list = fabrics();
    let spacing = 0.66;
    let x0 = -spacing * (list.len() as f32 - 1.0) * 0.5;
    // Every view from a fresh start, 100 frames in: the sheets have settled
    // and the cushions still sit on their balls (nothing holds them there).
    let quick = std::env::var("GA_CLOTH_QUICK").is_ok();
    for backlit in [false, true] {
        if backlit && quick {
            continue;
        }
        let scene = swatch_scene(cloth, backlit);
        std::fs::write(dir.join(format!("swatches-{}.json", if backlit { "backlit" } else { "front" })), serde_json::to_string_pretty(&scene).unwrap()).unwrap();
        let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, width, height, super::optics::OUTPUT_FORMAT);
        let timing = run(&gpu, &mut layer, &out, &scene, 0.0, 100, 60);
        let name = if backlit { "backlit" } else { "row" };
        save(&gpu, &out, width, height, &dir.join(format!("{name}-{tag}.png")));
        eprintln!("[cloth] {name} {tag}{timing}");
        if backlit || quick {
            continue;
        }
        for (i, (fabric, _, _)) in list.iter().enumerate() {
            let x = x0 + spacing * i as f32;
            let mut view = scene.clone();
            view["forge"]["camera"] = json!({ "position": [x - 0.32, 0.72, 1.95], "target": [x, 0.3, 0.62], "focalLength": 40, "fStop": 11, "focusDistance": 1.45 });
            let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, width, height, super::optics::OUTPUT_FORMAT);
            run(&gpu, &mut layer, &out, &view, 0.0, 100, 0);
            save(&gpu, &out, width, height, &dir.join(format!("close-{fabric}-{tag}.png")));
        }
    }
    crate::pass_timing::shutdown();
}

/// GA_CLOTH_DRAFT reuses one stage for quick 768x432 look development.
/// Set GA_CLOTH_HD alongside it for full-size 1440x810 proofs.
/// GA_CLOTH_DRAFT=clip captures three seconds of motion at 15 fps.
/// Otherwise render each `GA_CLOTH_SCENES/*.json` at 1280x720 for 300 frames, saved as
/// `<name>-<GA_CLOTH_TAG>.png` with its GPU time.
#[test]
#[ignore]
fn cloth_scenes() {
    let gpu = test_gpu().expect("cloth_scenes needs an adapter to render stills");
    crate::pass_timing::init(&gpu.device, &gpu.queue);
    let tag = std::env::var("GA_CLOTH_TAG").unwrap_or_else(|_| "after".into());
    let scenes = std::path::PathBuf::from(std::env::var("GA_CLOTH_SCENES").expect("GA_CLOTH_SCENES"));
    let dir = out_dir();
    let draft = std::env::var_os("GA_CLOTH_DRAFT").is_some();
    let clip = std::env::var("GA_CLOTH_DRAFT").is_ok_and(|mode| mode == "clip");
    let (width, height) = match (draft, clip, std::env::var_os("GA_CLOTH_HD").is_some()) {
        (_, true, _) => (512, 288),
        (true, _, true) => (1440, 810),
        (true, _, false) => (768, 432),
        _ => (1280, 720),
    };
    let out = target(&gpu, width, height);
    let mut files: Vec<_> = std::fs::read_dir(&scenes).unwrap().filter_map(|e| e.ok().map(|e| e.path())).filter(|p| p.extension().is_some_and(|x| x == "json")).collect();
    files.sort();
    let mut stage = None;
    for file in files {
        let name = file.file_stem().unwrap().to_string_lossy().to_string();
        let params: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        if !draft { stage = None; }
        let layer = stage.get_or_insert_with(|| ForgeLayer::new(&gpu.device, &gpu.queue, width, height, super::optics::OUTPUT_FORMAT));
        if clip {
            for k in 0..45 {
                run(&gpu, layer, &out, &params, k as f32 / 15.0, 1, 0);
                assert!(gpu.errors.lock().unwrap().is_empty(), "GPU errors rendering {name}");
                save(&gpu, &out, width, height, &dir.join(format!("{name}-{tag}-{k:03}.png")));
            }
            eprintln!("[cloth] {name} clip");
            continue;
        }
        let (frames, timed) = if draft { (3, 0) } else { (300, 150) };
        let timing = run(&gpu, layer, &out, &params, 3.0, frames, timed);
        assert!(gpu.errors.lock().unwrap().is_empty(), "GPU errors rendering {name}");
        save(&gpu, &out, width, height, &dir.join(format!("{name}-{tag}.png")));
        eprintln!("[cloth] {name} {tag}{timing}");
    }
    crate::pass_timing::shutdown();
}

/// The cloth model's GPU cost: the swatch scene with and without it, in
/// alternating rounds in one process (so both see the same clocks), mean
/// `forge-gbuffer` ms per round. Needs `GA_CORE_PASS_TIMING=1`.
#[test]
#[ignore]
fn cloth_cost() {
    let Some(gpu) = test_gpu() else { return };
    crate::pass_timing::init(&gpu.device, &gpu.queue);
    let (width, height) = (1920u32, 1080u32);
    let out = target(&gpu, width, height);
    let scenes = [swatch_scene(false, false), swatch_scene(true, false)];
    let mut layers: Vec<ForgeLayer> = (0..2).map(|_| ForgeLayer::new(&gpu.device, &gpu.queue, width, height, super::optics::OUTPUT_FORMAT)).collect();
    for (layer, scene) in layers.iter_mut().zip(&scenes) {
        run(&gpu, layer, &out, scene, 0.0, 100, 0);
    }
    let gbuffer = |line: &str| line.split_whitespace().find_map(|w| w.strip_prefix("forge-gbuffer=")?.strip_suffix("ms")?.parse::<f64>().ok());
    let mut rounds = [Vec::new(), Vec::new()];
    for round in 0..6 {
        for k in 0..2 {
            // Hold each sheet where it settled: time keeps on from its last frame.
            let line = run(&gpu, &mut layers[k], &out, &scenes[k], 100.0 / 60.0 + round as f32 * 2.0, 120, 100);
            if let Some(ms) = gbuffer(&line) {
                rounds[k].push(ms);
            }
        }
    }
    eprintln!("[cloth-cost] gbuffer ms without cloth {:?}", rounds[0]);
    eprintln!("[cloth-cost] gbuffer ms with cloth    {:?}", rounds[1]);
    crate::pass_timing::shutdown();
}
