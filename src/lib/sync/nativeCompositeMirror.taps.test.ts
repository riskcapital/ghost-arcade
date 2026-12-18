import { afterEach, expect, it, vi } from 'vitest';

vi.mock('$lib/bridge', () => ({ invoke: vi.fn() }));

import { invoke } from '$lib/bridge';
import { acquireNativeCompositeMirror } from './nativeCompositeMirror';

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function stubCanvas() {
  vi.stubGlobal('document', { createElement: () => ({ width: 1, height: 1, getContext: () => ({ putImageData() {}, drawImage() {} }) }) });
  vi.stubGlobal('ImageData', class { data: Uint8ClampedArray; constructor(public width: number, public height: number) { this.data = new Uint8ClampedArray(width * height * 4); } });
}

type Req = { max_dim: number; tap?: string; encoding?: string };
const requests = () => vi.mocked(invoke).mock.calls.filter(([c]) => c === 'native_renderer_get_frame_snapshot').map(([, a]) => a as Req);

it('a large preview never turns the lighting tap into JPEG or changes its size', async () => {
  vi.useFakeTimers();
  stubCanvas();
  vi.mocked(invoke).mockResolvedValue(null);
  const led = acquireNativeCompositeMirror({ maxDim: 192, fps: 20, exact: true });
  const sim = acquireNativeCompositeMirror({ maxDim: 1280, fps: 30 });
  await vi.advanceTimersByTimeAsync(200);
  const exact = requests().filter((r) => r.tap === 'exact');
  const display = requests().filter((r) => r.tap === 'display');
  expect(exact.length).toBeGreaterThan(0);
  expect(exact.every((r) => r.max_dim === 192 && r.encoding === undefined)).toBe(true);
  expect(display.every((r) => r.max_dim === 1280 && r.encoding === 'jpeg')).toBe(true);
  // Separate canvases: a JPEG preview frame never replaces the LED pixels.
  expect(led.canvas).not.toBe(sim.canvas);
  led.release();
  sim.release();
});

it('each consumer is called back at its own rate, not the fastest one', async () => {
  vi.useFakeTimers();
  stubCanvas();
  let seq = 0;
  vi.mocked(invoke).mockImplementation(async () => ({ width: 2, height: 1, rgba_b64: btoa('\0\0\0\0\0\0\0\0'), format: 'rgba8unorm', frame_seq: ++seq }));
  let fast = 0;
  let slow = 0;
  const a = acquireNativeCompositeMirror({ maxDim: 256, fps: 30, onFrame: () => { fast++; } });
  const b = acquireNativeCompositeMirror({ maxDim: 256, fps: 8, onFrame: () => { slow++; } });
  await vi.advanceTimersByTimeAsync(2000);
  expect(fast).toBeGreaterThan(40);
  // An 8 fps consumer stays near 8 a second however fast the pump runs.
  expect(slow).toBeLessThanOrEqual(18);
  expect(slow).toBeGreaterThanOrEqual(12);
  a.release();
  b.release();
});

it('a consumer that changes its size updates the read', async () => {
  vi.useFakeTimers();
  stubCanvas();
  vi.mocked(invoke).mockResolvedValue(null);
  const m = acquireNativeCompositeMirror({ maxDim: 512, fps: 8 });
  await vi.advanceTimersByTimeAsync(200);
  m.update({ maxDim: 900 });
  vi.mocked(invoke).mockClear();
  await vi.advanceTimersByTimeAsync(300);
  expect(requests().at(-1)?.max_dim).toBe(900);
  m.release();
});
