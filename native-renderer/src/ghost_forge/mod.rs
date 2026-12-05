//! Ghost Forge: the shared 3D HDR frame (linear colour, depth, normals with
//! roughness, velocity) and the physical cinema optics that finish it.
//!
//! Every 3D producer (models, particles, SDFs, splats, LiDAR meshes) draws
//! into one `gbuffer::FrameTargets`, so they share depth. `volumetrics` adds
//! froxel fog lit by spot lights through their shadow maps, and `optics`
//! turns the HDR frame into the picture: depth of field, motion blur,
//! bloom with an anamorphic streak and chromatic dispersion, AgX and a
//! blue-noise dither.
//!
//! Plain wgpu (device, queue, encoder), so a test renders it headless and the
//! core can drive it from any layer. Not wired to a layer yet: the look is
//! approved from stills first.
#![allow(dead_code)]

pub(crate) mod camera;
pub(crate) mod gbuffer;
pub(crate) mod optics;
pub(crate) mod volumetrics;

#[cfg(test)]
mod stills;

/// A headless device on the platform's own backend (Metal, D3D12, Vulkan),
/// falling back to its software adapter (WARP, lavapipe) on a GPU-less CI
/// runner. Asks for adapter format features when offered (R16Float storage).
/// Validation errors are collected rather than panicking, so a test can
/// assert there were none.
#[cfg(test)]
pub(crate) struct TestGpu {
    pub(crate) device: wgpu::Device,
    pub(crate) queue: wgpu::Queue,
    pub(crate) adapter: wgpu::Adapter,
    pub(crate) errors: std::sync::Arc<std::sync::Mutex<Vec<String>>>,
}

#[cfg(test)]
pub(crate) fn test_gpu() -> Option<TestGpu> {
    let mut descriptor = wgpu::InstanceDescriptor::new_without_display_handle();
    descriptor.backends = if cfg!(target_os = "windows") {
        wgpu::Backends::DX12
    } else if cfg!(target_vendor = "apple") {
        wgpu::Backends::METAL
    } else {
        wgpu::Backends::VULKAN
    };
    let instance = wgpu::Instance::new(descriptor);
    let adapter = [false, true].into_iter().find_map(|fallback| {
        pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::HighPerformance,
            force_fallback_adapter: fallback,
            compatible_surface: None,
            apply_limit_buckets: false,
        }))
        .ok()
    })?;
    let info = adapter.get_info();
    eprintln!("[ghost-forge test] adapter {} ({:?}, {:?})", info.name, info.backend, info.device_type);
    let wanted = wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES
        | wgpu::Features::FLOAT32_FILTERABLE
        | wgpu::Features::INDIRECT_FIRST_INSTANCE;
    let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor {
        label: Some("Ghost Forge Test Device"),
        required_features: adapter.features() & wanted,
        required_limits: adapter.limits(),
        ..Default::default()
    }))
    .ok()?;
    let errors = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
    let sink = errors.clone();
    device.on_uncaptured_error(std::sync::Arc::new(move |error: wgpu::Error| {
        sink.lock().unwrap().push(error.to_string());
    }));
    Some(TestGpu { device, queue, adapter, errors })
}

/// Read a texture's level 0 (2D, or every slice of a volume) back to bytes,
/// rows packed tightly.
#[cfg(test)]
pub(crate) fn read_texture(gpu: &TestGpu, texture: &wgpu::Texture, bytes_per_texel: u32) -> Vec<u8> {
    let size = texture.size();
    let row = size.width * bytes_per_texel;
    let padded = row.div_ceil(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT) * wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
    let layers = size.depth_or_array_layers;
    let buffer = gpu.device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("Ghost Forge Test Readback"),
        size: (padded * size.height * layers) as u64,
        usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    let mut encoder = gpu.device.create_command_encoder(&Default::default());
    encoder.copy_texture_to_buffer(
        texture.as_image_copy(),
        wgpu::TexelCopyBufferInfo {
            buffer: &buffer,
            layout: wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(padded),
                rows_per_image: Some(size.height),
            },
        },
        size,
    );
    gpu.queue.submit([encoder.finish()]);
    buffer.slice(..).map_async(wgpu::MapMode::Read, |_| {});
    let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
    let mapped = buffer.slice(..).get_mapped_range().expect("mapped readback");
    let mut out = Vec::with_capacity((row * size.height * layers) as usize);
    for chunk in mapped.chunks(padded as usize) {
        out.extend_from_slice(&chunk[..row as usize]);
    }
    out
}

/// IEEE half to f32.
#[cfg(test)]
pub(crate) fn half_to_f32(bits: u16) -> f32 {
    let sign = if bits & 0x8000 != 0 { -1.0 } else { 1.0 };
    let exponent = ((bits >> 10) & 0x1f) as i32;
    let mantissa = (bits & 0x3ff) as f32;
    match exponent {
        0 => sign * mantissa * 2f32.powi(-24),
        31 => if mantissa == 0.0 { sign * f32::INFINITY } else { f32::NAN },
        _ => sign * (1.0 + mantissa / 1024.0) * 2f32.powi(exponent - 15),
    }
}
