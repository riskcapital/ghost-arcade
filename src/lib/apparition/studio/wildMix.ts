/**
 * Wild mix: a Random set that crosses the node families on purpose, so a
 * draw is something no built-in Specter is: an ink world whose camera
 * follows a dancer and whose traffic rides the kick, trails over a particle
 * field, a custom SDF sculpture lit beside goo, onsets bending a Mercurial
 * world. One draw, built step by step; a step that would not compile is
 * dropped, so every draw compiles.
 *
 * The same structural moves power Remix (random.ts): rewire a Sound & Motion
 * block, add or swap a picture effect, swap a material.
 */
import { compileGraph } from '../compiler';
import { INK_IDS } from '../../forge/inkIds';
import { DANCER_LIBRARY } from '../../dancer/catalog';
import { BODY_OPTIONS } from '../../dancer/bodies';
import { connect, randomGraph } from './creative';
import { NODE_BY_TYPE, defaultValues, inputPins } from './nodes';
import { inkGraph } from './templates';
import { GRAPH_TEMPLATES } from './templates';
import { recipeGraph } from './recipes';
import { SERIES_IDS } from './materialSeries';
import { randomParticles } from './particleTemplates';
import { DEFAULT_SDF } from './fxNodes';
import { DANCER_SIGNALS } from './soundNodes';
import type { ApparitionGraph, GraphNode, ParamValue } from './graph';

type Rand = () => number;
const pick = <T>(rand: Rand, list: readonly T[]) => list[Math.floor(rand() * list.length) % list.length];

function freshId(g: ApparitionGraph, base: string) {
  const taken = new Set(g.nodes.map((n) => n.id));
  for (let i = 1; ; i++) if (!taken.has(`${base}${i}`)) return `${base}${i}`;
}

export function addNode(g: ApparitionGraph, type: string, values: Record<string, ParamValue> = {}): GraphNode {
  const def = NODE_BY_TYPE.get(type)!;
  const n: GraphNode = { id: freshId(g, type.replace(/[^a-z]/gi, '').slice(0, 10).toLowerCase()), type, x: 0, y: 0, values: { ...defaultValues(def), ...values } };
  g.nodes.push(n);
  return n;
}

const ok = (g: ApparitionGraph) => {
  const r = compileGraph(g);
  return !!r.bundle && !r.issues.length;
};

/** Try a change; keep it only if the graph still compiles. */
export function attempt(g: ApparitionGraph, change: (next: ApparitionGraph) => boolean | void): boolean {
  const next: ApparitionGraph = JSON.parse(JSON.stringify(g));
  if (change(next) === false || !ok(next)) return false;
  g.nodes = next.nodes;
  g.wires = next.wires;
  return true;
}

// ── Bases: one per family ───────────────────────────────────────────────

const SDF_SHAPES = [
  DEFAULT_SDF,
  `// Stacked lenses breathing on b.
let q = p - vec3f(0.0, 0.9, 0.0);
var dist = 1e3;
for (var i = 0; i < 5; i++) {
    let y = (f32(i) - 2.0) * 0.28;
    dist = smin(dist, length(vec2f(length(q.xz) - (0.45 + 0.1 * sin(f32(i) + u.time * 0.5)) * (1.0 + 0.3 * b), q.y - y)) - 0.04, 0.12);
}
return dist;`,
  `// A twisted column of cells.
var q = p - vec3f(0.0, 0.9, 0.0);
q = rotY(q, q.y * (2.0 + 4.0 * a) + u.time * 0.2);
let cell = abs(fract(q * 3.0) - 0.5) - 0.18 - 0.08 * c;
let box = max(abs(q.x) - 0.35, max(abs(q.y) - 1.0, abs(q.z) - 0.35));
return max(box, -min(max(cell.x, cell.y), max(cell.y, cell.z)) * 0.33);`,
  `// A pulsing knot of metaballs.
let q = p - vec3f(0.0, 0.9, 0.0);
var dist = 1e3;
for (var i = 0; i < 7; i++) {
    let t = f32(i) * 0.9 + u.time * (0.2 + 0.3 * a);
    let c0 = vec3f(sin(t * 1.3), cos(t * 0.7) * 0.6, sin(t * 0.9 + 1.0)) * 0.5;
    dist = smin(dist, length(q - c0) - (0.16 + 0.1 * b), 0.25);
}
return dist;`,
];

function sdfBase(rand: Rand): ApparitionGraph {
  const g: ApparitionGraph = { version: 1, id: 'wild-mix', label: 'Wild mix', nodes: [], wires: [] };
  const out = addNode(g, 'output');
  const shape = addNode(g, 'customMagic', { mode: 'sdf', sdfCode: pick(rand, SDF_SHAPES), a: rand(), b: rand(), c: rand() });
  const surf = addNode(g, 'sdfSurface', { detail: pick(rand, ['48', '64']), extent: 1.1 + rand() * 0.4 });
  const skin = rand() < 0.5
    ? addNode(g, 'customMagic', { mode: 'surface', a: rand(), b: rand() })
    : addNode(g, 'pbrMetal', { metallic: rand(), roughness: 0.05 + rand() * 0.5, albedo: [Math.round(120 + rand() * 135), Math.round(120 + rand() * 135), Math.round(120 + rand() * 135)] });
  const key = addNode(g, 'spotlight', { intensity: 900 + rand() * 1600 });
  const rim = addNode(g, 'rimLight');
  const cam = addNode(g, 'camera', { orbitSpeed: (rand() - 0.5) * 0.4, distance: 3 + rand() });
  connect(g, { from: { node: shape.id, port: 'field' }, to: { node: surf.id, port: 'field' } });
  connect(g, { from: { node: surf.id, port: 'out' }, to: { node: out.id, port: 'meshA' } });
  connect(g, { from: { node: skin.id, port: skin.type === 'customMagic' ? 'material' : 'out' }, to: { node: out.id, port: 'materialA' } });
  connect(g, { from: { node: key.id, port: 'out' }, to: { node: out.id, port: 'lights' } });
  connect(g, { from: { node: rim.id, port: 'out' }, to: { node: out.id, port: 'lights' } });
  connect(g, { from: { node: cam.id, port: 'out' }, to: { node: out.id, port: 'camera' } });
  return g;
}

function inkBase(rand: Rand): ApparitionGraph {
  return inkGraph(pick(rand, INK_IDS), {
    seed: 1 + Math.floor(rand() * 9998), travel: 0.4 + rand() * 1.6, flight: rand() < 0.7 ? 1 : 0, bank: rand(),
    shrineAbbey: rand() < 0.5, shrineSpires: rand() < 0.5, shrineEye: rand() < 0.4, shrineRings: rand() < 0.4,
    cars: 0.4 + rand() * 0.6, robots: 0.3 + rand() * 0.7, glide: 0.3 + rand() * 0.6, figures: rand(),
    accent: pick(rand, [[255, 61, 20], [84, 232, 221], [255, 185, 36], [239, 54, 118], [160, 120, 255]]),
    reach: rand(), build: rand(), stride: rand(), echo: rand(), weather: rand(), relief: 0.72 + rand() * 0.64, zoom: 0.9 + rand() * 0.6,
  });
}

/** A particle field, sometimes worn by a dancer on one of the bodies. */
function particleBase(rand: Rand, seed: number): ApparitionGraph {
  const g = randomParticles(seed);
  const hub = g.nodes.find((n) => n.type === 'particleField');
  if (hub && rand() < 0.45) {
    attempt(g, (next) => {
      const h = next.nodes.find((n) => n.id === hub.id)!;
      next.wires = next.wires.filter((w) => !(w.to.node === h.id && w.to.port === 'forces' && NODE_BY_TYPE.get(next.nodes.find((n) => n.id === w.from.node)?.type ?? '')?.params.some((p) => p.key === 'center')));
      const d = addNode(next, 'pDancer', {
        dancer: pick(rand, DANCER_LIBRARY.map((x) => x.id)), body: pick(rand, BODY_OPTIONS.map(([id]) => id)), speed: 0.7 + rand() * 0.6,
      });
      return connect(next, { from: { node: d.id, port: 'out' }, to: { node: h.id, port: 'forces' } });
    });
  }
  return g;
}

const GOO_TEMPLATES = GRAPH_TEMPLATES.filter((t) => t.id.startsWith('goo-'));
const SERIES_TEMPLATES = GRAPH_TEMPLATES.filter((t) => (SERIES_IDS as readonly string[]).includes(t.id) || t.id === 'nocturne-borough');

const LENS_STYLES = ['biconvex', 'concave', 'toric', 'prism', 'droplet', 'pill', 'eye'] as const;
const LENS_TINTS: Array<[number, number, number]> = [
  [240, 248, 255],
  [140, 215, 255],
  [255, 200, 150],
  [255, 165, 225],
  [165, 255, 225],
  [200, 180, 255],
];

/** Independent refractive Optical Lenses (1..3 lenses with varied cuts, warps, and 3D positions). */
function lensBase(rand: Rand): ApparitionGraph {
  const g: ApparitionGraph = { version: 1, id: 'wild-lenses', label: 'Optical Lenses', nodes: [], wires: [] };
  const out = addNode(g, 'output');
  const count = 1 + Math.floor(rand() * 3);
  for (let i = 0; i < count; i++) {
    const spread = count === 1 ? 0 : (i - (count - 1) * 0.5) * (0.95 + rand() * 0.45);
    const lens = addNode(g, 'crownLens', {
      style: pick(rand, LENS_STYLES),
      radius: Number((0.45 + rand() * 0.42).toFixed(2)),
      thickness: Number((0.7 + rand() * 0.7).toFixed(2)),
      warp: Number((rand() < 0.7 ? 0.12 + rand() * 0.55 : 0).toFixed(2)),
      warpFreq: Number((1.4 + rand() * 2.4).toFixed(2)),
      warpSpeed: Number((0.35 + rand() * 0.9).toFixed(2)),
      erode: Number((rand() < 0.35 ? rand() * 0.22 : 0).toFixed(2)),
      spin: Number(((rand() - 0.5) * 1.1).toFixed(2)),
      ior: Number((1.38 + rand() * 0.56).toFixed(2)),
      dispersion: Number((0.025 + rand() * 0.07).toFixed(3)),
      frost: Number((rand() < 0.25 ? 0.04 + rand() * 0.14 : 0.015).toFixed(3)),
      tint: pick(rand, LENS_TINTS),
      tintAmount: Number((0.08 + rand() * 0.32).toFixed(2)),
      x: Number(spread.toFixed(2)),
      y: Number(((rand() - 0.5) * 0.45).toFixed(2)),
      z: Number((i === 0 ? 0.25 : -0.35 + rand() * 0.8).toFixed(2)),
      turn: Math.round((rand() - 0.5) * 45),
      pitch: Math.round((rand() - 0.5) * 28),
      roll: Math.round((rand() - 0.5) * 25),
      scale: Number((0.8 + rand() * 0.45).toFixed(2)),
    });
    connect(g, { from: { node: lens.id, port: 'out' }, to: { node: out.id, port: 'lenses' } });
  }
  const key = addNode(g, 'spotlight', { intensity: 1100 + rand() * 1400 });
  const rim = addNode(g, 'rimLight');
  const cam = addNode(g, 'camera', { orbitSpeed: (rand() - 0.5) * 0.35, distance: 3.4 + rand() * 1.2 });
  connect(g, { from: { node: key.id, port: 'out' }, to: { node: out.id, port: 'lights' } });
  connect(g, { from: { node: rim.id, port: 'out' }, to: { node: out.id, port: 'lights' } });
  connect(g, { from: { node: cam.id, port: 'out' }, to: { node: out.id, port: 'camera' } });
  return g;
}

/** Add 1..2 independent floating Optical Lenses in front of / around any random Specter. */
export function addOpticalLensCompanion(g: ApparitionGraph, rand: Rand): boolean {
  return attempt(g, (next) => {
    const out = next.nodes.find((n) => n.type === 'output');
    if (!out || next.wires.some((w) => w.to.node === out.id && w.to.port === 'ink')) return false;
    const count = rand() < 0.45 ? 2 : 1;
    let added = false;
    for (let i = 0; i < count; i++) {
      const side = count === 1 ? (rand() < 0.5 ? 0 : (rand() - 0.5) * 1.1) : (i === 0 ? -0.85 : 0.85);
      const lens = addNode(next, 'crownLens', {
        style: pick(rand, LENS_STYLES),
        radius: Number((0.36 + rand() * 0.34).toFixed(2)),
        thickness: Number((0.75 + rand() * 0.6).toFixed(2)),
        warp: Number((rand() < 0.65 ? 0.1 + rand() * 0.48 : 0).toFixed(2)),
        warpFreq: Number((1.5 + rand() * 2.2).toFixed(2)),
        warpSpeed: Number((0.35 + rand() * 0.85).toFixed(2)),
        spin: Number(((rand() - 0.5) * 0.9).toFixed(2)),
        ior: Number((1.42 + rand() * 0.48).toFixed(2)),
        dispersion: Number((0.025 + rand() * 0.065).toFixed(3)),
        frost: 0.018,
        tint: pick(rand, LENS_TINTS),
        tintAmount: Number((0.08 + rand() * 0.25).toFixed(2)),
        x: Number(side.toFixed(2)),
        y: Number(((rand() - 0.5) * 0.35).toFixed(2)),
        z: Number((0.55 + rand() * 0.65).toFixed(2)),
        turn: Math.round((rand() - 0.5) * 35),
        pitch: Math.round((rand() - 0.5) * 20),
        roll: 0,
        scale: Number((0.75 + rand() * 0.35).toFixed(2)),
      });
      if (connect(next, { from: { node: lens.id, port: 'out' }, to: { node: out.id, port: 'lenses' } })) added = true;
    }
    return added;
  });
}

function base(rand: Rand, intensity: 'low' | 'medium' | 'wild', seed: number): { g: ApparitionGraph; kind: string } {
  const kind = pick(rand, ['ink', 'ink', 'particles', 'particles', 'goo', 'specter', 'world', 'sculpture', 'sdf', 'sdf', 'series', 'lens', 'lens'] as const);
  switch (kind) {
    case 'ink': return { g: inkBase(rand), kind };
    case 'particles': return { g: particleBase(rand, seed), kind };
    case 'goo': return { g: pick(rand, GOO_TEMPLATES).make(), kind };
    case 'series': return { g: pick(rand, SERIES_TEMPLATES).make(), kind };
    case 'specter': return { g: recipeGraph(rand, intensity, seed), kind };
    case 'world': return { g: randomGraph(seed, pick(rand, ['wild', 'ocean', 'space'] as const)), kind };
    case 'sculpture': return { g: randomGraph(seed, 'sculpture'), kind };
    case 'lens': return { g: lensBase(rand), kind };
    default: return { g: sdfBase(rand), kind };
  }
}

// ── Moves ───────────────────────────────────────────────────────────────

/** Settings a live signal could drive here: numbers, not sizes, not already wired. */
function drivable(g: ApparitionGraph) {
  const wired = new Set(g.wires.map((w) => `${w.to.node}:${w.to.port}`));
  const out: Array<{ node: GraphNode; key: string; min: number; max: number }> = [];
  for (const n of g.nodes) {
    const def = NODE_BY_TYPE.get(n.type);
    if (!def || def.family === 'signal' || n.type === 'output') continue;
    const pins = new Set(inputPins(def).filter((p) => p.type === 'scalar').map((p) => p.key));
    for (const p of def.params) {
      if (!pins.has(p.key) || wired.has(`${n.id}:${p.key}`) || /count|seed|exposure|stop|aperture/i.test(p.key)) continue;
      if (p.min === undefined || p.max === undefined || !(p.max > p.min)) continue;
      out.push({ node: n, key: p.key, min: p.min, max: p.max });
    }
  }
  return out;
}

const SOUND: Array<[string, string[]]> = [
  ['beatStems', ['kick', 'snare', 'hat', 'bass', 'vocal', 'sub', 'air', 'level']],
  ['musicMotion', ['swell', 'pulse', 'glide', 'energy']],
  ['dancerSignal', DANCER_SIGNALS.map(([k]) => k)],
  ['audioLabLive', ['beat', 'bar', 'loop']],
];

/** A Sound & Motion block (new or one already there) driving a setting with its own sweep. */
export function wireSound(g: ApparitionGraph, rand: Rand): boolean {
  return attempt(g, (next) => {
    const targets = drivable(next);
    if (!targets.length) return false;
    const t = pick(rand, targets);
    const [type, ports] = pick(rand, SOUND);
    const existing = next.nodes.filter((n) => n.type === type);
    const src = existing.length && rand() < 0.6 ? pick(rand, existing) : addNode(next, type, {
      smooth: Math.round((0.08 + rand() * 0.5) * 100) / 100, punch: Math.round(rand() * 100) / 100,
      beatLock: rand() < 0.2 ? pick(rand, ['1', '2', '4']) : '0',
      ...(type === 'dancerSignal' ? { dancer: pick(rand, DANCER_LIBRARY.map((x) => x.id)) } : {}),
    });
    const v = Number(t.node.values[t.key] ?? t.min);
    const span = t.max - t.min;
    const reach = span * (0.2 + rand() * 0.4);
    const lo = Math.max(t.min, Math.min(t.max, v - reach * rand() * 0.5));
    const hi = Math.max(t.min, Math.min(t.max, lo + reach));
    if (!connect(next, { from: { node: src.id, port: pick(rand, ports) }, to: { node: t.node.id, port: t.key } })) return false;
    const w = next.wires.find((x) => x.to.node === t.node.id && x.to.port === t.key)!;
    w.range = [Math.round(lo * 1000) / 1000, Math.round(hi * 1000) / 1000];
    return true;
  });
}

const FX_CODES = [
  undefined,
  `// Echo rings pushed out by the spectrum.
fn fx(uv: vec2f) -> vec4f {
    let c = uv - 0.5;
    let r = length(c);
    let ring = fft(fract(r * 2.0)) * (0.3 + P(0u));
    let p = prev(0.5 + c * (0.985 - ring * 0.02));
    return max(src(uv), vec4f(hueRotate(p.rgb, 0.03 + P(2u) * 0.1), 1.0) * (0.9 + P(1u) * 0.08));
}`,
  `// Ink bleed: the picture smears down like wet print.
fn fx(uv: vec2f) -> vec4f {
    let px = texel();
    let drip = noise2(vec2f(uv.x * 80.0, u.time * 0.3)) * (2.0 + P(0u) * 6.0);
    let p = prev(uv - vec2f(0.0, px.y * drip));
    return mix(max(src(uv), p * (0.94 + P(1u) * 0.05)), src(uv), 0.35);
}`,
];

/** A picture effect at the end of the chain (feedback, a warp or custom code). */
export function addEffect(g: ApparitionGraph, rand: Rand): boolean {
  return attempt(g, (next) => {
    const out = next.nodes.find((n) => n.type === 'output');
    if (!out) return false;
    const kind = pick(rand, ['feedback', 'feedback', 'warp', 'customMagic']);
    const fx = kind === 'feedback'
      ? addNode(next, 'feedback', { decay: 0.86 + rand() * 0.12, zoom: (rand() - 0.3) * 0.8, turn: (rand() - 0.5) * 0.6, drift: rand() * 0.8, hue: (rand() - 0.5) * 0.6, blend: pick(rand, ['0', '1', '2']), mix: 0.7 + rand() * 0.3 })
      : kind === 'warp'
        ? addNode(next, 'warp', { mode: pick(rand, ['0', '1', '2', '3', '4']), amount: 0.2 + rand() * 0.8, scale: 0.5 + rand() * 2, speed: rand(), segments: 3 + Math.floor(rand() * 8), mix: 0.6 + rand() * 0.4 })
        : addNode(next, 'customMagic', { mode: 'fx', ...(pick(rand, FX_CODES) ? { code: pick(rand, FX_CODES.filter(Boolean)) as string } : {}), a: rand(), b: rand(), c: rand(), d: rand() });
    const prevEnd = next.wires.find((w) => w.to.node === out.id && w.to.port === 'picture');
    if (prevEnd) {
      next.wires = next.wires.filter((w) => w !== prevEnd);
      connect(next, { from: prevEnd.from, to: { node: fx.id, port: 'in' } });
    }
    if (kind !== 'warp' && rand() < 0.4) {
      const pic = addNode(next, 'spectrumPicture');
      connect(next, { from: { node: pic.id, port: 'out' }, to: { node: fx.id, port: 'picture' } });
    }
    return connect(next, { from: { node: fx.id, port: 'out' }, to: { node: out.id, port: 'picture' } });
  });
}

/** A second system beside the first, where the Output has room. */
function addCompanion(g: ApparitionGraph, rand: Rand): boolean {
  return attempt(g, (next) => {
    const out = next.nodes.find((n) => n.type === 'output');
    if (!out || next.wires.some((w) => w.to.node === out.id && w.to.port === 'ink')) return false;
    const free = (port: string) => !next.wires.some((w) => w.to.node === out.id && w.to.port === port);
    const choices: Array<() => boolean> = [];
    if (free('goo')) choices.push(() => {
      const t = pick(rand, GOO_TEMPLATES).make();
      const goo = t.nodes.find((n) => n.type === 'goo')!;
      const n = addNode(next, 'goo', { ...goo.values, background: 'stage', count: 24 + Math.floor(rand() * 40), spread: 0.6 + rand() * 0.8 });
      return connect(next, { from: { node: n.id, port: 'out' }, to: { node: out.id, port: 'goo' } });
    });
    const meshSlot = free('meshA') ? 'meshA' : free('meshB') ? 'meshB' : null;
    if (meshSlot) choices.push(() => {
      const shape = addNode(next, 'customMagic', { mode: 'sdf', sdfCode: pick(rand, SDF_SHAPES), a: rand(), b: rand(), c: rand() });
      const surf = addNode(next, 'sdfSurface', { detail: '48', extent: 0.6 + rand() * 0.6 });
      const mat = addNode(next, 'pbrMetal', { metallic: rand(), roughness: 0.05 + rand() * 0.4, glow: rand() * 2 });
      connect(next, { from: { node: shape.id, port: 'field' }, to: { node: surf.id, port: 'field' } });
      connect(next, { from: { node: mat.id, port: 'out' }, to: { node: out.id, port: meshSlot === 'meshA' ? 'materialA' : 'materialB' } });
      return connect(next, { from: { node: surf.id, port: 'out' }, to: { node: out.id, port: meshSlot } });
    });
    if (!choices.length) return false;
    return pick(rand, choices)();
  });
}

/** The draw for a seed. */
const WORDS = ['GHOST', 'ARCADE', 'LIVE', 'NOW', 'ECHO', 'SIGNAL', 'DREAM'];

/** One of the person's media (or a word) as a form: shown as itself, or as pieces a Scatter places. */
function addMedia(g: ApparitionGraph, rand: Rand, media: Array<{ kind: string; source: string }>): boolean {
  return attempt(g, (next) => {
    const out = next.nodes.find((n) => n.type === 'output');
    if (!out || next.wires.some((w) => w.to.node === out.id && w.to.port === 'ink')) return false;
    const pickOne = media.length && rand() < 0.7 ? pick(rand, media) : { kind: 'text', source: '' };
    const m = addNode(next, 'mediaForm', {
      kind: pickOne.kind, source: pickOne.source, text: pick(rand, WORDS), font: pick(rand, ['Inter', 'Futura', 'Didot', 'Helvetica Neue']),
      y: 0.9 + (rand() - 0.5) * 0.4, scale: 0.6 + rand() * 0.8, spin: (rand() - 0.5) * 0.6,
    });
    const pieces = (pickOne.kind === 'text' || pickOne.kind === 'svg') && rand() < 0.6;
    if (pieces) {
      const sc = addNode(next, 'scatter', { layout: pick(rand, ['sphere', 'ring', 'spiral', 'dancer', 'wave']), keep: 0.5 + rand() * 0.5, scale: 0.6 + rand() * 0.8, spread: 0.6 + rand() });
      const mat = addNode(next, 'pbrMetal', { metallic: rand(), roughness: 0.05 + rand() * 0.4, glow: rand() * 1.5 });
      const dress = addNode(next, 'dressForm');
      connect(next, { from: { node: m.id, port: 'shape' }, to: { node: sc.id, port: 'in' } });
      connect(next, { from: { node: sc.id, port: 'out' }, to: { node: dress.id, port: 'in' } });
      connect(next, { from: { node: mat.id, port: 'out' }, to: { node: dress.id, port: 'material' } });
      return connect(next, { from: { node: dress.id, port: 'out' }, to: { node: out.id, port: 'forms' } });
    }
    return connect(next, { from: { node: m.id, port: 'out' }, to: { node: out.id, port: 'media' } });
  });
}

export function wildMixGraph(rand: Rand, intensity: 'low' | 'medium' | 'wild', seed: number, media: Array<{ kind: string; source: string }> = []): ApparitionGraph {
  const { g, kind } = base(rand, intensity, seed);
  g.id = 'wild-mix';
  g.label = `Wild mix ${(seed >>> 0).toString(36).toUpperCase().slice(-4)}`;
  g.description = 'A Wild mix draw: ' + kind + ' crossed with other families.';
  const n = intensity === 'low' ? 1 : intensity === 'medium' ? 2 : 3;
  if (kind !== 'ink' && rand() < 0.5) addCompanion(g, rand);
  // Independent floating Optical Lenses join non-ink random draws so glass optics appear across worlds.
  if (kind !== 'ink' && kind !== 'lens' && rand() < 0.42) addOpticalLensCompanion(g, rand);
  // The person's own models, splats and logos (or a word) join some draws.
  if (kind !== 'ink' && rand() < (media.length ? 0.45 : 0.15)) addMedia(g, rand, media);
  for (let i = 0; i < n + Math.floor(rand() * 2); i++) wireSound(g, rand);
  const effects = rand() < (kind === 'ink' ? 0.55 : 0.6) ? 1 + Math.floor(rand() * Math.min(3, n + 1)) : 0;
  for (let i = 0; i < effects; i++) addEffect(g, rand);
  return g;
}
