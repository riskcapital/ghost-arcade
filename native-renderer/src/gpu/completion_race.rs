//! A wgpu-core 30 race the GPU completion thread must survive.
//!
//! `Device::maintain` waits for a submission with a timeout, reads the fence,
//! then retires finished submissions. If the wait times out (a frame slower
//! than the wait slice) and, before this thread retires anything, another
//! thread's poll sees the frame finish and retires it, this thread finds the
//! queue empty with its older fence value and trips an assertion its own
//! comment calls defensive. The completion thread died with it: no frame was
//! counted complete again and the core stopped drawing (seen on Linux CI on
//! lavapipe, whose frames take seconds, in step e of the smoke run).
//!
//! An empty queue means every submission, ours included, has finished. That
//! thread's own retire found nothing left to retire, so no callback is lost
//! by unwinding out of it. So that one assertion counts as "done"; every
//! other panic goes on as before.

use std::cell::Cell;
use std::panic::{self, AssertUnwindSafe};
use std::sync::Once;

const QUEUE_EMPTY_RACE: &str = "If the queue is empty, the current submission index";

thread_local! {
    /// Set while this thread runs a poll that may hit the race: the panic
    /// hook stays quiet for that one message, so the log shows no panic.
    static ABSORBING: Cell<bool> = const { Cell::new(false) };
}

fn panic_message(payload: &(dyn std::any::Any + Send)) -> &str {
    payload
        .downcast_ref::<String>()
        .map(String::as_str)
        .or_else(|| payload.downcast_ref::<&str>().copied())
        .unwrap_or("")
}

fn install_quiet_hook() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        let previous = panic::take_hook();
        panic::set_hook(Box::new(move |info| {
            if ABSORBING.with(Cell::get) && panic_message(info.payload()).contains(QUEUE_EMPTY_RACE) {
                return;
            }
            previous(info);
        }));
    });
}

/// Run `poll`. `None` when it hit the queue-empty race (the waited-for
/// submission has finished); any other panic carries on unwinding.
pub(crate) fn absorb_queue_empty_race<T>(poll: impl FnOnce() -> T) -> Option<T> {
    install_quiet_hook();
    ABSORBING.with(|flag| flag.set(true));
    let result = panic::catch_unwind(AssertUnwindSafe(poll));
    ABSORBING.with(|flag| flag.set(false));
    match result {
        Ok(value) => Some(value),
        Err(payload) if panic_message(payload.as_ref()).contains(QUEUE_EMPTY_RACE) => None,
        Err(payload) => panic::resume_unwind(payload),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_queue_empty_assertion_counts_as_done() {
        let outcome = absorb_queue_empty_race(|| -> u32 {
            let (current, wait) = (413u64, 414u64);
            assert!(
                current >= wait,
                "If the queue is empty, the current submission index ({}) should be at least the wait submission index ({})",
                current,
                wait,
            );
            1
        });
        assert_eq!(outcome, None);
    }

    #[test]
    fn a_normal_poll_passes_its_result_through() {
        assert_eq!(absorb_queue_empty_race(|| 7), Some(7));
    }

    #[test]
    fn any_other_panic_still_unwinds() {
        let caught = panic::catch_unwind(|| absorb_queue_empty_race(|| -> u32 { panic!("device lost") }));
        let payload = caught.expect_err("other panics must not be absorbed");
        assert_eq!(panic_message(payload.as_ref()), "device lost");
    }

    #[test]
    fn the_flag_is_cleared_after_each_poll() {
        let _ = absorb_queue_empty_race(|| 0);
        assert!(!ABSORBING.with(Cell::get));
        let _ = panic::catch_unwind(|| absorb_queue_empty_race(|| -> u32 { panic!("other") }));
        assert!(!ABSORBING.with(Cell::get));
    }
}
