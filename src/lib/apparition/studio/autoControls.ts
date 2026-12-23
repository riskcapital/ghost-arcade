/**
 * Layer controls for a system, without opening its nodes.
 *
 * Before a draft is saved, its key settings are wired to Expose and Color
 * Control nodes, so the layer inspector shows them as sliders and colour
 * pickers: surface and glow colours, thickness, size, motion, glow,
 * material and light power. Settings already driven by a wire are left as
 * they are, and the kernel's parameter slots are never overfilled.
 *
 * A node's `layerControls` preferences sit on top: a hidden setting is never
 * picked, a label renames the control, and pinned settings (published by the
 * compiler itself) are skipped here and count against the budget.
 */
import { inkDefs } from '../../forge/ink';
import { ensureWireIds } from './document';
import type { ApparitionGraph, GraphNode } from './graph';
import { CONTROL_NODE_TYPES, NODE_BY_TYPE, inputPins, type ParamDef } from './nodes';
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
/** Mercurial World parts: the settings worth a fader, most useful first. */
const WORLD_PICKS: Record<string, [string, number][]> = {
  world: [['travelSpeed', 2], ['turbulence', 4], ['scaleVariety', 6]],
  palette: [['hue', 0], ['electric', 3]],
  response: [['audioDrive', 3]],
  mercury: [['fusion', 4], ['mercuryTrail', 5], ['mercuryWidth', 6], ['lavaGlow', 7]],
  creatures: [['medusae', 3]],
  tendrils: [['tendrilFlow', 5], ['filament', 5]],
  garden: [['plantHeight', 6], ['plantGlow', 7]],
};

/** Particle field nodes: the settings worth a fader on the layer. */
const PARTICLE_PICKS: Record<string, [string, string, number][]> = {
  // Not the count: it sizes the field's buffers and mode budgets, so it is
  // set in the Studio, not on a live fader.
  particleField: [['speed', 'Speed', 6]],
  pFlow: [['amount', 'Flow', 2], ['scale', 'Flow scale', 7]],
  pSwirl: [['strength', 'Swirl', 3]],
  pCores: [['color', 'Glow color', 0], ['intensity', 'Glow', 3]],
  pEmissive: [['gain', 'Sparks', 4]],
  pMatter: [['albedo', 'Brightness', 5]],
  pMorph: [['morph', 'Morph', 4]],
  pConnectors: [['glow', 'Line glow', 5]],
};

const STAGE_ONLY = new Set(['fluidSmoke', 'matterSystem', 'clothSheet', 'stageSurface', 'particleSwarm', 'environment']);

/** How many control slots to fill at most (the rest stay for the artist's own). */
export const AUTO_CONTROL_BUDGET = 12;

/** Which settings `autoControls` would publish, as `node:param` → control name. */
export function autoControlPicks(source: ApparitionGraph, budget = AUTO_CONTROL_BUDGET): Map<string, string> {
  return new Map(choose(source, budget).map((p) => [`${p.node.id}:${p.param.key}`, p.name]));
}

export function autoControls(source: ApparitionGraph, budget = AUTO_CONTROL_BUDGET): ApparitionGraph {
  const g: ApparitionGraph = JSON.parse(JSON.stringify(source));
  return place(g, choose(g, budget));
}

function choose(g: ApparitionGraph, budget: number): Pick[] {
  const wired = new Set(g.wires.map((w) => `${w.to.node}:${w.to.port}`));
  const used = g.nodes.filter((n) => CONTROL_NODE_TYPES.has(n.type)).length;
  const pinned = g.nodes.reduce((k, n) => k + Object.values(n.layerControls ?? {}).filter((c) => c.mode === 'pin').length, 0);
  const room = Math.max(0, Math.min(budget - pinned, PARAM_SLOTS - used - pinned));
  if (!room) return [];
  // Only nodes that reach the Output matter.
  const out = g.nodes.find((n) => n.type === 'output');
  const live = new Set<string>();
  const walk = (id: string) => {
    if (live.has(id)) return;
    live.add(id);
    for (const w of g.wires) if (w.to.node === id) walk(w.from.node);
  };
  if (out) walk(out.id);

  const edition = g.nodes.find(n => live.has(n.id) && n.type === 'inkPlate')?.values.sceneId;
  const ink = inkDefs.find(d => d.id === edition);
  const picks: Pick[] = [];
  const pref = (n: GraphNode, key: string) => n.layerControls?.[key];
  const free = (n: GraphNode, key: string) => !wired.has(`${n.id}:${key}`) && !pref(n, key)?.mode;
  const param = (n: GraphNode, key: string) => {
    const def = NODE_BY_TYPE.get(n.type);
    const p = def?.params.find((p) => p.key === key && (p.kind === 'number' || p.kind === 'color'));
    // Only settings that take a wire can follow a control node.
    return p && def && inputPins(def).some((pin) => pin.key === key) ? p : undefined;
  };
  const add = (n: GraphNode, key: string, name: string, group: string, rank: number) => {
    const p = param(n, key);
    if (p && free(n, key)) picks.push({ node: n, param: p, name: pref(n, key)?.label?.trim().slice(0, 40) || name, group, rank });
  };
  const first = (n: GraphNode, keys: string[]) => keys.find((k) => param(n, k) && free(n, k));
  let materials = 0;

  for (const n of g.nodes) {
    if (!live.has(n.id)) continue;
    const def = NODE_BY_TYPE.get(n.type);
    if (!def) continue;
    if (def.family === 'ink') {
      const order = ['speed', 'travel', 'zoom', 'accent', 'mask', 'echo', 'skin', 'fracture', 'reach', 'keyLight', 'warp', 'cars', 'robots', 'cameraRoll', 'relief',
        'spire_size', 'hitForce', 'windows', 'line', 'paper', 'weather', 'swell', 'detail', 'grain'];
      order.forEach((key, rank) => {
        const setting = ink?.paramSchema.find(c => c.key === key);
        if (setting) add(n, key, setting.label, n.type === 'inkCamera' ? 'Camera' : 'World', rank);
      });
      continue;
    }
    // Stage producers (swarm, matter, cloth, surfaces) take their settings from the manifest, not a wire.
    if (STAGE_ONLY.has(n.type)) continue;
    if (n.type === 'goo') {
      // The rest reach the layer as scene controls (gooControls.ts), under the same headings.
      add(n, 'colorA', 'Color A', 'Goo look', 0);
      add(n, 'colorB', 'Color B', 'Goo look', 0);
      add(n, 'flow', 'Current', 'Goo motion', 2);
      add(n, 'stretch', 'Strand length', 'Goo shape', 3);
      add(n, 'merge', 'Merge', 'Goo shape', 4);
      add(n, 'swirl', 'Marbling', 'Goo look', 4);
      add(n, 'splash', 'Beat splash', 'Goo motion', 5);
      add(n, 'centreSize', 'Size (m)', 'Center object', 5);
      add(n, 'gravity', 'Gravity', 'Goo motion', 6);
      add(n, 'glow', 'Glow', 'Goo look', 6);
      continue;
    }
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
      if (n.type !== 'materialLayer') add(n, 'iridescence', `Iridescence${which}`, 'Material', 8);
    } else if (LIGHT_NAMES[n.type]) {
      add(n, 'intensity', LIGHT_NAMES[n.type], 'Lighting', 7);
    } else if (n.type === 'glassCore') {
      add(n, 'frost', 'Glass frost', 'Glass', 8);
      add(n, 'ior', 'Glass IOR', 'Glass', 9);
    } else if (PARTICLE_PICKS[n.type]) {
      for (const [key, name, rank] of PARTICLE_PICKS[n.type]) add(n, key, name, 'Particles', rank);
    } else if (WORLD_PICKS[n.type]) {
      for (const [key, rank] of WORLD_PICKS[n.type]) add(n, key, param(n, key)?.label ?? key, 'World', rank);
    }
  }

  // Most useful first.
  return picks
    .map((p, i) => ({ p, i }))
    .sort((a, b) => a.p.rank - b.p.rank || a.i - b.i)
    .slice(0, room)
    .map(({ p }) => p);
}

function place(g: ApparitionGraph, chosen: Pick[]): ApparitionGraph {
  // Names stay unique.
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
