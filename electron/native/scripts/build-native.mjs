import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const nativeDir = path.resolve(__dirname, '..');
const runtimeVersion = process.env.ELECTRON_RUNTIME_VERSION || '42.11.18';
const cmakeJsCli = path.join(nativeDir, 'node_modules', 'cmake-js', 'bin', 'cmake-js');
const mode = process.argv.includes('--rebuild') ? 'rebuild' : 'compile';

function run(command, args, options = {}) {
  console.log(`[native-build] ${command} ${args.join(' ')}`);
  const result = spawnSync(command, args, {
    cwd: nativeDir,
    stdio: 'inherit',
    shell: false,
    ...options,
  });

  if (result.status !== 0) {
    if (options.allowFailure) {
      console.warn(`[native-build] ${command} failed with exit code ${result.status}; continuing`);
      return;
    }
    process.exit(result.status ?? 1);
  }
}

function buildCmakeJs(verb, arch) {
  const args = [
    cmakeJsCli,
    verb,
    '--runtime=electron',
    `--runtime-version=${runtimeVersion}`,
  ];
  if (arch) args.push(`--arch=${arch}`);
  run(process.execPath, args);
}

if (process.platform !== 'darwin') {
  buildCmakeJs(mode);
  process.exit(0);
}

const outputDir = path.join(nativeDir, 'build', 'Release');
const syphonNode = path.join(outputDir, 'syphon_addon.node');
const nativePreviewNode = path.join(outputDir, 'native_preview_addon.node');
const liveCaptureNode = path.join(outputDir, 'live_capture_addon.node');
const ndiNode = path.join(outputDir, 'ndi_addon.node');
const linkNode = path.join(outputDir, 'link_addon.node');
const jsFrameRingNode = path.join(outputDir, 'js_frame_ring_addon.node');
const midiNode = path.join(outputDir, 'midi_addon.node');
const sliceDir = path.join(nativeDir, '.native-build-slices');
const slices = [
  { cmakeArch: 'x64', lipoArch: 'x86_64' },
  { cmakeArch: 'arm64', lipoArch: 'arm64' },
];

function lipoSlices(outputFile, basename, { required = false } = {}) {
  const sliceFiles = slices.map((slice) => path.join(sliceDir, `${basename}-${slice.lipoArch}${path.extname(outputFile)}`));
  const present = sliceFiles.filter((file) => fs.existsSync(file));
  if (present.length === 0) {
    if (required) {
      console.error(`[native-build] Expected build output missing: ${outputFile}`);
      process.exit(1);
    }
    fs.rmSync(outputFile, { force: true });
    return false;
  }
  if (present.length !== sliceFiles.length) {
    fs.rmSync(outputFile, { force: true });
    console.warn(`[native-build] Skipping universal ${basename}; only found ${present.length}/${sliceFiles.length} slices; removed non-universal output`);
    return false;
  }
  run('lipo', ['-create', '-output', outputFile, ...sliceFiles]);
  run('codesign', ['--force', '--sign', '-', outputFile], { allowFailure: true });
  run('lipo', ['-info', outputFile]);
  return true;
}

fs.rmSync(sliceDir, { recursive: true, force: true });
fs.mkdirSync(sliceDir, { recursive: true });

for (const slice of slices) {
  buildCmakeJs('rebuild', slice.cmakeArch);
  if (!fs.existsSync(syphonNode)) {
    console.error(`[native-build] Expected build output missing: ${syphonNode}`);
    process.exit(1);
  }
  if (!fs.existsSync(nativePreviewNode)) {
    console.error(`[native-build] Expected build output missing: ${nativePreviewNode}`);
    process.exit(1);
  }
  if (!fs.existsSync(liveCaptureNode)) {
    console.error(`[native-build] Expected build output missing: ${liveCaptureNode}`);
    process.exit(1);
  }

  fs.copyFileSync(syphonNode, path.join(sliceDir, `syphon_addon-${slice.lipoArch}.node`));
  fs.copyFileSync(nativePreviewNode, path.join(sliceDir, `native_preview_addon-${slice.lipoArch}.node`));
  fs.copyFileSync(liveCaptureNode, path.join(sliceDir, `live_capture_addon-${slice.lipoArch}.node`));
  if (fs.existsSync(ndiNode)) {
    fs.copyFileSync(ndiNode, path.join(sliceDir, `ndi_addon-${slice.lipoArch}.node`));
  }
  if (fs.existsSync(linkNode)) {
    fs.copyFileSync(linkNode, path.join(sliceDir, `link_addon-${slice.lipoArch}.node`));
  }
  // Optional: without it three.js / p5 frames take the CPU path.
  if (fs.existsSync(jsFrameRingNode)) {
    fs.copyFileSync(jsFrameRingNode, path.join(sliceDir, `js_frame_ring_addon-${slice.lipoArch}.node`));
  }
  // Optional: without it MIDI stays on Web MIDI.
  if (fs.existsSync(midiNode)) {
    fs.copyFileSync(midiNode, path.join(sliceDir, `midi_addon-${slice.lipoArch}.node`));
  }
}

lipoSlices(syphonNode, 'syphon_addon', { required: true });
lipoSlices(nativePreviewNode, 'native_preview_addon', { required: true });
lipoSlices(liveCaptureNode, 'live_capture_addon', { required: true });
lipoSlices(ndiNode, 'ndi_addon');
lipoSlices(linkNode, 'link_addon');
lipoSlices(jsFrameRingNode, 'js_frame_ring_addon');
lipoSlices(midiNode, 'midi_addon');
fs.rmSync(sliceDir, { recursive: true, force: true });
