//! One private, demand-driven Studio monitor. Never attach it to the program graph.
//! Polls do not block the render loop on readback or JPEG encoding.
use super::super::layer::{ForgeLayer, ForgeSceneDesc};
use base64::Engine;
use serde_json::{json, Value};
use std::sync::mpsc::{sync_channel, Receiver, SyncSender};
use std::time::{Duration, Instant};

/// Default editing resolution: 640 × 360 (rows are 2560 bytes, a multiple of 256).
/// HD 3D Creator requests 1280 × 720 (rows are 5120 bytes, also a multiple of 256).
const DEFAULT_W: u32 = 640;
const DEFAULT_H: u32 = 360;

fn parse_preview_size(p: &Value) -> (u32, u32) {
    let raw_w = p.get("width").and_then(Value::as_u64).unwrap_or(DEFAULT_W as u64) as u32;
    let raw_h = p.get("height").and_then(Value::as_u64).unwrap_or(DEFAULT_H as u64) as u32;
    // Snap width to a multiple of 64 pixels so RGBA8 bytes_per_row (w * 4) is always a multiple of 256.
    let w = (raw_w.clamp(320, 1280) / 64).max(5) * 64;
    let h = (raw_h.clamp(180, 720) / 8).max(22) * 8;
    (w, h)
}

// Master bands travel on every poll, including frames without a graph edit.
type Request = (u64, Option<Value>, [[f32; 4]; 3]);

/// What the monitor's worker hands back: a JPEG of one revision, or why
/// it could not draw one.
enum Frame {
    Jpeg { revision: u64, jpeg: Vec<u8> },
    Error { revision: u64, error: String },
}

struct Monitor {
    session: String,
    width: u32,
    height: u32,
    request: SyncSender<Request>,
    frame: Receiver<Frame>,
}
thread_local! {static MONITOR: std::cell::RefCell<Option<Monitor>> = const {std::cell::RefCell::new(None)};}

pub(super) fn poll(device: &wgpu::Device, queue: &wgpu::Queue, p: &Value, audio: [[f32; 4]; 3]) -> Value {
    MONITOR.with_borrow_mut(|slot| {
        let session = p["session"].as_str().unwrap_or("");
        if p["close"] == true {
            if slot.as_ref().is_some_and(|s| s.session == session) {
                *slot = None;
            }
            return json!({});
        }
        let (req_w, req_h) = parse_preview_size(p);
        if slot.as_ref().is_none_or(|s| s.session != session || s.width != req_w || s.height != req_h) {
            let (request, rx) = sync_channel(1);
            let (tx, frame) = sync_channel(1);
            let d = device.clone();
            let q = queue.clone();
            std::thread::spawn(move || run(d, q, req_w, req_h, rx, tx));
            *slot = Some(Monitor {
                session: session.into(),
                width: req_w,
                height: req_h,
                request,
                frame,
            });
        }
        let monitor = slot.as_ref().unwrap();
        // `bytes`: the JPEG leaves as raw bytes (`jpeg_b64`, a Buffer with
        // reply_bytes) instead of base64 text, for a monitor that shows it
        // as a blob rather than a data URL.
        let as_bytes = p["bytes"] == true;
        let mut reply = match monitor.frame.try_recv() {
            Ok(Frame::Jpeg { revision, jpeg }) if as_bytes => json!({ "revision": revision, "jpeg_b64": crate::ipc_frames::outbound_bytes(jpeg) }),
            Ok(Frame::Jpeg { revision, jpeg }) => json!({ "revision": revision, "jpeg": base64::engine::general_purpose::STANDARD.encode(jpeg) }),
            Ok(Frame::Error { revision, error }) => json!({ "revision": revision, "error": error }),
            Err(_) => json!({}),
        };
        // The Studio's Audition bar (or an agent's test hit) may stand in for the master bands.
        let audio = audition_audio(p).unwrap_or(audio);
        let req = (p["revision"].as_u64().unwrap_or(0), p.get("scene").cloned(), audio);
        match monitor.request.try_send(req) {
            Ok(()) => reply["accepted"] = json!(true),
            Err(std::sync::mpsc::TrySendError::Disconnected(_)) => {
                *slot = None;
                reply["restart"] = json!(true);
            }
            _ => {}
        }
        reply
    })
}

/// `audio`: three rows of four numbers ([level, bass, mid, treble], [high, beat, phase, bpm], [centroid, kick, snare, active]).
pub(super) fn audition_audio(p: &Value) -> Option<[[f32; 4]; 3]> {
    let rows = p.get("audio")?.as_array()?;
    if rows.len() != 3 {
        return None;
    }
    let mut out = [[0f32; 4]; 3];
    for (dst, row) in out.iter_mut().zip(rows) {
        let row = row.as_array()?;
        for (d, x) in dst.iter_mut().zip(row) {
            *d = x.as_f64().filter(|n| n.is_finite()).unwrap_or(0.).clamp(-1e4, 1e4) as f32;
        }
    }
    Some(out)
}

#[cfg(test)]
mod audition_tests {
    #[test]
    fn audition_bands_stand_in_for_the_master_bands() {
        let p = serde_json::json!({ "audio": [[0.5, 1, 0, 0], [0, 1, 0.25, 120], [0, 1, 0, 1]] });
        assert_eq!(super::audition_audio(&p).unwrap()[2][1], 1.0);
        assert!(super::audition_audio(&serde_json::json!({})).is_none());
        assert!(super::audition_audio(&serde_json::json!({ "audio": [[1]] })).is_none());
    }
}

fn run(
    device: wgpu::Device,
    queue: wgpu::Queue,
    w: u32,
    h: u32,
    rx: Receiver<Request>,
    tx: SyncSender<Frame>,
) {
    let size = wgpu::Extent3d {
        width: w,
        height: h,
        depth_or_array_layers: 1,
    };
    let format = wgpu::TextureFormat::Rgba8Unorm;
    let mut layer = ForgeLayer::new(&device, &queue, size.width, size.height, format);
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("Studio draft"),
        size,
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let view = texture.create_view(&Default::default());
    let buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("Studio monitor"),
        size: (w * h * 4) as u64,
        usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    // Clear this worker thread's GPU object cache on exit (idle timeout, resize,
    // or close) so the ManuallyDrop thread-local does not pin the ForgeLayer's
    // textures and bind groups in VRAM forever.
    struct CacheGuard;
    impl Drop for CacheGuard {
        fn drop(&mut self) {
            crate::gpu_object_cache::clear_thread_cache();
        }
    }
    let _cache_guard = CacheGuard;

    let mut scene = None;
    let start = Instant::now();
    // Reused every frame: the packed RGB and the size the last JPEG needed.
    let mut rgb: Vec<u8> = Vec::with_capacity((w * h * 3) as usize);
    let mut jpeg_capacity = ((w * h) / 4).max(64 * 1024) as usize;
    let jpeg_quality: u8 = if w >= 960 { 93 } else { 87 };
    while let Ok((revision, update, audio)) = rx.recv_timeout(Duration::from_secs(5)) {
        crate::gpu_object_cache::begin_frame();
        if let Some(value) = update {
            scene = Some((revision, ForgeSceneDesc::from_params(&value)));
        }
        let Some((rev, desc)) = &scene else { continue };
        if *rev != revision {
            continue;
        }
        // Models a Media form shows: their meshes, uploaded by the app (forge_models.rs).
        for producer in &desc.producers {
            if let super::super::layer::Producer::Model { source_id, .. } = producer {
                if let Some(asset) = super::super::forge_models::get(source_id) {
                    layer.set_model_asset(&device, source_id, &asset);
                }
            }
        }
        let mut encoder = device.create_command_encoder(&Default::default());
        layer.render(
            &device,
            &queue,
            &mut encoder,
            &desc.clone().with_master_audio(audio),
            start.elapsed().as_secs_f32(),
            &view,
            None,
            None,
        );
        if let Some(error) = layer.splat_error.take() {
            let _ = tx.try_send(Frame::Error { revision, error });
            scene = None;
            continue;
        }
        encoder.copy_texture_to_buffer(
            texture.as_image_copy(),
            wgpu::TexelCopyBufferInfo {
                buffer: &buffer,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(w * 4),
                    rows_per_image: Some(h),
                },
            },
            size,
        );
        queue.submit([encoder.finish()]);
        buffer.slice(..).map_async(wgpu::MapMode::Read, |_| {});
        if device.poll(wgpu::PollType::wait_indefinitely()).is_err() {
            break;
        }
        let mut jpeg = Vec::with_capacity(jpeg_capacity);
        {
            let Ok(bytes) = buffer.slice(..).get_mapped_range() else {
                break;
            };
            rgb.clear();
            for p in bytes.chunks_exact(4) {
                rgb.extend_from_slice(&p[..3]);
            }
            if image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, jpeg_quality)
                .encode(&rgb, w, h, image::ExtendedColorType::Rgb8)
                .is_err()
            {
                break;
            }
        }
        buffer.unmap();
        jpeg_capacity = jpeg_capacity.max(jpeg.len());
        let _ = tx.try_send(Frame::Jpeg { revision, jpeg });
    }
}

#[cfg(test)]
mod monitor_tests {
    use serde_json::json;

    /// The private monitor answers with raw JPEG bytes when asked (`bytes`),
    /// and with base64 text otherwise (the Random judge and agent previews).
    #[test]
    fn the_monitor_sends_bytes_when_asked_and_text_otherwise() {
        let Some(gpu) = crate::ghost_forge::test_gpu() else { return };
        let audio = [[0f32; 4]; 3];
        let ask = |session: &str, bytes: bool, scene: bool| {
            let p = json!({ "session": session, "revision": 1, "bytes": bytes,
                // The cheapest scene: this checks the transport, not how fast
                // a look renders (a software adapter takes seconds per goo frame).
                "scene": if scene { json!({ "forge": { "producers": [] } }) } else { serde_json::Value::Null } });
            let p = if scene { p } else { let mut p = p; p.as_object_mut().unwrap().remove("scene"); p };
            super::poll(&gpu.device, &gpu.queue, &p, audio)
        };
        for (session, bytes, field) in [("bytes", true, "jpeg_b64"), ("text", false, "jpeg")] {
            // The scene goes along until the worker has taken it (as the Studio's monitor does).
            let mut sent = ask(session, bytes, true)["accepted"] == true;
            let start = std::time::Instant::now();
            let reply = loop {
                let reply = ask(session, bytes, !sent);
                sent = sent || reply["accepted"] == true;
                if reply.get(field).is_some() || start.elapsed() > std::time::Duration::from_secs(90) {
                    break reply;
                }
                std::thread::sleep(std::time::Duration::from_millis(30));
            };
            let value = reply.get(field).and_then(|v| v.as_str()).unwrap_or("");
            assert!(value.len() > 100, "{session}: {reply}");
            assert_eq!(reply.get(if bytes { "jpeg" } else { "jpeg_b64" }), None);
            super::poll(&gpu.device, &gpu.queue, &json!({ "session": session, "close": true }), audio);
        }
    }
}
