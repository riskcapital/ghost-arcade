/**
 * The Apparition signal bus: live numbers that drive any setting of any block.
 *
 * A system's manifest may list up to 256 signal slots (`signals`). Each frame
 * the slots are evaluated once, in order, from the app's live inputs (the
 * music, stem onsets, Music motion, the Audio Lab's control outputs, the
 * tempo clock, a Dancer loop, tracked hands and bodies, layer controls), with
 * the block's feel applied: Smooth, Punch, Threshold, Beat lock and Range.
 *
 * A setting follows a slot through a binding, `{ "$sig": <slot> }`, written
 * anywhere a number goes in the manifest's stage (a Goo's glow, a light's
 * power, a particle field's speed, the camera). `bindSignals` swaps every
 * binding for this frame's value before the scene is built, so the render
 * core only ever sees plain numbers; the WGSL kernels read the same values
 * through `sig(slot)` (`u.signals` in the prelude).
 *
 * Evaluating a frame allocates nothing: the slots compile once into flat
 * arrays (see `compileSlots`), and the state lives in typed arrays per layer.
 */
import { getVisualAudioSnapshot, type VisualAudioState } from '../audio/visualAudio';
import { sourceReader } from '../control/signalBus';
import type { AudioMotion } from '../audio/audioMotion';

export const SIGNAL_SLOTS = 256;

/** How a Sound & Motion block shapes its signal before it reaches a setting. */
export interface SignalFeel {
  /** 0..1: attack and release smoothing (0 follows the raw signal). */
  smooth?: number;
  /** 0..1: sharper hits (a steeper curve and a faster attack). */
  punch?: number;
  /** 0..1: below this the signal reads 0; above, it is rescaled to 0..1. */
  threshold?: number;
  /** Beats between steps when locked to the beat (0 = off). The signal holds and glides once per step. */
  beatLock?: number;
}

export type SigArg = number | { s: number };

export type MathOp = 'add' | 'subtract' | 'multiply' | 'divide' | 'min' | 'max' | 'mix' | 'sin' | 'cos' | 'abs' | 'pow' | 'fract' | 'smoothstep' | 'clamp' | 'remap';

/** One slot of the bus. */
export type SignalSlot =
  /** A live input, 0..1 after its feel, mapped to `range` (default 0..1). */
  | { kind: 'source'; source: string; feel?: SignalFeel; range?: [number, number]; gain?: number; raw?: boolean }
  /** Another slot (0..1) mapped to a range: one binding's own sweep. */
  | { kind: 'map'; of: number; range: [number, number] }
  /** Math on other slots or constants. `remap` maps a through [b, c] → [d, e] in `args`. */
  | { kind: 'math'; op: MathOp; args: SigArg[] }
  /** A free-running wave in Hz (the Studio's LFO). */
  | { kind: 'lfo'; shape: 'sine' | 'triangle' | 'saw' | 'square'; rate: SigArg; depth: SigArg; offset: SigArg }
  /** Peaks on each beat and decays before the next. */
  | { kind: 'beat'; decay: SigArg }
  /** Counts hits of a trigger slot and steps through `steps` values (0..1) every `every` hits. */
  | { kind: 'step'; trigger: number; every: number; steps: number; range?: [number, number] }
  /** Seconds since start. */
  | { kind: 'time' }
  /** One coordinate of a dancer loop's joint (index = joint * 3 + axis), metres, in time with the song. */
  | { kind: 'joint'; dancer: string; index: number; lag?: number };

/** A binding in a manifest: this setting follows that slot. */
export interface SigRef {
  $sig: number;
}

export function isSigRef(v: unknown): v is SigRef {
  return !!v && typeof v === 'object' && !Array.isArray(v) && typeof (v as SigRef).$sig === 'number'
    && Number.isInteger((v as SigRef).$sig) && (v as SigRef).$sig >= 0 && (v as SigRef).$sig < SIGNAL_SLOTS;
}

// ── Inputs ──────────────────────────────────────────────────────────────

/** What a frame reads. One implementation reads the app (the layer's live
 *  inputs), another the Studio's Audition bar (a test beat, a file, the
 *  trigger pads). */
export interface SignalInputs {
  /** A source's value now, 0..1 (NaN when there is no reading: the last one holds). */
  read(source: string): number;
  /** Seconds on the show clock. */
  time(): number;
  /** Beats elapsed, fractional (the tempo clock). */
  beats(): number;
  /** A layer control's value. */
  param?(key: string): number;
}

const VISUAL_FIELDS = new Set(['level', 'energy', 'peak', 'bass', 'bassFast', 'mid', 'treble', 'high', 'sub', 'lowMid', 'highMid', 'air',
  'presence', 'kick', 'snare', 'beat', 'beatPhase', 'lfoBeat', 'lfoHalf', 'lfoBar', 'centroid', 'swell', 'surge', 'glide']);

/** The motion part of a source id (`motion:<key>`) read from an AudioMotion. */
export function motionValue(m: AudioMotion | null | undefined, key: string): number {
  if (!m) return NaN;
  switch (key) {
    case 'swell': return m.swell;
    case 'pulse': return m.pulse;
    case 'glide': return m.glide;
    case 'energy': return Math.min(1, Math.max(0, (m.level - 0.5) / 1.5));
    case 'rate': return Math.min(1, Math.max(0, (m.rate - 0.5) / 1.5));
    case 'presence': return m.presence;
    default: return NaN;
  }
}

type DancerReader = (spec: string, signal: string, time: number) => number;
let dancerReader: DancerReader | null = null;
type JointReader = (dancer: string, index: number, time: number) => number;
let jointReader: JointReader | null = null;
/** The Dancer joints' reader (soundNodes.ts installs it). */
export function setDancerJointReader(r: JointReader | null) {
  jointReader = r;
}
/** The Dancer signals' reader (soundNodes.ts installs it, so this module stays free of the dancer library). */
export function setDancerSignalReader(r: DancerReader | null) {
  dancerReader = r;
}

/** The app's live inputs for one layer: its Music motion, its controls. */
export class AppSignalInputs implements SignalInputs {
  motion: AudioMotion | null = null;
  params: Record<string, unknown> | null = null;
  private visual: VisualAudioState | null = null;
  private readers = new Map<string, () => number>();
  private beatCount = 0;
  private lastPhase = 0;
  private clockTime = 0;

  /** Call once per frame before evaluating. */
  frame(time: number, motion: AudioMotion | null, params: Record<string, unknown> | null) {
    this.visual = getVisualAudioSnapshot();
    this.motion = motion;
    this.params = params;
    this.clockTime = time;
    const phase = this.visual.beatPhase;
    if (Number.isFinite(phase)) {
      if (phase + 0.5 < this.lastPhase) this.beatCount++;
      this.lastPhase = phase;
    }
  }
  time() {
    return this.clockTime;
  }
  beats() {
    return this.beatCount + (Number.isFinite(this.lastPhase) ? this.lastPhase : 0);
  }
  param(key: string) {
    const v = Number(this.params?.[key]);
    return Number.isFinite(v) ? v : NaN;
  }
  read(source: string): number {
    return readCommon(source, this, this.visual ?? getVisualAudioSnapshot(), this.motion, this.readers);
  }
}

/** Sources every input set reads the same way. */
export function readCommon(source: string, inputs: SignalInputs, visual: VisualAudioState, motion: AudioMotion | null, readers: Map<string, () => number>): number {
  const colon = source.indexOf(':');
  const prefix = colon < 0 ? source : source.slice(0, colon);
  const name = colon < 0 ? '' : source.slice(colon + 1);
  switch (prefix) {
    case 'visual':
      return VISUAL_FIELDS.has(name) ? Number((visual as unknown as Record<string, number>)[name]) : NaN;
    case 'motion':
      // Without Music motion on the layer, the show's own smooth signals stand in.
      if (motion) return motionValue(motion, name);
      return name === 'pulse' ? visual.surge : name === 'swell' ? visual.swell : name === 'glide' ? visual.glide
        : name === 'energy' ? visual.energy : name === 'rate' ? Math.min(1, Math.max(0, (visual.musicRate - 0.5) / 1.5)) : NaN;
    case 'clock': {
      const beats = inputs.beats();
      if (name === 'beat') return beats - Math.floor(beats);
      if (name === 'bar') return visual.lfoBar;
      const bars = Number(name.replace(/^bars\//, ''));
      if (Number.isFinite(bars) && bars > 0) {
        const span = bars * 4;
        return (beats % span) / span;
      }
      return NaN;
    }
    case 'param':
      return inputs.param?.(name) ?? NaN;
    case 'dancer':
      return dancerReader ? dancerReader(name.slice(0, name.lastIndexOf('/')), name.slice(name.lastIndexOf('/') + 1), inputs.time()) : NaN;
    default: {
      let r = readers.get(source);
      if (!r) {
        r = sourceReader(source);
        readers.set(source, r);
      }
      return r();
    }
  }
}

// ── Evaluation ──────────────────────────────────────────────────────────

const DEFAULT_FEEL: Required<SignalFeel> = { smooth: 0.25, punch: 0.3, threshold: 0.04, beatLock: 0 };

export function feelOf(f: SignalFeel | undefined): Required<SignalFeel> {
  const n = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
  return {
    smooth: n(f?.smooth, 0, 1, DEFAULT_FEEL.smooth),
    punch: n(f?.punch, 0, 1, DEFAULT_FEEL.punch),
    threshold: n(f?.threshold, 0, 0.95, DEFAULT_FEEL.threshold),
    beatLock: n(f?.beatLock, 0, 16, 0),
  };
}

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const finite = (x: number, d = 0) => (Number.isFinite(x) ? x : d);

/** One layer's bus: the slots' state between frames. */
export class SignalRuntime {
  readonly values = new Float32Array(SIGNAL_SLOTS);
  private smooth = new Float32Array(SIGNAL_SLOTS);
  private raw = new Float32Array(SIGNAL_SLOTS);
  private held = new Float32Array(SIGNAL_SLOTS);
  private step = new Float64Array(SIGNAL_SLOTS);
  private counts = new Float64Array(SIGNAL_SLOTS);
  private armed = new Uint8Array(SIGNAL_SLOTS);
  private lastTime = NaN;
  private slots: SignalSlot[] | null = null;

  /** Evaluate every slot for this frame; returns `values`. */
  evaluate(slots: readonly SignalSlot[], inputs: SignalInputs): Float32Array {
    if (slots !== this.slots) {
      // A new system or graph: start from rest.
      this.slots = slots as SignalSlot[];
      this.values.fill(0);
      this.smooth.fill(0);
      this.held.fill(0);
      this.step.fill(-1);
      this.counts.fill(0);
      this.armed.fill(1);
      this.raw.fill(0);
    }
    const t = inputs.time();
    const seek = t < this.lastTime || t - this.lastTime > 0.5;
    const dt = Number.isFinite(this.lastTime) ? Math.min(0.25, Math.max(0, t - this.lastTime)) : 1 / 60;
    this.lastTime = t;
    const v = this.values;
    const arg = (a: SigArg) => (typeof a === 'number' ? a : v[a.s] ?? 0);
    const n = Math.min(slots.length, SIGNAL_SLOTS);
    for (let i = 0; i < n; i++) {
      const s = slots[i];
      switch (s.kind) {
        case 'source': {
          const read = inputs.read(s.source);
          const x = Number.isFinite(read) ? read * (s.gain ?? 1) : this.raw[i];
          this.raw[i] = x;
          // A plain number (a layer control, a raw band): no feel, no range.
          if (s.raw) {
            v[i] = x;
            break;
          }
          const f = feelOf(s.feel);
          // Threshold, then the punch curve.
          let y = f.threshold > 0 ? clamp01((x - f.threshold) / (1 - f.threshold)) : clamp01(x);
          y = Math.pow(y, 1 + 1.5 * f.punch);
          // Beat lock: hold the value and step to the newest one once per division.
          if (f.beatLock > 0) {
            const k = Math.floor(inputs.beats() / f.beatLock);
            if (k !== this.step[i]) {
              this.step[i] = k;
              this.held[i] = y;
            }
            y = this.held[i];
          }
          // Attack and release: the attack shortens as punch rises.
          const attack = 0.004 + 0.22 * f.smooth * (1 - 0.85 * f.punch);
          const release = 0.02 + 1.1 * f.smooth;
          const prev = this.smooth[i];
          const tau = y > prev ? attack : release;
          const k = f.smooth <= 0 ? 1 : 1 - Math.exp(-dt / Math.max(1e-4, tau));
          const out = prev + (y - prev) * k;
          this.smooth[i] = out;
          const [lo, hi] = s.range ?? [0, 1];
          v[i] = lo + (hi - lo) * out;
          break;
        }
        case 'map': {
          const x = clamp01(finite(v[s.of]));
          v[i] = s.range[0] + (s.range[1] - s.range[0]) * x;
          break;
        }
        case 'math': {
          const a = s.args;
          v[i] = finite(math(s.op, a.length > 0 ? arg(a[0]) : 0, a.length > 1 ? arg(a[1]) : 0, a.length > 2 ? arg(a[2]) : 0.5, a.length > 3 ? arg(a[3]) : 0, a.length > 4 ? arg(a[4]) : 1));
          break;
        }
        case 'lfo': {
          const ph = (t * arg(s.rate)) % 1;
          const p = ph < 0 ? ph + 1 : ph;
          const w = s.shape === 'triangle' ? Math.abs(p * 2 - 1) * 2 - 1 : s.shape === 'saw' ? p * 2 - 1 : s.shape === 'square' ? (p < 0.5 ? 1 : -1) : Math.sin(p * Math.PI * 2);
          v[i] = arg(s.offset) + arg(s.depth) * w;
          break;
        }
        case 'beat': {
          const b = inputs.beats();
          v[i] = Math.exp(-(b - Math.floor(b)) * arg(s.decay));
          break;
        }
        case 'step': {
          const x = finite(v[s.trigger]);
          // A hit: rising through 0.5, re-armed once it falls under 0.25.
          if (this.armed[i] && x > 0.5) {
            this.armed[i] = 0;
            this.counts[i]++;
          } else if (!this.armed[i] && x < 0.25) this.armed[i] = 1;
          const steps = Math.max(2, Math.round(s.steps));
          const idx = Math.floor(this.counts[i] / Math.max(1, Math.round(s.every))) % steps;
          const [lo, hi] = s.range ?? [0, 1];
          v[i] = lo + ((hi - lo) * idx) / (steps - 1);
          break;
        }
        case 'time':
          v[i] = t;
          break;
        case 'joint': {
          const x = jointReader ? jointReader(s.dancer, s.index, t) : NaN;
          if (Number.isFinite(x)) {
            // The first valid pose seeds every fiber, including after transport seeks.
            v[i] = s.lag && !seek && !this.armed[i] ? x + (v[i] - x) * Math.exp(-dt / s.lag) : x;
            this.armed[i] = 0;
          }
          break;
        }
      }
    }
    return v;
  }
}

function math(op: MathOp, x: number, y: number, z: number, p: number, q: number): number {
  switch (op) {
    case 'add': return x + y;
    case 'subtract': return x - y;
    case 'multiply': return x * y;
    case 'divide': return x / (Math.abs(y) < 1e-4 ? 1e-4 : y);
    case 'min': return Math.min(x, y);
    case 'max': return Math.max(x, y);
    case 'mix': return x + (y - x) * z;
    case 'sin': return Math.sin(x * y);
    case 'cos': return Math.cos(x * y);
    case 'abs': return Math.abs(x);
    case 'pow': return Math.pow(Math.max(Math.abs(x), 1e-4), Math.min(4, Math.max(-4, y)));
    case 'fract': return x - Math.floor(x);
    case 'smoothstep': {
      const lo = Math.min(y, z), hi = Math.max(y, z) + 1e-4;
      const u = clamp01((x - lo) / (hi - lo));
      return u * u * (3 - 2 * u);
    }
    case 'clamp': return clamp01(x);
    case 'remap': return p + (q - p) * clamp01((x - y) / Math.max(z - y, 1e-5));
  }
}

// ── Bindings ────────────────────────────────────────────────────────────

type Path = Array<string | number>;
const pathCache = new WeakMap<object, Array<{ path: Path; slot: number }>>();

/** Every `{ $sig }` binding inside `root` and where it sits (cached per object). */
export function sigPaths(root: object): Array<{ path: Path; slot: number }> {
  let hit = pathCache.get(root);
  if (hit) return hit;
  hit = [];
  const walk = (v: unknown, path: Path, depth: number) => {
    if (depth > 8 || !v || typeof v !== 'object') return;
    if (isSigRef(v)) {
      hit!.push({ path, slot: v.$sig });
      return;
    }
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, [...path, i], depth + 1));
    else for (const [k, x] of Object.entries(v)) walk(x, [...path, k], depth + 1);
  };
  walk(root, [], 0);
  pathCache.set(root, hit);
  return hit;
}

/** `root` with every binding replaced by its slot's value; objects off the bound paths are shared, not copied. */
export function bindSignals<T extends object>(root: T, values: ArrayLike<number>): T {
  const paths = sigPaths(root);
  if (!paths.length) return root;
  const copies = new Map<object, object>();
  const out = (Array.isArray(root) ? [...root] : { ...root }) as Record<string | number, unknown>;
  copies.set(root, out);
  for (const { path, slot } of paths) {
    let src: Record<string | number, unknown> = root as Record<string | number, unknown>;
    let dst = out;
    for (let i = 0; i < path.length - 1; i++) {
      const next = src[path[i]] as Record<string | number, unknown>;
      let copy = copies.get(next) as Record<string | number, unknown> | undefined;
      if (!copy) {
        copy = (Array.isArray(next) ? [...next] : { ...next }) as Record<string | number, unknown>;
        copies.set(next, copy);
        dst[path[i]] = copy;
      }
      src = next;
      dst = copy;
    }
    const value = Number(values[slot]);
    dst[path[path.length - 1]] = Number.isFinite(value) ? value : 0;
  }
  return out as T;
}

/** The slots a manifest declares, checked (bad entries become constants of 0). */
export function normalizeSlots(raw: unknown): SignalSlot[] {
  if (!Array.isArray(raw)) return [];
  const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const ref = (v: unknown, i: number): SigArg => (v && typeof v === 'object' && typeof (v as { s: unknown }).s === 'number' && (v as { s: number }).s < i ? { s: (v as { s: number }).s | 0 } : num(v));
  const range = (v: unknown): [number, number] | undefined =>
    Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'number' && Number.isFinite(x)) ? [v[0], v[1]] : undefined;
  return raw.slice(0, SIGNAL_SLOTS).map((s: any, i): SignalSlot => {
    if (!s || typeof s !== 'object') return { kind: 'math', op: 'add', args: [0, 0] };
    switch (s.kind) {
      case 'source':
        return typeof s.source === 'string' && s.source.length <= 96
          ? { kind: 'source', source: s.source, ...(s.feel && typeof s.feel === 'object' ? { feel: feelOf(s.feel) } : {}), ...(range(s.range) ? { range: range(s.range) } : {}), ...(typeof s.gain === 'number' ? { gain: num(s.gain, 1) } : {}), ...(s.raw === true ? { raw: true } : {}) }
          : { kind: 'math', op: 'add', args: [0, 0] };
      case 'map':
        return Number.isInteger(s.of) && s.of >= 0 && s.of < i && range(s.range) ? { kind: 'map', of: s.of, range: range(s.range)! } : { kind: 'math', op: 'add', args: [0, 0] };
      case 'math': {
        const ops: MathOp[] = ['add', 'subtract', 'multiply', 'divide', 'min', 'max', 'mix', 'sin', 'cos', 'abs', 'pow', 'fract', 'smoothstep', 'clamp', 'remap'];
        return { kind: 'math', op: ops.includes(s.op) ? s.op : 'add', args: (Array.isArray(s.args) ? s.args : []).slice(0, 5).map((a: unknown) => ref(a, i)) };
      }
      case 'lfo':
        return { kind: 'lfo', shape: ['sine', 'triangle', 'saw', 'square'].includes(s.shape) ? s.shape : 'sine', rate: ref(s.rate, i), depth: ref(s.depth, i), offset: ref(s.offset, i) };
      case 'beat':
        return { kind: 'beat', decay: ref(s.decay, i) };
      case 'step':
        return Number.isInteger(s.trigger) && s.trigger < i
          ? { kind: 'step', trigger: s.trigger, every: Math.max(1, num(s.every, 1)), steps: Math.max(2, num(s.steps, 4)), ...(range(s.range) ? { range: range(s.range) } : {}) }
          : { kind: 'math', op: 'add', args: [0, 0] };
      case 'time':
        return { kind: 'time' };
      case 'joint':
        return typeof s.dancer === 'string' && Number.isInteger(s.index) && s.index >= 0 && s.index < 54
          ? { kind: 'joint', dancer: s.dancer.slice(0, 64), index: s.index, ...(num(s.lag) > 0 ? { lag: Math.min(2, s.lag) } : {}) }
          : { kind: 'math', op: 'add', args: [0, 0] };
      default:
        return { kind: 'math', op: 'add', args: [0, 0] };
    }
  });
}

// ── Rest values ─────────────────────────────────────────────────────────

const rest = new WeakMap<object, Float32Array>();
const silence: SignalInputs = { read: () => 0, time: () => 0, beats: () => 0, param: () => NaN };

/** The slots in silence (no music, time 0): what a system shows with nothing driving it. */
export function restSignals(slots: readonly SignalSlot[]): Float32Array {
  let hit = rest.get(slots);
  if (!hit) {
    hit = new SignalRuntime().evaluate(slots, silence).slice();
    rest.set(slots, hit);
  }
  return hit;
}

// ── Per-layer runtimes ──────────────────────────────────────────────────

const runtimes = new Map<string, { bus: SignalRuntime; inputs: AppSignalInputs; frame: number; at: number }>();

/**
 * A layer's signal values for this frame (evaluated at most once per
 * frame time, however many times the scene is built).
 */
export function layerSignals(key: string, slots: readonly SignalSlot[], time: number, motion: AudioMotion | null, params: Record<string, unknown> | null): Float32Array {
  let r = runtimes.get(key);
  if (!r) {
    if (runtimes.size > 64) runtimes.clear();
    r = { bus: new SignalRuntime(), inputs: new AppSignalInputs(), frame: -1, at: NaN };
    runtimes.set(key, r);
  }
  if (r.at === time) return r.bus.values;
  r.at = time;
  r.inputs.frame(time, motion, params);
  return r.bus.evaluate(slots, r.inputs);
}

/** Forget a layer's bus state (its layer was removed). */
export function dropLayerSignals(key: string) {
  runtimes.delete(key);
}
