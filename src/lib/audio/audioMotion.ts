/**
 * Audio motion: the one smooth-music payload the render core's Specters read
 * (`audioMotion` on a Forge producer, `AudioMotion` in ghost_forge/kinetic.rs).
 *
 * Two places fill it, with the same meaning:
 *  - Music motion on a Specter layer or VJ clip (musicMotionEngine.ts), from
 *    the show's audio;
 *  - an Audio Lab Specter voice (music/specterVoices.ts), from the voice's own
 *    driven signals (`vxSwell`, `vxPulse`, `vxMorph`, `vxGlide`, notes).
 *
 * While it is on, a Specter takes its motion from here instead of the raw
 * audio bands: every signal in it is already eased, so nothing strobes.
 */
import { isInk, INK_IDS } from '../forge/inkIds';
import { isReel, REEL_IDS } from '../forge/particleForms';
import { CHOREO_IDS, isChoreo } from '../forge/choreographIds';
import { flowRate, type MusicMotionSettings } from './musicMotion';
import { getVisualAudioSnapshot, type VisualAudioState } from './visualAudio';

export interface AudioMotion {
  /** Music clock (seconds-like, wraps at 1000): informational; the core integrates `rate`. */
  flow: number;
  /** How fast the Specter's own motion runs against normal time (1 = as authored). */
  rate: number;
  /** 0..1 eased sustained energy. */
  swell: number;
  /** 0..1 soft-attack hit surge. */
  pulse: number;
  /** Hit count on a critically damped spring: one glide per hit. */
  morph: number;
  /** 0..1 smooth contour: melody (Audio Lab) or a hit-stepped glide (show audio). */
  glide: number;
  /** Loudness against its own recent average (about 1 when playing as usual). */
  level: number;
  /** 0..1 how present the voice is (Auto in Audio Lab); 1 elsewhere. */
  presence: number;
  /** Up to four sounding notes, [pitch 0..1 (MIDI / 127), energy 0..1]. */
  notes: Array<[number, number]>;
}

/** Forge producer kinds that read `audioMotion`. */
export const AUDIO_MOTION_PRODUCERS: ReadonlySet<string> = new Set(['mill', 'loom', 'flora', 'tectonic', 'orrery', 'mercurial', 'matter', 'blocks', 'particleField', 'planet', 'nodes', 'smokeVolume']);

/**
 * Specter GPU shader ids that read audio motion: the Forge scenes (on their
 * producers) and the Riders instruments (`audioMotion` on their own params).
 */
export const AUDIO_MOTION_SPECTERS: ReadonlySet<string> = new Set([...REEL_IDS, ...CHOREO_IDS, ...INK_IDS, 'forge-mill', 'forge-loom', 'forge-bloom', 'forge-eternal-bloom', 'forge-lumen-flora', 'forge-tectonic', 'forge-orrery', 'forge-lens', 'forge-mercurial', 'forge-matter', 'smoke-riders', 'fluid-riders', 'planet', 'volumetric-balls', 'particle-field', 'gravity-wells', 'ink-cloud', 'smoke-3d', 'flythrough']);

/** Instruments that take `audioMotion` at the top of their params, not on a Forge producer. */
export const AUDIO_MOTION_INSTRUMENTS: ReadonlySet<string> = new Set(['smoke-riders', 'fluid-riders']);

/**
 * What the Music motion control is shown for a Specter: like a shader made
 * for Music motion, the Specter reads the music itself (no params to pick).
 */
export const SPECTER_MOTION_INPUTS: ReadonlyArray<{ NAME: string; TYPE: string }> = [{ NAME: 'mmFlow', TYPE: 'float' }];

/** Whether an installed Apparition system (`apparition:<id>`) has a producer that reads audio motion. */
let apparitionReadsMotion: (shaderId: string) => boolean = () => false;

/** Set by the Apparition registry, which knows each installed system's producers. */
let isInkRemix: (shaderId: string) => boolean = () => false;
export function setApparitionMotionCheck(check: (shaderId: string) => boolean, inkCheck = isInkRemix): void {
  isInkRemix = inkCheck;
  apparitionReadsMotion = check;
}

/** How much Music motion an installed system asks for until the layer sets its own (null: off). */
let apparitionMusicAmount: (shaderId: string) => number | null = () => null;

export function setApparitionMusicDefault(amount: (shaderId: string) => number | null): void {
  apparitionMusicAmount = amount;
}

/** A layer's Music motion: its own setting, else what its Specter asks for. */
export function layerMusicMotion(content: { shaderId?: unknown; musicMotion?: MusicMotionSettings } | null | undefined): MusicMotionSettings | undefined {
  if (!content) return undefined;
  if (content.musicMotion) return content.musicMotion;
  const id = typeof content.shaderId === 'string' ? content.shaderId.toLowerCase() : '';
  if (isReel(id) || isChoreo(id) || isInk(id)) return { on: true, amount: 0.85 };
  const amount = id.startsWith('apparition:') ? apparitionMusicAmount(id) : null;
  return amount && amount > 0 ? { on: true, amount } : undefined;
}

export function isAudioMotionSpecter(shaderId: unknown): boolean {
  if (typeof shaderId !== 'string') return false;
  const id = shaderId.toLowerCase();
  return AUDIO_MOTION_SPECTERS.has(id) || (id.startsWith('apparition:') && apparitionReadsMotion(id));
}

const MIN_RATE = 0.2;
const MAX_RATE = 3;

const num = (v: unknown, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const unit = (v: unknown) => Math.max(0, Math.min(1, num(v)));
/** Four decimals is well under a pixel of motion and keeps the payload short and stable. */
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

/**
 * Audio motion from an Audio Lab voice's driven inputs (`VoiceDriver.inputs`).
 * The voice's flow clock runs at `flowRate(swell, pulse)`: slow in silence,
 * faster as the part swells and hits.
 */
export function audioMotionFromDriven(driven: Readonly<Record<string, number>> | undefined): AudioMotion {
  const d = driven ?? {};
  const swell = unit(d.vxSwell);
  const pulse = unit(d.vxPulse);
  const notes: Array<[number, number]> = [];
  for (let i = 0; i < 4; i++) {
    const e = unit(d[`vxNoteE${i}`]);
    notes.push([e > 0 ? unit(d[`vxNote${i}`]) : 0, e]);
  }
  return {
    flow: num(d.vxFlow),
    rate: Math.max(MIN_RATE, Math.min(MAX_RATE, flowRate(swell, pulse))),
    swell,
    pulse,
    morph: num(d.vxMorph),
    glide: unit(d.vxGlide),
    level: Math.max(0, Math.min(3, num(d.vxLevel, 1))),
    presence: unit(d.vxPresence ?? 1),
    notes,
  };
}

/** The JSON the core parses (`AudioMotion::parse`). */
export function audioMotionPayload(m: AudioMotion): Record<string, unknown> {
  return {
    active: true,
    flow: r4(num(m.flow)),
    rate: r4(Math.max(MIN_RATE, Math.min(MAX_RATE, num(m.rate, 1)))),
    swell: r4(unit(m.swell)),
    pulse: r4(unit(m.pulse)),
    morph: r4(num(m.morph)),
    glide: r4(unit(m.glide)),
    level: r4(Math.max(0, Math.min(3, num(m.level, 1)))),
    presence: r4(unit(m.presence)),
    notes: m.notes.slice(0, 4).map(([p, e]) => [r4(unit(p)), r4(unit(e))]),
  };
}

/**
 * A Specter's Forge params with `audioMotion` on each producer that reads it,
 * or an instrument's params with it on top (`instrument`: its shader id is a
 * Riders kind). Anything else comes back unchanged.
 */
export function withAudioMotion<T extends Record<string, any>>(params: T, motion: AudioMotion | null | undefined, instrument?: string): T {
  if (!motion) return params;
  if (instrument && AUDIO_MOTION_INSTRUMENTS.has(instrument.toLowerCase())) return { ...params, audioMotion: audioMotionPayload(motion) };
  const forge = params?.forge;
  const producers = forge?.producers;
  if (!Array.isArray(producers)) return params;
  const payload = audioMotionPayload(motion);
  return {
    ...params,
    forge: {
      ...forge,
      producers: producers.map((p: any) => (p && AUDIO_MOTION_PRODUCERS.has(p.kind) ? { ...p, audioMotion: payload } : p)),
    },
  };
}

type ShowSignals = Pick<VisualAudioState, 'isActive' | 'flow' | 'swell' | 'surge' | 'morph' | 'glide' | 'musicRate' | 'musicLevel'>;

/**
 * Audio motion from the show's audio (visualAudio.ts) at Music motion's
 * Amount: the swell and surge scale with it, and the speed moves that share
 * of the way from normal toward the music's. Silence runs at normal speed.
 */
export function showAudioMotion(visual: ShowSignals, amount: number): AudioMotion {
  const a = Math.max(0, Math.min(1, num(amount)));
  const rate = visual.isActive ? 1 + a * (num(visual.musicRate, 1) - 1) : 1;
  return {
    flow: num(visual.flow),
    rate,
    swell: unit(visual.swell) * a,
    pulse: unit(visual.surge) * a,
    morph: num(visual.morph),
    glide: unit(visual.glide),
    level: Math.max(0, Math.min(3, num(visual.musicLevel, 1))),
    presence: 1,
    notes: [],
  };
}

/** The audio band choice a 3D model or splat uses for smooth music: swell as its level, surge as its beat. */
export const MUSIC_BAND = 'music';

/**
 * A model's or splat's level and beat on smooth music (`MUSIC_BAND`): the
 * swell in place of a raw band, the soft-attack surge in place of the beat
 * flash. Explicit values win (tests, exports); otherwise the show's own.
 */
export function musicBandSignals(swell?: number, surge?: number): { level: number; beat: number } {
  const v = swell === undefined || surge === undefined ? getVisualAudioSnapshot() : null;
  return { level: unit(swell ?? v!.swell), beat: unit(surge ?? v!.surge) };
}

/** What a Specter layer carries: Music motion's settings, or an Audio Lab voice's motion. */
export interface SpecterMotionSource {
  shaderId?: string;
  musicMotion?: MusicMotionSettings;
  /** Set by an Audio Lab Specter voice on its hidden layer (never saved). */
  audioMotion?: AudioMotion;
}

/**
 * The audio motion a Specter layer runs on this frame: its Audio Lab voice's,
 * or the show's when Music motion is on, else none (the Specter reads the raw
 * bands as before).
 */
export function specterAudioMotion(content: SpecterMotionSource | null | undefined): AudioMotion | null {
  if (!content || !isAudioMotionSpecter(content.shaderId)) return null;
  if (content.audioMotion) return content.audioMotion;
  const mm = layerMusicMotion(content);
  if (!mm?.on) return null;
  const motion = showAudioMotion(getVisualAudioSnapshot(), mm.amount);
  if (typeof content.shaderId === 'string' && (isReel(content.shaderId.toLowerCase()) || isChoreo(content.shaderId.toLowerCase()) || isInk(content.shaderId.toLowerCase()) || (content.shaderId.startsWith('apparition:') && isInkRemix(content.shaderId)))) motion.glide *= unit(mm.amount);
  return motion;
}
