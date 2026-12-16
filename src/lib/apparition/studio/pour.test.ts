import { expect, it } from 'vitest';
import { stageParams } from '../../forge/apparitionStage';
import { compileGraph } from '../compiler';
import { allControls, apparitionParams } from '../scene';
import { parseBundle } from '../schema';
import { GRAPH_TEMPLATES } from './templates';

it('round trips an interactive spillway without spending mesh uniform slots', () => {
  const graph = GRAPH_TEMPLATES.find(t => t.id === 'silver-spillway')!.make();
  const compiled = compileGraph(graph);
  expect(compiled.issues).toEqual([]);
  const { bundle, issues } = parseBundle(compiled.files!);
  expect(issues).toEqual([]);
  const controls = allControls(bundle!.manifest);
  expect(controls.some(c => c.kind === 'pad' && c.x === 'flow_nozzleX')).toBe(true);
  expect(bundle!.manifest.controls).toHaveLength(0);
  const { forge } = apparitionParams(bundle!, {
    flow_nozzleX: 1, flow_nozzleY: 1.7, flow_nozzleZ: -0.22, flow_gravityX: -4,
    flow_gravityY: 9, flow_jetY: 0, flow_stageCollision: false, flow_pour: 0,
  });
  expect(forge.producers).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: 'matter', style: 'mercury', nozzle: [0.8, 1.7, -0.22],
      jet: [0.86, 0, 0], gravity: [-4, 9, 0], stageCollision: false, liquidSurface: true, pour: 0 }),
    expect.objectContaining({ kind: 'primitive', shape: 'sphere' }),
    expect.objectContaining({ kind: 'apparition' }),
  ]));
});

it('honours pinned gravity and preserves the legacy path for older manifests', () => {
  const graph = GRAPH_TEMPLATES.find(t => t.id === 'silver-spillway')!.make();
  graph.nodes.find(n => n.id === 'matter')!.layerControls = { gravityY: { mode: 'pin' } };
  const { bundle } = parseBundle(compileGraph(graph).files!);
  const m = bundle!.manifest.stage.matter!;
  expect(allControls(bundle!.manifest).some(c => c.key === 'flow_gravityY')).toBe(false);
  const key = String(m.flow!.gravityY).slice(1);
  expect(apparitionParams(bundle!, { [key]: 0 }).forge.producers).toContainEqual(expect.objectContaining({ gravity: [0, 0, 0] }));
  delete m.flow;
  expect(apparitionParams(bundle!).forge.producers).not.toContainEqual(expect.objectContaining({ nozzle: expect.any(Array) }));
});

it('keeps a directed pour active when added after a glass unit', () => {
  const graph = GRAPH_TEMPLATES.find(t => t.id === 'silver-spillway')!.make();
  const scene = apparitionParams(parseBundle(compileGraph(graph).files!).bundle!, { flow_style: 'water' });
  const stage = stageParams({ stage0System: 'forge-mill', stage1System: 'draft' }, null, { id: 'draft', scene });
  const matter = stage.forge.producers.filter((p: { kind: string }) => p.kind === 'matter');
  expect(matter[0]).toMatchObject({ preset: 'gold-pour', style: 'water' });
  expect(matter[1]).toMatchObject({ preset: 'gyroid-glass' });
});
