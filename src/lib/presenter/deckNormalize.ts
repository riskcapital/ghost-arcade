/**
 * A deck from anywhere outside the editor (a saved project, an AI model, an
 * MCP client) made into one the page can draw: unknown fields dropped,
 * numbers clamped, missing ids and fields filled. Problems that change what
 * the deck shows are reported, so a model can be told what it got wrong.
 */
import { createSlide } from './deckLayouts';
import { tidyRows } from './deckTable';
import { cleanIconNodes } from './deckIcons';
import { ICON_LOOKS, type DeckIconLook } from './deckIconArt';
import { DECK_FONT_IDS } from './deckFonts';
import { deckShader, lintBackdropShader } from './deckShaders';
import {
  DECK_THEMES,
  DECK_VERSION,
  newDeckId,
  type DeckAlign,
  type DeckBackdrop,
  type DeckChartType,
  type DeckDataSource,
  type DeckElement,
  type DeckEntrance,
  type DeckFont,
  type DeckImageMotion,
  type DeckLayoutId,
  type DeckRect,
  type DeckShapeDirection,
  type DeckShapeType,
  type DeckSlide,
  type DeckStage,
  type DeckStageShapeId,
  type DeckTextRole,
  type DeckTheme,
  type DeckTransition,
  type DeckMapLayout,
  type PresentationDeck,
} from './deckTypes';

const LAYOUTS: readonly DeckLayoutId[] = ['title', 'section', 'statement', 'bullets', 'agenda', 'split', 'image-left', 'image-full', 'kpi', 'kpi-row', 'chart', 'chart-insight', 'quote', 'walk-in', 'closing', 'blank'];
const MAP_LAYOUTS: readonly DeckMapLayout[] = ['topics', 'path', 'orbit'];
const TRANSITIONS: readonly DeckTransition[] = ['none', 'fade', 'dissolve', 'push', 'zoom', 'light-sweep', 'magic', 'fly'];
const ROLES: readonly DeckTextRole[] = ['title', 'subtitle', 'body', 'bullets', 'quote', 'caption'];
const ENTRANCES: readonly DeckEntrance[] = ['none', 'fade', 'rise', 'drop', 'slide-left', 'slide-right', 'zoom', 'blur', 'wipe', 'mask', 'words', 'letters', 'typewriter', 'draw'];
const ALIGNS: readonly DeckAlign[] = ['left', 'center', 'right'];
const CHARTS: readonly DeckChartType[] = ['column', 'bar', 'line', 'area', 'donut', 'progress'];
const SHAPES: readonly DeckShapeType[] = ['rect', 'rounded', 'ellipse', 'triangle', 'star', 'line', 'arrow'];
const DIRECTIONS: readonly DeckShapeDirection[] = ['across', 'down', 'diagonal', 'diagonal-up'];
const PAINT_NAMES = ['none', 'accent', 'accent2', 'ink', 'muted'];
/** A theme color by name, a #hex, or 'none'. */
const paint = (v: unknown, fallback: string): string =>
  typeof v === 'string' && (PAINT_NAMES.includes(v) || /^#[\da-f]{6}$/i.test(v)) ? v.toLowerCase() : fallback;
const MOTIONS: readonly DeckImageMotion[] = ['none', 'drift', 'push-in', 'pull-out'];
const STAGE_SHAPES: readonly DeckStageShapeId[] = ['single', 'wall', 'two', 'three', 'wings', 'confidence'];

export const DECK_LIMITS = {
  slides: 200,
  elements: 24,
  text: 4000,
  builds: 40,
  categories: 60,
  series: 6,
  imageBytes: 8_000_000,
  sources: 12,
  sheetRows: 500,
  sheetCols: 60,
} as const;

export interface DeckNormalizeResult { deck: PresentationDeck; problems: string[] }

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, fallback = '', max: number = DECK_LIMITS.text) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : fallback).slice(0, max);
const num = (v: unknown, fallback: number, min: number, max: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
};
const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);
const id = (v: unknown, prefix: string, used: Set<string>) => {
  let value = typeof v === 'string' && /^[\w-]{1,64}$/.test(v) ? v : newDeckId(prefix);
  while (used.has(value)) value = newDeckId(prefix);
  used.add(value);
  return value;
};

/** A CSS color the page may use: #rgb, #rrggbb, #rrggbbaa or 'transparent'. */
export function deckColor(v: unknown, fallback: string): string {
  if (typeof v !== 'string') return fallback;
  const value = v.trim();
  if (value === 'transparent') return value;
  return /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value) ? value : fallback;
}

/** A picture the page may show: an inline image only, never a link. */
export function deckImageSource(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  if (v.length > DECK_LIMITS.imageBytes * 1.4) return null;
  // SVG only ever shows as a CSS background, where its scripts do not run.
  return /^data:image\/(png|jpeg|webp|gif|avif|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(v) ? v : null;
}

function rect(v: unknown, problems: string[], where: string): DeckRect {
  if (!isObject(v)) {
    problems.push(`${where}: rect missing, placed full slide`);
    return { x: 0.08, y: 0.08, w: 0.84, h: 0.84 };
  }
  const x = num(v.x, 0.08, 0, 1);
  const y = num(v.y, 0.08, 0, 1);
  return { x, y, w: num(v.w, 0.84, 0.01, 1 - x || 0.01), h: num(v.h, 0.2, 0.01, 1 - y || 0.01) };
}

/** The deck's screens. Bad screens are dropped; none left means no stage. */
export function normalizeStage(raw: unknown, problems: string[]): DeckStage | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!isObject(raw) || !Array.isArray(raw.screens)) {
    problems.push('stage: not a stage, dropped');
    return undefined;
  }
  const used = new Set<string>();
  const screens = raw.screens.slice(0, 8).flatMap((v, i) => {
    if (!isObject(v) || !isObject(v.rect)) {
      problems.push(`stage screen ${i + 1}: no rect, dropped`);
      return [];
    }
    const x = num(v.rect.x, 0, 0, 0.99);
    const y = num(v.rect.y, 0, 0, 0.99);
    return [{
      id: id(v.id, 'screen', used),
      name: str(v.name, `Screen ${i + 1}`, 40) || `Screen ${i + 1}`,
      rect: { x, y, w: num(v.rect.w, 1, 0.01, 1 - x), h: num(v.rect.h, 1, 0.01, 1 - y) },
      width: Math.round(num(v.width, 1920, 16, 16384)),
      height: Math.round(num(v.height, 1080, 16, 16384)),
    }];
  });
  if (!screens.length) return undefined;
  const sd = isObject(raw.speakerDisplay) ? raw.speakerDisplay : null;
  const speakerDisplay = sd && Number.isFinite(Number(sd.id))
    ? { id: Number(sd.id), label: str(sd.label, '', 120), width: Math.round(num(sd.width, 1920, 1, 16384)), height: Math.round(num(sd.height, 1080, 1, 16384)), scaleFactor: num(sd.scaleFactor, 1, 0.25, 8) }
    : null;
  return {
    shape: pick(raw.shape, STAGE_SHAPES, 'single'),
    screens,
    speakerMonitor: raw.speakerMonitor === true,
    ...(speakerDisplay ? { speakerDisplay } : {}),
  };
}

export function normalizeBackdrop(raw: unknown, problems: string[], where: string): DeckBackdrop | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!isObject(raw)) {
    problems.push(`${where}: backdrop is not an object, dropped`);
    return undefined;
  }
  const base = {
    speed: num(raw.speed, 0.6, 0, 2),
    intensity: num(raw.intensity, 1, 0, 1),
    vignette: num(raw.vignette, 0.35, 0, 1),
    grain: num(raw.grain, 0.2, 0, 1),
    ...(num(raw.react, 0, 0, 1) > 0 ? { react: num(raw.react, 0, 0, 1) } : {}),
  };
  if (raw.kind === 'solid') return { kind: 'solid', ...base };
  if (raw.kind === 'gradient') return { kind: 'gradient', ...base };
  if (raw.shader === 'custom' || (typeof raw.code === 'string' && !raw.shader)) {
    const code = str(raw.code, '', 12000);
    const lint = lintBackdropShader(code);
    if (lint) {
      problems.push(`${where}: custom shader rejected (${lint}); used a plain fill`);
      return { kind: 'solid', ...base };
    }
    return { kind: 'shader', shader: 'custom', code, ...base };
  }
  if (!deckShader(String(raw.shader ?? ''))) {
    problems.push(`${where}: no background called "${String(raw.shader)}"; used a plain fill`);
    return { kind: 'solid', ...base };
  }
  return { kind: 'shader', shader: String(raw.shader), ...base };
}

function timing(raw: Raw) {
  const out: { duration?: number; delay?: number } = {};
  if (raw.duration !== undefined) out.duration = num(raw.duration, 0.7, 0.1, 6);
  if (raw.delay !== undefined) out.delay = num(raw.delay, 0, 0, 10);
  return out;
}

function element(raw: unknown, problems: string[], where: string, used: Set<string>): DeckElement | null {
  if (!isObject(raw)) {
    problems.push(`${where}: not an object, dropped`);
    return null;
  }
  const base = {
    id: id(raw.id, 'el', used),
    rect: rect(raw.rect, problems, where),
    build: Math.round(num(raw.build, 0, 0, DECK_LIMITS.builds)),
    entrance: pick(raw.entrance, ENTRANCES, 'fade'),
    ...timing(raw),
    ...(typeof raw.moveId === 'string' && /^[\w-]{1,64}$/.test(raw.moveId) ? { moveId: raw.moveId } : {}),
    ...(raw.locked === true ? { locked: true } : {}),
    ...(typeof raw.alt === 'string' && raw.alt.trim() ? { alt: str(raw.alt, '', 300).trim() } : {}),
  };
  if (raw.kind === 'kpi') {
    return {
      ...base,
      kind: 'kpi',
      value: num(raw.value, 0, -1e15, 1e15),
      decimals: Math.round(num(raw.decimals, 0, 0, 6)),
      prefix: str(raw.prefix, '', 8),
      suffix: str(raw.suffix, '', 8),
      label: str(raw.label, '', 200),
      delta: str(raw.delta, '', 200),
      countUp: raw.countUp !== false,
      align: pick(raw.align, ALIGNS, 'left'),
      ...(raw.size !== undefined ? { size: num(raw.size, 18, 4, 60) } : {}),
    };
  }
  if (raw.kind === 'image') {
    const src = deckImageSource(raw.src);
    if (!src) {
      problems.push(`${where}: picture must be an inline data:image URL; dropped`);
      return null;
    }
    return {
      ...base,
      kind: 'image',
      src,
      fit: raw.fit === 'contain' ? 'contain' : 'cover',
      ...(raw.role === 'logo' ? { role: 'logo' as const } : {}),
      radius: num(raw.radius, 0, 0, 20),
      motion: pick(raw.motion, MOTIONS, 'none'),
      shade: num(raw.shade, 0, 0, 1),
    };
  }
  if (raw.kind === 'chart') {
    const labels = (Array.isArray(raw.labels) ? raw.labels : []).slice(0, DECK_LIMITS.categories).map((l) => str(l, '', 60));
    const series = (Array.isArray(raw.series) ? raw.series : []).slice(0, DECK_LIMITS.series).flatMap((s, i) => {
      if (!isObject(s)) return [];
      const values = (Array.isArray(s.values) ? s.values : []).slice(0, labels.length).map((v) => num(v, 0, -1e15, 1e15));
      while (values.length < labels.length) values.push(0);
      return [{ name: str(s.name, `Series ${i + 1}`, 80), values }];
    });
    if (!labels.length || !series.length) problems.push(`${where}: chart has no labels or series`);
    const binding = isObject(raw.binding) && typeof raw.binding.sourceId === 'string'
      ? { sourceId: str(raw.binding.sourceId, '', 64), sheet: str(raw.binding.sheet, '', 80), range: str(raw.binding.range, '', 40) }
      : undefined;
    return {
      ...base,
      kind: 'chart',
      chartType: pick(raw.chartType, CHARTS, 'column'),
      labels,
      series,
      ...(binding ? { binding } : {}),
      highlight: Math.round(num(raw.highlight, -1, -1, DECK_LIMITS.categories)),
      showValues: raw.showValues !== false,
      prefix: str(raw.prefix, '', 8),
      suffix: str(raw.suffix, '', 8),
      decimals: Math.round(num(raw.decimals, 0, 0, 6)),
      stacked: raw.stacked === true,
      buildSeries: raw.buildSeries === true,
    };
  }
  if (raw.kind === 'poll') {
    const options = (Array.isArray(raw.options) ? raw.options : []).map((o) => str(o, '', 80)).filter(Boolean).slice(0, 6);
    return {
      ...base,
      kind: 'poll',
      question: str(raw.question, '', 200),
      options: options.length >= 2 ? options : [...options, 'Yes', 'No'].slice(0, Math.max(2, options.length)),
      qr: raw.qr !== false,
      pulse: raw.pulse !== false,
    };
  }
  if (raw.kind === 'video' && typeof raw.src === 'string' && raw.src.trim()) {
    const start = raw.start === undefined ? undefined : num(raw.start, 0, 0, 86400);
    const end = raw.end === undefined ? undefined : num(raw.end, 0, 0, 86400);
    return {
      ...base,
      kind: 'video',
      src: typeof raw.src === 'string' && !/^(javascript|data):/i.test(raw.src) ? raw.src.slice(0, 4096) : '',
      name: str(raw.name, '', 200),
      fit: raw.fit === 'contain' ? 'contain' : 'cover',
      radius: num(raw.radius, 0, 0, 50),
      loop: raw.loop === true,
      muted: raw.muted === true,
      ...(start ? { start } : {}),
      ...(end && end > (start ?? 0) ? { end } : {}),
    };
  }
  if (raw.kind === 'icon') {
    const nodes = cleanIconNodes(raw.nodes);
    if (nodes.length) {
      return {
        ...base,
        kind: 'icon',
        name: str(raw.name, 'icon', 80),
        ...(typeof raw.set === 'string' && /^[a-z0-9-]{1,32}$/.test(raw.set) ? { set: raw.set } : {}),
        nodes,
        ...(typeof raw.look === 'string' && (ICON_LOOKS as readonly string[]).includes(raw.look) && raw.look !== 'line' ? { look: raw.look as DeckIconLook } : {}),
        color: paint(raw.color, 'accent'),
        ...(raw.color2 !== undefined ? { color2: paint(raw.color2, 'accent2') } : {}),
        strokeWidth: num(raw.strokeWidth, 2, 0.5, 3.5),
        badge: raw.badge === 'circle' || raw.badge === 'square' || raw.badge === 'soft' ? raw.badge : 'none',
        badgeColor: paint(raw.badgeColor, 'accent'),
      };
    }
    problems.push(`${where}: an icon with no drawing ("${str(raw.name, '', 40)}" is not an icon in the set), dropped`);
    return null;
  }
  if (raw.kind === 'table') {
    const rows = tidyRows(raw.rows);
    if (rows.length) {
      const hl = raw.highlightRow === undefined ? undefined : Math.round(num(raw.highlightRow, -1, -1, rows.length - 1));
      return {
        ...base,
        kind: 'table',
        rows,
        header: raw.header !== false,
        firstColumn: raw.firstColumn === true,
        striped: raw.striped === true,
        lines: raw.lines === 'grid' || raw.lines === 'none' ? raw.lines : 'rows',
        ...(hl !== undefined && hl >= 0 ? { highlightRow: hl } : {}),
        ...(raw.size === undefined ? {} : { size: num(raw.size, 2.6, 1, 12) }),
        ...(raw.buildRows === true ? { buildRows: true } : {}),
      };
    }
  }
  if (raw.kind === 'shape') {
    const shape = pick(raw.shape, SHAPES, 'rect');
    const lineLike = shape === 'line' || shape === 'arrow';
    return {
      ...base,
      kind: 'shape',
      shape,
      fill: paint(raw.fill, lineLike ? 'none' : 'accent'),
      stroke: paint(raw.stroke, lineLike ? 'ink' : 'none'),
      strokeWidth: num(raw.strokeWidth, lineLike ? 0.5 : 0.3, 0, 5),
      radius: num(raw.radius, shape === 'rounded' ? 2 : 0, 0, 50),
      opacity: num(raw.opacity, 1, 0, 1),
      ...(lineLike ? { direction: pick(raw.direction, DIRECTIONS, 'across') } : {}),
      ...(raw.reverse === true ? { reverse: true } : {}),
      ...(typeof raw.text === 'string' && raw.text.trim() ? { text: str(raw.text, '', 400) } : {}),
      ...(raw.size === undefined ? {} : { size: num(raw.size, 3, 1, 20) }),
    };
  }
  if (raw.kind === 'live') {
    return {
      ...base,
      kind: 'live',
      layerId: typeof raw.layerId === 'string' && raw.layerId ? raw.layerId.slice(0, 64) : null,
      label: str(raw.label, '', 80),
      frame: raw.frame === true,
    };
  }
  if (raw.kind !== 'text') problems.push(`${where}: kind "${String(raw.kind)}" is not text, kpi, image, chart, live, poll, shape, video, table or icon; kept as text`);
  const role = pick(raw.role, ROLES, 'body');
  const size = raw.size === undefined ? undefined : num(raw.size, 4, 1, 40);
  return {
    ...base,
    kind: 'text',
    role,
    text: str(raw.text),
    align: pick(raw.align, ALIGNS, 'left'),
    ...(size !== undefined ? { size } : {}),
    ...(role === 'bullets' && raw.revealLines === true ? { revealLines: true } : {}),
    ...(raw.gradient === true ? { gradient: true } : {}),
  };
}

function theme(raw: unknown, problems: string[]): DeckTheme {
  const preset = DECK_THEMES.find((t) => isObject(raw) && t.id === raw.id) ?? DECK_THEMES[0];
  if (!isObject(raw)) return structuredClone(preset);
  const backdrop = raw.backdrop === undefined ? preset.backdrop : normalizeBackdrop(raw.backdrop, problems, 'theme');
  return {
    id: str(raw.id, preset.id, 40),
    name: str(raw.name, preset.name, 60),
    background: deckColor(raw.background, preset.background),
    ink: deckColor(raw.ink, preset.ink),
    inkMuted: deckColor(raw.inkMuted, preset.inkMuted),
    accent: deckColor(raw.accent, preset.accent),
    accent2: deckColor(raw.accent2, preset.accent2),
    displayFont: pick(raw.displayFont, DECK_FONT_IDS as readonly DeckFont[], preset.displayFont),
    bodyFont: pick(raw.bodyFont, DECK_FONT_IDS as readonly DeckFont[], preset.bodyFont),
    ...(backdrop ? { backdrop: structuredClone(backdrop) } : {}),
  };
}

function dataSources(raw: unknown, problems: string[]): DeckDataSource[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const used = new Set<string>();
  return raw.slice(0, DECK_LIMITS.sources).flatMap((s): DeckDataSource[] => {
    if (!isObject(s) || !isObject(s.sheets)) return [];
    const sheets: DeckDataSource['sheets'] = {};
    for (const [name, rows] of Object.entries(s.sheets).slice(0, 16)) {
      if (!Array.isArray(rows)) continue;
      sheets[str(name, 'Sheet', 80)] = rows.slice(0, DECK_LIMITS.sheetRows).map((row) => (Array.isArray(row) ? row : []).slice(0, DECK_LIMITS.sheetCols).map((cell) => (
        typeof cell === 'number' && Number.isFinite(cell) ? cell : cell === null || cell === undefined ? null : str(cell, '', 400)
      )));
    }
    if (!Object.keys(sheets).length) {
      problems.push('a data source had no sheets; dropped');
      return [];
    }
    return [{
      id: id(s.id, 'data', used),
      name: str(s.name, 'Data', 120),
      kind: s.kind === 'xlsx' || s.kind === 'csv' ? s.kind : 'paste',
      sheets,
      importedAt: str(s.importedAt, new Date().toISOString(), 40),
    }];
  });
}

/** Rehearsal times, kept only for slides the deck still has. */
function footerOf(raw: unknown): { footer?: PresentationDeck['footer'] } {
  if (!isObject(raw)) return {};
  const text = str(raw.text, '', 160).replace(/[\r\n]+/g, ' ').trim();
  const numbers = raw.numbers === true;
  if (!text && !numbers) return {};
  return { footer: { text, numbers, skipTitles: raw.skipTitles !== false } };
}

function rehearsal(raw: unknown, slides: DeckSlide[]): { rehearsal?: PresentationDeck['rehearsal'] } {
  if (!isObject(raw) || !isObject(raw.slides)) return {};
  const ids = new Set(slides.map((s) => s.id));
  const times: Record<string, number> = {};
  for (const [id, ms] of Object.entries(raw.slides)) {
    if (ids.has(id) && typeof ms === 'number' && Number.isFinite(ms) && ms >= 0) times[id] = Math.min(Math.round(ms), 6 * 3600000);
  }
  if (!Object.keys(times).length) return {};
  const target = typeof raw.targetMinutes === 'number' && raw.targetMinutes > 0 ? Math.min(600, Math.round(raw.targetMinutes)) : undefined;
  return { rehearsal: { at: str(raw.at, '', 40), slides: times, ...(target ? { targetMinutes: target } : {}) } };
}

export function normalizeDeck(raw: unknown): DeckNormalizeResult {
  const problems: string[] = [];
  const input = isObject(raw) ? raw : {};
  if (!isObject(raw)) problems.push('deck is not an object');
  const slideIds = new Set<string>();
  const elementIds = new Set<string>();
  const rawSlides = Array.isArray(input.slides) ? input.slides : [];
  if (rawSlides.length > DECK_LIMITS.slides) problems.push(`more than ${DECK_LIMITS.slides} slides, the rest dropped`);
  const slides: DeckSlide[] = rawSlides.slice(0, DECK_LIMITS.slides).flatMap((s, i): DeckSlide[] => {
    if (!isObject(s)) {
      problems.push(`slide ${i + 1}: not an object, dropped`);
      return [];
    }
    const rawElements = Array.isArray(s.elements) ? s.elements : [];
    if (rawElements.length > DECK_LIMITS.elements) problems.push(`slide ${i + 1}: more than ${DECK_LIMITS.elements} elements, the rest dropped`);
    const background = s.background === undefined ? undefined : deckColor(s.background, '');
    const backdrop = normalizeBackdrop(s.backdrop, problems, `slide ${i + 1}`);
    return [{
      id: id(s.id, 'slide', slideIds),
      layout: pick(s.layout, LAYOUTS, 'blank'),
      notes: str(s.notes),
      ...(background ? { background } : {}),
      ...(backdrop ? { backdrop } : {}),
      ...(TRANSITIONS.includes(s.transition as DeckTransition) && s.transition !== 'fade' ? { transition: s.transition as DeckTransition } : {}),
      elements: rawElements.slice(0, DECK_LIMITS.elements)
        .map((e, j) => element(e, problems, `slide ${i + 1} element ${j + 1}`, elementIds))
        .filter((e): e is DeckElement => !!e),
    }];
  });
  const aspect = isObject(input.aspect) ? input.aspect : {};
  const sources = dataSources(input.dataSources, problems);
  const stage = normalizeStage(input.stage, problems);
  return {
    deck: {
      version: DECK_VERSION,
      name: str(input.name, 'Presentation', 120) || 'Presentation',
      aspect: { width: Math.round(num(aspect.width, 1920, 160, 16384)), height: Math.round(num(aspect.height, 1080, 90, 16384)) },
      theme: theme(input.theme, problems),
      slides: slides.length ? slides : [createSlide('title')],
      ...(sources && sources.length ? { dataSources: sources } : {}),
      ...(stage ? { stage } : {}),
      ...(isObject(input.map) && MAP_LAYOUTS.includes(input.map.layout as DeckMapLayout) ? { map: { layout: input.map.layout as DeckMapLayout } } : {}),
      ...footerOf(input.footer),
      ...rehearsal(input.rehearsal, slides),
    },
    problems,
  };
}
