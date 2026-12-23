import { expect, it } from 'vitest';
import { orreryDef, orreryParams } from './chronoOrrery';
it('keeps the optical stage across classic and Visual v3 finishes', () => {
  expect(orreryDef.looks).toHaveLength(6 + 5);
  for (const look of orreryDef.looks!) {
    const stage = orreryParams(look.params).forge;
    expect(stage.producers[0]).toMatchObject({ kind: 'matter', morphSpeed: 0 });
    expect(stage.producers[1]).toMatchObject({ kind: 'orrery', forces: [] });
    expect(stage.lights[0].shadow).toBe(true);
    expect(JSON.stringify(stage)).not.toContain('null');
  }
});
it('decouples finish, profile and drive and limits ring count', () => {
  const [lens, wheels] = orreryParams({
    rings: 99,
    metal: 0,
    flow: 1,
    teeth: 0.6,
    drive: 'hit',
    body: [255, -3, NaN],
    crown: 9,
  }).forge.producers;
  expect(lens.crownRadius).toBe(0.59);
  expect(wheels).toMatchObject({ rings: 12, metal: 0, flow: 1, teeth: 0.6, drive: 2 });
  expect(wheels.body?.slice(0, 2)).toEqual([1, 0]);
});
