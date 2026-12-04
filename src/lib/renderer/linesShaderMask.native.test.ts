/**
 * Lines Shader Mask on the native core: the lines become windows onto
 * another layer's picture, upright, keeping their own shape.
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
import { LINES_MAX_ELEMENTS, LINES_NATIVE_SHADER_ID, LINES_NATIVE_WGSL, LINES_TRAIL_SHADER_ID, LINES_TRAIL_WGSL, buildLinesNativeComputeGraph, linesShaderMaskLayerId } from './linesNative';

const PROBE_SHADER_ID = 'lines-mask-test/probe';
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

const FULLSCREEN_CORNERS = {
  topLeft: { x: 0, y: 1 },
  topRight: { x: 1, y: 1 },
  bottomRight: { x: 1, y: 0 },
  bottomLeft: { x: 0, y: 0 },
};

function hline(id: string, y: number): LineElement {
  const element = createLineElement(createDefaultPointClickLine([{ x: 0.05, y }, { x: 0.95, y }]));
  element.id = id;
  element.blendMode = 'normal';
  element.stroke = { type: 'solid', color: [1, 1, 1, 1], width: 12, cap: 'round', join: 'round' };
  return element;
}

describe('Lines Shader Mask', () => {
  it('finds the layer whose source the panel picked', () => {
    const lines = { id: 'l', linesContent: { sharedShaderMode: true, sharedShaderSourceId: 'clip.mp4' } };
    const layers = [lines as any, { id: 'a', source: { src: 'other.mp4' } }, { id: 'b', source: { src: 'clip.mp4' } }];
    expect(linesShaderMaskLayerId(lines, layers)).toBe('b');
    expect(linesShaderMaskLayerId({ ...lines, linesContent: { ...lines.linesContent, sharedShaderMode: false } }, layers)).toBeNull();
    expect(linesShaderMaskLayerId({ ...lines, linesContent: { sharedShaderMode: true, sharedShaderSourceId: 'gone' } }, layers)).toBeNull();
    expect(linesShaderMaskLayerId(lines, [{ id: 'l', source: { src: 'clip.mp4' } }])).toBeNull();
  });

  const itIfCore = gpuTestPlatform.runnable ? it : it.skip;

  itIfCore('shows the masked layer through the lines, upright', async () => {
    const rpc = createRpc();
    let frame = 0;
    try {
      await rpc.send('start', { config: { backend: gpuTestPlatform.rendererBackend, width: W, height: H, target_fps: 30 } }, 12000);
      const maskLayer = 'mask-source';
      await rpc.send('submit_commands', {
        commands: [
          { type: 'precompile_shader', shader_id: LINES_NATIVE_SHADER_ID, stage: 'render', entry: 'fs_lines', source: LINES_NATIVE_WGSL },
          { type: 'precompile_shader', shader_id: PROBE_SHADER_ID, stage: 'compute', entry: 'cs_probe', source: PROBE_WGSL },
          // Red in the top half of the picture, blue in the bottom half.
          { type: 'precompile_shader', shader_id: 'lines-mask-test/split', stage: 'pixel', entry: 'main',
            source: '/*{"ISFVSN":"2","INPUTS":[]}*/ void main() { vec2 uv = isf_FragNormCoord; gl_FragColor = uv.y > 0.5 ? vec4(1.0, 0.0, 0.0, 1.0) : vec4(0.0, 0.0, 1.0, 1.0); }' },
          { type: 'upsert_layer', layer_id: maskLayer, z_index: 0, blend_mode: 'normal', opacity: 1, corners: FULLSCREEN_CORNERS },
          { type: 'set_layer_visibility', layer_id: maskLayer, visible: true },
          { type: 'bind_isf_shader', layer_id: maskLayer, shader_id: 'lines-mask-test/split' },
          { type: 'render_isf_to_layer', layer_id: maskLayer },
        ],
      }, 15000);
      await rpc.send('submit_commands', { commands: [{ type: 'render_isf_to_layer', layer_id: maskLayer }, { type: 'present' }] }, 15000);

      const render = async (content: LinesContent, maskLayerId: string | null): Promise<Uint8Array> => {
        frame += 1;
        const sourceId = 'lines-mask-test';
        const graph = buildLinesNativeComputeGraph({ sourceId, content, width: W, height: H, time: 1, frameDelta: 1 / 30, frameIndex: frame, maskLayerId });
        await rpc.send('compute_graph', graph.config as Record<string, unknown>, 15000);
        const pixels = W * H;
        const out = 'lines-mask-test:probe';
        const result = await rpc.send('compute_graph', {
          buffers: [
            { id: out, kind: 'storage', byte_length: pixels * 4 },
            { id: `${out}:u`, kind: 'uniform', byte_length: 16, initial_u32: [W, H, pixels, 0] },
          ],
          passes: [{
            name: 'lines-mask-probe', shader_id: PROBE_SHADER_ID, entry: 'cs_probe',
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
      const at = (px: Uint8Array, xn: number, yn: number) => {
        const i = (Math.floor(yn * H) * W + Math.floor(xn * W)) * 4;
        return [px[i], px[i + 1], px[i + 2], px[i + 3]];
      };
      const content = (mask: boolean): LinesContent => ({
        ...createDefaultLinesContent(),
        elements: [hline('top', 0.25), hline('bottom', 0.75)],
        sharedShaderMode: mask,
        sharedShaderSourceId: 'x',
      });

      // Off: plain white lines.
      const plain = await render(content(false), maskLayer);
      expect(at(plain, 0.5, 0.25)).toEqual([255, 255, 255, 255]);

      // On: the top line shows the top of the picture (red), the bottom line blue.
      const masked = await render(content(true), maskLayer);
      const top = at(masked, 0.5, 0.25);
      const bottom = at(masked, 0.5, 0.75);
      expect(top[0], `top ${top}`).toBeGreaterThan(200);
      expect(top[2], `top ${top}`).toBeLessThan(40);
      expect(bottom[2], `bottom ${bottom}`).toBeGreaterThan(200);
      expect(bottom[0], `bottom ${bottom}`).toBeLessThan(40);
      // Between the lines nothing shows.
      expect(at(masked, 0.5, 0.5)[3]).toBeLessThan(10);

      // A mask layer that is not there draws nothing rather than failing.
      const missing = await render(content(true), 'no-such-layer');
      expect(at(missing, 0.5, 0.25)[3]).toBeLessThan(10);

      // Shader on line, Stretch: the picture lies along a vertical line, so
      // its top/bottom split runs across the line's width (one side red, the
      // other blue) the same at every height, where Window shows red above
      // and blue below.
      const vline = hline('v', 0.5);
      vline.shape = createDefaultPointClickLine([{ x: 0.5, y: 0.05 }, { x: 0.5, y: 0.95 }]);
      const along = (mapping: LinesContent['shaderMapping']): LinesContent => ({
        ...createDefaultLinesContent(), elements: [vline], sharedShaderMode: true, sharedShaderSourceId: 'x', shaderMapping: mapping,
      });
      const dx = 3 / W;
      const win = await render(along('window'), maskLayer);
      const wl = at(win, 0.5 - dx, 0.25), wr = at(win, 0.5 + dx, 0.25), wb = at(win, 0.5 - dx, 0.75);
      expect(wl[0] > 200 && wr[0] > 200, `window top ${wl} ${wr}`).toBe(true);
      expect(wb[2], `window bottom ${wb}`).toBeGreaterThan(200);
      const st = await render(along('stretch'), maskLayer);
      const sides = [at(st, 0.5 - dx, 0.25), at(st, 0.5 + dx, 0.25), at(st, 0.5 - dx, 0.75), at(st, 0.5 + dx, 0.75)];
      const red = (c: number[]) => c[0] > 200 && c[2] < 40;
      const blue = (c: number[]) => c[2] > 200 && c[0] < 40;
      // Left and right differ, and each side keeps its colour along the line.
      expect(red(sides[0]) !== red(sides[1]), `stretch sides ${JSON.stringify(sides)}`).toBe(true);
      expect(red(sides[0]) === red(sides[2]) && blue(sides[1]) === blue(sides[3]), `stretch along ${JSON.stringify(sides)}`).toBe(true);
      // Mask only: no glow outside the line's solid width.
      const glowLine = hline('g', 0.5);
      glowLine.stroke = { type: 'glow', color: [1, 1, 1, 1], width: 8, glowSize: 30, glowIntensity: 1, pulseSpeed: 0 } as LineElement['stroke'];
      const glowContent = (combine: LinesContent['shaderCombine']): LinesContent => ({
        ...createDefaultLinesContent(), elements: [glowLine], sharedShaderMode: true, sharedShaderSourceId: 'x', shaderMapping: 'stretch', shaderCombine: combine,
      });
      const off = 14 / H;
      const withGlow = await render(glowContent('replace'), maskLayer);
      const maskOnly = await render(glowContent('mask'), maskLayer);
      expect(at(withGlow, 0.5, 0.5 + off)[3], 'glow reaches past the line').toBeGreaterThan(10);
      expect(at(maskOnly, 0.5, 0.5 + off)[3], 'mask only stops at the line').toBeLessThan(5);
    } finally {
      await rpc.close();
    }
  }, 60000);

  itIfCore('afterglow leaves a fading trail; strobe and jitter act per line', async () => {
    const rpc = createRpc();
    let frame = 0;
    try {
      await rpc.send('start', { config: { backend: gpuTestPlatform.rendererBackend, width: W, height: H, target_fps: 30 } }, 12000);
      await rpc.send('submit_commands', { commands: [
        { type: 'precompile_shader', shader_id: LINES_NATIVE_SHADER_ID, stage: 'render', entry: 'fs_lines', source: LINES_NATIVE_WGSL },
        { type: 'precompile_shader', shader_id: LINES_TRAIL_SHADER_ID, stage: 'render', entry: 'fs_trail', source: LINES_TRAIL_WGSL },
        { type: 'precompile_shader', shader_id: PROBE_SHADER_ID, stage: 'compute', entry: 'cs_probe', source: PROBE_WGSL },
      ] }, 15000);
      const sourceId = 'lines-trail-test';
      const render = async (content: LinesContent, time = 1, beat = 0): Promise<Uint8Array> => {
        frame += 1;
        const graph = buildLinesNativeComputeGraph({ sourceId, content, width: W, height: H, time, beat, frameDelta: 1 / 60, frameIndex: frame });
        await rpc.send('compute_graph', graph.config as Record<string, unknown>, 15000);
        const pixels = W * H;
        const out = 'lines-trail-test:probe';
        const result = await rpc.send('compute_graph', {
          buffers: [{ id: out, kind: 'storage', byte_length: pixels * 4 }, { id: `${out}:u`, kind: 'uniform', byte_length: 16, initial_u32: [W, H, pixels, 0] }],
          passes: [{ name: 'lines-trail-probe', shader_id: PROBE_SHADER_ID, entry: 'cs_probe', dispatch: [Math.ceil(pixels / 64), 1, 1],
            bindings: [{ binding: 0, resource: out, kind: 'storage' }, { binding: 1, resource: `${out}:u`, kind: 'uniform' },
              { binding: 2, kind: 'source-frame-texture', source_id: sourceId }, { binding: 3, kind: 'source-frame-sampler' }] }],
          readbacks: [{ id: out, include_bytes: true }],
        }, 10000);
        return new Uint8Array(Buffer.from(result.readbacks[out].bytes_b64, 'base64'));
      };
      const at = (px: Uint8Array, xn: number, yn: number) => {
        const i = (Math.floor(yn * H) * W + Math.floor(xn * W)) * 4;
        return [px[i], px[i + 1], px[i + 2], px[i + 3]];
      };
      const content = (y: number, afterglow: number, effects?: LineElement['effects']): LinesContent => {
        const el = hline('t', y);
        if (effects) el.effects = effects;
        return { ...createDefaultLinesContent(), elements: [el], afterglow };
      };
      // Readback rows run top-down; line y runs bottom-up (row = 1 - y).
      // Trails: the line moves from y 0.25 to 0.75; its old place still glows, then fades.
      await render(content(0.25, 0.9));
      const moved = await render(content(0.75, 0.9));
      const ghost = at(moved, 0.5, 0.75)[3];
      expect(ghost, 'trail left behind').toBeGreaterThan(60);
      expect(at(moved, 0.5, 0.25)[3], 'line at its new place').toBeGreaterThan(200);
      let later = moved;
      for (let k = 0; k < 120; k++) later = await render(content(0.75, 0.9));
      expect(at(later, 0.5, 0.75)[3], 'trail fades out').toBeLessThan(ghost / 3);
      expect(at(later, 0.5, 0.25)[3], 'the line itself stays').toBeGreaterThan(200);
      // No afterglow: no trail, and the line sits where it does with trails.
      await render(content(0.25, 0));
      const clean = await render(content(0.75, 0));
      expect(at(clean, 0.5, 0.75)[3]).toBeLessThan(5);
      expect(at(clean, 0.5, 0.25)[3]).toBe(at(moved, 0.5, 0.25)[3]);

      // Strobe (rate 1, full): on in the first half second, off in the second.
      const strobe = [{ type: 'strobe' as const, amount: 1, speed: 1 }];
      expect(at(await render(content(0.5, 0, strobe), 10.25), 0.5, 0.5)[3]).toBeLessThan(5);
      expect(at(await render(content(0.5, 0, strobe), 10.75), 0.5, 0.5)[3]).toBeGreaterThan(200);
      // Glitch cuts pieces out of the line but never moves it.
      const along = (px: Uint8Array, row: number) => Array.from({ length: 60 }, (_, k) => at(px, 0.07 + 0.86 * (k / 59), row)[3]);
      const glitched = await render(content(0.5, 0, [{ type: 'jitter' as const, amount: 1, speed: 2 }]), 1.37);
      const cutCount = along(glitched, 0.5).filter((a) => a < 5).length;
      expect(cutCount, 'glitch cuts some pieces').toBeGreaterThan(0);
      expect(cutCount, 'glitch keeps most of the line').toBeLessThan(45);
      expect(Math.max(...along(glitched, 0.45), ...along(glitched, 0.55)), 'nothing off the line').toBeLessThan(5);

      // Chase: four pieces, a quarter of the line each.
      const chase = hline('c', 0.5);
      chase.drawAnimation = { ...chase.drawAnimation, enabled: true, motion: 'chase', chaseCount: 4, segment: 0.25 };
      const chased = await render({ ...createDefaultLinesContent(), elements: [chase] }, 2.1);
      const litShare = along(chased, 0.5).filter((a) => a > 128).length / 60;
      expect(litShare, `chase lit share ${litShare}`).toBeGreaterThan(0.15);
      expect(litShare, `chase lit share ${litShare}`).toBeLessThan(0.4);
      // Boomerang: one piece, about a fifth of the line.
      const boom = hline('b', 0.5);
      boom.drawAnimation = { ...boom.drawAnimation, enabled: true, motion: 'boomerang', segment: 0.2 };
      const boomed = along(await render({ ...createDefaultLinesContent(), elements: [boom] }, 2.6), 0.5).map((a) => (a > 128 ? 1 : 0));
      const runs = boomed.reduce((n: number, v, i) => n + (v && !boomed[i - 1] ? 1 : 0), 0);
      expect(runs, `boomerang pieces ${boomed.join('')}`).toBe(1);
      expect(boomed.filter(Boolean).length / 60).toBeLessThan(0.3);
      // Yoyo (ping-pong, 8 s cycle at speed 1): grows from the start, then
      // wipes off into the end, then comes back from the end.
      const yo = hline('y', 0.5);
      yo.drawAnimation = { ...yo.drawAnimation, enabled: true, motion: 'yoyo', loopMode: 'pingpong', drawSpeed: 1, easing: 'linear', headFeather: 0 };
      const yoAt = async (t: number) => along(await render({ ...createDefaultLinesContent(), elements: [yo] }, t), 0.5).map((a) => (a > 128 ? 1 : 0));
      const share = (v: number[], from: number, to: number) => v.slice(from, to).filter(Boolean).length / (to - from);
      const grow = await yoAt(1);
      expect(share(grow, 0, 20), `yoyo grows from the start ${grow.join('')}`).toBeGreaterThan(0.9);
      expect(share(grow, 40, 60), `yoyo not yet at the end ${grow.join('')}`).toBeLessThan(0.1);
      const wipe = await yoAt(3);
      expect(share(wipe, 0, 20), `yoyo wiped off the start ${wipe.join('')}`).toBeLessThan(0.1);
      expect(share(wipe, 40, 60), `yoyo still lit at the end ${wipe.join('')}`).toBeGreaterThan(0.9);
      const back = await yoAt(5);
      expect(share(back, 0, 20), `yoyo returns from the end ${back.join('')}`).toBeLessThan(0.1);
      expect(share(back, 40, 60), `yoyo returns from the end ${back.join('')}`).toBeGreaterThan(0.9);
      // Border on a closed square (edges: top, right, bottom, left).
      const sq = createLineElement({ ...createDefaultPointClickLine([{ x: 0.2, y: 0.8 }, { x: 0.8, y: 0.8 }, { x: 0.8, y: 0.2 }, { x: 0.2, y: 0.2 }]), closed: true, cornerStyle: 'sharp' });
      sq.id = 'sq';
      sq.blendMode = 'normal';
      sq.stroke = { type: 'solid', color: [1, 1, 1, 1], width: 12, cap: 'butt', join: 'miter' };
      const lit = async (mode: 'half' | 'quarter' | 'blink', beat: number) => {
        const px = await render({ ...createDefaultLinesContent(), elements: [sq], borderMode: mode, borderRate: '1/4' }, 1, beat);
        // Readback rows run top-down: top edge at row 0.2.
        return [at(px, 0.5, 0.2)[3], at(px, 0.8, 0.5)[3], at(px, 0.5, 0.8)[3], at(px, 0.2, 0.5)[3]].map((a) => (a > 128 ? 1 : 0)).join('');
      };
      expect(await lit('half', 0.5)).toBe('1010');
      expect(await lit('half', 1.5)).toBe('0101');
      expect(await lit('quarter', 0.5)).toBe('1000');
      expect(await lit('quarter', 1.5)).toBe('0100');
      expect(await lit('quarter', 3.5)).toBe('0001');
      expect(await lit('blink', 0.5)).toBe('1111');
      expect(await lit('blink', 1.5)).toBe('0000');
      const home = await yoAt(7);
      expect(share(home, 0, 20), `yoyo shrinks home ${home.join('')}`).toBeGreaterThan(0.9);
      expect(share(home, 40, 60), `yoyo shrinks home ${home.join('')}`).toBeLessThan(0.1);
    } finally {
      await rpc.close();
    }
  }, 60000);

  itIfCore('draws 1,024 lines of 64 points each, sending the tables only when they change', async () => {
    expect(LINES_MAX_ELEMENTS).toBeGreaterThanOrEqual(1024);
    const SW = 640;
    const SH = 360;
    const COLS = 32;
    const ROWS = 32;
    const rpc = createRpc();
    try {
      await rpc.send('start', { config: { backend: gpuTestPlatform.rendererBackend, width: SW, height: SH, target_fps: 30 } }, 12000);
      await rpc.send('submit_commands', { commands: [
        { type: 'precompile_shader', shader_id: LINES_NATIVE_SHADER_ID, stage: 'render', entry: 'fs_lines', source: LINES_NATIVE_WGSL },
        { type: 'precompile_shader', shader_id: PROBE_SHADER_ID, stage: 'compute', entry: 'cs_probe', source: PROBE_WGSL },
      ] }, 15000);
      // A 32 x 32 grid of short wavy lines, 64 points (63 segments) each:
      // 1,024 lines, 65,536 points. Each line's colour names its cell.
      const cellW = 1 / COLS;
      const cellH = 1 / ROWS;
      const grid = (shift = 0): LinesContent => {
        const elements: LineElement[] = [];
        for (let r = 0; r < ROWS; r++) {
          for (let c = 0; c < COLS; c++) {
            const y = 1 - (r + 0.5) * cellH;
            const points = Array.from({ length: 64 }, (_, k) => ({
              x: (c + 0.15 + 0.7 * (k / 63)) * cellW + shift,
              y: y + Math.sin(k * 0.4) * cellH * 0.08,
            }));
            const el = createLineElement(createDefaultPointClickLine(points));
            el.id = `g${r}-${c}`;
            el.blendMode = 'normal';
            el.shape = { ...el.shape, cornerStyle: 'rounded' } as LineElement['shape'];
            el.stroke = { type: 'solid', color: [(c + 0.5) / COLS, (r + 0.5) / ROWS, 1, 1], width: 4, cap: 'round', join: 'round' };
            elements.push(el);
          }
        }
        return { ...createDefaultLinesContent(), elements };
      };
      const sourceId = 'lines-scale-test';
      let frame = 0;
      let uploads: ReturnType<typeof buildLinesNativeComputeGraph>['uploads'] | null = null;
      const sent: boolean[] = [];
      const render = async (content: LinesContent, time: number): Promise<Uint8Array> => {
        frame += 1;
        const graph = buildLinesNativeComputeGraph({ sourceId, content, width: SW, height: SH, time, frameDelta: 1 / 30, frameIndex: frame, uploaded: uploads });
        uploads = graph.uploads;
        const tables = graph.config.buffers.filter((b: any) => b.kind === 'storage-read') as any[];
        sent.push(tables.some((b) => b.initial_f32));
        await rpc.send('compute_graph', graph.config as Record<string, unknown>, 30000);
        const pixels = SW * SH;
        const out = `${sourceId}:probe`;
        const result = await rpc.send('compute_graph', {
          buffers: [{ id: out, kind: 'storage', byte_length: pixels * 4 }, { id: `${out}:u`, kind: 'uniform', byte_length: 16, initial_u32: [SW, SH, pixels, 0] }],
          passes: [{ name: 'lines-scale-probe', shader_id: PROBE_SHADER_ID, entry: 'cs_probe', dispatch: [Math.ceil(pixels / 64), 1, 1],
            bindings: [{ binding: 0, resource: out, kind: 'storage' }, { binding: 1, resource: `${out}:u`, kind: 'uniform' },
              { binding: 2, kind: 'source-frame-texture', source_id: sourceId }, { binding: 3, kind: 'source-frame-sampler' }] }],
          readbacks: [{ id: out, include_bytes: true }],
        }, 30000);
        return new Uint8Array(Buffer.from(result.readbacks[out].bytes_b64, 'base64'));
      };
      // Every line shows at its cell's centre, in its own colour.
      const check = (px: Uint8Array, shift = 0) => {
        const wrong: string[] = [];
        for (let r = 0; r < ROWS; r++) {
          for (let c = 0; c < COLS; c++) {
            const x = Math.floor(((c + 0.5) * cellW + shift) * SW);
            // Readback rows run top-down; the line sits on its cell's middle row (k = 31.5 is near a sine zero).
            const yTop = (r + 0.5) * cellH * SH;
            let best = [0, 0, 0, 0];
            for (let dy = -2; dy <= 2; dy++) {
              const i = (Math.floor(yTop + dy) * SW + x) * 4;
              if (px[i + 3] > best[3]) best = [px[i], px[i + 1], px[i + 2], px[i + 3]];
            }
            const ok = best[3] > 200
              && Math.abs(best[0] - ((c + 0.5) / COLS) * 255) <= 3
              && Math.abs(best[1] - ((r + 0.5) / ROWS) * 255) <= 3
              && best[2] > 250;
            if (!ok) wrong.push(`${r},${c}:${best.join('/')}`);
          }
        }
        return wrong;
      };
      const content = grid();
      const first = await render(content, 1);
      expect(check(first), 'every line drawn in its colour').toEqual([]);
      // Unchanged: the tables are referenced, not sent, and the picture holds.
      const again = await render(content, 2);
      expect(sent).toEqual([true, false]);
      expect(Buffer.compare(Buffer.from(first), Buffer.from(again))).toBe(0);
      // Moved: the tables go again and the lines follow.
      const moved = await render(grid(0.25 * cellW), 3);
      expect(sent[2]).toBe(true);
      expect(check(moved, 0.25 * cellW), 'every line drawn after the move').toEqual([]);
    } finally {
      await rpc.close();
    }
  }, 120000);
});
