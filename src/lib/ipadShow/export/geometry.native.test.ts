import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { rpcDeadlineScale } from '../../renderer/nativeHardwareTestPlatform';
import type { Layer } from '../../types';
import { layerRenderMeshGrid } from '../../utils/meshWarp';
import { exportScreen, surfaceGeometry } from './geometry';
import { evaluate, generatedLayers, surfaceWarp } from './geometryTestKit';

/**
 * Export for iPad geometry against the real core: a grid test pattern drawn
 * through ten converted layers lands, crossing by crossing, within 1 px of
 * where the iPad surface (its own evaluate) puts it. And position / scale /
 * rotation change nothing the core draws.
 */

const nativeCoreBin = join(process.cwd(), 'native-renderer', 'target', 'release', process.platform === 'win32' ? 'ghost-render-core.exe' : 'ghost-render-core');
const hasNativeCore = existsSync(nativeCoreBin);
const itIfNativeCore = hasNativeCore ? it : it.skip;
const nativeBackend = process.platform === 'darwin' ? 'metal' : process.platform === 'win32' ? 'dx12' : 'vulkan';

type NativeRpc = { send(method: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<any>; close(): Promise<void> };

function createNativeRpc(): NativeRpc {
  const child = spawn(nativeCoreBin, [], { stdio: ['pipe', 'pipe', 'pipe'] });
  if (!child.stdin || !child.stdout) throw new Error('native render-core stdio was not initialized');
  let nextId = 1;
  let stdout = '';
  const pending = new Map<number, { timer: ReturnType<typeof setTimeout>; resolve(value: unknown): void; reject(error: Error): void }>();
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    stdout += chunk;
    let index = stdout.indexOf('\n');
    while (index >= 0) {
      const line = stdout.slice(0, index).trim();
      stdout = stdout.slice(index + 1);
      if (line) {
        try {
          const message = JSON.parse(line) as { id?: number; ok?: boolean; result?: unknown; error?: string };
          const wait = typeof message.id === 'number' ? pending.get(message.id) : null;
          if (wait) {
            clearTimeout(wait.timer);
            pending.delete(message.id as number);
            if (message.ok) wait.resolve(message.result);
            else wait.reject(new Error(message.error || 'native rpc error'));
          }
        } catch {
          // a log line from the core
        }
      }
      index = stdout.indexOf('\n');
    }
  });
  return {
    send(method, params = {}, timeoutMs = 15000) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(id); reject(new Error(`native rpc timeout: ${method}`)); }, timeoutMs);
        pending.set(id, { timer, resolve, reject });
        child.stdin!.write(`${JSON.stringify({ id, method, params })}\n`);
      });
    },
    async close() {
      for (const [, wait] of pending) clearTimeout(wait.timer);
      pending.clear();
      child.kill();
    },
  };
}

const SIZE = 512;
const SOURCE = 512;
const STEP = 64;
const HALF_LINE = 3;
const level = (k: number) => 40 + 25 * k;

/** Black with vertical lines (red, brighter to the right) and horizontal lines (green, brighter downward)
 *  every 64 px; row 0 is the top. Line k sits on content u = k / 8. */
function gridFrame(): string {
  const bytes = Buffer.alloc(SOURCE * SOURCE * 4);
  for (let y = 0; y < SOURCE; y++) for (let x = 0; x < SOURCE; x++) {
    const kx = Math.round(x / STEP), ky = Math.round(y / STEP);
    const onX = kx > 0 && kx < 8 && x >= kx * STEP - HALF_LINE && x < kx * STEP + HALF_LINE;
    const onY = ky > 0 && ky < 8 && y >= ky * STEP - HALF_LINE && y < ky * STEP + HALF_LINE;
    const i = (y * SOURCE + x) * 4;
    bytes[i] = onX ? level(kx) : 0;
    bytes[i + 1] = onY ? level(ky) : 0;
    bytes[i + 2] = 0;
    bytes[i + 3] = 255;
  }
  return bytes.toString('base64');
}

type Shot = { width: number; height: number; bytes: Buffer; red: number; green: number; blue: number };
async function snapshot(rpc: NativeRpc): Promise<Shot> {
  const frame = await rpc.send('frame_snapshot', { include_pixels: true });
  const bgra = String(frame.format).toLowerCase().startsWith('bgra');
  return { width: Number(frame.width), height: Number(frame.height), bytes: Buffer.from(frame.rgba_b64, 'base64'), red: bgra ? 2 : 0, green: 1, blue: bgra ? 0 : 2 };
}

/** The crossing near `guess` (px): centroid of the pixels lit by both lines, and its line levels. */
function crossing(shot: Shot, guess: { x: number; y: number }, radius = 7) {
  let sw = 0, sx = 0, sy = 0, maxR = 0, maxG = 0;
  const cx = Math.round(guess.x), cy = Math.round(guess.y);
  for (let y = cy - radius; y <= cy + radius; y++) for (let x = cx - radius; x <= cx + radius; x++) {
    if (x < 0 || y < 0 || x >= shot.width || y >= shot.height) continue;
    const i = (y * shot.width + x) * 4;
    const r = shot.bytes[i + shot.red], g = shot.bytes[i + shot.green];
    const w = Math.min(r, g);
    if (w < 24) continue;
    sw += w; sx += w * (x + 0.5); sy += w * (y + 0.5);
    maxR = Math.max(maxR, r); maxG = Math.max(maxG, g);
  }
  return sw > 0 ? { x: sx / sw, y: sy / sw, red: maxR, green: maxG } : null;
}

const pick = ['pin-slant', 'pin-keystone', 'pin-perspective', 'mesh-5', 'mesh-9', 'mesh-6x4-keystone', 'bezier-4', 'bezier-6-slant', 'rest-shape-5', 'mesh-16-keystone'];

function upsert(layer: Layer) {
  return {
    type: 'upsert_layer', layer_id: layer.id, opacity: 1, z_index: 0,
    corners: layer.corners,
    corner_perspective: layer.warpMode !== 'mesh' && layer.cornerPerspective === true,
    uv_transform: [0, 0, 1, 1], uv_flags: [0, 1, 0, 0],
    mesh_grid: layerRenderMeshGrid(layer),
  };
}

const litPixels = (s: Shot) => { let lit = 0; for (let i = 0; i < s.bytes.length; i += 4) lit += s.bytes[i + s.red] > 30 || s.bytes[i + s.green] > 30 ? 1 : 0; return lit; };

/** Hide the previous layer and wait for a black frame, so the next frame read is the next layer's alone. */
async function clear(rpc: NativeRpc, previous: string | null) {
  if (!previous) return;
  await rpc.send('submit_commands', { commands: [{ type: 'set_layer_visibility', layer_id: previous, visible: false }, { type: 'present' }] });
  await expect.poll(async () => litPixels(await snapshot(rpc)), { timeout: 5000 * rpcDeadlineScale, interval: 30, message: 'the frame must clear' }).toBe(0);
}

async function show(rpc: NativeRpc, layer: Layer, previous: string | null, extra: Record<string, unknown> = {}) {
  await clear(rpc, previous);
  const commands: Record<string, unknown>[] = [];
  commands.push(
    { ...upsert(layer), ...extra },
    { type: 'bind_media_source', layer_id: layer.id, source_id: 'grid-src', source_type: 'image', uri: 'memory://grid-src' },
    { type: 'set_layer_visibility', layer_id: layer.id, visible: true },
    { type: 'present' },
  );
  await rpc.send('submit_commands', { commands });
}

describe('Export for iPad geometry on the native core', () => {
  itIfNativeCore('grid crossings land within 1 px of the converted iPad surface, for ten layers', async () => {
    const rpc = createNativeRpc();
    const results: string[] = [];
    try {
      const started = await rpc.send('start', { config: { backend: nativeBackend, width: SIZE, height: SIZE, source_frame_size: SOURCE, target_fps: 30 } }, 20000);
      expect(started?.backend_ready).toBe(true);
      await rpc.send('submit_commands', { commands: [{ type: 'upload_source_frame', source_id: 'grid-src', width: SOURCE, height: SOURCE, seq: 1, rgba_b64: gridFrame() }] });
      const layers = generatedLayers().filter((l) => pick.includes(l.id)).map((l) => ({ ...l, layerShape: null } as Layer));
      expect(layers).toHaveLength(10);
      let previous: string | null = null;
      for (const layer of layers) {
        const g = surfaceGeometry(layer, exportScreen(null), { program: { width: SIZE, height: SIZE } });
        const w = surfaceWarp(g.surface);
        const cb = g.warp.contentBox ?? { x: 0, y: 0, w: 1, h: 1 };
        const at = (u: number, v: number) => {
          const p = evaluate(w, (u - cb.x) / cb.w, (v - cb.y) / cb.h);
          return { x: p.x * SIZE, y: p.y * SIZE };
        };
        await show(rpc, layer, previous);
        previous = layer.id;
        const centre = at(0.5, 0.5);
        await expect.poll(async () => crossing(await snapshot(rpc), centre)?.red ?? 0, { timeout: 5000 * rpcDeadlineScale, interval: 30, message: `${layer.id} must show` }).toBeGreaterThan(100);
        const shot = await snapshot(rpc);
        let worst = 0, count = 0;
        for (let j = 1; j < 8; j++) for (let k = 1; k < 8; k++) {
          const u = k / 8, v = j / 8;
          if (u < cb.x + 0.02 || u > cb.x + cb.w - 0.02 || v < cb.y + 0.02 || v > cb.y + cb.h - 0.02) continue;
          const want = at(u, v);
          const found = crossing(shot, want);
          expect(found, `${layer.id}: crossing ${k},${j} shows`).not.toBeNull();
          // The right lines: the picture is upright and not mirrored.
          expect(Math.abs(found!.red - level(k)), `${layer.id}: line ${k} red`).toBeLessThan(16);
          expect(Math.abs(found!.green - level(j)), `${layer.id}: line ${j} green`).toBeLessThan(16);
          const d = Math.hypot(found!.x - want.x, found!.y - want.y);
          worst = Math.max(worst, d);
          count++;
        }
        expect(count, `${layer.id}: crossings measured`).toBeGreaterThan(15);
        results.push(`${layer.id}: ${count} crossings, worst ${worst.toFixed(2)} px (export error ${(g.surface.warpError ?? 0).toFixed(2)} px at ${SIZE} px)`);
        expect(worst, `${layer.id}: worst crossing`).toBeLessThanOrEqual(1);
      }
    } finally {
      await rpc.close();
      if (results.length) console.info(`[geometry native]\n${results.join('\n')}`);
    }
  }, 120000);

  itIfNativeCore('position, scale and rotation change nothing the core draws', async () => {
    const storage = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k), clear: () => storage.clear() } });
    Object.defineProperty(globalThis, 'document', { configurable: true, value: { documentElement: { style: { setProperty: () => {} } } } });
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { addEventListener: () => {}, removeEventListener: () => {}, matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) } });
    const sync = await import('../../sync/nativeRendererSync');
    const instance = new sync.NativeRendererSync() as any;
    const base = { ...generatedLayers().find((l) => l.id === 'bezier-6-slant')!, cropRegion: { x: 0.1, y: 0.2, width: 0.6, height: 0.5 }, flipH: true, mask: { enabled: true, inverted: false, feather: 0.1, shapes: [{ closed: true, points: [{ x: 0.2, y: 0.2 }, { x: 0.8, y: 0.25 }, { x: 0.6, y: 0.8 }] }] } } as Layer;
    const moved = { ...base, position: { x: 0.3, y: -0.2 }, scale: { x: 1.7, y: 0.6 }, rotation: 33 } as Layer;
    const nativeSource = { id: 'grid-src', uri: 'memory://grid-src', sourceType: 'image', source: { id: 'grid-src', type: 'image', src: 'memory://grid-src' }, aspect: 1 };
    // Every geometry field of the layer command, built by the sync's own code.
    const fields = (layer: Layer) => {
      const uv = instance.nativeLayerUvState(layer, nativeSource, SIZE, SIZE);
      const shape = sync.nativeLayerShapeState(layer);
      const mask = sync.nativeLayerMaskState(layer);
      return {
        corners: layer.corners, corner_perspective: layer.warpMode !== 'mesh' && layer.cornerPerspective === true,
        uv_transform: uv.uvTransform, uv_flags: uv.uvFlags,
        shape: shape.shape, shape2: shape.shape2, shape_meta: shape.shapeMeta, shape_points: shape.shapePoints,
        mask_info: mask.info, mask_points: mask.points, mesh_grid: layerRenderMeshGrid(layer),
      };
    };
    expect(fields(moved)).toEqual(fields(base));
    const rpc = createNativeRpc();
    try {
      const started = await rpc.send('start', { config: { backend: nativeBackend, width: SIZE, height: SIZE, source_frame_size: SOURCE, target_fps: 30 } }, 20000);
      expect(started?.backend_ready).toBe(true);
      await rpc.send('submit_commands', { commands: [{ type: 'upload_source_frame', source_id: 'grid-src', width: SOURCE, height: SOURCE, seq: 1, rgba_b64: gridFrame() }] });
      const render = async (layer: Layer, previous: string | null) => {
        await show(rpc, layer, previous, fields(layer));
        await expect.poll(async () => litPixels(await snapshot(rpc)), { timeout: 5000 * rpcDeadlineScale, interval: 30 }).toBeGreaterThan(500);
        // Two presents more, so the frame read is the settled one.
        await rpc.send('submit_commands', { commands: [{ type: 'present' }] });
        await rpc.send('submit_commands', { commands: [{ type: 'present' }] });
        return snapshot(rpc);
      };
      const a = await render({ ...base, id: 'plain' }, null);
      const b = await render({ ...moved, id: 'moved' }, 'plain');
      let differ = 0;
      for (let i = 0; i < a.bytes.length; i++) if (Math.abs(a.bytes[i] - b.bytes[i]) > 2) differ++;
      expect(differ).toBe(0);
    } finally { await rpc.close(); }
  }, 60000);
});

beforeAll(() => {
  if (!hasNativeCore) console.warn('[geometry native] no built core: skipped');
});
