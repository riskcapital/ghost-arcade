//! One private, demand-driven Studio monitor. Never attach it to the program graph.
//! Polls do not block the render loop on readback or JPEG encoding.
use super::super::layer::{ForgeLayer, ForgeSceneDesc};
use base64::Engine;
use serde_json::{json, Value};
use std::sync::mpsc::{sync_channel, Receiver, SyncSender};
use std::time::{Duration, Instant};

/// Editing resolution: 640 × 360 (rows are 2560 bytes, a multiple of 256).
const W: u32 = 640;
const H: u32 = 360;
// Master bands travel on every poll, including frames without a graph edit.
type Request = (u64, Option<Value>, [[f32; 4]; 3]);

struct Monitor {
    session: String,
    request: SyncSender<Request>,
    frame: Receiver<Value>,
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
        if slot.as_ref().is_none_or(|s| s.session != session) {
            let (request, rx) = sync_channel(1);
            let (tx, frame) = sync_channel(1);
            let d = device.clone();
            let q = queue.clone();
            std::thread::spawn(move || run(d, q, rx, tx));
            *slot = Some(Monitor {
                session: session.into(),
                request,
                frame,
            });
        }
        let monitor = slot.as_ref().unwrap();
        let mut reply = monitor.frame.try_recv().unwrap_or_else(|_| json!({}));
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
    rx: Receiver<Request>,
    tx: SyncSender<Value>,
) {
    let size = wgpu::Extent3d {
        width: W,
        height: H,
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
        size: (W * H * 4) as u64,
        usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    let mut scene = None;
    let start = Instant::now();
    while let Ok((revision, update, audio)) = rx.recv_timeout(Duration::from_secs(5)) {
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
            let _ = tx.try_send(json!({"revision":revision,"error":error}));
            scene = None;
            continue;
        }
        encoder.copy_texture_to_buffer(
            texture.as_image_copy(),
            wgpu::TexelCopyBufferInfo {
                buffer: &buffer,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(W * 4),
                    rows_per_image: Some(H),
                },
            },
            size,
        );
        queue.submit([encoder.finish()]);
        buffer.slice(..).map_async(wgpu::MapMode::Read, |_| {});
        if device.poll(wgpu::PollType::wait_indefinitely()).is_err() {
            break;
        }
        let mut jpeg = Vec::new();
        {
            let Ok(bytes) = buffer.slice(..).get_mapped_range() else {
                break;
            };
            let rgb: Vec<u8> = bytes
                .chunks_exact(4)
                .flat_map(|p| [p[0], p[1], p[2]])
                .collect();
            if image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 87)
                .encode(&rgb, W, H, image::ExtendedColorType::Rgb8)
                .is_err()
            {
                break;
            }
        }
        buffer.unmap();
        let _=tx.try_send(json!({"revision":revision,"jpeg":base64::engine::general_purpose::STANDARD.encode(jpeg)}));
    }
}
