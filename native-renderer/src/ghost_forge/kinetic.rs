//! Shared strip meshes. Each workgroup writes one strip to a reusable vertex buffer.
//! Kernels implement weave with one thread per row and a vec4 uniform array.
use super::gbuffer::{GpuMesh, VERTEX_BYTES};
use wgpu::util::DeviceExt;
#[derive(Default)]
pub(super) struct AsymmetricMemory {
    last: Option<f32>,
    phase: f32,
    strain: f32,
    released: f32,
}
impl AsymmetricMemory {
    pub fn advance(
        &mut self,
        t: f32,
        speed: f32,
        pressure: f32,
        fracture: f32,
        memory: f32,
        regrowth: f32,
    ) -> [f32; 4] {
        let dt = t - self.last.unwrap_or(t);
        if self.last.is_none() || !(0.0..=0.5).contains(&dt) {
            self.phase = t * speed;
            self.strain = pressure;
            self.released = fracture;
        } else {
            self.phase += dt * speed;
            let tau = if pressure > self.strain {
                0.13
            } else {
                0.25 + 4.0 * memory
            };
            self.strain += (pressure - self.strain) * (1.0 - (-dt / tau).exp());
            let target = (fracture + 0.31 * (self.strain - pressure).max(0.0)).min(1.0);
            let recovery = if target > self.released {
                0.24
            } else {
                0.32 + 5.0 * memory * (1.0 - regrowth)
            };
            self.released += (target - self.released) * (1.0 - (-dt / recovery).exp());
        }
        self.last = Some(t);
        [self.phase, self.strain, self.released, regrowth]
    }
}
fn indices<const STRIPS: u32, const STEPS: u32, const LANES: u32>() -> Vec<u32> {
    let mut ix = Vec::with_capacity((STRIPS * STEPS * (LANES - 1) * 6) as usize);
    for strip in 0..STRIPS {
        for row in 0..STEPS {
            for column in 0..LANES - 1 {
                let a = (strip * (STEPS + 1) + row) * LANES + column;
                ix.extend([a, a + LANES, a + 1, a + 1, a + LANES, a + LANES + 1]);
            }
        }
    }
    ix
}
pub(super) struct KineticMesh<
    const STRIPS: u32,
    const STEPS: u32,
    const LANES: u32,
    const BLOCKS: usize,
> {
    pub mesh: GpuMesh,
    pipeline: wgpu::ComputePipeline,
    group: wgpu::BindGroup,
    controls: wgpu::Buffer,
    last: Option<[[f32; 4]; BLOCKS]>,
}
impl<const STRIPS: u32, const STEPS: u32, const LANES: u32, const BLOCKS: usize>
    KineticMesh<STRIPS, STEPS, LANES, BLOCKS>
{
    pub fn new(device: &wgpu::Device, shader_src: &'static str) -> Self {
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Kinetic ribbons"),
            source: wgpu::ShaderSource::Wgsl(shader_src.into()),
        });
        let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("Kinetic weave"),
            layout: None,
            module: &shader,
            entry_point: Some("weave"),
            compilation_options: Default::default(),
            cache: None,
        });
        let buffer = |size, usage| {
            device.create_buffer(&wgpu::BufferDescriptor {
                size,
                usage,
                label: Some("Kinetic"),
                mapped_at_creation: false,
            })
        };
        let vertices = buffer(
            u64::from(STRIPS * (STEPS + 1) * LANES) * VERTEX_BYTES,
            wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::VERTEX,
        );
        let controls = buffer(
            (BLOCKS * 16) as u64,
            wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        );
        let indices = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("Kinetic topology"),
            contents: bytemuck::cast_slice(&indices::<STRIPS, STEPS, LANES>()),
            usage: wgpu::BufferUsages::INDEX,
        });
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Kinetic"),
            layout: &pipeline.get_bind_group_layout(0),
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: controls.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: vertices.as_entire_binding(),
                },
            ],
        });
        Self {
            mesh: GpuMesh {
                vertices,
                indices,
                index_count: 0,
            },
            pipeline,
            group,
            controls,
            last: None,
        }
    }

    pub fn dispatch(
        &mut self,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        count: u32,
        data: [[f32; 4]; BLOCKS],
    ) {
        assert!(count <= STRIPS);
        let index_count = count * STEPS * (LANES - 1) * 6;
        if self.mesh.index_count == index_count && self.last.as_ref() == Some(&data) {
            return;
        }
        self.mesh.index_count = index_count;
        self.last = Some(data);
        queue.write_buffer(&self.controls, 0, bytemuck::cast_slice(&data));
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
            label: Some("Kinetic weave"),
            ..Default::default()
        });
        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, &self.group, &[]);
        pass.dispatch_workgroups(count, 1, 1);
    }
}

#[test]
fn kinetic_indices() {
    const STRIPS: u32 = 3;
    const STEPS: u32 = 8;
    const LANES: u32 = 5;
    let ix = indices::<STRIPS, STEPS, LANES>();
    assert_eq!(ix.len() as u32, STRIPS * STEPS * (LANES - 1) * 6);
    assert_eq!(
        ix.iter().max().copied(),
        Some(STRIPS * (STEPS + 1) * LANES - 1)
    );
}

#[test]
fn kinetic_memory_release_and_seek() {
    let mut h = AsymmetricMemory::default();
    h.advance(0., 1., 1., 0.2, 1., 0.);
    let a = h.advance(0.1, 1., 0., 0.2, 1., 0.);
    assert!(a[1] > 0.95 && a[2] > 0.2);
    assert_eq!(h.advance(0., 1., 0., 0.2, 1., 0.), [0., 0., 0.2, 0.]);
}
