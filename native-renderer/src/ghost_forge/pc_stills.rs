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

/// Frame-to-frame stability of a relit point cloud with the camera still:
/// the mean absolute difference (0..255) between consecutive frames, over
/// the frame and over the subject, for the app's resting scene and with one
/// part of it switched off at a time. Writes a crop of the last frame and
/// of its difference (x8) for each.
///
/// `GA_PC_DIR=<dir with pc-scenes.json> [GA_PC_PLY=<ply>] cargo test --release pc_temporal -- --ignored --nocapture`
#[test]
#[ignore = "measurement: GA_PC_DIR=<dir with pc-scenes.json> cargo test --release pc_temporal -- --ignored --nocapture"]
fn pc_temporal() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    let dir = std::path::PathBuf::from(std::env::var("GA_PC_DIR").expect("GA_PC_DIR"));
    let scenes: Value = serde_json::from_str(&std::fs::read_to_string(dir.join("pc-scenes.json")).unwrap()).unwrap();
    let ply = std::env::var("GA_PC_PLY").unwrap_or_else(|_| concat!(env!("CARGO_MANIFEST_DIR"), "/assets/default-scan.ply").to_string());
    let tag = std::env::var("GA_PC_TAG").unwrap_or_else(|_| "now".to_string());
    let cloud = GaussianCloud::read(std::path::Path::new(&ply), 2_000_000).unwrap();
    let (width, height) = (1280u32, 720u32);
    let rest = scenes["scenes"]["rest"].clone();
    let splat_index = rest["forge"]["producers"].as_array().unwrap().iter().position(|p| p["kind"] == "splat").unwrap();
    let variant = |f: &dyn Fn(&mut Value)| {
        let mut v = rest.clone();
        f(&mut v);
        v
    };
    let variants: Vec<(&str, Value)> = vec![
        ("rest", rest.clone()),
        ("no-drift", variant(&|v| v["forge"]["producers"][splat_index]["curl"] = 0.0.into())),
        ("no-haze", variant(&|v| v["forge"]["fog"]["density"] = 0.0.into())),
        ("baked", variant(&|v| v["forge"]["producers"][splat_index]["relight"] = 0.0.into())),
        ("no-drift-no-haze", variant(&|v| {
            v["forge"]["producers"][splat_index]["curl"] = 0.0.into();
            v["forge"]["fog"]["density"] = 0.0.into();
        })),
        ("no-spec", variant(&|v| v["forge"]["producers"][splat_index]["specular"] = 0.0.into())),
        ("no-shadows", variant(&|v| for l in v["forge"]["lights"].as_array_mut().unwrap() { l["shadow"] = false.into(); })),
        ("key-only", variant(&|v| { let k = v["forge"]["lights"][0].clone(); v["forge"]["lights"] = Value::Array(vec![k]); })),
        ("taa", variant(&|v| v["forge"]["optics"]["taa"] = true.into())),
        ("spin", variant(&|v| v["forge"]["producers"][splat_index]["spin"] = (-0.5).into())),
    ];
    let only = std::env::var("GA_PC_ONLY").ok();
    let set = gpu.device.create_query_set(&wgpu::QuerySetDescriptor { label: None, ty: wgpu::QueryType::Timestamp, count: 2 });
    let resolve = gpu.device.create_buffer(&wgpu::BufferDescriptor { label: None, size: 16, usage: wgpu::BufferUsages::QUERY_RESOLVE | wgpu::BufferUsages::COPY_SRC, mapped_at_creation: false });
    let read = gpu.device.create_buffer(&wgpu::BufferDescriptor { label: None, size: 16, usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
    // The subject: the middle of the picture.
    let (sx0, sx1, sy0, sy1) = (width * 3 / 10, width * 7 / 10, height / 10, height * 9 / 10);
    for (name, scene) in variants {
        if only.as_ref().is_some_and(|o| !o.split(',').any(|n| n == name)) {
            continue;
        }
        let desc = ForgeSceneDesc::from_params(&scene);
        let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, width, height, super::optics::OUTPUT_FORMAT);
        layer.set_splats(&gpu.device, "splat", &cloud);
        let (out, view) = output(&gpu, width, height);
        // Settle three seconds (the haze history, bloom and the effect's ease).
        for f in 0..120 {
            frame(&gpu, &mut layer, &desc, f as f32 / 60.0, &view, Some((&set, &resolve, &read)));
            // Paced like the measured frames (a readback each), so the
            // exposure readback keeps up the same way.
            let _ = read_texture(&gpu, &out, 4);
        }
        let mut prev: Option<Vec<u8>> = None;
        let (mut all, mut subject, mut n) = (0.0f64, 0.0f64, 0usize);
        // Sparkle: the part of a frame's change that is a lone pixel's
        // (its change above the median change around it), over the subject.
        let mut sparkle = 0.0f64;
        let mut ms = Vec::new();
        let mut last_diff = Vec::new();
        let frames: u32 = std::env::var("GA_PC_FRAMES").ok().and_then(|v| v.parse().ok()).unwrap_or(24);
        for f in 0..frames {
            if let Some(t) = frame(&gpu, &mut layer, &desc, 3.0 + f as f32 / 60.0, &view, Some((&set, &resolve, &read))) {
                ms.push(t);
            }
            let px = read_texture(&gpu, &out, 4);
            if let Ok(probe) = std::env::var("GA_PC_PROBE") {
                let v: Vec<u32> = probe.split(',').map(|t| t.parse().unwrap()).collect();
                let line: Vec<String> = v.chunks(2).map(|c| { let i = ((c[1] * width + c[0]) * 4) as usize; format!("{:3},{:3},{:3}", px[i], px[i + 1], px[i + 2]) }).collect();
                eprintln!("[probe {name} f{f}] {}", line.join(" | "));
            }
            if let Some(p) = &prev {
                let (mut a, mut s, mut sc) = (0u64, 0u64, 0u64);
                last_diff = vec![0u8; px.len()];
                for y in 0..height {
                    for x in 0..width {
                        let i = ((y * width + x) * 4) as usize;
                        let d: u64 = (0..3).map(|c| (px[i + c] as i32 - p[i + c] as i32).unsigned_abs() as u64).sum();
                        a += d;
                        if x >= sx0 && x < sx1 && y >= sy0 && y < sy1 {
                            s += d;
                            sc += 3;
                        }
                        for c in 0..3 {
                            last_diff[i + c] = ((px[i + c] as i32 - p[i + c] as i32).unsigned_abs() * 8).min(255) as u8;
                        }
                        last_diff[i + 3] = 255;
                    }
                }
                let luma = |b: &[u8], i: usize| 0.2126 * b[i] as f64 + 0.7152 * b[i + 1] as f64 + 0.0722 * b[i + 2] as f64;
                let change: Vec<f64> = (0..(width * height) as usize).map(|k| (luma(&px, k * 4) - luma(p, k * 4)).abs()).collect();
                let (mut sp, mut spn) = (0.0f64, 0usize);
                for y in sy0 + 1..sy1 - 1 {
                    for x in sx0 + 1..sx1 - 1 {
                        let mut w = [0f64; 9];
                        for (k, v) in w.iter_mut().enumerate() {
                            *v = change[((y + k as u32 / 3 - 1) * width + x + k as u32 % 3 - 1) as usize];
                        }
                        let c = w[4];
                        w.sort_by(|a, b| a.partial_cmp(b).unwrap());
                        sp += (c - w[4]).max(0.0);
                        spn += 1;
                    }
                }
                sparkle += sp / spn as f64;
                if std::env::var("GA_PC_PER_FRAME").is_ok() {
                    eprintln!("[frame {name} f{f}] MAD {:.3}, sparkle {:.3}", a as f64 / (width * height * 3) as f64, sp / spn as f64);
                }
                all += a as f64 / (width * height * 3) as f64;
                subject += s as f64 / sc as f64;
                n += 1;
            }
            prev = Some(px);
        }
        ms.sort_by(|a, b| a.partial_cmp(b).unwrap());
        let px = prev.unwrap();
        // Speckle: each subject pixel against the median of its 3x3 (luma).
        let luma = |i: usize| 0.2126 * px[i] as f64 + 0.7152 * px[i + 1] as f64 + 0.0722 * px[i + 2] as f64;
        let (mut speck, mut sn, mut bright, mut dark) = (0.0f64, 0usize, 0usize, 0usize);
        for y in sy0 + 1..sy1 - 1 {
            for x in sx0 + 1..sx1 - 1 {
                let mut w = [0f64; 9];
                let mut k = 0;
                for dy in 0..3 { for dx in 0..3 { w[k] = luma((((y + dy - 1) * width + x + dx - 1) * 4) as usize); k += 1; } }
                let c = w[4];
                w.sort_by(|a, b| a.partial_cmp(b).unwrap());
                speck += (c - w[4]).abs();
                sn += 1;
                bright += usize::from(c - w[4] > 20.0);
                dark += usize::from(w[4] - c > 20.0);
            }
        }
        // Crop the subject (both the frame and its difference) side by side.
        let (cw, ch) = (sx1 - sx0, sy1 - sy0);
        let mut crop = vec![0u8; (cw * 2 * ch * 4) as usize];
        for y in 0..ch {
            for x in 0..cw {
                let src = (((y + sy0) * width + x + sx0) * 4) as usize;
                let a = ((y * cw * 2 + x) * 4) as usize;
                let b = ((y * cw * 2 + x + cw) * 4) as usize;
                crop[a..a + 4].copy_from_slice(&px[src..src + 4]);
                crop[b..b + 4].copy_from_slice(&last_diff[src..src + 4]);
            }
        }
        if std::env::var("GA_PC_FULL").is_ok() {
            image::save_buffer(dir.join(format!("temporal-{tag}-{name}-full.png")), &px, width, height, image::ColorType::Rgba8).unwrap();
            image::save_buffer(dir.join(format!("temporal-{tag}-{name}-fulldiff.png")), &last_diff, width, height, image::ColorType::Rgba8).unwrap();
        }
        let path = dir.join(format!("temporal-{tag}-{name}.png"));
        image::save_buffer(&path, &crop, cw * 2, ch, image::ColorType::Rgba8).unwrap();
        eprintln!("[pc temporal {tag}] {name:>18}: MAD frame {:.3}, subject {:.3}, sparkle {:.3}; speckle {:.3} (bright {:.1}, dark {:.1} per 10k px); GPU {:.2} ms best, {:.2} median",
            all / n as f64, subject / n as f64, sparkle / n as f64, speck / sn as f64, bright as f64 * 1e4 / sn as f64, dark as f64 * 1e4 / sn as f64, ms[0], ms[ms.len() / 2]);
    }
}
