#!/usr/bin/env node
/**
 * Build the Kinect helper (depthd/, `ga-depthd`), which the render core starts
 * for a depth camera and finds beside its own binary.
 *
 * macOS only for now: the Kinect plan (P6) brings Windows (a WinUSB driver
 * step) and Linux (a udev rule) up later, and the core's depth module is a
 * stub on Windows. Elsewhere this prints why and exits cleanly.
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
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

if (process.platform !== 'darwin') {
  console.log('[depthd-build] skipped: the Kinect helper ships on macOS for now (Windows and Linux come with the Kinect plan, P6).');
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
