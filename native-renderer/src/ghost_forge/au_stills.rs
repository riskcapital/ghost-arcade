//! AU-3 / AU-4: splats and 3D models in Apparition.
//!
//! `splat_parity` reads the scene the app sends for a splat at an Auto Map
//! projector camera (`splat_parity.json`, written by src/lib/splat/
//! splatForgeParity.test.ts) through the real parser and checks every point
//! lands on the point graph's pixel.
//!
//! `au_stills` (ignored: needs `GA_AU_DIR` with the model the app exported,
//! model3dApparitionExport.test.ts) writes review stills at 1080p with the
//! per-frame GPU cost: a .glb in its own materials, chrome and glass; the
//! splat at the Auto Map camera with its pixel offset from the point graph;
//! and a splat, a model and a Specter passing through each other in one
//! depth buffer.

use serde_json::{json, Value};

use super::camera::{mul, Mat4};
use super::layer::{ForgeLayer, ForgeSceneDesc, Producer};
use super::splat_4d::GaussianCloud;
use super::{caption, read_texture, test_gpu, TestGpu};

const FIXTURE: &str = include_str!("splat_parity.json");

fn mat(v: &Value) -> Mat4 {
    let a: Vec<f32> = v.as_array().unwrap().iter().map(|x| x.as_f64().unwrap() as f32).collect();
    std::array::from_fn(|c| std::array::from_fn(|r| a[c * 4 + r]))
}

fn ndc(m: &Mat4, p: [f32; 3]) -> [f32; 2] {
    let c = [0, 1, 2, 3].map(|r| m[0][r] * p[0] + m[1][r] * p[1] + m[2][r] * p[2] + m[3][r]);
    [c[0] / c[3], c[1] / c[3]]
}

/// The splat producer's model matrix (before its cloud's box fit) and the camera's view-projection.
fn forge_splat(desc: &ForgeSceneDesc, aspect: f32) -> (Mat4, Mat4) {
    let Some(Producer::Splat { transform, fit_box, .. }) = desc.producers.iter().find(|p| matches!(p, Producer::Splat { .. })) else { panic!("no splat") };
    assert!(*fit_box, "the app asks for the point graph's framing");
    (transform.at(0.0), desc.camera.view_projection(aspect))
}

#[test]
fn splat_parity() {
    let fixture: Value = serde_json::from_str(FIXTURE).unwrap();
    let (w, h) = (fixture["width"].as_f64().unwrap() as f32, fixture["height"].as_f64().unwrap() as f32);
    let desc = ForgeSceneDesc::from_params(&fixture["params"]);
    let (model, vp) = forge_splat(&desc, w / h);
    let m = mul(&vp, &model);
    for (p, want) in fixture["points"].as_array().unwrap().iter().zip(fixture["ndc"].as_array().unwrap()) {
        let p: [f32; 3] = std::array::from_fn(|k| p[k].as_f64().unwrap() as f32);
        let got = ndc(&m, p);
        let dx = (got[0] - want[0].as_f64().unwrap() as f32).abs() * w / 2.0;
        let dy = (got[1] - want[1].as_f64().unwrap() as f32).abs() * h / 2.0;
        assert!(dx < 0.02 && dy < 0.02, "{p:?}: {dx:.4} px, {dy:.4} px off the point graph");
    }
}

fn output(gpu: &TestGpu, width: u32, height: u32) -> (wgpu::Texture, wgpu::TextureView) {
    let texture = gpu.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("AU Stills Output"),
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

/// GPU time per frame (timestamps around the layer's whole frame, as the
/// core's `forge-layer` span): best and median of 24 settled frames. Wall
/// time is useless on a shared machine; the GPU's own clock is not.
fn time_frames(gpu: &TestGpu, layer: &mut ForgeLayer, desc: &ForgeSceneDesc, view: &wgpu::TextureView) -> (f64, f64) {
    for f in 0..20 {
        frame(gpu, layer, desc, 1.0 + f as f32 / 60.0, view);
    }
    let set = gpu.device.create_query_set(&wgpu::QuerySetDescriptor { label: Some("AU Timing"), ty: wgpu::QueryType::Timestamp, count: 2 });
    let resolve = gpu.device.create_buffer(&wgpu::BufferDescriptor { label: None, size: 16, usage: wgpu::BufferUsages::QUERY_RESOLVE | wgpu::BufferUsages::COPY_SRC, mapped_at_creation: false });
    let read = gpu.device.create_buffer(&wgpu::BufferDescriptor { label: None, size: 16, usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
    let period = gpu.queue.get_timestamp_period() as f64;
    let mut samples = Vec::new();
    for f in 0..24 {
        let mut encoder = gpu.device.create_command_encoder(&Default::default());
        layer.timing_stamp(&gpu.device, &mut encoder, &set, Some(0), None);
        layer.render(&gpu.device, &gpu.queue, &mut encoder, desc, 2.0 + f as f32 / 60.0, view, None, None);
        layer.timing_stamp(&gpu.device, &mut encoder, &set, None, Some(1));
        encoder.resolve_query_set(&set, 0..2, &resolve, 0);
        encoder.copy_buffer_to_buffer(&resolve, 0, &read, 0, 16);
        gpu.queue.submit([encoder.finish()]);
        let slice = read.slice(..);
        slice.map_async(wgpu::MapMode::Read, |_| {});
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
        let t: Vec<u64> = slice.get_mapped_range().unwrap().chunks(8).map(|c| u64::from_le_bytes(c.try_into().unwrap())).collect();
        read.unmap();
        samples.push(t[1].saturating_sub(t[0]) as f64 * period / 1e6);
    }
    samples.sort_by(|a, b| a.partial_cmp(b).unwrap());
    (samples[0], samples[samples.len() / 2])
}

struct Stills {
    gpu: TestGpu,
    dir: std::path::PathBuf,
    width: u32,
    height: u32,
    cloud: GaussianCloud,
    model: Option<(String, std::sync::Arc<super::forge_models::ModelAsset>)>,
}

impl Stills {
    fn layer(&self) -> ForgeLayer {
        let mut layer = ForgeLayer::new(&self.gpu.device, &self.gpu.queue, self.width, self.height, super::optics::OUTPUT_FORMAT);
        layer.set_splats(&self.gpu.device, "splat", &self.cloud);
        if let Some((id, asset)) = &self.model {
            layer.set_model_asset(&self.gpu.device, id, asset);
        }
        layer
    }

    /// Render `params` settled, time it, caption and save it; returns the median ms.
    fn shoot(&self, name: &str, params: &Value, label: &str) -> f64 {
        let desc = ForgeSceneDesc::from_params(params);
        let mut layer = self.layer();
        let (out, view) = output(&self.gpu, self.width, self.height);
        let (best, median) = time_frames(&self.gpu, &mut layer, &desc, &view);
        // The still: time keeps moving forward (stepping back would be a cut
        // and drop the temporal history), settled over a dozen frames.
        for k in 0..12 {
            frame(&self.gpu, &mut layer, &desc, 3.0 + k as f32 / 60.0, &view);
        }
        let _ = self.gpu.device.poll(wgpu::PollType::wait_indefinitely());
        let mut pixels = read_texture(&self.gpu, &out, 4);
        caption(&mut pixels, self.width, self.height, &format!("{label} - {median:.2} MS GPU"));
        let path = self.dir.join(format!("{name}.png"));
        image::save_buffer(&path, &pixels, self.width, self.height, image::ColorType::Rgba8).unwrap();
        eprintln!("[au] {name}: {best:.2} ms best, {median:.2} ms median per frame at {}x{} -> {}", self.width, self.height, path.display());
        median
    }

    /// Depth after one settled frame: what the scene covers.
    fn coverage(&self, params: &Value) -> Vec<bool> {
        let desc = ForgeSceneDesc::from_params(params);
        let mut layer = self.layer();
        let (_out, view) = output(&self.gpu, self.width, self.height);
        for k in 0..4 {
            frame(&self.gpu, &mut layer, &desc, 2.0 + k as f32 / 60.0, &view);
        }
        let _ = self.gpu.device.poll(wgpu::PollType::wait_indefinitely());
        read_texture(&self.gpu, &layer.targets().depth.0, 4).chunks(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]) < 1.0).collect()
    }
}

/// The shift (pixels, x right, y down) that best lays mask `b` over mask
/// `a` (most overlap / union), searched to `reach` pixels: 0, 0 = aligned.
fn best_shift(a: &[bool], b: &[bool], width: u32, height: u32, reach: i32) -> (i32, i32, f32) {
    let (w, h) = (width as i32, height as i32);
    let iou = |dx: i32, dy: i32, step: usize| {
        let (mut both, mut either) = (0u32, 0u32);
        for y in (0..h).step_by(step) {
            for x in (0..w).step_by(step) {
                let pa = a[(y * w + x) as usize];
                let (bx, by) = (x - dx, y - dy);
                let pb = bx >= 0 && by >= 0 && bx < w && by < h && b[(by * w + bx) as usize];
                both += (pa && pb) as u32;
                either += (pa || pb) as u32;
            }
        }
        both as f32 / either.max(1) as f32
    };
    let mut best = (0, 0, iou(0, 0, 2));
    let mut step = 8;
    let (mut cx, mut cy, mut r) = (0, 0, reach);
    while step >= 1 {
        for dy in (-r..=r).step_by(step as usize) {
            for dx in (-r..=r).step_by(step as usize) {
                let v = iou(cx + dx, cy + dy, 2);
                if v > best.2 {
                    best = (cx + dx, cy + dy, v);
                }
            }
        }
        (cx, cy, r) = (best.0, best.1, step * 2);
        step /= 2;
    }
    best
}

#[test]
#[ignore = "review stills: GA_AU_DIR=<dir with the exported model> cargo test --release au_stills -- --ignored --nocapture"]
fn au_stills() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    let dir = std::path::PathBuf::from(std::env::var("GA_AU_DIR").expect("GA_AU_DIR"));
    let (width, height) = (1920u32, 1080u32);
    let scan = std::fs::File::open(concat!(env!("CARGO_MANIFEST_DIR"), "/assets/default-scan.ply")).unwrap();
    let cloud = GaussianCloud::from_reader(std::io::BufReader::new(scan), 2_000_000).unwrap();
    let scenes: Value = serde_json::from_str(&std::fs::read_to_string(dir.join("model-scenes.json")).unwrap()).unwrap();
    let source_id = scenes["sourceId"].as_str().unwrap().to_string();
    let parts: Vec<u32> = scenes["parts"].as_array().map_or_else(Vec::new, |a| a.iter().filter_map(Value::as_u64).map(|t| t as u32).collect());
    eprintln!("[au] model parts: {}", parts.len());
    super::forge_models::put(&source_id, &std::fs::read(dir.join("model-vertices.bin")).unwrap(), &std::fs::read(dir.join("model-indices.bin")).unwrap(), parts).unwrap();
    let asset = super::forge_models::get(&source_id).unwrap();
    eprintln!("[au] model: {} vertices, {} triangles; splat: {} Gaussians", asset.vertices.len(), asset.indices.len() / 3, cloud.gaussians.len());
    let mut s = Stills { gpu, dir: dir.clone(), width, height, cloud, model: Some((source_id.clone(), asset)) };
    let scope = s.gpu.device.push_error_scope(wgpu::ErrorFilter::Validation);

    // Where a model frame's time goes (GA_AU_PROFILE=1): the stage, SSR, haze and DoF off one at a time.
    if std::env::var("GA_AU_PROFILE").is_ok() {
        let base = scenes["scenes"]["own"].clone();
        let variant = |f: &dyn Fn(&mut Value)| { let mut v = base.clone(); f(&mut v); v };
        let cases: Vec<(&str, Value)> = vec![
            ("as-is", base.clone()),
            ("no-ssr", variant(&|v| v["forge"]["optics"]["ssr"] = json!(0))),
            ("no-haze", variant(&|v| v["forge"]["fog"]["density"] = json!(0))),
            ("no-dof", variant(&|v| v["forge"]["camera"]["fStop"] = json!(64))),
            ("no-taa", variant(&|v| v["forge"]["optics"]["taa"] = json!(false))),
            ("no-shadow", variant(&|v| { for l in v["forge"]["lights"].as_array_mut().unwrap() { l["shadow"] = json!(false); } })),
            ("no-model", variant(&|v| v["forge"]["producers"].as_array_mut().unwrap().retain(|p| p["kind"] != "model"))),
        ];
        for (name, params) in cases {
            let desc = ForgeSceneDesc::from_params(&params);
            let mut layer = s.layer();
            let (_o, view) = output(&s.gpu, width, height);
            let (best, median) = time_frames(&s.gpu, &mut layer, &desc, &view);
            eprintln!("[au-profile] {name}: {best:.2} ms best, {median:.2} ms median");
        }
        return;
    }

    // 1. The .glb: its own materials, mirror chrome, glass (and the other finishes).
    // GA_AU_SCENES=a,b: shoot those exported scenes by name, then stop.
    if let Ok(names) = std::env::var("GA_AU_SCENES") {
        for name in names.split(',') {
            s.shoot(&format!("scene-{name}"), &scenes["scenes"][name], &name.to_uppercase());
        }
        return;
    }
    // GA_AU_ONLY=chrome,glass: just those finishes, then stop.
    let only = std::env::var("GA_AU_ONLY").ok();
    for (finish, label) in [("own", "OWN MATERIALS"), ("chrome", "MIRROR CHROME"), ("glass", "GLASS"), ("coat-metal", "COAT METAL"), ("brass", "BRASS"), ("porcelain", "PORCELAIN")] {
        if only.as_ref().is_some_and(|o| !o.split(',').any(|f| f == finish)) {
            continue;
        }
        s.shoot(&format!("model-{finish}"), &scenes["scenes"][finish], &format!("GLB - {label}"));
    }

    if only.is_some() {
        return;
    }

    // 2. The splat at an Auto Map camera: Apparition against the point graph's projection.
    let fixture: Value = serde_json::from_str(FIXTURE).unwrap();
    let aspect = width as f32 / height as f32;
    let graph = mat(&fixture["graph"]);
    let mut params = fixture["params"].clone();
    s.shoot("splat-automap-apparition", &params, "SPLAT AT AUTO MAP CAMERA - APPARITION");
    // The scan alone (no stage) for the measurement.
    let only_splat = |p: &mut Value| {
        let list = p["forge"]["producers"].as_array_mut().unwrap();
        list.retain(|x| x["kind"] == "splat");
    };
    only_splat(&mut params);
    let covered = s.coverage(&params);
    // The point graph: every Gaussian centre in its framing, through its own
    // camera, drawn as a disc the size of the Gaussians on screen.
    let homes: Vec<[f32; 3]> = s.cloud.gaussians.iter().map(|g| [g.home[0], g.home[1], g.home[2]]).collect();
    let fit = super::splat_frame::box_fit(&homes);
    let to_graph = mul(&graph, &fit);
    let mut reference = vec![false; (width * height) as usize];
    let mut overlay = vec![0u8; (width * height * 4) as usize];
    for (i, c) in covered.iter().enumerate() {
        overlay[i * 4] = if *c { 210 } else { 0 };
        overlay[i * 4 + 3] = 255;
    }
    for p in &homes {
        let n = ndc(&to_graph, *p);
        let (x, y) = ((n[0] + 1.0) * 0.5 * width as f32, (1.0 - n[1]) * 0.5 * height as f32);
        for oy in -2i32..=2 {
            for ox in -2i32..=2 {
                let (px, py) = (x as i32 + ox, y as i32 + oy);
                if px >= 0 && py >= 0 && px < width as i32 && py < height as i32 {
                    let i = (py as u32 * width + px as u32) as usize;
                    reference[i] = true;
                    overlay[i * 4 + 1] = 210;
                }
            }
        }
    }
    let (dx, dy, overlap) = best_shift(&covered, &reference, width, height, 64);
    let line = format!("OFFSET {dx:+} PX X {dy:+} PX Y, IOU {overlap:.3} (APPARITION RED, POINT GRAPH GREEN, BOTH YELLOW)");
    caption(&mut overlay, width, height, &line);
    image::save_buffer(dir.join("splat-automap-overlay.png"), &overlay, width, height, image::ColorType::Rgba8).unwrap();
    eprintln!("[au] splat at the Auto Map camera: best overlay shift {dx:+} px, {dy:+} px (overlap {overlap:.3})");
    // Control: the old Forge camera ignored the lens shift; the same search finds that.
    let mut no_shift = params.clone();
    no_shift["forge"]["camera"]["shift"] = json!([0.0, 0.0]);
    let unshifted = s.coverage(&no_shift);
    let (cx, cy, co) = best_shift(&unshifted, &reference, width, height, 400);
    eprintln!("[au] control (pan ignored): best overlay shift {cx:+} px, {cy:+} px (overlap {co:.3})");
    // Exact: each Gaussian's centre as the GPU projected it, against the
    // point graph's projection of the same point (no shatter, no drift).
    let mut still = params.clone();
    for p in still["forge"]["producers"].as_array_mut().unwrap() {
        p["curl"] = json!(0.0);
    }
    let desc = ForgeSceneDesc::from_params(&still);
    let mut layer = s.layer();
    let (_out, view) = output(&s.gpu, width, height);
    for k in 0..3 {
        frame(&s.gpu, &mut layer, &desc, 2.0 + k as f32 / 60.0, &view);
    }
    let _ = s.gpu.device.poll(wgpu::PollType::wait_indefinitely());
    let centers = layer.splat_cloud_mut("splat").unwrap().read_centers(&s.gpu.device, &s.gpu.queue);
    let (mut n, mut sum, mut worst) = (0usize, [0f64; 2], 0f32);
    for (p, c) in homes.iter().zip(&centers) {
        let want = ndc(&to_graph, *p);
        if c[3] <= 0.0 || want[0].abs() > 1.0 || want[1].abs() > 1.0 {
            continue;
        }
        let e = [(c[0] - want[0]) * width as f32 / 2.0, (want[1] - c[1]) * height as f32 / 2.0];
        sum[0] += e[0] as f64;
        sum[1] += e[1] as f64;
        worst = worst.max(e[0].abs().max(e[1].abs()));
        n += 1;
    }
    let mean = [sum[0] / n.max(1) as f64, sum[1] / n.max(1) as f64];
    eprintln!("[au] GPU-projected centres vs point graph: {n} Gaussians on screen, mean offset {:+.4} px x {:+.4} px y, worst {worst:.4} px", mean[0], mean[1]);
    let (dx, dy) = (mean[0] as f32, mean[1] as f32);
    assert!(n > 10_000, "too few Gaussians on screen ({n})");
    assert!(worst < 0.5, "a Gaussian lands {worst} px off the point graph");
    let _ = aspect;

    // 3. A splat, a model and a Specter in one depth buffer, passing through each other.
    let mut together = scenes["scenes"]["chrome"].clone();
    let forge = together["forge"].as_object_mut().unwrap();
    forge.insert("camera".into(), json!({ "position": [2.3, 1.55, 3.4], "target": [0.0, 1.0, 0.0], "focalLength": 32, "fStop": 4, "focusDistance": 4.1 }));
    let producers = forge.get_mut("producers").unwrap().as_array_mut().unwrap();
    for p in producers.iter_mut() {
        if p["kind"] == "model" {
            p["position"] = json!([0.25, 1.05, 0.1]);
        }
    }
    producers.push(json!({ "kind": "splat", "id": "splat", "fit": "box", "position": [-0.15, 1.0, 0.0], "scale": [0.42, 0.42, 0.42], "spin": 0,
        "relight": 1, "roughness": 0.38, "specular": 0.6, "subsurface": 0.45, "bakedGain": 0.9 }));
    producers.push(json!({ "kind": "orrery", "rings": 6, "width": 0.9, "speed": 0.4, "glow": 0.6 }));
    s.shoot("together-splat-model-specter", &together, "SPLAT + CHROME MODEL + SPECTER - ONE DEPTH BUFFER");

    let _ = s.gpu.device.poll(wgpu::PollType::wait_indefinitely());
    let scoped = pollster::block_on(scope.pop());
    assert!(scoped.is_none(), "validation error: {scoped:?}");
    assert!(dx.abs() < 0.05 && dy.abs() < 0.05, "Apparition moved the Auto Map alignment by {dx}, {dy} px");
}
