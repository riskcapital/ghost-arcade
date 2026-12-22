//! Refractive caustics: light that a spot sends through the glass and
//! liquid volumes, focused onto whatever lies beyond (`optics.caustics`).
//!
//! Per shadowed spot whose cone holds a glass volume that is in view, a
//! `PHOTONS`² grid of photons leaves the lamp, refracts into and out of the
//! volume's field (red, green and blue at their own index, so the light
//! splits), and lands:
//! - `Full`: on the nearest surface of last frame's depth along its new
//!   path (glass counts as clear there: it marks itself reactive), else on
//!   the stage floor;
//! - `Floor` (the Balanced tier): on the stage floor only.
//!
//! Each landing splats into a light-space map, one layer per shadow layer
//! (`MAP`², binding 8 of the lit frame), as photon density against an even
//! spread (1 = the lamp's own light), with the nearest landing's depth from
//! the lamp in alpha. `spot_radiance` adds it on surfaces at that depth (not
//! on everything else along the same ray), where the glass's shadow has
//! taken the direct light away.

use super::sdf_volume::{MARCH_WGSL, SdfVolume, VOLUME_STRUCT};
use super::{FRAME_PRELUDE, MAX_SHADOWED};

/// Photons per spot, each side (default High/Ultra = 256^2; Balanced = 128^2).
pub(crate) const PHOTONS: u32 = 256;
pub(crate) const PHOTONS_BALANCED: u32 = 128;
/// Caustic map texels per side (matches photon grid).
pub(crate) const MAP: u32 = 256;
pub(crate) const MAP_BALANCED: u32 = 128;
const MAP_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;
/// Fixed-point weight of one photon in the counts (bilinear, split four ways).
const ONE: f32 = 256.0;

/// What a scene asks for (`optics.caustics`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) enum CausticMode {
    #[default]
    Off,
    Floor,
    Full,
}

impl CausticMode {
    /// `"full"`, `"floor"`, `"off"`, or `"auto"` by the app's quality tier
    /// (`qualityTier`: high and ultra full, balanced floor, low off).
    pub(crate) fn parse(value: Option<&str>, tier: Option<&str>) -> Self {
        match value.map(str::trim) {
            Some("full") => Self::Full,
            Some("floor") => Self::Floor,
            Some("auto") => match tier {
                Some("low") => Self::Off,
                Some("balanced") => Self::Floor,
                _ => Self::Full,
            },
            _ => Self::Off,
        }
    }
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct SplatUniforms {
    inv_light: [[f32; 4]; 4],
    light: [[f32; 4]; 4],
    /// Lamp position, map layer.
    origin: [f32; 4],
    /// Mode (1 floor, 2 full), floor height, -, -.
    mode: [f32; 4],
}

const SPLAT: &str = r#"
struct Splat { inv_light: mat4x4f, light: mat4x4f, origin: vec4f, mode: vec4f };
@group(0) @binding(1) var<uniform> splat: Splat;
@group(0) @binding(2) var receivers: texture_2d<f32>;
@group(0) @binding(3) var<storage, read_write> counts: array<atomic<u32>>;

const PHOTONS: u32 = PHOTONS_N;
const MAP: u32 = MAP_N;

fn prev_screen(p: vec3f) -> vec3f {
    let c = frame.prev_view_proj * vec4f(p, 1.0);
    let n = c.xyz / max(c.w, 1e-5);
    return vec3f(n.x * 0.5 + 0.5, 0.5 - n.y * 0.5, select(n.z, 2.0, c.w <= 1e-5));
}

fn receiver_depth(uv: vec2f) -> f32 {
    let size = vec2i(textureDimensions(receivers));
    return textureLoad(receivers, clamp(vec2i(uv * vec2f(size)), vec2i(0), size - 1), 0).r;
}

// Where light leaving `e` along `d` lands: a surface of last frame's depth,
// else the floor. w < 0: nowhere.
fn land(e: vec3f, d: vec3f) -> vec4f {
    if (splat.mode.x > 1.5) {
        var t = 0.02;
        var last = 0.0;
        var step_len = 0.04;
        for (var i = 0; i < 24; i++) {
            let s = prev_screen(e + d * t);
            if (s.z <= 0.0 || s.z >= 1.0 || any(s.xy < vec2f(0.0)) || any(s.xy > vec2f(1.0))) { break; }
            if (s.z > receiver_depth(s.xy)) {
                var lo = last;
                var hi = t;
                for (var k = 0; k < 5; k++) {
                    let mid = 0.5 * (lo + hi);
                    let m = prev_screen(e + d * mid);
                    if (m.z > receiver_depth(m.xy)) { hi = mid; } else { lo = mid; }
                }
                let h = prev_screen(e + d * hi);
                if (linear_depth(h.z) - linear_depth(receiver_depth(h.xy)) < 0.1 + hi * 0.05) {
                    return vec4f(e + d * hi, 1.0);
                }
                break;
            }
            last = t;
            step_len *= 1.25;
            t += step_len;
        }
    }
    if (d.y < -1e-3) {
        let t = (splat.mode.y - e.y) / d.y;
        if (t > 0.0) { return vec4f(e + d * t, 1.0); }
    }
    return vec4f(0.0, 0.0, 0.0, -1.0);
}

fn deposit_rgb(p: vec3f, rgb: vec3f) {
    let c = splat.light * vec4f(p, 1.0);
    if (c.w <= 1e-5) { return; }
    let uv = c.xy / c.w * vec2f(0.5, -0.5) + 0.5;
    if (any(uv < vec2f(0.0)) || any(uv >= vec2f(1.0))) { return; }
    let f = uv * f32(MAP) - 0.5;
    let base = vec2i(floor(f));
    let w = fract(f);
    let layer = u32(splat.origin.w) * MAP * MAP;
    let texel = clamp(vec2i(uv * f32(MAP)), vec2i(0), vec2i(i32(MAP) - 1));
    atomicMax(&counts[(layer + u32(texel.y) * MAP + u32(texel.x)) * 4u + 3u], bitcast<u32>(max(1.0 - c.z / c.w, 1e-6)));
    for (var k = 0; k < 4; k++) {
        let o = vec2i(k & 1, k >> 1);
        let q = base + o;
        if (any(q < vec2i(0)) || any(q >= vec2i(i32(MAP)))) { continue; }
        let wk = select(1.0 - w.x, w.x, o.x == 1) * select(1.0 - w.y, w.y, o.y == 1) * ONE_W;
        let idx = (layer + u32(q.y) * MAP + u32(q.x)) * 4u;
        let r_add = u32(max(rgb.r * wk, 0.0) + 0.5);
        let g_add = u32(max(rgb.g * wk, 0.0) + 0.5);
        let b_add = u32(max(rgb.b * wk, 0.0) + 0.5);
        if (r_add > 0u) { atomicAdd(&counts[idx], r_add); }
        if (g_add > 0u) { atomicAdd(&counts[idx + 1u], g_add); }
        if (b_add > 0u) { atomicAdd(&counts[idx + 2u], b_add); }
    }
}

// 6-band CIE spectral dispersion weights (655nm red .. 440nm violet),
// normalized so summing all 6 bands equals vec3f(1.0, 1.0, 1.0) white light.
const SPECTRAL_OFFSETS: array<f32, 6> = array<f32, 6>(-1.0, -0.6, -0.2, 0.2, 0.6, 1.0);
const SPECTRAL_WEIGHTS: array<vec3f, 6> = array<vec3f, 6>(
    vec3f(0.52, 0.04, 0.00), // 655 nm deep red
    vec3f(0.38, 0.24, 0.00), // 610 nm orange-amber
    vec3f(0.10, 0.40, 0.02), // 565 nm yellow-green
    vec3f(0.00, 0.28, 0.16), // 520 nm emerald-cyan
    vec3f(0.00, 0.04, 0.44), // 480 nm azure-blue
    vec3f(0.00, 0.00, 0.38), // 440 nm indigo-violet
);

@compute @workgroup_size(8, 8)
fn splat_photons(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= PHOTONS || id.y >= PHOTONS) { return; }
    // R2 low-discrepancy stratified sub-texel offset removes grid moire on curved prisms.
    let seed = f32(id.x * 1973u + id.y * 9277u + 17u);
    let jitter = fract(vec2f(0.75487767, 0.56984029) * seed);
    let uv = (vec2f(id.xy) + mix(vec2f(0.15), vec2f(0.85), jitter)) / f32(PHOTONS);
    let far = splat.inv_light * vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.5, 1.0);
    let ro = splat.origin.xyz;
    let rd = normalize(far.xyz / far.w - ro);
    let span = box_hit(ro, rd);
    if (span.x >= span.y) { return; }
    let t = march(ro, rd, span.x, span.y, 96);
    if (t < 0.0) { return; }
    let p = ro + rd * t;
    let n = sdf_normal(p);
    let vox = vol.bmin.w * vol.mill_scale.y;
    let ior = max(vol.glass.x, 1.01);
    let disp = vol.glass.y * 6.0;
    let tint = max(exp(-vol.absorb.rgb * 0.35), vec3f(0.05));

    // Reflective caustic bounce (Fresnel-weighted specular reflection off curved surface)
    let fres = 0.04 + 0.96 * pow(1.0 - clamp(dot(-rd, n), 0.0, 1.0), 5.0);
    if (fres > 0.08 && splat.mode.z > 0.5) {
        let refl = reflect(rd, n);
        let rhit = land(p + n * vox * 1.5, refl);
        if (rhit.w > 0.0) {
            deposit_rgb(rhit.xyz, vec3f(fres * splat.mode.z));
        }
    }

    // 6-band spectral refraction through the volume with 1-bounce TIR prism recovery.
    let bands = select(3u, 6u, disp > 0.002);
    for (var b = 0u; b < bands; b++) {
        let idx = select(b * 2u, b, bands == 6u);
        let eta = ior + SPECTRAL_OFFSETS[idx] * disp;
        let into = refract(rd, n, 1.0 / eta);
        if (dot(into, into) < 0.5) { continue; }
        var cur_dir = into;
        var cur_start = p - n * vox * 0.5;
        var cur_exit = cur_start;
        var out_n = n;
        var leave = vec3f(0.0);
        var atten = 1.0;
        for (var bounce = 0; bounce < 2; bounce++) {
            var tt = vox;
            for (var i = 0; i < 56; i++) {
                let s = sdf(cur_start + cur_dir * tt);
                if (s > 0.0) { break; }
                tt += max(-s, vox * 0.5);
            }
            cur_exit = cur_start + cur_dir * tt;
            out_n = sdf_normal(cur_exit);
            leave = refract(cur_dir, -out_n, eta);
            if (dot(leave, leave) >= 0.5) {
                break;
            }
            // Total Internal Reflection: reflect inside the prism and march to the next facet.
            cur_dir = reflect(cur_dir, -out_n);
            cur_start = cur_exit - out_n * vox * 0.6;
            atten *= 0.82;
        }
        if (dot(leave, leave) < 0.5) { continue; }
        let hit = land(cur_exit + leave * vox, leave);
        if (hit.w > 0.0) {
            let w_rgb = select(vec3f(1.0 / 3.0), SPECTRAL_WEIGHTS[b], bands == 6u) * tint * atten;
            deposit_rgb(hit.xyz, w_rgb);
        }
    }
}

@group(0) @binding(4) var map_out: texture_storage_2d<rgba16float, write>;

// Density against an even spread: one photon per texel is the lamp's own light.
@compute @workgroup_size(8, 8)
fn resolve(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= MAP || id.y >= MAP) { return; }
    let layer = u32(splat.origin.w) * MAP * MAP;
    let norm = f32(MAP * MAP) / (f32(PHOTONS * PHOTONS) * ONE_W);
    var sum = vec3f(0.0);
    var weight = 0.0;
    var nearest = 0u;
    // A small tent: photon noise, not the focus, is what it smooths.
    for (var y = -1; y <= 1; y++) {
        for (var x = -1; x <= 1; x++) {
            let q = vec2i(id.xy) + vec2i(x, y);
            if (any(q < vec2i(0)) || any(q >= vec2i(i32(MAP)))) { continue; }
            let w = select(0.5, 1.0, x == 0 && y == 0) * select(0.5, 1.0, x == 0 || y == 0);
            let i = (layer + u32(q.y) * MAP + u32(q.x)) * 4u;
            sum += vec3f(f32(atomicLoad(&counts[i])), f32(atomicLoad(&counts[i + 1u])), f32(atomicLoad(&counts[i + 2u]))) * w;
            nearest = max(nearest, atomicLoad(&counts[i + 3u]));
            weight += w;
        }
    }
    let depth = select(1.0, 1.0 - bitcast<f32>(nearest), nearest > 0u);
    textureStore(map_out, vec2i(id.xy), vec4f(sum / weight * norm, depth));
}
"#;

/// Last frame's depth with glass made clear (what caustics may land on),
/// built from the depth and the reactive mark in normal/roughness alpha.
const RECEIVERS: &str = r#"
@group(0) @binding(0) var depth: texture_depth_2d;
@group(0) @binding(1) var norm_rough: texture_2d<f32>;
@group(0) @binding(2) var out: texture_storage_2d<r32float, write>;

@compute @workgroup_size(8, 8)
fn receivers(@builtin(global_invocation_id) id: vec3u) {
    let size = textureDimensions(out);
    if (id.x >= size.x || id.y >= size.y) { return; }
    let p = vec2i(id.xy);
    let glass = textureLoad(norm_rough, p, 0).w > 1.5;
    textureStore(out, p, vec4f(select(textureLoad(depth, p, 0), 1.0, glass), 0.0, 0.0, 1.0));
}
"#;

/// One spot's caustics this frame: its shadow layer (= map layer), its
/// light matrix and lamp.
#[derive(Clone, Copy, Debug)]
pub(crate) struct CausticSpot {
    pub(crate) layer: usize,
    pub(crate) view_proj: super::camera::Mat4,
    pub(crate) position: [f32; 3],
}

pub(crate) struct Caustics {
    splat_layout: wgpu::BindGroupLayout,
    splat: wgpu::ComputePipeline,
    resolve: wgpu::ComputePipeline,
    receivers_layout: wgpu::BindGroupLayout,
    receivers_pipeline: wgpu::ComputePipeline,
    counts: wgpu::Buffer,
    _map: wgpu::Texture,
    /// Every layer, for the lit frame's binding 8.
    pub(crate) view: wgpu::TextureView,
    layers: Vec<wgpu::TextureView>,
    receivers: (wgpu::Texture, wgpu::TextureView),
    /// The receivers hold a real frame (built after the last one).
    pub(crate) receivers_valid: bool,
    /// Persistent per-shadow-layer uniform buffers (zero per-frame churn).
    spot_bufs: Vec<wgpu::Buffer>,
    /// Active caustic grid size (128 Balanced, 256 High/Ultra).
    grid: u32,
}

impl Caustics {
    pub(crate) fn new(device: &wgpu::Device, volume_layout: &wgpu::BindGroupLayout, width: u32, height: u32) -> Self {
        Self::with_grid(device, volume_layout, width, height, MAP)
    }

    pub(crate) fn with_grid(device: &wgpu::Device, volume_layout: &wgpu::BindGroupLayout, width: u32, height: u32, grid: u32) -> Self {
        let grid = grid.clamp(MAP_BALANCED, MAP);
        let cs = wgpu::ShaderStages::COMPUTE;
        let entry = |binding, ty| wgpu::BindGroupLayoutEntry { binding, visibility: cs, ty, count: None };
        let tex = |sample_type| wgpu::BindingType::Texture { sample_type, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false };
        let storage = |format| wgpu::BindingType::StorageTexture { access: wgpu::StorageTextureAccess::WriteOnly, format, view_dimension: wgpu::TextureViewDimension::D2 };
        let splat_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Caustics"),
            entries: &[
                super::uniform_layout_entry(0, cs),
                super::uniform_layout_entry(1, cs),
                entry(2, tex(wgpu::TextureSampleType::Float { filterable: false })),
                entry(3, wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: false }, has_dynamic_offset: false, min_binding_size: None }),
                entry(4, storage(MAP_FORMAT)),
            ],
        });
        let source = format!("{FRAME_PRELUDE}{VOLUME_STRUCT}{MARCH_WGSL}{}", SPLAT
            .replace("PHOTONS_N", &format!("{grid}u"))
            .replace("MAP_N", &format!("{grid}u"))
            .replace("ONE_W", &format!("{ONE:.1}")));
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("Forge Caustics"), source: wgpu::ShaderSource::Wgsl(source.into()) });
        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: None,
            bind_group_layouts: &[Some(&splat_layout), Some(volume_layout)],
            immediate_size: 0,
        });
        let compute = |module: &wgpu::ShaderModule, layout: &wgpu::PipelineLayout, entry: &str| device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some(entry),
            layout: Some(layout),
            module,
            entry_point: Some(entry),
            compilation_options: Default::default(),
            cache: None,
        });
        let splat = compute(&module, &layout, "splat_photons");
        let resolve = compute(&module, &layout, "resolve");
        let receivers_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Caustic Receivers"),
            entries: &[
                entry(0, tex(wgpu::TextureSampleType::Depth)),
                entry(1, tex(wgpu::TextureSampleType::Float { filterable: false })),
                entry(2, storage(wgpu::TextureFormat::R32Float)),
            ],
        });
        let receivers_module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("Forge Caustic Receivers"), source: wgpu::ShaderSource::Wgsl(RECEIVERS.into()) });
        let receivers_pipeline = compute(&receivers_module, &device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: None,
            bind_group_layouts: &[Some(&receivers_layout)],
            immediate_size: 0,
        }), "receivers");
        let counts = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge Caustic Counts"),
            size: u64::from(grid * grid * 4 * MAX_SHADOWED as u32) * 4,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let map = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Forge Caustic Maps"),
            size: wgpu::Extent3d { width: grid, height: grid, depth_or_array_layers: MAX_SHADOWED as u32 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: MAP_FORMAT,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::STORAGE_BINDING,
            view_formats: &[],
        });
        let spot_bufs = (0..MAX_SHADOWED)
            .map(|_| device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("Forge Caustic Spot"),
                size: std::mem::size_of::<SplatUniforms>() as u64,
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            }))
            .collect();
        let view = map.create_view(&wgpu::TextureViewDescriptor { dimension: Some(wgpu::TextureViewDimension::D2Array), ..Default::default() });
        let layers = (0..MAX_SHADOWED as u32)
            .map(|layer| map.create_view(&wgpu::TextureViewDescriptor {
                dimension: Some(wgpu::TextureViewDimension::D2),
                base_array_layer: layer,
                array_layer_count: Some(1),
                ..Default::default()
            }))
            .collect();
        let receivers = {
            let texture = device.create_texture(&wgpu::TextureDescriptor {
                label: Some("Forge Caustic Receivers"),
                size: wgpu::Extent3d { width: width.max(1), height: height.max(1), depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::R32Float,
                usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::STORAGE_BINDING,
                view_formats: &[],
            });
            let view = texture.create_view(&Default::default());
            (texture, view)
        };
        Self { splat_layout, splat, resolve, receivers_layout, receivers_pipeline, counts, _map: map, view, layers, receivers, receivers_valid: false, spot_bufs, grid }
    }

    /// Splat this frame's photons for `spots` through `volumes` and resolve
    /// their maps (after the frame uniforms are written, before surfaces).
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn encode(
        &self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        frame: &wgpu::Buffer,
        spots: &[CausticSpot],
        volumes: &[&SdfVolume],
        mode: CausticMode,
        floor: f32,
    ) {
        if spots.is_empty() || volumes.is_empty() || mode == CausticMode::Off {
            return;
        }
        let full = mode == CausticMode::Full && self.receivers_valid;
        let timing = crate::pass_timing::slot("forge-caustics");
        encoder.clear_buffer(&self.counts, 0, None);
        let groups: Vec<_> = spots
            .iter()
            .enumerate()
            .map(|(idx, spot)| {
                let uniforms = SplatUniforms {
                    inv_light: super::camera::inverse(&spot.view_proj),
                    light: spot.view_proj,
                    origin: [spot.position[0], spot.position[1], spot.position[2], spot.layer as f32],
                    // mode.z = reflective caustic bounce strength (active on Full mode).
                    mode: [if full { 2.0 } else { 1.0 }, floor, if full { 0.85 } else { 0.0 }, 0.0],
                };
                let buf = &self.spot_bufs[idx.min(self.spot_bufs.len() - 1)];
                queue.write_buffer(buf, 0, bytemuck::bytes_of(&uniforms));
                crate::gpu_object_cache::bind_group(device, None, &self.splat_layout, &[
                    wgpu::BindGroupEntry { binding: 0, resource: frame.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 1, resource: buf.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::TextureView(&self.receivers.1) },
                    wgpu::BindGroupEntry { binding: 3, resource: self.counts.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 4, resource: wgpu::BindingResource::TextureView(&self.layers[spot.layer.min(self.layers.len() - 1)]) },
                ])
            })
            .collect();
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Forge Caustics"), timestamp_writes: crate::pass_timing::compute_writes(&timing) });
        pass.set_pipeline(&self.splat);
        for group in &groups {
            pass.set_bind_group(0, group, &[]);
            for volume in volumes {
                pass.set_bind_group(1, &volume.group, &[]);
                pass.dispatch_workgroups(self.grid.div_ceil(8), self.grid.div_ceil(8), 1);
            }
        }
        pass.set_pipeline(&self.resolve);
        for group in &groups {
            pass.set_bind_group(0, group, &[]);
            pass.set_bind_group(1, &volumes[0].group, &[]);
            pass.dispatch_workgroups(self.grid.div_ceil(8), self.grid.div_ceil(8), 1);
        }
    }

    /// Next frame's receivers: this frame's depth with glass made clear.
    pub(crate) fn encode_receivers(&mut self, device: &wgpu::Device, encoder: &mut wgpu::CommandEncoder, depth: &wgpu::TextureView, norm_rough: &wgpu::TextureView) {
        let group = crate::gpu_object_cache::bind_group(device, None, &self.receivers_layout, &[
            wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(depth) },
            wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(norm_rough) },
            wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::TextureView(&self.receivers.1) },
        ]);
        let size = self.receivers.0.size();
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Forge Caustic Receivers"), timestamp_writes: None });
        pass.set_pipeline(&self.receivers_pipeline);
        pass.set_bind_group(0, &group, &[]);
        pass.dispatch_workgroups(size.width.div_ceil(8), size.height.div_ceil(8), 1);
        self.receivers_valid = true;
    }
}

/// Does a spot (its light matrix) see the box `min`..`max`, and does the
/// camera (`view_proj`)? Corners inside both clip volumes, or the box
/// straddling them, count.
pub(crate) fn box_in_view(min: [f32; 3], max: [f32; 3], light: &super::camera::Mat4, camera: &super::camera::Mat4) -> bool {
    let corners: Vec<[f32; 3]> = (0..8).map(|i| [if i & 1 == 0 { min[0] } else { max[0] }, if i & 2 == 0 { min[1] } else { max[1] }, if i & 4 == 0 { min[2] } else { max[2] }]).collect();
    let visible = |m: &super::camera::Mat4| {
        let clip: Vec<[f32; 4]> = corners.iter().map(|&c| super::camera::transform_point(m, c)).collect();
        // Not entirely beyond any one clip plane.
        let outside = |f: &dyn Fn(&[f32; 4]) -> bool| clip.iter().all(f);
        !(outside(&|c| c[0] < -c[3]) || outside(&|c| c[0] > c[3]) || outside(&|c| c[1] < -c[3]) || outside(&|c| c[1] > c[3]) || outside(&|c| c[3] <= 0.0))
    };
    visible(light) && visible(camera)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn auto_caustics_follow_the_quality_tier_and_scenes_keep_none() {
        assert_eq!(CausticMode::parse(None, Some("ultra")), CausticMode::Off);
        assert_eq!(CausticMode::parse(Some("auto"), Some("ultra")), CausticMode::Full);
        assert_eq!(CausticMode::parse(Some("auto"), Some("high")), CausticMode::Full);
        assert_eq!(CausticMode::parse(Some("auto"), Some("balanced")), CausticMode::Floor);
        assert_eq!(CausticMode::parse(Some("auto"), Some("low")), CausticMode::Off);
        assert_eq!(CausticMode::parse(Some("floor"), Some("ultra")), CausticMode::Floor);
    }

    #[test]
    fn only_spots_that_light_a_box_in_view_pay() {
        use super::super::camera::{look_at, mul, perspective};
        let cam = mul(&perspective(0.8, 1.0, 0.1, 50.0), &look_at([0.0, 1.0, 5.0], [0.0, 1.0, 0.0], [0.0, 1.0, 0.0]));
        let toward = mul(&perspective(0.6, 1.0, 0.2, 60.0), &look_at([0.0, 4.0, 2.0], [0.0, 1.0, 0.0], [0.0, 1.0, 0.0]));
        let away = mul(&perspective(0.6, 1.0, 0.2, 60.0), &look_at([0.0, 4.0, 2.0], [0.0, 4.0, 10.0], [0.0, 1.0, 0.0]));
        let glass = ([-0.5, 0.5, -0.5], [0.5, 1.5, 0.5]);
        assert!(box_in_view(glass.0, glass.1, &toward, &cam));
        assert!(!box_in_view(glass.0, glass.1, &away, &cam));
        let behind_camera = ([-0.5, 0.5, 8.0], [0.5, 1.5, 9.0]);
        assert!(!box_in_view(behind_camera.0, behind_camera.1, &toward, &cam));
    }
}
