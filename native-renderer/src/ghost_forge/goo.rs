//! Goo (`{"kind": "goo"}`): stylised liquid for Apparition, art-directed
//! rather than simulated (`goo.wgsl`). Blobs drift on a curl-noise current
//! around a home point, in zero gravity unless gravity is set. They clump,
//! split and re-merge, burst on the beat, and splash onto the floor and up
//! to four collider spheres.
//!
//! The surface is traced exactly for every pixel after the opaque pass,
//! over a copy of the lit frame, and writes depth. It is never baked into a
//! voxel grid, so it stays smooth at any resolution, and a ray only tests
//! the blobs whose bounds it crosses. A picture (any layer's frame,
//! `gooSource: "layer-frame:<id>"`) can ride the flow.

use serde_json::Value;

use super::gbuffer::{DEPTH_FORMAT, HDR_FORMAT};

const SHADER: &str = include_str!("goo.wgsl");

/// The half-resolution goo onto the full frame: bilinear over the covered
/// taps (so edges stay soft, not stepped), the nearest depth, blended over.
const COMPOSITE: &str = r#"
@group(0) @binding(0) var goo_color: texture_2d<f32>;
@group(0) @binding(1) var goo_depth: texture_2d<f32>;
struct FullOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex
fn vs_full(@builtin(vertex_index) v: u32) -> FullOut {
    let p = vec2f(f32((v << 1u) & 2u), f32(v & 2u));
    var out: FullOut;
    out.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0);
    out.uv = vec2f(p.x, 1.0 - p.y);
    return out;
}
struct Out { @builtin(frag_depth) depth: f32, @location(0) color: vec4f };
@fragment
fn fs_composite(in: FullOut) -> Out {
    let size = vec2i(textureDimensions(goo_color));
    let h = in.uv * vec2f(size) - 0.5;
    let b = vec2i(floor(h));
    let f = h - floor(h);
    var sum = vec3f(0.0);
    var cover = 0.0;
    var depth = 1.0;
    for (var k = 0; k < 4; k++) {
        let o = vec2i(k & 1, k >> 1u);
        let q = clamp(b + o, vec2i(0), size - 1);
        let c = textureLoad(goo_color, q, 0);
        let w = mix(1.0 - f.x, f.x, f32(o.x)) * mix(1.0 - f.y, f.y, f32(o.y)) * c.a;
        sum += c.rgb * w;
        cover += w;
        if (c.a > 0.0) { depth = min(depth, textureLoad(goo_depth, q, 0).r); }
    }
    if (cover < 0.02) { discard; }
    var out: Out;
    out.color = vec4f(sum / cover, smoothstep(0.0, 1.0, min(cover * 1.6, 1.0)));
    out.depth = depth;
    return out;
}
"#;
const GOO_COLOR: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;
const GOO_DEPTH: wgpu::TextureFormat = wgpu::TextureFormat::R32Float;
/// The most blobs a goo holds.
pub(crate) const MAX_BLOBS: u32 = 256;
const BLOB_BYTES: u64 = 176;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Finish {
    Milk,
    Chrome,
    Iridescent,
    Glass,
    Glow,
    /// Saturated colour under a hard clear coat (paint).
    Gloss,
}

impl Finish {
    fn parse(s: &str) -> Self {
        match s {
            "chrome" => Self::Chrome,
            "iridescent" => Self::Iridescent,
            "glass" => Self::Glass,
            "glow" => Self::Glow,
            "gloss" => Self::Gloss,
            _ => Self::Milk,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Settings {
    pub(crate) count: u32,
    pub(crate) size: [f32; 2],
    pub(crate) center: [f32; 3],
    pub(crate) spread: f32,
    pub(crate) flow: f32,
    pub(crate) flow_scale: f32,
    pub(crate) speed: f32,
    pub(crate) cohesion: f32,
    pub(crate) merge: f32,
    pub(crate) stretch: f32,
    pub(crate) wobble: f32,
    pub(crate) gravity: [f32; 3],
    pub(crate) drag: f32,
    pub(crate) floor: Option<f32>,
    pub(crate) colliders: Vec<[f32; 4]>,
    pub(crate) splash: f32,
    /// The beat, 0..1: each rise throws the goo out.
    pub(crate) impulse: f32,
    /// How strongly the music's kicks splash it (0: not at all).
    pub(crate) react: f32,
    /// The master audio's kick this frame (set by the layer, not parsed).
    pub(crate) beat: f32,
    pub(crate) finish: Finish,
    pub(crate) roughness: f32,
    pub(crate) glow: f32,
    pub(crate) ior: f32,
    /// Linear colours.
    pub(crate) color_a: [f32; 3],
    pub(crate) color_b: [f32; 3],
    pub(crate) swirl: f32,
    pub(crate) swirl_scale: f32,
    pub(crate) picture_mix: f32,
    pub(crate) picture_scale: f32,
    pub(crate) seed: u32,
    /// 0 cloud, 1 vortex, 2 tendrils.
    pub(crate) motion: u32,
    /// Sheets: 0 round, 1 flat ribbons and splashes.
    pub(crate) flatten: f32,
    /// The share of blobs that ride the flow as hard beads, and of those, the metal ones.
    pub(crate) beads: f32,
    pub(crate) bead_metal: f32,
    pub(crate) bead_color: [f32; 3],
    /// A studio sweep behind the goo (0: the stage shows through), top and bottom colours.
    pub(crate) backdrop: f32,
    pub(crate) backdrop_top: [f32; 3],
    pub(crate) backdrop_low: [f32; 3],
    /// A strand's tip thickness, as a share of its blob's radius (thin drips .. blunt arms).
    pub(crate) tip: f32,
    /// How wide the vortex turns (a share of the spread).
    pub(crate) vortex_width: f32,
    /// A bead's size (a share of its blob's radius) and how much beads differ.
    pub(crate) bead_size: f32,
    pub(crate) bead_variety: f32,
    pub(crate) hero: Hero,
}

/// The centre object: traced exactly at full resolution before the goo,
/// which flows round it. It spins, and pulses on the kick.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Hero {
    /// 0 none, 1 mirror ball, 2 blob, 3 crystal, 4 knot, 5 gyroid orb, 6 atom, 7 shape cycle, 8 star, 9 sphere.
    pub(crate) kind: u32,
    pub(crate) radius: f32,
    pub(crate) position: Option<[f32; 3]>,
    /// Turns a second (radians), faster on the beat.
    pub(crate) spin: f32,
    /// 0 as designed, 1 mirror, 2 gold, 3 lacquer, 4 pearl, 5 glass, 6 iridescent, 7 the goo's colours.
    pub(crate) finish: u32,
    pub(crate) color: [f32; 3],
    pub(crate) glow: f32,
    /// How much the kick swells, spins and lights it.
    pub(crate) react: f32,
}

impl Hero {
    fn parse(v: &Value) -> Self {
        let kind = match v.get("centre").and_then(Value::as_str).unwrap_or("none") {
            "mirrorBall" => 1,
            "blob" => 2,
            "crystal" => 3,
            "knot" => 4,
            "gyroid" => 5,
            "atom" => 6,
            "cycle" => 7,
            "star" => 8,
            "sphere" => 9,
            _ => 0,
        };
        let finish = match v.get("centreFinish").and_then(Value::as_str).unwrap_or("auto") {
            "mirror" => 1,
            "gold" => 2,
            "lacquer" => 3,
            "pearl" => 4,
            "glass" => 5,
            "iridescent" => 6,
            "goo" => 7,
            _ => 0,
        };
        Self {
            kind,
            radius: num(v, "centreSize", 0.05, 3., 0.55),
            position: v.get("centrePos").map(|_| vec3(v, "centrePos", 20., [0., 1.2, 0.])),
            spin: num(v, "centreSpin", -6., 6., 0.3),
            finish,
            color: vec3(v, "centreColor", 4., [1.; 3]),
            glow: num(v, "centreGlow", 0., 8., 0.),
            react: num(v, "centreReact", 0., 2., 0.8),
        }
    }
}

fn num(v: &Value, key: &str, min: f32, max: f32, default: f32) -> f32 {
    v.get(key).and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite()).map_or(default, |x| x.clamp(min, max))
}

fn vec3(v: &Value, key: &str, limit: f32, default: [f32; 3]) -> [f32; 3] {
    let Some(a) = v.get(key).and_then(Value::as_array).filter(|a| a.len() >= 3) else { return default };
    std::array::from_fn(|k| a[k].as_f64().map_or(default[k], |x| (x as f32).clamp(-limit, limit)))
}

impl Settings {
    pub(crate) fn parse(v: &Value) -> Self {
        let colliders = v.get("colliders").and_then(Value::as_array).map(|list| {
            list.iter().filter_map(|c| {
                let a = c.as_array()?;
                let f = |k: usize| a.get(k).and_then(Value::as_f64).map(|x| x as f32);
                Some([f(0)?.clamp(-20., 20.), f(1)?.clamp(-20., 20.), f(2)?.clamp(-20., 20.), f(3)?.clamp(0., 10.)])
            }).take(4).collect()
        }).unwrap_or_default();
        Self {
            count: num(v, "count", 1., MAX_BLOBS as f32, 72.) as u32,
            size: [num(v, "sizeMin", 0.01, 1., 0.05), num(v, "sizeMax", 0.01, 1.5, 0.22)],
            center: vec3(v, "center", 20., [0., 1.2, 0.]),
            spread: num(v, "spread", 0.1, 6., 1.1),
            flow: num(v, "flow", 0., 6., 1.2),
            flow_scale: num(v, "flowScale", 0.1, 6., 1.3),
            speed: num(v, "speed", 0., 4., 1.),
            cohesion: num(v, "cohesion", 0., 6., 0.9),
            merge: num(v, "merge", 0.005, 0.5, 0.12),
            stretch: num(v, "stretch", 0., 1.5, 0.35),
            wobble: num(v, "wobble", 0., 2., 0.6),
            gravity: vec3(v, "gravity", 30., [0.; 3]),
            drag: num(v, "drag", 0., 8., 0.9),
            floor: v.get("floor").and_then(Value::as_f64).map(|y| y as f32),
            colliders,
            splash: num(v, "splash", 0., 12., 3.),
            impulse: num(v, "impulse", 0., 1., 0.),
            react: num(v, "react", 0., 2., 0.6),
            beat: 0.,
            finish: Finish::parse(v.get("finish").and_then(Value::as_str).unwrap_or("milk")),
            roughness: num(v, "roughness", 0.01, 1., 0.08),
            glow: num(v, "glow", 0., 8., 0.),
            ior: num(v, "ior", 1.0, 2.5, 1.33),
            color_a: vec3(v, "colorA", 4., [0.95, 0.32, 0.62]),
            color_b: vec3(v, "colorB", 4., [0.25, 0.55, 1.0]),
            swirl: num(v, "swirl", 0., 3., 0.6),
            swirl_scale: num(v, "swirlScale", 0.1, 8., 1.6),
            picture_mix: num(v, "pictureMix", 0., 1., 0.),
            picture_scale: num(v, "pictureScale", 0.1, 8., 1.),
            seed: num(v, "seed", 0., 65535., 7.) as u32,
            motion: match v.get("motion").and_then(Value::as_str).unwrap_or("cloud") {
                "vortex" => 1,
                "tendrils" => 2,
                _ => 0,
            },
            flatten: num(v, "flatten", 0., 1., 0.),
            beads: num(v, "beads", 0., 1., 0.),
            bead_metal: num(v, "beadMetal", 0., 1., 0.5),
            bead_color: vec3(v, "beadColor", 4., [0.25, 0.62, 0.7]),
            backdrop: num(v, "backdrop", 0., 4., 0.),
            backdrop_top: vec3(v, "backdropTop", 4., [0.55, 0.62, 0.72]),
            backdrop_low: vec3(v, "backdropLow", 4., [0.2, 0.23, 0.3]),
            tip: num(v, "tip", 0.02, 1., 0.12),
            vortex_width: num(v, "vortexWidth", 0.2, 3., 1.),
            bead_size: num(v, "beadSize", 0.2, 5., 1.3),
            bead_variety: num(v, "beadVariety", 0., 1., 0.),
            hero: Hero::parse(v),
        }
    }
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct Uniform {
    motion: [f32; 4],
    shape: [f32; 4],
    force: [f32; 4],
    center: [f32; 4],
    splash: [f32; 4],
    look: [f32; 4],
    col_a: [f32; 4],
    col_b: [f32; 4],
    tex: [f32; 4],
    size: [f32; 4],
    colliders: [[f32; 4]; 4],
    extra: [f32; 4],
    bead: [f32; 4],
    back_top: [f32; 4],
    back_low: [f32; 4],
    view_proj: [[f32; 4]; 4],
    screen: [f32; 4],
    strand: [f32; 4],
    tune: [f32; 4],
    hero: [f32; 4],
    hero_pos: [f32; 4],
    hero_col: [f32; 4],
    hero_more: [f32; 4],
    eye: [f32; 4],
}

pub(crate) struct Engine {
    /// Pixels a side of a screen tile (the shader's `TILE`).
    tile: u32,
    /// The trace's group of pixels (the shader's `GROUP_W` x `GROUP_H`).
    group: (u32, u32),
    /// Ping-pong: the step reads one and writes the other (`current`
    /// holds this frame's blobs after the step).
    blobs: [wgpu::Buffer; 2],
    current: usize,
    /// Each blob entry's bound, written by the step (see `seg_bounds`).
    bounds: wgpu::Buffer,
    uniform: wgpu::Buffer,
    step: wgpu::ComputePipeline,
    /// `step_groups[k]` reads `blobs[k]` and writes `blobs[1 - k]`.
    step_groups: [wgpu::BindGroup; 2],
    /// The trace (cs_goo) and its group's layout.
    draw: wgpu::ComputePipeline,
    trace_layout: wgpu::BindGroupLayout,
    draw_layout: wgpu::BindGroupLayout,
    bin: wgpu::ComputePipeline,
    composite: wgpu::RenderPipeline,
    composite_layout: wgpu::BindGroupLayout,
    /// Full resolution, before the goo: the sweep, then the centre object.
    backdrop: wgpu::RenderPipeline,
    hero: wgpu::RenderPipeline,
    /// Light the object gives off round itself (an atom's orbits), added.
    hero_glow: wgpu::RenderPipeline,
    /// The centre object's kick envelope, spin angle and animation phase.
    hero_state: [f32; 3],
    /// The half-resolution goo: (width, height, colour + coverage, depth).
    half: Option<(u32, u32, wgpu::TextureView, wgpu::TextureView)>,
    bin_layout: wgpu::BindGroupLayout,
    /// Per screen tile, the segments that can touch it: (tiles across,
    /// tiles down, slots a tile holds, buffer).
    tiles: Option<(u32, u32, u32, wgpu::Buffer)>,
    sampler: wgpu::Sampler,
    blank: wgpu::TextureView,
    copies: Option<(u32, u32, wgpu::Texture, wgpu::TextureView, wgpu::Texture, wgpu::TextureView)>,
    /// Re-seed next frame (first frame, count or seed changed).
    reset: bool,
    seeded: Option<(u32, u32)>,
    last_time: Option<f32>,
    last_impulse: f32,
    frame: Uniform,
}

/// The step's source (it owns the blobs at group 0), the drawing's (it
/// reads them at group 1, after the frame and lights) and the binning's
/// (blobs into screen tiles, at group 0).
#[cfg(test)]
thread_local! {
    /// Benches: the goo source the next engine compiles (A/B a shader edit).
    pub(crate) static SOURCE_OVERRIDE: std::cell::RefCell<Option<&'static str>> = const { std::cell::RefCell::new(None) };
}

fn sources() -> (String, String, String) {
    let past_line = |s: &str| -> String { s.split_once('\n').map_or(String::new(), |(_, d)| d.to_string()) };
    #[cfg(test)]
    let shader: &'static str = SOURCE_OVERRIDE.with(|o| *o.borrow()).unwrap_or(SHADER);
    #[cfg(not(test))]
    let shader: &'static str = SHADER;
    let (head, rest) = shader.split_once("@compute").expect("goo step");
    let (step_body, after) = rest.split_once("// ── Drawing").expect("goo drawing");
    let after = past_line(after);
    let (drawing, binning) = after.split_once("// ── Binning").expect("goo binning");
    let read = head.replace("var<storage, read_write>", "var<storage, read>");
    let step = format!("{}@compute{}", head.replace("@group(1)", "@group(0)"), step_body);
    let draw = format!("{}{}{}{}", super::FRAME_PRELUDE, super::LIGHT_FNS, read, drawing);
    let bin = format!("{}{}", read.replace("@group(1)", "@group(0)"), past_line(binning));
    (step, draw, bin)
}

/// A `const NAME: u32 = Nu;` from the shader (8 when absent).
fn shader_u32(source: &str, name: &str) -> u32 {
    source.split_once(&format!("const {name}: u32 = ")).and_then(|(_, rest)| rest.split_once("u;")).and_then(|(n, _)| n.trim().parse().ok()).unwrap_or(8)
}

/// Pixels a side of a screen tile: the shader's `TILE`, read from it.
fn tile_px(source: &str) -> u32 {
    source.split_once("const TILE: f32 = ").and_then(|(_, rest)| rest.split_once(';')).and_then(|(n, _)| n.trim().parse::<f32>().ok()).map_or(32, |n| n as u32)
}
/// Entries a blob can put in a tile: its strand's segments (a bead: one).
const ENTRIES_PER_BLOB: u32 = 7;
/// The most the tile lists may hold (bytes): at 4K a full 256-blob goo
/// would want 67 MB, so there the lists cap and drop their farthest bands.
const TILE_BUDGET: u64 = 48 << 20;

/// Slots a tile's list holds (its count, then entries) for `count` blobs
/// over `tiles` tiles: room for every segment, within the budget.
fn tile_slots(count: u32, tiles: u64) -> u32 {
    let full = count.max(1) * ENTRIES_PER_BLOB + 1;
    full.min((TILE_BUDGET / (tiles.max(1) * 4)) as u32).max(2)
}

impl Engine {
    pub(crate) fn new(device: &wgpu::Device, lit_layout: &wgpu::BindGroupLayout) -> Self {
        let module = |label: &str, src: String| device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some(label), source: wgpu::ShaderSource::Wgsl(src.into()) });
        let (step_src, draw_src, bin_src) = sources();
        let tile = tile_px(&draw_src);
        let group = (shader_u32(&draw_src, "GROUP_W"), shader_u32(&draw_src, "GROUP_H"));
        let step_module = module("Goo Step", step_src);
        let draw_module = module("Goo Draw", draw_src);
        let bin_module = module("Goo Bin", bin_src);

        let blob_buffer = || device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Goo Blobs"), size: BLOB_BYTES * MAX_BLOBS as u64,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false,
        });
        let blobs = [blob_buffer(), blob_buffer()];
        let bounds = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Goo Bounds"), size: 16 * 8 * MAX_BLOBS as u64,
            usage: wgpu::BufferUsages::STORAGE, mapped_at_creation: false,
        });
        let uniform = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Goo"), size: std::mem::size_of::<Uniform>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false,
        });
        let compute = wgpu::ShaderStages::COMPUTE;
        let step_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Goo Step"),
            entries: &[
                super::uniform_layout_entry(0, compute),
                wgpu::BindGroupLayoutEntry { binding: 1, visibility: compute, ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: false }, has_dynamic_offset: false, min_binding_size: None }, count: None },
                wgpu::BindGroupLayoutEntry { binding: 7, visibility: compute, ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: true }, has_dynamic_offset: false, min_binding_size: None }, count: None },
                wgpu::BindGroupLayoutEntry { binding: 8, visibility: compute, ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: false }, has_dynamic_offset: false, min_binding_size: None }, count: None },
            ],
        });
        let step = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("Goo Step"),
            layout: Some(&device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: None, bind_group_layouts: &[Some(&step_layout)], immediate_size: 0 })),
            module: &step_module, entry_point: Some("step"), compilation_options: Default::default(), cache: None,
        });
        let step_group = |k: usize| device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Goo Step"), layout: &step_layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: uniform.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: blobs[1 - k].as_entire_binding() },
                wgpu::BindGroupEntry { binding: 7, resource: blobs[k].as_entire_binding() },
                wgpu::BindGroupEntry { binding: 8, resource: bounds.as_entire_binding() },
            ],
        });
        let step_groups = [step_group(0), step_group(1)];

        let frag = wgpu::ShaderStages::FRAGMENT;
        let texture = |binding, sample_type| wgpu::BindGroupLayoutEntry {
            binding, visibility: frag,
            ty: wgpu::BindingType::Texture { sample_type, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false },
            count: None,
        };
        let draw_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Goo Draw"),
            entries: &[
                super::uniform_layout_entry(0, frag),
                wgpu::BindGroupLayoutEntry { binding: 1, visibility: frag, ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: true }, has_dynamic_offset: false, min_binding_size: None }, count: None },
                texture(2, wgpu::TextureSampleType::Float { filterable: true }),
                texture(3, wgpu::TextureSampleType::Depth),
                wgpu::BindGroupLayoutEntry { binding: 4, visibility: frag, ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering), count: None },
                texture(5, wgpu::TextureSampleType::Float { filterable: true }),
                wgpu::BindGroupLayoutEntry { binding: 6, visibility: frag, ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: true }, has_dynamic_offset: false, min_binding_size: None }, count: None },
                wgpu::BindGroupLayoutEntry { binding: 8, visibility: frag, ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: true }, has_dynamic_offset: false, min_binding_size: None }, count: None },
            ],
        });
        let storage = |binding, read_only| wgpu::BindGroupLayoutEntry {
            binding, visibility: compute,
            ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only }, has_dynamic_offset: false, min_binding_size: None },
            count: None,
        };
        let bin_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Goo Bin"),
            entries: &[super::uniform_layout_entry(0, compute), storage(1, true), storage(2, false), storage(8, true)],
        });
        let bin = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("Goo Bin"),
            layout: Some(&device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: None, bind_group_layouts: &[Some(&bin_layout)], immediate_size: 0 })),
            module: &bin_module, entry_point: Some("bin"), compilation_options: Default::default(), cache: None,
        });
        // The trace: a compute pass over the half-resolution frame (cs_goo).
        let comp = wgpu::ShaderStages::COMPUTE;
        let trace_texture = |binding, sample_type| wgpu::BindGroupLayoutEntry {
            binding, visibility: comp,
            ty: wgpu::BindingType::Texture { sample_type, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false },
            count: None,
        };
        let trace_buffer = |binding| wgpu::BindGroupLayoutEntry { binding, visibility: comp, ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: true }, has_dynamic_offset: false, min_binding_size: None }, count: None };
        let written = |binding, format| wgpu::BindGroupLayoutEntry {
            binding, visibility: comp,
            ty: wgpu::BindingType::StorageTexture { access: wgpu::StorageTextureAccess::WriteOnly, format, view_dimension: wgpu::TextureViewDimension::D2 },
            count: None,
        };
        let trace_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Goo Trace"),
            entries: &[
                super::uniform_layout_entry(0, comp),
                trace_buffer(1),
                trace_texture(2, wgpu::TextureSampleType::Float { filterable: true }),
                trace_texture(3, wgpu::TextureSampleType::Depth),
                wgpu::BindGroupLayoutEntry { binding: 4, visibility: comp, ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering), count: None },
                trace_texture(5, wgpu::TextureSampleType::Float { filterable: true }),
                trace_buffer(6),
                trace_buffer(8),
                written(10, GOO_COLOR),
                written(11, GOO_DEPTH),
            ],
        });
        let draw = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("Goo Trace"),
            layout: Some(&device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: None, bind_group_layouts: &[Some(lit_layout), Some(&trace_layout)], immediate_size: 0 })),
            module: &draw_module, entry_point: Some("cs_goo"), compilation_options: Default::default(), cache: None,
        });
        let stage_pipeline = |label: &str, entry: &str, blend: Option<wgpu::BlendState>, write: bool| device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some(label),
            layout: Some(&device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: None, bind_group_layouts: &[Some(lit_layout), Some(&draw_layout)], immediate_size: 0 })),
            vertex: wgpu::VertexState { module: &draw_module, entry_point: Some("vs_full"), compilation_options: Default::default(), buffers: &[] },
            primitive: Default::default(),
            depth_stencil: Some(wgpu::DepthStencilState {
                format: DEPTH_FORMAT, depth_write_enabled: Some(write), depth_compare: Some(wgpu::CompareFunction::Less),
                stencil: Default::default(), bias: Default::default(),
            }),
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &draw_module, entry_point: Some(entry), compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState { format: HDR_FORMAT, blend, write_mask: wgpu::ColorWrites::ALL })],
            }),
            multiview_mask: None,
            cache: None,
        });
        let backdrop = stage_pipeline("Goo Backdrop", "fs_backdrop", None, true);
        let hero = stage_pipeline("Goo Centre Object", "fs_hero", Some(wgpu::BlendState::ALPHA_BLENDING), true);
        let add = wgpu::BlendComponent { src_factor: wgpu::BlendFactor::One, dst_factor: wgpu::BlendFactor::One, operation: wgpu::BlendOperation::Add };
        let keep = wgpu::BlendComponent { src_factor: wgpu::BlendFactor::Zero, dst_factor: wgpu::BlendFactor::One, operation: wgpu::BlendOperation::Add };
        let hero_glow = stage_pipeline("Goo Centre Glow", "fs_hero_glow", Some(wgpu::BlendState { color: add, alpha: keep }), false);
        let composite_module = module("Goo Composite", COMPOSITE.to_string());
        let composite_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Goo Composite"),
            entries: &[texture(0, wgpu::TextureSampleType::Float { filterable: false }), texture(1, wgpu::TextureSampleType::Float { filterable: false })],
        });
        let composite = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Goo Composite"),
            layout: Some(&device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: None, bind_group_layouts: &[Some(&composite_layout)], immediate_size: 0 })),
            vertex: wgpu::VertexState { module: &composite_module, entry_point: Some("vs_full"), compilation_options: Default::default(), buffers: &[] },
            primitive: Default::default(),
            depth_stencil: Some(wgpu::DepthStencilState {
                format: DEPTH_FORMAT, depth_write_enabled: Some(true), depth_compare: Some(wgpu::CompareFunction::Less),
                stencil: Default::default(), bias: Default::default(),
            }),
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &composite_module, entry_point: Some("fs_composite"), compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState { format: HDR_FORMAT, blend: Some(wgpu::BlendState::ALPHA_BLENDING), write_mask: wgpu::ColorWrites::ALL })],
            }),
            multiview_mask: None,
            cache: None,
        });
        let blank = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Goo No Picture"), size: wgpu::Extent3d { width: 1, height: 1, depth_or_array_layers: 1 },
            mip_level_count: 1, sample_count: 1, dimension: wgpu::TextureDimension::D2, format: wgpu::TextureFormat::Rgba8Unorm,
            usage: wgpu::TextureUsages::TEXTURE_BINDING, view_formats: &[],
        }).create_view(&Default::default());
        Self {
            tile,
            group,
            blobs, current: 0, bounds, uniform, step, step_groups, draw, trace_layout, draw_layout, bin, bin_layout, tiles: None, composite, composite_layout, half: None,
            backdrop, hero, hero_glow, hero_state: [0.0; 3],
            sampler: device.create_sampler(&wgpu::SamplerDescriptor {
                mag_filter: wgpu::FilterMode::Linear, min_filter: wgpu::FilterMode::Linear,
                address_mode_u: wgpu::AddressMode::Repeat, address_mode_v: wgpu::AddressMode::Repeat, ..Default::default()
            }),
            blank,
            copies: None,
            reset: true,
            seeded: None,
            last_time: None,
            last_impulse: 0.0,
            frame: bytemuck::Zeroable::zeroed(),
        }
    }

    /// Move the blobs one frame.
    pub(crate) fn update(&mut self, queue: &wgpu::Queue, encoder: &mut wgpu::CommandEncoder, s: &Settings, time: f32, has_picture: bool) {
        let dt = match self.last_time {
            Some(last) if time > last && time - last < 0.25 => time - last,
            Some(_) => 1.0 / 60.0,
            None => 0.0,
        };
        self.last_time = Some(time);
        if self.seeded != Some((s.count, s.seed)) {
            self.seeded = Some((s.count, s.seed));
            self.reset = true;
        }
        // A rising beat (the impulse, or the music's kick) throws the goo out once.
        let level = s.impulse.max(s.beat * s.react).min(1.0);
        let kick = if level > self.last_impulse + 0.08 && level > 0.25 { level } else { 0.0 };
        self.last_impulse = level;
        // The centre object: its kick envelope, spin and phase run on, faster on the beat.
        let hero = &s.hero;
        let hero_at = hero.position.unwrap_or(s.center);
        let pulse = (s.beat * hero.react).min(1.0).max(self.hero_state[0] * (-dt * 5.0).exp());
        self.hero_state[0] = pulse;
        self.hero_state[1] = (self.hero_state[1] + dt * hero.spin * (1.0 + 2.0 * pulse * hero.react)) % std::f32::consts::TAU;
        self.hero_state[2] = (self.hero_state[2] + dt * s.speed.max(0.05) * (1.0 + 2.5 * pulse * hero.react)) % 7000.0;
        // (The step keeps the goo off the center object itself.)
        let mut colliders = [[0.0; 4]; 4];
        for (slot, c) in colliders.iter_mut().zip(&s.colliders) {
            *slot = *c;
        }
        self.frame = Uniform {
            motion: [dt.min(1.0 / 30.0) * s.speed, time, s.flow, s.flow_scale],
            shape: [s.count as f32, s.stretch, s.merge, s.cohesion],
            force: [s.gravity[0], s.gravity[1], s.gravity[2], s.drag],
            center: [s.center[0], s.center[1], s.center[2], s.spread],
            splash: [kick, s.splash, s.floor.unwrap_or(-100.0), if self.reset { 1.0 } else { 0.0 }],
            look: [s.finish as u32 as f32, s.roughness, s.glow, s.ior],
            col_a: [s.color_a[0], s.color_a[1], s.color_a[2], s.swirl],
            col_b: [s.color_b[0], s.color_b[1], s.color_b[2], s.swirl_scale],
            tex: [s.picture_mix, s.picture_scale, if has_picture { 1.0 } else { 0.0 }, s.speed],
            size: [s.size[0].min(s.size[1]), s.size[1].max(s.size[0]), s.seed as f32, s.wobble],
            colliders,
            extra: [s.motion as f32, s.flatten, s.beads, s.bead_metal],
            bead: [s.bead_color[0], s.bead_color[1], s.bead_color[2], s.backdrop],
            back_top: [s.backdrop_top[0], s.backdrop_top[1], s.backdrop_top[2], 0.0],
            back_low: [s.backdrop_low[0], s.backdrop_low[1], s.backdrop_low[2], 0.0],
            view_proj: self.frame.view_proj,
            screen: self.frame.screen,
            strand: [s.tip, self.frame.strand[1], 0.0, 0.0],
            tune: [s.vortex_width, s.bead_size, s.bead_variety, 0.0],
            hero: [hero.kind as f32, hero.radius, self.hero_state[1], pulse],
            hero_pos: [hero_at[0], hero_at[1], hero_at[2], hero.finish as f32],
            hero_col: [hero.color[0], hero.color[1], hero.color[2], hero.glow],
            hero_more: [self.hero_state[2], hero.react, 0.0, 0.0],
            eye: self.frame.eye,
        };
        self.reset = false;
        queue.write_buffer(&self.uniform, 0, bytemuck::bytes_of(&self.frame));
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Goo Step"), timestamp_writes: None });
        pass.set_pipeline(&self.step);
        pass.set_bind_group(0, &self.step_groups[self.current], &[]);
        pass.dispatch_workgroups(s.count.div_ceil(64), 1, 1);
        self.current = 1 - self.current;
    }

    /// Draw the goo over the lit frame (after the opaque surfaces, before the fog).
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn encode(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, encoder: &mut wgpu::CommandEncoder, targets: &super::gbuffer::FrameTargets, lit_group: &wgpu::BindGroup, picture: Option<&wgpu::TextureView>, view_proj: super::camera::Mat4, focal_px: f32, eye: super::camera::Vec3) {
        let (w, h) = (targets.width, targets.height);
        // Bin the blobs into screen tiles: a pixel then looks only at its tile's.
        let (across, down) = (w.div_ceil(self.tile), h.div_ceil(self.tile));
        let slots = tile_slots(self.frame.shape[0] as u32, across as u64 * down as u64);
        if self.tiles.as_ref().is_none_or(|t| t.0 != across || t.1 != down || t.2 != slots) {
            let buffer = device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("Goo Tiles"), size: across as u64 * down as u64 * slots as u64 * 4,
                usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC, mapped_at_creation: false,
            });
            self.tiles = Some((across, down, slots, buffer));
        }
        self.frame.view_proj = view_proj;
        self.frame.eye = [eye[0], eye[1], eye[2], 1.0];
        self.frame.screen = [w as f32, h as f32, across as f32, focal_px];
        self.frame.strand[1] = slots as f32;
        queue.write_buffer(&self.uniform, 0, bytemuck::bytes_of(&self.frame));
        let Some((_, _, _, tiles)) = self.tiles.as_ref() else { return };
        {
            let group = crate::gpu_object_cache::bind_group(device, Some("Goo Bin"), &self.bin_layout, &[
                wgpu::BindGroupEntry { binding: 0, resource: self.uniform.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: self.blobs[self.current].as_entire_binding() },
                wgpu::BindGroupEntry { binding: 2, resource: tiles.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 8, resource: self.bounds.as_entire_binding() },
            ]);
            let slot = crate::pass_timing::slot("goo-bin");
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Goo Bin"), timestamp_writes: crate::pass_timing::compute_writes(&slot) });
            pass.set_pipeline(&self.bin);
            pass.set_bind_group(0, &group, &[]);
            pass.dispatch_workgroups((across * down).div_ceil(64), 1, 1);
        }
        let backdrop_on = self.frame.bead[3] > 0.0;
        let hero_on = self.frame.hero[0] > 0.0;
        if self.copies.as_ref().is_none_or(|c| c.0 != w || c.1 != h) {
            let make = |label: &str, format| {
                let t = device.create_texture(&wgpu::TextureDescriptor {
                    label: Some(label), size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
                    mip_level_count: 1, sample_count: 1, dimension: wgpu::TextureDimension::D2, format,
                    usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST, view_formats: &[],
                });
                let v = t.create_view(&Default::default());
                (t, v)
            };
            let (ct, cv) = make("Goo Scene", HDR_FORMAT);
            let (dt, dv) = make("Goo Depth", DEPTH_FORMAT);
            self.copies = Some((w, h, ct, cv, dt, dv));
        }
        let Some((_, _, ct, cv, dt, dv)) = self.copies.as_ref() else { return };
        let group = crate::gpu_object_cache::bind_group(device, Some("Goo Draw"), &self.draw_layout, &[
            wgpu::BindGroupEntry { binding: 0, resource: self.uniform.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 1, resource: self.blobs[self.current].as_entire_binding() },
            wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::TextureView(cv) },
            wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::TextureView(dv) },
            wgpu::BindGroupEntry { binding: 4, resource: wgpu::BindingResource::Sampler(&self.sampler) },
            wgpu::BindGroupEntry { binding: 5, resource: wgpu::BindingResource::TextureView(picture.unwrap_or(&self.blank)) },
            wgpu::BindGroupEntry { binding: 6, resource: tiles.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 8, resource: self.bounds.as_entire_binding() },
        ]);
        // The sweep where the stage is empty, and the centre object over it,
        // at full resolution; the goo's copies of the frame then include them.
        if backdrop_on || hero_on {
            let slot = crate::pass_timing::slot("goo-centre");
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("Goo Backdrop And Centre"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &targets.hdr_color.1, resolve_target: None, depth_slice: None,
                    ops: wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store },
                })],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: &targets.depth.1,
                    depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store }),
                    stencil_ops: None,
                }),
                timestamp_writes: crate::pass_timing::render_writes(&slot),
                occlusion_query_set: None,
                multiview_mask: None,
            });
            pass.set_bind_group(0, lit_group, &[]);
            pass.set_bind_group(1, &group, &[]);
            if backdrop_on {
                pass.set_pipeline(&self.backdrop);
                pass.draw(0..3, 0..1);
            }
            if hero_on {
                pass.set_pipeline(&self.hero);
                pass.draw(0..3, 0..1);
                if self.frame.hero[0] as u32 == 6 {
                    pass.set_pipeline(&self.hero_glow);
                    pass.draw(0..3, 0..1);
                }
            }
        }
        let size = wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 };
        encoder.copy_texture_to_texture(targets.hdr_color.0.as_image_copy(), ct.as_image_copy(), size);
        encoder.copy_texture_to_texture(targets.depth.0.as_image_copy(), dt.as_image_copy(), size);
        // Trace at full native resolution up to 1280px wide (crisp HD preview &
        // 720p/1080p-scaled stages) and half-resolution above 1280px for 4K 60fps.
        let (hw, hh) = if w <= 1280 { (w.max(1), h.max(1)) } else { (w.div_ceil(2), h.div_ceil(2)) };
        if self.half.as_ref().is_none_or(|t| t.0 != hw || t.1 != hh) {
            let make = |label: &str, format| device.create_texture(&wgpu::TextureDescriptor {
                label: Some(label), size: wgpu::Extent3d { width: hw, height: hh, depth_or_array_layers: 1 },
                mip_level_count: 1, sample_count: 1, dimension: wgpu::TextureDimension::D2, format,
                usage: wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::TEXTURE_BINDING, view_formats: &[],
            }).create_view(&Default::default());
            self.half = Some((hw, hh, make("Goo Half Colour", GOO_COLOR), make("Goo Half Depth", GOO_DEPTH)));
        }
        let Some((_, _, half_color, half_depth)) = self.half.as_ref() else { return };
        let slot = crate::pass_timing::slot("goo");
        {
            let trace_group = crate::gpu_object_cache::bind_group(device, Some("Goo Trace"), &self.trace_layout, &[
                wgpu::BindGroupEntry { binding: 0, resource: self.uniform.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: self.blobs[self.current].as_entire_binding() },
                wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::TextureView(cv) },
                wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::TextureView(dv) },
                wgpu::BindGroupEntry { binding: 4, resource: wgpu::BindingResource::Sampler(&self.sampler) },
                wgpu::BindGroupEntry { binding: 5, resource: wgpu::BindingResource::TextureView(picture.unwrap_or(&self.blank)) },
                wgpu::BindGroupEntry { binding: 6, resource: tiles.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 8, resource: self.bounds.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 10, resource: wgpu::BindingResource::TextureView(half_color) },
                wgpu::BindGroupEntry { binding: 11, resource: wgpu::BindingResource::TextureView(half_depth) },
            ]);
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor { label: Some("Goo"), timestamp_writes: crate::pass_timing::compute_writes(&slot) });
            pass.set_pipeline(&self.draw);
            pass.set_bind_group(0, lit_group, &[]);
            pass.set_bind_group(1, &trace_group, &[]);
            pass.dispatch_workgroups(hw.div_ceil(self.group.0), hh.div_ceil(self.group.1), 1);
        }
        let composite = crate::gpu_object_cache::bind_group(device, Some("Goo Composite"), &self.composite_layout, &[
            wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(half_color) },
            wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(half_depth) },
        ]);
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("Goo Composite"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: &targets.hdr_color.1, resolve_target: None, depth_slice: None,
                ops: wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store },
            })],
            depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                view: &targets.depth.1,
                depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store }),
                stencil_ops: None,
            }),
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });
        pass.set_pipeline(&self.composite);
        pass.set_bind_group(0, &composite, &[]);
        pass.draw(0..3, 0..1);
    }
}

#[cfg(test)]
impl Engine {
    /// Each screen tile's entry count (every segment that touches it), and
    /// the entries a list has room for (tests).
    pub(crate) fn tile_counts(&self, gpu: &super::TestGpu) -> (Vec<u32>, u32) {
        let Some((across, down, slots, tiles)) = self.tiles.as_ref() else { return (Vec::new(), 0) };
        let size = tiles.size();
        let staging = gpu.device.create_buffer(&wgpu::BufferDescriptor { label: None, size, usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        let mut encoder = gpu.device.create_command_encoder(&Default::default());
        encoder.copy_buffer_to_buffer(tiles, 0, &staging, 0, size);
        gpu.queue.submit([encoder.finish()]);
        staging.slice(..).map_async(wgpu::MapMode::Read, |_| {});
        let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
        let bytes = staging.slice(..).get_mapped_range().expect("mapped").to_vec();
        let words: &[u32] = bytemuck::cast_slice(&bytes);
        ((0..(*across * *down) as usize).map(|t| words[t * *slots as usize]).collect(), *slots - 1)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A dense goo (every blob big, all crowded round home) at 1080p: no
    /// screen tile may run out of slots (it would drop segments by index
    /// and show as a square patch).
    #[test]
    fn dense_goo_fits_every_tile() {
        use super::super::layer::{ForgeLayer, ForgeSceneDesc};
        let Some(gpu) = super::super::test_gpu() else {
            eprintln!("no GPU adapter: skipped");
            return;
        };
        if super::super::skip_full_frames_on_software(&gpu) {
            return;
        }
        let (width, height) = (1920u32, 1080u32);
        let format = wgpu::TextureFormat::Rgba16Float;
        let mut layer = ForgeLayer::new(&gpu.device, &gpu.queue, width, height, format);
        let output = gpu.device.create_texture(&wgpu::TextureDescriptor {
            label: None, size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
            mip_level_count: 1, sample_count: 1, dimension: wgpu::TextureDimension::D2, format,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT, view_formats: &[],
        });
        let view = output.create_view(&Default::default());
        let scenes = [
            ("dense", serde_json::json!({ "kind": "goo", "count": 256, "sizeMin": 0.12, "sizeMax": 0.45, "spread": 0.7, "stretch": 0.8, "merge": 0.2, "seed": 11 })),
            ("tendril sheets", serde_json::json!({ "kind": "goo", "finish": "gloss", "motion": "tendrils", "count": 120, "flatten": 0.8 })),
        ];
        for (name, goo) in scenes {
            let desc = ForgeSceneDesc::from_params(&serde_json::json!({ "forge": {
                "camera": { "position": [0.0, 1.2, 2.6], "target": [0, 1.2, 0], "focalLength": 35 },
                "optics": { "taa": false }, "producers": [goo] } }));
            let mut worst = (0u32, 0usize);
            for frame in 0..90 {
                let mut encoder = gpu.device.create_command_encoder(&Default::default());
                layer.render(&gpu.device, &gpu.queue, &mut encoder, &desc, 3.0 + frame as f32 / 60.0, &view, None, None);
                gpu.queue.submit([encoder.finish()]);
                if frame % 15 == 14 {
                    let (counts, room) = layer.goo_engine().unwrap().tile_counts(&gpu);
                    let full = counts.iter().filter(|c| **c > room).count();
                    let max = counts.iter().copied().max().unwrap_or(0);
                    eprintln!("[goo tiles] {name} frame {frame}: max {max} full {full} of {}", counts.len());
                    worst = (worst.0.max(max), worst.1.max(full));
                }
            }
            assert_eq!(worst.1, 0, "{name}: tiles ran out of slots (max {})", worst.0);
            assert!(worst.0 > 192, "{name}: crowded enough to have overflowed the old 192 slots");
        }
        assert!(gpu.errors.lock().unwrap().is_empty());
    }

    #[test]
    fn settings_read_with_defaults_and_clamps() {
        let s = Settings::parse(&serde_json::json!({ "count": 9999, "finish": "chrome", "colliders": [[0, 1, 0, 0.5], [1, 2]], "floor": 0 }));
        assert_eq!(s.count, MAX_BLOBS);
        assert_eq!(s.finish, Finish::Chrome);
        assert_eq!(s.colliders, vec![[0., 1., 0., 0.5]]);
        assert_eq!(s.floor, Some(0.));
        assert_eq!(s.gravity, [0.; 3], "zero gravity unless asked");
    }

    #[test]
    fn both_passes_validate() {
        let (step, draw, bin) = sources();
        for (name, src) in [("step", step), ("draw", draw), ("bin", bin), ("composite", COMPOSITE.to_string())] {
            let module = naga::front::wgsl::parse_str(&src).unwrap_or_else(|e| panic!("goo {name} parses: {}", e.emit_to_string(&src)));
            naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::all())
                .validate(&module)
                .unwrap_or_else(|e| panic!("goo {name} validates: {e:?}"));
        }
    }

    #[test]
    fn tile_lists_hold_every_segment_within_the_budget() {
        let tiles_1080 = 60 * 34;
        assert_eq!(tile_slots(72, tiles_1080), 72 * 7 + 1);
        assert_eq!(tile_slots(MAX_BLOBS, tiles_1080), MAX_BLOBS * 7 + 1, "a full goo fits at 1080p");
        let tiles_4k = 120 * 68;
        assert!(u64::from(tile_slots(MAX_BLOBS, tiles_4k)) * tiles_4k * 4 <= TILE_BUDGET);
    }

    #[test]
    fn the_step_reads_last_frame_and_writes_the_other_buffer() {
        // One buffer read and written by every thread races across workgroups.
        let (step, _, _) = sources();
        let body = step.split_once("fn step(").unwrap().1;
        assert_eq!(body.matches("blobs[").count(), body.matches("blobs[i] = b;").count(), "the step only writes `blobs`");
        assert!(body.contains("blobs_in[i]") && body.contains("blobs_in[j].pos"));
    }

    #[test]
    fn the_shader_splits_into_a_step_and_a_draw() {
        let (head, rest) = SHADER.split_once("@compute").unwrap();
        assert!(head.contains("struct Blob"));
        assert!(rest.contains("// ── Drawing") && rest.contains("fn cs_goo"));
    }
}
