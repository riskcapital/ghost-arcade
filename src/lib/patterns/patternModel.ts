/**
 * Patterns: saved choreographies for the lines of one Lines layer.
 *
 * A pattern is a set of moves. Each move plays one action (draw on, draw off,
 * trace, flash...) on a line or a group of lines, in a direction, for a length
 * in beats, with its own look if wanted. Moves are timed three ways:
 *  - in a stage: stages play one after another (each starts when the one
 *    before has finished, plus its gap; a negative gap overlaps them);
 *  - after another move ends (plus an offset);
 *  - at a fixed beat.
 * Lines only reveal, run along or change brightness: they never leave the
 * surface they are mapped to.
 */
import { generateUUID } from '../types';
import type { LineStroke } from '../lines/types';

export type PatternAction = 'drawOn' | 'drawOff' | 'wipe' | 'trace' | 'flash' | 'hold';
export const PATTERN_ACTIONS: readonly PatternAction[] = ['drawOn', 'drawOff', 'wipe', 'trace', 'flash', 'hold'];

export type PatternEasing = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut';
export const PATTERN_EASINGS: readonly PatternEasing[] = ['linear', 'easeIn', 'easeOut', 'easeInOut'];

export type PatternEnd = 'hold' | 'clear' | 'loop';
export const PATTERN_ENDS: readonly PatternEnd[] = ['hold', 'clear', 'loop'];

/** What lines the pattern does not use do while it plays. */
export type PatternOthers = 'off' | 'play';

export interface PatternTarget { kind: 'line' | 'group'; id: string }

export type PatternTiming =
  | { mode: 'stage'; stageId: string; delay: number }
  | { mode: 'after'; moveId: string; offset: number }
  | { mode: 'at'; start: number };

export interface PatternMove {
  id: string;
  target: PatternTarget;
  action: PatternAction;
  /** Runs from the line's end to its start. */
  reverse: boolean;
  /** Beats. */
  length: number;
  easing: PatternEasing;
  /** Trace: the lit piece, share of the line 0.05-0.9. */
  segment: number;
  /** Softens the moving edge 0-1. */
  feather: number;
  timing: PatternTiming;
  /** This move's own look; null keeps the line's. */
  look: LineStroke | null;
}

export interface PatternStage {
  id: string;
  /** Beats after the stage before ends (negative overlaps it). */
  gap: number;
}

export interface LinePattern {
  id: string;
  name: string;
  stages: PatternStage[];
  moves: PatternMove[];
  end: PatternEnd;
  others: PatternOthers;
}

export const PATTERN_MIN_LENGTH = 0.25;
export const PATTERN_MAX_LENGTH = 256;

const num = (v: unknown, lo: number, hi: number, fb: number): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fb;
};
const oneOf = <T extends string>(v: unknown, list: readonly T[], fb: T): T => (list.includes(v as T) ? (v as T) : fb);

export function createPatternStage(gap = 0): PatternStage {
  return { id: generateUUID(), gap };
}

export function createPatternMove(target: PatternTarget, timing: PatternTiming, patch: Partial<PatternMove> = {}): PatternMove {
  return {
    id: generateUUID(), target, action: 'drawOn', reverse: false, length: 4, easing: 'easeInOut',
    segment: 0.25, feather: 0.2, timing, look: null, ...patch,
  };
}

export function createLinePattern(name = 'Pattern'): LinePattern {
  return { id: generateUUID(), name, stages: [createPatternStage()], moves: [], end: 'hold', others: 'off' };
}

function normalizeTiming(raw: unknown, stageIds: Set<string>, firstStage: string | null): PatternTiming {
  const t = (raw ?? {}) as Record<string, unknown>;
  if (t.mode === 'after' && typeof t.moveId === 'string') return { mode: 'after', moveId: t.moveId, offset: num(t.offset, -PATTERN_MAX_LENGTH, PATTERN_MAX_LENGTH, 0) };
  if (t.mode === 'at') return { mode: 'at', start: num(t.start, 0, PATTERN_MAX_LENGTH, 0) };
  if (t.mode === 'stage' && typeof t.stageId === 'string' && stageIds.has(t.stageId)) return { mode: 'stage', stageId: t.stageId, delay: num(t.delay, 0, PATTERN_MAX_LENGTH, 0) };
  return firstStage ? { mode: 'stage', stageId: firstStage, delay: 0 } : { mode: 'at', start: 0 };
}

export function normalizeLinePattern(raw: Partial<LinePattern> | null | undefined): LinePattern {
  const stages = (Array.isArray(raw?.stages) ? raw!.stages : [])
    .filter((s) => s && typeof s.id === 'string')
    .map((s) => ({ id: s.id, gap: num(s.gap, -PATTERN_MAX_LENGTH, PATTERN_MAX_LENGTH, 0) }));
  const stageIds = new Set(stages.map((s) => s.id));
  const first = stages[0]?.id ?? null;
  const moves = (Array.isArray(raw?.moves) ? raw!.moves : [])
    .filter((m) => m && typeof m.id === 'string' && m.target && (m.target.kind === 'line' || m.target.kind === 'group') && typeof m.target.id === 'string')
    .map((m): PatternMove => ({
      id: m.id,
      target: { kind: m.target.kind, id: m.target.id },
      action: oneOf(m.action, PATTERN_ACTIONS, 'drawOn'),
      reverse: !!m.reverse,
      length: num(m.length, PATTERN_MIN_LENGTH, PATTERN_MAX_LENGTH, 4),
      easing: oneOf(m.easing, PATTERN_EASINGS, 'easeInOut'),
      segment: num(m.segment, 0.05, 0.9, 0.25),
      feather: num(m.feather, 0, 1, 0.2),
      timing: normalizeTiming(m.timing, stageIds, first),
      look: m.look && typeof m.look === 'object' && typeof (m.look as LineStroke).type === 'string' ? m.look : null,
    }));
  return {
    id: typeof raw?.id === 'string' && raw.id ? raw.id : generateUUID(),
    name: typeof raw?.name === 'string' && raw.name.trim() ? raw.name : 'Pattern',
    stages,
    moves,
    end: oneOf(raw?.end, PATTERN_ENDS, 'hold'),
    others: raw?.others === 'play' ? 'play' : 'off',
  };
}

export function normalizeLinePatterns(raw: unknown): LinePattern[] {
  return Array.isArray(raw) ? raw.map((p) => normalizeLinePattern(p)) : [];
}

/** A copy with fresh ids (stage and after links follow). */
export function duplicateLinePattern(p: LinePattern, name = `${p.name} copy`): LinePattern {
  const stageIds = new Map(p.stages.map((s) => [s.id, generateUUID()]));
  const moveIds = new Map(p.moves.map((m) => [m.id, generateUUID()]));
  return {
    ...structuredClone(p),
    id: generateUUID(),
    name,
    stages: p.stages.map((s) => ({ ...s, id: stageIds.get(s.id)! })),
    moves: p.moves.map((m) => ({
      ...structuredClone(m),
      id: moveIds.get(m.id)!,
      timing: m.timing.mode === 'stage' ? { ...m.timing, stageId: stageIds.get(m.timing.stageId) ?? m.timing.stageId }
        : m.timing.mode === 'after' ? { ...m.timing, moveId: moveIds.get(m.timing.moveId) ?? m.timing.moveId }
        : { ...m.timing },
    })),
  };
}
