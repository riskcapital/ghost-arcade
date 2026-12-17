//! Look-development stills and pass timings for any Apparition scene, exactly as the app
//! sends it: a JSON list of shots `{ name, width, height, time, scene }`
//! (`scene` is the layer params, `{ forge: ... }`) rendered through the Forge
//! layer. Each shot runs the second before `time` at 60 fps so TAA and
//! motion history settle, then writes `<name>.png`. With `frames` > 1 it
//! keeps going and writes `<name>-0000.png`.. (a motion study) and reports
//! the `forge-layer` GPU time p50/p95 when `GA_CORE_PASS_TIMING=1`.
//! Ignored by default:
//! `GA_SHOTS=shots.json GA_FORGE_STILLS_DIR=out cargo test --release shot_stills -- --ignored --nocapture`

use super::layer::{ForgeLayer, ForgeSceneDesc};
use super::{read_texture, test_gpu};
use serde_json::Value;

#[test]
#[ignore]
fn shot_stills() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    let timing = std::env::var("GA_CORE_PASS_TIMING").is_ok();
    let shots: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(std::env::var("GA_SHOTS").expect("GA_SHOTS")).unwrap()).unwrap();
    let dir = std::path::PathBuf::from(std::env::var("GA_FORGE_STILLS_DIR").unwrap_or_else(|_| "target/shot-stills".into()));
    std::fs::create_dir_all(&dir).unwrap();
    for shot in shots {
        let name = shot["name"].as_str().unwrap().to_string();
        let width = shot["width"].as_u64().unwrap_or(1920) as u32;
        let height = shot["height"].as_u64().unwrap_or(1080) as u32;
        let time = shot["time"].as_f64().unwrap_or(4.0) as f32;
        let frames = shot["frames"].as_u64().unwrap_or(1) as u32;
        let step = shot["step"].as_u64().unwrap_or(1).max(1) as u32;
        let out = gpu.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Shot Stills"),
            size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: super::optics::OUTPUT_FORMAT,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
        });
        let view = out.create_view(&Default::default());
        if timing {
            crate::pass_timing::init(&gpu.device, &gpu.queue);
        }
        let mut desc = ForgeSceneDesc::from_params(&shot["scene"]);
        // Optional rack focus: the focus distance eases from `from` to `to` (m)
        // over the shot's frames (after the warm-up), as a puller would.
        let rack = shot.get("rack").map(|r| (r["from"].as_f64().unwrap_or(1.0) as f32, r["to"].as_f64().unwrap_or(5.0) as f32));
        let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, width, height, super::optics::OUTPUT_FORMAT);
        let warm = 60u32;
        let mut samples = Vec::new();
        let mut prev = (0.0f64, 0u64);
        for k in 0..warm + frames + 1 {
            let t = time - warm as f32 / 60.0 + k as f32 / 60.0;
            if let Some((from, to)) = rack {
                let x = (k.saturating_sub(warm) as f32 / frames.max(2).saturating_sub(1) as f32).clamp(0.0, 1.0);
                desc.camera.focus_distance = from + (to - from) * x * x * (3.0 - 2.0 * x);
            }
            if timing {
                crate::pass_timing::begin_frame(true);
                if let Some(now) = crate::pass_timing::report().and_then(|r| r.passes.get("forge-layer").copied()) {
                    if now.1 > prev.1 && k > warm {
                        samples.push((now.0 - prev.0) / (now.1 - prev.1) as f64);
                    }
                    prev = now;
                }
            }
            if k == warm + frames {
                break;
            }
            let mut encoder = gpu.device.create_command_encoder(&Default::default());
            let span = if timing { crate::pass_timing::slot("forge-layer") } else { None };
            if let Some((set, index)) = &span {
                layer.timing_stamp(&gpu.device, &mut encoder, set, Some(*index), None);
            }
            layer.render(&gpu.device, &gpu.queue, &mut encoder, &desc, t, &view, None, None);
            if let Some((set, index)) = &span {
                layer.timing_stamp(&gpu.device, &mut encoder, set, None, Some(index + 1));
            }
            if timing {
                crate::pass_timing::resolve(&mut encoder);
            }
            gpu.queue.submit([encoder.finish()]);
            if timing {
                crate::pass_timing::after_submit();
            }
            let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
            let index = k.wrapping_sub(warm);
            if k >= warm && (frames == 1 || index % step == 0) {
                let pixels = read_texture(&gpu, &out, 4);
                let path = if frames == 1 { dir.join(format!("{name}.png")) } else { dir.join(format!("{name}-{:04}.png", index / step)) };
                image::save_buffer(&path, &pixels, width, height, image::ColorType::Rgba8).unwrap();
                if frames == 1 {
                    eprintln!("[shots] wrote {}", path.display());
                }
            }
        }
        if timing && let Some(r) = crate::pass_timing::report() {
            let mut keys: Vec<_> = r.passes.keys().filter(|k| k.starts_with("forge-") && *k != "forge-layer").cloned().collect();
            keys.sort();
            let line: Vec<String> = keys.iter().map(|k| { let (sum, n) = r.passes[k]; { let _ = n; format!("{k}={:.3}", sum / r.frames.max(1) as f64) } }).collect();
            eprintln!("[shots] {name} passes (GPU ms per frame, all calls of a label): {}", line.join(" "));
        }
        if !samples.is_empty() {
            samples.sort_by(f64::total_cmp);
            let at = |q: f64| samples[((samples.len() - 1) as f64 * q).round() as usize];
            eprintln!("[shots] {name} {width}x{height}: forge-layer GPU p50 {:.3} ms, p95 {:.3} ms over {} frames", at(0.5), at(0.95), samples.len());
        }
        if timing {
            crate::pass_timing::shutdown();
        }
    }
    assert!(gpu.errors.lock().unwrap().is_empty(), "uncaptured errors: {:?}", gpu.errors.lock().unwrap());
}
