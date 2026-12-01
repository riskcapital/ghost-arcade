//! Shared-memory frame transport between `ga-depthd` (writer) and its readers
//! (the render core later, `ga-depth-view` now).
//!
//! Depth and colour come off USB on the CPU, so a plain shared-memory triple
//! buffer is all a reader needs: map it, take the newest slot, upload it.
//!
//! Layout (little-endian, `#[repr(C)]`): a 4 KiB header, then three depth
//! slots (640×480 u16 millimetres, 0 = no reading), then three RGB slots
//! (640×480×3). Each slot has a sequence number used as a seqlock: odd while
//! the writer fills it, even when complete. A reader takes `latest_*`,
//! checks the slot's sequence is even, copies, and re-checks it is unchanged.
//!
//! Unix: POSIX shared memory (`/ga-depth-N`). Windows: a named file mapping
//! backed by the paging file (`Local\ga-depth-N`). Same layout on both.

use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};

pub const MAGIC: u32 = u32::from_le_bytes(*b"GADP");
pub const VERSION: u32 = 1;
pub const W: usize = 640;
pub const H: usize = 480;
pub const DEPTH_BYTES: usize = W * H * 2;
pub const VIDEO_BYTES: usize = W * H * 3;
pub const SLOTS: usize = 3;
pub const HEADER_BYTES: usize = 4096;
pub const TOTAL_BYTES: usize = HEADER_BYTES + SLOTS * DEPTH_BYTES + SLOTS * VIDEO_BYTES;

/// Device state, as the writer reports it.
pub const STATUS_SEARCHING: u32 = 0;
pub const STATUS_STREAMING: u32 = 1;
pub const STATUS_LOST: u32 = 2;
pub const STATUS_FAKE: u32 = 3;

#[repr(C)]
pub struct Header {
    pub magic: AtomicU32,
    pub version: AtomicU32,
    pub width: AtomicU32,
    pub height: AtomicU32,
    pub status: AtomicU32,
    pub writer_pid: AtomicU32,
    /// Newest complete slot, or u32::MAX before the first frame.
    pub latest_depth: AtomicU32,
    pub latest_video: AtomicU32,
    pub depth_seq: [AtomicU64; SLOTS],
    pub video_seq: [AtomicU64; SLOTS],
    /// Frame number (since the helper started) held by each slot.
    pub depth_frame: [AtomicU64; SLOTS],
    pub video_frame: [AtomicU64; SLOTS],
    /// Writer clock (ms since the helper started) when each slot completed.
    pub depth_ms: [AtomicU64; SLOTS],
    pub video_ms: [AtomicU64; SLOTS],
    /// Updated every loop, frames or not: a reader that sees it stall knows
    /// the helper is gone.
    pub heartbeat_ms: AtomicU64,
    pub reconnects: AtomicU32,
    pub has_motor: AtomicU32,
    pub serial: [AtomicU32; 8],
}

const _: () = assert!(std::mem::size_of::<Header>() <= HEADER_BYTES);

pub fn shm_name(device: usize) -> String {
    if cfg!(windows) { format!("Local\\ga-depth-{device}") } else { format!("/ga-depth-{device}") }
}

pub struct Shm {
    ptr: *mut u8,
    #[cfg_attr(windows, allow(dead_code))]
    len: usize,
    #[cfg(unix)]
    name: std::ffi::CString,
    #[cfg(unix)]
    owner: bool,
    #[cfg(windows)]
    mapping: win::Handle,
}
unsafe impl Send for Shm {}

impl Shm {
    pub fn create(name: &str) -> std::io::Result<Self> { Self::open_impl(name, true) }
    pub fn open(name: &str) -> std::io::Result<Self> { Self::open_impl(name, false) }

    #[cfg(unix)]
    fn open_impl(name: &str, create: bool) -> std::io::Result<Self> {
        let cname = std::ffi::CString::new(name).unwrap();
        unsafe {
            if create { libc::shm_unlink(cname.as_ptr()); }
            let flags = if create { libc::O_CREAT | libc::O_RDWR | libc::O_EXCL } else { libc::O_RDWR };
            let fd = libc::shm_open(cname.as_ptr(), flags, 0o600 as libc::c_uint);
            if fd < 0 { return Err(std::io::Error::last_os_error()); }
            if create && libc::ftruncate(fd, TOTAL_BYTES as libc::off_t) != 0 {
                let e = std::io::Error::last_os_error(); libc::close(fd); return Err(e);
            }
            let p = libc::mmap(std::ptr::null_mut(), TOTAL_BYTES, libc::PROT_READ | libc::PROT_WRITE, libc::MAP_SHARED, fd, 0);
            libc::close(fd);
            if p == libc::MAP_FAILED { return Err(std::io::Error::last_os_error()); }
            let s = Shm { ptr: p as *mut u8, len: TOTAL_BYTES, name: cname, owner: create };
            s.finish_open(create, false)?;
            Ok(s)
        }
    }

    /// A named mapping lives while any process holds a handle to it, so a
    /// new writer can find the last one's buffer still there (its reader has
    /// not let go yet). It takes that buffer over and resets it, unless the
    /// writer that made it is still running.
    #[cfg(windows)]
    fn open_impl(name: &str, create: bool) -> std::io::Result<Self> {
        let wname = win::wide(name);
        unsafe {
            let (mapping, existed) = if create {
                let h = win::CreateFileMappingW(win::INVALID_HANDLE_VALUE, std::ptr::null_mut(), win::PAGE_READWRITE,
                    (TOTAL_BYTES as u64 >> 32) as u32, TOTAL_BYTES as u32, wname.as_ptr());
                let existed = win::GetLastError() == win::ERROR_ALREADY_EXISTS;
                if h.is_null() { return Err(std::io::Error::last_os_error()); }
                (h, existed)
            } else {
                let h = win::OpenFileMappingW(win::FILE_MAP_ALL_ACCESS, 0, wname.as_ptr());
                if h.is_null() { return Err(std::io::Error::last_os_error()); }
                (h, false)
            };
            let p = win::MapViewOfFile(mapping, win::FILE_MAP_ALL_ACCESS, 0, 0, TOTAL_BYTES);
            if p.is_null() {
                let e = std::io::Error::last_os_error(); win::CloseHandle(mapping); return Err(e);
            }
            let s = Shm { ptr: p as *mut u8, len: TOTAL_BYTES, mapping };
            if existed {
                let pid = s.header().writer_pid.load(Ordering::Relaxed);
                if s.header().magic.load(Ordering::Acquire) == MAGIC && pid != std::process::id() && process_alive(pid) {
                    return Err(std::io::Error::new(std::io::ErrorKind::AlreadyExists, format!("{name} is in use by ga-depthd (pid {pid})")));
                }
            }
            s.finish_open(create, existed)?;
            Ok(s)
        }
    }

    /// Writer: fill in the header (a reused buffer is reset first). Reader:
    /// check it is a buffer this version understands.
    fn finish_open(&self, create: bool, reused: bool) -> std::io::Result<()> {
        let h = self.header();
        if create {
            if reused {
                h.magic.store(0, Ordering::Release);
                for i in 0..SLOTS {
                    // Keep the sequence numbers even, and moved on, so a reader
                    // mid-copy sees the change.
                    for seq in [&h.depth_seq[i], &h.video_seq[i]] {
                        let v = seq.load(Ordering::Relaxed);
                        seq.store((v + 2) & !1, Ordering::Release);
                    }
                    for a in [&h.depth_frame[i], &h.video_frame[i], &h.depth_ms[i], &h.video_ms[i]] { a.store(0, Ordering::Relaxed); }
                }
                for a in [&h.status, &h.reconnects, &h.has_motor] { a.store(0, Ordering::Relaxed); }
                for a in &h.serial { a.store(0, Ordering::Relaxed); }
                h.heartbeat_ms.store(0, Ordering::Relaxed);
            }
            h.latest_depth.store(u32::MAX, Ordering::Relaxed);
            h.latest_video.store(u32::MAX, Ordering::Relaxed);
            h.width.store(W as u32, Ordering::Relaxed);
            h.height.store(H as u32, Ordering::Relaxed);
            h.version.store(VERSION, Ordering::Relaxed);
            h.writer_pid.store(std::process::id(), Ordering::Relaxed);
            h.magic.store(MAGIC, Ordering::Release);
        } else if h.magic.load(Ordering::Acquire) != MAGIC || h.version.load(Ordering::Relaxed) != VERSION {
            return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "not a ga-depth v1 buffer"));
        }
        Ok(())
    }

    pub fn header(&self) -> &Header { unsafe { &*(self.ptr as *const Header) } }
    fn depth_ptr(&self, slot: usize) -> *mut u8 { unsafe { self.ptr.add(HEADER_BYTES + slot * DEPTH_BYTES) } }
    fn video_ptr(&self, slot: usize) -> *mut u8 { unsafe { self.ptr.add(HEADER_BYTES + SLOTS * DEPTH_BYTES + slot * VIDEO_BYTES) } }

    pub fn set_serial(&self, s: &str) {
        let mut b = [0u8; 32];
        for (i, c) in s.bytes().take(31).enumerate() { b[i] = c; }
        for i in 0..8 { self.header().serial[i].store(u32::from_le_bytes([b[i * 4], b[i * 4 + 1], b[i * 4 + 2], b[i * 4 + 3]]), Ordering::Relaxed); }
    }
    pub fn serial(&self) -> String {
        let mut b = Vec::new();
        for i in 0..8 { b.extend_from_slice(&self.header().serial[i].load(Ordering::Relaxed).to_le_bytes()); }
        String::from_utf8_lossy(&b).trim_end_matches('\0').to_string()
    }

    /// Writer: publish one depth frame (640×480 u16).
    pub fn write_depth(&self, data: &[u16], frame: u64, now_ms: u64) {
        let h = self.header();
        let slot = next_slot(h.latest_depth.load(Ordering::Relaxed));
        let seq = &h.depth_seq[slot];
        seq.fetch_add(1, Ordering::AcqRel); // odd: writing
        unsafe { std::ptr::copy_nonoverlapping(data.as_ptr() as *const u8, self.depth_ptr(slot), DEPTH_BYTES); }
        h.depth_frame[slot].store(frame, Ordering::Relaxed);
        h.depth_ms[slot].store(now_ms, Ordering::Relaxed);
        seq.fetch_add(1, Ordering::AcqRel); // even: complete
        h.latest_depth.store(slot as u32, Ordering::Release);
    }
    pub fn write_video(&self, data: &[u8], frame: u64, now_ms: u64) {
        let h = self.header();
        let slot = next_slot(h.latest_video.load(Ordering::Relaxed));
        let seq = &h.video_seq[slot];
        seq.fetch_add(1, Ordering::AcqRel);
        unsafe { std::ptr::copy_nonoverlapping(data.as_ptr(), self.video_ptr(slot), VIDEO_BYTES); }
        h.video_frame[slot].store(frame, Ordering::Relaxed);
        h.video_ms[slot].store(now_ms, Ordering::Relaxed);
        seq.fetch_add(1, Ordering::AcqRel);
        h.latest_video.store(slot as u32, Ordering::Release);
    }

    /// Reader: copy the newest depth frame if it is newer than `after`.
    /// Returns its frame number, or None (nothing new, or torn: try again).
    pub fn read_depth(&self, out: &mut [u16], after: u64) -> Option<u64> {
        let h = self.header();
        let slot = h.latest_depth.load(Ordering::Acquire);
        if slot as usize >= SLOTS { return None; }
        let slot = slot as usize;
        let s0 = h.depth_seq[slot].load(Ordering::Acquire);
        if s0 & 1 == 1 { return None; }
        let frame = h.depth_frame[slot].load(Ordering::Relaxed);
        if frame <= after && after != u64::MAX { return None; }
        unsafe { std::ptr::copy_nonoverlapping(self.depth_ptr(slot), out.as_mut_ptr() as *mut u8, DEPTH_BYTES); }
        std::sync::atomic::fence(Ordering::Acquire);
        if h.depth_seq[slot].load(Ordering::Acquire) != s0 { return None; }
        Some(frame)
    }
    pub fn read_video(&self, out: &mut [u8], after: u64) -> Option<u64> {
        let h = self.header();
        let slot = h.latest_video.load(Ordering::Acquire);
        if slot as usize >= SLOTS { return None; }
        let slot = slot as usize;
        let s0 = h.video_seq[slot].load(Ordering::Acquire);
        if s0 & 1 == 1 { return None; }
        let frame = h.video_frame[slot].load(Ordering::Relaxed);
        if frame <= after && after != u64::MAX { return None; }
        unsafe { std::ptr::copy_nonoverlapping(self.video_ptr(slot), out.as_mut_ptr(), VIDEO_BYTES); }
        std::sync::atomic::fence(Ordering::Acquire);
        if h.video_seq[slot].load(Ordering::Acquire) != s0 { return None; }
        Some(frame)
    }
}

fn next_slot(latest: u32) -> usize { if latest as usize >= SLOTS { 0 } else { (latest as usize + 1) % SLOTS } }

impl Drop for Shm {
    #[cfg(unix)]
    fn drop(&mut self) {
        unsafe {
            libc::munmap(self.ptr as *mut libc::c_void, self.len);
            if self.owner { libc::shm_unlink(self.name.as_ptr()); }
        }
    }
    #[cfg(windows)]
    fn drop(&mut self) {
        unsafe {
            win::UnmapViewOfFile(self.ptr as *const _);
            win::CloseHandle(self.mapping);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn frames_round_trip_through_the_triple_buffer() {
        let name = shm_name(1000 + std::process::id() as usize);
        let w = Shm::create(&name).unwrap();
        let r = Shm::open(&name).unwrap();
        let mut out = vec![0u16; W * H];
        assert_eq!(r.read_depth(&mut out, u64::MAX), None);
        for f in 1..=5u64 {
            let d = vec![f as u16; W * H];
            w.write_depth(&d, f, f * 33);
            assert_eq!(r.read_depth(&mut out, f - 1), Some(f));
            assert!(out.iter().all(|&v| v == f as u16));
            assert_eq!(r.read_depth(&mut out, f), None, "same frame twice");
        }
        w.set_serial("A00365A12345678A");
        assert_eq!(r.serial(), "A00365A12345678A");
    }

    /// A reader still holds the mapping when its helper restarts: the new
    /// helper takes the same buffer over, starting from empty.
    #[cfg(windows)]
    #[test]
    fn a_restarted_writer_resets_a_buffer_its_reader_still_holds() {
        let name = shm_name(2000 + std::process::id() as usize);
        let w = Shm::create(&name).unwrap();
        let r = Shm::open(&name).unwrap();
        w.write_depth(&vec![7u16; W * H], 1, 33);
        w.set_serial("OLD");
        drop(w);
        let w2 = Shm::create(&name).unwrap();
        let mut out = vec![0u16; W * H];
        assert_eq!(r.read_depth(&mut out, u64::MAX), None, "no frame yet from the new writer");
        assert_eq!(r.serial(), "");
        w2.write_depth(&vec![9u16; W * H], 1, 33);
        assert_eq!(r.read_depth(&mut out, u64::MAX), Some(1));
        assert!(out.iter().all(|&v| v == 9));
        assert!(Shm::open(&shm_name(3000 + std::process::id() as usize)).is_err(), "no buffer, no reader");
    }
}

/// The pid of the helper that last created `name`, if that process is still
/// alive (a leftover from a core that crashed).
pub fn live_writer(name: &str) -> Option<u32> {
    let shm = Shm::open(name).ok()?;
    let pid = shm.header().writer_pid.load(Ordering::Relaxed);
    process_alive(pid).then_some(pid)
}

#[cfg(unix)]
fn process_alive(pid: u32) -> bool { pid != 0 && unsafe { libc::kill(pid as libc::pid_t, 0) } == 0 }

#[cfg(windows)]
fn process_alive(pid: u32) -> bool {
    if pid == 0 { return false; }
    unsafe {
        let h = win::OpenProcess(win::PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h.is_null() { return false; }
        let mut code = 0u32;
        let ok = win::GetExitCodeProcess(h, &mut code) != 0;
        win::CloseHandle(h);
        ok && code == win::STILL_ACTIVE
    }
}

/// Ask a helper process to shut down cleanly (SIGTERM), so it can release the
/// device and unlink its shared memory.
#[cfg(unix)]
pub fn terminate(pid: u32) {
    unsafe { libc::kill(pid as libc::pid_t, libc::SIGTERM); }
}

/// Ask a helper process to shut down cleanly, so it can release the device.
/// Windows has no SIGTERM: the helper waits on a named event instead (see
/// `on_terminate`). A process without one is ended outright.
#[cfg(windows)]
pub fn terminate(pid: u32) {
    unsafe {
        let ev = win::OpenEventW(win::EVENT_MODIFY_STATE, 0, win::wide(&stop_event_name(pid)).as_ptr());
        if !ev.is_null() {
            win::SetEvent(ev);
            win::CloseHandle(ev);
            return;
        }
        let h = win::OpenProcess(win::PROCESS_TERMINATE, 0, pid);
        if !h.is_null() { win::TerminateProcess(h, 1); win::CloseHandle(h); }
    }
}

#[cfg(windows)]
fn stop_event_name(pid: u32) -> String { format!("Local\\ga-depthd-stop-{pid}") }

/// Helper side (Windows): run `f` on its own thread when `terminate` is
/// called for this process.
#[cfg(windows)]
pub fn on_terminate(f: impl FnOnce() + Send + 'static) {
    let ev = unsafe { win::CreateEventW(std::ptr::null_mut(), 1, 0, win::wide(&stop_event_name(std::process::id())).as_ptr()) };
    if ev.is_null() { return; }
    let ev = ev as usize;
    std::thread::spawn(move || {
        unsafe { win::WaitForSingleObject(ev as win::Handle, win::INFINITE); }
        f();
    });
}

/// The few kernel32 calls this needs, declared here rather than pulling in a
/// bindings crate.
#[cfg(windows)]
#[allow(non_snake_case)]
pub mod win {
    use std::ffi::c_void;
    pub type Handle = *mut c_void;
    pub const INVALID_HANDLE_VALUE: Handle = -1isize as Handle;
    pub const PAGE_READWRITE: u32 = 0x04;
    pub const FILE_MAP_ALL_ACCESS: u32 = 0xF001F;
    pub const ERROR_ALREADY_EXISTS: u32 = 183;
    pub const PROCESS_TERMINATE: u32 = 0x0001;
    pub const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
    pub const SYNCHRONIZE: u32 = 0x0010_0000;
    pub const EVENT_MODIFY_STATE: u32 = 0x0002;
    pub const STILL_ACTIVE: u32 = 259;
    pub const INFINITE: u32 = 0xFFFF_FFFF;
    #[link(name = "kernel32")]
    extern "system" {
        pub fn CreateFileMappingW(file: Handle, attrs: *mut c_void, protect: u32, size_hi: u32, size_lo: u32, name: *const u16) -> Handle;
        pub fn OpenFileMappingW(access: u32, inherit: i32, name: *const u16) -> Handle;
        pub fn MapViewOfFile(mapping: Handle, access: u32, off_hi: u32, off_lo: u32, bytes: usize) -> *mut c_void;
        pub fn UnmapViewOfFile(base: *const c_void) -> i32;
        pub fn CloseHandle(h: Handle) -> i32;
        pub fn GetLastError() -> u32;
        pub fn OpenProcess(access: u32, inherit: i32, pid: u32) -> Handle;
        pub fn GetExitCodeProcess(h: Handle, code: *mut u32) -> i32;
        pub fn TerminateProcess(h: Handle, code: u32) -> i32;
        pub fn CreateEventW(attrs: *mut c_void, manual_reset: i32, initial: i32, name: *const u16) -> Handle;
        pub fn OpenEventW(access: u32, inherit: i32, name: *const u16) -> Handle;
        pub fn SetEvent(h: Handle) -> i32;
        pub fn WaitForSingleObject(h: Handle, ms: u32) -> u32;
    }
    pub fn wide(s: &str) -> Vec<u16> { s.encode_utf16().chain(std::iter::once(0)).collect() }
}
