import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { describe, expect, it } from 'vitest';
import { closeNativeTestCore, gpuTestPlatform as platform } from './nativeHardwareTestPlatform';
import { buildWorldPart } from './scene3dWorld';
import { scene3dWorldPrecompileCommands } from './scene3dWorldShaders';
import { scene3dPrecompileCommands } from './scene3dShaders';
import { effect, realObjectsScene } from './realObjectsScenes';
import { STARTER_OBJECTS } from '../interactive/realObjectPresets';

/**
 * Fluid poured over a box stack on the wall must stay in the world. It drew
 * nothing: the march that keeps the liquid in front of the surfaces counted
 * the invisible front pane as a surface, the projector stands beyond the
 * pane, so every particle was put back at the lens and lost. A count probe
 * (a 64-byte buffer read back live; the core caps live readbacks at 4 KB)
 * counts the particles alive each frame.
 */
const PROBE = `struct D { pos: vec4f, vel: vec4f, info: vec4f, extra: vec4f }
@group(0) @binding(0) var<storage, read> f: array<D>;
@group(0) @binding(1) var<storage, read_write> o: array<atomic<u32>>;
@compute @workgroup_size(64) fn cs_probe(@builtin(global_invocation_id) g: vec3u) {
  if (g.x == 0u) { atomicStore(&o[1], atomicLoad(&o[0])); }
  if (g.x >= arrayLength(&f)) { return; }
  let d = f[g.x];
  if (d.pos.w > 0.0 && d.pos.z < 3.0) { atomicAdd(&o[0], 1u); }
}`;

const suite = platform.runnable ? describe : describe.skip;
suite('Fluid on the wall', () => {
  it('keeps poured liquid in the world, in front of the boxes', async () => {
    const child = spawn(platform.binary, [], { stdio: ['pipe', 'pipe', 'pipe'] });
    let n = 0;
    const pending = new Map<number, { resolve(v: any): void; reject(e: Error): void }>();
    createInterface({ input: child.stdout }).on('line', (l) => {
      if (!l.trim()) return;
      const m = JSON.parse(l);
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      if (m.ok) p.resolve(m.result); else p.reject(new Error(String(m.error)));
    });
    const send = (method: string, params: Record<string, unknown> = {}): Promise<any> =>
      new Promise((resolve, reject) => { const id = ++n; pending.set(id, { resolve, reject }); child.stdin.write(`${JSON.stringify({ id, method, params })}\n`); });
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    try {
      await send('start', { config: { backend: platform.rendererBackend, width: 640, height: 360, target_fps: 60 } });
      await send('submit_commands', { commands: [...scene3dPrecompileCommands(), ...scene3dWorldPrecompileCommands(), { type: 'precompile_shader', shader_id: 'test/fluid-probe', stage: 'compute', entry: 'cs_probe', source: PROBE }] });
      const objects = Object.fromEntries(STARTER_OBJECTS.boxes().map((s) => [s.id, { name: s.name, role: 'solid', points: s.points, height: s.height }]));
      const scene = realObjectsScene({ width: 1, height: 1, objects }, [effect('fluid', 'point', { x: 0.415, y: 0.08, flow: 0.9 })]);
      const part = buildWorldPart({ scene, world: scene.world!, sourceId: 'pour', width: 640, height: 360, input: { pointers: [], throws: [] } });
      const fluid = part.buffers.find((b) => b.id.endsWith(':fluid'))!;
      const probe = 'scene3d:pour:probe';
      const config = {
        textures: part.textures,
        buffers: [...part.buffers, { id: probe, kind: 'storage', byte_length: 16, persistent: true }],
        passes: [...part.passes, { name: 'probe', shader_id: 'test/fluid-probe', entry: 'cs_probe', dispatch: [Math.ceil(fluid.byte_length / 64 / 64), 1, 1], bindings: [{ binding: 0, resource: fluid.id, kind: 'read-only-storage' }, { binding: 1, resource: probe, kind: 'storage' }] }],
        render_passes: part.render_passes, readbacks: [], live_readbacks: [probe],
      };
      await send('compute_graph', { ...config, live_readbacks: undefined });
      const full = { topLeft: { x: 0, y: 1 }, topRight: { x: 1, y: 1 }, bottomRight: { x: 1, y: 0 }, bottomLeft: { x: 0, y: 0 } };
      await send('submit_commands', { commands: [
        { type: 'upsert_layer', layer_id: 'w', z_index: 0, opacity: 1, blend_mode: 'normal', corners: full },
        { type: 'set_layer_visibility', layer_id: 'w', visible: true },
        { type: 'set_native_graph_layer', layer_id: 'w', kind: 'performer-world', instrument_source_id: 'pour', composite_source_id: 'pour', input_source_id: null, effect_graph: config, params: {} },
        { type: 'bind_media_source', layer_id: 'w', source_id: 'pour', uri: 'native-graph://performer-world/pour', source_type: 'video' },
      ] });
      const counts: number[] = [];
      // The core drops frames while the GPU is busy (other work on the
      // machine), so the stream fills in frames, not seconds: keep pouring
      // until it holds what a second of frames would, or give up after ten.
      for (let t = 0; t < 10 && !(counts.length && Math.max(...counts) > 200); t++) {
        for (let i = 0; i < 30; i++) { await send('submit_commands', { commands: [{ type: 'present' }] }); await wait(16); }
        const raw = (await send('take_graph_readbacks', { ids: [probe] })).readbacks[probe];
        if (typeof raw !== 'string') continue;
        const b = Buffer.from(raw, 'base64');
        const o = new Uint32Array(b.buffer, b.byteOffset, 4);
        counts.push(o[0] - o[1]);
      }
      const status = await send('status');
      expect(String(status.last_shader_error || status.last_frame_error || '')).toBe('');
      // A second in, the stream holds hundreds of particles (it held about one).
      expect(Math.max(...counts), `alive per frame ${counts}`).toBeGreaterThan(200);
    } finally {
      try { await send('shutdown'); } catch { /* gone */ }
      await closeNativeTestCore(child);
    }
  }, 120000);
});
