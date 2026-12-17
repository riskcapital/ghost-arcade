/**
 * Interactive scenes with the 3D world on: the starter a new Interactive 3D
 * layer opens with, and an older Interactive 3D layer (a ghost-scene of its
 * own) brought into the Studio.
 */
import { defaultInteractive, type InteractiveScene, type InteractiveSurface } from '../mobile/studio/interactive';
import { editableEffects, makeEffect, soundDefaults } from '../mobile/studio/interactiveEffects';
import { generateUUID } from '../utils/uuid';
import type { MeshNode, Scene3D, SceneNode, LightNode } from './sceneModel';
import { floorFrame, type StageShape } from './worlds';
import { defaultReliefWorld, defaultSurfaceFinish, type SurfaceFinish, type SurfaceFinishPreset } from './worldModel';

/**
 * The new 3D layer's blocks, for the Apparition stage: refracting crystal,
 * dark mirror obsidian (stone follows the stage's surface) and chrome, in turn.
 */
const STAGE_FINISHES: SurfaceFinish[] = [
  { preset: 'glass', color: '#dfe8f2' },
  { preset: 'stone', color: '#7a746c' },
  { preset: 'chrome', color: '#d8dce4' },
];

/** validateScene's limit on an outline. */
const MAX_SURFACE_POINTS = 64;

const blockFrom = (shape: StageShape, i: number, finish: SurfaceFinish, height = 0.3): InteractiveSurface => ({
  id: generateUUID(),
  name: shape.name || `Block ${i + 1}`,
  behavior: 'solid',
  points: shape.points.slice(0, MAX_SURFACE_POINTS).map((p) => ({ x: Math.max(0, Math.min(1, p.x)), y: Math.max(0, Math.min(1, p.y)) })),
  height,
  finish,
});

/**
 * The scene's flat effect, following the music; balls raining onto the
 * blocks, paint running down the first and fire on the last.
 */
function withEffects(scene: InteractiveScene): InteractiveScene {
  const first = scene.surfaces[0], last = scene.surfaces[scene.surfaces.length - 1];
  const paint = first ? [makeEffect('drips', first.id)] : [];
  const fire = last && last !== first ? [makeEffect('flames', last.id)] : [];
  return { ...scene, effects: [makeEffect('balls3d'), ...paint, ...fire, ...editableEffects(scene).map((e) => ({ ...e, mods: soundDefaults(e.kind) }))] };
}

const at = (pts: [number, number][]) => pts.map(([x, y]) => ({ x, y }));
const OBSIDIAN: SurfaceFinish = { preset: 'stone', color: '#7a746c' };
const CRYSTAL: SurfaceFinish = { preset: 'glass', color: '#dfe8f2' };
/**
 * Nothing mapped yet, on the stage: staggered dark ledges the orbs tumble
 * down, left and right in turn, and crystal pieces they roll past and are
 * seen through.
 */
const CASCADE: [StageShape, SurfaceFinish, number][] = [
  [{ name: 'Upper ledge', points: at([[0.1, 0.3], [0.44, 0.33], [0.44, 0.38], [0.1, 0.35]]) }, OBSIDIAN, 0.34],
  [{ name: 'Middle ledge', points: at([[0.5, 0.5], [0.86, 0.47], [0.86, 0.52], [0.5, 0.55]]) }, OBSIDIAN, 0.34],
  [{ name: 'Lower ledge', points: at([[0.14, 0.7], [0.5, 0.73], [0.5, 0.78], [0.14, 0.75]]) }, OBSIDIAN, 0.34],
  [{ name: 'Crystal', points: at([[0.66, 0.17], [0.72, 0.27], [0.66, 0.37], [0.6, 0.27]]) }, CRYSTAL, 0.3],
  [{ name: 'Crystal column', points: at([[0.62, 0.62], [0.7, 0.62], [0.7, 0.96], [0.62, 0.96]]) }, CRYSTAL, 0.38],
];

/**
 * A new Interactive 3D layer: the mapped shapes (or a cascade of ledges) standing
 * out of a lit wall, with mercury orbs raining onto them, made for the
 * Apparition stage. It draws only what the stage draws (one Bouncing Balls,
 * no flat style, no tracking), so it never falls back to Classic; the balls
 * follow the music, and a touch zone over the top drops a handful. Touches
 * anywhere sweep the orbs.
 */
export function reliefStarterScene(shapes: StageShape[]): InteractiveScene {
  const used = shapes.filter((s) => s.points.length >= 3).slice(0, 24);
  const surfaces = used.length
    ? used.map((s, i) => blockFrom(s, i, STAGE_FINISHES[i % STAGE_FINISHES.length], 0.3 + (i % 3) * 0.08))
    : CASCADE.map(([s, finish, height], i) => blockFrom(s, i, finish, height));
  const balls = makeEffect('balls3d');
  Object.assign(balls.params, { x: 0.5, y: 0.03, radius: 0.46, flow: 0.9, speed: 0.06, amount: 200, size: 0.3, variety: 0.55, bounce: 0.62, friction: 0.22, lifetime: 16, shine: 1, glow: 0.15 });
  const drop: InteractiveSurface = {
    id: generateUUID(), name: 'Drop zone', behavior: 'trigger',
    points: [{ x: 0.3, y: 0.02 }, { x: 0.7, y: 0.02 }, { x: 0.7, y: 0.14 }, { x: 0.3, y: 0.14 }],
    look: { fill: 'none', brightness: 0, scale: 0.5, speed: 0.5, outline: 0.35 },
    trigger: { actions: [{ kind: 'world', what: 'balls' }], rearm: 0.8 },
  };
  const world = { ...defaultReliefWorld(), apparition: { engine: 'apparition' as const, surface: 'obsidian' as const, orbs: 'mercury' as const } };
  return { ...defaultInteractive(), name: 'Relief', surfaces: [...surfaces, drop], effects: [balls], world };
}

const FINISH_OF: Record<string, SurfaceFinishPreset> = { chrome: 'chrome', glass: 'glass', neon: 'neon', ink: 'ink', matte: 'matte' };

/**
 * An Interactive 3D layer's ghost-scene as a Studio scene: its blocks on the
 * floor (worlds.ts `block()`) become solid objects with the same outline as
 * seen from above, their height their depth; its sun becomes the world's sun.
 * Emitters, fields and the rest arrive with the world elements.
 */
export function interactiveFromScene3D(scene: Scene3D, aspect: number): InteractiveScene {
  const frame = floorFrame(aspect);
  const world = defaultReliefWorld();
  const blocks = scene.nodes.filter(
    (n): n is SceneNode & MeshNode => n.kind === 'mesh' && n.shape === 'outline' && !!n.outline && n.outline.points.length >= 3,
  );
  const surfaces = blocks.slice(0, 32).map((n, i) => {
    // Inverse of block(): outline (x, y) is floor (x, −z); floor to picture.
    const shape: StageShape = { name: n.name, points: n.outline!.points.map((p) => ({ x: p.x / frame.width + 0.5, y: -p.y / frame.depth + 0.5 })) };
    const finish: SurfaceFinish = { preset: FINISH_OF[n.material.preset ?? ''] ?? 'stone', color: /^#[0-9a-f]{6}$/i.test(n.material.base) ? n.material.base.toLowerCase() : defaultSurfaceFinish().color };
    return blockFrom(shape, i, finish, Math.max(0.02, Math.min(0.9, n.outline!.depth / world.depthScale)));
  });
  const key = scene.nodes.find((n): n is SceneNode & LightNode => n.kind === 'light' && n.light === 'key');
  if (key) world.sun = { ...world.sun, color: key.color.toLowerCase(), power: Math.max(0, Math.min(6, key.power * 1.1)) };
  world.bloom = Math.max(0, Math.min(2, scene.post.bloom));
  return withEffects({ ...defaultInteractive(), name: scene.name || 'Interactive 3D', surfaces, world });
}
