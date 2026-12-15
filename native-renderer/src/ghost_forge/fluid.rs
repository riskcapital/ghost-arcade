//! The shared fluid: the stage smoke's 64³ velocity and smoke field (the
//! tank in plume.wgsl, semi-Lagrangian advection, a Jacobi pressure
//! projection, swept along by visible moving surfaces) as an engine service.
//! Anything may stir it with impulses: a scene's `smoke.impulses`, a lamp
//! that moves (the Loom's pendulum, the Orrery's beacon) and meshes whose
//! transform moves. Cloth (xpbd.rs) reads its velocity as wind.

/// One stir of the field this frame.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Impulse {
    pub(crate) position: [f32; 3],
    pub(crate) radius: f32,
    /// The velocity the air there is pulled toward (m/s).
    pub(crate) velocity: [f32; 3],
    /// Smoke added (0: only moves what is there).
    pub(crate) smoke: f32,
}

impl Impulse {
    /// A scene's `smoke.impulses` entry: `{position, radius, velocity, smoke}`.
    pub(crate) fn parse(v: &serde_json::Value) -> Option<Self> {
        let vec3 = |k: &str| -> Option<[f32; 3]> {
            let a = v.get(k)?.as_array()?;
            let f = |i: usize| a.get(i).and_then(serde_json::Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite());
            Some([f(0)?, f(1)?, f(2)?])
        };
        let num = |k: &str, lo: f32, hi: f32, d: f32| v.get(k).and_then(serde_json::Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite()).map_or(d, |x| x.clamp(lo, hi));
        Some(Self {
            position: vec3("position")?,
            radius: num("radius", 0.02, 3.0, 0.25),
            velocity: vec3("velocity").unwrap_or([0.0; 3]).map(|x| x.clamp(-20.0, 20.0)),
            smoke: num("smoke", 0.0, 4.0, 0.0),
        })
    }
}

/// Impulses from what moved since last frame: each lamp that travelled
/// (`lights`: now and then) and each mesh whose origin did (`origins`).
pub(crate) fn motion_impulses(lights: &[([f32; 3], [f32; 3])], origins: &[([f32; 3], [f32; 3])], dt: f32) -> Vec<Impulse> {
    let dt = dt.max(1.0 / 240.0);
    lights
        .iter()
        .map(|l| (l, 0.3))
        .chain(origins.iter().map(|o| (o, 0.45)))
        .filter_map(|((now, then), radius)| {
            let v: [f32; 3] = std::array::from_fn(|k| (now[k] - then[k]) / dt);
            let speed = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt();
            (speed > 0.05 && speed < 40.0).then_some(Impulse { position: *now, radius, velocity: v.map(|x| x * 0.8), smoke: 0.0 })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_swinging_lamp_stirs_the_air_and_a_still_one_does_not() {
        let moved = motion_impulses(&[([1.0, 2.0, 0.0], [0.98, 2.0, 0.0]), ([0.0; 3], [0.0; 3])], &[], 1.0 / 60.0);
        assert_eq!(moved.len(), 1);
        assert!((moved[0].velocity[0] - 0.96).abs() < 1e-3);
        // A cut (a jump far too fast to be motion) stirs nothing.
        assert!(motion_impulses(&[([9.0, 0.0, 0.0], [0.0; 3])], &[], 1.0 / 60.0).is_empty());
        let parsed = Impulse::parse(&serde_json::json!({ "position": [0, 1, 0], "velocity": [0, 99, 0], "smoke": 1 })).unwrap();
        assert_eq!(parsed.velocity[1], 20.0);
        assert!(Impulse::parse(&serde_json::json!({ "radius": 1 })).is_none());
    }
}
