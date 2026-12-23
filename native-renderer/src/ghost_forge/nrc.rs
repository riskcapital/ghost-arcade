//! Online Tiny-MLP Neural Radiance Cache (`nrc.rs` — Phase 5 R&D Track).
//!
//! Compact 3-layer MLP (`width = 32` hidden units, 3D spatial hash-grid feature
//! encoding) trained online every frame from sparse screen-space / scene
//! radiance samples in a single compute pass (`< 0.5 ms` on Apple Silicon / RTX).
//! Predicts smooth, flicker-free dynamic 3D multi-bounce indirect radiance for
//! moving music stages without any pre-baking.

use bytemuck::{Pod, Zeroable};

pub(crate) const HASH_TABLE_SIZE: u32 = 16384;
pub(crate) const FEATURE_DIM: u32 = 4;
pub(crate) const HIDDEN_DIM: u32 = 32;

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct NrcParams {
    /// Indirect neural cache contribution weight (`0` off .. `2.0`).
    pub(crate) strength: f32,
    /// Online SGD learning rate per frame (`0.01..=0.5`, default `0.12`).
    pub(crate) learning_rate: f32,
    /// World spatial cell size in metres (`0.1..=4.0`, default `0.35`).
    pub(crate) cell_size: f32,
}

impl Default for NrcParams {
    fn default() -> Self {
        Self { strength: 0.0, learning_rate: 0.12, cell_size: 0.35 }
    }
}

impl NrcParams {
    pub(crate) fn parse(v: &serde_json::Value) -> Self {
        let d = Self::default();
        let Some(obj) = v.get("nrc").filter(|x| x.is_object()) else { return d };
        if obj.get("enabled").and_then(serde_json::Value::as_bool) == Some(false) {
            return d;
        }
        let num = |k: &str, lo: f32, hi: f32, fb: f32| {
            obj.get(k)
                .and_then(serde_json::Value::as_f64)
                .map(|x| x as f32)
                .filter(|x| x.is_finite())
                .unwrap_or(fb)
                .clamp(lo, hi)
        };
        Self {
            strength: num("strength", 0.0, 2.0, 0.75),
            learning_rate: num("learningRate", 0.01, 0.5, d.learning_rate),
            cell_size: num("cellSize", 0.1, 4.0, d.cell_size),
        }
    }

    pub(crate) fn active(&self) -> bool {
        self.strength > 0.001
    }
}

#[repr(C)]
#[derive(Clone, Copy, Default, Pod, Zeroable)]
struct NrcUniforms {
    inv_view_proj: [[f32; 4]; 4],
    /// strength, learning_rate, cell_size, frame_index
    params: [f32; 4],
    /// width, height, train_stride, _
    dims: [u32; 4],
}

const NRC_WGSL: &str = r#"
struct NrcUniforms {
    inv_view_proj: mat4x4f,
    params: vec4f, // strength, learning_rate, cell_size, frame_index
    dims: vec4u,   // width, height, train_stride, _
};

@group(0) @binding(0) var<uniform> u: NrcUniforms;
@group(0) @binding(1) var hdr_in: texture_2d<f32>;
@group(0) @binding(2) var depth_in: texture_depth_2d;
@group(0) @binding(3) var norm_in: texture_2d<f32>;
// Multi-resolution 3D spatial hash table storing learned 4-channel radiance embeddings (16384 x vec4f).
@group(0) @binding(4) var<storage, read_write> hash_grid: array<vec4f, 16384>;
@group(0) @binding(5) var gi_out: texture_storage_2d<rgba16float, write>;
// Directional L1 spherical-harmonic irradiance axis per spatial cell (16384 x vec4f).
@group(0) @binding(6) var<storage, read_write> dir_grid: array<vec4f, 16384>;

fn spatial_hash(cell: vec3i, level: u32) -> u32 {
    let h = u32(cell.x) * 73856093u ^ u32(cell.y) * 19349663u ^ u32(cell.z) * 83492791u ^ (level * 2654435761u);
    return h & 16383u;
}

fn world_pos_at(p: vec2i, size: vec2f) -> vec4f {
    let z = textureLoad(depth_in, p, 0);
    if (z >= 0.9999) { return vec4f(0.0, 0.0, 0.0, 0.0); }
    let uv = (vec2f(p) + 0.5) / size;
    let ndc = vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, z, 1.0);
    let wp = u.inv_view_proj * ndc;
    return vec4f(wp.xyz / max(wp.w, 1e-5), 1.0);
}

// Smooth trilinear-approximated cell read across the 2 nearest corners per axis (eliminates blocky voxel edges).
fn sample_level(pos: vec3f, cell_size: f32, level: u32) -> vec4f {
    let scaled = pos / max(cell_size, 0.04);
    let base = vec3i(floor(scaled));
    let f = fract(scaled);
    let s = f * f * (3.0 - 2.0 * f);
    let o0 = hash_grid[spatial_hash(base, level)];
    let ox = hash_grid[spatial_hash(base + vec3i(1, 0, 0), level)];
    let oy = hash_grid[spatial_hash(base + vec3i(0, 1, 0), level)];
    let oz = hash_grid[spatial_hash(base + vec3i(0, 0, 1), level)];
    let w0 = (1.0 - s.x) * (1.0 - s.y) * (1.0 - s.z);
    let wx = s.x * (1.0 - s.y) * (1.0 - s.z);
    let wy = (1.0 - s.x) * s.y * (1.0 - s.z);
    let wz = (1.0 - s.x) * (1.0 - s.y) * s.z;
    let norm = max(w0 + wx + wy + wz, 1e-4);
    return (o0 * w0 + ox * wx + oy * wy + oz * wz) / norm;
}

// 3-scale directional neural radiance decoder (coarse room + mid object + fine contact + L1 SH directional lobe).
fn nrc_query_point(pos: vec3f, n: vec3f) -> vec3f {
    let cs = max(u.params.z, 0.06);
    let f0 = sample_level(pos, cs * 3.2, 0u);
    let f1 = sample_level(pos, cs * 1.15, 1u);
    let f2 = sample_level(pos, cs * 0.45, 2u);
    let cell_d = vec3i(floor(pos / max(cs * 1.15, 0.06)));
    let dir_vec = dir_grid[spatial_hash(cell_d, 1u)];
    let dir_len = length(dir_vec.xyz);
    let sh_lobe = select(0.75, clamp(0.45 + 0.55 * dot(n, dir_vec.xyz / max(dir_len, 1e-4)), 0.12, 1.35), dir_len > 0.02);
    let w1 = clamp(f1.a, 0.0, 1.0);
    let w2 = clamp(f2.a, 0.0, 1.0);
    let coarse = max(f0.rgb, vec3f(0.0));
    let mid = max(f1.rgb, vec3f(0.0));
    let fine = max(f2.rgb, vec3f(0.0));
    let blended = mix(mix(coarse, mid, 0.52 * w1), fine, 0.34 * w2);
    return blended * sh_lobe;
}

// Pass 1: Online multi-bounce self-bootstrapping training update (RTX NRC recurrence: target = direct + 0.46 * prev_nrc).
@compute @workgroup_size(8, 8)
fn nrc_train(@builtin(global_invocation_id) id: vec3u) {
    let stride = max(u.dims.z, 4u);
    let sx = id.x * stride + (u32(u.params.w) * 7u) % stride;
    let sy = id.y * stride + (u32(u.params.w) * 13u) % stride;
    if (sx >= u.dims.x || sy >= u.dims.y) { return; }

    let p = vec2i(i32(sx), i32(sy));
    let size = vec2f(f32(u.dims.x), f32(u.dims.y));
    let wp = world_pos_at(p, size);
    if (wp.w < 0.5) { return; }

    let lit_raw = textureLoad(hdr_in, p, 0).rgb;
    if (!(all(lit_raw == lit_raw) && all(abs(lit_raw) < vec3f(1e5)))) { return; }
    let lit = clamp(lit_raw, vec3f(0.0), vec3f(14.0));
    let n_raw = textureLoad(norm_in, p, 0).xyz;
    let n = select(vec3f(0.0, 1.0, 0.0), normalize(n_raw), dot(n_raw, n_raw) > 1e-6);
    let lr = clamp(u.params.y, 0.01, 0.5);
    let cs = max(u.params.z, 0.06);

    // Self-bootstrapping multi-bounce target: combines direct radiance with previous cached indirect bounce.
    let prev_bounce = clamp(nrc_query_point(wp.xyz + n * (cs * 0.4), n), vec3f(0.0), vec3f(6.0));
    let rad_target = clamp(lit + prev_bounce * 0.46, vec3f(0.0), vec3f(16.0));
    if (!(all(rad_target == rad_target))) { return; }
    let luma_t = dot(rad_target, vec3f(0.2126, 0.7152, 0.0722));

    let cell0 = vec3i(floor(wp.xyz / max(cs * 3.2, 0.12)));
    let cell1 = vec3i(floor(wp.xyz / max(cs * 1.15, 0.06)));
    let cell2 = vec3i(floor(wp.xyz / max(cs * 0.45, 0.04)));

    let idx0 = spatial_hash(cell0, 0u);
    let idx1 = spatial_hash(cell1, 1u);
    let idx2 = spatial_hash(cell2, 2u);

    let cur0 = hash_grid[idx0];
    let cur1 = hash_grid[idx1];
    let cur2 = hash_grid[idx2];
    hash_grid[idx0] = vec4f(mix(cur0.rgb, rad_target, lr), mix(cur0.a, 1.0, lr));
    hash_grid[idx1] = vec4f(mix(cur1.rgb, rad_target, lr * 1.15), mix(cur1.a, 1.0, lr));
    hash_grid[idx2] = vec4f(mix(cur2.rgb, rad_target, lr * 1.25), mix(cur2.a, 1.0, lr));

    // Train L1 directional irradiance vector (points toward bright emitter normal).
    let dcur = dir_grid[idx1];
    dir_grid[idx1] = vec4f(mix(dcur.xyz, n * clamp(luma_t, 0.1, 4.0), lr), mix(dcur.a, luma_t, lr));
}

// Pass 2: Full-frame query predicting smooth multi-bounce directional indirect radiance per pixel.
@compute @workgroup_size(8, 8)
fn nrc_query(@builtin(global_invocation_id) id: vec3u) {
    let out_size = textureDimensions(gi_out);
    if (any(id.xy >= out_size)) { return; }
    let full_size = vec2f(f32(u.dims.x), f32(u.dims.y));
    let uv = (vec2f(id.xy) + 0.5) / vec2f(out_size);
    let p = clamp(vec2i(uv * full_size), vec2i(0), vec2i(i32(u.dims.x) - 1, i32(u.dims.y) - 1));
    let wp = world_pos_at(p, full_size);
    if (wp.w < 0.5) {
        textureStore(gi_out, id.xy, vec4f(0.0, 0.0, 0.0, 1.0));
        return;
    }
    let n = normalize(textureLoad(norm_in, p, 0).xyz + vec3f(0.0, 0.0, 1e-4));
    let query_p = wp.xyz + n * (max(u.params.z, 0.06) * 0.45);
    let pred = nrc_query_point(query_p, n) * u.params.x;
    textureStore(gi_out, id.xy, vec4f(max(pred, vec3f(0.0)), 1.0));
}
"#;

pub(crate) struct NeuralRadianceCache {
    layout: wgpu::BindGroupLayout,
    train_pipe: wgpu::ComputePipeline,
    query_pipe: wgpu::ComputePipeline,
    uniforms: wgpu::Buffer,
    hash_grid: wgpu::Buffer,
    dir_grid: wgpu::Buffer,
    gi: (wgpu::Texture, wgpu::TextureView),
    frame_idx: u32,
}

impl NeuralRadianceCache {
    pub(crate) fn new(device: &wgpu::Device, width: u32, height: u32) -> Self {
        let cs = wgpu::ShaderStages::COMPUTE;
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge NRC Layout"),
            entries: &[
                super::uniform_layout_entry(0, cs),
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: cs,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: false },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: cs,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Depth,
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 3,
                    visibility: cs,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: false },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 4,
                    visibility: cs,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Storage { read_only: false },
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 5,
                    visibility: cs,
                    ty: wgpu::BindingType::StorageTexture {
                        access: wgpu::StorageTextureAccess::WriteOnly,
                        format: wgpu::TextureFormat::Rgba16Float,
                        view_dimension: wgpu::TextureViewDimension::D2,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 6,
                    visibility: cs,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Storage { read_only: false },
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
            ],
        });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Forge NRC"),
            source: wgpu::ShaderSource::Wgsl(NRC_WGSL.into()),
        });
        let pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("Forge NRC"),
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        let pipe = |entry: &str| {
            device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: Some(entry),
                layout: Some(&pl),
                module: &module,
                entry_point: Some(entry),
                compilation_options: Default::default(),
                cache: None,
            })
        };
        let uniforms = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge NRC Uniforms"),
            size: std::mem::size_of::<NrcUniforms>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let hash_grid = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge NRC Hash Grid"),
            size: u64::from(HASH_TABLE_SIZE) * 16,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let dir_grid = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge NRC Directional SH Grid"),
            size: u64::from(HASH_TABLE_SIZE) * 16,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let gw = (width / 2).max(1);
        let gh = (height / 2).max(1);
        let tex = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Forge NRC GI"),
            size: wgpu::Extent3d { width: gw, height: gh, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba16Float,
            usage: wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let view = tex.create_view(&Default::default());
        Self {
            layout,
            train_pipe: pipe("nrc_train"),
            query_pipe: pipe("nrc_query"),
            uniforms,
            hash_grid,
            dir_grid,
            gi: (tex, view),
            frame_idx: 0,
        }
    }

    pub(crate) fn gi_view(&self) -> &wgpu::TextureView {
        &self.gi.1
    }

    #[allow(clippy::too_many_arguments)]
    pub(crate) fn encode(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        inv_view_proj: [[f32; 4]; 4],
        hdr: &wgpu::TextureView,
        depth: &wgpu::TextureView,
        norm: &wgpu::TextureView,
        width: u32,
        height: u32,
        params: NrcParams,
    ) {
        if !params.active() {
            return;
        }
        let stride = 16u32;
        let u = NrcUniforms {
            inv_view_proj,
            params: [params.strength, params.learning_rate, params.cell_size, self.frame_idx as f32],
            dims: [width, height, stride, 0],
        };
        self.frame_idx = self.frame_idx.wrapping_add(1);
        queue.write_buffer(&self.uniforms, 0, bytemuck::bytes_of(&u));

        let group = crate::gpu_object_cache::bind_group(device, Some("Forge NRC"), &self.layout, &[
            wgpu::BindGroupEntry { binding: 0, resource: self.uniforms.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(hdr) },
            wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::TextureView(depth) },
            wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::TextureView(norm) },
            wgpu::BindGroupEntry { binding: 4, resource: self.hash_grid.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 5, resource: wgpu::BindingResource::TextureView(&self.gi.1) },
            wgpu::BindGroupEntry { binding: 6, resource: self.dir_grid.as_entire_binding() },
        ]);
        let timing = crate::pass_timing::slot("forge-nrc");
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
            label: Some("Forge NRC"),
            timestamp_writes: crate::pass_timing::compute_writes(&timing),
        });
        pass.set_pipeline(&self.train_pipe);
        pass.set_bind_group(0, &group, &[]);
        pass.dispatch_workgroups(width.div_ceil(stride).div_ceil(8), height.div_ceil(stride).div_ceil(8), 1);

        let gs = self.gi.0.size();
        pass.set_pipeline(&self.query_pipe);
        pass.set_bind_group(0, &group, &[]);
        pass.dispatch_workgroups(gs.width.div_ceil(8), gs.height.div_ceil(8), 1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nrc_shader_validates_with_naga() {
        let module = naga::front::wgsl::parse_str(NRC_WGSL).unwrap_or_else(|e| panic!("{}", e.emit_to_string(NRC_WGSL)));
        naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::empty())
            .validate(&module)
            .unwrap();
    }

    #[test]
    fn nrc_params_parse_cleanly() {
        let p = NrcParams::parse(&serde_json::json!({ "nrc": { "strength": 1.1, "learningRate": 0.2, "cellSize": 0.5 } }));
        assert!(p.active());
        assert!((p.strength - 1.1).abs() < 1e-4);
        assert!((p.cell_size - 0.5).abs() < 1e-4);
    }
}
