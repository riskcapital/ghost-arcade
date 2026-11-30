/**
 * Light Painting particle-brush controls on the native core: Particles,
 * Show core and the glass tube each change what the stroke draws.
 */
import { spawn } from 'node:child_process';
import { describe, expect, it } from 'vitest';
// @ts-expect-error The Electron side is plain ESM JavaScript.
import { encodeCoreRequest } from '../../../electron/core-ipc-frames.js';
import { gpuTestPlatform, rpcDeadlineScale } from './nativeHardwareTestPlatform';
import { createDefaultLightPaintingBrush, createDefaultLightPaintingContent, type LightPaintingBrush, type LightPaintingContent } from '$lib/types';
import { buildLightPaintingNativeComputeGraph, buildLightPaintingNativePrecompileCommands } from './lightPaintingNative';

const PROBE_SHADER_ID = 'light-painting-brush-test/probe';
const W = 320;
const H = 180;

const PROBE_WGSL = /* wgsl */`
struct ProbeUniforms { width: u32, height: u32, pixel_count: u32, _pad0: u32 }
@group(0) @binding(0) var<storage, read_write> output_words: array<u32>;
@group(0) @binding(1) var<uniform> probe: ProbeUniforms;
@group(0) @binding(2) var source_tex: texture_2d<f32>;
@group(0) @binding(3) var source_sampler: sampler;
fn pack_channel(v: f32) -> u32 { return u32(round(clamp(v, 0.0, 1.0) * 255.0)); }
@compute @workgroup_size(64)
fn cs_probe(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= probe.pixel_count) { return; }
  let uv = (vec2<f32>(f32(i % probe.width), f32(i / probe.width)) + vec2<f32>(0.5))
    / vec2<f32>(f32(probe.width), f32(probe.height));
  let c = textureSampleLevel(source_tex, source_sampler, uv, 0.0);
  output_words[i] = pack_channel(c.r) | (pack_channel(c.g) << 8u) | (pack_channel(c.b) << 16u) | (pack_channel(c.a) << 24u);
}
`;

type Rpc = { send(method: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<any>; close(): Promise<void> };

function createRpc(): Rpc {
  const child = spawn(gpuTestPlatform.binary, [], { stdio: ['pipe', 'pipe', 'pipe'] });
  let nextId = 1;
  let stdout = '';
  let stderr = '';
  const pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> }>();
  child.stdout!.setEncoding('utf8');
  child.stdout!.on('data', (chunk: string) => {
    stdout += chunk;
    let nl = stdout.indexOf('\n');
    while (nl >= 0) {
      const line = stdout.slice(0, nl).trim();
      stdout = stdout.slice(nl + 1);
      if (line) {
        const msg = JSON.parse(line) as { id?: number; ok?: boolean; result?: unknown; error?: string };
        const wait = typeof msg.id === 'number' ? pending.get(msg.id) : undefined;
        if (wait) {
          clearTimeout(wait.timer);
          pending.delete(msg.id!);
          if (msg.ok) wait.resolve(msg.result); else wait.reject(new Error(msg.error || 'rpc failed'));
        }
      }
      nl = stdout.indexOf('\n');
    }
  });
  child.stderr!.setEncoding('utf8');
  child.stderr!.on('data', (chunk: string) => { stderr += chunk; });
  const send: Rpc['send'] = (method, params = {}, timeoutMs = 8000) => new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`native core timed out on ${method}: ${stderr.trim()}`)); }, timeoutMs * rpcDeadlineScale);
    pending.set(id, { resolve, reject, timer });
    child.stdin!.write(encodeCoreRequest({ id, method, params }).payload);
  });
  return { send, async close() { try { await send('shutdown', {}, 1000); } catch { /* gone */ } child.kill(); } };
}


describe('Light Painting particle-brush controls on the native core', () => {
  const itIfCore = gpuTestPlatform.runnable ? it : it.skip;

  itIfCore('particle count, show core and the glass tube change the stroke', async () => {
    const rpc = createRpc();
    let frame = 0;
    try {
      await rpc.send('start', { config: { backend: gpuTestPlatform.rendererBackend, width: W, height: H, target_fps: 30 } }, 12000);
      await rpc.send('submit_commands', {
        commands: [
          ...buildLightPaintingNativePrecompileCommands(),
          { type: 'precompile_shader', shader_id: PROBE_SHADER_ID, stage: 'compute', entry: 'cs_probe', source: PROBE_WGSL },
        ],
      }, 15000);

      const render = async (brush: Partial<LightPaintingBrush>): Promise<Uint8Array> => {
        frame += 1;
        const sourceId = 'light-painting-brush-test';
        const points = Array.from({ length: 24 }, (_, i) => ({ x: 0.1 + (i / 23) * 0.8, y: 0.5, pressure: 1, timestamp: i * 20 }));
        const content: LightPaintingContent = {
          ...createDefaultLightPaintingContent(),
          isPlaying: false,
          bloom: 0,
          afterglow: 0,
          strokes: [{
            id: 's', points, duration: 500, visible: true, locked: false, drawMode: 'freehand',
            brush: { ...createDefaultLightPaintingBrush(), size: 24, glow: 0, opacity: 1, color: [255, 60, 60], taper: false, ...brush },
          }],
        } as LightPaintingContent;
        const graph = buildLightPaintingNativeComputeGraph({ sourceId, content, width: W, height: H, time: 1.3, frameDelta: 1 / 30, frameIndex: frame });
        await rpc.send('compute_graph', graph.config as Record<string, unknown>, 15000);
        const pixels = W * H;
        const out = 'light-painting-brush-test:probe';
        const result = await rpc.send('compute_graph', {
          buffers: [
            { id: out, kind: 'storage', byte_length: pixels * 4 },
            { id: `${out}:u`, kind: 'uniform', byte_length: 16, initial_u32: [W, H, pixels, 0] },
          ],
          passes: [{
            name: 'light-painting-brush-probe', shader_id: PROBE_SHADER_ID, entry: 'cs_probe',
            dispatch: [Math.ceil(pixels / 64), 1, 1],
            bindings: [
              { binding: 0, resource: out, kind: 'storage' },
              { binding: 1, resource: `${out}:u`, kind: 'uniform' },
              { binding: 2, kind: 'source-frame-texture', source_id: sourceId },
              { binding: 3, kind: 'source-frame-sampler' },
            ],
          }],
          readbacks: [{ id: out, include_bytes: true }],
        }, 10000);
        return new Uint8Array(Buffer.from(result.readbacks[out].bytes_b64, 'base64'));
      };
      // Mean of one channel over a box (pixels, y down).
      const mean = (px: Uint8Array, channel: number, x0: number, x1: number, y0: number, y1: number) => {
        let sum = 0; let n = 0;
        for (let y = Math.floor(y0); y < Math.ceil(y1); y++) {
          for (let x = Math.floor(x0); x < Math.ceil(x1); x++) { sum += px[(y * W + x) * 4 + channel]; n += 1; }
        }
        return sum / Math.max(1, n) / 255;
      };
      const diff = (a: Uint8Array, b: Uint8Array) => {
        let sum = 0;
        for (let i = 0; i < a.length; i++) if (i % 4 !== 3) sum += Math.abs(a[i] - b[i]);
        return sum / (a.length / 4) / 255;
      };
      const mid = { x0: W * 0.3, x1: W * 0.7 };

      // Particles: firefly at 50 vs 4000 draws a very different field.
      const sparse = await render({ type: 'firefly', gpuParticleCount: 50 });
      const dense = await render({ type: 'firefly', gpuParticleCount: 4000 });
      expect(mean(dense, 0, mid.x0, mid.x1, H * 0.3, H * 0.7)).toBeGreaterThan(mean(sparse, 0, mid.x0, mid.x1, H * 0.3, H * 0.7) * 1.5);
      // The default count draws as before the control was wired.
      const auto = await render({ type: 'firefly' });
      const eight = await render({ type: 'firefly', gpuParticleCount: 800 });
      expect(diff(auto, eight)).toBe(0);

      // Show core: a hot line down the middle of the spiral.
      const noCore = await render({ type: 'spiral', gpuSpiralShowCore: false });
      const core = await render({ type: 'spiral', gpuSpiralShowCore: true });
      const centre = (px: Uint8Array) => mean(px, 1, mid.x0, mid.x1, H * 0.5 - 1, H * 0.5 + 1);
      expect(centre(core)).toBeGreaterThan(centre(noCore) + 0.1);

      // Glass tube: tinted walls appear around the particles, wider with the scale.
      const blue = [40, 120, 255] as [number, number, number];
      const bare = await render({ type: 'firefly', gpuGlassTube: false });
      const tube = await render({ type: 'firefly', gpuGlassTube: true, gpuGlassTubeColor: blue, gpuGlassTubeRadiusScale: 1 });
      const wide = await render({ type: 'firefly', gpuGlassTube: true, gpuGlassTubeColor: blue, gpuGlassTubeRadiusScale: 3 });
      expect(diff(bare, tube)).toBeGreaterThan(0.005);
      const band = (px: Uint8Array, y0: number, y1: number) => mean(px, 2, mid.x0, mid.x1, y0, y1);
      // Scale 3 puts the wall ~ 3 × 1.5 × 12 px from the centre; scale 1 does not reach there.
      expect(band(wide, H * 0.5 - 52, H * 0.5 - 44)).toBeGreaterThan(band(tube, H * 0.5 - 52, H * 0.5 - 44) + 0.05);
    } finally {
      await rpc.close();
    }
  }, 60000);
});
