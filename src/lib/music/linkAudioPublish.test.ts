import { describe, expect, it, vi } from 'vitest';
import { writable } from 'svelte/store';
import { createLinkAudioPublisher, cleanChannelName, publishStatusLabel, DEFAULT_LINK_AUDIO_CHANNEL } from './linkAudioPublish';

vi.mock('$lib/bridge', () => ({ isElectron: false, getRawElectronApi: () => null, invoke: async () => ({ ok: false }) }));

function rig() {
  const linkOn = writable(false);
  let master: object = { id: 1 };
  const ctx = {} as AudioContext;
  const opened: { node: object; name: string; stopped: boolean; renamed: string[]; sent: number }[] = [];
  const open = vi.fn(async (_ctx: AudioContext, node: AudioNode, name: string) => {
    const o = { node, name, stopped: false, renamed: [] as string[], sent: 0 };
    opened.push(o);
    return { rename: (n: string) => o.renamed.push(n), stats: () => ({ sent: o.sent, idle: 0 }), stop: () => { o.stopped = true; } };
  });
  const pub = createLinkAudioPublisher(
    { master: () => ({ ctx, node: master as AudioNode }), current: () => master as AudioNode },
    { open: open as any, linkAudioOn: linkOn },
  );
  return { pub, linkOn, open, opened, swap: () => { master = { id: 2 }; } };
}
const state = (p: { subscribe: (fn: (v: any) => void) => () => void }) => { let v: any; p.subscribe((x) => (v = x))(); return v; };

describe('Publish to Link Audio', () => {
  it('waits for Link Audio, publishes the master under its name, stops when either goes off', async () => {
    const { pub, linkOn, open, opened } = rig();
    await pub.setOn(true);
    expect(state(pub).status).toBe('waiting');
    expect(open).not.toHaveBeenCalled();
    linkOn.set(true);
    await vi.waitFor(() => expect(opened.length).toBe(1));
    expect(opened[0].name).toBe(DEFAULT_LINK_AUDIO_CHANNEL);
    await vi.waitFor(() => expect(state(pub).status).toBe('idle'));
    linkOn.set(false);
    await vi.waitFor(() => expect(opened[0].stopped).toBe(true));
    expect(state(pub).status).toBe('waiting');
    // Link Audio back on: published again by itself.
    linkOn.set(true);
    await vi.waitFor(() => expect(opened.length).toBe(2));
    await pub.setOn(false);
    expect(opened[1].stopped).toBe(true);
    expect(state(pub).status).toBe('off');
    pub.dispose();
  });

  it('renames in place, follows a rebuilt Audio Lab graph, and reports listening from the stats', async () => {
    vi.useFakeTimers();
    try {
      const { pub, linkOn, opened, swap } = rig();
      linkOn.set(true);
      await pub.setOn(true);
      expect(opened.length).toBe(1);
      pub.setName('  Set   B  ');
      expect(opened[0].renamed).toEqual(['Set B']);
      opened[0].sent = 3;
      await vi.advanceTimersByTimeAsync(1000);
      expect(state(pub).status).toBe('listening');
      await vi.advanceTimersByTimeAsync(1000);
      expect(state(pub).status).toBe('idle');
      swap();
      await vi.advanceTimersByTimeAsync(1000);
      expect(opened[0].stopped).toBe(true);
      expect(opened.length).toBe(2);
      expect(opened[1].name).toBe('Set B');
      pub.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('names and status words', () => {
    expect(cleanChannelName('')).toBe(DEFAULT_LINK_AUDIO_CHANNEL);
    expect(cleanChannelName('x'.repeat(100)).length).toBe(64);
    expect(publishStatusLabel({ status: 'listening', error: null })).toBe('Published · listening');
    expect(publishStatusLabel({ status: 'error', error: 'nope' })).toBe('nope');
  });
});
