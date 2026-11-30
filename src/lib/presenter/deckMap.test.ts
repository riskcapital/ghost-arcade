import { describe, expect, it } from 'vitest';
import { mapPlaces, overviewPlace, type DeckPlace } from './deckMap';
import { normalizeDeck } from './deckNormalize';
import { buildDeckPage, deckForPage } from './deckPage';
import type { DeckLayoutId, PresentationDeck } from './deckTypes';

function deckOf(layouts: DeckLayoutId[], extra: Partial<PresentationDeck> = {}): PresentationDeck {
  const deck = normalizeDeck({ slides: layouts.map((layout) => ({ layout, elements: [] })) }).deck;
  return { ...deck, ...extra };
}

function overlaps(a: DeckPlace, b: DeckPlace): boolean {
  return Math.abs(a.x - b.x) < (a.s + b.s) / 2 - 1e-9 && Math.abs(a.y - b.y) < (a.s + b.s) / 2 - 1e-9;
}

describe('the deck map', () => {
  it('puts sections as topics and their slides beneath them, smaller', () => {
    const deck = deckOf(['title', 'bullets', 'section', 'kpi', 'chart', 'quote', 'bullets', 'closing']);
    const places = mapPlaces(deck);
    expect(places).toHaveLength(8);
    expect(places[0].s).toBe(1);
    expect(places[1].s).toBeLessThan(0.5);
    expect(places[1].y).toBeGreaterThan(places[0].y + 0.5);
    expect(places[2].s).toBe(1);
    expect(places[2].x).toBeGreaterThan(places[0].x + 1);
    // A topic's details sit under it, not under the next topic.
    for (const i of [3, 4, 5, 6]) expect(Math.abs(places[i].x - places[2].x)).toBeLessThan(0.6);
    expect(places[7].s).toBe(1);
  });

  it('never stacks two slides on the same spot, whatever the layout', () => {
    const layouts: DeckLayoutId[] = ['title', 'bullets', 'kpi', 'chart', 'bullets', 'section', 'split', 'kpi-row', 'quote', 'bullets', 'image-left', 'closing'];
    for (const layout of ['topics', 'path', 'orbit'] as const) {
      const places = mapPlaces(deckOf(layouts, { map: { layout } }));
      for (let i = 0; i < places.length; i++) {
        for (let j = i + 1; j < places.length; j++) expect(overlaps(places[i], places[j]), `${layout} ${i}/${j}`).toBe(false);
      }
    }
  });

  it('the overview shows every slide', () => {
    const places = mapPlaces(deckOf(['title', 'bullets', 'bullets', 'section', 'kpi'], { map: { layout: 'path' } }));
    const o = overviewPlace(places);
    for (const p of places) {
      expect(Math.abs(p.x - o.x) + p.s / 2).toBeLessThanOrEqual(o.s / 2 + 1e-9);
      expect(Math.abs(p.y - o.y) + p.s / 2).toBeLessThanOrEqual(o.s / 2 + 1e-9);
    }
  });

  it('the page gets each slide’s place, and a map layout and Fly survive normalizing', () => {
    const { deck } = normalizeDeck({ map: { layout: 'orbit' }, slides: [{ layout: 'title' }, { layout: 'bullets', transition: 'fly' }] });
    expect(deck.map).toEqual({ layout: 'orbit' });
    expect(deck.slides[1].transition).toBe('fly');
    const page = deckForPage(deck) as unknown as { slides: { place: DeckPlace }[] };
    expect(page.slides[0].place).toEqual({ x: 0, y: 0, s: 1 });
    expect(page.slides[1].place.s).toBeLessThan(1);
    expect(normalizeDeck({ map: { layout: 'spiral' } }).deck.map).toBeUndefined();
    expect(buildDeckPage(deck)).toContain('overviewCam');
  });
});

describe('backgrounds with the music', () => {
  it('keeps how much a background moves with the music, and the page reads the show’s audio', () => {
    const { deck } = normalizeDeck({ theme: { backdrop: { kind: 'shader', shader: 'aurora', react: 0.7 } }, slides: [{ layout: 'title', backdrop: { kind: 'shader', shader: 'aurora', react: 3 } }] });
    expect(deck.theme.backdrop?.react).toBe(0.7);
    expect(deck.slides[0].backdrop?.react).toBe(1);
    expect(normalizeDeck({ slides: [{ backdrop: { kind: 'shader', shader: 'aurora' } }] }).deck.slides[0].backdrop?.react).toBeUndefined();
    expect(buildDeckPage(deck)).toContain('window.ghostAudio');
  });
});
