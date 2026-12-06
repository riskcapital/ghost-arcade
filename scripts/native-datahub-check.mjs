/*
 * DataHub end-to-end check through the native core.
 *
 * Runs the real DataHub engine with the offline sun/moon feed at four times
 * of day, sends each conditioned table to the core with update_data_texture
 * (floats as a raw binary attachment, the same path the app uses), renders
 * an ISF shader that reads dataTex0, and writes the four frames side by side
 * as one PNG. The sky, sun disc and the bar strip all come from the data
 * texture, so a frame that does not change with the time of day means the
 * data never reached the shader.
 *
 * Usage: node scripts/native-datahub-check.mjs [out.png]
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { createCoreOutputReader, decodeCoreLine, encodeCoreRequest } from '../electron/core-ipc-frames.js';

const require = createRequire(import.meta.url);
const { createDataHubEngine } = require('../electron/datahub/engine.cjs');

const out = process.argv[2] || 'datahub-check.png';
const bin = join(process.cwd(), 'native-renderer', 'target', 'release', process.platform === 'win32' ? 'ghost-render-core.exe' : 'ghost-render-core');
if (!existsSync(bin)) {
  console.error(`missing ${bin}; build the core first`);
  process.exit(1);
}

const WIDTH = 640;
const HEIGHT = 360;
const PLACE = { lat: 51.5074, lon: -0.1278 }; // London
const MOMENTS = [
  ['04:05 UTC', '2026-06-21T04:05:00Z'],
  ['09:00 UTC', '2026-06-21T09:00:00Z'],
  ['13:00 UTC', '2026-06-21T13:00:00Z'],
  ['22:30 UTC', '2026-06-21T22:30:00Z'],
];

// dataTex0 row 0 = the sky feed: columns follow the astro connector's fields
// (0 sunAzimuth, 1 sunElevation, 2 daylight, 3 golden, 4 moonAzimuth,
// 5 moonElevation, 6 moonPhase, 7 moonIllumination). r = 0..1, g = raw.
const SHADER = `/*{
  "ISFVSN": "2",
  "DESCRIPTION": "DataHub check: a sky drawn from data:sky.* in dataTex0",
  "INPUTS": []
}*/
vec4 field(float column) {
  return IMG_NORM_PIXEL(dataTex0, vec2((column + 0.5) / 16.0, 0.5));
}
void main() {
  vec2 uv = isf_FragNormCoord;
  float sunAz = field(0.0).g;
  float sunEl = field(1.0).g;
  float daylight = field(2.0).r;
  float golden = field(3.0).r;
  float moonAz = field(4.0).g;
  float moonEl = field(5.0).g;
  float moonLit = field(7.0).r;
  float horizon = 0.32;
  float aspect = RENDERSIZE.x / RENDERSIZE.y;
  float h = clamp((uv.y - horizon) / (1.0 - horizon), 0.0, 1.0);
  vec3 nightSky = mix(vec3(0.03, 0.04, 0.10), vec3(0.005, 0.008, 0.03), h);
  vec3 daySky = mix(vec3(0.66, 0.80, 0.96), vec3(0.16, 0.40, 0.84), h);
  vec3 col = mix(nightSky, daySky, daylight);
  col = mix(col, vec3(1.0, 0.52, 0.22), golden * pow(1.0 - h, 2.0) * 0.85);
  // Azimuth 45..315 deg across the frame, elevation -10..70 deg up it.
  vec2 sunP = vec2((sunAz - 45.0) / 270.0, horizon + sunEl / 70.0 * (1.0 - horizon));
  float sd = length((uv - sunP) * vec2(aspect, 1.0));
  vec3 sunCol = mix(vec3(1.0, 0.95, 0.8), vec3(1.0, 0.55, 0.2), golden);
  col += sunCol * (smoothstep(0.05, 0.04, sd) + 0.35 * exp(-sd * 7.0)) * step(horizon, uv.y);
  vec2 moonP = vec2((moonAz - 45.0) / 270.0, horizon + moonEl / 70.0 * (1.0 - horizon));
  float md = length((uv - moonP) * vec2(aspect, 1.0));
  col += vec3(0.8, 0.85, 1.0) * smoothstep(0.03, 0.024, md) * moonLit * (1.0 - daylight) * step(horizon, uv.y);
  if (uv.y < horizon) {
    float g = uv.y / horizon;
    col = mix(vec3(0.02, 0.03, 0.02), mix(vec3(0.10, 0.16, 0.08), vec3(0.24, 0.32, 0.14), g), 0.15 + 0.85 * daylight);
    col = mix(col, vec3(0.5, 0.25, 0.1), golden * g * 0.4);
  }
  // Bar strip: the eight conditioned 0..1 values of the sky row.
  if (uv.y < 0.1) {
    float i = floor(uv.x * 8.0);
    float v = field(i).r;
    float inBar = step(uv.y / 0.1, v) * step(0.08, fract(uv.x * 8.0)) * step(fract(uv.x * 8.0), 0.92);
    col = mix(vec3(0.06), vec3(0.32, 0.86, 0.66), inBar);
  }
  gl_FragColor = vec4(col, 1.0);
}
`;

function createCore() {
  const child = spawn(bin, [], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, GA_CORE_IPC_FRAMES: '1', GA_CORE_IPC_FRAMES_RAW: '1' },
  });
  let nextId = 1;
  let stderr = '';
  const pending = new Map();
  const reader = createCoreOutputReader((text, blobs) => {
    if (!text.startsWith('{')) return;
    let message;
    try { message = decodeCoreLine(text, blobs, { raw: true }); } catch { return; }
    const wait = pending.get(message.id);
    if (!wait) return;
    pending.delete(message.id);
    clearTimeout(wait.timer);
    if (message.ok) wait.resolve(message.result);
    else wait.reject(new Error(message.error || `${wait.method} failed`));
  });
  child.stdout.on('data', (chunk) => reader.push(chunk));
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const send = (method, params = {}, timeoutMs = 10000) => new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`core timed out on ${method}\n${stderr.slice(-2000)}`)); }, timeoutMs);
    pending.set(id, { resolve, reject, timer, method });
    child.stdin.write(encodeCoreRequest({ id, method, params }, { frames: true }).payload);
  });
  const close = async () => {
    try { await send('shutdown', {}, 1500); } catch { /* gone */ }
    child.kill();
  };
  return { send, close };
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let k = 0; k < 8; k++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
function writePng(path, width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  writeFileSync(path, Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0)),
  ]));
}

/** Conditioned dataTex0 table for one instant, straight from the engine. */
async function tableAt(iso, cacheDir) {
  let now = Date.parse(iso);
  const engine = createDataHubEngine({ cacheDir, env: { now: () => now }, now: () => now });
  engine.configure([{ id: 'sky', type: 'astro:sun-moon', config: { ...PLACE, intervalMs: 1000 } }]);
  await new Promise((resolve) => setTimeout(resolve, 30)); // first poll
  let frame;
  for (let i = 0; i < 240; i++) { now += 1000 / 60; frame = engine.tick(1 / 60); } // let the springs settle
  const signals = engine.signals;
  engine.stop();
  return { table: frame.textures[0], signals };
}

const cacheDir = mkdtempSync(join(tmpdir(), 'ga-datahub-check-'));
const core = createCore();
const panels = [];
try {
  await core.send('start', {
    config: { backend: process.platform === 'darwin' ? 'metal' : process.platform === 'win32' ? 'd3d12' : 'vulkan', width: WIDTH, height: HEIGHT, target_fps: 60 },
  }, 20000);
  const shaderId = 'datahub-check';
  await core.send('submit_commands', { commands: [{ type: 'precompile_shader', shader_id: shaderId, stage: 'pixel', entry: 'main', source: SHADER }] }, 30000);
  const status = await core.send('status', {}, 5000);
  if (String(status.last_shader_error || '').includes(shaderId)) throw new Error(`compile failed: ${status.last_shader_error}`);
  await core.send('submit_commands', {
    commands: [
      { type: 'upsert_layer', layer_id: 'dh', z_index: 0, blend_mode: 'normal', opacity: 1, corners: { topLeft: { x: 0, y: 0 }, topRight: { x: 1, y: 0 }, bottomRight: { x: 1, y: 1 }, bottomLeft: { x: 0, y: 1 } } },
      { type: 'set_layer_visibility', layer_id: 'dh', visible: true },
      { type: 'bind_isf_shader', layer_id: 'dh', shader_id: shaderId },
    ],
  }, 15000);

  for (const [index, [label, iso]] of MOMENTS.entries()) {
    const { table, signals } = await tableAt(iso, cacheDir);
    const el = signals.find((s) => s.name === 'data:sky.sunElevation');
    const sunEl = table.floats[el.column * 4 + 1];
    const reply = await core.send('update_data_texture', { slot: table.slot, width: table.width, height: table.height, floats_b64: table.floats }, 5000);
    await core.send('submit_commands', {
      commands: [
        { type: 'update_isf_uniforms', shader_id: shaderId, time: index, time_delta: 1 / 60, frame_index: 10 + index, render_width: WIDTH, render_height: HEIGHT, active: true, float_inputs: {}, point_inputs: {}, color_inputs: {} },
        { type: 'render_isf_to_layer', layer_id: 'dh' },
      ],
    }, 20000);
    const snap = await core.send('frame_snapshot', { include_pixels: true, time: index, frame_index: 10 + index }, 25000);
    const w = Number(snap.width);
    const h = Number(snap.height);
    const padded = Number(snap.padded_bytes_per_row || snap.bytes_per_row);
    const src = Buffer.from(String(snap.rgba_b64 || ''), 'base64');
    const rgba = Buffer.alloc(w * h * 4);
    // The snapshot comes back bottom row first: flip to top-down for the PNG.
    for (let y = 0; y < h; y++) src.copy(rgba, (h - 1 - y) * w * 4, y * padded, y * padded + w * 4);
    if (/Bgra/i.test(String(snap.format || ''))) {
      for (let p = 0; p < rgba.length; p += 4) { const b = rgba[p]; rgba[p] = rgba[p + 2]; rgba[p + 2] = b; }
    }
    // Mean brightness of the upper sky, to prove the data moved the image.
    let sum = 0;
    let n = 0;
    for (let y = 0; y < Math.floor(h * 0.3); y++) {
      for (let x = 0; x < w; x += 4) { const p = (y * w + x) * 4; sum += rgba[p] + rgba[p + 1] + rgba[p + 2]; n += 3; }
    }
    console.log(`${label}: sun elevation ${sunEl.toFixed(1)} deg, data reply ${JSON.stringify(reply)}, sky mean ${(sum / n).toFixed(1)}`);
    panels.push({ w, h, rgba, sky: sum / n });
  }
} finally {
  await core.close();
  rmSync(cacheDir, { recursive: true, force: true });
}

// The four frames side by side.
const pw = panels[0].w;
const ph = panels[0].h;
const sheet = Buffer.alloc(pw * panels.length * ph * 4);
panels.forEach((panel, i) => {
  for (let y = 0; y < ph; y++) panel.rgba.copy(sheet, (y * pw * panels.length + i * pw) * 4, y * pw * 4, (y + 1) * pw * 4);
});
for (let p = 3; p < sheet.length; p += 4) sheet[p] = 255;
mkdirSync(dirname(out), { recursive: true });
writePng(out, pw * panels.length, ph, sheet);
console.log(`wrote ${out}`);
const skies = panels.map((panel) => panel.sky);
if (Math.max(...skies) - Math.min(...skies) < 20) {
  console.error('FAIL: the sky barely changed across the day; the data texture did not reach the shader');
  process.exit(1);
}
