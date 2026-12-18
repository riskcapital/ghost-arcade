import { readFileSync, writeFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { interactiveStageDescription } from './interactiveStage';
import { effect, realObjectsScene, tracedSurfaces, type TracedWall } from '../renderer/realObjectsScenes';
import { applyRealObjectPreset } from '../interactive/realObjectPresets';
import { defaultInteractive } from '../mobile/studio/interactive';
import { defaultApparitionStage, type ApparitionStage } from '../scene3d/worldModel';
import type { InteractiveScene } from '../mobile/studio/interactive';

/**
 * Review scenes for Interactive on real objects, on the Apparition stage:
 * GA_REAL_OBJECTS_DIR=<dir> (with wall.json and boxes.json, the objects
 * traced from photos) gets stage-<id>.json for the core's stills test.
 */
const dir = process.env.GA_REAL_OBJECTS_DIR ?? '';
const load = (name: string): TracedWall => JSON.parse(readFileSync(`${dir}/${name}.json`, 'utf8'));

function staged(scene: InteractiveScene, stage: Partial<ApparitionStage>): InteractiveScene {
  // Real objects: no shaft, no gobo, no haze unless asked; the objects catch light only.
  scene.world!.apparition = { ...defaultApparitionStage(), surface: 'real-object', wallSurface: 'catcher', practical: 0, gobo: 0, haze: 0, ...stage };
  return scene;
}

describe.runIf(!!dir)('real objects on the stage', () => {
  it('writes the scenes', () => {
    const wall = load('wall'), boxes = load('boxes');
    const none = { amount: 0 } as Record<string, number>;
    const scenes: Record<string, unknown> = {
      // Bouncing and rolling.
      'marbles-boxes': staged(realObjectsScene(boxes, [effect('balls3d', 'point', { x: 0.42, y: 0.05, radius: 0.05, size: 0.12, amount: 160, bounce: 0.5, friction: 0.2, lifetime: 30, variety: 0.5 })]), { orbs: 'crystal', wet: 0, heroShare: 0.08 }),
      'orbs-boxes-glow': staged(realObjectsScene(boxes, [effect('balls3d', 'point', { x: 0.42, y: 0.05, radius: 0.08, size: 0.18, amount: 90, bounce: 0.65, friction: 0.15, lifetime: 30, variety: 0.4 })]), { orbs: 'emissive', orbGlowColor: '#ffb070', wet: 6, heroShare: 0.1 }),
      'marbles-shelf': staged(realObjectsScene(wall, [effect('balls3d', 'point', { x: 0.33, y: 0.05, radius: 0.15, size: 0.1, amount: 120, bounce: 0.45, friction: 0.25, lifetime: 30, variety: 0.5 })]), { orbs: 'mercury', wet: 0, heroShare: 0.05 }),
      // Weather: snow and sand piling on the ledges.
      'snow-wall': staged(realObjectsScene(wall, [effect('balls3d', 'point', { x: 0.5, y: 0.04, radius: 0.5, size: 0.0, amount: 256, bounce: 0.02, friction: 1, lifetime: 40, variety: 0.6 })]), { orbs: 'emissive', orbGlowColor: '#e8f2ff', wet: 0, heroShare: 0, swarm: { count: 9000, color: '#dfeaff', glow: 1.2, size: 0.12, drift: 0.25, gravity: 0.35 } }),
      'sand-boxes': staged(realObjectsScene(boxes, [effect('balls3d', 'point', none)]), { orbs: 'mercury', wet: 0, swarm: { count: 14000, color: '#ffc27a', glow: 1.4, size: 0.1, drift: 0.05, gravity: 1 } }),
      // Fire: embers clinging to the boxes, with their own light.
      'embers-boxes': staged(realObjectsScene(boxes, [effect('balls3d', 'point', none)]), { embers: { count: 7000, color: '#ff6a14', glow: 5, rise: 0.2 } }),
      'embers-wall': staged(realObjectsScene(wall, [effect('balls3d', 'point', none)]), { embers: { count: 6000, color: '#ff7a24', glow: 5, rise: 0.18 } }),
      // Goo clinging to the stack.
      'goo-boxes': staged(realObjectsScene(boxes, [effect('balls3d', 'point', none)]), { goo: { count: 48, finish: 'lacquer', colorA: '#ff3d6e', colorB: '#ff9a3d', glow: 0, size: 0.5 } }),
    };
    // The scene presets themselves, on the traced test objects.
    const asWall = (w: TracedWall) => ({ ...defaultInteractive(), surfaces: tracedSurfaces(w) });
    for (const [id, on] of [['ghost-gallery', wall], ['snow-piling', wall], ['plexus', boxes], ['marbles', boxes]] as const) scenes[`preset-${id}`] = applyRealObjectPreset(asWall(on), id);
    const lit = applyRealObjectPreset(asWall(boxes), 'marbles');
    lit.world!.apparition = { ...lit.world!.apparition!, orbs: 'mercury', shadows: { light: 0.16, soft: 0.45, azimuth: -30, elevation: 32, color: '#ffe6cc' } };
    scenes['marbles-shadows'] = lit;
    for (const [id, scene] of Object.entries(scenes)) writeFileSync(`${dir}/stage-${id}.json`, JSON.stringify(interactiveStageDescription(scene as InteractiveScene)));
  });
});
