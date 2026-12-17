import { hasVisuals, normalizeLiveStacks, type ClipStack } from './clipStack';
import { noteGrid, type NoteGrid } from './grid';
/**
 * Music studio state.
 *
 * The instruments, the note-visual behaviour, the beat pattern and the
 * recorded takes are part of the project: they save in the .gha, come back
 * with autosave recovery, ride Export Package and reset with File > New.
 * Whether the panel is open, which MIDI input is used and what is playing
 * right now are session state.
 *
 * This module only holds state. The sound, the clocks and the link to the
 * VJ clips live in musicRuntime.ts.
 */

import { addonUsable, offerAddon } from '../addons/addonAccess';
import { get, writable } from 'svelte/store';
import { INSTRUMENTS, type InstrumentId } from './noteEvents';
import { DEFAULT_VISUAL_SETTINGS, type NoteVisualMode, type NoteVisualSettings } from './noteVisuals';
import {
  clearPattern,
  normalizePattern,
  resizePattern,
  starterPattern,
  toggleStep,
  changePatternGrid,
  type DrumPattern,
  type PatternLength,
} from './drumPattern';
import { normalizeTake, type Take } from './recording';
import {
  RECORD_LENGTHS,
  QUANTIZE_GRIDS,
  normalizeRecordedBeat,
  normalizeRecordedLoop,
  type QuantizeId,
  type RecordLength,
} from './loopRecorder';
import {
  MAX_SESSION_ROWS,
  clipFromRecording,
  defaultSession,
  emptySession,
  firstEmptySlot,
  normalizeSession,
  sessionRows,
  updateClip,
  withClip,
  type Session,
  type SessionClip,
  type TrackId,
} from './session';
import { defaultStationData, normalizeStationData, type LoopStationData, type LoopTrackData } from './loopTrack';
import { generateUUID } from '../utils/uuid';
import { normalizeScene, type MusicScene } from './scenes';
import type { LoopRole } from './loops';
import { createMacroFx, normalizeMacroFx, type MacroFxInstance, type MacroFxParam, type MacroFxType } from './macroFx';
import {
  SCALES,
  STUDIO_SETS,
  connect,
  defaultAcidSteps,
  defaultCables,
  defaultParams,
  disconnect,
  normalizeAcidSteps,
  normalizeCables,
  normalizeParams,
  shapeCable,
  type AcidStep,
  type Cable,
  type MusicKey,
  type ScaleId,
  type StudioSet,
} from './studioSets';
import type { CableShape } from './controlSignals';
import { normalizeDress, type DressMap, type InstrumentDress } from './instrumentDress';
import { DEFAULT_OCTAVE, KEYBOARD_SIZES, clampOctave, type KeyboardSize } from './keyboardLayout';
import { KEYS_PATCHES, SYNTH_PATCHES, type KeysPatch, type SynthPatch } from './instruments';
import { toneById } from './tone/tones';
import { MAX_PARTS, normalizeBeat, starterBeat, type Beat } from './drumMachine/machineBeat';
import { partFromPattern } from './drumMachine/machineImport';
import { BASE_PADS, extendedPads, findKit } from './drumMachine/machineKits';
/** The part an older project's step pattern became. */
export const TABS_PART_ID = 'part-tabs';
import { DEFAULT_MACHINE_KIT } from './drumMachine/machineKits';
import { KEY_MODES, type KeyMode } from './keyMode';
import { defaultDubShots, normalizeDubShots, type DubShot } from './dubShots';
import { normalizeStudioSource } from './studioPlugin';
import { RETURN_IDS, type ReturnId } from './sendReturns';
import { BUILD_STYLES, defaultBuildSettings, normalizeBuildSettings, type BuildSettings } from './buildDrop';
import { kitById, kitLiveOf, normalizeKitLive, type KitLiveSettings } from './tone/kits';
import { DRUM_VOICES, type DrumVoice } from './noteEvents';
import {
  INPUT_CHANNELS,
  MAX_LIVE_INPUTS,
  isInputChannel,
  defaultLiveInput,
  defaultStrip,
  normalizeLiveInput,
  normalizeLiveInputs,
  normalizeMixer,
  type ChannelId,
  type ChannelStrip,
  type LiveInputSettings,
  type MixerState,
} from './mixer';
import { normalizeLiveMode, normalizeLiveRoles, type LiveMode, type LiveRoles } from './liveControl';
import {
  BOWL_COUNT,
  FX_PAD_COUNT,
  defaultBandFx,
  defaultBowlSlots,
  defaultFxPads,
  DEFAULT_DRONE_PATCH,
  normalizeBandFx,
  normalizeBowlSlots,
  normalizeDronePatch,
  normalizeFxPads,
  type BandFxSettings,
  type BowlSlot,
  type FxPads,
} from './soundSlots';
import type { VoiceSourceId } from './visualVoices';
import { unchoppedFxPads } from './sounds/chops';
import {
  MAX_SETLISTS,
  MAX_SONGS,
  SONG_SETUP_GROUPS,
  SONG_SETUP_KEYS,
  normalizeSetlists,
  normalizeSongs,
  type Setlist,
  type Song,
  type SongSetup,
} from './songs';
import { buildDemoSongs } from './demoSongs';

/** 2: one beat in every set (the drum machine's); see `withTabsBeat`. */
export const MUSIC_STUDIO_SCHEMA = 2;

export interface MusicStudioProjectState {
  instrument: InstrumentId;
  synthPatch: SynthPatch;
  keysPatch: KeysPatch;
  /** A tone from the tone library on the synth and the keys, and a drum kit; null plays the built-in sound. */
  synthTone: string | null;
  keysTone: string | null;
  drumKit: string | null;
  /** Room, crush and dub echo over a live kit's own, by kit (only what was moved). */
  kitLive: Record<string, KitLiveSettings>;
  /** The drum machine's beat: its kit, parts and song. */
  machine: Beat;
  volumes: Record<InstrumentId, number>;
  masterVolume: number;
  /** The shared returns' levels into the master (sendReturns.ts). */
  returns: Record<ReturnId, number>;
  visuals: Record<InstrumentId, NoteVisualSettings>;
  octave: number;
  velocity: number;
  pattern: DrumPattern;
  takes: Take[];
  scenes: MusicScene[];
  /** Which instrument set the Studio view shows. */
  set: StudioSet;
  /** Every Studio knob, "module.param" -> 0-1. */
  params: Record<string, number>;
  key: MusicKey;
  /** Letter keys and MIDI snap to the key for the drone and bowls. */
  scaleLock: boolean;
  /** What the keys do with the key: mark it, lock to it, or play the scale on the white keys. */
  keyMode: KeyMode;
  acidSteps: AcidStep[];
  acidRate: NoteGrid;
  /** The acid line plays with the beat only when switched on. */
  acidOn: boolean;
  /** Each instrument's own tone, pad axes and visual (instrumentDress.ts). */
  dress: DressMap;
  drumMutes: DrumVoice[];
  cables: Record<StudioSet, Cable[]>;
  /** Sound effects on each macro knob, by macro id. */
  macroFx: Record<string, MacroFxInstance[]>;
  /** Insert effects on each instrument's channel and on the master ("master"), as many as you like, in order. */
  inserts: Record<string, MacroFxInstance[]>;
  /** The session grid: a track of clip slots per part. */
  session: Session;
  /** Bars the loop recorder takes (0 = until stopped), and how it snaps notes. */
  recordLength: RecordLength;
  quantize: QuantizeId;
  /** The live looper's six tracks and its settings (loopTrack.ts). */
  loopStation: LoopStationData;
  /** EQ, pan, mute and solo per channel. */
  mixer: MixerState;
  /** The band inputs, one to four (each one's device is kept per computer). */
  liveInputs: LiveInputSettings[];
  /** Ableton Live is in control: the session grid fires Live, Live plays the backing, the instruments play on top.
   *  Always the same as `liveMode === 'follow'`. */
  liveControl: boolean;
  /** How Audio Lab plays with Ableton Live: on its own, alongside it (its own loops and Live's scenes, one clock), or following it. */
  liveMode: LiveMode;
  /** The visuals were hidden: starting the music does not put them on the deck. */
  visualsHidden: boolean;
  /** Live track name -> the sound it feeds the visual voices as. */
  liveRoles: LiveRoles;
  /** Ableton Live clips' visuals, by track and clip name (clipStack.ts liveStackKey). */
  liveStacks: Record<string, ClipStack>;
  /** The sound and octave of each of the five bowls. */
  bowlSlots: BowlSlot[];
  /** The sound on each of a set's eight FX pads. */
  fxPads: FxPads;
  /** The Dub set's echo shots (dubShots.ts). */
  dubShots: DubShot[];
  /** The build-up and drop (buildDrop.ts). */
  build: BuildSettings;
  /** The drone's sound (sounds/padPatches.ts). */
  dronePatch: string;
  /** The band's echo, reverb and freeze, and how the studio sits with the band. */
  bandFx: BandFxSettings;
  /** Setups kept per song. */
  songs: Song[];
  /** The songs in playing order, one list per show. */
  setlists: Setlist[];
  /** The set list being played. */
  activeSetlistId: string | null;
  /** The song called up last, and where in the set list that was (-1: not from the list). */
  currentSongId: string | null;
  setlistCursor: number;
}

export interface MusicStudioState extends MusicStudioProjectState {
  isOpen: boolean;
  /** Letter keys play the selected instrument. */
  keysArmed: boolean;
  /** MIDI input id, '' for every input. Machine wiring, kept per computer. */
  midiInput: string;
  /** How much of the piano the panel shows. A view preference, kept per computer. */
  keyboardSize: KeyboardSize;
  /** The keyboard on screen shows the same keys as the MIDI keyboard being played (controllerKeys.ts). */
  keyboardMatch: boolean;
  sequencerPlaying: boolean;
  recording: boolean;
  /** performance.now() when recording started, for the timer. */
  recordingSince: number | null;
  playingTakeId: string | null;
  loopTake: boolean;
  /** The full-screen Studio view is showing (it opens the studio too). */
  studioView: boolean;
  /** Scene playing, and the one waiting for the next bar. */
  sceneId: string | null;
  queuedSceneId: string | null;
  /** Loop playing in each slot, and loops waiting for the next bar. */
  playingLoops: Partial<Record<LoopRole, string>>;
  queuedLoops: Partial<Record<LoopRole, string | null>>;
  /** The scan synth is reading the picture. */
  scanOn: boolean;
  /** Audio input id of each band input, '' for the default. Machine wiring, kept per computer. */
  inputDevices: string[];
  /** The live input is listening, and why it could not if it failed. */
  inputOn: boolean;
  inputError: string | null;
}

/** The saved section of a project file. */
/** Whether the studio is making music: the beat, a loop (or one about to start) or a take. */
export function isStudioPlaying(s: Pick<MusicStudioState, 'sequencerPlaying' | 'playingLoops' | 'queuedLoops' | 'playingTakeId'>): boolean {
  return s.sequencerPlaying || Object.keys(s.playingLoops).length > 0 || Object.keys(s.queuedLoops).length > 0 || !!s.playingTakeId;
}

export interface MusicStudioProjectSection extends MusicStudioProjectState {
  schemaVersion: number;
}

const MIDI_INPUT_KEY = 'ghostarcade-music-midi-input';
const KEYBOARD_SIZE_KEY = 'ghostarcade-music-keyboard-size';
const KEYBOARD_MATCH_KEY = 'ghostarcade-music-keyboard-match';
const INPUT_DEVICE_KEY = 'ghostarcade-music-input-device';
const INPUT_DEVICES_KEY = 'ghostarcade-music-input-devices';

function loadPref(key: string): string {
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

function savePref(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch { /* private mode / no storage: the choice lasts the session */ }
}

/** Each band input's device. The single input's choice from before carries over as the first. */
function loadInputDevices(): string[] {
  try {
    const saved = JSON.parse(loadPref(INPUT_DEVICES_KEY) || 'null');
    if (Array.isArray(saved)) return saved.slice(0, MAX_LIVE_INPUTS).map((id) => (typeof id === 'string' ? id : ''));
  } catch { /* unreadable: start over */ }
  const first = loadPref(INPUT_DEVICE_KEY);
  return first ? [first] : [];
}

function loadKeyboardSize(): KeyboardSize {
  const saved = loadPref(KEYBOARD_SIZE_KEY);
  return KEYBOARD_SIZES.some((k) => k.id === saved) ? (saved as KeyboardSize) : 'compact';
}

function cloneVisuals(visuals: Record<InstrumentId, NoteVisualSettings>): Record<InstrumentId, NoteVisualSettings> {
  return perInstrument((id) => ({ ...visuals[id] }));
}

function perInstrument<T>(make: (id: InstrumentId) => T): Record<InstrumentId, T> {
  return Object.fromEntries(INSTRUMENTS.map((id) => [id, make(id)])) as Record<InstrumentId, T>;
}

const DEFAULT_VOLUMES: Record<InstrumentId, number> = { synth: 0.8, keys: 0.8, drums: 0.9, drone: 0.75, bowls: 0.8, acid: 0.75, xy: 0.7, dubbass: 0.85, siren: 0.6, shots: 0.7, analog: 0.75, scan: 0.6 };

/** A fader's gain: silent to +10 dB. */
export const MAX_FADER_GAIN = Math.pow(10, 10 / 20);
function clampGain(v: unknown, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(MAX_FADER_GAIN, n)) : fallback;
}

/**
 * A new project's studio starts empty: no songs, no clips. The demo set is
 * one press away (loadDemoSet), and Clear songs takes it away again.
 */
export function defaultProjectState(): MusicStudioProjectState {
  return blankProjectState();
}

/**
 * The demo set as songs for a studio set up as `base`: whole songs
 * (demoSongs.ts), each with its own clip grid, arrangement and look. Calling
 * one up brings its clips, key, tempo and look, and leaves the sound and the
 * band alone.
 */
export function demoSetSongs(base: MusicStudioProjectState): Song[] {
  const setup = pickSetup(base);
  return buildDemoSongs(generateUUID).map((demo) => ({
    id: generateUUID(),
    name: demo.name,
    bpm: demo.bpm,
    sceneId: null,
    notes: demo.notes,
    setup: { ...JSON.parse(JSON.stringify(setup)), key: { ...demo.key } },
    visuals: { voices: [], sceneId: null, vjBlockId: null, vjColumn: null, stagePresetId: null, look: { ...demo.look } },
    recall: { sound: false, band: false, visuals: true },
    grid: { session: demo.session, key: { ...demo.key }, sections: demo.sections },
  }));
}

/** The studio with nothing of the user's or the starter set's on it: what saved data is read against. */
function blankProjectState(): MusicStudioProjectState {
  return {
    instrument: 'synth',
    synthPatch: 'pad',
    keysPatch: 'epiano',
    synthTone: null,
    keysTone: null,
    drumKit: null,
    kitLive: {},
    machine: starterBeat(DEFAULT_MACHINE_KIT, 32),
    volumes: { ...DEFAULT_VOLUMES },
    masterVolume: 0.85,
    returns: { reverb: 0.7, echo: 0.7, spring: 0.7 },
    visuals: cloneVisuals(DEFAULT_VISUAL_SETTINGS),
    octave: DEFAULT_OCTAVE,
    velocity: 0.8,
    pattern: changePatternGrid(starterPattern(), 32),
    takes: [],
    scenes: [],
    set: 'bath',
    params: defaultParams(),
    key: { root: 2, scale: 'dorian' },
    scaleLock: true,
    keyMode: 'show',
    acidSteps: defaultAcidSteps(),
    acidRate: 16,
    acidOn: false,
    dress: {},
    drumMutes: [],
    cables: defaultCables(),
    macroFx: {},
    inserts: {},
    session: emptySession(),
    recordLength: 2,
    quantize: '1/32',
    loopStation: defaultStationData(),
    mixer: {},
    liveInputs: [defaultLiveInput()],
    liveControl: false,
    liveMode: 'standalone',
    visualsHidden: false,
    liveRoles: {},
    liveStacks: {},
    bowlSlots: defaultBowlSlots(),
    fxPads: defaultFxPads(),
    dubShots: defaultDubShots(),
    build: defaultBuildSettings(),
    dronePatch: DEFAULT_DRONE_PATCH,
    bandFx: defaultBandFx(),
    songs: [],
    setlists: [],
    activeSetlistId: null,
    currentSongId: null,
    setlistCursor: -1,
  };
}

function clamp01(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : fallback;
}

function positive(value: unknown, fallback: number, max: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.min(max, n) : fallback;
}

function normalizeVisual(raw: unknown, fallback: NoteVisualSettings): NoteVisualSettings {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Partial<NoteVisualSettings>;
  return {
    mode: v.mode === 'build' || v.mode === 'fade' ? v.mode : fallback.mode,
    attack: positive(v.attack, fallback.attack, 4),
    decay: positive(v.decay, fallback.decay, 8),
    sustain: clamp01(v.sustain, fallback.sustain),
    release: positive(v.release, fallback.release, 12),
    linger: positive(v.linger, fallback.linger, 60),
    growth: clamp01(v.growth, fallback.growth),
  };
}

/** Read the saved section back, filling in anything missing or out of range. */
/**
 * A project from before one beat played in every set: the other sets had
 * their own step pattern. The drum machine's beat is the beat now; that
 * pattern, when it had anything beyond the starter, stays as a part of it
 * ("Tabs beat"), to pick or delete.
 */
export function withTabsBeat(machine: Beat, pattern: unknown, schema: number): Beat {
  if (schema >= 2 || !pattern || machine.parts.length >= MAX_PARTS || machine.parts.some((p) => p.id === TABS_PART_ID)) return machine;
  const old = normalizePattern(pattern);
  const hits = (p: DrumPattern) => JSON.stringify(DRUM_VOICES.map((v) => p.tracks[v]));
  if (!DRUM_VOICES.some((v) => old.tracks[v].some((x) => x > 0)) || hits(old) === hits(starterPattern()) || hits(old) === hits(changePatternGrid(starterPattern(), 32))) return machine;
  const kit = findKit(machine.kitId, machine.kits);
  const base = extendedPads(kit, Math.max(BASE_PADS, kit.pads.length));
  const pads = machine.trackPads.map((index) => ({ index, role: (machine.padSounds[index] ?? base[index])?.role ?? 'tom' }));
  return { ...machine, parts: [...machine.parts, partFromPattern(old, pads, 'Tabs beat', TABS_PART_ID)] };
}

export function normalizeProjectState(raw: unknown): MusicStudioProjectState {
  if (!raw || typeof raw !== 'object') return defaultProjectState();
  const d = blankProjectState();
  const input = raw as Partial<MusicStudioProjectSection>;
  const volumes = (input.volumes ?? {}) as Partial<Record<InstrumentId, number>>;
  const visuals = (input.visuals ?? {}) as Partial<Record<InstrumentId, unknown>>;
  const takes: Take[] = [];
  for (const t of Array.isArray(input.takes) ? input.takes : []) {
    const take = normalizeTake(t);
    if (take && !takes.some((x) => x.id === take.id)) takes.push(take);
  }
  const scenes: MusicScene[] = [];
  for (const raw of Array.isArray(input.scenes) ? input.scenes : []) {
    const scene = normalizeScene(raw);
    if (!scene || scenes.some((x) => x.id === scene.id)) continue;
    const r = raw as { sound?: unknown; voices?: unknown };
    if (r.sound && typeof r.sound === 'object') scene.sound = sceneSound(normalizeSongSetup(r.sound));
    if (Array.isArray(r.voices)) scene.voices = normalizeStudioSource({ musicVoices: r.voices }).musicVoices;
    scenes.push(scene);
  }
  return {
    instrument: INSTRUMENTS.includes(input.instrument as InstrumentId) ? (input.instrument as InstrumentId) : d.instrument,
    synthPatch: SYNTH_PATCHES.some((p) => p.id === input.synthPatch) ? (input.synthPatch as SynthPatch) : d.synthPatch,
    keysPatch: KEYS_PATCHES.some((p) => p.id === input.keysPatch) ? (input.keysPatch as KeysPatch) : d.keysPatch,
    synthTone: toneById(input.synthTone as string) ? (input.synthTone as string) : null,
    keysTone: toneById(input.keysTone as string) ? (input.keysTone as string) : null,
    drumKit: kitById(input.drumKit as string) ? (input.drumKit as string) : null,
    kitLive: normalizeKitLive((input as { kitLive?: unknown }).kitLive),
    machine: withTabsBeat(normalizeBeat((input as { machine?: unknown }).machine, DEFAULT_MACHINE_KIT), input.pattern, Number(input.schemaVersion) || 0),
    volumes: perInstrument((id) => clampGain(volumes[id], d.volumes[id])),
    masterVolume: clampGain(input.masterVolume, d.masterVolume),
    returns: Object.fromEntries(RETURN_IDS.map((id) => [id, clamp01((input as { returns?: Record<string, unknown> }).returns?.[id], d.returns[id])])) as Record<ReturnId, number>,
    visuals: perInstrument((id) => normalizeVisual(visuals[id], d.visuals[id])),
    octave: clampOctave(Number.isFinite(Number(input.octave)) ? Number(input.octave) : d.octave),
    velocity: Math.max(0.05, clamp01(input.velocity, d.velocity)),
    pattern: input.pattern ? normalizePattern(input.pattern) : d.pattern,
    takes,
    scenes,
    set: STUDIO_SETS.some((k) => k.id === input.set) ? (input.set as StudioSet) : d.set,
    params: input.params ? normalizeParams(input.params) : d.params,
    key: normalizeKey(input.key, d.key),
    scaleLock: input.scaleLock === undefined ? d.scaleLock : input.scaleLock === true,
    keyMode: KEY_MODES.some((m) => m.id === input.keyMode) ? (input.keyMode as KeyMode) : d.keyMode,
    acidSteps: normalizeAcidSteps(input.acidSteps),
    acidRate: noteGrid(input.acidRate),
    acidOn: input.acidOn === true,
    dress: normalizeDress(input.dress),
    drumMutes: Array.isArray(input.drumMutes) ? DRUM_VOICES.filter((v) => (input.drumMutes as unknown[]).includes(v)) : [],
    cables: input.cables ? normalizeCables(input.cables) : d.cables,
    macroFx: normalizeMacroFx(input.macroFx),
    inserts: normalizeMacroFx((input as { inserts?: unknown }).inserts),
    session: normalizeSession((input as { session?: unknown }).session) ?? legacySession(input as Record<string, unknown>, normalizeKey(input.key, d.key)),
    recordLength: (RECORD_LENGTHS as readonly number[]).includes(Number(input.recordLength)) ? (Number(input.recordLength) as RecordLength) : d.recordLength,
    quantize: QUANTIZE_GRIDS.some((g) => g.id === input.quantize) ? (input.quantize as QuantizeId) : d.quantize,
    loopStation: normalizeStationData((input as { loopStation?: unknown }).loopStation),
    mixer: normalizeMixer(input.mixer),
    liveInputs: normalizeLiveInputs(input.liveInputs, (input as { liveInput?: unknown }).liveInput),
    liveControl: normalizeLiveMode(input) === 'follow',
    liveMode: normalizeLiveMode(input),
    // Hiding the visuals is gone from the panel: a project saved hidden shows them again.
    visualsHidden: false,
    liveRoles: normalizeLiveRoles(input.liveRoles),
    liveStacks: normalizeLiveStacks(input.liveStacks),
    bowlSlots: normalizeBowlSlots(input.bowlSlots),
    // Chops are this session's audio; a file saved with one on a pad gets the set's default there.
    fxPads: unchoppedFxPads(normalizeFxPads(input.fxPads), false),
    dubShots: normalizeDubShots(input.dubShots),
    build: normalizeBuildSettings(input.build, STUDIO_SETS.map((x) => x.id)),
    dronePatch: normalizeDronePatch(input.dronePatch),
    bandFx: normalizeBandFx(input.bandFx),
    ...normalizeSongState(input),
  };
}

/** A song's setup, read the way the studio reads its own state. */
export function normalizeSongSetup(raw: unknown): SongSetup {
  return pickSetup(raw && typeof raw === 'object' ? normalizeProjectState({ ...(raw as object), songs: [], setlists: [] }) : blankProjectState());
}

/** The sound part of a setup, as a scene keeps it. */
export function sceneSound(setup: Partial<SongSetup>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of SONG_SETUP_GROUPS.sound) if (key in setup) out[key] = JSON.parse(JSON.stringify((setup as Record<string, unknown>)[key]));
  return out;
}

function pickSetup(state: MusicStudioProjectState): SongSetup {
  return Object.fromEntries(SONG_SETUP_KEYS.map((key) => [key, state[key]])) as SongSetup;
}

function normalizeSongState(input: Partial<MusicStudioProjectSection>): Pick<MusicStudioProjectState, 'songs' | 'setlists' | 'activeSetlistId' | 'currentSongId' | 'setlistCursor'> {
  const songs = normalizeSongs(input.songs, normalizeSongSetup);
  const setlists = normalizeSetlists(input.setlists, new Set(songs.map((s) => s.id)));
  const activeSetlistId = setlists.some((l) => l.id === input.activeSetlistId) ? (input.activeSetlistId as string) : (setlists[0]?.id ?? null);
  const currentSongId = songs.some((s) => s.id === input.currentSongId) ? (input.currentSongId as string) : null;
  const active = setlists.find((l) => l.id === activeSetlistId);
  const cursor = Math.round(Number(input.setlistCursor));
  const setlistCursor = active && Number.isInteger(cursor) && cursor >= 0 && cursor < active.songIds.length ? cursor : -1;
  return { songs, setlists, activeSetlistId, currentSongId, setlistCursor };
}

/** A project from before the session: a starter session with its recorded loops and kept beats added. */
function legacySession(input: Record<string, unknown>, key: MusicKey): Session {
  let session = defaultSession(key, generateUUID);
  const add = (track: TrackId, clip: SessionClip) => {
    session = withClip(session, track, firstEmptySlot(session, track), clip);
  };
  for (const raw of Array.isArray(input.myLoops) ? input.myLoops : []) {
    const loop = normalizeRecordedLoop(raw);
    if (loop) add(loop.role, clipFromRecording(loop));
  }
  for (const raw of Array.isArray(input.myBeats) ? input.myBeats : []) {
    const beat = normalizeRecordedBeat(raw);
    if (beat) add('beats', { kind: 'beat', id: beat.id, name: beat.name, pattern: beat.pattern });
  }
  return session;
}

function normalizeKey(raw: unknown, fallback: MusicKey): MusicKey {
  const k = (raw && typeof raw === 'object' ? raw : {}) as Partial<MusicKey>;
  const root = Number(k.root);
  return {
    root: Number.isInteger(root) && root >= 0 && root < 12 ? root : fallback.root,
    scale: k.scale && k.scale in SCALES ? (k.scale as ScaleId) : fallback.scale,
  };
}

function initialState(): MusicStudioState {
  return {
    ...defaultProjectState(),
    isOpen: false,
    keysArmed: true,
    midiInput: loadPref(MIDI_INPUT_KEY),
    keyboardSize: loadKeyboardSize(),
    keyboardMatch: loadPref(KEYBOARD_MATCH_KEY) === '1',
    inputDevices: loadInputDevices(),
    inputOn: false,
    inputError: null,
    sequencerPlaying: false,
    recording: false,
    recordingSince: null,
    playingTakeId: null,
    loopTake: false,
    studioView: false,
    sceneId: null,
    queuedSceneId: null,
    playingLoops: {},
    queuedLoops: {},
    scanOn: false,
  };
}

/** "Take 3" after "Take 1" and "Take 2". */
export function nextTakeName(takes: Take[]): string {
  let highest = 0;
  for (const take of takes) {
    const m = /^Take (\d+)$/.exec(take.name);
    if (m) highest = Math.max(highest, Number(m[1]));
  }
  return `Take ${Math.max(highest, takes.length) + 1}`;
}

/** The parts of the studio Audio Lab's undo history puts back (audioLabHistory.ts). */
export interface HistoryParts {
  machine?: Beat;
  pattern?: DrumPattern;
  session?: Session;
  acidSteps?: AcidStep[];
  liveStacks?: Record<string, ClipStack>;
  inserts?: Record<string, MacroFxInstance[] | undefined>;
  macroFx?: Record<string, MacroFxInstance[] | undefined>;
}

/** True when Audio Lab may open; when it is locked, offer it instead. */
function audioLabOpens(): boolean {
  if (addonUsable('addon.audio-lab')) return true;
  offerAddon('addon.audio-lab');
  return false;
}

function createMusicStudioStore() {
  const store = writable<MusicStudioState>(initialState());
  const { subscribe, update } = store;
  const set = (patch: Partial<MusicStudioState>) => update((s) => ({ ...s, ...patch }));

  return {
    subscribe,

    // Locked (no licence or trial on this computer), Audio Lab never opens:
    // the ask offers the trial and the purchase instead.
    open: () => { if (audioLabOpens()) set({ isOpen: true }); },
    close: () => set({ isOpen: false, studioView: false }),
    toggleOpen: () => { if (audioLabOpens()) update((s) => ({ ...s, isOpen: !s.isOpen, studioView: false })); },
    /** Show the full-screen Studio view, or go back to the tray. The studio stays open either way. */
    setStudioView: (studioView: boolean) => { if (audioLabOpens()) set({ studioView, isOpen: true }); },
    // The keys switch to the set's own voice: the dub bass in the dub set, the synth in the analog set.
    setSet: (studioSet: StudioSet) =>
      // The keys keep what they play: a set changes instruments around them, not under them.
      update((s) => ({ ...s, set: studioSet })),
    setParam: (key: string, value: number) =>
      update((s) => (key in s.params ? { ...s, params: { ...s.params, [key]: Math.max(0, Math.min(1, value)) } } : s)),
    setKey: (key: MusicKey) => set({ key }),
    setScaleLock: (scaleLock: boolean) => set({ scaleLock }),
    setKeyMode: (keyMode: KeyMode) => set({ keyMode }),
    /** Start or stop the acid line (with the beat, from the next bar). */
    setAcidRate: (acidRate: NoteGrid) => set({ acidRate: noteGrid(acidRate) }),
    setAcidOn: (acidOn: boolean) => set({ acidOn }),
    /** Change an instrument's tone, pad axis or visual; an empty patch value takes it off. */
    setDress: (instrument: InstrumentId, patch: InstrumentDress) =>
      update((s) => {
        const next: InstrumentDress = { ...(s.dress[instrument] ?? {}), ...patch };
        for (const k of Object.keys(next) as (keyof InstrumentDress)[]) if (next[k] === undefined || next[k] === '') delete next[k];
        return { ...s, dress: normalizeDress({ ...s.dress, [instrument]: next }) };
      }),
    setAcidStep: (index: number, patch: Partial<AcidStep>) =>
      update((s) => ({ ...s, acidSteps: s.acidSteps.map((st, i) => (i === index ? { ...st, ...patch } : st)) })),
    toggleDrumMute: (voice: DrumVoice) =>
      update((s) => ({ ...s, drumMutes: s.drumMutes.includes(voice) ? s.drumMutes.filter((v) => v !== voice) : [...s.drumMutes, voice] })),
    connectCable: (cable: Cable) =>
      update((s) => ({ ...s, cables: { ...s.cables, [s.set]: connect(s.cables[s.set], cable) } })),
    // ── Insert effects on a channel or the master ──
    /** Put whole chains on channels at once (a drum kit's pad effects), with the drum machine's beat. */
    setInsertChains: (chains: Record<string, MacroFxInstance[]>, machine?: Beat) =>
      update((s) => ({ ...s, inserts: { ...s.inserts, ...chains }, ...(machine ? { machine } : {}) })),
    addInsert: (channel: string, id: string, type: MacroFxType) =>
      update((s) => {
        const fx = createMacroFx(id, type);
        // An insert is heard at once: its mix starts up, not at the macro's resting 0.
        if (fx.params.mix && fx.params.mix.value === 0) fx.params.mix = { ...fx.params.mix, value: 0.5 };
        if (type === 'autopan' && fx.params.depth) fx.params.depth = { ...fx.params.depth, value: 0.6 };
        // A glitch insert glitches at once; on a macro it waits for the knob.
        if (type === 'glitch' && fx.params.chance) fx.params.chance = { ...fx.params.chance, value: 0.35 };
        return { ...s, inserts: { ...s.inserts, [channel]: [...(s.inserts[channel] ?? []), fx] } };
      }),
    removeInsert: (channel: string, id: string) =>
      update((s) => ({ ...s, inserts: { ...s.inserts, [channel]: (s.inserts[channel] ?? []).filter((fx) => fx.id !== id) } })),
    toggleInsert: (channel: string, id: string) =>
      update((s) => ({ ...s, inserts: { ...s.inserts, [channel]: (s.inserts[channel] ?? []).map((fx) => (fx.id === id ? { ...fx, enabled: !fx.enabled } : fx)) } })),
    /** Move an effect to position `to` in its chain. */
    moveInsert: (channel: string, id: string, to: number) =>
      update((s) => {
        const list = [...(s.inserts[channel] ?? [])];
        const from = list.findIndex((fx) => fx.id === id);
        if (from < 0) return s;
        const [fx] = list.splice(from, 1);
        list.splice(Math.max(0, Math.min(list.length, to)), 0, fx);
        return { ...s, inserts: { ...s.inserts, [channel]: list } };
      }),
    setInsertParam: (channel: string, id: string, key: string, value: number) =>
      update((s) => ({
        ...s,
        inserts: {
          ...s.inserts,
          [channel]: (s.inserts[channel] ?? []).map((fx) =>
            fx.id === id && fx.params[key] ? { ...fx, params: { ...fx.params, [key]: { ...fx.params[key], value: Math.max(0, Math.min(1, value)) } } } : fx,
          ),
        },
      })),
    addMacroFx: (macroId: string, id: string, type: MacroFxType) =>
      update((s) => ({ ...s, macroFx: { ...s.macroFx, [macroId]: [...(s.macroFx[macroId] ?? []), createMacroFx(id, type)] } })),
    removeMacroFx: (macroId: string, id: string) =>
      update((s) => ({ ...s, macroFx: { ...s.macroFx, [macroId]: (s.macroFx[macroId] ?? []).filter((fx) => fx.id !== id) } })),
    toggleMacroFx: (macroId: string, id: string) =>
      update((s) => ({ ...s, macroFx: { ...s.macroFx, [macroId]: (s.macroFx[macroId] ?? []).map((fx) => (fx.id === id ? { ...fx, enabled: !fx.enabled } : fx)) } })),
    setMacroFxParam: (macroId: string, id: string, key: string, patch: Partial<MacroFxParam>) =>
      update((s) => ({
        ...s,
        macroFx: {
          ...s.macroFx,
          [macroId]: (s.macroFx[macroId] ?? []).map((fx) => {
            if (fx.id !== id || !fx.params[key]) return fx;
            const next = { ...fx.params[key], ...patch };
            next.value = Math.max(0, Math.min(1, next.value));
            next.depth = Math.max(-1, Math.min(1, next.depth));
            return { ...fx, params: { ...fx.params, [key]: next } };
          }),
        },
      })),
    /** Replace a set's cables (a jam setup). */
    setCables: (studioSet: StudioSet, cables: Cable[]) =>
      update((s) => ({ ...s, cables: { ...s.cables, [studioSet]: cables.reduce(connect, [] as Cable[]) } })),
    disconnectCable: (id: string) =>
      update((s) => ({ ...s, cables: { ...s.cables, [s.set]: disconnect(s.cables[s.set], id) } })),
    /** A cable's amount, smoothing and mode (envelope or trigger). */
    shapeCable: (id: string, shape: CableShape) =>
      update((s) => ({ ...s, cables: { ...s.cables, [s.set]: shapeCable(s.cables[s.set], id, shape) } })),

    setInstrument: (instrument: InstrumentId) => set({ instrument }),
    setSynthPatch: (synthPatch: SynthPatch) => set({ synthPatch, synthTone: null }),
    setKeysPatch: (keysPatch: KeysPatch) => set({ keysPatch, keysTone: null }),
    /** A library tone on the synth or keys (null goes back to the built-in patch). */
    setTone: (instrument: 'synth' | 'keys', tone: string | null) => set(instrument === 'synth' ? { synthTone: tone } : { keysTone: tone }),
    setDrumKit: (drumKit: string | null) => set({ drumKit }),
    /** Move a live kit's room, crush or dub echo; null puts the kit's own back. */
    setKitLive: (kitId: string, patch: Partial<KitLiveSettings> | null) =>
      update((s) => {
        const kitLive = { ...s.kitLive };
        if (patch === null) delete kitLive[kitId];
        else {
          const kit = kitById(kitId);
          if (!kit?.live) return s;
          kitLive[kitId] = normalizeKitLive({ [kitId]: { ...kitLiveOf(kit, s.kitLive), ...patch } })[kitId];
        }
        return { ...s, kitLive };
      }),
    setMachine: (machine: Beat) => set({ machine }),
    setVolume: (instrument: InstrumentId, volume: number) =>
      update((s) => ({ ...s, volumes: { ...s.volumes, [instrument]: clampGain(volume, s.volumes[instrument]) } })),
    setReturn: (id: ReturnId, level: number) => update((s) => ({ ...s, returns: { ...s.returns, [id]: clamp01(level, s.returns[id]) } })),
    setMasterVolume: (volume: number) => update((s) => ({ ...s, masterVolume: clampGain(volume, s.masterVolume) })),
    setStrip: (id: ChannelId, patch: Partial<ChannelStrip>) =>
      update((s) => ({ ...s, mixer: { ...s.mixer, [id]: { ...(s.mixer[id] ?? defaultStrip()), ...patch } } })),
    resetStrip: (id: ChannelId) =>
      update((s) => {
        const mixer = { ...s.mixer };
        delete mixer[id];
        return { ...s, mixer };
      }),
    /** Change one band input's settings. */
    setLiveInput: (index: number, patch: Partial<LiveInputSettings>) =>
      update((s) => (index < 0 || index >= s.liveInputs.length ? s : { ...s, liveInputs: s.liveInputs.map((input, i) => (i === index ? normalizeLiveInput({ ...input, ...patch }) : input)) })),
    /** Add a band input (up to four); returns its index, or -1 when there are four already. */
    addLiveInput: (settings: Partial<LiveInputSettings> = {}): number => {
      const count = get(store).liveInputs.length;
      if (count >= MAX_LIVE_INPUTS) return -1;
      update((s) => ({ ...s, liveInputs: [...s.liveInputs, normalizeLiveInput({ ...defaultLiveInput(), ...settings })] }));
      return count;
    },
    /** Remove a band input (one always stays). Later inputs move up, their mixer strips and devices with them. */
    removeLiveInput: (index: number) =>
      update((s) => {
        if (s.liveInputs.length <= 1 || index < 0 || index >= s.liveInputs.length) return s;
        const mixer = { ...s.mixer };
        for (let i = index; i < INPUT_CHANNELS.length; i++) {
          const next = s.mixer[INPUT_CHANNELS[i + 1] as ChannelId];
          if (next) mixer[INPUT_CHANNELS[i]] = next;
          else delete mixer[INPUT_CHANNELS[i]];
        }
        const inputDevices = s.inputDevices.filter((_, i) => i !== index);
        savePref(INPUT_DEVICES_KEY, JSON.stringify(inputDevices));
        return { ...s, liveInputs: s.liveInputs.filter((_, i) => i !== index), mixer, inputDevices };
      }),
    /** The audio device a band input listens to ('' for the default). Kept per computer. */
    setInputDevice: (index: number, device: string) =>
      update((s) => {
        if (index < 0 || index >= MAX_LIVE_INPUTS) return s;
        const inputDevices = [...s.inputDevices];
        while (inputDevices.length <= index) inputDevices.push('');
        inputDevices[index] = device;
        savePref(INPUT_DEVICES_KEY, JSON.stringify(inputDevices));
        return { ...s, inputDevices };
      }),
    setInputStatus: (inputOn: boolean, inputError: string | null = null) => set({ inputOn, inputError }),
    setLiveControl: (liveControl: boolean) => set({ liveControl, liveMode: liveControl ? 'follow' : 'standalone' }),
    /** Standalone, Hybrid (Live and Audio Lab side by side) or Follow Live. */
    setLiveMode: (liveMode: LiveMode) => set({ liveMode, liveControl: liveMode === 'follow' }),
    setVisualsHidden: (visualsHidden: boolean) => set({ visualsHidden }),
    /** Put a sound on one bowl (and move it up or down octaves). */
    setBowlSlot: (index: number, patch: Partial<BowlSlot>) =>
      update((s) => {
        if (index < 0 || index >= BOWL_COUNT) return s;
        const bowlSlots = normalizeBowlSlots(s.bowlSlots.map((slot, i) => (i === index ? { ...slot, ...patch } : slot)));
        return { ...s, bowlSlots };
      }),
    /** All five bowls at once (a bowl set). */
    setBowlSlots: (slots: BowlSlot[]) => update((s) => ({ ...s, bowlSlots: normalizeBowlSlots(slots) })),
    /** Put a sound on one of the current set's FX pads. */
    setFxPad: (index: number, sound: string) =>
      update((s) => {
        if (index < 0 || index >= FX_PAD_COUNT) return s;
        const pads = s.fxPads[s.set].map((id, i) => (i === index ? sound : id));
        return { ...s, fxPads: normalizeFxPads({ ...s.fxPads, [s.set]: pads }) };
      }),
    /** Change the build-up and drop. A new style brings its own roll, filter and effects. */
    setBuild: (patch: Partial<BuildSettings>) =>
      update((s) => {
        const style = patch.style && patch.style !== s.build.style ? BUILD_STYLES.find((x) => x.id === patch.style)?.settings : undefined;
        return { ...s, build: normalizeBuildSettings({ ...s.build, ...style, ...patch }, STUDIO_SETS.map((x) => x.id)) };
      }),
    /** Change one dub shot's settings. */
    setDubShot: (index: number, patch: Partial<DubShot>) =>
      update((s) => ({ ...s, dubShots: normalizeDubShots(s.dubShots.map((d, i) => (i === index ? { ...d, ...patch } : d))) })),
    setDronePatch: (dronePatch: string) => set({ dronePatch: normalizeDronePatch(dronePatch) }),
    setBandFx: (patch: Partial<BandFxSettings>) => update((s) => ({ ...s, bandFx: normalizeBandFx({ ...s.bandFx, ...patch }) })),

    // ── Songs and set lists ──
    /** Keep a song (its setup captured by the caller). False when there are too many. */
    addSong: (song: Song): boolean => {
      if (get(store).songs.length >= MAX_SONGS) return false;
      update((s) => (s.songs.some((x) => x.id === song.id) ? s : { ...s, songs: [...s.songs, song] }));
      return true;
    },
    updateSong: (id: string, patch: Partial<Omit<Song, 'id'>>) =>
      update((s) => ({ ...s, songs: s.songs.map((song) => (song.id === id ? { ...song, ...patch, name: (patch.name ?? song.name).trim() || song.name } : song)) })),
    /** Forget a song, and take it out of every set list. */
    removeSong: (id: string) =>
      update((s) => {
        const setlists = s.setlists.map((l) => ({ ...l, songIds: l.songIds.filter((x) => x !== id) }));
        const currentSongId = s.currentSongId === id ? null : s.currentSongId;
        return { ...s, songs: s.songs.filter((song) => song.id !== id), setlists, currentSongId, setlistCursor: keptCursor(setlists, s.activeSetlistId, s.setlistCursor, currentSongId) };
      }),
    /**
     * Add the demo set: its songs after any already here, and a set list of
     * them that becomes the one played. Returns the songs, or null when there
     * is no room for them.
     */
    loadDemoSet: (): Song[] | null => {
      const now = get(store);
      const songs = demoSetSongs(now);
      if (now.songs.length + songs.length > MAX_SONGS || now.setlists.length >= MAX_SETLISTS) return null;
      const setlist: Setlist = { id: generateUUID(), name: 'Demo set', songIds: songs.map((x) => x.id) };
      update((s) => ({ ...s, songs: [...s.songs, ...songs], setlists: [...s.setlists, setlist], activeSetlistId: setlist.id, setlistCursor: -1 }));
      return songs;
    },
    /** Start clean: every song, set list, clip and scene goes. Sounds, takes, loops and the beat stay. */
    clearSongs: () =>
      update((s) => ({
        ...s,
        songs: [],
        setlists: [],
        activeSetlistId: null,
        currentSongId: null,
        setlistCursor: -1,
        session: emptySession(),
        scenes: [],
        sceneId: null,
        queuedSceneId: null,
      })),
    /** Start a set list; it becomes the one being played. False when there are too many. */
    addSetlist: (setlist: Setlist): boolean => {
      if (get(store).setlists.length >= MAX_SETLISTS) return false;
      update((s) => (s.setlists.some((l) => l.id === setlist.id) ? s : { ...s, setlists: [...s.setlists, setlist], activeSetlistId: setlist.id, setlistCursor: -1 }));
      return true;
    },
    renameSetlist: (id: string, name: string) =>
      update((s) => ({ ...s, setlists: s.setlists.map((l) => (l.id === id ? { ...l, name: name.trim() || l.name } : l)) })),
    removeSetlist: (id: string) =>
      update((s) => {
        const setlists = s.setlists.filter((l) => l.id !== id);
        const leaving = s.activeSetlistId === id;
        return { ...s, setlists, activeSetlistId: leaving ? (setlists[0]?.id ?? null) : s.activeSetlistId, setlistCursor: leaving ? -1 : s.setlistCursor };
      }),
    /** Put a set list's songs in a new order (or add and take out songs). */
    setSetlistSongs: (id: string, songIds: string[]) =>
      update((s) => {
        const known = new Set(s.songs.map((song) => song.id));
        const setlists = s.setlists.map((l) => (l.id === id ? { ...l, songIds: songIds.filter((x) => known.has(x)) } : l));
        return { ...s, setlists, setlistCursor: keptCursor(setlists, s.activeSetlistId, s.setlistCursor, s.currentSongId) };
      }),
    setActiveSetlist: (id: string | null) =>
      update((s) => (id === s.activeSetlistId || (id !== null && !s.setlists.some((l) => l.id === id)) ? s : { ...s, activeSetlistId: id, setlistCursor: -1 })),
    /** The song now up, and where in the set list it was called from (-1: not from the list). */
    setCurrentSong: (currentSongId: string | null, setlistCursor = -1) => set({ currentSongId, setlistCursor }),
    /**
     * Put a song's setup back. A band input keeps its name and channel (the
     * wiring of tonight's stage) and takes the song's role, levels and sends;
     * inputs the song does not know stay as they are.
     */
    applySetup: (setup: Partial<SongSetup>, parts: { sound: boolean; band: boolean } = { sound: true, band: true }) =>
      update((s) => {
        const next: MusicStudioState = { ...s, ...setup };
        if (setup.mixer) {
          // Instrument strips come with the sound, band input strips with the band.
          const recalled = (id: string) => (isInputChannel(id) ? parts.band : parts.sound);
          const mixer: MixerState = {};
          for (const [id, strip] of Object.entries(s.mixer)) if (!recalled(id)) mixer[id as ChannelId] = strip;
          for (const [id, strip] of Object.entries(setup.mixer)) if (recalled(id)) mixer[id as ChannelId] = strip;
          next.mixer = mixer;
        }
        if (setup.liveInputs) {
          const saved = setup.liveInputs;
          next.liveInputs = s.liveInputs.map((current, i) => (saved[i] ? normalizeLiveInput({ ...saved[i], name: current.name, channel: current.channel }) : current));
        }
        return next;
      }),
    setLiveRole: (track: string, role: VoiceSourceId | null) =>
      update((s) => {
        const liveRoles = { ...s.liveRoles };
        if (role) liveRoles[track] = role;
        else delete liveRoles[track];
        return { ...s, liveRoles };
      }),

    /** A Live clip's visuals, by its key; null or an empty stack removes them. */
    setLiveStack: (key: string, stack: ClipStack | null) =>
      update((s) => {
        const liveStacks = { ...s.liveStacks };
        if (hasVisuals(stack)) liveStacks[key] = stack;
        else delete liveStacks[key];
        return { ...s, liveStacks };
      }),
    /** A session clip's visuals; null or an empty stack removes them. */
    setClipStack: (clipId: string, stack: ClipStack | null) =>
      update((s) => ({ ...s, session: updateClip(s.session, clipId, (clip) => {
        const { stack: _old, ...rest } = clip;
        return (hasVisuals(stack) ? { ...rest, stack } : rest) as SessionClip;
      }) })),

    setVisual: (instrument: InstrumentId, patch: Partial<NoteVisualSettings>) =>
      update((s) => ({
        ...s,
        visuals: { ...s.visuals, [instrument]: normalizeVisual({ ...s.visuals[instrument], ...patch }, s.visuals[instrument]) },
      })),
    setVisualMode: (instrument: InstrumentId, mode: NoteVisualMode) =>
      update((s) => ({ ...s, visuals: { ...s.visuals, [instrument]: { ...s.visuals[instrument], mode } } })),

    setOctave: (octave: number) => set({ octave: clampOctave(octave) }),
    shiftOctave: (delta: number) => update((s) => ({ ...s, octave: clampOctave(s.octave + delta) })),
    setVelocity: (velocity: number) => set({ velocity: Math.max(0.05, clamp01(velocity, 0.8)) }),
    shiftVelocity: (delta: number) => update((s) => ({ ...s, velocity: Math.max(0.05, clamp01(s.velocity + delta, s.velocity)) })),
    setKeysArmed: (keysArmed: boolean) => set({ keysArmed }),
    setMidiInput: (midiInput: string) => {
      savePref(MIDI_INPUT_KEY, midiInput);
      set({ midiInput });
    },
    setKeyboardMatch: (keyboardMatch: boolean) => {
      savePref(KEYBOARD_MATCH_KEY, keyboardMatch ? '1' : '0');
      set({ keyboardMatch });
    },
    setKeyboardSize: (keyboardSize: KeyboardSize) => {
      savePref(KEYBOARD_SIZE_KEY, keyboardSize);
      set({ keyboardSize });
    },

    toggleStep: (voice: DrumVoice, step: number, velocity?: number) =>
      update((s) => ({ ...s, pattern: toggleStep(s.pattern, voice, step, velocity) })),
    setPatternLength: (steps: PatternLength) => update((s) => ({ ...s, pattern: resizePattern(s.pattern, steps) })),
    setSwing: (swing: number) => update((s) => ({ ...s, pattern: { ...s.pattern, swing: Math.max(0, Math.min(0.5, swing)) } })),
    clearPattern: () => update((s) => ({ ...s, pattern: clearPattern(s.pattern) })),
    setPattern: (pattern: DrumPattern) => set({ pattern: normalizePattern(pattern) }),

    setTransport: (patch: Partial<Pick<MusicStudioState, 'sequencerPlaying' | 'recording' | 'recordingSince' | 'playingTakeId' | 'loopTake' | 'sceneId' | 'queuedSceneId' | 'playingLoops' | 'queuedLoops' | 'scanOn'>>) =>
      set(patch),

    addTake: (take: Take) => update((s) => ({ ...s, takes: [...s.takes, take] })),
    renameTake: (id: string, name: string) =>
      update((s) => ({ ...s, takes: s.takes.map((t) => (t.id === id ? { ...t, name: name.trim() || t.name } : t)) })),
    removeTake: (id: string) =>
      update((s) => ({
        ...s,
        takes: s.takes.filter((t) => t.id !== id),
        playingTakeId: s.playingTakeId === id ? null : s.playingTakeId,
      })),

    /** Put a clip in a slot (null empties it). */
    setSessionClip: (track: TrackId, row: number, clip: SessionClip | null) =>
      update((s) => ({ ...s, session: withClip(s.session, track, row, clip) })),
    /** Put a clip in a track's first empty slot; returns the row. */
    addSessionClip: (track: TrackId, clip: SessionClip): number => {
      const row = firstEmptySlot(get(store).session, track);
      update((s) => ({ ...s, session: withClip(s.session, track, row, clip) }));
      return row;
    },
    updateSessionClip: (id: string, patch: (clip: SessionClip) => SessionClip) =>
      update((s) => ({ ...s, session: updateClip(s.session, id, patch) })),
    addSessionRow: () =>
      update((s) => {
        const rows = sessionRows(s.session);
        return rows >= MAX_SESSION_ROWS ? s : { ...s, session: withClip(s.session, 'beats', rows, null) };
      }),
    setRecordLength: (recordLength: RecordLength) => set({ recordLength }),
    setQuantize: (quantize: QuantizeId) => set({ quantize }),
    /** Change the live looper's settings or tracks. */
    updateLoopStation: (patch: (d: LoopStationData) => LoopStationData) => update((s) => ({ ...s, loopStation: patch(s.loopStation) })),
    updateLoopTrack: (index: number, patch: Partial<LoopTrackData>) =>
      update((s) => ({ ...s, loopStation: { ...s.loopStation, tracks: s.loopStation.tracks.map((t, i) => (i === index ? { ...t, ...patch } : t)) } })),

    /** A fresh session: the starter clips in the current key and no scenes. Takes, songs and the sound stay. */
    newSession: () => update((s) => ({ ...s, session: defaultSession(s.key, generateUUID), scenes: [], sceneId: null, queuedSceneId: null })),
    /** Put a song's clip grid on the session, in its key. */
    setSessionGrid: (session: Session, key: MusicKey) =>
      update((s) => ({ ...s, session: JSON.parse(JSON.stringify(session)), key: { ...key } })),
    addScene: (scene: MusicScene) => update((s) => ({ ...s, scenes: [...s.scenes, scene] })),
    updateScene: (id: string, patch: Partial<Omit<MusicScene, 'id'>>) =>
      update((s) => ({ ...s, scenes: s.scenes.map((sc) => (sc.id === id ? { ...sc, ...patch } : sc)) })),
    removeScene: (id: string) =>
      update((s) => ({
        ...s,
        scenes: s.scenes.filter((sc) => sc.id !== id),
        sceneId: s.sceneId === id ? null : s.sceneId,
        queuedSceneId: s.queuedSceneId === id ? null : s.queuedSceneId,
      })),

    /**
     * Put edited parts back as they were (Audio Lab's undo and redo): whole
     * fields, and single effect chains (undefined takes a chain away).
     */
    restoreParts: (patch: HistoryParts) =>
      update((s) => {
        const next: MusicStudioState = { ...s };
        if ('machine' in patch && patch.machine) next.machine = patch.machine;
        if ('pattern' in patch && patch.pattern) next.pattern = patch.pattern;
        if ('session' in patch && patch.session) next.session = patch.session;
        if ('acidSteps' in patch && patch.acidSteps) next.acidSteps = patch.acidSteps;
        if ('liveStacks' in patch && patch.liveStacks) next.liveStacks = patch.liveStacks;
        const chains = (was: Record<string, MacroFxInstance[]>, edits: Record<string, MacroFxInstance[] | undefined> | undefined) => {
          if (!edits) return was;
          const out = { ...was };
          for (const [k, v] of Object.entries(edits)) {
            if (v) out[k] = v;
            else delete out[k];
          }
          return out;
        };
        next.inserts = chains(s.inserts, patch.inserts);
        next.macroFx = chains(s.macroFx, patch.macroFx);
        return next;
      }),

    /** The project section. */
    serialize(): MusicStudioProjectSection {
      const s = get(store);
      return {
        schemaVersion: MUSIC_STUDIO_SCHEMA,
        instrument: s.instrument,
        synthPatch: s.synthPatch,
        keysPatch: s.keysPatch,
        synthTone: s.synthTone,
        keysTone: s.keysTone,
        drumKit: s.drumKit,
        kitLive: JSON.parse(JSON.stringify(s.kitLive)),
        machine: JSON.parse(JSON.stringify(s.machine)),
        volumes: { ...s.volumes },
        masterVolume: s.masterVolume,
        returns: { ...s.returns },
        visuals: cloneVisuals(s.visuals),
        octave: s.octave,
        velocity: s.velocity,
        pattern: normalizePattern(s.pattern),
        takes: s.takes.map((t) => ({ ...t, events: t.events.map((e) => ({ ...e })), pattern: t.pattern ? normalizePattern(t.pattern) : null })),
        scenes: s.scenes.map((sc) => JSON.parse(JSON.stringify({ ...sc, pattern: sc.pattern ? normalizePattern(sc.pattern) : null }))),
        set: s.set,
        params: { ...s.params },
        key: { ...s.key },
        scaleLock: s.scaleLock,
        keyMode: s.keyMode,
        acidSteps: s.acidSteps.map((st) => ({ ...st })),
        acidOn: s.acidOn,
        acidRate: s.acidRate,
        dress: JSON.parse(JSON.stringify(s.dress)),
        drumMutes: [...s.drumMutes],
        cables: Object.fromEntries(Object.entries(s.cables).map(([set, list]) => [set, list.map((c) => ({ ...c }))])) as Record<StudioSet, Cable[]>,
        macroFx: JSON.parse(JSON.stringify(s.macroFx)),
        inserts: JSON.parse(JSON.stringify(s.inserts)),
        session: JSON.parse(JSON.stringify(s.session)),
        recordLength: s.recordLength,
        quantize: s.quantize,
        loopStation: JSON.parse(JSON.stringify(s.loopStation)),
        mixer: JSON.parse(JSON.stringify(s.mixer)),
        liveInputs: s.liveInputs.map((input) => ({ ...input })),
        liveControl: s.liveControl,
        liveMode: s.liveMode,
        visualsHidden: s.visualsHidden,
        liveRoles: { ...s.liveRoles },
        liveStacks: JSON.parse(JSON.stringify(s.liveStacks)),
        bowlSlots: s.bowlSlots.map((slot) => ({ ...slot })),
        // What the pads held before any chops went on them (chops are not saved).
        fxPads: unchoppedFxPads(s.fxPads),
        dubShots: s.dubShots.map((d) => ({ ...d })),
        build: { ...s.build },
        dronePatch: s.dronePatch,
        bandFx: { ...s.bandFx },
        songs: JSON.parse(JSON.stringify(s.songs)),
        setlists: s.setlists.map((l) => ({ ...l, songIds: [...l.songIds] })),
        activeSetlistId: s.activeSetlistId,
        currentSongId: s.currentSongId,
        setlistCursor: s.setlistCursor,
      };
    },

    /** Load a project section; null resets to a new project's studio. Stops what was playing. */
    hydrate(raw: unknown): void {
      const next = normalizeProjectState(raw);
      update((s) => ({
        ...s,
        ...next,
        sequencerPlaying: false,
        recording: false,
        recordingSince: null,
        playingTakeId: null,
        sceneId: null,
        queuedSceneId: null,
        playingLoops: {},
        queuedLoops: {},
        scanOn: false,
      }));
      for (const listener of hydrateListeners) listener();
    },
  };
}

const hydrateListeners = new Set<() => void>();
/** Run `listener` after a project's studio is loaded. */
export function onMusicHydrate(listener: () => void): () => void {
  hydrateListeners.add(listener);
  return () => hydrateListeners.delete(listener);
}

/**
 * Where in the set list the song now up still is after the list changed:
 * the same place if that place still holds it, else none (-1), so next and
 * previous then find the song by its id.
 */
function keptCursor(setlists: Setlist[], activeId: string | null, cursor: number, currentSongId: string | null): number {
  const active = setlists.find((l) => l.id === activeId);
  return active && cursor >= 0 && currentSongId !== null && active.songIds[cursor] === currentSongId ? cursor : -1;
}

/** What the keys play when a set comes up, for sets built around their own voice. */

export const musicStudio = createMusicStudioStore();

/** What the runtime publishes for the UI: the playhead and held notes. */
export interface MusicTransportState {
  step: number;
  acidStep?: number;
  /** 0-1 through the playing take. */
  takeProgress: number;
  /** `${instrument}:${note}` of every sounding note. */
  held: Set<string>;
  /** Something plays on its own until stopped: an atmosphere on a pad, or a latched arpeggio. */
  sustaining?: boolean;
  /** Scale degrees of the chords the drone is holding. */
  chords: number[];
  /** The beat loop last loaded into the grid, and one waiting for the next bar. */
  beatLoop: string | null;
  queuedBeat: string | null;
  /** The loop recorder: counting in to its first bar, or recording until `endBeat` (null: until stopped). */
  loopRec: { phase: 'off' | 'count' | 'rec'; startBeat: number; endBeat: number | null; beat: number };
}

export const LOOP_REC_OFF: MusicTransportState['loopRec'] = { phase: 'off', startBeat: 0, endBeat: null, beat: 0 };

export const musicTransport = writable<MusicTransportState>({
  step: -1,
  takeProgress: 0,
  held: new Set(),
  chords: [],
  beatLoop: null,
  queuedBeat: null,
  loopRec: LOOP_REC_OFF,
});
