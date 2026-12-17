/**
 * The signal bus: any live signal patched to any parameter.
 *
 * A route takes one source (audio, a stem of the show's song, an Audio Lab
 * control output, a sensor, a DataHub feed, a tempo LFO, the pencil) to one
 * target: a parameter as the keyframe / Timeline line registry names it
 * (timeline/lines/paramRegistry.ts): a mapping layer's key (`shader:speed`,
 * `text:fontSize`, `transform:scale`, `vsynth:vsFeedback`, `edge:<id>:stroke.speed`
 * with the route's `layerId`), a Stage FX key (`stage:fx:<id>:<param>`) or an
 * LED key (`led:<controllerId>:brightness`, `ledfx:<effectId>:<prop>`).
 *
 * Each frame every source a patch reads is sampled once, then every route
 * shapes its source on its own way in:
 *   curve     linear, exp, log or step, on the source's 0..1 value
 *   follower  attack and release smoothing (env, add, mul), or a pulse on
 *             each hit that falls away over the release (trig), as the
 *             Audio Lab's control cables do (music/controlSignals.ts)
 *   amount    -1..+1, an attenuverter: negative turns the signal upside down
 * and the routes into one target combine:
 *   env, trig  set the value across the target's range; several add up,
 *              clipped to the range (the stored value is not used)
 *   add        offset from the value (the stored one, or env/trig's) by
 *              amount × signal × range
 *   mul        scale the value above the range's minimum by a factor from
 *              1 (signal 0, or amount 0) down to the signal
 * then the value is clipped to the target's range (whole steps for a stepped
 * parameter, on/off for a switch).
 *
 * The patch is compiled once (when routes or the project change) into flat
 * typed arrays: evaluating a frame allocates nothing. Emitting the values
 * (signalBusRuntime.ts) goes through the paths Auto, LFO and audio
 * modulation already use: live values for layers (audio/liveParams.ts) and
 * the line overrides for Stage FX and LEDs (timeline/lines/lineRuntime.ts).
 */

export const AUDIO_SIGNALS = ['level', 'bass', 'mid', 'high', 'beat', 'energy'] as const;
export type AudioSignal = (typeof AUDIO_SIGNALS)[number];
export const STEM_SIGNALS = ['drums', 'bass', 'vocals', 'other'] as const;
export type StemSignal = (typeof STEM_SIGNALS)[number];
export const PENCIL_SIGNALS = ['x', 'y', 'pressure', 'tilt', 'azimuth', 'velocity', 'down'] as const;
export type PencilSignal = (typeof PENCIL_SIGNALS)[number];

export type SignalSourceId =
  | `audio:${AudioSignal}`
  | `stem:${StemSignal}`
  /** An Audio Lab control output (drums, instruments, LFO, envelope, scan synth, build). */
  | `cv:${string}`
  /** A body / hand signal: Kinect (`sensor:kinect.<id>`), the camera (`sensor:cam.<id>`) or a linked iPad (`sensor:ipad.<id>`). */
  | `sensor:${string}`
  /** A DataHub signal, `data:<feed>.<field>` (datahub/store.ts). */
  | `data:${string}`
  /** A tempo LFO, `lfo:<sine|saw|square|tri>/<beats per cycle>`. */
  | `lfo:${string}`
  /** The iPad pencil over Desktop Link. */
  | `pencil:${PencilSignal}`
  /** Stem onsets (audio/stemOnsetRuntime.ts): kick, snare and hat hits, bass and vocal levels. */
  | `onset:${string}`;

export type SignalPrefix = 'audio' | 'onset' | 'stem' | 'cv' | 'sensor' | 'data' | 'lfo' | 'pencil';
export const SIGNAL_PREFIXES: readonly SignalPrefix[] = ['audio', 'onset', 'stem', 'cv', 'sensor', 'data', 'lfo', 'pencil'];

export type SignalRouteMode = 'env' | 'trig' | 'add' | 'mul';
export type SignalCurve = 'linear' | 'exp' | 'log' | 'step';
export const SIGNAL_ROUTE_MODES: readonly SignalRouteMode[] = ['env', 'trig', 'add', 'mul'];
export const SIGNAL_CURVES: readonly SignalCurve[] = ['linear', 'exp', 'log', 'step'];

export interface SignalRoute {
  id: string;
  source: SignalSourceId;
  /** A registry key: a layer key (with `layerId`), `stage:fx:…`, `led:…` or `ledfx:…`. */
  targetPath: string;
  mode: SignalRouteMode;
  /** -1..+1 attenuverter. */
  amount: number;
  attackMs: number;
  releaseMs: number;
  curve: SignalCurve;
  /** The mapping layer a layer key drives. Not used by stage and LED keys. */
  layerId?: string;
  /** False: kept in the patch, not evaluated. Default true. */
  enabled?: boolean;
}

export const SIGNAL_ROUTE_DEFAULTS = {
  mode: 'env' as SignalRouteMode,
  amount: 1,
  attackMs: 5,
  releaseMs: 120,
  curve: 'linear' as SignalCurve,
};

/** Most routes a project keeps. */
export const MAX_SIGNAL_ROUTES = 256;
/** How far a source must jump in one frame to count as a hit (trig), as the control cables. */
export const HIT_RISE = 0.12;

// ── Targets ─────────────────────────────────────────────────────────────

export type SignalTargetScope = 'layer' | 'stage' | 'led';

/** Which part of the registry a target key belongs to. */
export function targetScopeOf(key: string): SignalTargetScope {
  if (key.startsWith('stage:')) return 'stage';
  if (key.startsWith('led:') || key.startsWith('ledfx:')) return 'led';
  return 'layer';
}

/** What the bus needs to know about a target: its range, stored value and kind. */
export interface SignalTargetInfo {
  min: number;
  max: number;
  /** The stored value, the one add and mul move from. */
  base: number;
  step: number;
  kind: 'continuous' | 'stepped' | 'bool' | 'colour';
  /** A layer target's shader source id when resolved (liveParams keys shader values by it). */
  sourceId?: string;
}

export type SignalTargetResolver = (scope: SignalTargetScope, layerId: string, key: string) => SignalTargetInfo | null;

// ── Sources ─────────────────────────────────────────────────────────────

/** Reads one source's current value, 0..1 (NaN: no reading, the last one holds). Must not allocate. */
export type SignalReader = () => number;

export interface SignalProvider {
  prefix: SignalPrefix;
  label: string;
  /** A reader for one source (the part after `<prefix>:`), or null if it is not one of this provider's. */
  reader(name: string): SignalReader | null;
  /** The sources it offers now (for menus). */
  list?(): Array<{ id: SignalSourceId; label: string }>;
  /** Called while a patch reads this provider; returns the release (a sensor polls only while wanted). */
  retain?(): () => void;
}

const providers = new Map<SignalPrefix, SignalProvider>();
const providerListeners = new Set<() => void>();

/** Register a provider. Returns its unregister. A later one with the same prefix replaces it. */
export function registerSignalProvider(provider: SignalProvider): () => void {
  providers.set(provider.prefix, provider);
  for (const listener of providerListeners) listener();
  return () => {
    if (providers.get(provider.prefix) !== provider) return;
    providers.delete(provider.prefix);
    for (const listener of providerListeners) listener();
  };
}

export function signalProvider(prefix: SignalPrefix): SignalProvider | undefined {
  return providers.get(prefix);
}

export function signalProviders(): SignalProvider[] {
  return SIGNAL_PREFIXES.map((p) => providers.get(p)).filter((p): p is SignalProvider => !!p);
}

/** Called when providers come or go (a patch recompiles its readers). */
export function onSignalProvidersChange(listener: () => void): () => void {
  providerListeners.add(listener);
  return () => providerListeners.delete(listener);
}

export function splitSourceId(id: string): { prefix: SignalPrefix; name: string } | null {
  const at = id.indexOf(':');
  if (at <= 0) return null;
  const prefix = id.slice(0, at) as SignalPrefix;
  if (!SIGNAL_PREFIXES.includes(prefix)) return null;
  const name = id.slice(at + 1);
  return name ? { prefix, name } : null;
}

const ZERO: SignalReader = () => 0;

/** The reader for a source: its provider's, or one that reads 0 (a source not here yet). */
export function sourceReader(id: string): SignalReader {
  const parts = splitSourceId(id);
  if (!parts) return ZERO;
  return providers.get(parts.prefix)?.reader(parts.name) ?? ZERO;
}

// ── Routes in a project ─────────────────────────────────────────────────

const num = (v: unknown, lo: number, hi: number, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : fallback;

/**
 * Routes as a project saved them, made safe: entries without an id, a
 * source or a target are dropped (and repeated ids), every other field
 * falls back to its default and is clipped to its range. A source this
 * build does not know is kept (it reads 0), so a newer project's routes
 * survive a round trip through an older build.
 */
export function normalizeSignalRoutes(raw: unknown): SignalRoute[] {
  if (!Array.isArray(raw)) return [];
  const out: SignalRoute[] = [];
  const seen = new Set<string>();
  for (const r of raw) {
    if (out.length >= MAX_SIGNAL_ROUTES) break;
    if (!r || typeof r !== 'object') continue;
    const x = r as Record<string, unknown>;
    const id = typeof x.id === 'string' ? x.id.trim() : '';
    const source = typeof x.source === 'string' ? x.source.trim() : '';
    const targetPath = typeof x.targetPath === 'string' ? x.targetPath.trim() : '';
    if (!id || seen.has(id) || !/^[a-z]+:./.test(source) || !targetPath) continue;
    seen.add(id);
    const route: SignalRoute = {
      id,
      source: source as SignalSourceId,
      targetPath,
      mode: SIGNAL_ROUTE_MODES.includes(x.mode as SignalRouteMode) ? (x.mode as SignalRouteMode) : SIGNAL_ROUTE_DEFAULTS.mode,
      amount: num(x.amount, -1, 1, SIGNAL_ROUTE_DEFAULTS.amount),
      attackMs: num(x.attackMs, 0, 10000, SIGNAL_ROUTE_DEFAULTS.attackMs),
      releaseMs: num(x.releaseMs, 0, 20000, SIGNAL_ROUTE_DEFAULTS.releaseMs),
      curve: SIGNAL_CURVES.includes(x.curve as SignalCurve) ? (x.curve as SignalCurve) : SIGNAL_ROUTE_DEFAULTS.curve,
    };
    if (typeof x.layerId === 'string' && x.layerId) route.layerId = x.layerId;
    if (x.enabled === false) route.enabled = false;
    out.push(route);
  }
  return out;
}

let routeSerial = 0;
export function newSignalRouteId(): string {
  routeSerial = (routeSerial + 1) % 1e6;
  return `sr-${Date.now().toString(36)}-${routeSerial.toString(36)}`;
}

/** A route with defaults filled in. */
export function makeSignalRoute(fields: Pick<SignalRoute, 'source' | 'targetPath'> & Partial<SignalRoute>): SignalRoute {
  return normalizeSignalRoutes([{ ...SIGNAL_ROUTE_DEFAULTS, id: newSignalRouteId(), ...fields }])[0]!;
}

// ── The compiled patch ──────────────────────────────────────────────────

const MODE_CODE: Record<SignalRouteMode, number> = { env: 0, trig: 1, add: 2, mul: 3 };
const CURVE_CODE: Record<SignalCurve, number> = { linear: 0, exp: 1, log: 2, step: 3 };
const KIND_CODE = { continuous: 0, stepped: 1, bool: 2, colour: 3 } as const;

export interface CompiledSignalTarget {
  scope: SignalTargetScope;
  layerId: string;
  key: string;
  sourceId: string | undefined;
}

/**
 * A patch as flat arrays. Sources and targets are shared by the routes that
 * use them: each source is read once a frame, each target written once.
 */
export interface CompiledSignalBus {
  routeIds: string[];
  routeCount: number;
  routeSource: Int32Array;
  routeTarget: Int32Array;
  routeMode: Uint8Array;
  routeCurve: Uint8Array;
  routeAmount: Float32Array;
  /** Seconds. */
  routeAttack: Float32Array;
  routeRelease: Float32Array;
  /** Each route's follower, and its source's value last frame (trig). */
  follow: Float32Array;
  last: Float32Array;

  sourceIds: string[];
  sourceCount: number;
  readers: SignalReader[];
  sourceValues: Float32Array;

  targets: CompiledSignalTarget[];
  targetCount: number;
  targetLive: Uint8Array;
  targetKind: Uint8Array;
  targetMin: Float32Array;
  targetMax: Float32Array;
  targetStep: Float32Array;
  targetBase: Float32Array;
  absSum: Float32Array;
  hasAbs: Uint8Array;
  addSum: Float32Array;
  mulProd: Float32Array;
  /** This frame's values, by target. */
  out: Float32Array;
}

function targetKey(scope: SignalTargetScope, layerId: string, key: string): string {
  return scope === 'layer' ? `layer\u0000${layerId}\u0000${key}` : `${scope}\u0000${key}`;
}

/**
 * Compile `routes` (off ones left out). Followers start at rest; `carryFrom`
 * keeps those of routes that are still there, so editing one route does not
 * reset the others.
 */
export function compileSignalBus(
  routes: readonly SignalRoute[],
  resolve: SignalTargetResolver,
  readerFor: (id: string) => SignalReader = sourceReader,
  carryFrom?: CompiledSignalBus | null,
): CompiledSignalBus {
  const active = routes.filter((r) => r.enabled !== false);
  const sourceIndex = new Map<string, number>();
  const targetIndex = new Map<string, number>();
  const sourceIds: string[] = [];
  const targets: CompiledSignalTarget[] = [];
  const n = active.length;
  const routeSource = new Int32Array(n);
  const routeTarget = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const r = active[i]!;
    let s = sourceIndex.get(r.source);
    if (s === undefined) {
      s = sourceIds.length;
      sourceIndex.set(r.source, s);
      sourceIds.push(r.source);
    }
    routeSource[i] = s;
    const scope = targetScopeOf(r.targetPath);
    const layerId = scope === 'layer' ? r.layerId ?? '' : '';
    const k = targetKey(scope, layerId, r.targetPath);
    let t = targetIndex.get(k);
    if (t === undefined) {
      t = targets.length;
      targetIndex.set(k, t);
      targets.push({ scope, layerId, key: r.targetPath, sourceId: undefined });
    }
    routeTarget[i] = t;
  }
  const m = targets.length;
  const bus: CompiledSignalBus = {
    routeIds: active.map((r) => r.id),
    routeCount: n,
    routeSource,
    routeTarget,
    routeMode: Uint8Array.from(active, (r) => MODE_CODE[r.mode] ?? 0),
    routeCurve: Uint8Array.from(active, (r) => CURVE_CODE[r.curve] ?? 0),
    routeAmount: Float32Array.from(active, (r) => Math.max(-1, Math.min(1, r.amount))),
    routeAttack: Float32Array.from(active, (r) => Math.max(0, r.attackMs) / 1000),
    routeRelease: Float32Array.from(active, (r) => Math.max(0, r.releaseMs) / 1000),
    follow: new Float32Array(n),
    last: new Float32Array(n),
    sourceIds,
    sourceCount: sourceIds.length,
    readers: sourceIds.map((id) => readerFor(id)),
    sourceValues: new Float32Array(sourceIds.length),
    targets,
    targetCount: m,
    targetLive: new Uint8Array(m),
    targetKind: new Uint8Array(m),
    targetMin: new Float32Array(m),
    targetMax: new Float32Array(m),
    targetStep: new Float32Array(m),
    targetBase: new Float32Array(m),
    absSum: new Float32Array(m),
    hasAbs: new Uint8Array(m),
    addSum: new Float32Array(m),
    mulProd: new Float32Array(m),
    out: new Float32Array(m),
  };
  if (carryFrom) {
    const at = new Map(carryFrom.routeIds.map((id, i) => [id, i]));
    for (let i = 0; i < n; i++) {
      const j = at.get(bus.routeIds[i]!);
      if (j === undefined) continue;
      bus.follow[i] = carryFrom.follow[j]!;
      bus.last[i] = carryFrom.last[j]!;
    }
    const sourceAt = new Map(carryFrom.sourceIds.map((id, i) => [id, i]));
    for (let s = 0; s < bus.sourceCount; s++) {
      const j = sourceAt.get(sourceIds[s]!);
      if (j !== undefined) bus.sourceValues[s] = carryFrom.sourceValues[j]!;
    }
  }
  refreshSignalTargets(bus, resolve);
  return bus;
}

/** Read every target's range and stored value again (the project changed). */
export function refreshSignalTargets(bus: CompiledSignalBus, resolve: SignalTargetResolver): void {
  for (let t = 0; t < bus.targetCount; t++) {
    const target = bus.targets[t]!;
    const info = target.scope === 'layer' && !target.layerId ? null : resolve(target.scope, target.layerId, target.key);
    // A colour packs three channels in one number: adding to it is not a colour.
    if (!info || info.kind === 'colour' || !(info.max >= info.min)) {
      bus.targetLive[t] = 0;
      target.sourceId = undefined;
      continue;
    }
    bus.targetLive[t] = 1;
    bus.targetKind[t] = KIND_CODE[info.kind] ?? 0;
    bus.targetMin[t] = info.min;
    bus.targetMax[t] = info.max;
    bus.targetStep[t] = info.step > 0 ? info.step : 1;
    bus.targetBase[t] = Number.isFinite(info.base) ? info.base : info.min;
    target.sourceId = info.sourceId;
  }
}

/** Re-read the sources' readers (a provider came or went). */
export function relinkSignalSources(bus: CompiledSignalBus, readerFor: (id: string) => SignalReader = sourceReader): void {
  for (let s = 0; s < bus.sourceCount; s++) bus.readers[s] = readerFor(bus.sourceIds[s]!);
}

const EXP_K = 3;
const EXP_NORM = 1 / (Math.exp(EXP_K) - 1);

function shape(curve: number, x: number): number {
  switch (curve) {
    case 1: return (Math.exp(EXP_K * x) - 1) * EXP_NORM;
    case 2: return Math.log1p(x * (Math.exp(EXP_K) - 1)) / EXP_K;
    case 3: return x >= 0.5 ? 1 : 0;
    default: return x;
  }
}

/** Follow `target` from `value` over `dt` seconds with time constant `tau`. */
function follow(value: number, target: number, tau: number, dt: number): number {
  if (tau <= 0) return target;
  return value + (target - value) * (1 - Math.exp(-dt / tau));
}

/** One frame: read the sources, step the routes, work out every target's value (into `out`). Allocates nothing. */
export function evaluateSignalBus(bus: CompiledSignalBus, dt: number): void {
  const sv = bus.sourceValues;
  for (let s = 0; s < bus.sourceCount; s++) {
    const v = bus.readers[s]!();
    // NaN (no reading now): the last one holds.
    if (v === v) sv[s] = v < 0 ? 0 : v > 1 ? 1 : v;
  }
  const abs = bus.absSum;
  const has = bus.hasAbs;
  const add = bus.addSum;
  const mul = bus.mulProd;
  abs.fill(0);
  has.fill(0);
  add.fill(0);
  mul.fill(1);
  const step = dt > 0 ? dt : 0;
  for (let r = 0; r < bus.routeCount; r++) {
    const x = shape(bus.routeCurve[r]!, sv[bus.routeSource[r]!]!);
    const mode = bus.routeMode[r]!;
    let f = bus.follow[r]!;
    if (mode === 1) {
      // A hit sets the pulse full; between hits it only falls.
      if (x - bus.last[r]! > HIT_RISE) f = 1;
      else f = follow(f, 0, bus.routeRelease[r]!, step);
      bus.last[r] = x;
    } else {
      f = follow(f, x, x > f ? bus.routeAttack[r]! : bus.routeRelease[r]!, step);
    }
    bus.follow[r] = f;
    const t = bus.routeTarget[r]!;
    const a = bus.routeAmount[r]!;
    if (mode <= 1) {
      abs[t] += a >= 0 ? a * f : -a * (1 - f);
      has[t] = 1;
    } else if (mode === 2) {
      add[t] += a * f;
    } else {
      mul[t] *= a >= 0 ? 1 - a * (1 - f) : 1 + a * f;
    }
  }
  const out = bus.out;
  for (let t = 0; t < bus.targetCount; t++) {
    if (!bus.targetLive[t]) continue;
    const lo = bus.targetMin[t]!;
    const hi = bus.targetMax[t]!;
    const span = hi - lo;
    const s = abs[t]!;
    let v = has[t] ? lo + (s < 0 ? 0 : s > 1 ? 1 : s) * span : bus.targetBase[t]!;
    v += add[t]! * span;
    v = lo + (v - lo) * mul[t]!;
    if (v < lo) v = lo;
    else if (v > hi) v = hi;
    const kind = bus.targetKind[t]!;
    if (kind === 1) {
      const q = bus.targetStep[t]!;
      v = lo + Math.round((v - lo) / q) * q;
      if (v > hi) v = hi;
    } else if (kind === 2) {
      v = v - lo >= span * 0.5 ? hi : lo;
    }
    out[t] = v;
  }
}
