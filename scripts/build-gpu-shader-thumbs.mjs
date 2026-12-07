// Render a picture of every GPU shader for the shader browser, through the
// render core of a running dev app, into public/gpu-shader-thumbs/
// (<id>.jpg + index.json). Shaders that need an input (a source layer, a
// depth camera) are skipped: the browser shows their description instead.
//
//   GA_USER_DATA_DIR=<scratch> VITE_DEV_SERVER_URL=http://localhost:<vite> npx electron . --remote-debugging-port=<port>
//   node scripts/build-gpu-shader-thumbs.mjs <url-substring> <port> [settleSeconds]
//
// Use a throwaway profile: the script adds a GPU layer to the open project.
import WebSocket from 'ws';
import fs from 'fs';
import path from 'path';

const [, , match = 'localhost', portArg = '9234', settleArg = '5'] = process.argv;
const out = path.resolve('public/gpu-shader-thumbs');
fs.mkdirSync(out, { recursive: true });

const targets = await (await fetch(`http://127.0.0.1:${portArg}/json/list`)).json();
const target = targets.find((t) => t.type === 'page' && (t.url || '').includes(match));
if (!target) throw new Error(`no page matching ${match}`);
const ws = new WebSocket(target.webSocketDebuggerUrl, { maxPayload: 256 * 1024 * 1024 });
await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
let next = 0;
const pending = new Map();
ws.on('message', (data) => {
  const msg = JSON.parse(data.toString());
  pending.get(msg.id)?.(msg);
  pending.delete(msg.id);
});
async function evaluate(expression) {
  const id = ++next;
  const msg = await new Promise((res) => {
    pending.set(id, res);
    ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
  });
  if (msg.result?.exceptionDetails) throw new Error(JSON.stringify(msg.result.exceptionDetails).slice(0, 400));
  return msg.result?.result?.value;
}

const fileOf = (id) => `${id.replace(/[^a-z0-9_-]+/gi, '-')}.jpg`;

const shaders = await evaluate(`(async () => {
  const c = await import('/src/lib/renderer/gpuShaderCatalog.ts');
  return c.NATIVE_READY_GPU_SHADER_CATALOG.map((s) => ({ id: s.id, label: s.label, needsSource: !!s.needsSource, category: s.category }));
})()`);
const layerId = await evaluate(`(async () => {
  const { project } = window.__ghostArcade;
  const id = project.addLayer('Thumbnails', 'gpu');
  await new Promise((r) => setTimeout(r, 1500));
  return id;
})()`);

const written = [];
for (const s of shaders) {
  if (s.needsSource || /kinect|depth/i.test(`${s.id} ${s.category}`)) { console.log('skip (needs an input)', s.label); continue; }
  const dataUrl = await evaluate(`(async () => {
    const { project } = window.__ghostArcade;
    const c = await import('/src/lib/renderer/gpuShaderCatalog.ts');
    const def = c.getShaderDef(${JSON.stringify(s.id)});
    project.updateGPULayerContent(${JSON.stringify(layerId)}, { shaderId: def.id, params: { ...def.defaultParams }, paramsByShader: {} });
    await new Promise((r) => setTimeout(r, ${Number(settleArg) * 1000}));
    let snap = null;
    for (let i = 0; i < 40 && !snap?.rgba_b64; i++) {
      snap = await window.electronAPI.invoke('native_renderer_get_frame_snapshot', { include_pixels: true, max_dim: 480, layer_id: ${JSON.stringify(layerId)} }).catch(() => null);
      if (!snap?.rgba_b64) await new Promise((r) => setTimeout(r, 100));
    }
    if (!snap?.rgba_b64) return null;
    const raw = Uint8Array.from(atob(snap.rgba_b64), (ch) => ch.charCodeAt(0));
    const bgra = /bgra/i.test(String(snap.format));
    const canvas = document.createElement('canvas');
    canvas.width = snap.width; canvas.height = snap.height;
    const g = canvas.getContext('2d');
    const img = g.createImageData(snap.width, snap.height);
    for (let i = 0; i < img.data.length; i += 4) {
      img.data[i] = raw[bgra ? i + 2 : i]; img.data[i + 1] = raw[i + 1]; img.data[i + 2] = raw[bgra ? i : i + 2]; img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    return canvas.toDataURL('image/jpeg', 0.82);
  })()`);
  if (!dataUrl) { console.log('no frame', s.label); continue; }
  fs.writeFileSync(path.join(out, fileOf(s.id)), Buffer.from(dataUrl.split(',')[1], 'base64'));
  written.push(fileOf(s.id));
  console.log('ok', s.label);
}

await evaluate(`window.__ghostArcade.project.removeLayer?.(${JSON.stringify(layerId)}) ?? null`);
// Keep pictures of shaders this run skipped or could not draw.
const kept = fs.readdirSync(out).filter((f) => f.endsWith('.jpg'));
fs.writeFileSync(path.join(out, 'index.json'), `${JSON.stringify([...new Set([...kept, ...written])].sort())}\n`);
console.log(`${written.length} pictures, index lists ${kept.length}`);
ws.close();
