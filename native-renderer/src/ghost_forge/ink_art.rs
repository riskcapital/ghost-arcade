//! Original moving ink plates. Compose from far to near in a 1000-unit high
//! world. Stable cell ids keep marks attached to their buildings and ridges.
#[path = "ink_flight.rs"]
mod flight;
#[path = "ink_figure.rs"]
mod figure;
#[path = "ink_mesh.rs"]
mod mesh;
#[path = "ink_traffic.rs"]
mod traffic;
use serde_json::Value;
use std::f32::consts::TAU;
type P = [f32; 2];
type C = [u8; 4];
#[repr(C)]
#[derive(Clone, Copy, Debug, bytemuck::Zeroable, bytemuck::Pod, PartialEq)]
pub struct Vertex {
    pub p: P,
    pub c: C,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Spec {
    pub scene: u32,
    pub speed: f32,
    pub grain: f32,
    pub screen: f32,
    pub spread: f32,
    pub contrast: f32,
    seed: i32,
    pan: f32,
    lift: f32,
    zoom: f32,
    roll: f32,
    pub travel: f32,
    depth: f32,
    detail: f32,
    rain: f32,
    wind: f32,
    lamp: f32,
    sweep: f32,
    sun: f32,
    sun_x: f32,
    mist: f32,
    figures: f32,
    cut: f32,
    relief: f32,
    line: f32,
    ink: C,
    paper: C,
    spot: C,
    second: C,
    echo: f32,
    build: f32,
    reach: f32,
    turn: f32,
    stride: f32,
    mask: f32,
    skin: f32,
    fracture: f32,
    key_light: f32,
    cars: f32,
    robots: f32,
    shadows: f32,
    altitude: f32,
    glide: f32,
    warp: f32,
    quake: f32,
    windows: f32,
    ruins: f32,
    spire_size: f32,
    horizon: f32,
    bank: f32,
    crossing: f32,
    flight: f32,
    shrine: f32,
    energy: f32,
    hit: f32,
    tint: f32,
}
impl Spec {
    pub fn read(v: &Value) -> Self {
        let n = |k: &str, d: f32, l: f32, h: f32| {
            v[k].as_f64()
                .map(|x| x as f32)
                .filter(|x| x.is_finite())
                .unwrap_or(d)
                .clamp(l, h)
        };
        let color = |key: &str, d: C| {
            std::array::from_fn(|i| {
                if i == 3 {
                    255
                } else {
                    v[key][i].as_f64().unwrap_or(d[i] as f64) as u8
                }
            })
        };
        Self {
            scene: n("scene", 0., 0., 9.) as u32,
            seed: n("seed", 27., 1., 9999.) as i32,
            speed: n("speed", 1., 0., 4.),
            travel: n("travel", 1., -3., 3.),
            grain: n("grain", 0.4, 0., 1.),
            screen: n("screen", 0.26, 0., 1.),
            spread: n("bleed", 0.32, 0., 1.),
            contrast: n("contrast", 1.1, 0.5, 2.),
            pan: n("cameraX", 0., -1., 1.),
            lift: n("cameraY", 0., -1., 1.),
            zoom: n("zoom", 1., 0.65, 2.8),
            roll: n("cameraRoll", 0., -360., 360.).to_radians(),
            depth: n("depth", 1., 0.2, 2.),
            detail: n("detail", 0.8, 0., 1.),
            rain: n("weather", 0.48, 0., 1.),
            wind: n("wind", 0.2, -1., 1.),
            lamp: n("beams", 0.65, 0., 1.),
            sweep: n("sweep", 1., 0., 3.),
            sun: n("disc", 0.65, 0., 1.5),
            sun_x: n("sunX", 0.18, -1., 1.),
            mist: n("fog", 0.5, 0., 1.),
            figures: n("figures", 0.7, 0., 1.),
            cut: n("cut", 0.8, 0., 1.),
            relief: n("relief", 1., 0.25, 1.7),
            line: n("line", 1., 0.25, 3.),
            ink: color("ink", [4, 4, 7, 255]),
            paper: color("paper", [247, 242, 226, 255]),
            spot: color("accent", [250, 43, 18, 255]),
            second: color("second", [136, 194, 215, 255]),
            echo: n("echo", 0.64, 0., 1.),
            build: n("build", 0.48, 0., 1.),
            reach: n("reach", 0.48, 0., 1.),
            turn: n("turn", 0.45, 0., 1.),
            stride: n("stride", 0.68, 0., 1.),
            mask: n("mask", 0.5, 0., 1.),
            skin: n("skin", 0.95, 0., 1.),
            fracture: n("fracture", 0.26, 0., 1.),
            key_light: n("keyLight", 0.25, -1., 1.),
            cars: n("cars", 0.0, 0., 1.),
            robots: n("robots", 0.0, 0., 1.),
            shadows: n("shadows", 0.9, 0., 1.),
            altitude: n("altitude", 0.46, 0., 1.),
            glide: n("glide", 0.56, 0., 1.),
            warp: n("warp", 0.38, 0., 1.),
            quake: n("quake", 0.75, 0., 1.),
            windows: n("windows", 0.83, 0., 1.),
            ruins: n("ruins", 0.82, 0., 1.),
            spire_size: n("spire_size", 0.68, 0., 1.),
            horizon: n("horizon", 0.7, 0., 1.),
            bank: n("bank", 0.33, 0., 1.),
            crossing: n("crossing", 1.0, 0., 1.),
            flight: n("flight", 0.0, 0., 1.),
            shrine: n("shrine", 0.0, 0., 4.),
            energy: n("energy", 0., 0., 1.),
            hit: n("hit", 0., 0., 1.),
            tint: n("tint", 0., 0., 1.),
        }
    }
}
fn mix(a: C, b: C, t: f32) -> C {
    let s = t.clamp(0., 1.);
    std::array::from_fn(|j| (a[j] as f32 * (1. - s) + b[j] as f32 * s).round() as u8)
}
fn alpha(mut c: C, f: f32) -> C {
    c[3] = (f * 255.) as u8;
    c
}
fn h(i: i32, j: i32) -> f32 {
    let mut a = (i as u32).wrapping_mul(0x9e3779b9) ^ (j as u32).wrapping_mul(0x85ebca6b);
    a ^= a >> 16;
    a = a.wrapping_mul(0x7feb352d);
    a ^= a >> 15;
    a = a.wrapping_mul(0x846ca68b);
    a ^= a >> 16;
    (a >> 8) as f32 / 16777216.
}
fn noise(x: f32, key: i32) -> f32 {
    let i = x.floor() as i32;
    let u = x - x.floor();
    let u = u * u * (3. - 2. * u);
    h(i, key) * (1. - u) + h(i + 1, key) * u
}
struct Plate<'a> {
    v: &'a mut Vec<Vertex>,
    s: &'a Spec,
    t: f32,
    track: f32,
    half: f32,
    top: f32,
    bot: f32,
    black: C,
    white: C,
    red: C,
    blue: C,
}
impl Plate<'_> {
    fn wash(&self, t: f32) -> C {
        mix(self.black, self.white, t)
    }
    fn tri(&mut self, a: P, b: P, c: P, color: C) {
        self.v.extend([a, b, c].map(|p| Vertex { p, c: color }));
    }
    fn quad(&mut self, a: P, b: P, c: P, d: P, color: C) {
        self.tri(a, b, c, color);
        self.tri(c, d, a, color);
    }
    fn rect(&mut self, x: f32, y: f32, w: f32, height: f32, c: C) {
        self.quad([x, y], [x + w, y], [x + w, y + height], [x, y + height], c);
    }
    fn fade(&mut self, x: f32, y: f32, w: f32, height: f32, a: C, b: C) {
        let p = Vertex { p: [x, y], c: a };
        let q = Vertex {
            p: [x + w, y],
            c: a,
        };
        let r = Vertex {
            p: [x + w, y + height],
            c: b,
        };
        let s = Vertex {
            p: [x, y + height],
            c: b,
        };
        self.v.extend([p, q, r, r, s, p])
    }
    fn line(&mut self, [x, y]: P, [u, v]: P, w: f32, c: C) {
        let dx = u - x;
        let dy = v - y;
        let k = 0.5 * w * self.s.line / (dx * dx + dy * dy).max(0.0001).sqrt();
        let a = dy * k;
        let b = dx * k;
        self.quad(
            [x - a, y + b],
            [u - a, v + b],
            [u + a, v - b],
            [x + a, y - b],
            c,
        );
    }
    fn oval(&mut self, x: f32, y: f32, r: f32, b: f32, c: C) {
        let count = ((r.abs() + b.abs()) * 0.28).clamp(9., 84.) as i32;
        let mut prev = [x + r, y];
        for j in 1..=count {
            let (sn, cs) = (TAU * j as f32 / count as f32).sin_cos();
            let p = [x + cs * r, y + sn * b];
            self.tri([x, y], prev, p, c);
            prev = p;
        }
    }
    fn glow(&mut self, x: f32, y: f32, r: f32, c: C, g: f32) {
        for (a, b) in [(1., 0.045), (0.72, 0.055), (0.46, 0.085), (0.23, 0.14)] {
            self.oval(x, y, r * a, r * a, alpha(c, g * b))
        }
    }
    fn cable(&mut self, a: P, b: P, sag: f32, w: f32, c: C) {
        let mut prev = a;
        for i in 1..=15 {
            let t = i as f32 / 15.;
            let p = [
                a[0] + (b[0] - a[0]) * t,
                a[1] + (b[1] - a[1]) * t + sag * 4. * t * (1. - t),
            ];
            self.line(prev, p, w, c);
            prev = p;
        }
    }
    // Cones taper in opacity as well as width. Occlusion comes from the
    // next ridge or roof plate rather than a screen-wide additive flash.
    fn beam(&mut self, x: f32, y: f32, k: f32, dir: f32, c: C) {
        let g = self.s.lamp * (0.54 + self.s.energy * 0.58 + self.s.hit * 0.34);
        if g <= 0. {
            return;
        }
        let a = dir + 0.42 * (self.t * self.s.sweep * 0.41 + k).sin();
        let (sn, cs) = a.sin_cos();
        let len = 2200.;
        for (w, m) in [(0.20, 0.07), (0.128, 0.13), (0.105, 0.21), (0.04, 0.055)] {
            let b = w * (0.7 + self.s.energy * 0.65);
            let end = |j: f32| Vertex {
                p: [x + len * (sn + j * b * cs), y - len * (cs - j * b * sn)],
                c: alpha(c, 0.),
            };
            self.v.extend([
                Vertex {
                    p: [x, y],
                    c: alpha(c, g * m),
                },
                end(-1.),
                end(1.),
            ]);
        }
        self.glow(x, y, 54., c, g);
        self.oval(x, y, 4. + self.s.hit * 5., 3., c)
    }
    fn weather(&mut self) {
        let s = self.s;
        let count = (s.rain * 1450. * self.half * 0.001 * (self.bot - self.top) * 0.001) as i32;
        for i in 0..count {
            let j = i + s.seed;
            let a = h(j, 91);
            let r = 0.18 + 0.82 * a * a;
            let span = self.bot - self.top + 140.;
            let w = self.half * 2. + 120.;
            let y = self.top - 70.
                + (h(j, 92) * span + self.t * r * if s.scene < 2 { 820. } else { 125. })
                    .rem_euclid(span);
            let x = -w * 0.5 + (h(j, 93) * w + self.t * s.wind * 350. * r).rem_euclid(w);
            let l = if s.scene < 2 { r * 46. } else { r * 4. };
            self.line(
                [x, y],
                [x + l * s.wind, y + l],
                0.5 + r,
                alpha(self.white, (0.09 + 0.33 * h(j, 94)) * r),
            );
        }
    }
}

pub fn draw(v: &mut Vec<Vertex>, s: &Spec, t: f32, aspect: f32) {
    draw_at(v, s, t, t * s.travel, aspect);
}
pub fn draw_at(v: &mut Vec<Vertex>, s: &Spec, t: f32, track: f32, aspect: f32) {
    v.clear();
    let aspect = aspect.clamp(0.1, 6.);
    let (sn, cs) = s.roll.sin_cos();
    let scale = 500. / s.zoom;
    let half = scale * (aspect * cs.abs() + sn.abs()) + s.pan.abs() * 350. + 5.;
    let high = scale * (aspect * sn.abs() + cs.abs()) + s.lift.abs() * 300. + 5.;
    let mut plate = Plate {
        v,
        s,
        t,
        track,
        half,
        top: 500. - high,
        bot: 500. + high,
        black: s.ink,
        white: s.paper,
        red: mix(s.spot, s.second, s.tint),
        blue: mix(s.second, s.spot, s.tint * 0.65),
    };
    match s.scene {
        9 => plate.figure(),
        0 => plate.roofs(),
        1 => plate.market(),
        4 if s.flight < 0.5 => plate.wire_range(),
        _ if s.flight >= 0.5 => plate.fly(),
        4 => plate.wire_range(),
        _ => plate.range(),
    }
    plate.weather();
    for vert in v {
        let [x, y] = vert.p;
        let x = x - 350. * s.pan;
        let y = y - 500. - 300. * s.lift;
        vert.p = [
            (x * cs - y * sn) / (scale * aspect),
            -(x * sn + y * cs) / scale,
        ]
    }
}
impl Plate<'_> {
    fn roofs(&mut self) {
        let s = self.s;
        let w = self.half;
        self.fade(
            -w,
            self.top,
            2. * w,
            710. - self.top,
            self.black,
            self.wash(0.64),
        );
        self.rect(-w, 709., 2. * w, self.bot - 709., self.wash(0.64));
        let moon = s.sun_x * w.min(900.);
        self.glow(moon, 287., 415. * s.sun, self.white, 0.9);
        self.oval(moon, 287., 164. * s.sun, 164. * s.sun, self.wash(0.91));
        for l in 0..4 {
            let k = [0.44, 0.76, 1.18, 1.86][l];
            let stride = 173. * k;
            let shift = self.track * [8., 19., 47., 102.][l] * s.depth;
            let start = ((shift - w) / stride).floor() as i32 - 1;
            let stop = ((shift + w) / stride).ceil() as i32 + 1;
            for i in start..stop {
                let j = i + 791 * l as i32 + s.seed * 13;
                let x = i as f32 * stride - shift;
                let b = stride * (0.65 + 0.42 * h(j, 2));
                let y = 590. + l as f32 * 53. - (220. + 240. * h(j, 3)) * s.relief
                    + 88. * (i as f32 * 1.8).sin();
                let y = if l == 3 && h(j, 4) < 0.52 {
                    y + 225.
                } else {
                    y
                };
                if x + b < -w - 10. || x > w + 10. {
                    continue;
                }
                self.tower(x, y, b, k, j, l);
                if (l == 1 || l == 2) && i.rem_euclid(3) == 0 {
                    self.beam(
                        x + 0.5 * b,
                        y,
                        j as f32,
                        if i % 2 == 0 { 0.68 } else { -0.68 },
                        self.white,
                    );
                }
            }
            if l < 3 {
                self.fade(
                    -w,
                    235.,
                    2. * w,
                    560.,
                    alpha(self.white, 0.),
                    alpha(self.white, s.mist * 0.61),
                );
            }
        }
        let offset = (self.track * 182. * s.depth).rem_euclid(192.);
        let roof = 813. + 12. * (self.t * 0.3).sin();
        self.rect(-w, roof, w * 2., self.bot - roof + 2., self.black);
        for i in -((w / 192.) as i32 + 2)..=(w / 192.) as i32 + 2 {
            let x = i as f32 * 192. - offset;
            self.rect(x, roof - 118., 8., 120., self.black);
            self.rect(x + 7., roof - 117., 1.4, 106., self.wash(0.45));
            self.line([x, roof + 2.], [x - 190., roof + 120.], 5., self.wash(0.17));
            for j in 0..9 {
                self.line(
                    [x + 18. * j as f32, roof + 5.],
                    [x + 18. * j as f32 - 60., roof + 39.],
                    1.,
                    self.wash(0.19),
                )
            }
        }
        for (y, b) in [(110., 6.), (43., 3.), (2., 5.)] {
            self.rect(-w, roof - y, 2. * w, b, self.black);
            self.rect(-w, roof - y, 2. * w, 1., self.wash(0.5));
        }
        // Foreground water towers and their cross bracing share the rail's dolly.
        let track = self.track * 182. * s.depth;
        for i in -((w / 1340.) as i32 + 2)..=(w / 1340.) as i32 + 2 {
            let x = i as f32 * 1340. - track.rem_euclid(1340.) - 577.;
            if x.abs() > w + 240. {
                continue;
            }
            for sign in [-1., 1.] {
                self.line(
                    [x + sign * 66., roof - 203.],
                    [x + sign * 89., roof + 10.],
                    13.,
                    self.black,
                );
                self.line(
                    [x + sign * 66., roof - 196.],
                    [x - sign * 89., roof - 5.],
                    5.,
                    self.black,
                );
            }
            self.rect(x - 111., roof - 403., 222., 209., self.black);
            self.tri(
                [x - 132., roof - 401.],
                [x, roof - 474.],
                [x + 132., roof - 401.],
                self.black,
            );
            self.line(
                [x, roof - 474.],
                [x + 132., roof - 401.],
                2.,
                self.wash(0.72),
            );
            for j in 0..6 {
                self.rect(
                    x - 110.,
                    roof - 395. + 37. * j as f32,
                    220.,
                    2.,
                    self.wash(0.14),
                );
            }
            for j in 0..26 {
                self.rect(
                    x + 109. - j as f32 * 2.,
                    roof - 398.,
                    1.,
                    197.,
                    self.wash(0.45 / (1. + j as f32 * 0.2)),
                );
            }
            self.glow(x, roof - 475., 35., self.red, 0.85 + s.hit);
            self.oval(x, roof - 475., 4., 4., self.red);
        }
    }
    fn tower(&mut self, x: f32, y: f32, w: f32, k: f32, j: i32, layer: usize) {
        let s = self.s;
        let d = layer as f32;
        let wall = self.wash(0.022 + 0.045 * (3. - d) + 0.06 * h(j, 4));
        let side = self.wash(0.016 + 0.03 * (3. - d));
        let b = w * (0.17 + h(j, 23) * 0.21);
        let edge = self.wash(0.21 + 0.27 * h(j, 8));
        let crown = if h(j, 10) < 0.35 { 3 } else { 1 };
        let yy = y - (crown - 1) as f32 * k * 32.;
        self.line(
            [x + w * 0.53, y],
            [x + w * 0.53, yy - 70. * k],
            2. * k,
            side,
        );
        if crown == 3 {
            self.tri(
                [x + w * 0.32, yy],
                [x + w * 0.53, yy - k * 65.],
                [x + w * 0.74, yy],
                edge,
            );
            for r in 0..7 {
                self.line(
                    [x + w * (0.34 + 0.06 * r as f32), yy],
                    [x + w * 0.53, yy - k * 65.],
                    1.6 * k,
                    side,
                );
            }
        }
        if h(j, 6) > 0.56 {
            self.oval(x + w * 0.53, yy - 70. * k, k * 2., k * 2., self.red)
        }
        for r in (0..crown).rev() {
            let off = r as f32 * w * 0.135;
            let top = y - 32. * k * r as f32;
            self.rect(x + off, top, w - off * 2., 36. * k, wall);
            self.rect(x + off, top, w - off * 2., 1.45 * k, edge);
            self.rect(x + off, top, b * 0.79, 36. * k, side);
            if r > 0 {
                for m in 0..6 {
                    self.rect(
                        x + b * 0.8 + off + (w - off * 2. - b * 0.8) * m as f32 / 6.,
                        top + 5. * k,
                        k * 2.,
                        k * 20.,
                        self.wash(0.72),
                    )
                }
            }
        }
        self.rect(x, y, w, 1150. - y, wall);
        self.rect(x, y, b, 1150. - y, side);
        self.rect(x + b, y, 1.25 * k, 1150. - y, edge);
        self.rect(x, y, w, 2. * k, edge);
        let pitch = if layer == 0 {
            26. * k
        } else {
            (16. + 7. * h(j, 28)) * k
        };
        let cols = ((w - b) / pitch).floor().max(2.) as i32;
        let step = (w - b) / cols as f32;
        for m in 0..cols {
            let u = x + b + m as f32 * step;
            if u > self.half || u + step < -self.half {
                continue;
            }
            self.rect(u, y, k * 1.3, 1110. - y, side);
            if layer > 1 {
                self.rect(u + 2. * k, y, 1., 1110. - y, edge);
            }
            let rows = ((829. - y) / pitch) as i32;
            let z = j * 73 + m;
            for r in 0..rows {
                let v = y + pitch * (r as f32 + 0.6);
                if v < self.top - 40. {
                    continue;
                }
                let lit = h(z, r + 9);
                let f = h(j, r + 52);
                if lit > 0.29 + s.detail * 0.38 || f < 0.08 {
                    continue;
                }
                let pulse = 0.5 + 0.5 * (self.t * 0.63 + f * 12.).sin();
                let wave = self.circuit(j, r, m);
                let power = if lit < 0.285 {
                    0.33 + 0.4 * f + 0.12 * pulse + wave * 0.76
                } else {
                    0.075 + 0.13 * lit + wave * 0.93
                };
                let c = if (h(j, 51) < 0.105 && r % 6 == 2) || (wave > 0.38 && h(j, r + 19) < 0.32)
                {
                    mix(self.black, self.red, power)
                } else {
                    self.wash(power)
                };
                self.rect(u + step * 0.18, v, step * 0.64, pitch * 0.55, c);
                if layer >= 2 {
                    self.rect(u + step * 0.51, v, 1.65, pitch * 0.55, wall);
                    self.rect(u + step * 0.18, v + pitch * 0.11, step * 0.64, 1.4, wall);
                    self.rect(u, v + pitch * 0.69, step, 1.2, edge);
                }
            }
        }
        if layer >= 2 {
            for r in 0..32 {
                let u = x + h(j, r + 50) * b;
                self.rect(
                    u,
                    y,
                    h(j, r) * k,
                    75. + 550. * h(j, r + 8),
                    alpha(edge, 0.29),
                );
            }
            if h(j, 7) < 0.33 && s.cut > 0.0 {
                self.sign(
                    x + 2.,
                    y + k * 55.,
                    b * 0.8,
                    k * 97.,
                    j,
                    mix(side, self.red, s.cut),
                )
            }
        }
    }
    // A bespoke modular alphabet made from segments, counters and slash marks.
    fn sign(&mut self, x: f32, y: f32, w: f32, b: f32, j: i32, c: C) {
        self.rect(x - 3., y - 3., w + 6., b + 6., self.black);
        self.rect(x, y, w, b, c);
        self.rect(x + 1.8, y + 1.8, w - 3.6, b - 3.6, self.black);
        let n = (b / w).round().clamp(1., 8.) as i32;
        let r = (b / n as f32).min(w) * 0.33;
        for i in 0..n {
            let a = x + w * 0.5;
            let v = y + b * (i as f32 + 0.5) / n as f32;
            let bits = (h(j, i + 19) * 127.) as u32 | 9;
            let lines = [
                (-1., -1., 1., -1.),
                (-1., 0., 1., 0.),
                (-1., 1., 1., 1.),
                (-1., -1., -1., 1.),
                (1., -1., 1., 1.),
                (0., -1., 0., 1.),
                (1., -1., -1., 1.),
            ];
            for (m, (x1, y1, x2, y2)) in lines.into_iter().enumerate() {
                if bits & (1 << m) != 0 {
                    self.line(
                        [a + x1 * r, v + y1 * r],
                        [a + x2 * r, v + y2 * r],
                        r * 0.19,
                        c,
                    )
                }
            }
        }
    }
}
impl Plate<'_> {
    fn market(&mut self) {
        let w = self.half;
        let s = self.s;
        let vx = 70. * (self.t * 0.19).sin() * s.depth;
        let vy = 583.;
        self.fade(
            -w,
            self.top,
            2. * w,
            vy - self.top,
            self.wash(0.18),
            self.blue,
        );
        self.fade(-w, vy, 2. * w, self.bot - vy, self.wash(0.27), self.black);
        for i in -12i32..13 {
            let j = s.seed + i;
            let x = i as f32 * 32. + vx;
            let y = 148. + h(j, 137) * 363.;
            self.rect(x, y, 31., vy - y, self.wash(0.19 + 0.22 * h(j, 72)));
            for r in 0..((vy - y) / 9.) as i32 {
                self.rect(
                    x,
                    y + r as f32 * 9.,
                    27.,
                    3.,
                    alpha(self.white, h(j, r) * 0.42),
                );
            }
        }
        self.glow(vx, vy - 94., 330., self.white, s.mist * 1.7);
        self.beam(vx - 86., vy, 2., 0.16, self.white);
        self.beam(vx + 89., vy, 5., -0.15, self.blue);
        // Street cells cross the near clip plane only after leaving the frame.
        let road = self.track * 0.46 * s.depth;
        for n in (0..=26).rev() {
            let z = n as f32 - road.rem_euclid(1.);
            // Project each subdivision separately. Interpolation in screen
            // space would make windows and hanging signs slide on approach.
            let project = |a: f32| 970. / (z + 1. - a).max(0.08);
            let near = project(1.);
            let far = 970. / (z + 1.);
            if far * 0.62 > w + vx.abs() + 120. {
                continue;
            }
            for sign in [-1., 1.] {
                let j = (n + road.floor() as i32) * 17 + sign as i32 * 337 + s.seed;
                let x = |a: f32| vx + sign * a;
                let point = |r: f32, y: f32| [x(r), vy + r * y];
                let wall = self.wash(0.025 + 0.09 * h(j, 51) + z * 0.011);
                let stroke = mix(self.blue, self.white, h(j, 58));
                let neon = if h(j, 19) < 0.53 {
                    self.red
                } else if h(j, 19) < 0.79 {
                    self.blue
                } else {
                    self.white
                };
                let top = -s.relief * (1.6 + 6. * h(j, 84));
                let strip = |p: &mut Self, a: f32, b: f32, u: f32, v: f32, c: C| {
                    p.quad(point(a, u), point(b, u), point(b, v), point(a, v), c)
                };
                strip(self, near, far, top, 0.29, wall);
                let weight = (far * 0.003).clamp(0.65, 3.6);
                let cols = if h(j, 44) > 0.5 { 7 } else { 5 };
                let floor_h = 0.195;
                for r in 0..((-top / floor_h) as i32).min(26) {
                    let y = -0.21 - r as f32 * floor_h;
                    if vy + y * far < self.top - 90. {
                        break;
                    }
                    self.line(point(near, y), point(far, y), weight, alpha(stroke, 0.45));
                    if z > 11. && r % 2 == 0 {
                        continue;
                    }
                    for i in 0..cols {
                        let a = project((i as f32 + 0.09) / cols as f32);
                        let b = project((i as f32 + 0.85) / cols as f32);
                        if a > w + vx.abs() {
                            continue;
                        }
                        let g = h(j * 13 + i, r + 13);
                        let wave = self.circuit(j, r, i);
                        strip(
                            self,
                            a,
                            b,
                            y - 0.15,
                            y - 0.035,
                            if g < 0.12 {
                                saturate(neon, 0.51 + wave * 0.48)
                            } else {
                                mix(self.black, neon, wave)
                            },
                        );
                        if z < 7. {
                            self.line(
                                point(a, y - 0.156),
                                point(a, y - 0.025),
                                weight,
                                alpha(stroke, 0.62),
                            );
                            self.line(
                                point(a, y - 0.105),
                                point(b, y - 0.105),
                                weight * 0.62,
                                alpha(stroke, 0.55),
                            );
                            self.line(
                                point(a, y - 0.025),
                                point(b, y - 0.025),
                                weight,
                                alpha(stroke, 0.35),
                            );
                        }
                    }
                }
                strip(self, near, far, -0.19, 0.29, self.black);
                strip(self, near, far, -0.15, -0.033, neon);
                strip(self, near, far, -0.14, -0.131, self.black);
                strip(self, near, far, 0.005, 0.27, mix(neon, self.black, 0.28));
                for i in 0..9 {
                    let a = project(i as f32 / 9.);
                    if a > w + vx.abs() + 100. {
                        continue;
                    }
                    let b = project((i as f32 + 0.96) / 9.);
                    let color = mix(neon, self.white, h(j, i + 24) * 0.6);
                    strip(
                        self,
                        a,
                        b,
                        0.02,
                        0.25,
                        mix(color, self.black, h(j, i + 33) * 0.74),
                    );
                    strip(self, a, b, -0.128, -0.052, mix(neon, self.black, 0.84));
                    for m in 0..5 {
                        let y = -0.118 + m as f32 * 0.013;
                        if h(j * 11 + i, m) > 0.32 {
                            strip(self, a, b, y, y + 0.005, color);
                        }
                    }
                    if h(j, 55 + i) > 0.46 {
                        for m in 0..11 {
                            let y = 0.03 + m as f32 * 0.02;
                            strip(self, a, b, y, y + 0.005, alpha(self.black, 0.76));
                        }
                    } else {
                        strip(self, a, b, 0.037, 0.046, self.black);
                        strip(self, a, b, 0.13, 0.14, self.black);
                        strip(self, a, b, 0.167, 0.249, alpha(self.black, 0.6));
                    }
                    if z < 5. && h(j, i + 73) < s.figures * 0.7 {
                        let u = x(a * 0.95);
                        let foot = vy + a * 0.30;
                        let size = a * (0.10 + 0.08 * h(j, i + 105));
                        self.oval(u, foot - size, size * 0.104, size * 0.135, self.black);
                        self.oval(u, foot - size * 0.62, size * 0.18, size * 0.32, self.black);
                        for dir in [-1., 1.] {
                            self.line(
                                [u, foot - size * 0.5],
                                [u + dir * size * 0.12, foot],
                                size * 0.105,
                                self.black,
                            );
                        }
                    }
                    self.line(point(a, -0.016), point(a, 0.29), weight * 2., self.black);
                    self.line(point(a, -0.128), point(a, -0.05), weight, wall);
                }
                // Broken vertical streaks in wet paving, with a dry band at the curb.
                self.line(
                    point(near, 0.30),
                    point(far, 0.30),
                    weight * 1.5,
                    self.white,
                );
                for i in 0..(86. * s.detail) as i32 {
                    let r = project(h(j, i + 4));
                    let y = vy + r * (0.32 + h(j, i + 47) * 0.51);
                    self.rect(
                        x(r),
                        y,
                        -sign * r * h(j, i + 44) * 0.5,
                        weight * 1.42,
                        alpha(neon, h(j, i + 34) * 0.64),
                    );
                }
                if z < 12. {
                    // A stepped awning with a scalloped fringe and angled struts.
                    let awning = |u: f32| [x(u * 0.86), vy - u * 0.005];
                    self.quad(
                        point(far, -0.035),
                        point(near, -0.035),
                        awning(near),
                        awning(far),
                        mix(neon, self.black, 0.42),
                    );
                    self.line(awning(near), awning(far), weight * 4., self.black);
                    for m in 0..12 {
                        let u = project(m as f32 / 12.);
                        self.line(point(u, -0.035), awning(u), weight * 1.6, wall);
                        self.line(awning(u), [x(u * 0.86), vy + u * 0.016], weight * 1.5, neon);
                    }
                    for m in 0..3 {
                        let u = project(0.13 + 0.38 * m as f32);
                        let y = vy - u * (0.17 + 0.34 * m as f32 + h(j, m + 12) * 0.29);
                        let e = u * (0.103 + h(j, m) * 0.186) * s.cut;
                        let b = e * (1.36 + h(j, m + 30) * 2.48);
                        if e < 3. || u - e > w + vx.abs() + 20. {
                            continue;
                        }
                        let a = x(u - sign.abs() * e * 0.94);
                        let left = a.min(x(u));
                        let c = if m == 0 {
                            neon
                        } else if m == 1 {
                            self.red
                        } else {
                            stroke
                        };
                        self.line([x(u), y - 8.], [a, y - 8.], 2., self.black);
                        self.line([a, y - 8.], [a, y + 12.], 2., self.black);
                        self.glow(a, y, e * 1.25, c, 0.8 + s.energy);
                        if h(j, 22 + m) < 0.68 {
                            self.sign(left, y, e, b, j + m, mix(c, self.white, s.hit * 0.38));
                        } else {
                            let cx = left + e * 0.5;
                            self.oval(cx, y, e * 0.6, e * 0.6, self.black);
                            self.oval(cx, y, e * 0.54, e * 0.54, c);
                            self.oval(cx, y, e * 0.48, e * 0.48, self.black);
                            self.oval(cx, y, e * 0.37, e * 0.37, c);
                            self.line(
                                [cx - 0.6 * e, y + 0.27 * e],
                                [cx + 0.6 * e, y - 0.27 * e],
                                e * 0.17,
                                self.black,
                            );
                        }
                    }
                    if sign > 0. && j % 3 != 0 {
                        for i in 0..3 {
                            let v = vy - far * (0.85 + 0.05 * i as f32 + h(j, 86));
                            self.cable(
                                [vx - far, v],
                                [vx + far, v - 92.],
                                far * (0.22 + h(j, i) * 0.26),
                                1.5,
                                self.black,
                            );
                        }
                    }
                }
                if z > 5. {
                    self.fade(
                        vx - near,
                        vy - near * 0.8,
                        2. * near,
                        near * 1.1,
                        alpha(self.white, 0.),
                        alpha(self.blue, 0.09 * s.mist),
                    );
                }
            }
        }
        if s.cars > 0. || s.robots > 0. {
            self.traffic(vx, vy, road);
        }
        if s.figures <= 0. {
            return;
        }
        // Hand-inked umbrella canopies. Every walking figure owns its stride.
        for row in 0..15 {
            let a = (row as f32 / 14.).powi(2);
            let y = vy + 25. + a * 472.;
            let r = 15. + a * 128.;
            let count = (10. - a * 5.) as i32;
            for i in -count..=count {
                let j = row * 101 + i + s.seed;
                if h(j, 99) > s.figures {
                    continue;
                }
                let phase = self.t * (2. + h(j, 23)) + j as f32;
                let u = vx + (i as f32 + h(j, 15) - 0.5) * r * 1.38 + phase.sin() * r * 0.08;
                let v = y + r * (h(j, 97) * 0.6 + 0.035 * (phase * 2.).sin());
                self.umbrella(u, v, r, j);
            }
        }
    }
    fn umbrella(&mut self, x: f32, y: f32, r: f32, j: i32) {
        let c = if h(j, 31) < 0.113 {
            self.red
        } else {
            mix(self.black, self.blue, 0.08 + 0.31 * h(j, 171))
        };
        let pole = [x, y - r * 0.16];
        let feet = y + r * 2.58;
        self.oval(x, y + r * 0.56, r * 0.19, r * 0.27, self.black);
        self.oval(x, y + r * 1.2, r * 0.41, r * 0.64, self.black);
        for dir in [-1., 1.] {
            let stride = (self.t * 3.7 + j as f32).sin();
            self.line(
                [x + dir * r * 0.14, y + r * 1.48],
                [x + dir * r * (0.14 + stride * 0.16), feet],
                r * 0.145,
                self.black,
            );
        }
        if h(j, 191) < 0.14 {
            return;
        }
        self.line(pole, [x, y + r * 1.1], 1.8, self.black);
        for i in -5..5 {
            let edge = |m: i32| {
                let u = m as f32 * 0.2;
                [x + u * r, y + r * (0.31 + 0.16 * u * u)]
            };
            let l = edge(i);
            let a = edge(i + 1);
            let mid = [(l[0] + a[0]) * 0.5, (l[1] + a[1]) * 0.5 - r * 0.051];
            let rib = |pt: P| {
                [
                    (pt[0] - x) * 0.7 + x,
                    y - r * 0.15 + (pt[0] - x).abs() * 0.17,
                ]
            };
            let col = mix(c, self.black, 0.078 * (i + 5) as f32);
            self.tri(pole, rib(l), rib(a), col);
            self.quad(rib(l), l, mid, rib(a), col);
            self.tri(rib(a), mid, a, col);
            self.line(rib(l), rib(a), 0.92, alpha(self.white, 0.44));
            self.line(rib(l), l, 0.9, alpha(self.white, 0.17));
        }
    }
}
fn saturate(mut c: C, t: f32) -> C {
    for n in &mut c[..3] {
        *n = (*n as f32 * t) as u8;
    }
    c
}
impl Plate<'_> {
    fn range(&mut self) {
        let s = self.s;
        let w = self.half;
        let desert = matches!(s.scene, 3 | 7 | 8);
        let sky = if desert { self.red } else { self.wash(0.82) };
        self.fade(
            -w,
            self.top,
            w * 2.,
            650. - self.top,
            if desert {
                mix(self.black, self.red, 0.55)
            } else {
                self.wash(0.075)
            },
            sky,
        );
        self.rect(-w, 649., w * 2., self.bot - 649., sky);
        let x = w.min(900.) * s.sun_x;
        let y = 328.;
        let r = s.sun * 226. * (1. + s.energy * 0.12);
        if r > 1. {
            self.glow(x, y, r * 1.6, self.white, 0.8 + s.energy);
            self.oval(x, y, r, r, self.white);
            if desert {
                self.oval(x - r * 0.25, y - r * 0.23, r * 0.81, r * 0.81, self.black);
            }
            for j in 0..27 {
                let yy = r * (0.95 - h(j, s.seed) * 0.91);
                let d = (r * r - yy * yy).sqrt();
                self.rect(
                    x - d - 0.4,
                    y + yy,
                    2. * d + 0.8,
                    1. + h(j, 451) * 5.,
                    alpha(sky, 0.69),
                )
            }
        }
        for i in 0..124 {
            let u = h(i, s.seed + 4) * 2.;
            let v = h(i, s.seed + 5) * 462.;
            let x = (u * w + self.t * s.wind * 22.).rem_euclid(w * 2. + 350.) - w - 350.;
            self.rect(
                x,
                v,
                360. * h(i, s.seed + 6),
                h(i, 17) * 3. + 0.5,
                alpha(self.white, s.mist * 0.25),
            );
        }
        for l in 0..6 {
            let a = l as f32;
            let key = s.seed + l * 121;
            let shift = self.track * s.depth * (4. + a * a * 4.);
            let pitch = if desert {
                10. - s.detail * 6.
            } else {
                8. - s.detail * 4.
            };
            let base = 424. + a * 103.;
            let scale = if desert { 0.81 } else { 1. };
            let col = mix(self.black, sky, (5. - a) * 0.127);
            let sunlit = mix(col, self.white, if desert { 0.19 } else { 0.67 });
            let n = ((w + shift) / pitch).ceil() as i32;
            let first = ((shift - w) / pitch).floor() as i32 - 1;
            let t = self.t;
            let ridge = |i: i32| {
                let x = i as f32 * pitch;
                let tri = |v: f32| 1. - (2. * v - 1.).abs();
                let h = tri(noise(x / 520., key)) * 0.57
                    + tri(noise(x / 201., key + 1)) * 0.25
                    + tri(noise(x / 68., key + 2)) * 0.104
                    + noise(x / 28., key + 3) * 0.07
                    + h(i, key + 4) * 0.035;
                let h = if desert {
                    let terrace = noise(x / 466., key) * 3.2 + noise(x / 164., key + 1) * 0.72;
                    let lip = ((terrace.fract() - 0.39) * 6.).clamp(0., 1.);
                    (terrace.floor() + lip * lip * (3. - 2. * lip)) * 0.204 + h * 0.093
                } else {
                    h
                };
                [
                    x - shift,
                    base + (125. - h * 405.) * scale * s.relief
                        + (14. + s.warp * 31. + s.quake * s.energy * 68.)
                            * (x * 0.005 + t * 0.49 + a).sin()
                        + s.quake * s.hit * 38. * (x * 0.014 - t * 1.8 + a).cos(),
                ]
            };
            if l == 2 || l == 4 {
                let stride = 900.;
                let start = ((shift - w) / stride).floor() as i32 - 1;
                for j in start..=start + (w * 2. / stride) as i32 + 3 {
                    let x = j as f32 * stride - shift + 325.;
                    let y = base - 76.;
                    self.beam(
                        x,
                        y,
                        j as f32 * 31. + a,
                        if j % 2 == 0 { 0.57 } else { -0.6 },
                        self.white,
                    );
                    if s.shrine > 0.5 && h(j, key) < s.ruins {
                        self.temple(x, y, 0.42 + a * 0.13, key + j, self.black);
                    } else if desert && s.shrine < 0.5 && h(j, key) < s.ruins {
                        self.spire(
                            x,
                            y,
                            (0.52 + a * 0.16) * (0.45 + 0.85 * s.spire_size),
                            key + j,
                        );
                    }
                }
            }
            // Rock faces are long, sheared slivers taken from the actual skyline.
            // An unbroken silhouette pass closes the valley under the engraved strokes.
            let mut p = ridge(first);
            for i in first + 1..=n {
                let q = ridge(i);
                self.quad(p, q, [q[0], self.bot + 400.], [p[0], self.bot + 400.], col);
                p = q;
            }
            let mut p = ridge(first);
            for i in first + 1..=n {
                let q = ridge(i);
                let z = h(i, key + 33);
                let face = (ridge(i + 3)[1] - ridge(i - 3)[1]) / pitch;
                let b = if desert {
                    [p[0] - z * 7., p[1] + 28. + z * 103.]
                } else {
                    [
                        p[0] - 13. - 37. * z + 12. * noise(i as f32 / 12., key),
                        p[1] + 45. + z * 148.,
                    ]
                };
                if face < -0.2 && l < 5 {
                    self.tri(p, q, b, mix(col, sunlit, (0.26 - face * 0.037) * z * s.cut));
                    if z > 0.62 {
                        self.line(p, b, 0.65, alpha(self.white, 0.26 * s.cut));
                    }
                } else if z < 0.5 {
                    self.line(
                        p,
                        [p[0] + z * 43., p[1] + z * 165.],
                        0.9,
                        alpha(self.black, 0.35),
                    );
                }
                self.line(
                    p,
                    q,
                    if desert { 1.4 } else { 0.95 },
                    if face < 0. { sunlit } else { self.black },
                );
                if l >= 3 && !desert && z < 0.43 * s.detail {
                    self.pine(p[0], p[1] + 3., (a - 2.) * (5. + 28. * h(i, key + 81)), col);
                }
                p = q;
            }
            if l < 5 {
                self.fade(
                    -w,
                    base - 152.,
                    2. * w,
                    204.,
                    alpha(sky, 0.),
                    alpha(sky, s.mist * 0.55),
                );
                self.fade(
                    -w,
                    base + 52.,
                    2. * w,
                    160.,
                    alpha(sky, s.mist * 0.55),
                    alpha(sky, 0.),
                );
            }
            if l == 3 && !desert && s.crossing > 0.5 {
                self.viaduct(684., shift);
            }
        }
    }
    fn pine(&mut self, x: f32, y: f32, b: f32, c: C) {
        self.line([x, y], [x, y - b], 1., c);
        for i in 1..5 {
            let w = b * (0.04 + i as f32 * 0.024);
            let v = y - b + i as f32 * b * 0.185;
            self.tri([x - w, v], [x, v - b * 0.35], [x + w, v], c);
        }
    }
    fn spire(&mut self, x: f32, y: f32, k: f32, j: i32) {
        let t = y - (178. + 190. * h(j, 51)) * k;
        let w = 67. * k;
        self.quad(
            [x - w, y + 254.],
            [x - w * 0.58, t + 24.],
            [x + w * 0.41, t],
            [x + w, y + 254.],
            self.black,
        );
        self.tri(
            [x + w * 0.41, t],
            [x + w * 0.75, y + 240.],
            [x + w * 0.04, t + 90.],
            self.wash(0.22),
        );
        for i in 0..14 {
            self.line(
                [x - w * 0.58, t + 24. + i as f32 * 7.],
                [x + w * 0.41, t + i as f32 * 7.],
                1.,
                alpha(self.white, 0.41),
            );
        }
        self.rect(x - w * 0.25, t + 53., w * 0.23, 96. * k, self.red);
        self.line([x, t + 12.], [x, t - 52.], 1., self.black);
        self.beam(x, t - 51., j as f32, 0.86, self.blue);
    }
    fn viaduct(&mut self, y: f32, shift: f32) {
        let w = self.half;
        let c = self.wash(0.042);
        self.rect(-w, y, 2. * w, 13., c);
        self.rect(-w, y - 7., 2. * w, 1.4, c);
        for i in -((w / 116.) as i32 + 2)..=(w / 116.) as i32 + 2 {
            let x = i as f32 * 116. - shift.rem_euclid(116.);
            self.rect(x - 6., y, 12., 492., c);
            for sign in [-1., 1.] {
                self.line([x, y + 68.], [x + sign * 51., y + 7.], 7., c);
                self.line([x, y + 157.], [x + sign * 58., y + 76.], 2., c);
            }
            for n in 0..6 {
                self.rect(x + n as f32 * 19.33, y - 7., 2., 10., c);
            }
        }
        let train = (self.t * 138. - shift + w + 96.).rem_euclid(2. * w + 820.) - w - 80.;
        for i in 0..7 {
            let x = train - 87. * i as f32;
            self.rect(x, y - 25., 84., 24., self.black);
            self.rect(x + 1., y - 23., 82., 10., self.red);
            for n in 0..8 {
                self.rect(x + 6. + n as f32 * 9., y - 21., 6., 6., self.white);
            }
        }
        self.beam(train + 85., y - 14., 2., 1.6, self.white);
    }
    // The mesh is sampled in world x/z and projected by row. Back-to-front
    // opaque faces erase every hidden edge, including the back of each peak.
    fn wire_range(&mut self) {
        let s = self.s;
        let w = self.half;
        self.rect(-w, self.top, w * 2., self.bot - self.top, self.black);
        self.distant_mesh(380.);
        let shift = self.track * 0.31;
        let step = 0.20 - 0.108 * s.detail;
        let cols = ((6.6 / step).ceil() as i32).max(22);
        let rows = (7.8 / step).ceil() as i32;
        let t = self.t;
        let sample = |i: i32, j: i32| {
            let u = i as f32 * step;
            let v = j as f32 * step;
            let x = u + (h(i, j + s.seed) - 0.5) * step * 0.83;
            let z = v + (h(j, i + s.seed) - 0.5) * step * 0.86;
            let q = z - shift;
            let mut height = 0.;
            for n in 0..7 {
                let k = s.seed + n * 139;
                let px = (n - 3) as f32 * 1.24 + 0.31 * (t * 0.18 + n as f32).sin();
                let pz = 2.2 * h(k, 22) - 0.66;
                let power = if n == 3 { 2.64 } else { 1.05 + 1.22 * h(k, 23) };
                let distance = ((x - px).powi(2) + (q - pz).powi(2)).sqrt();
                height = f32::max(
                    height,
                    power - distance * (1.18 + 0.23 * (t * 0.44 + n as f32).cos()),
                );
            }
            let warp = noise(x * 1.6 + z * 0.71, s.seed)
                + noise(z * 2. - x * 0.41, s.seed + 20) * 0.56
                - 0.8;
            height = (height + 0.32 * warp + 0.12 * h(i, j)).max(0.)
                + (0.28 + 0.25 * warp) * (q * 2. + x * 0.47 + t * 0.39).sin().abs();
            height *= 1.
                + (s.warp * 0.24 + s.quake * s.energy * 0.5) * (x * 1.9 + q * 2.1 - t * 1.6).sin();
            let f = 1. / (1. + q * 0.132 * s.depth.min(1.32));
            let screen = [
                x * 136. * f,
                541. - q * 43. * f - height * 126. * s.relief * f * (1. + 0.21 * s.energy),
            ];
            (screen, height)
        };
        let last = ((shift + 4.4) / step).floor() as i32;
        for j in (last - rows..last).rev() {
            let row_fade = ((3.4 + j as f32 * step - shift) * 2.).clamp(0., 1.);
            let mut a = sample(-cols, j + 1);
            let mut b = sample(-cols, j);
            for i in -cols + 1..=cols {
                let c = sample(i, j + 1);
                let d = sample(i, j);
                let shade = ((a.1 + c.1 + b.1 + d.1) * 0.115 + 0.04).min(1.);
                self.quad(
                    a.0,
                    c.0,
                    d.0,
                    b.0,
                    alpha(self.wash(shade * 0.042), row_fade),
                );
                let power = row_fade * shade * (0.83 + h(i, j) * 0.86 + s.hit * 0.68);
                let pen = mix(
                    self.white,
                    self.red,
                    s.cut * (0.5 + 0.5 * (j as f32 * 0.31 - self.t).cos()),
                );
                self.line(b.0, d.0, 0.87, alpha(pen, power));
                self.line(b.0, a.0, 0.72, alpha(pen, power * 0.81));
                if h(i, j + 93) < s.detail {
                    self.line(a.0, d.0, 0.75, alpha(pen, power * 0.84));
                }
                if h(i, j + 114) < s.figures * 0.084 {
                    let v = (h(i, j + 1) + self.t * 0.14).rem_euclid(1.);
                    self.oval(
                        b.0[0] + v * 32. * s.wind,
                        b.0[1] - v * 256.,
                        1.,
                        1.,
                        alpha(self.white, (1. - v) * shade),
                    );
                }
                a = c;
                b = d;
            }
        }
    }
}
