/**
 * Lines patterns on the native core: Justin's five poles, outside in. Each
 * line lights only the stretch its move gives it, in its direction, in the
 * move's own look.
 */
import { spawn } from 'node:child_process';
import { describe, expect, it } from 'vitest';
// @ts-expect-error The Electron side is plain ESM JavaScript.
import { encodeCoreRequest } from '../../../electron/core-ipc-frames.js';
import { gpuTestPlatform, rpcDeadlineScale } from './nativeHardwareTestPlatform';
import {
  createDefaultLinesContent,
  createDefaultPointClickLine,
  createLineElement,
  type LineElement,
  type LinesContent,
} from '../lines/types';
import { LINES_NATIVE_SHADER_ID, LINES_NATIVE_WGSL, buildLinesNativeComputeGraph } from './linesNative';
import { createLinePattern, createPatternMove, createPatternStage } from '../patterns/patternModel';
import { patternLineStates } from '../patterns/patternEval';

const PROBE_SHADER_ID = 'lines-patterns-test/probe';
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

function poles(): LineElement[] {
  return Array.from({ length: 5 }, (_, i) => {
    const x = (i + 0.5) / 5;
    const element = createLineElement(createDefaultPointClickLine([{ x, y: 0.1 }, { x, y: 0.9 }]));
    element.id = `p${i + 1}`;
    element.zIndex = i;
    element.blendMode = 'normal';
    element.stroke = { type: 'solid', color: [1, 1, 1, 1], width: 6, cap: 'butt', join: 'round' };
    return element;
  });
}

/** 1 + 5 forward, then 2 + 4 reversed (in red), then 3 traced. A bar each, even speed. */
function outsideIn() {
  const p = createLinePattern('Outside-in');
  const s2 = createPatternStage();
  const s3 = createPatternStage();
  p.stages.push(s2, s3);
  const at = (stageId: string) => ({ mode: 'stage' as const, stageId, delay: 0 });
  const L = (id: string) => ({ kind: 'line' as const, id });
  const red = { type: 'solid' as const, color: [1, 0, 0, 1] as [number, number, number, number], width: 6, cap: 'butt' as const, join: 'round' as const };
  p.moves = [
    createPatternMove(L('p1'), at(p.stages[0].id), { easing: 'linear', feather: 0 }),
    createPatternMove(L('p5'), at(p.stages[0].id), { easing: 'linear', feather: 0 }),
    createPatternMove(L('p2'), at(s2.id), { reverse: true, easing: 'linear', feather: 0, look: red }),
    createPatternMove(L('p4'), at(s2.id), { reverse: true, easing: 'linear', feather: 0, look: red }),
    createPatternMove(L('p3'), at(s3.id), { action: 'trace', segment: 0.2, easing: 'linear', feather: 0 }),
  ];
  return p;
}

describe('Lines patterns on the native core', () => {
  const itIfCore = gpuTestPlatform.runnable ? it : it.skip;

  itIfCore('plays the five poles outside in: stretches, directions and looks', async () => {
    const rpc = createRpc();
    let frame = 0;
    try {
      await rpc.send('start', { config: { backend: gpuTestPlatform.rendererBackend, width: W, height: H, target_fps: 30 } }, 12000);
      await rpc.send('submit_commands', {
        commands: [
          { type: 'precompile_shader', shader_id: LINES_NATIVE_SHADER_ID, stage: 'render', entry: 'fs_lines', source: LINES_NATIVE_WGSL },
          { type: 'precompile_shader', shader_id: PROBE_SHADER_ID, stage: 'compute', entry: 'cs_probe', source: PROBE_WGSL },
        ],
      }, 15000);
      const elements = poles();
      const content: LinesContent = { ...createDefaultLinesContent(), elements };
      const pattern = outsideIn();
      const render = async (beat: number): Promise<Uint8Array> => {
        frame += 1;
        const sourceId = 'lines-patterns-test';
        const patternStates = patternLineStates(pattern, elements, beat);
        const graph = buildLinesNativeComputeGraph({ sourceId, content, width: W, height: H, time: 1, frameDelta: 1 / 30, frameIndex: frame, patternStates });
        await rpc.send('compute_graph', graph.config as Record<string, unknown>, 15000);
        const pixels = W * H;
        const out = 'lines-patterns-test:probe';
        const result = await rpc.send('compute_graph', {
          buffers: [
            { id: out, kind: 'storage', byte_length: pixels * 4 },
            { id: `${out}:u`, kind: 'uniform', byte_length: 16, initial_u32: [W, H, pixels, 0] },
          ],
          passes: [{
            name: 'lines-patterns-probe', shader_id: PROBE_SHADER_ID, entry: 'cs_probe',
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
      // How much of pole i is lit, in ten bands from one end to the other (rows of the readback).
      const bands = (px: Uint8Array, i: number) => {
        const x = Math.round(((i + 0.5) / 5) * W);
        return Array.from({ length: 10 }, (_, b) => {
          const y0 = Math.round(H * (0.1 + 0.08 * b)) + 1;
          const y1 = Math.round(H * (0.1 + 0.08 * (b + 1))) - 1;
          let best = 0;
          for (let y = y0; y < y1; y++) for (let dx = -2; dx <= 2; dx++) best = Math.max(best, px[(y * W + x + dx) * 4 + 3]);
          return best > 128 ? 1 : 0;
        });
      };
      const red = (px: Uint8Array, i: number) => {
        const x = Math.round(((i + 0.5) / 5) * W);
        let r = 0; let g = 0;
        for (let y = 0; y < H; y++) { const k = (y * W + x) * 4; if (px[k + 3] > 128) { r = Math.max(r, px[k]); g = Math.max(g, px[k + 1]); } }
        return r > 200 && g < 60;
      };
      const lit = (bs: number[]) => bs.reduce((a, b) => a + b, 0);

      // Beat 2: poles 1 and 5 half drawn, from the same end; 2, 3, 4 dark.
      const a = await render(2);
      const p1 = bands(a, 0);
      expect(lit(p1), `pole 1 ${p1.join('')}`).toBeGreaterThanOrEqual(4);
      expect(lit(p1)).toBeLessThanOrEqual(6);
      expect(bands(a, 4)).toEqual(p1);
      expect(lit(bands(a, 1)) + lit(bands(a, 2)) + lit(bands(a, 3))).toBe(0);

      // Beat 6: 1 and 5 fully lit; 2 and 4 half drawn from the other end, in red; 3 dark.
      const b = await render(6);
      expect(lit(bands(b, 0))).toBe(10);
      const p2 = bands(b, 1);
      expect(lit(p2), `pole 2 ${p2.join('')}`).toBeGreaterThanOrEqual(4);
      expect(lit(p2)).toBeLessThanOrEqual(6);
      // Opposite end to pole 1's draw.
      expect(p2[0] === p1[0]).toBe(false);
      expect(red(b, 1) && red(b, 3)).toBe(true);
      expect(red(b, 0)).toBe(false);
      expect(lit(bands(b, 2))).toBe(0);

      // Beat 10: pole 3 traced, a short lit piece in the middle, not the ends.
      const c = await render(10);
      const p3 = bands(c, 2);
      expect(lit(p3), `pole 3 ${p3.join('')}`).toBeGreaterThanOrEqual(1);
      expect(lit(p3)).toBeLessThanOrEqual(4);
      expect(p3[0] + p3[9]).toBe(0);
    } finally {
      await rpc.close();
    }
  }, 120000);
});
