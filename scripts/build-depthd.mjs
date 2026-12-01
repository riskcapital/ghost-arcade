#!/usr/bin/env node
/**
 * Build the Kinect helper (depthd/, `ga-depthd`), which the render core starts
 * for a depth camera and finds beside its own binary.
 *
 * macOS and Windows. Linux (a udev rule) comes later with the Kinect plan;
 * there this prints why and exits cleanly.
 *
 * Windows: links libusb's official release DLL, from GA_LIBUSB_DIR (the
 * unpacked release: include/ and VS20xx/MS64/dll/) or, without it, the
 * pinned release archive fetched into depthd/vendor. libusb-1.0.dll ships
 * beside ga-depthd.exe (electron-builder.yml, win.extraResources). The user
 * still installs the libusbK driver for the Kinect with Zadig.
 *
 * --arch=host  one build for this Mac, linking Homebrew's libusb (dev).
 * default      a universal arm64 + x86_64 binary for the installers. Homebrew
 *              only ships arm64 libusb now, so libusb is built from its pinned
 *              release source for each architecture (a static library, so
 *              the helper needs nothing installed).
 *
 * libusb builds under depthd/vendor (or ~/.cache/ga-depthd when the checkout
 * path has a space). The result is always depthd/target/release/ga-depthd, where
 * electron-builder.yml (mac.extraResources) picks it up.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const depthd = path.join(root, 'depthd');
const manifest = path.join(depthd, 'Cargo.toml');
const targetDir = path.join(depthd, 'target');
// libusb's configure refuses a path with a space in it ("Ghost Dev"), so
// it builds in a cache folder outside the checkout when the checkout has one.
const vendor = /\s/.test(depthd)
  ? path.join(os.homedir().replace(/\s/g, '') === os.homedir() ? os.homedir() : os.tmpdir(), '.cache', 'ga-depthd')
  : path.join(depthd, 'vendor');
const BIN = 'ga-depthd';
const archFlag = (process.argv.find((a) => a.startsWith('--arch=')) || '').split('=')[1] || '';
const MIN_MACOS = '11.0';

const LIBUSB_VERSION = '1.0.29';
const LIBUSB_URL = `https://github.com/libusb/libusb/releases/download/v${LIBUSB_VERSION}/libusb-${LIBUSB_VERSION}.tar.bz2`;
const LIBUSB_SHA256 = process.env.GA_LIBUSB_SHA256 || '5977fc950f8d1395ccea9bd48c06b3f808fd3c2c961b44b0c2e6e29fc3a70a85';

const MAC_TARGETS = [
  { triple: 'aarch64-apple-darwin', arch: 'arm64' },
  { triple: 'x86_64-apple-darwin', arch: 'x86_64' },
];

function run(cmd, args, opts = {}) {
  console.log(`[depthd-build] ${cmd} ${args.join(' ')}`);
  execFileSync(cmd, args, { stdio: 'inherit', cwd: root, ...opts });
}

// libusb's Windows release (prebuilt DLLs for MSVC), checked against its pinned hash.
const WIN_LIBUSB_VERSION = '1.0.27';
const WIN_LIBUSB_URL = `https://github.com/libusb/libusb/releases/download/v${WIN_LIBUSB_VERSION}/libusb-${WIN_LIBUSB_VERSION}.7z`;
const WIN_LIBUSB_SHA256 = '19835e290f46fab6bd8ce4be6ab7dc5209f1c04bad177065df485e51dc4118c8';

function windowsLibusb() {
  if (process.env.GA_LIBUSB_DIR) return process.env.GA_LIBUSB_DIR;
  const winVendor = path.join(depthd, 'vendor');
  const dir = path.join(winVendor, `libusb-win-${WIN_LIBUSB_VERSION}`);
  if (existsSync(path.join(dir, 'include', 'libusb.h'))) return dir;
  mkdirSync(winVendor, { recursive: true });
  const archive = path.join(winVendor, `libusb-${WIN_LIBUSB_VERSION}.7z`);
  if (!existsSync(archive)) run('curl.exe', ['-fsSL', '-o', archive, WIN_LIBUSB_URL]);
  const sum = createHash('sha256').update(readFileSync(archive)).digest('hex');
  if (sum !== WIN_LIBUSB_SHA256) {
    rmSync(archive, { force: true });
    throw new Error(`[depthd-build] libusb ${WIN_LIBUSB_VERSION} checksum mismatch: ${sum}`);
  }
  mkdirSync(dir, { recursive: true });
  // Windows' own tar (libarchive) reads 7z; a Git Bash tar earlier on PATH does not.
  run(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', archive, '-C', dir]);
  return dir;
}

function buildWindows() {
  const libusb = windowsLibusb();
  run('cargo', ['build', '--manifest-path', manifest, '--release', '--locked', '--bin', BIN], {
    env: { ...process.env, GA_LIBUSB_DIR: libusb },
  });
  // build.rs copies the DLL too; do it here as well so the staged pair is
  // always the one this build linked.
  const releaseDir = path.join(targetDir, 'release');
  const dll = ['VS2022', 'VS2019', 'VS2017', 'VS2015']
    .map((vs) => path.join(libusb, vs, 'MS64', 'dll', 'libusb-1.0.dll'))
    .find((p) => existsSync(p));
  if (!dll) throw new Error(`[depthd-build] no libusb-1.0.dll under ${libusb}`);
  copyFileSync(dll, path.join(releaseDir, 'libusb-1.0.dll'));
  for (const f of [`${BIN}.exe`, 'libusb-1.0.dll']) {
    if (!existsSync(path.join(releaseDir, f))) throw new Error(`[depthd-build] missing ${f} in ${releaseDir}`);
  }
  console.log(`[depthd-build] -> depthd/target/release/${BIN}.exe + libusb-1.0.dll`);
}

if (process.platform === 'win32') {
  try {
    buildWindows();
  } catch (e) {
    // The app still builds and runs without it, just with no Kinect.
    console.warn(`[depthd-build] Windows build failed — the Kinect will not be available in this build: ${e.message}`);
  }
  process.exit(0);
}

if (process.platform !== 'darwin') {
  console.log('[depthd-build] skipped: the Kinect helper ships on macOS and Windows for now (Linux comes with the Kinect plan, P6).');
  process.exit(0);
}

function cargoBuild(triple, env = {}) {
  const args = ['build', '--manifest-path', manifest, '--release', '--locked', '--bin', BIN];
  if (triple) args.push('--target', triple);
  run('cargo', args, { env: { ...process.env, MACOSX_DEPLOYMENT_TARGET: MIN_MACOS, ...env } });
}

if (archFlag === 'host') {
  try {
    cargoBuild(null);
    console.log(`[depthd-build] host build -> depthd/target/release/${BIN}`);
  } catch {
    // A dev machine without libusb still gets a working app, just no Kinect.
    console.warn('[depthd-build] host build failed (brew install libusb?) — the Kinect will not be available in this build');
  }
  process.exit(0);
}

/** libusb's release source, checked against its pinned hash. */
function libusbSource() {
  const tarball = path.join(vendor, `libusb-${LIBUSB_VERSION}.tar.bz2`);
  const dir = path.join(vendor, `libusb-${LIBUSB_VERSION}`);
  mkdirSync(vendor, { recursive: true });
  if (!existsSync(tarball)) run('curl', ['-fsSL', '-o', tarball, LIBUSB_URL]);
  const sum = createHash('sha256').update(readFileSync(tarball)).digest('hex');
  if (sum !== LIBUSB_SHA256) {
    rmSync(tarball, { force: true });
    throw new Error(`[depthd-build] libusb ${LIBUSB_VERSION} checksum mismatch: ${sum}`);
  }
  if (!existsSync(path.join(dir, 'configure'))) run('tar', ['-xjf', tarball, '-C', vendor]);
  return dir;
}

/** A static libusb for one architecture, installed under depthd/vendor/libusb-<arch>. */
function libusbFor(arch) {
  const prefix = path.join(vendor, `libusb-${arch}`);
  const stamp = path.join(prefix, '.built');
  if (existsSync(stamp) && readFileSync(stamp, 'utf8') === LIBUSB_VERSION) return prefix;
  const src = libusbSource();
  const build = path.join(vendor, `libusb-build-${arch}`);
  rmSync(build, { recursive: true, force: true });
  mkdirSync(build, { recursive: true });
  const flags = `-arch ${arch} -mmacosx-version-min=${MIN_MACOS} -O2`;
  const env = { ...process.env, CFLAGS: flags, LDFLAGS: `-arch ${arch}`, MACOSX_DEPLOYMENT_TARGET: MIN_MACOS };
  run(path.join(src, 'configure'), [
    `--host=${arch === 'arm64' ? 'aarch64' : 'x86_64'}-apple-darwin`,
    `--prefix=${prefix}`, '--enable-static', '--disable-shared', '--disable-udev',
  ], { cwd: build, env });
  run('make', ['-j8'], { cwd: build, env });
  run('make', ['install'], { cwd: build, env });
  writeFileSync(stamp, LIBUSB_VERSION);
  return prefix;
}

for (const t of MAC_TARGETS) cargoBuild(t.triple, { GA_LIBUSB_DIR: libusbFor(t.arch) });

const releaseDir = path.join(targetDir, 'release');
mkdirSync(releaseDir, { recursive: true });
const output = path.join(releaseDir, BIN);
const inputs = MAC_TARGETS.map((t) => path.join(targetDir, t.triple, 'release', BIN));
for (const input of inputs) {
  if (!existsSync(input)) {
    console.error(`[depthd-build] expected slice missing: ${input}`);
    process.exit(1);
  }
}
rmSync(output, { force: true });
run('lipo', ['-create', '-output', output, ...inputs]);
try {
  run('codesign', ['--force', '--sign', '-', output]);
} catch {
  console.warn('[depthd-build] ad-hoc codesign failed — release signing still applies');
}
run('lipo', ['-info', output]);
