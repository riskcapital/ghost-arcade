//! A depth image as Forge geometry: a performer from a LiDAR or depth
//! camera.
//!
//! A compute pass reads the depth texture (R32Float, metres along the
//! sensor's view axis, 0 = no return) and writes a grid mesh in the sensor's
//! space: one vertex per texel with a normal from its neighbours, and two
//! triangles per texel quad unless a corner has no return or the quad spans
//! a depth edge (then it collapses). The result is an ordinary `GpuMesh`:
//! it writes depth and lit surfaces into the G-buffer (so particles behind
//! the performer are hidden) and draws into the beams' shadow maps (so the
//! performer casts a volumetric shadow through the haze).

use super::gbuffer::{GpuMesh, VERTEX_BYTES};

const SHADER: &str = r#"
struct Params { size: vec4u, lens: vec4f };

@group(0) @binding(0) var depth_tex: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> verts: array<f32>;
@group(0) @binding(2) var<storage, read_write> indices: array<u32>;
@group(0) @binding(3) var<uniform> params: Params;

fn depth_at(x: i32, y: i32) -> f32 {
    let size = vec2i(params.size.xy);
    let d = textureLoad(depth_tex, clamp(vec2i(x, y), vec2i(0), size - 1), 0).r;
    if (d < params.lens.z || d > params.lens.w) { return 0.0; }
    return d;
}

// Sensor space: x right, y up, looking down -z. lens.xy: tan of the half
// field of view across and down.
fn position(x: i32, y: i32, d: f32) -> vec3f {
    let size = vec2f(params.size.xy);
    let ndc = (vec2f(f32(x), f32(y)) + 0.5) / size * 2.0 - 1.0;
    return vec3f(ndc.x * params.lens.x * d, -ndc.y * params.lens.y * d, -d);
}

@compute @workgroup_size(8, 8)
fn build(@builtin(global_invocation_id) id: vec3u) {
    let w = params.size.x;
    let h = params.size.y;
    if (id.x >= w || id.y >= h) { return; }
    let x = i32(id.x);
    let y = i32(id.y);
    let d = depth_at(x, y);
    let p = position(x, y, d);
    // Neighbours on each side; fall back to this texel at an edge.
    let dr = select(d, depth_at(x + 1, y), depth_at(x + 1, y) > 0.0);
    let dl = select(d, depth_at(x - 1, y), depth_at(x - 1, y) > 0.0);
    let dd = select(d, depth_at(x, y + 1), depth_at(x, y + 1) > 0.0);
    let du = select(d, depth_at(x, y - 1), depth_at(x, y - 1) > 0.0);
    let tx = position(x + 1, y, dr) - position(x - 1, y, dl);
    let ty = position(x, y - 1, du) - position(x, y + 1, dd);
    var n = cross(tx, ty);
    if (dot(n, n) < 1e-12) { n = vec3f(0.0, 0.0, 1.0); }
    n = normalize(n);
    if (n.z < 0.0) { n = -n; }
    let v = (id.y * w + id.x) * 8u;
    verts[v + 0u] = p.x; verts[v + 1u] = p.y; verts[v + 2u] = p.z; verts[v + 3u] = 0.0;
    verts[v + 4u] = n.x; verts[v + 5u] = n.y; verts[v + 6u] = n.z; verts[v + 7u] = 0.0;
    if (id.x + 1u >= w || id.y + 1u >= h) { return; }
    let q = (id.y * (w - 1u) + id.x) * 6u;
    let d10 = depth_at(x + 1, y);
    let d01 = depth_at(x, y + 1);
    let d11 = depth_at(x + 1, y + 1);
    let lo = min(min(d, d10), min(d01, d11));
    let hi = max(max(d, d10), max(d01, d11));
    // params.lens is (tan x, tan y, near, far); size.z: depth edge, mm per m.
    let edge = f32(params.size.z) * 0.001 * lo;
    let i00 = id.y * w + id.x;
    if (lo > 0.0 && hi - lo < edge) {
        indices[q + 0u] = i00; indices[q + 1u] = i00 + w; indices[q + 2u] = i00 + 1u;
        indices[q + 3u] = i00 + 1u; indices[q + 4u] = i00 + w; indices[q + 5u] = i00 + w + 1u;
    } else {
        for (var k = 0u; k < 6u; k++) { indices[q + k] = i00; }
    }
}
"#;

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct Params {
    size: [u32; 4],
    lens: [f32; 4],
}

/// The sensor: field of view, the depth range it trusts, and how large a
/// jump between neighbours (per metre of depth) still counts as one surface.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct DepthLens {
    pub(crate) fov_x: f32,
    pub(crate) fov_y: f32,
    pub(crate) near: f32,
    pub(crate) far: f32,
    pub(crate) edge: f32,
}

impl Default for DepthLens {
    fn default() -> Self {
        // An iPhone LiDAR / Kinect-class sensor.
        Self { fov_x: 1.2, fov_y: 0.95, near: 0.2, far: 8.0, edge: 0.08 }
    }
}

pub(crate) struct DepthSilhouette {
    pub(crate) mesh: GpuMesh,
    pub(crate) width: u32,
    pub(crate) height: u32,
    depth: wgpu::Texture,
    params: wgpu::Buffer,
    pipeline: wgpu::ComputePipeline,
    group: wgpu::BindGroup,
}

impl DepthSilhouette {
    pub(crate) fn new(device: &wgpu::Device, width: u32, height: u32) -> Self {
        let (width, height) = (width.max(2), height.max(2));
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Depth Silhouette"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::COMPUTE,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: false },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                storage(1),
                storage(2),
                super::uniform_layout_entry(3, wgpu::ShaderStages::COMPUTE),
            ],
        });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Forge Depth Silhouette"),
            source: wgpu::ShaderSource::Wgsl(SHADER.into()),
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: None,
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("Forge Depth Silhouette"),
            layout: Some(&pipeline_layout),
            module: &module,
            entry_point: Some("build"),
            compilation_options: Default::default(),
            cache: None,
        });
        let depth = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Forge Depth Image"),
            size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::R32Float,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        });
        let index_count = (width - 1) * (height - 1) * 6;
        let buffer = |label, size: u64, usage| device.create_buffer(&wgpu::BufferDescriptor {
            label: Some(label),
            size,
            usage: usage | wgpu::BufferUsages::STORAGE,
            mapped_at_creation: false,
        });
        let mesh = GpuMesh {
            vertices: buffer("Forge Depth Vertices", (width * height) as u64 * VERTEX_BYTES, wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_SRC),
            indices: buffer("Forge Depth Indices", index_count as u64 * 4, wgpu::BufferUsages::INDEX),
            index_count,
            generation: 0,
        };
        let params = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge Depth Params"),
            size: std::mem::size_of::<Params>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let view = depth.create_view(&Default::default());
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Forge Depth Silhouette"),
            layout: &layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(&view) },
                wgpu::BindGroupEntry { binding: 1, resource: mesh.vertices.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 2, resource: mesh.indices.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 3, resource: params.as_entire_binding() },
            ],
        });
        Self { mesh, width, height, depth, params, pipeline, group }
    }

    /// Upload a depth frame (`width * height` metres, row-major, 0 = none).
    pub(crate) fn upload(&self, queue: &wgpu::Queue, depth: &[f32], lens: &DepthLens) {
        let texels = (self.width * self.height) as usize;
        if depth.len() < texels {
            return;
        }
        queue.write_texture(
            self.depth.as_image_copy(),
            bytemuck::cast_slice(&depth[..texels]),
            wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(self.width * 4), rows_per_image: None },
            wgpu::Extent3d { width: self.width, height: self.height, depth_or_array_layers: 1 },
        );
        let params = Params {
            size: [self.width, self.height, (lens.edge * 1000.0) as u32, 0],
            lens: [(lens.fov_x * 0.5).tan(), (lens.fov_y * 0.5).tan(), lens.near, lens.far],
        };
        queue.write_buffer(&self.params, 0, bytemuck::bytes_of(&params));
    }

    /// Rebuild the mesh from the uploaded depth.
    pub(crate) fn encode(&self, encoder: &mut wgpu::CommandEncoder) {
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Forge Depth Silhouette"), timestamp_writes: None });
        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, &self.group, &[]);
        pass.dispatch_workgroups(self.width.div_ceil(8), self.height.div_ceil(8), 1);
    }
}

fn storage(binding: u32) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::COMPUTE,
        ty: wgpu::BindingType::Buffer {
            ty: wgpu::BufferBindingType::Storage { read_only: false },
            has_dynamic_offset: false,
            min_binding_size: None,
        },
        count: None,
    }
}

/// A synthetic performer (head, torso, arms, legs) `distance` metres from
/// the sensor, for tests and stills: depth in metres, 0 where nothing is.
pub(crate) fn synthetic_performer(width: u32, height: u32, distance: f32) -> Vec<f32> {
    let mut out = vec![0.0f32; (width * height) as usize];
    let lens = DepthLens::default();
    let (tx, ty) = ((lens.fov_x * 0.5).tan(), (lens.fov_y * 0.5).tan());
    // Body parts as capsules in metres on the plane `distance` away: (a, b, radius).
    let parts: [([f32; 2], [f32; 2], f32); 7] = [
        ([0.0, 0.62], [0.0, 0.62], 0.11),   // head
        ([0.0, 0.42], [0.0, -0.05], 0.18),  // torso
        ([-0.2, 0.38], [-0.48, 0.02], 0.055), // left arm
        ([0.2, 0.38], [0.5, 0.62], 0.055),  // right arm, raised
        ([-0.09, -0.1], [-0.16, -0.86], 0.075), // left leg
        ([0.09, -0.1], [0.2, -0.86], 0.075), // right leg
        ([0.0, 0.0], [0.0, 0.12], 0.17),   // hips
    ];
    for y in 0..height {
        for x in 0..width {
            let ndc = [((x as f32 + 0.5) / width as f32) * 2.0 - 1.0, ((y as f32 + 0.5) / height as f32) * 2.0 - 1.0];
            let p = [ndc[0] * tx * distance, -ndc[1] * ty * distance];
            let mut best = f32::MAX;
            for (a, b, r) in parts {
                let ab = [b[0] - a[0], b[1] - a[1]];
                let ap = [p[0] - a[0], p[1] - a[1]];
                let len2 = (ab[0] * ab[0] + ab[1] * ab[1]).max(1e-9);
                let t = ((ap[0] * ab[0] + ap[1] * ab[1]) / len2).clamp(0.0, 1.0);
                let d = [ap[0] - ab[0] * t, ap[1] - ab[1] * t];
                let dist = (d[0] * d[0] + d[1] * d[1]).sqrt();
                if dist < r {
                    // Rounded: the surface bulges toward the sensor.
                    let bulge = (r * r - dist * dist).sqrt();
                    best = best.min(distance - bulge);
                }
            }
            if best < f32::MAX {
                out[(y * width + x) as usize] = best;
            }
        }
    }
    out
}
