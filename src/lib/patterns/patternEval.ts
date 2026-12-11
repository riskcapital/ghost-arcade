/**
 * What each line shows at a moment of a pattern: the lit stretch of the line
 * (from..to, shares of its length), its brightness, its direction and look.
 * A line in the pattern is dark until its first move; after a move ends it
 * keeps that move's end state (drawn on stays lit, drawn off stays dark).
 */
import type { LineElement, LineStroke } from '../lines/types';
import type { LinePattern, PatternEasing, PatternMove } from './patternModel';
import { resolvePatternTimes, type PatternTimes } from './patternChain';

export interface PatternLineState {
  from: number;
  to: number;
  opacity: number;
  reverse: boolean;
  feather: number;
  look: LineStroke | null;
}

export const PATTERN_DARK: PatternLineState = Object.freeze({ from: 0, to: 0, opacity: 0, reverse: false, feather: 0, look: null }) as PatternLineState;

export function patternEase(u: number, easing: PatternEasing): number {
  const x = Math.max(0, Math.min(1, u));
  if (easing === 'easeIn') return x * x;
  if (easing === 'easeOut') return 1 - (1 - x) * (1 - x);
  if (easing === 'easeInOut') return x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2;
  return x;
}

/** One move's state `u` (0-1) of the way through it. */
export function moveState(move: PatternMove, u: number): PatternLineState {
  const e = patternEase(u, move.easing);
  const base = { opacity: 1, reverse: move.reverse, feather: move.feather, look: move.look };
  switch (move.action) {
    case 'drawOn': return { ...base, from: 0, to: e };
    case 'drawOff': return { ...base, from: 0, to: 1 - e };
    case 'wipe': return { ...base, from: e, to: 1 };
    case 'trace': {
      const s = move.segment;
      const head = e * (1 + s);
      return { ...base, from: Math.max(0, Math.min(1, head - s)), to: Math.max(0, Math.min(1, head)) };
    }
    case 'flash': return { ...base, from: 0, to: 1, opacity: (1 - Math.max(0, Math.min(1, u))) ** 2 };
    default: return { ...base, from: 0, to: 1 };
  }
}

/** Does the move apply to this line? */
export function moveTargets(move: PatternMove, el: Pick<LineElement, 'id' | 'group'>): boolean {
  return move.target.kind === 'line' ? move.target.id === el.id : (el.group ?? '') === move.target.id;
}

/** Beats into the pattern after its end rule (loop wraps, hold and clear stop at the end). */
export function patternLocalBeat(beat: number, length: number, end: LinePattern['end']): number {
  if (end === 'loop') return ((beat % length) + length) % length;
  return Math.max(0, beat);
}

/**
 * Each line's state at `beat` beats into the pattern. Lines the pattern does
 * not use are left out when `others` is 'play' (they play as usual), dark otherwise.
 */
export function patternLineStates(
  pattern: LinePattern,
  elements: readonly Pick<LineElement, 'id' | 'group'>[],
  beat: number,
  times: PatternTimes = resolvePatternTimes(pattern),
): Map<string, PatternLineState> {
  const out = new Map<string, PatternLineState>();
  const t = patternLocalBeat(beat, times.length, pattern.end);
  const cleared = pattern.end === 'clear' && t >= times.length;
  for (const el of elements) {
    let current: PatternMove | null = null;
    let currentStart = -Infinity;
    let used = false;
    for (const m of pattern.moves) {
      if (!moveTargets(m, el)) continue;
      used = true;
      const span = times.moves.get(m.id);
      if (!span || span.start > t) continue;
      // The latest move to start wins; a tie goes to the later one in the list.
      if (span.start >= currentStart) { current = m; currentStart = span.start; }
    }
    if (!used) {
      if (pattern.others === 'off') out.set(el.id, PATTERN_DARK);
      continue;
    }
    if (cleared || !current) { out.set(el.id, PATTERN_DARK); continue; }
    const span = times.moves.get(current.id)!;
    out.set(el.id, moveState(current, (t - span.start) / Math.max(1e-6, span.end - span.start)));
  }
  return out;
}

/** True when nothing of the line shows. */
export function patternStateDark(s: PatternLineState): boolean {
  return s.opacity <= 0.002 || s.to - s.from <= 0.0005;
}
