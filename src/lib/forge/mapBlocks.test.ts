import { describe, expect, it } from 'vitest';
import {
  MAP_BLOCKS_LOOKS,
  MAP_BLOCKS_MATERIALS,
  MAP_BLOCKS_MAX_CELLS,
  MAP_BLOCKS_PARAMS,
  applyMapBlocksLook,
  createDefaultMapBlocksContent,
  mapBlocksCellRole,
  mapBlocksForgeParams,
  mapBlocksRevealCandidates,
  mapBlocksRevealProblem,
  normalizeMapBlocksContent,
  paintMapBlocksCell,
  type MapBlocksContent,
} from './mapBlocks';
import type { Layer } from '$lib/types';

const wall = (id: string, content: Partial<MapBlocksContent> = {}, name = id): Layer =>
  ({ id, name, type: 'map-blocks', mapBlocksContent: { ...createDefaultMapBlocksContent(), ...content } }) as unknown as Layer;
const media = (id: string): Layer => ({ id, name: id, type: 'media' }) as unknown as Layer;

describe('Map Blocks content', () => {
  it('defaults sit inside every range and survive normalizing unchanged', () => {
    const d = createDefaultMapBlocksContent();
    for (const p of MAP_BLOCKS_PARAMS) {
      expect(d[p.key], p.key).toBeGreaterThanOrEqual(p.min);
      expect(d[p.key], p.key).toBeLessThanOrEqual(p.max);
    }
    expect(normalizeMapBlocksContent(d)).toEqual(d);
  });

  it('clamps numbers, rounds counts and keeps the wall inside the cell budget', () => {
    const c = normalizeMapBlocksContent({ open: 4, cols: 64, rows: 64.4, depth: -2, seed: 3.7, lightAngle: Number.NaN, waveOrigin: [2, -1] });
    expect(c.open).toBe(1);
    expect(c.cols * c.rows).toBeLessThanOrEqual(MAP_BLOCKS_MAX_CELLS);
    expect(Number.isInteger(c.rows) && Number.isInteger(c.seed)).toBe(true);
    expect(c.depth).toBe(0.05);
    expect(c.lightAngle).toBe(-52);
    expect(c.waveOrigin).toEqual([1, 0]);
  });

  it('opens garbage and older saves as complete content, keeping unknown fields', () => {
    expect(normalizeMapBlocksContent(null)).toEqual(createDefaultMapBlocksContent());
    const c = normalizeMapBlocksContent({ layout: 'pyramid', behavior: 'tiles', material: 'cheese', futureField: 3, regions: [{ role: 'mover', rect: [0, 0, 2, 0.5] }, { role: 'x', rect: [0, 0, 1, 1] }, 'nope'] });
    expect(c.layout).toBe('grid');
    expect(c.material).toBe('plaster');
    expect((c as any).futureField).toBe(3);
    expect(c.regions).toEqual([{ role: 'mover', rect: [0, 0, 1, 0.5] }]);
  });

  it('round-trips through JSON (a .gha save) exactly', () => {
    const c = applyMapBlocksLook(createDefaultMapBlocksContent(), 'hinged-stone', true);
    const reopened = normalizeMapBlocksContent(JSON.parse(JSON.stringify(c)));
    expect(reopened).toEqual(c);
  });

  it('has a projection material for every surface', () => {
    for (const m of Object.values(MAP_BLOCKS_MATERIALS)) {
      expect(m.albedo.every((x) => x >= 0 && x <= 1)).toBe(true);
      expect(m.roughness).toBeGreaterThan(0);
    }
  });
});

describe('Map Blocks roles', () => {
  it('paints, repaints and clears one cell, and the role follows the cell centre after regridding', () => {
    let c = createDefaultMapBlocksContent();
    c = { ...c, regions: paintMapBlocksCell(c, 2, 1, 'mover') };
    expect(mapBlocksCellRole(c, 2, 1)).toBe('mover');
    expect(mapBlocksCellRole(c, 3, 1)).toBeNull();
    c = { ...c, regions: paintMapBlocksCell(c, 2, 1, 'opening') };
    expect(c.regions).toHaveLength(1);
    expect(mapBlocksCellRole(c, 2, 1)).toBe('opening');
    // Twice as fine: the painted stone's four quarters keep its role.
    const fine = { ...c, cols: 12, rows: 8 };
    expect([mapBlocksCellRole(fine, 4, 2), mapBlocksCellRole(fine, 5, 3)]).toEqual(['opening', 'opening']);
    expect(mapBlocksCellRole(fine, 6, 2)).toBeNull();
    c = { ...c, regions: paintMapBlocksCell(c, 2, 1, null) };
    expect(c.regions).toEqual([]);
  });

  it('applies a Look\'s motion and light but its layout only when asked', () => {
    const base = { ...createDefaultMapBlocksContent(), cols: 9, rows: 5, revealLayerId: 'clip' };
    const look = applyMapBlocksLook(base, 'vault-breach');
    expect(look.behavior).toBe('explode');
    expect(look.material).toBe('concrete');
    expect([look.cols, look.rows, look.layout]).toEqual([9, 5, 'grid']);
    expect(look.revealLayerId).toBe('clip');
    const withLayout = applyMapBlocksLook(base, 'vault-breach', true);
    expect([withLayout.cols, withLayout.rows, withLayout.layout]).toEqual([18, 12, 'brick']);
    expect(MAP_BLOCKS_LOOKS.map((l) => l.id)).toContain('chrome-louvers');
  });
});

describe('Map Blocks room source', () => {
  it('refuses itself, missing layers and feedback through another wall', () => {
    const layers = [wall('a', { room: 'layer', revealLayerId: 'b' }, 'Front'), wall('b', { room: 'layer', revealLayerId: 'a' }, 'Back'), media('clip')];
    expect(mapBlocksRevealProblem('a', 'a', layers)).toMatch(/itself/);
    expect(mapBlocksRevealProblem('a', 'gone', layers)).toMatch(/missing/);
    expect(mapBlocksRevealProblem('a', 'b', layers)).toBe('Feedback: Front → Back → Front');
    expect(mapBlocksRevealProblem('a', 'clip', layers)).toBeNull();
    expect(mapBlocksRevealCandidates('a', layers).map((l) => l.id)).toEqual(['clip']);
  });

  it('describes the wall for the core, its room a layer frame', () => {
    const layers = [wall('w', { room: 'layer', revealLayerId: 'clip', open: 0.5, material: 'chrome', bloom: 0.4, lightShafts: 0.25 }), media('clip')];
    const params = mapBlocksForgeParams(layers[0], layers);
    expect(params.forge.revealSource).toBe('layer-frame:clip');
    const p = params.forge.producers[0];
    expect(p.kind).toBe('blocks');
    expect(p.open).toBe(0.5);
    expect(p.room).toBe('layer');
    expect(p.material.metallic).toBe(1);
    expect(p.material.microPattern).toBe('brushed');
    expect(params.forge.optics.taa).toBe(true);
    expect(params.forge.optics.bloom).toBeCloseTo(0.4);
    expect(params.forge.fog.density).toBeGreaterThan(0);
  });

  it('stands a dim glowing room in for a missing or looping source', () => {
    const lone = wall('w', { room: 'layer', revealLayerId: 'gone', roomGain: 2 });
    const params = mapBlocksForgeParams(lone, [lone]);
    expect('revealSource' in params.forge).toBe(false);
    expect(params.forge.producers[0].room).toBe('glow');
    expect(params.forge.producers[0].roomGain).toBeCloseTo(0.9);
    // The missing id is kept for relinking.
    expect(normalizeMapBlocksContent(lone.mapBlocksContent).revealLayerId).toBe('gone');
  });

  it('sends nothing from an unseen layer in see-through mode', () => {
    const layers = [wall('w', { revealLayerId: 'clip', room: 'alpha' }), media('clip')];
    const params = mapBlocksForgeParams(layers[0], layers);
    expect('revealSource' in params.forge).toBe(false);
    expect(params.forge.producers[0].room).toBe('alpha');
  });
});

it('keeps front media independent of the chamber, including transparent openings', () => {
  const layers = [wall('w', { room: 'layer', facadeLayerId: 'ink', revealLayerId: 'inside', facadeEmission: 0.7 }), media('ink'), media('inside')];
  expect(mapBlocksForgeParams(layers[0], layers).forge).toMatchObject({
    facadeSource: 'layer-frame:ink', revealSource: 'layer-frame:inside', facadeEmission: 0.7,
  });
  const cut = mapBlocksForgeParams(wall('w', { facadeLayerId: 'ink', room: 'alpha' }), layers).forge;
  expect(cut.facadeSource).toBe('layer-frame:ink');
  expect(cut.revealSource).toBeUndefined();
  expect(mapBlocksForgeParams(wall('w', { facadeLayerId: 'ink', facadeMix: 0 }), layers).forge.facadeSource).toBeUndefined();
  expect(mapBlocksRevealProblem('w', 'b', [...layers, wall('b', { facadeLayerId: 'c' }), wall('c', { room: 'layer', revealLayerId: 'w' })])).toMatch(/Feedback/);
});

it('applies both kinetic looks without replacing mapped sources or painted roles', () => {
  const base = { ...createDefaultMapBlocksContent(), facadeLayerId: 'ink', revealLayerId: 'inside' };
  for (const [id, behavior] of [['branchial', 'gills'], ['departure', 'splitFlap']]) {
    expect(applyMapBlocksLook(base, id, true)).toMatchObject({ behavior, facadeLayerId: 'ink', revealLayerId: 'inside', regions: base.regions });
  }
});
