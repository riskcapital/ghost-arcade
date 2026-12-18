//! Atmosphere & Feedback: 2D passes over an Apparition layer's finished
//! picture (the scene's `post`): Feedback & Trails, Warp & Displace and the
//! Custom block's own `fn fx(uv: vec2f) -> vec4f`.
//!
//! Each pass reads the chain so far (`src`), its own last output (`prev`,
//! kept every frame, so feedback needs no wiring loop), an optional second
//! picture (`pic`: a layer's frame or the music's spectrum) and the music's
//! spectrum and waveform (`fft`, `wave`). Custom code is checked like a
//! kernel (no bindings, bounded loops, naga) and compiled inside a
//! validation scope; a pass that fails keeps drawing its last good shader.

use super::validate::{self, Diagnostic};
use serde_json::Value;
use std::collections::HashMap;
use std::hash::{Hash, Hasher};

pub(crate) const MAX_PASSES: usize = 6;
pub(crate) const FX_PARAMS: usize = 16;
const AUDIO_W: u32 = 256;
const UNIFORM_FLOATS: usize = 8 + FX_PARAMS + super::SIGNAL_SLOTS;
/// Each pass is timed on its own (`apparition-fx-<n>`), for the Studio's GPU cost view.
const FX_TIMING: [&str; MAX_PASSES] = ["apparition-fx-1", "apparition-fx-2", "apparition-fx-3", "apparition-fx-4", "apparition-fx-5", "apparition-fx-6"];
const HISTORY_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub(crate) enum FxKind {
    Feedback,
    Warp,
    Custom,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct FxPass {
    pub kind: FxKind,
    pub code: String,
    pub params: [f32; FX_PARAMS],
    pub mix: f32,
}

#[derive(Clone, Debug, PartialEq, Default)]
pub(crate) struct PostSpec {
    pub passes: Vec<FxPass>,
    /// `layer-frame:<id>` or `fft`: what `pic()` reads.
    pub picture: Option<String>,
    pub signals: Vec<f32>,
}

impl PostSpec {
    pub(crate) fn parse(v: &Value) -> Option<Self> {
        let list = v.get("passes")?.as_array()?;
        let finite = |x: &Value| x.as_f64().map(|n| n as f32).filter(|n| n.is_finite());
        let passes: Vec<FxPass> = list
            .iter()
            .take(MAX_PASSES)
            .filter_map(|p| {
                let kind = match p.get("kind").and_then(Value::as_str)? {
                    "feedback" => FxKind::Feedback,
                    "warp" => FxKind::Warp,
                    "custom" => FxKind::Custom,
                    _ => return None,
                };
                let mut params = [0.; FX_PARAMS];
                if let Some(a) = p.get("params").and_then(Value::as_array) {
                    for (d, x) in params.iter_mut().zip(a) {
                        *d = finite(x).unwrap_or(0.).clamp(-1e5, 1e5);
                    }
                }
                let code = p.get("code").and_then(Value::as_str).unwrap_or("").chars().take(validate::MAX_SOURCE_BYTES).collect();
                Some(FxPass { kind, code, params, mix: p.get("mix").and_then(finite).unwrap_or(1.).clamp(0., 1.) })
            })
            .collect();
        if passes.is_empty() {
            return None;
        }
        let signals = v.get("signals").and_then(Value::as_array).map(|a| a.iter().take(super::SIGNAL_SLOTS).map(|x| finite(x).unwrap_or(0.)).collect()).unwrap_or_default();
        Some(Self { passes, picture: v.get("picture").and_then(Value::as_str).map(str::to_string), signals })
    }
}

const FX_PRELUDE: &str = r#"
struct FxUniforms {
    time: f32,
    dt: f32,
    beat: f32,
    frame: f32,
    res: vec2f,
    mixAmount: f32,
    pad: f32,
    params: array<vec4f, 4>,
    signals: array<vec4f, 64>,
};
@group(0) @binding(0) var<uniform> u: FxUniforms;
@group(0) @binding(1) var fx_sampler: sampler;
@group(0) @binding(2) var fx_in0: texture_2d<f32>;
@group(0) @binding(3) var fx_prev: texture_2d<f32>;
@group(0) @binding(4) var fx_in1: texture_2d<f32>;
@group(0) @binding(5) var fx_audio: texture_2d<f32>;
const PI: f32 = 3.14159265;
const TAU: f32 = 6.28318531;
fn src(uv: vec2f) -> vec4f { return textureSampleLevel(fx_in0, fx_sampler, uv, 0.0); }
fn prev(uv: vec2f) -> vec4f { return textureSampleLevel(fx_prev, fx_sampler, uv, 0.0); }
fn pic(uv: vec2f) -> vec4f { return textureSampleLevel(fx_in1, fx_sampler, uv, 0.0); }
fn fft(x: f32) -> f32 { return textureSampleLevel(fx_audio, fx_sampler, vec2f(clamp(x, 0.0, 1.0), 0.25), 0.0).r; }
fn wave(x: f32) -> f32 { return textureSampleLevel(fx_audio, fx_sampler, vec2f(clamp(x, 0.0, 1.0), 0.75), 0.0).r * 2.0 - 1.0; }
fn sig(i: u32) -> f32 { let k = min(i, 255u); return u.signals[k / 4u][k % 4u]; }
fn P(i: u32) -> f32 { let k = min(i, 15u); return u.params[k / 4u][k % 4u]; }
fn texel() -> vec2f { return 1.0 / max(u.res, vec2f(1.0)); }
fn hash21(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453); }
fn noise2(p: vec2f) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let w = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i), hash21(i + vec2f(1.0, 0.0)), w.x), mix(hash21(i + vec2f(0.0, 1.0)), hash21(i + vec2f(1.0, 1.0)), w.x), w.y);
}
fn luma(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
fn hueRotate(c: vec3f, a: f32) -> vec3f {
    let k = vec3f(0.57735);
    let ca = cos(a);
    return c * ca + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - ca);
}
"#;

const FX_ENTRY: &str = r#"
struct FxOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn fx_vs(@builtin(vertex_index) i: u32) -> FxOut {
    let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
    var o: FxOut;
    o.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0);
    o.uv = vec2f(p.x, 1.0 - p.y);
    return o;
}
@fragment fn fx_fs(i: FxOut) -> @location(0) vec4f {
    let c = fx(i.uv);
    let base = src(i.uv);
    let ok = all(c == c) && all(abs(c) < vec4f(1e4));
    return mix(base, select(base, max(c, vec4f(0.0)), ok), clamp(u.mixAmount, 0.0, 1.0));
}
"#;

const FEEDBACK_FX: &str = r#"
fn fx(uv: vec2f) -> vec4f {
    let decay = clamp(P(0u), 0.0, 0.999);
    let aspect = u.res.x / max(u.res.y, 1.0);
    var q = (uv - 0.5) * vec2f(aspect, 1.0);
    let a = P(2u) * u.dt;
    q = vec2f(cos(a) * q.x - sin(a) * q.y, sin(a) * q.x + cos(a) * q.y);
    q = q / (1.0 + P(1u) * u.dt);
    var puv = q / vec2f(aspect, 1.0) + 0.5;
    let flow = vec2f(noise2(uv * 3.0 + u.time * 0.15) - 0.5, noise2(uv * 3.0 + vec2f(17.0, 5.0) - u.time * 0.15) - 0.5);
    puv += flow * P(3u) * u.dt;
    let p = prev(puv);
    let kept = vec4f(hueRotate(p.rgb, P(4u) * u.dt), p.a) * pow(decay, u.dt * 60.0);
    let c = src(uv);
    let blend = P(5u);
    if (blend < 0.5) { return max(c, kept); }
    if (blend < 1.5) { return c + kept * 0.85; }
    return mix(kept, c, smoothstep(0.02, 0.25, luma(c.rgb)));
}
"#;

const WARP_FX: &str = r#"
fn fx(uv: vec2f) -> vec4f {
    let mode = P(0u);
    let amount = P(1u);
    let scale = max(P(2u), 0.01);
    let t = u.time * P(3u);
    if (mode < 0.5) {
        let n = vec2f(noise2(uv * scale * 4.0 + t), noise2(uv * scale * 4.0 + vec2f(9.2, 3.1) - t)) - 0.5;
        return src(uv + n * amount * 0.08);
    }
    if (mode < 1.5) {
        let aspect = u.res.x / max(u.res.y, 1.0);
        let q = (uv - 0.5) * vec2f(aspect, 1.0);
        let seg = TAU / max(round(P(4u)), 2.0);
        var ang = atan2(q.y, q.x) + t * 0.2;
        ang = abs(ang - seg * floor(ang / seg + 0.5));
        let r = length(q) * (1.0 + amount * 0.2);
        return src(vec2f(cos(ang), sin(ang)) * r / vec2f(aspect, 1.0) + 0.5);
    }
    if (mode < 2.5) {
        let d = (uv - 0.5) * amount * 0.03;
        return vec4f(src(uv + d).r, src(uv).g, src(uv - d).b, src(uv).a);
    }
    if (mode < 3.5) {
        let w = sin(uv.y * 60.0 * scale + t * 6.0) * noise2(vec2f(uv.y * 8.0, t)) * amount * 0.006;
        return src(uv + vec2f(w, 0.0));
    }
    let row = floor(uv.y * 24.0 * scale);
    let jump = step(0.82, hash21(vec2f(row, floor(t * 8.0))));
    let shift = (hash21(vec2f(row * 1.7, floor(t * 8.0))) - 0.5) * amount * 0.2 * jump;
    return src(vec2f(fract(uv.x + shift), uv.y));
}
"#;

/// The module for one pass, or what is wrong with custom code (in its own lines).
pub(crate) fn assemble(kind: FxKind, code: &str) -> Result<String, Vec<Diagnostic>> {
    let body = match kind {
        FxKind::Feedback => FEEDBACK_FX,
        FxKind::Warp => WARP_FX,
        FxKind::Custom => code,
    };
    if kind == FxKind::Custom {
        let mut problems = validate::lint("fx.wgsl", code);
        if !code.contains("fn fx") {
            problems.push(Diagnostic { file: "fx.wgsl".into(), line: 0, column: 0, message: "must define `fn fx(uv: vec2f) -> vec4f`".into() });
        }
        if !problems.is_empty() {
            return Err(problems);
        }
    }
    let head = FX_PRELUDE.matches('\n').count() as u32 + 1;
    let source = format!("{FX_PRELUDE}\n{body}\n{FX_ENTRY}");
    let module = naga::front::wgsl::parse_str(&source).map_err(|e| {
        let at = e.labels().next().map(|(span, _)| span.location(&source));
        vec![fx_diag(at, head, e.message().to_string())]
    })?;
    naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::empty())
        .validate(&module)
        .map_err(|e| {
            let at = e.spans().next().map(|(span, _)| span.location(&source));
            let mut message = e.as_inner().to_string();
            let mut cause = std::error::Error::source(e.as_inner());
            while let Some(c) = cause {
                message.push_str(": ");
                message.push_str(&c.to_string());
                cause = c.source();
            }
            vec![fx_diag(at, head, message)]
        })?;
    Ok(source)
}

fn fx_diag(at: Option<naga::SourceLocation>, head: u32, message: String) -> Diagnostic {
    match at {
        Some(l) if l.line_number > head => Diagnostic { file: "fx.wgsl".into(), line: l.line_number - head, column: l.line_position, message },
        _ => Diagnostic { file: "fx.wgsl".into(), line: 0, column: 0, message },
    }
}

/// Custom 2D code checked without a GPU (the Studio's live errors).
pub(crate) fn check_custom(code: &str) -> Vec<Diagnostic> {
    assemble(FxKind::Custom, code).err().unwrap_or_default()
}

struct Target {
    texture: wgpu::Texture,
    view: wgpu::TextureView,
}

fn target(device: &wgpu::Device, w: u32, h: u32, format: wgpu::TextureFormat, label: &str) -> Target {
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some(label),
        size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_SRC | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });
    let view = texture.create_view(&Default::default());
    Target { texture, view }
}

/// One layer's post chain: its targets, histories and compiled passes.
pub(crate) struct PostChain {
    size: (u32, u32),
    format: wgpu::TextureFormat,
    scene: Target,
    ping: [Target; 2],
    history: Vec<Target>,
    audio: Target,
    black: Target,
    sampler: wgpu::Sampler,
    layout: wgpu::BindGroupLayout,
    pipeline_layout: wgpu::PipelineLayout,
    uniforms: Vec<wgpu::Buffer>,
    /// Pipelines by source, for the history format.
    cache: HashMap<u64, wgpu::RenderPipeline>,
    /// Each pass's last good source.
    good: Vec<Option<u64>>,
    failed: HashMap<u64, String>,
    blit: Option<wgpu::RenderPipeline>,
    last_time: Option<f32>,
    frame: u32,
    /// The newest compile error, taken by the layer to report once.
    pub(crate) error: Option<String>,
}

impl PostChain {
    pub(crate) fn new(device: &wgpu::Device, w: u32, h: u32, format: wgpu::TextureFormat) -> Self {
        let tex = |binding: u32| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::FRAGMENT,
            ty: wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: true }, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false },
            count: None,
        };
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Apparition post"),
            entries: &[
                wgpu::BindGroupLayoutEntry { binding: 0, visibility: wgpu::ShaderStages::FRAGMENT, ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None }, count: None },
                wgpu::BindGroupLayoutEntry { binding: 1, visibility: wgpu::ShaderStages::FRAGMENT, ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering), count: None },
                tex(2), tex(3), tex(4), tex(5),
            ],
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some("Apparition post"), bind_group_layouts: &[Some(&layout)], immediate_size: 0 });
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("Apparition post"),
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        let uniforms = (0..=MAX_PASSES)
            .map(|_| device.create_buffer(&wgpu::BufferDescriptor { label: Some("Apparition post uniforms"), size: (UNIFORM_FLOATS * 4) as u64, usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false }))
            .collect();
        let (w, h) = (w.max(1), h.max(1));
        Self {
            size: (w, h),
            format,
            scene: target(device, w, h, format, "Apparition post scene"),
            ping: [target(device, w, h, HISTORY_FORMAT, "Apparition post A"), target(device, w, h, HISTORY_FORMAT, "Apparition post B")],
            history: Vec::new(),
            audio: target(device, AUDIO_W, 2, wgpu::TextureFormat::Rgba8Unorm, "Apparition audio"),
            black: target(device, 1, 1, wgpu::TextureFormat::Rgba8Unorm, "Apparition post black"),
            sampler,
            layout,
            pipeline_layout,
            uniforms,
            cache: HashMap::new(),
            good: vec![None; MAX_PASSES],
            failed: HashMap::new(),
            blit: None,
            last_time: None,
            frame: 0,
            error: None,
        }
    }

    pub(crate) fn matches(&self, w: u32, h: u32, format: wgpu::TextureFormat) -> bool {
        self.size == (w.max(1), h.max(1)) && self.format == format
    }

    /// Where the scene's finished picture goes while a chain runs.
    pub(crate) fn scene_view(&self) -> &wgpu::TextureView {
        &self.scene.view
    }

    /// Bytes the chain holds on the GPU.
    pub(crate) fn memory_bytes(&self) -> u64 {
        let (w, h) = (u64::from(self.size.0), u64::from(self.size.1));
        w * h * (4 + 8 * (2 + self.history.len() as u64))
    }

    fn pipeline(&mut self, device: &wgpu::Device, kind: FxKind, code: &str, format: wgpu::TextureFormat) -> Result<u64, String> {
        let mut h = std::collections::hash_map::DefaultHasher::new();
        kind.hash(&mut h);
        if kind == FxKind::Custom {
            code.hash(&mut h);
        }
        format.hash(&mut h);
        let key = h.finish();
        if self.cache.contains_key(&key) {
            return Ok(key);
        }
        if let Some(e) = self.failed.get(&key) {
            return Err(e.clone());
        }
        let built = assemble(kind, code)
            .map_err(|d| d.iter().map(ToString::to_string).collect::<Vec<_>>().join("\n"))
            .and_then(|source| {
                let scope = device.push_error_scope(wgpu::ErrorFilter::Validation);
                let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("Apparition fx"), source: wgpu::ShaderSource::Wgsl(source.into()) });
                let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                    label: Some("Apparition fx"),
                    layout: Some(&self.pipeline_layout),
                    vertex: wgpu::VertexState { module: &module, entry_point: Some("fx_vs"), buffers: &[], compilation_options: Default::default() },
                    fragment: Some(wgpu::FragmentState { module: &module, entry_point: Some("fx_fs"), targets: &[Some(format.into())], compilation_options: Default::default() }),
                    primitive: Default::default(),
                    depth_stencil: None,
                    multisample: Default::default(),
                    multiview_mask: None,
                    cache: None,
                });
                match pollster::block_on(scope.pop()) {
                    Some(e) => Err(e.to_string()),
                    None => Ok(pipeline),
                }
            });
        match built {
            Ok(p) => {
                // Keep the cache bounded: an edited custom pass leaves old versions behind.
                if self.cache.len() > 24 {
                    let live: Vec<u64> = self.good.iter().flatten().copied().collect();
                    self.cache.retain(|k, _| live.contains(k));
                }
                self.cache.insert(key, p);
                Ok(key)
            }
            Err(e) => {
                self.failed.insert(key, e.clone());
                Err(e)
            }
        }
    }

    /// The music's spectrum (row 0) and waveform (row 1), 0..1.
    pub(crate) fn upload_audio(&self, queue: &wgpu::Queue, shape: &[f32]) {
        let mut bytes = vec![0u8; (AUDIO_W * 2 * 4) as usize];
        for x in 0..AUDIO_W as usize {
            let a = (shape.get(x).copied().unwrap_or(0.).clamp(0., 1.) * 255.) as u8;
            let b = ((shape.get(AUDIO_W as usize + x).copied().unwrap_or(0.) * 0.5 + 0.5).clamp(0., 1.) * 255.) as u8;
            bytes[x * 4..x * 4 + 4].copy_from_slice(&[a, a, a, 255]);
            let o = (AUDIO_W as usize + x) * 4;
            bytes[o..o + 4].copy_from_slice(&[b, b, b, 255]);
        }
        queue.write_texture(
            self.audio.texture.as_image_copy(),
            &bytes,
            wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(AUDIO_W * 4), rows_per_image: Some(2) },
            wgpu::Extent3d { width: AUDIO_W, height: 2, depth_or_array_layers: 1 },
        );
    }

    #[allow(clippy::too_many_arguments)]
    pub(crate) fn encode(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, encoder: &mut wgpu::CommandEncoder, spec: &PostSpec, time: f32, beat: f32, picture: Option<&wgpu::TextureView>, output: &wgpu::TextureView) {
        let dt = self.last_time.map_or(1. / 60., |last| (time - last).clamp(0., 0.25));
        self.last_time = Some(time);
        self.frame = self.frame.wrapping_add(1);
        let (w, h) = self.size;
        while self.history.len() < spec.passes.len() {
            let t = target(device, w, h, HISTORY_FORMAT, "Apparition post history");
            encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("Apparition post history clear"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment { view: &t.view, resolve_target: None, ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT), store: wgpu::StoreOp::Store }, depth_slice: None })],
                ..Default::default()
            });
            self.history.push(t);
        }
        self.history.truncate(spec.passes.len().max(1));
        let mut input_is_scene = true;
        let mut cur = 0usize;
        for (i, pass) in spec.passes.iter().enumerate() {
            let key = match self.pipeline(device, pass.kind, &pass.code, HISTORY_FORMAT) {
                Ok(k) => {
                    self.good[i] = Some(k);
                    k
                }
                Err(e) => {
                    if self.error.as_deref() != Some(e.as_str()) {
                        self.error = Some(format!("apparition fx pass {}: {e}", i + 1));
                    }
                    match self.good[i] {
                        Some(k) if self.cache.contains_key(&k) => k,
                        _ => continue,
                    }
                }
            };
            let mut floats = [0f32; UNIFORM_FLOATS];
            floats[..8].copy_from_slice(&[time, dt, beat, self.frame as f32, w as f32, h as f32, pass.mix, 0.]);
            floats[8..8 + FX_PARAMS].copy_from_slice(&pass.params);
            for (d, s) in floats[8 + FX_PARAMS..].iter_mut().zip(&spec.signals) {
                *d = *s;
            }
            queue.write_buffer(&self.uniforms[i], 0, bytemuck::cast_slice(&floats));
            let out = 1 - cur;
            let input = if input_is_scene { &self.scene.view } else { &self.ping[cur].view };
            let pic = match spec.picture.as_deref() {
                Some("fft") => &self.audio.view,
                _ => picture.unwrap_or(&self.black.view),
            };
            let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("Apparition fx"),
                layout: &self.layout,
                entries: &[
                    wgpu::BindGroupEntry { binding: 0, resource: self.uniforms[i].as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::Sampler(&self.sampler) },
                    wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::TextureView(input) },
                    wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::TextureView(&self.history[i].view) },
                    wgpu::BindGroupEntry { binding: 4, resource: wgpu::BindingResource::TextureView(pic) },
                    wgpu::BindGroupEntry { binding: 5, resource: wgpu::BindingResource::TextureView(&self.audio.view) },
                ],
            });
            {
                let slot = crate::pass_timing::slot(FX_TIMING[i.min(MAX_PASSES - 1)]);
                let mut rp = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                    label: Some("Apparition fx"),
                    color_attachments: &[Some(wgpu::RenderPassColorAttachment { view: &self.ping[out].view, resolve_target: None, ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT), store: wgpu::StoreOp::Store }, depth_slice: None })],
                    timestamp_writes: crate::pass_timing::render_writes(&slot),
                    ..Default::default()
                });
                rp.set_pipeline(&self.cache[&key]);
                rp.set_bind_group(0, &group, &[]);
                rp.draw(0..3, 0..1);
            }
            encoder.copy_texture_to_texture(self.ping[out].texture.as_image_copy(), self.history[i].texture.as_image_copy(), wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 });
            cur = out;
            input_is_scene = false;
        }
        // The result onto the layer's output.
        let format = self.format;
        if self.blit.is_none() {
            let source = format!("{FX_PRELUDE}\nfn fx(uv: vec2f) -> vec4f {{ return vec4f(src(uv).rgb, pic(uv).a); }}\n{FX_ENTRY}");
            let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("Apparition post blit"), source: wgpu::ShaderSource::Wgsl(source.into()) });
            self.blit = Some(device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some("Apparition post blit"),
                layout: Some(&self.pipeline_layout),
                vertex: wgpu::VertexState { module: &module, entry_point: Some("fx_vs"), buffers: &[], compilation_options: Default::default() },
                fragment: Some(wgpu::FragmentState { module: &module, entry_point: Some("fx_fs"), targets: &[Some(format.into())], compilation_options: Default::default() }),
                primitive: Default::default(),
                depth_stencil: None,
                multisample: Default::default(),
                multiview_mask: None,
                cache: None,
            }));
        }
        let mut floats = [0f32; UNIFORM_FLOATS];
        floats[..8].copy_from_slice(&[time, dt, beat, 0., w as f32, h as f32, 1., 0.]);
        queue.write_buffer(&self.uniforms[MAX_PASSES], 0, bytemuck::cast_slice(&floats));
        let last = if input_is_scene { &self.scene.view } else { &self.ping[cur].view };
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Apparition post blit"),
            layout: &self.layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: self.uniforms[MAX_PASSES].as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::Sampler(&self.sampler) },
                wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::TextureView(last) },
                wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::TextureView(&self.black.view) },
                // The scene's own alpha: passes may keep state in theirs.
                wgpu::BindGroupEntry { binding: 4, resource: wgpu::BindingResource::TextureView(&self.scene.view) },
                wgpu::BindGroupEntry { binding: 5, resource: wgpu::BindingResource::TextureView(&self.audio.view) },
            ],
        });
        let mut rp = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("Apparition post blit"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment { view: output, resolve_target: None, ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT), store: wgpu::StoreOp::Store }, depth_slice: None })],
            ..Default::default()
        });
        rp.set_pipeline(self.blit.as_ref().unwrap());
        rp.set_bind_group(0, &group, &[]);
        rp.draw(0..3, 0..1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn built_in_passes_and_good_custom_code_validate() {
        assert!(assemble(FxKind::Feedback, "").is_ok());
        assert!(assemble(FxKind::Warp, "").is_ok());
        let rd = "fn fx(uv: vec2f) -> vec4f { let p = prev(uv); let k = fft(uv.x) + sig(3u) * P(0u); return vec4f(src(uv).rgb + p.rgb * 0.9 + vec3f(k), 1.0); }";
        assert!(check_custom(rd).is_empty(), "{:?}", check_custom(rd));
    }

    #[test]
    fn bad_custom_code_reports_its_own_line_and_never_reaches_the_gpu() {
        let d = check_custom("fn fx(uv: vec2f) -> vec4f {\n  return vec3f(1.0);\n}");
        assert_eq!(d.len(), 1);
        assert_eq!(d[0].file, "fx.wgsl");
        assert!((1..=2).contains(&d[0].line), "{d:?}");
        assert_eq!(check_custom("fn fx(uv: vec2f) -> vec4f {\n  let x = ;\n}")[0].line, 2);
        assert!(!check_custom("fn fx(uv: vec2f) -> vec4f { loop { } }").is_empty());
        assert!(!check_custom("@group(0) @binding(9) var<storage> x: array<f32>; fn fx(uv: vec2f) -> vec4f { return vec4f(0.0); }").is_empty());
        assert!(!check_custom("fn fx(uv: vec2f) -> vec4f { return src(uv)").is_empty());
    }

    #[test]
    fn a_post_spec_parses_bounded() {
        let v = serde_json::json!({ "passes": [{ "kind": "feedback", "params": [0.9, 0.1], "mix": 2 }, { "kind": "nope" }, { "kind": "custom", "code": "x" }], "picture": "fft", "signals": [1, 2] });
        let s = PostSpec::parse(&v).unwrap();
        assert_eq!(s.passes.len(), 2);
        assert_eq!(s.passes[0].mix, 1.0);
        assert_eq!(s.picture.as_deref(), Some("fft"));
        assert!(PostSpec::parse(&serde_json::json!({ "passes": [] })).is_none());
    }
}
