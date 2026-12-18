#![cfg(target_os = "macos")]
//! Rust side of the macOS in-core recorder.
//!
//! Mirrors `windows_video_encoder::WindowsVideoEncoder` so `main.rs` drives
//! both platforms the same way: open with a path and a frame rate, hand it the
//! composite once per rendered frame, finish to get a playable file. The work
//! happens in `mac_video_recorder.mm` against AVAssetWriter, which selects the
//! hardware H.264 encoder and does the muxing.
//!
//! The composite is addressed by IOSurface id -- the same surface Syphon and
//! the editor preview read -- so nothing is copied to system memory.
//!
//! Ordering: the frame is copied GPU-side into one of a few recorder-owned
//! IOSurfaces inside the frame's own command buffer, and only handed to the
//! encoder once that submission has completed. Appending the live export
//! straight after submit gave the encoder a surface the GPU was still
//! writing (and the next frame then overwrote it while the encoder read it
//! asynchronously), so takes tore under load.

use std::collections::VecDeque;
use std::ffi::{c_char, c_void, CString};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use objc2_core_foundation::CFRetained;
use objc2_io_surface::IOSurfaceRef;

const ERROR_CAPACITY: usize = 512;

unsafe extern "C" {
    fn ghost_mac_recorder_open(
        path: *const c_char,
        width: u32,
        height: u32,
        fps: u32,
        quality: *const c_char,
        error: *mut c_char,
        error_capacity: usize,
    ) -> *mut c_void;
    fn ghost_mac_recorder_claim(recorder: *mut c_void) -> i64;
    fn ghost_mac_recorder_append(
        recorder: *mut c_void,
        iosurface_id: u32,
        index: i64,
        error: *mut c_char,
        error_capacity: usize,
    ) -> i32;
    fn ghost_mac_recorder_begin_finish(
        recorder: *mut c_void,
        error: *mut c_char,
        error_capacity: usize,
    ) -> i32;
    fn ghost_mac_recorder_poll_finish(
        recorder: *mut c_void,
        error: *mut c_char,
        error_capacity: usize,
    ) -> i32;
    fn ghost_mac_recorder_frames(recorder: *const c_void) -> u64;
    fn ghost_mac_recorder_duration(recorder: *const c_void) -> f64;
    fn ghost_mac_recorder_free(recorder: *mut c_void);
}

fn take_error(buffer: &[c_char], fallback: &str) -> String {
    let bytes: Vec<u8> = buffer
        .iter()
        .take_while(|c| **c != 0)
        .map(|c| *c as u8)
        .collect();
    if bytes.is_empty() {
        fallback.to_string()
    } else {
        String::from_utf8_lossy(&bytes).into_owned()
    }
}

/// One recorder-owned capture target: an IOSurface the encoder can wrap
/// without a copy, imported into wgpu so the frame can be copied into it.
pub struct CaptureSlot {
    pub surface: CFRetained<IOSurfaceRef>,
    pub texture: wgpu::Texture,
}

struct PendingCapture {
    slot: usize,
    index: i64,
    /// Set by the queue once the submission that filled the slot is done.
    done: Arc<AtomicBool>,
}

pub struct MacVideoRecorder {
    handle: *mut c_void,
    finished: bool,
    width: u32,
    height: u32,
    slots: Vec<CaptureSlot>,
    pending: VecDeque<PendingCapture>,
    /// Captures recorded into the current frame's encoder, waiting for its
    /// submission so their completion can be tracked.
    unsubmitted: Vec<PendingCapture>,
}

// The recorder is only ever touched from the render thread, and AVAssetWriter
// is safe to drive from one thread at a time.
unsafe impl Send for MacVideoRecorder {}

impl MacVideoRecorder {
    pub fn new(
        path: &Path,
        width: u32,
        height: u32,
        fps: u32,
        quality: &str,
        slots: Vec<CaptureSlot>,
    ) -> Result<Self, String> {
        if slots.is_empty() {
            return Err("native recording: no capture surfaces".into());
        }
        let path_c = CString::new(path.to_string_lossy().as_ref())
            .map_err(|_| "native recording: recording path contains a NUL".to_string())?;
        let quality_c = CString::new(quality)
            .map_err(|_| "native recording: quality contains a NUL".to_string())?;
        let mut error = [0 as c_char; ERROR_CAPACITY];
        let handle = unsafe {
            ghost_mac_recorder_open(
                path_c.as_ptr(),
                width,
                height,
                fps,
                quality_c.as_ptr(),
                error.as_mut_ptr(),
                ERROR_CAPACITY,
            )
        };
        if handle.is_null() {
            return Err(take_error(&error, "native recording: could not open the recorder"));
        }
        Ok(Self {
            handle,
            finished: false,
            width,
            height,
            slots,
            pending: VecDeque::new(),
            unsubmitted: Vec::new(),
        })
    }

    /// Copy `source` into a free capture surface inside the frame's encoder,
    /// if this render starts a new recording slot. Never blocks: when every
    /// surface is still owned by the GPU or the encoder, the frame is dropped
    /// the same way the writer's own backpressure drops it.
    pub fn capture(
        &mut self,
        encoder: &mut wgpu::CommandEncoder,
        source: &wgpu::Texture,
        width: u32,
        height: u32,
    ) {
        if self.finished || width != self.width || height != self.height {
            return;
        }
        let Some(slot) = (0..self.slots.len()).find(|slot| {
            !self.pending.iter().chain(self.unsubmitted.iter()).any(|p| p.slot == *slot)
                // CoreVideo holds a use count while the encoder still owns
                // the pixel buffer wrapping this surface.
                && !self.slots[*slot].surface.is_in_use()
        }) else {
            return;
        };
        let index = unsafe { ghost_mac_recorder_claim(self.handle) };
        if index < 0 {
            return;
        }
        encoder.copy_texture_to_texture(
            source.as_image_copy(),
            self.slots[slot].texture.as_image_copy(),
            wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
        );
        self.unsubmitted.push(PendingCapture {
            slot,
            index,
            done: Arc::new(AtomicBool::new(false)),
        });
    }

    /// Call right after the frame that carried `capture` was submitted.
    pub fn submitted(&mut self, queue: &wgpu::Queue) {
        for capture in self.unsubmitted.drain(..) {
            let done = Arc::clone(&capture.done);
            queue.on_submitted_work_done(move || done.store(true, Ordering::Release));
            self.pending.push_back(capture);
        }
    }

    /// Whether captured frames are still waiting for the GPU.
    pub fn has_pending(&self) -> bool {
        !self.pending.is_empty()
    }

    /// Hand every capture whose GPU work has completed to the encoder, in
    /// order.
    pub fn drain_completed(&mut self) -> Result<(), String> {
        while self
            .pending
            .front()
            .is_some_and(|capture| capture.done.load(Ordering::Acquire))
        {
            let capture = self.pending.pop_front().expect("front checked");
            self.append(capture.slot, capture.index)?;
        }
        Ok(())
    }

    fn append(&mut self, slot: usize, index: i64) -> Result<bool, String> {
        if self.finished {
            return Err("native recording: recorder already finished".into());
        }
        let surface_id = self.slots[slot].surface.id();
        let mut error = [0 as c_char; ERROR_CAPACITY];
        let result = unsafe {
            ghost_mac_recorder_append(
                self.handle,
                surface_id,
                index,
                error.as_mut_ptr(),
                ERROR_CAPACITY,
            )
        };
        match result {
            1 => Ok(true),
            0 => Ok(false),
            _ => Err(take_error(&error, "native recording: could not append a frame")),
        }
    }

    pub fn frames_encoded(&self) -> u64 {
        unsafe { ghost_mac_recorder_frames(self.handle) }
    }

    pub fn duration_seconds(&self) -> f64 {
        unsafe { ghost_mac_recorder_duration(self.handle) }
    }
}

impl crate::outputs::StoppableRecorder for MacVideoRecorder {
    fn has_pending(&self) -> bool {
        MacVideoRecorder::has_pending(self)
    }

    fn drain_completed(&mut self) -> Result<(), String> {
        MacVideoRecorder::drain_completed(self)
    }

    fn begin_finish(&mut self) -> Result<(), String> {
        if self.finished {
            return Ok(());
        }
        self.finished = true;
        self.pending.clear();
        self.unsubmitted.clear();
        let mut error = [0 as c_char; ERROR_CAPACITY];
        let result = unsafe {
            ghost_mac_recorder_begin_finish(self.handle, error.as_mut_ptr(), ERROR_CAPACITY)
        };
        if result < 0 {
            return Err(take_error(&error, "native recording: could not finish the file"));
        }
        Ok(())
    }

    fn poll_finish(&mut self) -> Option<Result<(), String>> {
        let mut error = [0 as c_char; ERROR_CAPACITY];
        match unsafe { ghost_mac_recorder_poll_finish(self.handle, error.as_mut_ptr(), ERROR_CAPACITY) } {
            0 => None,
            1 => Some(Ok(())),
            _ => Some(Err(take_error(&error, "native recording: could not finish the file"))),
        }
    }

    fn frames_encoded(&self) -> u64 {
        MacVideoRecorder::frames_encoded(self)
    }

    fn duration_seconds(&self) -> f64 {
        MacVideoRecorder::duration_seconds(self)
    }
}

impl Drop for MacVideoRecorder {
    fn drop(&mut self) {
        // free() finalizes an unfinished file rather than leaving it headless.
        unsafe { ghost_mac_recorder_free(self.handle) };
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::outputs::{RecordingStopJob, StopPhase};
    use std::time::{Duration, Instant};

    /// The real writer: Stop returns at once, the render thread keeps
    /// submitting frames while the file finalizes, and success arrives only
    /// once AVAssetWriter reports the file complete.
    #[test]
    fn stopping_a_real_take_never_blocks_the_render_thread() {
        let Some(gpu) = crate::ghost_forge::test_gpu() else {
            eprintln!("no GPU; skipping");
            return;
        };
        let (width, height) = (320u32, 180u32);
        let slots = (0..4)
            .map(|_| {
                crate::RenderState::create_iosurface_texture(
                    &gpu.device,
                    width,
                    height,
                    wgpu::TextureFormat::Bgra8Unorm,
                    "recorder test slot",
                    wgpu::TextureUsages::COPY_DST,
                    wgpu::TextureUses::COPY_DST,
                )
                .map(|(surface, texture)| CaptureSlot { surface, texture })
                .expect("capture slot")
            })
            .collect::<Vec<_>>();
        let path = std::env::temp_dir().join(format!("ga-mac-recorder-stop-{}.mp4", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let mut recorder = MacVideoRecorder::new(&path, width, height, 30, "high", slots).expect("open recorder");
        let source = gpu.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("recorder test source"),
            size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Bgra8Unorm,
            usage: wgpu::TextureUsages::COPY_SRC | wgpu::TextureUsages::RENDER_ATTACHMENT,
            view_formats: &[],
        });
        let frame = |recorder: &mut MacVideoRecorder| {
            let mut encoder = gpu.device.create_command_encoder(&Default::default());
            recorder.capture(&mut encoder, &source, width, height);
            gpu.queue.submit([encoder.finish()]);
            recorder.submitted(&gpu.queue);
        };
        let started = Instant::now();
        while started.elapsed() < Duration::from_millis(700) {
            frame(&mut recorder);
            let _ = gpu.device.poll(wgpu::PollType::Poll);
            recorder.drain_completed().expect("drain");
            std::thread::sleep(Duration::from_millis(16));
        }
        let stop_at = Instant::now();
        let mut job = RecordingStopJob::new(1, recorder, stop_at, None);
        let mut longest_step = Duration::ZERO;
        let mut steps = 0u32;
        loop {
            // The render loop keeps going: other work submits while the
            // writer finalizes, and no step may hold it.
            let encoder = gpu.device.create_command_encoder(&Default::default());
            gpu.queue.submit([encoder.finish()]);
            let _ = gpu.device.poll(wgpu::PollType::Poll);
            let t = Instant::now();
            let phase = job.step(Instant::now()).clone();
            longest_step = longest_step.max(t.elapsed());
            steps += 1;
            if phase.terminal() {
                match phase {
                    StopPhase::Complete { frames, duration_seconds } => {
                        assert!(frames > 5, "frames {frames}");
                        assert!(duration_seconds > 0.3);
                    }
                    other => panic!("expected a complete file, got {other:?}"),
                }
                break;
            }
            assert!(stop_at.elapsed() < Duration::from_secs(20), "stop never finished");
            std::thread::sleep(Duration::from_millis(16));
        }
        eprintln!("[recorder test] stop took {:?} over {steps} steps; longest step {:?}", stop_at.elapsed(), longest_step);
        assert!(longest_step < Duration::from_millis(50), "a stop step held the render thread for {longest_step:?}");
        let size = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        assert!(size > 1000, "file is {size} bytes");
        drop(job);
        let _ = std::fs::remove_file(&path);
    }

    /// A take with no frames must fail, not report success.
    #[test]
    fn an_empty_take_is_never_success() {
        let Some(gpu) = crate::ghost_forge::test_gpu() else {
            return;
        };
        let slots = vec![crate::RenderState::create_iosurface_texture(
            &gpu.device, 64, 64, wgpu::TextureFormat::Bgra8Unorm, "slot",
            wgpu::TextureUsages::COPY_DST, wgpu::TextureUses::COPY_DST,
        )
        .map(|(surface, texture)| CaptureSlot { surface, texture })
        .expect("slot")];
        let path = std::env::temp_dir().join(format!("ga-mac-recorder-empty-{}.mp4", std::process::id()));
        let recorder = MacVideoRecorder::new(&path, 64, 64, 30, "high", slots).expect("open");
        let mut job = RecordingStopJob::new(1, recorder, Instant::now(), None);
        let t0 = Instant::now();
        while !job.step(Instant::now()).terminal() {
            assert!(t0.elapsed() < Duration::from_secs(20));
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(matches!(job.phase(), StopPhase::Failed { .. }));
        let _ = std::fs::remove_file(&path);
    }
}
