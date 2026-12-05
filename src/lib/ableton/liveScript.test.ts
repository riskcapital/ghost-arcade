/**
 * The Live script and the Timeline's launch requests, run in Python against
 * a fake Live (tests/ableton/liveScriptHarness.py). Checks the new fields
 * (`q`, `pos`) work, that requests without them work as before, and that a
 * script from before them ignores them and still launches.
 */
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(__dirname, '../../..');
const harness = path.join(root, 'tests/ableton/liveScriptHarness.py');
const script = path.join(root, 'ableton/GhostArcade/GhostArcade.py');

function python(): string | null {
  for (const bin of ['python3', 'python']) {
    try {
      execFileSync(bin, ['--version'], { stdio: 'ignore' });
      return bin;
    } catch { /* next */ }
  }
  return null;
}
const py = python();

interface RunResult { protocol: number; calls: unknown[][]; cues: [string, number][]; replies: Record<string, unknown>[]; song_time: number }

function run(scriptPath: string, requests: unknown[], live10 = false, opts: { stopped?: boolean; cues?: [string, number][]; live11?: boolean } = {}): RunResult {
  const args = [harness, scriptPath, JSON.stringify(requests), ...(live10 ? ['--live10'] : []), ...(opts.stopped ? ['--stopped'] : []), ...(opts.live11 ? ['--live11'] : []), ...(opts.cues ? ['--cues', JSON.stringify(opts.cues)] : [])];
  const out = execFileSync(py!, args, { encoding: 'utf8' });
  return JSON.parse(out);
}

/** The script as shipped before the Timeline's fields (protocol 4), when git has it. */
function oldScript(ref = 'v2.1.11'): string | null {
  try {
    const text = execFileSync('git', ['show', `${ref}:ableton/GhostArcade/GhostArcade.py`], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ga-live-')), 'GhostArcade.py');
    fs.writeFileSync(file, text);
    return file;
  } catch {
    return null;
  }
}

const requests = [
  { t: 'fire_clip', i: 0, s: 1 },
  { t: 'fire_clip', i: 1, s: 2, q: 7, pos: 3.5 },
  { t: '_tick' },
  { t: 'stop_track', i: 1, q: 0 },
  { t: 'stop_track', i: 0 },
  { t: 'stop_all', q: 0 },
  { t: 'stop_all' },
  { t: 'a_request_from_the_future', x: 1 },
];

describe.skipIf(!py)('the Live script and Timeline launches', () => {
  it('protocol 5: a launch quantise per fire, a jump to the block position once playing, unquantised stops', () => {
    const { protocol, calls } = run(script, requests);
    expect(protocol).toBe(8);
    expect(calls).toEqual([
      ['fire', 0, 1, [], {}, 4],
      ['fire', 1, 2, [], { launch_quantization: 7 }, 4],
      // The jump runs with the set's quantise off, then it is put back.
      ['set_quantize', 0],
      ['jump', 1, 2, 3.5, 0],
      ['set_quantize', 4],
      ['stop_track', 1, [false], 4],
      ['stop_track', 0, [], 4],
      ['stop_all', [false], 4],
      ['stop_all', [], 4],
    ]);
  });

  it('a Live without per-launch arguments: the set quantise is switched for the one launch and put back', () => {
    const { calls } = run(script, [{ t: 'fire_clip', i: 1, s: 2, q: 7 }, { t: 'stop_track', i: 1, q: 0 }], true);
    expect(calls).toEqual([
      ['set_quantize', 7],
      ['fire', 1, 2, [], {}, 7],
      ['set_quantize', 4],
      ['set_quantize', 0],
      ['stop_track', 1, [], 0],
      ['set_quantize', 4],
    ]);
  });

  it('a script from before the Timeline (protocol 4) ignores the new fields and still launches and stops', () => {
    const old = oldScript();
    if (!old) return;
    const { protocol, calls } = run(old, requests);
    expect(protocol).toBe(4);
    expect(calls).toEqual([
      ['fire', 0, 1, [], {}, 4],
      ['fire', 1, 2, [], {}, 4],
      ['stop_track', 1, [], 4],
      ['stop_track', 0, [], 4],
      ['stop_all', [], 4],
      ['stop_all', [], 4],
    ]);
  });

  it('protocol 6: locators by name, moved or added, nothing deleted, the playhead put back', () => {
    const r = run(script, [
      { t: 'jump', time: 12 },
      { t: 'set_locators', id: 3, items: [{ name: 'Intro', beat: 0 }, { name: 'Drop', beat: 32 }, { name: 'Build', beat: 16 }, { name: 'Mine', beat: 8 }] },
    ], false, { stopped: true, cues: [['Drop', 64], ['Mine', 8]] });
    expect(r.protocol).toBe(8);
    expect(r.cues).toEqual([['Intro', 0], ['Mine', 8], ['Build', 16], ['Drop', 32]]);
    expect(r.replies).toEqual([{ t: 'locators_done', id: 3, added: 2, moved: 1, kept: 1, errors: [] }]);
    expect(r.song_time).toBe(12);
  });

  it('protocol 6: a locator on the beat of another one renames it rather than toggling it away', () => {
    const r = run(script, [{ t: 'set_locators', id: 1, items: [{ name: 'Drop', beat: 16 }] }], false, { stopped: true, cues: [['16', 16]] });
    expect(r.cues).toEqual([['Drop', 16]]);
    expect(r.replies[0]).toMatchObject({ added: 1, errors: [] });
  });

  it('protocol 6: while Live plays, locators are left alone and the app is told why', () => {
    const r = run(script, [{ t: 'set_locators', id: 2, items: [{ name: 'Drop', beat: 16 }] }], false, { cues: [['Intro', 0]] });
    expect(r.cues).toEqual([['Intro', 0]]);
    expect(r.replies).toEqual([{ t: 'locators_done', id: 2, added: 0, moved: 0, kept: 0, errors: ['playing'] }]);
  });

  it('protocol 6: a scene fires with its own launch quantise, then the set\'s is put back; without q as before', () => {
    const { calls } = run(script, [{ t: 'fire_scene', s: 1, q: 7 }, { t: 'fire_scene', s: 2 }, { t: 'fire_scene', s: 9, q: 7 }]);
    expect(calls).toEqual([
      ['set_quantize', 7],
      ['fire_scene', 1, [], 7],
      ['set_quantize', 4],
      ['fire_scene', 2, [], 4],
    ]);
  });

  for (const [ref, protocol] of [['v2.1.11', 4], ['507e62b0', 5]] as const) {
    it(`an older script (protocol ${protocol}) ignores locators and the scene quantise: scenes still fire on the set's`, () => {
      const old = oldScript(ref);
      if (!old) return;
      const r = run(old, [
        { t: 'set_locators', id: 1, items: [{ name: 'Drop', beat: 16 }] },
        { t: 'fire_scene', s: 1, q: 7 },
        { t: 'fire_clip', i: 0, s: 1 },
      ], false, { stopped: true, cues: [['Intro', 0]] });
      expect(r.protocol).toBe(protocol);
      expect(r.cues).toEqual([['Intro', 0]]);
      expect(r.replies).toEqual([]);
      expect(r.calls).toEqual([
        ['fire_scene', 1, [], 4],
        ['fire', 0, 1, [], {}, 4],
      ]);
    });
  }

  it('protocol 7: a MIDI track made ready for the Audio Lab keyboard, the one before disarmed, audio tracks left alone', () => {
    const r = run(script, [
      { t: 'play_track', i: 2, input: 'IAC Driver Bus 1' },
      { t: 'play_track', i: 0, input: 'Ghost Arcade', prev: 2, prev_armed: true },
      { t: 'play_track', i: 2, input: 'Ghost Arcade', prev: 2, prev_armed: false },
    ]);
    expect(r.protocol).toBe(8);
    const calls = r.calls.filter((c) => ['arm', 'monitor', 'input', 'select', 'error'].includes(String(c[0])));
    expect(calls).toEqual([
      ['input', 2, 'IAC Driver (Bus 1)'], ['arm', 2, true], ['monitor', 2, 1], ['select', 2],
      // An audio track is refused; the previous track is disarmed first all the same.
      ['arm', 2, false],
      ['input', 2, 'Ghost Arcade'], ['arm', 2, true], ['select', 2],
    ]);
    const done = r.replies.filter((m) => m.t === 'play_track_done');
    expect(done).toEqual([
      { t: 'play_track_done', i: 2, armed: true, input: 'IAC Driver (Bus 1)', error: null },
      { t: 'play_track_done', i: 0, armed: false, input: null, error: 'not a MIDI track' },
      { t: 'play_track_done', i: 2, armed: true, input: 'Ghost Arcade', error: null },
    ]);
  });

  it('an older script ignores play_track (the app asks for an update instead)', () => {
    const old = oldScript();
    if (!old) return;
    const r = run(old, [{ t: 'play_track', i: 2, input: 'Ghost Arcade' }]);
    expect(r.calls.filter((c) => c[0] === 'arm' || c[0] === 'error')).toEqual([]);
  });

  it('protocol 8: scan_loopers finds the Loopers on tracks, in racks and on returns, with their parameters', () => {
    const r = run(script, [{ t: 'scan_loopers' }]);
    expect(r.protocol).toBe(8);
    const loopers = r.replies.filter((m) => m.t === 'loopers');
    expect(loopers).toHaveLength(1);
    expect(loopers[0]).toMatchObject({ o: 0, count: 3 });
    const items = loopers[0].items as { p: string; tn: string; live12: boolean; params: unknown[][] }[];
    expect(items.map((x) => [x.p, x.tn, x.live12])).toEqual([
      ['t0/d0/c1/d0', 'Track 0', true],
      ['t1/d0', 'Track 1', true],
      ['r0/d0', 'A-Return', true],
    ]);
    expect(items[1].params[1]).toEqual(['State', 0, 0, 3, ['Stop', 'Record', 'Play', 'Overdub']]);
    expect(items[1].params[2]).toEqual(['Speed', 0, -36, 36]);
  });

  it('protocol 8: looper_cmd presses the Live 12 Looper\'s own buttons, by path, in racks too', () => {
    const r = run(script, [
      { t: 'scan_loopers' },
      { t: 'looper_cmd', p: 't1/d0', cmd: 'record' },
      { t: 'looper_cmd', p: 't0/d0/c1/d0', cmd: 'double' },
      { t: 'looper_cmd', p: 'r0/d0', cmd: 'clear' },
      { t: 'looper_cmd', p: 't2/d0', cmd: 'play' },
      { t: 'looper_cmd', p: 't1/d0', cmd: 'explode' },
    ]);
    expect(r.calls.filter((c) => c[0] === 'looper')).toEqual([
      ['looper', 'track1', 'record'], ['looper', 'rack', 'double_length'], ['looper', 'return', 'clear'],
    ]);
    expect(r.replies.filter((m) => m.t === 'looper_done')).toEqual([
      { t: 'looper_done', p: 't1/d0', cmd: 'record', ok: true, via: 'device', error: null },
      { t: 'looper_done', p: 't0/d0/c1/d0', cmd: 'double', ok: true, via: 'device', error: null },
      { t: 'looper_done', p: 'r0/d0', cmd: 'clear', ok: true, via: 'device', error: null },
      { t: 'looper_done', p: 't2/d0', cmd: 'play', ok: false, via: null, error: 'no Looper there' },
      { t: 'looper_done', p: 't1/d0', cmd: 'explode', ok: false, via: null, error: 'unknown command' },
    ]);
  });

  it('protocol 8: before Live 12 a Looper is driven by its State and Reverse parameters, and changes come back', () => {
    const r = run(script, [
      { t: 'scan_loopers' },
      { t: 'looper_cmd', p: 't1/d0', cmd: 'overdub' },
      { t: 'looper_cmd', p: 't1/d0', cmd: 'reverse' },
      { t: 'looper_cmd', p: 't1/d0', cmd: 'clear' },
    ], false, { live11: true });
    expect(r.calls.filter((c) => c[0] === 'param')).toEqual([
      ['param', 'track1', 'State', 3],
      ['param', 'track1', 'Reverse', 1],
    ]);
    expect(r.replies.filter((m) => m.t === 'looper_done').map((m) => [m.cmd, m.ok, m.via, m.error])).toEqual([
      ['overdub', true, 'state', null], ['reverse', true, 'param', null], ['clear', false, null, 'needs Live 12'],
    ]);
    // Every change to a scanned Looper's parameters is reported (raw values).
    expect(r.replies.filter((m) => m.t === 'lp')).toEqual([
      { t: 'lp', p: 't1/d0', k: 1, v: 3 },
      { t: 'lp', p: 't1/d0', k: 3, v: 1 },
    ]);
    expect((r.replies.find((m) => m.t === 'loopers')!.items as { live12: boolean }[])[0].live12).toBe(false);
  });

  it('protocol 8: set_param moves a parameter by path or by track and device, normalised or raw, clamped and stepped', () => {
    const r = run(script, [
      { t: 'set_param', p: 't1/d0', k: 4, v: 0.25 },
      { t: 'set_param', p: 't1/d0', name: 'speed', raw: 12 },
      { t: 'set_param', i: 1, j: 0, k: 2, raw: 99 },
      { t: 'set_param', p: 't0/d0', k: 0, v: 0.5 },
      { t: 'set_param', p: 't0/d0', k: 7, v: 0.5 },
      { t: 'set_param', p: 'r0/d0', k: 1, raw: 1.6 },
    ]);
    expect(r.calls.filter((c) => c[0] === 'param')).toEqual([
      ['param', 'track1', 'Feedback', 0.25],
      ['param', 'track1', 'Speed', 12],
      ['param', 'track1', 'Speed', 36],
      ['param', 'rack', 'Macro 1', 63.5],
      ['param', 'return', 'State', 2],
    ]);
    expect(r.replies.filter((m) => m.t === 'error')).toEqual([{ t: 'error', what: 'set_param', detail: 'no such parameter' }]);
  });

  it('an older script ignores the Looper requests', () => {
    const old = oldScript();
    if (!old) return;
    const r = run(old, [{ t: 'scan_loopers' }, { t: 'looper_cmd', p: 't1/d0', cmd: 'record' }, { t: 'set_param', p: 't1/d0', k: 4, v: 0.5 }]);
    expect(r.replies).toEqual([]);
    expect(r.calls.filter((c) => c[0] === 'looper' || c[0] === 'param' || c[0] === 'error')).toEqual([]);
  });
});
