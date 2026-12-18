/**
 * Apparition Studio's node graph: what is saved, edited and compiled.
 * The node types are in nodes.ts; compiler.ts turns a graph into a bundle.
 */

export type PortType =
  | 'strands' | 'blocks' | 'geo' | 'scalar' | 'color' | 'field'
  | 'material' | 'glass' | 'matter' | 'cloth' | 'surface' | 'particles' | 'goo' | 'environment'
  | 'light' | 'camera' | 'smoke' | 'fluid'
  | 'pelagic' | 'plankton' | 'thermocline' | 'school'
  | 'mercury' | 'creatures' | 'tendrils' | 'relics' | 'garden' | 'palette' | 'response' | 'flight' | 'coating'
  // The particle field: the system, and what feeds it.
  | 'ink' | 'inkShadow' | 'inkFigure' | 'inkLighting' | 'inkCamera' | 'inkTerrain' | 'inkArchitecture' | 'inkTraffic' | 'inkSky' | 'inkWeather' | 'inkPrint' | 'inkMusic'
  | 'pfield' | 'pemit' | 'pforce' | 'prender' | 'pfinish' | 'pquality';
export type Family = 'ink' | 'world' | 'particle' | 'form' | 'deform' | 'look' | 'signal' | 'output';
export type ParamValue = number | boolean | string | [number, number, number];

/** Visual wire & port colors by data type so signal, geometry, field and stage flows read at a glance. */
export const PORT_COLORS: Record<PortType, string> = {
  strands: '#5fc9d6',
  blocks: '#5fc9d6',
  geo: '#5fc9d6',
  field: '#a78bfa',
  scalar: '#5cc29a',
  color: '#f5a962',
  material: '#65e3cb',
  glass: '#60c5ff',
  matter: '#60c5ff',
  cloth: '#f472b6',
  surface: '#cbd5e1',
  particles: '#fde047',
  goo: '#f78fc6',
  inkShadow: '#8899aa', inkFigure: '#ff9472', inkLighting: '#ffcb81',
  ink: '#f3e4cc', inkCamera: '#a0baf9', inkTerrain: '#96cebb', inkArchitecture: '#edb870',
  inkTraffic: '#f58166', inkSky: '#8eb9fa', inkWeather: '#94b6bb', inkPrint: '#f4b4c8', inkMusic: '#c0a0f3',
  pfield: '#fde047',
  pemit: '#fcd34d',
  pforce: '#fb923c',
  prender: '#facc15',
  pfinish: '#65e3cb',
  pquality: '#cbd5e1',
  environment: '#d9a85a',
  light: '#fbbf24',
  camera: '#38bdf8',
  smoke: '#d9a85a',
  fluid: '#d9a85a',
  pelagic: '#65e3cb',
  school: '#65e3cb',
  plankton: '#eb9bce',
  thermocline: '#eb9bce',
  mercury: '#eb9bce',
  creatures: '#eb9bce',
  tendrils: '#eb9bce',
  relics: '#eb9bce',
  garden: '#eb9bce',
  palette: '#eb9bce',
  response: '#eb9bce',
  flight: '#eb9bce',
  coating: '#eb9bce',
};

export interface GraphNode {
  id: string;
  type: string;
  x: number;
  y: number;
  values: Record<string, ParamValue>;
  /** Per-setting layer control preferences: pin always publishes it, hide
   *  keeps it out of the automatic picks, label renames the control. */
  layerControls?: Record<string, { mode?: 'pin' | 'hide'; label?: string }>;
}

export interface WireEnd {
  node: string;
  port: string;
}

export interface GraphWire {
  /** Stable identity for selection, rerouting and undo (studio/document.ts). */
  id?: string;
  from: WireEnd;
  to: WireEnd;
}

export interface ApparitionGraph {
  version: 1;
  /** Bundle id the graph saves as. */
  id: string;
  label: string;
  description?: string;
  nodes: GraphNode[];
  wires: GraphWire[];
  /** How Random made this graph, so it can be replayed (studio/random.ts). */
  random?: { generator: number; seed: number; mode: string; intensity: string; locks: string[]; set?: string };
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
