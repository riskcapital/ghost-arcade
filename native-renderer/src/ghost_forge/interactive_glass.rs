//! Interactive Stage glass: crystal blocks and crystal orbs refract the lit
//! frame (`interactive_glass.wgsl`). The pass runs after the opaque surfaces
//! and before the fog: it copies the lit colour and depth, then draws the
//! glass meshes (which the opaque pass left out) over them, writing depth so
//! the fog and the lens see the glass where it is.

use super::gbuffer::{GpuMesh, DEPTH_FORMAT, HDR_FORMAT, VERTEX_BYTES};

const SHADER: &str = include_str!("interactive_glass.wgsl");

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
pub(crate) struct GlassUniform {
    /// y lift, ior, dispersion (ior spread across rgb), highlight roughness.
    pub(crate) lift: [f32; 4],
    /// Beer absorption per metre (rgb).
    pub(crate) absorb: [f32; 4],
}

pub(crate) struct GlassPass {
    block: wgpu::RenderPipeline,
    orb: wgpu::RenderPipeline,
    layout: wgpu::BindGroupLayout,
    uniform: wgpu::Buffer,
    sampler: wgpu::Sampler,
    copies: Option<(u32, u32, wgpu::Texture, wgpu::TextureView, wgpu::Texture, wgpu::TextureView)>,
    /// Bumped when the copies are made again.
    copies_gen: u64,
    /// The bind group, kept until the copies or the stage's buffers change.
    group: Option<((u64, u64), wgpu::BindGroup)>,
}

impl GlassPass {
    pub(crate) fn new(device: &wgpu::Device, lit_layout: &wgpu::BindGroupLayout) -> Self {
        let source = format!("{}{}{}", super::FRAME_PRELUDE, super::LIGHT_FNS, SHADER);
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("Interactive Glass"), source: wgpu::ShaderSource::Wgsl(source.into()) });
        let frag = wgpu::ShaderStages::FRAGMENT;
        let storage = |binding| wgpu::BindGroupLayoutEntry {
            binding, visibility: frag,
            ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: true }, has_dynamic_offset: false, min_binding_size: None },
            count: None,
        };
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Interactive Glass"),
            entries: &[
                super::uniform_layout_entry(0, wgpu::ShaderStages::VERTEX | frag),
                storage(1),
                storage(2),
                wgpu::BindGroupLayoutEntry { binding: 3, visibility: frag, ty: wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: true }, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false }, count: None },
                wgpu::BindGroupLayoutEntry { binding: 4, visibility: frag, ty: wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Depth, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false }, count: None },
                wgpu::BindGroupLayoutEntry { binding: 5, visibility: frag, ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering), count: None },
            ],
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("Interactive Glass"), bind_group_layouts: &[Some(lit_layout), Some(&layout)], immediate_size: 0,
        });
        let attributes = [
            wgpu::VertexAttribute { format: wgpu::VertexFormat::Float32x3, offset: 0, shader_location: 0 },
            wgpu::VertexAttribute { format: wgpu::VertexFormat::Float32x3, offset: 16, shader_location: 1 },
            wgpu::VertexAttribute { format: wgpu::VertexFormat::Uint32, offset: 12, shader_location: 2 },
            wgpu::VertexAttribute { format: wgpu::VertexFormat::Uint32, offset: 28, shader_location: 3 },
        ];
        let pipe = |vs: &str, fs: &str| device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Interactive Glass"),
            layout: Some(&pipeline_layout),
            vertex: wgpu::VertexState {
                module: &module, entry_point: Some(vs), compilation_options: Default::default(),
                buffers: &[Some(wgpu::VertexBufferLayout { array_stride: VERTEX_BYTES, step_mode: wgpu::VertexStepMode::Vertex, attributes: &attributes })],
            },
            // Both sides: the meshes' winding is not relied on; the far side is discarded in the shader.
            primitive: wgpu::PrimitiveState { cull_mode: None, ..Default::default() },
            depth_stencil: Some(wgpu::DepthStencilState {
                format: DEPTH_FORMAT, depth_write_enabled: Some(true), depth_compare: Some(wgpu::CompareFunction::Less),
                stencil: Default::default(), bias: Default::default(),
            }),
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &module, entry_point: Some(fs), compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState { format: HDR_FORMAT, blend: None, write_mask: wgpu::ColorWrites::ALL })],
            }),
            multiview_mask: None,
            cache: None,
        });
        Self {
            block: pipe("vs_block", "fs_block"),
            orb: pipe("vs_orb", "fs_orb"),
            layout,
            uniform: device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("Interactive Glass"), size: std::mem::size_of::<GlassUniform>() as u64,
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false,
            }),
            sampler: device.create_sampler(&wgpu::SamplerDescriptor {
                mag_filter: wgpu::FilterMode::Linear, min_filter: wgpu::FilterMode::Linear,
                address_mode_u: wgpu::AddressMode::ClampToEdge, address_mode_v: wgpu::AddressMode::ClampToEdge, ..Default::default()
            }),
            copies: None,
            copies_gen: 0,
            group: None,
        }
    }

    /// Give back the full-resolution frame copies (no glass on the stage now).
    pub(crate) fn release(&mut self) {
        self.copies = None;
        self.group = None;
    }

    pub(crate) fn holds_copies(&self) -> bool {
        self.copies.is_some()
    }

    /// Copy the lit frame and depth, then draw `blocks` and `orbs` as glass.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn encode(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        targets: &super::gbuffer::FrameTargets,
        lit_group: &wgpu::BindGroup,
        uniform: GlassUniform,
        blocks: &wgpu::Buffer,
        balls: &wgpu::Buffer,
        buffers_gen: u64,
        meshes: (Option<&GpuMesh>, Option<&GpuMesh>),
    ) {
        if meshes.0.is_none() && meshes.1.is_none() {
            return;
        }
        let (w, h) = (targets.width, targets.height);
        if self.copies.as_ref().is_none_or(|c| c.0 != w || c.1 != h) {
            let make = |label: &str, format| {
                let t = device.create_texture(&wgpu::TextureDescriptor {
                    label: Some(label), size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
                    mip_level_count: 1, sample_count: 1, dimension: wgpu::TextureDimension::D2, format,
                    usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST, view_formats: &[],
                });
                let v = t.create_view(&Default::default());
                (t, v)
            };
            let (ct, cv) = make("Interactive Glass Scene", HDR_FORMAT);
            let (dt, dv) = make("Interactive Glass Depth", DEPTH_FORMAT);
            self.copies = Some((w, h, ct, cv, dt, dv));
            self.copies_gen += 1;
        }
        let Some((_, _, ct, cv, dt, dv)) = self.copies.as_ref() else { return };
        let size = wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 };
        encoder.copy_texture_to_texture(targets.hdr_color.0.as_image_copy(), ct.as_image_copy(), size);
        encoder.copy_texture_to_texture(targets.depth.0.as_image_copy(), dt.as_image_copy(), size);
        queue.write_buffer(&self.uniform, 0, bytemuck::bytes_of(&uniform));
        let key = (self.copies_gen, buffers_gen);
        if self.group.as_ref().is_none_or(|(k, _)| *k != key) {
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Interactive Glass"),
            layout: &self.layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: self.uniform.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: blocks.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 2, resource: balls.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::TextureView(cv) },
                wgpu::BindGroupEntry { binding: 4, resource: wgpu::BindingResource::TextureView(dv) },
                wgpu::BindGroupEntry { binding: 5, resource: wgpu::BindingResource::Sampler(&self.sampler) },
            ],
        });
            self.group = Some((key, group));
        }
        let Some((_, group)) = self.group.as_ref() else { return };
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("Interactive Glass"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: &targets.hdr_color.1, resolve_target: None, depth_slice: None,
                ops: wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store },
            })],
            depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                view: &targets.depth.1,
                depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store }),
                stencil_ops: None,
            }),
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });
        pass.set_bind_group(0, lit_group, &[]);
        pass.set_bind_group(1, group, &[]);
        for (pipeline, mesh) in [(&self.block, meshes.0), (&self.orb, meshes.1)] {
            let Some(mesh) = mesh.filter(|m| m.index_count > 0) else { continue };
            pass.set_pipeline(pipeline);
            pass.set_vertex_buffer(0, mesh.vertices.slice(..));
            pass.set_index_buffer(mesh.indices.slice(..), wgpu::IndexFormat::Uint32);
            pass.draw_indexed(0..mesh.index_count, 0, 0..1);
        }
    }
}
