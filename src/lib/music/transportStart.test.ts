/**
 * The studio's transport started for a beat, as a Link session start does:
 * nothing plays before it, a start just gone plays its downbeat at once, and
 * a start that only brings back what Stop stopped never starts a beat.
 */

import { beforeAll, describe, expect, it, vi } from 'vitest';

const drums: number[] = [];
const pitches: number[] = [];
vi.mock('./audioEngine', () => {
  class MusicAudioEngine {
    constructor() {
      return new Proxy(this, {
        get: (_t, prop) => (...args: unknown[]) => {
          const ev = args[0] as { instrument?: string; type?: string; time?: number; note?: number } | undefined;
          if (prop === 'play' && ev?.instrument === 'drums' && ev.type === 'on') { drums.push(ev.time ?? 0); pitches.push(ev.note!); }
          return 0;
        },
      });
    }
  }
  return { MusicAudioEngine };
});

const clock = { beat: 13, beatMs: 500 };
vi.mock('../stores/launchClock', async (orig) => ({
  ...(await orig<typeof import('../stores/launchClock')>()),
  launchClockPosition: () => ({ ...clock }),
  launchClockTempo: () => 120,
  launchClockFollowsLink: () => false,
}));

let runtime: typeof import('./musicRuntime');
let store: typeof import('./musicStudioStore');

beforeAll(async () => {
  const storage = new Map<string, string>();
  const g = globalThis as any;
  g.localStorage = { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v), removeItem: () => {}, clear: () => {}, key: () => null, length: 0 };
  const el = (): any => ({ style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' }, dataset: {}, classList: { add() {}, remove() {}, contains: () => false, toggle() {} }, setAttribute() {}, removeAttribute() {}, getAttribute: () => null, appendChild: (c: any) => c, removeChild: (c: any) => c, addEventListener() {}, removeEventListener() {}, querySelector: () => null, querySelectorAll: () => [], getContext: () => null });
  g.document = { documentElement: el(), body: el(), head: el(), createElement: () => el(), querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, addEventListener() {}, removeEventListener() {}, visibilityState: 'visible' };
  g.window = globalThis;
  g.dispatchEvent = () => true;
  g.addEventListener = () => {};
  g.removeEventListener = () => {};
  g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  g.requestAnimationFrame = () => 0;
  g.cancelAnimationFrame = () => {};
  runtime = await import('./musicRuntime');
  store = await import('./musicStudioStore');
  store.musicStudio.open();
  store.musicStudio.setSet('berlin');
});

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('a transport start for a beat', () => {
  it('plays nothing before a start still to come, then comes in on it', async () => {
    drums.length = 0;
    clock.beat = 13;
    runtime.startSequencer(16);
    await wait(80);
    expect(drums).toEqual([]);
    // Just before beat 16 its downbeat is scheduled for 16, not earlier.
    clock.beat = 15.96;
    await wait(80);
    expect(drums.length).toBeGreaterThan(0);
    expect(Math.min(...drums)).toBeCloseTo(((16 - 15.96) * clock.beatMs) / 1000, 6);
    runtime.stopSequencer();
  });

  it('a start heard just after its beat plays the downbeat at once, not a bar later', async () => {
    drums.length = 0;
    clock.beat = 32.03;
    runtime.startSequencer(32);
    await wait(80);
    // Due at 32, gone already: it goes out now (time 0 is "now" here).
    expect(drums[0]).toBe(0);
    runtime.stopSequencer();
  });

  it('bringing back what Stop stopped never starts a beat by itself', async () => {
    runtime.killAll();
    expect(runtime.studioTransportPlaying()).toBe(false);
    runtime.playAll({ atBeat: 40, resumeOnly: true });
    expect(runtime.studioTransportPlaying()).toBe(false);
    // What Stop stopped comes back on the bar given.
    clock.beat = 41;
    runtime.startSequencer();
    expect(runtime.studioTransportPlaying()).toBe(true);
    runtime.stopAll();
    expect(runtime.studioTransportPlaying()).toBe(false);
    drums.length = 0;
    clock.beat = 45;
    runtime.playAll({ atBeat: 48, resumeOnly: true });
    expect(runtime.studioTransportPlaying()).toBe(true);
    await wait(80);
    expect(drums).toEqual([]);
    runtime.killAll();
  });
});


it('launches drum bar one with the keys and switches inside the audio lookahead without editing the prior row', async () => {
  const { createPattern } = await import('./drumPattern');
  const { DRUM_NOTES } = await import('./noteEvents');
  const { get } = await import('svelte/store');
  const a = createPattern(128);
  a.tracks.kick[0] = 1;
  a.tracks.rim[16] = 1;
  const b = createPattern(128);
  b.tracks.snare[0] = 1;
  store.musicStudio.setSessionClip('beats', 0, { kind: 'beat', id: 'first', name: 'A', pattern: a });
  store.musicStudio.setSessionClip('beats', 1, { kind: 'beat', id: 'second', name: 'B', pattern: b });
  runtime.killAll();
  pitches.length = 0;
  clock.beat = 52;
  runtime.launchRow(0);
  await wait(55);
  expect(pitches).toEqual([DRUM_NOTES.kick]);
  clock.beat = 55;
  runtime.launchRow(1);
  clock.beat = 55.88;
  await wait(55);
  expect(pitches).toEqual([DRUM_NOTES.kick, DRUM_NOTES.snare]);
  clock.beat = 56.03;
  await wait(55);
  expect(runtime.clipPosition('second')).toBeCloseTo(.03);
  expect(pitches).toHaveLength(2);
  expect(get(store.musicStudio).session.beats[0]).toMatchObject({pattern:a});
  runtime.killAll();
});

it('a row launched from idle mid-bar joins from the press: nothing from before it piles up at once', async () => {
  const { createPattern } = await import('./drumPattern');
  const { DRUM_NOTES } = await import('./noteEvents');
  const p = createPattern(16);
  // Bar-relative beat 1.75 (just before the press) and beat 2 (just after).
  p.tracks.kick[7] = 1;
  p.tracks.snare[8] = 1;
  store.musicStudio.setSessionClip('beats', 2, { kind: 'beat', id: 'mid', name: 'Mid', pattern: p });
  runtime.killAll();
  drums.length = 0;
  pitches.length = 0;
  clock.beat = 61.9;
  runtime.launchRow(2);
  await wait(55);
  // The kick at 61.75 is gone; only the snare due at 62 is heard, on its beat.
  expect(pitches).toEqual([DRUM_NOTES.snare]);
  expect(drums[0]).toBeCloseTo(((62 - 61.9) * clock.beatMs) / 1000, 6);
  // The row still sits on the bar grid: its pattern counts from the bar line.
  expect(runtime.clipPosition('mid')).toBeCloseTo(1.9);
  runtime.killAll();
});
