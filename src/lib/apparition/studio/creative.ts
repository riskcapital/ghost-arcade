import { INK_BRANCHES } from './inkNodes';
import { inkDefs } from '../../forge/ink';
import { randomParticles } from './particleTemplates';
import { compileGraph } from '../compiler';
import { compatible, newNodeId, type ApparitionGraph, type GraphWire, type GraphNode, type ParamValue, type PortType } from './graph';
import { NODE_BY_TYPE, inputPins, defaultValues, type NodeDef } from './nodes';
import { nodeDef } from './subBlocks';
import { buildGraph, layoutGraph, worldGraph } from './templates';
import { keepLayout, nextWireId } from './document';

const MANIFEST_ONLY_NODES = new Set(['fluidSmoke', 'matterSystem', 'clothSheet', 'stageSurface', 'particleSwarm', 'goo', 'environment']);

export function acceptsControl(dest: NodeDef, type: PortType, source?: string): boolean {
  // Per-vertex signals cannot modulate an entire simulation or stage producer.
  if (dest.family !== 'world' && !MANIFEST_ONLY_NODES.has(dest.type)) return true;
  // Signals evaluated once a frame (the signal bus) drive them; per-point ones cannot.
  if (type === 'scalar') {
    const def = source ? NODE_BY_TYPE.get(source) : undefined;
    return source === 'expose' || source === 'midiCc' || !!def?.bus || !!def?.host;
  }
  if (type === 'color') return source === 'colorControl';
  return true;
}

/**
 * Add `wire`, replacing whatever occupies a single input. `moving` is the id
 * (or index, for old callers) of a wire being rerouted: it is removed in the
 * same step, so a fan-out reroutes only that branch. Rejects incompatible
 * types, cycles and exact duplicates without touching the graph.
 */
export function connect(g: ApparitionGraph, wire: GraphWire, moving: string | number = -1) {
  const { from, to } = wire;
  const def = (id: string) => nodeDef(g.nodes.find((n) => n.id === id));
  const source = def(from.node)?.outputs.find((p) => p.key === from.port);
  const dest = def(to.node);
  const pin = dest && inputPins(dest).find((p) => p.key === to.port);
  if (!pin || !source || !compatible(source.type, pin.type)) return false;
  if (!acceptsControl(dest!, pin.type, def(from.node)?.type)) return false;
  const remaining = g.wires.filter((w, i) => (typeof moving === 'number' ? i !== moving : w.id !== moving));
  const seen = new Set([to.node]);
  for (const id of seen) for (const w of remaining) if (w.from.node === id) seen.add(w.to.node);
  if (seen.has(from.node)) return false;
  const same = (w: GraphWire) => w.to.node === to.node && w.to.port === to.port;
  if (remaining.some((w) => same(w) && w.from.node === from.node && w.from.port === from.port)) return false;
  const old = typeof moving === 'number' ? g.wires[moving] : g.wires.find((w) => w.id === moving);
  const id = wire.id ?? old?.id ?? nextWireId(g);
  g.wires = remaining.filter((w) => pin.multi || !same(w)).concat({ ...wire, id });
  return true;
}

export function suggestions(g: ApparitionGraph, selected: GraphNode | null, wireId: string | null) {
  const picked = wireId === null ? undefined : g.wires.find((w) => w.id === wireId);
  const output = g.nodes.find((n) => n.type === 'output');
  const list: { label: string; apply: () => ApparitionGraph }[] = [];
  if (!output) return list;
  const node = selected ?? g.nodes.find((n) => n.id === picked?.from.node);
  const source = node && NODE_BY_TYPE.get(node.type)?.outputs[0];
  const copy = (): ApparitionGraph => JSON.parse(JSON.stringify(g));
  function insert(type: string, label: string, edge?: GraphWire, target?: string, parent = output!.id) {
    list.push({
      label,
      apply: () => {
        const next = copy(),
          def = NODE_BY_TYPE.get(type)!,
          id = newNodeId(next, type);
        next.nodes.push({ id, type, x: 0, y: 0, values: defaultValues(def) });
        if (edge) connect(next, { from: edge.from, to: { node: id, port: 'in' } });
        connect(next, { from: { node: id, port: 'out' }, to: edge?.to ?? { node: parent, port: target! } });
        return keepLayout(g, next);
      },
    });
  }
  const vacant = (port: string) => !g.wires.some((w) => w.to.node === output.id && w.to.port === port);
  const mesh = ['meshA', 'meshB'].find(vacant);
  const world = g.nodes.find(n => n.type === 'world' && g.wires.some(w => w.from.node === n.id && w.to.node === output.id));
  const free = (id: string, key: string) => !g.wires.some(w => w.to.node === id && w.to.port === key);
  if (node && source) {
    const edge =
      picked ?? g.wires.find((w) => w.from.node === node.id && w.from.port === source.key);
    if (['geo', 'blocks', 'strands'].includes(source.type) && edge && edge.from.port === source.key) {
      insert('vortex', 'Swirl into a vortex', edge);
      insert('curl', 'Let the tips drift', edge);
      insert('glowPulse', 'Run light along the form', edge);
      insert('glowChase', 'Chase light piece by piece on the beat', edge);
    } else if (!edge) {
      const dest = [output, ...g.nodes].find(n => NODE_BY_TYPE.get(n.type)?.inputs.some(p =>
        compatible(source.type, p.type) && (p.multi || free(n.id, p.key)))) ?? output;
      const pin = NODE_BY_TYPE.get(dest.type)?.inputs.find(p =>
        compatible(source.type, p.type) && (p.multi || free(dest.id, p.key)));
      if (pin)
        list.push({
          label: 'Connect to ' + pin.label,
          apply: () => {
            const next = copy();
            connect(next, { from: { node: node.id, port: source.key }, to: { node: dest.id, port: pin.key } });
            return keepLayout(g, next);
          },
        });
      if (source.type === 'scalar' || source.type === 'color') {
        for (const other of g.nodes) {
          const def = NODE_BY_TYPE.get(other.type);
          if (!def || other === node) continue;
          for (const input of inputPins(def)) {
            if (input.type !== source.type || g.wires.some((w) => w.to.node === other.id && w.to.port === input.key))
              continue;
            const wire = { from: { node: node.id, port: source.key }, to: { node: other.id, port: input.key } };
            if (!connect(copy(), wire)) continue;
            list.push({
              label: def.label + ' · ' + input.label,
              apply: () => {
                const next = copy();
                connect(next, wire);
                return keepLayout(g, next);
              },
            });
            if (list.length === 3) return list;
          }
        }
      }
    }
  }
  const plate = g.nodes.find(n => n.type === 'inkPlate' && g.wires.some(w => w.from.node === n.id && w.to.node === output.id));
  if (plate) {
    const world = inkDefs.find(d => d.id === plate.values.sceneId);
    for (const b of INK_BRANCHES) {
      if (free(plate.id, b.type) && b.params.some(p => world?.paramSchema.some(c => c.key === p.key)))
        insert(b.type, 'Add ' + b.label, undefined, b.type, plate.id);
    }
    return list.slice(0, 3);
  }
  if (vacant('pelagic') && node?.type !== 'world' && !g.nodes.some(n => n.type === 'world'))
    insert('world', 'Start a Mercurial world', undefined, 'pelagic');
  if (node?.type === 'creatures' && free(node.id, 'tendrils'))
    insert('tendrils', 'Shape the tendrils', undefined, 'tendrils', node.id);
  const root = node?.type === 'world' ? node : world;
  if (root) {
    for (const pin of NODE_BY_TYPE.get('world')!.inputs) {
      if (free(root.id, pin.key) && node?.type !== pin.key && !(pin.key === 'flight' && !vacant('camera')))
        insert(pin.key, 'Add ' + NODE_BY_TYPE.get(pin.key)!.label, undefined, pin.key, root.id);
    }
    if (vacant('plankton')) insert('plankton', 'Trace particle connections', undefined, 'plankton');
    if (vacant('thermocline')) insert('thermocline', 'Braid splat currents', undefined, 'thermocline');
    if (vacant('school')) insert('school', 'Add a ray school', undefined, 'school');
    if (vacant('fluid')) insert('fluidSmoke', 'Stir volumetric smoke', undefined, 'fluid');
  }
  if (node?.type === 'school' && vacant('plankton')) insert('plankton', 'Reveal the wake', undefined, 'plankton');
  if (node?.type === 'pelagic' && vacant('school')) insert('school', 'Add a ray school', undefined, 'school');
  if (mesh) insert('torusKnot', 'Weave a torus knot', undefined, mesh);
  if (!vacant('meshA') && vacant('materialA')) insert('pbrMetal', 'Shape surface reflections', undefined, 'materialA');
  if (!root && vacant('environment')) insert('environment', 'Add sky & mirror reflections', undefined, 'environment');
  if (!root && vacant('surfaces')) insert('stageSurface', 'Place a reflective floor', undefined, 'surfaces');
  if (!root && vacant('camera')) insert('camera', 'Frame the scene', undefined, 'camera');
  if (vacant('smoke')) insert('smoke', 'Add atmosphere', undefined, 'smoke');
  return list.slice(0, 3);
}

// ── Seeded RNG helpers ─────────────────────────────────────────────────
interface Rng {
  next(): number;
  pick<T>(items: readonly T[]): T;
  range(lo: number, hi: number): number;
  count(lo: number, hi: number): number;
  color(lo?: number, hi?: number): [number, number, number];
}

function makeRng(seed: number): Rng {
  let state = seed >>> 0;
  const next = () => {
    let t = (state = (state + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(items: readonly T[]) => items[Math.floor(next() * items.length)];
  const range = (lo: number, hi: number) => Math.round((lo + next() * (hi - lo)) * 100) / 100;
  const count = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1));
  const color = (lo = 55, hi = 250): [number, number, number] =>
    [0, 1, 2].map(() => Math.floor(lo + (hi - lo) * next())) as [number, number, number];
  return { next, pick, range, count, color };
}

type NodeSpec = [id: string, type: string, values?: Record<string, ParamValue>];
type LinkSpec = [from: string, to: string];

const DRAMATIC_FINISHES = ['iridescent', 'mercury', 'porcelain', 'opal', 'velvet', 'wax', 'wet-rock', 'brushed', 'hammered', 'turned', 'frosted'] as const;
const PALETTE_MODES = ['iridescent', 'molten', 'bioluminescent', 'ultraviolet', 'aurora', 'porcelain', 'obsidian-gold', 'acid-chrome'] as const;
const LIGHT_MOODS: ReadonlyArray<{ key: [number, number, number]; rim: [number, number, number]; accent: [number, number, number] }> = [
  { key: [255, 226, 186], rim: [108, 198, 255], accent: [255, 92, 138] },
  { key: [255, 194, 132], rim: [162, 128, 255], accent: [64, 245, 210] },
  { key: [228, 242, 255], rim: [255, 142, 74], accent: [120, 214, 255] },
  { key: [255, 245, 232], rim: [80, 224, 255], accent: [255, 206, 86] },
  { key: [255, 172, 210], rim: [92, 240, 216], accent: [148, 130, 255] },
  { key: [255, 232, 196], rim: [215, 230, 255], accent: [255, 118, 52] },
];

function finishValues(r: Rng, pool: readonly string[] = DRAMATIC_FINISHES): Record<string, ParamValue> {
  const finish = r.pick(pool);
  return {
    finish,
    finishAmount: r.range(0.42, 0.88),
    coatingColor: r.color(140, 255),
    lightReach: r.range(0.3, 0.85),
  };
}

function randomSculpture(seed: number) {
  let state = seed >>> 0;
  const rand = () => (state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296;
  const pick = <T>(a: readonly T[]) => a[Math.floor(rand() * a.length)];
  const color = (): [number, number, number] =>
    [0, 1, 2].map(() => Math.floor(60 + 195 * rand())) as [number, number, number];
  const shape = pick(['petals', 'helix', 'catenary', 'blockRing', 'ribbonArray', 'blockGrid', 'torusKnot', 'attractor', 'monolithArray']);
  const deformation = pick(['standingWave', 'radialWave', 'twist', 'bend', 'vortex', 'noiseDisplace']);
  const finish = pick(['polished', 'iridescent', 'mercury', 'porcelain', 'opal', 'brushed', 'hammered', 'velvet']);
  const g = buildGraph(
    'drift-' + seed,
    'Drift ' + seed,
    [
      ['body', shape],
      ['wave', deformation],
      ['flow', 'curl', { amount: 0.02 + rand() * 0.2, speed: 0.12 + rand() * 0.6 }],
      ['glow', 'glowPulse', { color: color(), gain: 0.2 + rand(), speed: 0.12 + rand() * 0.3 }],
      ['surface', 'pbrMetal', { albedo: color(), metallic: rand(), roughness: 0.08 + rand() * 0.46, finish, finishAmount: 0.5 + rand() * 0.35 }],
      ['rim', 'rimLight'],
      ['lamp', 'spotlight', { gobo: rand() > 0.55 ? Number((0.4 + rand() * 0.45).toFixed(2)) : 0 }],
      ['cam', 'camera', { orbitSpeed: Number(((rand() - 0.5) * 0.26).toFixed(2)), dolly: rand() > 0.5 ? Number((0.15 + rand() * 0.35).toFixed(2)) : 0 }],
      ['out', 'output'],
    ],
    [
      ['body', 'wave.in'],
      ['wave', 'flow.in'],
      ['flow', 'glow.in'],
      ['glow', 'out.meshA'],
      ['surface', 'out.materialA'],
      ['rim', 'out.lights'],
      ['lamp', 'out.lights'],
      ['cam', 'out.camera'],
    ],
  );
  if (rand() > 0.4) {
    const type = pick(['mirrorOrbs', 'helix', 'petals', 'torusKnot']);
    g.nodes.push({
      id: 'satellites',
      type,
      x: 0,
      y: 0,
      values: { ...defaultValues(NODE_BY_TYPE.get(type)!), count: Math.floor(rand() * 22) + 3 },
    });
    connect(g, { from: { node: 'satellites', port: 'out' }, to: { node: 'out', port: 'meshB' } });
  }
  return layoutGraph(g);
}

// ── 8 Structurally Distinct Wild World Archetypes ──────────────────────

function buildMercurialWorld(seed: number, mode: 'wild' | 'ocean' | 'space', r: Rng, tag: string): ApparitionGraph {
  const space = mode === 'space' || (mode === 'wild' && r.next() < 0.5);
  const lead = r.pick(['melt', 'bloom', 'web', 'choir', space ? 'relic' : 'forest', 'machine']);
  const web = lead === 'web', melt = lead === 'melt', forest = lead === 'forest';
  const bloom = lead === 'bloom', choir = lead === 'choir', machine = lead === 'machine';
  const title = {
    web: 'Ion Lace', melt: 'Chrome Fever', bloom: 'Nerve Bloom', choir: 'Glass Migration',
    forest: 'Ghost Orchard', relic: 'Orbital Ruins', machine: 'Signal Engine',
  }[lead]!;
  const g = worldGraph('wild-' + (seed >>> 0), `${title} ${tag}`, {
    world: space ? 'space' : 'ocean', seed: r.count(0, 65535), hue: r.count(0, 359),
    spectrum: melt ? r.range(0.18, 0.52) : r.range(0.52, 1), shadow: r.range(0.62, 1),
    electric: web ? r.range(1.35, 1.75) : r.range(1.28, 2.1), water: r.range(0.58, 1.55),
    scale: web || machine ? r.range(0.7, 0.98) : r.range(0.87, 1.26), scaleVariety: r.range(0.6, 1),
    travelSpeed: forest ? r.range(1.1, 2) : r.range(1.6, 4.4), lifeSpeed: r.range(0.84, 1.66),
    bankStrength: r.range(0.25, 0.91), lens: r.count(21, 33), iris: r.range(1.4, 3.8),
    fog: space ? 0.002 : 0.004, bloom: r.range(0.07, 0.14),
    noiseScale: r.range(0.5, 2.1), turbulence: r.range(0.64, 1.42),
    audioDrive: r.range(1.5, 2.6), bassForce: r.range(1.1, 1.95), impact: r.range(1, 1.82),
    spark: r.range(1.14, 1.94), release: r.range(0.28, 1.45),
    mirrors: melt ? r.count(88, 124) : bloom && r.next() < 0.5 ? 0 : r.count(12, web ? 30 : 58),
    fusion: r.range(0.74, 1), glassShare: melt ? r.range(0.02, 0.18) : r.range(0.12, 0.56),
    lavaGlow: r.range(0.86, 2.14), crystals: lead === 'relic' ? r.count(64, 90) : r.next() < 0.33 ? 0 : r.count(7, space ? 52 : 23),
    medusae: bloom ? r.count(38, 48) : melt && r.next() < 0.5 ? 0 : r.count(9, web ? 16 : 32),
    species: r.pick(['ribbonfish', 'choir', 'crown', 'vessel', 'pilgrim', 'bloom']),
    headVariety: r.range(0.26, 1), tendrilFlow: r.range(1.1, 1.95), recoverySeconds: r.range(1.1, 6),
    filament: r.range(1.05, bloom ? 2.42 : 1.68), thickness: r.range(0.94, 1.88), anemoneGlow: r.range(1, 1.98),
    garden: forest || (!space && r.next() < 0.38), plants: r.count(32, 64), plantHeight: r.range(0.9, 1.82),
    plantGlow: r.range(1.04, 1.92), rays: choir ? r.count(128, 224) : r.next() < 0.55 ? 0 : r.count(24, 80),
    wakeStrength: r.range(1, 2.36), grains: r.count(12, 29) * 10000, current: r.range(0.25, 0.84),
    grainSize: r.range(4, 9) / 1000, nodes: r.count(web ? 34 : 7, web ? 46 : 23) * 32,
    reach: web ? r.range(1.42, 1.78) : r.range(1.38, 2.28), lineWidth: r.range(0.68, 1.58),
    spores: r.next() < 0.21 ? 0 : r.range(0.26, 1.22), curl: r.range(0.2, 0.49),
    smokeEnabled: !web && r.next() < 0.25, smokeDensity: r.range(0.06, 0.19), smokeSwirl: r.range(0.88, 2.25),
  });

  const macro = buildGraph('macro', 'Surge', [
    ['surge', 'expose', { name: 'Surge', group: 'Performance', min: 0, max: 2, default: r.range(0.86, 1.5) }],
  ], [['surge', 'world.turbulence'], ['surge', 'response.impact'],
    ['surge', bloom ? 'tendrils.tendrilFlow' : 'plankton.lineWidth']]);
  g.nodes.push(...macro.nodes);
  g.wires.push(...macro.wires);
  if (machine || mode === 'wild') {
    const body = r.pick(['torusKnot', 'attractor', 'monolithArray', 'blockRing', 'petals', 'helix']);
    const isBlocks = body === 'monolithArray' || body === 'blockRing';
    const accent = buildGraph('accent', 'Engine', [
      ['body', body,
        body === 'torusKnot' ? { count: r.count(24, 56), p: r.count(2, 5), q: r.count(3, 7), major: 1.05, minor: 0.36, radius: 7 } :
        body === 'attractor' ? { system: r.pick(['aizawa', 'lorenz', 'thomas', 'halvorsen']), count: r.count(42, 84), scale: 1.15 } :
        body === 'monolithArray' ? { layout: r.pick(['ring', 'radial', 'spiral']), count: r.count(40, 96), radiusM: 1.9, height: 1.6 } :
        body === 'blockRing' ? { count: r.count(180, 360), radiusM: 1.8, spreadY: 1.8 } :
        body === 'petals' ? { count: r.count(48, 110), length: 1.35, curl: r.range(-1.6, 1.6) } :
        { count: r.count(8, 18), radiusM: 0.9, height: 2.3, turns: r.range(1.2, 3.2), radius: 9 }],
      ['deform', isBlocks ? 'vortex' : 'curl', isBlocks ? { swirl: r.range(-1.8, 1.8), lift: 0.3 } : { amount: r.range(0.16, 0.34), scale: r.range(0.8, 1.6), speed: 0.45 }],
      ['burst', 'kickBurst', { amount: r.range(0.14, 0.42) }],
      ['coords', 'strandCoords'],
      ['pal', 'colorPalette', { palette: r.pick(PALETTE_MODES), gain: r.range(0.8, 1.5) }],
      ['glow', 'glowPulse', { speed: r.range(0.25, 0.65) }],
      ['surface', 'pbrMetal', { metallic: r.range(0.4, 1), roughness: r.range(0.06, 0.28), ...finishValues(r, ['iridescent', 'mercury', 'opal', 'brushed']) }],
    ], [
      ['body', 'deform.in'], ['deform', 'burst.in'], ['burst', 'glow.in'],
      [isBlocks ? 'coords.fraction' : 'coords.along', 'pal.input'], ['pal', 'glow.color'], ['surge', 'glow.gain'],
      ['glow', 'out.meshA'], ['surface', 'out.materialA'],
    ]);
    g.nodes.unshift(...accent.nodes);
    g.wires.push(...accent.wires);
  }
  const coat = g.nodes.find(n => n.type === 'coating')!;
  coat.values.finish = r.pick(['polished', 'mercury', 'iridescent', 'opal', 'frosted', 'porcelain']);
  coat.values.finishAmount = r.range(0.35, 0.82);
  return layoutGraph(g);
}

/** 1. Refractive Sanctuary: glass core + anchored WGSL filaments + secondary warped-SDF crystal scatter + mirror floor & caustics. */
function buildRefractiveSanctuary(seed: number, r: Rng, tag: string): ApparitionGraph {
  const mood = r.pick(LIGHT_MOODS);
  const coreForm = r.pick(['lattice', 'blobs', 'fold']);
  const primary = r.pick(['ribbonArray', 'torusKnot', 'petals']);
  const deformAType = r.pick(['curl', 'vortex']);
  const warpMode = r.pick(['polar', 'twist', 'curl', 'ripple']);
  const shape2 = r.pick(['torus', 'gyroid', 'pillars', 'box']);
  const dusk = r.next() < 0.45;
  const g = buildGraph('wild-' + (seed >>> 0), `${r.pick(['Prism Sanctuary', 'Refractive Vault', 'Caustic Reliquary', 'Glass Loom'])} ${tag}`, [
    ['glass', 'glassCore', { core: coreForm, ior: r.range(1.38, 2.05), dispersion: r.range(0.018, 0.055), frost: r.range(0.01, 0.12), rotation: r.range(-0.9, 0.9), evolution: r.range(0.25, 0.95) }],
    ['bodyA', primary, primary === 'ribbonArray'
      ? { count: r.count(90, 210), layout: r.pick(['sphere', 'spiral', 'ring']), spread: r.range(0.5, 0.95), length: r.range(0.75, 1.4), radius: r.range(3, 8), flat: r.range(0.3, 0.95) }
      : primary === 'torusKnot'
        ? { count: r.count(28, 72), p: r.count(2, 5), q: r.count(3, 8), major: r.range(0.65, 1.15), minor: r.range(0.22, 0.45), spread: r.range(0.05, 0.18), radius: r.range(4, 11), flat: r.range(0.2, 0.85) }
        : { count: r.count(42, 110), length: r.range(0.65, 1.25), open: r.range(-0.4, 0.9), curl: r.range(-1.4, 1.4), width: r.range(18, 48) }],
    ['anchor', 'anchor', { strength: primary === 'ribbonArray' ? 1 : r.range(0.35, 0.85) }],
    ['deformA', deformAType, { amount: r.range(0.08, 0.28), swirl: r.range(-2.6, 2.6), scale: r.range(0.9, 2.4), speed: r.range(0.2, 0.65) }],
    ['taper', 'taper', { thickness: r.range(0.8, 1.5), tip: r.range(0.08, 0.4) }],
    ['glowA', 'glowPulse', { speed: r.range(0.18, 0.55), sharpness: r.count(10, 32), gain: r.range(0.6, 1.6) }],
    ['matA', 'pbrMetal', { albedo: r.color(165, 245), metallic: r.range(0.65, 1), roughness: r.range(0.04, 0.24), clearcoat: r.range(0.4, 1), glow: r.range(3.5, 9), ...finishValues(r, ['iridescent', 'mercury', 'opal', 'brushed', 'turned']) }],
    // Second independent SDF field with domain warp + crystallized shard scatter (multi-field showcase)
    ['sdf2', 'sdfShape', { shape: shape2, size: r.range(0.75, 1.35), y: 0.95 }],
    ['warp2', 'sdfWarp', { mode: warpMode, amount: r.range(0.4, 1.6), scale: r.range(1.1, 3.2), speed: r.range(0.25, 0.8), folds: r.count(4, 10) }],
    ['scatter', 'sdfScatter', { count: r.count(160, 420), spread: r.range(0.95, 1.65), size: r.range(0.04, 0.11), thickness: r.range(0.14, 0.45), offset: r.range(0.04, 0.18) }],
    ['burst', 'kickBurst', { amount: r.range(0.08, 0.28) }],
    ['tintB', 'emissionTint', { amount: r.range(0.08, 0.35) }],
    ['matB', 'pbrMetal', { albedo: r.color(130, 235), metallic: r.range(0.35, 1), roughness: r.range(0.06, 0.35), clearcoat: r.range(0.3, 0.9), glow: r.range(2.5, 7), ...finishValues(r, ['opal', 'iridescent', 'porcelain', 'mercury', 'frosted']) }],
    // Signals & color spectrum
    ['bands', 'audioBands', { gain: r.range(0.9, 1.8) }],
    ['coords', 'strandCoords'],
    ['pal', 'colorPalette', { palette: r.pick(PALETTE_MODES), cycles: r.range(0.6, 1.8), gain: r.range(0.8, 1.45) }],
    ['surge', 'expose', { name: 'Surge', group: 'Performance', min: 0, max: 2, default: r.range(0.75, 1.35) }],
    ['shiftCtl', 'expose', { name: 'Spectrum', group: 'Color', min: -1, max: 1, default: r.range(-0.4, 0.4) }],
    // Stage floor, sky & cinema optics, 3 lights, moving camera
    ['floor', 'stageSurface', { shape: 'plane', y: 0, scaleX: 28, scaleY: 1, scaleZ: 28, albedo: [14, 16, 20], metallic: 0.25, roughness: r.range(0.04, 0.12), clearcoat: 0.95 }],
    ['env', 'environment', { kind: dusk ? 'dusk' : 'studio', azimuth: r.range(-2.6, 2.6), elevation: r.range(0.12, 0.55), sunIntensity: dusk ? r.range(120, 320) : r.range(45, 140), strips: r.range(5, 16), ssr: r.range(0.75, 1), taa: true, caustics: 'auto', causticStrength: r.range(1.1, 2.2), streak: r.range(0.005, 0.02), dispersion: r.range(0.002, 0.007) }],
    ['key', 'spotlight', { x: r.range(-3.2, -1.4), y: r.range(3.2, 5.2), z: r.range(1.4, 3.2), color: mood.key, intensity: r.count(1300, 2600), angle: r.range(0.32, 0.62), gobo: r.range(0.45, 0.85), goboScale: r.range(2.0, 4.4) }],
    ['rim', 'spotlight', { x: r.range(1.6, 3.4), y: r.range(2.2, 4.4), z: r.range(-3.2, -1.6), color: mood.rim, intensity: r.count(1400, 2800), angle: r.range(0.35, 0.65) }],
    ['accent', 'spotlight', { x: r.range(-1.5, 1.5), y: r.range(4.2, 6.2), z: r.range(-2.6, 1.4), color: mood.accent, intensity: r.count(800, 1900), angle: r.range(0.28, 0.55) }],
    ['cam', 'camera', { orbit: r.range(-0.8, 0.8), distance: r.range(2.9, 4.2), height: r.range(0.15, 0.9), targetY: 0.92, lens: r.count(32, 58), focus: 3.4, fStop: r.range(2.0, 4.5), bloom: r.range(0.04, 0.11), exposure: r.range(0.95, 1.2), orbitSpeed: r.range(-0.24, 0.24) || 0.14, dolly: r.range(0.15, 0.45), drift: r.range(0.04, 0.14) }],
    ['haze', 'smoke', { haze: r.range(0.008, 0.024) }],
    ['out', 'output'],
  ], [
    ['bodyA', 'anchor.in'], ['glass.field', 'anchor.field'], ['anchor', 'deformA.in'], ['bands.bass', deformAType === 'vortex' ? 'deformA.swirl' : 'deformA.amount'],
    ['deformA', 'taper.in'], ['taper', 'glowA.in'], ['coords.along', 'pal.input'], ['shiftCtl', 'pal.shift'], ['pal', 'glowA.color'], ['surge', 'glowA.gain'],
    ['glowA', 'out.meshA'], ['matA', 'out.materialA'], ['glass', 'out.glass'],
    ['sdf2', 'warp2.in'], ['warp2', 'scatter.field'], ['scatter', 'burst.in'], ['burst', 'tintB.in'], ['pal', 'tintB.color'],
    ['tintB', 'out.meshB'], ['matB', 'out.materialB'],
    ['floor', 'out.surfaces'], ['env', 'out.environment'],
    ['key', 'out.lights'], ['rim', 'out.lights'], ['accent', 'out.lights'],
    ['cam', 'out.camera'], ['haze', 'out.smoke'],
  ], 'Refractive glass core with multi-field filaments, warped SDF crystal scatter, and mirror floor.');
  if (r.next() < 0.55) {
    g.nodes.push({ id: 'swarm', type: 'particleSwarm', x: 0, y: 0, values: { ...defaultValues(NODE_BY_TYPE.get('particleSwarm')!), count: r.count(80000, 240000), color: mood.rim, flow: r.range(0.15, 0.55) } });
    connect(g, { from: { node: 'swarm', port: 'out' }, to: { node: 'out', port: 'particles' } });
  }
  return layoutGraph(g);
}

/** 2. Chaotic Attractor Engine: live GPU Lorenz/Aizawa/Thomas/Halvorsen + orbiting SDF field probe + volumetric particle nebula & smoke. */
function buildAttractorEngine(seed: number, r: Rng, tag: string): ApparitionGraph {
  const mood = r.pick(LIGHT_MOODS);
  const sys = r.pick(['aizawa', 'lorenz', 'thomas', 'halvorsen']);
  const names: Record<string, string> = { aizawa: 'Aizawa Singularity', lorenz: 'Lorenz Storm', thomas: 'Thomas Labyrinth', halvorsen: 'Halvorsen Vortex' };
  const meshBType = r.pick(['mirrorOrbs', 'blockRing']);
  const g = buildGraph('wild-' + (seed >>> 0), `${names[sys]} ${tag}`, [
    ['attr', 'attractor', { system: sys, count: r.count(56, 128), scale: r.range(0.85, 1.35), stepSize: r.range(0.011, 0.022), spin: r.range(-0.45, 0.45) || 0.22, radius: r.range(3.5, 9), flat: r.range(0.15, 0.75) }],
    ['noise', 'noiseDisplace', { amount: r.range(0.03, 0.14), scale: r.range(1.2, 3.2), speed: r.range(0.25, 0.75) }],
    ['glowA', 'glowPulse', { speed: r.range(0.22, 0.6), sharpness: r.count(8, 26), gain: r.range(0.8, 1.9) }],
    ['matA', 'pbrMetal', { albedo: r.color(170, 248), metallic: r.range(0.75, 1), roughness: r.range(0.04, 0.22), clearcoat: r.range(0.5, 1), glow: r.range(4, 11), ...finishValues(r, ['iridescent', 'mercury', 'turned', 'brushed', 'opal']) }],
    // Orbiting SDF probe that ignites nearby shards/orbs
    ['probeShape', 'sdfShape', { shape: r.pick(['sphere', 'torus']), size: r.range(0.45, 0.85), y: 0.95 }],
    ['probeLfo', 'lfo', { shape: 'sine', rate: r.range(0.08, 0.28), depth: r.range(0.7, 1.35) }],
    ['probe', 'fieldProbe', { sharpness: r.range(2.2, 7.5) }],
    ['orb', meshBType, meshBType === 'mirrorOrbs'
      ? { count: r.count(28, 72), orbit: r.range(0.95, 1.6), size: r.range(0.035, 0.085), speed: r.range(-0.5, 0.5) }
      : { count: r.count(180, 420), radiusM: r.range(1.1, 1.85), spreadY: r.range(0.9, 1.8), size: r.range(0.04, 0.1) }],
    ['repel', 'fieldRepel', { strength: r.range(0.18, 0.5), reach: r.range(0.35, 0.75) }],
    ['tintB', 'emissionTint', { amount: r.range(0.35, 1.0) }],
    ['matB', 'pbrMetal', { albedo: r.color(140, 240), metallic: r.range(0.6, 1), roughness: r.range(0.05, 0.25), clearcoat: 0.8, glow: r.range(3, 9), ...finishValues(r, ['mercury', 'iridescent', 'opal']) }],
    // Signals
    ['bands', 'audioBands', { gain: r.range(0.8, 1.6) }],
    ['coords', 'strandCoords'],
    ['palA', 'colorPalette', { palette: r.pick(PALETTE_MODES), cycles: r.range(0.8, 2.2), gain: r.range(0.9, 1.6) }],
    ['palB', 'colorPalette', { palette: r.pick(PALETTE_MODES), cycles: r.range(0.7, 1.8), gain: r.range(1.0, 1.9) }],
    ['surge', 'expose', { name: 'Chaos', group: 'Performance', min: 0, max: 2, default: r.range(0.8, 1.4) }],
    ['shiftCtl', 'expose', { name: 'Spectrum', group: 'Color', min: -1, max: 1, default: 0 }],
    // Nebula particles + smoke + optics + lights
    ['swarm', 'particleSwarm', { count: r.count(140000, 360000), centerY: 1.0, spread: r.range(2.8, 4.8), height: r.range(2.2, 3.6), size: r.range(0.003, 0.008), flow: r.range(0.25, 0.85), color: mood.rim }],
    ['smoke', 'fluidSmoke', { density: r.range(0.14, 0.42), swirl: r.range(0.9, 2.2), lift: r.range(0.25, 0.7), smokeTint: mood.accent }],
    ['env', 'environment', { kind: r.next() < 0.35 ? 'dusk' : 'studio', azimuth: r.range(-2.5, 2.5), elevation: r.range(0.15, 0.65), sunIntensity: r.range(50, 180), strips: r.range(6, 18), ssr: r.range(0.6, 0.95), taa: true, caustics: 'off', streak: r.range(0.008, 0.028), dispersion: r.range(0.002, 0.008) }],
    ['key', 'spotlight', { x: r.range(-3.0, -1.2), y: r.range(3.2, 5.0), z: r.range(1.6, 3.4), color: mood.key, intensity: r.count(1400, 2600), angle: r.range(0.35, 0.65) }],
    ['rim', 'spotlight', { x: r.range(1.5, 3.2), y: r.range(2.4, 4.6), z: r.range(-3.2, -1.5), color: mood.rim, intensity: r.count(1500, 2900), angle: r.range(0.4, 0.7) }],
    ['accent', 'spotlight', { x: 0, y: r.range(4.2, 6.0), z: r.range(-1.8, 1.8), color: mood.accent, intensity: r.count(900, 2000), angle: r.range(0.3, 0.6), gobo: r.range(0.3, 0.8), goboScale: r.range(2.2, 4.5) }],
    ['cam', 'camera', { orbit: r.range(-1.0, 1.0), distance: r.range(3.0, 4.4), height: r.range(0.1, 0.85), targetY: 0.95, lens: r.count(28, 52), focus: 3.5, fStop: r.range(1.8, 3.6), bloom: r.range(0.06, 0.15), exposure: r.range(0.95, 1.25), orbitSpeed: r.range(-0.3, 0.3) || 0.18, dolly: r.range(0.2, 0.55), drift: r.range(0.05, 0.16) }],
    ['haze', 'smoke', { haze: r.range(0.012, 0.032) }],
    ['out', 'output'],
  ], [
    ['attr', 'noise.in'], ['bands.mid', 'noise.amount'], ['noise', 'glowA.in'],
    ['coords.along', 'palA.input'], ['shiftCtl', 'palA.shift'], ['palA', 'glowA.color'], ['surge', 'glowA.gain'],
    ['glowA', 'out.meshA'], ['matA', 'out.materialA'],
    ['probeLfo', 'probeShape.x'], ['probeShape', 'repel.field'], ['probeShape', 'probe.field'],
    ['orb', 'repel.in'], ['repel', 'tintB.in'], ['probe.proximity', 'palB.input'], ['palB', 'tintB.color'], ['probe.proximity', 'tintB.amount'],
    ['tintB', 'out.meshB'], ['matB', 'out.materialB'],
    ['swarm', 'out.particles'], ['smoke', 'out.fluid'], ['env', 'out.environment'],
    ['key', 'out.lights'], ['rim', 'out.lights'], ['accent', 'out.lights'],
    ['cam', 'out.camera'], ['haze', 'out.smoke'],
  ], 'GPU strange attractor trajectories with an orbiting SDF proximity probe and volumetric nebula.');
  return layoutGraph(g);
}

/** 3. Brutalist Monolith Architecture: monumental slab array + warped SDF repel + gobo architectural beams + reflective obsidian floor. */
function buildBrutalistMonoliths(seed: number, r: Rng, tag: string): ApparitionGraph {
  const mood = r.pick(LIGHT_MOODS);
  const layout = r.pick(['radial', 'spiral', 'terrace', 'ring', 'cathedral']);
  const names: Record<string, string> = {
    radial: 'Monolith Rotunda', spiral: 'Obsidian Ziggurat', terrace: 'Seismic Amphitheater',
    ring: 'Basalt Megalith', cathedral: 'Brutalist Nave',
  };
  const strandsType = r.pick(['catenary', 'helix', 'ribbonArray']);
  const dusk = r.next() < 0.55;
  const g = buildGraph('wild-' + (seed >>> 0), `${names[layout]} ${tag}`, [
    ['monos', 'monolithArray', { layout, count: r.count(52, 160), radiusM: r.range(1.25, 2.15), height: r.range(1.1, 2.2), thickness: r.range(0.08, 0.2), twist: r.range(-1.2, 1.2), wave: r.range(0.25, 0.85) }],
    ['mem', 'memory', { speed: r.range(0.7, 1.4), pressure: r.range(0.25, 0.7), fracture: r.range(0.15, 0.65) }],
    ['waveField', 'sdfShape', { shape: r.pick(['sphere', 'torus', 'box']), size: r.range(0.5, 0.95), y: 0.95 }],
    ['swing', 'lfo', { shape: 'sine', rate: r.range(0.08, 0.22), depth: r.range(0.9, 1.8) }],
    ['warp', 'sdfWarp', { mode: r.pick(['twist', 'ripple', 'curl']), amount: r.range(0.3, 1.1), speed: r.range(0.2, 0.7) }],
    ['repel', 'fieldRepel', { strength: r.range(0.22, 0.6), reach: r.range(0.35, 0.85) }],
    ['shatter', 'shatter', { amount: r.range(0.15, 0.55), spin: r.range(0.4, 1.4) }],
    ['probe', 'fieldProbe', { sharpness: r.range(2.0, 6.0) }],
    ['pal', 'colorPalette', { palette: r.pick(['molten', 'obsidian-gold', 'porcelain', 'aurora', 'iridescent']), gain: r.range(0.8, 1.6) }],
    ['tintA', 'emissionTint', { amount: 0.35 }],
    ['matA', 'pbrMetal', { albedo: r.color(75, 195), metallic: r.range(0.08, 0.85), roughness: r.range(0.12, 0.58), clearcoat: r.range(0.2, 0.9), glow: r.range(3.5, 9), ...finishValues(r, ['wet-rock', 'porcelain', 'hammered', 'brushed', 'wax']) }],
    // Companion tensile cables / helix ribbons weaving through architecture
    ['cables', strandsType, strandsType === 'catenary'
      ? { count: r.count(28, 72), span: r.range(2.2, 3.6), sag: r.range(0.25, 0.75), height: r.range(1.6, 2.4), depth: r.range(0.8, 1.8), radius: r.range(2, 5) }
      : strandsType === 'helix'
        ? { count: r.count(6, 18), turns: r.range(1.5, 4.5), radiusM: r.range(0.65, 1.3), height: r.range(1.8, 2.6), radius: r.range(4, 10) }
        : { count: r.count(48, 110), layout: 'ring', spread: r.range(0.9, 1.6), length: r.range(1.2, 2.2), radius: r.range(3, 7), flat: 0.65 }],
    ['stand', 'standingWave', { mode: r.count(2, 6), amplitude: r.range(0.05, 0.18), speed: r.range(2, 6) }],
    ['glowB', 'glowPulse', { speed: r.range(0.2, 0.55), sharpness: r.count(12, 30), gain: r.range(0.6, 1.5) }],
    ['matB', 'pbrMetal', { albedo: r.color(190, 250), metallic: 0.95, roughness: r.range(0.04, 0.18), clearcoat: 0.7, glow: r.range(4, 10), ...finishValues(r, ['mercury', 'iridescent', 'brushed']) }],
    // Signals & controls
    ['bands', 'audioBands', { gain: r.range(0.9, 1.8) }],
    ['surge', 'expose', { name: 'Fracture', group: 'Performance', min: 0, max: 1, default: r.range(0.15, 0.45) }],
    ['waveCtl', 'expose', { name: 'Tide', group: 'Shape', min: 0, max: 1.5, default: r.range(0.35, 0.9) }],
    // Reflective floor + optional background monolith + dusk/studio + gobo beams
    ['floor', 'stageSurface', { shape: 'plane', y: 0, scaleX: 32, scaleY: 1, scaleZ: 32, albedo: [16, 18, 22], metallic: 0.2, roughness: r.range(0.05, 0.14), clearcoat: 0.92, finish: 'wet-rock', finishAmount: 0.45 }],
    ['env', 'environment', { kind: dusk ? 'dusk' : 'studio', azimuth: r.range(-2.8, 2.8), elevation: r.range(0.08, 0.42), sunIntensity: dusk ? r.range(160, 380) : r.range(60, 150), strips: r.range(4, 14), ssr: r.range(0.8, 1), taa: true, caustics: 'off', streak: r.range(0.004, 0.016), dispersion: r.range(0.001, 0.005) }],
    ['key', 'spotlight', { x: r.range(-4.0, -1.8), y: r.range(3.8, 6.2), z: r.range(1.6, 3.8), color: mood.key, intensity: r.count(1800, 3400), angle: r.range(0.28, 0.56), gobo: r.range(0.6, 0.95), goboScale: r.range(2.2, 5.0) }],
    ['rim', 'spotlight', { x: r.range(2.0, 4.2), y: r.range(2.6, 5.2), z: r.range(-3.8, -1.8), color: mood.rim, intensity: r.count(1500, 2900), angle: r.range(0.35, 0.65) }],
    ['accent', 'spotlight', { x: r.range(-1.6, 1.6), y: r.range(4.8, 6.8), z: r.range(-3.2, -0.5), color: mood.accent, intensity: r.count(1000, 2200), angle: r.range(0.22, 0.48) }],
    ['cam', 'camera', { orbit: r.range(-0.9, 0.9), distance: r.range(3.6, 5.2), height: r.range(0.35, 1.45), targetY: 0.95, lens: r.count(24, 42), focus: 4.1, fStop: r.range(2.8, 5.6), bloom: r.range(0.04, 0.1), exposure: r.range(0.95, 1.2), orbitSpeed: r.range(-0.2, 0.2) || 0.12, dolly: r.range(0.2, 0.6), drift: r.range(0.03, 0.12) }],
    ['haze', 'smoke', { haze: r.range(0.014, 0.036) }],
    ['out', 'output'],
  ], [
    ['surge', 'mem.fracture'], ['waveCtl', 'monos.wave'],
    ['swing', 'waveField.x'], ['waveField', 'warp.in'], ['warp', 'repel.field'], ['warp', 'probe.field'],
    ['monos', 'repel.in'], ['repel', 'shatter.in'], ['shatter', 'tintA.in'],
    ['probe.proximity', 'pal.input'], ['pal', 'tintA.color'], ['probe.proximity', 'tintA.amount'],
    ['tintA', 'out.meshA'], ['matA', 'out.materialA'],
    ['cables', 'stand.in'], ['bands.level', 'stand.amplitude'], ['stand', 'glowB.in'], ['pal', 'glowB.color'],
    ['glowB', 'out.meshB'], ['matB', 'out.materialB'],
    ['floor', 'out.surfaces'], ['env', 'out.environment'],
    ['key', 'out.lights'], ['rim', 'out.lights'], ['accent', 'out.lights'],
    ['cam', 'out.camera'], ['haze', 'out.smoke'],
  ], 'Brutalist monolith array parted by a warped SDF wave, tensile strands, and architectural gobo beams.');
  return layoutGraph(g);
}

/** 4. Alchemical Liquid & Matter: MLS-MPM liquid pour / morph glass paired with procedural WGSL crown & dusk/studio reflections. */
function buildAlchemicalMatter(seed: number, r: Rng, tag: string): ApparitionGraph {
  const mood = r.pick(LIGHT_MOODS);
  const preset = r.pick(['gold-pour', 'gold-over-glass', 'viscous-ink', 'morph-glass'] as const);
  const titles: Record<string, string> = {
    'gold-pour': 'Molten Foundry', 'gold-over-glass': 'Gilded Crucible',
    'viscous-ink': 'Obsidian Flood', 'morph-glass': 'Mercurial Prism',
  };
  const crownType = r.pick(['torusKnot', 'petals', 'monolithArray']);
  const isBlocks = crownType === 'monolithArray';
  const offset = r.range(-0.62, 0.62);
  const g = buildGraph('wild-' + (seed >>> 0), `${titles[preset]} ${tag}`, [
    ['matter', 'matterSystem', {
      bFlow: r.pick([0, 0.6, 0.95]), cFlow: r.pick([0, 0, 0.55]),
      spray: r.range(0.16, 0.8), drips: r.range(0.4, 1), foam: r.pick([0, 0, 0.42]),
      preset, nozzleX: offset, nozzleY: r.range(1.68, 2.12), jetX: -offset * 2.4,
      jetRadius: r.range(0.038, 0.075), sheet: r.pick([0, 0, 0.12]), swirl: r.range(-3, 3),
      turbulence: r.range(0, 1.4), gravityY: r.range(-13, -5),
      material: preset === 'gold-pour' || preset === 'gold-over-glass' ? r.pick(['gold', 'auto']) : r.pick(['auto', 'ink', 'jelly']),
      style: preset === 'viscous-ink' ? r.pick(['ink', 'lava', 'water']) : r.pick(['ink', 'water', 'lava', 'mercury', 'chocolate']),
      viscosity: r.range(0.55, 2.4), pour: r.range(0.85, 1.9), morphSpeed: r.range(0.55, 1.6),
      ior: r.range(1.42, 2.05), dispersion: r.range(0.018, 0.05), frost: r.range(0.01, 0.08),
      size: r.range(0.85, 1.25), deform: r.range(0.15, 0.65), goo: r.range(0.75, 1.75), twist: r.range(-2.2, 2.2),
      clarity: preset === 'morph-glass' ? r.range(0.4, 0.95) : r.range(0.0, 0.35),
      tint: mood.rim, tintAmount: r.range(0.15, 0.55), liquidColour: r.pick([[248, 186, 62], [255, 92, 40], [110, 224, 255], [220, 212, 198]]),
      backdrop: preset === 'morph-glass' ? r.pick(['black', 'space']) : 'black', floor: true,
    }],
    ['crown', crownType,
      crownType === 'torusKnot' ? { count: r.count(20, 48), p: r.count(2, 5), q: r.count(3, 7), major: r.range(0.48, 0.72), minor: r.range(0.15, 0.26), radius: r.range(5, 11), flat: 0.4 } :
      crownType === 'petals' ? { count: r.count(32, 72), length: r.range(0.9, 1.4), open: r.range(-0.3, 0.5), curl: r.range(0.4, 1.5), width: r.range(22, 46) } :
      { layout: 'ring', count: r.count(28, 64), radiusM: r.range(0.5, 0.78), height: r.range(0.8, 1.6), thickness: 0.09 }],
    ['deform', isBlocks ? 'vortex' : 'curl', isBlocks ? { swirl: r.range(-1.4, 1.4), lift: 0.25 } : { amount: r.range(0.06, 0.2), scale: 1.5, speed: 0.35 }],
    ['burst', 'kickBurst', { amount: r.range(0.08, 0.24) }],
    ['coords', 'strandCoords'],
    ['pal', 'colorPalette', { palette: r.pick(['molten', 'obsidian-gold', 'iridescent', 'porcelain', 'bioluminescent']), gain: r.range(0.8, 1.5) }],
    ['glowA', 'glowPulse', { speed: r.range(0.18, 0.48), gain: r.range(0.55, 1.4) }],
    ['matA', 'pbrMetal', { albedo: r.color(180, 248), metallic: r.range(0.5, 1), roughness: r.range(0.05, 0.28), clearcoat: 0.8, glow: r.range(3, 8), ...finishValues(r, ['mercury', 'porcelain', 'iridescent', 'brushed', 'opal']) }],
    ['pourCtl', 'expose', { name: 'Pour / Morph', group: 'Matter', min: 0.1, max: 2.5, default: r.range(0.8, 1.5) }],
    ['glowCtl', 'expose', { name: 'Ember', group: 'Look', min: 0, max: 2.5, default: r.range(0.8, 1.5) }],
    ['env', 'environment', { kind: r.next() < 0.6 ? 'dusk' : 'studio', azimuth: r.range(-2.4, 2.4), elevation: r.range(0.14, 0.5), sunIntensity: r.range(140, 360), strips: r.range(6, 18), ssr: r.range(0.8, 1), taa: true, caustics: 'auto', causticStrength: r.range(1.2, 2.4), streak: r.range(0.006, 0.02), dispersion: r.range(0.002, 0.006) }],
    ['key', 'spotlight', { x: r.range(-3.0, -1.5), y: r.range(3.4, 5.2), z: r.range(1.6, 3.2), color: mood.key, intensity: r.count(1600, 3000), angle: r.range(0.35, 0.62) }],
    ['rim', 'spotlight', { x: r.range(1.6, 3.2), y: r.range(2.6, 4.6), z: r.range(-3.0, -1.6), color: mood.rim, intensity: r.count(1500, 2800), angle: r.range(0.4, 0.7) }],
    ['accent', 'spotlight', { x: 0, y: r.range(4.4, 6.2), z: r.range(-2.2, 0.8), color: mood.accent, intensity: r.count(900, 2000), angle: r.range(0.32, 0.58) }],
    ['cam', 'camera', { orbit: r.range(-0.65, 0.65), distance: r.range(3.0, 4.1), height: r.range(0.25, 0.95), targetY: 0.92, lens: r.count(34, 56), focus: 3.3, fStop: r.range(2.0, 4.0), bloom: r.range(0.05, 0.12), exposure: r.range(0.95, 1.22), orbitSpeed: r.range(-0.22, 0.22) || 0.14, dolly: r.range(0.15, 0.4), drift: r.range(0.04, 0.12) }],
    ['haze', 'smoke', { haze: r.range(0.008, 0.022) }],
    ['out', 'output'],
  ], [
    ['pourCtl', preset === 'morph-glass' ? 'matter.morphSpeed' : 'matter.pour'],
    ['crown', 'deform.in'], ['deform', 'burst.in'], ['burst', 'glowA.in'],
    [isBlocks ? 'coords.fraction' : 'coords.along', 'pal.input'], ['pal', 'glowA.color'], ['glowCtl', 'glowA.gain'],
    ['glowA', 'out.meshA'], ['matA', 'out.materialA'], ['matter', 'out.matter'],
    ['env', 'out.environment'], ['key', 'out.lights'], ['rim', 'out.lights'], ['accent', 'out.lights'],
    ['cam', 'out.camera'], ['haze', 'out.smoke'],
  ], 'MLS-MPM liquid pour or morphing glass core framed by a procedural WGSL sculpture.');
  return layoutGraph(g);
}

/** 5. Acoustic Cloth & Harp Cathedral: real XPBD GPU fabric billowing in smoke wind + harmonic audio-driven strings + backlit SSS. */
function buildClothCathedral(seed: number, r: Rng, tag: string): ApparitionGraph {
  const mood = r.pick(LIGHT_MOODS);
  const clothColor = r.pick<[number, number, number]>([[195, 34, 58], [235, 224, 205], [44, 152, 186], [138, 62, 196], [224, 148, 52]]);
  const secondCloth = r.next() < 0.5;
  const g = buildGraph('wild-' + (seed >>> 0), `${r.pick(['Velvet Cathedral', 'Harmonic Veil', 'Silk & Strings', 'Resonant Shroud'])} ${tag}`, [
    ['cloth1', 'clothSheet', { x: secondCloth ? -0.95 : 0, y: r.range(2.2, 2.8), z: r.range(-0.8, -0.2), width: secondCloth ? r.range(1.6, 2.3) : r.range(2.2, 3.2), drop: r.range(1.9, 2.6), pin: r.pick(['top', 'corners']), windX: r.range(-0.9, 0.9), windZ: r.range(0.3, 1.3), stretch: r.range(0.03, 0.14), bend: r.range(0.45, 0.85), albedo: clothColor, roughness: r.range(0.35, 0.72), metallic: r.range(0, 0.25), sss: r.range(0.35, 0.85), finish: r.pick(['velvet', 'porcelain', 'iridescent', 'opal']), finishAmount: r.range(0.45, 0.85) }],
    ['harp', 'catenary', { count: r.count(36, 96), span: r.range(2.4, 3.8), sag: r.range(0.2, 0.7), height: r.range(1.5, 2.3), depth: r.range(0.8, 1.6), radius: r.range(1.8, 4.5) }],
    ['stand', 'standingWave', { mode: r.count(2, 7), amplitude: 0.08, speed: r.range(2.5, 7.0) }],
    ['bands', 'audioBands', { gain: r.range(1.1, 2.2) }],
    ['amp', 'math', { op: 'multiply', b: r.range(0.08, 0.22) }],
    ['beat', 'beatEnvelope', { decay: r.range(2.5, 8) }],
    ['coords', 'strandCoords'],
    ['pal', 'colorPalette', { palette: r.pick(PALETTE_MODES), cycles: r.range(0.8, 2.0), gain: r.range(0.8, 1.5) }],
    ['glowA', 'glowPulse', { speed: r.range(0.22, 0.58), sharpness: r.count(12, 34), gain: 1.1 }],
    ['matA', 'pbrMetal', { albedo: [222, 226, 236], metallic: 0.96, roughness: r.range(0.05, 0.2), clearcoat: 0.65, glow: r.range(4, 10), ...finishValues(r, ['brushed', 'mercury', 'iridescent']) }],
    ['pillars', 'monolithArray', { layout: 'cathedral', count: r.count(16, 40), radiusM: r.range(1.6, 2.4), height: r.range(1.8, 2.8), thickness: r.range(0.08, 0.16), wave: r.range(0.15, 0.5) }],
    ['matB', 'pbrMetal', { albedo: r.color(50, 120), metallic: r.range(0.1, 0.5), roughness: r.range(0.18, 0.5), clearcoat: 0.4, glow: 1.5, ...finishValues(r, ['wet-rock', 'porcelain', 'hammered']) }],
    ['fluid', 'fluidSmoke', { density: r.range(0.18, 0.5), swirl: r.range(0.9, 2.2), lift: r.range(0.3, 0.75), smokeTint: mood.rim }],
    ['floor', 'stageSurface', { shape: 'plane', y: 0, scaleX: 30, scaleY: 1, scaleZ: 30, albedo: [15, 16, 20], metallic: 0.18, roughness: r.range(0.05, 0.14), clearcoat: 0.9 }],
    ['env', 'environment', { kind: r.next() < 0.4 ? 'dusk' : 'studio', azimuth: r.range(-2.6, 2.6), elevation: r.range(0.12, 0.45), sunIntensity: r.range(60, 220), strips: r.range(5, 14), ssr: r.range(0.75, 0.95), taa: true, caustics: 'off', streak: r.range(0.005, 0.018), dispersion: 0.003 }],
    ['back', 'spotlight', { x: 0, y: r.range(2.6, 4.2), z: r.range(-3.6, -2.0), color: mood.key, intensity: r.count(2000, 3800), angle: r.range(0.45, 0.8), gobo: r.range(0.35, 0.85), goboScale: r.range(2.0, 4.5) }],
    ['front', 'spotlight', { x: r.range(-2.8, 2.8), y: r.range(3.2, 5.0), z: r.range(2.2, 3.8), color: mood.rim, intensity: r.count(1200, 2400), angle: r.range(0.4, 0.7) }],
    ['accent', 'spotlight', { x: r.range(1.8, 3.6), y: r.range(2.4, 4.2), z: r.range(-1.4, 1.4), color: mood.accent, intensity: r.count(900, 2000), angle: r.range(0.3, 0.6) }],
    ['cam', 'camera', { orbit: r.range(-0.55, 0.55), distance: r.range(3.5, 4.8), height: r.range(0.25, 0.95), targetY: 1.15, lens: r.count(30, 50), focus: 3.9, fStop: r.range(2.0, 4.0), bloom: r.range(0.05, 0.12), exposure: r.range(0.95, 1.22), orbitSpeed: r.range(-0.18, 0.18) || 0.1, dolly: r.range(0.15, 0.45), drift: r.range(0.04, 0.12) }],
    ['windCtl', 'expose', { name: 'Resonance', group: 'Performance', min: 0, max: 2, default: 1 }],
    ['out', 'output'],
  ], [
    ['harp', 'stand.in'], ['bands.level', 'amp.a'], ['amp', 'stand.amplitude'],
    ['stand', 'glowA.in'], ['coords.along', 'pal.input'], ['pal', 'glowA.color'], ['beat', 'glowA.gain'],
    ['glowA', 'out.meshA'], ['matA', 'out.materialA'],
    ['pillars', 'out.meshB'], ['matB', 'out.materialB'],
    ['cloth1', 'out.cloth'], ['fluid', 'out.fluid'], ['windCtl', 'fluid.swirl'],
    ['floor', 'out.surfaces'], ['env', 'out.environment'],
    ['back', 'out.lights'], ['front', 'out.lights'], ['accent', 'out.lights'],
    ['cam', 'out.camera'],
  ], 'XPBD GPU cloth sheets stirred by volumetric smoke, paired with harmonic audio strings and cathedral ribs.');
  if (secondCloth) {
    g.nodes.push({
      id: 'cloth2', type: 'clothSheet', x: 0, y: 0,
      values: { ...defaultValues(NODE_BY_TYPE.get('clothSheet')!), x: 0.95, y: r.range(2.2, 2.8), z: r.range(-0.7, -0.15), width: r.range(1.6, 2.3), drop: r.range(1.9, 2.5), pin: r.pick(['top', 'corners']), windX: r.range(-0.9, 0.9), windZ: r.range(0.3, 1.2), albedo: mood.rim, sss: 0.55, finish: 'iridescent' },
    });
    connect(g, { from: { node: 'cloth2', port: 'out' }, to: { node: 'out', port: 'cloth' } });
  }
  return layoutGraph(g);
}

/** 6. Botanical & Porcelain Relic: fluted porcelain/petal sculpture + wax/opal subsurface scattering + warped pollen shards + plinth. */
function buildBotanicalRelic(seed: number, r: Rng, tag: string): ApparitionGraph {
  const mood = r.pick(LIGHT_MOODS);
  const vessel = r.next() < 0.5;
  const g = buildGraph('wild-' + (seed >>> 0), `${r.pick(vessel ? ['Porcelain Kiln', 'Opal Amphora', 'Alabaster Whorl'] : ['Wax Bloom', 'Opal Corolla', 'Velvet Flora'])} ${tag}`, [
    // The vessel is a closed whorl of cupped blades (the Porcelain Courses node was retired).
    ['formA', vessel ? 'whorl' : 'petals', vessel
      ? { count: r.count(28, 64), length: r.range(0.5, 0.9), open: r.range(0.3, 0.9), closed: r.range(0.05, 0.25), cup: r.range(0.2, 0.7), width: r.range(50, 120), rise: r.range(0.1, 0.3), detail: '96' }
      : { count: r.count(42, 128), length: r.range(0.65, 1.25), open: r.range(-0.2, 0.85), curl: r.range(-1.2, 1.4), width: r.range(24, 62), detail: '96' }],
    ['deformA', r.pick(['noiseDisplace', 'twist', 'radialWave']), { amount: r.range(0.04, 0.16), amplitude: r.range(0.04, 0.16), scale: r.range(1.4, 3.2), speed: r.range(0.25, 0.8) }],
    ['glowA', 'glowPulse', { speed: r.range(0.14, 0.4), sharpness: r.count(8, 24), gain: r.range(0.45, 1.3) }],
    ['matA', 'pbrMetal', { albedo: r.pick([[240, 232, 214], [244, 212, 186], [204, 232, 242], [234, 198, 224]]), metallic: r.range(0, 0.25), roughness: r.range(0.16, 0.42), clearcoat: r.range(0.45, 0.95), glow: r.range(1.6, 5.5), ...finishValues(r, ['porcelain', 'opal', 'wax', 'velvet']) }],
    // Warped SDF shell with scattered crystal pollen shards
    ['sdf', 'sdfShape', { shape: r.pick(['gyroid', 'torus', 'sphere']), size: r.range(0.55, 0.95), y: 0.95 }],
    ['warp', 'sdfWarp', { mode: r.pick(['ripple', 'polar', 'twist']), amount: r.range(0.3, 1.2), scale: r.range(1.4, 3.2), speed: r.range(0.2, 0.65) }],
    ['pollen', 'sdfScatter', { count: r.count(120, 320), spread: r.range(0.85, 1.4), size: r.range(0.025, 0.065), thickness: r.range(0.25, 0.7), offset: r.range(0.06, 0.22) }],
    ['burst', 'kickBurst', { amount: r.range(0.08, 0.25) }],
    ['matB', 'pbrMetal', { albedo: r.color(200, 255), metallic: r.range(0.6, 1), roughness: r.range(0.06, 0.25), clearcoat: 0.8, glow: r.range(3, 8), ...finishValues(r, ['opal', 'iridescent', 'mercury']) }],
    ['coords', 'strandCoords'],
    ['pal', 'colorPalette', { palette: r.pick(['porcelain', 'molten', 'aurora', 'obsidian-gold']), gain: r.range(0.7, 1.35) }],
    ['bloomCtl', 'expose', { name: 'Bloom Pulse', group: 'Form', min: 0, max: 2, default: 1 }],
    ['swarm', 'particleSwarm', { count: r.count(60000, 180000), centerY: 1.1, spread: 3.0, height: 2.4, size: r.range(0.003, 0.007), flow: r.range(0.12, 0.4), color: mood.key }],
    ['plinth', 'stageSurface', { shape: 'cube', x: 0, y: 0.08, z: 0, scaleX: 1.5, scaleY: 0.16, scaleZ: 1.5, albedo: [26, 26, 30], metallic: 0.1, roughness: 0.12, clearcoat: 0.95, finish: 'wet-rock', finishAmount: 0.35 }],
    ['floor', 'stageSurface', { shape: 'plane', y: 0, scaleX: 28, scaleY: 1, scaleZ: 28, albedo: [14, 14, 18], metallic: 0.12, roughness: 0.09, clearcoat: 0.85 }],
    ['env', 'environment', { kind: r.next() < 0.55 ? 'dusk' : 'studio', azimuth: r.range(-2.4, 2.4), elevation: r.range(0.16, 0.52), sunIntensity: r.range(100, 280), strips: r.range(6, 16), ssr: r.range(0.7, 0.95), taa: true, caustics: 'off', streak: r.range(0.003, 0.012), dispersion: 0.002 }],
    ['key', 'spotlight', { x: r.range(-2.6, -1.2), y: r.range(3.0, 4.6), z: r.range(1.6, 3.0), color: mood.key, intensity: r.count(1200, 2400), angle: r.range(0.38, 0.65) }],
    ['rim', 'spotlight', { x: r.range(1.4, 2.8), y: r.range(2.2, 4.0), z: r.range(-2.8, -1.4), color: mood.rim, intensity: r.count(1400, 2600), angle: r.range(0.4, 0.68) }],
    ['cam', 'camera', { orbit: r.range(-0.7, 0.7), distance: r.range(2.8, 3.9), height: r.range(0.2, 0.85), targetY: 0.92, lens: r.count(42, 68), focus: 3.2, fStop: r.range(1.6, 3.0), bloom: r.range(0.04, 0.1), exposure: r.range(0.95, 1.18), orbitSpeed: r.range(-0.2, 0.2) || 0.12, dolly: r.range(0.12, 0.35), drift: r.range(0.03, 0.1) }],
    ['haze', 'smoke', { haze: r.range(0.006, 0.018) }],
    ['out', 'output'],
  ], [
    ['formA', 'deformA.in'], ['deformA', 'glowA.in'], ['coords.along', 'pal.input'], ['pal', 'glowA.color'], ['bloomCtl', 'glowA.gain'],
    ['glowA', 'out.meshA'], ['matA', 'out.materialA'],
    ['sdf', 'warp.in'], ['warp', 'pollen.field'], ['pollen', 'burst.in'], ['burst', 'out.meshB'], ['matB', 'out.materialB'],
    ['swarm', 'out.particles'], ['plinth', 'out.surfaces'], ['floor', 'out.surfaces'], ['env', 'out.environment'],
    ['key', 'out.lights'], ['rim', 'out.lights'], ['cam', 'out.camera'], ['haze', 'out.smoke'],
  ], 'Subsurface porcelain or botanical sculpture on a museum plinth with warped-SDF crystal pollen.');
  return layoutGraph(g);
}

/** 7. Kinetic Torus & Vortex Orrery: braided (p,q) torus knots + radial symmetry clone + shattering ring + phase-driven spectrum. */
function buildKineticOrrery(seed: number, r: Rng, tag: string): ApparitionGraph {
  const mood = r.pick(LIGHT_MOODS);
  const [p, q] = r.pick([[2, 3], [3, 5], [3, 7], [4, 7], [5, 8], [2, 5]]);
  const g = buildGraph('wild-' + (seed >>> 0), `${r.pick(['Harmonic Orrery', 'Vortex Knot', 'Chromatic Gyro', 'Kinetic Braid'])} ${tag}`, [
    ['knot', 'torusKnot', { count: r.count(24, 72), p, q, major: r.range(0.62, 1.05), minor: r.range(0.22, 0.42), spread: r.range(0.06, 0.22), radius: r.range(5, 13), flat: r.range(0.2, 0.85), spin: r.range(-0.65, 0.65) || 0.32 }],
    ['vortex', 'vortex', { swirl: r.range(-2.8, 2.8), pull: r.range(-0.35, 0.35), lift: r.range(0.1, 0.45), speed: r.range(0.25, 0.85) }],
    ['clone', 'radialClone', { copies: r.count(2, 5) }],
    ['glowA', 'glowPulse', { speed: r.range(0.25, 0.7), sharpness: r.count(10, 28), gain: r.range(0.8, 1.8) }],
    ['matA', 'pbrMetal', { albedo: r.color(180, 250), metallic: r.range(0.75, 1), roughness: r.range(0.03, 0.18), clearcoat: r.range(0.5, 1), glow: r.range(4, 12), ...finishValues(r, ['iridescent', 'mercury', 'turned', 'brushed']) }],
    ['ring', r.next() < 0.5 ? 'blockRing' : 'monolithArray', { layout: 'ring', count: r.count(96, 280), radiusM: r.range(1.25, 1.9), spreadY: r.range(0.7, 1.5), height: r.range(0.5, 1.1), thickness: 0.08, size: r.range(0.04, 0.09), speed: r.range(-0.4, 0.4) }],
    ['mem', 'memory', { speed: r.range(0.8, 1.6), pressure: 0.4, fracture: 0.35 }],
    ['shatter', 'shatter', { amount: r.range(0.18, 0.65), spin: r.range(0.8, 2.2) }],
    ['tintB', 'emissionTint', { amount: 0.3 }],
    ['matB', 'pbrMetal', { albedo: r.color(130, 235), metallic: r.range(0.5, 1), roughness: r.range(0.05, 0.28), clearcoat: 0.75, glow: r.range(4, 10), ...finishValues(r, ['mercury', 'hammered', 'opal', 'iridescent']) }],
    // Signals: time + strand along -> cosine palette; audio bass -> vortex swirl; kick -> ring emission
    ['bands', 'audioBands', { gain: r.range(1.0, 2.0) }],
    ['drums', 'kickSnare', { gain: r.range(0.8, 1.6) }],
    ['coords', 'strandCoords'],
    ['time', 'time'],
    ['phaseMix', 'math', { op: 'add' }],
    ['pal', 'colorPalette', { palette: r.pick(PALETTE_MODES), cycles: r.range(0.7, 2.0), gain: r.range(0.9, 1.6) }],
    ['surge', 'expose', { name: 'Vortex Drive', group: 'Performance', min: 0, max: 3, default: r.range(0.9, 1.8) }],
    ['fractureCtl', 'expose', { name: 'Shatter', group: 'Performance', min: 0, max: 1, default: r.range(0.15, 0.5) }],
    ['swarm', 'particleSwarm', { count: r.count(100000, 280000), centerY: 1.0, spread: 3.6, height: 2.8, size: r.range(0.003, 0.007), flow: r.range(0.25, 0.8), color: mood.accent }],
    ['floor', 'stageSurface', { shape: 'plane', y: 0, scaleX: 30, scaleY: 1, scaleZ: 30, albedo: [12, 14, 18], metallic: 0.3, roughness: 0.06, clearcoat: 1.0 }],
    ['env', 'environment', { kind: r.next() < 0.3 ? 'dusk' : 'studio', azimuth: r.range(-2.6, 2.6), elevation: r.range(0.15, 0.55), sunIntensity: r.range(70, 220), strips: r.range(6, 20), ssr: r.range(0.8, 1), taa: true, caustics: 'off', streak: r.range(0.01, 0.032), dispersion: r.range(0.003, 0.009) }],
    ['key', 'spotlight', { x: r.range(-3.0, -1.4), y: r.range(3.2, 5.2), z: r.range(1.6, 3.4), color: mood.key, intensity: r.count(1500, 2800), angle: r.range(0.35, 0.65), gobo: r.range(0.35, 0.8), goboScale: r.range(2.2, 4.6) }],
    ['rim', 'spotlight', { x: r.range(1.6, 3.4), y: r.range(2.4, 4.4), z: r.range(-3.2, -1.6), color: mood.rim, intensity: r.count(1600, 3000), angle: r.range(0.4, 0.7) }],
    ['accent', 'spotlight', { x: r.range(-1.8, 1.8), y: r.range(4.2, 6.0), z: r.range(-2.4, 1.2), color: mood.accent, intensity: r.count(1000, 2200), angle: r.range(0.3, 0.6) }],
    ['cam', 'camera', { orbit: r.range(-1.0, 1.0), distance: r.range(3.1, 4.4), height: r.range(0.2, 0.95), targetY: 0.95, lens: r.count(28, 48), focus: 3.5, fStop: r.range(1.8, 3.8), bloom: r.range(0.06, 0.14), exposure: r.range(0.95, 1.24), orbitSpeed: r.range(-0.32, 0.32) || 0.2, dolly: r.range(0.2, 0.55), drift: r.range(0.05, 0.15) }],
    ['haze', 'smoke', { haze: r.range(0.01, 0.028) }],
    ['out', 'output'],
  ], [
    ['knot', 'vortex.in'], ['bands.bass', 'vortex.swirl'], ['vortex', 'clone.in'], ['clone', 'glowA.in'],
    ['coords.along', 'phaseMix.a'], ['time.phase', 'phaseMix.b'], ['phaseMix', 'pal.input'], ['pal', 'glowA.color'], ['surge', 'glowA.gain'],
    ['glowA', 'out.meshA'], ['matA', 'out.materialA'],
    ['fractureCtl', 'mem.fracture'], ['ring', 'shatter.in'], ['shatter', 'tintB.in'], ['pal', 'tintB.color'], ['drums.kick', 'tintB.amount'],
    ['tintB', 'out.meshB'], ['matB', 'out.materialB'],
    ['swarm', 'out.particles'], ['floor', 'out.surfaces'], ['env', 'out.environment'],
    ['key', 'out.lights'], ['rim', 'out.lights'], ['accent', 'out.lights'],
    ['cam', 'out.camera'], ['haze', 'out.smoke'],
  ], 'Harmonic torus-knot vortex with radial symmetry, audio-reactive shattering ring, and anamorphic optics.');
  return layoutGraph(g);
}

export type RandomMode = 'wild' | 'ocean' | 'space' | 'sculpture' | 'particles';

/** Generate a complete, compilable Apparition world.
 *  - `wild`: synthesizes across 8 structurally distinct 3D world archetypes (refractive glass,
 *    strange attractors, brutalist monoliths, MLS-MPM matter, GPU cloth cathedrals, porcelain
 *    botanicals, kinetic torus orreries, and Mercurial hybrid ecosystems).
 *  - `ocean` / `space`: pelagic or outer-space Mercurial ecosystems.
 *  - `sculpture`: standalone sculptural form with live auto-published controls. */
export function randomGraph(seed: number, mode: RandomMode = 'wild'): ApparitionGraph {
  if (mode === 'sculpture') return randomSculpture(seed);
  if (mode === 'particles') return randomParticles(seed);
  const r = makeRng(seed);
  const tag = (seed >>> 0).toString(36).toUpperCase();
  if (mode === 'ocean' || mode === 'space') return buildMercurialWorld(seed, mode, r, tag);

  // Wild mode: deterministic round-robin + hash distribution across all 8 distinct archetypes
  const archetype = ((seed >>> 0) + Math.floor(r.next() * 8)) % 8;
  switch (archetype) {
    case 0: return buildRefractiveSanctuary(seed, r, tag);
    case 1: return buildAttractorEngine(seed, r, tag);
    case 2: return buildBrutalistMonoliths(seed, r, tag);
    case 3: return buildAlchemicalMatter(seed, r, tag);
    case 4: return buildClothCathedral(seed, r, tag);
    case 5: return buildBotanicalRelic(seed, r, tag);
    case 6: return buildKineticOrrery(seed, r, tag);
    default: return buildMercurialWorld(seed, 'wild', r, tag);
  }
}

/** Structurally mutate an existing graph (add/insert deformers, live cosine palettes,
 *  companion meshes, engine subsystems, finishes, or camera motion) while preserving a
 *  valid, compilable result. */
export function mutateTopology(graph: ApparitionGraph, seed = Math.floor(Math.random() * 0xffffffff)): ApparitionGraph {
  const r = makeRng(seed);
  const next: ApparitionGraph = JSON.parse(JSON.stringify(graph));
  const out = next.nodes.find((n) => n.type === 'output');
  if (!out) return next;

  const hasWireInto = (nodeId: string, port: string) => next.wires.some((w) => w.to.node === nodeId && w.to.port === port);
  const add = (type: string, overrides: Record<string, ParamValue> = {}) => {
    const def = NODE_BY_TYPE.get(type)!;
    const id = newNodeId(next, type);
    next.nodes.push({ id, type, x: 0, y: 0, values: { ...defaultValues(def), ...overrides } });
    return id;
  };

  const candidates: Array<() => boolean> = [];

  // 1. Insert a new deformer inline on meshA or meshB
  const meshEdgeIdx = next.wires.findIndex((w) => w.to.node === out.id && (w.to.port === 'meshA' || w.to.port === 'meshB'));
  if (meshEdgeIdx >= 0) {
    candidates.push(() => {
      const edge = next.wires[meshEdgeIdx];
      const defType = r.pick(['vortex', 'noiseDisplace', 'curl', 'twist', 'radialWave', 'standingWave', 'kickBurst', 'radialClone']);
      const id = add(defType, {
        amount: r.range(0.08, 0.32), swirl: r.range(-2.6, 2.6), amplitude: r.range(0.05, 0.18),
        scale: r.range(1.0, 3.0), speed: r.range(0.25, 0.8), copies: r.count(2, 6),
      });
      next.wires.splice(meshEdgeIdx, 1);
      connect(next, { from: edge.from, to: { node: id, port: 'in' } });
      connect(next, { from: { node: id, port: 'out' }, to: edge.to });
      return true;
    });
  }

  // 2. Wire a live Cosine Color Palette into an unwired glowPulse / emissionTint color pin
  const glowNode = next.nodes.find((n) => (n.type === 'glowPulse' || n.type === 'emissionTint') && !hasWireInto(n.id, 'color'));
  if (glowNode) {
    candidates.push(() => {
      const coordsId = next.nodes.find((n) => n.type === 'strandCoords')?.id ?? add('strandCoords');
      const palId = add('colorPalette', { palette: r.pick(PALETTE_MODES), cycles: r.range(0.7, 2.0), gain: r.range(0.9, 1.6) });
      connect(next, { from: { node: coordsId, port: 'along' }, to: { node: palId, port: 'input' } });
      connect(next, { from: { node: palId, port: 'out' }, to: { node: glowNode.id, port: 'color' } });
      return true;
    });
  }

  // 3. Upgrade or swap surface finish on pbrMetal or world coating
  const matNode = next.nodes.find((n) => n.type === 'pbrMetal' || n.type === 'coating');
  if (matNode) {
    candidates.push(() => {
      const fv = finishValues(r);
      Object.assign(matNode.values, fv);
      return true;
    });
  }

  // 4. Add a companion mesh on meshB (or meshA if vacant)
  const freeMeshPort = !hasWireInto(out.id, 'meshA') ? 'meshA' : !hasWireInto(out.id, 'meshB') ? 'meshB' : null;
  if (freeMeshPort) {
    const matPort = freeMeshPort === 'meshA' ? 'materialA' : 'materialB';
    candidates.push(() => {
      const formType = r.pick(['torusKnot', 'attractor', 'monolithArray', 'blockRing', 'mirrorOrbs', 'petals']);
      const formId = add(formType, {
        count: formType === 'monolithArray' ? r.count(28, 72) : formType === 'mirrorOrbs' ? r.count(16, 42) : r.count(24, 64),
        p: r.count(2, 5), q: r.count(3, 7),
        system: r.pick(['aizawa', 'lorenz', 'thomas', 'halvorsen']),
        layout: r.pick(['ring', 'radial', 'spiral']),
      });
      const matId = add('pbrMetal', { albedo: r.color(140, 245), metallic: r.range(0.4, 1), roughness: r.range(0.05, 0.3), ...finishValues(r) });
      connect(next, { from: { node: formId, port: 'out' }, to: { node: out.id, port: freeMeshPort } });
      if (!hasWireInto(out.id, matPort)) {
        connect(next, { from: { node: matId, port: 'out' }, to: { node: out.id, port: matPort } });
      }
      return true;
    });
  }

  // 5. Add an engine subsystem (environment sky+SSR, reflective floor, particle swarm, cloth sheet, or matter)
  const isMercurial = hasWireInto(out.id, 'pelagic');
  if (!isMercurial && !hasWireInto(out.id, 'environment')) {
    candidates.push(() => {
      const envId = add('environment', {
        kind: r.pick(['dusk', 'studio']), azimuth: r.range(-2.6, 2.6), elevation: r.range(0.14, 0.5),
        sunIntensity: r.range(90, 300), strips: r.range(5, 16), ssr: r.range(0.75, 1), taa: true,
        caustics: hasWireInto(out.id, 'glass') || hasWireInto(out.id, 'matter') ? 'auto' : 'off',
        streak: r.range(0.005, 0.022),
      });
      connect(next, { from: { node: envId, port: 'out' }, to: { node: out.id, port: 'environment' } });
      return true;
    });
  }
  if (!isMercurial && !hasWireInto(out.id, 'surfaces')) {
    candidates.push(() => {
      const flId = add('stageSurface', { shape: 'plane', y: 0, scaleX: 28, scaleY: 1, scaleZ: 28, albedo: [14, 16, 20], metallic: 0.25, roughness: 0.07, clearcoat: 0.95 });
      connect(next, { from: { node: flId, port: 'out' }, to: { node: out.id, port: 'surfaces' } });
      return true;
    });
  }
  if (!isMercurial && !hasWireInto(out.id, 'particles')) {
    candidates.push(() => {
      const mood = r.pick(LIGHT_MOODS);
      const swId = add('particleSwarm', { count: r.count(90000, 260000), color: mood.rim, flow: r.range(0.18, 0.65) });
      connect(next, { from: { node: swId, port: 'out' }, to: { node: out.id, port: 'particles' } });
      return true;
    });
  }
  if (!isMercurial && !hasWireInto(out.id, 'cloth')) {
    candidates.push(() => {
      const mood = r.pick(LIGHT_MOODS);
      const clId = add('clothSheet', { x: 0, y: 2.5, z: -0.65, width: 2.4, drop: 2.1, pin: r.pick(['top', 'corners']), albedo: mood.accent, sss: 0.55, finish: r.pick(['velvet', 'iridescent', 'opal']) });
      connect(next, { from: { node: clId, port: 'out' }, to: { node: out.id, port: 'cloth' } });
      return true;
    });
  }
  if (!isMercurial && !hasWireInto(out.id, 'glass') && !hasWireInto(out.id, 'matter')) {
    candidates.push(() => {
      const mId = add('matterSystem', { style: r.pick(['mercury', 'water', 'lava', 'ink']), nozzleX: r.range(-0.35, 0.35), swirl: r.range(-3, 3), preset: r.pick(['morph-glass', 'gold-pour', 'gold-over-glass']), deform: r.range(0.15, 0.5), goo: r.range(0.8, 1.6), backdrop: 'black' });
      connect(next, { from: { node: mId, port: 'out' }, to: { node: out.id, port: 'matter' } });
      return true;
    });
  }

  // 6. Animate camera or add an accent gobo spotlight
  const camNode = next.nodes.find((n) => n.type === 'camera');
  if (camNode) {
    candidates.push(() => {
      camNode.values.orbitSpeed = r.range(-0.32, 0.32) || 0.16;
      camNode.values.dolly = r.range(0.15, 0.5);
      camNode.values.drift = r.range(0.04, 0.14);
      return true;
    });
  }

  // Shuffle and apply up to 2 structural mutations that keep the graph valid
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(r.next() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }
  let applied = 0;
  for (const step of candidates) {
    const snap = JSON.stringify(next);
    if (step()) {
      const check = compileGraph(next);
      if (check.issues.length === 0) {
        applied++;
        if (applied >= 2) break;
      } else {
        const reverted: ApparitionGraph = JSON.parse(snap);
        next.nodes = reverted.nodes;
        next.wires = reverted.wires;
      }
    }
  }
  return layoutGraph(next);
}
