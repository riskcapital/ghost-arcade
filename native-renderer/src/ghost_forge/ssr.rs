//! Screen-space reflections for glossy metal and lacquer (`optics.ssr`).
//!
//! The forge shades forward, so a reflection is traced where it is lit: the
//! mesh shader (gbuffer.rs `ssr_trace`) marches the reflected ray through
//! last frame's picture and depth (reprojected with the previous camera),
//! and a hit replaces the studio environment it would otherwise reflect,
//! weighted by the very split-sum Fresnel the environment had. Misses,
//! screen edges, rays toward the camera and rough surfaces fade back to the
//! environment, and temporal AA settles what noise is left.
//!
//! Here: the Hi-Z pyramid (min depth, 6 levels) built from last frame's
//! depth before this frame's G-buffer clears it, and the binding of last
//! frame's picture.

use super::gbuffer::target_texture;

pub(crate) const HIZ_LEVELS: u32 = 6;
const HIZ_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::R32Float;

const HIZ_SHADER: &str = r#"
@group(0) @binding(0) var src_depth: texture_depth_2d;
@group(0) @binding(1) var src_level: texture_2d<f32>;
@group(0) @binding(2) var dst: texture_storage_2d<r32float, write>;
@group(0) @binding(3) var<uniform> first: vec4u;

@compute @workgroup_size(8, 8)
fn build(@builtin(global_invocation_id) id: vec3u) {
    let size = textureDimensions(dst);
    if (id.x >= size.x || id.y >= size.y) { return; }
    let p = vec2i(id.xy);
    if (first.x == 1u) {
        textureStore(dst, p, vec4f(textureLoad(src_depth, p, 0), 0.0, 0.0, 1.0));
        return;
    }
    // The nearest of the 2x2 below (and the odd row/column at an edge).
    let src = vec2i(textureDimensions(src_level)) - 1;
    let b = p * 2;
    var d = min(min(textureLoad(src_level, min(b, src), 0).r, textureLoad(src_level, min(b + vec2i(1, 0), src), 0).r),
                min(textureLoad(src_level, min(b + vec2i(0, 1), src), 0).r, textureLoad(src_level, min(b + vec2i(1, 1), src), 0).r));
    if ((src.x & 1) == 0 && b.x + 2 == src.x) { d = min(d, min(textureLoad(src_level, vec2i(src.x, b.y), 0).r, textureLoad(src_level, vec2i(src.x, min(b.y + 1, src.y)), 0).r)); }
    if ((src.y & 1) == 0 && b.y + 2 == src.y) { d = min(d, min(textureLoad(src_level, vec2i(b.x, src.y), 0).r, textureLoad(src_level, vec2i(min(b.x + 1, src.x), src.y), 0).r)); }
    textureStore(dst, p, vec4f(d, 0.0, 0.0, 1.0));
}
"#;

/// The reflection trace, for the mesh shader (group 1, bindings 3 and 4).
/// `frame.taa.w`: reflection strength (0 off).
pub(crate) const SSR_WGSL: &str = r#"
@group(1) @binding(3) var ssr_color: texture_2d<f32>;
@group(1) @binding(4) var ssr_depth: texture_2d<f32>;

fn ssr_prev_screen(p: vec3f) -> vec3f {
    let c = frame.prev_view_proj * vec4f(p, 1.0);
    let n = c.xyz / max(c.w, 1e-5);
    return vec3f(n.x * 0.5 + 0.5, 0.5 - n.y * 0.5, select(n.z, 2.0, c.w <= 1e-5));
}

fn ssr_scene_depth(uv: vec2f, level: i32) -> f32 {
    let size = vec2i(textureDimensions(ssr_depth, level));
    return textureLoad(ssr_depth, clamp(vec2i(uv * vec2f(size)), vec2i(0), size - 1), level).r;
}

/// Last frame's radiance along `r` from `world` with roughness-aware cone
/// prefiltering (0: fall back to environment). Adaptive 24-step Hi-Z march
/// with 6-step binary refinement, followed by a distance- & roughness-scaled
/// 5-tap rotated Vogel-disk cone filter so contact reflections stay razor sharp
/// at the base and soften physically with distance & surface roughness.
fn ssr_trace(world: vec3f, n: vec3f, r: vec3f, rough: f32) -> vec4f {
    let strength = frame.taa.w;
    if (strength <= 0.0) { return vec4f(0.0); }
    // Toward the camera there is nothing on screen to reflect.
    let to_cam = normalize(frame.cam_pos.xyz - world);
    let facing = 1.0 - smoothstep(0.35, 0.8, dot(r, to_cam));
    if (facing <= 0.0) { return vec4f(0.0); }
    let full = vec2f(textureDimensions(ssr_depth, 0));
    let origin = world + n * 0.01;
    let start = ssr_prev_screen(origin);
    // Per-pixel, per-frame start offset so temporal AA resolves fine contacts cleanly.
    let jitter = hash3(vec3f(floor(world * 731.0) + vec3f(frame.misc.z * 0.618)));
    var step_len = 0.042;
    var t = 0.018 + step_len * jitter;
    var last_t = 0.0;
    var hit = -1.0;
    var prev_s = start;
    for (var i = 0; i < 24; i++) {
        let s = ssr_prev_screen(origin + r * t);
        if (s.z <= 0.0 || s.z >= 1.0 || any(s.xy < vec2f(0.0)) || any(s.xy > vec2f(1.0))) { break; }
        let px = length((s.xy - prev_s.xy) * full);
        let level = clamp(i32(log2(max(px, 1.0))), 0, 5);
        let nearest = ssr_scene_depth(s.xy, level);
        if (s.z > nearest) {
            // Something may be crossed in this step: bisect at full res (6 steps).
            var lo = last_t;
            var hi = t;
            for (var k = 0; k < 6; k++) {
                let mid = 0.5 * (lo + hi);
                let m = ssr_prev_screen(origin + r * mid);
                if (m.z > ssr_scene_depth(m.xy, 0)) { hi = mid; } else { lo = mid; }
            }
            let h = ssr_prev_screen(origin + r * hi);
            let gap = linear_depth(h.z) - linear_depth(ssr_scene_depth(h.xy, 0));
            if (gap < 0.09 + hi * 0.045) { hit = hi; prev_s = h; }
            break;
        }
        last_t = t;
        prev_s = s;
        step_len *= 1.18;
        t += step_len;
    }
    if (hit < 0.0) { return vec4f(0.0); }
    let uv = prev_s.xy;
    let edge = 1.0 - smoothstep(0.80, 1.0, max(abs(uv.x * 2.0 - 1.0), abs(uv.y * 2.0 - 1.0)));
    // Roughness-aware cone filter: tight at contact base (`hit ~ 0`),
    // widening smoothly with both hit distance and `rough^2`.
    let cone_px = clamp(hit * rough * rough * 28.0, 0.0, 6.5);
    var color = max(textureSampleLevel(ssr_color, base_smp, uv, 0.0).rgb, vec3f(0.0));
    if (cone_px > 0.35) {
        let texel = 1.0 / max(full, vec2f(1.0));
        let ang = jitter * 6.2831853;
        let ca = cos(ang);
        let sa = sin(ang);
        let r1 = vec2f(ca, sa) * (cone_px * 0.65) * texel;
        let r2 = vec2f(-sa, ca) * (cone_px * 0.65) * texel;
        let r3 = vec2f(ca - sa, sa + ca) * (cone_px * 0.707) * texel;
        let r4 = vec2f(-ca - sa, -sa + ca) * (cone_px * 0.707) * texel;
        let c1 = max(textureSampleLevel(ssr_color, base_smp, clamp(uv + r1, vec2f(0.001), vec2f(0.999)), 0.0).rgb, vec3f(0.0));
        let c2 = max(textureSampleLevel(ssr_color, base_smp, clamp(uv - r1, vec2f(0.001), vec2f(0.999)), 0.0).rgb, vec3f(0.0));
        let c3 = max(textureSampleLevel(ssr_color, base_smp, clamp(uv + r2, vec2f(0.001), vec2f(0.999)), 0.0).rgb, vec3f(0.0));
        let c4 = max(textureSampleLevel(ssr_color, base_smp, clamp(uv + r3, vec2f(0.001), vec2f(0.999)), 0.0).rgb, vec3f(0.0));
        let c5 = max(textureSampleLevel(ssr_color, base_smp, clamp(uv + r4, vec2f(0.001), vec2f(0.999)), 0.0).rgb, vec3f(0.0));
        color = (color * 1.4 + c1 + c2 + c3 + c4 + c5) / 6.4;
    }
    let peak = max(color.r, max(color.g, color.b));
    color *= min(1.0, 14.0 / max(peak, 1e-4));
    let far = 1.0 - smoothstep(6.5, 13.5, hit);
    return vec4f(max(color, vec3f(0.0)), clamp(strength * facing * edge * far, 0.0, 1.0));
}
"#;

/// Last frame's depth as a min pyramid, for the reflection trace.
pub(crate) struct HiZ {
    pipeline: wgpu::ComputePipeline,
    layout: wgpu::BindGroupLayout,
    _texture: wgpu::Texture,
    pub(crate) view: wgpu::TextureView,
    levels: Vec<wgpu::TextureView>,
    first_yes: wgpu::Buffer,
    first_no: wgpu::Buffer,
    width: u32,
    height: u32,
    /// The pyramid holds a real frame (not the first one's empty depth).
    pub(crate) valid: bool,
    /// Every level (reflections); otherwise only the first, full-size one
    /// (what contact shadows read).
    pub(crate) full: bool,
}

impl HiZ {
    pub(crate) fn new(device: &wgpu::Device, width: u32, height: u32) -> Self {
        use wgpu::util::DeviceExt;
        let entry = |binding, ty| wgpu::BindGroupLayoutEntry { binding, visibility: wgpu::ShaderStages::COMPUTE, ty, count: None };
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge HiZ"),
            entries: &[
                entry(0, wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Depth, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false }),
                entry(1, wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: false }, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false }),
                entry(2, wgpu::BindingType::StorageTexture { access: wgpu::StorageTextureAccess::WriteOnly, format: HIZ_FORMAT, view_dimension: wgpu::TextureViewDimension::D2 }),
                super::uniform_layout_entry(3, wgpu::ShaderStages::COMPUTE),
            ],
        });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("Forge HiZ"), source: wgpu::ShaderSource::Wgsl(HIZ_SHADER.into()) });
        let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("Forge HiZ"),
            layout: Some(&device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: None, bind_group_layouts: &[Some(&layout)], immediate_size: 0 })),
            module: &module,
            entry_point: Some("build"),
            compilation_options: Default::default(),
            cache: None,
        });
        let texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Forge HiZ"),
            size: wgpu::Extent3d { width: width.max(1), height: height.max(1), depth_or_array_layers: 1 },
            mip_level_count: HIZ_LEVELS,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: HIZ_FORMAT,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::STORAGE_BINDING,
            view_formats: &[],
        });
        let levels = (0..HIZ_LEVELS)
            .map(|level| texture.create_view(&wgpu::TextureViewDescriptor { base_mip_level: level, mip_level_count: Some(1), ..Default::default() }))
            .collect();
        let view = texture.create_view(&Default::default());
        let first_yes = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("Forge HiZ Level 0"),
            contents: bytemuck::cast_slice(&[1u32, 0, 0, 0]),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        let first_no = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("Forge HiZ Level N"),
            contents: bytemuck::cast_slice(&[0u32, 0, 0, 0]),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        Self { pipeline, layout, _texture: texture, view, levels, first_yes, first_no, width: width.max(1), height: height.max(1), valid: false, full: true }
    }

    /// Build the pyramid from `depth` (last frame's, before it is cleared).
    pub(crate) fn encode(&self, device: &wgpu::Device, encoder: &mut wgpu::CommandEncoder, depth: &wgpu::TextureView, dummy: &wgpu::TextureView) {
        let slot = crate::pass_timing::slot("forge-ssr-hiz");
        let levels = if self.full { HIZ_LEVELS as usize } else { 1 };
        let mut groups = Vec::with_capacity(levels);
        for level in 0..levels {
            let first = if level == 0 { &self.first_yes } else { &self.first_no };
            groups.push(crate::gpu_object_cache::bind_group(device, None, &self.layout, &[
                wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(depth) },
                wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(if level == 0 { dummy } else { &self.levels[level - 1] }) },
                wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::TextureView(&self.levels[level]) },
                wgpu::BindGroupEntry { binding: 3, resource: first.as_entire_binding() },
            ]));
        }
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Forge HiZ"), timestamp_writes: crate::pass_timing::compute_writes(&slot) });
        pass.set_pipeline(&self.pipeline);
        for (level, group) in groups.iter().enumerate() {
            let (w, h) = ((self.width >> level).max(1), (self.height >> level).max(1));
            pass.set_bind_group(0, group, &[]);
            pass.dispatch_workgroups(w.div_ceil(8), h.div_ceil(8), 1);
        }
    }

}

/// A 1x1 stand-in for last frame's picture before there is one.
pub(crate) fn placeholder(device: &wgpu::Device) -> (wgpu::Texture, wgpu::TextureView) {
    target_texture(device, "Forge SSR Placeholder", 1, 1, super::gbuffer::HDR_FORMAT)
}
