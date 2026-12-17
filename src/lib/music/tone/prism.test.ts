import { describe, expect, it } from 'vitest';
import { ToneEngine } from './toneDsp';
import { toneGroups, TONES } from './tones';
import { PRISM_TONES } from './prismTones';
import { PRISM_KITS } from './prismKits';
import { kitById } from './kits';
import type { TonePatch } from './toneTypes';

it('lists every patch once and respects family filters', () => {
  const groups = toneGroups(['lead', 'bass', 'arp', 'pad']);
  const ids = groups.flatMap((g) => g.tones.map((t) => t.id));
  expect(ids.length).toBe(TONES.length);
  expect(new Set(ids).size).toBe(TONES.length);
  expect(
    toneGroups(['lead'])
      .flatMap((g) => g.tones)
      .every((t) => t.family === 'lead'),
  ).toBe(true);
  expect(PRISM_TONES).toHaveLength(36);
  for (const kit of PRISM_KITS) {
    expect(kit.pads).toHaveLength(16);
    expect(kitById(kit.id.replace('mk.', 'kit.'))?.sounds).toEqual(kit.pads.slice(0, 8).map((p) => p.sound));
  }
});

// Isolate a single mode so oscillator phase, filter and FX cannot mask aliasing.
function mode(sr: number, ratio: number, vel: number) {
  const e = new ToneEngine(sr);
  const env = { a: 0.001, d: 0.01, s: 1, r: 0.01 };
  const patch: TonePatch = {
    osc1: { wave: 'sine', level: 0 },
    partials: [[ratio, 0.6, 0.04]],
    filter: { mode: 'off', cutoff: 1000, res: 0 },
    aenv: env,
    fenv: env,
    gain: 1,
    vel: 0,
  };
  e.message({ t: 'patch', patch }, 0);
  e.message({ t: 'on', note: 69, vel, at: 0 }, 0);
  const l = new Float32Array(128),
    r = new Float32Array(128);
  const energy = [];
  for (let i = 0; i < 80; i++) {
    l.fill(0);
    r.fill(0);
    e.process(l, r, 128, (i * 128) / sr);
    energy.push(l.reduce((n, x) => n + x * x, 0));
  }
  return energy;
}
it.each([44100, 48000])('damps bright modes, responds to touch and suppresses aliasing at %i Hz', (sr) => {
  const hard = mode(sr, 5, 1);
  expect(hard[4]).toBeGreaterThan(1);
  expect(hard[4]).toBeGreaterThan(mode(sr, 5, 0.3)[4] * 8);
  expect(hard[79]).toBeLessThan(hard[4] * 0.01);
  expect(Math.max(...mode(sr, 60, 1))).toBe(0);
});

it('can switch between different resonance counts under a held key', () => {
  const e = new ToneEngine(48000);
  const l = new Float32Array(128),
    r = new Float32Array(128);
  for (const [i, t] of PRISM_TONES.slice(0, 10).entries()) {
    const now = (i * 128) / 48000;
    e.message({ t: 'patch', patch: t.patch }, now);
    if (!i) e.message({ t: 'on', note: 64, vel: 1, at: 0 }, 0);
    e.message({ t: 'expr', bend: i / 10 }, now);
    e.process(l, r, 128, now);
    expect(l.every(Number.isFinite) && r.every(Number.isFinite)).toBe(true);
  }
});

describe('the heaviest Prism tones stay within six voices', () => {
  it('Salt Choir and Neon Resin are capped at six, and no demo set ever holds more (no voice is stolen)', async () => {
    const { toneById } = await import('./tones');
    const { arrange, cuts, rows } = await import('../soundSystem');
    for (const id of ['pad.prism-choir', 'lead.prism-neon']) expect(toneById(id)!.patch.poly).toBe(6);
    for (const c of Object.values(cuts)) {
      for (const row of rows) {
        const a = arrange(c as never, row) as unknown as { parts: Record<string, { beat: number; dur: number }[]>; tones: Record<string, string> } | null;
        if (!a) continue;
        for (const [role, tone] of Object.entries(a.tones)) {
          const t = toneById(tone);
          if (!t || (t.patch.poly ?? 8) > 6 || t.patch.mono) continue;
          // A released voice ends about 2 release times later (0.78 sustain down to 1e-4).
          const tail = 2 * t.patch.aenv.r * ((c as { bpm: number }).bpm / 60);
          const notes = a.parts[role] ?? [];
          for (const n of notes) expect(notes.filter((m) => m.beat <= n.beat && m.beat + m.dur + tail > n.beat).length).toBeLessThanOrEqual(6);
        }
      }
    }
  });
});
