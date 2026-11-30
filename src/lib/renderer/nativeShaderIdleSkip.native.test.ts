// Shader layers nothing would see (hidden, or faded fully out) skip their
// render, unless something else reads their picture; a layer coming back
// draws on its first visible frame. A shader filling a 32:9 canvas renders
// at the canvas's own pixels, not a square.
import { describe, expect, it } from 'vitest';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const nativeCoreBin = join(process.cwd(), 'native-renderer/target/release', process.platform === 'win32' ? 'ghost-render-core.exe' : 'ghost-render-core');
const itIfNativeCore = existsSync(nativeCoreBin) ? it : it.skip;

type Rpc = { send: (method: string, params?: Record<string, unknown>, timeoutMs?: number) => Promise<any>; close: () => void };

function createRpc(): Rpc {
  const child: ChildProcessWithoutNullStreams = spawn(nativeCoreBin, [], { stdio: ['pipe', 'pipe', 'pipe'] });
  child.stderr.resume();
  const pending = new Map<number, { res: (v: any) => void; rej: (e: Error) => void }>();
  let nextId = 1;
  createInterface({ input: child.stdout }).on('line', (line) => {
    try {
      const message = JSON.parse(line);
      const entry = message.id ? pending.get(message.id) : undefined;
      if (!entry) return;
      pending.delete(message.id);
      if (message.error) entry.rej(new Error(JSON.stringify(message.error)));
      else entry.res(message.result);
    } catch {
      /* non-JSON core output */
    }
  });
  return {
    send(method, params = {}, timeoutMs = 15000) {
      const id = nextId++;
      return new Promise((res, rej) => {
        const timer = setTimeout(() => { pending.delete(id); rej(new Error(`native core RPC timed out: ${method}`)); }, timeoutMs);
        pending.set(id, { res: (v) => { clearTimeout(timer); res(v); }, rej: (e) => { clearTimeout(timer); rej(e); } });
        child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
      });
    },
    close() {
      try { child.stdin.write(JSON.stringify({ id: nextId++, method: 'shutdown', params: {} }) + '\n'); } catch { /* gone */ }
      child.kill();
    },
  };
}

const W = 3840;
const H = 1080;
const FULL = { topLeft: { x: 0, y: 0 }, topRight: { x: 1, y: 0 }, bottomRight: { x: 1, y: 1 }, bottomLeft: { x: 0, y: 1 } };
const GENERATOR = `/*{"ISFVSN":"2","INPUTS":[{"NAME":"level","TYPE":"float","DEFAULT":0.5}]}*/
void main() { gl_FragColor = vec4(level, 0.2, 0.4, 1.0); }`;
const READER = `/*{"ISFVSN":"2","INPUTS":[{"NAME":"other","TYPE":"image"}]}*/
void main() { gl_FragColor = IMG_NORM_PIXEL(other, isf_FragNormCoord); }`;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('idle shader layers', () => {
  itIfNativeCore('skip hidden and faded-out layers, keep referenced ones, and size a wall layer at its pixels', async () => {
    const rpc = createRpc();
    try {
      await rpc.send('start', { config: {
        backend: process.platform === 'darwin' ? 'metal' : process.platform === 'win32' ? 'd3d12' : 'vulkan',
        width: W, height: H, target_fps: 30, native_quality_policy: 'fixed',
      } }, 20000);
      const layer = (id: string, shader: string, z: number, opacity: number, visible: boolean, source = GENERATOR) => [
        { type: 'precompile_shader', shader_id: shader, stage: 'pixel', entry: 'main', source },
        { type: 'upsert_layer', layer_id: id, z_index: z, opacity, blend_mode: 'normal', corners: FULL },
        { type: 'set_layer_visibility', layer_id: id, visible },
        { type: 'bind_isf_shader', layer_id: id, shader_id: shader },
      ];
      const uniforms = (shader: string, images: Record<string, string> = {}) => ({
        type: 'update_isf_uniforms', shader_id: shader, time: 0, time_delta: 1 / 30, frame_index: 0,
        render_width: W, render_height: H, float_inputs: {}, point_inputs: {}, color_inputs: {}, image_inputs: images,
      });
      await rpc.send('submit_commands', { commands: [
        ...layer('shown', 's-shown', 0, 1, true),
        ...layer('hidden', 's-hidden', 1, 1, false),
        ...layer('faded', 's-faded', 2, 0, true),
        ...layer('read', 's-read', 3, 0, true),
        ...layer('reader', 's-reader', 4, 0.001, false, READER),
        uniforms('s-shown'), uniforms('s-hidden'), uniforms('s-faded'), uniforms('s-read'),
        uniforms('s-reader', { other: 'layer-frame:read' }),
      ] }, 20000);

      const layers = async () => {
        const snap = await rpc.send('layers_snapshot', {}, 8000);
        return Object.fromEntries((snap.layers as any[]).map((entry) => [entry.layer_id, entry]));
      };
      let state: Record<string, any> = {};
      for (let attempt = 0; attempt < 60; attempt++) {
        await sleep(100);
        await rpc.send('frame_snapshot', { include_pixels: false }, 8000);
        state = await layers();
        if (state.shown?.shader_rendered && state.read?.shader_rendered) break;
      }
      expect(state.shown.shader_rendered, 'visible layer renders').toBe(true);
      // A layer filling the 3840x1080 canvas is drawn at 3840x1080.
      expect(state.shown.frame_size).toEqual([3840, 1080]);
      expect(state.hidden.shader_rendered, 'hidden layer skips').toBe(false);
      expect(state.faded.shader_rendered, 'faded-out layer skips').toBe(false);
      // Faded out, but another shader reads its picture: it renders.
      expect(state.read.shader_rendered, 'referenced layer renders').toBe(true);
      const status = await rpc.send('status', {}, 8000);
      expect(Number(status.isf_idle_layer_skips)).toBeGreaterThan(0);

      // Fading in from zero: drawn as soon as it can be seen.
      await rpc.send('submit_commands', { commands: [
        { type: 'upsert_layer', layer_id: 'faded', z_index: 2, opacity: 0.02, blend_mode: 'normal', corners: FULL },
        { type: 'set_layer_visibility', layer_id: 'hidden', visible: true },
      ] }, 8000);
      for (let attempt = 0; attempt < 30; attempt++) {
        await sleep(100);
        await rpc.send('frame_snapshot', { include_pixels: false }, 8000);
        state = await layers();
        if (state.faded?.shader_rendered && state.hidden?.shader_rendered) break;
      }
      expect(state.faded.shader_rendered, 'faded-in layer renders').toBe(true);
      expect(state.hidden.shader_rendered, 'shown-again layer renders').toBe(true);
    } finally {
      rpc.close();
    }
  }, 90000);
});
