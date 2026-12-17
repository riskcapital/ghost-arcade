/**
 * The music studio as a plugin.
 *
 * The studio's visuals live in one place: a Music Studio clip in a VJ cell,
 * or a mapping media layer whose content is the Music Studio. Each instance
 * carries its own stack of visual voices (a VX shader, the sound it follows,
 * its look and its level), saved with the clip or the layer. Nothing else
 * on the deck changes when a scene loads.
 *
 * At render time an instance becomes its voices plus one mix: every voice is
 * a hidden shader layer (rendered, never composited by itself), and the
 * instance's own layer shows them blended together in list order, each with
 * its own blend mode and opacity, through the same
 * native mix pass the VJ deck uses. The layer keeps everything else it has:
 * its place on the deck or the map, opacity, blend, warp, masks and effects.
 */

import { writable } from 'svelte/store';
import { VOICE_CLEAR_INPUT, withClearOption } from './voiceClear';
import { DEFAULT_TEXT_EVERY, normalizePhrases, normalizeTextEvery, shaderTextValues } from './shaderText';
import { DEFAULT_MIX, MixFollower, mixAt, mixSlots, normalizeMix, type MixFeel, type StudioMix } from './studioMix';
import { finishEffectsFor, normalizeFinish, trailsOpacity, type StudioFinish } from './studioFinish';
import { AUTO_PALETTE, CLASSIC_COLORS, CLASSIC_PALETTE, KEY_PALETTE, KeyHueGlide, isPaletteId, keyHue, resolvePalette, voiceColors, type PaletteSlots } from './studioPalettes';
import { BLEND_MODE_ORDER, createLayer, type BlendMode, type Layer } from '../types';
import { isLiveSource, VOICE_AUTO_INPUT, VOICE_SOURCE_INPUT, VOICE_SOURCES, voiceSourceIndex, type LiveSourceId, type VoiceSourceId } from './visualVoices';
import type { MusicKey, StudioSet } from './studioSets';
import type { MediaSource } from '../types';
import type { ClipStack, StackItem } from './clipStack';
import { auditionSolo, currentStacks } from './stackRuntime';
import { currentVoiceFile } from './retiredVoices';
import { normalizeStackOff, normalizeStackPlace, visualOrder } from './visualOrder';
import { readableClipUri, staticClipSource } from '../show/tracks/showClipSources';
import { applyDrift, driftEasing, driftRanges, driftSeconds, normalizeDrift, type DriftRange, type VisualDrift } from './visualDrift';
import { hasLiveValues, liveValuesForLayer } from '../audio/liveParams';
import { engineVoiceCode, engineVoiceLayer, isEngineVoiceFile, normalizeEngineScan, type EngineScan } from './engineVoices';
import { SPECTER_SUSPEND_OPACITY, boundDriven, isSpecterVoiceFile, normalizeSpecterBindings, specterVoiceCode, specterVoiceLayer, type SpecterBindings } from './specterVoices';
import { nativeGraphParamDefs } from '../renderer/manifestParams';

export const STUDIO_PLUGIN_ID = 'musicstudio';
export const STUDIO_EFFECT_TYPE = 'music-studio';
/**
 * Visuals one instance holds: no practical limit (each is a shader rendered
 * every frame, so the GPU sets the real one). The bound only stops a damaged
 * project file from making thousands.
 */
export const MAX_STUDIO_VOICES = 256;
/** Visuals a MIDI controller can learn controls for (level, mute, look...), by position. */
export const MIDI_VOICE_SLOTS = 16;

export interface StudioVoice {
  /** A VX shader in public/ISF, e.g. "VX-Barcode.fs". */
  file: string;
  /** The sound it follows. */
  source: VoiceSourceId;
  /** The Live track (or drum) it follows while the studio plays with Ableton; `source` the rest of the time. */
  live?: LiveSourceId;
  /** Shows only while its sound plays. */
  auto: boolean;
  /** How much of it shows, 0-1: its opacity in the mix. */
  level: number;
  /** How it blends over the voices below it in the list (the top of the list draws on top). Screen when missing. */
  blend?: BlendMode;
  /** The session clip that brought it in; it goes when that clip stops. */
  clip?: string;
  /** Look inputs, by name. */
  params: Record<string, number>;
  /** Phrases for a visual that draws lettering, cycled through; none shows its own. */
  text?: string[];
  /** Bars between phrases, or 0 to change on each hit. */
  textEvery?: number;
  /** Transparent background: only its subject draws, stacked over the voices below like a drawing. */
  clear?: boolean;
  /** A cloud engine voice's own .ply scan; none draws the default scan. */
  scan?: EngineScan;
  /** Its settings slowly wander on their own (visualDrift.ts); none in projects from before. */
  drift?: VisualDrift;
  /** Its own settings are open in the visuals rack (kept with the voice, so it survives reorder and reopening). */
  paramsOpen?: boolean;
  /** A Specter voice's second sounds: its swell and its hits from other parts (specterVoices.ts). */
  bind?: SpecterBindings;
}

/** The plugin's fields on an effect source. */
export interface StudioPluginSource {
  effectType: typeof STUDIO_EFFECT_TYPE;
  musicSet?: StudioSet;
  musicSceneId?: string | null;
  musicVoices?: StudioVoice[];
  /** Auto-mix: the visuals taking turns on the bar (studioMix.ts). */
  musicMix?: StudioMix;
  /** A deck cell's own studio setup (studioCells.ts), kept as it is; null when it has none. */
  musicSetup?: unknown;
  /** The finish over the whole picture: glow, trails, grade, grain (studioFinish.ts). */
  musicFinish?: StudioFinish;
  /** The palette the voices take their colours from (studioPalettes.ts). */
  musicPalette?: string;
  /** Where each track's clip visuals sit among the voices (visualOrder.ts). */
  musicStackPlace?: Record<string, number>;
  /** Tracks whose clip visuals are switched off in the Visuals panel; the next clip on the track stays off too. */
  musicStackOff?: string[];
}

/** Each set's original two colours, one ink and one accent (the Classic palette). */
export const STUDIO_PALETTES = CLASSIC_COLORS;

const SETS: readonly StudioSet[] = ['bath', 'berlin', 'dub', 'analog', 'machine'];

function clamp01(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : fallback;
}

export function isStudioSource(source: unknown): source is StudioPluginSource {
  return !!source && typeof source === 'object' && (source as { effectType?: unknown }).effectType === STUDIO_EFFECT_TYPE;
}

export function normalizeStudioVoice(raw: unknown): StudioVoice | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<Record<keyof StudioVoice, unknown>>;
  const file = typeof r.file === 'string' ? currentVoiceFile(r.file) : '';
  // Only shipped VX shaders (the name goes into a fetch path) or the core's instruments.
  if (!/^VX-[A-Za-z0-9_-]+\.fs$/.test(file) && !isEngineVoiceFile(file) && !isSpecterVoiceFile(file)) return null;
  const drift = normalizeDrift(r.drift);
  const params: Record<string, number> = {};
  if (r.params && typeof r.params === 'object') {
    for (const [name, value] of Object.entries(r.params as Record<string, unknown>)) {
      const n = Number(value);
      if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && Number.isFinite(n)) params[name] = n;
    }
  }
  return {
    file,
    source: VOICE_SOURCES.some((s) => s.id === r.source) ? (r.source as VoiceSourceId) : 'all',
    ...(isLiveSource(r.live) && r.live.length <= 260 ? { live: r.live } : {}),
    auto: r.auto === undefined ? true : r.auto === true,
    level: clamp01(r.level, 1),
    blend: studioVoiceBlend(r.blend),
    ...(typeof r.clip === 'string' && r.clip ? { clip: r.clip } : {}),
    params,
    ...(normalizePhrases(r.text).length ? { text: normalizePhrases(r.text) } : {}),
    ...(r.textEvery !== undefined ? { textEvery: normalizeTextEvery(r.textEvery) } : {}),
    ...(r.clear === true ? { clear: true } : {}),
    ...(normalizeEngineScan(r.scan) ? { scan: normalizeEngineScan(r.scan) } : {}),
    ...(drift ? { drift } : {}),
    ...(r.paramsOpen === true ? { paramsOpen: true } : {}),
    ...(isSpecterVoiceFile(file) && normalizeSpecterBindings(r.bind) ? { bind: normalizeSpecterBindings(r.bind) } : {}),
  };
}

/** A saved blend mode, or screen (how voices always mixed before they had a choice). */
export function studioVoiceBlend(raw: unknown, fallback: BlendMode = 'screen'): BlendMode {
  return BLEND_MODE_ORDER.includes(raw as BlendMode) ? (raw as BlendMode) : fallback;
}

/** The plugin's fields, filled in and checked (loading a project, pasting a clip). */
export function normalizeStudioSource(raw: unknown): Required<StudioPluginSource> {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<StudioPluginSource>;
  const voices: StudioVoice[] = [];
  for (const v of Array.isArray(r.musicVoices) ? r.musicVoices : []) {
    const voice = normalizeStudioVoice(v);
    if (voice && voices.length < MAX_STUDIO_VOICES) voices.push(voice);
  }
  return {
    effectType: STUDIO_EFFECT_TYPE,
    musicSet: SETS.includes(r.musicSet as StudioSet) ? (r.musicSet as StudioSet) : 'berlin',
    musicSceneId: typeof r.musicSceneId === 'string' ? r.musicSceneId : null,
    musicVoices: voices,
    musicMix: normalizeMix(r.musicMix),
    musicSetup: r.musicSetup && typeof r.musicSetup === 'object' ? r.musicSetup : null,
    musicFinish: normalizeFinish(r.musicFinish),
    // Saved before palettes: the set's original two colours.
    musicPalette: isPaletteId(r.musicPalette) ? r.musicPalette : CLASSIC_PALETTE,
    musicStackPlace: normalizeStackPlace(r.musicStackPlace),
    musicStackOff: normalizeStackOff(r.musicStackOff),
  };
}

/** A scene's voices as plugin voices. */
export function studioVoicesFromScene(voices: readonly { file: string; source: VoiceSourceId; params?: Record<string, number>; level?: number; blend?: BlendMode; auto?: boolean }[]): StudioVoice[] {
  return voices.slice(0, MAX_STUDIO_VOICES).map((v) => ({
    file: v.file,
    source: v.source,
    auto: v.auto ?? true,
    level: clamp01(v.level, 1),
    blend: studioVoiceBlend(v.blend),
    params: { ...(v.params ?? {}) },
  }));
}

/** What a new instance starts with: Berlin's Data scene. The studio loads its own set's scene when it takes over the instance. */
export function defaultStudioSource(): Required<StudioPluginSource> {
  return {
    effectType: STUDIO_EFFECT_TYPE,
    musicSet: 'berlin',
    musicSceneId: 'berlin-bits',
    musicVoices: studioVoicesFromScene([
      { file: 'VX-DataStream.fs', source: 'hats', level: 0.8 },
      { file: 'VX-Barcode.fs', source: 'kick', level: 0.6 },
      { file: 'VX-BitCounter.fs', source: 'bass' },
      { file: 'VX-DataPlot.fs', source: 'lead', level: 0.8 },
    ]),
    musicMix: { ...DEFAULT_MIX },
    musicSetup: null,
    musicFinish: normalizeFinish(null),
    musicPalette: AUTO_PALETTE,
    musicStackPlace: {},
    musicStackOff: [],
  };
}

// ── Rendering ───────────────────────────────────────────────────────────

/** What the expansion needs from outside: shader code and this frame's driven inputs. */
export interface StudioRenderInputs {
  /** The voice shader's code, or undefined while it loads. */
  code(file: string): string | undefined;
  /** The driven `vx` inputs for a voice following `source` (or its Live track, while the studio plays with Live). */
  driven(source: VoiceSourceId, auto: boolean, live?: LiveSourceId): Record<string, number>;
  /** How busy and loud the music is, for auto-mix that follows it. */
  feel?(): MixFeel;
  /** The song key, for the Key colour palette. */
  key?(): MusicKey;
  /** The drift clock, seconds (visualDrift.ts driftSeconds); tests set their own. */
  seconds?(): number;
}

export function studioVoiceLayerId(host: Layer, index: number): string {
  return `music-voice:${host.id}:${index}`;
}

/**
 * The shader values one voice renders with: its look, its colours (from the
 * palette, by the role of what it follows), what it follows, and this frame's
 * signals. Without a palette, the set's original two colours.
 */
export function studioVoiceValues(voice: StudioVoice, set: StudioSet, driven: Record<string, number>, palette?: { id: string; slots: PaletteSlots }): Record<string, unknown> {
  const pal = palette ?? { id: CLASSIC_PALETTE, slots: resolvePalette(CLASSIC_PALETTE, set, DEFAULT_KEY) };
  const colors = voiceColors(pal.id, pal.slots, voice.source);
  return {
    ...voice.params,
    ink: [...colors.ink, 1],
    accent: [...colors.accent, 1],
    palGround: [...pal.slots.ground, 1],
    palBody: [...pal.slots.body, 1],
    palAccent: [...pal.slots.accent, 1],
    palLight: [...pal.slots.light, 1],
    palShadow: [...pal.slots.shadow, 1],
    [VOICE_SOURCE_INPUT]: voiceSourceIndex(voice.source),
    [VOICE_AUTO_INPUT]: voice.auto,
    [VOICE_CLEAR_INPUT]: voice.clear === true,
    ...driven,
    ...shaderTextValues(voice.text ?? [], voice.textEvery ?? DEFAULT_TEXT_EVERY, driven.vxBars ?? 0, driven.vxCount ?? 0),
  };
}

/**
 * Every Music Studio layer becomes its voices plus a mix of them. Other
 * layers pass through untouched. `onHosts` hears how many instances this
 * scene holds, so the studio keeps its clock running while any is showing.
 */
export function expandStudioLayers(layers: Layer[], inputs: StudioRenderInputs, onHosts?: (count: number) => void): Layer[] {
  renderedMixes.clear();
  let hosts = 0;
  const out: Layer[] = [];
  for (const layer of layers) {
    const effectSource = layer.source?.effectSource;
    if (!isStudioSource(effectSource)) {
      out.push(layer);
      continue;
    }
    hosts++;
    const studio = normalizeStudioSource(effectSource);
    const key = inputs.key?.() ?? DEFAULT_KEY;
    const palette = { id: studio.musicPalette, slots: resolvePalette(studio.musicPalette, studio.musicSet, key, studio.musicPalette === KEY_PALETTE ? keyGlide.step(keyHue(key), Date.now()) : undefined) };
    type MixRow = { layerId: string; frameId?: string; opacity: number; blendMode: string };
    const rows: MixRow[] = [];
    const voiceRows = new Map<number, MixRow>();
    const driven = studio.musicVoices.map((voice) => inputs.driven(voice.source, voice.auto, voice.live));
    // Auto-mix works from the bar clock every voice shares. With no voices of
    // its own (a song whose pictures are all on its clips), it reads the clock
    // from the music as a whole, or the turns would never come round.
    const clock = driven.find((d) => Number.isFinite(d.vxBars)) ?? [inputs.driven('all', false)].find((d) => Number.isFinite(d.vxBars));
    const barPos = clock ? (clock.vxBars ?? 0) + (clock.vxBar ?? 0) : 0;
    // The playing clips' visual stacks, and the one list they share with the voices.
    // A silent live accent should neither cost a full-screen pass nor get
    // a turn to itself in auto-mix. Keep native voices resident for wake-up.
    const playing = currentStacks().filter(({ stack }) => stack.items.some(({ voice, hidden }) =>
      !hidden && (!voice?.auto || !voice.file.startsWith('VX-') || stackSignals(voice, inputs).presence > SPECTER_SUSPEND_OPACITY)
    ));
    const off = new Set(studio.musicStackOff);
    const order = visualOrder(studio.musicVoices.length, playing.map(({ entry }) => entry), studio.musicStackPlace);
    // Auto-mix takes turns among the voices and the clips (each track's stack one visual).
    const slots = mixSlots(
      order,
      studio.musicVoices.map((v) => v.level <= 0),
      playing.map(({ entry, stack }) => ({ track: entry.track, muted: off.has(entry.track) || stack.opacity <= 0 })),
    );
    const mixed = studio.musicMix.follow ? followerFor(layer.id).step(studio.musicMix, barPos, slots.muted, inputs.feel?.()) : mixAt(studio.musicMix, barPos, slots.muted);
    const voiceMix = (index: number) => mixed[slots.voice[index]] ?? { gain: 1 };
    const trackMix = (track: string) => mixed[slots.track.get(track) ?? -1] ?? { gain: 1 };
    renderedMixes.set(layer.id, { voices: studio.musicVoices.map((_, i) => voiceMix(i).gain), tracks: new Map([...slots.track.keys()].map((t) => [t, trackMix(t).gain])) });
    // A stack auditioned on its own: the studio's own voices step aside.
    const solo = auditionSolo();
    const t = inputs.seconds?.() ?? driftSeconds();
    // Specters showing in this instance (not muted): with more than one, each holds Balanced quality.
    const rackCount = solo ? 0 : studio.musicVoices.filter((v, i) =>
      isSpecterVoiceFile(v.file) && v.level * (voiceMods.get(i) ?? 1) * voiceMix(i).gain *
        (v.auto ? driven[i].vxPresence ?? 1 : 1) > SPECTER_SUSPEND_OPACITY
    ).length;
    // Outgoing and incoming rows overlap during a crossfade. Count them in
    // the same budget as the rack, taking the outer mix into account.
    const gains = playing.map(({ entry, stack, level }) =>
      off.has(entry.track) ? 0 : stack.opacity * level * trackMix(entry.track).gain);
    const specterCount = playing.reduce((count, { stack }, i) => count + stackSpecters(stack, gains[i], inputs), rackCount);
    studio.musicVoices.forEach((voice, index) => {
      if (solo) return;
      const code = inputs.code(voice.file);
      if (!code) return;
      const id = studioVoiceLayerId(layer, index);
      const sourceId = `${id}:${voice.file}`;
      // Drift under the sound: the wandered settings are the base the driven inputs go on.
      const params = driftedParams(`${layer.id}:voice:${voice.drift?.seed ?? 0}:${voice.file}`, id, sourceId, voice.params, driftRanges(code), voice.drift, t);
      const m = voiceMix(index);
      const row = { layerId: id, opacity: voice.level * (voiceMods.get(index) ?? 1) * m.gain, blendMode: voice.clear ? studioVoiceBlend(voice.blend, 'normal') : m.blend ?? studioVoiceBlend(voice.blend) };
      if (isSpecterVoiceFile(voice.file)) {
        // A Specter, drawn by the core, moving on this voice's smooth signals in the palette's accent.
        // Auto: shows only while its sound plays, fading with its presence.
        const presence = voice.auto ? Math.min(1, driven[index].vxPresence ?? 1) : 1;
        const shown = row.opacity * presence;
        const motion = boundDriven(driven[index], voice.bind, (s) => inputs.driven(s, false));
        out.push(specterVoiceLayer(id, voice.file, params, motion, { colors: voiceColors(palette.id, palette.slots, voice.source), shown, crowded: specterCount > 1 }));
        voiceRows.set(index, { ...row, opacity: shown });
        return;
      }
      if (isEngineVoiceFile(voice.file)) {
        // The core's instrument, drawn into this hidden layer, following the voice's sound.
        // Auto: shows only while its sound plays, as a VX voice does.
        const presence = voice.auto ? Math.min(1, driven[index].vxPresence ?? 1) : 1;
        out.push(engineVoiceLayer(id, voice.file, params, voice.live ?? voice.source, voice.scan));
        voiceRows.set(index, { ...row, opacity: row.opacity * presence });
        return;
      }
      out.push({
        ...createLayer(id, voice.file.replace(/^VX-|\.fs$/g, ''), 'media'),
        // Rendered for the mix, never composited on its own.
        opacity: 0,
        source: {
          // The file is part of the id so a different shader is a different source.
          id: sourceId,
          type: 'shader',
          name: voice.file,
          src: `ISF/${voice.file}`,
          shaderCode: code,
          shaderValues: studioVoiceValues(params === voice.params ? voice : { ...voice, params }, studio.musicSet, driven[index], palette),
        },
      } as Layer);
      voiceRows.set(index, row);
    });
    // Each playing stack: its own mix, blended in as one row, whole, when auto-mix gives its clip a turn.
    const stackRows = new Map<number, MixRow>();
    playing.forEach(({ entry, stack }, i) => {
      if (off.has(entry.track)) return;
      const stackLayers = expandStack(`${layer.id}:stack:${entry.uid}`, stack, studio.musicSet, inputs, palette, key, t, gains[i], specterCount > 1);
      if (!stackLayers) return;
      out.push(...stackLayers.layers);
      const m = trackMix(entry.track);
      stackRows.set(i, { layerId: stackLayers.id, opacity: gains[i], blendMode: m.blend ?? stack.blend });
    });
    // One list, the top of it drawing on top: voices and stacks in the order
    // set in the Visuals panel. The mix stacks its rows from the first up.
    for (let i = order.length - 1; i >= 0; i--) {
      const row = order[i].kind === 'voice' ? voiceRows.get(order[i].index) : stackRows.get(order[i].index);
      if (row) rows.push(row);
    }
    // Trails: last frame's mix, faded, under this frame's voices.
    const trail = trailsOpacity(studio.musicFinish);
    if (trail > 0 && rows.length) rows.unshift({ layerId: '', frameId: `plugin:${layer.id}:vj-mix`, opacity: trail, blendMode: 'normal' });
    // Glow, grade and grain run after the mix, before the layer's own effects.
    const finish = finishEffectsFor(layer.id, studio.musicFinish);
    out.push({
      ...layer,
      ...(finish.length ? { effects: [...finish, ...(layer.effects ?? [])] } : {}),
      source: {
        ...layer.source!,
        effectSource: { effectType: 'vj-mix', vjmixRows: rows, vjmixGroups: [], ...(finish.length ? { vjmixLayerEffectChain: true } : {}) },
      },
    } as Layer);
  }
  onHosts?.(hosts);
  // No instance: the list as it came (it runs on every frame sent).
  return hosts ? out : layers;
}

// ── Clip visual stacks (clipStack.ts) ───────────────────────────────────

/** The library media of a stack layer as a source, under a stable id (a video keeps decoding, a sketch keeps its page). */
function stackMediaSource(item: StackItem, id: string): MediaSource | null {
  const media = item.media!;
  const sourceId = `${id}:${media.libraryId ?? media.src ?? media.name}`;
  if (media.kind === 'video') {
    return {
      id: sourceId, type: 'video', name: media.name, src: readableClipUri(media), _assetRef: media._assetRef,
      isPlaying: true, playbackMode: 'loop', playbackRate: 1, trimStart: 0, trimEnd: 1,
      durationSeconds: media.sourceDuration, videoWidth: media.videoWidth, videoHeight: media.videoHeight,
    } as MediaSource;
  }
  const source = staticClipSource(media, sourceId);
  if (source && media.kind === 'shader') source.shaderValues = { ...(source.shaderValues ?? {}), ...item.params };
  return source;
}

function stackSignals(voice: NonNullable<StackItem['voice']>, inputs: StudioRenderInputs) {
  const follow = voice.follow;
  const live = isLiveSource(follow) ? (follow as LiveSourceId) : undefined;
  const sourceId = (live ? 'all' : VOICE_SOURCES.some((v) => v.id === follow) ? follow : 'all') as VoiceSourceId;
  const driven = inputs.driven(sourceId, !!voice.auto, live);
  return { sourceId, live, driven, presence: voice.auto ? Math.min(1, driven.vxPresence ?? 1) : 1 };
}

function stackSpecters(stack: ClipStack, gain: number, inputs: StudioRenderInputs): number {
  if (gain <= SPECTER_SUSPEND_OPACITY) return 0;
  return stack.items.filter(({ voice, hidden, opacity }) => {
    if (hidden || !voice || !isSpecterVoiceFile(voice.file)) return false;
    const presence = voice.auto ? stackSignals(voice, inputs).presence : 1;
    return opacity * gain * presence > SPECTER_SUSPEND_OPACITY;
  }).length;
}

/**
 * A playing stack as layers: each of its layers rendered hidden (with its own
 * effects), and a mix of them (with the stack's effects and mood finish) the
 * studio's mix takes as one row. Null when nothing in it can draw yet.
 */
export function expandStack(
  id: string, stack: ClipStack, set: StudioSet, inputs: StudioRenderInputs,
  studioPalette: { id: string; slots: PaletteSlots }, key: MusicKey,
  t = inputs.seconds?.() ?? driftSeconds(), gain = stack.opacity,
  crowded = stackSpecters(stack, gain, inputs) > 1,
): { id: string; layers: Layer[] } | null {
  const layers: Layer[] = [];
  const rows: Array<{ layerId: string; opacity: number; blendMode: string }> = [];
  const palette = stack.mood?.palette ? { id: stack.mood.palette, slots: resolvePalette(stack.mood.palette, set, key) } : studioPalette;
  // The top of the list draws on top.
  for (const item of [...stack.items].reverse()) {
    if (item.hidden) continue;
    const itemId = `${id}:${item.id}`;
    let source: MediaSource | null = null;
    if (item.voice) {
      const code = inputs.code(item.voice.file);
      if (!code) continue;
      const { sourceId, live, driven, presence } = stackSignals(item.voice, inputs);
      const shaderSourceId = `${itemId}:${item.voice.file}`;
      const params = driftedParams(itemId, itemId, shaderSourceId, item.params, driftRanges(code), item.drift, t);
      if (isSpecterVoiceFile(item.voice.file)) {
        const motion = boundDriven(driven, item.voice.bind, (source) => inputs.driven(source, false));
        const options = { colors: voiceColors(palette.id, palette.slots, sourceId), shown: item.opacity * presence * gain, crowded };
        layers.push({ ...specterVoiceLayer(itemId, item.voice.file, params, motion, options), effects: item.effects } as Layer);
        rows.push({ layerId: itemId, opacity: item.opacity * presence, blendMode: item.blend });
        continue;
      }
      if (isEngineVoiceFile(item.voice.file)) {
        layers.push({ ...engineVoiceLayer(itemId, item.voice.file, params, live ?? sourceId, item.voice.scan), effects: item.effects } as Layer);
        rows.push({ layerId: itemId, opacity: item.opacity * presence, blendMode: item.blend });
        continue;
      }
      const voice: StudioVoice = { file: item.voice.file, source: sourceId, ...(live ? { live } : {}), auto: !!item.voice.auto, level: 1, params, clear: item.voice.clear };
      source = {
        id: shaderSourceId, type: 'shader', name: item.voice.file, src: `ISF/${item.voice.file}`, shaderCode: code,
        shaderValues: studioVoiceValues(voice, set, driven, palette),
      } as MediaSource;
    } else if (item.media) {
      const media = item.media;
      const drifting = item.drift && media.kind === 'shader' ? driftedParams(itemId, itemId, undefined, item.params, driftRanges(media.shaderCode, media.shaderInputs as never), item.drift, t) : item.params;
      source = stackMediaSource(drifting === item.params ? item : { ...item, params: drifting }, itemId);
    }
    if (!source) continue;
    layers.push({ ...createLayer(itemId, item.name, 'media'), opacity: 0, source, effects: item.effects } as Layer);
    rows.push({ layerId: itemId, opacity: item.opacity, blendMode: item.blend });
  }
  if (!rows.length) return null;
  const finish = stack.mood?.finish ? finishEffectsFor(id, stack.mood.finish) : [];
  const effects = [...finish, ...stack.effects];
  layers.push({
    ...createLayer(id, 'Clip visuals', 'media'),
    // Rendered for the studio's mix, never composited on its own.
    opacity: 0,
    source: {
      id: `${id}:mix`, type: 'effect', src: 'plugin://vj-mix', name: 'Clip visuals',
      effectSource: { effectType: 'vj-mix', vjmixRows: rows, vjmixGroups: [], ...(effects.length ? { vjmixLayerEffectChain: true } : {}) },
    } as NonNullable<Layer['source']>,
    effects,
  } as Layer);
  return { id, layers };
}

// ── Drift ───────────────────────────────────────────────────────────────

/**
 * A visual's settings with its drift on them this frame. A setting another
 * engine drives on the rendered layer this frame (a live value, liveParams.ts)
 * keeps that engine's value: drift steps aside for it.
 */
function driftedParams(key: string, layerId: string, sourceId: string | undefined, params: Record<string, number>, ranges: DriftRange[], drift: VisualDrift | undefined, t: number): Record<string, number> {
  if (!drift?.on && !driftEasing(key)) return params;
  const live = hasLiveValues() ? liveValuesForLayer({ id: layerId, source: sourceId ? { id: sourceId } : null }) : undefined;
  return applyDrift(key, params, ranges, drift, t, live ? (name) => `shader:${name}` in live : undefined);
}

// ── Shared runtime hooks ────────────────────────────────────────────────

/** Voice opacity from patch cables (voice index to 0-1), on top of each voice's own level. */
let voiceMods = new Map<number, number>();
export function setStudioVoiceMods(mods: Map<number, number>): void {
  voiceMods = mods;
}

/** Bumped when a voice's shader has loaded: its controls can show and the scene resyncs. Panels watch this, not the frame tick. */
export const studioCodeTick = writable(0);
// An instrument's controls arrive with the core's manifest: its voices can show then.
nativeGraphParamDefs.subscribe(() => studioCodeTick.update((n) => n + 1));

const codeCache = new Map<string, string>();
const loading = new Set<string>();
/** Files that would not load: not asked for again (every scene sync would). */
const missing = new Set<string>();

/** Voice shader code, fetched on first use; the scene resyncs when it arrives. */
export function studioVoiceCode(file: string): string | undefined {
  if (isEngineVoiceFile(file)) return engineVoiceCode(file);
  if (isSpecterVoiceFile(file)) return specterVoiceCode(file);
  const cached = codeCache.get(file);
  if (cached !== undefined) return cached;
  if (!loading.has(file) && !missing.has(file) && typeof fetch !== 'undefined' && /^VX-[A-Za-z0-9_-]+\.fs$/.test(file)) {
    loading.add(file);
    fetch(`./ISF/${encodeURIComponent(file)}`)
      .then((response) => (response.ok ? response.text() : Promise.reject(new Error(String(response.status)))))
      .then((code) => {
        codeCache.set(file, withClearOption(code));
        studioCodeTick.update((n) => n + 1);
      })
      .catch((err) => {
        missing.add(file);
        console.warn('[Music Studio] could not load', file, err);
      })
      .finally(() => loading.delete(file));
  }
  return undefined;
}

let driver: StudioRenderInputs['driven'] | null = null;
let feel: (() => MixFeel) | null = null;
let keyOf: (() => MusicKey) | null = null;
/** The studio's key before the runtime runs: D Dorian, the studio's own default. */
const DEFAULT_KEY: MusicKey = { root: 2, scale: 'dorian' };
/** The Key colour palette's hue, gliding between keys. */
const keyGlide = new KeyHueGlide();
let liveHosts = 0;

/** The studio runtime supplies the voices' signals. */
export function setStudioDriver(fn: StudioRenderInputs['driven'] | null, feelFn: (() => MixFeel) | null = null, keyFn: (() => MusicKey) | null = null): void {
  driver = fn;
  feel = feelFn;
  keyOf = keyFn;
}

/** One follower per studio instance (auto-mix following the music keeps a little state). */
const followers = new Map<string, MixFollower>();
let lastFollower: MixFollower | null = null;
function followerFor(hostId: string): MixFollower {
  let f = followers.get(hostId);
  if (!f) {
    if (followers.size > 32) followers.clear();
    f = new MixFollower();
    followers.set(hostId, f);
  }
  lastFollower = f;
  return f;
}

/** The mix the last music-following instance worked out, for the rack's lights. */
export function followedMix(): readonly { gain: number }[] {
  return lastFollower?.current ?? [];
}

/** The rack reads only the selected host from the latest complete scene. */
type RackMix = { readonly voices: readonly number[]; readonly tracks: ReadonlyMap<string, number> };
const renderedMixes = new Map<string, RackMix>();
const emptyMix: RackMix = { voices: [], tracks: new Map() };

export function lastStudioMix(hostId: string | null): RackMix {
  return hostId === null ? emptyMix : renderedMixes.get(hostId) ?? emptyMix;
}

/** Instances in the last rendered scene. */
export function studioHostsLive(): number {
  return liveHosts;
}

/** The renderer's view: shader code from the cache, signals from the runtime (or resting values before it starts). */
export const studioRenderInputs: StudioRenderInputs = {
  code: studioVoiceCode,
  driven: (source, auto, live) => (driver ? driver(source, auto, live) : { vxPresence: 1 }),
  feel: () => (feel ? feel() : { pace: 0.5, level: 0.5 }),
  key: () => (keyOf ? keyOf() : DEFAULT_KEY),
};

/** Called by the renderer with the number of instances in the scene. */
export function noteStudioHosts(count: number): void {
  liveHosts = count;
}
