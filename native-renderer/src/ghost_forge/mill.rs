//! Molting Mill. Immutable topology, GPU-generated foil, one small control upload.
use super::gbuffer::{GpuMesh, VERTEX_BYTES};
use wgpu::util::DeviceExt;
const SHADER: &str = concat!(include_str!("mill_core.wgsl"), include_str!("mill.wgsl"));
const STRIPS: u32 = 320;
const STEPS: u32 = 96;
const LANES: u32 = 9;
#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) struct Settings {
    pub speed: f32,
    pub pressure: f32,
    pub fracture: f32,
    pub memory: f32,
    pub cohesion: f32,
    pub regrowth: f32,
    pub foil: f32,
    pub wire: f32,
    pub thickness: f32,
    pub sweep: f32,
    pub beads: f32,
    pub radius: f32,
    pub current: f32,
    pub accent: [f32; 3],
}

#[derive(Default)]
struct History {
    last: Option<f32>,
    phase: f32,
    strain: f32,
    released: f32,
}
impl History {
    fn advance(&mut self, t: f32, p: &Settings) -> [f32; 4] {
        let dt = t - self.last.unwrap_or(t);
        if self.last.is_none() || !(0.0..=0.5).contains(&dt) {
            self.phase = t * p.speed;
            self.strain = p.pressure;
            self.released = p.fracture;
        } else {
            self.phase += dt * p.speed;
            let tau = if p.pressure > self.strain {
                0.13
            } else {
                0.25 + 4.0 * p.memory
            };
            self.strain += (p.pressure - self.strain) * (1.0 - (-dt / tau).exp());
            let target = (p.fracture + 0.31 * (self.strain - p.pressure).max(0.0)).min(1.0);
            let recovery = if target > self.released {
                0.24
            } else {
                0.32 + 5.0 * p.memory * (1.0 - p.regrowth)
            };
            self.released += (target - self.released) * (1.0 - (-dt / recovery).exp());
        }
        self.last = Some(t);
        [self.phase, self.strain, self.released, p.regrowth]
    }
}
fn indices() -> Vec<u32> {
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
pub(super) struct Mill {
    pub mesh: GpuMesh,
    pipeline: wgpu::ComputePipeline,
    group: wgpu::BindGroup,
    controls: wgpu::Buffer,
    history: History,
}
impl Mill {
    pub fn new(device: &wgpu::Device) -> Self {
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Mill ribbons"),
            source: wgpu::ShaderSource::Wgsl(SHADER.into()),
        });
        let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("Mill weave"),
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
                label: Some("Mill"),
                mapped_at_creation: false,
            })
        };
        let vertices = buffer(
            u64::from(STRIPS * (STEPS + 1) * LANES) * VERTEX_BYTES,
            wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::VERTEX,
        );
        let controls = buffer(
            80,
            wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        );
        let indices = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("Mill topology"),
            contents: bytemuck::cast_slice(&indices()),
            usage: wgpu::BufferUsages::INDEX,
        });
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Mill"),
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
            history: History::default(),
        }
    }
    pub fn update(
        &mut self,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        p: &Settings,
        t: f32,
        core: [f32; 4],
    ) {
        let strips = 36 + (220.0 * p.wire).round() as u32;
        let count = strips + p.beads.round() as u32;
        self.mesh.index_count = count * STEPS * (LANES - 1) * 6;
        let rows = count * (STEPS + 1);
        let data = [
            self.history.advance(t, p),
            [p.cohesion, p.foil, p.thickness, p.sweep],
            [p.accent[0], p.accent[1], p.accent[2], rows as f32],
            core,
            [strips as f32, p.radius, 0., 0.],
        ];
        queue.write_buffer(&self.controls, 0, bytemuck::cast_slice(&data));
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
            label: Some("Mill weave"),
            ..Default::default()
        });
        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, &self.group, &[]);
        pass.dispatch_workgroups(count, 1, 1);
    }
}
#[test]
fn mill_shader_and_topology() {
    let module = naga::front::wgsl::parse_str(SHADER)
        .unwrap_or_else(|e| panic!("{}", e.emit_to_string(SHADER)));
    naga::valid::Validator::new(
        naga::valid::ValidationFlags::all(),
        naga::valid::Capabilities::empty(),
    )
    .validate(&module)
    .unwrap();
    let ix = indices();
    assert_eq!(ix.len() as u32, STRIPS * STEPS * (LANES - 1) * 6);
    assert_eq!(
        ix.iter().max().copied(),
        Some(STRIPS * (STEPS + 1) * LANES - 1)
    );
}
