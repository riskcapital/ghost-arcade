/**
 * The running music studio.
 *
 * Every input (letter keys, on-screen keys, MIDI, the step sequencer, take
 * replay) becomes a NoteEvent and goes through `send()`, which keeps count of
 * held notes and puts the event on the note bus. On the bus:
 *  - the audio engine plays it,
 *  - the note visuals queue it for the shader inputs,
 *  - the recorder captures it while a take is recording,
 *  - the panel lights the key or pad.
 *
 * The sequencer and replay schedule a little ahead on the audio clock, so
 * timing does not depend on frame rate. Once a frame, the visuals advance to
 * the audio clock and their values are written into every playing VJ shader
 * clip that declares note inputs.
 */

import { outsideHistory } from './historyGate';
import { bringStack, dropStack } from './stackRuntime';
import { toneById } from './tone/tones';
import { derived, get, writable } from 'svelte/store';
import { project } from '../stores/layers';
import { hostWatch, studioHosted } from './studioHostWatch';
import { watchStudioCells } from './studioCells';
import { vjClipLauncher, type VJDeck } from '../stores/vjClipLauncher';
import { LiveFrameWriter } from '../audio/liveParams';
import { launchClockFollowsLink, launchClockPosition, launchClockTempo, nextLaunchBoundary } from '../stores/launchClock';
import { externalClockBusy, linkLeadSeconds } from './linkSync';
import { parseISF } from '../isf/parser';
import { generateUUID } from '../utils/uuid';
import { MusicAudioEngine } from './audioEngine';
import {
  DRUM_NOTES,
  DRUM_VOICES,
  HeldNotes,
  INSTRUMENTS,
  drumVoiceForNote,
  noteBus,
  noteOff,
  noteOn,
  type DrumVoice,
  type InstrumentId,
  type NoteEvent,
  type NoteSource,
} from './noteEvents';
import { NOTE_DRIVEN_INPUTS, NOTE_MODE_INPUT, NoteVisualState } from './noteVisuals';
import {
  VOICE_AUTO_INPUT,
  VOICE_DRIVEN_INPUTS,
  VOICE_SOURCE_INPUT,
  VoiceSignals,
  sourcesForEvent,
  voiceSourceAt,
  type SourceContext,
} from './visualVoices';
import type { DrumKit, DrumSound, DrumTweak } from './tone/toneTypes';
import { TakeRecorder, takeEventsBetween, type Take } from './recording';
import { beatTick, gridForBeats, nearestGridStep, stepsPerBeat, swingBeat } from './grid';
import { changePatternGrid, patternBeats, patternHasHits, stepAt, stepsBetween, type DrumPattern } from './drumPattern';
import {
  BEATS_PER_BAR,
  CAPTURE_WINDOW_BEATS,
  EARLY_GRACE_BEATS,
  PlayedNotes,
  capturePhrase,
  nextRecordedName,
  quantizeBeats,
  quantizeDrumHit,
  recordedLoopLabel,
  recordedNotesBetween,
  roleForRecording,
  takeLoop,
  writeHits,
  type LoopTake,
  type RecordedLoop,
} from './loopRecorder';
import { drumPadForKey } from './keyboardLayout';
import { attachMusicKeyboard, musicKeysArmed } from './musicKeyboard';
import { DRUM_CHANNEL, MusicMidiInput, type MidiNoteMessage } from './midiNotes';
import { noteRouter, startMidiNoteOut } from './midiNoteOut';
import { requestMidiAccess } from '../midi/midiAccess';
import { LOOP_REC_OFF, musicStudio, musicTransport, nextTakeName, sceneSound, type MusicStudioState, type MusicTransportState } from './musicStudioStore';
import { captureScene, dominantColumn, liveSceneFor, nextSceneName, sceneLaunchActions, studioSceneForLive, type PlayingNow } from './scenes';
import { abletonBridge } from '../ableton/abletonBridge';
import { macros } from '../stores/macros';
import { getNativeRendererFrameSnapshot } from '../api/native-renderer';
import {
  LOOP_ROLES,
  ROLE_INSTRUMENTS,
  beatPattern,
  loopById,
  loopNotesBetween,
  nextBar,
  type LoopRole,
  type BeatLoop,
  type MelodicLoop,
} from './loops';
import { SCAN_PARTIALS, ScanFrameTap, columnBands, scanPosition } from './scanSynth';
import { type AudioClip, TRACKS, TRACK_IDS, clipFromRecording, clipFxKey, clipLoop, findClip, type Session, type SessionClip, type TrackId } from './session';
import type { AnalogDest, AnalogSource } from './analogSynth';
import { INPUT_CHANNELS, MAX_LIVE_INPUTS, stripFor, type ChannelId } from './mixer';
import { LiveInputs, type BandInputSpec } from './liveInput';
import { InputNoteRoles, overallInputStatus, type BandInputStatus } from './bandInputs';
import { BassFollower, droneShift } from './bassFollow';
import type { TrackerEvent } from './inputTracker';
import { setStudioDriver, studioHostsLive, studioVoiceCode } from './studioPlugin';
import { bowlSlotNotes } from './soundSlots';
import { DUB_SHOT_NOTE, type DubShot } from './dubShots';
import type { DubSample } from './dubShotAudio';
import { keyModeNote } from './keyMode';
import { setStudioRecordingSource } from '../audio/clipAudioBus';
import { buildLanding, buildProgress, rollHits } from './buildDrop';
import { DROP_FX_PREFIX, dropFxEffects, dropFxEnvelope } from './dropFx';
import { contribution, newFollow, stepCable, sumInput, type CableFollow } from './controlSignals';
import { setCvReader } from '../control/signalBusCv';
import { setStudioVoiceMods } from './studioPlugin';
import { runAsLiveControl } from '../stores/historyHooks';
import { getDefaultEffectParams } from '../renderer/effects';
import type { Effect } from '../types';
import { captureSetup, type SongSetup } from './songs';
import { editStudio, studioTargetNow } from './studioTarget';
import { normalizeStudioSource } from './studioPlugin';
import { soundById } from './sounds/library';
import { KeyFinder, type KeyGuess } from './keyFinder';
import { loopMidiInstrument, loopStationView, startLoopTrack, attachLoopStation, captureSourceHit, captureSourceRelease, captureXyMove, killLoopStation, scheduleStation, stationBusy, stationOldestBeat, stopAllLoopTracks } from './loopStation';
import { LOOP_TRACK_COUNT, loopFxChannel } from './loopTrack';
import { yAxisTarget } from './instrumentDress';
import { audioLoopTracksFor, existingAudioLoopTracks } from './audioLoopEngine';
import { registerLoopControls } from './loopControls';
import { SessionAudio } from './sessionAudio';
import { launchAudioClip } from './audioClipLaunch';
import { morphedVolumesFor, soundParamsFor } from './soundMorph';
import { showToast } from '../stores/errorToast';
import type { AnySourceId, LiveSourceId, VoiceSourceId } from './visualVoices';
import { BandFxVisuals } from './bandFxVisuals';
// The studio's MIDI controls and the band's keys answer while the Studio view is hidden.
import './studioMidiControls';
import { analysisFromAnalyser, setVoiceSourceAudioFeed } from '../audio/voiceSourceAudio';
import { getLastRawAnalysis } from '../stores/audio';
import { isLiveSource as isLiveVoiceSource, loopTrackOfSource, loopTrackSource } from './visualVoices';
import {
  ACID_STEPS,
  bowlNotes,
  chordNotes,
  AUDIO_SOURCES,
  instrumentsThroughFx,
  beatThroughMachineFx,
  scaleNote,
  snapToScale,
  type StudioSet,
} from './studioSets';

/** How far ahead the sequencer and replay schedule, in seconds. */
const LOOKAHEAD_SECONDS = 0.12;
/** A start set for a beat just gone (a session start heard late) still plays what fell this close behind it, at once. */
const START_CATCH_UP_BEATS = 0.25;
const SCHEDULER_INTERVAL_MS = 25;
/** Live notes start this far after "now" so a burst of input keeps its spacing. */
const LIVE_OFFSET_SECONDS = 0.002;
/** How long a drum pad stays lit in the panel. */
const PAD_FLASH_MS = 110;

const audio = new MusicAudioEngine();
const visuals = new NoteVisualState();
const voices = new VoiceSignals();
const recorder = new TakeRecorder();
const held = new HeldNotes();

let started = false;
let midi: MusicMidiInput | null = null;
let detachKeyboard: (() => void) | null = null;
let frameHandle: number | null = null;
let schedulerHandle: ReturnType<typeof setInterval> | null = null;
let visualsWereActive = false;

/** Letter key code → the note it started. */
const keyboardNotes = new Map<string, { instrument: InstrumentId; note: number }>();
/** Pointer id → the note it started on the on-screen keys. */
const screenNotes = new Map<number, { instrument: InstrumentId; note: number }>();
/** MIDI notes down, and those the sustain pedal is holding. */
const midiHeld = new Set<string>();
/** What each held MIDI key ("channel:note") started, as "instrument:note". */
const midiStarted = new Map<string, string>();
/** Notes let go while the sustain pedal is down, one entry per press. */
const midiSustained: string[] = [];
let sustainDown = false;

/** `from`: a start set for a beat (a session start under Link): no step before it plays. */
let sequencer: { origin: number; scheduledBeat: number; usedInTake: boolean; from?: number } | null = null;
let replay: { take: Take; origin: number; cursor: number; loop: boolean; held: Set<string> } | null = null;

const heldKey = (instrument: InstrumentId, note: number) => `${instrument}:${note}`;

// ── The note path ───────────────────────────────────────────────────────

/** A note-off from Stop or a mute: always reaches the voices (HeldNotes.cut). */
function sendCut(event: NoteEvent): void {
  if (event.instrument !== 'drums' && !held.cut(event)) return;
  noteBus.emit(event);
}

function send(event: NoteEvent): void {
  // Melodic notes are counted per pitch so two sources holding one note
  // release cleanly; only the first on and the last off reach the bus.
  if (event.instrument !== 'drums' && !held.apply(event)) return;
  noteBus.emit(event);
}

noteBus.subscribe((event) => {
  // Played into Live (midiNoteOut.ts): Audio Lab's own sound is left out unless asked for.
  if (noteRouter.route(event)) audio.play(event);
  if (event.type === 'on' && latchesArp(event)) {
    latchedArps.add(event.instrument);
    publishSustaining();
  }
  visuals.push(event);
  const heard = sourcesForEvent(event, sourceContext());
  voices.push(event, event.loopTrack === undefined ? heard : [...heard, loopTrackSource(event.loopTrack)]);
  recorder.capture(event);
  trackPlayed(event);
  showInPanel(event);
  ensureFrameLoop();
});

/** The eight FX pads. */
const PAD_INDEXES = [0, 1, 2, 3, 4, 5, 6, 7] as const;

/** Instruments whose tone latches its arpeggio: it keeps playing after the keys let go, until Stop. */
const latchedArps = new Set<InstrumentId>();

function instrumentTone(instrument: InstrumentId, tone?: string): string | undefined {
  if (tone) return tone;
  const s = get(musicStudio);
  return (instrument === 'synth' ? s.synthTone : instrument === 'keys' ? s.keysTone : null) ?? undefined;
}

function latchesArp(event: NoteEvent): boolean {
  const id = instrumentTone(event.instrument, event.tone);
  return !!(id && toneById(id)?.patch.arp?.latch);
}

/** Tell the transport whether anything plays on until stopped, so its button reads Stop. */
function publishSustaining(): void {
  const sustaining = latchedArps.size > 0 || PAD_INDEXES.some((i) => audio.padLoopPlaying(i));
  if (get(musicTransport).sustaining === sustaining) return;
  musicTransport.update((t) => ({ ...t, sustaining }));
}

/** Which instruments play which part now, for the visual voices. */
function sourceContext(): SourceContext {
  const s = get(musicStudio);
  const roles: SourceContext['roles'] = {};
  for (const role of LOOP_ROLES) {
    const list: InstrumentId[] = [ROLE_INSTRUMENTS[s.set][role]];
    const slot = loopSlots.get(role);
    if (slot && !list.includes(slot.instrument)) list.push(slot.instrument);
    roles[role] = list;
  }
  return { played: s.instrument, roles };
}

function showInPanel(event: NoteEvent): void {
  const key = heldKey(event.instrument, event.note);
  if (event.instrument === 'drums') {
    if (event.type !== 'on') return;
    const delay = Math.max(0, (event.time - (audio.peekNow() ?? event.time)) * 1000);
    setTimeout(() => {
      musicTransport.update((s) => ({ ...s, held: new Set(s.held).add(key) }));
      setTimeout(() => {
        musicTransport.update((s) => {
          const next = new Set(s.held);
          next.delete(key);
          return { ...s, held: next };
        });
      }, PAD_FLASH_MS);
    }, delay);
    return;
  }
  musicTransport.update((s) => {
    const next = new Set(s.held);
    if (event.type === 'on') next.add(key);
    else next.delete(key);
    return { ...s, held: next };
  });
}

function liveTime(): number {
  return audio.now() + LIVE_OFFSET_SECONDS;
}

/** Play a note from a live input. */
/** Play a note now; `tone` plays it on a tone-library tone instead of the instrument's sound. */
export function playNote(instrument: InstrumentId, note: number, velocity: number, source: NoteSource, tone?: string): void {
  ensureMusicRuntime();
  const event = noteOn(instrument, note, velocity, source, liveTime());
  send(tone ? { ...event, tone } : event);
}

export function releaseNote(instrument: InstrumentId, note: number, source: NoteSource, tone?: string): void {
  const event = noteOff(instrument, note, source, liveTime());
  send(tone ? { ...event, tone } : event);
}

// ── Drum machine ────────────────────────────────────────────────────────

/** What the drum machine (drumMachine/machineRuntime.ts) gives the runtime: its pads for MIDI, their levels for cables, a stop. */
export interface MachineHooks {
  /** A MIDI note in the drum machine set: true when it played a pad. */
  midiPad(note: number, velocity: number, on: boolean): boolean;
  /** The voice pad `pad` acts as on the playing kit (null: no such pad), and its flash for a hit `delayMs` from now. */
  padRole(pad: number): DrumVoice | null;
  flashPad(pad: number, velocity: number, delayMs: number): void;
  padLevel(name: string): number;
  stop(): void;
  /** The drum machine beat is playing / start it (Play brings back what Stop stopped). */
  playing?(): boolean;
  /** Start it (from `atBeat`, a bar line, when given). */
  start?(atBeat?: number): void;
}

let machineHooks: MachineHooks | null = null;

export function setMachineHooks(hooks: MachineHooks): void {
  machineHooks = hooks;
}

/** A drum machine pad: its sound on the machine's kit, and a drum event (as `role`) for visuals, cables and takes. */
export function sendMachineHit(pad: number, role: DrumVoice, velocity: number, source: NoteSource, time?: number): void {
  ensureMusicRuntime();
  const at = time ?? liveTime();
  send({ ...noteOn('drums', DRUM_NOTES[role], velocity, source, at), pad });
  // A pad tapped by hand: the looper can record it.
  if (isLive(source)) captureSourceHit('pads', pad, velocity, beatAtTime(at));
}

/** A loop's hit on a drum machine pad: the pad's sound on the playing kit, flashed as it lands. */
function loopPadHit(pad: number, velocity: number, time: number, track: number): void {
  const hooks = machineHooks;
  if (!hooks) {
    // The drum machine was never opened: set it up, the next hit plays.
    void import('./drumMachine/machineRuntime').then((m) => m.ensureMachine());
    return;
  }
  const role = hooks.padRole(pad);
  if (!role) return;
  send({ ...noteOn('drums', DRUM_NOTES[role], velocity, 'sequencer', time), pad, loopTrack: track });
  hooks.flashPad(pad, velocity, Math.max(0, (time - audio.now()) * 1000));
}

/** The music clock now, in seconds (the audio context's clock). */
export function musicNow(): number {
  ensureMusicRuntime();
  return audio.now();
}

/** Seconds the studio schedules its beats early under Ableton Link (output latency plus trim); 0 otherwise. */
export function musicLead(): number {
  return linkLeadSeconds(audio.context());
}

/** Hear a drum sound on the machine's spare slot. */
export function auditionMachineSound(sound: DrumSound): void {
  ensureMusicRuntime();
  audio.auditionMachine(sound);
}

export function setMachineSound(kit: DrumKit, tweaks: DrumTweak[]): void {
  audio.setMachine(kit, tweaks);
}

export function hitDrum(voice: DrumVoice, velocity: number, source: NoteSource = 'screen'): void {
  playNote('drums', DRUM_NOTES[voice], velocity, source);
}

/** On-screen keys: a pointer pressed a key. */
export function screenNoteOn(pointerId: number, note: number): void {
  const s = get(musicStudio);
  screenNoteOff(pointerId);
  const pitch = lockToKey(s.instrument, note);
  screenNotes.set(pointerId, { instrument: s.instrument, note: pitch });
  playNote(s.instrument, pitch, s.velocity, 'screen');
}

/** On-screen keys: a pointer let go, or slid off its key. */
export function screenNoteOff(pointerId: number): void {
  const n = screenNotes.get(pointerId);
  if (!n) return;
  screenNotes.delete(pointerId);
  releaseNote(n.instrument, n.note, 'screen');
}

/** Release everything: live inputs, sustain, replay and every sounding voice. */
export function panic(): void {
  repeats.clear();
  for (const [code] of keyboardNotes) releaseKeyboardNote(code);
  for (const [id] of screenNotes) screenNoteOff(id);
  releaseMidi();
  stopTake();
  const time = audio.peekNow() ?? 0;
  for (const { instrument, note, loopTrack } of held.all()) noteBus.emit({ ...noteOff(instrument, note, 'keyboard', time), ...(loopTrack !== undefined ? { loopTrack } : {}) });
  held.clear();
  audio.allNotesOff();
  noteRouter.releaseAll();
  latchedArps.clear();
  visuals.releaseAll();
  voices.releaseAll();
  musicTransport.update((s) => ({ ...s, held: new Set(), sustaining: false }));
  for (const listener of panicListeners ?? []) listener();
}

// `var` with no initializer: studioMidiControls.ts registers while this
// module is still loading (an import cycle), before a `const` would exist.
// eslint-disable-next-line no-var
var panicListeners: Set<() => void> | undefined;

/** Run `listener` on every Panic (the band's keys let go and forget their sustain pedal). Returns the unsubscribe. */
export function onPanic(listener: () => void): () => void {
  const set = (panicListeners ??= new Set());
  set.add(listener);
  return () => set.delete(listener);
}

/** The XY pad let go for good (its panel closed): its note and any latched arp on its tone. */
export function letGoXy(): void {
  audio.releaseXy();
  if (latchedArps.delete('xy')) publishSustaining();
}

/** The XY puck at (x, y): its tone follows, and Y moves a send or the pan when the pad's Y is set to one. */
function applyXy(x: number, y: number): void {
  musicStudio.setParam('xy.x', x);
  musicStudio.setParam('xy.y', y);
  const target = yAxisTarget('xy', get(musicStudio).dress?.xy?.yAxis ?? 'space');
  if (target) setPerformMod(target, y);
}

/** The XY puck moved by hand: it moves, and the looper can record the move. */
export function moveXy(x: number, y: number): void {
  ensureMusicRuntime();
  applyXy(x, y);
  captureXyMove(x, y, beatAtTime(liveTime()));
}

/** A loop's XY moves booked ahead, by loop track: each moves the puck when its time comes. */
const loopXyMoves = new Map<number, Set<ReturnType<typeof setTimeout>>>();

function scheduleLoopXy(x: number, y: number, time: number, track: number): void {
  const delay = Math.max(0, (time - audio.now()) * 1000);
  let timers = loopXyMoves.get(track);
  if (!timers) loopXyMoves.set(track, (timers = new Set()));
  const handle = setTimeout(() => {
    timers.delete(handle);
    applyXy(x, y);
  }, delay);
  timers.add(handle);
}

/** A loop track lets go of the XY pad: its moves still to come, its note, and a latched arp (its own tone too). */
function letGoLoopXy(track: number): void {
  for (const handle of loopXyMoves.get(track) ?? []) clearTimeout(handle);
  loopXyMoves.delete(track);
  audio.releaseToneChannel(loopFxChannel(track));
  letGoXy();
}

/** Every atmosphere on the pads stops, with a short fade. */
export function stopPadAtmospheres(): void {
  audio.stopPadLoops(0.4);
  syncPadLoops();
}

/**
 * A pad's atmosphere can stop without its pad being pressed (its sound
 * changed, the set changed, Stop): let go of its held note too, so the pad
 * is unlit and the next press starts it again.
 */
function syncPadLoops(): void {
  for (const index of PAD_INDEXES) {
    const note = 60 + index;
    if (!held.isHeld('shots', note) || audio.padLoopPlaying(index)) continue;
    held.forget('shots', note);
    noteBus.emit(noteOff('shots', note, 'screen', audio.peekNow() ?? 0));
  }
  publishSustaining();
}

// ── Transport ───────────────────────────────────────────────────────────

/** What Stop stopped, so Play brings the same music back. */
let resumable: { beat: boolean; machine: boolean; loops: string[]; loopTracks: number[] } | null = null;

/** Stop every part (beat, loops, the looper's tracks, take, held notes); effect tails ring out. */
export function stopAll(): void {
  const s = get(musicStudio);
  const loops = Object.values(s.playingLoops).filter((id): id is string => !!id);
  const loopTracks = get(loopStationView).tracks.flatMap((t, i) => (t.phase === 'play' || t.phase === 'overdub' ? [i] : []));
  const machine = machineHooks?.playing?.() ?? false;
  if (sequencer || machine || loops.length || loopTracks.length) resumable = { beat: !!sequencer, machine, loops, loopTracks };
  cancelQueuedScene();
  stopAllLoopTracks(true);
  stopAllLoops();
  if (sequencer) stopSequencer();
  machineHooks?.stop();
  releaseChords();
  setSiren(false);
  panic();
}

/**
 * Start the music again: what Stop stopped, or the beat when there is nothing
 * to bring back. `atBeat` (a bar line) starts it all there, as when an
 * Ableton Link session starts; `resumeOnly` brings back what Stop stopped and
 * never starts the beat on its own.
 */
export function playAll(opts: { atBeat?: number; resumeOnly?: boolean } = {}): void {
  if (opts.resumeOnly && !resumable) return;
  ensureMusicRuntime();
  const at = opts.atBeat !== undefined && Number.isFinite(opts.atBeat) ? opts.atBeat : undefined;
  const back = resumable;
  resumable = null;
  // Nothing to bring back: the beat (the drum machine) starts.
  if (back?.beat) startSequencer(at);
  if (back?.machine || !back || (!back.beat && !back.loops.length && !back.loopTracks.length)) {
    if (machineHooks?.start) machineHooks.start(at);
    else if (!back?.machine) startSequencer(at);
  }
  for (const id of back?.loops ?? []) launchLoop(id, true, at);
  for (const i of back?.loopTracks ?? []) startLoopTrack(i, at);
}

/** Anything of the studio's playing, or set to start: what Play and Stop act on. */
export function studioTransportPlaying(): boolean {
  if (sequencer || replay || loopSlots.size || audioParts.size) return true;
  if (machineHooks?.playing?.()) return true;
  const s = get(musicStudio);
  if (Object.keys(s.playingLoops).length || Object.keys(s.queuedLoops).length) return true;
  return get(loopStationView).tracks.some((t) => t.phase === 'play' || t.phase === 'overdub');
}

/** Silence everything at once, effect tails included. */
/** The master's left and right meter levels, 0-1. */
export function masterLevels(): [number, number] {
  return audio.peekNow() === null ? [0, 0] : audio.masterLevels();
}

/** The studio's audio engine, for recording its mix and stems (studioRecorder.ts). */
export function studioAudio(): MusicAudioEngine {
  ensureMusicRuntime();
  return audio;
}

export function killAll(): void {
  stopDropFx();
  for (const track of [...clipDressing.keys()]) undressTrack(track);
  cancelBuild();
  stopPreview();
  stopAll();
  resumable = null;
  hostPause = null;
  audio.kill();
  killLoopStation();
  bandVisuals.releaseAll();
  bandState.update((b) => ({ ...b, frozen: false, freezeError: null, throwing: false, washing: false }));
  for (const listener of killListeners) listener();
}

const killListeners = new Set<() => void>();

/** Run `listener` on every kill (a song waiting for the bar is dropped too). Returns the unsubscribe. */
export function onKill(listener: () => void): () => void {
  killListeners.add(listener);
  return () => killListeners.delete(listener);
}

/** A new set starts clean: what was playing stops and its echoes fade out. */
/**
 * Changing sets is changing instruments, not songs: the clock, the beat, the
 * loops and clips, the looper and the visuals all keep going, and loops pick
 * up the new set's instruments from their next note. Only sustained sounds
 * the new set has no place for let go, each with its own release; the old
 * set's effects tails ring out (audioEngine.setRouting).
 */
/** A song that brings up another set starts fresh: what was playing stops and nothing is left held. */
/**
 * A new song comes in on `atBeat` (now when left out): the echoes the tone
 * engines hold from the song before fade out there instead of ringing into it
 * (old chords at the new tempo). What the new song plays echoes as usual.
 */
export function fadeEchoTails(atBeat?: number): void {
  const now = audio.peekNow();
  if (now === null) return;
  const { beat, beatMs } = launchClockPosition();
  const lead = linkLeadSeconds(audio.context());
  audio.fadeToneTails(Math.max(now, now + (((atBeat ?? beat) - beat) * beatMs) / 1000 - lead));
}

export function freshStart(): void {
  cancelQueuedScene();
  stopAllLoops();
  // The looper's tracks and the drum machine's beat belong to the old song too.
  stopAllLoopTracks(true);
  machineHooks?.stop();
  if (sequencer) stopSequencer();
  releaseChords();
  setSiren(false);
  panic();
  resumable = null;
}

export function changeSetSounds(from: StudioSet, to: StudioSet): void {
  if (from === to) return;
  // The XY tone lives in the Sound bath; the chords are on every tab and keep ringing.
  if (to !== 'bath') letGoXy();
  // The siren lives in the Dub set.
  if (to !== 'dub') setSiren(false);
  syncPlayingClips(get(musicStudio), false, false);
}

/** With scale lock on, the drone and bowls never play a note outside the key. */
/** Bowls and the XY tone are always in the key; the drone is when Lock is on. */
/** The keyboard mode (keyMode.ts) moves every pitched note into the key; drums never move. */
export function lockToKey(instrument: InstrumentId, note: number): number {
  const s = get(musicStudio);
  if (instrument === 'drums') return note;
  if (s.keyMode !== 'show') return keyModeNote(note, s.key, s.keyMode);
  if (instrument === 'bowls' || instrument === 'xy') return snapToScale(note, s.key);
  return s.scaleLock && instrument === 'drone' ? snapToScale(note, s.key) : note;
}

// ── Letter keys ─────────────────────────────────────────────────────────

function keyboardNoteOn(note: number, code: string): void {
  const s = get(musicStudio);
  let pitch = note;
  if (s.instrument === 'drums') {
    const pad = drumPadForKey(code);
    if (pad === null) return;
    pitch = DRUM_NOTES[DRUM_VOICES[pad]];
  }
  pitch = lockToKey(s.instrument, pitch);
  keyboardNotes.set(code, { instrument: s.instrument, note: pitch });
  playNote(s.instrument, pitch, s.velocity, 'keyboard');
}

function releaseKeyboardNote(code: string): void {
  const n = keyboardNotes.get(code);
  if (!n) return;
  keyboardNotes.delete(code);
  releaseNote(n.instrument, n.note, 'keyboard');
}

function syncKeyboard(s: MusicStudioState): void {
  const armed = s.isOpen && s.keysArmed;
  musicKeysArmed.set(armed);
  if (armed && !detachKeyboard) {
    detachKeyboard = attachMusicKeyboard({
      octave: () => get(musicStudio).octave,
      noteOn: keyboardNoteOn,
      noteOff: releaseKeyboardNote,
      shiftOctave: (delta) => musicStudio.shiftOctave(delta),
      shiftVelocity: (delta) => musicStudio.shiftVelocity(delta),
      releaseAll: () => { for (const [code] of keyboardNotes) releaseKeyboardNote(code); },
    });
  } else if (!armed && detachKeyboard) {
    detachKeyboard();
    detachKeyboard = null;
  }
}

// ── MIDI ────────────────────────────────────────────────────────────────

function onMidi(message: MidiNoteMessage, inputId = ''): void {
  if (message.kind === 'sustain') {
    sustainDown = message.down;
    if (!sustainDown) {
      // Each sustained press lets go once, so two keys on one snapped note release cleanly.
      for (const key of midiSustained.splice(0)) {
        const [instrument, note] = key.split(':');
        releaseNote(instrument as InstrumentId, Number(note), 'midi');
      }
    }
    return;
  }
  if (message.kind === 'allOff') {
    releaseMidi();
    return;
  }
  if (message.kind === 'expr') {
    audio.expression(message);
    noteRouter.expression(message);
    return;
  }
  // In the drum machine set, a pad controller's notes play the pads.
  if (get(musicStudio).set === 'machine' && machineHooks?.midiPad(message.note, message.kind === 'on' ? message.velocity : 0, message.kind === 'on')) return;
  // Channel 10 plays the kit, as on any GM device; other channels play the selected instrument.
  // The live looper routes notes first: a locked device or channel plays its track, else the selected loop track's instrument.
  const routed = loopMidiInstrument(message.channel, inputId);
  const selected = get(musicStudio).instrument;
  const instrument: InstrumentId = routed ?? (message.channel === DRUM_CHANNEL ? 'drums' : selected);
  const raw = `${message.channel}:${message.note}`;
  if (message.kind === 'on') {
    // A key pressed again before its note-off lets go of what it started first.
    const previous = midiStarted.get(raw);
    if (previous) {
      midiStarted.delete(raw);
      const [pi, pn] = previous.split(':');
      if (pi !== 'drums') releaseNote(pi as InstrumentId, Number(pn), 'midi');
    }
    const note = lockToKey(instrument, message.note);
    const key = heldKey(instrument, note);
    midiStarted.set(raw, key);
    midiHeld.add(key);
    playNote(instrument, note, message.velocity, 'midi');
    return;
  }
  // A note-off lets go of exactly the note its key started (the key, or the mode, may have changed since).
  const startedAs = midiStarted.get(raw) ?? heldKey(instrument, lockToKey(instrument, message.note));
  midiStarted.delete(raw);
  if (![...midiStarted.values()].includes(startedAs)) midiHeld.delete(startedAs);
  const [inst, startedNote] = startedAs.split(':');
  if (inst === 'drums') return;
  if (sustainDown) {
    midiSustained.push(startedAs);
    return;
  }
  releaseNote(inst as InstrumentId, Number(startedNote), 'midi');
}

function releaseMidi(): void {
  const keys = [...midiStarted.values(), ...midiSustained.splice(0)];
  midiStarted.clear();
  midiHeld.clear();
  sustainDown = false;
  for (const key of keys) {
    const [instrument, note] = key.split(':');
    if (instrument !== 'drums') releaseNote(instrument as InstrumentId, Number(note), 'midi');
  }
}

// ── Chords and bowls ────────────────────────────────────────────────────

/** Chords held on the drone, by scale degree. Several can ring at once. */
const chords = new Map<number, { notes: number[]; velocity: number }>();

function publishChords(): void {
  musicTransport.update((t) => ({ ...t, chords: [...chords.keys()].sort((x, y) => x - y) }));
}

function holdChord(degree: number, velocity: number): void {
  const key = get(musicStudio).key;
  // Following the band's bass, the chord moves along the key to the bass's note.
  const notes = chordNotes(key, degree + droneShift(key, droneRoot), 48);
  chords.set(degree, { notes, velocity });
  // A note another held chord already plays is counted, not restarted.
  for (const note of notes) playNote('drone', note, velocity, 'screen');
}

function letGoOfChord(degree: number): void {
  const chord = chords.get(degree);
  if (!chord) return;
  chords.delete(degree);
  for (const note of chord.notes) releaseNote('drone', note, 'screen');
}

/**
 * Tap a chord pad: a chord not held starts and keeps ringing, a held one
 * lets go. Chords layer, and every one is built from the key.
 */
export function toggleChord(degree: number, velocity = 0.8): void {
  ensureMusicRuntime();
  if (chords.has(degree)) letGoOfChord(degree);
  else holdChord(degree, velocity);
  publishChords();
}

/** Let go of every held chord. */
export function releaseChords(): void {
  for (const degree of [...chords.keys()]) letGoOfChord(degree);
  publishChords();
}

/** A new key re-voices the held chords so they stay in it. */
function revoiceChords(): void {
  const held = [...chords.entries()];
  for (const [degree] of held) letGoOfChord(degree);
  for (const [degree, chord] of held) holdChord(degree, chord.velocity);
  publishChords();
}

/** Strike one of the five bowls, tuned to the key. Holding keeps it lit; it rings on regardless. */
export function strikeBowl(index: number, velocity = 0.85): number | null {
  const s = get(musicStudio);
  const note = bowlSlotNotes(bowlNotes(s.key), s.bowlSlots)[index];
  if (note === undefined) return null;
  playNote('bowls', note, velocity, 'screen');
  return note;
}

export function releaseBowl(note: number): void {
  releaseNote('bowls', note, 'screen');
}

// ── Sequencer ───────────────────────────────────────────────────────────

export function startSequencer(atBeat?: number, origin = 0): void {
  ensureMusicRuntime();
  audio.now();
  // The pattern runs on the VJ launch clock's beats, so it stays in phase
  // with quantized launches, Link and the tapped tempo.
  const beat = launchClockPosition().beat;
  const from = atBeat !== undefined && Number.isFinite(atBeat) ? atBeat : undefined;
  // From a beat just gone (a session start heard a moment late) its first
  // steps go out at once; from one to come, nothing plays before it.
  sequencer = { origin, scheduledBeat: from === undefined ? beat : Math.min(beat, Math.max(from, beat - START_CATCH_UP_BEATS)), usedInTake: get(musicStudio).recording, from };
  musicStudio.setTransport({ sequencerPlaying: true });
  ensureScheduler();
  ensureFrameLoop();
}

export function stopSequencer(): void {
  pendingBeat = null;
  sequencer = null;
  if (acidHeld !== null) sendCut(noteOff('acid', acidHeld, 'sequencer', audio.peekNow() ?? 0));
  acidHeld = null;
  musicStudio.setTransport({ sequencerPlaying: false });
  musicTransport.update((s) => ({ ...s, step: -1, acidStep: -1, queuedBeat: null }));
}

function scheduleSequencer(): void {
  if (!sequencer) return;
  const s = get(musicStudio);
  const now = audio.now();
  const { beat, beatMs } = launchClockPosition();
  // A clock jump (resync, a newly detected beat) skips ahead rather than
  // firing every step in between.
  if (beat - sequencer.scheduledBeat > 1 || sequencer.scheduledBeat - beat > 2) sequencer.scheduledBeat = beat;
  const lead = linkLeadSeconds(audio.context());
  const horizon = beat + ((LOOKAHEAD_SECONDS + Math.max(0, lead)) * 1000) / beatMs;
  if (horizon <= sequencer.scheduledBeat) return;
  const timeAt = (b: number) => Math.max(now, now + ((b - beat) * beatMs) / 1000 - lead);
  // One beat: while the drum machine plays, the step pattern's drums stay out (the acid line still plays).
  const machineBeat = machineHooks?.playing?.() ?? false;
  const from = sequencer.from ?? -Infinity;
  // Split the lookahead at the clip boundary. A wall timer close to the bar
  // is too late: by then the outgoing pattern has submitted the next kick.
  const drums = (pattern: DrumPattern, origin: number, start: number, end: number) => {
    if (machineBeat) return;
    for (const step of stepsBetween(pattern, Math.max(start, from) - origin, end - origin)) {
      const at = step.beat + origin;
      if (s.drumMutes.includes(step.voice)) continue;
      if (heardLive.delete(`${step.voice}:${beatTick(at)}`)) continue;
      send(noteOn('drums', step.note, step.velocity, 'sequencer', timeAt(at)));
    }
  };
  const next = pendingBeat;
  drums(s.pattern, sequencer.origin, sequencer.scheduledBeat, Math.min(horizon, next?.at ?? Infinity));
  if (next && horizon > next.at) {
    if (!next.clip) {
      // Leave the transport running until the last scheduled notes are heard.
      if (beat >= next.at) {
        stopTrack('beats');
        return;
      }
    } else {
      pendingBeat = null;
      sequencer.origin = next.at;
      activateBeat(next.clip);
      drums(next.clip.pattern, next.at, Math.max(sequencer.scheduledBeat, next.at), horizon);
    }
  }
  // The acid line plays only when switched on, and comes in on a bar line.
  const acidLive = s.set === 'berlin' && s.acidOn;
  if (acidLive && !acidWasOn) acidFromBeat = nextBar(beat);
  if (!acidLive && acidHeld !== null) {
    send(noteOff('acid', acidHeld, 'sequencer', now));
    acidHeld = null;
  }
  acidWasOn = acidLive;
  if (acidLive && horizon > Math.max(acidFromBeat, from)) scheduleAcid(Math.max(sequencer.scheduledBeat, acidFromBeat, from), horizon, timeAt);
  sequencer.scheduledBeat = horizon;
  if (s.recording && patternHasHits(s.pattern)) sequencer.usedInTake = true;
}

/** Root of the acid row: C2. */
const ACID_ROOT = 36;
let acidHeld: number | null = null;
let acidWasOn = false;
let acidFromBeat = 0;

/** The acid row follows its selected note rate; a glide ties into the next note. */
function scheduleAcid(fromBeat: number, toBeat: number, timeAt: (beat: number) => number): void {
  const { acidSteps: steps, acidRate } = get(musicStudio);
  const rate = stepsPerBeat(acidRate);
  for (let k = Math.ceil(fromBeat * rate - 1e-9); k < toBeat * rate; k++) {
    const beatPos = k / rate;
    const step = steps[((k % ACID_STEPS) + ACID_STEPS) % ACID_STEPS];
    const time = timeAt(beatPos);
    if (step.note === null) {
      if (acidHeld !== null) send(noteOff('acid', acidHeld, 'sequencer', time));
      acidHeld = null;
      continue;
    }
    const note = ACID_ROOT + step.note;
    const previous = acidHeld;
    if (previous !== null && !step.glide) send(noteOff('acid', previous, 'sequencer', time));
    send(noteOn('acid', note, step.accent ? 1 : 0.75, 'sequencer', time));
    // A glide keeps the voice: the old note ends as the new one slides in.
    if (previous !== null && step.glide && previous !== note) send(noteOff('acid', previous, 'sequencer', time));
    acidHeld = note;
    // Untied notes end before the next step at every rate.
    const next = steps[(((k + 1) % ACID_STEPS) + ACID_STEPS) % ACID_STEPS];
    if (!(next.glide && next.note !== null)) {
      send(noteOff('acid', note, 'sequencer', timeAt(beatPos + 0.64 / rate)));
      acidHeld = null;
    }
  }
}

// ── Recording ───────────────────────────────────────────────────────────

export function startRecording(): void {
  ensureMusicRuntime();
  recorder.start(audio.now());
  if (sequencer) sequencer.usedInTake = true;
  musicStudio.setTransport({ recording: true, recordingSince: performance.now() });
}

/** Finish the take and keep it. Returns the take, or null when nothing was played. */
export function stopRecording(): Take | null {
  if (!recorder.recording) return null;
  const s = get(musicStudio);
  const usedPattern = sequencer?.usedInTake ?? false;
  if (sequencer) sequencer.usedInTake = false;
  const take = recorder.stop(audio.now(), {
    id: generateUUID(),
    name: nextTakeName(s.takes),
    bpm: Math.round(launchClockTempo() * 10) / 10,
    pattern: usedPattern ? s.pattern : null,
  });
  musicStudio.setTransport({ recording: false, recordingSince: null });
  if (take) musicStudio.addTake(take);
  return take;
}

export function recordingElapsed(): number {
  return recorder.elapsed(audio.peekNow() ?? 0);
}

// ── Replay ──────────────────────────────────────────────────────────────

export function playTake(id: string, loop = false): void {
  ensureMusicRuntime();
  const take = get(musicStudio).takes.find((t) => t.id === id);
  if (!take) return;
  stopTake();
  const origin = audio.now() + 0.05;
  replay = { take, origin, cursor: origin, loop, held: new Set() };
  musicStudio.setTransport({ playingTakeId: id, loopTake: loop });
  ensureScheduler();
  ensureFrameLoop();
}

export function stopTake(): void {
  if (!replay) return;
  const { held: sounding, cursor } = replay;
  replay = null;
  // Notes already scheduled up to the cursor end there, so nothing started
  // in the look-ahead is left ringing.
  for (const key of sounding) {
    const [instrument, note] = key.split(':');
    send(noteOff(instrument as InstrumentId, Number(note), 'replay', cursor));
  }
  musicStudio.setTransport({ playingTakeId: null });
  musicTransport.update((s) => ({ ...s, takeProgress: 0 }));
}

function scheduleReplay(): void {
  if (!replay) return;
  const now = audio.now();
  const horizon = now + LOOKAHEAD_SECONDS;
  const { take, origin, loop } = replay;
  if (horizon > replay.cursor) {
    for (const e of takeEventsBetween(take, origin, replay.cursor, horizon, loop)) {
      const key = heldKey(e.instrument, e.note);
      if (e.type === 'on') {
        if (e.instrument !== 'drums') replay.held.add(key);
        send(noteOn(e.instrument, e.note, e.velocity, 'replay', e.time));
      } else {
        replay.held.delete(key);
        send(noteOff(e.instrument, e.note, 'replay', e.time));
      }
    }
    replay.cursor = horizon;
  }
  if (!loop && now >= origin + take.length) stopTake();
}

// ── Scenes ──────────────────────────────────────────────────────────────

/** Beats per bar for scene launches. */
const SCENE_GRID_BEATS = 4;
let sceneTimer: ReturnType<typeof setTimeout> | null = null;

function playingNow(): PlayingNow {
  const s = get(musicStudio);
  const launcher = get(vjClipLauncher);
  return {
    pattern: s.pattern,
    beat: s.sequencerPlaying,
    takeId: s.playingTakeId,
    vjColumn: dominantColumn(launcher.layerStates.map((ls) => (ls?.activeClip ? ls.activeColumn : null))),
    loops: { ...s.playingLoops },
  };
}

/** Save what is playing (beat, loop, visuals) as a new scene. */
/**
 * Save what is playing now as a scene: the beat, loops, take and VJ column,
 * and the whole sound (set, tones, kit, mixer, FX, cables, pads) and the
 * visual voices, so launching it brings all of it back. Returns its id.
 */
export function captureCurrentScene(name?: string): string {
  const s = get(musicStudio);
  const scene = captureScene(generateUUID(), name?.trim().slice(0, 60) || nextSceneName(s.scenes), playingNow());
  scene.sound = sceneSound(captureSetup(s));
  const target = studioTargetNow();
  if (target) scene.voices = JSON.parse(JSON.stringify(target.source.musicVoices));
  // Playing with Live: the scene goes with the Live scene playing now, and is
  // named after it unless given a name.
  const live = liveFeedOn ? lastLiveScene : -1;
  const liveName = live >= 0 ? get(abletonBridge).scenes[live]?.name ?? '' : '';
  if (live >= 0) {
    scene.liveScene = { name: liveName, index: live };
    if (!name?.trim() && liveName.trim()) scene.name = liveName.trim().slice(0, 60);
  }
  musicStudio.addScene(scene);
  return scene.id;
}

/**
 * Launch a scene on the next bar. With nothing playing there is nothing to
 * keep in time with, so it starts at once. Launching the queued scene again
 * starts it at once too, as does `atOnce` (a song already on the bar).
 */
export function launchScene(id: string, atOnce = false): void {
  ensureMusicRuntime();
  const s = get(musicStudio);
  const scene = s.scenes.find((sc) => sc.id === id);
  if (!scene) return;
  // Playing with Live: Live plays the music, so the studio scene brings its
  // Live scene (Live launches it on its own quantize), and its visuals and
  // sound follow when Live does. Without a Live scene they change now.
  if (liveFeedOn) {
    const bridge = get(abletonBridge);
    const live = liveSceneFor(scene, bridge.scenes.map((sc) => sc.name));
    if (live >= 0 && !atOnce) {
      abletonBridge.launchScene(live);
      musicStudio.setTransport({ queuedSceneId: id });
    } else applyLiveScene(id);
    return;
  }
  const now = playingNow();
  const idle = !now.beat && !now.takeId && !loopSlots.size;
  if (sceneTimer) clearTimeout(sceneTimer);
  sceneTimer = null;
  if (idle || atOnce || s.queuedSceneId === id) {
    applyScene(id);
    return;
  }
  musicStudio.setTransport({ queuedSceneId: id });
  const wait = Math.max(0, nextLaunchBoundary(SCENE_GRID_BEATS) - performance.now());
  sceneTimer = setTimeout(() => {
    sceneTimer = null;
    applyScene(id);
  }, wait);
}

/**
 * Keep the studio's look (its sound and visuals) on a Live scene: the studio
 * scene that goes with it is updated, or a new one is made, linked to it and
 * named after the section. Launching that Live scene brings the look back.
 */
export function captureLiveLook(liveIndex: number, label: string): string | null {
  const s = get(musicStudio);
  const bridge = get(abletonBridge);
  const live = bridge.scenes[liveIndex];
  if (!live) return null;
  const names = bridge.scenes.map((sc) => sc.name);
  const sound = sceneSound(captureSetup(s));
  const target = studioTargetNow();
  const voices = target ? JSON.parse(JSON.stringify(target.source.musicVoices)) : undefined;
  const existing = studioSceneForLive(s.scenes, liveIndex, names);
  const link = { name: live.name, index: liveIndex };
  if (existing) {
    musicStudio.updateScene(existing, { sound, ...(voices ? { voices } : {}), liveScene: link });
    return existing;
  }
  const scene = captureScene(generateUUID(), (label.trim() || live.name.trim() || nextSceneName(s.scenes)).slice(0, 60), playingNow());
  scene.sound = sound;
  if (voices) scene.voices = voices;
  scene.liveScene = link;
  musicStudio.addScene(scene);
  return scene.id;
}

/** Let a Live scene go without a look (its studio scene stays, unlinked). */
export function clearLiveLook(liveIndex: number): void {
  const s = get(musicStudio);
  const id = studioSceneForLive(s.scenes, liveIndex, get(abletonBridge).scenes.map((sc) => sc.name));
  if (id) musicStudio.updateScene(id, { liveScene: null });
}

/**
 * A studio scene while Live plays the music: its sound and its visuals,
 * not its beat, loops or take (Live has those).
 */
export function applyLiveScene(id: string): void {
  const s = get(musicStudio);
  const scene = s.scenes.find((sc) => sc.id === id);
  musicStudio.setTransport({ queuedSceneId: null });
  if (!scene) return;
  // Calling a scene up is playing the show: no undo step.
  if (scene.sound) outsideHistory(() => musicStudio.applySetup(scene.sound as Partial<SongSetup>, { sound: true, band: false }));
  if (scene.voices && studioTargetNow()) {
    const voices = normalizeStudioSource({ musicVoices: scene.voices }).musicVoices;
    editStudio((src) => ({ ...src, musicVoices: voices }));
  }
  musicStudio.setTransport({ sceneId: id });
}

function applyScene(id: string): void {
  const s = get(musicStudio);
  const scene = s.scenes.find((sc) => sc.id === id);
  musicStudio.setTransport({ queuedSceneId: null });
  if (!scene) return;
  // Its sound first (a set change keeps the music going), then its visuals, then what plays.
  // Calling a scene up is playing the show: no undo step.
  if (scene.sound) outsideHistory(() => musicStudio.applySetup(scene.sound as Partial<SongSetup>, { sound: true, band: false }));
  if (scene.voices && studioTargetNow()) {
    const voices = normalizeStudioSource({ musicVoices: scene.voices }).musicVoices;
    editStudio((src) => ({ ...src, musicVoices: voices }));
  }
  const takeIds = new Set(s.takes.map((t) => t.id));
  for (const action of sceneLaunchActions(scene, playingNow(), takeIds)) {
    if (action.kind === 'pattern') outsideHistory(() => musicStudio.setPattern(action.pattern));
    else if (action.kind === 'beat') (action.play ? startSequencer : stopSequencer)();
    else if (action.kind === 'take') {
      if (action.takeId) playTake(action.takeId, true);
      else stopTake();
    } else if (action.kind === 'visuals') vjClipLauncher.triggerColumnNow(action.column, 'A');
    else {
      // The scene lands on the bar already, so its loops start now.
      for (const role of LOOP_ROLES) {
        const id = action.loops[role];
        if (id) launchLoop(id, true);
        else stopLoop(role);
      }
    }
  }
  musicStudio.setTransport({ sceneId: id });
}

function cancelQueuedScene(): void {
  if (sceneTimer) clearTimeout(sceneTimer);
  sceneTimer = null;
  musicStudio.setTransport({ queuedSceneId: null, sceneId: null });
}

// ── Loop library ────────────────────────────────────────────────────────

interface LoopSlot {
  loop: MelodicLoop | RecordedLoop;
  instrument: InstrumentId;
  startBeat: number;
  /** Where scheduling has reached, in launch-clock beats. */
  scheduledBeat: number;
  /** Set when another loop takes over the slot: play up to here, then end. */
  stopBeat: number | null;
  /** Notes started whose ends are still ahead, to cut if the loop stops early. */
  pending: Array<{ note: number; offBeat: number }>;
  announced: boolean;
}

const loopSlots = new Map<LoopRole, LoopSlot>();
const endingSlots: LoopSlot[] = [];
type BeatLaunch = { id: string; kit?: string; pattern: DrumPattern };
let pendingBeat: { at: number; clip: BeatLaunch | null } | null = null;

/**
 * Launch a library loop. With music playing it starts on the next bar
 * (taking over its slot from the loop there). With nothing playing, or with
 * `now` (a scene already on the bar), it joins the current bar at once, so it
 * still sits on the same bar lines as the beat.
 */
export function launchLoop(id: string, now = false, atBeat?: number): void {
  ensureMusicRuntime();
  audio.now();
  const s = get(musicStudio);
  const found = findClip(s.session, id);
  if (found) {
    startClip(found.track, found.clip, now, atBeat);
    return;
  }
  // A factory preset that is not in the session (a scene saved before it was).
  const loop = loopById(id);
  if (!loop) return;
  if ('rows' in loop) launchBeatLoop(beatPattern(loop), loop.id, now, loop.kit, atBeat);
  else startMelodic(loop, ROLE_INSTRUMENTS[s.set][loop.role], now, atBeat);
}

/** Where a playing clip is now, in beats from its start (null when its track is not playing it). */
export function clipPosition(id: string): number | null {
  const { beat } = launchClockPosition();
  for (const slot of loopSlots.values()) {
    if (slot.loop.id !== id || beat < slot.startBeat || slot.loop.beats <= 0) continue;
    return (beat - slot.startBeat) % slot.loop.beats;
  }
  if (sequencer && get(musicTransport).beatLoop === id) {
    const pattern = get(musicStudio).pattern;
    return beat < sequencer.origin ? null : (beat - sequencer.origin) % patternBeats(pattern);
  }
  return null;
}

/** Launch the clip in a session slot. */
export function launchClip(track: TrackId, row: number, now = false): void {
  ensureMusicRuntime();
  audio.now();
  const clip = get(musicStudio).session[track]?.[row];
  if (clip) startClip(track, clip, now);
}

/** Launch a session row across every track; tracks with an empty slot in the row stop. */
export function launchRow(row: number, atBeat?: number): void {
  ensureMusicRuntime();
  const s = get(musicStudio);
  // Capture once before starting the drums makes the other tracks see a
  // running transport. All five parts share one downbeat, even after a break.
  const beat = launchClockPosition().beat;
  const busy = !!sequencer || !!replay || loopSlots.size > 0 || audioParts.size > 0;
  const at = atBeat ?? (busy ? nextBar(beat) : Math.floor(beat / 4) * 4);
  // From idle the row joins the bar it is in from this moment on: the bar
  // line just gone is only its grid, so nothing that fell before the press
  // piles up at once. A bar line handed in (a session start) still catches up.
  const fromNow = atBeat === undefined && !busy;
  for (const track of TRACK_IDS) {
    const clip = s.session[track][row];
    if (clip) startClip(track, clip, false, at, fromNow);
    else if (at > beat && track === 'beats' && sequencer) {
      pendingBeat = { at, clip: null };
      musicTransport.update(t => ({ ...t, queuedBeat: null }));
    } else if (at > beat && track !== 'beats' && loopSlots.has(track)) {
      loopSlots.get(track)!.stopBeat = at;
    } else stopTrack(track);
  }
}

/** Stop one track. */
export function stopTrack(track: TrackId): void {
  undressTrack(track);
  if (track === 'beats') {
    if (sequencer) stopSequencer();
    musicTransport.update((t) => ({ ...t, queuedBeat: null }));
  } else {
    stopLoop(track);
  }
}

// ── A clip's own visual and effects ─────────────────────────────────────

/** Which clip's visual and effects each track has in now. */
const clipDressing = new Map<TrackId, string>();
const dressingTimers = new Map<TrackId, ReturnType<typeof setTimeout>>();

function clipChannel(track: TrackId, clip: SessionClip): string {
  if (track === 'beats' || clip.kind === 'beat') return 'drums';
  if (clip.kind === 'audio') return ROLE_INSTRUMENTS[get(musicStudio).set][track];
  return clip.instrument ?? ROLE_INSTRUMENTS[get(musicStudio).set][track];
}

function undressTrack(track: TrackId): void {
  const timer = dressingTimers.get(track);
  if (timer) clearTimeout(timer);
  dressingTimers.delete(track);
  const id = clipDressing.get(track);
  if (!id) return;
  clipDressing.delete(track);
  const found = findClip(get(musicStudio).session, id);
  audio.setClipInserts(found ? clipChannel(track, found.clip) : track === 'beats' ? 'drums' : ROLE_INSTRUMENTS[get(musicStudio).set][track], null);
  dropStack(`studio:${track}`);
}

/** On the clip's start (`atMs` from now): its effects go in on its channel and its visuals fade in (stackRuntime.ts). */
function dressTrack(track: TrackId, clip: SessionClip, atMs: number): void {
  // Start loading the next row's shaders while its launch is queued.
  if (typeof document !== 'undefined' && document.baseURI) {
    for (const item of clip.stack?.items ?? []) if (item.voice) studioVoiceCode(item.voice.file);
  }
  const songId = get(musicStudio).currentSongId;
  let lastStack = clip.stack;
  // Every playing clip is noted on its track, effects or not, so effects
  // added to it while it plays come in at once.
  const prev = dressingTimers.get(track);
  if (prev) clearTimeout(prev);
  dressingTimers.set(track, setTimeout(() => {
    dressingTimers.delete(track);
    if (clipDressing.get(track) !== clip.id) undressTrack(track);
    clipDressing.set(track, clip.id);
    audio.setClipInserts(clipChannel(track, clip), get(musicStudio).inserts[clipFxKey(clip.id)] ?? null);
    // Noted even without visuals: visuals added while it plays come in at once.
    bringStack({
      track: `studio:${track}`,
      order: TRACK_IDS.indexOf(track),
      trackName: TRACKS.find((t) => t.id === track)?.label ?? track,
      clipName: clip.name,
      clipId: clip.id,
      resolve: () => {
        // The new grid can arrive a bar before its music. Keep the last
        // edited picture through the outgoing clip's scheduled crossfade.
        const studio = get(musicStudio);
        if (studio.currentSongId === songId) lastStack = findClip(studio.session, clip.id)?.clip.stack;
        return lastStack;
      },
    });
  }, atMs));
}

/** Ms until a clip launched now starts: the next bar when music plays, at once otherwise. */
function msToClipStart(now: boolean, atBeat?: number): number {
  const { beat, beatMs } = launchClockPosition();
  if (atBeat !== undefined) return Math.max(0, (atBeat - beat) * beatMs);
  const busy = !!sequencer || !!replay || loopSlots.size > 0 || audioParts.size > 0;
  return busy && !now ? Math.max(0, (nextBar(beat) - beat) * beatMs) : 0;
}

// ── Audio clips in the session (sessionAudio.ts) ──

let sessionAudio: SessionAudio | null = null;
/** Parts playing an audio clip, and the clip. */
const audioParts = new Map<LoopRole, string>();

function sessionAudioPlayer(): SessionAudio {
  const { ctx, out } = audio.loopGraph();
  if (!sessionAudio || (sessionAudio as unknown as { ctx: AudioContext }).ctx !== ctx) sessionAudio = new SessionAudio(ctx, out);
  return sessionAudio;
}

function startAudioClip(role: LoopRole, clip: AudioClip, now: boolean, atBeat?: number): void {
  const atMs = msToClipStart(now, atBeat);
  const { beat, beatMs } = launchClockPosition();
  const deadline = audio.now() + atMs / 1000;
  // What plays in the part keeps playing until the new clip takes over at the deadline.
  const player = sessionAudioPlayer();
  const was = audioParts.get(role);
  audioParts.set(role, clip.id);
  const s = get(musicStudio);
  if (atMs > 0) musicStudio.setTransport({ queuedLoops: { ...s.queuedLoops, [role]: clip.id } });
  const unqueue = () => {
    const t = get(musicStudio);
    if (t.queuedLoops[role] !== clip.id) return;
    const queued = { ...t.queuedLoops };
    delete queued[role];
    musicStudio.setTransport({ queuedLoops: queued });
  };
  void launchAudioClip(deadline, {
    now: () => audio.now(),
    play: (at) => player.play(role, clip, at, launchClockTempo()),
    current: () => audioParts.get(role) === clip.id,
    handOver: (at) => {
      const old = loopSlots.get(role);
      if (!old) return;
      // The notes loop ends on the beat the clip starts on.
      old.stopBeat = Math.max(launchClockPosition().beat, beat + ((at - (deadline - atMs / 1000)) * 1000) / beatMs);
      endingSlots.push(old);
      loopSlots.delete(role);
    },
    announce: () => {
      const t = get(musicStudio);
      const queued = { ...t.queuedLoops };
      delete queued[role];
      musicStudio.setTransport({ playingLoops: { ...t.playingLoops, [role]: clip.id }, queuedLoops: queued });
    },
    failed: () => {
      // The old clip carries on; the part goes back to it.
      const back = was !== undefined && player.clipIn(role) === was ? was : undefined;
      if (back !== undefined) audioParts.set(role, back);
      else audioParts.delete(role);
      // Its visual and effects go back too: the failed clip never played.
      if (clipDressing.get(role) === clip.id || dressingTimers.has(role)) {
        const old = back !== undefined ? findClip(get(musicStudio).session, back) : null;
        if (old) dressTrack(role, old.clip, 0);
        else undressTrack(role);
      }
      unqueue();
      showToast(`Could not load the audio clip "${clip.name}": the part keeps playing what it was.`, 'warning');
    },
    later: (fn, ms) => { setTimeout(fn, ms); },
  });
  ensureScheduler();
  ensureFrameLoop();
}

function stopAudioPart(role: LoopRole): void {
  if (!audioParts.has(role)) return;
  audioParts.delete(role);
  sessionAudio?.stop(role);
}

/** An audio clip's level changed in the grid: a playing one follows at once. */
export function setAudioClipLevel(id: string, level: number): void {
  musicStudio.updateSessionClip(id, (c) => (c.kind === 'audio' ? { ...c, level: Math.max(0, Math.min(1, level)) } : c));
  sessionAudio?.setLevel(id, level);
}

let audioTempo = 0;
function followAudioTempo(): void {
  if (!audioParts.size || !sessionAudio) return;
  const tempo = launchClockTempo();
  if (Math.abs(tempo - audioTempo) < 0.01) return;
  audioTempo = tempo;
  sessionAudio.setTempo(tempo);
}

/** `fromNow`: `atBeat` is a bar line just gone that the clip joins from this moment, with no catch-up. */
function startClip(track: TrackId, clip: SessionClip, now: boolean, atBeat?: number, fromNow = false): void {
  dressTrack(track, clip, msToClipStart(now, atBeat));
  const s = get(musicStudio);
  if (clip.kind === 'beat') launchBeatLoop(clip.pattern, clip.id, now, clip.kit, atBeat, fromNow);
  else if (clip.kind === 'audio') {
    if (track !== 'beats') startAudioClip(track, clip, now, atBeat);
  } else if (track !== 'beats') {
    const loop = clipLoop(clip, track, s.set, s.key);
    startMelodic(loop, loop.instrument, now, atBeat, fromNow);
  }
}

/**
 * Start a melodic loop in its part's slot. With music playing it starts on
 * the next bar (taking over from the loop there); with nothing playing, or
 * with `now` (a scene already on the bar), it joins the current bar at once,
 * so it still sits on the same bar lines as the beat. With `atBeat` (a bar
 * line) it starts there: one just gone plays its first notes at once.
 */
function startMelodic(loop: MelodicLoop | RecordedLoop, instrument: InstrumentId, now: boolean, atBeat?: number, fromNow = false): void {
  const s = get(musicStudio);
  const { beat } = launchClockPosition();
  const busy = !!sequencer || !!replay || loopSlots.size > 0;
  const startBeat = atBeat !== undefined ? atBeat : busy && !now ? nextBar(beat) : Math.floor(beat / 4 + 1e-6) * 4;
  const from = atBeat !== undefined && !fromNow ? Math.max(startBeat, Math.min(beat, beat - START_CATCH_UP_BEATS)) : Math.max(startBeat, beat);
  stopAudioPart(loop.role);
  const old = loopSlots.get(loop.role);
  if (old) {
    old.stopBeat = from;
    endingSlots.push(old);
  }
  loopSlots.set(loop.role, {
    loop,
    instrument,
    startBeat,
    scheduledBeat: from,
    stopBeat: null,
    pending: [],
    announced: false,
  });
  musicStudio.setTransport({ queuedLoops: { ...s.queuedLoops, [loop.role]: loop.id } });
  ensureScheduler();
  ensureFrameLoop();
}

/**
 * Follow edits and key changes in playing clips: a melodic clip plays its
 * new notes from the next note on; a beat clip edited in its editor loads
 * into the grid, and grid edits go back into the playing beat clip.
 */
function syncPlayingClips(s: MusicStudioState, sessionChanged: boolean, patternChanged: boolean): void {
  for (const [role, slot] of loopSlots) {
    const found = findClip(s.session, slot.loop.id);
    if (!found || found.clip.kind !== 'notes') continue;
    const next = clipLoop(found.clip, role, s.set, s.key);
    const tone = 'tone' in slot.loop ? slot.loop.tone : undefined;
    // A new instrument or tone takes over from the next note; what is sounding lets go first.
    if (next.instrument !== slot.instrument || next.tone !== tone) endLoopSlot(slot, launchClockPosition().beat);
    slot.loop = next;
    slot.instrument = next.instrument;
  }
  const beatId = get(musicTransport).beatLoop;
  if (!beatId) return;
  const beat = findClip(s.session, beatId);
  if (!beat || beat.clip.kind !== 'beat' || beat.clip.pattern === s.pattern) return;
  if (sessionChanged) musicStudio.setPattern(beat.clip.pattern);
  else if (patternChanged) musicStudio.updateSessionClip(beatId, (c) => (c.kind === 'beat' ? { ...c, pattern: s.pattern } : c));
}

function isRecorded(loop: MelodicLoop | RecordedLoop): loop is RecordedLoop {
  return 'kind' in loop && loop.kind === 'recorded';
}

function activateBeat(clip: BeatLaunch): void {
  // Grid edits follow beatLoop. Detach the outgoing clip before replacing
  // the grid or setPattern writes the incoming notes into the previous row.
  musicTransport.update(t => ({ ...t, beatLoop: null, queuedBeat: null }));
  if (clip.kit) musicStudio.setDrumKit(clip.kit);
  musicStudio.setPattern(clip.pattern);
  musicTransport.update(t => ({ ...t, beatLoop: clip.id }));
}

function launchBeatLoop(pattern: DrumPattern, id: string, now: boolean, kit?: string, atBeat?: number, fromNow = false): void {
  const clip = { pattern, id, kit };
  const beat = launchClockPosition().beat;
  const origin = atBeat ?? (sequencer && !now ? nextBar(beat) : Math.floor(beat / 4) * 4);
  if (sequencer && origin > beat) {
    pendingBeat = { at: origin, clip };
    musicTransport.update(t => ({ ...t, queuedBeat: id }));
    return;
  }
  pendingBeat = null;
  activateBeat(clip);
  if (!sequencer) startSequencer(fromNow ? undefined : atBeat, origin);
  else sequencer.origin = origin;
}

/** Stop the loop in a slot (and one handing over to it); notes they were holding let go now. */
export function stopLoop(role: LoopRole): void {
  stopAudioPart(role);
  const beat = launchClockPosition().beat;
  const slot = loopSlots.get(role);
  if (slot) endLoopSlot(slot, beat);
  loopSlots.delete(role);
  for (let i = endingSlots.length - 1; i >= 0; i--) {
    if (endingSlots[i].loop.role !== role) continue;
    endLoopSlot(endingSlots[i], beat);
    endingSlots.splice(i, 1);
  }
  const s = get(musicStudio);
  const playing = { ...s.playingLoops };
  const queued = { ...s.queuedLoops };
  delete playing[role];
  delete queued[role];
  musicStudio.setTransport({ playingLoops: playing, queuedLoops: queued });
}

export function stopAllLoops(): void {
  for (const role of [...new Set([...loopSlots.keys(), ...audioParts.keys()])]) stopLoop(role);
  for (const slot of endingSlots.splice(0)) endLoopSlot(slot, launchClockPosition().beat);
  pendingBeat = null;
  musicTransport.update((t) => ({ ...t, queuedBeat: null }));
}

/** A loop's note on the clip's own tone, when it has one. */
function onTone(slot: LoopSlot, event: NoteEvent): NoteEvent {
  const tone = 'tone' in slot.loop ? slot.loop.tone : undefined;
  return { ...event, loopRole: slot.loop.role, ...(tone ? { tone } : {}) };
}

function endLoopSlot(slot: LoopSlot, atBeat: number): void {
  const time = audio.peekNow() ?? 0;
  for (const p of slot.pending) {
    if (p.offBeat > atBeat) sendCut(onTone(slot, noteOff(slot.instrument, p.note, 'sequencer', time)));
  }
  slot.pending = [];
}

function scheduleLoops(beat: number, horizon: number, timeAt: (b: number) => number): void {
  const s = get(musicStudio);
  const announce: Partial<Record<LoopRole, string>> = {};
  const schedule = (slot: LoopSlot) => {
    const until = slot.stopBeat === null ? horizon : Math.min(horizon, slot.stopBeat);
    if (until > slot.scheduledBeat) {
      const notes = isRecorded(slot.loop)
        ? recordedNotesBetween(slot.loop, slot.startBeat, slot.scheduledBeat, until)
        : loopNotesBetween(slot.loop, s.key, slot.startBeat, slot.scheduledBeat, until);
      for (const n of notes) {
        const offBeat = slot.stopBeat === null ? n.beat + n.dur : Math.min(n.beat + n.dur, slot.stopBeat);
        send(onTone(slot, noteOn(slot.instrument, n.note, n.velocity, 'sequencer', timeAt(n.beat))));
        send(onTone(slot, noteOff(slot.instrument, n.note, 'sequencer', timeAt(offBeat))));
        slot.pending.push({ note: n.note, offBeat });
      }
      slot.scheduledBeat = until;
    }
    slot.pending = slot.pending.filter((p) => p.offBeat > beat);
  };
  for (const [role, slot] of loopSlots) {
    schedule(slot);
    if (slot.stopBeat !== null && beat >= slot.stopBeat) {
      stopTrack(role);
      continue;
    }
    if (!slot.announced && beat >= slot.startBeat - 0.01) {
      slot.announced = true;
      announce[role] = slot.loop.id;
    }
  }
  for (let i = endingSlots.length - 1; i >= 0; i--) {
    const slot = endingSlots[i];
    schedule(slot);
    if (slot.stopBeat !== null && beat >= slot.stopBeat) endingSlots.splice(i, 1);
  }
  if (Object.keys(announce).length) {
    const queued = { ...get(musicStudio).queuedLoops };
    for (const role of Object.keys(announce) as LoopRole[]) delete queued[role];
    musicStudio.setTransport({ playingLoops: { ...get(musicStudio).playingLoops, ...announce }, queuedLoops: queued });
  }
}

function scheduleLoopWindow(): void {
  if (!loopSlots.size && !endingSlots.length) return;
  const now = audio.now();
  const { beat, beatMs } = launchClockPosition();
  // Under Link, scheduled early by the output latency so it is heard on the session's beats.
  const lead = linkLeadSeconds(audio.context());
  const horizon = beat + ((LOOKAHEAD_SECONDS + Math.max(0, lead)) * 1000) / beatMs;
  scheduleLoops(beat, horizon, (b) => Math.max(now, now + ((b - beat) * beatMs) / 1000 - lead));
}

// ── Loop recorder ───────────────────────────────────────────────────────

/** Live playing, kept for capture and for the recording window. */
const played = new PlayedNotes();
let loopRec: { startBeat: number; endBeat: number | null; clickBeat: number } | null = null;
/** Grid steps a live hit was just recorded onto, `${voice}:${absolute step}`: the sequencer skips them once. */
const heardLive = new Set<string>();

const isLive = (source: NoteSource) => source === 'keyboard' || source === 'screen' || source === 'midi';

/** Launch-clock beat at an audio-clock time. */
function beatAtTime(time: number): number {
  const { beat, beatMs } = launchClockPosition();
  const now = audio.peekNow() ?? time;
  return beat + ((time - now) * 1000) / beatMs;
}

function trackPlayed(event: NoteEvent): void {
  if (!isLive(event.source)) return;
  const beat = beatAtTime(event.time);
  if (event.instrument === 'drums') {
    if (event.type !== 'on') return;
    const voice = event.drum ?? drumVoiceForNote(event.note);
    played.hit(voice, event.note, event.velocity, beat);
    if (loopRec && beat >= loopRec.startBeat - EARLY_GRACE_BEATS) recordHit(voice, event.velocity, beat);
  } else if (event.type === 'on') {
    played.noteOn(event.instrument, event.note, event.velocity, beat);
  } else {
    played.noteOff(event.instrument, event.note, beat);
  }
  played.forgetBefore(Math.min(beat - CAPTURE_WINDOW_BEATS, stationOldestBeat(beat)));
}

/** Touch drumming while recording writes each hit into the beat grid, which keeps playing it. */
function recordHit(voice: DrumVoice, velocity: number, beat: number): void {
  const s = get(musicStudio);
  const beats = loopRec?.endBeat != null ? loopRec.endBeat - loopRec.startBeat : 0;
  const grid = s.quantize === 'off' || s.quantize === '1/64' ? 64 : s.quantize === '1/32' ? 32 : s.pattern.grid ?? 16;
  const pattern = changePatternGrid(s.pattern, Math.max(grid, s.pattern.grid ?? 16) as 16 | 32 | 64);
  const origin = sequencer?.origin ?? 0;
  const snapped = quantizeDrumHit(pattern, beat - origin, s.quantize);
  musicStudio.setPattern(writeHits(pattern, [{ beat: snapped, voice, velocity }], beats));
  const step = nearestGridStep(snapped, pattern.grid, pattern.swing);
  const at = origin + swingBeat(step / stepsPerBeat(pattern.grid), pattern.swing);
  if (sequencer && at >= sequencer.scheduledBeat) heardLive.add(`${voice}:${beatTick(at)}`);
  if (!sequencer) startSequencer();
}

/**
 * Record button: the first press counts in to the next bar and records the
 * set number of bars (or until pressed again, ending on a bar line). A press
 * during the count-in cancels.
 */
export function toggleLoopRecord(): void {
  ensureMusicRuntime();
  audio.now();
  const { beat } = launchClockPosition();
  if (loopRec) {
    if (beat < loopRec.startBeat) {
      loopRec = null;
    } else {
      const end = Math.max(loopRec.startBeat + BEATS_PER_BAR, nextBar(beat));
      loopRec.endBeat = loopRec.endBeat === null ? end : Math.min(loopRec.endBeat, end);
    }
    publishLoopRec(beat);
    return;
  }
  const s = get(musicStudio);
  const startBeat = nextBar(beat + 1e-3);
  loopRec = {
    startBeat,
    endBeat: s.recordLength ? startBeat + s.recordLength * BEATS_PER_BAR : null,
    clickBeat: Math.ceil(beat),
  };
  heardLive.clear();
  publishLoopRec(beat);
  ensureScheduler();
  ensureFrameLoop();
}

/**
 * Keep what was just played without having recorded it: the latest phrase,
 * in whole bars, starts looping at once in step with the clock.
 * Returns how many loops it made (a beat counts as one), 0 if nothing was played.
 */
export function captureLoop(): number {
  ensureMusicRuntime();
  audio.now();
  const { beat } = launchClockPosition();
  const phrase = capturePhrase(played.all(), beat);
  if (!phrase) return 0;
  const s = get(musicStudio);
  const take = takeLoop(played.between(phrase.startBeat, phrase.startBeat + phrase.beats), phrase.startBeat, phrase.beats, quantizeBeats(s.quantize));
  // What was kept is used up: the next capture starts from new playing. A
  // looper track still recording keeps the notes it needs.
  played.forgetBefore(Math.min(beat + 1e-6, stationOldestBeat(beat + 1e-6)));
  return keepTake(take, beat, true);
}

/** Keep the beat grid as a clip in the beat track's first empty slot, and play it from there. */
export function saveBeat(): void {
  const s = get(musicStudio);
  const id = generateUUID();
  const names = s.session.beats.filter((c): c is SessionClip => !!c);
  musicStudio.addSessionClip('beats', { kind: 'beat', id, name: nextRecordedName(names, 'Beat'), pattern: s.pattern });
  musicTransport.update((t) => ({ ...t, beatLoop: id }));
}

/** After drumming into the grid, the beat lives in a clip: the playing one, or a new one. */
function keepBeatInSession(): void {
  const beatId = get(musicTransport).beatLoop;
  if (beatId && findClip(get(musicStudio).session, beatId)) return;
  saveBeat();
}

/** Turn a take into recorded loops that start repeating from `fromBeat`; drums go into the grid. */
function keepTake(take: LoopTake, fromBeat: number, writeDrums: boolean): number {
  let made = 0;
  const s = get(musicStudio);
  const kept: RecordedLoop[] = [];
  for (const [instrument, notes] of take.melodic) {
    if (!notes.length) continue;
    const loop: RecordedLoop = {
      kind: 'recorded',
      id: generateUUID(),
      name: nextRecordedName([...sessionClips(s.session), ...kept], recordedLoopLabel(instrument)),
      role: roleForRecording(instrument, notes),
      instrument,
      beats: take.beats,
      notes,
      createdAt: Date.now(),
    };
    kept.push(loop);
  }
  for (const loop of kept) {
    musicStudio.addSessionClip(loop.role, clipFromRecording(loop));
    startRecordedLoop(loop, take.startBeat, fromBeat);
    made++;
  }
  if (writeDrums && take.hits.length) {
    const pattern = get(musicStudio).pattern;
    const grid = Math.max(pattern.grid ?? 16, gridForBeats(take.hits.map(h => h.beat))) as 16 | 32 | 64;
    musicStudio.setPattern(writeHits(changePatternGrid(pattern, grid), take.hits, take.beats));
    if (!sequencer) startSequencer();
    made++;
  }
  if (take.hits.length) keepBeatInSession();
  return made;
}

function sessionClips(session: Session): SessionClip[] {
  return TRACK_IDS.flatMap((t) => session[t].filter((c): c is SessionClip => !!c));
}

/** A recorded loop takes its slot at once, in phase with where it was played. */
function startRecordedLoop(loop: RecordedLoop, startBeat: number, fromBeat: number): void {
  const old = loopSlots.get(loop.role);
  if (old) {
    old.stopBeat = fromBeat;
    endingSlots.push(old);
  }
  loopSlots.set(loop.role, {
    loop,
    instrument: loop.instrument,
    startBeat,
    scheduledBeat: fromBeat,
    stopBeat: null,
    pending: [],
    announced: true,
  });
  const s = get(musicStudio);
  const queued = { ...s.queuedLoops };
  delete queued[loop.role];
  musicStudio.setTransport({ playingLoops: { ...s.playingLoops, [loop.role]: loop.id }, queuedLoops: queued });
  ensureScheduler();
  ensureFrameLoop();
}

/** The count-in and recording clicks, and the end of a recording. */
function scheduleLoopRecorder(): void {
  if (!loopRec) return;
  const now = audio.now();
  const { beat, beatMs } = launchClockPosition();
  if (loopRec.endBeat !== null && beat >= loopRec.endBeat - 0.02) {
    finishLoopRecord(loopRec.startBeat, loopRec.endBeat);
    return;
  }
  // Clicks count in, and keep time while recording when nothing else plays.
  const quiet = !sequencer && !loopSlots.size && !replay && !externalClock();
  const horizon = beat + (LOOKAHEAD_SECONDS * 1000) / beatMs;
  for (let b = Math.max(loopRec.clickBeat, Math.ceil(beat - 1e-6)); b < horizon; b++) {
    if (b < loopRec.startBeat || quiet) audio.click(Math.max(now, now + ((b - beat) * beatMs) / 1000), b % BEATS_PER_BAR === 0);
    loopRec.clickBeat = b + 1;
  }
}

function finishLoopRecord(startBeat: number, endBeat: number): void {
  loopRec = null;
  heardLive.clear();
  const s = get(musicStudio);
  const take = takeLoop(played.between(startBeat, endBeat), startBeat, endBeat - startBeat, quantizeBeats(s.quantize));
  // Used up, except what a looper track still recording needs.
  played.forgetBefore(Math.min(endBeat, stationOldestBeat(endBeat)));
  // Drums were written into the grid as they were played.
  keepTake(take, endBeat, false);
  publishLoopRec(launchClockPosition().beat);
}

function publishLoopRec(beat: number): void {
  const next: MusicTransportState['loopRec'] = loopRec
    ? { phase: beat < loopRec.startBeat ? 'count' : 'rec', startBeat: loopRec.startBeat, endBeat: loopRec.endBeat, beat }
    : LOOP_REC_OFF;
  const t = get(musicTransport);
  // What it shows is whole beats to go (counting in) and bars to go: publish
  // when those change, not every frame (a dozen panels read the transport).
  const left = (r: MusicTransportState['loopRec']) => `${Math.ceil(r.startBeat - r.beat)}:${r.endBeat === null ? '' : Math.ceil(r.endBeat - r.beat)}`;
  if (t.loopRec.phase === next.phase && t.loopRec.endBeat === next.endBeat && t.loopRec.startBeat === next.startBeat && left(t.loopRec) === left(next)) return;
  musicTransport.set({ ...t, loopRec: next });
}

function cancelLoopRecord(): void {
  loopRec = null;
  heardLive.clear();
  publishLoopRec(0);
}

// ── Pads ────────────────────────────────────────────────────────────────

/** What a pad plays: a kit voice, or one of the shots. */
export type PadSound = { kind: 'drum'; voice: DrumVoice } | { kind: 'shot'; index: number };

/** Note repeat rates, in beats. */
export const REPEAT_RATES = [
  { id: '1/8', beats: 1 / 2 },
  { id: '1/16', beats: 1 / 4 },
  { id: '1/32', beats: 1 / 8 },
  { id: '1/64', beats: 1 / 16 },
  { id: '1/8T', beats: 1 / 3 },
  { id: '1/16T', beats: 1 / 6 },
] as const;

const SHOT_LENGTH_SECONDS = 0.16;
/** Pads held with note repeat on, by pointer. */
const repeats = new Map<number, { sound: PadSound; velocity: number; rate: number; nextBeat: number }>();

function firePad(sound: PadSound, velocity: number, time: number): void {
  if (sound.kind === 'drum') {
    send(noteOn('drums', DRUM_NOTES[sound.voice], velocity, 'screen', time));
    return;
  }
  fireFxPad(sound.index, velocity, time);
}

/** The sound on one of the current set's FX pads. */
export function fxPadSound(index: number) {
  const s = get(musicStudio);
  return soundById(s.fxPads[s.set][index]);
}

/**
 * Fire an FX pad. An atmosphere starts, or stops if it is playing. A
 * one-shot plays and its note is held for as long as it sounds, so the
 * visuals following it build with a riser and fall with a drop.
 */
function fireFxPad(index: number, velocity: number, time: number): void {
  const note = 60 + index;
  if (fxPadSound(index)?.kind === 'loop') {
    // The engine knows whether the atmosphere plays; the pad's held count
    // follows it. Counted like a key, a count left over from a stop the pad
    // never saw swallowed the next off, and the atmosphere could not be
    // switched off again.
    held.forget('shots', note);
    if (audio.padLoopPlaying(index)) noteBus.emit(noteOff('shots', note, 'screen', time));
    else send(noteOn('shots', note, velocity, 'screen', time));
    publishSustaining();
    return;
  }
  send(noteOn('shots', note, velocity, 'screen', time));
  const end = audio.padEnd(index);
  const off = end !== null && Number.isFinite(end) ? Math.min(end, time + 32) : time + SHOT_LENGTH_SECONDS;
  send(noteOff('shots', note, 'screen', Math.max(time + SHOT_LENGTH_SECONDS, off)));
}

/** A pad pressed: it plays now, and with a repeat rate keeps playing on that grid while held. */
export function padDown(pointerId: number, sound: PadSound, velocity: number, repeatRate = 0): void {
  ensureMusicRuntime();
  firePad(sound, velocity, liveTime());
  // An atmosphere is switched, not repeated.
  if (sound.kind === 'shot' && fxPadSound(sound.index)?.kind === 'loop') return;
  if (repeatRate > 0) {
    const { beat } = launchClockPosition();
    repeats.set(pointerId, { sound, velocity, rate: repeatRate, nextBeat: (Math.floor(beat / repeatRate + 1e-6) + 1) * repeatRate });
    ensureScheduler();
  }
}

export function padUp(pointerId: number): void {
  repeats.delete(pointerId);
}

function scheduleRepeats(): void {
  if (!repeats.size) return;
  const now = audio.now();
  const { beat, beatMs } = launchClockPosition();
  const lead = linkLeadSeconds(audio.context());
  const horizon = beat + ((LOOKAHEAD_SECONDS + Math.max(0, lead)) * 1000) / beatMs;
  for (const hold of repeats.values()) {
    // After a clock jump, pick up from the next grid line rather than catching up.
    if (beat - hold.nextBeat > hold.rate) hold.nextBeat = (Math.floor(beat / hold.rate) + 1) * hold.rate;
    for (; hold.nextBeat < horizon; hold.nextBeat += hold.rate) {
      firePad(hold.sound, hold.velocity, Math.max(now, now + ((hold.nextBeat - beat) * beatMs) / 1000 - lead));
    }
  }
}

// ── Dub controls ────────────────────────────────────────────────────────

let throwHeld = false;
let dropHeld = false;

/** Hold the siren (or latch it); it sounds through whatever its cable reaches. */
export function setSiren(on: boolean): void {
  ensureMusicRuntime();
  if (on) playNote('siren', 72, 0.85, 'screen');
  else releaseNote('siren', 72, 'screen');
}

/** Fire one of the current set's eight FX pads. */
export function triggerShot(index: number, velocity = 0.85): void {
  ensureMusicRuntime();
  fireFxPad(index, velocity, liveTime());
}

/**
 * Fire a dub shot. Its tail rings out on its own; a held pad with Hold on
 * keeps the echo going until releaseDubShot. The visuals see the hit and
 * its echoes, as hits that fade with each repeat.
 */
export function fireDubShot(index: number, velocity = 0.85): void {
  ensureMusicRuntime();
  if (!playDubShot(index, velocity, audio.now(), 'screen')) return;
  audio.holdDubShot(index, true);
  // The looper can record the tap.
  captureSourceHit('dub', index, velocity, beatAtTime(audio.now()));
}

/** Fire shot `index` at `time`, with its hits (and its echoes) for the visuals. False when there is no such shot. */
function playDubShot(index: number, velocity: number, time: number, source: NoteSource, loopTrack?: number): boolean {
  const shot = get(musicStudio).dubShots[index];
  if (!shot) return false;
  const repeat = audio.fireDubShot(index, velocity, time);
  // The last few shots share the top note: it only tells the visuals a shot fired.
  const note = Math.min(127, DUB_SHOT_NOTE + index);
  const tag = loopTrack === undefined ? {} : { loopTrack };
  let vel = velocity;
  const echoes = repeat > 0 ? Math.min(8, Math.max(1, Math.round(1 + shot.feedback * 7))) : 0;
  for (let k = 0; k <= echoes; k++) {
    const at = time + k * repeat;
    send({ ...noteOn('shots', note, Math.max(0.05, vel), source, at), ...tag });
    send({ ...noteOff('shots', note, source, at + Math.min(0.08, repeat * 0.5)), ...tag });
    vel *= 0.35 + shot.feedback * 0.55;
  }
  return true;
}

/** An agent's dub shot (mcp/agentAudio.ts), on its own echo; the visuals see it like any shot. */
export function playAgentShot(slot: number, shot: DubShot, velocity: number, sample?: DubSample): void {
  ensureMusicRuntime();
  const repeat = audio.fireAgentShot(slot, shot, velocity, sample);
  const time = audio.now();
  const echoes = repeat > 0 ? Math.min(8, Math.max(1, Math.round(1 + shot.feedback * 7))) : 0;
  let vel = velocity;
  for (let k = 0; k <= echoes; k++) {
    const at = time + k * repeat;
    send(noteOn('shots', DUB_SHOT_NOTE + slot, Math.max(0.05, vel), 'screen', at));
    send(noteOff('shots', DUB_SHOT_NOTE + slot, 'screen', at + Math.min(0.08, repeat * 0.5)));
    vel *= 0.35 + shot.feedback * 0.55;
  }
}

/** Let go of a held dub shot: a Hold echo starts to fade. */
export function releaseDubShot(index: number): void {
  audio.holdDubShot(index, false);
  captureSourceRelease('dub', index, beatAtTime(audio.now()));
}

/** A loop's dub shot: fired at `time`; a shot with Hold holds its echo for as long as it was held when played. */
function loopDubShot(index: number, velocity: number, time: number, dur: number, track: number): void {
  if (!playDubShot(index, velocity, time, 'sequencer', track)) return;
  if (!get(musicStudio).dubShots[index]?.hold) return;
  const delay = Math.max(0, (time - audio.now()) * 1000);
  setTimeout(() => {
    audio.holdDubShot(index, true);
    setTimeout(() => audio.holdDubShot(index, false), Math.max(0, dur * 1000));
  }, delay);
}

// ── Loop previews (the loop browser) ───────────────────────────────────

/** The loop being previewed, or null. */
export const previewingLoop = writable<string | null>(null);
let preview: {
  loop: MelodicLoop | BeatLoop;
  start: number;
  end: number;
  scheduled: number;
  instrument: InstrumentId;
  tone?: string;
  /** The drum groove it locks with, played along when nothing else is. */
  groove?: BeatLoop;
  auditionKit?: string;
  previousKit?: string | null;
  pending: Array<{ note: number; offBeat: number; instrument: InstrumentId }>;
} | null = null;
let previewTimer: ReturnType<typeof setInterval> | null = null;

/**
 * Preview a loop twice through, in the studio's key and tempo, on its own
 * tone: on the next beat when music is playing, so it lands in time, at once
 * when nothing is. One preview at a time; null (or the same loop) stops it.
 */
export function previewLoop(id: string | null): void {
  const same = id !== null && get(previewingLoop) === id;
  stopPreview();
  if (!id || same) return;
  const loop = loopById(id);
  if (!loop) return;
  ensureMusicRuntime();
  audio.now();
  const { beat } = launchClockPosition();
  const playing = !!sequencer || loopSlots.size > 0;
  const start = playing ? Math.ceil(beat - 1e-6) : beat;
  const beats = 'rows' in loop ? patternBeats(beatPattern(loop)) : loop.beats;
  const s = get(musicStudio);
  preview = {
    loop,
    start,
    end: start + beats * 2,
    scheduled: start,
    instrument: 'rows' in loop ? 'drums' : ROLE_INSTRUMENTS[s.set][loop.role],
    tone: 'rows' in loop ? undefined : loop.tone,
    groove: !playing && !('rows' in loop) && loop.groove ? (loopById(loop.groove) as BeatLoop | undefined) : undefined,
    pending: [],
  };
  const auditionKit = 'rows' in loop ? loop.kit : preview.groove?.kit;
  if (!playing && auditionKit) {
    preview.previousKit = s.drumKit;
    preview.auditionKit = auditionKit;
    musicStudio.setDrumKit(auditionKit);
  }
  previewingLoop.set(id);
  previewTimer = setInterval(schedulePreview, 40);
  schedulePreview();
}

export function stopPreview(): void {
  if (previewTimer) clearInterval(previewTimer);
  previewTimer = null;
  if (preview) {
    const t = audio.peekNow() ?? 0;
    const beatNow = launchClockPosition().beat;
    for (const p of preview.pending) if (p.offBeat > beatNow) sendCut(previewEvent(noteOff(p.instrument, p.note, 'sequencer', t)));
  }
  if (preview?.auditionKit && !sequencer && get(musicStudio).drumKit === preview.auditionKit) {
    musicStudio.setDrumKit(preview.previousKit ?? null);
  }
  preview = null;
  if (get(previewingLoop) !== null) previewingLoop.set(null);
}

function previewEvent(event: NoteEvent): NoteEvent {
  return preview?.tone ? { ...event, tone: preview.tone } : event;
}

function schedulePreview(): void {
  const p = preview;
  if (!p) return;
  const { beat, beatMs } = launchClockPosition();
  if (beat >= p.end + 0.5) {
    stopPreview();
    return;
  }
  const now = audio.now();
  const timeAt = (b: number) => now + ((b - beat) * beatMs) / 1000;
  const until = Math.min(p.end, beat + 0.5);
  if (until <= p.scheduled) return;
  const drums = (loop: BeatLoop) => {
    const pattern = beatPattern(loop);
    for (const hit of stepsBetween(pattern, p.scheduled - p.start, until - p.start)) {
      send(noteOn('drums', DRUM_NOTES[hit.voice], hit.velocity, 'sequencer', timeAt(p.start + hit.beat)));
    }
  };
  if (p.groove) drums(p.groove);
  if ('rows' in p.loop) {
    drums(p.loop);
  } else {
    const s = get(musicStudio);
    for (const n of loopNotesBetween(p.loop, s.key, p.start, p.scheduled, until)) {
      const offBeat = Math.min(n.beat + n.dur, p.end);
      send(previewEvent(noteOn(p.instrument, n.note, n.velocity, 'sequencer', timeAt(n.beat))));
      send(previewEvent(noteOff(p.instrument, n.note, 'sequencer', timeAt(offBeat))));
      p.pending.push({ note: n.note, offBeat, instrument: p.instrument });
    }
    p.pending = p.pending.filter((x) => x.offBeat > beat);
  }
  p.scheduled = until;
}

// ── Build-ups and drops (buildDrop.ts, buildFx.ts) ─────────────────────

export interface BuildState {
  phase: 'idle' | 'building';
  /** Launch-clock beats. */
  start: number;
  land: number;
  /** 0-1 through the build: a control output (cv:build.progress) for macros and visuals. */
  progress: number;
}

export const buildState = writable<BuildState>({ phase: 'idle', start: 0, land: 0, progress: 0 });
let buildTimer: ReturnType<typeof setInterval> | null = null;
let dropTimer: ReturnType<typeof setTimeout> | null = null;
/** A note above the dub shots: silent, for the visuals' drop hit. */
const DROP_NOTE = 120;

/**
 * Start a build-up that lands on a bar line `bars` bars after the next one
 * (or on `land`, a launch-clock beat, for a drop now). Pressing it while a
 * build runs cancels it.
 */
export function startBuild(land?: number): void {
  ensureMusicRuntime();
  const s = get(musicStudio);
  const settings = s.build;
  const { beat, beatMs } = launchClockPosition();
  const target = land ?? buildLanding(beat, settings.bars);
  const now = audio.now();
  const timeAt = (b: number) => now + ((b - beat) * beatMs) / 1000;
  const current = get(buildState);
  const start = current.phase === 'building' && land !== undefined ? current.start : beat;
  const hits = rollHits(start, target, settings.gap).filter((h) => h.beat >= beat).map((h) => ({ time: timeAt(h.beat), velocity: h.velocity, pitch: h.pitch }));
  const kickOutFrom = settings.kickOut ? timeAt(Math.max(beat, target - Math.min(4, (target - start) / 2))) : null;
  audio.startBuild({ start: now, land: timeAt(target), beatSeconds: beatMs / 1000, hits, settings }, kickOutFrom);
  buildState.set({ phase: 'building', start, land: target, progress: buildProgress(start, target, beat) });
  runDropFx(null);
  if (buildTimer) clearInterval(buildTimer);
  buildTimer = setInterval(() => {
    const st = get(buildState);
    buildState.set({ ...st, progress: buildProgress(st.start, st.land, launchClockPosition().beat) });
  }, 40);
  if (dropTimer) clearTimeout(dropTimer);
  dropTimer = setTimeout(() => landDrop(timeAt(target)), Math.max(0, (target - beat) * beatMs - 15));
}

/** Drop on the next bar line, whatever length the build was given. */
export function dropNow(): void {
  const { beat } = launchClockPosition();
  const nextBar = Math.ceil(beat / 4 + 1e-6) * 4;
  // Too close to the bar line to build into it: take the one after.
  startBuild(nextBar - beat < 0.5 ? nextBar + 4 : nextBar);
}

/** Stop a build now; the mix goes back as it was. */
export function cancelBuild(): void {
  endBuildTimers();
  audio.cancelBuild();
  buildState.set({ phase: 'idle', start: 0, land: 0, progress: 0 });
  stopDropFx();
}

/** Build, or cancel a build already running. */
export function toggleBuild(): void {
  if (get(buildState).phase === 'building') cancelBuild();
  else startBuild();
}

function endBuildTimers(): void {
  if (buildTimer) clearInterval(buildTimer);
  if (dropTimer) clearTimeout(dropTimer);
  buildTimer = null;
  dropTimer = null;
}

// ── Drop FX on the output (dropFx.ts) ─────────────────────────────────

let dropFxTimer: ReturnType<typeof setInterval> | null = null;
let dropFxBeat: number | null = null;

/** Put the drop's effects on the VJ composition chain (live control: not saved, no undo). */
function setDropFxChain(effects: Effect[]): void {
  const st = get(vjClipLauncher);
  const others = st.compositionEffects.filter((e) => !e.id.startsWith(DROP_FX_PREFIX));
  if (!effects.length && others.length === st.compositionEffects.length) return;
  runAsLiveControl(() => vjClipLauncher.set({ ...st, compositionEffects: [...others, ...effects] }));
}

function stopDropFx(): void {
  if (dropFxTimer) clearInterval(dropFxTimer);
  dropFxTimer = null;
  dropFxBeat = null;
  setDropFxChain([]);
}

/** Run the drop's look: from the build's start, or from the drop (`dropBeat`) for its release. */
function runDropFx(dropBeat: number | null): void {
  const { dropFx } = get(musicStudio).build;
  if (dropFx === 'none') return stopDropFx();
  dropFxBeat = dropBeat;
  if (dropFxTimer) return;
  dropFxTimer = setInterval(() => {
    const b = get(musicStudio).build;
    const { beat, beatMs } = launchClockPosition();
    const release = dropFxBeat !== null;
    const e = dropFxEnvelope({ phase: release ? 'release' : 'build', progress: get(buildState).progress, sinceDrop: release ? beat - dropFxBeat! : 0 }, dropFxAmountNow(b.dropFxAmount), b.dropFxRelease);
    if (b.dropFx === 'none' || (release && e <= 0) || (!release && get(buildState).phase !== 'building')) return stopDropFx();
    setDropFxChain(dropFxEffects(b.dropFx, e, beat, 1000 / beatMs, getDefaultEffectParams));
  }, 33);
}

/** The downbeat: the visuals get a big hit, and the drop's scene or set comes in. */
function landDrop(at: number): void {
  dropHitAt = performance.now();
  endBuildTimers();
  runDropFx(launchClockPosition().beat);
  buildState.set({ phase: 'idle', start: 0, land: 0, progress: 0 });
  send(noteOn('shots', DROP_NOTE, 1, 'sequencer', at));
  send(noteOff('shots', DROP_NOTE, 'sequencer', at + 0.25));
  const { dropScene, dropSet } = get(musicStudio).build;
  if (dropSet && dropSet !== get(musicStudio).set) musicStudio.setSet(dropSet);
  if (dropScene && get(musicStudio).scenes.some((sc) => sc.id === dropScene)) launchScene(dropScene, true);
}

/** A dub throw: while held, everything in the echo chamber floods the tape echo. */
export function setThrow(on: boolean): void {
  throwHeld = on;
  refreshSound();
}

/** A drop: while held, the drums and bass cut out and the echoes carry the tune. */
export function setDrop(on: boolean): void {
  dropHeld = on;
  refreshSound();
}

function refreshSound(): void {
  const s = get(musicStudio);
  const volumes = morphedVolumes(s);
  for (const id of INSTRUMENTS) audio.setVolume(id, volumes[id]);
  audio.setParams(soundParams(s));
}

// ── Analog patching ─────────────────────────────────────────────────────

const ANALOG_SOURCES = new Set(['cv:analog.lfo', 'cv:analog.env', 'cv:analog.vco2']);

/** Cables between the analog synth's own jacks become audio-rate routes. */
function syncAnalogRoutes(s: MusicStudioState): void {
  const routes = s.cables.analog
    .filter((c) => ANALOG_SOURCES.has(c.from) && c.to.startsWith('dest:analog.'))
    .map((c) => ({ from: c.from.slice(10) as AnalogSource, to: c.to.slice(12) as AnalogDest }));
  audio.setAnalogRoutes(s.set === 'analog' ? routes : []);
}

// ── Scan synth ──────────────────────────────────────────────────────────

let scanTimer: ReturnType<typeof setInterval> | null = null;
let scanBusy = false;
let scanLevel = 0;
const SCAN_INTERVAL_MS = 90;
/** The frame the projector already shows, read small (48 px) through the
 *  core's live-output tap: no extra scene render, and an unchanged frame is
 *  not read again. */
const scanTap = new ScanFrameTap((since) => getNativeRendererFrameSnapshot(true, {
  live_output: true, tap: 'scan', max_dim: 48, ...(since !== null ? { since_frame: since } : {}),
}));

const midiToHz = (note: number) => 440 * Math.pow(2, (note - 69) / 12);

/** Start or stop the scan synth reading the live output. */
export function setScan(on: boolean): void {
  ensureMusicRuntime();
  musicStudio.setTransport({ scanOn: on });
  audio.scanRunning(on);
  if (on && !scanTimer) {
    scanTimer = setInterval(() => void scanTick(), SCAN_INTERVAL_MS);
  } else if (!on && scanTimer) {
    clearInterval(scanTimer);
    scanTimer = null;
    scanLevel = 0;
    // A read still in flight must not play or set the level after Stop.
    scanTap.invalidate();
  }
}

async function scanTick(): Promise<void> {
  if (scanBusy) return;
  scanBusy = true;
  try {
    const frame = await scanTap.frame();
    if (!frame || !scanTimer) return;
    const s = get(musicStudio);
    const x = scanPosition(launchClockPosition().beat, s.params['scan.speed'] ?? 0.5);
    const bands = columnBands(frame.pixels, frame.width, frame.height, frame.rowBytes, x, SCAN_PARTIALS);
    // Bands climb the key from the pitch knob's octave; spread widens the steps.
    const base = 24 + Math.round((s.params['scan.pitch'] ?? 0.4) * 36);
    const step = 0.5 + (s.params['scan.spread'] ?? 0.5) * 1.5;
    const freqs = bands.map((_, i) => midiToHz(scaleNote(s.key, Math.round(i * step), base)));
    audio.scanPlay(freqs, bands, s.params['scan.level'] ?? 0.6);
    scanLevel = bands.reduce((a, b) => a + b, 0) / bands.length;
  } catch {
    // No native frame to read (browser preview): the synth stays quiet.
  } finally {
    scanBusy = false;
  }
}

// ── Clocks ──────────────────────────────────────────────────────────────

function ensureScheduler(): void {
  if (schedulerHandle !== null) return;
  const tick = () => {
    if (!sequencer && !replay && !loopSlots.size && !endingSlots.length && !loopRec && !repeats.size && !stationBusy() && !audioParts.size) {
      clearInterval(schedulerHandle!);
      schedulerHandle = null;
      return;
    }
    try {
      scheduleSequencer();
      scheduleReplay();
      scheduleLoopWindow();
      scheduleLoopRecorder();
      scheduleRepeats();
      scheduleStation(LOOKAHEAD_SECONDS);
      followAudioTempo();
    } catch (err) {
      console.warn('[Music] scheduler failed:', err);
    }
  };
  schedulerHandle = setInterval(tick, SCHEDULER_INTERVAL_MS);
  tick();
}

/** The audio loop tracks when they exist (never created by the frame loop). */
function audioLoopTracksForFrame() {
  return audio.peekNow() === null ? null : existingAudioLoopTracks(audio);
}

function ensureFrameLoop(): void {
  if (frameHandle !== null || typeof requestAnimationFrame === 'undefined') return;
  frameHandle = requestAnimationFrame(frame);
}

function frame(): void {
  frameHandle = null;
  const now = audio.peekNow();
  if (now !== null) {
    visuals.advance(now);
    const { beat, beatMs } = launchClockPosition();
    voices.advance(now, { beat, beatSeconds: beatMs / 1000 });
    // Music Studio instances read this frame's signals when the frame sync
    // expands them (its own frame loop: nothing is published for it).
    studioDriven.clear();
    const active = visuals.isActive();
    // One last write after the note visuals go quiet leaves those clips at
    // rest; visual voices follow the clock, so they are written every frame.
    writeNoteInputs(active || visualsWereActive);
    visualsWereActive = active;
    routeControlCables();
    syncMacroFx();
    publishTransport(now);
    const loopAudio = audioLoopTracksForFrame();
    if (loopAudio) for (let i = 0; i < LOOP_TRACK_COUNT; i++) { const level = loopAudio.levelOf(i); if (level !== null) voices.setLevel(loopTrackSource(i), level); }
    if (loopRec) publishLoopRec(launchClockPosition().beat);
  } else if (studioHostsLive() > 0) {
    // No audio yet (the studio has not been opened this session): a studio
    // clip or layer still follows the clock. Only the beat moves; nothing
    // is sounding, so there is nothing else to advance.
    const { beat, beatMs } = launchClockPosition();
    voices.advance(-Infinity, { beat, beatSeconds: beatMs / 1000 });
    studioDriven.clear();
  }
  const s = get(musicStudio);
  // A store write above can already have queued the next frame (a studio
  // instance's scene sync wakes the loop): never queue a second one, or the
  // loop doubles every frame.
  if (frameHandle !== null) return;
  if (s.isOpen || sequencer || replay || loopSlots.size || loopRec || stationBusy() || visualsWereActive || studioHostsLive() > 0) frameHandle = requestAnimationFrame(frame);
}

function publishTransport(now: number): void {
  const s = get(musicStudio);
  const beat = launchClockPosition().beat;
  const step = sequencer && beat >= sequencer.origin ? stepAt(s.pattern, beat - sequencer.origin) : -1;
  const acidStep = sequencer && s.acidOn && beat >= acidFromBeat ? Math.floor(beat * stepsPerBeat(s.acidRate)) % ACID_STEPS : -1;
  const progress = replay && replay.take.length > 0
    ? Math.max(0, Math.min(1, (replay.loop ? (now - replay.origin) % replay.take.length : now - replay.origin) / replay.take.length))
    : 0;
  const t = get(musicTransport);
  if (t.step !== step || t.acidStep !== acidStep || Math.abs(t.takeProgress - progress) > 0.002) {
    musicTransport.set({ ...t, step, acidStep, takeProgress: progress });
  }
}

// ── Control cables ──────────────────────────────────────────────────────

/** Layers a cable is pulsing, with the opacity to put back when it is unplugged. */
const pulsedLayers = new Map<number, number>();
const lastSent = new Map<string, number>();

/** The current 0-1 value of a control output. */
function controlValue(jack: string, params: Record<string, number>): number {
  const name = jack.slice(3);
  if (name === 'xy.x' || name === 'xy.y') return params[name] ?? 0.5;
  if (name === 'build.progress') return get(buildState).progress;
  if (name === 'drone.level') return visuals.instrumentLevel('drone');
  if (name === 'bowls.ring') return visuals.instrumentLevel('bowls');
  if (name === 'acid.level') return visuals.instrumentLevel('acid');
  if (name === 'acid.cutoff') return Math.min(1, (params['acid.cutoff'] ?? 0.35) * (0.4 + 0.6 * visuals.instrumentLevel('acid')) * 1.6);
  if (name.startsWith('drum.')) return visuals.drumLevel(name.slice(5) as DrumVoice);
  if (name.startsWith('pad.')) return machineHooks?.padLevel(name) ?? 0;
  if (name === 'analog.lfo') return audio.analogLfo();
  if (name === 'analog.env' || name === 'analog.vco2' || name === 'analog.level') return visuals.instrumentLevel('analog');
  if (name === 'dubbass.level') return visuals.instrumentLevel('dubbass');
  if (name === 'siren.level') return visuals.instrumentLevel('siren');
  if (name === 'shots.level' || name === 'pads.level') return visuals.instrumentLevel('shots');
  if (name === 'scan.level') return scanLevel;
  // Whatever the keys play, in any set.
  if (name === 'keys.level') return visuals.instrumentLevel(get(musicStudio).instrument);
  // Any instrument by id, a loop track by role, a mixer channel (band inputs), the master, the drop.
  if (name.startsWith('inst.')) return visuals.instrumentLevel(name.slice(5, -6) as InstrumentId);
  if (name.startsWith('track.')) return visuals.instrumentLevel(ROLE_INSTRUMENTS[get(musicStudio).set][name.slice(6, -6) as LoopRole]);
  if (name.startsWith('chan.')) return audio.channelLevels([name.slice(5, -6) as ChannelId])[name.slice(5, -6) as ChannelId] ?? 0;
  if (name === 'master.level') return Math.max(...audio.masterLevels());
  if (name === 'build.drop') return Math.max(0, 1 - (performance.now() - dropHitAt) / 400);
  return 0;
}

let dropHitAt = -Infinity;
/** The studio's params as of its last change, for the signal bus's readers. */
let cvParams: Record<string, number> = {};

let macroSyncAt = 0;

/** Hand the macros' sound effects their knob values (and the tempo, for synced delays). */
function syncMacroFx(force = false): void {
  const now = performance.now();
  if (!force && now - macroSyncAt < 250) return;
  macroSyncAt = now;
  const s = get(musicStudio);
  const values = new Map(get(macros).macros.map((m) => [m.id, m.value]));
  audio.setMacroFx(
    get(macros).macros.map((m) => ({ macroValue: values.get(m.id) ?? 0, effects: s.macroFx[m.id] ?? [] })),
    launchClockTempo(),
  );
}

// Live modulation from cables, applied without writing the saved project.
const cableFollow = new Map<string, CableFollow>();
/** Each cabled macro's own value from before its cables, put back when the last one is unplugged. */
const macroBase = new Map<string, number>();
let cablesAt = 0;
/** Mixer pans and sends, insert params and the drop FX amount, as the cables have them now. */
const cableMods = new Map<string, number>();
let modSig = '';

/**
 * Drive every control cable of the current set, once per frame. Cables are
 * part of the set, not of the Studio view: they keep working with the view
 * closed (the tray, the deck, another mode). Exported for tests.
 */
export function routeControlCables(): void {
  const s = get(musicStudio);
  const cables = s.cables[s.set] ?? [];
  const now = performance.now();
  const dt = cablesAt ? Math.min(0.1, (now - cablesAt) / 1000) : 1 / 60;
  cablesAt = now;
  // Each source read once, shared by every cable from it.
  const raw = new Map<string, number>();
  const inputs = new Map<string, number[]>();
  const seen = new Set<string>();
  for (const cable of cables) {
    if (!cable.from.startsWith('cv:')) continue;
    // The analog synth's own sources reach its inputs at audio rate instead.
    if (ANALOG_SOURCES.has(cable.from) && cable.to.startsWith('dest:analog.')) continue;
    let r = raw.get(cable.from);
    if (r === undefined) {
      r = controlValue(cable.from, s.params);
      raw.set(cable.from, r);
    }
    const f = stepCable(cableFollow.get(cable.id) ?? newFollow(), r, dt, cable);
    cableFollow.set(cable.id, f);
    seen.add(cable.id);
    const list = inputs.get(cable.to) ?? [];
    list.push(contribution(f.value, cable));
    inputs.set(cable.to, list);
  }
  for (const id of [...cableFollow.keys()]) if (!seen.has(id)) cableFollow.delete(id);

  const live = new Set<number>();
  const mods = new Map<string, number>();
  const voiceMods = new Map<number, number>();
  for (const [to, parts] of inputs) {
    const value = sumInput(parts);
    if (to.startsWith('dest:voice.')) voiceMods.set(Number(to.slice(11, -6)), value);
    else if (to.startsWith('dest:mix.') || to.startsWith('dest:insert:') || to === 'dest:dropfx.amount') mods.set(to, value);
    if (to.startsWith('dest:layer:')) live.add(Number(to.slice(11)));
    const previous = lastSent.get(to);
    if (previous !== undefined && Math.abs(previous - value) < 0.004) continue;
    lastSent.set(to, value);
    if (to.startsWith('dest:macro:')) {
      // Where the knob was before a cable took it, to go back to when unplugged.
      if (!macroBase.has(to)) macroBase.set(to, get(macros).macros.find((m) => m.id === to.slice(11))?.value ?? 0);
      macros.setMacroValue(to.slice(11), value);
    } else if (to.startsWith('dest:analog.')) {
      audio.setAnalogExternal(to.slice(12) as AnalogDest, value);
    } else if (to.startsWith('dest:layer:')) {
      const layer = Number(to.slice(11));
      if (!pulsedLayers.has(layer)) pulsedLayers.set(layer, get(vjClipLauncher).layerStates[layer]?.opacity ?? 1);
      // A pulse: dim between hits, full on the hit.
      vjClipLauncher.setLayerOpacity(layer, (pulsedLayers.get(layer) ?? 1) * (0.08 + 0.92 * value), 'A');
    }
  }
  setStudioVoiceMods(voiceMods);
  for (const [layer, base] of pulsedLayers) {
    if (live.has(layer)) continue;
    pulsedLayers.delete(layer);
    lastSent.delete(`dest:layer:${layer}`);
    vjClipLauncher.setLayerOpacity(layer, base, 'A');
  }
  for (const key of [...lastSent.keys()]) {
    if (inputs.has(key)) continue;
    lastSent.delete(key);
    if (key.startsWith('dest:analog.')) audio.setAnalogExternal(key.slice(12) as AnalogDest, null);
    if (key.startsWith('dest:macro:') && macroBase.has(key)) {
      macros.setMacroValue(key.slice(11), macroBase.get(key)!);
      macroBase.delete(key);
    }
  }
  // Mixer and insert modulation: pushed when it moves by more than a hair.
  const sig = [...mods].map(([k, v]) => `${k}=${v.toFixed(3)}`).join('|');
  if (sig !== modSig) {
    modSig = sig;
    cableMods.clear();
    for (const [k, v] of mods) cableMods.set(k, v);
    applyCableMods(s);
  }
}

/** The mixer with the cables' pans and sends on top, and the inserts' modulated params. */
function applyCableMods(s: MusicStudioState): void {
  let mixer = s.mixer;
  const insertMods = new Map<string, number>();
  for (const [key, v] of [...cableMods, ...performMods]) {
    if (key.startsWith('dest:mix.')) {
      const [ch, what, send] = key.slice(9).split('.') as [ChannelId, string, string?];
      const strip = { ...stripFor(mixer, ch) };
      if (what === 'pan') strip.pan = v * 2 - 1;
      else if (what === 'send' && send) strip.sends = { ...(strip.sends ?? { reverb: 0, echo: 0, spring: 0 }), [send]: v };
      mixer = { ...mixer, [ch]: strip };
    } else if (key.startsWith('dest:insert:')) {
      insertMods.set(key.slice(12), v);
    }
  }
  audio.setMixer(mixer, mixerChannels(s.set, s.liveInputs.length));
  audio.setInsertMods(insertMods);
}

/** Live mods from playing (a pad's Y on a send or the pan), on top of the cables'. */
const performMods = new Map<string, number>();
export function setPerformMod(key: string, value: number | null): void {
  if (value === null) {
    if (!performMods.delete(key)) return;
  } else if (performMods.get(key) === value) return;
  else performMods.set(key, value);
  applyCableMods(get(musicStudio));
}

/** The drop FX amount, from a cable if one is plugged in. */
export function dropFxAmountNow(saved: number): number {
  return cableMods.get('dest:dropfx.amount') ?? saved;
}

/** The knobs and faders as the sound engine hears them (soundMorph.ts). */
const soundParams = (s: MusicStudioState) => soundParamsFor(s, throwHeld);
const morphedVolumes = (s: MusicStudioState) => morphedVolumesFor(s, dropHeld);

// ── Shader clips ────────────────────────────────────────────────────────

interface ClipNoteInputs {
  driven: string[];
  /** The shader's default noteMode, when it declares one. */
  modeDefault: number;
  /** Visual voice inputs it declares, and its defaults for which sound it follows and auto. */
  voice: string[];
  sourceDefault: number;
  autoDefault: number;
}

const inputCache = new Map<string, ClipNoteInputs>();
const NO_NOTE_INPUTS: ClipNoteInputs = { driven: [], modeDefault: 0, voice: [], sourceDefault: 0, autoDefault: 1 };

/** Which note inputs a shader declares. Parsed once per shader source. */
export function noteInputsForShader(code: string): ClipNoteInputs {
  const cached = inputCache.get(code);
  if (cached) return cached;
  let result = NO_NOTE_INPUTS;
  try {
    const inputs = parseISF(code).metadata.INPUTS ?? [];
    const declared = new Set(inputs.map((i) => i.NAME));
    const driven = NOTE_DRIVEN_INPUTS.filter((name) => declared.has(name));
    const voice = VOICE_DRIVEN_INPUTS.filter((name) => declared.has(name));
    const mode = inputs.find((i) => i.NAME === NOTE_MODE_INPUT);
    const source = inputs.find((i) => i.NAME === VOICE_SOURCE_INPUT);
    const auto = inputs.find((i) => i.NAME === VOICE_AUTO_INPUT);
    if (driven.length || voice.length) {
      result = {
        driven,
        modeDefault: Number(mode?.DEFAULT) || 0,
        voice,
        sourceDefault: Number(source?.DEFAULT) || 0,
        autoDefault: auto ? Number(auto.DEFAULT ?? 1) : 1,
      };
    }
  } catch {
    result = NO_NOTE_INPUTS;
  }
  if (inputCache.size > 200) inputCache.clear();
  inputCache.set(code, result);
  return result;
}

/**
 * The studio's values for each playing shader clip that reads them, by deck
 * row: what was last worked out stays until the row shows another clip, as
 * it did when they were written into the clip.
 */
const studioDeckValues = new Map<string, { deck: VJDeck; row: number; clipId: string; values: Record<string, number> }>();
const studioLive = new LiveFrameWriter('studio');

/**
 * Hand the studio's values to every playing shader clip that reads them:
 * note inputs while the note visuals move (`notes`), and each visual
 * voice's signals for the sound it follows, every frame. They are live
 * values (liveParams.ts) the frame sync puts on over the clip's own, never
 * written into the clip or the launcher.
 */
function writeNoteInputs(notes: boolean): void {
  const launcher = get(vjClipLauncher);
  const seen = new Set<string>();
  const byMode = new Map<number, Record<string, number>>();
  const bySource = new Map<string, Record<string, number>>();
  const decks: [VJDeck, typeof launcher.layerStates][] = [['A', launcher.layerStates], ['B', launcher.bankBLayerStates]];
  for (const [deck, states] of decks) {
    states?.forEach((state, layer) => {
      const clip = state?.activeClip;
      if (!clip || clip.type !== 'shader' || !clip.shaderCode) return;
      const info = noteInputsForShader(clip.shaderCode);
      if (!info.driven.length && !info.voice.length) return;
      const rowKey = `${deck}:${layer}`;
      seen.add(rowKey);
      const picked: Record<string, number> = {};
      if (notes && info.driven.length) {
        const mode = Math.round(Number(clip.shaderValues?.[NOTE_MODE_INPUT] ?? info.modeDefault) || 0);
        let values = byMode.get(mode);
        if (!values) {
          values = visuals.inputs(mode);
          byMode.set(mode, values);
        }
        for (const name of info.driven) picked[name] = values[name];
      }
      if (info.voice.length) {
        const source = voiceSourceAt(clip.shaderValues?.[VOICE_SOURCE_INPUT] ?? info.sourceDefault);
        const auto = Boolean(Number(clip.shaderValues?.[VOICE_AUTO_INPUT] ?? info.autoDefault));
        const key = `${source}:${auto}`;
        let values = bySource.get(key);
        if (!values) {
          values = voices.inputs(source, auto);
          bySource.set(key, values);
        }
        for (const name of info.voice) picked[name] = values[name];
      }
      let entry = studioDeckValues.get(rowKey);
      if (!entry || entry.clipId !== clip.id) studioDeckValues.set(rowKey, (entry = { deck, row: layer, clipId: clip.id, values: {} }));
      Object.assign(entry.values, picked);
    });
  }
  for (const [rowKey, entry] of studioDeckValues) {
    if (!seen.has(rowKey)) {
      studioDeckValues.delete(rowKey);
      continue;
    }
    for (const name in entry.values) studioLive.deck(entry.deck, entry.row, entry.clipId, `shader:${name}`, entry.values[name]);
  }
  studioLive.commit();
}

// ── Lifecycle ───────────────────────────────────────────────────────────

/**
 * Closing the studio stops it: a take being recorded is kept, then the beat,
 * replay and every sounding note stop. Minimizing the panel keeps playing.
 */
/** Everything the studio is doing stops, as Kill does: beat, drum machine, loops, builds, echoes, a count-in or take, held notes. */
/**
 * Where the music was when its last host went (an Audio Lab cell stopped):
 * what Stop keeps for Play, plus the song's section and bar. Launching a
 * host again picks it up there; Kill forgets it.
 */
let hostPause: { song: { index: number; bar: number } | null } | null = null;
const hostSongHooks: {
  capture?: () => { index: number; bar: number } | null;
  resume?: (at: { index: number; bar: number }) => void;
} = {};
/** The song player (songRuntime.ts) reports where it is and resumes there. */
export function registerHostSongHooks(hooks: typeof hostSongHooks): void {
  Object.assign(hostSongHooks, hooks);
}

function stopForGoneHost(): void {
  cancelLoopRecord();
  if (recorder.recording) stopRecording();
  stopTake();
  const playing = studioTransportPlaying();
  const song = hostSongHooks.capture?.() ?? null;
  // A pause, not a kill: stopAll keeps what was playing for Play.
  stopDropFx();
  cancelBuild();
  stopPreview();
  stopAll();
  audio.kill();
  bandVisuals.releaseAll();
  hostPause = playing || song ? { song } : null;
}

function resumeForHost(): void {
  const pause = hostPause;
  hostPause = null;
  if (!pause) return;
  // On the next bar line, as a launched cell's own setup comes in then.
  const beat = launchClockPosition().beat;
  const atBeat = Math.ceil(beat / 4 - 1e-6) * 4;
  playAll({ resumeOnly: true, atBeat });
  if (pause.song) hostSongHooks.resume?.(pause.song);
}

function stopEverything(): void {
  // Also cancels an input still waiting to open (its permission prompt up).
  stopLiveInput();
  releaseBand();
  stopAllLoopTracks(true);
  cancelQueuedScene();
  cancelLoopRecord();
  stopAllLoops();
  setScan(false);
  throwHeld = false;
  dropHeld = false;
  releaseChords();
  resetBassFollow();
  if (recorder.recording) stopRecording();
  if (sequencer) stopSequencer();
  stopTake();
  panic();
}

// ── Mixer, live input and outside notes ─────────────────────────────────

/** The mixer's channels for a set: its instruments, then each band input. */
export function mixerChannels(set: StudioSet, inputs = get(musicStudio).liveInputs.length, keys = get(musicStudio).instrument): ChannelId[] {
  // The keys can play an instrument from another set: it gets a strip here too.
  const own = AUDIO_SOURCES[set];
  // The chord pads play the drone on every tab: its strip is on every tab too.
  const extra = [keys, 'drone' as const].filter((id, k, all) => !own.includes(id) && all.indexOf(id) === k);
  return [...own, ...extra, ...INPUT_CHANNELS.slice(0, Math.max(1, inputs))];
}

/** Meter levels after each channel's strip, 0-1. An input's meter also reads its signal before its fader. */
export function channelLevels(ids: readonly ChannelId[]): Partial<Record<ChannelId, number>> {
  const levels = audio.peekNow() === null ? {} : audio.channelLevels(ids);
  INPUT_CHANNELS.forEach((id, i) => {
    if (bandInputs.isOn(i) && ids.includes(id)) levels[id] = Math.max(levels[id] ?? 0, bandInputs.level(i));
  });
  return levels;
}

/** Drum sounds decay from the hit; the rest hold until their note ends. */
const ONE_SHOT_SOURCES = new Set<VoiceSourceId>(['kick', 'snare', 'hats', 'perc']);

/**
 * A note from outside the studio (the live input, a Live track) for the
 * visual voices. It never plays a studio instrument; the sound comes from
 * the instrument itself or from Live. `delaySeconds` queues it ahead.
 */
/**
 * `pitched`: the note is a real pitch (a played note, a MIDI clip), not a
 * level hit standing in for one; only real pitches tell the band's key.
 */
export function pushOutsideNote(type: 'on' | 'off', note: number, velocity: number, role: VoiceSourceId, delaySeconds = 0, pitched = true): void {
  if (type === 'on' && pitched && listeningForKey && !ONE_SHOT_SOURCES.has(role)) hearNote(note, velocity);
  const time = audio.now() + Math.max(0, delaySeconds);
  const event: NoteEvent = {
    type,
    instrument: ONE_SHOT_SOURCES.has(role) ? 'drums' : 'synth',
    note: Math.max(0, Math.min(127, Math.round(note))),
    velocity: type === 'on' ? Math.max(0, Math.min(1, velocity)) : 0,
    source: 'midi',
    time,
  };
  voices.push(event, role === 'all' ? ['all'] : [role, 'all']);
  ensureFrameLoop();
}

/**
 * A note from a Live track, into the voices following that track (and its
 * drum, on a drum track) as well as any studio part the track stands in for.
 */
export function pushLiveNote(type: 'on' | 'off', note: number, velocity: number, sources: AnySourceId[], delaySeconds = 0, oneShot = false): void {
  if (!sources.length) return;
  const event: NoteEvent = {
    type,
    instrument: oneShot ? 'drums' : 'synth',
    note: Math.max(0, Math.min(127, Math.round(note))),
    velocity: type === 'on' ? Math.max(0, Math.min(1, velocity)) : 0,
    source: 'midi',
    time: audio.now() + Math.max(0, delaySeconds),
  };
  voices.push(event, sources);
  ensureFrameLoop();
}

/** A Live audio track's level, into the voices following it. */
export function setLiveLevel(source: LiveSourceId, level: number): void {
  voices.setLevel(source, level);
  if (level > 0.001) ensureFrameLoop();
}

/** Live sources still followed; the rest are forgotten. */
export function keepLiveSources(keep: ReadonlySet<string>): void {
  voices.dropLiveSources(keep);
}

let liveFeedOn = false;
/** The Live scene launched last while the studio plays with Live, or -1. */
let lastLiveScene = -1;
export function noteLiveScene(scene: number): void {
  lastLiveScene = scene;
  liveCurrentScene.set(scene);
}
/** The Live scene launched last while the studio plays with Live (-1 before any). */
export const liveCurrentScene = writable(-1);
/** The studio is playing with Live (open, in Live mode, connected). */
export function setLiveFeedActive(on: boolean): void {
  liveFeedOn = on;
  if (!on) {
    lastLiveScene = -1;
    liveCurrentScene.set(-1);
  }
}
function liveFeedActive(): boolean {
  return liveFeedOn;
}

// ── The band ────────────────────────────────────────────────────────────

export interface BandState {
  /** A moment of the band (or the studio) is held as a texture. */
  frozen: boolean;
  freezeError: string | null;
  /** Listening to the band for its key. */
  listening: boolean;
  /** The key heard so far. */
  heard: KeyGuess | null;
  /** A throw or a wash is held (from the screen or a controller). */
  throwing: boolean;
  washing: boolean;
}

export const bandState = writable<BandState>({ frozen: false, freezeError: null, listening: false, heard: null, throwing: false, washing: false });

/** The band's throws, washes and freezes, seen in the visual voices (bandFxVisuals.ts). */
const bandVisuals = new BandFxVisuals((type, note, velocity, role, delay) => pushOutsideNote(type, note, velocity, role, delay, false));
bandState.subscribe((b) => bandVisuals.freeze(b.frozen));

const keyFinder = new KeyFinder();
let listeningForKey = false;
let lastHeardPublish = 0;

function hearNote(note: number, velocity: number): void {
  keyFinder.add(note, velocity);
  const now = performance.now();
  // Four times a second is plenty for a readout.
  if (now - lastHeardPublish < 250) return;
  lastHeardPublish = now;
  bandState.update((b) => ({ ...b, heard: keyFinder.guess() }));
}

/** Throw the band into its echo while held. */
export function setBandThrow(on: boolean): void {
  ensureMusicRuntime();
  audio.setBandThrow(on);
  bandVisuals.throw(on);
  if (get(bandState).throwing !== on) bandState.update((b) => ({ ...b, throwing: on }));
}

/** Wash the band into its reverb while held. */
export function setBandWash(on: boolean): void {
  ensureMusicRuntime();
  audio.setBandWash(on);
  bandVisuals.wash(on);
  if (get(bandState).washing !== on) bandState.update((b) => ({ ...b, washing: on }));
}

/** Get ready to freeze (start keeping the last moment). */
export function prepareBand(): void {
  ensureMusicRuntime();
  audio.prepareFreeze();
}

/** Hold the last moment as a texture, or let it go. */
export async function toggleFreeze(): Promise<void> {
  ensureMusicRuntime();
  const on = !get(bandState).frozen;
  const ok = await audio.setBandFreeze(on);
  bandState.update((b) => ({
    ...b,
    frozen: on && ok,
    freezeError: on && !ok ? 'Nothing to freeze yet: play something (or turn on the input) and try again.' : null,
  }));
}

/** Start or stop listening to the band for its key. Starting again starts afresh. */
export function listenForKey(on: boolean): void {
  listeningForKey = on;
  if (on) keyFinder.reset();
  bandState.update((b) => ({ ...b, listening: on, heard: on ? null : b.heard }));
}

/** Put the studio in the key heard (major or natural minor). */
export function useHeardKey(): void {
  const heard = get(bandState).heard;
  if (!heard) return;
  musicStudio.setKey({ root: heard.root, scale: heard.mode === 'major' ? 'major' : 'minor' });
}

function releaseBand(): void {
  audio.setBandThrow(false);
  audio.setBandWash(false);
  bandVisuals.releaseAll();
  if (get(bandState).frozen) void audio.setBandFreeze(false);
  listeningForKey = false;
  bandState.update((b) => ({ ...b, frozen: false, listening: false, throwing: false, washing: false }));
}

// ── Music Studio plugin ─────────────────────────────────────────────────

/** This frame's signals per sound, shared by every voice following it. */
const studioDriven = new Map<string, Record<string, number>>();

/** The mixer channel a studio sound plays through, for its own spectrum (none: the master's). */
const SOURCE_CHANNEL: Partial<Record<string, ChannelId>> = {
  kick: 'drums', snare: 'drums', hats: 'drums', perc: 'drums',
  lead: 'synth', chords: 'keys', bowls: 'bowls', drone: 'drone', xy: 'xy', analog: 'analog', scan: 'scan',
  acid: 'acid', dubbass: 'dubbass', siren: 'siren', echo: 'shots', fx: 'shots',
};

/** A followed sound's audio for an instrument voice (voiceSourceAudio.ts): `audioSource` is the source id or Live source. */
/** The studio's master mix as an analysis frame (null before its audio starts). */
function studioMasterFor() {
  const node = audio.masterAnalyser();
  return node ? analysisFromAnalyser(node, null) : null;
}

function voiceAudioFor(key: string) {
  const live = isLiveVoiceSource(key) ? key : undefined;
  const source = (live ? 'all' : key) as VoiceSourceId;
  const d = drivenForStudio(source, false, live);
  const channel = live ? undefined : SOURCE_CHANNEL[key];
  const node = channel ? audio.channelAnalyser(channel) : null;
  return { analysis: node ? analysisFromAnalyser(node, getLastRawAnalysis()) : null, hit: d.vxHit ?? 0, env: d.vxEnv ?? 0 };
}

function drivenForStudio(source: VoiceSourceId, auto: boolean, live?: LiveSourceId): Record<string, number> {
  // With the studio closed nothing plays, so a voice on Auto would never
  // show (a studio on a mapping layer would stay black): it shows at rest.
  const follows = auto && wasOpen;
  // A voice given a Live track follows it while the studio plays with Live;
  // a looper track is the studio's own and is followed with or without Live.
  const followed: AnySourceId = live && (liveFeedActive() || loopTrackOfSource(live) >= 0) ? live : source;
  const key = `${followed}:${follows}`;
  let values = studioDriven.get(key);
  if (!values) {
    values = voices.inputs(followed, follows);
    studioDriven.set(key, values);
  }
  return values;
}

/**
 * A Music Studio clip or layer is showing: start the studio's clock (and its
 * MIDI and audio, as opening it would) so the voices move with the music,
 * whether or not the studio panel has been opened.
 */
export function wakeStudioVisuals(): void {
  ensureMusicRuntime();
  ensureFrameLoop();
}

// ── Band inputs ─────────────────────────────────────────────────────────

/** How each band input is doing: coming in, why not, and its level in coarse steps. */
export const bandInputStatus = writable<BandInputStatus[]>([]);

/** Listening was asked for; it ends by itself when every device has failed or gone. */
let bandListening = false;
let syncedInputs: unknown = null;
let syncedDevices: unknown = null;
/** What the open inputs were opened with: a fader or a send moving does not reopen anything. */
let syncedSpecs = '';
const inputRoles = new InputNoteRoles();
const bandInputs = new LiveInputs({ onEvents: heardFromInput, onStatus: publishInputStatus });

function inputSpecs(s: MusicStudioState): BandInputSpec[] {
  return s.liveInputs.map((input, i) => ({
    deviceId: s.inputDevices[i] ?? '',
    channel: input.channel,
    sensitivity: input.sensitivity,
    low: input.role === 'bass',
    // A drum's hits count, not its pitch.
    pitched: !ONE_SHOT_SOURCES.has(input.role),
  }));
}

/** Notes heard on a band input go to the visuals as its role; a kick ducks the studio, a bass moves the drone. */
function heardFromInput(index: number, events: TrackerEvent[]): void {
  const now = get(musicStudio).liveInputs[index]?.role ?? 'all';
  for (const e of events) {
    const role = inputRoles.route(index, e.type, e.note, now);
    pushOutsideNote(e.type, e.note, e.velocity, role);
    if (e.type !== 'on') continue;
    if (role === 'kick') duckUnderKick(e.velocity);
    else if (role === 'bass') hearBassNote(e.note, e.velocity);
  }
}

function publishInputStatus(statuses: BandInputStatus[]): void {
  bandInputStatus.set(statuses);
  // Every device failed or went away: listening ends (the errors stay to read).
  if (bandListening && !bandInputs.open && !bandInputs.pending && statuses.some((st) => st.error)) bandListening = false;
  const s = get(musicStudio);
  // On while listening, a device reopening (its device just changed) included.
  const on = bandListening && (bandInputs.open || bandInputs.pending);
  const { error } = overallInputStatus(statuses, s.liveInputs);
  if (on !== s.inputOn || error !== s.inputError) musicStudio.setInputStatus(on, error);
}

/** Start listening to every band input, each on the device and channel chosen in the studio. */
export async function startLiveInput(): Promise<void> {
  const s = get(musicStudio);
  bandListening = true;
  syncedInputs = s.liveInputs;
  syncedDevices = s.inputDevices;
  syncedSpecs = JSON.stringify(inputSpecs(s));
  audio.setInputs(s.liveInputs);
  try {
    await bandInputs.start(audioContextForInput(), inputSpecs(s), (i) => audio.inputChannel(i));
  } catch (err) {
    bandListening = false;
    musicStudio.setInputStatus(false, err instanceof Error ? err.message : 'The audio input could not be opened.');
  }
}

/**
 * Add a band input with its own strip. It starts on the last input's device,
 * on that device's next channel when it has one.
 */
export function addBandInput(): void {
  const s = get(musicStudio);
  const count = s.liveInputs.length;
  if (count >= MAX_LIVE_INPUTS) return;
  const last = s.liveInputs[count - 1];
  const sends = get(bandInputStatus)[count - 1]?.channels ?? null;
  const next = last.channel + 1;
  // The device first, so the new input never opens the default input on its way.
  musicStudio.setInputDevice(count, s.inputDevices[count - 1] ?? '');
  musicStudio.addLiveInput({ channel: last.channel >= 0 && (sends === null || next < sends) ? next : -1 });
}

export function stopLiveInput(): void {
  bandListening = false;
  bandInputs.stop();
  inputRoles.clear();
  const s = get(musicStudio);
  if (s.inputOn || s.inputError) musicStudio.setInputStatus(false);
}

/** Follow the studio's band inputs: their strips, and while listening their devices and channels. */
function syncBandInputs(s: MusicStudioState): void {
  audio.setInputs(s.liveInputs);
  if (!s.bandFx.followBass && (droneRoot !== null || bassTimer)) resetBassFollow();
  if (!bandListening || (s.liveInputs === syncedInputs && s.inputDevices === syncedDevices)) return;
  syncedInputs = s.liveInputs;
  syncedDevices = s.inputDevices;
  const specs = JSON.stringify(inputSpecs(s));
  if (specs === syncedSpecs) return;
  syncedSpecs = specs;
  try {
    void bandInputs.sync(audioContextForInput(), inputSpecs(s), (i) => audio.inputChannel(i));
  } catch { /* no audio: the next start says so */ }
}

// ── With the band: under its kick, on its bass ──────────────────────────

/**
 * Dip the drone, bowls, FX pads and synth under a kick, by the band
 * effects' duck depth and release. A band input playing the kick calls it;
 * so can a kick from MIDI.
 */
export function duckUnderKick(velocity = 1): void {
  audio.duckUnderKick(velocity);
}

const bassFollower = new BassFollower();
let bassTimer: ReturnType<typeof setTimeout> | null = null;
/** The band's bass note (a pitch class) the drone's chords are rooted on; null for the key's root. */
let droneRoot: number | null = null;

/**
 * A note from the band's bass: a band input playing the bass calls it; so
 * can a MIDI bass. With Follow bass on, the drone's chords move to it once
 * it has held for a moment (bassFollow.ts).
 */
export function hearBassNote(note: number, velocity = 1): void {
  if (!(velocity > 0) || !get(musicStudio).bandFx.followBass) return;
  bassFollower.hear(note, performance.now() / 1000);
  settleBass();
}

function settleBass(): void {
  if (bassTimer) clearTimeout(bassTimer);
  bassTimer = null;
  const now = performance.now() / 1000;
  const root = bassFollower.settle(now);
  if (root !== null) moveDroneRoot(root);
  const wait = bassFollower.wait(now);
  if (wait !== null) bassTimer = setTimeout(settleBass, Math.ceil(wait * 1000) + 1);
}

/** Root the drone's chords on `root`. New notes start before old ones end, so shared notes ring on and the rest cross-fade. */
function moveDroneRoot(root: number | null): void {
  droneRoot = root;
  const key = get(musicStudio).key;
  const shift = droneShift(key, root);
  for (const [degree, chord] of chords) {
    const notes = chordNotes(key, degree + shift, 48);
    if (notes.every((n, i) => n === chord.notes[i])) continue;
    for (const note of notes) playNote('drone', note, chord.velocity, 'screen');
    for (const note of chord.notes) releaseNote('drone', note, 'screen');
    chords.set(degree, { notes, velocity: chord.velocity });
  }
}

/** Stop following: the drone goes back to the key's root. */
function resetBassFollow(): void {
  if (bassTimer) clearTimeout(bassTimer);
  bassTimer = null;
  bassFollower.reset();
  if (droneRoot !== null) moveDroneRoot(null);
}

function audioContextForInput(): AudioContext {
  audio.now();
  const ctx = audio.context();
  if (!ctx) throw new Error('Audio is not available.');
  return ctx;
}

/** Link with peers, or Live playing while the studio follows it: an outside clock already keeps the beat. */
function externalClock(): boolean {
  const bridge = get(abletonBridge);
  return externalClockBusy({ linkFollowed: launchClockFollowsLink(), liveFollowed: get(musicStudio).liveControl && bridge.connected, livePlaying: bridge.playing });
}

let wasOpen = false;
let wasLiveControl = false;
let macroSubscribed = false;
let lastKey = '';
let lastSet: StudioSet | null = null;
let lastSession: Session | null = null;
let lastPattern: DrumPattern | null = null;

/** Start listening to the studio's settings. Safe to call repeatedly. */
export function ensureMusicRuntime(): void {
  if (started) return;
  started = true;
  setStudioDriver(drivenForStudio, () => voices.feel(), () => get(musicStudio).key);
  setVoiceSourceAudioFeed(voiceAudioFor, studioMasterFor);
  // The signal bus reads the control outputs as the cables do (control/signalBus.ts).
  setCvReader((jack) => controlValue(jack, cvParams));
  // The music pauses with its last host (a studio clip cleared or stopped on
  // the deck, or its mapping layer removed) and picks up when one is back.
  const hosted = hostWatch(stopForGoneHost, resumeForHost);
  // One studio cell plays at a time, each with its own setup.
  watchStudioCells();
  derived([vjClipLauncher, project], ([vj, p]) => studioHosted(vj, p.layers)).subscribe(hosted);
  // The live looper's six tracks (loopStation.ts), and their MIDI controls.
  registerLoopControls();
  attachLoopStation({
    send,
    cut: sendCut,
    shiftPlayed: (delta) => played.shift(delta),
    now: () => audio.now(),
    click: (time, accent) => audio.click(time, accent),
    played: () => played.all(),
    clockBusy: () => !!sequencer || !!replay || loopSlots.size > 0 || externalClock(),
    clockExternal: externalClock,
    lead: () => linkLeadSeconds(audio.context()),
    wake: () => {
      ensureScheduler();
      ensureFrameLoop();
    },
    // Audio tracks once the studio's audio is running.
    audioTracks: () => (audio.peekNow() === null ? null : audioLoopTracksFor(audio)),
    moveXy: scheduleLoopXy,
    letGoXy: letGoLoopXy,
    hit: (source, index, velocity, time, dur, track) => (source === 'dub' ? loopDubShot(index, velocity, time, dur, track) : loopPadHit(index, velocity, time, track)),
  });
  // Risers land on the next bar line of the launch clock.
  audio.setBarClock(() => {
    const { beat, beatMs } = launchClockPosition();
    const nextBar = (Math.floor(beat / 4 + 1e-6) + 1) * 4;
    return { toNextBar: ((nextBar - beat) * beatMs) / 1000, barSeconds: (4 * beatMs) / 1000 };
  });
  musicStudio.subscribe((s) => {
    cvParams = s.params;
    if (wasOpen && !s.isOpen) {
      wasOpen = false;
      stopEverything();
    }
    wasOpen = s.isOpen;
    audio.setSynthPatch(s.synthPatch);
    audio.setKeysPatch(s.keysPatch);
    audio.setKitLive(s.kitLive);
    audio.setTones({ synth: s.synthTone, keys: s.keysTone, kit: s.drumKit });
    audio.setDronePatch(s.dronePatch);
    audio.setPadSounds(s.fxPads[s.set]);
    syncPadLoops();
    for (const instrument of ['synth', 'keys'] as const) {
      if (latchedArps.has(instrument) && !toneById(instrumentTone(instrument) ?? '')?.patch.arp?.latch) latchedArps.delete(instrument);
    }
    audio.setDubShots(s.dubShots);
    audio.setInserts(s.inserts);
    // A playing clip's effects follow edits to them.
    for (const [track, id] of clipDressing) {
      const found = findClip(s.session, id);
      if (found) audio.setClipInserts(clipChannel(track, found.clip), s.inserts[clipFxKey(id)] ?? null);
    }
    // While the studio is open, recordings carry its mix.
    setStudioRecordingSource(s.isOpen ? () => audio.recordingNode() : null);
    audio.setReturns(s.returns);
    audio.setBowlSounds(bowlSlotNotes(bowlNotes(s.key), s.bowlSlots), s.bowlSlots.map((slot) => slot.sound));
    audio.setKeyRoot(48 + s.key.root);
    audio.setBandFx(s.bandFx);
    const keySig = `${s.key.root}:${s.key.scale}`;
    const keyChanged = keySig !== lastKey;
    if (keyChanged) {
      lastKey = keySig;
      if (chords.size) revoiceChords();
    }
    const sessionChanged = s.session !== lastSession;
    const patternChanged = s.pattern !== lastPattern;
    lastSession = s.session;
    lastPattern = s.pattern;
    if (keyChanged || sessionChanged || patternChanged) syncPlayingClips(s, sessionChanged, patternChanged);
    if (s.set !== lastSet) {
      const first = lastSet === null;
      const previousSet = lastSet;
      lastSet = s.set;
      if (!first && previousSet) changeSetSounds(previousSet, s.set);
    }
    const volumes = morphedVolumes(s);
    for (const id of INSTRUMENTS) audio.setVolume(id, volumes[id]);
    audio.setParams(soundParams(s));
    // The beat sounds the same in every set: patched into the drum machine's effects there, it goes through them everywhere.
    audio.setRouting(s.set, instrumentsThroughFx(s.cables[s.set]), beatThroughMachineFx(s.cables));
    syncAnalogRoutes(s);
    syncMacroFx(true);
    audio.setMasterVolume(s.masterVolume);
    applyCableMods(s);
    syncBandInputs(s);
    // With Live playing the backing, the studio's own loops and sequences
    // stop; its instruments stay live, to play on top.
    if (s.liveControl && !wasLiveControl) stopAll();
    wasLiveControl = s.liveControl;
    visuals.setSettings(s.visuals);
    syncKeyboard(s);
    if (!macroSubscribed) {
      macroSubscribed = true;
      // A turned macro moves its sound at once, not on the next quarter second.
      macros.subscribe(() => syncMacroFx(true));
    }
    if (s.isOpen && !midi) {
      // MIDI keeps playing once the studio has been opened, panel shown or not.
      midi = new MusicMidiInput(onMidi);
      void midi.start();
      void startMidiNoteOut(() => requestMidiAccess({ sysex: false }));
    }
    midi?.select(s.midiInput);
    if (s.isOpen) ensureFrameLoop();
    // A project load stops the transport in the store; follow it here.
    if (!s.sequencerPlaying && sequencer) stopSequencer();
    if (!s.playingTakeId && replay) stopTake();
    const loopsInStore = Object.keys(s.playingLoops).length + Object.keys(s.queuedLoops).length;
    if (!loopsInStore && loopSlots.size) stopAllLoops();
    if (!s.recording && recorder.recording) recorder.cancel();
  });
}
