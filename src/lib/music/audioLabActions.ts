/**
 * Audio Lab, Ableton Live and Link Audio as plain, typed actions: one place
 * for anything that drives them from outside the panels (agent tools,
 * scripts, tests). Every function validates what it is given, goes through
 * the same stores and runtimes the panels use (so undo, saving and the
 * visuals behave the same), and returns what happened rather than throwing.
 *
 * Grouped as the tools would be: state, song and pattern authoring, kits,
 * cables, the Loop Station, Link Audio, and Live over the bridge. The Show
 * Pad's own actions are in showpad/showPadStore.ts.
 */
import { get } from 'svelte/store';
import { musicStudio } from './musicStudioStore';
import { normalizeClip, type SessionClip, type TrackId } from './session';
import { normalizeSections, type SongSection } from './songs';
import { kitById, kitLiveOf, type KitLiveSettings } from './tone/kits';
import { LIVE_MODES, type LiveMode } from './liveControl';
import type { Cable } from './studioSets';
import type { CableShape } from './controlSignals';
import { linkAudio } from '../sync/linkAudio';
import { channelLabel } from '../sync/linkAudioCore';
import { abletonLink } from '../sync/abletonLink';
import { abletonBridge } from '../ableton/abletonBridge';
import { LOOPER_COMMANDS, looperState, type LooperCommand } from '../ableton/abletonLooper';

export type ActionResult<T = undefined> = { ok: true; value?: T } | { ok: false; error: string };
const ok = <T>(value?: T): ActionResult<T> => ({ ok: true, value });
const fail = (error: string): ActionResult<never> => ({ ok: false, error });

// ── State ─────────────────────────────────────────────────────────────

export interface AudioLabSummary {
  set: string;
  key: { root: number; scale: string };
  liveMode: LiveMode;
  drumKit: string | null;
  kitLive: Record<string, KitLiveSettings>;
  currentSongId: string | null;
  songs: { id: string; name: string; bpm: number | null; sections: SongSection[] }[];
  /** Clip names on the session grid, by track and row. */
  session: Record<string, (string | null)[]>;
  cables: Cable[];
  linkAudio: { enabled: boolean; channels: { id: string; label: string }[] };
  live: { connected: boolean; playing: boolean; tempo: number; scenes: string[]; tracks: string[]; loopers: { path: string; track: string; state: string | null }[] };
}

/** What Audio Lab, Link Audio and Live look like now. */
export function getAudioLabState(): AudioLabSummary {
  const s = get(musicStudio);
  const la = get(linkAudio);
  const b = get(abletonBridge);
  const session: Record<string, (string | null)[]> = {};
  for (const [track, clips] of Object.entries(s.session)) session[track] = (clips as (SessionClip | null)[]).map((c) => c?.name ?? null);
  return {
    set: s.set,
    key: { root: s.key.root, scale: s.key.scale },
    liveMode: s.liveMode,
    drumKit: s.drumKit,
    kitLive: s.kitLive,
    currentSongId: s.currentSongId ?? null,
    songs: s.songs.map((song) => ({ id: song.id, name: song.name, bpm: song.bpm, sections: song.grid?.sections ?? [] })),
    session,
    cables: s.cables[s.set] ?? [],
    linkAudio: { enabled: la.enabled, channels: la.channels.map((c) => ({ id: c.id, label: channelLabel(c) })) },
    live: {
      connected: b.connected,
      playing: b.playing,
      tempo: b.tempo,
      scenes: b.scenes.map((sc) => sc.name),
      tracks: b.tracks.map((t) => t.name),
      loopers: b.loopers.map((l) => ({ path: l.path, track: l.trackName, state: looperState(l) })),
    },
  };
}

// ── Songs, sections and clips ─────────────────────────────────────────

/** Set a song's arrangement: its sections in order (name, grid row, bars). */
export function setSongSections(songId: string, sections: unknown): ActionResult<SongSection[]> {
  const song = get(musicStudio).songs.find((x) => x.id === songId);
  if (!song?.grid) return fail('No such song, or it has no grid of its own');
  const clean = normalizeSections(sections);
  if (!clean.length) return fail('No valid sections (each needs a row and bars)');
  musicStudio.updateSong(songId, { grid: { ...song.grid, sections: clean } });
  return ok(clean);
}

/** Put a clip on the session grid (a beat clip may carry its own kit); null clears the cell. */
export function setSessionClip(track: TrackId, row: number, raw: unknown | null): ActionResult<string | null> {
  const s = get(musicStudio);
  if (!Object.hasOwn(s.session, track)) return fail(`No track "${track}"`);
  if (!Number.isInteger(row) || row < 0 || row >= 64) return fail('Row out of range');
  if (raw === null) {
    musicStudio.setSessionClip(track, row, null);
    return ok(null);
  }
  const clip = normalizeClip(raw);
  if (!clip) return fail('Not a valid clip (a notes clip needs notes and beats; a beat clip a pattern)');
  if (clip.kind === 'beat' && track !== 'beats') return fail('Beat clips go on the beats track');
  musicStudio.setSessionClip(track, row, clip);
  return ok(clip.id);
}

// ── Kits ──────────────────────────────────────────────────────────────

/** The set's drum kit (null: the built-in drums), and optionally a live kit's room, crush and dub echo (0-1). */
export function setDrumKit(kitId: string | null, live?: Partial<KitLiveSettings> | null): ActionResult<KitLiveSettings | null> {
  if (kitId !== null && !kitById(kitId)) return fail(`No kit "${kitId}"`);
  const kit = kitById(kitId);
  // Checked before anything changes: a refused call leaves the set's kit alone.
  if (live !== undefined && live !== null && kit && !kit.live) return fail('Room, crush and dub echo are for live kits (kit.splice, kit.veranda, kit.baffle)');
  musicStudio.setDrumKit(kitId);
  if (live !== undefined && kit?.live) musicStudio.setKitLive(kit.id, live);
  return ok(kit?.live ? kitLiveOf(kit, get(musicStudio).kitLive) : null);
}

// ── Cables ────────────────────────────────────────────────────────────

/** Patch a control output to an input in the current set (jack ids as the patch bay shows them, e.g. `cv:inst.drums.level`). */
export function connectCable(from: string, to: string, shape: Partial<CableShape> = {}): ActionResult<string> {
  if (!/^[\w.:-]{1,120}$/.test(from) || !/^[\w.:-]{1,120}$/.test(to)) return fail('Bad jack id');
  const s = get(musicStudio);
  const id = `cable-${crypto.randomUUID().slice(0, 13)}`;
  // The shape first: it can never replace the cable's id or its ends.
  musicStudio.setCables(s.set, [...(s.cables[s.set] ?? []), { ...shape, id, from, to } as Cable]);
  return get(musicStudio).cables[s.set]?.some((c) => c.id === id) ? ok(id) : fail('That connection is not allowed');
}

export function disconnectCable(id: string): ActionResult {
  musicStudio.disconnectCable(id);
  return ok();
}

// ── Loop Station ──────────────────────────────────────────────────────

export const LOOP_STATION_ACTIONS = ['press', 'stop', 'clear', 'start-all', 'stop-all'] as const;
export type LoopStationAction = (typeof LOOP_STATION_ACTIONS)[number];

/** Press a Loop Station track (record, then play, then overdub), stop or clear it, or start/stop them all. Tracks from 0. */
export async function loopStation(action: LoopStationAction, track = 0): Promise<ActionResult> {
  // Checked first: an unknown action must never fall through to clearing a live loop.
  if (!LOOP_STATION_ACTIONS.includes(action)) return fail(`Unknown action; one of ${LOOP_STATION_ACTIONS.join(', ')}`);
  if (action !== 'start-all' && action !== 'stop-all' && (!Number.isInteger(track) || track < 0 || track > 5)) return fail('Track 0-5');
  const station = await import('./loopStation');
  if (action === 'start-all') station.startAllLoopTracks();
  else if (action === 'stop-all') station.stopAllLoopTracks();
  else if (action === 'press') station.pressLoopTrack(track);
  else if (action === 'stop') station.stopLoopTrack(track);
  else if (action === 'clear') station.clearLoopTrack(track);
  return ok();
}

// ── Link Audio ────────────────────────────────────────────────────────

/** Turn Link Audio on or off (Ableton Link is enabled first when needed). */
export async function setLinkAudio(on: boolean): Promise<ActionResult> {
  if (!on) {
    await linkAudio.disable();
    return ok();
  }
  if (!get(abletonLink).enabled) await abletonLink.enable();
  return (await linkAudio.enable()) ? ok() : fail(get(linkAudio).error ?? 'Link Audio unavailable');
}

/** Publish Audio Lab's master into the session (and name its channel). */
export async function publishAudioLab(on: boolean, name?: string): Promise<ActionResult> {
  const { linkAudioPublish } = await import('./linkAudioPublishApp');
  if (name !== undefined) linkAudioPublish.setName(name);
  await linkAudioPublish.setOn(on);
  const st = get(linkAudioPublish);
  return on && st.status === 'error' ? fail(st.error ?? 'Could not publish to Link Audio') : ok();
}

/** Where a Link Audio channel is heard: the visuals' audio input, or an Audio Lab band input (from 0). */
export async function routeLinkAudioChannel(channelId: string, to: { visuals: true } | { bandInput: number }): Promise<ActionResult> {
  if (!get(linkAudio).channels.some((c) => c.id === channelId)) return fail('No such channel in the session');
  if ('visuals' in to) {
    const { audioStore } = await import('../stores/audio');
    await audioStore.startLinkAudio(channelId);
    const err = get(audioStore).error;
    return err ? fail(err) : ok();
  }
  const { linkAudioDeviceId } = await import('./liveInput');
  const { startLiveInput } = await import('./musicRuntime');
  if (!Number.isInteger(to.bandInput) || to.bandInput < 0 || to.bandInput >= get(musicStudio).liveInputs.length) return fail('No such band input');
  musicStudio.setInputDevice(to.bandInput, linkAudioDeviceId(channelId));
  // Already heard where it plays; monitored here it doubles, or howls when it is our own master.
  musicStudio.setLiveInput(to.bandInput, { monitor: false });
  if (!get(musicStudio).inputOn) await startLiveInput();
  return ok();
}

// ── Ableton Live (over the bridge) ────────────────────────────────────

export function setLiveMode(mode: LiveMode): ActionResult {
  if (!LIVE_MODES.some((m) => m.id === mode)) return fail('standalone, hybrid or follow');
  musicStudio.setLiveMode(mode);
  if (mode !== 'standalone' && !get(abletonBridge).enabled) void abletonBridge.enable();
  // Hybrid and Follow Live run on one Ableton Link clock with Live.
  if (mode !== 'standalone' && !get(abletonLink).enabled) void abletonLink.enable();
  return ok();
}

export type LiveCommand =
  | { do: 'play' }
  | { do: 'stop' }
  | { do: 'scene'; index: number }
  | { do: 'clip'; track: number; slot: number }
  | { do: 'stop-track'; track: number }
  | { do: 'looper'; path: string; command: LooperCommand };

/** Drive Live: transport, scenes, clips, a track's stop, a Looper's buttons. Needs the bridge connected. */
export function controlLive(cmd: LiveCommand): ActionResult {
  const b = get(abletonBridge);
  if (!b.connected) return fail('Live is not connected (install the Ghost Arcade script and pick it as a Control Surface)');
  switch (cmd.do) {
    case 'play': abletonBridge.play(); break;
    case 'stop': abletonBridge.stop(); break;
    case 'scene':
      if (!Number.isInteger(cmd.index) || cmd.index < 0 || cmd.index >= b.scenes.length) return fail('No such scene');
      abletonBridge.launchScene(cmd.index);
      break;
    case 'clip':
      if (!Number.isInteger(cmd.track) || cmd.track < 0 || cmd.track >= b.tracks.length) return fail('No such track');
      if (!Number.isInteger(cmd.slot) || cmd.slot < 0 || cmd.slot >= (b.tracks[cmd.track].slots?.length ?? b.scenes.length)) return fail('No such clip slot');
      abletonBridge.launchClip(cmd.track, cmd.slot);
      break;
    case 'stop-track':
      if (!Number.isInteger(cmd.track) || cmd.track < 0 || cmd.track >= b.tracks.length) return fail('No such track');
      abletonBridge.stopTrack(cmd.track);
      break;
    case 'looper':
      if (!LOOPER_COMMANDS.includes(cmd.command)) return fail('Unknown Looper command');
      if (!b.loopers.some((l) => l.path === cmd.path)) return fail('No such Looper');
      void abletonBridge.looperCommand(cmd.path, cmd.command);
      break;
  }
  return ok();
}

/** Create or move Live's arrangement locators by name (never deletes one). */
export async function setLiveLocators(items: { name: string; beat: number }[]): Promise<ActionResult> {
  const clean = (Array.isArray(items) ? items : []).filter((i) => typeof i?.name === 'string' && Number.isFinite(i?.beat) && i.beat >= 0).slice(0, 256);
  if (!clean.length) return fail('No valid locators');
  const r = await abletonBridge.setLocators(clean);
  if (!r) return fail('Live is not connected');
  if ('needsUpdate' in r) return fail('Update the Ghost Arcade script in Live');
  return r.errors.length ? fail(r.errors.join('; ')) : ok();
}
