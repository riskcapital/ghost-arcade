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

use crate::OutputStage;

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

/// Uniform slots: every draw in one frame (the Live Output window and each
/// Screen) needs its own, since all of them are written before the frame
/// is submitted.
const SLOTS: usize = 32;

struct Gpu {
    layout: wgpu::BindGroupLayout,
    module: wgpu::ShaderModule,
    pipelines: Vec<(wgpu::TextureFormat, wgpu::RenderPipeline)>,
    slots: Vec<(wgpu::Buffer, wgpu::BindGroup)>,
    next: usize,
}

#[derive(Default)]
pub(crate) struct OutputCursor {
    pub(crate) state: CursorState,
    gpu: Option<Gpu>,
}

fn srgb_to_linear(c: f32) -> f32 {
    if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) }
}

/// A Screen's own mapping from its picture (0..1 UV) to the master canvas,
/// as `output_source_uv` in heartbeat.wgsl runs it before the master warp:
/// projector calibration, rotation, then the screen warp or plain crop.
/// None where the calibration leaves the projector's picture.
fn screen_to_canvas(stage: &OutputStage, uv: [f32; 2]) -> Option<[f32; 2]> {
    let pc = &stage.projector_calibration;
    let enabled = pc[2][3];
    let local = if enabled < -0.5 {
        return None;
    } else if enabled < 0.5 {
        uv
    } else {
        let p = [uv[0], 1.0 - uv[1], 1.0];
        let dot = |row: [f32; 4]| row[0] * p[0] + row[1] * p[1] + row[2] * p[2];
        let z = dot(pc[2]);
        if z.abs() < 1e-6 {
            return None;
        }
        [dot(pc[0]) / z, 1.0 - dot(pc[1]) / z]
    };
    let r = match (stage.out1[0] + 0.5).floor() as i32 {
        1 => [local[1], 1.0 - local[0]],
        2 => [1.0 - local[0], 1.0 - local[1]],
        3 => [1.0 - local[1], local[0]],
        _ => local,
    };
    let mix = |a: [f32; 2], b: [f32; 2], t: f32| [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    match (stage.swarp[0] + 0.5).floor() as i32 {
        1 => {
            let (c0, c1) = (stage.swarp_c0, stage.swarp_c1);
            let top = mix([c0[0], c0[1]], [c0[2], c0[3]], r[0]);
            let bottom = mix([c1[2], c1[3]], [c1[0], c1[1]], r[0]);
            Some(mix(top, bottom, r[1]))
        }
        2 => {
            // Bezier cells are taken as their bilinear sheet: close enough
            // to aim a cursor by.
            let rows = stage.swarp[1].clamp(2.0, 16.0) as usize;
            let cols = stage.swarp[2].clamp(2.0, 16.0) as usize;
            let point = |index: usize| {
                let packed = stage.swarp_mesh[(index / 2).min(127)];
                if index % 2 == 0 { [packed[0], packed[1]] } else { [packed[2], packed[3]] }
            };
            let fx = r[0] * (cols - 1) as f32;
            let fy = r[1] * (rows - 1) as f32;
            let ci = fx.floor().clamp(0.0, (cols - 2) as f32) as usize;
            let ri = fy.floor().clamp(0.0, (rows - 2) as f32) as usize;
            let su = (fx - ci as f32).clamp(0.0, 1.0);
            let sv = (fy - ri as f32).clamp(0.0, 1.0);
            let top = mix(point(ri * cols + ci), point(ri * cols + ci + 1), su);
            let bottom = mix(point((ri + 1) * cols + ci), point((ri + 1) * cols + ci + 1), su);
            Some(mix(top, bottom, sv))
        }
        _ => Some([stage.out0[0] + r[0] * stage.out0[2], stage.out0[1] + r[1] * stage.out0[3]]),
    }
}

/// Where the canvas point `target` (master warp already applied, 0..1 from
/// the top-left, as the editor sends it) shows on a Screen, 0..1 of the
/// Screen; None when the Screen does not show it. Inverts
/// `screen_to_canvas` numerically: a coarse search, then Newton steps.
pub(crate) fn canvas_to_screen(stage: &OutputStage, target: [f32; 2]) -> Option<[f32; 2]> {
    let error = |uv: [f32; 2]| screen_to_canvas(stage, uv).map(|q| [q[0] - target[0], q[1] - target[1]]);
    let length = |e: [f32; 2]| (e[0] * e[0] + e[1] * e[1]).sqrt();
    const GRID: usize = 24;
    let mut best: Option<([f32; 2], f32)> = None;
    for j in 0..=GRID {
        for i in 0..=GRID {
            let uv = [i as f32 / GRID as f32, j as f32 / GRID as f32];
            if let Some(e) = error(uv) {
                let d = length(e);
                if best.map_or(true, |(_, bd)| d < bd) {
                    best = Some((uv, d));
                }
            }
        }
    }
    let (mut uv, _) = best?;
    const H: f32 = 1e-3;
    for _ in 0..12 {
        let e = error(uv)?;
        if length(e) < 1e-5 {
            break;
        }
        let ex = error([uv[0] + H, uv[1]])?;
        let ey = error([uv[0], uv[1] + H])?;
        let (a, b) = ((ex[0] - e[0]) / H, (ey[0] - e[0]) / H);
        let (c, d) = ((ex[1] - e[1]) / H, (ey[1] - e[1]) / H);
        let det = a * d - b * c;
        if det.abs() < 1e-9 {
            break;
        }
        uv = [
            (uv[0] - (d * e[0] - b * e[1]) / det).clamp(-0.05, 1.05),
            (uv[1] - (a * e[1] - c * e[0]) / det).clamp(-0.05, 1.05),
        ];
    }
    let inside = uv.iter().all(|v| (-0.001..=1.001).contains(v));
    (inside && length(error(uv)?) < 2e-3).then_some(uv)
}

impl OutputCursor {
    pub(crate) fn apply(&mut self, command: &Value) {
        self.state = parse_command(command, self.state);
    }

    fn ensure(&mut self, device: &wgpu::Device, format: wgpu::TextureFormat) -> (&wgpu::RenderPipeline, &wgpu::Buffer, &wgpu::BindGroup) {
        let gpu = self.gpu.get_or_insert_with(|| {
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
            let slots = (0..SLOTS)
                .map(|_| {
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
                    (buffer, bind_group)
                })
                .collect();
            Gpu { layout, module, pipelines: Vec::new(), slots, next: 0 }
        });
        if !gpu.pipelines.iter().any(|(f, _)| *f == format) {
            let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                label: Some("Output cursor"),
                bind_group_layouts: &[Some(&gpu.layout)],
                immediate_size: 0,
            });
            let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some("Output cursor"),
                layout: Some(&pipeline_layout),
                vertex: wgpu::VertexState {
                    module: &gpu.module,
                    entry_point: Some("vs"),
                    compilation_options: Default::default(),
                    buffers: &[],
                },
                fragment: Some(wgpu::FragmentState {
                    module: &gpu.module,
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
            gpu.pipelines.push((format, pipeline));
        }
        let slot = gpu.next;
        gpu.next = (gpu.next + 1) % SLOTS;
        let pipeline = &gpu.pipelines.iter().find(|(f, _)| *f == format).expect("cursor pipeline").1;
        let (buffer, bind_group) = &gpu.slots[slot];
        (pipeline, buffer, bind_group)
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
        let at = [self.state.x, self.state.y];
        self.draw_at(device, queue, encoder, target, width, height, at);
    }

    /// Draw onto a Screen after its picture is in it, where that Screen
    /// shows the cursor's spot of the picture (through its crop, rotation
    /// and warp). Nothing when the Screen does not show that spot.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn draw_on_screen(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        target: &wgpu::Texture,
        width: u32,
        height: u32,
        stage: &OutputStage,
    ) {
        if !self.state.visible || self.state.opacity <= 0.0 {
            return;
        }
        if let Some(at) = canvas_to_screen(stage, [self.state.x, self.state.y]) {
            self.draw_at(device, queue, encoder, target, width, height, at);
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn draw_at(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        target: &wgpu::Texture,
        width: u32,
        height: u32,
        at: [f32; 2],
    ) {
        if !self.state.visible || self.state.opacity <= 0.0 || width == 0 || height == 0 {
            return;
        }
        let state = self.state;
        let format = target.format();
        let color = if format.is_srgb() { state.color.map(srgb_to_linear) } else { state.color };
        let uniforms = Uniforms {
            center_size: [at[0] * width as f32, at[1] * height as f32, width as f32, height as f32],
            shape: [state.size * 0.5, state.thickness, state.style as f32, state.opacity],
            color: [color[0], color[1], color[2], 1.0],
        };
        let (pipeline, buffer, bind_group) = self.ensure(device, format);
        queue.write_buffer(buffer, 0, bytemuck::bytes_of(&uniforms));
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
        pass.set_pipeline(pipeline);
        pass.set_bind_group(0, bind_group, &[]);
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

    fn close(a: [f32; 2], b: [f32; 2]) -> bool {
        (a[0] - b[0]).abs() < 1e-3 && (a[1] - b[1]).abs() < 1e-3
    }

    #[test]
    fn a_cropped_screen_shows_the_cursor_where_its_crop_holds_it() {
        // The right half of the canvas.
        let stage = OutputStage { out0: [0.5, 0.0, 0.5, 1.0], ..OutputStage::default() };
        assert!(close(canvas_to_screen(&stage, [0.75, 0.25]).unwrap(), [0.5, 0.25]));
        assert!(canvas_to_screen(&stage, [0.25, 0.25]).is_none());
    }

    #[test]
    fn a_rotated_screen_turns_the_cursor_with_it() {
        let stage = OutputStage { out1: [1.0, 1.0, 1.0, 1.0], ..OutputStage::default() };
        let at = canvas_to_screen(&stage, [0.2, 0.3]).unwrap();
        assert!(close(screen_to_canvas(&stage, at).unwrap(), [0.2, 0.3]));
        assert!(!close(at, [0.2, 0.3]));
    }

    #[test]
    fn a_corner_warped_screen_finds_the_spot_inside_its_quad() {
        let stage = OutputStage {
            swarp: [1.0, 0.0, 0.0, 0.0],
            swarp_c0: [0.1, 0.05, 0.6, 0.0],
            swarp_c1: [0.7, 0.9, 0.0, 1.0],
            ..OutputStage::default()
        };
        let at = canvas_to_screen(&stage, [0.4, 0.5]).unwrap();
        assert!(close(screen_to_canvas(&stage, at).unwrap(), [0.4, 0.5]));
        assert!(canvas_to_screen(&stage, [0.95, 0.5]).is_none());
    }
}
