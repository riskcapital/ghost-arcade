import { describe, expect, it } from 'vitest';
import { createDefaultTextContent } from '$lib/types';
import { lyricWordSpans, textGlyphPlacements, type TextGlyphMetric } from './textNative';

function letters(text: string): TextGlyphMetric[] {
  return [...text.replace(/\n/g, '')].map((char, index) => ({ char, x: index * 20, y: 500, width: 20, index, lineIndex: 0 }));
}

describe('lyric word highlight', () => {
  it('finds each timed word in the text, in order, across punctuation and line breaks', () => {
    const spans = lyricWordSpans("Hey, you're\nhere hey", [
      { text: 'hey', start: 0, end: 1 }, { text: "you're", start: 1, end: 2 }, { text: 'here', start: 2, end: 3 }, { text: 'hey', start: 3, end: 4 },
    ]);
    expect(spans.map((s) => [s.from, s.to])).toEqual([[0, 3], [5, 11], [11, 15], [16, 19]]);
  });

  it('karaoke: sung letters take the colour, the word in progress sweeps, words to come are dimmed', () => {
    const content = { ...createDefaultTextContent(), text: 'ab cd', color: '#ffffff', highlight: { mode: 'karaoke' as const, color: '#ff0000', dim: 0.4 } };
    const words = [{ text: 'ab', start: 0, end: 1 }, { text: 'cd', start: 1, end: 2 }];
    const at = textGlyphPlacements(content, letters(content.text), 0.5, 1920, 1080, 0, words);
    const by = (ch: string) => at.find((p) => p.char === ch)!;
    // 'a' fully swept at half the word (letter 1 of 2), 'b' just starting.
    expect(by('a').fill).toEqual([1, 0, 0]);
    expect(by('b').fill![1]).toBeCloseTo(1);
    expect(by('c').alpha).toBeCloseTo(0.4);
    const later = textGlyphPlacements(content, letters(content.text), 2.5, 1920, 1080, 0, words);
    expect(later.every((p) => p.alpha === 1 && p.fill?.[1] === 0)).toBe(true);
  });

  it('pop: the word being sung grows', () => {
    const content = { ...createDefaultTextContent(), text: 'ab cd', highlight: { mode: 'pop' as const, color: '#ffd23f', dim: 1 } };
    const words = [{ text: 'ab', start: 0, end: 1 }, { text: 'cd', start: 1, end: 2 }];
    const at = textGlyphPlacements(content, letters(content.text), 0.5, 1920, 1080, 0, words);
    expect(at.find((p) => p.char === 'a')!.scaleX).toBeGreaterThan(1.1);
    expect(at.find((p) => p.char === 'c')!.scaleX).toBe(1);
  });
});
