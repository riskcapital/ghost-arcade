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
import type { DeckIconLook } from './deckIconArt';

export const DECK_VERSION = 1;

export type DeckLayoutId =
  | 'title'
  | 'section'
  | 'statement'
  | 'bullets'
  | 'agenda'
  | 'split'
  | 'image-left'
  | 'image-full'
  | 'kpi'
  | 'kpi-row'
  | 'chart'
  | 'chart-insight'
  | 'quote'
  | 'walk-in'
  | 'closing'
  | 'blank';

export type DeckTextRole = 'title' | 'subtitle' | 'body' | 'bullets' | 'quote' | 'caption';

/** How an element arrives when its build step is reached. */
export type DeckEntrance =
  | 'none'
  | 'fade'
  | 'rise'
  | 'drop'
  | 'slide-left'
  | 'slide-right'
  | 'zoom'
  | 'blur'
  | 'wipe'
  | 'mask'
  | 'words'
  | 'letters'
  | 'typewriter'
  /** Icons: the lines draw themselves, then the fills fade in. */
  | 'draw';

export type DeckAlign = 'left' | 'center' | 'right';

export interface DeckRect { x: number; y: number; w: number; h: number }

interface DeckElementBase {
  id: string;
  rect: DeckRect;
  /** 0: shown when the slide opens. 1, 2, …: shown on that click. */
  build: number;
  entrance: DeckEntrance;
  /** Entrance length in seconds (default 0.7). */
  duration?: number;
  /** Seconds after its click before it starts. */
  delay?: number;
  /** Links copies of one element across slides (a duplicated slide keeps it),
   *  so Magic move glides it from where it was to where it is. */
  moveId?: string;
  /** Can't be moved, resized or deleted in the editor, and clicks go through it to what's beneath. */
  locked?: boolean;
  /** What it shows, in words, for people who can't see it (screen readers, exports). */
  alt?: string;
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
  /** Fill the text with the theme's accent-to-ink gradient. */
  gradient?: boolean;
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
  /** Number size, percent of slide height (default 18). */
  size?: number;
}

/** How a picture moves while its slide is up. */
export type DeckImageMotion = 'none' | 'drift' | 'push-in' | 'pull-out';

export interface DeckImageElement extends DeckElementBase {
  kind: 'image';
  /** A data: URL (pictures are kept in the deck, resized on the way in). */
  src: string;
  fit: 'cover' | 'contain';
  /** Corner radius, percent of slide height. */
  radius: number;
  motion: DeckImageMotion;
  /** Shade the picture so text over it reads. 0..1. */
  shade: number;
  /** A logo stays a small mark where it is: redesigns never blow it up into a photo. */
  role?: 'logo';
}

export type DeckChartType = 'column' | 'bar' | 'line' | 'area' | 'donut' | 'progress';

export interface DeckChartSeries { name: string; values: number[] }

export interface DeckChartElement extends DeckElementBase {
  kind: 'chart';
  chartType: DeckChartType;
  labels: string[];
  series: DeckChartSeries[];
  /** Where the numbers come from, so they can be fetched again. */
  binding?: { sourceId: string; sheet: string; range: string };
  /** A category to light up; the rest dim. -1 for none. */
  highlight: number;
  showValues: boolean;
  prefix: string;
  suffix: string;
  decimals: number;
  /** Stack the series instead of side by side (column, bar, area). */
  stacked: boolean;
  /** Each series arrives on its own click after the first. */
  buildSeries: boolean;
}

/**
 * A window onto a live layer of the project: a camera, an NDI feed, a video,
 * a shader. The layer itself is placed here, above the deck, while its slide
 * is up (and from its click on), so it is the real thing at full quality, not
 * a copy drawn into the slide.
 */
export interface DeckLiveElement extends DeckElementBase {
  kind: 'live';
  /** The project layer shown here; null until one is chosen. */
  layerId: string | null;
  /** The layer's name when it was chosen, shown on the slot in the editor. */
  label: string;
  /** A thin frame in the brand color around it. */
  frame: boolean;
}

/**
 * A live audience poll. In the show the app opens it on the website; the
 * slide shows its QR code and the answers filling up as the room votes.
 */
export interface DeckPollElement extends DeckElementBase {
  kind: 'poll';
  question: string;
  /** Two to six answers. */
  options: string[];
  /** Show the QR code and link beside the answers. */
  qr: boolean;
  /** Each vote that arrives makes the slide's background swell. */
  pulse: boolean;
}

export type DeckShapeType = 'rect' | 'rounded' | 'ellipse' | 'triangle' | 'star' | 'line' | 'arrow';
/** Which way a line or arrow runs inside its box. */
export type DeckShapeDirection = 'across' | 'down' | 'diagonal' | 'diagonal-up';
/** A theme color by name ('accent', 'accent2', 'ink', 'muted'), a #hex, or 'none'. */
export type DeckPaint = string;

/** Boxes, circles, lines and arrows, for diagrams and emphasis. */
export interface DeckShapeElement extends DeckElementBase {
  kind: 'shape';
  shape: DeckShapeType;
  fill: DeckPaint;
  stroke: DeckPaint;
  /** Outline (or line) thickness, percent of slide height. */
  strokeWidth: number;
  /** Corners of a rounded box, percent of slide height. */
  radius: number;
  /** 0..1 */
  opacity: number;
  /** Lines and arrows. */
  direction?: DeckShapeDirection;
  /** An arrow points the other way. */
  reverse?: boolean;
  /** Words inside it, centered (styled words allowed). */
  text?: string;
  /** Text size, percent of slide height (default 3). */
  size?: number;
}

/**
 * A video file on this computer, played on the slide. The deck keeps where
 * the file is, not the file: a deck moved to another computer needs it too.
 */
export interface DeckVideoElement extends DeckElementBase {
  kind: 'video';
  /** The file's path on this computer. */
  src: string;
  /** Its file name, to show when it can't be played. */
  name: string;
  fit: 'cover' | 'contain';
  /** Corner radius, percent of slide height. */
  radius: number;
  loop: boolean;
  /** Silent, whatever the screen. */
  muted: boolean;
  /** Seconds into the file to start from, and to stop at. */
  start?: number;
  end?: number;
}

/** A table of words and numbers. */
export interface DeckTableElement extends DeckElementBase {
  kind: 'table';
  /** Rows of cells, all the same width. Styled words allowed. */
  rows: string[][];
  /** The first row is the header. */
  header: boolean;
  /** The first column is bold (row names). */
  firstColumn: boolean;
  /** Every other row shaded. */
  striped: boolean;
  lines: 'rows' | 'grid' | 'none';
  /** A row picked out in the brand color (index into rows), or none. */
  highlightRow?: number;
  /** Text size, percent of slide height (default 2.6). */
  size?: number;
  /** After the header, each row on its own click. */
  buildRows?: boolean;
}

/** An icon in a theme color: as lines, flat filled, duotone or 3D. */
export interface DeckIconElement extends DeckElementBase {
  kind: 'icon';
  /** Its name in the icon set. */
  name: string;
  /** The catalog set it came from (default Lucide); see deckIcons.ts. */
  set?: string;
  /** Its drawing: SVG shapes on a 24 by 24 grid (see deckIcons.ts). */
  nodes: [string, Record<string, string>][];
  /** How it is drawn (default lines); see deckIconArt.ts. */
  look?: DeckIconLook;
  color: DeckPaint;
  /** Duotone's second tone (default the second accent). */
  color2?: DeckPaint;
  /** Line thickness on that grid (default 2). */
  strokeWidth: number;
  /** A disc, a rounded square, or a soft tinted tile behind it. */
  badge: 'none' | 'circle' | 'square' | 'soft';
  badgeColor: DeckPaint;
}

export type DeckElement = DeckTextElement | DeckKpiElement | DeckImageElement | DeckChartElement | DeckLiveElement | DeckPollElement | DeckShapeElement | DeckVideoElement | DeckTableElement | DeckIconElement;

/** Typefaces bundled with the app (deckFonts.ts). */
export type DeckFont = 'sans' | 'satoshi' | 'cabinet' | 'general' | 'switzer' | 'sora' | 'grotesk' | 'outfit' | 'manrope' | 'condensed' | 'mono' | 'serif';

/**
 * What is drawn behind a slide's content: a flat fill, a gradient, or an
 * animated shader. Shaders are colored from the theme, so one background
 * suits any brand.
 */
export interface DeckBackdrop {
  kind: 'solid' | 'gradient' | 'shader';
  /** Built-in shader id (deckShaders.ts), or 'custom' for `code`. */
  shader?: string;
  /** A custom shader's GLSL: the body of vec3 background(vec2 uv, float t). */
  code?: string;
  /** 0..2, how fast it moves. */
  speed: number;
  /** 0..1, how strong it is against the slide fill. */
  intensity: number;
  /** Darken toward the edges so text stays readable. 0..1. */
  vignette: number;
  /** Film grain. 0..1. */
  grain: number;
  /** 0..1: how much it swells with the show's music (bass and kick). Absent = still. */
  react?: number;
}

export interface DeckTheme {
  id: string;
  name: string;
  /** Slide fill. 'transparent' shows the layers below through the slide. */
  background: string;
  ink: string;
  inkMuted: string;
  accent: string;
  /** Second brand color, used by backgrounds and charts. */
  accent2: string;
  displayFont: DeckFont;
  bodyFont: DeckFont;
  /** The deck's default backdrop. */
  backdrop?: DeckBackdrop;
}

export interface DeckSlide {
  id: string;
  layout: DeckLayoutId;
  /** For the presenter; never shown on the slide. */
  notes: string;
  /** Overrides the theme's fill for this slide. */
  background?: string;
  /** Overrides the theme's backdrop for this slide. */
  backdrop?: DeckBackdrop;
  /** How this slide arrives from the one before (default: fade). */
  transition?: DeckTransition;
  elements: DeckElement[];
}

/**
 * How one slide becomes the next. Magic move glides every element the two
 * slides share (a duplicated slide's elements, or the same text or picture)
 * from its old place and size to its new one.
 */
export type DeckTransition = 'none' | 'fade' | 'dissolve' | 'push' | 'zoom' | 'light-sweep' | 'magic' | 'fly';

/** How the slides are laid out on the deck's map (see deckMap.ts). */
export type DeckMapLayout = 'topics' | 'path' | 'orbit';

export const DECK_TRANSITIONS: readonly { id: DeckTransition; name: string }[] = [
  { id: 'fade', name: 'Fade' },
  { id: 'dissolve', name: 'Dissolve' },
  { id: 'push', name: 'Push' },
  { id: 'zoom', name: 'Zoom through' },
  { id: 'light-sweep', name: 'Light sweep' },
  { id: 'magic', name: 'Magic move' },
  { id: 'fly', name: 'Fly across the map' },
  { id: 'none', name: 'Cut' },
];

/** A table brought in from a spreadsheet: sheet name to rows of cells. */
export interface DeckDataSource {
  id: string;
  name: string;
  kind: 'csv' | 'xlsx' | 'paste';
  sheets: Record<string, (string | number | null)[][]>;
  importedAt: string;
}

export interface PresentationDeck {
  version: typeof DECK_VERSION;
  name: string;
  /** The slide's shape, e.g. 1920 x 1080. The page letterboxes it to fit. */
  aspect: { width: number; height: number };
  theme: DeckTheme;
  slides: DeckSlide[];
  dataSources?: DeckDataSource[];
  /** The screens the deck is shown on. Absent = one screen the size of the slide. */
  stage?: DeckStage;
  /** Where the slides sit on the deck's map, for Fly and Overview. Absent = topics. */
  map?: { layout: DeckMapLayout };
  /** The last rehearsal's time on each slide, for pacing the real show. */
  rehearsal?: DeckRehearsal;
  /** A line along the bottom of every slide: words, the slide's number, or both. */
  footer?: DeckFooter;
}

export interface DeckFooter {
  /** Words on the left, e.g. the company and the date. */
  text: string;
  /** The slide's number on the right. */
  numbers: boolean;
  /** Left off title, section, walk-in and closing slides. */
  skipTitles: boolean;
}

/** Slides a footer leaves alone when it skips title slides. */
export const FOOTER_SKIPS: readonly string[] = ['title', 'section', 'walk-in', 'closing'];

export interface DeckRehearsal {
  /** When it was rehearsed (ISO time). */
  at: string;
  /** Milliseconds on each slide, by slide id. */
  slides: Record<string, number>;
  /** How long the talk should be, when the presenter said. */
  targetMinutes?: number;
}

export type DeckStageShapeId = 'single' | 'wall' | 'two' | 'three' | 'wings' | 'confidence';

/** One physical screen: where it sits on the stage, and its own pixel size. */
export interface DeckScreen {
  id: string;
  name: string;
  /** On the stage, 0..1 from the top left. */
  rect: DeckRect;
  width: number;
  height: number;
}

/**
 * The room's screens as one design surface. The deck's aspect is the whole
 * stage; each screen shows its part of it. Space between screens is part of
 * the stage but nobody sees it.
 */
export interface DeckStage {
  shape: DeckStageShapeId;
  screens: DeckScreen[];
  /** A monitor at the front of the stage shows the speaker view. */
  speakerMonitor: boolean;
  /** The display the speaker view goes on, as stage setup last found it. */
  speakerDisplay?: { id: number; label: string; width: number; height: number; scaleFactor: number } | null;
}

/** Where a deck is: which slide, and how many clicks into it. */
export interface DeckStep { slide: number; build: number }

/** The speaker view's timer: started, paused, and time spent paused (ms). */
export interface DeckTimer { startedAt: number; pausedAt: number | null; pausedMs: number }

function shaderBackdrop(shader: string, intensity = 1, extra: Partial<DeckBackdrop> = {}): DeckBackdrop {
  return { kind: 'shader', shader, speed: 0.6, intensity, vignette: 0.35, grain: 0.25, ...extra };
}

export const SOLID_BACKDROP: DeckBackdrop = { kind: 'solid', speed: 0, intensity: 1, vignette: 0, grain: 0 };

export const DECK_THEMES: readonly DeckTheme[] = [
  { id: 'midnight', name: 'Midnight', background: '#07080c', ink: '#f4f2ee', inkMuted: '#9a978f', accent: '#5278ff', accent2: '#b36bff', displayFont: 'cabinet', bodyFont: 'satoshi', backdrop: shaderBackdrop('glow', 0.9) },
  { id: 'aurora', name: 'Aurora', background: '#050a12', ink: '#eef6ff', inkMuted: '#8ba0b8', accent: '#3cf2c5', accent2: '#6a5cff', displayFont: 'general', bodyFont: 'general', backdrop: shaderBackdrop('aurora', 1) },
  { id: 'ember', name: 'Ember silk', background: '#120806', ink: '#fff4ec', inkMuted: '#c8a99a', accent: '#ff6a3d', accent2: '#ffb347', displayFont: 'sora', bodyFont: 'manrope', backdrop: shaderBackdrop('silk', 0.75) },
  { id: 'chrome', name: 'Liquid chrome', background: '#0b0d10', ink: '#ffffff', inkMuted: '#a8b0bb', accent: '#8fb8ff', accent2: '#ff9ad5', displayFont: 'outfit', bodyFont: 'outfit', backdrop: shaderBackdrop('liquid', 0.55, { vignette: 0.55 }) },
  { id: 'neon', name: 'Neon grid', background: '#07020f', ink: '#f7f0ff', inkMuted: '#a796c2', accent: '#ff3fa4', accent2: '#4af0ff', displayFont: 'condensed', bodyFont: 'grotesk', backdrop: shaderBackdrop('horizon', 1, { speed: 0.4 }) },
  { id: 'executive', name: 'Executive', background: '#0c1220', ink: '#f3f5f9', inkMuted: '#94a0b8', accent: '#d4af6a', accent2: '#5b7cfa', displayFont: 'serif', bodyFont: 'switzer', backdrop: shaderBackdrop('beams', 0.6) },
  { id: 'forest', name: 'Forest', background: '#06100c', ink: '#eef5ef', inkMuted: '#93a89a', accent: '#58e08f', accent2: '#c8f169', displayFont: 'sora', bodyFont: 'satoshi', backdrop: shaderBackdrop('smoke', 0.8) },
  { id: 'terminal', name: 'Terminal', background: '#050505', ink: '#ececec', inkMuted: '#8c8c8c', accent: '#d6ff5c', accent2: '#5cffb0', displayFont: 'mono', bodyFont: 'mono', backdrop: shaderBackdrop('contours', 0.55, { grain: 0.35, vignette: 0.5 }) },
  { id: 'studio', name: 'Studio light', background: '#f7f8fb', ink: '#0f1222', inkMuted: '#5d6378', accent: '#4b5bff', accent2: '#00c2a8', displayFont: 'cabinet', bodyFont: 'general', backdrop: shaderBackdrop('mesh', 0.35, { vignette: 0, grain: 0.1 }) },
  { id: 'paper', name: 'Paper', background: '#f5f2ec', ink: '#18171a', inkMuted: '#6b665e', accent: '#2f55e6', accent2: '#e8613c', displayFont: 'serif', bodyFont: 'switzer', backdrop: { ...SOLID_BACKDROP } },
  { id: 'gold', name: 'Gold dust', background: '#0a0806', ink: '#f8f1e4', inkMuted: '#b3a58c', accent: '#d9b26a', accent2: '#f0d9a8', displayFont: 'serif', bodyFont: 'switzer', backdrop: shaderBackdrop('gold-dust', 1, { speed: 0.5 }) },
  { id: 'deep-sea', name: 'Deep sea', background: '#03101a', ink: '#eaf6fb', inkMuted: '#86a7b6', accent: '#3fc7e6', accent2: '#2f6bff', displayFont: 'general', bodyFont: 'manrope', backdrop: shaderBackdrop('caustics', 0.85, { speed: 0.5 }) },
  { id: 'signal', name: 'Signal', background: '#05070d', ink: '#eef3ff', inkMuted: '#8c97b0', accent: '#4f8bff', accent2: '#39e0c8', displayFont: 'grotesk', bodyFont: 'grotesk', backdrop: shaderBackdrop('network', 1, { speed: 0.5 }) },
  { id: 'ignite', name: 'Ignite', background: '#0a0507', ink: '#fff3ee', inkMuted: '#c7a49a', accent: '#ff5a36', accent2: '#ffb020', displayFont: 'condensed', bodyFont: 'outfit', backdrop: shaderBackdrop('spotlights', 1, { speed: 0.5 }) },
  { id: 'velvet', name: 'Velvet', background: '#0d050c', ink: '#fbf0f7', inkMuted: '#b597aa', accent: '#b0306e', accent2: '#6a3cff', displayFont: 'serif', bodyFont: 'satoshi', backdrop: shaderBackdrop('velvet', 0.9, { speed: 0.4 }) },
  { id: 'stage', name: 'Over the stage', background: 'transparent', ink: '#ffffff', inkMuted: '#ddd8d0', accent: '#8aa2ff', accent2: '#ff7ad9', displayFont: 'condensed', bodyFont: 'sans', backdrop: { ...SOLID_BACKDROP } },
];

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
