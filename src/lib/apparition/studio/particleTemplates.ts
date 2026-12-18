/**
 * The seven hand-made particle looks as Studio graphs ("Start from"), and
 * the base Random draws particle systems from (creative.ts).
 */
import type { ApparitionGraph } from './graph';
import { buildGraph } from './templates';

type Spec = [string, string, Record<string, unknown>?];
type Link = [string, string];

const cam = (distance: number, orbit: number, height: number, targetY: number, lens: number, fStop: number, focus = distance, bloom = 0.06): Spec =>
  ['cam', 'camera', { distance, orbit, height, targetY, lens, fStop, focus, bloom }];
const spot = (id: string, x: number, y: number, z: number, color: [number, number, number], intensity: number, angle: number): Spec =>
  [id, 'spotlight', { x, y, z, color, intensity, angle, softness: 1.6 }];
const hub = (values: Record<string, unknown>): Spec => ['field', 'particleField', values];

/** Wires: every particle node into the hub's matching input, the hub, lights and camera into the Output. */
function wire(specs: Spec[]): Link[] {
  const into: Record<string, string> = {
    pointSet: 'emitter', ballEmitter: 'emitter', ringEmitter: 'emitter',
    pLife: 'forces', pDancer: 'forces', pFlow: 'forces', pSwirl: 'forces', pNuclei: 'forces', pAtoms: 'forces', pMorph: 'forces', pFlock: 'forces', pFluid: 'forces', pGravity: 'forces', pShock: 'forces', pWave: 'forces',
    pGrains: 'render', pSpheres: 'render', pMeshes: 'render', pWires: 'render', pConnectors: 'render', pPuffs: 'render', pCores: 'render', pShadows: 'render',
    pMirror: 'finish', pGlass: 'finish', pCoat: 'finish', pMatter: 'finish', pEmissive: 'finish', pPalette: 'finish', pQuality: 'quality',
  };
  const links: Link[] = [['field', 'out.field']];
  for (const [id, type] of specs) {
    if (into[type]) links.push([id, `field.${into[type]}`]);
    else if (type === 'spotlight' || type === 'rimLight') links.push([id, 'out.lights']);
    else if (type === 'camera') links.push([id, 'out.camera']);
    else if (type === 'stageSurface') links.push([id, 'out.surfaces']);
    else if (type === 'environment') links.push([id, 'out.environment']);
  }
  return links;
}

function look(id: string, label: string, specs: Spec[], description: string): ApparitionGraph {
  const all: Spec[] = [...specs, ['out', 'output']];
  return buildGraph(id, label, all as never, wire(all), description);
}

export const PARTICLE_LOOKS: Record<string, () => ApparitionGraph> = {
  pigment: () => look('particle-pigment', 'Pigment', [
    hub({ count: 2_000_000, centerY: 1.55, volume: 1.9, music: 0.6 }),
    ['shape', 'pointSet', { shape: 'knot', size: 1.02, centerY: 1.55, jitter: 0.05 }],
    ['flow', 'pFlow', { amount: 0.55, scale: 0.85, evolve: 0.1, detail: 0.4, follow: 2 }],
    ['hold', 'pMorph', { shape: 'none', seek: 0.35, damping: 0.3 }],
    ['grains', 'pGrains', { size: 0.0016, opacity: 0.55, depth: 0.045, surface: 0.85, phase: 0.35 }],
    ['shadows', 'pShadows', { density: 0.068, extinction: 7, occlusion: 1.2 }],
    ['matter', 'pMatter', { albedo: 1, sky: 0.1, rim: 0.5, grain: 0.25 }],
    ['dye', 'pPalette', { mode: 'marble', a: [249, 138, 71], b: [55, 65, 108], c: [239, 234, 222], bands: 7 }],
    spot('key', -3.6, 5.0, 2.2, [255, 239, 219], 1000, 0.42), spot('rim', 2.8, 3.0, -4.4, [160, 194, 255], 700, 0.4),
    cam(5.72, 0.637, 0.55, 1.55, 35, 5.6),
  ], 'Two million grains of marbled dye folded by a slow flow, shadowing themselves like matter.'),

  murmuration: () => look('particle-murmuration', 'Mercury Murmuration', [
    hub({ count: 160_000, centerY: 2.6, volume: 4.8 }),
    ['shape', 'pointSet', { shape: 'sheet', size: 4.2, centerY: 2.6, jitter: 0 }],
    ['flow', 'pFlow', { amount: 0.35, scale: 0.55, evolve: 0.1, detail: 0.35, follow: 0.5 }],
    ['flock', 'pFlock', { agents: 160_000, align: 1, cohesion: 0, separation: 0.6, maxSpeed: 2, cell: 0.06 }],
    ['hold', 'pMorph', { shape: 'none', seek: 1, damping: 0.5 }],
    ['beads', 'pSpheres', { share: 1, min: 0.007, max: 0.016, trace: 6, traceDistance: 5 }],
    ['mirror', 'pMirror', { roughness: 0.015, tint: [236, 238, 244] }],
    ['shadows', 'pShadows', { density: 0.03, extinction: 1.5 }],
    // Softbox strips for the mirrors to catch, on an otherwise black stage.
    ['sky', 'environment', { kind: 'studio', strips: 4, ssr: 0.9, taa: true, caustics: 'off', streak: 0.02 }],
    spot('key', -1.5, 8, 3.5, [255, 243, 227], 3800, 0.32), spot('rim', -2, 3.5, -6, [176, 206, 255], 3200, 0.45),
    cam(6.4, 0.62, -0.9, 2.6, 30, 4, 6.4, 0.09),
  ], 'A vast flock of mirror beads folding over itself, reflecting each other in traced rays.'),

  glass: () => look('particle-glass-vortex', 'Glass Vortex', [
    hub({ count: 3200, centerY: 1.7, volume: 2.2 }),
    ['ring', 'ringEmitter', { radius: 0.25, centerY: 0.15, speed: 0.4, lifeMin: 5, lifeMax: 8 }],
    ['swirl', 'pSwirl', { strength: 0.9, pull: -0.08, centerY: 0 }],
    ['flow', 'pFlow', { amount: 0.12, scale: 0.9, evolve: 0.12, detail: 0.3, follow: 1 }],
    ['lift', 'pGravity', { gravity: -0.32, floor: 0.05, bounce: 0, drag: 0.05 }],
    ['cubes', 'pMeshes', { share: 1, shape: 'cube', min: 0.05, max: 0.13, spin: 1.1 }],
    ['glass', 'pGlass', { ior: 1.5, roughness: 0.02, tint: [220, 236, 242] }],
    ['shadows', 'pShadows', { glass: 0.6, density: 0, extinction: 0 }],
    ['q', 'pQuality', { volume: 32 }],
    ['floor', 'stageSurface', { albedo: [24, 24, 25], metallic: 0, roughness: 0.07, clearcoat: 1, scaleX: 10, scaleZ: 10 }],
    spot('key', 0.3, 7.5, 0.4, [255, 249, 240], 3400, 0.3), spot('rim', -2.5, 2.8, -5, [170, 203, 255], 2400, 0.4),
    spot('kick', 5, 1.8, 1, [255, 219, 179], 900, 0.35),
    cam(7.44, 0.536, -0.45, 1.55, 35, 4),
  ], 'Glass cubes rising in a vortex on black under one hard spot, their shadows letting light through.'),

  atoms: () => look('particle-atoms', 'Atoms', [
    hub({ count: 260_000, centerY: 1.75, volume: 5.5, music: 0.5 }),
    ['seed', 'pointSet', { shape: 'ball', size: 2, centerY: 1.7 }],
    ['atoms', 'pAtoms', { count: 3, layout: 'recede', shells: 3, shell: 1.6, nucleus: 0.17, cloud: 0.35, thickness: 0.05, orbit: 0.35, centerY: 1.75 }],
    ['flow', 'pFlow', { amount: 0.04, scale: 2, evolve: 0.2, detail: 0, follow: 0.5 }],
    ['nuclei', 'pSpheres', { share: 0.003, min: 0.024, max: 0.034, trace: 6, traceDistance: 0 }],
    ['coat', 'pCoat', { metal: 1, roughness: 0.16, coat: 1, glow: 0.25 }],
    ['grains', 'pGrains', { size: 0.0016, opacity: 0.35, depth: 0.03, surface: 0.25, phase: 0.25 }],
    ['web', 'pConnectors', { share: 0.154, radius: 0.14, links: 2, width: 1, glow: 2.4, node: 0.0016 }],
    ['sparks', 'pEmissive', { share: 0.01, gain: 10, glow: 1 }],
    ['matter', 'pMatter', { albedo: 0.9, sky: 0.25, rim: 0.4, grain: 0.35 }],
    ['hue', 'pPalette', { mode: 'atoms', a: [233, 196, 150], b: [120, 140, 170], c: [238, 226, 205] }],
    ['shadows', 'pShadows', { density: 0.06, extinction: 4 }],
    spot('key', -2.5, 6, 4, [255, 236, 214], 1100, 0.5), spot('rim', 2.5, 3, -6, [170, 196, 255], 900, 0.5),
    cam(4.56, 0.266, 0.3, 1.75, 50, 1.8, 2.95, 0.07),
  ], 'A hero atom at the lens and two receding: glossy nuclei, ring electrons, orbital clouds and a fine web.'),

  constellation: () => look('particle-constellation', 'Constellation', [
    hub({ count: 40_000, centerY: 1.8, volume: 2.4 }),
    ['shape', 'pointSet', { shape: 'knotSkin', size: 1.86, centerY: 1.8, jitter: 0 }],
    ['hold', 'pMorph', { shape: 'none', seek: 6, damping: 2.5, turn: 0.08 }],
    ['flow', 'pFlow', { amount: 0.04, scale: 0.9, evolve: 0.1, detail: 0, follow: 1 }],
    ['solids', 'pWires', { share: 0.0065, shape: 'octahedron', min: 0.03, max: 0.07, width: 1.3, glow: 2.6 }],
    ['web', 'pConnectors', { share: 0.225, radius: 0.12, links: 2, width: 1.1, glow: 3.2, node: 0.0045 }],
    ['grains', 'pGrains', { size: 0.0018, opacity: 0.6, depth: 0.05, surface: 0 }],
    ['ice', 'pPalette', { mode: 'gradient', a: [222, 232, 255], b: [222, 232, 255], c: [222, 232, 255] }],
    ['sparks', 'pEmissive', { share: 0.004, gain: 6, glow: 0 }],
    ['matter', 'pMatter', { albedo: 0.6, sky: 0, rim: 0, grain: 0.3 }],
    ['shadows', 'pShadows', { density: 0, extinction: 0 }],
    ['q', 'pQuality', { volume: 32 }],
    spot('key', 0, 6, 2, [204, 217, 255], 120, 0.6),
    cam(5.68, 0.495, 0.9, 1.8, 40, 2, 4.6, 0.09),
  ], 'A slowly turning knot-shaped lattice: nodes, nearest-neighbour lines and small solids in shallow focus.'),

  innerLight: () => look('particle-inner-light', 'Inner Light', [
    hub({ count: 1_800_000, centerY: 1.9, volume: 1.7, music: 0.7 }),
    ['shape', 'pointSet', { shape: 'cloud', size: 1.5, centerY: 1.9, jitter: 0 }],
    ['flow', 'pFlow', { amount: 0.45, scale: 1.6, evolve: 0.08, detail: 0.6, follow: 1.5 }],
    ['hold', 'pMorph', { shape: 'none', seek: 0.6, damping: 0.7, breath: 0.1 }],
    ['grains', 'pGrains', { size: 0.0016, opacity: 0.5, depth: 0.035, surface: 0.55, phase: 0.15 }],
    ['shadows', 'pShadows', { density: 0.012, extinction: 14 }],
    ['cores', 'pCores', { count: 3, intensity: 5, color: [255, 206, 147], size: 0.12, layout: 'cluster', spread: 0.6, centerY: 1.9 }],
    ['matter', 'pMatter', { albedo: 0.85, sky: 0, rim: 0.25, grain: 0.3 }],
    ['ash', 'pPalette', { mode: 'gradient', a: [229, 227, 225], b: [229, 227, 225], c: [229, 227, 225] }],
    ['q', 'pQuality', { volume: 112 }],
    spot('rim', 1.5, 3.5, -5, [160, 189, 255], 50, 0.45),
    cam(4.64, 0.13, -0.2, 1.9, 40, 5.6, 4.64, 0.1),
  ], 'A dense cloud lit only from inside by glowing cores: their light scatters out between the grains.'),

  dancer: () => look('particle-dancer', 'Dancer', [
    hub({ count: 600_000, centerY: 1.0, volume: 1.6, music: 0.85 }),
    ['body', 'pDancer', { dancer: 'aist-house', height: 1.8, thickness: 1, hold: 12 }],
    ['flow', 'pFlow', { amount: 0.16, scale: 2.4, evolve: 0.3, detail: 0.5, follow: 0.9 }],
    ['grains', 'pGrains', { size: 0.0014, opacity: 0.55, depth: 0.03, surface: 0.55, phase: 0.3 }],
    ['sparks', 'pEmissive', { share: 0.04, gain: 6, glow: 1 }],
    ['cores', 'pCores', { count: 2, intensity: 5, color: [255, 196, 150], size: 0.1, layout: 'cluster', spread: 0.3, centerY: 1.3 }],
    ['matter', 'pMatter', { albedo: 1, sky: 0.05, rim: 0.6, grain: 0.3 }],
    ['hue', 'pPalette', { mode: 'gradient', a: [40, 90, 255], b: [255, 70, 150], c: [255, 236, 214], driver: '1', scale: 1.2 }],
    ['shadows', 'pShadows', { density: 0.01, extinction: 12, occlusion: 0.8 }],
    ['q', 'pQuality', { volume: 64 }],
    spot('rim', 1.8, 3.6, -4, [170, 196, 255], 900, 0.45), spot('key', -2.5, 4.5, 3, [255, 236, 214], 500, 0.5),
    cam(4.6, 0, 0.1, 0.95, 40, 2.8, 4.6, 0.1),
  ], 'A recorded dancer made of particles, locked to the beat. Pick the dancer and where it stands on the layer.'),

  born: () => look('particle-born', 'Born from a Layer', [
    hub({ count: 1_600_000, centerY: 1.6, volume: 2.7 }),
    ['picture', 'pointSet', { shape: 'picture', size: 1.2, centerY: 1.6, offsetX: -1.45, relief: 0.22 }],
    ['globe', 'pMorph', { shape: 'shell', size: 0.95, centerY: 1.6, offsetX: 1.55, seek: 7, damping: 3.2, morph: 0.46, spread: 8 }],
    ['flow', 'pFlow', { amount: 0.18, scale: 1.4, evolve: 0.12, detail: 0.5, follow: 0.7 }],
    ['grains', 'pGrains', { size: 0.0018, opacity: 0.6, depth: 0.04, surface: 0.7, phase: 0.3 }],
    ['shadows', 'pShadows', { density: 0.05, extinction: 6, occlusion: 1.2 }],
    ['matter', 'pMatter', { albedo: 1.25, sky: 0.1, rim: 0.4, grain: 0.15 }],
    ['colour', 'pPalette', { mode: 'picture' }],
    ['q', 'pQuality', { volume: 112 }],
    spot('key', -3, 5.5, 3.5, [255, 249, 240], 1300, 0.6), spot('fill', 4.5, 4, 3.5, [255, 250, 243], 1100, 0.45),
    spot('rim', 3, 3, -4, [204, 217, 255], 600, 0.5),
    cam(6.6, 0.06, 0.4, 1.6, 35, 5.6),
  ], 'Another layer\'s picture as a lit relief of grains, sweeping into a globe. Pick the layer on the layer.'),
};


/** mulberry32. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Three-colour harmonies that hold up on a black stage (sRGB 0..255). */
const HARMONIES: Array<[number, number, number][]> = [
  [[249, 138, 71], [55, 65, 108], [239, 234, 222]],   // vermilion, ink, bone
  [[120, 200, 210], [20, 30, 60], [236, 226, 205]],    // verdigris, night, cream
  [[226, 178, 92], [70, 40, 30], [245, 236, 220]],     // amber, umber, ivory
  [[200, 90, 140], [30, 25, 60], [230, 220, 240]],     // rose, indigo, pearl
  [[150, 170, 210], [25, 30, 45], [230, 235, 245]],    // steel, slate, frost
  [[240, 200, 120], [120, 30, 20], [250, 240, 225]],   // gold, oxblood, paper
];

/** Particle Random: one of the hand-made looks (not the layer-picture one),
 *  its shape, colour and motion varied within ranges that keep the look
 *  and its frame budget. Studio's render judge picks the best of several. */
export function randomParticles(seed: number): ApparitionGraph {
  const r = rng(seed ^ 0x51f15e);
  const range = (lo: number, hi: number) => lo + (hi - lo) * r();
  const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length) % xs.length];
  const key = pick(['pigment', 'pigment', 'murmuration', 'glass', 'atoms', 'constellation', 'innerLight', 'innerLight']);
  const g = PARTICLE_LOOKS[key]();
  const node = (type: string) => g.nodes.find((n) => n.type === type);
  const scale = (type: string, k: string, lo: number, hi: number) => {
    const n = node(type);
    if (n && typeof n.values[k] === 'number') n.values[k] = Number((Number(n.values[k]) * range(lo, hi)).toFixed(4));
  };
  const shape = node('pointSet');
  if (shape && (key === 'pigment' || key === 'innerLight')) {
    shape.values.shape = pick(['knot', 'cloud', 'column', 'gyroid', 'shell', 'knot']);
    if (shape.values.shape === 'shell' || shape.values.shape === 'gyroid') shape.values.size = range(0.8, 1.1);
    if (shape.values.shape === 'column') shape.values.size = range(0.9, 1.2);
  }
  scale('pFlow', 'amount', 0.7, 1.4);
  scale('pFlow', 'scale', 0.7, 1.5);
  scale('pFlow', 'detail', 0.6, 1.4);
  scale('pSwirl', 'strength', 0.7, 1.3);
  scale('pCores', 'intensity', 0.8, 1.3);
  scale('pMorph', 'turn', 0.5, 1.5);
  scale('particleField', 'count', 0.75, 1);
  const camera = node('camera');
  if (camera) camera.values.orbit = Number((Number(camera.values.orbit) + range(-0.35, 0.35)).toFixed(3));
  const palette = node('pPalette');
  const colours = pick(HARMONIES);
  if (palette && (palette.values.mode === 'marble' || palette.values.mode === 'atoms')) {
    [palette.values.a, palette.values.b, palette.values.c] = colours;
    if (palette.values.mode === 'marble') palette.values.bands = Math.round(range(4, 11));
  } else if (palette && key === 'innerLight') {
    const core = node('pCores');
    if (core) core.values.color = pick([[255, 206, 147], [255, 170, 110], [190, 215, 255], [255, 150, 120]]);
  }
  const mirror = node('pMirror');
  if (mirror) mirror.values.tint = pick([[236, 238, 244], [245, 225, 190], [210, 225, 245]]);
  const key2 = g.nodes.find((n) => n.id === 'key');
  if (key2) key2.values.x = Number((Number(key2.values.x) * range(0.6, 1.2)).toFixed(2));
  g.id = `particles-random-${(seed >>> 0).toString(36)}`;
  g.label = `${g.label} ${(seed >>> 0).toString(36).toUpperCase().slice(-4)}`;
  return g;
}

/** Every particle node in one system (the compiler's coverage test). */
export function particleKitchenSink(): ApparitionGraph {
  return look('particle-kitchen-sink', 'Particle Kitchen Sink', [
    hub({ count: 60_000 }),
    ['ball', 'ballEmitter', { radius: 0.5 }],
    ['life', 'pLife', { respawn: '2' }], ['flow', 'pFlow'], ['swirl', 'pSwirl'], ['pull', 'pNuclei'],
    ['fluid', 'pFluid', { agents: 20_000 }], ['gravity', 'pGravity'], ['shock', 'pShock'], ['morph', 'pMorph', { shape: 'gyroid' }],
    ['wave', 'pWave', { waveMode: '2' }],
    ['grains', 'pGrains'], ['spheres', 'pSpheres', { share: 0.05 }], ['meshes', 'pMeshes', { share: 0.02 }],
    ['wires', 'pWires', { share: 0.01 }], ['links', 'pConnectors', { share: 0.2 }], ['puffs', 'pPuffs', { share: 0.01 }],
    ['cores', 'pCores'], ['shadows', 'pShadows'], ['coat', 'pCoat'], ['sparks', 'pEmissive'], ['matter', 'pMatter'],
    ['palette', 'pPalette', { mode: 'gradient' }], ['q', 'pQuality'],
    cam(5, 0.3, 0.4, 1.6, 40, 4),
  ], 'Every particle node at once.');
}
