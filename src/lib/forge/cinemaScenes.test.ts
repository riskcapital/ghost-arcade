import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createLayer, createDefaultModel3DContent, type Layer } from '../types';
import { mapBlocksForgeParams, mapBlocksLookContent } from './mapBlocks';
import { interactiveStageDescription } from './interactiveStage';
import { mappedFacade } from './interactiveStageFixture';
import { reliefStarterScene } from '$lib/scene3d/reliefStarter';
import { compileGraph } from '$lib/apparition/compiler';
import { apparitionParams } from '$lib/apparition/scene';
import { GRAPH_TEMPLATES } from '$lib/apparition/studio/templates';
import { PARTICLE_LOOKS } from '$lib/apparition/studio/particleTemplates';
import { model3dApparitionParams } from '$lib/renderer/model3dApparition';

/**
 * Lighting review scenes (GA_CINEMA_SCENES=<dir>): the shipped Apparition
 * looks exactly as the app sends them, for ghost_forge's `cinema_stills`
 * before/after harness (Map Blocks, the Interactive default, Goo, a
 * particle Specter, a 3D model). Lines and 3D text are built in the core.
 */
describe('cinema review scenes', () => {
  it('writes the scenes', () => {
    const dir = process.env.GA_CINEMA_SCENES;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    const put = (name: string, params: unknown) => writeFileSync(join(dir, `${name}.json`), JSON.stringify(params));

    for (const look of ['cube-relief', 'hex-relief', 'faultChoir', 'chrome-louvers']) {
      put(`map-blocks-${look}`, mapBlocksForgeParams({ id: 'blocks', mapBlocksContent: mapBlocksLookContent(look) }));
    }
    put('interactive-default', { apparition: { interactiveStage: interactiveStageDescription(reliefStarterScene([])) } });
    put('interactive-mercury', { apparition: { interactiveStage: interactiveStageDescription(mappedFacade({ surface: 'obsidian', orbs: 'mercury' })) } });
    for (const id of ['goo-reliquary', 'goo-paint-splash']) {
      const template = GRAPH_TEMPLATES.find((t) => t.id === id)!;
      const r = compileGraph(template.make());
      expect(r.issues, id).toEqual([]);
      put(id, apparitionParams(r.bundle!));
    }
    for (const id of ['murmuration', 'glass'] as const) {
      const r = compileGraph(PARTICLE_LOOKS[id]());
      put(`specter-${id}`, apparitionParams(r.bundle!));
    }
    const layer = createLayer('model', 'model', 'model3d') as Layer;
    layer.model3dContent = {
      ...createDefaultModel3DContent(),
      modelData: 'data:model/gltf-binary;base64,AA',
      camera: { ...createDefaultModel3DContent().camera, orbitY: 28, orbitX: 6, distance: 8.2, fov: 38 },
      keyLightAzimuth: 50, keyLightElevation: 42, rimIntensity: 1.2, apparitionStage: true, apparitionHaze: 0.45, apparitionFocus: 0.35,
    };
    for (const finish of ['own', 'chrome'] as const) {
      put(`model-${finish}`, model3dApparitionParams({ ...layer, model3dContent: { ...layer.model3dContent!, apparitionFinish: finish } } as Layer));
    }
  });
});
