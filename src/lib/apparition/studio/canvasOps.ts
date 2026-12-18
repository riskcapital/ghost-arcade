/**
 * The Studio canvas's editing operations, kept apart from the component so
 * they can be tested: compact block cards (which pins show and where),
 * copy / paste / duplicate, Auto-tidy, box selection and section frames.
 */
import { NODE_BY_TYPE, inputPins, type NodeDef, type PortDef } from './nodes';
import { newNodeId, type ApparitionGraph, type GraphFrame, type GraphNode, type GraphWire } from './graph';

export const CARD_W = 184;
export const CARD_HEAD = 28;
export const CARD_ROW = 19;
/** The live strip in a Sound & Motion card. */
export const SPARK_H = 30;

/** Does this block show a live sparkline? */
export function hasSpark(def: NodeDef | undefined): boolean {
  return !!def && def.family === 'signal' && def.outputs.some((o) => o.type === 'scalar') && !!(def.bus || def.host);
}

/**
 * The input pins a card shows: wired ones, its own inputs when it has a few
 * (a hub like the Output shows only what is wired), and everything when
 * expanded. While a wire is dragged, every input it could plug into shows.
 */
export function shownInputs(def: NodeDef, node: GraphNode, wires: GraphWire[], dragging?: (p: PortDef) => boolean): PortDef[] {
  if (node.expanded) return inputPins(def);
  const wired = new Set(wires.filter((w) => w.to.node === node.id).map((w) => w.to.port));
  const own = new Set(def.inputs.length <= 4 ? def.inputs.map((p) => p.key) : []);
  const hub = new Set(def.inputs.length > 4 ? def.inputs.map((p) => p.key) : []);
  return inputPins(def).filter((p) => own.has(p.key) || wired.has(p.key) || (hub.has(p.key) && !!dragging?.(p)));
}

/** Blocks that show a live thumbnail when one has been rendered (set by the Studio). */
export const thumbed = new Set<string>();
export const THUMB_H = Math.round((CARD_W - 20) * 9 / 16) + 8;

export function bodyHeight(def: NodeDef | undefined, node: GraphNode): number {
  if (node.type === 'reroute') return 0;
  return (hasSpark(def) ? SPARK_H + 8 : 0) + (thumbed.has(node.id) ? THUMB_H : 0);
}

export function cardHeight(def: NodeDef | undefined, node: GraphNode, wires: GraphWire[], dragging?: (p: PortDef) => boolean): number {
  if (node.type === 'reroute') return 12;
  if (!def) return CARD_HEAD + 8;
  const rows = Math.max(shownInputs(def, node, wires, dragging).length, def.outputs.length);
  return CARD_HEAD + bodyHeight(def, node) + rows * CARD_ROW + 8;
}

/** Where a card's input and output pins sit (graph coordinates). */
export function pinPoint(def: NodeDef | undefined, node: GraphNode, wires: GraphWire[], side: 'in' | 'out', port: string, dragging?: (p: PortDef) => boolean): { x: number; y: number } {
  if (node.type === 'reroute') return { x: node.x + 6, y: node.y + 6 };
  const top = node.y + CARD_HEAD + bodyHeight(def, node) + 4 + CARD_ROW / 2;
  if (!def) return { x: node.x, y: top };
  if (side === 'out') {
    const i = Math.max(0, def.outputs.findIndex((p) => p.key === port));
    return { x: node.x + CARD_W, y: top + i * CARD_ROW };
  }
  const list = shownInputs(def, node, wires, dragging);
  const i = list.findIndex((p) => p.key === port);
  // A setting not shown (an unwired pin): the card's header.
  return i < 0 ? { x: node.x, y: node.y + CARD_HEAD / 2 } : { x: node.x, y: top + i * CARD_ROW };
}

// ── Clipboard ───────────────────────────────────────────────────────────

export interface Clip {
  nodes: GraphNode[];
  wires: GraphWire[];
}

/** The selected blocks and the wires between them. */
export function copySelection(graph: ApparitionGraph, ids: Iterable<string>): Clip | null {
  const keep = new Set(ids);
  const nodes = graph.nodes.filter((n) => keep.has(n.id) && n.type !== 'output');
  if (!nodes.length) return null;
  const inside = new Set(nodes.map((n) => n.id));
  return JSON.parse(JSON.stringify({ nodes, wires: graph.wires.filter((w) => inside.has(w.from.node) && inside.has(w.to.node)) }));
}

/** Paste a clip into `graph` with fresh ids, its top-left at `at`; returns the new ids. */
export function pasteClip(graph: ApparitionGraph, clip: Clip, at: { x: number; y: number }): string[] {
  const minX = Math.min(...clip.nodes.map((n) => n.x));
  const minY = Math.min(...clip.nodes.map((n) => n.y));
  const ids = new Map<string, string>();
  for (const n of clip.nodes) {
    if (!NODE_BY_TYPE.has(n.type)) continue;
    const id = newNodeId(graph, n.type);
    ids.set(n.id, id);
    graph.nodes.push({ ...JSON.parse(JSON.stringify(n)), id, x: Math.round(at.x + n.x - minX), y: Math.round(at.y + n.y - minY) });
  }
  let k = 0;
  for (const w of clip.wires) {
    const from = ids.get(w.from.node), to = ids.get(w.to.node);
    if (!from || !to) continue;
    graph.wires.push({ ...w, id: `w${Date.now().toString(36)}${k++}`, from: { ...w.from, node: from }, to: { ...w.to, node: to } });
  }
  return [...ids.values()];
}

export function parseClip(text: string): Clip | null {
  try {
    const v = JSON.parse(text);
    if (v?.kind === 'apparition-blocks' && Array.isArray(v.nodes) && Array.isArray(v.wires)) return { nodes: v.nodes, wires: v.wires };
  } catch {
    /* not ours */
  }
  return null;
}
export const clipText = (clip: Clip) => JSON.stringify({ kind: 'apparition-blocks', ...clip });

// ── Auto-tidy ───────────────────────────────────────────────────────────

/**
 * Columns by distance from the Output (sources left, Output right), each
 * column ordered by where its blocks feed, so wires run straight. Frames
 * follow the blocks inside them.
 */
export function autoTidy(graph: ApparitionGraph, height: (n: GraphNode) => number): void {
  const depth = new Map<string, number>();
  const visit = (id: string, d: number) => {
    if ((depth.get(id) ?? -1) >= d || d > 64) return;
    depth.set(id, d);
    for (const w of graph.wires) if (w.to.node === id) visit(w.from.node, d + 1);
  };
  // From the Output first; loose chains then sit beside it, loose signals far left.
  const outs = graph.nodes.filter((n) => n.type === 'output');
  for (const o of outs) visit(o.id, 0);
  const sinks = graph.nodes.filter((n) => !depth.has(n.id) && !graph.wires.some((w) => w.from.node === n.id));
  for (const s of sinks) if (NODE_BY_TYPE.get(s.type)?.family !== 'signal') visit(s.id, outs.length ? 1 : 0);
  const reach = Math.max(0, ...depth.values());
  for (const s of sinks) if (!depth.has(s.id)) visit(s.id, Math.max(1, reach));
  const max = Math.max(0, ...depth.values());
  const before = new Map(graph.nodes.map((n) => [n.id, { x: n.x, y: n.y }]));
  const columns = new Map<number, GraphNode[]>();
  for (const n of graph.nodes) {
    const col = max - (depth.get(n.id) ?? max);
    columns.set(col, [...(columns.get(col) ?? []), n]);
  }
  const placed = new Map<string, number>();
  // Right to left: each block sits near the blocks it feeds.
  for (let col = max; col >= 0; col--) {
    const list = columns.get(col) ?? [];
    const key = (n: GraphNode) => {
      const ys = graph.wires.filter((w) => w.from.node === n.id && placed.has(w.to.node)).map((w) => placed.get(w.to.node)!);
      return ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : n.y;
    };
    list.sort((a, b) => key(a) - key(b));
    let y = 40;
    for (const n of list) {
      n.x = 40 + col * (CARD_W + 70);
      n.y = Math.round(y);
      placed.set(n.id, n.y + height(n) / 2);
      y += height(n) + 28;
    }
  }
  // Centre the columns on each other.
  const tallest = Math.max(0, ...[...columns.values()].map((l) => Math.max(0, ...l.map((n) => n.y + height(n)))));
  for (const list of columns.values()) {
    const bottom = Math.max(0, ...list.map((n) => n.y + height(n)));
    for (const n of list) n.y += Math.round((tallest - bottom) / 2);
  }
  fitFrames(graph, before, height);
}

/** Frames keep wrapping the blocks they held before a move. */
function fitFrames(graph: ApparitionGraph, before: Map<string, { x: number; y: number }>, height: (n: GraphNode) => number) {
  for (const f of graph.frames ?? []) {
    const inside = graph.nodes.filter((n) => {
      const b = before.get(n.id);
      return b && b.x >= f.x && b.y >= f.y && b.x + CARD_W <= f.x + f.w && b.y <= f.y + f.h;
    });
    if (!inside.length) continue;
    Object.assign(f, frameAround(inside, height));
  }
}

/** A frame's box around blocks, with room for its label. */
export function frameAround(nodes: GraphNode[], height: (n: GraphNode) => number): Pick<GraphFrame, 'x' | 'y' | 'w' | 'h'> {
  const x = Math.min(...nodes.map((n) => n.x)) - 18;
  const y = Math.min(...nodes.map((n) => n.y)) - 34;
  return { x, y, w: Math.max(...nodes.map((n) => n.x + CARD_W)) + 18 - x, h: Math.max(...nodes.map((n) => n.y + height(n))) + 18 - y };
}

/** Blocks whose card overlaps a box (graph coordinates). */
export function inBox(graph: ApparitionGraph, a: { x: number; y: number }, b: { x: number; y: number }, height: (n: GraphNode) => number): string[] {
  const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
  return graph.nodes.filter((n) => n.x < x1 && n.x + CARD_W > x0 && n.y < y1 && n.y + height(n) > y0).map((n) => n.id);
}

/** Blocks inside a frame (their top-left corner within it). */
export function inFrame(graph: ApparitionGraph, f: GraphFrame): string[] {
  return graph.nodes.filter((n) => n.x >= f.x && n.y >= f.y && n.x < f.x + f.w && n.y < f.y + f.h).map((n) => n.id);
}
