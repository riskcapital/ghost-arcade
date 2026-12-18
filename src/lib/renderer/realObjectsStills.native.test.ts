import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { readFileSync, writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { closeNativeTestCore, gpuTestPlatform as platform } from './nativeHardwareTestPlatform';
import { buildWorldPart } from './scene3dWorld';
import { scene3dWorldPrecompileCommands } from './scene3dWorldShaders';
import { scene3dPrecompileCommands } from './scene3dShaders';
import { snapshotPixels } from '../../../scripts/scene3d-spike/scene.mjs';
import { effect, realObjectsScene, type TracedWall } from './realObjectsScenes';
import type { InteractiveScene } from '../mobile/studio/interactive';

/**
 * Review stills for Interactive on real objects, drawn by the core: the
 * world's drips, fluid and fire reacting to objects traced from a photo,
 * effects only on black. GA_REAL_OBJECTS_DIR=<dir> holds wall.json and
 * boxes.json (the traced objects) and gets one PNG per frame of each strip.
 */
type Command = Record<string, unknown>;
function core() {
  const child = spawn(platform.binary, [], { stdio: ['pipe', 'pipe', 'pipe'] });
  let nextId = 0;
  const pending = new Map<number, { resolve(value: any): void; reject(error: Error): void }>();
  createInterface({ input: child.stdout }).on('line', (line) => {
    if (!line.trim()) return;
    const message = JSON.parse(line);
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.ok) request.resolve(message.result);
    else request.reject(new Error(String(message.error)));
  });
  const send = (method: string, params: Command = {}): Promise<any> =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject });
      child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
    });
  return {
    send,
    commands: (commands: Command[]) => send('submit_commands', { commands }),
    async close() {
      try { await send('shutdown'); } catch { /* gone */ }
      await closeNativeTestCore(child);
    },
  };
}

const W = 1600, H = 900;
const full = { topLeft: { x: 0, y: 1 }, topRight: { x: 1, y: 1 }, bottomRight: { x: 1, y: 0 }, bottomLeft: { x: 0, y: 0 } };
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const dir = process.env.GA_REAL_OBJECTS_DIR ?? '';
const load = (name: string): TracedWall => JSON.parse(readFileSync(`${dir}/${name}.json`, 'utf8'));

type Still = { id: string; scene: InteractiveScene; seconds: number; strip: number[] };

function stills(): Still[] {
  const wall = load('wall'), boxes = load('boxes');
  const top = 'box6';
  return [
    // Set it on fire.
    { id: 'fire-painting', seconds: 5, strip: [0, 0.1, 0.2], scene: realObjectsScene(wall, [effect('flames', 'painting', { size: 0.32, heat: 1.1, smoke: 0.55, embers: 0.25, glow: 0.3, flow: 0.75, amount: 6000, turbulence: 1.0, lifetime: 1.4 })]) },
    { id: 'fire-window', seconds: 5, strip: [0, 0.1, 0.2], scene: realObjectsScene(wall, [effect('flames', 'window', { size: 0.28, heat: 0.9, smoke: 0.85, embers: 0.15, glow: 0.25, flow: 0.7, amount: 6000, hue: 16, turbulence: 1.2 })]) },
    { id: 'fire-boxes', seconds: 5, strip: [0, 0.1, 0.2], scene: realObjectsScene(boxes, [effect('flames', top, { size: 0.3, heat: 1.2, smoke: 0.5, embers: 0.3, glow: 0.25, flow: 0.7, amount: 4000, turbulence: 1.0 }), effect('flames', 'box2', { size: 0.3, heat: 0.9, smoke: 0.4, embers: 0.2, glow: 0.2, flow: 0.6, amount: 4000 })]) },
    // Drips and pours.
    { id: 'drips-boxes', seconds: 10, strip: [0, 0.6, 1.2], scene: realObjectsScene(boxes, [effect('drips', top, { hue: 335, variety: 0.25, size: 0.1, gloss: 0.95, flow: 0.35, amount: 5000, viscosity: 0.55, stick: 0.45, dry: 20, lifetime: 30, scatter: 0.3 }), effect('drips', 'box5', { hue: 20, variety: 0.2, size: 0.1, gloss: 0.95, flow: 0.3, amount: 3000, viscosity: 0.6, stick: 0.45, dry: 20, lifetime: 30, scatter: 0.3 })]) },
    { id: 'drips-window', seconds: 10, strip: [0, 0.6, 1.2], scene: realObjectsScene(wall, [effect('drips', 'window', { hue: 28, variety: 0.3, size: 0.09, gloss: 1, flow: 0.18, amount: 2500, viscosity: 0.7, stick: 0.5, dry: 15, lifetime: 30, scatter: 0.35 }), effect('drips', 'shelf', { hue: 330, variety: 0.2, size: 0.12, gloss: 1, flow: 0.25, amount: 2000, viscosity: 0.6, stick: 0.5, dry: 40 })]) },
    { id: 'pour-boxes', seconds: 9, strip: [0, 0.25, 0.5], scene: realObjectsScene(boxes, [effect('fluid', 'point', { x: 0.415, y: 0.08, radius: 0.02, depth: 0.5, hue: 32, variety: 0, size: 0.55, gloss: 1, clear: 0.55, flow: 0.85, amount: 12000, viscosity: 0.35, swirl: 0.1, cling: 0.3, lifetime: 40 })]) },
    { id: 'pour-boxes-ink', seconds: 9, strip: [0, 0.25, 0.5], scene: realObjectsScene(boxes, [effect('fluid', 'point', { x: 0.415, y: 0.08, radius: 0.02, depth: 0.5, hue: 330, variety: 0, size: 0.55, gloss: 1, clear: 0.2, flow: 0.85, amount: 12000, viscosity: 0.2, swirl: 0.15, cling: 0.3, lifetime: 40 })]) },
    { id: 'mist-ledges', seconds: 9, strip: [0, 0.4, 0.8], scene: realObjectsScene(wall, [effect('flames', 'shelf', { size: 0.35, heat: 0.1, smoke: 0, embers: 0, glow: 0, flow: 1, amount: 3200, hue: 215, turbulence: 1.4, lifetime: 6, mist: 1 }), effect('flames', 'sill', { size: 0.35, heat: 0.1, smoke: 0, embers: 0, glow: 0, flow: 1, amount: 2600, hue: 215, turbulence: 1.4, lifetime: 6, mist: 1 })]) },
    { id: 'paint-pool', seconds: 14, strip: [0, 0.6, 1.2], scene: realObjectsScene(boxes, [effect('drips', 'box6', { hue: 335, variety: 0.25, size: 0.1, gloss: 0.95, flow: 0.4, amount: 6000, viscosity: 0.35, stick: 0.15, dry: 25, lifetime: 40, scatter: 0.25 })]) },
    // Bouncing and rolling.
    { id: 'marbles-boxes', seconds: 10, strip: [0, 0.1, 0.2], scene: realObjectsScene(boxes, [effect('balls3d', 'point', { x: 0.42, y: 0.03, radius: 0.06, size: 0.12, amount: 160, bounce: 0.5, friction: 0.2, lifetime: 30, variety: 0.15, hue: 38, shine: 1, glow: 0.15, clear: 0.75, flow: 1 })]) },
    { id: 'orbs-shelf', seconds: 10, strip: [0, 0.1, 0.2], scene: realObjectsScene(wall, [effect('balls3d', 'point', { x: 0.25, y: 0.03, radius: 0.12, size: 0.16, amount: 80, bounce: 0.6, friction: 0.15, lifetime: 30, variety: 0.3, hue: 30, shine: 0.6, glow: 0.8, clear: 0, flow: 1 })]) },
    // Weather: snow settling on the ledges.
    { id: 'snow-wall', seconds: 12, strip: [0, 0.2, 0.4], scene: realObjectsScene(wall, [effect('balls3d', 'point', { x: 0.5, y: 0.02, radius: 0.5, size: 0.0, amount: 256, bounce: 0.0, friction: 1, lifetime: 40, variety: 0, hue: 215, shine: 0.3, glow: 0.25, clear: 0, flow: 1, speed: 0 })], { gravity: 0.25 }) },
    // Weather: rain running down the glass.
    { id: 'rain-window', seconds: 6, strip: [0, 0.15, 0.3], scene: realObjectsScene(wall, [effect('drips', 'window', { hue: 205, variety: 0.05, size: 0.03, gloss: 1, clear: 0.9, flow: 0.4, amount: 1500, viscosity: 0.2, stick: 0.5, dry: 1, lifetime: 5, scatter: 1, glow: 0 })]) },
  ];
}

const suite = platform.runnable && dir ? describe : describe.skip;
suite('real objects stills', () => {
  it('draws each scene as effects only, on black', async () => {
    const rpc = core();
    const only = process.env.GA_REAL_OBJECTS_ONLY;
    try {
      await rpc.send('start', { config: { backend: platform.rendererBackend, width: W, height: H, target_fps: 60 } });
      await rpc.commands([...scene3dPrecompileCommands(), ...scene3dWorldPrecompileCommands()]);
      for (const still of stills()) {
        if (only && !only.split(',').includes(still.id)) continue;
        const source = `ro-${still.id}`;
        const part = buildWorldPart({ scene: still.scene, world: still.scene.world!, sourceId: source, width: W, height: H, input: { pointers: [], throws: [] } });
        const config = { textures: part.textures, buffers: part.buffers, passes: part.passes, render_passes: part.render_passes, readbacks: [] };
        await rpc.send('compute_graph', config);
        await rpc.commands([
          { type: 'upsert_layer', layer_id: 'w', z_index: 0, opacity: 1, blend_mode: 'normal', corners: full },
          { type: 'set_layer_visibility', layer_id: 'w', visible: true },
          { type: 'set_native_graph_layer', layer_id: 'w', kind: 'performer-world', instrument_source_id: source, composite_source_id: source, input_source_id: null, effect_graph: config, params: {} },
          { type: 'bind_media_source', layer_id: 'w', source_id: source, uri: `native-graph://performer-world/${source}`, source_type: 'video' },
        ]);
        const start = Date.now();
        const times = still.strip.map((s) => (still.seconds + s) * 1000);
        let k = 0;
        while (k < times.length) {
          await wait(16);
          await rpc.commands([{ type: 'present' }]);
          if (Date.now() - start < times[k]) continue;
          const status = await rpc.send('status');
          expect(String(status.last_shader_error || status.last_frame_error || '')).toBe('');
          if (k === times.length - 1) writeFileSync(`${dir}/classic-${still.id}.gpu.txt`, `${status.avg_render_gpu_ms ?? status.stats?.avg_render_gpu_ms ?? 'n/a'} avg, ${status.max_render_gpu_ms ?? status.stats?.max_render_gpu_ms ?? 'n/a'} max ms GPU at ${W}x${H}\n`);
          const img = snapshotPixels(await rpc.send('frame_snapshot', { include_pixels: true }));
          const png = new PNG({ width: img.w, height: img.h });
          img.rgba.copy(png.data);
          writeFileSync(`${dir}/classic-${still.id}-${k}.png`, PNG.sync.write(png));
          let lit = 0;
          for (let i = 0; i < img.rgba.length; i += 16) if (img.rgba[i] + img.rgba[i + 1] + img.rgba[i + 2] > 60) lit++;
          console.log(`[real-objects] ${still.id} frame ${k}: ${(lit / (img.rgba.length / 16) * 100).toFixed(1)}% lit`);
          k++;
        }
        await rpc.commands([{ type: 'remove_layer', layer_id: 'w' }]).catch(() => undefined);
      }
    } finally {
      await rpc.close();
    }
  }, 300000);
});
