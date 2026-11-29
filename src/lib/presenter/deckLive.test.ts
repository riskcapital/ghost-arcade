import { describe, expect, it } from 'vitest';
import { FULL_CORNERS, liveCorners, livePlacements } from './deckLive';
import { normalizeDeck } from './deckNormalize';
import { buildDeckPage } from './deckPage';

const cam = { kind: 'live', layerId: 'cam-1', label: 'Camera', frame: true, rect: { x: 0.5, y: 0.25, w: 0.4, h: 0.5 } };

function deck() {
  return normalizeDeck({
    slides: [
      { layout: 'title', elements: [] },
      { layout: 'blank', elements: [{ ...cam, build: 1 }] },
      { layout: 'blank', elements: [{ ...cam, rect: { x: 0, y: 0, w: 1, h: 1 } }] },
    ],
  }).deck;
}

describe('live windows', () => {
  it('survive normalizing', () => {
    const el = deck().slides[1].elements[0];
    expect(el).toMatchObject({ kind: 'live', layerId: 'cam-1', label: 'Camera', frame: true, build: 1 });
    expect(normalizeDeck({ slides: [{ elements: [{ kind: 'live' }] }] }).deck.slides[0].elements[0]).toMatchObject({ kind: 'live', layerId: null });
  });

  it('show the layer on its slide from its click, hidden elsewhere and in the overview', () => {
    const d = deck();
    expect(livePlacements(d, { slide: 0, build: 0 })).toEqual([expect.objectContaining({ layerId: 'cam-1', show: false })]);
    expect(livePlacements(d, { slide: 1, build: 0 })[0].show).toBe(false);
    expect(livePlacements(d, { slide: 1, build: 1 })[0]).toMatchObject({ show: true, rect: { x: 0.5, y: 0.25, w: 0.4, h: 0.5 } });
    // The same layer on another slide goes where that slide wants it.
    expect(livePlacements(d, { slide: 2, build: 0 })[0]).toMatchObject({ show: true, rect: { x: 0, y: 0, w: 1, h: 1 } });
    expect(livePlacements(d, { slide: 2, build: 0 }, true)[0].show).toBe(false);
  });

  it('follow the deck layer’s corners', () => {
    const r = { x: 0.5, y: 0.25, w: 0.4, h: 0.5 };
    expect(liveCorners(r, FULL_CORNERS)).toEqual({
      topLeft: { x: 0.5, y: 0.75 }, topRight: { x: 0.9, y: 0.75 }, bottomLeft: { x: 0.5, y: 0.25 }, bottomRight: { x: 0.9, y: 0.25 },
    });
    // A deck pinned into the right half of the output.
    const half = { topLeft: { x: 0.5, y: 1 }, topRight: { x: 1, y: 1 }, bottomLeft: { x: 0.5, y: 0 }, bottomRight: { x: 1, y: 0 } };
    expect(liveCorners({ x: 0, y: 0, w: 1, h: 1 }, half)).toEqual(half);
    expect(liveCorners(r, half).topLeft).toEqual({ x: 0.75, y: 0.75 });
  });

  it('the page leaves the window empty on output', () => {
    const page = buildDeckPage(deck());
    expect(page).toContain('live-slot');
  });
});
