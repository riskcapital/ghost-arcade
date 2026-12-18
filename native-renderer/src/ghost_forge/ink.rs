//! A display-referred illustration pass for Apparition. One batched draw,
//! four coverage samples per pixel and a paper/registration pass. No HDR
//! reflections, temporal accumulation or camera bloom on the ink edges.
use super::ink_art::{self, Spec, Vertex};
const CODE: &str = include_str!("ink.wgsl");
const COLOR: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8Unorm;
pub(super) struct Press {
    marks: wgpu::RenderPipeline,
    print: wgpu::RenderPipeline,
    sheet: wgpu::TextureView,
    resolve: wgpu::TextureView,
    group: wgpu::BindGroup,
    finish: wgpu::Buffer,
    mesh: wgpu::Buffer,
    cpu: Vec<Vertex>,
    pixels: u64,
    time: Option<f32>,
    phase: f32,
    track: f32,
}
impl Press {
    pub(super) fn new(
        device: &wgpu::Device,
        width: u32,
        height: u32,
        format: wgpu::TextureFormat,
    ) -> Self {
        let tex = |samples| {
            device
                .create_texture(&wgpu::TextureDescriptor {
                    label: Some("Ink coverage"),
                    size: wgpu::Extent3d {
                        width,
                        height,
                        depth_or_array_layers: 1,
                    },
                    mip_level_count: 1,
                    sample_count: samples,
                    dimension: wgpu::TextureDimension::D2,
                    format: COLOR,
                    usage: wgpu::TextureUsages::RENDER_ATTACHMENT
                        | if samples == 1 {
                            wgpu::TextureUsages::TEXTURE_BINDING
                        } else {
                            wgpu::TextureUsages::empty()
                        },
                    view_formats: &[],
                })
                .create_view(&Default::default())
        };
        let sheet = tex(4);
        let resolve = tex(1);
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Ink"),
            source: wgpu::ShaderSource::Wgsl(CODE.into()),
        });
        let pipeline = |vs, fs, fmt, buffers: &[Option<wgpu::VertexBufferLayout<'_>>], count| {
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some("Ink"),
                layout: None,
                vertex: wgpu::VertexState {
                    module: &shader,
                    entry_point: Some(vs),
                    compilation_options: Default::default(),
                    buffers,
                },
                fragment: Some(wgpu::FragmentState {
                    module: &shader,
                    entry_point: Some(fs),
                    compilation_options: Default::default(),
                    targets: &[Some(wgpu::ColorTargetState {
                        format: fmt,
                        blend: (count > 1).then_some(wgpu::BlendState::ALPHA_BLENDING),
                        write_mask: wgpu::ColorWrites::ALL,
                    })],
                }),
                primitive: Default::default(),
                depth_stencil: None,
                multisample: wgpu::MultisampleState {
                    count,
                    ..Default::default()
                },
                multiview_mask: None,
                cache: None,
            })
        };
        let marks = pipeline(
            "mark",
            "pigment",
            COLOR,
            &[Some(wgpu::VertexBufferLayout {
                array_stride: std::mem::size_of::<Vertex>() as u64,
                step_mode: wgpu::VertexStepMode::Vertex,
                attributes: &wgpu::vertex_attr_array![0=>Float32x2,1=>Unorm8x4],
            })],
            4,
        );
        let print = pipeline("cover", "print_plate", format, &[], 1);
        let finish = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Ink settings"),
            size: 16,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Ink print"),
            layout: &print.get_bind_group_layout(0),
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(&resolve),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: finish.as_entire_binding(),
                },
            ],
        });
        Self {
            marks,
            print,
            sheet,
            resolve,
            group,
            finish,
            mesh: Self::buffer(device, 1 << 20),
            cpu: Vec::new(),
            pixels: width as u64 * height as u64,
            time: None,
            phase: 0.,
            track: 0.,
        }
    }
    fn buffer(device: &wgpu::Device, size: u64) -> wgpu::Buffer {
        device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Ink strokes"),
            size,
            usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        })
    }
    pub(super) fn bytes(&self) -> u64 {
        self.mesh.size() + 20 * self.pixels + 16
    }
    pub(super) fn render(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        enc: &mut wgpu::CommandEncoder,
        s: &Spec,
        time: f32,
        aspect: f32,
        output: &wgpu::TextureView,
    ) {
        // Integrate both rates so reversing travel on a live slider doesn't
        // send the camera across the whole history of a long set.
        match self.time.replace(time) {
            Some(t) if (0.0..=0.5).contains(&(time - t)) => {
                let dt = (time - t) * s.speed;
                self.phase += dt;
                self.track += dt * s.travel;
            }
            _ => {
                self.phase = time * s.speed;
                self.track = self.phase * s.travel;
            }
        }
        ink_art::draw_at(&mut self.cpu, s, self.phase, self.track, aspect);
        let data = bytemuck::cast_slice(&self.cpu);
        if self.mesh.size() < data.len() as u64 {
            self.mesh = Self::buffer(device, data.len().next_power_of_two() as u64);
        }
        queue.write_buffer(&self.mesh, 0, data);
        queue.write_buffer(
            &self.finish,
            0,
            bytemuck::cast_slice(&[s.grain, s.screen, s.spread, s.contrast]),
        );
        for first in [true, false] {
            let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("Ink impression"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: if first { &self.sheet } else { output },
                    resolve_target: first.then_some(&self.resolve),
                    depth_slice: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                        store: if first {
                            wgpu::StoreOp::Discard
                        } else {
                            wgpu::StoreOp::Store
                        },
                    },
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            if first {
                pass.set_pipeline(&self.marks);
                pass.set_vertex_buffer(0, self.mesh.slice(..));
                pass.draw(0..self.cpu.len() as u32, 0..1);
            } else {
                pass.set_pipeline(&self.print);
                pass.set_bind_group(0, &self.group, &[]);
                pass.draw(0..3, 0..1);
            }
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ink_validates() {
        let module = naga::front::wgsl::parse_str(CODE).unwrap();
        naga::valid::Validator::new(
            naga::valid::ValidationFlags::all(),
            naga::valid::Capabilities::all(),
        )
        .validate(&module)
        .unwrap();
    }
    #[test]
    fn music_changes_geometry_and_shading_for_every_plate() {
        for scene in 0..10 {
            let mut v = serde_json::json!({"scene":scene,"flight": if scene>=4 {1} else {0},"shrine":2,"robots":1,"cars":1});
            let mut cold = vec![];
            let mut hot = vec![];
            ink_art::draw(&mut cold, &Spec::read(&v), 5., 16. / 9.);
            v["hit"] = 0.8.into();
            v["energy"] = 0.9.into();
            v["tint"] = 0.51.into();
            ink_art::draw(&mut hot, &Spec::read(&v), 5., 16. / 9.);
            assert!(
                cold.iter().zip(&hot).any(|(a, b)| a.p != b.p),
                "scene {scene}"
            );
            assert!(
                cold.iter().zip(&hot).any(|(a, b)| a.c != b.c),
                "scene {scene}"
            );
        }
    }
    #[test]
    fn ten_plates_are_repeatable_and_animated() {
        for scene in 0..10 {
            let spec = Spec::read(
                &serde_json::json!({"scene":scene,"flight":if scene>=4 {1} else {0},"cars":0.7,"robots":0.7,"shrine":(scene%4)+1}),
            );
            let mut a = vec![];
            let mut b = vec![];
            for aspect in [9. / 16., 16. / 9., 32. / 9.] {
                ink_art::draw(&mut a, &spec, 3.1, aspect);
                assert!(a.len() > 5000 && a.len() < 1_000_000);
                assert!(a.iter().all(|v| v.p.iter().all(|p| p.is_finite())));
                ink_art::draw(&mut b, &spec, 3.1, aspect);
                assert_eq!(a, b);
                ink_art::draw(&mut b, &spec, 3.2, aspect);
                assert!(a != b);
            }
        }
    }
}
