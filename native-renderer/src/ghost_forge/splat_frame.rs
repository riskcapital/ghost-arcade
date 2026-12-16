//! The framing box the app's point graph puts a cloud in (src/lib/splat/
//! robustBounds.ts, splatNative.ts `packSplatNativePoints`), so a splat in
//! Apparition (`fit: "box"`, splatForge.ts) stands exactly where the point
//! graph draws it and an Auto Map projector alignment survives the switch.
//!
//! Per axis: the 1st and 99th percentile of a strided sample of at most
//! 200 000 points, widened by a quarter of that range each side; the frame
//! is the min/max of every point inside all three ranges. The cloud then
//! sits centred on the frame's centre with its largest side 4 units.

use super::camera::{mul, scale, translation, Mat4, IDENTITY};

const LOW: f32 = 0.01;
const HIGH: f32 = 0.99;
const PAD: f32 = 0.25;
const SAMPLE_LIMIT: usize = 200_000;
const MIN_POINTS: usize = 200;
/// The point graph's working size (`SPLAT_TARGET_DIAMETER`).
pub(crate) const TARGET_DIAMETER: f32 = 4.0;

fn gate(mut sample: Vec<f32>) -> [f32; 2] {
    sample.sort_by(f32::total_cmp);
    let used = sample.len();
    let lo = sample[((used - 1) as f64 * LOW as f64).floor() as usize];
    let hi = sample[((used - 1) as f64 * HIGH as f64).ceil() as usize];
    let pad = (hi - lo) * PAD;
    [lo - pad, hi + pad]
}

/// The robust frame of `points`: its centre and largest side (0 when empty).
pub(crate) fn robust_frame(points: &[[f32; 3]]) -> ([f32; 3], f32) {
    let n = points.len();
    if n == 0 {
        return ([0.0; 3], 0.0);
    }
    let mut gates = [[f32::NEG_INFINITY, f32::INFINITY]; 3];
    if n >= MIN_POINTS {
        let count = n.min(SAMPLE_LIMIT);
        let mut axes: [Vec<f32>; 3] = std::array::from_fn(|_| Vec::with_capacity(count));
        for s in 0..count {
            let i = if count == n { s } else { (n - 1).min((s as f64 * n as f64 / count as f64).floor() as usize) };
            let p = points[i];
            if p.iter().all(|v| v.is_finite()) {
                for k in 0..3 {
                    axes[k].push(p[k]);
                }
            }
        }
        if axes[0].len() >= MIN_POINTS {
            let [x, y, z] = axes;
            gates = [gate(x), gate(y), gate(z)];
        }
    }
    let (mut lo, mut hi) = ([f32::INFINITY; 3], [f32::NEG_INFINITY; 3]);
    let mut inliers = 0usize;
    for p in points {
        if !(0..3).all(|k| p[k] >= gates[k][0] && p[k] <= gates[k][1]) {
            continue;
        }
        inliers += 1;
        for k in 0..3 {
            lo[k] = lo[k].min(p[k]);
            hi[k] = hi[k].max(p[k]);
        }
    }
    if inliers == 0 {
        return ([0.0; 3], 0.0);
    }
    let center = std::array::from_fn(|k| (lo[k] + hi[k]) / 2.0);
    let size = (0..3).map(|k| hi[k] - lo[k]).fold(0.0f32, f32::max);
    (center, size)
}

/// Cloud space to the point graph's normalised space: centred on the
/// robust frame, its largest side `TARGET_DIAMETER`.
pub(crate) fn box_fit(points: &[[f32; 3]]) -> Mat4 {
    let (center, size) = robust_frame(points);
    if size <= 0.0 || !size.is_finite() {
        return IDENTITY;
    }
    let k = TARGET_DIAMETER / size.max(1e-6);
    mul(&scale([k; 3]), &translation([-center[0], -center[1], -center[2]]))
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::super::camera::transform_point;

    #[test]
    fn a_clean_cloud_frames_its_exact_box() {
        // A 2 x 1 x 0.5 grid at (10, -3, 4): the box is the raw box.
        let mut pts = Vec::new();
        for i in 0..21 {
            for j in 0..11 {
                for k in 0..6 {
                    pts.push([10.0 + i as f32 * 0.1 - 1.0, -3.0 + j as f32 * 0.1 - 0.5, 4.0 + k as f32 * 0.1 - 0.25]);
                }
            }
        }
        let (c, size) = robust_frame(&pts);
        assert!((c[0] - 10.0).abs() < 1e-4 && (c[1] + 3.0).abs() < 1e-4 && (c[2] - 4.0).abs() < 1e-4, "{c:?}");
        assert!((size - 2.0).abs() < 1e-4, "{size}");
        let m = box_fit(&pts);
        let far = transform_point(&m, [11.0, -3.0, 4.0]);
        assert!((far[0] - 2.0).abs() < 1e-4, "{far:?}");
    }

    #[test]
    fn a_stray_point_does_not_shrink_the_frame() {
        let mut pts: Vec<[f32; 3]> = (0..1000).map(|i| [(i % 10) as f32 * 0.1, ((i / 10) % 10) as f32 * 0.1, (i / 100) as f32 * 0.1]).collect();
        pts.push([500.0, 0.0, 0.0]);
        let (_, size) = robust_frame(&pts);
        assert!((size - 0.9).abs() < 1e-4, "{size}");
    }
}
