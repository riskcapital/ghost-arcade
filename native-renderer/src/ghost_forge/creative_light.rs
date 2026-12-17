//! Lines and Light Painting in Apparition 3D as light (AL3D-1/2): the
//! layer's own 2D frame, animated exactly as the 2D path animates it (draw
//! animations, sequences, patterns, the Timeline, keyframes, MIDI and audio
//! modulation, colours and stroke looks), lights static 3D fixtures that
//! follow its lines.
//!
//! The geometry is built once per shape: tubes, strands, ribbons and LED
//! pixels along each line or stroke, every vertex carrying the surface uv of
//! the point of the line it belongs to, its distance along the line and its
//! place around it. The G-buffer's mode 62 samples the 2D frame
//! (`emissionSource`, a source frame the app renders the 2D graph into) at
//! that uv: where the 2D line is dark the fixture is not drawn, and where it
//! is lit the fixture glows with its colour, in the look's own way (a plasma
//! thread, fibre pulses, an arc crackling round the tube, molten cracks).
//! Those move along the line and in brightness only: nothing leaves its
//! surface.
//!
//! A halo (mode 63) carries the frame's blurred light in the air around
//! every line, so the light reads with no wall at all; Wall turns that
//! plane into black lacquer that also reflects the fixtures. Particles
//! (creative_sparks.rs) shed from wherever the frame lights a line.

use super::camera::Vec3;
use super::creative3d::{arc, hash_bytes, hash_f32s, point_at, strip_indices, Look, Spec, Stroke, SURFACE_H, SURFACE_Y};
use super::gbuffer::{Finish, GpuMesh, Material, ModelLook, Vertex};

/// G-buffer look modes (gbuffer.rs `fs_mesh`).
pub(crate) const MODE_LIGHT: u32 = 62;
pub(crate) const MODE_SPILL: u32 = 63;

/// How mode 62 shades a part (gbuffer.rs `fs_mesh`, `look3.x`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Style {
    /// Brightest face on, darker at its grazing rim.
    Plain = 0,
    /// A glass envelope round a light: dim, glossy, a bright rim.
    Glass = 1,
    /// A white-hot core.
    Core = 2,
    /// Liquid chrome: light rippling along it.
    Chrome = 3,
    /// A plasma thread twisting inside its tube, charges running along it.
    Plasma = 4,
    /// A fibre strand: pulses of light running along it.
    Fibre = 5,
    /// An LED pixel, chasing.
    Led = 6,
    /// Molten light in a cracked basalt shell.
    Molten = 7,
    /// Arcs crackling round the line.
    Arc = 8,
    /// A holographic ribbon: bright edges, a scanline.
    Holo = 9,
    /// A soft volume: brightest straight through it.
    Soft = 10,
    /// Flickering flame.
    Flame = 11,
    /// Aurora curtains.
    Aurora = 12,
    /// A soft-edged ribbon (ink, calligraphy, paint).
    Ribbon = 13,
    /// A 2D line or stroke shown flat: the frame itself, pixel for pixel.
    Flat = 14,
    /// Mirror metal reflecting a studio (liquid chrome): no glow of its own.
    Mirror = 15,
}

/// The Lines layer's ten 3D looks.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub(crate) enum LineLook {
    /// Neon glass: a gas-lit core in a glass tube on dark standoffs.
    #[default]
    NeonGlass,
    /// A laser beam through haze, with sparks where it burns.
    Laser,
    /// A liquid chrome tube, light rippling along it.
    LiquidChrome,
    /// A plasma tube: a thread of plasma, charges running along it.
    Plasma,
    /// A fibre optic bundle: five strands, pulses running down each.
    Fibre,
    /// LED pixel tape on a dark strip: pixels chasing.
    LedTape,
    /// Molten light in a cracked basalt shell, shedding embers.
    Molten,
    /// An electric arc crackling along the line.
    Arc,
    /// A holographic light bridge: a ribbon with a running scanline.
    Hologram,
    /// A volumetric light tube: soft light in layers, motes drifting.
    Volumetric,
}

impl LineLook {
    pub(crate) fn parse(name: &str) -> Self {
        match name {
            "laser" | "laser-haze" => Self::Laser,
            "liquid-chrome" | "fluted-chrome" | "brass" => Self::LiquidChrome,
            "plasma" | "plasma-tube" => Self::Plasma,
            "fibre" | "fibre-optic" => Self::Fibre,
            "led-tape" | "led" => Self::LedTape,
            "molten" | "molten-core" => Self::Molten,
            "arc" | "electric-arc" => Self::Arc,
            "hologram" | "holo-ribbon" => Self::Hologram,
            "volumetric" | "light-tube" => Self::Volumetric,
            _ => Self::NeonGlass,
        }
    }

    /// The particles it sheds on its own.
    pub(crate) fn shed(self) -> Option<Shed> {
        match self {
            Self::Laser => Some(Shed::Sparks),
            Self::Molten => Some(Shed::Embers),
            Self::Arc => Some(Shed::Sparks),
            Self::Volumetric => Some(Shed::Motes),
            Self::Plasma => Some(Shed::Streamers),
            _ => None,
        }
    }
}

/// What the particles do once shed (creative_sparks.rs `STYLE`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Shed {
    /// Embers rising and cooling from orange to dark.
    Embers = 1,
    /// Sparks spraying off with gravity, bouncing.
    Sparks = 2,
    /// Pollen drifting on a curling wind, fading.
    Pollen = 3,
    /// Streamers trailing and curling behind the line.
    Streamers = 4,
    /// Glitter twinkling as it settles.
    Glitter = 5,
    /// The line breaking into grains that blow away.
    Dissolve = 6,
    /// Fireflies wandering and blinking.
    Fireflies = 7,
    /// Grains orbiting the line.
    Orbit = 8,
    /// Faint motes hanging in the light.
    Motes = 9,
    /// Smoke curling up from the line.
    Smoke = 10,
}

impl Shed {
    /// None for "none"; the look's own for "auto" (and anything unknown).
    pub(crate) fn parse(name: &str) -> Option<Option<Self>> {
        Some(match name {
            "none" => None,
            "embers" => Some(Self::Embers),
            "sparks" => Some(Self::Sparks),
            "pollen" => Some(Self::Pollen),
            "streamers" => Some(Self::Streamers),
            "glitter" => Some(Self::Glitter),
            "dissolve" => Some(Self::Dissolve),
            "fireflies" => Some(Self::Fireflies),
            "orbit" => Some(Self::Orbit),
            "motes" => Some(Self::Motes),
            "smoke" => Some(Self::Smoke),
            _ => return None,
        })
    }

    /// Particles per metre of line at amount 1.
    pub(crate) fn density(self) -> f32 {
        match self {
            Self::Embers => 140.0,
            Self::Sparks => 260.0,
            Self::Pollen => 90.0,
            Self::Streamers => 300.0,
            Self::Glitter => 160.0,
            Self::Dissolve => 500.0,
            Self::Fireflies => 60.0,
            Self::Orbit => 180.0,
            Self::Motes => 90.0,
            Self::Smoke => 30.0,
        }
    }

    /// Particles per chain (creative_sparks.rs: a streak, a ribbon, a comet).
    pub(crate) fn chain(self) -> usize {
        match self {
            Self::Sparks => 5,
            Self::Streamers => 24,
            Self::Orbit => 6,
            _ => 1,
        }
    }
}

/// A Light Painting brush, as its 3D treatment.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub(crate) enum Brush {
    #[default]
    Glow,
    Neon,
    Flame,
    Electric,
    Ribbon,
    Particle,
    Smoke,
    Laser,
    Calligraphy,
    Spray,
    Paintbrush,
    Marker,
    Watercolor,
    Spiral,
    Firefly,
    SapFlow,
    Water,
    Sparkle,
    Plasma,
    Galaxy,
    Lightning,
    Vortex,
    Nebula,
    Kaleido,
    Ink,
    Crystal,
    Aurora,
    Bubbles,
    Orbit,
    Helix,
}

impl Brush {
    pub(crate) fn parse(name: &str) -> Self {
        match name {
            "neon" => Self::Neon,
            "flame" => Self::Flame,
            "electric" => Self::Electric,
            "ribbon" => Self::Ribbon,
            "particle" => Self::Particle,
            "smoke" => Self::Smoke,
            "laser" => Self::Laser,
            "calligraphy" => Self::Calligraphy,
            "spray" => Self::Spray,
            "paintbrush" => Self::Paintbrush,
            "marker" => Self::Marker,
            "watercolor" => Self::Watercolor,
            "spiral" => Self::Spiral,
            "firefly" => Self::Firefly,
            "sap-flow" => Self::SapFlow,
            "water" => Self::Water,
            "sparkle" => Self::Sparkle,
            "plasma" => Self::Plasma,
            "galaxy" => Self::Galaxy,
            "lightning" => Self::Lightning,
            "vortex" => Self::Vortex,
            "nebula" => Self::Nebula,
            "kaleido" => Self::Kaleido,
            "ink" => Self::Ink,
            "crystal" => Self::Crystal,
            "aurora" => Self::Aurora,
            "bubbles" => Self::Bubbles,
            "orbit" => Self::Orbit,
            "helix" => Self::Helix,
            _ => Self::Glow,
        }
    }

    /// The particles it sheds on its own.
    pub(crate) fn shed(self) -> Option<Shed> {
        use Brush::*;
        match self {
            Glow => Some(Shed::Motes),
            Flame => Some(Shed::Embers),
            Electric | Lightning | Laser => Some(Shed::Sparks),
            Particle | Spray => Some(Shed::Pollen),
            Smoke | Nebula => Some(Shed::Smoke),
            Plasma => Some(Shed::Streamers),
            Watercolor | Ink => Some(Shed::Dissolve),
            Spiral | Helix | Orbit | Vortex | Galaxy => Some(Shed::Orbit),
            Firefly => Some(Shed::Fireflies),
            Sparkle | Kaleido | Crystal | Water => Some(Shed::Glitter),
            Aurora | Bubbles => Some(Shed::Pollen),
            Neon | Ribbon | Calligraphy | Paintbrush | Marker | SapFlow => None,
        }
    }
}

/// A vertex with the surface uv (y down) of the line point it belongs to,
/// its distance along the line (metres), its place around or across it
/// (0..1) and a tag (a strand, a seed).
fn vtx(p: [f32; 3], n: [f32; 3], uv: [f32; 2], s: f32, around: f32, tag: u8) -> Vertex {
    let mut v = Vertex::new(p, n);
    v.uv = half(uv[0].clamp(0.0, 1.0)) | (half(uv[1].clamp(0.0, 1.0)) << 16);
    let q = ((s / ALONG_RANGE).clamp(0.0, 1.0) * 65535.0).round() as u32;
    let a = (around.rem_euclid(1.0001).min(1.0) * 255.0).round() as u32;
    v.color = (q & 0xff) | ((q >> 8) << 8) | (a << 16) | ((tag as u32) << 24);
    v
}

/// The distance along a line the vertex colour holds (metres).
pub(crate) const ALONG_RANGE: f32 = 40.0;

fn half(x: f32) -> u32 {
    let bits = x.to_bits();
    let sign = (bits >> 16) & 0x8000;
    let exp = ((bits >> 23) & 0xff) as i32 - 127 + 15;
    if x == 0.0 || exp <= 0 {
        return sign;
    }
    if exp >= 31 {
        return sign | 0x7c00;
    }
    sign | ((exp as u32) << 10) | ((bits >> 13) & 0x3ff)
}

/// What a built mesh is in the fixture.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Role {
    /// The light itself: its glow is the 2D frame's colour, `gain` bright.
    Light { gain: f32 },
    /// A housing, standoff or shell: its surface, drawn where the line is lit.
    Body,
}

/// A body's surface.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Surface {
    /// Dark glass, a gloss.
    Glass,
    /// Black anodised metal (housings, standoffs, LED strip).
    Housing,
    /// Liquid chrome.
    Chrome,
}

/// One fixture part's geometry and how it shades.
pub(crate) struct Built {
    pub(crate) role: Role,
    pub(crate) style: Style,
    pub(crate) surface: Surface,
    /// Style setting (Soft: its falloff power).
    pub(crate) shape: f32,
    pub(crate) verts: Vec<Vertex>,
    pub(crate) idx: Vec<u32>,
}

impl Built {
    fn light(style: Style, gain: f32, shape: f32) -> Self {
        Self { role: Role::Light { gain }, style, surface: Surface::Glass, shape, verts: Vec::new(), idx: Vec::new() }
    }
    fn body(style: Style, surface: Surface) -> Self {
        Self { role: Role::Body, style, surface, shape: 0.0, verts: Vec::new(), idx: Vec::new() }
    }
}

fn to_uv(spec: &Spec, p: [f32; 2]) -> [f32; 2] {
    [p[0] / (spec.aspect * SURFACE_H) + 0.5, 0.5 - (p[1] - SURFACE_Y) / SURFACE_H]
}

fn normalize3(v: [f32; 3]) -> [f32; 3] {
    let l = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt().max(1e-9);
    v.map(|x| x / l)
}

fn cross(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

// ---------------------------------------------------------------- paths

/// A point on a line's centre: position (metres on the wall), unit
/// tangent, surface uv, distance along, radius (paint: pressure and taper).
#[derive(Clone, Copy, Debug)]
pub(crate) struct Sample {
    pub(crate) c: [f32; 2],
    pub(crate) t: [f32; 2],
    pub(crate) uv: [f32; 2],
    pub(crate) s: f32,
    pub(crate) r: f32,
}

/// A polyline resampled evenly, about every `step` metres (at most 2000).
fn resample(spec: &Spec, pts: &[[f32; 2]], step: f32, radius: f32) -> Vec<Sample> {
    if pts.len() < 2 { return Vec::new(); }
    let s = arc(pts);
    let length = *s.last().unwrap();
    if length <= 1e-6 { return Vec::new(); }
    let n = ((length / step.max(1e-4)).ceil() as usize).clamp(6, 2000);
    let centre: Vec<[f32; 2]> = (0..n).map(|i| point_at(pts, &s, length * i as f32 / (n - 1) as f32)).collect();
    (0..n).map(|i| {
        let (p, q) = (centre[i.saturating_sub(1)], centre[(i + 1).min(n - 1)]);
        let d = [q[0] - p[0], q[1] - p[1]];
        let l = (d[0] * d[0] + d[1] * d[1]).sqrt();
        let t = if l < 1e-9 { [1.0, 0.0] } else { [d[0] / l, d[1] / l] };
        Sample { c: centre[i], t, uv: to_uv(spec, centre[i]), s: length * i as f32 / (n - 1) as f32, r: radius }
    }).collect()
}

/// A stroke in metres, Catmull-Rom smoothed and resampled about every
/// 4 mm, its radius following pressure and speed, tapered at its ends.
pub(crate) fn stroke_samples(stroke: &Stroke, spec: &Spec) -> Vec<Sample> {
    let p: Vec<([f32; 2], [f32; 3])> = stroke.points.iter().map(|c| (spec.at(c[0], c[1]), [c[2], c[3], c[4]])).collect();
    if p.len() < 2 { return Vec::new(); }
    let mut dense: Vec<([f32; 2], [f32; 3])> = Vec::new();
    for i in 0..p.len() - 1 {
        let (a, b, c, d) = (p[i.saturating_sub(1)], p[i], p[i + 1], p[(i + 2).min(p.len() - 1)]);
        let len = ((c.0[0] - b.0[0]).powi(2) + (c.0[1] - b.0[1]).powi(2)).sqrt();
        let steps = ((len / 0.004).ceil() as usize).clamp(1, 32);
        for k in 0..steps {
            let t = k as f32 / steps as f32;
            let cr = |a: f32, b: f32, c: f32, d: f32| 0.5 * (2.0 * b + (c - a) * t + (2.0 * a - 5.0 * b + 4.0 * c - d) * t * t + (3.0 * b - a - 3.0 * c + d) * t * t * t);
            dense.push(([cr(a.0[0], b.0[0], c.0[0], d.0[0]), cr(a.0[1], b.0[1], c.0[1], d.0[1])], std::array::from_fn(|j| b.1[j] + (c.1[j] - b.1[j]) * t)));
        }
    }
    dense.push(*p.last().unwrap());
    if dense.len() > 4000 {
        let k = dense.len().div_ceil(4000);
        let last = *dense.last().unwrap();
        dense = dense.into_iter().step_by(k).collect();
        dense.push(last);
    }
    let half_w = 0.5 * stroke.width * SURFACE_H * spec.thickness;
    let mut walked = 0.0;
    let mut out: Vec<Sample> = Vec::with_capacity(dense.len());
    for i in 0..dense.len() {
        if i > 0 { walked += ((dense[i].0[0] - dense[i - 1].0[0]).powi(2) + (dense[i].0[1] - dense[i - 1].0[1]).powi(2)).sqrt(); }
        let (a, b) = (dense[i.saturating_sub(1)].0, dense[(i + 1).min(dense.len() - 1)].0);
        let d = [b[0] - a[0], b[1] - a[1]];
        let l = (d[0] * d[0] + d[1] * d[1]).sqrt();
        let t = if l < 1e-9 { [1.0, 0.0] } else { [d[0] / l, d[1] / l] };
        let [pressure, _, speed] = dense[i].1;
        out.push(Sample { c: dense[i].0, t, uv: to_uv(spec, dense[i].0), s: walked, r: half_w * (0.45 + 0.55 * pressure) * (1.0 - 0.35 * speed) });
    }
    // Round the ends over about two widths.
    let total = walked.max(1e-6);
    for x in &mut out {
        let end = (x.s.min(total - x.s) / (half_w * 2.0).max(1e-4)).clamp(0.0, 1.0);
        x.r *= (end * (2.0 - end)).sqrt().max(0.12);
    }
    out
}

// ---------------------------------------------------------------- builders

/// A tube round a path: `radius` times each sample's radius, its axis
/// `lift` out of the wall, `offset` (across, out) from the centre; rounded
/// ends. Only its front half is built (the camera faces the wall and never
/// sees behind a fixture), with as many facets as its size on screen
/// needs: thin facets would only cost shading. `around` runs 0..0.5 from
/// one side, through the front (0.25), to the other.
#[allow(clippy::too_many_arguments)]
fn tube(path: &[Sample], radius: f32, lift: f32, sides: usize, tag: u8, caps: bool, out: &mut Built, offset: impl Fn(&Sample) -> [f32; 2]) {
    if path.len() < 2 { return; }
    let widest = path.iter().map(|x| x.r).fold(0.0f32, f32::max) * radius;
    // About 4 px a facet at 1080p (the surface is 2 m tall).
    let facets = ((widest * 540.0 * std::f32::consts::PI / 4.0).ceil() as usize).clamp(3, (sides / 2).max(3));
    let lanes = facets + 1;
    let base = out.verts.len() as u32;
    let ring = |o: &mut Built, x: &Sample, axial: f32, r: f32, shift: f32| {
        let side = [x.t[1], -x.t[0]];
        let [across, outz] = offset(x);
        let c = [x.c[0] + side[0] * across + x.t[0] * shift, x.c[1] + side[1] * across + x.t[1] * shift, lift + outz];
        let cs = (1.0 - axial * axial).max(0.0).sqrt();
        for j in 0..lanes {
            let a = j as f32 / facets as f32 * std::f32::consts::PI;
            let n = normalize3([side[0] * a.cos() * cs + x.t[0] * axial, side[1] * a.cos() * cs + x.t[1] * axial, a.sin() * cs]);
            let p = [c[0] + side[0] * a.cos() * r, c[1] + side[1] * a.cos() * r, c[2] + a.sin() * r];
            o.verts.push(vtx(p, n, x.uv, x.s, j as f32 / facets as f32 * 0.5, tag));
        }
    };
    let caps_n = if caps { 3 } else { 0 };
    let first = path[0];
    for k in 0..caps_n {
        let th = (1.0 - k as f32 / caps_n as f32) * std::f32::consts::FRAC_PI_2;
        let r = first.r * radius;
        ring(out, &first, -th.sin(), (r * th.cos()).max(1e-5), -r * th.sin());
    }
    for x in path { ring(out, x, 0.0, (x.r * radius).max(1e-5), 0.0); }
    let last = *path.last().unwrap();
    for k in 1..=caps_n {
        let th = k as f32 / caps_n as f32 * std::f32::consts::FRAC_PI_2;
        let r = last.r * radius;
        ring(out, &last, th.sin(), (r * th.cos()).max(1e-5), r * th.sin());
    }
    strip_indices(path.len() + 2 * caps_n, lanes, false, &mut out.idx, base);
}

/// A flat ribbon facing the camera, `half` times each radius across, bowed
/// slightly toward the camera; `around` runs 0..1 across it. `twist` turns
/// it out of the wall along its length (a ribbon's tilt).
fn ribbon(path: &[Sample], half: f32, lift: f32, twist: impl Fn(&Sample) -> f32, tag: u8, out: &mut Built) {
    if path.len() < 2 { return; }
    let base = out.verts.len() as u32;
    const LANES: usize = 5;
    for x in path {
        let w = x.r * half;
        let tw = twist(x);
        let across = [x.t[1] * tw.cos(), -x.t[0] * tw.cos(), tw.sin().abs()];
        let mut n = cross([x.t[0], x.t[1], 0.0], across);
        if n[2] < 0.0 { n = n.map(|v| -v); }
        let n = normalize3(n);
        for j in 0..LANES {
            let a = j as f32 / (LANES - 1) as f32;
            let k = a * 2.0 - 1.0;
            let bow = (1.0 - k * k) * w * 0.25;
            let p: [f32; 3] = std::array::from_fn(|i| [x.c[0], x.c[1], lift + w * tw.sin().abs()][i] + across[i] * k * w + n[i] * bow);
            let nn = normalize3(std::array::from_fn(|i| n[i] + across[i] * k * 0.5));
            out.verts.push(vtx(p, nn, x.uv, x.s, a, tag));
        }
    }
    strip_indices(path.len(), LANES, false, &mut out.idx, base);
}

/// A box (LED, standoff) at a sample: `size` across, along and out; its
/// every vertex samples the frame at its centre, so it lights as one pixel.
fn block(x: &Sample, size: [f32; 3], z: f32, tag: u8, out: &mut Built) {
    let side = [x.t[1], -x.t[0]];
    let axes = [[side[0], side[1], 0.0], [x.t[0], x.t[1], 0.0], [0.0, 0.0, 1.0]];
    let c = [x.c[0], x.c[1], z + size[2] * 0.5];
    for f in 0..6 {
        let (ax, sign) = (f / 2, if f % 2 == 0 { 1.0 } else { -1.0 });
        let (u, v) = ((ax + 1) % 3, (ax + 2) % 3);
        let n: [f32; 3] = std::array::from_fn(|i| axes[ax][i] * sign);
        let base = out.verts.len() as u32;
        for (a, b) in [(-1.0, -1.0), (1.0, -1.0), (-1.0, 1.0), (1.0, 1.0)] {
            let p: [f32; 3] = std::array::from_fn(|i| c[i] + axes[ax][i] * sign * size[ax] * 0.5 + axes[u][i] * a * size[u] * 0.5 + axes[v][i] * b * size[v] * 0.5);
            out.verts.push(vtx(p, n, x.uv, x.s, 0.5 + 0.25 * a, tag));
        }
        out.idx.extend_from_slice(&[base, base + 2, base + 1, base + 1, base + 2, base + 3]);
    }
}

/// Every `pitch` metres along a path (centred), the sample there.
fn every(path: &[Sample], pitch: f32) -> Vec<Sample> {
    let Some(last) = path.last() else { return Vec::new() };
    let n = (last.s / pitch).floor() as usize;
    let start = (last.s - n as f32 * pitch) * 0.5;
    let mut out = Vec::new();
    let mut j = 0;
    for k in 0..=n {
        let at = start + k as f32 * pitch;
        while j + 1 < path.len() && path[j + 1].s < at { j += 1; }
        out.push(path[j]);
    }
    out
}

/// A path keeping a sample about every `step` metres (and its last).
fn thin(path: &[Sample], step: f32) -> Vec<Sample> {
    let mut out: Vec<Sample> = Vec::with_capacity(path.len());
    for x in path {
        if out.last().is_none_or(|l| x.s - l.s >= step) { out.push(*x); }
    }
    if let (Some(l), Some(e)) = (out.last(), path.last()) && l.s < e.s { out.push(*e); }
    out
}

/// Glass beads strung along a stroke (bubbles).
fn beads(path: &[Sample], out: &mut Built) {
    let mut since = f32::MAX;
    let (rows, cols) = (8usize, 12usize);
    for i in 0..path.len() {
        if i > 0 { since += path[i].s - path[i - 1].s; }
        let r = path[i].r;
        if since < r * 2.1 || r < 1e-4 { continue; }
        since = 0.0;
        let c = [path[i].c[0], path[i].c[1], r];
        let base = out.verts.len() as u32;
        for y in 0..=rows {
            let th = y as f32 / rows as f32 * std::f32::consts::PI;
            for x in 0..cols {
                let ph = x as f32 / cols as f32 * std::f32::consts::TAU;
                let n = [th.sin() * ph.cos(), th.sin() * ph.sin(), th.cos()];
                out.verts.push(vtx(std::array::from_fn(|k| c[k] + n[k] * r), n, path[i].uv, path[i].s, x as f32 / cols as f32, i as u8));
            }
        }
        strip_indices(rows + 1, cols, true, &mut out.idx, base);
    }
}

// ---------------------------------------------------------------- lines

/// Ring density for a tube this thick (samples every ~ radius).
fn step_for(r: f32) -> f32 { (r * 1.2).clamp(0.002, 0.03) }

/// A line's fixture radius (metres): a 3D light stands proud of the 2D
/// stroke it follows, about two and a half times its width, never hairline.
fn line_radius(line: &super::creative3d::Line, spec: &Spec) -> f32 {
    (1.6 * line.width * SURFACE_H * spec.thickness).max(0.011 * spec.thickness.max(0.3))
}

/// Each visible line's centre, resampled (what its particles shed from).
pub(crate) fn line_fixtures_paths(spec: &Spec) -> Vec<(LineLook, Vec<Sample>)> {
    let super::creative3d::Body::Lines(lines) = &spec.body else { return Vec::new() };
    lines.iter().filter_map(|line| {
        let look = line.look?;
        let mut pts: Vec<[f32; 2]> = line.points.iter().map(|q| spec.at(q[0], q[1])).collect();
        if line.closed && pts.len() > 2 { pts.push(pts[0]); }
        let r = line_radius(line, spec);
        let path = resample(spec, &pts, 0.01, r);
        (!path.is_empty()).then_some((look, path))
    }).collect()
}

/// A Lines layer's fixtures: per look, the parts each line is made of.
pub(crate) fn line_fixtures(spec: &Spec, lines: &[super::creative3d::Line]) -> Vec<Built> {
    // Every look in use gets its parts; 2D lines share one flat part.
    let mut sets: Vec<(LineLook, Vec<Built>)> = Vec::new();
    let mut flat = Built::light(Style::Flat, 1.0, 0.0);
    for (li, line) in lines.iter().enumerate() {
        let Some(look) = line.look else {
            flat_line(spec, line, &mut flat);
            continue;
        };
        let at = match sets.iter().position(|(l, _)| *l == look) {
            Some(i) => i,
            None => { sets.push((look, look_parts(look))); sets.len() - 1 }
        };
        build_line(spec, line, li, look, &mut sets[at].1);
    }
    let mut out: Vec<Built> = sets.into_iter().flat_map(|(_, p)| p).collect();
    out.push(flat);
    out
}

/// A 2D line in a layer that also has 3D ones: a flat strip over its
/// footprint showing the 2D frame exactly as the 2D path draws it.
fn flat_line(spec: &Spec, line: &super::creative3d::Line, out: &mut Built) {
    let mut pts: Vec<[f32; 2]> = line.points.iter().map(|q| spec.at(q[0], q[1])).collect();
    if line.closed && pts.len() > 2 { pts.push(pts[0]); }
    let half = (line.reach * SURFACE_H).max(0.5 * line.width * SURFACE_H + 0.01);
    let path = resample(spec, &pts, (half * 0.8).clamp(0.004, 0.03), half);
    let start = out.verts.len();
    ribbon(&path, 1.0, 0.0005, |_| 0.0, 0, out);
    lay_flat(out, start);
}

/// Press a part's vertices from `start` flat onto the wall, facing out.
fn lay_flat(out: &mut Built, start: usize) {
    for v in &mut out.verts[start..] {
        v.position[2] = 0.0005;
        v.normal = [0.0, 0.0, 1.0];
    }
}

/// The parts one line look is made of.
fn look_parts(look: LineLook) -> Vec<Built> {
    match look {
        // Parts are opaque in the G-buffer: nothing glowing sits inside
        // another part (the outer one would hide it). A glass tube shades
        // its own gas core, refraction and streaks.
        LineLook::NeonGlass => vec![
            Built::light(Style::Glass, 1.6, 0.0),
            Built::body(Style::Plain, Surface::Housing),
        ],
        LineLook::Laser => vec![Built::light(Style::Soft, 9.0, 3.5)],
        LineLook::LiquidChrome => vec![Built::light(Style::Mirror, 1.0, 0.0)],
        LineLook::Plasma => vec![Built::light(Style::Plasma, 3.0, 0.0)],
        LineLook::Fibre => vec![Built::light(Style::Fibre, 3.0, 0.0)],
        LineLook::LedTape => vec![Built::body(Style::Plain, Surface::Housing), Built::light(Style::Led, 4.5, 0.0)],
        LineLook::Molten => vec![Built::light(Style::Molten, 4.0, 0.0)],
        LineLook::Arc => vec![Built::light(Style::Core, 6.0, 0.0), Built::light(Style::Arc, 5.0, 0.0)],
        LineLook::Hologram => vec![Built::light(Style::Holo, 2.4, 0.0), Built::light(Style::Holo, 1.1, 1.0)],
        LineLook::Volumetric => vec![Built::light(Style::Soft, 2.6, 2.2)],
    }
}

/// One line built as its look, into that look's parts. `r` is the
/// fixture's radius: thickness and material do most of the work.
fn build_line(spec: &Spec, line: &super::creative3d::Line, li: usize, look: LineLook, parts: &mut [Built]) {
    let mut pts: Vec<[f32; 2]> = line.points.iter().map(|q| spec.at(q[0], q[1])).collect();
    if line.closed && pts.len() > 2 { pts.push(pts[0]); }
    if pts.len() < 2 { return; }
    let r = line_radius(line, spec);
    let path = resample(spec, &pts, step_for(r), r);
    if path.is_empty() { return; }
    let caps = !line.closed;
    let none = |_: &Sample| [0.0, 0.0];
    let tag = (li % 256) as u8;
    match look {
        LineLook::NeonGlass => {
            // A glass tube on dark standoffs.
            tube(&path, 1.0, r * 2.2, 18, tag, caps, &mut parts[0], none);
            for x in every(&path, 0.2) { block(&x, [r * 1.1, r * 0.9, r * 1.6], 0.0, tag, &mut parts[1]); }
        }
        LineLook::Laser => tube(&path, 0.7, r * 1.5, 12, tag, caps, &mut parts[0], none),
        LineLook::LiquidChrome => tube(&path, 1.35, r * 1.4, 24, tag, caps, &mut parts[0], none),
        LineLook::Plasma => {
            tube(&path, 1.2, r * 1.8, 22, tag, caps, &mut parts[0], none);
        }
        LineLook::Fibre => {
            // Five strands twisting round each other.
            tube(&path, 0.48, r * 1.4, 10, 0, caps, &mut parts[0], none);
            for k in 0..4 {
                let phase = k as f32 / 4.0 * std::f32::consts::TAU;
                tube(&path, 0.42, r * 1.4, 10, (k + 1) as u8, caps, &mut parts[0], move |x: &Sample| {
                    let a = phase + x.s / (r * 26.0) * std::f32::consts::TAU;
                    [a.cos() * r * 0.82, a.sin() * r * 0.82]
                });
            }
        }
        LineLook::LedTape => {
            ribbon(&path, 1.6, r * 0.2, |_| 0.0, tag, &mut parts[0]);
            for x in every(&path, r * 2.4) { block(&x, [r * 1.5, r * 1.5, r * 0.8], r * 0.25, tag, &mut parts[1]); }
        }
        LineLook::Molten => tube(&path, 1.3, r * 1.35, 20, tag, caps, &mut parts[0], none),
        LineLook::Arc => {
            tube(&path, 0.2, r * 2.1, 6, tag, caps, &mut parts[0], none);
            tube(&path, 1.6, r * 2.1, 16, tag, caps, &mut parts[1], none);
        }
        LineLook::Hologram => {
            // Two translucent sheets, one floating in front of the other.
            ribbon(&path, 2.8, r * 0.6, |_| 0.0, tag, &mut parts[1]);
            ribbon(&path, 2.2, r * 2.4, |_| 0.0, tag, &mut parts[0]);
        }
        LineLook::Volumetric => tube(&path, 3.2, r * 3.4, 20, tag, caps, &mut parts[0], none),
    }
}

// ---------------------------------------------------------------- strokes

/// The parts a Light Painting layer can need, one mesh each for all its strokes.
#[derive(Clone, Copy, PartialEq, Eq)]
enum PaintPart {
    SoftCore,
    HotCore,
    Beam,
    Haze,
    Glass,
    Arc,
    Plasma,
    Flame,
    Ribbon,
    Aurora,
    Holo,
    Fibre,
    Beads,
    Flat,
}

impl PaintPart {
    fn built(self) -> Built {
        match self {
            Self::SoftCore => Built::light(Style::Soft, 1.5, 0.8),
            Self::HotCore => Built::light(Style::Core, 6.0, 0.0),
            Self::Beam => Built::light(Style::Soft, 14.0, 2.0),
            Self::Haze => Built::light(Style::Soft, 0.9, 1.0),
            Self::Glass => Built::light(Style::Glass, 1.8, 0.0),
            Self::Arc => Built::light(Style::Arc, 5.0, 0.0),
            Self::Plasma => Built::light(Style::Plasma, 3.0, 0.0),
            Self::Flame => Built::light(Style::Flame, 4.0, 0.0),
            Self::Ribbon => Built::light(Style::Ribbon, 2.4, 0.0),
            Self::Aurora => Built::light(Style::Aurora, 2.4, 0.0),
            Self::Holo => Built::light(Style::Holo, 2.2, 0.0),
            Self::Fibre => Built::light(Style::Fibre, 3.0, 0.0),
            Self::Beads => Built::light(Style::Glass, 1.4, 0.0),
            Self::Flat => Built::light(Style::Flat, 1.0, 0.0),
        }
    }
}

/// A Light Painting layer's fixtures: each stroke built as its brush's light.
pub(crate) fn paint_fixtures(spec: &Spec, strokes: &[Stroke]) -> Vec<Built> {
    let mut kinds: Vec<PaintPart> = Vec::new();
    let mut parts: Vec<Built> = Vec::new();
    let get = |k: PaintPart, kinds: &mut Vec<PaintPart>, parts: &mut Vec<Built>| -> usize {
        if let Some(i) = kinds.iter().position(|x| *x == k) { return i; }
        kinds.push(k);
        parts.push(k.built());
        parts.len() - 1
    };
    for (si, stroke) in strokes.iter().enumerate() {
        let dense = stroke_samples(stroke, spec);
        if dense.len() < 2 { continue; }
        let tag = (si % 256) as u8;
        // Rings about every two thirds of a width: smooth, and no sliver triangles.
        let r_max = dense.iter().map(|x| x.r).fold(0.0f32, f32::max).max(0.001);
        let path = thin(&dense, (r_max * 0.6).max(0.004));
        let none = |_: &Sample| [0.0, 0.0];
        let r = path.iter().map(|x| x.r).fold(0.0f32, f32::max).max(0.001);
        // Every brush lifts its light a little off the wall, by its width.
        let lift = r * 1.6;
        let mut add = |k: PaintPart, f: &mut dyn FnMut(&mut Built)| {
            let i = get(k, &mut kinds, &mut parts);
            f(&mut parts[i]);
        };
        use Brush::*;
        let Some(brush) = stroke.brush else {
            let half = (stroke.reach * SURFACE_H).max(r_max * 2.0);
            let wide: Vec<Sample> = path.iter().map(|x| Sample { r: half, ..*x }).collect();
            add(PaintPart::Flat, &mut |b| { let start = b.verts.len(); ribbon(&wide, 1.0, 0.0005, |_| 0.0, tag, b); lay_flat(b, start); });
            continue;
        };
        match brush {
            Glow => {
                add(PaintPart::SoftCore, &mut |b| tube(&path, 1.6, lift, 16, tag, true, b, none));
            }
            Neon => {
                add(PaintPart::Glass, &mut |b| tube(&path, 0.75, lift, 16, tag, true, b, none));
            }
            Flame => {
                add(PaintPart::Flame, &mut |b| tube(&path, 1.5, lift, 16, tag, true, b, none));
            }
            Electric | Lightning => {
                add(PaintPart::HotCore, &mut |b| tube(&path, 0.14, lift, 6, tag, true, b, none));
                // One shell carries two arcs (gbuffer.rs style 8).
                add(PaintPart::Arc, &mut |b| tube(&path, 1.3, lift, 16, tag, true, b, none));
            }
            Laser => {
                add(PaintPart::Beam, &mut |b| tube(&path, 0.28, lift, 12, tag, true, b, none));
            }
            Plasma | SapFlow => {
                add(PaintPart::Plasma, &mut |b| tube(&path, 1.0, lift, 20, tag, true, b, none));
            }
            Aurora => {
                add(PaintPart::Aurora, &mut |b| ribbon(&path, 2.6, lift, |x| 0.25 * (x.s * 3.0).sin(), tag, b));
            }
            Ribbon => {
                add(PaintPart::Holo, &mut |b| ribbon(&path, 1.6, lift, |x| 0.9 * (x.s * 2.2).sin(), tag, b));
            }
            Calligraphy | Paintbrush | Marker | Watercolor | Ink => {
                // A soft ribbon whose width follows the nib's angle and pressure.
                let nib = matches!(brush, Calligraphy | Marker);
                add(PaintPart::Ribbon, &mut |b| ribbon(&path, 1.3, lift, |x| if nib { 0.7 * x.t[0].abs() } else { 0.0 }, tag, b));
            }
            Particle | Spray | Firefly | Sparkle | Kaleido | Crystal | Water => {
                // The particles carry it: a fine thread of light to shed them.
                add(PaintPart::HotCore, &mut |b| tube(&path, 0.12, lift, 6, tag, true, b, none));
            }
            Smoke | Nebula => {
                add(PaintPart::Haze, &mut |b| tube(&path, 1.4, lift, 16, tag, true, b, none));
            }
            Spiral | Helix | Orbit | Vortex | Galaxy => {
                add(PaintPart::Fibre, &mut |b| tube(&path, 0.18, lift, 8, tag, true, b, none));
            }
            Bubbles => {
                add(PaintPart::Beads, &mut |b| beads(&path, b));
            }
        }
    }
    parts
}

// ---------------------------------------------------------------- runtime

pub(crate) struct Fixture {
    pub(crate) mesh: GpuMesh,
    pub(crate) role: Role,
    pub(crate) style: Style,
    pub(crate) surface: Surface,
    pub(crate) shape: f32,
}

/// The shape key: what the fixtures are built from (not what the 2D frame animates).
pub(crate) fn shape_key(spec: &Spec) -> u64 {
    let mut key = 0x9e37_79b9_7f4a_7c15u64;
    hash_f32s(&mut key, &[spec.aspect, spec.thickness]);
    hash_bytes(&mut key, format!("{:?}", spec.line_look).as_bytes());
    match &spec.body {
        super::creative3d::Body::Lines(lines) => {
            for l in lines {
                hash_f32s(&mut key, &[l.width, if l.closed { 1.0 } else { 0.0 }, l.points.len() as f32, l.reach]);
                hash_bytes(&mut key, format!("{:?}", l.look).as_bytes());
                for p in &l.points { hash_f32s(&mut key, p); }
            }
        }
        super::creative3d::Body::Paint(strokes) => {
            for s in strokes {
                hash_f32s(&mut key, &[s.width, s.points.len() as f32, s.reach, s.particles]);
                hash_bytes(&mut key, format!("{:?}", s.brush).as_bytes());
                for p in &s.points { hash_f32s(&mut key, p); }
            }
        }
        _ => {}
    }
    key
}

/// A layer's light fixtures, rebuilt only when the shape changes.
#[derive(Default)]
pub(crate) struct LightRig {
    key: u64,
    pub(crate) parts: Vec<Fixture>,
}

impl LightRig {
    /// Rebuild when the shapes, widths, look or framing changed (not when
    /// the 2D frame animates: that all arrives in the emission).
    pub(crate) fn update(&mut self, device: &wgpu::Device, spec: &Spec) {
        let key = shape_key(spec);
        if key == self.key { return; }
        let built = match &spec.body {
            super::creative3d::Body::Lines(lines) => line_fixtures(spec, lines),
            super::creative3d::Body::Paint(strokes) => paint_fixtures(spec, strokes),
            _ => return,
        };
        self.key = key;
        self.parts = built.into_iter()
            .filter(|b| !b.idx.is_empty())
            .map(|b| Fixture { mesh: GpuMesh::new(device, &b.verts, &b.idx), role: b.role, style: b.style, surface: b.surface, shape: b.shape })
            .collect();
    }
}

/// A fixture part's surface and, with the 2D frame bound, its light.
/// `boost` is the music's lift; `fallback` the colour when no frame is bound.
pub(crate) fn fixture_draw(f: &Fixture, spec: &Spec, boost: f32, framed: bool, fallback: Vec3) -> (Material, Option<ModelLook>) {
    let dark = Material { albedo: [0.02; 3], roughness: 0.3, metallic: 0.0, emissive: [0.0; 3], clearcoat: 1.0, fade: 0.0, finish: Finish::NONE };
    let material = match (f.role, f.surface) {
        (Role::Body, Surface::Chrome) => Look::LiquidChrome.material(fallback, 0.0),
        (Role::Body, Surface::Housing) => Material { albedo: [0.025, 0.026, 0.028], roughness: 0.32, metallic: 0.6, clearcoat: 0.4, ..dark },
        // Light: pure emission. Rough and coat-free, so no reflection
        // passes run on it (its gloss, where it has one, is shaded in).
        _ => Material { albedo: [0.0; 3], roughness: 1.0, clearcoat: 0.0, ..dark },
    };
    let gain = match f.role {
        // A 2D line shown flat: the frame's own brightness, untouched.
        Role::Light { gain } if f.style == Style::Flat => gain,
        Role::Light { gain } => gain * spec.glow * boost,
        // Metal round the light catches its colour toward its silhouette.
        Role::Body => 0.45 * spec.glow * boost,
    };
    if !framed {
        // No 2D frame bound (a core without the source): its own colour, all lit.
        let mut m = material;
        m.emissive = fallback.map(|c| c * gain * if f.role == Role::Body { 0.1 } else { 1.0 });
        return (m, None);
    }
    // p: gain, the lit level below which it is not drawn (fixtures stay
    // when the layer asks for them), mip, body (< 0) or light.
    let threshold = if spec.fixtures && f.role == Role::Body { -1.0 } else if f.style == Style::Flat { 0.003 } else { 0.05 };
    let body = if f.role == Role::Body { -1.0 } else { 1.0 };
    // look3: style, animation rate, style setting, how much of the wide glow's hue it takes.
    let rate = match &spec.body {
        super::creative3d::Body::Paint(strokes) => strokes.first().map_or(1.0, |s| s.speed),
        _ => 1.0,
    };
    let hue = if matches!(spec.body, super::creative3d::Body::Paint(_)) { 0.92 } else { 0.35 };
    // rim: the surface (width, height, centre height), where a flat part samples per pixel.
    let mip = if f.style == Style::Flat { 0.0 } else { 1.0 };
    (material, Some(ModelLook { mode: MODE_LIGHT, p: [gain, threshold, mip, body], rim: [spec.aspect * SURFACE_H, SURFACE_H, SURFACE_Y, 0.0], aux: [f.style as u32 as f32, rate, f.shape, hue] }))
}

/// The halo and wall's look: the frame's blurred light in the air round
/// every line (and across the lacquer, with a wall). rim: first mip, mip
/// step, how far the widest glow reaches (haze).
pub(crate) fn spill_look(spec: &Spec, gain: f32) -> ModelLook {
    ModelLook { mode: MODE_SPILL, p: [spec.aspect * SURFACE_H, SURFACE_H, SURFACE_Y, gain], rim: [2.0, 1.6, spec.haze, 0.0], aux: [0.0; 4] }
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::super::creative3d::Body;

    fn spec(v: serde_json::Value) -> Spec {
        Spec::parse(&v)
    }

    fn uv_of(v: &Vertex) -> [f32; 2] {
        let f = |h: u32| {
            let (e, m) = ((h >> 10) & 0x1f, h & 0x3ff);
            if e == 0 { 0.0 } else { (1.0 + m as f32 / 1024.0) * 2f32.powi(e as i32 - 15) }
        };
        [f(v.uv & 0xffff), f(v.uv >> 16)]
    }

    fn along(v: &Vertex) -> f32 {
        (v.color & 0xffff) as f32 / 65535.0 * ALONG_RANGE
    }

    const LOOKS: [&str; 10] = ["neon-glass", "laser", "liquid-chrome", "plasma", "fibre-optic", "led-tape", "molten-core", "electric-arc", "hologram", "volumetric"];

    #[test]
    fn every_look_stays_on_its_line_and_carries_its_place_along_it() {
        for m in LOOKS {
            let s = spec(serde_json::json!({ "mode": "lines", "aspect": 1.0, "material": m, "lines": [{ "p": [0.1, 0.5, 0.9, 0.5], "w": 0.02 }] }));
            let Body::Lines(lines) = &s.body else { unreachable!() };
            let parts = line_fixtures(&s, lines);
            assert!(parts.iter().any(|p| !p.verts.is_empty()), "{m}: nothing built");
            for p in &parts {
                for v in &p.verts {
                    let uv = uv_of(v);
                    assert!((uv[1] - 0.5).abs() < 2e-3, "{m}: {uv:?}");
                    assert!(uv[0] > 0.095 && uv[0] < 0.905, "{m}: {uv:?}");
                    // In front of the wall, within a few widths of the line.
                    assert!(v.position[2] >= -1e-4, "{m}: behind the wall");
                    assert!((v.position[1] - SURFACE_Y).abs() <= 0.25, "{m}: off its line {}", v.position[1]);
                    // Its distance along matches where it is.
                    let expect = (v.position[0] + 0.8).clamp(0.0, 1.6);
                    assert!((along(v) - expect).abs() < 0.12, "{m}: along {} at x {}", along(v), v.position[0]);
                }
            }
        }
    }

    #[test]
    fn one_layer_mixes_3d_looks_and_2d_lines() {
        let s = spec(serde_json::json!({ "mode": "lines", "aspect": 1.0, "lines": [
            { "p": [0.1, 0.3, 0.9, 0.3], "w": 0.01, "look": "plasma" },
            { "p": [0.1, 0.5, 0.9, 0.5], "w": 0.01, "look": "flat", "hw": 0.02 },
            { "p": [0.1, 0.7, 0.9, 0.7], "w": 0.01, "look": "led-tape" },
        ] }));
        let Body::Lines(lines) = &s.body else { unreachable!() };
        let parts = line_fixtures(&s, lines);
        let rows = |style: Style| -> Vec<f32> { parts.iter().filter(|p| p.style == style).flat_map(|p| p.verts.iter().map(|v| uv_of(v)[1])).collect() };
        assert!(rows(Style::Plasma).iter().all(|y| (y - 0.3).abs() < 0.01) && !rows(Style::Plasma).is_empty());
        assert!(rows(Style::Led).iter().all(|y| (y - 0.7).abs() < 0.01) && !rows(Style::Led).is_empty());
        // The 2D line: a flat strip on the wall over its footprint, nothing else.
        let flat: Vec<&Vertex> = parts.iter().filter(|p| p.style == Style::Flat).flat_map(|p| p.verts.iter()).collect();
        assert!(!flat.is_empty());
        assert!(flat.iter().all(|v| (uv_of(v)[1] - 0.5).abs() < 0.01 && v.position[2] < 0.002));
        // Particles shed only from 3D lines.
        assert_eq!(line_fixtures_paths(&s).len(), 2);
    }

    #[test]
    fn ten_distinct_looks() {
        let mut seen = std::collections::HashSet::new();
        for m in LOOKS { seen.insert(format!("{:?}", LineLook::parse(m))); }
        assert_eq!(seen.len(), 10);
    }

    #[test]
    fn every_stroke_keeps_its_own_place_in_the_frame() {
        let s = spec(serde_json::json!({ "mode": "paint", "aspect": 1.0, "strokes": [
            { "p": [0.2, 0.3, 1, 0, 0, 0.8, 0.3, 1, 0, 0], "w": 0.05, "c": [1, 0, 0], "b": "neon" },
            { "p": [0.2, 0.7, 1, 0, 0, 0.8, 0.7, 1, 0, 0], "w": 0.05, "c": [0, 0, 1], "b": "neon" },
        ] }));
        let Body::Paint(strokes) = &s.body else { unreachable!() };
        let parts = paint_fixtures(&s, strokes);
        let rows: Vec<f32> = parts[0].verts.iter().map(|v| uv_of(v)[1]).collect();
        assert!(rows.iter().any(|y| (y - 0.3).abs() < 0.01) && rows.iter().any(|y| (y - 0.7).abs() < 0.01));
        assert!(rows.iter().all(|y| (y - 0.3).abs() < 0.01 || (y - 0.7).abs() < 0.01));
    }

    #[test]
    fn every_brush_builds_a_light() {
        for b in ["glow", "neon", "flame", "electric", "ribbon", "particle", "smoke", "laser", "calligraphy", "spray", "paintbrush", "marker", "watercolor",
                  "spiral", "firefly", "sap-flow", "water", "sparkle", "plasma", "galaxy", "lightning", "vortex", "nebula", "kaleido", "ink", "crystal", "aurora", "bubbles", "orbit", "helix"] {
            let s = spec(serde_json::json!({ "mode": "paint", "aspect": 1.0, "strokes": [{ "p": [0.2, 0.5, 0.8, 0.0, 0.2, 0.8, 0.52, 0.8, 0.0, 0.2], "w": 0.05, "b": b }] }));
            let Body::Paint(strokes) = &s.body else { unreachable!() };
            let parts = paint_fixtures(&s, strokes);
            assert!(parts.iter().any(|p| matches!(p.role, Role::Light { .. }) && !p.idx.is_empty()), "{b}");
        }
    }

    #[test]
    fn stroke_width_follows_pressure() {
        let r = |pressure: f32| {
            let s = spec(serde_json::json!({ "mode": "paint", "aspect": 1.0, "strokes": [{ "p": [0.2, 0.5, pressure, 0.0, 0.0, 0.8, 0.5, pressure, 0.0, 0.0], "w": 0.05 }] }));
            let Body::Paint(st) = &s.body else { unreachable!() };
            let path = stroke_samples(&st[0], &s);
            path[path.len() / 2].r
        };
        assert!(r(1.0) > 1.5 * r(0.1));
    }

    #[test]
    fn the_rig_rebuilds_only_when_the_shape_changes() {
        // The key ignores everything the 2D frame animates.
        let a = spec(serde_json::json!({ "mode": "lines", "lines": [{ "p": [0.1, 0.5, 0.9, 0.5], "w": 0.02, "from": 0.0, "to": 0.3, "o": 0.2 }] }));
        let b = spec(serde_json::json!({ "mode": "lines", "lines": [{ "p": [0.1, 0.5, 0.9, 0.5], "w": 0.02, "from": 0.4, "to": 1.0, "o": 1.0 }] }));
        assert_eq!(shape_key(&a), shape_key(&b));
        let c = spec(serde_json::json!({ "mode": "lines", "material": "plasma", "lines": [{ "p": [0.1, 0.5, 0.9, 0.5], "w": 0.02 }] }));
        assert_ne!(shape_key(&a), shape_key(&c));
    }
}
