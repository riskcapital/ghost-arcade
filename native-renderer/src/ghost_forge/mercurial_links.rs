//! Plankton network. The swarm owns it so a resized particle buffer cannot
//! leave a stale binding behind. Only the link subset incurs the search.
use super::{
    camera::Camera,
    gbuffer::{GpuMesh, VERTEX_BYTES},
    mercurial::Settings,
};
use wgpu::util::DeviceExt;
const MAX: u32 = 1536;
const SOURCE: &str = include_str!("mercurial_links.wgsl");
pub(super) struct Links {
    pub mesh: GpuMesh,
    controls: wgpu::Buffer,
    pipeline: wgpu::ComputePipeline,
    group: wgpu::BindGroup,
}
impl Links {
    pub fn new(device: &wgpu::Device, particles: &wgpu::Buffer) -> Self {
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Plankton network"),
            source: wgpu::ShaderSource::Wgsl(SOURCE.into()),
        });
        let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("Plankton links"),
            module: &module,
            layout: None,
            entry_point: Some("connect"),
            cache: None,
            compilation_options: Default::default(),
        });
        let buffer = |size, usage| {
            device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("Plankton network"),
                size,
                usage,
                mapped_at_creation: false,
            })
        };
        let controls = buffer(
            80,
            wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        );
        let vertices = buffer(
            u64::from(MAX) * 12 * VERTEX_BYTES,
            wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_SRC,
        );
        let topology: Vec<u32> = (0..MAX * 3)
            .flat_map(|i| {
                let k = i * 4;
                [k, k + 1, k + 2, k + 2, k + 1, k + 3]
            })
            .collect();
        let indices = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("Link indices"),
            usage: wgpu::BufferUsages::INDEX,
            contents: bytemuck::cast_slice(&topology),
        });
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Swarm positions"),
            layout: &pipeline.get_bind_group_layout(0),
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: controls.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: particles.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: vertices.as_entire_binding(),
                },
            ],
        });
        Self {
            mesh: GpuMesh {
                vertices,
                indices,
                index_count: 0,
                generation: 0,
            },
            controls,
            pipeline,
            group,
        }
    }
    pub fn update(
        &mut self,
        queue: &wgpu::Queue,
        camera: Camera,
        s: &Settings,
        bands: [f32; 4],
        available: u32,
    ) {
        let v = camera.view();
        let n = (s.nodes as u32).min(MAX).min(available);
        self.mesh.index_count = n * 18;
        let [x, y, z] = camera.position;
        let data = [
            [x, y, z, n as f32],
            [v[0][0], v[1][0], v[2][0], s.reach * (1. + bands[1] * 0.3)],
            [v[0][1], v[1][1], v[2][1], s.line_width],
            bands,
            [s.hue, s.spectrum, s.scale_variety, 0.],
        ];
        queue.write_buffer(&self.controls, 0, bytemuck::cast_slice(&data));
    }
    pub fn encode(&self, encoder: &mut wgpu::CommandEncoder) {
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
            label: Some("Swarm connections"),
            ..Default::default()
        });
        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, &self.group, &[]);
        pass.dispatch_workgroups((self.mesh.index_count / 18).div_ceil(64), 1, 1);
    }
}
#[test]
fn validate_network() {
    let m = naga::front::wgsl::parse_str(SOURCE)
        .unwrap_or_else(|e| panic!("{}", e.emit_to_string(SOURCE)));
    naga::valid::Validator::new(
        naga::valid::ValidationFlags::all(),
        naga::valid::Capabilities::SHADER_FLOAT16_IN_FLOAT32,
    )
    .validate(&m)
    .unwrap();
}
