//! Modelled ink props: the walking figure, umbrellas, droids and hover cars.
//! Meshes come from `scripts/ink-models/build_ink_models.py`. Each one is
//! posed per frame (two-bone skinning), sorted back to front and printed as
//! flat facets with crease and silhouette lines in the plate's inks.
use super::*;
use std::sync::OnceLock;

pub(super) type V = [f32; 3];
pub(super) fn add(a: V, b: V) -> V {
    std::array::from_fn(|i| a[i] + b[i])
}
pub(super) fn sub(a: V, b: V) -> V {
    std::array::from_fn(|i| a[i] - b[i])
}
pub(super) fn mul(a: V, f: f32) -> V {
    a.map(|v| v * f)
}
pub(super) fn dot(a: V, b: V) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
pub(super) fn cross(a: V, b: V) -> V {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
pub(super) fn unit(a: V) -> V {
    mul(a, 1. / dot(a, a).max(1e-12).sqrt())
}
pub(super) fn blend(a: V, b: V, q: f32) -> V {
    add(a, mul(sub(b, a), q))
}

/// A 3x3 linear map (columns) and an offset.
#[derive(Clone, Copy, Debug)]
pub(super) struct Aff {
    pub m: [V; 3],
    pub t: V,
}
impl Aff {
    pub const ID: Aff = Aff {
        m: [[1., 0., 0.], [0., 1., 0.], [0., 0., 1.]],
        t: [0.; 3],
    };
    pub fn apply(&self, p: V) -> V {
        add(
            add(add(mul(self.m[0], p[0]), mul(self.m[1], p[1])), mul(self.m[2], p[2])),
            self.t,
        )
    }
    fn rotate(&self, p: V) -> V {
        add(add(mul(self.m[0], p[0]), mul(self.m[1], p[1])), mul(self.m[2], p[2]))
    }
    pub fn then(&self, outer: &Aff) -> Aff {
        Aff {
            m: self.m.map(|c| outer.rotate(c)),
            t: outer.apply(self.t),
        }
    }
    /// Rotation by `angle` about `axis` through `pivot`.
    pub fn turn(axis: V, angle: f32, pivot: V) -> Aff {
        let [x, y, z] = unit(axis);
        let (s, c) = angle.sin_cos();
        let k = 1. - c;
        let m = [
            [c + x * x * k, y * x * k + z * s, z * x * k - y * s],
            [x * y * k - z * s, c + y * y * k, z * y * k + x * s],
            [x * z * k + y * s, y * z * k - x * s, c + z * z * k],
        ];
        let r = Aff { m, t: [0.; 3] };
        Aff {
            m,
            t: sub(pivot, r.rotate(pivot)),
        }
    }
    pub fn place(scale: f32, yaw: f32, at: V) -> Aff {
        let (s, c) = yaw.sin_cos();
        Aff {
            m: [[c * scale, 0., -s * scale], [0., scale, 0.], [s * scale, 0., c * scale]],
            t: at,
        }
    }
    /// Maps the rest segment a0→b0 onto a1→b1, stretching along it and
    /// keeping `side` (roughly perpendicular) as the second axis.
    pub fn segment(a0: V, b0: V, side0: V, a1: V, b1: V, side1: V) -> Aff {
        let frame = |a: V, b: V, side: V| {
            let d = sub(b, a);
            let l = dot(d, d).sqrt().max(1e-6);
            let d = mul(d, 1. / l);
            let s = unit(sub(side, mul(d, dot(side, d))));
            (d, s, cross(d, s), l)
        };
        let (d0, s0, f0, l0) = frame(a0, b0, side0);
        let (d1, s1, f1, l1) = frame(a1, b1, side1);
        let k = l1 / l0;
        // M = F1 diag(k,1,1) F0^T, column j = sum_i F1_i * S_i * F0_i[j]
        let m = std::array::from_fn(|j| {
            add(add(mul(d1, k * d0[j]), mul(s1, s0[j])), mul(f1, f0[j]))
        });
        let r = Aff { m, t: [0.; 3] };
        Aff {
            m,
            t: sub(a1, r.rotate(a0)),
        }
    }
}

pub(super) struct Model {
    pub name: String,
    pub points: Vec<V>,
    pub weights: Vec<(u8, u8, f32)>,
    pub faces: Vec<[usize; 3]>,
    pub materials: Vec<u8>,
    pub bones: Vec<(V, V, i8)>,
    /// (a, b, left face, right face or usize::MAX, crease)
    pub edges: Vec<(usize, usize, usize, usize, bool)>,
    /// Where the head vertices start (figures only: the last block).
    pub head: usize,
    /// Per facet, for lamps: 0 front, 1 rear, 2 underneath, 3 running strip.
    pub lamp: Vec<u8>,
}
impl Model {
    pub fn skin(&self, bones: &[Aff], out: &mut Vec<V>) {
        out.clear();
        out.extend(self.points.iter().zip(&self.weights).map(|(&p, &(a, b, w))| {
            let pa = bones[a as usize].apply(p);
            if w >= 1. {
                pa
            } else {
                blend(bones[b as usize].apply(p), pa, w)
            }
        }));
    }
}

fn parse(data: &[u8]) -> Vec<Model> {
    let mut o = 4;
    let u16_at = |o: &mut usize| {
        let v = u16::from_le_bytes([data[*o], data[*o + 1]]);
        *o += 2;
        v as usize
    };
    let f32_at = |o: &mut usize| {
        let v = f32::from_le_bytes(data[*o..*o + 4].try_into().unwrap());
        *o += 4;
        v
    };
    assert_eq!(&data[..4], b"INKM");
    let count = u16_at(&mut o);
    let mut models = Vec::with_capacity(count);
    for _ in 0..count {
        let len = data[o] as usize;
        let name = String::from_utf8_lossy(&data[o + 1..o + 1 + len]).into_owned();
        o += 1 + len;
        let nv = u16_at(&mut o);
        let nf = u16_at(&mut o);
        let nb = data[o] as usize;
        o += 1;
        let mut bones = Vec::with_capacity(nb);
        for _ in 0..nb {
            let h = [f32_at(&mut o), f32_at(&mut o), f32_at(&mut o)];
            let t = [f32_at(&mut o), f32_at(&mut o), f32_at(&mut o)];
            bones.push((h, t, data[o] as i8));
            o += 1;
        }
        let mut points = Vec::with_capacity(nv);
        let mut weights = Vec::with_capacity(nv);
        for _ in 0..nv {
            points.push([f32_at(&mut o), f32_at(&mut o), f32_at(&mut o)]);
            weights.push((data[o], data[o + 1], data[o + 2] as f32 / 255.));
            o += 4;
        }
        let mut faces = Vec::with_capacity(nf);
        let mut materials = Vec::with_capacity(nf);
        for _ in 0..nf {
            faces.push([u16_at(&mut o), u16_at(&mut o), u16_at(&mut o)]);
            materials.push(data[o]);
            o += 2;
        }
        // Edges with their two faces; creases from the rest pose.
        let mut map = std::collections::HashMap::new();
        let mut edges: Vec<(usize, usize, usize, usize, bool)> = vec![];
        let normal = |f: &[usize; 3]| {
            let [a, b, c] = f.map(|i| points[i]);
            unit(cross(sub(b, a), sub(c, a)))
        };
        for (n, f) in faces.iter().enumerate() {
            for k in 0..3 {
                let (a, b) = (f[k], f[(k + 1) % 3]);
                let key = (a.min(b), a.max(b));
                match map.get(&key) {
                    Some(&e) => {
                        let edge: &mut (usize, usize, usize, usize, bool) = &mut edges[e];
                        edge.3 = n;
                    }
                    None => {
                        map.insert(key, edges.len());
                        edges.push((a, b, n, usize::MAX, true));
                    }
                }
            }
        }
        for e in &mut edges {
            if e.3 != usize::MAX {
                e.4 = dot(normal(&faces[e.2]), normal(&faces[e.3])) < 0.86
                    || materials[e.2] != materials[e.3];
            }
        }
        let head = weights
            .iter()
            .rposition(|w| !(w.0 == 3 && w.2 > 0.5))
            .map_or(0, |i| i + 1);
        let lamp = faces
            .iter()
            .map(|f| {
                let n = normal(f);
                if n[2] > 0.6 {
                    0
                } else if n[2] < -0.6 {
                    1
                } else if n[1] < -0.6 {
                    2
                } else {
                    3
                }
            })
            .collect();
        models.push(Model {
            lamp,
            name,
            points,
            weights,
            faces,
            materials,
            bones,
            edges,
            head,
        });
    }
    models
}

pub(super) fn model(name: &str) -> &'static Model {
    static MODELS: OnceLock<Vec<Model>> = OnceLock::new();
    MODELS
        .get_or_init(|| parse(include_bytes!("ink_models.bin")))
        .iter()
        .find(|m| m.name == name)
        .expect("ink model")
}

/// The figure skeleton's joints (see FIGURE_BONES in the model script).
#[derive(Clone, Copy)]
pub(super) struct Joints {
    pub pelvis: V,
    pub spine: V,
    pub chest: V,
    pub neck: V,
    pub top: V,
    pub shoulder: [V; 2],
    pub elbow: [V; 2],
    pub wrist: [V; 2],
    pub hand: [V; 2],
    pub hip: [V; 2],
    pub knee: [V; 2],
    pub ankle: [V; 2],
    pub toe: [V; 2],
    /// The body's right (+x) after twist, and the head's.
    pub side: V,
    pub head_side: V,
}
impl Joints {
    fn pairs(&self) -> [(V, V, V); 16] {
        let s = self.side;
        [
            (self.pelvis, self.spine, s),
            (self.spine, self.chest, s),
            (self.chest, self.neck, s),
            (self.neck, self.top, self.head_side),
            (self.hip[0], self.knee[0], s),
            (self.hip[1], self.knee[1], s),
            (self.knee[0], self.ankle[0], s),
            (self.knee[1], self.ankle[1], s),
            (self.ankle[0], self.toe[0], s),
            (self.ankle[1], self.toe[1], s),
            (self.shoulder[0], self.elbow[0], s),
            (self.shoulder[1], self.elbow[1], s),
            (self.elbow[0], self.wrist[0], s),
            (self.elbow[1], self.wrist[1], s),
            (self.wrist[0], self.hand[0], s),
            (self.wrist[1], self.hand[1], s),
        ]
    }
    pub fn bones(&self, m: &Model, out: &mut Vec<Aff>) {
        out.clear();
        for (i, (a, b, side)) in self.pairs().into_iter().enumerate() {
            let (a0, b0, _) = m.bones[i];
            out.push(Aff::segment(a0, b0, [1., 0., 0.], a, b, side));
        }
    }
}

pub(super) struct Gait {
    /// Cycle angle (radians), stride 0..1, arm swing 0..1.
    pub phase: f32,
    pub stride: f32,
    pub swing: f32,
    /// Arm gestures (0..1) per side, for the figure.
    pub reach: [f32; 2],
    pub twist: f32,
    pub look: f32,
    /// Hold an umbrella in the right hand (index 1).
    pub hold: bool,
}
/// A walk on the spot: feet plant and lift, hips sway, arms counter-swing.
pub(super) fn walk(g: &Gait) -> Joints {
    let p = g.phase;
    let step = g.stride;
    let bob = 0.035 * step * (p * 2.).cos();
    let sway = step * 0.042 * p.sin();
    let twist = g.twist + 0.12 * step * p.sin();
    let (ts, tc) = twist.sin_cos();
    let side = [tc, 0., -ts];
    let at = |x: f32, y: f32, z: f32| [sway + x * tc + z * ts, y + bob, z * tc - x * ts];
    let pelvis = at(0., 0.9, 0.);
    let spine = at(0., 1.13, 0.008);
    let chest = at(0., 1.33, 0.004);
    let neck = at(0., 1.475, -0.005);
    let (ls, lc) = (g.look + twist * 0.4).sin_cos();
    let top = add(neck, [0.012 * ls, 0.29, 0.017 * lc]);
    let mut j = Joints {
        pelvis,
        spine,
        chest,
        neck,
        top,
        shoulder: [[0.; 3]; 2],
        elbow: [[0.; 3]; 2],
        wrist: [[0.; 3]; 2],
        hand: [[0.; 3]; 2],
        hip: [[0.; 3]; 2],
        knee: [[0.; 3]; 2],
        ankle: [[0.; 3]; 2],
        toe: [[0.; 3]; 2],
        side,
        head_side: [lc, 0., -ls],
    };
    for (n, sign) in [(0, 1f32), (1, -1.)] {
        // Legs: the swing foot travels forward high, the stance foot plants.
        let swing = sign * step * p.sin();
        let lift = step * (sign * p.cos()).max(0.);
        let hip = [sway + sign * 0.092, 0.93 + bob, 0.04 * swing];
        let ankle = [sign * 0.1, 0.088 + 0.12 * lift, 0.34 * swing - 0.03];
        let thigh = 0.42;
        let shin = 0.425;
        // Knee from the two bone lengths, bending forward.
        let d = sub(ankle, hip);
        let l = dot(d, d).sqrt().min(thigh + shin - 0.004);
        let a = (thigh * thigh - shin * shin + l * l) / (2. * l);
        let hgt = (thigh * thigh - a * a).max(0.).sqrt();
        let dir = unit(d);
        let fwd = unit(sub([0., 0., 1.], mul(dir, dir[2])));
        let knee = add(add(hip, mul(dir, a)), mul(fwd, hgt + 0.012));
        let toe = add(ankle, [sign * 0.014, -0.066 + 0.075 * lift, 0.185 - 0.04 * lift]);
        j.hip[n] = hip;
        j.knee[n] = knee;
        j.ankle[n] = ankle;
        j.toe[n] = toe;
        // Arms: counter-swing, or a held gesture.
        let shoulder = at(sign * 0.178, 1.415, -0.01);
        let arm = -sign * step * g.swing * p.sin();
        let reach = g.reach[n];
        let (elbow, wrist, hand) = if g.hold && n == 1 {
            // Forearm raised in front of the chest, holding the shaft upright.
            let e = add(shoulder, [0.03, -0.25, 0.05]);
            let w = add(e, [0.07, 0.12, 0.15]);
            (e, w, add(w, [0.01, 0.03, 0.075]))
        } else {
            let e = add(
                shoulder,
                [sign * (0.07 + 0.14 * reach), -0.275 + 0.13 * reach, -0.03 + 0.2 * arm],
            );
            let w = add(
                e,
                [
                    sign * (0.04 - 0.08 * reach),
                    -0.245 + 0.36 * reach,
                    0.03 + 0.26 * arm.max(-0.1) + 0.2 * reach,
                ],
            );
            (e, w, add(w, [sign * 0.02, -0.135 + 0.13 * reach, 0.02 + 0.12 * reach]))
        };
        j.shoulder[n] = shoulder;
        j.elbow[n] = elbow;
        j.wrist[n] = wrist;
        j.hand[n] = hand;
    }
    j
}

/// How a mesh is printed.
pub(super) struct Inks {
    /// Facet color per material at light 0 and at light 1.
    pub shade: [(C, C); 5],
    /// Facet opacity (0: wire only).
    pub fill: f32,
    pub crease: C,
    pub outline: C,
    pub crease_w: f32,
    pub outline_w: f32,
    /// Also draw the smooth (non-crease) edges: the wireframe look.
    pub all_edges: bool,
    /// Camera-space direction towards the light.
    pub light: V,
    /// Lamp inks (front, rear, underneath, strip) with their halo strength.
    pub lamps: Option<([C; 4], f32)>,
    /// Camera-space travel over one shutter: lamps leave a streak.
    pub trail: V,
}

/// Scratch buffers kept between props so a crowd doesn't allocate.
#[derive(Default)]
pub(super) struct Scratch {
    pub bones: Vec<Aff>,
    pub world: Vec<V>,
    screen: Vec<P>,
    facing: Vec<bool>,
    order: Vec<(f32, usize)>,
    rank: Vec<usize>,
    owned: Vec<(usize, usize, u8)>,
}

impl Plate<'_> {
    /// Prints `m` posed at camera-space points `cam` (x right, y up, z depth
    /// away from the eye) through `project`.
    pub(super) fn print_mesh(
        &mut self,
        m: &Model,
        cam: &[V],
        sc: &mut Scratch,
        ink: &Inks,
        project: &dyn Fn(V) -> P,
    ) {
        sc.screen.clear();
        sc.screen.extend(cam.iter().map(|&p| project(p)));
        sc.facing.clear();
        sc.order.clear();
        for (n, f) in m.faces.iter().enumerate() {
            let [a, b, c] = f.map(|i| cam[i]);
            let normal = cross(sub(b, a), sub(c, a));
            // Facets crossing the eye plane are dropped, not projected.
            let front = dot(normal, a) < 0. && a[2].min(b[2]).min(c[2]) > 0.06;
            sc.facing.push(front);
            if front {
                sc.order.push((-(a[2] + b[2] + c[2]), n));
            }
        }
        sc.order.sort_unstable_by(|a, b| a.0.total_cmp(&b.0));
        sc.rank.clear();
        sc.rank.resize(m.faces.len(), usize::MAX);
        for (r, &(_, n)) in sc.order.iter().enumerate() {
            sc.rank[n] = r;
        }
        sc.owned.clear();
        for (e, &(_, _, f0, f1, crease)) in m.edges.iter().enumerate() {
            let r0 = sc.rank[f0];
            let r1 = if f1 == usize::MAX { usize::MAX } else { sc.rank[f1] };
            let (owner, kind) = match (r0 != usize::MAX, r1 != usize::MAX) {
                (true, true) if crease || ink.all_edges => (r0.max(r1), if crease { 1 } else { 2 }),
                (true, false) => (r0, 0),
                (false, true) => (r1, 0),
                _ => continue,
            };
            sc.owned.push((owner, e, kind));
        }
        sc.owned.sort_unstable_by_key(|o| o.0);
        let mut next = 0;
        for r in 0..sc.order.len() {
            let n = sc.order[r].1;
            let f = m.faces[n];
            if ink.fill > 0. {
                let [a, b, c] = f.map(|i| cam[i]);
                let normal = unit(cross(sub(b, a), sub(c, a)));
                let light = dot(normal, ink.light).max(0.);
                let (dark, lit) = ink.shade[m.materials[n].min(4) as usize];
                let color = match ink.lamps {
                    Some((lamps, _)) if m.materials[n] == 3 => mix(lamps[m.lamp[n] as usize], self.white, 0.35),
                    _ => mix(dark, lit, light),
                };
                let [p, q, s] = f.map(|i| sc.screen[i]);
                self.tri(p, q, s, alpha(color, ink.fill * color[3] as f32 / 255.));
            }
            while next < sc.owned.len() && sc.owned[next].0 == r {
                let (_, e, kind) = sc.owned[next];
                let (a, b, ..) = m.edges[e];
                let (w, c) = match kind {
                    0 => (ink.outline_w, ink.outline),
                    1 => (ink.crease_w, ink.crease),
                    _ => (ink.crease_w * 0.8, alpha(ink.crease, ink.crease[3] as f32 / 255. * 0.6)),
                };
                if c[3] > 0 && w > 0. {
                    self.line(sc.screen[a], sc.screen[b], w, c);
                }
                next += 1;
            }
        }
        if let Some((colors, power)) = ink.lamps {
            // One halo per lamp cluster, sized by its printed area, with a
            // streak back along its travel and a thin horizontal flare.
            let mut lamps: Vec<(V, f32, u8)> = vec![];
            for (n, f) in m.faces.iter().enumerate() {
                if m.materials[n] != 3 || !sc.facing[n] {
                    continue;
                }
                let [p, q, s] = f.map(|i| sc.screen[i]);
                let area = ((q[0] - p[0]) * (s[1] - p[1]) - (q[1] - p[1]) * (s[0] - p[0])).abs() * 0.5;
                let c = mul(add(add(cam[f[0]], cam[f[1]]), cam[f[2]]), 1. / 3.);
                let kind = m.lamp[n];
                let near = lamps.iter().position(|l| {
                    l.2 == kind && dot(sub(l.0, c), sub(l.0, c)).sqrt() < 0.06 + l.1.sqrt() * 0.002
                });
                match near {
                    Some(i) => {
                        let l = &mut lamps[i];
                        let w = area / (l.1 + area).max(1e-6);
                        l.0 = blend(l.0, c, w);
                        l.1 += area;
                    }
                    None if lamps.len() < 10 => lamps.push((c, area, kind)),
                    None => {}
                }
            }
            for (c, area, kind) in lamps {
                let color = colors[kind as usize];
                let [x, y] = project(c);
                let r = (area.sqrt() * 3.6).clamp(4., 150.);
                self.glow(x, y, r, color, power);
                if kind < 2 {
                    self.line([x - r * 1.6, y], [x + r * 1.6, y], (r * 0.05).max(0.6), alpha(color, 0.22 * power));
                }
                if dot(ink.trail, ink.trail) > 0. && c[2] - ink.trail[2] > 0.08 {
                    let tail = project(sub(c, ink.trail));
                    for (w, a) in [(r * 0.45, 0.18), (r * 0.15, 0.55)] {
                        self.line([x, y], tail, w.max(0.8), alpha(color, a * power.min(1.5)));
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn figures_are_one_closed_skin_that_rests_in_place() {
        for name in ["figure", "walker"] {
            let m = model(name);
            assert!(m.edges.iter().all(|e| e.3 != usize::MAX), "{name}: open edge");
            // One connected piece.
            let mut seen = vec![false; m.points.len()];
            let mut stack = vec![0];
            while let Some(i) = stack.pop() {
                if std::mem::replace(&mut seen[i], true) {
                    continue;
                }
                for e in &m.edges {
                    if e.0 == i {
                        stack.push(e.1)
                    } else if e.1 == i {
                        stack.push(e.0)
                    }
                }
            }
            assert!(seen.iter().all(|&s| s), "{name}: disconnected");
            assert!(m.head > 0 && m.head < m.points.len());
            let rest: Vec<Aff> = m.bones.iter().map(|_| Aff::ID).collect();
            let mut out = vec![];
            m.skin(&rest, &mut out);
            assert!(out.iter().zip(&m.points).all(|(a, b)| dot(sub(*a, *b), sub(*a, *b)) < 1e-10));
        }
        for name in ["umbrella", "warden", "lantern", "mule", "kestrel", "barge", "dart"] {
            let m = model(name);
            assert!(m.faces.len() > 50 && m.faces.len() < 1200, "{name}");
            assert!(m.weights.iter().all(|w| (w.0 as usize) < m.bones.len()));
        }
    }
}
