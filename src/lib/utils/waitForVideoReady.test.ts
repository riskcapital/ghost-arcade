import { afterEach, describe, expect, it, vi } from 'vitest';
import { waitForVideoReady } from './waitForVideoReady';

function video(readyState = 0) {
  const target = new EventTarget() as EventTarget & { readyState: number; oncanplay: unknown };
  target.readyState = readyState;
  target.oncanplay = 'someone else';
  return target as unknown as HTMLVideoElement & { readyState: number };
}

afterEach(() => vi.useRealTimers());

describe('waiting for a video frame', () => {
  it('a broken video fails at the deadline instead of waiting for ever', async () => {
    vi.useFakeTimers();
    const wait = waitForVideoReady(video(), { timeoutMs: 1000 });
    const failed = expect(wait).rejects.toThrow(/in time/);
    await vi.advanceTimersByTimeAsync(1200);
    await failed;
  });

  it('stops when its owner goes away, and leaves other listeners alone', async () => {
    vi.useFakeTimers();
    let gone = false;
    const v = video();
    const wait = waitForVideoReady(v, { cancelled: () => gone });
    const failed = expect(wait).rejects.toThrow(/cancelled/);
    gone = true;
    await vi.advanceTimersByTimeAsync(200);
    await failed;
    expect((v as unknown as { oncanplay: unknown }).oncanplay).toBe('someone else');
  });

  it('resolves on the first frame', async () => {
    const v = video();
    const wait = waitForVideoReady(v);
    (v as { readyState: number }).readyState = 2;
    v.dispatchEvent(new Event('canplay'));
    await expect(wait).resolves.toBeUndefined();
  });
});
