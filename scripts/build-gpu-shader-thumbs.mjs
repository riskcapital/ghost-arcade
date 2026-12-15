// Render a picture of every GPU shader for the shader browser, through the
// render core of a running dev app, into public/gpu-shader-thumbs/
// (<id>.jpg + index.json). Shaders that take a source layer are drawn from
// a demo clip when one is given; depth-camera shaders are skipped, and their
// hand-made pictures (depth-fx.jpg, from Kinect look stills) are kept.
//
//   GA_USER_DATA_DIR=<scratch> VITE_DEV_SERVER_URL=http://localhost:<vite> npx electron . --remote-debugging-port=<port>
//   node scripts/build-gpu-shader-thumbs.mjs <url-substring> <port> [settleSeconds] [demo-clip.mp4]
//   GA_THUMB_ONLY=id1,id2 draws just those shaders and keeps every other picture.
//   GA_THUMB_LOOKS=1 also draws each Look, as <id>__<look>.jpg (the Specters
//   tab shows a Look's own picture when there is one).
//
// Use a throwaway profile: the script adds a GPU layer to the open project.
import WebSocket from 'ws';
import fs from 'fs';
import path from 'path';

const [, , match = 'localhost', portArg = '9234', settleArg = '5', demoArg] = process.argv;
const demo = demoArg ? path.resolve(demoArg) : null;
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

const safe = (id) => id.replace(/[^a-z0-9_-]+/gi, '-');
const fileOf = (id, look) => `${safe(id)}${look ? `__${safe(look)}` : ''}.jpg`;

const shaders = await evaluate(`(async () => {
  const c = await import('/src/lib/renderer/gpuShaderCatalog.ts');
  return c.NATIVE_READY_GPU_SHADER_CATALOG.map((s) => ({
    id: s.id, label: s.label, needsSource: !!s.needsSource, category: s.category, looks: (s.looks ?? []).map((l) => l.id),
    sourceKeys: s.paramSchema.filter((p) => p.kind === 'media-source').map((p) => p.key),
  }));
})()`);
const layerId = await evaluate(`(async () => {
  const { project } = window.__ghostArcade;
  const id = project.addLayer('Thumbnails', 'gpu');
  await new Promise((r) => setTimeout(r, 1500));
  return id;
})()`);

// The demo clip as a video layer; source-driven shaders read it as their
// input. Pictures are taken from the GPU layer's own frame.
const demoLayerId = demo ? await evaluate(`(async () => {
  const { project } = window.__ghostArcade;
  const id = project.addLayer('Demo clip', 'media');
  const path = ${JSON.stringify(demo)};
  project.setLayerSource(id, {
    id: 'demo-' + Date.now(), type: 'video', src: 'file://' + encodeURI(path), name: path.split('/').pop(),
    _assetRef: { kind: 'local-file', originalPath: path, name: path.split('/').pop(), mime: 'video/mp4' },
  });
  await new Promise((r) => setTimeout(r, 3000));
  return id;
})()`) : null;

const written = [];
const only = new Set(String(process.env.GA_THUMB_ONLY || '').split(',').map((x) => x.trim()).filter(Boolean));
for (const s of shaders) {
  if (only.size && !only.has(s.id)) continue;
  if (/kinect|depth/i.test(`${s.id} ${s.category}`) || (s.needsSource && !demoLayerId)) { console.log('skip (needs an input)', s.label); continue; }
  const input = Object.fromEntries((demoLayerId ? s.sourceKeys : []).map((k) => [k, { type: 'layer', layerId: demoLayerId }]));
  for (const look of [null, ...(process.env.GA_THUMB_LOOKS ? s.looks : [])]) {
  const dataUrl = await evaluate(`(async () => {
    const { project } = window.__ghostArcade;
    const c = await import('/src/lib/renderer/gpuShaderCatalog.ts');
    const def = c.getShaderDef(${JSON.stringify(s.id)});
    const look = def.looks?.find((l) => l.id === ${JSON.stringify(look)});
    project.updateGPULayerContent(${JSON.stringify(layerId)}, { shaderId: def.id, params: { ...def.defaultParams, ...(look?.params ?? {}), ...${JSON.stringify(input)} }, paramsByShader: {} });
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
  if (!dataUrl) { console.log('no frame', s.label, look ?? ''); continue; }
  fs.writeFileSync(path.join(out, fileOf(s.id, look)), Buffer.from(dataUrl.split(',')[1], 'base64'));
  written.push(fileOf(s.id, look));
  console.log('ok', s.label, look ?? '');
  }
}

for (const id of [layerId, demoLayerId].filter(Boolean)) await evaluate(`window.__ghostArcade.project.removeLayer?.(${JSON.stringify(id)}) ?? null`);
// Keep pictures of shaders this run skipped or could not draw.
const kept = fs.readdirSync(out).filter((f) => f.endsWith('.jpg'));
fs.writeFileSync(path.join(out, 'index.json'), `${JSON.stringify([...new Set([...kept, ...written])].sort())}\n`);
console.log(`${written.length} pictures, index lists ${kept.length}`);
ws.close();
