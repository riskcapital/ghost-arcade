//! Native clip audio: bounded decode cache, off-thread mixing, nonblocking output.
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use serde_json::{json, Value};
use std::{collections::HashMap, fs::{File, OpenOptions}, io::{Read, Seek, SeekFrom, Write},
    path::PathBuf, process::{Child, Command, Stdio}, sync::{Arc, Mutex, OnceLock, atomic::{AtomicBool, AtomicU8, AtomicU32, AtomicU64, AtomicUsize, Ordering}},
    thread, time::{Duration, Instant}};
use crate::audio_priority::{self, MixerPriority};
const RATE: f64 = 48_000.0;
const CACHE_BUDGET: u64 = 2 * 1024 * 1024 * 1024;
const FILE_BUDGET: u64 = 512 * 1024 * 1024;
/// Mix ring capacity in f32 slots: 32768 stereo frames, 680 ms at 48 kHz, 170 ms at 192 kHz.
const RING: usize = 1 << 16;
/// The mixer renders this many frames at a time.
const BLOCK: usize = 128;
/// Time from mixing a frame to hearing it: the frames waiting in the ring
/// plus the device's own output latency. The mixer runs this far ahead so a
/// stall of the mixer thread (other programs keeping every core busy) is
/// ridden out instead of heard as a gap. The picture stays in step at any
/// value: each block is mixed for the moment it will be heard. What it costs
/// is how soon a change (pause, gain, a new clip) reaches the speakers.
/// With the OS's audio class the mixer is not starved and 40 ms is ample;
/// without it (refused, or switched off) it has to ride out scheduler stalls
/// itself, and needed 80 ms under full load on every core.
/// `GA_CLIP_AUDIO_LOOKAHEAD_MS` sets it (10 to 250 ms).
pub const LOOKAHEAD_MS_REALTIME: f64 = 40.0;
pub const LOOKAHEAD_MS_ORDINARY: f64 = 80.0;
pub fn lookahead_setting(value: Option<&str>) -> Option<f64> {
    value.and_then(|value| value.trim().parse::<f64>().ok()).filter(|value| value.is_finite()).map(|value| value.clamp(10.0, 250.0))
}
pub fn lookahead_ms(setting: Option<f64>, priority: MixerPriority) -> f64 {
    setting.unwrap_or(if priority == MixerPriority::Realtime { LOOKAHEAD_MS_REALTIME } else { LOOKAHEAD_MS_ORDINARY })
}
/// Stereo frames the mixer keeps queued: the lookahead less what the device
/// already holds, at least two device buffers and a block, at most what the ring holds.
pub fn ring_target_frames(lookahead_ms: f64, rate: f64, device_latency_ns: u64, callback_frames: usize) -> usize {
    let total = (lookahead_ms / 1000.0 * rate).round().max(0.0) as usize;
    let device = (device_latency_ns as f64 / 1e9 * rate).round() as usize;
    total.saturating_sub(device).max(callback_frames.max(1).min(4096) * 2 + BLOCK).min(RING / 2 - BLOCK)
}
/// Recording tap capacity in f32 slots: 262144 stereo frames, about 5.4 s at 48 kHz.
const TAP_RING: usize = 1 << 19;
const TAP_MAGIC: &[u8; 4] = b"GATP";
/// Analysis scope: the last 16384 mono frames the device received (~340 ms
/// at 48 kHz). Always on while output runs; readers poll it by frame index.
const SCOPE_RING: usize = 1 << 14;

/// Single-producer (mixer) single-consumer (device callback) stereo ring.
/// The consumer wakes the producer after each buffer it takes.
pub struct Ring { data: Vec<AtomicU32>, read: AtomicUsize, write: AtomicUsize, waker: OnceLock<thread::Thread> }
impl Ring {
    fn new() -> Self { Self { data: (0..RING).map(|_| AtomicU32::new(0)).collect(), read: AtomicUsize::new(0), write: AtomicUsize::new(0), waker: OnceLock::new() } }
    fn len(&self) -> usize { self.write.load(Ordering::Acquire).wrapping_sub(self.read.load(Ordering::Acquire)) }
    fn frames(&self) -> usize { self.len() / 2 }
    /// Lock-free: one atomic swap, and a wake call only when the mixer is parked.
    fn wake(&self) { if let Some(mixer) = self.waker.get() { mixer.unpark(); } }
    fn push(&self, left: f32, right: f32) {
        let w = self.write.load(Ordering::Relaxed);
        self.data[w % RING].store(left.to_bits(), Ordering::Relaxed);
        self.data[(w + 1) % RING].store(right.to_bits(), Ordering::Relaxed);
        self.write.store(w.wrapping_add(2), Ordering::Release);
    }
    fn pop(&self) -> Option<(f32, f32)> {
        let r = self.read.load(Ordering::Relaxed);
        if self.write.load(Ordering::Acquire).wrapping_sub(r) < 2 { return None; }
        let pair = (f32::from_bits(self.data[r % RING].load(Ordering::Relaxed)), f32::from_bits(self.data[(r + 1) % RING].load(Ordering::Relaxed)));
        self.read.store(r.wrapping_add(2), Ordering::Release); Some(pair)
    }
}
/// Post-mix, pre-device stereo tap for recordings. The output callback
/// mirrors every frame it hands the device; a full ring counts the frame as
/// dropped instead of blocking. One producer (the callback), one consumer.
/// It also feeds the always-on mono analysis scope the app's audio analyser
/// follows when no live input is running.
pub struct Tap {
    data: Vec<AtomicU32>, read: AtomicUsize, write: AtomicUsize,
    enabled: AtomicBool, dropped: AtomicU64, pushed: AtomicU64, rate: AtomicU32,
    scope: Vec<AtomicU32>, scope_write: AtomicU64, scope_rate: AtomicU32,
}
impl Tap {
    pub fn new() -> Self {
        Self { data: (0..TAP_RING).map(|_| AtomicU32::new(0)).collect(), read: AtomicUsize::new(0), write: AtomicUsize::new(0),
            enabled: AtomicBool::new(false), dropped: AtomicU64::new(0), pushed: AtomicU64::new(0), rate: AtomicU32::new(48000),
            scope: (0..SCOPE_RING).map(|_| AtomicU32::new(0)).collect(), scope_write: AtomicU64::new(0), scope_rate: AtomicU32::new(48000) }
    }
    /// One producer (the device callback). Never blocks; old frames are overwritten.
    pub fn scope_push(&self, mono: f32, device_rate: u32) {
        let w = self.scope_write.load(Ordering::Relaxed);
        self.scope[(w % SCOPE_RING as u64) as usize].store(mono.to_bits(), Ordering::Relaxed);
        if self.scope_rate.load(Ordering::Relaxed) != device_rate { self.scope_rate.store(device_rate, Ordering::Relaxed); }
        self.scope_write.store(w.wrapping_add(1), Ordering::Release);
    }
    /// Frames written since `since` (at most `max_frames`, newest kept): the
    /// index of the first returned frame, the next index to ask for, and the
    /// samples. A reader that fell more than the ring behind skips ahead.
    pub fn scope_read(&self, since: u64, max_frames: usize) -> (u64, u64, u32, Vec<f32>) {
        let end = self.scope_write.load(Ordering::Acquire);
        let keep = max_frames.min(SCOPE_RING - 1024) as u64;
        let start = since.min(end).max(end.saturating_sub(keep));
        let samples = (start..end).map(|i| f32::from_bits(self.scope[(i % SCOPE_RING as u64) as usize].load(Ordering::Relaxed))).collect();
        (start, end, self.scope_rate.load(Ordering::Relaxed), samples)
    }
    pub fn rate(&self) -> u32 { self.rate.load(Ordering::Acquire) }
    pub fn pushed(&self) -> u64 { self.pushed.load(Ordering::Relaxed) }
    pub fn dropped(&self) -> u64 { self.dropped.load(Ordering::Relaxed) }
    pub fn arm(&self, rate: u32) {
        while self.pop().is_some() {}
        self.dropped.store(0, Ordering::Relaxed); self.pushed.store(0, Ordering::Relaxed);
        self.rate.store(rate, Ordering::Release); self.enabled.store(true, Ordering::Release);
    }
    pub fn disarm(&self) { self.enabled.store(false, Ordering::Release); }
    pub fn push(&self, left: f32, right: f32) {
        if !self.enabled.load(Ordering::Relaxed) { return; }
        let w = self.write.load(Ordering::Relaxed);
        if w.wrapping_sub(self.read.load(Ordering::Acquire)) + 2 > TAP_RING { self.dropped.fetch_add(1, Ordering::Relaxed); return; }
        self.data[w % TAP_RING].store(left.to_bits(), Ordering::Relaxed);
        self.data[(w + 1) % TAP_RING].store(right.to_bits(), Ordering::Relaxed);
        self.write.store(w.wrapping_add(2), Ordering::Release);
        self.pushed.fetch_add(1, Ordering::Relaxed);
    }
    pub fn pop(&self) -> Option<(f32, f32)> {
        let r = self.read.load(Ordering::Relaxed);
        if self.write.load(Ordering::Acquire).wrapping_sub(r) < 2 { return None; }
        let pair = (f32::from_bits(self.data[r % TAP_RING].load(Ordering::Relaxed)), f32::from_bits(self.data[(r + 1) % TAP_RING].load(Ordering::Relaxed)));
        self.read.store(r.wrapping_add(2), Ordering::Release); Some(pair)
    }
}
/// Linear resampler used only when the device rate differs from the rate the
/// tap was armed with (an output device change during a recording).
#[derive(Default)]
pub struct TapResampler { phase: f64, prev: Option<(f32, f32)> }
impl TapResampler {
    pub fn push(&mut self, tap: &Tap, device_rate: u32, left: f32, right: f32) {
        let tap_rate = tap.rate();
        if device_rate == tap_rate || tap_rate == 0 { self.prev = None; self.phase = 0.0; tap.push(left, right); return; }
        let Some(prev) = self.prev else { self.prev = Some((left, right)); return; };
        let step = device_rate as f64 / tap_rate as f64;
        while self.phase < 1.0 {
            let t = self.phase as f32;
            tap.push(prev.0 + (left - prev.0) * t, prev.1 + (right - prev.1) * t);
            self.phase += step;
        }
        self.phase -= 1.0; self.prev = Some((left, right));
    }
}
/// Frames the device played as silence because the ring was empty, and how
/// many device buffers that happened in (each one an audible gap).
#[derive(Default)]
pub struct Underflows { pub frames: AtomicU64, pub events: AtomicU64 }
/// One device callback: the ring feeds the device buffer and the tap mirrors
/// exactly the clamped stereo frames the device receives. Returns block peaks.
pub fn render_output<S: cpal::Sample + cpal::FromSample<f32>>(output: &mut [S], channels: usize, ring: &Ring, tap: &Tap,
    resampler: &mut TapResampler, device_rate: u32, underflows: &Underflows) -> [f32; 2] {
    let mut peaks = [0.0_f32; 2];
    let mut missing = 0_u64;
    for frame in output.chunks_mut(channels) {
        let (left, right) = ring.pop().unwrap_or_else(|| { missing += 1; (0.0, 0.0) });
        peaks[0] = peaks[0].max(left.abs()); peaks[1] = peaks[1].max(right.abs());
        let (left, right) = (left.clamp(-1.0, 1.0), right.clamp(-1.0, 1.0));
        let (left, right) = if channels == 1 { ((left + right) * 0.5, (left + right) * 0.5) } else { (left, right) };
        for (channel, value) in frame.iter_mut().enumerate() {
            let sample = if channel == 0 { left } else if channel == 1 { right } else { 0.0 };
            *value = S::from_sample_(sample);
        }
        resampler.push(tap, device_rate, left, right);
        tap.scope_push((left + right) * 0.5, device_rate);
    }
    if missing > 0 { underflows.frames.fetch_add(missing, Ordering::Relaxed); underflows.events.fetch_add(1, Ordering::Relaxed); }
    ring.wake();
    peaks
}
fn write_tap_chunk(stream: &mut std::net::TcpStream, rate: u32, frame_index: u64, dropped: u64, samples: &[f32]) -> std::io::Result<()> {
    let mut bytes = Vec::with_capacity(32 + samples.len() * 4);
    bytes.extend_from_slice(TAP_MAGIC);
    bytes.extend_from_slice(&rate.to_le_bytes());
    bytes.extend_from_slice(&((samples.len() / 2) as u32).to_le_bytes());
    bytes.extend_from_slice(&0_u32.to_le_bytes());
    bytes.extend_from_slice(&frame_index.to_le_bytes());
    bytes.extend_from_slice(&dropped.to_le_bytes());
    for sample in samples { bytes.extend_from_slice(&sample.to_le_bytes()); }
    stream.write_all(&bytes)
}
struct TapSession { stop: Arc<AtomicBool>, worker: Option<thread::JoinHandle<(u64, String)>>, started_unix_ms: u64, rate: u32 }

/// Equal-power fade of one clip voice across a picture transition. The angle
/// is the state, so an interrupted fade continues from its current level.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum FadeRole { In, Out }
pub fn fade_target(role: FadeRole) -> f64 { match role { FadeRole::In => std::f64::consts::FRAC_PI_2, FadeRole::Out => 0.0 } }
/// Angle for a voice first seen while its transition is already at picture progress `progress` (0..1).
pub fn fade_start(role: FadeRole, progress: Option<f64>) -> f64 {
    let p = progress.unwrap_or(0.0).clamp(0.0, 1.0);
    (match role { FadeRole::In => p, FadeRole::Out => 1.0 - p }) * std::f64::consts::FRAC_PI_2
}
pub fn advance_fade(theta: f64, role: FadeRole, duration: f64, running: bool, dt: f64) -> f64 {
    let target = fade_target(role);
    if !duration.is_finite() || duration <= 0.0 { return target; }
    if !running || !dt.is_finite() || dt <= 0.0 { return theta.clamp(0.0, std::f64::consts::FRAC_PI_2); }
    let step = dt * std::f64::consts::FRAC_PI_2 / duration;
    if theta < target { (theta + step).min(target) } else { (theta - step).max(target) }
}
pub fn fade_level(theta: f64) -> f32 { theta.clamp(0.0, std::f64::consts::FRAC_PI_2).sin() as f32 }

struct Asset {
    path: PathBuf, frames: AtomicU64, bytes: AtomicU64, done: AtomicBool,
    cancelled: AtomicBool, error: Mutex<String>, child: Mutex<Option<Child>>, budget: Arc<AtomicU64>,
}
impl Drop for Asset {
    fn drop(&mut self) {
        if let Ok(child) = self.child.get_mut() { if let Some(child) = child.as_mut() { let _ = child.kill(); let _ = child.wait(); } }
        let _ = std::fs::remove_file(&self.path);
        self.budget.fetch_sub(self.bytes.load(Ordering::Relaxed), Ordering::AcqRel);
    }
}
impl Asset {
    fn cancel(&self) { self.cancelled.store(true, Ordering::Release); if let Ok(mut child) = self.child.lock() { if let Some(child) = child.as_mut() { let _ = child.kill(); } } }
}
#[derive(Clone)]
pub struct Voice {
    pub id: String, pub uri: String, pub time: f64, pub rate: f64,
    pub lo: f64, pub hi: f64, pub looping: bool, pub bounce: bool,
    pub gain: f32, pub pan: f32, pub playing: bool,
}
#[derive(Clone)]
struct MixVoice { voice: Voice, asset: Arc<Asset>, stream: Arc<VoiceStream> }
/// What the mixer plays: published whole by the control thread, picked up by
/// the mixer without ever waiting for a lock.
struct MixState { voices: Vec<MixVoice>, at: Instant }
fn empty_mix() -> Arc<MixState> { Arc::new(MixState { voices: Vec::new(), at: Instant::now() }) }

/// Frames per prefetched chunk: 16 KiB of stereo f32.
const CHUNK: u64 = 2048;
/// Chunks resident per voice: 32768 frames, 680 ms at 48 kHz.
const SLOTS: usize = 16;
/// How far ahead of a voice's read position the prefetcher keeps audio
/// loaded, in wall-clock seconds. Covers the longest mixer lookahead, and
/// rides out the prefetch thread being descheduled for a while.
const PREFETCH_SECONDS: f64 = 0.5;
const EMPTY_CHUNK: u64 = u64::MAX;

/// One resident chunk. The prefetch thread is the only writer; the mixer
/// reads it lock-free and discards a read that raced a rewrite (seqlock).
struct Slot { seq: AtomicU64, chunk: AtomicU64, filled: AtomicU32, data: Box<[AtomicU32]> }
impl Slot {
    fn new() -> Self { Self { seq: AtomicU64::new(0), chunk: AtomicU64::new(EMPTY_CHUNK), filled: AtomicU32::new(0), data: (0..CHUNK as usize * 2).map(|_| AtomicU32::new(0)).collect() } }
    fn read(&self, chunk: u64, offset: usize) -> Option<[f32; 2]> {
        let before = self.seq.load(Ordering::Acquire);
        if before & 1 == 1 || self.chunk.load(Ordering::Relaxed) != chunk || offset as u32 >= self.filled.load(Ordering::Relaxed) { return None; }
        let pair = [f32::from_bits(self.data[offset * 2].load(Ordering::Relaxed)), f32::from_bits(self.data[offset * 2 + 1].load(Ordering::Relaxed))];
        std::sync::atomic::fence(Ordering::Acquire);
        (self.seq.load(Ordering::Relaxed) == before).then_some(pair)
    }
    /// Prefetch thread only. `bytes` is f32le stereo, `frames` frames of it.
    fn write(&self, chunk: u64, bytes: &[u8], frames: u32) {
        let seq = self.seq.load(Ordering::Relaxed);
        self.seq.store(seq.wrapping_add(1), Ordering::Relaxed);
        std::sync::atomic::fence(Ordering::Release);
        self.chunk.store(chunk, Ordering::Relaxed);
        for (cell, value) in self.data.iter().zip(bytes.chunks_exact(4)) { cell.store(u32::from_le_bytes(value.try_into().unwrap()), Ordering::Relaxed); }
        self.filled.store(frames, Ordering::Relaxed);
        self.seq.store(seq.wrapping_add(2), Ordering::Release);
    }
}
/// One voice's audio as the mixer sees it: chunks the prefetch thread loaded
/// from the decoded clip around the voice's read position, and the mixer's
/// own per-voice state. The mixer never touches the file: disk reads stall
/// for as long as the disk is busy, and the mixer runs in the audio class.
struct VoiceStream { slots: Box<[Slot]>, cursor: AtomicU64, gain: [AtomicU32; 2], hint: AtomicUsize }
impl VoiceStream {
    fn new(gain: (f32, f32), cursor: Option<f64>) -> Self {
        let stream = Self { slots: (0..SLOTS).map(|_| Slot::new()).collect(), cursor: AtomicU64::new(f64::NAN.to_bits()),
            gain: [AtomicU32::new(gain.0.to_bits()), AtomicU32::new(gain.1.to_bits())], hint: AtomicUsize::new(0) };
        stream.set_cursor(cursor); stream
    }
    fn cursor(&self) -> Option<f64> { Some(f64::from_bits(self.cursor.load(Ordering::Acquire))).filter(|c| c.is_finite()) }
    fn set_cursor(&self, cursor: Option<f64>) { self.cursor.store(cursor.unwrap_or(f64::NAN).to_bits(), Ordering::Release); }
    fn gain(&self) -> (f32, f32) { (f32::from_bits(self.gain[0].load(Ordering::Relaxed)), f32::from_bits(self.gain[1].load(Ordering::Relaxed))) }
    fn set_gain(&self, gain: (f32, f32)) { self.gain[0].store(gain.0.to_bits(), Ordering::Relaxed); self.gain[1].store(gain.1.to_bits(), Ordering::Relaxed); }
    /// Mixer side: never blocks. Audio the prefetcher has not loaded yet
    /// plays as silence for that voice instead of stalling the whole mix.
    fn sample(&self, asset: &Asset, frame: u64, hint: &mut usize) -> [f32; 2] {
        if frame >= asset.frames.load(Ordering::Acquire) { return [0.0; 2]; }
        let (chunk, offset) = (frame / CHUNK, (frame % CHUNK) as usize);
        if let Some(pair) = self.slots.get(*hint).and_then(|slot| slot.read(chunk, offset)) { return pair; }
        for (index, slot) in self.slots.iter().enumerate() {
            if let Some(pair) = slot.read(chunk, offset) { *hint = index; return pair; }
        }
        [0.0; 2]
    }
    /// Prefetch side: make `chunk` resident, evicting only chunks not in `wanted`.
    fn load(&self, chunk: u64, available: u64, wanted: &[u64], file: &mut File, bytes: &mut Vec<u8>) {
        let start = chunk * CHUNK;
        if start >= available { return; }
        let frames = (available - start).min(CHUNK) as u32;
        let resident = self.slots.iter().find(|slot| slot.chunk.load(Ordering::Relaxed) == chunk);
        if resident.is_some_and(|slot| slot.filled.load(Ordering::Relaxed) >= frames) { return; }
        // A partly decoded chunk is rewritten in place as the decode grows.
        let Some(slot) = resident.or_else(|| self.slots.iter().find(|slot| !wanted.contains(&slot.chunk.load(Ordering::Relaxed)))) else { return; };
        bytes.resize(frames as usize * 8, 0);
        if file.seek(SeekFrom::Start(start * 8)).is_err() || file.read_exact(bytes).is_err() { return; }
        slot.write(chunk, bytes, frames);
    }
}
/// The chunks a voice reads over the next PREFETCH_SECONDS from media
/// position `start` (unwrapped seconds), soonest first, at most SLOTS - 1 so a
/// free slot always remains. Follows loops, bounces and reverse playback.
fn wanted_chunks(start: f64, voice: &Voice, available: u64) -> Vec<u64> {
    let mut wanted = Vec::with_capacity(SLOTS);
    let step = (CHUNK / 2) as f64 / RATE;
    let span = PREFETCH_SECONDS * voice.rate.abs();
    let direction = if voice.rate < 0.0 { -1.0 } else { 1.0 };
    let mut offset = 0.0;
    while offset <= span + step && wanted.len() < SLOTS - 1 {
        if let Some(time) = transport_time(start + offset * direction, voice.lo, voice.hi, voice.looping, voice.bounce) {
            let frame = (time.max(0.0) * RATE).floor() as u64;
            // The interpolation neighbour can sit in the next chunk.
            for chunk in [frame / CHUNK, (frame + 1) / CHUNK] {
                if chunk * CHUNK < available && !wanted.contains(&chunk) && wanted.len() < SLOTS - 1 { wanted.push(chunk); }
            }
        }
        if span == 0.0 { break; }
        offset += step;
    }
    wanted
}
/// One prefetch pass over the voices: load what each will read next.
/// `age` is how old the voices' times are, for voices the mixer has no
/// read position for yet.
fn prefetch(voices: &[MixVoice], age: f64, files: &mut HashMap<PathBuf, File>, bytes: &mut Vec<u8>) {
    files.retain(|path, _| voices.iter().any(|v| v.asset.path == *path));
    let mut plans = Vec::with_capacity(voices.len());
    for entry in voices {
        let available = entry.asset.frames.load(Ordering::Acquire);
        if available == 0 { continue; }
        if !files.contains_key(&entry.asset.path) {
            let Ok(file) = File::open(&entry.asset.path) else { continue; };
            files.insert(entry.asset.path.clone(), file);
        }
        let start = entry.stream.cursor().unwrap_or(entry.voice.time + age * entry.voice.rate);
        plans.push((entry, available, wanted_chunks(start, &entry.voice, available)));
    }
    // What every voice reads next first, then the rest of each window: a
    // voice that just started is not kept waiting behind another's prefetch.
    for pass in 0..2 {
        for (entry, available, wanted) in &plans {
            let Some(file) = files.get_mut(&entry.asset.path) else { continue; };
            let range = if pass == 0 { &wanted[..wanted.len().min(2)] } else { &wanted[wanted.len().min(2)..] };
            for chunk in range { entry.stream.load(*chunk, *available, wanted, file, bytes); }
        }
    }
}
pub fn transport_time(time: f64, lo: f64, hi: f64, looping: bool, bounce: bool) -> Option<f64> {
    let span = hi - lo;
    if !time.is_finite() || span <= 0.0 { return None; }
    if bounce { let phase = (time - lo).rem_euclid(span * 2.0); Some(lo + if phase <= span { phase } else { 2.0 * span - phase }) }
    else if looping { Some(lo + (time - lo).rem_euclid(span)) }
    else if time >= lo && time < hi { Some(time) } else { None }
}
/// Continuous read position (unwrapped media seconds) for one voice at the
/// start of a mix block. The wall-clock target moves in steps of up to one
/// device buffer as the ring drains in bursts; reading at it directly put a
/// discontinuity at every refill. Advance by exactly the frames played and
/// slew toward the target by at most 0.5% speed; re-sync only on real jumps
/// (seek, retrigger, direction change). `period` is the loop/bounce cycle.
pub fn follow_cursor(cursor: Option<f64>, target: f64, advance: f64, period: Option<f64>) -> f64 {
    let Some(cursor) = cursor.filter(|c| c.is_finite()) else { return target; };
    let expected = cursor + advance;
    let mut error = target - expected;
    if let Some(period) = period.filter(|p| *p > 0.0) { error = (error + period / 2.0).rem_euclid(period) - period / 2.0; }
    if !error.is_finite() || error.abs() > 0.04 { return target; }
    let limit = advance.abs() * 0.005;
    expected + (error * 0.02).clamp(-limit, limit)
}
/// The mixer: per-voice state (smoothed gains, read cursors, resident audio)
/// lives in each voice's stream, so a block allocates nothing and reads no file.
#[derive(Default)]
struct Mixer;
impl Mixer {
    /// One block of the mix, for frames first heard `ahead` seconds from now;
    /// `age` is how old the voices' times are.
    fn block(&mut self, voices: &[MixVoice], age: f64, ahead: f64, rate: f64) -> [[f32; 2]; BLOCK] {
        let smoothing = (1.0 / (rate * 0.003)) as f32;
        let mut block = [[0.0_f32; 2]; BLOCK];
        // Mix each voice as a block: resolve its independent cursor and
        // gain once, not 128 times. Assets remain shared and bounded.
        for entry in voices {
            let (voice, stream) = (&entry.voice, &*entry.stream);
            let (left, right) = balance(voice.pan);
            let target = if voice.playing && age <= 0.5 { voice.gain } else { 0.0 };
            let mut gain = stream.gain();
            if target == 0.0 && gain.0.abs() + gain.1.abs() < 0.00001 { stream.set_cursor(None); continue; }
            let period = if voice.bounce { Some(2.0 * (voice.hi - voice.lo)) } else if voice.looping { Some(voice.hi - voice.lo) } else { None };
            let start = follow_cursor(stream.cursor(), voice.time + (age + ahead) * voice.rate, block.len() as f64 / rate * voice.rate, period);
            stream.set_cursor(Some(start));
            let mut hint = stream.hint.load(Ordering::Relaxed);
            for (frame, sum) in block.iter_mut().enumerate() {
                gain.0 += (target * left - gain.0) * smoothing;
                gain.1 += (target * right - gain.1) * smoothing;
                if gain.0.abs() + gain.1.abs() < 0.00001 { continue; }
                let Some(time) = transport_time(start + frame as f64 / rate * voice.rate, voice.lo, voice.hi, voice.looping, voice.bounce) else { continue; };
                let position = time.max(0.0) * RATE;
                let a = stream.sample(&entry.asset, position.floor() as u64, &mut hint);
                let next_time = transport_time(time + 1.0 / RATE, voice.lo, voice.hi, voice.looping, voice.bounce).unwrap_or(time);
                let b = stream.sample(&entry.asset, (next_time.max(0.0) * RATE).floor() as u64, &mut hint);
                let fraction = position.fract() as f32;
                sum[0] += (a[0] + (b[0] - a[0]) * fraction) * gain.0;
                sum[1] += (a[1] + (b[1] - a[1]) * fraction) * gain.1;
            }
            stream.set_gain(gain);
            stream.hint.store(hint, Ordering::Relaxed);
        }
        for sum in block.iter_mut() {
            // Linked stereo peak protection preserves balance when layers sum above unity.
            let peak = sum[0].abs().max(sum[1].abs()).max(1.0);
            *sum = [sum[0] / peak, sum[1] / peak];
        }
        block
    }
}
pub fn balance(pan: f32) -> (f32, f32) {
    // Stereo balance retains both channels at center; full pan attenuates the opposite channel.
    let p = pan.clamp(-1.0, 1.0); ((1.0 - p.max(0.0)).sqrt(), (1.0 + p.min(0.0)).sqrt())
}
fn decode(asset: Arc<Asset>, input: PathBuf) {
    let result = (|| -> Result<(), String> {
        if asset.cancelled.load(Ordering::Acquire) { return Ok(()); }
        let mut output = OpenOptions::new().write(true).create_new(true).open(&asset.path).map_err(|e| e.to_string())?;
        let binary = std::env::var("GA_FFMPEG_PATH").unwrap_or_else(|_| "ffmpeg".into());
        let mut child = Command::new(binary).args(["-nostdin", "-hide_banner", "-loglevel", "error", "-i"]).arg(input)
            .args(["-map", "0:a:0", "-vn", "-ac", "2", "-ar", "48000", "-f", "f32le", "pipe:1"])
            .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|e| e.to_string())?;
        let mut stdout = child.stdout.take().ok_or("Audio decoder stdout unavailable")?;
        *asset.child.lock().unwrap_or_else(|e| e.into_inner()) = Some(child);
        let mut bytes = [0_u8; 32768];
        loop {
            if asset.cancelled.load(Ordering::Acquire) { break; }
            let count = stdout.read(&mut bytes).map_err(|e| e.to_string())?;
            if count == 0 { break; }
            let n = count as u64;
            if asset.bytes.load(Ordering::Acquire) + n > FILE_BUDGET { return Err("Clip exceeds the 512 MiB decoded-audio cache limit".into()); }
            if asset.budget.fetch_update(Ordering::AcqRel, Ordering::Acquire, |used| (used + n <= CACHE_BUDGET).then_some(used + n)).is_err() { return Err("Decoded-audio cache budget exhausted (2 GiB)".into()); }
            asset.bytes.fetch_add(n, Ordering::AcqRel);
            output.write_all(&bytes[..count]).map_err(|e| e.to_string())?;
            asset.frames.store(asset.bytes.load(Ordering::Acquire) / 8, Ordering::Release);
        }
        if let Some(child) = asset.child.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
            if asset.cancelled.load(Ordering::Acquire) { let _ = child.kill(); }
            if !child.wait().map_err(|e| e.to_string())?.success() && !asset.cancelled.load(Ordering::Acquire) { return Err("No decodable audio track, or audio decoding failed".into()); }
        }
        Ok(())
    })();
    if let Err(error) = result { *asset.error.lock().unwrap_or_else(|e| e.into_inner()) = error; asset.cancel(); }
    asset.done.store(true, Ordering::Release);
}

pub struct ClipAudio {
    assets: HashMap<String, Arc<Asset>>, budget: Arc<AtomicU64>, serial: u64, directory: PathBuf,
    jobs: Option<std::sync::mpsc::SyncSender<(Arc<Asset>, PathBuf)>>,
    mix: Arc<Mutex<Arc<MixState>>>, mix_generation: Arc<AtomicU64>, retired_mix: Vec<Arc<MixState>>,
    prefetch_stop: Arc<AtomicBool>, prefetcher: Option<thread::JoinHandle<()>>,
    stop: Arc<AtomicBool>, ring: Arc<Ring>,
    stream: Option<cpal::Stream>, output_rate: u32, device: String,
    error: Arc<Mutex<String>>, underflows: Arc<Underflows>, callbacks: Arc<AtomicU64>,
    priority: Arc<AtomicU8>, lookahead_setting: Option<f64>,
    latency: Arc<AtomicU64>, peak_left: Arc<AtomicU32>, peak_right: Arc<AtomicU32>, callback_frames: Arc<AtomicUsize>, last_attempt: Option<Instant>, decoders: Vec<thread::JoinHandle<()>>, worker: Option<thread::JoinHandle<()>>,
    tap: Arc<Tap>, stream_active: Arc<AtomicBool>, tap_session: Option<TapSession>, null_output: Option<thread::JoinHandle<()>>,
}
impl ClipAudio {
    pub fn new() -> Self {
        let directory = std::env::temp_dir().join(format!("{TEMP_PREFIX}{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos()));
        let _ = std::fs::create_dir_all(&directory);
        mark_owned(&directory);
        let (tx, rx) = std::sync::mpsc::sync_channel::<(Arc<Asset>, PathBuf)>(64);
        let rx = Arc::new(Mutex::new(rx));
        let mut decoders = Vec::new();
        for _ in 0..2 { let rx = rx.clone(); decoders.push(thread::spawn(move || loop { let job = rx.lock().unwrap_or_else(|e| e.into_inner()).recv(); match job { Ok((asset, input)) => decode(asset, input), Err(_) => break } })); }
        let mix = Arc::new(Mutex::new(empty_mix()));
        let prefetch_stop = Arc::new(AtomicBool::new(false));
        // Disk reads for the mixer happen here, ahead of need, at ordinary
        // priority. Woken by every update and every mixer refill.
        let prefetcher = { let (mix, stop) = (mix.clone(), prefetch_stop.clone());
            thread::Builder::new().name("ghost-clip-audio-prefetch".into()).spawn(move || {
                let (mut files, mut bytes) = (HashMap::new(), Vec::new());
                while !stop.load(Ordering::Acquire) {
                    let state = mix.lock().unwrap_or_else(|e| e.into_inner()).clone();
                    prefetch(&state.voices, state.at.elapsed().as_secs_f64(), &mut files, &mut bytes);
                    drop(state);
                    thread::park_timeout(Duration::from_millis(4));
                }
            }).ok() };
        Self { assets: HashMap::new(), budget: Arc::new(AtomicU64::new(0)), serial: 0, directory, jobs: Some(tx),
            mix, mix_generation: Arc::new(AtomicU64::new(0)), retired_mix: Vec::new(), prefetch_stop, prefetcher,
            stop: Arc::new(AtomicBool::new(false)), ring: Arc::new(Ring::new()),
            stream: None, output_rate: 48000, device: "default".into(), error: Arc::new(Mutex::new(String::new())),
            underflows: Arc::new(Underflows::default()), callbacks: Arc::new(AtomicU64::new(0)),
            priority: Arc::new(AtomicU8::new(MixerPriority::Unknown as u8)), lookahead_setting: lookahead_setting(std::env::var("GA_CLIP_AUDIO_LOOKAHEAD_MS").ok().as_deref()), latency: Arc::new(AtomicU64::new(0)), peak_left: Arc::new(AtomicU32::new(0)), peak_right: Arc::new(AtomicU32::new(0)), callback_frames: Arc::new(AtomicUsize::new(256)), last_attempt: None, decoders, worker: None,
            tap: Arc::new(Tap::new()), stream_active: Arc::new(AtomicBool::new(false)), tap_session: None, null_output: None }
    }
    pub fn devices() -> Value {
        let host = cpal::default_host();
        let mut names = Vec::new();
        if let Ok(devices) = host.output_devices() { for device in devices { if let Ok(name) = device.name() { if !names.contains(&name) { names.push(name); } } } }
        json!(names)
    }
    pub fn select_output(&mut self, name: &str) -> Result<(), String> {
        self.stop_output(); self.device = name.to_string(); self.start_output()
    }
    fn start_output(&mut self) -> Result<(), String> {
        if self.stream.is_some() || self.null_output.is_some() { return Ok(()); }
        // Test hook: a paced software device with the exact callback path, so
        // tests can verify the mix and the recording tap without speakers.
        if std::env::var_os("GA_CLIP_AUDIO_NULL_OUTPUT").is_some_and(|v| v == "1") { return self.start_null_output(); }
        let host = cpal::default_host();
        let device = if self.device == "default" { host.default_output_device() }
            else { host.output_devices().ok().and_then(|mut devices| devices.find(|d| d.name().ok().as_deref() == Some(&self.device))) }.ok_or("Audio output device unavailable")?;
        self.last_attempt = Some(Instant::now());
        let config = device.default_output_config().map_err(|e| e.to_string())?;
        self.output_rate = config.sample_rate().0;
        let channels = config.channels() as usize;
        let mut stream_config = config.config();
        if let cpal::SupportedBufferSize::Range { min, max } = config.buffer_size() {
            stream_config.buffer_size = cpal::BufferSize::Fixed(256_u32.clamp(*min, *max));
        }
        let callback_frames = self.callback_frames.clone();
        let ring = self.ring.clone(); let underflows = self.underflows.clone(); let callbacks = self.callbacks.clone(); let latency = self.latency.clone();
        let error = self.error.clone(); let peak_left = self.peak_left.clone(); let peak_right = self.peak_right.clone();
        let tap = self.tap.clone(); let device_rate = self.output_rate;
        macro_rules! stream { ($sample:ty) => {{
            let mut resampler = TapResampler::default();
            device.build_output_stream(&stream_config, move |output: &mut [$sample], info: &cpal::OutputCallbackInfo| {
                callbacks.fetch_add(1, Ordering::Relaxed);
                callback_frames.store(output.len() / channels, Ordering::Relaxed);
                if let Some(delay) = info.timestamp().playback.duration_since(&info.timestamp().callback) { latency.store(delay.as_nanos().min(u64::MAX as u128) as u64, Ordering::Release); }
                let peaks = render_output(output, channels, &ring, &tap, &mut resampler, device_rate, &underflows);
                peak_left.store(peaks[0].to_bits(), Ordering::Relaxed); peak_right.store(peaks[1].to_bits(), Ordering::Relaxed);
            }, move |err| { if let Ok(mut value) = error.try_lock() { *value = err.to_string(); } }, None)
        }}; }
        let output = match config.sample_format() {
            cpal::SampleFormat::F32 => stream!(f32), cpal::SampleFormat::I16 => stream!(i16), cpal::SampleFormat::U16 => stream!(u16),
            // Interfaces that present 24 or 32 bit integer output (common on
            // Windows with a dedicated sound card) used to get no stream at all.
            cpal::SampleFormat::I32 => stream!(i32), cpal::SampleFormat::I24 => stream!(cpal::I24), cpal::SampleFormat::I8 => stream!(i8),
            cpal::SampleFormat::I64 => stream!(i64), cpal::SampleFormat::U8 => stream!(u8), cpal::SampleFormat::U32 => stream!(u32),
            cpal::SampleFormat::U64 => stream!(u64), cpal::SampleFormat::F64 => stream!(f64),
            format => return Err(format!("Unsupported audio output format: {format:?}")),
        }.map_err(|e| e.to_string())?;
        self.spawn_mixer();
        if let Err(error) = output.play() { self.stop_output(); return Err(error.to_string()); } self.stream = Some(output); *self.error.lock().unwrap_or_else(|e| e.into_inner()) = String::new();
        self.stream_active.store(true, Ordering::Release); Ok(())
    }
    fn start_null_output(&mut self) -> Result<(), String> {
        self.last_attempt = Some(Instant::now());
        self.output_rate = 48000;
        self.spawn_mixer();
        let (stop, ring, tap, underflows, callbacks) = (self.stop.clone(), self.ring.clone(), self.tap.clone(), self.underflows.clone(), self.callbacks.clone());
        let (callback_frames, peak_left, peak_right) = (self.callback_frames.clone(), self.peak_left.clone(), self.peak_right.clone());
        self.null_output = Some(thread::spawn(move || {
            // A hardware callback runs in the OS audio class; so does its stand-in.
            let _priority = audio_priority::raise_current_thread(Duration::from_micros(5333));
            let mut resampler = TapResampler::default(); let mut buffer = vec![0.0_f32; 512];
            let started = Instant::now(); let mut frames: u64 = 0;
            while !stop.load(Ordering::Acquire) {
                let due = started + Duration::from_secs_f64(frames as f64 / 48000.0);
                let now = Instant::now();
                if now < due { thread::sleep(due - now); continue; }
                // Catching up after this (non-realtime) thread was descheduled:
                // a hardware clock never bursts, so give the mixer a moment to
                // refill instead of reading an empty ring.
                let wait_until = now + Duration::from_millis(5);
                while ring.frames() < 256 && Instant::now() < wait_until && !stop.load(Ordering::Acquire) { thread::sleep(Duration::from_micros(250)); }
                callbacks.fetch_add(1, Ordering::Relaxed); callback_frames.store(256, Ordering::Relaxed);
                let peaks = render_output(&mut buffer, 2, &ring, &tap, &mut resampler, 48000, &underflows);
                peak_left.store(peaks[0].to_bits(), Ordering::Relaxed); peak_right.store(peaks[1].to_bits(), Ordering::Relaxed);
                frames += 256;
            }
        }));
        *self.error.lock().unwrap_or_else(|e| e.into_inner()) = String::new();
        self.stream_active.store(true, Ordering::Release); Ok(())
    }
    fn spawn_mixer(&mut self) {
        self.stop.store(false, Ordering::Release);
        let (stop, ring, mix, latency, callback_frames, priority) = (self.stop.clone(), self.ring.clone(), self.mix.clone(), self.latency.clone(), self.callback_frames.clone(), self.priority.clone());
        let generation = self.mix_generation.clone();
        let prefetcher = self.prefetcher.as_ref().map(|worker| worker.thread().clone());
        let (rate, setting) = (self.output_rate as f64, self.lookahead_setting);
        self.worker = Some(thread::spawn(move || {
            let _ = ring.waker.set(thread::current());
            // GA_CLIP_AUDIO_MIXER_PRIORITY=normal keeps the ordinary class (support switch).
            let guard = if std::env::var_os("GA_CLIP_AUDIO_MIXER_PRIORITY").is_some_and(|v| v == "normal") { audio_priority::PriorityGuard::normal() }
                else { audio_priority::raise_current_thread(Duration::from_secs_f64(callback_frames.load(Ordering::Relaxed).max(64) as f64 / rate)) };
            priority.store(guard.priority as u8, Ordering::Release);
            let lookahead = lookahead_ms(setting, guard.priority);
            let mut mixer = Mixer;
            // The mix being played. Swapped for a newer one without waiting:
            // when the control thread holds the lock this refill plays the
            // previous mix and the next one picks the update up. The control
            // thread keeps retired mixes alive, so dropping one here never
            // frees memory on this thread.
            let (mut current, mut seen): (Option<Arc<MixState>>, u64) = (None, u64::MAX);
            while !stop.load(Ordering::Acquire) {
                let target = ring_target_frames(lookahead, rate, latency.load(Ordering::Acquire), callback_frames.load(Ordering::Relaxed));
                // Full: wait for the device to take a buffer (it wakes this
                // thread); the timeout only bounds how long a stop waits.
                if ring.frames() >= target { thread::park_timeout(Duration::from_millis(20)); continue; }
                let published = generation.load(Ordering::Acquire);
                if published != seen { if let Ok(state) = mix.try_lock() { current = Some(Arc::clone(&state)); seen = published; } }
                let Some(state) = current.as_ref() else { thread::park_timeout(Duration::from_millis(1)); continue; };
                while ring.frames() < target && !stop.load(Ordering::Acquire) {
                    // Each block is mixed for the moment it will be heard: after
                    // the frames already queued and the device's latency.
                    let ahead = ring.frames() as f64 / rate + latency.load(Ordering::Acquire) as f64 / 1e9;
                    for [left, right] in mixer.block(&state.voices, state.at.elapsed().as_secs_f64(), ahead, rate) { ring.push(left, right); }
                }
                if let Some(prefetcher) = prefetcher.as_ref() { prefetcher.unpark(); }
            }
            drop(guard);
        }));
    }
    fn stop_output(&mut self) {
        self.stream_active.store(false, Ordering::Release);
        self.stream = None; self.stop.store(true, Ordering::Release);
        if let Some(worker) = self.worker.take() { worker.thread().unpark(); let _ = worker.join(); }
        if let Some(null_output) = self.null_output.take() { let _ = null_output.join(); }
        self.ring = Arc::new(Ring::new());
    }
    /// Stream the device mix to a loopback sink while a recording runs. The
    /// timeline starts now and stays continuous whether or not an output
    /// stream exists: silence stands in for a closed device and for frames
    /// the ring had to drop, so the sink never has to reason about gaps.
    pub fn start_tap(&mut self, port: u16, token: &str) -> Result<Value, String> {
        self.stop_tap();
        let address = std::net::SocketAddr::from(([127, 0, 0, 1], port));
        let mut stream = std::net::TcpStream::connect_timeout(&address, Duration::from_secs(2)).map_err(|e| e.to_string())?;
        stream.set_write_timeout(Some(Duration::from_secs(10))).map_err(|e| e.to_string())?;
        stream.set_nodelay(true).map_err(|e| e.to_string())?;
        stream.write_all(token.as_bytes()).map_err(|e| e.to_string())?;
        let rate = self.output_rate;
        let started_unix_ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
        let started = Instant::now();
        self.tap.arm(rate);
        let stop = Arc::new(AtomicBool::new(false));
        let (tap, stream_active, stop_flag) = (self.tap.clone(), self.stream_active.clone(), stop.clone());
        let worker = thread::spawn(move || {
            let mut sent: u64 = 0; let mut padded_drops: u64 = 0; let mut samples: Vec<f32> = Vec::new(); let mut error = String::new();
            loop {
                let stopping = stop_flag.load(Ordering::Acquire);
                samples.clear();
                while let Some((left, right)) = tap.pop() { samples.push(left); samples.push(right); }
                let dropped = tap.dropped();
                if dropped > padded_drops { samples.resize(samples.len() + ((dropped - padded_drops) * 2) as usize, 0.0); padded_drops = dropped; }
                if !stream_active.load(Ordering::Acquire) && !stopping {
                    let expected = (started.elapsed().as_secs_f64() * rate as f64) as u64;
                    let have = sent + (samples.len() / 2) as u64;
                    if expected > have { samples.resize(samples.len() + ((expected - have) * 2) as usize, 0.0); }
                }
                if !samples.is_empty() {
                    if let Err(e) = write_tap_chunk(&mut stream, rate, sent, dropped, &samples) { error = e.to_string(); break; }
                    sent += (samples.len() / 2) as u64;
                }
                if stopping { break; }
                thread::sleep(Duration::from_millis(5));
            }
            let _ = stream.flush(); let _ = stream.shutdown(std::net::Shutdown::Both);
            (sent, error)
        });
        self.tap_session = Some(TapSession { stop, worker: Some(worker), started_unix_ms, rate });
        Ok(json!({ "sample_rate": rate, "started_unix_ms": started_unix_ms, "channels": 2, "format": "f32le", "latency_ms": self.latency_ms() }))
    }
    pub fn stop_tap(&mut self) -> Value {
        let Some(mut session) = self.tap_session.take() else { return json!({ "active": false, "frames": 0, "dropped": 0 }); };
        self.tap.disarm();
        session.stop.store(true, Ordering::Release);
        let (frames, error) = session.worker.take().and_then(|worker| worker.join().ok()).unwrap_or((0, "audio tap thread panicked".into()));
        // Frame n of the tap was handed to the device at started_unix_ms + n / rate
        // and heard `latency_ms` later, which is when the mixer aligned it to the picture.
        json!({ "active": false, "frames": frames, "dropped": self.tap.dropped(), "sample_rate": session.rate, "started_unix_ms": session.started_unix_ms,
            "latency_ms": self.latency_ms(), "error": error })
    }
    fn latency_ms(&self) -> f64 { if self.stream.is_some() { self.latency.load(Ordering::Acquire) as f64 / 1e6 } else { 0.0 } }
    pub fn tap_status(&self) -> Value {
        json!({ "active": self.tap_session.is_some(), "frames": self.tap.pushed(), "dropped": self.tap.dropped(), "sample_rate": self.tap.rate(),
            "started_unix_ms": self.tap_session.as_ref().map(|s| s.started_unix_ms).unwrap_or(0) })
    }
    pub fn prepare(&mut self, sources: Vec<(String, PathBuf)>) {
        self.assets.retain(|uri, asset| { let keep = sources.iter().any(|(source, _)| source == uri); if !keep { asset.cancel(); } keep });
        for (uri, path) in sources.into_iter().take(64) {
            if self.assets.contains_key(&uri) { continue; }
            self.serial += 1;
            let asset = Arc::new(Asset { path: self.directory.join(format!("{}.pcm", self.serial)), frames: AtomicU64::new(0), bytes: AtomicU64::new(0), done: AtomicBool::new(false), cancelled: AtomicBool::new(false), error: Mutex::new(String::new()), child: Mutex::new(None), budget: self.budget.clone() });
            if self.jobs.as_ref().is_some_and(|jobs| jobs.try_send((asset.clone(), path)).is_ok()) { self.assets.insert(uri, asset); }
        }
    }
    pub fn update(&mut self, voices: Vec<Voice>) {
        let previous = self.mix.lock().unwrap_or_else(|e| e.into_inner()).clone();
        let voices: Vec<_> = voices.into_iter().filter_map(|voice| {
            let asset = self.assets.get(&voice.uri)?.clone();
            // A voice keeps its stream (resident audio, gain, cursor) while it
            // plays the same file; a new file starts from its current gain.
            let same_id = || previous.voices.iter().filter(|v| v.voice.id == voice.id);
            let stream = same_id().find(|v| v.asset.path == asset.path).map(|v| v.stream.clone())
                .unwrap_or_else(|| Arc::new(same_id().next().map(|v| VoiceStream::new(v.stream.gain(), v.stream.cursor())).unwrap_or_else(|| VoiceStream::new((0.0, 0.0), None))));
            Some(MixVoice { voice, asset, stream })
        }).collect();
        drop(previous);
        if self.stream.is_none() && self.null_output.is_none() && self.last_attempt.is_none_or(|at| at.elapsed() >= Duration::from_secs(2)) && voices.iter().any(|v| v.voice.playing && v.voice.gain > 0.0 && v.asset.frames.load(Ordering::Acquire) > 0) {
            self.last_attempt = Some(Instant::now());
            if let Err(error) = self.start_output() { *self.error.lock().unwrap_or_else(|e| e.into_inner()) = error; }
        }
        self.publish_mix(Arc::new(MixState { voices, at: Instant::now() }));
    }
    /// Hand the mixer a new mix. Always lands: the lock is only ever held for
    /// a pointer copy, so waiting for it here is brief, and the mixer itself
    /// never waits for it. Pause, seek, trigger and gain all arrive this way.
    fn publish_mix(&mut self, next: Arc<MixState>) {
        let old = std::mem::replace(&mut *self.mix.lock().unwrap_or_else(|e| e.into_inner()), next);
        self.mix_generation.fetch_add(1, Ordering::Release);
        // Free retired mixes here, once neither the mixer nor the prefetcher
        // still holds them: never on the audio thread.
        self.retired_mix.push(old);
        self.retired_mix.retain(|mix| Arc::strong_count(mix) > 1);
        if let Some(prefetcher) = self.prefetcher.as_ref() { prefetcher.thread().unpark(); }
    }
    /// Mono post-mix frames for the app's audio analyser, base64 f32le.
    pub fn scope(&self, since: u64, max_frames: usize) -> Value {
        use base64::Engine as _;
        let (first, next, rate, samples) = self.tap.scope_read(since, max_frames);
        let mut bytes = Vec::with_capacity(samples.len() * 4);
        for sample in &samples { bytes.extend_from_slice(&sample.to_le_bytes()); }
        json!({ "first": first, "next": next, "rate": rate, "frames": samples.len(),
            "active": self.stream_active.load(Ordering::Acquire),
            "samples_b64": base64::engine::general_purpose::STANDARD.encode(bytes) })
    }
    fn mixer_priority(&self) -> MixerPriority { MixerPriority::from_u8(self.priority.load(Ordering::Acquire)) }
    fn lookahead_ms(&self) -> f64 { lookahead_ms(self.lookahead_setting, self.mixer_priority()) }
    /// Totals for the core status (support logs): device buffers that played
    /// a gap, the silent frames in them, the lookahead and the mixer's class.
    pub fn health(&self) -> (u64, u64, f64, &'static str) {
        (self.underflows.events.load(Ordering::Relaxed), self.underflows.frames.load(Ordering::Relaxed), self.lookahead_ms(), self.mixer_priority().label())
    }
    pub fn status(&self) -> Value {
        json!({ "running": self.stream.is_some() || self.null_output.is_some(), "device": self.device, "sample_rate": self.output_rate,
            "peak_left": f32::from_bits(self.peak_left.load(Ordering::Relaxed)), "peak_right": f32::from_bits(self.peak_right.load(Ordering::Relaxed)),
            "voices": self.mix.lock().map(|s| s.clone()).map(|s| s.voices.iter().map(|v| json!({"id": v.voice.id, "time": v.voice.time, "rate": v.voice.rate, "playing": v.voice.playing, "gain": v.voice.gain, "pan": v.voice.pan})).collect::<Vec<_>>()).unwrap_or_default(),
            "callbacks": self.callbacks.load(Ordering::Relaxed), "underflow_frames": self.underflows.frames.load(Ordering::Relaxed),
            "underflow_events": self.underflows.events.load(Ordering::Relaxed), "lookahead_ms": self.lookahead_ms(),
            "buffered_ms": self.ring.frames() as f64 / self.output_rate.max(1) as f64 * 1000.0, "mixer_priority": self.mixer_priority().label(),
            "latency_ms": self.latency.load(Ordering::Acquire) as f64 / 1e6, "tap": self.tap_status(),
            "cache_bytes": self.budget.load(Ordering::Acquire), "error": self.error.lock().map(|s| s.clone()).unwrap_or_default(),
            "assets": self.assets.iter().map(|(uri, a)| json!({ "uri": uri, "seconds_ready": a.frames.load(Ordering::Acquire) as f64 / RATE,
                "complete": a.done.load(Ordering::Acquire), "error": a.error.lock().map(|s| s.clone()).unwrap_or_default() })).collect::<Vec<_>>() })
    }
}
impl Drop for ClipAudio {
    fn drop(&mut self) { self.stop_tap(); self.stop_output(); for asset in self.assets.values() { asset.cancel(); } self.jobs.take(); for worker in self.decoders.drain(..) { let _ = worker.join(); } self.prefetch_stop.store(true, Ordering::Release); if let Some(prefetcher) = self.prefetcher.take() { prefetcher.thread().unpark(); let _ = prefetcher.join(); } self.publish_mix(empty_mix()); self.retired_mix.clear(); self.assets.clear(); let _ = std::fs::remove_dir_all(&self.directory); }
}

/// Decoded clip audio lives in `ghost-audio-<pid>-<ns>` under the temp folder,
/// removed when the core shuts down. A core that was killed cannot do that,
/// so each core start sweeps the ones left behind: more than a day untouched
/// and not owned by a core that is still running (another copy of the app).
pub const TEMP_PREFIX: &str = "ghost-audio-";
const OWNER_FILE: &str = ".ghost-owner";
pub const STALE_AFTER: Duration = Duration::from_secs(24 * 60 * 60);

fn mark_owned(directory: &std::path::Path) {
    let at = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis();
    let _ = std::fs::write(directory.join(OWNER_FILE), json!({ "pid": std::process::id(), "at": at as u64 }).to_string());
}

/// The process a folder belongs to: its owner file, or (folders made before
/// there was one) the pid in its name.
fn folder_owner(directory: &std::path::Path, name: &str) -> Option<u32> {
    std::fs::read_to_string(directory.join(OWNER_FILE)).ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .and_then(|owner| owner.get("pid").and_then(Value::as_u64))
        .and_then(|pid| u32::try_from(pid).ok())
        .or_else(|| name.strip_prefix(TEMP_PREFIX)?.split('-').next()?.parse().ok())
}

pub fn process_alive(pid: u32) -> bool {
    if pid == 0 { return false; }
    #[cfg(unix)]
    {
        unsafe extern "C" { fn kill(pid: i32, sig: i32) -> i32; }
        let Ok(pid) = i32::try_from(pid) else { return false; };
        // Signal 0 checks the process exists; EPERM: it does, as another user.
        let alive = unsafe { kill(pid, 0) } == 0;
        alive || std::io::Error::last_os_error().raw_os_error() == Some(1)
    }
    #[cfg(windows)]
    {
        use windows::Win32::{Foundation::{CloseHandle, STILL_ACTIVE}, System::Threading::{GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION}};
        // Access denied: it exists, as another user.
        let handle = match unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) } {
            Ok(handle) => handle,
            Err(err) => return err.code() == windows::Win32::Foundation::E_ACCESSDENIED,
        };
        let mut code = 0u32;
        let alive = unsafe { GetExitCodeProcess(handle, &mut code) }.is_ok() && code == STILL_ACTIVE.0 as u32;
        let _ = unsafe { CloseHandle(handle) };
        alive
    }
    #[cfg(not(any(unix, windows)))]
    { let _ = pid; true }
}

/// Remove the stale clip-audio folders under `root`; returns those removed.
/// A folder of this process, or of a process still running, is kept; so is
/// one with anything in it touched in the last `max_age`.
pub fn sweep_stale_temp_dirs(root: &std::path::Path, now: std::time::SystemTime, max_age: Duration, is_alive: impl Fn(u32) -> bool) -> Vec<PathBuf> {
    let mut removed = Vec::new();
    let Ok(entries) = std::fs::read_dir(root) else { return removed; };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if !name.starts_with(TEMP_PREFIX) { continue; }
        let directory = entry.path();
        let Ok(meta) = std::fs::symlink_metadata(&directory) else { continue; };
        if !meta.is_dir() { continue; }
        if let Some(pid) = folder_owner(&directory, &name)
            && (pid == std::process::id() || is_alive(pid)) { continue; }
        let mut newest = meta.modified().ok();
        if let Ok(files) = std::fs::read_dir(&directory) {
            for file in files.flatten() {
                if let Ok(modified) = file.metadata().and_then(|m| m.modified()) { newest = newest.max(Some(modified)); }
            }
        }
        let Some(newest) = newest else { continue; };
        if now.duration_since(newest).unwrap_or_default() < max_age { continue; }
        if std::fs::remove_dir_all(&directory).is_ok() { removed.push(directory); }
    }
    removed
}
#[cfg(test)] mod tests {
    use super::*;
    #[test] fn stale_audio_folders_are_swept_but_live_and_recent_ones_kept() {
        let root = std::env::temp_dir().join(format!("ghost-sweeptest-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let make = |name: &str, owner: Option<u32>| {
            let dir = root.join(name);
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(dir.join("1.pcm"), [0u8; 64]).unwrap();
            if let Some(pid) = owner { std::fs::write(dir.join(OWNER_FILE), json!({ "pid": pid, "at": 0 }).to_string()).unwrap(); }
            dir
        };
        let dead = make("ghost-audio-111-1", Some(111));
        let alive = make("ghost-audio-222-2", Some(222));
        let ours = make(&format!("ghost-audio-{}-3", std::process::id()), None);
        let old_dead_by_name = make("ghost-audio-333-4", None);
        let old_alive_by_name = make("ghost-audio-444-5", None);
        let other_kind = make("ghost-native-mp4-x", None);
        let is_alive = |pid: u32| pid == 222 || pid == 444;
        // Everything was just written: nothing is a day old yet.
        assert!(sweep_stale_temp_dirs(&root, std::time::SystemTime::now(), STALE_AFTER, is_alive).is_empty());
        let later = std::time::SystemTime::now() + STALE_AFTER + Duration::from_secs(60);
        let mut removed = sweep_stale_temp_dirs(&root, later, STALE_AFTER, is_alive);
        removed.sort();
        assert_eq!(removed, vec![dead.clone(), old_dead_by_name.clone()]);
        assert!(!dead.exists() && !old_dead_by_name.exists());
        assert!(alive.exists() && ours.exists() && old_alive_by_name.exists() && other_kind.exists());
        let _ = std::fs::remove_dir_all(&root);
    }
    #[test] fn the_folder_is_marked_and_removed_with_its_files_when_done() {
        let audio = ClipAudio::new();
        let directory = audio.directory.clone();
        let owner = folder_owner(&directory, &directory.file_name().unwrap().to_string_lossy());
        assert_eq!(owner, Some(std::process::id()));
        std::fs::write(directory.join("9.pcm"), [0u8; 16]).unwrap();
        drop(audio);
        assert!(!directory.exists());
        assert!(process_alive(std::process::id()));
    }
    #[test] fn same_asset_voices_keep_independent_read_windows() {
        let path = std::env::temp_dir().join(format!("ghost-voice-reader-{}.pcm", std::process::id()));
        let samples: Vec<u8> = (0..96000).flat_map(|i| {
            let x = if i < 48000 { 0.25f32 } else { -0.5f32 };
            [x.to_le_bytes(), x.to_le_bytes()].concat()
        }).collect();
        std::fs::write(&path, samples).unwrap();
        let asset = Arc::new(Asset { path: path.clone(), frames: AtomicU64::new(96000), bytes: AtomicU64::new(0),
            done: AtomicBool::new(true), cancelled: AtomicBool::new(false), error: Mutex::new(String::new()), child: Mutex::new(None), budget: Arc::new(AtomicU64::new(0)) });
        let voices: Vec<_> = ["deck-a", "deck-b"].iter().map(|id| MixVoice { asset: asset.clone(), stream: Arc::new(VoiceStream::new((0.0, 0.0), None)), voice: Voice {
            id: id.to_string(), uri: "same-file".to_string(), time: 0.0, rate: 1.0, lo: 0.0, hi: 2.0, looping: true, bounce: false, gain: 1.0, pan: 0.0, playing: true,
        }}).collect();
        voices[0].stream.set_cursor(Some(0.0));
        voices[1].stream.set_cursor(Some(1.0));
        // Nothing is resident before the prefetcher runs: the mixer plays
        // silence rather than reading the file itself.
        let (mut hint_a, mut hint_b) = (0, 0);
        assert_eq!(voices[0].stream.sample(&asset, 0, &mut hint_a), [0.0; 2]);
        prefetch(&voices, 0.0, &mut HashMap::new(), &mut Vec::new());
        for i in 0..128 {
            assert_eq!(voices[0].stream.sample(&asset, i, &mut hint_a), [0.25; 2]);
            assert_eq!(voices[1].stream.sample(&asset, 48000 + i, &mut hint_b), [-0.5; 2]);
        }
        // Each voice holds its own window of the shared file.
        let resident = |stream: &VoiceStream| { let mut chunks: Vec<_> = stream.slots.iter().map(|s| s.chunk.load(Ordering::Relaxed)).filter(|c| *c != EMPTY_CHUNK).collect(); chunks.sort(); chunks };
        assert_eq!(resident(&voices[0].stream)[0], 0);
        assert_eq!(resident(&voices[1].stream)[0], 48000 / CHUNK);
        assert!(resident(&voices[0].stream).len() < SLOTS && resident(&voices[1].stream).len() < SLOTS);
        // The window follows the read position, through a loop wrap.
        voices[0].stream.set_cursor(Some(1.9));
        prefetch(&voices, 0.0, &mut HashMap::new(), &mut Vec::new());
        assert_eq!(voices[0].stream.sample(&asset, 95000, &mut hint_a), [-0.5; 2]);
        assert_eq!(voices[0].stream.sample(&asset, 10, &mut hint_a), [0.25; 2]);
        drop(voices); drop(asset); let _ = std::fs::remove_file(&path);
    }
    #[test] fn a_partly_decoded_chunk_is_reloaded_as_the_decode_grows() {
        let path = std::env::temp_dir().join(format!("ghost-voice-partial-{}.pcm", std::process::id()));
        let bytes: Vec<u8> = (0..4096).flat_map(|_| [0.5f32.to_le_bytes(), 0.5f32.to_le_bytes()].concat()).collect();
        std::fs::write(&path, bytes).unwrap();
        let asset = Arc::new(Asset { path: path.clone(), frames: AtomicU64::new(100), bytes: AtomicU64::new(0),
            done: AtomicBool::new(false), cancelled: AtomicBool::new(false), error: Mutex::new(String::new()), child: Mutex::new(None), budget: Arc::new(AtomicU64::new(0)) });
        let voices = vec![MixVoice { asset: asset.clone(), stream: Arc::new(VoiceStream::new((0.0, 0.0), Some(0.0))), voice: Voice {
            id: "clip".into(), uri: "clip".into(), time: 0.0, rate: 1.0, lo: 0.0, hi: 10.0, looping: false, bounce: false, gain: 1.0, pan: 0.0, playing: true } }];
        let mut hint = 0;
        prefetch(&voices, 0.0, &mut HashMap::new(), &mut Vec::new());
        assert_eq!(voices[0].stream.sample(&asset, 99, &mut hint), [0.5; 2]);
        asset.frames.store(4096, Ordering::Release);
        assert_eq!(voices[0].stream.sample(&asset, 500, &mut hint), [0.0; 2]);
        prefetch(&voices, 0.0, &mut HashMap::new(), &mut Vec::new());
        assert_eq!(voices[0].stream.sample(&asset, 500, &mut hint), [0.5; 2]);
        assert_eq!(voices[0].stream.sample(&asset, 3000, &mut hint), [0.5; 2]);
        drop(voices); drop(asset); let _ = std::fs::remove_file(&path);
    }
    #[test] fn an_update_always_reaches_the_mixer_while_it_holds_the_previous_mix() {
        let mut audio = ClipAudio::new();
        // The mixer has picked up the current mix and still holds it.
        let held = audio.mix.lock().unwrap().clone();
        let before = audio.mix_generation.load(Ordering::Acquire);
        audio.publish_mix(Arc::new(MixState { voices: Vec::new(), at: Instant::now() }));
        assert_eq!(audio.mix_generation.load(Ordering::Acquire), before + 1);
        assert!(!Arc::ptr_eq(&held, &audio.mix.lock().unwrap()));
        // The retired mix stays owned by the control thread until the mixer
        // lets go, so the mixer never frees it.
        assert!(audio.retired_mix.iter().any(|mix| Arc::ptr_eq(mix, &held)));
        drop(held);
        audio.publish_mix(empty_mix());
        assert!(audio.retired_mix.iter().all(|mix| Arc::strong_count(mix) > 1));
    }
    #[test] fn reverse_bounce_and_trim_coordinates() {
        assert_eq!(transport_time(1.5, 2.0, 6.0, true, false), Some(5.5));
        assert_eq!(transport_time(6.5, 2.0, 6.0, true, true), Some(5.5));
        assert_eq!(transport_time(6.5, 2.0, 6.0, false, false), None);
        assert_eq!(balance(0.0), (1.0, 1.0)); assert_eq!(balance(1.0), (0.0, 1.0));
    }
    #[test] fn output_is_written_for_integer_devices_too() {
        // A 32 bit integer device gets full-scale samples, not silence.
        let (ring, tap, under) = (Ring::new(), Tap::new(), Underflows::default());
        ring.push(0.5, -0.5);
        let mut wide = [0_i32; 2];
        render_output(&mut wide, 2, &ring, &tap, &mut TapResampler::default(), 48000, &under);
        assert!((wide[0] as f64 / i32::MAX as f64 - 0.5).abs() < 1e-3 && (wide[1] as f64 / i32::MAX as f64 + 0.5).abs() < 1e-3);
        ring.push(1.0, 0.0);
        let mut bytes = [0_u8; 2];
        render_output(&mut bytes, 2, &ring, &tap, &mut TapResampler::default(), 48000, &under);
        assert!(bytes[0] >= 254 && (bytes[1] as i32 - 128).abs() <= 1);
    }
    #[test] fn mixer_lookahead_is_sized_from_the_device_and_bounded() {
        // 40 ms at 48 kHz less a 5.8 ms device: 1642 frames queued.
        assert_eq!(ring_target_frames(40.0, 48000.0, 5_800_000, 256), 1920 - 278);
        // Never under two device buffers and a block (the old fixed depth),
        assert_eq!(ring_target_frames(10.0, 48000.0, 20_000_000, 256), 2 * 256 + BLOCK);
        assert_eq!(ring_target_frames(40.0, 48000.0, 0, 512), 1920);
        assert_eq!(ring_target_frames(40.0, 48000.0, 0, 2048), 2 * 2048 + BLOCK);
        // never past what the ring holds, even at 192 kHz and the longest setting.
        assert_eq!(ring_target_frames(250.0, 192000.0, 0, 256), RING / 2 - BLOCK);
        assert!(ring_target_frames(250.0, 192000.0, 0, 256) + BLOCK <= RING / 2);
        // Settings: clamped, and garbage falls back to the default for the mixer's class.
        assert_eq!(lookahead_setting(Some(" 60 ")), Some(60.0));
        assert_eq!(lookahead_setting(Some("2")), Some(10.0));
        assert_eq!(lookahead_setting(Some("9000")), Some(250.0));
        assert_eq!(lookahead_setting(Some("fast")), None);
        assert_eq!(lookahead_setting(Some("NaN")), None);
        assert_eq!(lookahead_ms(None, MixerPriority::Realtime), LOOKAHEAD_MS_REALTIME);
        assert_eq!(lookahead_ms(None, MixerPriority::Raised), LOOKAHEAD_MS_ORDINARY);
        assert_eq!(lookahead_ms(None, MixerPriority::Normal), LOOKAHEAD_MS_ORDINARY);
        assert_eq!(lookahead_ms(Some(25.0), MixerPriority::Normal), 25.0);
    }
    #[test] fn a_deeper_queue_mixes_further_ahead_so_the_picture_stays_in_step() {
        // A clip whose sample value is its own frame index (x 1e-5): the mixed
        // value says which media position each queued frame carries.
        let path = std::env::temp_dir().join(format!("ghost-mixer-ahead-{}.pcm", std::process::id()));
        let bytes: Vec<u8> = (0..96000).flat_map(|i| { let x = i as f32 * 1e-5; [x.to_le_bytes(), x.to_le_bytes()].concat() }).collect();
        std::fs::write(&path, bytes).unwrap();
        let asset = Arc::new(Asset { path: path.clone(), frames: AtomicU64::new(96000), bytes: AtomicU64::new(0),
            done: AtomicBool::new(true), cancelled: AtomicBool::new(false), error: Mutex::new(String::new()), child: Mutex::new(None), budget: Arc::new(AtomicU64::new(0)) });
        let first_frame = |age: f64, ahead: f64| {
            let voices = vec![MixVoice { asset: asset.clone(), stream: Arc::new(VoiceStream::new((1.0, 1.0), None)), voice: Voice { id: "clip".into(), uri: "clip".into(), time: 0.25, rate: 1.0,
                lo: 0.0, hi: 2.0, looping: false, bounce: false, gain: 1.0, pan: 0.0, playing: true } }];
            prefetch(&voices, age, &mut HashMap::new(), &mut Vec::new());
            let block = Mixer.block(&voices, age, ahead, 48000.0);
            // Consecutive frames advance by one media frame.
            assert!((block[1][0] - block[0][0] - 1e-5).abs() < 1e-6 && (block[0][0] - block[0][1]).abs() < 1e-9);
            block[0][0] as f64 / 1e-5
        };
        // The frame mixed now is heard after the queue and the device latency:
        // it carries the picture's position at that moment, whatever the depth.
        assert!((first_frame(0.0, 0.017) - (0.25 + 0.017) * 48000.0).abs() < 0.05);
        assert!((first_frame(0.0, 0.060) - (0.25 + 0.060) * 48000.0).abs() < 0.05);
        assert!((first_frame(0.010, 0.040) - (0.25 + 0.050) * 48000.0).abs() < 0.05);
        drop(asset); let _ = std::fs::remove_file(&path);
    }
    #[test] fn the_device_callback_wakes_the_mixer_and_counts_each_gap_once() {
        let (ring, tap, underflows) = (Ring::new(), Tap::new(), Underflows::default());
        let _ = ring.waker.set(thread::current());
        for _ in 0..256 { ring.push(0.1, 0.1); }
        let mut device = vec![0.0_f32; 256 * 2];
        render_output(&mut device, 2, &ring, &tap, &mut TapResampler::default(), 48000, &underflows);
        assert_eq!((underflows.frames.load(Ordering::Relaxed), underflows.events.load(Ordering::Relaxed)), (0, 0));
        // The callback left a wake for the mixer: parking returns at once.
        let started = Instant::now(); thread::park_timeout(Duration::from_secs(5));
        assert!(started.elapsed() < Duration::from_secs(1));
        // An empty ring: one gap of 256 frames, one event.
        render_output(&mut device, 2, &ring, &tap, &mut TapResampler::default(), 48000, &underflows);
        assert_eq!((underflows.frames.load(Ordering::Relaxed), underflows.events.load(Ordering::Relaxed)), (256, 1));
    }
    #[test] fn the_mixer_thread_asks_for_the_audio_class() {
        let priority = thread::spawn(|| audio_priority::raise_current_thread(Duration::from_micros(5333)).priority).join().unwrap();
        assert_ne!(priority, MixerPriority::Unknown);
        // macOS always grants the time-constraint class to a user process.
        #[cfg(target_os = "macos")] assert_eq!(priority, MixerPriority::Realtime);
        assert_eq!(audio_priority::PriorityGuard::normal().priority, MixerPriority::Normal);
    }
    #[test] fn ring_is_ordered_and_nonblocking() {
        let ring = Ring::new(); assert_eq!(ring.pop(), None);
        for index in 0..1000 { ring.push(index as f32, -(index as f32)); }
        for index in 0..1000 { assert_eq!(ring.pop(), Some((index as f32, -(index as f32)))); }
        assert_eq!(ring.len(), 0);
    }
    #[test] fn recording_tap_mirrors_the_device_mix_including_clamp_and_underflow() {
        let ring = Ring::new(); let tap = Tap::new(); let underflows = Underflows::default();
        let mut resampler = TapResampler::default();
        tap.arm(48000);
        // 300 mixed frames, then the device asks for 320: the last 20 underflow to silence.
        for index in 0..300 { let x = (index as f32 / 300.0) * 2.5 - 1.25; ring.push(x, -x * 0.5); }
        let mut device = vec![0.0_f32; 320 * 2];
        let peaks = render_output(&mut device, 2, &ring, &tap, &mut resampler, 48000, &underflows);
        assert_eq!(underflows.frames.load(Ordering::Relaxed), 20);
        assert_eq!(underflows.events.load(Ordering::Relaxed), 1);
        assert!(peaks[0] > 1.0);
        assert_eq!(tap.pushed(), 320);
        for frame in device.chunks(2) { let (l, r) = tap.pop().unwrap(); assert_eq!((l, r), (frame[0], frame[1])); assert!(l.abs() <= 1.0); }
        assert_eq!(tap.pop(), None);
        // A mono device carries the folded signal; the tap carries the same fold on both channels.
        ring.push(0.5, -0.1);
        let mut mono = vec![0.0_f32; 1];
        render_output(&mut mono, 1, &ring, &tap, &mut resampler, 48000, &underflows);
        assert_eq!(tap.pop(), Some((mono[0], mono[0])));
        // Integer devices receive the converted sample; the tap keeps float.
        ring.push(0.25, 0.25);
        let mut i16s = vec![0_i16; 2];
        render_output(&mut i16s, 2, &ring, &tap, &mut resampler, 48000, &underflows);
        assert_eq!(i16s[0], <i16 as cpal::FromSample<f32>>::from_sample_(0.25));
        assert_eq!(tap.pop(), Some((0.25, 0.25)));
        // Disarmed: the device still plays but the tap records nothing.
        tap.disarm(); ring.push(0.5, 0.5);
        render_output(&mut device[..2], 2, &ring, &tap, &mut resampler, 48000, &underflows);
        assert_eq!(tap.pop(), None);
    }
    #[test] fn voice_cursor_is_continuous_under_bursty_targets_and_resyncs_on_jumps() {
        let block = 128.0 / 48000.0;
        // Target jitters by a full 256-frame device buffer; the cursor must not.
        let mut cursor = None; let mut previous: Option<f64> = None;
        for index in 0..2000 {
            let jitter = if index % 2 == 0 { 0.0 } else { 256.0 / 48000.0 };
            let start = follow_cursor(cursor, 1.0 + index as f64 * block + jitter, block, None);
            if let Some(previous) = previous { assert!(((start - previous) / block - 1.0).abs() <= 0.0051, "block {index}"); }
            previous = Some(start); cursor = Some(start);
        }
        // Slewing keeps the cursor within the jitter band of the target.
        let target = 1.0 + 2000.0 * block;
        assert!((cursor.unwrap() + block - target).abs() < 0.006);
        // A seek re-syncs at once.
        assert_eq!(follow_cursor(cursor, 3.5, block, None), 3.5);
        // A loop wrap in the target is the same position: no re-sync, no jump.
        let near_end = follow_cursor(Some(5.999), 1.999 + block, block, Some(4.0));
        assert!((near_end - (5.999 + block)).abs() < 1e-9);
        // Reverse playback advances backwards.
        let back = follow_cursor(Some(3.0), 3.0 - block, -block, None);
        assert!((back - (3.0 - block)).abs() < 1e-12);
    }
    #[test] fn analysis_scope_mirrors_the_device_mix_and_skips_ahead_when_behind() {
        let (ring, tap, underflows) = (Ring::new(), Tap::new(), Underflows::default());
        let mut resampler = TapResampler::default();
        for i in 0..64 { ring.push(i as f32 / 128.0, 0.0); }
        let mut device = vec![0.0_f32; 128];
        render_output(&mut device, 2, &ring, &tap, &mut resampler, 44100, &underflows);
        // Unarmed recording tap: the scope still runs, mono = (L + R) / 2.
        assert_eq!(tap.pushed(), 0);
        let (first, next, rate, samples) = tap.scope_read(0, 4096);
        assert_eq!((first, next, rate, samples.len()), (0, 64, 44100, 64));
        assert_eq!(samples[10], 10.0 / 256.0);
        assert!(tap.scope_read(next, 4096).3.is_empty());
        // A reader that fell behind by more than it asked for gets the newest frames.
        let mut long = vec![0.0_f32; 2 * 40000];
        render_output(&mut long, 2, &ring, &tap, &mut resampler, 44100, &underflows);
        let (first, next, _, samples) = tap.scope_read(0, 4096);
        assert_eq!((first, next, samples.len()), (40064 - 4096, 40064, 4096));
    }
    #[test] fn recording_tap_counts_overflow_drops_without_blocking() {
        let tap = Tap::new(); tap.arm(48000);
        let capacity = TAP_RING / 2;
        for index in 0..capacity + 25 { tap.push(index as f32, 0.0); }
        assert_eq!(tap.dropped(), 25);
        assert_eq!(tap.pushed() as usize, capacity);
        assert_eq!(tap.pop(), Some((0.0, 0.0)));
        assert_eq!(tap.pop(), Some((1.0, 0.0)));
        // Draining one frame frees one slot for the next push.
        tap.push(-1.0, 0.0);
        assert_eq!(tap.dropped(), 25);
        let mut drained = 2;
        while tap.pop().is_some() { drained += 1; }
        assert_eq!(drained, capacity + 1);
    }
    #[test] fn recording_tap_resamples_when_the_device_rate_differs() {
        let tap = Tap::new(); tap.arm(48000);
        let mut resampler = TapResampler::default();
        for index in 0..961 { resampler.push(&tap, 96000, index as f32, 0.0); }
        let mut count = 0; let mut last = -1.0_f32;
        while let Some((left, _)) = tap.pop() { assert!(left > last); last = left; count += 1; }
        assert!((count as i64 - 480).abs() <= 1, "{count}");
    }
    #[test] fn transition_fade_is_equal_power_and_continuous_when_interrupted() {
        use std::f64::consts::FRAC_PI_2;
        let (mut incoming, mut outgoing) = (fade_start(FadeRole::In, None), fade_start(FadeRole::Out, None));
        assert_eq!((fade_level(incoming), fade_level(outgoing)), (0.0, 1.0));
        // A transition that has not started yet holds both levels.
        incoming = advance_fade(incoming, FadeRole::In, 2.0, false, 0.5);
        assert_eq!(fade_level(incoming), 0.0);
        // 2 s transition sampled every 10 ms: sin^2 + cos^2 stays 1 and both reach their ends at 2 s.
        for step in 1..=200 {
            incoming = advance_fade(incoming, FadeRole::In, 2.0, true, 0.01);
            outgoing = advance_fade(outgoing, FadeRole::Out, 2.0, true, 0.01);
            let (a, b) = (fade_level(incoming) as f64, fade_level(outgoing) as f64);
            assert!((a * a + b * b - 1.0).abs() < 1e-4, "step {step}: {a} {b}");
            if step == 100 { assert!((a - std::f64::consts::FRAC_1_SQRT_2).abs() < 1e-3); }
        }
        assert!((fade_level(incoming) - 1.0).abs() < 1e-6 && fade_level(outgoing).abs() < 1e-6);
        assert_eq!(fade_level(advance_fade(incoming, FadeRole::In, 2.0, true, 5.0)), 1.0);
        // Interrupted at 1 s of a 2 s fade: the incoming voice becomes the outgoing voice of a 1 s fade
        // and continues from its current level instead of jumping to full.
        let mut theta = fade_start(FadeRole::In, None);
        for _ in 0..100 { theta = advance_fade(theta, FadeRole::In, 2.0, true, 0.01); }
        let before = fade_level(theta);
        theta = advance_fade(theta, FadeRole::Out, 1.0, true, 0.0);
        assert_eq!(fade_level(theta), before);
        for _ in 0..50 { theta = advance_fade(theta, FadeRole::Out, 1.0, true, 0.01); }
        assert!(fade_level(theta) < 1e-6);
        // A voice first seen mid-transition starts at the picture's progress.
        assert!((fade_start(FadeRole::In, Some(0.5)) - FRAC_PI_2 * 0.5).abs() < 1e-12);
        assert!((fade_level(fade_start(FadeRole::Out, Some(0.5))) as f64 - std::f64::consts::FRAC_1_SQRT_2).abs() < 1e-6);
        // 0 s stays a cut.
        assert_eq!(fade_level(advance_fade(0.0, FadeRole::In, 0.0, false, 0.0)), 1.0);
        assert_eq!(fade_level(advance_fade(FRAC_PI_2, FadeRole::Out, 0.0, true, 0.0)), 0.0);
    }
}
