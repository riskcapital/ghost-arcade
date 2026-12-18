use std::{fs, sync::Arc};

use base64::Engine;
use serde_json::Value;

#[derive(Clone, Copy, Debug)]
pub(crate) enum NativeComputeBufferBindingKind {
    Uniform,
    StorageRead,
    StorageReadWrite,
}

impl NativeComputeBufferBindingKind {
    pub(crate) fn signature(self) -> &'static str {
        match self {
            Self::Uniform => "uniform",
            Self::StorageRead => "storage-read",
            Self::StorageReadWrite => "storage-rw",
        }
    }

    pub(crate) fn buffer_usage(self) -> wgpu::BufferUsages {
        match self {
            Self::Uniform => {
                wgpu::BufferUsages::UNIFORM
                    | wgpu::BufferUsages::COPY_SRC
                    | wgpu::BufferUsages::COPY_DST
            }
            // INDEX too: a storage buffer a compute pass filled with u32
            // indices can feed draw_indexed / draw_indexed_indirect.
            Self::StorageRead | Self::StorageReadWrite => {
                wgpu::BufferUsages::STORAGE
                    | wgpu::BufferUsages::INDEX
                    | wgpu::BufferUsages::COPY_SRC
                    | wgpu::BufferUsages::COPY_DST
            }
        }
    }

    pub(crate) fn binding_type(self) -> wgpu::BindingType {
        match self {
            Self::Uniform => wgpu::BindingType::Buffer {
                ty: wgpu::BufferBindingType::Uniform,
                has_dynamic_offset: false,
                min_binding_size: None,
            },
            Self::StorageRead => wgpu::BindingType::Buffer {
                ty: wgpu::BufferBindingType::Storage { read_only: true },
                has_dynamic_offset: false,
                min_binding_size: None,
            },
            Self::StorageReadWrite => wgpu::BindingType::Buffer {
                ty: wgpu::BufferBindingType::Storage { read_only: false },
                has_dynamic_offset: false,
                min_binding_size: None,
            },
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub(crate) struct NativeComputeBindingLayoutSpec {
    pub(crate) binding: u32,
    pub(crate) kind: NativeComputeGraphBindingKind,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum NativeComputeGraphTextureDimension {
    D2,
    D2Array,
    /// A volume (`depth_or_array_layers` = depth): froxel grids, fluid and
    /// SDF fields. Only graph textures use it; source frames stay 2D.
    D3,
}

impl NativeComputeGraphTextureDimension {
    pub(crate) fn signature(self) -> &'static str {
        match self {
            Self::D2 => "texture-2d",
            Self::D2Array => "texture-2d-array",
            Self::D3 => "texture-3d",
        }
    }

    pub(crate) fn view_dimension(self) -> wgpu::TextureViewDimension {
        match self {
            Self::D2 => wgpu::TextureViewDimension::D2,
            Self::D2Array => wgpu::TextureViewDimension::D2Array,
            Self::D3 => wgpu::TextureViewDimension::D3,
        }
    }

    pub(crate) fn texture_dimension(self) -> wgpu::TextureDimension {
        match self {
            Self::D2 | Self::D2Array => wgpu::TextureDimension::D2,
            Self::D3 => wgpu::TextureDimension::D3,
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub(crate) enum NativeComputeGraphBindingKind {
    Buffer(NativeComputeBufferBindingKind),
    SourceFrameTexture(NativeComputeGraphTextureDimension),
    /// One layer of the full-resolution composite ping-pong texture, sampled
    /// as a plain 2D texture. Composition FX run the ordinary effect-pass
    /// chain over the finished composite, which must stay at output
    /// resolution — routing it through the square source-frame array would
    /// resample every pixel on screen. The layer index rides in
    /// `NativeComputeGraphBindingSpec::source_slot`.
    CompositeFrameTexture,
    SourceFrameSampler,
    /// Internal HDR passes that explicitly sample the graph mip chain.
    GraphMipSampler,
    /// A colour texture the graph declared in `textures[]`. Sampled as a
    /// filterable 2D float texture. The id rides in `resource_id`.
    GraphTexture,
    /// A depth texture the graph declared in `textures[]` (a shadow map, the
    /// scene depth). Read with `textureLoad`; no sampler is needed.
    GraphDepthTexture,
    /// A declared volume texture, sampled. 32-bit float volumes are bound
    /// unfilterable (read them with `textureLoad` or a non-filtering sampler).
    GraphVolumeTexture { filterable: bool },
    /// A declared 2D or 3D texture bound for compute writes
    /// (`texture_storage_{2d,3d}<format, write>`). The format and dimension
    /// come from the declaration, so they are part of the layout signature.
    GraphStorageTexture {
        format: NativeGraphTextureFormat,
        dimension: NativeComputeGraphTextureDimension,
    },
    /// The shared Rgba32Float data texture (one row per dataset, raw floats,
    /// `textureLoad` only): the slot DataHub streams live datasets into.
    DataTexture,
}

impl NativeComputeGraphBindingKind {
    pub(crate) fn signature(self) -> &'static str {
        match self {
            Self::Buffer(kind) => kind.signature(),
            Self::SourceFrameTexture(dimension) => dimension.signature(),
            Self::CompositeFrameTexture => "composite-frame-texture",
            Self::SourceFrameSampler => "source-frame-sampler",
            Self::GraphMipSampler => "graph-mip-sampler",
            Self::GraphTexture => "graph-texture",
            Self::GraphDepthTexture => "graph-depth-texture",
            Self::GraphVolumeTexture { filterable: true } => "graph-volume",
            Self::GraphVolumeTexture { filterable: false } => "graph-volume-unfilterable",
            Self::GraphStorageTexture { format, dimension } => match (format, dimension) {
                (NativeGraphTextureFormat::Rgba16Float, NativeComputeGraphTextureDimension::D3) => "graph-storage-rgba16float-3d",
                (NativeGraphTextureFormat::R16Float, NativeComputeGraphTextureDimension::D3) => "graph-storage-r16float-3d",
                (NativeGraphTextureFormat::R32Float, NativeComputeGraphTextureDimension::D3) => "graph-storage-r32float-3d",
                (NativeGraphTextureFormat::Rgba32Float, NativeComputeGraphTextureDimension::D3) => "graph-storage-rgba32float-3d",
                (NativeGraphTextureFormat::Rgba16Float, _) => "graph-storage-rgba16float-2d",
                (NativeGraphTextureFormat::R16Float, _) => "graph-storage-r16float-2d",
                (NativeGraphTextureFormat::R32Float, _) => "graph-storage-r32float-2d",
                (NativeGraphTextureFormat::Rgba32Float, _) => "graph-storage-rgba32float-2d",
                (NativeGraphTextureFormat::Rgba8Unorm, _) => "graph-storage-rgba8unorm-2d",
                (NativeGraphTextureFormat::Depth32Float, _) => "graph-storage-invalid",
            },
            Self::DataTexture => "data-texture",
        }
    }

    pub(crate) fn binding_type(self) -> wgpu::BindingType {
        match self {
            Self::Buffer(kind) => kind.binding_type(),
            Self::CompositeFrameTexture => wgpu::BindingType::Texture {
                sample_type: wgpu::TextureSampleType::Float { filterable: true },
                view_dimension: wgpu::TextureViewDimension::D2,
                multisampled: false,
            },
            Self::SourceFrameTexture(dimension) => wgpu::BindingType::Texture {
                sample_type: wgpu::TextureSampleType::Float { filterable: true },
                view_dimension: dimension.view_dimension(),
                multisampled: false,
            },
            Self::SourceFrameSampler | Self::GraphMipSampler => {
                wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering)
            }
            Self::GraphTexture => wgpu::BindingType::Texture {
                sample_type: wgpu::TextureSampleType::Float { filterable: true },
                view_dimension: wgpu::TextureViewDimension::D2,
                multisampled: false,
            },
            Self::GraphDepthTexture => wgpu::BindingType::Texture {
                sample_type: wgpu::TextureSampleType::Depth,
                view_dimension: wgpu::TextureViewDimension::D2,
                multisampled: false,
            },
            Self::GraphVolumeTexture { filterable } => wgpu::BindingType::Texture {
                sample_type: wgpu::TextureSampleType::Float { filterable },
                view_dimension: wgpu::TextureViewDimension::D3,
                multisampled: false,
            },
            Self::GraphStorageTexture { format, dimension } => wgpu::BindingType::StorageTexture {
                access: wgpu::StorageTextureAccess::WriteOnly,
                format: format.texture_format(),
                view_dimension: dimension.view_dimension(),
            },
            Self::DataTexture => wgpu::BindingType::Texture {
                sample_type: wgpu::TextureSampleType::Float { filterable: false },
                view_dimension: wgpu::TextureViewDimension::D2,
                multisampled: false,
            },
        }
    }
}

#[derive(Clone, Debug)]
pub(crate) struct NativeComputeGraphBufferSpec {
    pub(crate) id: String,
    pub(crate) byte_length: u64,
    pub(crate) kind: NativeComputeBufferBindingKind,
    pub(crate) initial_bytes: Vec<u8>,
    pub(crate) persistent: bool,
    pub(crate) clear: bool,
    pub(crate) indirect: bool,
}

impl NativeComputeGraphBufferSpec {
    /// The usages a graph buffer is created with: its binding kind, plus
    /// INDIRECT when a pass draws or dispatches from it.
    pub(crate) fn usage(&self) -> wgpu::BufferUsages {
        let mut usage = self.kind.buffer_usage();
        if self.indirect {
            usage |= wgpu::BufferUsages::INDIRECT;
        }
        usage
    }
}

/// Indirect arguments a step reads from a graph buffer created with
/// `indirect: true` (a compute pass writes them earlier in the frame).
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct NativeComputeGraphIndirectArgs {
    pub(crate) buffer_id: String,
    pub(crate) offset: u64,
}

/// Bytes of one argument block: dispatch is 3 u32, draw 4, indexed draw 5.
pub(crate) const INDIRECT_DISPATCH_BYTES: u64 = 12;
pub(crate) const INDIRECT_DRAW_BYTES: u64 = 16;
pub(crate) const INDIRECT_DRAW_INDEXED_BYTES: u64 = 20;

/// Whether `bytes` of arguments at `offset` fit a buffer of `byte_length`
/// (offsets must be 4-byte aligned).
pub(crate) fn indirect_args_fit(offset: u64, bytes: u64, byte_length: u64) -> bool {
    offset.is_multiple_of(4) && offset.saturating_add(bytes) <= byte_length
}

/// An index buffer a render draws with (`draw_indexed` /
/// `draw_indexed_indirect`): u32 indices from a graph buffer.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct NativeComputeGraphIndexBuffer {
    pub(crate) buffer_id: String,
    pub(crate) index_count: u32,
}

/// Encode a compute dispatch: direct, or from indirect arguments.
pub(crate) fn encode_graph_dispatch(
    pass: &mut wgpu::ComputePass<'_>,
    dispatch: [u32; 3],
    indirect: Option<(&wgpu::Buffer, u64)>,
) {
    match indirect {
        Some((buffer, offset)) => pass.dispatch_workgroups_indirect(buffer, offset),
        None => pass.dispatch_workgroups(dispatch[0].max(1), dispatch[1].max(1), dispatch[2].max(1)),
    }
}

/// Encode a render draw. With an index buffer the draw is indexed; with
/// indirect arguments the counts come from the GPU.
pub(crate) fn encode_graph_draw(
    pass: &mut wgpu::RenderPass<'_>,
    vertex_count: u32,
    instance_count: u32,
    index: Option<(&wgpu::Buffer, u32)>,
    indirect: Option<(&wgpu::Buffer, u64)>,
) {
    if let Some((buffer, _)) = index {
        pass.set_index_buffer(buffer.slice(..), wgpu::IndexFormat::Uint32);
    }
    match (index, indirect) {
        (Some(_), Some((args, offset))) => pass.draw_indexed_indirect(args, offset),
        (Some((_, index_count)), None) => pass.draw_indexed(0..index_count, 0, 0..instance_count),
        (None, Some((args, offset))) => pass.draw_indirect(args, offset),
        (None, None) => pass.draw(0..vertex_count, 0..instance_count),
    }
}

#[derive(Clone)]
pub(crate) struct NativeComputeGraphGpuBuffer {
    pub(crate) buffer: wgpu::Buffer,
    pub(crate) byte_length: u64,
    pub(crate) kind: NativeComputeBufferBindingKind,
    pub(crate) indirect: bool,
    /// Content revision: new on every creation and every upload from the
    /// app. A consumer that copies a read-only buffer can skip an unchanged one.
    pub(crate) revision: u64,
}

static GRAPH_BUFFER_REVISION: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

/// A fresh graph-buffer content revision.
pub(crate) fn next_graph_buffer_revision() -> u64 {
    GRAPH_BUFFER_REVISION.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
}

#[derive(Clone, Debug)]
pub(crate) struct NativeComputeGraphBindingSpec {
    pub(crate) binding: u32,
    pub(crate) resource_id: String,
    pub(crate) kind: NativeComputeGraphBindingKind,
    pub(crate) source_slot: Option<usize>,
}

#[derive(Clone, Debug)]
pub(crate) struct NativeComputeGraphPassPlan {
    pub(crate) name: String,
    pub(crate) cache_key: String,
    pub(crate) source: Arc<str>,
    pub(crate) entry: String,
    pub(crate) dispatch: [u32; 3],
    /// Dispatch from arguments in a graph buffer instead of `dispatch`.
    pub(crate) indirect: Option<NativeComputeGraphIndirectArgs>,
    pub(crate) bindings: Vec<NativeComputeGraphBindingSpec>,
}

#[derive(Clone, Debug)]
pub(crate) enum NativeComputeGraphRenderTarget {
    Snapshot,
    SourceFrame {
        source_id: String,
        slot: usize,
        seq: u64,
    },
    /// One layer of the full-resolution composite ping-pong texture. Used by
    /// composition FX, which run after the compositor has drawn every layer
    /// and must not lose resolution on the way through.
    CompositeFrame {
        index: usize,
    },
    /// A texture the graph declared in `textures[]`. A depth-format texture
    /// here makes the pass depth-only (a shadow map).
    GraphTexture {
        id: String,
    },
}

#[derive(Clone, Copy, Debug)]
pub(crate) enum NativeComputeGraphRenderBlend {
    Replace,
    Alpha,
    Add,
}

impl NativeComputeGraphRenderBlend {
    pub(crate) fn signature(self) -> &'static str {
        match self {
            Self::Replace => "replace",
            Self::Alpha => "alpha",
            Self::Add => "add",
        }
    }

    pub(crate) fn from_label(label: &str) -> Self {
        match label
            .trim()
            .to_ascii_lowercase()
            .replace('_', "-")
            .replace(' ', "-")
            .as_str()
        {
            "alpha" | "alpha-blend" | "premul" | "premultiplied-alpha" => Self::Alpha,
            "add" | "additive" | "plus" => Self::Add,
            _ => Self::Replace,
        }
    }

    pub(crate) fn blend_state(self) -> wgpu::BlendState {
        match self {
            Self::Replace => wgpu::BlendState::REPLACE,
            Self::Alpha => wgpu::BlendState::PREMULTIPLIED_ALPHA_BLENDING,
            Self::Add => wgpu::BlendState {
                color: wgpu::BlendComponent {
                    src_factor: wgpu::BlendFactor::One,
                    dst_factor: wgpu::BlendFactor::One,
                    operation: wgpu::BlendOperation::Add,
                },
                alpha: wgpu::BlendComponent {
                    src_factor: wgpu::BlendFactor::One,
                    dst_factor: wgpu::BlendFactor::One,
                    operation: wgpu::BlendOperation::Add,
                },
            },
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub(crate) enum NativeComputeGraphDepthCompare {
    Less,
    LessEqual,
    Always,
}

impl NativeComputeGraphDepthCompare {
    pub(crate) fn signature(self) -> &'static str {
        match self {
            Self::Less => "less",
            Self::LessEqual => "less-equal",
            Self::Always => "always",
        }
    }

    pub(crate) fn compare_function(self) -> wgpu::CompareFunction {
        match self {
            Self::Less => wgpu::CompareFunction::Less,
            Self::LessEqual => wgpu::CompareFunction::LessEqual,
            Self::Always => wgpu::CompareFunction::Always,
        }
    }

    pub(crate) fn from_label(label: &str) -> Self {
        match label
            .trim()
            .to_ascii_lowercase()
            .replace('_', "-")
            .replace(' ', "-")
            .as_str()
        {
            "less-equal" | "less-or-equal" | "lequal" => Self::LessEqual,
            "always" | "off" | "none" => Self::Always,
            _ => Self::Less,
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub(crate) enum NativeComputeGraphPrimitiveTopology {
    TriangleList,
    LineList,
}

impl NativeComputeGraphPrimitiveTopology {
    pub(crate) fn signature(self) -> &'static str {
        match self {
            Self::TriangleList => "triangle-list",
            Self::LineList => "line-list",
        }
    }

    pub(crate) fn topology(self) -> wgpu::PrimitiveTopology {
        match self {
            Self::TriangleList => wgpu::PrimitiveTopology::TriangleList,
            Self::LineList => wgpu::PrimitiveTopology::LineList,
        }
    }

    pub(crate) fn from_label(label: &str) -> Self {
        match label
            .trim()
            .to_ascii_lowercase()
            .replace('_', "-")
            .replace(' ', "-")
            .as_str()
        {
            "line" | "lines" | "line-list" => Self::LineList,
            _ => Self::TriangleList,
        }
    }
}

#[derive(Clone, Debug)]
pub(crate) struct NativeComputeGraphRenderPlan {
    pub(crate) name: String,
    pub(crate) cache_key: String,
    pub(crate) source: Arc<str>,
    pub(crate) vertex_entry: String,
    pub(crate) fragment_entry: String,
    pub(crate) clear: bool,
    pub(crate) include_snapshot: bool,
    pub(crate) generate_mips: bool,
    pub(crate) target: NativeComputeGraphRenderTarget,
    pub(crate) blend: NativeComputeGraphRenderBlend,
    pub(crate) vertex_count: u32,
    pub(crate) instance_count: u32,
    pub(crate) indirect_buffer_id: Option<String>,
    pub(crate) indirect_offset: u64,
    /// Draw indexed (u32 indices from a graph buffer). With
    /// `indirect_buffer_id` set this is `draw_indexed_indirect`.
    pub(crate) index_buffer: Option<NativeComputeGraphIndexBuffer>,
    pub(crate) clear_color: [f64; 4],
    pub(crate) primitive_topology: NativeComputeGraphPrimitiveTopology,
    pub(crate) depth_enabled: bool,
    pub(crate) depth_write: bool,
    pub(crate) depth_compare: NativeComputeGraphDepthCompare,
    /// Keep the depth an earlier pass in the same frame wrote instead of
    /// clearing it. Lets a blended pass depth-test against an opaque pass
    /// drawn just before it into the same target (particle depth of field:
    /// sharp grains opaque with depth, then out-of-focus grains blended over
    /// them without drawing through the grains in front). Only meaningful
    /// with depth_enabled.
    pub(crate) depth_load: bool,
    /// A graph depth texture to use as this pass's depth buffer instead of
    /// the core's shared one. Always stored, so a later pass can read it.
    pub(crate) depth_texture_id: Option<String>,
    /// The pass has no colour output (its target is a depth texture).
    pub(crate) depth_only: bool,
    pub(crate) bindings: Vec<NativeComputeGraphBindingSpec>,
}

#[derive(Clone, Debug)]
pub(crate) struct NativeComputeGraphReadbackSpec {
    pub(crate) id: String,
    pub(crate) include_bytes: bool,
}

/// Formats a graph may ask for. Kept short on purpose: each one is a
/// pipeline permutation.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum NativeGraphTextureFormat {
    Rgba16Float,
    Rgba8Unorm,
    Depth32Float,
    /// Volume and data formats (density, SDF, raw dataset rows).
    R16Float,
    R32Float,
    Rgba32Float,
}

impl NativeGraphTextureFormat {
    pub(crate) fn from_label(label: &str) -> Option<Self> {
        match label.trim().to_ascii_lowercase().replace(['_', '-', ' '], "").as_str() {
            "rgba16float" | "rgba16f" | "hdr" => Some(Self::Rgba16Float),
            "rgba8unorm" | "rgba8" => Some(Self::Rgba8Unorm),
            "depth32float" | "depth" => Some(Self::Depth32Float),
            "r16float" | "r16f" => Some(Self::R16Float),
            "r32float" | "r32f" => Some(Self::R32Float),
            "rgba32float" | "rgba32f" => Some(Self::Rgba32Float),
            _ => None,
        }
    }

    pub(crate) fn texture_format(self) -> wgpu::TextureFormat {
        match self {
            Self::Rgba16Float => wgpu::TextureFormat::Rgba16Float,
            Self::Rgba8Unorm => wgpu::TextureFormat::Rgba8Unorm,
            Self::Depth32Float => wgpu::TextureFormat::Depth32Float,
            Self::R16Float => wgpu::TextureFormat::R16Float,
            Self::R32Float => wgpu::TextureFormat::R32Float,
            Self::Rgba32Float => wgpu::TextureFormat::Rgba32Float,
        }
    }

    /// Sampled with filtering without FLOAT32_FILTERABLE.
    pub(crate) fn filterable(self) -> bool {
        !matches!(self, Self::R32Float | Self::Rgba32Float | Self::Depth32Float)
    }

    /// Storage-writable on every adapter. R16Float storage is an adapter
    /// format feature (Metal, D3D12 and lavapipe have it), checked when the
    /// texture is made.
    pub(crate) fn storage_guaranteed(self) -> bool {
        matches!(self, Self::Rgba16Float | Self::R32Float | Self::Rgba32Float | Self::Rgba8Unorm)
    }

    pub(crate) fn is_depth(self) -> bool {
        matches!(self, Self::Depth32Float)
    }

    pub(crate) fn bytes_per_pixel(self) -> u64 {
        match self {
            Self::Rgba16Float => 8,
            Self::Rgba8Unorm | Self::Depth32Float | Self::R32Float => 4,
            Self::R16Float => 2,
            Self::Rgba32Float => 16,
        }
    }
}

/// A texture owned by a graph: created on first use, kept by id, recreated
/// when its size or format changes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct NativeComputeGraphTextureSpec {
    pub(crate) id: String,
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) format: NativeGraphTextureFormat,
    /// A full mip chain, rebuilt after every pass that draws into it, so
    /// depth of field and blur can read coarser levels. Colour formats only.
    pub(crate) mips: bool,
    /// D2, or D3 for a volume of `depth` slices.
    pub(crate) dimension: NativeComputeGraphTextureDimension,
    /// Slices of a volume; 1 for a 2D texture.
    pub(crate) depth: u32,
    /// Also writable from compute (`graph-storage` bindings).
    pub(crate) storage: bool,
}

impl NativeComputeGraphTextureSpec {
    pub(crate) fn new_2d(id: String, width: u32, height: u32, format: NativeGraphTextureFormat) -> Self {
        Self {
            id,
            width,
            height,
            format,
            mips: false,
            dimension: NativeComputeGraphTextureDimension::D2,
            depth: 1,
            storage: false,
        }
    }

    pub(crate) fn is_volume(&self) -> bool {
        matches!(self.dimension, NativeComputeGraphTextureDimension::D3)
    }
}

/// Largest volume side a graph may declare (a 512^3 Rgba16Float volume is
/// 1 GiB, over the pool budget anyway).
pub(crate) const NATIVE_GRAPH_VOLUME_MAX_SIZE: u32 = 512;

/// Mip levels of a full chain down to 1x1.
pub(crate) fn graph_texture_mip_levels(width: u32, height: u32) -> u32 {
    32 - width.max(height).max(1).leading_zeros()
}

pub(crate) const NATIVE_GRAPH_TEXTURE_MAX_SIZE: u32 = 4096;

pub(crate) fn parse_compute_graph_texture(
    value: &Value,
) -> Result<NativeComputeGraphTextureSpec, String> {
    let Some(id) = string_at(value, &["id"]).or_else(|| string_at(value, &["name"])) else {
        return Err("compute_graph texture missing id".to_string());
    };
    let format_label = string_at(value, &["format"]).unwrap_or_else(|| "rgba16float".to_string());
    let Some(format) = NativeGraphTextureFormat::from_label(&format_label) else {
        return Err(format!(
            "compute_graph texture `{id}` has unsupported format `{format_label}`"
        ));
    };
    let size = number_at(value, &["size"]);
    let dimension = |key: &str| {
        number_at(value, &[key])
            .or(size)
            .unwrap_or(1024.0)
            .round()
            .clamp(1.0, NATIVE_GRAPH_TEXTURE_MAX_SIZE as f64) as u32
    };
    let mips = bool_at(value, &["mips"]).unwrap_or(false);
    if mips && format.is_depth() {
        return Err(format!("compute_graph texture `{id}`: depth textures cannot have mips"));
    }
    let volume = matches!(
        string_at(value, &["dimension"]).as_deref().map(str::to_ascii_lowercase).as_deref(),
        Some("3d" | "d3" | "volume" | "texture-3d")
    ) || number_at(value, &["depth"]).is_some();
    let storage = bool_at(value, &["storage"]).unwrap_or(volume);
    if storage && format.is_depth() {
        return Err(format!("compute_graph texture `{id}`: depth textures cannot be storage textures"));
    }
    if !volume {
        return Ok(NativeComputeGraphTextureSpec {
            id,
            width: dimension("width"),
            height: dimension("height"),
            format,
            mips,
            dimension: NativeComputeGraphTextureDimension::D2,
            depth: 1,
            storage,
        });
    }
    if mips || format.is_depth() {
        return Err(format!("compute_graph texture `{id}`: volumes are colour textures without mips"));
    }
    let side = |key: &str| {
        number_at(value, &[key])
            .or(size)
            .unwrap_or(64.0)
            .round()
            .clamp(1.0, NATIVE_GRAPH_VOLUME_MAX_SIZE as f64) as u32
    };
    Ok(NativeComputeGraphTextureSpec {
        id,
        width: side("width"),
        height: side("height"),
        format,
        mips: false,
        dimension: NativeComputeGraphTextureDimension::D3,
        depth: side("depth"),
        storage,
    })
}

pub(crate) fn compute_graph_binding_resource_id(value: &Value) -> Option<String> {
    string_at(value, &["resource"])
        .or_else(|| string_at(value, &["texture"]))
        .or_else(|| string_at(value, &["resource_id"]))
        .or_else(|| string_at(value, &["buffer"]))
}

pub(crate) fn compute_graph_binding_kind_from_value(
    value: &Value,
) -> Option<NativeComputeGraphBindingKind> {
    for label in [
        string_at(value, &["resource_kind"]),
        string_at(value, &["resource_type"]),
        string_at(value, &["binding_kind"]),
        string_at(value, &["kind"]),
        string_at(value, &["type"]),
        compute_graph_binding_resource_id(value),
    ]
    .into_iter()
    .flatten()
    {
        if let Some(kind) = compute_graph_binding_kind_from_str(&label) {
            return Some(kind);
        }
    }
    None
}

fn compute_graph_binding_kind_from_str(kind: &str) -> Option<NativeComputeGraphBindingKind> {
    let kind = kind
        .trim()
        .to_ascii_lowercase()
        .replace('_', "-")
        .replace(' ', "-");
    match kind.as_str() {
        "source-frame-texture"
        | "source-frame-texture-2d"
        | "source-texture"
        | "source-texture-2d"
        | "texture-2d" => Some(NativeComputeGraphBindingKind::SourceFrameTexture(
            NativeComputeGraphTextureDimension::D2,
        )),
        "source-frame-texture-array"
        | "source-frame-texture-2d-array"
        | "source-texture-array"
        | "source-texture-2d-array"
        | "texture-2d-array" => Some(NativeComputeGraphBindingKind::SourceFrameTexture(
            NativeComputeGraphTextureDimension::D2Array,
        )),
        "composite-frame-texture" | "composite-texture" | "composite-frame" => {
            Some(NativeComputeGraphBindingKind::CompositeFrameTexture)
        }
        "source-frame-sampler" | "source-sampler" => {
            Some(NativeComputeGraphBindingKind::SourceFrameSampler)
        }
        "graph-mip-sampler" => Some(NativeComputeGraphBindingKind::GraphMipSampler),
        "graph-texture" => Some(NativeComputeGraphBindingKind::GraphTexture),
        "graph-depth-texture" => Some(NativeComputeGraphBindingKind::GraphDepthTexture),
        // Resolved against the declared texture in plans.rs.
        "graph-volume" | "graph-volume-texture" | "volume-texture" => {
            Some(NativeComputeGraphBindingKind::GraphVolumeTexture { filterable: true })
        }
        "graph-storage" | "graph-storage-texture" | "storage-texture" => {
            Some(NativeComputeGraphBindingKind::GraphStorageTexture {
                format: NativeGraphTextureFormat::Rgba16Float,
                dimension: NativeComputeGraphTextureDimension::D2,
            })
        }
        "data-texture" | "datatexture" => Some(NativeComputeGraphBindingKind::DataTexture),
        _ => compute_binding_kind_from_str(&kind).map(NativeComputeGraphBindingKind::Buffer),
    }
}

pub(crate) fn compute_binding_kind_from_value(
    value: &Value,
) -> Option<NativeComputeBufferBindingKind> {
    string_at(value, &["kind"])
        .or_else(|| string_at(value, &["type"]))
        .or_else(|| string_at(value, &["buffer_type"]))
        .and_then(|kind| compute_binding_kind_from_str(&kind))
}

fn compute_binding_kind_from_str(kind: &str) -> Option<NativeComputeBufferBindingKind> {
    let kind = kind.trim().to_ascii_lowercase();
    match kind.as_str() {
        "uniform" | "uniform-buffer" | "uniform_buffer" => {
            Some(NativeComputeBufferBindingKind::Uniform)
        }
        "read" | "readonly" | "read-only" | "read_only" | "read-only-storage"
        | "read_only_storage" | "storage-read" | "storage_read" => {
            Some(NativeComputeBufferBindingKind::StorageRead)
        }
        "storage" | "readwrite" | "read-write" | "read_write" | "read_write_storage"
        | "read-write-storage" | "storage-rw" | "storage_rw"
        // An indirect-argument buffer: written by compute, read by
        // dispatch/draw indirect (`indirect` turns INDIRECT usage on).
        | "indirect" | "indirect-args" | "indirect_args" => {
            Some(NativeComputeBufferBindingKind::StorageReadWrite)
        }
        _ => None,
    }
}

pub(crate) fn parse_compute_graph_buffer(
    value: &Value,
) -> Result<NativeComputeGraphBufferSpec, String> {
    let Some(id) = string_at(value, &["id"])
        .or_else(|| string_at(value, &["name"]))
        .or_else(|| string_at(value, &["resource"]))
    else {
        return Err("compute_graph buffer missing id".to_string());
    };
    let kind = compute_binding_kind_from_value(value)
        .unwrap_or(NativeComputeBufferBindingKind::StorageReadWrite);
    let mut initial_bytes = compute_initial_bytes(value)?;
    let declared_size = number_at(value, &["byte_length"])
        .or_else(|| number_at(value, &["size"]))
        .or_else(|| number_at(value, &["bytes"]))
        .unwrap_or(initial_bytes.len().max(4) as f64)
        .round()
        .clamp(4.0, 512.0 * 1024.0 * 1024.0) as u64;
    let alignment = if matches!(kind, NativeComputeBufferBindingKind::Uniform) {
        16
    } else {
        4
    };
    let byte_length = align_u64(
        declared_size.max(initial_bytes.len() as u64).max(4),
        alignment,
    );
    if !initial_bytes.is_empty() {
        initial_bytes.resize(byte_length as usize, 0);
    }
    let persistent = bool_at(value, &["persistent"])
        .or_else(|| bool_at(value, &["persist"]))
        .or_else(|| bool_at(value, &["reuse"]))
        .unwrap_or(false);
    let clear = bool_at(value, &["clear"])
        .or_else(|| bool_at(value, &["reset"]))
        .unwrap_or(false);
    let indirect = bool_at(value, &["indirect"])
        .or_else(|| bool_at(value, &["draw_indirect"]))
        .or_else(|| bool_at(value, &["drawIndirect"]))
        .unwrap_or_else(|| {
            string_at(value, &["kind"])
                .or_else(|| string_at(value, &["type"]))
                .is_some_and(|kind| kind.to_ascii_lowercase().replace('_', "-").starts_with("indirect"))
        });
    Ok(NativeComputeGraphBufferSpec {
        id,
        byte_length,
        kind,
        initial_bytes,
        persistent,
        clear,
        indirect,
    })
}

fn compute_initial_bytes(value: &Value) -> Result<Vec<u8>, String> {
    if let Some(file_path) = string_at(value, &["initial_file"])
        .or_else(|| string_at(value, &["data_file"]))
        .or_else(|| string_at(value, &["bytes_file"]))
    {
        let bytes = fs::read(&file_path).map_err(|err| err.to_string())?;
        if bool_at(value, &["initial_file_delete"])
            .or_else(|| bool_at(value, &["data_file_delete"]))
            .or_else(|| bool_at(value, &["bytes_file_delete"]))
            .unwrap_or(false)
        {
            let _ = fs::remove_file(file_path);
        }
        let declared_len = number_at(value, &["initial_byte_length"])
            .or_else(|| number_at(value, &["data_byte_length"]))
            .or_else(|| number_at(value, &["bytes_byte_length"]))
            .unwrap_or(bytes.len() as f64)
            .round()
            .max(0.0) as usize;
        if bytes.len() < declared_len {
            return Err(format!(
                "compute_graph initial file payload is shorter than declared length: {} < {}",
                bytes.len(),
                declared_len
            ));
        }
        return Ok(bytes);
    }
    if let Some(encoded) = string_at(value, &["initial_b64"])
        .or_else(|| string_at(value, &["data_b64"]))
        .or_else(|| string_at(value, &["bytes_b64"]))
    {
        return base64::engine::general_purpose::STANDARD
            .decode(encoded.as_bytes())
            .map_err(|err| err.to_string());
    }
    if let Some(values) = value
        .get("initial_u32")
        .or_else(|| value.get("u32"))
        .and_then(Value::as_array)
    {
        let mut bytes = Vec::with_capacity(values.len() * 4);
        for value in values {
            let n = value
                .as_f64()
                .unwrap_or(0.0)
                .round()
                .clamp(0.0, u32::MAX as f64) as u32;
            bytes.extend_from_slice(&n.to_le_bytes());
        }
        return Ok(bytes);
    }
    if let Some(values) = value
        .get("initial_i32")
        .or_else(|| value.get("i32"))
        .and_then(Value::as_array)
    {
        let mut bytes = Vec::with_capacity(values.len() * 4);
        for value in values {
            let n = value
                .as_f64()
                .unwrap_or(0.0)
                .round()
                .clamp(i32::MIN as f64, i32::MAX as f64) as i32;
            bytes.extend_from_slice(&n.to_le_bytes());
        }
        return Ok(bytes);
    }
    if let Some(values) = value
        .get("initial_f32")
        .or_else(|| value.get("f32"))
        .and_then(Value::as_array)
    {
        let mut bytes = Vec::with_capacity(values.len() * 4);
        for value in values {
            let n = value.as_f64().unwrap_or(0.0).clamp(-1.0e20, 1.0e20) as f32;
            bytes.extend_from_slice(&n.to_le_bytes());
        }
        return Ok(bytes);
    }
    Ok(Vec::new())
}

pub(crate) fn dispatch_from_value(value: &Value) -> [u32; 3] {
    if let Some(values) = value.get("dispatch").and_then(Value::as_array) {
        return [
            values
                .first()
                .and_then(Value::as_f64)
                .unwrap_or(1.0)
                .round()
                .clamp(1.0, u32::MAX as f64) as u32,
            values
                .get(1)
                .and_then(Value::as_f64)
                .unwrap_or(1.0)
                .round()
                .clamp(1.0, u32::MAX as f64) as u32,
            values
                .get(2)
                .and_then(Value::as_f64)
                .unwrap_or(1.0)
                .round()
                .clamp(1.0, u32::MAX as f64) as u32,
        ];
    }
    [
        number_at(value, &["dispatch_x"])
            .or_else(|| number_at(value, &["x"]))
            .unwrap_or(1.0)
            .round()
            .clamp(1.0, u32::MAX as f64) as u32,
        number_at(value, &["dispatch_y"])
            .or_else(|| number_at(value, &["y"]))
            .unwrap_or(1.0)
            .round()
            .clamp(1.0, u32::MAX as f64) as u32,
        number_at(value, &["dispatch_z"])
            .or_else(|| number_at(value, &["z"]))
            .unwrap_or(1.0)
            .round()
            .clamp(1.0, u32::MAX as f64) as u32,
    ]
}

pub(crate) fn compute_graph_readbacks(
    params: &Value,
    buffers: &[NativeComputeGraphBufferSpec],
) -> Vec<NativeComputeGraphReadbackSpec> {
    if let Some(values) = params.get("readbacks").and_then(Value::as_array) {
        let mut out = Vec::new();
        for value in values {
            if let Some(id) = value.as_str() {
                out.push(NativeComputeGraphReadbackSpec {
                    id: id.to_string(),
                    include_bytes: false,
                });
            } else if let Some(id) =
                string_at(value, &["id"]).or_else(|| string_at(value, &["buffer"]))
            {
                out.push(NativeComputeGraphReadbackSpec {
                    id,
                    include_bytes: bool_at(value, &["include_bytes"])
                        .or_else(|| bool_at(value, &["includeBytes"]))
                        .or_else(|| bool_at(value, &["include_b64"]))
                        .or_else(|| bool_at(value, &["includeB64"]))
                        .or_else(|| bool_at(value, &["bytes"]))
                        .unwrap_or(false),
                });
            }
        }
        return out;
    }
    buffers
        .iter()
        .filter(|buffer| !matches!(buffer.kind, NativeComputeBufferBindingKind::Uniform))
        .last()
        .map(|buffer| {
            vec![NativeComputeGraphReadbackSpec {
                id: buffer.id.clone(),
                include_bytes: false,
            }]
        })
        .unwrap_or_default()
}

fn number_at(value: &Value, path: &[&str]) -> Option<f64> {
    let mut current = value;
    for key in path {
        current = current.get(*key)?;
    }
    current.as_f64()
}

fn bool_at(value: &Value, path: &[&str]) -> Option<bool> {
    let mut current = value;
    for key in path {
        current = current.get(*key)?;
    }
    current.as_bool()
}

fn string_at(value: &Value, path: &[&str]) -> Option<String> {
    let mut current = value;
    for key in path {
        current = current.get(*key)?;
    }
    current.as_str().map(ToString::to_string)
}

fn align_u64(value: u64, alignment: u64) -> u64 {
    if alignment == 0 {
        return value;
    }
    value.div_ceil(alignment).saturating_mul(alignment)
}
