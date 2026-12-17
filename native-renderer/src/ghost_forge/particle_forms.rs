//! Material coordinates for the live particle instruments. Sample only on
//! field creation. Preserve the sheet/strand identity as depth and radius,
//! so the simulation can send a continuous wave along it without a lookup.
use std::f32::consts::{PI, TAU};

pub(super) fn sample(form: &str, u: f32, v: f32, w: f32) -> [f32; 3] {
    let a = TAU * u;
    let b = 2.0 * v - 1.0;
    let fine = 2.0 * w - 1.0;
    match form {
        "induction" => {
            // Twist two banks of hairline traces into a common waist.
            let rib = (v * 48.).floor();
            let t = (rib % 24.) / 23.;
            let phase = (rib / 24.).floor() * PI + t * 1.58 + 1.82 * a;
            let r = 0.16 + 0.56 * (PI * (u - 0.5)).sin().abs() + 0.15 * t;
            [
                3.55 * (u - 0.5),
                r * phase.cos() + 0.024 * fine,
                r * phase.sin() + 0.08 * t,
            ]
        }
        "corona" => {
            // Interwoven, scalloped iris blades. Leave the pupil open.
            let lane = (v * 40.).floor() / 39.;
            let phi = a + 0.44 * lane;
            let r = 0.61 + 0.35 * lane + 0.09 * (a * 12. + lane * 2.).sin();
            [
                r * phi.cos(),
                r * phi.sin(),
                0.32 * (a * 6. + lane * 4.).cos() + 0.035 * fine,
            ]
        }
        "reconnection" => {
            // Two opposed plasma jets with narrow throats and rolled lips.
            let sign = if w < 0.5 { -1. } else { 1. };
            let x = 0.14 + 1.66 * u;
            let theta = TAU * v + u * 3.;
            let r = 0.08 + 0.68 * u * u + 0.12 * (12. * u).sin().abs();
            [
                x * sign,
                r * theta.cos() + sign * 0.22 * (x * 3.).sin(),
                r * theta.sin() + 0.08 * (2. * a).cos(),
            ]
        }
        "fanVault" => {
            // A fan of pleated crystal arches, tall enough for a portrait crop.
            let branch = (v * 21.).floor() / 10. - 1.;
            let reach = u.powf(1.4);
            let y = -0.94 + u * (1.92 - 0.47 * branch.abs());
            let x = branch * (0.1 + 1.28 * reach) + 0.08 * (a + branch * 3.).sin();
            [
                x + fine * 0.034 * u,
                y,
                0.39 * (branch * 11. + a).cos() + fine * 0.045,
            ]
        }
        "selvage" => {
            // Gather a broad cloth into ridges running across the projection.
            let fold = 1.9 * a + b * 1.95 + 0.51 * (b * 5.).sin();
            [
                3.8 * (u - 0.5),
                0.44 * fold.sin()
                    + 0.24 * (a * 3. - b).cos()
                    + 0.115 * (b * 22. - a).sin()
                    + fine * 0.012,
                b * 1.36,
            ]
        }
        "throat" => {
            // Eccentric rings in perspective, interrupted by deep axial seams.
            let z = (w * 44.).floor() / 43.;
            let phi = a + z * 5.;
            let r = 0.85 + 0.12 * (5. * a + z * 6.).cos() + 0.025 * b;
            [
                r * phi.cos() + 0.32 * (5. * z).sin(),
                r * phi.sin() + 0.16 * (8. * z).cos(),
                5.6 * (z - 0.58),
            ]
        }
        _ => unreachable!("unknown particle form"),
    }
}
