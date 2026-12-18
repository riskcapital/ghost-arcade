// Render a picture of every featured Map Blocks look, through the render
// core of a running dev app, into public/map-blocks-looks/<id>.jpg. VJ clips
// made from a look show its picture (src/lib/vj/mapBlocksClip.ts).
//
//   GA_USER_DATA_DIR=<scratch> VITE_DEV_SERVER_URL=http://localhost:<vite> npx electron . --remote-debugging-port=<port>
//   node scripts/build-map-blocks-thumbs.mjs <url-substring> <port> [settleSeconds]
//   GA_THUMB_ONLY=id1,id2 draws just those looks. GA_THUMB_OPEN=0..1 sets how
//   far through its motion a sweeping look is held (default 0.45).
//
// Use a throwaway profile: the script adds a Map Blocks layer to the open project.
import WebSocket from 'ws';
import fs from 'fs';
import path from 'path';

const [, , match = 'localhost', portArg = '9234', settleArg = '3'] = process.argv;
const out = path.resolve('public/map-blocks-looks');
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

const looks = await evaluate(`(async () => {
  const m = await import('/src/lib/forge/mapBlocks.ts');
  return m.MAP_BLOCKS_LOOKS.filter((l) => l.featured).map((l) => ({ id: l.id, label: l.label }));
})()`);
const layerId = await evaluate(`(async () => {
  const { project } = window.__ghostArcade;
  project.addMapBlocksLayer('Thumbnails');
  await new Promise((r) => setTimeout(r, 1500));
  let state = null;
  project.subscribe((v) => { state = v; })();
  return state?.selectedLayerId ?? null;
})()`);
if (!layerId) throw new Error('could not add a Map Blocks layer');

const only = new Set(String(process.env.GA_THUMB_ONLY || '').split(',').map((x) => x.trim()).filter(Boolean));
let written = 0;
for (const look of looks) {
  if (only.size && !only.has(look.id)) continue;
  const dataUrl = await evaluate(`(async () => {
    const { project } = window.__ghostArcade;
    const m = await import('/src/lib/forge/mapBlocks.ts');
    // The look on black, as a deck plays it (no room layer to show).
    const content = { ...m.mapBlocksLookContent(${JSON.stringify(look.id)}), facadeLayerId: null, revealLayerId: null };
    if (content.room === 'layer') content.room = 'glow';
    // Held part-way through its motion, so the picture shows the wall moving
    // (a travelling wave keeps its depth; the others stop mid sweep).
    const waves = ['sculpt', 'ripple', 'gills', 'suture', 'faultChoir', 'vesper'];
    content.playMode = 'manual';
    content.playing = false;
    content.open = waves.includes(content.behavior) ? (content.open > 0.05 ? content.open : 0.85) : ${Number(process.env.GA_THUMB_OPEN || 0.45)};
    project.updateLayer(${JSON.stringify(layerId)}, { mapBlocksContent: content });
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
    return canvas.toDataURL('image/jpeg', 0.84);
  })()`);
  if (!dataUrl) { console.log('no frame', look.label); continue; }
  fs.writeFileSync(path.join(out, `${look.id}.jpg`), Buffer.from(dataUrl.split(',')[1], 'base64'));
  written++;
  console.log('ok', look.label);
}

await evaluate(`window.__ghostArcade.project.removeLayer?.(${JSON.stringify(layerId)}) ?? null`);
console.log(`${written} pictures`);
ws.close();
