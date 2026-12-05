import { describe, expect, it } from 'vitest';
import {
  applyLooperParam,
  commandForPress,
  looperCan,
  looperReversed,
  looperState,
  looperStateLevel,
  mergeLooperPart,
  pairFor,
  pairedLooper,
  parseLooper,
  sanitizePairs,
  type LiveLooper,
} from './abletonLooper';
import { sanitizeSignals } from './abletonScore';

const params = (state = 0, reverse = 0) => [
  ['Device On', 1, 0, 1, ['Off', 'On']],
  ['State', state, 0, 3, ['Stop', 'Record', 'Play', 'Overdub']],
  ['Speed', 0, -36, 36],
  ['Reverse', reverse, 0, 1, ['Off', 'On']],
];
const raw = (p: string, tn: string, live12 = true, state = 0) => ({ p, n: 'Looper', tn, tc: 0xff0000, live12, params: params(state) });

function loopers(): LiveLooper[] {
  return mergeLooperPart([], { o: 0, count: 4, items: [raw('t0/d0/c1/d0', 'Drums'), raw('t1/d0', 'Bass', false, 2), raw('t1/d2', 'Bass'), raw('r0/d0', 'A-Return')] });
}

describe('Live Loopers as the script reports them', () => {
  it('parses a Looper and refuses a malformed path', () => {
    const l = parseLooper(raw('t1/d0', 'Bass'))!;
    expect(l).toMatchObject({ path: 't1/d0', trackName: 'Bass', live12: true });
    expect(l.params[1]).toEqual({ name: 'State', value: 0, min: 0, max: 3, items: ['Stop', 'Record', 'Play', 'Overdub'] });
    expect(l.params[2]).toEqual({ name: 'Speed', value: 0, min: -36, max: 36 });
    expect(parseLooper({ ...raw('x1/d0', 'Bass') })).toBeNull();
    expect(parseLooper({ ...raw('t1', 'Bass') })).toBeNull();
    expect(parseLooper(null)).toBeNull();
  });

  it('a list in parts: the first part starts it fresh, later parts fill in', () => {
    const first = mergeLooperPart(loopers(), { o: 0, count: 3, items: [raw('t0/d0', 'A'), raw('t1/d0', 'B')] });
    expect(first.map((l) => l.path)).toEqual(['t0/d0', 't1/d0']);
    const all = mergeLooperPart(first, { o: 2, count: 3, items: [raw('t2/d0', 'C')] });
    expect(all.map((l) => l.path)).toEqual(['t0/d0', 't1/d0', 't2/d0']);
    expect(mergeLooperPart(all, { o: 0, count: 0, items: [] })).toEqual([]);
  });

  it('state and reverse follow parameter changes; unknown paths and params change nothing', () => {
    let list = loopers();
    expect(looperState(list[0])).toBe('stop');
    expect(looperState(list[1])).toBe('play');
    list = applyLooperParam(list, 't0/d0/c1/d0', 1, 1);
    expect(looperState(list[0])).toBe('record');
    list = applyLooperParam(list, 't0/d0/c1/d0', 3, 1);
    expect(looperReversed(list[0])).toBe(true);
    expect(applyLooperParam(list, 't9/d0', 1, 2)).toBe(list);
    expect(applyLooperParam(list, 't1/d0', 42, 2)).toBe(list);
  });

  it('an older Live only does the State commands and reverse', () => {
    const [live12, live11] = loopers();
    expect(looperCan(live12, 'clear')).toBe(true);
    expect(looperCan(live11, 'clear')).toBe(false);
    expect(looperCan(live11, 'overdub')).toBe(true);
    expect(looperCan(live11, 'reverse')).toBe(true);
  });

  it('a press reads like a looper pedal: record, play, overdub, play; stopped with a loop plays', () => {
    const at = (state: number) => parseLooper(raw('t1/d0', 'Bass', true, state))!;
    expect(commandForPress(at(0), 'press', false)).toBe('record');
    expect(commandForPress(at(0), 'press', true)).toBe('play');
    expect(commandForPress(at(1), 'press')).toBe('play');
    expect(commandForPress(at(2), 'press')).toBe('overdub');
    expect(commandForPress(at(3), 'press')).toBe('play');
    expect(commandForPress(at(2), 'stop')).toBe('stop');
    expect(commandForPress(at(2), 'clear')).toBe('clear');
  });

  it('state as a signal level', () => {
    expect([looperStateLevel('stop'), looperStateLevel('play'), looperStateLevel('overdub'), looperStateLevel('record'), looperStateLevel(null)]).toEqual([0, 0.5, 0.75, 1, 0]);
  });
});

describe('pairing a Ghost Arcade looper track with a Live Looper', () => {
  it('keeps the track name and which Looper on it, and finds it again after the tracks move', () => {
    const pair = pairFor(loopers(), 2, 't1/d2', 'both')!;
    expect(pair).toEqual({ track: 2, kind: 't', liveTrack: 'Bass', ordinal: 1, mode: 'both' });
    // "Bass" moved from track 1 to track 4, a track was added before it.
    const moved = mergeLooperPart([], { o: 0, count: 3, items: [raw('t0/d0/c1/d0', 'Drums'), raw('t4/d1', 'Bass'), raw('t4/d3', 'Bass')] });
    expect(pairedLooper(moved, pair)?.path).toBe('t4/d3');
    // The Looper was deleted: gone, not some other Looper.
    const gone = mergeLooperPart([], { o: 0, count: 2, items: [raw('t0/d0/c1/d0', 'Drums'), raw('t4/d1', 'Bass')] });
    expect(pairedLooper(gone, pair)).toBeNull();
  });

  it('a return track pair does not match a normal track of the same name', () => {
    const pair = pairFor(loopers(), 0, 'r0/d0')!;
    expect(pair.kind).toBe('r');
    const list = mergeLooperPart([], { o: 0, count: 1, items: [raw('t3/d0', 'A-Return')] });
    expect(pairedLooper(list, pair)).toBeNull();
    expect(pairFor(loopers(), 0, 't9/d9')).toBeNull();
  });

  it('saved pairs are cleaned: one per track, known kinds, sane numbers', () => {
    expect(sanitizePairs([
      { track: 0, kind: 't', liveTrack: 'Bass', ordinal: 0, mode: 'both' },
      { track: 0, kind: 't', liveTrack: 'Other', ordinal: 0 },
      { track: 1, kind: 'x', liveTrack: 'Bass', ordinal: 0 },
      { track: 2, kind: 'm', liveTrack: 'Master', ordinal: -1 },
      { track: 3, kind: 'r', liveTrack: 'A', ordinal: 1, mode: 'weird' },
      'junk',
    ])).toEqual([
      { track: 0, kind: 't', liveTrack: 'Bass', ordinal: 0, mode: 'both' },
      { track: 3, kind: 'r', liveTrack: 'A', ordinal: 1, mode: 'live' },
    ]);
    expect(sanitizePairs(undefined)).toEqual([]);
  });

  it('a looper signal survives saving', () => {
    const saved = sanitizeSignals([
      { id: 'a', source: { kind: 'looper', track: 1, trackName: 'Bass', loopKind: 't' }, target: { path: 'vj:macro:1:value', label: 'M1', min: 0, max: 1 } },
      { id: 'b', source: { kind: 'looper', track: 0, trackName: 'Bass', loopKind: 'q' }, target: { path: 'x', min: 0, max: 1 } },
    ]);
    expect(saved).toHaveLength(1);
    expect(saved[0].source).toEqual({ kind: 'looper', track: 1, trackName: 'Bass', loopKind: 't' });
  });
});
