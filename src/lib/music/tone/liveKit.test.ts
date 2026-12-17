import { expect, it } from 'vitest';
import { DrumEngine, ToneEngine } from './toneDsp';
import { kitById } from './kits';
import { stroke } from './hits/pocket';
import { toneById } from './tones';

const tweak = { tune: 0.5, tone: 0.5, level: 1, decay: 0.5, drive: 0.5 };

it('plays a different acoustic stroke on ghosts and accents', () => {
  for (const slot of [0, 1, 3, 5]) {
    const quiet = stroke(slot, 0.28, 'kit.splice');
    const loud = stroke(slot, 1, 'kit.splice');
    expect(quiet).not.toBe(loud);
    expect(quiet.some((x) => x !== 0) && loud.some((x) => x !== 0)).toBe(true);
  }
});

it.each([44100, 48000])('keeps the drum room stereo, the tape send selective and kill silent at %i', (sr) => {
  function run(vel: number) {
    const engine = new DrumEngine(sr);
    engine.message({ t: 'kit', kit: kitById('kit.veranda')! }, 0);
    engine.message({ t: 'tempo', bpm: 90 }, 0);
    engine.message({ t: 'hit', slot: 6, vel, at: 0, tweak }, 0);
    const l = new Float32Array(sr),
      r = new Float32Array(sr);
    engine.process(l, r, sr, 0);
    expect(l.every(Number.isFinite) && r.every(Number.isFinite)).toBe(true);
    expect(l.some((x, i) => Math.abs(x - r[i]) > 0.001)).toBe(true);
    const energy = l.slice(sr * 0.5, sr * 0.6).reduce((s, x) => s + x * x, 0);
    engine.message({ t: 'panic', flush: true }, 1);
    l.fill(0);
    r.fill(0);
    engine.process(l, r, sr, 1);
    expect(l.every((x) => x === 0) && r.every((x) => x === 0)).toBe(true);
    return energy;
  }
  expect(run(1)).toBeGreaterThan(0.01);
  expect(run(0.8)).toBeLessThan(0.00001);
});

it('the spring return decays and flush removes its tail', () => {
  const sr = 48000;
  const e = new ToneEngine(sr);
  e.message({ t: 'patch', patch: toneById('keys.sound-chop')!.patch }, 0);
  e.message({ t: 'on', note: 63, vel: 1, at: 0 }, 0);
  e.message({ t: 'off', note: 63, at: 0.06 }, 0);
  const l = new Float32Array(sr),
    r = new Float32Array(sr);
  e.process(l, r, sr, 0);
  const tail = l.slice(9600, 16800).reduce((s, x) => s + x * x, 0);
  expect(tail).toBeGreaterThan(1e-7);
  expect(l.slice(-7200).reduce((s, x) => s + x * x, 0)).toBeLessThan(tail * 0.01);
  e.message({ t: 'panic', flush: true }, 1);
  l.fill(0);
  r.fill(0);
  e.process(l, r, sr, 1);
  expect(l.every((x) => x === 0) && r.every((x) => x === 0)).toBe(true);
});
