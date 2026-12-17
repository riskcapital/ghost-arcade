//! Apparition 3D for the creative layers (AL3D-1..4): a Lines, Light
//! Painting, Text or SVG layer as lit geometry on its mapped surface.
//!
//! The layer's picture is a plane (`SURFACE_H` metres tall, `aspect` wide,
//! z = 0) the camera frames exactly, so everything stays where the 2D layer
//! drew it: geometry stands out of the plane toward the camera and never
//! moves across it.
//!
//! - `lines`: each line is a tube along its points (fixed topology per line,
//!   so a playing pattern's trim, fade and feather only rewrite vertices),
//!   in a fluted chrome, chamfered brass (Cathedral Loom's rail section),
//!   frosted neon or laser section;
//! - `paint`: each stroke is a ribbon with Molting Mill's foil section and
//!   analytic normals: pressure sets the width, tilt the twist and speed the
//!   taper; or, for glass, a trail of beads;
//! - `extrude`: a picture's alpha (the text or SVG drawn flat by the app),
//!   as a signed distance (exact EDT, with the alpha's own sub-pixel edge),
//!   a bevelled slab whose front, bevel and sides take their own materials.
//!
//! - `pieces`: many small slabs (a lyric line's letters), each from its own
//!   mask (sent once under a key, then referred to by it), each placed,
//!   turned, scaled and lit on its own every frame: the app's lyric look
//!   moves them (renderer/textLyricLook.ts, forge/lyric3d.ts).
//!
//! Smooth music: the producer's `audioMotion`, or the core's own bands
//! eased here, swell the depth, breathe a slab and brighten what glows.

use std::collections::HashMap;
use std::sync::Arc;

use serde_json::Value;

use super::camera::{mul, rotation_x, rotation_y, rotation_z, scale, translation, Mat4, Vec3, IDENTITY};
use super::gbuffer::{Finish, GpuMesh, Material, MeshDraw, MicroPattern, Vertex};
use super::kinetic::AudioMotion;

/// The mapped surface's height (metres) and its centre's height.
pub(crate) const SURFACE_H: f32 = 2.0;
pub(crate) const SURFACE_Y: f32 = 1.6;
/// The longest mask side the extruder meshes (the app sends at most this).
pub(crate) const MASK_MAX: u32 = 1024;
const MAX_LINES: usize = 512;
/// The most pieces one producer draws (a lyric line's letters, with room to spare).
const MAX_PIECES: usize = 600;
/// Masks and meshes a layer keeps for pieces it may show again.
const PIECE_CACHE: usize = 512;

/// Pieces' and swarms' masks by key, for the whole core: a mask arrives once
/// (the app sends it again only now and then), and a layer whose graph is
/// rebuilt must still find it.
fn piece_masks() -> &'static std::sync::Mutex<MaskCache> {
    static MASKS: std::sync::OnceLock<std::sync::Mutex<MaskCache>> = std::sync::OnceLock::new();
    MASKS.get_or_init(|| std::sync::Mutex::new(MaskCache::default()))
}

/// Masks the core keeps beyond the ones in use (a swarm's line mask is up to
/// 1024 px wide); the least recently used go first.
const MASK_CACHE: usize = 64;

/// A small LRU of masks by key. Keys in use this update are never let go,
/// so a line with more letters than the cap still finds all of them.
#[derive(Default)]
pub(crate) struct MaskCache {
    masks: HashMap<String, (Mask, u64)>,
    tick: u64,
}

impl MaskCache {
    /// Store a fresh mask, or mark a known one used; either way it is the newest.
    pub(crate) fn touch(&mut self, key: &str, fresh: Option<&Mask>) {
        self.tick += 1;
        let tick = self.tick;
        match (fresh, self.masks.get_mut(key)) {
            (Some(m), _) => { self.masks.insert(key.to_string(), (m.clone(), tick)); }
            (None, Some(have)) => have.1 = tick,
            (None, None) => {}
        }
    }

    pub(crate) fn get(&self, key: &str) -> Option<&Mask> {
        self.masks.get(key).map(|(m, _)| m)
    }

    /// Let the least recently used go until at most `MASK_CACHE` are left,
    /// never one of `keep`.
    pub(crate) fn trim(&mut self, keep: &std::collections::HashSet<&str>) {
        while self.masks.len() > MASK_CACHE {
            let oldest = self.masks.iter()
                .filter(|(k, _)| !keep.contains(k.as_str()))
                .min_by_key(|(_, (_, t))| *t)
                .map(|(k, _)| k.clone());
            let Some(k) = oldest else { break };
            self.masks.remove(&k);
        }
    }

    pub(crate) fn len(&self) -> usize {
        self.masks.len()
    }
}
const MAX_POINTS: usize = 4096;

fn num(v: &Value, key: &str, lo: f32, hi: f32, fallback: f32) -> f32 {
    v.get(key).and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite()).unwrap_or(fallback).clamp(lo, hi)
}

fn rgb(v: &Value, key: &str, fallback: Vec3) -> Vec3 {
    match v.get(key).and_then(Value::as_array) {
        Some(a) if a.len() >= 3 => std::array::from_fn(|i| a[i].as_f64().map(|x| (x as f32).clamp(0.0, 64.0)).unwrap_or(fallback[i])),
        _ => fallback,
    }
}

fn floats(v: &Value, key: &str) -> Vec<f32> {
    v.get(key).and_then(Value::as_array).map_or_else(Vec::new, |a| {
        a.iter().take(MAX_POINTS * 5).map(|x| x.as_f64().map_or(0.0, |x| x as f32)).map(|x| if x.is_finite() { x } else { 0.0 }).collect()
    })
}

/// A surface look: what a tube, ribbon or slab face is made of.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub(crate) enum Look {
    FlutedChrome,
    Chrome,
    Brass,
    FrostedNeon,
    Laser,
    LiquidChrome,
    GlassBeads,
    NeonFilament,
    GoldLeaf,
    FrostedGlass,
    Neon,
    Glass,
    Emissive,
}

impl Look {
    pub(crate) fn parse(name: &str, fallback: Look) -> Look {
        match name {
            "fluted-chrome" => Look::FlutedChrome,
            "chrome" | "mirror-chrome" | "metal" => Look::Chrome,
            "brass" | "brushed-brass" | "burnished-brass" => Look::Brass,
            "frosted-neon" | "neon-tube" => Look::FrostedNeon,
            "laser" => Look::Laser,
            "liquid-chrome" => Look::LiquidChrome,
            "glass-beads" => Look::GlassBeads,
            "neon-filament" => Look::NeonFilament,
            "gold-leaf" | "gold" => Look::GoldLeaf,
            "frosted-glass" => Look::FrostedGlass,
            "neon" | "backlit-neon" => Look::Neon,
            "glass" => Look::Glass,
            "emissive" => Look::Emissive,
            _ => fallback,
        }
    }

    /// Whether it glows (its brightness follows the line, the stroke and the music).
    fn glows(self) -> bool {
        matches!(self, Look::FrostedNeon | Look::Laser | Look::NeonFilament | Look::Neon | Look::Emissive)
    }

    /// The surface, lit by `color` (linear) where it glows, `glow` bright.
    pub(crate) fn material(self, color: Vec3, glow: f32) -> Material {
        let plain = Material { albedo: [0.5; 3], roughness: 0.4, metallic: 0.0, emissive: [0.0; 3], clearcoat: 0.0, fade: 0.0, finish: Finish::NONE };
        let e = |k: f32| color.map(|c| c * glow * k);
        match self {
            Look::Chrome | Look::FlutedChrome => Material { albedo: [0.96, 0.96, 0.97], roughness: 0.045, metallic: 1.0, ..plain },
            Look::LiquidChrome => Material {
                albedo: [0.95, 0.95, 0.96], roughness: 0.03, metallic: 1.0,
                finish: Finish { micro: MicroPattern::Liquid, micro_scale: 60.0, micro_strength: 0.35, ..Finish::NONE }, ..plain
            },
            Look::Brass => Material {
                albedo: [0.89, 0.66, 0.33], roughness: 0.24, metallic: 1.0,
                finish: Finish { anisotropy: 0.55, micro: MicroPattern::Brushed, micro_scale: 160.0, micro_strength: 0.45, ..Finish::NONE }, ..plain
            },
            Look::GoldLeaf => Material {
                albedo: [1.0, 0.76, 0.33], roughness: 0.17, metallic: 1.0,
                finish: Finish { anisotropy: 0.4, micro: MicroPattern::Hammered, micro_scale: 90.0, micro_strength: 0.3, ..Finish::NONE }, ..plain
            },
            Look::FrostedNeon => Material {
                albedo: [0.82, 0.84, 0.86], roughness: 0.42, clearcoat: 1.0, emissive: e(2.4),
                finish: Finish { sss: 0.7, sss_color: color, micro: MicroPattern::Frost, micro_scale: 120.0, micro_strength: 0.4, ..Finish::NONE }, ..plain
            },
            Look::Laser => Material { albedo: [0.02; 3], roughness: 0.3, emissive: e(16.0), ..plain },
            Look::NeonFilament => Material { albedo: [0.05, 0.05, 0.055], roughness: 0.22, metallic: 1.0, ..plain },
            Look::Neon => Material { albedo: color.map(|c| 0.04 + 0.2 * c.min(1.0)), roughness: 0.4, clearcoat: 1.0, emissive: e(1.8), finish: Finish { sss: 0.6, sss_color: color, ..Finish::NONE }, ..plain },
            Look::Emissive => Material { albedo: color.map(|c| 0.03 + 0.15 * c.min(1.0)), roughness: 0.5, emissive: e(1.8), ..plain },
            Look::FrostedGlass => Material {
                albedo: [0.86, 0.88, 0.9], roughness: 0.38, clearcoat: 1.0,
                finish: Finish { sss: 0.85, sss_color: [0.75, 0.86, 1.0], micro: MicroPattern::Frost, micro_scale: 140.0, micro_strength: 0.5, ..Finish::NONE }, ..plain
            },
            Look::Glass | Look::GlassBeads => Material {
                albedo: [0.015, 0.017, 0.02], roughness: 0.025, clearcoat: 1.0,
                finish: Finish { iridescence: 0.22, film_thickness_nm: 420.0, ..Finish::NONE }, ..plain
            },
        }
    }
}

/// A colour on a surface that does not glow with it (a tinted metal, a
/// coloured glass): what glows already takes its colour.
pub(crate) fn tint_material(m: &mut Material, look: Look, color: Vec3) {
    if matches!(look, Look::Neon | Look::Emissive | Look::FrostedNeon | Look::Laser) { return; }
    m.albedo = [m.albedo[0] * color[0], m.albedo[1] * color[1], m.albedo[2] * color[2]];
    if m.finish.sss > 0.0 { m.finish.sss_color = [m.finish.sss_color[0] * color[0], m.finish.sss_color[1] * color[1], m.finish.sss_color[2] * color[2]]; }
}

/// A line on the surface (uv 0..1, y down) as a playing pattern leaves it.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Line {
    pub(crate) points: Vec<[f32; 2]>,
    pub(crate) closed: bool,
    /// Width as a share of the surface's height.
    pub(crate) width: f32,
    pub(crate) color: Vec3,
    pub(crate) from: f32,
    pub(crate) to: f32,
    pub(crate) opacity: f32,
    pub(crate) feather: f32,
    /// Its 3D look (None: a 2D line, shown flat from the frame).
    pub(crate) look: Option<super::creative_light::LineLook>,
    /// A 2D line's footprint: half its width with its glow (surface heights).
    pub(crate) reach: f32,
}

/// A painted stroke: x, y (uv), pressure, tilt (0..1), speed (0..1) per point.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Stroke {
    pub(crate) points: Vec<[f32; 5]>,
    pub(crate) width: f32,
    pub(crate) color: Vec3,
    /// Its 3D brush: the light, the body and the particles it has (None:
    /// a 2D stroke, shown flat from the frame).
    pub(crate) brush: Option<super::creative_light::Brush>,
    /// A 2D stroke's footprint: half its width with its glow (surface heights).
    pub(crate) reach: f32,
    /// Its brush's particle count against the default (0..5).
    pub(crate) particles: f32,
    /// The brush's own animation speed (its 2D speed setting).
    pub(crate) speed: f32,
}

/// A flat picture's alpha, standing on `rect` (uv x, y, w, h) of the surface.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Mask {
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) alpha: Arc<Vec<u8>>,
    pub(crate) rect: [f32; 4],
}

/// One small slab of a `pieces` body: its mask (by key; the bytes come once),
/// where its centre stands on the surface, and how it is moved and lit.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Piece {
    pub(crate) key: String,
    /// The mask, when this frame carries it (rect: centred on the surface,
    /// its size in surface uv at scale 1).
    pub(crate) mask: Option<Mask>,
    /// Surface uv (y down) of the piece's centre.
    pub(crate) at: [f32; 2],
    /// Metres toward the camera.
    pub(crate) z: f32,
    /// Turns about x, y and z (radians).
    pub(crate) turn: [f32; 3],
    /// Scale (0: not drawn).
    pub(crate) size: f32,
    /// Across and up, on top of `size` (a text animation's stretch): depth
    /// keeps `size` alone.
    pub(crate) stretch: [f32; 2],
    /// How brightly what glows glows (0: dark), against the producer's glow.
    pub(crate) glow: f32,
    pub(crate) color: Option<Vec3>,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Body {
    Lines(Vec<Line>),
    Paint(Vec<Stroke>),
    Extrude(Mask),
    Pieces(Vec<Piece>),
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Spec {
    pub(crate) body: Body,
    /// The surface's width over its height.
    pub(crate) aspect: f32,
    /// Lines and paint: their look. A slab: its front.
    pub(crate) look: Look,
    pub(crate) bevel_look: Look,
    pub(crate) side_look: Look,
    /// Linear colour where it glows (lines and strokes carry their own).
    pub(crate) color: Vec3,
    pub(crate) glow: f32,
    /// A slab's depth and bevel (metres); tubes and ribbons scale by `thickness`.
    pub(crate) depth: f32,
    pub(crate) bevel: f32,
    pub(crate) thickness: f32,
    /// The wall's albedo (0: no wall, the geometry floats in the dark).
    pub(crate) wall: f32,
    /// How much the music moves it (0..1).
    pub(crate) music: f32,
    pub(crate) motion: AudioMotion,
    pub(crate) bands: [f32; 2],
    /// The scene's own camera instead of the surface framing (a lyric look's
    /// camera travelling between words).
    pub(crate) scene_camera: bool,
    /// A lyric line as particles (the Swarm look): built once per line from
    /// its mask, then moved by `morph`, `seek` and the music each frame.
    pub(crate) swarm: Option<SwarmSpec>,
    /// Lines and paint: housings and rails stay when their light is dark.
    pub(crate) fixtures: bool,
    /// Lines and paint: how much of their light falls on the wall (0..2).
    pub(crate) spill: f32,
    /// Pieces: their colour tints the metals and glass too, not only what glows
    /// (a Text layer's fill colour).
    pub(crate) tint: bool,
    /// Pieces: a colour of their own for the bevel (a text's outline) and the
    /// sides (its extrusion colour), instead of the piece's.
    pub(crate) bevel_color: Option<Vec3>,
    pub(crate) side_color: Option<Vec3>,
    /// Slabs: the wall's own colour (a text's background) instead of its grey.
    pub(crate) wall_color: Option<Vec3>,
    /// Lines: which of the light looks (creative_light.rs).
    pub(crate) line_look: super::creative_light::LineLook,
    /// Lines and paint: the particles they shed (None: each look's or
    /// brush's own; Some(None): none).
    pub(crate) particles: Option<Option<super::creative_light::Shed>>,
    /// Lines and paint: how many particles (0..2).
    pub(crate) particle_amount: f32,
    /// Haze in the air (0..1): how far the light's glow reaches.
    pub(crate) haze: f32,
}

/// A lyric line as a particle field: particles start scattered and are
/// drawn onto the letters word by word (`morph`, against each particle's
/// word order), held there by `seek` and let go into the flow when it falls.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct SwarmSpec {
    /// The line's mask key; its alpha and its word map (`key:w`, one byte a
    /// pixel: the word's index, 255 for none) arrive once under keys.
    pub(crate) key: String,
    pub(crate) mask: Option<Mask>,
    pub(crate) words: Option<Mask>,
    pub(crate) count: u32,
    pub(crate) morph: f32,
    /// Word order spread (how sharp each word's arrival is).
    pub(crate) spread: f32,
    pub(crate) seek: f32,
    pub(crate) size: f32,
    pub(crate) color: Vec3,
    /// How brightly the grains glow (0: lit only).
    pub(crate) glow: f32,
    /// Where a hit sends its shock from (surface uv).
    pub(crate) shock: [f32; 2],
    /// 0..1 how fully the line is held to be read: the flow stills, the music
    /// stops pushing the grains, and they sit crisp on their letters.
    pub(crate) hold: f32,
    /// How quickly a grain's spring settles (critical is about 2 sqrt(seek)).
    pub(crate) damping: f32,
    /// A line too short to gather and still be read: its grains are born on their letters.
    pub(crate) preformed: bool,
}

fn parse_swarm(v: &Value) -> Option<SwarmSpec> {
    let key = v.get("key").and_then(Value::as_str)?.to_string();
    let r = floats(v, "rect");
    let rect = if r.len() >= 4 { [r[0], r[1], r[2].max(1e-4), r[3].max(1e-4)] } else { [0.0, 0.0, 1.0, 1.0] };
    let shock = floats(v, "shock");
    Some(SwarmSpec {
        key,
        mask: v.get("mask").and_then(|m| parse_mask(m, rect)),
        words: v.get("words").and_then(|m| parse_mask(m, rect)),
        count: num(v, "count", 1000.0, 600_000.0, 160_000.0) as u32,
        morph: num(v, "morph", 0.0, 1.0, 0.0),
        spread: num(v, "spread", 0.0, 64.0, 8.0),
        seek: num(v, "seek", 0.0, 40.0, 8.0),
        size: num(v, "size", 0.0005, 0.05, 0.0035),
        color: rgb(v, "color", [0.85, 0.97, 1.0]),
        glow: num(v, "glow", 0.0, 8.0, 1.0),
        shock: if shock.len() >= 2 { [shock[0], shock[1]] } else { [0.5, 0.5] },
        hold: num(v, "hold", 0.0, 1.0, 0.0),
        damping: num(v, "damping", 0.0, 40.0, 0.55),
        preformed: v.get("preformed").and_then(Value::as_bool).unwrap_or(false),
    })
}

/// The cached mask for a key (a swarm's alpha and word map come once).
pub(crate) fn cached_mask(key: &str, fresh: Option<&Mask>) -> Option<Mask> {
    let mut masks = piece_masks().lock().unwrap_or_else(|e| e.into_inner());
    masks.touch(key, fresh);
    masks.trim(&std::iter::once(key).collect());
    masks.get(key).cloned()
}

/// Particles for a lyric line: each starts in a loose cloud around the line
/// and is drawn to a point on its word's letters (home_b), its morph order
/// the word's place in the line (home.w), so words form in turn.
pub(crate) fn swarm_points(alpha: &Mask, words: &Mask, spec: &Spec, n: usize, seed: u64) -> super::particle_field::FieldInit {
    use super::particle_field::{pack_color, FieldInit, Rng};
    let (w, h) = (alpha.width as usize, alpha.height as usize);
    let mut init = FieldInit::default();
    if w < 2 || h < 2 || words.width != alpha.width || words.height != alpha.height { return init; }
    let lit: Vec<usize> = (0..w * h).filter(|&i| alpha.alpha[i] > 110 && words.alpha[i] != 255).collect();
    if lit.is_empty() { return init; }
    let count = lit.iter().map(|&i| words.alpha[i] as usize).max().unwrap_or(0) + 1;
    let mut rng = Rng(seed | 1);
    let [rx, ry, rw, rh] = alpha.rect;
    let cloud = spec.aspect * SURFACE_H * 0.55;
    let spark = pack_color(spec.swarm.as_ref().map_or([0.85, 0.97, 1.0], |s| s.color));
    for _ in 0..n {
        let i = lit[(rng.next() * lit.len() as f32) as usize % lit.len()];
        let (px, py) = ((i % w) as f32 + rng.next(), (i / w) as f32 + rng.next());
        let [x, y] = spec.at(rx + px / w as f32 * rw, ry + py / h as f32 * rh);
        let z = (rng.next() - 0.5) * 0.02;
        let word = words.alpha[i] as f32;
        let order = (word + rng.next() * 0.35) / count as f32;
        // A loose band behind the line: the grains come forward and gather.
        let b = rng.ball();
        let from = [x * 0.7 + b[0] * cloud * 0.45, y + b[1] * cloud * 0.3, -1.6 + b[2] * cloud * 0.6];
        // A grain has a real size (a zero size smears into sub-pixel fuzz); a
        // preformed line is born on its letters.
        let size = spec.swarm.as_ref().map_or(0.0026, |s| s.size);
        let born = if spec.swarm.as_ref().is_some_and(|s| s.preformed) { [x, y, z] } else { from };
        init.pos.push([born[0], born[1], born[2], size]);
        init.home.push([from[0], from[1], from[2], order]);
        init.home_b.push([x, y, z, spark]);
    }
    init.vel = vec![[0.0; 4]; init.pos.len()];
    init
}

fn parse_mask(m: &Value, rect: [f32; 4]) -> Option<Mask> {
    let (w, h) = (num(m, "w", 0.0, MASK_MAX as f32, 0.0) as u32, num(m, "h", 0.0, MASK_MAX as f32, 0.0) as u32);
    use base64::Engine as _;
    let alpha = m.get("b64").and_then(Value::as_str)
        .and_then(|s| base64::engine::general_purpose::STANDARD.decode(s).ok())
        .filter(|b| b.len() == (w * h) as usize && w >= 4 && h >= 4)?;
    Some(Mask { width: w, height: h, alpha: Arc::new(alpha), rect })
}

fn parse_piece(p: &Value) -> Option<Piece> {
    let key = p.get("key").and_then(Value::as_str)?.to_string();
    let mask = p.get("mask").and_then(|m| {
        let size = floats(m, "size");
        let (uw, uh) = if size.len() >= 2 { (size[0].clamp(1e-4, 4.0), size[1].clamp(1e-4, 4.0)) } else { return None };
        parse_mask(m, [0.5 - uw * 0.5, 0.5 - uh * 0.5, uw, uh])
    });
    let r = floats(p, "r");
    Some(Piece {
        stretch: [num(p, "sx", 0.0, 40.0, 1.0), num(p, "sy", 0.0, 40.0, 1.0)],
        key,
        mask,
        at: [num(p, "u", -4.0, 5.0, 0.5), num(p, "v", -4.0, 5.0, 0.5)],
        z: num(p, "z", -40.0, 40.0, 0.0),
        turn: if r.len() >= 3 { [r[0], r[1], r[2]] } else { [0.0; 3] },
        size: num(p, "s", 0.0, 20.0, 1.0),
        glow: num(p, "g", 0.0, 8.0, 1.0),
        color: p.get("c").map(|_| rgb(p, "c", [1.0; 3])),
    })
}

impl Spec {
    pub(crate) fn parse(v: &Value) -> Self {
        let mode = v.get("mode").and_then(Value::as_str).unwrap_or("lines");
        let aspect = num(v, "aspect", 0.05, 20.0, 16.0 / 9.0);
        let color = rgb(v, "color", [1.0, 0.36, 0.12]);
        let body = match mode {
            "paint" => Body::Paint(v.get("strokes").and_then(Value::as_array).map_or_else(Vec::new, |list| {
                list.iter().take(MAX_LINES).map(|s| {
                    let p = floats(s, "p");
                    Stroke {
                        points: p.chunks_exact(5).take(MAX_POINTS).map(|c| [c[0], c[1], c[2].clamp(0.0, 1.0), c[3].clamp(-1.0, 1.0), c[4].clamp(0.0, 1.0)]).collect(),
                        width: num(s, "w", 0.0005, 0.5, 0.02),
                        color: rgb(s, "c", color),
                        brush: match s.get("b").and_then(Value::as_str) {
                            Some("flat") => None,
                            name => Some(super::creative_light::Brush::parse(name.unwrap_or(""))),
                        },
                        reach: num(s, "hw", 0.0, 0.5, 0.0),
                        particles: num(s, "pc", 0.0, 5.0, 1.0),
                        speed: num(s, "sp", 0.1, 5.0, 1.0),
                    }
                }).collect()
            })),
            "pieces" => Body::Pieces(v.get("pieces").and_then(Value::as_array).map_or_else(Vec::new, |list| {
                list.iter().take(MAX_PIECES).filter_map(parse_piece).collect()
            })),
            "extrude" => {
                let m = v.get("mask").unwrap_or(&Value::Null);
                let (w, h) = (num(m, "w", 0.0, MASK_MAX as f32, 0.0) as u32, num(m, "h", 0.0, MASK_MAX as f32, 0.0) as u32);
                use base64::Engine as _;
                let bytes = m.get("b64").and_then(Value::as_str)
                    .and_then(|s| base64::engine::general_purpose::STANDARD.decode(s).ok())
                    .filter(|b| b.len() == (w * h) as usize && w >= 4 && h >= 4);
                let r = floats(m, "rect");
                let rect = if r.len() >= 4 { [r[0], r[1], r[2].max(1e-4), r[3].max(1e-4)] } else { [0.0, 0.0, 1.0, 1.0] };
                match bytes {
                    Some(alpha) => Body::Extrude(Mask { width: w, height: h, alpha: Arc::new(alpha), rect }),
                    None => Body::Extrude(Mask { width: 0, height: 0, alpha: Arc::new(Vec::new()), rect }),
                }
            }
            _ => Body::Lines(v.get("lines").and_then(Value::as_array).map_or_else(Vec::new, |list| {
                list.iter().take(MAX_LINES).map(|l| {
                    let p = floats(l, "p");
                    Line {
                        points: p.chunks_exact(2).take(MAX_POINTS).map(|c| [c[0], c[1]]).collect(),
                        closed: l.get("closed").and_then(Value::as_bool).unwrap_or(false),
                        width: num(l, "w", 0.0005, 0.5, 0.01),
                        color: rgb(l, "c", color),
                        from: num(l, "from", 0.0, 1.0, 0.0),
                        to: num(l, "to", 0.0, 1.0, 1.0),
                        opacity: num(l, "o", 0.0, 1.0, 1.0),
                        feather: num(l, "f", 0.0, 1.0, 0.0),
                        look: match l.get("look").and_then(Value::as_str) {
                            Some("flat") => None,
                            Some(name) => Some(super::creative_light::LineLook::parse(name)),
                            None => Some(super::creative_light::LineLook::parse(v.get("material").and_then(Value::as_str).unwrap_or(""))),
                        },
                        reach: num(l, "hw", 0.0, 0.5, 0.0),
                    }
                }).collect()
            })),
        };
        let fallback = match mode { "paint" => Look::LiquidChrome, "extrude" | "pieces" => Look::Chrome, _ => Look::FlutedChrome };
        let look = Look::parse(v.get("material").and_then(Value::as_str).unwrap_or(""), fallback);
        let bevel_look = Look::parse(v.get("bevelMaterial").and_then(Value::as_str).unwrap_or(""), look);
        let side_look = Look::parse(v.get("sideMaterial").and_then(Value::as_str).unwrap_or(""), bevel_look);
        Spec {
            body,
            aspect,
            look,
            bevel_look,
            side_look,
            color,
            glow: num(v, "glow", 0.0, 8.0, 1.0),
            depth: num(v, "depth", 0.005, 1.0, 0.12),
            bevel: num(v, "bevel", 0.0, 0.2, 0.018),
            thickness: num(v, "thickness", 0.2, 4.0, 1.0),
            wall: num(v, "wall", 0.0, 1.0, 0.035),
            music: num(v, "music", 0.0, 1.0, 0.5),
            motion: AudioMotion::parse(v),
            bands: [0.0; 2],
            scene_camera: v.get("camera").and_then(Value::as_str) == Some("scene"),
            swarm: v.get("swarm").and_then(parse_swarm),
            fixtures: v.get("fixtures").and_then(Value::as_bool).unwrap_or(false),
            spill: num(v, "spill", 0.0, 2.0, 1.0),
            tint: v.get("tint").and_then(Value::as_bool).unwrap_or(false),
            bevel_color: v.get("bevelColor").map(|_| rgb(v, "bevelColor", [1.0; 3])),
            side_color: v.get("sideColor").map(|_| rgb(v, "sideColor", [1.0; 3])),
            wall_color: v.get("wallColor").map(|_| rgb(v, "wallColor", [0.05; 3])),
            line_look: super::creative_light::LineLook::parse(v.get("material").and_then(Value::as_str).unwrap_or("")),
            particles: super::creative_light::Shed::parse(v.get("particles").and_then(Value::as_str).unwrap_or("auto")),
            particle_amount: num(v, "particleAmount", 0.0, 2.0, 1.0),
            haze: num(v, "haze", 0.0, 1.0, 0.3),
        }
    }

    /// A surface point (uv, y down) in metres on the z = 0 plane.
    pub(super) fn at(&self, u: f32, v: f32) -> [f32; 2] {
        [(u - 0.5) * self.aspect * SURFACE_H, SURFACE_Y + (0.5 - v) * SURFACE_H]
    }
}

/// The camera that frames the surface exactly: a long lens on axis, so the
/// geometry's small depth barely parallaxes off what the 2D layer drew.
pub(crate) fn surface_camera(aspect: f32) -> (Vec3, Vec3, f32) {
    let focal = 85.0;
    let distance = aspect * SURFACE_H * focal / 36.0;
    ([0.0, SURFACE_Y, distance], [0.0, SURFACE_Y, 0.0], focal)
}

// ---------------------------------------------------------------- sections

/// A closed section around a centre, `sides` points: offset (x across,
/// y out of the wall) and its outward normal, both in units of the radius.
pub(super) fn section(look: Look, sides: usize) -> Vec<([f32; 2], [f32; 2])> {
    match look {
        // Cathedral Loom's chamfered rail, every bevel's ends doubled for
        // hard normals (32 points).
        Look::Brass => {
            const P: [[f32; 2]; 16] = [
                [-0.8, -1.25], [0.8, -1.25], [1.0, -1.05], [1.0, -0.75], [0.42, -0.4], [0.42, 0.4], [1.0, 0.75], [1.0, 1.05],
                [0.8, 1.25], [-0.8, 1.25], [-1.0, 1.05], [-1.0, 0.75], [-0.42, 0.4], [-0.42, -0.4], [-1.0, -0.75], [-1.0, -1.05],
            ];
            (0..32).map(|j| {
                let (l, r) = (P[j / 2], P[(j / 2 + 1) % 16]);
                let corner = if j % 2 == 1 { r } else { l };
                let e = [r[0] - l[0], r[1] - l[1]];
                let len = (e[0] * e[0] + e[1] * e[1]).sqrt().max(1e-6);
                // Rail stands 0.8 out of the wall: x across, y out.
                ([corner[0] * 0.8, corner[1] * 0.8], [e[1] / len, -e[0] / len])
            }).collect()
        }
        // Fluted pipe: ten flutes cut into the round, polar normals.
        Look::FlutedChrome => (0..sides).map(|j| {
            let a = j as f32 / sides as f32 * std::f32::consts::TAU;
            let (k, depth) = (10.0, 0.07);
            let r = 1.0 - depth * (0.5 + 0.5 * (k * a).cos());
            let dr = depth * 0.5 * k * (k * a).sin();
            let n = [r * a.cos() + dr * a.sin(), r * a.sin() - dr * a.cos()];
            let len = (n[0] * n[0] + n[1] * n[1]).sqrt();
            ([r * a.cos(), r * a.sin()], [n[0] / len, n[1] / len])
        }).collect(),
        _ => (0..sides).map(|j| {
            let a = j as f32 / sides as f32 * std::f32::consts::TAU;
            ([a.cos(), a.sin()], [a.cos(), a.sin()])
        }).collect(),
    }
}

// ---------------------------------------------------------------- polylines

/// Arc-length table of a polyline in metres.
pub(super) fn arc(points: &[[f32; 2]]) -> Vec<f32> {
    let mut s = Vec::with_capacity(points.len());
    let mut total = 0.0;
    for (i, p) in points.iter().enumerate() {
        if i > 0 {
            let q = points[i - 1];
            total += ((p[0] - q[0]).powi(2) + (p[1] - q[1]).powi(2)).sqrt();
        }
        s.push(total);
    }
    s
}

pub(super) fn point_at(points: &[[f32; 2]], s: &[f32], at: f32) -> [f32; 2] {
    let i = s.partition_point(|&x| x < at).clamp(1, points.len() - 1);
    let (a, b) = (points[i - 1], points[i]);
    let span = (s[i] - s[i - 1]).max(1e-9);
    let t = ((at - s[i - 1]) / span).clamp(0.0, 1.0);
    [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
}

pub(super) fn strip_indices(rows: usize, lanes: usize, closed: bool, out: &mut Vec<u32>, base: u32) {
    let cols = if closed { lanes } else { lanes - 1 };
    for i in 0..rows.saturating_sub(1) {
        for j in 0..cols {
            let (a, b) = ((i * lanes + j) as u32 + base, (i * lanes + (j + 1) % lanes) as u32 + base);
            let (c, d) = (a + lanes as u32, b + lanes as u32);
            out.extend_from_slice(&[a, c, b, b, c, d]);
        }
    }
}

// ---------------------------------------------------------------- slabs

/// Exact squared Euclidean distance transform (Felzenszwalb) of `f`
/// (0 on seeds, large elsewhere), in place, rows then columns.
fn edt(f: &mut [f32], w: usize, h: usize) {
    fn pass(f: &mut [f32], n: usize, stride: usize, start: usize, d: &mut [f32], v: &mut [usize], z: &mut [f32]) {
        let g = |q: usize| f[start + q * stride];
        let mut k = 0usize;
        v[0] = 0;
        z[0] = f32::NEG_INFINITY;
        z[1] = f32::INFINITY;
        for q in 1..n {
            loop {
                let p = v[k];
                let s = ((g(q) + (q * q) as f32) - (g(p) + (p * p) as f32)) / (2.0 * q as f32 - 2.0 * p as f32);
                if s <= z[k] && k > 0 { k -= 1; continue; }
                if s <= z[k] { v[0] = q; z[0] = f32::NEG_INFINITY; z[1] = f32::INFINITY; k = 0; break; }
                k += 1;
                v[k] = q;
                z[k] = s;
                z[k + 1] = f32::INFINITY;
                break;
            }
        }
        k = 0;
        for q in 0..n {
            while z[k + 1] < q as f32 { k += 1; }
            let p = v[k];
            d[q] = (q as f32 - p as f32).powi(2) + g(p);
        }
        for q in 0..n { f[start + q * stride] = d[q]; }
    }
    let n = w.max(h);
    let (mut d, mut v, mut z) = (vec![0.0; n], vec![0usize; n], vec![0.0; n + 1]);
    for y in 0..h { pass(f, w, 1, y * w, &mut d, &mut v, &mut z); }
    for x in 0..w { pass(f, h, w, x, &mut d, &mut v, &mut z); }
}

/// Signed distance in pixels (positive inside) of a mask's alpha, with the
/// edge pixels' own coverage for sub-pixel outlines, lightly smoothed.
pub(crate) fn signed_distance(alpha: &[u8], w: usize, h: usize) -> Vec<f32> {
    let big = (w * w + h * h) as f32;
    let inside = |i: usize| alpha[i] >= 128;
    let mut to_out: Vec<f32> = (0..w * h).map(|i| if inside(i) { big } else { 0.0 }).collect();
    let mut to_in: Vec<f32> = (0..w * h).map(|i| if inside(i) { 0.0 } else { big }).collect();
    edt(&mut to_out, w, h);
    edt(&mut to_in, w, h);
    let raw: Vec<f32> = (0..w * h).map(|i| {
        let a = alpha[i] as f32 / 255.0;
        if a > 0.02 && a < 0.98 && (to_out[i] <= 2.0 || to_in[i] <= 2.0) { return a - 0.5; }
        if inside(i) { to_out[i].sqrt() - 0.5 } else { 0.5 - to_in[i].sqrt() }
    }).collect();
    (0..w * h).map(|i| {
        let (x, y) = (i % w, i / w);
        let mut sum = 0.0;
        let mut wt = 0.0;
        for dy in -1i32..=1 {
            for dx in -1i32..=1 {
                let (xx, yy) = (x as i32 + dx, y as i32 + dy);
                if xx < 0 || yy < 0 || xx >= w as i32 || yy >= h as i32 { continue; }
                let k = if dx == 0 && dy == 0 { 4.0 } else if dx == 0 || dy == 0 { 2.0 } else { 1.0 };
                sum += raw[yy as usize * w + xx as usize] * k;
                wt += k;
            }
        }
        sum / wt
    }).collect()
}

/// Front, bevel and side meshes of a mask's slab, in metres on the surface.
pub(crate) fn slab(mask: &Mask, spec: &Spec) -> [(Vec<Vertex>, Vec<u32>); 3] {
    let (w, h) = (mask.width as usize, mask.height as usize);
    let mut parts: [(Vec<Vertex>, Vec<u32>); 3] = Default::default();
    if w < 4 || h < 4 { return parts; }
    let sd = signed_distance(&mask.alpha, w, h);
    let [rx, ry, rw, rh] = mask.rect;
    let cell = rw * spec.aspect * SURFACE_H / w as f32;
    let depth = spec.depth;
    let bevel = spec.bevel.min(depth * 0.9);
    let grad = |x: usize, y: usize| {
        let at = |x: i64, y: i64| sd[(y.clamp(0, h as i64 - 1) as usize) * w + x.clamp(0, w as i64 - 1) as usize];
        let (x, y) = (x as i64, y as i64);
        [(at(x + 1, y) - at(x - 1, y)) * 0.5, (at(x, y + 1) - at(x, y - 1)) * 0.5]
    };
    // Rounded bevel: height over distance (metres) into the letter.
    let height = |d: f32| if bevel <= 0.0 || d >= bevel { depth } else { depth - bevel + (bevel * bevel - (bevel - d.max(0.0)).powi(2)).max(0.0).sqrt() };
    let slope = |d: f32| if bevel <= 0.0 || d >= bevel { 0.0 } else { let a = bevel - d.max(0.0); a / (bevel * bevel - a * a).max(1e-8).sqrt() };
    // A vertex's place and normals, per part.
    let place = |x: usize, y: usize| -> ([f32; 3], [f32; 3], [f32; 3]) {
        let d = sd[y * w + x];
        let g = grad(x, y);
        let gl = (g[0] * g[0] + g[1] * g[1]).sqrt().max(1e-4);
        let gn = [g[0] / gl, g[1] / gl];
        // Pixel grid (y down) to surface metres; outside points slide onto the outline.
        let (mut px, mut py) = (x as f32 + 0.5, y as f32 + 0.5);
        if d < 0.0 { px -= d * gn[0]; py -= d * gn[1]; }
        let [mx, my] = spec.at(rx + px / w as f32 * rw, ry + py / h as f32 * rh);
        let dm = d.max(0.0) * cell;
        let z = if d < 0.0 { 0.0 } else { height(dm) };
        let k = slope(dm);
        // The face tips toward the outline down the bevel (y flipped to world).
        let l = (k * k + 1.0).sqrt();
        let face = [-gn[0] * k / l, gn[1] * k / l, 1.0 / l];
        let side = [-gn[0], gn[1], 0.0];
        ([mx, my, z], face, side)
    };
    let live = |x: usize, y: usize| sd[y * w + x] > -1.5;
    let mut ids: Vec<[u32; 3]> = vec![[u32::MAX; 3]; w * h];
    let mut vert = |parts: &mut [(Vec<Vertex>, Vec<u32>); 3], part: usize, x: usize, y: usize| -> u32 {
        let slot = &mut ids[y * w + x][part];
        if *slot == u32::MAX {
            let (p, face, side) = place(x, y);
            *slot = parts[part].0.len() as u32;
            parts[part].0.push(Vertex::new(p, if part == 2 { side } else { face }));
        }
        *slot
    };
    for y in 0..h - 1 {
        for x in 0..w - 1 {
            let c = [(x, y), (x + 1, y), (x, y + 1), (x + 1, y + 1)];
            if !c.iter().all(|&(x, y)| live(x, y)) { continue; }
            for tri in [[0usize, 2, 1], [1, 2, 3]] {
                let ds: Vec<f32> = tri.iter().map(|&k| sd[c[k].1 * w + c[k].0]).collect();
                if ds.iter().all(|&d| d < 0.0) { continue; }
                let part = if ds.iter().any(|&d| d < 0.0) { 2 } else if ds.iter().any(|&d| d * cell < bevel) { 1 } else { 0 };
                let i: Vec<u32> = tri.iter().map(|&k| vert(&mut parts, part, c[k].0, c[k].1)).collect();
                parts[part].1.extend_from_slice(&i);
            }
        }
    }
    parts
}

// ---------------------------------------------------------------- runtime

/// A built mesh, what it is made of, and the line it draws (for its fade).
struct Part {
    mesh: GpuMesh,
    look: Look,
    color: Vec3,
    /// 0..1 brightness (a line's pattern opacity), 1 elsewhere.
    level: f32,
    key: u64,
}

/// The layer's built geometry, rebuilt only for what changed.
#[derive(Default)]
pub(crate) struct Creative3d {
    key: u64,
    parts: Vec<Part>,
    lines: HashMap<usize, Part>,
    wall: Option<GpuMesh>,
    eased: [f32; 2],
    last: Option<f32>,
    prev_model: Option<Mat4>,
    /// Pieces: their slabs by mask key (and the shape key they were built
    /// for), and each piece's last model (motion vectors).
    piece_parts: HashMap<String, (u64, Vec<(usize, Part)>)>,
    piece_prev: Vec<Option<Mat4>>,
    /// Lines and paint: their light fixtures (creative_light.rs).
    light: super::creative_light::LightRig,
}

pub(super) fn hash_bytes(h: &mut u64, bytes: &[u8]) {
    for &b in bytes {
        *h ^= b as u64;
        *h = h.wrapping_mul(0x100_0000_01b3);
    }
}

pub(super) fn hash_f32s(h: &mut u64, xs: &[f32]) {
    for x in xs { hash_bytes(h, &x.to_bits().to_le_bytes()); }
}

fn wall_mesh(device: &wgpu::Device, aspect: f32) -> GpuMesh {
    let (w, h) = (aspect * SURFACE_H * 2.0, SURFACE_H * 2.0);
    let n = [0.0, 0.0, 1.0];
    let v = [
        Vertex::new([-w, SURFACE_Y - h, -0.002], n), Vertex::new([w, SURFACE_Y - h, -0.002], n),
        Vertex::new([-w, SURFACE_Y + h, -0.002], n), Vertex::new([w, SURFACE_Y + h, -0.002], n),
    ];
    GpuMesh::new(device, &v, &[0, 2, 1, 1, 2, 3])
}

impl Creative3d {
    /// Build what changed; ease the music.
    pub(crate) fn update(&mut self, device: &wgpu::Device, _queue: &wgpu::Queue, spec: &Spec, time: f32) {
        let dt = self.last.map_or(0.0, |l| (time - l).clamp(0.0, 0.25));
        self.last = Some(time);
        let target = if spec.motion.active { spec.motion.bands() } else { spec.bands };
        for k in 0..2 {
            let rate = if target[k] > self.eased[k] { 9.0 } else { 2.2 };
            self.eased[k] += (target[k] - self.eased[k]) * (1.0 - (-rate * dt).exp());
        }
        // Lines and paint always have the plane: their halo is on it, wall or not.
        if spec.wall > 0.0 || matches!(spec.body, Body::Lines(_) | Body::Paint(_)) {
            if self.wall.is_none() { self.wall = Some(wall_mesh(device, spec.aspect)); }
        } else {
            self.wall = None;
        }
        let mut key = 0xcbf2_9ce4_8422_2325u64;
        hash_f32s(&mut key, &[spec.aspect, spec.depth, spec.bevel, spec.thickness]);
        hash_bytes(&mut key, format!("{:?}{:?}{:?}", spec.look, spec.bevel_look, spec.side_look).as_bytes());
        match &spec.body {
            Body::Lines(_) | Body::Paint(_) => {
                self.lines.clear();
                self.parts.clear();
                self.key = 0;
                self.light.update(device, spec);
            }
            Body::Pieces(pieces) => {
                self.lines.clear();
                self.parts.clear();
                self.key = 0;
                let mut masks = piece_masks().lock().unwrap_or_else(|e| e.into_inner());
                for p in pieces { masks.touch(&p.key, p.mask.as_ref()); }
                masks.trim(&pieces.iter().map(|p| p.key.as_str()).collect());
                let looks = [spec.look, spec.bevel_look, spec.side_look];
                for p in pieces {
                    if self.piece_parts.get(&p.key).is_some_and(|(k, _)| *k == key) { continue; }
                    let Some(mask) = masks.get(&p.key) else { continue };
                    let mut mask_key = key;
                    hash_bytes(&mut mask_key, &mask.alpha);
                    let parts: Vec<(usize, Part)> = slab(mask, spec).into_iter().enumerate()
                        .filter(|(_, (_, i))| !i.is_empty())
                        .map(|(k, (v, i))| (k, Part { mesh: GpuMesh::new(device, &v, &i), look: looks[k], color: spec.color, level: 1.0, key: mask_key }))
                        .collect();
                    self.piece_parts.insert(p.key.clone(), (key, parts));
                }
                // Keep the meshes this line uses; let the rest go once there are too many.
                if self.piece_parts.len() > PIECE_CACHE {
                    let live: std::collections::HashSet<&str> = pieces.iter().map(|p| p.key.as_str()).collect();
                    self.piece_parts.retain(|k, _| live.contains(k.as_str()));
                }
            }
            Body::Extrude(mask) => {
                self.lines.clear();
                hash_bytes(&mut key, &mask.alpha);
                hash_f32s(&mut key, &mask.rect);
                hash_f32s(&mut key, &[mask.width as f32, mask.height as f32]);
                if key == self.key { return; }
                self.key = key;
                self.parts.clear();
                let looks = [spec.look, spec.bevel_look, spec.side_look];
                for (k, (v, i)) in slab(mask, spec).into_iter().enumerate() {
                    if i.is_empty() { continue; }
                    self.parts.push(Part { mesh: GpuMesh::new(device, &v, &i), look: looks[k], color: spec.color, level: 1.0, key });
                }
            }
        }
    }

    /// The eased music (sustain, hit), for tests.
    pub(crate) fn eased(&self) -> [f32; 2] {
        self.eased
    }

    /// This frame's draws: depth swells with the music (the geometry stays
    /// on its surface), a slab breathes, and what glows brightens on hits.
    pub(crate) fn draws<'a>(&'a mut self, spec: &Spec, emission: Option<&'a wgpu::TextureView>) -> Vec<MeshDraw<'a>> {
        let [swell, hit] = self.eased.map(|x| x * spec.music);
        let mut model = scale([1.0, 1.0, 1.0 + 0.6 * swell]);
        if let Body::Extrude(m) = &spec.body {
            let [cx, cy] = spec.at(m.rect[0] + 0.5 * m.rect[2], m.rect[1] + 0.5 * m.rect[3]);
            let tilt = 0.05 * swell;
            let turn = mul(&rotation_y(tilt * 0.6), &rotation_x(-tilt * 0.4));
            model = mul(&translation([cx, cy, 0.0]), &mul(&turn, &mul(&scale([1.0 + 0.012 * hit, 1.0 + 0.012 * hit, 1.0 + 0.5 * swell]), &translation([-cx, -cy, 0.0]))));
        }
        let prev_model = self.prev_model.unwrap_or(model);
        self.prev_model = Some(model);
        let boost = 1.0 + 0.9 * hit + 0.4 * swell;
        let mut out = Vec::new();
        // Pieces: each its own model (about its centre, standing at its place).
        let mut piece_models: Vec<Option<(Mat4, Mat4)>> = Vec::new();
        if let Body::Pieces(pieces) = &spec.body {
            self.piece_prev.resize(pieces.len(), None);
            for (i, p) in pieces.iter().enumerate() {
                if p.size <= 1e-4 { self.piece_prev[i] = None; piece_models.push(None); continue; }
                let [x, y] = spec.at(p.at[0], p.at[1]);
                let turn = mul(&rotation_z(p.turn[2]), &mul(&rotation_y(p.turn[1]), &rotation_x(p.turn[0])));
                let m = mul(&translation([x, y, p.z]), &mul(&turn, &mul(&scale([p.size * p.stretch[0], p.size * p.stretch[1], p.size * (1.0 + 0.5 * swell)]), &translation([0.0, -SURFACE_Y, 0.0]))));
                let prev = self.piece_prev[i].unwrap_or(m);
                self.piece_prev[i] = Some(m);
                piece_models.push(Some((m, prev)));
            }
        }
        let light = matches!(spec.body, Body::Lines(_) | Body::Paint(_));
        if let Some(wall) = &self.wall {
            let a = spec.wall;
            if light {
                // The halo: the frame's blurred light in the air round every
                // line. With a wall it falls on black lacquer that also
                // reflects the fixtures; without, the plane is pure black and
                // only the light shows.
                let base = if matches!(spec.body, Body::Paint(_)) { 0.45 } else { 0.7 };
                let spill = emission.map(|_| super::creative_light::spill_look(spec, base * spec.spill * spec.glow * boost));
                let (rough, coat) = if a > 0.0 { (0.16, 1.0) } else { (1.0, 0.0) };
                out.push(MeshDraw {
                    mesh: wall, model: IDENTITY, prev_model: IDENTITY,
                    material: Material { albedo: [a, a * 0.98, a * 0.96], roughness: rough, metallic: 0.0, emissive: [0.0; 3], clearcoat: coat, fade: 0.0, finish: Finish::NONE },
                    casts_shadow: false, look: spill, texture: spill.and(emission),
                });
            } else {
                out.push(MeshDraw {
                    mesh: wall, model: IDENTITY, prev_model: IDENTITY,
                    material: Material { albedo: spec.wall_color.unwrap_or([a, a * 0.98, a * 0.96]), roughness: 0.62, metallic: 0.0, emissive: [0.0; 3], clearcoat: 0.0, fade: 0.0, finish: Finish::NONE },
                    casts_shadow: false, look: None, texture: None,
                });
            }
        }
        if light {
            for f in &self.light.parts {
                let (material, look) = super::creative_light::fixture_draw(f, spec, boost, emission.is_some(), spec.color);
                // Shadow maps draw the whole fixture, lit or not: only housings that stay cast them.
                let casts_shadow = spec.fixtures && f.role == super::creative_light::Role::Body;
                out.push(MeshDraw { mesh: &f.mesh, model, prev_model, material, casts_shadow, look, texture: look.and(emission) });
            }
        }
        let mut lines: Vec<&Part> = self.lines.values().collect();
        lines.sort_by_key(|p| p.key);
        for p in self.parts.iter().chain(lines) {
            let glow = spec.glow * p.level * if p.look.glows() { boost } else { 1.0 };
            let mut material = p.look.material(p.color, glow);
            if p.look == Look::NeonFilament { material.emissive = [0.0; 3]; }
            out.push(MeshDraw { mesh: &p.mesh, model, prev_model, material, casts_shadow: p.look != Look::Laser, look: None, texture: None });
        }
        if let Body::Pieces(pieces) = &spec.body {
            for (p, placed) in pieces.iter().zip(piece_models) {
                let (Some((m, prev)), Some((_, parts))) = (placed, self.piece_parts.get(&p.key)) else { continue };
                for (role, part) in parts {
                    let glow = spec.glow * p.glow * if part.look.glows() { boost } else { 1.0 };
                    // This frame's colour (a mesh is kept across colour changes).
                    let color = match role { 1 => spec.bevel_color, 2 => spec.side_color, _ => None }.or(p.color).unwrap_or(spec.color);
                    let mut material = part.look.material(color, glow);
                    if spec.tint { tint_material(&mut material, part.look, color); }
                    out.push(MeshDraw { mesh: &part.mesh, model: m, prev_model: prev, material, casts_shadow: part.look != Look::Laser, look: None, texture: None });
                }
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec(v: Value) -> Spec {
        Spec::parse(&v)
    }

    #[test]
    fn edt_is_exact_on_a_square() {
        let (w, h) = (32usize, 32usize);
        let alpha: Vec<u8> = (0..w * h).map(|i| if (8..24).contains(&(i % w)) && (8..24).contains(&(i / w)) { 255 } else { 0 }).collect();
        let sd = signed_distance(&alpha, w, h);
        // Centre: 8 px in (smoothed), outside corner: negative, edge near zero.
        assert!(sd[16 * w + 16] > 6.5, "{}", sd[16 * w + 16]);
        assert!(sd[2 * w + 2] < -5.0);
        assert!(sd[16 * w + 8].abs() < 1.0);
    }

    #[test]
    fn slab_has_front_bevel_and_sides_inside_its_rect() {
        let (w, h) = (64u32, 32u32);
        let alpha: Vec<u8> = (0..w * h).map(|i| if (10..54).contains(&(i % w)) && (6..26).contains(&(i / w)) { 255 } else { 0 }).collect();
        let mut s = spec(serde_json::json!({ "mode": "extrude", "aspect": 2.0, "depth": 0.1, "bevel": 0.02 }));
        s.body = Body::Extrude(Mask { width: w, height: h, alpha: Arc::new(alpha), rect: [0.25, 0.25, 0.5, 0.5] });
        let Body::Extrude(m) = &s.body else { unreachable!() };
        let parts = slab(m, &s);
        for (k, (v, i)) in parts.iter().enumerate() {
            assert!(!i.is_empty(), "part {k} empty");
            for p in v {
                assert!(p.position[2] >= -1e-5 && p.position[2] <= 0.1 + 1e-5);
                // Stays on its rect: x in [-1, 1], y in [1.1, 2.1].
                assert!(p.position[0] > -1.0 && p.position[0] < 1.0 && p.position[1] > 1.05 && p.position[1] < 2.15, "{:?}", p.position);
            }
        }
        // The front is flat at full depth, facing out.
        assert!(parts[0].0.iter().all(|p| (p.position[2] - 0.1).abs() < 1e-4 && p.normal[2] > 0.99));
    }

    #[test]
    fn pieces_parse_with_and_without_their_mask() {
        use base64::Engine as _;
        let b64 = base64::engine::general_purpose::STANDARD.encode(vec![255u8; 16]);
        let s = spec(serde_json::json!({ "mode": "pieces", "camera": "scene", "pieces": [
            { "key": "a", "mask": { "w": 4, "h": 4, "b64": b64, "size": [0.1, 0.2] }, "u": 0.25, "v": 0.5, "z": 1.5, "r": [0.1, 0.2, 0.3], "s": 2.0, "g": 0.0 },
            { "key": "a", "u": 0.75, "v": 0.5 },
            { "u": 0.5 },
        ] }));
        assert!(s.scene_camera);
        let Body::Pieces(p) = &s.body else { panic!("pieces") };
        assert_eq!(p.len(), 2, "a piece with no key is dropped");
        let m = p[0].mask.as_ref().expect("first carries its mask");
        assert!((m.rect[0] - 0.45).abs() < 1e-6 && (m.rect[3] - 0.2).abs() < 1e-6, "centred on the surface, sized in uv");
        assert_eq!((p[0].z, p[0].size, p[0].glow), (1.5, 2.0, 0.0));
        assert!(p[1].mask.is_none() && p[1].size == 1.0 && p[1].key == "a");
        assert!(!spec(serde_json::json!({ "mode": "pieces" })).scene_camera);
    }

    #[test]
    fn text_pieces_stretch_and_take_their_colours() {
        let s = spec(serde_json::json!({ "mode": "pieces", "tint": true, "bevelColor": [1.0, 0.0, 0.0], "wallColor": [0.2, 0.1, 0.0], "pieces": [
            { "key": "a", "sx": 2.5, "sy": 0.5 }, { "key": "b" },
        ] }));
        let Body::Pieces(p) = &s.body else { panic!("pieces") };
        assert_eq!((p[0].stretch, p[1].stretch), ([2.5, 0.5], [1.0, 1.0]));
        assert!(s.tint && s.bevel_color == Some([1.0, 0.0, 0.0]) && s.side_color.is_none() && s.wall_color == Some([0.2, 0.1, 0.0]));
        let plain = spec(serde_json::json!({ "mode": "pieces" }));
        assert!(!plain.tint && plain.bevel_color.is_none() && plain.wall_color.is_none());
        // A tinted metal takes the colour; what glows keeps its own path; white leaves chrome as it was.
        let mut m = Look::Chrome.material([1.0, 0.2, 0.1], 1.0);
        tint_material(&mut m, Look::Chrome, [1.0, 0.2, 0.1]);
        assert!(m.albedo[0] > 0.9 && m.albedo[1] < 0.25 && m.albedo[2] < 0.15, "{:?}", m.albedo);
        let mut w = Look::Brass.material([1.0; 3], 1.0);
        let before = w.albedo;
        tint_material(&mut w, Look::Brass, [1.0; 3]);
        assert_eq!(w.albedo, before);
        let mut n = Look::Neon.material([0.0, 1.0, 0.0], 1.0);
        let neon = n.albedo;
        tint_material(&mut n, Look::Neon, [0.0, 1.0, 0.0]);
        assert_eq!(n.albedo, neon);
    }

    #[test]
    fn swarm_points_land_on_their_words_in_word_order() {
        // Two words side by side: the left half is word 0, the right half word 1.
        let (w, h) = (8u32, 4u32);
        let alpha = vec![255u8; (w * h) as usize];
        let words: Vec<u8> = (0..w * h).map(|i| if i % w < 4 { 0 } else { 1 }).collect();
        let rect = [0.25, 0.4, 0.5, 0.2];
        let a = Mask { width: w, height: h, alpha: Arc::new(alpha), rect };
        let m = Mask { width: w, height: h, alpha: Arc::new(words), rect };
        let s = spec(serde_json::json!({ "mode": "pieces", "aspect": 2.0 }));
        let init = swarm_points(&a, &m, &s, 400, 7);
        assert_eq!(init.pos.len(), 400);
        let [x_mid, _] = s.at(0.5, 0.5);
        for (home, target) in init.home.iter().zip(&init.home_b) {
            let left = target[0] < x_mid;
            // Word 0's grains come first (order below a half), word 1's after.
            assert_eq!(home[3] < 0.5, left, "order follows the word");
            let [lo, top] = s.at(0.25, 0.4);
            let [hi, bottom] = s.at(0.75, 0.6);
            assert!(target[0] >= lo - 1e-4 && target[0] <= hi + 1e-4 && target[1] <= top + 1e-4 && target[1] >= bottom - 1e-4, "on the line");
        }
    }

    #[test]
    fn looks_parse_and_glow_where_they_should() {
        assert_eq!(Look::parse("burnished-brass", Look::Chrome), Look::Brass);
        assert_eq!(Look::parse("nope", Look::Laser), Look::Laser);
        assert!(Look::Laser.material([1.0, 0.0, 0.0], 1.0).emissive[0] > 10.0);
        assert_eq!(Look::Chrome.material([1.0; 3], 1.0).emissive, [0.0; 3]);
        let s = spec(serde_json::json!({ "mode": "extrude", "material": "neon", "bevelMaterial": "chrome" }));
        assert_eq!((s.look, s.bevel_look, s.side_look), (Look::Neon, Look::Chrome, Look::Chrome));
    }

    #[test]
    fn mask_cache_keeps_the_recent_and_the_live() {
        let m = |n: u8| Mask { width: 1, height: 1, alpha: Arc::new(vec![n]), rect: [0.0, 0.0, 1.0, 1.0] };
        let mut c = MaskCache::default();
        let none = std::collections::HashSet::new();
        for i in 0..(MASK_CACHE + 40) {
            c.touch(&format!("k{i}"), Some(&m(i as u8)));
            // k0 is used all along: it stays however many come after it.
            c.touch("k0", None);
            c.trim(&none);
        }
        assert_eq!(c.len(), MASK_CACHE, "bounded");
        assert!(c.get("k0").is_some(), "recently used stays");
        assert!(c.get("k1").is_none(), "least recently used goes");
        assert!(c.get(&format!("k{}", MASK_CACHE + 39)).is_some(), "newest stays");
        // A line with more letters than the cap keeps all of them.
        let keys: Vec<String> = (0..MASK_CACHE * 2).map(|i| format!("line{i}")).collect();
        for k in &keys { c.touch(k, Some(&m(1))); }
        c.trim(&keys.iter().map(String::as_str).collect());
        assert_eq!(c.len(), MASK_CACHE * 2);
        assert!(keys.iter().all(|k| c.get(k).is_some()));
    }
}
