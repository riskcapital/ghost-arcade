import { encoderPosition, studioPickup } from '../music/studioPickup';
import { effectParamLabels } from '../effects/effectUX';
import { nativeAudioMaster } from '../audio/nativeClipAudio';
import { releaseTempoNudgeInputs, setTempoNudgeInput, resyncLaunchClock } from '../stores/launchClock';
// MIDI Router - Routes MIDI messages to correct store update functions
// Uses a prebuilt lookup table for O(1) dispatch with 16ms throttle per path
import { get } from 'svelte/store';
import { midiStore, setLearnClipResolver } from './midiStore';
import { clipScopeAllows, playingClipIdFor } from './midiClipScope';
import { project, selectedLayer } from '../stores/layers';
import { vjClipLauncher } from '../stores/vjClipLauncher';
import { synthVisionStore } from '../stores/synthVision';
import type { SVParamKey } from '../stores/synthVision';
import { setBaseValue as setModulationBase } from '../audio/modulation';
import type { MidiMapping, MidiMessageType } from './midiTypes';
import { BLEND_MODE_ORDER } from '../types';
import type { BlendMode, Effect } from '../types';
import { clampToSchema, resolveEffectParam } from './effectParamTarget';
import { getPluginByEffectType } from '../plugins/registry';
import { controlPathAsWritten, isVideoScratchPath, matchControlKey, normalizeControlPath } from '../control/controlPaths';
import { parseShowControlPath, type ShowControlAction } from '../control/showControlPaths';
export { parseShowControlPath, type ShowControlAction, type ShowTakeoverSourceSpec } from '../control/showControlPaths';
import { audioStore } from '../stores/audio';
import { buildNativeAnchor, needsNativeReanchor, predictNativePlayheadSeconds } from '../media/nativeTransport';
import { createNativeVideoScratchController } from '../renderer/nativeVideoScratch';
import { runAsLiveControl } from '../stores/historyHooks';
import { mappingHearsDevice, midiInputsInUse } from './midiInputs';
import { STUDIO_SCOPE, runStudioControl, studioControl } from '../music/studioControls';
import { missingAddon } from '../plugins/addons';
import { svgControlPatch } from '../svg/svgControl';

// Controller, OSC, DMX and keyboard writes are performance, not edits: they
// must not become undo steps (a fader would fill the undo history in a
// second and push the real edits out of it).
const LIVE = { history: false } as const;

const videoScratch = createNativeVideoScratchController(key => {
  const [scope, index] = key.split(':');
  if (scope === 'map') {
    const layer = get(selectedLayer);
    return layer?.id === index && layer.source?.type === 'video' ? layer.source : null;
  }
  const state = get(vjClipLauncher);
  const clip = (scope === 'B' ? state.bankBLayerStates : state.layerStates)[Number(index)]?.activeClip;
  return clip?.type === 'video' ? clip : null;
}, (key, source, patch) => {
  const [scope, index] = key.split(':');
  if (scope === 'map') {
    const layer = get(selectedLayer);
    const current = layer?.source;
    if (layer?.id === index && current?.id === source.id && current.src === source.src
      && Number(current._nativePlaybackSeekSeq ?? 0) <= patch._nativePlaybackSeekSeq) {
      project.updateLayer(layer.id, { source: { ...current, ...patch } }, LIVE);
    }
  } else {
    const state = get(vjClipLauncher);
    const current = (scope === 'B' ? state.bankBLayerStates : state.layerStates)[Number(index)]?.activeClip;
    if (current?.id === source.id && current.src === source.src
      && Number(current._nativePlaybackSeekSeq ?? 0) <= patch._nativePlaybackSeekSeq) {
      vjClipLauncher.updateActiveClipVideoProps(Number(index), patch, scope === 'B' ? 'B' : 'A');
    }
  }
});
let observingVideoScratch = false;
function observeVideoScratch() {
  if (observingVideoScratch) return;
  observingVideoScratch = true;
  // Delay subscriptions until the first control event: these stores and the
  // MIDI router share initialization dependencies during project loading.
  selectedLayer.subscribe(() => videoScratch.refresh());
  vjClipLauncher.subscribe(() => videoScratch.refresh());
}

// Prebuilt lookup: "cc:74" -> [MidiMapping, ...]
// Rebuilt automatically when mappings change
let lookupMap = new Map<string, MidiMapping[]>();
let lastMappingsRef: MidiMapping[] = [];

function rebuildLookup(mappings: MidiMapping[]) {
  lookupMap.clear();
  for (const m of mappings) {
    const key = `${m.type}:${m.number}`;
    const existing = lookupMap.get(key);
    if (existing) {
      existing.push(m);
    } else {
      lookupMap.set(key, [m]);
    }
  }
  lastMappingsRef = mappings;
  // Retired paths: drop their throttle state and any trailing value still
  // waiting to be delivered, so a removed or reassigned binding sends nothing.
  const live = new Set(mappings.map((m) => m.path));
  for (const [path, timer] of trailingUpdates) {
    if (live.has(path)) continue;
    clearTimeout(timer);
    trailingUpdates.delete(path);
  }
  for (const path of lastUpdateTime.keys()) if (!live.has(path)) lastUpdateTime.delete(path);
  for (const [path, until] of userInteractingPaths) if (!live.has(path) || until < performance.now()) userInteractingPaths.delete(path);
}

/** The binding as it is now, if `mapping` still stands unchanged (same id,
 *  message and target). A trailing value checks this before it lands. */
function stillBound(mapping: MidiMapping): boolean {
  return (lookupMap.get(`${mapping.type}:${mapping.number}`) ?? []).some((m) => m.id === mapping.id
    && m.path === mapping.path && m.channel === mapping.channel && m.device === mapping.device && m.clipId === mapping.clipId);
}


// The controllers in use, by name: a mapping learned on one of them answers only it.
let controlNames: readonly string[] = [];
midiInputsInUse.subscribe(inUse => { controlNames = inUse.controlNames; });

/** The input a message came from. */
export interface MidiMessageSource {
  id?: string | null;
  name?: string;
}

/** Studio buttons held now, by the input holding them, so an unplugged controller lets go. */
const studioHeld = new Map<string, string>();

/** A studio control played as a button (not a knob): every press and release matters. */
function isStudioButton(path: string): boolean {
  return path.startsWith(STUDIO_SCOPE) && studioControl(path.slice(STUDIO_SCOPE.length))?.kind !== 'value';
}

// Throttle: track last update time per path to avoid flooding stores
const lastUpdateTime = new Map<string, number>();
const THROTTLE_MS = 16; // ~60fps max update rate
// The last value to arrive inside a throttle window is delivered when the
// window ends. Dropping it lost the end of a fast move: a crossfader or knob
// slammed to its end stopped a few percent short.
const trailingUpdates = new Map<string, ReturnType<typeof setTimeout>>();

// User interaction suppression: when user is manually dragging a slider,
// suppress MIDI updates for that path to prevent fighting/jumping
const userInteractingPaths = new Map<string, number>(); // path -> suppress-until timestamp

// Subscribe to store changes to rebuild lookup (after the throttle state it sweeps).
midiStore.subscribe(state => {
  if (state.mappings !== lastMappingsRef) {
    rebuildLookup(state.mappings);
  }
});
const USER_INTERACT_SUPPRESS_MS = 250;

/** Call this when user starts interacting with a MIDI-mappable control */
export function markUserInteracting(path: string, durationMs = USER_INTERACT_SUPPRESS_MS) {
  userInteractingPaths.set(path, performance.now() + durationMs);
}

/**
 * Late-bound macro-value setter. macros.ts calls registerMacroValueSetter
 * once on its module load, and the router uses the closure for the
 * `vj:macro:N:value` path. Avoids a circular import (macros.ts imports
 * midiRouter to use its public dispatchPath).
 */
let _macroValueSetter: ((macroId: string, value: number) => void) | null = null;
export function registerMacroValueSetter(setter: (macroId: string, value: number) => void) {
  _macroValueSetter = setter;
}

/**
 * Late-bound snapshot recaller — same pattern as macros. snapshots.ts
 * registers on import so the router can recall a slot via MIDI without
 * a circular dependency. Index is 0-indexed.
 */
let _snapshotRecaller: ((index: number) => void) | null = null;
export function registerSnapshotRecaller(recaller: (index: number) => void) {
  _snapshotRecaller = recaller;
}

/**
 * Late-bound show control, registered by the show-control runtime
 * (src/lib/show/showControlRuntime.ts) so the router does not import the cue
 * engine or the takeover.
 *
 * Cue list: `show:go`, `show:back`, `show:stop`, `show:reset`,
 * `show:cue:<index>` fire on the rising edge only (value > 0), like a pad.
 *
 * Live takeover (track and row numbers count from 1, as the tray shows them):
 *   show:live:<track>:<vja:<row>|vjb:<row>|mix|group:<n>|black>[:hold]
 *       take the track over; value 0 hands it back when the takeover is
 *       momentary (`:hold`, or pads set to momentary)
 *   show:release | show:release:<track>      hand back (rising edge)
 *   show:overlay                             overlay level, the value 0-1
 *   show:releasemode:<instant|fade|beat|bar|phrase|marker>
 *   show:underneath:<run|pause>
 * These get the value through, so a note-off (value 0) can release.
 */
export type ShowControlHandler = (action: ShowControlAction, value: number, inputId?: string) => void;
let _showControl: ShowControlHandler | null = null;
export function registerShowControl(handler: ShowControlHandler | null) {
  _showControl = handler;
}

/** Lets go of what the inputs under a prefix hold in the show (momentary
 *  takeovers), when a controller disconnects. Registered with the above. */
let _showInputRelease: ((prefix: string) => void) | null = null;
export function registerShowInputRelease(handler: ((prefix: string) => void) | null) {
  _showInputRelease = handler;
}



class MidiRouter {
  /** `from`: the input it came from, so mappings learned on another controller stay quiet. */
  routeMessage(channel: number, type: MidiMessageType, number: number, value: number, from?: MidiMessageSource) {
    const key = `${type}:${number}`;
    const mappings = lookupMap.get(key);
    if (!mappings || mappings.length === 0) return;

    const now = performance.now();
    // Holds are released per input, so the input is part of the hold's id.
    const inputPrefix = from?.id ? `midi:${from.id}:` : 'midi:';

    const clips = get(vjClipLauncher);
    for (const mapping of mappings) {
      // Channel filter
      if (mapping.channel !== -1 && mapping.channel !== channel) continue;
      if (!mappingHearsDevice(mapping, from?.name, controlNames)) continue;
      // "This clip only": acts only while its clip plays on its row.
      if (!clipScopeAllows(mapping, clips)) continue;

      const path = normalizeControlPath(mapping.path);
      const isClipTrigger = /^(vj|vj-b):\d+:trigger:\d+$/.test(path);
      const isTempoNudge = /^vj:tempo:(nudge-up|nudge-down|resync)$/.test(path);
      const isVideoCue = /^(vj|vj-b):\d+:video:cue(?:-set|-clear)?:[0-7]$/.test(path);
      const isLayerFader = /^(vj|vj-b):\d+:opacity$/.test(path);
      // Every press and release of a studio pad or button counts (two fast hits are two hits).
      const isStudioPress = isStudioButton(path);
      // A show takeover pad: a press and its release both act (a fast tap's
      // release must not be dropped behind a second press).
      const isShowLive = path.startsWith('show:live:');
      const inputId = `${inputPrefix}${mapping.id}:${channel}:${number}`;
      // Preserve fader zero crossings, pad releases and final scratch targets.
      // The native scrubber coalesces pending targets without dropping it.
      if (!isVideoScratchPath(mapping.path) && !isClipTrigger && !isLayerFader && !isVideoCue && !isTempoNudge && !isStudioPress && !isShowLive) {
        const wait = THROTTLE_MS - (now - (lastUpdateTime.get(mapping.path) || 0));
        clearTimeout(trailingUpdates.get(mapping.path));
        trailingUpdates.delete(mapping.path);
        if (wait > 0) {
          trailingUpdates.set(mapping.path, setTimeout(() => {
            trailingUpdates.delete(mapping.path);
            const at = performance.now();
            lastUpdateTime.set(mapping.path, at);
            if (at < (userInteractingPaths.get(mapping.path) || 0)) return;
            // Disabled or reassigned in the meantime: the old binding is gone.
            if (!stillBound(mapping)) return;
            if (!clipScopeAllows(mapping, get(vjClipLauncher))) return;
            this.dispatch(mapping.path, this.convertValue(value, mapping, type), mapping, inputId);
          }, wait));
          continue;
        }
        lastUpdateTime.set(mapping.path, now);
      }

      // User interaction suppression — skip if user is manually dragging this control
      const suppressUntil = userInteractingPaths.get(mapping.path) || 0;
      if (now < suppressUntil) continue;

      // Convert MIDI value to target range
      const targetValue = this.convertValue(value, mapping, type);

      // Dispatch to correct store
      this.dispatch(mapping.path, (isClipTrigger || isVideoCue || isTempoNudge || isStudioPress) && type === 'note' && value === 0 ? 0 : targetValue, mapping, inputId);
    }
  }

  /**
   * A release (a note-off, or a control back at 0) that MIDI learn, edit or
   * identify mode keeps from the mappings: the show takeovers it holds still
   * let go, so a held takeover cannot get stuck on.
   */
  routeShowReleases(channel: number, type: MidiMessageType, number: number, from?: MidiMessageSource) {
    const mappings = lookupMap.get(`${type}:${number}`);
    if (!mappings) return;
    const inputPrefix = from?.id ? `midi:${from.id}:` : 'midi:';
    for (const mapping of mappings) {
      if (mapping.channel !== -1 && mapping.channel !== channel) continue;
      if (!mappingHearsDevice(mapping, from?.name, controlNames)) continue;
      if (!normalizeControlPath(mapping.path).startsWith('show:live:')) continue;
      this.dispatch(mapping.path, 0, mapping, `${inputPrefix}${mapping.id}:${channel}:${number}`);
    }
  }

  private convertValue(rawValue: number, mapping: MidiMapping, type: MidiMessageType): number {
    if (mapping.mode === 'toggle') {
      // For note: on/off. For CC: > 64 = on, <= 64 = off
      if (type === 'note') return rawValue > 0 ? 1 : 0;
      return rawValue > 64 ? 1 : 0;
    }

    if (mapping.mode === 'relative') {
      // Relative encoders: 65-127 = increment, 1-63 = decrement
      return rawValue >= 64 ? rawValue - 128 : rawValue;
    }

    // Absolute mode
    let normalized: number;
    if (type === 'pitchbend') {
      normalized = rawValue / 16383; // 14-bit
    } else {
      normalized = rawValue / 127; // 7-bit CC
    }

    // Map to target range
    let result = mapping.min + normalized * (mapping.max - mapping.min);

    // Quantize to step if specified
    if (mapping.step > 0) {
      result = Math.round(result / mapping.step) * mapping.step;
    }

    // Clamp to range
    result = Math.max(mapping.min, Math.min(mapping.max, result));

    return result;
  }

  /**
   * Public path dispatch — used by the macro engine (and any future
   * automation system) to write a value to any MIDI-routable parameter
   * without going through a real MIDI message. Synthesizes a minimal
   * mapping so the existing per-scope dispatchers can reuse their
   * routing logic verbatim. Caller passes the value already in the
   * target parameter's natural range (e.g. opacity 0..1, transition
   * index 0..9), so we route through `dispatch` with an identity
   * mapping (min=0, max=1, no step, absolute mode).
   *
   * `discreteValues` lets callers target the discrete-cycle params
   * (e.g. crossfader transition, blend mode) with named values.
   */
  public releaseInputs(prefix: string) {
    vjClipLauncher.releaseInputs(prefix);
    releaseTempoNudgeInputs(prefix);
    for (const [inputId, id] of [...studioHeld]) {
      if (!inputId.startsWith(prefix)) continue;
      studioHeld.delete(inputId);
      runAsLiveControl(() => runStudioControl(id, 0));
    }
    if (_showInputRelease) runAsLiveControl(() => _showInputRelease?.(prefix));
  }

  /**
   * Drive a control path. `layerId` aims a mapping-mode path (map:…) at that
   * layer instead of whichever layer is selected: gesture bindings keep
   * driving the layer they were made on.
   */
  public dispatchPath(path: string, value: number, opts: { discreteValues?: string[]; inputId?: string; layerId?: string } = {}) {
    const mapping: MidiMapping = {
      id: '__macro__',
      channel: -1,
      type: 'cc',
      number: 0,
      path,
      min: 0,
      max: 1,
      step: 0,
      mode: 'absolute',
      label: 'macro',
      discreteValues: opts.discreteValues,
    };
    try {
      this.dispatch(path, value, mapping, opts.inputId ?? `path:${opts.layerId ? `${opts.layerId}:` : ''}${path}`, opts.layerId);
    } catch (err) {
      console.warn(`[MIDI Router] dispatchPath failed for ${path}:`, err);
    }
  }

  private dispatch(path: string, value: number, mapping: MidiMapping, inputId?: string, layerId?: string) {
    // Everything that reaches the router (controllers, OSC, DMX, keyboard,
    // gestures, show control, Ableton, macro knobs) is performance: nothing
    // it changes becomes an undo step, except a recording into an armed
    // keyframe track, which is one step per take.
    runAsLiveControl(() => this.dispatchLive(path, value, mapping, inputId, layerId));
  }

  private dispatchLive(path: string, value: number, mapping: MidiMapping, inputId?: string, layerId?: string) {
    // Keywords match on the lowercased path; names (params, effects,
    // groups) are read from `names`, which keeps the spelling.
    const names = controlPathAsWritten(path).split(':');
    path = normalizeControlPath(path);
    const parts = path.split(':');
    const scope = parts[0]; // 'map', 'vj', 'vj-b', 'sv'

    try {
      switch (scope) {
        case 'map':
          this.dispatchMapping(parts, value, mapping, layerId, names);
          break;
        case 'vj':
          // Bank A is the canonical deck — most controllers use this scope.
          this.dispatchVJ(parts, value, mapping, 'A', inputId, names);
          break;
        case 'vj-b':
          // Bank B parallels vj: opacity / solo / mute / trigger / column /
          // block all route to bankBLayerStates + bankBClipGrid via the
          // same dispatcher with bank='B'. Same path shape minus the scope.
          this.dispatchVJ(parts, value, mapping, 'B', inputId, names);
          break;
        case 'sv':
          this.dispatchPerformer(parts, value, mapping, names);
          break;
        case 'show':
          this.dispatchShow(parts, value, inputId ?? `path:${parts.join(':')}`);
          break;
        case 'studio':
          // studio:<id> — the Music Studio's own controls (throw, freeze,
          // FX pads, bowls, the looks on each voice), registered by the
          // studio itself (studioControls.ts). Ids are lowercase.
          this.dispatchStudio(path.slice(STUDIO_SCOPE.length), value, mapping, inputId);
          break;
        case 'tray':
          // Media Library navigation + live-source recording. The tray owns
          // its own state (active tab, browse cursor, recorders), so the
          // router just forwards — same pattern as midi-stage-preset.
          //   tray:tab:next|prev|<tabName>   tray:tab (relative encoder)
          //   tray:next | tray:prev           tray:browse (encoder or knob)
          //   tray:load                       tray:rec  |  tray:rec:<sourceIdx>
          window.dispatchEvent(new CustomEvent('midi-tray', {
            detail: { action: parts[1], arg: parts[2], value, mode: mapping.mode },
          }));
          break;
      }
    } catch (err) {
      console.warn(`[MIDI Router] Error dispatching to ${path}:`, err);
    }
  }

  /**
   * A button sends its velocity on press and 0 on release (either mode:
   * 'toggle' sends 1 and 0), and the control acts on the edges: a hold is on
   * while held, a toggle flips once per press, a trigger fires once per
   * press. A knob sends its position.
   */
  private dispatchStudio(id: string, value: number, mapping: MidiMapping, inputId?: string) {
    const control = studioControl(id);
    if (!control || !Number.isFinite(value)) return;
    // A relative encoder turns a knob that can say where it is (studioPickup.ts); a button has no use for it.
    if (mapping.mode === 'relative') {
      if (control.kind !== 'value' || !control.read || value === 0) return;
      runStudioControl(id, encoderPosition(control.read(), value), { momentary: true });
      return;
    }
    if (control.kind !== 'value' && inputId) {
      if (value > 0) studioHeld.set(inputId, id);
      else studioHeld.delete(inputId);
    }
    // A studio knob takes 0-1 across its own range, whatever range the
    // learned element had (the duck release knob is in seconds).
    const span = Number(mapping.max) - Number(mapping.min);
    const position = control.kind === 'value' && Number.isFinite(span) && span !== 0 ? (value - Number(mapping.min)) / span : value;
    // A controller's knob picks a control up where it is (a song recall may
    // have moved it) instead of jumping it; OSC and MCP set values directly.
    const hardware = !!inputId && !inputId.startsWith('path:');
    if (hardware && control.kind === 'value' && control.read && !studioPickup.accept(id, position, control.read())) return;
    // Paths sent by OSC or MCP (not a controller's press/release) fire on every press.
    runStudioControl(id, position, { momentary: !inputId || inputId.startsWith('path:') });
  }

  private dispatchShow(parts: string[], value: number, inputId: string) {
    if (!_showControl || !Number.isFinite(value)) return;
    const action = parseShowControlPath(parts);
    if (!action) return;
    // The overlay is a fader and a live takeover can release on value 0;
    // everything else fires on the rising edge only, like a pad.
    const continuous = typeof action === 'object' && ('overlay' in action || 'live' in action);
    if (!continuous && !(value > 0)) return;
    _showControl(action, value, inputId);
  }

  private dispatchMapping(parts: string[], value: number, mapping: MidiMapping, layerId?: string, names: string[] = parts) {
    // parts: ['map', contentType, property]
    // contentType: 'splat', 'model3d', 'layer', 'preset'
    const contentType = parts[1];

    // Mapping preset switching: map:preset:<index>
    if (contentType === 'preset') {
      const presetIdx = parseInt(parts[2], 10);
      if (!isNaN(presetIdx) && value > 0) {
        window.dispatchEvent(new CustomEvent('midi-mapping-preset', { detail: { index: presetIdx } }));
      }
      return;
    }

    // Mapping Composition stage-effect momentary fire: map:stage-effect:<effectId>:hold
    if (contentType === 'stage-effect') {
      const effectId = parts[2];
      const action = parts[3];
      if (effectId && action === 'hold') {
        window.dispatchEvent(new CustomEvent('map-stage-effect-hold', {
          detail: { effectId, pressed: value > 0, value },
        }));
      }
      return;
    }

    const property = parts.slice(2).join('.'); // supports nested like 'echo.count'
    // The property as written, for the content fields it names.
    const exactProperty = names.slice(2).join('.');

    // A Mapping composition effect (map:effect:<effectId>:<param>, learned
    // from the Composition FX panel): its effect lives on the composition,
    // not on a layer, so it is found there first, whatever layer is selected.
    if (contentType === 'effect' && !layerId) {
      const compositionEffects = get(project).mappingComposition?.effects ?? [];
      const composed = compositionEffects.find((candidate) => candidate.id === names[2])
        ?? compositionEffects.find((candidate) => String(candidate.id).toLowerCase() === parts[2]);
      const paramName = names[3];
      if (composed && paramName) {
        project.updateMappingCompositionEffectParams(composed.id, { [matchControlKey(paramName, composed.params)]: value });
        return;
      }
    }

    const layer = layerId
      ? get(project).layers.find((candidate) => candidate.id === layerId) ?? null
      : get(selectedLayer);
    if (!layer) return;

    // Mapping media transport: map:media:play|restart|position|scratch
    // These actions target the selected layer's live media object so they
    // work outside VJ mode as well as from OSC/MIDI learn.
    if (contentType === 'media') {
      const source = layer.source;
      const video = source?.videoElement;
      if (!source || source.type !== 'video') return;
      const scratchKey = `map:${layer.id}`;
      if (property === 'scratch') {
        if (mapping.mode === 'absolute') {
          observeVideoScratch();
          videoScratch.seek(scratchKey, value);
        }
        return;
      }

      const trimStart = Math.max(0, Math.min(1, source.trimStart ?? 0));
      const trimEnd = Math.max(trimStart, Math.min(1, source.trimEnd ?? 1));
      const duration = Number(source.durationSeconds ?? video?.duration);
      const startTime = Number.isFinite(duration) ? duration * trimStart : 0;

      if (property === 'play' && value > 0) {
        videoScratch.cancel(scratchKey);
        const shouldPlay = source.isPlaying === false;
        const time = predictNativePlayheadSeconds(source);
        project.updateLayer(layer.id, { source: { ...source, isPlaying: shouldPlay,
          _nativePlaybackTimeSeconds: time, _nativePlaybackUpdatedAtMs: performance.now() } }, LIVE);
        if (shouldPlay && source.audioPlayback) void video?.play().catch(() => undefined);
        else video?.pause();
      } else if (property === 'restart' && value > 0) {
        videoScratch.cancel(scratchKey);
        // Re-anchor the native clock, not just the element: under the native
        // engine the element is not what renders. Restart is a discrete press,
        // so it always seeks — no drift gate.
        project.setLayerSource(layer.id, {
          ...source,
          isPlaying: true,
          ...buildNativeAnchor(source, startTime),
        }, LIVE);
        if (source.audioPlayback && video) {
          try { video.currentTime = startTime; } catch { /* native stays authoritative */ }
          void video.play().catch(() => undefined);
        }
      } else if (property === 'position') {
        const normalized = Math.max(0, Math.min(1, value));
        const sourcePosition = trimStart + normalized * (trimEnd - trimStart);
        if (Number.isFinite(duration)) {
          const target = duration * sourcePosition;
          // An external timeline sends this continuously; only correct once it
          // has actually drifted, or the decoder re-arms tens of times a second.
          if (needsNativeReanchor(source, target)) {
            project.setLayerSource(layer.id, { ...source, ...buildNativeAnchor(source, target) }, LIVE);
            if (source.audioPlayback && video) {
              try { video.currentTime = target; } catch { /* native stays authoritative */ }
            }
          }
        }
      }
      return;
    }

    // Layer-level properties (opacity, etc.)
    if (contentType === 'layer') {
      // The property name comes straight from the path, and paths arrive from
      // loaded mapping files, OSC, DMX and cues as well as Learn. Only write a
      // field the layer already has as a number (or a boolean, for toggles), so
      // a path like map:layer:id or map:layer:source cannot replace a layer's
      // identity or its media with a controller value.
      const layerKey = matchControlKey(exactProperty, layer);
      if (!Object.prototype.hasOwnProperty.call(layer, layerKey)) return;
      const current = (layer as any)[layerKey];
      if (mapping.mode === 'toggle') {
        if (typeof current !== 'boolean') return;
        project.updateLayer(layer.id, { [layerKey]: !current }, LIVE);
      } else {
        if (typeof current !== 'number' || !Number.isFinite(value)) return;
        project.updateLayer(layer.id, { [layerKey]: value }, LIVE);
      }
      return;
    }

    // SVG layer settings: map:svg:<field> (toggles, selects and numbers alike).
    if (contentType === 'svg') {
      const patch = svgControlPatch(layer.svgContent, exactProperty, value, mapping);
      if (patch) project.updateSVGContent(layer.id, patch);
      return;
    }

    // Handle toggle mode for content properties
    if (mapping.mode === 'toggle') {
      if (contentType === 'splat' && layer.splatContent) {
        const key = matchControlKey(exactProperty, layer.splatContent);
        const current = (layer.splatContent as any)[key];
        project.updateSplatContent(layer.id, { [key]: !current });
      } else if (contentType === 'model3d' && layer.model3dContent) {
        const key = matchControlKey(exactProperty, layer.model3dContent);
        const current = (layer.model3dContent as any)[key];
        project.updateModel3DContent(layer.id, { [key]: !current });
      } else if (contentType === 'plugin') {
        // Handled below so plugin toggles can flip source.effectSource params.
      } else {
        return;
      }
      if (contentType !== 'plugin') return;
    }

    // Handle discrete values (dropdowns/selects)
    if (mapping.discreteValues && mapping.discreteValues.length > 0) {
      const index = Math.round(value);
      const discreteVal = mapping.discreteValues[Math.min(index, mapping.discreteValues.length - 1)];
      if (contentType === 'splat') {
        project.updateSplatContent(layer.id, { [matchControlKey(exactProperty, layer.splatContent)]: discreteVal });
        return;
      } else if (contentType === 'model3d') {
        project.updateModel3DContent(layer.id, { [matchControlKey(exactProperty, layer.model3dContent)]: discreteVal });
        return;
      }
      if (contentType !== 'plugin') return;
    }

    // Effect parameters: map:effect:<effectId>:<paramName>
    if (contentType === 'effect') {
      const writtenId = names[2];
      const effect = (layer.effects ?? []).find((candidate: any) => candidate.id === writtenId)
        ?? (layer.effects ?? []).find((candidate: any) => String(candidate.id).toLowerCase() === parts[2]);
      const paramName = names[3];
      if (effect && paramName) {
        project.updateEffectParams(layer.id, effect.id, { [matchControlKey(paramName, (effect as any).params)]: value });
      }
      return;
    }

    // GPU shader-layer params: map:gpu:<paramKey>
    // Writes through to layer.gpuLayerContent.params[paramKey] — same
    // path GPULayerPanel uses. Handles toggles (mode=toggle), discrete
    // dropdowns (mapping.discreteValues), and continuous values.
    // Special: paramKeys starting with `__` are layer-level GPU content
    // fields (bgOpacity, etc.) rather than per-shader params, so they
    // route through updateGPULayerContent instead.
    if (contentType === 'gpu') {
      const writtenKey = names.slice(2).join(':');
      const paramKey = writtenKey.startsWith('__')
        ? `__${matchControlKey(writtenKey.slice(2), layer.gpuLayerContent)}`
        : matchControlKey(writtenKey, layer.gpuLayerContent?.params);
      if (!paramKey) return;
      if (!layer.gpuLayerContent) return;
      let next: any = value;
      if (mapping.discreteValues && mapping.discreteValues.length > 0) {
        const idx = Math.round(value);
        next = mapping.discreteValues[Math.max(0, Math.min(mapping.discreteValues.length - 1, idx))];
      }
      if (paramKey.startsWith('__')) {
        const fieldName = paramKey.slice(2);
        project.updateGPULayerContent(layer.id, { [fieldName]: next } as any);
      } else {
        project.updateGPULayerParams(layer.id, { [paramKey]: next });
      }
      return;
    }

    // Shader uniforms: map:shader:<paramName>
    // Writes through to layer.source.shaderValues[paramName] — same path
    // MediaTray's slider uses. The shader engine reads shaderValues each
    // frame so changes show up immediately on the rendered output.
    if (contentType === 'shader') {
      if (!layer.source?.shaderValues) return;
      const paramName = matchControlKey(names.slice(2).join(':'), layer.source.shaderValues);
      if (!paramName) return;
      project.setLayerSource(layer.id, {
        ...layer.source,
        shaderValues: { ...layer.source.shaderValues, [paramName]: value },
      }, LIVE);
      return;
    }

    // Plugin params: map:plugin:<paramKey>
    // Updates the selected layer's source.effectSource — same path the
    // PluginLayerPanel uses for its sliders/toggles. By this point the
    // earlier branches have already narrowed mapping.mode away from
    // 'toggle' (that flow returns above), so we only need to handle
    // continuous and discrete-select values here. A MediaPipe binding
    // that wants toggle-style behaviour should use binding mode='latch'
    // which dispatches a flipping 0/1.
    if (contentType === 'plugin') {
      // A layer from an add-on this build leaves out keeps its settings.
      if (!layer.source?.effectSource || missingAddon(layer.source.effectSource.effectType)) return;
      const paramKey = matchControlKey(names.slice(2).join(':'), layer.source.effectSource);
      if (!paramKey) return;
      if (mapping.mode === 'toggle' && value <= 0) return;
      const next = this.resolvePluginParamValue(layer.source.effectSource, paramKey, value, mapping);
      project.setLayerSource(layer.id, {
        ...layer.source,
        effectSource: { ...layer.source.effectSource, [paramKey]: next } as any,
      }, LIVE);
      return;
    }

    // Continuous value
    if (contentType === 'splat') {
      project.updateSplatContent(layer.id, { [matchControlKey(exactProperty, layer.splatContent)]: value });
    } else if (contentType === 'model3d') {
      // Handle nested properties (echo.count, camera.distance, audio.scaleResponse, etc.)
      if (exactProperty.includes('.')) {
        const dotParts = exactProperty.split('.');
        const parent = matchControlKey(dotParts[0], layer.model3dContent);
        const currentParent = (layer.model3dContent as any)?.[parent] || {};
        const child = matchControlKey(dotParts[1], currentParent);
        project.updateModel3DContent(layer.id, { [parent]: { ...currentParent, [child]: value } } as any);
      } else {
        project.updateModel3DContent(layer.id, { [matchControlKey(exactProperty, layer.model3dContent)]: value } as any);
      }
    }
  }

  private dispatchVJ(parts: string[], value: number, mapping: MidiMapping, bank: 'A' | 'B' = 'A', inputId?: string, names: string[] = parts) {
    // parts: ['vj' | 'vj-b', layerIndex|'master'|'crossfader'|..., property, ...]
    const layerPart = parts[1];
    const property = parts[2];
    if (layerPart === 'group') {
      if (!Number.isFinite(value)) return;
      let written: string;
      try { written = decodeURIComponent(names[2]); } catch { return; }
      const groups = get(vjClipLauncher).groups ?? [];
      const group = groups.find(group => group.id === written)
        ?? groups.find(group => group.id.toLowerCase() === written.toLowerCase());
      if (!group) return;
      const id = group.id;
      if (parts[3] === 'level') vjClipLauncher.updateGroup(id, { opacity: Math.max(0, Math.min(1, value)) });
      else if (parts[3] === 'column' && value > 0 && /^\d+$/.test(parts[4] ?? '')) vjClipLauncher.triggerColumn(Number(parts[4]), bank, id);
      else if (parts[3] === 'fx') {
        // Paths arrive lowercased; effect ids may not be.
        const effect = group.effects.find(effect => effect.id.toLowerCase() === parts[4]);
        if (!effect) return;
        const key = parts[5];
        if (key === 'mix') vjClipLauncher.updateGroupEffect(id, effect.id, { opacity: Math.max(0, Math.min(1, value)) });
        else if (key === 'enabled') vjClipLauncher.updateGroupEffect(id, effect.id, { enabled: value >= 0.5 });
        else if (key === 'param') {
          const schema = effectParamLabels[effect.type] ?? {};
          const param = Object.keys(schema).find(key => key.toLowerCase() === parts[6]);
          const meta = param ? schema[param] : undefined;
          if (meta && param) vjClipLauncher.updateGroupEffect(id, effect.id, { params: { [param]: Math.max(meta.min, Math.min(meta.max, value)) } });
        }
      }
      return;
    }

    if (parts[1] === 'tempo' && ['nudge-up', 'nudge-down', 'resync'].includes(parts[2])) {
      if (parts[2] === 'resync') { if (value > 0) resyncLaunchClock(); }
      else setTempoNudgeInput(inputId ?? `path:${parts.join(':')}`, value > 0 ? (parts[2] === 'nudge-up' ? 1 : -1) : 0);
      return;
    }


    // VJ Mode toggle: vj:mode. Rising edge enters/leaves the full VJ
    // workspace so controller users can return to regular mapping mode
    // without reaching for the UI.
    if (layerPart === 'mode' && bank === 'A') {
      if (value > 0) {
        // Switches the view only: a live set keeps playing in the background
        // (End Perform set in the Outputs menu stops it).
        const state = get(vjClipLauncher);
        const enable = !state.isOpen;
        vjClipLauncher.setOpen(enable);
        if (enable && !state.isLive) vjClipLauncher.setLive(true);
      }
      return;
    }

    // Tap tempo: vj:tap. Same as the TAP button (rising edge only).
    if (layerPart === 'tap' && bank === 'A') {
      if (value > 0) audioStore.tapTempo();
      return;
    }

    // Output recording toggle: vj:rec. Rising edge starts / stops the same
    // recorder as the VJ header REC button.
    if (layerPart === 'rec' && bank === 'A') {
      if (value > 0) window.dispatchEvent(new CustomEvent('midi-vj-rec'));
      return;
    }

    if (layerPart === 'master') {
      if (property === 'audiovolume') nativeAudioMaster.update(v => ({ ...v, volume: Math.max(0, Math.min(1, value)) }));
      if (property === 'audiomute' && value > 0) nativeAudioMaster.update(v => ({ ...v, muted: !v.muted }));
      if (property === 'opacity') {
        vjClipLauncher.setMasterOpacity(value);
      }
      return;
    }

    // ===== Crossfader controls (always Bank-A scope, ignored under vj-b) =====
    // The fader / transition / cut-A/B are global — they don't belong to one
    // bank. Under vj-b: prefix we silently no-op so users can still route
    // these via the canonical vj:crossfader:* paths.
    if (layerPart === 'crossfader' && bank === 'A') {
      switch (property) {
        case 'enabled':
          // Toggle on rising edge; treat any non-zero as "press"
          if (value > 0) {
            const cur = get(vjClipLauncher).crossfaderEnabled;
            vjClipLauncher.setCrossfaderEnabled(!cur);
          }
          return;
        case 'value':
          // Continuous fader — accepts mapped 0..1
          vjClipLauncher.setCrossfaderValue(value);
          return;
        case 'transition': {
          // Discrete: cycles through transition list using mapping.discreteValues
          // (defined on the data-midi-discrete dropdown). Falls back to numeric
          // index → name lookup if no discreteValues provided.
          const transitions = ['dissolve','wipe','rgb-split','cube','shatter','halftone','glitch','liquid','strobe','slide'] as const;
          if (mapping.discreteValues && mapping.discreteValues.length > 0) {
            const idx = Math.round(value);
            const name = mapping.discreteValues[Math.min(idx, mapping.discreteValues.length - 1)];
            if (typeof name === 'string') vjClipLauncher.setCrossfaderTransition(name as any);
          } else {
            const idx = Math.max(0, Math.min(transitions.length - 1, Math.round(value)));
            vjClipLauncher.setCrossfaderTransition(transitions[idx]);
          }
          return;
        }
        case 'curve': {
          const curves = ['linear','constant-power','sharp-cut'] as const;
          if (mapping.discreteValues && mapping.discreteValues.length > 0) {
            const idx = Math.round(value);
            const name = mapping.discreteValues[Math.min(idx, mapping.discreteValues.length - 1)];
            if (typeof name === 'string') vjClipLauncher.setCrossfaderCurve(name as any);
          } else {
            const idx = Math.max(0, Math.min(curves.length - 1, Math.round(value)));
            vjClipLauncher.setCrossfaderCurve(curves[idx]);
          }
          return;
        }
        case 'blendmode': {
          const modes = ['normal','multiply','screen','add','difference','darken','lighten','overlay','exclusion'] as const;
          if (mapping.discreteValues && mapping.discreteValues.length > 0) {
            const idx = Math.round(value);
            const name = mapping.discreteValues[Math.min(idx, mapping.discreteValues.length - 1)];
            if (typeof name === 'string') vjClipLauncher.setCrossfaderBlendMode(name as any);
          } else {
            const idx = Math.max(0, Math.min(modes.length - 1, Math.round(value)));
            vjClipLauncher.setCrossfaderBlendMode(modes[idx]);
          }
          return;
        }
        case 'cut-a':
          if (value > 0) vjClipLauncher.cutToA();
          return;
        case 'cut-b':
          if (value > 0) vjClipLauncher.cutToB();
          return;
      }
      return;
    }

    // VJ Block switching: vj:block:<index>  (also valid as vj-b:block:<index>)
    if (layerPart === 'block') {
      const blockIdx = parseInt(parts[2], 10);
      if (!isNaN(blockIdx) && value > 0) {
        const state = get(vjClipLauncher);
        if (blockIdx >= 0 && blockIdx < state.blocks.length) {
          vjClipLauncher.setActiveBlock(state.blocks[blockIdx].id);
        }
      }
      return;
    }

    // VJ Column triggering: vj:column:<index>  → fires on the chosen bank
    if (layerPart === 'column') {
      const colIdx = parseInt(parts[2], 10);
      if (!isNaN(colIdx) && value > 0) {
        vjClipLauncher.triggerColumn(colIdx, bank);
      }
      return;
    }

    // VJ Stage preset: vj:stage:<index>  (always Bank A — ignored under vj-b)
    if (layerPart === 'stage' && bank === 'A') {
      const presetIdx = parseInt(parts[2], 10);
      if (!isNaN(presetIdx) && value > 0) {
        window.dispatchEvent(new CustomEvent('midi-stage-preset', { detail: { index: presetIdx } }));
      }
      return;
    }

    // VJ Stop all: vj:stopall (sweeps both banks regardless of scope — store-side stopAll handles this)
    if (layerPart === 'stage-effect' && bank === 'A') {
      const effectId = parts[2];
      const action = parts[3];
      if (effectId && action === 'hold') {
        window.dispatchEvent(new CustomEvent('vj-stage-effect-hold', {
          detail: { effectId, pressed: value > 0, value },
        }));
      }
      return;
    }

    if (layerPart === 'led-effect' && bank === 'A') {
      const effectId = parts[2];
      const action = parts[3];
      if (effectId && (action === 'hold' || action === 'toggle')) {
        window.dispatchEvent(new CustomEvent('vj-led-effect-control', {
          detail: { effectId, action, pressed: value > 0, value },
        }));
      }
      return;
    }

    // Master tempo: vj:tempo — a DAW or timeline source telling us the BPM.
    // Writes the manual override, which is what the quantizer falls back to
    // when no Link session is running; a live Link session still outranks it,
    // because a real session phase beats a number sent over UDP.
    if (layerPart === 'tempo' && bank === 'A') {
      if (Number.isFinite(value) && value > 0) audioStore.setManualBPM(value);
      return;
    }

    // Flux pad and RND in the VJ panel: vj:flux:rnd | on | x | y | mix.
    // The panel owns the Flux state, so the router just forwards.
    if (layerPart === 'flux' && bank === 'A') {
      window.dispatchEvent(new CustomEvent('vj-flux', { detail: { action: property, value } }));
      return;
    }

    if (layerPart === 'stopall') {
      // Rows a show takeover is showing keep playing until it hands them back.
      if (value > 0) vjClipLauncher.stopAllKeepingTakeover();
      return;
    }

    // VJ launch quantization: vj:quantize  (always Bank-A scope — global)
    if (layerPart === 'quantize' && bank === 'A') {
      const grids = ['off', '1/4', '1/2', '1bar', '2bar', '4bar'] as const;
      if (mapping.discreteValues && mapping.discreteValues.length > 0) {
        const idx = Math.round(value);
        const name = mapping.discreteValues[Math.min(idx, mapping.discreteValues.length - 1)];
        if (typeof name === 'string') vjClipLauncher.setQuantization(name as any);
      } else {
        const idx = Math.max(0, Math.min(grids.length - 1, Math.round(value)));
        vjClipLauncher.setQuantization(grids[idx]);
      }
      return;
    }

    // VJ cancel-all queued triggers: vj:quantize-clear
    if (layerPart === 'quantize-clear' && bank === 'A') {
      if (value > 0) vjClipLauncher.clearPendingTriggers();
      return;
    }

    // VJ Macros — component-local state, dispatch via DOM event (legacy
    // GeoMesh macros macro1/macro2; kept for backward-compat with old
    // saved MIDI mappings).
    if (layerPart === 'macro1' || layerPart === 'macro2') {
      const macroNum = layerPart === 'macro1' ? 1 : 2;
      window.dispatchEvent(new CustomEvent('midi-vj-macro', { detail: { macro: macroNum, value } }));
      return;
    }

    // VJ general-purpose macros — vj:macro:<n>:value where n is 1..8.
    // Routes to the macro store, which then walks destinations and writes
    // through to N parameters at once. Macros are GLOBAL — both vj: and
    // vj-b: scopes route to the same set so users can save mappings on
    // either scope and have them work.
    // Uses a registered callback to avoid an import cycle (macros.ts
    // imports midiRouter, so midiRouter can't import macros directly).
    if (layerPart === 'macro') {
      const macroIdx = parseInt(parts[2], 10);
      const sub = parts[3];
      if (!isNaN(macroIdx) && macroIdx >= 1 && macroIdx <= 8 && sub === 'value' && _macroValueSetter) {
        _macroValueSetter(`macro-${macroIdx}`, value);
      }
      return;
    }

    // VJ snapshot recall — vj:snapshot:<n> where n is 1..16. Note trigger
    // (recalls on rising edge). Uses the registered callback pattern, same
    // as macros. Snapshots are GLOBAL — both scopes work.
    if (layerPart === 'snapshot') {
      const snapIdx = parseInt(parts[2], 10);
      if (!isNaN(snapIdx) && snapIdx >= 1 && snapIdx <= 16 && value > 0 && _snapshotRecaller) {
        _snapshotRecaller(snapIdx - 1); // store is 0-indexed
      }
      return;
    }

    // VJ effect parameters — vj:fx:<effectId>:<paramName>
    // The data-midi-path doesn't encode WHERE the effect lives
    // (composition vs per-layer vs per-clip), so we update everywhere
    // an effect with this id is found. updateCompositionEffectParams
    // and updateLayerEffectParams both no-op when the id doesn't
    // match anything, so the redundant calls are cheap. Clip-level
    // effects need layer + column to address and aren't covered here
    // — bind those via per-clip UI for now.
    if (layerPart === 'fx') {
      const effectId = parts[2];
      const paramName = parts[3];
      if (!effectId || !paramName) return;
      // Paths arrive lowercased; effect ids and camelCase param keys don't.
      const resolve = (effects: Effect[]) => resolveEffectParam(effects, effectId, paramName, effectParamLabels);
      const state = get(vjClipLauncher);
      const composition = resolve(state.compositionEffects);
      if (composition) {
        const clamped = clampToSchema(state.compositionEffects, composition, value, effectParamLabels);
        vjClipLauncher.updateCompositionEffectParams(composition.id, { [composition.key]: clamped });
      }
      const layerStates = bank === 'B' ? state.bankBLayerStates : state.layerStates;
      for (let i = 0; i < layerStates.length; i++) {
        const target = resolve(layerStates[i].effects);
        if (!target) continue;
        const clamped = clampToSchema(layerStates[i].effects, target, value, effectParamLabels);
        vjClipLauncher.updateLayerEffectParams(i, target.id, { [target.key]: clamped }, bank);
      }
      return;
    }

    const layerIndex = parseInt(layerPart, 10);
    if (isNaN(layerIndex)) return;

    // Per-layer mutators all take the bank parameter so the same router
    // dispatches Bank A AND Bank B from the parallel paths.
    switch (property) {
      case 'opacity':
        vjClipLauncher.setLayerOpacity(layerIndex, value, bank);
        break;
      case 'blend':
        // Button stepping: vj:<layer>:blend:next | prev
        if (parts[3] === 'next' || parts[3] === 'prev') {
          if (value <= 0) break;
          const st = get(vjClipLauncher);
          const ls = bank === 'B' ? st.bankBLayerStates : st.layerStates;
          const cur = (ls[layerIndex]?.blendMode ?? 'normal') as BlendMode;
          const i = BLEND_MODE_ORDER.indexOf(cur);
          const n = BLEND_MODE_ORDER.length;
          // A legacy/unknown blend string has no position to step from, so enter
          // the list at an end instead of pretending it sits at index 0.
          const next = i < 0
            ? BLEND_MODE_ORDER[parts[3] === 'next' ? 0 : n - 1]
            : BLEND_MODE_ORDER[(i + (parts[3] === 'next' ? 1 : -1) + n) % n];
          vjClipLauncher.setLayerBlendMode(layerIndex, next, bank);
          break;
        }
        if (mapping.discreteValues) {
          const idx = Math.round(value);
          const blendVal = mapping.discreteValues[Math.min(idx, mapping.discreteValues.length - 1)];
          vjClipLauncher.setLayerBlendMode(layerIndex, blendVal as BlendMode, bank);
        }
        break;
      case 'audiovolume':
      case 'audiopan':
        vjClipLauncher.setLayerAudio(layerIndex, { [property === 'audiovolume' ? 'audioVolume' : 'audioPan']: value }, bank);
        break;
      case 'autopilot':
        if (value > 0) vjClipLauncher.toggleLayerAutopilot(layerIndex, bank);
        break;
      case 'solo':
        if (value > 0) vjClipLauncher.toggleLayerSolo(layerIndex, bank);
        break;
      case 'mute':
        if (value > 0) vjClipLauncher.toggleLayerMute(layerIndex, bank);
        break;
      case 'stop':
        // Same as the layer strip's ■ button: clears the row on this deck only.
        if (value > 0) vjClipLauncher.stopLayer(layerIndex, bank);
        break;
      case 'shader': {
        // parts: ['vj', '0', 'shader', 'speed']
        const st = get(vjClipLauncher);
        const activeShader = (bank === 'B' ? st.bankBLayerStates : st.layerStates)[layerIndex]?.activeClip;
        const shaderParam = names[3] ? matchControlKey(names[3], activeShader?.shaderValues) : '';
        if (shaderParam) {
          vjClipLauncher.updateActiveClipShaderValue(layerIndex, shaderParam, value, bank);
          // Update the modulation engine's base value too — otherwise
          // a modulated shader param has its slider value overwritten
          // on the next applyModulations() tick (modulation reads from
          // baseValues, not from shaderValues). Mirrors what the UI
          // slider's setShaderParamValue does in VJModePanel.
          setModulationBase(layerIndex, shaderParam, value, bank);
        }
        break;
      }
      case 'splat': {
        const st = get(vjClipLauncher);
        const activeSplat = (bank === 'B' ? st.bankBLayerStates : st.layerStates)[layerIndex]?.activeClip;
        const splatProp = names[3] ? matchControlKey(names[3], (activeSplat as any)?.splatContent) : '';
        if (splatProp) {
          vjClipLauncher.updateActiveClipSplatContent(layerIndex, { [splatProp]: value }, bank);
        }
        break;
      }
      case 'svg': {
        // parts: ['vj', '0', 'svg', 'extrudeDepth'] — the row's playing SVG clip.
        const st = get(vjClipLauncher);
        const activeSvg = (bank === 'B' ? st.bankBLayerStates : st.layerStates)[layerIndex]?.activeClip;
        if (activeSvg?.type !== 'svg') break;
        const patch = svgControlPatch(activeSvg.svgContent, names.slice(3).join(':'), value, mapping);
        if (patch) vjClipLauncher.updateActiveClipSVGContent(layerIndex, patch, bank);
        break;
      }
      case 'model3d': {
        const st = get(vjClipLauncher);
        const activeModel = (bank === 'B' ? st.bankBLayerStates : st.layerStates)[layerIndex]?.activeClip;
        const modelProp = names[3] ? matchControlKey(names[3], (activeModel as any)?.model3dContent) : '';
        if (modelProp) {
          vjClipLauncher.updateActiveClipModel3DContent(layerIndex, { [modelProp]: value } as any, bank);
        }
        break;
      }
      case 'js': {
        // parts: ['vj', '0', 'js', 'density'] — a p5.js / three.js page's
        // control on the layer's playing clip (the same call its slider makes).
        const st = get(vjClipLauncher);
        const clip = (bank === 'B' ? st.bankBLayerStates : st.layerStates)[layerIndex]?.activeClip;
        const js = clip?.jsAnimation;
        if (!js || !names[3]) break;
        const params = (js.params ?? []) as Array<{ name: string; type?: string; default?: unknown }>;
        const byName = Object.fromEntries(params.map((param) => [param.name, param]));
        const name = matchControlKey(names[3], byName, js.paramValues);
        const param = byName[name];
        let next: number | boolean | string = value;
        if (param?.type === 'boolean' || typeof param?.default === 'boolean') {
          if (mapping.mode === 'toggle') {
            if (value <= 0) break;
            next = !Boolean(js.paramValues?.[name] ?? param?.default);
          } else next = value >= 0.5;
        } else if (mapping.discreteValues && mapping.discreteValues.length > 0) {
          next = mapping.discreteValues[Math.max(0, Math.min(mapping.discreteValues.length - 1, Math.round(value)))];
        }
        vjClipLauncher.updateActiveClipJSAnimationParam(layerIndex, name, next, bank);
        break;
      }
      case 'video': {
        const action = parts[3];
        const state = get(vjClipLauncher);
        const layerStates = bank === 'B' ? state.bankBLayerStates : state.layerStates;
        const clip = layerStates[layerIndex]?.activeClip;
        const video = clip?.type === 'video' ? clip.videoElement : undefined;
        if (!clip || clip.type !== 'video') break;
        if (action === 'audiovolume' || action === 'audiopan') {
          vjClipLauncher.updateActiveClipVideoProps(layerIndex, { [action === 'audiovolume' ? 'audioVolume' : 'audioPan']: value }, bank);
          break;
        }
        if (action === 'audio' || action === 'audiomute') {
          if (value > 0) vjClipLauncher.updateActiveClipVideoProps(layerIndex, action === 'audio'
            ? { audioPlayback: clip.audioPlayback === false } : { audioMuted: !clip.audioMuted }, bank);
          break;
        }
        const scratchKey = `${bank}:${layerIndex}`;
        if (['cue', 'cue-set', 'cue-clear'].includes(action)) {
          if (value <= 0 || !/^[0-7]$/.test(parts[4] ?? '')) break;
          const cueIndex = Number(parts[4]);
          if (action === 'cue') {
            videoScratch.cancel(scratchKey);
            vjClipLauncher.pressCuePoint(layerIndex, cueIndex, bank);
          } else vjClipLauncher.setActiveClipCuePoint(layerIndex, cueIndex,
            action === 'cue-clear' ? null : predictNativePlayheadSeconds(clip), bank);
          break;
        }
        if (action === 'scratch') {
          if (mapping.mode === 'absolute') {
            observeVideoScratch();
            videoScratch.seek(scratchKey, value);
          }
          break;
        }

        const trimStart = Math.max(0, Math.min(1, clip.trimStart ?? 0));
        const trimEnd = Math.max(trimStart, Math.min(1, clip.trimEnd ?? 1));
        const duration = Number(clip.durationSeconds ?? video?.duration);
        const startTime = Number.isFinite(duration) ? duration * trimStart : 0;

        if (action === 'play' && value > 0) {
          videoScratch.cancel(scratchKey);
          const shouldPlay = clip.isPlaying === false;
          vjClipLauncher.updateActiveClipVideoProps(layerIndex, { isPlaying: shouldPlay,
            _nativePlaybackTimeSeconds: predictNativePlayheadSeconds(clip),
            _nativePlaybackUpdatedAtMs: performance.now() }, bank);
          if (shouldPlay && clip.audioPlayback) void video?.play().catch(() => undefined);
          else video?.pause();
        } else if (action === 'restart' && value > 0) {
          videoScratch.cancel(scratchKey);
          vjClipLauncher.updateActiveClipVideoProps(layerIndex, {
            isPlaying: true, ...buildNativeAnchor(clip, startTime),
          }, bank);
          if (clip.audioPlayback && video) {
            video.currentTime = startTime;
            void video.play().catch(() => undefined);
          }
        } else if (action === 'mirror' && value > 0) {
          vjClipLauncher.updateActiveClipVideoProps(layerIndex, { mirrorX: !clip.mirrorX }, bank);
        } else if (action === 'position') {
          // Position drives the NATIVE transport, not the DOM element. Writing
          // videoElement.currentTime alone moved a clock nothing renders from,
          // which is why an external timeline appeared to be ignored.
          const normalized = Math.max(0, Math.min(1, value));
          const sourcePosition = trimStart + normalized * (trimEnd - trimStart);
          if (Number.isFinite(duration)) {
            vjClipLauncher.syncActiveClipPosition(layerIndex, duration * sourcePosition, bank);
          }
        }
        break;
      }
      case 'plugin': {
        const paramKey = parts.slice(3).join(':');
        if (!paramKey) break;
        if (mapping.mode === 'toggle' && value <= 0) break;
        const state = get(vjClipLauncher);
        const layerStates = bank === 'B' ? state.bankBLayerStates : state.layerStates;
        const grid = bank === 'B' ? state.bankBClipGrid : state.clipGrid;
        const layerState = layerStates[layerIndex];
        const clip = layerState?.activeClip;
        if (!clip?.effectSource || missingAddon(clip.effectSource.effectType)) break;
        let columnIndex = layerState.activeColumn;
        if (columnIndex === null || columnIndex === undefined) {
          const found = grid[layerIndex]?.findIndex(candidate => candidate?.id === clip.id) ?? -1;
          columnIndex = found >= 0 ? found : null;
        }
        if (columnIndex === null || columnIndex === undefined) break;
        const next = this.resolvePluginParamValue(clip.effectSource, paramKey, value, mapping);
        vjClipLauncher.updateClipEffectSource(layerIndex, columnIndex, {
          ...clip.effectSource,
          [paramKey]: next,
        }, bank);
        break;
      }
      case 'trigger': {
        const colIdx = parseInt(parts[3], 10);
        if (!isNaN(colIdx)) {
          if (value > 0) vjClipLauncher.triggerClip(layerIndex, colIdx, bank, inputId);
          else vjClipLauncher.releaseClip(layerIndex, colIdx, bank, inputId);
        }
        break;
      }
    }
  }

  private resolvePluginParamValue(effectSource: any, paramKey: string, value: number, mapping: MidiMapping): any {
    const manifest = effectSource?.effectType ? getPluginByEffectType(effectSource.effectType) : undefined;
    const def = manifest?.paramDefs.find(param => param.param === paramKey);

    if (mapping.mode === 'toggle') {
      return !((effectSource ?? {})[paramKey] ?? def?.default ?? false);
    }

    if (mapping.discreteValues && mapping.discreteValues.length > 0) {
      const idx = Math.max(0, Math.min(mapping.discreteValues.length - 1, Math.round(value)));
      const raw = mapping.discreteValues[idx];
      const option = def?.options?.find(opt => String(opt.value) === raw);
      return option ? option.value : raw;
    }

    if (def?.type === 'toggle') {
      return value >= 0.5;
    }

    return value;
  }

  private dispatchPerformer(parts: string[], value: number, mapping: MidiMapping, names: string[] = parts) {
    // parts: ['sv', sub, ...]
    const sub = parts[1];

    switch (sub) {
      case 'xfade':
        synthVisionStore.setXfade(value);
        break;
      case 'param': {
        // parts: ['sv', 'param', 'chaos'] OR ['sv', 'param', 'shader', 'p1'] OR ['sv', 'param', 'world', 'height']
        const paramSub = parts[2];
        if (paramSub === 'shader' && parts[3]) {
          // Route to currently focused shader's param
          const svState = get(synthVisionStore);
          const shIdx = svState.layers[svState.focus].sh;
          synthVisionStore.setShaderParam(shIdx, names[3], value);
        } else if (paramSub === 'world' && parts[3]) {
          // Route to currently focused world's param
          const svState = get(synthVisionStore);
          const wIdx = svState.layers[svState.focus].world;
          synthVisionStore.setWorldParam(wIdx, names[3], value);
        } else {
          synthVisionStore.setParam(names[2] as SVParamKey, value);
        }
        break;
      }
      case 'shader': {
        // parts: ['sv', 'shader', '0', 'tunnelR']
        const shIdx = parseInt(parts[2], 10);
        if (!isNaN(shIdx) && parts[3]) {
          synthVisionStore.setShaderParam(shIdx, names[3], value);
        }
        break;
      }
      case 'world': {
        // parts: ['sv', 'world', '3', 'height']
        const wIdx = parseInt(parts[2], 10);
        if (!isNaN(wIdx) && parts[3]) {
          synthVisionStore.setWorldParam(wIdx, names[3], value);
        }
        break;
      }
      case 'clip':
        // Note trigger: fire clip at index
        if (value > 0) {
          synthVisionStore.fireClip(parseInt(parts[2], 10));
        }
        break;
      case 'bpm':
        synthVisionStore.setBpm(value);
        break;
      case 'camopacity':
        synthVisionStore.setCamOpacity(value);
        break;
      case 'spacefx':
        // Momentary trigger
        if (value > 0) synthVisionStore.triggerSpaceFx();
        break;
      case 'focus':
        // Toggle A/B focus
        if (value > 0) synthVisionStore.toggleFocus();
        break;
      case 'blackout':
        if (value > 0) synthVisionStore.doBlackout();
        break;
      case 'pump':
        if (value > 0) synthVisionStore.doPump();
        break;
      case 'drift':
        if (value > 0) synthVisionStore.toggleDrift();
        break;
      case 'isf': {
        // parts: ['sv', 'isf', 'inputName']
        const svState = get(synthVisionStore);
        const assignedLayer = svState.assignedLayer;
        if (assignedLayer !== null && parts[2]) {
          vjClipLauncher.updateActiveClipShaderValue(assignedLayer, parts[2], value);
        }
        break;
      }
      case 'fx': {
        // parts: ['sv', 'fx', 'effectType', 'paramName']
        const svState = get(synthVisionStore);
        const fxLayer = svState.assignedLayer;
        if (fxLayer !== null && parts[2] && parts[3]) {
          const effects = get(vjClipLauncher).layerStates[fxLayer]?.effects ?? [];
          const effect = effects.find((e: any) => e.type === parts[2]);
          if (effect) {
            vjClipLauncher.updateLayerEffectParams(fxLayer, effect.id, { [parts[3]]: value });
          }
        }
        break;
      }
    }
  }
}

export const midiRouter = new MidiRouter();

setLearnClipResolver((path) => playingClipIdFor(normalizeControlPath(path), get(vjClipLauncher)));
