//! Projected traffic. The vehicle and its contact shadow share one
//! road coordinate. Lamps and glass take their colors from the signage.
use super::mesh::{self, blend, mul, unit, Aff, Gait, Inks, V};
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
        if s.cars > 0. || s.robots > 0. {
            self.lanes(x, y, road);
        }
        self.street_life(x, y, road);
    }
    // Receding painted lanes and wet asphalt.
    fn lanes(&mut self, x: f32, y: f32, road: f32) {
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
        }
    /// Hover cars, droids and the umbrella crowd, all in street space
    /// (x across, y up from the paving, z into the street; 0.2 units a
    /// metre, the eye 0.3 above the paving), sorted far to near.
    fn street_life(&mut self, x: f32, y: f32, road: f32) {
        let s = self.s;
        let mut props: Vec<Prop> = Vec::with_capacity(160);
        for side in [-1., 1.] {
            // Flying lanes run beside and above the eye, never through it:
            // traffic overtakes from behind on the right, oncoming passes on
            // the left, and a few overhead lanes cross both ways.
            for n in 0..11 {
                if s.cars <= 0. || (n > 0 && h(n, s.seed + 38) > s.cars) {
                    continue;
                }
                let k = n + if side < 0. { 101 } else { 13 } + s.seed;
                let overhead = h(k, 61) < 0.3;
                let dir = if overhead { if h(k, 65) < 0.5 { -1. } else { 1. } } else { side };
                let pace = (1.1 + s.glide * 2.4) * (0.75 + 0.5 * h(k, 63)) * (1. + 0.25 * s.energy);
                let span = 26.;
                let z = (h(k, 64) * span + dir * pace * self.t - road).rem_euclid(span) - 3.;
                let weave = (self.t * 0.7 + k as f32).sin();
                let (lane, fly) = if overhead {
                    (side * (0.1 + 0.22 * h(k, 62)), 0.66 + 0.18 * h(k, 47) + 0.2 * s.altitude)
                } else {
                    (
                        side * (0.5 + 0.32 * h(k, 62)),
                        0.08 + 0.26 * h(k, 47) + 0.3 * s.altitude + 0.04 * (self.t * 1.5 + k as f32).cos(),
                    )
                };
                props.push(Prop {
                    kind: Kind::Car((h(k, 6) * 3.) as usize % 3),
                    at: [lane + 0.05 * weave, fly + 0.03 * s.energy, z],
                    yaw: if dir < 0. { std::f32::consts::PI } else { 0. } + 0.05 * (self.t * 0.7 + k as f32).cos() * dir,
                    size: 0.2 * (0.92 + 0.16 * h(k, 23)),
                    k,
                    side: dir,
                    vel: [0.035 * (self.t * 0.7 + k as f32).cos(), 0., dir * pace - 0.46 * s.depth * s.travel * s.speed],
                });
            }
            for n in 0..14 {
                let k = n + if side < 0. { 211 } else { 316 } + s.seed;
                if s.robots <= 0. || (n > 0 && h(k, s.seed) > s.robots) {
                    continue;
                }
                let z = (n as f32 * 1.57 + if side < 0. { 1.78 } else { 2.25 } - road
                    + self.t * 0.083 * side)
                    .rem_euclid(22.);
                props.push(Prop {
                    kind: Kind::Droid((h(k, 5) * 3.) as usize % 3),
                    at: [side * (0.54 + 0.18 * h(k, 15)), 0., z + 0.2],
                    yaw: if side < 0. { std::f32::consts::PI } else { 0. } + 0.5 * (h(k, 9) - 0.5),
                    size: 0.2 * (0.9 + 0.25 * h(k, 21)),
                    k,
                    side,
                    vel: [0.; 3],
                });
            }
        }
        // Pedestrians walk both ways along the street, over the full depth.
        let crowd = (s.figures * 150.) as i32;
        for i in 0..crowd {
            let k = i * 7 + s.seed;
            let dir = if h(k, 3) < 0.5 { 1. } else { -1. };
            let pace = 0.2 + 0.12 * h(k, 4);
            let z = (h(k, 2) * 14. - road + dir * pace * self.t).rem_euclid(14.) + 0.5;
            let lane = h(k, 1) * 2. - 1.;
            props.push(Prop {
                kind: Kind::Walker(pace),
                at: [lane * 0.98 + 0.03 * (self.t * 0.7 + k as f32).sin(), 0., z],
                yaw: if dir > 0. { 0. } else { std::f32::consts::PI } + 0.12 * (h(k, 8) - 0.5),
                size: 0.2 * (0.92 + 0.14 * h(k, 5)),
                k,
                side: dir,
                vel: [0.; 3],
            });
        }
        props.sort_unstable_by(|a, b| b.at[2].total_cmp(&a.at[2]));
        // Contact shadows first, so no prop is darkened by a nearer one's.
        for p in &props {
            let z = p.at[2];
            if z < 0.3 {
                continue;
            }
            let r = 970. / z;
            let cx = x + p.at[0] * r;
            let cy = y + 0.3 * r;
            let (w, g) = match p.kind {
                Kind::Car(_) => (0.5, 0.75 / (1. + p.at[1] * 2.)),
                Kind::Droid(_) => (0.16, 0.8),
                Kind::Walker(_) => (0.09, 0.55),
            };
            for (a, k) in [(1.35, 0.3), (1., 1.)] {
                self.oval(cx, cy, w * a * r, w * a * r * 0.24, alpha(self.black, s.shadows * g * k));
            }
            if let Kind::Car(_) = p.kind {
                for i in 0..10 {
                    self.rect(
                        cx + w * r * (h(i + p.k, 25) - 0.5) * 1.4,
                        cy + w * r * (0.06 + h(i, 37) * 0.3),
                        w * r * h(i, 17) * 0.4,
                        1. + r * 0.002,
                        alpha(if p.side < 0. { self.white } else { self.red }, 0.3),
                    );
                }
            }
        }
        let mut sc = mesh::Scratch::default();
        let mut cam = vec![];
        for p in &props {
            if p.at[2] < -1.2 || (p.at[2] > 0. && 970. / p.at[2] * 0.25 * p.size < 1.) {
                continue;
            }
            self.prop(p, x, y, &mut sc, &mut cam);
        }
    }
    fn prop(&mut self, p: &Prop, x: f32, y: f32, sc: &mut mesh::Scratch, cam: &mut Vec<V>) {
        let s = self.s;
        let t = self.t;
        let place = Aff::place(p.size, p.yaw, [p.at[0], p.at[1] - 0.3, p.at[2]]);
        let project = move |q: V| {
            let z = q[2].max(0.04);
            [x + 970. * q[0] / z, y - 970. * q[1] / z]
        };
        let r = 970. / p.at[2].max(0.3);
        let weight = (r * p.size * 0.006).clamp(0.35, 2.6);
        let light = unit([-0.35, 0.8, -0.5]);
        let steel = mix(self.blue, self.white, 0.35);
        let paint = if p.k % 3 == 0 { self.red } else { self.blue };
        // Lamps take the plate's inks: warm white heads, spot-colour tails,
        // second-ink under-glow, and strips that pulse with the music.
        let pulse = 0.75 + 0.35 * s.energy + 0.9 * s.hit * (0.5 + 0.5 * (t * 9. + p.k as f32).sin());
        let head = mix(self.white, self.blue, 0.18);
        let tail = self.red;
        let under = if p.k % 2 == 0 { self.blue } else { mix(self.red, self.blue, 0.5) };
        let strip = mix(paint, self.white, 0.25);
        let hard = |p_: &Plate, lamps: [C; 4], accent: C, power: f32, trail: V| Inks {
            shade: [
                (mix(p_.black, p_.blue, 0.05), mix(p_.black, steel, 0.5)),
                (p_.black, mix(p_.black, p_.blue, 0.22)),
                (mix(p_.black, p_.blue, 0.3), mix(p_.blue, p_.white, 0.5)),
                (lamps[0], lamps[0]),
                (mix(p_.black, accent, 0.35), accent),
            ],
            fill: 1.,
            crease: alpha(mix(steel, p_.white, 0.4), 0.55),
            outline: p_.black,
            crease_w: weight * 0.7,
            outline_w: weight * 1.4,
            all_edges: false,
            light,
            lamps: Some((lamps, power)),
            trail,
        };
        match p.kind {
            Kind::Car(n) => {
                let m = mesh::model(["kestrel", "barge", "dart"][n]);
                let bank = Aff::turn([0., 0., 1.], 0.07 * (t * 1.45 + p.k as f32).sin(), [0., 0.6, 0.]);
                let to = bank.then(&place);
                m.skin(&[to], cam);
                self.wet_light(p, &place, x, y, [head, tail, under]);
                let ink = hard(self, [head, tail, mix(under, self.white, 0.1), mix(strip, self.white, 0.2 * pulse)], paint, 1.15 * pulse.max(0.8), mul(p.vel, 0.07));
                self.print_mesh(m, cam, sc, &ink, &project);
            }
            Kind::Droid(n) => {
                let g = t * 4.4 + p.k as f32;
                let eye = if p.k % 2 == 0 { self.red } else { self.blue };
                let (m, bones) = match n {
                    0 => {
                        let m = mesh::model("warden");
                        let root = Aff::turn([0., 0., 1.], 0.04 * g.sin(), [0., 0., 0.])
                            .then(&Aff::place(1., 0., [0., 0.025 * (2. * g).cos(), 0.]));
                        let mut b = vec![root];
                        for (leg, phase) in [(0, 0.), (1, std::f32::consts::PI)] {
                            let q = g + phase;
                            let swing = 0.42 * q.sin();
                            let bend = 0.45 * (q + 1.2).sin().max(0.);
                            let base = 1 + leg * 3;
                            let joint = |i: usize| m.bones[i].0;
                            let thigh = Aff::turn([1., 0., 0.], -swing, joint(base)).then(&root);
                            let shin = Aff::turn([1., 0., 0.], -bend, joint(base + 1)).then(&thigh);
                            let foot = Aff::turn([1., 0., 0.], swing + bend, joint(base + 2)).then(&shin);
                            b.extend([thigh, shin, foot]);
                        }
                        (m, b)
                    }
                    1 => {
                        let m = mesh::model("lantern");
                        let root = Aff::place(1., 0.3 * (t * 0.6 + p.k as f32).sin(), [0., 0.06 * (t * 1.7 + p.k as f32).sin(), 0.]);
                        let ring = Aff::turn([0., 0.35f32.cos(), 0.35f32.sin()], t * 1.3, [0., 1.6, 0.]).then(&root);
                        (m, vec![root, ring])
                    }
                    _ => {
                        let m = mesh::model("mule");
                        let root = Aff::place(1., 0., [0., 0.02 * (2. * g).cos(), 0.]);
                        let mut b = vec![root];
                        let mut i = 1;
                        for side in [0., 1.] {
                            for front in [0., 1.] {
                                let q = g + std::f32::consts::PI * ((side + front) % 2.);
                                let up = Aff::turn([1., 0., 0.], -0.35 * q.sin(), m.bones[i].0).then(&root);
                                let low = Aff::turn([1., 0., 0.], 0.3 * (q + 1.3).sin().max(0.), m.bones[i + 1].0)
                                    .then(&up);
                                b.extend([up, low]);
                                i += 2;
                            }
                        }
                        (m, b)
                    }
                };
                let bones: Vec<Aff> = bones.iter().map(|b| b.then(&place)).collect();
                m.skin(&bones, cam);
                let eye = mix(eye, self.white, 0.2 + s.hit * 0.4);
                let ink = hard(self, [eye, eye, eye, mix(eye, self.white, 0.3)], eye, 0.95 * pulse, [0.; 3]);
                self.print_mesh(m, cam, sc, &ink, &project);
            }
            Kind::Walker(pace) => {
                let m = mesh::model("walker");
                let umbrella = h(p.k, 11) > 0.1;
                let joints = mesh::walk(&Gait {
                    phase: t * pace * 26. + h(p.k, 12) * TAU,
                    stride: 0.55 + 0.3 * h(p.k, 13),
                    swing: if umbrella { 0.5 } else { 0.9 },
                    reach: [0.; 2],
                    twist: 0.,
                    look: 0.3 * (t * 0.4 + p.k as f32).sin(),
                    hold: umbrella,
                });
                joints.bones(m, &mut sc.bones);
                let build = 0.92 + 0.18 * h(p.k, 14);
                let squash = Aff {
                    m: [[build, 0., 0.], [0., 1., 0.], [0., 0., build]],
                    t: [0.; 3],
                };
                let bones: Vec<Aff> = sc.bones.iter().map(|b| b.then(&squash).then(&place)).collect();
                m.skin(&bones, cam);
                let near = (r * p.size * 1.75 / 40.).clamp(0., 1.);
                let coat = mix(self.black, self.blue, 0.1 + 0.2 * h(p.k, 15));
                let wire = mix(self.blue, self.white, 0.55);
                let ink = Inks {
                    shade: [(mix(self.black, coat, 0.6), coat); 5],
                    fill: 0.94,
                    crease: alpha(wire, 0.2 + 0.4 * near),
                    outline: alpha(mix(wire, self.white, 0.4), 0.35 + 0.45 * near),
                    crease_w: weight * 0.55,
                    outline_w: weight * 0.8,
                    all_edges: near > 0.5,
                    light,
                    lamps: None,
                    trail: [0.; 3],
                };
                self.print_mesh(m, cam, sc, &ink, &project);
                if umbrella {
                    let u = mesh::model("umbrella");
                    let shaft = |q: V| {
                        let q = place.apply(squash.apply(q));
                        project(q)
                    };
                    let grip = blend(joints.wrist[1], joints.hand[1], 0.6);
                    let tilt_local = Aff::turn([1., 0., 0.], -0.16 - 0.05 * (t * 2. + p.k as f32).sin(), [0.; 3])
                        .then(&Aff::turn([0., 0., 1.], 0.12 * (h(p.k, 16) - 0.5), [0.; 3]))
                        .then(&Aff::place(1., 0., grip));
                    let tilt = tilt_local.then(&squash).then(&place);
                    u.skin(&[tilt], cam);
                    let canopy = if h(p.k, 31) < 0.14 {
                        self.red
                    } else if h(p.k, 31) < 0.22 {
                        mix(self.blue, self.white, 0.5)
                    } else {
                        mix(self.black, self.blue, 0.25 + 0.3 * h(p.k, 171))
                    };
                    let rib = alpha(mix(canopy, self.white, 0.55), 0.3 + 0.4 * near);
                    let ink = Inks {
                        shade: [
                            (mix(self.black, canopy, 0.45), canopy),
                            (self.black, self.black),
                            (self.black, self.black),
                            (self.black, self.black),
                            (self.black, self.black),
                        ],
                        fill: 0.96,
                        crease: rib,
                        outline: alpha(mix(canopy, self.white, 0.3), 0.6),
                        crease_w: weight * 0.6,
                        outline_w: weight * 0.9,
                        all_edges: true,
                        light,
                        lamps: None,
                        trail: [0.; 3],
                    };
                    self.print_mesh(u, cam, sc, &ink, &project);
                    // The shaft runs through the fist to the canopy.
                    let top = tilt_local.apply([0., 0.8, 0.]);
                    self.line(shaft(tilt_local.apply([0., -0.05, 0.])), shaft(top), weight * 0.9, alpha(rib, 0.9));
                }
            }
        }
    }
}
impl Plate<'_> {
    /// Lamp light on the wet paving under a car: a soft pool from the
    /// under-glow and broken vertical streaks below head and tail lamps.
    fn wet_light(&mut self, p: &Prop, place: &Aff, x: f32, y: f32, [head, tail, under]: [C; 3]) {
        let s = self.s;
        let ground = |q: V| {
            let w = place.apply(q);
            let z = w[2];
            (z > 0.25).then(|| [x + 970. * w[0] / z, y + 970. * 0.3 / z, 970. / z])
        };
        let lift = (1. - p.at[1] * 1.6).clamp(0.15, 1.);
        if let Some([u, v, r]) = ground([0., -p.at[1] / p.size, 0.]) {
            self.oval(u, v, r * 0.22, r * 0.05, alpha(under, 0.16 * lift * (0.7 + s.energy)));
        }
        for (front, c) in [(2.2, head), (-2.3, tail)] {
            for side in [-0.55, 0.55] {
                let Some([u, v, r]) = ground([side, -p.at[1] / p.size, front]) else { continue };
                for i in 0..4 {
                    let a = v + r * 0.012 * i as f32 * (1. + h(p.k + i, 3));
                    self.line([u, a], [u, a + r * (0.02 + 0.03 * h(p.k, i))], (r * 0.006).max(0.6), alpha(c, 0.22 * lift));
                }
            }
        }
    }
}
#[derive(Clone, Copy)]
enum Kind {
    Car(usize),
    Droid(usize),
    Walker(f32),
}
struct Prop {
    kind: Kind,
    at: V,
    yaw: f32,
    size: f32,
    k: i32,
    side: f32,
    vel: V,
}
