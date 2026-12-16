/**
 * Starting graphs for Apparition Studio, and the auto-layout used for
 * graphs that arrive without positions (from the copilot).
 */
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
  const wires: GraphWire[] = links.map(([a, b]) => {
    const [fn, fp] = a.split('.');
    const [tn, tp] = b.split('.');
    return { from: { node: fn, port: fp ?? 'out' }, to: { node: tn, port: tp } };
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
  return { ...buildGraph(id, label, specs, links), autoControls: true };
}

const worldTemplates: GraphTemplate[] = mercurialLooks.slice(0, 6).map(look => ({
  id: look.id, label: look.label,
  description: (look.params.world === 'space' ? 'Outer space' : 'Underwater') + ' · ' +
    [look.params.mirrors && 'mercury', look.params.medusae && 'tendrils', look.params.garden && 'garden',
      look.params.crystals && 'relics', look.params.rays && 'school'].filter(Boolean).join(' · '),
  make: () => worldGraph(look.id, look.label, look.params),
}));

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
    make: () => ({ ...buildGraph('pelagic-observatory','Pelagic Observatory',[
      ['beads','mirrorOrbs',{count:12}],['chrome','pbrMetal',{roughness:0.07,metallic:1}],
      ['life','pelagic'],['school','school'],['snow','plankton'],['spores','thermocline'],
      ['air','fluidSmoke',{density:0.18,swirl:0.8}],['cam','camera',{height:0.4,targetY:1.7,distance:8,lens:31,focus:7.5,bloom:0.08}],
      ['key','spotlight'],['rim','rimLight'],['out','output'],
    ],[['beads','out.meshA'],['chrome','out.materialA'],['life','out.pelagic'],['school','out.school'],
      ['snow','out.plankton'],['spores','out.thermocline'],['air','out.fluid'],['cam','out.camera'],
      ['key','out.lights'],['rim','out.lights']]), autoControls: true }),
  },
  {
    id: 'tide', label: 'Porcelain Tide', description: 'Warm light travels up a stack of fluted porcelain rims.',
    make: () => buildGraph('porcelain-tide','Porcelain Tide',[
      ['vessel','tide',{detail:'144'}],['glaze','pbrMetal',{albedo:[237,226,205],metallic:0,roughness:0.31,clearcoat:0.52,glow:1.2}],
      ['flare','expose',{name:'Opening',group:'Form',min:0,max:0.45,default:0.17}],
      ['key','spotlight',{intensity:570}],['rim','rimLight',{intensity:660}],
      ['air','fluidSmoke',{density:0.13,swirl:0.43}],['cam','camera'],['out','output'],
    ],[['flare','vessel.flare'],['vessel','out.meshA'],['glaze','out.materialA'],['key','out.lights'],['rim','out.lights'],['air','out.fluid'],['cam','out.camera']]),
  },
];
