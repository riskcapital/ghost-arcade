import { describe, expect, it } from 'vitest';
import { createLinePattern, createPatternMove } from './patternModel';
import { resolvePatternTimes } from './patternChain';
import { addStage, addToStage, mirrorPattern, removeMove, removeStage, retimeMove, reversePattern, setMoveStart } from './patternEdits';
import { patternLineStates } from './patternEval';

const L = (id: string) => ({ kind: 'line' as const, id });

describe('pattern edits', () => {
  it('builds stages; a new move copies the stage lead; no doubles', () => {
    let p = createLinePattern();
    const s1 = p.stages[0].id;
    p = addToStage(p, s1, L('a'), { reverse: true, length: 2 }).pattern;
    const r = addToStage(p, s1, L('b'));
    p = r.pattern;
    expect(p.moves[1].reverse).toBe(true);
    expect(p.moves[1].length).toBe(2);
    expect(addToStage(p, s1, L('b')).moveId).toBeNull();
    p = addStage(p);
    p = addToStage(p, p.stages[1].id, L('c')).pattern;
    expect(resolvePatternTimes(p).moves.get(p.moves[2].id)!.start).toBe(2);
    p = removeStage(p, s1);
    expect(p.moves.map((m) => m.target.id)).toEqual(['c']);
  });

  it('keeps after-linked moves in place when their anchor goes', () => {
    let p = createLinePattern();
    const a = createPatternMove(L('a'), { mode: 'at', start: 2 }, { length: 3 });
    const b = createPatternMove(L('b'), { mode: 'after', moveId: a.id, offset: 1 });
    p = { ...p, moves: [a, b] };
    p = removeMove(p, a.id);
    expect(p.moves[0].timing).toEqual({ mode: 'at', start: 6 });
  });

  it('drags a move in its own timing and retimes it in place', () => {
    let p = createLinePattern();
    p = addToStage(p, p.stages[0].id, L('a')).pattern;
    const id = p.moves[0].id;
    p = setMoveStart(p, id, 3);
    expect(p.moves[0].timing).toMatchObject({ mode: 'stage', delay: 3 });
    p = retimeMove(p, id, 'at', null);
    expect(p.moves[0].timing).toEqual({ mode: 'at', start: 3 });
  });

  it('mirrors left and right, and reverses into an undo of itself', () => {
    let p = createLinePattern();
    p = addToStage(p, p.stages[0].id, L('p1')).pattern;
    p = addStage(p);
    p = addToStage(p, p.stages[1].id, L('p2')).pattern;
    const m = mirrorPattern(p, ['p1', 'p2', 'p3', 'p4', 'p5']);
    expect(m.moves.map((x) => x.target.id)).toEqual(['p5', 'p4']);
    const r = reversePattern(p);
    const els = [{ id: 'p1' }, { id: 'p2' }];
    // Reversed: p2 draws off first, while p1 (not started) is dark.
    expect(r.moves.find((x) => x.target.id === 'p2')!.action).toBe('drawOff');
    expect(resolvePatternTimes(r).moves.get(r.moves.find((x) => x.target.id === 'p2')!.id)!.start).toBe(0);
    expect(patternLineStates(r, els, 1).get('p2')!.to).toBeGreaterThan(0.5);
    // p1 waits lit for its turn to draw off.
    expect(patternLineStates(r, els, 1).get('p1')!.to).toBe(1);
  });
});

describe('direction arrows', () => {
  it('reads Lines points as y up', async () => {
    const { lineArrow } = await import('./patternLabels');
    const pole = { shape: { points: [{ x: 0.5, y: 0.1 }, { x: 0.5, y: 0.9 }] } } as never;
    expect(lineArrow(pole, false)).toBe('↑');
    expect(lineArrow(pole, true)).toBe('↓');
  });
});
