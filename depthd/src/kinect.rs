//! Kinect v1 through the C shim in `csrc/ga_kinect.c` (libfreenect).

use std::ffi::{c_char, c_int, c_void, CStr};

extern "C" {
    fn ga_kn_count() -> c_int;
    fn ga_kn_open(index: c_int, want_video: c_int, registered: c_int, err: *mut c_char, cap: usize) -> *mut c_void;
    fn ga_kn_poll(h: *mut c_void, timeout_ms: c_int) -> c_int;
    fn ga_kn_depth(h: *mut c_void, frames: *mut u64, ts: *mut u32) -> *const u16;
    fn ga_kn_video(h: *mut c_void, frames: *mut u64, ts: *mut u32) -> *const u8;
    fn ga_kn_serial(h: *mut c_void) -> *const c_char;
    fn ga_kn_has_motor(h: *mut c_void) -> c_int;
    fn ga_kn_video_started(h: *mut c_void) -> c_int;
    fn ga_kn_restart_video(h: *mut c_void) -> c_int;
    fn ga_kn_set_tilt(h: *mut c_void, deg: f64) -> c_int;
    fn ga_kn_set_led(h: *mut c_void, led: c_int) -> c_int;
    fn ga_kn_close(h: *mut c_void);
    fn ga_kn_usb_counters(lost_msgs: *mut u64, lost_pkts: *mut u64, resyncs: *mut u64);
    fn ga_kn_boost_thread();
}

pub fn count() -> i32 { unsafe { ga_kn_count() } }

/// (lost-packet events, lost packets, stream resyncs) since the helper started.
pub fn usb_counters() -> (u64, u64, u64) {
    let (mut a, mut b, mut c) = (0, 0, 0);
    unsafe { ga_kn_usb_counters(&mut a, &mut b, &mut c) };
    (a, b, c)
}
pub fn boost_thread() { unsafe { ga_kn_boost_thread() } }

pub struct Kinect { h: *mut c_void }

impl Kinect {
    pub fn open(index: usize, video: bool, registered: bool) -> Result<Self, String> {
        let mut err = [0 as c_char; 256];
        let h = unsafe { ga_kn_open(index as c_int, video as c_int, registered as c_int, err.as_mut_ptr(), err.len()) };
        if h.is_null() {
            return Err(unsafe { CStr::from_ptr(err.as_ptr()) }.to_string_lossy().into_owned());
        }
        Ok(Kinect { h })
    }
    /// Pump USB events; Err on a USB error (unplugged, power lost).
    pub fn poll(&self, timeout_ms: i32) -> Result<(), i32> {
        let rc = unsafe { ga_kn_poll(self.h, timeout_ms) };
        if rc < 0 { Err(rc) } else { Ok(()) }
    }
    pub fn depth(&self) -> (u64, &[u16]) {
        let (mut f, mut ts) = (0u64, 0u32);
        let p = unsafe { ga_kn_depth(self.h, &mut f, &mut ts) };
        (f, unsafe { std::slice::from_raw_parts(p, crate::W * crate::H) })
    }
    pub fn video(&self) -> (u64, &[u8]) {
        let (mut f, mut ts) = (0u64, 0u32);
        let p = unsafe { ga_kn_video(self.h, &mut f, &mut ts) };
        (f, unsafe { std::slice::from_raw_parts(p, crate::W * crate::H * 3) })
    }
    pub fn serial(&self) -> String { unsafe { CStr::from_ptr(ga_kn_serial(self.h)) }.to_string_lossy().into_owned() }
    pub fn has_motor(&self) -> bool { unsafe { ga_kn_has_motor(self.h) != 0 } }
    pub fn video_started(&self) -> bool { unsafe { ga_kn_video_started(self.h) != 0 } }
    pub fn restart_video(&self) -> bool { unsafe { ga_kn_restart_video(self.h) == 0 } }
    pub fn set_tilt(&self, deg: f64) -> bool { unsafe { ga_kn_set_tilt(self.h, deg.clamp(-27.0, 27.0)) >= 0 } }
    pub fn set_led(&self, led: i32) -> bool { unsafe { ga_kn_set_led(self.h, led) >= 0 } }
}

impl Drop for Kinect {
    fn drop(&mut self) { unsafe { ga_kn_close(self.h) } }
}
