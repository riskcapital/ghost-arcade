//! The helper as the render core drives it: start it (fake frames, so no
//! Kinect is needed), find it through its shared memory, read frames, and
//! ask it to stop cleanly.

use ga_depth::{live_writer, terminate, Shm, H, STATUS_FAKE, W};
use std::io::{BufRead, BufReader};
use std::process::{Command, Stdio};
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

#[test]
fn fake_helper_streams_and_stops_when_asked() {
    let name = ga_depth::shm_name(4000 + std::process::id() as usize);
    let mut child = Command::new(env!("CARGO_BIN_EXE_ga-depthd"))
        .args(["--fake", "--shm", &name])
        .stdout(Stdio::piped())
        .spawn()
        .expect("start ga-depthd");
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    let ready = lines.next().expect("a status line").unwrap();
    let v: serde_like::Event = serde_like::parse(&ready);
    assert_eq!(v.event, "ready", "{ready}");
    assert_eq!(v.shm, name, "the name survives JSON escaping: {ready}");

    let shm = Shm::open(&name).expect("open the helper's buffer");
    assert_eq!(live_writer(&name), Some(child.id()));
    let mut depth = vec![0u16; W * H];
    let t = Instant::now();
    let frame = loop {
        if let Some(f) = shm.read_depth(&mut depth, u64::MAX) { break f; }
        assert!(t.elapsed() < Duration::from_secs(5), "no frame from the fake helper");
        std::thread::sleep(Duration::from_millis(10));
    };
    assert!(frame >= 1);
    assert_eq!(shm.header().status.load(Ordering::Relaxed), STATUS_FAKE);
    assert!(depth.iter().any(|&d| d > 0));

    terminate(child.id());
    let t = Instant::now();
    let status = loop {
        if let Some(s) = child.try_wait().unwrap() { break s; }
        assert!(t.elapsed() < Duration::from_secs(3), "helper did not stop when asked");
        std::thread::sleep(Duration::from_millis(20));
    };
    // A clean stop says goodbye; an outright kill would not.
    assert!(lines.map_while(Result::ok).any(|l| l.contains("\"event\":\"exit\"")), "no exit event (status {status})");
}

/// Just enough JSON for the `ready` line, so the test needs no serde.
mod serde_like {
    pub struct Event { pub event: String, pub shm: String }
    pub fn parse(line: &str) -> Event {
        Event { event: field(line, "event"), shm: field(line, "shm") }
    }
    fn field(line: &str, key: &str) -> String {
        let Some(start) = line.find(&format!("\"{key}\":\"")) else { return String::new() };
        let mut out = String::new();
        let mut chars = line[start + key.len() + 4..].chars();
        while let Some(c) = chars.next() {
            match c {
                '"' => break,
                '\\' => if let Some(n) = chars.next() { out.push(n) },
                c => out.push(c),
            }
        }
        out
    }
}
