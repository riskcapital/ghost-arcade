/**
 * Random an artist can direct: Surprise me (a whole draft), Mutate
 * selection (one branch) and More like this (nearby variations).
 *
 * Seeded and versioned: the same generator version, seed, mode, intensity,
 * locks and starting graph always give the same graph, and the realized
 * graph records how it was made (`graph.random`). Locks keep whole aspects
 * (silhouette, motion, material, camera, lighting, bindings) untouched.
 * Never touched at all: Expose / MIDI / touch inputs, code, text and file
 * fields, the output node, and camera exposure. Candidates must compile;
 * empty, static-by-accident and near-identical ones are rejected.
 */
import { compileGraph } from '../compiler';
import { connect, randomGraph } from './creative';
import { ensureWireIds } from './document';
import type { ApparitionGraph, GraphNode } from './graph';
import { NODE_BY_TYPE, defaultValues, inputPins, type NodeDef } from './nodes';
import { inkDefs } from '../../forge/ink';
import { INK_IDS } from '../../forge/inkIds';
import { inkGraph, layoutGraph } from './templates';
import { recipeGraph } from './recipes';
import { addEffect, attempt, wildMixGraph, wireSound } from './wildMix';
import { syncCityPasses } from './cityscape';

/** 2: Surprise builds from the built-in Specters' recipes (recipes.ts). */
export const GENERATOR_VERSION = 2;
export type RandomMode = 'surprise' | 'mutate' | 'similar';
export type Intensity = 'low' | 'medium' | 'wild';
export const LOCKS = ['silhouette', 'motion', 'material', 'camera', 'lighting', 'bindings'] as const;
export type Lock = (typeof LOCKS)[number];
/** What Surprise builds from: the built-in Specters' recipes, or one of the
 *  world sets (Wild worlds, Underwater, Outer space, Sculpture; creative.ts). */
export const RECIPE_SETS = [
  ['specters', 'Specters'],
  ['ink', 'Ink worlds'],
  ['wild', 'Wild worlds'],
  ['ocean', 'Underwater'],
  ['space', 'Outer space'],
  ['sculpture', 'Sculpture'],
  ['particles', 'Particles'],
  ['mix', 'Wild mix'],
] as const;
export type RecipeSet = (typeof RECIPE_SETS)[number][0];

export interface RandomOptions {
  mode: RandomMode;
  seed: number;
  intensity?: Intensity;
  locks?: Lock[];
  /** Mutate selection: the node whose branch (it and everything upstream) may change. */
  selection?: string | null;
  /** Surprise: which recipes to draw from (default: the Specters'). */
  set?: RecipeSet;
  /** The person's own models, splats and SVGs Wild mix may bring in (mediaSources.ts). */
  media?: Array<{ kind: 'model' | 'splat' | 'svg' | 'text'; source: string }>;
}

/** mulberry32: small, fast, and fixed across generator versions. */
export function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Node types Random never changes, whatever the locks. */
const UNTOUCHABLE = new Set(['output', 'expose', 'colorControl', 'midiCc', 'touch', 'customWgsl', 'time', 'strandCoords']);

export function aspectOf(node: GraphNode): Lock | null {
  const def = NODE_BY_TYPE.get(node.type);
  if (!def) return null;
  const out = def.outputs[0]?.type;
  if (out === 'camera') return 'camera';
  if (out === 'light' || out === 'smoke' || out === 'fluid') return 'lighting';
  if (out === 'material' || out === 'glass' || node.type === 'glowPulse' || node.type === 'glowChase' || node.type === 'emissionTint') return 'material';
  if (['expose', 'colorControl', 'midiCc', 'audioBands', 'kickSnare', 'beatEnvelope', 'touch'].includes(node.type))
    return 'bindings';
  if (def.family === 'ink') {
    if (node.type === 'inkCamera') return 'camera';
    if (node.type === 'inkPrint') return 'material';
    if (['inkSky', 'inkShadow', 'inkLighting'].includes(node.type)) return 'lighting';
    return ['inkWeather', 'inkMusic'].includes(node.type) ? 'motion' : 'silhouette';
  }
  if (def.family === 'form') return 'silhouette';
  if (def.family === 'deform' || def.family === 'signal') return 'motion';
  return null;
}

const STRAND_FORMS = ['petals', 'helix', 'catenary', 'ribbonArray', 'mirrorOrbs', 'peelFoils', 'whorl', 'gimbalRings', 'archStrings', 'needles', 'orbitFold', 'emberStream', 'phasePod'];
const BLOCK_FORMS = ['blockRing', 'blockGrid', 'faultSlabs', 'phaseCells', 'splitLattice'];
const GESTURES = ['standingWave', 'radialWave', 'twist', 'bend', 'curl', 'pluck', 'counterRotate'];

/** Upstream closure of a node (it included). */
function upstream(g: ApparitionGraph, id: string): Set<string> {
  const seen = new Set([id]);
  for (const n of seen) for (const w of g.wires) if (w.to.node === n) seen.add(w.from.node);
  return seen;
}

/** Nudge continuous settings. `share` of eligible params move by up to `reach` of their range. */
function perturb(g: ApparitionGraph, rand: () => number, eligible: (n: GraphNode) => boolean, share: number, reach: number) {
  const wired = new Set(g.wires.map((w) => `${w.to.node}:${w.to.port}`));
  const edition = g.nodes.find(n => n.type === 'inkPlate')?.values.sceneId;
  const ink = inkDefs.find(d => d.id === edition);
  const slots: { n: GraphNode; key: string; min: number; max: number; step: number; color: boolean }[] = [];
  for (const n of g.nodes) {
    const def = NODE_BY_TYPE.get(n.type);
    if (!def || !eligible(n)) continue;
    for (const p of def.params) {
      if (def.family === 'ink' && ink && !ink.paramSchema.some(c => c.key === p.key)) continue;
      if (wired.has(`${n.id}:${p.key}`)) continue;
      if (p.kind === 'color') slots.push({ n, key: p.key, min: 0, max: 255, step: 1, color: true });
      else if ((p.kind === 'number' || p.kind === 'int') && p.min !== undefined && p.max !== undefined && p.max > p.min) {
        // Steady exposure: never touch camera exposure-like or light intensity beyond a small trim.
        if (/exposure|fstop|aperture/i.test(p.key)) continue;
        slots.push({ n, key: p.key, min: p.min, max: p.max, step: p.step ?? (p.kind === 'int' ? 1 : 0.001), color: false });
      }
    }
  }
  if (!slots.length) return 0;
  const count = Math.max(1, Math.round(slots.length * share));
  let moved = 0;
  for (let k = 0; k < count; k++) {
    const s = slots[Math.floor(rand() * slots.length)];
    if (s.color) {
      const c = (s.n.values[s.key] as number[]) ?? [255, 255, 255];
      s.n.values[s.key] = c.map((x) => Math.round(Math.min(255, Math.max(0, x + (rand() - 0.5) * 255 * reach * 1.4)))) as [number, number, number];
    } else {
      const span = s.max - s.min;
      const trim = /intensity/i.test(s.key) ? 0.2 : 1;
      const v = Number(s.n.values[s.key] ?? s.min);
      const next = v + (rand() - 0.5) * 2 * span * reach * trim;
      const q = Math.round(Math.min(s.max, Math.max(s.min, next)) / s.step) * s.step;
      s.n.values[s.key] = Number(q.toFixed(4));
    }
    moved++;
  }
  return moved;
}

function freshId(g: ApparitionGraph, type: string) {
  const taken = new Set(g.nodes.map((n) => n.id));
  for (let i = 1; ; i++) if (!taken.has(`${type}${i}`)) return `${type}${i}`;
}

/** Swap a node for another type with the same ports, keeping its wires. */
function swapType(g: ApparitionGraph, node: GraphNode, type: string) {
  const def = NODE_BY_TYPE.get(type)!;
  const keep = new Set([...inputPins(def).map((p) => p.key), ...def.outputs.map((p) => p.key)]);
  const id = freshId(g, type);
  const old = node.id;
  node.id = id;
  node.type = type;
  node.values = defaultValues(def);
  g.wires = g.wires
    .map((w) => ({
      ...w,
      from: w.from.node === old ? { ...w.from, node: id } : w.from,
      to: w.to.node === old ? { ...w.to, node: id } : w.to,
    }))
    .filter((w) => (w.from.node !== id || keep.has(w.from.port)) && (w.to.node !== id || keep.has(w.to.port)));
}

const pick = <T>(rand: () => number, list: T[]) => list[Math.floor(rand() * list.length)];

/** One to four landmark kinds, mixed in the same flight. */
export function landmarks(rand: () => number): Record<string, boolean> {
  const keys = ['shrineAbbey', 'shrineSpires', 'shrineEye', 'shrineRings'];
  const first = Math.floor(rand() * 4);
  return Object.fromEntries(keys.map((k, i) => [k, i === first || rand() < 0.3]));
}

/** A whole new draft from a built-in recipe (recipes.ts); locked aspects come from the base graph. */
function surpriseGraph(seed: number, rand: () => number, intensity: Intensity, base: ApparitionGraph | null, locks: Set<Lock>, set: RecipeSet, media?: RandomOptions['media']) {
  // A world set draws exactly what its seed gives there, so a seed replays it.
  const g = set === 'ink' ? inkGraph(pick(rand, [...INK_IDS]), {
    seed: 1 + Math.floor(rand() * 9998), travel: 0.4 + rand() * 1.6, flight: 1,
    ...landmarks(rand), bank: rand(), warp: intensity === 'wild' ? 0.85 + rand() * 0.15 : rand() * 0.72,
    accent: pick(rand, [[255, 61, 20], [84, 232, 221], [255, 185, 36], [239, 54, 118]]),
    reach: rand(), build: rand(), turn: 0.4 + rand() * 0.6, echo: 0.4 + rand() * 0.6,
    fracture: intensity === 'wild' ? 0.76 : 0.12 + rand() * 0.3, keyLight: rand() * 2 - 1,
    weather: rand(), grain: 0.1 + rand() * 0.5, disc: 0.5 + rand(), relief: 0.72 + rand() * 0.64,
  }) : set === 'specters' ? recipeGraph(rand, intensity, seed) : set === 'mix' ? wildMixGraph(rand, intensity, seed, media) : randomGraph(seed, set);
  if (base) carryLocked(g, base, locks);
  // A new form gets the recipe's name; with the silhouette locked it is still the same piece.
  if (base && locks.has('silhouette')) {
    g.label = base.label;
    g.id = base.id;
  }
  return layoutGraph(g);
}

/** Replace the generated nodes of each locked aspect with the base graph's. */
function carryLocked(g: ApparitionGraph, base: ApparitionGraph, locks: Set<Lock>) {
  for (const lock of locks) {
    const mine = g.nodes.filter((n) => aspectOf(n) === lock);
    const theirs = base.nodes.filter((n) => aspectOf(n) === lock);
    if (!theirs.length) continue;
    // Pair by output type: the base node takes over the generated node's wires.
    for (const t of theirs) {
      const out = NODE_BY_TYPE.get(t.type)?.outputs[0]?.type;
      // A locked form takes the generated form's place whether it is strands or blocks: every deformer takes both.
      const geo = (t?: string) => (t === 'strands' || t === 'blocks' ? 'geo' : t);
      const m = mine.find((n) => geo(NODE_BY_TYPE.get(n.type)?.outputs[0]?.type) === geo(out));
      const copy: GraphNode = JSON.parse(JSON.stringify(t));
      copy.id = g.nodes.some((n) => n.id === copy.id && n !== m) ? freshId(g, copy.type) : copy.id;
      if (m) {
        const old = m.id;
        Object.assign(m, copy);
        for (const w of g.wires) {
          if (w.from.node === old) w.from = { ...w.from, node: copy.id, port: NODE_BY_TYPE.get(copy.type)!.outputs[0].key };
          if (w.to.node === old) w.to = { ...w.to, node: copy.id };
        }
        mine.splice(mine.indexOf(m), 1);
      }
    }
  }
  const def = (id: string) => NODE_BY_TYPE.get(g.nodes.find((n) => n.id === id)?.type ?? '');
  g.wires = g.wires.filter((w) => {
    const a = def(w.from.node);
    const b = def(w.to.node);
    return a?.outputs.some((p) => p.key === w.from.port) && b && inputPins(b).some((p) => p.key === w.to.port);
  });
}

function mutateGraph(base: ApparitionGraph, rand: () => number, opts: Required<Pick<RandomOptions, 'intensity' | 'mode'>> & RandomOptions, locks: Set<Lock>) {
  const g: ApparitionGraph = JSON.parse(JSON.stringify(base));
  const branch = opts.selection && g.nodes.some((n) => n.id === opts.selection) ? upstream(g, opts.selection) : null;
  const free = (n: GraphNode) => {
    if (UNTOUCHABLE.has(n.type)) return false;
    if (branch && !branch.has(n.id)) return false;
    const aspect = aspectOf(n);
    if (aspect && locks.has(aspect)) return false;
    // Camera and lights stay put unless the selection is that very node.
    if ((aspect === 'camera' || aspect === 'lighting') && opts.selection !== n.id) return false;
    return true;
  };
  const similar = opts.mode === 'similar';
  const reach = similar ? 0.06 : opts.intensity === 'low' ? 0.12 : opts.intensity === 'medium' ? 0.22 : 0.4;
  const share = similar ? 0.2 : opts.intensity === 'low' ? 0.25 : 0.45;
  perturb(g, rand, free, share, reach);
  if (!similar && opts.intensity !== 'low') {
    // Replace one compatible link of the chain: a gesture for a gesture, a form for a form of the same kind.
    const swappable = g.nodes.filter((n) => free(n) && (GESTURES.includes(n.type) || STRAND_FORMS.includes(n.type) || BLOCK_FORMS.includes(n.type)));
    if (swappable.length) {
      const n = pick(rand, swappable);
      const pool = GESTURES.includes(n.type) ? GESTURES : STRAND_FORMS.includes(n.type) ? STRAND_FORMS : BLOCK_FORMS;
      const others = pool.filter((t) => t !== n.type);
      if (others.length) swapType(g, n, pick(rand, others));
    }
  }
  // Structural Remix: rewire the music, add or change a picture effect, swap a material.
  if (!similar && opts.intensity !== 'low' && !branch) {
    const moves: Array<() => boolean> = [];
    if (!locks.has('bindings')) moves.push(() => wireSound(g, rand), () => rewireSound(g, rand));
    if (!locks.has('material')) moves.push(() => swapMaterial(g, rand), () => swapLook(g, rand));
    moves.push(() => addEffect(g, rand), () => swapEffect(g, rand));
    const count = opts.intensity === 'wild' ? 2 : 1;
    for (let i = 0, done = 0; i < 8 && done < count; i++) if (pick(rand, moves)()) done++;
  }
  if (opts.intensity === 'wild' && !similar && !locks.has('silhouette') && !branch) {
    const out = g.nodes.find((n) => n.type === 'output');
    if (out && !g.wires.some((w) => w.to.node === out.id && ['meshB', 'ink'].includes(w.to.port))) {
      const type = pick(rand, [...STRAND_FORMS, ...BLOCK_FORMS]);
      const id = freshId(g, type);
      g.nodes.push({ id, type, x: 0, y: 0, values: defaultValues(NODE_BY_TYPE.get(type) as NodeDef) });
      connect(g, { from: { node: id, port: 'out' }, to: { node: out.id, port: 'meshB' } });
    }
  }
  // A city's passes share one plan.
  syncCityPasses(g);
  // Keep the artist's layout; place only nodes that are new (swapped nodes keep their spot).
  for (const n of g.nodes) {
    if (n.x !== 0 || n.y !== 0 || base.nodes.some((b) => b.id === n.id)) continue;
    const next = g.wires.find((w) => w.from.node === n.id);
    const to = g.nodes.find((m) => m.id === next?.to.node);
    n.x = Math.round((to?.x ?? 600) - 250);
    n.y = Math.round((to?.y ?? 40) + 150);
  }
  return g;
}

const SOUND_TYPES = new Set(['beatStems', 'musicMotion', 'dancerSignal', 'audioLabLive', 'liveInput', 'audioBands', 'kickSnare']);

/** Move one existing music wire to another output of its block (Kick to Bass, Swell to Pulse). */
function rewireSound(g: ApparitionGraph, rand: () => number): boolean {
  return attempt(g, (next) => {
    const wires = next.wires.filter((w) => SOUND_TYPES.has(next.nodes.find((n) => n.id === w.from.node)?.type ?? ''));
    if (!wires.length) return false;
    const w = pick(rand, wires);
    const outs = NODE_BY_TYPE.get(next.nodes.find((n) => n.id === w.from.node)!.type)!.outputs.filter((o) => o.type === 'scalar' && o.key !== w.from.port);
    if (!outs.length) return false;
    w.from = { ...w.from, port: pick(rand, outs).key };
    return true;
  });
}

const MATERIALS = ['pbrMetal', 'surface'];
/** Swap a mesh's material for the other kind, keeping its wires. */
function swapMaterial(g: ApparitionGraph, rand: () => number): boolean {
  return attempt(g, (next) => {
    const mats = next.nodes.filter((n) => MATERIALS.includes(n.type));
    if (!mats.length) return false;
    const n = pick(rand, mats);
    swapType(next, n, MATERIALS.find((t) => t !== n.type)!);
    perturb(next, rand, (m) => m === n, 0.6, 0.5);
    return true;
  });
}

const LOOKS = ['glowPulse', 'glowChase'];
/** Trade a glow pulse for a Glow Chase (or back): the light travels instead of breathing. */
function swapLook(g: ApparitionGraph, rand: () => number): boolean {
  return attempt(g, (next) => {
    const looks = next.nodes.filter((n) => LOOKS.includes(n.type));
    if (!looks.length) return false;
    const n = pick(rand, looks);
    swapType(next, n, LOOKS.find((t) => t !== n.type)!);
    if (n.type === 'glowChase') n.values.route = pick(rand, ['spiral', 'lanes', 'star', 'scatter']);
    perturb(next, rand, (m) => m === n, 0.5, 0.35);
    return true;
  });
}

const EFFECTS = ['feedback', 'warp'];
/** Change a picture effect into the other kind. */
function swapEffect(g: ApparitionGraph, rand: () => number): boolean {
  return attempt(g, (next) => {
    const fx = next.nodes.filter((n) => EFFECTS.includes(n.type));
    if (!fx.length) return false;
    const n = pick(rand, fx);
    swapType(next, n, EFFECTS.find((t) => t !== n.type)!);
    perturb(next, rand, (m) => m === n, 0.6, 0.5);
    return true;
  });
}

/** The largest normalized change of any setting: 0 identical, 1 for a structural change. */
export function difference(a: ApparitionGraph, b: ApparitionGraph): number {
  if (a.nodes.length !== b.nodes.length || a.nodes.some((n, i) => n.type !== b.nodes[i]?.type)) return 1;
  let d = 0;
  a.nodes.forEach((n, i) => {
    for (const p of NODE_BY_TYPE.get(n.type)?.params ?? []) {
      const x = n.values[p.key];
      const y = b.nodes[i].values[p.key];
      if (typeof x === 'number' && typeof y === 'number' && p.max !== undefined && p.min !== undefined && p.max > p.min)
        d = Math.max(d, Math.abs(x - y) / (p.max - p.min));
      else if (Array.isArray(x) && Array.isArray(y))
        d = Math.max(d, ...x.map((c, j) => Math.abs(c - (y[j] ?? 0)) / 255));
    }
  });
  return d;
}

export interface RandomResult {
  graph?: ApparitionGraph;
  /** Why no candidate was accepted. */
  reason?: string;
  attempts: number;
}

/** One directed random draw. Bounded retries; the base graph is never modified. */
export function randomize(base: ApparitionGraph | null, opts: RandomOptions): RandomResult {
  const intensity = opts.intensity ?? 'low';
  const locks = new Set(opts.locks ?? []);
  const set = opts.set ?? 'specters';
  let reason = 'No candidate compiled';
  for (let attempt = 0; attempt < 6; attempt++) {
    const seed = (opts.seed ^ Math.imul(attempt, 0x9e3779b1)) >>> 0;
    const rand = prng(seed);
    const g =
      opts.mode === 'surprise' || !base
        ? surpriseGraph(set === 'specters' ? opts.seed : seed, rand, intensity, base, locks, set, opts.media)
        : mutateGraph(base, rand, { ...opts, intensity }, locks);
    ensureWireIds(g);
    const compiled = compileGraph(g);
    if (!compiled.bundle || compiled.issues.length) {
      reason = compiled.issues[0]?.message ?? reason;
      continue;
    }
    const stage = compiled.bundle.manifest.stage;
    if (!compiled.bundle.manifest.meshes.length && !stage.pelagic && !stage.matter && !stage.cloth?.length && !stage.particles && !stage.goo && !stage.field && !stage.inkPlate) {
      reason = 'Empty: nothing reaches the Output';
      continue;
    }
    if (base && opts.mode !== 'surprise' && difference(base, g) < (opts.mode === 'similar' ? 0.01 : 0.03)) {
      reason = 'Too close to the current draft';
      continue;
    }
    g.random = { generator: GENERATOR_VERSION, seed: opts.seed >>> 0, mode: opts.mode, intensity, locks: [...locks], ...(opts.mode === 'surprise' ? { set } : {}) };
    return { graph: g, attempts: attempt + 1 };
  }
  return { reason, attempts: 6 };
}
