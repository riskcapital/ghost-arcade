//! Goo (`{"kind": "goo"}`): stylised liquid for Apparition, art-directed
//! rather than simulated (`goo.wgsl`). Blobs drift on a curl-noise current
//! around a home point, in zero gravity unless gravity is set. They clump,
//! split and re-merge, burst on the beat, and splash onto the floor and up
//! to four collider spheres.
//!
//! The surface is traced exactly for every pixel after the opaque pass,
//! over a copy of the lit frame, and writes depth. It is never baked into a
//! voxel grid, so it stays smooth at any resolution, and a ray only tests
//! the blobs whose bounds it crosses. A picture (any layer's frame,
//! `gooSource: "layer-frame:<id>"`) can ride the flow.

use serde_json::Value;

use super::gbuffer::{DEPTH_FORMAT, HDR_FORMAT};

const SHADER: &str = include_str!("goo.wgsl");
/// The most blobs a goo holds.
pub(crate) const MAX_BLOBS: u32 = 256;
const BLOB_BYTES: u64 = 48;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Finish {
    Milk,
    Chrome,
    Iridescent,
    Glass,
    Glow,
}

impl Finish {
    fn parse(s: &str) -> Self {
        match s {
            "chrome" => Self::Chrome,
            "iridescent" => Self::Iridescent,
            "glass" => Self::Glass,
            "glow" => Self::Glow,
            _ => Self::Milk,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Settings {
    pub(crate) count: u32,
    pub(crate) size: [f32; 2],
    pub(crate) center: [f32; 3],
    pub(crate) spread: f32,
    pub(crate) flow: f32,
    pub(crate) flow_scale: f32,
    pub(crate) speed: f32,
    pub(crate) cohesion: f32,
    pub(crate) merge: f32,
    pub(crate) stretch: f32,
    pub(crate) wobble: f32,
    pub(crate) gravity: [f32; 3],
    pub(crate) drag: f32,
    pub(crate) floor: Option<f32>,
    pub(crate) colliders: Vec<[f32; 4]>,
    pub(crate) splash: f32,
    /// The beat, 0..1: each rise throws the goo out.
    pub(crate) impulse: f32,
    /// How strongly the music's kicks splash it (0: not at all).
    pub(crate) react: f32,
    /// The master audio's kick this frame (set by the layer, not parsed).
    pub(crate) beat: f32,
    pub(crate) finish: Finish,
    pub(crate) roughness: f32,
    pub(crate) glow: f32,
    pub(crate) ior: f32,
    /// Linear colours.
    pub(crate) color_a: [f32; 3],
    pub(crate) color_b: [f32; 3],
    pub(crate) swirl: f32,
    pub(crate) swirl_scale: f32,
    pub(crate) picture_mix: f32,
    pub(crate) picture_scale: f32,
    pub(crate) seed: u32,
}

fn num(v: &Value, key: &str, min: f32, max: f32, default: f32) -> f32 {
    v.get(key).and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite()).map_or(default, |x| x.clamp(min, max))
}

fn vec3(v: &Value, key: &str, limit: f32, default: [f32; 3]) -> [f32; 3] {
    let Some(a) = v.get(key).and_then(Value::as_array).filter(|a| a.len() >= 3) else { return default };
    std::array::from_fn(|k| a[k].as_f64().map_or(default[k], |x| (x as f32).clamp(-limit, limit)))
}

impl Settings {
    pub(crate) fn parse(v: &Value) -> Self {
        let colliders = v.get("colliders").and_then(Value::as_array).map(|list| {
            list.iter().filter_map(|c| {
                let a = c.as_array()?;
                let f = |k: usize| a.get(k).and_then(Value::as_f64).map(|x| x as f32);
                Some([f(0)?.clamp(-20., 20.), f(1)?.clamp(-20., 20.), f(2)?.clamp(-20., 20.), f(3)?.clamp(0., 10.)])
            }).take(4).collect()
        }).unwrap_or_default();
        Self {
            count: num(v, "count", 1., MAX_BLOBS as f32, 72.) as u32,
            size: [num(v, "sizeMin", 0.01, 1., 0.05), num(v, "sizeMax", 0.01, 1.5, 0.22)],
            center: vec3(v, "center", 20., [0., 1.2, 0.]),
            spread: num(v, "spread", 0.1, 6., 1.1),
            flow: num(v, "flow", 0., 6., 1.2),
            flow_scale: num(v, "flowScale", 0.1, 6., 1.3),
            speed: num(v, "speed", 0., 4., 1.),
            cohesion: num(v, "cohesion", 0., 6., 0.9),
            merge: num(v, "merge", 0.005, 0.5, 0.12),
            stretch: num(v, "stretch", 0., 1.5, 0.35),
            wobble: num(v, "wobble", 0., 2., 0.6),
            gravity: vec3(v, "gravity", 30., [0.; 3]),
            drag: num(v, "drag", 0., 8., 0.9),
            floor: v.get("floor").and_then(Value::as_f64).map(|y| y as f32),
            colliders,
            splash: num(v, "splash", 0., 12., 3.),
            impulse: num(v, "impulse", 0., 1., 0.),
            react: num(v, "react", 0., 2., 0.6),
            beat: 0.,
            finish: Finish::parse(v.get("finish").and_then(Value::as_str).unwrap_or("milk")),
            roughness: num(v, "roughness", 0.01, 1., 0.08),
            glow: num(v, "glow", 0., 8., 0.),
            ior: num(v, "ior", 1.0, 2.5, 1.33),
            color_a: vec3(v, "colorA", 4., [0.95, 0.32, 0.62]),
            color_b: vec3(v, "colorB", 4., [0.25, 0.55, 1.0]),
            swirl: num(v, "swirl", 0., 3., 0.6),
            swirl_scale: num(v, "swirlScale", 0.1, 8., 1.6),
            picture_mix: num(v, "pictureMix", 0., 1., 0.),
            picture_scale: num(v, "pictureScale", 0.1, 8., 1.),
            seed: num(v, "seed", 0., 65535., 7.) as u32,
        }
    }
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct Uniform {
    motion: [f32; 4],
    shape: [f32; 4],
    force: [f32; 4],
    center: [f32; 4],
    splash: [f32; 4],
    look: [f32; 4],
    col_a: [f32; 4],
    col_b: [f32; 4],
    tex: [f32; 4],
    size: [f32; 4],
    colliders: [[f32; 4]; 4],
}

pub(crate) struct Engine {
    blobs: wgpu::Buffer,
    uniform: wgpu::Buffer,
    step: wgpu::ComputePipeline,
    step_group: wgpu::BindGroup,
    draw: wgpu::RenderPipeline,
    draw_layout: wgpu::BindGroupLayout,
    sampler: wgpu::Sampler,
    blank: wgpu::TextureView,
    copies: Option<(u32, u32, wgpu::Texture, wgpu::TextureView, wgpu::Texture, wgpu::TextureView)>,
    /// Re-seed next frame (first frame, count or seed changed).
    reset: bool,
    seeded: Option<(u32, u32)>,
    last_time: Option<f32>,
    last_impulse: f32,
    frame: Uniform,
}

/// The step's source (it owns the blobs at group 0) and the drawing's
/// (it reads them at group 1, after the frame and lights).
fn sources() -> (String, String) {
    let (head, rest) = SHADER.split_once("@compute").expect("goo step");
    let (step_body, drawing) = rest.split_once("// ── Drawing").expect("goo drawing");
    // Past the rest of the marker's line.
    let drawing = drawing.split_once('\n').map_or("", |(_, d)| d);
    let step = format!("{}@compute{}", head.replace("@group(1)", "@group(0)"), step_body);
    let draw = format!("{}{}{}{}", super::FRAME_PRELUDE, super::LIGHT_FNS, head.replace("var<storage, read_write>", "var<storage, read>"), drawing);
    (step, draw)
}

impl Engine {
    pub(crate) fn new(device: &wgpu::Device, lit_layout: &wgpu::BindGroupLayout) -> Self {
        let module = |label: &str, src: String| device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some(label), source: wgpu::ShaderSource::Wgsl(src.into()) });
        let (step_src, draw_src) = sources();
        let step_module = module("Goo Step", step_src);
        let draw_module = module("Goo Draw", draw_src);

        let blobs = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Goo Blobs"), size: BLOB_BYTES * MAX_BLOBS as u64,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false,
        });
        let uniform = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Goo"), size: std::mem::size_of::<Uniform>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false,
        });
        let compute = wgpu::ShaderStages::COMPUTE;
        let step_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Goo Step"),
            entries: &[
                super::uniform_layout_entry(0, compute),
                wgpu::BindGroupLayoutEntry { binding: 1, visibility: compute, ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: false }, has_dynamic_offset: false, min_binding_size: None }, count: None },
            ],
        });
        let step = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("Goo Step"),
            layout: Some(&device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: None, bind_group_layouts: &[Some(&step_layout)], immediate_size: 0 })),
            module: &step_module, entry_point: Some("step"), compilation_options: Default::default(), cache: None,
        });
        let step_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Goo Step"), layout: &step_layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: uniform.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: blobs.as_entire_binding() },
            ],
        });

        let frag = wgpu::ShaderStages::FRAGMENT;
        let texture = |binding, sample_type| wgpu::BindGroupLayoutEntry {
            binding, visibility: frag,
            ty: wgpu::BindingType::Texture { sample_type, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false },
            count: None,
        };
        let draw_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Goo Draw"),
            entries: &[
                super::uniform_layout_entry(0, frag),
                wgpu::BindGroupLayoutEntry { binding: 1, visibility: frag, ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: true }, has_dynamic_offset: false, min_binding_size: None }, count: None },
                texture(2, wgpu::TextureSampleType::Float { filterable: true }),
                texture(3, wgpu::TextureSampleType::Depth),
                wgpu::BindGroupLayoutEntry { binding: 4, visibility: frag, ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering), count: None },
                texture(5, wgpu::TextureSampleType::Float { filterable: true }),
            ],
        });
        let draw = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Goo Draw"),
            layout: Some(&device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: None, bind_group_layouts: &[Some(lit_layout), Some(&draw_layout)], immediate_size: 0 })),
            vertex: wgpu::VertexState { module: &draw_module, entry_point: Some("vs_full"), compilation_options: Default::default(), buffers: &[] },
            primitive: Default::default(),
            depth_stencil: Some(wgpu::DepthStencilState {
                format: DEPTH_FORMAT, depth_write_enabled: Some(true), depth_compare: Some(wgpu::CompareFunction::Less),
                stencil: Default::default(), bias: Default::default(),
            }),
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &draw_module, entry_point: Some("fs_goo"), compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState { format: HDR_FORMAT, blend: None, write_mask: wgpu::ColorWrites::ALL })],
            }),
            multiview_mask: None,
            cache: None,
        });
        let blank = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Goo No Picture"), size: wgpu::Extent3d { width: 1, height: 1, depth_or_array_layers: 1 },
            mip_level_count: 1, sample_count: 1, dimension: wgpu::TextureDimension::D2, format: wgpu::TextureFormat::Rgba8Unorm,
            usage: wgpu::TextureUsages::TEXTURE_BINDING, view_formats: &[],
        }).create_view(&Default::default());
        Self {
            blobs, uniform, step, step_group, draw, draw_layout,
            sampler: device.create_sampler(&wgpu::SamplerDescriptor {
                mag_filter: wgpu::FilterMode::Linear, min_filter: wgpu::FilterMode::Linear,
                address_mode_u: wgpu::AddressMode::Repeat, address_mode_v: wgpu::AddressMode::Repeat, ..Default::default()
            }),
            blank,
            copies: None,
            reset: true,
            seeded: None,
            last_time: None,
            last_impulse: 0.0,
            frame: bytemuck::Zeroable::zeroed(),
        }
    }

    /// Move the blobs one frame.
    pub(crate) fn update(&mut self, queue: &wgpu::Queue, encoder: &mut wgpu::CommandEncoder, s: &Settings, time: f32, has_picture: bool) {
        let dt = match self.last_time {
            Some(last) if time > last && time - last < 0.25 => time - last,
            Some(_) => 1.0 / 60.0,
            None => 0.0,
        };
        self.last_time = Some(time);
        if self.seeded != Some((s.count, s.seed)) {
            self.seeded = Some((s.count, s.seed));
            self.reset = true;
        }
        // A rising beat (the impulse, or the music's kick) throws the goo out once.
        let level = s.impulse.max(s.beat * s.react).min(1.0);
        let kick = if level > self.last_impulse + 0.08 && level > 0.25 { level } else { 0.0 };
        self.last_impulse = level;
        let mut colliders = [[0.0; 4]; 4];
        for (slot, c) in colliders.iter_mut().zip(&s.colliders) {
            *slot = *c;
        }
        self.frame = Uniform {
            motion: [dt.min(1.0 / 30.0) * s.speed, time, s.flow, s.flow_scale],
            shape: [s.count as f32, s.stretch, s.merge, s.cohesion],
            force: [s.gravity[0], s.gravity[1], s.gravity[2], s.drag],
            center: [s.center[0], s.center[1], s.center[2], s.spread],
            splash: [kick, s.splash, s.floor.unwrap_or(-100.0), if self.reset { 1.0 } else { 0.0 }],
            look: [s.finish as u32 as f32, s.roughness, s.glow, s.ior],
            col_a: [s.color_a[0], s.color_a[1], s.color_a[2], s.swirl],
            col_b: [s.color_b[0], s.color_b[1], s.color_b[2], s.swirl_scale],
            tex: [s.picture_mix, s.picture_scale, if has_picture { 1.0 } else { 0.0 }, s.speed],
            size: [s.size[0].min(s.size[1]), s.size[1].max(s.size[0]), s.seed as f32, s.wobble],
            colliders,
        };
        self.reset = false;
        queue.write_buffer(&self.uniform, 0, bytemuck::bytes_of(&self.frame));
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Goo Step"), timestamp_writes: None });
        pass.set_pipeline(&self.step);
        pass.set_bind_group(0, &self.step_group, &[]);
        pass.dispatch_workgroups(s.count.div_ceil(64), 1, 1);
    }

    /// Draw the goo over the lit frame (after the opaque surfaces, before the fog).
    pub(crate) fn encode(&mut self, device: &wgpu::Device, encoder: &mut wgpu::CommandEncoder, targets: &super::gbuffer::FrameTargets, lit_group: &wgpu::BindGroup, picture: Option<&wgpu::TextureView>) {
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
            let (ct, cv) = make("Goo Scene", HDR_FORMAT);
            let (dt, dv) = make("Goo Depth", DEPTH_FORMAT);
            self.copies = Some((w, h, ct, cv, dt, dv));
        }
        let Some((_, _, ct, cv, dt, dv)) = self.copies.as_ref() else { return };
        let size = wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 };
        encoder.copy_texture_to_texture(targets.hdr_color.0.as_image_copy(), ct.as_image_copy(), size);
        encoder.copy_texture_to_texture(targets.depth.0.as_image_copy(), dt.as_image_copy(), size);
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Goo Draw"),
            layout: &self.draw_layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: self.uniform.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: self.blobs.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::TextureView(cv) },
                wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::TextureView(dv) },
                wgpu::BindGroupEntry { binding: 4, resource: wgpu::BindingResource::Sampler(&self.sampler) },
                wgpu::BindGroupEntry { binding: 5, resource: wgpu::BindingResource::TextureView(picture.unwrap_or(&self.blank)) },
            ],
        });
        let slot = crate::pass_timing::slot("goo");
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("Goo"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: &targets.hdr_color.1, resolve_target: None, depth_slice: None,
                ops: wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store },
            })],
            depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                view: &targets.depth.1,
                depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store }),
                stencil_ops: None,
            }),
            timestamp_writes: crate::pass_timing::render_writes(&slot),
            occlusion_query_set: None,
            multiview_mask: None,
        });
        pass.set_pipeline(&self.draw);
        pass.set_bind_group(0, lit_group, &[]);
        pass.set_bind_group(1, &group, &[]);
        pass.draw(0..3, 0..1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_read_with_defaults_and_clamps() {
        let s = Settings::parse(&serde_json::json!({ "count": 9999, "finish": "chrome", "colliders": [[0, 1, 0, 0.5], [1, 2]], "floor": 0 }));
        assert_eq!(s.count, MAX_BLOBS);
        assert_eq!(s.finish, Finish::Chrome);
        assert_eq!(s.colliders, vec![[0., 1., 0., 0.5]]);
        assert_eq!(s.floor, Some(0.));
        assert_eq!(s.gravity, [0.; 3], "zero gravity unless asked");
    }

    #[test]
    fn both_passes_validate() {
        let (step, draw) = sources();
        for (name, src) in [("step", step), ("draw", draw)] {
            let module = naga::front::wgsl::parse_str(&src).unwrap_or_else(|e| panic!("goo {name} parses: {}", e.emit_to_string(&src)));
            naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::all())
                .validate(&module)
                .unwrap_or_else(|e| panic!("goo {name} validates: {e:?}"));
        }
    }

    #[test]
    fn the_shader_splits_into_a_step_and_a_draw() {
        let (head, rest) = SHADER.split_once("@compute").unwrap();
        assert!(head.contains("struct Blob"));
        assert!(rest.contains("// ── Drawing") && rest.contains("fn fs_goo"));
    }
}
