//! Opt-in GPU time of each pass the core draws.
//!
//! `GA_CORE_PASS_TIMING=1` (and a GPU with timestamp queries) puts a begin
//! and end timestamp on each instrumented pass. The frame's timestamps are
//! resolved in its last encoder and read back without waiting; while one
//! readback is in flight, frames are not timed. The status then carries
//! `gpu_pass_timing`: per pass name, the average GPU milliseconds and how
//! many times timed frames ran it (running totals), plus the timed frames' total pass time.
//! Off (the default) only Light Bounce's passes (`radiance-*`) are timed,
//! for the GPU ms its panel shows (`radiance_ms`); other `slot`s are one
//! flag check and record nothing.

use serde::Serialize;
use std::{
    cell::RefCell,
    collections::HashMap,
    sync::mpsc::{self, Receiver},
    sync::OnceLock,
};

const CAPACITY: u32 = 1024;

struct Timer {
    query_set: wgpu::QuerySet,
    resolve: wgpu::Buffer,
    readback: wgpu::Buffer,
    period_ns: f64,
    /// Recording this frame (no readback pending at its start).
    active: bool,
    next: u32,
    labels: Vec<String>,
    pending: Option<(Vec<String>, Receiver<Result<(), wgpu::BufferAsyncError>>)>,
    stats: HashMap<String, (f64, u64)>,
    frames: u64,
    total_ms: f64,
    /// Smoothed GPU ms of a timed frame's `radiance-*` passes.
    radiance_ms: Option<f64>,
    /// Frames since a `radiance-*` pass last asked for a slot.
    radiance_idle: u32,
    /// The last timed frame's passes in order: label, begin and end ms
    /// from the frame's first stamp (benches attribute by end stamps; on a
    /// tiled GPU a begin stamp can include waits for earlier passes).
    last: Vec<(String, f64, f64)>,
}

/// Passes timed even with timing off: Light Bounce's readout.
fn always_timed(label: &str) -> bool {
    label.starts_with("radiance-")
}

static ENABLED: OnceLock<bool> = OnceLock::new();

fn enabled() -> bool {
    *ENABLED.get_or_init(|| std::env::var("GA_CORE_PASS_TIMING").is_ok_and(|v| v == "1"))
}

thread_local! {
    static TIMER: RefCell<Option<Timer>> = const { RefCell::new(None) };
}

/// Set up once the device exists (only when switched on and supported).
pub fn init(device: &wgpu::Device, queue: &wgpu::Queue) {
    if !device.features().contains(wgpu::Features::TIMESTAMP_QUERY) {
        return;
    }
    let bytes = u64::from(CAPACITY) * 8;
    let timer = Timer {
        query_set: device.create_query_set(&wgpu::QuerySetDescriptor {
            label: Some("Ghost Pass Timing Queries"),
            ty: wgpu::QueryType::Timestamp,
            count: CAPACITY,
        }),
        resolve: device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Ghost Pass Timing Resolve"),
            size: bytes,
            usage: wgpu::BufferUsages::QUERY_RESOLVE | wgpu::BufferUsages::COPY_SRC,
            mapped_at_creation: false,
        }),
        readback: device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Ghost Pass Timing Readback"),
            size: bytes,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        }),
        period_ns: queue.get_timestamp_period() as f64,
        active: false,
        next: 0,
        labels: Vec::new(),
        pending: None,
        stats: HashMap::new(),
        frames: 0,
        total_ms: 0.0,
        radiance_ms: None,
        radiance_idle: 0,
        last: Vec::new(),
    };
    TIMER.with(|cell| *cell.borrow_mut() = Some(timer));
}

/// Start a frame: collect a finished readback, and time this frame when none
/// is pending and the GPU is idle (`gpu_idle`: no earlier frame still on it,
/// whose work would otherwise be counted in this frame's passes).
pub fn begin_frame(gpu_idle: bool) {
    TIMER.with(|cell| {
        let mut guard = cell.borrow_mut();
        let Some(timer) = guard.as_mut() else { return };
        if let Some((labels, rx)) = timer.pending.take() {
            match rx.try_recv() {
                Ok(Ok(())) => {
                    if let Ok(data) = timer.readback.slice(..).get_mapped_range() {
                        let stamps: Vec<u64> = data
                            .chunks_exact(8)
                            .take(labels.len() * 2)
                            .map(|chunk| u64::from_le_bytes(chunk.try_into().unwrap()))
                            .collect();
                        let origin = stamps.iter().copied().filter(|s| *s > 0).min().unwrap_or(0);
                        let at = |s: u64| s.saturating_sub(origin) as f64 * timer.period_ns / 1.0e6;
                        timer.last = labels.iter().enumerate().map(|(i, l)| (l.clone(), at(stamps[i * 2]), at(stamps[i * 2 + 1]))).collect();
                        let mut frame_ms = 0.0;
                        let mut forge_ms = 0.0;
                        let mut radiance = 0.0;
                        // Light Bounce: from the fence's end (its inputs are
                        // ready) to the composite's end. Summing its passes
                        // would count the waits in their begin stamps.
                        let end_of = |name: &str| labels.iter().rposition(|l| l == name).map(|i| stamps[i * 2 + 1]);
                        let span = match (end_of("radiance-fence"), end_of("radiance-composite")) {
                            (Some(start), Some(end)) if end > start => Some((end - start) as f64 * timer.period_ns / 1.0e6),
                            _ => None,
                        };
                        for (index, label) in labels.iter().enumerate() {
                            let (start, end) = (stamps[index * 2], stamps[index * 2 + 1]);
                            if end <= start {
                                continue;
                            }
                            let ms = (end - start) as f64 * timer.period_ns / 1.0e6;
                            // The inclusive layer span overlaps its individual passes.
                            if label != "forge-layer" {
                                frame_ms += ms;
                            } else {
                                forge_ms += ms;
                            }
                            if always_timed(label) {
                                radiance += ms;
                            }
                            let entry = timer.stats.entry(label.clone()).or_default();
                            entry.0 += ms;
                            entry.1 += 1;
                        }
                        if forge_ms > 0. {
                            CADENCE.with_borrow_mut(|c| {
                                if c.last_forge.is_some_and(|t| t.elapsed().as_secs_f64() >= 2.) {
                                    c.forge.0.clear();
                                }
                                c.forge.add(forge_ms);
                                c.last_forge = Some(std::time::Instant::now());
                            });
                        }
                        timer.frames += 1;
                        timer.total_ms += frame_ms;
                        let radiance = span.unwrap_or(radiance);
                        if radiance > 0.0 {
                            timer.radiance_ms = Some(timer.radiance_ms.map_or(radiance, |old| old * 0.8 + radiance * 0.2));
                        }
                    }
                    timer.readback.unmap();
                }
                Ok(Err(_)) => timer.readback.unmap(),
                Err(mpsc::TryRecvError::Empty) => {
                    timer.pending = Some((labels, rx));
                }
                Err(mpsc::TryRecvError::Disconnected) => {}
            }
        }
        timer.radiance_idle = timer.radiance_idle.saturating_add(1);
        timer.active = gpu_idle && timer.pending.is_none();
        timer.next = 0;
        timer.labels.clear();
    });
}

/// Timestamp indices for one pass named `label`: (query set, begin index).
pub fn slot(label: &str) -> Option<(wgpu::QuerySet, u32)> {
    if !enabled() && !always_timed(label) {
        return None;
    }
    TIMER.with(|cell| {
        let mut guard = cell.borrow_mut();
        let timer = guard.as_mut()?;
        if always_timed(label) {
            timer.radiance_idle = 0;
        }
        if !timer.active || timer.next + 2 > CAPACITY {
            return None;
        }
        let index = timer.next;
        timer.next += 2;
        timer.labels.push(label.to_string());
        Some((timer.query_set.clone(), index))
    })
}

pub fn render_writes(slot: &Option<(wgpu::QuerySet, u32)>) -> Option<wgpu::RenderPassTimestampWrites<'_>> {
    slot.as_ref().map(|(set, index)| wgpu::RenderPassTimestampWrites {
        query_set: set,
        beginning_of_pass_write_index: Some(*index),
        end_of_pass_write_index: Some(index + 1),
    })
}

pub fn compute_writes(slot: &Option<(wgpu::QuerySet, u32)>) -> Option<wgpu::ComputePassTimestampWrites<'_>> {
    slot.as_ref().map(|(set, index)| wgpu::ComputePassTimestampWrites {
        query_set: set,
        beginning_of_pass_write_index: Some(*index),
        end_of_pass_write_index: Some(index + 1),
    })
}

/// This frame is being timed and has timed a pass.
pub fn recording() -> bool {
    TIMER.with(|cell| cell.borrow().as_ref().is_some_and(|timer| timer.active && timer.next > 0))
}

/// In the frame's last encoder: copy this frame's timestamps out. Passes
/// after this are not timed.
pub fn resolve(encoder: &mut wgpu::CommandEncoder) {
    TIMER.with(|cell| {
        let mut guard = cell.borrow_mut();
        let Some(timer) = guard.as_mut() else { return };
        if !timer.active || timer.next == 0 {
            timer.active = false;
            return;
        }
        encoder.resolve_query_set(&timer.query_set, 0..timer.next, &timer.resolve, 0);
        encoder.copy_buffer_to_buffer(&timer.resolve, 0, &timer.readback, 0, u64::from(timer.next) * 8);
    });
}

/// After the frame's last submit: start reading its timestamps back.
pub fn after_submit() {
    TIMER.with(|cell| {
        let mut guard = cell.borrow_mut();
        let Some(timer) = guard.as_mut() else { return };
        if !timer.active || timer.next == 0 {
            timer.active = false;
            return;
        }
        timer.active = false;
        let (tx, rx) = mpsc::channel();
        timer.readback.slice(..).map_async(wgpu::MapMode::Read, move |result| {
            let _ = tx.send(result);
        });
        timer.pending = Some((std::mem::take(&mut timer.labels), rx));
    });
}

/// Running totals since start, per pass name: [sum of GPU ms, times run].
/// Diff two reads for a window.
#[derive(Clone, Debug, Serialize)]
pub struct PassTimingReport {
    pub frames: u64,
    pub total_ms: f64,
    pub passes: HashMap<String, (f64, u64)>,
}

/// Drop this thread's timer (tests: before the thread's locals are torn
/// down, which wgpu objects cannot outlive).
#[cfg(test)]
pub fn shutdown() {
    TIMER.with(|cell| cell.borrow_mut().take());
}

pub fn report() -> Option<PassTimingReport> {
    if !enabled() {
        return None;
    }
    TIMER.with(|cell| {
        let guard = cell.borrow();
        let timer = guard.as_ref()?;
        Some(PassTimingReport { frames: timer.frames, total_ms: timer.total_ms, passes: timer.stats.clone() })
    })
}

/// The last timed frame's passes in order (label, begin ms, end ms).
#[cfg(test)]
pub fn last_frame() -> Vec<(String, f64, f64)> {
    TIMER.with(|cell| cell.borrow().as_ref().map_or_else(Vec::new, |timer| timer.last.clone()))
}

/// Smoothed GPU ms of Light Bounce's passes in recent timed frames.
pub fn radiance_ms() -> Option<f64> {
    TIMER.with(|cell| {
        let guard = cell.borrow();
        let timer = guard.as_ref()?;
        if timer.radiance_idle > 120 { None } else { timer.radiance_ms }
    })
}

// Frame starts include pacing and scheduler stalls, even when GPU queries
// are unavailable or the queue is too busy for an unbiased timestamp.
const WINDOW: usize = 300;
#[derive(Default)]
struct Window(std::collections::VecDeque<f64>);

#[derive(Clone, Debug, Serialize)]
pub struct Distribution {
    count: usize,
    p50: f64,
    p95: f64,
    p99: f64,
    over: usize,
}

impl Window {
    fn add(&mut self, ms: f64) {
        if self.0.len() == WINDOW { self.0.pop_front(); }
        self.0.push_back(ms);
    }

    fn summary(&self, limit: f64) -> Option<Distribution> {
        let count = self.0.len();
        if count == 0 { return None; }
        let mut sorted: Vec<_> = self.0.iter().copied().collect();
        sorted.sort_unstable_by(f64::total_cmp);
        let p = |rank: usize| sorted[(rank * count).div_ceil(100) - 1];
        Some(Distribution {
            count, p50: p(50), p95: p(95), p99: p(99),
            over: sorted.iter().filter(|&&ms| ms > limit).count(),
        })
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct ForgeTelemetry {
    pub render_width: u32,
    pub render_height: u32,
    pub output_width: u32,
    pub output_height: u32,
    pub glass_tier: String,
    pub glass_auto: bool,
    pub memory_mb: f32,
}

#[derive(Default)]
struct Cadence {
    last: Option<std::time::Instant>,
    target: u32,
    wall: Window,
    forge: Window,
    last_forge: Option<std::time::Instant>,
    telemetry: Option<(ForgeTelemetry, std::time::Instant)>,
}

thread_local! {
    static CADENCE: RefCell<Cadence> = RefCell::new(Cadence::default());
}

pub fn record_forge_telemetry(telemetry: ForgeTelemetry) {
    CADENCE.with_borrow_mut(|c| {
        c.telemetry = Some((telemetry, std::time::Instant::now()));
    });
}

pub fn frame_start(target: u32) {
    CADENCE.with_borrow_mut(|c| {
        let now = std::time::Instant::now();
        if c.target != target {
            *c = Cadence { target, ..Default::default() };
        }
        if let Some(last) = c.last.replace(now) {
            c.wall.add(now.duration_since(last).as_secs_f64() * 1000.);
        }
    });
}

#[derive(Clone, Debug, Serialize)]
pub struct FrameProfile {
    target: u32,
    wall: Option<Distribution>,
    forge: Option<Distribution>,
    telemetry: Option<ForgeTelemetry>,
}

pub fn profile() -> FrameProfile {
    CADENCE.with_borrow(|c| {
        let budget = 1000. / c.target.max(1) as f64;
        FrameProfile {
            target: c.target,
            wall: c.wall.summary(budget),
            forge: c.last_forge.filter(|t| t.elapsed().as_secs_f64() < 2.).and_then(|_| c.forge.summary(budget)),
            telemetry: c.telemetry.as_ref().filter(|(_, t)| t.elapsed().as_secs_f64() < 2.).map(|(v, _)| v.clone()),
        }
    })
}

#[test]
fn rolling_frame_distribution() {
    let mut w = Window::default();
    assert!(w.summary(10.).is_none());
    w.add(9000.);
    for n in (1..=300).rev() { w.add(n as f64); }
    let d = w.summary(295.).unwrap();
    assert_eq!((d.count, d.p50, d.p95, d.p99, d.over), (300, 150., 285., 297., 5));
}

#[test]
fn changing_frame_rate_clears_old_intervals() {
    frame_start(60);
    frame_start(60);
    assert_eq!(profile().wall.unwrap().count, 1);
    frame_start(30);
    assert!(profile().wall.is_none());
}
