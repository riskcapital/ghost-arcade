import { describe, expect, it } from 'vitest';
import { createDefaultLinesSequence, currentStep, lineOrderRanks, lineStepStates, normalizeLinesSequence, type LinesSequence } from './sequence';

const seq = (over: Partial<LinesSequence> = {}): LinesSequence => ({ ...createDefaultLinesSequence(), division: '1/4', steps: 8, ...over });

describe('lines step sequencer', () => {
  it('finds the step under the beat, with swing', () => {
    const s = seq();
    expect(currentStep(s, 0)).toBe(0);
    expect(currentStep(s, 3.5)).toBe(3);
    expect(currentStep(s, 9)).toBe(1);
    const swung = seq({ swing: 0.5 });
    expect(currentStep(swung, 1.2)).toBe(0); // step 1 starts at 1.5
    expect(currentStep(swung, 1.6)).toBe(1);
  });

  it('draws on, flashes and draws off by the latest cell, round the loop', () => {
    const s = seq({ rows: [{ id: 'r', target: { kind: 'line', id: 'a' }, cells: [1, 0, 0, 0, 3, 0, 2, 0] }] });
    const els = [{ id: 'a' }, { id: 'b' }];
    expect(lineStepStates(s, els, 0.5).get('a')).toEqual({ progress: 0.5, opacity: 1 });
    expect(lineStepStates(s, els, 2).get('a')).toEqual({ progress: 1, opacity: 1 });
    expect(lineStepStates(s, els, 4.25).get('a')!.progress).toBeCloseTo(0.75);
    expect(lineStepStates(s, els, 6).get('a')).toEqual({ progress: 1, opacity: 1 });
    expect(lineStepStates(s, els, 6.5).get('a')!.opacity).toBeCloseTo(0.25);
    // Step 7 has no cell: the flash from step 6 has faded out.
    expect(lineStepStates(s, els, 7.5).get('a')!.opacity).toBe(0);
    // Lines in no row are left alone.
    expect(lineStepStates(s, els, 0.5).has('b')).toBe(false);
  });

  it('a group row drives every line in the group', () => {
    const s = seq({ rows: [{ id: 'g', target: { kind: 'group', id: 'Columns' }, cells: [2, 0, 0, 0, 0, 0, 0, 0] }] });
    const states = lineStepStates(s, [{ id: 'a', group: 'Columns' }, { id: 'b', group: 'Columns' }, { id: 'c' }], 0);
    expect(states.get('a')!.opacity).toBe(1);
    expect(states.get('b')!.opacity).toBe(1);
    expect(states.has('c')).toBe(false);
  });

  it('normalizes saved sequences', () => {
    const n = normalizeLinesSequence({ steps: 4, rows: [{ id: 'x', target: { kind: 'line', id: 'a' }, cells: [1, 9, 2] as any }] });
    expect(n.rows[0].cells).toEqual([1, 0, 2, 0]);
    expect(n.followTempo).toBe(true);
  });
});

describe('lines order', () => {
  const ids = ['a', 'b', 'c'];
  const centres = [{ x: 0.9, y: 0.5 }, { x: 0.1, y: 0.5 }, { x: 0.5, y: 0.52 }];
  it('ranks as drawn, left to right and from a point', () => {
    expect(lineOrderRanks('drawn', ids, centres)).toEqual([0, 1, 2]);
    expect(lineOrderRanks('leftRight', ids, centres)).toEqual([2, 0, 1]);
    expect(lineOrderRanks('fromPoint', ids, centres, { x: 0.5, y: 0.5 })[2]).toBe(0);
  });
  it('random is a fixed shuffle for a seed', () => {
    expect(lineOrderRanks('random', ids, centres, undefined, 3)).toEqual(lineOrderRanks('random', ids, centres, undefined, 3));
    expect([...lineOrderRanks('random', ids, centres)].sort()).toEqual([0, 1, 2]);
  });
});
