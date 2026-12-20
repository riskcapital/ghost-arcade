/**
 * Nocturne Borough: an abstract night city of tiered phase towers that
 * grows, cracks and rebuilds itself over dark water, its lit floors run
 * by a Glow Chase and pulsed from the street up by the music.
 */
import type { GraphTemplate, buildGraph } from './templates';
import type { ParamValue } from './graph';

type Settings = Record<string, ParamValue>;
type RGB = [number, number, number];

export interface CityLook {
  id: string; label: string; description: string;
  city: Settings; mass: Settings; glass: Settings; chase: Settings;
  sky: Settings; haze: number; rim: RGB; camera: Settings;
}

export const NOCTURNE: CityLook = {
  id: 'nocturne-borough', label: 'Nocturne Borough',
  description: 'A borough of tiered towers runs into the haze over a dark wet street. Towers swell, tiers slide and twist, whole lots sink and rebuild as new shapes. Lit floors chase through the windows and every beat pulses up from the street.',
  city: { cols: 14, rows: 12, pitch: .56, height: 3.6, downtown: .7, setback: .45, twist: .35, slide: .4, rebuild: .35, lit: .22, flicker: .3, coolShare: .25, speed: .5, drive: .85 },
  mass: { albedo: [17, 19, 27], metallic: .45, roughness: .3, clearcoat: .6, glow: 1.5 },
  glass: { albedo: [16, 18, 26], metallic: .7, roughness: .06, clearcoat: 1, glow: 3.6 },
  chase: { route: 'lanes', per: 1, rate: 4, heads: 3, trail: 7, branch: .15, burst: .45, gain: 1.1, source: 'floor', wave: .55, reach: 3.2, falloff: .5,
    sparkle: .12, glass: 0, unlit: 1, own: .3, colorA: [120, 255, 230], colorB: [255, 120, 200] },
  sky: { kind: 'studio', strips: 0, vignette: .3, background: 'color', backgroundColor: [9, 11, 22], ssr: .9 },
  haze: .1, rim: [120, 150, 255],
  camera: { distance: 7.2, height: 1.5, targetY: .95, orbit: .32, lens: 30, fStop: 6, bloom: .14, orbitSpeed: .025, dolly: .7, dollyPeriod: 48, drift: .12 },
};

/** Settings both passes share, published as one set of layer controls. */
const SHARED: [string, string, string, number, number][] = [
  ['height', 'Skyline height', 'Shape', .3, 6], ['downtown', 'Downtown', 'Shape', 0, 1], ['twist', 'Twist', 'Shape', 0, 1],
  ['slide', 'Sliding tiers', 'Shape', 0, 1], ['rebuild', 'Rebuild rate', 'Shape', 0, 1], ['speed', 'Speed', 'Motion', -2, 2], ['drive', 'Audio response', 'Motion', 0, 2],
];

export function cityGraph(build: typeof buildGraph, look: CityLook) {
  const specs: Parameters<typeof build>[2] = [
    ['towers', 'phaseCity', { ...look.city, part: 'mass' }], ['towersFinish', 'pbrMetal', look.mass], ['towersDress', 'dressForm'],
    ['windows', 'phaseCity', { ...look.city, part: 'windows' }], ['chase', 'glowChase', look.chase],
    ['windowsFinish', 'pbrMetal', look.glass], ['windowsDress', 'dressForm'],
    ['moon', 'spotlight', { x: 3.5, y: 6.5, z: -6, intensity: 420, angle: 1.1, softness: 3, color: [170, 190, 255] }],
    ['rim', 'rimLight', { color: look.rim, intensity: 900 }],
    ['haze', 'smoke', { haze: look.haze }],
    ['street', 'stageSurface', { shape: 'plane', z: -6, scaleX: 40, scaleZ: 40, albedo: [7, 8, 11], metallic: .5, roughness: .14, clearcoat: 1 }],
    ['cam', 'camera', { focus: Math.hypot(Number(look.camera.distance), Number(look.camera.height)), ...look.camera }],
    ['sky', 'environment', look.sky], ['out', 'output'],
  ];
  const links: Parameters<typeof build>[3] = [
    ['towers', 'towersDress.in'], ['towersFinish', 'towersDress.material'], ['towersDress', 'out.forms'],
    ['windows', 'chase.in'], ['chase', 'windowsDress.in'], ['windowsFinish', 'windowsDress.material'], ['windowsDress', 'out.forms'],
    ['moon', 'out.lights'], ['rim', 'out.lights'], ['haze', 'out.smoke'], ['street', 'out.surfaces'], ['cam', 'out.camera'], ['sky', 'out.environment'],
  ];
  for (const [key, name, group, min, max] of SHARED) {
    specs.push([key, 'expose', { name, group, min, max, default: Number(look.city[key]) }]);
    links.push([key, `towers.${key}`], [key, `windows.${key}`]);
  }
  const graph = build(look.id, look.label, specs, links, look.description);
  graph.nodes.find(n => n.id === 'windows')!.layerControls = { lit: { mode: 'pin' }, warm: { mode: 'pin' }, cool: { mode: 'pin' } };
  graph.nodes.find(n => n.id === 'chase')!.layerControls = { rate: { mode: 'pin' }, wave: { mode: 'pin' } };
  return graph;
}

export function cityscapes(build: typeof buildGraph): GraphTemplate[] {
  return [{ id: NOCTURNE.id, label: NOCTURNE.label, description: NOCTURNE.description, make: () => cityGraph(build, NOCTURNE) }];
}
