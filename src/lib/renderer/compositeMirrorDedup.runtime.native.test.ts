// The output mirror (Stage Sim, Map Sim, WLED) polls faster than the core
// draws. Asking with `since_frame` set to the frame it already has, the core
// answers "unchanged" without reading the frame back; a new frame still comes
// back with pixels.
import { describe, expect, it } from 'vitest';
// @ts-expect-error The Electron broker is authored as ESM JavaScript; this test exercises it directly.
import { createNativeRendererBroker } from '../../../electron/native-renderer-broker.js';
import { gpuTestPlatform as platform, softwareVulkanRunner } from './nativeHardwareTestPlatform';

const full = { topLeft: { x: 0, y: 0 }, topRight: { x: 1, y: 0 }, bottomRight: { x: 1, y: 1 }, bottomLeft: { x: 0, y: 1 } };
// The test is about the protocol, not speed. On software Vulkan a frame
// lands while the probe's readback is still on its way back, every time, so
// the core is paced slower there.
const config = { backend: platform.rendererBackend, width: 640, height: 360, target_fps: softwareVulkanRunner ? 10 : 60, source_frame_size: 128 };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const suite = platform.runnable ? describe : describe.skip;
suite('Output mirror frame reuse', () => {
  it('answers unchanged for a frame the mirror already has', async () => {
    const broker = createNativeRendererBroker({ appRoot: process.cwd(), resourcesPath: process.cwd(), isPackaged: false, platform: process.platform, env: { ...process.env, GA_NATIVE_VIDEO_PREFETCH: '0' } }) as any;
    try {
      expect((await broker.invoke('native_renderer_start', { config }))?.backend_ready).toBe(true);
      await broker.invoke('native_renderer_submit_commands', { commands: [
        { type: 'upsert_layer', layer_id: 'red', z_index: 1, opacity: 1, blend_mode: 'normal', corners: full },
        { type: 'set_layer_visibility', layer_id: 'red', visible: true },
        { type: 'set_layer_color', layer_id: 'red', rgba: [1, 0, 0, 1] },
        { type: 'present' },
      ] });
      await sleep(500);
      const ask = (since?: number) => broker.invoke('native_renderer_get_frame_snapshot', { metrics: true, include_pixels: true, max_dim: 256, live_output: true, ...(since !== undefined ? { since_frame: since } : {}) });
      const first = await ask();
      expect(typeof first?.frame_seq).toBe('number');
      expect(first?.unchanged).toBeFalsy();
      // Freeze the frame count by asking for the same frame immediately; at 60 fps a new frame may land, so try a few times.
      let same = null;
      const gaps: number[] = [];
      for (let i = 0; i < 20 && !same; i++) {
        const probe = await ask();
        const again = await ask(probe.frame_seq);
        if (again?.unchanged) same = again;
        else gaps.push(Number(again?.frame_seq) - Number(probe?.frame_seq));
      }
      expect(same?.unchanged, `frames between probe and re-ask: ${gaps.join(',')}`).toBe(true);
      expect(same?.pixels_b64 ?? same?.jpeg_b64).toBeUndefined();
      const stale = await ask(first.frame_seq + 1e9);
      expect(stale?.unchanged).toBeFalsy();
      // A running core draws new frames, so a mirror asking with the frame it
      // has gets a new one shortly (a slot index here froze every mirror).
      const held = await ask();
      await sleep(400);
      const next = await ask(held.frame_seq);
      expect(next?.unchanged).toBeFalsy();
      expect(next?.frame_seq).toBeGreaterThan(held.frame_seq);
    } finally {
      await broker.invoke('native_renderer_stop').catch(() => {});
    }
  }, 60000);
});
