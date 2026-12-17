//! Before/after bench for the Apparition engine upgrades: the kinetic
//! scenes exactly as the app sends them (JSON dumped from src/lib/forge),
//! rendered through the Forge layer at 1920x1080 with each variant's optics
//! and materials patched in. GPU time from the core's own pass timing (the
//! `forge-layer` span and the named passes inside it) and a still per run.
//! Ignored by default:
//! `GA_CORE_PASS_TIMING=1 GA_APPARITION_SCENES=<dir> cargo test --release apparition_bench -- --ignored --nocapture`
//! `GA_APPARITION_VARIANTS=off,taa` picks variants; `GA_FORGE_STILLS_DIR` the output folder.

use super::layer::{ForgeLayer, ForgeSceneDesc};
use super::{read_texture, test_gpu};
use serde_json::{Value, json};

/// A variant: a JSON patch merged into the scene's `forge` description.
fn variants() -> Vec<(&'static str, Value)> {
    let on = json!({ "taa": true, "ssr": 1.0 });
    vec![
        // Today's picture (before these upgrades).
        ("off", json!({ "optics": { "taa": false, "ssr": 0.0 } })),
        ("taa", json!({ "optics": { "taa": true, "ssr": 0.0 } })),
        ("ssr", json!({ "optics": on })),
        ("brushed", json!({ "optics": on, "finish": { "anisotropy": 0.53, "microPattern": "brushed", "microScale": 60, "microStrength": 0.42 } })),
        ("turned", json!({ "optics": on, "finish": { "anisotropy": 0.55, "anisotropyRotation": 90 } })),
        ("hammered", json!({ "optics": on, "finish": { "microPattern": "hammered", "microScale": 28, "microStrength": 0.6 } })),
        ("iridescent", json!({ "optics": on, "finish": { "iridescence": 0.6, "filmThicknessNm": 420, "filmIor": 1.5 } })),
        ("frosted", json!({ "optics": on, "finish": { "microPattern": "frost", "microScale": 45, "microStrength": 0.6 } })),
        ("porcelain", json!({ "optics": on, "finish": { "coverage": 1.0, "coatTint": [0.94, 0.91, 0.82], "coatRoughness": 0.3, "coatGlaze": 0.68, "sss": 0.42, "sssColor": [1.0, 0.71, 0.47], "attenuation": 42.0 } })),
        ("wax", json!({ "optics": on, "finish": { "coverage": 1.0, "coatTint": [0.91, 0.61, 0.33], "coatRoughness": 0.46, "coatGlaze": 0.07, "sss": 1.0, "sssColor": [1.0, 0.36, 0.12], "attenuation": 7.0 } })),
        ("opal", json!({ "optics": on, "finish": { "coverage": 1.0, "coatTint": [0.53, 0.79, 0.9], "coatRoughness": 0.24, "coatGlaze": 0.5, "sss": 0.65, "sssColor": [0.25, 0.8, 1.0], "attenuation": 16.0, "iridescence": 0.85, "filmThicknessNm": 560, "filmIor": 1.46 } })),
        ("velvet", json!({ "optics": on, "finish": { "coverage": 1.0, "coatTint": [0.16, 0.095, 0.13], "coatRoughness": 0.84, "sheen": 1.0 } })),
        ("wet-rock", json!({ "optics": on, "finish": { "coverage": 1.0, "coatTint": [0.055, 0.062, 0.072], "coatRoughness": 0.42, "coatGlaze": 0.94, "microPattern": "stone", "microScale": 24, "microStrength": 0.85 } })),
        ("mercury", json!({ "optics": on, "finish": { "coverage": 1.0, "coatMetal": 1.0, "coatTint": [0.92, 0.94, 0.98], "coatRoughness": 0.03, "coatGlaze": 0.35, "iridescence": 0.18, "filmThicknessNm": 260, "filmIor": 1.8, "microPattern": "liquid", "microScale": 12, "microStrength": 0.22 } })),
        ("upscale75", json!({ "optics": { "taa": true, "ssr": 1.0, "renderScale": 0.75 } })),
        // A test card through the first spot (the bench stands in for the
        // app's layer frame).
        ("gobo", json!({ "optics": on, "gobo": true })),
        ("caustics", json!({ "optics": { "taa": true, "ssr": 1.0, "caustics": "full" } })),
        ("floorcaustics", json!({ "optics": { "taa": true, "ssr": 1.0, "caustics": "floor" } })),
        // The shared fluid on (the stage smoke, 64³), with TAA and SSR.
        ("smoke", json!({ "optics": on, "smoke": { "density": 0.75 } })),
    ]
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

#[test]
#[ignore]
fn apparition_bench() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    crate::pass_timing::init(&gpu.device, &gpu.queue);
    let (width, height) = (1920u32, 1080u32);
    let out = gpu.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("Apparition Bench"),
        size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: super::optics::OUTPUT_FORMAT,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let view = out.create_view(&Default::default());
    let card = super::gobo::test_card(&gpu.device, &gpu.queue);
    let scenes = std::path::PathBuf::from(std::env::var("GA_APPARITION_SCENES").unwrap_or_else(|_| "C:/tmp/apparition-scenes".into()));
    let dir = std::env::var("GA_FORGE_STILLS_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|_| std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/apparition-bench"));
    std::fs::create_dir_all(&dir).unwrap();
    let wanted: Option<Vec<String>> = std::env::var("GA_APPARITION_VARIANTS").ok().map(|v| v.split(',').map(str::to_string).collect());
    let only: Option<Vec<String>> = std::env::var("GA_APPARITION_ONLY").ok().map(|v| v.split(',').map(str::to_string).collect());
    let mut files: Vec<_> = std::fs::read_dir(&scenes).expect("scene dir").filter_map(|e| e.ok().map(|e| e.path())).filter(|p| p.extension().is_some_and(|x| x == "json")).collect();
    files.sort();
    let (warm, timed) = (90u32, 300u32);
    for file in files {
        let name = file.file_stem().unwrap().to_string_lossy().to_string();
        if only.as_ref().is_some_and(|o| !o.contains(&name)) {
            continue;
        }
        let base: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        for (variant, patch) in variants() {
            if wanted.as_ref().is_some_and(|w| !w.iter().any(|x| x == variant)) {
                continue;
            }
            let mut params = base.clone();
            merge(params.get_mut("forge").unwrap_or(&mut Value::Null), &patch);
            if patch.get("gobo").is_some()
                && let Some(first) = params.pointer_mut("/forge/lights/0")
            {
                first["goboSource"] = json!("layer-frame:bench-card");
            }
            let desc = ForgeSceneDesc::from_params(&params);
            let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, width, height, super::optics::OUTPUT_FORMAT);
            layer.gobo_frames = desc.gobos.iter().map(|(light, _, strength)| (*light, card.1.clone(), [0.0, 0.0, 1.0, 1.0], *strength)).collect();
            let mut before = None;
            // Mean display luminance over the last 60 frames: one frame of an
            // animated scene is not its brightness.
            let mut luma = (0.0f64, 0u32);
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
                layer.render(&gpu.device, &gpu.queue, &mut encoder, &desc, 3.0 + k as f32 / 60.0, &view, None, None);
                if let Some((set, index)) = &span {
                    layer.timing_stamp(&gpu.device, &mut encoder, set, None, Some(index + 1));
                }
                crate::pass_timing::resolve(&mut encoder);
                gpu.queue.submit([encoder.finish()]);
                crate::pass_timing::after_submit();
                let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
                if k + 60 >= warm + timed {
                    let px = read_texture(&gpu, &out, 4);
                    let sum: f64 = px.chunks_exact(4).map(|p| 0.2126 * p[0] as f64 + 0.7152 * p[1] as f64 + 0.0722 * p[2] as f64).sum();
                    luma = (luma.0 + sum / (px.len() / 4) as f64, luma.1 + 1);
                }
            }
            crate::pass_timing::begin_frame(true);
            let after = crate::pass_timing::report();
            let mut line = format!("[apparition] {name:9} {variant:10} luma={:.1}", luma.0 / luma.1.max(1) as f64);
            if let (Some(a), Some(b)) = (&before, &after) {
                let mut keys: Vec<_> = b.passes.keys().filter(|k| *k == "forge-layer" || k.starts_with("forge-taa") || k.starts_with("forge-gobo") || k.starts_with("forge-cloth") || k.starts_with("forge-ssr") || k.starts_with("forge-caustic") || k.starts_with("forge-gbuffer")).cloned().collect();
                keys.sort();
                for key in keys {
                    let (sum_b, n_b) = b.passes[&key];
                    let (sum_a, n_a) = a.passes.get(&key).copied().unwrap_or((0.0, 0));
                    if n_b > n_a {
                        line += &format!(" {key}={:.3}ms", (sum_b - sum_a) / (n_b - n_a) as f64);
                    }
                }
            } else {
                line += " (set GA_CORE_PASS_TIMING=1 for GPU times)";
            }
            let pixels = read_texture(&gpu, &out, 4);
            let path = dir.join(format!("{name}-{variant}.png"));
            image::save_buffer(&path, &pixels, width, height, image::ColorType::Rgba8).unwrap();
            eprintln!("{line} -> {}", path.display());
        }
    }
    crate::pass_timing::shutdown();
    assert!(gpu.errors.lock().unwrap().is_empty(), "uncaptured errors: {:?}", gpu.errors.lock().unwrap());
}

/// Where each scene's GPU time goes: every timed pass, mean ms over 120
/// frames at 1920x1080 after 60 to warm up, no variants.
/// `GA_CORE_PASS_TIMING=1 GA_APPARITION_SCENES=<dir> cargo test --release apparition_audit -- --ignored --nocapture`
#[test]
#[ignore]
fn apparition_audit() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    crate::pass_timing::init(&gpu.device, &gpu.queue);
    let (width, height) = (1920u32, 1080u32);
    let out = gpu.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("Apparition Audit"),
        size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: super::optics::OUTPUT_FORMAT,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let view = out.create_view(&Default::default());
    let scenes = std::path::PathBuf::from(std::env::var("GA_APPARITION_SCENES").expect("GA_APPARITION_SCENES"));
    let mut files: Vec<_> = std::fs::read_dir(&scenes).expect("scene dir").filter_map(|e| e.ok().map(|e| e.path())).filter(|p| p.extension().is_some_and(|x| x == "json")).collect();
    files.sort();
    // Fewer frames (GA_AUDIT_FRAMES=warm,timed) for a quick look on a shared GPU.
    let (warm, timed) = std::env::var("GA_AUDIT_FRAMES").ok()
        .and_then(|v| v.split_once(',').and_then(|(a, b)| Some((a.trim().parse().ok()?, b.trim().parse::<u32>().ok()?.max(1)))))
        .unwrap_or((60u32, 120u32));
    for file in files {
        let name = file.file_stem().unwrap().to_string_lossy().to_string();
        let params: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        let desc = ForgeSceneDesc::from_params(&params);
        let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, width, height, super::optics::OUTPUT_FORMAT);
        let mut before = None;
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
            layer.render(&gpu.device, &gpu.queue, &mut encoder, &desc, 3.0 + k as f32 / 60.0, &view, None, None);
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
        let mut line = format!("[audit] {name}");
        if let (Some(a), Some(b)) = (&before, &after) {
            let mut rows: Vec<(String, f64)> = b.passes.iter().filter_map(|(key, (sum_b, n_b))| {
                let (sum_a, n_a) = a.passes.get(key).copied().unwrap_or((0.0, 0));
                (*n_b > n_a).then(|| (key.clone(), (sum_b - sum_a) / (n_b - n_a) as f64 * ((n_b - n_a) as f64 / timed as f64)))
            }).collect();
            rows.sort_by(|x, y| y.1.total_cmp(&x.1));
            for (key, ms) in rows.iter().filter(|r| r.1 >= 0.05) {
                line += &format!(" | {key}={ms:.2}");
            }
        } else {
            line += " (set GA_CORE_PASS_TIMING=1 for GPU times)";
        }
        let pixels = read_texture(&gpu, &out, 4);
        let dir = scenes.join("stills");
        std::fs::create_dir_all(&dir).unwrap();
        image::save_buffer(dir.join(format!("{name}.png")), &pixels, width, height, image::ColorType::Rgba8).unwrap();
        eprintln!("{line}");
    }
    crate::pass_timing::shutdown();
}
