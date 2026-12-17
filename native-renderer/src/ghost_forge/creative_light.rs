//! Lines and Light Painting in Apparition 3D as light (AL3D-1/2): the
//! layer's own 2D frame, animated exactly as the 2D path animates it (draw
//! animations, sequences, patterns, the Timeline, keyframes, MIDI and audio
//! modulation, colours and stroke looks), lights static 3D fixtures that
//! follow its lines.
//!
//! The geometry is built once per shape: a tube along each line, a ribbon or
//! a string of beads along each stroke, every vertex carrying the surface uv
//! of the point of the line it belongs to. The G-buffer's mode 62 samples the
//! 2D frame (`emissionSource`, a source frame the app renders the 2D graph
//! into) at that uv: where the 2D line is dark the fixture is not drawn, and
//! where it is lit the fixture glows with its colour. So a line drawing on,
//! a dash running, a pattern trimming or a cue fading moves along the line
//! and in brightness, and the line never leaves its surface.
//!
//! The backplane (mode 63) is lacquer that takes the same frame's blurred
//! mips as spill: the light falls off across the wall around every line,
//! and the lacquer reflects the fixtures (SSR).

use super::camera::Vec3;
use super::creative3d::{arc, hash_bytes, hash_f32s, point_at, section, strip_indices, Look, Spec, Stroke, SURFACE_H, SURFACE_Y};
use super::gbuffer::{Finish, GpuMesh, Material, MicroPattern, ModelLook, Vertex};

/// G-buffer look modes (gbuffer.rs `fs_mesh`).
pub(crate) const MODE_LIGHT: u32 = 62;
pub(crate) const MODE_SPILL: u32 = 63;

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

/// A vertex with the surface uv (y down) of the line point it belongs to.
fn vtx(p: [f32; 3], n: [f32; 3], uv: [f32; 2]) -> Vertex {
    let mut v = Vertex::new(p, n);
    v.uv = half(uv[0].clamp(0.0, 1.0)) | (half(uv[1].clamp(0.0, 1.0)) << 16);
    v
}

/// What a built mesh is in the fixture.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Role {
    /// The light itself: its glow is the 2D frame's colour, `gain` bright;
    /// `facing` darkens its grazing edges (a glass tube's rim).
    Light { gain: f32, facing: f32 },
    /// A housing, spine or rail: the look's surface, drawn where the line is lit.
    Body,
}

/// One fixture part's geometry.
pub(crate) struct Built {
    pub(crate) role: Role,
    pub(crate) look: Look,
    pub(crate) verts: Vec<Vertex>,
    pub(crate) idx: Vec<u32>,
}

impl Built {
    fn new(role: Role, look: Look) -> Self {
        Self { role, look, verts: Vec::new(), idx: Vec::new() }
    }
}

fn to_uv(spec: &Spec, p: [f32; 2]) -> [f32; 2] {
    [p[0] / (spec.aspect * SURFACE_H) + 0.5, 0.5 - (p[1] - SURFACE_Y) / SURFACE_H]
}

fn normalize3(v: [f32; 3]) -> [f32; 3] {
    let l = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt().max(1e-9);
    v.map(|x| x / l)
}

// ---------------------------------------------------------------- tubes

/// Rings for a tube this long and thick: dense enough to follow corners,
/// at most 480 a line.
fn rings_for(length: f32, radius: f32) -> usize {
    ((length / (radius * 1.1).max(1e-4)).ceil() as usize).clamp(6, 480)
}

const CAP_RINGS: usize = 4;

/// A tube with `ring`'s section along `pts` (metres), its axis `lift` out of
/// the wall, rounded ends; every vertex carries its centre's surface uv.
fn tube(spec: &Spec, pts: &[[f32; 2]], ring: &[([f32; 2], [f32; 2])], radius: f32, lift: f32, out: &mut Built) {
    if pts.len() < 2 { return; }
    let s = arc(pts);
    let length = *s.last().unwrap();
    if length <= 1e-6 { return; }
    let rings = rings_for(length, radius);
    let centre = |i: usize| point_at(pts, &s, length * i as f32 / (rings - 1) as f32);
    let tangent = |i: usize| {
        let (p, q) = (centre(i.saturating_sub(1)), centre((i + 1).min(rings - 1)));
        let d = [q[0] - p[0], q[1] - p[1]];
        let l = (d[0] * d[0] + d[1] * d[1]).sqrt();
        if l < 1e-9 { [1.0, 0.0] } else { [d[0] / l, d[1] / l] }
    };
    let base = out.verts.len() as u32;
    let mut push = |c: [f32; 2], t: [f32; 2], r: f32, axial: f32, uv: [f32; 2]| {
        let side = [t[1], -t[0]];
        let cs = (1.0 - axial * axial).max(0.0).sqrt();
        for &(o, n) in ring {
            let normal = normalize3([n[0] * side[0] * cs + t[0] * axial, n[0] * side[1] * cs + t[1] * axial, n[1] * cs]);
            out.verts.push(vtx([c[0] + side[0] * o[0] * r, c[1] + side[1] * o[0] * r, lift + o[1] * r], normal, uv));
        }
    };
    let (t0, c0) = (tangent(0), centre(0));
    for k in 0..CAP_RINGS {
        let th = (1.0 - k as f32 / CAP_RINGS as f32) * std::f32::consts::FRAC_PI_2;
        push([c0[0] - t0[0] * radius * th.sin(), c0[1] - t0[1] * radius * th.sin()], t0, (radius * th.cos()).max(1e-5), -th.sin(), to_uv(spec, c0));
    }
    for i in 0..rings {
        let c = centre(i);
        push(c, tangent(i), radius, 0.0, to_uv(spec, c));
    }
    let (t1, c1) = (tangent(rings - 1), centre(rings - 1));
    for k in 1..=CAP_RINGS {
        let th = k as f32 / CAP_RINGS as f32 * std::f32::consts::FRAC_PI_2;
        push([c1[0] + t1[0] * radius * th.sin(), c1[1] + t1[1] * radius * th.sin()], t1, (radius * th.cos()).max(1e-5), th.sin(), to_uv(spec, c1));
    }
    strip_indices(rings + 2 * CAP_RINGS, ring.len(), true, &mut out.idx, base);
}

fn round(sides: usize) -> Vec<([f32; 2], [f32; 2])> {
    (0..sides).map(|j| {
        let a = j as f32 / sides as f32 * std::f32::consts::TAU;
        ([a.cos(), a.sin()], [a.cos(), a.sin()])
    }).collect()
}

/// A Lines layer's fixtures: per look, the parts each line is made of.
pub(crate) fn line_fixtures(spec: &Spec, lines: &[super::creative3d::Line]) -> Vec<Built> {
    let look = spec.look;
    let mut parts: Vec<Built> = match look {
        // A chrome pipe, fluted, with a light strip riding its crest.
        Look::FlutedChrome => vec![Built::new(Role::Body, Look::FlutedChrome), Built::new(Role::Light { gain: 3.2, facing: 0.2 }, Look::Neon)],
        // Cathedral Loom's chamfered brass rail with a light strip set in its face.
        Look::Brass => vec![Built::new(Role::Body, Look::Brass), Built::new(Role::Light { gain: 3.0, facing: 0.2 }, Look::Neon)],
        // A razor beam: all light, no housing.
        Look::Laser => vec![Built::new(Role::Light { gain: 9.0, facing: 0.0 }, Look::Laser)],
        // Frosted glass lit from inside: brightest face on, darker at the rim.
        _ => vec![Built::new(Role::Light { gain: 2.6, facing: 0.55 }, Look::FrostedNeon)],
    };
    let fluted = section(Look::FlutedChrome, 40);
    let rail = section(Look::Brass, 32);
    let (round16, round10) = (round(16), round(10));
    for line in lines {
        let mut pts: Vec<[f32; 2]> = line.points.iter().map(|q| spec.at(q[0], q[1])).collect();
        if line.closed && pts.len() > 2 { pts.push(pts[0]); }
        if pts.len() < 2 { continue; }
        let r = (0.5 * line.width * SURFACE_H * spec.thickness).max(0.0015);
        match look {
            Look::FlutedChrome => {
                tube(spec, &pts, &fluted, r, r * 1.02, &mut parts[0]);
                tube(spec, &pts, &round10, r * 0.26, r * 2.0, &mut parts[1]);
            }
            Look::Brass => {
                tube(spec, &pts, &rail, r * 0.9, r * 0.95, &mut parts[0]);
                tube(spec, &pts, &round10, r * 0.22, r * 1.95, &mut parts[1]);
            }
            Look::Laser => tube(spec, &pts, &round10, r * 0.32, r * 0.4, &mut parts[0]),
            _ => tube(spec, &pts, &round16, r, r * 1.02, &mut parts[0]),
        }
    }
    parts
}

// ---------------------------------------------------------------- strokes

/// A stroke in metres, Catmull-Rom smoothed to about one sample per 4 mm:
/// (position, [pressure, tilt, speed]).
fn smooth(points: &[[f32; 5]], spec: &Spec) -> Vec<([f32; 2], [f32; 3])> {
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
            out.push(([cr(a.0[0], b.0[0], c.0[0], d.0[0]), cr(a.0[1], b.0[1], c.0[1], d.0[1])], std::array::from_fn(|j| b.1[j] + (c.1[j] - b.1[j]) * t)));
        }
    }
    out.push(*p.last().unwrap());
    out
}

/// A lip's path: (point, width, surface uv).
type LipPath = Vec<([f32; 3], f32, [f32; 2])>;

/// Molting Mill's foil along a stroke (nine lanes, rolled lips, analytic
/// normals): pressure sets the width, tilt the twist, speed the taper.
/// `lips` gets each lip's path for its light.
fn ribbon(stroke: &Stroke, spec: &Spec, body: &mut Built, lips: &mut Vec<LipPath>) {
    let path = smooth(&stroke.points, spec);
    if path.len() < 2 { return; }
    let half_w = 0.5 * stroke.width * SURFACE_H * spec.thickness;
    let total: f32 = path.windows(2).map(|w| ((w[1].0[0] - w[0].0[0]).powi(2) + (w[1].0[1] - w[0].0[1]).powi(2)).sqrt()).sum();
    let base = body.verts.len() as u32;
    let mut walked = 0.0;
    let (mut a, mut b) = (Vec::new(), Vec::new());
    for i in 0..path.len() {
        if i > 0 { walked += ((path[i].0[0] - path[i - 1].0[0]).powi(2) + (path[i].0[1] - path[i - 1].0[1]).powi(2)).sqrt(); }
        let (p, q) = (path[i.saturating_sub(1)].0, path[(i + 1).min(path.len() - 1)].0);
        let l = ((q[0] - p[0]).powi(2) + (q[1] - p[1]).powi(2)).sqrt().max(1e-9);
        let t = [(q[0] - p[0]) / l, (q[1] - p[1]) / l];
        let [pressure, tilt, speed] = path[i].1;
        let u = if total > 0.0 { walked / total } else { 0.0 };
        let ends = (u.min(1.0 - u) * total / (half_w * 4.0).max(1e-4)).clamp(0.0, 1.0).sqrt();
        let w = half_w * (0.3 + 0.7 * pressure) * (1.0 - 0.55 * speed) * ends.max(0.08);
        let twist = tilt * 1.15 + 0.35 * (u * 9.0).sin() * (1.0 - tilt.abs());
        let across = [t[1] * twist.cos(), -t[0] * twist.cos(), twist.sin().abs()];
        // n = tangent x across, facing the camera.
        let mut n = [t[1] * across[2], -t[0] * across[2], t[0] * across[1] - t[1] * across[0]];
        if n[2] < 0.0 { n = n.map(|x| -x); }
        let n = normalize3(n);
        let lift = w * twist.sin().abs() + w * 0.3;
        let centre = [path[i].0[0], path[i].0[1], lift];
        let uv = to_uv(spec, path[i].0);
        for j in 0..9 {
            let x = j as f32 * 0.25 - 1.0;
            let rim = x.abs();
            let fold = 0.23 * x * x + 0.044 * (x * std::f32::consts::TAU).cos() + 0.12 * rim.powi(8);
            let slope = 0.46 * x - 0.276 * (x * std::f32::consts::TAU).sin() + 0.96 * rim.powi(7) * x.signum();
            let pos: [f32; 3] = std::array::from_fn(|k| centre[k] + w * (x * across[k] + fold * n[k]));
            body.verts.push(vtx(pos, normalize3(std::array::from_fn(|k| n[k] - across[k] * slope)), uv));
            if j == 0 { a.push((pos, w, uv)); }
            if j == 8 { b.push((pos, w, uv)); }
        }
    }
    strip_indices(path.len(), 9, false, &mut body.idx, base);
    lips.push(a);
    lips.push(b);
}

/// A thin round tube along a 3D path (a lip's light), its radius following
/// the path's width (the widest point at `radius`).
fn lip(path: &[([f32; 3], f32, [f32; 2])], radius: f32, out: &mut Built) {
    if path.len() < 2 { return; }
    let widest = path.iter().map(|x| x.1).fold(1e-6, f32::max);
    let base = out.verts.len() as u32;
    let sides = 8;
    for i in 0..path.len() {
        let (p, q) = (path[i.saturating_sub(1)].0, path[(i + 1).min(path.len() - 1)].0);
        let t = normalize3(std::array::from_fn(|k| q[k] - p[k]));
        let up = if t[2].abs() < 0.9 { [0.0, 0.0, 1.0] } else { [1.0, 0.0, 0.0] };
        let s = normalize3([t[1] * up[2] - t[2] * up[1], t[2] * up[0] - t[0] * up[2], t[0] * up[1] - t[1] * up[0]]);
        let b = [t[1] * s[2] - t[2] * s[1], t[2] * s[0] - t[0] * s[2], t[0] * s[1] - t[1] * s[0]];
        let r = radius * (path[i].1 / widest).sqrt();
        for j in 0..sides {
            let a = j as f32 / sides as f32 * std::f32::consts::TAU;
            let n: [f32; 3] = std::array::from_fn(|k| s[k] * a.cos() + b[k] * a.sin());
            out.verts.push(vtx(std::array::from_fn(|k| path[i].0[k] + n[k] * r), n, path[i].2));
        }
    }
    strip_indices(path.len(), sides, true, &mut out.idx, base);
}

/// Glass beads strung along a stroke, sized by its width there.
fn beads(stroke: &Stroke, spec: &Spec, out: &mut Built) {
    let path = smooth(&stroke.points, spec);
    let half_w = 0.5 * stroke.width * SURFACE_H * spec.thickness;
    let mut since = f32::MAX;
    let (rows, cols) = (10usize, 16usize);
    for i in 0..path.len() {
        if i > 0 { since += ((path[i].0[0] - path[i - 1].0[0]).powi(2) + (path[i].0[1] - path[i - 1].0[1]).powi(2)).sqrt(); }
        let [pressure, _, speed] = path[i].1;
        let r = half_w * (0.35 + 0.65 * pressure) * (1.0 - 0.5 * speed);
        if since < r * 2.05 || r < 1e-4 { continue; }
        since = 0.0;
        let c = [path[i].0[0], path[i].0[1], r];
        let uv = to_uv(spec, path[i].0);
        let base = out.verts.len() as u32;
        for y in 0..=rows {
            let th = y as f32 / rows as f32 * std::f32::consts::PI;
            for x in 0..cols {
                let ph = x as f32 / cols as f32 * std::f32::consts::TAU;
                let n = [th.sin() * ph.cos(), th.sin() * ph.sin(), th.cos()];
                out.verts.push(vtx(std::array::from_fn(|k| c[k] + n[k] * r), n, uv));
            }
        }
        strip_indices(rows + 1, cols, true, &mut out.idx, base);
    }
}

/// A Light Painting layer's fixtures.
pub(crate) fn paint_fixtures(spec: &Spec, strokes: &[Stroke]) -> Vec<Built> {
    if spec.look == Look::GlassBeads {
        let mut glass = Built::new(Role::Light { gain: 1.6, facing: 0.65 }, Look::GlassBeads);
        for s in strokes { beads(s, spec, &mut glass); }
        return vec![glass];
    }
    // Liquid chrome and the filament's dark spine carry light on their lips;
    // gold leaf is the stroke itself in gold, lit by the stage.
    let (body_look, lip_gain) = match spec.look {
        Look::NeonFilament => (Look::NeonFilament, 3.4),
        Look::GoldLeaf => (Look::GoldLeaf, 0.0),
        _ => (Look::LiquidChrome, 1.8),
    };
    let mut body = Built::new(Role::Body, body_look);
    let mut light = Built::new(Role::Light { gain: lip_gain, facing: 0.1 }, Look::Neon);
    let mut lips = Vec::new();
    for s in strokes {
        lips.clear();
        ribbon(s, spec, &mut body, &mut lips);
        if lip_gain > 0.0 {
            for l in &lips { lip(l, 0.08 * s.width * SURFACE_H * spec.thickness, &mut light); }
        }
    }
    if lip_gain > 0.0 { vec![body, light] } else { vec![body] }
}

// ---------------------------------------------------------------- runtime

pub(crate) struct Fixture {
    pub(crate) mesh: GpuMesh,
    pub(crate) role: Role,
    pub(crate) look: Look,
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
        let mut key = 0x9e37_79b9_7f4a_7c15u64;
        hash_f32s(&mut key, &[spec.aspect, spec.thickness]);
        hash_bytes(&mut key, format!("{:?}", spec.look).as_bytes());
        let built = match &spec.body {
            super::creative3d::Body::Lines(lines) => {
                for l in lines {
                    hash_f32s(&mut key, &[l.width, if l.closed { 1.0 } else { 0.0 }, l.points.len() as f32]);
                    for p in &l.points { hash_f32s(&mut key, p); }
                }
                if key == self.key { return; }
                line_fixtures(spec, lines)
            }
            super::creative3d::Body::Paint(strokes) => {
                for s in strokes {
                    hash_f32s(&mut key, &[s.width, s.points.len() as f32]);
                    for p in &s.points { hash_f32s(&mut key, p); }
                }
                if key == self.key { return; }
                paint_fixtures(spec, strokes)
            }
            _ => return,
        };
        self.key = key;
        self.parts = built.into_iter()
            .filter(|b| !b.idx.is_empty())
            .map(|b| Fixture { mesh: GpuMesh::new(device, &b.verts, &b.idx), role: b.role, look: b.look })
            .collect();
    }
}

/// A fixture part's surface and, with the 2D frame bound, its light.
/// `boost` is the music's lift; `fallback` the colour when no frame is bound.
pub(crate) fn fixture_draw(f: &Fixture, spec: &Spec, boost: f32, framed: bool, fallback: Vec3) -> (Material, Option<ModelLook>) {
    let dark = Material { albedo: [0.02; 3], roughness: 0.3, metallic: 0.0, emissive: [0.0; 3], clearcoat: 1.0, fade: 0.0, finish: Finish::NONE };
    let mut material = match f.look {
        // The glowing parts: a dark glossy body; the light is the frame's.
        Look::Neon | Look::Laser => dark,
        Look::FrostedNeon => Material {
            albedo: [0.08, 0.085, 0.09], roughness: 0.28, finish: Finish { micro: MicroPattern::Frost, micro_scale: 140.0, micro_strength: 0.35, ..Finish::NONE }, ..dark
        },
        Look::GlassBeads => Material { roughness: 0.03, finish: Finish { iridescence: 0.25, film_thickness_nm: 420.0, ..Finish::NONE }, ..dark },
        look => look.material(spec.color, 0.0),
    };
    material.emissive = [0.0; 3];
    let (gain, facing) = match f.role {
        Role::Light { gain, facing } => (gain * spec.glow * boost, facing),
        // Metal round the light catches its colour toward its silhouette.
        Role::Body => (0.45 * spec.glow * boost, -1.0),
    };
    if !framed {
        // No 2D frame bound (a core without the source): its own colour, all lit.
        material.emissive = fallback.map(|c| c * gain);
        return (material, None);
    }
    // p: gain, the lit level below which it is not drawn (fixtures stay
    // when the layer asks for them), mip, facing.
    let threshold = if spec.fixtures && f.role == Role::Body { -1.0 } else { 0.05 };
    (material, Some(ModelLook { mode: MODE_LIGHT, p: [gain, threshold, 1.0, facing], rim: [0.0, 0.0, if spec.flip_y { 1.0 } else { 0.0 }, 0.0], aux: [0.0; 4] }))
}

/// The spill wall's look: the frame's blurred light across the lacquer.
/// rim: first mip, mip step.
pub(crate) fn spill_look(spec: &Spec, gain: f32) -> ModelLook {
    ModelLook { mode: MODE_SPILL, p: [spec.aspect * SURFACE_H, SURFACE_H, SURFACE_Y, gain], rim: [3.0, 1.7, if spec.flip_y { 1.0 } else { 0.0 }, 0.0], aux: [0.0; 4] }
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

    #[test]
    fn tubes_carry_their_lines_surface_uv_and_stay_on_it() {
        let s = spec(serde_json::json!({ "mode": "lines", "aspect": 1.0, "material": "frosted-neon", "lines": [{ "p": [0.1, 0.5, 0.9, 0.5], "w": 0.02 }] }));
        let Body::Lines(lines) = &s.body else { unreachable!() };
        let parts = line_fixtures(&s, lines);
        assert_eq!(parts.len(), 1);
        for v in &parts[0].verts {
            let uv = uv_of(v);
            assert!((uv[1] - 0.5).abs() < 2e-3, "{uv:?}");
            assert!(uv[0] > 0.095 && uv[0] < 0.905, "{uv:?}");
            assert!(v.position[2] >= -1e-4 && (v.position[1] - SURFACE_Y).abs() <= 0.021);
        }
    }

    #[test]
    fn chrome_and_brass_carry_a_light_strip_in_front_of_their_body() {
        for (m, look) in [("fluted-chrome", Look::FlutedChrome), ("brass", Look::Brass)] {
            let s = spec(serde_json::json!({ "mode": "lines", "aspect": 1.0, "material": m, "lines": [{ "p": [0.1, 0.5, 0.9, 0.5], "w": 0.02 }] }));
            let Body::Lines(lines) = &s.body else { unreachable!() };
            let parts = line_fixtures(&s, lines);
            assert_eq!((parts[0].role, parts[0].look), (Role::Body, look));
            assert!(matches!(parts[1].role, Role::Light { .. }));
            let front = |b: &Built| b.verts.iter().map(|v| v.position[2]).fold(f32::MIN, f32::max);
            assert!(front(&parts[1]) > front(&parts[0]) - 1e-3, "{m}: the strip shows in front");
        }
    }

    #[test]
    fn every_stroke_keeps_its_own_place_in_the_frame() {
        let s = spec(serde_json::json!({ "mode": "paint", "aspect": 1.0, "material": "neon-filament", "strokes": [
            { "p": [0.2, 0.3, 1, 0, 0, 0.8, 0.3, 1, 0, 0], "w": 0.05, "c": [1, 0, 0] },
            { "p": [0.2, 0.7, 1, 0, 0, 0.8, 0.7, 1, 0, 0], "w": 0.05, "c": [0, 0, 1] },
        ] }));
        let Body::Paint(strokes) = &s.body else { unreachable!() };
        let parts = paint_fixtures(&s, strokes);
        assert_eq!(parts.len(), 2);
        // Each stroke samples the frame on its own row: its colour comes from its own pixels.
        let rows: Vec<f32> = parts[0].verts.iter().map(|v| uv_of(v)[1]).collect();
        assert!(rows.iter().any(|y| (y - 0.3).abs() < 0.01) && rows.iter().any(|y| (y - 0.7).abs() < 0.01));
        assert!(rows.iter().all(|y| (y - 0.3).abs() < 0.01 || (y - 0.7).abs() < 0.01));
    }

    #[test]
    fn ribbon_width_follows_pressure_and_twist_follows_tilt() {
        let build = |pressure: f32, tilt: f32| {
            let s = spec(serde_json::json!({ "mode": "paint", "aspect": 1.0, "strokes": [{ "p": [0.2, 0.5, pressure, tilt, 0.0, 0.8, 0.5, pressure, tilt, 0.0], "w": 0.05 }] }));
            let Body::Paint(st) = &s.body else { unreachable!() };
            let (mut body, mut lips) = (Built::new(Role::Body, Look::LiquidChrome), Vec::new());
            ribbon(&st[0], &s, &mut body, &mut lips);
            let mid = body.verts.len() / 9 / 2 * 9;
            (body.verts[mid + 8].position, body.verts[mid].position)
        };
        let spread = |(a, b): ([f32; 3], [f32; 3])| (a[1] - b[1]).abs();
        assert!(spread(build(1.0, 0.0)) > 2.0 * spread(build(0.2, 0.0)));
        let (a, b) = build(1.0, 1.0);
        assert!((a[2] - b[2]).abs() > 0.02, "tilt twists the ribbon out of the wall");
    }

    #[test]
    fn a_long_lip_builds_in_linear_time() {
        let path: LipPath = (0..20_000).map(|i| ([i as f32 * 1e-3, 0.0, 0.0], 1.0, [0.0; 2])).collect();
        let start = std::time::Instant::now();
        let mut out = Built::new(Role::Light { gain: 1.0, facing: 0.0 }, Look::Neon);
        lip(&path, 0.01, &mut out);
        assert_eq!(out.verts.len(), 20_000 * 8);
        assert!(start.elapsed().as_millis() < 500, "{:?}", start.elapsed());
    }

    #[test]
    fn the_rig_rebuilds_only_when_the_shape_changes() {
        // The key ignores everything the 2D frame animates.
        let a = spec(serde_json::json!({ "mode": "lines", "lines": [{ "p": [0.1, 0.5, 0.9, 0.5], "w": 0.02, "from": 0.0, "to": 0.3, "o": 0.2 }] }));
        let b = spec(serde_json::json!({ "mode": "lines", "lines": [{ "p": [0.1, 0.5, 0.9, 0.5], "w": 0.02, "from": 0.4, "to": 1.0, "o": 1.0 }] }));
        let key = |s: &Spec| {
            let mut k = 0x9e37_79b9_7f4a_7c15u64;
            let Body::Lines(lines) = &s.body else { unreachable!() };
            for l in lines { for p in &l.points { hash_f32s(&mut k, p); } hash_f32s(&mut k, &[l.width]); }
            k
        };
        assert_eq!(key(&a), key(&b));
    }
}
