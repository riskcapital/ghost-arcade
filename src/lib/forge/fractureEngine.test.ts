import { expect, it } from 'vitest';
import { tectonicDef, tectonicParams } from './fractureEngine';
it('loads twelve fracture looks with the glass and shadowed core', () => {
  expect(tectonicDef.looks).toHaveLength(12 + 4) // its own twelve, plus the four soft finishes (forgeSurface.ts);
  for (const look of tectonicDef.looks!) {
    const stage = tectonicParams(look.params).forge;
    expect(stage.producers[0]).toMatchObject({
      kind: 'matter',
      tectonicCore: true,
      morphSpeed: look.params.coreForm === 'blob' ? 1.25 : 0,
    });
    expect(stage.producers[1]).toMatchObject({ kind: 'tectonic', forces: [] });
    expect(stage.lights[0].shadow).toBe(true);
    expect(JSON.stringify(stage)).not.toContain('null');
  }
});
it('bounds drive and maps Touch Stage impulses to the fault', () => {
  const touch = { x: 0, y: 0, z: 0, vx: 0, vy: 0, force: 0.8, color: null };
  const stage = tectonicParams(
    { pressure: 2, cycle: -1, cleavage: NaN },
    { emitters: Array(5).fill(touch), wind: null, tool: 'attract', shake: 0.4 },
  ).forge;
  expect(stage.producers[1]).toMatchObject({ pressure: 1, cycle: 0, cleavage: 0.48, shake: 0.4 });
  expect(stage.producers[1].forces).toHaveLength(4);
});

it('preserves the original cuts and bounds animated grid inputs', () => {
  expect(tectonicParams().forge.producers[1]).toMatchObject({
    columns: 4,
    rows: 6,
    banks: 2,
    cut: 0,
    silhouette: 0,
    spin: 5,
  });
  expect(
    tectonicParams({ columns: 7.8, rows: 30, banks: 0, cut: 'brick', silhouette: 'diamond', spin: -77 }).forge
      .producers[1],
  ).toMatchObject({ columns: 8, rows: 12, banks: 1, cut: 2, silhouette: 1, spin: -45 });
});

it('bounds wrapped grids and keeps the glass animation independent', () => {
  const [core, grid] = tectonicParams({ shell: 'sphere', tiles: 30, coreForm: 'blob', speed: 0, morph: 2 }).forge
    .producers;
  expect(core).toMatchObject({ wrapped: true, coreForm: 'blob', morphSpeed: 2 });
  expect(grid).toMatchObject({ shell: 2, tiles: 10 });
  expect(tectonicParams({ shell: 'cube', coreForm: 'sphere', tiles: 1 }).forge.producers[1]).toMatchObject({
    shell: 1,
    tiles: 2,
  });
  expect(tectonicParams().forge.producers[0]).toMatchObject({ wrapped: false, coreForm: 'crystal', morphSpeed: 0 });
});
