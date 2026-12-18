//! Speed audit: the built-in looks as the app sends them (JSON from
//! `src/lib/forge/speedScenes.test.ts`), one Forge layer each at 1920x1080,
//! or two at once (a crossfade). Per pass: the minimum and median GPU ms
//! over the timed frames (minimums hold up on a GPU other work shares),
//! the whole layer's span, and the pipelined wall ms per frame. A still of
//! each look after a fixed run of frames, for before/after diffs.
//! `GA_CORE_PASS_TIMING=1 GA_SPEED_SCENES=<dir> cargo test --release speed_audit -- --ignored --nocapture`
//! `GA_SPEED_ONLY=a,b` picks scenes; `GA_SPEED_PAIRS=a+b,c+d` times pairs;
//! `GA_SPEED_STILLS=<dir>` writes stills; `GA_SPEED_FRAMES=warm,timed`.

use super::layer::{ForgeLayer, ForgeSceneDesc};
use super::{read_texture, test_gpu, TestGpu};
use serde_json::Value;
use std::collections::HashMap;

thread_local! {
    static CPU_MS: std::cell::RefCell<Vec<f64>> = const { std::cell::RefCell::new(Vec::new()) };
}

const W: u32 = 1920;
const H: u32 = 1080;

fn output(gpu: &TestGpu) -> (wgpu::Texture, wgpu::TextureView) {
    let texture = gpu.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("Speed Audit"),
        size: wgpu::Extent3d { width: W, height: H, depth_or_array_layers: 1 },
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

fn layer(gpu: &TestGpu) -> ForgeLayer {
    let start = std::time::Instant::now();
    let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, W, H, super::optics::OUTPUT_FORMAT);
    eprintln!("[speed] new layer {:.1} ms", start.elapsed().as_secs_f64() * 1000.0);
    layer.set_display_aspect(Some(W as f32 / H as f32));
    layer
}

struct Look {
    desc: ForgeSceneDesc,
    layer: ForgeLayer,
    out: (wgpu::Texture, wgpu::TextureView),
}

/// One frame of every look in one encoder (as the core draws a crossfade).
fn frame(gpu: &TestGpu, looks: &mut [Look], t: f32, timed: bool) -> wgpu::SubmissionIndex {
    if timed {
        crate::pass_timing::begin_frame(true);
    }
    let cpu = std::time::Instant::now();
    let mut encoder = gpu.device.create_command_encoder(&Default::default());
    for look in looks.iter_mut() {
        let span = if timed { crate::pass_timing::slot("forge-layer") } else { None };
        if let Some((set, index)) = &span {
            look.layer.timing_stamp(&gpu.device, &mut encoder, set, Some(*index), None);
        }
        look.layer.render(&gpu.device, &gpu.queue, &mut encoder, &look.desc, t, &look.out.1, None, None);
        if let Some((set, index)) = &span {
            look.layer.timing_stamp(&gpu.device, &mut encoder, set, None, Some(index + 1));
        }
    }
    if timed {
        crate::pass_timing::resolve(&mut encoder);
    }
    let buffer = encoder.finish();
    CPU_MS.with(|c| c.borrow_mut().push(cpu.elapsed().as_secs_f64() * 1000.0));
    let index = gpu.queue.submit([buffer]);
    if timed {
        crate::pass_timing::after_submit();
    }
    index
}

fn stats(v: &mut [f64]) -> (f64, f64) {
    v.sort_by(f64::total_cmp);
    if v.is_empty() { (f64::NAN, f64::NAN) } else { (v[0], v[v.len() / 2]) }
}

fn run(gpu: &TestGpu, name: &str, mut looks: Vec<Look>, stills: Option<&std::path::Path>) -> Value {
    let (warm, timed) = std::env::var("GA_SPEED_FRAMES").ok()
        .and_then(|v| v.split_once(',').and_then(|(a, b)| Some((a.trim().parse().ok()?, b.trim().parse::<usize>().ok()?.max(4)))))
        .unwrap_or((60usize, 90usize));
    // A fixed run of frames, then the still (TAA history makes it depend on the run).
    for k in 0..warm {
        frame(gpu, &mut looks, 3.0 + k as f32 / 60.0, false);
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
    }
    if let Some(dir) = stills {
        for (i, look) in looks.iter().enumerate() {
            let px = read_texture(gpu, &look.out.0, 4);
            let file = if looks.len() == 1 { format!("{name}.png") } else { format!("{name}-{i}.png") };
            image::save_buffer(dir.join(file), &px, W, H, image::ColorType::Rgba8).unwrap();
        }
    }
    // Serial frames: each frame's passes, timed alone.
    let mut per: HashMap<String, Vec<f64>> = HashMap::new();
    for k in 0..timed {
        frame(gpu, &mut looks, 4.0 + k as f32 / 60.0, true);
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
        crate::pass_timing::begin_frame(true);
        let mut stamps = crate::pass_timing::last_frame();
        if stamps.is_empty() {
            continue;
        }
        // The whole frame: first stamp to last end (both layers' fences).
        let total = stamps.iter().map(|s| s.2).fold(0.0, f64::max);
        per.entry("forge-layer".into()).or_default().push(total);
        // Each pass: from the previous pass's end to its own (a begin stamp
        // on a tiled GPU can include the wait for earlier passes).
        stamps.retain(|s| s.0 != "forge-layer");
        stamps.sort_by(|a, b| a.2.total_cmp(&b.2));
        let mut this: HashMap<String, f64> = HashMap::new();
        let mut prev = 0.0f64;
        for (label, _, end) in stamps {
            *this.entry(label).or_default() += (end - prev).max(0.0);
            prev = prev.max(end);
        }
        for (key, ms) in this {
            per.entry(key).or_default().push(ms);
        }
    }
    let mut cpu = CPU_MS.with(|c| std::mem::take(&mut *c.borrow_mut()));
    let cpu_tail = cpu.split_off(cpu.len().saturating_sub(timed));
    let (cpu_min, cpu_med) = stats(&mut cpu_tail.clone());
    // Pipelined wall time (two frames in flight), best and median of 5 blocks.
    let mut walls = Vec::new();
    let mut walls_b = Vec::new();
    let ab = std::env::var("GA_SPEED_AB").ok();
    let block = 30usize;
    for b in 0..if ab.is_some() { 12 } else { 5 } {
        let variant_b = ab.is_some() && b % 2 == 1;
        set_old(ab.as_deref(), variant_b);
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
        let start = std::time::Instant::now();
        let mut in_flight = std::collections::VecDeque::new();
        for f in 0..block {
            in_flight.push_back(frame(gpu, &mut looks, 6.0 + (b * block + f) as f32 / 60.0, false));
            if in_flight.len() > 2 {
                let index = in_flight.pop_front().unwrap();
                let _ = gpu.device.poll(wgpu::PollType::Wait { submission_index: Some(index), timeout: None });
            }
        }
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
        let ms = start.elapsed().as_secs_f64() * 1000.0 / block as f64;
        if variant_b { walls_b.push(ms) } else { walls.push(ms) }
    }
    if ab.is_some() {
        set_old(ab.as_deref(), false);
        // The same run of frames, fresh, with the change (A) and without (B).
        let mut diff = (0.0f64, 0u32);
        if looks.len() == 1 {
            let mut px = Vec::new();
            for old in [false, true] {
                set_old(ab.as_deref(), old);
                let mut fresh = vec![Look { desc: looks[0].desc.clone(), layer: layer(gpu), out: output(gpu) }];
                for k in 0..40 {
                    frame(gpu, &mut fresh, 3.0 + k as f32 / 60.0, false);
                    let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
                }
                px.push(read_texture(gpu, &fresh[0].out.0, 4));
            }
            set_old(ab.as_deref(), false);
            let n = px[0].len() as f64 * 0.75;
            diff = (px[0].iter().zip(&px[1]).enumerate().filter(|(i, _)| i % 4 != 3).map(|(_, (a, b))| (*a as i32 - *b as i32).unsigned_abs() as f64).sum::<f64>() / n,
                px[0].iter().zip(&px[1]).map(|(a, b)| (*a as i32 - *b as i32).unsigned_abs()).max().unwrap_or(0));
        }
        let (a_min, a_med) = stats(&mut walls.clone());
        let (b_min, b_med) = stats(&mut walls_b);
        eprintln!("[speed-ab] {name:28} A(new) min={a_min:.2} med={a_med:.2} | B(old) min={b_min:.2} med={b_med:.2} | ratio med={:.3} | stills mean|d|={:.3} max={}", a_med / b_med, diff.0, diff.1);
    }
    let (wall_min, wall_med) = stats(&mut walls);
    let mut rows: Vec<(String, f64, f64, usize)> = per.into_iter().map(|(k, mut v)| {
        let n = v.len();
        let (lo, med) = stats(&mut v);
        (k, lo, med, n)
    }).collect();
    rows.sort_by(|a, b| b.2.total_cmp(&a.2));
    let layer = rows.iter().find(|r| r.0 == "forge-layer").map_or((f64::NAN, f64::NAN), |r| (r.1, r.2));
    let mut line = format!("[speed] {name:28} layer min={:.2} med={:.2} | cpu min={cpu_min:.2} med={cpu_med:.2} | wall min={wall_min:.2} med={wall_med:.2} ms", layer.0, layer.1);
    for (key, lo, med, _) in rows.iter().filter(|r| r.0 != "forge-layer" && r.2 >= 0.05) {
        line += &format!("\n    {key:28} min={lo:.3} med={med:.3}");
    }
    eprintln!("{line}");
    serde_json::json!({
        "scene": name, "layer_min": layer.0, "layer_med": layer.1, "wall_min": wall_min, "wall_med": wall_med, "cpu_min": cpu_min, "cpu_med": cpu_med,
        "passes": rows.iter().map(|(k, lo, med, n)| serde_json::json!({ "pass": k, "min": lo, "med": med, "n": n })).collect::<Vec<_>>(),
    })
}

#[test]
#[ignore = "benchmark: GA_CORE_PASS_TIMING=1 GA_SPEED_SCENES=<dir> cargo test --release speed_audit -- --ignored --nocapture"]
fn speed_audit() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    crate::pass_timing::init(&gpu.device, &gpu.queue);
    let dir = std::path::PathBuf::from(std::env::var("GA_SPEED_SCENES").expect("GA_SPEED_SCENES"));
    let stills = std::env::var("GA_SPEED_STILLS").ok().map(std::path::PathBuf::from);
    if let Some(s) = &stills {
        std::fs::create_dir_all(s).unwrap();
    }
    let only: Option<Vec<String>> = std::env::var("GA_SPEED_ONLY").ok().map(|v| v.split(',').map(str::to_string).collect());
    let mut files: Vec<_> = std::fs::read_dir(&dir).expect("scene dir").filter_map(|e| e.ok().map(|e| e.path())).filter(|p| p.extension().is_some_and(|x| x == "json")).collect();
    files.sort();
    let read = |name: &str| -> ForgeSceneDesc {
        let mut params: Value = serde_json::from_str(&std::fs::read_to_string(dir.join(format!("{name}.json"))).unwrap()).unwrap();
        if let Ok(patch) = std::env::var("GA_SPEED_PATCH") {
            let patch: Value = serde_json::from_str(&patch).expect("GA_SPEED_PATCH json");
            let forge = if params.pointer("/apparition/interactiveStage").is_some() { params.pointer_mut("/apparition/interactiveStage").unwrap() } else { params.get_mut("forge").unwrap() };
            merge(forge, &patch);
        }
        ForgeSceneDesc::from_params(&params)
    };
    let mut rows = Vec::new();
    for file in files {
        let name = file.file_stem().unwrap().to_string_lossy().to_string();
        if only.as_ref().is_some_and(|o| !o.contains(&name)) {
            continue;
        }
        let looks = vec![Look { desc: read(&name), layer: layer(&gpu), out: output(&gpu) }];
        rows.push(run(&gpu, &name, looks, stills.as_deref()));
    }
    if let Ok(pairs) = std::env::var("GA_SPEED_PAIRS") {
        for pair in pairs.split(',').filter(|p| !p.is_empty()) {
            let looks = pair.split('+').map(|n| Look { desc: read(n), layer: layer(&gpu), out: output(&gpu) }).collect();
            rows.push(run(&gpu, pair, looks, None));
        }
    }
    if let Ok(out) = std::env::var("GA_SPEED_OUT") {
        std::fs::write(out, serde_json::to_string_pretty(&rows).unwrap()).unwrap();
    }
    crate::pass_timing::shutdown();
    assert!(gpu.errors.lock().unwrap().is_empty(), "uncaptured errors: {:?}", gpu.errors.lock().unwrap());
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

/// Interleaved A/B of a goo shader edit: `GA_GOO_A=<old goo.wgsl>`, the
/// current source as B; per scene, blocks of pipelined frames alternate.
#[test]
#[ignore = "benchmark: GA_GOO_A=<file> GA_SPEED_SCENES=<dir> GA_SPEED_ONLY=<goo scenes> cargo test --release goo_ab -- --ignored --nocapture"]
fn goo_ab() {
    let Some(gpu) = test_gpu() else { return };
    let dir = std::path::PathBuf::from(std::env::var("GA_SPEED_SCENES").expect("GA_SPEED_SCENES"));
    let a_src: &'static str = Box::leak(std::fs::read_to_string(std::env::var("GA_GOO_A").expect("GA_GOO_A")).unwrap().into_boxed_str());
    let only: Vec<String> = std::env::var("GA_SPEED_ONLY").expect("GA_SPEED_ONLY").split(',').map(str::to_string).collect();
    for name in only {
        let params: Value = serde_json::from_str(&std::fs::read_to_string(dir.join(format!("{name}.json"))).unwrap()).unwrap();
        let mut looks: Vec<Look> = (0..2).map(|_| Look { desc: ForgeSceneDesc::from_params(&params), layer: layer(&gpu), out: output(&gpu) }).collect();
        // A compiles the old source on its first frame.
        super::goo::SOURCE_OVERRIDE.with(|o| *o.borrow_mut() = Some(a_src));
        frame(&gpu, &mut looks[0..1], 3.0, false);
        super::goo::SOURCE_OVERRIDE.with(|o| *o.borrow_mut() = None);
        frame(&gpu, &mut looks[1..2], 3.0, false);
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
        let mut ms = [Vec::new(), Vec::new()];
        for b in 0..14 {
            let v = b % 2;
            let block = 20;
            for f in 0..10 {
                frame(&gpu, &mut looks[v..v + 1], 3.5 + f as f32 / 60.0, false);
            }
            let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
            let start = std::time::Instant::now();
            let mut in_flight = std::collections::VecDeque::new();
            for f in 0..block {
                in_flight.push_back(frame(&gpu, &mut looks[v..v + 1], 4.0 + (b * block + f) as f32 / 60.0, false));
                if in_flight.len() > 2 {
                    let index = in_flight.pop_front().unwrap();
                    let _ = gpu.device.poll(wgpu::PollType::Wait { submission_index: Some(index), timeout: None });
                }
            }
            let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
            ms[v].push(start.elapsed().as_secs_f64() * 1000.0 / block as f64);
        }
        let (a, b) = (stats(&mut ms[0]), stats(&mut ms[1]));
        // The same run of frames through fresh A and B layers: how far the pictures differ.
        let mut fresh: Vec<Look> = (0..2).map(|_| Look { desc: ForgeSceneDesc::from_params(&params), layer: layer(&gpu), out: output(&gpu) }).collect();
        for (v, look) in fresh.iter_mut().enumerate() {
            super::goo::SOURCE_OVERRIDE.with(|o| *o.borrow_mut() = (v == 0).then_some(a_src));
            for k in 0..40 {
                frame(&gpu, std::slice::from_mut(look), 3.0 + k as f32 / 60.0, false);
                let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
            }
        }
        super::goo::SOURCE_OVERRIDE.with(|o| *o.borrow_mut() = None);
        let (pa, pb) = (read_texture(&gpu, &fresh[0].out.0, 4), read_texture(&gpu, &fresh[1].out.0, 4));
        let diff = pa.iter().zip(&pb).enumerate().filter(|(i, _)| i % 4 != 3).map(|(_, (x, y))| (*x as i32 - *y as i32).unsigned_abs() as f64).sum::<f64>() / (pa.len() as f64 * 0.75);
        let worst = pa.iter().zip(&pb).map(|(x, y)| (*x as i32 - *y as i32).unsigned_abs()).max().unwrap_or(0);
        if let Ok(dir) = std::env::var("GA_SPEED_STILLS") {
            let _ = std::fs::create_dir_all(&dir);
            image::save_buffer(format!("{dir}/{name}-A.png"), &pa, W, H, image::ColorType::Rgba8).unwrap();
            image::save_buffer(format!("{dir}/{name}-B.png"), &pb, W, H, image::ColorType::Rgba8).unwrap();
        }
        eprintln!("[goo-ab] {name:24} A min={:.2} med={:.2} | B min={:.2} med={:.2} | B/A med={:.3} | stills mean|d|={diff:.3} max={worst}", a.0, a.1, b.0, b.1, b.1 / a.1);
    }
}

/// `GA_SPEED_AB`: which change to turn back (`old`: as before it).
fn set_old(ab: Option<&str>, old: bool) {
    use std::sync::atomic::Ordering::Relaxed;
    match ab {
        Some("prepass") => super::gbuffer::PREPASS_OFF.store(old, Relaxed),
        _ => {}
    }
}
