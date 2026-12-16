import { describe, expect, it } from 'vitest';
import { createDefaultTextContent, type LyricLook } from '$lib/types';
import { activeLyricLook, applyLyricPreset, decodeSet, DEFAULT_LYRIC_LOOK, LYRIC_PRESETS, lyricLookAtlasChars } from '$lib/text/lyricLook';
import { textGlyphPlacements, type TextGlyphMetric } from './textNative';
import { LYRIC_MASK, lyricWordPhases } from './textLyricLook';

function letters(text: string): TextGlyphMetric[] {
  return [...text.replace(/\n/g, '')].map((char, index) => ({ char, x: index * 20, y: 500, width: 20, index, lineIndex: 0 }));
}

const WORDS = [{ text: 'ab', start: 0.5, end: 1 }, { text: 'cd', start: 1, end: 1.6 }];
const look = (over: Partial<LyricLook>): LyricLook => ({ ...DEFAULT_LYRIC_LOOK, preset: 'test', ...over });
const content = (l: LyricLook) => ({ ...createDefaultTextContent(), text: 'ab cd', color: '#ffffff', lyricLook: l });
const frame = (l: LyricLook, t: number, duration = 3, motion = { pulse: 0, swell: 0, flow: 0 }) =>
  textGlyphPlacements(content(l), letters('ab cd'), t, 1920, 1080, 0, WORDS, duration, motion);
const at = (f: ReturnType<typeof frame>, ch: string) => f.find((p) => p.char === ch)!;

describe('lyric look phases', () => {
  const spans = [{ start: 0.5, end: 1, from: 0, to: 2 }, { start: 1, end: 1.6, from: 3, to: 5 }];

  it('each word reveals on its own beat, starting a little before it is sung', () => {
    const l = look({ reveal: 'slit', revealLength: 0.3 });
    const [a, b] = lyricWordPhases(l, spans, 0.5, 3);
    expect(a.p).toBeGreaterThan(0);
    expect(a.p).toBeLessThan(1);
    expect(b.p).toBe(0);
    expect(lyricWordPhases(l, spans, 1.3, 3)[1].p).toBe(1);
  });

  it('a line unit reveals every word with the first', () => {
    const [a, b] = lyricWordPhases(look({ reveal: 'slit', unit: 'line' }), spans, 0.6, 3);
    expect(b.p).toBeCloseTo(a.p);
  });

  it('the word being sung is active; it settles after its end', () => {
    const l = look({});
    expect(lyricWordPhases(l, spans, 0.75, 3)[0].a).toBeCloseTo(1);
    expect(lyricWordPhases(l, spans, 0.75, 3)[1].a).toBe(0);
    expect(lyricWordPhases(l, spans, 1.5, 3)[0].a).toBe(0);
  });

  it('exits end with the block, the first word leaving first', () => {
    const l = look({ exit: 'blur', exitLength: 0.4 });
    expect(lyricWordPhases(l, spans, 2.0, 3).every((p) => p.e === 0)).toBe(true);
    const mid = lyricWordPhases(l, spans, 2.7, 3);
    expect(mid[0].e).toBeGreaterThan(mid[1].e);
    expect(lyricWordPhases(l, spans, 3, 3).every((p) => p.e === 1)).toBe(true);
    // No clip length known: no exit.
    expect(lyricWordPhases(l, spans, 9).every((p) => p.e === 0)).toBe(true);
  });
});

describe('lyric look frames', () => {
  it('words not reached yet are hidden; a revealing word carries its mask', () => {
    const f = frame(look({ reveal: 'slit', revealLength: 0.3 }), 0.5);
    expect(at(f, 'c').alpha).toBe(0);
    expect(at(f, 'a').mask?.kind).toBe(LYRIC_MASK.slit);
    const later = frame(look({ reveal: 'slit', revealLength: 0.3 }), 2);
    expect(later.every((p) => p.alpha === 1 && p.mask === null)).toBe(true);
  });

  it('the same moment draws the same frame (scrubbing and offline render match playback)', () => {
    const l = look({ reveal: 'decode', unit: 'letter', exit: 'burn', active: 'lift', sparks: 0.6, drift: 0.4 });
    const m = { pulse: 0.5, swell: 0.4, flow: 12 };
    expect(frame(l, 0.62, 3, m)).toEqual(frame(l, 0.62, 3, m));
  });

  it('decode cycles letters from its set until they lock', () => {
    const l = look({ reveal: 'decode', unit: 'letter', revealLength: 0.3, varA: 0 });
    const set = decodeSet(0);
    const f = frame(l, 0.4);
    expect(set).toContain(f[0].char);
    expect(frame(l, 2).map((p) => p.char).join('')).toBe('abcd');
    expect(lyricLookAtlasChars({ lyricLook: l })).toBe(set);
    expect(lyricLookAtlasChars({ lyricLook: look({ reveal: 'slit' }) })).toBe('');
  });

  it('lift grows the word being sung, and the beat pushes it further', () => {
    const l = look({ active: 'lift', activeAmount: 1, punch: 1, drift: 0 });
    const quiet = frame(l, 0.75, 3, { pulse: 0, swell: 0, flow: 0 });
    const loud = frame(l, 0.75, 3, { pulse: 1, swell: 0, flow: 0 });
    expect(at(quiet, 'a').scaleX).toBeGreaterThan(1.1);
    expect(at(quiet, 'c').scaleX).toBe(1);
    expect(at(loud, 'a').scaleX).toBeGreaterThan(at(quiet, 'a').scaleX);
  });

  it('follow spot lights a pool under the word being sung and dims words already sung', () => {
    const l = look({ reveal: 'spot', dim: 0.3, drift: 0 });
    const f = frame(l, 1.3);
    expect(f.some((p) => p.pool)).toBe(true);
    expect(at(f, 'a').alpha).toBeCloseTo(0.3, 1);
    expect(at(f, 'c').alpha).toBeCloseTo(1);
  });

  it('fall drops the words at the end of the block', () => {
    const l = look({ exit: 'fall', exitLength: 0.5, drift: 0 });
    expect(at(frame(l, 2.9), 'a').y).toBeGreaterThan(at(frame(l, 2), 'a').y + 50);
  });
});

describe('lyric presets', () => {
  it('classic (or no look) draws as before', () => {
    expect(activeLyricLook({})).toBeNull();
    expect(activeLyricLook({ lyricLook: { ...DEFAULT_LYRIC_LOOK, preset: 'classic' } })).toBeNull();
  });

  it('every preset applies a complete look and keeps the seed', () => {
    for (const p of LYRIC_PRESETS) {
      const patch = applyLyricPreset(p.id, { ...DEFAULT_LYRIC_LOOK, seed: 42 });
      expect(patch.lyricLook?.preset).toBe(p.id);
      expect(patch.lyricLook?.seed).toBe(42);
      expect(Object.keys(patch.lyricLook!).sort()).toEqual(Object.keys(DEFAULT_LYRIC_LOOK).sort());
    }
  });
});
