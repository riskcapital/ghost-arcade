import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeOnsetSource, onsetSourceFromKey, onsetSourceKey, retainStemOnsets, setOnsetSource } from './stemOnsetRuntime';

const fake = vi.hoisted(() => {
  const ctx = { audioWorklet: { addModule: vi.fn(async () => {}) } };
  const taps: Array<{ resolve: (v: unknown) => void; reject: (e: unknown) => void }> = [];
  return { ctx, taps };
});
vi.mock('./analyzer', () => ({
  audioAnalyzer: { getOrCreateAudioContext: () => fake.ctx, getAnalyserNode: () => null, onGraphChange: () => () => {} },
}));
vi.mock('./stemOnsetWorklet.ts?worker&url', () => ({ default: 'onsets.js' }));
vi.mock('../sync/linkAudio', () => ({
  acquireLinkAudioInput: () => new Promise((resolve, reject) => fake.taps.push({ resolve, reject })),
}));
class FakeWorkletNode {
  context = fake.ctx;
  port = { onmessage: null, postMessage: vi.fn() };
}
vi.stubGlobal('AudioWorkletNode', FakeWorkletNode);
const tick = async () => { for (let i = 0; i < 5; i += 1) await new Promise((r) => setTimeout(r, 0)); };
const linkTap = () => ({ node: { context: fake.ctx, connect: vi.fn(), disconnect: vi.fn() }, release: vi.fn() });

afterEach(() => { fake.taps.length = 0; });

describe('stem onset sources and signals', () => {
  it('reads and writes the source choice, falling back to the audio input', () => {
    for (const s of [{ kind: 'input' }, { kind: 'master' }, { kind: 'band', index: 2 }, { kind: 'link', id: '0123456789abcdef' }] as const) {
      expect(onsetSourceFromKey(onsetSourceKey(s))).toEqual(s);
    }
    expect(normalizeOnsetSource({ kind: 'band', index: 99 })).toEqual({ kind: 'input' });
    expect(normalizeOnsetSource({ kind: 'link', id: 'nope' })).toEqual({ kind: 'input' });
    expect(normalizeOnsetSource(null)).toEqual({ kind: 'input' });
  });

  it('lets a Link Audio tap go when it opens after the detector stopped, and keeps following sources', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    setOnsetSource({ kind: 'link', id: '0123456789abcdef' });
    let done = retainStemOnsets();
    await tick();
    expect(fake.taps).toHaveLength(1);
    done();
    const late = linkTap();
    fake.taps[0].resolve(late);
    await tick();
    expect(late.release).toHaveBeenCalledTimes(1);
    expect(late.node.connect).not.toHaveBeenCalled();
    // Started again: the next source is opened and connected.
    done = retainStemOnsets();
    await tick();
    expect(fake.taps).toHaveLength(2);
    const next = linkTap();
    fake.taps[1].resolve(next);
    await tick();
    expect(next.node.connect).toHaveBeenCalledTimes(1);
    expect(next.release).not.toHaveBeenCalled();
    done();
    expect(next.release).toHaveBeenCalledTimes(1);
    // The worklet module was added once for the context.
    expect(fake.ctx.audioWorklet.addModule).toHaveBeenCalledTimes(1);
  });

  it('keeps rewiring after one rewire throws', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    setOnsetSource({ kind: 'link', id: '0123456789abcdef' });
    const done = retainStemOnsets();
    await tick();
    const bad = linkTap();
    bad.node.connect.mockImplementation(() => { throw new Error('closed'); });
    fake.taps[0].resolve(bad);
    await tick();
    // A new source choice still gets through.
    setOnsetSource({ kind: 'link', id: 'fedcba9876543210' });
    await tick();
    expect(fake.taps).toHaveLength(2);
    fake.taps[1].resolve(linkTap());
    await tick();
    done();
  });

  it('does not open a tapped Link Audio channel again while it watches', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    setOnsetSource({ kind: 'link', id: '0123456789abcdef' });
    const done = retainStemOnsets();
    await tick();
    fake.taps[0].resolve(linkTap());
    await tick();
    // What the once-a-second watch does: follow the source again.
    setOnsetSource({ kind: 'link', id: '0123456789abcdef' });
    setOnsetSource({ kind: 'link', id: '0123456789abcdef' });
    await tick();
    expect(fake.taps).toHaveLength(1);
    done();
  });
});
