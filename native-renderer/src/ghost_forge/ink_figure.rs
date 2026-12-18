//! Second Skin. One continuous low-poly body (modelled in the ink model
//! script) is skinned to a walking skeleton. The same indexed points drive
//! the paper facets, thread network and projected shadow.
use super::mesh::{self, add, blend, cross, dot, mul, sub, unit, Gait, V};
use super::*;
fn ease(x: f32, a: f32, b: f32) -> f32 {
    let q = ((x - a) / (b - a)).clamp(0., 1.);
    q * q * (3. - 2. * q)
}
fn yaw([x, y, z]: V, angle: f32) -> V {
    let (sn, cs) = angle.sin_cos();
    [cs * x + sn * z, y, cs * z - sn * x]
}

struct Skin {
    points: Vec<V>,
    faces: Vec<[usize; 3]>,
}
impl Skin {
    fn new(s: &Spec, t: f32, phase: f32, mask: f32) -> (Self, usize) {
        let m = mesh::model("figure");
        let reach = |sign: f32| {
            (s.reach * (0.5 + 0.5 * (1.7 * t + 1.38 * sign).sin()) + s.energy * 0.24).min(1.)
        };
        let joints = mesh::walk(&Gait {
            phase: t * 4.7,
            stride: s.stride,
            swing: 0.8,
            reach: [reach(1.), reach(-1.)],
            twist: 0.,
            look: 0.19 * (t * 1.34).sin() * (1. - mask),
            hold: false,
        });
        let mut bones = vec![];
        joints.bones(m, &mut bones);
        let mut points = vec![];
        m.skin(&bones, &mut points);
        // Body width and breathing, about the spine.
        let girth = 0.86 + s.build * 0.3 + (phase * TAU).sin() * 0.05;
        let chest = 1. + 0.025 * (t * 2.).sin() + 0.06 * s.energy;
        let centre = blend(joints.neck, joints.top, 0.5);
        let grow = 1. + mask * 4.36;
        let lifted = [centre[0] * (1. - mask), centre[1] - 0.72 * mask, centre[2]];
        for (i, p) in points.iter_mut().enumerate() {
            if i >= m.head {
                *p = add(lifted, mul(sub(*p, centre), grow));
                continue;
            }
            let k = if p[1] > 1.05 && p[1] < 1.47 { girth * chest } else { girth };
            p[0] = joints.pelvis[0] + (p[0] - joints.pelvis[0]) * k;
            // Collapse the shoulders into a pedestal, then let them unravel.
            *p = mul(*p, 1. - 0.89 * mask);
        }
        (
            Self {
                points,
                faces: m.faces.clone(),
            },
            m.head,
        )
    }
}
impl Plate<'_> {
    pub(super) fn figure(&mut self) {
        let s = self.s;
        let t = self.t;
        let phase = (self.track / 12.).rem_euclid(1.);
        let approach = ease(phase, 0., 0.86) * (1. - ease(phase, 0.89, 1.));
        let settle = ease(phase, 0., 0.22) * (1. - ease(phase, 0.84, 1.));
        let mask = (ease(phase, 0.49, 0.71) + s.mask * 2. - 1.).clamp(0., 1.);
        let dissolve = 1. - ease(mask, 0.08, 0.55) * ease(settle, 0., 0.45);
        let turn = s.turn * (0.87 * (t * 1.06).sin() + 0.56 * (phase * TAU).cos());
        let key = unit([
            s.key_light * 2.4 - 1.1 + 0.76 * (t * 0.86).sin(),
            1.13,
            0.85,
        ]);
        let camera = 3.35;
        let scale = (255. + s.depth * 327. * approach) * s.relief;
        let project = |[x, y, z]: V| {
            let k = scale * camera / (camera - z).max(0.52);
            [x * k, 490. + (0.926 - y) * k]
        };
        let (mut mesh, head) = Skin::new(s, t, phase, mask);
        let tear = s.fracture
            * (0.2 + s.energy * 0.4 + s.hit * 0.66 + 0.48 * (phase * TAU * 2.).cos().max(0.));
        let mut points = Vec::with_capacity(mesh.points.len());
        for (i, p) in mesh.points.iter_mut().enumerate() {
            let j = i as i32;
            let free = 1. - ease(settle, 0., 0.64 + 0.36 * h(j, s.seed));
            let a = TAU * h(j + 184, s.seed) + t * 0.33;
            let plume = [
                a.cos() * (0.23 + h(j, 72)) * 3.2,
                0.94 + 2.4 * (h(j, 73) - 0.5) + 0.27 * (a + t).sin(),
                a.sin() * 1.14,
            ];
            let pull = tear
                * (0.04 + 0.16 * h(j, 93).powi(4))
                * if i < head { 0.77 } else { 0.1 + 0.4 * mask };
            let offset = [
                (a + t).cos() * pull,
                (a - t).sin() * pull * 0.8,
                (a + 2. * t).sin() * pull,
            ];
            *p = blend(yaw(add(*p, offset), turn), plume, free);
            points.push(project(*p));
        }
        let floor = project([0., 0., 0.])[1];
        let ground = mix(self.black, self.blue, 0.16);
        self.fade(
            -self.half,
            self.top,
            self.half * 2.,
            floor - self.top,
            self.black,
            ground,
        );
        self.fade(
            -self.half,
            floor,
            self.half * 2.,
            (self.bot - floor).max(1.),
            ground,
            self.black,
        );
        // Low oblique light on a continuous ground plane.
        let shadow = mix(ground, self.black, settle * s.shadows * 0.96);
        if s.shadows > 0. && settle > 0.1 {
            for f in &mesh.faces {
                if f[0] < head && dissolve < 0.5 {
                    continue;
                }
                let [a, b, c] = f.map(|i| {
                    let v = mesh.points[i];
                    project(sub(v, mul(key, v[1] / key[1])))
                });
                self.tri(a, b, c, shadow);
            }
        }
        let count = (148. * s.detail) as i32;
        for i in 0..count {
            let n = (h(s.seed, i + 451) * points.len() as f32) as usize;
            if n < head && dissolve == 0. {
                continue;
            }
            let a = points[n];
            let x = self.half * (h(i, 17) * 2. - 1.);
            let y = self.top
                + (self.bot - self.top) * h(i, 35)
                + 62. * (0.54 * t + h(i, 72) * TAU).sin();
            let b = [x, y];
            let c = if i % 5 == 0 { self.red } else { self.blue };
            let weight =
                s.cut * (0.63 + s.energy * 0.42) * h(i, 57) * if n < head { dissolve } else { 1. };
            self.line(a, b, 0.85, alpha(c, weight));
            self.oval(x, y, 1.8, 1.8, alpha(c, weight * 2.));
            if i % 7 == 0 {
                let q = (t * 0.28 + h(i, 15)).fract();
                self.oval(
                    a[0] + q * (x - a[0]),
                    a[1] + q * (y - a[1]),
                    2.4,
                    2.4,
                    alpha(self.red, weight * 3.),
                );
            }
        }
        // Ghost profiles rotate away from the same skull. Re-project the
        // actual jaw and socket topology as it splits, with a thread between
        // corresponding vertices, so they remain attached through the turn.
        let echo = s.echo * ease(mask, 0.16, 0.91) * ease(settle, 0.35, 0.96);
        if echo > 0.001 {
            for side in [-1., 1.] {
                let angle = side * (0.74 + 0.39 * (t * 1.41).sin() + s.energy * 0.52);
                let offset = [side * (0.82 + s.energy * 0.42) * echo.sqrt(), 0., -0.48];
                let ghost: Vec<_> = mesh.points[head..]
                    .iter()
                    .map(|p| project(add(yaw(*p, angle), offset)))
                    .collect();
                let color = if side < 0. { self.blue } else { self.red };
                for &[i, j, k] in &mesh.faces {
                    if i < head {
                        continue;
                    }
                    let [u, v, w] = [i, j, k].map(|n| ghost[n - head]);
                    let facing = (v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0]);
                    if facing >= 0. {
                        continue;
                    }
                    self.tri(u, v, w, alpha(color, echo * (0.04 + 0.24 * h(i as i32, 3))));
                    self.line(u, v, 1.33, alpha(color, echo * 0.91));
                    self.line(v, w, 1., alpha(color, echo * 0.52));
                    if i % 7 == 0 {
                        self.oval(u[0], u[1], 2.6, 2.6, alpha(self.white, echo));
                        self.line(u, points[i], 0.86, alpha(color, 0.64 * echo));
                    }
                }
            }
        }
        // Facets back to front. Each edge prints once, with the nearer of
        // its two facets, so shared lines keep one weight.
        let verts = &mesh.points;
        let edges = &mesh::model("figure").edges;
        let z = |f: &[usize; 3]| verts[f[0]][2] + verts[f[1]][2] + verts[f[2]][2];
        let mut order: Vec<usize> = (0..mesh.faces.len()).collect();
        order.sort_unstable_by(|&a, &b| z(&mesh.faces[a]).total_cmp(&z(&mesh.faces[b])));
        let mut rank = vec![0; order.len()];
        for (r, &n) in order.iter().enumerate() {
            rank[n] = r;
        }
        let facing: Vec<f32> = mesh
            .faces
            .iter()
            .map(|&[a, b, c]| {
                let [p, q, r] = [a, b, c].map(|i| verts[i]);
                dot(unit(cross(sub(q, p), sub(r, p))), unit(sub([0., 0.926, camera], p)))
            })
            .collect();
        let mut owned: Vec<(usize, usize)> = edges
            .iter()
            .enumerate()
            .map(|(e, &(_, _, f0, f1, _))| {
                let r = if f1 == usize::MAX { rank[f0] } else { rank[f0].max(rank[f1]) };
                (r, e)
            })
            .collect();
        owned.sort_unstable_by_key(|o| o.0);
        let mut next = 0;
        for (r, &n) in order.iter().enumerate() {
            let [a, b, c] = mesh.faces[n];
            let body = if a < head { dissolve } else { 1. };
            let [p, q, _] = [a, b, c].map(|i| verts[i]);
            let normal = unit(cross(sub(q, p), sub(verts[c], p)));
            let facing_n = facing[n];
            let [u, v, w] = [a, b, c].map(|i| points[i]);
            let light = dot(normal, key).max(0.);
            let rim = (1. - facing_n.abs()).powi(3);
            let seam = h(a as i32, s.seed);
            let shade = 0.14 + 0.77 * light + 0.082 * seam;
            let albedo = mix(self.blue, self.white, 0.44 + light * 0.56);
            let color = mix(
                mix(self.black, albedo, shade),
                self.red,
                rim * (0.28 + s.hit * 0.62),
            );
            let solid = ease(settle, 0.54 + seam * 0.24, 1.) * body * s.skin;
            if body > 0. && facing_n > 0. && solid > 0.01 {
                self.tri(u, v, w, alpha(color, solid));
            }
            let wire = (body
                * (0.16 + 0.84 * s.cut)
                * (1. - 0.7 * solid)
                * (0.045 + 0.915 * settle + s.hit * 0.22)
                * 1.35)
                .min(1.);
            while next < owned.len() && owned[next].0 == r {
                let (i, j, f0, f1, crease) = edges[owned[next].1];
                next += 1;
                if body == 0. {
                    continue;
                }
                let front = facing[f0] > 0. || (f1 != usize::MAX && facing[f1] > 0.);
                let outline = f1 != usize::MAX && (facing[f0] > 0.) != (facing[f1] > 0.);
                if !front && solid >= 0.7 {
                    continue;
                }
                let k = if !front {
                    0.45
                } else if outline {
                    1.25
                } else if crease {
                    1.
                } else {
                    0.8
                };
                let pen = if h(i as i32 + j as i32, s.seed) < 0.12 { self.red } else { self.white };
                self.line(points[i], points[j], if outline { 1.1 } else { 0.8 }, alpha(pen, (wire * k).min(1.)));
            }
        }
        for (i, &[x, y]) in points.iter().enumerate() {
            if i < head && dissolve == 0. {
                continue;
            }
            let r = h(i as i32, s.seed);
            if r > 1. - if i < head { 0.33 } else { 0.11 } * s.detail {
                let size = 1.45 + 1.9 * s.hit + 1.15 * r;
                let color = if i % 3 == 0 { self.red } else { self.white };
                self.oval(
                    x,
                    y,
                    size,
                    size,
                    alpha(
                        color,
                        s.cut * (0.68 + 0.32 * r) * if i < head { dissolve } else { 1. },
                    ),
                );
            }
        }
    }
}
