/**
 * LED rows on the Timeline: every WLED controller, and each of its named
 * ranges, is a row (an "LEDs" group, like the pieces). A row's id is its
 * spot id (`led:<controller>` or `led:<controller>#<range>`), the same id
 * the where lines use for the fixture.
 *
 * Blocks on an LED row (`TimelineLedClip`):
 *   follow    the projected picture sampled at the fixture's mapped region
 *   effect    a pattern from the WLED pattern catalog, with its params
 *   colour    one colour
 *   gradient  colour → second colour along the strip (moving with speed)
 *   chase     a runner of colour along the strip
 *   look      a shape Look's colours carried onto the strip
 *   media     a shader, video or image played across the fixture's LEDs as
 *             a picture (the fixture's LEDs are its pixels; see ledMedia.ts)
 *
 * An LED row with blocks is dark between them (black frames keep WLED from
 * falling back to its own effect); a row with no blocks anywhere leaves the
 * controller to the project's own LED output. Saved in the Timeline as
 * plain JSON (`ledClips`); see normalizeLedClip.
 */
import type { ShowClipMedia, WLEDEffect, WLEDPatternId } from '../../types';
import { WLED_PATTERN_CATALOG } from '../../wled/effects';
import { normalizeWhere, type WhereSpec } from '../where/whereModel';
import { generateUUID } from '../../utils/uuid';

export const LED_BLOCK_KINDS = ['follow', 'effect', 'colour', 'gradient', 'chase', 'look', 'media'] as const;
/** How a media block's picture sits on the fixture's LED layout. */
export type LedMediaFit = 'stretch' | 'fill' | 'contain';
export const LED_MEDIA_FITS: readonly LedMediaFit[] = ['fill', 'stretch', 'contain'];
export type LedBlockKind = (typeof LED_BLOCK_KINDS)[number];

export interface TimelineLedClip {
  id: string;
  /** The LED row: `led:<controllerId>` or `led:<controllerId>#<rangeId>`. */
  rowId: string;
  startTime: number;
  duration: number;
  fadeIn: number;
  fadeOut: number;
  kind: LedBlockKind;
  /** '#rrggbb'. */
  color: string;
  color2: string;
  /** Effect and chase: what the LEDs the pattern leaves off show ('#rrggbb'); unset: dark. */
  fallback?: string;
  /** 0..1 multiplier on the block's light. */
  brightness: number;
  /** Cycles a second (gradient, chase, look); the pattern's own speed (effect). */
  speed: number;
  /** Chase: runner length, fraction of the strip. */
  width: number;
  /** Effect: how strongly the pattern applies, 0..1. */
  amount: number;
  pattern?: WLEDPatternId;
  params?: Record<string, number>;
  lookId?: string;
  paletteId?: string;
  where?: WhereSpec | null;
  label?: string;
  /** Media: what plays on the LEDs (a shader, video or image). */
  media?: ShowClipMedia;
  /** Media: how its picture sits on the LEDs' layout (default fill). */
  fit?: LedMediaFit;
}

export const LED_DEFAULT_SECONDS = 8;
const MIN_SECONDS = 0.05;

const HEX = /^#[0-9a-f]{6}$/i;
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const PATTERNS = new Set<string>(WLED_PATTERN_CATALOG.map((p) => p.id));

export function isLedRowId(id: string): boolean {
  return id.startsWith('led:') && id.length > 4;
}

export function normalizeLedClip(raw: unknown): TimelineLedClip | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Record<string, unknown>;
  if (typeof c.rowId !== 'string' || !isLedRowId(c.rowId)) return null;
  const kind = (LED_BLOCK_KINDS as readonly string[]).includes(String(c.kind)) ? (c.kind as LedBlockKind) : 'colour';
  const duration = Math.max(MIN_SECONDS, num(c.duration, LED_DEFAULT_SECONDS));
  const clip: TimelineLedClip = {
    id: typeof c.id === 'string' && c.id ? c.id : generateUUID(),
    rowId: c.rowId,
    startTime: Math.max(0, num(c.startTime, 0)),
    duration,
    fadeIn: clamp(num(c.fadeIn, 0), 0, duration),
    fadeOut: clamp(num(c.fadeOut, 0), 0, duration),
    kind,
    color: typeof c.color === 'string' && HEX.test(c.color) ? c.color.toLowerCase() : '#ff2bd6',
    color2: typeof c.color2 === 'string' && HEX.test(c.color2) ? c.color2.toLowerCase() : '#00e5ff',
    brightness: clamp(num(c.brightness, 1), 0, 1),
    speed: clamp(num(c.speed, kind === 'chase' ? 0.5 : kind === 'effect' ? 0.5 : 0), 0, 8),
    width: clamp(num(c.width, 0.15), 0.01, 1),
    amount: clamp(num(c.amount, 1), 0, 1),
  };
  if (typeof c.pattern === 'string' && PATTERNS.has(c.pattern)) clip.pattern = c.pattern as WLEDPatternId;
  if (c.params && typeof c.params === 'object') {
    const params: Record<string, number> = {};
    for (const [k, v] of Object.entries(c.params as Record<string, unknown>)) if (typeof v === 'number' && Number.isFinite(v)) params[k] = v;
    if (Object.keys(params).length) clip.params = params;
  }
  if (typeof c.fallback === 'string' && HEX.test(c.fallback)) clip.fallback = c.fallback.toLowerCase();
  if (typeof c.lookId === 'string' && c.lookId) clip.lookId = c.lookId;
  if (typeof c.paletteId === 'string' && c.paletteId) clip.paletteId = c.paletteId;
  const where = normalizeWhere(c.where);
  if (where) clip.where = { ...where, members: 'leds' };
  if (typeof c.label === 'string' && c.label) clip.label = c.label;
  if (kind === 'media') {
    const m = c.media as Record<string, unknown> | undefined;
    if (!m || typeof m !== 'object' || !['shader', 'video', 'image'].includes(String(m.kind))) return null;
    clip.media = { ...(m as unknown as ShowClipMedia) };
    clip.fit = (LED_MEDIA_FITS as readonly string[]).includes(String(c.fit)) ? (c.fit as LedMediaFit) : 'fill';
  }
  return clip;
}

export function normalizeLedClips(raw: unknown): TimelineLedClip[] {
  return (Array.isArray(raw) ? raw : [])
    .map(normalizeLedClip)
    .filter((c): c is TimelineLedClip => c !== null)
    .sort((a, b) => a.startTime - b.startTime || (a.id < b.id ? -1 : 1));
}

export function ledClipEnd(c: Pick<TimelineLedClip, 'startTime' | 'duration'>): number {
  return c.startTime + c.duration;
}

/** Fades in and out as a 0..1 gain at show time `t` (0 outside the block). */
export function ledClipGain(c: TimelineLedClip, t: number): number {
  if (t < c.startTime - 1e-9 || t >= ledClipEnd(c) - 1e-9) return 0;
  let fadeIn = c.fadeIn;
  let fadeOut = c.fadeOut;
  if (fadeIn + fadeOut > c.duration && fadeIn + fadeOut > 0) {
    const k = c.duration / (fadeIn + fadeOut);
    fadeIn *= k;
    fadeOut *= k;
  }
  let g = 1;
  if (fadeIn > 0) g = Math.min(g, (t - c.startTime) / fadeIn);
  if (fadeOut > 0) g = Math.min(g, (ledClipEnd(c) - t) / fadeOut);
  return clamp(g, 0, 1);
}

/** A display name for a block. */
export function ledClipName(c: TimelineLedClip): string {
  if (c.label) return c.label;
  switch (c.kind) {
    case 'follow': return 'Follow the stage';
    case 'effect': return WLED_PATTERN_CATALOG.find((p) => p.id === c.pattern)?.label ?? 'LED effect';
    case 'colour': return 'Color';
    case 'gradient': return 'Gradient';
    case 'chase': return 'Chase';
    case 'look': return 'Look';
    case 'media': return c.media?.name || 'Media';
  }
}

/** Drag payload from an LED FX card (Composition panel or VJ mode). */
export const LED_FX_DRAG_MIME = 'application/x-ghost-led-fx';

/** The LED block an LED FX becomes on a row: its pattern, colours, params and strength. */
export function ledBlockFromEffect(effect: Pick<WLEDEffect, 'name' | 'pattern' | 'color' | 'secondaryColor' | 'params' | 'amount' | 'speed' | 'speedMode' | 'fallbackColor'>): Partial<TimelineLedClip> {
  const params = effect.params ?? {};
  // One plain colour reads best as a Colour block.
  if (effect.pattern === 'solid-color' && (params.colorCount ?? 1) <= 1 && (params.colorPattern ?? 0) === 0) {
    return { kind: 'colour', color: effect.color, brightness: clamp(num(effect.amount, 1), 0, 1), label: effect.name };
  }
  return {
    kind: 'effect',
    pattern: effect.pattern,
    params: { ...params },
    color: effect.color,
    color2: effect.secondaryColor,
    amount: clamp(num(effect.amount, 1), 0, 1),
    ...(effect.fallbackColor && HEX.test(effect.fallbackColor) ? { fallback: effect.fallbackColor.toLowerCase() } : {}),
    // A beat-synced pattern follows the tempo on the Timeline too; a manual
    // one keeps its speed.
    speed: effect.speedMode === 'manual' ? clamp(num(effect.speed, 0.5), 0, 8) : 0.5,
    label: effect.name,
  };
}

export function writeLedFxDrag(dt: DataTransfer | null, effect: WLEDEffect): void {
  if (!dt) return;
  dt.setData(LED_FX_DRAG_MIME, JSON.stringify(effect));
  dt.setData('text/plain', `LED FX: ${effect.name}`);
  dt.effectAllowed = 'copy';
}

export function carriesLedFxDrag(dt: DataTransfer | null): boolean {
  return !!dt && Array.from(dt.types ?? []).includes(LED_FX_DRAG_MIME);
}

/** The block fields for a dropped LED FX card, or null when it is not one. */
export function readLedFxDrag(dt: DataTransfer | null): Partial<TimelineLedClip> | null {
  if (!dt) return null;
  try {
    const raw = JSON.parse(dt.getData(LED_FX_DRAG_MIME) || 'null') as WLEDEffect | null;
    if (!raw || typeof raw !== 'object' || typeof raw.pattern !== 'string' || !PATTERNS.has(raw.pattern)) return null;
    return ledBlockFromEffect(raw);
  } catch {
    return null;
  }
}
