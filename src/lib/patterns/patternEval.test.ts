import { describe, expect, it } from 'vitest';
import { createLinePattern, createPatternMove, createPatternStage, duplicateLinePattern, normalizeLinePattern } from './patternModel';
import { resolvePatternTimes } from './patternChain';
import { patternLineStates, patternStateDark } from './patternEval';

const poles = [1, 2, 3, 4, 5].map((n) => ({ id: `p${n}`, group: '' }));
const line = (id: string) => ({ kind: 'line' as const, id });

/** Justin's example: 1 + 5 down, then 2 + 4 up, then 3 down (a bar each). */
function outsideIn() {
  const p = createLinePattern('Outside-in');
  const s2 = createPatternStage();
  const s3 = createPatternStage();
  p.stages.push(s2, s3);
  const at = (stageId: string) => ({ mode: 'stage' as const, stageId, delay: 0 });
  p.moves = [
    createPatternMove(line('p1'), at(p.stages[0].id), { easing: 'linear' }),
    createPatternMove(line('p5'), at(p.stages[0].id), { easing: 'linear' }),
    createPatternMove(line('p2'), at(s2.id), { reverse: true, easing: 'linear' }),
    createPatternMove(line('p4'), at(s2.id), { reverse: true, easing: 'linear' }),
    createPatternMove(line('p3'), at(s3.id), { easing: 'linear' }),
  ];
  return p;
}

describe('pattern timing', () => {
  it('plays stages one after another', () => {
    const p = outsideIn();
    const t = resolvePatternTimes(p);
    expect(p.moves.map((m) => t.moves.get(m.id)!.start)).toEqual([0, 0, 4, 4, 8]);
    expect(t.length).toBe(12);
  });

  it('overlaps a stage with a negative gap and ripples an after link', () => {
    const p = outsideIn();
    p.stages[1].gap = -2;
    const tail = createPatternMove(line('p1'), { mode: 'after', moveId: p.moves[4].id, offset: 1 }, { action: 'flash', length: 1 });
    p.moves.push(tail);
    const t = resolvePatternTimes(p);
    expect(t.moves.get(p.moves[2].id)!.start).toBe(2);
    expect(t.moves.get(p.moves[4].id)!.start).toBe(6);
    expect(t.moves.get(tail.id)!.start).toBe(11);
    p.moves[4].length = 8;
    expect(resolvePatternTimes(p).moves.get(tail.id)!.start).toBe(15);
  });

  it('survives an after loop', () => {
    const p = createLinePattern();
    const a = createPatternMove(line('p1'), { mode: 'at', start: 0 });
    const b = createPatternMove(line('p2'), { mode: 'after', moveId: a.id, offset: 0 });
    a.timing = { mode: 'after', moveId: b.id, offset: 0 };
    p.moves = [a, b];
    const t = resolvePatternTimes(p);
    expect(Number.isFinite(t.length)).toBe(true);
  });
});

describe('pattern line states', () => {
  it('draws the outside poles first, then the next, then the middle', () => {
    const p = outsideIn();
    const at = (beat: number) => patternLineStates(p, poles, beat);
    const s = at(2);
    expect(s.get('p1')!.to).toBeCloseTo(0.5);
    expect(s.get('p5')!.to).toBeCloseTo(0.5);
    expect(patternStateDark(s.get('p2')!)).toBe(true);
    expect(patternStateDark(s.get('p3')!)).toBe(true);
    const s2 = at(6);
    expect(s2.get('p1')!.to).toBe(1);
    expect(s2.get('p2')!.reverse).toBe(true);
    expect(s2.get('p2')!.to).toBeCloseTo(0.5);
    expect(patternStateDark(s2.get('p3')!)).toBe(true);
    expect(at(11).get('p3')!.to).toBeCloseTo(0.75);
  });

  it('holds, clears or loops at the end', () => {
    const p = outsideIn();
    expect(patternLineStates(p, poles, 20).get('p3')!.to).toBe(1);
    p.end = 'clear';
    expect(patternStateDark(patternLineStates(p, poles, 20).get('p3')!)).toBe(true);
    p.end = 'loop';
    expect(patternLineStates(p, poles, 14).get('p1')!.to).toBeCloseTo(0.5);
  });

  it('trace lights a piece that runs off the end; wipe and draw off clear it', () => {
    const p = createLinePattern();
    p.moves = [createPatternMove(line('p1'), { mode: 'at', start: 0 }, { action: 'trace', segment: 0.25, easing: 'linear' })];
    const mid = patternLineStates(p, poles, 2).get('p1')!;
    expect(mid.to - mid.from).toBeCloseTo(0.25);
    expect(patternStateDark(patternLineStates(p, poles, 4).get('p1')!)).toBe(true);
    p.moves[0].action = 'wipe';
    expect(patternLineStates(p, poles, 1).get('p1')!.from).toBeGreaterThan(0);
    p.moves[0].action = 'drawOff';
    expect(patternStateDark(patternLineStates(p, poles, 4).get('p1')!)).toBe(true);
  });

  it('leaves unused lines alone when others play, and targets groups', () => {
    const p = createLinePattern();
    p.others = 'play';
    p.moves = [createPatternMove({ kind: 'group', id: 'outer' }, { mode: 'at', start: 0 })];
    const els = [{ id: 'a', group: 'outer' }, { id: 'b', group: 'outer' }, { id: 'c', group: '' }];
    const s = patternLineStates(p, els, 1);
    expect([...s.keys()].sort()).toEqual(['a', 'b']);
  });
});

describe('pattern data', () => {
  it('normalises bad input and keeps a duplicate linked to its own ids', () => {
    const p = outsideIn();
    p.moves.push(createPatternMove(line('p1'), { mode: 'after', moveId: p.moves[0].id, offset: 0 }));
    const copy = duplicateLinePattern(p);
    expect(copy.id).not.toBe(p.id);
    const stageIds = new Set(copy.stages.map((s) => s.id));
    expect(copy.moves.filter((m) => m.timing.mode === 'stage').every((m) => m.timing.mode === 'stage' && stageIds.has(m.timing.stageId))).toBe(true);
    const last = copy.moves[copy.moves.length - 1];
    expect(last.timing.mode === 'after' && last.timing.moveId).toBe(copy.moves[0].id);
    const n = normalizeLinePattern({ moves: [{ id: 'x', target: { kind: 'line', id: 'p1' }, length: -3, action: 'nope' } as never] });
    expect(n.moves[0].length).toBe(0.25);
    expect(n.moves[0].action).toBe('drawOn');
  });
});
