/**
 * Editing conveniences the compiler never sees: reroute dots and bypassed
 * blocks are resolved here into the plain graph they stand for.
 * - A reroute dot is a bend in a wire: wires through it join end to end.
 * - A bypassed deformer passes its mesh straight through; any other
 *   bypassed block is left out, with its wires.
 */
import { NODE_BY_TYPE } from './nodes';
import { expandSubBlocks } from './subBlocks';
import type { ApparitionGraph, GraphWire } from './graph';

export const REROUTE = 'reroute';

/** Landmark kinds the Alien Shrines node used to hold as one number (0 off, 1–4). */
const SHRINE_KEYS = ['shrineAbbey', 'shrineSpires', 'shrineEye', 'shrineRings'];

/** Graphs saved before a setting changed shape, brought up to date. */
export function migrateGraph(graph: ApparitionGraph): ApparitionGraph {
  const old = graph.nodes.filter((n) => n.type === 'inkArchitecture' && n.values.shrine !== undefined && !SHRINE_KEYS.some((k) => typeof n.values[k] === 'boolean'));
  if (!old.length) return graph;
  return {
    ...graph,
    nodes: graph.nodes.map((n) => {
      if (!old.includes(n)) return n;
      const kind = Math.round(Number(n.values.shrine));
      const { shrine: _, ...values } = n.values;
      return { ...n, values: { ...values, ...Object.fromEntries(SHRINE_KEYS.map((k, i) => [k, kind === i + 1])) } };
    }),
  };
}

export function flattenGraph(input: ApparitionGraph): ApparitionGraph {
  const graph = expandSubBlocks(migrateGraph(input));
  const skip = new Set(graph.nodes.filter((n) => n.type === REROUTE || n.bypass).map((n) => n.id));
  if (!skip.size) return graph;
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const into = (id: string, port: string) => graph.wires.find((w) => w.to.node === id && w.to.port === port);
  /** Where a wire's signal really comes from, walking back through dots and bypassed deformers. */
  const origin = (w: GraphWire, depth = 0): GraphWire['from'] | null => {
    const n = byId.get(w.from.node);
    if (!n || depth > 64) return null;
    if (n.type === REROUTE || (n.bypass && NODE_BY_TYPE.get(n.type)?.family === 'deform')) {
      const up = into(n.id, 'in');
      return up ? origin(up, depth + 1) : null;
    }
    return n.bypass ? null : w.from;
  };
  const wires: GraphWire[] = [];
  for (const w of graph.wires) {
    if (skip.has(w.to.node)) continue;
    const from = origin(w);
    if (from) wires.push({ ...w, from });
  }
  return { ...graph, nodes: graph.nodes.filter((n) => !skip.has(n.id)), wires };
}
