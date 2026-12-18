//! Stopping an in-core recording without holding the render loop.
//!
//! Stop is a job, not a call: the recorder stops taking frames at once, the
//! captures already on the GPU drain as their work completes, and the writer
//! finalizes the file on its own time. The render loop and IPC keep moving;
//! the editor polls the job until it reaches one terminal result. Success is
//! only reported after the writer itself says the file is complete.

use serde_json::{json, Value};
use std::time::{Duration, Instant};

/// How long captures already submitted get to reach the encoder.
pub(crate) const STOP_DRAIN_LIMIT: Duration = Duration::from_secs(2);
/// How long the writer gets to finalize before the take is reported failed.
/// The file is left where it is for recovery either way.
pub(crate) const STOP_FINISH_LIMIT: Duration = Duration::from_secs(45);

/// What a stop job needs from a platform recorder. Nothing here may block.
pub(crate) trait StoppableRecorder {
    fn has_pending(&self) -> bool;
    /// Hand captures whose GPU work has completed to the encoder.
    fn drain_completed(&mut self) -> Result<(), String>;
    /// Ask the writer to finalize. Returns at once.
    fn begin_finish(&mut self) -> Result<(), String>;
    /// `None` while finalizing, then the writer's verdict.
    fn poll_finish(&mut self) -> Option<Result<(), String>>;
    fn frames_encoded(&self) -> u64;
    fn duration_seconds(&self) -> f64;
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum StopPhase {
    Draining,
    Finalizing,
    Complete { frames: u64, duration_seconds: f64 },
    Failed { error: String, frames: u64 },
}

impl StopPhase {
    pub(crate) fn terminal(&self) -> bool {
        matches!(self, StopPhase::Complete { .. } | StopPhase::Failed { .. })
    }
}

pub(crate) struct RecordingStopJob<R: StoppableRecorder> {
    pub(crate) id: u64,
    recorder: Option<R>,
    phase: StopPhase,
    stopped_at: Instant,
    finish_started_at: Option<Instant>,
    /// A failure that ended the take before Stop (the file still finalizes).
    prior_error: Option<String>,
}

impl<R: StoppableRecorder> RecordingStopJob<R> {
    pub(crate) fn new(id: u64, recorder: R, now: Instant, prior_error: Option<String>) -> Self {
        let mut job = Self {
            id,
            recorder: Some(recorder),
            phase: StopPhase::Draining,
            stopped_at: now,
            finish_started_at: None,
            prior_error,
        };
        if job.prior_error.is_some() {
            // A recorder that already failed gets no more frames.
            job.start_finish(now);
        }
        job
    }

    pub(crate) fn phase(&self) -> &StopPhase {
        &self.phase
    }

    fn fail(&mut self, error: String) {
        let frames = self.recorder.as_ref().map(|r| r.frames_encoded()).unwrap_or(0);
        self.phase = StopPhase::Failed { error, frames };
    }

    fn start_finish(&mut self, now: Instant) {
        let Some(recorder) = self.recorder.as_mut() else {
            return;
        };
        self.finish_started_at = Some(now);
        match recorder.begin_finish() {
            Ok(()) => self.phase = StopPhase::Finalizing,
            Err(err) => self.fail(err),
        }
    }

    /// Move the job on. Cheap and non-blocking; call it after frames, on GPU
    /// completions and whenever the editor asks for the state.
    pub(crate) fn step(&mut self, now: Instant) -> &StopPhase {
        if self.phase == StopPhase::Draining {
            let drained = match self.recorder.as_mut() {
                Some(recorder) => recorder.drain_completed().map(|()| !recorder.has_pending()),
                None => Ok(true),
            };
            match drained {
                Err(err) => {
                    self.prior_error = Some(err);
                    self.start_finish(now);
                }
                Ok(done) => {
                    if done || now.duration_since(self.stopped_at) >= STOP_DRAIN_LIMIT {
                        self.start_finish(now);
                    }
                }
            }
        }
        if self.phase == StopPhase::Finalizing {
            let verdict = self.recorder.as_mut().and_then(|r| r.poll_finish());
            match verdict {
                Some(Ok(())) => {
                    let recorder = self.recorder.as_ref().expect("finalizing has a recorder");
                    let frames = recorder.frames_encoded();
                    let duration_seconds = recorder.duration_seconds();
                    if let Some(error) = self.prior_error.clone() {
                        self.fail(error);
                    } else if frames == 0 {
                        self.fail("Recording captured no frames.".to_string());
                    } else {
                        self.phase = StopPhase::Complete { frames, duration_seconds };
                    }
                }
                Some(Err(err)) => self.fail(err),
                None => {
                    let started = self.finish_started_at.unwrap_or(self.stopped_at);
                    if now.duration_since(started) >= STOP_FINISH_LIMIT {
                        self.fail("native recording: the file did not finish writing in time".to_string());
                    }
                }
            }
        }
        &self.phase
    }

    /// The job as the editor polls it. A job that timed out keeps its
    /// recorder until it is replaced, so nothing frees a writer mid-finish.
    pub(crate) fn json(&self) -> Value {
        match &self.phase {
            StopPhase::Draining => json!({ "job": self.id, "phase": "draining" }),
            StopPhase::Finalizing => json!({ "job": self.id, "phase": "finalizing" }),
            StopPhase::Complete { frames, duration_seconds } => json!({
                "job": self.id, "phase": "complete", "frames": frames, "duration_seconds": duration_seconds,
            }),
            StopPhase::Failed { error, frames } => json!({
                "job": self.id, "phase": "failed", "error": error, "frames": frames,
            }),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::rc::Rc;

    /// A recorder whose GPU captures and writer finish are driven by the test.
    #[derive(Default)]
    struct Script {
        pending: u32,
        frames: u64,
        finish_calls: u32,
        verdict: Option<Result<(), String>>,
        drain_error: Option<String>,
    }

    struct FakeRecorder(Rc<RefCell<Script>>);

    impl StoppableRecorder for FakeRecorder {
        fn has_pending(&self) -> bool {
            self.0.borrow().pending > 0
        }
        fn drain_completed(&mut self) -> Result<(), String> {
            let mut s = self.0.borrow_mut();
            if let Some(err) = s.drain_error.take() {
                return Err(err);
            }
            Ok(())
        }
        fn begin_finish(&mut self) -> Result<(), String> {
            self.0.borrow_mut().finish_calls += 1;
            Ok(())
        }
        fn poll_finish(&mut self) -> Option<Result<(), String>> {
            self.0.borrow().verdict.clone()
        }
        fn frames_encoded(&self) -> u64 {
            self.0.borrow().frames
        }
        fn duration_seconds(&self) -> f64 {
            self.0.borrow().frames as f64 / 30.0
        }
    }

    fn job(script: &Rc<RefCell<Script>>, now: Instant) -> RecordingStopJob<FakeRecorder> {
        RecordingStopJob::new(1, FakeRecorder(Rc::clone(script)), now, None)
    }

    #[test]
    fn a_slow_writer_never_blocks_and_success_waits_for_the_file() {
        let script = Rc::new(RefCell::new(Script { pending: 2, frames: 90, ..Default::default() }));
        let t0 = Instant::now();
        let mut job = job(&script, t0);
        // Captures still on the GPU: keep draining, do not finalize yet.
        assert_eq!(job.step(t0), &StopPhase::Draining);
        assert_eq!(script.borrow().finish_calls, 0);
        script.borrow_mut().pending = 0;
        assert_eq!(job.step(t0 + Duration::from_millis(16)), &StopPhase::Finalizing);
        // The writer takes three seconds. Every step returns at once and none
        // of them reports success early.
        for ms in (0..3000).step_by(100) {
            let started = Instant::now();
            assert_eq!(job.step(t0 + Duration::from_millis(16 + ms)), &StopPhase::Finalizing);
            assert!(started.elapsed() < Duration::from_millis(5));
        }
        script.borrow_mut().verdict = Some(Ok(()));
        assert_eq!(
            job.step(t0 + Duration::from_secs(4)),
            &StopPhase::Complete { frames: 90, duration_seconds: 3.0 }
        );
        assert_eq!(script.borrow().finish_calls, 1, "finalize is asked for exactly once");
        // Terminal: further steps keep the same single result.
        assert!(job.step(t0 + Duration::from_secs(9)).terminal());
        assert_eq!(script.borrow().finish_calls, 1);
    }

    #[test]
    fn captures_stuck_on_the_gpu_do_not_hold_the_stop_forever() {
        let script = Rc::new(RefCell::new(Script { pending: 1, frames: 10, ..Default::default() }));
        let t0 = Instant::now();
        let mut job = job(&script, t0);
        assert_eq!(job.step(t0 + Duration::from_millis(1999)), &StopPhase::Draining);
        assert_eq!(job.step(t0 + STOP_DRAIN_LIMIT), &StopPhase::Finalizing);
    }

    #[test]
    fn a_timeout_cancellation_or_device_error_is_never_success() {
        let t0 = Instant::now();
        // Timeout: the writer never answers.
        let script = Rc::new(RefCell::new(Script { frames: 50, ..Default::default() }));
        let mut timed_out = job(&script, t0);
        timed_out.step(t0);
        assert!(matches!(timed_out.step(t0 + STOP_FINISH_LIMIT), StopPhase::Failed { frames: 50, .. }));

        // Cancelled / failed writer with frames written.
        let script = Rc::new(RefCell::new(Script {
            frames: 50,
            verdict: Some(Err("native recording: finish cancelled: x".into())),
            ..Default::default()
        }));
        let mut cancelled = job(&script, t0);
        assert!(matches!(cancelled.step(t0), StopPhase::Failed { .. }));

        // A device error while draining still finalizes the file (for
        // recovery) but reports the failure.
        let script = Rc::new(RefCell::new(Script {
            pending: 1,
            frames: 20,
            drain_error: Some("capture IOSurface went away".into()),
            verdict: Some(Ok(())),
            ..Default::default()
        }));
        let mut device = job(&script, t0);
        match device.step(t0) {
            StopPhase::Failed { error, .. } => assert!(error.contains("IOSurface")),
            other => panic!("expected failure, got {other:?}"),
        }
        assert_eq!(script.borrow().finish_calls, 1);

        // A recorder that failed during the take.
        let script = Rc::new(RefCell::new(Script { frames: 20, verdict: Some(Ok(())), ..Default::default() }));
        let mut failed = RecordingStopJob::new(2, FakeRecorder(Rc::clone(&script)), t0, Some("append failed".into()));
        assert_eq!(script.borrow().finish_calls, 1);
        assert!(matches!(failed.step(t0), StopPhase::Failed { .. }));

        // No frames at all.
        let script = Rc::new(RefCell::new(Script { verdict: Some(Ok(())), ..Default::default() }));
        let mut empty = job(&script, t0);
        assert!(matches!(empty.step(t0), StopPhase::Failed { frames: 0, .. }));
        assert_eq!(empty.json()["phase"], "failed");
    }
}
