//! Map Sim projector views: the image one physical projector must emit so
//! the content lands on the real object.
//!
//! The editor sends the Map Sim geometry once (`set_projection_sim_meshes`,
//! object-local triangles keyed by mesh) and the per-frame-cheap scene
//! description (`set_projection_sim_view`: object matrices plus every
//! projector's view and projection matrices). A Screen whose source is a
//! Map Sim projector is then rendered here instead of cropping the master:
//! the scene from that projector's lens, each surface taking the content
//! its mapping lens throws on it (the projector itself, or the projector
//! named by `content_from`), with that lens's occlusion and facing falloff.
//! The content is the live creative master, so VJ and mapping compositions
//! flow through at the core's frame rate.
//!
//! Matrices arrive column-major in the GL convention (clip z in [-1, 1],
//! as three.js builds them) and are remapped to wgpu's [0, 1] depth here.
use std::collections::HashMap;
use std::sync::Arc;

use bytemuck::{Pod, Zeroable};
use serde_json::Value;
use wgpu::util::DeviceExt;

pub(crate) const PROJECTOR_VIEW_MAX_OBJECTS: usize = 256;
pub(crate) const PROJECTOR_VIEW_MAX_MARKERS: usize = 32;
const MAX_MESH_VERTICES: usize = 4_000_000;
const MAX_MESH_INDICES: usize = 12_000_000;
const MAP_DEPTH_SIZE: u32 = 2048;
/// Mesh key the editor uses for the Map Sim floor.
const FLOOR_MESH_KEY: &str = "floor";
pub(crate) const PROJECTOR_VIEW_DEPTH_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Depth32Float;
/// Occlusion bias along the mapping lens axis: 3 mm plus 0.2% of depth.
const MAP_DEPTH_BIAS_ABS: f32 = 0.003;
const MAP_DEPTH_BIAS_REL: f32 = 0.002;

type Mat4 = [[f64; 4]; 4];

/// Object-local triangles for one Map Sim mesh.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct ProjectorViewMeshData {
    pub positions: Vec<f32>,
    pub normals: Vec<f32>,
    pub indices: Vec<u32>,
}

impl ProjectorViewMeshData {
    #[cfg(test)]
    pub fn vertex_count(&self) -> usize {
        self.positions.len() / 3
    }
}

#[derive(Debug, Default)]
pub(crate) struct ProjectorViewMeshBatch {
    pub upserts: Vec<(String, Arc<ProjectorViewMeshData>)>,
    /// Keys to keep; everything else is dropped. None keeps every mesh.
    pub retain: Option<Vec<String>>,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct ProjectorViewObject {
    pub mesh: String,
    /// The Map Sim object's id (the floor's is `floor`), when sent: the
    /// Apparition Map Sim matches each object's finish by it.
    pub id: Option<String>,
    /// Column-major model matrix.
    pub model: Mat4,
    pub receive: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct ProjectorViewCamera {
    pub id: String,
    /// Column-major view-projection with wgpu depth (0..1).
    pub view_proj: Mat4,
    pub position: [f64; 3],
    pub near: f64,
    pub far: f64,
    /// Content crop on the master, (x, y, w, h), y down.
    pub crop: [f32; 4],
    /// Edge blend widths (left, right, top, bottom).
    pub blend: [f32; 4],
    pub content_from: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct ProjectorViewScene {
    pub objects: Vec<ProjectorViewObject>,
    pub cameras: Vec<ProjectorViewCamera>,
}

impl ProjectorViewScene {
    pub fn camera(&self, id: &str) -> Option<&ProjectorViewCamera> {
        self.cameras.iter().find(|camera| camera.id == id)
    }

    /// The lens whose mapping lays content onto the surfaces for `camera`.
    pub fn mapping_camera<'a>(&'a self, camera: &'a ProjectorViewCamera) -> &'a ProjectorViewCamera {
        camera
            .content_from
            .as_deref()
            .filter(|id| *id != camera.id)
            .and_then(|id| self.camera(id))
            .unwrap_or(camera)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ProjectorViewMode {
    Content,
    Black,
    Model,
}

/// Calibration marks for one projector's output.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct ProjectorViewOverlay {
    pub mode: ProjectorViewMode,
    /// Crosshair position, uv with y down.
    pub cursor: Option<[f32; 2]>,
    /// Matched points: uv (y down) and whether the point is selected.
    pub markers: Vec<([f32; 2], bool)>,
}

fn number(value: &Value) -> Option<f64> {
    value.as_f64().filter(|v| v.is_finite())
}

fn numbers<const N: usize>(value: Option<&Value>) -> Option<[f64; N]> {
    let array = value?.as_array()?;
    if array.len() != N {
        return None;
    }
    let mut out = [0.0; N];
    for (slot, entry) in out.iter_mut().zip(array) {
        *slot = number(entry)?;
    }
    Some(out)
}

fn column_major(values: [f64; 16]) -> Mat4 {
    let mut out = [[0.0; 4]; 4];
    for col in 0..4 {
        for row in 0..4 {
            out[col][row] = values[col * 4 + row];
        }
    }
    out
}

pub(crate) fn mat4_mul(a: &Mat4, b: &Mat4) -> Mat4 {
    let mut out = [[0.0; 4]; 4];
    for col in 0..4 {
        for row in 0..4 {
            out[col][row] = (0..4).map(|k| a[k][row] * b[col][k]).sum();
        }
    }
    out
}

/// GL clip space (z in [-w, w]) to wgpu clip space (z in [0, w]).
pub(crate) fn gl_to_wgpu_clip() -> Mat4 {
    [
        [1.0, 0.0, 0.0, 0.0],
        [0.0, 1.0, 0.0, 0.0],
        [0.0, 0.0, 0.5, 0.0],
        [0.0, 0.0, 0.5, 1.0],
    ]
}

fn to_f32_mat(m: &Mat4) -> [[f32; 4]; 4] {
    m.map(|col| col.map(|v| v as f32))
}

/// Inverse-transpose of the model's upper 3x3, as three vec4 columns.
fn normal_matrix(model: &Mat4) -> [[f32; 4]; 3] {
    let a = |r: usize, c: usize| model[c][r];
    let m = [[a(0, 0), a(0, 1), a(0, 2)], [a(1, 0), a(1, 1), a(1, 2)], [a(2, 0), a(2, 1), a(2, 2)]];
    let det = m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1])
        - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
        + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    if det.abs() < 1e-20 {
        return [[1.0, 0.0, 0.0, 0.0], [0.0, 1.0, 0.0, 0.0], [0.0, 0.0, 1.0, 0.0]];
    }
    // Cofactor matrix / det = inverse transpose.
    // The two indices other than `i` (no allocation: this runs per object per frame).
    const OTHER: [[usize; 2]; 3] = [[1, 2], [0, 2], [0, 1]];
    let cof = |r: usize, c: usize| {
        let (rows, cols) = (OTHER[r], OTHER[c]);
        let minor = m[rows[0]][cols[0]] * m[rows[1]][cols[1]] - m[rows[0]][cols[1]] * m[rows[1]][cols[0]];
        if (r + c) % 2 == 0 { minor } else { -minor }
    };
    let mut out = [[0.0f32; 4]; 3];
    for col in 0..3 {
        for row in 0..3 {
            out[col][row] = (cof(row, col) / det) as f32;
        }
    }
    out
}

/// The mesh data at `key`: an attached payload, or base64 from older senders.
fn mesh_bytes(command: &Value, key: &str) -> Result<crate::ipc_frames::Payload, String> {
    crate::ipc_frames::payload_at(command, key)
        .ok_or_else(|| format!("projection sim mesh needs {key}"))?
        .map_err(|err| format!("projection sim mesh {key}: {err}"))
}

fn f32s(bytes: &[u8]) -> Result<Vec<f32>, String> {
    if bytes.len() % 4 != 0 {
        return Err("projection sim mesh float data is not a multiple of 4 bytes".to_string());
    }
    Ok(bytes.chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect())
}

fn u32s(bytes: &[u8]) -> Result<Vec<u32>, String> {
    if bytes.len() % 4 != 0 {
        return Err("projection sim mesh index data is not a multiple of 4 bytes".to_string());
    }
    Ok(bytes.chunks_exact(4).map(|c| u32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect())
}

/// Parse `set_projection_sim_meshes`: `{ meshes: [{ key, positions_b64,
/// normals_b64, indices_b64 }], retain?: [key] }`, little-endian f32/u32.
pub(crate) fn parse_projector_view_meshes(command: &Value) -> Result<ProjectorViewMeshBatch, String> {
    let mut batch = ProjectorViewMeshBatch::default();
    let mut total_vertices = 0usize;
    let mut total_indices = 0usize;
    if let Some(meshes) = command.get("meshes").and_then(Value::as_array) {
        for mesh in meshes {
            let key = mesh
                .get("key")
                .and_then(Value::as_str)
                .filter(|key| !key.trim().is_empty())
                .ok_or_else(|| "projection sim mesh needs a key".to_string())?;
            let positions = f32s(&mesh_bytes(mesh, "positions_b64")?)?;
            let normals = f32s(&mesh_bytes(mesh, "normals_b64")?)?;
            let indices = u32s(&mesh_bytes(mesh, "indices_b64")?)?;
            if positions.len() % 3 != 0 || normals.len() != positions.len() {
                return Err(format!("projection sim mesh {key}: positions and normals must be matching xyz lists"));
            }
            if indices.len() % 3 != 0 {
                return Err(format!("projection sim mesh {key}: indices must form triangles"));
            }
            let vertices = positions.len() / 3;
            if indices.iter().any(|&index| index as usize >= vertices) {
                return Err(format!("projection sim mesh {key}: an index points past the vertex list"));
            }
            if positions.iter().chain(normals.iter()).any(|v| !v.is_finite()) {
                return Err(format!("projection sim mesh {key}: non-finite vertex data"));
            }
            total_vertices += vertices;
            total_indices += indices.len();
            if total_vertices > MAX_MESH_VERTICES || total_indices > MAX_MESH_INDICES {
                return Err("Map Sim geometry is too large for the projector view (4M vertices, 4M triangles).".to_string());
            }
            batch.upserts.push((key.to_string(), Arc::new(ProjectorViewMeshData { positions, normals, indices })));
        }
    }
    if let Some(retain) = command.get("retain").and_then(Value::as_array) {
        batch.retain = Some(retain.iter().filter_map(Value::as_str).map(str::to_string).collect());
    }
    Ok(batch)
}

/// Parse `set_projection_sim_view`. `view: null` clears it.
pub(crate) fn parse_projector_view_scene(command: &Value) -> Result<Option<ProjectorViewScene>, String> {
    let view = command.get("view").unwrap_or(command);
    if view.is_null() {
        return Ok(None);
    }
    let mut scene = ProjectorViewScene::default();
    if let Some(objects) = view.get("objects").and_then(Value::as_array) {
        for object in objects.iter().take(PROJECTOR_VIEW_MAX_OBJECTS) {
            let mesh = object
                .get("mesh")
                .and_then(Value::as_str)
                .ok_or_else(|| "projection sim view object needs a mesh".to_string())?;
            let matrix = numbers::<16>(object.get("matrix"))
                .ok_or_else(|| format!("projection sim view object {mesh} needs a 16-number matrix"))?;
            scene.objects.push(ProjectorViewObject {
                mesh: mesh.to_string(),
                id: object.get("id").and_then(Value::as_str).map(str::to_string),
                model: column_major(matrix),
                receive: object.get("receive").and_then(Value::as_bool).unwrap_or(true),
            });
        }
    }
    let clip = gl_to_wgpu_clip();
    if let Some(projectors) = view.get("projectors").and_then(Value::as_array) {
        for projector in projectors {
            let id = projector
                .get("id")
                .and_then(Value::as_str)
                .filter(|id| !id.is_empty())
                .ok_or_else(|| "projection sim view projector needs an id".to_string())?;
            let view_matrix = numbers::<16>(projector.get("view"))
                .ok_or_else(|| format!("projector {id} needs a 16-number view matrix"))?;
            let projection = numbers::<16>(projector.get("projection"))
                .ok_or_else(|| format!("projector {id} needs a 16-number projection matrix"))?;
            let position = numbers::<3>(projector.get("position"))
                .ok_or_else(|| format!("projector {id} needs a position"))?;
            let near = projector.get("near").and_then(number).unwrap_or(0.1).max(1e-4);
            let far = projector.get("far").and_then(number).unwrap_or(120.0).max(near * 2.0);
            let crop = numbers::<4>(projector.get("crop")).unwrap_or([0.0, 0.0, 1.0, 1.0]);
            let blend = numbers::<4>(projector.get("blend")).unwrap_or([0.0; 4]);
            scene.cameras.push(ProjectorViewCamera {
                id: id.to_string(),
                view_proj: mat4_mul(&clip, &mat4_mul(&column_major(projection), &column_major(view_matrix))),
                position,
                near,
                far,
                crop: crop.map(|v| v as f32),
                blend: blend.map(|v| v.clamp(0.0, 0.5) as f32),
                content_from: projector
                    .get("content_from")
                    .and_then(Value::as_str)
                    .filter(|value| !value.is_empty())
                    .map(str::to_string),
            });
        }
    }
    Ok(Some(scene))
}

/// Parse `set_projection_sim_overlay`: `{ projector_id, overlay: null |
/// { mode, cursor: [u, v] | null, markers: [[u, v, selected]] } }`.
pub(crate) fn parse_projector_view_overlay(command: &Value) -> Result<(String, Option<ProjectorViewOverlay>), String> {
    let id = command
        .get("projector_id")
        .and_then(Value::as_str)
        .filter(|id| !id.is_empty())
        .ok_or_else(|| "projection sim overlay needs projector_id".to_string())?
        .to_string();
    let Some(overlay) = command.get("overlay").filter(|value| !value.is_null()) else {
        return Ok((id, None));
    };
    let mode = match overlay.get("mode").and_then(Value::as_str).unwrap_or("content") {
        "black" => ProjectorViewMode::Black,
        "model" => ProjectorViewMode::Model,
        _ => ProjectorViewMode::Content,
    };
    let cursor = numbers::<2>(overlay.get("cursor")).map(|c| [c[0] as f32, c[1] as f32]);
    let markers = overlay
        .get("markers")
        .and_then(Value::as_array)
        .map(|markers| {
            markers
                .iter()
                .filter_map(|marker| {
                    let values = marker.as_array()?;
                    let u = number(values.first()?)?;
                    let v = number(values.get(1)?)?;
                    let selected = values.get(2).and_then(number).unwrap_or(0.0) > 0.5;
                    Some(([u as f32, v as f32], selected))
                })
                .take(PROJECTOR_VIEW_MAX_MARKERS)
                .collect()
        })
        .unwrap_or_default();
    Ok((id, Some(ProjectorViewOverlay { mode, cursor, markers })))
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct ViewUniformsGpu {
    view_proj: [[f32; 4]; 4],
    map_view_proj: [[f32; 4]; 4],
    map_position: [f32; 4],
    map_params: [f32; 4],
    crop: [f32; 4],
    blend: [f32; 4],
    params: [f32; 4],
    own_position: [f32; 4],
    overlay: [f32; 4],
    overlay2: [f32; 4],
    markers: [[f32; 4]; PROJECTOR_VIEW_MAX_MARKERS],
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct ObjectGpu {
    model: [[f32; 4]; 4],
    normal: [[f32; 4]; 3],
    flags: [f32; 4],
}

struct GpuMesh {
    source: Arc<ProjectorViewMeshData>,
    vertices: wgpu::Buffer,
    indices: wgpu::Buffer,
    index_count: u32,
}

/// Per-view inputs for one render.
pub(crate) struct ProjectorViewRequest<'a> {
    pub scene: &'a ProjectorViewScene,
    pub projector_id: &'a str,
    pub content: Option<&'a wgpu::TextureView>,
    pub overlay: Option<&'a ProjectorViewOverlay>,
    pub width: u32,
    pub height: u32,
    /// Fade the image by the projector's edge blend. A Screen fed by the view
    /// applies its own edge blend in the output stage, so it passes false
    /// (blending in both places squared the ramp: a dark seam).
    pub own_blend: bool,
    /// The uniform slot: `next_frame_slot()` for a view in a frame, 0 for a one-off snapshot.
    pub slot: usize,
}

/// Views drawn into one encoder each need their own uniforms (and, when a
/// projector maps another's image, their own mapping-lens depth), so every
/// view in a frame takes a slot. Slot 0 is kept for one-off snapshots.
struct ViewSlot {
    main_uniforms: wgpu::Buffer,
    depth_uniforms: wgpu::Buffer,
    depth_bind_group: wgpu::BindGroup,
    /// The mapping lens's depth, and what it was drawn from (redrawn only when that changes).
    map_depth: Option<(wgpu::Texture, wgpu::TextureView, u64)>,
}

/// Anti-aliasing for the projector view's colour pass.
pub(crate) const PROJECTOR_VIEW_MSAA: u32 = 4;

pub(crate) struct ProjectorViewRenderer {
    format: wgpu::TextureFormat,
    color_pipeline: wgpu::RenderPipeline,
    depth_pipeline: wgpu::RenderPipeline,
    overlay_pipeline: wgpu::RenderPipeline,
    main_layout: wgpu::BindGroupLayout,
    depth_layout: wgpu::BindGroupLayout,
    objects: wgpu::Buffer,
    /// The object list last uploaded (all views in a frame share it).
    last_objects: Vec<u8>,
    slots: Vec<ViewSlot>,
    next_slot: usize,
    map_depth_size: u32,
    /// Bound where a view has no separate mapping lens (the shader does not read it then).
    unused_map_depth_view: wgpu::TextureView,
    _unused_map_depth: wgpu::Texture,
    /// Multisampled colour and depth per view size, and the frame each was last used.
    targets: HashMap<(u32, u32), (wgpu::Texture, wgpu::TextureView, wgpu::Texture, wgpu::TextureView, u64)>,
    frame: u64,
    content_sampler: wgpu::Sampler,
    blank_content_view: wgpu::TextureView,
    _blank_content: wgpu::Texture,
    meshes: HashMap<String, GpuMesh>,
}

impl ProjectorViewRenderer {
    pub fn new(device: &wgpu::Device, queue: &wgpu::Queue, format: wgpu::TextureFormat) -> Self {
        Self::build(device, queue, format, MAP_DEPTH_SIZE)
    }

    /// Build the pipelines once and let them go (the map depth texture at
    /// one texel), so the driver's shader cache holds them before the first
    /// projector view Screen needs them. Any thread.
    pub fn prewarm(device: &wgpu::Device, queue: &wgpu::Queue, format: wgpu::TextureFormat) {
        let _ = Self::build(device, queue, format, 1);
    }

    fn build(device: &wgpu::Device, queue: &wgpu::Queue, format: wgpu::TextureFormat, map_depth_size: u32) -> Self {
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Map Sim projector view"),
            source: wgpu::ShaderSource::Wgsl(include_str!("projector_view.wgsl").into()),
        });
        let uniform_entry = wgpu::BindGroupLayoutEntry {
            binding: 0,
            visibility: wgpu::ShaderStages::VERTEX | wgpu::ShaderStages::FRAGMENT,
            ty: wgpu::BindingType::Buffer {
                ty: wgpu::BufferBindingType::Uniform,
                has_dynamic_offset: false,
                min_binding_size: None,
            },
            count: None,
        };
        let objects_entry = wgpu::BindGroupLayoutEntry {
            binding: 1,
            visibility: wgpu::ShaderStages::VERTEX,
            ty: wgpu::BindingType::Buffer {
                ty: wgpu::BufferBindingType::Storage { read_only: true },
                has_dynamic_offset: false,
                min_binding_size: None,
            },
            count: None,
        };
        let depth_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Map Sim projector depth layout"),
            entries: &[uniform_entry, objects_entry],
        });
        let main_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Map Sim projector view layout"),
            entries: &[
                uniform_entry,
                objects_entry,
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Depth,
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 3,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 4,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
            ],
        });
        let vertex_layout = wgpu::VertexBufferLayout {
            array_stride: 24,
            step_mode: wgpu::VertexStepMode::Vertex,
            attributes: &wgpu::vertex_attr_array![0 => Float32x3, 1 => Float32x3],
        };
        let depth_pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("Map Sim projector depth pipeline layout"),
            bind_group_layouts: &[Some(&depth_layout)],
            immediate_size: 0,
        });
        let main_pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("Map Sim projector view pipeline layout"),
            bind_group_layouts: &[Some(&main_layout)],
            immediate_size: 0,
        });
        let depth_pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Map Sim projector depth"),
            layout: Some(&depth_pipeline_layout),
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("vs_depth"),
                compilation_options: wgpu::PipelineCompilationOptions::default(),
                buffers: &[Some(vertex_layout.clone())],
            },
            primitive: wgpu::PrimitiveState::default(),
            depth_stencil: Some(wgpu::DepthStencilState {
                format: PROJECTOR_VIEW_DEPTH_FORMAT,
                depth_write_enabled: Some(true),
                depth_compare: Some(wgpu::CompareFunction::Less),
                stencil: wgpu::StencilState::default(),
                // Push surfaces seen at a grazing angle back by a couple of
                // texels' worth of depth, so the nearest-texel lookup in the
                // view pass does not shadow a surface with itself.
                bias: wgpu::DepthBiasState { constant: 0, slope_scale: 2.0, clamp: 0.0 },
            }),
            multisample: wgpu::MultisampleState::default(),
            fragment: None,
            multiview_mask: None,
            cache: crate::pipeline_cache::for_device(device).as_ref(),
        });
        let color_pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Map Sim projector view"),
            layout: Some(&main_pipeline_layout),
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("vs_main"),
                compilation_options: wgpu::PipelineCompilationOptions::default(),
                buffers: &[Some(vertex_layout.clone())],
            },
            primitive: wgpu::PrimitiveState::default(),
            depth_stencil: Some(wgpu::DepthStencilState {
                format: PROJECTOR_VIEW_DEPTH_FORMAT,
                depth_write_enabled: Some(true),
                depth_compare: Some(wgpu::CompareFunction::Less),
                stencil: wgpu::StencilState::default(),
                bias: wgpu::DepthBiasState::default(),
            }),
            multisample: wgpu::MultisampleState { count: PROJECTOR_VIEW_MSAA, ..Default::default() },
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some("fs_main"),
                compilation_options: wgpu::PipelineCompilationOptions::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format,
                    blend: None,
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            multiview_mask: None,
            cache: crate::pipeline_cache::for_device(device).as_ref(),
        });
        let overlay_pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Map Sim projector calibration overlay"),
            layout: Some(&main_pipeline_layout),
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("vs_overlay"),
                compilation_options: wgpu::PipelineCompilationOptions::default(),
                buffers: &[],
            },
            primitive: wgpu::PrimitiveState::default(),
            depth_stencil: None,
            multisample: wgpu::MultisampleState::default(),
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some("fs_overlay"),
                compilation_options: wgpu::PipelineCompilationOptions::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format,
                    blend: Some(wgpu::BlendState::PREMULTIPLIED_ALPHA_BLENDING),
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            multiview_mask: None,
            cache: crate::pipeline_cache::for_device(device).as_ref(),
        });
        let objects = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Map Sim projector view objects"),
            size: (std::mem::size_of::<ObjectGpu>() * PROJECTOR_VIEW_MAX_OBJECTS) as u64,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let unused_map_depth = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Map Sim mapping lens depth (unused)"),
            size: wgpu::Extent3d { width: 1, height: 1, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: PROJECTOR_VIEW_DEPTH_FORMAT,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let unused_map_depth_view = unused_map_depth.create_view(&wgpu::TextureViewDescriptor::default());
        let content_sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("Map Sim projector content"),
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        let blank_content = device.create_texture_with_data(
            queue,
            &wgpu::TextureDescriptor {
                label: Some("Map Sim projector blank content"),
                size: wgpu::Extent3d { width: 1, height: 1, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba8Unorm,
                usage: wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            },
            wgpu::util::TextureDataOrder::LayerMajor,
            &[0, 0, 0, 255],
        );
        let blank_content_view = blank_content.create_view(&wgpu::TextureViewDescriptor::default());
        Self {
            format,
            color_pipeline,
            depth_pipeline,
            overlay_pipeline,
            main_layout,
            depth_layout,
            objects,
            last_objects: Vec::new(),
            slots: Vec::new(),
            next_slot: 1,
            map_depth_size,
            unused_map_depth_view,
            _unused_map_depth: unused_map_depth,
            targets: HashMap::new(),
            frame: 0,
            content_sampler,
            blank_content_view,
            _blank_content: blank_content,
            meshes: HashMap::new(),
        }
    }

    pub fn format(&self) -> wgpu::TextureFormat {
        self.format
    }

    /// Upload new or changed meshes and drop the ones the editor removed.
    pub fn sync_meshes(&mut self, device: &wgpu::Device, meshes: &HashMap<String, Arc<ProjectorViewMeshData>>) {
        self.meshes.retain(|key, mesh| meshes.get(key).is_some_and(|source| Arc::ptr_eq(source, &mesh.source)));
        for (key, source) in meshes {
            if self.meshes.contains_key(key) || source.indices.is_empty() {
                continue;
            }
            let mut interleaved = Vec::with_capacity(source.positions.len() * 2);
            for (p, n) in source.positions.chunks_exact(3).zip(source.normals.chunks_exact(3)) {
                interleaved.extend_from_slice(p);
                interleaved.extend_from_slice(n);
            }
            let vertices = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("Map Sim mesh vertices"),
                contents: bytemuck::cast_slice(&interleaved),
                usage: wgpu::BufferUsages::VERTEX,
            });
            let indices = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("Map Sim mesh indices"),
                contents: bytemuck::cast_slice(&source.indices),
                usage: wgpu::BufferUsages::INDEX,
            });
            self.meshes.insert(
                key.clone(),
                GpuMesh { source: Arc::clone(source), vertices, indices, index_count: source.indices.len() as u32 },
            );
        }
    }

    /// Start a frame of views: they take slots from 1 up, and view-size
    /// targets not used for a few seconds are let go.
    pub fn begin_frame(&mut self) {
        self.next_slot = 1;
        self.frame = self.frame.wrapping_add(1);
        let frame = self.frame;
        self.targets.retain(|_, (.., used)| frame.wrapping_sub(*used) < 300);
    }

    /// The slot for the next view drawn this frame.
    pub fn next_frame_slot(&mut self) -> usize {
        let slot = self.next_slot;
        self.next_slot += 1;
        slot
    }

    fn ensure_slot(&mut self, device: &wgpu::Device, slot: usize) {
        while self.slots.len() <= slot {
            let uniform_size = std::mem::size_of::<ViewUniformsGpu>() as u64;
            let main_uniforms = device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("Map Sim projector view uniforms"),
                size: uniform_size,
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            });
            let depth_uniforms = device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("Map Sim projector depth uniforms"),
                size: uniform_size,
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            });
            let depth_bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("Map Sim projector depth bind group"),
                layout: &self.depth_layout,
                entries: &[
                    wgpu::BindGroupEntry { binding: 0, resource: depth_uniforms.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 1, resource: self.objects.as_entire_binding() },
                ],
            });
            self.slots.push(ViewSlot { main_uniforms, depth_uniforms, depth_bind_group, map_depth: None });
        }
    }

    fn ensure_targets(&mut self, device: &wgpu::Device, width: u32, height: u32) {
        let frame = self.frame;
        if let Some(entry) = self.targets.get_mut(&(width, height)) {
            entry.4 = frame;
            return;
        }
        let make = |label: &str, format: wgpu::TextureFormat| {
            let texture = device.create_texture(&wgpu::TextureDescriptor {
                label: Some(label),
                size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: PROJECTOR_VIEW_MSAA,
                dimension: wgpu::TextureDimension::D2,
                format,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
                view_formats: &[],
            });
            let view = texture.create_view(&wgpu::TextureViewDescriptor::default());
            (texture, view)
        };
        let (color, color_view) = make("Map Sim projector view colour (MSAA)", self.format);
        let (depth, depth_view) = make("Map Sim projector view depth (MSAA)", PROJECTOR_VIEW_DEPTH_FORMAT);
        self.targets.insert((width, height), (color, color_view, depth, depth_view, frame));
    }

    fn draw_objects<'p>(&self, pass: &mut wgpu::RenderPass<'p>, scene: &ProjectorViewScene) {
        for (index, object) in scene.objects.iter().take(PROJECTOR_VIEW_MAX_OBJECTS).enumerate() {
            let Some(mesh) = self.meshes.get(&object.mesh) else {
                continue;
            };
            pass.set_vertex_buffer(0, mesh.vertices.slice(..));
            pass.set_index_buffer(mesh.indices.slice(..), wgpu::IndexFormat::Uint32);
            let instance = index as u32;
            pass.draw_indexed(0..mesh.index_count, 0, instance..instance + 1);
        }
    }

    /// Render one projector's view into `target`. Returns false (after
    /// clearing to black) when the projector is not in the scene. Views in
    /// one encoder each use their own slot (see `next_frame_slot`).
    pub fn render(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        target: &wgpu::TextureView,
        request: &ProjectorViewRequest<'_>,
    ) -> bool {
        let width = request.width.max(1);
        let height = request.height.max(1);
        let slot = request.slot;
        self.ensure_slot(device, slot);
        self.ensure_targets(device, width, height);
        let scene = request.scene;
        let Some(camera) = scene.camera(request.projector_id) else {
            let _ = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("Map Sim projector view (missing)"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: target,
                    resolve_target: None,
                    depth_slice: None,
                    ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::BLACK), store: wgpu::StoreOp::Store },
                })],
                ..Default::default()
            });
            return false;
        };
        let mapping = scene.mapping_camera(camera);
        let separate_mapping = mapping.id != camera.id;

        let objects: Vec<ObjectGpu> = scene
            .objects
            .iter()
            .take(PROJECTOR_VIEW_MAX_OBJECTS)
            .map(|object| ObjectGpu {
                model: to_f32_mat(&object.model),
                normal: normal_matrix(&object.model),
                flags: [
                    if object.receive { 1.0 } else { 0.0 },
                    // The floor stays dark in model shading so the object's
                    // up-facing surfaces stand out against it.
                    if object.mesh == FLOOR_MESH_KEY { 1.0 } else { 0.0 },
                    0.0,
                    0.0,
                ],
            })
            .collect();
        // Every view in a frame shares the object list: upload it when it changed.
        let object_bytes: &[u8] = bytemuck::cast_slice(&objects);
        if !objects.is_empty() && object_bytes != self.last_objects.as_slice() {
            crate::churn_probe::write_buffer(queue, &self.objects, 0, object_bytes);
            self.last_objects.clear();
            self.last_objects.extend_from_slice(object_bytes);
        }

        let mode = request.overlay.map(|overlay| overlay.mode).unwrap_or(ProjectorViewMode::Content);
        let mut uniforms = ViewUniformsGpu::zeroed();
        uniforms.view_proj = to_f32_mat(&camera.view_proj);
        uniforms.map_view_proj = to_f32_mat(&mapping.view_proj);
        uniforms.map_position = [
            mapping.position[0] as f32,
            mapping.position[1] as f32,
            mapping.position[2] as f32,
            if separate_mapping { 1.0 } else { 0.0 },
        ];
        uniforms.map_params = [mapping.near as f32, mapping.far as f32, MAP_DEPTH_BIAS_REL, MAP_DEPTH_BIAS_ABS];
        uniforms.crop = mapping.crop;
        uniforms.blend = if request.own_blend { camera.blend } else { [0.0; 4] };
        uniforms.params = [
            match mode {
                ProjectorViewMode::Content => 0.0,
                ProjectorViewMode::Black => 1.0,
                ProjectorViewMode::Model => 2.0,
            },
            if request.content.is_some() { 1.0 } else { 0.0 },
            width as f32,
            height as f32,
        ];
        uniforms.own_position = [camera.position[0] as f32, camera.position[1] as f32, camera.position[2] as f32, 1.0];
        if let Some(overlay) = request.overlay {
            let cursor = overlay.cursor.unwrap_or([0.5, 0.5]);
            uniforms.overlay = [cursor[0], cursor[1], if overlay.cursor.is_some() { 1.0 } else { 0.0 }, overlay.markers.len().min(PROJECTOR_VIEW_MAX_MARKERS) as f32];
            for (slot, (uv, selected)) in uniforms.markers.iter_mut().zip(overlay.markers.iter()) {
                *slot = [uv[0], uv[1], if *selected { 1.0 } else { 0.0 }, 0.0];
            }
        }
        crate::churn_probe::write_buffer(queue, &self.slots[slot].main_uniforms, 0, bytemuck::bytes_of(&uniforms));

        if separate_mapping {
            // The mapping lens's depth only changes with the lens or the
            // scene: a still rig draws it once, not every frame.
            let key = {
                use std::hash::{Hash, Hasher};
                let mut h = std::collections::hash_map::DefaultHasher::new();
                for row in mapping.view_proj.iter() {
                    for v in row.iter() {
                        v.to_bits().hash(&mut h);
                    }
                }
                self.last_objects.hash(&mut h);
                for object in scene.objects.iter().take(PROJECTOR_VIEW_MAX_OBJECTS) {
                    object.mesh.hash(&mut h);
                    if let Some(mesh) = self.meshes.get(&object.mesh) {
                        (Arc::as_ptr(&mesh.source) as usize).hash(&mut h);
                    }
                }
                h.finish()
            };
            let size = self.map_depth_size;
            let entry = &mut self.slots[slot].map_depth;
            let stale = entry.as_ref().is_none_or(|(texture, _, drawn)| *drawn != key || texture.width() != size);
            if entry.as_ref().is_none_or(|(texture, ..)| texture.width() != size) {
                let texture = device.create_texture(&wgpu::TextureDescriptor {
                    label: Some("Map Sim mapping lens depth"),
                    size: wgpu::Extent3d { width: size, height: size, depth_or_array_layers: 1 },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format: PROJECTOR_VIEW_DEPTH_FORMAT,
                    usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
                    view_formats: &[],
                });
                let view = texture.create_view(&wgpu::TextureViewDescriptor::default());
                *entry = Some((texture, view, 0));
            }
            if stale {
                let mut depth_uniforms = ViewUniformsGpu::zeroed();
                depth_uniforms.view_proj = to_f32_mat(&mapping.view_proj);
                let slot_ref = &self.slots[slot];
                crate::churn_probe::write_buffer(queue, &slot_ref.depth_uniforms, 0, bytemuck::bytes_of(&depth_uniforms));
                let map_view = &slot_ref.map_depth.as_ref().expect("map depth made above").1;
                let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                    label: Some("Map Sim mapping lens depth"),
                    color_attachments: &[],
                    depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                        view: map_view,
                        depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Clear(1.0), store: wgpu::StoreOp::Store }),
                        stencil_ops: None,
                    }),
                    timestamp_writes: None,
                    occlusion_query_set: None,
                    multiview_mask: None,
                });
                pass.set_pipeline(&self.depth_pipeline);
                pass.set_bind_group(0, &slot_ref.depth_bind_group, &[]);
                self.draw_objects(&mut pass, scene);
                drop(pass);
                if let Some(entry) = self.slots[slot].map_depth.as_mut() {
                    entry.2 = key;
                }
            }
        }

        let content = request.content.unwrap_or(&self.blank_content_view);
        let slot_ref = &self.slots[slot];
        let map_depth_view = match (separate_mapping, slot_ref.map_depth.as_ref()) {
            (true, Some((_, view, _))) => view,
            _ => &self.unused_map_depth_view,
        };
        // Same buffers and views frame after frame: reuse the bind group.
        let bind_group = crate::gpu_object_cache::bind_group(
            device,
            Some("Map Sim projector view bind group"),
            &self.main_layout,
            &[
                wgpu::BindGroupEntry { binding: 0, resource: slot_ref.main_uniforms.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: self.objects.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::TextureView(map_depth_view) },
                wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::TextureView(content) },
                wgpu::BindGroupEntry { binding: 4, resource: wgpu::BindingResource::Sampler(&self.content_sampler) },
            ],
        );
        let (_, msaa_view, _, depth_view, _) = self.targets.get(&(width, height)).expect("targets made above");
        {
            // Drawn multisampled and resolved into the target: model edges and
            // the picture's edges on them no longer stair-step.
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("Map Sim projector view"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: msaa_view,
                    resolve_target: Some(target),
                    depth_slice: None,
                    ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::BLACK), store: wgpu::StoreOp::Discard },
                })],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: depth_view,
                    depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Clear(1.0), store: wgpu::StoreOp::Discard }),
                    stencil_ops: None,
                }),
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            pass.set_pipeline(&self.color_pipeline);
            pass.set_bind_group(0, &bind_group, &[]);
            self.draw_objects(&mut pass, scene);
        }
        if request.overlay.is_some_and(|overlay| overlay.cursor.is_some() || !overlay.markers.is_empty()) {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("Map Sim projector calibration overlay"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: target,
                    resolve_target: None,
                    depth_slice: None,
                    ops: wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store },
                })],
                ..Default::default()
            });
            pass.set_pipeline(&self.overlay_pipeline);
            pass.set_bind_group(0, &bind_group, &[]);
            pass.draw(0..3, 0..1);
        }
        true
    }
}

#[cfg(test)]
mod tests;
