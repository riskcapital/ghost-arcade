/**
 * Audio Lab's visual voices outside Audio Lab: a VX shader placed straight
 * on a mapping layer or a VJ clip (a paid Audio Lab licence unlocks them;
 * not the trial).
 *
 * In the studio a voice follows a part from its notes. Here there are no
 * notes, so each part follows its band of the live audio analysis
 * (visualAudio): the kick, snare, hats, bass, chords, pads... set as levels
 * on the same VoiceSignals engine the studio uses, whose sharp rises count as
 * hits. Voices therefore get exactly the drivers they were drawn against
 * (envelope, hits, swell, pulse, flow, morph, the beat and the bar).
 *
 * Auto mode: when no audio is coming in (or it has gone quiet for a couple
 * of seconds), the same parts are played from a tempo-locked pattern
 * instead (kick on the beat, snare on two and four, hats on eighths, chords
 * swelling each bar), crossfading back to the live sound when it returns.
 */
import { VoiceSignals, VOICE_SOURCES, VOICE_DRIVEN_INPUTS, type VoiceSourceId } from './visualVoices';
import type { VisualAudioState } from '../audio/visualAudio';
import type { DrumVoice, NoteEvent } from './noteEvents';

const QUIET_LEVEL = 0.02;
const QUIET_SECONDS = 2;

/** The band of the live analysis each part follows. */
function liveLevel(source: string, a: VisualAudioState): number {
  switch (source) {
    case 'kick': return Math.max(a.kick, a.bassFast * 0.8);
    case 'snare': return Math.max(a.snare, a.highMid * 0.6);
    case 'hats': return Math.max(a.high, a.air);
    case 'perc': return a.highMid;
    case 'bass': case 'dubbass': case 'acid': return Math.max(a.bass, a.sub);
    case 'lead': case 'played': case 'siren': return a.presence;
    case 'chords': case 'analog': return a.mid;
    case 'pad': case 'drone': case 'bowls': return a.lowMid;
    case 'fx': case 'echo': case 'scan': case 'xy': return a.air;
    case 'drop': return a.peak;
    default: return a.energy;
  }
}

const fract = (x: number) => x - Math.floor(x);
/** A hit at phase 0 decaying over `len` of the cycle. */
const strike = (phase: number, len: number) => (phase < len ? Math.pow(1 - phase / len, 2) : 0);

/** The pattern a part plays in auto mode, at `beat` (beats since start). */
function autoLevel(source: string, beat: number): number {
  const b = fract(beat);
  const bar = fract(beat / 4);
  switch (source) {
    case 'kick': return strike(b, 0.35);
    case 'snare': return strike(fract((beat + 1) / 2), 0.18);
    case 'hats': return 0.6 * strike(fract(beat * 2), 0.25);
    case 'perc': return 0.7 * strike(fract((beat + 0.75) / 2), 0.2);
    case 'bass': case 'dubbass': case 'acid': return 0.85 * strike(fract(beat + 0.5), 0.4);
    case 'chords': case 'analog': return 0.35 + 0.5 * strike(bar, 0.5);
    case 'pad': case 'drone': case 'bowls': return 0.45 + 0.35 * Math.sin(beat * Math.PI / 8);
    case 'lead': case 'played': case 'siren': return 0.8 * strike(fract(beat * 0.75), 0.3);
    case 'fx': case 'echo': case 'scan': case 'xy': return 0.6 * strike(fract(beat / 8), 0.2);
    case 'drop': return strike(fract(beat / 16), 0.1);
    default: return 0.4 + 0.4 * strike(b, 0.5);
  }
}

/** Drum parts hit as drums (one-shot); the rest play short pitched notes. */
const DRUM_OF: Partial<Record<string, { drum: DrumVoice; note: number }>> = {
  kick: { drum: 'kick', note: 36 },
  snare: { drum: 'snare', note: 38 },
  hats: { drum: 'hatClosed', note: 42 },
  perc: { drum: 'tom', note: 45 },
};
const ONSET_RISE = 0.18;
const ONSET_MIN = 0.3;
const ONSET_GAP = 0.09;
const NOTE_SECONDS = 0.18;

export interface StandaloneVoiceClock {
  /** Seconds on the app clock. */
  time: number;
  /** Tempo when the audio gives none. */
  bpm: number;
}

/**
 * One engine for every standalone voice, advanced once per frame
 * (repeated calls at the same time are free).
 */
export class StandaloneVoices {
  private engine = new VoiceSignals();
  private time = -1;
  private beat = 0;
  private quietFor = QUIET_SECONDS;
  /** 0 = live sound, 1 = auto pattern, eased between. */
  private autoMix = 1;
  /** Per part: its last level, when it last hit, and a note to release. */
  private parts = new Map<string, { level: number; lastHit: number; offAt: number | null; note: number }>();

  /** A sharp rise in a part's level is a hit: a note-on the engine counts. */
  private onset(id: string, level: number, time: number, brightness: number): void {
    const part = this.parts.get(id) ?? { level: 0, lastHit: -Infinity, offAt: null, note: 60 };
    const sources = [id as VoiceSourceId];
    if (part.offAt !== null && time >= part.offAt) {
      this.engine.push({ type: 'off', instrument: 'synth', note: part.note, velocity: 0, time } as NoteEvent, sources);
      part.offAt = null;
    }
    if (level - part.level > ONSET_RISE && level > ONSET_MIN && time - part.lastHit > ONSET_GAP) {
      const drum = DRUM_OF[id];
      if (drum) {
        this.engine.push({ type: 'on', instrument: 'drums', drum: drum.drum, note: drum.note, velocity: Math.min(1, level), time } as NoteEvent, sources);
      } else {
        // Pitched by the sound's brightness: dark low, bright high.
        part.note = Math.round(36 + Math.max(0, Math.min(1, brightness)) * 48);
        this.engine.push({ type: 'on', instrument: 'synth', note: part.note, velocity: Math.min(1, level), time } as NoteEvent, sources);
        part.offAt = time + NOTE_SECONDS;
      }
      part.lastHit = time;
    }
    part.level = level;
    this.parts.set(id, part);
  }

  /** The app clock at the first frame: the engine runs on time since then. */
  private origin: number | null = null;

  advance(clock: StandaloneVoiceClock, audio: VisualAudioState): void {
    if (this.origin === null || !Number.isFinite(clock.time) || clock.time < this.origin) this.origin = clock.time;
    // The engine steps its envelopes through every second it is handed, so it
    // gets seconds since this started, never a wall clock.
    const now = clock.time - this.origin;
    if (now === this.time) return;
    const dt = this.time < 0 ? 0 : Math.max(0, Math.min(0.25, now - this.time));
    this.time = now;
    const live = audio.isActive && audio.level > QUIET_LEVEL;
    this.quietFor = live ? 0 : this.quietFor + dt;
    const wantAuto = this.quietFor >= QUIET_SECONDS ? 1 : 0;
    this.autoMix += (wantAuto - this.autoMix) * Math.min(1, dt * 1.5);
    const bpm = audio.isActive && audio.bpm > 30 && audio.bpm < 300 ? audio.bpm : clock.bpm > 30 ? clock.bpm : 120;
    // Locked to the detected beat when there is one, else free-running.
    const detected = audio.isActive && audio.bpm > 30 ? Math.floor(this.beat) + audio.beatPhase : null;
    this.beat = detected !== null && Math.abs(detected - this.beat) < 0.5 ? detected : this.beat + dt * (bpm / 60);
    const brightness = audio.isActive ? audio.centroid : 0.5 + 0.3 * Math.sin(this.beat * 0.7);
    for (const { id } of VOICE_SOURCES) {
      const level = liveLevel(id, audio) * (1 - this.autoMix) + autoLevel(id, this.beat) * this.autoMix;
      this.onset(id, level, now, brightness);
      this.engine.setLevel(id as VoiceSourceId, level);
    }
    this.engine.advance(now, { beat: this.beat, beatSeconds: 60 / bpm });
  }

  /** The driven inputs for a voice following source index `sourceIndex`. */
  inputs(sourceIndex: number, auto: boolean): Record<string, number> {
    const source = VOICE_SOURCES[Math.max(0, Math.min(VOICE_SOURCES.length - 1, Math.round(sourceIndex) || 0))].id;
    return this.engine.inputs(source as VoiceSourceId, auto);
  }

  /** True while the voices play the auto pattern (no live sound). */
  get auto(): boolean {
    return this.autoMix > 0.5;
  }
}

/**
 * A VX voice file placed on its own (not one Audio Lab drives). Audio
 * Lab's voices (studio and clip stacks) give their shader source an id
 * ending in `:<file>`; a voice placed from the library never does.
 */
export function isStandaloneVoice(file: unknown, sourceId: unknown): boolean {
  const path = String(file ?? '');
  const match = /(?:^|\/)(VX-[A-Za-z0-9_-]+\.fs)$/.exec(path);
  return !!match && !String(sourceId ?? '').endsWith(`:${match[1]}`);
}

/** Inputs that hide a voice (used without a paid Audio Lab licence). */
export function lockedVoiceInputs(): Record<string, number> {
  const out: Record<string, number> = Object.fromEntries(VOICE_DRIVEN_INPUTS.map((k) => [k, 0]));
  out.vxAuto = 1;
  out.vxPresence = 0;
  return out;
}

export const standaloneVoices = new StandaloneVoices();

/**
 * The voices as shader-library entries (category "Audio Lab"), for the
 * Mapping library and the VJ browser, offered with a paid licence.
 */
export async function audioLabVoiceEntries(): Promise<{ file: string; name: string; category: string; tags: string[]; thumbnail: string }[]> {
  const { VOICE_SHADERS } = await import('./visualScenes');
  const { bakedVoiceThumb } = await import('./voiceThumbnails');
  return VOICE_SHADERS.filter((v) => /^VX-[A-Za-z0-9_-]+\.fs$/.test(v.file)).map((v) => ({
    file: v.file,
    name: v.name,
    category: 'Audio Lab',
    tags: ['audio lab', 'audio reactive', ...(v.family ? [String(v.family)] : [])],
    thumbnail: bakedVoiceThumb(v.file),
  }));
}
