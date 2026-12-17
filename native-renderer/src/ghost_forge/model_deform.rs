//! Deformations for a 3D model drawn by Apparition: the classic model3d
//! shader's `m_deform` (model_deform.wgsl, copied from
//! src/lib/renderer/model3dNative.ts) run as a compute pass over the
//! model's rest vertices into a posed copy each frame, so a deformed model
//! keeps the Forge's lighting, shadows, finishes and depth.

use super::gbuffer::{GpuMesh, VERTEX_BYTES};

const SHADER: &str = include_str!("model_deform.wgsl");

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct Params {
    a: [f32; 4],
    b: [f32; 4],
    c: [u32; 4],
}

/// The compute pipeline, shared by every deformed model of a layer.
pub(crate) struct DeformPipeline {
    pipeline: wgpu::ComputePipeline,
    layout: wgpu::BindGroupLayout,
}

impl DeformPipeline {
    pub(crate) fn new(device: &wgpu::Device) -> Self {
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("Forge Model Deform"), source: wgpu::ShaderSource::Wgsl(SHADER.into()) });
        let entry = |binding, ty| wgpu::BindGroupLayoutEntry { binding, visibility: wgpu::ShaderStages::COMPUTE, ty, count: None };
        let storage = |read_only| wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only }, has_dynamic_offset: false, min_binding_size: None };
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Model Deform"),
            entries: &[
                entry(0, wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None }),
                entry(1, storage(true)),
                entry(2, storage(false)),
            ],
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some("Forge Model Deform"), bind_group_layouts: &[Some(&layout)], immediate_size: 0 });
        let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("Forge Model Deform"),
            layout: Some(&pipeline_layout),
            module: &module,
            entry_point: Some("deform_vertices"),
            compilation_options: Default::default(),
            cache: None,
        });
        Self { pipeline, layout }
    }
}

/// One model's posed copy: drawn in place of the rest mesh while it deforms.
pub(crate) struct Deformed {
    pub(crate) mesh: GpuMesh,
    uniforms: wgpu::Buffer,
    group: wgpu::BindGroup,
    /// The rest mesh's generation it was made from.
    source: u64,
    vertices: u32,
}

impl Deformed {
    /// GPU bytes of the posed copy.
    pub(crate) fn memory_bytes(&self) -> u64 {
        self.mesh.memory_bytes() + self.uniforms.size()
    }

    /// The posed copy for `rest` (its vertex buffer must allow STORAGE),
    /// reused while the rest mesh is the same.
    pub(crate) fn ensure(slot: &mut Option<Self>, device: &wgpu::Device, pipe: &DeformPipeline, rest: &GpuMesh) {
        let vertices = (rest.vertices.size() / VERTEX_BYTES) as u32;
        if slot.as_ref().is_some_and(|d| d.source == rest.generation && d.vertices == vertices) {
            return;
        }
        let posed = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge Model Posed"),
            size: rest.vertices.size().max(VERTEX_BYTES),
            usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::STORAGE,
            mapped_at_creation: false,
        });
        let uniforms = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge Model Deform"),
            size: std::mem::size_of::<Params>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Forge Model Deform"),
            layout: &pipe.layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: uniforms.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: rest.vertices.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 2, resource: posed.as_entire_binding() },
            ],
        });
        let mesh = GpuMesh { vertices: posed, indices: rest.indices.clone(), index_count: rest.index_count, generation: rest.generation };
        *slot = Some(Self { mesh, uniforms, group, source: rest.generation, vertices });
    }

    /// Pose it for this frame: `deform` is the producer's (type, intensity,
    /// speed, scale, spread, to canonical, axis), `time` the layer's clock.
    pub(crate) fn encode(&self, queue: &wgpu::Queue, encoder: &mut wgpu::CommandEncoder, pipe: &DeformPipeline, deform: &[f32; 7], time: f32) {
        let params = Params {
            a: [deform[0], deform[1], deform[2], deform[3]],
            b: [deform[4], deform[5], deform[6], time],
            c: [self.vertices, 0, 0, 0],
        };
        queue.write_buffer(&self.uniforms, 0, bytemuck::bytes_of(&params));
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Forge Model Deform"), timestamp_writes: None });
        pass.set_pipeline(&pipe.pipeline);
        pass.set_bind_group(0, &self.group, &[]);
        let groups = self.vertices.div_ceil(64).max(1);
        pass.dispatch_workgroups(groups.min(65_535), groups.div_ceil(65_535), 1);
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn deform_shader_validates() {
        let module = naga::front::wgsl::parse_str(super::SHADER).unwrap_or_else(|e| panic!("{}", e.emit_to_string(super::SHADER)));
        naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::empty()).validate(&module).unwrap();
    }
}
