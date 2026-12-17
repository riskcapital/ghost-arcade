import { expect, it } from 'vitest';
import { compileGraph } from './compiler';
import { buildGraph } from './studio/templates';
import { apparitionParams, stageControls } from './scene';

it('overrides either surface independently and restores authored coatings', () => {
  const graph = buildGraph('two-finishes', 'Two finishes', [
    ['a', 'blockGrid'], ['b', 'mirrorOrbs'], ['m', 'pbrMetal', { finish: 'opal' }],
    ['n', 'pbrMetal', { finish: 'porcelain' }], ['out', 'output'],
  ], [['a', 'out.meshA'], ['b', 'out.meshB'], ['m', 'out.materialA'], ['n', 'out.materialB']]);
  const bundle = compileGraph(graph).bundle!;
  expect(stageControls(bundle.manifest).filter(c => /^meshFinish\d$/.test(c.key))).toHaveLength(2);
  expect(stageControls(bundle.manifest).filter(c => /^meshFinishAmount\d$/.test(c.key))).toHaveLength(2);
  function materials(values: Record<string, unknown>) {
    const { producers } = apparitionParams(bundle, values).forge;
    return (producers as { meshes: { material: unknown }[] }[])[0].meshes.map(m => m.material);
  }
  const original = materials({});
  const changed = materials({ meshFinish1: 'mirror' });
  expect(changed[0]).toEqual(original[0]);
  expect(changed[1]).toMatchObject({ metallic: 1, roughness: 0.025 });
  expect(materials({ meshFinish0: 'porcelain' })[0]).not.toEqual(original[0]);
  expect(materials({ meshFinish0: 'invalid', meshFinish1: 'authored' })).toEqual(original);
  // The amount scales the chosen finish's micro-pattern.
  const light = materials({ meshFinish0: 'hammered', meshFinishAmount0: 0.2 })[0] as { microStrength: number };
  const heavy = materials({ meshFinish0: 'hammered', meshFinishAmount0: 0.9 })[0] as { microStrength: number };
  expect(light.microStrength).toBeCloseTo(0.2);
  expect(heavy.microStrength).toBeCloseTo(0.9);
});

it('offers a finish for a mesh designed without one, and a background on mesh-only systems', () => {
  const graph = buildGraph('plain', 'Plain', [['a', 'blockGrid'], ['m', 'pbrMetal'], ['out', 'output']], [['a', 'out.meshA'], ['m', 'out.materialA']]);
  const bundle = compileGraph(graph).bundle!;
  const keys = stageControls(bundle.manifest).map(c => c.key);
  expect(keys).toEqual(expect.arrayContaining(['meshFinish0', 'meshFinishAmount0', 'background', 'backgroundColor']));
  const optics = (values: Record<string, unknown>) => apparitionParams(bundle, values).forge.optics as Record<string, unknown>;
  expect(optics({})).not.toHaveProperty('cutout');
  expect(optics({})).not.toHaveProperty('background');
  expect(optics({ background: 'none' })).toMatchObject({ cutout: true });
  const bg = optics({ background: 'color', backgroundColor: [255, 0, 0], exposure: 2 }).background as number[];
  expect(bg[0]).toBeCloseTo(0.5);
  expect(bg[1]).toBe(0);
});
