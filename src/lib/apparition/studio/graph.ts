/**
 * Apparition Studio's node graph: what is saved, edited and compiled.
 * The node types are in nodes.ts; compiler.ts turns a graph into a bundle.
 */

export type PortType = 'strands' | 'blocks' | 'geo' | 'scalar' | 'color' | 'field' | 'material' | 'glass' | 'light' | 'camera' | 'smoke' | 'fluid' | 'pelagic' | 'plankton' | 'thermocline' | 'school'
  | 'mercury' | 'creatures' | 'tendrils' | 'relics' | 'garden' | 'palette' | 'response' | 'flight' | 'coating';
export type Family = 'world' | 'form' | 'deform' | 'look' | 'signal' | 'output';
export type ParamValue = number | boolean | string | [number, number, number];

export interface GraphNode {
  id: string;
  type: string;
  x: number;
  y: number;
  values: Record<string, ParamValue>;
  layerControls?: Record<string, { mode?: 'pin' | 'hide'; label?: string }>;
}

export interface WireEnd {
  node: string;
  port: string;
}

export interface GraphWire {
  from: WireEnd;
  to: WireEnd;
}

export interface ApparitionGraph {
  version: 1;
  autoControls?: boolean;
  /** Bundle id the graph saves as. */
  id: string;
  label: string;
  description?: string;
  nodes: GraphNode[];
  wires: GraphWire[];
}

export function emptyGraph(id = 'my-apparition', label = 'My Apparition'): ApparitionGraph {
  return { version: 1, id, label, nodes: [], wires: [] };
}

let counter = 0;
export function newNodeId(graph: ApparitionGraph, type: string): string {
  const base = type.replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 10) || 'node';
  const taken = new Set(graph.nodes.map((n) => n.id));
  let id = `${base}${++counter}`;
  while (taken.has(id)) id = `${base}${++counter}`;
  return id;
}

/** Can a wire of `from` type plug into an input of `to` type? */
export function compatible(from: PortType, to: PortType): boolean {
  if (from === to) return true;
  if (to === 'geo') return from === 'strands' || from === 'blocks' || from === 'geo';
  if (from === 'geo') return to === 'strands' || to === 'blocks';
  return false;
}

export function wiresInto(graph: ApparitionGraph, node: string, port: string): GraphWire[] {
  return graph.wires.filter((w) => w.to.node === node && w.to.port === port);
}
