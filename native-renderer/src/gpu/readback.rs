//! Texture readbacks and the pixel metrics taken from them.

use crate::*;

#[derive(Clone, Debug)]
pub(crate) struct SnapshotMetrics {
    pub(crate) checksum: String,
    pub(crate) nonzero_pixels: u64,
    pub(crate) bright_pixels: u64,
    pub(crate) transparent_pixels: u64,
    pub(crate) average_luma: f64,
    pub(crate) max_luma: f64,
    pub(crate) mean_rgba: [f64; 4],
    pub(crate) dark_frame: bool,
}

pub(crate) struct FrameSnapshotReadback {
    pub(crate) timestamp_ms: u128,
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) format: wgpu::TextureFormat,
    pub(crate) bytes_per_row: u32,
    pub(crate) padded_bytes_per_row: u32,
    pub(crate) pixels: Vec<u8>,
    /// Checksum and pixel statistics: diagnostics, offline blank checks and
    /// recording health. Previews skip them (`PendingFrameReadback::without_metrics`).
    pub(crate) metrics: Option<SnapshotMetrics>,
}

impl FrameSnapshotReadback {
    pub(crate) fn to_json(&self, include_pixels: bool) -> Value {
        let mut value = json!({
            "timestamp_ms": self.timestamp_ms,
            "width": self.width,
            "height": self.height,
            "format": format!("{:?}", self.format),
            "byte_length": self.pixels.len(),
            "bytes_per_row": self.bytes_per_row,
            "padded_bytes_per_row": self.padded_bytes_per_row,
            "includes_pixels": include_pixels,
        });
        if let (Some(metrics), Some(object)) = (self.metrics.as_ref(), value.as_object_mut()) {
            object.insert("checksum".into(), json!(metrics.checksum.clone()));
            object.insert("nonzero_pixels".into(), json!(metrics.nonzero_pixels));
            object.insert("bright_pixels".into(), json!(metrics.bright_pixels));
            object.insert("transparent_pixels".into(), json!(metrics.transparent_pixels));
            object.insert("average_luma".into(), json!(metrics.average_luma));
            object.insert("max_luma".into(), json!(metrics.max_luma));
            object.insert("mean_rgba".into(), json!(metrics.mean_rgba));
            object.insert("dark_frame".into(), json!(metrics.dark_frame));
        }
        if include_pixels {
            if let Some(object) = value.as_object_mut() {
                object.insert(
                    "rgba_b64".to_string(),
                    crate::ipc_frames::outbound_bytes(self.pixels.clone()),
                );
            }
        }
        value
    }
}

pub(crate) fn read_texture_to_frame(device: &wgpu::Device, queue: &wgpu::Queue, texture: &wgpu::Texture,
    format: wgpu::TextureFormat, width: u32, height: u32, label: &str) -> Result<FrameSnapshotReadback, String> {
    prepare_texture_readback(device, queue, texture, format, width, height, label)?.finish()
}

pub(crate) fn prepare_texture_readback(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    texture: &wgpu::Texture,
    format: wgpu::TextureFormat,
    width: u32,
    height: u32,
    label: &str,
) -> Result<PendingFrameReadback, String> {
    let width = width.max(1);
    let height = height.max(1);
    let bytes_per_pixel = 4_u32;
    let unpadded_bytes_per_row = width.saturating_mul(bytes_per_pixel);
    let padded_bytes_per_row =
        align_u32(unpadded_bytes_per_row, wgpu::COPY_BYTES_PER_ROW_ALIGNMENT);
    let padded_size = padded_bytes_per_row as u64 * height as u64;
    if padded_size > 128 * 1024 * 1024 { return Err("capture exceeds 128 MiB readback budget".to_string()); }
    let encoder_label = format!("{label} Readback Encoder");
    let buffer = take_staging(device, padded_size).unwrap_or_else(|| {
        device.create_buffer(&wgpu::BufferDescriptor {
            label: Some(&format!("{label} Readback")),
            size: padded_size,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        })
    });
    let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor {
        label: Some(&encoder_label),
    });
    encoder.copy_texture_to_buffer(
        wgpu::TexelCopyTextureInfo {
            texture,
            mip_level: 0,
            origin: wgpu::Origin3d::ZERO,
            aspect: wgpu::TextureAspect::All,
        },
        wgpu::TexelCopyBufferInfo {
            buffer: &buffer,
            layout: wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(padded_bytes_per_row),
                rows_per_image: Some(height),
            },
        },
        wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
    );
    churn_probe::submit(queue, Some(encoder.finish()));

    Ok(PendingFrameReadback { device: device.clone(), buffer, format, width, height, unpadded_bytes_per_row, padded_bytes_per_row, metrics: true })
}

pub(crate) struct PendingFrameReadback {
    pub(crate) device: wgpu::Device,
    pub(crate) buffer: wgpu::Buffer,
    pub(crate) format: wgpu::TextureFormat,
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) unpadded_bytes_per_row: u32,
    pub(crate) padded_bytes_per_row: u32,
    /// Whether finishing measures the pixels (checksum, luma, coverage).
    pub(crate) metrics: bool,
}

impl PendingFrameReadback {
    /// A preview only needs its pixels: skip the checksum and statistics
    /// pass over every byte.
    pub(crate) fn without_metrics(mut self) -> Self {
        self.metrics = false;
        self
    }

    pub(crate) fn finish(self) -> Result<FrameSnapshotReadback, String> {
        let Self { device, buffer, format, width, height, unpadded_bytes_per_row, padded_bytes_per_row, metrics } = self;
    let slice = buffer.slice(..);
    let (tx, rx) = mpsc::channel();
    slice.map_async(wgpu::MapMode::Read, move |result| {
        let _ = tx.send(result.map_err(|err| err.to_string()));
    });
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        device.poll(wgpu::PollType::Poll).map_err(|err| err.to_string())?;
        match rx.recv_timeout(Duration::from_millis(2)) {
            Ok(result) => { result?; break; }
            Err(mpsc::RecvTimeoutError::Timeout) if Instant::now() < deadline => {}
            Err(_) => return Err("GPU readback timed out or disconnected".to_string()),
        }
    }

    let mapped = slice.get_mapped_range().map_err(|err| err.to_string())?;
    let mut compact = vec![0_u8; unpadded_bytes_per_row as usize * height as usize];
    for y in 0..height as usize {
        let src_start = y * padded_bytes_per_row as usize;
        let dst_start = y * unpadded_bytes_per_row as usize;
        compact[dst_start..dst_start + unpadded_bytes_per_row as usize]
            .copy_from_slice(&mapped[src_start..src_start + unpadded_bytes_per_row as usize]);
    }
    drop(mapped);
    buffer.unmap();
    give_back_staging(&device, buffer);

    let metrics = metrics.then(|| snapshot_metrics(&compact, format));
    Ok(FrameSnapshotReadback {
        timestamp_ms: epoch_ms(),
        width,
        height,
        format,
        bytes_per_row: unpadded_bytes_per_row,
        padded_bytes_per_row,
        pixels: compact,
        metrics,
    })
}
}

/// Staging buffers of finished readbacks, kept for the next one of the same
/// size (a live preview or a Map / Stage Sim reads back every frame, and
/// a new 8 MB buffer each time is pure churn). At most two per size,
/// `STAGING_KEEP` in all and `STAGING_BYTES` of memory; the oldest goes
/// first, and a buffer nobody has asked for in `STAGING_IDLE` is let go
/// (with its device), so a stopped preview does not keep 4K buffers alive.
static STAGING: std::sync::Mutex<Vec<(wgpu::Device, wgpu::Buffer, Instant)>> = std::sync::Mutex::new(Vec::new());
const STAGING_KEEP: usize = 4;
const STAGING_BYTES: u64 = 48 * 1024 * 1024;
const STAGING_IDLE: Duration = Duration::from_secs(10);

fn expire_staging(pool: &mut Vec<(wgpu::Device, wgpu::Buffer, Instant)>, now: Instant) {
    pool.retain(|(_, _, at)| now.duration_since(*at) < STAGING_IDLE);
}

fn take_staging(device: &wgpu::Device, size: u64) -> Option<wgpu::Buffer> {
    let mut pool = STAGING.lock().ok()?;
    expire_staging(&mut pool, Instant::now());
    let at = pool.iter().position(|(d, b, _)| d == device && b.size() == size)?;
    Some(pool.remove(at).1)
}

fn give_back_staging(device: &wgpu::Device, buffer: wgpu::Buffer) {
    let Ok(mut pool) = STAGING.lock() else { return };
    let now = Instant::now();
    expire_staging(&mut pool, now);
    if buffer.size() > STAGING_BYTES
        || pool.iter().filter(|(d, b, _)| d == device && b.size() == buffer.size()).count() >= 2
    {
        return;
    }
    while !pool.is_empty()
        && (pool.len() >= STAGING_KEEP
            || pool.iter().map(|(_, b, _)| b.size()).sum::<u64>() + buffer.size() > STAGING_BYTES)
    {
        pool.remove(0);
    }
    pool.push((device.clone(), buffer, now));
}

/// Bytes held by the staging pool (for memory stats and tests).
pub(crate) fn staging_bytes() -> u64 {
    STAGING.lock().map(|pool| pool.iter().map(|(_, b, _)| b.size()).sum()).unwrap_or(0)
}

/// Preview readbacks finish on a small fixed pool of workers instead of a
/// new OS thread per request. The queue is bounded: a preview that finds it
/// full is dropped before its GPU copy is queued. Recording and export
/// captures do not use this pool, so a preview policy never drops one.
pub(crate) mod preview_workers {
    use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
    use std::sync::mpsc::{sync_channel, Receiver, SyncSender, TrySendError};
    use std::sync::{Arc, Mutex, OnceLock};

    type Job = Box<dyn FnOnce() + Send + 'static>;
    const WORKERS: usize = 2;
    pub(crate) const QUEUE: usize = 6;

    static SENDER: OnceLock<SyncSender<Job>> = OnceLock::new();
    static QUEUED: AtomicUsize = AtomicUsize::new(0);
    pub(crate) static ACCEPTED: AtomicU64 = AtomicU64::new(0);
    pub(crate) static REJECTED: AtomicU64 = AtomicU64::new(0);
    pub(crate) static THREADS_STARTED: AtomicU64 = AtomicU64::new(0);

    fn sender() -> &'static SyncSender<Job> {
        SENDER.get_or_init(|| {
            let (tx, rx) = sync_channel::<Job>(QUEUE);
            let rx: Arc<Mutex<Receiver<Job>>> = Arc::new(Mutex::new(rx));
            for index in 0..WORKERS {
                let rx = Arc::clone(&rx);
                THREADS_STARTED.fetch_add(1, Ordering::Relaxed);
                let _ = std::thread::Builder::new()
                    .name(format!("ghost-preview-readback-{index}"))
                    .spawn(move || loop {
                        let job = match rx.lock() {
                            Ok(rx) => rx.recv(),
                            Err(_) => return,
                        };
                        let Ok(job) = job else { return };
                        QUEUED.fetch_sub(1, Ordering::AcqRel);
                        job();
                    });
            }
            tx
        })
    }

    /// Whether a preview may queue its GPU copy now.
    pub(crate) fn has_room() -> bool {
        let _ = sender();
        let room = QUEUED.load(Ordering::Acquire) < QUEUE;
        if !room {
            REJECTED.fetch_add(1, Ordering::Relaxed);
        }
        room
    }

    /// Run `job` on a preview worker. A full queue drops it (the caller
    /// checked `has_room` first, so this only happens under a race).
    pub(crate) fn spawn(job: impl FnOnce() + Send + 'static) {
        QUEUED.fetch_add(1, Ordering::AcqRel);
        match sender().try_send(Box::new(job)) {
            Ok(()) => {
                ACCEPTED.fetch_add(1, Ordering::Relaxed);
            }
            Err(TrySendError::Full(_)) | Err(TrySendError::Disconnected(_)) => {
                QUEUED.fetch_sub(1, Ordering::AcqRel);
                REJECTED.fetch_add(1, Ordering::Relaxed);
            }
        }
    }

    pub(crate) fn stats() -> serde_json::Value {
        serde_json::json!({
            "workers": WORKERS,
            "queue": QUEUE,
            "queued": QUEUED.load(Ordering::Relaxed),
            "accepted": ACCEPTED.load(Ordering::Relaxed),
            "rejected": REJECTED.load(Ordering::Relaxed),
            "threads_started": THREADS_STARTED.load(Ordering::Relaxed),
            "staging_bytes": super::staging_bytes(),
        })
    }
}

pub(crate) fn align_u32(value: u32, alignment: u32) -> u32 {
    if alignment == 0 {
        return value;
    }
    value.div_ceil(alignment).saturating_mul(alignment)
}

pub(crate) fn align_u64(value: u64, alignment: u64) -> u64 {
    if alignment == 0 {
        return value;
    }
    value.div_ceil(alignment).saturating_mul(alignment)
}

pub(crate) fn snapshot_metrics(bytes: &[u8], format: wgpu::TextureFormat) -> SnapshotMetrics {
    let bgra = matches!(
        format,
        wgpu::TextureFormat::Bgra8Unorm | wgpu::TextureFormat::Bgra8UnormSrgb
    );
    let mut checksum = 0xcbf29ce484222325_u64;
    let mut nonzero_pixels = 0_u64;
    let mut bright_pixels = 0_u64;
    let mut transparent_pixels = 0_u64;
    let mut luma_sum = 0.0_f64;
    let mut max_luma = 0.0_f64;
    let mut rgba_sum = [0.0_f64; 4];
    let mut pixel_count = 0_u64;
    for pixel in bytes.chunks_exact(4) {
        for byte in pixel {
            checksum ^= *byte as u64;
            checksum = checksum.wrapping_mul(0x100000001b3);
        }
        let (r, g, b, a) = if bgra {
            (pixel[2], pixel[1], pixel[0], pixel[3])
        } else {
            (pixel[0], pixel[1], pixel[2], pixel[3])
        };
        let luma = 0.2126 * r as f64 + 0.7152 * g as f64 + 0.0722 * b as f64;
        if a > 0 && luma > 2.0 {
            nonzero_pixels = nonzero_pixels.saturating_add(1);
        }
        if a > 0 && luma > 96.0 {
            bright_pixels = bright_pixels.saturating_add(1);
        }
        if a == 0 {
            transparent_pixels = transparent_pixels.saturating_add(1);
        }
        rgba_sum[0] += r as f64;
        rgba_sum[1] += g as f64;
        rgba_sum[2] += b as f64;
        rgba_sum[3] += a as f64;
        luma_sum += luma;
        max_luma = max_luma.max(luma);
        pixel_count = pixel_count.saturating_add(1);
    }
    let average_luma = if pixel_count == 0 {
        0.0
    } else {
        luma_sum / pixel_count as f64 / 255.0
    };
    let mean_rgba = if pixel_count == 0 {
        [0.0; 4]
    } else {
        [
            rgba_sum[0] / pixel_count as f64 / 255.0,
            rgba_sum[1] / pixel_count as f64 / 255.0,
            rgba_sum[2] / pixel_count as f64 / 255.0,
            rgba_sum[3] / pixel_count as f64 / 255.0,
        ]
    };
    SnapshotMetrics {
        checksum: format!("{checksum:016x}"),
        nonzero_pixels,
        bright_pixels,
        transparent_pixels,
        average_luma,
        max_luma: max_luma / 255.0,
        mean_rgba,
        dark_frame: nonzero_pixels < (pixel_count / 200).max(1) || average_luma < 0.006,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_readbacks_run_on_a_fixed_bounded_pool() {
        use std::sync::atomic::Ordering;
        use std::sync::mpsc;
        let (release_tx, release_rx) = mpsc::channel::<()>();
        let release_rx = std::sync::Arc::new(std::sync::Mutex::new(release_rx));
        let mut admitted = 0;
        // Hold every worker, then keep offering previews: only the queue's
        // worth more is admitted, and no thread is started per request.
        for _ in 0..40 {
            if !preview_workers::has_room() {
                continue;
            }
            admitted += 1;
            let rx = std::sync::Arc::clone(&release_rx);
            preview_workers::spawn(move || {
                let _ = rx.lock().map(|rx| rx.recv_timeout(Duration::from_secs(5)));
            });
            std::thread::sleep(Duration::from_millis(2));
        }
        assert!(admitted <= preview_workers::QUEUE + 2, "admitted {admitted}");
        assert_eq!(preview_workers::THREADS_STARTED.load(Ordering::Relaxed), 2);
        for _ in 0..admitted {
            let _ = release_tx.send(());
        }
    }

    #[test]
    fn previews_skip_the_metrics_pass_and_diagnostics_keep_it() {
        let Some(gpu) = crate::ghost_forge::test_gpu() else { return };
        let texture = gpu.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("readback test"),
            size: wgpu::Extent3d { width: 8, height: 4, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8Unorm,
            usage: wgpu::TextureUsages::COPY_SRC | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        });
        let read = |measure: bool| {
            let pending = prepare_texture_readback(&gpu.device, &gpu.queue, &texture, wgpu::TextureFormat::Rgba8Unorm, 8, 4, "t").unwrap();
            let pending = if measure { pending } else { pending.without_metrics() };
            pending.finish().unwrap()
        };
        let preview = read(false);
        assert!(preview.metrics.is_none());
        assert!(preview.to_json(false).get("checksum").is_none());
        let diagnostic = read(true);
        assert!(diagnostic.metrics.is_some());
        assert_eq!(diagnostic.to_json(false)["dark_frame"], json!(true));
    }

    #[test]
    fn the_staging_pool_has_a_byte_budget_and_lets_idle_buffers_go() {
        let Some(gpu) = crate::ghost_forge::test_gpu() else { return };
        let buffer = |size: u64| gpu.device.create_buffer(&wgpu::BufferDescriptor {
            label: None, size, usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ, mapped_at_creation: false,
        });
        STAGING.lock().unwrap().clear();
        // Two 4K RGBA buffers (~63 MiB) no longer both stay.
        let four_k = 3840 * 4 * 2160;
        give_back_staging(&gpu.device, buffer(four_k));
        give_back_staging(&gpu.device, buffer(four_k + 256));
        assert!(staging_bytes() <= STAGING_BYTES, "{} bytes held", staging_bytes());
        // Idle buffers expire.
        {
            let mut pool = STAGING.lock().unwrap();
            for entry in pool.iter_mut() {
                entry.2 = Instant::now() - STAGING_IDLE - Duration::from_secs(1);
            }
        }
        assert!(take_staging(&gpu.device, 12345).is_none());
        assert_eq!(staging_bytes(), 0);
    }
}
