import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

vi.mock('../stores/launchClock', () => ({
  launchClockPosition: () => ({ beat: 0, beatMs: 500 }),
  launchClockTempo: () => 120,
  resyncLaunchClock: () => true,
}));

import { musicStudio } from './musicStudioStore';
import { _resetStationForTests, attachLoopStation, clearLoopTrack, loadUserLoopToTrack, resetLoopStation } from './loopStation';
import { memoryBackend, saveUserLoop, setUserLoopsBackend } from './userLoops';
import type { AudioLoopTracks, DecodedLoop } from './audioLoopTracks';

/** An audio engine whose decodes finish only when the test releases them. */
function heldEngine() {
  const layers: Array<Array<[Float32Array, Float32Array]>> = Array.from({ length: 8 }, () => []);
  const pending: Array<{ wav: Uint8Array; release: () => void }> = [];
  const installs: Array<{ track: number; tag: number }> = [];
  const e = {
    onLayersChanged: null as ((i: number) => void) | null,
    layersOf: (i: number) => (layers[i].length ? { layers: layers[i], bars: 2, beatMs: 500, originBeat: 0, sampleRate: 48000 } : null),
    restoreLayers: (i: number, l: Array<[Float32Array, Float32Array]>) => { layers[i] = l; },
    layerCount: (i: number) => layers[i].length,
    info: (i: number) => ({ bars: 2, originBeat: 0, layers: layers[i].length, redo: 0 }),
    canRecord: () => true, state: () => 'stopped', peaks: () => [], setLevel: () => {}, sampleRate: () => 48000,
    clear: (i: number) => { layers[i] = []; },
    clearAll: () => { for (let i = 0; i < 8; i++) layers[i] = []; },
    play: () => true, stop: () => {}, start: () => true,
    decode: (wav: Uint8Array) => new Promise<DecodedLoop | null>((resolve) => {
      pending.push({ wav, release: () => resolve({ left: new Float32Array([wav[0]]), right: new Float32Array([wav[0]]), durationSeconds: 4 }) });
    }),
    install: (i: number, d: DecodedLoop) => { layers[i] = [[d.left, d.right]]; installs.push({ track: i, tag: d.left[0] }); },
    // The engine's one-call form, decode then install, as the real engine does.
    load: async (i: number, wav: Uint8Array) => { const d = await e.decode(wav); if (!d) return false; e.install(i, d); return true; },
  };
  return { e, pending, installs, layers };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

async function audioLoop(tag: number): Promise<string> {
  return saveUserLoop({ kind: 'audio', name: `Take ${tag}`, bars: 2, beats: 8, bpm: 120, key: null, instrument: null, notes: [], createdAt: Date.now() }, new Uint8Array([tag, 0, 0, 0]));
}

describe('loading a saved audio loop races nothing newer', () => {
  let h: ReturnType<typeof heldEngine>;
  let audioTrack = -1;

  beforeEach(() => {
    _resetStationForTests();
    musicStudio.hydrate(null);
    setUserLoopsBackend(memoryBackend(null));
    h = heldEngine();
    attachLoopStation({ send: () => {}, now: () => 0, click: () => {}, played: () => [], clockBusy: () => false, wake: () => {}, audioTracks: () => h.e as unknown as AudioLoopTracks });
    audioTrack = get(musicStudio).loopStation.tracks.findIndex((t) => t.kind === 'audio');
    expect(audioTrack).toBeGreaterThanOrEqual(0);
  });

  it('a second load while the first decodes takes another track, and both land', async () => {
    const [a, b] = [await audioLoop(1), await audioLoop(2)];
    const loadA = loadUserLoopToTrack(a, audioTrack);
    await settle();
    const loadB = loadUserLoopToTrack(b, audioTrack);
    await settle();
    expect(h.pending).toHaveLength(2);
    h.pending[1].release(); // B completes first…
    const trackB = await loadB;
    h.pending[0].release(); // …then A.
    const trackA = await loadA;
    expect(trackA).toBe(audioTrack);
    expect(trackB).not.toBe(audioTrack);
    expect(h.layers[trackB][0][0][0]).toBe(2);
    expect(h.layers[trackA][0][0][0]).toBe(1);
  });

  it('a decode that finishes after Clear or a new project does not touch the track', async () => {
    const a = await audioLoop(1);
    const load = loadUserLoopToTrack(a, audioTrack);
    await settle();
    clearLoopTrack(audioTrack);
    // Something newer now lives on the track.
    h.layers[audioTrack] = [[new Float32Array([9]), new Float32Array([9])]];
    h.pending[0].release();
    expect(await load).toBe(-1);
    expect(h.installs).toHaveLength(0);
    expect(h.layers[audioTrack][0][0][0]).toBe(9);

    const again = loadUserLoopToTrack(a, audioTrack + 1 < 8 ? audioTrack : audioTrack);
    await settle();
    resetLoopStation();
    h.pending[1].release();
    expect(await again).toBe(-1);
    expect(h.installs).toHaveLength(0);
  });
});
