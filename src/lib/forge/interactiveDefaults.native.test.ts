import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { closeNativeTestCore, gpuTestPlatform as platform } from '$lib/renderer/nativeHardwareTestPlatform';
import { buildNativePluginGraph, buildNativePluginPrecompileCommands } from '$lib/renderer/nativePluginGraphs';
import { scene3dPrecompileCommands } from '$lib/renderer/scene3dShaders';
import { scene3dWorldPrecompileCommands } from '$lib/renderer/scene3dWorldShaders';
import { snapshotPixels } from '../../../scripts/scene3d-spike/scene.mjs';
import { introScene } from '$lib/mobile/studio/interactiveLibrary';

/**
 * The 2D default review still: a new Interactive layer's opening scene
 * (introScene), drawn by the Classic engine on the core after a few seconds.
 * GA_INTERACTIVE_DEFAULTS_DIR=<dir> runs it.
 *
 * (Adapted from the stage's "before" still.) The "before" review still: the Interactive Stage's mapped facade drawn by
 * the Studio's own renderer (the Interactive graph with its 3D world), on the
 * core, after eight seconds of rain. GA_INTERACTIVE_BEFORE_DIR=<dir> runs it.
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
  return { send, async close() { try { await send('shutdown'); } catch { /* gone */ } await closeNativeTestCore(child); } };
}

const W = 1920, H = 1080;
const full = { topLeft: { x: 0, y: 1 }, topRight: { x: 1, y: 1 }, bottomRight: { x: 1, y: 0 }, bottomLeft: { x: 0, y: 0 } };
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const dir = process.env.GA_INTERACTIVE_DEFAULTS_DIR;
const suite = platform.runnable && dir ? describe : describe.skip;

suite('Interactive defaults review: 2D', () => {
  it('draws the opening 2D scene with the Classic engine', async () => {
    const rpc = core();
    const source = 'plugin:default-2d:performer-world';
    try {
      await rpc.send('start', { config: { backend: platform.rendererBackend, width: W, height: H, target_fps: 60 } });
      await rpc.send('submit_commands', { commands: [...buildNativePluginPrecompileCommands(), ...scene3dPrecompileCommands(), ...scene3dWorldPrecompileCommands()] });
      const scene = introScene();
      const audio = { active: true, bass: 0.6, mid: 0.4, treble: 0.3, energy: 0.5, beatPhase: 0.2, beatPulse: 0.5, amplitude: 0.5 };
      const graph = buildNativePluginGraph({ kind: 'performer-world', sourceId: source, params: { interactiveScene: scene }, width: W, height: H, time: 0, frameDelta: 1 / 60, frameIndex: 0, audio });
      await rpc.send('submit_commands', { commands: [
        { type: 'upsert_layer', layer_id: 'world', z_index: 0, opacity: 1, blend_mode: 'normal', corners: full },
        { type: 'set_layer_visibility', layer_id: 'world', visible: true },
        { type: 'set_native_graph_layer', layer_id: 'world', kind: 'performer-world', instrument_source_id: source, composite_source_id: source, input_source_id: null, effect_graph: graph.config, params: {} },
        { type: 'bind_media_source', layer_id: 'world', source_id: source, uri: 'native-graph://performer-world/default-2d', source_type: 'video' },
      ] });
      for (let i = 0; i < 300; i++) { await rpc.send('submit_commands', { commands: [{ type: 'present' }] }); await wait(16); }
      const status = await rpc.send('status');
      expect(String(status.last_shader_error || status.last_frame_error || '')).toBe('');
      const img = snapshotPixels(await rpc.send('frame_snapshot', { include_pixels: true }));
      const png = new PNG({ width: img.w, height: img.h });
      img.rgba.copy(png.data);
      writeFileSync(`${dir}/default-2d.png`, PNG.sync.write(png));
    } finally { await rpc.close(); }
  }, 180000);
});
