use std::path::PathBuf;
use std::process::Command;

fn main() {
    let root = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
    let fnect = root.join("vendor/libfreenect");
    if !fnect.join("src/core.c").exists() {
        let ok = Command::new("bash").arg(root.join("scripts/fetch-libfreenect.sh")).status().map(|s| s.success()).unwrap_or(false);
        assert!(ok, "could not fetch libfreenect: run depthd/scripts/fetch-libfreenect.sh");
    }
    let usb_inc = libusb_include();

    let mut b = cc::Build::new();
    for f in ["core.c", "tilt.c", "cameras.c", "flags.c", "usb_libusb10.c", "registration.c", "audio.c", "loader.c"] {
        b.file(fnect.join("src").join(f));
    }
    b.file(root.join("csrc/ga_kinect.c"))
        .include(fnect.join("include"))
        .include(fnect.join("src"))
        .include(&usb_inc)
        .define("BUILD_AUDIO", None)
        .warnings(false)
        .flag_if_supported("-Wno-everything")
        .compile("ga_freenect");

    link_libusb();
    println!("cargo:rerun-if-changed=csrc/ga_kinect.c");
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-env-changed=GA_LIBUSB_DIR");
}

/// libusb: GA_LIBUSB_DIR (a prefix with include/libusb-1.0 and lib/libusb-1.0.a)
/// or, for local spikes on a Mac, Homebrew's static archive.
/// TODO(P6): build libusb from a pinned source in CI instead of Homebrew.
fn prefix() -> PathBuf {
    if let Ok(p) = std::env::var("GA_LIBUSB_DIR") { return PathBuf::from(p); }
    for p in ["/opt/homebrew/opt/libusb", "/usr/local/opt/libusb", "/usr"] {
        if PathBuf::from(p).join("include/libusb-1.0/libusb.h").exists() { return PathBuf::from(p); }
    }
    panic!("libusb not found: set GA_LIBUSB_DIR or `brew install libusb`");
}
fn libusb_include() -> PathBuf { prefix().join("include/libusb-1.0") }
fn link_libusb() {
    let lib = prefix().join("lib");
    println!("cargo:rustc-link-search=native={}", lib.display());
    if lib.join("libusb-1.0.a").exists() {
        println!("cargo:rustc-link-lib=static=usb-1.0");
    } else {
        println!("cargo:rustc-link-lib=usb-1.0");
    }
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        for fw in ["IOKit", "CoreFoundation", "Security"] {
            println!("cargo:rustc-link-lib=framework={fw}");
        }
        println!("cargo:rustc-link-lib=objc");
    }
}
