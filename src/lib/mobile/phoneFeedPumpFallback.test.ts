import { afterEach, describe, expect, it, vi } from 'vitest';
import { videoElementFrameSource } from './phoneFeedPump';

function stub(opts: { play?: () => Promise<void>; frames?: boolean }) {
  const video = {
    muted: false, playsInline: false, srcObject: null as unknown,
    play: opts.play ?? (async () => {}), pause: vi.fn(),
    ...(opts.frames === false ? {} : { requestVideoFrameCallback: vi.fn() }),
  };
  vi.stubGlobal('document', { createElement: () => video });
  vi.stubGlobal('MediaStream', class { constructor(public tracks: unknown[]) {} });
  const track = new EventTarget() as unknown as MediaStreamTrack;
  return { video, track };
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('phone feed element fallback', () => {
  it('a refused play ends the feed instead of leaving the read pending', async () => {
    const { track, video } = stub({ play: async () => { throw new Error('NotAllowedError'); } });
    const source = videoElementFrameSource(track);
    await Promise.resolve(); await Promise.resolve();
    await expect(source.read()).resolves.toBe(null);
    expect(video.srcObject).toBe(null);
  });

  it('frames that never come end the feed after the deadline', async () => {
    vi.useFakeTimers();
    const { track } = stub({});
    const source = videoElementFrameSource(track, 1000);
    const read = source.read();
    await vi.advanceTimersByTimeAsync(1100);
    await expect(read).resolves.toBe(null);
  });

  it('no frame callback API: the feed ends at once', async () => {
    const { track } = stub({ frames: false });
    await expect(videoElementFrameSource(track).read()).resolves.toBe(null);
  });
});
