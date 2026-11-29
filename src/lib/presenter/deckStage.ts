/**
 * The stage: the room's screens as one design surface.
 *
 * A deck is designed across the whole stage. Each screen shows its part, and
 * the app makes the outputs from it (crops of the master canvas). Slides made
 * for one 16:9 screen are placed on the stage's main screen; a few layouts
 * with natural columns spread one column per screen when the counts match.
 */
import { DECK_TEXT_SIZES, type DeckElement, type DeckLayoutId, type DeckRect, type DeckScreen, type DeckStage, type DeckStageShapeId, type PresentationDeck } from './deckTypes';

export interface StageShape {
  id: DeckStageShapeId;
  name: string;
  /** One line for the picker, in plain words. */
  hint: string;
  width: number;
  height: number;
  screens: DeckScreen[];
  speakerMonitor: boolean;
}

function screen(id: string, name: string, x: number, y: number, w: number, h: number, width: number, height: number): DeckScreen {
  return { id, name, rect: { x, y, w, h }, width, height };
}

/** Pixel layouts are the common sizes: HD screens, a 32:9 LED wall, 720p side screens. */
export const STAGE_SHAPES: readonly StageShape[] = [
  {
    id: 'single', name: 'One screen', hint: 'A TV, a projector or a laptop.',
    width: 1920, height: 1080, speakerMonitor: false,
    screens: [screen('main', 'Screen', 0, 0, 1, 1, 1920, 1080)],
  },
  {
    id: 'confidence', name: 'Screen and speaker monitor', hint: 'The audience sees the slides; a monitor at your feet shows your notes and what comes next.',
    width: 1920, height: 1080, speakerMonitor: true,
    screens: [screen('main', 'Screen', 0, 0, 1, 1, 1920, 1080)],
  },
  {
    id: 'wall', name: 'Wide LED wall', hint: 'One very wide screen behind the stage.',
    width: 3840, height: 1080, speakerMonitor: false,
    screens: [screen('main', 'LED wall', 0, 0, 1, 1, 3840, 1080)],
  },
  {
    id: 'two', name: 'Two side by side', hint: 'Two screens next to each other.',
    width: 3840, height: 1080, speakerMonitor: false,
    screens: [screen('left', 'Left', 0, 0, 0.5, 1, 1920, 1080), screen('right', 'Right', 0.5, 0, 0.5, 1, 1920, 1080)],
  },
  {
    id: 'three', name: 'Three in a row', hint: 'Three screens edge to edge, one picture across them.',
    width: 5760, height: 1080, speakerMonitor: false,
    screens: [
      screen('left', 'Left', 0, 0, 1 / 3, 1, 1920, 1080),
      screen('center', 'Center', 1 / 3, 0, 1 / 3, 1, 1920, 1080),
      screen('right', 'Right', 2 / 3, 0, 1 / 3, 1, 1920, 1080),
    ],
  },
  {
    id: 'wings', name: 'Center and two side screens', hint: 'A big screen in the middle and a smaller one on each side, with gaps between.',
    width: 5120, height: 1080, speakerMonitor: false,
    screens: [
      screen('left', 'Left side', 0, 180 / 1080, 1280 / 5120, 720 / 1080, 1280, 720),
      screen('center', 'Center', 1600 / 5120, 0, 1920 / 5120, 1, 1920, 1080),
      screen('right', 'Right side', 3840 / 5120, 180 / 1080, 1280 / 5120, 720 / 1080, 1280, 720),
    ],
  },
];

export function stageShape(id: string | undefined): StageShape {
  return STAGE_SHAPES.find((s) => s.id === id) ?? STAGE_SHAPES[0];
}

export function stageFromShape(id: DeckStageShapeId): DeckStage {
  const shape = stageShape(id);
  return { shape: shape.id, screens: structuredClone(shape.screens), speakerMonitor: shape.speakerMonitor };
}

/** The deck's stage; a deck without one is a single screen its own size. */
export function deckStage(deck: PresentationDeck): DeckStage {
  return deck.stage ?? {
    shape: 'single',
    screens: [screen('main', 'Screen', 0, 0, 1, 1, deck.aspect.width, deck.aspect.height)],
    speakerMonitor: false,
  };
}

/** True when the stage is more than one plain screen the size of the slide. */
export function isMultiScreen(deck: PresentationDeck): boolean {
  const stage = deckStage(deck);
  return stage.screens.length > 1 || !fills(stage.screens[0]?.rect);
}

function fills(r: DeckRect | undefined): boolean {
  return !!r && r.x <= 0.001 && r.y <= 0.001 && r.w >= 0.999 && r.h >= 0.999;
}

/** Screens left to right (then top to bottom). */
export function screensInOrder(stage: DeckStage): DeckScreen[] {
  return stage.screens.slice().sort((a, b) => (a.rect.x - b.rect.x) || (a.rect.y - b.rect.y));
}

/** The screen a single-screen slide goes on: the biggest, the one nearest the middle on a tie. */
export function mainScreen(stage: DeckStage): DeckScreen {
  let best = stage.screens[0];
  for (const s of stage.screens) {
    const area = s.rect.w * s.rect.h;
    const bestArea = best.rect.w * best.rect.h;
    const mid = Math.abs(s.rect.x + s.rect.w / 2 - 0.5);
    const bestMid = Math.abs(best.rect.x + best.rect.w / 2 - 0.5);
    if (area > bestArea + 1e-6 || (Math.abs(area - bestArea) <= 1e-6 && mid < bestMid - 1e-6)) best = s;
  }
  return best;
}

/** The screen an element sits on: the one holding its middle, or the main one. */
export function screenOfRect(stage: DeckStage, r: DeckRect): DeckScreen {
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  return stage.screens.find((s) => cx >= s.rect.x && cx <= s.rect.x + s.rect.w && cy >= s.rect.y && cy <= s.rect.y + s.rect.h) ?? mainScreen(stage);
}

/** A rect inside `from` moved to the same place inside `to`. */
export function mapRect(r: DeckRect, from: DeckRect, to: DeckRect): DeckRect {
  return {
    x: to.x + ((r.x - from.x) / from.w) * to.w,
    y: to.y + ((r.y - from.y) / from.h) * to.h,
    w: (r.w / from.w) * to.w,
    h: (r.h / from.h) * to.h,
  };
}

/** Type and numbers are sized against the stage's height; keep them the same on screen. */
function rescale(el: DeckElement, k: number): DeckElement {
  if (Math.abs(k - 1) < 0.001) return el;
  if (el.kind === 'text') return { ...el, size: round((el.size ?? DECK_TEXT_SIZES[el.role]) * k) };
  if (el.kind === 'kpi') return { ...el, size: round((el.size ?? 18) * k) };
  return el;
}

function round(v: number): number { return Math.round(v * 100) / 100; }

function moved(el: DeckElement, rect: DeckRect, k: number): DeckElement {
  return rescale({ ...el, rect }, k);
}

const FULL: DeckRect = { x: 0, y: 0, w: 1, h: 1 };
const SIDE_MARGIN = 0.08;

/** Layouts whose columns can each take a screen of their own. */
const SPREAD_COLUMNS: Partial<Record<DeckLayoutId, number>> = { 'kpi-row': 3, split: 2, 'image-left': 2 };

/**
 * Elements made for one 16:9 slide, placed on a stage. A spread layout puts
 * each column on its own screen when the stage has exactly that many; the
 * rest goes on the main screen.
 */
export function placeOnStage(elements: DeckElement[], layout: DeckLayoutId, stage: DeckStage): DeckElement[] {
  const main = mainScreen(stage);
  const inMain = (el: DeckElement) => moved(el, mapRect(el.rect, FULL, main.rect), main.rect.h);
  const cols = SPREAD_COLUMNS[layout];
  const ordered = screensInOrder(stage);
  if (!cols || ordered.length !== cols) return elements.map(inMain);
  const slack = 0.04;
  return elements.map((el) => {
    const col = Array.from({ length: cols }, (_, j) => j).find((j) => el.rect.x >= j / cols - slack && el.rect.x + el.rect.w <= (j + 1) / cols + slack);
    if (col === undefined) return inMain(el);
    const target = ordered[col].rect;
    const band: DeckRect = { x: col / cols, y: 0, w: 1 / cols, h: 1 };
    if (el.kind === 'image') return moved(el, mapRect(el.rect, band, target), target.h);
    // Text, numbers and charts keep the slide's side margins on their own screen.
    const rect = {
      x: target.x + SIDE_MARGIN * target.w,
      y: target.y + el.rect.y * target.h,
      w: (1 - SIDE_MARGIN * 2) * target.w,
      h: el.rect.h * target.h,
    };
    const placed = moved(el, rect, target.h);
    return placed.kind === 'kpi' ? { ...placed, align: 'center' } : placed;
  });
}

/**
 * The deck on another stage. Slides from a single screen are placed as new
 * slides would be; slides already on a stage keep each element on the same
 * screen (left stays left), or go to the main one.
 */
export function applyStage(deck: PresentationDeck, shapeId: DeckStageShapeId): PresentationDeck {
  const shape = stageShape(shapeId);
  const next = stageFromShape(shape.id);
  const before = deckStage(deck);
  const fromSingle = !isMultiScreen(deck);
  const nextMain = mainScreen(next);
  const slides = deck.slides.map((slide) => {
    if (fromSingle) return { ...slide, elements: placeOnStage(slide.elements, slide.layout, next) };
    return {
      ...slide,
      elements: slide.elements.map((el) => {
        const from = screenOfRect(before, el.rect);
        const to = next.screens.find((s) => s.id === from.id) ?? next.screens.find((s) => s.name === from.name) ?? nextMain;
        return moved(el, mapRect(el.rect, from.rect, to.rect), to.rect.h / from.rect.h);
      }),
    };
  });
  return {
    ...deck,
    aspect: { width: shape.width, height: shape.height },
    slides,
    ...(shape.id === 'single' ? { stage: undefined } : { stage: next }),
  };
}

/** A part of the stage drawn by one page: a screen, or a tile of one too wide for one page. */
export interface StagePart {
  id: string;
  screenId: string;
  name: string;
  rect: DeckRect;
  width: number;
  height: number;
}

/** The longest edge one page draws at full sharpness. */
export const PART_MAX_EDGE = 1920;

/**
 * How the stage is drawn: one page per screen (split again when a screen is
 * wider than a page can draw sharply). A single plain screen is one part.
 */
export function stageParts(deck: PresentationDeck): StagePart[] {
  const stage = deckStage(deck);
  const parts: StagePart[] = [];
  for (const s of screensInOrder(stage)) {
    const cols = Math.max(1, Math.ceil(s.width / PART_MAX_EDGE - 0.001));
    const rows = Math.max(1, Math.ceil(s.height / PART_MAX_EDGE - 0.001));
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        parts.push({
          id: cols * rows > 1 ? `${s.id}-${r}-${c}` : s.id,
          screenId: s.id,
          name: cols * rows > 1 ? `${s.name} ${r * cols + c + 1}` : s.name,
          rect: { x: s.rect.x + (s.rect.w * c) / cols, y: s.rect.y + (s.rect.h * r) / rows, w: s.rect.w / cols, h: s.rect.h / rows },
          width: Math.round(s.width / cols),
          height: Math.round(s.height / rows),
        });
      }
    }
  }
  return parts;
}

/** The stage as plain words, e.g. "3 screens · 5760 × 1080". */
export function stageSummary(deck: PresentationDeck): string {
  const stage = deckStage(deck);
  const n = stage.screens.length;
  return `${n === 1 ? '1 screen' : `${n} screens`} · ${deck.aspect.width} × ${deck.aspect.height}`;
}

/** A deck (a template, an AI draft) moved onto another deck's stage. */
export function onStageOf(deck: PresentationDeck, from: PresentationDeck): PresentationDeck {
  if (!from.stage) return deck;
  const placed = applyStage(deck, from.stage.shape);
  return { ...placed, aspect: { ...from.aspect }, stage: structuredClone(from.stage) };
}
