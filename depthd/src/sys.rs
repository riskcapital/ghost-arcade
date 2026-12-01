//! Windows process plumbing for the helper. (Unix gets the same from libc:
//! getppid and signals.)

use ga_depth_shm::win::{self, Handle};
use std::ffi::c_void;

const TH32CS_SNAPPROCESS: u32 = 0x2;

#[repr(C)]
#[allow(non_snake_case)]
struct ProcessEntry32W {
    dwSize: u32,
    cntUsage: u32,
    th32ProcessID: u32,
    th32DefaultHeapID: usize,
    th32ModuleID: u32,
    cntThreads: u32,
    th32ParentProcessID: u32,
    pcPriClassBase: i32,
    dwFlags: u32,
    szExeFile: [u16; 260],
}

#[link(name = "kernel32")]
extern "system" {
    fn CreateToolhelp32Snapshot(flags: u32, pid: u32) -> Handle;
    fn Process32FirstW(snap: Handle, entry: *mut ProcessEntry32W) -> i32;
    fn Process32NextW(snap: Handle, entry: *mut ProcessEntry32W) -> i32;
}

/// A handle on the process that started this one.
pub struct Parent(usize);

impl Parent {
    /// Block until the parent exits.
    pub fn wait(&self) { unsafe { win::WaitForSingleObject(self.0 as Handle, win::INFINITE); } }
}

/// The parent process, opened for waiting on. None if it has already gone.
pub fn open_parent() -> Option<Parent> {
    let me = std::process::id();
    let ppid = unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snap.is_null() || snap == win::INVALID_HANDLE_VALUE { return None; }
        let mut e: ProcessEntry32W = std::mem::zeroed();
        e.dwSize = std::mem::size_of::<ProcessEntry32W>() as u32;
        let mut found = None;
        let mut ok = Process32FirstW(snap, &mut e) != 0;
        while ok {
            if e.th32ProcessID == me { found = Some(e.th32ParentProcessID); break; }
            ok = Process32NextW(snap, &mut e) != 0;
        }
        win::CloseHandle(snap);
        found?
    };
    let h = unsafe { win::OpenProcess(win::SYNCHRONIZE, 0, ppid) };
    if h.is_null() { return None; }
    Some(Parent(h as *mut c_void as usize))
}
