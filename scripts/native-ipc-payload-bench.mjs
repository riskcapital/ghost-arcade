// Bulk payloads on the core's RPC pipe: how long a 1280x720 frame snapshot
// takes to come back as usable pixels, and how the render loop keeps time
// while large source frames are being uploaded.
//
//   node scripts/native-ipc-payload-bench.mjs [--core=path] [--broker=path]
//        [--samples=60] [--upload-seconds=8] [--json]
//
// --core picks the ghost-render-core binary (default: the build in
// native-renderer/target), --broker the broker module, so an older pair can
// be measured against a newer one. Run it on an otherwise idle machine.
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const arg = (name, fallback) => {
  const hit = process.argv.find((value) => value.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const samples = Math.max(5, Number(arg('samples', 60)));
const uploadSeconds = Math.max(2, Number(arg('upload-seconds', 8)));
const brokerPath = path.resolve(arg('broker', path.join(root, 'electron', 'native-renderer-broker.js')));
const core = arg('core', null);
const asJson = process.argv.includes('--json');

const env = { ...process.env };
if (core) env.GA_NATIVE_RENDER_CORE_PATH = path.resolve(core);
const { createNativeRendererBroker } = await import(pathToFileURL(brokerPath).href);
const broker = createNativeRendererBroker({
  appRoot: root, resourcesPath: null, isPackaged: false, platform: process.platform, env,
});

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const stats = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p) => sorted[Math.min(sorted.length - 1, Math.ceil((sorted.length - 1) * p))];
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  return { n: values.length, median: at(0.5), p95: at(0.95), max: sorted.at(-1), mean };
};
const round = (value) => Math.round(value * 100) / 100;

/** Pixels of a snapshot reply as bytes, whichever form they came in. */
function snapshotBytes(snap) {
  if (snap?.rgba_bytes) return snap.rgba_bytes;
  if (typeof snap?.rgba_b64 === 'string') return Buffer.from(snap.rgba_b64, 'base64');
  return null;
}

async function snapshotRoundTrips(args) {
  const times = [];
  let bytes = 0;
  for (let i = 0; i < samples + 3; i++) {
    const started = performance.now();
    const snap = await broker.invoke('native_renderer_get_frame_snapshot', args);
    const pixels = snapshotBytes(snap);
    const elapsed = performance.now() - started;
    if (!pixels) throw new Error(`snapshot carried no pixels: ${JSON.stringify(snap)?.slice(0, 300)}`);
    bytes = pixels.length;
    if (i >= 3) times.push(elapsed);
    await delay(5);
  }
  return { ...stats(times), bytes };
}

const WIDTH = 1280;
const HEIGHT = 720;
const report = { core: core ?? 'native-renderer/target', broker: path.relative(root, brokerPath) };
try {
  const status = await broker.invoke('native_renderer_start', {
    config: {
      backend: process.platform === 'darwin' ? 'metal' : process.platform === 'win32' ? 'd3d12' : 'vulkan',
      width: WIDTH,
      height: HEIGHT,
      target_fps: 60,
    },
  });
  if (!status?.backend_ready) throw new Error(`core did not start: ${JSON.stringify(status)}`);
  await delay(1500);
  report.ipc_frames = broker.coreIpcFrames ? (broker.coreIpcRawReplies ? 'raw' : 'base64') : 'json';

  // Full output readback, and the live mirror the editor pumps.
  report.snapshot_full = await snapshotRoundTrips({ include_pixels: true, reply_bytes: true });
  report.snapshot_live = await snapshotRoundTrips({ include_pixels: true, live_output: true, max_dim: WIDTH, reply_bytes: true });

  // Big uploads: 1920x1080 RGBA source frames, back to back, as typed
  // arrays (framed as binary payloads where the core reads frames).
  const frame = new Uint8Array(1920 * 1080 * 4);
  for (let i = 0; i < frame.length; i++) frame[i] = (i * 7) & 0xff;
  const statusBefore = await broker.invoke('native_renderer_get_stats');
  const uploadTimes = [];
  const probeTimes = [];
  let probing = true;
  const probe = (async () => {
    // An ordered main-thread read: how long the loop is held by uploads.
    while (probing) {
      const started = performance.now();
      await broker.invoke('native_renderer_get_layers_snapshot', {}).catch(() => null);
      probeTimes.push(performance.now() - started);
      await delay(10);
    }
  })();
  const uploadStarted = performance.now();
  let seq = 0;
  while (performance.now() - uploadStarted < uploadSeconds * 1000) {
    const started = performance.now();
    await broker.invoke('native_renderer_submit_commands', {
      commands: [{ type: 'upload_source_frame', source_id: 'bench-upload', seq: ++seq, width: 1920, height: 1080, rgba_b64: frame }],
    });
    uploadTimes.push(performance.now() - started);
  }
  const uploadElapsed = (performance.now() - uploadStarted) / 1000;
  probing = false;
  await probe;
  const statusAfter = await broker.invoke('native_renderer_get_stats');
  const frames = Number(statusAfter.gpu_frames_submitted ?? 0) - Number(statusBefore.gpu_frames_submitted ?? 0);
  report.upload = {
    frames_uploaded: seq,
    upload_mb_per_s: round((seq * frame.length) / (1024 * 1024) / uploadElapsed),
    upload_rpc: stats(uploadTimes),
    main_thread_probe: stats(probeTimes),
    render_fps: round(frames / uploadElapsed),
    submission_interval_p99_ms: statusAfter.submission_intervals?.p99_ms ?? null,
    submission_interval_max_ms: statusAfter.submission_intervals?.max_ms ?? null,
    attachment_uploads: statusAfter.source_frame_attachment_uploads ?? null,
    base64_uploads: statusAfter.source_frame_base64_uploads ?? null,
  };
} finally {
  await broker.invoke('native_renderer_stop').catch(() => null);
  broker.child?.kill?.();
}

const fix = (value) => (value && typeof value === 'object'
  ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, typeof v === 'number' ? round(v) : fix(v)]))
  : value);
if (asJson) {
  console.log(JSON.stringify(fix(report)));
} else {
  console.log(JSON.stringify(fix(report), null, 2));
}
process.exit(0);
