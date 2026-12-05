/**
 * The slide layouts a new slide starts from, and a new deck.
 */
import {
  DECK_THEMES,
  DECK_VERSION,
  newDeckId,
  type DeckAlign,
  type DeckChartElement,
  type DeckElement,
  type DeckImageElement,
  type DeckKpiElement,
  type DeckLayoutId,
  type DeckRect,
  type DeckSlide,
  type DeckTextElement,
  type DeckTextRole,
  type PresentationDeck,
} from './deckTypes';
import { deckStage, isMultiScreen, placeOnStage } from './deckStage';

export interface DeckLayoutInfo { id: DeckLayoutId; name: string }

export const DECK_LAYOUTS: readonly DeckLayoutInfo[] = [
  { id: 'title', name: 'Title' },
  { id: 'section', name: 'Section' },
  { id: 'statement', name: 'Statement' },
  { id: 'bullets', name: 'Bullets' },
  { id: 'agenda', name: 'Agenda' },
  { id: 'split', name: 'Two columns' },
  { id: 'image-left', name: 'Picture and text' },
  { id: 'image-full', name: 'Full picture' },
  { id: 'kpi', name: 'Big number' },
  { id: 'kpi-row', name: 'Three numbers' },
  { id: 'chart', name: 'Chart' },
  { id: 'chart-insight', name: 'Chart and insight' },
  { id: 'quote', name: 'Quote' },
  { id: 'walk-in', name: 'Walk-in' },
  { id: 'closing', name: 'Closing' },
  { id: 'blank', name: 'Blank' },
];

const MARGIN = 0.08;

/** A stand-in picture until one is chosen: a soft gradient with a mountain mark. */
export const PLACEHOLDER_IMAGE = `data:image/svg+xml;base64,${typeof btoa === 'function' ? btoa(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2a2f45"/><stop offset="1" stop-color="#151722"/></linearGradient></defs><rect width="160" height="90" fill="url(#g)"/><path d="M62 58l12-15 9 10 6-6 12 11z" fill="#4a5175"/><circle cx="92" cy="36" r="4" fill="#4a5175"/></svg>',
) : ''}`;

function text(role: DeckTextRole, value: string, rect: DeckRect, extra: Partial<DeckTextElement> = {}): DeckTextElement {
  return { id: newDeckId('el'), kind: 'text', role, text: value, rect, align: 'left', build: 0, entrance: 'rise', ...extra };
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

function image(rect: DeckRect, extra: Partial<DeckImageElement> = {}): DeckImageElement {
  return { id: newDeckId('el'), kind: 'image', src: PLACEHOLDER_IMAGE, fit: 'cover', radius: 1.2, motion: 'push-in', shade: 0, rect, build: 0, entrance: 'zoom', duration: 1, ...extra };
}

export function sampleChart(rect: DeckRect, extra: Partial<DeckChartElement> = {}): DeckChartElement {
  return {
    id: newDeckId('el'),
    kind: 'chart',
    chartType: 'column',
    labels: ['Q1', 'Q2', 'Q3', 'Q4'],
    series: [{ name: 'Revenue', values: [8.2, 9.6, 11.1, 14.2] }],
    highlight: 3,
    showValues: true,
    prefix: '$',
    suffix: 'M',
    decimals: 1,
    stacked: false,
    buildSeries: false,
    rect,
    build: 0,
    entrance: 'fade',
    ...extra,
  };
}

export function layoutElements(layout: DeckLayoutId): DeckElement[] {
  const full = 1 - MARGIN * 2;
  switch (layout) {
    case 'title':
      return [
        text('caption', 'Company name · 2027', { x: MARGIN, y: 0.3, w: full, h: 0.06 }, { align: 'center', entrance: 'fade' }),
        text('title', 'Presentation title', { x: MARGIN, y: 0.37, w: full, h: 0.22 }, { align: 'center', entrance: 'words', size: 10, gradient: true, delay: 0.15 }),
        text('subtitle', 'Subtitle or presenter name', { x: MARGIN, y: 0.6, w: full, h: 0.1 }, { align: 'center', entrance: 'blur', delay: 0.5 }),
      ];
    case 'section':
      return [
        text('caption', 'Part one', { x: MARGIN, y: 0.36, w: full, h: 0.06 }, { entrance: 'slide-right' }),
        text('title', 'Section title', { x: MARGIN, y: 0.43, w: full, h: 0.2 }, { entrance: 'mask', size: 11 }),
      ];
    case 'statement':
      return [
        text('title', 'One big idea, said plainly.', { x: 0.12, y: 0.3, w: 0.76, h: 0.4 }, { align: 'center', entrance: 'letters', size: 8, duration: 1.2 }),
      ];
    case 'bullets':
      return [
        text('title', 'Slide title', { x: MARGIN, y: 0.1, w: full, h: 0.16 }, { size: 6.4, entrance: 'mask' }),
        text('bullets', 'First point\nSecond point\nThird point', { x: MARGIN, y: 0.32, w: full, h: 0.56 }, { build: 1, revealLines: true, entrance: 'slide-left' }),
      ];
    case 'agenda':
      return [
        text('caption', 'Agenda', { x: MARGIN, y: 0.14, w: 0.3, h: 0.06 }),
        text('title', 'Today', { x: MARGIN, y: 0.2, w: 0.3, h: 0.2 }, { size: 9, entrance: 'mask' }),
        text('bullets', 'Where we are\nWhat changed\nWhat we do next\nQuestions', { x: 0.44, y: 0.2, w: 0.48, h: 0.64 }, { size: 4.6, entrance: 'slide-left', delay: 0.2 }),
      ];
    case 'split': {
      const gap = 0.05;
      const col = (full - gap) / 2;
      return [
        text('title', 'Slide title', { x: MARGIN, y: 0.1, w: full, h: 0.16 }, { size: 6.4, entrance: 'mask' }),
        text('body', 'Left column text.', { x: MARGIN, y: 0.32, w: col, h: 0.56 }),
        text('body', 'Right column text.', { x: MARGIN + col + gap, y: 0.32, w: col, h: 0.56 }, { build: 1 }),
      ];
    }
    case 'image-left':
      return [
        image({ x: 0, y: 0, w: 0.48, h: 1 }, { radius: 0, motion: 'drift', entrance: 'wipe', duration: 1.1 }),
        text('caption', 'Chapter', { x: 0.55, y: 0.28, w: 0.37, h: 0.06 }),
        text('title', 'A picture says it first', { x: 0.55, y: 0.34, w: 0.37, h: 0.24 }, { size: 6.8, entrance: 'words' }),
        text('body', 'A sentence or two that adds what the picture cannot.', { x: 0.55, y: 0.6, w: 0.37, h: 0.2 }, { entrance: 'blur', delay: 0.4 }),
      ];
    case 'image-full':
      return [
        image({ x: 0, y: 0, w: 1, h: 1 }, { radius: 0, shade: 0.6, motion: 'push-in', entrance: 'blur', duration: 1.4 }),
        text('title', 'A headline over the picture', { x: MARGIN, y: 0.6, w: 0.7, h: 0.2 }, { size: 8, entrance: 'words', delay: 0.4 }),
        text('subtitle', 'Short caption', { x: MARGIN, y: 0.8, w: 0.7, h: 0.08 }, { entrance: 'rise', delay: 0.8 }),
      ];
    case 'kpi':
      return [
        text('caption', 'What the number is', { x: MARGIN, y: 0.22, w: full, h: 0.06 }, { align: 'center', entrance: 'fade' }),
        kpi(14.2, 'Revenue this year', { x: MARGIN, y: 0.3, w: full, h: 0.44 }, { decimals: 1, prefix: '$', suffix: 'M', delta: '+28% on last year', align: 'center', entrance: 'zoom', size: 22 }),
      ];
    case 'kpi-row': {
      const gap = 0.04;
      const col = (full - gap * 2) / 3;
      const at = (i: number): DeckRect => ({ x: MARGIN + i * (col + gap), y: 0.38, w: col, h: 0.4 });
      return [
        text('title', 'Slide title', { x: MARGIN, y: 0.1, w: full, h: 0.16 }, { size: 6.4, entrance: 'mask' }),
        kpi(42, 'First number', at(0)),
        kpi(87, 'Second number', at(1), { suffix: '%', build: 1 }),
        kpi(3, 'Third number', at(2), { suffix: 'x', build: 2 }),
      ];
    }
    case 'chart':
      return [
        text('title', 'Revenue by quarter', { x: MARGIN, y: 0.08, w: full, h: 0.14 }, { size: 6.4, entrance: 'mask' }),
        sampleChart({ x: MARGIN, y: 0.28, w: full, h: 0.62 }),
      ];
    case 'chart-insight':
      return [
        text('caption', 'Results', { x: MARGIN, y: 0.12, w: 0.34, h: 0.06 }),
        text('title', 'Q4 is the strongest quarter yet', { x: MARGIN, y: 0.19, w: 0.34, h: 0.34 }, { size: 6.4, entrance: 'words' }),
        text('body', 'Revenue reached $14.2M, up 28% on Q1.', { x: MARGIN, y: 0.56, w: 0.32, h: 0.2 }, { build: 1, entrance: 'blur' }),
        sampleChart({ x: 0.48, y: 0.16, w: 0.44, h: 0.7 }, { chartType: 'area', highlight: -1 }),
      ];
    case 'quote':
      return [
        text('quote', '“A short quote that says the thing.”', { x: 0.12, y: 0.28, w: 0.76, h: 0.34 }, { entrance: 'words', duration: 1 }),
        text('caption', 'Name, role', { x: 0.12, y: 0.66, w: 0.76, h: 0.06 }, { build: 1, entrance: 'slide-right' }),
      ];
    case 'walk-in':
      // On screen while the audience comes in: the background keeps moving.
      return [
        text('caption', 'Welcome', { x: MARGIN, y: 0.34, w: full, h: 0.06 }, { align: 'center', entrance: 'fade', duration: 1.6 }),
        text('title', 'Presentation title', { x: MARGIN, y: 0.41, w: full, h: 0.18 }, { align: 'center', entrance: 'blur', size: 8.5, duration: 1.8, delay: 0.3, gradient: true }),
        text('subtitle', 'We begin shortly', { x: MARGIN, y: 0.62, w: full, h: 0.08 }, { align: 'center', entrance: 'fade', duration: 1.6, delay: 0.9 }),
      ];
    case 'closing':
      return [
        text('title', 'Thank you', { x: MARGIN, y: 0.36, w: full, h: 0.2 }, { align: 'center', entrance: 'letters', size: 11, gradient: true, duration: 1.2 }),
        text('subtitle', 'name@company.com · company.com', { x: MARGIN, y: 0.6, w: full, h: 0.08 }, { align: 'center', entrance: 'rise', delay: 0.6 }),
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
    theme: structuredClone(DECK_THEMES[0]),
    slides: [createSlide('title'), createSlide('bullets'), createSlide('kpi')],
  };
}

/** A copy of a slide with fresh ids, for Duplicate. */
export function duplicateSlide(slide: DeckSlide): DeckSlide {
  return {
    ...structuredClone(slide),
    id: newDeckId('slide'),
    // The copy keeps a link to each element, so Magic move can glide it.
    elements: slide.elements.map((el) => ({ ...structuredClone(el), id: newDeckId('el'), moveId: el.moveId ?? el.id })),
  };
}

/** A layout's elements for this deck: on a stage, placed on its screens. */
export function layoutElementsFor(deck: PresentationDeck, layout: DeckLayoutId): DeckElement[] {
  const elements = layoutElements(layout);
  return isMultiScreen(deck) ? placeOnStage(elements, layout, deckStage(deck)) : elements;
}

/** A new slide for this deck, laid out for its stage. */
export function createSlideFor(deck: PresentationDeck, layout: DeckLayoutId): DeckSlide {
  return { ...createSlide(layout), elements: layoutElementsFor(deck, layout) };
}

/** An element made for a 16:9 slide, put on this deck's main screen. */
export function placeElementFor<T extends DeckElement>(deck: PresentationDeck, el: T): T {
  return isMultiScreen(deck) ? (placeOnStage([el], 'blank', deckStage(deck))[0] as T) : el;
}
