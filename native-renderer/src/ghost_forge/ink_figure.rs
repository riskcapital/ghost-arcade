//! Second Skin. Rings follow the joints of a walking skeleton. The same
//! indexed points drive the paper facets, thread network and projected shadow.
use super::*;
type V = [f32; 3];
fn add(a: V, b: V) -> V {
    std::array::from_fn(|i| a[i] + b[i])
}
fn sub(a: V, b: V) -> V {
    std::array::from_fn(|i| a[i] - b[i])
}
fn mul(a: V, f: f32) -> V {
    a.map(|v| v * f)
}
fn dot(a: V, b: V) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn cross(a: V, b: V) -> V {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
fn unit(a: V) -> V {
    mul(a, 1. / dot(a, a).max(1e-8).sqrt())
}
fn blend(a: V, b: V, q: f32) -> V {
    add(a, mul(sub(b, a), q))
}
fn ease(x: f32, a: f32, b: f32) -> f32 {
    let q = ((x - a) / (b - a)).clamp(0., 1.);
    q * q * (3. - 2. * q)
}
fn yaw([x, y, z]: V, angle: f32) -> V {
    let (sn, cs) = angle.sin_cos();
    [cs * x + sn * z, y, cs * z - sn * x]
}

#[derive(Default)]
struct Skin {
    points: Vec<V>,
    faces: Vec<[usize; 3]>,
}
impl Skin {
    // Adjacent sections share indices, so a stray node pulls all its edges with it.
    fn loft(&mut self, n: usize, m: usize, point: impl Fn(usize, usize, f32) -> V) {
        let start = self.points.len();
        for row in 0..m {
            for j in 0..n {
                self.points.push(point(row, j, TAU * j as f32 / n as f32));
                if row == 0 {
                    continue;
                }
                let a = start + (row - 1) * n + j;
                let b = start + (row - 1) * n + (j + 1) % n;
                if (j + row) % 2 == 0 {
                    self.faces.extend([[a, b, a + n], [b, b + n, a + n]])
                } else {
                    self.faces.extend([[a, b, b + n], [a, b + n, a + n]])
                }
            }
        }
    }
    // Joint centres run from the fingers / toes up to the socket.
    fn limb(&mut self, sections: &[(V, f32, f32)]) {
        self.loft(7, sections.len(), |i, _, a| {
            let (p, rx, rz) = sections[i];
            let tangent = unit(sub(
                sections[(i + 1).min(sections.len() - 1)].0,
                sections[i.saturating_sub(1)].0,
            ));
            let right = unit(cross(tangent, [0., 0., 1.]));
            let front = cross(right, tangent);
            let (s, c) = (a + 0.14 * (i % 2) as f32).sin_cos();
            add(p, add(mul(right, s * rx), mul(front, c * rz)))
        })
    }
    fn body(&mut self, s: &Spec, t: f32, phase: f32, mask: f32) {
        let gait = t * 4.7;
        let step = s.stride;
        let bob = 0.035 * step * (gait * 2.).cos();
        let sway = step * 0.047 * gait.sin();
        let girth = 0.77 + s.build * 0.5 + (phase * TAU).sin() * 0.14;
        let tilt = 0.07 * gait.sin() * step;
        let chest = 0.025 * (t * 2.).sin() + 0.06 * s.energy;
        let rings = [
            (0.79, 0.065, 0.072),
            (0.87, 0.154, 0.113),
            (0.98, 0.146, 0.101),
            (1.09, 0.117, 0.093),
            (1.23, 0.163, 0.115),
            (1.35, 0.183 + chest * 0.4, 0.124 + chest),
            (1.435, 0.215, 0.086),
            (1.493, 0.078, 0.066),
            (1.557, 0.059, 0.056),
            (1.62, 0.049, 0.05),
        ];
        self.loft(10, rings.len(), |i, _, a| {
            let (y, w, d) = rings[i];
            let (sn, cs) = (a + (i % 2) as f32 * 0.13).sin_cos();
            let x = w * sn * girth;
            let twist = (y - 1.16) * 0.83 * step * gait.sin();
            add(
                [sway, y + bob + x * tilt, 0.03 * (y - 0.92)],
                yaw([x, 0., cs * d], twist),
            )
        });
        for sign in [-1., 1.] {
            let swing = sign * step * gait.sin();
            let lift = step * (sign * gait.cos()).max(0.);
            let ankle = [sign * 0.091, 0.08 + 0.123 * lift, 0.355 * swing];
            let hip = [sign * 0.095 * girth + sway, 0.9 + bob, 0.046 * swing];
            let knee = add(blend(ankle, hip, 0.49), [0., 0., 0.042 + 0.165 * lift]);
            let foot = |y: f32, z: f32| add(ankle, [sign * z * 0.19, y, z]);
            self.limb(&[
                (foot(-0.078, 0.067), 0.049, 0.124),
                (foot(-0.042, 0.061), 0.056, 0.13),
                (ankle, 0.041, 0.05),
                (blend(ankle, knee, 0.62), 0.068, 0.078),
                (knee, 0.057, 0.069),
                (blend(knee, hip, 0.66), 0.088 * girth, 0.096),
                (hip, 0.091 * girth, 0.107),
            ]);
            let reach = s.reach * (0.5 + 0.5 * (1.7 * t + 1.38 * sign).sin()) + s.energy * 0.24;
            let shoulder = [
                sway + sign * 0.196 * girth,
                1.411 + bob + tilt * sign * 0.2,
                -0.064 * swing,
            ];
            let elbow = add(
                shoulder,
                [
                    sign * (0.06 + 0.145 * reach),
                    -0.294 + 0.14 * reach,
                    -0.06 - 0.176 * swing,
                ],
            );
            let wrist = add(
                elbow,
                [
                    -sign * 0.085 * reach,
                    -0.244 + 0.38 * reach,
                    0.088 + 0.19 * reach - 0.085 * swing,
                ],
            );
            let hand = add(
                wrist,
                [sign * 0.016, -0.138 + 0.14 * reach, 0.024 + 0.13 * reach],
            );
            self.limb(&[
                (hand, 0.009, 0.017),
                (blend(hand, wrist, 0.53), 0.035, 0.048),
                (wrist, 0.027, 0.034),
                (blend(wrist, elbow, 0.7), 0.05, 0.054),
                (elbow, 0.042, 0.046),
                (blend(elbow, shoulder, 0.66), 0.059, 0.065),
                (shoulder, 0.067, 0.075),
                (add(shoulder, [-sign * 0.03, 0.049, 0.]), 0.039, 0.042),
            ]);
        }
        // Collapse the shoulders into a pedestal, then let them unravel.
        for p in &mut self.points {
            *p = mul(*p, 1. - 0.89 * mask);
        }
    }
    fn head(&mut self, t: f32, mask: f32, step: f32) {
        // Jaw, lips, nose tip, socket, brow, temples and crown.
        let rings = [
            (-0.125, 0.018, 0.037, 0.044),
            (-0.108, 0.061, 0.084, 0.018),
            (-0.078, 0.074, 0.098, 0.01),
            (-0.053, 0.084, 0.099, 0.007),
            (-0.024, 0.092, 0.098, 0.004),
            (0.002, 0.094, 0.093, 0.),
            (0.03, 0.092, 0.108, 0.),
            (0.079, 0.089, 0.102, -0.01),
            (0.122, 0.062, 0.076, -0.013),
            (0.144, 0.001, 0.001, -0.013),
        ];
        let center = [
            0.047 * step * (t * 4.7).sin() * (1. - mask),
            1.659 + step * 0.035 * (t * 9.4).cos() * (1. - mask) - 0.72 * mask,
            0.045,
        ];
        self.loft(16, rings.len(), |i, j, a| {
            let (mut y, w, d, mut z) = rings[i];
            let (sn, cs) = a.sin_cos();
            let k = j.min(16 - j);
            if k == 0 {
                z += [0., 0., 0.012, 0.008, 0.053, 0.028, 0.006, 0., 0., 0.][i];
            }
            if k == 1 || k == 2 {
                if i == 5 {
                    z -= 0.024;
                }
                if i == 6 {
                    y += 0.009;
                }
                if i == 4 {
                    y += 0.012;
                }
            }
            let x = sn * w * (1. + 0.18 * mask * (t * 1.5 + y * 21.).sin());
            add(
                center,
                mul(
                    yaw([x, y, cs * d + z], 0.19 * (t * 1.34).sin()),
                    1. + mask * 4.36,
                ),
            )
        })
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
        let mut mesh = Skin::default();
        mesh.body(s, t, phase, mask);
        let head = mesh.points.len();
        mesh.head(t, mask, s.stride);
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
                * (0.055 + 0.43 * h(j, 93).powi(6))
                * if i < head { 0.77 } else { 0.24 + 1.2 * mask };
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
        let verts = &mesh.points;
        let z = |f: &[usize; 3]| verts[f[0]][2] + verts[f[1]][2] + verts[f[2]][2];
        mesh.faces.sort_unstable_by(|a, b| z(a).total_cmp(&z(b)));
        for [a, b, c] in mesh.faces {
            let body = if a < head { dissolve } else { 1. };
            if body == 0. {
                continue;
            }
            let [p, q, r] = [a, b, c].map(|i| verts[i]);
            let normal = unit(cross(sub(q, p), sub(r, p)));
            let view = unit(sub([0., 0.926, camera], p));
            let facing = dot(normal, view);
            let [u, v, w] = [a, b, c].map(|i| points[i]);
            let light = dot(normal, key).max(0.);
            let rim = (1. - facing.abs()).powi(3);
            let seam = h(a as i32, s.seed);
            let shade = 0.14 + 0.77 * light + 0.082 * seam;
            let albedo = mix(self.blue, self.white, 0.44 + light * 0.56);
            let color = mix(
                mix(self.black, albedo, shade),
                self.red,
                rim * (0.28 + s.hit * 0.62),
            );
            let solid = ease(settle, 0.54 + seam * 0.24, 1.) * body * s.skin;
            if facing > 0. && solid > 0.01 {
                self.tri(u, v, w, alpha(color, solid));
            }
            let wire = body
                * (0.16 + 0.84 * s.cut)
                * (1. - 0.74 * solid)
                * (0.045 + 0.915 * settle + s.hit * 0.22);
            if facing > 0. || solid < 0.7 {
                let line = alpha(if seam < 0.19 { self.red } else { self.white }, wire);
                self.line(u, v, 0.87, line);
                self.line(v, w, 0.87, line);
                self.line(w, u, 0.87, line);
            }
        }
        for (i, &[x, y]) in points.iter().enumerate() {
            if i < head && dissolve == 0. {
                continue;
            }
            let r = h(i as i32, s.seed);
            if r > 1. - 0.33 * s.detail {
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
