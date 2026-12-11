/**
 * Edits to a pattern, as pure functions returning a new pattern (the editor
 * writes the result to the layer, one undo step each).
 */
import { createPatternMove, createPatternStage, type LinePattern, type PatternMove, type PatternTarget } from './patternModel';
import { resolvePatternTimes } from './patternChain';

const sameTarget = (a: PatternTarget, b: PatternTarget) => a.kind === b.kind && a.id === b.id;

export function addStage(p: LinePattern): LinePattern {
  return { ...p, stages: [...p.stages, createPatternStage()] };
}

/** Removes a stage and its moves (links to them become fixed starts). */
export function removeStage(p: LinePattern, stageId: string): LinePattern {
  const gone = p.moves.filter((m) => m.timing.mode === 'stage' && m.timing.stageId === stageId).map((m) => m.id);
  let next: LinePattern = { ...p, stages: p.stages.filter((s) => s.id !== stageId) };
  for (const id of gone) next = removeMove({ ...next, moves: next.moves }, id, p);
  return next;
}

export function setStageGap(p: LinePattern, stageId: string, gap: number): LinePattern {
  return { ...p, stages: p.stages.map((s) => (s.id === stageId ? { ...s, gap } : s)) };
}

/** Adds a move for `target` to a stage (none when the stage already has one for it). */
export function addToStage(p: LinePattern, stageId: string, target: PatternTarget, patch: Partial<PatternMove> = {}): { pattern: LinePattern; moveId: string | null } {
  if (p.moves.some((m) => m.timing.mode === 'stage' && m.timing.stageId === stageId && sameTarget(m.target, target))) return { pattern: p, moveId: null };
  // A new move copies the stage's first move (action, length, direction), so a stage reads as one gesture.
  const lead = p.moves.find((m) => m.timing.mode === 'stage' && m.timing.stageId === stageId);
  const like = lead ? { action: lead.action, length: lead.length, reverse: lead.reverse, easing: lead.easing, segment: lead.segment, feather: lead.feather, look: lead.look } : {};
  const move = createPatternMove(target, { mode: 'stage', stageId, delay: 0 }, { ...like, ...patch });
  return { pattern: { ...p, moves: [...p.moves, move] }, moveId: move.id };
}

/** Removes a move; moves timed after it keep their place as fixed starts. */
export function removeMove(p: LinePattern, moveId: string, timesFrom: LinePattern = p): LinePattern {
  const times = resolvePatternTimes(timesFrom);
  return {
    ...p,
    moves: p.moves
      .filter((m) => m.id !== moveId)
      .map((m) => (m.timing.mode === 'after' && m.timing.moveId === moveId
        ? { ...m, timing: { mode: 'at' as const, start: times.moves.get(m.id)?.start ?? 0 } }
        : m)),
  };
}

export function updateMove(p: LinePattern, moveId: string, patch: Partial<PatternMove>): LinePattern {
  return { ...p, moves: p.moves.map((m) => (m.id === moveId ? { ...m, ...patch } : m)) };
}

/** Moves a move to start at `beat`, keeping how it is timed (stage delay, after offset or fixed). */
export function setMoveStart(p: LinePattern, moveId: string, beat: number): LinePattern {
  const move = p.moves.find((m) => m.id === moveId);
  if (!move) return p;
  const times = resolvePatternTimes(p);
  const t = move.timing;
  let timing = t;
  if (t.mode === 'stage') timing = { ...t, delay: Math.max(0, beat - (times.stages.get(t.stageId)?.start ?? 0)) };
  else if (t.mode === 'after') timing = { ...t, offset: beat - (times.moves.get(t.moveId)?.end ?? 0) };
  else timing = { mode: 'at', start: Math.max(0, beat) };
  return updateMove(p, moveId, { timing });
}

/** Changes a move's timing kind, keeping it where it plays now. */
export function retimeMove(p: LinePattern, moveId: string, mode: 'stage' | 'after' | 'at', ref: string | null): LinePattern {
  const times = resolvePatternTimes(p);
  const start = times.moves.get(moveId)?.start ?? 0;
  if (mode === 'stage' && ref) {
    const s = times.stages.get(ref)?.start ?? 0;
    return updateMove(p, moveId, { timing: { mode: 'stage', stageId: ref, delay: Math.max(0, start - s) } });
  }
  if (mode === 'after' && ref && ref !== moveId) {
    return updateMove(p, moveId, { timing: { mode: 'after', moveId: ref, offset: 0 } });
  }
  return updateMove(p, moveId, { timing: { mode: 'at', start } });
}

/**
 * Mirror: each line's moves go to the line in the mirrored place. `order` is
 * the lines left to right; group moves stay.
 */
export function mirrorPattern(p: LinePattern, order: readonly string[]): LinePattern {
  const n = order.length;
  const swap = new Map(order.map((id, i) => [id, order[n - 1 - i]]));
  return { ...p, moves: p.moves.map((m) => (m.target.kind === 'line' && swap.has(m.target.id) ? { ...m, target: { kind: 'line', id: swap.get(m.target.id)! } } : m)) };
}

/** Plays backwards: stages in reverse order, each move undoing itself (on becomes off, direction flips). */
export function reversePattern(p: LinePattern): LinePattern {
  const times = resolvePatternTimes(p);
  const flipAction = (m: PatternMove): Partial<PatternMove> => {
    if (m.action === 'drawOn') return { action: 'drawOff' };
    if (m.action === 'drawOff') return { action: 'drawOn' };
    if (m.action === 'wipe') return { action: 'drawOn', reverse: !m.reverse };
    if (m.action === 'trace') return { reverse: !m.reverse };
    return {};
  };
  const stages = [...p.stages].reverse().map((s, i, arr) => ({ ...s, gap: i === 0 ? 0 : arr[i - 1].gap }));
  const flipped: LinePattern = {
    ...p,
    stages,
    moves: p.moves.map((m) => {
      const span = times.moves.get(m.id)!;
      if (m.timing.mode === 'stage') {
        const st = times.stages.get(m.timing.stageId)!;
        return { ...m, ...flipAction(m), timing: { ...m.timing, delay: Math.max(0, st.end - span.end) } };
      }
      return { ...m, ...flipAction(m), timing: { mode: 'at' as const, start: Math.max(0, times.length - span.end) } };
    }),
  };
  // A line whose first move now takes it off starts lit: hold it until then.
  const t2 = resolvePatternTimes(flipped);
  const holds: PatternMove[] = [];
  const seen = new Set<string>();
  const byStart = [...flipped.moves].sort((a, b) => t2.moves.get(a.id)!.start - t2.moves.get(b.id)!.start);
  for (const m of byStart) {
    const key = `${m.target.kind}:${m.target.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const start = t2.moves.get(m.id)!.start;
    if ((m.action === 'drawOff' || m.action === 'wipe') && start > 0) {
      holds.push(createPatternMove(m.target, { mode: 'at', start: 0 }, { action: 'hold', length: start, look: m.look }));
    }
  }
  return { ...flipped, moves: [...holds, ...flipped.moves] };
}
