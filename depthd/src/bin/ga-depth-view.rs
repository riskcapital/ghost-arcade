//! ga-depth-view: a tiny reader for ga-depthd's shared memory (P0 spike).
//!
//!   ga-depth-view [--device N]                 window: depth (false colour) | RGB
//!   ga-depth-view --soak SECS [--csv FILE]     headless: per-second fps, gaps,
//!                                              reconnects; PASS/FAIL at the end
//!   ga-depth-view --snapshot FILE.ppm          headless: one still of depth | RGB

use ga_depth::{Shm, H, STATUS_FAKE, STATUS_LOST, STATUS_SEARCHING, STATUS_STREAMING, W};
use std::io::Write;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

fn main() {
    let mut device = 0usize;
    let mut soak: Option<u64> = None;
    let mut csv: Option<String> = None;
    let mut snapshot: Option<String> = None;
    let mut it = std::env::args().skip(1);
    while let Some(s) = it.next() {
        match s.as_str() {
            "--device" => device = it.next().and_then(|v| v.parse().ok()).unwrap_or(0),
            "--soak" => soak = it.next().and_then(|v| v.parse().ok()),
            "--csv" => csv = it.next(),
            "--snapshot" => snapshot = it.next(),
            _ => { eprintln!("usage: ga-depth-view [--device N] [--soak SECS [--csv FILE]]"); std::process::exit(2) }
        }
    }
    let name = ga_depth::shm_name(device);
    let shm = loop {
        match Shm::open(&name) {
            Ok(s) => break s,
            Err(_) => { eprintln!("waiting for ga-depthd ({name})..."); std::thread::sleep(Duration::from_secs(1)); }
        }
    };
    if let Some(p) = snapshot { return snapshot_run(&shm, &p); }
    match soak {
        Some(secs) => soak_run(&shm, secs, csv),
        None => window(&shm),
    }
}

fn status_name(s: u32) -> &'static str {
    match s { STATUS_SEARCHING => "searching", STATUS_STREAMING => "streaming", STATUS_LOST => "lost", STATUS_FAKE => "fake", _ => "?" }
}

/// Near = warm, far = cool, no reading = black. 500–4500 mm.
fn depth_colour(mm: u16) -> u32 {
    if mm == 0 { return 0; }
    let t = ((mm as f32 - 500.0) / 4000.0).clamp(0.0, 1.0);
    let stops: [[f32; 3]; 5] = [[255.0, 80.0, 40.0], [255.0, 210.0, 70.0], [110.0, 230.0, 140.0], [40.0, 150.0, 220.0], [30.0, 30.0, 110.0]];
    let p = t * 4.0;
    let i = (p as usize).min(3);
    let f = p - i as f32;
    let c = |k: usize| (stops[i][k] * (1.0 - f) + stops[i + 1][k] * f) as u32;
    (c(0) << 16) | (c(1) << 8) | c(2)
}

fn window(shm: &Shm) {
    use minifb::{Key, Window, WindowOptions};
    let mut win = Window::new("ga-depth-view", W * 2, H, WindowOptions::default()).expect("window");
    win.set_target_fps(60);
    let mut buf = vec![0u32; W * 2 * H];
    let mut depth = vec![0u16; W * H];
    let mut video = vec![0u8; W * H * 3];
    let (mut fd, mut fv) = (u64::MAX, u64::MAX);
    let mut count = 0u32;
    let mut at = Instant::now();
    let mut fps = 0.0;
    while win.is_open() && !win.is_key_down(Key::Escape) {
        if let Some(f) = shm.read_depth(&mut depth, fd) {
            fd = f; count += 1;
            for y in 0..H { for x in 0..W { buf[y * W * 2 + x] = depth_colour(depth[y * W + x]); } }
        }
        if let Some(f) = shm.read_video(&mut video, fv) {
            fv = f;
            for y in 0..H { for x in 0..W {
                let i = (y * W + x) * 3;
                buf[y * W * 2 + W + x] = ((video[i] as u32) << 16) | ((video[i + 1] as u32) << 8) | video[i + 2] as u32;
            } }
        }
        if at.elapsed() >= Duration::from_secs(1) {
            fps = count as f64 / at.elapsed().as_secs_f64();
            count = 0; at = Instant::now();
            let h = shm.header();
            let centre = depth[(H / 2) * W + W / 2];
            win.set_title(&format!("ga-depth-view  ·  {}  ·  {}  ·  {fps:.1} fps  ·  centre {centre} mm  ·  reconnects {}",
                shm.serial(), status_name(h.status.load(Ordering::Relaxed)), h.reconnects.load(Ordering::Relaxed)));
        }
        win.update_with_buffer(&buf, W * 2, H).expect("update");
    }
    let _ = fps;
}

fn snapshot_run(shm: &Shm, path: &str) {
    let mut depth = vec![0u16; W * H];
    let mut video = vec![0u8; W * H * 3];
    let t = Instant::now();
    let (mut fd, mut fv) = (u64::MAX, u64::MAX);
    // The IR projector takes a few seconds to warm up (all-zero depth until
    // then), and auto exposure needs a moment: wait for a frame with depth.
    let mut valid = 0usize;
    while t.elapsed() < Duration::from_secs(1) || fd == u64::MAX || valid < W * H / 10 {
        if let Some(f) = shm.read_depth(&mut depth, fd) { fd = f; valid = depth.iter().filter(|&&v| v > 0).count(); }
        if let Some(f) = shm.read_video(&mut video, fv) { fv = f; }
        std::thread::sleep(Duration::from_millis(5));
        if t.elapsed() > Duration::from_secs(20) { eprintln!("no depth (projector covered, or too close?)"); std::process::exit(1); }
    }
    let mut out = format!("P6\n{} {}\n255\n", W * 2, H).into_bytes();
    for y in 0..H {
        for x in 0..W { let c = depth_colour(depth[y * W + x]); out.extend_from_slice(&[(c >> 16) as u8, (c >> 8) as u8, c as u8]); }
        out.extend_from_slice(&video[y * W * 3..(y + 1) * W * 3]);
    }
    std::fs::write(path, out).expect("write snapshot");
    println!("wrote {path} (depth frame {fd}, rgb frame {fv})");
}

fn soak_run(shm: &Shm, secs: u64, csv: Option<String>) {
    let mut out = csv.map(|p| std::fs::File::create(p).expect("csv"));
    if let Some(f) = out.as_mut() { let _ = writeln!(f, "second,fps,max_gap_ms,status,reconnects,writer_clock_ms"); }
    let mut depth = vec![0u16; W * H];
    let mut fd = u64::MAX;
    let start = Instant::now();
    let (mut total, mut bad_seconds, mut worst_gap) = (0u64, 0u64, 0u128);
    let start_reconnects = shm.header().reconnects.load(Ordering::Relaxed);
    let mut last_frame = Instant::now();
    for s in 0..secs {
        let sec_end = start + Duration::from_secs(s + 1);
        let mut n = 0u32;
        let mut max_gap = 0u128;
        while Instant::now() < sec_end {
            if let Some(f) = shm.read_depth(&mut depth, fd) {
                if fd != u64::MAX && f > fd + 1 { eprintln!("  skipped {} frame(s) at {s}s (reader slower than writer)", f - fd - 1); }
                fd = f; n += 1;
                max_gap = max_gap.max(last_frame.elapsed().as_millis());
                last_frame = Instant::now();
            } else {
                std::thread::sleep(Duration::from_millis(2));
            }
        }
        let h = shm.header();
        let status = h.status.load(Ordering::Relaxed);
        let rec = h.reconnects.load(Ordering::Relaxed) - start_reconnects;
        total += n as u64;
        worst_gap = worst_gap.max(max_gap);
        if n < 28 || max_gap > 100 { bad_seconds += 1; }
        let hb_age = shm.header().heartbeat_ms.load(Ordering::Relaxed);
        if let Some(f) = out.as_mut() { let _ = writeln!(f, "{},{},{},{},{},{}", s + 1, n, max_gap, status_name(status), rec, hb_age); }
        if (s + 1) % 30 == 0 || n < 28 {
            eprintln!("{:>5}s  {n:>2} fps  max gap {max_gap:>4} ms  {}  reconnects {rec}", s + 1, status_name(status));
        }
    }
    let avg = total as f64 / secs as f64;
    let rec = shm.header().reconnects.load(Ordering::Relaxed) - start_reconnects;
    let pass = avg >= 29.5 && bad_seconds == 0 && rec == 0;
    println!("{} avg {avg:.2} fps over {secs} s, {bad_seconds} bad second(s), worst gap {worst_gap} ms, reconnects {rec}",
        if pass { "PASS" } else { "FAIL" });
    std::process::exit(if pass { 0 } else { 1 });
}
