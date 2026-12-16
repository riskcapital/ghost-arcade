import { compatible, newNodeId, type ApparitionGraph, type GraphWire, type GraphNode } from './graph';
import { NODE_BY_TYPE, inputPins, defaultValues } from './nodes';
import { buildGraph, layoutGraph } from './templates';
import { keepLayout, nextWireId } from './document';

/**
 * Add `wire`, replacing whatever occupies a single input. `moving` is the id
 * (or index, for old callers) of a wire being rerouted: it is removed in the
 * same step, so a fan-out reroutes only that branch. Rejects incompatible
 * types, cycles and exact duplicates without touching the graph.
 */
export function connect(g: ApparitionGraph, wire: GraphWire, moving: string | number = -1) {
  const { from, to } = wire;
  const def = (id: string) => NODE_BY_TYPE.get(g.nodes.find((n) => n.id === id)?.type ?? '');
  const source = def(from.node)?.outputs.find((p) => p.key === from.port);
  const dest = def(to.node);
  const pin = dest && inputPins(dest).find((p) => p.key === to.port);
  if (!pin || !source || !compatible(source.type, pin.type)) return false;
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
  function insert(type: string, label: string, edge?: GraphWire, target?: string) {
    list.push({
      label,
      apply: () => {
        const next = copy(),
          def = NODE_BY_TYPE.get(type)!,
          id = newNodeId(next, type);
        next.nodes.push({ id, type, x: 0, y: 0, values: defaultValues(def) });
        if (edge) connect(next, { from: edge.from, to: { node: id, port: 'in' } });
        connect(next, { from: { node: id, port: 'out' }, to: edge?.to ?? { node: output!.id, port: target! } });
        return keepLayout(g, next);
      },
    });
  }
  const vacant = (port: string) => !g.wires.some((w) => w.to.node === output.id && w.to.port === port);
  const mesh = ['meshA', 'meshB'].find(vacant);
  if (node && source) {
    const edge =
      picked ?? g.wires.find((w) => w.from.node === node.id && w.from.port === source.key);
    if (['geo', 'blocks', 'strands'].includes(source.type) && edge && edge.from.port === source.key) {
      insert('curl', 'Let the tips drift', edge);
      insert('radialWave', 'Send a wave outward', edge);
      insert('glowPulse', 'Run light along the form', edge);
    } else if (!edge) {
      const dest = g.nodes.find((n) => n.type === 'output')!;
      const pins = inputPins(NODE_BY_TYPE.get(dest.type)!);
      const pin = pins.find((p) => compatible(source.type, p.type) && (p.multi || vacant(p.key)));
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
  if (mesh) insert('petals', 'Grow a petal fan', undefined, mesh);
  if (vacant('materialA')) insert('pbrMetal', 'Shape surface reflections', undefined, 'materialA');
  if (vacant('camera')) insert('camera', 'Frame the scene', undefined, 'camera');
  if (vacant('smoke')) insert('smoke', 'Add atmosphere', undefined, 'smoke');
  return list.slice(0, 3);
}

export function randomGraph(seed: number) {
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
  return layoutGraph(g);
}
