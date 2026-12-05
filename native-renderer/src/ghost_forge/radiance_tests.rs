use super::*;

fn device() -> Option<(wgpu::Device, wgpu::Queue)> {
    let instance = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle());
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        force_fallback_adapter: false,
        compatible_surface: None,
        apply_limit_buckets: false,
    }))
    .ok()?;
    let required_features = adapter.features() & wgpu::Features::TIMESTAMP_QUERY;
    pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor { required_features, ..Default::default() })).ok()
}

fn f16_bits(value: f32) -> u16 {
    let bits = value.to_bits();
    let sign = ((bits >> 16) & 0x8000) as u16;
    let exp = ((bits >> 23) & 0xff) as i32 - 127 + 15;
    let mant = bits & 0x7f_ffff;
    if value.is_nan() {
        return 0x7e00;
    }
    if exp >= 31 {
        return sign | 0x7c00;
    }
    if exp <= 0 {
        if exp < -10 {
            return sign;
        }
        let m = (mant | 0x80_0000) >> (1 - exp);
        return sign | ((m + 0x1000) >> 13) as u16;
    }
    sign | ((exp as u16) << 10) + ((mant + 0x1000) >> 13) as u16
}

fn f16_value(bits: u16) -> f32 {
    let sign = if bits & 0x8000 != 0 { -1.0 } else { 1.0 };
    let exp = ((bits >> 10) & 0x1f) as i32;
    let mant = (bits & 0x3ff) as f32;
    match exp {
        0 => sign * mant * 2f32.powi(-24),
        31 => if mant == 0.0 { sign * f32::INFINITY } else { f32::NAN },
        _ => sign * (1.0 + mant / 1024.0) * 2f32.powi(exp - 15),
    }
}

fn upload(device: &wgpu::Device, queue: &wgpu::Queue, w: u32, h: u32, rgba: &[[f32; 4]]) -> wgpu::TextureView {
    use wgpu::util::DeviceExt;
    let bytes: Vec<u8> = rgba.iter().flat_map(|px| px.iter().flat_map(|v| f16_bits(*v).to_le_bytes())).collect();
    device
        .create_texture_with_data(
            queue,
            &wgpu::TextureDescriptor {
                label: Some("radiance test input"),
                size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba16Float,
                usage: wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            },
            wgpu::util::TextureDataOrder::LayerMajor,
            &bytes,
        )
        .create_view(&Default::default())
}

fn output(device: &wgpu::Device, w: u32, h: u32) -> wgpu::Texture {
    device.create_texture(&wgpu::TextureDescriptor {
        label: Some("radiance test output"),
        size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba16Float,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    })
}

/// An rgba16f texture read back as rows of rgba f32 (top-down).
fn read(device: &wgpu::Device, queue: &wgpu::Queue, texture: &wgpu::Texture) -> Vec<[f32; 4]> {
    let (w, h) = (texture.width(), texture.height());
    let row = (w * 8).div_ceil(256) * 256;
    let buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: None,
        size: u64::from(row * h),
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let mut encoder = device.create_command_encoder(&Default::default());
    encoder.copy_texture_to_buffer(
        texture.as_image_copy(),
        wgpu::TexelCopyBufferInfo {
            buffer: &buffer,
            layout: wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(row), rows_per_image: None },
        },
        texture.size(),
    );
    queue.submit([encoder.finish()]);
    buffer.slice(..).map_async(wgpu::MapMode::Read, |_| {});
    device.poll(wgpu::PollType::wait_indefinitely()).unwrap();
    let data = buffer.slice(..).get_mapped_range().unwrap();
    let mut out = Vec::with_capacity((w * h) as usize);
    for y in 0..h {
        let line = &data[(y * row) as usize..];
        for x in 0..w as usize {
            let px = |c: usize| f16_value(u16::from_le_bytes([line[x * 8 + c * 2], line[x * 8 + c * 2 + 1]]));
            out.push([px(0), px(1), px(2), px(3)]);
        }
    }
    out
}

struct Scene {
    w: u32,
    h: u32,
    emissive: Vec<[f32; 4]>,
    occluders: Vec<[f32; 4]>,
    surface: Vec<[f32; 4]>,
}

fn run(device: &wgpu::Device, queue: &wgpu::Queue, scene: &Scene, params: &RadianceParams) -> (Vec<[f32; 4]>, RadianceCascades) {
    let (w, h) = (scene.w, scene.h);
    let emissive = upload(device, queue, w, h, &scene.emissive);
    let occluders = upload(device, queue, w, h, &scene.occluders);
    let surface = upload(device, queue, w, h, &scene.surface);
    let out = output(device, w, h);
    let out_view = out.create_view(&Default::default());
    let mut rc = RadianceCascades::new(device);
    let mut encoder = device.create_command_encoder(&Default::default());
    rc.encode(device, queue, &mut encoder, &RadianceInputs {
        emissive: &emissive,
        occluders: &occluders,
        surface: &surface,
        output: &out_view,
        output_format: wgpu::TextureFormat::Rgba16Float,
        size: (w, h),
    }, params);
    queue.submit([encoder.finish()]);
    (read(device, queue, &out), rc)
}

#[test]
fn a_graphs_radiance_block_names_four_textures() {
    let graph = serde_json::json!({ "radiance": {
        "emissive": "glow", "occluders": "mask", "surface": "facade", "output": "lit", "intensity": 2.0,
    }});
    let job = RadianceJob::parse(&graph).unwrap().unwrap();
    assert_eq!((job.emissive.as_str(), job.output.as_str()), ("glow", "lit"));
    assert_eq!(job.params.intensity, 2.0);
    assert_eq!(job.params.scale, RadianceParams::default().scale);
    assert!(RadianceJob::parse(&serde_json::json!({})).unwrap().is_none());
    assert!(RadianceJob::parse(&serde_json::json!({ "radiance": { "emissive": "glow" } })).is_err());
}

#[test]
fn cascade_count_and_intervals_tile_the_ray() {
    assert_eq!(cascade_count(960, 540), 6);
    assert_eq!(cascade_count(1920, 1080), 7);
    for c in 0..6 {
        assert_eq!(interval(c).1, interval(c + 1).0);
    }
}

/// A small disc emitter in an empty white room: the light through every ring
/// around it stays the same (2D flux: ring length × fluence ≈ 2·R·L), with
/// no NaNs and nothing negative.
#[test]
fn merged_cascades_conserve_a_known_emitters_flux() {
    let Some((device, queue)) = device() else {
        eprintln!("no GPU adapter; skipped");
        return;
    };
    let (w, h) = (256u32, 256u32);
    let (cx, cy, radius, radiance) = (128.0f32, 128.0f32, 4.0f32, 4.0f32);
    let mut emissive = vec![[0.0; 4]; (w * h) as usize];
    for y in 0..h {
        for x in 0..w {
            let d = ((x as f32 + 0.5 - cx).powi(2) + (y as f32 + 0.5 - cy).powi(2)).sqrt();
            if d < radius {
                emissive[(y * w + x) as usize] = [radiance, radiance, radiance, 1.0];
            }
        }
    }
    let scene = Scene {
        w,
        h,
        emissive,
        occluders: vec![[0.0; 4]; (w * h) as usize],
        surface: vec![[1.0, 1.0, 1.0, 1.0]; (w * h) as usize],
    };
    let params = RadianceParams { scale: 1.0, ambient: 0.0, emissive_gain: 0.0, ..Default::default() };
    let (_, rc) = run(&device, &queue, &scene, &params);
    let gi = rc.sized.as_ref().unwrap().gi.texture().clone();
    let gi = read(&device, &queue, &gi);
    assert!(gi.iter().all(|px| px.iter().all(|v| v.is_finite() && *v >= 0.0)), "NaN or negative light");
    let pixels = std::f32::consts::PI * radius * radius;
    let _ = pixels;
    let expected = 2.0 * radius * radiance;
    for ring in [12.0f32, 24.0, 48.0, 96.0] {
        let mut sum = 0.0;
        let steps = 720;
        for k in 0..steps {
            let a = k as f32 / steps as f32 * std::f32::consts::TAU;
            let (x, y) = ((cx + a.cos() * ring) as u32, (cy + a.sin() * ring) as u32);
            sum += gi[(y * w + x) as usize][0];
        }
        let flux = sum / steps as f32 * std::f32::consts::TAU * ring;
        let ratio = flux / expected;
        eprintln!("ring {ring}: flux {flux:.2} expected {expected:.2} ratio {ratio:.3}");
        assert!((0.7..1.3).contains(&ratio), "ring {ring}: flux ratio {ratio}");
    }
}

// ---- Stills: a stone facade with columns and windows, lit by neon. ----

fn hash(x: u32, y: u32, seed: u32) -> f32 {
    let mut h = x.wrapping_mul(374_761_393) ^ y.wrapping_mul(668_265_263) ^ seed.wrapping_mul(2_246_822_519);
    h = (h ^ (h >> 13)).wrapping_mul(1_274_126_177);
    ((h ^ (h >> 16)) & 0xffff) as f32 / 65535.0
}

fn value_noise(x: f32, y: f32, seed: u32) -> f32 {
    let (xi, yi) = (x.floor(), y.floor());
    let (fx, fy) = (x - xi, y - yi);
    let (sx, sy) = (fx * fx * (3.0 - 2.0 * fx), fy * fy * (3.0 - 2.0 * fy));
    let (xi, yi) = (xi as i32 as u32, yi as i32 as u32);
    let a = hash(xi, yi, seed) + (hash(xi + 1, yi, seed) - hash(xi, yi, seed)) * sx;
    let b = hash(xi, yi + 1, seed) + (hash(xi + 1, yi + 1, seed) - hash(xi, yi + 1, seed)) * sx;
    a + (b - a) * sy
}

fn fbm(x: f32, y: f32, seed: u32) -> f32 {
    (0..4).map(|o| value_noise(x * 2f32.powi(o), y * 2f32.powi(o), seed + o as u32) / 2f32.powi(o)).sum::<f32>() / 1.875
}

const COLUMNS: [f32; 4] = [300.0, 760.0, 1160.0, 1620.0];

fn facade(w: u32, h: u32) -> (Vec<[f32; 4]>, Vec<[f32; 4]>) {
    let mut surface = vec![[0.0; 4]; (w * h) as usize];
    let mut occ = vec![[0.0; 4]; (w * h) as usize];
    let windows: Vec<(f32, f32, f32, f32)> = [(530.0, 0), (960.0, 0), (1390.0, 0)]
        .iter()
        .flat_map(|&(cx, _)| [(cx - 95.0, 230.0, cx + 95.0, 480.0), (cx - 95.0, 590.0, cx + 95.0, 840.0)])
        .collect();
    for y in 0..h {
        for x in 0..w {
            let (fx, fy) = (x as f32 + 0.5, y as f32 + 0.5);
            let i = (y * w + x) as usize;
            // Ashlar: 54 px courses, 170 px blocks, staggered.
            let course = (fy / 54.0).floor();
            let bx = fx + if course as i32 % 2 == 0 { 0.0 } else { 85.0 };
            let (jx, jy) = (bx % 170.0, fy % 54.0);
            let joint = jx.min(170.0 - jx).min(jy.min(54.0 - jy));
            let mortar = (joint / 1.6).clamp(0.0, 1.0);
            let block = hash((bx / 170.0) as u32, course as u32, 7) - 0.5;
            let grain = fbm(fx / 9.0, fy / 9.0, 3) - 0.5;
            let stain = fbm(fx / 260.0, fy / 140.0, 11) - 0.5;
            let tone = 1.0 + block * 0.10 + grain * 0.12 + stain * 0.18;
            let mut c = [0.62 * tone, 0.57 * tone, 0.50 * tone];
            c = c.map(|v| v * (0.72 + 0.28 * mortar));
            // Plinth and cornice bands.
            if fy > 960.0 || (60.0..110.0).contains(&fy) {
                let t = 0.85 + grain * 0.1;
                c = [0.48 * t, 0.45 * t, 0.41 * t];
                if (fy - 960.0).abs() < 3.0 || (fy - 110.0).abs() < 3.0 {
                    c = c.map(|v| v * 0.6);
                }
            }
            let mut solid = false;
            // Windows: frame and glazing bars are stone; the glass is dark.
            for &(x0, y0, x1, y1) in &windows {
                if (x0..x1).contains(&fx) && (y0..y1).contains(&fy) {
                    let edge = (fx - x0).min(x1 - fx).min(fy - y0).min(y1 - fy);
                    let bar = (fx - (x0 + x1) * 0.5).abs() < 4.0 || (fy - (y0 + (y1 - y0) * 0.38)).abs() < 4.0;
                    // Frames and glazing bars stand proud; the glass does not.
                    solid = edge < 14.0 || bar;
                    if solid {
                        c = [0.70, 0.67, 0.61].map(|v| v * (0.95 + grain * 0.1));
                    } else {
                        let sky = (fy - y0) / (y1 - y0);
                        c = [0.035 + 0.02 * sky, 0.045 + 0.02 * sky, 0.06 + 0.03 * sky];
                    }
                }
                // Sill and lintel.
                if (x0 - 18.0..x1 + 18.0).contains(&fx) && ((y1..y1 + 16.0).contains(&fy) || (y0 - 22.0..y0).contains(&fy)) {
                    solid = true;
                    c = [0.66, 0.62, 0.56].map(|v| v * (0.95 + grain * 0.1));
                }
            }
            // Columns: shaft with fluting, capital and base.
            for &cx in &COLUMNS {
                let dx = fx - cx;
                let half = if (150.0..190.0).contains(&fy) || (930.0..960.0).contains(&fy) {
                    68.0
                } else if (190.0..205.0).contains(&fy) || (915.0..930.0).contains(&fy) {
                    56.0
                } else if (205.0..915.0).contains(&fy) {
                    44.0 - (fy - 205.0) / 710.0 * -3.0
                } else {
                    0.0
                };
                if dx.abs() < half {
                    solid = true;
                    let u = dx / half;
                    let round = (1.0 - u * u).max(0.0).sqrt();
                    let flute = if (205.0..915.0).contains(&fy) { 0.88 + 0.12 * ((u * 9.0 * std::f32::consts::PI).cos() * 0.5 + 0.5) } else { 1.0 };
                    let t = (0.78 + 0.22 * round) * flute * (0.96 + grain * 0.08);
                    c = [0.74 * t, 0.70 * t, 0.64 * t];
                }
            }
            surface[i] = [c[0], c[1], c[2], 1.0];
            if solid {
                occ[i] = [1.0, 1.0, 1.0, 1.0];
            }
        }
    }
    (surface, occ)
}

/// Antialiased neon tube along a polyline: a hot core with a thin falloff.
fn stroke(emissive: &mut [[f32; 4]], w: u32, h: u32, points: &[(f32, f32)], color: [f32; 3], width: f32) {
    for seg in points.windows(2) {
        let ((ax, ay), (bx, by)) = (seg[0], seg[1]);
        let pad = width + 3.0;
        let (x0, x1) = ((ax.min(bx) - pad).max(0.0) as u32, ((ax.max(bx) + pad) as u32).min(w - 1));
        let (y0, y1) = ((ay.min(by) - pad).max(0.0) as u32, ((ay.max(by) + pad) as u32).min(h - 1));
        let (vx, vy) = (bx - ax, by - ay);
        let len2 = (vx * vx + vy * vy).max(1e-6);
        for y in y0..=y1 {
            for x in x0..=x1 {
                let (px, py) = (x as f32 + 0.5 - ax, y as f32 + 0.5 - ay);
                let t = ((px * vx + py * vy) / len2).clamp(0.0, 1.0);
                let d = ((px - vx * t).powi(2) + (py - vy * t).powi(2)).sqrt();
                let cover = (width * 0.5 - d + 0.5).clamp(0.0, 1.0);
                let core = (1.0 - d / (width * 0.5)).clamp(0.0, 1.0);
                let k = cover * (0.75 + 1.25 * core);
                let px = &mut emissive[(y * w + x) as usize];
                for c in 0..3 {
                    px[c] = px[c].max(color[c] * k);
                }
                px[3] = px[3].max(cover);
            }
        }
    }
}

fn curve(f: impl Fn(f32) -> (f32, f32), n: usize) -> Vec<(f32, f32)> {
    (0..=n).map(|i| f(i as f32 / n as f32)).collect()
}

fn tonemap(rgb: [f32; 4], exposure: f32) -> [u8; 3] {
    let aces = |x: f32| {
        let x = x * exposure;
        ((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14)).clamp(0.0, 1.0)
    };
    let srgb = |v: f32| if v <= 0.003_130_8 { v * 12.92 } else { 1.055 * v.powf(1.0 / 2.4) - 0.055 };
    [0, 1, 2].map(|c| (srgb(aces(rgb[c])) * 255.0 + 0.5) as u8)
}

fn save(path: &std::path::Path, w: u32, h: u32, pixels: &[[f32; 4]], exposure: f32) {
    let bytes: Vec<u8> = pixels.iter().flat_map(|px| tonemap(*px, exposure)).collect();
    image::save_buffer(path, &bytes, w, h, image::ColorType::Rgb8).unwrap();
}

fn stills_scenes(w: u32, h: u32) -> Vec<(&'static str, Scene, RadianceParams)> {
    let (surface, occluders) = facade(w, h);
    let cyan = [0.25, 2.6, 6.0];
    let magenta = [6.0, 0.35, 3.2];
    let amber = [5.0, 1.8, 0.25];
    let mut one = vec![[0.0; 4]; (w * h) as usize];
    stroke(&mut one, w, h, &curve(|t| (120.0 + t * 1680.0, 540.0 + 70.0 * (t * 9.0).sin() - 40.0 * (t * 3.1).cos()), 600), cyan, 5.0);
    let mut two = vec![[0.0; 4]; (w * h) as usize];
    stroke(&mut two, w, h, &curve(|t| {
        let a = t * std::f32::consts::TAU * 2.6;
        (560.0 + t * 760.0 + 90.0 * a.cos(), 535.0 + 55.0 * a.sin())
    }, 900), magenta, 5.0);
    stroke(&mut two, w, h, &curve(|t| (40.0 + t * 1840.0, 905.0 + 6.0 * (t * 23.0).sin()), 400), amber, 4.0);
    let params = RadianceParams { intensity: 2.2, ambient: 0.012, falloff: 420.0, ..Default::default() };
    vec![
        ("radiance-facade-cyan", Scene { w, h, emissive: one, occluders: occluders.clone(), surface: surface.clone() }, params),
        ("radiance-facade-magenta-amber", Scene { w, h, emissive: two, occluders, surface }, params),
    ]
}

/// `GA_RADIANCE_STILLS=<dir> cargo test radiance_stills -- --ignored`
#[test]
#[ignore]
fn radiance_stills() {
    let Ok(dir) = std::env::var("GA_RADIANCE_STILLS") else { return };
    let (device, queue) = device().expect("GPU");
    let (w, h) = (1920, 1080);
    for (name, scene, params) in stills_scenes(w, h) {
        let (out, rc) = run(&device, &queue, &scene, &params);
        assert!(out.iter().all(|px| px.iter().all(|v| v.is_finite())));
        save(&std::path::Path::new(&dir).join(format!("{name}.png")), w, h, &out, 1.0);
        let gi = read(&device, &queue, rc.gi_view().unwrap().texture());
        let (gw, gh) = (rc.sized.as_ref().unwrap().gw, rc.sized.as_ref().unwrap().gh);
        save(&std::path::Path::new(&dir).join(format!("{name}-gi.png")), gw, gh, &gi, 1.0);
    }
}

/// GPU time at 1080p through `pass_timing` (timestamp queries).
/// `cargo test radiance_gpu_time -- --ignored --nocapture`
#[test]
#[ignore]
fn radiance_gpu_time_1080p() {
    // SAFETY: set before anything reads it; this test owns its thread's timer.
    unsafe { std::env::set_var("GA_CORE_PASS_TIMING", "1") };
    let (device, queue) = device().expect("GPU");
    assert!(device.features().contains(wgpu::Features::TIMESTAMP_QUERY), "no timestamp queries");
    crate::pass_timing::init(&device, &queue);
    if crate::pass_timing::report().is_none() {
        eprintln!("pass timing was read before this test switched it on: run it on its own");
        return;
    }
    let (w, h) = (1920, 1080);
    let (_, scene, params) = stills_scenes(w, h).remove(1);
    let emissive = upload(&device, &queue, w, h, &scene.emissive);
    let occluders = upload(&device, &queue, w, h, &scene.occluders);
    let surface = upload(&device, &queue, w, h, &scene.surface);
    let out = output(&device, w, h);
    let out_view = out.create_view(&Default::default());
    let mut rc = RadianceCascades::new(&device);
    let mut wall = std::time::Duration::ZERO;
    let mut warm = crate::pass_timing::PassTimingReport { frames: 0, total_ms: 0.0, passes: Default::default() };
    for frame in 0..140 {
        let start = std::time::Instant::now();
        crate::pass_timing::begin_frame(true);
        let mut encoder = device.create_command_encoder(&Default::default());
        rc.encode(&device, &queue, &mut encoder, &RadianceInputs {
            emissive: &emissive,
            occluders: &occluders,
            surface: &surface,
            output: &out_view,
            output_format: wgpu::TextureFormat::Rgba16Float,
            size: (w, h),
        }, &params);
        crate::pass_timing::resolve(&mut encoder);
        queue.submit([encoder.finish()]);
        crate::pass_timing::after_submit();
        device.poll(wgpu::PollType::wait_indefinitely()).unwrap();
        if frame >= 20 {
            wall += start.elapsed();
        }
        if frame == 19 {
            crate::pass_timing::begin_frame(true);
            warm = crate::pass_timing::report().unwrap();
        }
    }
    crate::pass_timing::begin_frame(true);
    let full = crate::pass_timing::report().unwrap();
    // The composite alone: on tiled GPUs a render pass's timestamps
    // straddle the compute before it, so it is timed in frames of its own.
    for _ in 0..60 {
        crate::pass_timing::begin_frame(true);
        let mut encoder = device.create_command_encoder(&Default::default());
        rc.encode_composite(&device, &mut encoder, &RadianceInputs {
            emissive: &emissive,
            occluders: &occluders,
            surface: &surface,
            output: &out_view,
            output_format: wgpu::TextureFormat::Rgba16Float,
            size: (w, h),
        });
        crate::pass_timing::resolve(&mut encoder);
        queue.submit([encoder.finish()]);
        crate::pass_timing::after_submit();
        device.poll(wgpu::PollType::wait_indefinitely()).unwrap();
    }
    crate::pass_timing::begin_frame(true);
    let last = crate::pass_timing::report().unwrap();
    let avg = |from: &crate::pass_timing::PassTimingReport, to: &crate::pass_timing::PassTimingReport, name: &str| {
        let (a, b) = (from.passes.get(name).copied().unwrap_or_default(), to.passes[name]);
        (b.0 - a.0) / (b.1 - a.1).max(1) as f64
    };
    let mut names: Vec<_> = full.passes.keys().cloned().collect();
    names.sort();
    let mut total = 0.0;
    for name in names {
        let ms = if name == "radiance-composite" { avg(&full, &last, &name) } else { avg(&warm, &full, &name) };
        total += ms;
        eprintln!("  {name}: {ms:.3} ms");
    }
    eprintln!("wall per frame (submit to idle): {:.3} ms", wall.as_secs_f64() * 1000.0 / 120.0);
    eprintln!("radiance 1080p: {total:.3} ms GPU");
    assert!(total < 2.5, "over budget");
}
