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
    let params = RadianceParams { scale: 1.0, ambient: 0.0, emissive_gain: 0.0, light_height: 0.0, ..Default::default() };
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

// ---- Stills: a classical stone facade at night, lit only by neon. ----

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
/// Window bays: centre and half width (outer bays narrower).
const BAYS: [(f32, f32); 5] = [(128.0, 56.0), (530.0, 92.0), (960.0, 92.0), (1390.0, 92.0), (1792.0, 56.0)];

fn smooth(e0: f32, e1: f32, x: f32) -> f32 {
    let t = ((x - e0) / (e1 - e0)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// Albedo and height off the wall plane (px; negative: recessed) of one
/// pixel of the facade. Later features overwrite earlier ones.
fn facade_texel(fx: f32, fy: f32) -> ([f32; 3], f32) {
    let grain = fbm(fx / 7.0, fy / 7.0, 3) - 0.5;
    let stain = fbm(fx / 230.0, fy / 120.0, 11) - 0.5;
    let stone = |base: f32, tint: [f32; 3]| tint.map(|t| t * base * (1.0 + grain * 0.12 + stain * 0.16));
    let warm = [1.0, 0.93, 0.82];
    let pale = [1.0, 0.96, 0.89];
    // Night sky above the roofline: open, black.
    if fy < 46.0 {
        return ([0.004, 0.005, 0.008], -60.0);
    }
    // Ashlar wall: 54 px courses, 170 px blocks, staggered, fine joints.
    let course = (fy / 54.0).floor();
    let bx = fx + if course as i32 % 2 == 0 { 0.0 } else { 85.0 };
    let (jx, jy) = (bx.rem_euclid(170.0), fy.rem_euclid(54.0));
    let joint = jx.min(170.0 - jx).min(jy.min(54.0 - jy));
    let block = hash((bx / 170.0) as u32, course as u32, 7) - 0.5;
    let mut c = stone(0.60 * (1.0 + block * 0.10), warm).map(|v| v * (0.70 + 0.30 * smooth(0.0, 1.8, joint)));
    // Ashlar relief: a little tooling texture, joints set back.
    let mut hgt = grain * 0.9 + block * 0.8 - 2.5 * (1.0 - smooth(0.0, 2.5, joint));
    // Grime: darker toward the ground and under the cornice.
    let grime = 1.0 - 0.18 * smooth(500.0, 1080.0, fy) - 0.12 * (1.0 - smooth(150.0, 260.0, fy));
    c = c.map(|v| v * grime);

    // Cornice: crown, fillet, corona, drip, dentils, bed moulding, frieze.
    if (46.0..150.0).contains(&fy) {
        let (base, h) = match fy {
            y if y < 60.0 => (0.66 - (y - 46.0) * 0.008, 30.0 + (y - 46.0) * 0.4),
            y if y < 66.0 => (0.40, 28.0),
            y if y < 84.0 => (0.64 - (y - 66.0) * 0.004, 34.0),
            y if y < 90.0 => (0.18, 20.0),
            y if y < 112.0 => {
                if fx.rem_euclid(26.0) < 15.0 { (0.66 - (y - 90.0) * 0.004, 22.0) } else { (0.20, 12.0) }
            }
            y if y < 124.0 => (0.62 * (0.8 + 0.2 * ((y - 112.0) / 12.0 * 3.14).sin()), 8.0 + 6.0 * ((y - 112.0) / 12.0 * 3.14).sin()),
            _ => (0.58, 1.0),
        };
        c = stone(base, pale);
        hgt = h + grain;
    }
    // String course over the ground floor.
    if (860.0..884.0).contains(&fy) {
        c = stone(0.60 - (fy - 860.0) * 0.008, pale);
        hgt = 12.0 - (fy - 872.0).abs() * 0.25;
    }
    // Rusticated ground floor: deep V channels.
    if fy >= 884.0 {
        let course = ((fy - 884.0) / 49.0).floor();
        let bx = fx + if course as i32 % 2 == 0 { 0.0 } else { 98.0 };
        let (jx, jy) = (bx.rem_euclid(196.0), (fy - 884.0).rem_euclid(49.0));
        let channel = jx.min(196.0 - jx).min(jy.min(49.0 - jy));
        let tint = 1.0 + (hash((bx / 196.0) as u32, course as u32, 9) - 0.5) * 0.12;
        c = stone(0.50 * tint, warm).map(|v| v * (0.35 + 0.65 * smooth(0.0, 6.0, channel)) * grime);
        hgt = 3.0 * (grain + 0.5) - 7.0 * (1.0 - smooth(0.0, 6.0, channel));
    }
    // Arched doorways in the three middle bays.
    for &(cx, _) in &BAYS[1..4] {
        let spring = 968.0;
        let (dx, dy) = (fx - cx, fy - spring);
        let r = if dy < 0.0 { (dx * dx + dy * dy).sqrt() } else { dx.abs() };
        if fy > 860.0 && r < 104.0 && fy >= 884.0 {
            c = [0.02, 0.022, 0.026];
            hgt = -40.0;
        } else if fy >= 884.0 && r < 124.0 {
            // Voussoirs (radial joints) round the arch, a keystone on top.
            let a = dy.atan2(dx);
            let joints = if dy < 0.0 { ((a * 9.0 / 3.14159).rem_euclid(1.0) - 0.5).abs() * 2.0 } else { 1.0 };
            c = stone(0.62, pale).map(|v| v * (0.6 + 0.4 * smooth(0.0, 0.15, joints)));
            hgt = 5.0 - 2.5 * (1.0 - smooth(0.0, 0.15, joints)) + grain;
        }
        if (fx - cx).abs() < 16.0 && (836.0..870.0).contains(&fy) {
            c = stone(0.68, pale);
            hgt = 10.0;
        }
    }
    // Windows: architrave, reveal, glass, glazing bars, sill; pediments
    // over the upper middle windows, hoods on consoles over the lower.
    for (row, (y0, y1)) in [(250.0f32, 480.0f32), (590.0, 800.0)].into_iter().enumerate() {
        for &(cx, hw) in &BAYS {
            let (x0, x1) = (cx - hw, cx + hw);
            let inside = (x0..x1).contains(&fx) && (y0..y1).contains(&fy);
            if inside {
                let edge = (fx - x0).min(x1 - fx).min(fy - y0).min(y1 - fy);
                if edge < 12.0 {
                    c = stone(0.68, pale).map(|v| v * (0.85 + 0.15 * smooth(0.0, 4.0, edge)));
                    hgt = 3.0 + 4.0 * smooth(0.0, 4.0, edge) - 3.0 * smooth(8.0, 12.0, edge);
                } else if edge < 22.0 {
                    // Reveal: the wall's depth, darker toward the glass.
                    c = stone(0.42 - (edge - 12.0) * 0.022, warm);
                    hgt = -(edge - 12.0) * 1.4;
                } else {
                    let (gx0, gx1, gy0, gy1) = (x0 + 22.0, x1 - 22.0, y0 + 22.0, y1 - 22.0);
                    let u = (fx - gx0) / (gx1 - gx0);
                    let v = (fy - gy0) / (gy1 - gy0);
                    let bar = (u - 0.5).abs() * (gx1 - gx0) < 3.0
                        || [1.0 / 3.0, 0.5, 2.0 / 3.0].iter().any(|&b| (v - b).abs() * (gy1 - gy0) < if b == 0.5 { 4.5 } else { 2.5 });
                    if bar {
                        c = [0.30, 0.29, 0.27];
                        hgt = -10.0;
                    } else {
                        let pane = hash((u * 2.0) as u32 + cx as u32, (v * 6.0) as u32 + row as u32 * 9, 5);
                        let g = 0.13 + 0.05 * pane + 0.03 * v;
                        c = [g * 0.8, g * 0.9, g * 1.15];
                        hgt = -14.0;
                    }
                }
            }
            // Sill with a drip shadow and grime streaks below it.
            if (x0 - 20.0..x1 + 20.0).contains(&fx) {
                if (y1..y1 + 14.0).contains(&fy) {
                    c = stone(0.66 - (fy - y1) * 0.012, pale);
                    hgt = 12.0 - (fy - y1) * 0.3;
                } else if (y1 + 14.0..y1 + 90.0).contains(&fy) && (x0..x1).contains(&fx) {
                    let streak = fbm(fx / 3.0, fy / 60.0, 21);
                    let k = 1.0 - 0.3 * smooth(0.45, 0.8, streak) * (1.0 - (fy - y1 - 14.0) / 76.0);
                    c = c.map(|v| v * k);
                }
            }
            let middle = hw > 80.0;
            if row == 0 && middle {
                // Triangular pediment: raking cornices and the base cornice.
                let (base_y, apex_y, half) = (236.0, 182.0, hw + 26.0);
                let rise = (base_y - fy) / (base_y - apex_y);
                let span = half * (1.0 - rise);
                if (apex_y..base_y + 12.0).contains(&fy) && (fx - cx).abs() < half {
                    if fy >= base_y {
                        c = stone(0.66 - (fy - base_y) * 0.01, pale);
                        hgt = 12.0;
                    } else if (fx - cx).abs() < span {
                        let from_edge = (span - (fx - cx).abs()) * (base_y - apex_y) / half;
                        if from_edge < 11.0 {
                            c = stone(0.67, pale);
                            hgt = 9.0 + 2.0 * smooth(0.0, 5.0, from_edge);
                        } else {
                            c = stone(0.56, warm);
                            hgt = 1.0 + grain;
                        }
                    }
                }
            } else if row == 0 {
                if (228.0..240.0).contains(&fy) && (fx - cx).abs() < hw + 16.0 {
                    c = stone(0.66, pale);
                    hgt = 12.0;
                }
            } else if (fx - cx).abs() < hw + 22.0 {
                if (560.0..578.0).contains(&fy) {
                    c = stone(0.66 - (fy - 560.0) * 0.008, pale);
                    hgt = 14.0 - (fy - 560.0) * 0.2;
                } else if (578.0..592.0).contains(&fy) && (fx - cx).abs() > hw + 6.0 {
                    c = stone(0.62, pale);
                    hgt = 9.0;
                }
            }
        }
    }
    // Giant-order columns: capital, fluted shaft with entasis, base; piers
    // carry them through the ground floor.
    for &cx in &COLUMNS {
        let dx = fx - cx;
        let (half, fluted, round) = match fy {
            y if (150.0..164.0).contains(&y) => (72.0, false, false),
            y if (164.0..182.0).contains(&y) => (62.0 - (y - 164.0) * 0.6, false, true),
            y if (182.0..196.0).contains(&y) => (49.0, false, true),
            y if (196.0..826.0).contains(&y) => (46.0 - 4.0 * ((y - 196.0) / 630.0).powi(2), true, true),
            y if (826.0..842.0).contains(&y) => (56.0 - (y - 834.0).abs() * 0.5, false, true),
            y if (842.0..860.0).contains(&y) => (62.0, false, false),
            y if y >= 884.0 => (66.0, false, false),
            _ => (0.0, false, false),
        };
        if dx.abs() < half {
            let u = dx / half;
            let shade = if round { 0.72 + 0.28 * (1.0 - u * u).max(0.0).sqrt() } else { 0.95 };
            let flute = if fluted { 0.86 + 0.14 * ((u * 10.0 * std::f32::consts::PI).cos() * 0.5 + 0.5) } else { 1.0 };
            let base = if fy >= 884.0 { 0.52 } else { 0.70 };
            c = stone(base * shade * flute, pale).map(|v| v * grime.max(0.85));
            // Half-round shaft (pilasters through the ground floor), flutes
            // cut into it.
            let body = if round { 5.0 + 15.0 * (1.0 - u * u).max(0.0).sqrt() } else if fy >= 884.0 { 9.0 } else { 18.0 };
            let cut = if fluted { 1.8 * ((u * 10.0 * std::f32::consts::PI).cos() * 0.5 - 0.5) } else { 0.0 };
            hgt = body + cut + grain * 0.6;
        }
    }
    (c, hgt)
}

fn facade(w: u32, h: u32) -> (Vec<[f32; 4]>, Vec<[f32; 4]>) {
    let mut surface = vec![[0.0; 4]; (w * h) as usize];
    let mut solid = vec![0.0f32; (w * h) as usize];
    let mut heights = vec![0.0f32; (w * h) as usize];
    for y in 0..h {
        for x in 0..w {
            let (c, hgt) = facade_texel(x as f32 + 0.5, y as f32 + 0.5);
            let i = (y * w + x) as usize;
            surface[i] = [c[0], c[1], c[2], 1.0];
            heights[i] = hgt;
            solid[i] = if hgt > 4.0 { 1.0 } else { 0.0 };
        }
    }
    // Contact shadow: open wall darkens beside what stands proud of it.
    let blur = |src: &[f32], horizontal: bool| {
        let r = 9i32;
        let mut out = vec![0.0f32; src.len()];
        for y in 0..h as i32 {
            for x in 0..w as i32 {
                let mut acc = 0.0;
                for k in -r..=r {
                    let (sx, sy) = if horizontal { ((x + k).clamp(0, w as i32 - 1), y) } else { (x, (y + k).clamp(0, h as i32 - 1)) };
                    acc += src[(sy * w as i32 + sx) as usize];
                }
                out[(y * w as i32 + x) as usize] = acc / (2 * r + 1) as f32;
            }
        }
        out
    };
    let near = blur(&blur(&solid, true), false);
    for i in 0..surface.len() {
        if solid[i] == 0.0 {
            let k = 1.0 - 0.5 * near[i];
            for ch in 0..3 {
                surface[i][ch] *= k;
            }
        }
    }
    // Height map, px off the wall (the stills set `depth` 1).
    let occluders = heights.iter().map(|&h| [h, h, h, 1.0]).collect();
    (surface, occluders)
}

/// A neon tube along a polyline: a hot, whiter core in the coloured glass.
/// (No halo: glow around a light is the optics' job, and a dim emitting
/// skirt would read as an opaque shell round the tube.)
fn stroke(emissive: &mut [[f32; 4]], w: u32, h: u32, points: &[(f32, f32)], color: [f32; 3], width: f32) {
    for seg in points.windows(2) {
        let ((ax, ay), (bx, by)) = (seg[0], seg[1]);
        let pad = width + 2.0;
        let (x0, x1) = ((ax.min(bx) - pad).max(0.0) as u32, ((ax.max(bx) + pad) as u32).min(w - 1));
        let (y0, y1) = ((ay.min(by) - pad).max(0.0) as u32, ((ay.max(by) + pad) as u32).min(h - 1));
        let (vx, vy) = (bx - ax, by - ay);
        let len2 = (vx * vx + vy * vy).max(1e-6);
        for y in y0..=y1 {
            for x in x0..=x1 {
                // 4×4 supersampled: the tube's edge and hot core without steps.
                let top = color.iter().cloned().fold(0.0, f32::max);
                let (mut rgb, mut cover) = ([0.0f32; 3], 0.0f32);
                for k in 0..16 {
                    let (sx, sy) = ((k % 4) as f32 * 0.25 + 0.125, (k / 4) as f32 * 0.25 + 0.125);
                    let (px, py) = (x as f32 + sx - ax, y as f32 + sy - ay);
                    let t = ((px * vx + py * vy) / len2).clamp(0.0, 1.0);
                    let d = ((px - vx * t).powi(2) + (py - vy * t).powi(2)).sqrt();
                    if d > width * 0.5 {
                        continue;
                    }
                    let core = (1.0 - d / (width * 0.5)).powi(2);
                    for c in 0..3 {
                        rgb[c] += (color[c] + (top - color[c]) * 0.55 * core) * (0.8 + 0.6 * core) / 16.0;
                    }
                    cover += 1.0 / 16.0;
                }
                let px = &mut emissive[(y * w + x) as usize];
                for c in 0..3 {
                    px[c] = px[c].max(rgb[c]);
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

fn glyph(ch: char) -> [&'static str; 7] {
    match ch {
        '0' => [" ### ", "#   #", "#  ##", "# # #", "##  #", "#   #", " ### "],
        '1' => ["  #  ", " ##  ", "  #  ", "  #  ", "  #  ", "  #  ", " ### "],
        '2' => [" ### ", "#   #", "    #", "   # ", "  #  ", " #   ", "#####"],
        '3' => ["#####", "   # ", "  #  ", "   # ", "    #", "#   #", " ### "],
        '4' => ["   # ", "  ## ", " # # ", "#  # ", "#####", "   # ", "   # "],
        '5' => ["#####", "#    ", "#### ", "    #", "    #", "#   #", " ### "],
        '6' => ["  ## ", " #   ", "#    ", "#### ", "#   #", "#   #", " ### "],
        '7' => ["#####", "    #", "   # ", "  #  ", " #   ", " #   ", " #   "],
        '8' => [" ### ", "#   #", "#   #", " ### ", "#   #", "#   #", " ### "],
        '9' => [" ### ", "#   #", "#   #", " ####", "    #", "   # ", " ##  "],
        '.' => ["     ", "     ", "     ", "     ", "     ", " ##  ", " ##  "],
        '-' => ["     ", "     ", "     ", "#####", "     ", "     ", "     "],
        '/' => ["    #", "    #", "   # ", "  #  ", " #   ", "#    ", "#    "],
        'A' => [" ### ", "#   #", "#   #", "#####", "#   #", "#   #", "#   #"],
        'B' => ["#### ", "#   #", "#   #", "#### ", "#   #", "#   #", "#### "],
        'C' => [" ####", "#    ", "#    ", "#    ", "#    ", "#    ", " ####"],
        'D' => ["#### ", "#   #", "#   #", "#   #", "#   #", "#   #", "#### "],
        'E' => ["#####", "#    ", "#    ", "#### ", "#    ", "#    ", "#####"],
        'G' => [" ####", "#    ", "#    ", "#  ##", "#   #", "#   #", " ### "],
        'H' => ["#   #", "#   #", "#   #", "#####", "#   #", "#   #", "#   #"],
        'I' => [" ### ", "  #  ", "  #  ", "  #  ", "  #  ", "  #  ", " ### "],
        'L' => ["#    ", "#    ", "#    ", "#    ", "#    ", "#    ", "#####"],
        'M' => ["#   #", "## ##", "# # #", "# # #", "#   #", "#   #", "#   #"],
        'N' => ["#   #", "##  #", "# # #", "#  ##", "#   #", "#   #", "#   #"],
        'O' => [" ### ", "#   #", "#   #", "#   #", "#   #", "#   #", " ### "],
        'P' => ["#### ", "#   #", "#   #", "#### ", "#    ", "#    ", "#    "],
        'R' => ["#### ", "#   #", "#   #", "#### ", "# #  ", "#  # ", "#   #"],
        'S' => [" ####", "#    ", "#    ", " ### ", "    #", "    #", "#### "],
        'T' => ["#####", "  #  ", "  #  ", "  #  ", "  #  ", "  #  ", "  #  "],
        'U' => ["#   #", "#   #", "#   #", "#   #", "#   #", "#   #", " ### "],
        'V' => ["#   #", "#   #", "#   #", "#   #", "#   #", " # # ", "  #  "],
        'W' => ["#   #", "#   #", "#   #", "# # #", "# # #", "## ##", "#   #"],
        'X' => ["#   #", "#   #", " # # ", "  #  ", " # # ", "#   #", "#   #"],
        _ => ["     "; 7],
    }
}

/// A caption on a dark band, bottom left, in a 5×7 pixel font.
fn caption(rgb: &mut [u8], w: u32, h: u32, text: &str) {
    let scale = 2u32;
    let (x0, y0) = (24u32, h - 24 - 7 * scale - 12);
    let width = text.chars().count() as u32 * 6 * scale + 20;
    for y in y0..(y0 + 7 * scale + 12).min(h) {
        for x in x0..(x0 + width).min(w) {
            let i = ((y * w + x) * 3) as usize;
            for c in 0..3 {
                rgb[i + c] = (rgb[i + c] as f32 * 0.35) as u8;
            }
        }
    }
    for (n, ch) in text.to_ascii_uppercase().chars().enumerate() {
        for (row, bits) in glyph(ch).iter().enumerate() {
            for (col, bit) in bits.chars().enumerate() {
                if bit != '#' {
                    continue;
                }
                for sy in 0..scale {
                    for sx in 0..scale {
                        let x = x0 + 10 + n as u32 * 6 * scale + col as u32 * scale + sx;
                        let y = y0 + 6 + row as u32 * scale + sy;
                        if x < w && y < h {
                            let i = ((y * w + x) * 3) as usize;
                            rgb[i..i + 3].copy_from_slice(&[236, 236, 230]);
                        }
                    }
                }
            }
        }
    }
}

fn save(path: &std::path::Path, w: u32, h: u32, pixels: &[[f32; 4]], exposure: f32, text: Option<&str>) {
    let mut bytes: Vec<u8> = pixels.iter().flat_map(|px| tonemap(*px, exposure)).collect();
    if let Some(text) = text {
        caption(&mut bytes, w, h, text);
    }
    image::save_buffer(path, &bytes, w, h, image::ColorType::Rgb8).unwrap();
}

fn stills_scenes(w: u32, h: u32) -> Vec<(&'static str, Scene, RadianceParams)> {
    let (surface, occluders) = facade(w, h);
    let cyan = [0.2, 2.4, 6.0];
    let magenta = [6.0, 0.3, 3.0];
    let amber = [2.4, 0.8, 0.1];
    let violet = [2.2, 0.5, 6.0];
    let gold = [6.0, 3.6, 1.2];
    let blank = || vec![[0.0f32; 4]; (w * h) as usize];
    let mut one = blank();
    stroke(&mut one, w, h, &curve(|t| (140.0 + t * 1640.0, 528.0 + 62.0 * (t * 9.0).sin() - 30.0 * (t * 3.1).cos()), 700), cyan, 6.0);
    let mut two = blank();
    stroke(&mut two, w, h, &curve(|t| {
        let a = t * std::f32::consts::TAU * 2.6;
        (580.0 + t * 760.0 + 86.0 * a.cos(), 530.0 + 50.0 * a.sin())
    }, 1000), magenta, 6.0);
    stroke(&mut two, w, h, &curve(|t| (40.0 + t * 1840.0, 848.0 + 3.0 * (t * 23.0).sin()), 500), amber, 5.0);
    // Light painting: a gold spiral by the left doorway, a violet gesture
    // climbing across the right-hand columns.
    let mut three = blank();
    stroke(&mut three, w, h, &curve(|t| {
        let a = t * std::f32::consts::TAU * 3.2;
        let r = 14.0 + 70.0 * t;
        (530.0 + r * a.cos(), 700.0 + r * a.sin() * 0.85)
    }, 1200), gold, 5.0);
    stroke(&mut three, w, h, &curve(|t| {
        (1060.0 + t * 820.0, 780.0 - 520.0 * t + 70.0 * (t * 11.0).sin())
    }, 900), violet, 6.0);
    let params = RadianceParams { intensity: 1.1, ambient: 0.002, falloff: 260.0, depth: 1.0, normal_gain: 0.8, ..Default::default() };
    vec![
        ("neon wave", Scene { w, h, emissive: one, occluders: occluders.clone(), surface: surface.clone() }, params),
        ("script and plinth line", Scene { w, h, emissive: two, occluders: occluders.clone(), surface: surface.clone() }, params),
        ("light painting", Scene { w, h, emissive: three, occluders, surface }, params),
    ]
}

/// Average GPU ms per pass over `frames` encodes of the whole effect (the
/// composite timed in frames of its own: on tiled GPUs a render pass's
/// timestamps straddle the compute before it). `None` without timing.
fn gpu_ms(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    rc: &mut RadianceCascades,
    inputs: &RadianceInputs,
    params: &RadianceParams,
) -> Option<std::collections::BTreeMap<String, f64>> {
    use crate::pass_timing as timing;
    timing::report()?;
    let frame = |rc: &mut RadianceCascades, composite_only: bool| {
        timing::begin_frame(true);
        let mut encoder = device.create_command_encoder(&Default::default());
        if composite_only {
            rc.encode_composite(device, &mut encoder, inputs);
        } else {
            rc.encode(device, queue, &mut encoder, inputs, params);
        }
        timing::resolve(&mut encoder);
        queue.submit([encoder.finish()]);
        timing::after_submit();
        device.poll(wgpu::PollType::wait_indefinitely()).unwrap();
    };
    for _ in 0..20 {
        frame(rc, false);
    }
    timing::begin_frame(true);
    let warm = timing::report()?;
    for _ in 0..100 {
        frame(rc, false);
    }
    timing::begin_frame(true);
    let full = timing::report()?;
    for _ in 0..60 {
        frame(rc, true);
    }
    timing::begin_frame(true);
    let last = timing::report()?;
    let avg = |from: &timing::PassTimingReport, to: &timing::PassTimingReport, name: &str| {
        let (a, b) = (from.passes.get(name).copied().unwrap_or_default(), to.passes[name]);
        (b.0 - a.0) / (b.1 - a.1).max(1) as f64
    };
    Some(
        full.passes
            .keys()
            .map(|name| {
                let ms = if name == "radiance-composite" { avg(&full, &last, name) } else { avg(&warm, &full, name) };
                (name.clone(), ms)
            })
            .collect(),
    )
}

/// Switch pass timing on for this thread and return the GPU's name. Must
/// run before anything else reads the timing switch (run the test alone).
fn timed_device() -> (wgpu::Device, wgpu::Queue, String) {
    // SAFETY: set before anything reads it; the test owns its thread's timer.
    unsafe { std::env::set_var("GA_CORE_PASS_TIMING", "1") };
    let instance = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle());
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        force_fallback_adapter: false,
        compatible_surface: None,
        apply_limit_buckets: false,
    }))
    .expect("GPU");
    let name = adapter.get_info().name;
    let required_features = adapter.features() & wgpu::Features::TIMESTAMP_QUERY;
    let (device, queue) =
        pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor { required_features, ..Default::default() })).unwrap();
    crate::pass_timing::init(&device, &queue);
    (device, queue, name)
}

/// `GA_RADIANCE_STILLS=<dir> cargo test radiance_stills -- --ignored`
/// Each still carries the GPU time it took at its size.
#[test]
#[ignore]
fn radiance_stills() {
    let Ok(dir) = std::env::var("GA_RADIANCE_STILLS") else { return };
    let (device, queue, gpu) = timed_device();
    let (w, h) = (1920, 1080);
    for (name, scene, params) in stills_scenes(w, h) {
        let emissive = upload(&device, &queue, w, h, &scene.emissive);
        let occluders = upload(&device, &queue, w, h, &scene.occluders);
        let surface = upload(&device, &queue, w, h, &scene.surface);
        let out = output(&device, w, h);
        let out_view = out.create_view(&Default::default());
        let inputs = RadianceInputs {
            emissive: &emissive,
            occluders: &occluders,
            surface: &surface,
            output: &out_view,
            output_format: wgpu::TextureFormat::Rgba16Float,
            size: (w, h),
        };
        let mut rc = RadianceCascades::new(&device);
        let mut encoder = device.create_command_encoder(&Default::default());
        rc.encode(&device, &queue, &mut encoder, &inputs, &params);
        queue.submit([encoder.finish()]);
        let ms = gpu_ms(&device, &queue, &mut rc, &inputs, &params).map(|passes| passes.values().sum::<f64>());
        let pixels = read(&device, &queue, &out);
        assert!(pixels.iter().all(|px| px.iter().all(|v| v.is_finite())));
        let timing = ms.map_or("GPU TIME N/A".to_string(), |ms| format!("GPU {ms:.2} MS"));
        let text = format!("RADIANCE CASCADES - {name} - {w}X{h} - {timing} - {gpu}");
        eprintln!("{text}");
        let file = name.replace(' ', "-");
        let dir = std::path::Path::new(&dir);
        save(&dir.join(format!("radiance-{file}.png")), w, h, &pixels, 0.7, Some(&text));
        let gi = read(&device, &queue, rc.gi_view().unwrap().texture());
        let sized = rc.sized.as_ref().unwrap();
        save(&dir.join(format!("radiance-{file}-gi.png")), sized.gw, sized.gh, &gi, 1.0, None);
    }
    crate::pass_timing::shutdown();
}

/// GPU time at 1080p through `pass_timing` (timestamp queries), per pass.
/// `cargo test radiance_gpu_time -- --ignored --nocapture` (on its own)
#[test]
#[ignore]
fn radiance_gpu_time_1080p() {
    let (device, queue, gpu) = timed_device();
    if crate::pass_timing::report().is_none() {
        eprintln!("pass timing is off (read before this test switched it on, or no timestamp queries): run it on its own");
        return;
    }
    let (w, h) = (1920, 1080);
    let (_, scene, params) = stills_scenes(w, h).remove(1);
    let emissive = upload(&device, &queue, w, h, &scene.emissive);
    let occluders = upload(&device, &queue, w, h, &scene.occluders);
    let surface = upload(&device, &queue, w, h, &scene.surface);
    let out = output(&device, w, h);
    let out_view = out.create_view(&Default::default());
    let inputs = RadianceInputs {
        emissive: &emissive,
        occluders: &occluders,
        surface: &surface,
        output: &out_view,
        output_format: wgpu::TextureFormat::Rgba16Float,
        size: (w, h),
    };
    let mut rc = RadianceCascades::new(&device);
    let passes = gpu_ms(&device, &queue, &mut rc, &inputs, &params).unwrap();
    for (name, ms) in &passes {
        eprintln!("  {name}: {ms:.3} ms");
    }
    let total: f64 = passes.values().sum();
    eprintln!("radiance {w}x{h} on {gpu}: {total:.3} ms GPU");
    crate::pass_timing::shutdown();
    assert!(total < 2.5, "over budget");
}
