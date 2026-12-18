//! The explicit GPU test's statistics, reduced on the GPU.
//!
//! The test used to copy every vertex back (32 bytes each, 30.5 MiB for a
//! million) and walk them on the CPU, inside a wait with no deadline, for a
//! handful of numbers. Here a compute pass reduces the same numbers (finite,
//! bounds, points at the origin) into 32 bytes, and only those are read.
//! The rules match the CPU reference exactly: a vertex with any non-finite
//! coordinate counts as not finite and is left out of the bounds and the
//! origin count.

use super::rpc::MeshReport;

const SHADER: &str = r#"
struct Params { count: u32, stride_floats: u32, _a: u32, _b: u32 };
@group(0) @binding(0) var<storage, read> vertices: array<f32>;
@group(0) @binding(1) var<uniform> params: Params;
// min key xyz, max key xyz, non-finite count, origin count
@group(0) @binding(2) var<storage, read_write> report: array<atomic<u32>, 8>;

var<workgroup> wmin: array<atomic<u32>, 3>;
var<workgroup> wmax: array<atomic<u32>, 3>;
var<workgroup> wbad: atomic<u32>;
var<workgroup> worigin: atomic<u32>;

// Floats as unsigned keys that sort the same way, so atomicMin/Max work.
fn key(f: f32) -> u32 {
    let bits = bitcast<u32>(f);
    return select(bits ^ 0x80000000u, ~bits, (bits & 0x80000000u) != 0u);
}

fn finite(f: f32) -> bool {
    return (bitcast<u32>(f) & 0x7f800000u) != 0x7f800000u;
}

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3<u32>, @builtin(local_invocation_index) lid: u32,
        @builtin(num_workgroups) groups: vec3<u32>) {
    if (lid == 0u) {
        for (var k = 0u; k < 3u; k++) {
            atomicStore(&wmin[k], 0xffffffffu);
            atomicStore(&wmax[k], 0u);
        }
        atomicStore(&wbad, 0u);
        atomicStore(&worigin, 0u);
    }
    workgroupBarrier();
    let i = gid.x + gid.y * groups.x * 256u;
    if (i < params.count) {
        let base = i * params.stride_floats;
        let p = vec3<f32>(vertices[base], vertices[base + 1u], vertices[base + 2u]);
        if (!finite(p.x) || !finite(p.y) || !finite(p.z)) {
            atomicAdd(&wbad, 1u);
        } else {
            // By bits: a GPU may flush a denormal to zero in a compare,
            // and the reference counts only an exact +/-0.
            let zero = ((bitcast<u32>(p.x) | bitcast<u32>(p.y) | bitcast<u32>(p.z)) & 0x7fffffffu) == 0u;
            if (zero) {
                atomicAdd(&worigin, 1u);
            }
            for (var k = 0u; k < 3u; k++) {
                atomicMin(&wmin[k], key(p[k]));
                atomicMax(&wmax[k], key(p[k]));
            }
        }
    }
    workgroupBarrier();
    if (lid == 0u) {
        for (var k = 0u; k < 3u; k++) {
            atomicMin(&report[k], atomicLoad(&wmin[k]));
            atomicMax(&report[3u + k], atomicLoad(&wmax[k]));
        }
        atomicAdd(&report[6], atomicLoad(&wbad));
        atomicAdd(&report[7], atomicLoad(&worigin));
    }
}
"#;

/// Bytes the CPU reads back per mesh.
pub(crate) const REPORT_BYTES: u64 = 32;

fn unkey(key: u32) -> f32 {
    let bits = if key & 0x8000_0000 != 0 { key ^ 0x8000_0000 } else { !key };
    f32::from_bits(bits)
}

/// Queue the reduction of `count` vertices (`stride_floats` floats each,
/// position first) into a 32-byte buffer that can be mapped.
pub(crate) fn encode(
    device: &wgpu::Device,
    encoder: &mut wgpu::CommandEncoder,
    vertices: &wgpu::Buffer,
    count: u64,
    stride_floats: u32,
) -> wgpu::Buffer {
    use wgpu::util::DeviceExt;
    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("Apparition test reduce"),
        source: wgpu::ShaderSource::Wgsl(SHADER.into()),
    });
    let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: Some("Apparition test reduce"),
        layout: None,
        module: &module,
        entry_point: Some("main"),
        compilation_options: Default::default(),
        cache: None,
    });
    let initial: [u32; 8] = [u32::MAX, u32::MAX, u32::MAX, 0, 0, 0, 0, 0];
    let report = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
        label: Some("Apparition test report"),
        contents: bytemuck::cast_slice(&initial),
        usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC,
    });
    let params = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
        label: Some("Apparition test reduce params"),
        contents: bytemuck::cast_slice(&[count.min(u32::MAX as u64) as u32, stride_floats, 0, 0]),
        usage: wgpu::BufferUsages::UNIFORM,
    });
    let bind = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("Apparition test reduce"),
        layout: &pipeline.get_bind_group_layout(0),
        entries: &[
            wgpu::BindGroupEntry { binding: 0, resource: vertices.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 1, resource: params.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 2, resource: report.as_entire_binding() },
        ],
    });
    let groups = count.div_ceil(256).max(1);
    let x = groups.min(65535) as u32;
    let y = groups.div_ceil(65535) as u32;
    {
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Apparition test reduce"), timestamp_writes: None });
        pass.set_pipeline(&pipeline);
        pass.set_bind_group(0, &bind, &[]);
        pass.dispatch_workgroups(x, y, 1);
    }
    let readback = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("Apparition test report readback"),
        size: REPORT_BYTES,
        usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    encoder.copy_buffer_to_buffer(&report, 0, &readback, 0, REPORT_BYTES);
    readback
}

/// The report from the 32 bytes the GPU wrote.
pub(crate) fn decode(words: &[u32], vertices: u64) -> MeshReport {
    let bad = words[6] as u64;
    let origin = words[7] as u64;
    let any_finite = bad < vertices;
    MeshReport {
        vertices,
        finite: bad == 0,
        min: if any_finite { [unkey(words[0]), unkey(words[1]), unkey(words[2])] } else { [f32::MAX; 3] },
        max: if any_finite { [unkey(words[3]), unkey(words[4]), unkey(words[5])] } else { [f32::MIN; 3] },
        at_origin: origin as f32 / vertices.max(1) as f32,
    }
}

/// Map a report buffer, polling until `deadline`.
pub(crate) fn read(device: &wgpu::Device, readback: &wgpu::Buffer, vertices: u64, deadline: std::time::Instant) -> Result<MeshReport, String> {
    let slice = readback.slice(..);
    let (tx, rx) = std::sync::mpsc::channel();
    slice.map_async(wgpu::MapMode::Read, move |r| {
        let _ = tx.send(r);
    });
    loop {
        let _ = device.poll(wgpu::PollType::Poll);
        match rx.recv_timeout(std::time::Duration::from_millis(2)) {
            Ok(result) => {
                result.map_err(|e| e.to_string())?;
                break;
            }
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) if std::time::Instant::now() < deadline => {}
            Err(_) => return Err("the GPU test did not finish in time".to_string()),
        }
    }
    let report = {
        let data = slice.get_mapped_range().map_err(|e| e.to_string())?;
        decode(bytemuck::cast_slice(&data), vertices)
    };
    readback.unmap();
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use wgpu::util::DeviceExt;

    /// The CPU reference the test used before (rpc.rs walked the copy).
    fn cpu_reference(floats: &[f32]) -> MeshReport {
        let used = (floats.len() / 8) as u64;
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
    }

    fn gpu_report(gpu: &crate::ghost_forge::TestGpu, floats: &[f32]) -> MeshReport {
        let buffer = gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: None,
            contents: bytemuck::cast_slice(floats),
            usage: wgpu::BufferUsages::STORAGE,
        });
        let mut encoder = gpu.device.create_command_encoder(&Default::default());
        let readback = encode(&gpu.device, &mut encoder, &buffer, (floats.len() / 8) as u64, 8);
        gpu.queue.submit([encoder.finish()]);
        read(&gpu.device, &readback, (floats.len() / 8) as u64, std::time::Instant::now() + std::time::Duration::from_secs(10)).unwrap()
    }

    fn same_bounds(a: &MeshReport, b: &MeshReport) -> bool {
        a.vertices == b.vertices && a.finite == b.finite && a.min == b.min && a.max == b.max
    }

    /// WGSL lets a GPU flush denormals to zero (WARP does, Metal does not),
    /// and WARP flushes them in arithmetic but not in a bit test, so a
    /// denormal-only vertex can be flushed in the bounds and still not count
    /// as sitting at the origin. The GPU result must match the CPU reference
    /// with denormals kept or flushed, for the bounds and for the origin
    /// share independently. Everything else must match exactly.
    fn same(gpu: &MeshReport, floats: &[f32]) {
        let exact = cpu_reference(floats);
        let flushed: Vec<f32> = floats.iter().map(|x| if x.is_subnormal() { 0.0f32.copysign(*x) } else { *x }).collect();
        let ftz = cpu_reference(&flushed);
        let bounds = same_bounds(gpu, &exact) || same_bounds(gpu, &ftz);
        let origin = (gpu.at_origin - exact.at_origin).abs() < 1e-6 || (gpu.at_origin - ftz.at_origin).abs() < 1e-6;
        assert!(bounds && origin, "gpu {gpu:?}\nreference {exact:?}\nflushed {ftz:?}");
    }

    #[test]
    fn gpu_reduction_matches_the_cpu_reference() {
        let Some(gpu) = crate::ghost_forge::test_gpu() else { return };
        let vertex = |x: f32, y: f32, z: f32| [x, y, z, 1.0, 0.0, 0.0, 0.0, 0.0];
        let mut cases: Vec<Vec<f32>> = Vec::new();
        // Ordinary shape, negative and positive.
        cases.push((0..1000).flat_map(|i| vertex((i as f32 * 0.37).sin() * 2.0, -1.5 + i as f32 * 0.003, (i as f32).cos())).collect());
        // NaN and infinity mixed in (left out of bounds), zero-area (all at origin, -0 too).
        let mut bad: Vec<f32> = (0..700).flat_map(|i| vertex(i as f32 * 0.01, 0.5, -0.25)).collect();
        bad.extend(vertex(f32::NAN, 0.0, 0.0));
        bad.extend(vertex(1.0, f32::INFINITY, 0.0));
        bad.extend(vertex(0.0, 0.0, f32::NEG_INFINITY));
        cases.push(bad);
        cases.push((0..300).flat_map(|i| if i % 2 == 0 { vertex(0.0, 0.0, 0.0) } else { vertex(-0.0, 0.0, -0.0) }).collect());
        // Extreme coordinates.
        cases.push(vec![vertex(f32::MAX, -f32::MAX, 1e-38), vertex(-3.0e38, 3.0e38, -1e-38), vertex(1e-45, -1e-45, 0.0)].concat());
        // Every vertex broken.
        cases.push(vec![vertex(f32::NAN, f32::NAN, f32::NAN), vertex(f32::INFINITY, 0.0, 0.0)].concat());
        // More than one 65535-group row of workgroups is not needed for
        // correctness here, but several workgroups are.
        cases.push((0..70_000).flat_map(|i| vertex(i as f32, -(i as f32), 0.5)).collect());
        for floats in &cases {
            same(&gpu_report(&gpu, floats), floats);
        }
    }
}
