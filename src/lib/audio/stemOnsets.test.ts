/**
 * The stem onset detector on synthetic drum loops, scored numerically: each
 * hit class's precision and recall against where the hits really are, and
 * the bass and vocal levels following their parts.
 */
import { describe, expect, it } from 'vitest';
import { StemOnsetDetector, scoreHits } from './stemOnsets';

const SR = 48000;
/** The last 10 ms of a synthetic hit fade out, so cutting it off makes no click of its own. */
const fadeOut = (i: number, len: number) => Math.min(1, (len - i) / (SR * 0.01));

/** A seeded noise source, so every run is the same. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 31 - 1;
  };
}

interface Loop { audio: Float32Array; kicks: number[]; snares: number[]; hats: number[] }

/**
 * A loop at `bpm`: kick on 1 and 3 (plus an "and"), snare on 2 and 4, hats on
 * eighths with some sixteenths and ghost-quiet ones, a held bass line and,
 * optionally, a sung line; `swing` delays the off-beats.
 */
function makeLoop(opts: { bpm: number; bars: number; bass?: boolean; vocal?: boolean; seed?: number; swing?: number; gain?: number }): Loop {
  const beat = 60 / opts.bpm;
  const len = Math.ceil(opts.bars * 4 * beat * SR);
  const audio = new Float32Array(len);
  const noise = rng(opts.seed ?? 1);
  const g = opts.gain ?? 1;
  const kicks: number[] = [];
  const snares: number[] = [];
  const hats: number[] = [];
  const kick = (t: number, vel = 1) => {
    kicks.push(t);
    const at = Math.round(t * SR);
    let ph = 0;
    for (let i = 0; i < SR * 0.35 && at + i < len; i++) {
      const s = i / SR;
      const f = 50 + 90 * Math.exp(-s / 0.03);
      ph += (2 * Math.PI * f) / SR;
      audio[at + i] += fadeOut(i, SR * 0.35) * (g * vel * 0.8 * Math.sin(ph) * Math.exp(-s / 0.12) + g * vel * 0.15 * noise() * Math.exp(-s / 0.002));
    }
  };
  // Snare: a 200 Hz body and band-limited noise (a crude 1.5-5 kHz shaped by a one-pole pair).
  const snare = (t: number, vel = 1) => {
    snares.push(t);
    const at = Math.round(t * SR);
    let lp = 0;
    let hp = 0;
    for (let i = 0; i < SR * 0.25 && at + i < len; i++) {
      const s = i / SR;
      const n = noise();
      lp += 0.45 * (n - lp);
      hp += 0.08 * (lp - hp);
      // Low-passed noise less its lowest part: roughly 1-5 kHz.
      const band = lp - hp;
      audio[at + i] += fadeOut(i, SR * 0.25) * g * vel * (0.35 * Math.sin(2 * Math.PI * 200 * s) * Math.exp(-s / 0.05) + 0.45 * band * Math.exp(-s / 0.07));
    }
  };
  // Hat: noise high-passed hard (difference of noise), very short.
  const hat = (t: number, vel = 1) => {
    hats.push(t);
    const at = Math.round(t * SR);
    let prev = 0;
    let prev2 = 0;
    for (let i = 0; i < SR * 0.05 && at + i < len; i++) {
      const s = i / SR;
      const n = noise();
      const hp = n - 2 * prev + prev2;
      prev2 = prev;
      prev = n;
      audio[at + i] += g * vel * 0.18 * hp * Math.exp(-s / 0.015);
    }
  };
  const sw = (opts.swing ?? 0) * beat * 0.5;
  for (let bar = 0; bar < opts.bars; bar++) {
    const b0 = bar * 4 * beat;
    kick(b0);
    kick(b0 + 2 * beat);
    if (bar % 2) kick(b0 + 2.5 * beat + sw, 0.8);
    snare(b0 + beat);
    snare(b0 + 3 * beat);
    for (let e = 0; e < 8; e++) {
      const t = b0 + e * beat * 0.5 + (e % 2 ? sw : 0);
      // Hats under a kick or snare are masked: the truth leaves those out.
      const onDrum = e % 2 === 0;
      if (!onDrum) hat(t, e % 4 === 3 ? 1 : 0.7);
    }
  }
  if (opts.bass) {
    const notes = [55, 55, 73.4, 65.4];
    let ph = 0;
    for (let i = 0; i < len; i++) {
      const t = i / SR;
      const f = notes[Math.floor(t / (beat * 4)) % notes.length];
      ph += (2 * Math.PI * f) / SR;
      audio[i] += g * 0.25 * (Math.sin(ph) + 0.3 * Math.sin(2 * ph));
    }
  }
  if (opts.vocal) {
    let ph = 0;
    for (let i = 0; i < len; i++) {
      const t = i / SR;
      // Sung only in the second half; a saw-ish tone with vibrato, formants near 800 Hz and 1.2 kHz.
      if (t < len / SR / 2) continue;
      const f = 220 * (1 + 0.01 * Math.sin(2 * Math.PI * 5.5 * t));
      ph += (2 * Math.PI * f) / SR;
      audio[i] += g * 0.08 * (Math.sin(4 * ph) + 0.8 * Math.sin(5 * ph) + 0.5 * Math.sin(3 * ph));
    }
  }
  // Keep it under full scale.
  let peak = 0;
  for (const x of audio) peak = Math.max(peak, Math.abs(x));
  if (peak > 0.98) for (let i = 0; i < len; i++) audio[i] *= 0.98 / peak;
  return { audio, kicks, snares, hats };
}

function run(loop: Loop) {
  const d = new StemOnsetDetector(SR);
  const hits: number[][] = [[], [], []];
  d.onHit = (cls, time) => hits[cls].push(time);
  const levels: { t: number; bass: number; vocal: number }[] = [];
  for (let at = 0; at < loop.audio.length; at += 128) {
    const block = loop.audio.subarray(at, Math.min(loop.audio.length, at + 128));
    d.process(block, block, block.length);
    if ((at / 128) % 32 === 0) levels.push({ t: d.time, bass: d.values[3], vocal: d.values[4] });
  }
  return { hits, levels, d };
}

const report: Record<string, unknown> = {};

describe('stem onsets on synthetic drum loops', () => {
  it.each([
    { name: 'drums 120', bpm: 120, bars: 8 },
    { name: 'drums 174 with bass', bpm: 174, bars: 8, bass: true },
    { name: 'drums 90 swung, bass and vocal', bpm: 90, bars: 8, bass: true, vocal: true, swing: 0.3 },
    { name: 'drums 128 quiet (-20 dB)', bpm: 128, bars: 8, gain: 0.1 },
  ])('$name: kick, snare and hat precision and recall at least 0.9', (c) => {
    const loop = makeLoop({ ...c, seed: Number(process.env.ONSET_SEED) || 7 });
    const { hits } = run(loop);
    // A drum's latency is a hop or two: hits are scored within 30 ms.
    const k = scoreHits(hits[0], loop.kicks);
    const s = scoreHits(hits[1], loop.snares);
    const h = scoreHits(hits[2], loop.hats);
    report[c.name] = { kick: k, snare: s, hat: h };
    if (process.env.ONSET_DEBUG) {
      const f = (xs: number[]) => xs.filter((x) => x < Number(process.env.ONSET_DEBUG)).map((x) => x.toFixed(3)).join(' ');
      process.stdout.write(`DBG ${c.name}\n kick T ${f(loop.kicks)}\n kick D ${f(hits[0])}\n snr T ${f(loop.snares)}\n snr D ${f(hits[1])}\n hat T ${f(loop.hats)}\n hat D ${f(hits[2])}\n`);
    }
    process.stdout.write(`ONSETS ${c.name} ${JSON.stringify({ kick: [k.precision, k.recall], snare: [s.precision, s.recall], hat: [h.precision, h.recall] })}\n`);
    for (const r of [k, s, h]) {
      expect(r.precision).toBeGreaterThanOrEqual(0.9);
      expect(r.recall).toBeGreaterThanOrEqual(0.9);
    }
  });

  it('bass and vocal are levels that follow their parts', () => {
    const loop = makeLoop({ bpm: 90, bars: 8, bass: true, vocal: true, seed: 3 });
    const { levels } = run(loop);
    const half = loop.audio.length / SR / 2;
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
    const vocalBefore = mean(levels.filter((l) => l.t > 1 && l.t < half - 0.5).map((l) => l.vocal));
    const vocalAfter = mean(levels.filter((l) => l.t > half + 0.5).map((l) => l.vocal));
    const drumsOnly = run(makeLoop({ bpm: 90, bars: 8, seed: 3 })).levels;
    const bassWith = mean(levels.filter((l) => l.t > 1).map((l) => l.bass));
    const bassWithout = mean(drumsOnly.filter((l) => l.t > 1).map((l) => l.bass));
    process.stdout.write(`ONSETS levels ${JSON.stringify({ vocalBefore, vocalAfter, bassWith, bassWithout })}\n`);
    expect(vocalAfter).toBeGreaterThan(vocalBefore + 0.1);
    expect(bassWith).toBeGreaterThan(bassWithout + 0.1);
  });

  it('silence fires nothing, and a held tone fires nothing once it has come in', () => {
    const d = new StemOnsetDetector(SR);
    const buf = new Float32Array(SR * 4);
    d.process(buf, buf);
    expect(Array.from(d.counts)).toEqual([0, 0, 0]);
    // Its entrance may count (a stab is an attack); holding it does not.
    for (let i = 0; i < buf.length; i++) buf[i] = 0.3 * Math.min(1, i / (SR * 0.1)) * Math.sin((2 * Math.PI * 440 * i) / SR);
    d.process(buf.subarray(0, SR / 2), buf.subarray(0, SR / 2));
    const after = Array.from(d.counts);
    d.process(buf.subarray(SR / 2), buf.subarray(SR / 2));
    expect(Array.from(d.counts)).toEqual(after);
  });
});
