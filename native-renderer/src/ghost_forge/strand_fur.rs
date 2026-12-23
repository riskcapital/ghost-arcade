//! GPU guide simulation and child hairs. One groom per layer, on the first
//! visible indexed surface. The existing shell path stays independent.
use super::{
    FRAME_PRELUDE, LIGHT_FNS,
    gbuffer::{DEPTH_FORMAT, HDR_FORMAT, MeshDraw, NORMAL_FORMAT, VELOCITY_FORMAT},
    shell_fur::ShellFurSpec,
    uniform_layout_entry,
};
use wgpu::{BufferUsages as U, ShaderStages as S};
const MAX_GUIDES: u32 = 8192;
const POINTS: u32 = 13;
const SOLVE: &str = include_str!("strand_solve.wgsl");
const COMMON: &str = include_str!("strand_common.wgsl");
const SHADOW: &str = include_str!("strand_shadow.wgsl");
const DRAW: &str = include_str!("strand_draw.wgsl");

fn sources() -> [String; 3] {
    [
        format!("{COMMON}{SOLVE}"),
        format!("{COMMON}{SHADOW}"),
        format!(
            "{FRAME_PRELUDE}{LIGHT_FNS}{}{}{COMMON}{DRAW}",
            super::hair::HAIR_WGSL,
            super::ltc_lights::LTC_WGSL
        ),
    ]
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Groom {
    pub children: u32,
    pub plume: bool,
    pub clump: f32,
    pub stiffness: f32,
    pub frequency: f32,
    pub shift: f32,
    pub glow_wave: f32,
    pub glow_speed: f32,
    pub glow_freq: f32,
    pub glow_color: [f32; 3],
}
#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct Params {
    model: super::camera::Mat4,
    counts: [u32; 4],
    motion: [f32; 4],
    shape: [f32; 4],
    wind: [f32; 4],
    root: [f32; 4],
    tip: [f32; 4],
    bio_wave: [f32; 4],
    bio_color: [f32; 4],
}
pub(crate) struct Pass {
    solve: wgpu::ComputePipeline,
    shadow: wgpu::RenderPipeline,
    draw: wgpu::RenderPipeline,
    solve_layout: wgpu::BindGroupLayout,
    read: wgpu::BindGroup,
    uniform: wgpu::Buffer,
    guides: wgpu::Buffer,
    last: Option<(wgpu::Buffer, u64, f32, bool, bool)>,
}
pub(crate) struct Frame {
    group: wgpu::BindGroup,
    count: u32,
    children: u32,
    casts_shadow: bool,
}
fn storage(binding: u32, visibility: S, read_only: bool) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility,
        ty: wgpu::BindingType::Buffer {
            ty: wgpu::BufferBindingType::Storage { read_only },
            has_dynamic_offset: false,
            min_binding_size: None,
        },
        count: None,
    }
}
fn entry(binding: u32, b: &wgpu::Buffer) -> wgpu::BindGroupEntry<'_> {
    wgpu::BindGroupEntry {
        binding,
        resource: b.as_entire_binding(),
    }
}
impl Pass {
    pub fn new(
        device: &wgpu::Device,
        lit: &wgpu::BindGroupLayout,
        light: &wgpu::BindGroupLayout,
    ) -> Self {
        let label = Some("Strand dynamics");
        let solve_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label,
            entries: &[
                uniform_layout_entry(0, S::COMPUTE),
                storage(1, S::COMPUTE, false),
                storage(2, S::COMPUTE, true),
                storage(3, S::COMPUTE, true),
            ],
        });
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label,
            entries: &[
                uniform_layout_entry(0, S::VERTEX_FRAGMENT),
                storage(1, S::VERTEX, true),
            ],
        });
        let buf = |size, usage| {
            device.create_buffer(&wgpu::BufferDescriptor {
                label,
                size,
                usage,
                mapped_at_creation: false,
            })
        };
        let uniform = buf(
            std::mem::size_of::<Params>() as u64,
            U::UNIFORM | U::COPY_DST,
        );
        // Three vec4s per particle plus four per guide for the root frame.
        let guides = buf(
            u64::from(MAX_GUIDES * (POINTS * 3 + 4) * 16),
            if cfg!(test) {
                U::STORAGE | U::COPY_SRC
            } else {
                U::STORAGE
            },
        );
        let read = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label,
            layout: &layout,
            entries: &[entry(0, &uniform), entry(1, &guides)],
        });
        let [sim, depth, color] = sources().map(|s| {
            device.create_shader_module(wgpu::ShaderModuleDescriptor {
                label,
                source: wgpu::ShaderSource::Wgsl(s.into()),
            })
        });
        let solve = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label,
            layout: Some(
                &device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                    label,
                    bind_group_layouts: &[Some(&solve_layout)],
                    immediate_size: 0,
                }),
            ),
            module: &sim,
            entry_point: Some("integrate"),
            compilation_options: Default::default(),
            cache: None,
        });
        let render = |group: &wgpu::BindGroupLayout, module: &wgpu::ShaderModule, shade: bool| {
            let target = |format, blend| {
                Some(wgpu::ColorTargetState {
                    format,
                    blend,
                    write_mask: wgpu::ColorWrites::ALL,
                })
            };
            let targets = [
                target(HDR_FORMAT, Some(wgpu::BlendState::ALPHA_BLENDING)),
                target(NORMAL_FORMAT, None),
                target(VELOCITY_FORMAT, None),
            ];
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label,
                layout: Some(
                    &device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                        label,
                        bind_group_layouts: &[Some(group), Some(&layout)],
                        immediate_size: 0,
                    }),
                ),
                vertex: wgpu::VertexState {
                    module,
                    entry_point: Some("strand_vs"),
                    buffers: &[],
                    compilation_options: Default::default(),
                },
                primitive: wgpu::PrimitiveState {
                    topology: wgpu::PrimitiveTopology::TriangleStrip,
                    ..Default::default()
                },
                depth_stencil: Some(wgpu::DepthStencilState {
                    format: DEPTH_FORMAT,
                    depth_write_enabled: Some(true),
                    depth_compare: Some(wgpu::CompareFunction::LessEqual),
                    stencil: Default::default(),
                    bias: Default::default(),
                }),
                multisample: Default::default(),
                fragment: shade.then_some(wgpu::FragmentState {
                    module,
                    entry_point: Some("strand_fs"),
                    compilation_options: Default::default(),
                    targets: &targets,
                }),
                multiview_mask: None,
                cache: None,
            })
        };
        Self {
            solve,
            shadow: render(light, &depth, false),
            draw: render(lit, &color, true),
            solve_layout,
            read,
            uniform,
            guides,
            last: None,
        }
    }
    pub fn memory_bytes(&self) -> u64 {
        self.guides.size() + self.uniform.size()
    }
    pub fn prepare(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        draw: &MeshDraw,
        spec: ShellFurSpec,
        time: f32,
        period: f32,
    ) -> Frame {
        let mesh = draw.mesh;
        let g = spec.groom.unwrap();
        let faces = mesh.index_count / 3;
        let count = faces.min(MAX_GUIDES);
        let dt = self
            .last
            .as_ref()
            .filter(|(b, id, _, looping, outward)| {
                *b == mesh.vertices
                    && *id == mesh.generation
                    && *looping == (period > 0.)
                    && *outward == g.plume
            })
            .map_or(-1., |(_, _, last, _, _)| time - last);
        self.last = Some((
            mesh.vertices.clone(),
            mesh.generation,
            time,
            period > 0.,
            g.plume,
        ));
        let uniforms = Params {
            model: draw.model,
            counts: [count, faces, g.children, u32::from(g.plume)],
            motion: [time, dt, period, g.stiffness],
            shape: [spec.length, spec.thickness, spec.taper, g.clump],
            wind: [spec.gravity, spec.curl, spec.wind, g.frequency],
            root: [
                spec.root_color[0],
                spec.root_color[1],
                spec.root_color[2],
                spec.roughness,
            ],
            tip: [
                spec.tip_color[0],
                spec.tip_color[1],
                spec.tip_color[2],
                g.shift,
            ],
            bio_wave: [g.glow_wave, g.glow_speed, g.glow_freq, 0.0],
            bio_color: [g.glow_color[0], g.glow_color[1], g.glow_color[2], 0.0],
        };
        queue.write_buffer(&self.uniform, 0, bytemuck::bytes_of(&uniforms));
        let group = crate::gpu_object_cache::bind_group(
            device,
            Some("Guide roots"),
            &self.solve_layout,
            &[
                entry(0, &self.uniform),
                entry(1, &self.guides),
                entry(2, &mesh.vertices),
                entry(3, &mesh.indices),
            ],
        );
        Frame {
            group,
            count,
            children: g.children,
            casts_shadow: draw.casts_shadow,
        }
    }
    pub fn integrate(&self, encoder: &mut wgpu::CommandEncoder, f: &Frame) {
        let mut p = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
            label: Some("Strand solve"),
            timestamp_writes: None,
        });
        p.set_pipeline(&self.solve);
        p.set_bind_group(0, &f.group, &[]);
        p.dispatch_workgroups(f.count.div_ceil(64), 1, 1);
    }
    pub fn shadow(
        &self,
        encoder: &mut wgpu::CommandEncoder,
        f: &Frame,
        view: &wgpu::TextureView,
        light: &wgpu::BindGroup,
    ) {
        if !f.casts_shadow {
            return;
        }
        let mut p = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("Hair clump shadows"),
            color_attachments: &[],
            depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                view,
                depth_ops: Some(wgpu::Operations {
                    load: wgpu::LoadOp::Load,
                    store: wgpu::StoreOp::Store,
                }),
                stencil_ops: None,
            }),
            ..Default::default()
        });
        p.set_pipeline(&self.shadow);
        p.set_bind_group(0, light, &[]);
        p.set_bind_group(1, &self.read, &[]);
        p.draw(0..2 * POINTS, 0..f.count);
    }
    pub fn render(&self, p: &mut wgpu::RenderPass, f: &Frame, lit: &wgpu::BindGroup) {
        p.set_pipeline(&self.draw);
        p.set_bind_group(0, lit, &[]);
        p.set_bind_group(1, &self.read, &[]);
        p.draw(0..2 * POINTS, 0..f.count * f.children);
    }
}
#[cfg(test)]
mod tests {
    #[test]
    fn groom_shaders_validate() {
        for code in super::sources() {
            let m = naga::front::wgsl::parse_str(&code)
                .unwrap_or_else(|e| panic!("{}", e.emit_to_string(&code)));
            naga::valid::Validator::new(
                naga::valid::ValidationFlags::all(),
                naga::valid::Capabilities::empty(),
            )
            .validate(&m)
            .unwrap_or_else(|e| panic!("{}", e.emit_to_string(&code)));
        }
    }
    // Exercise the actual compute shader without a full scene or a render target.
    #[test]
    fn plume_keeps_roots_and_lengths_while_tips_follow_wind() {
        use super::super::{camera, gbuffer, test_gpu};
        let Some(gpu) = test_gpu() else { return };
        let device = &gpu.device;
        let layout = gbuffer::lit_frame_layout(device);
        let shadow = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: None,
            entries: &[super::uniform_layout_entry(0, wgpu::ShaderStages::VERTEX)],
        });
        let mut pass = super::Pass::new(device, &layout, &shadow);
        let vertices = [[0., 0., 0.], [0.02, 0., 0.], [0., 0.02, 0.]]
            .map(|p| gbuffer::Vertex::new(p, [0., 0., 1.]));
        let mesh = gbuffer::GpuMesh::new(device, &vertices, &[0, 1, 2]);
        let draw = gbuffer::MeshDraw {
            mesh: &mesh,
            model: camera::IDENTITY,
            prev_model: camera::IDENTITY,
            material: gbuffer::Material {
                albedo: [1.; 3],
                roughness: 0.5,
                metallic: 0.,
                emissive: [0.; 3],
                clearcoat: 0.,
                fade: 0.,
                finish: gbuffer::Finish::NONE,
            },
            casts_shadow: true,
            look: None,
            texture: None,
        };
        let spec = super::ShellFurSpec::parse(
            &serde_json::json!({"fur":{"mode":"strands","plume":true,"length":0.55,"wind":0.8}}),
            None,
        )
        .unwrap();
        const N: usize = super::POINTS as usize;
        const BYTES: u64 = (4 + 3 * super::POINTS) as u64 * 16;
        let staging = device.create_buffer(&wgpu::BufferDescriptor {
            label: None,
            size: BYTES,
            usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let mut sample = |time, period| -> [[f32; 3]; N] {
            let frame = pass.prepare(device, &gpu.queue, &draw, spec, time, period);
            let mut encoder = device.create_command_encoder(&Default::default());
            pass.integrate(&mut encoder, &frame);
            encoder.copy_buffer_to_buffer(&pass.guides, 0, &staging, 0, BYTES);
            gpu.queue.submit([encoder.finish()]);
            staging.slice(..).map_async(wgpu::MapMode::Read, |_| {});
            let _ = device.poll(wgpu::PollType::wait_indefinitely());
            let mapped = staging.slice(..).get_mapped_range().unwrap();
            let data = bytemuck::cast_slice::<u8, f32>(&mapped);
            let points = std::array::from_fn(|i| std::array::from_fn(|j| data[16 + i * 12 + j]));
            drop(mapped);
            staging.unmap();
            points
        };
        let distance = |a: [f32; 3], b: [f32; 3]| {
            a.iter()
                .zip(b)
                .map(|(x, y)| (x - y).powi(2))
                .sum::<f32>()
                .sqrt()
        };
        let start = sample(0., 0.);
        let segment = distance(start[0], start[1]);
        assert!(segment > 0.03);
        let mut last = start[N - 1];
        let mut travel = 0.0_f32;
        let mut step = 0.0_f32;
        for i in 1..=120 {
            let p = sample(i as f32 / 60., 0.);
            assert_eq!(p[0], start[0]);
            for pair in p.windows(2) {
                assert!((distance(pair[0], pair[1]) - segment).abs() < 1e-5);
            }
            travel = travel.max(distance(start[N - 1], p[N - 1]));
            step = step.max(distance(last, p[N - 1]));
            last = p[N - 1];
        }
        assert!(
            travel > 0.05 && step < 0.04,
            "tip displacement {travel}, largest step {step}"
        );
        let origin = sample(0., 8.);
        assert_ne!(origin, sample(2., 8.));
        assert_eq!(origin, sample(8., 8.));
        assert!(gpu.errors.lock().unwrap().is_empty());
    }
}
