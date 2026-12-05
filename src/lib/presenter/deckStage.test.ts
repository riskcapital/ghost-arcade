import { describe, expect, it, vi } from 'vitest';

// The output side is tested without the app's stores.
vi.mock('../stores/layers', () => ({ project: { subscribe: () => () => {} } }));
vi.mock('../stores/historyHooks', () => ({ recordDiscreteAction: () => {} }));
vi.mock('../bridge', () => ({ invoke: async () => null, isDesktopApp: false }));
vi.mock('../stores/settings', () => ({
  settings: { subscribe: () => () => {}, update: () => {} },
  createDefaultSlice: (id: string, name: string, suffix: string, cropX = 0, cropW = 1) => ({ id, name, enabled: true, cropX, cropY: 0, cropW, cropH: 1, targetType: 'sender', displayId: null, spoutName: `ghostArcade-${suffix}` }),
}));
import { createDeck, createSlide, createSlideFor } from './deckLayouts';
import { applyStage, deckStage, isMultiScreen, mainScreen, placeOnStage, stageFromShape, stageParts, screenOfRect } from './deckStage';
import { normalizeDeck } from './deckNormalize';
import { buildDeckPage } from './deckPage';
import { displayNumbers, stageSlices } from './deckOutputs';
import type { DeckKpiElement, PresentationDeck } from './deckTypes';

function deckWith(layout: Parameters<typeof createSlide>[0]): PresentationDeck {
  return { ...createDeck('Test'), slides: [createSlide(layout)] };
}

describe('stage', () => {
  it('a deck without a stage is one plain screen', () => {
    const deck = createDeck('Test');
    expect(isMultiScreen(deck)).toBe(false);
    expect(stageParts(deck)).toHaveLength(1);
    expect(deckStage(deck).screens[0].rect).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });

  it('draws one page per screen, and splits a screen wider than a page draws sharply', () => {
    const three = applyStage(createDeck('Test'), 'three');
    expect(three.aspect).toEqual({ width: 5760, height: 1080 });
    expect(stageParts(three).map((p) => [p.width, p.height])).toEqual([[1920, 1080], [1920, 1080], [1920, 1080]]);
    const wall = applyStage(createDeck('Test'), 'wall');
    const parts = stageParts(wall);
    expect(parts).toHaveLength(2);
    expect(parts[0].rect).toEqual({ x: 0, y: 0, w: 0.5, h: 1 });
    expect(parts[1].rect.x).toBe(0.5);
    // The wall is one screen, so it is a stage even with one screen.
    expect(isMultiScreen(wall)).toBe(false);
    expect(stageParts(applyStage(createDeck('Test'), 'wings')).map((p) => p.width)).toEqual([1280, 1920, 1280]);
  });

  it('the main screen is the biggest, nearest the middle', () => {
    expect(mainScreen(stageFromShape('wings')).id).toBe('center');
    expect(mainScreen(stageFromShape('three')).id).toBe('center');
    expect(mainScreen(stageFromShape('two')).id).toBe('left');
  });

  it('spreads three numbers across three screens, one each, title in the middle', () => {
    const deck = applyStage(deckWith('kpi-row'), 'three');
    const els = deck.slides[0].elements;
    const kpis = els.filter((e): e is DeckKpiElement => e.kind === 'kpi');
    const stage = deckStage(deck);
    expect(kpis.map((k) => screenOfRect(stage, k.rect).id)).toEqual(['left', 'center', 'right']);
    expect(kpis.every((k) => k.align === 'center')).toBe(true);
    const title = els.find((e) => e.kind === 'text')!;
    expect(screenOfRect(stage, title.rect).id).toBe('center');
  });

  it('keeps type the same size on a smaller side screen', () => {
    const stage = stageFromShape('wings');
    const [kpiEl] = placeOnStage(createSlide('kpi-row').elements, 'kpi-row', stage).filter((e) => e.kind === 'kpi') as DeckKpiElement[];
    // A side screen is 2/3 of the stage's height, so its numbers are 2/3 the size.
    expect(kpiEl.size).toBeCloseTo(18 * (720 / 1080), 1);
  });

  it('a slide on the main screen of a stage keeps its look', () => {
    const deck = applyStage(deckWith('title'), 'three');
    const title = deck.slides[0].elements.find((e) => e.kind === 'text' && e.role === 'title')!;
    expect(title.rect.x).toBeCloseTo(1 / 3 + 0.08 / 3, 5);
    expect(title.rect.w).toBeCloseTo(0.84 / 3, 5);
    expect(title.rect.y).toBeCloseTo(0.37, 5);
  });

  it('moving between stages keeps an element on its screen, and back to one screen undoes it', () => {
    const three = applyStage(deckWith('kpi-row'), 'three');
    const wings = applyStage(three, 'wings');
    const stage = deckStage(wings);
    const kpis = wings.slides[0].elements.filter((e) => e.kind === 'kpi');
    expect(kpis.map((k) => screenOfRect(stage, k.rect).id)).toEqual(['left', 'center', 'right']);
    const single = applyStage(three, 'single');
    expect(single.stage).toBeUndefined();
    expect(single.aspect).toEqual({ width: 1920, height: 1080 });
    for (const el of single.slides[0].elements) {
      expect(el.rect.x).toBeGreaterThanOrEqual(0);
      expect(el.rect.x + el.rect.w).toBeLessThanOrEqual(1.0001);
    }
  });

  it('new slides on a stage are laid out for it', () => {
    const deck = applyStage(createDeck('Test'), 'two');
    const slide = createSlideFor(deck, 'split');
    const stage = deckStage(deck);
    const bodies = slide.elements.filter((e) => e.kind === 'text' && e.role === 'body');
    expect(bodies.map((b) => screenOfRect(stage, b.rect).id)).toEqual(['left', 'right']);
  });

  it('a stage survives the trip through normalizeDeck', () => {
    const deck = applyStage(createDeck('Test'), 'wings');
    deck.stage!.speakerDisplay = { id: 7, label: 'DELL', width: 1920, height: 1080, scaleFactor: 1 };
    const { deck: back, problems } = normalizeDeck(JSON.parse(JSON.stringify(deck)));
    expect(problems).toEqual([]);
    expect(back.stage).toEqual(deck.stage);
    expect(normalizeDeck({ ...deck, stage: { screens: 'nope' } }).deck.stage).toBeUndefined();
  });

  it('a page for one screen carries its view and shared clock', () => {
    const deck = applyStage(createDeck('Test'), 'three');
    const part = stageParts(deck)[1];
    const page = buildDeckPage(deck, { view: { rect: part.rect, epoch: 1234 } });
    expect(page).toContain('id="deck-view"');
    expect(page).toContain('"epoch":1234');
    expect(buildDeckPage(deck)).not.toContain('id="deck-view"');
  });

  it('makes one Screen per stage screen, cropped from the canvas', () => {
    const deck = applyStage(createDeck('Test'), 'wings');
    const displays = [{ id: 1, label: 'Laptop', width: 1920, height: 1080, x: 0, y: 0, isPrimary: true, scaleFactor: 1 }, { id: 2, label: 'Projector', width: 1920, height: 1080, x: 1920, y: 0, isPrimary: false, scaleFactor: 1 }];
    const slices = stageSlices(deck, { center: { kind: 'display', displayId: 2 }, left: { kind: 'ndi' }, right: { kind: 'none' } }, displays);
    expect(slices.map((s) => s.name)).toEqual(['Left side', 'Center', 'Right side']);
    expect(slices[0]).toMatchObject({ cropX: 0, cropW: 0.25, enabled: true, targetType: 'sender', outputType: 'ndi' });
    expect(slices[0].cropY).toBeCloseTo(180 / 1080, 6);
    expect(slices[1]).toMatchObject({ targetType: 'display', displayId: 2, enabled: true });
    expect(slices[2].enabled).toBe(false);
  });
});

describe('the page', () => {
  it('its script parses, with every transition and the new layouts in it', () => {
    const deck = createDeck('Test');
    deck.slides.push(createSlide('walk-in'), createSlide('closing'));
    deck.slides[1].transition = 'magic';
    const page = buildDeckPage(deck);
    const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    expect(scripts.length).toBe(1);
    expect(() => new Function(scripts[0])).not.toThrow();
    expect(page).toContain('"transition":"magic"');
  });

  it('a duplicated slide links each element to its original, for Magic move', async () => {
    const { duplicateSlide } = await import('./deckLayouts');
    const slide = createSlide('title');
    const copy = duplicateSlide(slide);
    expect(copy.elements.map((e) => e.moveId)).toEqual(slide.elements.map((e) => e.id));
    expect(duplicateSlide(copy).elements.map((e) => e.moveId)).toEqual(slide.elements.map((e) => e.id));
    const back = normalizeDeck({ ...createDeck('T'), slides: [copy] }).deck;
    expect(back.slides[0].elements[0].moveId).toBe(slide.elements[0].id);
  });
});

describe('display numbers in stage setup', () => {
  const display = (id: number, x: number, extra: Record<string, unknown> = {}) =>
    ({ id, label: '', width: 1920, height: 1080, x, y: 0, isPrimary: false, scaleFactor: 1, ...extra });

  it('number the screens as Identify does: the operator\'s screen has none, the rest left to right', () => {
    const laptop = display(1, 0, { internal: true });
    const right = display(2, 3840);
    const left = display(3, -1920, { isPrimary: true });
    const middle = display(4, 1920);
    const numbers = displayNumbers([right, laptop, middle, left]);
    expect(numbers.get(1)).toBeUndefined();
    expect([numbers.get(3), numbers.get(4), numbers.get(2)]).toEqual([1, 2, 3]);
  });

  it('skip the primary display when there is no built-in panel', () => {
    const numbers = displayNumbers([display(7, 0, { isPrimary: true }), display(8, 1920)]);
    expect([...numbers]).toEqual([[8, 1]]);
  });
});
