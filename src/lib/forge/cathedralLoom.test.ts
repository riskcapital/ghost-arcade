import { expect, it } from 'vitest';
import { loomDef, loomParams } from './cathedralLoom';

it('keeps all Looks on the glass and string stage', () => {
  expect(loomDef.looks).toHaveLength(6 + 4 + 5) // its own six, four soft finishes, and five Visual v3 showcase looks;
  for (const look of loomDef.looks!) {
    const stage = loomParams(look.params).forge;
    expect(stage.producers[0]).toMatchObject({ kind: 'matter', loomColumns: true, morphSpeed: 0 });
    expect(stage.producers[1]).toMatchObject({ kind: 'loom', forces: [] });
    expect(stage.lights[0].shadow).toBe(true);
    expect(JSON.stringify(stage)).not.toContain('null');
  }
});

it('maps Touch Stage to the harp and bounds modulation', () => {
  const touch = { x: -1, y: 0, z: 0, vx: 1, vy: 0, force: 0.4, color: null };
  const stage = loomParams(
    { mode: 22, gauge: -1, swing: NaN },
    { emitters: Array(6).fill(touch), wind: null, tool: 'attract', shake: 0.3 },
  ).forge;
  const harp = stage.producers[1];
  expect(harp).toMatchObject({ mode: 7, gauge: 0.3, swing: 0.81, shake: 0.3 });
  expect(harp.forces).toHaveLength(4);
  expect(harp.forces?.[0].position).toEqual([-1.75, 0.5, 0]);
});

it('selects the interlocked glass and scales stage smoke', () => {
  for (const form of ['fluted', 'vault', 'twist']) {
    const stage = loomParams({ glassForm: form, smoke: 1 }).forge;
    expect(stage.producers[0]).toMatchObject({ loomForm: form });
    expect(stage.fog.density).toBeCloseTo(0.012);
  }
  expect(loomParams({ glassForm: 'bad' }).forge.producers[0]).toMatchObject({ loomForm: 'fluted' });
});
