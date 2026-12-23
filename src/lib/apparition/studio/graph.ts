/**
 * Apparition Studio's node graph: what is saved, edited and compiled.
 * The node types are in nodes.ts; compiler.ts turns a graph into a bundle.
 */

export type PortType =
  | 'strands' | 'blocks' | 'geo' | 'scalar' | 'color' | 'field'
  | 'material' | 'glass' | 'lens' | 'matter' | 'cloth' | 'surface' | 'particles' | 'goo' | 'environment' | 'skydome'
  | 'light' | 'camera' | 'smoke' | 'fluid'
  | 'fur' | 'artMedium' | 'opticalLens'
  | 'pelagic' | 'plankton' | 'thermocline' | 'school'
  | 'mercury' | 'creatures' | 'tendrils' | 'relics' | 'garden' | 'palette' | 'response' | 'flight' | 'coating'
  // The particle field: the system, and what feeds it.
  | 'ink' | 'inkShadow' | 'inkFigure' | 'inkLighting' | 'inkCamera' | 'inkTerrain' | 'inkArchitecture' | 'inkTraffic' | 'inkSky' | 'inkWeather' | 'inkPrint' | 'inkMusic'
  | 'pfield' | 'pemit' | 'pforce' | 'prender' | 'pfinish' | 'pquality'
  // A picture (2D effects).
  | 'texture'
  // One of the person's own models, splats, SVGs or a text (mediaNodes.ts).
  | 'media'
  // A reroute dot: whatever runs through it.
  | 'any';
export type Family = 'ink' | 'world' | 'particle' | 'form' | 'deform' | 'look' | 'signal' | 'fx' | 'custom' | 'output';
export type ParamValue = number | boolean | string | [number, number, number];

/**
 * The five kinds of block, each with one colour that its header, its pins and
 * the wires leaving it share, so a graph reads at a glance:
 * - sound: what drives it (audio, beats, stems, dancers, sensors, controls);
 * - forms: what exists in 3D (meshes, fields, matter, particle fields, worlds);
 * - look: how it looks (materials, lights, cameras, skies, haze);
 * - atmosphere: pictures and 2D effects (feedback, warp, live pictures);
 * - custom: your own code.
 */
export type Category = 'sound' | 'forms' | 'look' | 'atmosphere' | 'custom';
export const CATEGORY_COLORS: Record<Category, string> = {
  sound: '#5cc29a',
  forms: '#5fc9d6',
  look: '#efa860',
  atmosphere: '#a78bfa',
  custom: '#f4d06f',
};

const PORT_CATEGORY: Record<PortType, Category> = {
  scalar: 'sound', inkMusic: 'sound', response: 'sound',
  strands: 'forms', blocks: 'forms', geo: 'forms', field: 'forms', lens: 'forms', matter: 'forms', cloth: 'forms', particles: 'forms', goo: 'forms',
  pfield: 'forms', pemit: 'forms', pforce: 'forms',
  pelagic: 'forms', plankton: 'forms', thermocline: 'forms', school: 'forms', mercury: 'forms', creatures: 'forms', tendrils: 'forms',
  relics: 'forms', garden: 'forms', flight: 'forms',
  ink: 'forms', inkShadow: 'forms', inkFigure: 'forms', inkTerrain: 'forms', inkArchitecture: 'forms', inkTraffic: 'forms',
  inkSky: 'forms', inkWeather: 'forms',
  color: 'look', material: 'look', glass: 'look', surface: 'look', environment: 'look', skydome: 'look', light: 'look', camera: 'look', smoke: 'look',
  fluid: 'look', palette: 'look', coating: 'look', prender: 'look', pfinish: 'look', pquality: 'look',
  fur: 'look', artMedium: 'look', opticalLens: 'look',
  inkLighting: 'look', inkCamera: 'look', inkPrint: 'look',
  any: 'forms',
  texture: 'atmosphere',
  media: 'forms',
};

/** A port type's kind of block. */
export function portCategory(type: PortType | string): Category {
  return PORT_CATEGORY[type as PortType] ?? 'forms';
}

/** Wire & port colours by the kind of data they carry (one per category). */
export const PORT_COLORS = Object.fromEntries(
  Object.entries(PORT_CATEGORY).map(([type, cat]) => [type, CATEGORY_COLORS[cat]]),
) as Record<PortType, string>;

/** A port type's colour; unknown types read as forms. */
export function portColor(type: PortType | string): string {
  return CATEGORY_COLORS[portCategory(type)];
}

/** Which kind of block a node family is. */
export function familyCategory(family: Family): Category | null {
  if (family === 'signal') return 'sound';
  if (family === 'look') return 'look';
  if (family === 'fx') return 'atmosphere';
  if (family === 'custom') return 'custom';
  if (family === 'output') return null;
  return 'forms';
}

export interface GraphNode {
  id: string;
  type: string;
  x: number;
  y: number;
  values: Record<string, ParamValue>;
  /** Per-setting layer control preferences: pin always publishes it, hide
   *  keeps it out of the automatic picks, label renames the control. */
  layerControls?: Record<string, { mode?: 'pin' | 'hide'; label?: string }>;
  /** Bypassed: a deformer passes its input straight through; anything else is left out. */
  bypass?: boolean;
  /** Shows every setting as a pin on the canvas, not only the wired ones. */
  expanded?: boolean;
}

/** A labelled backdrop behind a group of blocks (layout only; never compiled). */
export interface GraphFrame {
  id: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  color?: string;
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
  /** A Sound & Motion wire's own sweep on the setting it drives: the signal's 0..1 maps to [low, high]. */
  range?: [number, number];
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
  /** Section frames on the canvas. */
  frames?: GraphFrame[];
  /** Optional 3D Specter Creator authoring scene for round-trip 3D editing. */
  creatorScene?: unknown;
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
  if (from === to || from === 'any' || to === 'any') return true;
  if (to === 'geo') return from === 'strands' || from === 'blocks' || from === 'geo';
  if (from === 'geo') return to === 'strands' || to === 'blocks';
  return false;
}

export function wiresInto(graph: ApparitionGraph, node: string, port: string): GraphWire[] {
  return graph.wires.filter((w) => w.to.node === node && w.to.port === port);
}
