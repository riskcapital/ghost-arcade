import { describe, expect, it } from 'vitest';
import { compileGraph } from '../compiler';
import { autoControls } from './autoControls';
import { buildGraph, GRAPH_TEMPLATES } from './templates';
import { randomize } from './random';
import { SERIES_IDS } from './materialSeries';
import { NODE_BY_TYPE } from './nodes';

const chained = (form: string, formValues: Record<string, unknown>, chase: Record<string, unknown>) =>
  buildGraph('chase-test', 'Chase test', [
    ['form', form, formValues as never], ['chase', 'glowChase', chase as never], ['finish', 'pbrMetal', { glow: 4 }], ['dress', 'dressForm'],
    ['out', 'output'],
  ], [['form', 'chase.in'], ['chase', 'dress.in'], ['finish', 'dress.material'], ['dress', 'out.forms']]);

describe('Glow Chase', () => {
  it('is a Studio node with routes, waves and pins for every number', () => {
    const def = NODE_BY_TYPE.get('glowChase')!;
    expect(def.family).toBe('look');
    const route = def.params.find(p => p.key === 'route')!;
    expect(route.kind === 'select' && route.options!.map(o => o.value)).toEqual(['spiral', 'lanes', 'star', 'scatter']);
    expect(def.params.map(p => p.key)).toEqual(expect.arrayContaining(['rate', 'heads', 'trail', 'branch', 'burst', 'source', 'wave', 'falloff', 'sparkle', 'glass']));
  });

  it.each(['spiral', 'lanes', 'star', 'scatter'])('compiles the %s route on pods and on cells', route => {
    for (const source of ['centre', 'floor', 'chain']) {
      const pods = compileGraph(chained('phasePod', {}, { route, per: 13, source }));
      expect(pods.issues).toEqual([]);
      expect(pods.files!.mesh).toContain('s.flat = -2.');
      const cells = compileGraph(chained('phaseCells', { layout: 'tide' }, { route, per: 8, source }));
      expect(cells.issues).toEqual([]);
      expect(cells.files!.mesh).toContain('b.glow');
    }
  });

  it('follows a wired signal: a kick can drive the steps per beat', () => {
    const g = chained('phasePod', {}, { per: 13 });
    g.nodes.push({ id: 'ks', type: 'kickSnare', x: 0, y: 0, values: {} });
    g.wires.push({ id: 'w-ks', from: { node: 'ks', port: NODE_BY_TYPE.get('kickSnare')!.outputs[0].key }, to: { node: 'chase', port: 'rate' } });
    const r = compileGraph(g);
    expect(r.issues).toEqual([]);
  });
});

describe('the new series in Random', () => {
  it('Surprise draws Lantern and District recipes that compile', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 400; seed++) {
      const g = randomize(null, { mode: 'surprise', seed, intensity: (['low', 'medium', 'wild'] as const)[seed % 3] }).graph!;
      expect(compileGraph(g).issues).toEqual([]);
      for (const n of g.nodes) if (['phasePod', 'phaseCells', 'glowChase'].includes(n.type)) seen.add(n.type);
    }
    expect([...seen].sort()).toEqual(['glowChase', 'phaseCells', 'phasePod']);
  });

  it('mutates Coal Bloom into valid variations that keep the chase editable', () => {
    const base = GRAPH_TEMPLATES.find(t => t.id === 'coal-bloom')!.make();
    for (let seed = 1; seed <= 30; seed++) {
      const g = randomize(base, { mode: 'mutate', seed, intensity: 'wild' }).graph!;
      expect(compileGraph(autoControls(g)).issues).toEqual([]);
    }
  });

  it('Wild mix can start from any Specter of both series', () => {
    const ids = new Set<string>();
    for (let seed = 1; seed <= 300 && ids.size < 3; seed++) {
      const g = randomize(null, { mode: 'surprise', seed, intensity: 'medium', set: 'mix' }).graph!;
      expect(compileGraph(g).issues).toEqual([]);
      for (const n of g.nodes) if (['phasePod', 'phaseCells', 'orbitFold', 'poseSilk'].includes(n.type)) ids.add(n.type);
    }
    expect(ids.size).toBeGreaterThan(0);
    expect(SERIES_IDS).toHaveLength(10);
  });
});
