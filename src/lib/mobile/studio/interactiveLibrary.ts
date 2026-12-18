import { defaultInteractive, validateScene, type InteractiveScene, type InteractiveSurface, type ZoneTrigger } from './interactive';
import { makeEffect, type EffectKind } from './interactiveEffects';
import { defaultReliefWorld, type ApparitionStage, type ReliefWorld, type StageSurface, type SurfaceFinishPreset } from '../../scene3d/worldModel';

export const INTERACTIVE_STARTERS = [
  {
    id: 'fire',
    name: 'Ignite',
    icon: 'smoke',
    color: '#ff9a5c',
    description: 'A burning box and drifting smoke. Touch the bellows above it for a flare.',
  },
  {
    id: 'light',
    name: 'After hours',
    icon: 'fx',
    color: '#e6c58a',
    description: 'Move a light through architectural shadows and haze.',
  },
  {
    id: 'balls',
    name: 'Kinetic play',
    icon: 'trails',
    color: '#b8eb88',
    description: 'Bouncing balls with gravity and obstacles. Touch the drop zone to release a handful.',
  },
  {
    id: 'orbit',
    name: 'Orbit garden',
    icon: 'flux',
    color: '#c8a6ff',
    description: 'Layered orbital trails and a point swarm. Touch to pull them in; the bloom zone bursts.',
  },
  {
    id: 'ribbons',
    name: 'Silk currents',
    icon: 'paint',
    color: '#79dccb',
    description: 'Soft trails and contour waves. Drag to bend the flow.',
  },
] as const;
/** Starters with the 3D world on. */
export const isWorldStarter = (id: InteractiveStarter): boolean =>
  !!(INTERACTIVE_STARTERS.find((s) => s.id === id) as { world?: boolean } | undefined)?.world;
export type InteractiveStarter = (typeof INTERACTIVE_STARTERS)[number]['id'];
export function starterScene(id: InteractiveStarter): InteractiveScene {
  const scene = defaultInteractive();
  scene.name = INTERACTIVE_STARTERS.find((s) => s.id === id)!.name;
  scene.preset = id as InteractiveScene['preset'];
  scene.surfaces = [
    {
      id: 'block',
      name: 'Main block',
      behavior: 'solid',
      height: 0.3,
      points: [
        { x: 0.35, y: 0.55 },
        { x: 0.65, y: 0.55 },
        { x: 0.65, y: 0.72 },
        { x: 0.35, y: 0.72 },
      ],
    },
  ];
  const add = (kind: EffectKind, params: Record<string, number> = {}, target = 'point') => {
    const e = makeEffect(kind, target);
    Object.assign(e.params, params);
    return e;
  };
  /** A touch zone that releases a burst of the effects aimed at it. */
  const zone = (id: string, name: string, x: number, y: number, w: number, h: number): InteractiveSurface => ({
    id,
    name,
    behavior: 'trigger',
    points: [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ],
    look: { fill: 'none', brightness: 0, scale: 0.5, speed: 0.5, outline: 0.35 },
    trigger: { actions: [{ kind: 'burst' }], rearm: 0.6 },
  });
  const burst = (kind: EffectKind, target: string, params: Record<string, number> = {}) => {
    const e = add(kind, params, target);
    e.emission = 'burst';
    // A touch should get the whole burst, not the quiet end of a sound sweep.
    delete e.mods.flow;
    return e;
  };
  if (id === 'fire') {
    scene.surfaces.push(zone('bellows', 'Bellows', 0.4, 0.32, 0.2, 0.14));
    scene.effects = [
      add('fire', { flow: 0.65, heat: 1.2, hue: 24 }, 'block'),
      add('smoke', { flow: 0.25, haze: 0.23, opacity: 0.35 }, 'block'),
      burst('fire', 'bellows', { heat: 2, duration: 0.6, hue: 18 }),
    ];
  }
  if (id === 'light') {
    scene.surfaces = [0.25, 0.5, 0.75].map((x, i) => ({
      id: `column-${i}`,
      name: `Column ${i + 1}`,
      behavior: 'solid',
      height: 0.38,
      points: [
        { x: x - 0.025, y: 0.42 },
        { x: x + 0.025, y: 0.42 },
        { x: x + 0.025, y: 0.7 },
        { x: x - 0.025, y: 0.7 },
      ],
    }));
    scene.effects = [
      add('light', { lightX: 0.2, lightY: 0.2, targetX: 0.6, targetY: 0.75, spread: 100, haze: 0.6, hue: 36 }),
    ];
  }
  if (id === 'balls') {
    scene.surfaces.push(zone('drop', 'Drop zone', 0.68, 0.1, 0.2, 0.16));
    scene.effects = [
      add('balls', { x: 0.28, y: 0.1, flow: 0.55, lifetime: 7, bounce: 0.8, size: 0.45, hue: 90 }),
      burst('balls', 'drop', { flow: 1, lifetime: 3.5, bounce: 0.85, size: 0.5, hue: 40, duration: 0.9 }),
    ];
  }
  if (id === 'orbit') {
    scene.surfaces.push(zone('bloom', 'Bloom', 0.72, 0.2, 0.16, 0.2));
    scene.effects = [
      add('orbit', { hue: 260, trails: 0.82 }),
      add('cloud', { flow: 0.3, lifetime: 4, opacity: 0.5, hue: 190 }),
      burst('cloud', 'bloom', { flow: 1, lifetime: 3, hue: 300, duration: 0.4 }),
    ];
  }
  if (id === 'ribbons')
    scene.effects = [add('walls', { hue: 220, opacity: 0.3 }), add('ribbons', { hue: 160, trails: 0.9 })];
  return validateScene(scene);
}

// ── The scene a new Interactive layer opens with ──────────────────────────

/** A circle as an outline of `n` points. */
const ring = (cx: number, cy: number, r: number, aspect = 16 / 9, n = 20): Pt[] =>
  Array.from({ length: n }, (_, i) => ({ x: cx + (Math.cos((i / n) * Math.PI * 2) * r) / aspect, y: cy + Math.sin((i / n) * Math.PI * 2) * r }));

/**
 * The first thing a new Interactive layer shows: a monolith on fire, light
 * raking through haze past it, and a swarm of points pulled into a vortex
 * that swallows them. Everything follows the music, and touches stir it.
 */
export function introScene(): InteractiveScene {
  const scene = defaultInteractive();
  scene.name = 'Gravity well';
  scene.surfaces = [
    {
      id: 'monolith', name: 'Monolith', behavior: 'solid', height: 0.45, points: box(0.2, 0.3, 0.32, 0.9),
      look: { fill: 'contours', brightness: 0.45, scale: 0.6, speed: 0.3, outline: 0.7, hue: 24 },
    },
    {
      id: 'vortex', name: 'Vortex', behavior: 'attractor', points: ring(0.68, 0.46, 0.13),
      look: { fill: 'spiral', brightness: 0.5, scale: 0.55, speed: 0.8, outline: 0.6, hue: 200 },
    },
  ];
  const effect = (kind: EffectKind, params: Record<string, number> = {}, target = 'point') => {
    const e = makeEffect(kind, target);
    Object.assign(e.params, params);
    return e;
  };
  scene.effects = [
    // Violet silk filling the frame, and orbits blooming round the vortex.
    effect('ribbons', { hue: 286, energy: 0.55, trails: 0.9, gravity: 0.05, opacity: 0.6 }),
    effect('orbit', { hue: 196, energy: 0.7, trails: 0.8, gravity: 0, opacity: 0.9 }),
    // A warm beam raking through haze past the monolith, throwing its shadow.
    effect('light', { lightX: 0.06, lightY: 0.05, lightHeight: 0.6, targetX: 0.42, targetY: 0.85, spread: 58, softness: 0.4, lightPower: 2.6, haze: 0.85, hue: 34, turbulence: 0.8, ambient: 0.08 }),
    // A stream of points from the lower left that the vortex draws in.
    effect('cloud', { x: 0.42, y: 0.92, radius: 0.1, direction: -45, speed: 0.5, flow: 1, lifetime: 11, size: 0.45, turbulence: 0.8, hue: 190 }),
    // A torch on top of the monolith.
    effect('fire', { x: 0.26, y: 0.29, radius: 0.04, direction: -90, flow: 0.9, heat: 1.8, hue: 22 }),
  ];
  return validateScene(scene);
}

// ── Apparition stage presets ──────────────────────────────────────────────

type Pt = { x: number; y: number };
const box = (x0: number, y0: number, x1: number, y1: number): Pt[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const pts = (list: [number, number][]): Pt[] => list.map(([x, y]) => ({ x, y }));

/**
 * Looks made for the Apparition stage: each is one Bouncing Balls on
 * beveled blocks, nothing only Classic draws, so choosing one never falls
 * back to Classic. A block names its own stage material (`stage`), with a
 * legacy finish beside it for Classic and phones.
 */
export const APPARITION_INTERACTIVE_PRESETS = [
  { id: 'obsidian-cascade', name: 'Obsidian cascade', color: '#ff5fb8', description: 'Dark obsidian ledges and crystal shards; mercury orbs rain down under a warm key and a magenta rim.' },
  { id: 'crystal-pinball', name: 'Crystal pinball', color: '#5fd8ff', description: 'Refracting crystal prisms and bumpers; orbs with glowing cyan bands ricochet through cool shafts.' },
  { id: 'alabaster-gallery', name: 'Alabaster gallery', color: '#ffc878', description: 'Warm, translucent alabaster plinths raked by a low golden key; volcanic orbs glow as they land.' },
  { id: 'chrome-vault', name: 'Chrome vault', color: '#c8d4ff', description: 'Mirror chrome frames under crisp patterned beams; soap-film orbs shimmer as they fall.' },
  { id: 'brass-monoliths', name: 'Brass monoliths', color: '#ffb060', description: 'Brushed brass columns in amber haze; crystal orbs leave long wet trails.' },
  { id: 'limestone-bowl', name: 'Limestone bowl', color: '#d8ccb4', description: 'A stone basin that fills with mercury and heavy hero orbs, low bounce, piling up.' },
  { id: 'object-catcher', name: 'Real object catcher', color: '#9aa4b4', description: 'Black catchers that show only light and shadow, for projecting onto real props.' },
  { id: 'hand-arena', name: 'Hand-tracked arena', color: '#ff6ad0', description: 'An open, framed arena of floating glowing orbs; hands and bodies on camera swirl them.' },
] as const;
export type ApparitionPresetId = (typeof APPARITION_INTERACTIVE_PRESETS)[number]['id'];

type Block = { name: string; points: Pt[]; depth: number; stage: StageSurface; legacy: SurfaceFinishPreset };
const LEGACY_OF: Record<StageSurface, SurfaceFinishPreset> = {
  obsidian: 'ink', limestone: 'stone', chrome: 'chrome', brass: 'chrome', 'crystal-glass': 'glass', alabaster: 'matte', 'real-object': 'light',
};
const block = (name: string, points: Pt[], depth: number, stage: StageSurface): Block => ({ name, points, depth, stage, legacy: LEGACY_OF[stage] });
/** A diamond (a prism seen face-on). */
const diamond = (cx: number, cy: number, rx: number, ry: number): Pt[] => pts([[cx, cy - ry], [cx + rx, cy], [cx, cy + ry], [cx - rx, cy]]);
/** A triangle pointing up. */
const wedge = (cx: number, cy: number, rx: number, ry: number): Pt[] => pts([[cx - rx, cy + ry], [cx + rx, cy + ry], [cx, cy - ry]]);

type PresetSpec = {
  blocks: Block[];
  stage: Partial<ApparitionStage> & Pick<ApparitionStage, 'surface' | 'orbs'>;
  balls: Record<string, number>;
  world?: Partial<ReliefWorld>;
  input?: InteractiveScene['input'];
  drop?: Pt[];
};

function presetSpec(id: ApparitionPresetId): PresetSpec {
  switch (id) {
    case 'obsidian-cascade':
      return {
        blocks: [
          block('Upper ledge', pts([[0.08, 0.26], [0.42, 0.3], [0.42, 0.35], [0.08, 0.31]]), 0.34, 'obsidian'),
          block('Second ledge', pts([[0.52, 0.42], [0.9, 0.38], [0.9, 0.43], [0.52, 0.47]]), 0.34, 'obsidian'),
          block('Third ledge', pts([[0.12, 0.6], [0.5, 0.64], [0.5, 0.69], [0.12, 0.65]]), 0.34, 'obsidian'),
          block('Low ledge', pts([[0.5, 0.8], [0.88, 0.77], [0.88, 0.82], [0.5, 0.85]]), 0.34, 'obsidian'),
          block('Crystal shard', diamond(0.68, 0.2, 0.035, 0.1), 0.3, 'crystal-glass'),
          block('Crystal spire', wedge(0.3, 0.86, 0.04, 0.1), 0.36, 'crystal-glass'),
        ],
        stage: { surface: 'obsidian', orbs: 'mercury', heroShare: 0.14, bevel: 0.04, haze: 0.6, wet: 10 },
        balls: { x: 0.3, y: 0.03, radius: 0.36, amount: 220, size: 0.28, variety: 0.6, bounce: 0.6, friction: 0.2, lifetime: 16 },
        world: { sun: { azimuth: -40, elevation: 38, color: '#ffcf9a', power: 1.5, sway: 4 }, fill: { color: '#ff3fb4', power: 1.1 } },
      };
    case 'crystal-pinball':
      return {
        blocks: [
          block('Bumper 1', diamond(0.3, 0.3, 0.05, 0.08), 0.32, 'crystal-glass'),
          block('Bumper 2', diamond(0.5, 0.42, 0.05, 0.08), 0.32, 'crystal-glass'),
          block('Bumper 3', diamond(0.7, 0.3, 0.05, 0.08), 0.32, 'crystal-glass'),
          block('Prism left', wedge(0.22, 0.62, 0.06, 0.08), 0.36, 'crystal-glass'),
          block('Prism right', wedge(0.78, 0.62, 0.06, 0.08), 0.36, 'crystal-glass'),
          block('Flipper left', pts([[0.1, 0.78], [0.42, 0.86], [0.42, 0.89], [0.1, 0.81]]), 0.3, 'obsidian'),
          block('Flipper right', pts([[0.58, 0.86], [0.9, 0.78], [0.9, 0.81], [0.58, 0.89]]), 0.3, 'obsidian'),
        ],
        stage: { surface: 'crystal-glass', orbs: 'emissive', orbGlowColor: '#2fe0ff', wallSurface: 'limestone', heroShare: 0.08, practical: 1.1, gobo: 0.85, haze: 0.45, wet: 6 },
        balls: { x: 0.5, y: 0.03, radius: 0.3, amount: 160, size: 0.24, variety: 0.4, bounce: 0.88, friction: 0.08, lifetime: 18 },
        world: { sun: { azimuth: -30, elevation: 38, color: '#bcd6ff', power: 1.3, sway: 4 }, fill: { color: '#8a5cff', power: 1.3 } },
      };
    case 'alabaster-gallery':
      return {
        blocks: [0.16, 0.38, 0.6, 0.82].map((x, i) => block(`Plinth ${i + 1}`, box(x - 0.07, [0.5, 0.42, 0.56, 0.46][i], x + 0.07, 0.9), 0.4, 'alabaster')),
        stage: { surface: 'alabaster', orbs: 'obsidian', wallSurface: 'obsidian', keyAzimuth: -72, keyElevation: 14, heroShare: 0.12, haze: 0.3, practical: 0.4, wet: 8 },
        balls: { x: 0.5, y: 0.03, radius: 0.42, amount: 180, size: 0.3, variety: 0.55, bounce: 0.5, friction: 0.3, lifetime: 16 },
        world: { sun: { azimuth: -40, elevation: 38, color: '#ffc878', power: 1.7, sway: 4 }, fill: { color: '#ff9a5a', power: 0.8 } },
      };
    case 'chrome-vault':
      return {
        blocks: [
          block('Left pier', box(0.14, 0.28, 0.2, 0.9), 0.38, 'chrome'),
          block('Right pier', box(0.8, 0.28, 0.86, 0.9), 0.38, 'chrome'),
          block('Lintel', box(0.14, 0.22, 0.86, 0.28), 0.38, 'chrome'),
          block('Inner left', box(0.34, 0.46, 0.38, 0.9), 0.3, 'chrome'),
          block('Inner right', box(0.62, 0.46, 0.66, 0.9), 0.3, 'chrome'),
          block('Keystone', diamond(0.5, 0.4, 0.04, 0.06), 0.34, 'chrome'),
        ],
        stage: { surface: 'chrome', orbs: 'soap', wallSurface: 'limestone', practical: 1.4, gobo: 0.95, haze: 0.4, heroShare: 0.1, bevel: 0.03, wet: 6 },
        balls: { x: 0.5, y: 0.03, radius: 0.4, amount: 200, size: 0.3, variety: 0.6, bounce: 0.62, friction: 0.18, lifetime: 16 },
        world: { sun: { azimuth: -40, elevation: 38, color: '#f2f4ff', power: 1.4, sway: 4 }, fill: { color: '#6fc8ff', power: 1.1 } },
      };
    case 'brass-monoliths':
      return {
        blocks: [
          block('Monolith 1', box(0.12, 0.34, 0.2, 0.92), 0.45, 'brass'),
          block('Monolith 2', box(0.32, 0.5, 0.4, 0.92), 0.45, 'brass'),
          block('Monolith 3', box(0.6, 0.42, 0.68, 0.92), 0.45, 'brass'),
          block('Monolith 4', box(0.8, 0.58, 0.88, 0.92), 0.45, 'brass'),
        ],
        stage: { surface: 'brass', orbs: 'crystal', wallSurface: 'alabaster', haze: 0.5, wet: 22, practical: 0.9, gobo: 0.5, heroShare: 0.12 },
        balls: { x: 0.5, y: 0.03, radius: 0.44, amount: 180, size: 0.3, variety: 0.55, bounce: 0.55, friction: 0.25, lifetime: 18 },
        world: { sun: { azimuth: -40, elevation: 38, color: '#ffb060', power: 1.6, sway: 4 }, fill: { color: '#ff6a3c', power: 1.0 } },
      };
    case 'limestone-bowl':
      return {
        blocks: [
          block('Left wall', pts([[0.16, 0.36], [0.22, 0.36], [0.3, 0.86], [0.24, 0.86]]), 0.5, 'limestone'),
          block('Right wall', pts([[0.78, 0.36], [0.84, 0.36], [0.76, 0.86], [0.7, 0.86]]), 0.5, 'limestone'),
          block('Basin', box(0.24, 0.86, 0.76, 0.92), 0.5, 'limestone'),
          block('Rock', pts([[0.44, 0.86], [0.5, 0.76], [0.56, 0.86]]), 0.46, 'limestone'),
        ],
        stage: { surface: 'limestone', orbs: 'mercury', wallSurface: 'obsidian', heroShare: 0.3, haze: 0.45, wet: 12 },
        balls: { x: 0.5, y: 0.03, radius: 0.22, amount: 360, size: 0.24, variety: 0.8, bounce: 0.22, friction: 0.55, lifetime: 40 },
        world: { sun: { azimuth: -40, elevation: 38, color: '#ffe0b8', power: 1.5, sway: 4 }, fill: { color: '#7fb0ff', power: 0.9 } },
      };
    case 'object-catcher':
      return {
        blocks: [
          block('Prop 1', box(0.2, 0.4, 0.38, 0.88), 0.45, 'real-object'),
          block('Prop 2', box(0.46, 0.56, 0.6, 0.88), 0.4, 'real-object'),
          block('Prop 3', pts([[0.68, 0.88], [0.76, 0.46], [0.84, 0.88]]), 0.45, 'real-object'),
        ],
        stage: { surface: 'real-object', orbs: 'mercury', wallSurface: 'catcher', heroShare: 0.1, practical: 0.35, gobo: 0.7 },
        balls: { x: 0.5, y: 0.03, radius: 0.4, amount: 160, size: 0.3, variety: 0.5, bounce: 0.55, friction: 0.25, lifetime: 14 },
        world: { exposure: -1.2, sun: { azimuth: -40, elevation: 38, color: '#fff0dc', power: 1.0, sway: 4 }, fill: { color: '#9ad0ff', power: 0.9 }, wall: { color: '#2a2826', rough: 0.85, catcher: true } },
      };
    case 'hand-arena':
      return {
        blocks: [
          block('Top rail', box(0.06, 0.08, 0.94, 0.11), 0.3, 'chrome'),
          block('Floor rail', box(0.06, 0.89, 0.94, 0.92), 0.3, 'chrome'),
          block('Left rail', box(0.06, 0.11, 0.09, 0.89), 0.3, 'chrome'),
          block('Right rail', box(0.91, 0.11, 0.94, 0.89), 0.3, 'chrome'),
          block('Core', diamond(0.5, 0.5, 0.045, 0.08), 0.34, 'crystal-glass'),
        ],
        stage: { surface: 'obsidian', orbs: 'emissive', orbGlowColor: '#ff4fd0', wallSurface: 'limestone', haze: 0.45, practical: 0.8, gobo: 0.6, heroShare: 0.1, wet: 0 },
        balls: { x: 0.5, y: 0.2, radius: 0.35, amount: 240, size: 0.22, variety: 0.5, bounce: 0.8, friction: 0.05, lifetime: 40 },
        world: { gravity: 0.08, floor: false, sun: { azimuth: -40, elevation: 38, color: '#d8c8ff', power: 1.2, sway: 4 }, fill: { color: '#ff4fd0', power: 1.3 } },
        input: { tracking: 'both', force: 'vortex', strength: 0.9 },
      };
  }
}

/** A preset as a scene: its blocks, one Bouncing Balls, a drop zone over the top. */
export function apparitionPresetScene(id: ApparitionPresetId): InteractiveScene {
  const meta = APPARITION_INTERACTIVE_PRESETS.find((p) => p.id === id) ?? APPARITION_INTERACTIVE_PRESETS[0];
  const spec = presetSpec(meta.id);
  const scene = defaultInteractive();
  scene.name = meta.name;
  scene.surfaces = [
    ...spec.blocks.map((b, i): InteractiveSurface => ({
      id: `block-${i}`, name: b.name, behavior: 'solid', points: b.points, height: b.depth,
      finish: { preset: b.legacy, color: b.stage === 'chrome' || b.stage === 'crystal-glass' ? '#d8dce4' : '#7a746c', stage: b.stage },
    })),
    {
      id: 'drop', name: 'Drop zone', behavior: 'trigger', points: spec.drop ?? box(0.3, 0.02, 0.7, 0.13),
      look: { fill: 'none', brightness: 0, scale: 0.5, speed: 0.5, outline: 0.35 },
      trigger: { actions: [{ kind: 'world', what: 'balls' }], rearm: 0.8 } satisfies ZoneTrigger,
    },
  ];
  const balls = makeEffect('balls3d');
  Object.assign(balls.params, spec.balls);
  scene.effects = [balls];
  const base = defaultReliefWorld();
  scene.world = {
    ...base,
    ...spec.world,
    apparition: { engine: 'apparition', ...spec.stage },
  } as ReliefWorld;
  if (spec.input) scene.input = spec.input;
  return validateScene(scene);
}

/** Which preset a scene was made from, by name (none once renamed). */
export function apparitionPresetOf(scene: InteractiveScene | null | undefined): ApparitionPresetId | undefined {
  return APPARITION_INTERACTIVE_PRESETS.find((p) => p.name === scene?.name)?.id;
}

/**
 * A preset's look on a scene: its materials, light and orbs over the
 * scene's own blocks (each takes a preset block's material in turn), so a
 * stage built from mapped layers keeps its shapes.
 */
export function applyPresetLook(scene: InteractiveScene, id: ApparitionPresetId): InteractiveScene {
  const preset = apparitionPresetScene(id);
  const solids = preset.surfaces.filter((s) => s.behavior === 'solid');
  let k = 0;
  const surfaces = scene.surfaces.map((s) => (s.behavior !== 'solid' ? s : { ...s, finish: solids[k++ % solids.length].finish }));
  const presetBalls = preset.effects!.find((e) => e.kind === 'balls3d')!;
  const hasBalls = (scene.effects ?? []).some((e) => e.kind === 'balls3d');
  const effects = hasBalls
    ? (scene.effects ?? []).map((e) => (e.kind === 'balls3d' ? { ...e, params: { ...e.params, ...presetBalls.params, x: e.params.x ?? presetBalls.params.x, y: e.params.y ?? presetBalls.params.y } } : e))
    : [...(scene.effects ?? []), presetBalls];
  return validateScene({ ...scene, name: preset.name, surfaces, effects, world: { ...preset.world!, source: scene.world?.source ?? 'wall', room: scene.world?.room, lens: scene.world?.lens ?? preset.world!.lens, depthScale: scene.world?.depthScale ?? preset.world!.depthScale }, input: preset.input ?? scene.input });
}

type SceneStorage = Pick<Storage, 'getItem' | 'setItem'>;
const DRAFT = 'ghost-interactive-draft-v2',
  BANK = 'ghost-interactive-presets-v2';
export type SavedInteractiveScene = { id: string; updated: number; scene: InteractiveScene };
export function readInteractiveDraft(storage: SceneStorage): InteractiveScene | null {
  for (const key of [DRAFT, 'ghost-interactive-scene-v1']) {
    try {
      const raw = storage.getItem(key);
      if (raw) return validateScene(JSON.parse(raw));
    } catch {
      /* Try previous single-scene save before starting fresh. */
    }
  }
  return null;
}
export function writeInteractiveDraft(storage: SceneStorage, scene: InteractiveScene) {
  storage.setItem(DRAFT, JSON.stringify(validateScene(scene)));
}
export function readInteractivePresets(storage: SceneStorage): SavedInteractiveScene[] {
  try {
    const rows = JSON.parse(storage.getItem(BANK) || '[]');
    if (!Array.isArray(rows)) return [];
    return rows.slice(0, 24).flatMap((v) => {
      try {
        if (typeof v.id !== 'string' || !Number.isFinite(v.updated)) return [];
        return [{ id: v.id, updated: v.updated, scene: validateScene(v.scene) }];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
}
export function saveInteractivePreset(storage: SceneStorage, scene: InteractiveScene): SavedInteractiveScene[] {
  const rows = readInteractivePresets(storage);
  if (rows.length >= 24) throw Error('Your 24 saved scenes are full. Export a scene before removing it.');
  const next = [{ id: crypto.randomUUID(), updated: Date.now(), scene: validateScene(scene) }, ...rows];
  storage.setItem(BANK, JSON.stringify(next));
  return next;
}
export function removeInteractivePreset(storage: SceneStorage, id: string): SavedInteractiveScene[] {
  const rows = readInteractivePresets(storage).filter((s) => s.id !== id);
  storage.setItem(BANK, JSON.stringify(rows));
  return rows;
}
export function restoreInteractivePreset(storage: SceneStorage, saved: SavedInteractiveScene): SavedInteractiveScene[] {
  const rows = readInteractivePresets(storage);
  if (rows.some((s) => s.id === saved.id)) return rows;
  if (rows.length >= 24) throw Error('Remove another saved scene to restore this one.');
  const next = [saved, ...rows];
  storage.setItem(BANK, JSON.stringify(next));
  return next;
}
