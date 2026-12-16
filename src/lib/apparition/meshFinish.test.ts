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
  expect(stageControls(bundle.manifest).filter(c => c.key.startsWith('meshFinish'))).toHaveLength(2);
  function materials(values: Record<string, string>) {
    const { producers } = apparitionParams(bundle, values).forge;
    return (producers as { meshes: { material: unknown }[] }[])[0].meshes.map(m => m.material);
  }
  const original = materials({});
  const changed = materials({ meshFinish1: 'mirror' });
  expect(changed[0]).toEqual(original[0]);
  expect(changed[1]).toMatchObject({ metallic: 1, roughness: 0.025 });
  expect(materials({ meshFinish0: 'porcelain' })[0]).not.toEqual(original[0]);
  expect(materials({ meshFinish0: 'invalid', meshFinish1: 'authored' })).toEqual(original);
});
