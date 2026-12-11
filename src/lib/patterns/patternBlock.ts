/**
 * A pattern on the Timeline: a block on a Lines layer's row that plays one of
 * the layer's saved patterns (or its own copy of one). The block is a 'layer'
 * block (the layer shows its own lines) carrying `media.pattern`, so trims,
 * moves, fades, opacity, speed and crossfades all work as for any block.
 *
 * Pure: the runtime that reads the show clock is patternTimeline.ts.
 */
import type { LineElement, LineStroke } from '../lines/types';
import type { ShowClipMedia } from '../types';
import { normalizeLinePattern, type LinePattern } from './patternModel';
import type { PatternTimes } from './patternChain';
import { PATTERN_DARK, patternLineStates, type PatternLineState } from './patternEval';

/** What a block does when it is longer or shorter than its pattern. */
export type PatternFit = 'loop' | 'stretch' | 'once';

export const PATTERN_FITS: readonly PatternFit[] = ['loop', 'stretch', 'once'];

export interface PatternBlock {
  /** The layer's pattern the block plays (kept for a unique copy, to show where it came from). */
  patternId: string;
  fit: PatternFit;
  /** Into this block (its crossfade on): the old pattern's lines draw off as
   *  the new ones draw on, at full brightness, instead of fading. */
  handoff?: boolean;
  /** One colour over every line of the pattern. */
  tint?: string;
  /** A unique copy: this block plays its own pattern, not the preset. */
  own?: LinePattern;
}

export function normalizePatternBlock(raw: unknown): PatternBlock | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.patternId !== 'string' || !r.patternId) return null;
  const block: PatternBlock = {
    patternId: r.patternId,
    fit: PATTERN_FITS.includes(r.fit as PatternFit) ? (r.fit as PatternFit) : 'loop',
  };
  if (r.handoff === true) block.handoff = true;
  if (typeof r.tint === 'string' && /^#[0-9a-f]{6}$/i.test(r.tint)) block.tint = r.tint;
  const own = r.own ? normalizeLinePattern(r.own) : null;
  if (own) block.own = own;
  return block;
}

/** Block media for a pattern of a Lines layer. */
export function patternBlockMedia(pattern: Pick<LinePattern, 'id' | 'name'>, fit: PatternFit = 'loop'): ShowClipMedia {
  return { kind: 'layer', name: pattern.name, src: '', pattern: { patternId: pattern.id, fit } };
}

/** The pattern a block plays: its own copy, else the layer's preset. */
export function blockPattern(block: PatternBlock, library: readonly LinePattern[] | undefined): LinePattern | null {
  return block.own ?? library?.find((p) => p.id === block.patternId) ?? null;
}

/**
 * Beats into the pattern, `beats` beats into a block `blockBeats` long.
 * Loop wraps, Stretch fits the whole pattern to the block (speed aside),
 * Once plays it at speed and lets the pattern's own end decide.
 */
export function blockPatternBeat(fit: PatternFit, patternLength: number, beats: number, blockBeats: number, rate = 1): number {
  const len = Math.max(1e-6, patternLength);
  if (fit === 'stretch') return beats * (len / Math.max(1e-6, blockBeats));
  const b = beats * (rate > 0 ? rate : 1);
  if (fit === 'loop' && b >= 0) return b % len;
  return b;
}

/** The pattern's line states at `beat` (before its start: its lines dark). */
export function blockLineStates(
  pattern: LinePattern,
  times: PatternTimes,
  elements: readonly Pick<LineElement, 'id' | 'group'>[],
  beat: number,
): Map<string, PatternLineState> {
  const states = patternLineStates(pattern, elements, Math.max(0, beat), times);
  if (beat >= 0) return states;
  for (const id of states.keys()) states.set(id, PATTERN_DARK);
  return states;
}

/** The outgoing side of a hand-off, `progress` (0-1) through it: every lit
 *  stretch pulls back to its start. */
export function handoffOut(states: Map<string, PatternLineState>, progress: number): Map<string, PatternLineState> {
  const p = Math.max(0, Math.min(1, progress));
  const keep = 1 - (p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2);
  const out = new Map<string, PatternLineState>();
  for (const [id, s] of states) {
    out.set(id, s.opacity <= 0 ? s : { ...s, to: s.from + (s.to - s.from) * keep });
  }
  return out;
}

/** Every line of the pattern in one colour (its move's look, else the line's own). */
export function tintStates(
  states: Map<string, PatternLineState>,
  elements: readonly Pick<LineElement, 'id' | 'stroke'>[],
  tint: string,
): Map<string, PatternLineState> {
  const strokes = new Map(elements.map((e) => [e.id, e.stroke]));
  const rgb = hexRgb(tint);
  const out = new Map<string, PatternLineState>();
  for (const [id, s] of states) {
    const base = s.look ?? strokes.get(id);
    out.set(id, base && s.opacity > 0 ? { ...s, look: { ...base, color: [rgb[0], rgb[1], rgb[2], (base as { color?: number[] }).color?.[3] ?? 1] } as LineStroke } : s);
  }
  return out;
}

function hexRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16) || 0;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
