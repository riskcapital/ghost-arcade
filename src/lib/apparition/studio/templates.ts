/**
 * Starting graphs for Apparition Studio, and the auto-layout used for
 * graphs that arrive without positions (from the copilot).
 */
import { inkDefs } from '../../forge/ink';
import { INK_BRANCHES } from './inkNodes';
import { PARTICLE_LOOKS } from './particleTemplates';
import { textileSeries } from './textiles';
import { studySeries } from './fieldStudies';
import { materialSeries } from './materialSeries';
import { visualV3Series, VISUAL_V3_IDS } from './visualV3Showcases';
import { cityscapes } from './cityscape';
import { type ApparitionGraph, type GraphNode, type GraphWire, type ParamValue } from './graph';
import { mercurialDef, mercurialLooks, SPECIES_OPTIONS } from '../../forge/mercurial';
import { NODE_BY_TYPE, defaultValues, inputPins } from './nodes';

type Spec = [id: string, type: string, values?: Record<string, ParamValue>];
type Link = [from: string, to: string];

/** Build a graph from `[id, type, values]` nodes and `'node.port' → 'node.port'` links. */
export function buildGraph(id: string, label: string, specs: Spec[], links: Link[], description?: string): ApparitionGraph {
  const nodes: GraphNode[] = specs.map(([nid, type, values]) => {
    const def = NODE_BY_TYPE.get(type);
    return { id: nid, type, x: 0, y: 0, values: { ...(def ? defaultValues(def) : {}), ...(values ?? {}) } };
  });
  const wires: GraphWire[] = links.map(([a, b], i) => {
    const [fn, fp] = a.split('.');
    const [tn, tp] = b.split('.');
    return { id: `w${(i + 1).toString(36)}`, from: { node: fn, port: fp ?? 'out' }, to: { node: tn, port: tp } };
  });
  return layoutGraph({ version: 1, id, label, description, nodes, wires });
}

export function nodeHeight(n: GraphNode): number {
  const def = NODE_BY_TYPE.get(n.type);
  return 36 + (def ? inputPins(def).length + def.outputs.length : 0) * 19;
}

/** Columns by depth from the output, rows in order: a readable left-to-right flow. */
export function layoutGraph(graph: ApparitionGraph): ApparitionGraph {
  const depth = new Map<string, number>();
  const out = graph.nodes.find((n) => n.type === 'output');
  const walk = (id: string, d: number, seen: Set<string>) => {
    if (seen.has(id)) return;
    seen.add(id);
    depth.set(id, Math.max(depth.get(id) ?? 0, d));
    for (const w of graph.wires) if (w.to.node === id) walk(w.from.node, d + 1, seen);
    seen.delete(id);
  };
  if (out) walk(out.id, 0, new Set());
  const maxDepth = Math.max(0, ...depth.values());
  const rows = new Map<number, number>();
  for (const n of graph.nodes) {
    const d = depth.get(n.id) ?? maxDepth + 1;
    const col = maxDepth + 1 - d;
    const row = rows.get(col) ?? 0;
    rows.set(col, row + nodeHeight(n) + 26);
    n.x = 40 + col * 250;
    n.y = 40 + row;
  }
  const tallest = Math.max(0, ...rows.values());
  for (const n of graph.nodes) {
    const col = maxDepth + 1 - (depth.get(n.id) ?? maxDepth + 1);
    n.y += (tallest - rows.get(col)!) / 2;
  }
  return graph;
}

/**
 * A starting point. `make()` returns the template's own fixed id; the
 * Studio gives every new creation a unique id (document.ts creationId)
 * before anything can be saved, so two creations never share files.
 */
export interface GraphTemplate {
  id: string;
  label: string;
  description: string;
  make: () => ApparitionGraph;
}

/** Expand the active Specter or a generated population into ordinary editable nodes.
 * Absent populations are omitted, so pulling a cable never restores a preset count. */
export function worldGraph(id: string, label: string, values: Record<string, unknown>): ApparitionGraph {
  const p: Record<string, unknown> = { ...mercurialDef.defaultParams, ...values };
  const specs: Spec[] = [];
  const links: Link[] = [];
  const part = (type: string, to: string, overrides: Record<string, ParamValue> = {}) => {
    const params = NODE_BY_TYPE.get(type)!.params;
    const settings = Object.fromEntries(params.flatMap(({ key }) =>
      typeof p[key] === 'number' ? [[key, p[key]]] : []));
    specs.push([type, type, { ...settings, ...overrides }]);
    links.push([type, to]);
  };
  if (Number(p.mirrors) > 0) part('mercury', 'world.mercury');
  if (Number(p.medusae) > 0) {
    part('tendrils', 'creatures.tendrils');
    part('creatures', 'world.creatures', { species: String(Math.max(0, SPECIES_OPTIONS.findIndex(s => s.value === p.species))) });
  }
  if (Number(p.crystals) > 0) part('relics', 'world.relics');
  if (p.garden && Number(p.plants) > 0) part('garden', 'world.garden');
  part('palette', 'world.palette');
  part('response', 'world.response');
  part('flight', 'world.flight', {
    flightMode: p.flightMode === 'free' ? '1' : p.flightMode === 'recall' ? '2' : '0',
    recallSlot: String(p.recallSlot ?? '0'),
  });
  part('coating', 'world.coating', Object.fromEntries(NODE_BY_TYPE.get('coating')!.params
    .map(({ key, default: fallback }) => [key, (p[key] ?? fallback) as ParamValue])));
  part('world', 'out.pelagic', { space: p.world === 'space' ? '1' : '0' });
  if (Number(p.rays) > 0) part('school', 'out.school');
  if (Number(p.grains) > 0) part('plankton', 'out.plankton', { flow: Number(p.current), size: Number(p.grainSize) });
  if (Number(p.spores) > 0) part('thermocline', 'out.thermocline', { gain: Number(p.spores) });
  part('smoke', 'out.smoke', { haze: Number(p.fog) });
  if (p.smokeEnabled) part('fluidSmoke', 'out.fluid', {
    density: Number(p.smokeDensity), lift: Number(p.smokeLift), swirl: Number(p.smokeSwirl), smokeTint: p.smokeTint as [number, number, number],
  });
  specs.push(['out', 'output']);
  return buildGraph(id, label, specs, links);
}

const worldTemplates: GraphTemplate[] = mercurialLooks.slice(0, 6).map(look => ({
  id: look.id, label: look.label,
  description: (look.params.world === 'space' ? 'Outer space' : 'Underwater') + ' · ' +
    [look.params.mirrors && 'mercury', look.params.medusae && 'tendrils', look.params.garden && 'garden',
      look.params.crystals && 'relics', look.params.rays && 'school'].filter(Boolean).join(' · '),
  make: () => worldGraph(look.id, look.label, look.params),
}));

/** Goo: stylised zero-gravity liquid round a center object (a porcelain sphere unless set), over a glossy floor. */
function gooGraph(id: string, label: string, look: Record<string, ParamValue>) {
  return buildGraph(id, label, [
    ['goo', 'goo', { centre: 'sphere', centreSize: 0.35, centreHeight: -0.1, centreSpin: 0, ...look }],
    ['floor', 'stageSurface', { shape: 'plane', y: 0, scaleX: 24, scaleY: 1, scaleZ: 24, albedo: [14, 15, 19], metallic: 0.2, roughness: 0.1, clearcoat: 0.95 }],
    ['key', 'spotlight', { x: -2.2, y: 4.2, z: 2.4, intensity: 1600 }],
    ['rim', 'rimLight', { color: [150, 190, 255], intensity: 1800 }],
    ['cam', 'camera', { distance: 4.2, height: 0.35, targetY: 1.1, lens: 40, bloom: 0.07, orbitSpeed: 0.08 }],
    ['out', 'output'],
  ], [['goo', 'out.goo'], ['floor', 'out.surfaces'], ['key', 'out.lights'], ['rim', 'out.lights'], ['cam', 'out.camera']]);
}

/** Goo Specters: each a full scene. */
const GOO_SPECTERS: GraphTemplate[] = [
  {
    id: 'goo-reliquary', label: 'Rose Gold Reliquary',
    description: 'Molten gold tendrils reach out of a pleated rose-satin relic and draw back, through pink haze, on a pale studio sweep.',
    make: () => buildGraph('rose-gold-reliquary', 'Rose Gold Reliquary', [
      ['relic', 'faultSlabs', { silhouette: 'obelisk', rings: 12, lanes: 9, radiusM: 0.26, height: 1.15, depth: 0.08, gap: 0.006, stagger: 0.7 }],
      ['satin', 'pbrMetal', { albedo: [214, 150, 160], metallic: 0.35, roughness: 0.3, clearcoat: 0.85 }],
      ['gold', 'goo', { finish: 'chrome', motion: 'tendrils', colorA: [255, 172, 64], colorB: [226, 122, 52], count: 200, sizeMin: 0.012, sizeMax: 0.03, tip: 0.12,
        stretch: 0.5, merge: 0.035, spread: 1.35, centerY: 0.95, flow: 1.5, wobble: 0.3, roughness: 0.05, floor: false,
        background: 'sweep', backdrop: 1, backdropTop: [238, 232, 230], backdropLow: [196, 186, 188] }],
      ['air', 'fluidSmoke', { density: 0.3, swirl: 0.9, smokeTint: [240, 190, 215] }],
      ['key', 'spotlight', { x: -2, y: 3.8, z: 2.6, color: [255, 236, 220], intensity: 1500 }],
      ['rim', 'rimLight', { color: [255, 190, 210], intensity: 1700 }],
      ['cam', 'camera', { distance: 4.0, height: 1.05, targetY: 0.95, lens: 50, bloom: 0.05, orbitSpeed: 0.06 }],
      ['out', 'output'],
    ], [['relic', 'out.meshA'], ['satin', 'out.materialA'], ['gold', 'out.goo'], ['air', 'out.fluid'], ['key', 'out.lights'], ['rim', 'out.lights'], ['cam', 'out.camera']]),
  },
  {
    id: 'goo-paint-splash', label: 'Paint Splash',
    description: 'Thick orange paint splashes in sheets and drops, bursting on every kick, over a plum sweep.',
    make: () => buildGraph('paint-splash', 'Paint Splash', [
      ['paint', 'goo', { finish: 'gloss', motion: 'tendrils', colorA: [255, 92, 18], colorB: [255, 120, 28], swirl: 0.15, count: 150, sizeMin: 0.025, sizeMax: 0.07,
        flatten: 0.45, merge: 0.07, stretch: 0.6, tip: 0.35, flow: 2.2, speed: 1.3, spread: 1.6, centerY: 1.1, splash: 6, react: 1.2, roughness: 0.05, floor: false,
        background: 'sweep', backdrop: 1, backdropTop: [120, 44, 80], backdropLow: [44, 14, 38] }],
      ['key', 'spotlight', { x: -2.4, y: 3.6, z: 2.6, intensity: 1700 }],
      ['rim', 'rimLight', { color: [255, 170, 200], intensity: 1500 }],
      ['cam', 'camera', { distance: 4.4, height: 1.2, targetY: 1.1, lens: 40, bloom: 0.04, orbitSpeed: 0.05 }],
      ['out', 'output'],
    ], [['paint', 'out.goo'], ['key', 'out.lights'], ['rim', 'out.lights'], ['cam', 'out.camera']]),
  },
  {
    id: 'goo-pastel-vortex', label: 'Pastel Vortex',
    description: 'Cream ribbons twist up a vortex carrying teal, copper and gold beads, on a pale blue sweep.',
    make: () => buildGraph('pastel-vortex', 'Pastel Vortex', [
      ['cream', 'goo', { finish: 'milk', motion: 'vortex', colorA: [246, 230, 216], colorB: [236, 176, 152], swirl: 0.5, count: 130, sizeMin: 0.015, sizeMax: 0.045,
        flatten: 0.8, merge: 0.05, stretch: 0.9, tip: 0.3, flow: 0.7, spread: 1.1, centerY: 1.15, wobble: 0.3, floor: false,
        beads: 0.3, beadMetal: 0.45, beadColor: [118, 198, 214], roughness: 0.12,
        background: 'sweep', backdrop: 1, backdropTop: [196, 214, 230], backdropLow: [118, 146, 172] }],
      ['key', 'spotlight', { x: -2.2, y: 4, z: 2.4, color: [255, 244, 232], intensity: 1500 }],
      ['rim', 'rimLight', { color: [190, 220, 255], intensity: 1500 }],
      ['cam', 'camera', { distance: 5.6, height: 1.6, targetY: 1.15, lens: 40, bloom: 0.04, orbitSpeed: 0.07 }],
      ['out', 'output'],
    ], [['cream', 'out.goo'], ['key', 'out.lights'], ['rim', 'out.lights'], ['cam', 'out.camera']]),
  },
];

/** The Goo pack: the same goo in five finishes. */
const GOO_TEMPLATES: GraphTemplate[] = [
  { id: 'goo-milk', label: 'Zero-G Milk', description: 'Pink and blue milk drifting in zero gravity, stringing out and splashing round a porcelain sphere.',
    make: () => gooGraph('zero-g-milk', 'Zero-G Milk', { finish: 'milk' }) },
  { id: 'goo-chrome', label: 'Chrome Goo', description: 'Liquid chrome that clumps, splits and re-merges in mid-air.',
    make: () => gooGraph('chrome-goo', 'Chrome Goo', { finish: 'chrome', colorA: [230, 236, 255], colorB: [255, 190, 230], roughness: 0.04, stretch: 0.5, centre: 'none' }) },
  { id: 'goo-iridescent', label: 'Iridescent Goo', description: 'Oil-slick goo whose colour turns with the angle as it flows.',
    make: () => gooGraph('iridescent-goo', 'Iridescent Goo', { finish: 'iridescent', count: 96, flow: 1.6, merge: 0.16 }) },
  { id: 'goo-glass', label: 'Glass Goo', description: 'Clear liquid glass that bends the stage behind it, tinted pink and blue.',
    make: () => gooGraph('glass-goo', 'Glass Goo', { finish: 'glass', sizeMax: 0.3, merge: 0.18, stretch: 0.25 }) },
  { id: 'goo-glow', label: 'Glow Goo', description: 'Neon goo lit from within, bursting on every kick.',
    make: () => gooGraph('glow-goo', 'Glow Goo', { finish: 'glow', glow: 3, splash: 5, react: 1.2, centreFinish: 'lacquer' }) },
];

/**
 * Block Passages: endless corridors of blocks flowing toward the camera, with
 * a seam of light running through them. Every key setting is a layer control
 * (shape, motion, colour, material, light), and the Sky & Optics node adds the
 * mirror room, so the finish, reflections and background are on the layer too.
 */
interface PassageLook {
  pattern: 'suture' | 'faultChoir' | 'vesper';
  rings: number;
  variety: number;
  glow: [number, number, number];
  albedo: [number, number, number];
  metallic: number;
  camHeight: number;
  /** Where the mirror room's floor and ceiling sit when they are turned on. */
  room: [number, number];
}

function passageGraph(id: string, label: string, description: string, look: PassageLook): ApparitionGraph {
  const g = buildGraph(id, label, [
    ['blocks', 'expose', { name: 'Blocks', group: 'Shape', min: 0.05, max: 1, default: 1 }],
    ['size', 'expose', { name: 'Block size', group: 'Shape', min: 0.25, max: 2, default: 1 }],
    ['variety', 'expose', { name: 'Size variety', group: 'Shape', min: 0, max: 1, default: look.variety }],
    ['spacing', 'expose', { name: 'Spacing', group: 'Shape', min: 0.6, max: 2.5, default: 1 }],
    ['travel', 'expose', { name: 'Travel speed', group: 'Motion', min: 0, max: 4, default: 1.32 }],
    ['speed', 'expose', { name: 'Motion speed', group: 'Motion', min: 0, max: 3, default: 1 }],
    ['fold', 'expose', { name: 'Fold', group: 'Motion', min: 0, max: 1.65, default: 0.92 }],
    ['pulse', 'expose', { name: 'Beat response', group: 'Motion', min: 0, max: 2, default: 1 }],
    ['surface', 'colorControl', { name: 'Surface color', group: 'Color', default: look.albedo }],
    ['seam', 'colorControl', { name: 'Glow color', group: 'Color', default: look.glow }],
    ['glow', 'expose', { name: 'Glow', group: 'Color', min: 0, max: 3, default: 1 }],
    ['rough', 'expose', { name: 'Roughness', group: 'Material', min: 0.02, max: 1, default: 0.27 }],
    ['metal', 'expose', { name: 'Metallic', group: 'Material', min: 0, max: 1, default: look.metallic }],
    ['coat', 'expose', { name: 'Clear coat', group: 'Material', min: 0, max: 1, default: 0.3 }],
    ['keyPower', 'expose', { name: 'Key light', group: 'Lighting', min: 0, max: 4000, default: 1250 }],
    ['rimPower', 'expose', { name: 'Rim light', group: 'Lighting', min: 0, max: 6000, default: 2250 }],
    ['passage', 'blockPassage', { pattern: look.pattern, rings: look.rings, variety: look.variety, glowColor: look.glow }],
    ['stone', 'pbrMetal', { albedo: look.albedo, metallic: look.metallic, roughness: 0.27, clearcoat: 0.3, glow: 3 }],
    ['key', 'spotlight', { x: -1, y: 4, z: 3, color: [235, 245, 255], intensity: 1250, angle: 1.2, softness: 1.4 }],
    ['rim', 'spotlight', { x: 1.6, y: 1.8, z: -5, color: look.glow, intensity: 2250, angle: 1.3, softness: 1.4 }],
    ['cam', 'camera', { orbit: 0, distance: 3, height: look.camHeight, targetY: 1, lens: 24, focus: 5, fStop: 5, bloom: 0.12, exposure: 1, orbitSpeed: 0 }],
    ['fog', 'smoke', { haze: 0.04 }],
    // The default studio, plus the mirror room (off until it is turned on).
    ['sky', 'environment', { kind: 'studio', azimuth: 1.12, elevation: 0.35, sunIntensity: 40, strips: 6, ssr: 0, taa: false, caustics: 'off',
      streak: 0.002, dispersion: 0.001, vignette: 0.32, shutter: 0, mirrorRoom: true, mirrorFloor: 'off', mirrorCeiling: false, mirrorLow: look.room[0], mirrorHigh: look.room[1] }],
    ['out', 'output'],
  ], [
    ['blocks', 'passage.blocks'], ['size', 'passage.size'], ['variety', 'passage.variety'], ['spacing', 'passage.spacing'],
    ['travel', 'passage.travel'], ['speed', 'passage.speed'], ['fold', 'passage.fold'], ['pulse', 'passage.pulse'],
    ['seam', 'passage.glowColor'], ['glow', 'passage.glow'],
    ['surface', 'stone.albedo'], ['rough', 'stone.roughness'], ['metal', 'stone.metallic'], ['coat', 'stone.clearcoat'],
    ['keyPower', 'key.intensity'], ['rimPower', 'rim.intensity'],
    ['passage', 'out.meshA'], ['stone', 'out.materialA'], ['key', 'out.lights'], ['rim', 'out.lights'],
    ['cam', 'out.camera'], ['fog', 'out.smoke'], ['sky', 'out.environment'],
  ], description);
  return g;
}

const PASSAGE_SPECTERS: GraphTemplate[] = [
  { id: 'geo-suture', label: 'Suture', description: 'A ring of stone blocks flows toward you, a narrow seam of red light running through the masonry.',
    make: () => passageGraph('geo-suture', 'Suture', 'A ring of stone blocks flows toward you, a narrow seam of red light running through the masonry.',
      { pattern: 'suture', rings: 64, variety: 0.33, glow: [255, 48, 12], albedo: [215, 225, 230], metallic: 0.31, camHeight: 0, room: [-0.4, 3.6] }) },
  { id: 'geo-fault-choir', label: 'Fault Choir', description: 'Terraced columns rise on either side of a moving fault lit in sea green.',
    make: () => passageGraph('geo-fault-choir', 'Fault Choir', 'Terraced columns rise on either side of a moving fault lit in sea green.',
      { pattern: 'faultChoir', rings: 60, variety: 0.15, glow: [22, 255, 203], albedo: [155, 186, 214], metallic: 0.31, camHeight: 1.22, room: [-1.5, 3.5] }) },
  { id: 'geo-vesper', label: 'Vesper', description: 'Two banks of bronze fins hinge open into amber light as the corridor flows past.',
    make: () => passageGraph('geo-vesper', 'Vesper', 'Two banks of bronze fins hinge open into amber light as the corridor flows past.',
      { pattern: 'vesper', rings: 64, variety: 0, glow: [255, 118, 20], albedo: [238, 195, 150], metallic: 0.8, camHeight: 0, room: [-0.5, 3.6] }) },
];

/** Key, label and description of each look ("Start from", Random). */
export const PARTICLE_LABELS: Array<[string, string, string]> = [
  ['pigment', 'Pigment', 'Two million grains of marbled dye folded by a slow flow, shadowing themselves like matter.'],
  ['murmuration', 'Mercury Murmuration', 'A vast flock of mirror beads folding over itself, reflecting each other in traced rays.'],
  ['glass', 'Glass Vortex', 'Glass cubes rising in a vortex on black under one hard spot, their shadows letting light through.'],
  ['atoms', 'Atoms', 'A hero atom at the lens and two receding: glossy nuclei, ring electrons, orbital clouds and a fine web.'],
  ['constellation', 'Constellation', 'A slowly turning knot-shaped lattice: nodes, nearest-neighbour lines and small solids in shallow focus.'],
  ['innerLight', 'Inner Light', 'A dense cloud lit only from inside by glowing cores: their light scatters out between the grains.'],
  ['born', 'Born from a Layer', "Another layer's picture as a lit relief of grains, sweeping into a globe. Pick the layer on the layer."],
  ['dancer', 'Dancer', 'A recorded dancer made of particles, locked to the beat. Pick the dancer and where it stands on the layer.'],
];

export function inkGraph(id: string, values: Record<string, unknown> = {}): ApparitionGraph {
  const def = inkDefs.find(d => d.id === id);
  if (!def) throw new Error('Unknown Ink world ' + id);
  const settings = { ...def.defaultParams, ...values };
  const specs: Spec[] = [];
  const links: Link[] = [];
  for (const type of ['inkPlate', ...INK_BRANCHES.map(b => b.type)]) {
    const fields = NODE_BY_TYPE.get(type)!.params.filter(p => def.paramSchema.some(c => c.key === p.key));
    if (!fields.length) continue;
    const props = Object.fromEntries(fields.map(p => [p.key, settings[p.key] as ParamValue]));
    if (type === 'inkPlate') {
      specs.push(['plate', type, { ...props, sceneId: id }]);
      links.push(['plate', 'out.ink']);
    } else {
      specs.push([type, type, props]);
      links.push([type, 'plate.' + type]);
    }
  }
  specs.push(['out', 'output']);
  return buildGraph('ink-' + id.slice(6), def.label + ' Remix', specs, links, def.description);
}

const materials = materialSeries(buildGraph);
const showcasesV3 = visualV3Series(buildGraph);
const textiles = textileSeries(buildGraph);
const studies = studySeries(buildGraph);
export const GRAPH_TEMPLATES: GraphTemplate[] = [
  {
    id: 'halo', label: 'Anchored Halo', description: 'Ribbons rooted on the glass core, curling outward with the bass.',
    make: () => buildGraph('anchored-halo', 'Anchored Halo', [
      ['ribbons', 'ribbonArray', { count: 160, layout: 'sphere', spread: 0.62, length: 0.85, radius: 4, flat: 0.7 }],
      ['glass', 'glassCore', { core: 'lattice' }],
      ['anchor', 'anchor'],
      ['curl', 'curl', { amount: 0.07 }],
      ['twist', 'twist', { amount: 0.8 }],
      ['taper', 'taper', { tip: 0.2 }],
      ['pulse', 'glowPulse'],
      ['burst', 'kickBurst', { amount: 0.08 }],
      ['bands', 'audioBands'],
      ['twistCtl', 'expose', { name: 'Twist', group: 'Shape', min: -3, max: 3, default: 0.8 }],
      ['tint', 'colorControl', { name: 'Filament', group: 'Color', default: [255, 170, 60] }],
      ['metal', 'pbrMetal', { albedo: [184, 188, 196], roughness: 0.09, glow: 5 }],
      ['key', 'spotlight'],
      ['rim', 'rimLight'],
      ['cam', 'camera'],
      ['haze', 'smoke'],
      ['out', 'output'],
    ], [
      ['ribbons', 'anchor.in'], ['glass.field', 'anchor.field'], ['anchor', 'curl.in'], ['bands.bass', 'curl.amount'],
      ['curl', 'twist.in'], ['twistCtl', 'twist.amount'], ['twist', 'taper.in'], ['taper', 'pulse.in'], ['tint', 'pulse.color'],
      ['pulse', 'burst.in'], ['burst', 'out.meshA'], ['metal', 'out.materialA'], ['glass', 'out.glass'],
      ['key', 'out.lights'], ['rim', 'out.lights'], ['cam', 'out.camera'], ['haze', 'out.smoke'],
    ], 'Ribbons rooted on the glass core, curling outward with the bass.'),
  },
  {
    id: 'wall', label: 'Parting Wall', description: 'A brick wall that ripples and parts around a sphere swinging through it.',
    make: () => buildGraph('parting-wall', 'Parting Wall', [
      ['bricks', 'blockGrid', { columns: 30, rows: 20 }],
      ['wave', 'radialWave', { amplitude: 0.06 }],
      ['ball', 'sdfShape', { shape: 'sphere', size: 0.45, y: 1 }],
      ['swing', 'lfo', { rate: 0.12, depth: 1.4 }],
      ['repel', 'fieldRepel', { strength: 0.4 }],
      ['glow', 'emissionTint', { color: [255, 96, 30], amount: 0.0 }],
      ['kick', 'kickSnare'],
      ['stone', 'pbrMetal', { albedo: [82, 77, 74], metallic: 0.1, roughness: 0.55, clearcoat: 0.1, glow: 8 }],
      ['key', 'spotlight', { x: -2.5, y: 3.2, z: 2.8, intensity: 1400, angle: 0.6 }],
      ['cam', 'camera', { distance: 4.2, height: 0.4, targetY: 1.05, lens: 40, focus: 4.2, fStop: 5.6 }],
      ['out', 'output'],
    ], [
      ['bricks', 'wave.in'], ['wave', 'repel.in'], ['ball', 'repel.field'], ['swing', 'ball.x'], ['repel', 'glow.in'], ['kick.kick', 'glow.amount'],
      ['glow', 'out.meshA'], ['stone', 'out.materialA'], ['key', 'out.lights'], ['cam', 'out.camera'],
    ], 'A brick wall that ripples and parts around a sphere swinging through it.'),
  },
  {
    id: 'garden', label: 'Hanging Garden', description: 'Cables slung across the stage, ringing in harmonics with the music.',
    make: () => buildGraph('hanging-garden', 'Hanging Garden', [
      ['cables', 'catenary', { count: 60 }],
      ['ring', 'standingWave', { mode: 3, amplitude: 0.03 }],
      ['level', 'audioBands', { gain: 1.5 }],
      ['amp', 'math', { op: 'multiply', b: 0.08 }],
      ['pulse', 'glowPulse', { color: [120, 220, 255] }],
      ['orbs', 'mirrorOrbs', { count: 18 }],
      ['steel', 'pbrMetal', { albedo: [200, 206, 214], roughness: 0.12 }],
      ['chrome', 'pbrMetal', { albedo: [240, 240, 244], roughness: 0.03, clearcoat: 0.8, glow: 1 }],
      ['key', 'spotlight'],
      ['cam', 'camera', { height: 0.6, targetY: 1.2 }],
      ['haze', 'smoke', { haze: 0.02 }],
      ['out', 'output'],
    ], [
      ['cables', 'ring.in'], ['level.level', 'amp.a'], ['amp', 'ring.amplitude'], ['ring', 'pulse.in'], ['pulse', 'out.meshA'],
      ['steel', 'out.materialA'], ['orbs', 'out.meshB'], ['chrome', 'out.materialB'], ['key', 'out.lights'], ['cam', 'out.camera'], ['haze', 'out.smoke'],
    ], 'Cables slung across the stage, ringing in harmonics with the music.'),
  },
  ...worldTemplates,
  {
    id: 'pelagic', label: 'Pelagic Observatory', description: 'Frame a living ocean through a constellation of mirror beads.',
    make: () => buildGraph('pelagic-observatory','Pelagic Observatory',[
      ['beads','mirrorOrbs',{count:12}],['chrome','pbrMetal',{roughness:0.07,metallic:1}],
      ['life','pelagic'],['school','school'],['snow','plankton'],['spores','thermocline'],
      ['air','fluidSmoke',{density:0.18,swirl:0.8}],['cam','camera',{height:0.4,targetY:1.7,distance:8,lens:31,focus:7.5,bloom:0.08}],
      ['key','spotlight'],['rim','rimLight'],['out','output'],
    ],[['beads','out.meshA'],['chrome','out.materialA'],['life','out.pelagic'],['school','out.school'],
      ['snow','out.plankton'],['spores','out.thermocline'],['air','out.fluid'],['cam','out.camera'],
      ['key','out.lights'],['rim','out.lights']]),
  },
  {
    id: 'attractor-loom', label: 'Strange Attractor', description: 'Live GPU Aizawa chaotic trajectories with cosine iridescence, orbiting SDF probe, and particle nebula.',
    make: () => buildGraph('strange-attractor', 'Strange Attractor', [
      ['attr', 'attractor', { system: 'aizawa', count: 84, scale: 1.05, radius: 5.5, flat: 0.35 }],
      ['noise', 'noiseDisplace', { amount: 0.06, scale: 1.8, speed: 0.4 }],
      ['glowA', 'glowPulse', { speed: 0.32, sharpness: 16, gain: 1.25 }],
      ['matA', 'pbrMetal', { albedo: [215, 224, 240], metallic: 0.92, roughness: 0.08, clearcoat: 0.8, glow: 6, finish: 'iridescent', finishAmount: 0.72 }],
      ['sdf', 'sdfShape', { shape: 'torus', size: 0.95, y: 0.95 }],
      ['warp', 'sdfWarp', { mode: 'polar', folds: 6, speed: 0.35 }],
      ['shards', 'sdfScatter', { count: 240, spread: 1.25, size: 0.055, thickness: 0.22 }],
      ['probe', 'fieldProbe', { sharpness: 4.5 }],
      ['tintB', 'emissionTint', { amount: 0.5 }],
      ['matB', 'pbrMetal', { albedo: [195, 220, 245], metallic: 0.85, roughness: 0.1, clearcoat: 0.85, glow: 5, finish: 'mercury', finishAmount: 0.65 }],
      ['bands', 'audioBands', { gain: 1.2 }],
      ['coords', 'strandCoords'],
      ['pal', 'colorPalette', { palette: 'bioluminescent', cycles: 1.2, gain: 1.2 }],
      ['swarm', 'particleSwarm', { count: 160000, flow: 0.35, color: [155, 220, 255] }],
      ['floor', 'stageSurface', { shape: 'plane', y: 0, scaleX: 28, scaleY: 1, scaleZ: 28, albedo: [14, 16, 20], metallic: 0.25, roughness: 0.07, clearcoat: 0.95 }],
      ['env', 'environment', { kind: 'studio', ssr: 0.9, taa: true, caustics: 'off', streak: 0.014 }],
      ['key', 'spotlight', { x: -2.4, y: 4.2, z: 2.2, color: [255, 228, 196], intensity: 1900, gobo: 0.55, goboScale: 3.0 }],
      ['rim', 'rimLight', { color: [110, 210, 255], intensity: 2100 }],
      ['cam', 'camera', { distance: 3.6, height: 0.45, targetY: 0.95, lens: 40, fStop: 2.6, bloom: 0.09, orbitSpeed: 0.16, dolly: 0.25 }],
      ['out', 'output'],
    ], [
      ['attr', 'noise.in'], ['bands.mid', 'noise.amount'], ['noise', 'glowA.in'],
      ['coords.along', 'pal.input'], ['pal', 'glowA.color'], ['glowA', 'out.meshA'], ['matA', 'out.materialA'],
      ['sdf', 'warp.in'], ['warp', 'shards.field'], ['warp', 'probe.field'],
      ['shards', 'tintB.in'], ['pal', 'tintB.color'], ['probe.proximity', 'tintB.amount'], ['tintB', 'out.meshB'], ['matB', 'out.materialB'],
      ['swarm', 'out.particles'], ['floor', 'out.surfaces'], ['env', 'out.environment'],
      ['key', 'out.lights'], ['rim', 'out.lights'], ['cam', 'out.camera'],
    ], 'Live GPU Aizawa strange attractor with polar-warped SDF crystal scatter and mirror floor.'),
  },
  {
    id: 'silver-spillway', label: 'Silver Spillway', description: 'Three mirror streams meet on a porcelain pearl over terraced basalt spillways.',
    make: () => buildGraph('silver-spillway', 'Silver Spillway', [
      ['matter', 'matterSystem', { preset: 'gold-pour', style: 'mercury', nozzleX: -0.34, nozzleY: 2.08, jetX: 0.86,
        jetY: -1.55, jetRadius: 0.054, bFlow: 0.85, cFlow: 0.55, foam: 0, spray: 0.6, drips: 0.9, adhesion: 4, cohesion: 1.3, simSpeed: 1.55, pour: 1.1, backdrop: 'black' }],
      ['pearl', 'stageSurface', { shape: 'sphere', y: 1.03, scaleX: 0.39, scaleY: 0.32, scaleZ: 0.39,
        albedo: [224, 218, 205], metallic: 0, roughness: 0.22 }],
      ['steps', 'monolithArray', { layout: 'terrace', count: 72, radiusM: 0.76, height: 0.64, thickness: 0.104, twist: 0.12, wave: 0.12 }],
      ['basalt', 'pbrMetal', { albedo: [38, 42, 54], metallic: 0.42, roughness: 0.23, clearcoat: 0.8, finish: 'wet-rock' }],
      ['env', 'environment', { kind: 'studio', strips: 9, ssr: 0.95, taa: true, sunIntensity: 52, streak: 0.004 }],
      ['key', 'spotlight', { x: -1.7, y: 3.2, z: 1.8, intensity: 1100, color: [255, 193, 126] }],
      ['rim', 'rimLight', { color: [87, 184, 255], intensity: 1600 }],
      ['cam', 'camera', { targetY: 1, distance: 3.25, height: 0.52, lens: 37, fStop: 3.2, bloom: 0.05 }],
      ['out', 'output'],
    ], [
      ['matter', 'out.matter'], ['pearl', 'out.surfaces'], ['steps', 'out.meshA'], ['basalt', 'out.materialA'],
      ['env', 'out.environment'], ['key', 'out.lights'], ['rim', 'out.lights'], ['cam', 'out.camera'],
    ], 'Steer the jet from above. Reverse gravity or drive Splash impulse from a kick.'),
  },
  {
    id: 'alchemical-sanctuary', label: 'Alchemical Sanctuary', description: 'Molten liquid pour inside a braided torus-knot sanctuary with dusk sky, caustics, and XPBD velvet veil.',
    make: () => buildGraph('alchemical-sanctuary', 'Alchemical Sanctuary', [
      ['matter', 'matterSystem', { preset: 'gold-over-glass', pour: 1.25, deform: 0.25, goo: 1.15, backdrop: 'black' }],
      ['knot', 'torusKnot', { count: 36, p: 3, q: 5, major: 1.1, minor: 0.28, radius: 7.5, flat: 0.45 }],
      ['vortex', 'vortex', { swirl: 1.4, pull: 0.1, lift: 0.18, speed: 0.35 }],
      ['glow', 'glowPulse', { speed: 0.28, gain: 1.0 }],
      ['matA', 'pbrMetal', { albedo: [232, 216, 186], metallic: 0.95, roughness: 0.08, clearcoat: 0.8, glow: 5, finish: 'brushed', finishAmount: 0.6 }],
      ['cloth', 'clothSheet', { x: 0, y: 2.5, z: -0.95, width: 2.6, drop: 2.2, pin: 'corners', windZ: 0.65, albedo: [168, 32, 48], sss: 0.55, finish: 'velvet' }],
      ['monos', 'monolithArray', { layout: 'ring', count: 36, radiusM: 1.75, height: 1.1, thickness: 0.08, wave: 0.3 }],
      ['matB', 'pbrMetal', { albedo: [68, 66, 72], metallic: 0.2, roughness: 0.28, clearcoat: 0.7, glow: 2, finish: 'wet-rock', finishAmount: 0.55 }],
      ['coords', 'strandCoords'],
      ['pal', 'colorPalette', { palette: 'obsidian-gold', cycles: 1.1, gain: 1.15 }],
      ['env', 'environment', { kind: 'dusk', azimuth: 1.2, elevation: 0.22, sunIntensity: 220, strips: 10, ssr: 0.9, taa: true, caustics: 'auto', causticStrength: 1.5, streak: 0.01 }],
      ['key', 'spotlight', { x: -2.4, y: 4.4, z: 2.4, color: [255, 224, 180], intensity: 2200, gobo: 0.5, goboScale: 2.8 }],
      ['rim', 'rimLight', { color: [142, 206, 255], intensity: 2000 }],
      ['cam', 'camera', { distance: 3.7, height: 0.5, targetY: 0.95, lens: 42, fStop: 2.8, bloom: 0.07, orbitSpeed: 0.14, dolly: 0.22 }],
      ['out', 'output'],
    ], [
      ['knot', 'vortex.in'], ['vortex', 'glow.in'], ['coords.along', 'pal.input'], ['pal', 'glow.color'],
      ['glow', 'out.meshA'], ['matA', 'out.materialA'], ['monos', 'out.meshB'], ['matB', 'out.materialB'],
      ['matter', 'out.matter'], ['cloth', 'out.cloth'], ['env', 'out.environment'],
      ['key', 'out.lights'], ['rim', 'out.lights'], ['cam', 'out.camera'],
    ], 'Molten liquid gold over glass framed by a torus-knot vortex, brutalist monolith ring, and velvet GPU cloth.'),
  },
  ...showcasesV3,
  ...GOO_SPECTERS,
  ...materials,
  ...studies,
  ...textiles,
  ...cityscapes(buildGraph),
  ...PASSAGE_SPECTERS,
  ...GOO_TEMPLATES,
  // The particle looks: built only when chosen (particleTemplates.ts).
  ...PARTICLE_LABELS.map(([key, label, description]) => ({
    id: `particles-${key}`, label: `Particles · ${label}`, description, make: () => PARTICLE_LOOKS[key](),
  })),
  ...inkDefs.map(d => ({ id: 'ink-' + d.id.slice(6), label: 'Ink · ' + d.label,
    description: d.description ?? '', make: () => inkGraph(d.id) })),
];

/** The featured Specters (featured.ts): template ids, in the order they install into the library. */
export const FEATURED_SPECTERS = [...VISUAL_V3_IDS, ...textiles.map(t => t.id), 'nocturne-borough', ...studies.map(t => t.id), ...materials.map(t => t.id), 'goo-milk', 'goo-chrome', 'goo-reliquary', 'goo-paint-splash', 'goo-pastel-vortex', 'attractor-loom', 'geo-suture', 'geo-fault-choir', 'geo-vesper', 'particles-pigment', 'particles-innerLight', 'particles-atoms'] as const;
/** Each featured Specter's design version: raise it to update the library's copy. */
export const FEATURED_VERSIONS: Record<string, number> = {
  ...Object.fromEntries(studies.map(t => [t.id, 2])),
  // Re-cut textile forms, lighting and fabric shading.
  ...Object.fromEntries(textiles.map(t => [t.id, 3])),
  'marigold-radio': 4,
  'velvet-leviathan': 4,
  'soft-signal': 2,
  'lichen-negative': 3, 'white-rot': 3, 'fault-jewel': 4, 'fall-in': 3,
  'nocturne-borough': 2, 'phase-estate': 3, 'coal-bloom': 4, 'verdant-echo': 2, 'black-iris': 2, 'vitreous': 2, 'nerve-garden': 2,
  'split-equinox': 2, 'relay-vault': 2, 'bias-loop': 2, 'tidal-score': 2,
  'goo-milk': 2, 'goo-chrome': 2, 'goo-reliquary': 2, 'goo-paint-splash': 2, 'goo-pastel-vortex': 2,
};
