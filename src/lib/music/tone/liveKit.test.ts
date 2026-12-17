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

/** Echo energy 0.5-0.6 s after one rim on veranda (the tape repeat lands there at 90 BPM). */
function rimEcho(opts: { vel: number; played?: boolean; kit?: Parameters<DrumEngine['message']>[0] & { t: 'kit' } }): number {
  const sr = 48000;
  const engine = new DrumEngine(sr);
  engine.message(opts.kit ?? { t: 'kit', kit: kitById('kit.veranda')! }, 0);
  engine.message({ t: 'tempo', bpm: 90 }, 0);
  engine.message({ t: 'hit', slot: 6, vel: opts.vel, at: 0, tweak, ...(opts.played ? { played: true } : {}) }, 0);
  const l = new Float32Array(sr),
    r = new Float32Array(sr);
  engine.process(l, r, sr, 0);
  return l.slice(sr * 0.5, sr * 0.6).reduce((s, x) => s + x * x, 0);
}

it('veranda: a rim played at a normal click (0.8) throws the dub echo; a pattern rim needs its accent', () => {
  expect(rimEcho({ vel: 0.8, played: true })).toBeGreaterThan(0.01);
  // The demo sets' rims (0.76-0.88, sends written as 1) sound exactly as before.
  for (const vel of [0.76, 0.81, 0.84, 0.88]) expect(rimEcho({ vel })).toBeLessThan(0.00001);
  expect(rimEcho({ vel: 1 })).toBeGreaterThan(0.01);
  // Too soft, even played.
  expect(rimEcho({ vel: 0.5, played: true })).toBeLessThan(0.00001);
});

it('the send rules: toms always, rims by accent or played strength, scaled by the echo level', async () => {
  const { rimTomSend } = await import('./toneDsp');
  const live = { room: 0.3, crush: 0.4, echo: true };
  expect(rimTomSend(live, 'tom', 0.2, false)).toBeCloseTo(0.86);
  expect(rimTomSend(live, 'rim', 0.95, false)).toBe(0);
  expect(rimTomSend(live, 'rim', 0.96, false)).toBeCloseTo(0.94);
  expect(rimTomSend(live, 'rim', 0.78, true)).toBeCloseTo(0.94);
  expect(rimTomSend({ ...live, echo: 0.5 }, 'tom', 1, false)).toBeCloseTo(0.43);
  expect(rimTomSend({ room: 0.2, crush: 0.4 }, 'tom', 1, true)).toBe(0);
  expect(rimTomSend(live, 'snare', 1, true)).toBe(0);
});

it('Dub echo on a kit without a tape (Splice Room) turns one on; at 0 the echoes ring out', async () => {
  const { kitWithLive } = await import('./kits');
  const splice = kitById('kit.splice')!;
  const on = kitWithLive(splice, { 'kit.splice': { room: 0.24, crush: 0.49, echo: 1 } });
  expect(rimEcho({ vel: 1, kit: { t: 'kit', kit: on } })).toBeGreaterThan(0.001);
  expect(rimEcho({ vel: 1, kit: { t: 'kit', kit: splice } })).toBeLessThan(0.00001);
});

it('the player’s live settings: untouched kits are the kits themselves; moved ones are one object while they stay put', async () => {
  const { kitWithLive, normalizeKitLive, kitLiveOf } = await import('./kits');
  const veranda = kitById('kit.veranda')!;
  expect(kitWithLive(veranda, {})).toBe(veranda);
  const saved = normalizeKitLive({ 'kit.veranda': { room: 2, crush: 'x', echo: 0.5 }, 'kit.boom': { room: 1 }, 'kit.nope': {} });
  expect(Object.keys(saved)).toEqual(['kit.veranda']);
  expect(saved['kit.veranda']).toEqual({ room: 1, crush: veranda.live!.crush, echo: 0.5 });
  const a = kitWithLive(veranda, saved);
  expect(a).not.toBe(veranda);
  expect(kitWithLive(veranda, { ...saved })).toBe(a);
  expect(kitLiveOf(veranda, {})).toEqual({ room: veranda.live!.room, crush: veranda.live!.crush, echo: 1 });
});

it('the kit menu lists every kit once, the live kits first', async () => {
  const { kitMenuGroups, DRUM_KITS } = await import('./kits');
  const groups = kitMenuGroups();
  expect(groups[0].kits.map((k) => k.id)).toEqual(['kit.splice', 'kit.veranda', 'kit.baffle']);
  const all = groups.flatMap((g) => g.kits.map((k) => k.id));
  expect(all.sort()).toEqual(DRUM_KITS.map((k) => k.id).sort());
});
