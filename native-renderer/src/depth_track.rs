//! Body tracking and air zones from a processed depth frame.
//!
//! No skeleton: the Kinect v1 SDK is Windows-only and long gone, so tracking
//! works on the body mask itself. That is reliable for where someone stands,
//! how near and how tall they are, how much they move, and their two
//! outermost reaching points (hands), which is what zones and controls need.
//!
//! Positions come out normalised for binding:
//! - `x`, `y`: where on the depth picture, 0..1 (y = 0 at the top)
//! - `z`: depth across the device's near..far window, 0 = near
//!
//! "Left" and "right" are sides of the picture as the app shows it.
//!
//! A zone is a rectangle on the picture plus a depth slice. Its reading is
//! the body's surface area inside it in square metres (each pixel covers
//! (z / f)² m²), so a hand counts the same at 1 m and at 3 m.

use serde::Deserialize;
use serde_json::{json, Value};

use crate::depth_source::{DepthProcessor, H, W};

/// Pinhole focal length in pixels, shared with the shaders.
const F: f32 = 525.0;
/// Tracking samples every STEP-th pixel in both directions.
const STEP: usize = 4;
/// Fewer body samples than this means nobody is there.
const MIN_BODY_SAMPLES: usize = 120;

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct Zone {
    pub(crate) x0: f32,
    pub(crate) y0: f32,
    pub(crate) x1: f32,
    pub(crate) y1: f32,
    #[serde(default)]
    pub(crate) near_mm: f32,
    #[serde(default = "far_default")]
    pub(crate) far_mm: f32,
}
fn far_default() -> f32 { 10_000.0 }

#[derive(Debug, Clone, Copy, Default)]
struct Hand { p: [f32; 3], reach: f32 }

/// Smoothed tracking state for one device.
#[derive(Debug, Default)]
pub(crate) struct DepthTracker {
    last_frame: u64,
    present: bool,
    body: [f32; 3],
    top: [f32; 3],
    width: f32,
    motion: f32,
    hands: [Hand; 2],
    zones: Vec<f32>,
}

fn to_cam(px: usize, py: usize, mm: f32) -> [f32; 3] {
    let z = mm * 0.001;
    [(px as f32 - 320.0) * z / F, -(py as f32 - 240.0) * z / F, z]
}

fn dist(a: [f32; 3], b: [f32; 3]) -> f32 {
    ((a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2) + (a[2] - b[2]).powi(2)).sqrt()
}

fn ease(prev: f32, next: f32, k: f32) -> f32 { prev + (next - prev) * k }
fn ease3(prev: [f32; 3], next: [f32; 3], k: f32) -> [f32; 3] {
    [ease(prev[0], next[0], k), ease(prev[1], next[1], k), ease(prev[2], next[2], k)]
}

impl DepthTracker {
    /// Update from the processor's current frame (once per new frame).
    pub(crate) fn update(&mut self, p: &DepthProcessor, frame: u64, zones: &[Zone]) {
        if frame == self.last_frame && self.zones.len() == zones.len() { return; }
        let first = self.last_frame == 0 || !self.present;
        self.last_frame = frame;

        // Body samples in camera space.
        let mut pts: Vec<[f32; 3]> = Vec::with_capacity((W / STEP) * (H / STEP));
        let mut motion_sum = 0.0f32;
        for py in (0..H).step_by(STEP) {
            for px in (0..W).step_by(STEP) {
                let i = py * W + px;
                if p.mask[i] == 0 { continue; }
                let mm = p.smooth_at(i);
                if mm <= 0.0 { continue; }
                pts.push(to_cam(px, py, mm));
                motion_sum += p.motion[i];
            }
        }

        self.zones = zones.iter().map(|z| zone_area(p, z)).collect();

        if pts.len() < MIN_BODY_SAMPLES {
            self.present = false;
            self.motion = ease(self.motion, 0.0, 0.3);
            for h in &mut self.hands { h.reach = ease(h.reach, 0.0, 0.3); }
            return;
        }

        let n = pts.len() as f32;
        let mut c = [0.0f32; 3];
        for q in &pts { c[0] += q[0]; c[1] += q[1]; c[2] += q[2]; }
        c = [c[0] / n, c[1] / n, c[2] / n];

        // Top of the body: average of the highest few samples, which steadies
        // a single noisy pixel at the head.
        let mut ys: Vec<f32> = pts.iter().map(|q| q[1]).collect();
        ys.sort_by(|a, b| b.partial_cmp(a).unwrap_or(std::cmp::Ordering::Equal));
        let k = (pts.len() / 50).clamp(3, 40);
        let top_y = ys[..k].iter().sum::<f32>() / k as f32;
        let top = pts.iter().copied().filter(|q| q[1] >= top_y - 0.02)
            .fold(([0.0f32; 3], 0usize), |(s, m), q| ([s[0] + q[0], s[1] + q[1], s[2] + q[2]], m + 1));
        let top = if top.1 > 0 { [top.0[0] / top.1 as f32, top.0[1] / top.1 as f32, top.0[2] / top.1 as f32] } else { c };

        let (mut xmin, mut xmax) = (f32::MAX, f32::MIN);
        for q in &pts { xmin = xmin.min(q[0]); xmax = xmax.max(q[0]); }

        // Hands: per side of the picture, the point reaching farthest out,
        // up or towards the camera from the body centre, then the mean of
        // the samples near it.
        let mut hands = [Hand::default(); 2];
        for (side, sign) in [(0usize, -1.0f32), (1, 1.0)] {
            let mut best = (f32::MIN, c);
            for q in &pts {
                let out = sign * (q[0] - c[0]);
                if out < 0.0 { continue; }
                let s = out + 0.6 * (q[1] - c[1]).max(0.0) + 0.9 * (c[2] - q[2]).max(0.0);
                if s > best.0 { best = (s, *q); }
            }
            let tip = best.1;
            let (mut sum, mut m) = ([0.0f32; 3], 0usize);
            for q in &pts {
                if dist(*q, tip) < 0.09 { sum[0] += q[0]; sum[1] += q[1]; sum[2] += q[2]; m += 1; }
            }
            let hp = if m > 0 { [sum[0] / m as f32, sum[1] / m as f32, sum[2] / m as f32] } else { tip };
            // Reach is how far the hand is from the chest (a bit above the
            // centre), so a hand resting at the hip reads low.
            let chest = [c[0], c[1] + 0.25, c[2]];
            hands[side] = Hand { p: hp, reach: ((dist(hp, chest) - 0.3) / 0.5).clamp(0.0, 1.0) };
        }

        let motion = (motion_sum / n * 4.0).clamp(0.0, 1.0);
        if first {
            self.body = c; self.top = top; self.width = xmax - xmin; self.hands = hands;
            self.motion = motion;
        } else {
            self.body = ease3(self.body, c, 0.5);
            self.top = ease3(self.top, top, 0.5);
            self.width = ease(self.width, xmax - xmin, 0.5);
            for (h, n) in self.hands.iter_mut().zip(hands) {
                h.p = ease3(h.p, n.p, 0.6);
                h.reach = ease(h.reach, n.reach, 0.6);
            }
            self.motion = ease(self.motion, motion, 0.4);
        }
        self.present = true;
    }

    /// Body, left hand and right hand as raw depth pixels (x, y each), the
    /// motion amount and both reaches, for the Depth FX looks. None when
    /// nobody is there.
    pub(crate) fn pixels(&self) -> Option<([f32; 6], f32, [f32; 2])> {
        if !self.present { return None; }
        let px = |q: [f32; 3]| { let z = q[2].max(0.1); [320.0 + q[0] * F / z, 240.0 - q[1] * F / z] };
        let (b, l, r) = (px(self.body), px(self.hands[0].p), px(self.hands[1].p));
        Some(([b[0], b[1], l[0], l[1], r[0], r[1]], self.motion, [self.hands[0].reach, self.hands[1].reach]))
    }

    /// Normalised readings for the editor (see the module docs).
    pub(crate) fn value(&self, p: &DepthProcessor) -> Value {
        let (near, far) = (p.near_mm * 0.001, p.far_mm.max(p.near_mm + 100.0) * 0.001);
        let screen = |q: [f32; 3]| -> [f32; 3] {
            let z = q[2].max(0.1);
            [
                (0.5 + q[0] * F / z / W as f32).clamp(0.0, 1.0),
                (0.5 - q[1] * F / z / H as f32).clamp(0.0, 1.0),
                ((q[2] - near) / (far - near)).clamp(0.0, 1.0),
            ]
        };
        let hand = |h: &Hand| { let s = screen(h.p); json!({ "x": s[0], "y": s[1], "z": s[2], "reach": h.reach }) };
        let b = screen(self.body);
        let t = screen(self.top);
        json!({
            "present": self.present,
            "body": { "x": b[0], "y": b[1], "z": b[2], "m": self.body },
            "top": { "x": t[0], "y": t[1], "height_m": self.top[1] },
            "width": (self.width / 2.0).clamp(0.0, 1.0),
            "motion": self.motion,
            "hands": {
                "left": hand(&self.hands[0]),
                "right": hand(&self.hands[1]),
                "spread": (dist(self.hands[0].p, self.hands[1].p) / 1.8).clamp(0.0, 1.0),
            },
            "zones": self.zones,
        })
    }
}

/// Body surface (m²) inside a zone's rectangle and depth slice.
fn zone_area(p: &DepthProcessor, z: &Zone) -> f32 {
    let px0 = (z.x0.min(z.x1).clamp(0.0, 1.0) * W as f32) as usize;
    let px1 = (z.x0.max(z.x1).clamp(0.0, 1.0) * W as f32) as usize;
    let py0 = (z.y0.min(z.y1).clamp(0.0, 1.0) * H as f32) as usize;
    let py1 = (z.y0.max(z.y1).clamp(0.0, 1.0) * H as f32) as usize;
    let mut area = 0.0f32;
    for py in (py0..py1.min(H)).step_by(2) {
        for px in (px0..px1.min(W)).step_by(2) {
            let i = py * W + px;
            if p.mask[i] == 0 { continue; }
            let mm = p.smooth_at(i);
            if mm < z.near_mm || mm > z.far_mm { continue; }
            let s = mm * 0.001 / F;
            area += s * s * 4.0;
        }
    }
    area
}

/// The body mask at 80×60, one byte per cell (0..255 coverage), base64, for
/// the editor's zone view.
pub(crate) fn mask_preview(p: &DepthProcessor) -> String {
    use base64::Engine;
    const PW: usize = 80;
    const PH: usize = 60;
    let (sx, sy) = (W / PW, H / PH);
    let mut out = vec![0u8; PW * PH];
    for cy in 0..PH {
        for cx in 0..PW {
            let mut hit = 0u32;
            for y in (cy * sy..(cy + 1) * sy).step_by(2) {
                for x in (cx * sx..(cx + 1) * sx).step_by(2) {
                    hit += (p.mask[y * W + x] != 0) as u32;
                }
            }
            let total = (sy.div_ceil(2) * sx.div_ceil(2)) as u32;
            out[cy * PW + cx] = (hit * 255 / total.max(1)) as u8;
        }
    }
    base64::engine::general_purpose::STANDARD.encode(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A frame with a "body" block and an "arm" reaching out to the right.
    fn body_frame(arm: bool) -> Vec<u16> {
        (0..W * H).map(|i| {
            let (x, y) = (i % W, i / W);
            let torso = (280..360).contains(&x) && (120..420).contains(&y);
            let reach = arm && (360..520).contains(&x) && (160..190).contains(&y);
            if torso || reach { 2000 } else { 0 }
        }).collect()
    }

    fn processed(arm: bool) -> DepthProcessor {
        let mut p = DepthProcessor::default();
        let f = body_frame(arm);
        for _ in 0..3 { p.process(&f); }
        p
    }

    #[test]
    fn finds_the_body_and_a_reaching_hand() {
        let p = processed(true);
        let mut t = DepthTracker::default();
        t.update(&p, 1, &[]);
        let v = t.value(&p);
        assert_eq!(v["present"], true);
        let bx = v["body"]["x"].as_f64().unwrap();
        assert!((0.45..0.65).contains(&bx), "body x {bx}");
        let rx = v["hands"]["right"]["x"].as_f64().unwrap();
        assert!(rx > 0.75, "right hand x {rx}");
        assert!(v["hands"]["right"]["reach"].as_f64().unwrap() > 0.5);
        // The left side has no arm: it stays at the torso edge.
        assert!(v["hands"]["left"]["reach"].as_f64().unwrap() < v["hands"]["right"]["reach"].as_f64().unwrap());
    }

    #[test]
    fn nobody_there_reads_absent() {
        let mut p = DepthProcessor::default();
        p.process(&vec![0; W * H]);
        let mut t = DepthTracker::default();
        t.update(&p, 1, &[]);
        assert_eq!(t.value(&p)["present"], false);
    }

    #[test]
    fn zone_reads_body_area_only_in_its_slice() {
        let p = processed(true);
        let mut t = DepthTracker::default();
        let hand_zone = Zone { x0: 0.75, y0: 0.3, x1: 0.85, y1: 0.42, near_mm: 1500.0, far_mm: 2500.0 };
        let empty_zone = Zone { x0: 0.0, y0: 0.0, x1: 0.2, y1: 0.2, near_mm: 0.0, far_mm: 10_000.0 };
        let too_near = Zone { near_mm: 500.0, far_mm: 1500.0, ..hand_zone.clone() };
        t.update(&p, 1, &[hand_zone, empty_zone, too_near]);
        let v = t.value(&p);
        let zones = v["zones"].as_array().unwrap();
        // 64 x 30 px at 2 m ≈ 0.028 m².
        let a = zones[0].as_f64().unwrap();
        assert!((0.015..0.04).contains(&a), "hand zone area {a}");
        assert_eq!(zones[1].as_f64().unwrap(), 0.0);
        assert_eq!(zones[2].as_f64().unwrap(), 0.0);
    }

    #[test]
    fn mask_preview_is_80_by_60() {
        use base64::Engine;
        let p = processed(false);
        let bytes = base64::engine::general_purpose::STANDARD.decode(mask_preview(&p)).unwrap();
        assert_eq!(bytes.len(), 80 * 60);
        assert_eq!(bytes[30 * 80 + 40], 255);
        assert_eq!(bytes[0], 0);
    }
}
