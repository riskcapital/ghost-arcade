//! How large a Forge layer renders before temporal AA brings it to the
//! output (`OpticsSettings::render_scale`).
//!
//! - By output size, when a scene does not say: native up to 1080p, 75% at
//!   1440p, 67% at 4K. Sixteen jittered samples settle the difference, and
//!   contrast-adaptive sharpening (optics.rs `fs_cas`) restores edge bite.
//! - A live governor under that: while the GPU frame runs past ~87% of the
//!   frame for 6 frames in a row, one step down (to 60% at least); after
//!   30 frames under ~63% one step back up. A step never comes back within
//!   two seconds of the last, so it cannot flicker.
//! - An offline render (a video or Perfect Loop export) is always native.

/// The governor's steps, largest first.
pub(crate) const STEPS: [f32; 5] = [1.0, 0.9, 0.8, 0.7, 0.6];
const OVER: f64 = 0.87;
const UNDER: f64 = 0.63;
const OVER_FRAMES: u32 = 6;
const UNDER_FRAMES: u32 = 30;
const SETTLE_FRAMES: u32 = 120;

/// The scale an output `height` pixels high renders at when the scene does
/// not choose.
pub(crate) fn auto_scale(height: u32) -> f32 {
    match height {
        0..=1100 => 1.0,
        1101..=1500 => 0.75,
        _ => 0.67,
    }
}

#[derive(Clone, Debug, Default)]
pub(crate) struct Governor {
    /// Steps down from the base (0: the base itself).
    level: usize,
    over: u32,
    under: u32,
    since_step: u32,
    sample: u64,
}

impl Governor {
    /// A frame's whole GPU time `ms` (a new `sample` each measured frame)
    /// against the frame period at `fps`.
    pub(crate) fn observe(&mut self, sample: u64, ms: f64, fps: u32) {
        if sample == self.sample || fps == 0 || !ms.is_finite() || ms <= 0.0 {
            return;
        }
        self.sample = sample;
        self.since_step = self.since_step.saturating_add(1);
        let load = ms * f64::from(fps) / 1000.0;
        if load > OVER {
            self.over += 1;
            self.under = 0;
        } else if load < UNDER {
            self.under += 1;
            self.over = 0;
        } else {
            self.over = 0;
            self.under = 0;
        }
        let settled = self.since_step >= SETTLE_FRAMES;
        if self.over >= OVER_FRAMES && self.level + 1 < STEPS.len() && (settled || self.level == 0) {
            self.level += 1;
            self.since_step = 0;
            self.over = 0;
        } else if self.under >= UNDER_FRAMES && self.level > 0 && settled {
            self.level -= 1;
            self.since_step = 0;
            self.under = 0;
        }
    }

    /// The scale to render at: the governor's step, never above `base`.
    pub(crate) fn scale(&self, base: f32) -> f32 {
        STEPS[self.level].min(base)
    }

    pub(crate) fn reset(&mut self) {
        *self = Self::default();
    }
}

/// What a layer renders at: native offline; else the scene's own scale or
/// the output's, under the governor.
pub(crate) fn render_scale(scene: f32, auto: bool, offline: bool, output_height: u32, governor: &Governor) -> f32 {
    if offline {
        return 1.0;
    }
    let base = if auto { auto_scale(output_height) } else { scene };
    governor.scale(base)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn auto_scale_follows_the_output() {
        assert_eq!(auto_scale(1080), 1.0);
        assert_eq!(auto_scale(1440), 0.75);
        assert_eq!(auto_scale(2160), 0.67);
        let g = Governor::default();
        assert_eq!(render_scale(0.8, false, false, 2160, &g), 0.8);
        assert_eq!(render_scale(0.8, true, false, 2160, &g), 0.67);
        assert_eq!(render_scale(0.8, true, true, 2160, &g), 1.0);
    }

    #[test]
    fn the_governor_steps_down_fast_up_slow_and_never_flickers() {
        let mut g = Governor::default();
        let mut sample = 0;
        let mut feed = |g: &mut Governor, ms: f64, frames: u32| {
            for _ in 0..frames {
                sample += 1;
                g.observe(sample, ms, 60);
            }
        };
        feed(&mut g, 12.0, 100);
        assert_eq!(g.scale(1.0), 1.0, "a frame in budget stays native");
        feed(&mut g, 16.0, 6);
        assert_eq!(g.scale(1.0), 0.9, "six frames over budget: one step down");
        feed(&mut g, 16.0, 6);
        assert_eq!(g.scale(1.0), 0.9, "not a second step before it settled");
        feed(&mut g, 16.0, SETTLE_FRAMES);
        assert_eq!(g.scale(1.0), 0.8);
        feed(&mut g, 8.0, 29);
        assert_eq!(g.scale(1.0), 0.8, "not up after 29 light frames right after a step");
        feed(&mut g, 8.0, SETTLE_FRAMES);
        assert_eq!(g.scale(1.0), 0.9);
        // The same sample twice (no new GPU time) counts once.
        let before = g.clone();
        g.observe(sample, 16.0, 60);
        assert_eq!(g.level, before.level);
        assert_eq!(g.over, before.over);
        // Never above the base.
        assert_eq!(g.scale(0.67), 0.67);
    }
}
