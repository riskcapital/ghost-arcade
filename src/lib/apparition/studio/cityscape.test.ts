import { describe, expect, it } from 'vitest';
import { compileGraph } from '../compiler';
import { autoControls } from './autoControls';
import { GRAPH_TEMPLATES } from './templates';
import { NODE_BY_TYPE } from './nodes';
import { randomize } from './random';

const borough = () => GRAPH_TEMPLATES.find(t => t.id === 'nocturne-borough')!.make();

describe('Nocturne Borough', () => {
  it('is two passes of one Phase City, its windows run by a Glow Chase, inside the vertex budget', () => {
    const g = borough();
    const passes = g.nodes.filter(n => n.type === 'phaseCity').map(n => n.values.part);
    expect(passes.sort()).toEqual(['mass', 'windows']);
    expect(g.wires.some(w => w.from.node === 'windows' && w.to.node === 'chase')).toBe(true);
    const { bundle, issues } = compileGraph(autoControls(g));
    expect(issues).toEqual([]);
    const meshes = bundle!.manifest.meshes;
    expect(meshes.map(m => m.maxStrips)).toEqual([14 * 12 * 5, 14 * 12 * 5 * 16]);
    expect(meshes.reduce((n, m) => n + m.maxStrips * 24, 0)).toBeLessThanOrEqual(400_000);
    const labels = bundle!.manifest.controls.map(c => c.label);
    expect(labels).toEqual(expect.arrayContaining(['Skyline height', 'Rebuild rate', 'Windows lit', 'Steps per beat', 'Wave strength']));
  });

  it('keeps every lot count the editor allows inside the vertex budget', () => {
    const def = NODE_BY_TYPE.get('phaseCity')!;
    const max = (k: string) => def.params.find(p => p.key === k)!.max!;
    expect(max('cols') * max('rows') * 5 * (16 + 1) * 24).toBeLessThanOrEqual(400_000);
    const big = borough();
    for (const n of big.nodes) if (n.type === 'phaseCity') Object.assign(n.values, { cols: max('cols'), rows: max('rows') });
    expect(compileGraph(big).issues).toEqual([]);
  });

  it('Random draws Borough recipes that compile and keep the windows chased', () => {
    let found = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const g = randomize(null, { mode: 'surprise', seed, intensity: (['low', 'medium', 'wild'] as const)[seed % 3] }).graph!;
      if (!g.nodes.some(n => n.type === 'phaseCity')) continue;
      found++;
      expect(compileGraph(g).issues).toEqual([]);
      expect(g.nodes.filter(n => n.type === 'phaseCity').map(n => n.values.part).sort()).toEqual(['mass', 'windows']);
    }
    expect(found).toBeGreaterThan(3);
  });

  it('mutates into valid variations', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const g = randomize(borough(), { mode: 'mutate', seed, intensity: 'wild' }).graph!;
      expect(compileGraph(g).issues).toEqual([]);
    }
  });
});
