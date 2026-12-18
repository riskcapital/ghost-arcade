/**
 * Interactive scene presets for real objects: what the effects do to the
 * things in front of the projector (a painting catches fire, paint runs down
 * a box stack, snow settles on the shelves). A preset is a recipe, not a
 * picture: it puts its effects on the scene's own objects by their role
 * (interactive.ts OBJECT_ROLES), and only when the scene has no objects yet
 * does it bring a starter set to move onto the real ones.
 *
 * The projector draws the effects only, on black: the objects catch light
 * and stop things, nothing is drawn on them (`realObjectsWorld`).
 */
import { defaultInteractive, objectRole, type InteractiveScene, type InteractiveSurface, type ObjectRole } from '../mobile/studio/interactive';
import { makeEffect, type EffectKind, type InteractiveEffect } from '../mobile/studio/interactiveEffects';
import { defaultApparitionStage, defaultReliefWorld, type ApparitionStage, type ReliefWorld } from '../scene3d/worldModel';

/** Effects only, on black: the objects are catchers, nothing flat is thrown, no floor ledge. */
export function realObjectsWorld(base?: ReliefWorld, patch: Partial<ReliefWorld> = {}): ReliefWorld {
  const d = base ?? defaultReliefWorld();
  return {
    ...d,
    enabled: true,
    look: 'effects',
    wall: { ...d.wall, color: '#000000', catcher: true },
    flat: 'off',
    floor: false,
    fill: { color: '#000000', power: 0 },
    sun: { ...d.sun, sway: 0 },
    ...patch,
  };
}

type Starter = 'wall' | 'boxes';
type P = [number, number][];
const obj = (id: string, name: string, role: ObjectRole, height: number, points: P): InteractiveSurface => ({
  id, name, behavior: 'solid', height, ...(role !== 'solid' ? { role } : {}), points: points.map(([x, y]) => ({ x, y })),
});

/** A gallery wall and a box stack, traced from photos: starting outlines to drag onto the real objects. */
export const STARTER_OBJECTS: Record<Starter, () => InteractiveSurface[]> = {
  wall: () => [
    obj('painting', 'Painting', 'burns', 0.05, [[0.062, 0.206], [0.284, 0.205], [0.284, 0.595], [0.063, 0.595]]),
    obj('window', 'Window', 'glass', 0.06, [[0.715, 0.205], [0.932, 0.203], [0.932, 0.741], [0.715, 0.741]]),
    obj('sill', 'Window sill', 'ledge', 0.22, [[0.699, 0.742], [0.961, 0.742], [0.961, 0.761], [0.699, 0.761]]),
    obj('shelf', 'Shelf', 'ledge', 0.22, [[0.325, 0.718], [0.652, 0.718], [0.652, 0.746], [0.325, 0.746]]),
    obj('vase', 'Vase', 'solid', 0.17, [[0.372, 0.674], [0.384, 0.582], [0.401, 0.582], [0.413, 0.674], [0.405, 0.718], [0.380, 0.718]]),
    obj('books', 'Books', 'solid', 0.17, [[0.472, 0.628], [0.484, 0.611], [0.516, 0.620], [0.516, 0.718], [0.472, 0.718]]),
  ],
  boxes: () => [
    obj('box1', 'Box 1', 'solid', 0.7, [[0.079, 0.604], [0.384, 0.604], [0.384, 0.941], [0.080, 0.941]]),
    obj('box2', 'Box 2', 'solid', 0.6, [[0.410, 0.562], [0.616, 0.562], [0.615, 0.934], [0.410, 0.933]]),
    obj('box3', 'Box 3', 'solid', 0.7, [[0.634, 0.666], [0.899, 0.666], [0.899, 0.944], [0.634, 0.943]]),
    obj('box4', 'Box 4', 'solid', 0.55, [[0.207, 0.341], [0.395, 0.341], [0.395, 0.604], [0.208, 0.604]]),
    obj('box5', 'Box 5', 'solid', 0.5, [[0.463, 0.366], [0.613, 0.366], [0.613, 0.562], [0.464, 0.562]]),
    obj('box6', 'Box 6', 'solid', 0.45, [[0.657, 0.456], [0.805, 0.456], [0.805, 0.666], [0.658, 0.666]]),
    obj('box7', 'Box 7', 'solid', 0.45, [[0.347, 0.180], [0.477, 0.180], [0.475, 0.341], [0.348, 0.341]]),
  ],
};

const solids = (scene: InteractiveScene) => scene.surfaces.filter((s) => s.behavior === 'solid' && s.points.length >= 3);
const top = (s: InteractiveSurface) => Math.min(...s.points.map((p) => p.y));
const area = (s: InteractiveSurface) => {
  let a = 0;
  s.points.forEach((p, i) => { const q = s.points[(i + 1) % s.points.length]; a += p.x * q.y - q.x * p.y; });
  return Math.abs(a) / 2;
};
/** The objects of a role, else (none of that role) the best stand-ins: highest first, or largest first. */
function pick(scene: InteractiveScene, roles: ObjectRole[], fallback: 'highest' | 'largest', n: number): InteractiveSurface[] {
  const all = solids(scene);
  const own = all.filter((s) => roles.includes(objectRole(s)));
  const pool = own.length ? own : [...all].sort(fallback === 'highest' ? (a, b) => top(a) - top(b) : (a, b) => area(b) - area(a));
  return pool.slice(0, n);
}
function aimed(kind: EffectKind, on: InteractiveSurface[], params: Record<string, number>, name?: string): InteractiveEffect {
  const e = makeEffect(kind, on[0]?.id ?? 'point', true);
  if (on.length > 1) e.also = on.slice(1).map((s) => s.id);
  e.params = { ...e.params, ...params };
  if (name) e.name = name;
  return e;
}
/** A Bouncing Balls effect dropped from just above an object (or across the top). */
function dropped(scene: InteractiveScene, over: InteractiveSurface | undefined, params: Record<string, number>, name?: string): InteractiveEffect {
  const e = makeEffect('balls3d', 'point', true);
  const xs = over?.points.map((p) => p.x) ?? [0.5];
  e.params = { ...e.params, x: (Math.min(...xs) + Math.max(...xs)) / 2, y: 0.03, ...params };
  if (name) e.name = name;
  return e;
}

export type RealObjectPreset = {
  id: string;
  name: string;
  /** One line: what it does to which objects. */
  description: string;
  /** The objects it brings when the scene has none. */
  starter: Starter;
  /** Thumbnail under public/interactive-presets/. */
  thumb: string;
  effects: (scene: InteractiveScene) => InteractiveEffect[];
  world?: Partial<ReliefWorld>;
  /** On the 3D stage: what floats in front of the objects, and their shadows. */
  stage?: (scene: InteractiveScene) => Partial<ApparitionStage>;
};

/** The stage on real objects: no overhead shaft, gobo or haze; the objects only catch light. */
const realStage = (patch: Partial<ApparitionStage>): ApparitionStage => ({
  ...defaultApparitionStage(), surface: 'real-object', wallSurface: 'catcher', practical: 0, gobo: 0, haze: 0, wet: 0, ...patch,
});
const SHADOWS = { light: 0.55, soft: 0.45, azimuth: -30, elevation: 32, color: '#ffe6cc' };
const centreOf = (s: InteractiveSurface | undefined) => s
  ? { x: s.points.reduce((a, p) => a + p.x, 0) / s.points.length, y: s.points.reduce((a, p) => a + p.y, 0) / s.points.length }
  : { x: 0.5, y: 0.4 };
/** No balls of their own: the stage elements are the scene. */
const noBalls = () => Object.assign(makeEffect('balls3d', 'point', false), { name: 'Balls', enabled: false });

export const REAL_OBJECT_PRESETS: RealObjectPreset[] = [
  {
    id: 'painting-fire', name: 'Painting on fire', description: 'Flames lick up the frame, smoke curls off the top, embers fall.', starter: 'wall', thumb: 'painting-fire',
    effects: (s) => [aimed('flames', pick(s, ['burns'], 'largest', 1), { size: 0.3, heat: 1.0, smoke: 0.55, embers: 0.12, glow: 0.2, flow: 0.7, amount: 5000, turbulence: 1, lifetime: 1.3 }, 'Set it on fire')],
  },
  {
    id: 'window-fire', name: 'Window alight', description: 'The window frame burns with heavy smoke.', starter: 'wall', thumb: 'window-fire',
    effects: (s) => [aimed('flames', pick(s, ['glass'], 'largest', 1), { size: 0.28, heat: 0.9, smoke: 0.85, embers: 0.15, glow: 0.25, flow: 0.7, amount: 6000, hue: 16, turbulence: 1.2 }, 'Set it on fire')],
  },
  {
    id: 'paint-boxes', name: 'Paint down the boxes', description: 'Paint runs off the top boxes and down the stack.', starter: 'boxes', thumb: 'paint-boxes',
    effects: (s) => [aimed('drips', pick(s, ['ledge', 'solid'], 'highest', 2), { hue: 335, variety: 0.25, size: 0.1, gloss: 0.95, flow: 0.4, amount: 6000, viscosity: 0.35, stick: 0.15, dry: 25, lifetime: 40, scatter: 0.25 }, 'Paint drips')],
  },
  {
    id: 'paint-window', name: 'Paint down the window', description: 'Paint runs down the glass and off the shelves.', starter: 'wall', thumb: 'paint-window',
    effects: (s) => [
      aimed('drips', pick(s, ['glass'], 'largest', 2), { hue: 28, variety: 0.3, size: 0.09, gloss: 1, flow: 0.18, amount: 2500, viscosity: 0.7, stick: 0.5, dry: 15, lifetime: 30, scatter: 0.35 }, 'Paint on glass'),
      ...(pick(s, ['ledge'], 'highest', 1)[0] && objectRole(pick(s, ['ledge'], 'highest', 1)[0]) === 'ledge'
        ? [aimed('drips', pick(s, ['ledge'], 'highest', 1), { hue: 330, variety: 0.2, size: 0.12, gloss: 1, flow: 0.25, amount: 2000, viscosity: 0.6, stick: 0.5, dry: 40 }, 'Paint off the shelf')]
        : []),
    ],
  },
  {
    id: 'marbles', name: 'Marble cascade', description: 'Glass marbles tumble down every object and pile on the tops.', starter: 'boxes', thumb: 'marbles',
    effects: (s) => [dropped(s, pick(s, ['ledge', 'solid'], 'highest', 1)[0], { radius: 0.06, size: 0.12, amount: 160, bounce: 0.5, friction: 0.2, lifetime: 30, variety: 0.15, hue: 38, shine: 1, glow: 0.15, clear: 0.75, flow: 1 }, 'Marbles')],
  },
  {
    id: 'light-orbs', name: 'Light orbs', description: 'Glowing orbs bounce off the frames and shelves.', starter: 'wall', thumb: 'light-orbs',
    effects: (s) => [dropped(s, pick(s, ['burns', 'ledge'], 'highest', 1)[0], { radius: 0.12, size: 0.16, amount: 80, bounce: 0.6, friction: 0.15, lifetime: 30, variety: 0.3, hue: 30, shine: 0.6, glow: 0.8, clear: 0, flow: 1 }, 'Light orbs')],
  },
  {
    id: 'rain-glass', name: 'Rain on glass', description: 'Rain lands on the glass and streaks down it.', starter: 'wall', thumb: 'rain-glass',
    effects: (s) => [aimed('drips', pick(s, ['glass'], 'largest', 2), { hue: 205, variety: 0.05, size: 0.03, gloss: 1, clear: 0.9, glow: 0, flow: 0.4, amount: 1500, viscosity: 0.2, stick: 0.5, dry: 1, lifetime: 5, scatter: 1 }, 'Rain')],
  },
  {
    id: 'snow-ledges', name: 'Snow on ledges', description: 'Snow falls and settles on every frame top, shelf and sill.', starter: 'wall', thumb: 'snow-ledges',
    effects: () => [Object.assign(makeEffect('balls3d', 'point', true), { name: 'Snow', params: { ...makeEffect('balls3d', 'point', false).params, x: 0.5, y: 0.02, radius: 0.5, size: 0, amount: 256, bounce: 0, friction: 1, lifetime: 40, variety: 0, hue: 215, shine: 0.3, glow: 0.25, clear: 0, flow: 1, speed: 0 } })],
    world: { gravity: 0.25 },
  },
];

REAL_OBJECT_PRESETS.push(
  {
    id: 'honey-pour', name: 'Honey pouring down the boxes', description: 'A glossy stream pours onto the top box, spreads over the lids and runs down the stack.', starter: 'boxes', thumb: 'honey-pour',
    effects: (s) => {
      const top = pick(s, ['ledge', 'solid'], 'highest', 1)[0];
      const xs = top?.points.map((p) => p.x) ?? [0.5];
      const e = makeEffect('fluid', 'point', true);
      e.name = 'Honey';
      e.params = { ...e.params, x: (Math.min(...xs) + Math.max(...xs)) / 2, y: Math.max(0.02, Math.min(...(top?.points.map((p) => p.y) ?? [0.2])) - 0.1), radius: 0.02, depth: 0.5, hue: 32, variety: 0, size: 0.55, gloss: 1, clear: 0.55, flow: 0.85, amount: 12000, viscosity: 0.35, swirl: 0.1, cling: 0.3, lifetime: 40 };
      return [e];
    },
  },
  {
    id: 'mist-shelf', name: 'Mist rolling off the shelf', description: 'Soft cold fog gathers on the shelves and sills, then spills over the edges.', starter: 'wall', thumb: 'mist-shelf',
    effects: (s) => pick(s, ['ledge'], 'highest', 2).map((o) => aimed('flames', [o], { size: 0.35, heat: 0.1, smoke: 0, embers: 0, glow: 0, flow: 1, amount: 3000, hue: 215, turbulence: 1.4, lifetime: 6, mist: 1 }, 'Mist')),
  },
  {
    id: 'ghost-gallery', name: 'Ghost in the gallery', description: 'A pale spirit drifts in front of the wall, its shadow falling on the painting.', starter: 'wall', thumb: 'ghost-gallery',
    effects: () => [noBalls()],
    stage: (s) => {
      const c = centreOf(pick(s, ['burns'], 'largest', 1)[0]);
      const at = { x: Math.min(0.9, c.x + 0.1), y: c.y - 0.08 };
      // A soft luminous body (goo), and the figure's shadow from a hidden form of grains.
      return {
        shadows: SHADOWS,
        goo: { count: 5, finish: 'glass', colorA: '#e8f0ff', colorB: '#b9ccff', glow: 2.2, size: 0.3, at, float: 0.9 },
        swarm: { count: 2200, color: '#d9e6ff', glow: 0, size: 0.34, drift: 0.02, gravity: 0, at, float: 0.9, spread: 1.1, form: 'figure', hidden: true },
      };
    },
  },
  {
    id: 'snow-piling', name: 'Snow piling up', description: 'Snow settles and builds on every ledge, slides off when heavy, melts away.', starter: 'wall', thumb: 'snow-piling',
    effects: () => [Object.assign(makeEffect('balls3d', 'point', true), { name: 'Snow', params: { ...makeEffect('balls3d', 'point', false).params, x: 0.5, y: 0.03, radius: 0.5, size: 0.06, amount: 520, bounce: 0.05, friction: 1, lifetime: 60, variety: 0.9, flow: 1 } })],
    stage: () => ({ orbs: 'snow', orbGlowColor: '#ffffff', heroShare: 0, shadows: { ...SHADOWS, light: 0.4 }, snowMelt: 'either' }),
  },
  {
    id: 'plexus', name: 'Plexus web', description: 'Glowing nodes joined by lines bounce round the objects, casting their web on the wall.', starter: 'boxes', thumb: 'plexus',
    effects: () => [noBalls()],
    stage: () => ({ shadows: SHADOWS, swarm: { count: 160, color: '#9fd8ff', glow: 3, size: 0.45, drift: 0.45, gravity: 0, links: 0.75 } }),
  },
);

export const realObjectPreset = (id: string | undefined) => REAL_OBJECT_PRESETS.find((p) => p.id === id);

/**
 * A preset on a scene: its effects on the scene's own objects (the starter
 * set when it has none), the world as effects only on black. Objects, input,
 * zones and the world's shape (wall or room) are kept.
 */
export function applyRealObjectPreset(scene: InteractiveScene | undefined, id: string): InteractiveScene {
  const preset = realObjectPreset(id);
  if (!preset) throw new Error(`Unknown preset ${id}.`);
  const base = scene ?? { ...defaultInteractive(), surfaces: [] };
  const surfaces = solids(base).length ? base.surfaces : [...base.surfaces.filter((s) => s.behavior !== 'solid'), ...STARTER_OBJECTS[preset.starter]()];
  const next: InteractiveScene = { ...base, surfaces, name: base.name || preset.name, recipe: preset.id };
  const world = realObjectsWorld(base.world, preset.world);
  // The stage's own elements go with the preset: none carried over from the last one.
  world.apparition = preset.stage ? realStage(preset.stage(next)) : base.world?.apparition && realStage({ ...base.world.apparition, goo: undefined, swarm: undefined, embers: undefined, beams: undefined, shadows: undefined });
  if (!world.apparition) delete world.apparition;
  return { ...next, effects: preset.effects(next), world };
}
