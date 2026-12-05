/**
 * Ableton Live's Looper devices, through the Ghost Arcade control script
 * (script protocol 8).
 *
 *  - `scan_loopers` reports every Looper in the set: on tracks, return
 *    tracks and the master, inside racks too. Each is named by a path
 *    ("t1/d0", "t0/d0/c1/d0", "r0/d0", "m/d2") and carries its parameters.
 *  - Every change to a reported Looper's parameters comes back as `lp`, so
 *    its State (stop, record, play, overdub) is always current here.
 *  - `looper_cmd` presses one of its buttons; `set_param` moves a parameter.
 *
 * Pairing: a Ghost Arcade looper track can be paired with one Live Looper.
 * A pair is kept by the Live track's name and which Looper on that track it
 * is, not by path, so it survives tracks moving in the set. The pairs are
 * saved with the project (in the bridge's section).
 *
 * This file is pure: the bridge (abletonBridge.ts) owns the connection and
 * the store, and calls these.
 */

export const LIVE_LOOPER_PROTOCOL = 8;

export type LooperState = 'stop' | 'record' | 'play' | 'overdub';

/** Live's Looper State parameter, by value. */
export const LOOPER_STATES: LooperState[] = ['stop', 'record', 'play', 'overdub'];

/** Buttons the script can press. half/double are the loop length (Live's ×2 and ÷2); Live 12 only, as are clear, undo and the speed ones. */
export const LOOPER_COMMANDS = [
  'record', 'play', 'overdub', 'stop', 'reverse',
  'clear', 'undo', 'half', 'double', 'half_speed', 'double_speed',
] as const;
export type LooperCommand = (typeof LOOPER_COMMANDS)[number];

/** Commands an older Live (before 12) can still do, through the State and Reverse parameters. */
export const LIVE11_LOOPER_COMMANDS: readonly LooperCommand[] = ['record', 'play', 'overdub', 'stop', 'reverse'];

export interface LiveLooperParam {
  name: string;
  value: number;
  min: number;
  max: number;
  /** A stepped parameter's value names. */
  items?: string[];
}

export interface LiveLooper {
  path: string;
  /** The device's name in Live (the user may rename it). */
  name: string;
  /** The track it is on, and that track's colour. */
  trackName: string;
  trackColor: number;
  /** Live 12's Looper, which presses its own buttons (clear, undo, length...). */
  live12: boolean;
  params: LiveLooperParam[];
}

/** Which looper on which Live track a Ghost Arcade looper track is paired with. */
export interface LooperPair {
  /** The Ghost Arcade looper track (0-based). */
  track: number;
  /** Where the Live Looper is: a track ('t'), a return track ('r') or the master ('m'). */
  kind: 't' | 'r' | 'm';
  /** That Live track's name. */
  liveTrack: string;
  /** Which Looper on that track (0 = the first, rack chains included, in Live's order). */
  ordinal: number;
  /** What a press on the Ghost Arcade track does: Live's Looper only, or both loopers on the same bar. */
  mode: 'live' | 'both';
}

const num = (v: unknown, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** One Looper as the script reports it; null when malformed. */
export function parseLooper(raw: unknown): LiveLooper | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.p !== 'string' || !/^(t\d+|r\d+|m)(\/[dc]\d+)+$/.test(r.p)) return null;
  const params: LiveLooperParam[] = (Array.isArray(r.params) ? r.params : []).flatMap((p) => {
    if (!Array.isArray(p) || typeof p[0] !== 'string') return [];
    const param: LiveLooperParam = { name: p[0], value: num(p[1]), min: num(p[2]), max: num(p[3], 1) };
    if (Array.isArray(p[4])) param.items = p[4].map(String);
    return [param];
  });
  return {
    path: r.p,
    name: typeof r.n === 'string' ? r.n : 'Looper',
    trackName: typeof r.tn === 'string' ? r.tn : '',
    trackColor: num(r.tc),
    live12: r.live12 === true,
    params,
  };
}

/**
 * Put a `loopers` part into the list being received. The first part
 * (offset 0) starts a fresh list of `count`; later parts fill in.
 */
export function mergeLooperPart(current: LiveLooper[], message: { o?: unknown; count?: unknown; items?: unknown }): LiveLooper[] {
  const offset = Number.isInteger(message.o) ? Number(message.o) : 0;
  const items = (Array.isArray(message.items) ? message.items : []).map(parseLooper);
  const count = Number.isInteger(message.count) ? Math.max(0, Number(message.count)) : offset + items.length;
  const base = offset === 0 ? [] : current.slice(0, count);
  const next: (LiveLooper | null)[] = Array.from({ length: count }, (_, i) => base[i] ?? null);
  items.forEach((item, i) => {
    if (offset + i < count) next[offset + i] = item;
  });
  return next.filter((x): x is LiveLooper => x !== null);
}

/** A parameter change (`lp`): the Looper at `path` with parameter `k` set to `v`. Unchanged when it is not there. */
export function applyLooperParam(loopers: LiveLooper[], path: string, k: number, v: number): LiveLooper[] {
  const index = loopers.findIndex((l) => l.path === path);
  if (index < 0 || !Number.isInteger(k) || !loopers[index].params[k] || !Number.isFinite(v)) return loopers;
  const looper = loopers[index];
  const params = looper.params.slice();
  params[k] = { ...params[k], value: v };
  const next = loopers.slice();
  next[index] = { ...looper, params };
  return next;
}

export function looperParam(looper: LiveLooper, name: string): LiveLooperParam | null {
  const wanted = name.toLowerCase();
  return looper.params.find((p) => p.name.toLowerCase() === wanted) ?? null;
}

/** What the Looper is doing, from its State parameter. */
export function looperState(looper: LiveLooper): LooperState | null {
  const state = looperParam(looper, 'State');
  if (!state) return null;
  return LOOPER_STATES[Math.round(state.value)] ?? null;
}

export function looperReversed(looper: LiveLooper): boolean {
  const p = looperParam(looper, 'Reverse');
  return !!p && p.value > p.min;
}

/** Can this Looper do `command` (an older Live only does the State ones and reverse)? */
export function looperCan(looper: LiveLooper, command: LooperCommand): boolean {
  return looper.live12 || LIVE11_LOOPER_COMMANDS.includes(command);
}

/** The kind of Live track a path is on. */
export function pathKind(path: string): LooperPair['kind'] {
  return path[0] === 'r' ? 'r' : path[0] === 'm' ? 'm' : 't';
}

/** A pair for this Looper, by its track's name and its place among that track's Loopers. */
export function pairFor(loopers: LiveLooper[], track: number, path: string, mode: LooperPair['mode'] = 'live'): LooperPair | null {
  const looper = loopers.find((l) => l.path === path);
  if (!looper) return null;
  const kind = pathKind(path);
  const head = path.split('/')[0];
  const ordinal = loopers.filter((l) => l.path.split('/')[0] === head).indexOf(looper);
  return { track, kind, liveTrack: looper.trackName, ordinal, mode };
}

/** The Looper a pair means in the set as it is now, or null when it is gone. */
export function pairedLooper(loopers: LiveLooper[], pair: LooperPair): LiveLooper | null {
  // The Loopers on each Live track of the pair's kind and name, in order.
  const byTrack = new Map<string, LiveLooper[]>();
  for (const l of loopers) {
    if (pathKind(l.path) !== pair.kind || l.trackName !== pair.liveTrack) continue;
    const head = l.path.split('/')[0];
    byTrack.set(head, [...(byTrack.get(head) ?? []), l]);
  }
  // Two tracks of the same name: the first that has that many Loopers.
  for (const list of byTrack.values()) {
    if (list[pair.ordinal]) return list[pair.ordinal];
  }
  return null;
}

export function sanitizePairs(raw: unknown): LooperPair[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<number>();
  return raw.flatMap((p) => {
    if (!p || typeof p !== 'object') return [];
    const r = p as Record<string, unknown>;
    const track = Number(r.track);
    const ordinal = Number(r.ordinal);
    if (!Number.isInteger(track) || track < 0 || track > 63 || seen.has(track)) return [];
    if (r.kind !== 't' && r.kind !== 'r' && r.kind !== 'm') return [];
    if (typeof r.liveTrack !== 'string' || !Number.isInteger(ordinal) || ordinal < 0) return [];
    seen.add(track);
    return [{ track, kind: r.kind, liveTrack: r.liveTrack.slice(0, 200), ordinal, mode: r.mode === 'both' ? 'both' : 'live' } as LooperPair];
  });
}

/**
 * The Live Looper command for a press on a Ghost Arcade looper track, the
 * way a looper pedal reads one button: an empty or stopped Looper records
 * (stopped with a loop: plays), recording goes to play, playing to overdub,
 * overdubbing back to play. Explicit actions map straight across.
 */
export function commandForPress(looper: LiveLooper, action: 'press' | 'stop' | 'clear' | 'undo' | 'play' | 'record' | 'overdub', hasLoop = true): LooperCommand {
  if (action !== 'press') return action;
  switch (looperState(looper)) {
    case 'record': return 'play';
    case 'play': return 'overdub';
    case 'overdub': return 'play';
    default: return hasLoop ? 'play' : 'record';
  }
}

/** A Looper's State turned into a 0..1 value for the bridge's signals and visuals: stop 0, play 0.5, overdub 0.75, record 1. */
export function looperStateLevel(state: LooperState | null): number {
  return state === 'record' ? 1 : state === 'overdub' ? 0.75 : state === 'play' ? 0.5 : 0;
}
