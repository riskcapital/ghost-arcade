import { describe, expect, it } from 'vitest';
import { canRestack, hitElement, restack } from './deckArrange';
import { normalizeDeck } from './deckNormalize';
import type { DeckElement } from './deckTypes';

const ids = (list: { id: string }[]) => list.map((e) => e.id).join('');
const abcde = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id }));

describe('front and back', () => {
  it('moves the chosen to the front or back, keeping their own order', () => {
    expect(ids(restack(abcde, ['b', 'd'], 'front'))).toBe('acebd');
    expect(ids(restack(abcde, ['b', 'd'], 'back'))).toBe('bdace');
  });

  it('moves one step past the next element, and stops at the ends', () => {
    expect(ids(restack(abcde, ['b'], 'forward'))).toBe('acbde');
    expect(ids(restack(abcde, ['b'], 'backward'))).toBe('bacde');
    expect(ids(restack(abcde, ['d', 'e'], 'forward'))).toBe('abcde');
    expect(ids(restack(abcde, ['a', 'c'], 'backward'))).toBe('acbde');
    expect(canRestack(abcde, ['e'], 'front')).toBe(false);
    expect(canRestack(abcde, ['e'], 'backward')).toBe(true);
  });

  it('clicks go through a locked element unless nothing else is there', () => {
    const { deck } = normalizeDeck({ slides: [{ elements: [
      { kind: 'text', role: 'body', text: 'under', rect: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 } },
      { kind: 'image', src: 'data:image/png;base64,AA', locked: true, rect: { x: 0, y: 0, w: 1, h: 1 } },
    ] }] });
    const els = deck.slides[0].elements as DeckElement[];
    expect(els[1].locked).toBe(true);
    expect(els[0].locked).toBeUndefined();
    expect(hitElement(els, { x: 0.15, y: 0.15 })?.kind).toBe('text');
    expect(hitElement(els, { x: 0.8, y: 0.8 })?.kind).toBe('image');
    expect(hitElement(els, { x: 1.2, y: 0.8 })).toBeNull();
  });
});
