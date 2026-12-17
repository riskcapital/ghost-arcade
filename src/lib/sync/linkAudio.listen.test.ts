/** Settings' Link Audio listen: a stop or a second listen while one opens never leaves a tap behind. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

vi.mock('../audio/analyzer', () => {
  const ctx = { state: 'running', createGain: () => ({ connect: vi.fn(), disconnect: vi.fn() }), destination: {} };
  // Whatever else the app asks of the analyser while loading: a no-op.
  const audioAnalyzer = new Proxy({ getOrCreateAudioContext: () => ctx } as Record<string, unknown>, {
    get: (t, k) => (k in t ? t[k as string] : () => () => {}),
  });
  return { audioAnalyzer };
});

import { linkAudio, setLinkAudioListenAcquireForTest } from './linkAudio';

const opening: Array<{ resolve: (t: unknown) => void; tap: { node: { connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }; release: ReturnType<typeof vi.fn> } }> = [];
setLinkAudioListenAcquireForTest((() => new Promise((resolve) => {
  const tap = { node: { connect: vi.fn(), disconnect: vi.fn() }, release: vi.fn(), lastBeat: () => null, stats: () => ({}) };
  opening.push({ resolve: () => resolve(tap as never), tap });
})) as never);
const tick = async () => { for (let i = 0; i < 5; i += 1) await new Promise((r) => setTimeout(r, 0)); };

afterEach(() => { linkAudio.stopListening(); opening.length = 0; });

describe('linkAudio.listen', () => {
  it('lets the tap go when stopped while it opens', async () => {
    const listening = linkAudio.listen('aaaaaaaaaaaaaaaa', true);
    await tick();
    linkAudio.stopListening();
    opening[0].resolve(null);
    expect(await listening).toBe(false);
    expect(opening[0].tap.release).toHaveBeenCalledTimes(1);
    expect(opening[0].tap.node.connect).not.toHaveBeenCalled();
    expect(get(linkAudio).listening).toBeNull();
  });

  it('keeps only the latest of two listens', async () => {
    const first = linkAudio.listen('aaaaaaaaaaaaaaaa');
    await tick();
    const second = linkAudio.listen('bbbbbbbbbbbbbbbb');
    await tick();
    opening[1].resolve(null);
    expect(await second).toBe(true);
    opening[0].resolve(null);
    expect(await first).toBe(false);
    expect(opening[0].tap.release).toHaveBeenCalledTimes(1);
    expect(opening[1].tap.release).not.toHaveBeenCalled();
    expect(get(linkAudio).listening).toBe('bbbbbbbbbbbbbbbb');
  });
});
