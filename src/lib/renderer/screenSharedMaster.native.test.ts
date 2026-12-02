import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { beforeAll, describe, expect, it } from 'vitest';
import { closeNativeTestCore, gpuTestPlatform as platform } from './nativeHardwareTestPlatform';
import type { MeshWarpGrid } from '../types';

let nativeWarpMeshGrid: typeof import('../sync/nativeRendererSync').nativeWarpMeshGrid;

beforeAll(async () => {
  // The sync module touches browser globals at import time.
  const storage = new Map<string, string>();
  const g = globalThis as any;
  g.localStorage ??= {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
    clear: () => storage.clear(),
  };
  g.document ??= { documentElement: { style: { setProperty: () => {} } } };
  g.window ??= {
    addEventListener: () => {},
    removeEventListener: () => {},
    matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
  };
  ({ nativeWarpMeshGrid } = await import('../sync/nativeRendererSync'));
});

/**
 * Screens drawn from the one shared master composite.
 *
 * A Screen used to re-composite every layer at its own resolution whenever
 * it had a warp, a Master Warp, or more pixels than its crop of the master.
 * Now it samples the master the program render made (and, under a Master
 * Warp, the master warped once for every Screen), and re-compositing is the
 * opt-in `fullDetail`. These read the Screens' real exports back (not
 * frame_snapshot, which renders its own pass) and hold the shared picture
 * to the full-detail one, and check that a rig too heavy for the GPU keeps
 * answering and keeps drawing.
 */

const binary = platform.binary;
type Command = Record<string, unknown>;

function core(env: Record<string, string> = {}) {
  const child = spawn(binary, [], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...env } });
  let nextId = 0;
  let stderr = '';
  let stopped: Error | undefined;
  const pending = new Map<number, { resolve(value: any): void; reject(error: Error): void }>();
  const fail = (error: Error) => {
    stopped = error;
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  };
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', data => { stderr = (stderr + data).slice(-16000); });
  child.on('error', fail);
  child.on('exit', (code, signal) => fail(new Error(`native core exited (${code ?? signal}): ${stderr}`)));
  createInterface({ input: child.stdout }).on('line', line => {
    if (!line.trim()) return;
    try {
      const message = JSON.parse(line);
      const request = pending.get(message.id);
      if (!request) return;
      pending.delete(message.id);
      if (message.ok) request.resolve(message.result);
      else request.reject(new Error(`${message.error}: ${stderr}`));
    } catch (error) {
      fail(new Error(`invalid native core response: ${String(error)}: ${line}`));
    }
  });
  const send = (method: string, params: Command = {}, timeoutMs = 20000): Promise<any> => {
    if (stopped) return Promise.reject(stopped);
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`${method} timed out: ${stderr}`));
      }, timeoutMs);
      pending.set(id, {
        resolve: value => { clearTimeout(timer); resolve(value); },
        reject: error => { clearTimeout(timer); reject(error); },
      });
      child.stdin.write(`${JSON.stringify({ id, method, params })}\n`, error => {
        if (error) fail(error);
      });
    });
  };
  return {
    send,
    commands: (commands: Command[]) => send('submit_commands', { commands }),
    async close() {
      try { await send('shutdown', {}, 1000); } catch { /* already exited */ }
      await closeNativeTestCore(child);
    },
  };
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const LAYERS = Number(process.env.GA_TEST_SCREEN_LAYERS ?? 8);
const MASTER_W = 256;
const MASTER_H = 128;
const SOURCE = 64;
const FULL = { topLeft: { x: 0, y: 1 }, topRight: { x: 1, y: 1 }, bottomRight: { x: 1, y: 0 }, bottomLeft: { x: 0, y: 0 } };

/** A smooth picture: resampling it twice moves a value by a step or two at
 *  most, while any misplacement of the crop or warp shows as a large error. */
function smoothSource(): string {
  const bytes: number[] = [];
  for (let y = 0; y < SOURCE; y++) {
    for (let x = 0; x < SOURCE; x++) {
      bytes.push(Math.round(255 * x / (SOURCE - 1)), Math.round(255 * y / (SOURCE - 1)),
        Math.round(127.5 + 127.5 * Math.sin((x + y) / 9)), 255);
    }
  }
  return Buffer.from(bytes).toString('base64');
}

function screen(id: string, extra: Command = {}): Command {
  return { id, width: 128, height: 128, cropX: 0, cropY: 0, cropW: 0.5, cropH: 1, warpMode: 'rect', ...extra };
}

async function exportOf(rpc: ReturnType<typeof core>, id: string) {
  return rpc.send('output_shared_texture_snapshot', { include_pixels: true, capture_source: `slice:${id}` });
}

/** Per-pixel RGB differences between two same-sized readbacks. */
function differences(a: any, b: any): number[] {
  expect([a.width, a.height]).toEqual([b.width, b.height]);
  const pa = Buffer.from(a.rgba_b64, 'base64');
  const pb = Buffer.from(b.rgba_b64, 'base64');
  const out: number[] = [];
  for (let i = 0; i < pa.length; i += 4) {
    out.push(Math.max(Math.abs(pa[i] - pb[i]), Math.abs(pa[i + 1] - pb[i + 1]), Math.abs(pa[i + 2] - pb[i + 2])));
  }
  return out;
}

function summary(diffs: number[]) {
  const sorted = [...diffs].sort((x, y) => x - y);
  return {
    mean: diffs.reduce((sum, d) => sum + d, 0) / diffs.length,
    p99: sorted[Math.floor(sorted.length * 0.99)],
  };
}

async function startScene(rpc: ReturnType<typeof core>) {
  await rpc.send('start', { config: { backend: platform.rendererBackend, width: MASTER_W, height: MASTER_H, source_frame_size: SOURCE, target_fps: 30 } });
  await rpc.commands([
    { type: 'upload_source_frame', source_id: 'picture', width: SOURCE, height: SOURCE, seq: 1, rgba_b64: smoothSource() },
    { type: 'upsert_layer', layer_id: 'picture', opacity: 1, corners: FULL },
    { type: 'bind_media_source', layer_id: 'picture', source_id: 'picture', uri: 'test://picture', source_type: 'image' },
  ]);
}

/** A gentle 3x3 mesh with its centre pushed off, in the editor's shape. */
function pushedMesh(bezier: boolean): MeshWarpGrid {
  const points = [0, 1, 2].map(row => [0, 1, 2].map(col => ({
    x: col / 2 + (row === 1 && col === 1 ? 0.06 : 0),
    y: row / 2 + (row === 1 && col === 1 ? -0.05 : 0),
  })));
  return bezier ? { rows: 3, cols: 3, points, bezier: true, tangents: points.map(r => r.map(() => null)) } : { rows: 3, cols: 3, points };
}

const suite = platform.runnable ? describe : describe.skip;
suite('Screens from the shared master', () => {
  it('draws an ordinary Screen from the shared master, matching its full-detail composite', async () => {
    const rpc = core();
    try {
      await startScene(rpc);
      const corners = { topLeft: { x: 0.04, y: 0.93 }, topRight: { x: 0.47, y: 0.97 }, bottomRight: { x: 0.5, y: 0.02 }, bottomLeft: { x: 0.02, y: 0.06 } };
      await rpc.send('set_slice_outputs', { slices: [
        screen('shared'), screen('full', { fullDetail: true }),
        screen('shared-corners', { warpMode: 'corners', corners }), screen('full-corners', { warpMode: 'corners', corners, fullDetail: true }),
      ] });
      await sleep(300);
      const status = await rpc.send('status');
      const modes = Object.fromEntries(status.screen_outputs.screens.map((s: any) => [s.id, s.mode]));
      expect(modes).toEqual({ shared: 'shared', full: 'full-detail', 'shared-corners': 'shared', 'full-corners': 'full-detail' });
      for (const [shared, full] of [['shared', 'full'], ['shared-corners', 'full-corners']]) {
        const stats = summary(differences(await exportOf(rpc, shared), await exportOf(rpc, full)));
        // One master texel per Screen pixel: the shared picture is the full
        // composite resampled once, within a step or two everywhere.
        expect(stats.mean, `${shared} mean`).toBeLessThan(1.5);
        expect(stats.p99, `${shared} p99`).toBeLessThanOrEqual(6);
      }
    } finally {
      await rpc.close();
    }
  }, 60000);

  it('warps the master once for every shared Screen, matching the per-pixel inverse warp', async () => {
    for (const bezier of [false, true]) {
      // GA_CORE_MASTER_WARP_FORWARD=0: the shared Screens invert the warp per
      // pixel as before (the reference); default: the forward mesh pass.
      const results: any[] = [];
      for (const forward of ['0', '1']) {
        const rpc = core({ GA_CORE_MASTER_WARP_FORWARD: forward });
        try {
          await startScene(rpc);
          await rpc.commands([{ type: 'set_output_stage', masterWarp: {
            enabled: true, mode: 'mesh', corners: null, meshGrid: nativeWarpMeshGrid(pushedMesh(bezier)),
          } }]);
          await rpc.send('set_slice_outputs', { slices: [screen('left'), screen('right', { cropX: 0.5 })] });
          await sleep(300);
          results.push([await exportOf(rpc, 'left'), await exportOf(rpc, 'right')]);
        } finally {
          await rpc.close();
        }
      }
      for (const side of [0, 1]) {
        const stats = summary(differences(results[0][side], results[1][side]));
        expect(stats.mean, `bezier=${bezier} side ${side} mean`).toBeLessThan(1.5);
        // Only along the warped edge (a hard edge against a soft one) may a
        // pixel differ by more.
        expect(stats.p99, `bezier=${bezier} side ${side} p99`).toBeLessThanOrEqual(12);
      }
    }
  }, 120000);

  it('keeps answering and drawing when full-detail Screens are too heavy for the GPU', async () => {
    const rpc = core();
    try {
      // A 3840x1080 master split across two 4K Screens in full detail, each
      // re-compositing full-canvas read-back layers at 4K: about three
      // times the GPU work of the master alone.
      await rpc.send('start', { config: { backend: platform.rendererBackend, width: 3840, height: 1080, source_frame_size: SOURCE, target_fps: 60 } });
      const layers: Command[] = [{ type: 'upload_source_frame', source_id: 'picture', width: SOURCE, height: SOURCE, seq: 1, rgba_b64: smoothSource() }];
      for (let i = 0; i < LAYERS; i++) {
        layers.push(
          { type: 'upsert_layer', layer_id: `layer-${i}`, opacity: 0.9, blend_mode: i % 2 ? 'overlay' : 'difference', corners: FULL },
          { type: 'bind_media_source', layer_id: `layer-${i}`, source_id: 'picture', uri: 'test://picture', source_type: 'image' },
        );
      }
      await rpc.commands(layers);
      const tv = (id: string, cropX: number) => ({ ...screen(id, { cropX, cropW: 0.5 }), width: 3840, height: 2160, fullDetail: true });
      await rpc.send('set_slice_outputs', { slices: [tv('tv-1', 0), tv('tv-2', 0.5)] });
      const started = Date.now();
      let worstStatusMs = 0;
      let firstCompleted = -1;
      let last: any = null;
      while (Date.now() - started < 8000) {
        const asked = Date.now();
        last = await rpc.send('status', {}, 5000);
        worstStatusMs = Math.max(worstStatusMs, Date.now() - asked);
        // An ordinary command must not wait behind the GPU either.
        await rpc.send('get_slice_output_state', {}, 5000);
        if (firstCompleted < 0) firstCompleted = last.gpu_frames_completed;
        await sleep(100);
      }
      const completed = last.gpu_frames_completed - firstCompleted;
      const report = last.screen_outputs;
      console.log(`[screen-overload] ${completed} frames in 8 s, whole-frame GPU ${report.frame_gpu_ms} ms, `
        + `full detail ${report.full_detail_allowed ? 'allowed' : 'held'} (${report.full_detail_holds} holds), `
        + `screens ${JSON.stringify(report.screens.map((s: any) => [s.id, s.mode, s.fps, s.dropped_frames]))}, worst status ${worstStatusMs} ms`);
      expect(worstStatusMs).toBeLessThan(1500);
      // Frames keep coming: at least 5 fps over the window on a GPU. Software
      // Vulkan draws two full-detail 4K Screens at well under 1 fps, so there
      // it only has to keep drawing.
      expect(completed).toBeGreaterThan(process.env.GA_TEST_SOFTWARE_VULKAN === '1' ? 0 : 40);
      if (report.full_detail_holds > 0) {
        // Held to the shared master: light Screens, a frame rate back near
        // the target, and the Screens say so.
        expect(report.screens.every((s: any) => s.mode === 'shared' && s.detail_held)).toBe(true);
      }
    } finally {
      await rpc.close();
    }
  }, 60000);
});
