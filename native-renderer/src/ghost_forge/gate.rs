//! The W3-2 acceptance gate ("Radiance & Matter"): a model through the
//! core's model path, a million GPU particles, a volumetric spot and a depth
//! silhouette, in one Forge layer.
//!
//! `forge_gate_particles_hide_behind_the_performer` checks the depth seam
//! from the G-buffer itself; `forge_gate_stills_and_budget` (ignored: run it
//! on purpose, it is a benchmark) writes the stills with per-pass ms.

use serde_json::json;

use super::depth::{synthetic_performer, DepthLens};
use super::layer::{ForgeLayer, ForgeSceneDesc};
use super::{caption, read_texture, test_gpu, TestGpu};

const MODEL: &str = "gate-model";
const DEPTH: &str = "performer";
const DEPTH_SIZE: (u32, u32) = (512, 384);

/// The gate scene's description, as a graph layer would send it.
fn gate_desc(particles: u32, silhouette: bool, model: bool, flow: f32) -> ForgeSceneDesc {
    let mut producers = vec![
        json!({ "kind": "primitive", "shape": "plane", "position": [0, 0, 0], "scale": [40, 1, 40] }),
        json!({ "kind": "primitive", "shape": "cube", "position": [0, 6, -6], "scale": [40, 12, 0.2],
                "material": { "albedo": [0.05, 0.05, 0.052], "roughness": 0.9 } }),
        json!({ "kind": "particles", "count": particles, "center": [0, 3.0, -0.5], "extent": [7.0, 3.0, 3.0],
                "size": 0.0035, "color": [0.5, 0.48, 0.46], "flow": flow }),
    ];
    if model {
        producers.push(json!({ "kind": "model", "sourceId": MODEL, "position": [1.7, 1.45, -0.6], "scale": [0.55, 0.55, 0.55],
            "rotationX": 1.2, "spin": 0.4,
            "material": { "albedo": [1.0, 0.68, 0.26], "roughness": 0.2, "metallic": 1.0 } }));
    }
    if silhouette {
        // The sensor sits in front of the stage looking down -z; the
        // performer stands 3 m from it.
        producers.push(json!({ "kind": "depth", "id": DEPTH, "position": [0, 0.92, 6.0] }));
    }
    let beam = |position: [f32; 3], target: [f32; 3], color: [f32; 3]| {
        json!({ "position": position, "target": target, "color": color, "intensity": 1400, "angle": 0.075, "innerAngle": 0.03 })
    };
    ForgeSceneDesc::from_params(&json!({ "forge": {
        "camera": { "position": [0.35, 1.5, 6.6], "target": [0.0, 1.35, 0.0], "focalLength": 40, "fStop": 2.8, "focusDistance": 3.6 },
        "lights": [
            // The volumetric key: a side light across the stage through the
            // performer, whose shadow cuts a shaft out of the lit haze.
            { "position": [-6.0, 5.2, 3.1], "target": [2.0, 0.4, 2.9], "color": [1.0, 0.9, 0.78], "intensity": 3600,
              "angle": 0.14, "innerAngle": 0.07, "gobo": 0.0, "softness": 1.4 },
            beam([3.6, 7.2, -3.2], [-0.3, 0.0, 0.9], [1.0, 0.16, 0.62]),
            beam([-1.2, 7.6, -4.4], [0.9, 0.0, 1.2], [0.12, 0.62, 1.0]),
            beam([1.0, 7.8, -5.0], [-1.6, 0.0, 0.4], [1.0, 0.55, 0.12]),
        ],
        "fog": { "density": 0.022 },
        "producers": producers,
    }}))
}

/// A model in the app's layout, in buffers made like the core's graph
/// buffers (storage + index + copy source).
fn app_model(gpu: &TestGpu) -> (wgpu::Buffer, u64, wgpu::Buffer, u64) {
    use wgpu::util::DeviceExt;
    let (mut vertices, indices) = super::stills::torus_knot(2.0, 3.0, 0.32, 720, 48);
    // Like model3dNative.ts: centred, bounding diagonal 2.
    let (mut lo, mut hi) = ([f32::MAX; 3], [f32::MIN; 3]);
    for v in &vertices {
        for k in 0..3 {
            lo[k] = lo[k].min(v.position[k]);
            hi[k] = hi[k].max(v.position[k]);
        }
    }
    let diagonal = ((0..3).map(|k| (hi[k] - lo[k]).powi(2)).sum::<f32>()).sqrt();
    for v in &mut vertices {
        for k in 0..3 {
            v.position[k] = (v.position[k] - (lo[k] + hi[k]) * 0.5) * 2.0 / diagonal;
        }
    }
    let usage = wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::INDEX | wgpu::BufferUsages::COPY_SRC | wgpu::BufferUsages::COPY_DST;
    let vb = gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("model3d:gate-model:mesh"), contents: bytemuck::cast_slice(&vertices), usage });
    let ib = gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("model3d:gate-model:indices"), contents: bytemuck::cast_slice(&indices), usage });
    let (vbytes, ibytes) = (vb.size(), ib.size());
    (vb, vbytes, ib, ibytes)
}

struct Gate {
    layer: ForgeLayer,
    model: (wgpu::Buffer, u64, wgpu::Buffer, u64),
}

impl Gate {
    fn new(gpu: &TestGpu, width: u32, height: u32, format: wgpu::TextureFormat) -> Self {
        let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, width, height, format);
        let (dw, dh) = DEPTH_SIZE;
        layer.set_depth(&gpu.device, &gpu.queue, DEPTH, dw, dh, &synthetic_performer(dw, dh, 3.0), &DepthLens::default());
        Self { layer, model: app_model(gpu) }
    }

    /// One frame, the way the core's `render_forge_layer` encodes it.
    fn frame(&mut self, gpu: &TestGpu, desc: &ForgeSceneDesc, time: f32, output: &wgpu::TextureView) -> wgpu::SubmissionIndex {
        let mut encoder = gpu.device.create_command_encoder(&Default::default());
        let (vb, vbytes, ib, ibytes) = &self.model;
        self.layer.sync_model(&gpu.device, &mut encoder, MODEL, vb, *vbytes, ib, *ibytes);
        self.layer.render(&gpu.device, &gpu.queue, &mut encoder, desc, time, output, None, None);
        gpu.queue.submit([encoder.finish()])
    }
}

fn output_texture(gpu: &TestGpu, width: u32, height: u32, format: wgpu::TextureFormat) -> wgpu::Texture {
    gpu.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("Forge Gate Output"),
        size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    })
}

fn f16_to_f32(bits: u16) -> f32 {
    let sign = if bits & 0x8000 != 0 { -1.0 } else { 1.0 };
    let exp = ((bits >> 10) & 0x1f) as i32;
    let man = (bits & 0x3ff) as f32;
    sign * match exp {
        0 => man * 2f32.powi(-24),
        31 => f32::INFINITY,
        _ => (1.0 + man / 1024.0) * 2f32.powi(exp - 15),
    }
}

/// The G-buffer after one frame: HDR rgb per pixel and depth.
fn gbuffer(gpu: &TestGpu, desc: &ForgeSceneDesc, width: u32, height: u32) -> (Vec<[f32; 3]>, Vec<f32>) {
    let mut gate = Gate::new(gpu, width, height, super::optics::OUTPUT_FORMAT);
    let output = output_texture(gpu, width, height, super::optics::OUTPUT_FORMAT);
    let view = output.create_view(&Default::default());
    for frame in 0..2 {
        gate.frame(gpu, desc, 2.0 + frame as f32 / 60.0, &view);
    }
    let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
    let targets = gate.layer.targets();
    let hdr = read_texture(gpu, &targets.hdr_color.0, 8);
    let hdr = hdr
        .chunks(8)
        .map(|p| std::array::from_fn(|k| f16_to_f32(u16::from_le_bytes([p[k * 2], p[k * 2 + 1]]))))
        .collect();
    let depth = read_texture(gpu, &targets.depth.0, 4).chunks(4).map(|p| f32::from_le_bytes([p[0], p[1], p[2], p[3]])).collect();
    (hdr, depth)
}

#[test]
fn forge_gate_particles_hide_behind_the_performer() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    let scope = gpu.device.push_error_scope(wgpu::ErrorFilter::Validation);
    let (width, height) = (640u32, 360u32);
    const MILLION: u32 = 1_000_000;
    // Frozen particles (flow 0): the four renders see the same cloud.
    let (with_both, with_both_depth) = gbuffer(&gpu, &gate_desc(MILLION, true, true, 0.0), width, height);
    let (sil_only, sil_depth) = gbuffer(&gpu, &gate_desc(0, true, true, 0.0), width, height);
    let (particles_only, _) = gbuffer(&gpu, &gate_desc(MILLION, false, true, 0.0), width, height);
    let (neither, open_depth) = gbuffer(&gpu, &gate_desc(0, false, true, 0.0), width, height);
    let (_, no_model_depth) = gbuffer(&gpu, &gate_desc(0, false, false, 0.0), width, height);

    // The performer: pixels the silhouette brought nearer, eroded 2 px so
    // edge texels (where a particle in front of the floor can graze) do
    // not count.
    let near = |i: usize| sil_depth[i] + 1e-5 < open_depth[i];
    let w = width as i32;
    let h = height as i32;
    let mask: Vec<usize> = (0..(width * height) as usize)
        .filter(|&i| {
            let (x, y) = ((i as i32) % w, (i as i32) / w);
            (-2..=2).all(|dy| (-2..=2).all(|dx| {
                let (nx, ny) = (x + dx, y + dy);
                nx >= 0 && ny >= 0 && nx < w && ny < h && near((ny * w + nx) as usize)
            }))
        })
        .collect();
    assert!(mask.len() > 2000, "the performer covers too little of the frame ({} px)", mask.len());
    assert_eq!(with_both_depth, sil_depth, "particles must not write depth");

    let contribution = |a: &[[f32; 3]], b: &[[f32; 3]]| {
        mask.iter().filter(|&&i| (0..3).map(|k| (a[i][k] - b[i][k]).abs()).sum::<f32>() > 1e-3).count() as f64 / mask.len() as f64
    };
    let hidden = contribution(&with_both, &sil_only);
    let exposed = contribution(&particles_only, &neither);
    eprintln!("[forge-gate] performer {} px: particles show through on {:.3}% with the silhouette, {:.1}% without", mask.len(), hidden * 100.0, exposed * 100.0);
    assert!(exposed > 0.02, "the particles behind the performer are not lit enough to test ({:.2}%)", exposed * 100.0);
    assert!(hidden < 0.002, "particles behind the performer show through ({:.3}%)", hidden * 100.0);

    // The model drew through the core's model path.
    let model_px = no_model_depth.iter().zip(&open_depth).filter(|(a, b)| (*a - *b).abs() > 1e-5).count();
    assert!(model_px > 1000, "the model is missing ({model_px} px)");

    let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
    let scoped = pollster::block_on(scope.pop());
    assert!(scoped.is_none(), "validation error: {scoped:?}");
    assert!(gpu.errors.lock().unwrap().is_empty(), "uncaptured errors: {:?}", gpu.errors.lock().unwrap());
}

/// Pipelined wall time per frame of `frames` frames at `stages`.
fn time_frames(gpu: &TestGpu, gate: &mut Gate, desc: &ForgeSceneDesc, view: &wgpu::TextureView, stages: u8, frames: usize) -> f64 {
    gate.layer.stages = stages;
    let mut in_flight = std::collections::VecDeque::new();
    for frame in 0..8 {
        gate.frame(gpu, desc, 1.0 + frame as f32 / 60.0, view);
    }
    // The fastest block of `frames`: robust to other work on the GPU.
    let mut best = f64::MAX;
    for block in 0..6 {
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
        let start = std::time::Instant::now();
        for frame in 0..frames {
            in_flight.push_back(gate.frame(gpu, desc, 2.0 + (block * frames + frame) as f32 / 60.0, view));
            if in_flight.len() > 2 {
                let index = in_flight.pop_front().unwrap();
                let _ = gpu.device.poll(wgpu::PollType::Wait { submission_index: Some(index), timeout: None });
            }
        }
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
        in_flight.clear();
        best = best.min(start.elapsed().as_secs_f64() * 1000.0 / frames as f64);
    }
    gate.layer.stages = 3;
    best
}

#[test]
#[ignore = "benchmark: writes the gate stills with per-pass ms"]
fn forge_gate_stills_and_budget() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    let scope = gpu.device.push_error_scope(wgpu::ErrorFilter::Validation);
    let dir = std::env::var("GA_FORGE_STILLS_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|_| std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/forge-stills"));
    std::fs::create_dir_all(&dir).unwrap();
    let full = gate_desc(1_000_000, true, true, 0.08);
    let no_particles = gate_desc(0, true, true, 0.08);
    for (width, height, name) in [(1920u32, 1080u32, "forge-gate-1080p"), (3840, 1080, "forge-gate-3840x1080")] {
        let format = super::optics::OUTPUT_FORMAT;
        let mut gate = Gate::new(&gpu, width, height, format);
        let output = output_texture(&gpu, width, height, format);
        let view = output.create_view(&Default::default());
        let frames = 10;
        let base = time_frames(&gpu, &mut gate, &no_particles, &view, 1, frames);
        let surfaces = time_frames(&gpu, &mut gate, &full, &view, 1, frames);
        let fogged = time_frames(&gpu, &mut gate, &full, &view, 2, frames);
        let total = time_frames(&gpu, &mut gate, &full, &view, 3, frames);
        let (swarm, fog, optics) = (surfaces - base, fogged - surfaces, total - fogged);
        eprintln!(
            "[forge-gate] {name}: {total:.2} ms/frame - shadows+surfaces+model+silhouette {base:.2}, 1M particles {swarm:.2}, fog {fog:.2}, optics {optics:.2}"
        );
        let mut pixels = read_texture(&gpu, &output, 4);
        let mean = pixels.iter().step_by(4).map(|&v| v as f64).sum::<f64>() / (width * height) as f64;
        assert!(mean > 2.0 && mean < 200.0, "{name} is blank or blown out (mean {mean})");
        caption(
            &mut pixels,
            width,
            height,
            &format!(
                "GHOST FORGE GATE - {total:.1} MS - {width}X{height} - MODEL + 1M PARTICLES + VOLUMETRIC SPOT + DEPTH SILHOUETTE - SURF {base:.1} / PARTICLES {swarm:.1} / FOG {fog:.1} / OPTICS {optics:.1}"
            ),
        );
        let path = dir.join(format!("{name}.png"));
        image::save_buffer(&path, &pixels, width, height, image::ColorType::Rgba8).unwrap();
        eprintln!("[forge-gate] wrote {}", path.display());
    }
    let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
    let scoped = pollster::block_on(scope.pop());
    assert!(scoped.is_none(), "validation error: {scoped:?}");
}
