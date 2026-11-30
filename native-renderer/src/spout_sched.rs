//! The platform-free parts of the Spout senders (`win_spout.rs`): which
//! device a sender shares, and how a frame that could not be published at
//! once is handed to the sender's worker. Kept apart from the Win32 code so
//! the tests run on every platform.
#![cfg_attr(not(target_os = "windows"), allow(dead_code))]

use std::sync::{Arc, Condvar, Mutex, Weak};

/// Shared objects by key (a D3D11 device per adapter LUID): one is made on
/// first use and lives while anyone holds it.
pub(crate) struct SharedByKey<K, T> {
    entries: Mutex<Vec<(K, Weak<T>)>>,
}

impl<K: PartialEq + Clone, T> SharedByKey<K, T> {
    pub(crate) const fn new() -> Self {
        Self { entries: Mutex::new(Vec::new()) }
    }

    /// The live object for `key`, or the one `make` returns (kept for the
    /// next caller). A failed `make` leaves nothing behind.
    pub(crate) fn get_or_try_make<E>(&self, key: &K, make: impl FnOnce() -> Result<T, E>) -> Result<Arc<T>, E> {
        let mut entries = self.entries.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        entries.retain(|(_, weak)| weak.strong_count() > 0);
        if let Some(found) = entries.iter().find(|(k, _)| k == key).and_then(|(_, weak)| weak.upgrade()) {
            return Ok(found);
        }
        let made = Arc::new(make()?);
        entries.push((key.clone(), Arc::downgrade(&made)));
        Ok(made)
    }

    #[cfg(test)]
    fn live(&self) -> usize {
        let entries = self.entries.lock().unwrap();
        entries.iter().filter(|(_, weak)| weak.strong_count() > 0).count()
    }
}

struct SlotState<T> {
    item: Option<T>,
    closed: bool,
}

/// One pending item, newest wins: the render thread puts the frame a busy
/// receiver kept it from publishing, the sender's worker takes it. A frame
/// put over one not yet taken replaces it (that frame is dropped).
pub(crate) struct LatestSlot<T> {
    state: Mutex<SlotState<T>>,
    ready: Condvar,
}

impl<T> LatestSlot<T> {
    pub(crate) fn new() -> Self {
        Self { state: Mutex::new(SlotState { item: None, closed: false }), ready: Condvar::new() }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, SlotState<T>> {
        self.state.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// True when an item not yet taken was replaced.
    pub(crate) fn put(&self, item: T) -> bool {
        let mut state = self.lock();
        let replaced = state.item.replace(item).is_some();
        self.ready.notify_one();
        replaced
    }

    /// Forget the pending item: a newer frame was published directly.
    pub(crate) fn clear(&self) -> bool {
        self.lock().item.take().is_some()
    }

    /// The next item; None once closed (a pending item is then dropped).
    pub(crate) fn take_wait(&self) -> Option<T> {
        let mut state = self.lock();
        loop {
            if state.closed {
                return None;
            }
            if let Some(item) = state.item.take() {
                return Some(item);
            }
            state = self.ready.wait(state).unwrap_or_else(|poisoned| poisoned.into_inner());
        }
    }

    pub(crate) fn close(&self) {
        let mut state = self.lock();
        state.closed = true;
        state.item = None;
        self.ready.notify_all();
    }
}

/// Whether frame `seq` may still go into the Spout texture, `last` being the
/// newest frame already there. Checked under the sender's access mutex, so a
/// late worker never writes an older frame over a newer one.
pub(crate) fn newer_than_published(seq: u64, last: u64) -> bool {
    seq > last
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::thread;
    use std::time::Duration;

    #[test]
    fn shared_objects_are_reused_per_key_and_dropped_with_their_last_holder() {
        let shared: SharedByKey<u32, String> = SharedByKey::new();
        let a = shared.get_or_try_make::<()>(&1, || Ok("one".into())).unwrap();
        let again = shared.get_or_try_make::<()>(&1, || panic!("must reuse")).unwrap();
        assert!(Arc::ptr_eq(&a, &again));
        let b = shared.get_or_try_make::<()>(&2, || Ok("two".into())).unwrap();
        assert!(!Arc::ptr_eq(&a, &b));
        assert_eq!(shared.live(), 2);
        drop((a, again));
        assert_eq!(shared.live(), 1);
        let fresh = shared.get_or_try_make::<()>(&1, || Ok("one again".into())).unwrap();
        assert_eq!(fresh.as_str(), "one again");
    }

    #[test]
    fn a_failed_make_leaves_nothing_behind() {
        let shared: SharedByKey<u32, String> = SharedByKey::new();
        assert_eq!(shared.get_or_try_make(&1, || Err("no adapter")).unwrap_err(), "no adapter");
        assert_eq!(shared.live(), 0);
        assert!(shared.get_or_try_make::<()>(&1, || Ok("ok".into())).is_ok());
    }

    #[test]
    fn the_newest_pending_frame_wins() {
        let slot = LatestSlot::new();
        assert!(!slot.put(1));
        assert!(slot.put(2));
        assert_eq!(slot.take_wait(), Some(2));
        assert!(!slot.clear());
        slot.put(3);
        assert!(slot.clear());
        slot.close();
        assert_eq!(slot.take_wait(), None);
    }

    #[test]
    fn a_waiting_worker_wakes_for_a_frame_and_for_close() {
        let slot = Arc::new(LatestSlot::new());
        let worker = {
            let slot = slot.clone();
            thread::spawn(move || {
                let mut got = Vec::new();
                while let Some(item) = slot.take_wait() {
                    got.push(item);
                }
                got
            })
        };
        thread::sleep(Duration::from_millis(20));
        slot.put(7u32);
        while slot.clear() {
            // Not taken yet: put it back and give the worker time.
            slot.put(7);
            thread::sleep(Duration::from_millis(5));
        }
        slot.close();
        assert_eq!(worker.join().unwrap(), vec![7]);
    }

    #[test]
    fn only_newer_frames_are_published() {
        assert!(newer_than_published(5, 4));
        assert!(!newer_than_published(4, 4));
        assert!(!newer_than_published(3, 4));
    }
}
