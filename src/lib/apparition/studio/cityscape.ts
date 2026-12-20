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
  floor: Settings; water: Settings; mass: Settings; glass: Settings; frame: Settings; crown: Settings; landmark: Settings;
  windowChase: Settings; frameChase: Settings;
  sky: Settings; haze: number; moon: Settings; rim: RGB; camera: Settings;
}

export const NOCTURNE: CityWorld = {
  id: 'nocturne-borough', label: 'Nocturne Borough',
  description: 'A whole city of phase towers runs to the horizon and fades into the haze. Districts morph between slabs, twisting cores, ziggurats, clustered cells and spires in rolling waves; outline frames assemble and dissolve; blocks perch on the roofs. Lit floors stream through the windows and every beat pulses up from the street.',
  city: { size: 'city', sprawl: 'endless', world: 'ground', coreWidth: 1, coreDepth: 1, sprawlWidth: 1, sprawlDepth: 1, downtowns: 4, floor: 1, bay: 1, gap: 1.2, ripple: .4, waterGlow: .35, water: [40, 70, 120], boroughs: .6, rivers: .5, layout: 'grid', shapes: 'mixed', pitch: .56, height: 3.6, downtown: .7, slabs: .6, twisters: .35, ziggurats: .3, clusters: .45, spires: .25,
    twist: .35, slide: .4, rebuild: .35, wave: .5, frameShare: .6, crowns: .3, bridges: .2, landmarks: .5, lit: .22, flicker: .3, farLights: .5, frameGlow: .5,
    warm: [255, 178, 104], cool: [96, 168, 255], accent: [120, 255, 230], coolShare: .25, seed: 7, speed: .5, drive: .85 },
  // Only the water is glossy enough to trace screen-space reflections, which keeps them cheap.
  floor: { albedo: [9, 10, 14], metallic: .1, roughness: .7, clearcoat: 0, glow: 0 },
  water: { albedo: [40, 70, 120], metallic: 1, roughness: .04, clearcoat: 0, glow: 1 },
  mass: { albedo: [17, 19, 27], metallic: .28, roughness: .5, clearcoat: .08, glow: 1.5 },
  glass: { albedo: [16, 18, 26], metallic: .25, roughness: .5, clearcoat: 0, glow: 3.6 },
  frame: { albedo: [200, 210, 225], metallic: .9, roughness: .2, clearcoat: .4, glow: 2.4 },
  crown: { albedo: [120, 118, 116], metallic: .2, roughness: .5, clearcoat: .05, glow: .6 },
  landmark: { albedo: [20, 24, 34], metallic: .28, roughness: .45, clearcoat: .05, glow: 2.5 },
  windowChase: { route: 'lanes', per: 1, rate: 4, heads: 3, trail: 7, branch: .15, burst: .45, gain: 1.1, source: 'floor', wave: .55, reach: 3.2, falloff: .5,
    sparkle: .12, glass: 0, unlit: 1, own: .3, colorA: [120, 255, 230], colorB: [255, 120, 200] },
  frameChase: { route: 'scatter', per: 12, rate: 2, heads: 4, trail: 5, branch: .3, burst: .5, gain: .9, source: 'centre', wave: .4, reach: 12, falloff: .08,
    sparkle: .2, glass: 0, unlit: 1, own: .5, colorA: [120, 255, 230], colorB: [170, 150, 255] },
  // Mirror reflections cost about 5 ms on this many towers: off live, raise them for renders.
  sky: { kind: 'studio', strips: 0, vignette: .3, background: 'color', backgroundColor: [8, 10, 20], ssr: .9, caustics: 'off',
    fogReach: 200, fogScale: 8, fogGlow: .02, fogColor: [60, 70, 110], fogLift: .12 },
  haze: .1,
  moon: { x: 3.5, y: 6.5, z: -6, intensity: 150, angle: .9, softness: 3, color: [170, 190, 255] },
  rim: [120, 150, 255],
  camera: { distance: 11, height: 4, targetY: -.4, orbit: .3, lens: 26, fStop: 9, bloom: .14, orbitSpeed: .02, dolly: 1.2, dollyPeriod: 60, drift: .1 },
};

const PASSES = [['water', 'water', 'water'], ['sprawl', 'sprawl', 'mass'], ['towers', 'mass', 'mass'], ['windows', 'windows', 'glass'], ['frames', 'frames', 'frame'], ['crowns', 'crowns', 'crown'], ['landmarks', 'landmarks', 'landmark']] as const;
const CITY_NODES = PASSES.map(([id]) => id);
const LAYOUT_MENU = 'grid=Grid|radial=Radial|river=River cut|islands=Islands|terraces=Terraces|canyon=Canyon';
const SHAPE_MENU = 'mixed=Mixed per district|hexagon=Hexagons|triangle=Triangles|square=Squares|round=Rounds|pentagon=Pentagons|octagon=Octagons';
const PALETTE_MENU = 'own=Own colours|nocturne=Nocturne|neon=Night neon|dusk=Dusk|mono=Monochrome|ice=Ice|ember=Ember';
const ROUTE_MENU = 'spiral=In order|lanes=Three lanes|star=Star hops|scatter=Scatter';
const SOURCE_MENU = 'centre=Center|floor=From below|chain=Along the route';

type Control =
  | { kind: 'num'; name: string; group: string; to: string[]; min: number; max: number; value: (w: CityWorld) => number }
  | { kind: 'menu'; name: string; group: string; to: string[]; options: string; value: (w: CityWorld) => string }
  | { kind: 'toggle'; name: string; group: string; to: string[]; value: (w: CityWorld) => boolean }
  | { kind: 'color'; name: string; group: string; to: string[]; value: (w: CityWorld) => RGB };
const city = (key: string) => CITY_NODES.map(id => `${id}.${key}`);
const num = (name: string, group: string, to: string[], min: number, max: number, value: (w: CityWorld) => number): Control => ({ kind: 'num', name, group, to, min, max, value });
const c = (key: string) => (w: CityWorld) => Number(w.city[key]);

/** Every setting a city can take, on its layer: City, World, Buildings, Motion, Windows, Look, Camera. */
const CONTROLS: Control[] = [
  num('City width', 'City', city('coreWidth'), 0, 1, c('coreWidth')),
  num('City depth', 'City', city('coreDepth'), 0, 1, c('coreDepth')),
  num('Sprawl width', 'City', city('sprawlWidth'), 0, 1, c('sprawlWidth')),
  num('Sprawl depth', 'City', city('sprawlDepth'), 0, 1, c('sprawlDepth')),
  num('Lot size', 'City', city('pitch'), .3, 1.2, c('pitch')),
  num('Skyline height', 'City', city('height'), .3, 8, c('height')),
  num('Downtown', 'City', city('downtown'), 0, 1, c('downtown')),
  num('Outer downtowns', 'City', city('downtowns'), 0, 4, c('downtowns')),
  num('Outer downtown height', 'City', city('boroughs'), 0, 1, c('boroughs')),
  { kind: 'menu', name: 'World', group: 'World', to: city('worldPick'), options: 'ground=On the ground|space=Up and down in space', value: w => String(w.city.world) },
  num('Space between', 'World', city('gap'), 0, 6, c('gap')),
  { kind: 'toggle', name: 'Floor', group: 'World', to: city('floor'), value: w => Number(w.city.floor) > .5 },
  { kind: 'color', name: 'Floor colour', group: 'World', to: city('floorTint'), value: w => (w.city.floorTint ?? w.floor.albedo) as RGB },
  { kind: 'toggle', name: 'Bay in front', group: 'World', to: city('bay'), value: w => Number(w.city.bay) > .5 },
  { kind: 'color', name: 'Water colour', group: 'World', to: [...city('water'), 'waterFinish.albedo'], value: w => w.city.water as RGB },
  num('Water glow', 'World', city('waterGlow'), 0, 2, c('waterGlow')),
  num('Water ripple', 'World', city('ripple'), 0, 1, c('ripple')),
  num('Reflection strength', 'World', ['sky.ssr'], 0, 1, w => Number(w.sky.ssr ?? 0)),
  num('Rivers', 'World', city('rivers'), 0, 1, c('rivers')),
  { kind: 'menu', name: 'Layout', group: 'World', to: city('layoutPick'), options: LAYOUT_MENU, value: w => String(w.city.layout) },
  num('Slabs', 'Buildings', city('slabs'), 0, 1, c('slabs')),
  num('Twisting cores', 'Buildings', city('twisters'), 0, 1, c('twisters')),
  num('Ziggurats', 'Buildings', city('ziggurats'), 0, 1, c('ziggurats')),
  num('Clustered cells', 'Buildings', city('clusters'), 0, 1, c('clusters')),
  num('Spires', 'Buildings', city('spires'), 0, 1, c('spires')),
  num('Outline frames', 'Buildings', city('frameShare'), 0, 1, c('frameShare')),
  num('Rooftop blocks', 'Buildings', city('crowns'), 0, 1, c('crowns')),
  num('Bridges', 'Buildings', city('bridges'), 0, 1, c('bridges')),
  num('Landmarks', 'Buildings', city('landmarks'), 0, 1, c('landmarks')),
  { kind: 'menu', name: 'Landmark shapes', group: 'Buildings', to: city('shapePick'), options: SHAPE_MENU, value: w => String(w.city.shapes) },
  num('Speed', 'Motion', city('speed'), -2, 2, c('speed')),
  num('Rebuild rate', 'Motion', city('rebuild'), 0, 1, c('rebuild')),
  num('Morph wave', 'Motion', city('wave'), 0, 1, c('wave')),
  num('Twist', 'Motion', city('twist'), 0, 1, c('twist')),
  num('Sliding tiers', 'Motion', city('slide'), 0, 1, c('slide')),
  num('Audio response', 'Motion', city('drive'), 0, 2, c('drive')),
  num('Windows lit', 'Windows', city('lit'), 0, 1, c('lit')),
  { kind: 'color', name: 'Window warm', group: 'Windows', to: city('warm'), value: w => w.city.warm as RGB },
  { kind: 'color', name: 'Window cool', group: 'Windows', to: city('cool'), value: w => w.city.cool as RGB },
  num('Cool windows', 'Windows', city('coolShare'), 0, 1, c('coolShare')),
  num('Flicker', 'Windows', city('flicker'), 0, 1, c('flicker')),
  { kind: 'menu', name: 'Chase style', group: 'Windows', to: ['windowsChase.routePick'], options: ROUTE_MENU, value: w => String(w.windowChase.route) },
  num('Steps per beat', 'Windows', ['windowsChase.rate'], .25, 8, w => Number(w.windowChase.rate)),
  num('Chase wave', 'Windows', ['windowsChase.wave'], 0, 2, w => Number(w.windowChase.wave)),
  { kind: 'menu', name: 'Wave source', group: 'Windows', to: ['windowsChase.sourcePick'], options: SOURCE_MENU, value: w => String(w.windowChase.source) },
  { kind: 'menu', name: 'Palette', group: 'Look', to: city('palette'), options: PALETTE_MENU, value: () => 'own' },
  { kind: 'color', name: 'Accent', group: 'Look', to: city('accent'), value: w => w.city.accent as RGB },
  num('Distant lights', 'Look', city('farLights'), 0, 1, c('farLights')),
  num('Frame glow', 'Look', city('frameGlow'), 0, 2, c('frameGlow')),
  num('Haze reach', 'Look', ['sky.fogReach'], 20, 200, w => Number(w.sky.fogReach)),
  num('Haze thickness', 'Look', ['sky.fogScale'], 0, 30, w => Number(w.sky.fogScale)),
  num('Camera height', 'Camera', ['cam.height'], -2, 4, w => Number(w.camera.height)),
  num('Camera distance', 'Camera', ['cam.distance'], .5, 12, w => Number(w.camera.distance)),
  num('Look at height', 'Camera', ['cam.targetY'], -3, 3, w => Number(w.camera.targetY)),
  num('Camera speed', 'Camera', ['cam.orbitSpeed'], -.3, .3, w => Number(w.camera.orbitSpeed ?? 0)),
  num('Dolly', 'Camera', ['cam.dolly'], 0, 3, w => Number(w.camera.dolly ?? 0)),
  num('Drift', 'Camera', ['cam.drift'], 0, 1, w => Number(w.camera.drift ?? 0)),
];
export const CITY_CONTROL_COUNT = CONTROLS.length;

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
  CONTROLS.forEach((ctl, i) => {
    const id = `ctl${i}`;
    if (ctl.kind === 'num') specs.push([id, 'expose', { name: ctl.name, group: ctl.group, min: ctl.min, max: ctl.max, default: Math.min(ctl.max, Math.max(ctl.min, ctl.value(w))) }]);
    else if (ctl.kind === 'menu') specs.push([id, 'menuControl', { name: ctl.name, group: ctl.group, options: ctl.options, default: ctl.value(w) }]);
    else if (ctl.kind === 'toggle') specs.push([id, 'toggleControl', { name: ctl.name, group: ctl.group, default: ctl.value(w) }]);
    else specs.push([id, 'colorControl', { name: ctl.name, group: ctl.group, default: ctl.value(w) }]);
    for (const to of ctl.to) links.push([id, to]);
  });
  const graph = build(w.id, w.label, specs, links, w.description);
  // The panel is the groups above: no automatic surface controls on top.
  const hide = { mode: 'hide' as const };
  for (const [id] of PASSES) graph.nodes.find(n => n.id === id + 'Finish')!.layerControls = { albedo: hide, roughness: hide, metallic: hide, glow: hide, iridescence: hide };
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

interface Palette { name: string; water: RGB; warm: RGB; cool: RGB; accent: RGB; sky: RGB; fog: RGB; fogGlow: number; mass: RGB; rim: RGB; moon: RGB; chase: [RGB, RGB] }
const PALETTES: Palette[] = [
  { name: 'Nocturne', water: [40, 70, 120], warm: [255, 178, 104], cool: [96, 168, 255], accent: [120, 255, 230], sky: [8, 10, 20], fog: [60, 70, 110], fogGlow: .02, mass: [17, 19, 27], rim: [120, 150, 255], moon: [170, 190, 255], chase: [[120, 255, 230], [255, 120, 200]] },
  { name: 'Night neon', water: [90, 40, 150], warm: [255, 80, 200], cool: [60, 230, 255], accent: [255, 60, 170], sky: [6, 5, 18], fog: [80, 40, 120], fogGlow: .03, mass: [16, 12, 26], rim: [255, 80, 210], moon: [120, 200, 255], chase: [[60, 240, 255], [255, 70, 190]] },
  { name: 'Dusk', water: [150, 80, 90], warm: [255, 170, 90], cool: [255, 120, 150], accent: [255, 205, 130], sky: [34, 18, 36], fog: [130, 80, 96], fogGlow: .03, mass: [30, 22, 30], rim: [255, 140, 110], moon: [255, 190, 150], chase: [[255, 220, 140], [255, 110, 160]] },
  { name: 'Monochrome', water: [70, 72, 78], warm: [236, 236, 236], cool: [176, 186, 198], accent: [255, 255, 255], sky: [10, 10, 11], fog: [92, 92, 98], fogGlow: .025, mass: [26, 26, 28], rim: [220, 225, 235], moon: [230, 232, 240], chase: [[255, 255, 255], [190, 200, 215]] },
  { name: 'Ice', water: [60, 140, 190], warm: [205, 240, 255], cool: [120, 200, 255], accent: [160, 255, 255], sky: [8, 16, 26], fog: [110, 160, 205], fogGlow: .05, mass: [28, 38, 52], rim: [150, 220, 255], moon: [200, 235, 255], chase: [[180, 255, 255], [120, 170, 255]] },
  { name: 'Ember', water: [140, 50, 30], warm: [255, 120, 40], cool: [255, 60, 34], accent: [255, 170, 60], sky: [16, 6, 4], fog: [80, 30, 18], fogGlow: .018, mass: [26, 16, 14], rim: [255, 110, 60], moon: [255, 205, 175], chase: [[255, 200, 90], [255, 70, 40]] },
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
      gap: r.range(.4, 4, 1.4), boroughs: r.range(.2, 1, .6), rivers: r.range(0, 1, .5), layout,
      ripple: r.range(.1, .9, .4), waterGlow: r.range(.05, 1.2, .35), water: p.water,
      coreWidth: 1, coreDepth: 1, sprawlWidth: r.range(.5, 1, .9), sprawlDepth: r.range(.5, 1, 1), downtowns: r.int(0, 4, 3), floor: 1, bay: r.chance(.7) ? 1 : 0, shapes: r.pick(['mixed', 'mixed', 'hexagon', 'triangle', 'square', 'round', 'pentagon', 'octagon']),
      pitch: r.range(.45, .75, .56), height: r.range(2, 7, 3.8), downtown: r.range(.2, 1, .7),
      slabs: mix[0], twisters: mix[1], ziggurats: mix[2], clusters: mix[3], spires: mix[4],
      twist: r.range(0, 1, .4), slide: r.range(0, 1, .45), rebuild: r.range(.1, .9, .4), wave: r.range(.2, 1, .6),
      frameShare: r.range(.1, 1, .6), crowns: r.range(0, .7, .3), bridges: r.range(0, .5, .2), landmarks: r.range(.1, 1, .5),
      lit: r.range(.1, .42, .22), flicker: r.range(0, .7, .3), farLights: r.range(.2, 1, .5), frameGlow: r.range(.2, 1.2, .5),
      warm: p.warm, cool: p.cool, accent: p.accent, coolShare: r.range(0, .7, .3), seed: r.int(0, 999), speed: r.range(.25, 1, .5), drive: r.range(.5, 1.4, .85),
    },
    floor: { albedo: [9, 10, 14], metallic: .1, roughness: .7, clearcoat: 0, glow: 0 },
    water: { albedo: p.water, metallic: 1, roughness: r.range(.02, .1, .04), clearcoat: 0, glow: 1 },
    mass: { albedo: p.mass, metallic: .28, roughness: r.range(.46, .6, .5), clearcoat: .08, glow: 1.5 },
    glass: { albedo: [16, 18, 26], metallic: .25, roughness: .5, clearcoat: 0, glow: r.range(2.8, 4.4, 3.6) },
    frame: { albedo: [200, 210, 225], metallic: .9, roughness: .2, clearcoat: .4, glow: r.range(1.6, 3.2, 2.4) },
    crown: { albedo: r.pick<RGB>([[120, 118, 116], [30, 32, 40], [150, 140, 130]]), metallic: r.range(.05, .28, .2), roughness: .5, clearcoat: .05, glow: .6 },
    landmark: { albedo: [20, 24, 34], metallic: .28, roughness: .45, clearcoat: .05, glow: r.range(2, 3.2, 2.5) },
    windowChase: { route: r.pick(['lanes', 'scatter', 'spiral', 'star']), per: 1, rate: r.pick([2, 4, 4, 8]), heads: r.int(1, 4, 3), trail: r.range(2, 10, 6),
      branch: r.range(0, .4, .15), burst: r.range(0, .8, .4), gain: 1.1, source: r.pick(['floor', 'floor', 'centre', 'chain']), wave: r.range(.3, .8, .55),
      reach: r.range(2, 4.5, 3.2), falloff: .5, sparkle: r.range(0, .3, .12), glass: 0, unlit: 1, own: r.range(.1, .7, .3), colorA: p.chase[0], colorB: p.chase[1] },
    frameChase: { route: r.pick(['scatter', 'star', 'lanes']), per: 12, rate: r.pick([1, 2, 4]), heads: r.int(2, 4, 4), trail: r.range(2, 8, 5), branch: r.range(0, .5, .3),
      burst: r.range(.2, .8, .5), gain: .9, source: r.pick(['centre', 'chain']), wave: r.range(.2, .6, .4), reach: 12, falloff: .08, sparkle: .2, glass: 0, unlit: 1, own: .5,
      colorA: p.accent, colorB: p.chase[1] },
    sky: { kind: 'studio', strips: 0, vignette: .3, background: 'color', backgroundColor: p.sky, ssr: r.range(.6, 1, .9), caustics: 'off',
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
