/**
 * Imported custom effects (.dmfx.json) drawn by the real render core: the
 * app's rewrite, the core's conversion and the effect pass together. Proves
 * the picture keeps WebGL's orientation, params reach the shader, and a shader
 * that doesn't compile leaves the layer as it was and reports why.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const storage = new Map<string, string>();
  const g = globalThis as any;
  g.localStorage ??= { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k), clear: () => storage.clear() };
});

import { addCustomEffect, customEffectTemplate, parseDMFX } from './customEffects';
import { buildCustomEffectPrecompileCommand } from './customEffectNative';
import { buildNativeEffectPassChainGraph, buildNativeEffectPassPrecompileCommands } from '../renderer/nativeEffectPass';
import { softwareVulkanRunner } from '../renderer/nativeHardwareTestPlatform';

const nativeCoreBin = join(process.cwd(), 'native-renderer', 'target', 'release', process.platform === 'win32' ? 'ghost-render-core.exe' : 'ghost-render-core');
const FULLSCREEN_CORNERS = { topLeft: { x: 0, y: 1 }, topRight: { x: 1, y: 1 }, bottomRight: { x: 1, y: 0 }, bottomLeft: { x: 0, y: 0 } };
const SIZE = 128;

function createNativeRpc() {
  const child = spawn(nativeCoreBin, [], { stdio: ['pipe', 'pipe', 'pipe'] });
  let nextId = 1;
  let stdout = '';
  let stderr = '';
  const pending = new Map<number, { timer: ReturnType<typeof setTimeout>; resolve(v: any): void; reject(e: Error): void }>();
  child.stdout!.setEncoding('utf8');
  child.stdout!.on('data', (chunk: string) => {
    stdout += chunk;
    let index = stdout.indexOf('\n');
    while (index >= 0) {
      const line = stdout.slice(0, index).trim();
      stdout = stdout.slice(index + 1);
      if (line) {
        const message = JSON.parse(line);
        const wait = pending.get(message.id);
        if (wait) {
          clearTimeout(wait.timer);
          pending.delete(message.id);
          if (message.ok) wait.resolve(message.result); else wait.reject(new Error(message.error));
        }
      }
      index = stdout.indexOf('\n');
    }
  });
  child.stderr!.setEncoding('utf8');
  child.stderr!.on('data', (chunk: string) => { stderr += chunk; });
  const send = (method: string, params: Record<string, unknown> = {}, timeoutMs = 8000): Promise<any> =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`timed out on ${method}: ${stderr}`)); }, timeoutMs);
      pending.set(id, { timer, resolve, reject });
      child.stdin!.write(`${JSON.stringify({ id, method, params })}\n`);
    });
  return {
    send,
    async close() {
      try { await send('shutdown', {}, 1000); } catch { /* gone */ }
      child.kill();
      return stderr;
    },
  };
}

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Left half bright orange, right half dark blue; top rows brighter than bottom rows. */
function card(): Uint8Array {
  const bytes = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const o = (y * SIZE + x) * 4;
    const shade = 1 - 0.4 * (y / SIZE);
    const [r, g, b] = x < SIZE / 2 ? [240, 140, 40] : [30, 60, 200];
    bytes[o] = r * shade; bytes[o + 1] = g * shade; bytes[o + 2] = b * shade; bytes[o + 3] = 255;
  }
  return bytes;
}

function install(file: Record<string, unknown>) {
  const parsed = parseDMFX(JSON.stringify({ ...customEffectTemplate(), ...file }));
  if (!parsed.ok || !parsed.effect) throw new Error(parsed.error);
  addCustomEffect(parsed.effect);
  return parsed.effect;
}

/** Mean of a channel over a band of rows (top-down picture). */
function rowMean(p: Uint8Array, channel: number, y0: number, y1: number, x0 = 0, x1 = SIZE) {
  let sum = 0, n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { sum += p[(y * SIZE + x) * 4 + channel]; n++; }
  return sum / n;
}

describe('custom effects on the render core', () => {
  const itIfNativeCore = existsSync(nativeCoreBin) && !softwareVulkanRunner ? it : it.skip;

  itIfNativeCore('draw the picture the classic renderer drew, and a broken one leaves the layer as it was', async () => {
    const rpc = createNativeRpc();
    try {
      await rpc.send('start', { config: { backend: process.platform === 'darwin' ? 'metal' : process.platform === 'win32' ? 'd3d12' : 'vulkan', width: SIZE, height: SIZE, target_fps: 30 } }, 12000);
      await delay(300);
      await rpc.send('submit_commands', { commands: buildNativeEffectPassPrecompileCommands() }, 8000);
      const caps = await rpc.send('capabilities', {}, 5000).catch(() => null);
      if (caps) expect(JSON.stringify(caps)).toContain('custom-fx');

      const sourceId = 'cfx-source', layerId = 'cfx-layer';
      const picture = Buffer.from(card()).toString('base64');
      await rpc.send('submit_commands', { commands: [
        { type: 'upload_source_frame', source_id: sourceId, width: SIZE, height: SIZE, rgba_b64: picture, seq: 1 },
        { type: 'upsert_layer', layer_id: layerId, z_index: 0, blend_mode: 'normal', opacity: 1, corners: FULLSCREEN_CORNERS },
        { type: 'set_layer_visibility', layer_id: layerId, visible: true },
        { type: 'bind_media_source', layer_id: layerId, source_id: sourceId, uri: 'cfx://source', source_type: 'image' },
      ] }, 5000);
      let frame = 2;
      let stale = '';
      const shoot = async () => {
        const deadline = Date.now() + 4000;
        let shot = await rpc.send('frame_snapshot', { include_pixels: true, time: 0, frame_index: frame }, 8000);
        while (shot.checksum === stale && Date.now() < deadline) { await delay(25); shot = await rpc.send('frame_snapshot', { include_pixels: true, time: 0, frame_index: frame }, 8000); }
        stale = String(shot.checksum);
        return new Uint8Array(Buffer.from(String(shot.rgba_b64), 'base64'));
      };
      const plain = await shoot();

      const render = async (effect: ReturnType<typeof install>, params: Record<string, unknown> = {}) => {
        const precompile = buildCustomEffectPrecompileCommand(effect)!;
        // The source is unbound once the layer shows an effect's output, so send it each time.
        await rpc.send('submit_commands', { commands: [precompile, { type: 'upload_source_frame', source_id: sourceId, width: SIZE, height: SIZE, rgba_b64: picture, seq: frame }] }, 8000);
        const target = `cfx-out-${frame}`;
        const graph = buildNativeEffectPassChainGraph({
          sourceId, targetSourceId: target, width: SIZE, height: SIZE, time: 1, frameIndex: frame,
          effects: [{ effect: 'custom-fx', mix: 1, params: { ...params, customFxType: effect.type } as any }],
        });
        const result = await rpc.send('compute_graph', graph.config, 8000);
        expect(result?.render).toMatchObject({ target: 'source_frame', source_id: target });
        await rpc.send('submit_commands', { commands: [{ type: 'bind_media_source', layer_id: layerId, source_id: target, uri: `cfx://${target}`, source_type: 'image' }] }, 5000);
        frame++;
        return shoot();
      };

      // Pass-through: texture2D(uTexture, vUv) gives back the layer unchanged.
      const identity = install({ type: 'cfx-identity', params: [], shader: 'uniform sampler2D uTexture;\nvarying vec2 vUv;\nvoid main() { gl_FragColor = texture2D(uTexture, vUv); }' });
      const same = await render(identity);
      for (const c of [0, 1, 2]) {
        expect(Math.abs(rowMean(same, c, 0, 16) - rowMean(plain, c, 0, 16))).toBeLessThan(3);
        expect(Math.abs(rowMean(same, c, SIZE - 16, SIZE) - rowMean(plain, c, SIZE - 16, SIZE))).toBeLessThan(3);
      }

      // vUv.y is 1 at the top of the picture, as in WebGL.
      const ramp = install({ type: 'cfx-ramp', params: [], shader: 'uniform sampler2D uTexture;\nvarying vec2 vUv;\nvoid main() { gl_FragColor = vec4(vec3(vUv.y), 1.0); }' });
      const rampShot = await render(ramp);
      expect(rowMean(rampShot, 1, 0, 8)).toBeGreaterThan(235);
      expect(rowMean(rampShot, 1, SIZE - 8, SIZE)).toBeLessThan(20);

      // The Template, with the slider and colour from the layer: a pure
      // green tint at full strength removes red and blue.
      const template = install({});
      const tinted = await render(template, { uAmount: 1, uColor: [0, 1, 0, 1] });
      const left = (c: number) => rowMean(tinted, c, 0, SIZE, 4, SIZE / 2 - 4);
      expect(left(1)).toBeGreaterThan(80);
      expect(left(0) + left(2)).toBeLessThan(6);
      // At Intensity 0 the picture is unchanged.
      const untouched = await render(template, { uAmount: 0, uColor: [0, 1, 0, 1] });
      expect(Math.abs(rowMean(untouched, 0, 0, SIZE) - rowMean(plain, 0, 0, SIZE))).toBeLessThan(3);

      // A GLSL error the import checks can't see: the core draws the layer
      // unchanged and reports the compiler's reason.
      const broken = install({ type: 'cfx-broken', label: 'Broken Test', params: [], shader: 'uniform sampler2D uTexture;\nvarying vec2 vUv;\nvoid main() { gl_FragColor = texture2D(uTexture, vUv) * undefinedThing; }' });
      const kept = await render(broken);
      expect(Math.abs(rowMean(kept, 0, 0, SIZE) - rowMean(plain, 0, 0, SIZE))).toBeLessThan(3);
      const status = await rpc.send('status', {}, 5000);
      expect(String(status.last_shader_error)).toMatch(/^custom effect "Broken Test": /);
      expect(String(status.last_shader_error)).toContain('undefinedThing');
    } finally {
      await rpc.close();
    }
  }, 60_000);
});
