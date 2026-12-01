# ga-depthd

Depth camera helper for Ghost Arcade. It opens a Kinect v1 (Xbox 360 model) through
[libfreenect](https://github.com/OpenKinect/libfreenect) and streams 640×480 depth (millimetres)
and RGB at 30 fps into shared memory. The render core reads that memory.

It runs as its own process. If the USB stack hangs or the cable is pulled, it reconnects by
itself and the show output carries on.

- `ga-depthd [--device N] [--no-video] [--tilt DEG] [--fake]` writes to `/ga-depth-N`
  (Windows: the named mapping `Local\ga-depth-N`, same layout). It prints
  one JSON status line per event: `ready`, `searching`, `open`, `stats`, `lost`, `exit`.
- `ga-depth-view` is a viewer window showing depth in false colour beside RGB.
  - `--snapshot FILE.ppm` saves one still.
  - `--soak SECS --csv FILE` runs a stability check.
- `scripts/p0-check.sh` (Windows: `scripts/p0-check.ps1`) builds both, takes a still, then runs a
  30 min soak.

## Hardware notes

- The Xbox 360 Kinect needs its USB + power adapter. USB power alone is not enough.
- Some USB 3 controllers drop Kinect v1 frames. A powered USB 2 hub is the usual fix.
- macOS needs no driver.
- Windows needs the libusbK driver on the Kinect's camera and motor, installed with
  [Zadig](https://zadig.akeo.ie/) (Options → List All Devices, pick "Xbox NUI Camera" and
  "Xbox NUI Motor", choose libusbK, Install Driver). Don't install Microsoft's Kinect runtime: its
  driver takes the device instead. Without the power adapter only the motor shows up.

## Build

- `cargo build --release` fetches libfreenect at a pinned commit (`build.rs`, with git) and
  compiles it in.
- macOS / Linux: libusb comes from `GA_LIBUSB_DIR` or Homebrew (`brew install libusb`), linked
  statically.
- Windows (MSVC): `GA_LIBUSB_DIR` is libusb's unpacked release archive (`include/`,
  `VS2019/MS64/dll/`). The helper links the DLL, and `libusb-1.0.dll` has to sit beside
  `ga-depthd.exe` (the build copies it into `target/<profile>/`). `node scripts/build-depthd.mjs`
  fetches the pinned release itself when `GA_LIBUSB_DIR` is unset.
