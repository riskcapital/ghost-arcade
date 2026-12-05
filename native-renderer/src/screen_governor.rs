//! Whether full-detail Screens may composite on their own this frame.
//!
//! A full-detail Screen re-runs the whole compositor at its own resolution
//! (ScreenDetail). Two of them on 4K displays tripled the GPU work of a
//! frame: on an M1 Max the core went 60 -> 30 -> 16 -> 7 -> 2 fps with the
//! GPU pinned, until the editor's commands piled up unanswered. A heavy rig
//! must drop to a lighter picture, never to no picture: while the whole
//! frame's GPU time stays over budget, full-detail Screens are held to the
//! shared master (one composite for all of them).
//!
//! Holding is cheap to undo, so it is tried again after a while; if the
//! frame goes straight back over budget the next hold is twice as long (up
//! to a few minutes), so a rig that cannot afford full detail does not
//! flicker between the two every few seconds.

use std::time::{Duration, Instant};

/// Frames over budget in a row that hold full detail.
const OVER_BUDGET_FRAMES: u32 = 8;
/// Far over budget (a frame taking this many periods), two frames in a row
/// are enough: at 1 fps eight frames would be eight seconds of slideshow.
const FAR_OVER_BUDGET: f64 = 2.0;
const FAR_OVER_BUDGET_FRAMES: u32 = 2;
/// Whole-frame GPU time over this share of the frame period is over budget.
const OVER_BUDGET: f64 = 0.95;
const FIRST_HOLD: Duration = Duration::from_secs(10);
const LONGEST_HOLD: Duration = Duration::from_secs(320);
/// Tripping again this soon after a hold ended doubles the next hold.
const RETRIP_WINDOW: Duration = Duration::from_secs(5);

#[derive(Clone, Debug)]
pub(crate) struct ScreenGovernor {
    over_frames: u32,
    held_until: Option<Instant>,
    released_at: Option<Instant>,
    next_hold: Duration,
    holds: u64,
    /// Never hold (GA_CORE_SCREEN_FULL_DETAIL=always, for tests that compare
    /// Screens on a software adapter, where every frame is over budget).
    never_hold: bool,
}

impl Default for ScreenGovernor {
    fn default() -> Self {
        Self { over_frames: 0, held_until: None, released_at: None, next_hold: FIRST_HOLD, holds: 0,
            never_hold: std::env::var("GA_CORE_SCREEN_FULL_DETAIL").is_ok_and(|value| value.trim().eq_ignore_ascii_case("always")) }
    }
}

impl ScreenGovernor {
    /// One frame: its whole GPU time, the frame period, and whether any
    /// Screen was drawn in full detail (only those frames can show that full
    /// detail is too much).
    pub(crate) fn observe(&mut self, now: Instant, frame_gpu_ms: f64, budget_ms: f64, full_detail_drawn: bool) {
        if self.never_hold {
            return;
        }
        if let Some(until) = self.held_until {
            if now < until {
                return;
            }
            self.held_until = None;
            self.released_at = Some(now);
            self.over_frames = 0;
        }
        if !full_detail_drawn || budget_ms <= 0.0 || !frame_gpu_ms.is_finite() {
            self.over_frames = 0;
            return;
        }
        if frame_gpu_ms > budget_ms * OVER_BUDGET {
            self.over_frames += 1;
        } else {
            self.over_frames = 0;
        }
        let far_over = frame_gpu_ms > budget_ms * FAR_OVER_BUDGET && self.over_frames >= FAR_OVER_BUDGET_FRAMES;
        if self.over_frames >= OVER_BUDGET_FRAMES || far_over {
            let retrip = self.released_at.is_some_and(|at| now.saturating_duration_since(at) <= RETRIP_WINDOW);
            self.next_hold = if retrip { (self.next_hold * 2).min(LONGEST_HOLD) } else { FIRST_HOLD };
            self.held_until = Some(now + self.next_hold);
            self.holds = self.holds.saturating_add(1);
            self.over_frames = 0;
        }
    }

    pub(crate) fn full_detail_allowed(&self, now: Instant) -> bool {
        self.held_until.is_none_or(|until| now >= until)
    }

    pub(crate) fn holds(&self) -> u64 {
        self.holds
    }

    pub(crate) fn held_for_ms(&self, now: Instant) -> u64 {
        self.held_until.map_or(0, |until| until.saturating_duration_since(now).as_millis() as u64)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const BUDGET: f64 = 1000.0 / 60.0;

    #[test]
    fn a_frame_over_budget_with_full_detail_holds_it_and_lets_go_later() {
        let start = Instant::now();
        let mut governor = ScreenGovernor::default();
        for frame in 0..OVER_BUDGET_FRAMES - 1 {
            governor.observe(start + Duration::from_millis(frame as u64 * 20), 20.0, BUDGET, true);
            assert!(governor.full_detail_allowed(start));
        }
        let tripped = start + Duration::from_secs(1);
        governor.observe(tripped, 20.0, BUDGET, true);
        assert!(!governor.full_detail_allowed(tripped));
        assert_eq!(governor.holds(), 1);
        // Held frames are light (shared): they say nothing about full detail.
        governor.observe(tripped + Duration::from_secs(2), 5.0, BUDGET, false);
        assert!(!governor.full_detail_allowed(tripped + Duration::from_secs(2)));
        assert!(governor.full_detail_allowed(tripped + FIRST_HOLD));
    }

    #[test]
    fn never_hold_keeps_full_detail_however_slow_the_frames() {
        let start = Instant::now();
        let mut governor = ScreenGovernor { never_hold: true, ..ScreenGovernor::default() };
        for frame in 0..OVER_BUDGET_FRAMES * 2 {
            governor.observe(start + Duration::from_secs(frame as u64), 870.0, BUDGET, true);
        }
        assert!(governor.full_detail_allowed(start + Duration::from_secs(60)));
        assert_eq!(governor.holds(), 0);
    }

    #[test]
    fn a_frame_far_over_budget_holds_full_detail_after_two_frames() {
        let start = Instant::now();
        let mut governor = ScreenGovernor::default();
        governor.observe(start, 870.0, BUDGET, true);
        assert!(governor.full_detail_allowed(start));
        governor.observe(start + Duration::from_secs(1), 870.0, BUDGET, true);
        assert!(!governor.full_detail_allowed(start + Duration::from_secs(1)));
    }

    #[test]
    fn tripping_straight_after_a_hold_doubles_the_next_one() {
        let start = Instant::now();
        let mut governor = ScreenGovernor::default();
        let mut now = start;
        let trip = |governor: &mut ScreenGovernor, now: &mut Instant| {
            for _ in 0..OVER_BUDGET_FRAMES {
                *now += Duration::from_millis(20);
                governor.observe(*now, 20.0, BUDGET, true);
            }
        };
        trip(&mut governor, &mut now);
        assert_eq!(governor.held_for_ms(now), FIRST_HOLD.as_millis() as u64);
        now += FIRST_HOLD;
        trip(&mut governor, &mut now);
        assert!(!governor.full_detail_allowed(now));
        assert_eq!(governor.held_for_ms(now), (FIRST_HOLD * 2).as_millis() as u64);
    }

    #[test]
    fn a_rig_inside_budget_or_without_full_detail_is_never_held() {
        let start = Instant::now();
        let mut governor = ScreenGovernor::default();
        for frame in 0..1000u64 {
            let now = start + Duration::from_millis(frame * 16);
            governor.observe(now, 14.0, BUDGET, true);
            governor.observe(now, 80.0, BUDGET, false);
            assert!(governor.full_detail_allowed(now));
        }
        assert_eq!(governor.holds(), 0);
    }
}
