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
    pub clump: f32,
    pub stiffness: f32,
    pub frequency: f32,
    pub shift: f32,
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
}
pub(crate) struct Pass {
    solve: wgpu::ComputePipeline,
    shadow: wgpu::RenderPipeline,
    draw: wgpu::RenderPipeline,
    solve_layout: wgpu::BindGroupLayout,
    read: wgpu::BindGroup,
    uniform: wgpu::Buffer,
    guides: wgpu::Buffer,
    last: Option<(wgpu::Buffer, u64, f32, bool)>,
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
        let guides = buf(u64::from(MAX_GUIDES * (POINTS * 3 + 4) * 16), U::STORAGE);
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
            .filter(|(b, id, _, looping)| {
                *b == mesh.vertices && *id == mesh.generation && *looping == (period > 0.)
            })
            .map_or(-1., |(_, _, last, _)| time - last);
        self.last = Some((mesh.vertices.clone(), mesh.generation, time, period > 0.));
        let uniforms = Params {
            model: draw.model,
            counts: [count, faces, g.children, POINTS],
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
}
