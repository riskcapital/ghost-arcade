//! Tracing feasibility bench (ignored; run with
//! `cargo test --release ghost_forge::bench -- --ignored --nocapture`).
//!
//! One ~1M-triangle mesh, traced at 1920x1080 three ways:
//! - hardware ray query (wgpu EXPERIMENTAL_RAY_QUERY), with BLAS/TLAS
//!   build and refit times (TLAS built in its own submit after waiting on
//!   the BLAS: wgpu 30's Metal path has no barrier between them);
//! - a compute BVH tracer (CPU-built BVH in a storage buffer);
//! - an SDF raymarcher (smooth-union blobs over a rippled plane).
//!
//! Coherent rays (camera primaries) and incoherent ones (random
//! hemisphere bounces off the first hit) are timed separately.

use std::time::Instant;

use wgpu::util::DeviceExt;

fn e(binding: u32, resource: wgpu::BindingResource<'_>) -> wgpu::BindGroupEntry<'_> {
    wgpu::BindGroupEntry { binding, resource }
}

const W: u32 = 1920;
const H: u32 = 1080;
const FRAMES: u32 = 20;

fn sphere_mesh(lon: u32, lat: u32) -> (Vec<[f32; 4]>, Vec<u32>) {
    let mut v = Vec::new();
    for j in 0..=lat {
        let th = j as f32 / lat as f32 * std::f32::consts::PI;
        for i in 0..=lon {
            let ph = i as f32 / lon as f32 * std::f32::consts::TAU;
            let n = [th.sin() * ph.cos(), th.cos(), th.sin() * ph.sin()];
            let r = 1.0 + 0.08 * (ph * 7.0).sin() * (th * 9.0).sin() + 0.03 * (ph * 31.0 + th * 17.0).sin();
            v.push([n[0] * r, n[1] * r + 1.0, n[2] * r, 0.0]);
        }
    }
    let mut idx = Vec::new();
    let row = lon + 1;
    for j in 0..lat {
        for i in 0..lon {
            let a = j * row + i;
            idx.extend_from_slice(&[a, a + row, a + 1, a + 1, a + row, a + row + 1]);
        }
    }
    // A ground quad, so bounce rays have something below.
    let base = v.len() as u32;
    for (x, z) in [(-20.0, -20.0), (20.0, -20.0), (20.0, 20.0), (-20.0, 20.0)] {
        v.push([x, 0.0, z, 0.0]);
    }
    idx.extend_from_slice(&[base, base + 2, base + 1, base, base + 3, base + 2]);
    (v, idx)
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct Node {
    min: [f32; 3],
    left_or_first: u32,
    max: [f32; 3],
    count: u32,
}

/// Median-split BVH (largest centroid axis), leaves of up to 4 triangles.
/// Triangle order is rewritten into `order`.
fn build_bvh(v: &[[f32; 4]], idx: &[u32]) -> (Vec<Node>, Vec<u32>) {
    let tris = idx.len() / 3;
    let centroid: Vec<[f32; 3]> = (0..tris)
        .map(|t| {
            let p = |k| v[idx[t * 3 + k] as usize];
            std::array::from_fn(|a| (p(0)[a] + p(1)[a] + p(2)[a]) / 3.0)
        })
        .collect();
    let mut order: Vec<u32> = (0..tris as u32).collect();
    let mut nodes = vec![Node { min: [0.0; 3], left_or_first: 0, max: [0.0; 3], count: 0 }];
    let mut stack = vec![(0usize, 0usize, tris)];
    while let Some((node, start, end)) = stack.pop() {
        let mut lo = [f32::MAX; 3];
        let mut hi = [f32::MIN; 3];
        let mut clo = [f32::MAX; 3];
        let mut chi = [f32::MIN; 3];
        for &t in &order[start..end] {
            for k in 0..3 {
                let p = v[idx[t as usize * 3 + k] as usize];
                for a in 0..3 {
                    lo[a] = lo[a].min(p[a]);
                    hi[a] = hi[a].max(p[a]);
                }
            }
            let c = centroid[t as usize];
            for a in 0..3 {
                clo[a] = clo[a].min(c[a]);
                chi[a] = chi[a].max(c[a]);
            }
        }
        nodes[node].min = lo;
        nodes[node].max = hi;
        if end - start <= 4 {
            nodes[node].left_or_first = start as u32;
            nodes[node].count = (end - start) as u32;
            continue;
        }
        let axis = (0..3).max_by(|&a, &b| (chi[a] - clo[a]).total_cmp(&(chi[b] - clo[b]))).unwrap();
        let mid = (start + end) / 2;
        order[start..end].select_nth_unstable_by(mid - start, |&a, &b| {
            centroid[a as usize][axis].total_cmp(&centroid[b as usize][axis])
        });
        let left = nodes.len();
        nodes.push(Node { min: [0.0; 3], left_or_first: 0, max: [0.0; 3], count: 0 });
        nodes.push(Node { min: [0.0; 3], left_or_first: 0, max: [0.0; 3], count: 0 });
        nodes[node].left_or_first = left as u32;
        stack.push((left, start, mid));
        stack.push((left + 1, mid, end));
    }
    (nodes, order)
}

const COMMON: &str = r#"
struct Params { mode: u32, frame: u32, pad0: u32, pad1: u32 };
@group(0) @binding(0) var<storage, read_write> out_t: array<f32>;
@group(0) @binding(1) var<uniform> params: Params;

fn hash(x: u32) -> u32 {
    var h = x * 747796405u + 2891336453u;
    h = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u;
    return (h >> 22u) ^ h;
}
fn rnd(s: ptr<function, u32>) -> f32 { *s = hash(*s); return f32(*s) / 4294967295.0; }

fn camera_ray(id: vec2u) -> array<vec3f, 2> {
    let uv = (vec2f(id) + 0.5) / vec2f(1920.0, 1080.0) * 2.0 - 1.0;
    let o = vec3f(0.0, 1.3, 3.6);
    let d = normalize(vec3f(uv.x * 1.777 * 0.45, -uv.y * 0.45 - 0.08, -1.0));
    return array(o, d);
}

fn hemisphere(n: vec3f, s: ptr<function, u32>) -> vec3f {
    let u = rnd(s); let v = rnd(s);
    let r = sqrt(u); let a = 6.2831853 * v;
    let t = normalize(select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(n.x) > 0.9));
    let tx = normalize(cross(t, n));
    let ty = cross(n, tx);
    return normalize(tx * r * cos(a) + ty * r * sin(a) + n * sqrt(1.0 - u));
}
"#;

// Shared driver: primary ray, then (mode 1) four bounce rays from the hit.
const DRIVER: &str = r#"
@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= 1920u || id.y >= 1080u) { return; }
    let ray = camera_ray(id.xy);
    var hit = trace(ray[0], ray[1]);
    var acc = hit.x;
    if (params.mode == 1u && hit.x < 1e9) {
        var s = hash(id.x * 1973u + id.y * 9277u + params.frame * 26699u);
        let p = ray[0] + ray[1] * hit.x;
        let n = hit.yzw;
        for (var i = 0; i < 4; i++) {
            let b = trace(p + n * 1e-3, hemisphere(n, &s));
            acc += min(b.x, 100.0) * 1e-3;
        }
    }
    out_t[id.y * 1920u + id.x] = acc;
}
"#;

const RAY_QUERY: &str = r#"
enable wgpu_ray_query;
@group(0) @binding(2) var acc_struct: acceleration_structure;
@group(0) @binding(3) var<storage, read> verts: array<vec4f>;
@group(0) @binding(4) var<storage, read> indices: array<u32>;

fn trace(o: vec3f, d: vec3f) -> vec4f {
    var rq: ray_query;
    rayQueryInitialize(&rq, acc_struct, RayDesc(RAY_FLAG_FORCE_OPAQUE, 0xFFu, 0.0, 1e9, o, d));
    rayQueryProceed(&rq);
    let h = rayQueryGetCommittedIntersection(&rq);
    if (h.kind == RAY_QUERY_INTERSECTION_NONE) { return vec4f(1e10, 0.0, 1.0, 0.0); }
    let i = h.primitive_index * 3u;
    let a = verts[indices[i]].xyz; let b = verts[indices[i + 1u]].xyz; let c = verts[indices[i + 2u]].xyz;
    var n = normalize(cross(b - a, c - a));
    if (dot(n, d) > 0.0) { n = -n; }
    return vec4f(h.t, n);
}
"#;

const BVH: &str = r#"
struct Node { mn: vec3f, left_or_first: u32, mx: vec3f, count: u32 };
@group(0) @binding(2) var<storage, read> nodes: array<Node>;
@group(0) @binding(3) var<storage, read> verts: array<vec4f>;
@group(0) @binding(4) var<storage, read> indices: array<u32>;
@group(0) @binding(5) var<storage, read> order: array<u32>;

fn slab(o: vec3f, inv: vec3f, mn: vec3f, mx: vec3f, tmax: f32) -> f32 {
    let t0 = (mn - o) * inv; let t1 = (mx - o) * inv;
    let lo = max(max(min(t0.x, t1.x), min(t0.y, t1.y)), min(t0.z, t1.z));
    let hi = min(min(max(t0.x, t1.x), max(t0.y, t1.y)), max(t0.z, t1.z));
    return select(1e30, lo, hi >= max(lo, 0.0) && lo < tmax);
}

fn trace(o: vec3f, d: vec3f) -> vec4f {
    let inv = 1.0 / d;
    var best = 1e10;
    var best_n = vec3f(0.0, 1.0, 0.0);
    var stack: array<u32, 40>;
    var sp = 1;
    stack[0] = 0u;
    while (sp > 0) {
        sp -= 1;
        let node = nodes[stack[sp]];
        if (node.count > 0u) {
            for (var k = 0u; k < node.count; k++) {
                let t = order[node.left_or_first + k] * 3u;
                let a = verts[indices[t]].xyz; let b = verts[indices[t + 1u]].xyz; let c = verts[indices[t + 2u]].xyz;
                let e1 = b - a; let e2 = c - a;
                let p = cross(d, e2);
                let det = dot(e1, p);
                if (abs(det) < 1e-9) { continue; }
                let f = 1.0 / det;
                let s = o - a;
                let u = f * dot(s, p);
                let q = cross(s, e1);
                let v = f * dot(d, q);
                let tt = f * dot(e2, q);
                if (u >= 0.0 && v >= 0.0 && u + v <= 1.0 && tt > 1e-4 && tt < best) {
                    best = tt;
                    best_n = normalize(cross(e1, e2));
                }
            }
            continue;
        }
        let l = node.left_or_first;
        let tl = slab(o, inv, nodes[l].mn, nodes[l].mx, best);
        let tr = slab(o, inv, nodes[l + 1u].mn, nodes[l + 1u].mx, best);
        let near = select(l + 1u, l, tl <= tr);
        let far = select(l, l + 1u, tl <= tr);
        if (max(tl, tr) < 1e29) { stack[sp] = far; sp += 1; }
        if (min(tl, tr) < 1e29) { stack[sp] = near; sp += 1; }
    }
    if (dot(best_n, d) > 0.0) { best_n = -best_n; }
    return vec4f(best, best_n);
}
"#;

const SDF: &str = r#"
fn smin(a: f32, b: f32, k: f32) -> f32 {
    let h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
    return mix(b, a, h) - k * h * (1.0 - h);
}
fn map(p: vec3f) -> f32 {
    var d = p.y - 0.03 * sin(p.x * 6.0 + 1.3) * sin(p.z * 5.0);
    var blob = length(p - vec3f(0.0, 1.0, 0.0)) - 0.8;
    for (var i = 0; i < 5; i++) {
        let a = f32(i) * 1.2566;
        let c = vec3f(cos(a) * 0.9, 1.0 + 0.4 * sin(a * 2.0), sin(a) * 0.9);
        blob = smin(blob, length(p - c) - 0.35, 0.35);
    }
    return smin(d, blob, 0.25);
}
fn trace(o: vec3f, d: vec3f) -> vec4f {
    var t = 1e-3;
    for (var i = 0; i < 128; i++) {
        let h = map(o + d * t);
        if (h < 1e-4 * t) {
            let p = o + d * t;
            let e = vec2f(1e-3, 0.0);
            let n = normalize(vec3f(map(p + e.xyy) - map(p - e.xyy), map(p + e.yxy) - map(p - e.yxy), map(p + e.yyx) - map(p - e.yyx)));
            return vec4f(t, n);
        }
        t += h;
        if (t > 60.0) { break; }
    }
    return vec4f(1e10, 0.0, 1.0, 0.0);
}
"#;

struct Gpu {
    device: wgpu::Device,
    queue: wgpu::Queue,
    rt: bool,
    name: String,
}

fn gpu() -> Gpu {
    let mut desc = wgpu::InstanceDescriptor::new_without_display_handle();
    desc.backends = wgpu::Backends::PRIMARY;
    let instance = wgpu::Instance::new(desc);
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        ..Default::default()
    }))
    .expect("adapter");
    let rt = adapter.features().contains(wgpu::Features::EXPERIMENTAL_RAY_QUERY);
    let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor {
        label: None,
        required_features: if rt { wgpu::Features::EXPERIMENTAL_RAY_QUERY } else { wgpu::Features::empty() },
        required_limits: adapter.limits(),
        // SAFETY: bench only; the experimental ray-query API is the thing measured.
        experimental_features: unsafe { wgpu::ExperimentalFeatures::enabled() },
        ..Default::default()
    }))
    .expect("device");
    let info = adapter.get_info();
    Gpu { device, queue, rt, name: format!("{} ({:?})", info.name, info.backend) }
}

fn wait(gpu: &Gpu) {
    let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
}

fn storage(gpu: &Gpu, data: &[u8], extra: wgpu::BufferUsages) -> wgpu::Buffer {
    gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
        label: None,
        contents: data,
        usage: wgpu::BufferUsages::STORAGE | extra,
    })
}

/// Milliseconds per frame for `mode` (0 primary, 1 primary + 4 bounces).
fn time_pass(gpu: &Gpu, pipeline: &wgpu::ComputePipeline, entries: &[wgpu::BindGroupEntry], params: &wgpu::Buffer, mode: u32) -> f64 {
    gpu.queue.write_buffer(params, 0, bytemuck::cast_slice(&[mode, 0u32, 0, 0]));
    let group = gpu.device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: None,
        layout: &pipeline.get_bind_group_layout(0),
        entries,
    });
    let run = |n: u32| {
        let mut encoder = gpu.device.create_command_encoder(&Default::default());
        for _ in 0..n {
            let mut pass = encoder.begin_compute_pass(&Default::default());
            pass.set_pipeline(pipeline);
            pass.set_bind_group(0, &group, &[]);
            pass.dispatch_workgroups(W.div_ceil(8), H.div_ceil(8), 1);
        }
        gpu.queue.submit([encoder.finish()]);
        wait(gpu);
    };
    run(2);
    let t = Instant::now();
    run(FRAMES);
    t.elapsed().as_secs_f64() * 1000.0 / FRAMES as f64
}

fn pipeline(gpu: &Gpu, body: &str) -> wgpu::ComputePipeline {
    let src = if body.contains("enable wgpu_ray_query") {
        format!("enable wgpu_ray_query;\n{COMMON}{}{DRIVER}", body.replace("enable wgpu_ray_query;", ""))
    } else {
        format!("{COMMON}{body}{DRIVER}")
    };
    let module = gpu.device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: None,
        source: wgpu::ShaderSource::Wgsl(src.into()),
    });
    gpu.device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: None,
        layout: None,
        module: &module,
        entry_point: Some("main"),
        compilation_options: Default::default(),
        cache: None,
    })
}

fn report(name: &str, primary_ms: f64, bounce_ms: f64) {
    let px = (W * H) as f64;
    let incoherent = (bounce_ms - primary_ms).max(1e-6);
    eprintln!(
        "[bench] {name:<22} primary {primary_ms:7.2} ms ({:6.0} Mrays/s) | +4 bounce {bounce_ms:7.2} ms (bounce rays {:6.0} Mrays/s)",
        px / primary_ms / 1000.0,
        px * 4.0 / incoherent / 1000.0
    );
}

#[test]
#[ignore]
fn tracing_feasibility() {
    let gpu = gpu();
    eprintln!("[bench] adapter {} ray_query={}", gpu.name, gpu.rt);
    let (verts, indices) = sphere_mesh(1024, 512);
    eprintln!("[bench] mesh {} triangles at {W}x{H}, {FRAMES} frames", indices.len() / 3);
    let out = gpu.device.create_buffer(&wgpu::BufferDescriptor {
        label: None,
        size: (W * H * 4) as u64,
        usage: wgpu::BufferUsages::STORAGE,
        mapped_at_creation: false,
    });
    let params = gpu.device.create_buffer(&wgpu::BufferDescriptor {
        label: None,
        size: 16,
        usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    let blas_input = wgpu::BufferUsages::BLAS_INPUT;
    let vbuf = storage(&gpu, bytemuck::cast_slice(&verts), if gpu.rt { blas_input } else { wgpu::BufferUsages::empty() });
    let ibuf = storage(&gpu, bytemuck::cast_slice(&indices), if gpu.rt { blas_input } else { wgpu::BufferUsages::empty() });

    // --- SDF raymarch
    let sdf = pipeline(&gpu, SDF);
    let base = [e(0, out.as_entire_binding()), e(1, params.as_entire_binding())];
    report("SDF raymarch (128 st)", time_pass(&gpu, &sdf, &base, &params, 0), time_pass(&gpu, &sdf, &base, &params, 1));

    // --- compute BVH
    let t = Instant::now();
    let (nodes, order) = build_bvh(&verts, &indices);
    eprintln!("[bench] CPU median BVH build {:.0} ms, {} nodes", t.elapsed().as_secs_f64() * 1000.0, nodes.len());
    let nbuf = storage(&gpu, bytemuck::cast_slice(&nodes), wgpu::BufferUsages::empty());
    let obuf = storage(&gpu, bytemuck::cast_slice(&order), wgpu::BufferUsages::empty());
    let bvh = pipeline(&gpu, BVH);
    let entries = [
        e(0, out.as_entire_binding()),
        e(1, params.as_entire_binding()),
        e(2, nbuf.as_entire_binding()),
        e(3, vbuf.as_entire_binding()),
        e(4, ibuf.as_entire_binding()),
        e(5, obuf.as_entire_binding()),
    ];
    report("compute BVH (1M tri)", time_pass(&gpu, &bvh, &entries, &params, 0), time_pass(&gpu, &bvh, &entries, &params, 1));

    if !gpu.rt {
        eprintln!("[bench] EXPERIMENTAL_RAY_QUERY not offered by this adapter");
        return;
    }
    // --- hardware ray query
    let size = wgpu::BlasTriangleGeometrySizeDescriptor {
        vertex_format: wgpu::VertexFormat::Float32x3,
        vertex_count: verts.len() as u32,
        index_format: Some(wgpu::IndexFormat::Uint32),
        index_count: Some(indices.len() as u32),
        flags: wgpu::AccelerationStructureGeometryFlags::OPAQUE,
    };
    let blas = gpu.device.create_blas(
        &wgpu::CreateBlasDescriptor {
            label: None,
            flags: wgpu::AccelerationStructureFlags::PREFER_FAST_TRACE | wgpu::AccelerationStructureFlags::ALLOW_UPDATE,
            update_mode: wgpu::AccelerationStructureUpdateMode::PreferUpdate,
        },
        wgpu::BlasGeometrySizeDescriptors::Triangles { descriptors: vec![size.clone()] },
    );
    let mut tlas = gpu.device.create_tlas(&wgpu::CreateTlasDescriptor {
        label: None,
        max_instances: 1,
        flags: wgpu::AccelerationStructureFlags::PREFER_FAST_TRACE | wgpu::AccelerationStructureFlags::ALLOW_UPDATE,
        update_mode: wgpu::AccelerationStructureUpdateMode::PreferUpdate,
    });
    let build_blas = || {
        let mut encoder = gpu.device.create_command_encoder(&Default::default());
        encoder.build_acceleration_structures(
            std::iter::once(&wgpu::BlasBuildEntry {
                blas: &blas,
                geometry: wgpu::BlasGeometries::TriangleGeometries(vec![wgpu::BlasTriangleGeometry {
                    size: &size,
                    vertex_buffer: &vbuf,
                    first_vertex: 0,
                    vertex_stride: 16,
                    index_buffer: Some(&ibuf),
                    first_index: Some(0),
                    transform_buffer: None,
                    transform_buffer_offset: None,
                }]),
            }),
            std::iter::empty(),
        );
        let t = Instant::now();
        gpu.queue.submit([encoder.finish()]);
        wait(&gpu);
        t.elapsed().as_secs_f64() * 1000.0
    };
    let first = build_blas();
    let refit = build_blas();
    tlas[0] = Some(wgpu::TlasInstance::new(&blas, [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0], 0, 0xff));
    let mut tlas_ms = 0.0;
    for _ in 0..2 {
        let mut encoder = gpu.device.create_command_encoder(&Default::default());
        encoder.build_acceleration_structures(std::iter::empty(), std::iter::once(&tlas));
        let t = Instant::now();
        gpu.queue.submit([encoder.finish()]);
        wait(&gpu);
        tlas_ms = t.elapsed().as_secs_f64() * 1000.0;
    }
    eprintln!("[bench] BLAS build {first:.1} ms, BLAS refit {refit:.1} ms, TLAS (1 instance) {tlas_ms:.2} ms");
    let rq = pipeline(&gpu, RAY_QUERY);
    let entries = [
        e(0, out.as_entire_binding()),
        e(1, params.as_entire_binding()),
        e(2, tlas.as_binding()),
        e(3, vbuf.as_entire_binding()),
        e(4, ibuf.as_entire_binding()),
    ];
    report("ray query (1M tri)", time_pass(&gpu, &rq, &entries, &params, 0), time_pass(&gpu, &rq, &entries, &params, 1));
}
