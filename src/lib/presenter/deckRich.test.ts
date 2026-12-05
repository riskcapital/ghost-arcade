import { describe, expect, it } from 'vitest';
import { hasMarks, plainText, richRuns, toggleMark } from './deckRich';

describe('styled words', () => {
  it('reads bold, italic and highlight', () => {
    expect(richRuns('We grew **3×** in *one* year, ==fastest== yet')).toEqual([
      { text: 'We grew ' }, { text: '3×', bold: true }, { text: ' in ' }, { text: 'one', italic: true },
      { text: ' year, ' }, { text: 'fastest', highlight: true }, { text: ' yet' },
    ]);
    expect(richRuns('**bold and *both* here**')).toEqual([
      { text: 'bold and ', bold: true }, { text: 'both', bold: true, italic: true }, { text: ' here', bold: true },
    ]);
  });

  it('leaves marks that are not hugging a word, or have no partner', () => {
    expect(plainText('5 * 3 * 2')).toBe('5 * 3 * 2');
    expect(plainText('a ** b')).toBe('a ** b');
    expect(plainText('only *one')).toBe('only *one');
    expect(plainText('**')).toBe('**');
    expect(plainText('a == b and c == d')).toBe('a == b and c == d');
    // Never across lines (each bullet is its own).
    expect(plainText('*first\nsecond*')).toBe('*first\nsecond*');
    expect(hasMarks('plain text')).toBe(false);
    expect(hasMarks('a **b**')).toBe(true);
  });

  it('wraps and unwraps the chosen words', () => {
    const t = 'Revenue grew fast';
    const b = toggleMark(t, 8, 12, 'bold');
    expect(b.text).toBe('Revenue **grew** fast');
    expect(b.text.slice(b.start, b.end)).toBe('grew');
    expect(toggleMark(b.text, b.start, b.end, 'bold').text).toBe(t);
    // The caret in a word takes the word.
    expect(toggleMark(t, 2, 2, 'highlight').text).toBe('==Revenue== grew fast');
    // Spaces chosen at the edges stay outside.
    expect(toggleMark(t, 7, 13, 'italic').text).toBe('Revenue *grew* fast');
    // Italic inside bold doesn't take the bold's star.
    const bi = toggleMark('**grew**', 2, 6, 'italic');
    expect(bi.text).toBe('***grew***');
    expect(richRuns(bi.text)).toEqual([{ text: 'grew', bold: true, italic: true }]);
  });
});

describe('styled words in the files', () => {
  it('a PowerPoint keeps bold and italic words, and the page draws them', async () => {
    const { deckPowerPoint } = await import('./deckExport');
    const { readPptx } = await import('./deckPptx');
    const { normalizeDeck } = await import('./deckNormalize');
    const { buildDeckPage } = await import('./deckPage');
    const { deck } = normalizeDeck({ slides: [{ elements: [
      { kind: 'text', role: 'body', text: 'We grew **3×** in *one* year', rect: { x: 0.1, y: 0.1, w: 0.8, h: 0.3 } },
      { kind: 'text', role: 'bullets', text: 'First **point**\nSecond ==point==', rect: { x: 0.1, y: 0.5, w: 0.8, h: 0.3 } },
    ] }] });
    const back = readPptx(await deckPowerPoint(deck));
    const lines = back.slides[0].texts.flatMap((t) => t.lines);
    expect(lines).toContain('We grew **3×** in *one* year');
    expect(lines).toContain('First **point**');
    // The highlight comes back as plain words (PowerPoint keeps only its color).
    expect(lines).toContain('Second point');
    expect(buildDeckPage(deck)).toContain('function appendRich');
  });
});
