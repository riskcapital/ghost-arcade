//! Particles shed by Lines and Light Painting in Apparition 3D: embers,
//! sparks, pollen, streamers, glitter, a dissolve, fireflies, orbiting
//! grains, motes and smoke.
//!
//! Each particle is born at a point on a line (built once per shape) and
//! carries no state: one compute pass sets its place, size and colour from
//! the time alone, so an offline render matches scrubbing. It shows only
//! while the layer's own 2D frame lights its birth point, in that light's
//! colour, so every draw animation, sequence, pattern, cue, keyframe and
//! modulation sheds them exactly where and when the 2D line is lit; the
//! drawing head (lit here, dark just ahead) sheds brightest. The music
//! pushes them further and faster. They draw through the Forge's additive
//! particle pass: glowing, bloomed and through the haze.

use super::creative3d::{Body, Spec};
use super::creative_light::{line_fixtures_paths, shape_key, stroke_samples, Sample, Shed};

/// The most particles a layer sheds.
pub(crate) const MAX_PARTICLES: usize = 65_536;

const SHADER: &str = r#"
struct Birth { a: vec4f, b: vec4f, c: vec4f };
struct Particle { pos_size: vec4f, color: vec4f };
struct U { time: f32, push: f32, glow: f32, framed: f32, fallback: vec4f, count: vec4u };

@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<storage, read> births: array<Birth>;
@group(0) @binding(2) var<storage, read_write> out: array<Particle>;
@group(0) @binding(3) var frame_tex: texture_2d<f32>;
@group(0) @binding(4) var frame_smp: sampler;

fn hash1(x: f32) -> f32 { return fract(sin(x * 127.1 + 311.7) * 43758.5453); }
fn hash3(p: vec3f) -> f32 {
    var q = fract(p * vec3f(0.1031, 0.1030, 0.0973));
    q += dot(q, q.yxz + 33.33);
    return fract((q.x + q.y) * q.z);
}
fn noise(p: vec3f) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let w = f * f * (3.0 - 2.0 * f);
    return mix(
        mix(mix(hash3(i), hash3(i + vec3f(1.0, 0.0, 0.0)), w.x), mix(hash3(i + vec3f(0.0, 1.0, 0.0)), hash3(i + vec3f(1.0, 1.0, 0.0)), w.x), w.y),
        mix(mix(hash3(i + vec3f(0.0, 0.0, 1.0)), hash3(i + vec3f(1.0, 0.0, 1.0)), w.x), mix(hash3(i + vec3f(0.0, 1.0, 1.0)), hash3(i + vec3f(1.0, 1.0, 1.0)), w.x), w.y),
        w.z);
}
// A curling wind (three offset noises, centred).
fn wind(p: vec3f) -> vec3f {
    return vec3f(noise(p + vec3f(0.0, 0.0, 3.1)), noise(p + vec3f(5.2, 1.3, 0.0)), noise(p + vec3f(2.1, 7.7, 1.0))) * 2.0 - 1.0;
}
fn lin(c: vec3f) -> vec3f { return pow(max(c, vec3f(0.0)), vec3f(2.2)); }

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
    let i = id.x;
    if (i >= u.count.x) { return; }
    let b = births[i];
    let style = i32(b.c.y + 0.5);
    // Padding between chains.
    if (style == 0) {
        out[i] = Particle(vec4f(0.0), vec4f(0.0));
        return;
    }
    let seed = b.c.z;
    let r = b.c.x;
    // Lifetimes (s), and chains: a spark's streak, a streamer's ribbon and
    // an orbiting comet are several particles following one path, each a
    // little behind the one before (`k`, `lag` seconds apart).
    var life = 2.0;
    var chain = 1u;
    var lag = 0.0;
    switch style {
        case 1: { life = 3.2; }
        case 2: { life = 1.5; chain = 5u; lag = 0.012; }
        case 3: { life = 5.0; }
        case 4: { life = 2.4; chain = 24u; lag = 0.035; }
        case 5: { life = 2.6; }
        case 6: { life = 2.2; }
        case 7: { life = 6.0; }
        case 8: { life = 3.0; chain = 6u; lag = 0.025; }
        case 9: { life = 6.0; }
        default: { life = 4.2; }
    }
    let k = f32(i % chain);
    life *= 0.8 + 0.4 * hash1(seed * 3.7);
    let cycle = u.time / life + seed * 17.0;
    let age0 = fract(cycle);
    let gen = floor(cycle);
    let s1 = hash1(seed * 91.0 + gen * 1.37);
    let s2 = hash1(seed * 57.0 + gen * 2.11);
    let s3 = hash1(seed * 13.0 + gen * 3.71);
    let s4 = hash1(seed * 29.0 + gen * 5.13);
    let tau = max(age0 * life - k * lag, 0.0);
    let age = tau / life;
    let trail = 1.0 - k / f32(chain);
    let push = 1.0 + u.push;

    // The light at its birth point now, and just ahead along the line.
    var col = u.fallback.rgb;
    var lit = 1.0;
    var head = 0.0;
    if (u.framed > 0.5) {
        let c = textureSampleLevel(frame_tex, frame_smp, b.a.zw, 1.0);
        let wide = lin(textureSampleLevel(frame_tex, frame_smp, b.a.zw, 3.5).rgb);
        let ahead = textureSampleLevel(frame_tex, frame_smp, b.b.zw, 1.0);
        lit = max(c.a * 0.25, max(c.r, max(c.g, c.b)));
        let la = max(ahead.r, max(ahead.g, ahead.b));
        head = clamp((lit - la) * 3.0, 0.0, 1.0);
        let level = pow(lit, 2.2);
        let mx = max(wide.r, max(wide.g, wide.b));
        col = select(lin(c.rgb), wide / max(mx, 1e-4) * level, mx > 1e-3);
    }
    if (lit < 0.06 || age0 * life < k * lag) {
        out[i] = Particle(vec4f(b.a.xy, 0.0, 0.0), vec4f(0.0));
        return;
    }
    // Sizes in metres (the surface is 2 m tall: 1 cm is about 5 px at
    // 1080p), scaled a little with the line's width.
    let scale = clamp(r / 0.012, 0.7, 2.0);
    let o = vec3f(b.a.xy, r * 1.6);
    let t2 = b.b.xy;
    let perp = vec3f(-t2.y, t2.x, 0.0);
    let tan3 = vec3f(t2, 0.0);
    var pos = o;
    var size = 0.005;
    var light = col;
    switch style {
        case 1: {
            // Embers: rising high on a wobbling draught, cooling from
            // yellow-orange through orange to dark red.
            let rise = (0.32 + 0.3 * s1) * push;
            let w = wind(vec3f(o.xy * 2.0, tau * 0.5 + seed)) * 0.09 * tau;
            pos = o + perp * (s2 - 0.5) * r * 2.0 + vec3f(w.x + 0.03 * sin(tau * 3.0 + seed * 9.0), rise * tau, 0.03 * tau + abs(w.z) * 0.3);
            let heat = 1.0 - age;
            let hot = mix(vec3f(0.55, 0.04, 0.01), mix(vec3f(1.0, 0.32, 0.04), vec3f(1.0, 0.72, 0.25), smoothstep(0.75, 1.0, heat)), smoothstep(0.2, 0.7, heat));
            light = hot * (5.0 * heat * heat + 0.3) * (0.8 + 0.2 * sin(tau * 23.0 + seed * 40.0)) * smoothstep(0.0, 0.03, age);
            size = 0.0055 * (0.7 + 0.6 * s3) * (1.0 - 0.4 * age);
        }
        case 2: {
            // Sparks: flung up and out in arcs, falling, one bounce, each
            // drawn as a short streak.
            let dir = normalize(perp * (s1 * 2.0 - 1.0) * 0.9 + tan3 * (s2 - 0.5) * 0.7 + vec3f(0.0, 0.7 + 0.5 * s4, 0.4 * s3));
            let speed = (1.3 + 1.3 * s4) * push;
            pos = o + dir * speed * tau + vec3f(0.0, -3.4 * tau * tau, 0.0);
            let floor_y = o.y - 0.35 - 0.35 * s1;
            if (pos.y < floor_y) { pos.y = floor_y + (floor_y - pos.y) * 0.35; }
            pos.z = max(pos.z, 0.003);
            light = mix(vec3f(1.0, 0.9, 0.7) * 9.0, vec3f(1.0, 0.45, 0.12) * 4.0 + col * 2.0, smoothstep(0.0, 0.4, age)) * pow(1.0 - age, 1.4) * trail;
            size = 0.0032 * (0.8 + 0.4 * s2);
        }
        case 3: {
            // Pollen: carried sideways on a steady wind, bobbing, fading.
            let gust = vec3f(0.2 + 0.1 * s1, 0.03, 0.02) * push;
            let w = wind(vec3f(o.xy * 1.5 + s1 * 9.0, tau * 0.3)) * 0.05 * tau;
            pos = o + perp * (s2 - 0.5) * r * 3.0 + gust * tau + w + vec3f(0.0, 0.025 * sin(tau * 2.2 + seed * 6.0), 0.0);
            let fade = smoothstep(0.0, 0.1, age) * (1.0 - smoothstep(0.6, 1.0, age));
            light = mix(col, vec3f(length(col)), 0.3) * 2.2 * fade;
            size = 0.0045 * (0.7 + 0.6 * s3);
        }
        case 4: {
            // Streamers: long ribbons trailing back from the line and curling away.
            let back = -tan3 * 0.16 * tau * push;
            let curl = perp * sin(tau * 2.6 + s1 * 6.28) * 0.06 * tau + vec3f(0.0, 0.07 * tau, 0.05 * tau) + wind(vec3f(o.xy * 2.0, tau * 0.3 + s2 * 5.0)) * 0.04 * tau * tau;
            pos = o + back + curl;
            light = col * 3.5 * pow(1.0 - age, 1.3) * (0.35 + 0.65 * trail);
            size = 0.0036 * (0.6 + 0.4 * trail);
        }
        case 5: {
            // Glitter: drifting down and settling, each grain flashing sharp as it turns.
            let settle = 0.16 * (1.0 - exp(-tau * 1.2)) * push;
            pos = o + perp * (s1 - 0.5) * r * 6.0 + vec3f(0.0, -settle, 0.02 + 0.08 * s2);
            let flash = pow(max(0.0, sin(tau * (5.0 + 9.0 * s3) + seed * 30.0)), 48.0) * 30.0 + 0.08;
            light = mix(col, vec3f(1.0), 0.6) * flash * pow(1.0 - age, 0.6);
            size = 0.0035;
        }
        case 6: {
            // A dissolve: the line breaking into grains that blow away,
            // slowly at first, then caught by the wind.
            let gust = vec3f(0.55, 0.22, 0.12) * (0.6 + 0.8 * s1) * push;
            let w = wind(vec3f(o.xy * 3.0, tau * 0.4)) * 0.08 * tau;
            pos = o + perp * (s2 - 0.5) * r * 1.6 + gust * tau * tau * 0.5 + w;
            light = col * 3.0 * (1.0 - age);
            size = 0.006 * pow(1.0 - age, 0.8) * (0.7 + 0.6 * s3);
        }
        case 7: {
            // Fireflies: wandering round the line, blinking.
            let ph = seed * 6.28;
            pos = o + perp * (s1 - 0.5) * r * 6.0 + vec3f(sin(tau * 0.9 + ph) * 0.08, sin(tau * 0.7 + ph * 0.5) * 0.06 + 0.02 * tau * push, 0.04 * (1.0 + sin(tau * 0.5 + ph)));
            let blink = pow(max(0.0, sin(tau * 1.6 + seed * 13.0)), 6.0) * 6.0;
            light = mix(col, vec3f(0.8, 1.0, 0.3) * length(col), 0.35) * blink * smoothstep(0.0, 0.1, age) * (1.0 - smoothstep(0.85, 1.0, age));
            size = 0.006;
        }
        case 8: {
            // Orbit: comets circling the line, brighter on its near side.
            let th = (u.time - k * lag) * (2.5 + 2.0 * s1) * (1.0 + 0.5 * u.push) + seed * 6.28;
            let rad = r * (1.6 + 1.4 * s2);
            pos = o + perp * cos(th) * rad + tan3 * sin(th * 0.3) * r + vec3f(0.0, 0.0, (0.5 + 0.5 * sin(th)) * rad * 1.2);
            light = col * 4.0 * (0.35 + 0.65 * (0.5 + 0.5 * sin(th))) * trail * smoothstep(0.0, 0.1, age) * (1.0 - smoothstep(0.85, 1.0, age));
            size = 0.004 * (0.5 + 0.5 * trail);
        }
        case 9: {
            // Motes: dust hanging in the light, slowly turning.
            let w = wind(vec3f(o.xy * 1.5 + s1 * 7.0, tau * 0.15)) * 0.05 * tau * push;
            pos = o + perp * (s2 - 0.5) * r * 8.0 + w + vec3f(0.0, 0.015 * tau, 0.06 * s3);
            let near = exp(-abs(s2 - 0.5) * 3.0);
            light = col * 2.4 * near * smoothstep(0.0, 0.2, age) * (1.0 - smoothstep(0.7, 1.0, age));
            size = 0.003;
        }
        default: {
            // Smoke: wisps billowing up from the line, spreading as they rise.
            let w = wind(vec3f(o.xy * 1.2, tau * 0.25 + s1 * 4.0)) * 0.16 * tau * push;
            pos = o + perp * (s2 - 0.5) * r * 2.0 + w + vec3f(0.0, 0.14 * tau * push, 0.04 * tau);
            light = col * 0.3 * pow(1.0 - age, 1.4) * smoothstep(0.0, 0.15, age);
            size = (0.03 + 0.12 * age) / 2.3;
        }
    }
    // The drawing head sheds brightest.
    let bright = u.glow * b.c.w * (1.0 + 2.0 * head) * (1.0 + 0.6 * u.push);
    out[i] = Particle(vec4f(pos, size * 2.3 * scale * (1.0 + 0.3 * u.push)), vec4f(light * bright * 1.4, 0.0));
}
"#;

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct Birth {
    a: [f32; 4],
    b: [f32; 4],
    c: [f32; 4],
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct Uniforms {
    time: f32,
    push: f32,
    glow: f32,
    framed: f32,
    fallback: [f32; 4],
    count: [u32; 4],
}

/// The births along one path: every so often, `style`, `gain` bright.
fn shed_along(path: &[Sample], style: Shed, amount: f32, gain: f32, out: &mut Vec<Birth>) {
    let Some(last) = path.last() else { return };
    // A chain (a spark's streak, a streamer's ribbon) is `chain` identical
    // births in a row, aligned so the shader's `i % chain` finds its place.
    let chain = style.chain();
    while out.len() % chain != 0 { out.push(Birth { a: [0.0; 4], b: [0.0; 4], c: [0.0, 0.0, 0.0, 0.0] }); }
    let room = MAX_PARTICLES.saturating_sub(out.len()) / chain;
    let n = ((last.s * style.density() * amount / chain as f32).round() as usize).min(room);
    if n == 0 { return; }
    // A little ahead along the line: is the head here?
    let ahead = (0.02f32).min(last.s * 0.05);
    let mut j = 0;
    let mut k = 0;
    for i in 0..n {
        let at = (i as f32 + 0.5) / n as f32 * last.s;
        while j + 1 < path.len() && path[j + 1].s < at { j += 1; }
        while k + 1 < path.len() && path[k + 1].s < at + ahead { k += 1; }
        let x = &path[j];
        let seed = ((out.len() as u32).wrapping_mul(2_654_435_761) >> 8) as f32 / 16_777_216.0;
        let birth = Birth {
            a: [x.c[0], x.c[1], x.uv[0], x.uv[1]],
            b: [x.t[0], x.t[1], path[(k + 1).min(path.len() - 1)].uv[0], path[(k + 1).min(path.len() - 1)].uv[1]],
            c: [x.r.max(0.009), style as u32 as f32, seed * 97.0 + 0.123, gain],
        };
        for _ in 0..chain { out.push(birth); }
    }
}

/// The births for a layer: each line or stroke with what it sheds.
fn births(spec: &Spec) -> Vec<Birth> {
    let mut out = Vec::new();
    let amount = spec.particle_amount;
    if amount <= 0.0 { return out; }
    match &spec.body {
        Body::Lines(_) => {
            for (look, path) in line_fixtures_paths(spec) {
                let style = match spec.particles { Some(s) => s, None => look.shed() };
                // Lines run long: they shed more sparingly than a stroke.
                if let Some(style) = style { shed_along(&path, style, amount * 0.4, 1.0, &mut out); }
            }
        }
        Body::Paint(strokes) => {
            for s in strokes {
                // 2D strokes shed nothing; a 3D brush its own (or the layer's choice).
                let Some(brush) = s.brush else { continue };
                let style = match spec.particles { Some(p) => p, None => brush.shed() };
                let Some(style) = style else { continue };
                let path = stroke_samples(s, spec);
                shed_along(&path, style, amount * s.particles, 1.0, &mut out);
            }
        }
        _ => {}
    }
    out
}

/// A layer's particles: births rebuilt with the shape, one pass a frame.
pub(crate) struct CreativeSparks {
    key: u64,
    count: u32,
    pipeline: wgpu::ComputePipeline,
    layout: wgpu::BindGroupLayout,
    uniforms: wgpu::Buffer,
    births: wgpu::Buffer,
    pub(crate) particles: wgpu::Buffer,
    sampler: wgpu::Sampler,
    blank: wgpu::TextureView,
}

impl CreativeSparks {
    pub(crate) fn new(device: &wgpu::Device, queue: &wgpu::Queue) -> Self {
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("Creative Sparks"), source: wgpu::ShaderSource::Wgsl(SHADER.into()) });
        let storage = |binding, read_only| wgpu::BindGroupLayoutEntry {
            binding, visibility: wgpu::ShaderStages::COMPUTE,
            ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only }, has_dynamic_offset: false, min_binding_size: None }, count: None,
        };
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Creative Sparks"),
            entries: &[
                wgpu::BindGroupLayoutEntry { binding: 0, visibility: wgpu::ShaderStages::COMPUTE, ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None }, count: None },
                storage(1, true),
                storage(2, false),
                wgpu::BindGroupLayoutEntry { binding: 3, visibility: wgpu::ShaderStages::COMPUTE, ty: wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: true }, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false }, count: None },
                wgpu::BindGroupLayoutEntry { binding: 4, visibility: wgpu::ShaderStages::COMPUTE, ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering), count: None },
            ],
        });
        let pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some("Creative Sparks"), bind_group_layouts: &[Some(&layout)], immediate_size: 0 });
        let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("Creative Sparks"), layout: Some(&pl), module: &module, entry_point: Some("main"), compilation_options: Default::default(), cache: None,
        });
        let uniforms = device.create_buffer(&wgpu::BufferDescriptor { label: Some("Creative Sparks Uniforms"), size: std::mem::size_of::<Uniforms>() as u64, usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        let buf = |label, size: u64, usage| device.create_buffer(&wgpu::BufferDescriptor { label: Some(label), size: size.max(48), usage, mapped_at_creation: false });
        let births = buf("Creative Sparks Births", 48, wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST);
        let particles = buf("Creative Sparks", 32, wgpu::BufferUsages::STORAGE);
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("Creative Sparks Frame"), mag_filter: wgpu::FilterMode::Linear, min_filter: wgpu::FilterMode::Linear, mipmap_filter: wgpu::MipmapFilterMode::Linear,
            address_mode_u: wgpu::AddressMode::ClampToEdge, address_mode_v: wgpu::AddressMode::ClampToEdge, ..Default::default()
        });
        let tex = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Creative Sparks Blank"), size: wgpu::Extent3d { width: 1, height: 1, depth_or_array_layers: 1 }, mip_level_count: 1, sample_count: 1,
            dimension: wgpu::TextureDimension::D2, format: wgpu::TextureFormat::Rgba8Unorm, usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST, view_formats: &[],
        });
        queue.write_texture(
            wgpu::TexelCopyTextureInfo { texture: &tex, mip_level: 0, origin: wgpu::Origin3d::ZERO, aspect: wgpu::TextureAspect::All },
            &[255, 255, 255, 255],
            wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(4), rows_per_image: Some(1) },
            wgpu::Extent3d { width: 1, height: 1, depth_or_array_layers: 1 },
        );
        let blank = tex.create_view(&Default::default());
        Self { key: 0, count: 0, pipeline, layout, uniforms, births, particles, sampler, blank }
    }

    /// The particles to draw this frame, if any.
    pub(crate) fn drawn(&self) -> Option<(&wgpu::Buffer, u32)> {
        (self.count > 0).then_some((&self.particles, self.count))
    }

    /// Rebuild the births when the shape, look or particles changed; then
    /// place every particle for `time`. `push`: the music (0..2).
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn update(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, encoder: &mut wgpu::CommandEncoder, spec: &Spec, time: f32, push: f32, emission: Option<&wgpu::TextureView>) {
        let mut key = shape_key(spec);
        super::creative3d::hash_f32s(&mut key, &[spec.particle_amount]);
        super::creative3d::hash_bytes(&mut key, format!("{:?}", spec.particles).as_bytes());
        if key != self.key {
            self.key = key;
            let list = births(spec);
            self.count = list.len() as u32;
            if !list.is_empty() {
                self.births = device.create_buffer(&wgpu::BufferDescriptor { label: Some("Creative Sparks Births"), size: (list.len() * 48) as u64, usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
                queue.write_buffer(&self.births, 0, bytemuck::cast_slice(&list));
                self.particles = device.create_buffer(&wgpu::BufferDescriptor { label: Some("Creative Sparks"), size: (list.len() * 32) as u64, usage: wgpu::BufferUsages::STORAGE, mapped_at_creation: false });
            }
        }
        if self.count == 0 { return; }
        let u = Uniforms {
            time, push, glow: spec.glow, framed: if emission.is_some() { 1.0 } else { 0.0 },
            fallback: [spec.color[0], spec.color[1], spec.color[2], 0.0], count: [self.count, 0, 0, 0],
        };
        queue.write_buffer(&self.uniforms, 0, bytemuck::bytes_of(&u));
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Creative Sparks"),
            layout: &self.layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: self.uniforms.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: self.births.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 2, resource: self.particles.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::TextureView(emission.unwrap_or(&self.blank)) },
                wgpu::BindGroupEntry { binding: 4, resource: wgpu::BindingResource::Sampler(&self.sampler) },
            ],
        });
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Creative Sparks"), timestamp_writes: None });
        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, &group, &[]);
        pass.dispatch_workgroups(self.count.div_ceil(64), 1, 1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn particles_follow_the_brush_and_the_override() {
        let spec = |extra: serde_json::Value| {
            let mut v = serde_json::json!({ "mode": "paint", "aspect": 1.0, "strokes": [
                { "p": [0.2, 0.5, 0.8, 0.0, 0.2, 0.8, 0.5, 0.8, 0.0, 0.2], "w": 0.05, "b": "flame" },
                { "p": [0.2, 0.7, 0.8, 0.0, 0.2, 0.8, 0.7, 0.8, 0.0, 0.2], "w": 0.05, "b": "neon" },
            ] });
            for (k, x) in extra.as_object().unwrap() { v[k] = x.clone(); }
            Spec::parse(&v)
        };
        // Auto: flame sheds embers, neon nothing.
        let auto = births(&spec(serde_json::json!({})));
        assert!(!auto.is_empty());
        assert!(auto.iter().all(|b| b.c[1] as u32 == Shed::Embers as u32));
        // An override: every stroke sheds it.
        let sparks = births(&spec(serde_json::json!({ "particles": "sparks" })));
        assert!(sparks.len() > auto.len());
        assert!(sparks.iter().all(|b| b.c[1] as u32 == Shed::Sparks as u32));
        assert!(births(&spec(serde_json::json!({ "particles": "none" }))).is_empty());
        assert!(births(&spec(serde_json::json!({ "particleAmount": 0.0 }))).is_empty());
        // Births sit on their strokes (surface uv row 0.5 or 0.7).
        for b in &sparks { assert!((b.a[3] - 0.5).abs() < 0.02 || (b.a[3] - 0.7).abs() < 0.02, "{:?}", b.a); }
    }
}
