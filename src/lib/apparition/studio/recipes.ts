/**
 * Recipes for Random's "Surprise me", taken from the built-in Specters.
 *
 * A draft is assembled in layers, each from a proven sub-graph and kept
 * inside the ranges the hand-made scenes use:
 *   form (a motif's emitter and its deformation chain) + surface
 *   + light rig (key, rim, often a practical lamp) + motion drivers
 *   + atmosphere + a camera framed for that motif.
 * Wild draws mix a second motif's form in as Mesh 2. Nothing here renders;
 * the Studio judges the rendered candidates (judge.ts).
 */
import type { ApparitionGraph, ParamValue } from './graph';
import { SURFACES } from './nodes';
import { buildGraph } from './templates';

type Rand = () => number;
type Spec = [id: string, type: string, values?: Record<string, ParamValue>];
type Link = [from: string, to: string];
export type Intensity = 'low' | 'medium' | 'wild';

interface Motif {
  id: string;
  label: string;
  /** Emitter and chain for one mesh; links end at `${tail}` which feeds the Output. */
  build(r: R, p: Palette, prefix: string): { specs: Spec[]; links: Link[]; tail: string };
  surfaces: string[];
  glass?: (r: R) => Record<string, ParamValue>;
  camera: (r: R) => Record<string, ParamValue>;
  /** A practical lamp inside or beside the form. */
  lamp?: (r: R, p: Palette) => Record<string, ParamValue>;
}

/** Light and glow colors that sit together (key, rim, accent glow). */
type RGB = [number, number, number];
interface Palette { key: RGB; rim: RGB; glow: RGB; lamp: RGB }
const PALETTES: Palette[] = [
  { key: [255, 236, 206], rim: [160, 205, 255], glow: [255, 170, 60], lamp: [255, 190, 130] }, // tungsten and sky (Mill)
  { key: [255, 226, 214], rim: [120, 220, 255], glow: [255, 52, 99], lamp: [255, 52, 99] }, // Flora heart
  { key: [255, 244, 228], rim: [140, 255, 214], glow: [80, 255, 200], lamp: [120, 255, 220] }, // celadon
  { key: [255, 210, 170], rim: [120, 150, 255], glow: [255, 78, 19], lamp: [255, 78, 19] }, // Fracture core
  { key: [236, 240, 255], rim: [255, 170, 120], glow: [185, 255, 14], lamp: [210, 255, 120] }, // acid filament
  { key: [255, 250, 240], rim: [210, 190, 255], glow: [190, 120, 255], lamp: [200, 150, 255] }, // violet
  { key: [246, 246, 250], rim: [246, 246, 250], glow: [255, 255, 255], lamp: [255, 250, 240] }, // white
];

class R {
  constructor(private rand: Rand, private reach: number) {}
  /** A value in [lo, hi], centered on `mid` and spread by the intensity. */
  range(lo: number, hi: number, mid = (lo + hi) / 2) {
    const v = mid + (this.rand() * 2 - 1) * (hi - lo) * 0.5 * this.reach;
    return Number(Math.min(hi, Math.max(lo, v)).toFixed(3));
  }
  int(lo: number, hi: number, mid = (lo + hi) / 2) {
    return Math.round(this.range(lo, hi, mid));
  }
  pick<T>(list: readonly T[]): T {
    return list[Math.floor(this.rand() * list.length)];
  }
  chance(p: number) {
    return this.rand() < p;
  }
}

const MOTIFS: Motif[] = [
  {
    id: 'mill', label: 'Moult',
    surfaces: ['chrome', 'oilslick', 'gold', 'obsidian'],
    glass: (r) => ({ core: r.pick(['lattice', 'blobs', 'fold']), ior: r.range(1.4, 1.6, 1.49), frost: r.range(0.01, 0.12, 0.035) }),
    build: (r, p, x) => ({
      specs: [
        [`${x}foils`, 'peelFoils', { count: r.int(80, 260, 150), radiusM: 0.48, length: r.range(0.6, 1.3, 0.95), peel: r.range(-1.4, 1.6, 0.9), families: r.int(3, 7, 5), wires: r.range(0.3, 0.8, 0.55), hot: r.range(0.04, 0.14, 0.08), hotColor: p.glow }],
        [`${x}curl`, 'curl', { amount: r.range(0.03, 0.14, 0.07), scale: r.range(1, 2.6, 1.6), speed: r.range(0.1, 0.4, 0.2) }],
        [`${x}burst`, 'kickBurst', { amount: r.range(0.03, 0.12, 0.07) }],
        [`${x}pulse`, 'glowPulse', { color: p.glow, speed: r.range(0.15, 0.5, 0.25), sharpness: r.int(12, 40, 22), gain: r.range(0.4, 1.4, 0.9) }],
        [`${x}bands`, 'audioBands'],
      ],
      links: [[`${x}foils`, `${x}curl.in`], [`${x}curl`, `${x}burst.in`], [`${x}burst`, `${x}pulse.in`], [`${x}bands.bass`, `${x}curl.amount`]],
      tail: `${x}pulse`,
    }),
    camera: (r) => ({ distance: r.range(3.6, 4.6, 4.1), lens: r.range(42, 58, 50), height: r.range(0.1, 0.5, 0.25), targetY: 0.9, fStop: 3.2, focus: 2.94 }),
    lamp: (r, p) => ({ x: r.range(0.5, 1.2, 0.9), y: r.range(1.8, 2.6, 2.2), z: r.range(0.3, 0.9, 0.6), color: p.lamp, intensity: r.range(200, 600, 400), angle: 1.1, bulb: 0.035, glowAmount: r.range(30, 90, 60) }),
  },
  {
    id: 'flora', label: 'Bloom',
    surfaces: ['silver', 'obsidian', 'pearl', 'oilslick'],
    build: (r, p, x) => ({
      specs: [
        [`${x}blades`, 'whorl', { count: r.int(30, 110, 55), length: r.range(0.5, 1.1, 0.75), open: r.range(0.5, 1.3, 0.85), closed: r.range(0, 0.4, 0.15), cup: r.range(-0.2, 0.8, 0.35), width: r.range(40, 120, 70) }],
        [`${x}curl`, 'curl', { amount: r.range(0.01, 0.06, 0.03), scale: 1.2, speed: 0.15 }],
        [`${x}turn`, 'counterRotate', { speed: r.range(0.04, 0.2, 0.08), spread: 0.2 }],
        [`${x}pulse`, 'glowPulse', { color: p.glow, speed: r.range(0.1, 0.35, 0.2), sharpness: r.int(6, 20, 10), gain: r.range(0.3, 1, 0.6) }],
        [`${x}bands`, 'audioBands'],
        [`${x}gain`, 'remap', { inMin: 0, inMax: 1, outMin: 0.2, outMax: 1.6 }],
      ],
      links: [[`${x}blades`, `${x}curl.in`], [`${x}curl`, `${x}turn.in`], [`${x}turn`, `${x}pulse.in`], [`${x}bands.bass`, `${x}gain.in`], [`${x}gain`, `${x}pulse.gain`]],
      tail: `${x}pulse`,
    }),
    camera: (r) => ({ distance: r.range(2.6, 3.4, 3), lens: r.range(40, 55, 48), height: r.range(0.3, 0.9, 0.6), targetY: 1.2, fStop: 2.8, focus: 2.9 }),
    lamp: (r, p) => ({ x: 0, y: 0.95, z: 0, color: p.lamp, intensity: r.range(150, 500, 300), angle: 1.5, bulb: r.range(0.03, 0.08, 0.05), glowAmount: r.range(40, 120, 80) }),
  },
  {
    id: 'orrery', label: 'Orrery',
    surfaces: ['porcelain', 'gold', 'pearl', 'copper'],
    build: (r, p, x) => ({
      specs: [
        [`${x}rings`, 'gimbalRings', { count: r.int(5, 12, 8), radiusM: r.range(0.32, 0.5, 0.4), gap: r.range(0.07, 0.12, 0.09), band: r.range(40, 100, 70), spin: r.range(0.3, 0.9, 0.61), tilt: r.range(0.4, 1.1, 0.82) }],
        [`${x}pulse`, 'glowPulse', { color: p.glow, speed: r.range(0.2, 0.6, 0.35), sharpness: r.int(20, 60, 40), gain: r.range(0.2, 0.8, 0.4) }],
      ],
      links: [[`${x}rings`, `${x}pulse.in`]],
      tail: `${x}pulse`,
    }),
    camera: (r) => ({ distance: r.range(3.1, 3.9, 3.5), lens: r.range(38, 50, 44), height: r.range(0.3, 1, 0.6), targetY: 0.9, fStop: 4, focus: 3.5 }),
    lamp: (r, p) => ({ x: 0, y: 0.9, z: 0, color: p.lamp, intensity: r.range(100, 400, 220), angle: 1.5, bulb: r.range(0.04, 0.1, 0.07), glowAmount: r.range(40, 100, 70) }),
  },
  {
    id: 'loom', label: 'Loom',
    surfaces: ['steel', 'gold', 'chrome', 'copper'],
    build: (r, p, x) => ({
      specs: [
        [`${x}strings`, 'archStrings', { count: r.int(60, 180, 110), banks: r.int(2, 5, 3), span: r.range(2, 3, 2.5), top: r.range(1.8, 2.5, 2.2), curve: r.range(0.25, 0.7, 0.45), depth: r.range(0.1, 0.3, 0.18), radius: r.range(1.5, 3.5, 2.2) }],
        [`${x}pluck`, 'pluck', { mode: r.int(1, 7, 3), amplitude: r.range(0.02, 0.09, 0.05), pitch: r.range(8, 22, 14) }],
        [`${x}ring`, 'standingWave', { mode: r.int(1, 5, 3), amplitude: r.range(0.005, 0.03, 0.012), speed: r.range(1, 6, 3) }],
        [`${x}pulse`, 'glowPulse', { color: p.glow, speed: r.range(0.2, 0.6, 0.35), sharpness: r.int(20, 50, 30), gain: r.range(0.2, 0.9, 0.5) }],
      ],
      links: [[`${x}strings`, `${x}pluck.in`], [`${x}pluck`, `${x}ring.in`], [`${x}ring`, `${x}pulse.in`]],
      tail: `${x}pulse`,
    }),
    camera: (r) => ({ distance: r.range(3.8, 5, 4.45), lens: r.range(35, 50, 41), height: r.range(0.2, 0.9, 0.4), targetY: 1.15, fStop: 3.8, focus: 4.4 }),
    lamp: (r, p) => ({ x: r.range(-0.6, 0.6, 0), y: r.range(2.4, 3.2, 2.8), z: r.range(0.4, 1.2, 0.8), color: p.lamp, intensity: r.range(400, 1100, 700), angle: 1.2, bulb: 0.045, glowAmount: r.range(40, 100, 70) }),
  },
  {
    id: 'tectonic', label: 'Fracture',
    surfaces: ['slate', 'obsidian', 'copper', 'gold'],
    build: (r, p, x) => ({
      specs: [
        [`${x}slabs`, 'faultSlabs', { rings: r.int(6, 16, 10), lanes: r.int(10, 28, 16), silhouette: r.pick(['drum', 'obelisk', 'hourglass', 'diamond']), radiusM: r.range(0.55, 0.95, 0.75), height: r.range(1.4, 2.2, 1.9), depth: r.range(0.05, 0.16, 0.09), gap: r.range(0.03, 0.12, 0.07), stagger: r.range(0.2, 0.8, 0.5) }],
        [`${x}crack`, 'shatter', { amount: r.range(0.04, 0.22, 0.1), spin: r.range(0.1, 0.6, 0.3) }],
        [`${x}mem`, 'memory', { pressure: r.range(0.3, 0.6, 0.45), fracture: r.range(0.4, 0.8, 0.6), memory: 0.6, regrowth: 0.5 }],
        [`${x}spin`, 'counterRotate', { speed: r.range(0.04, 0.16, 0.08), spread: 0.4 }],
        [`${x}hot`, 'emissionTint', { color: p.glow, amount: 0.02 }],
        [`${x}bands`, 'audioBands'],
        [`${x}heat`, 'remap', { inMin: 0, inMax: 1, outMin: 0.0, outMax: 0.35 }],
      ],
      links: [[`${x}slabs`, `${x}crack.in`], [`${x}crack`, `${x}spin.in`], [`${x}spin`, `${x}hot.in`], [`${x}bands.bass`, `${x}heat.in`], [`${x}heat`, `${x}hot.amount`]],
      tail: `${x}hot`,
    }),
    camera: (r) => ({ distance: r.range(4.4, 5.4, 4.9), lens: r.range(32, 42, 36), height: r.range(0.3, 0.9, 0.5), targetY: 1.05, fStop: 4, focus: 4.9 }),
    lamp: (r, p) => ({ x: 0, y: 1.05, z: 0, color: p.lamp, intensity: r.range(300, 900, 600), angle: 1.5, bulb: r.range(0.05, 0.14, 0.09), glowAmount: r.range(40, 120, 80) }),
  },
  {
    id: 'halo', label: 'Halo',
    surfaces: ['chrome', 'silver', 'oilslick', 'pearl'],
    glass: (r) => ({ core: r.pick(['lattice', 'blobs', 'fold']), ior: r.range(1.4, 1.6, 1.49) }),
    build: (r, p, x) => ({
      specs: [
        [`${x}ribbons`, 'ribbonArray', { count: r.int(100, 320, 160), layout: 'sphere', spread: 0.62, length: r.range(0.5, 1.1, 0.85), radius: r.range(2, 8, 4), flat: r.range(0.3, 1, 0.7) }],
        [`${x}glass`, 'glassCore', { core: 'lattice' }],
        [`${x}anchor`, 'anchor'],
        [`${x}curl`, 'curl', { amount: r.range(0.03, 0.12, 0.07) }],
        [`${x}twist`, 'twist', { amount: r.range(-1.6, 1.6, 0.8) }],
        [`${x}taper`, 'taper', { tip: r.range(0.1, 0.4, 0.2) }],
        [`${x}pulse`, 'glowPulse', { color: p.glow, gain: r.range(0.4, 1.4, 0.9) }],
        [`${x}bands`, 'audioBands'],
      ],
      links: [[`${x}ribbons`, `${x}anchor.in`], [`${x}glass.field`, `${x}anchor.field`], [`${x}anchor`, `${x}curl.in`], [`${x}bands.bass`, `${x}curl.amount`], [`${x}curl`, `${x}twist.in`], [`${x}twist`, `${x}taper.in`], [`${x}taper`, `${x}pulse.in`]],
      tail: `${x}pulse`,
    }),
    camera: (r) => ({ distance: r.range(3.7, 4.6, 4.1), lens: r.range(40, 55, 46), height: r.range(0.1, 0.5, 0.25), targetY: 0.85 }),
  },
  {
    id: 'ferro', label: 'Ferro',
    surfaces: ['oilslick', 'obsidian', 'chrome'],
    build: (r, p, x) => ({
      specs: [
        [`${x}needles`, 'needles', { count: r.int(160, 520, 300), radiusM: r.range(0.38, 0.55, 0.46), length: r.range(0.1, 0.3, 0.18), react: r.range(0.3, 1, 0.6), radius: r.range(8, 18, 12) }],
        [`${x}turn`, 'counterRotate', { speed: r.range(0.05, 0.25, 0.12), spread: 0 }],
        [`${x}pulse`, 'glowPulse', { color: p.glow, speed: r.range(0.2, 0.6, 0.4), sharpness: r.int(8, 30, 14), gain: r.range(0.2, 0.9, 0.5) }],
      ],
      links: [[`${x}needles`, `${x}turn.in`], [`${x}turn`, `${x}pulse.in`]],
      tail: `${x}pulse`,
    }),
    camera: (r) => ({ distance: r.range(3.4, 4.2, 3.8), lens: r.range(42, 60, 50), height: r.range(0.1, 0.6, 0.3), targetY: 0.9, fStop: 2.8, focus: 3.8 }),
  },  {
    // Coal Bloom's family: dark glass pods that a Glow Chase lights on the beat.
    id: 'lantern', label: 'Lantern',
    surfaces: ['obsidian', 'oilslick', 'slate'],
    build: (r, p, x) => {
      const stream = r.chance(0.35);
      return {
        specs: [
          [`${x}pods`, 'phasePod', { layout: stream ? 'stream' : 'cloud', count: stream ? r.int(28, 44, 36) : r.int(14, 30, 21), size: stream ? r.range(0.07, 0.13, 0.1) : r.range(0.14, 0.26, 0.2),
            spread: r.range(0.6, 1, 0.82), swarm: r.range(0.4, 1, 0.8), balance: r.range(0, 0.8, 0.35), speed: r.range(0.25, 0.8, 0.5) }],
          [`${x}chase`, 'glowChase', { per: 13, route: r.pick(['spiral', 'lanes', 'star', 'star', 'scatter']), rate: r.pick([0.5, 1, 1, 2]), heads: r.int(1, 3, 1),
            trail: r.range(1, 6, 2.5), branch: r.range(0, 0.6, 0.2), burst: r.range(0, 0.8, 0.35), source: r.pick(['centre', 'floor', 'chain']),
            wave: r.range(0.4, 1.4, 0.9), falloff: r.range(0.2, 1.2, 0.6), sparkle: r.range(0.2, 0.9, 0.5), glass: r.range(0.2, 0.7, 0.4),
            own: r.range(0.3, 0.9, 0.6), colorA: p.glow, colorB: p.rim }],
        ],
        links: [[`${x}pods`, `${x}chase.in`]],
        tail: `${x}chase`,
      };
    },
    camera: (r) => ({ distance: r.range(3.6, 4.4, 3.9), lens: r.range(34, 42, 36), height: r.range(0, 0.4, 0.1), targetY: 1.1, fStop: 2.8, focus: 3.9 }),
  },
  {
    // The phase series' cells: a formation of prisms with a chaser running through them.
    id: 'district', label: 'District',
    surfaces: ['porcelain', 'gold', 'obsidian', 'pearl', 'copper'],
    build: (r, p, x) => ({
      specs: [
        [`${x}cells`, 'phaseCells', { layout: r.pick(['estate', 'tide', 'equinox', 'loop']), geometry: r.int(0, 5, 0), burst: r.range(0, 0.6, 0.22),
          cut: r.range(0.2, 0.7, 0.45), gap: r.range(0, 0.2, 0.07), speed: r.range(0.2, 0.8, 0.5) }],
        [`${x}chase`, 'glowChase', { route: r.pick(['spiral', 'lanes', 'star', 'scatter']), per: 8, rate: r.pick([1, 2, 4]), heads: r.int(1, 4, 2),
          trail: r.range(2, 10, 5), branch: r.range(0, 0.5, 0.2), burst: r.range(0, 0.6, 0.3), source: r.pick(['centre', 'floor', 'chain']),
          wave: r.range(0.3, 1.2, 0.7), unlit: r.range(0.3, 1, 0.6), own: 0, colorA: p.glow, colorB: p.lamp }],
      ],
      links: [[`${x}cells`, `${x}chase.in`]],
      tail: `${x}chase`,
    }),
    camera: (r) => ({ distance: r.range(4.6, 6, 5.3), lens: r.range(32, 42, 36), height: r.range(0.4, 2, 1), targetY: 1.2, fStop: 5, focus: 5.3 }),
  },  {
    // Nocturne Borough's family: a night city of phase towers whose windows a Glow Chase runs through.
    id: 'borough', label: 'Borough',
    surfaces: ['obsidian', 'oilslick'],
    build: (r, p, x) => {
      const city: Record<string, ParamValue> = { cols: r.int(8, 16, 13), rows: r.int(6, 12, 11), pitch: r.range(0.42, 0.75, 0.56), height: r.range(1.6, 5, 3.4),
        downtown: r.range(0.2, 1, 0.7), setback: r.range(0, 0.9, 0.45), twist: r.range(0, 0.9, 0.35), slide: r.range(0, 0.9, 0.4),
        rebuild: r.range(0.1, 0.9, 0.35), lit: r.range(0.12, 0.4, 0.22), flicker: r.range(0, 0.7, 0.3), coolShare: r.range(0, 0.8, 0.3),
        warm: r.pick<RGB>([[255, 178, 104], [255, 214, 150], [255, 140, 90]]), cool: r.pick<RGB>([[96, 168, 255], [140, 230, 255], p.rim]) };
      return {
        specs: [
          [`${x}towers`, 'phaseCity', { ...city, part: 'mass' }],
          [`${x}windows`, 'phaseCity', { ...city, part: 'windows' }],
          [`${x}chase`, 'glowChase', { per: 1, route: r.pick(['lanes', 'scatter', 'spiral', 'star']), rate: r.pick([2, 4, 4, 8]), heads: r.int(1, 4, 3),
            trail: r.range(2, 10, 6), branch: r.range(0, 0.4, 0.15), burst: r.range(0, 0.8, 0.4), source: r.pick(['floor', 'floor', 'centre', 'chain']),
            wave: r.range(0.3, 0.9, 0.55), reach: r.range(2, 4, 3.2), falloff: r.range(0.3, 0.8, 0.5), sparkle: r.range(0, 0.3, 0.12), glass: 0, unlit: 1,
            own: r.range(0.1, 0.8, 0.3), colorA: p.glow, colorB: p.rim }],
          [`${x}glass`, 'pbrMetal', { albedo: [16, 18, 26], metallic: 0.7, roughness: 0.06, clearcoat: 1, glow: r.range(2.6, 4.6, 3.6) }],
          [`${x}windowsDress`, 'dressForm'],
          // Night: a dark wet street and a deep sky behind the skyline.
          [`${x}street`, 'stageSurface', { shape: 'plane', z: -6, scaleX: 40, scaleZ: 40, albedo: [7, 8, 11], metallic: 0.5, roughness: r.range(0.08, 0.3, 0.14), clearcoat: 1 }],
          [`${x}sky`, 'environment', { kind: 'studio', strips: 0, vignette: 0.3, background: 'color', backgroundColor: r.pick([[9, 11, 22], [14, 8, 22], [6, 14, 18]]), ssr: 0.9 }],
        ],
        links: [[`${x}windows`, `${x}chase.in`], [`${x}chase`, `${x}windowsDress.in`], [`${x}glass`, `${x}windowsDress.material`], [`${x}windowsDress`, 'out.forms'],
          [`${x}street`, 'out.surfaces'], [`${x}sky`, 'out.environment']],
        tail: `${x}towers`,
      };
    },
    camera: (r) => ({ distance: r.range(4.2, 7.6, 6.5), lens: r.range(24, 36, 30), height: r.range(0.3, 2.2, 1.4), targetY: r.range(0.7, 1.2, 0.95), fStop: 6, focus: 6.5, drift: 0.12, orbitSpeed: r.range(-0.04, 0.04, 0.02) }),
  },
];

/** The draft for a seed: one motif's form, surface, lights, atmosphere and camera; wild adds a second form. */
export function recipeGraph(rand: Rand, intensity: Intensity, seed: number): ApparitionGraph {
  const reach = intensity === 'low' ? 0.35 : intensity === 'medium' ? 0.7 : 1;
  const r = new R(rand, reach);
  const motif = r.pick(MOTIFS);
  const palette = r.pick(PALETTES);
  const main = motif.build(r, palette, '');
  const specs: Spec[] = [...main.specs];
  const links: Link[] = [...main.links, [main.tail, 'out.meshA']];

  const surface = (key: string, id: string) => {
    const s = SURFACES[key];
    specs.push([id, 'surface', {
      preset: key, albedo: s.albedo, metallic: s.metallic, roughness: r.range(Math.max(0.02, s.roughness * 0.6), Math.min(1, s.roughness * 1.5), s.roughness),
      clearcoat: s.clearcoat, glow: s.glow, iridescence: s.iridescence ?? 0, film: s.film ?? 450, anisotropy: s.anisotropy ?? 0,
      sss: s.sss ?? 0, sheen: s.sheen ?? 0, micro: s.micro ?? 'none', microStrength: s.microStrength ?? 0.3,
    }]);
  };
  surface(r.pick(motif.surfaces), 'skin');
  links.push(['skin', 'out.materialA']);

  if (motif.glass) {
    const g = specs.find(([, type]) => type === 'glassCore');
    if (g) Object.assign(g[2] ??= {}, motif.glass(r));
    else specs.push(['glass', 'glassCore', motif.glass(r)]);
    links.push([g ? `${g[0]}` : 'glass', 'out.glass']);
  }

  if (intensity === 'wild' || (intensity === 'medium' && r.chance(0.3))) {
    // A second motif's form beside the first: the Stage-like pairings of the built-ins.
    const other = r.pick(MOTIFS.filter((m) => m.id !== motif.id && m.id !== 'halo' && m.id !== 'borough'));
    const echo = other.build(r, palette, 'b_');
    specs.push(...echo.specs.filter(([, type]) => type !== 'glassCore'));
    links.push(...echo.links.filter(([from]) => !from.endsWith('glass.field')));
    specs.push([`b_place`, 'transform', { x: r.pick([-1, 1]) * r.range(1.1, 1.5, 1.3), y: r.range(-0.2, 0.1, -0.05), z: r.range(-1.2, -0.6, -0.9), scale: r.range(0.35, 0.5, 0.42) }]);
    links.push([echo.tail, 'b_place.in'], ['b_place', 'out.meshB']);
    surface(r.pick(other.surfaces), 'skinB');
    links.push(['skinB', 'out.materialB']);
  }

  // Lights: a key, a rim, and often a lamp you can see.
  specs.push(['key', 'spotlight', { x: r.range(-3, -1.2, -2), y: r.range(3, 4.6, 3.9), z: r.range(0.6, 2.2, 1.4), color: palette.key, intensity: r.range(800, 1500, 1100), angle: r.range(0.35, 0.6, 0.47) }]);
  specs.push(['rim', 'rimLight', { color: palette.rim, intensity: r.range(900, 2000, 1500) }]);
  links.push(['key', 'out.lights'], ['rim', 'out.lights']);
  if (motif.lamp && r.chance(intensity === 'low' ? 0.5 : 0.75)) {
    specs.push(['lamp', 'practicalLamp', motif.lamp(r, palette)]);
    links.push(['lamp', 'out.lights']);
  }

  // Atmosphere and camera.
  specs.push(['haze', 'smoke', { haze: r.range(0.006, 0.03, 0.014) }]);
  links.push(['haze', 'out.smoke']);
  const cam = motif.camera(r);
  specs.push(['cam', 'camera', { orbit: r.range(-0.6, 0.6, 0.2), bloom: r.range(0.02, 0.05, 0.03), ...cam }]);
  links.push(['cam', 'out.camera']);
  specs.push(['out', 'output']);

  const label = `${motif.label} ${seed % 1000}`;
  return buildGraph(`${motif.id}-draft`, label, specs, links, `Random: ${motif.label.toLowerCase()} recipe.`);
}

export const RECIPE_MOTIFS = MOTIFS.map((m) => m.id);
