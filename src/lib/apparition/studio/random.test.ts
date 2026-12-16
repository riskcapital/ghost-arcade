import { describe, expect, it } from 'vitest';
import { compileGraph } from '../compiler';
import { GRAPH_TEMPLATES } from './templates';
import { aspectOf, difference, GENERATOR_VERSION, randomize, type Intensity, type RandomMode } from './random';

const halo = () => GRAPH_TEMPLATES[0].make();

describe('directed random', () => {
  it('builds 1,000 compilable drafts from seeds, reproducibly', () => {
    const forms = new Set<string>();
    let failed = 0;
    for (let seed = 1; seed <= 1000; seed++) {
      const intensity: Intensity = (['low', 'medium', 'wild'] as const)[seed % 3];
      const r = randomize(null, { mode: 'surprise', seed, intensity });
      if (!r.graph) {
        failed++;
        continue;
      }
      expect(compileGraph(r.graph).issues).toEqual([]);
      forms.add(r.graph.nodes.find((n) => aspectOf(n) === 'silhouette')!.type);
    }
    expect(failed).toBe(0);
    expect(forms.size).toBeGreaterThanOrEqual(6);
    expect(randomize(null, { mode: 'surprise', seed: 77, intensity: 'wild' })).toEqual(
      randomize(null, { mode: 'surprise', seed: 77, intensity: 'wild' }),
    );
  });

  it('mutates every template without touching the original, and records the seed', () => {
    for (const t of GRAPH_TEMPLATES) {
      for (const mode of ['mutate', 'similar'] as RandomMode[]) {
        for (const intensity of ['low', 'medium', 'wild'] as Intensity[]) {
          const base = t.make();
          const before = JSON.stringify(base);
          const r = randomize(base, { mode, seed: 9, intensity });
          expect(JSON.stringify(base)).toBe(before);
          expect(r.graph, `${t.id} ${mode} ${intensity}: ${r.reason}`).toBeTruthy();
          expect(r.graph!.random).toMatchObject({ generator: GENERATOR_VERSION, seed: 9, mode, intensity });
          expect(difference(base, r.graph!)).toBeGreaterThan(0);
        }
      }
    }
  });

  it('keeps locked aspects and never touches inputs, camera or the output', () => {
    const base = halo();
    const locks = ['silhouette', 'material', 'bindings'] as const;
    for (let seed = 1; seed < 40; seed++) {
      const r = randomize(base, { mode: 'mutate', seed, intensity: 'wild', locks: [...locks] });
      const g = r.graph!;
      for (const n of base.nodes) {
        const aspect = aspectOf(n);
        if ((aspect && (locks as readonly string[]).includes(aspect)) || ['camera', 'output', 'expose', 'colorControl'].includes(n.type)) {
          expect(g.nodes.find((m) => m.id === n.id)).toEqual(n);
        }
      }
    }
  });

  it('mutates only the selected branch and keeps the artist layout', () => {
    const base = halo();
    const r = randomize(base, { mode: 'mutate', seed: 3, intensity: 'medium', selection: 'curl' })!;
    const g = r.graph!;
    const branch = new Set(['curl', 'anchor', 'ribbons', 'glass', 'bands']);
    for (const n of base.nodes) {
      const m = g.nodes.find((x) => x.id === n.id);
      if (!branch.has(n.id)) expect(m).toEqual(n);
      else if (m) expect([m.x, m.y]).toEqual([n.x, n.y]);
    }
  });

  it('surprise with a silhouette lock keeps the current form', () => {
    const base = halo();
    const r = randomize(base, { mode: 'surprise', seed: 5, intensity: 'medium', locks: ['silhouette'] });
    expect(r.graph!.nodes.filter((n) => aspectOf(n) === 'silhouette').map((n) => n.type)).toContain('ribbonArray');
  });
});

describe('surprise names', () => {
  it('names a new form after its recipe, and keeps the name when the silhouette is locked', () => {
    const base = GRAPH_TEMPLATES[0].make();
    const fresh = randomize(base, { mode: 'surprise', seed: 12, intensity: 'low' }).graph!;
    expect(fresh.label).not.toBe(base.label);
    const locked = randomize(base, { mode: 'surprise', seed: 12, intensity: 'low', locks: ['silhouette'] }).graph!;
    expect(locked.label).toBe(base.label);
  });
});
