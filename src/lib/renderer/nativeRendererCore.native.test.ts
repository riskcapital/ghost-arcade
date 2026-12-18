import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { rpcDeadlineScale } from './nativeHardwareTestPlatform';
import type { SignalFrame } from '$lib/mediapipe/signals';
import { nativeShaderSourceFromJavascript } from './nativeJsShaderSource';
import { closeNativeTestCore } from './nativeHardwareTestPlatform';
import {
  buildNativePluginGraph,
  buildNativePluginPrecompileCommands,
} from './nativePluginGraphs';

const nativeCoreBin = join(
  process.cwd(),
  'native-renderer',
  'target',
  'release',
  process.platform === 'win32' ? 'ghost-render-core.exe' : 'ghost-render-core',
);

type NativeRpc = {
  send(method: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<any>;
  close(): Promise<void>;
};

function createNativeRpc(): NativeRpc {
  const child = spawn(nativeCoreBin, [], { stdio: ['pipe', 'pipe', 'pipe'] });
  if (!child.stdin || !child.stdout || !child.stderr) {
    throw new Error('native render-core stdio was not initialized');
  }

  let nextId = 1;
  let stdout = '';
  let stderr = '';
  const pending = new Map<number, {
    method: string;
    timer: ReturnType<typeof setTimeout>;
    resolve(value: unknown): void;
    reject(error: Error): void;
  }>();

  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    stdout += chunk;
    let index = stdout.indexOf('\n');
    while (index >= 0) {
      const line = stdout.slice(0, index).trim();
      stdout = stdout.slice(index + 1);
      if (line) {
        const message = JSON.parse(line) as {
          id?: number;
          ok?: boolean;
          result?: unknown;
          error?: string;
        };
        const wait = typeof message.id === 'number' ? pending.get(message.id) : null;
        if (wait) {
          clearTimeout(wait.timer);
          pending.delete(message.id as number);
          if (message.ok) wait.resolve(message.result);
          else wait.reject(new Error(message.error || `${wait.method} failed`));
        }
      }
      index = stdout.indexOf('\n');
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk: string) => {
    stderr += chunk;
  });

  const send: NativeRpc['send'] = (method, params = {}, timeoutMs = 5000) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`native render-core timed out handling ${method}: ${stderr.trim()}`));
      }, timeoutMs * rpcDeadlineScale);
      pending.set(id, { method, timer, resolve, reject });
      child.stdin?.write(`${JSON.stringify({ id, method, params })}\n`);
    });

  return {
    send,
    async close() {
      try {
        await send('shutdown', {}, 1000);
      } catch {
        // The process may already be gone after an assertion failure.
      }
      // Wait for the exit: Windows keeps a decoded fixture locked until the
      // core is gone, and the test deletes its fixtures right after closing.
      await closeNativeTestCore(child);
    },
  };
}

function assertSnapshotPixels(label: string, snapshot: Record<string, unknown>): Uint8Array {
  expect(snapshot.includes_pixels, label).toBe(true);
  expect(String(snapshot.checksum ?? ''), label).toHaveLength(16);
  const width = Number(snapshot.width ?? 0);
  const height = Number(snapshot.height ?? 0);
  const data = typeof snapshot.rgba_b64 === 'string'
    ? Buffer.from(snapshot.rgba_b64, 'base64')
    : null;
  expect(data?.byteLength ?? 0, label).toBe(width * height * 4);
  return new Uint8Array(data ?? []);
}

function averagePixelDelta(a: Uint8Array, b: Uint8Array): number {
  const length = Math.min(a.byteLength, b.byteLength);
  if (length <= 0) return 0;
  let sum = 0;
  for (let i = 0; i < length; i += 4) {
    sum += Math.abs(a[i] - b[i]);
    sum += Math.abs(a[i + 1] - b[i + 1]);
    sum += Math.abs(a[i + 2] - b[i + 2]);
  }
  return sum / Math.max(1, Math.floor(length / 4) * 3);
}

// Arming is enqueue-only in the core (pre-roll fills on the decoder thread;
// the command loop never blocks on it). Instant-trigger latency is promised
// for ARMED clips, so tests that assert it must first wait for the session
// to report `prerolled` via status — the same signal the app uses.
async function waitForPrerolledSession(
  rpc: NativeRpc,
  sourceId: string,
  timeoutMs = 5000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const status = await rpc.send('status', {}, 5000);
    const sessions = Array.isArray(status?.native_video_sessions)
      ? status.native_video_sessions
      : [];
    const session = sessions.find(
      (entry: { source_id?: string }) => entry?.source_id === sourceId,
    );
    if (session && session.state === 'prerolled') {
      return;
    }
    if (Date.now() > deadline) {
      throw new Error(
        `native video session ${sourceId} did not pre-roll in ${timeoutMs}ms: ${JSON.stringify(sessions)}`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe('Native render-core RPC contract', () => {
  const itIfNativeCore = existsSync(nativeCoreBin) ? it : it.skip;
  const nativeBackend =
    process.platform === 'darwin' ? 'metal' : process.platform === 'win32' ? 'd3d12' : 'vulkan';
  const nativeSharedTexturePlatform =
    process.platform === 'darwin' ? 'iosurface' : process.platform === 'win32' ? 'dxgi' : null;
  const nativeSharedTextureDetail =
    process.platform === 'darwin' ? 'IOSurfaceID' : process.platform === 'win32' ? 'DXGI shared HANDLE' : '';

  itIfNativeCore('renders every enabled plugin through native graph source frames', async () => {
    const rpc = createNativeRpc();
    try {
      const started = await rpc.send('start', {
        config: { backend: nativeBackend, width: 160, height: 90, source_frame_size: 160, target_fps: 60 },
      }, 15000);
      expect(started?.backend_ready).toBe(true);

      for (const command of buildNativePluginPrecompileCommands()) {
        const precompileResult = await rpc.send('submit_commands', {
          commands: [command],
        }, 15000);
        const precompileStatus = await rpc.send('status', {}, 5000);
        expect(
          precompileStatus.last_shader_error,
          `${command.shader_id}: ${JSON.stringify(precompileResult)}`,
        ).toBeNull();
      }

      const audio = {
        active: true,
        bass: 0.7,
        mid: 0.45,
        treble: 0.3,
        energy: 0.6,
        beatPhase: 0.25,
        beatPulse: 0.9,
        amplitude: 0.5,
      };
      const handFrame: SignalFrame = {
        timestamp: 1,
        values: {},
        gestures: { 'gesture.right': '', 'gesture.left': '' },
        confidence: {},
        hands: (['Left', 'Right'] as const).map((handedness, handIndex) => ({
          handedness,
          landmarks: Array.from({ length: 21 }, (_, index) => {
            const isPinchTip = index === 4 || index === 8;
            return {
              x: isPinchTip
                ? 0.3 + handIndex * 0.42 + (index === 8 ? 0.003 : 0)
                : 0.18 + handIndex * 0.42 + (index % 5) * 0.045,
              y: isPinchTip
                ? 0.34 + (index === 8 ? 0.003 : 0)
                : 0.25 + Math.floor(index / 5) * 0.09,
              z: 0,
            };
          }),
        })),
      };
      const fixtures = [
        {
          name: 'ghostfx-drift',
          kind: 'ghostfx' as const,
          params: { ghostfxScenePreset: 'drift', ghostfxBgAlpha: 1 },
        },
        {
          name: 'ghostfx-ribbons',
          kind: 'ghostfx' as const,
          params: { ghostfxScenePreset: 'ribbons', ghostfxBgAlpha: 1, ghostfxRibbonBlend: 'lighten' },
        },
        {
          name: 'ghostfx-liquid',
          kind: 'ghostfx' as const,
          params: { ghostfxScenePreset: 'liquid', ghostfxBgAlpha: 1 },
        },
        ...(['trails', 'aurora', 'bursts', 'skeleton', 'panel'] as const).map((mode) => ({
          name: `handfx-${mode}`,
          kind: 'handfx' as const,
          params: { handfxMode: mode, handfxBgAlpha: 0.15, handfxCameraOn: true },
          handFrame,
        })),
      ];

      for (let index = 0; index < fixtures.length; index += 1) {
        const fixture = fixtures[index];
        const layerId = `native-plugin-${fixture.name}`;
        const sourceId = `plugin:${layerId}:${fixture.kind}`;
        const graph = buildNativePluginGraph({
          kind: fixture.kind,
          sourceId,
          params: fixture.params,
          width: 160,
          height: 90,
          time: 1,
          frameDelta: 1 / 60,
          frameIndex: 60 + index,
          audio,
          handFrame: 'handFrame' in fixture ? fixture.handFrame : null,
          reset: true,
        });
        await rpc.send('submit_commands', {
          commands: [
            {
              type: 'upsert_layer',
              layer_id: layerId,
              z_index: index,
              opacity: 1,
              blend_mode: 'normal',
              corners: {
                topLeft: { x: 0, y: 0 },
                topRight: { x: 1, y: 0 },
                bottomRight: { x: 1, y: 1 },
                bottomLeft: { x: 0, y: 1 },
              },
            },
            { type: 'set_layer_visibility', layer_id: layerId, visible: true },
            {
              type: 'bind_media_source',
              layer_id: layerId,
              source_id: sourceId,
              uri: `native-graph://${fixture.kind}/${layerId}`,
              source_type: `gpu:${fixture.kind}`,
            },
            {
              type: 'set_native_graph_layer',
              layer_id: layerId,
              kind: fixture.kind,
              instrument_source_id: sourceId,
              composite_source_id: sourceId,
              input_source_id: null,
              effect_graph: graph.config,
              params: fixture.params,
            },
          ],
        }, 20000);
        await new Promise((resolve) => setTimeout(resolve, 120));
        // Cold pipelines compile off the presentation thread. Wait for the
        // fixture's first frame rather than assuming compilation fits 120 ms.
        const readyDeadline = Date.now() + 2000;
        let snapshot = await rpc.send('frame_snapshot', { include_pixels: index === 0 }, 10000);
        while (snapshot.dark_frame && Date.now() < readyDeadline) {
          await new Promise(resolve => setTimeout(resolve, 40));
          snapshot = await rpc.send('frame_snapshot', { include_pixels: index === 0 }, 10000);
        }
        expect(snapshot.nonzero_pixels, fixture.name).toBeGreaterThan(0);
        expect(snapshot.dark_frame, fixture.name).toBe(false);
        if (index === 0) {
          const firstPixels = assertSnapshotPixels(`${fixture.name} first frame`, snapshot);
          await new Promise((resolve) => setTimeout(resolve, 100));
          const nextSnapshot = await rpc.send('frame_snapshot', { include_pixels: true }, 10000);
          const nextPixels = assertSnapshotPixels(`${fixture.name} next frame`, nextSnapshot);
          expect(averagePixelDelta(firstPixels, nextPixels), `${fixture.name} must advance without graph resubmission`).toBeGreaterThan(0.05);
        }
        await rpc.send('submit_commands', {
          commands: [{ type: 'set_layer_visibility', layer_id: layerId, visible: false }],
        });
      }

      const status = await rpc.send('status', {}, 5000);
      expect(status.last_shader_error).toBeNull();
    } finally {
      await rpc.close();
    }
  }, 60000);

  // A Mask Layer clips only the layers below it in the stack. It used to be
  // applied to the whole finished composite, clipping layers above it too.
  itIfNativeCore('clips only the layers below a mask layer', async () => {
    const rpc = createNativeRpc();
    const leftHalf = {
      topLeft: { x: 0, y: 0 },
      topRight: { x: 0.5, y: 0 },
      bottomRight: { x: 0.5, y: 1 },
      bottomLeft: { x: 0, y: 1 },
    };
    const fullFrame = {
      topLeft: { x: 0, y: 0 },
      topRight: { x: 1, y: 0 },
      bottomRight: { x: 1, y: 1 },
      bottomLeft: { x: 0, y: 1 },
    };
    try {
      await rpc.send('start', {
        config: { backend: nativeBackend, width: 128, height: 72, target_fps: 30 },
      }, 15000);
      // Higher z composites first, so z 2 is the bottom of the stack.
      await rpc.send('submit_commands', {
        commands: [
          { type: 'upsert_layer', layer_id: 'mask-order-bottom', z_index: 2, opacity: 1, blend_mode: 'normal', corners: fullFrame },
          { type: 'set_layer_visibility', layer_id: 'mask-order-bottom', visible: true },
          { type: 'set_layer_color', layer_id: 'mask-order-bottom', rgba: [0, 1, 0, 1] },
          {
            type: 'upsert_layer',
            layer_id: 'mask-order-mask',
            z_index: 1,
            opacity: 1,
            blend_mode: 'hierarchy-mask',
            corners: fullFrame,
            // The right half of the frame: [x, y, next point, shape].
            mask_info: [1, 0, 0, 4],
            mask_points: [[0.5, 0, 1, 0], [1, 0, 2, 0], [1, 1, 3, 0], [0.5, 1, 0, 0]],
          },
          { type: 'set_layer_visibility', layer_id: 'mask-order-mask', visible: true },
          { type: 'upsert_layer', layer_id: 'mask-order-top', z_index: 0, opacity: 1, blend_mode: 'normal', corners: leftHalf },
          { type: 'set_layer_visibility', layer_id: 'mask-order-top', visible: true },
          { type: 'set_layer_color', layer_id: 'mask-order-top', rgba: [0, 0, 1, 1] },
          { type: 'present' },
        ],
      }, 10000);

      const deadline = Date.now() + 3000;
      let snapshot = await rpc.send('frame_snapshot', { include_pixels: true }, 10000);
      while (snapshot.dark_frame && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 40));
        snapshot = await rpc.send('frame_snapshot', { include_pixels: true }, 10000);
      }
      const pixels = assertSnapshotPixels('mask order', snapshot);
      const width = Number(snapshot.width);
      const height = Number(snapshot.height);
      const bgra = String(snapshot.format ?? '').toLowerCase().includes('bgra');
      const channel = (xRatio: number, yRatio: number, name: 'blue' | 'green') => {
        const x = Math.round((width - 1) * xRatio);
        const y = Math.round((height - 1) * yRatio);
        const offset = (y * width + x) * 4;
        const index = name === 'green' ? 1 : bgra ? 0 : 2;
        return pixels[offset + index];
      };

      // Left half: the top layer sits above the mask and keeps its blue, while
      // the green layer below is clipped away outside the mask.
      expect(channel(0.25, 0.5, 'blue'), 'layer above the mask is not clipped').toBeGreaterThan(80);
      expect(channel(0.25, 0.5, 'green'), 'layer below is clipped outside the mask').toBeLessThan(20);
      // Right half: inside the mask the green layer below shows.
      expect(channel(0.75, 0.5, 'green'), 'layer below shows inside the mask').toBeGreaterThan(80);
      expect(channel(0.75, 0.5, 'blue'), 'top layer does not reach the right half').toBeLessThan(20);
    } finally {
      await rpc.close();
    }
  }, 45000);

  itIfNativeCore('advances bound ISF shaders on the core clock while Electron is idle', async () => {
    const rpc = createNativeRpc();
    try {
      const started = await rpc.send('start', {
        config: { backend: nativeBackend, width: 128, height: 72, target_fps: 30 },
      }, 15000);
      expect(started?.backend_ready).toBe(true);
      const shaderId = 'native-idle-isf';
      const layerId = 'native-idle-isf-layer';
      await rpc.send('submit_commands', {
        commands: [
          {
            type: 'precompile_shader',
            shader_id: shaderId,
            stage: 'pixel',
            entry: 'main',
            source: `/*{"ISFVSN":"2","INPUTS":[]}*/
void main() {
  float pulse = 0.5 + 0.5 * sin(TIME * 5.0);
  gl_FragColor = vec4(pulse, isf_FragNormCoord.x, isf_FragNormCoord.y, 1.0);
}`,
          },
          {
            type: 'upsert_layer',
            layer_id: layerId,
            z_index: 0,
            opacity: 1,
            blend_mode: 'normal',
            corners: {
              topLeft: { x: 0, y: 0 },
              topRight: { x: 1, y: 0 },
              bottomRight: { x: 1, y: 1 },
              bottomLeft: { x: 0, y: 1 },
            },
          },
          { type: 'set_layer_visibility', layer_id: layerId, visible: true },
          { type: 'bind_isf_shader', layer_id: layerId, shader_id: shaderId },
          {
            type: 'update_isf_uniforms',
            shader_id: shaderId,
            time: 0,
            time_delta: 1 / 30,
            frame_index: 0,
            render_width: 128,
            render_height: 72,
            float_inputs: {},
            point_inputs: {},
            color_inputs: {},
          },
          { type: 'render_isf_to_layer', layer_id: layerId },
        ],
      }, 10000);
      await new Promise((resolve) => setTimeout(resolve, 90));
      const first = await rpc.send('frame_snapshot', { include_pixels: false }, 8000);
      await new Promise((resolve) => setTimeout(resolve, 180));
      const second = await rpc.send('frame_snapshot', { include_pixels: false }, 8000);
      expect(first.nonzero_pixels).toBeGreaterThan(0);
      expect(second.nonzero_pixels).toBeGreaterThan(0);
      expect(second.checksum).not.toBe(first.checksum);
    } finally {
      await rpc.close();
    }
  }, 25000);

  itIfNativeCore('sends a preset thumbnail as a small scaled JPEG, not the whole frame', async () => {
    const rpc = createNativeRpc();
    try {
      const started = await rpc.send('start', {
        config: { backend: nativeBackend, width: 1920, height: 1080, target_fps: 30 },
      }, 15000);
      expect(started?.backend_ready).toBe(true);
      const full = await rpc.send('frame_snapshot', { include_pixels: true }, 10000);
      const thumb = await rpc.send('frame_snapshot', { include_pixels: true, max_dim: 240, encoding: 'jpeg', quality: 85 }, 10000);
      expect(thumb.encoding).toBe('jpeg');
      expect([thumb.width, thumb.height]).toEqual([240, 135]);
      expect(thumb.rgba_b64).toBeUndefined();
      const jpegLength = String(thumb.jpeg_b64 ?? '').length;
      const fullLength = String(full.rgba_b64 ?? '').length;
      console.log(`[thumbnail] full frame ${fullLength} b64 chars, thumbnail ${jpegLength}`);
      expect(jpegLength).toBeGreaterThan(0);
      expect(jpegLength * 100).toBeLessThan(fullLength);
    } finally {
      await rpc.close();
    }
  }, 25000);

  itIfNativeCore('keeps every shader layer on its own frame through repeated content swaps', async () => {
    // Each shader (and each edit of one) renders under its own source id.
    // Those ids were never counted as in use or released, so once clip
    // switches filled the slot pool the next swap took over another layer's
    // slot and both layers showed the same shader.
    const rpc = createNativeRpc();
    try {
      const started = await rpc.send('start', {
        config: { backend: nativeBackend, width: 128, height: 72, target_fps: 30 },
      }, 15000);
      expect(started?.backend_ready).toBe(true);
      const halfCorners = (x0: number, x1: number) => ({
        topLeft: { x: x0, y: 0 },
        topRight: { x: x1, y: 0 },
        bottomRight: { x: x1, y: 1 },
        bottomLeft: { x: x0, y: 1 },
      });
      const bind = (layerId: string, shaderId: string, rgb: string) => [
        {
          type: 'precompile_shader',
          shader_id: shaderId,
          stage: 'pixel',
          entry: 'main',
          source: `/*{"ISFVSN":"2","INPUTS":[]}*/
void main() { gl_FragColor = vec4(${rgb}, 1.0); }`,
        },
        { type: 'bind_isf_shader', layer_id: layerId, shader_id: shaderId },
        {
          type: 'update_isf_uniforms',
          shader_id: shaderId,
          time: 0,
          time_delta: 1 / 30,
          frame_index: 0,
          render_width: 128,
          render_height: 72,
          float_inputs: {},
          point_inputs: {},
          color_inputs: {},
        },
        { type: 'render_isf_to_layer', layer_id: layerId },
      ];
      await rpc.send('submit_commands', {
        commands: [
          { type: 'upsert_layer', layer_id: 'swap-left', z_index: 1, opacity: 1, blend_mode: 'normal', corners: halfCorners(0, 0.5) },
          { type: 'set_layer_visibility', layer_id: 'swap-left', visible: true },
          { type: 'upsert_layer', layer_id: 'swap-right', z_index: 0, opacity: 1, blend_mode: 'normal', corners: halfCorners(0.5, 1) },
          { type: 'set_layer_visibility', layer_id: 'swap-right', visible: true },
          ...bind('swap-left', 'swap-magenta', '1.0, 0.0, 1.0'),
          ...bind('swap-right', 'swap-start', '0.0, 0.0, 0.0'),
        ],
      }, 10000);
      // More swaps than the core has source slots, on the layer rendering
      // into the higher slot: eviction always took the lowest one.
      for (let i = 0; i < 32; i += 1) {
        await rpc.send('submit_commands', {
          commands: bind('swap-right', `swap-right-${i}`, `0.0, ${(0.1 + i * 0.01).toFixed(3)}, 0.0`),
        }, 10000);
      }
      await rpc.send('submit_commands', { commands: bind('swap-right', 'swap-green', '0.0, 1.0, 0.0') }, 10000);

      // Magenta and green read the same in RGBA and BGRA byte order.
      let left: number[] = [];
      let right: number[] = [];
      for (let attempt = 0; attempt < 40; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        const snapshot = await rpc.send('frame_snapshot', { include_pixels: true }, 8000);
        const pixels = assertSnapshotPixels('shader swap snapshot', snapshot);
        const width = Number(snapshot.width);
        const row = Math.floor(Number(snapshot.height) / 2);
        const at = (fx: number) => {
          const offset = (row * width + Math.floor(width * fx)) * 4;
          return [pixels[offset], pixels[offset + 1], pixels[offset + 2]];
        };
        left = at(0.25);
        right = at(0.75);
        if (left[0] > 200 && left[1] < 60 && right[1] > 200 && right[0] < 60) break;
      }
      expect(left[0], `left ${left}`).toBeGreaterThan(200);
      expect(left[1], `left ${left}`).toBeLessThan(60);
      expect(left[2], `left ${left}`).toBeGreaterThan(200);
      expect(right[0], `right ${right}`).toBeLessThan(60);
      expect(right[1], `right ${right}`).toBeGreaterThan(200);
      expect(right[2], `right ${right}`).toBeLessThan(60);

      const snapshotLayers = await rpc.send('layers_snapshot', {}, 5000);
      const slots = (snapshotLayers?.layers ?? [])
        .filter((layer: { layer_id: string }) => layer.layer_id.startsWith('swap-'))
        .map((layer: { shader_frame_slot: number | null }) => layer.shader_frame_slot);
      expect(slots).toHaveLength(2);
      expect(new Set(slots).size).toBe(2);
    } finally {
      await rpc.close();
    }
  }, 30000);

  itIfNativeCore('renders shader-backed JavaScript media entirely in the native core', async () => {
    const htmlCode = readFileSync(join(process.cwd(), 'public', 'threejs', 'embryo', 'index.html'), 'utf8');
    const nativeSource = nativeShaderSourceFromJavascript({
      animationType: 'threejs',
      htmlCode,
      params: [
        { name: 'speed', type: 'number', default: 1, min: 0, max: 3 },
        { name: 'cameraDistance', type: 'number', default: 8, min: 4, max: 16 },
        { name: 'fov', type: 'number', default: 1.6, min: 0.6, max: 2.6 },
        { name: 'particleGlow', type: 'number', default: 1, min: 0, max: 3 },
        { name: 'lineGlow', type: 'number', default: 1, min: 0, max: 3 },
        { name: 'nucleusIntensity', type: 'number', default: 1, min: 0, max: 3 },
        { name: 'vignette', type: 'number', default: 0.35, min: 0, max: 1 },
        { name: 'electronColor', type: 'color', default: [0.4, 0.7, 1] },
      ],
    });
    expect(nativeSource).not.toBeNull();

    const rpc = createNativeRpc();
    try {
      const started = await rpc.send('start', {
        config: { backend: nativeBackend, width: 160, height: 90, target_fps: 30 },
      }, 15000);
      expect(started?.backend_ready).toBe(true);
      const shaderId = 'native-js-embryo';
      const layerId = 'native-js-embryo-layer';
      await rpc.send('submit_commands', {
        commands: [
          {
            type: 'precompile_shader',
            shader_id: shaderId,
            stage: 'pixel',
            entry: 'main',
            source: nativeSource!.shaderCode,
          },
          {
            type: 'upsert_layer',
            layer_id: layerId,
            z_index: 0,
            opacity: 1,
            blend_mode: 'normal',
            corners: {
              topLeft: { x: 0, y: 0 },
              topRight: { x: 1, y: 0 },
              bottomRight: { x: 1, y: 1 },
              bottomLeft: { x: 0, y: 1 },
            },
          },
          { type: 'set_layer_visibility', layer_id: layerId, visible: true },
          { type: 'bind_isf_shader', layer_id: layerId, shader_id: shaderId },
          {
            type: 'update_isf_uniforms',
            shader_id: shaderId,
            time: 0.5,
            time_delta: 1 / 30,
            frame_index: 15,
            render_width: 160,
            render_height: 90,
            float_inputs: {
              speed: 1,
              cameraDistance: 8,
              fov: 1.6,
              particleGlow: 1,
              lineGlow: 1,
              nucleusIntensity: 1,
              vignette: 0.35,
            },
            color_inputs: { electronColor: [0.4, 0.7, 1, 1] },
          },
          { type: 'render_isf_to_layer', layer_id: layerId },
        ],
      }, 15000);
      await new Promise((resolve) => setTimeout(resolve, 140));
      const snapshot = await rpc.send('frame_snapshot', { include_pixels: false }, 10000);
      const status = await rpc.send('status', {}, 5000);
      expect(snapshot.nonzero_pixels).toBeGreaterThan(0);
      expect(String(snapshot.checksum ?? '')).toHaveLength(16);
      expect(status.last_shader_error).toBeNull();
      expect(Number(status.native_shader_layers ?? 0)).toBe(1);
    } finally {
      await rpc.close();
    }
  }, 35000);

  itIfNativeCore('decodes still images and advances video frames on the core clock', async () => {
    const fixtureDir = mkdtempSync(join(tmpdir(), 'ghost-native-media-'));
    const imagePath = join(fixtureDir, 'still.png');
    const videoPath = join(fixtureDir, 'motion.mp4');
    execFileSync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
      '-i', 'color=c=0xFF3040:s=64x36', '-frames:v', '1', imagePath,
    ]);
    execFileSync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
      '-i', 'testsrc2=size=64x36:rate=24:duration=1',
      '-c:v', 'mpeg4', '-q:v', '2', '-pix_fmt', 'yuv420p', videoPath,
    ]);

    const rpc = createNativeRpc();
    try {
      const started = await rpc.send('start', {
        config: {
          backend: nativeBackend,
          width: 128,
          height: 72,
          source_frame_size: 128,
          target_fps: 60,
        },
      }, 15000);
      expect(started?.backend_ready).toBe(true);
      const layerId = 'native-media-layer';
      await rpc.send('submit_commands', {
        commands: [
          {
            type: 'upsert_layer',
            layer_id: layerId,
            z_index: 0,
            opacity: 1,
            blend_mode: 'normal',
            corners: {
              topLeft: { x: 0, y: 0 },
              topRight: { x: 1, y: 0 },
              bottomRight: { x: 1, y: 1 },
              bottomLeft: { x: 0, y: 1 },
            },
          },
          { type: 'set_layer_visibility', layer_id: layerId, visible: true },
          {
            type: 'bind_media_source',
            layer_id: layerId,
            source_id: 'native-still',
            uri: imagePath,
            source_type: 'image',
          },
        ],
      }, 10000);
      await new Promise((resolve) => setTimeout(resolve, 120));
      const imageSnapshot = await rpc.send('frame_snapshot', { include_pixels: false }, 10000);
      const imageStatus = await rpc.send('status', {}, 5000);
      expect(imageSnapshot.nonzero_pixels).toBeGreaterThan(0);
      expect(Number(imageStatus.native_image_decodes ?? 0)).toBeGreaterThan(0);

      await rpc.send('prefetch_media', {
        source_id: 'library:native-video',
        uri: videoPath,
        source_type: 'video',
        time_seconds: 0,
        seek_generation: 1,
        decode_width: 128,
        decode_height: 72,
        playback_rate: 1,
        loop_enabled: true,
        duration_seconds: 1,
        trim_start: 0,
        trim_end: 1,
        seq: 1,
      }, 10000);
      await waitForPrerolledSession(rpc, 'library:native-video');
      const armedVideoStatus = await rpc.send('status', {}, 5000);
      await rpc.send('submit_commands', {
        commands: [
          {
            type: 'bind_media_source',
            layer_id: layerId,
            source_id: 'native-video',
            uri: videoPath,
            source_type: 'video',
          },
          {
            type: 'set_media_source_playback',
            source_id: 'native-video',
            uri: videoPath,
            source_type: 'video',
            time_seconds: 0,
            playback_rate: 1,
            paused: false,
            loop_enabled: true,
            duration_seconds: 1,
            trim_start: 0,
            trim_end: 1,
            decode_width: 128,
            decode_height: 72,
            // A real VJ trigger advances the live source generation after the
            // library session was armed. The compatible pre-roll must still
            // be claimed instead of spawning a cold decoder.
            seek_generation: 2,
            seq: 2,
          },
        ],
      }, 10000);
      const immediateVideoStatus = await rpc.send('status', {}, 5000);
      expect(
        Number(immediateVideoStatus.native_video_trigger_last_latency_us ?? Number.MAX_SAFE_INTEGER),
        JSON.stringify(immediateVideoStatus.native_video_sessions),
      ).toBeLessThan(16_000);
      // Status uses map iteration order; identify the claimed live session
      // explicitly instead of relying on its position in the array.
      const triggeredSession = (immediateVideoStatus.native_video_sessions ?? []).find(
        (session: { source_id?: string }) => session?.source_id === 'native-video',
      );
      expect(
        Number(triggeredSession?.frames_presented ?? 0),
        JSON.stringify({
          armed: armedVideoStatus.native_video_sessions,
          triggered: immediateVideoStatus.native_video_sessions,
        }),
      ).toBeGreaterThan(0);
      await new Promise((resolve) => setTimeout(resolve, 180));
      const firstVideo = await rpc.send('frame_snapshot', { include_pixels: false }, 10000);
      await new Promise((resolve) => setTimeout(resolve, 950));
      const secondVideo = await rpc.send('frame_snapshot', { include_pixels: false }, 10000);
      const videoStatus = await rpc.send('status', {}, 5000);
      expect(firstVideo.nonzero_pixels).toBeGreaterThan(0);
      expect(secondVideo.nonzero_pixels).toBeGreaterThan(0);
      expect(secondVideo.checksum).not.toBe(firstVideo.checksum);
      expect(Number(videoStatus.native_video_frame_decodes ?? 0)).toBeGreaterThanOrEqual(5);
      expect(videoStatus.source_frame_last_upload_transport).toBe(
        Number(videoStatus.native_video_hardware_frames ?? 0) > 0 ? 'native-video-iosurface' : 'native-video-stream',
      );
      expect(Number(videoStatus.video_oneshot_decodes_during_playback ?? -1)).toBe(0);
      expect(Number(videoStatus.native_video_sessions_playing ?? 0)).toBe(1);
      expect(
        Number(videoStatus.native_video_trigger_last_latency_us ?? Number.MAX_SAFE_INTEGER),
        JSON.stringify({
          triggerLatencyUs: videoStatus.native_video_trigger_last_latency_us,
          sessions: videoStatus.native_video_sessions,
          framesPresented: videoStatus.frames_presented,
          gpuSubmitted: videoStatus.gpu_frames_submitted,
          gpuCompleted: videoStatus.gpu_frames_completed,
        }),
      ).toBeLessThan(16_000);
      expect(Number(videoStatus.native_video_stream_underflows ?? -1)).toBe(0);
      // Count frames for the claimed playing session.
      const playingSession = (videoStatus.native_video_sessions ?? []).find(
        (session: { source_id?: string }) => session?.source_id === 'native-video',
      );
      // The fixture is 24 fps: native playback no longer duplicates every
      // frame to 60 fps, so about 27 distinct frames arrive in this window.
      expect(Number(playingSession?.frames_presented ?? 0)).toBeGreaterThanOrEqual(24);
      expect(Number(videoStatus.source_frame_last_upload_width ?? 0)).toBe(128);
      expect(Number(videoStatus.source_frame_last_upload_height ?? 0)).toBe(72);
    } finally {
      await rpc.close();
      rmSync(fixtureDir, { recursive: true, force: true });
    }
  }, 45000);

  itIfNativeCore('commits a video binding when pre-roll finishes after the bind command', async () => {
    const fixtureDir = mkdtempSync(join(tmpdir(), 'ghost-native-video-bind-race-'));
    const videoPath = join(fixtureDir, 'motion.mp4');
    execFileSync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
      '-i', 'testsrc2=size=64x36:rate=30:duration=1',
      '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', videoPath,
    ]);

    const rpc = createNativeRpc();
    try {
      const started = await rpc.send('start', {
        config: {
          backend: nativeBackend,
          width: 128,
          height: 72,
          source_frame_size: 128,
          target_fps: 60,
        },
      }, 15000);
      expect(started?.backend_ready).toBe(true);
      await rpc.send('prefetch_media', {
        source_id: 'late-video',
        uri: videoPath,
        source_type: 'video',
        time_seconds: 0,
        decode_width: 128,
        decode_height: 72,
        playback_rate: 1,
        loop_enabled: true,
        duration_seconds: 1,
        trim_start: 0,
        trim_end: 1,
        seq: 1,
      }, 10000);
      await rpc.send('submit_commands', {
        commands: [
          {
            type: 'upsert_layer',
            layer_id: 'late-video-layer',
            z_index: 0,
            opacity: 1,
            blend_mode: 'normal',
            corners: {
              topLeft: { x: 0, y: 0 },
              topRight: { x: 1, y: 0 },
              bottomRight: { x: 1, y: 1 },
              bottomLeft: { x: 0, y: 1 },
            },
          },
          { type: 'set_layer_visibility', layer_id: 'late-video-layer', visible: true },
          {
            type: 'bind_media_source',
            layer_id: 'late-video-layer',
            source_id: 'late-video',
            uri: videoPath,
            source_type: 'video',
          },
        ],
      }, 10000);

      await waitForPrerolledSession(rpc, 'late-video');
      const snapshot = await rpc.send('frame_snapshot', { include_pixels: false }, 10000);
      expect(snapshot.nonzero_pixels).toBeGreaterThan(0);
      expect(snapshot.dark_frame).toBe(false);
    } finally {
      await rpc.close();
      rmSync(fixtureDir, { recursive: true, force: true });
    }
  }, 45000);

  itIfNativeCore('triggers a prerolled long-GOP video within one frame while four sessions play', async () => {
    const fixtureDir = mkdtempSync(join(tmpdir(), 'ghost-native-video-arm-'));
    const videoPath = join(fixtureDir, 'long-gop.mp4');
    execFileSync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
      '-i', 'testsrc2=size=96x54:rate=60:duration=2',
      '-c:v', 'libx264', '-preset', 'veryfast', '-g', '120', '-keyint_min', '120',
      '-sc_threshold', '0', '-pix_fmt', 'yuv420p', videoPath,
    ]);

    const rpc = createNativeRpc();
    try {
      const started = await rpc.send('start', {
        config: {
          backend: nativeBackend,
          width: 96,
          height: 54,
          source_frame_size: 96,
          target_fps: 60,
        },
      }, 15000);
      expect(started?.backend_ready).toBe(true);

      for (let index = 0; index < 5; index += 1) {
        await rpc.send('prefetch_media', {
          source_id: `armed-video-${index}`,
          uri: videoPath,
          source_type: 'video',
          time_seconds: 0,
          decode_width: 96,
          decode_height: 54,
          playback_rate: 1,
          loop_enabled: true,
          duration_seconds: 2,
          trim_start: 0,
          trim_end: 1,
          seq: 1,
        }, 10000);
      }
      for (let index = 0; index < 5; index += 1) {
        await waitForPrerolledSession(rpc, `armed-video-${index}`);
      }

      const commands: any[] = [];
      for (let index = 0; index < 5; index += 1) {
        commands.push({
          type: 'upsert_layer',
          layer_id: `armed-layer-${index}`,
          z_index: index,
          opacity: 1,
          blend_mode: 'normal',
          corners: {
            topLeft: { x: 0, y: 0 },
            topRight: { x: 1, y: 0 },
            bottomRight: { x: 1, y: 1 },
            bottomLeft: { x: 0, y: 1 },
          },
        });
        commands.push({
          type: 'bind_media_source',
          layer_id: `armed-layer-${index}`,
          source_id: `armed-video-${index}`,
          uri: videoPath,
          source_type: 'video',
        });
        commands.push({
          type: 'set_layer_visibility',
          layer_id: `armed-layer-${index}`,
          visible: index < 4,
        });
        commands.push({
          type: 'set_media_source_playback',
          source_id: `armed-video-${index}`,
          uri: videoPath,
          source_type: 'video',
          time_seconds: 0,
          playback_rate: 1,
          paused: index === 4,
          loop_enabled: true,
          duration_seconds: 2,
          trim_start: 0,
          trim_end: 1,
          decode_width: 96,
          decode_height: 54,
          seq: 1,
        });
      }
      await rpc.send('submit_commands', { commands }, 10000);
      await new Promise((resolve) => setTimeout(resolve, 120));

      await rpc.send('submit_commands', {
        commands: [
          { type: 'set_layer_visibility', layer_id: 'armed-layer-4', visible: true },
          {
            type: 'set_media_source_playback',
            source_id: 'armed-video-4',
            uri: videoPath,
            source_type: 'video',
            time_seconds: 0,
            playback_rate: 1,
            paused: false,
            loop_enabled: true,
            duration_seconds: 2,
            trim_start: 0,
            trim_end: 1,
            decode_width: 96,
            decode_height: 54,
            seq: 2,
          },
        ],
      }, 10000);
      await new Promise((resolve) => setTimeout(resolve, 1100));
      const status = await rpc.send('status', {}, 5000);
      expect(Number(status.native_video_sessions_playing ?? 0)).toBe(5);
      expect(Number(status.native_video_trigger_last_latency_us ?? Number.MAX_SAFE_INTEGER)).toBeLessThan(16_000);
      expect(Number(status.video_oneshot_decodes_during_playback ?? -1)).toBe(0);
      expect(Number(status.native_video_stream_underflows ?? -1)).toBe(0);
      expect(status.native_video_sessions).toHaveLength(5);
      const presentedFrames = status.native_video_sessions.map((session: any) => session.frames_presented);
      expect(Math.min(...presentedFrames), JSON.stringify({
        presentedFrames,
        targetFps: status.target_fps,
        framesPresented: status.frames_presented,
        gpuSubmitted: status.gpu_frames_submitted,
        gpuCompleted: status.gpu_frames_completed,
        underflows: status.native_video_stream_underflows,
      })).toBeGreaterThanOrEqual(60);
    } finally {
      await rpc.close();
      rmSync(fixtureDir, { recursive: true, force: true });
    }
  }, 60000);

  itIfNativeCore('renders native edge fill and animated stroke payloads in the layer compositor', async () => {
    const rpc = createNativeRpc();
    try {
      const started = await rpc.send('start', {
        config: { backend: nativeBackend, width: 128, height: 72, target_fps: 30 },
      }, 15000);
      expect(started?.backend_ready).toBe(true);
      const layerId = 'native-edge-fixture';
      await rpc.send('submit_commands', {
        commands: [
          {
            type: 'upsert_layer',
            layer_id: layerId,
            z_index: 0,
            opacity: 1,
            blend_mode: 'normal',
            corners: {
              topLeft: { x: 0.12, y: 0.88 },
              topRight: { x: 0.88, y: 0.88 },
              bottomRight: { x: 0.88, y: 0.12 },
              bottomLeft: { x: 0.12, y: 0.12 },
            },
            shape: [0, 0, 0, 1],
          },
          { type: 'set_layer_visibility', layer_id: layerId, visible: true },
          { type: 'set_layer_color', layer_id: layerId, rgba: [0.08, 0.1, 0.14, 1] },
        ],
      }, 5000);
      await new Promise((resolve) => setTimeout(resolve, 100));
      const baseline = await rpc.send('frame_snapshot', {
        include_pixels: true,
        time: 1,
        frame_index: 30,
      }, 8000);
      const baselinePixels = assertSnapshotPixels('native edge baseline', baseline);

      const { nativeEdgeEffectPayload } = await import('../drawing/edgeEffects');
      const payload = nativeEdgeEffectPayload({
        id: layerId,
        layerShape: null,
        warpMode: 'corners',
        meshGrid: null,
        corners: {
          topLeft: { x: 0.12, y: 0.88 }, topRight: { x: 0.88, y: 0.88 },
          bottomRight: { x: 0.88, y: 0.12 }, bottomLeft: { x: 0.12, y: 0.12 },
        },
        edgeEffects: {
          enabled: true,
          effects: [{
            id: 'edge', enabled: true, opacity: 1, blendMode: 'add',
            stroke: { type: 'glow', color: [0.05, 1, 0.65, 1], width: 5, glowSize: 24, glowIntensity: 1.4, pulseSpeed: 1.2 },
            fill: { type: 'solid', color: [0.05, 0.15, 0.8, 0.6], opacity: 1 },
            animation: { type: 'breathe', speed: 1.5, minScale: 0.82, maxScale: 1.18 },
          }],
        },
      } as any, 128, 72)!;
      await rpc.send('submit_commands', {
        commands: [{
          type: 'set_layer_edge_effects',
          layer_id: layerId,
          edge_effects: payload.effects,
          edge_outline: payload.outline,
          edge_corners: payload.corners,
          edge_diagonals: payload.diagonals,
          edge_geometry: payload.geometry,
          edge_seed: payload.seed,
          edge_bounds: payload.bounds,
        }],
      }, 5000);
      await new Promise((resolve) => setTimeout(resolve, 100));
      const effected = await rpc.send('frame_snapshot', {
        include_pixels: true,
        time: 1,
        frame_index: 30,
      }, 8000);
      const effectedPixels = assertSnapshotPixels('native edge effected', effected);
      expect(effected.checksum).not.toBe(baseline.checksum);
      expect(averagePixelDelta(effectedPixels, baselinePixels)).toBeGreaterThan(2);
    } finally {
      await rpc.close();
    }
  }, 20000);

  itIfNativeCore('advertises implemented methods and rejects unknown RPC methods', async () => {
    const rpc = createNativeRpc();
    try {
      const capabilities = await rpc.send('get_capabilities');
      expect(capabilities?.implemented_methods).toEqual(expect.arrayContaining([
        'get_capabilities',
        'submit_commands',
        'compute_graph',
        'shutdown',
      ]));
      expect(capabilities?.implemented_methods).not.toContain('definitely_not_a_real_rpc');
      expect(capabilities?.features?.native_instrument_proxies).toBe(false);

      await expect(rpc.send('definitely_not_a_real_rpc')).rejects.toThrow(
        'unsupported native render-core RPC method `definitely_not_a_real_rpc`',
      );
    } finally {
      await rpc.close();
    }
  }, 10000);

  itIfNativeCore('reports applied layer geometry through layers_snapshot for the scene reconciler', async () => {
    const rpc = createNativeRpc();
    try {
      await rpc.send('start', { config: { width: 320, height: 180, target_fps: 60 } });
      const corners = {
        topLeft: { x: 0.1, y: 0.045 },
        topRight: { x: 0.724, y: 0.045 },
        bottomRight: { x: 0.724, y: 0.9 },
        bottomLeft: { x: 0.1, y: 0.9 },
      };
      await rpc.send('submit_commands', {
        commands: [
          { type: 'upsert_layer', layer_id: 'recon-layer', z_index: 2, opacity: 0.75, blend_mode: 'normal', corners },
          { type: 'set_layer_visibility', layer_id: 'recon-layer', visible: true },
        ],
      });
      const snapshot = await rpc.send('layers_snapshot');
      const layer = (snapshot?.layers ?? []).find((entry: any) => entry.layer_id === 'recon-layer');
      expect(layer, JSON.stringify(snapshot)).toBeTruthy();
      expect(layer.visible).toBe(true);
      expect(layer.opacity).toBeCloseTo(0.75, 4);
      // Corner order matches the upsert payload: TL, TR, BR, BL — this is
      // the contract the Electron-side reconciler diffs against.
      expect(layer.corners.flat().map((value: number) => Number(value.toFixed(5)))).toEqual([
        0.1, 0.045, 0.724, 0.045, 0.724, 0.9, 0.1, 0.9,
      ]);
    } finally {
      await rpc.close();
    }
  }, 15000);

  itIfNativeCore('keeps raw frame export distinct from Electron recording readiness', async () => {
    const rpc = createNativeRpc();
    try {
      const started = await rpc.send('start', {
        config: {
          backend: nativeBackend,
          width: 96,
          height: 54,
          target_fps: 30,
        },
      }, 15000);
      expect(started?.backend_ready).toBe(true);

      await rpc.send('submit_commands', {
        time: 0.1,
        frame_index: 1,
        layers: [],
      }, 8000);

      const capabilities = await rpc.send('get_capabilities');
      expect(capabilities?.features?.frame_snapshot_export).toBe(true);
      expect(capabilities?.features?.native_frame_export).toBe(true);
      expect(capabilities?.features?.native_frame_sequence_export).toBe(true);
      expect(capabilities?.features?.native_recording).toBe(false);
      if (nativeSharedTexturePlatform) {
        expect(capabilities?.features?.shared_texture_source_frame_upload).toBe(true);
        expect(capabilities?.features?.shared_texture_upload).toBe(true);
        expect(capabilities?.features?.shared_texture_output_export).toBe(true);
      } else {
        expect(capabilities?.features?.shared_texture_upload).toBe(false);
      }

      const readiness = await rpc.send('get_readiness_report');
      const checks = new Map<string, any>((readiness?.checks ?? []).map((check: any) => [check?.id, check]));
      expect(checks.get('native-frame-export')?.ok).toBe(true);
      expect(checks.get('native-frame-sequence-export')?.ok).toBe(true);
      expect(checks.get('native-recording')?.ok).toBe(false);
      expect(String(checks.get('native-recording')?.detail ?? '')).toContain('Electron broker');
      if (nativeSharedTexturePlatform) {
        expect(checks.get('shared-texture-source-frame-upload')?.ok).toBe(true);
        expect(checks.get('shared-texture-upload')?.ok).toBe(true);
        expect(String(checks.get('shared-texture-upload')?.detail ?? '')).toContain(nativeSharedTextureDetail);
        expect(checks.get('shared-texture-output-export')?.ok).toBe(true);
        const outputTexture = await rpc.send('output_shared_texture');
        expect(outputTexture?.available).toBe(true);
        expect(outputTexture?.platform).toBe(nativeSharedTexturePlatform);
        expect(Number(outputTexture?.handle ?? 0)).toBeGreaterThan(0);
        expect(Number(outputTexture?.handle_byte_length ?? 0)).toBe(
          nativeSharedTexturePlatform === 'iosurface' ? 4 : 8,
        );
        expect(outputTexture?.handle_scope).toBe(
          nativeSharedTexturePlatform === 'iosurface' ? 'global-id' : 'process-local',
        );
	        expect(outputTexture?.preferred_transport).toBe(
	          nativeSharedTexturePlatform === 'iosurface' ? 'handle' : 'shared_name',
	        );
	        expect(outputTexture?.format).toBe('bgra8unorm');
	        expect(outputTexture?.color_space).toBe('srgb');
	        expect(outputTexture?.storage_format).toBe('bgra8unorm');
	        expect(outputTexture?.storage_encoding).toBe('srgb-encoded-bgra8unorm');
	        expect(outputTexture?.alpha_mode).toBe('opaque');
	        expect(outputTexture?.premultiplied_alpha).toBe(false);
	        expect(outputTexture?.single_render_source).toBe('core-output-composite');
	        expect(outputTexture?.zero_conversions).toBe(true);
	        if (nativeSharedTexturePlatform === 'dxgi') {
          expect(String(outputTexture?.shared_name ?? '')).toContain('GhostArcadeNativeOutput');
        }
        expect(Number(outputTexture?.frame ?? 0)).toBeGreaterThan(0);
        expect(Number(outputTexture?.width ?? 0)).toBeGreaterThan(0);
        expect(Number(outputTexture?.height ?? 0)).toBeGreaterThan(0);
      } else {
        expect(checks.get('shared-texture-upload')?.ok).toBe(false);
      }
    } finally {
      await rpc.close();
    }
  }, 20000);

  itIfNativeCore('captures Stage3D mesh scenes through the native frame snapshot path', async () => {
    const rpc = createNativeRpc();
    try {
      const started = await rpc.send('start', {
        config: {
          backend: nativeBackend,
          width: 128,
          height: 72,
          target_fps: 30,
        },
      }, 15000);
      expect(started?.backend_ready).toBe(true);

      const capabilities = await rpc.send('get_capabilities');
      expect(capabilities?.features?.native_stage3d_output_renderer).toBe(true);
      expect(capabilities?.features?.native_stage3d_recording_parity).toBe(true);

      const baseline = await rpc.send('frame_snapshot', {
        include_pixels: true,
        time: 3.25,
        frame_index: 88,
      }, 8000);
      const baselinePixels = assertSnapshotPixels('baseline stage snapshot', baseline);

      const summary = await rpc.send('set_stage3d_scene', {
        stage3d: {
          id: 'native-stage-recording-parity',
          name: 'Native Stage Recording Parity',
          schemaVersion: 1,
          camera: {
            position: [0, 3.4, 10.5],
            target: [0, 2.1, 0],
            fov: 46,
          },
          lighting: {
            roomDarkness: 0,
            screenBoost: 1.4,
            exposure: 1.1,
            roomIntensity: 1,
          },
          atmosphere: {
            haze: false,
            hazeDensity: 0,
          },
          nodes: [
            {
              id: 'native-stage-test-screen',
              type: 'led-screen',
              visible: true,
              position: [0, 2.1, 0],
              rotation: [0, 0, 0],
              scale: [1, 1, 1],
              width: 10,
              height: 5.6,
              brightness: 2.4,
            },
            {
              id: 'native-stage-test-riser',
              type: 'primitive',
              visible: true,
              position: [0, 0.35, 1.25],
              rotation: [0, 0, 0],
              scale: [1, 1, 1],
              dimensions: [4.2, 0.7, 2.2],
              geometry: 'box',
              material: {
                color: '#20242c',
                roughness: 0.7,
                metalness: 0,
                emissive: '#38445f',
              },
            },
          ],
          userElements: [
            {
              id: 'native-stage-test-orb',
              type: 'visualsphere',
              position: [0, 1.2, -0.9],
              rotationX: 0,
              rotationY: 0,
              rotationZ: 0,
              scale: 1,
              params: {
                radius: 1.2,
                color: '#ff6a3d',
                brightness: 2.2,
                opacity: 1,
              },
            },
          ],
        },
      }, 5000);
      expect(summary?.screen_count).toBe(1);
      expect(summary?.primitive_count).toBeGreaterThanOrEqual(1);
      expect(summary?.user_element_count).toBe(1);

      const sceneSnapshot = await rpc.send('frame_snapshot', {
        include_pixels: true,
        time: 3.25,
        frame_index: 88,
      }, 8000);
      const scenePixels = assertSnapshotPixels('stage scene snapshot', sceneSnapshot);
      expect(sceneSnapshot.dark_frame).toBe(false);
      expect(Number(sceneSnapshot.average_luma ?? 0)).toBeGreaterThan(0.01);
      expect(sceneSnapshot.checksum).not.toBe(baseline.checksum);
      expect(averagePixelDelta(scenePixels, baselinePixels)).toBeGreaterThan(1.5);
    } finally {
      await rpc.close();
    }
  }, 30000);

  itIfNativeCore('captures Projection Sim mesh scenes through the native frame snapshot path', async () => {
    const rpc = createNativeRpc();
    try {
      const started = await rpc.send('start', {
        config: {
          backend: nativeBackend,
          width: 128,
          height: 72,
          target_fps: 30,
        },
      }, 15000);
      expect(started?.backend_ready).toBe(true);

      const capabilities = await rpc.send('get_capabilities');
      expect(capabilities?.features?.native_projection_sim_output_renderer).toBe(true);
      expect(capabilities?.features?.native_projection_sim_recording_parity).toBe(true);

      const baseline = await rpc.send('frame_snapshot', {
        include_pixels: true,
        time: 5.5,
        frame_index: 132,
      }, 8000);
      const baselinePixels = assertSnapshotPixels('baseline projection snapshot', baseline);

      const summary = await rpc.send('set_projection_sim_scene', {
        projection_sim: {
          id: 'native-projection-recording-parity',
          name: 'Native Projection Recording Parity',
          schemaVersion: 1,
          environment: {
            background: '#05070b',
            ambient: 0.35,
            roomExposure: 1.2,
            surfaceStyle: 'light-gray',
            floorColor: '#12151a',
            showFloorProjection: true,
            showGrid: false,
            shadows: true,
            shadowStrength: 1,
          },
          camera: {
            position: [7.5, 4.8, 8.5],
            target: [0, 1.7, 0],
            fov: 44,
          },
          objects: [
            {
              id: 'native-projection-test-box',
              name: 'Native Projection Box',
              type: 'primitive',
              primitive: 'box',
              position: [0, 1.4, 0],
              rotation: [0, 0.18, 0],
              scale: [4.6, 2.8, 1.2],
              color: '#26c6ff',
              roughness: 0.5,
              visible: true,
              locked: false,
              castShadow: true,
              receiveProjection: true,
            },
            {
              id: 'native-projection-test-sphere',
              name: 'Native Projection Sphere',
              type: 'primitive',
              primitive: 'sphere',
              position: [-2.6, 1.0, -1.5],
              rotation: [0, 0, 0],
              scale: [1.8, 1.8, 1.8],
              color: '#ff4f93',
              roughness: 0.35,
              visible: true,
              locked: false,
              castShadow: true,
              receiveProjection: false,
            },
          ],
          projectors: [
            {
              id: 'native-projection-test-projector',
              name: 'Native Projector',
              enabled: true,
              locked: false,
              position: [-4.5, 4.2, 6.5],
              target: [0, 1.5, 0],
              fov: 34,
              aspect: 1.7777777778,
              intensity: 1.4,
              opacity: 1,
              color: '#ffffff',
              source: 'master',
              sliceId: null,
              crop: [0, 0, 1, 1],
              edgeBlend: [0, 0, 0, 0],
              showFrustum: true,
            },
          ],
        },
      }, 5000);
      expect(summary?.object_count).toBe(2);
      expect(summary?.primitive_count).toBe(2);
      expect(summary?.projector_count).toBe(1);

      const sceneSnapshot = await rpc.send('frame_snapshot', {
        include_pixels: true,
        time: 5.5,
        frame_index: 132,
      }, 8000);
      const scenePixels = assertSnapshotPixels('projection scene snapshot', sceneSnapshot);
      expect(sceneSnapshot.dark_frame).toBe(false);
      expect(Number(sceneSnapshot.average_luma ?? 0)).toBeGreaterThan(0.01);
      expect(sceneSnapshot.checksum).not.toBe(baseline.checksum);
      expect(averagePixelDelta(scenePixels, baselinePixels)).toBeGreaterThan(1.5);
    } finally {
      await rpc.close();
    }
  }, 30000);
});
