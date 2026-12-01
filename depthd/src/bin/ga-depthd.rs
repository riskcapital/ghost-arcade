//! ga-depthd: opens a Kinect v1 and streams depth (mm) and RGB into shared
//! memory for the render core. Runs as its own process so a USB hang or a
//! pulled cable can never take the show output down: it reconnects by itself,
//! and its reader keeps the last frame meanwhile.
//!
//! Status goes to stdout as one JSON object per line, for the supervisor.
//!
//!   ga-depthd [--device N] [--no-video] [--unregistered] [--tilt DEG] [--fake] [--shm NAME]

use ga_depth::{kinect, Shm, H, STATUS_FAKE, STATUS_LOST, STATUS_SEARCHING, STATUS_STREAMING, W};
use std::io::Write;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

static STOP: AtomicBool = AtomicBool::new(false);

extern "C" fn on_signal(_: libc::c_int) { STOP.store(true, Ordering::SeqCst); }

/// The helper must never outlive the process that started it (the render
/// core): an orphan would keep the Kinect open and lock out the next one.
#[cfg(unix)]
fn watch_parent() {
    let parent = unsafe { libc::getppid() };
    std::thread::spawn(move || loop {
        if unsafe { libc::getppid() } != parent { STOP.store(true, Ordering::SeqCst); return; }
        std::thread::sleep(Duration::from_millis(250));
    });
}
#[cfg(windows)]
fn watch_parent() {
    // Stop when the core asks (ga_depth::terminate) or when it is gone.
    ga_depth::on_terminate(|| STOP.store(true, Ordering::SeqCst));
    if let Some(parent) = ga_depth::sys::open_parent() {
        std::thread::spawn(move || { parent.wait(); STOP.store(true, Ordering::SeqCst); });
    }
}

struct Args { device: usize, video: bool, registered: bool, tilt: Option<f64>, fake: bool, shm: Option<String> }

fn args() -> Args {
    let mut a = Args { device: 0, video: true, registered: true, tilt: None, fake: false, shm: None };
    let mut it = std::env::args().skip(1);
    while let Some(s) = it.next() {
        match s.as_str() {
            "--device" => a.device = it.next().and_then(|v| v.parse().ok()).unwrap_or(0),
            "--no-video" => a.video = false,
            "--unregistered" => a.registered = false,
            "--tilt" => a.tilt = it.next().and_then(|v| v.parse().ok()),
            "--fake" => a.fake = true,
            "--shm" => a.shm = it.next(),
            "--count" => { println!("{}", kinect::count()); std::process::exit(0) }
            _ => { eprintln!("usage: ga-depthd [--device N] [--no-video] [--unregistered] [--tilt DEG] [--fake] [--shm NAME] | --count"); std::process::exit(2) }
        }
    }
    a
}

/// A JSON string literal (Windows names carry backslashes).
fn js(s: &str) -> String {
    let mut o = String::with_capacity(s.len() + 2);
    o.push('"');
    for c in s.chars() {
        match c {
            '"' => o.push_str("\\\""),
            '\\' => o.push_str("\\\\"),
            c if (c as u32) < 0x20 => o.push_str(&format!("\\u{:04x}", c as u32)),
            c => o.push(c),
        }
    }
    o.push('"');
    o
}

fn emit(kind: &str, extra: &str) {
    let mut o = std::io::stdout().lock();
    let _ = writeln!(o, "{{\"event\":\"{kind}\"{}{extra}}}", if extra.is_empty() { "" } else { "," });
    let _ = o.flush();
}

fn main() {
    let a = args();
    unsafe {
        libc::signal(libc::SIGINT, on_signal as extern "C" fn(libc::c_int) as libc::sighandler_t);
        libc::signal(libc::SIGTERM, on_signal as extern "C" fn(libc::c_int) as libc::sighandler_t);
    }
    let name = a.shm.clone().unwrap_or_else(|| ga_depth::shm_name(a.device));
    let shm = match Shm::create(&name) {
        Ok(s) => s,
        Err(e) => { emit("error", &format!("\"message\":{}", js(&format!("shared memory {name}: {e}")))); std::process::exit(1) }
    };
    emit("ready", &format!("\"shm\":{},\"width\":{W},\"height\":{H}", js(&name)));
    watch_parent();
    let t0 = Instant::now();
    let ms = || t0.elapsed().as_millis() as u64;
    let h = shm.header();

    if a.fake { return fake_loop(&shm, ms); }

    kinect::boost_thread();
    let mut backoff = Duration::from_millis(250);
    let (mut depth_out, mut video_out) = (0u64, 0u64);
    while !STOP.load(Ordering::SeqCst) {
        h.heartbeat_ms.store(ms(), Ordering::Relaxed);
        let k = match kinect::Kinect::open(a.device, a.video, a.registered) {
            Ok(k) => k,
            Err(e) => {
                if h.status.swap(STATUS_SEARCHING, Ordering::Relaxed) != STATUS_SEARCHING || backoff >= Duration::from_secs(2) {
                    emit("searching", &format!("\"reason\":{}", js(&e)));
                }
                sleep_unless_stopped(backoff, &shm, &ms);
                backoff = (backoff * 2).min(Duration::from_secs(2));
                continue;
            }
        };
        backoff = Duration::from_millis(250);
        if let Some(t) = a.tilt { k.set_tilt(t); }
        shm.set_serial(&k.serial());
        h.has_motor.store(k.has_motor() as u32, Ordering::Relaxed);
        h.status.store(STATUS_STREAMING, Ordering::Relaxed);
        emit("open", &format!("\"serial\":{},\"motor\":{},\"video\":{}", js(&k.serial()), k.has_motor(), k.video_started()));

        let (mut last_d, mut last_v) = (0u64, 0u64);
        let mut last_frame_at = Instant::now();
        let mut last_video_at = Instant::now();
        let mut video_restarts = 0u32;
        let mut stat_at = Instant::now();
        let mut stat_frames = 0u64;
        let lost_reason;
        loop {
            if STOP.load(Ordering::SeqCst) { lost_reason = "stopped"; break; }
            if let Err(rc) = k.poll(50) { lost_reason = if rc == -1 { "usb error" } else { "usb error (other)" }; break; }
            let now = ms();
            h.heartbeat_ms.store(now, Ordering::Relaxed);
            let (fd, d) = k.depth();
            if fd != last_d {
                last_d = fd; depth_out += 1; stat_frames += 1;
                shm.write_depth(d, depth_out, now);
                last_frame_at = Instant::now();
            }
            if a.video {
                let (fv, v) = k.video();
                if fv != last_v { last_v = fv; video_out += 1; shm.write_video(v, video_out, now); last_video_at = Instant::now(); video_restarts = 0; }
                // Depth flowing but no colour: restart the RGB stream, and
                // after two tries reopen the whole device.
                if last_video_at.elapsed() > Duration::from_secs(3) && last_frame_at.elapsed() < Duration::from_millis(500) {
                    if video_restarts >= 2 { lost_reason = "no colour frames"; break; }
                    video_restarts += 1;
                    let ok = k.restart_video();
                    emit("video_restart", &format!("\"attempt\":{video_restarts},\"ok\":{ok}"));
                    last_video_at = Instant::now();
                }
            }
            // A pulled cable does not always surface as a USB error on every
            // OS: no depth for 2 s also counts as lost.
            if last_frame_at.elapsed() > Duration::from_secs(2) { lost_reason = "no frames for 2 s"; break; }
            if stat_at.elapsed() >= Duration::from_secs(5) {
                let fps = stat_frames as f64 / stat_at.elapsed().as_secs_f64();
                let (lm, lp, rs) = kinect::usb_counters();
                emit("stats", &format!("\"fps\":{fps:.2},\"depth_frames\":{depth_out},\"video_frames\":{video_out},\"lost_events\":{lm},\"lost_packets\":{lp},\"resyncs\":{rs}"));
                stat_at = Instant::now(); stat_frames = 0;
            }
        }
        drop(k);
        if STOP.load(Ordering::SeqCst) { break; }
        h.status.store(STATUS_LOST, Ordering::Relaxed);
        h.reconnects.fetch_add(1, Ordering::Relaxed);
        emit("lost", &format!("\"reason\":\"{lost_reason}\""));
        sleep_unless_stopped(Duration::from_millis(500), &shm, &ms);
    }
    emit("exit", "");
}

fn sleep_unless_stopped(d: Duration, shm: &Shm, ms: &dyn Fn() -> u64) {
    let end = Instant::now() + d;
    while Instant::now() < end && !STOP.load(Ordering::SeqCst) {
        shm.header().heartbeat_ms.store(ms(), Ordering::Relaxed);
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// Synthetic 30 fps depth + colour (a figure swaying in front of a wall), for
/// testing readers without a Kinect.
fn fake_loop(shm: &Shm, ms: impl Fn() -> u64) {
    let h = shm.header();
    h.status.store(STATUS_FAKE, Ordering::Relaxed);
    shm.set_serial("FAKE0000");
    let mut d = vec![0u16; W * H];
    let mut v = vec![0u8; W * H * 3];
    let mut f = 0u64;
    let period = Duration::from_micros(33_333);
    let mut next = Instant::now();
    while !STOP.load(Ordering::SeqCst) {
        f += 1;
        let t = f as f32 / 30.0;
        let cx = 320.0 + (t * 0.9).sin() * 120.0;
        let arm = (t * 2.3).sin();
        for y in 0..H {
            for x in 0..W {
                let (xf, yf) = (x as f32, y as f32);
                let wall = 3800u16;
                let torso = ((xf - cx) / 55.0).powi(2) + ((yf - 270.0) / 140.0).powi(2) < 1.0;
                let head = ((xf - cx).powi(2) + (yf - 105.0).powi(2)) < 32.0f32.powi(2);
                let ax = cx + 60.0 + (yf - 170.0) * -arm * 0.6;
                let armp = (xf - ax).abs() < 14.0 && yf > 90.0 && yf < 190.0 && xf > cx;
                let body = torso || head || armp;
                let z = if body { 2200 + ((xf - cx).abs() * 2.0) as u16 } else { wall };
                let i = y * W + x;
                d[i] = if x < 8 { 0 } else { z };
                let c = if body { [220, 160, 120] } else { [40, 50, 70] };
                v[i * 3..i * 3 + 3].copy_from_slice(&c);
            }
        }
        let now = ms();
        h.heartbeat_ms.store(now, Ordering::Relaxed);
        shm.write_depth(&d, f, now);
        shm.write_video(&v, f, now);
        next += period;
        if let Some(s) = next.checked_duration_since(Instant::now()) { std::thread::sleep(s); }
    }
    emit("exit", "");
}
