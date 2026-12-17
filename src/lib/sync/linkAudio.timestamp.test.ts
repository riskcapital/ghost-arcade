/** Beat stamps on published Link Audio follow when a frame is heard, never a zero timestamp. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { frameToPerfMs } from './linkAudio';

const ctx = (stamp: AudioTimestamp | undefined, currentTime = 2) =>
  ({ sampleRate: 48000, currentTime, getOutputTimestamp: () => stamp }) as unknown as AudioContext;

afterEach(() => vi.restoreAllMocks());

describe('frameToPerfMs', () => {
  it('uses the output timestamp once the output has played', () => {
    expect(frameToPerfMs(ctx({ contextTime: 1, performanceTime: 5000 }), 48000 * 2)).toBe(6000);
  });

  it('ignores the all-zero timestamp before the output has played', () => {
    vi.spyOn(performance, 'now').mockReturnValue(9000);
    // Frame 3 s while the context is at 2 s: heard a second from now.
    expect(frameToPerfMs(ctx({ contextTime: 0, performanceTime: 0 }), 48000 * 3)).toBe(10000);
    expect(frameToPerfMs(ctx(undefined), 48000 * 3)).toBe(10000);
  });
});
