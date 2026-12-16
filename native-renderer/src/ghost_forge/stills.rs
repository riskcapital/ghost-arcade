//! Look-development stills: a gallery plinth with a gold knot under a
//! studio environment (prefiltered IBL), dust and embers in temporal haze,
//! a breakup-gobo key and three coloured beams through the fog, depth of
//! field and bloom. Rendered headless on the platform backend (48 frames
//! each, so the fog history settles; the full frame's ms is burned in) and
//! written as PNGs to `GA_FORGE_STILLS_DIR` (default `target/forge-stills`).
//! Also the forge's no-validation-errors check on every backend CI runs,
//! including an HDRI bake.

use super::gbuffer::Finish;
use super::camera::{Camera, Mat4, cross, mul, normalize, rotation_x, rotation_y, scale, translation};
use super::gbuffer::{GpuMesh, Material, MeshDraw, Particle, Vertex};
use super::ibl::Environment;
use super::{Ambient, FogSettings, ForgeScene, GhostForge, OpticsSettings, SpotLight, caption, read_texture, test_gpu};

pub(super) fn torus_knot(p: f32, q: f32, tube: f32, segments: usize, sides: usize) -> (Vec<Vertex>, Vec<u32>) {
    let curve = |t: f32| {
        let r = 2.0 + (q * t).cos();
        [r * (p * t).cos(), r * (p * t).sin(), -(q * t).sin()]
    };
    let mut vertices = Vec::with_capacity((segments + 1) * (sides + 1));
    // Parallel-transported frame along the curve.
    let tau = std::f32::consts::TAU;
    let tangent_at = |t: f32| normalize(super::camera::sub(curve(t + 1e-3), curve(t - 1e-3)));
    let mut normal = normalize(cross(tangent_at(0.0), [0.0, 0.0, 1.0]));
    for i in 0..=segments {
        let t = i as f32 / segments as f32 * tau;
        let tangent = tangent_at(t);
        normal = normalize(cross(cross(tangent, normal), tangent));
        let binormal = cross(tangent, normal);
        let center = curve(t);
        for j in 0..=sides {
            let a = j as f32 / sides as f32 * tau;
            let (s, c) = a.sin_cos();
            let n = [normal[0] * c + binormal[0] * s, normal[1] * c + binormal[1] * s, normal[2] * c + binormal[2] * s];
            vertices.push(Vertex::new([center[0] + n[0] * tube, center[1] + n[1] * tube, center[2] + n[2] * tube], n));
        }
    }
    // The transported frame ends rotated; close the seam by matching rows.
    let mut indices = Vec::with_capacity(segments * sides * 6);
    let row = (sides + 1) as u32;
    for i in 0..segments as u32 {
        for j in 0..sides as u32 {
            let a = i * row + j;
            let b = a + row;
            indices.extend_from_slice(&[a, b, a + 1, a + 1, b, b + 1]);
        }
    }
    (vertices, indices)
}

fn cuboid() -> (Vec<Vertex>, Vec<u32>) {
    let mut vertices = Vec::new();
    let mut indices = Vec::new();
    let faces: [([f32; 3], [f32; 3], [f32; 3]); 6] = [
        ([1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]),
        ([-1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, -1.0]),
        ([0.0, 1.0, 0.0], [0.0, 0.0, 1.0], [1.0, 0.0, 0.0]),
        ([0.0, -1.0, 0.0], [0.0, 0.0, -1.0], [1.0, 0.0, 0.0]),
        ([0.0, 0.0, 1.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]),
        ([0.0, 0.0, -1.0], [-1.0, 0.0, 0.0], [0.0, 1.0, 0.0]),
    ];
    for (n, u, v) in faces {
        let base = vertices.len() as u32;
        for (su, sv) in [(-1.0, -1.0), (1.0, -1.0), (1.0, 1.0), (-1.0, 1.0)] {
            let position = std::array::from_fn(|k| (n[k] + u[k] * su + v[k] * sv) * 0.5);
            vertices.push(Vertex::new(position, n));
        }
        indices.extend_from_slice(&[base, base + 1, base + 2, base, base + 2, base + 3]);
    }
    (vertices, indices)
}

struct Rng(u64);

impl Rng {
    fn next(&mut self) -> f32 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 40) as f32 / (1u64 << 24) as f32
    }
    fn range(&mut self, lo: f32, hi: f32) -> f32 {
        lo + (hi - lo) * self.next()
    }
}

fn particles(knot_center: [f32; 3]) -> Vec<Particle> {
    let mut rng = Rng(0x2545_f491_4f6c_dd1d);
    let mut out = Vec::new();
    // Dust: only visible where the beam lights it.
    for _ in 0..45_000 {
        out.push(Particle {
            pos_size: [rng.range(-5.0, 5.0), rng.range(0.05, 7.0), rng.range(-5.5, 4.5), rng.range(0.002, 0.006)],
            color: [0.7, 0.68, 0.64, 1.0],
        });
    }
    // Embers drifting up around the sculpture.
    for _ in 0..220 {
        let a = rng.range(0.0, std::f32::consts::TAU);
        let r = rng.range(0.5, 1.6) * rng.range(0.6, 1.0);
        let heat = rng.range(0.3, 1.0);
        let size = rng.range(0.004, 0.011);
        let glow = 30.0 * heat * heat * heat;
        let rise = rng.next();
        out.push(Particle {
            pos_size: [knot_center[0] + a.cos() * r * (1.0 - rise * 0.5), 1.1 + rise * rise * 2.8, knot_center[2] + a.sin() * r * 0.8, size],
            color: [glow, glow * (0.32 + 0.2 * heat), glow * 0.08 * heat, 0.0],
        });
    }
    // A few between camera and subject, far out of focus.
    for _ in 0..7 {
        let heat = rng.range(0.5, 1.0);
        let glow = 30.0 * heat;
        out.push(Particle {
            pos_size: [rng.range(-1.6, 1.8), rng.range(0.8, 2.8), rng.range(2.2, 3.6), rng.range(0.008, 0.016)],
            color: [glow, glow * 0.42, glow * 0.12, 0.0],
        });
    }
    out
}

struct Still {
    name: &'static str,
    camera: Camera,
    lights: Vec<SpotLight>,
    knot_spin: f32,
    knot_prev_spin: f32,
    optics: OpticsSettings,
}

fn stills() -> Vec<Still> {
    let warm = SpotLight {
        position: [-5.0, 7.6, -1.6],
        target: [0.1, 1.5, 0.2],
        color: [1.0, 0.86, 0.68],
        intensity: 2600.0,
        outer_angle: 0.2,
        inner_angle: 0.1,
        gobo: 0.85,
        gobo_scale: 3.2,
        softness: 1.6,
        casts_shadow: true,
    };
    // Three narrow coloured beams from the rig above and behind.
    let beam = |position: [f32; 3], target: [f32; 3], color: [f32; 3]| SpotLight {
        position,
        target,
        color,
        intensity: 1400.0,
        outer_angle: 0.075,
        inner_angle: 0.03,
        gobo: 0.0,
        gobo_scale: 1.0,
        softness: 1.2,
        casts_shadow: true,
    };
    let beams = [
        beam([3.6, 7.2, -3.2], [-0.3, 0.0, 0.9], [1.0, 0.16, 0.62]),
        beam([-1.2, 7.6, -4.4], [0.9, 0.0, 1.2], [0.12, 0.62, 1.0]),
        beam([1.0, 7.8, -5.0], [-1.6, 0.0, 0.4], [1.0, 0.55, 0.12]),
    ];
    let rig = |key: SpotLight| [key, beams[0], beams[1], beams[2]].to_vec();
    vec![
        Still {
            name: "forge-01-gallery",
            camera: Camera {
                position: [0.9, 1.75, 5.6],
                target: [0.0, 1.55, 0.0],
                focal_length_mm: 45.0,
                f_stop: 2.0,
                focus_distance: 5.65,
                ..Camera::default()
            },
            lights: rig(warm),
            knot_spin: 0.5,
            knot_prev_spin: 0.5,
            optics: OpticsSettings { exposure: 1.35, ..OpticsSettings::default() },
        },
        Still {
            name: "forge-02-portrait",
            camera: Camera {
                position: [-1.7, 1.3, 4.6],
                target: [0.0, 1.9, 0.0],
                focal_length_mm: 75.0,
                f_stop: 1.4,
                focus_distance: 4.9,
                ..Camera::default()
            },
            lights: rig(SpotLight { color: [0.72, 0.84, 1.0], intensity: 1000.0, gobo: 0.6, ..warm }),
            knot_spin: 1.4,
            knot_prev_spin: 1.4,
            optics: OpticsSettings { streak: 0.08, exposure: 1.35, ..OpticsSettings::default() },
        },
        Still {
            name: "forge-03-motion",
            camera: Camera {
                position: [1.8, 2.3, 4.6],
                target: [0.0, 1.6, 0.0],
                focal_length_mm: 35.0,
                f_stop: 2.8,
                focus_distance: 5.0,
                ..Camera::default()
            },
            lights: rig(warm),
            knot_spin: 2.1,
            knot_prev_spin: 1.95,
            optics: OpticsSettings { exposure: 1.35, ..OpticsSettings::default() },
        },
    ]
}

fn compose(a: &Mat4, b: &Mat4) -> Mat4 {
    mul(a, b)
}

#[test]
fn ghost_forge_renders_the_look_development_stills() {
    let Some(gpu) = test_gpu() else {
        eprintln!("no GPU adapter: skipped");
        return;
    };
    let (width, height) = (1920u32, 1080u32);
    let device = &gpu.device;
    let scope = device.push_error_scope(wgpu::ErrorFilter::Validation);
    let mut forge = GhostForge::new(device, &gpu.queue, width, height);
    // The HDRI path bakes too (a synthetic dusk gradient with a hot sun).
    let (hw, hh) = (256u32, 128u32);
    let hdri: Vec<f32> = (0..hw * hh)
        .flat_map(|i| {
            let (x, y) = ((i % hw) as f32 / hw as f32, (i / hw) as f32 / hh as f32);
            let sun = if (x - 0.3).abs() < 0.01 && (y - 0.45).abs() < 0.02 { 400.0 } else { 0.0 };
            [0.2 * (1.0 - y) + sun, 0.08 * (1.0 - y) + sun * 0.8, 0.12 * y + sun * 0.6, 1.0]
        })
        .collect();
    let _ = Environment::from_equirect(device, &gpu.queue, hw, hh, &hdri, 1.0, 0.25);
    let ambient = Ambient { sky: [0.004, 0.0045, 0.006], ground: [0.002, 0.0018, 0.0016], strips: 0.18 };
    forge.environment = Environment::studio(device, &gpu.queue, &ambient);
    let (knot_v, knot_i) = torus_knot(2.0, 3.0, 0.32, 720, 48);
    let knot = GpuMesh::new(device, &knot_v, &knot_i);
    let (box_v, box_i) = cuboid();
    let cube = GpuMesh::new(device, &box_v, &box_i);
    let knot_center = [0.0, 1.95, 0.0];
    let dust = particles(knot_center);
    let particle_buffer = {
        use wgpu::util::DeviceExt;
        device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("Forge Still Particles"),
            contents: bytemuck::cast_slice(&dust),
            usage: wgpu::BufferUsages::STORAGE,
        })
    };
    let output = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("Forge Still Output"),
        size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: super::optics::OUTPUT_FORMAT,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let output_view = output.create_view(&Default::default());
    let dir = std::env::var("GA_FORGE_STILLS_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|_| std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/forge-stills"));
    std::fs::create_dir_all(&dir).unwrap();

    let gold = Material { albedo: [1.0, 0.68, 0.26], roughness: 0.2, metallic: 1.0, emissive: [0.0; 3], clearcoat: 0.0, fade: 0.0, finish: Finish::NONE };
    let lacquer = Material { albedo: [0.012, 0.012, 0.014], roughness: 0.35, metallic: 0.0, emissive: [0.0; 3], clearcoat: 1.0, fade: 0.0, finish: Finish::NONE };
    let floor = Material { albedo: [0.06, 0.058, 0.055], roughness: 0.42, metallic: 0.0, emissive: [0.0; 3], clearcoat: 0.0, fade: 0.0, finish: Finish::NONE };
    let wall = Material { albedo: [0.05, 0.05, 0.052], roughness: 0.9, metallic: 0.0, emissive: [0.0; 3], clearcoat: 0.0, fade: 0.0, finish: Finish::NONE };

    for still in stills() {
        let knot_model = |spin: f32| {
            compose(
                &translation(knot_center),
                &compose(&rotation_y(spin), &compose(&rotation_x(1.2), &scale([0.26, 0.26, 0.26]))),
            )
        };
        let fixed = |m: Mat4| (m, m);
        let pieces = [
            (fixed(compose(&translation([0.0, -0.05, 0.0]), &scale([40.0, 0.1, 40.0]))), floor, true),
            (fixed(compose(&translation([0.0, 6.0, -7.0]), &scale([40.0, 12.0, 0.2]))), wall, true),
            (fixed(compose(&translation([0.0, 0.5, 0.0]), &scale([1.3, 1.0, 1.3]))), lacquer, true),
            ((knot_model(still.knot_spin), knot_model(still.knot_prev_spin)), gold, true),
        ];
        let meshes = || pieces
            .iter()
            .enumerate()
            .map(|(i, ((model, prev_model), material, casts_shadow))| MeshDraw {
                mesh: if i == 3 { &knot } else { &cube },
                model: *model,
                prev_model: *prev_model,
                material: *material,
                casts_shadow: *casts_shadow,
                look: None,
                texture: None,
            })
            .collect();
        let scene = |time: f32| ForgeScene {
            camera: still.camera,
            prev_camera: still.camera,
            lights: still.lights.clone(),
            fog: FogSettings {
                density: 0.03,
                height_falloff: 0.18,
                anisotropy: 0.35,
                noise: 0.8,
                albedo: [0.92, 0.92, 0.95],
                ambient: 0.05,
                ground: 0.0,
                far: 40.0,
            },
            optics: still.optics,
            ambient,
            meshes: meshes(),
            particles: Some((&particle_buffer, dust.len() as u32)),
            swarm: None,
            particle_systems: Vec::new(),
            splats: Vec::new(),
            fields: Vec::new(),
            time,
        };
        // Settle the fog history, then time the full frame (two in flight).
        forge.reset_history();
        let frames = 48;
        let timed_from = 16;
        let mut in_flight = std::collections::VecDeque::new();
        let mut start = std::time::Instant::now();
        for frame in 0..frames {
            if frame == timed_from {
                let _ = device.poll(wgpu::PollType::wait_indefinitely());
                in_flight.clear();
                start = std::time::Instant::now();
            }
            let mut encoder = device.create_command_encoder(&Default::default());
            forge.render(device, &gpu.queue, &mut encoder, &scene(3.0 + frame as f32 / 60.0), &output_view);
            in_flight.push_back(gpu.queue.submit([encoder.finish()]));
            if in_flight.len() > 2 {
                let index = in_flight.pop_front().unwrap();
                let _ = device.poll(wgpu::PollType::Wait { submission_index: Some(index), timeout: None });
            }
        }
        let _ = device.poll(wgpu::PollType::wait_indefinitely());
        let ms = start.elapsed().as_secs_f64() * 1000.0 / (frames - timed_from) as f64;
        // Per stage, by difference: the same pipelined loop with the frame
        // cut after the surfaces, after the fog, and whole. (Backends overlap
        // passes, so in-frame timestamps would not bracket them.)
        let mut cut_ms = [0.0f64; 3];
        let mut cpu_optics = 0.0f64;
        // Each cut: the fastest of several blocks of 10 pipelined frames, so
        // other work on the GPU does not land in one stage's difference.
        for (cut, ms_out) in cut_ms.iter_mut().enumerate() {
          *ms_out = f64::MAX;
          for _block in 0..6 {
            let frames = 10;
            let mut in_flight = std::collections::VecDeque::new();
            let _ = device.poll(wgpu::PollType::wait_indefinitely());
            let start = std::time::Instant::now();
            for frame in 0..frames {
                let scene = scene(4.0 + frame as f32 / 60.0);
                let mut encoder = device.create_command_encoder(&Default::default());
                {
                    let prepared = forge.prepare(device, &gpu.queue, &scene);
                    forge.encode_surfaces(&mut encoder, &prepared);
                    if cut >= 1 {
                        forge.encode_fog(device, &mut encoder, &prepared);
                    }
                }
                if cut >= 2 {
                    let t = std::time::Instant::now();
                    forge.encode_optics(device, &mut encoder, &output_view);
                    cpu_optics += t.elapsed().as_secs_f64() * 1000.0;
                }
                in_flight.push_back(gpu.queue.submit([encoder.finish()]));
                if in_flight.len() > 2 {
                    let index = in_flight.pop_front().unwrap();
                    let _ = device.poll(wgpu::PollType::Wait { submission_index: Some(index), timeout: None });
                }
            }
            let _ = device.poll(wgpu::PollType::wait_indefinitely());
            *ms_out = ms_out.min(start.elapsed().as_secs_f64() * 1000.0 / frames as f64);
          }
        }
        let stage_ms = [cut_ms[0], cut_ms[1] - cut_ms[0], cut_ms[2] - cut_ms[1]];
        eprintln!("[ghost-forge] optics CPU encode {:.2} ms/frame", cpu_optics / 60.0);
        let stage_frames = 1;
        let [surfaces, fog, optics] = stage_ms.map(|t| t / stage_frames as f64);
        eprintln!("[ghost-forge] {}: stages ms - shadows+surfaces (4 lights, IBL, 45k particles) {surfaces:.2}, fog {fog:.2}, optics {optics:.2}", still.name);
        let mut pixels = read_texture(&gpu, &output, 4);
        let mean = pixels.iter().step_by(4).map(|&v| v as f64).sum::<f64>() / (width * height) as f64;
        let bright = pixels.chunks(4).filter(|p| p[0] > 230).count();
        eprintln!("[ghost-forge] {}: {ms:.2} ms/frame, mean red {mean:.1}, {bright} near-white pixels", still.name);
        assert!(mean > 2.0 && mean < 200.0, "{} is blank or blown out (mean {mean})", still.name);
        caption(
            &mut pixels,
            width,
            height,
            &format!("GHOST FORGE - {ms:.1} MS FULL FRAME - {width}X{height} - IBL + 4 BEAMS + TEMPORAL FOG - {}", still.name.to_uppercase()),
        );
        let path = dir.join(format!("{}.png", still.name));
        image::save_buffer(&path, &pixels, width, height, image::ColorType::Rgba8).unwrap();
        eprintln!("[ghost-forge] wrote {}", path.display());
    }
    let _ = device.poll(wgpu::PollType::wait_indefinitely());
    let scoped = pollster::block_on(scope.pop());
    assert!(scoped.is_none(), "validation error: {scoped:?}");
    assert!(gpu.errors.lock().unwrap().is_empty(), "uncaptured errors: {:?}", gpu.errors.lock().unwrap());
}
