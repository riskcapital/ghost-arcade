/**
 * Lines on the native core: Corner style Sharp draws mitred corners (cut off
 * at a limit on very sharp turns), Rounded draws round ones.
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

const PROBE_SHADER_ID = 'lines-corner-test/probe';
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


function line(points: Array<{ x: number; y: number }>, cornerStyle: 'sharp' | 'rounded', closed = false): LineElement {
  const element = createLineElement(createDefaultPointClickLine(points));
  element.id = 'corner';
  element.blendMode = 'normal';
  element.shape = { ...element.shape, cornerStyle, cornerRadius: 0, closed } as LineElement['shape'];
  element.stroke = { type: 'solid', color: [1, 1, 1, 1], width: 24, cap: 'round', join: 'round' };
  element.drawAnimation = { ...element.drawAnimation, enabled: false };
  return element;
}

describe('Lines corner style on the native core', () => {
  const itIfCore = gpuTestPlatform.runnable ? it : it.skip;

  itIfCore('draws sharp corners mitred (limited on hairpins) and rounded corners round', async () => {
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
      const render = async (element: LineElement): Promise<Uint8Array> => {
        frame += 1;
        const sourceId = 'lines-corner-test';
        const content: LinesContent = { ...createDefaultLinesContent(), elements: [element] };
        const graph = buildLinesNativeComputeGraph({ sourceId, content, width: W, height: H, time: 1, frameDelta: 1 / 30, frameIndex: frame });
        await rpc.send('compute_graph', graph.config as Record<string, unknown>, 15000);
        const pixels = W * H;
        const out = 'lines-corner-test:probe';
        const result = await rpc.send('compute_graph', {
          buffers: [
            { id: out, kind: 'storage', byte_length: pixels * 4 },
            { id: `${out}:u`, kind: 'uniform', byte_length: 16, initial_u32: [W, H, pixels, 0] },
          ],
          passes: [{
            name: 'lines-corner-probe', shader_id: PROBE_SHADER_ID, entry: 'cs_probe',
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
      const alpha = (px: Uint8Array, x: number, y: number) => px[(Math.round(y) * W + Math.round(x)) * 4 + 3] / 255;

      // A closed square: every corner is a right-angle join. Its outer
      // diagonal, 0.4 of the width out on both axes, is inside a mitre but
      // outside a round join. (Symmetric, so the frame's y direction doesn't matter.)
      const square = [{ x: 0.3, y: 0.3 }, { x: 0.7, y: 0.3 }, { x: 0.7, y: 0.7 }, { x: 0.3, y: 0.7 }];
      const d = 24 * 0.4;
      const outer = square.map((p) => ({
        x: p.x * W + Math.sign(p.x - 0.5) * d,
        y: p.y * H + Math.sign(p.y - 0.5) * d,
      }));
      const mid = { x: 0.5 * W, y: 0.3 * H };
      const sharp = await render(line(square, 'sharp', true));
      const round = await render(line(square, 'rounded', true));
      expect(alpha(sharp, mid.x, mid.y)).toBeGreaterThan(0.9);
      expect(alpha(round, mid.x, mid.y)).toBeGreaterThan(0.9);
      expect(outer.map((p) => alpha(sharp, p.x, p.y)), 'sharp outer corners').toEqual([1, 1, 1, 1]);
      expect(outer.map((p) => alpha(round, p.x, p.y)), 'rounded outer corners').toEqual([0, 0, 0, 0]);

      // A hairpin: the mitre reaches past the tip but is cut off at a mitre
      // limit of 4 (2 widths from the corner, as in SVG) instead of running
      // off as a long spike. Rounded stops half a width past the tip.
      const hairpin = [{ x: 0.2, y: 0.45 }, { x: 0.8, y: 0.5 }, { x: 0.2, y: 0.55 }];
      const tipX = 0.8 * W;
      const tipY = 0.5 * H;
      const sharpPin = await render(line(hairpin, 'sharp'));
      const roundPin = await render(line(hairpin, 'rounded'));
      expect(alpha(sharpPin, tipX + 40, tipY)).toBeGreaterThan(0.9);
      expect(alpha(sharpPin, tipX + 52, tipY)).toBe(0);
      expect(alpha(roundPin, tipX + 16, tipY)).toBe(0);
    } finally {
      await rpc.close();
    }
  }, 120000);
});
