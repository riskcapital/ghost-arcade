//! Depth cameras (Kinect v1) as layer sources.
//!
//! The device lives in its own helper process, `ga-depthd` (see `depthd/`):
//! a USB driver that hangs, or a cable pulled mid-show, must never take the
//! output down. The core starts the helper when a layer first uses a depth
//! source, restarts it if it dies or stops beating, and stops it a few
//! seconds after the last layer lets go.
//!
//! Frames arrive through shared memory (`ga-depth-shm`): 640×480 depth in
//! millimetres, registered to the RGB camera, plus RGB. Each new frame is
//! smoothed (temporal, with short hole hold), and a body mask is cut from it
//! by a near/far clip and, once learned, a background model. A bound source
//! gets one of three pictures in its slot:
//!
//! - `depth`: false colour, near = warm, far = cool, no reading = black
//! - `mask`:  the body, white on black
//! - `color`: the RGB camera
//!
//! The editor binds a layer source with `bind_depth_source`
//! (`{source_id, device, view, seq}`); `depth_state`, `depth_set`,
//! `depth_learn_background` and `depth_clear_background` are RPCs.

use std::collections::HashMap;
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use crate::*;

pub(crate) const W: usize = 640;
pub(crate) const H: usize = 480;
/// How long a helper keeps running with no layer using it.
const IDLE_STOP: Duration = Duration::from_secs(5);
/// A running helper that has not touched its heartbeat for this long is hung.
const HEARTBEAT_STALL: Duration = Duration::from_secs(4);
const BACKGROUND_LEARN_FRAMES: u32 = 45;
/// A pixel is body when it is at least this much nearer than the background.
const BACKGROUND_MARGIN_MM: f32 = 120.0;

pub(crate) fn implemented() -> bool { cfg!(unix) }

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum DepthView { Depth, Mask, Color }

impl DepthView {
    fn parse(value: &str) -> Option<Self> {
        match value.trim().to_ascii_lowercase().as_str() {
            "depth" | "" => Some(Self::Depth),
            "mask" | "body" => Some(Self::Mask),
            "color" | "colour" | "rgb" => Some(Self::Color),
            _ => None,
        }
    }
    fn name(self) -> &'static str {
        match self { Self::Depth => "depth", Self::Mask => "mask", Self::Color => "color" }
    }
}

/// Per-pixel processing of one device's depth stream. Pure CPU, testable
/// without a device.
#[derive(Debug)]
pub(crate) struct DepthProcessor {
    pub(crate) near_mm: f32,
    pub(crate) far_mm: f32,
    smooth: Vec<f32>,
    hold: Vec<u8>,
    background: Vec<f32>,
    pub(crate) background_learned: bool,
    learning_left: u32,
    pub(crate) mask: Vec<u8>,
    pub(crate) mask_pixels: usize,
}

impl Default for DepthProcessor {
    fn default() -> Self {
        Self {
            near_mm: 400.0,
            far_mm: 3000.0,
            smooth: vec![0.0; W * H],
            hold: vec![0; W * H],
            background: vec![0.0; W * H],
            background_learned: false,
            learning_left: 0,
            mask: vec![0; W * H],
            mask_pixels: 0,
        }
    }
}

impl DepthProcessor {
    pub(crate) fn learn_background(&mut self) {
        self.background.iter_mut().for_each(|v| *v = 0.0);
        self.background_learned = false;
        self.learning_left = BACKGROUND_LEARN_FRAMES;
    }
    pub(crate) fn clear_background(&mut self) {
        self.background.iter_mut().for_each(|v| *v = 0.0);
        self.background_learned = false;
        self.learning_left = 0;
    }
    pub(crate) fn learning(&self) -> bool { self.learning_left > 0 }

    pub(crate) fn process(&mut self, depth: &[u16]) {
        let (near, far) = (self.near_mm, self.far_mm.max(self.near_mm + 1.0));
        let learning = self.learning_left > 0;
        let mut count = 0usize;
        for i in 0..W * H {
            let d = depth[i] as f32;
            let s = &mut self.smooth[i];
            if d > 0.0 {
                // Kinect depth flickers by a few mm frame to frame; average
                // small changes, follow real movement at once.
                *s = if *s > 0.0 && (d - *s).abs() < 60.0 { *s * 0.5 + d * 0.5 } else { d };
                self.hold[i] = 0;
            } else if *s > 0.0 && self.hold[i] < 3 {
                // Short dropouts (edges, IR shadow flicker) keep the last
                // reading for up to 3 frames.
                self.hold[i] += 1;
            } else {
                *s = 0.0;
            }
            let v = *s;
            if learning && v > 0.0 {
                // The background is the farthest steady reading at each pixel.
                let b = &mut self.background[i];
                if v > *b { *b = v; }
            }
            let in_range = v > near && v < far;
            let bg = self.background[i];
            let in_front = !self.background_learned || bg <= 0.0 || v < bg - BACKGROUND_MARGIN_MM;
            let m = in_range && in_front;
            self.mask[i] = if m { 255 } else { 0 };
            count += m as usize;
        }
        self.mask_pixels = count;
        if learning {
            self.learning_left -= 1;
            if self.learning_left == 0 { self.background_learned = true; }
        }
    }

    #[cfg(test)]
    pub(crate) fn smooth_mm(&self, i: usize) -> f32 { self.smooth[i] }

    /// RGBA picture of one view.
    pub(crate) fn render(&self, view: DepthView, rgb: &[u8], out: &mut Vec<u8>) {
        out.resize(W * H * 4, 0);
        match view {
            DepthView::Depth => {
                for i in 0..W * H {
                    let c = depth_colour(self.smooth[i], self.mask[i] != 0);
                    out[i * 4..i * 4 + 4].copy_from_slice(&[c[0], c[1], c[2], 255]);
                }
            }
            DepthView::Mask => {
                for i in 0..W * H {
                    let m = self.mask[i];
                    out[i * 4..i * 4 + 4].copy_from_slice(&[m, m, m, 255]);
                }
            }
            DepthView::Color => {
                for i in 0..W * H {
                    let p = rgb.get(i * 3..i * 3 + 3).unwrap_or(&[0, 0, 0]);
                    out[i * 4..i * 4 + 4].copy_from_slice(&[p[0], p[1], p[2], 255]);
                }
            }
        }
    }
}

/// 0.5–4.5 m: warm (near) through green to deep blue (far). Pixels outside the
/// body mask are dimmed so the body reads first.
fn depth_colour(mm: f32, body: bool) -> [u8; 3] {
    if mm <= 0.0 { return [0, 0, 0]; }
    let t = ((mm - 500.0) / 4000.0).clamp(0.0, 1.0);
    const STOPS: [[f32; 3]; 5] = [[255.0, 80.0, 40.0], [255.0, 210.0, 70.0], [110.0, 230.0, 140.0], [40.0, 150.0, 220.0], [30.0, 30.0, 110.0]];
    let p = t * 4.0;
    let i = (p as usize).min(3);
    let f = p - i as f32;
    let k = if body { 1.0 } else { 0.45 };
    let c = |j: usize| ((STOPS[i][j] * (1.0 - f) + STOPS[i + 1][j] * f) * k) as u8;
    [c(0), c(1), c(2)]
}

/// Where the helper binary is: `GA_DEPTHD_PATH`, beside the core, the app
/// bundle's Resources, then (development) the source tree's build.
fn helper_path() -> Option<std::path::PathBuf> {
    let name = if cfg!(windows) { "ga-depthd.exe" } else { "ga-depthd" };
    let mut candidates = Vec::new();
    if let Ok(p) = std::env::var("GA_DEPTHD_PATH") { candidates.push(std::path::PathBuf::from(p)); }
    if let Some(dir) = std::env::current_exe().ok().and_then(|e| e.parent().map(|p| p.to_path_buf())) {
        candidates.push(dir.join(name));
        candidates.push(dir.join("../Resources").join(name));
        candidates.push(dir.join("../Resources/native").join(name));
    }
    candidates.push(std::path::PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../depthd/target/release")).join(name));
    candidates.into_iter().find(|p| p.is_file())
}

#[derive(Debug, Default, Clone)]
struct HelperLog {
    last_event: String,
    serial: String,
    fps: f64,
    lost_packets: u64,
    reason: String,
}

/// One depth device: its helper process, the shared memory, and the
/// processed frame.
pub(crate) struct DepthDevice {
    index: usize,
    child: Option<std::process::Child>,
    log: std::sync::Arc<std::sync::Mutex<HelperLog>>,
    #[cfg(unix)]
    shm: Option<ga_depth_shm::Shm>,
    started_at: Option<Instant>,
    restart_at: Option<Instant>,
    restart_delay: Duration,
    restarts: u32,
    last_heartbeat: u64,
    heartbeat_seen_at: Instant,
    last_used: Instant,
    pub(crate) processor: DepthProcessor,
    depth: Vec<u16>,
    rgb: Vec<u8>,
    depth_frame: u64,
    rgb_frame: u64,
    /// Frames processed in the core (since the device was created).
    pub(crate) processed: u64,
    error: Option<String>,
}

impl DepthDevice {
    fn new(index: usize) -> Self {
        Self {
            index,
            child: None,
            log: Default::default(),
            #[cfg(unix)]
            shm: None,
            started_at: None,
            restart_at: None,
            restart_delay: Duration::from_secs(1),
            restarts: 0,
            last_heartbeat: 0,
            heartbeat_seen_at: Instant::now(),
            last_used: Instant::now(),
            processor: DepthProcessor::default(),
            depth: vec![0; W * H],
            rgb: vec![0; W * H * 3],
            depth_frame: 0,
            rgb_frame: 0,
            processed: 0,
            error: None,
        }
    }

    fn running(&mut self) -> bool {
        match self.child.as_mut().map(|c| c.try_wait()) {
            Some(Ok(None)) => true,
            Some(_) => { self.child = None; false }
            None => false,
        }
    }

    fn spawn(&mut self) {
        let Some(path) = helper_path() else {
            self.error = Some("ga-depthd not found (set GA_DEPTHD_PATH)".to_string());
            return;
        };
        // A helper left over from an earlier core (crashed, killed) would
        // still hold the device: stop it first.
        #[cfg(unix)]
        if let Some(pid) = ga_depth_shm::live_writer(&ga_depth_shm::shm_name(self.index)) {
            eprintln!("[depth] stopping a leftover ga-depthd (pid {pid}) for device {}", self.index);
            ga_depth_shm::terminate(pid);
            std::thread::sleep(Duration::from_millis(400));
        }
        let mut cmd = std::process::Command::new(&path);
        cmd.arg("--device").arg(self.index.to_string())
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::inherit());
        match cmd.spawn() {
            Ok(mut child) => {
                if let Some(out) = child.stdout.take() {
                    let log = self.log.clone();
                    std::thread::Builder::new().name(format!("ga-depthd-{}", self.index)).spawn(move || {
                        use std::io::BufRead;
                        let mut stats_seen = 0u64;
                        for line in std::io::BufReader::new(out).lines().map_while(Result::ok) {
                            let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
                            let mut l = log.lock().unwrap_or_else(|e| e.into_inner());
                            let s = |k: &str| v.get(k).and_then(Value::as_str).unwrap_or("").to_string();
                            l.last_event = s("event");
                            // Every event, and the helper's frame counts now and then
                            // (stats arrive every 5 s).
                            if l.last_event != "stats" || stats_seen % 12 == 0 { eprintln!("[depth] ga-depthd: {line}"); }
                            if l.last_event == "stats" { stats_seen += 1; }
                            match l.last_event.as_str() {
                                "open" => { l.serial = s("serial"); l.reason.clear(); }
                                "stats" => {
                                    l.fps = v.get("fps").and_then(Value::as_f64).unwrap_or(0.0);
                                    l.lost_packets = v.get("lost_packets").and_then(Value::as_u64).unwrap_or(0);
                                }
                                "searching" | "lost" | "error" => { l.reason = s("reason"); if l.reason.is_empty() { l.reason = s("message"); } }
                                _ => {}
                            }
                        }
                    }).ok();
                }
                self.child = Some(child);
                self.started_at = Some(Instant::now());
                self.heartbeat_seen_at = Instant::now();
                self.last_heartbeat = 0;
                self.error = None;
                eprintln!("[depth] started {} for device {}", path.display(), self.index);
            }
            Err(e) => {
                self.error = Some(format!("could not start ga-depthd: {e}"));
                self.restart_at = Some(Instant::now() + self.restart_delay);
                self.restart_delay = (self.restart_delay * 2).min(Duration::from_secs(10));
            }
        }
    }

    fn stop(&mut self) {
        #[cfg(unix)]
        { self.shm = None; }
        if let Some(mut child) = self.child.take() {
            #[cfg(unix)]
            ga_depth_shm::terminate(child.id());
            let deadline = Instant::now() + Duration::from_millis(800);
            while Instant::now() < deadline {
                if matches!(child.try_wait(), Ok(Some(_))) { return; }
                std::thread::sleep(Duration::from_millis(20));
            }
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    /// Keep the helper alive and pull the newest frame. True when a new depth
    /// frame was processed.
    fn pump(&mut self) -> bool {
        self.last_used = Instant::now();
        if !self.running() {
            #[cfg(unix)]
            { self.shm = None; }
            if self.started_at.is_some() && self.restart_at.is_none() {
                // It was running and is gone: back off, then start it again.
                self.restarts += 1;
                self.restart_at = Some(Instant::now() + self.restart_delay);
                self.restart_delay = (self.restart_delay * 2).min(Duration::from_secs(10));
                eprintln!("[depth] ga-depthd for device {} exited; restarting", self.index);
            }
            if self.restart_at.is_none_or(|at| Instant::now() >= at) {
                self.restart_at = None;
                self.spawn();
            }
            return false;
        }
        #[cfg(unix)]
        {
            if self.shm.is_none() {
                match ga_depth_shm::Shm::open(&ga_depth_shm::shm_name(self.index)) {
                    Ok(s) => {
                        // A new helper numbers its frames from 1 again.
                        self.shm = Some(s);
                        self.depth_frame = 0;
                        self.rgb_frame = 0;
                    }
                    Err(_) => return false,
                }
            }
            let shm = self.shm.as_ref().expect("shm");
            let hb = shm.header().heartbeat_ms.load(std::sync::atomic::Ordering::Relaxed);
            if hb != self.last_heartbeat {
                self.last_heartbeat = hb;
                self.heartbeat_seen_at = Instant::now();
                self.restart_delay = Duration::from_secs(1);
            } else if self.heartbeat_seen_at.elapsed() > HEARTBEAT_STALL {
                eprintln!("[depth] ga-depthd for device {} stopped beating; restarting", self.index);
                self.error = Some("helper hung; restarted".to_string());
                self.stop();
                return false;
            }
            let after = if self.depth_frame == 0 { u64::MAX } else { self.depth_frame };
            let Some(frame) = shm.read_depth(&mut self.depth, after) else { return false };
            self.depth_frame = frame;
            let vafter = if self.rgb_frame == 0 { u64::MAX } else { self.rgb_frame };
            if let Some(f) = shm.read_video(&mut self.rgb, vafter) { self.rgb_frame = f; }
            self.processor.process(&self.depth);
            self.processed += 1;
            true
        }
        #[cfg(not(unix))]
        { false }
    }

    fn state(&mut self) -> Value {
        let running = self.running();
        let log = self.log.lock().unwrap_or_else(|e| e.into_inner()).clone();
        #[cfg(unix)]
        let (status, reconnects) = self.shm.as_ref().map(|s| {
            let h = s.header();
            let st = match h.status.load(std::sync::atomic::Ordering::Relaxed) {
                ga_depth_shm::STATUS_STREAMING => "streaming",
                ga_depth_shm::STATUS_LOST => "lost",
                ga_depth_shm::STATUS_FAKE => "fake",
                _ => "searching",
            };
            (st, h.reconnects.load(std::sync::atomic::Ordering::Relaxed))
        }).unwrap_or((if running { "starting" } else { "stopped" }, 0));
        #[cfg(not(unix))]
        let (status, reconnects) = ("unsupported", 0u32);
        json!({
            "device": self.index,
            "running": running,
            "status": status,
            "serial": log.serial,
            "reason": log.reason,
            "fps": log.fps,
            "lost_packets": log.lost_packets,
            "reconnects": reconnects,
            "helper_restarts": self.restarts,
            "frames": self.depth_frame,
            "processed": self.processed,
            "mask_pixels": self.processor.mask_pixels,
            "near_mm": self.processor.near_mm,
            "far_mm": self.processor.far_mm,
            "background_learned": self.processor.background_learned,
            "background_learning": self.processor.learning(),
            "error": self.error,
        })
    }
}

impl Drop for DepthDevice {
    fn drop(&mut self) { self.stop(); }
}

#[derive(Clone, Debug)]
struct DepthBinding { device: usize, view: DepthView, seq: u64, uploaded_frame: u64 }

#[derive(Default)]
pub(crate) struct DepthSources {
    bindings: HashMap<String, DepthBinding>,
    devices: HashMap<usize, DepthDevice>,
    picture: Vec<u8>,
}

impl DepthSources {
    fn device(&mut self, index: usize) -> &mut DepthDevice {
        self.devices.entry(index).or_insert_with(|| DepthDevice::new(index))
    }
}

impl App {
    /// `bind_depth_source`: feed a layer source from a depth device.
    pub(crate) fn apply_bind_depth_source(&mut self, command: &Value) {
        let source_id = command.get("source_id").and_then(Value::as_str).map(str::trim).unwrap_or("").to_string();
        if source_id.is_empty() { return; }
        let view = command.get("view").and_then(Value::as_str).unwrap_or("depth");
        let device = command.get("device").and_then(Value::as_i64).unwrap_or(0);
        let (Some(view), true) = (DepthView::parse(view), device >= 0) else {
            self.depth.bindings.remove(&source_id);
            return;
        };
        let seq = command.get("seq").and_then(Value::as_f64).unwrap_or(0.0).max(0.0) as u64;
        let device = device as usize;
        match self.depth.bindings.get_mut(&source_id) {
            Some(b) if b.device == device && b.view == view => { b.seq = b.seq.max(seq); }
            _ => {
                self.depth.bindings.insert(source_id, DepthBinding { device, view, seq, uploaded_frame: 0 });
                self.depth.device(device);
            }
        }
        self.request_present();
    }

    /// Runs with the frame clock: keep helpers alive, process new frames and
    /// upload the views layers use. Stops idle helpers.
    pub(crate) fn pump_depth_sources(&mut self) {
        if self.depth.devices.is_empty() || self.renderer.is_none() { return; }
        let wanted: Vec<(String, DepthBinding)> = self.depth.bindings.iter()
            .filter(|(id, _)| self.media_source_is_referenced(id))
            .map(|(id, b)| (id.clone(), b.clone()))
            .collect();
        let mut used = std::collections::HashSet::new();
        for (_, b) in &wanted { used.insert(b.device); }
        let mut fresh = std::collections::HashSet::new();
        for index in used.iter().copied() {
            if self.depth.device(index).pump() { fresh.insert(index); }
        }
        // Stop helpers nothing has used for a while.
        self.depth.devices.retain(|index, d| used.contains(index) || d.last_used.elapsed() < IDLE_STOP);

        let mut picture = std::mem::take(&mut self.depth.picture);
        let mut uploaded = false;
        for (source_id, b) in wanted {
            let Some(dev) = self.depth.devices.get(&b.device) else { continue };
            if dev.processed == 0 { continue; }
            let missing = !self.source_frames.contains_key(&source_id);
            if !missing && !fresh.contains(&b.device) && b.uploaded_frame == dev.processed { continue; }
            dev.processor.render(b.view, &dev.rgb, &mut picture);
            let processed = dev.processed;
            self.upload_source_frame_pixels(source_id.clone(), b.seq, W, H, &picture, "native-video-depth", false);
            if let Some(binding) = self.depth.bindings.get_mut(&source_id) { binding.uploaded_frame = processed; }
            uploaded = true;
        }
        self.depth.picture = picture;
        if uploaded { self.request_present(); }
    }

    pub(crate) fn depth_rpc(&mut self, method: &str, params: &Value) -> Result<Value, String> {
        let device = params.get("device").and_then(Value::as_u64).unwrap_or(0) as usize;
        match method {
            "depth_state" => {}
            "depth_set" => {
                let d = self.depth.device(device);
                if let Some(v) = params.get("near_mm").and_then(Value::as_f64) { d.processor.near_mm = v.clamp(0.0, 9000.0) as f32; }
                if let Some(v) = params.get("far_mm").and_then(Value::as_f64) { d.processor.far_mm = v.clamp(100.0, 10000.0) as f32; }
            }
            "depth_learn_background" => self.depth.device(device).processor.learn_background(),
            "depth_clear_background" => self.depth.device(device).processor.clear_background(),
            _ => return Err(format!("unknown depth method {method}")),
        }
        Ok(self.depth_state_value())
    }

    fn depth_state_value(&mut self) -> Value {
        let mut devices = serde_json::Map::new();
        for (index, d) in self.depth.devices.iter_mut() { devices.insert(index.to_string(), d.state()); }
        let sources = self.depth.bindings.iter().map(|(id, b)| json!({
            "source_id": id, "device": b.device, "view": b.view.name(), "uploaded_frame": b.uploaded_frame,
        })).collect::<Vec<_>>();
        json!({ "implemented": implemented(), "helper": helper_path().map(|p| p.display().to_string()), "devices": devices, "sources": sources })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(f: impl Fn(usize, usize) -> u16) -> Vec<u16> {
        (0..W * H).map(|i| f(i % W, i / W)).collect()
    }

    #[test]
    fn near_far_clip_makes_the_mask_until_a_background_is_learned() {
        let mut p = DepthProcessor::default();
        let wall_and_body = frame(|x, _| if (300..340).contains(&x) { 1500 } else { 3500 });
        p.process(&wall_and_body);
        assert_eq!(p.mask[240 * W + 320], 255, "body inside 0.4–3.0 m");
        assert_eq!(p.mask[240 * W + 10], 0, "wall beyond far");
        assert_eq!(p.mask_pixels, 40 * H);
    }

    #[test]
    fn learned_background_cuts_out_a_near_static_scene() {
        let mut p = DepthProcessor::default();
        p.far_mm = 5000.0;
        let empty = frame(|_, _| 2500);
        p.learn_background();
        for _ in 0..BACKGROUND_LEARN_FRAMES { p.process(&empty); }
        assert!(p.background_learned);
        p.process(&empty);
        assert_eq!(p.mask_pixels, 0, "the empty room is background");
        let with_body = frame(|x, _| if (300..340).contains(&x) { 1800 } else { 2500 });
        p.process(&with_body);
        assert_eq!(p.mask_pixels, 40 * H);
    }

    #[test]
    fn short_dropouts_hold_the_last_reading_then_clear() {
        let mut p = DepthProcessor::default();
        p.process(&frame(|_, _| 1500));
        let holes = frame(|_, _| 0);
        for _ in 0..3 { p.process(&holes); assert_eq!(p.smooth_mm(0), 1500.0); }
        p.process(&holes);
        assert_eq!(p.smooth_mm(0), 0.0);
    }

    #[test]
    fn small_flicker_is_averaged_and_real_moves_are_followed() {
        let mut p = DepthProcessor::default();
        p.process(&frame(|_, _| 1500));
        p.process(&frame(|_, _| 1520));
        assert_eq!(p.smooth_mm(0), 1510.0);
        p.process(&frame(|_, _| 2000));
        assert_eq!(p.smooth_mm(0), 2000.0);
    }

    #[test]
    fn views_render_full_rgba_frames() {
        let mut p = DepthProcessor::default();
        p.process(&frame(|_, _| 1000));
        let rgb = vec![7u8; W * H * 3];
        let mut out = Vec::new();
        for view in [DepthView::Depth, DepthView::Mask, DepthView::Color] {
            p.render(view, &rgb, &mut out);
            assert_eq!(out.len(), W * H * 4);
            assert_eq!(out[3], 255);
        }
        assert_eq!(&out[0..3], &[7, 7, 7]);
        assert_eq!(DepthView::parse("body"), Some(DepthView::Mask));
        assert_eq!(DepthView::parse("ir"), None);
    }
}
