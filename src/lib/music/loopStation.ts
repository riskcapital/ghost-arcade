/**
 * The live looper: six loop tracks, each driven by one button.
 *
 * MIDI tracks record what is played on the selected instrument into layers
 * (loopTrack.ts) and play them on the launch clock's beats through the
 * studio's own note path, scheduled ahead on the audio clock like every
 * other loop. Audio tracks record a band input sample-exactly into buffers
 * (audioLoopTracks.ts). Both punch in and out on bar lines.
 *
 * The music runtime hands this module what it needs (a `StationHost`) and
 * calls `scheduleStation` from its scheduler tick, so nothing here imports
 * the runtime back.
 *
 * Layers are kept in the project (MIDI) or in memory (audio); undo/redo is
 * the looper's own, as with every live control.
 */

import { get, writable } from 'svelte/store';
import { musicStudio, onMusicHydrate } from './musicStudioStore';
import { BEATS_PER_BAR, EARLY_GRACE_BEATS, MAX_LOOP_BARS, PlayedNotes, quantizeBeats, roleForRecording, type PlayedNote, type QuantizeId, type RecordedLoop, type RecordedNote } from './loopRecorder';
import {
  SOURCE_INSTRUMENT,
  alignXy,
  fitXy,
  isLoopSource,
  loopXyInWindow,
  mergeXy,
  normalizeXyPoints,
  tabSource,
  trackSoundLabel,
  xyLayerFor,
  type LoopSource,
  type XyLayer,
  type XyPoint,
} from './loopSources';
import type { StudioSet } from './studioSets';
import { clipFromRecording, findClip } from './session';
import { readUserLoop, saveUserLoop } from './userLoops';
import { generateUUID } from '../utils/uuid';
import { outsideHistory } from './historyGate';
import { INSTRUMENTS, noteOff, noteOn, type InstrumentId, type NoteEvent } from './noteEvents';
import { INSTRUMENT_LABELS, type KeysPatch, type SynthPatch } from './instruments';
import { launchClockPosition, launchClockTempo, resyncLaunchClock } from '../stores/launchClock';
import { audioStore } from '../stores/audio';
import {
  LOOP_TRACK_COUNT,
  lockedTrack,
  MAX_MIDI_LOOP_BARS,
  MIN_FREE_BEATS,
  autoLoopName,
  emptyStack,
  flattenMidi,
  freeRecordEnd,
  inferTempo,
  loopNotesInWindow,
  mergeMidiLayers,
  nextBarAt,
  notesForLayer,
  passEnd,
  phaseAfterRecord,
  pressTrackButton,
  punchAt,
  pushLayer,
  quantizeLayers,
  recordStart,
  redoLayer,
  renameTrack,
  loopFxChannel,
  setTrackSound,
  keysSound,
  firstNoteStart,
  syncedFreeEnd,
  soundValue,
  xyNotesForLayer,
  type LoopSound,
  undoLayer,
  uniqueName,
  type LayerStack,
  type LoopTrackData,
  type MidiLayer,
  type TrackPhase,
} from './loopTrack';
import type { AudioLoopTracks, DecodedLoop } from './audioLoopTracks';
import { encodeWav } from './wav';
import { showToast } from '../stores/errorToast';
import { createAssetRefFromGeneratedBlob, pathToFileUrl, resolveAssetRefForRuntime, type AssetRef } from '../storage/assetRegistry';

/** What the music runtime lends the station. */
export interface StationHost {
  send(event: NoteEvent): void;
  /** A note-off from a stop, mute, clear or new sound: it always reaches the voices. */
  cut?(event: NoteEvent): void;
  /** The clock was re-based: move the live notes played so far by `delta` beats. */
  shiftPlayed?(delta: number): void;
  /** The audio clock (starts the audio when it is not running). */
  now(): number;
  click(time: number, accent: boolean): void;
  /** Live notes played lately (the capture buffer). */
  played(): readonly PlayedNote[];
  /** Something else keeps the clock going (a beat, a loop, a take): recordings start on the bar without a count-in. */
  clockBusy(): boolean;
  /** An outside clock keeps the beat (Ableton Link with peers, a playing Live): the looper plays no clicks over it. */
  clockExternal?(): boolean;
  /** Seconds to schedule loops early so they are heard on an outside clock's beats (output latency under Link); 0 when absent. */
  lead?(): number;
  /** Keep the scheduler and the frame loop running. */
  wake(): void;
  /** The audio loop tracks, created on first use; null where audio cannot record. */
  audioTracks(): AudioLoopTracks | null;
  /** A loop's hit on a tab instrument: dub shot or drum machine pad `index` at `time`, held `dur` seconds. */
  hit?(source: 'dub' | 'pads', index: number, velocity: number, time: number, dur: number, track: number): void;
  /** A loop moving the XY puck (and what it moves) to (x, y) at `time`. */
  moveXy?(x: number, y: number, time: number, track: number): void;
  /** Let go of what loop track `track` holds on the XY pad: its note, a latched arp, moves still to come. */
  letGoXy?(track: number): void;
}

/** A track as the panels show it. */
export interface TrackView {
  phase: TrackPhase;
  /** Waiting for a bar: the beat it starts, or for a free first loop, -1. */
  startBeat: number;
  endBeat: number | null;
  /** Loop start (pass 0) and length in beats; 0 when empty. */
  origin: number;
  beats: number;
  layers: number;
  redo: number;
  /** A stop, start, punch-in or punch-out waiting for its bar (MIDI and audio). */
  pending: 'stop' | 'play' | 'punch-in' | 'punch-out' | null;
  /** Armed on "first note": waiting for the first note (after any count-in). */
  waiting: boolean;
  /** While waiting over playing loops: the loop the playhead runs round (its start and length). */
  waitOrigin: number;
  waitBeats: number;
  /** Free first loop: it will set the tempo. */
  setsTempo: boolean;
  /** Audio: no input to record. */
  noInput: boolean;
}

export interface StationView {
  tracks: TrackView[];
  selected: number;
}

const EMPTY_VIEW: TrackView = { phase: 'empty', startBeat: 0, endBeat: null, origin: 0, beats: 0, layers: 0, redo: 0, pending: null, waiting: false, waitOrigin: 0, waitBeats: 0, setsTempo: false, noInput: false };

export const loopStationView = writable<StationView>({ tracks: Array.from({ length: LOOP_TRACK_COUNT }, () => ({ ...EMPTY_VIEW })), selected: 0 });

interface Rt {
  phase: TrackPhase;
  /** Recording: where it starts and ends (null: free, until pressed). */
  recStart: number;
  recEnd: number | null;
  /** Free first loop with the clock idle: the wall time it started. */
  freeSince: number | null;
  origin: number;
  /** Overdub: the window being layered, and where it stops (null: keeps going). */
  dubFrom: number;
  dubTo: number | null;
  /** A play or stop waiting for its bar. */
  playAt: number | null;
  stopAt: number | null;
  scheduledBeat: number;
  pendingOffs: Array<{ note: number; offBeat: number; instrument: InstrumentId; tone?: string; patch?: string }>;
  /** An XY track: note-offs not sent yet (XY notes go out in time order, so the pad glides as played). */
  xyOffs: Array<{ note: number; offBeat: number; tone?: string }>;
  /** An XY track has played a note since its last cut. */
  xySounding: boolean;
  redo: MidiLayer[];
  /** The XY points of the layers in `redo`, in the same order. */
  redoXy: XyLayer[];
  /** What Clear took, for one undo. */
  cleared: { layers: MidiLayer[]; beats: number; xy?: XyLayer[] } | null;
  /** A "This tab" track recording: the tab showing when it was armed. */
  tab: StudioSet | null;
  /** A recording: the sound the keys played when it was armed. */
  armSound: LoopSound | null;
  clickBeat: number;
  /** The layers before the full editor changed them: one undo brings them back. */
  editBefore: MidiLayer[] | null;
  /**
   * Armed on "first note": notes from `from` on start the take. `grid` is a
   * bar line of the running grid (the loops playing, the count-in, the beat),
   * or null when nothing sets one (the first note is beat 1).
   */
  wait: { from: number; grid: number | null } | null;
  /** A take started on its first note: notes before it (played before the press) stay out. */
  noteFloor: number | null;
  /** An audio take waiting for another audio track's recording to finish (one recorder). */
  queued: boolean;
  /** Armed while the Link session is stopped (Start/Stop Sync): it records from the bar the session starts on. */
  held: boolean;
}

let host: StationHost | null = null;
/** Start/Stop Sync with the Link session stopped: takes armed on the bar wait for it to start. */
let sessionHold = false;
const rts: Rt[] = Array.from({ length: LOOP_TRACK_COUNT }, () => freshRt());

function freshRt(): Rt {
  return { phase: 'empty', recStart: 0, recEnd: null, freeSince: null, origin: 0, dubFrom: 0, dubTo: null, playAt: null, stopAt: null, scheduledBeat: 0, pendingOffs: [], xyOffs: [], xySounding: false, redo: [], redoXy: [], cleared: null, tab: null, armSound: null, clickBeat: 0, editBefore: null, wait: null, noteFloor: null, queued: false, held: false };
}

export function attachLoopStation(h: StationHost): void {
  host = h;
}

/** The clock was resynced (a free first loop set the tempo): count-in clicks go on from the new beat. */
function resetClicks(): void {
  const beat = clockNow().beat;
  for (const rt of rts) rt.clickBeat = Math.ceil(beat - 1e-6);
}

// ── Audio loops kept with the project ──

let wiredEngine: AudioLoopTracks | null = null;
let restoring = false;
let restored = false;
const saveTimers = new Map<number, ReturnType<typeof setTimeout>>();
/** Writes under way, by track: a project save waits for them too. */
const inflight = new Map<number, Promise<void>>();
/**
 * Per track: `gen` moves on when what a track holds stops being the same
 * take (a project reset or load, Clear, a new recording), `rev` on every
 * change of its layers. A write or a restore that finds either moved after
 * an await leaves the track alone.
 */
const gens: number[] = Array.from({ length: LOOP_TRACK_COUNT }, () => 0);
const revs: number[] = Array.from({ length: LOOP_TRACK_COUNT }, () => 0);
const bumpGen = (i: number) => { gens[i]++; revs[i]++; };
/** Tracks a My loops load has reserved while its audio decodes. */
const loadingInto = new Set<number>();

/** What changed an audio track's layers, for Audio Lab's undo history. */
export type AudioLoopCause = 'layer' | 'undo' | 'redo' | 'clear';
export interface AudioLoopStep {
  track: number;
  /** Layers before and after. */
  before: number;
  after: number;
  cause: AudioLoopCause;
}
let audioStepHook: ((step: AudioLoopStep) => void) | null = null;
/** Hear every audio track's layer change (a take, an overdub pass, Undo, Redo, Clear). */
export function onAudioLoopStep(fn: ((step: AudioLoopStep) => void) | null): void {
  audioStepHook = fn;
}
const audioCounts: number[] = Array.from({ length: LOOP_TRACK_COUNT }, () => 0);
let audioCause: AudioLoopCause | null = null;
function withAudioCause<T>(cause: AudioLoopCause, fn: () => T): T {
  audioCause = cause;
  try {
    return fn();
  } finally {
    audioCause = null;
  }
}

/** Layers an audio track holds now (0 when audio is not running). */
export function audioLoopLayerCount(i: number): number {
  return audioEngine()?.layerCount(i) ?? 0;
}
/** The saved file of each layer already written, by its left channel. */
const layerFiles = new WeakMap<Float32Array, { src: string; _assetRef?: unknown }>();
/** How long after the last change a track's layers are written (a long overdub writes once, not every pass). */
export const AUDIO_SAVE_DELAY_MS = 4000;

/** The audio tracks, wired to keep their layers with the project. */
function audioEngine(): AudioLoopTracks | null {
  const a = host?.audioTracks() ?? null;
  if (a && wiredEngine !== a) {
    wiredEngine = a;
    a.onLayersChanged = (i) => {
      revs[i]++;
      const count = a.layerCount(i);
      const before = audioCounts[i];
      audioCounts[i] = count;
      if (!restoring) scheduleAudioSave(i);
      // A layer folded away for memory is no step: it cannot be taken back.
      const cause = audioCause ?? (count > before ? 'layer' : null);
      if (!restoring && cause && count !== before) audioStepHook?.({ track: i, before, after: count, cause });
    };
    restored = false;
  }
  if (a && !restored) {
    restored = true;
    void restoreAudioLoops(a);
  }
  return a;
}

function scheduleAudioSave(i: number): void {
  clearTimeout(saveTimers.get(i));
  saveTimers.set(i, setTimeout(() => {
    saveTimers.delete(i);
    void runAudioSave(i).catch((err) => console.warn(`[LoopStation] Could not keep loop track ${i + 1}'s audio:`, err));
  }, AUDIO_SAVE_DELAY_MS));
}

/** One write of a track's layers, kept in `inflight` until it settles (a later one queues behind it). */
function runAudioSave(i: number): Promise<void> {
  const before = inflight.get(i) ?? Promise.resolve();
  const p: Promise<void> = before.catch(() => {}).then(() => saveAudioLayers(i));
  inflight.set(i, p);
  const done = () => { if (inflight.get(i) === p) inflight.delete(i); };
  p.then(done, done);
  return p;
}

async function saveAudioLayers(i: number): Promise<void> {
  const a = wiredEngine;
  if (!a) return;
  const gen = gens[i];
  const rev = revs[i];
  const d = a.layersOf(i);
  if (!d) {
    if (track(i).audio) musicStudio.updateLoopTrack(i, { audio: undefined });
    return;
  }
  const layers: Array<{ src: string; _assetRef?: unknown }> = [];
  for (const [k, l] of d.layers.entries()) {
    let file = layerFiles.get(l[0]);
    if (!file) {
      const wav = encodeWav(l[0], l[1], d.sampleRate);
      const captured = await createAssetRefFromGeneratedBlob(new Blob([wav.buffer as ArrayBuffer], { type: 'audio/wav' }), `Loop track ${i + 1} layer ${k + 1}.wav`, 'audio/wav', undefined, { preferFile: true });
      const path = captured.assetRef.originalPath;
      file = { src: path ? pathToFileUrl(path) : captured.runtimeUrl, _assetRef: captured.assetRef };
      layerFiles.set(l[0], file);
      // Another take or project now: this write is not its.
      if (gens[i] !== gen) return;
    }
    layers.push(file);
  }
  // Changed again while writing: the next save has it.
  if (gens[i] !== gen || revs[i] !== rev) return;
  musicStudio.updateLoopTrack(i, { audio: { bars: d.bars, beatMs: d.beatMs, originBeat: d.originBeat, layers } });
}

/**
 * Write every audio track's waiting layers now and wait for writes already
 * under way, before a save that cannot wait. Rejects when any write failed
 * (the project then saves without that track's newest audio).
 */
export async function flushAudioLoops(): Promise<void> {
  // A layer that lands while a write is under way makes that write stand
  // down and books another: go round until nothing is waiting (a few passes at most).
  for (let pass = 0; pass < 4 && (saveTimers.size || inflight.size); pass++) {
    for (const i of [...saveTimers.keys()]) {
      clearTimeout(saveTimers.get(i));
      saveTimers.delete(i);
      void runAudioSave(i).catch(() => {});
    }
    const results = await Promise.allSettled([...inflight.values()]);
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failed.length) throw failed[0].reason instanceof Error ? failed[0].reason : new Error(String(failed[0].reason));
  }
}

async function restoreAudioLoops(a: AudioLoopTracks): Promise<void> {
  // Every audio track gets the project's level and mute now, empty ones too
  // (the engine starts each at its own default).
  for (let i = 0; i < LOOP_TRACK_COUNT; i++) {
    const t = track(i);
    if (t?.kind === 'audio') a.setLevel(i, t.muted ? 0 : t.level);
  }
  for (let i = 0; i < LOOP_TRACK_COUNT; i++) {
    const saved = track(i)?.audio;
    if (track(i)?.kind !== 'audio' || !saved || a.layerCount(i) > 0) continue;
    const gen = gens[i];
    try {
      // Decoded at the live context's rate, which the engine plays the samples at.
      const ctx = new OfflineAudioContext(2, 1, a.sampleRate());
      const layers: Array<[Float32Array, Float32Array]> = [];
      for (const l of saved.layers) {
        const url = l._assetRef ? resolveAssetRefForRuntime(l._assetRef as AssetRef, undefined, l.src) ?? l.src : l.src;
        const decoded = await ctx.decodeAudioData(await (await fetch(url)).arrayBuffer());
        if (gens[i] !== gen) break;
        layers.push([new Float32Array(decoded.getChannelData(0)), new Float32Array(decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : decoded.getChannelData(0))]);
      }
      // A reset, a load, Clear or a new recording while decoding: not this track's any more.
      if (gens[i] !== gen || wiredEngine !== a || a.layerCount(i) > 0 || track(i)?.audio !== saved) continue;
      restoring = true;
      a.restoreLayers(i, layers, saved.bars, saved.beatMs, saved.originBeat);
      a.layersOf(i)?.layers.forEach((l, k) => saved.layers[k] && layerFiles.set(l[0], saved.layers[k]));
      // The engine's tracks start at its default level: the project's level and mute.
      a.setLevel(i, track(i).muted ? 0 : track(i).level);
    } catch (err) {
      console.warn(`[LoopStation] Could not bring back loop track ${i + 1}'s audio:`, err);
    } finally {
      restoring = false;
    }
    if (rts[i].phase === 'empty' && a.layerCount(i)) rts[i].phase = 'stopped';
  }
  publish();
}

onMusicHydrate(() => resetLoopStation());

const data = () => get(musicStudio).loopStation;
const track = (i: number): LoopTrackData => data().tracks[i];
const isAudio = (i: number) => track(i)?.kind === 'audio';

/** A layer with its XY points (none on other tracks), so undo, redo and folding keep them together. */
interface Layer {
  notes: MidiLayer;
  xy: XyLayer;
}

const mergeLayers = (a: Layer, b: Layer): Layer => ({ notes: mergeMidiLayers(a.notes, b.notes), xy: mergeXy(a.xy, b.xy) });

function stackOf(i: number): LayerStack<Layer> {
  const t = track(i);
  const rt = rts[i];
  return {
    layers: t.layers.map((notes, k) => ({ notes, xy: t.xy?.[k] ?? [] })),
    redo: rt.redo.map((notes, k) => ({ notes, xy: rt.redoXy[k] ?? [] })),
  };
}

/** Keep a stack: its layers on the track (with their points on an XY track), its redo here. */
function keepStack(i: number, stack: LayerStack<Layer>, extra: Partial<LoopTrackData> = {}): void {
  const rt = rts[i];
  rt.redo = stack.redo.map((l) => l.notes);
  rt.redoXy = stack.redo.map((l) => l.xy);
  musicStudio.updateLoopTrack(i, { layers: stack.layers.map((l) => l.notes), ...(track(i).source === 'xy' ? { xy: stack.layers.map((l) => l.xy) } : {}), ...extra });
}

// ── What the tab instruments played ──

/** XY puck moves played live, oldest first. */
let xyMoves: XyPoint[] = [];
/** Dub shot and drum pad taps played live, as notes (note = shot or pad). */
const hitsPlayed = new PlayedNotes();
/** Beats of the tab instruments' playing kept when nothing records. */
const KEEP_BEATS = 64;

function forgetCaptured(beat: number): void {
  const before = Math.min(beat - KEEP_BEATS, stationOldestBeat(beat));
  if (xyMoves.length && xyMoves[0].beat < before) xyMoves = xyMoves.filter((p) => p.beat >= before);
  hitsPlayed.forgetBefore(before);
}

/** The XY puck was moved by hand to (x, y) at `beat`. */
export function captureXyMove(x: number, y: number, beat: number): void {
  if (!Number.isFinite(beat)) return;
  xyMoves.push({ beat, x, y });
  forgetCaptured(beat);
}

/** A dub shot or drum pad was tapped at `beat`. */
export function captureSourceHit(source: 'dub' | 'pads', index: number, velocity: number, beat: number): void {
  if (!Number.isFinite(beat)) return;
  hitsPlayed.noteOn(SOURCE_INSTRUMENT[source], index, velocity, beat);
  // A pad is a one-shot: its length is fixed. A dub shot's lasts until it is let go (its Hold).
  if (source === 'pads') hitsPlayed.noteOff(SOURCE_INSTRUMENT[source], index, beat + 0.25);
  forgetCaptured(beat);
}

/** A held dub shot was let go at `beat`. */
export function captureSourceRelease(source: 'dub' | 'pads', index: number, beat: number): void {
  hitsPlayed.noteOff(SOURCE_INSTRUMENT[source], index, beat);
}

interface Captured {
  played: readonly PlayedNote[];
  moves: readonly XyPoint[];
  hits: readonly PlayedNote[];
}

const captured = (): Captured => ({ played: host!.played(), moves: xyMoves, hits: hitsPlayed.all() });

function takeFrom(source: LoopSource | undefined, instrument: InstrumentId, cap: Captured, from: number, to: number, origin: number, beats: number, grid: number): Layer {
  if (source === 'xy') {
    // The pad held across the punch-in: the layer starts where the puck was.
    const held = cap.played.some((n) => n.instrument === 'xy' && n.beat < from && (n.end === null || n.end > from));
    return { notes: xyNotesForLayer(cap.played, from, to, origin, beats, grid), xy: xyLayerFor(cap.moves, from, to, origin, beats, held) };
  }
  if (source) return { notes: notesForLayer(cap.hits, SOURCE_INSTRUMENT[source], from, to, origin, beats, grid), xy: [] };
  return { notes: notesForLayer(cap.played, instrument, from, to, origin, beats, grid), xy: [] };
}

/**
 * What track `i` recorded in [from, to), as a layer. A "This tab" track's
 * first recording takes the tab's own instrument (the XY pad, the dub shots,
 * the drum pads) when that is what was played. Otherwise a first recording
 * takes the sound the keys played (instrument with its patch or tone, as the
 * keys play now or played when it was armed), and the track keeps that sound
 * from then on; an overdub records on the track's own sound.
 */
function takeLayer(i: number, from: number, to: number, origin: number, beats: number, cap: Captured = captured(), first = false): Layer {
  const rt = rts[i];
  const s = get(musicStudio);
  const grid = quantizeBeats(s.quantize);
  const tab = rt.tab;
  const armed = rt.armSound;
  rt.tab = null;
  rt.armSound = null;
  const t = track(i);
  if (tab) {
    const src = tabSource(tab);
    const taken = src ? takeFrom(src, SOURCE_INSTRUMENT[src], cap, from, to, origin, beats, grid) : null;
    if (src && taken && (taken.notes.length || taken.xy.length)) {
      musicStudio.updateLoopStation((d) => ({ ...d, tracks: d.tracks.map((x, k) => (k === i ? setTrackSound(x, { instrument: SOURCE_INSTRUMENT[src], source: src }, INSTRUMENT_LABELS) : x)) }));
      return taken;
    }
  }
  if ((first || tab) && !t.source) {
    for (const sound of [keysSound(s), armed]) {
      if (!sound?.instrument) continue;
      const played = takeFrom(undefined, sound.instrument, cap, from, to, origin, beats, grid);
      if (!played.notes.length) continue;
      if (soundValue(t) !== soundValue(sound)) musicStudio.updateLoopStation((d) => ({ ...d, tracks: d.tracks.map((x, k) => (k === i ? setTrackSound(x, sound, INSTRUMENT_LABELS) : x)) }));
      return played;
    }
    if (tab) return { notes: [], xy: [] };
  }
  return takeFrom(t.source, t.instrument ?? armed?.instrument ?? s.instrument, cap, from, to, origin, beats, grid);
}

/**
 * The grid new loops line up on: pass 0 and length of the longest loop
 * playing on another track (null when none plays).
 */
function gridAnchor(except: number): { origin: number; beats: number } | null {
  let best: { origin: number; beats: number } | null = null;
  const count = data().trackCount;
  for (let j = 0; j < count; j++) {
    if (j === except) continue;
    const phase = rts[j].phase;
    if (phase !== 'play' && phase !== 'overdub') continue;
    let grid: { origin: number; beats: number } | null = null;
    if (isAudio(j)) {
      const info = audioEngine()?.info(j);
      if (info && info.bars > 0) grid = { origin: info.originBeat, beats: info.bars * BEATS_PER_BAR };
    } else if (track(j).beats > 0) grid = { origin: rts[j].origin, beats: track(j).beats };
    if (grid && (!best || grid.beats > best.beats)) best = grid;
  }
  return best;
}

/** A note played into a recording or overdub that is still under way, for the lanes to draw as it is played. */
export interface LiveNote {
  /** Beat it started, on the launch clock. */
  at: number;
  /** Beats held so far (to `beat` while still held). */
  dur: number;
  note: number;
}

/**
 * What a MIDI track is recording right now, up to `beat`: the notes on the
 * sound the take will keep (as takeLayer settles it), so the lanes show them
 * while they are played instead of when the pass closes.
 */
export function liveTakeNotes(i: number, beat: number): LiveNote[] {
  if (!host || i < 0 || i >= LOOP_TRACK_COUNT || isAudio(i)) return [];
  const rt = rts[i];
  if (rt.phase !== 'record' && rt.phase !== 'overdub') return [];
  const t = track(i);
  const from = rt.phase === 'record' ? (rt.noteFloor ?? rt.recStart) - EARLY_GRACE_BEATS : rt.dubFrom;
  if (!(beat > from)) return [];
  const window = (list: readonly PlayedNote[], instrument: InstrumentId): LiveNote[] =>
    list
      .filter((n) => n.instrument === instrument && n.beat >= from && n.beat < beat)
      .map((n) => ({ at: rt.phase === 'record' && n.beat < rt.recStart && n.beat >= rt.recStart - EARLY_GRACE_BEATS ? rt.recStart : n.beat, dur: Math.max(1 / 64, Math.min(n.end ?? beat, beat) - n.beat), note: n.note }));
  const played = host.played();
  if (t.source) return window(t.source === 'xy' ? played : hitsPlayed.all(), SOURCE_INSTRUMENT[t.source]);
  const candidates: Array<() => LiveNote[]> = [];
  const src = rt.tab ? tabSource(rt.tab) : null;
  if (src) candidates.push(() => window(src === 'xy' ? played : hitsPlayed.all(), SOURCE_INSTRUMENT[src]));
  if (rt.phase === 'record') {
    const s = get(musicStudio);
    for (const instrument of [keysSound(s).instrument, rt.armSound?.instrument, t.instrument]) if (instrument) candidates.push(() => window(played, instrument));
  } else candidates.push(() => window(played, t.instrument ?? get(musicStudio).instrument));
  for (const c of candidates) {
    const notes = c();
    if (notes.length) return notes;
  }
  return [];
}

/**
 * The first note played on the sound a waiting take will record (as
 * takeLayer settles it) from `from` up to `to`, or null.
 */
function firstNote(i: number, from: number, to: number): number | null {
  const rt = rts[i];
  const t = track(i);
  const played = host!.played();
  const first = (list: readonly PlayedNote[], instrument: InstrumentId): number | null => {
    let best: number | null = null;
    for (const n of list) if (n.instrument === instrument && n.beat >= from && n.beat < to && (best === null || n.beat < best)) best = n.beat;
    return best;
  };
  if (t.source) return first(t.source === 'xy' ? played : hitsPlayed.all(), SOURCE_INSTRUMENT[t.source]);
  const found: number[] = [];
  const src = rt.tab ? tabSource(rt.tab) : null;
  if (src) {
    const b = first(src === 'xy' ? played : hitsPlayed.all(), SOURCE_INSTRUMENT[src]);
    if (b !== null) found.push(b);
  }
  const s = get(musicStudio);
  for (const instrument of new Set([keysSound(s).instrument, rt.armSound?.instrument, t.instrument])) {
    if (!instrument) continue;
    const b = first(played, instrument);
    if (b !== null) found.push(b);
  }
  return found.length ? Math.min(...found) : null;
}

/**
 * Make `b` the clock's beat 0 (a first note with nothing playing and no
 * count-in). Every beat the station holds moves with it. Returns how far
 * the beats moved (0 when the clock follows Link or a show).
 */
function rebaseClockAt(b: number): number {
  const { beat, beatMs } = clockNow();
  const ms = performance.now() - (beat - b) * beatMs;
  if (!resyncLaunchClock(ms)) return 0;
  const delta = clockNow().beat - beat;
  if (!delta) return 0;
  host?.shiftPlayed?.(delta);
  hitsPlayed.shift(delta);
  xyMoves = xyMoves.map((p) => ({ ...p, beat: p.beat + delta }));
  for (const rt of rts) {
    rt.recStart += delta;
    if (rt.recEnd !== null) rt.recEnd += delta;
    rt.origin += delta;
    rt.dubFrom += delta;
    if (rt.dubTo !== null) rt.dubTo += delta;
    if (rt.playAt !== null) rt.playAt += delta;
    if (rt.stopAt !== null) rt.stopAt += delta;
    rt.scheduledBeat += delta;
    rt.clickBeat = Math.ceil(clockNow().beat - 1e-6);
    if (rt.wait) rt.wait = { from: rt.wait.from + delta, grid: rt.wait.grid === null ? null : rt.wait.grid + delta };
    if (rt.noteFloor !== null) rt.noteFloor += delta;
    for (const o of rt.pendingOffs) o.offBeat += delta;
    for (const o of rt.xyOffs) o.offBeat += delta;
  }
  return delta;
}

/** A waiting take heard its first note at `first`: it starts on the bar nearest it, or (nothing to line up with) on the note. */
function startOnFirstNote(i: number, first: number): void {
  const rt = rts[i];
  const d = data();
  const wait = rt.wait!;
  rt.wait = null;
  if (wait.grid !== null) {
    rt.recStart = firstNoteStart(first, wait.grid);
    rt.noteFloor = first;
    rt.recEnd = d.length ? rt.recStart + d.length * BEATS_PER_BAR : null;
    rt.freeSince = null;
  } else if (!d.length) {
    // Free, nothing playing, no count-in: the first note starts the loop that sets the tempo.
    rt.recStart = first;
    rt.noteFloor = first;
    rt.recEnd = null;
    rt.freeSince = performance.now() - (clockNow().beat - first) * clockNow().beatMs;
  } else {
    // A length, nothing playing, no count-in: the first note is beat 1.
    const delta = rebaseClockAt(first);
    rt.recStart = first + delta;
    rt.noteFloor = rt.recStart;
    rt.recEnd = rt.recStart + d.length * BEATS_PER_BAR;
    rt.freeSince = null;
  }
  rt.phase = 'record';
}

function hasContent(i: number): boolean {
  if (isAudio(i)) return (audioEngine()?.layerCount(i) ?? 0) > 0;
  return track(i).layers.length > 0 && track(i).beats > 0;
}

/** A track's phase, settled against what it holds (a project loaded with loops in it starts stopped). */
function phaseOf(i: number): TrackPhase {
  const rt = rts[i];
  if ((rt.phase === 'play' || rt.phase === 'overdub' || rt.phase === 'stopped') && !hasContent(i)) rt.phase = 'empty';
  if (rt.phase === 'empty' && hasContent(i)) rt.phase = 'stopped';
  return rt.phase;
}

/** True while any track records, overdubs, plays or waits for a bar. */
export function stationBusy(): boolean {
  return rts.some((rt, i) => rt.phase === 'armed' || rt.phase === 'record' || rt.phase === 'overdub' || rt.phase === 'play' || (isAudio(i) && rt.phase !== 'empty' && rt.phase !== 'stopped'));
}

/** The earliest beat a recording or overdub still needs from the live notes (`fallback` when none does). */
export function stationOldestBeat(fallback: number): number {
  let oldest = fallback;
  for (const rt of rts) {
    if (rt.phase === 'armed' || rt.phase === 'record') oldest = Math.min(oldest, rt.recStart - 1);
    if (rt.phase === 'overdub') oldest = Math.min(oldest, rt.dubFrom - 1);
  }
  return oldest;
}

/**
 * Select a track. On the Looper page, or when picked by hand (`follow`: a
 * click on its row or column, in any panel), the keys and the on-screen
 * keyboard take the selected MIDI track's sound, so what is played is what
 * it records.
 */
export function selectLoopTrack(i: number, follow = false): void {
  if (i < 0 || i >= data().trackCount) return;
  loopStationView.update((v) => ({ ...v, selected: i }));
  const t = track(i);
  if (looperFocus || follow) followTrackSound(t);
}

let looperFocus = false;
/** The Looper page is showing: MIDI follows the selected loop track. */
export function setLooperFocus(on: boolean): void {
  looperFocus = on;
  if (on) selectLoopTrack(get(loopStationView).selected);
}

/**
 * The instrument a MIDI note plays as for the looper: a locked device or
 * channel plays its track's instrument; otherwise the selected MIDI track's
 * instrument when it has one. Null leaves the studio's own routing.
 */
export function loopMidiInstrument(channel: number, device: string): InstrumentId | null {
  // Only while the looper is in front or recording: on the other tabs MIDI plays as it always has.
  if (!looperFocus && !rts.some((r) => r.phase === 'armed' || r.phase === 'record' || r.phase === 'overdub')) return null;
  const d = data();
  const locked = lockedTrack(d.locks, channel, device, d.trackCount);
  if (locked >= 0) {
    const t = d.tracks[locked];
    return t.kind === 'midi' && !t.source ? t.instrument : null;
  }
  const t = d.tracks[get(loopStationView).selected];
  // A track on a tab instrument (XY, shots, pads) leaves the keys as they are.
  return t?.kind === 'midi' && t.instrument && !t.source ? t.instrument : null;
}

export function selectedLoopTrack(): number {
  return get(loopStationView).selected;
}

const clockNow = () => launchClockPosition();

// ── The button ──

/** The one big button of a track. */
export function pressLoopTrack(i: number): void {
  if (!host || i < 0 || i >= LOOP_TRACK_COUNT) return;
  host.now();
  selectLoopTrack(i);
  const rt = rts[i];
  const { beat } = clockNow();
  const action = pressTrackButton(phaseOf(i));
  switch (action.type) {
    case 'arm':
      arm(i, beat);
      break;
    case 'cancel':
      if (isAudio(i) && !rt.queued) audioEngine()?.cancel(i);
      rt.wait = null;
      rt.queued = false;
      rt.held = false;
      rt.phase = hasContent(i) ? 'stopped' : 'empty';
      break;
    case 'close-record':
      closeRecord(i, beat);
      break;
    case 'punch-in':
      if (isAudio(i)) {
        if (!audioEngine()?.overdub(i, true)) break;
        // It records from the next bar: shown as waiting to punch in until then.
        rt.dubFrom = punchAt(beat);
        rt.dubTo = null;
        rt.phase = 'overdub';
        break;
      }
      rt.dubFrom = punchAt(beat);
      rt.dubTo = null;
      rt.phase = 'overdub';
      break;
    case 'punch-out':
      if (isAudio(i)) {
        audioEngine()?.overdub(i, false);
        // The input stays live to the next bar: the track shows overdub, ending, until then.
        rt.dubTo = Math.max(rt.dubFrom, punchAt(beat));
        break;
      }
      rt.dubTo = Math.max(rt.dubFrom, punchAt(beat));
      break;
    case 'play':
      startTrack(i);
      break;
  }
  publish();
  host.wake();
}

function arm(i: number, beat: number): void {
  const rt = rts[i];
  const d = data();
  const busy = host!.clockBusy() || rts.some((r, j) => j !== i && (r.phase === 'play' || r.phase === 'overdub' || r.phase === 'record'));
  // Rec → next track: a track still recording closes on the next bar, and this one starts there.
  const recording = rts.findIndex((r, j) => j !== i && r.phase === 'record');
  let start = recordStart(beat, d.countIn, busy);
  rt.wait = null;
  rt.noteFloor = null;
  rt.queued = false;
  rt.held = false;
  if (recording >= 0) {
    const setTempo = rts[recording].freeSince !== null;
    closeRecord(recording, beat);
    if (setTempo) {
      // A free first loop set the tempo and moved the clock: this take starts on its downbeat (now).
      const other = rts[recording];
      beat = clockNow().beat;
      start = other.phase === 'play' || other.phase === 'overdub' ? other.scheduledBeat : recordStart(beat, d.countIn, busy);
    } else start = rts[recording].recEnd ?? start;
  }
  if (isAudio(i)) {
    const audio = audioEngine();
    if (!audio || !audio.canRecord(i)) {
      publish();
      return;
    }
    const bars = d.length || 0;
    // One recorder: while another audio track records its take, this one queues for the bar after it.
    const other = rts.findIndex((r, j) => j !== i && isAudio(j) && (r.phase === 'armed' || r.phase === 'record'));
    if (other >= 0) {
      rt.queued = true;
      rt.recStart = rts[other].recEnd ?? punchAt(beat);
      rt.recEnd = bars ? rt.recStart + bars * BEATS_PER_BAR : null;
      rt.freeSince = null;
      rt.phase = 'armed';
      return;
    }
    // Free with nothing playing: it starts now and its length sets the tempo.
    const free = bars === 0 && !busy;
    if (free) start = beat;
    if (sessionHold && !free) {
      // The session is stopped: the take waits for it to start, then records from its bar.
      rt.queued = true;
      rt.held = true;
      rt.recStart = start;
      rt.recEnd = bars ? start + bars * BEATS_PER_BAR : null;
      rt.freeSince = null;
      rt.phase = 'armed';
      return;
    }
    const ok = audio.record(i, { startBeat: start, bars, free });
    if (!ok) return;
    // A new take: a write or restore of what was here before must not land on it.
    bumpGen(i);
    rt.recStart = start;
    rt.recEnd = bars ? start + bars * BEATS_PER_BAR : null;
    rt.freeSince = free ? performance.now() : null;
    rt.phase = 'armed';
    return;
  }
  const t = track(i);
  // "This tab": what it records is settled when the recording closes (takeLayer).
  rt.tab = !t.instrument && !t.source ? get(musicStudio).set : null;
  rt.armSound = keysSound(get(musicStudio));
  rt.freeSince = null;
  rt.clickBeat = Math.ceil(beat);
  if (d.startMode !== 'bar' && recording < 0) {
    // On the first note: wait as long as it takes, then start on the bar nearest the note.
    const grid = gridAnchor(i);
    rt.phase = 'armed';
    rt.recEnd = null;
    if (grid) rt.wait = { from: beat, grid: grid.origin };
    else if (host!.clockBusy()) rt.wait = { from: beat, grid: 0 };
    else if (d.countIn > 0 && d.length) {
      // Nothing playing: the count-in sets the grid; the take still starts with the first note.
      rt.wait = { from: start, grid: start };
    } else rt.wait = { from: beat, grid: null }; // the first note is beat 1 (free: its loop sets the tempo)
    rt.recStart = rt.wait.from;
    return;
  }
  if (d.length === 0 && !busy) {
    // Nothing plays and the length is free: start now; the loop sets the tempo.
    rt.recStart = beat;
    rt.recEnd = null;
    rt.freeSince = performance.now();
    rt.phase = 'record';
  } else {
    rt.recStart = start;
    rt.recEnd = d.length ? start + d.length * BEATS_PER_BAR : null;
    rt.phase = 'armed';
    // The session is stopped: the take waits for it to start, then records from its bar.
    rt.held = sessionHold && recording < 0;
  }
}

function closeRecord(i: number, beat: number): void {
  const rt = rts[i];
  if (isAudio(i)) {
    const setsTempo = rt.freeSince !== null;
    const end = audioEngine()?.closeRecording(i);
    if (end !== undefined && end !== null) rt.recEnd = end;
    if (setsTempo) resetClicks();
    return;
  }
  if (rt.freeSince !== null) {
    finishFree(i, beat);
    return;
  }
  // Free over loops already playing: a length that fits theirs, so it lines up with them.
  const grid = gridAnchor(i);
  const close = rt.recEnd === null ? (grid ? syncedFreeEnd(rt.recStart, beat, grid.beats) : freeRecordEnd(rt.recStart, beat)) : Math.min(rt.recEnd, Math.max(rt.recStart + BEATS_PER_BAR, nextBarAt(beat)));
  rt.recEnd = Math.min(close, rt.recStart + MAX_MIDI_LOOP_BARS * BEATS_PER_BAR);
}

/** A free first loop with nothing else playing: its length sets the tempo, and now is its downbeat. */
function finishFree(i: number, beat: number): void {
  const rt = rts[i];
  const t = track(i);
  const seconds = (performance.now() - (rt.freeSince ?? performance.now())) / 1000;
  const recordedBeats = beat - rt.recStart;
  rt.freeSince = null;
  const tempo = inferTempo(seconds);
  if (!tempo || recordedBeats < MIN_FREE_BEATS) {
    rt.tab = null;
    rt.phase = hasContent(i) ? 'stopped' : 'empty';
    loopNotice('Too short');
    return;
  }
  const beats = tempo.bars * BEATS_PER_BAR;
  const scale = beats / recordedBeats;
  const from = rt.recStart;
  // What was played, read in the new tempo's beats from the loop's start.
  const rescale = (n: PlayedNote): PlayedNote => ({ ...n, beat: (n.beat - from) * scale, end: n.end === null ? null : (n.end - from) * scale });
  const inside = (b: number) => b >= from - 0.125 && b < beat;
  const cap = captured();
  const layer = takeLayer(i, 0, beats, 0, beats, {
    played: cap.played.filter((n) => inside(n.beat)).map(rescale),
    hits: cap.hits.filter((n) => inside(n.beat)).map(rescale),
    // Where the puck was held at the start too.
    moves: cap.moves.filter((p) => p.beat < beat).map((p) => ({ ...p, beat: (p.beat - from) * scale })),
  }, true);
  audioStore.setManualBPM(tempo.bpm);
  // Now is the downbeat: the loop just ended its first pass.
  const synced = resyncLaunchClock();
  if (synced) resetClicks();
  const now = clockNow().beat;
  const origin = synced ? now - beats : nextBarAt(now);
  commitFirstLayer(i, layer, beats, origin, synced ? now : origin);
}

function commitFirstLayer(i: number, layer: Layer, beats: number, origin: number, playFrom: number): void {
  const rt = rts[i];
  if (!layer.notes.length && !layer.xy.length) {
    rt.phase = hasContent(i) ? 'stopped' : 'empty';
    loopNotice('Nothing was played');
    return;
  }
  const t = track(i);
  const name = t.name || uniqueName(trackSoundLabel(t, 'synth'), data().tracks.filter((_, j) => j !== i).map((x) => x.name));
  musicStudio.updateLoopTrack(i, { layers: [layer.notes], ...(t.source === 'xy' ? { xy: [layer.xy] } : {}), beats, name, savedId: undefined });
  rt.redo = [];
  rt.redoXy = [];
  rt.cleared = null;
  rt.origin = origin;
  rt.scheduledBeat = playFrom;
  rt.stopAt = null;
  rt.playAt = null;
  rt.phase = phaseAfterRecord(t.afterRecord);
  if (rt.phase === 'overdub') {
    rt.dubFrom = playFrom;
    rt.dubTo = null;
  }
}

/** A start for a beat just gone (a session start heard late) still plays what fell this close behind it, at once. */
const START_CATCH_UP_BEATS = 0.25;

function startTrack(i: number, atBeat?: number): void {
  const rt = rts[i];
  const { beat } = clockNow();
  const given = atBeat !== undefined && Number.isFinite(atBeat);
  if (isAudio(i)) {
    audioEngine()?.play(i, given ? atBeat : undefined);
    rt.stopAt = null;
    rt.playAt = given ? atBeat! : punchAt(beat);
    rt.phase = 'play';
    return;
  }
  // From the next bar line, as audio does, so a loop started alone stays on the bar grid
  // (or from the bar given: a session start).
  const at = given ? atBeat! : punchAt(beat);
  rt.origin = at;
  rt.scheduledBeat = given && at < beat ? Math.max(at, beat - START_CATCH_UP_BEATS) : at;
  rt.stopAt = null;
  rt.playAt = at;
  rt.phase = 'play';
}

/**
 * Start/Stop Sync: while the Link session is stopped (`on`), takes armed on
 * the bar wait for it. When it starts (`on` false) they record from
 * `startBeat`, the bar it started on (the next bar without one). A MIDI take
 * keeps what was played since that bar; an audio take that missed it records
 * from the next one.
 */
export function setLoopSessionHold(on: boolean, startBeat?: number): void {
  sessionHold = on;
  if (on || !host) return;
  const { beat } = clockNow();
  const d = data();
  let changed = false;
  for (let i = 0; i < LOOP_TRACK_COUNT; i++) {
    const rt = rts[i];
    if (!rt.held) continue;
    rt.held = false;
    changed = true;
    if (rt.phase !== 'armed') continue;
    const start = startBeat !== undefined && Number.isFinite(startBeat) ? startBeat : punchAt(beat);
    const bars = isAudio(i) ? d.length || 0 : d.length;
    rt.recStart = start;
    rt.recEnd = bars ? start + bars * BEATS_PER_BAR : null;
  }
  if (changed) {
    publish();
    host.wake();
  }
}

/** Takes waiting for the Link session to start (Start/Stop Sync). */
export function loopTracksHeld(): boolean {
  return rts.some((rt) => rt.held);
}

/** Stop a track on the next bar (now when `now`). */
export function stopLoopTrack(i: number, now = false): void {
  if (!host) return;
  const rt = rts[i];
  const phase = phaseOf(i);
  if (phase === 'armed' || phase === 'record') {
    if (isAudio(i) && !rt.queued) audioEngine()?.cancel(i);
    rt.wait = null;
    rt.queued = false;
    rt.held = false;
    rt.noteFloor = null;
    rt.phase = hasContent(i) ? 'stopped' : 'empty';
  } else if (phase === 'play' || phase === 'overdub') {
    if (isAudio(i)) {
      audioEngine()?.stop(i, data().fadeBars, now);
      // It plays to the next bar: shown as stopping until then.
      rt.playAt = null;
      rt.stopAt = now ? null : punchAt(clockNow().beat);
      if (now) rt.phase = 'stopped';
    } else {
      if (phase === 'overdub') rt.dubTo = Math.max(rt.dubFrom, punchAt(clockNow().beat));
      rt.stopAt = now ? clockNow().beat : punchAt(clockNow().beat);
      if (now) endTrack(i, rt.stopAt);
    }
  }
  publish();
}

/** Start a stopped track on the next bar, or on `atBeat` (a bar line) when given. */
export function startLoopTrack(i: number, atBeat?: number): void {
  if (!host || phaseOf(i) !== 'stopped') return;
  host.now();
  startTrack(i, atBeat);
  publish();
  host.wake();
}

export function stopAllLoopTracks(now = false): void {
  for (let i = 0; i < LOOP_TRACK_COUNT; i++) stopLoopTrack(i, now);
}

export function startAllLoopTracks(): void {
  for (let i = 0; i < LOOP_TRACK_COUNT; i++) if (phaseOf(i) === 'stopped') startLoopTrack(i);
}

/** Play exactly these tracks (a section): the others stop on the bar. */
export function playLoopSection(tracks: readonly number[]): void {
  for (let i = 0; i < LOOP_TRACK_COUNT; i++) {
    const want = tracks.includes(i);
    const p = phaseOf(i);
    if (want && (p === 'stopped' || (p === 'play' && rts[i].stopAt !== null))) {
      rts[i].stopAt = null;
      if (p === 'stopped') startLoopTrack(i);
    }
    else if (!want && (p === 'play' || p === 'overdub')) stopLoopTrack(i);
  }
}

export function toggleLoopMute(i: number): void {
  const muted = !track(i).muted;
  musicStudio.updateLoopTrack(i, { muted });
  if (isAudio(i)) audioEngine()?.setLevel(i, muted ? 0 : track(i).level);
  else if (muted) cutPending(i, clockNow().beat);
}

export function setLoopLevel(i: number, level: number): void {
  const v = Math.max(0, Math.min(1, level));
  musicStudio.updateLoopTrack(i, { level: v });
  if (isAudio(i) && !track(i).muted) audioEngine()?.setLevel(i, v);
}

/** Undo the last layer. Undoing the first layer empties the track. */
export function undoLoopLayer(i: number): boolean {
  const rt = rts[i];
  if (isAudio(i)) {
    const ok = withAudioCause('undo', () => audioEngine()?.undo(i) ?? false);
    if (ok && !hasContent(i)) rt.phase = 'empty';
    publish();
    return ok;
  }
  if (rt.editBefore) {
    musicStudio.updateLoopTrack(i, { layers: rt.editBefore });
    rt.editBefore = null;
    cutPending(i, clockNow().beat);
    publish();
    return true;
  }
  if (rt.cleared && !track(i).layers.length) {
    musicStudio.updateLoopTrack(i, { layers: rt.cleared.layers, beats: rt.cleared.beats, ...(rt.cleared.xy ? { xy: rt.cleared.xy } : {}) });
    rt.cleared = null;
    rt.phase = 'stopped';
    publish();
    return true;
  }
  const stack = stackOf(i);
  if (!stack.layers.length) return false;
  const next = undoLayer(stack);
  keepStack(i, next);
  cutPending(i, clockNow().beat);
  if (!next.layers.length) rt.phase = 'empty';
  publish();
  return true;
}

export function redoLoopLayer(i: number): boolean {
  const rt = rts[i];
  if (isAudio(i)) {
    const ok = withAudioCause('redo', () => audioEngine()?.redo(i) ?? false);
    if (ok && rt.phase === 'empty') rt.phase = 'stopped';
    publish();
    return ok;
  }
  if (!rt.redo.length || !(track(i).beats > 0)) return false;
  keepStack(i, redoLayer(stackOf(i)));
  if (rt.phase === 'empty') rt.phase = 'stopped';
  publish();
  return true;
}

/**
 * Snap a MIDI track's notes to a grid (QUANTIZE_GRIDS). One undo brings the
 * notes back as they were. False when there is nothing to snap.
 */
export function quantizeLoopTrack(i: number, quantize: QuantizeId): boolean {
  const t = track(i);
  const grid = quantizeBeats(quantize);
  if (isAudio(i) || !t.layers.length || !(t.beats > 0) || !(grid > 0)) return false;
  rts[i].editBefore = t.layers;
  musicStudio.updateLoopTrack(i, { layers: quantizeLayers(t.layers, grid, t.beats) });
  cutPending(i, clockNow().beat);
  publish();
  return true;
}

/** Rename a track; the name is kept and used when it is saved to My loops. */
export function renameLoopTrack(i: number, name: string): void {
  musicStudio.updateLoopStation((d) => ({ ...d, tracks: d.tracks.map((t, k) => (k === i ? renameTrack(t, name) : t)) }));
  publish();
}

/** Change a MIDI track's sound (instrument, patch or tone) at any time; what it holds plays on the new one from the next note. */
export function setLoopTrackSound(i: number, sound: LoopSound): void {
  musicStudio.updateLoopStation((d) => ({ ...d, tracks: d.tracks.map((t, k) => (k === i ? setTrackSound(t, sound, INSTRUMENT_LABELS) : t)) }));
  cutPending(i, clockNow().beat);
  if (looperFocus && selectedLoopTrack() === i) followTrackSound(track(i));
  publish();
}

/** Another instrument for a MIDI track (its patch and tone go). */
export function setLoopTrackInstrument(i: number, instrument: InstrumentId | null): void {
  setLoopTrackSound(i, { instrument });
}

/** The keys play the selected loop track's sound, so what is recorded sounds as it will play. */
function followTrackSound(t: LoopTrackData | undefined): void {
  if (!t || t.kind !== 'midi' || !t.instrument || t.source) return;
  const s = get(musicStudio);
  if (s.instrument !== t.instrument) musicStudio.setInstrument(t.instrument);
  if (t.instrument === 'synth' || t.instrument === 'keys') {
    if (t.tone) { if ((t.instrument === 'synth' ? s.synthTone : s.keysTone) !== t.tone) musicStudio.setTone(t.instrument, t.tone); }
    else if (t.patch && t.instrument === 'synth' && (s.synthPatch !== t.patch || s.synthTone)) musicStudio.setSynthPatch(t.patch as SynthPatch);
    else if (t.patch && t.instrument === 'keys' && (s.keysPatch !== t.patch || s.keysTone)) musicStudio.setKeysPatch(t.patch as KeysPatch);
  }
}

/** Empty a track (one undo brings it back). */
export function clearLoopTrack(i: number): void {
  const rt = rts[i];
  stopLoopTrack(i, true);
  if (isAudio(i)) {
    clearTimeout(saveTimers.get(i));
    saveTimers.delete(i);
    bumpGen(i);
    withAudioCause('clear', () => audioEngine()?.clear(i));
  } else {
    const t = track(i);
    rt.cleared = t.layers.length ? { layers: t.layers, beats: t.beats, ...(t.source === 'xy' ? { xy: t.xy ?? [] } : {}) } : null;
    musicStudio.updateLoopTrack(i, { layers: [], ...(t.source === 'xy' ? { xy: [] } : {}), name: '', customName: undefined, savedId: undefined });
  }
  rt.redo = [];
  rt.redoXy = [];
  rt.phase = 'empty';
  publish();
}

/** Put notes on a MIDI track from outside (the library or the quick editor): replaces its layers with one. */
export function loadMidiIntoTrack(
  i: number,
  loop: { name: string; beats: number; notes: RecordedNote[]; instrument: InstrumentId | null; tone?: string; savedId?: string; source?: LoopSource; xy?: XyPoint[] },
  play = true,
): void {
  if (!host) return;
  const rt = rts[i];
  stopLoopTrack(i, true);
  const source = isLoopSource(loop.source) ? loop.source : undefined;
  musicStudio.updateLoopTrack(i, {
    kind: 'midi',
    name: loop.name,
    beats: loop.beats,
    layers: [loop.notes.map((n) => ({ ...n }))],
    instrument: source ? SOURCE_INSTRUMENT[source] : loop.instrument ?? get(musicStudio).instrument,
    tone: source ? undefined : loop.tone,
    patch: source ? undefined : track(i).patch,
    source,
    xy: source === 'xy' ? [normalizeXyPoints(loop.xy, loop.beats)] : undefined,
    savedId: loop.savedId,
  });
  rt.redo = [];
  rt.redoXy = [];
  rt.cleared = null;
  rt.phase = 'stopped';
  if (play) startLoopTrack(i);
  publish();
}

/** Replace a MIDI track's layers (the quick editor's edits). */
export function setTrackLayers(i: number, layers: MidiLayer[], beats = track(i).beats): void {
  const t = track(i);
  // An XY track's moves follow a new length (repeated when it doubled, cut when it halved).
  const xy = t.source === 'xy' ? alignXy(t.xy, layers.length).map((l) => fitXy(l, t.beats, beats)) : undefined;
  musicStudio.updateLoopTrack(i, { layers, beats, ...(xy ? { xy } : {}) });
  cutPending(i, clockNow().beat);
  // Notes already scheduled ahead play as they were; the next window reads the edit.
  publish();
}

/** A MIDI track's notes as Audio Lab's undo history keeps them. */
export interface LoopNotes {
  layers: MidiLayer[];
  beats: number;
  xy: XyLayer[] | undefined;
  name: string;
}

/**
 * Put a MIDI track's notes back as they were (Audio Lab's undo and redo).
 * The track's own layer redo and Clear's undo are dropped: the history
 * holds those steps now.
 */
export function restoreLoopNotes(i: number, notes: LoopNotes): void {
  if (track(i)?.kind !== 'midi') return;
  const rt = rts[i];
  rt.redo = [];
  rt.redoXy = [];
  rt.cleared = null;
  rt.editBefore = null;
  musicStudio.updateLoopTrack(i, { layers: notes.layers, beats: notes.beats, xy: notes.xy, name: notes.name });
  cutPending(i, clockNow().beat);
  publish();
}

/**
 * The full clip editor on a MIDI track: the loop goes into the session as a
 * clip for the editor to work on, and every edit there replaces the track's
 * layers with the edited notes (one undo restores the layers as they were).
 * When the editor moves on, the clip leaves the session again.
 */
export function openTrackInFullEditor(i: number, setEditorId: (id: string | null) => void, editorId: { subscribe: (fn: (v: string | null) => void) => () => void }): void {
  const t = track(i);
  // A tab instrument's loop (XY, shots, pads) has no clip to play it: the quick editor edits it.
  if (!(t.beats > 0) || !t.layers.length || t.source) return;
  const st = get(musicStudio);
  const instrument = t.instrument ?? st.instrument;
  const notes = flattenMidi({ layers: t.layers, redo: [] }).map(({ layer: _l, ...n }) => n);
  const loop: RecordedLoop = { kind: 'recorded', id: generateUUID(), name: t.name || INSTRUMENT_LABELS[instrument], role: roleForRecording(instrument, notes), instrument, beats: t.beats, notes, createdAt: Date.now() };
  const clip = clipFromRecording(loop);
  // The clip is the editor's working copy, not an edit to the session.
  outsideHistory(() => musicStudio.addSessionClip(loop.role, clip));
  const before = t.layers;
  let last = clip.notes;
  let lastBeats = clip.beats;
  let opened = false;
  let stopStudio: (() => void) | null = null;
  let stopEditor: (() => void) | null = null;
  const finish = () => {
    stopStudio?.();
    stopEditor?.();
    const s = get(musicStudio);
    const found = findClip(s.session, clip.id);
    if (found) outsideHistory(() => musicStudio.setSessionClip(found.track, found.row, null));
  };
  stopStudio = musicStudio.subscribe((s) => {
    const found = findClip(s.session, clip.id);
    if (!found || found.clip.kind !== 'notes') return;
    if (found.clip.notes === last && found.clip.beats === lastBeats) return;
    last = found.clip.notes;
    lastBeats = found.clip.beats;
    const beats = Math.max(BEATS_PER_BAR, Math.round(found.clip.beats / BEATS_PER_BAR) * BEATS_PER_BAR);
    rts[i].editBefore ??= before;
    queueMicrotask(() => setTrackLayers(i, [found.clip.kind === 'notes' ? found.clip.notes.filter((n) => n.beat < beats).map((n) => ({ ...n })) : []], beats));
  });
  stopEditor = editorId.subscribe((id) => {
    if (id === clip.id) opened = true;
    else if (opened) queueMicrotask(finish);
  });
  setEditorId(clip.id);
}

/** The first track with nothing on it, of a kind (or any), or -1. */
export function firstEmptyTrack(kind?: 'midi' | 'audio'): number {
  for (let i = 0; i < LOOP_TRACK_COUNT; i++) {
    if (phaseOf(i) === 'empty' && !loadingInto.has(i) && (!kind || track(i).kind === kind)) return i;
  }
  return -1;
}

/** Kill: recordings and layers not finished are dropped; what is kept stops. */
export function killLoopStation(): void {
  for (let i = 0; i < LOOP_TRACK_COUNT; i++) {
    const rt = rts[i];
    if (rt.phase === 'armed' || rt.phase === 'record') rt.phase = hasContent(i) ? 'stopped' : 'empty';
    rt.held = false;
    if (rt.phase === 'overdub') rt.phase = 'play';
    if (rt.phase === 'play') {
      endTrack(i, clockNow().beat);
      rt.phase = 'stopped';
    }
  }
  audioEngine()?.kill();
  publish();
}

/** A project was loaded: tracks start again from what it holds. */
export function resetLoopStation(): void {
  for (let i = 0; i < LOOP_TRACK_COUNT; i++) {
    const rt = rts[i];
    if (rt.phase === 'play' || rt.phase === 'overdub') endTrack(i, clockNow().beat);
    rts[i] = freshRt();
  }
  for (const t of saveTimers.values()) clearTimeout(t);
  saveTimers.clear();
  for (let i = 0; i < LOOP_TRACK_COUNT; i++) bumpGen(i);
  // Clearing the old project's audio must not write over the new project's saved loops.
  restoring = true;
  wiredEngine?.clearAll();
  restoring = false;
  restored = false;
  publish();
}

// ── Scheduling ──

function endTrack(i: number, at: number): void {
  cutPending(i, at);
  const rt = rts[i];
  rt.stopAt = null;
  rt.phase = 'stopped';
}

function cutPending(i: number, at: number): void {
  const rt = rts[i];
  const time = host?.now() ?? 0;
  const cut = (e: NoteEvent) => (host?.cut ? host.cut(e) : host?.send(e));
  for (const p of rt.pendingOffs) if (p.offBeat > at) cut({ ...withTone(noteOff(p.instrument, p.note, 'sequencer', time), p.tone), loopTrack: i, insertChannel: loopFxChannel(i), ...(p.patch ? { patch: p.patch } : {}) });
  rt.pendingOffs = [];
  for (const p of rt.xyOffs) cut({ ...withTone(noteOff('xy', p.note, 'sequencer', time), p.tone), loopTrack: i, insertChannel: loopFxChannel(i) });
  rt.xyOffs = [];
  // The XY voice and a latched arp on its tone let go, and the moves booked ahead are dropped.
  if (rt.xySounding) host?.letGoXy?.(i);
  rt.xySounding = false;
}

/** Seconds the loops are scheduled early (see StationHost.lead). */
function leadSeconds(): number {
  const lead = host?.lead?.() ?? 0;
  return Number.isFinite(lead) ? lead : 0;
}

const withTone = (event: NoteEvent, tone?: string): NoteEvent => (tone ? { ...event, tone } : event);

/** A pending state showed on the last tick: one more publish clears it once its bar has passed. */
let hadPending = false;

/** Called from the runtime's scheduler tick. */
export function scheduleStation(lookaheadSeconds: number): void {
  if (!host) return;
  const now = host.now();
  const { beat, beatMs } = clockNow();
  const lead = leadSeconds();
  // Scheduled `lead` early, so the window reaches that much further ahead too.
  const horizon = beat + ((lookaheadSeconds + Math.max(0, lead)) * 1000) / beatMs;
  const timeAt = (b: number) => Math.max(now, now + ((b - beat) * beatMs) / 1000 - lead);
  let changed = false;
  for (let i = 0; i < LOOP_TRACK_COUNT; i++) {
    if (isAudio(i)) {
      changed = syncAudioPhase(i, beat) || changed;
      continue;
    }
    changed = stepMidi(i, beat, horizon, timeAt, (Math.max(0, lead) * 1000) / beatMs) || changed;
  }
  scheduleClicks(beat, horizon, timeAt);
  stepSections(beat);
  // A pending stop, start or punch shows until its bar: publish while one waits (the view drops repeats).
  const pending = rts.some((rt) => rt.wait || rt.queued || rt.held || rt.stopAt !== null || rt.dubTo !== null || (rt.playAt !== null && rt.playAt > beat) || (rt.phase === 'overdub' && rt.dubFrom > beat));
  if (changed || pending || hadPending) publish();
  hadPending = pending;
}

function stepMidi(i: number, beat: number, horizon: number, timeAt: (b: number) => number, leadBeats = 0): boolean {
  const rt = rts[i];
  let changed = false;
  if (rt.phase === 'armed' && rt.wait) {
    // Waits as long as it takes: the take starts with the first note (after any count-in).
    const first = beat >= rt.wait.from - EARLY_GRACE_BEATS ? firstNote(i, rt.wait.from - EARLY_GRACE_BEATS, beat + 1e-6) : null;
    if (first !== null) {
      startOnFirstNote(i, first);
      changed = true;
    }
  } else if (rt.phase === 'armed' && !rt.held && beat >= rt.recStart) {
    rt.phase = 'record';
    changed = true;
  }
  // Closed the lead early too, so the loop's first pass goes out on time.
  if (rt.phase === 'record' && rt.recEnd !== null && beat >= rt.recEnd - 0.02 - leadBeats) {
    const beats = rt.recEnd - rt.recStart;
    // The loop starts where the take did (the first note's bar), never with the wait before it. A
    // take closed a beat late keeps the notes since, wrapped onto its start.
    const from = rt.noteFloor ?? rt.recStart;
    const layer = takeLayer(i, from, Math.max(rt.recEnd, beat), rt.recStart, beats, captured(), true);
    rt.noteFloor = null;
    // Closed on a bar already gone: it plays on from now (the notes since were heard live).
    commitFirstLayer(i, layer, beats, rt.recStart, beat - rt.recEnd > 0.25 ? beat : rt.recEnd);
    changed = true;
  }
  if (rt.phase === 'record' && rt.recEnd === null && beat - rt.recStart >= MAX_MIDI_LOOP_BARS * BEATS_PER_BAR) {
    closeRecord(i, beat);
  }
  if (rt.phase === 'overdub') changed = stepOverdub(i, beat) || changed;
  if ((rt.phase === 'play' || rt.phase === 'overdub') && track(i).beats > 0) {
    schedulePlay(i, beat, horizon, timeAt);
    if (rt.stopAt !== null && beat >= rt.stopAt) {
      endTrack(i, rt.stopAt);
      changed = true;
    }
  }
  return changed;
}

/** Overdub: each pass (or the part of it between punch in and out) that adds notes becomes a layer. */
function stepOverdub(i: number, beat: number): boolean {
  const rt = rts[i];
  const t = track(i);
  if (!(t.beats > 0) || beat < rt.dubFrom) return false;
  const end = Math.min(passEnd(rt.origin, t.beats, rt.dubFrom), rt.dubTo ?? Infinity);
  if (beat < end - 0.02) return false;
  const layer = takeLayer(i, rt.dubFrom, end, rt.origin, t.beats);
  if (layer.notes.length || layer.xy.length) {
    rt.editBefore = null;
    keepStack(i, pushLayer(stackOf(i), layer, mergeLayers), { savedId: undefined });
    // Its notes from the window already scheduled ahead go out now.
    catchUp(i, layer, end);
  }
  rt.dubFrom = end;
  if (rt.dubTo !== null && end >= rt.dubTo) {
    rt.phase = 'play';
    rt.dubTo = null;
  }
  return true;
}

function catchUp(i: number, layer: Layer, from: number): void {
  const rt = rts[i];
  if (rt.scheduledBeat <= from || track(i).muted) return;
  const { beat, beatMs } = clockNow();
  const now = host!.now();
  const lead = leadSeconds();
  const timeAt = (b: number) => Math.max(now, now + ((b - beat) * beatMs) / 1000 - lead);
  playWindow(i, layer.notes, layer.xy, from, rt.scheduledBeat, timeAt);
}

function schedulePlay(i: number, beat: number, horizon: number, timeAt: (b: number) => number): void {
  const rt = rts[i];
  const t = track(i);
  const until = rt.stopAt === null ? horizon : Math.min(horizon, rt.stopAt);
  if (until > rt.scheduledBeat) {
    if (!t.muted) playWindow(i, flattenMidi({ layers: t.layers, redo: [] }), t.source === 'xy' ? mergeXy(...(t.xy ?? [])) : [], rt.scheduledBeat, until, timeAt);
    rt.scheduledBeat = until;
  }
  // XY note-offs go out when they come due, in order with the notes.
  if (rt.xyOffs.length) sendXyEvents(i, [], until, timeAt);
  rt.pendingOffs = rt.pendingOffs.filter((p) => p.offBeat > beat);
}

/** A loop's notes (and XY moves) in [from, to), out to the sound it plays on. */
function playWindow(i: number, notes: MidiLayer, xy: XyLayer, from: number, to: number, timeAt: (b: number) => number): void {
  const rt = rts[i];
  const t = track(i);
  const due = loopNotesInWindow(notes, rt.origin, t.beats, from, to);
  if (t.source === 'xy') {
    for (const p of loopXyInWindow(xy, rt.origin, t.beats, from, to)) host!.moveXy?.(p.x, p.y, timeAt(p.at), i);
    sendXyEvents(i, due, to, timeAt);
    return;
  }
  for (const n of due) sendNote(i, n, n.at, timeAt);
}

/**
 * An XY track's notes and the offs due before `to`, sent in time order (an
 * on before an off at the same time), as the pad sends them: the new note
 * first, so the voice glides instead of restarting.
 */
function sendXyEvents(i: number, ons: Array<RecordedNote & { at: number }>, to: number, timeAt: (b: number) => number): void {
  const rt = rts[i];
  const t = track(i);
  const tone = xyTone();
  const own = { loopTrack: i, insertChannel: loopFxChannel(i) };
  const events: Array<{ at: number; on: boolean; note: number; velocity: number; tone?: string }> = [];
  for (const n of ons) {
    const velocity = loopNoteVelocity(n.velocity, t.level);
    if (velocity <= 0) continue;
    events.push({ at: n.at, on: true, note: n.note, velocity, tone });
    rt.xyOffs.push({ note: n.note, offBeat: rt.stopAt === null ? n.at + n.dur : Math.min(n.at + n.dur, rt.stopAt), tone });
  }
  const later: Rt['xyOffs'] = [];
  for (const off of rt.xyOffs) {
    if (off.offBeat < to) events.push({ at: off.offBeat, on: false, note: off.note, velocity: 0, tone: off.tone });
    else later.push(off);
  }
  rt.xyOffs = later;
  events.sort((a, b) => a.at - b.at || Number(b.on) - Number(a.on));
  for (const e of events) {
    if (e.on) {
      rt.xySounding = true;
      host!.send({ ...withTone(noteOn('xy', e.note, e.velocity, 'sequencer', timeAt(e.at)), e.tone), ...own });
    } else {
      host!.send({ ...withTone(noteOff('xy', e.note, 'sequencer', timeAt(e.at)), e.tone), ...own });
    }
  }
}

/** The XY pad's tone as the tab plays it (its sound in the pad's header), or its own. */
function xyTone(): string | undefined {
  return get(musicStudio).dress?.xy?.tone || undefined;
}

/** A loop note's velocity at fader `level` (0–1): scaled straight, 0 silent. */
export function loopNoteVelocity(velocity: number, level: number): number {
  const v = velocity * Math.max(0, Math.min(1, level));
  return v > 1e-4 ? v : 0;
}

function sendNote(i: number, n: RecordedNote, at: number, timeAt: (b: number) => number): void {
  const rt = rts[i];
  const t = track(i);
  const instrument = t.instrument ?? 'synth';
  // The fader scales the note straight (no floor): at 0 the track is silent and sends nothing.
  const velocity = loopNoteVelocity(n.velocity, t.level);
  if (velocity <= 0) return;
  const offBeat = rt.stopAt === null ? at + n.dur : Math.min(at + n.dur, rt.stopAt);
  if (t.source === 'dub' || t.source === 'pads') {
    // A hit on the tab's own instrument: the same shot or pad, as tapped.
    host!.hit?.(t.source, n.note, velocity, timeAt(at), Math.max(0, timeAt(offBeat) - timeAt(at)), i);
    return;
  }
  // Its own sound: the track's patch, and its own effects chain before the instrument's.
  const own = { loopTrack: i, insertChannel: loopFxChannel(i), ...(t.patch && !t.tone ? { patch: t.patch } : {}) };
  host!.send({ ...withTone(noteOn(instrument, n.note, velocity, 'sequencer', timeAt(at)), t.tone), ...own });
  host!.send({ ...withTone(noteOff(instrument, n.note, 'sequencer', timeAt(offBeat)), t.tone), ...own });
  rt.pendingOffs.push({ note: n.note, offBeat, instrument, tone: t.tone, ...(t.patch && !t.tone ? { patch: t.patch } : {}) });
}

/** Count-in clicks, and a click while recording when nothing else keeps time. */
function scheduleClicks(beat: number, horizon: number, timeAt: (b: number) => number): void {
  // Over a set already playing (Link, Live) the band keeps time: no clicks at all.
  const silent = host!.clockExternal?.() ?? false;
  const quiet = !host!.clockBusy() && !rts.some((r) => r.phase === 'play' || r.phase === 'overdub');
  for (const rt of rts) {
    if (rt.phase !== 'armed' && !(rt.phase === 'record' && rt.freeSince === null)) continue;
    for (let b = Math.max(rt.clickBeat, Math.ceil(beat - 1e-6)); b < horizon; b++) {
      if (!silent && (b < rt.recStart || quiet)) host!.click(timeAt(b), b % BEATS_PER_BAR === 0);
      rt.clickBeat = b + 1;
    }
  }
}

/** Audio tracks: their recorder says when a take has come back. */
function syncAudioPhase(i: number, beat: number): boolean {
  const rt = rts[i];
  const audio = audioEngine();
  if (!audio) return false;
  if (rt.queued) {
    if (rt.held) return false;
    // Its turn once the other audio take is in.
    if (rts.some((r, j) => j !== i && isAudio(j) && (r.phase === 'armed' || r.phase === 'record'))) return false;
    rt.queued = false;
    const d = data();
    const start = Math.max(rt.recStart, punchAt(beat));
    if (!audio.canRecord(i) || !audio.record(i, { startBeat: start, bars: d.length || 0, free: false })) {
      rt.phase = hasContent(i) ? 'stopped' : 'empty';
      return true;
    }
    bumpGen(i);
    rt.recStart = start;
    rt.recEnd = d.length ? start + d.length * BEATS_PER_BAR : null;
    return true;
  }
  const state = audio.state(i);
  let next = rt.phase;
  if (rt.phase === 'armed' && state === 'record') next = 'record';
  if ((rt.phase === 'armed' || rt.phase === 'record') && (state === 'play' || state === 'overdub')) {
    next = phaseAfterRecord(track(i).afterRecord);
    if (next === 'overdub' && state !== 'overdub') audio.overdub(i, true);
    if (next === 'play' && state === 'overdub') audio.overdub(i, false);
    rt.freeSince = null;
  }
  if ((rt.phase === 'armed' || rt.phase === 'record') && state === 'empty') next = 'empty';
  // A punch-out records to its bar: overdub until then.
  if (rt.phase === 'overdub' && state === 'play' && (rt.dubTo === null || beat >= rt.dubTo - 0.02)) {
    next = 'play';
    rt.dubTo = null;
  }
  // A stop plays to its bar: playing until then.
  if ((rt.phase === 'play' || rt.phase === 'overdub') && (state === 'stopped' || state === 'empty') && (rt.stopAt === null || beat >= rt.stopAt - 0.02)) {
    next = state === 'empty' ? 'empty' : 'stopped';
    rt.stopAt = null;
    rt.dubTo = null;
  }
  if (next === rt.phase) return false;
  rt.phase = next;
  return true;
}

// ── Saving ──

/** The latency audio recordings are shifted by, in ms; null before the audio runs. */
export function loopLatencyMs(): number | null {
  return audioEngine()?.latencyMs() ?? null;
}

/**
 * The loopback Measure on track `i`'s input: sets the manual offset so the
 * total matches the round trip heard. Returns the round trip in ms, or null.
 */
export async function measureLoopLatency(i: number): Promise<number | null> {
  const audio = audioEngine();
  if (!audio) return null;
  const roundTrip = await audio.measureLatency(i);
  if (roundTrip === null) return null;
  // What the system reports alone: the total is clamped at 0, so a negative offset cannot be taken back out of it.
  const reported = audio.reportedLatencyMs ? audio.reportedLatencyMs() : audio.latencyMs() - data().latencyMs;
  musicStudio.updateLoopStation((d) => ({ ...d, latencyMs: Math.max(-200, Math.min(500, Math.round(roundTrip - reported))) }));
  return roundTrip;
}

/** An audio track's layers' shapes, for the loop lanes. */
export function audioLayerPeaks(i: number, n = 512): Float32Array[] {
  return isAudio(i) ? audioEngine()?.layerPeaks(i, n) ?? [] : [];
}

// ── Sections ──

export interface SectionState {
  /** The section playing, the one waiting for its bar, and that bar's beat. */
  now: string | null;
  next: string | null;
  at: number | null;
}
export const loopSectionState = writable<SectionState>({ now: null, next: null, at: null });

/** Launch a section on the next bar: its tracks start, the others stop. */
export function launchLoopSection(id: string): void {
  const sec = data().sections.find((x) => x.id === id);
  if (!sec || !host) return;
  host.now();
  playLoopSection(sec.tracks);
  loopSectionState.update((st) => ({ ...st, next: id, at: punchAt(clockNow().beat) }));
  host.wake();
}

/** The section after the one playing (or the first), on the next bar. */
export function nextLoopSection(): void {
  const list = data().sections;
  if (!list.length) return;
  const st = get(loopSectionState);
  const from = st.next ?? st.now;
  const i = list.findIndex((x) => x.id === from);
  launchLoopSection(list[(i + 1) % list.length].id);
}

function stepSections(beat: number): void {
  const st = get(loopSectionState);
  if (st.next && st.at !== null && beat >= st.at) loopSectionState.set({ now: st.next, next: null, at: null });
}

/** An audio track's shape, for the panels. */
export function audioPeaks(i: number, n: number): number[] {
  return isAudio(i) ? audioEngine()?.peaks(i, n) ?? [] : [];
}

/** The name a save starts with: "Keys 3 · 4 bars · 120 · A min". */
export function suggestedLoopName(i: number): string {
  const t = track(i);
  const s = get(musicStudio);
  const bars = isAudio(i) ? audioEngine()?.bars(i) ?? 0 : Math.round(t.beats / BEATS_PER_BAR);
  if (t.customName && t.name) return t.name;
  const label = t.name.split(' · ')[0] || (isAudio(i) ? `Audio ${i + 1}` : trackSoundLabel(t, s.instrument));
  return autoLoopName(label, Math.max(1, bars), launchClockTempo(), isAudio(i) ? null : s.key);
}

/**
 * Save a track to My loops (it stays on the track). MIDI goes in as notes
 * and is also kept in the session as a clip; audio as a WAV. Returns the id.
 */
export async function saveLoopTrack(i: number, name = suggestedLoopName(i)): Promise<string | null> {
  const t = track(i);
  const s = get(musicStudio);
  if (isAudio(i)) {
    const audio = audioEngine();
    const wav = audio?.wav(i) ?? null;
    if (!audio || !wav) return null;
    const id = await saveUserLoop({ kind: 'audio', name, bars: audio.bars(i), beats: audio.bars(i) * BEATS_PER_BAR, bpm: audio.bpm(i), key: null, instrument: null, notes: [], createdAt: Date.now() }, wav);
    musicStudio.updateLoopTrack(i, { savedId: id, name: t.name || name });
    await audioTrackToSession(i, name).catch((err) => console.warn('[LoopStation] Could not put the loop in the session:', err));
    publish();
    return id;
  }
  if (!t.layers.length || !(t.beats > 0)) return null;
  const notes = flattenMidi({ layers: t.layers, redo: [] }).map(({ layer: _layer, ...n }) => n);
  const instrument = t.instrument ?? s.instrument;
  const id = await saveUserLoop({
    kind: 'midi',
    name,
    bars: Math.max(1, Math.round(t.beats / BEATS_PER_BAR)),
    beats: t.beats,
    bpm: launchClockTempo(),
    key: { ...s.key },
    instrument,
    ...(t.tone && !t.source ? { tone: t.tone } : {}),
    ...(t.source ? { source: t.source } : {}),
    ...(t.source === 'xy' ? { xy: mergeXy(...(t.xy ?? [])) } : {}),
    notes,
    createdAt: Date.now(),
  });
  if (t.source) {
    // A tab instrument's loop plays from the looper only: no session clip for it.
    musicStudio.updateLoopTrack(i, { savedId: id, name: t.name || name.split(' · ')[0] });
    publish();
    return id;
  }
  const loop: RecordedLoop = { kind: 'recorded', id: generateUUID(), name, role: roleForRecording(instrument, notes), instrument, beats: t.beats, notes, createdAt: Date.now() };
  musicStudio.addSessionClip(loop.role, clipFromRecording(loop));
  musicStudio.updateLoopTrack(i, { savedId: id, name: t.name || name.split(' · ')[0] });
  publish();
  return id;
}

/**
 * An audio track's loop as an audio clip in the session grid (its WAV a
 * project asset), in the texture part's first empty slot. Returns the clip id.
 */
export async function audioTrackToSession(i: number, name = suggestedLoopName(i)): Promise<string | null> {
  const audio = audioEngine();
  const wav = audio?.wav(i) ?? null;
  if (!audio || !wav) return null;
  const captured = await createAssetRefFromGeneratedBlob(new Blob([wav.buffer as ArrayBuffer], { type: 'audio/wav' }), `${name}.wav`, 'audio/wav', undefined, { preferFile: true });
  const path = captured.assetRef.originalPath;
  const id = generateUUID();
  musicStudio.addSessionClip('texture', {
    kind: 'audio', id, name, bars: audio.bars(i), bpm: Math.round(audio.bpm(i) * 100) / 100,
    src: path ? pathToFileUrl(path) : captured.runtimeUrl, _assetRef: captured.assetRef, level: track(i).level,
  });
  return id;
}

/** Put a My loops loop on a track (the selected one when it fits, else the first empty one of its kind) and play it. */
export async function loadUserLoopToTrack(id: string, target?: number): Promise<number> {
  const loop = await readUserLoop(id);
  if (!loop) return -1;
  const kind = loop.kind;
  let i = target ?? selectedLoopTrack();
  if (track(i)?.kind !== kind || phaseOf(i) !== 'empty' || loadingInto.has(i)) i = firstEmptyTrack(kind);
  if (i < 0) {
    loopNotice('No empty loop track');
    return -1;
  }
  if (kind === 'audio') {
    const audio = audioEngine();
    // A new take on this track: writes or restores still under way for it stand down.
    bumpGen(i);
    if (!audio || !loop.wav) return -1;
    // Reserve the track while decoding, so another load picks a different
    // one. Only this reservation may install: a recording, Clear, a project
    // change or another load on this track moves its generation on, and a
    // decode that finishes after that is dropped without touching the track.
    const gen = gens[i];
    loadingInto.add(i);
    let decoded: DecodedLoop | null;
    try {
      decoded = await audio.decode(loop.wav);
    } finally {
      loadingInto.delete(i);
    }
    if (!decoded || gens[i] !== gen || audioEngine() !== audio || phaseOf(i) !== 'empty') return -1;
    audio.install(i, decoded, loop.bars);
    musicStudio.updateLoopTrack(i, { name: loop.name, savedId: loop.id });
    audio.setLevel(i, track(i).muted ? 0 : track(i).level);
    rts[i].phase = 'stopped';
    startLoopTrack(i);
    return i;
  }
  const instrument = INSTRUMENTS.includes(loop.instrument as InstrumentId) ? (loop.instrument as InstrumentId) : null;
  loadMidiIntoTrack(i, { name: loop.name, beats: loop.beats, notes: loop.notes, instrument, tone: loop.tone, savedId: loop.id, source: isLoopSource(loop.source) ? loop.source : undefined, xy: loop.xy });
  selectLoopTrack(i);
  return i;
}

/** Put a MIDI loop from My loops into the session grid, in its part's first empty slot. */
export async function insertUserLoopInSession(id: string): Promise<boolean> {
  const loop = await readUserLoop(id);
  // A tab instrument's loop (XY, shots, pads) has no clip to play it.
  if (!loop || loop.kind !== 'midi' || loop.source) return false;
  const instrument = INSTRUMENTS.includes(loop.instrument as InstrumentId) ? (loop.instrument as InstrumentId) : get(musicStudio).instrument;
  const rec: RecordedLoop = { kind: 'recorded', id: generateUUID(), name: loop.name, role: roleForRecording(instrument, loop.notes), instrument, beats: Math.min(loop.beats, MAX_LOOP_BARS * BEATS_PER_BAR), notes: loop.notes.filter((n) => n.beat < MAX_LOOP_BARS * BEATS_PER_BAR), createdAt: Date.now() };
  musicStudio.addSessionClip(rec.role, { ...clipFromRecording(rec), ...(loop.tone ? { tone: loop.tone } : {}) });
  return true;
}

/** The words for each notice, wherever the looper was played from (the Looper page, the session bar, a pedal). */
export function loopNoticeText(message: string): string {
  return message === 'Too short' ? 'Too short: a loop needs at least a beat.' : message === 'Nothing was played' ? 'Nothing was played, so no loop was made.' : 'No empty loop track for it. Clear a track first.';
}

function loopNotice(message: string): void {
  if (noticeListener) noticeListener(message);
  else showToast(loopNoticeText(message), 'info');
}

let noticeListener: ((message: string) => void) | null = null;
/** Where the station's short notices ("Too short") go. */
export function onLoopNotice(listener: ((message: string) => void) | null): void {
  noticeListener = listener;
}

// ── Publishing ──

export function publish(): void {
  const audio = audioEngine() ?? null;
  const beat = host ? clockNow().beat : 0;
  const pendingOf = (rt: Rt, phase: TrackPhase): TrackView['pending'] =>
    (phase === 'play' || phase === 'overdub') && rt.stopAt !== null ? 'stop'
      : phase === 'overdub' && rt.dubTo !== null ? 'punch-out'
        : phase === 'overdub' && rt.dubFrom > beat + 1e-6 ? 'punch-in'
          : phase === 'play' && rt.playAt !== null && rt.playAt > beat + 1e-6 ? 'play'
            : null;
  const tracks = rts.map((rt, i): TrackView => {
    const phase = phaseOf(i);
    const t = track(i);
    // Waiting over playing loops: the playhead runs round the longest of them.
    const grid = rt.wait && rt.wait.grid !== null ? gridAnchor(i) : null;
    const waiting = { waiting: !!rt.wait || rt.queued || rt.held, waitOrigin: grid?.origin ?? 0, waitBeats: grid?.beats ?? 0 };
    if (t.kind === 'audio') {
      const info = audio?.info(i);
      return {
        phase,
        startBeat: rt.recStart,
        endBeat: rt.recEnd,
        origin: info?.originBeat ?? 0,
        beats: (info?.bars ?? 0) * BEATS_PER_BAR,
        layers: info?.layers ?? 0,
        redo: info?.redo ?? 0,
        pending: pendingOf(rt, phase),
        ...waiting,
        waiting: false,
        setsTempo: rt.freeSince !== null,
        noInput: audio ? !audio.canRecord(i) && !(info?.layers) : false,
      };
    }
    return {
      phase,
      startBeat: rt.recStart,
      endBeat: rt.recEnd,
      origin: rt.origin,
      beats: t.beats,
      layers: t.layers.length,
      redo: rt.redo.length,
      pending: pendingOf(rt, phase),
      ...waiting,
      setsTempo: rt.freeSince !== null || (!!rt.wait && rt.wait.grid === null && !data().length),
      noInput: false,
    };
  });
  loopStationView.update((v) => {
    const same = v.tracks.length === tracks.length && v.tracks.every((x, i) => JSON.stringify(x) === JSON.stringify(tracks[i]));
    return same ? v : { ...v, tracks };
  });
}

/** For tests: the runtime state of a track. */
export function _trackRuntime(i: number): Readonly<Rt> {
  return rts[i];
}

/** For tests: forget everything. */
export function _resetStationForTests(): void {
  for (let i = 0; i < LOOP_TRACK_COUNT; i++) rts[i] = freshRt();
  xyMoves = [];
  hitsPlayed.clear();
  host = null;
  sessionHold = false;
}

export { emptyStack };
