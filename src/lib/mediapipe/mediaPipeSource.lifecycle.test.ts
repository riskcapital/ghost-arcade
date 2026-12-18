import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/bridge', () => ({ isElectron: false, invoke: vi.fn() }));

import { MediaPipeSource } from './mediaPipeSource';

/** Fake camera, video element, canvas and worker; counts what is still open. */
class FakeTrack { live = true; stop() { this.live = false; } }
const tracks: FakeTrack[] = [];
class FakeWorker extends EventTarget {
  static all: FakeWorker[] = [];
  static behaviour: 'silent' | 'ready' = 'ready';
  terminated = false;
  frames = 0;
  constructor() { super(); FakeWorker.all.push(this); }
  postMessage(msg: { type: string }) {
    if (msg.type === 'init' && FakeWorker.behaviour === 'ready') {
      queueMicrotask(() => this.dispatchEvent(Object.assign(new Event('message'), { data: { type: 'ready' } })));
    }
    if (msg.type === 'frame') this.frames++;
  }
  terminate() { this.terminated = true; }
}
const liveTracks = () => tracks.filter((t) => t.live).length;
const liveWorkers = () => FakeWorker.all.filter((w) => !w.terminated).length;
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

beforeEach(() => {
  tracks.length = 0;
  FakeWorker.all.length = 0;
  FakeWorker.behaviour = 'ready';
  let raf: (() => void) | null = null;
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => { const t = new FakeTrack(); tracks.push(t); return { getTracks: () => [t] }; } } });
  vi.stubGlobal('document', {
    baseURI: 'http://localhost/',
    body: { appendChild: () => {} },
    createElement: () => Object.assign(new EventTarget(), { readyState: 2, videoWidth: 64, videoHeight: 48, style: {}, play: async () => {}, pause: () => {}, remove: () => {} }),
  });
  vi.stubGlobal('OffscreenCanvas', class { width = 64; height = 48; getContext() { return { save() {}, restore() {}, scale() {}, drawImage() {} }; } transferToImageBitmap() { return { close() {} }; } });
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('fetch', async () => ({ ok: true }));
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => { raf = cb; return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => { raf = null; });
  (globalThis as { __raf?: () => void }).__raf = () => raf?.();
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('MediaPipe camera and worker lifetime', () => {
  it('Stop while the worker never answers its start closes the camera and the worker', async () => {
    FakeWorker.behaviour = 'silent';
    const source = new MediaPipeSource();
    const starting = source.start().catch(() => {});
    await flush();
    expect(liveTracks()).toBe(1);
    await source.stop();
    await starting;
    expect(liveTracks()).toBe(0);
    expect(liveWorkers()).toBe(0);
    // And it can start again.
    FakeWorker.behaviour = 'ready';
    await source.start();
    expect(source.isRunning()).toBe(true);
    await source.stop();
    expect(liveTracks()).toBe(0);
  });

  it('a worker that never answers its start times out and closes the camera', async () => {
    vi.useFakeTimers();
    FakeWorker.behaviour = 'silent';
    const source = new MediaPipeSource();
    const starting = source.start();
    starting.catch(() => {});
    await vi.advanceTimersByTimeAsync(46000);
    await expect(starting).rejects.toThrow(/did not start in time/);
    expect(liveTracks()).toBe(0);
    expect(liveWorkers()).toBe(0);
  });

  it('a worker that dies on frame two ends the session cleanly and restarts', async () => {
    const source = new MediaPipeSource();
    await source.start();
    const worker = FakeWorker.all[0];
    const tick = (globalThis as { __raf?: () => void }).__raf!;
    tick();
    expect(worker.frames).toBe(1);
    worker.dispatchEvent(Object.assign(new Event('message'), { data: { type: 'result', timestamp: 1, hands: [], pose: null, face: null } }));
    await new Promise((r) => setTimeout(r, 40));
    tick();
    expect(worker.frames).toBe(2);
    worker.dispatchEvent(new Event('error'));
    await flush();
    expect(source.isRunning()).toBe(false);
    expect(liveTracks()).toBe(0);
    expect(liveWorkers()).toBe(0);
    await source.start();
    expect(source.isRunning()).toBe(true);
    await source.stop();
  });

  it('a lost frame reply does not hold the pipeline', async () => {
    const source = new MediaPipeSource();
    await source.start();
    const worker = FakeWorker.all[0];
    const tick = (globalThis as { __raf?: () => void }).__raf!;
    const now = vi.spyOn(performance, 'now');
    now.mockReturnValue(10_000);
    tick();
    expect(worker.frames).toBe(1);
    now.mockReturnValue(10_500);
    tick();
    expect(worker.frames).toBe(1); // still waiting for the reply
    now.mockReturnValue(12_100);
    tick();
    expect(worker.frames).toBe(2); // the reply is treated as lost
    now.mockRestore();
    await source.stop();
  });
});
