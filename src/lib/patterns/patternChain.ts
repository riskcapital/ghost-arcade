/**
 * When each move of a pattern starts and ends, in beats from the pattern's
 * start: stages one after another, "after" links followed, fixed starts kept.
 */
import type { LinePattern, PatternMove } from './patternModel';

export interface MoveSpan { start: number; end: number }

export interface PatternTimes {
  moves: Map<string, MoveSpan>;
  stages: Map<string, MoveSpan>;
  /** Where the last move ends (at least one beat). */
  length: number;
}

export function resolvePatternTimes(pattern: LinePattern): PatternTimes {
  const stages = new Map<string, MoveSpan>();
  let cursor = 0;
  pattern.stages.forEach((stage, i) => {
    const start = Math.max(0, i === 0 ? 0 : cursor + stage.gap);
    let len = 0;
    for (const m of pattern.moves) {
      if (m.timing.mode === 'stage' && m.timing.stageId === stage.id) len = Math.max(len, m.timing.delay + m.length);
    }
    stages.set(stage.id, { start, end: start + len });
    cursor = start + len;
  });

  const byId = new Map(pattern.moves.map((m) => [m.id, m]));
  const moves = new Map<string, MoveSpan>();
  const visiting = new Set<string>();
  const startOf = (m: PatternMove): number => {
    const known = moves.get(m.id);
    if (known) return known.start;
    let start = 0;
    if (m.timing.mode === 'stage') {
      start = (stages.get(m.timing.stageId)?.start ?? 0) + m.timing.delay;
    } else if (m.timing.mode === 'at') {
      start = m.timing.start;
    } else {
      const before = byId.get(m.timing.moveId);
      if (before && !visiting.has(m.id)) {
        visiting.add(m.id);
        start = startOf(before) + before.length + m.timing.offset;
        visiting.delete(m.id);
      }
    }
    start = Math.max(0, start);
    moves.set(m.id, { start, end: start + m.length });
    return start;
  };
  for (const m of pattern.moves) startOf(m);

  let length = 0;
  for (const span of moves.values()) length = Math.max(length, span.end);
  for (const span of stages.values()) length = Math.max(length, span.end);
  return { moves, stages, length: Math.max(1, length) };
}
