/**
 * The slide layouts a new slide starts from, and a new deck.
 */
import {
  DECK_THEMES,
  DECK_VERSION,
  newDeckId,
  type DeckElement,
  type DeckKpiElement,
  type DeckLayoutId,
  type DeckRect,
  type DeckSlide,
  type DeckTextElement,
  type DeckTextRole,
  type DeckAlign,
  type PresentationDeck,
} from './deckTypes';

export interface DeckLayoutInfo { id: DeckLayoutId; name: string }

export const DECK_LAYOUTS: readonly DeckLayoutInfo[] = [
  { id: 'title', name: 'Title' },
  { id: 'section', name: 'Section' },
  { id: 'bullets', name: 'Bullets' },
  { id: 'split', name: 'Two columns' },
  { id: 'kpi', name: 'Big number' },
  { id: 'kpi-row', name: 'Three numbers' },
  { id: 'quote', name: 'Quote' },
  { id: 'blank', name: 'Blank' },
];

const MARGIN = 0.08;

function text(role: DeckTextRole, value: string, rect: DeckRect, extra: Partial<DeckTextElement> = {}): DeckTextElement {
  return { id: newDeckId('el'), kind: 'text', role, text: value, rect, align: 'left', build: 0, entrance: 'fade', ...extra };
}

function kpi(value: number, label: string, rect: DeckRect, extra: Partial<DeckKpiElement> = {}): DeckKpiElement {
  return {
    id: newDeckId('el'),
    kind: 'kpi',
    value,
    decimals: 0,
    prefix: '',
    suffix: '',
    label,
    delta: '',
    countUp: true,
    align: 'left' as DeckAlign,
    rect,
    build: 0,
    entrance: 'rise',
    ...extra,
  };
}

export function layoutElements(layout: DeckLayoutId): DeckElement[] {
  const full = 1 - MARGIN * 2;
  switch (layout) {
    case 'title':
      return [
        text('title', 'Presentation title', { x: MARGIN, y: 0.34, w: full, h: 0.2 }, { align: 'center', entrance: 'rise' }),
        text('subtitle', 'Subtitle or presenter name', { x: MARGIN, y: 0.56, w: full, h: 0.1 }, { align: 'center' }),
      ];
    case 'section':
      return [
        text('caption', 'Part one', { x: MARGIN, y: 0.36, w: full, h: 0.06 }),
        text('title', 'Section title', { x: MARGIN, y: 0.43, w: full, h: 0.2 }, { entrance: 'wipe' }),
      ];
    case 'bullets':
      return [
        text('title', 'Slide title', { x: MARGIN, y: 0.1, w: full, h: 0.16 }, { size: 6.4 }),
        text('bullets', 'First point\nSecond point\nThird point', { x: MARGIN, y: 0.32, w: full, h: 0.56 }, { build: 1, revealLines: true, entrance: 'rise' }),
      ];
    case 'split': {
      const gap = 0.05;
      const col = (full - gap) / 2;
      return [
        text('title', 'Slide title', { x: MARGIN, y: 0.1, w: full, h: 0.16 }, { size: 6.4 }),
        text('body', 'Left column text.', { x: MARGIN, y: 0.32, w: col, h: 0.56 }),
        text('body', 'Right column text.', { x: MARGIN + col + gap, y: 0.32, w: col, h: 0.56 }, { build: 1 }),
      ];
    }
    case 'kpi':
      return [
        text('caption', 'What the number is', { x: MARGIN, y: 0.22, w: full, h: 0.06 }, { align: 'center' }),
        kpi(14.2, 'Revenue this year', { x: MARGIN, y: 0.3, w: full, h: 0.4 }, { decimals: 1, prefix: '$', suffix: 'M', delta: '+28% on last year', align: 'center' }),
      ];
    case 'kpi-row': {
      const gap = 0.04;
      const col = (full - gap * 2) / 3;
      const at = (i: number): DeckRect => ({ x: MARGIN + i * (col + gap), y: 0.38, w: col, h: 0.4 });
      return [
        text('title', 'Slide title', { x: MARGIN, y: 0.1, w: full, h: 0.16 }, { size: 6.4 }),
        kpi(42, 'First number', at(0)),
        kpi(87, 'Second number', at(1), { suffix: '%', build: 1 }),
        kpi(3, 'Third number', at(2), { suffix: 'x', build: 2 }),
      ];
    }
    case 'quote':
      return [
        text('quote', '“A short quote that says the thing.”', { x: 0.12, y: 0.28, w: 0.76, h: 0.34 }),
        text('caption', 'Name, role', { x: 0.12, y: 0.66, w: 0.76, h: 0.06 }, { build: 1 }),
      ];
    case 'blank':
    default:
      return [];
  }
}

export function createSlide(layout: DeckLayoutId = 'bullets'): DeckSlide {
  return { id: newDeckId('slide'), layout, notes: '', elements: layoutElements(layout) };
}

export function createDeck(name = 'Presentation', aspect = { width: 1920, height: 1080 }): PresentationDeck {
  return {
    version: DECK_VERSION,
    name,
    aspect: { ...aspect },
    theme: { ...DECK_THEMES[0] },
    slides: [createSlide('title'), createSlide('bullets'), createSlide('kpi')],
  };
}

/** A copy of a slide with fresh ids, for Duplicate. */
export function duplicateSlide(slide: DeckSlide): DeckSlide {
  return {
    ...structuredClone(slide),
    id: newDeckId('slide'),
    elements: slide.elements.map((el) => ({ ...structuredClone(el), id: newDeckId('el') })),
  };
}
