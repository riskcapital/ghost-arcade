// Secondary tracers use a fixed GPU pool. They sample the reconstructed
// liquid and contact volumes without feeding extra mass into the solver.
use super::{
    gbuffer::{GpuMesh, Vertex},
    matter_layer::MatterDesc,
    mpm_solver::MpmSolver,
    sdf_volume::SdfVolume,
};
const COUNT: u32 = 2048;
const SRC: &str = include_str!("runoff.wgsl");

pub(super) struct Runoff {
    pipeline: wgpu::ComputePipeline,
    sampler: wgpu::Sampler,
    uniforms: wgpu::Buffer,
    drops: wgpu::Buffer,
    pub film: wgpu::Buffer,
    pub beads: GpuMesh,
    pub foam: GpuMesh,
    tick: u32,
    last: f32,
    /// The step's bind groups by what they bind (particles, stage field,
    /// liquid field): one for each of the solver's two particle buffers.
    groups: Vec<((wgpu::Buffer, wgpu::Buffer, wgpu::TextureView, wgpu::TextureView), wgpu::BindGroup)>,
}

impl Runoff {
    pub fn new(device: &wgpu::Device) -> Self {
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Runoff"),
            source: wgpu::ShaderSource::Wgsl(SRC.into()),
        });
        let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("Runoff"),
            layout: None,
            module: &module,
            entry_point: Some("advance"),
            compilation_options: Default::default(),
            cache: None,
        });
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            min_filter: wgpu::FilterMode::Linear,
            mag_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        let buffer = |size, usage| {
            device.create_buffer(&wgpu::BufferDescriptor {
                size,
                usage,
                label: Some("Runoff"),
                mapped_at_creation: false,
            })
        };
        use wgpu::BufferUsages as U;
        let uniforms = buffer(64, U::UNIFORM | U::COPY_DST);
        let drops = buffer(
            COUNT as u64 * 2 * 32,
            U::STORAGE | U::COPY_DST | U::COPY_SRC,
        );
        let film = buffer(
            16 + 64 * 80 * 64 * 4,
            U::STORAGE | U::COPY_DST | U::COPY_SRC,
        );
        let mut indices = Vec::with_capacity(COUNT as usize * 24);
        for b in (0..COUNT * 6).step_by(6) {
            for j in 0..4 {
                let next = b + (j + 1) % 4;
                indices.extend([b + 4, b + j, next, b + 5, next, b + j]);
            }
        }
        let mesh = || {
            GpuMesh::new(
                device,
                &vec![Vertex::new([0.; 3], [0., 1., 0.]); COUNT as usize * 6],
                &indices,
            )
        };
        Self {
            pipeline,
            sampler,
            uniforms,
            drops,
            film,
            beads: mesh(),
            foam: mesh(),
            tick: 0,
            last: -1.,
            groups: Vec::new(),
        }
    }

    pub fn memory_bytes(&self) -> u64 {
        self.film.size()
            + self.drops.size()
            + self.uniforms.size()
            + self.beads.memory_bytes()
            + self.foam.memory_bytes()
    }

    #[allow(clippy::too_many_arguments)]
    pub fn step(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        solver: &MpmSolver,
        shape: &SdfVolume,
        water: &SdfVolume,
        desc: &MatterDesc,
        gravity: [f32; 3],
    ) {
        if self.last == solver.time {
            return;
        }
        if self.last > solver.time || self.tick == u32::MAX {
            encoder.clear_buffer(&self.film, 16, None);
            encoder.clear_buffer(&self.drops, 0, None);
            self.tick = 0;
        }
        self.tick += 1;
        self.last = solver.time;
        let d = solver.domain;
        let dt = d.time_scale * solver.frame_span / 60.;
        let shape_params = [
            [d.origin[0], d.origin[1], d.origin[2], d.dx],
            [gravity[0], gravity[1], gravity[2], dt],
            desc.detail,
        ];
        queue.write_buffer(&self.uniforms, 0, bytemuck::cast_slice(&shape_params));
        queue.write_buffer(
            &self.uniforms,
            48,
            bytemuck::cast_slice(&[solver.active, self.tick, COUNT, 0]),
        );
        queue.write_buffer(
            &self.film,
            0,
            bytemuck::cast_slice(&[
                self.tick,
                desc.detail[0].to_bits(),
                (solver.frame_span / (60. * desc.dry_seconds)).to_bits(),
                0,
            ]),
        );
        let entry = |binding, resource| wgpu::BindGroupEntry { binding, resource };
        let key = (solver.particles().clone(), shape.uniforms_buffer().clone(), shape.view.clone(), water.view.clone());
        if !self.groups.iter().any(|(have, _)| *have == key) {
            super::mpm_solver::note_made();
            let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("Runoff"),
                layout: &self.pipeline.get_bind_group_layout(0),
                entries: &[
                    entry(0, self.uniforms.as_entire_binding()),
                    entry(1, solver.particles().as_entire_binding()),
                    entry(2, shape.uniforms_buffer().as_entire_binding()),
                    entry(3, wgpu::BindingResource::TextureView(&shape.view)),
                    entry(4, wgpu::BindingResource::TextureView(&water.view)),
                    entry(5, wgpu::BindingResource::Sampler(&self.sampler)),
                    entry(6, self.drops.as_entire_binding()),
                    entry(7, self.film.as_entire_binding()),
                    entry(8, self.beads.vertices.as_entire_binding()),
                    entry(9, self.foam.vertices.as_entire_binding()),
                ],
            });
            if self.groups.len() >= 2 {
                self.groups.remove(0);
            }
            self.groups.push((key.clone(), group));
        }
        let group = self.groups.iter().find(|(have, _)| *have == key).map(|(_, g)| g.clone()).expect("made above");
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
            label: Some("Runoff"),
            timestamp_writes: None,
        });
        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, &group, &[]);
        pass.dispatch_workgroups(COUNT * 2 / 64, 1, 1);
    }
}

#[test]
fn runoff_shader() {
    let module =
        naga::front::wgsl::parse_str(SRC).unwrap_or_else(|e| panic!("{}", e.emit_to_string(SRC)));
    naga::valid::Validator::new(
        naga::valid::ValidationFlags::all(),
        naga::valid::Capabilities::all(),
    )
    .validate(&module)
    .unwrap();
}

#[test]
fn runoff_contact_creates_film_foam_spray_and_drips() {
    use super::{
        gbuffer::lit_frame_layout,
        mpm_solver::{MpmDomain, MpmMaterial, fill_box},
        sdf_volume::*,
    };
    let Some(gpu) = super::test_gpu_core_limits() else {
        return;
    };
    let (device, queue) = (&gpu.device, &gpu.queue);
    let scope = device.push_error_scope(wgpu::ErrorFilter::Validation);
    let domain = MpmDomain {
        origin: [-0.4, 0., -0.4],
        dx: 0.0125,
        dims: [64; 3],
        substeps: 2,
        gravity: 9.8,
        time_scale: 0.3,
    };
    // Two thin bands on opposite sides of a submerged ball. The upper band
    // is fast and aerated, the lower one slowly peels off the underside.
    let mut seeds = fill_box(
        &domain,
        [-0.03, 0.594, -0.03],
        [0.03, 0.605, 0.03],
        [1.9, 0., 0.],
        1,
    );
    seeds.extend(fill_box(
        &domain,
        [-0.03, 0.194, -0.03],
        [0.03, 0.205, 0.03],
        [0.1, 0., 0.],
        2,
    ));
    let solver = MpmSolver::new(device, domain, MpmMaterial::liquid_gold(), &seeds, 4096);
    let passes = SdfPasses::new(device, &lit_frame_layout(device));
    let mut encoder = device.create_command_encoder(&Default::default());
    let mut sphere = |radius| {
        let mut v = SdfVolume::new(
            device,
            &passes,
            domain.dims,
            adapter_r16_storage(&gpu.adapter),
        );
        v.update(
            queue,
            &SdfDesc {
                min: domain.origin,
                max: [0.4, 0.8, 0.4],
                forms: vec![Form::new(Shape::Sphere { radius }, [0., 0.4, 0.])],
                sculpt: Sculpt::default(),
                look: Look::default(),
                casts_shadow: false,
                time: 0.,
                depth: None,
            },
        );
        v.encode_build(&mut encoder);
        v
    };
    let shape = sphere(0.18);
    let water = sphere(0.20);
    let mut fx = Runoff::new(device);
    let desc = MatterDesc::parse(&serde_json::json!({"wetness":1,"spray":1,"drips":1,"foam":1}));
    fx.step(
        device,
        queue,
        &mut encoder,
        &solver,
        &shape,
        &water,
        &desc,
        [0., -9.8, 0.],
    );
    let size = fx.drops.size() + fx.film.size();
    let read = device.create_buffer(&wgpu::BufferDescriptor {
        size,
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
        label: None,
    });
    encoder.copy_buffer_to_buffer(&fx.drops, 0, &read, 0, fx.drops.size());
    encoder.copy_buffer_to_buffer(&fx.film, 0, &read, fx.drops.size(), fx.film.size());
    queue.submit([encoder.finish()]);
    read.slice(..).map_async(wgpu::MapMode::Read, |_| {});
    device.poll(wgpu::PollType::wait_indefinitely()).unwrap();
    if let Some(err) = pollster::block_on(scope.pop()) {
        panic!("{err}");
    }
    let bytes = read.slice(..).get_mapped_range().unwrap();
    let (tracers, film) = bytes.split_at(fx.drops.size() as usize);
    let mut live = [0; 3];
    for (i, d) in bytemuck::cast_slice::<u8, f32>(tracers)
        .chunks_exact(8)
        .enumerate()
    {
        assert!(d.iter().all(|v| v.is_finite()));
        if d[7] > 0. {
            live[if i >= COUNT as usize {
                0
            } else if i % 4 == 0 {
                1
            } else {
                2
            }] += 1;
        }
    }
    let hits = bytemuck::cast_slice::<u8, u32>(film)[4..]
        .iter()
        .filter(|v| **v != 0)
        .count();
    eprintln!("foam, drips, spray {live:?}, wet cells {hits}");
    assert!(hits > 0 && live.iter().all(|n| *n > 0));
}
