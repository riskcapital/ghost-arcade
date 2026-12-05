import { describe, expect, it } from 'vitest';
import { findInDeck, replaceInDeck } from './deckFind';
import { normalizeDeck } from './deckNormalize';

function deck() {
  return normalizeDeck({ slides: [
    { notes: 'Mention Acme twice. acme!', elements: [
      { id: 't', kind: 'text', role: 'title', text: 'Acme in 2026', rect: { x: 0, y: 0, w: 1, h: 0.2 } },
      { id: 'tb', kind: 'table', rows: [['Name', 'Plan'], ['Acme Corp', 'Pro']], rect: { x: 0, y: 0.3, w: 1, h: 0.4 } },
    ] },
    { elements: [{ id: 's', kind: 'shape', shape: 'rect', text: 'Acmeish', rect: { x: 0, y: 0, w: 0.2, h: 0.2 } }] },
  ] }).deck;
}

describe('find and replace', () => {
  it('finds words in text, tables, shapes and notes, with case and whole-word options', () => {
    const d = deck();
    const hits = findInDeck(d, 'acme');
    expect(hits.map((h) => [h.slide, h.where, h.count])).toEqual([[0, 'Text', 1], [0, 'Table', 1], [0, 'Notes', 2], [1, 'Shape', 1]]);
    expect(findInDeck(d, 'acme', { matchCase: true }).map((h) => h.where)).toEqual(['Notes']);
    expect(findInDeck(d, 'acme', { wholeWord: true }).some((h) => h.where === 'Shape')).toBe(false);
    expect(hits[2].context).toContain('Mention Acme twice');
    expect(findInDeck(d, '(')).toEqual([]);
  });

  it('replaces in one place or everywhere, and says how many', () => {
    const d = deck();
    const first = findInDeck(d, 'Acme')[0];
    expect(replaceInDeck(d, 'Acme', 'Globex', {}, first)).toBe(1);
    expect(d.slides[0].elements[0].kind === 'text' && d.slides[0].elements[0].text).toBe('Globex in 2026');
    expect(replaceInDeck(d, 'acme', 'Globex', { wholeWord: true })).toBe(3);
    expect(d.slides[0].notes).toBe('Mention Globex twice. Globex!');
    expect(d.slides[1].elements[0].kind === 'shape' && d.slides[1].elements[0].text).toBe('Acmeish');
  });
});
