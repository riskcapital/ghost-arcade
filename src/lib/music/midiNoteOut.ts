/**
 * Audio Lab's keyboard into Ableton Live (or any MIDI instrument).
 *
 * The notes you play (letter keys, the keys on screen, a MIDI keyboard) go
 * out as MIDI to the chosen output on the chosen channel: the app's own
 * "Ghost Arcade" virtual port when the native MIDI backend made one, or any
 * output such as the IAC Driver. A Live MIDI track listening to that port
 * plays them on its instrument. Audio Lab's own sound for those notes can be
 * kept or left out; the note visuals follow either way.
 *
 * Whether a note goes out (and whether it sounds here) is decided at its
 * note-on and kept until its note-off, so changing a setting while a key is
 * held never leaves a note stuck on either side.
 *
 * Beyond the keyboard: `midiTargets` sends notes, controllers and program
 * changes to any number of outputs at once, each an `ExternalMidiTarget`
 * (an output by name, a channel, an optional bank and program, a
 * transpose), so a loop, a step sequence or a pad can play a hardware synth,
 * a plug-in in Live or anything else on its own port and channel.
 * `sendMidiNote` and `sendMidiCC` are the one-shot forms, for mapping a
 * Ghost Arcade button or pedal to anything in Live that MIDI-learns (Live's
 * Looper included, without the control script).
 */

import { get, writable } from 'svelte/store';
import { PLAYABLE_INSTRUMENTS, type NoteEvent } from './noteEvents';
import type { MidiNoteMessage } from './midiNotes';

export interface MidiNoteOutSettings {
  /** Send the keyboard's notes out. */
  enabled: boolean;
  /** Output port name ('' = the first "Ghost Arcade" port, else the first output). Names survive replugging; ids may not. */
  output: string;
  /** MIDI channel 1-16. */
  channel: number;
  /** Keep Audio Lab's own sound for the notes sent out. */
  soundToo: boolean;
  /** The Live MIDI track to play (by name: tracks move), '' for none. */
  liveTrack: string;
}

export interface MidiOutPort {
  id: string;
  name: string;
  virtual?: boolean;
}

/** What the router needs of a port: Web MIDI's `send` and the name. */
export interface MidiSendPort {
  name?: string | null;
  send(data: number[] | Uint8Array, timestamp?: number): void;
}

export const DEFAULT_NOTE_OUT: MidiNoteOutSettings = { enabled: false, output: '', channel: 1, soundToo: false, liveTrack: '' };

/** The app's own virtual port (electron/native-midi.cjs VIRTUAL_PORT_NAME). */
export const VIRTUAL_PORT_NAME = 'Ghost Arcade';

const PREF_KEY = 'ghostarcade-music-midi-out';

/** Notes from these sources are the keyboard being played; loops and takes stay in Audio Lab. */
const LIVE_SOURCES = new Set<NoteEvent['source']>(['keyboard', 'screen', 'midi']);

export function normalizeNoteOut(raw: unknown): MidiNoteOutSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<MidiNoteOutSettings>;
  const channel = Math.round(Number(r.channel));
  return {
    enabled: r.enabled === true,
    output: typeof r.output === 'string' ? r.output : '',
    channel: Number.isFinite(channel) ? Math.max(1, Math.min(16, channel)) : 1,
    soundToo: r.soundToo === true,
    liveTrack: typeof r.liveTrack === 'string' ? r.liveTrack : '',
  };
}

function loadSettings(): MidiNoteOutSettings {
  try {
    return normalizeNoteOut(JSON.parse(localStorage.getItem(PREF_KEY) || 'null'));
  } catch {
    return { ...DEFAULT_NOTE_OUT };
  }
}

/** The port a setting means: by name, else "Ghost Arcade", else the first one. */
export function pickOutput<T extends { name?: string | null; virtual?: boolean }>(ports: T[], wanted: string): T | null {
  if (wanted) return ports.find((p) => p.name === wanted) ?? null;
  return ports.find((p) => p.virtual || p.name === VIRTUAL_PORT_NAME) ?? ports[0] ?? null;
}

/** Same port name, ignoring case, spaces and punctuation ("IAC Driver (Bus 1)" = "IAC Driver Bus 1"). */
export function samePortName(a: string | null | undefined, b: string | null | undefined): boolean {
  const n = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const x = n(a);
  const y = n(b);
  return !!x && !!y && (x === y || x.includes(y) || y.includes(x));
}

const clamp7 = (v: number) => Math.max(0, Math.min(127, Math.round(v)));

/** Drum hits have no note-off in Audio Lab: the output gets one this long after the hit (ms). */
export const DRUM_GATE_MS = 100;

/**
 * The routing, apart from any device: decides per note, keeps count of what
 * went out, and lets everything go on demand.
 */
export class MidiNoteRouter {
  private settings: MidiNoteOutSettings = { ...DEFAULT_NOTE_OUT };
  private port: MidiSendPort | null = null;
  /** Notes on at the output, "channelByte:note" → count. */
  private sent = new Map<string, number>();
  /** Live notes whose note-on was left out of Audio Lab's sound ("instrument:note" → count). */
  private silenced = new Map<string, number>();
  /** Live notes sent out ("instrument:note" → "channelByte:note" per press). */
  private routed = new Map<string, string[]>();

  configure(settings: MidiNoteOutSettings, port: MidiSendPort | null): void {
    const before = this.settings;
    const portChanged = port !== this.port;
    if (portChanged || before.channel !== settings.channel || (before.enabled && !settings.enabled)) this.releaseAll();
    this.settings = { ...settings };
    this.port = port;
  }

  /** The output in use (null when off or none found). */
  get output(): MidiSendPort | null {
    return this.settings.enabled ? this.port : null;
  }

  /** Is this event the keyboard being played (and so one to send)? */
  private takes(event: NoteEvent): boolean {
    return LIVE_SOURCES.has(event.source) && event.loopTrack === undefined && PLAYABLE_INSTRUMENTS.includes(event.instrument);
  }

  /**
   * Route one note. Returns whether Audio Lab should still sound it.
   * A note-off follows what its note-on did.
   */
  route(event: NoteEvent): boolean {
    const key = `${event.instrument}:${event.note}`;
    if (event.type === 'on') {
      if (!this.output || !this.takes(event)) return true;
      const status = 0x90 | ((this.settings.channel - 1) & 0x0f);
      const out = `${status}:${event.note}`;
      this.write([status, clamp7(event.note), Math.max(1, clamp7(event.velocity * 127))]);
      if (event.instrument === 'drums') {
        // A hit: its off follows by itself (Audio Lab sends none for drums).
        const port = this.port;
        setTimeout(() => {
          try { port?.send([0x80 | (status & 0x0f), clamp7(event.note), 0]); } catch { /* port gone */ }
        }, DRUM_GATE_MS);
        return this.settings.soundToo;
      }
      this.sent.set(out, (this.sent.get(out) ?? 0) + 1);
      this.routed.set(key, [...(this.routed.get(key) ?? []), out]);
      if (this.settings.soundToo) return true;
      this.silenced.set(key, (this.silenced.get(key) ?? 0) + 1);
      return false;
    }
    if (event.instrument === 'drums') return true;
    const outs = this.routed.get(key);
    if (outs?.length) {
      const out = outs.shift()!;
      if (!outs.length) this.routed.delete(key);
      this.noteOff(out);
    }
    const quiet = this.silenced.get(key) ?? 0;
    if (quiet > 0) {
      if (quiet === 1) this.silenced.delete(key);
      else this.silenced.set(key, quiet - 1);
      return false;
    }
    return true;
  }

  /** Mod wheel, channel pressure and pitch bend from a MIDI keyboard, passed on while sending. */
  expression(message: Extract<MidiNoteMessage, { kind: 'expr' }>): void {
    if (!this.output) return;
    const ch = (this.settings.channel - 1) & 0x0f;
    if (message.wheel !== undefined) this.write([0xb0 | ch, 1, clamp7(message.wheel * 127)]);
    if (message.pressure !== undefined) this.write([0xd0 | ch, clamp7(message.pressure * 127)]);
    if (message.bend !== undefined) {
      const v = Math.max(0, Math.min(16383, Math.round((message.bend + 1) * 8192)));
      this.write([0xe0 | ch, v & 0x7f, (v >> 7) & 0x7f]);
    }
  }

  /** Let every note sent go (note-offs, then all-notes-off on the channel), and forget what was silenced here. */
  releaseAll(): void {
    const channels = new Set<number>();
    for (const [out, count] of this.sent) {
      for (let i = 0; i < count; i++) this.noteOff(out, false);
      channels.add(Number(out.split(':')[0]) & 0x0f);
    }
    for (const ch of channels) {
      this.write([0xb0 | ch, 123, 0]);
      this.write([0xe0 | ch, 0, 64]);
    }
    this.sent.clear();
    this.routed.clear();
    this.silenced.clear();
  }

  /** Notes on at the output now (for tests and the UI). */
  get notesOn(): number {
    let n = 0;
    for (const c of this.sent.values()) n += c;
    return n;
  }

  private noteOff(out: string, count = true): void {
    const [status, note] = out.split(':').map(Number);
    this.write([0x80 | (status & 0x0f), note, 0]);
    if (!count) return;
    const left = (this.sent.get(out) ?? 1) - 1;
    if (left > 0) this.sent.set(out, left);
    else this.sent.delete(out);
  }

  private write(data: number[]): void {
    try {
      this.port?.send(data);
    } catch (err) {
      console.warn('[Music] MIDI out failed:', err);
    }
  }
}

// ── Any output, any channel ─────────────────────────────────────────────

/** Where a voice beyond the keyboard plays: an output, a channel, and what to set up there. */
export interface ExternalMidiTarget {
  /** Output port name ('' = the first "Ghost Arcade" port, else the first output). */
  output: string;
  /** MIDI channel 1-16. */
  channel: number;
  /** Program change 0-127 sent before the first note on this output and channel, or null for none. */
  program: number | null;
  /** Bank select (CC 0 and CC 32) sent before the program, or null for none. */
  bankMsb: number | null;
  bankLsb: number | null;
  /** Semitones added to every note (-48..48). */
  transpose: number;
}

export const DEFAULT_TARGET: ExternalMidiTarget = { output: '', channel: 1, program: null, bankMsb: null, bankLsb: null, transpose: 0 };

const optional7 = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(0, Math.min(127, n)) : null;
};

export function normalizeTarget(raw: unknown): ExternalMidiTarget {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof ExternalMidiTarget, unknown>>;
  const channel = Math.round(Number(r.channel));
  const transpose = Math.round(Number(r.transpose));
  return {
    output: typeof r.output === 'string' ? r.output : '',
    channel: Number.isFinite(channel) ? Math.max(1, Math.min(16, channel)) : 1,
    program: optional7(r.program),
    bankMsb: optional7(r.bankMsb),
    bankLsb: optional7(r.bankLsb),
    transpose: Number.isFinite(transpose) ? Math.max(-48, Math.min(48, transpose)) : 0,
  };
}

/** The status nibble's channel for a target. */
const channelOf = (target: ExternalMidiTarget) => (target.channel - 1) & 0x0f;

/**
 * Notes, controllers and program changes to any number of outputs. A note
 * is held under a key the caller chooses (a loop voice, a pad), so its
 * note-off goes where its note-on went, with the same transpose, even when
 * the target changed in between. Ports are looked up by name on each send,
 * so replugging a device keeps working.
 */
export class MidiTargetRouter {
  /** Held notes: key → where the note-on went. */
  private held = new Map<string, { port: MidiSendPort; status: number; note: number }>();
  /** The bank and program last set per output and channel ("port name:channel"). */
  private programs = new Map<string, string>();

  constructor(private resolve: (output: string) => MidiSendPort | null) {}

  /** Bank select and program change for a target, once per output and channel until they change. */
  prepare(target: ExternalMidiTarget): MidiSendPort | null {
    const port = this.resolve(target.output);
    if (!port || target.program === null) return port;
    const ch = channelOf(target);
    const slot = `${port.name ?? target.output}:${ch}`;
    const wanted = `${target.bankMsb}:${target.bankLsb}:${target.program}`;
    if (this.programs.get(slot) === wanted) return port;
    this.programs.set(slot, wanted);
    if (target.bankMsb !== null) this.write(port, [0xb0 | ch, 0, target.bankMsb]);
    if (target.bankLsb !== null) this.write(port, [0xb0 | ch, 32, target.bankLsb]);
    this.write(port, [0xc0 | ch, target.program]);
    return port;
  }

  /** Start a note (velocity 0..1) held under `key`; a note already held there is let go first. Returns whether it went out. */
  noteOn(key: string, target: ExternalMidiTarget, note: number, velocity: number): boolean {
    this.noteOff(key);
    const pitch = Math.round(note) + target.transpose;
    if (pitch < 0 || pitch > 127) return false;
    const port = this.prepare(target);
    if (!port) return false;
    const status = 0x90 | channelOf(target);
    this.write(port, [status, pitch, Math.max(1, clamp7(velocity * 127))]);
    this.held.set(key, { port, status, note: pitch });
    return true;
  }

  noteOff(key: string): void {
    const on = this.held.get(key);
    if (!on) return;
    this.held.delete(key);
    this.write(on.port, [0x80 | (on.status & 0x0f), on.note, 0]);
  }

  /** A note that lets itself go after `ms` (a drum hit, a one-shot). */
  hit(target: ExternalMidiTarget, note: number, velocity: number, ms = DRUM_GATE_MS): boolean {
    const key = `hit:${target.output}:${target.channel}:${note}:${Math.random()}`;
    if (!this.noteOn(key, target, note, velocity)) return false;
    setTimeout(() => this.noteOff(key), Math.max(1, ms));
    return true;
  }

  /** A controller change; `value` 0..1 (or a whole 0-127 with `raw`). */
  cc(target: ExternalMidiTarget, controller: number, value: number, raw = false): boolean {
    const port = this.resolve(target.output);
    if (!port) return false;
    this.write(port, [0xb0 | channelOf(target), clamp7(controller), clamp7(raw ? value : value * 127)]);
    return true;
  }

  /** Pitch bend, -1..1. */
  bend(target: ExternalMidiTarget, value: number): boolean {
    const port = this.resolve(target.output);
    if (!port) return false;
    const v = Math.max(0, Math.min(16383, Math.round((Math.max(-1, Math.min(1, value)) + 1) * 8192)));
    this.write(port, [0xe0 | channelOf(target), v & 0x7f, (v >> 7) & 0x7f]);
    return true;
  }

  /** Keys of the notes held now (for tests and the UI). */
  get heldKeys(): string[] {
    return [...this.held.keys()];
  }

  /** Let go every note held under keys starting with `prefix` (a whole loop track). */
  releaseWhere(prefix: string): void {
    for (const key of [...this.held.keys()]) if (key.startsWith(prefix)) this.noteOff(key);
  }

  /** Let every held note go, then all-notes-off on every channel used; programs are sent again next time. */
  releaseAll(): void {
    const used = new Map<MidiSendPort, Set<number>>();
    for (const [key, on] of [...this.held]) {
      this.noteOff(key);
      const set = used.get(on.port) ?? new Set<number>();
      set.add(on.status & 0x0f);
      used.set(on.port, set);
    }
    for (const [port, channels] of used) for (const ch of channels) this.write(port, [0xb0 | ch, 123, 0]);
    this.programs.clear();
  }

  private write(port: MidiSendPort, data: number[]): void {
    try {
      port.send(data);
    } catch (err) {
      console.warn('[Music] MIDI out failed:', err);
    }
  }
}

// ── The app's instance ──────────────────────────────────────────────────

export const midiNoteOut = writable<MidiNoteOutSettings>(loadSettings());
/** Outputs to choose from. */
export const midiOutPorts = writable<MidiOutPort[]>([]);
/** The name of the output notes go to now ('' when off or none). */
export const midiOutActive = writable('');

export const noteRouter = new MidiNoteRouter();

let access: MIDIAccess | null = null;
let started = false;

/** Notes, controllers and programs to any output (loops, pads, sequences, pedals). */
export const midiTargets = new MidiTargetRouter((output) => pickOutput(outputsOf(access), output));

/** One note to `output` on `channel`, let go after `ms`. False when there is no such output (or MIDI is not started). */
export function sendMidiNote(output: string, channel: number, note: number, velocity = 1, ms = DRUM_GATE_MS): boolean {
  return midiTargets.hit(normalizeTarget({ output, channel }), note, velocity, ms);
}

/** One controller change to `output` on `channel`, `value` 0..1. */
export function sendMidiCC(output: string, channel: number, controller: number, value: number): boolean {
  return midiTargets.cc(normalizeTarget({ output, channel }), controller, value);
}

export function setMidiNoteOut(patch: Partial<MidiNoteOutSettings>): void {
  midiNoteOut.update((s) => {
    const next = normalizeNoteOut({ ...s, ...patch });
    try {
      localStorage.setItem(PREF_KEY, JSON.stringify(next));
    } catch { /* no storage: the choice lasts the session */ }
    return next;
  });
}

function outputsOf(a: MIDIAccess | null): (MIDIOutput & { virtual?: boolean })[] {
  const list: (MIDIOutput & { virtual?: boolean })[] = [];
  a?.outputs.forEach((o) => {
    if (o.state === 'connected') list.push(o as MIDIOutput & { virtual?: boolean });
  });
  return list;
}

function apply(): void {
  const settings = get(midiNoteOut);
  const outputs = outputsOf(access);
  midiOutPorts.set(outputs.map((o) => ({ id: o.id, name: o.name || 'MIDI output', virtual: !!o.virtual })));
  const port = settings.enabled ? pickOutput(outputs, settings.output) : null;
  noteRouter.configure(settings, port);
  midiOutActive.set(port?.name ?? '');
}

/**
 * Ask for MIDI and follow the outputs and the settings. Called when Audio Lab
 * opens; safe to call again.
 */
export async function startMidiNoteOut(request: () => Promise<MIDIAccess>): Promise<void> {
  if (started) return;
  started = true;
  midiNoteOut.subscribe(() => apply());
  try {
    access = await request();
    access.addEventListener('statechange', () => apply());
  } catch (err) {
    console.warn('[Music] MIDI out unavailable:', err);
  }
  apply();
  if (typeof window !== 'undefined') {
    // Nothing held at the output survives the window going away or losing focus mid-note.
    window.addEventListener('pagehide', () => {
      noteRouter.releaseAll();
      midiTargets.releaseAll();
    });
  }
}

/** Is this input the output we are sending to, coming back (an IAC bus loops)? Its notes are ignored. */
export function isOurOutputEcho(inputName: string | null | undefined): boolean {
  const active = get(midiOutActive);
  return !!active && samePortName(inputName, active) && !samePortName(active, VIRTUAL_PORT_NAME);
}
