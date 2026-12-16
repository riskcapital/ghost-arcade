import { expect, it } from 'vitest';
import { compileGraph } from '../compiler';
import { randomGraph, suggestions, connect } from './creative';
import { GRAPH_TEMPLATES, buildGraph } from './templates';

it('produces reproducible compilable variations', () => {
  const forms = new Set<string>();
  for (let i = 0; i < 128; i++) {
    const g = randomGraph(Math.imul(i, 2654435761) >>> 0);
    forms.add(g.nodes[0].type);
    const result = compileGraph(g);
    expect(result.issues).toEqual([]);
    expect(result.bundle).toBeTruthy();
  }
  expect(forms.size).toBeGreaterThan(4);
  expect(randomGraph(42)).toEqual(randomGraph(42));
});
it('inserts suggestions inline without mutating the original', () => {
  for (const t of GRAPH_TEMPLATES) {
    const g = t.make(),
      before = JSON.stringify(g);
    const edge = g.wires.find((w) => w.to.port === 'meshA')?.id ?? null;
    for (const action of suggestions(g, null, edge)) {
      expect(compileGraph(action.apply()).issues).toEqual([]);
      expect(JSON.stringify(g)).toBe(before);
    }
  }
});
it('rejects cycles and duplicates without detaching', () => {
  const g = randomGraph(1);
  const before = JSON.stringify(g);
  expect(connect(g, g.wires[0])).toBe(false);
  expect(connect(g, { from: { node: 'flow', port: 'out' }, to: { node: 'wave', port: 'in' } })).toBe(false);
  expect(JSON.stringify(g)).toBe(before);
});

it('keeps simulated smoke separate from haze',()=>{
  const g=buildGraph('smoke-test','Smoke test',[['body','petals'],['air','fluidSmoke',{density:0.13,swirl:0.43}],['out','output']],[['body','out.meshA'],['air','out.fluid']]);
  const b=compileGraph(g).bundle!;
  expect(b.manifest.capabilities).toContain('fluid');
  expect(b.manifest.stage.smoke?.density).toBe(0.13);
  expect(b.manifest.stage.fog?.density).toBe(0.008);
});
