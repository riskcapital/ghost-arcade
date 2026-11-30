//! The Master Warp drawn once per frame, forward, for every Screen.
//!
//! fs_output applies the Master Warp backwards: each output pixel inverts the
//! corner quad and then searches the warp mesh for the cell it lands in
//! (`master_warp_uv`, a Newton solve per Bezier cell). That ran for every
//! pixel of every Screen, every frame. Here the master is drawn through the
//! warp once instead, as geometry: a grid of small quads over the source,
//! each vertex moved where the warp sends it (the mesh cell's bilinear sheet
//! or Coons patch, then the corner quad). The Screens then sample that
//! warped master with their own stage's warp switched off.
//!
//! Only where nothing after the warp in fs_output depends on the unwarped
//! coordinate: no dome (it maps the warped coordinate onto the dome), no
//! Flux (it resamples around it), no dome projector, no alignment aid drawn
//! in composition space. Everything else (rotation, projector calibration,
//! the Screen's own crop or warp, edge blend, grade, masks) happens on the
//! Screen's side of the warp and is unchanged.

use crate::*;

/// Sub-quads per mesh cell side. The forward map is bilinear (or bicubic)
/// inside a cell, so cells are cut finely enough that the straight edges of
/// the triangles stay within a fraction of a pixel of the true curve at 4K.
const CELL_SUBDIVISIONS: u32 = 16;
/// Sub-quads per side for a corners-only warp (one cell).
const CORNER_SUBDIVISIONS: u32 = 48;

const MASTER_WARP_WGSL: &str = r#"
struct WarpUniforms {
  // mode (0 corners only, 1 bilinear mesh, 2 Bezier mesh), rows, cols, subdivisions
  shape: vec4<f32>,
  c0: vec4<f32>,
  c1: vec4<f32>,
  mesh: array<vec4<f32>, 128>,
  tangents: array<vec4<f32>, 512>,
};
@group(0) @binding(0) var<uniform> w: WarpUniforms;
@group(0) @binding(1) var master_tex: texture_2d<f32>;
@group(0) @binding(2) var master_sampler: sampler;

struct VsOut {
  @builtin(position) position: vec4<f32>,
  @location(0) source: vec2<f32>,
};

fn mesh_point(index: u32) -> vec2<f32> {
  let packed = w.mesh[min(index / 2u, 127u)];
  return select(packed.zw, packed.xy, (index & 1u) == 0u);
}

fn mesh_tangent(index: u32, side: u32) -> vec2<f32> {
  let packed = w.tangents[min(index * 2u + (side >> 1u), 511u)];
  return select(packed.zw, packed.xy, (side & 1u) == 0u);
}

fn bezier3(p0: vec2<f32>, p1: vec2<f32>, p2: vec2<f32>, p3: vec2<f32>, t: f32) -> vec2<f32> {
  let s = 1.0 - t;
  return s * s * s * p0 + 3.0 * s * s * t * p1 + 3.0 * s * t * t * p2 + t * t * t * p3;
}

// Tangent sides, as heartbeat.wgsl numbers them.
const RIGHT: u32 = 0u;
const LEFT: u32 = 1u;
const DOWN: u32 = 2u;
const UP: u32 = 3u;

// The cell (row, col) at (u, v): heartbeat.wgsl's mesh_patch_eval over the
// patch mwarp_mesh_patch builds, or the bilinear sheet of its corners.
fn cell_point(row: u32, col: u32, cols: u32, uv: vec2<f32>, bezier: bool) -> vec2<f32> {
  let ia = row * cols + col;
  let ib = ia + 1u;
  let id = ia + cols;
  let ic = id + 1u;
  let a = mesh_point(ia);
  let b = mesh_point(ib);
  let c = mesh_point(ic);
  let d = mesh_point(id);
  let sheet = mix(mix(a, b, uv.x), mix(d, c, uv.x), uv.y);
  if (!bezier) { return sheet; }
  let top = bezier3(a, a + mesh_tangent(ia, RIGHT), b + mesh_tangent(ib, LEFT), b, uv.x);
  let bottom = bezier3(d, d + mesh_tangent(id, RIGHT), c + mesh_tangent(ic, LEFT), c, uv.x);
  let left = bezier3(a, a + mesh_tangent(ia, DOWN), d + mesh_tangent(id, UP), d, uv.y);
  let right = bezier3(b, b + mesh_tangent(ib, DOWN), c + mesh_tangent(ic, UP), c, uv.y);
  return mix(top, bottom, uv.y) + mix(left, right, uv.x) - sheet;
}

@vertex
fn vs_warp(@builtin(vertex_index) vertex_index: u32) -> VsOut {
  let mode = u32(w.shape.x + 0.5);
  let rows = max(u32(w.shape.y + 0.5), 2u);
  let cols = max(u32(w.shape.z + 0.5), 2u);
  let sub = max(u32(w.shape.w + 0.5), 1u);
  let cells_across = select(1u, cols - 1u, mode > 0u);
  // Six vertices per sub-quad, sub x sub sub-quads per cell, cells row-major.
  let quad = vertex_index / 6u;
  let corner = vertex_index % 6u;
  let cell = quad / (sub * sub);
  let in_cell = quad % (sub * sub);
  let cell_row = cell / cells_across;
  let cell_col = cell % cells_across;
  let corner_offsets = array<vec2<u32>, 6>(
    vec2<u32>(0u, 0u), vec2<u32>(1u, 0u), vec2<u32>(0u, 1u),
    vec2<u32>(1u, 0u), vec2<u32>(1u, 1u), vec2<u32>(0u, 1u));
  let offset = corner_offsets[corner];
  let local = vec2<f32>(f32(in_cell % sub + offset.x), f32(in_cell / sub + offset.y)) / f32(sub);
  var source: vec2<f32>;
  var placed: vec2<f32>;
  if (mode == 0u) {
    source = local;
    placed = local;
  } else {
    source = vec2<f32>((f32(cell_col) + local.x) / f32(cols - 1u), (f32(cell_row) + local.y) / f32(rows - 1u));
    placed = cell_point(cell_row, cell_col, cols, local, mode == 2u);
  }
  // The corner quad: TL c0.xy, TR c0.zw, BR c1.xy, BL c1.zw (the forward
  // form of master_warp_uv's inverse_bilinear).
  let top = mix(w.c0.xy, w.c0.zw, placed.x);
  let bottom = mix(w.c1.zw, w.c1.xy, placed.x);
  let dest = mix(top, bottom, placed.y);
  var out: VsOut;
  // Output UV is y up, as fs_output's.
  out.position = vec4<f32>(dest * 2.0 - vec2<f32>(1.0), 0.0, 1.0);
  out.source = source;
  return out;
}

@fragment
fn fs_warp(in: VsOut) -> @location(0) vec4<f32> {
  // Same read as dome_canvas_sample: v is up, the texture's rows run down.
  return textureSampleLevel(master_tex, master_sampler, vec2<f32>(in.source.x, 1.0 - in.source.y), 0.0);
}
"#;

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct WarpUniformsGpu {
    shape: [f32; 4],
    c0: [f32; 4],
    c1: [f32; 4],
    mesh: [[f32; 4]; 128],
    tangents: [[f32; 4]; WARP_MESH_TANGENT_VEC4S],
}

pub(crate) struct MasterWarpPass {
    pipeline: wgpu::RenderPipeline,
    layout: wgpu::BindGroupLayout,
    uniforms: wgpu::Buffer,
    sampler: wgpu::Sampler,
    /// The warped master (same size and format as the creative master) and
    /// the frame it was drawn for.
    target: Option<(wgpu::Texture, wgpu::TextureView)>,
    last: Option<WarpUniformsGpu>,
}

impl MasterWarpPass {
    fn new(device: &wgpu::Device, format: wgpu::TextureFormat) -> Self {
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Master Warp forward mesh"),
            source: wgpu::ShaderSource::Wgsl(MASTER_WARP_WGSL.into()),
        });
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Master Warp forward mesh"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::VERTEX,
                    ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
            ],
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("Master Warp forward mesh"),
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Master Warp forward mesh"),
            layout: Some(&pipeline_layout),
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("vs_warp"),
                compilation_options: Default::default(),
                buffers: &[],
            },
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some("fs_warp"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState { format, blend: None, write_mask: wgpu::ColorWrites::ALL })],
            }),
            primitive: wgpu::PrimitiveState { cull_mode: None, ..Default::default() },
            depth_stencil: None,
            multisample: Default::default(),
            multiview_mask: None,
            cache: pipeline_cache::for_device(device).as_ref(),
        });
        let uniforms = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Master Warp forward mesh uniforms"),
            size: std::mem::size_of::<WarpUniformsGpu>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("Master Warp forward mesh"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        Self { pipeline, layout, uniforms, sampler, target: None, last: None }
    }
}

/// The uniforms for a stage's Master Warp, and how many vertices it draws.
fn warp_uniforms(stage: &OutputStage) -> (WarpUniformsGpu, u32) {
    let rows = stage.mwarp[1].round().clamp(0.0, 16.0) as u32;
    let cols = stage.mwarp[2].round().clamp(0.0, 16.0) as u32;
    let meshed = rows >= 2 && cols >= 2;
    let mode = if !meshed { 0.0 } else if stage.mwarp[3] > 0.5 { 2.0 } else { 1.0 };
    let sub = if meshed { CELL_SUBDIVISIONS } else { CORNER_SUBDIVISIONS };
    let cells = if meshed { (rows - 1) * (cols - 1) } else { 1 };
    let uniforms = WarpUniformsGpu {
        shape: [mode, rows.max(2) as f32, cols.max(2) as f32, sub as f32],
        c0: stage.mwarp_c0,
        c1: stage.mwarp_c1,
        mesh: stage.mwarp_mesh,
        tangents: stage.mwarp_tangents,
    };
    (uniforms, cells * sub * sub * 6)
}

/// A stage with its Master Warp taken out: what a Screen drawing from the
/// already warped master uses.
pub(crate) fn master_warp_applied(stage: OutputStage) -> OutputStage {
    OutputStage { mwarp: [0.0; 4], ..stage }
}

/// GA_CORE_MASTER_WARP_FORWARD=0 keeps the per-pixel inverse for Screens
/// (for comparing).
fn forward_master_warp_enabled() -> bool {
    static ON: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *ON.get_or_init(|| std::env::var("GA_CORE_MASTER_WARP_FORWARD").map_or(true, |value| value.trim() != "0"))
}

impl RenderState {
    /// Whether a shared Screen with this stage may draw from the master
    /// warped once for the frame rather than invert the warp itself.
    pub(crate) fn master_warp_shareable(&self, stage: &OutputStage) -> bool {
        let aid = stage.dome2[3].round() as i32;
        stage.mwarp[0] > 0.5
            && forward_master_warp_enabled()
            && stage.dome0[0] < 0.5
            && stage.dproj0[0] < 0.5
            && stage.dview[0] < 0.5
            && self.output_flux[0][3] <= 0.0005
            && !(7..=9).contains(&aid)
    }

    /// Draw this frame's master through the Master Warp of `stage` and
    /// return the presenter input that reads it. None if it cannot be made.
    pub(crate) fn render_warped_master(&mut self, encoder: &mut wgpu::CommandEncoder, stage: &OutputStage) -> Option<wgpu::BindGroup> {
        let format = self.config.format;
        let (width, height) = (self.config.width.max(1), self.config.height.max(1));
        let pass = self.master_warp.get_or_insert_with(|| MasterWarpPass::new(&self.device, format));
        let stale = pass.target.as_ref().is_none_or(|(texture, _)| {
            texture.width() != width || texture.height() != height || texture.format() != format
        });
        if stale {
            let texture = self.device.create_texture(&wgpu::TextureDescriptor {
                label: Some("Ghost Render Core Warped Master"),
                size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            });
            let view = texture.create_view(&Default::default());
            pass.target = Some((texture, view));
        }
        let (uniforms, vertices) = warp_uniforms(stage);
        // The warp only changes when it is edited.
        if pass.last.is_none_or(|last| bytemuck::bytes_of(&last) != bytemuck::bytes_of(&uniforms)) {
            churn_probe::write_buffer(&self.queue, &pass.uniforms, 0, bytemuck::bytes_of(&uniforms));
            pass.last = Some(uniforms);
        }
        let master_view = gpu_object_cache::view(&self.composite_frame_textures[self.creative_frame_index], &Default::default());
        let bind_group = self.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Master Warp forward mesh"),
            layout: &pass.layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: pass.uniforms.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&master_view) },
                wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::Sampler(&pass.sampler) },
            ],
        });
        let (_, target_view) = pass.target.as_ref()?;
        {
            let mut render = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("Master Warp forward mesh"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: target_view,
                    resolve_target: None,
                    depth_slice: None,
                    // Outside the warped quad the master is black, as the
                    // inverse warp paints it.
                    ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::BLACK), store: wgpu::StoreOp::Store },
                })],
                ..Default::default()
            });
            render.set_pipeline(&pass.pipeline);
            render.set_bind_group(0, &bind_group, &[]);
            render.draw(0..vertices, 0..1);
        }
        let target_view = target_view.clone();
        Some(self.output_presenter.input_bind_group(&self.device, &target_view))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn master_warp_shader_validates() {
        let module = naga::front::wgsl::parse_str(MASTER_WARP_WGSL).expect("master warp WGSL parses");
        naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::all())
            .validate(&module)
            .expect("master warp WGSL validates");
    }

    #[test]
    fn a_corner_warp_is_one_finely_cut_cell_and_a_mesh_cuts_every_cell() {
        let mut stage = OutputStage::default();
        stage.mwarp = [1.0, 0.0, 0.0, 0.0];
        let (uniforms, vertices) = warp_uniforms(&stage);
        assert_eq!(uniforms.shape[0], 0.0);
        assert_eq!(vertices, CORNER_SUBDIVISIONS * CORNER_SUBDIVISIONS * 6);
        stage.mwarp = [3.0, 4.0, 5.0, 1.0];
        let (uniforms, vertices) = warp_uniforms(&stage);
        assert_eq!(uniforms.shape[..3], [2.0, 4.0, 5.0]);
        assert_eq!(vertices, 3 * 4 * CELL_SUBDIVISIONS * CELL_SUBDIVISIONS * 6);
        assert_eq!(master_warp_applied(stage).mwarp, [0.0; 4]);
    }
}
