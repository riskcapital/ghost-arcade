/**
 * The deck as one map: every slide has a place on a large canvas, and the
 * Fly transition (and Overview) moves a camera across it instead of cutting
 * from slide to slide.
 *
 * A place is the slide's center and size on the map. x is in slide widths and
 * y in slide heights, so a place of size 1 is exactly one slide; the camera at
 * a slide's place shows that slide filling the stage.
 */
import type { DeckLayoutId, DeckMapLayout, DeckSlide, PresentationDeck } from './deckTypes';

export interface DeckPlace {
  x: number;
  y: number;
  /** Size, 1 = a whole slide. */
  s: number;
}

export const DECK_MAP_LAYOUTS: readonly { id: DeckMapLayout; name: string; hint: string }[] = [
  { id: 'topics', name: 'Topics', hint: 'Each section is a topic; its slides sit beneath it, smaller, so the talk zooms into details and back out.' },
  { id: 'path', name: 'Path', hint: 'The slides wind across the map in order, like a road.' },
  { id: 'orbit', name: 'Orbit', hint: 'The first slide in the center, the rest around it.' },
];

/** Slides that start a topic in the Topics layout. */
const TOPIC_LAYOUTS: ReadonlySet<DeckLayoutId> = new Set(['title', 'section', 'walk-in', 'closing', 'agenda']);

const TOPIC_GAP = 1.45;
const DETAIL_SIZE = 0.3;
const DETAIL_GAP = 0.05;
const DETAIL_COLUMNS = 3;

export function deckMapLayout(deck: PresentationDeck): DeckMapLayout {
  return deck.map?.layout ?? 'topics';
}

/** Where each slide sits on the map, in slide order. */
export function mapPlaces(deck: PresentationDeck): DeckPlace[] {
  const slides = deck.slides;
  switch (deckMapLayout(deck)) {
    case 'path': return pathPlaces(slides.length);
    case 'orbit': return orbitPlaces(slides.length);
    default: return topicPlaces(slides);
  }
}

function pathPlaces(n: number): DeckPlace[] {
  const perRow = n <= 4 ? Math.max(1, n) : n <= 9 ? 3 : 4;
  return Array.from({ length: n }, (_x, i) => {
    const row = Math.floor(i / perRow);
    const col = i % perRow;
    // Every other row runs back, so the road winds.
    const c = row % 2 ? perRow - 1 - col : col;
    return { x: c * 1.25, y: row * 1.32, s: 1 };
  });
}

function orbitPlaces(n: number): DeckPlace[] {
  if (!n) return [];
  const around = n - 1;
  const size = around > 10 ? 0.34 : 0.42;
  // Room for every slide around the circle without touching.
  const radius = Math.max(1.35, (around * size * 1.25) / (2 * Math.PI) + 0.85);
  return [{ x: 0, y: 0, s: 1 }, ...Array.from({ length: around }, (_x, i) => {
    const a = -Math.PI / 2 + (i / around) * Math.PI * 2;
    return { x: Math.cos(a) * radius, y: Math.sin(a) * radius, s: size };
  })];
}

function topicPlaces(slides: readonly DeckSlide[]): DeckPlace[] {
  const places: DeckPlace[] = [];
  let topic: DeckPlace = { x: 0, y: 0, s: 1 };
  let topics = 0;
  let details = 0;
  slides.forEach((slide, i) => {
    // The first slide, and each section-like slide, starts a topic: along a
    // gentle wave, so the flight between topics curves.
    if (i === 0 || TOPIC_LAYOUTS.has(slide.layout)) {
      const k = topics++;
      topic = { x: k * TOPIC_GAP, y: Math.sin(k * 0.9) * 0.45, s: 1 };
      details = 0;
      places.push(topic);
      return;
    }
    // A detail: beneath its topic, smaller, in rows of three.
    const row = Math.floor(details / DETAIL_COLUMNS);
    const col = details % DETAIL_COLUMNS;
    details += 1;
    const step = DETAIL_SIZE + DETAIL_GAP;
    places.push({
      x: topic.x + (col - (DETAIL_COLUMNS - 1) / 2) * step,
      y: topic.y + 0.5 + 0.14 + DETAIL_SIZE / 2 + row * (DETAIL_SIZE + DETAIL_GAP * 1.6),
      s: DETAIL_SIZE,
    });
  });
  return places;
}

/** The camera that shows the whole map, with a little room around it. */
export function overviewPlace(places: readonly DeckPlace[]): DeckPlace {
  if (!places.length) return { x: 0, y: 0, s: 1 };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of places) {
    x0 = Math.min(x0, p.x - p.s / 2); x1 = Math.max(x1, p.x + p.s / 2);
    y0 = Math.min(y0, p.y - p.s / 2); y1 = Math.max(y1, p.y + p.s / 2);
  }
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, s: Math.max(x1 - x0, y1 - y0) * 1.08 };
}
