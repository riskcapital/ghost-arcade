/**
 * Preview-only graphs for the Studio monitor. Solo routes one form through
 * neutral lighting and a fitted camera; auto-audition does the same for the
 * first viable form of an incomplete graph. These graphs are compiled for
 * the private preview only and never become part of the saved draft.
 */
import { compatible, type ApparitionGraph, type GraphNode } from './graph';
import { NODE_BY_TYPE, defaultValues, inputPins } from './nodes';

const MESH = new Set(['geo', 'strands', 'blocks']);

function meshOut(n: GraphNode | undefined) {
  const def = n && NODE_BY_TYPE.get(n.type);
  return def?.outputs.find((p) => MESH.has(p.type));
}

/** The mesh-producing node to audition for `nodeId`: itself, or the nearest mesh upstream. */
export function formFor(g: ApparitionGraph, nodeId: string | null): GraphNode | null {
  if (!nodeId) return null;
  const seen = new Set<string>([nodeId]);
  for (const id of seen) {
    const n = g.nodes.find((x) => x.id === id);
    if (meshOut(n)) return n!;
    for (const w of g.wires) if (w.to.node === id) seen.add(w.from.node);
  }
  return null;
}

/** The first form an incomplete graph could show: the end of the longest mesh chain. */
export function firstViableForm(g: ApparitionGraph): GraphNode | null {
  const meshNodes = g.nodes.filter((n) => meshOut(n));
  // Prefer a chain end: a mesh node whose mesh output feeds no other mesh input.
  const ends = meshNodes.filter((n) => !g.wires.some((w) => w.from.node === n.id && MESH.has(meshOut(n)!.type) && g.nodes.find((m) => m.id === w.to.node && meshOut(m))));
  return ends[0] ?? meshNodes[0] ?? null;
}

/** A copy of `g` showing only `form` (and what feeds it), neutrally lit and framed. */
export function soloGraph(g: ApparitionGraph, form: GraphNode): ApparitionGraph {
  const next: ApparitionGraph = JSON.parse(JSON.stringify(g));
  const port = meshOut(form)!;
  let out = next.nodes.find((n) => n.type === 'output');
  if (!out) {
    out = { id: '_soloOut', type: 'output', x: 0, y: 0, values: {} };
    next.nodes.push(out);
  }
  const add = (id: string, type: string, values: Record<string, unknown> = {}) => {
    const def = NODE_BY_TYPE.get(type)!;
    next.nodes.push({ id, type, x: 0, y: 0, values: { ...defaultValues(def), ...values } as GraphNode['values'] });
  };
  add('_soloMat', 'pbrMetal', { albedo: [200, 200, 204], metallic: 0.2, roughness: 0.35, clearcoat: 0.2, glow: 1 });
  add('_soloKey', 'spotlight');
  add('_soloRim', 'rimLight');
  add('_soloCam', 'camera');
  // Everything the Output used to receive goes; only the auditioned form remains.
  next.wires = next.wires.filter((w) => w.to.node !== out!.id);
  const outPins = inputPins(NODE_BY_TYPE.get('output')!);
  const pin = (k: string) => outPins.find((p) => p.key === k);
  const wire = (from: string, fromPort: string, to: string) => {
    if (pin(to)) next.wires.push({ id: `_solo-${to}`, from: { node: from, port: fromPort }, to: { node: out!.id, port: to } });
  };
  if (compatible(port.type, pin('meshA')!.type)) wire(form.id, port.key, 'meshA');
  wire('_soloMat', 'out', 'materialA');
  wire('_soloKey', 'out', 'lights');
  wire('_soloRim', 'out', 'lights');
  wire('_soloCam', 'out', 'camera');
  return next;
}

/** Output inputs that light and frame any branch: kept when one branch is soloed. */
const STAGING = new Set(['lights', 'camera', 'environment', 'smoke', 'fluid', 'surfaces']);

/**
 * Solo any block: a form shows alone (soloGraph); anything else shows the
 * Output branch it belongs to, with the lights and camera, and nothing else.
 * Null when the block reaches no Output branch.
 */
export function soloBranch(g: ApparitionGraph, nodeId: string): ApparitionGraph | null {
  const form = formFor(g, nodeId);
  const node = g.nodes.find((n) => n.id === nodeId);
  if (form && node && NODE_BY_TYPE.get(node.type)?.family !== 'signal') return soloGraph(g, form);
  const out = g.nodes.find((n) => n.type === 'output');
  if (!out) return null;
  // Everything downstream of the block: which Output inputs it reaches.
  const down = new Set([nodeId]);
  for (const id of down) for (const w of g.wires) if (w.from.node === id) down.add(w.to.node);
  const ports = new Set(g.wires.filter((w) => w.to.node === out.id && down.has(w.from.node)).map((w) => w.to.port));
  if (!ports.size) return null;
  // A material shows on its own mesh.
  if (ports.has('materialA')) ports.add('meshA');
  if (ports.has('materialB')) ports.add('meshB');
  if ([...ports].every((p) => STAGING.has(p))) {
    // A light or camera: show it on what the graph has.
    return null;
  }
  const next: ApparitionGraph = JSON.parse(JSON.stringify(g));
  next.wires = next.wires.filter((w) => w.to.node !== out.id || ports.has(w.to.port) || STAGING.has(w.to.port));
  return next;
}
