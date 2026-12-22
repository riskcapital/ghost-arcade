//! Apparition Stage, render side: several systems in one forge layer
//! (src/lib/forge/apparitionStage.ts builds the scene) and the camera rigs
//! any scene may ask for.
//!
//! Placement: a producer's `place` moves its meshes: either `matrix` (a
//! column-major local-to-world 4x4 with uniform scale, as Apparition Stage
//! instances send it) or `position`, `rotationY` / `rotationX` / `rotationZ`
//! in degrees (applied Y, X, Z) and `scale`, and `heroLight` names its own lamp in the
//! merged light list (a single system's lamp is light 0, as before).
//!
//! Rigs (`camera.rig`): `angles` (up to four saved views; `angle` 0..3 cuts
//! between them, a fraction blends), `kind` `dolly` (a closed spline through
//! `points` once per `period`), `look` (aim at light `lookAtLight`),
//! `handheld` (`handheld` 0..1 of slow cinema sway), and `rackFocus` (focus
//! eases to the subject's distance).

use super::camera::{Camera, Mat4, Vec3, mul, rotation_x, rotation_y, rotation_z, scale, transform_point, translation};
use serde_json::Value;

fn num(v: &Value, k: &str, lo: f32, hi: f32, d: f32) -> f32 {
    v.get(k).and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite()).map_or(d, |x| x.clamp(lo, hi))
}

fn vec3(v: Option<&Value>) -> Option<Vec3> {
    let a = v?.as_array()?;
    let f = |i: usize| a.get(i).and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite());
    Some([f(0)?, f(1)?, f(2)?])
}

/// A finite column-major 4x4 whose upper 3x3 has a usable scale, or None.
fn matrix(v: Option<&Value>) -> Option<Mat4> {
    let a = v?.as_array()?;
    if a.len() != 16 {
        return None;
    }
    let mut m = [[0.0f32; 4]; 4];
    for (i, x) in a.iter().enumerate() {
        let x = x.as_f64()? as f32;
        if !x.is_finite() {
            return None;
        }
        m[i / 4][i % 4] = x;
    }
    let column = |c: usize| (m[c][0] * m[c][0] + m[c][1] * m[c][1] + m[c][2] * m[c][2]).sqrt();
    let s = column(0);
    let affine = m[0][3] == 0.0 && m[1][3] == 0.0 && m[2][3] == 0.0 && (m[3][3] - 1.0).abs() < 1e-4;
    (affine && (0.05..=20.0).contains(&s) && (column(1) - s).abs() < s * 1e-3 && (column(2) - s).abs() < s * 1e-3).then_some(m)
}

/// Each placed producer kind: its matrix and its lamp's light index.
#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct Placements(Vec<(String, Mat4, usize)>);

impl Placements {
    /// From the description's `producers` (only those with `place` or `heroLight`).
    pub(crate) fn parse(producers: Option<&Value>) -> Self {
        let Some(list) = producers.and_then(Value::as_array) else { return Self::default() };
        Self(
            list.iter()
                .filter(|p| p.get("place").is_some() || p.get("heroLight").is_some())
                .filter_map(|p| {
                    let kind = p.get("kind")?.as_str()?.to_string();
                    let place = p.get("place").unwrap_or(&Value::Null);
                    let matrix = matrix(place.get("matrix")).unwrap_or_else(|| {
                        let position = vec3(place.get("position")).unwrap_or([0.0; 3]);
                        let angle = |k| num(place, k, -720.0, 720.0, 0.0).to_radians();
                        let s = num(place, "scale", 0.05, 20.0, 1.0);
                        let rotation = mul(&rotation_y(angle("rotationY")), &mul(&rotation_x(angle("rotationX")), &rotation_z(angle("rotationZ"))));
                        mul(&translation(position), &mul(&rotation, &scale([s; 3])))
                    });
                    let hero = p.get("heroLight").and_then(Value::as_u64).unwrap_or(0) as usize;
                    Some((kind, matrix, hero))
                })
                .collect(),
        )
    }

    fn find(&self, kind: &str) -> Option<&(String, Mat4, usize)> {
        self.0.iter().find(|(k, _, _)| k == kind)
    }

    /// The light a kind's lamp is (0 unless placed on a stage).
    pub(crate) fn hero(&self, kind: &str) -> usize {
        self.find(kind).map_or(0, |(_, _, h)| *h)
    }

    pub(crate) fn instance(&self, kind: &str, index: usize) -> Mat4 {
        self.0.iter().filter(|(k, _, _)| k == kind).nth(index)
            .map_or(super::camera::IDENTITY, |(_, m, _)| *m)
    }

    /// A point of a kind's own space, on the stage.
    pub(crate) fn point(&self, kind: &str, p: Vec3) -> Vec3 {
        self.find(kind).map_or(p, |(_, m, _)| {
            let q = transform_point(m, p);
            [q[0], q[1], q[2]]
        })
    }

    /// A kind's model matrices, on the stage.
    pub(crate) fn matrix(&self, kind: &str, model: &Mat4) -> Mat4 {
        self.find(kind).map_or(*model, |(_, m, _)| mul(m, model))
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Default)]
pub(crate) enum RigKind {
    #[default]
    Orbit,
    Dolly,
    Look,
    Handheld,
}

#[derive(Clone, Debug, PartialEq, Default)]
pub(crate) struct CameraRig {
    pub(crate) kind: RigKind,
    /// Saved views: position, target.
    pub(crate) angles: Vec<(Vec3, Vec3)>,
    pub(crate) angle: f32,
    pub(crate) rack_focus: bool,
    pub(crate) handheld: f32,
    pub(crate) points: Vec<Vec3>,
    pub(crate) period: f32,
    pub(crate) look_at_light: Option<usize>,
}

impl CameraRig {
    pub(crate) fn parse(camera: &Value) -> Option<Self> {
        let r = camera.get("rig").filter(|r| r.is_object())?;
        let angles = r.get("angles").and_then(Value::as_array).map_or_else(Vec::new, |list| {
            list.iter().take(4).filter_map(|a| Some((vec3(a.get("position"))?, vec3(a.get("target"))?))).collect()
        });
        let points = r.get("points").and_then(Value::as_array).map_or_else(Vec::new, |list| list.iter().take(16).filter_map(|p| vec3(Some(p))).collect());
        Some(Self {
            kind: match r.get("kind").and_then(Value::as_str) {
                Some("dolly") => RigKind::Dolly,
                Some("look") => RigKind::Look,
                Some("handheld") => RigKind::Handheld,
                _ => RigKind::Orbit,
            },
            angle: num(r, "angle", 0.0, 3.0, 0.0),
            rack_focus: r.get("rackFocus").and_then(Value::as_bool).unwrap_or(false),
            handheld: num(r, "handheld", 0.0, 1.0, 0.0),
            period: num(r, "period", 1.0, 600.0, 24.0),
            look_at_light: r.get("lookAtLight").and_then(Value::as_i64).filter(|i| *i >= 0).map(|i| i as usize),
            angles,
            points,
        })
    }

    /// The rig's camera at `time` from `base` (the scene's own camera after
    /// its `motion`); `lamps`: this frame's light positions; `focus`: the
    /// eased focus distance it keeps between frames. When `loop_period > 0`,
    /// dolly and handheld sway snap to exact harmonics so frame N == frame 0.
    pub(crate) fn apply(&self, base: Camera, time: f32, lamps: &[Vec3], focus: &mut Option<f32>, dt: f32, loop_period: f32) -> Camera {
        let mut cam = base;
        let lerp = |a: Vec3, b: Vec3, t: f32| -> Vec3 { std::array::from_fn(|k| a[k] + (b[k] - a[k]) * t) };
        if !self.angles.is_empty() {
            let last = (self.angles.len() - 1) as f32;
            let a = self.angle.clamp(0.0, last);
            let i = a.floor() as usize;
            let j = (i + 1).min(self.angles.len() - 1);
            let f = a - i as f32;
            let f = f * f * (3.0 - 2.0 * f);
            cam.position = lerp(self.angles[i].0, self.angles[j].0, f);
            cam.target = lerp(self.angles[i].1, self.angles[j].1, f);
        }
        let t_loop = super::loop_time(time, loop_period);
        if self.kind == RigKind::Dolly && self.points.len() >= 2 {
            let period = if loop_period > 0.0 {
                let cycles = (loop_period / self.period.max(1.0)).round().max(1.0);
                loop_period / cycles
            } else {
                self.period.max(1.0)
            };
            cam.position = closed_spline(&self.points, (t_loop / period).rem_euclid(1.0));
        }
        if self.kind == RigKind::Look
            && let Some(lamp) = self.look_at_light.and_then(|i| lamps.get(i))
        {
            cam.target = *lamp;
        }
        if self.kind == RigKind::Handheld && self.handheld > 0.0 {
            let a = self.handheld;
            let s = |f: f32, p: f32| (t_loop * super::loop_freq(f, loop_period) + p).sin();
            cam.position = [
                cam.position[0] + a * 0.03 * (s(1.1, 0.0) + 0.5 * s(2.7, 1.0)),
                cam.position[1] + a * 0.02 * (s(1.7, 2.0) + 0.4 * s(3.1, 0.3)),
                cam.position[2] + a * 0.02 * s(0.9, 4.0),
            ];
            cam.target = [cam.target[0] + a * 0.015 * s(1.3, 0.5), cam.target[1] + a * 0.012 * s(2.1, 1.5), cam.target[2]];
        }
        if self.rack_focus {
            let d: f32 = (0..3).map(|k| (cam.target[k] - cam.position[k]).powi(2)).sum::<f32>().sqrt();
            let eased = match *focus {
                Some(f) if dt > 0.0 && dt < 0.5 => f + (d - f) * (1.0 - (-dt * 3.0).exp()),
                _ => d,
            };
            *focus = Some(eased);
            cam.focus_distance = eased.max(0.1);
        }
        cam
    }
}

/// A closed Catmull-Rom spline through `points` at `u` (0..1 once round).
fn closed_spline(points: &[Vec3], u: f32) -> Vec3 {
    let n = points.len();
    let x = u * n as f32;
    let i = x.floor() as usize % n;
    let t = x.fract();
    let p = |k: isize| points[((i as isize + k).rem_euclid(n as isize)) as usize];
    let (p0, p1, p2, p3) = (p(-1), p(0), p(1), p(2));
    let (t2, t3) = (t * t, t * t * t);
    std::array::from_fn(|k| 0.5 * (2.0 * p1[k] + (-p0[k] + p2[k]) * t + (2.0 * p0[k] - 5.0 * p1[k] + 4.0 * p2[k] - p3[k]) * t2 + (-p0[k] + 3.0 * p1[k] - 3.0 * p2[k] + p3[k]) * t3))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_single_system_is_unplaced_and_lit_by_light_zero() {
        let none = Placements::parse(Some(&json!([{ "kind": "loom" }])));
        assert_eq!(none.hero("loom"), 0);
        assert_eq!(none.point("loom", [1.0, 2.0, 3.0]), [1.0, 2.0, 3.0]);
        let placed = Placements::parse(Some(&json!([{ "kind": "orrery", "place": { "position": [2, 0, 0], "rotationY": 90, "scale": 2 }, "heroLight": 3 }])));
        assert_eq!(placed.hero("orrery"), 3);
        let p = placed.point("orrery", [1.0, 0.5, 0.0]);
        assert!((p[0] - 2.0).abs() < 1e-4 && (p[1] - 1.0).abs() < 1e-4 && (p[2] + 2.0).abs() < 1e-4, "{p:?}");
    }

    #[test]
    fn a_stage_instance_matrix_places_it_in_all_three_axes() {
        // Turned 90° about X, then moved: local +Y lands on world +Z.
        let m = json!([1.5, 0, 0, 0,  0, 0, 1.5, 0,  0, -1.5, 0, 0,  1, 0.6, -0.5, 1]);
        let placed = Placements::parse(Some(&json!([{ "kind": "apparition", "place": { "matrix": m } }])));
        let p = transform_point(&placed.instance("apparition", 0), [0.0, 1.0, 0.0]);
        assert!((p[0] - 1.0).abs() < 1e-5 && (p[1] - 0.6).abs() < 1e-5 && (p[2] - 1.0).abs() < 1e-5, "{p:?}");
        // Sheared or non-finite matrices fall back to the plain fields.
        let bad = Placements::parse(Some(&json!([{ "kind": "loom", "place": { "matrix": [1, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], "position": [3, 0, 0] } }])));
        assert_eq!(bad.point("loom", [0.0; 3]), [3.0, 0.0, 0.0]);
        let tilted = Placements::parse(Some(&json!([{ "kind": "loom", "place": { "rotationX": 90 } }])));
        let q = tilted.point("loom", [0.0, 1.0, 0.0]);
        assert!(q[1].abs() < 1e-5 && (q[2] - 1.0).abs() < 1e-5, "{q:?}");
    }

    #[test]
    fn the_switcher_cuts_and_blends_and_focus_eases() {
        let rig = CameraRig::parse(&json!({ "rig": { "angles": [
            { "position": [0, 1, 5], "target": [0, 1, 0] }, { "position": [5, 1, 0], "target": [0, 1, 0] },
        ], "angle": 1, "rackFocus": true } })).unwrap();
        let base = Camera::default();
        let mut focus = None;
        let cam = rig.apply(base, 0.0, &[], &mut focus, 1.0 / 60.0, 0.0);
        assert_eq!(cam.position, [5.0, 1.0, 0.0]);
        assert!((cam.focus_distance - 5.0).abs() < 1e-4);
        let half = CameraRig { angle: 0.5, ..rig.clone() }.apply(base, 0.0, &[], &mut focus, 1.0 / 60.0, 0.0);
        assert!((half.position[0] - 2.5).abs() < 1e-4);
        // Focus eases toward the new distance instead of snapping.
        assert!(half.focus_distance < 5.0 && half.focus_distance > (12.5f32).sqrt());
    }

    #[test]
    fn a_dolly_loops_through_its_points_and_look_follows_the_lamp() {
        let pts = vec![[0.0, 1.0, 5.0], [5.0, 1.0, 0.0], [0.0, 1.0, -5.0], [-5.0, 1.0, 0.0]];
        assert_eq!(closed_spline(&pts, 0.0), pts[0]);
        assert_eq!(closed_spline(&pts, 0.5), pts[2]);
        let look = CameraRig { kind: RigKind::Look, look_at_light: Some(1), ..Default::default() };
        let cam = look.apply(Camera::default(), 0.0, &[[0.0; 3], [1.0, 2.0, 3.0]], &mut None, 0.0, 0.0);
        assert_eq!(cam.target, [1.0, 2.0, 3.0]);
        // Exact loop closure for Dolly & Handheld at t = 0 and t = loop_period.
        let dolly = CameraRig { kind: RigKind::Dolly, points: pts, period: 28.0, ..Default::default() };
        let d0 = dolly.apply(Camera::default(), 0.0, &[], &mut None, 0.0, 12.0);
        let d1 = dolly.apply(Camera::default(), 12.0, &[], &mut None, 0.0, 12.0);
        for k in 0..3 { assert!((d0.position[k] - d1.position[k]).abs() < 1e-4); }
        let hh = CameraRig { kind: RigKind::Handheld, handheld: 0.5, ..Default::default() };
        let h0 = hh.apply(Camera::default(), 0.0, &[], &mut None, 0.0, 12.0);
        let h1 = hh.apply(Camera::default(), 12.0, &[], &mut None, 0.0, 12.0);
        for k in 0..3 {
            assert!((h0.position[k] - h1.position[k]).abs() < 1e-4);
            assert!((h0.target[k] - h1.target[k]).abs() < 1e-4);
        }
    }
}
