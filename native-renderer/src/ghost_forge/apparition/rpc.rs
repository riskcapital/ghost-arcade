//! `apparition_validate`: check a bundle before it is saved or drawn.
//!
//! Params are an `apparition` producer (`mesh`, `field`, `meshes`,
//! `params`). The reply lists diagnostics in the bundle's own files. With
//! `test: true` the core also runs each kernel on its GPU for two frames
//! and reads the vertices back: a kernel that writes NaN, nothing, or a
//! shape far off the stage fails the test before anyone sees it.

use super::validate::Diagnostic;
use super::{check_spec, uniforms, Kernel, MeshSpec, Spec};
use super::super::gbuffer::VERTEX_BYTES;
use serde::Serialize;
use serde_json::{json, Value};

#[derive(Clone, Debug, Default, Serialize)]
pub(crate) struct MeshReport {
    pub vertices: u64,
    pub finite: bool,
    pub min: [f32; 3],
    pub max: [f32; 3],
    /// Share of vertices exactly at the origin (a kernel that wrote nothing).
    pub at_origin: f32,
}

fn manifest_error(message: &str) -> Diagnostic {
    Diagnostic { file: "manifest.json".into(), line: 0, column: 0, message: message.into() }
}

/// One mesh's GPU test, queued: its used vertex count and, when it has any,
/// the 32-byte report buffer the reduction writes.
pub(crate) struct PreparedTest {
    meshes: Vec<(u64, Option<wgpu::Buffer>)>,
}

/// Run each mesh's kernel for two frames and queue the GPU reduction of its
/// vertices. Returns at once; `finish_test` reads the small reports.
pub(crate) fn prepare_test(device: &wgpu::Device, queue: &wgpu::Queue, spec: &Spec, sources: &[String]) -> Result<PreparedTest, String> {
    let mut meshes = Vec::new();
    for (i, (mesh, source)) in spec.meshes.iter().zip(sources).enumerate() {
        let mut kernel = Kernel::new(device, mesh, source)?;
        let scope = device.push_error_scope(wgpu::ErrorFilter::Validation);
        let used = MeshSpec::vertices(mesh.kind, mesh.count.min(mesh.capacity), mesh.steps, mesh.lanes);
        let mut report = None;
        for (frame, time) in [0.5f32, 2.0].into_iter().enumerate() {
            let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some("Apparition test") });
            let words = uniforms(spec, [time * spec.motion[0], spec.motion[1], spec.motion[2], spec.motion[4]], time, 1. / 60., [1., 0.4, 0.6, 1.], i as u32, mesh, frame as u32, [0.0; 4]);
            kernel.dispatch(queue, &mut encoder, &words, mesh.count, "apparition-test");
            if frame == 1 && used > 0 {
                report = Some(super::test_reduce::encode(device, &mut encoder, &kernel.mesh.vertices, used, (VERTEX_BYTES / 4) as u32));
            }
            queue.submit([encoder.finish()]);
        }
        if let Some(error) = pollster::block_on(scope.pop()) {
            return Err(error.to_string());
        }
        meshes.push((used, report));
    }
    Ok(PreparedTest { meshes })
}

/// Read the reports of a prepared test, giving the GPU until `deadline`.
pub(crate) fn finish_test(device: &wgpu::Device, prepared: PreparedTest, deadline: std::time::Instant) -> Result<Vec<MeshReport>, String> {
    prepared.meshes.into_iter().map(|(used, report)| match report {
        Some(buffer) => super::test_reduce::read(device, &buffer, used, deadline),
        None => Ok(MeshReport::default()),
    }).collect()
}

/// How long an explicit GPU test may take before it is reported as failed.
pub(crate) const TEST_DEADLINE: std::time::Duration = std::time::Duration::from_secs(5);

/// Run each mesh's kernel and measure its vertices on the GPU.
pub(crate) fn test_render(device: &wgpu::Device, queue: &wgpu::Queue, spec: &Spec, sources: &[String]) -> Result<Vec<MeshReport>, String> {
    let prepared = prepare_test(device, queue, spec, sources)?;
    finish_test(device, prepared, std::time::Instant::now() + TEST_DEADLINE)
}

/// Run each mesh's kernel and read every vertex back: the full dump, on
/// demand only (`dump: true`).
pub(crate) fn test_render_full(device: &wgpu::Device, queue: &wgpu::Queue, spec: &Spec, sources: &[String]) -> Result<Vec<MeshReport>, String> {
    let mut reports = Vec::new();
    for (i, (mesh, source)) in spec.meshes.iter().zip(sources).enumerate() {
        let mut kernel = Kernel::new(device, mesh, source)?;
        let scope = device.push_error_scope(wgpu::ErrorFilter::Validation);
        let used = MeshSpec::vertices(mesh.kind, mesh.count.min(mesh.capacity), mesh.steps, mesh.lanes);
        let bytes = used.max(1) * VERTEX_BYTES;
        let readback = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Apparition test readback"),
            size: bytes,
            usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        for (frame, time) in [0.5f32, 2.0].into_iter().enumerate() {
            let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some("Apparition test") });
            let words = uniforms(spec, [time * spec.motion[0], spec.motion[1], spec.motion[2], spec.motion[4]], time, 1. / 60., [1., 0.4, 0.6, 1.], i as u32, mesh, frame as u32, [0.0; 4]);
            kernel.dispatch(queue, &mut encoder, &words, mesh.count, "apparition-test");
            if frame == 1 && used > 0 {
                encoder.copy_buffer_to_buffer(&kernel.mesh.vertices, 0, &readback, 0, bytes);
            }
            queue.submit([encoder.finish()]);
        }
        if let Some(error) = pollster::block_on(scope.pop()) {
            return Err(error.to_string());
        }
        if used == 0 {
            reports.push(MeshReport::default());
            continue;
        }
        let slice = readback.slice(..);
        let (tx, rx) = std::sync::mpsc::channel();
        slice.map_async(wgpu::MapMode::Read, move |r| {
            let _ = tx.send(r);
        });
        let _ = device.poll(wgpu::PollType::Wait { submission_index: None, timeout: Some(TEST_DEADLINE) });
        rx.recv_timeout(std::time::Duration::from_millis(50)).map_err(|_| "the GPU test did not finish in time".to_string())?.map_err(|e| e.to_string())?;
        let report = {
            let data = slice.get_mapped_range().map_err(|e| e.to_string())?;
            let floats: &[f32] = bytemuck::cast_slice(&data);
            let mut r = MeshReport { vertices: used, finite: true, min: [f32::MAX; 3], max: [f32::MIN; 3], at_origin: 0. };
            let mut origin = 0u64;
            for v in floats.chunks_exact(8) {
                let p = [v[0], v[1], v[2]];
                if p.iter().any(|x| !x.is_finite()) {
                    r.finite = false;
                    continue;
                }
                if p == [0.; 3] {
                    origin += 1;
                }
                for k in 0..3 {
                    r.min[k] = r.min[k].min(p[k]);
                    r.max[k] = r.max[k].max(p[k]);
                }
            }
            r.at_origin = origin as f32 / used as f32;
            r
        };
        readback.unmap();
        reports.push(report);
    }
    Ok(reports)
}

/// What the test found wrong, as diagnostics.
pub(crate) fn judge(reports: &[MeshReport], spans: &[f32]) -> Vec<Diagnostic> {
    let mut out = Vec::new();
    for (i, r) in reports.iter().enumerate() {
        let name = format!("mesh {}", i + 1);
        if r.vertices == 0 {
            continue;
        }
        if !r.finite {
            out.push(Diagnostic { file: "mesh.wgsl".into(), line: 0, column: 0, message: format!("{name} wrote positions that are not numbers (NaN or infinity)") });
        }
        let extent = (0..3).map(|k| r.max[k] - r.min[k]).fold(0f32, f32::max);
        if r.at_origin > 0.98 || extent < 1e-4 {
            out.push(Diagnostic { file: "mesh.wgsl".into(), line: 0, column: 0, message: format!("{name} draws nothing visible: every point is in the same place") });
        } else if extent > spans.get(i).copied().unwrap_or(super::DEFAULT_SPAN).max(super::DEFAULT_SPAN) {
            out.push(Diagnostic { file: "mesh.wgsl".into(), line: 0, column: 0, message: format!("{name} spans {extent:.0} m; the stage is about 4 m across") });
        }
    }
    out
}

/// A producer drawn entirely by an engine subsystem (matter, cloth, primitives,
/// particles, goo, particle fields): no user WGSL kernel to compile. A particle
/// field's `mesh` is its instanced-shape material setting (a number array),
/// not a user mesh kernel.
fn engine_only(params: &Value) -> bool {
    let kind = params.get("kind").and_then(Value::as_str);
    let kernel_mesh = params.get("mesh").is_some_and(|m| kind != Some("particleField") || !m.is_array());
    matches!(kind, Some("inkPlate" | "matter" | "cloth" | "primitive" | "particles" | "goo" | "particleField" | "model" | "splat" | "creative"))
        && params.get("meshes").is_none()
        && !kernel_mesh
}

#[cfg(test)]
mod engine_only_tests {
    use super::engine_only;
    use serde_json::json;

    #[test]
    fn a_particle_field_with_a_shape_setting_needs_no_kernel() {
        assert!(engine_only(&json!({ "kind": "particleField", "mesh": [0.2, 0.4, 1.0, null] })));
        assert!(engine_only(&json!({ "kind": "goo" })));
        assert!(!engine_only(&json!({ "kind": "goo", "mesh": { "wgsl": "x" } })));
        assert!(!engine_only(&json!({ "kind": "apparition", "meshes": [] })));
    }
}

impl crate::App {
    pub(crate) fn apparition_validate(&mut self, params: &Value) -> Value {
        if let Some(p) = params.get("studioPreview") {
            return self.renderer.as_ref().map_or(Value::Null, |r| super::preview::poll(&r.device, &r.queue, p, [self.audio0, self.audio1, self.audio2]));
        }
        // A Custom block's 2D code, checked the way the effects chain will compile it.
        if let Some(code) = params.get("fxCheck").and_then(Value::as_str) {
            let diagnostics = super::post::check_custom(code);
            return json!({ "ok": diagnostics.is_empty(), "diagnostics": diagnostics });
        }
        // Pure worlds use the built-in Mercurial pipeline. There is no user
        // kernel to dispatch or read back. Mixed graphs still send their
        // apparition producer through the full kernel checks below.
        if params.get("kind").and_then(Value::as_str) == Some("mercurial")
            && params.get("meshes").is_none() && params.get("mesh").is_none()
        {
            let world = super::super::mercurial::Settings::parse(params);
            if world.seed > 65535 || !["mirrors", "medusae", "plants", "crystals", "rays"]
                .iter().all(|&key| params.get(key).is_some_and(Value::is_number))
            {
                return json!({ "ok": false, "diagnostics": [manifest_error("incomplete Mercurial world")] });
            }
            return json!({ "ok": true, "diagnostics": [], "tested": false });
        }
        // Pure engine-subsystem graphs (matter, cloth, primitives, particles,
        // particle fields)
        // have no user WGSL kernel to compile.
        if engine_only(params) {
            return json!({ "ok": true, "diagnostics": [], "tested": false });
        }
        let spec = Spec::parse(params);
        if spec.meshes.is_empty() {
            return json!({ "ok": false, "diagnostics": [manifest_error("declares no mesh")] });
        }
        let sources = match check_spec(&spec) {
            Ok(sources) => sources,
            Err(diagnostics) => return json!({ "ok": false, "diagnostics": diagnostics }),
        };
        let wants_test = params.get("test").and_then(Value::as_bool).unwrap_or(false);
        let Some(renderer) = self.renderer.as_ref().filter(|_| wants_test) else {
            return json!({ "ok": true, "diagnostics": [], "tested": false });
        };
        // The full vertex dump stays available on demand.
        let reports = if params.get("dump").and_then(Value::as_bool).unwrap_or(false) {
            test_render_full(&renderer.device, &renderer.queue, &spec, &sources)
        } else {
            test_render(&renderer.device, &renderer.queue, &spec, &sources)
        };
        test_reply(reports, &spec.meshes.iter().map(|m| m.span).collect::<Vec<_>>())
    }

    /// `apparition_validate` with `test: true`: the kernels and the GPU
    /// reduction are queued here, and the 32-byte reports are read on a
    /// worker with a deadline, so the render loop never waits on the test.
    /// Returns false when the request needs no GPU work (answered inline).
    pub(crate) fn start_apparition_test(&mut self, req: &crate::RpcRequest) -> bool {
        let params = &req.params;
        let wants_test = params.get("test").and_then(Value::as_bool).unwrap_or(false);
        let dump = params.get("dump").and_then(Value::as_bool).unwrap_or(false);
        if !wants_test || dump || params.get("studioPreview").is_some() || params.get("fxCheck").is_some()
            || engine_only(params) || params.get("kind").and_then(Value::as_str) == Some("mercurial")
        {
            return false;
        }
        let spec = Spec::parse(params);
        if spec.meshes.is_empty() {
            return false;
        }
        let Ok(sources) = check_spec(&spec) else { return false };
        let Some(renderer) = self.renderer.as_ref() else { return false };
        let prepared = prepare_test(&renderer.device, &renderer.queue, &spec, &sources);
        let device = renderer.device.clone();
        let spans: Vec<f32> = spec.meshes.iter().map(|m| m.span).collect();
        let tx = self.response_tx.clone();
        let id = req.id;
        std::thread::spawn(move || {
            let reports = prepared.and_then(|prepared| finish_test(&device, prepared, std::time::Instant::now() + TEST_DEADLINE));
            if id != 0 {
                let _ = tx.send(crate::ipc_frames::Reply::result(id, Ok(test_reply(reports, &spans)), Vec::new()));
            }
        });
        true
    }
}

fn test_reply(reports: Result<Vec<MeshReport>, String>, spans: &[f32]) -> Value {
    match reports {
        Ok(reports) => {
            let diagnostics = judge(&reports, spans);
            json!({ "ok": diagnostics.is_empty(), "diagnostics": diagnostics, "tested": true, "meshes": reports })
        }
        Err(message) => json!({ "ok": false, "diagnostics": [Diagnostic { file: "mesh.wgsl".into(), line: 0, column: 0, message }], "tested": true }),
    }
}
