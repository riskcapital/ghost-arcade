//! The inside of a voxelized model, for filling it with liquid.
//!
//! A model voxelizes as a shell (`d - shell`, `d` the distance to its
//! nearest triangle): models are rarely sealed, so ray parity is no use.
//! Its inside is what the outside cannot reach through the open voxels:
//!
//! 1. seed: open voxels (outside the shell) on the grid's border are out;
//! 2. sweeps: rows along x, y and z, both ways, carry "out" through open
//!    voxels; a few rounds reach round corners and under overhangs;
//! 3. resolve: the field becomes the cavity's (free space inside the
//!    model, everything else solid);
//! 4. parts: a model of separate closed parts (a robot's head and body)
//!    has an inside per part. Each inside voxel takes the smallest index
//!    in its part (the same sweeps), the parts are sized, and the spout
//!    goes at the top of the biggest, near its middle and clear of the
//!    wall. That part's size is what the fill measures.
//!
//! Drawn hollow (`|c + shell| - shell`) the same field is the model's skin
//! as a glass shell.

use wgpu::util::DeviceExt;

/// `CavityPasses::result`: biggest part, pick, all inside, _ (u32 each).
pub(crate) const RESULT_BYTES: u64 = 16;

/// Rounds of the six sweeps.
const ROUNDS: u32 = 4;

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct CavityUniforms {
    /// shell m, clearance m (the spout's distance from the wall), _, _
    a: [f32; 4],
    /// sweep axis, direction (0 forward, 1 back), mode (0 outside, 1 parts), _
    b: [u32; 4],
}

const SHADER: &str = r#"
struct Cavity { a: vec4f, b: vec4u };
@group(0) @binding(0) var<uniform> vol: Volume;
@group(0) @binding(1) var<uniform> cp: Cavity;
@group(0) @binding(2) var<storage, read_write> field: array<f32>;
@group(0) @binding(3) var<storage, read_write> label: array<u32>;
// biggest part's voxel count, packed spout pick (score << 25 | voxel),
// all inside voxels, _
@group(0) @binding(4) var<storage, read_write> result: array<atomic<u32>, 4>;
// voxels in each part, at its smallest index
@group(0) @binding(5) var<storage, read_write> sizes: array<atomic<u32>>;

const NONE: u32 = 0xffffffffu;

fn dims() -> vec3u { return vol.dims.xyz; }
fn index_of(c: vec3u) -> u32 { return c.x + dims().x * (c.y + dims().y * c.z); }
fn open(i: u32) -> bool { return field[i] > 0.0; }

@compute @workgroup_size(64)
fn seed(@builtin(global_invocation_id) gid: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let d = dims();
    let i = gid.x + gid.y * groups.x * 64u;
    if (i >= d.x * d.y * d.z) { return; }
    if (i == 0u) {
        atomicStore(&result[0], 0u);
        atomicStore(&result[1], 0u);
        atomicStore(&result[2], 0u);
    }
    let c = vec3u(i % d.x, (i / d.x) % d.y, i / (d.x * d.y));
    let border = any(c == vec3u(0u)) || any(c == d - 1u);
    label[i] = select(0u, 1u, border && open(i));
}

// One thread a row along `cp.b.x`, walked forward or back.
@compute @workgroup_size(8, 8)
fn sweep(@builtin(global_invocation_id) id: vec3u) {
    let d = dims();
    let axis = cp.b.x;
    let n = d[axis];
    let u = (axis + 1u) % 3u;
    let v = (axis + 2u) % 3u;
    if (id.x >= d[u] || id.y >= d[v]) { return; }
    var carry = false;
    var least = NONE;
    for (var k = 0u; k < n; k++) {
        let s = select(k, n - 1u - k, cp.b.y == 1u);
        // Built with selects, not by writing c[axis]: a local vector written
        // at a dynamic index does not compile under D3D12's FXC (X3500).
        let lane = vec3u(0u, 1u, 2u);
        let c = select(vec3u(0u), vec3u(s), lane == vec3u(axis))
            + select(vec3u(0u), vec3u(id.x), lane == vec3u(u))
            + select(vec3u(0u), vec3u(id.y), lane == vec3u(v));
        let i = index_of(c);
        if (!open(i)) { carry = false; least = NONE; continue; }
        if (cp.b.z == 1u) {
            // Parts: the smallest index along the run (the field is
            // the cavity's now: open is inside).
            least = min(least, label[i]);
            label[i] = least;
        } else if (label[i] == 1u) { carry = true; } else if (carry) { label[i] = 1u; }
    }
}

@compute @workgroup_size(64)
fn parts_seed(@builtin(global_invocation_id) gid: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let d = dims();
    let i = gid.x + gid.y * groups.x * 64u;
    if (i >= d.x * d.y * d.z) { return; }
    label[i] = select(NONE, i, open(i));
}

@compute @workgroup_size(64)
fn parts_size(@builtin(global_invocation_id) gid: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let d = dims();
    let i = gid.x + gid.y * groups.x * 64u;
    if (i >= d.x * d.y * d.z || !open(i)) { return; }
    atomicAdd(&sizes[label[i]], 1u);
    atomicAdd(&result[2], 1u);
}

// A solid that is signed already (a logo slab): its inside, less the
// wall, is the room.
@compute @workgroup_size(64)
fn resolve_signed(@builtin(global_invocation_id) gid: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let d = dims();
    let i = gid.x + gid.y * groups.x * 64u;
    if (i >= d.x * d.y * d.z) { return; }
    if (i == 0u) {
        atomicStore(&result[0], 0u);
        atomicStore(&result[1], 0u);
        atomicStore(&result[2], 0u);
    }
    field[i] = -field[i] - cp.a.x;
}

@compute @workgroup_size(64)
fn parts_biggest(@builtin(global_invocation_id) gid: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let d = dims();
    let i = gid.x + gid.y * groups.x * 64u;
    if (i >= d.x * d.y * d.z || !open(i)) { return; }
    atomicMax(&result[0], atomicLoad(&sizes[label[i]]));
}

@compute @workgroup_size(64)
fn pick(@builtin(global_invocation_id) gid: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let d = dims();
    let i = gid.x + gid.y * groups.x * 64u;
    if (i >= d.x * d.y * d.z || field[i] < cp.a.y) { return; }
    if (atomicLoad(&sizes[label[i]]) != atomicLoad(&result[0])) { return; }
    let c = vec3u(i % d.x, (i / d.x) % d.y, i / (d.x * d.y));
    // High and near the middle column: quarter cells, kept positive.
    let mid = vec2f(f32(d.x), f32(d.z)) * 0.5;
    let score = f32(c.y) - 0.5 * length(vec2f(f32(c.x), f32(c.z)) - mid) + 256.0;
    // 7 bits of score (4 cells a step) over a 25-bit voxel index: glass
    // grids up to 32M voxels (matter_layer.rs FILL_GRID).
    let q = u32(clamp(score * 0.25, 0.0, 127.0));
    atomicMax(&result[1], (q << 25u) | (i & 0x1ffffffu));
}

@compute @workgroup_size(64)
fn resolve(@builtin(global_invocation_id) gid: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let d = dims();
    let i = gid.x + gid.y * groups.x * 64u;
    if (i >= d.x * d.y * d.z) { return; }
    let s = field[i];
    let shell = cp.a.x;
    let inside = s > 0.0 && label[i] == 0u;
    // Inside: the distance to the wall's inner face (free space); else
    // solid, as deep as the wall's outer face is.
    field[i] = select(-(s + 2.0 * shell), s, inside);
}
"#;

pub(crate) struct CavityPasses {
    layout: wgpu::BindGroupLayout,
    seed: wgpu::ComputePipeline,
    sweep: wgpu::ComputePipeline,
    resolve: wgpu::ComputePipeline,
    resolve_signed: wgpu::ComputePipeline,
    parts_seed: wgpu::ComputePipeline,
    parts_size: wgpu::ComputePipeline,
    parts_biggest: wgpu::ComputePipeline,
    pick: wgpu::ComputePipeline,
    /// Part sizes (u32 a voxel), made for the grid it last measured.
    sizes: Option<wgpu::Buffer>,
    /// Count and pick, then copied out for the CPU.
    pub(crate) result: wgpu::Buffer,
}

impl CavityPasses {
    pub(crate) fn new(device: &wgpu::Device) -> Self {
        let storage = |binding| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::COMPUTE,
            ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: false }, has_dynamic_offset: false, min_binding_size: None },
            count: None,
        };
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Cavity"),
            entries: &[
                super::uniform_layout_entry(0, wgpu::ShaderStages::COMPUTE),
                super::uniform_layout_entry(1, wgpu::ShaderStages::COMPUTE),
                storage(2),
                storage(3),
                storage(4),
                storage(5),
            ],
        });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Forge Cavity"),
            source: wgpu::ShaderSource::Wgsl(format!("{}{SHADER}", super::sdf_volume::VOLUME_STRUCT).into()),
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: None, bind_group_layouts: &[Some(&layout)], immediate_size: 0 });
        let compute = |entry: &str| {
            device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: Some(entry),
                layout: Some(&pipeline_layout),
                module: &module,
                entry_point: Some(entry),
                compilation_options: Default::default(),
                cache: None,
            })
        };
        Self {
            seed: compute("seed"),
            sweep: compute("sweep"),
            resolve: compute("resolve"),
            resolve_signed: compute("resolve_signed"),
            parts_seed: compute("parts_seed"),
            parts_size: compute("parts_size"),
            parts_biggest: compute("parts_biggest"),
            pick: compute("pick"),
            sizes: None,
            result: device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("Forge Cavity Result"),
                size: RESULT_BYTES,
                usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC,
                mapped_at_creation: false,
            }),
            layout,
        }
    }

    /// Turn a shell field (`field`, f32 a voxel over the volume
    /// `volume_uniforms` describes) into its cavity's; `labels` is scratch
    /// (u32 a voxel). The count and pick land in `result`. `signed`: the
    /// field is a solid's signed distance (a logo slab), its inside the room.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn encode(
        &mut self,
        device: &wgpu::Device,
        encoder: &mut wgpu::CommandEncoder,
        volume_uniforms: &wgpu::Buffer,
        field: &wgpu::Buffer,
        labels: &wgpu::Buffer,
        dims: [u32; 3],
        shell: f32,
        clearance: f32,
        signed: bool,
    ) {
        let voxels = dims[0] * dims[1] * dims[2];
        if self.sizes.as_ref().is_none_or(|b| b.size() != voxels as u64 * 4) {
            self.sizes = Some(device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("Forge Cavity Part Sizes"),
                size: voxels as u64 * 4,
                usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            }));
        }
        let sizes = self.sizes.as_ref().expect("made above");
        encoder.clear_buffer(sizes, 0, None);
        let group = |axis: u32, back: u32, mode: u32| {
            let uniforms = CavityUniforms { a: [shell, clearance, 0.0, 0.0], b: [axis, back, mode, 0] };
            let buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("Forge Cavity Uniforms"),
                contents: bytemuck::bytes_of(&uniforms),
                usage: wgpu::BufferUsages::UNIFORM,
            });
            device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: None,
                layout: &self.layout,
                entries: &[
                    wgpu::BindGroupEntry { binding: 0, resource: volume_uniforms.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 1, resource: buffer.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 2, resource: field.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 3, resource: labels.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 4, resource: self.result.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 5, resource: sizes.as_entire_binding() },
                ],
            })
        };
        let groups = voxels.div_ceil(64);
        let (gx, gy) = (groups.min(65_535), groups.div_ceil(65_535));
        let slot = crate::pass_timing::slot("matter-cavity");
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Forge Cavity"), timestamp_writes: crate::pass_timing::compute_writes(&slot) });
        let first = group(0, 0, 0);
        let sweeps = |pass: &mut wgpu::ComputePass, mode: u32| {
            pass.set_pipeline(&self.sweep);
            for _ in 0..ROUNDS {
                for axis in 0..3u32 {
                    let (u, v) = ((axis + 1) % 3, (axis + 2) % 3);
                    for back in 0..2 {
                        let g = group(axis, back, mode);
                        pass.set_bind_group(0, &g, &[]);
                        pass.dispatch_workgroups(dims[u as usize].div_ceil(8), dims[v as usize].div_ceil(8), 1);
                    }
                }
            }
        };
        pass.set_bind_group(0, &first, &[]);
        if signed {
            pass.set_pipeline(&self.resolve_signed);
            pass.dispatch_workgroups(gx, gy, 1);
        } else {
            pass.set_pipeline(&self.seed);
            pass.dispatch_workgroups(gx, gy, 1);
            sweeps(&mut pass, 0);
            pass.set_bind_group(0, &first, &[]);
            pass.set_pipeline(&self.resolve);
            pass.dispatch_workgroups(gx, gy, 1);
        }
        pass.set_pipeline(&self.parts_seed);
        pass.dispatch_workgroups(gx, gy, 1);
        sweeps(&mut pass, 1);
        pass.set_bind_group(0, &first, &[]);
        for step in [&self.parts_size, &self.parts_biggest, &self.pick] {
            pass.set_pipeline(step);
            pass.dispatch_workgroups(gx, gy, 1);
        }
    }
}

/// The count and pick unpacked: the biggest part's voxels and the spout's voxel.
pub(crate) fn unpack(raw: [u32; 2], dims: [u32; 3]) -> (u32, Option<[u32; 3]>) {
    let pick = (raw[1] != 0).then(|| {
        let i = raw[1] & 0x1ff_ffff;
        [i % dims[0], (i / dims[0]) % dims[1], i / (dims[0] * dims[1])]
    });
    (raw[0], pick)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ghost_forge::test_gpu;

    /// Two sealed boxes as voxelized shells (distance to the skin, less the
    /// shell, measured three voxels out): the big one's inside is the fill,
    /// the outside and the walls are solid.
    #[test]
    fn a_shell_has_an_inside_and_the_spout_is_in_the_biggest_part() {
        let Some(gpu) = test_gpu() else {
            eprintln!("no GPU adapter: skipped");
            return;
        };
        let dims = [32u32, 28, 24];
        let shell = 0.5_f32;
        // Boxes in voxel units (centre, half size): a big one, a small one.
        let boxes = [([11.0_f32, 12.0, 12.0], [7.0_f32, 8.0, 7.0]), ([26.0, 8.0, 12.0], [3.0, 3.0, 3.0])];
        let sd_box = |p: [f32; 3], c: [f32; 3], h: [f32; 3]| {
            let q: [f32; 3] = std::array::from_fn(|k| (p[k] - c[k]).abs() - h[k]);
            let out = q.iter().map(|v| v.max(0.0).powi(2)).sum::<f32>().sqrt();
            out + q[0].max(q[1]).max(q[2]).min(0.0)
        };
        let n = (dims[0] * dims[1] * dims[2]) as usize;
        let mut field = vec![0.0_f32; n];
        let mut inside = vec![[false; 2]; n];
        for z in 0..dims[2] {
            for y in 0..dims[1] {
                for x in 0..dims[0] {
                    let i = (x + dims[0] * (y + dims[1] * z)) as usize;
                    let p = [x as f32 + 0.5, y as f32 + 0.5, z as f32 + 0.5];
                    let d = boxes.map(|(c, h)| sd_box(p, c, h));
                    let unsigned = d.iter().map(|v| v.abs()).fold(f32::MAX, f32::min).min(3.0);
                    field[i] = unsigned - shell;
                    inside[i] = [d[0] < -shell, d[1] < -shell];
                }
            }
        }
        // The whole `Volume` struct: it has grown since this test was written.
        let mut volume = vec![0u8; crate::ghost_forge::sdf_volume::VOLUME_UNIFORM_BYTES];
        volume[32..44].copy_from_slice(bytemuck::cast_slice(&dims));
        use wgpu::util::DeviceExt;
        let init = |label, contents: &[u8], usage| gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some(label), contents, usage });
        let uniforms = init("volume", &volume, wgpu::BufferUsages::UNIFORM);
        let field_buf = init("field", bytemuck::cast_slice(&field), wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC);
        let labels = init("labels", &vec![0u8; n * 4], wgpu::BufferUsages::STORAGE);
        let mut passes = CavityPasses::new(&gpu.device);
        let mut encoder = gpu.device.create_command_encoder(&Default::default());
        passes.encode(&gpu.device, &mut encoder, &uniforms, &field_buf, &labels, dims, shell, 1.0, false);
        let read = |encoder: &mut wgpu::CommandEncoder, src: &wgpu::Buffer, size: u64| {
            let b = gpu.device.create_buffer(&wgpu::BufferDescriptor { label: None, size, usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
            encoder.copy_buffer_to_buffer(src, 0, &b, 0, size);
            b
        };
        let field_out = read(&mut encoder, &field_buf, (n * 4) as u64);
        let result_out = read(&mut encoder, &passes.result, RESULT_BYTES);
        gpu.queue.submit([encoder.finish()]);
        for b in [&field_out, &result_out] {
            b.slice(..).map_async(wgpu::MapMode::Read, |_| {});
        }
        gpu.device.poll(wgpu::PollType::wait_indefinitely()).expect("poll");
        let cavity: Vec<f32> = bytemuck::cast_slice(&field_out.slice(..).get_mapped_range().expect("mapped")).to_vec();
        let raw: Vec<u32> = bytemuck::cast_slice(&result_out.slice(..).get_mapped_range().expect("mapped")).to_vec();

        for i in 0..n {
            let any_inside = inside[i][0] || inside[i][1];
            assert_eq!(cavity[i] > 0.0, any_inside, "voxel {i}: free only inside a box");
        }
        let big = inside.iter().filter(|v| v[0]).count() as u32;
        let (count, pick) = unpack([raw[0], raw[1]], dims);
        assert_eq!(count, big, "the fill measures the biggest part");
        assert_eq!(raw[2] as usize, inside.iter().filter(|v| v[0] || v[1]).count(), "and every part together");
        let c = pick.expect("a spout");
        let i = (c[0] + dims[0] * (c[1] + dims[1] * c[2])) as usize;
        assert!(inside[i][0], "the spout is in the big box: {c:?}");
        assert!(c[1] >= 16, "near its top: {c:?}");
        assert!(gpu.errors.lock().unwrap().is_empty(), "{:?}", gpu.errors.lock().unwrap());
    }
}
