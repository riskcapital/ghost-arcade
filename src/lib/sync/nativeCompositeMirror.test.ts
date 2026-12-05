import { afterEach, expect, it, vi } from 'vitest';

vi.mock('$lib/bridge', () => ({ invoke: vi.fn() }));

import { invoke } from '$lib/bridge';
import { acquireNativeCompositeMirror } from './nativeCompositeMirror';

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function stubCanvas() {
  vi.stubGlobal('document', { createElement: () => ({ width: 1, height: 1, getContext: () => ({ putImageData() {}, drawImage() {} }) }) });
}

function lastMaxDim(): number | undefined {
  const calls = vi.mocked(invoke).mock.calls.filter(([command]) => command === 'native_renderer_get_frame_snapshot');
  return (calls.at(-1)?.[1] as { max_dim?: number } | undefined)?.max_dim;
}

it('reads at the largest live consumer and drops back when it releases', async () => {
  vi.useFakeTimers();
  stubCanvas();
  vi.mocked(invoke).mockResolvedValue(null);
  const preview = acquireNativeCompositeMirror({ maxDim: 1024, fps: 30 });
  const led = acquireNativeCompositeMirror({ maxDim: 192, fps: 20 });
  await vi.advanceTimersByTimeAsync(40);
  expect(lastMaxDim()).toBe(1024);
  preview.release();
  vi.mocked(invoke).mockClear();
  await vi.advanceTimersByTimeAsync(60);
  // Back to small raw frames: no JPEG encoding asked for.
  expect(lastMaxDim()).toBe(192);
  const call = vi.mocked(invoke).mock.calls.at(-1)?.[1] as { encoding?: string };
  expect(call.encoding).toBeUndefined();
  // A larger consumer joining later raises it again.
  const sim = acquireNativeCompositeMirror({ maxDim: 1280, fps: 24 });
  vi.mocked(invoke).mockClear();
  await vi.advanceTimersByTimeAsync(60);
  expect(lastMaxDim()).toBe(1280);
  sim.release();
  led.release();
});

it('draws raw snapshot bytes the same as base64', async () => {
  const { drawSnapshotToCanvas } = await import('./nativeCompositeMirror');
  vi.stubGlobal('ImageData', class { data: Uint8ClampedArray; constructor(public width: number, public height: number) { this.data = new Uint8ClampedArray(width * height * 4); } });
  const bgra = [30, 20, 10, 9, 60, 50, 40, 9];
  const draw = (snap: object) => {
    const drawn: ImageData[] = [];
    const canvas = { width: 1, height: 1 } as HTMLCanvasElement;
    const ctx = { putImageData: (image: ImageData) => drawn.push(image) } as unknown as CanvasRenderingContext2D;
    drawSnapshotToCanvas({ width: 2, height: 1, format: 'bgra8unorm', ...snap }, canvas, ctx, null);
    return Array.from(drawn[0]?.data ?? []);
  };
  const fromBytes = draw({ rgba_bytes: new Uint8Array(bgra) });
  expect(fromBytes).toEqual([10, 20, 30, 255, 40, 50, 60, 255]);
  expect(draw({ rgba_b64: Buffer.from(bgra).toString('base64') })).toEqual(fromBytes);
});

it('asks for snapshot pixels as bytes', async () => {
  vi.useFakeTimers();
  stubCanvas();
  vi.mocked(invoke).mockResolvedValue(null);
  const mirror = acquireNativeCompositeMirror({ maxDim: 256, fps: 30 });
  await vi.advanceTimersByTimeAsync(40);
  const call = vi.mocked(invoke).mock.calls.at(-1)?.[1] as { reply_bytes?: boolean };
  expect(call.reply_bytes).toBe(true);
  mirror.release();
});
