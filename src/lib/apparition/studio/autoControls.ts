/**
 * Layer controls for a system, without opening its nodes.
 *
 * Before a draft is saved, its key settings are wired to Expose and Color
 * Control nodes, so the layer inspector shows them as sliders and colour
 * pickers: surface and glow colours, thickness, size, motion, glow,
 * material and light power. Settings already driven by a wire are left as
 * they are, and the kernel's parameter slots are never overfilled.
 */
import { ensureWireIds } from './document';
import type { ApparitionGraph, GraphNode } from './graph';
import { CONTROL_NODE_TYPES, NODE_BY_TYPE, type ParamDef } from './nodes';
import { PARAM_SLOTS } from '../schema';

interface Pick {
  node: GraphNode;
  param: ParamDef;
  name: string;
  group: string;
  rank: number;
}

const THICKNESS = ['radius', 'width', 'band', 'edge'];
const SIZE = ['length', 'radiusM', 'spread', 'span', 'size', 'height', 'orbit'];
const SHAPE = ['peel', 'open', 'curl', 'tilt', 'cup', 'flare', 'sag', 'turns'];
const MOTION = ['amount', 'amplitude', 'strength'];
const LIGHT_NAMES: Record<string, string> = { spotlight: 'Key light', rimLight: 'Rim light', practicalLamp: 'Lamp' };

/** How many control slots to fill at most (the rest stay for the artist's own). */
export const AUTO_CONTROL_BUDGET = 12;

export function autoControls(source: ApparitionGraph, budget = AUTO_CONTROL_BUDGET): ApparitionGraph {
  const g: ApparitionGraph = JSON.parse(JSON.stringify(source));
  const wired = new Set(g.wires.map((w) => `${w.to.node}:${w.to.port}`));
  const used = g.nodes.filter((n) => CONTROL_NODE_TYPES.has(n.type)).length;
  const room = Math.max(0, Math.min(budget, PARAM_SLOTS - used) - 0);
  if (!room) return g;
  // Only nodes that reach the Output matter.
  const out = g.nodes.find((n) => n.type === 'output');
  const live = new Set<string>();
  const walk = (id: string) => {
    if (live.has(id)) return;
    live.add(id);
    for (const w of g.wires) if (w.to.node === id) walk(w.from.node);
  };
  if (out) walk(out.id);

  const picks: Pick[] = [];
  const free = (n: GraphNode, key: string) => !wired.has(`${n.id}:${key}`);
  const param = (n: GraphNode, key: string) => NODE_BY_TYPE.get(n.type)?.params.find((p) => p.key === key && (p.kind === 'number' || p.kind === 'color'));
  const add = (n: GraphNode, key: string, name: string, group: string, rank: number) => {
    const p = param(n, key);
    if (p && free(n, key)) picks.push({ node: n, param: p, name, group, rank });
  };
  const first = (n: GraphNode, keys: string[]) => keys.find((k) => param(n, k) && free(n, k));
  let materials = 0;

  for (const n of g.nodes) {
    if (!live.has(n.id)) continue;
    const def = NODE_BY_TYPE.get(n.type);
    if (!def) continue;
    if (def.family === 'form' && !['sdfShape', 'sdfCombine', 'customWgsl'].includes(n.type)) {
      const t = first(n, THICKNESS);
      if (t) add(n, t, 'Thickness', 'Shape', 1);
      const s = first(n, SIZE);
      if (s) add(n, s, 'Size', 'Shape', 2);
      const f = first(n, SHAPE);
      if (f) add(n, f, param(n, f)!.label.replace(/ \(.*\)$/, ''), 'Shape', 4);
    } else if (def.family === 'deform') {
      const m = first(n, MOTION);
      if (m) add(n, m, def.label.replace(/ [&/].*$/, ''), 'Motion', 5);
    } else if (n.type === 'glowPulse' || n.type === 'emissionTint') {
      add(n, 'color', 'Glow color', 'Color', 0);
      add(n, n.type === 'glowPulse' ? 'gain' : 'amount', 'Glow', 'Color', 3);
    } else if (def.outputs[0]?.type === 'material') {
      materials++;
      const which = materials > 1 ? ' 2' : '';
      add(n, 'albedo', `Surface${which} color`, 'Color', 0);
      add(n, 'roughness', `Roughness${which}`, 'Material', 6);
      add(n, 'metallic', `Metallic${which}`, 'Material', 7);
      add(n, 'glow', `Surface${which} glow`, 'Material', 6);
      add(n, 'iridescence', `Iridescence${which}`, 'Material', 8);
    } else if (LIGHT_NAMES[n.type]) {
      add(n, 'intensity', LIGHT_NAMES[n.type], 'Lighting', 7);
    } else if (n.type === 'glassCore') {
      add(n, 'frost', 'Glass frost', 'Glass', 8);
      add(n, 'ior', 'Glass IOR', 'Glass', 9);
    }
  }

  // Most useful first; names stay unique.
  const chosen = picks
    .map((p, i) => ({ p, i }))
    .sort((a, b) => a.p.rank - b.p.rank || a.i - b.i)
    .slice(0, room)
    .map(({ p }) => p);
  const names = new Set(g.nodes.filter((n) => CONTROL_NODE_TYPES.has(n.type)).map((n) => String(n.values.name)));
  const taken = new Set(g.nodes.map((n) => n.id));
  const below = new Map<string, number>();
  for (const p of chosen) {
    let name = p.name;
    for (let k = 2; names.has(name); k++) name = `${p.name} ${k}`;
    names.add(name);
    let id = '';
    for (let k = 1; !id || taken.has(id); k++) id = `ctl${k}`;
    taken.add(id);
    const color = p.param.kind === 'color';
    const value = p.node.values[p.param.key] ?? p.param.default;
    const row = below.get(p.node.id) ?? 0;
    below.set(p.node.id, row + 1);
    g.nodes.push({
      id,
      type: color ? 'colorControl' : 'expose',
      x: p.node.x - 230,
      y: p.node.y + 40 + row * 70,
      values: color
        ? { name, group: p.group, default: value }
        : { name, group: p.group, min: p.param.min ?? 0, max: p.param.max ?? 1, default: Number(value) },
    });
    g.wires.push({ from: { node: id, port: 'out' }, to: { node: p.node.id, port: p.param.key } });
  }
  return ensureWireIds(g);
}
