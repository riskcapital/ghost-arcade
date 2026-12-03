import { describe, expect, it, vi } from 'vitest';
import { MidiNoteRouter, DEFAULT_NOTE_OUT, normalizeNoteOut, pickOutput, samePortName, type MidiNoteOutSettings } from './midiNoteOut';
import { noteOff, noteOn } from './noteEvents';

function port(name = 'Ghost Arcade') {
  const sent: number[][] = [];
  return { name, sent, send: (d: number[] | Uint8Array) => { sent.push([...d]); } };
}
const on = (cfg: Partial<MidiNoteOutSettings> = {}): MidiNoteOutSettings => ({ ...DEFAULT_NOTE_OUT, enabled: true, ...cfg });

describe('MIDI out from the Audio Lab keyboard', () => {
  it('sends note on and off on the chosen channel, with velocity', () => {
    const r = new MidiNoteRouter();
    const p = port();
    r.configure(on({ channel: 3 }), p);
    expect(r.route(noteOn('synth', 60, 1, 'keyboard', 0))).toBe(false);
    expect(r.route(noteOff('synth', 60, 'keyboard', 1))).toBe(false);
    expect(p.sent).toEqual([[0x92, 60, 127], [0x82, 60, 0]]);
    expect(r.notesOn).toBe(0);
  });

  it('keeps Audio Lab sound when asked, and when off sends nothing', () => {
    const r = new MidiNoteRouter();
    const p = port();
    r.configure(on({ soundToo: true }), p);
    expect(r.route(noteOn('keys', 64, 0.5, 'screen', 0))).toBe(true);
    expect(p.sent[0]).toEqual([0x90, 64, 64]);
    r.configure({ ...DEFAULT_NOTE_OUT }, p);
    p.sent.length = 0;
    expect(r.route(noteOn('keys', 65, 0.5, 'screen', 0))).toBe(true);
    expect(p.sent).toEqual([]);
  });

  it('leaves loops, takes and the sequencer in Audio Lab', () => {
    const r = new MidiNoteRouter();
    const p = port();
    r.configure(on(), p);
    expect(r.route(noteOn('synth', 60, 1, 'sequencer', 0))).toBe(true);
    expect(r.route(noteOn('synth', 61, 1, 'replay', 0))).toBe(true);
    expect(r.route({ ...noteOn('synth', 62, 1, 'midi', 0), loopTrack: 2 })).toBe(true);
    expect(p.sent).toEqual([]);
  });

  it('a note-off follows its note-on when the settings change in between', () => {
    const r = new MidiNoteRouter();
    const p = port();
    r.configure(on(), p);
    r.route(noteOn('synth', 60, 1, 'keyboard', 0));
    // Sound turned on mid-note: the note stays silent here, and still lets go at the output.
    r.configure(on({ soundToo: true }), p);
    expect(r.route(noteOff('synth', 60, 'keyboard', 1))).toBe(false);
    expect(p.sent.at(-1)).toEqual([0x80, 60, 0]);
    // Sending turned on mid-note: the note started here ends here, and nothing goes out.
    r.configure({ ...DEFAULT_NOTE_OUT }, p);
    r.route(noteOn('synth', 62, 1, 'keyboard', 2));
    r.configure(on(), p);
    p.sent.length = 0;
    expect(r.route(noteOff('synth', 62, 'keyboard', 3))).toBe(true);
    expect(p.sent).toEqual([]);
  });

  it('lets every note go when the output or channel changes, or on stop', () => {
    const r = new MidiNoteRouter();
    const a = port('A');
    const b = port('B');
    r.configure(on(), a);
    r.route(noteOn('synth', 60, 1, 'keyboard', 0));
    r.route(noteOn('synth', 64, 1, 'midi', 0));
    r.configure(on(), b);
    expect(a.sent.slice(2)).toEqual([[0x80, 60, 0], [0x80, 64, 0], [0xb0, 123, 0], [0xe0, 0, 64]]);
    expect(r.notesOn).toBe(0);
    // The note-off arriving later goes nowhere new.
    r.route(noteOff('synth', 60, 'keyboard', 1));
    expect(b.sent).toEqual([]);
    r.route(noteOn('synth', 67, 1, 'keyboard', 2));
    r.configure(on({ channel: 2 }), b);
    expect(b.sent.at(-2)).toEqual([0xb0, 123, 0]);
    r.route(noteOn('synth', 67, 1, 'keyboard', 3));
    r.releaseAll();
    expect(b.sent.slice(-3)).toEqual([[0x81, 67, 0], [0xb1, 123, 0], [0xe1, 0, 64]]);
  });

  it('a drum hit gets its own note-off', () => {
    vi.useFakeTimers();
    try {
      const r = new MidiNoteRouter();
      const p = port();
      r.configure(on({ channel: 10 }), p);
      expect(r.route(noteOn('drums', 36, 1, 'screen', 0))).toBe(false);
      expect(p.sent).toEqual([[0x99, 36, 127]]);
      vi.advanceTimersByTime(150);
      expect(p.sent.at(-1)).toEqual([0x89, 36, 0]);
      expect(r.route(noteOff('drums', 36, 'screen', 1))).toBe(true);
      expect(p.sent.length).toBe(2);
      expect(r.notesOn).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('passes on wheel, pressure and bend', () => {
    const r = new MidiNoteRouter();
    const p = port();
    r.configure(on({ channel: 16 }), p);
    r.expression({ kind: 'expr', channel: 0, wheel: 1, pressure: 0, bend: 0 });
    expect(p.sent).toEqual([[0xbf, 1, 127], [0xdf, 0], [0xef, 0, 64]]);
  });

  it('a failing port never throws into the music', () => {
    const r = new MidiNoteRouter();
    r.configure(on(), { name: 'x', send: () => { throw new Error('gone'); } });
    expect(() => r.route(noteOn('synth', 60, 1, 'keyboard', 0))).not.toThrow();
  });

  it('picks the Ghost Arcade port by default and matches port names loosely', () => {
    const ports = [{ name: 'IAC Driver Bus 1' }, { name: 'Ghost Arcade', virtual: true }];
    expect(pickOutput(ports, '')?.name).toBe('Ghost Arcade');
    expect(pickOutput(ports, 'IAC Driver Bus 1')?.name).toBe('IAC Driver Bus 1');
    expect(pickOutput(ports, 'Gone')).toBeNull();
    expect(pickOutput([{ name: 'IAC Driver Bus 1' }], '')?.name).toBe('IAC Driver Bus 1');
    expect(samePortName('IAC Driver (Bus 1)', 'IAC Driver Bus 1')).toBe(true);
    expect(samePortName('', 'x')).toBe(false);
    expect(normalizeNoteOut({ channel: 40, enabled: 'yes' })).toEqual({ ...DEFAULT_NOTE_OUT, channel: 16 });
  });
});
