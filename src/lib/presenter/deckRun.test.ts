import { afterEach, describe, expect, it } from 'vitest';
import { deckPads, deckTimelineCues } from './deckRun';
import { normalizeDeck } from './deckNormalize';
import { normalizeCueAction } from '../show/cueList';
import { validateShowAction } from '../show/showActionValidate';
import { runDeck, setDeckRunner, slideShowing } from '../show/deckBridge';

function deck() {
  return normalizeDeck({ slides: [
    { id: 's1', elements: [{ kind: 'text', role: 'title', text: 'Hello **there**', rect: { x: 0, y: 0, w: 1, h: 0.2 } }] },
    { id: 's2', elements: [{ kind: 'text', role: 'bullets', text: 'a\nb', revealLines: true, build: 1, rect: { x: 0, y: 0, w: 1, h: 0.5 } }] },
  ] }).deck;
}

afterEach(() => setDeckRunner(null));

describe('running a deck from the show', () => {
  it('puts every click on the timeline, at a steady pace or as rehearsed', () => {
    const d = deck();
    const even = deckTimelineCues(d, 10);
    expect(even.map((c) => [c.time, c.slide, c.build])).toEqual([[10, 1, 0], [18, 2, 0], [26, 2, 1], [34, 2, 2]]);
    expect(even[0].name).toBe('1 · Hello there');
    expect(even[2].name).toBe('2 · a · click 1');
    d.rehearsal = { at: '2026-11-30T00:00:00Z', slides: { s1: 20000, s2: 30000 } };
    expect(deckTimelineCues(d).map((c) => c.time)).toEqual([0, 20, 30, 40]);
    expect(deckPads(d)).toEqual([{ name: '1 · Hello there', slide: 1 }, { name: '2 · a', slide: 2 }]);
  });

  it('reads the slide cue and the slide show action, and refuses nonsense', () => {
    expect(normalizeCueAction({ kind: 'deck', layerId: 'L', op: 'go', slide: 3.4, build: 2 })).toMatchObject({ kind: 'deck', layerId: 'L', op: 'go', slide: 3, build: 2 });
    expect(normalizeCueAction({ kind: 'deck', op: 'explode' })).toMatchObject({ op: 'next', slide: 1 });
    expect(validateShowAction({ kind: 'slide', op: 'next' })).toEqual({ kind: 'slide', op: 'next' });
    expect(validateShowAction({ kind: 'slide', op: 'go', slide: 4, build: 1, layerId: 'deck-1' })).toEqual({ kind: 'slide', op: 'go', slide: 4, build: 1, layerId: 'deck-1' });
    expect(validateShowAction({ kind: 'slide', op: 'go' })).toBeNull();
    expect(validateShowAction({ kind: 'slide', op: 'sideways' })).toBeNull();
  });

  it('reaches the deck through the bridge: the named one, else the one being presented', () => {
    const calls: unknown[] = [];
    expect(runDeck('x', 'next')).toBe(false);
    setDeckRunner({ step: (...a) => { calls.push(a); return true; }, defaultDeck: () => 'presenting' });
    expect(runDeck(undefined, 'go', 3, 1)).toBe(true);
    expect(runDeck('other', 'back')).toBe(true);
    expect(calls).toEqual([['presenting', 'go', 3, 1], ['other', 'back', 1, 0]]);
    setDeckRunner({ step: () => true, defaultDeck: () => '' });
    expect(runDeck(undefined, 'next')).toBe(false);
    expect(slideShowing('d', [{ id: 'd', source: { presenterDeck: {}, jsAnimation: { paramValues: { slide: 2 } } } }])).toBe(3);
    expect(slideShowing('d', [{ id: 'd', source: {} }])).toBe(0);
  });
});
