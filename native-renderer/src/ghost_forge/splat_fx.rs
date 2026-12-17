//! A point cloud's effect in Apparition (splat_4d.rs `fx_pose`): which one,
//! and what drives it. The drive turns the app's controls into `x`, how far
//! into the effect the cloud is this frame (0 = at rest), smoothly, on the
//! core's own clock, so motion never steps with the rate params arrive at:
//!
//! - Manual: `amount` as it is (a Mod / Audio / Auto chip moves it), eased.
//! - Beat: each rise of `impulse` (the show's beat) kicks it; it eases in and
//!   settles back within `1 / rate` seconds.
//! - LFO: a sine, `rate` cycles a second.
//! - Audio: the music `level`, smoothed (rises in ~0.15 s, falls in ~0.5 s).
//! - Loop: out and back, `rate` round trips a second, easing at both ends.

use serde_json::Value;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub(crate) enum FxKind {
    #[default]
    None = 0,
    Shatter = 1,
    Dust = 2,
    Explode = 3,
    Slice = 4,
    Melt = 5,
    Vortex = 6,
    Pulse = 7,
    Magnet = 8,
}

impl FxKind {
    pub(crate) fn parse(name: &str) -> Self {
        match name {
            "shatter" => Self::Shatter,
            "dust" => Self::Dust,
            "explode" => Self::Explode,
            "slice" => Self::Slice,
            "melt" => Self::Melt,
            "vortex" => Self::Vortex,
            "pulse" => Self::Pulse,
            "magnet" => Self::Magnet,
            _ => Self::None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub(crate) enum FxDrive {
    #[default]
    Manual,
    Beat,
    Lfo,
    Audio,
    Loop,
}

/// The effect a splat producer asks for (`fx*` keys).
#[derive(Clone, Copy, Debug, PartialEq, Default)]
pub(crate) struct SplatFx {
    pub(crate) kind: FxKind,
    pub(crate) drive: FxDrive,
    /// How far at most (0..1.5).
    pub(crate) amount: f32,
    /// Cycles a second (LFO, Loop), or how fast a beat settles (Beat).
    pub(crate) rate: f32,
    /// Magnetize: 0 sphere, 1 torus, 2 cube, 3 ring. Slice: 0 up, 1 across, 2 depth.
    pub(crate) shape: f32,
    /// The show's beat (0..1, rises on a hit).
    pub(crate) impulse: f32,
    /// The music level (0..1).
    pub(crate) level: f32,
}

impl SplatFx {
    pub(crate) fn parse(v: &Value) -> Self {
        let f = |key: &str, lo: f32, hi: f32, fallback: f32| {
            v.get(key).and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite()).map_or(fallback, |x| x.clamp(lo, hi))
        };
        Self {
            kind: FxKind::parse(v.get("fx").and_then(Value::as_str).unwrap_or("")),
            drive: match v.get("fxDrive").and_then(Value::as_str).unwrap_or("") {
                "beat" => FxDrive::Beat,
                "lfo" => FxDrive::Lfo,
                "audio" => FxDrive::Audio,
                "loop" => FxDrive::Loop,
                _ => FxDrive::Manual,
            },
            amount: f("fxAmount", 0.0, 1.5, 0.0),
            rate: f("fxRate", 0.01, 8.0, 0.5),
            shape: f("fxShape", 0.0, 3.0, 0.0),
            impulse: f("fxImpulse", 0.0, 4.0, 0.0),
            level: f("fxLevel", 0.0, 4.0, 0.0),
        }
    }
}

/// One cloud's drive between frames.
#[derive(Clone, Copy, Debug)]
pub(crate) struct FxState {
    /// Seconds since the last beat kick (large: none yet).
    age: f32,
    /// The lowest impulse since the last kick (a rise over it fires).
    floor: f32,
    held: bool,
    level: f32,
    /// `x` this frame and a frame ago (motion vectors).
    pub(crate) x: f32,
    pub(crate) prev: f32,
}

impl Default for FxState {
    fn default() -> Self {
        Self { age: 1e3, floor: 0.0, held: false, level: 0.0, x: 0.0, prev: 0.0 }
    }
}

impl FxState {
    /// Advance one frame of `dt` seconds at clock `time`; returns `x`.
    pub(crate) fn step(&mut self, fx: &SplatFx, time: f32, dt: f32) -> f32 {
        self.prev = self.x;
        let dt = dt.clamp(0.0, 0.25);
        self.age += dt;
        // Beat: a rise of 0.25 over the lowest since the last kick fires; it
        // re-arms once the impulse falls back.
        if self.held {
            if fx.impulse < 0.15 {
                self.held = false;
                self.floor = fx.impulse;
            }
        } else if fx.impulse > self.floor + 0.25 {
            self.age = 0.0;
            self.held = true;
        } else {
            self.floor = self.floor.min(fx.impulse);
        }
        // Audio: quick up, slow down.
        let k = if fx.level > self.level { 1.0 - (-dt / 0.15).exp() } else { 1.0 - (-dt / 0.5).exp() };
        self.level += (fx.level - self.level) * k;
        let x = match fx.drive {
            FxDrive::Manual => fx.amount,
            FxDrive::Beat => fx.amount * beat_envelope(self.age, fx.rate),
            FxDrive::Lfo => fx.amount * (0.5 - 0.5 * (std::f32::consts::TAU * fx.rate * time).cos()),
            FxDrive::Audio => fx.amount * self.level.clamp(0.0, 1.0),
            FxDrive::Loop => {
                let phase = (fx.rate * time).rem_euclid(1.0);
                let tri = if phase < 0.5 { phase * 2.0 } else { (1.0 - phase) * 2.0 };
                fx.amount * smoothstep(tri)
            }
        };
        // A manual amount arrives in steps: ease toward it.
        self.x = match fx.drive {
            FxDrive::Manual => self.x + (x - self.x) * (1.0 - (-dt / 0.08).exp()),
            _ => x,
        };
        if fx.kind == FxKind::None {
            self.x = 0.0;
        }
        self.x
    }
}

/// A beat's shape: eases in over ~70 ms, holds a moment, and settles back
/// within `1 / rate` seconds. 0 before the first kick.
pub(crate) fn beat_envelope(age: f32, rate: f32) -> f32 {
    if age > 60.0 {
        return 0.0;
    }
    let settle = 1.0 / rate.max(0.05);
    let attack = 1.0 - (-age / 0.035).exp();
    // Holds the hit for a moment, then eases home.
    let hold = 0.08f32.min(settle * 0.25);
    let release = (-(age - hold).max(0.0) * 4.0 / settle).exp();
    attack * release
}

fn smoothstep(t: f32) -> f32 {
    let t = t.clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fx(drive: &str, amount: f32, rate: f32) -> SplatFx {
        SplatFx::parse(&serde_json::json!({ "fx": "dust", "fxDrive": drive, "fxAmount": amount, "fxRate": rate }))
    }

    #[test]
    fn every_drive_stays_smooth_and_in_range() {
        for drive in ["manual", "beat", "lfo", "audio", "loop"] {
            let mut f = fx(drive, 1.0, 1.0);
            let mut state = FxState::default();
            let mut last = 0.0f32;
            for frame in 0..600 {
                let t = frame as f32 / 60.0;
                // A beat every half second, a level that jumps.
                f.impulse = if frame % 30 < 3 { 1.0 } else { 0.0 };
                f.level = if (frame / 45) % 2 == 0 { 0.9 } else { 0.1 };
                let x = state.step(&f, t, 1.0 / 60.0);
                assert!((0.0..=1.0001).contains(&x), "{drive} at {t}: {x}");
                if frame > 0 {
                    assert!((x - last).abs() < 0.4, "{drive} jumped {last} -> {x} at {t}");
                }
                last = x;
            }
        }
    }

    #[test]
    fn a_beat_kicks_and_settles() {
        let f = fx("beat", 1.0, 2.0);
        let mut state = FxState::default();
        assert_eq!(state.step(&f, 0.0, 1.0 / 60.0), 0.0);
        let kicked = SplatFx { impulse: 1.0, ..f };
        let mut peak = 0.0f32;
        for frame in 0..60 {
            peak = peak.max(state.step(&kicked, frame as f32 / 60.0, 1.0 / 60.0));
        }
        assert!(peak > 0.6, "{peak}");
        assert!(state.x < 0.05, "settles within a second at rate 2: {}", state.x);
    }
}
