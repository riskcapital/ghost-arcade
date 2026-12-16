//! Distance-based spline flight camera: arc-length parameterized closed
//! Catmull-Rom splines, smooth terrain clearance, free-flight offsets,
//! curvature-driven banking + manual roll, exact loop closure, bookmark
//! recall, and strict decoupling between travel speed and world life speed.

use super::camera::{Camera, Vec3, cross, dot, normalize, sub};

const SAMPLES_PER_SEG: usize = 64;

/// A closed 3D Catmull-Rom spline parameterized by physical arc length (metres)
/// so flight speed is constant regardless of control-point spacing.
#[derive(Clone, Debug)]
pub(crate) struct ArcLengthSpline {
    points: Vec<Vec3>,
    cum_lengths: Vec<f32>,
    total_length: f32,
}

impl ArcLengthSpline {
    pub(crate) fn closed(points: Vec<Vec3>) -> Self {
        let n = points.len();
        if n < 2 {
            return Self { points, cum_lengths: vec![0.0], total_length: 0.0 };
        }
        let total_samples = n * SAMPLES_PER_SEG;
        let mut cum = Vec::with_capacity(total_samples + 1);
        cum.push(0.0);
        let mut prev = eval_closed(&points, 0.0);
        let mut acc = 0.0f32;
        for i in 1..=total_samples {
            let u = i as f32 / total_samples as f32;
            let p = eval_closed(&points, u);
            let d = sub(p, prev);
            acc += (d[0] * d[0] + d[1] * d[1] + d[2] * d[2]).sqrt();
            cum.push(acc);
            prev = p;
        }
        Self { points, cum_lengths: cum, total_length: acc }
    }

    pub(crate) fn total_length(&self) -> f32 {
        self.total_length
    }

    /// Map physical distance `dist_m` (wrapped seamlessly over `total_length`)
    /// to spline parameter `u in [0, 1)`.
    pub(crate) fn u_at_distance(&self, dist_m: f32) -> f32 {
        if self.total_length <= 1e-5 || self.cum_lengths.len() < 2 {
            return 0.0;
        }
        let d = dist_m.rem_euclid(self.total_length);
        let idx = match self.cum_lengths.binary_search_by(|v| v.total_cmp(&d)) {
            Ok(i) => return (i as f32 / (self.cum_lengths.len() - 1) as f32).rem_euclid(1.0),
            Err(i) => i.saturating_sub(1).min(self.cum_lengths.len() - 2),
        };
        let l0 = self.cum_lengths[idx];
        let l1 = self.cum_lengths[idx + 1];
        let frac = if l1 > l0 { (d - l0) / (l1 - l0) } else { 0.0 };
        ((idx as f32 + frac) / (self.cum_lengths.len() - 1) as f32).rem_euclid(1.0)
    }

    /// Position at arc-length distance `dist_m`.
    pub(crate) fn position_at(&self, dist_m: f32) -> Vec3 {
        if self.points.is_empty() {
            return [0.0, 1.5, 0.0];
        }
        if self.points.len() == 1 {
            return self.points[0];
        }
        eval_closed(&self.points, self.u_at_distance(dist_m))
    }

    /// `(position, forward_tangent, signed_turn_rate)` at `dist_m`.
    /// `signed_turn_rate` is positive for right turns, negative for left turns,
    /// used to drive cinematic banking smoothly around curves.
    pub(crate) fn frame_at(&self, dist_m: f32) -> (Vec3, Vec3, f32) {
        let eps = 0.25f32.min(self.total_length * 0.02).max(0.02);
        let p = self.position_at(dist_m);
        let p_prev = self.position_at(dist_m - eps);
        let p_next = self.position_at(dist_m + eps);
        let t_in = normalize(sub(p, p_prev));
        let t_out = normalize(sub(p_next, p));
        let forward = normalize([t_in[0] + t_out[0], t_in[1] + t_out[1], t_in[2] + t_out[2]]);
        // Horizontal curvature via Y component of cross(t_in, t_out) / eps.
        let c = cross(t_in, t_out);
        let turn_rate = c[1] / eps.max(1e-4);
        (p, forward, turn_rate)
    }
}

fn eval_closed(points: &[Vec3], u: f32) -> Vec3 {
    let n = points.len();
    let x = u.rem_euclid(1.0) * n as f32;
    let i = x.floor() as usize % n;
    let t = x.fract();
    let p = |k: isize| points[((i as isize + k).rem_euclid(n as isize)) as usize];
    let (p0, p1, p2, p3) = (p(-1), p(0), p(1), p(2));
    let (t2, t3) = (t * t, t * t * t);
    std::array::from_fn(|k| {
        0.5 * (2.0 * p1[k]
            + (-p0[k] + p2[k]) * t
            + (2.0 * p0[k] - 5.0 * p1[k] + 4.0 * p2[k] - p3[k]) * t2
            + (-p0[k] + 3.0 * p1[k] - 3.0 * p2[k] + p3[k]) * t3)
    })
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct CameraBookmark {
    pub(crate) position: Vec3,
    pub(crate) target: Vec3,
    pub(crate) roll: f32,
    pub(crate) focal_length_mm: f32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub(crate) enum FlightMode {
    #[default]
    Spline,
    Free,
    Recall,
}

#[derive(Clone, Debug)]
pub(crate) struct FlightConfig {
    pub(crate) mode: FlightMode,
    /// Physical travel speed along the spline in metres/second (`0` = paused).
    /// Strictly independent of world `life_speed`.
    pub(crate) travel_speed: f32,
    /// Optional seamless loop duration in seconds (`> 0` locks spline distance
    /// so `travel_time = 0` and `travel_time = loop_period` match exactly).
    pub(crate) loop_period: f32,
    /// Minimum height above terrain surface (metres).
    pub(crate) clearance: f32,
    /// Look-ahead distance along the spline (metres).
    pub(crate) look_ahead: f32,
    /// Asymmetric lateral aim bias (metres) to avoid centered hero framing.
    pub(crate) aim_offset: Vec3,
    /// Banking response to turn curvature (radians per rad/m).
    pub(crate) bank_strength: f32,
    /// Maximum automatic bank angle (radians).
    pub(crate) max_bank: f32,
    /// Manual roll offset (radians).
    pub(crate) roll: f32,
    /// Free-flight pose offset (x, y, z) and yaw/pitch radians.
    pub(crate) free_pos: Vec3,
    pub(crate) free_yaw: f32,
    pub(crate) free_pitch: f32,
    /// Bookmark recall slot (`0..bookmarks.len()`).
    pub(crate) recall_slot: usize,
    pub(crate) bookmarks: Vec<CameraBookmark>,
}

impl Default for FlightConfig {
    fn default() -> Self {
        Self {
            mode: FlightMode::Spline,
            travel_speed: 2.2,
            loop_period: 24.0,
            clearance: 1.35,
            look_ahead: 5.5,
            aim_offset: [0.85, -0.25, 0.0],
            bank_strength: 0.45,
            max_bank: 0.28,
            roll: 0.0,
            free_pos: [0.0, 2.2, 6.0],
            free_yaw: 0.0,
            free_pitch: -0.15,
            recall_slot: 0,
            bookmarks: Vec::new(),
        }
    }
}

/// Evaluate the flight camera at `travel_time` (separate from `life_time`) over
/// `spline` and `terrain_height(x, z)`.
pub(crate) fn evaluate_flight(
    base: Camera,
    spline: &ArcLengthSpline,
    cfg: &FlightConfig,
    travel_time: f32,
    terrain_height: impl Fn(f32, f32) -> f32,
) -> Camera {
    let mut cam = base;
    match cfg.mode {
        FlightMode::Recall => {
            if let Some(bm) = cfg.bookmarks.get(cfg.recall_slot) {
                cam.position = enforce_clearance(bm.position, cfg.clearance, &terrain_height);
                cam.target = bm.target;
                cam.roll = bm.roll + cfg.roll;
                cam.focal_length_mm = bm.focal_length_mm.clamp(12.0, 200.0);
                return cam;
            }
        }
        FlightMode::Free => {
            let pos = enforce_clearance(cfg.free_pos, cfg.clearance, &terrain_height);
            let cp = cfg.free_pitch.clamp(-1.35, 1.35).cos();
            let sp = cfg.free_pitch.clamp(-1.35, 1.35).sin();
            let dir = [cfg.free_yaw.sin() * cp, sp, -cfg.free_yaw.cos() * cp];
            cam.position = pos;
            cam.target = [pos[0] + dir[0] * 6.0, pos[1] + dir[1] * 6.0, pos[2] + dir[2] * 6.0];
            cam.roll = cfg.roll;
            return cam;
        }
        FlightMode::Spline => {}
    }

    let total = spline.total_length();
    let dist = if cfg.loop_period > 0.0 && total > 1e-4 {
        // Exact loop: integer laps per loop_period scaled cleanly by travel_speed.
        let laps = ((cfg.travel_speed * cfg.loop_period) / total).round().max(if cfg.travel_speed > 0.0 { 1.0 } else { 0.0 });
        if laps == 0.0 {
            0.0
        } else {
            ((travel_time / cfg.loop_period).rem_euclid(1.0)) * total * laps
        }
    } else {
        travel_time * cfg.travel_speed
    };

    let (raw_pos, forward, turn_rate) = spline.frame_at(dist);
    let pos = enforce_clearance(raw_pos, cfg.clearance, &terrain_height);
    let ahead_raw = spline.position_at(dist + cfg.look_ahead.max(0.5));
    let ahead = enforce_clearance(ahead_raw, (cfg.clearance * 0.45).max(0.25), &terrain_height);
    let right = normalize(cross(forward, [0.0, 1.0, 0.0]));
    let target = [
        ahead[0] + right[0] * cfg.aim_offset[0],
        ahead[1] + cfg.aim_offset[1],
        ahead[2] + right[2] * cfg.aim_offset[0] + cfg.aim_offset[2],
    ];
    let bank = (-turn_rate * cfg.bank_strength).clamp(-cfg.max_bank, cfg.max_bank);
    cam.position = pos;
    cam.target = target;
    cam.roll = bank + cfg.roll;
    let d = sub(target, pos);
    cam.focus_distance = dot(d, d).sqrt().clamp(0.5, 40.0);
    cam
}

/// Smooth soft-min terrain clearance clamp: never clips below `ground + clearance`,
/// with a gentle 0.8 m cushion band above clearance so crests feel buoyant.
fn enforce_clearance(pos: Vec3, clearance: f32, terrain_height: &impl Fn(f32, f32) -> f32) -> Vec3 {
    let floor_y = terrain_height(pos[0], pos[2]) + clearance.max(0.05);
    let cushion = 0.8f32;
    let delta = pos[1] - floor_y;
    let y = if delta >= cushion {
        pos[1]
    } else if delta <= 0.0 {
        floor_y + cushion * 0.25 * (delta / cushion).exp()
    } else {
        let t = 1.0 - delta / cushion;
        pos[1] + cushion * 0.25 * t * t
    };
    [pos[0], y.max(floor_y), pos[2]]
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_track() -> ArcLengthSpline {
        // Deliberately uneven point spacing to verify constant arc-length speed.
        ArcLengthSpline::closed(vec![
            [0.0, 2.0, 0.0],
            [2.0, 2.2, -3.0],
            [14.0, 2.8, -12.0],
            [8.0, 2.1, -24.0],
            [-10.0, 2.4, -18.0],
            [-9.0, 1.9, -4.0],
        ])
    }

    #[test]
    fn arc_length_spline_maintains_constant_speed_and_seamless_loop() {
        let spline = sample_track();
        let total = spline.total_length();
        assert!(total > 35.0);
        // Check uniform step distances across uneven segments (small steps where chord ≈ arc).
        let step_d = 0.25f32;
        let mut prev = spline.position_at(0.0);
        for k in 1..60 {
            let p = spline.position_at(k as f32 * step_d);
            let seg = sub(p, prev);
            let len = dot(seg, seg).sqrt();
            assert!((len - step_d).abs() < 0.02, "step {k} length {len} drifted from {step_d}");
            prev = p;
        }
        // Check exact seamless loop closure at 0 and total_length.
        let (p0, t0, r0) = spline.frame_at(0.0);
        let (p1, t1, r1) = spline.frame_at(total);
        for k in 0..3 {
            assert!((p0[k] - p1[k]).abs() < 1e-4);
            assert!((t0[k] - t1[k]).abs() < 1e-4);
        }
        assert!((r0 - r1).abs() < 1e-4);
    }

    #[test]
    fn terrain_clearance_prevents_dune_clipping_and_loop_closes_in_portrait_and_ultrawide() {
        let spline = sample_track();
        let cfg = FlightConfig { travel_speed: 3.0, loop_period: 16.0, clearance: 1.5, ..Default::default() };
        let dune = |x: f32, z: f32| 2.5 * (x * 0.2).sin() * (z * 0.15).cos() + 1.2;
        let base = Camera::default();
        let c0 = evaluate_flight(base, &spline, &cfg, 0.0, dune);
        let c_end = evaluate_flight(base, &spline, &cfg, 16.0, dune);
        for k in 0..3 {
            assert!((c0.position[k] - c_end.position[k]).abs() < 1e-4, "loop must close seamlessly");
        }
        assert!((c0.roll - c_end.roll).abs() < 1e-4);

        // Verify clearance + finite projection across landscape (16:9), portrait (9:16), ultrawide (21:9).
        for step in 0..32 {
            let cam = evaluate_flight(base, &spline, &cfg, step as f32 * 0.5, dune);
            let ground = dune(cam.position[0], cam.position[2]);
            assert!(cam.position[1] >= ground + cfg.clearance - 1e-4, "clipped dune at step {step}");
            for aspect in [16.0 / 9.0, 9.0 / 16.0, 21.0 / 9.0] {
                let vp = cam.view_projection(aspect);
                assert!(vp.iter().flatten().all(|v| v.is_finite()), "non-finite vp at aspect {aspect}");
            }
        }
    }

    #[test]
    fn paused_travel_holds_camera_and_bookmark_recall_works() {
        let spline = sample_track();
        let paused = FlightConfig { travel_speed: 0.0, loop_period: 16.0, ..Default::default() };
        let a = evaluate_flight(Camera::default(), &spline, &paused, 0.0, |_, _| 0.0);
        let b = evaluate_flight(Camera::default(), &spline, &paused, 9.5, |_, _| 0.0);
        assert_eq!(a.position, b.position);
        assert_eq!(a.target, b.target);

        let recall = FlightConfig {
            mode: FlightMode::Recall,
            recall_slot: 1,
            clearance: 1.0,
            bookmarks: vec![
                CameraBookmark { position: [0.0, 2.0, 5.0], target: [0.0, 1.0, 0.0], roll: 0.0, focal_length_mm: 35.0 },
                CameraBookmark { position: [4.0, 3.0, -2.0], target: [-1.0, 1.0, -8.0], roll: 0.15, focal_length_mm: 50.0 },
            ],
            ..Default::default()
        };
        let r = evaluate_flight(Camera::default(), &spline, &recall, 4.0, |_, _| 0.0);
        assert!((r.position[0] - 4.0).abs() < 1e-4 && (r.roll - 0.15).abs() < 1e-4 && (r.focal_length_mm - 50.0).abs() < 1e-4);
    }
}
