//! Data textures: live feed values (weather, sun, quakes, sensors) as float
//! matrices ISF shaders sample as `dataTex0` .. `dataTex15`.
//!
//! `update_data_texture { slot, width, height, floats_b64 }` carries one
//! slot's `width x height` RGBA32F texels (row-major, 16 bytes each) as a raw
//! attachment. Every slot lives in one layer of a shared `Rgba32Float`
//! texture array, `DATA_TEXTURE_WIDTH` wide and as tall as the tallest slot
//! so far. A slot narrower or shorter than the array is resampled
//! nearest-neighbour onto its layer, so a shader always reads a slot over
//! the full 0..1 range. The array is not filterable without an optional
//! feature, so the ISF host reads it with texelFetch (see
//! `NATIVE_ISF_HOST_PRELUDE`).
//!
//! The array only exists once a slot has been written; until then the
//! binding holds a 1x1 transparent stand-in.

use crate::ipc_frames;
use serde_json::{Value, json};

pub(crate) const DATA_TEXTURE_SLOTS: usize = 16;
pub(crate) const DATA_TEXTURE_WIDTH: u32 = 256;
pub(crate) const DATA_TEXTURE_MAX_HEIGHT: u32 = 256;
const TEXEL_BYTES: usize = 16;
const FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba32Float;

/// Image code of `dataTex<slot>` in the pass-aware ISF host. Codes -1..-8 are
/// pass targets and -9/-10 the audio rows, so data slots start at -11.
pub(crate) fn data_texture_image_code(slot: usize) -> f32 {
    -(slot as f32 + 11.0)
}

/// One parsed `update_data_texture` request.
#[derive(Debug, PartialEq)]
pub(crate) struct DataTextureUpdate {
    pub(crate) slot: usize,
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) floats: Vec<f32>,
}

fn u32_field(params: &Value, key: &str) -> Result<u32, String> {
    let value = params.get(key).and_then(Value::as_u64).ok_or_else(|| format!("update_data_texture needs {key}"))?;
    u32::try_from(value).map_err(|_| format!("update_data_texture {key} is out of range"))
}

/// Floats from little-endian bytes. Non-finite values become 0 so a bad feed
/// can never put NaN into a shader.
pub(crate) fn floats_from_le_bytes(bytes: &[u8]) -> Vec<f32> {
    bytes
        .chunks_exact(4)
        .map(|chunk| {
            let value = f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
            if value.is_finite() { value } else { 0.0 }
        })
        .collect()
}

pub(crate) fn parse_data_texture_update(params: &Value) -> Result<DataTextureUpdate, String> {
    let slot = u32_field(params, "slot")? as usize;
    if slot >= DATA_TEXTURE_SLOTS {
        return Err(format!("update_data_texture slot {slot} is past the last slot ({})", DATA_TEXTURE_SLOTS - 1));
    }
    let width = u32_field(params, "width")?;
    let height = u32_field(params, "height")?;
    if width == 0 || height == 0 || width > DATA_TEXTURE_WIDTH || height > DATA_TEXTURE_MAX_HEIGHT {
        return Err(format!(
            "update_data_texture size {width}x{height} must be 1..={DATA_TEXTURE_WIDTH} x 1..={DATA_TEXTURE_MAX_HEIGHT}"
        ));
    }
    let expected = width as usize * height as usize * 4;
    let floats = if let Some(payload) = ipc_frames::payload_at(params, "floats_b64") {
        let bytes = payload?;
        if bytes.len() != expected * 4 {
            return Err(format!("update_data_texture expected {} bytes, got {}", expected * 4, bytes.len()));
        }
        floats_from_le_bytes(&bytes)
    } else if let Some(values) = params.get("floats").and_then(Value::as_array) {
        if values.len() != expected {
            return Err(format!("update_data_texture expected {expected} floats, got {}", values.len()));
        }
        values
            .iter()
            .map(|value| value.as_f64().map(|v| v as f32).filter(|v| v.is_finite()).unwrap_or(0.0))
            .collect()
    } else {
        return Err("update_data_texture needs floats_b64 (raw attachment) or floats".to_string());
    };
    Ok(DataTextureUpdate { slot, width, height, floats })
}

/// Nearest-neighbour resample of a `w x h` RGBA float matrix onto
/// `out_w x out_h` texels, texel centres matched so each source texel
/// covers an equal share of the output.
pub(crate) fn resample_rgba_nearest(src: &[f32], w: u32, h: u32, out_w: u32, out_h: u32, out: &mut Vec<f32>) {
    out.clear();
    out.reserve(out_w as usize * out_h as usize * 4);
    for y in 0..out_h {
        let sy = (((y as u64 * 2 + 1) * h as u64) / (out_h as u64 * 2)).min(h as u64 - 1) as usize;
        for x in 0..out_w {
            let sx = (((x as u64 * 2 + 1) * w as u64) / (out_w as u64 * 2)).min(w as u64 - 1) as usize;
            let at = (sy * w as usize + sx) * 4;
            out.extend_from_slice(&src[at..at + 4]);
        }
    }
}

/// Array height for the slots held: the tallest slot, rounded up to a power
/// of two so a feed that adds a row now and then rarely reallocates.
pub(crate) fn data_texture_array_height(heights: impl Iterator<Item = u32>) -> u32 {
    heights.max().unwrap_or(1).max(1).next_power_of_two().min(DATA_TEXTURE_MAX_HEIGHT)
}

struct DataSlot {
    width: u32,
    height: u32,
    floats: Vec<f32>,
    updates: u64,
}

/// CPU copies of every slot plus the GPU array they are drawn from.
pub(crate) struct DataTextureBank {
    slots: Vec<Option<DataSlot>>,
    texture: Option<(wgpu::Texture, wgpu::TextureView, u32)>,
    placeholder: wgpu::TextureView,
    scratch: Vec<f32>,
}

impl DataTextureBank {
    /// Rows of a slot's matrix as plain values (channel 0 of each texel):
    /// `width` values per row asked for, oldest first. Missing rows (or a
    /// row < 0) come back as `None` in the mask so a caller can fill them.
    /// The newest `count` texels of each row, `channel` 0..3.
    pub(crate) fn rows_channel(&self, slot: usize, rows: &[i32], channel: usize, count: usize, out: &mut Vec<f32>) -> Vec<bool> {
        out.clear();
        let held = self.slots.get(slot).and_then(|s| s.as_ref());
        rows.iter()
            .map(|&row| match held.filter(|h| row >= 0 && (row as u32) < h.height) {
                Some(h) => {
                    let w = h.width as usize;
                    let base = row as usize * w * 4;
                    for i in w.saturating_sub(count)..w {
                        out.push(h.floats.get(base + i * 4 + channel.min(3)).copied().unwrap_or(0.0));
                    }
                    true
                }
                None => {
                    out.extend(std::iter::repeat_n(0.0, count));
                    false
                }
            })
            .collect()
    }

    pub(crate) fn rows(&self, slot: usize, rows: &[i32], width: usize, out: &mut Vec<f32>) -> Vec<bool> {
        out.clear();
        let held = self.slots.get(slot).and_then(|s| s.as_ref());
        rows.iter()
            .map(|&row| {
                let src = held.filter(|h| row >= 0 && (row as u32) < h.height);
                match src {
                    Some(h) => {
                        let w = h.width as usize;
                        let base = row as usize * w * 4;
                        for i in 0..width {
                            let x = if w <= 1 { 0 } else { (i * (w - 1)) / width.max(2).saturating_sub(1).max(1) };
                            out.push(h.floats.get(base + x.min(w - 1) * 4).copied().unwrap_or(0.0));
                        }
                        true
                    }
                    None => {
                        out.extend(std::iter::repeat_n(0.0, width));
                        false
                    }
                }
            })
            .collect()
    }

    pub(crate) fn new(device: &wgpu::Device) -> Self {
        let placeholder = device
            .create_texture(&wgpu::TextureDescriptor {
                label: Some("Ghost Render Core Data Texture Placeholder"),
                size: wgpu::Extent3d { width: 1, height: 1, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: FORMAT,
                usage: wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            })
            .create_view(&wgpu::TextureViewDescriptor {
                label: Some("Ghost Render Core Data Texture Placeholder View"),
                dimension: Some(wgpu::TextureViewDimension::D2Array),
                ..Default::default()
            });
        Self {
            slots: (0..DATA_TEXTURE_SLOTS).map(|_| None).collect(),
            texture: None,
            placeholder,
            scratch: Vec::new(),
        }
    }

    /// The view bound as `dataTex*` in the pass-aware ISF host.
    pub(crate) fn view(&self) -> &wgpu::TextureView {
        self.texture.as_ref().map(|(_, view, _)| view).unwrap_or(&self.placeholder)
    }

    /// The 1x1 stand-in, for bind groups whose shaders never read data.
    pub(crate) fn placeholder(&self) -> &wgpu::TextureView {
        &self.placeholder
    }

    /// Stores the slot and writes it to the GPU: the whole array when it
    /// had to grow, otherwise only that slot's layer.
    pub(crate) fn apply(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, update: DataTextureUpdate) -> Value {
        let DataTextureUpdate { slot, width, height, floats } = update;
        let updates = self.slots[slot].as_ref().map_or(0, |held| held.updates) + 1;
        self.slots[slot] = Some(DataSlot { width, height, floats, updates });
        let wanted = data_texture_array_height(self.slots.iter().flatten().map(|held| held.height));
        let current = self.texture.as_ref().map(|(_, _, height)| *height);
        if current.is_none_or(|height| height < wanted) {
            let texture = device.create_texture(&wgpu::TextureDescriptor {
                label: Some("Ghost Render Core Data Textures"),
                size: wgpu::Extent3d {
                    width: DATA_TEXTURE_WIDTH,
                    height: wanted,
                    depth_or_array_layers: DATA_TEXTURE_SLOTS as u32,
                },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: FORMAT,
                usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
                view_formats: &[],
            });
            let view = texture.create_view(&wgpu::TextureViewDescriptor {
                label: Some("Ghost Render Core Data Texture View"),
                dimension: Some(wgpu::TextureViewDimension::D2Array),
                ..Default::default()
            });
            self.texture = Some((texture, view, wanted));
            for index in 0..DATA_TEXTURE_SLOTS {
                self.write_layer(queue, index);
            }
        } else {
            self.write_layer(queue, slot);
        }
        json!({
            "slot": slot,
            "width": width,
            "height": height,
            "array_height": self.texture.as_ref().map_or(0, |(_, _, height)| *height),
            "updates": updates,
        })
    }

    fn write_layer(&mut self, queue: &wgpu::Queue, index: usize) {
        let (Some((texture, _, array_height)), Some(held)) = (self.texture.as_ref(), self.slots[index].as_ref()) else {
            return;
        };
        let array_height = *array_height;
        resample_rgba_nearest(&held.floats, held.width, held.height, DATA_TEXTURE_WIDTH, array_height, &mut self.scratch);
        queue.write_texture(
            wgpu::TexelCopyTextureInfo {
                texture,
                mip_level: 0,
                origin: wgpu::Origin3d { x: 0, y: 0, z: index as u32 },
                aspect: wgpu::TextureAspect::All,
            },
            bytemuck::cast_slice(&self.scratch),
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(DATA_TEXTURE_WIDTH * TEXEL_BYTES as u32),
                rows_per_image: Some(array_height),
            },
            wgpu::Extent3d { width: DATA_TEXTURE_WIDTH, height: array_height, depth_or_array_layers: 1 },
        );
    }

    /// Slots written so far.
    pub(crate) fn slot_count(&self) -> usize {
        self.slots.iter().flatten().count()
    }

    /// Bytes the GPU array holds (0 until a slot is written).
    pub(crate) fn gpu_bytes(&self) -> u64 {
        self.texture.as_ref().map_or(0, |(_, _, height)| {
            DATA_TEXTURE_WIDTH as u64 * *height as u64 * DATA_TEXTURE_SLOTS as u64 * TEXEL_BYTES as u64
        })
    }
}

impl crate::App {
    /// `update_data_texture { slot, width, height, floats_b64 }`.
    pub(crate) fn update_data_texture(&mut self, params: &Value) -> Result<Value, String> {
        let update = parse_data_texture_update(params)?;
        let renderer = self.renderer.as_mut().ok_or("native renderer has not created a wgpu device")?;
        let reply = renderer.data_textures.apply(&renderer.device, &renderer.queue, update);
        self.request_present();
        Ok(reply)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ipc_frames::{AttachmentScope, prepare_inbound};

    fn le_bytes(values: &[f32]) -> Vec<u8> {
        values.iter().flat_map(|value| value.to_le_bytes()).collect()
    }

    #[test]
    fn image_codes_sit_past_the_audio_rows() {
        assert_eq!(data_texture_image_code(0), -11.0);
        assert_eq!(data_texture_image_code(15), -26.0);
        assert!(data_texture_image_code(0) < crate::isf_passes::ISF_IMAGE_CODE_AUDIO_WAVEFORM);
    }

    #[test]
    fn update_reads_an_attached_payload_without_base64() {
        let values: Vec<f32> = (0..8).map(|i| i as f32 * 0.25).collect();
        let mut params = json!({ "slot": 3, "width": 2, "height": 1, "floats_b64": { "$blob": 0 } });
        let attachments = prepare_inbound("update_data_texture", &mut params, vec![le_bytes(&values)]).unwrap();
        // A direct method: the reference stays for the handler.
        assert_eq!(params["floats_b64"], json!({ "$blob": 0 }));
        let _scope = AttachmentScope::enter(&attachments);
        let update = parse_data_texture_update(&params).unwrap();
        assert_eq!(update, DataTextureUpdate { slot: 3, width: 2, height: 1, floats: values });
    }

    #[test]
    fn update_accepts_numbers_and_scrubs_non_finite_values() {
        let params = json!({ "slot": 0, "width": 1, "height": 1, "floats": [1.0, null, 0.5, "x"] });
        let update = parse_data_texture_update(&params).unwrap();
        assert_eq!(update.floats, vec![1.0, 0.0, 0.5, 0.0]);
        let bytes = le_bytes(&[f32::NAN, f32::INFINITY, -2.0, 3.0]);
        assert_eq!(floats_from_le_bytes(&bytes), vec![0.0, 0.0, -2.0, 3.0]);
    }

    #[test]
    fn update_refuses_bad_slots_sizes_and_lengths() {
        for params in [
            json!({ "slot": 16, "width": 1, "height": 1, "floats": [0, 0, 0, 0] }),
            json!({ "slot": 0, "width": 257, "height": 1, "floats": [] }),
            json!({ "slot": 0, "width": 1, "height": 0, "floats": [] }),
            json!({ "slot": 0, "width": 1, "height": 1, "floats": [0, 0, 0] }),
            json!({ "slot": 0, "width": 1, "height": 1 }),
            json!({ "width": 1, "height": 1, "floats": [0, 0, 0, 0] }),
        ] {
            assert!(parse_data_texture_update(&params).is_err(), "{params}");
        }
        let short = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, [0u8; 12]);
        let params = json!({ "slot": 0, "width": 1, "height": 1, "floats_b64": short });
        assert!(parse_data_texture_update(&params).unwrap_err().contains("expected 16 bytes"));
    }

    #[test]
    fn resample_stretches_each_source_texel_over_an_equal_share() {
        // 2x1 -> 4x2: each source texel covers two columns, rows repeat.
        let src = [1.0, 0.0, 0.0, 1.0, 2.0, 0.0, 0.0, 1.0];
        let mut out = Vec::new();
        resample_rgba_nearest(&src, 2, 1, 4, 2, &mut out);
        let reds: Vec<f32> = out.chunks_exact(4).map(|texel| texel[0]).collect();
        assert_eq!(reds, vec![1.0, 1.0, 2.0, 2.0, 1.0, 1.0, 2.0, 2.0]);
        // Same size is a copy.
        resample_rgba_nearest(&src, 2, 1, 2, 1, &mut out);
        assert_eq!(out, src);
        // 256 wide, one row per feed: 3 rows onto 4.
        let rows: Vec<f32> = (0..3).flat_map(|row| [row as f32, 0.0, 0.0, 0.0]).collect();
        resample_rgba_nearest(&rows, 1, 3, 1, 4, &mut out);
        let picked: Vec<f32> = out.chunks_exact(4).map(|texel| texel[0]).collect();
        assert_eq!(picked, vec![0.0, 1.0, 1.0, 2.0]);
    }

    #[test]
    fn array_height_rounds_up_and_is_capped() {
        assert_eq!(data_texture_array_height(std::iter::empty()), 1);
        assert_eq!(data_texture_array_height([1, 3].into_iter()), 4);
        assert_eq!(data_texture_array_height([64].into_iter()), 64);
        assert_eq!(data_texture_array_height([200].into_iter()), 256);
    }
}
