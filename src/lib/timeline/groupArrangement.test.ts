import { describe, expect, it } from 'vitest';
import { groupingChanged, planGroupArrangement, restoreGrouping } from './groupArrangement';
import { isGroupApart, withGroupsApart } from '../renderer/groupsApart';
import { applyLayerExtra, extraApplyState, finishLayerExtras, readLayerExtra } from '../keyframes/layerParamKeys';
import type { Layer } from '../types';

type T = Layer;
const shader = (name: string) => ({ id: `lib-${name}`, type: 'shader', src: `./ISF/${name}.fs`, name, shaderCode: 'void main(){}', shaderValues: {} }) as unknown as Layer['source'];
const piece = (id: string, parentGroupId: string | null = null): T => ({ id, name: id, type: 'media', source: null, parentGroupId }) as unknown as T;
const group = (id: string, name = id, unified = true, content: string | null = null): T => ({
  id, name, type: 'group', source: null,
  groupConfig: { shaderMode: unified ? 'unified' : 'individual', overrideStyles: false, shaderSource: content ? shader(content) : null },
}) as unknown as T;

// The project: one group "Whole wall" over three pieces.
const before: T[] = [group('wall', 'Whole wall', true, 'GridMatrix'), piece('L', 'wall'), piece('C', 'wall'), piece('R', 'wall')];
// At 0:30 the person ungroups it and makes Left, Mid (Individual) and Right.
const after: T[] = [
  group('g1', 'Left', true, 'GridMatrix'), piece('L', 'g1'),
  group('g2', 'Mid', false, 'TestBars'), piece('C', 'g2'),
  group('g3', 'Right', true, 'UVGrid'), piece('R', 'g3'),
];

describe('group arrangements', () => {
  it('a regroup is a grouping change; a renamed piece is not', () => {
    expect(groupingChanged(before, after)).toBe(true);
    expect(groupingChanged(before, before.map((l) => ({ ...l, name: `${l.name}!` })))).toBe(false);
    expect(groupingChanged(before, [...before.slice(0, 3), piece('R')])).toBe(true);
  });

  it('plans the old group apart and three new group rows with their content', () => {
    const plan = planGroupArrangement(before, after);
    expect(plan.apart).toEqual(['wall']);
    expect(plan.formed.map((g) => [g.name, g.memberIds, g.unified, g.media?.name])).toEqual([
      ['Left', ['L'], true, 'GridMatrix'],
      ['Mid', ['C'], false, 'TestBars'],
      ['Right', ['R'], true, 'UVGrid'],
    ]);
  });

  it('a group that only lost a piece comes apart and forms again with its new pieces', () => {
    const plan = planGroupArrangement(before, [before[0], piece('L', 'wall'), piece('C', 'wall'), piece('R')]);
    expect(plan.apart).toEqual(['wall']);
    expect(plan.formed.map((g) => [g.id, g.memberIds])).toEqual([['wall', ['L', 'C']]]);
  });

  it('an untouched group neither comes apart nor forms', () => {
    const two = [...before, group('other'), piece('X', 'other')];
    const plan = planGroupArrangement(two, [...after, group('other'), piece('X', 'other')]);
    expect(plan.apart).toEqual(['wall']);
    expect(plan.formed.map((g) => g.id)).toEqual(['g1', 'g2', 'g3']);
  });

  it('puts the project groups back, keeping other edits', () => {
    const edited = after.map((l) => (l.id === 'C' ? { ...l, name: 'Centre' } : l));
    const back = restoreGrouping(edited, before);
    expect(back.map((l) => [l.id, l.type === 'group' ? 'group' : l.parentGroupId])).toEqual([
      ['wall', 'group'], ['L', 'wall'], ['C', 'wall'], ['R', 'wall'],
    ]);
    expect(back.find((l: Layer) => l.id === 'C')?.name).toBe('Centre');
    expect(back[0]).toBe(before[0]);
    expect(restoreGrouping(before, before)).toBe(before);
  });

  it('a piece added meanwhile stays, out of any group made meanwhile', () => {
    const back = restoreGrouping([...after, piece('N', 'g1')], before);
    expect(back.find((l) => l.id === 'N')).toMatchObject({ parentGroupId: null });
  });
});

describe('a group that has come apart', () => {
  const wall = before;
  it('is a keyable Timeline value on a group', () => {
    expect(readLayerExtra(wall[0], 'group:apart')).toBe(false);
    expect(readLayerExtra(wall[1], 'group:apart')).toBeUndefined();
    const next: any = { ...wall[0] };
    const st = extraApplyState();
    applyLayerExtra(next, 'group:apart', true, st);
    finishLayerExtras(next, st);
    expect(next.groupConfig.apart).toBe(true);
    expect(wall[0].groupConfig?.apart).toBeUndefined();
    expect(isGroupApart(next)).toBe(true);
  });

  it('is drawn as its pieces alone; other groups are untouched', () => {
    expect(withGroupsApart(wall)).toBe(wall);
    const apart = [{ ...wall[0], groupConfig: { ...wall[0].groupConfig!, apart: true } }, ...wall.slice(1), group('o'), piece('X', 'o')];
    const drawn = withGroupsApart(apart);
    expect(drawn.map((l) => [l.id, l.parentGroupId ?? null])).toEqual([['L', null], ['C', null], ['R', null], ['o', null], ['X', 'o']]);
  });
});
