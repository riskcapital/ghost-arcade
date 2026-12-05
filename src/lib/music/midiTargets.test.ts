import { afterEach, describe, expect, it, vi } from 'vitest';
import { MidiTargetRouter, normalizeTarget, type MidiSendPort } from './midiNoteOut';

function port(name: string) {
  const sent: number[][] = [];
  const p: MidiSendPort & { sent: number[][] } = { name, sent, send: (data) => void sent.push(Array.from(data)) };
  return p;
}

function setup() {
  const ports = { Synth: port('Synth'), 'IAC Driver Bus 1': port('IAC Driver Bus 1') };
  const router = new MidiTargetRouter((name) => ports[(name || 'Synth') as keyof typeof ports] ?? null);
  return { ports, router };
}

afterEach(() => vi.useRealTimers());

describe('external MIDI targets', () => {
  it('normalises a saved target: channel 1-16, 7-bit program and bank or none, transpose ±48', () => {
    expect(normalizeTarget({ output: 'Synth', channel: 22, program: 130, bankMsb: '', bankLsb: 3.4, transpose: -60 }))
      .toEqual({ output: 'Synth', channel: 16, program: 127, bankMsb: null, bankLsb: 3, transpose: -48 });
    expect(normalizeTarget(null)).toEqual({ output: '', channel: 1, program: null, bankMsb: null, bankLsb: null, transpose: 0 });
  });

  it('sends bank and program once per output and channel, then the note, transposed', () => {
    const { ports, router } = setup();
    const target = normalizeTarget({ output: 'Synth', channel: 3, program: 5, bankMsb: 1, bankLsb: 2, transpose: 12 });
    expect(router.noteOn('loop:0:a', target, 60, 1)).toBe(true);
    expect(router.noteOn('loop:0:b', target, 64, 0.5)).toBe(true);
    expect(ports.Synth.sent).toEqual([[0xb2, 0, 1], [0xb2, 32, 2], [0xc2, 5], [0x92, 72, 127], [0x92, 76, 64]]);
    // A new program is sent when it changes.
    router.noteOn('loop:0:c', { ...target, program: 6 }, 60, 1);
    expect(ports.Synth.sent.slice(5)).toEqual([[0xb2, 0, 1], [0xb2, 32, 2], [0xc2, 6], [0x92, 72, 127]]);
  });

  it('a note-off goes where its note-on went, even after the target changed', () => {
    const { ports, router } = setup();
    const target = normalizeTarget({ output: 'Synth', channel: 1, transpose: -12 });
    router.noteOn('pad:1', target, 60, 1);
    target.output = 'IAC Driver Bus 1';
    target.transpose = 0;
    router.noteOff('pad:1');
    expect(ports.Synth.sent).toEqual([[0x90, 48, 127], [0x80, 48, 0]]);
    expect(ports['IAC Driver Bus 1'].sent).toEqual([]);
    // A second off is nothing.
    router.noteOff('pad:1');
    expect(ports.Synth.sent).toHaveLength(2);
  });

  it('retriggering a key lets the old note go first; out-of-range and missing ports send nothing', () => {
    const { ports, router } = setup();
    const target = normalizeTarget({ output: 'Synth', transpose: 48 });
    router.noteOn('k', target, 60, 1);
    router.noteOn('k', target, 62, 1);
    expect(ports.Synth.sent).toEqual([[0x90, 108, 127], [0x80, 108, 0], [0x90, 110, 127]]);
    expect(router.noteOn('x', target, 100, 1)).toBe(false);
    expect(router.noteOn('y', normalizeTarget({ output: 'Gone' }), 60, 1)).toBe(false);
    expect(router.heldKeys).toEqual(['k']);
  });

  it('two outputs at once; releaseWhere lets one loop go, releaseAll everything with all-notes-off', () => {
    const { ports, router } = setup();
    const synth = normalizeTarget({ output: 'Synth', channel: 2 });
    const iac = normalizeTarget({ output: 'IAC Driver Bus 1', channel: 10 });
    router.noteOn('loop:0:60', synth, 60, 1);
    router.noteOn('loop:1:36', iac, 36, 1);
    router.noteOn('loop:1:38', iac, 38, 1);
    router.releaseWhere('loop:1:');
    expect(router.heldKeys).toEqual(['loop:0:60']);
    expect(ports['IAC Driver Bus 1'].sent).toEqual([[0x99, 36, 127], [0x99, 38, 127], [0x89, 36, 0], [0x89, 38, 0]]);
    router.releaseAll();
    expect(ports.Synth.sent).toEqual([[0x91, 60, 127], [0x81, 60, 0], [0xb1, 123, 0]]);
    expect(router.heldKeys).toEqual([]);
  });

  it('controllers, bend and self-ending hits', () => {
    vi.useFakeTimers();
    const { ports, router } = setup();
    const target = normalizeTarget({ output: 'Synth', channel: 16 });
    router.cc(target, 64, 1);
    router.cc(target, 7, 100, true);
    router.bend(target, 0);
    router.hit(target, 36, 0.5, 50);
    expect(ports.Synth.sent).toEqual([[0xbf, 64, 127], [0xbf, 7, 100], [0xef, 0, 64], [0x9f, 36, 64]]);
    vi.advanceTimersByTime(50);
    expect(ports.Synth.sent.at(-1)).toEqual([0x8f, 36, 0]);
    expect(router.heldKeys).toEqual([]);
  });
});
