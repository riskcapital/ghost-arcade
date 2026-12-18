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
//! `apparition_sim_close` `{ kind? }` frees a sim when its window closes.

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
        // Pipelined: this frame's copy goes into one of two reused staging
        // buffers and maps without a wait; a worker thread measures and
        // JPEG-encodes frames that came back, and the call returns the
        // newest finished one. Only the first frame (or a resize) waits.
        let read_started = std::time::Instant::now();
        let include_pixels = bool_at(params, &["include_pixels"]).unwrap_or(true);
        let quality = include_pixels
            .then(|| number_at(params, &["jpeg_quality"]).map(|q| q.clamp(30.0, 95.0) as u8).unwrap_or(82));
        if renderer.apparition_sim_readbacks.get(&kind).is_none_or(|r| r.size() != (width, height)) {
            renderer.apparition_sim_readbacks.insert(kind.clone(), SimReadback::new(&renderer.device, width, height)?);
        }
        let readback = renderer.apparition_sim_readbacks.get_mut(&kind).expect("readback inserted above");
        readback.submit(&renderer.device, &renderer.queue, &sim.output)?;
        let encoded = readback.latest(&renderer.device, quality)?;
        let mut value = encoded.meta.clone();
        if let Some(jpeg) = encoded.jpeg.as_ref().filter(|_| include_pixels) {
            value["encoding"] = json!("jpeg");
            value["jpeg_b64"] = ipc_frames::outbound_bytes(jpeg.clone());
        }
        value["source"] = json!(format!("apparition-{kind}-sim"));
        // Where the call's time went: encoding the frame, and the readback
        // bookkeeping on this thread.
        value["encode_ms"] = json!(encode_ms);
        value["readback_ms"] = json!(read_started.elapsed().as_secs_f64() * 1000.0);
        Ok(value)
    }

    /// The sim window closed: free its renderer and readback (`kind`, or
    /// both when none is named).
    pub(crate) fn apparition_sim_close(&mut self, params: &Value) -> Value {
        let kind = string_at(params, &["kind"]);
        let Some(renderer) = self.renderer.as_mut() else { return json!({ "closed": 0 }) };
        let before = renderer.apparition_sims.len();
        match kind {
            Some(kind) => {
                renderer.apparition_sims.remove(&kind);
                renderer.apparition_sim_readbacks.remove(&kind);
            }
            None => {
                renderer.apparition_sims.clear();
                renderer.apparition_sim_readbacks.clear();
            }
        }
        json!({ "closed": before - renderer.apparition_sims.len() })
    }
}

/// A frame the worker measured (and encoded, when asked).
#[derive(Clone)]
pub(crate) struct SimEncoded {
    meta: Value,
    jpeg: Option<Vec<u8>>,
}

struct SimJob {
    pixels: Vec<u8>,
    width: u32,
    height: u32,
    quality: Option<u8>,
}

/// How long a frame may take to come back before the call gives up.
const SIM_READBACK_DEADLINE: Duration = Duration::from_secs(5);

/// The sim window's frames on their way back: two staging buffers used in
/// turn (none is made per frame), mapped without blocking the render
/// thread, and a worker that measures and encodes them off it.
pub(crate) struct SimReadback {
    width: u32,
    height: u32,
    padded_bytes_per_row: u32,
    ring: [wgpu::Buffer; 2],
    /// Slots copied into and mapping, oldest first.
    in_flight: VecDeque<(usize, mpsc::Receiver<Result<(), String>>)>,
    jobs: mpsc::Sender<SimJob>,
    done: mpsc::Receiver<(usize, SimEncoded)>,
    /// Jobs sent to the worker and not back yet.
    encoding: usize,
    last: Option<SimEncoded>,
}

impl SimReadback {
    pub(crate) fn new(device: &wgpu::Device, width: u32, height: u32) -> Result<Self, String> {
        let padded_bytes_per_row = align_u32(width * 4, wgpu::COPY_BYTES_PER_ROW_ALIGNMENT);
        let size = u64::from(padded_bytes_per_row) * u64::from(height);
        let buffer = |slot: usize| device.create_buffer(&wgpu::BufferDescriptor {
            label: Some(if slot == 0 { "Apparition Sim Readback A" } else { "Apparition Sim Readback B" }),
            size,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        let (jobs, job_rx) = mpsc::channel::<SimJob>();
        let (done_tx, done) = mpsc::channel();
        std::thread::Builder::new()
            .name("apparition-sim-encode".into())
            .spawn(move || {
                while let Ok(mut job) = job_rx.recv() {
                    // Behind: skip to the newest frame.
                    let mut taken = 1;
                    while let Ok(newer) = job_rx.try_recv() {
                        job = newer;
                        taken += 1;
                    }
                    if done_tx.send((taken, encode_sim_frame(job))).is_err() {
                        break;
                    }
                }
            })
            .map_err(|err| format!("Apparition sim encoder thread: {err}"))?;
        Ok(Self {
            width,
            height,
            padded_bytes_per_row,
            ring: [buffer(0), buffer(1)],
            in_flight: VecDeque::new(),
            jobs,
            done,
            encoding: 0,
            last: None,
        })
    }

    pub(crate) fn size(&self) -> (u32, u32) {
        (self.width, self.height)
    }

    /// Copy `texture` into a free staging buffer and start mapping it.
    /// With both in flight, the older one is read first (GPU back-pressure).
    fn submit(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, texture: &wgpu::Texture) -> Result<(), String> {
        if self.in_flight.len() >= self.ring.len() {
            self.harvest(device, true)?;
        }
        let slot = (0..self.ring.len())
            .find(|slot| !self.in_flight.iter().any(|(busy, _)| busy == slot))
            .ok_or_else(|| "Apparition sim readback ring is full".to_string())?;
        let buffer = &self.ring[slot];
        let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some("Apparition Sim Readback Encoder") });
        encoder.copy_texture_to_buffer(
            texture.as_image_copy(),
            wgpu::TexelCopyBufferInfo {
                buffer,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(self.padded_bytes_per_row),
                    rows_per_image: Some(self.height),
                },
            },
            wgpu::Extent3d { width: self.width, height: self.height, depth_or_array_layers: 1 },
        );
        churn_probe::submit(queue, Some(encoder.finish()));
        let (tx, rx) = mpsc::channel();
        buffer.slice(..).map_async(wgpu::MapMode::Read, move |result| {
            let _ = tx.send(result.map_err(|err| err.to_string()));
        });
        self.in_flight.push_back((slot, rx));
        Ok(())
    }

    /// Read every copy that has finished mapping (waiting for the oldest
    /// when `wait`), and return the newest one's tightly packed pixels.
    fn harvest(&mut self, device: &wgpu::Device, wait: bool) -> Result<Option<Vec<u8>>, String> {
        device.poll(wgpu::PollType::Poll).map_err(|err| err.to_string())?;
        let mut newest = None;
        let mut must_wait = wait;
        while let Some((slot, rx)) = self.in_flight.front() {
            let slot = *slot;
            let mapped = if must_wait {
                must_wait = false;
                let deadline = Instant::now() + SIM_READBACK_DEADLINE;
                loop {
                    match rx.recv_timeout(Duration::from_millis(2)) {
                        Ok(result) => break Some(result),
                        Err(mpsc::RecvTimeoutError::Timeout) if Instant::now() < deadline => {
                            device.poll(wgpu::PollType::Poll).map_err(|err| err.to_string())?;
                        }
                        Err(_) => break Some(Err("GPU readback timed out or disconnected".to_string())),
                    }
                }
            } else {
                match rx.try_recv() {
                    Ok(result) => Some(result),
                    Err(mpsc::TryRecvError::Empty) => None,
                    Err(mpsc::TryRecvError::Disconnected) => Some(Err("GPU readback disconnected".to_string())),
                }
            };
            let Some(result) = mapped else { break };
            self.in_flight.pop_front();
            if let Err(err) = result {
                // The buffer never mapped; the next copy into it remaps it.
                self.ring[slot].unmap();
                return Err(err);
            }
            let buffer = &self.ring[slot];
            {
                let view = buffer.slice(..).get_mapped_range().map_err(|err| err.to_string())?;
                let row = self.width as usize * 4;
                let mut packed = vec![0_u8; row * self.height as usize];
                for (y, out) in packed.chunks_exact_mut(row).enumerate() {
                    let start = y * self.padded_bytes_per_row as usize;
                    out.copy_from_slice(&view[start..start + row]);
                }
                newest = Some(packed);
            }
            buffer.unmap();
        }
        Ok(newest)
    }

    fn send(&mut self, pixels: Vec<u8>, quality: Option<u8>) -> Result<(), String> {
        self.jobs
            .send(SimJob { pixels, width: self.width, height: self.height, quality })
            .map_err(|_| "Apparition sim encoder stopped".to_string())?;
        self.encoding += 1;
        Ok(())
    }

    fn collect(&mut self, wait: bool) -> Result<(), String> {
        if wait {
            let (taken, encoded) = self
                .done
                .recv_timeout(SIM_READBACK_DEADLINE)
                .map_err(|_| "Apparition sim encode timed out".to_string())?;
            self.encoding = self.encoding.saturating_sub(taken);
            self.last = Some(encoded);
        }
        while let Ok((taken, encoded)) = self.done.try_recv() {
            self.encoding = self.encoding.saturating_sub(taken);
            self.last = Some(encoded);
        }
        Ok(())
    }

    /// Hand finished copies to the worker and return the newest frame it
    /// finished. Waits only when there is none yet (or none with pixels
    /// when `quality` asks for them).
    fn latest(&mut self, device: &wgpu::Device, quality: Option<u8>) -> Result<SimEncoded, String> {
        if let Some(pixels) = self.harvest(device, false)? {
            self.send(pixels, quality)?;
        }
        self.collect(false)?;
        let usable = |last: &Option<SimEncoded>| last.as_ref().is_some_and(|e| quality.is_none() || e.jpeg.is_some());
        if !usable(&self.last) {
            if self.encoding == 0 {
                let pixels = self.harvest(device, true)?.ok_or_else(|| "Apparition sim frame did not come back".to_string())?;
                self.send(pixels, quality)?;
            }
            self.collect(true)?;
        }
        self.last.clone().ok_or_else(|| "Apparition sim frame did not come back".to_string())
    }
}

/// On the worker: the frame's metrics, and its JPEG when asked.
fn encode_sim_frame(job: SimJob) -> SimEncoded {
    let SimJob { pixels, width, height, quality } = job;
    let format = ghost_forge::optics::OUTPUT_FORMAT;
    let mut jpeg_error = None;
    let jpeg = quality.and_then(|quality| {
        let mut rgb = Vec::with_capacity(pixels.len() / 4 * 3);
        for px in pixels.chunks_exact(4) {
            rgb.extend_from_slice(&px[..3]);
        }
        let mut jpeg = Vec::with_capacity(rgb.len() / 8);
        match image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, quality)
            .encode(&rgb, width, height, image::ExtendedColorType::Rgb8)
        {
            Ok(()) => Some(jpeg),
            Err(err) => {
                jpeg_error = Some(format!("Apparition sim JPEG encode failed: {err}"));
                None
            }
        }
    });
    let metrics = snapshot_metrics(&pixels, format);
    let frame = FrameSnapshotReadback {
        timestamp_ms: epoch_ms(),
        width,
        height,
        format,
        bytes_per_row: width * 4,
        padded_bytes_per_row: align_u32(width * 4, wgpu::COPY_BYTES_PER_ROW_ALIGNMENT),
        pixels,
        metrics: Some(metrics),
    };
    let mut meta = frame.to_json(false);
    if let Some(err) = jpeg_error {
        meta["error"] = json!(err);
    }
    SimEncoded { meta, jpeg }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fill(gpu: &ghost_forge::TestGpu, texture: &wgpu::Texture, rgba: [u8; 4]) {
        let size = texture.size();
        let bytes: Vec<u8> = rgba.iter().copied().cycle().take((size.width * size.height * 4) as usize).collect();
        gpu.queue.write_texture(
            texture.as_image_copy(),
            &bytes,
            wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(size.width * 4), rows_per_image: Some(size.height) },
            size,
        );
    }

    #[test]
    fn sim_frames_come_back_through_two_reused_buffers() {
        let Some(gpu) = ghost_forge::test_gpu() else { return };
        let (width, height) = (100, 60);
        let texture = gpu.device.create_texture(&wgpu::TextureDescriptor {
            label: None,
            size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: ghost_forge::optics::OUTPUT_FORMAT,
            usage: wgpu::TextureUsages::COPY_SRC | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        });
        let mut readback = SimReadback::new(&gpu.device, width, height).unwrap();
        fill(&gpu, &texture, [200, 40, 40, 255]);
        // The first call waits for its own frame.
        readback.submit(&gpu.device, &gpu.queue, &texture).unwrap();
        let first = readback.latest(&gpu.device, Some(80)).unwrap();
        assert!(first.jpeg.as_ref().is_some_and(|j| j.starts_with(&[0xFF, 0xD8])), "a JPEG");
        assert_eq!(first.meta["width"], 100);
        assert!(first.meta["mean_rgba"][0].as_f64().unwrap() > 0.7);
        // Later calls never wait on their own frame, and the picture moves on.
        fill(&gpu, &texture, [20, 40, 220, 255]);
        let mut blue = false;
        for _ in 0..200 {
            readback.submit(&gpu.device, &gpu.queue, &texture).unwrap();
            assert!(readback.in_flight.len() <= 2);
            let frame = readback.latest(&gpu.device, Some(80)).unwrap();
            assert!(frame.jpeg.is_some());
            if frame.meta["mean_rgba"][2].as_f64().unwrap() > 0.7 {
                blue = true;
                break;
            }
            std::thread::sleep(Duration::from_millis(2));
        }
        assert!(blue, "the newer frame arrives");
        // Metrics only: no JPEG asked for.
        readback.submit(&gpu.device, &gpu.queue, &texture).unwrap();
        assert!(readback.latest(&gpu.device, None).is_ok());
        assert!(gpu.errors.lock().unwrap().is_empty(), "validation errors");
    }
}
