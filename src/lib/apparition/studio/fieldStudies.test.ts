import { describe, expect, it } from 'vitest';
import { compileGraph } from '../compiler';
import { apparitionParams, packParams } from '../scene';
import { meshVertices } from '../schema';
import { autoControls } from './autoControls';
import { buildGraph, FEATURED_SPECTERS, FEATURED_VERSIONS } from './templates';
import { studySeries } from './fieldStudies';

const studies = studySeries(buildGraph);

describe('field studies', () => {
  it.each(studies)('$label exposes its geometry, colors and motion through one set of layer controls', (study) => {
    const graph = autoControls(study.make());
    const { bundle, issues } = compileGraph(graph);
    expect(issues).toEqual([]);
    expect(FEATURED_SPECTERS).toContain(study.id);
    expect(FEATURED_VERSIONS[study.id]).toBeGreaterThan(1);
    const { controls, meshes } = bundle!.manifest;
    const verts = meshes.reduce((n, m) => n + meshVertices(m.kind, m.maxStrips, m.steps, m.lanes), 0);
    expect(verts).toBeLessThan(1_600_000);
    const forms = graph.nodes.filter((n) => n.type.startsWith('study-'));
    expect(forms.length).toBeGreaterThanOrEqual(2);
    for (const id of ['drive', 'speed', 'cold', 'hot', 'detail', 'motion', 'span']) {
      const destinations = graph.wires.filter((w) => w.from.node === id).map((w) => w.to.node);
      expect(new Set(destinations)).toEqual(new Set(forms.map((n) => n.id)));
    }
    const index = controls.findIndex((c) => c.label === 'Audio response');
    expect(index).toBeGreaterThanOrEqual(0);
    expect(packParams(bundle!.manifest, { [controls[index].key]: 0 })[index]).toBe(0);
  });

  it('sends independent landscape, position and ink controls to the post pass', () => {
    const graph = autoControls(studies.find((s) => s.id === 'lichen-negative')!.make());
    const { bundle } = compileGraph(graph);
    const fx = (params: Record<string, unknown>) => {
      const { forge } = apparitionParams(bundle!, params);
      return (forge.post as { passes: { params: number[] }[] }).passes[0].params;
    };
    const defaults = fx({});
    expect(defaults[0]).toBe(1);
    expect(defaults[7]).toBe(1);
    const edited = fx({ plateX: -0.17, landscape: false, inkToXRay: 1 });
    expect(edited[0]).toBe(1);
    expect(edited[2]).toBeCloseTo(-0.17);
    expect(edited[7]).toBe(0);
    expect(edited[10]).toBe(1);
    expect(fx({ plate: false })[7]).toBe(1);
    expect(fx({ plate: false })[0]).toBe(0);
  });
});
