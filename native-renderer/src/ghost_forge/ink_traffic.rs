//! Projected traffic. The vehicle and its contact shadow share one
//! road coordinate. Lamps and glass take their colors from the signage.
use super::*;
impl Plate<'_> {
    pub(super) fn circuit(&self, j: i32, row: i32, column: i32) -> f32 {
        let s = self.s;
        let phase = h(j, 81) * TAU + row as f32 * 0.51 + column as f32 * 0.12 - self.t * 1.6;
        let band = (0.5 + 0.5 * phase.cos()).powi(3);
        s.windows * ((0.14 + s.energy * 0.96) * band + s.hit * (0.3 + 0.7 * h(j, row + 7))).min(1.)
    }
    pub(super) fn traffic(&mut self, x: f32, y: f32, road: f32) {
        let s = self.s;
        // Receding painted lanes and wet asphalt.
        for side in [-1., 1.] {
            for k in 0..28 {
                let z = k as f32 - road.rem_euclid(1.);
                let at = |u: f32| 970. / (z + u).max(0.1);
                let a = at(0.93);
                let b = at(0.4);
                self.quad(
                    [x + side * 0.293 * a, y + 0.302 * a],
                    [x + side * 0.309 * a, y + 0.302 * a],
                    [x + side * 0.309 * b, y + 0.302 * b],
                    [x + side * 0.293 * b, y + 0.302 * b],
                    alpha(self.white, 0.34),
                );
                for i in 0..17 {
                    let key = k + road.floor() as i32;
                    let r = at(h(key, i + 14));
                    let d = h(key, i);
                    self.rect(
                        x + side * r * d * 0.85,
                        y + r * 0.3,
                        side * r * 0.067 * h(i, key),
                        0.6 + r * 0.001,
                        alpha(
                            if i % 2 == 0 { self.red } else { self.blue },
                            0.09 + d * 0.24,
                        ),
                    );
                }
            }
        }
        // Sort the two streams once and print every shadow beneath the traffic.
        let mut objects = Vec::with_capacity(48);
        for side in [-1., 1.] {
            for n in 0..11 {
                if n > 0 && h(n, s.seed + 38) > s.cars {
                    continue;
                }
                if s.cars <= 0. {
                    break;
                }
                let k = n + if side < 0. { 101 } else { 13 } + s.seed;
                let offset = if side < 0. { 0.21 } else { 2.73 };
                let z = (offset + n as f32 * 1.79 + self.t * (0.35 + s.glide * 1.03) * side - road)
                    .rem_euclid(19.8);
                let r = 970. / (z + 0.27);
                let u = x + side * r * (0.32 + 0.135 * (self.t * 0.81 + k as f32).sin());
                let fly = 0.26
                    + s.altitude * 0.82
                    + 0.22 * h(k, 47)
                    + 0.11 * (self.t * 1.5 + k as f32).cos()
                    + 0.075 * s.energy;
                objects.push((r, u, fly, k, false, side));
            }
            for n in 0..14 {
                let k = n + if side < 0. { 211 } else { 316 } + s.seed;
                if s.robots <= 0. || (n > 0 && h(k, s.seed) > s.robots) {
                    continue;
                }
                let z = (n as f32 * 1.57 + if side < 0. { 1.78 } else { 2.25 } - road
                    + self.t * 0.083 * side)
                    .rem_euclid(22.);
                let r = 970. / (z + 0.2);
                let u = x + side * r * (0.54 + 0.18 * h(k, 15));
                objects.push((r, u, 0., k, true, side));
            }
        }
        objects.sort_unstable_by(|a, b| a.0.total_cmp(&b.0));
        for &(r, u, fly, _, bot, _) in &objects {
            let ground = y + r * 0.30;
            if ground > self.bot + 130. {
                continue;
            }
            let sx = u - (u - x) * fly * 0.25;
            let radius = r * if bot { 0.105 } else { 0.24 };
            for (a, g) in [(1.32, 0.24), (1., 0.81)] {
                self.oval(
                    sx,
                    ground,
                    radius * a,
                    radius * a * 0.28,
                    alpha(self.black, s.shadows * g),
                );
            }
            if bot {
                self.line(
                    [u, ground],
                    [u + (u - x) * 0.24, ground + r * 0.063],
                    r * 0.066,
                    alpha(self.black, s.shadows * 0.77),
                );
            } else {
                for i in 0..14 {
                    self.rect(
                        sx + radius * (h(i, 25) - 0.5),
                        ground + radius * (0.22 + h(i, 37) * 0.82),
                        radius * h(i, 17) * 0.32,
                        1. + r * 0.002,
                        alpha(self.red, 0.34),
                    );
                }
            }
        }
        for (r, u, fly, k, bot, side) in objects {
            let ground = y + r * 0.30;
            if bot {
                self.droid(u, ground, r * (0.22 + 0.18 * h(k, 21)), k)
            } else {
                self.skimmer(u, ground - fly * r, r * (0.17 + 0.09 * h(k, 23)), k, side)
            }
        }
    }
    fn skimmer(&mut self, x: f32, y: f32, b: f32, j: i32, side: f32) {
        let bank = 0.12 * (self.t * 1.45 + j as f32).sin();
        let p = |a: f32, d: f32| [x + (a + d * 0.16) * b, y + (d + a * bank) * b];
        let lamp = if side < 0. { self.white } else { self.red };
        let glass = mix(self.blue, self.white, 0.23);
        let body = mix(
            self.black,
            if j % 3 == 0 { self.red } else { self.blue },
            0.32,
        );
        let roof = if j % 2 == 0 { -0.51 } else { -0.68 };
        self.quad(
            p(-0.95, 0.11),
            p(0.95, 0.11),
            p(0.61, 0.35),
            p(-0.58, 0.35),
            self.black,
        );
        self.quad(
            p(-1., -0.13),
            p(0.99, -0.15),
            p(0.94, 0.17),
            p(-0.97, 0.17),
            body,
        );
        self.quad(
            p(-0.85, -0.11),
            p(-0.47, roof),
            p(0.39, roof),
            p(0.78, -0.11),
            self.black,
        );
        self.quad(
            p(-0.72, -0.17),
            p(-0.42, roof + 0.044),
            p(0.36, roof + 0.044),
            p(0.66, -0.17),
            glass,
        );
        self.quad(
            p(-0.71, -0.16),
            p(0.18, roof + 0.04),
            p(0.38, roof + 0.04),
            p(0.66, -0.16),
            mix(self.blue, self.black, 0.72),
        );
        self.line(p(-0.47, roof), p(0.39, roof), 0.024 * b, self.white);
        for i in 0..7 {
            let u = i as f32 * 0.12 - 0.52;
            self.line(
                p(u, -0.17),
                p(u + 0.16, -0.36),
                b * 0.021,
                alpha(self.white, 0.34),
            );
            self.line(
                p(-0.32 + i as f32 * 0.1, -0.04),
                p(-0.34 + i as f32 * 0.1, 0.12),
                0.044 * b,
                self.black,
            );
        }
        for a in [-1., 1.] {
            self.quad(
                p(a * 1.1, -0.22),
                p(a * 0.72, -0.13),
                p(a * 0.76, 0.19),
                p(a * 1.09, 0.11),
                self.black,
            );
            self.line(p(a * 1.08, -0.22), p(a * 0.74, -0.12), b * 0.026, self.blue);
            let [lx, ly] = p(0.67 * a, -0.02);
            self.glow(lx, ly, 0.69 * b, lamp, 1.6 + self.s.hit);
            self.line(p(0.39 * a, -0.025), p(a * 0.93, -0.045), 0.086 * b, lamp);
            self.line(
                p(0.39 * a, -0.042),
                p(a * 0.93, -0.062),
                0.021 * b,
                self.white,
            );
            self.line(p(0.54 * a, 0.24), p(a * 0.78, 0.18), 0.045 * b, self.blue);
            if side < 0. {
                self.tri(
                    [lx, ly],
                    p(a * 0.38, 1.79),
                    p(a * 1.73, 1.48),
                    alpha(lamp, 0.088 + self.s.hit * 0.12),
                );
            }
        }
        self.line(p(-0.48, 0.3), p(0.48, 0.3), b * 0.022, self.red);
    }
    fn droid(&mut self, x: f32, y: f32, r: f32, j: i32) {
        let c = if j % 2 == 0 { self.red } else { self.blue };
        let p = |a: f32, b: f32| [x + r * a, y - r * b];
        let stride = (self.t * 4.4 + j as f32).sin();
        let shell = mix(self.black, self.white, 0.32);
        let body = if j % 3 == 0 { 0.26 } else { 0.18 };
        for a in [-1., 1.] {
            let knee = p(a * (0.128 + stride * 0.074), 0.24);
            let foot = p(
                a * (0.133 - stride * 0.078),
                0.022 + 0.046 * (stride * a).max(0.),
            );
            for (u, v) in [
                (p(0.076 * a, 0.52), knee),
                (knee, foot),
                (p(body * a, 0.71), p(a * 0.27, 0.41 + 0.091 * stride * a)),
            ] {
                self.line(u, v, r * 0.084, self.black);
                self.line(u, v, r * 0.033, shell);
            }
            self.oval(knee[0], knee[1], r * 0.058, r * 0.057, self.black);
            self.oval(foot[0], foot[1], r * 0.084, r * 0.038, self.black);
        }
        self.quad(
            p(-body, 0.78),
            p(body, 0.78),
            p(0.111, 0.43),
            p(-0.111, 0.43),
            self.black,
        );
        self.line(p(-body, 0.78), p(-0.11, 0.46), r * 0.029, c);
        for m in 0..4 {
            let b = 0.55 + m as f32 * 0.045;
            self.line(p(-0.072, b), p(0.072, b), r * 0.019, shell);
        }
        let top = y - r * 0.89;
        self.line(p(0.07, 0.94), p(0.14, 1.19), r * 0.015, self.black);
        if j % 3 == 1 {
            self.rect(
                x - r * 0.18,
                top - r * 0.112,
                0.36 * r,
                0.22 * r,
                self.black,
            );
        } else {
            self.oval(x, top, r * body * 0.84, r * 0.136, self.black);
        }
        self.glow(x, top, 0.28 * r, c, 1.6);
        self.line(p(-0.101, 0.9), p(0.101, 0.9), r * 0.048, c);
        self.oval(x, top, 0.031 * r, 0.031 * r, self.white);
    }
}
