import { describe, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { mapBlocksForgeParams, mapBlocksLookContent, createDefaultMapBlocksContent } from './mapBlocks';
import { interactiveStageDescription } from './interactiveStage';
import { reliefStarterScene } from '$lib/scene3d/reliefStarter';
import { compileGraph } from '$lib/apparition/compiler';
import { apparitionParams } from '$lib/apparition/scene';
import { GRAPH_TEMPLATES } from '$lib/apparition/studio/templates';
import { PARTICLE_LOOKS } from '$lib/apparition/studio/particleTemplates';
import { inkParams } from './ink';
import { choreographParams } from './choreograph';
import { reelParams } from './particleReel';

/**
 * Speed-pass scenes (GA_SPEED_SCENES=<dir>): the built-in looks exactly as
 * the app sends them at the Balanced tier, for ghost_forge's `speed_audit`.
 */
describe('speed scenes', () => {
  it('writes the scenes', () => {
    const dir = process.env.GA_SPEED_SCENES;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    const tier = 'balanced' as const;
    const put = (name: string, params: any) => {
      if (params?.forge && typeof params.forge === 'object') params.forge.qualityTier = tier;
      writeFileSync(join(dir, `${name}.json`), JSON.stringify(params));
    };
    put('blocks-default', mapBlocksForgeParams({ id: 'blocks', mapBlocksContent: createDefaultMapBlocksContent() } as any));
    for (const look of ['cube-relief', 'hex-relief', 'brick-avalanche', 'venetian-sweep']) {
      put(`blocks-${look}`, mapBlocksForgeParams({ id: 'blocks', mapBlocksContent: mapBlocksLookContent(look) } as any));
    }
    put('interactive-default', { apparition: { interactiveStage: interactiveStageDescription(reliefStarterScene([])) }, qualityTier: tier });
    for (const id of ['goo-reliquary', 'goo-chrome', 'goo-paint-splash', 'goo-pastel-vortex', 'goo-milk', 'goo-iridescent', 'goo-glass', 'goo-glow']) {
      const t = GRAPH_TEMPLATES.find((x) => x.id === id)!;
      put(id, apparitionParams(compileGraph(t.make()).bundle!));
    }
    for (const id of ['murmuration', 'pigment', 'innerLight', 'atoms'] as const) put(`specter-${id}`, apparitionParams(compileGraph(PARTICLE_LOOKS[id]()).bundle!));
    put('reel-pulse-foundry', reelParams('forge-pulse-foundry', null, null, tier));
    put('reel-corona-choir', reelParams('forge-corona-choir', null, null, tier));
    put('ink-black-rain', inkParams('forge-black-rain', null, null));
    put('ink-vesper-divide', inkParams('forge-vesper-divide', null, null));
    put('choreograph', choreographParams(null, null, tier, { time: 3, aspect: 16 / 9, key: 'speed' }));
    put('choreograph-athletic', choreographParams({ dancerBody: 'athletic-female' }, null, tier, { time: 3, aspect: 16 / 9, key: 'speed2' }));
  });
});
