//! Depth pushed in by the editor instead of read from a helper: a LiDAR
//! phone or tablet standing in for a Kinect.
//!
//! The editor sends each frame with `depth_push_frame`: depth in millimetres
//! at the phone's own size (ARKit: 256×192), the phone camera's intrinsics,
//! and now and then a colour frame from the same camera. Everything
//! downstream (views, Depth FX, tracking, zones) assumes the Kinect's
//! 640×480 pinhole (f = 525, centre 320,240), so each frame is reprojected
//! into that virtual camera here. Both cameras sit at the same optical
//! centre, so this is an intrinsics-only remap and depth along the axis is
//! unchanged: a body 2 m away stays 2 m away and in the same direction.
//!
//! Pushed devices are numbered from [`PUSHED_BASE`] so they never collide
//! with Kinects, start no helper and need no shared memory, so they work on
//! every platform.

use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::Engine as _;
use serde_json::{json, Value};

use super::{H, W};

/// First device index used by pushed sources (Kinects use 0..).
pub(crate) const PUSHED_BASE: usize = 16;
/// How many pushed devices there can be.
pub(crate) const PUSHED_COUNT: usize = 16;
/// The virtual camera every frame is reprojected into (the Kinect's).
pub(crate) const TARGET_F: f32 = 525.0;
pub(crate) const TARGET_CX: f32 = 320.0;
pub(crate) const TARGET_CY: f32 = 240.0;
/// No frame for this long: the stream is lost.
const STALE: Duration = Duration::from_millis(1000);
/// Neighbouring readings further apart than this are an edge: take one side,
/// never a blend that would float a pixel between body and wall.
const EDGE_MM: i32 = 80;
const MAX_DEPTH_SIDE: usize = 1024;
const MAX_COLOR_SIDE: usize = 1920;
const LATENCY_SAMPLES: usize = 240;

pub(crate) fn is_pushed(device: usize) -> bool { (PUSHED_BASE..PUSHED_BASE + PUSHED_COUNT).contains(&device) }

fn now_ms() -> f64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64() * 1000.0).unwrap_or(0.0)
}

/// A pinhole in pixels of its own image.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Intrinsics { pub fx: f32, pub fy: f32, pub cx: f32, pub cy: f32 }

impl Intrinsics {
    fn scaled(self, sx: f32, sy: f32) -> Self { Self { fx: self.fx * sx, fy: self.fy * sy, cx: self.cx * sx, cy: self.cy * sy } }
    fn bits(self) -> [u32; 4] { [self.fx.to_bits(), self.fy.to_bits(), self.cx.to_bits(), self.cy.to_bits()] }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ColorFormat {
    /// Packed RGB, 3 bytes a pixel.
    Rgb8,
    /// Y plane then interleaved CbCr at half size (what the phone camera gives).
    Nv12 { video_range: bool, bt709: bool },
}

#[derive(Debug)]
pub(crate) struct PushedFrame {
    pub seq: u64,
    pub width: usize,
    pub height: usize,
    pub intrinsics: Intrinsics,
    /// The phone is mounted upside down (landscape the other way round).
    pub rotate180: bool,
    pub depth: Vec<u16>,
    /// When the editor received it (ms since the epoch), for latency.
    pub received_at_ms: Option<f64>,
    /// How old the frame already was when the editor received it (phone
    /// capture to arrival, from the sender's clock offset estimate).
    pub capture_age_ms: Option<f64>,
}

#[derive(Debug)]
pub(crate) struct PushedColor {
    pub width: usize,
    pub height: usize,
    pub format: ColorFormat,
    pub data: Vec<u8>,
}

/// One target pixel's source: the top-left of its 2×2 neighbourhood and the
/// position inside it (0..255), or `u32::MAX` when it falls outside.
#[derive(Clone, Copy, Debug)]
struct Tap { base: u32, fx: u8, fy: u8, right: bool, down: bool }

const OUTSIDE: Tap = Tap { base: u32::MAX, fx: 0, fy: 0, right: false, down: false };

/// Lookup from each 640×480 target pixel to the source image, built once per
/// (size, intrinsics, rotation).
#[derive(Debug, Default)]
pub(crate) struct Remap {
    key: Option<(usize, usize, [u32; 4], bool)>,
    taps: Vec<Tap>,
}

impl Remap {
    fn prepare(&mut self, width: usize, height: usize, k: Intrinsics, rotate180: bool) {
        let key = (width, height, k.bits(), rotate180);
        if self.key == Some(key) { return; }
        self.key = Some(key);
        self.taps.clear();
        self.taps.reserve(W * H);
        for v in 0..H {
            for u in 0..W {
                // The target pixel's ray, then where the source camera sees it.
                let x = (u as f32 + 0.5 - TARGET_CX) / TARGET_F;
                let y = (v as f32 + 0.5 - TARGET_CY) / TARGET_F;
                let (x, y) = if rotate180 { (-x, -y) } else { (x, y) };
                let sx = k.cx + k.fx * x - 0.5;
                let sy = k.cy + k.fy * y - 0.5;
                if sx < -0.5 || sy < -0.5 || sx > width as f32 - 0.5 || sy > height as f32 - 0.5 {
                    self.taps.push(OUTSIDE);
                    continue;
                }
                let sx = sx.clamp(0.0, width as f32 - 1.0);
                let sy = sy.clamp(0.0, height as f32 - 1.0);
                let (x0, y0) = (sx.floor() as usize, sy.floor() as usize);
                self.taps.push(Tap {
                    base: (y0 * width + x0) as u32,
                    fx: ((sx - x0 as f32) * 255.0).round() as u8,
                    fy: ((sy - y0 as f32) * 255.0).round() as u8,
                    right: x0 + 1 < width,
                    down: y0 + 1 < height,
                });
            }
        }
    }

    /// Reproject a depth frame (mm, 0 = no reading) into `out` (W×H).
    pub(crate) fn depth(&mut self, frame: &PushedFrame, out: &mut [u16]) {
        self.prepare(frame.width, frame.height, frame.intrinsics, frame.rotate180);
        let w = frame.width;
        let src = &frame.depth;
        for (i, t) in self.taps.iter().enumerate() {
            if t.base == u32::MAX { out[i] = 0; continue; }
            let b = t.base as usize;
            let r = if t.right { 1 } else { 0 };
            let d = if t.down { w } else { 0 };
            let s = [src[b], src[b + r], src[b + d], src[b + d + r]];
            let (fx, fy) = (t.fx as i32, t.fy as i32);
            let wts = [(255 - fx) * (255 - fy), fx * (255 - fy), (255 - fx) * fy, fx * fy];
            let valid = s.iter().all(|&v| v > 0);
            let (lo, hi) = s.iter().fold((u16::MAX, 0u16), |(lo, hi), &v| (lo.min(v), hi.max(v)));
            out[i] = if valid && (hi as i32 - lo as i32) <= EDGE_MM {
                let sum: i64 = s.iter().zip(wts).map(|(&v, wt)| v as i64 * wt as i64).sum();
                (sum / (255 * 255)) as u16
            } else {
                // An edge or a hole: the nearest valid reading, or none.
                let mut best = (0u16, -1i32);
                for k in 0..4 { if s[k] > 0 && wts[k] > best.1 { best = (s[k], wts[k]); } }
                best.0
            };
        }
    }

    /// Resample a colour frame from the same camera into `out` (W×H RGB).
    /// The colour image shares the depth image's field of view, so its
    /// intrinsics are the depth intrinsics scaled to its size.
    pub(crate) fn color(&mut self, depth_size: (usize, usize), k: Intrinsics, rotate180: bool, color: &PushedColor, out: &mut [u8]) {
        let (cw, ch) = (color.width, color.height);
        let k = k.scaled(cw as f32 / depth_size.0 as f32, ch as f32 / depth_size.1 as f32);
        self.prepare(cw, ch, k, rotate180);
        for (i, t) in self.taps.iter().enumerate() {
            let px = if t.base == u32::MAX { [0, 0, 0] } else {
                let b = t.base as usize;
                let (x, y) = (b % cw + (t.fx >= 128 && t.right) as usize, b / cw + (t.fy >= 128 && t.down) as usize);
                color_at(color, x, y)
            };
            out[i * 3..i * 3 + 3].copy_from_slice(&px);
        }
    }
}

fn color_at(c: &PushedColor, x: usize, y: usize) -> [u8; 3] {
    match c.format {
        ColorFormat::Rgb8 => {
            let i = (y * c.width + x) * 3;
            [c.data[i], c.data[i + 1], c.data[i + 2]]
        }
        ColorFormat::Nv12 { video_range, bt709 } => {
            let luma = c.data[y * c.width + x] as f32;
            let ci = c.width * c.height + (y / 2) * c.width + (x / 2) * 2;
            nv12_to_rgb(luma, c.data[ci] as f32, c.data[ci + 1] as f32, video_range, bt709)
        }
    }
}

pub(crate) fn nv12_to_rgb(y: f32, cb: f32, cr: f32, video_range: bool, bt709: bool) -> [u8; 3] {
    let (mut y, mut u, mut v) = (y, cb - 128.0, cr - 128.0);
    if video_range {
        y = (y - 16.0) * 255.0 / 219.0;
        u *= 255.0 / 224.0;
        v *= 255.0 / 224.0;
    }
    let (r, g, b) = if bt709 {
        (y + 1.5748 * v, y - 0.1873 * u - 0.4681 * v, y + 1.8556 * u)
    } else {
        (y + 1.402 * v, y - 0.344136 * u - 0.714136 * v, y + 1.772 * u)
    };
    let c = |v: f32| v.round().clamp(0.0, 255.0) as u8;
    [c(r), c(g), c(b)]
}

/// Parses `depth_push_frame` params. Everything is checked: a bad frame is
/// an error, never a panic or a partial frame.
pub(crate) fn parse_push(params: &Value) -> Result<(PushedFrame, Option<PushedColor>), String> {
    let num = |k: &str| params.get(k).and_then(Value::as_f64);
    let size = |k: &str, max: usize| -> Result<usize, String> {
        let v = num(k).ok_or_else(|| format!("{k} missing"))?;
        if v.fract() != 0.0 || v < 8.0 || v > max as f64 { return Err(format!("{k} out of range")); }
        Ok(v as usize)
    };
    let width = size("width", MAX_DEPTH_SIDE)?;
    let height = size("height", MAX_DEPTH_SIDE)?;
    let f = |k: &str| num(k).filter(|v| v.is_finite()).map(|v| v as f32).ok_or_else(|| format!("{k} missing"));
    let intrinsics = Intrinsics { fx: f("fx")?, fy: f("fy")?, cx: f("cx")?, cy: f("cy")? };
    if intrinsics.fx <= 1.0 || intrinsics.fy <= 1.0 || !(0.0..=width as f32).contains(&intrinsics.cx) || !(0.0..=height as f32).contains(&intrinsics.cy) {
        return Err("intrinsics out of range".into());
    }
    let rotate180 = match num("rotate").unwrap_or(0.0) as i64 { 0 => false, 180 => true, _ => return Err("rotate must be 0 or 180".into()) };
    let bytes = decode(params.get("depth_b64"), "depth_b64")?;
    if bytes.len() != width * height * 2 { return Err(format!("depth is {} bytes, expected {}", bytes.len(), width * height * 2)); }
    let depth = bytes.chunks_exact(2).map(|b| u16::from_le_bytes([b[0], b[1]])).collect();
    let seq = num("seq").filter(|v| *v >= 0.0 && v.is_finite()).map(|v| v as u64).unwrap_or(0);
    let frame = PushedFrame {
        seq, width, height, intrinsics, rotate180, depth,
        received_at_ms: num("received_at_ms").filter(|v| v.is_finite() && *v > 0.0),
        capture_age_ms: num("capture_age_ms").filter(|v| v.is_finite() && *v >= 0.0 && *v < 60_000.0),
    };
    let color = match params.get("color_b64") {
        None | Some(Value::Null) => None,
        Some(v) => {
            let cw = size("color_width", MAX_COLOR_SIDE)?;
            let ch = size("color_height", MAX_COLOR_SIDE)?;
            let format = match params.get("color_format").and_then(Value::as_str).unwrap_or("nv12") {
                "rgb8" => ColorFormat::Rgb8,
                "nv12" => {
                    if cw % 2 != 0 || ch % 2 != 0 { return Err("nv12 needs an even size".into()); }
                    let flag = |k: &str| params.get(k).and_then(Value::as_bool).unwrap_or(false);
                    ColorFormat::Nv12 { video_range: flag("color_video_range"), bt709: flag("color_bt709") }
                }
                other => return Err(format!("unknown color_format {other}")),
            };
            let data = decode(Some(v), "color_b64")?;
            let expected = match format { ColorFormat::Rgb8 => cw * ch * 3, ColorFormat::Nv12 { .. } => cw * ch * 3 / 2 };
            if data.len() != expected { return Err(format!("color is {} bytes, expected {expected}", data.len())); }
            Some(PushedColor { width: cw, height: ch, format, data })
        }
    };
    Ok((frame, color))
}

fn decode(v: Option<&Value>, name: &str) -> Result<Vec<u8>, String> {
    let s = v.and_then(Value::as_str).ok_or_else(|| format!("{name} missing"))?;
    base64::engine::general_purpose::STANDARD.decode(s).map_err(|e| format!("{name}: {e}"))
}

/// A pushed device's input side: the newest frame not yet processed, the
/// remaps, and the numbers the panel and the latency report show.
#[derive(Debug, Default)]
pub(crate) struct PushedInput {
    pub label: String,
    stream: String,
    pending: Option<PushedFrame>,
    pending_color: Option<PushedColor>,
    depth_remap: Remap,
    color_remap: Remap,
    last_seq: Option<u64>,
    last_size: (usize, usize),
    last_intrinsics: Option<(Intrinsics, bool)>,
    pub last_push_at: Option<Instant>,
    pub received: u64,
    /// Arrived after a newer frame (the channel is unordered).
    pub late: u64,
    /// Replaced by a newer frame before the core got to it.
    pub skipped: u64,
    fps: f64,
    fps_window: (Option<Instant>, u32),
    /// Arrival in the editor to processed in the core, ms.
    ingest_ms: Vec<f64>,
    /// Phone capture to processed in the core, ms (when the sender says how
    /// old frames are).
    total_ms: Vec<f64>,
}

impl PushedInput {
    /// Takes a parsed frame. False when it is older than one already taken.
    pub(crate) fn push(&mut self, stream: &str, label: &str, frame: PushedFrame, color: Option<PushedColor>) -> bool {
        if stream != self.stream {
            // A new sender (or the same phone after a restart) numbers from 0.
            self.stream = stream.to_string();
            self.last_seq = None;
        }
        if let Some(last) = self.last_seq
            && frame.seq <= last && last - frame.seq < 1000 {
                self.late += 1;
                return false;
            }
        if !label.is_empty() { self.label = label.to_string(); }
        self.last_seq = Some(frame.seq);
        self.received += 1;
        let now = Instant::now();
        self.last_push_at = Some(now);
        match self.fps_window {
            (Some(start), n) if now.duration_since(start) >= Duration::from_secs(1) => {
                self.fps = (n + 1) as f64 / now.duration_since(start).as_secs_f64();
                self.fps_window = (Some(now), 0);
            }
            (Some(start), n) => self.fps_window = (Some(start), n + 1),
            (None, _) => self.fps_window = (Some(now), 0),
        }
        if self.pending.replace(frame).is_some() { self.skipped += 1; }
        if color.is_some() { self.pending_color = color; }
        true
    }

    pub(crate) fn streaming(&self) -> bool { self.last_push_at.is_some_and(|t| t.elapsed() < STALE) }

    /// Reprojects the newest frame into `depth` (and colour into `rgb`).
    /// Returns its sequence number, or None when nothing new arrived.
    pub(crate) fn take(&mut self, depth: &mut [u16], rgb: &mut [u8]) -> Option<u64> {
        let frame = self.pending.take()?;
        self.depth_remap.depth(&frame, depth);
        self.last_size = (frame.width, frame.height);
        self.last_intrinsics = Some((frame.intrinsics, frame.rotate180));
        if let Some(color) = self.pending_color.take() {
            self.color_remap.color(self.last_size, frame.intrinsics, frame.rotate180, &color, rgb);
        }
        if let Some(at) = frame.received_at_ms {
            let ingest = (now_ms() - at).max(0.0);
            push_sample(&mut self.ingest_ms, ingest);
            if let Some(age) = frame.capture_age_ms { push_sample(&mut self.total_ms, ingest + age); }
        }
        Some(frame.seq)
    }

    pub(crate) fn state(&self) -> Value {
        let status = match self.last_push_at {
            None => "waiting",
            Some(_) if self.streaming() => "streaming",
            Some(_) => "lost",
        };
        json!({
            "kind": "pushed",
            "status": status,
            "label": self.label,
            "fps": if self.streaming() { (self.fps * 10.0).round() / 10.0 } else { 0.0 },
            "received": self.received,
            "late": self.late,
            "skipped": self.skipped,
            "source_size": [self.last_size.0, self.last_size.1],
            "source_hfov_deg": self.last_intrinsics.map(|(k, _)| (2.0 * (self.last_size.0 as f32 / 2.0 / k.fx).atan()).to_degrees()),
            "rotate": self.last_intrinsics.map(|(_, r)| if r { 180 } else { 0 }),
            "latency_ms": {
                "ingest": percentiles(&self.ingest_ms),
                "capture_to_core": percentiles(&self.total_ms),
            },
        })
    }
}

fn push_sample(v: &mut Vec<f64>, x: f64) {
    if v.len() == LATENCY_SAMPLES { v.remove(0); }
    v.push(x);
}

fn percentiles(v: &[f64]) -> Value {
    if v.is_empty() { return Value::Null; }
    let mut s = v.to_vec();
    s.sort_by(|a, b| a.total_cmp(b));
    let at = |p: f64| (s[((s.len() - 1) as f64 * p).round() as usize] * 10.0).round() / 10.0;
    json!({ "median": at(0.5), "p95": at(0.95), "max": at(1.0), "samples": s.len() })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::depth_source::DepthProcessor;

    /// ARKit's sceneDepth size, with a lens close to the Kinect's 62.7°.
    const SW: usize = 256;
    const SH: usize = 192;
    fn lens() -> Intrinsics { Intrinsics { fx: 211.0, fy: 211.0, cx: 128.0, cy: 96.0 } }

    fn phone(f: impl Fn(usize, usize) -> u16) -> PushedFrame {
        PushedFrame {
            seq: 1, width: SW, height: SH, intrinsics: lens(), rotate180: false,
            depth: (0..SW * SH).map(|i| f(i % SW, i / SW)).collect(),
            received_at_ms: None, capture_age_ms: None,
        }
    }

    fn reproject(frame: &PushedFrame) -> Vec<u16> {
        let mut out = vec![0u16; W * H];
        Remap::default().depth(frame, &mut out);
        out
    }

    #[test]
    fn a_flat_wall_stays_at_its_distance_everywhere_the_phone_sees() {
        let out = reproject(&phone(|_, _| 2000));
        assert_eq!(out[240 * W + 320], 2000);
        // The phone's 62.4° is a touch narrower than the Kinect's 62.7°: only
        // the outermost columns are outside it.
        let seen = out.iter().filter(|&&v| v == 2000).count();
        assert!(seen > W * H * 98 / 100, "{seen}");
        assert!(out.iter().all(|&v| v == 0 || v == 2000));
    }

    #[test]
    fn a_point_lands_where_the_kinect_would_see_it() {
        // A small patch 1.5 m away, 0.3 m right and 0.2 m up of the axis.
        let (x, y, z) = (0.3f32, -0.2f32, 1.5f32);
        let (su, sv) = (lens().cx + lens().fx * x / z, lens().cy + lens().fy * y / z);
        let out = reproject(&phone(|u, v| if (u as f32 - su).abs() < 3.0 && (v as f32 - sv).abs() < 3.0 { 1500 } else { 4000 }));
        let (tu, tv) = ((TARGET_CX + TARGET_F * x / z) as usize, (TARGET_CY + TARGET_F * y / z) as usize);
        assert_eq!(out[tv * W + tu], 1500, "at {tu},{tv}");
        assert_eq!(out[240 * W + 320], 4000);
    }

    #[test]
    fn edges_never_blend_body_into_wall() {
        let out = reproject(&phone(|u, _| if u < SW / 2 { 1000 } else { 3000 }));
        assert!(out.iter().all(|&v| v == 0 || v == 1000 || v == 3000), "a flying pixel between body and wall");
        // Smooth surfaces are still interpolated, not blocky.
        let ramp = reproject(&phone(|u, _| 2000 + u as u16));
        let distinct: std::collections::HashSet<u16> = ramp[240 * W..241 * W].iter().copied().collect();
        assert!(distinct.len() > SW, "{} levels across a row", distinct.len());
    }

    #[test]
    fn depth_push_frame_keeps_edges_sharp_above_edge_mm_and_blends_below() {
        // A step exactly EDGE_MM deep is one surface: it is interpolated.
        let near = 1500u16;
        let step = |d: u16| reproject(&phone(move |u, _| if u < SW / 2 { near } else { near + d }));
        let soft = step(EDGE_MM as u16);
        let row = &soft[240 * W..241 * W];
        assert!(row.iter().any(|&v| v > near && v < near + EDGE_MM as u16), "a step of EDGE_MM is blended");

        // One millimetre more is an edge: every pixel is one side or the other.
        let far = near + EDGE_MM as u16 + 1;
        let hard = step(EDGE_MM as u16 + 1);
        assert!(hard.iter().all(|&v| v == 0 || v == near || v == far), "a pixel floated between the two sides");

        // And the edge stays where the phone saw it: the source split at
        // u = cx maps onto the virtual Kinect's optical axis, column 320.
        for v in [120, 240, 360] {
            let row = &hard[v * W..(v + 1) * W];
            let first_far = row.iter().position(|&d| d == far).expect("far side visible");
            assert!((first_far as i32 - TARGET_CX as i32).abs() <= 1, "edge at column {first_far} on row {v}");
            assert!(row[..first_far].iter().all(|&d| d == 0 || d == near));
            assert!(row[first_far..].iter().all(|&d| d == 0 || d == far));
        }
    }

    #[test]
    fn holes_take_the_nearest_reading_or_stay_empty() {
        let out = reproject(&phone(|u, v| if (100..156).contains(&u) && (70..122).contains(&v) { 0 } else { 2200 }));
        assert_eq!(out[240 * W + 320], 0, "the middle of a hole has no reading");
        assert!(out.iter().all(|&v| v == 0 || v == 2200));
    }

    #[test]
    fn upside_down_mount_turns_the_picture_back() {
        // Something near at the phone's top left...
        let mut f = phone(|u, v| if u < 40 && v < 30 { 900 } else { 2500 });
        f.rotate180 = true;
        let out = reproject(&f);
        // ...is at the bottom right of the upright picture.
        assert_eq!(out[(H - 20) * W + (W - 20)], 900);
        assert_eq!(out[20 * W + 20], 2500);
    }

    #[test]
    fn a_reprojected_body_is_found_at_its_real_position() {
        // A 0.5 m wide body 1.8 m away, centred 0.4 m left, against a 3.5 m wall.
        let (cx, z) = (-0.4f32, 1.8f32);
        let k = lens();
        let f = phone(|u, v| {
            let x = (u as f32 + 0.5 - k.cx) / k.fx * z;
            let y = (v as f32 + 0.5 - k.cy) / k.fy * z;
            if (x - cx).abs() < 0.25 && y.abs() < 0.6 { 1800 } else { 3500 }
        });
        let mut p = DepthProcessor::default();
        p.process(&reproject(&f));
        let c = p.centroid.expect("a body");
        assert!((c[0] - cx).abs() < 0.03, "x {}", c[0]);
        assert!(c[1].abs() < 0.03, "y {}", c[1]);
        assert!((c[2] - z).abs() < 0.01, "z {}", c[2]);
    }

    #[test]
    fn colour_follows_the_depth_picture() {
        // 640x480 NV12: left half red-ish, right half grey.
        let (cw, ch) = (640usize, 480usize);
        let mut data = vec![0u8; cw * ch * 3 / 2];
        for y in 0..ch { for x in 0..cw { data[y * cw + x] = if x < cw / 2 { 82 } else { 128 }; } }
        for y in 0..ch / 2 { for x in 0..cw / 2 {
            let i = cw * ch + y * cw + x * 2;
            if x < cw / 4 { data[i] = 90; data[i + 1] = 240; } else { data[i] = 128; data[i + 1] = 128; }
        } }
        let color = PushedColor { width: cw, height: ch, format: ColorFormat::Nv12 { video_range: true, bt709: false }, data };
        let mut rgb = vec![0u8; W * H * 3];
        Remap::default().color((SW, SH), lens(), false, &color, &mut rgb);
        let px = |u: usize, v: usize| [rgb[(v * W + u) * 3], rgb[(v * W + u) * 3 + 1], rgb[(v * W + u) * 3 + 2]];
        let left = px(100, 240);
        assert!(left[0] > 200 && left[1] < 60 && left[2] < 60, "red {left:?}");
        let right = px(540, 240);
        assert!(right.iter().all(|&c| (128..=132).contains(&c)), "grey {right:?}");
    }

    #[test]
    fn nv12_full_and_video_range() {
        assert_eq!(nv12_to_rgb(128.0, 128.0, 128.0, false, false), [128, 128, 128]);
        assert_eq!(nv12_to_rgb(16.0, 128.0, 128.0, true, true), [0, 0, 0]);
        assert_eq!(nv12_to_rgb(235.0, 128.0, 128.0, true, true), [255, 255, 255]);
    }

    /// Per-frame cost on this machine: `cargo test --release push::tests::cost -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn cost() {
        let f = phone(|u, v| 1500 + ((u * 7 + v * 3) % 400) as u16);
        let color = PushedColor { width: 640, height: 480, format: ColorFormat::Nv12 { video_range: true, bt709: false }, data: vec![100; 640 * 480 * 3 / 2] };
        let (mut dr, mut cr, mut p) = (Remap::default(), Remap::default(), DepthProcessor::default());
        let (mut depth, mut rgb) = (vec![0u16; W * H], vec![0u8; W * H * 3]);
        dr.depth(&f, &mut depth);
        cr.color((SW, SH), lens(), false, &color, &mut rgb);
        let n = 200;
        let t = Instant::now();
        for _ in 0..n { dr.depth(&f, &mut depth); }
        let reproject = t.elapsed().as_secs_f64() * 1000.0 / n as f64;
        let t = Instant::now();
        for _ in 0..n { cr.color((SW, SH), lens(), false, &color, &mut rgb); }
        let colour = t.elapsed().as_secs_f64() * 1000.0 / n as f64;
        let t = Instant::now();
        for _ in 0..n { p.process(&depth); }
        let process = t.elapsed().as_secs_f64() * 1000.0 / n as f64;
        println!("per frame: reproject {reproject:.2} ms, colour {colour:.2} ms, process (Kinect path) {process:.2} ms");
    }

    fn params(seq: u64) -> Value {
        let depth: Vec<u8> = (0..SW * SH).flat_map(|_| 1500u16.to_le_bytes()).collect();
        json!({
            "device": PUSHED_BASE, "seq": seq, "width": SW, "height": SH,
            "fx": 211.0, "fy": 211.0, "cx": 128.0, "cy": 96.0,
            "depth_b64": base64::engine::general_purpose::STANDARD.encode(depth),
        })
    }

    #[test]
    fn bad_frames_are_refused() {
        assert!(parse_push(&params(1)).is_ok());
        let mut p = params(1); p["width"] = json!(255);
        assert!(parse_push(&p).unwrap_err().contains("bytes"));
        let mut p = params(1); p["width"] = json!(4096);
        assert!(parse_push(&p).is_err());
        let mut p = params(1); p["fx"] = json!(0.0);
        assert!(parse_push(&p).is_err());
        let mut p = params(1); p["cx"] = json!(f64::NAN);
        assert!(parse_push(&p).is_err());
        let mut p = params(1); p["rotate"] = json!(90);
        assert!(parse_push(&p).is_err());
        let mut p = params(1); p["depth_b64"] = json!("not base64!");
        assert!(parse_push(&p).is_err());
        let mut p = params(1);
        p["color_b64"] = json!(base64::engine::general_purpose::STANDARD.encode(vec![0u8; 10]));
        p["color_width"] = json!(320); p["color_height"] = json!(240);
        assert!(parse_push(&p).unwrap_err().contains("color"));
        p["color_b64"] = json!(base64::engine::general_purpose::STANDARD.encode(vec![0u8; 320 * 240 * 3 / 2]));
        assert!(parse_push(&p).unwrap().1.is_some());
    }

    #[test]
    fn late_frames_are_dropped_and_a_new_stream_starts_over() {
        let mut input = PushedInput::default();
        let take = |input: &mut PushedInput, seq| { let (f, c) = parse_push(&params(seq)).unwrap(); input.push("a", "iPhone", f, c) };
        assert!(take(&mut input, 5));
        assert!(!take(&mut input, 4), "older than one already taken");
        assert!(take(&mut input, 6));
        assert_eq!((input.late, input.skipped), (1, 1));
        let (f, c) = parse_push(&params(0)).unwrap();
        assert!(input.push("b", "", f, c), "a new stream numbers from 0");
        assert_eq!(input.label, "iPhone");
        let mut depth = vec![0u16; W * H];
        let mut rgb = vec![0u8; W * H * 3];
        assert_eq!(input.take(&mut depth, &mut rgb), Some(0));
        assert_eq!(depth[240 * W + 320], 1500);
        assert_eq!(input.take(&mut depth, &mut rgb), None, "nothing new");
        assert_eq!(input.state()["status"], "streaming");
    }
}
