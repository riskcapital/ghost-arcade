//! The operator's cursor on the Live Output window ("Show cursor on output"
//! in Settings): a crosshair, ring, reticle, dot or full-length lines where
//! the mouse is over the editor canvas, for aiming a projector.
//!
//! Drawn onto the window's surface after the program picture is copied in,
//! never into the output mirror, so recordings, NDI, Syphon / Spout and the
//! LED outputs stay clean. The editor sends `set_output_cursor` with the
//! position (0..1, top-left origin, already moved through the Master Warp)
//! and the style from settings.

use serde_json::Value;

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct CursorState {
    pub visible: bool,
    pub x: f32,
    pub y: f32,
    /// 0 crosshair, 1 circle, 2 dot, 3 reticle, 4 full-length lines.
    pub style: u32,
    pub size: f32,
    pub thickness: f32,
    pub color: [f32; 3],
    pub opacity: f32,
}

impl Default for CursorState {
    fn default() -> Self {
        Self { visible: false, x: 0.5, y: 0.5, style: 0, size: 28.0, thickness: 2.0, color: [1.0, 1.0, 1.0], opacity: 0.85 }
    }
}

fn style_id(name: &str) -> u32 {
    match name {
        "circle" => 1,
        "dot" => 2,
        "reticle" => 3,
        "fullscreen" => 4,
        _ => 0,
    }
}

/// `#rrggbb` (or `#rgb`) to 0..1 sRGB; white when it does not parse.
fn parse_color(text: &str) -> [f32; 3] {
    let hex = text.trim().trim_start_matches('#');
    let expanded: String = if hex.len() == 3 { hex.chars().flat_map(|c| [c, c]).collect() } else { hex.to_string() };
    if expanded.len() != 6 {
        return [1.0; 3];
    }
    let channel = |i: usize| u8::from_str_radix(&expanded[i..i + 2], 16).map(|v| v as f32 / 255.0);
    match (channel(0), channel(2), channel(4)) {
        (Ok(r), Ok(g), Ok(b)) => [r, g, b],
        _ => [1.0; 3],
    }
}

/// The command's fields over the current state (missing fields keep theirs).
pub(crate) fn parse_command(command: &Value, current: CursorState) -> CursorState {
    let num = |key: &str| command.get(key).and_then(Value::as_f64).filter(|v| v.is_finite());
    let mut next = current;
    if let Some(visible) = command.get("visible").and_then(Value::as_bool) {
        next.visible = visible;
    }
    if let Some(x) = num("x") {
        next.x = x.clamp(0.0, 1.0) as f32;
    }
    if let Some(y) = num("y") {
        next.y = y.clamp(0.0, 1.0) as f32;
    }
    if let Some(style) = command.get("style").and_then(Value::as_str) {
        next.style = style_id(style);
    }
    if let Some(size) = num("size") {
        next.size = size.clamp(2.0, 256.0) as f32;
    }
    if let Some(thickness) = num("thickness") {
        next.thickness = thickness.clamp(1.0, 20.0) as f32;
    }
    if let Some(color) = command.get("color").and_then(Value::as_str) {
        next.color = parse_color(color);
    }
    if let Some(opacity) = num("opacity") {
        next.opacity = opacity.clamp(0.0, 1.0) as f32;
    }
    next
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct Uniforms {
    /// Cursor centre in pixels, surface size in pixels.
    center_size: [f32; 4],
    /// Half size, thickness, style, opacity.
    shape: [f32; 4],
    color: [f32; 4],
}

const SHADER: &str = r#"
struct U {
  center_size: vec4<f32>,
  shape: vec4<f32>,
  color: vec4<f32>,
};
@group(0) @binding(0) var<uniform> u: U;

@vertex
fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  let p = vec2<f32>(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4<f32>(p * 2.0 - 1.0, 0.0, 1.0);
}

// Inside the style's shape, grown by `grow` pixels (the dark outline).
fn inside(d: vec2<f32>, grow: f32) -> bool {
  let half = u.shape.x;
  let th = u.shape.y * 0.5 + grow;
  let style = u32(u.shape.z + 0.5);
  let a = abs(d);
  if (style == 4u) {
    return a.x <= th || a.y <= th;
  }
  // Crosshair arms leave a gap of twice the thickness each side of centre.
  let gap = max(u.shape.y * 2.0 - grow, 0.0);
  let arms = (a.y <= th && a.x <= half + grow && a.x >= gap) || (a.x <= th && a.y <= half + grow && a.y >= gap);
  let ring = abs(length(d) - (half - u.shape.y * 0.5)) <= th;
  if (style == 1u) { return ring; }
  if (style == 2u) { return length(d) <= max(half * 0.35, u.shape.y) + grow; }
  if (style == 3u) { return arms || ring; }
  return arms;
}

@fragment
fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let d = pos.xy - u.center_size.xy;
  let opacity = u.shape.w;
  if (inside(d, 0.0)) {
    return vec4<f32>(u.color.rgb, opacity);
  }
  if (inside(d, 1.5)) {
    return vec4<f32>(0.0, 0.0, 0.0, 0.6 * opacity);
  }
  discard;
  // Unreachable, but D3D's shader compiler rejects a fragment shader whose
  // last statement is `discard` ("control may reach end of non-void function").
  return vec4<f32>(0.0);
}
"#;

struct Gpu {
    format: wgpu::TextureFormat,
    pipeline: wgpu::RenderPipeline,
    buffer: wgpu::Buffer,
    bind_group: wgpu::BindGroup,
}

#[derive(Default)]
pub(crate) struct OutputCursor {
    pub(crate) state: CursorState,
    gpu: Option<Gpu>,
}

fn srgb_to_linear(c: f32) -> f32 {
    if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) }
}

impl OutputCursor {
    pub(crate) fn apply(&mut self, command: &Value) {
        self.state = parse_command(command, self.state);
    }

    fn ensure(&mut self, device: &wgpu::Device, format: wgpu::TextureFormat) -> &Gpu {
        if self.gpu.as_ref().map(|gpu| gpu.format) != Some(format) {
            let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some("Output cursor"),
                source: wgpu::ShaderSource::Wgsl(SHADER.into()),
            });
            let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("Output cursor uniforms"),
                entries: &[wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                }],
            });
            let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                label: Some("Output cursor"),
                bind_group_layouts: &[Some(&layout)],
                immediate_size: 0,
            });
            let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some("Output cursor"),
                layout: Some(&pipeline_layout),
                vertex: wgpu::VertexState {
                    module: &module,
                    entry_point: Some("vs"),
                    compilation_options: Default::default(),
                    buffers: &[],
                },
                fragment: Some(wgpu::FragmentState {
                    module: &module,
                    entry_point: Some("fs"),
                    compilation_options: Default::default(),
                    targets: &[Some(wgpu::ColorTargetState {
                        format,
                        blend: Some(wgpu::BlendState::ALPHA_BLENDING),
                        write_mask: wgpu::ColorWrites::ALL,
                    })],
                }),
                primitive: Default::default(),
                depth_stencil: None,
                multisample: Default::default(),
                multiview_mask: None,
                cache: None,
            });
            let buffer = device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("Output cursor uniforms"),
                size: std::mem::size_of::<Uniforms>() as u64,
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            });
            let bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("Output cursor uniforms"),
                layout: &layout,
                entries: &[wgpu::BindGroupEntry { binding: 0, resource: buffer.as_entire_binding() }],
            });
            self.gpu = Some(Gpu { format, pipeline, buffer, bind_group });
        }
        self.gpu.as_ref().expect("cursor pipeline")
    }

    /// Draw onto the window's surface texture, after the picture is in it.
    pub(crate) fn draw(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        target: &wgpu::Texture,
        width: u32,
        height: u32,
    ) {
        if !self.state.visible || self.state.opacity <= 0.0 || width == 0 || height == 0 {
            return;
        }
        let state = self.state;
        let format = target.format();
        let color = if format.is_srgb() { state.color.map(srgb_to_linear) } else { state.color };
        let gpu = self.ensure(device, format);
        let uniforms = Uniforms {
            center_size: [state.x * width as f32, state.y * height as f32, width as f32, height as f32],
            shape: [state.size * 0.5, state.thickness, state.style as f32, state.opacity],
            color: [color[0], color[1], color[2], 1.0],
        };
        queue.write_buffer(&gpu.buffer, 0, bytemuck::bytes_of(&uniforms));
        let view = target.create_view(&wgpu::TextureViewDescriptor::default());
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("Output cursor"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: &view,
                depth_slice: None,
                resolve_target: None,
                ops: wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store },
            })],
            depth_stencil_attachment: None,
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });
        pass.set_pipeline(&gpu.pipeline);
        pass.set_bind_group(0, &gpu.bind_group, &[]);
        pass.draw(0..3, 0..1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn commands_update_only_the_fields_they_carry() {
        let state = parse_command(&json!({ "visible": true, "x": 0.25, "y": 2.0, "style": "reticle", "color": "#ff8000" }), CursorState::default());
        assert!(state.visible);
        assert_eq!(state.x, 0.25);
        assert_eq!(state.y, 1.0);
        assert_eq!(state.style, 3);
        assert_eq!(state.color, [1.0, 128.0 / 255.0, 0.0]);
        assert_eq!(state.size, 28.0);
        let moved = parse_command(&json!({ "x": 0.5 }), state);
        assert_eq!(moved.style, 3);
        assert!(moved.visible);
        assert_eq!(parse_command(&json!({ "color": "nope", "thickness": 99 }), state).color, [1.0; 3]);
        assert_eq!(parse_command(&json!({ "thickness": 99 }), state).thickness, 20.0);
    }

    #[test]
    fn the_cursor_shader_validates() {
        let module = naga::front::wgsl::parse_str(SHADER).expect("cursor shader parses");
        naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::empty())
            .validate(&module)
            .expect("cursor shader validates");
    }
}
