/**
 * A mapped facade for the Interactive Stage's tests and review stills: two
 * staggered shelves, a column, a hexagon medallion, a pediment and an arch
 * (concave), with 256 bouncing orbs raining from the top. The same scene
 * goes to the Studio's own renderer (before) and the Apparition stage (after).
 */
import { defaultInteractive, type InteractiveScene, type InteractiveSurface } from '$lib/mobile/studio/interactive';
import { makeEffect } from '$lib/mobile/studio/interactiveEffects';
import { defaultReliefWorld, type ApparitionStage } from '$lib/scene3d/worldModel';

const solid = (id: string, height: number, points: [number, number][]): InteractiveSurface =>
  ({ id, name: id, behavior: 'solid', height, points: points.map(([x, y]) => ({ x, y })) }) as InteractiveSurface;
const rect = (id: string, height: number, x0: number, y0: number, x1: number, y1: number) =>
  solid(id, height, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
const hexagon = (cx: number, cy: number, r: number, aspect: number): [number, number][] =>
  Array.from({ length: 6 }, (_, i) => [cx + (Math.cos((i * Math.PI) / 3) * r) / aspect, cy + Math.sin((i * Math.PI) / 3) * r]);

export function mappedFacade(stage?: Partial<ApparitionStage>, look: 'shaded' | 'effects' = 'shaded'): InteractiveScene {
  const balls = makeEffect('balls3d', 'point', false);
  balls.params = { ...balls.params, x: 0.5, y: 0.04, radius: 0.42, flow: 1, amount: 256, lifetime: 40, size: 0.26, variety: 0.5, speed: 0.05, bounce: 0.55, friction: 0.25 };
  return {
    ...defaultInteractive(),
    name: 'Mapped facade',
    surfaces: [
      solid('pediment', 0.22, [[0.36, 0.24], [0.64, 0.24], [0.5, 0.13]]),
      rect('shelf-left', 0.32, 0.1, 0.4, 0.42, 0.46),
      rect('shelf-right', 0.32, 0.56, 0.54, 0.9, 0.6),
      rect('column', 0.45, 0.46, 0.64, 0.54, 0.97),
      solid('medallion', 0.25, hexagon(0.26, 0.7, 0.085, 16 / 9)),
      solid('arch', 0.3, [[0.64, 0.74], [0.88, 0.74], [0.88, 0.97], [0.82, 0.97], [0.82, 0.81], [0.7, 0.81], [0.7, 0.97], [0.64, 0.97]]),
    ],
    effects: [balls],
    world: { ...defaultReliefWorld(), look, apparition: { engine: 'apparition', surface: 'obsidian', orbs: 'mercury', ...stage } },
  };
}
