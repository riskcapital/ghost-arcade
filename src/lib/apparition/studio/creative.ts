import { compatible, newNodeId, type ApparitionGraph, type GraphWire, type GraphNode, type PortType } from './graph';
import { NODE_BY_TYPE, inputPins, defaultValues, type NodeDef } from './nodes';
import { buildGraph, layoutGraph, worldGraph } from './templates';

export function acceptsControl(dest: NodeDef, type: PortType, source?: string): boolean {
  // Per-vertex signals cannot modulate an entire simulation.
  if (dest.family !== 'world' && dest.type !== 'fluidSmoke') return true;
  if (type === 'scalar') return source === 'expose' || source === 'midiCc';
  if (type === 'color') return source === 'colorControl';
  return true;
}

export function connect(g: ApparitionGraph, wire: GraphWire, moving = -1) {
  const { from, to } = wire;
  const def = (id: string) => NODE_BY_TYPE.get(g.nodes.find((n) => n.id === id)?.type ?? '');
  const source = def(from.node)?.outputs.find((p) => p.key === from.port);
  const dest = def(to.node);
  const pin = dest && inputPins(dest).find((p) => p.key === to.port);
  if (!pin || !source || !compatible(source.type, pin.type)) return false;
  if (!acceptsControl(dest!, pin.type, def(from.node)?.type)) return false;
  const remaining = g.wires.filter((_, i) => i !== moving);
  const seen = new Set([to.node]);
  for (const id of seen) for (const w of remaining) if (w.from.node === id) seen.add(w.to.node);
  if (seen.has(from.node)) return false;
  const same = (w: GraphWire) => w.to.node === to.node && w.to.port === to.port;
  if (remaining.some((w) => same(w) && w.from.node === from.node && w.from.port === from.port)) return false;
  g.wires = remaining.filter((w) => pin.multi || !same(w)).concat(wire);
  return true;
}

export function suggestions(g: ApparitionGraph, selected: GraphNode | null, wireIndex: number | null) {
  const output = g.nodes.find((n) => n.type === 'output');
  const list: { label: string; apply: () => ApparitionGraph }[] = [];
  if (!output) return list;
  const node = selected ?? g.nodes.find((n) => n.id === g.wires[wireIndex ?? -1]?.from.node);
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
        return layoutGraph(next);
      },
    });
  }
  const vacant = (port: string) => !g.wires.some((w) => w.to.node === output.id && w.to.port === port);
  const mesh = ['meshA', 'meshB'].find(vacant);
  const world = g.nodes.find(n => n.type === 'world' && g.wires.some(w => w.from.node === n.id && w.to.node === output.id));
  const free = (id: string, key: string) => !g.wires.some(w => w.to.node === id && w.to.port === key);
  if (node && source) {
    const edge =
      wireIndex === null
        ? g.wires.find((w) => w.from.node === node.id && w.from.port === source.key)
        : g.wires[wireIndex];
    if (['geo', 'blocks', 'strands'].includes(source.type) && edge && edge.from.port === source.key) {
      insert('curl', 'Let the tips drift', edge);
      insert('radialWave', 'Send a wave outward', edge);
      insert('glowPulse', 'Run light along the form', edge);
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
            return layoutGraph(next);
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
                return layoutGraph(next);
              },
            });
            if (list.length === 3) return list;
          }
        }
      }
    }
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
  if (mesh) insert('petals', 'Grow a petal fan', undefined, mesh);
  if (!vacant('meshA') && vacant('materialA')) insert('pbrMetal', 'Shape surface reflections', undefined, 'materialA');
  if (!root && vacant('camera')) insert('camera', 'Frame the scene', undefined, 'camera');
  if (vacant('smoke')) insert('smoke', 'Add atmosphere', undefined, 'smoke');
  return list.slice(0, 3);
}

function randomSculpture(seed: number) {
  let state = seed >>> 0;
  const rand = () => (state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296;
  const pick = (a: string[]) => a[Math.floor(rand() * a.length)];
  const color = (): [number, number, number] =>
    [0, 1, 2].map(() => Math.floor(60 + 195 * rand())) as [number, number, number];
  const shape = pick(['petals', 'helix', 'catenary', 'blockRing', 'ribbonArray', 'blockGrid']);
  const deformation = pick(['standingWave', 'radialWave', 'twist', 'bend']);
  const g = buildGraph(
    'drift-' + seed,
    'Drift ' + seed,
    [
      ['body', shape],
      ['wave', deformation],
      ['flow', 'curl', { amount: 0.02 + rand() * 0.2, speed: 0.12 + rand() * 0.6 }],
      ['glow', 'glowPulse', { color: color(), gain: 0.2 + rand(), speed: 0.12 + rand() * 0.3 }],
      ['surface', 'pbrMetal', { albedo: color(), metallic: rand(), roughness: 0.08 + rand() * 0.46 }],
      ['rim', 'rimLight'],
      ['lamp', 'spotlight'],
      ['cam', 'camera'],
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
    const type = pick(['mirrorOrbs', 'helix', 'petals']);
    g.nodes.push({
      id: 'satellites',
      type,
      x: 0,
      y: 0,
      values: { ...defaultValues(NODE_BY_TYPE.get(type)!), count: Math.floor(rand() * 22) + 3 },
    });
    connect(g, { from: { node: 'satellites', port: 'out' }, to: { node: 'out', port: 'meshB' } });
  }
  g.autoControls = true;
  return layoutGraph(g);
}

export type RandomMode = 'wild' | 'ocean' | 'space' | 'sculpture';

/** A population has a lead, supporting species and a shared performance gesture.
 * Keep the busiest webs sparse in other large bodies to leave openings for flight. */
export function randomGraph(seed: number, mode: RandomMode = 'wild'): ApparitionGraph {
  if (mode === 'sculpture') return randomSculpture(seed);
  let state = seed >>> 0;
  const rand = () => {
    let t = state = (state + 0x6d2b79f5) >>> 0;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(items: T[]) => items[Math.floor(rand() * items.length)];
  const range = (lo: number, hi: number) => Math.round((lo + rand() * (hi - lo)) * 100) / 100;
  const count = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
  const space = mode === 'space' || (mode === 'wild' && rand() < 0.5);
  const lead = pick(['melt', 'bloom', 'web', 'choir', space ? 'relic' : 'forest', 'machine']);
  const web = lead === 'web', melt = lead === 'melt', forest = lead === 'forest';
  const bloom = lead === 'bloom', choir = lead === 'choir', machine = lead === 'machine';
  const title = {
    web: 'Ion Lace', melt: 'Chrome Fever', bloom: 'Nerve Bloom', choir: 'Glass Migration',
    forest: 'Ghost Orchard', relic: 'Orbital Ruins', machine: 'Signal Engine',
  }[lead]!;
  const g = worldGraph('wild-' + (seed >>> 0), title + ' ' + (seed >>> 0).toString(36).toUpperCase(), {
    world: space ? 'space' : 'ocean', seed: count(0, 65535), hue: count(0, 359),
    spectrum: melt ? range(0.18, 0.52) : range(0.52, 1), shadow: range(0.62, 1),
    electric: web ? range(1.35, 1.75) : range(1.28, 2.1), water: range(0.58, 1.55),
    scale: web || machine ? range(0.7, 0.98) : range(0.87, 1.26), scaleVariety: range(0.6, 1),
    travelSpeed: forest ? range(1.1, 2) : range(1.6, 4.4), lifeSpeed: range(0.84, 1.66),
    bankStrength: range(0.25, 0.91), lens: count(21, 33), iris: range(1.4, 3.8),
    fog: space ? 0.002 : 0.004, bloom: range(0.07, 0.14),
    noiseScale: range(0.5, 2.1), turbulence: range(0.64, 1.42),
    audioDrive: range(1.5, 2.6), bassForce: range(1.1, 1.95), impact: range(1, 1.82),
    spark: range(1.14, 1.94), release: range(0.28, 1.45),
    mirrors: melt ? count(88, 124) : bloom && rand() < 0.5 ? 0 : count(12, web ? 30 : 58),
    fusion: range(0.74, 1), glassShare: melt ? range(0.02, 0.18) : range(0.12, 0.56),
    lavaGlow: range(0.86, 2.14), crystals: lead === 'relic' ? count(64, 90) : rand() < 0.33 ? 0 : count(7, space ? 52 : 23),
    medusae: bloom ? count(38, 48) : melt && rand() < 0.5 ? 0 : count(9, web ? 16 : 32),
    species: pick(['ribbonfish', 'choir', 'crown', 'vessel', 'pilgrim', 'bloom']),
    headVariety: range(0.26, 1), tendrilFlow: range(1.1, 1.95), recoverySeconds: range(1.1, 6),
    filament: range(1.05, bloom ? 2.42 : 1.68), thickness: range(0.94, 1.88), anemoneGlow: range(1, 1.98),
    garden: forest || (!space && rand() < 0.38), plants: count(32, 64), plantHeight: range(0.9, 1.82),
    plantGlow: range(1.04, 1.92), rays: choir ? count(128, 224) : rand() < 0.55 ? 0 : count(24, 80),
    wakeStrength: range(1, 2.36), grains: count(12, 29) * 10000, current: range(0.25, 0.84),
    grainSize: range(4, 9) / 1000, nodes: count(web ? 34 : 7, web ? 46 : 23) * 32,
    reach: web ? range(1.42, 1.78) : range(1.38, 2.28), lineWidth: range(0.68, 1.58),
    spores: rand() < 0.21 ? 0 : range(0.26, 1.22), curl: range(0.2, 0.49),
    smokeEnabled: !web && rand() < 0.25, smokeDensity: range(0.06, 0.19), smokeSwirl: range(0.88, 2.25),
  });

  // One gesture drives several systems together. All cables remain editable.
  const macro = buildGraph('macro', 'Surge', [
    ['surge', 'expose', { name: 'Surge', group: 'Performance', min: 0, max: 2, default: range(0.86, 1.5) }],
  ], [['surge', 'world.turbulence'], ['surge', 'response.impact'],
    ['surge', bloom ? 'tendrils.tendrilFlow' : 'plankton.lineWidth']]);
  g.nodes.push(...macro.nodes);
  g.wires.push(...macro.wires);
  if (machine) {
    const body = pick(['blockRing', 'petals', 'helix', 'ribbonArray']);
    const accent = buildGraph('accent', 'Engine', [
      ['body', body, body === 'blockRing' ? { count: count(180, 440), radiusM: 1.8, spreadY: 1.8 } :
        body === 'petals' ? { count: count(48, 125), length: 1.35, curl: range(-1.6, 1.6) } :
        body === 'helix' ? { count: count(7, 16), radiusM: 0.88, height: 2.4, turns: range(0.8, 1.9), radius: 11 } :
        { count: count(52, 128), layout: 'sphere', flat: 0.84, radius: 9 }],
      ['bend', 'bend', { amount: range(-2.2, -1.18) }],
      ['wave', 'curl', { amount: range(0.22, 0.4), scale: range(0.7, 1.24), speed: 0.6 }], ['burst', 'kickBurst', { amount: range(0.18, 0.52) }],
      ['glow', 'glowPulse', { color: pick<[number,number,number]>([[255, 42, 87], [32, 244, 255], [206, 252, 72]]), speed: 0.52 }],
      ['surface', 'pbrMetal', { metallic: range(0.34, 1), roughness: range(0.1, 0.32) }],
    ], [['body', 'bend.in'], ['bend', 'wave.in'], ['wave', 'burst.in'], ['burst', 'glow.in'], ['surge', 'glow.gain'],
        ['glow', 'out.meshA'], ['surface', 'out.materialA']]);
    g.nodes.unshift(...accent.nodes);
    g.wires.push(...accent.wires);
  }
  const coat = g.nodes.find(n => n.type === 'coating')!;
  coat.values.finish = pick(['polished', 'mercury', 'iridescent', 'opal', 'frosted', 'porcelain']);
  coat.values.finishAmount = range(0.35, 0.82);
  return layoutGraph(g);
}
