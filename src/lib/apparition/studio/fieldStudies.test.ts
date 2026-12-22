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
      const destinations = graph.wires
        .filter((w) => w.from.node === id && w.to.node !== 'depthField')
        .map((w) => w.to.node);
      expect(new Set(destinations)).toEqual(new Set(forms.map((n) => n.id)));
    }
    const index = controls.findIndex((c) => c.label === 'Audio response');
    expect(index).toBeGreaterThanOrEqual(0);
    expect(packParams(bundle!.manifest, { [controls[index].key]: 0 })[index]).toBe(0);
  });

  it.each(['white-rot', 'fall-in'])(
    'routes %s field and motion controls into the native picture pass',
    (id) => {
      const graph = studies.find((s) => s.id === id)!.make();
      const { bundle } = compileGraph(autoControls(graph));
      const { forge } = apparitionParams(bundle!, {
        speed: -0.3,
        audioResponse: 1.4,
        fieldMix: 0.3,
        foldDepth: 7,
        networkDensity: 1.2,
        morphState: 0.66,
      });
      const passes = (forge.post as { passes: { params: number[]; mix: number }[] }).passes;
      expect(passes).toHaveLength(1);
      expect(passes[0].mix).toBeCloseTo(0.3);
      expect(passes[0].params.slice(0, 2)).toEqual([-0.3, 1.4]);
      expect(passes[0].params[4]).toBeCloseTo(id === 'white-rot' ? 1.2 : 7);
      if (id === 'fall-in') expect(passes[0].params[2]).toBeCloseTo(0.66);
      expect(passes[0].params.length).toBeLessThanOrEqual(16);
      expect(FEATURED_VERSIONS[id]).toBeGreaterThan(2);
    },
  );

  it('keeps fault-jewel as its pure 3D octahedral geode without a masking picture pass', () => {
    const graph = studies.find((s) => s.id === 'fault-jewel')!.make();
    const { bundle, issues } = compileGraph(autoControls(graph));
    expect(issues).toEqual([]);
    const { forge } = apparitionParams(bundle!);
    expect(forge.post).toBeUndefined();
    expect(bundle!.manifest.meshes).toHaveLength(3);
    expect(FEATURED_VERSIONS['fault-jewel']).toBeGreaterThanOrEqual(4);
  });

  it('keeps detection before drawing, exposes real choices and drops the terrain', () => {
    const graph = autoControls(studies.find((s) => s.id === 'lichen-negative')!.make());
    const { bundle } = compileGraph(graph);
    const { controls, stage } = bundle!.manifest;
    expect(controls.filter((c) => ['landscape', 'horizon'].includes(c.key))).toEqual([]);
    expect(controls.find((c) => c.key === 'targets')).toMatchObject({
      kind: 'select',
      options: Array.from({ length: 12 }, (_, i) => ({ value: String(i), label: String(i + 1) })),
    });
    expect(stage.post!.passes).toHaveLength(2);
    for (const pass of stage.post!.passes) expect(pass.params.length).toBeLessThanOrEqual(16);
    const fx = (params: Record<string, unknown>) => {
      const { forge } = apparitionParams(bundle!, params);
      return (forge.post as { passes: { params: number[] }[] }).passes.map((p) => p.params);
    };
    const [tracking, drawing] = fx({
      targets: '11',
      trackBy: '2',
      plateX: -0.17,
      windowShape: '5',
      connections: '4',
      metrics: '2',
      treatment: '1',
      pen: '3',
      inkToXRay: 1,
      paperSky: false,
      crosshairs: false,
      fillOpacity: 0.2,
    });
    expect(tracking.slice(0, 3)).toEqual([11, 1, 2]);
    expect(drawing.slice(0, 7)).toEqual([-0.17, 0, 5, 4, 2, 1, 3]);
    expect(drawing.slice(8, 10)).toEqual([1, 0]);
    expect(drawing.slice(14)).toEqual([0, 0.2]);
    expect(fx({ plate: false })[0][1]).toBe(0);
    expect(FEATURED_VERSIONS['lichen-negative']).toBeGreaterThan(2);
  });

  it('still compiles a saved single plate with its original ground switch', () => {
    const old = buildGraph(
      'saved-plate',
      'Saved',
      [
        ['form', 'study-lichen-negative'],
        ['ground', 'toggleControl'],
        ['win', 'negativePlate'],
        ['out', 'output'],
      ],
      [
        ['form', 'out.forms'],
        ['ground', 'win.ground'],
        ['win', 'out.picture'],
      ],
    );
    expect(compileGraph(old).bundle?.manifest.stage.post?.passes).toHaveLength(1);
  });
});
