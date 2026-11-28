/**
 * Stage Presenter: a presentation deck.
 *
 * A deck plays on a layer. Its slides are drawn by a web page built from the
 * deck (deckPage.ts) that runs in the app's offscreen page host, so a slide
 * is composited, mapped and sent to outputs like any other layer. The deck is
 * kept on the layer's source and saves with the project.
 *
 * Positions and sizes are fractions of the slide (0..1 from the top left).
 * Text sizes are a percent of the slide's height, so a slide reads the same
 * at any resolution.
 */

export const DECK_VERSION = 1;

export type DeckLayoutId =
  | 'title'
  | 'section'
  | 'bullets'
  | 'split'
  | 'kpi'
  | 'kpi-row'
  | 'quote'
  | 'blank';

export type DeckTextRole = 'title' | 'subtitle' | 'body' | 'bullets' | 'quote' | 'caption';

/** How an element arrives when its build step is reached. */
export type DeckEntrance = 'none' | 'fade' | 'rise' | 'wipe';

export type DeckAlign = 'left' | 'center' | 'right';

export interface DeckRect { x: number; y: number; w: number; h: number }

interface DeckElementBase {
  id: string;
  rect: DeckRect;
  /** 0: shown when the slide opens. 1, 2, …: shown on that click. */
  build: number;
  entrance: DeckEntrance;
}

export interface DeckTextElement extends DeckElementBase {
  kind: 'text';
  role: DeckTextRole;
  /** Plain text. Bullets are one per line. */
  text: string;
  align: DeckAlign;
  /** Text size override, percent of slide height. */
  size?: number;
  /** Bullets: each line is its own click after the first. */
  revealLines?: boolean;
}

export interface DeckKpiElement extends DeckElementBase {
  kind: 'kpi';
  value: number;
  decimals: number;
  prefix: string;
  suffix: string;
  label: string;
  /** Shown under the number, e.g. "+28% on last year". */
  delta: string;
  /** Count up from zero when it arrives. */
  countUp: boolean;
  align: DeckAlign;
}

export type DeckElement = DeckTextElement | DeckKpiElement;

export type DeckFont = 'sans' | 'serif' | 'mono' | 'condensed';

export interface DeckTheme {
  id: string;
  name: string;
  /** Slide fill. 'transparent' shows the layers below through the slide. */
  background: string;
  ink: string;
  inkMuted: string;
  accent: string;
  displayFont: DeckFont;
  bodyFont: DeckFont;
}

export interface DeckSlide {
  id: string;
  layout: DeckLayoutId;
  /** For the presenter; never shown on the slide. */
  notes: string;
  /** Overrides the theme's fill for this slide. */
  background?: string;
  elements: DeckElement[];
}

export interface PresentationDeck {
  version: typeof DECK_VERSION;
  name: string;
  /** The slide's shape, e.g. 1920 x 1080. The page letterboxes it to fit. */
  aspect: { width: number; height: number };
  theme: DeckTheme;
  slides: DeckSlide[];
}

/** Where a deck is: which slide, and how many clicks into it. */
export interface DeckStep { slide: number; build: number }

export const DECK_THEMES: readonly DeckTheme[] = [
  { id: 'night', name: 'Night', background: '#0b0b0d', ink: '#f2efe9', inkMuted: '#a29d94', accent: '#5278ff', displayFont: 'sans', bodyFont: 'sans' },
  { id: 'paper', name: 'Paper', background: '#f6f3ee', ink: '#1a1917', inkMuted: '#6b665e', accent: '#2f55e6', displayFont: 'serif', bodyFont: 'sans' },
  { id: 'stage', name: 'Over the stage', background: 'transparent', ink: '#ffffff', inkMuted: '#d6d2ca', accent: '#8aa2ff', displayFont: 'condensed', bodyFont: 'sans' },
  { id: 'mono', name: 'Terminal', background: '#050505', ink: '#e8e8e8', inkMuted: '#8c8c8c', accent: '#d6ff5c', displayFont: 'mono', bodyFont: 'mono' },
];

export const DECK_FONT_STACKS: Record<DeckFont, string> = {
  sans: '"Inter", "Segoe UI", "Helvetica Neue", Helvetica, Arial, system-ui, sans-serif',
  serif: '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, "Times New Roman", serif',
  mono: '"JetBrains Mono", "SF Mono", Menlo, Consolas, "Courier New", monospace',
  condensed: '"Bahnschrift Condensed", "Arial Narrow", "Helvetica Neue Condensed", "Roboto Condensed", sans-serif',
};

/** Default text sizes, percent of slide height. */
export const DECK_TEXT_SIZES: Record<DeckTextRole, number> = {
  title: 9,
  subtitle: 4.4,
  body: 3.6,
  bullets: 3.8,
  quote: 6,
  caption: 2.4,
};

export function newDeckId(prefix: string): string {
  const random = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${random}`;
}
