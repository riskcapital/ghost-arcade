import { describe, expect, it } from 'vitest';
import { isNumberCell, parseTableText, tableText } from './deckTable';
import { normalizeDeck } from './deckNormalize';
import { buildDeckPage } from './deckPage';
import { slideBuildCount } from './deckSteps';
import { deckPowerPoint } from './deckExport';
import { readPptx } from './deckPptx';

describe('tables', () => {
  it('reads a paste from a spreadsheet, a typed table and a Markdown one', () => {
    expect(parseTableText('Plan\tPrice\nPro\t$20\nTeam\t$50')).toEqual([['Plan', 'Price'], ['Pro', '$20'], ['Team', '$50']]);
    expect(parseTableText('| Plan | Price |\n|---|:---:|\n| Pro | $20 |\n| Team |')).toEqual([['Plan', 'Price'], ['Pro', '$20'], ['Team', '']]);
    expect(parseTableText('a | b\n\nc | d | e')).toEqual([['a', 'b', ''], ['c', 'd', 'e']]);
    expect(tableText([['a', 'b'], ['c', 'd']])).toBe('a | b\nc | d');
    expect(parseTableText('')).toEqual([]);
  });

  it('knows a number when it sees one', () => {
    for (const n of ['12', '4.5%', '$1,200', '−3', '2.4M', '3×', '(120)', '€9', '1 200']) expect(isNumberCell(n), n).toBe(true);
    for (const t of ['Pro', 'Q3', 'n/a', '', 'Version 2']) expect(isNumberCell(t), t).toBe(false);
  });

  it('keeps a table, and each row after the header can be its own click', () => {
    const { deck } = normalizeDeck({ slides: [{ elements: [
      { kind: 'table', rows: [['', 'Q1'], ['Revenue', '1.2'], ['Churn', '4%'], ['Users', '840']], buildRows: true, highlightRow: 2, lines: 'grid' },
      { kind: 'table', rows: [] },
    ] }] });
    const [t, empty] = deck.slides[0].elements;
    expect(t).toMatchObject({ kind: 'table', header: true, lines: 'grid', highlightRow: 2, buildRows: true });
    expect(empty.kind).toBe('text');
    // Header and first row come together; the next two rows are a click each.
    expect(slideBuildCount(deck.slides[0])).toBe(2);
    expect(buildDeckPage(deck)).toContain('var isNumberCell');
  });

  it('goes to PowerPoint as a table and comes back as one, styled words too', async () => {
    const { deck } = normalizeDeck({ slides: [{ elements: [
      { kind: 'table', rows: [['Plan', 'Price'], ['Pro **plus**', '$20'], ['Team', '$50']], rect: { x: 0.1, y: 0.2, w: 0.6, h: 0.4 } },
    ] }] });
    const back = readPptx(await deckPowerPoint(deck));
    expect(back.slides[0].tables).toHaveLength(1);
    expect(back.slides[0].tables[0].rows).toEqual([['Plan', 'Price'], ['Pro **plus**', '$20'], ['Team', '$50']]);
    expect(back.slides[0].tables[0].rect?.x).toBeCloseTo(0.1, 2);
  });
});
