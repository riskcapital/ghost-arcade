import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openAutoMapCamera, openLatest } from './autoMap';

/** A camera stream whose tracks count as live until stopped. */
const liveTracks = new Set<object>();
function fakeStream() {
  const track = { stop: () => liveTracks.delete(track) };
  liveTracks.add(track);
  return { getTracks: () => [track] };
}
type FakeVideo = { paused?: boolean; playsInline: boolean; muted: boolean; srcObject: unknown; videoWidth: number; videoHeight: number; play: () => Promise<void>; requestVideoFrameCallback?: (cb: () => void) => number };

function install(video: FakeVideo) {
  const g = globalThis as Record<string, unknown>;
  Object.defineProperty(globalThis, 'navigator', { value: { mediaDevices: { getUserMedia: async () => fakeStream() } }, configurable: true });
  g.document = {
    createElement: (tag: string) => tag === 'video' ? video : { width: 0, height: 0, getContext: () => ({ setTransform() {}, translate() {}, rotate() {}, drawImage() {}, getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }) }) },
  };
}

describe('the scan camera after its screen closes (audit 04)', () => {
  beforeEach(() => { liveTracks.clear(); vi.useFakeTimers(); });
  afterEach(() => vi.useRealTimers());

  it('a camera that arrives after the screen closed is stopped at once', async () => {
    let wanted = true;
    let stopped = 0;
    let arrive!: (c: { stop(): void }) => void;
    const opening = openLatest(() => new Promise<{ stop(): void }>((r) => (arrive = r)), () => wanted);
    wanted = false; // the workshop closes while permission is pending
    arrive({ stop: () => stopped++ });
    expect(await opening).toBeNull();
    expect(stopped).toBe(1);
  });

  it('a camera that will not play stops its tracks and leaves the preview empty', async () => {
    const video: FakeVideo = { playsInline: false, muted: false, srcObject: null, videoWidth: 0, videoHeight: 0, play: () => Promise.reject(new Error('NotAllowedError')) };
    install(video);
    await expect(openAutoMapCamera(video as never)).rejects.toThrow('NotAllowedError');
    expect(liveTracks.size).toBe(0);
    expect(video.srcObject).toBeNull();
  });

  it('a capture never waits long for a frame, and a closed camera stops capturing', async () => {
    const video: FakeVideo = { playsInline: false, muted: false, srcObject: null, videoWidth: 640, videoHeight: 480, paused: false, play: async () => {}, requestVideoFrameCallback: () => 1 } as FakeVideo;
    install(video);
    const camera = await openAutoMapCamera(video as never);
    const grab = camera.grab();
    await vi.advanceTimersByTimeAsync(1000);
    await expect(grab).resolves.toMatchObject({ width: 640 });
    camera.stop();
    await expect(camera.grab()).rejects.toThrow(/closed/);
    expect(liveTracks.size).toBe(0);
  });
});
