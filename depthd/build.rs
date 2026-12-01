use std::path::{Path, PathBuf};
use std::process::Command;

/// libfreenect (OpenKinect, Apache-2.0 / GPL-2.0 dual), pinned: v0.7.5.
const LIBFREENECT_URL: &str = "https://github.com/OpenKinect/libfreenect.git";
const LIBFREENECT_REV: &str = "09a1f098040d00e6070c18174904547ec31d2774";

fn main() {
    let root = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
    let fnect = root.join("vendor/libfreenect");
    if !fnect.join("src/core.c").exists() { fetch_libfreenect(&fnect); }
    let windows = std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows");
    let usb = Libusb::find(windows);

    let mut b = cc::Build::new();
    for f in ["core.c", "tilt.c", "cameras.c", "flags.c", "usb_libusb10.c", "registration.c", "audio.c", "loader.c"] {
        b.file(fnect.join("src").join(f));
    }
    b.file(root.join("csrc/ga_kinect.c"))
        .include(fnect.join("include"))
        .include(fnect.join("src"))
        .include(&usb.include)
        .define("BUILD_AUDIO", None)
        .warnings(false)
        .flag_if_supported("-Wno-everything");
    if windows {
        // libfreenect's stand-ins for unistd.h and friends.
        b.include(fnect.join("platform/windows"))
            .define("_CRT_SECURE_NO_WARNINGS", None)
            .define("WIN32_LEAN_AND_MEAN", None);
    }
    b.compile("ga_freenect");

    usb.link(windows);
    println!("cargo:rerun-if-changed=csrc/ga_kinect.c");
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-env-changed=GA_LIBUSB_DIR");
}

/// A plain `git clone` + checkout (no shell script, so it runs on Windows too).
fn fetch_libfreenect(dest: &Path) {
    let _ = std::fs::remove_dir_all(dest);
    let git = |args: &[&str]| Command::new("git").args(args).status().map(|s| s.success()).unwrap_or(false);
    let d = dest.to_str().expect("utf-8 path");
    let ok = git(&["clone", "--quiet", LIBFREENECT_URL, d]) && git(&["-C", d, "checkout", "--quiet", LIBFREENECT_REV]);
    assert!(ok, "could not fetch libfreenect {LIBFREENECT_REV} into {d} (is git installed and the network up?)");
}

/// libusb, from `GA_LIBUSB_DIR` or (macOS / Linux) Homebrew or the system.
///
/// Unix: a prefix with `include/libusb-1.0/libusb.h` and `lib/libusb-1.0.a`
/// (or a shared libusb-1.0), linked statically when it can be.
///
/// Windows: laid out like libusb's official release archive, `include/` plus
/// `VS20xx/MS64/dll/`. The DLL, not the static library: the release's static
/// libraries are built with /GL, which only links with the exact compiler
/// release that made them. `libusb-1.0.dll` is copied next to the build's
/// executables and has to ship beside `ga-depthd.exe`.
struct Libusb { include: PathBuf, lib_dir: PathBuf, static_lib: bool }

impl Libusb {
    fn find(windows: bool) -> Self {
        let env = std::env::var("GA_LIBUSB_DIR").ok().map(PathBuf::from);
        if windows {
            let p = env.unwrap_or_else(|| panic!("libusb not found: set GA_LIBUSB_DIR to libusb's release folder (include/ and VS2019/MS64/dll/)"));
            let include = [p.join("include"), p.join("include/libusb-1.0")].into_iter().find(|d| d.join("libusb.h").exists())
                .unwrap_or_else(|| panic!("no libusb.h under {}/include", p.display()));
            let lib_dir = ["VS2022", "VS2019", "VS2017", "VS2015"].iter().map(|vs| p.join(vs).join("MS64/dll"))
                .find(|d| d.join("libusb-1.0.lib").exists() && d.join("libusb-1.0.dll").exists())
                .unwrap_or_else(|| panic!("no libusb-1.0.lib + libusb-1.0.dll under {}/VS20xx/MS64/dll", p.display()));
            return Libusb { include, lib_dir, static_lib: false };
        }
        let p = env.or_else(|| {
            ["/opt/homebrew/opt/libusb", "/usr/local/opt/libusb", "/usr"].into_iter().map(PathBuf::from)
                .find(|p| p.join("include/libusb-1.0/libusb.h").exists())
        }).unwrap_or_else(|| panic!("libusb not found: set GA_LIBUSB_DIR or `brew install libusb`"));
        let lib_dir = p.join("lib");
        Libusb { include: p.join("include/libusb-1.0"), static_lib: lib_dir.join("libusb-1.0.a").exists(), lib_dir }
    }

    fn link(&self, windows: bool) {
        println!("cargo:rustc-link-search=native={}", self.lib_dir.display());
        if windows {
            println!("cargo:rustc-link-lib=dylib=libusb-1.0");
            // libfreenect's struct timeval comes from winsock.
            println!("cargo:rustc-link-lib=dylib=ws2_32");
            // Beside the executables (target/<profile>/), so they run as built.
            let out = PathBuf::from(std::env::var("OUT_DIR").unwrap());
            if let Some(profile_dir) = out.ancestors().nth(3) {
                let _ = std::fs::copy(self.lib_dir.join("libusb-1.0.dll"), profile_dir.join("libusb-1.0.dll"));
            }
        } else if self.static_lib {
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
}
