/**
 * Nocturne Borough: a whole night city of phase towers that never sits
 * still, run to the horizon and lost in haze. Five passes of one Phase City
 * (towers, windows, outline frames, rooftop blocks and bridges, landmark
 * prisms) share one plan; Glow Chases stream light through the windows and
 * the frames, and every beat pulses up from the street.
 */
import type { GraphTemplate, buildGraph } from './templates';
import type { ParamValue } from './graph';

type Settings = Record<string, ParamValue>;
type RGB = [number, number, number];

/** Everything one city world needs: the plan, its surfaces, its light and its camera. */
export interface CityWorld {
  id: string; label: string; description: string;
  city: Settings;
  mass: Settings; glass: Settings; frame: Settings; crown: Settings; landmark: Settings;
  windowChase: Settings; frameChase: Settings;
  sky: Settings; haze: number; moon: Settings; rim: RGB; camera: Settings;
}

export const NOCTURNE: CityWorld = {
  id: 'nocturne-borough', label: 'Nocturne Borough',
  description: 'A whole city of phase towers runs to the horizon and fades into the haze. Districts morph between slabs, twisting cores, ziggurats, clustered cells and spires in rolling waves; outline frames assemble and dissolve; blocks perch on the roofs. Lit floors stream through the windows and every beat pulses up from the street.',
  city: { size: 'city', sprawl: 'endless', world: 'ground', gap: 1.2, boroughs: .6, rivers: .5, layout: 'grid', shapes: 'mixed', pitch: .56, height: 3.6, downtown: .7, slabs: .6, twisters: .35, ziggurats: .3, clusters: .45, spires: .25,
    twist: .35, slide: .4, rebuild: .35, wave: .5, frameShare: .6, crowns: .3, bridges: .2, landmarks: .5, lit: .22, flicker: .3, farLights: .5, frameGlow: .5,
    warm: [255, 178, 104], cool: [96, 168, 255], accent: [120, 255, 230], coolShare: .25, seed: 7, speed: .5, drive: .85 },
  mass: { albedo: [17, 19, 27], metallic: .45, roughness: .3, clearcoat: .6, glow: 1.5 },
  glass: { albedo: [16, 18, 26], metallic: .7, roughness: .06, clearcoat: 1, glow: 3.6 },
  frame: { albedo: [200, 210, 225], metallic: .9, roughness: .2, clearcoat: .4, glow: 2.4 },
  crown: { albedo: [120, 118, 116], metallic: .2, roughness: .3, clearcoat: .7, glow: .6 },
  landmark: { albedo: [20, 24, 34], metallic: .6, roughness: .12, clearcoat: 1, glow: 2.5 },
  windowChase: { route: 'lanes', per: 1, rate: 4, heads: 3, trail: 7, branch: .15, burst: .45, gain: 1.1, source: 'floor', wave: .55, reach: 3.2, falloff: .5,
    sparkle: .12, glass: 0, unlit: 1, own: .3, colorA: [120, 255, 230], colorB: [255, 120, 200] },
  frameChase: { route: 'scatter', per: 12, rate: 2, heads: 4, trail: 5, branch: .3, burst: .5, gain: .9, source: 'centre', wave: .4, reach: 12, falloff: .08,
    sparkle: .2, glass: 0, unlit: 1, own: .5, colorA: [120, 255, 230], colorB: [170, 150, 255] },
  // Mirror reflections cost about 5 ms on this many towers: off live, raise them for renders.
  sky: { kind: 'studio', strips: 0, vignette: .3, background: 'color', backgroundColor: [8, 10, 20], ssr: 0, caustics: 'off',
    fogReach: 200, fogScale: 8, fogGlow: .02, fogColor: [60, 70, 110], fogLift: .12 },
  haze: .1,
  moon: { x: 3.5, y: 6.5, z: -6, intensity: 150, angle: .9, softness: 3, color: [170, 190, 255] },
  rim: [120, 150, 255],
  camera: { distance: 11, height: 4, targetY: -.4, orbit: .3, lens: 26, fStop: 9, bloom: .14, orbitSpeed: .02, dolly: 1.2, dollyPeriod: 60, drift: .1 },
};

const PASSES = [['sprawl', 'sprawl', 'mass'], ['towers', 'mass', 'mass'], ['windows', 'windows', 'glass'], ['frames', 'frames', 'frame'], ['crowns', 'crowns', 'crown'], ['landmarks', 'landmarks', 'landmark']] as const;

/** Settings every pass shares, published once as layer controls. */
const SHARED: [string, string, string, number, number][] = [
  ['height', 'Skyline height', 'Shape', .3, 8], ['downtown', 'Downtown', 'Shape', 0, 1], ['twist', 'Twist', 'Shape', 0, 1],
  ['slide', 'Sliding tiers', 'Shape', 0, 1], ['rebuild', 'Rebuild rate', 'Shape', 0, 1], ['wave', 'Morph wave', 'Shape', 0, 1],
  ['speed', 'Speed', 'Motion', -2, 2], ['drive', 'Audio response', 'Motion', 0, 2],
];

export function cityGraph(build: typeof buildGraph, w: CityWorld) {
  const specs: Parameters<typeof build>[2] = [];
  const links: Parameters<typeof build>[3] = [];
  for (const [id, part, finish] of PASSES) {
    specs.push([id, 'phaseCity', { ...w.city, part }], [id + 'Finish', 'pbrMetal', w[finish]], [id + 'Dress', 'dressForm']);
    links.push([id + 'Finish', id + 'Dress.material'], [id + 'Dress', 'out.forms']);
    const chase = part === 'windows' ? w.windowChase : part === 'frames' ? w.frameChase : null;
    if (chase) {
      specs.push([id + 'Chase', 'glowChase', chase]);
      links.push([id, id + 'Chase.in'], [id + 'Chase', id + 'Dress.in']);
    } else links.push([id, id + 'Dress.in']);
  }
  specs.push(
    ['moon', 'spotlight', w.moon], ['rim', 'rimLight', { color: w.rim, intensity: 260 }],
    ['haze', 'smoke', { haze: w.haze }],
    ['cam', 'camera', { focus: Math.min(12, Math.hypot(Number(w.camera.distance), Number(w.camera.height))), ...w.camera }],
    ['sky', 'environment', w.sky], ['out', 'output'],
  );
  links.push(['moon', 'out.lights'], ['rim', 'out.lights'], ['haze', 'out.smoke'], ['cam', 'out.camera'], ['sky', 'out.environment']);
  for (const [key, name, group, min, max] of SHARED) {
    specs.push([key, 'expose', { name, group, min, max, default: Number(w.city[key]) }]);
    for (const [id] of PASSES) links.push([key, `${id}.${key}`]);
  }
  const graph = build(w.id, w.label, specs, links, w.description);
  graph.nodes.find(n => n.id === 'windows')!.layerControls = { lit: { mode: 'pin' }, warm: { mode: 'pin' }, cool: { mode: 'pin' } };
  graph.nodes.find(n => n.id === 'windowsChase')!.layerControls = { rate: { mode: 'pin' } };
  return graph;
}

/** Keep every pass of a city on one plan: copy the towers' settings to the other passes (after a Random nudge). */
export function syncCityPasses(g: { nodes: Array<{ type: string; values: Record<string, ParamValue> }> }) {
  const passes = g.nodes.filter(n => n.type === 'phaseCity');
  const lead = passes.find(n => n.values.part === 'mass') ?? passes[0];
  if (!lead) return;
  for (const n of passes) if (n !== lead) for (const [k, v] of Object.entries(lead.values)) if (k !== 'part') n.values[k] = Array.isArray(v) ? [...v] as ParamValue : v;
}

export function cityscapes(build: typeof buildGraph): GraphTemplate[] {
  return [{ id: NOCTURNE.id, label: NOCTURNE.label, description: NOCTURNE.description, make: () => cityGraph(build, NOCTURNE) }];
}

/** What a Random draw needs (recipes.ts passes its seeded picker). */
export interface Roll {
  range(lo: number, hi: number, mid?: number): number;
  int(lo: number, hi: number, mid?: number): number;
  pick<T>(list: readonly T[]): T;
  chance(p: number): boolean;
}

interface Palette { name: string; warm: RGB; cool: RGB; accent: RGB; sky: RGB; fog: RGB; fogGlow: number; mass: RGB; rim: RGB; moon: RGB; chase: [RGB, RGB] }
const PALETTES: Palette[] = [
  { name: 'Nocturne', warm: [255, 178, 104], cool: [96, 168, 255], accent: [120, 255, 230], sky: [8, 10, 20], fog: [60, 70, 110], fogGlow: .02, mass: [17, 19, 27], rim: [120, 150, 255], moon: [170, 190, 255], chase: [[120, 255, 230], [255, 120, 200]] },
  { name: 'Night neon', warm: [255, 80, 200], cool: [60, 230, 255], accent: [255, 60, 170], sky: [6, 5, 18], fog: [80, 40, 120], fogGlow: .03, mass: [16, 12, 26], rim: [255, 80, 210], moon: [120, 200, 255], chase: [[60, 240, 255], [255, 70, 190]] },
  { name: 'Dusk', warm: [255, 170, 90], cool: [255, 120, 150], accent: [255, 205, 130], sky: [34, 18, 36], fog: [130, 80, 96], fogGlow: .03, mass: [30, 22, 30], rim: [255, 140, 110], moon: [255, 190, 150], chase: [[255, 220, 140], [255, 110, 160]] },
  { name: 'Monochrome', warm: [236, 236, 236], cool: [176, 186, 198], accent: [255, 255, 255], sky: [10, 10, 11], fog: [92, 92, 98], fogGlow: .025, mass: [26, 26, 28], rim: [220, 225, 235], moon: [230, 232, 240], chase: [[255, 255, 255], [190, 200, 215]] },
  { name: 'Ice', warm: [205, 240, 255], cool: [120, 200, 255], accent: [160, 255, 255], sky: [8, 16, 26], fog: [110, 160, 205], fogGlow: .05, mass: [28, 38, 52], rim: [150, 220, 255], moon: [200, 235, 255], chase: [[180, 255, 255], [120, 170, 255]] },
  { name: 'Ember', warm: [255, 120, 40], cool: [255, 60, 34], accent: [255, 170, 60], sky: [16, 6, 4], fog: [80, 30, 18], fogGlow: .018, mass: [26, 16, 14], rim: [255, 110, 60], moon: [255, 205, 175], chase: [[255, 200, 90], [255, 70, 40]] },
];
const ATMOSPHERES = [
  { name: 'Clear', haze: .06, fogScale: 5, fogReach: 200, mist: 0, fogLift: .08 },
  { name: 'Haze', haze: .1, fogScale: 8, fogReach: 200, mist: 0, fogLift: .12 },
  { name: 'Low fog', haze: .08, fogScale: 8, fogReach: 200, mist: .55, fogLift: .6 },
  { name: 'Deep fog', haze: .12, fogScale: 16, fogReach: 200, mist: .2, fogLift: .2 },
  { name: 'Rain shimmer', haze: .1, fogScale: 10, fogReach: 200, mist: .3, fogLift: .25 },
];
const CAMERAS = [
  { name: 'Flyover', camera: { distance: 10, height: 3.8, targetY: 0, lens: 26, orbitSpeed: .03, dolly: 2, dollyPeriod: 50, drift: .06 } },
  { name: 'Street drift', camera: { distance: 3.2, height: .3, targetY: 1.2, lens: 22, orbitSpeed: 0, dolly: 1.6, dollyPeriod: 30, drift: .2 } },
  { name: 'Orbit', camera: { distance: 7, height: 2.2, targetY: .8, lens: 30, orbitSpeed: .08, dolly: .4, dollyPeriod: 40, drift: .08 } },
  { name: 'High crane', camera: { distance: 11, height: 4, targetY: -.6, lens: 24, orbitSpeed: .015, dolly: .8, dollyPeriod: 70, drift: .05 } },
  { name: 'Avenue', camera: { distance: 8, height: 1.4, targetY: .9, lens: 28, orbitSpeed: 0, dolly: 2.4, dollyPeriod: 44, drift: .12 } },
];

/** A whole random city world: plan, archetype mix, palette, atmosphere, camera path and light rhythms. */
export function randomCity(r: Roll, seed: number): CityWorld {
  const p = r.pick(PALETTES);
  const air = r.pick(ATMOSPHERES);
  const path = r.pick(CAMERAS);
  const layout = r.pick(['grid', 'grid', 'radial', 'river', 'islands', 'terraces', 'canyon'] as const);
  const space = r.chance(.35);
  // One archetype leads each draw; the others mix in.
  const lead = r.int(0, 4);
  const mix = [0, 1, 2, 3, 4].map(i => i === lead ? r.range(.7, 1, .9) : r.range(0, .5, .2));
  const camera = Object.fromEntries(Object.entries(path.camera).map(([k, v]) => [k, typeof v === 'number' && k !== 'dollyPeriod' ? Number((v * r.range(.85, 1.15, 1)).toFixed(3)) : v]));
  const label = `${p.name} ${layout === 'grid' ? 'Borough' : { radial: 'Rings', river: 'Riverside', islands: 'Isles', terraces: 'Terraces', canyon: 'Canyon' }[layout]} ${seed % 1000}`;
  return {
    id: 'borough-draft', label,
    description: `Random city: ${p.name.toLowerCase()}, ${air.name.toLowerCase()}, ${layout} layout, ${path.name.toLowerCase()} camera.`,
    city: {
      size: r.pick(['district', 'city', 'city', 'megacity']), sprawl: r.pick(['boroughs', 'metropolis', 'metropolis', 'endless']), world: space ? 'space' : 'ground',
      gap: r.range(.4, 4, 1.4), boroughs: r.range(.2, 1, .6), rivers: r.range(0, 1, .5), layout, shapes: r.pick(['mixed', 'mixed', 'hexagon', 'triangle', 'square', 'round', 'pentagon', 'octagon']),
      pitch: r.range(.45, .75, .56), height: r.range(2, 7, 3.8), downtown: r.range(.2, 1, .7),
      slabs: mix[0], twisters: mix[1], ziggurats: mix[2], clusters: mix[3], spires: mix[4],
      twist: r.range(0, 1, .4), slide: r.range(0, 1, .45), rebuild: r.range(.1, .9, .4), wave: r.range(.2, 1, .6),
      frameShare: r.range(.1, 1, .6), crowns: r.range(0, .7, .3), bridges: r.range(0, .5, .2), landmarks: r.range(.1, 1, .5),
      lit: r.range(.1, .42, .22), flicker: r.range(0, .7, .3), farLights: r.range(.2, 1, .5), frameGlow: r.range(.2, 1.2, .5),
      warm: p.warm, cool: p.cool, accent: p.accent, coolShare: r.range(0, .7, .3), seed: r.int(0, 999), speed: r.range(.25, 1, .5), drive: r.range(.5, 1.4, .85),
    },
    mass: { albedo: p.mass, metallic: .45, roughness: r.range(.2, .45, .3), clearcoat: .6, glow: 1.5 },
    glass: { albedo: [16, 18, 26], metallic: .7, roughness: .06, clearcoat: 1, glow: r.range(2.8, 4.4, 3.6) },
    frame: { albedo: [200, 210, 225], metallic: .9, roughness: .2, clearcoat: .4, glow: r.range(1.6, 3.2, 2.4) },
    crown: { albedo: r.pick<RGB>([[120, 118, 116], [30, 32, 40], [150, 140, 130]]), metallic: r.range(.05, .8, .2), roughness: .3, clearcoat: .7, glow: .6 },
    landmark: { albedo: [20, 24, 34], metallic: .6, roughness: .12, clearcoat: 1, glow: r.range(2, 3.2, 2.5) },
    windowChase: { route: r.pick(['lanes', 'scatter', 'spiral', 'star']), per: 1, rate: r.pick([2, 4, 4, 8]), heads: r.int(1, 4, 3), trail: r.range(2, 10, 6),
      branch: r.range(0, .4, .15), burst: r.range(0, .8, .4), gain: 1.1, source: r.pick(['floor', 'floor', 'centre', 'chain']), wave: r.range(.3, .8, .55),
      reach: r.range(2, 4.5, 3.2), falloff: .5, sparkle: r.range(0, .3, .12), glass: 0, unlit: 1, own: r.range(.1, .7, .3), colorA: p.chase[0], colorB: p.chase[1] },
    frameChase: { route: r.pick(['scatter', 'star', 'lanes']), per: 12, rate: r.pick([1, 2, 4]), heads: r.int(2, 4, 4), trail: r.range(2, 8, 5), branch: r.range(0, .5, .3),
      burst: r.range(.2, .8, .5), gain: .9, source: r.pick(['centre', 'chain']), wave: r.range(.2, .6, .4), reach: 12, falloff: .08, sparkle: .2, glass: 0, unlit: 1, own: .5,
      colorA: p.accent, colorB: p.chase[1] },
    sky: { kind: 'studio', strips: 0, vignette: .3, background: 'color', backgroundColor: p.sky, ssr: air.name === 'Rain shimmer' ? .8 : 0, caustics: 'off',
      fogReach: air.fogReach, fogScale: air.fogScale, fogGlow: p.fogGlow, fogColor: p.fog, fogLift: air.fogLift, ...(air.mist ? { mist: air.mist } : {}) },
    haze: air.haze,
    moon: { x: r.range(-5, 5, 3.5), y: 6.5, z: -6, intensity: r.range(70, 180, 120) * (air.fogScale > 10 ? .5 : 1), angle: .9, softness: 3, color: p.moon },
    rim: p.rim,
    // Street-level paths stay on the central boulevard; the others may circle.
    camera: { ...camera, orbit: ['Street drift', 'Avenue'].includes(path.name) ? 0 : r.range(-.8, .8, .3), fStop: 8, bloom: r.range(.1, .2, .14),
      // In space the camera rides the gap between the upper and the lower city.
      ...(space ? { height: r.range(-.4, .4, 0), targetY: r.range(-.3, .3, 0) } : {}) },
  };
}
