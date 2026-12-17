/**
 * Engines at rest: once nothing plays and the echoes have died under the
 * floor, an engine empties its effects (no denormal tails left decaying) and
 * skips its blocks; the next note wakes it as if nothing happened. A clip's
 * own engine that has gone to sleep is let go by the host.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DrumEngine, TAIL_FLOOR, TAIL_SLEEP_SECONDS, ToneEngine } from './toneDsp';
import { kitById } from './kits';
import { toneById } from './tones';
import type { ToneMessage, ToneWorkletMessage } from './toneTypes';

// The voices use Math.random (slop, noise): a seeded sequence, restarted per note, so two runs can be compared.
let seed = 0;
function reseed(): void {
  seed = 0x5eed;
}
beforeEach(() => {
  reseed();
  vi.spyOn(Math, 'random').mockImplementation(() => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  });
});
afterEach(() => { vi.restoreAllMocks(); });

const SR = 48000;
const BLOCK = 128;
const tweak = { tune: 0.5, tone: 0.5, level: 1, decay: 0.5, drive: 0.5 };

/** Render `seconds` in blocks; the peak, and the time it went to sleep (null if it did not). */
function run(engine: ToneEngine | DrumEngine, from: number, seconds: number) {
  const L = new Float32Array(BLOCK);
  const R = new Float32Array(BLOCK);
  let peak = 0;
  let slept: number | null = null;
  let lastLoud = from;
  for (let b = 0; b < Math.ceil((seconds * SR) / BLOCK); b++) {
    const now = from + (b * BLOCK) / SR;
    L.fill(0);
    R.fill(0);
    engine.process(L, R, BLOCK, now);
    for (let i = 0; i < BLOCK; i++) {
      const x = Math.max(Math.abs(L[i]), Math.abs(R[i]));
      peak = Math.max(peak, x);
      if (x >= TAIL_FLOOR) lastLoud = now + i / SR;
      // A subnormal float32 left in the output is a tail that should have been flushed.
      if (x !== 0 && x < 1.2e-38) throw new Error('subnormal output');
    }
    if (slept === null && engine.asleep) slept = now;
  }
  return { peak, slept, lastLoud };
}

describe('an engine at rest', () => {
  it('lets a long dub echo ring out in full, then sleeps, and a new note plays as before', () => {
    const tone = toneById('keys.sound-return')!;
    const play = (e: ToneEngine, at: number) => {
      reseed();
      e.message({ t: 'on', note: 60, vel: 0.9, at }, at);
      e.message({ t: 'off', note: 60, at: at + 0.3 }, at);
    };
    const fresh = () => {
      const e = new ToneEngine(SR);
      e.message({ t: 'tempo', bpm: 97 }, 0);
      e.message({ t: 'patch', patch: tone.patch }, 0);
      return e;
    };
    const e = fresh();
    play(e, 0);
    const first = run(e, 0, 60);
    expect(first.peak).toBeGreaterThan(0.01);
    // It sleeps only after the echo has stayed under the floor for the whole window.
    expect(first.slept).not.toBeNull();
    expect(first.slept! - first.lastLoud).toBeGreaterThanOrEqual(TAIL_SLEEP_SECONDS - 0.01);
    expect(e.busy).toBe(false);
    // Woken by the next note, it plays as loud as an engine that never slept.
    play(e, 60);
    const again = run(e, 60, 1);
    const ref = fresh();
    play(ref, 0);
    const once = run(ref, 0, 1);
    expect(e.asleep).toBe(false);
    // (Oscillator and LFO phases run on between notes, so the level is close, not equal.)
    expect(again.peak).toBeGreaterThan(once.peak * 0.7);
    expect(again.peak).toBeLessThan(once.peak * 1.3);
  });

  it('sleeps a live kit once its room and tape echo are gone', () => {
    const e = new DrumEngine(SR);
    e.message({ t: 'kit', kit: kitById('kit.veranda')! }, 0);
    e.message({ t: 'tempo', bpm: 90 }, 0);
    e.message({ t: 'hit', slot: 6, vel: 1, at: 0, tweak }, 0);
    const r = run(e, 0, 40);
    expect(r.peak).toBeGreaterThan(0.01);
    expect(r.slept).not.toBeNull();
    expect(r.slept! - r.lastLoud).toBeGreaterThanOrEqual(TAIL_SLEEP_SECONDS - 0.01);
    e.message({ t: 'hit', slot: 0, vel: 1, at: 40, tweak }, 40);
    expect(run(e, 40, 0.5).peak).toBeGreaterThan(0.01);
  });

  it('never sleeps while a note is held, however quiet', () => {
    const e = new ToneEngine(SR);
    e.message({ t: 'patch', patch: toneById('keys.sound-return')!.patch }, 0);
    e.message({ t: 'on', note: 60, vel: 0.01, at: 0 }, 0);
    expect(run(e, 0, 6).slept).toBeNull();
  });
});

describe('clip engines on the host', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  function host() {
    const made: Array<{ posted: ToneMessage[]; disconnected: boolean; port: { onmessage: ((e: MessageEvent<ToneWorkletMessage>) => void) | null; postMessage(m: ToneMessage): void } }> = [];
    vi.stubGlobal('AudioWorkletNode', class {
      posted: ToneMessage[] = [];
      disconnected = false;
      port = { onmessage: null as ((e: MessageEvent<ToneWorkletMessage>) => void) | null, postMessage: (m: ToneMessage) => { this.posted.push(m); } };
      constructor() { made.push(this as never); }
      connect() {}
      disconnect() { this.disconnected = true; }
    });
    return made;
  }

  it('lets go of a clip engine that reports asleep with nothing sent since, and makes a fresh one for the next note', async () => {
    const made = host();
    const { ToneHost } = await import('./toneHost');
    const ctx = { audioWorklet: { addModule: async () => {} } } as unknown as AudioContext;
    const out = {} as AudioNode;
    const h = new ToneHost(ctx, { synth: out, keys: out, drums: out, machine: out });
    (h as unknown as { loaded: boolean }).loaded = true;
    const patch = toneById('keys.sound-return')!.patch;
    const asleep = (i: number) => made[i].port.onmessage!({ data: { t: 'asleep', seen: made[i].posted.length } } as MessageEvent<ToneWorkletMessage>);

    expect(h.clipNote('keys.sound-return', patch, 'keys', out, { t: 'on', note: 60, vel: 1, at: 0 })).toBe(true);
    expect(h.clipNote('keys.sound-return', patch, 'keys', out, { t: 'off', note: 60, at: 1 })).toBe(true);
    expect(h.clipEngines).toBe(1);
    // A report from before the last message is stale: the engine stays.
    made[0].port.onmessage!({ data: { t: 'asleep', seen: made[0].posted.length - 1 } } as MessageEvent<ToneWorkletMessage>);
    expect(h.clipEngines).toBe(1);
    asleep(0);
    expect(h.clipEngines).toBe(0);
    expect(made[0].disconnected).toBe(true);
    expect(made[0].posted.at(-1)).toEqual({ t: 'dispose' });
    // A late note-off for it has nothing to stop and goes nowhere else.
    expect(h.clipNote('keys.sound-return', patch, 'keys', out, { t: 'off', note: 60, at: 2 })).toBe(true);
    // Auditioning many tones leaves only the ones still sounding.
    for (let i = 0; i < 12; i++) h.clipNote(`tone.${i}`, patch, 'keys', out, { t: 'on', note: 60, vel: 1, at: 3 });
    expect(h.clipEngines).toBe(12);
    for (let i = 1; i < made.length; i++) asleep(i);
    expect(h.clipEngines).toBe(0);
    // The next note gets a fresh engine with its patch.
    expect(h.clipNote('keys.sound-return', patch, 'keys', out, { t: 'on', note: 62, vel: 1, at: 4 })).toBe(true);
    expect(made.at(-1)!.posted.map((m) => m.t)).toEqual(['tempo', 'patch', 'on']);
  });
});

describe('a new song coming in', () => {
  const tone = toneById('keys.sound-return')!;
  const engine = (bpm: number) => {
    const e = new ToneEngine(SR);
    e.message({ t: 'tempo', bpm }, 0);
    e.message({ t: 'patch', patch: tone.patch }, 0);
    e.message({ t: 'on', note: 60, vel: 0.9, at: 0 }, 0);
    e.message({ t: 'off', note: 60, at: 0.3 }, 0);
    return e;
  };
  /** Mono samples of `seconds` from `from`. */
  const take = (e: ToneEngine, from: number, seconds: number, at?: (now: number) => void) => {
    const out = new Float32Array(Math.ceil((seconds * SR) / BLOCK) * BLOCK);
    const L = new Float32Array(BLOCK);
    const R = new Float32Array(BLOCK);
    for (let b = 0; b < out.length / BLOCK; b++) {
      const now = from + (b * BLOCK) / SR;
      at?.(now);
      L.fill(0);
      R.fill(0);
      e.process(L, R, BLOCK, now);
      out.set(L, b * BLOCK);
    }
    return out;
  };
  const peak = (x: Float32Array, a = 0, b = x.length) => x.subarray(a, b).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const jump = (x: Float32Array, a: number, b: number) => {
    let m = 0;
    for (let i = Math.max(1, a); i < b; i++) m = Math.max(m, Math.abs(x[i] - x[i - 1]));
    return m;
  };

  it('fades the old echo out where it comes in, while what it plays still echoes', () => {
    const ringing = engine(97);
    take(ringing, 0, 2);
    const faded = engine(97);
    take(faded, 0, 2);
    faded.message({ t: 'tails', at: 2 }, 2);
    faded.message({ t: 'on', note: 67, vel: 0.9, at: 3 }, 2);
    faded.message({ t: 'off', note: 67, at: 3.05 }, 2);
    const after = take(faded, 2, 2.6);
    // Without a fade the old chord still rings most of a second on; with it, it is gone
    // (the short spring settles too) before the new note.
    const gone = [Math.round(0.75 * SR), Math.round(0.98 * SR)] as const;
    expect(peak(take(ringing, 2, 1), ...gone)).toBeGreaterThan(0.002);
    expect(peak(after, ...gone)).toBeLessThan(1e-4);
    // The new note's echoes (3/4 of a beat at 97 BPM, about 0.46 s apart) still come back.
    const echo = Math.round((3.05 + 0.46 + 0.1 - 2) * SR);
    expect(peak(after, echo, echo + Math.round(0.3 * SR))).toBeGreaterThan(0.005);
  });

  it('fades a live kit\'s tape echo out the same way', () => {
    const kit = () => {
      const e = new DrumEngine(SR);
      e.message({ t: 'kit', kit: kitById('kit.veranda')! }, 0);
      e.message({ t: 'tempo', bpm: 90 }, 0);
      e.message({ t: 'hit', slot: 6, vel: 1, at: 0, tweak }, 0);
      return e;
    };
    const ringing = kit();
    const faded = kit();
    run(ringing, 0, 1);
    run(faded, 0, 1);
    faded.message({ t: 'tails', at: 1 }, 1);
    run(faded, 1, 0.5);
    run(ringing, 1, 0.5);
    expect(run(ringing, 1.5, 1).peak).toBeGreaterThan(0.002);
    expect(run(faded, 1.5, 1).peak).toBeLessThan(1e-4);
  });

  it('moves the echo to a new tempo with no click', () => {
    const e = engine(97);
    take(e, 0, 1.2);
    let changed = false;
    const x = take(e, 1.2, 0.4, (now) => {
      if (!changed && now >= 1.4) {
        changed = true;
        e.message({ t: 'tempo', bpm: 140 }, now);
      }
    });
    const at = Math.round(0.2 * SR);
    const before = jump(x, 0, at);
    expect(jump(x, at, at + Math.round(0.05 * SR))).toBeLessThan(before * 1.5);
  });
});
