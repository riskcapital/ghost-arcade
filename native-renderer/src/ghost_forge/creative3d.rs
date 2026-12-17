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
}

/// A painted stroke: x, y (uv), pressure, tilt (0..1), speed (0..1) per point.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Stroke {
    pub(crate) points: Vec<[f32; 5]>,
    pub(crate) width: f32,
    pub(crate) color: Vec3,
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
        }
    }

    /// A surface point (uv, y down) in metres on the z = 0 plane.
    fn at(&self, u: f32, v: f32) -> [f32; 2] {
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
fn section(look: Look, sides: usize) -> Vec<([f32; 2], [f32; 2])> {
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

fn section_sides(look: Look) -> usize {
    match look {
        Look::Brass => 32,
        Look::FlutedChrome => 60,
        Look::Laser => 10,
        _ => 20,
    }
}

/// A tube's radius as a share of the line's half width.
fn tube_scale(look: Look) -> f32 {
    match look {
        Look::Laser => 0.35,
        Look::Brass => 0.9,
        _ => 1.0,
    }
}

// ---------------------------------------------------------------- polylines

/// Arc-length table of a polyline in metres.
fn arc(points: &[[f32; 2]]) -> Vec<f32> {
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

fn point_at(points: &[[f32; 2]], s: &[f32], at: f32) -> [f32; 2] {
    let i = s.partition_point(|&x| x < at).clamp(1, points.len() - 1);
    let (a, b) = (points[i - 1], points[i]);
    let span = (s[i] - s[i - 1]).max(1e-9);
    let t = ((at - s[i - 1]) / span).clamp(0.0, 1.0);
    [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
}

/// Rings a tube of this length and radius carries (fixed per line, so its
/// trimmed states keep one topology).
fn ring_count(length: f32, radius: f32) -> usize {
    ((length / (radius * 0.9).max(1e-4)).ceil() as usize).clamp(8, 720)
}

const CAP_RINGS: usize = 5;

/// One tube: indices (fixed for its ring and side count) and its vertices
/// for the trim [from, to] of `points` (metres), `radius` tapering with
/// `feather` at both ends, standing `lift` out of the wall.
fn tube(points: &[[f32; 2]], rings: usize, ring: &[([f32; 2], [f32; 2])], radius: f32, from: f32, to: f32, feather: f32, lift: f32, out: &mut Vec<Vertex>) {
    let s = arc(points);
    let length = *s.last().unwrap_or(&0.0);
    let (a, b) = (from.min(to) * length, from.max(to) * length);
    let span = (b - a).max(1e-6);
    let centre = |i: usize| point_at(points, &s, a + span * i as f32 / (rings - 1) as f32);
    let taper = |i: usize| {
        if feather <= 0.0 { return 1.0; }
        let u = i as f32 / (rings - 1) as f32;
        let edge = u.min(1.0 - u) * span / (feather * length * 0.5).max(1e-6);
        let x = edge.clamp(0.0, 1.0);
        x * x * (3.0 - 2.0 * x)
    };
    let mut push_ring = |c: [f32; 2], t: [f32; 2], r: f32, axial: f32| {
        let side = [t[1], -t[0]];
        let cs = (1.0 - axial * axial).max(0.0).sqrt();
        for &(o, n) in ring {
            let v = [n[0] * side[0] * cs + t[0] * axial, n[0] * side[1] * cs + t[1] * axial, n[1] * cs];
            let l = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt().max(1e-6);
            let normal = v.map(|x| x / l);
            out.push(Vertex::new([c[0] + side[0] * o[0] * r, c[1] + side[1] * o[0] * r, lift + o[1] * r], normal));
        }
    };
    let tangent = |i: usize| {
        let (p, q) = (centre(i.saturating_sub(1)), centre((i + 1).min(rings - 1)));
        let d = [q[0] - p[0], q[1] - p[1]];
        let l = (d[0] * d[0] + d[1] * d[1]).sqrt();
        if l < 1e-9 { [1.0, 0.0] } else { [d[0] / l, d[1] / l] }
    };
    // Start cap (a rounded end), the body, the end cap.
    let (t0, c0, r0) = (tangent(0), centre(0), radius * taper(0));
    for k in 0..CAP_RINGS {
        let th = (1.0 - k as f32 / CAP_RINGS as f32) * std::f32::consts::FRAC_PI_2;
        let rr = r0.max(radius * 0.02) * th.cos();
        let back = r0.max(radius * 0.02) * th.sin();
        push_ring([c0[0] - t0[0] * back, c0[1] - t0[1] * back], t0, rr.max(1e-5), -th.sin());
    }
    for i in 0..rings {
        push_ring(centre(i), tangent(i), (radius * taper(i)).max(1e-5), 0.0);
    }
    let (t1, c1, r1) = (tangent(rings - 1), centre(rings - 1), radius * taper(rings - 1));
    for k in 1..=CAP_RINGS {
        let th = k as f32 / CAP_RINGS as f32 * std::f32::consts::FRAC_PI_2;
        let rr = r1.max(radius * 0.02) * th.cos();
        let fwd = r1.max(radius * 0.02) * th.sin();
        push_ring([c1[0] + t1[0] * fwd, c1[1] + t1[1] * fwd], t1, rr.max(1e-5), th.sin());
    }
}

fn strip_indices(rows: usize, lanes: usize, closed: bool, out: &mut Vec<u32>, base: u32) {
    let cols = if closed { lanes } else { lanes - 1 };
    for i in 0..rows.saturating_sub(1) {
        for j in 0..cols {
            let (a, b) = ((i * lanes + j) as u32 + base, (i * lanes + (j + 1) % lanes) as u32 + base);
            let (c, d) = (a + lanes as u32, b + lanes as u32);
            out.extend_from_slice(&[a, c, b, b, c, d]);
        }
    }
}

// ---------------------------------------------------------------- ribbons

fn smooth_stroke(points: &[[f32; 5]], spec: &Spec) -> Vec<([f32; 2], [f32; 3])> {
    // Metres, then Catmull-Rom to about one sample per 4 mm.
    let p: Vec<([f32; 2], [f32; 3])> = points.iter().map(|c| (spec.at(c[0], c[1]), [c[2], c[3], c[4]])).collect();
    if p.len() < 2 { return p; }
    let mut out = Vec::new();
    for i in 0..p.len() - 1 {
        let (a, b, c, d) = (p[i.saturating_sub(1)], p[i], p[i + 1], p[(i + 2).min(p.len() - 1)]);
        let len = ((c.0[0] - b.0[0]).powi(2) + (c.0[1] - b.0[1]).powi(2)).sqrt();
        let steps = ((len / 0.004).ceil() as usize).clamp(1, 32);
        for k in 0..steps {
            let t = k as f32 / steps as f32;
            let cr = |a: f32, b: f32, c: f32, d: f32| 0.5 * (2.0 * b + (c - a) * t + (2.0 * a - 5.0 * b + 4.0 * c - d) * t * t + (3.0 * b - a - 3.0 * c + d) * t * t * t);
            let pos = [cr(a.0[0], b.0[0], c.0[0], d.0[0]), cr(a.0[1], b.0[1], c.0[1], d.0[1])];
            let attr = std::array::from_fn(|j| b.1[j] + (c.1[j] - b.1[j]) * t);
            out.push((pos, attr));
        }
    }
    out.push(*p.last().unwrap());
    out
}

/// Molting Mill's foil: nine lanes, rolled lips and twin flutes, analytic
/// normals; `edges` also gets its two lips' paths (for a filament's glow).
fn ribbon(stroke: &Stroke, spec: &Spec, verts: &mut Vec<Vertex>, idx: &mut Vec<u32>, edges: &mut Vec<Vec<([f32; 3], f32)>>) {
    let path = smooth_stroke(&stroke.points, spec);
    if path.len() < 2 { return; }
    let half = 0.5 * stroke.width * SURFACE_H * spec.thickness;
    let total: f32 = path.windows(2).map(|w| ((w[1].0[0] - w[0].0[0]).powi(2) + (w[1].0[1] - w[0].0[1]).powi(2)).sqrt()).sum();
    let base = verts.len() as u32;
    let mut walked = 0.0;
    let (mut lip_a, mut lip_b) = (Vec::new(), Vec::new());
    for i in 0..path.len() {
        if i > 0 { walked += ((path[i].0[0] - path[i - 1].0[0]).powi(2) + (path[i].0[1] - path[i - 1].0[1]).powi(2)).sqrt(); }
        let (p, q) = (path[i.saturating_sub(1)].0, path[(i + 1).min(path.len() - 1)].0);
        let mut t = [q[0] - p[0], q[1] - p[1]];
        let l = (t[0] * t[0] + t[1] * t[1]).sqrt().max(1e-9);
        t = [t[0] / l, t[1] / l];
        let [pressure, tilt, speed] = path[i].1;
        let u = if total > 0.0 { walked / total } else { 0.0 };
        // Ends taper in; faster strokes run thinner.
        let ends = (u.min(1.0 - u) * total / (half * 4.0).max(1e-4)).clamp(0.0, 1.0).sqrt();
        let w = half * (0.3 + 0.7 * pressure) * (1.0 - 0.55 * speed) * ends.max(0.08);
        let twist = tilt * 1.15 + 0.35 * (u * 9.0).sin() * (1.0 - tilt.abs());
        let side = [t[1], -t[0], 0.0];
        let across = [side[0] * twist.cos(), side[1] * twist.cos(), twist.sin().abs()];
        // n = tangent x across, facing the camera.
        let tt = [t[0], t[1], 0.0];
        let mut n = [tt[1] * across[2] - tt[2] * across[1], tt[2] * across[0] - tt[0] * across[2], tt[0] * across[1] - tt[1] * across[0]];
        if n[2] < 0.0 { n = n.map(|x| -x); }
        let lift = w * twist.sin().abs() + w * 0.3;
        let centre = [path[i].0[0], path[i].0[1], lift];
        for j in 0..9 {
            let x = j as f32 * 0.25 - 1.0;
            let rim = x.abs();
            let fold = 0.23 * x * x + 0.044 * (x * std::f32::consts::TAU).cos() + 0.12 * rim.powi(8);
            let slope = 0.46 * x - 0.276 * (x * std::f32::consts::TAU).sin() + 0.96 * rim.powi(7) * x.signum();
            let pos = std::array::from_fn(|k| centre[k] + w * (x * across[k] + fold * n[k]));
            let nn = { let v: [f32; 3] = std::array::from_fn(|k| n[k] - across[k] * slope); let l = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt().max(1e-6); v.map(|c| c / l) };
            verts.push(Vertex::new(pos, nn));
            if j == 0 { lip_a.push((pos, w)); }
            if j == 8 { lip_b.push((pos, w)); }
        }
    }
    strip_indices(path.len(), 9, false, idx, base);
    edges.push(lip_a);
    edges.push(lip_b);
}

/// A round tube along a 3D path (`(point, scale)`), for filament lips.
fn tube3(path: &[([f32; 3], f32)], radius: f32, verts: &mut Vec<Vertex>, idx: &mut Vec<u32>) {
    if path.len() < 2 { return; }
    let base = verts.len() as u32;
    let sides = 8;
    for i in 0..path.len() {
        let (p, q) = (path[i.saturating_sub(1)].0, path[(i + 1).min(path.len() - 1)].0);
        let t = { let v: [f32; 3] = std::array::from_fn(|k| q[k] - p[k]); let l = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt().max(1e-9); v.map(|c| c / l) };
        let up = if t[2].abs() < 0.9 { [0.0, 0.0, 1.0] } else { [1.0, 0.0, 0.0] };
        let s = { let v = [t[1] * up[2] - t[2] * up[1], t[2] * up[0] - t[0] * up[2], t[0] * up[1] - t[1] * up[0]]; let l = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt().max(1e-9); v.map(|c| c / l) };
        let b = [t[1] * s[2] - t[2] * s[1], t[2] * s[0] - t[0] * s[2], t[0] * s[1] - t[1] * s[0]];
        let r = radius * (path[i].1 / path.iter().map(|x| x.1).fold(1e-6, f32::max)).sqrt();
        for j in 0..sides {
            let a = j as f32 / sides as f32 * std::f32::consts::TAU;
            let n: [f32; 3] = std::array::from_fn(|k| s[k] * a.cos() + b[k] * a.sin());
            verts.push(Vertex::new(std::array::from_fn(|k| path[i].0[k] + n[k] * r), n));
        }
    }
    strip_indices(path.len(), sides, true, idx, base);
}

/// Glass beads strung along a stroke: radius from its width there.
fn beads(stroke: &Stroke, spec: &Spec, verts: &mut Vec<Vertex>, idx: &mut Vec<u32>) {
    let path = smooth_stroke(&stroke.points, spec);
    if path.is_empty() { return; }
    let half = 0.5 * stroke.width * SURFACE_H * spec.thickness;
    let mut since = f32::MAX;
    let (rows, cols) = (10usize, 16usize);
    for i in 0..path.len() {
        if i > 0 { since += ((path[i].0[0] - path[i - 1].0[0]).powi(2) + (path[i].0[1] - path[i - 1].0[1]).powi(2)).sqrt(); }
        let [pressure, _, speed] = path[i].1;
        let r = half * (0.35 + 0.65 * pressure) * (1.0 - 0.5 * speed);
        if since < r * 2.05 || r < 1e-4 { continue; }
        since = 0.0;
        let c = [path[i].0[0], path[i].0[1], r];
        let base = verts.len() as u32;
        for y in 0..=rows {
            let th = y as f32 / rows as f32 * std::f32::consts::PI;
            for x in 0..cols {
                let ph = x as f32 / cols as f32 * std::f32::consts::TAU;
                let n = [th.sin() * ph.cos(), th.sin() * ph.sin(), th.cos()];
                verts.push(Vertex::new(std::array::from_fn(|k| c[k] + n[k] * r), n));
            }
        }
        strip_indices(rows + 1, cols, true, idx, base);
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
    piece_parts: HashMap<String, (u64, Vec<Part>)>,
    piece_prev: Vec<Option<Mat4>>,
}

fn hash_bytes(h: &mut u64, bytes: &[u8]) {
    for &b in bytes {
        *h ^= b as u64;
        *h = h.wrapping_mul(0x100_0000_01b3);
    }
}

fn hash_f32s(h: &mut u64, xs: &[f32]) {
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
    pub(crate) fn update(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, spec: &Spec, time: f32) {
        let dt = self.last.map_or(0.0, |l| (time - l).clamp(0.0, 0.25));
        self.last = Some(time);
        let target = if spec.motion.active { spec.motion.bands() } else { spec.bands };
        for k in 0..2 {
            let rate = if target[k] > self.eased[k] { 9.0 } else { 2.2 };
            self.eased[k] += (target[k] - self.eased[k]) * (1.0 - (-rate * dt).exp());
        }
        if spec.wall > 0.0 {
            if self.wall.is_none() { self.wall = Some(wall_mesh(device, spec.aspect)); }
        } else {
            self.wall = None;
        }
        let mut key = 0xcbf2_9ce4_8422_2325u64;
        hash_f32s(&mut key, &[spec.aspect, spec.depth, spec.bevel, spec.thickness]);
        hash_bytes(&mut key, format!("{:?}{:?}{:?}", spec.look, spec.bevel_look, spec.side_look).as_bytes());
        match &spec.body {
            Body::Lines(lines) => {
                self.parts.clear();
                self.key = 0;
                let ring = section(spec.look, section_sides(spec.look));
                self.lines.retain(|i, _| *i < lines.len());
                for (i, line) in lines.iter().enumerate() {
                    let pts: Vec<[f32; 2]> = {
                        let mut p: Vec<[f32; 2]> = line.points.iter().map(|q| spec.at(q[0], q[1])).collect();
                        if line.closed && p.len() > 2 { p.push(p[0]); }
                        p
                    };
                    if pts.len() < 2 || line.opacity <= 0.004 || (line.to - line.from).abs() <= 1e-4 {
                        self.lines.remove(&i);
                        continue;
                    }
                    let radius = 0.5 * line.width * SURFACE_H * spec.thickness * tube_scale(spec.look);
                    let rings = ring_count(*arc(&pts).last().unwrap(), radius);
                    // Shape key (topology) and state key (vertices).
                    let mut shape = key;
                    hash_f32s(&mut shape, &[radius, rings as f32, pts.len() as f32]);
                    let mut state = shape;
                    for p in &pts { hash_f32s(&mut state, p); }
                    let metal = !spec.look.glows();
                    // A metal tube grows in with its pattern's fade; a glowing one dims.
                    let r = if metal { radius * (0.35 + 0.65 * line.opacity) } else { radius };
                    hash_f32s(&mut state, &[line.from, line.to, line.feather, r]);
                    let total = (rings + 2 * CAP_RINGS) * ring.len();
                    let fits = self.lines.get(&i).is_some_and(|p| p.mesh.index_count > 0 && p.mesh.vertices.size() == (total * 32) as u64);
                    if self.lines.get(&i).is_some_and(|p| p.key == state) {
                        let p = self.lines.get_mut(&i).unwrap();
                        p.level = line.opacity;
                        p.color = line.color;
                        continue;
                    }
                    let mut verts = Vec::with_capacity(total);
                    tube(&pts, rings, &ring, r, line.from, line.to, line.feather, radius * 1.02, &mut verts);
                    if fits {
                        let p = self.lines.get_mut(&i).unwrap();
                        queue.write_buffer(&p.mesh.vertices, 0, bytemuck::cast_slice(&verts));
                        p.key = state;
                        p.level = line.opacity;
                        p.color = line.color;
                    } else {
                        let mut idx = Vec::new();
                        strip_indices(rings + 2 * CAP_RINGS, ring.len(), true, &mut idx, 0);
                        let mesh = GpuMesh::new_writable(device, &verts, &idx);
                        self.lines.insert(i, Part { mesh, look: spec.look, color: line.color, level: line.opacity, key: state });
                    }
                }
            }
            Body::Paint(strokes) => {
                self.lines.clear();
                for s in strokes {
                    hash_f32s(&mut key, &[s.width]);
                    for p in &s.points { hash_f32s(&mut key, p); }
                    hash_f32s(&mut key, &s.color);
                }
                if key == self.key { return; }
                self.key = key;
                self.parts.clear();
                let (mut v, mut i) = (Vec::new(), Vec::new());
                let (mut lv, mut li) = (Vec::new(), Vec::new());
                let mut edges = Vec::new();
                for s in strokes {
                    match spec.look {
                        Look::GlassBeads => beads(s, spec, &mut v, &mut i),
                        _ => ribbon(s, spec, &mut v, &mut i, &mut edges),
                    }
                    if spec.look == Look::NeonFilament {
                        for e in edges.drain(..) { tube3(&e, 0.012 * s.width * SURFACE_H * spec.thickness, &mut lv, &mut li); }
                    }
                    edges.clear();
                }
                let colour = strokes.first().map_or(spec.color, |s| s.color);
                if !i.is_empty() { self.parts.push(Part { mesh: GpuMesh::new(device, &v, &i), look: spec.look, color: colour, level: 1.0, key }); }
                if !li.is_empty() { self.parts.push(Part { mesh: GpuMesh::new(device, &lv, &li), look: Look::Emissive, color: colour, level: 1.0, key }); }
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
                    let parts: Vec<Part> = slab(mask, spec).into_iter().enumerate()
                        .filter(|(_, (_, i))| !i.is_empty())
                        .map(|(k, (v, i))| Part { mesh: GpuMesh::new(device, &v, &i), look: looks[k], color: spec.color, level: 1.0, key: mask_key })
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
    pub(crate) fn draws<'a>(&'a mut self, spec: &Spec) -> Vec<MeshDraw<'a>> {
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
                let m = mul(&translation([x, y, p.z]), &mul(&turn, &mul(&scale([p.size, p.size, p.size * (1.0 + 0.5 * swell)]), &translation([0.0, -SURFACE_Y, 0.0]))));
                let prev = self.piece_prev[i].unwrap_or(m);
                self.piece_prev[i] = Some(m);
                piece_models.push(Some((m, prev)));
            }
        }
        if let Some(wall) = &self.wall {
            let a = spec.wall;
            out.push(MeshDraw {
                mesh: wall, model: IDENTITY, prev_model: IDENTITY,
                material: Material { albedo: [a, a * 0.98, a * 0.96], roughness: 0.62, metallic: 0.0, emissive: [0.0; 3], clearcoat: 0.0, fade: 0.0, finish: Finish::NONE },
                casts_shadow: false, look: None, texture: None,
            });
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
                for part in parts {
                    let glow = spec.glow * p.glow * if part.look.glows() { boost } else { 1.0 };
                    let material = part.look.material(p.color.unwrap_or(part.color), glow);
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
    fn tubes_trim_without_leaving_the_line() {
        let s = spec(serde_json::json!({ "mode": "lines", "aspect": 1.0, "lines": [{ "p": [0.1, 0.5, 0.9, 0.5], "w": 0.02, "from": 0.25, "to": 0.75 }] }));
        let Body::Lines(lines) = &s.body else { unreachable!() };
        let pts: Vec<[f32; 2]> = lines[0].points.iter().map(|q| s.at(q[0], q[1])).collect();
        let ring = section(Look::FlutedChrome, 60);
        let mut v = Vec::new();
        tube(&pts, 40, &ring, 0.02, 0.25, 0.75, 0.0, 0.02, &mut v);
        assert_eq!(v.len(), (40 + 2 * CAP_RINGS) * 60);
        // x from -0.8 + 0.4 to 0.8 - 0.4 (plus caps), all on y = 1.6 +- r.
        for p in &v {
            assert!(p.position[0] > -0.43 && p.position[0] < 0.43, "{:?}", p.position);
            assert!((p.position[1] - SURFACE_Y).abs() <= 0.021 && p.position[2] >= -1e-4);
        }
    }

    #[test]
    fn ribbon_width_follows_pressure_and_twist_follows_tilt() {
        let flat = spec(serde_json::json!({ "mode": "paint", "aspect": 1.0, "strokes": [{ "p": [0.2, 0.5, 1.0, 0.0, 0.0, 0.8, 0.5, 1.0, 0.0, 0.0], "w": 0.05 }] }));
        let light = spec(serde_json::json!({ "mode": "paint", "aspect": 1.0, "strokes": [{ "p": [0.2, 0.5, 0.2, 0.0, 0.0, 0.8, 0.5, 0.2, 0.0, 0.0], "w": 0.05 }] }));
        let spread = |s: &Spec| {
            let Body::Paint(st) = &s.body else { unreachable!() };
            let (mut v, mut i, mut e) = (Vec::new(), Vec::new(), Vec::new());
            ribbon(&st[0], s, &mut v, &mut i, &mut e);
            let mid = v.len() / 9 / 2 * 9;
            (v[mid + 8].position[1] - v[mid].position[1]).abs()
        };
        assert!(spread(&flat) > 2.0 * spread(&light));
        let tilted = spec(serde_json::json!({ "mode": "paint", "aspect": 1.0, "strokes": [{ "p": [0.2, 0.5, 1.0, 1.0, 0.0, 0.8, 0.5, 1.0, 1.0, 0.0], "w": 0.05 }] }));
        let Body::Paint(st) = &tilted.body else { unreachable!() };
        let (mut v, mut i, mut e) = (Vec::new(), Vec::new(), Vec::new());
        ribbon(&st[0], &tilted, &mut v, &mut i, &mut e);
        let mid = v.len() / 9 / 2 * 9;
        assert!((v[mid + 8].position[2] - v[mid].position[2]).abs() > 0.02, "tilt should twist the ribbon out of the wall");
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
