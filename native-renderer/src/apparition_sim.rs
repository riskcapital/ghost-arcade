//! The Apparition sims, core side (`ghost_forge/sim.rs` draws them):
//! `apparition_sim_frame` renders the Map Sim or Stage Sim through the
//! forge from what the core already holds (the Map Sim meshes and view, the
//! Stage Sim scene) and the live pictures in its slots, and reads the frame
//! back for the sim window.
//!
//! `{ kind: "map" | "stage", width?, height?, look?, jpeg_quality?,
//! include_pixels? }`. Map `look`: `MapLook::parse`; stage `look`:
//! `StageDesc::parse` (`lens`, `haze`, `exposure`, `camera`) and the venue
//! `scene` (the Stage Sim's native scene) whenever it changed.

use crate::ghost_forge::sim::{MapLook, SimRenderer, StageDesc};
use crate::*;

impl App {
    pub(crate) fn apparition_sim_frame(&mut self, params: &Value) -> Result<Value, String> {
        let kind = string_at(params, &["kind"]).unwrap_or_else(|| "map".to_string());
        let width = number_at(params, &["width"]).unwrap_or(960.0).round().clamp(64.0, 3840.0) as u32;
        let height = number_at(params, &["height"]).unwrap_or(540.0).round().clamp(64.0, 2160.0) as u32;
        let look = params.get("look").cloned().unwrap_or(Value::Null);
        // The Stage Sim's screens: each one's slot, resolved before the
        // renderer is borrowed (the master when a screen names no layer).
        // The venue: the scene sent with this frame (kept for the next), else
        // the last one sent, else the core's Stage3D scene.
        if kind == "stage"
            && let Some(scene) = look.get("scene")
            && let Some(renderer) = self.renderer.as_mut()
        {
            renderer.apparition_stage_scene = Some(scene.clone());
        }
        let stage_scene = self.renderer.as_ref().and_then(|r| r.apparition_stage_scene.clone()).or_else(|| self.stage3d_scene.clone());
        let mut stage = (kind == "stage").then(|| StageDesc::parse(stage_scene.as_ref().unwrap_or(&Value::Null), &look));
        // The crowd hears the show's audio (level, kick).
        if let Some(desc) = stage.as_mut() {
            desc.audio = [self.audio0[0], self.audio2[1]];
        }
        // The crowd moves to the show's own beat clock (tap, audio, Link).
        if let (Some(desc), Some(renderer)) = (stage.as_mut(), self.renderer.as_mut())
            && desc.beat.is_none()
        {
            desc.beat = Some(renderer.beat_clock.uniform(renderer.start_time.elapsed().as_secs_f64())[0]);
        }
        let screen_slots: Vec<Option<usize>> = stage
            .as_ref()
            .map(|desc| desc.screens.iter().map(|s| self.stage3d_source_slot_for_value(s.source.as_ref())).collect())
            .unwrap_or_default();
        let map_view = self.projection_sim_view.clone();
        let meshes = &self.projection_sim_meshes;
        let renderer = self.renderer.as_mut().ok_or_else(|| "native renderer has not created a wgpu device".to_string())?;
        if renderer.apparition_sims.get(&kind).is_none_or(|sim| sim.size() != (width, height)) {
            renderer.apparition_sims.insert(kind.clone(), SimRenderer::new(&renderer.device, &renderer.queue, width, height));
        }
        let time = renderer.start_time.elapsed().as_secs_f32();
        let master = gpu_object_cache::view(&renderer.composite_frame_textures[renderer.creative_frame_index], &Default::default());
        let started = std::time::Instant::now();
        let mut encoder = renderer.device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some("Apparition Sim Encoder") });
        let sim = renderer.apparition_sims.get_mut(&kind).expect("sim inserted above");
        match &stage {
            Some(desc) => {
                let views: Vec<wgpu::TextureView> = screen_slots
                    .iter()
                    .map(|slot| match slot {
                        Some(slot) => renderer.slots.slot(*slot).view("Apparition Stage Screen", 0, 1),
                        None => master.clone(),
                    })
                    .collect();
                let screens: Vec<Option<&wgpu::TextureView>> = views.iter().map(Some).collect();
                sim.render_stage(&renderer.device, &renderer.queue, &mut encoder, desc, &screens, time);
            }
            None => {
                let view = map_view.ok_or_else(|| "Map Sim view has not been sent to the core".to_string())?;
                sim.sync_meshes(&renderer.device, meshes);
                let look = MapLook::parse(&look, width as f32 / height as f32);
                sim.render_map(&renderer.device, &renderer.queue, &mut encoder, &view, &look, &master, time);
            }
        }
        churn_probe::submit(&renderer.queue, Some(encoder.finish()));
        let encode_ms = started.elapsed().as_secs_f64() * 1000.0;
        // Pipelined: this frame's copy goes in flight and the call returns
        // the previous one (done by now), so a caller pulling frames back
        // to back is paced by the GPU, not by a wait on its own frame.
        let format = ghost_forge::optics::OUTPUT_FORMAT;
        let read_started = std::time::Instant::now();
        let pending = prepare_texture_readback(&renderer.device, &renderer.queue, &sim.output, format, width, height, "Apparition Sim")?;
        let previous = renderer.apparition_sim_readbacks.insert(kind.clone(), pending).filter(|p| p.width == width && p.height == height);
        let frame = match previous {
            Some(previous) => previous.finish()?,
            None => renderer.apparition_sim_readbacks.remove(&kind).expect("readback inserted above").finish()?,
        };
        let include_pixels = bool_at(params, &["include_pixels"]).unwrap_or(true);
        let quality = number_at(params, &["jpeg_quality"]).map(|q| q.clamp(30.0, 95.0) as u8).unwrap_or(82);
        let mut value = if include_pixels { encode_sim_jpeg(&frame, quality)? } else { frame.to_json(false) };
        value["source"] = json!(format!("apparition-{kind}-sim"));
        // Where the call's time went: encoding the frame, and the wait for
        // the GPU and the copy back.
        value["encode_ms"] = json!(encode_ms);
        value["readback_ms"] = json!(read_started.elapsed().as_secs_f64() * 1000.0);
        Ok(value)
    }
}

fn encode_sim_jpeg(frame: &FrameSnapshotReadback, quality: u8) -> Result<Value, String> {
    let mut rgb = Vec::with_capacity(frame.pixels.len() / 4 * 3);
    for px in frame.pixels.chunks_exact(4) {
        rgb.extend_from_slice(&px[..3]);
    }
    let mut jpeg = Vec::with_capacity(rgb.len() / 8);
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, quality)
        .encode(&rgb, frame.width, frame.height, image::ExtendedColorType::Rgb8)
        .map_err(|err| format!("Apparition sim JPEG encode failed: {err}"))?;
    let mut value = frame.to_json(false);
    value["encoding"] = json!("jpeg");
    value["jpeg_b64"] = ipc_frames::outbound_bytes(jpeg);
    Ok(value)
}
