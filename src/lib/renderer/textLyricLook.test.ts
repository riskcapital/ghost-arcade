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

describe('lyric layouts', () => {
  const words4 = [
    { text: 'we', start: 0.5, end: 0.8 }, { text: 'burn', start: 0.8, end: 1.2 },
    { text: 'brighter', start: 1.2, end: 1.8 }, { text: 'tonight', start: 1.8, end: 2.4 },
  ];
  const text4 = 'we burn brighter tonight';
  const layoutFrame = (l: LyricLook, t: number, ws = words4) =>
    textGlyphPlacements({ ...createDefaultTextContent(), text: text4, fontSize: 100, lyricLook: l }, letters(text4), t, 1920, 1080, 0, ws, 4);
  const word = (f: ReturnType<typeof layoutFrame>, from: number, to: number) => f.filter((p) => p.index >= from && p.index < to && p.char.trim());

  it('stack: the longest word is the hero when none is marked, on a row of its own and larger', () => {
    const f = layoutFrame(look({ layout: 'stack', drift: 0, punch: 0 }), 3);
    const brighter = word(f, 8, 16);
    const we = word(f, 0, 2);
    expect(brighter[0].scaleX).toBeGreaterThan(we[0].scaleX);
    // A row of its own: below 'we burn', above 'tonight'.
    expect(brighter[0].y).toBeGreaterThan(we[0].y);
    expect(word(f, 17, 24)[0].y).toBeGreaterThan(brighter[0].y);
  });

  it('stack: a word marked hero takes the emphasis instead', () => {
    const ws = words4.map((w, i) => (i === 1 ? { ...w, stress: 'hero' as const } : w));
    const f = layoutFrame(look({ layout: 'stack', drift: 0, punch: 0 }), 3, ws);
    expect(word(f, 3, 7)[0].scaleX).toBeGreaterThan(word(f, 8, 16)[0].scaleX);
  });

  it('one word: each word alone in the middle, gone once the next arrives', () => {
    const l = look({ layout: 'one', reveal: 'fade', exit: 'none', drift: 0, punch: 0 });
    const f = layoutFrame(l, 1.0);
    const burn = word(f, 3, 7);
    expect(burn.every((p) => p.alpha > 0.9)).toBe(true);
    const mid = (burn[0].x + burn[burn.length - 1].x) / 2;
    expect(Math.abs(mid - 960)).toBeLessThan(200);
    expect(word(f, 0, 2).every((p) => p.alpha === 0)).toBe(true);
    expect(word(f, 8, 16).every((p) => p.alpha === 0)).toBe(true);
  });

  it('scroll: the lines around stay dimmed; the block line glides in from below', () => {
    const text = 'old line\nab cd\nnext line';
    const l = look({ layout: 'scroll', drift: 0, punch: 0 });
    const lets = [...text.replace(/\n/g, '')].map((char, index) => ({ char, x: (index % 8) * 20, y: index < 8 ? 400 : index < 13 ? 500 : 600, width: 20, index, lineIndex: index < 8 ? 0 : index < 13 ? 1 : 2 }));
    const at = (t: number) => textGlyphPlacements({ ...createDefaultTextContent(), text, lyricLook: l }, lets, t, 1920, 1080, 0, WORDS, 3, undefined, [8, 13]);
    const settled = at(2);
    const old = settled.find((p) => p.char === 'o')!;
    const a = settled.find((p) => p.char === 'a')!;
    expect(old.alpha).toBeLessThan(0.5);
    expect(a.alpha).toBeCloseTo(1);
    expect(a.y).toBeCloseTo(500);
    expect(at(0.1).find((p) => p.char === 'a')!.y).toBeGreaterThan(500);
  });
});

describe('wrap layout', () => {
  it('keeps the line on its baseline and narrows the letters toward its ends', () => {
    const text = 'we burn brighter tonight';
    const ws = [
      { text: 'we', start: 0.5, end: 0.8 }, { text: 'burn', start: 0.8, end: 1.2 },
      { text: 'brighter', start: 1.2, end: 1.8 }, { text: 'tonight', start: 1.8, end: 2.4 },
    ];
    const lets = [...text].map((char, index) => ({ char, x: 400 + index * 45, y: 560, width: 45, index, lineIndex: 0 }));
    const f = textGlyphPlacements({ ...createDefaultTextContent(), text, fontSize: 100, lyricLook: look({ layout: 'wrap', drift: 0, punch: 0 }) }, lets, 3, 1920, 1080, 0, ws, 4);
    const ys = f.filter((p) => p.char.trim()).map((p) => Math.round(p.y));
    expect(new Set(ys).size).toBe(1);
    const middle = f.find((p) => p.index === 12)!;
    const end = f.find((p) => p.index === 23)!;
    expect(Math.abs(end.scaleX)).toBeLessThan(Math.abs(middle.scaleX));
  });
});

describe('word stress and block looks', () => {
  it('a click moves a word on: none, hero, soft, none', async () => {
    const { cycleWordStress, blockLookFor } = await import('$lib/text/lyricLook');
    let ws = [{ text: 'a', start: 0, end: 1 }, { text: 'b', start: 1, end: 2 }] as Array<{ text: string; start: number; end: number; stress?: 'hero' | 'soft' }>;
    ws = cycleWordStress(ws, 1);
    expect(ws[1].stress).toBe('hero');
    ws = cycleWordStress(ws, 1);
    expect(ws[1].stress).toBe('soft');
    ws = cycleWordStress(ws, 1);
    expect('stress' in ws[1]).toBe(false);
    expect(ws[0]).toEqual({ text: 'a', start: 0, end: 1 });
    expect(blockLookFor('layer')).toBeUndefined();
    expect(blockLookFor('cipher')?.preset).toBe('cipher');
  });

  it('lyric look values can be automated, and leave a text with no look alone', async () => {
    const { applyParamOverrides } = await import('$lib/keyframes/applyParamOverrides');
    const base = { id: 'l', type: 'text', textContent: { ...createDefaultTextContent(), lyricLook: look({ punch: 0.1 }) } } as any;
    const a = { ...base };
    applyParamOverrides(a, { 'text:lyricLook.punch': 0.9 });
    expect(a.textContent.lyricLook.punch).toBeCloseTo(0.9);
    const none = { id: 'm', type: 'text', textContent: createDefaultTextContent() } as any;
    applyParamOverrides(none, { 'text:lyricLook.punch': 0.9 });
    expect(none.textContent.lyricLook).toBeUndefined();
  });
});

describe('saved text blocks', () => {
  it('keep word stress and a block look through save and load', async () => {
    const { normalizeClipMedia } = await import('$lib/stores/showTimeline');
    const media = normalizeClipMedia(JSON.parse(JSON.stringify({
      kind: 'text', name: 'x', src: '', text: 'a b',
      words: [{ text: 'a', start: 0, end: 1, stress: 'hero' }, { text: 'b', start: 1, end: 2, stress: 'loud' }],
      lyricLook: { ...DEFAULT_LYRIC_LOOK, preset: 'cipher' },
    })))!;
    expect(media.words?.[0].stress).toBe('hero');
    expect(media.words?.[1].stress).toBeUndefined();
    expect(media.lyricLook?.preset).toBe('cipher');
    expect(normalizeClipMedia({ kind: 'video', name: 'v', src: 'a', lyricLook: { preset: 'cipher' } })!.lyricLook).toBeUndefined();
  });
});
