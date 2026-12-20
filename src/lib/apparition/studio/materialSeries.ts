import type { GraphTemplate, buildGraph } from './templates';
import type { ParamValue } from './graph';

type Settings = Record<string, ParamValue>;
type Part = [string, string, Settings, Settings, string[]];
type RGB = [number, number, number];
type Phase = { layout: import('./phaseForms').PhaseLayout; shape: string; cut: string; burst: string; ground?: RGB; look?: Partial<Record<'body' | 'accent' | 'wire', Settings>> };
type Plate = {
  phase?: Phase;
  id: string; label: string; description: string; parts: Part[];
  camera: Settings; rim: [number, number, number]; goo?: Settings; floor?: boolean;
  /** A Glow Chase on the first part, between its form and its dressing. */
  chase?: [Settings, string[]];
};

const silver: Settings = { albedo: [215, 225, 245], metallic: 1, roughness: 0.115, clearcoat: 0.48, glow: 1.1 };
function district(id: string, label: string, description: string, phase: Phase,
  body: RGB, accent: RGB, wire: RGB, rim: RGB, camera: Settings): Plate {
  const layout = phase.layout;
  return { id, label, description, phase, camera, rim, floor: !!phase.ground,
    parts: [
      ['body', 'phaseCells', { layout }, { finish: 'porcelain', albedo: body, metallic: .06, roughness: .24, glow: .52, ...phase.look?.body }, []],
      ['accent', 'phaseCells', { layout, part: 'accent' }, { albedo: accent, metallic: .32, roughness: .21, glow: 1.22, ...phase.look?.accent }, []],
      ['wire', 'phaseCells', { layout, part: 'wire' }, { albedo: wire, metallic: .48, roughness: .24, glow: .85, ...phase.look?.wire }, ['gauge']],
    ] };
}
const plates: Plate[] = [
  {
    id: 'verdant-echo', label: 'Verdant Echo',
    description: 'A dance drawn in lime and malachite. Fast hands leave a fan of lagging silk. Choose a loop or Live body in Motion Silk.',
    parts: [['silk', 'poseSilk', {}, { finish: 'velvet', albedo: [18, 152, 86], metallic: 0.08, roughness: 0.55, coatingColor: [153, 255, 92], glow: 0.95 },
      ['root', 'tip', 'lag', 'pull', 'curl', 'width', 'drive']]],
    camera: { distance: 4.05, lens: 36, targetY: 1.0, orbit: 0, height: 0.04, bloom: 0.045 }, rim: [198, 255, 111], floor: true,
  },
  district('phase-estate', 'Phase Estate', 'Oxblood lacquer columns rise in tiers with burnished gold and ivory scaffolds. Each tier cracks into a twisting stack as a swell crosses the skyline. Change Geometry for triangles, squares, hexagons, rounds and more.',
    { layout: 'estate', shape: 'hexagon', cut: 'Subdivision', burst: 'Separation', look: {
      body: { finish: 'polished', finishAmount: .5, metallic: .1, roughness: .2, clearcoat: .85, glow: .08 },
      accent: { finish: 'brushed', finishAmount: .5, metallic: .78, roughness: .3, glow: .7 } } },
    [56, 5, 13], [232, 170, 92], [238, 226, 204], [255, 176, 118],
    { distance: 5.7, height: .7, orbit: -.4, targetY: 1.3, lens: 36, fStop: 8, bloom: .045 }),
  district('tidal-score', 'Tidal Score', 'An undulating field of jade basalt. Two crossing wave fronts lift the columns through brass tracery.',
    { layout: 'tide', shape: 'hexagon', cut: 'Crest height', burst: 'Rail lift', ground: [12, 30, 31] },
    [18, 108, 93], [131, 255, 198], [255, 155, 54], [87, 255, 176],
    { distance: 3.64, height: 2.02, orbit: -.42, targetY: 1.03, lens: 34, fStop: 4, bloom: .064 }),
  district('split-equinox', 'Split Equinox', 'Four inclined rings of triangular counterweights. Off-axis teeth extend in opposing waves.',
    { layout: 'equinox', shape: 'triangle', cut: 'Tooth length', burst: 'Eccentricity' },
    [246, 158, 42], [76, 192, 255], [240, 220, 182], [45, 165, 255],
    { distance: 4.86, height: .64, orbit: .05, lens: 35, fStop: 5, bloom: .081 }),
  district('bias-loop', 'Bias Loop', 'Candy discs turn inside out as they run along a half-twisted ribbon of black lacquer.',
    { layout: 'loop', shape: 'circle', cut: 'Disc diameter', burst: 'Ribbon width' },
    [252, 20, 101], [68, 34, 155], [244, 189, 220], [255, 55, 148],
    { distance: 3.55, height: 1.54, orbit: .35, lens: 40, fStop: 4, bloom: .07 }),
  district('relay-vault', 'Relay Vault', 'Fly down a winding signal conduit. Lime shutters travel through layers of graphite lattice.',
    { layout: 'vault', shape: 'octagon', cut: 'Shutter depth', burst: 'Tunnel bend' },
    [48, 53, 78], [206, 253, 12], [161, 181, 230], [166, 197, 255],
    { distance: 2.68, height: 0, orbit: 0, targetY: 1.1, lens: 24, fStop: 6, bloom: .083 }),
  {
    id: 'coal-bloom', label: 'Coal Bloom',
    description: 'Dark glass pods drift in a cloud. A light hops from pod to pod on the beat, trailing a comet tail, forking and flaring in clusters, while every beat sends a wave through the glass with the bass.',
    parts: [['coal', 'phasePod', {}, { albedo: [10, 16, 42], metallic: .23, roughness: .23, glow: 3.2 },
      ['core', 'swarm', 'lime', 'cobalt', 'violet', 'drive']]],
    chase: [{ per: 13, route: 'star', rate: 1, heads: 1, trail: 2.5, branch: .25, burst: .35, gain: 1.25, source: 'centre', wave: 1, reach: 1.9,
      falloff: .5, sparkle: .5, glass: .4, unlit: .12, own: .6 }, ['rate', 'trail', 'branch', 'wave']],
    camera: { distance: 3.87, height: .1, targetY: 1.1, lens: 36, orbit: -.13, fStop: 2.5, dolly: .12, bloom: .16 }, rim: [96, 104, 255],
  },
  {
    id: 'black-iris', label: 'Black Iris',
    description: 'Oil-film Goo peels between tapered chrome blades. The shutter opens under bass and streaks of blue light run along its lips.',
    parts: [['iris', 'orbitFold', { mode: 'blade', count: 9, radius: 117, curl: 0.54, peel: 0.12, speed: 0.3, charge: 0.21, tint: [55, 169, 255] },
      { ...silver, finish: 'iridescent', finishAmount: 0.34 }, ['curl', 'radius', 'peel', 'speed', 'drive', 'tint', 'charge']]],
    goo: { finish: 'iridescent', motion: 'vortex', count: 54, spread: 0.82, sizeMax: 0.135, sizeMin: 0.035,
      colorA: [85, 172, 255], colorB: [255, 179, 105], flatten: 0.44, stretch: 0.84, merge: 0.125, vortexWidth: 0.74, flow: 0.72, speed: 0.65 },
    camera: { distance: 2.88, height: 0.22, orbit: -0.13, lens: 46, bloom: 0.1, dolly: 0.19 }, rim: [122, 201, 255],
  },
  {
    id: 'vitreous', label: 'Vitreous',
    description: 'Blue enamel stretches across silver hooks on a pale sweep. Hot coral filaments thread the gaps.',
    parts: [
      ['hooks', 'orbitFold', { mode: 'blade', count: 7, radius: 92, curl: 1.24, peel: 0.36, tilt: 0.42, charge: 0.04 },
        silver, ['curl', 'radius', 'peel', 'speed', 'drive']],
      ['thread', 'orbitFold', { count: 11, span: 1.19, radius: 4, tilt: 0.92, charge: 0.82, tint: [255, 73, 23] },
        { albedo: [255, 92, 44], metallic: 0.16, roughness: 0.3, glow: 1.8 }, ['tint', 'charge']],
    ],
    goo: { finish: 'gloss', motion: 'tendrils', count: 96, colorA: [0, 50, 255], colorB: [5, 197, 254],
      spread: 0.93, sizeMin: 0.023, sizeMax: 0.114, stretch: 1.1, merge: 0.09, flatten: 0.36, tip: 0.065,
      flow: 1.2, splash: 3.1, background: 'sweep', backdrop: 1.4, backdropTop: [236, 241, 255], backdropLow: [178, 204, 236] },
    camera: { distance: 3.36, height: 0.3, lens: 38, bloom: 0.04, orbitSpeed: 0.12 }, rim: [227, 186, 255],
  },
  {
    id: 'nerve-garden', label: 'Nerve Garden',
    description: 'A silver drawing folds through a thicket of bone-white roots. Snare hits send thin glints along every contour.',
    parts: [
      ['wire', 'orbitFold', { count: 27, span: 1.04, radius: 5.5, curl: 0.68, peel: 0.42, speed: 0.26, charge: 0.74 },
        { ...silver, glow: 2.1 }, ['radius', 'peel', 'speed', 'drive', 'charge', 'tint']],
      ['fiber', 'orbitFold', { mode: 'roots', count: 810, span: 0.92, radius: 1.1, curl: 0.68, fracture: 0.61, speed: 0.26, tint: [182, 210, 114] },
        { albedo: [149, 154, 107], roughness: 0.51, metallic: 0.12, glow: 1.4 }, ['fracture', 'span']],
    ],
    camera: { distance: 4.02, height: 0.15, lens: 38, orbit: 0.05, bloom: 0.13, drift: 0.09 }, rim: [222, 251, 206],
  },
];

/** The two new series (material and phase), in plate order. */
export const SERIES_IDS = plates.map(p => p.id);

export function materialSeries(build: typeof buildGraph): GraphTemplate[] {
  return plates.map(({ id, label, description, parts, camera, rim, goo, floor, phase, chase }) => ({
    id, label, description, make: () => {
      const specs: Parameters<typeof build>[2] = [];
      const links: Parameters<typeof build>[3] = [];
      for (const [name, type, settings, material] of parts) {
        specs.push([name, type, settings], [name+'Finish', 'pbrMetal', material], [name+'Dress', 'dressForm']);
        links.push([name+'Finish', name+'Dress.material'], [name+'Dress', 'out.forms']);
        if (chase && name === parts[0][0]) {
          specs.push(['chase', 'glowChase', chase[0]]);
          links.push([name, 'chase.in'], ['chase', name+'Dress.in']);
        } else links.push([name, name+'Dress.in']);
      }
      if (phase) {
        specs.push(['geometry', 'phaseGeometry', { default: phase.shape }]);
        for (const [part] of parts) links.push(['geometry', part+'.geometry']);
        // Make the three passes one instrument, including during live modulation.
        const controls: [string, string, number, number, number][] = [
          ['span', 'Scale', 0.3, 2, 1], ['burst', phase.burst, 0, 1, 0.22], ['cut', phase.cut, 0, 1, phase.layout === 'estate' ? .42 : .54],
          ['gap', 'Spacing', 0, 0.8, 0.07], ['speed', 'Speed', -2, 2, 0.52], ['drive', 'Audio response', 0, 2, 0.85],
        ];
        for (const [key, name, min, max, value] of controls) {
          specs.push([key, 'expose', { name, group: ['speed', 'drive'].includes(key) ? 'Motion' : 'Shape', min, max, default: value }]);
          for (const [part] of parts) if (key !== 'gap' || part !== 'wire') links.push([key, part+'.'+key]);
        }
      }
      if (goo) {
        specs.push(['liquid', 'goo', { centerY: 1.04, centre: 'none', floor: false, roughness: 0.065, react: 0.88, ...goo }]);
        links.push(['liquid', 'out.goo']);
      }
      if (floor) {
        specs.push(['ground', 'stageSurface', { shape: 'plane', scaleX: 24, scaleZ: 24, roughness: 0.34, metallic: 0.13,
          albedo: phase?.ground ?? [8, 12, 14] }]);
        links.push(['ground', 'out.surfaces']);
      }
      specs.push(['key', 'spotlight', { x: -2.6, y: 4.3, z: 2.7, intensity: 1250, angle: 0.88, softness: 2.2 }],
        ['rim', 'rimLight', { color: rim, intensity: 1540 }],
        ['cam', 'camera', { targetY: 1.04, fStop: 3.8, focus: Math.hypot(Number(camera.distance), Number(camera.height)), ...camera }],
        ['sky', 'environment', { kind: 'studio', strips: 5, vignette: 0.25, streak: 0.002, caustics: 'off' }], ['out', 'output']);
      links.push(['key', 'out.lights'], ['rim', 'out.lights'], ['cam', 'out.camera'], ['sky', 'out.environment']);
      const graph = build(id, label, specs, links, description);
      for (const [name, , , , keys] of parts) {
        graph.nodes.find(n => n.id === name)!.layerControls = Object.fromEntries(keys.map(k => [k, { mode: 'pin' }]));
      }
      if (chase) graph.nodes.find(n => n.id === 'chase')!.layerControls = Object.fromEntries(chase[1].map(k => [k, { mode: 'pin' }]));
      return graph;
    },
  }));
}

