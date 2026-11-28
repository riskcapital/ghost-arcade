/**
 * A deck from anywhere outside the editor (a saved project, an AI model, an
 * MCP client) made into one the page can draw: unknown fields dropped,
 * numbers clamped, missing ids and fields filled. Problems that change what
 * the deck shows are reported, so a model can be told what it got wrong.
 */
import { createSlide } from './deckLayouts';
import {
  DECK_THEMES,
  DECK_VERSION,
  newDeckId,
  type DeckAlign,
  type DeckElement,
  type DeckEntrance,
  type DeckFont,
  type DeckLayoutId,
  type DeckRect,
  type DeckSlide,
  type DeckTextRole,
  type DeckTheme,
  type PresentationDeck,
} from './deckTypes';

const LAYOUTS: readonly DeckLayoutId[] = ['title', 'section', 'bullets', 'split', 'kpi', 'kpi-row', 'quote', 'blank'];
const ROLES: readonly DeckTextRole[] = ['title', 'subtitle', 'body', 'bullets', 'quote', 'caption'];
const ENTRANCES: readonly DeckEntrance[] = ['none', 'fade', 'rise', 'wipe'];
const ALIGNS: readonly DeckAlign[] = ['left', 'center', 'right'];
const FONTS: readonly DeckFont[] = ['sans', 'serif', 'mono', 'condensed'];

export const DECK_LIMITS = { slides: 200, elements: 24, text: 4000, builds: 40 } as const;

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

/** A CSS colour the page may use: #rgb, #rrggbb, #rrggbbaa or 'transparent'. */
export function deckColor(v: unknown, fallback: string): string {
  if (typeof v !== 'string') return fallback;
  const value = v.trim();
  if (value === 'transparent') return value;
  return /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value) ? value : fallback;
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
    };
  }
  if (raw.kind !== 'text') problems.push(`${where}: kind "${String(raw.kind)}" is not text or kpi, kept as text`);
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
  };
}

function theme(raw: unknown): DeckTheme {
  const preset = DECK_THEMES.find((t) => isObject(raw) && t.id === raw.id) ?? DECK_THEMES[0];
  if (!isObject(raw)) return { ...preset };
  return {
    id: str(raw.id, preset.id, 40),
    name: str(raw.name, preset.name, 60),
    background: deckColor(raw.background, preset.background),
    ink: deckColor(raw.ink, preset.ink),
    inkMuted: deckColor(raw.inkMuted, preset.inkMuted),
    accent: deckColor(raw.accent, preset.accent),
    displayFont: pick(raw.displayFont, FONTS, preset.displayFont),
    bodyFont: pick(raw.bodyFont, FONTS, preset.bodyFont),
  };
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
    return [{
      id: id(s.id, 'slide', slideIds),
      layout: pick(s.layout, LAYOUTS, 'blank'),
      notes: str(s.notes),
      ...(background ? { background } : {}),
      elements: rawElements.slice(0, DECK_LIMITS.elements)
        .map((e, j) => element(e, problems, `slide ${i + 1} element ${j + 1}`, elementIds))
        .filter((e): e is DeckElement => !!e),
    }];
  });
  const aspect = isObject(input.aspect) ? input.aspect : {};
  return {
    deck: {
      version: DECK_VERSION,
      name: str(input.name, 'Presentation', 120) || 'Presentation',
      aspect: { width: Math.round(num(aspect.width, 1920, 160, 16384)), height: Math.round(num(aspect.height, 1080, 90, 16384)) },
      theme: theme(input.theme),
      slides: slides.length ? slides : [createSlide('title')],
    },
    problems,
  };
}
