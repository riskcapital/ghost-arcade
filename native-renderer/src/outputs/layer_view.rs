//! The Interactive Studio's view of its own layer: the layer's source frame,
//! as the core just drew it, copied on the GPU into a shared texture the
//! editor window draws straight from (zero copy, no readback). One stage,
//! simulated and rendered once, seen in the editor and on the output alike.

use serde_json::{json, Value};

use crate::*;

/// The shared texture a layer's source is copied into each frame.
#[cfg(any(target_os = "macos", target_os = "windows"))]
pub(crate) struct LayerViewTarget {
    /// The source's crop, in the source's own format (the copy's landing place).
    raw: wgpu::Texture,
    raw_view: wgpu::TextureView,
    /// Copies the source's colour and leaves the cleared alpha at 1: the
    /// layer over black, opaque, as the readback preview showed it. (A layer's
    /// source carries coverage; an opaque surface reading it as premultiplied
    /// would divide its colour by it.)
    blitter: wgpu::util::TextureBlitter,
    pub(crate) export: NativeOutputExport,
}

impl App {
    /// `set_layer_view {layer_id}`: copy that layer's source into the shared
    /// layer-view texture every frame; no `layer_id` stops it and lets the
    /// texture go.
    pub(crate) fn apply_layer_view(&mut self, params: &Value) -> Result<Value, String> {
        let id = string_at(params, &["layer_id"]).filter(|id| !id.trim().is_empty());
        if id.is_some() && !cfg!(any(target_os = "macos", target_os = "windows")) {
            return Err("the layer view needs the macOS or Windows shared-texture path".to_string());
        }
        self.layer_view = id;
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        if self.layer_view.is_none() {
            if let Some(renderer) = self.renderer.as_mut() {
                renderer.layer_view = None;
            }
        }
        Ok(json!({ "layer_id": self.layer_view }))
    }

    /// The layer view's source slot and crop this frame, if it is set and the
    /// layer has drawn a source.
    pub(crate) fn layer_view_source(&self) -> Option<(usize, [f32; 4])> {
        let layer = self.scene_layers.get(self.layer_view.as_ref()?)?;
        let source_id = layer.shader_source_id.as_ref().or(layer.source_id.as_ref())?;
        let slot = *self.source_frame_slots.get(source_id)?;
        let rect = self.source_frames.get(source_id)?.source_rect;
        Some((slot, rect))
    }
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
impl RenderState {
    /// Copy the layer's source (`slot`, crop `rect`) into the layer view's
    /// shared texture, on the outputs encoder after the program render.
    pub(crate) fn render_layer_view(&mut self, slot: usize, rect: [f32; 4]) -> bool {
        let source = self.slots.slot(slot);
        let (size_x, size_y) = (source.width.max(1), source.height.max(1));
        let x = ((rect[0] * size_x as f32).round().max(0.0) as u32).min(size_x - 1);
        let y = ((rect[1] * size_y as f32).round().max(0.0) as u32).min(size_y - 1);
        let width = ((rect[2] * size_x as f32).round() as u32).clamp(1, size_x - x);
        let height = ((rect[3] * size_y as f32).round() as u32).clamp(1, size_y - y);
        let fits = self.layer_view.as_ref().is_some_and(|t| {
            t.export.width == width && t.export.height == height && t.raw.format() == self.source_frame_format
        });
        if !fits {
            let raw = self.device.create_texture(&wgpu::TextureDescriptor {
                label: Some("Ghost Layer View Source"),
                size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: self.source_frame_format,
                usage: wgpu::TextureUsages::COPY_DST | wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            });
            let export = match Self::create_output_export_target(&self.device, width, height, native_output_export_format(self.config.format)) {
                Ok(export) => export,
                Err(err) => {
                    eprintln!("[ghost-core] layer view export failed: {err}");
                    self.layer_view = None;
                    return false;
                }
            };
            let raw_view = raw.create_view(&Default::default());
            let blitter = wgpu::util::TextureBlitterBuilder::new(&self.device, export.format)
                .blend_state(wgpu::BlendState {
                    color: wgpu::BlendComponent { src_factor: wgpu::BlendFactor::One, dst_factor: wgpu::BlendFactor::Zero, operation: wgpu::BlendOperation::Add },
                    alpha: wgpu::BlendComponent { src_factor: wgpu::BlendFactor::Zero, dst_factor: wgpu::BlendFactor::One, operation: wgpu::BlendOperation::Add },
                })
                .build();
            self.layer_view = Some(LayerViewTarget { raw, raw_view, blitter, export });
        }
        let source = self.slots.slot(slot).clone();
        let mut encoder = self.take_outputs_encoder();
        if let Some(target) = self.layer_view.as_ref() {
            encoder.copy_texture_to_texture(
                source.copy_info_at(0, x, y),
                target.raw.as_image_copy(),
                wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
            );
            // Opaque black first; the blit writes colour only.
            drop(encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("Ghost Layer View Clear"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &target.export.view,
                    depth_slice: None,
                    resolve_target: None,
                    ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::BLACK), store: wgpu::StoreOp::Store },
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            }));
            target.blitter.copy(&self.device, &mut encoder, &target.raw_view, &target.export.view);
        }
        self.outputs_encoder = Some(encoder);
        if let Some(target) = self.layer_view.as_mut() {
            target.export.frame = target.export.frame.saturating_add(1);
        }
        true
    }
}

impl RenderState {
    /// Shared-texture metadata of the layer view, in the output export's shape.
    pub(crate) fn layer_view_metadata(&self) -> Value {
        #[cfg(target_os = "macos")]
        if let Some(target) = self.layer_view.as_ref() {
            return json!({
                "available": true,
                "platform": "iosurface",
                "handle": target.export.surface.id().to_string(),
                "handle_encoding": "integer",
                "width": target.export.width,
                "height": target.export.height,
                "format": format!("{:?}", target.export.format).to_ascii_lowercase(),
                "frame": target.export.frame,
                "flipped": false,
            });
        }
        #[cfg(target_os = "windows")]
        if let Some(target) = self.layer_view.as_ref() {
            return json!({
                "available": true,
                "platform": "dxgi",
                "shared_name": target.export.shared_name,
                "width": target.export.width,
                "height": target.export.height,
                "format": format!("{:?}", target.export.format).to_ascii_lowercase(),
                "frame": target.export.frame,
                "flipped": false,
            });
        }
        json!({ "available": false })
    }
}
