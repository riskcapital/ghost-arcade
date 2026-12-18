/**
 * Sub-blocks: a group of blocks folded into one (⌘G), with a pin for every
 * wire that crossed its edge. The folded blocks travel inside it
 * (`values.inner`), so a sub-block can be saved to My blocks and dropped
 * into any graph. Compiling unfolds it first (graphPasses.ts), so the
 * system is exactly what the loose blocks would make.
 */
import { NODE_BY_TYPE, inputPins, type NodeDef, type PortDef } from './nodes';
import type { ApparitionGraph, GraphNode, GraphWire, PortType } from './graph';

export const SUB_BLOCK = 'subBlock';

export interface SubBlockData {
  nodes: GraphNode[];
  wires: GraphWire[];
  /** Pins: `in:<node>.<port>` or `out:<node>.<port>`, with the label and type shown. */
  ports: Array<{ key: string; label: string; type: PortType }>;
}

export function subBlockData(n: GraphNode): SubBlockData | null {
  try {
    const d = JSON.parse(String(n.values.inner ?? ''));
    return d && Array.isArray(d.nodes) && Array.isArray(d.wires) && Array.isArray(d.ports) ? d : null;
  } catch {
    return null;
  }
}

/** A node's definition; a sub-block's is built from the pins it carries. */
export function nodeDef(n: GraphNode | undefined): NodeDef | undefined {
  if (!n) return undefined;
  if (n.type !== SUB_BLOCK) return NODE_BY_TYPE.get(n.type);
  const base = NODE_BY_TYPE.get(SUB_BLOCK)!;
  const data = subBlockData(n);
  if (!data) return base;
  const port = (p: SubBlockData['ports'][number]): PortDef => ({ key: p.key, label: p.label, type: p.type });
  return { ...base, label: String(n.values.title || base.label), inputs: data.ports.filter((p) => p.key.startsWith('in:')).map(port), outputs: data.ports.filter((p) => p.key.startsWith('out:')).map(port) };
}

const label = (n: GraphNode | undefined, port: string) => {
  const def = n && NODE_BY_TYPE.get(n.type);
  const pin = def && ([...inputPins(def), ...def.outputs].find((p) => p.key === port));
  return `${def?.label?.split(' ')[0] ?? ''} ${pin?.label ?? port}`.trim();
};

/** Fold `ids` into one sub-block; returns its id (or null when nothing can fold). */
export function groupBlocks(g: ApparitionGraph, ids: string[], title = 'Sub-block'): string | null {
  const inside = new Set(ids.filter((id) => g.nodes.some((n) => n.id === id && n.type !== 'output')));
  if (inside.size < 2) return null;
  const nodes = g.nodes.filter((n) => inside.has(n.id));
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  const ports: SubBlockData['ports'] = [];
  const typeOfOut = (w: GraphWire) => (nodeDef(byId.get(w.from.node))?.outputs.find((p) => p.key === w.from.port)?.type ?? 'scalar') as PortType;
  const typeOfIn = (w: GraphWire) => {
    const d = nodeDef(byId.get(w.to.node));
    return ((d && inputPins(d).find((p) => p.key === w.to.port)?.type) ?? 'scalar') as PortType;
  };
  const id = (() => {
    const taken = new Set(g.nodes.map((n) => n.id));
    for (let i = 1; ; i++) if (!taken.has(`sub${i}`)) return `sub${i}`;
  })();
  const rewired: GraphWire[] = [];
  for (const w of g.wires) {
    const a = inside.has(w.from.node), b = inside.has(w.to.node);
    if (a && b) continue;
    if (!a && b) {
      const key = `in:${w.to.node}.${w.to.port}`;
      if (!ports.some((p) => p.key === key)) ports.push({ key, label: label(byId.get(w.to.node), w.to.port), type: typeOfIn(w) });
      rewired.push({ ...w, to: { node: id, port: key } });
    } else if (a && !b) {
      const key = `out:${w.from.node}.${w.from.port}`;
      if (!ports.some((p) => p.key === key)) ports.push({ key, label: label(byId.get(w.from.node), w.from.port), type: typeOfOut(w) });
      rewired.push({ ...w, from: { node: id, port: key } });
    } else rewired.push(w);
  }
  const data: SubBlockData = { nodes: JSON.parse(JSON.stringify(nodes)), wires: JSON.parse(JSON.stringify(g.wires.filter((w) => inside.has(w.from.node) && inside.has(w.to.node)))), ports };
  const x = Math.min(...nodes.map((n) => n.x)), y = Math.min(...nodes.map((n) => n.y));
  g.nodes = [...g.nodes.filter((n) => !inside.has(n.id)), { id, type: SUB_BLOCK, x, y, values: { title, inner: JSON.stringify(data) } }];
  g.wires = rewired;
  return id;
}

/** Unfold a sub-block back into its blocks, in place. */
export function ungroupBlock(g: ApparitionGraph, id: string): string[] {
  const n = g.nodes.find((x) => x.id === id && x.type === SUB_BLOCK);
  const data = n && subBlockData(n);
  if (!n || !data) return [];
  const taken = new Set(g.nodes.map((x) => x.id));
  const rename = new Map<string, string>();
  for (const m of data.nodes) {
    let next = m.id;
    for (let i = 2; taken.has(next); i++) next = `${m.id}_${i}`;
    taken.add(next);
    rename.set(m.id, next);
  }
  const minX = Math.min(...data.nodes.map((m) => m.x)), minY = Math.min(...data.nodes.map((m) => m.y));
  const inner = data.nodes.map((m) => ({ ...m, id: rename.get(m.id)!, x: n.x + m.x - minX, y: n.y + m.y - minY }));
  const end = (key: string) => {
    const [node, port] = key.slice(key.indexOf(':') + 1).split('.');
    return { node: rename.get(node) ?? node, port };
  };
  const wires = g.wires.flatMap((w): GraphWire[] => {
    if (w.to.node === id) return [{ ...w, to: end(w.to.port) }];
    if (w.from.node === id) return [{ ...w, from: end(w.from.port) }];
    return [w];
  });
  const innerWires = data.wires.map((w, i) => ({ ...w, id: `${w.id ?? 'w'}-u${i}${Date.now().toString(36)}`, from: { ...w.from, node: rename.get(w.from.node)! }, to: { ...w.to, node: rename.get(w.to.node)! } }));
  g.nodes = [...g.nodes.filter((x) => x.id !== id), ...inner];
  g.wires = [...wires, ...innerWires];
  return inner.map((m) => m.id);
}

/** Every sub-block unfolded (nested ones too), ids prefixed so they never clash. For the compiler. */
export function expandSubBlocks(graph: ApparitionGraph): ApparitionGraph {
  if (!graph.nodes.some((n) => n.type === SUB_BLOCK)) return graph;
  let g: ApparitionGraph = { ...graph, nodes: [...graph.nodes], wires: [...graph.wires] };
  for (let depth = 0; depth < 8 && g.nodes.some((n) => n.type === SUB_BLOCK); depth++) {
    const next: ApparitionGraph = { ...g, nodes: [], wires: [] };
    const subs = new Map(g.nodes.filter((n) => n.type === SUB_BLOCK).map((n) => [n.id, subBlockData(n)]));
    const end = (sub: string, key: string) => {
      const [node, port] = key.slice(key.indexOf(':') + 1).split('.');
      return { node: `${sub}__${node}`, port };
    };
    for (const n of g.nodes) {
      if (n.type !== SUB_BLOCK) next.nodes.push(n);
      else for (const m of subs.get(n.id)?.nodes ?? []) next.nodes.push({ ...m, id: `${n.id}__${m.id}` });
    }
    for (const [sub, data] of subs) for (const w of data?.wires ?? []) next.wires.push({ ...w, id: `${sub}__${w.id ?? ''}`, from: { ...w.from, node: `${sub}__${w.from.node}` }, to: { ...w.to, node: `${sub}__${w.to.node}` } });
    for (const w of g.wires) {
      next.wires.push({
        ...w,
        from: subs.has(w.from.node) ? end(w.from.node, w.from.port) : w.from,
        to: subs.has(w.to.node) ? end(w.to.node, w.to.port) : w.to,
      });
    }
    g = next;
  }
  return g;
}

// ── My blocks (saved sub-blocks) ────────────────────────────────────────

const STORE = 'ga.apparition.subBlocks.v1';
export interface SavedSubBlock {
  name: string;
  inner: string;
  savedAt: number;
}
export function savedSubBlocks(): SavedSubBlock[] {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? '[]');
    return Array.isArray(v) ? v.filter((s) => typeof s?.name === 'string' && typeof s?.inner === 'string') : [];
  } catch {
    return [];
  }
}
export function saveSubBlock(n: GraphNode): SavedSubBlock[] {
  const name = String(n.values.title || 'Sub-block').slice(0, 60);
  const list = [{ name, inner: String(n.values.inner), savedAt: Date.now() }, ...savedSubBlocks().filter((s) => s.name !== name)].slice(0, 100);
  localStorage.setItem(STORE, JSON.stringify(list));
  return list;
}
