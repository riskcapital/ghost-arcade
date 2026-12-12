import { beforeEach, describe, expect, it, vi } from 'vitest';

const rt = vi.hoisted(() => ({
  shots: [] as any[], on: [] as any[], off: [] as any[], silenced: 0, usable: true,
}));
vi.mock('../addons/addonAccess', () => ({ addonUsable: () => rt.usable }));
vi.mock('../stores/historyHooks', () => ({ runAsAutomation: (fn: () => unknown) => fn() }));
vi.mock('../music/musicRuntime', () => ({
  playAgentShot: (...a: unknown[]) => rt.shots.push(a),
  playNote: (...a: unknown[]) => rt.on.push(a),
  releaseNote: (...a: unknown[]) => rt.off.push(a),
  studioAudio: () => ({ silenceAgentShots: () => { rt.silenced += 1; }, decode: async () => ({ duration: 3 }) }),
}));
vi.mock('../music/musicStudioStore', async () => {
  const { writable } = await import('svelte/store');
  return { musicStudio: writable({ key: { root: 2, scale: 'dorian' } }) };
});

import { agentShot, loopbackUrl, playAudioLab } from './agentAudio';

beforeEach(() => { rt.shots.length = rt.on.length = rt.off.length = 0; rt.silenced = 0; rt.usable = true; });

describe('play_audio_lab', () => {
  it('needs Audio Lab unlocked', async () => {
    rt.usable = false;
    expect((await playAudioLab({ dub: { sound: 'boom' } })).text).toMatch(/locked/);
    expect(rt.shots).toEqual([]);
  });

  it('fires a designed shot on the agent\'s own slot, within safe limits', async () => {
    await playAudioLab({ slot: 2, dub: { sound: 'thunder', echo: 'spring', every: '1/2', feedback: 5, pitch: -90, level: 9 } });
    const [slot, shot] = rt.shots[0];
    expect(slot).toBe(2);
    expect(shot).toMatchObject({ source: 'thunder', echo: 'spring', division: '1/2', feedback: 0.9, pitch: -24, level: 0.8, hold: false });
    expect(agentShot({ sound: 'kazoo' })).toMatch(/one of/);
  });

  it('throws the end of a recording from this machine only', async () => {
    expect(loopbackUrl('http://127.0.0.1:8765/tts/a.wav')).toBeTruthy();
    expect(loopbackUrl('http://127.0.0.1.evil.com/a.wav')).toBeNull();
    expect(loopbackUrl('https://example.com/a.wav')).toBeNull();
    vi.stubGlobal('fetch', async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }));
    await playAudioLab({ voiceUrl: 'http://127.0.0.1:8765/tts/a.wav', dub: { seconds: 1, pitch: -5 } });
    expect(rt.shots[0][3]).toMatchObject({ seconds: 1, from: 2 });
  });

  it('lets every note go by itself, and all of them on stop', async () => {
    vi.useFakeTimers();
    await playAudioLab({ note: { instrument: 'dubbass', pitch: 0, seconds: 1 } });
    expect(rt.on).toHaveLength(1);
    vi.advanceTimersByTime(1001);
    expect(rt.off).toHaveLength(1);
    await playAudioLab({ note: { instrument: 'siren', pitch: 1, seconds: 12 } });
    await playAudioLab({ stop: true });
    expect(rt.off).toHaveLength(2);
    expect(rt.silenced).toBe(1);
    vi.useRealTimers();
  });
});
