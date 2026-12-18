//! Perspective ink landscapes. Each ridge, shrine and tree has a persistent
//! world address. Crossing a cell only allocates a new distant silhouette.
use super::*;
impl Plate<'_> {
    pub(super) fn distant_mesh(&mut self, base: f32) {
        let s = self.s;
        let w = self.half;
        let step = (w / 134.).max(4.);
        for l in 0..5 {
            let a = l as f32;
            let run = self.track * (4. + a * 3.);
            let key = s.seed + l * 43;
            let start = ((run - w) / step).floor() as i32 - 2;
            let point = |i: i32| {
                let x = step * i as f32;
                let f = noise(x * 0.005, key) * 0.66
                    + noise(x * 0.013, key + 1) * 0.22
                    + noise(x * 0.045, key + 2) * 0.12;
                [
                    x - run,
                    base + 32. * a - (f * 187. + 24. * h(key, i)) * s.horizon * s.relief,
                ]
            };
            let c = alpha(self.white, s.horizon * (0.32 + a * 0.105));
            for i in start..=start + (2. * w / step) as i32 + 4 {
                let p = point(i);
                let q = point(i + 1);
                self.quad(p, q, [q[0], base + 300.], [p[0], base + 300.], self.black);
                self.line(p, q, 1.3, c);
                self.line(
                    p,
                    [q[0] + 28. * h(i, key), p[1] + 57. + 32. * h(key, i)],
                    0.58,
                    alpha(c, s.horizon * 0.21),
                );
            }
        }
    }
    pub(super) fn fly(&mut self) {
        let s = self.s;
        let w = self.half;
        let mesh = s.scene == 4;
        let desert = matches!(s.scene, 3 | 7 | 8);
        let sky = if desert { self.red } else { self.wash(0.81) };
        let horizon = 423. + s.bank * 17. * (self.track * 0.45).sin();
        if mesh {
            self.rect(-w, self.top, w * 2., self.bot - self.top, self.black);
            self.distant_mesh(horizon - 18.);
            self.valley_mesh(horizon);
            return;
        }
        self.fade(
            -w,
            self.top,
            w * 2.,
            horizon - self.top,
            if desert {
                mix(self.black, sky, 0.49)
            } else {
                self.wash(0.098)
            },
            sky,
        );
        self.rect(-w, horizon - 1., 2. * w, self.bot - horizon + 1., sky);
        let cx = w.min(920.) * s.sun_x + 34. * (self.t * 0.18).sin();
        let cy = 259.;
        let radius = s.sun * 198. * (1. + 0.084 * s.energy);
        if radius > 0. {
            self.glow(cx, cy, radius * 1.8, self.white, 1.4);
            self.oval(cx, cy, radius, radius, self.white);
            if desert {
                self.oval(
                    cx - radius * (0.29 + 0.18 * s.energy),
                    cy - radius * 0.22,
                    radius * 0.91,
                    radius * 0.91,
                    self.black,
                );
                if s.scene == 8 {
                    for i in 1..6 {
                        let k = i as f32;
                        self.orbit(
                            cx,
                            cy,
                            radius * (1.1 + k * 0.105),
                            0.25,
                            -0.4 + k * 0.06,
                            self.white,
                            1.2,
                        );
                    }
                }
            }
            for j in 0..21 {
                let v = radius * (0.21 + 0.74 * h(j, 56));
                let b = (radius * radius - v * v).sqrt();
                self.rect(
                    cx - b,
                    cy + v,
                    b * 2.,
                    0.4 + h(j, 11) * 6.,
                    alpha(sky, 0.75),
                );
            }
        }
        let zc = self.track * 2.05 * s.depth;
        let bend = |z: f32| s.bank * (2.1 * (z * 0.139).sin() + 0.92 * (z * 0.278).sin());
        let cam = bend(zc);
        let roll = s.bank * 0.058 * (zc * 0.128).sin();
        let start = self.v.len();
        // Four distant ink washes, followed by the passing rock strata.
        for l in 0..4 {
            let offset = zc * (1. + l as f32 * 1.6);
            let key = s.seed + 99 * l;
            let mut prev = [-w, horizon];
            let col = mix(sky, self.black, (0.06 + l as f32 * 0.067) * s.horizon);
            for i in 0..=360 {
                let x = w * (i as f32 / 180. - 1.);
                let v = x + offset;
                let ridge = (noise(v * 0.0038, key) * 232.
                    + noise(v * 0.013, key + 4) * 63.
                    + h(i, key) * 13.)
                    * s.horizon;
                let point = [x, horizon + 27. * l as f32 - ridge * s.relief];
                self.quad(
                    prev,
                    point,
                    [x, horizon + 150.],
                    [prev[0], horizon + 150.],
                    col,
                );
                prev = point;
            }
        }
        let first = (zc / 2.).floor() as i32;
        for row in (first + 1..=first + 23).rev() {
            let z = row as f32 * 2.;
            let dist = z - zc;
            let k = 820. / dist.max(0.16);
            let fade = ((dist - 1.) / 45.).clamp(0., 1.);
            let fog = fade.powf(0.66) * (0.67 + 0.31 * s.mist);
            let rock = mix(self.black, sky, fog);
            let edge = mix(rock, self.white, 0.17 + 0.26 * (1. - fade));
            let key = s.seed + row * 189;
            let count = (w * 2. / (k * 0.092)).ceil().clamp(45., 460.) as i32;
            let center = bend(z);
            let alt = 1.68 + s.altitude * 2.28;
            let t = self.t;
            let raw = |i: i32| {
                let u = i as f32 * 0.092;
                let lateral = (u - center).abs();
                let height = noise(u * 0.18, key) * 2.88
                    + noise(u * 0.74, key + 1) * 1.28
                    + noise(u * 2.6, key + 2) * 0.4
                    + h(key, i) * 0.14;
                let erosion = if desert {
                    (height * 1.7).floor() / 1.7 + height * 0.086
                } else {
                    height
                };
                let shoulder = ((lateral - 0.46) / 2.45).clamp(0., 1.);
                let flex = (u * 1.98 + z * 0.69 - t * 2.4).sin()
                    * (s.warp * 0.24 + s.quake * s.energy * 0.51)
                    + s.quake * s.hit * 0.34 * (z * 0.76 - t * 3.).cos();
                ((erosion + flex) * s.relief * shoulder, shoulder)
            };
            // A monument row levels a terrace under its footprint, so the
            // plinth stands on rock instead of bridging a slope.
            let site = (row.rem_euclid(3) == 0 && h(row, s.seed + 8) < s.ruins && s.shrine > 0.5).then(|| {
                let sign = if row.rem_euclid(6) == 0 { -1. } else { 1. };
                ((center + sign * (1.59 + h(key, 3) * 1.54)) / 0.092).round() as i32
            });
            let span = 1.5 * (0.34 + 1.12 * s.spire_size) / 0.092;
            let terrace = site.map(|i| raw(i).0);
            let surface = |i: i32| {
                let u = i as f32 * 0.092;
                let (mut relief, shoulder) = raw(i);
                if let (Some(at), Some(level)) = (site, terrace) {
                    let d = (i - at).abs() as f32;
                    let q = 1. - ((d - span) / 7.).clamp(0., 1.);
                    relief += (level - relief) * q * q * (3. - 2. * q);
                }
                let screen = [(u - cam) * k, horizon + k * (alt - relief)];
                (screen, shoulder)
            };
            let min = ((cam - w / k) / 0.092).floor() as i32 - 1;
            let max = ((cam + w / k) / 0.092).ceil() as i32 + 1;
            // Avoid the nearest triangles before they cover a pixel.
            if dist < 0.65 {
                continue;
            }
            let mut p = surface(min).0;
            for i in min + 1..=max {
                let (q, shoulder) = surface(i);
                if p[1].min(q[1]) < self.bot + 350. {
                    let floor = self.bot.max(p[1]).max(q[1]) + 5.;
                    self.quad(p, q, [q[0], floor], [p[0], floor], rock);
                    let depth = k * (0.2 + h(i, key) * 0.84);
                    if i % 2 == 0 || count < 130 {
                        let shade = ((p[1] - q[1]) / (0.38 * k)).clamp(0., 1.);
                        let c = mix(rock, edge, shade * s.cut);
                        let a = [p[0] - depth * 0.17, p[1] + depth];
                        self.tri(p, q, a, c);
                        self.line(p, a, 0.86, alpha(edge, s.detail * 0.43));
                    }
                    if shoulder > 0.22 && !desert && h(i, key + 91) < s.detail * 0.34 && dist < 23.
                    {
                        self.pine(p[0], p[1] + 3., k * (0.14 + 0.38 * h(i, key + 8)), rock)
                    }
                    if shoulder < 0.19 {
                        self.line(p, q, (k * 0.014).clamp(0.5, 3.), alpha(edge, 0.46));
                    }
                }
                p = q;
            }
            // Anchor to a specific vertex, never to a sampled screen-space pixel.
            if let Some(i) = site {
                let [x, y] = surface(i).0;
                if x.abs() < w + k * 3. && y > self.top - 10. {
                    let r = k * 0.0085 * (0.34 + 1.12 * s.spire_size);
                    self.footing(x, y, r, span * 0.092 * k, key, rock, edge);
                    self.temple(x, y + 1., k * 0.0085, key, rock);
                }
            }
            if dist < 29. {
                self.fade(
                    -w,
                    horizon + k * (alt - 2.),
                    w * 2.,
                    2. * k,
                    alpha(sky, 0.),
                    alpha(sky, 0.048 * s.mist),
                );
            }
        }
        for v in &mut self.v[start..] {
            v.p[1] += v.p[0] * roll;
        }
    }
    fn valley_mesh(&mut self, base: f32) {
        let s = self.s;
        let zc = self.track * 1.86 * s.depth;
        let step = 0.61 - s.detail * 0.29;
        let rows = (38. / step).ceil() as i32;
        let cols = (46. + s.detail * 47.) as i32;
        let first = (zc / step).floor() as i32;
        let t = self.t;
        let point = |i: i32, j: i32| {
            let z = j as f32 * step;
            let x = i as f32 * 0.276 + 0.13 * (h(i, j) - 0.5);
            let offset = (z * 0.25).sin() * s.bank * 2.6;
            let dist = (z - zc).max(0.32);
            let p = x - offset;
            let k = 694. / dist;
            let slope = ((p.abs() - 0.55) * 0.45).clamp(0., 1.);
            let peaks = (noise(z * 0.26 + i.signum() as f32, s.seed) * 3.3
                + noise(x * 0.42 + z * 0.23, s.seed + 1) * 1.65
                + noise(x + z, s.seed + 3) * 0.76)
                * slope;
            let grain = h(i, j) * 0.21;
            let ripple = (x * 1.4 + z * 0.96 - t * 1.9).sin()
                * (0.16 + s.warp * 0.68 + s.energy * s.quake * 0.78);
            let height = (peaks
                + grain
                + ripple * (0.31 + slope)
                + s.hit * s.quake * 0.62 * (dist * 1.1 - t * 2.).cos())
                * s.relief;
            let curl = t * 0.52 + dist * 0.39;
            let screen = [
                k * (x - s.bank * 2.6 * (zc * 0.25).sin() + s.warp * 0.18 * curl.sin() * height),
                base + k * (1.65 + s.altitude * 1.75 - height) + s.bank * 21. * curl.cos(),
            ];
            (screen, height)
        };
        let mut back: Vec<_> = (-cols..=cols).map(|i| point(i, first + rows + 1)).collect();
        for j in (first + 1..=first + rows).rev() {
            let dist = j as f32 * step - zc;
            let visibility = (1. - dist / 38.).clamp(0., 1.).sqrt();
            let mut a = back[0];
            let mut b = point(-cols, j);
            back[0] = b;
            for i in -cols + 1..=cols {
                let n = (i + cols) as usize;
                let c = back[n];
                let d = point(i, j);
                back[n] = d;
                if a.0[0].min(b.0[0]) < self.half + 14. && c.0[0].max(d.0[0]) > -self.half - 14. {
                    let ridge = ((a.1 - d.1).abs() * 0.6 + 0.49 + 0.19 * h(i, j)).min(1.);
                    let power = ((ridge * (1. + s.hit * 0.65) + 0.16 * s.energy)
                        * visibility.sqrt())
                    .min(1.);
                    let pen = mix(
                        self.white,
                        self.red,
                        s.cut * (0.52 + 0.48 * (dist * 0.7 - t).sin()),
                    );
                    let facet = ((d.1 - b.1) * 0.23).clamp(0., 0.13) * power;
                    self.tri(a.0, c.0, d.0, mix(self.black, pen, facet * 0.42));
                    self.tri(a.0, d.0, b.0, mix(self.black, pen, facet));
                    self.line(b.0, d.0, 1.34, alpha(pen, power));
                    self.line(a.0, b.0, 1.18, alpha(pen, power * 0.94));
                    if h(i, j) < s.detail {
                        self.line(a.0, d.0, 1.02, alpha(pen, power * 0.73));
                    }
                    if h(i, j + 91) < s.figures * 0.036 {
                        let q = (h(j, i) + t * 0.18).rem_euclid(1.);
                        self.oval(
                            b.0[0] + q * s.wind * 45.,
                            b.0[1] - q * 194.,
                            1.26,
                            1.26,
                            alpha(self.white, visibility * (1. - q)),
                        )
                    }
                }
                a = c;
                b = d;
            }
        }
    }
}
impl Plate<'_> {
    /// A battered masonry plinth sunk into the terrace: its courses run on
    /// below the rock line, scree spills off both ends and a contact wash
    /// darkens the ground at the wall's foot.
    pub(super) fn footing(&mut self, x: f32, y: f32, r: f32, half: f32, key: i32, rock: C, edge: C) {
        let line = (1.6 * r).clamp(0.55, 4.);
        let top = half.min(178. * r);
        let deep = 140. * r;
        self.quad(
            [x - top, y - 2.],
            [x + top, y - 2.],
            [x + top * 1.22, y + deep],
            [x - top * 1.22, y + deep],
            rock,
        );
        for n in 1..6 {
            let v = y + deep * n as f32 / 6.;
            let a = top * (1. + 0.22 * n as f32 / 6.);
            self.line([x - a, v], [x + a, v], line * 0.7, alpha(edge, 0.32));
            for m in 0..7 {
                let u = x - a + 2. * a * (m as f32 + 0.5 * (n % 2) as f32 + h(key + m, n) * 0.2) / 7.;
                self.line([u, v - deep / 6.], [u, v], line * 0.5, alpha(edge, 0.18));
            }
        }
        for sign in [-1., 1.] {
            self.line([x + sign * top, y - 2.], [x + sign * top * 1.22, y + deep], line, alpha(edge, 0.55));
            for m in 0..5 {
                let a = x + sign * (top + (m as f32 * 0.21 + h(key, m + 40) * 0.2) * top * 0.5);
                let b = 4. + 12. * h(key, m + 41);
                self.tri(
                    [a - sign * b * r * 1.5, y + b * r * 0.6],
                    [a, y - b * r * 0.15],
                    [a + sign * b * r * 2., y + b * r * 0.9],
                    mix(rock, edge, 0.06 * h(key, m)),
                );
            }
        }
        self.fade(x - top * 1.1, y - 1., top * 2.2, 26. * r, alpha(self.black, 0.45), alpha(self.black, 0.));
        self.line([x - top, y - 1.5], [x + top, y - 1.5], line * 1.3, alpha(edge, 0.7));
    }
    fn orbit(&mut self, x: f32, y: f32, r: f32, flatten: f32, angle: f32, c: C, width: f32) {
        let (sn, cs) = angle.sin_cos();
        let point = |i: i32| {
            let (u, v) = (i as f32 * TAU / 72.).sin_cos();
            [
                x + r * (cs * v - sn * u * flatten),
                y + r * (sn * v + cs * u * flatten),
            ]
        };
        let mut prev = point(0);
        for i in 1..=72 {
            let p = point(i);
            self.line(prev, p, width, c);
            prev = p;
        }
    }
    pub(super) fn temple(&mut self, x: f32, y: f32, size: f32, key: i32, rock: C) {
        let s = self.s;
        let r = size * (0.34 + 1.12 * s.spire_size);
        if r < 0.03 {
            return;
        }
        // Mix the selected landmark kinds, one per site.
        let style = if s.shrines == 0 {
            s.shrine.round() as i32
        } else {
            let kinds: Vec<i32> = (0..4).filter(|b| s.shrines & (1 << b) != 0).map(|b| b + 1).collect();
            kinds[((h(key, 77) * kinds.len() as f32) as usize).min(kinds.len() - 1)]
        };
        let trim = mix(rock, self.white, 0.6);
        let lamp = mix(self.red, self.white, 0.15 + s.hit * 0.76);
        let fill = mix(rock, self.white, 0.17);
        let line = (1.6 * r).clamp(0.55, 4.);
        let p = |a: f32, b: f32| [x + a * r, y - b * r];
        let belfry = |plate: &mut Self, dx: f32, base: f32, width: f32, height: f32, m: i32| {
            let u = x + dx * r;
            let v = y - base * r;
            let w = width * r;
            let b = height * r;
            let top = v - b;
            plate.rect(u - w, top, w * 2., b + 8. * r, rock);
            plate.rect(u - w, top, w * 0.49, b, fill);
            plate.line([u - w, top], [u - w, v], line, trim);
            let fin = if style == 1 { w * 0.36 } else { w * 2.1 };
            plate.tri(
                [u - 1.42 * w, top],
                [u, top - fin],
                [u + 1.42 * w, top],
                rock,
            );
            plate.line([u - w * 1.42, top], [u, top - fin], line, trim);
            plate.line([u, top - fin], [u, top - fin - w * 0.75], line, rock);
            for n in 0..3 {
                plate.rect(
                    u - w * 1.2,
                    top + w * n as f32 * 0.22,
                    w * 2.4,
                    line * 1.4,
                    trim,
                );
            }
            for i in 0..4 {
                let power = plate.circuit(key + m, i, m);
                for j in -1..=1 {
                    let a = u + j as f32 * w * 0.48;
                    let d = top + w * 0.72 + b * 0.17 * i as f32;
                    let color = mix(
                        if h(m * 13 + j, i + key) < 0.29 {
                            lamp
                        } else {
                            fill
                        },
                        plate.white,
                        power,
                    );
                    plate.rect(a - w * 0.06, d, w * 0.12, b * 0.094, color);
                }
            }
            if style == 1 {
                for i in 1..=2 {
                    let v = top + b * 0.26 * i as f32;
                    plate.tri([u - w * 1.5, v], [u, v - w * 0.42], [u + w * 1.5, v], rock);
                    plate.line([u - w * 1.48, v], [u + w * 1.48, v], line, trim);
                }
            }
        };
        if style == 1 || style == 2 {
            let top = if style == 1 { 289. } else { 398. };
            let [a, b] = p(0., top - 71.);
            self.orbit(a, b, 107. * r, 1., 0., trim, line);
            self.orbit(a, b, (91. + s.energy * 16.) * r, 1., 0., lamp, line * 1.8);
            self.beam(a, b, key as f32, 0.13, self.white);
            for i in -4i32..=4 {
                let side = i.abs() as f32;
                let height = if style == 1 {
                    top - 48. * side + 24. * h(key, i)
                } else {
                    top - 58. * side + 67. * (i % 2).abs() as f32
                };
                belfry(self, i as f32 * 32., 23., 18., height, i);
            }
            for i in 0..6 {
                let w = 166. - i as f32 * 11.;
                self.rect(x - w * r, y - i as f32 * r * 9., w * r * 2., r * 14., rock);
                self.line(p(-w, i as f32 * 9.), p(w, i as f32 * 9.), line, trim);
            }
            for a in [-1., 1.] {
                for j in 0..3 {
                    self.cable(
                        p(0., top),
                        p(a * 127., 86.),
                        r * (41. + j as f32 * 16.),
                        line,
                        rock,
                    );
                }
            }
            let [u, v] = p(0., 118.);
            self.oval(u, v, 26. * r, 26. * r, lamp);
            self.oval(u, v, 21. * r, 21. * r, rock);
            for m in 0..8 {
                let (sn, cs) = (m as f32 * TAU / 8. + self.t * 0.22).sin_cos();
                self.line([u, v], [u + sn * 23. * r, v + cs * 23. * r], line, lamp);
            }
            self.rect(x - 11. * r, y - 72. * r, 22. * r, 72. * r, lamp);
        } else if style == 3 {
            // Paired basalt blades hold a suspended eye above the valley.
            for sign in [-1., 1.] {
                self.quad(
                    p(126. * sign, -35.),
                    p(51. * sign, 23.),
                    p(67. * sign, 325.),
                    p(91. * sign, 389.),
                    rock,
                );
                self.tri(
                    p(67. * sign, 325.),
                    p(91. * sign, 389.),
                    p(72. * sign, 37.),
                    fill,
                );
                for i in 0..21 {
                    let z = 44. + i as f32 * 9.;
                    self.line(p(64. * sign, z), p(89. * sign, z + 16.), line, trim);
                }
                self.line(p(51. * sign, 23.), p(67. * sign, 325.), line * 2., lamp);
            }
            let v = y - (235. + 24. * (self.t + key as f32).sin()) * r;
            // Tension stays from both blades hold the eye in place.
            for sign in [-1., 1.] {
                for (a, b) in [(66., 330.), (60., 210.), (56., 110.)] {
                    self.cable(p(a * sign, b), [x + sign * 40. * r, v], 4. * r, line * 0.8, trim);
                }
            }
            self.oval(x, v, 54. * r, 54. * r, rock);
            self.oval(x, v, 31. * r, 31. * r, self.white);
            self.oval(x, v, 14. * r, 30. * r, self.red);
            self.orbit(x, v, r * 137., 0.28, self.t * 0.15, trim, line * 2.);
            self.beam(x, v, key as f32, 0.1, self.white);
        } else if style == 4 {
            let v = y - r * (238. + 52. * (key as f32 + self.t * 0.6).cos());
            for i in 0..5 {
                let radius = (160. - i as f32 * 15.) * r;
                let z = v + i as f32 * 17. * r;
                self.oval(x, z, radius, radius * 0.27, rock);
                self.orbit(x, z, radius, 0.27, 0., trim, line);
            }
            for j in -7i32..=7 {
                let u = x + j as f32 * r * 12.;
                let height = (80. + h(j, key) * 86.) * r;
                self.line([u, v + 66. * r], [u, v + height], line * 1.5, rock);
                self.oval(u, v + height, 2. * r, 3. * r, lamp);
            }
            // Moored, not adrift: a lattice mast from the belfry and four
            // stays from the lowest ring down to anchor blocks on the terrace.
            let low = v + 68. * r;
            for sign in [-1., 1.] {
                self.line([x + sign * 9. * r, y - 80. * r], [x + sign * 6. * r, low], line * 1.2, rock);
            }
            let rungs = ((y - 80. * r - low) / (14. * r)).max(1.) as i32;
            for n in 0..rungs {
                let a = low + 14. * r * n as f32;
                let sign = if n % 2 == 0 { 1. } else { -1. };
                self.line([x - sign * 7. * r, a], [x + sign * 8. * r, a + 14. * r], line * 0.6, trim);
            }
            for (sign, reach) in [(-1., 150.), (-1., 108.), (1., 108.), (1., 150.)] {
                let ground = [x + sign * reach * r, y - 4. * r];
                let rim = [x + sign * reach * 0.62 * r, low - 4. * r];
                self.line(rim, ground, line, trim);
                self.rect(ground[0] - 7. * r, ground[1] - 6. * r, 14. * r, 10. * r, rock);
                self.line([ground[0] - 7. * r, ground[1] - 6. * r], [ground[0] + 7. * r, ground[1] - 6. * r], line, trim);
            }
            self.beam(x, v + 64. * r, key as f32, 3.14, self.white);
            self.oval(x, v - 5. * r, 36. * r, 33. * r, self.white);
            self.orbit(
                x,
                v - 5. * r,
                r * 131.,
                0.54,
                self.t * 0.17,
                rock,
                line * 2.,
            );
            belfry(self, 0., 0., 23., 73., key);
        }
    }
}
