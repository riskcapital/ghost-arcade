import { get } from 'svelte/store';
import { showTimeline } from '../../stores/showTimeline';
import { keyframeTimeline } from '../../stores/keyframeTimeline';
import { cueList, type CueAction, type CueActionKind } from '../../show/cueList';
import { lyricClips, parseLrc, parsePlainLyrics, parseSubtitles, type LyricLine } from '../../show/lyrics/lyricsImport';
import { MAP_BLOCKS_LOOKS, defaultClipTimingForBehavior, mapBlocksLookContent } from '../../forge/mapBlocks';
import { discoverKeyframeableParams } from '../../keyframes/paramDiscovery';
import type { ShowClipMedia, ShowLayerClip } from '../../types';
import { journal } from '../mcpJournal';
import type { McpToolResult } from '../mcpTools';
import { isfSourceFor } from './layersMcp';
import { UNKNOWN_LAYER, fail, finite, inRange, isObj, layerById, ok, oneStep } from './common';

/**
 * The show Timeline for AI clients: rows for mapping layers, clips on them
 * (ISF shaders, Map Blocks looks, lyric lines, text), fades, keyframes,
 * cues and the transport.
 *
 * Timeline and keyframe edits are one project undo step per call (the
 * Timeline records its own steps; oneStep folds them). The cue list is not
 * in the project history, so cue edits go on the agent journal.
 */

export const TIMELINE_TOOL_NAMES = ['get_timeline', 'edit_timeline'] as const;

const MAX_SECONDS = 6 * 3600;
const EASINGS = ['linear', 'ease-in', 'ease-out', 'ease-in-out', 'step', 'sine', 'exponential', 'bounce', 'elastic'] as const;
/** Cue actions an agent may add: playback, levels and the Timeline, not projector power or takeovers. */
const CUE_KINDS: readonly CueActionKind[] = ['snapshot', 'vjClip', 'vjColumn', 'vjStopAll', 'blackout', 'layerOpacity', 'param', 'timeline'];

// ── get_timeline ────────────────────────────────────────────────────────

function getTimeline(input: Record<string, unknown>): McpToolResult {
  const s = get(showTimeline);
  const withKeys = input.includeKeyframes === true;
  const cues = get(cueList);
  return ok({
    transport: { playing: s.isPlaying, time: Math.round(s.currentTime * 100) / 100, duration: s.duration, loop: s.loop },
    tracks: s.layerTracks.map((t) => ({
      id: t.id, layerId: t.layerId, layer: t.layerName, muted: t.muted, locked: t.locked,
      clips: t.clips.map((c) => ({
        id: c.id, kind: c.media.kind, name: c.media.name, start: c.startTime, duration: c.duration,
        fadeIn: c.fadeIn, fadeOut: c.fadeOut, ...(c.media.text ? { text: c.media.text } : {}),
      })),
    })),
    audio: (s.audioTracks ?? []).map((a) => ({ id: a.id, name: a.name, start: a.startTime, duration: a.duration })),
    sections: s.sections,
    ...(withKeys ? { keyframes: keyframeTimeline.exportAll() } : {}),
    cues: cues.cues.map((c) => ({ id: c.id, number: c.number, name: c.name, actions: c.actions.map((a) => a.kind), timecode: c.timecode })),
  });
}

// ── edit_timeline ───────────────────────────────────────────────────────

function track(trackId: unknown) {
  return get(showTimeline).layerTracks.find((t) => t.id === trackId) ?? null;
}

function clipTimes(input: Record<string, unknown>, errors: string[]) {
  const e1 = inRange('start', input.start, 0, MAX_SECONDS);
  if (e1) errors.push(e1);
  if (input.duration !== undefined) { const e = inRange('duration', input.duration, 0.1, MAX_SECONDS); if (e) errors.push(e); }
  for (const k of ['fadeIn', 'fadeOut'] as const) if (input[k] !== undefined) { const e = inRange(k, input[k], 0, 600); if (e) errors.push(e); }
}

async function clipMedia(input: Record<string, unknown>, layerType: string): Promise<ShowClipMedia | string> {
  const m = isObj(input.media) ? input.media : {};
  switch (m.kind) {
    case 'shader': {
      if (layerType !== 'media' && layerType !== 'group') return 'shader clips go on a media layer\'s row';
      const made = await isfSourceFor(String(m.ref ?? ''), isObj(m.params) ? m.params : {});
      if (!made.source) return made.error ?? 'Could not load the shader.';
      if (made.rejected) return `Some values do not fit this shader: ${JSON.stringify(made.rejected)}`;
      return { kind: 'shader', name: made.source.name, src: made.source.src, shaderCode: made.source.shaderCode, shaderValues: made.source.shaderValues } as ShowClipMedia;
    }
    case 'map-blocks': {
      if (layerType !== 'map-blocks') return 'Map Blocks clips go on a map-blocks layer\'s row';
      const lookId = String(m.look ?? '');
      if (!MAP_BLOCKS_LOOKS.some((l) => l.id === lookId)) return `No Map Blocks look "${lookId}" (list_media_library kind=map-blocks).`;
      const content = mapBlocksLookContent(lookId);
      return {
        kind: 'map-blocks', name: MAP_BLOCKS_LOOKS.find((l) => l.id === lookId)!.label, src: `map-blocks://${lookId}`,
        mapBlocksContent: content, mapBlocksLookId: lookId, mapBlocksTiming: defaultClipTimingForBehavior(content.behavior),
      } as ShowClipMedia;
    }
    case 'text': {
      if (layerType !== 'text') return 'text clips go on a text layer\'s row';
      const text = String(m.text ?? '').trim();
      if (!text || text.length > 400) return 'media.text must be 1..400 characters';
      return { kind: 'text', name: text.slice(0, 40), src: '', text } as ShowClipMedia;
    }
    default:
      return 'media.kind must be shader, map-blocks or text (lyrics: action add_lyrics).';
  }
}

function readLyrics(input: Record<string, unknown>): LyricLine[] | string {
  if (Array.isArray(input.lines)) {
    const out: LyricLine[] = [];
    for (const [i, l] of input.lines.entries()) {
      if (!isObj(l) || typeof l.text !== 'string' || !finite(l.start)) return `lines[${i}] must be { text, start, end? } in seconds`;
      const end = finite(l.end) ? l.end : l.start + 3;
      if (end <= l.start) return `lines[${i}].end must be after start`;
      out.push({ text: l.text.slice(0, 200), start: l.start, end });
    }
    return out;
  }
  const text = typeof input.lrc === 'string' ? input.lrc : '';
  if (!text.trim()) return 'give lrc (LRC, SRT or plain lines) or lines: [{ text, start, end }]';
  if (text.length > 200_000) return 'lrc is too long';
  if (/-->/.test(text)) return parseSubtitles(text);
  if (/^\s*\[\d{1,3}:\d{1,2}/m.test(text)) return parseLrc(text);
  const start = finite(input.start) ? input.start : 0;
  const length = finite(input.duration) ? input.duration : 60;
  return parsePlainLyrics(text, start, length);
}

async function editTimeline(input: Record<string, unknown>): Promise<McpToolResult> {
  const action = String(input.action ?? '');
  switch (action) {
    case 'add_track': {
      const layer = layerById(input.layerId);
      if (!layer) return fail(UNKNOWN_LAYER);
      let id = '';
      oneStep(() => { id = showTimeline.addLayerTrack(layer); });
      return id ? ok({ trackId: id, layerId: layer.id }) : fail('The Timeline did not add a row for that layer.');
    }

    case 'remove_track': {
      const t = track(input.trackId);
      if (!t) return fail('Unknown trackId (get_timeline).');
      oneStep(() => showTimeline.removeLayerTrack(t.id));
      return ok({ removed: t.id });
    }

    case 'add_clip': {
      const t = track(input.trackId);
      if (!t) return fail('Unknown trackId (get_timeline).');
      if (t.locked) return fail('That row is locked.');
      const layer = layerById(t.layerId);
      if (!layer) return fail('That row\'s layer is gone.');
      const errors: string[] = [];
      clipTimes(input, errors);
      if (errors.length) return fail('No clip was added.', errors);
      const media = await clipMedia(input, layer.type);
      if (typeof media === 'string') return fail(media);
      let id: string | null = null;
      oneStep(() => {
        id = showTimeline.addLayerClip(t.id, media, input.start as number, {
          ...(finite(input.duration) ? { duration: input.duration } : {}),
          ...(finite(input.fadeIn) ? { fadeIn: input.fadeIn } : {}),
          ...(finite(input.fadeOut) ? { fadeOut: input.fadeOut } : {}),
          ...(input.endBehaviour === 'loop' || input.endBehaviour === 'hold' || input.endBehaviour === 'stop' ? { endBehaviour: input.endBehaviour } : {}),
        });
      });
      return id ? ok({ clipId: id, trackId: t.id, kind: media.kind }) : fail('The Timeline did not take the clip.');
    }

    case 'add_lyrics': {
      const t = track(input.trackId);
      if (!t) return fail('Unknown trackId (get_timeline).');
      if (layerById(t.layerId)?.type !== 'text') return fail('Lyrics go on a Text layer\'s row: create_layer type text, then add_track.');
      const lines = readLyrics(input);
      if (typeof lines === 'string') return fail(lines);
      if (!lines.length) return fail('No lyric lines were found.');
      if (lines.some((l) => l.start < 0 || l.end > MAX_SECONDS)) return fail('Lyric times must be inside 0..6 hours.');
      let ids: string[] = [];
      oneStep(() => { ids = showTimeline.placeTextClips(t.id, lyricClips(lines, { spreadUntimed: true })); });
      return ids.length ? ok({ trackId: t.id, lines: ids.length, clipIds: ids }) : fail('The Timeline did not take the lyric lines.');
    }

    case 'update_clip': {
      const found = get(showTimeline).layerTracks.flatMap((tr) => tr.clips).find((c) => c.id === input.clipId);
      if (!found) return fail('Unknown clipId (get_timeline).');
      const errors: string[] = [];
      const patch: Partial<ShowLayerClip> = {};
      if (input.duration !== undefined) { const e = inRange('duration', input.duration, 0.1, MAX_SECONDS); if (e) errors.push(e); else patch.duration = input.duration as number; }
      for (const k of ['fadeIn', 'fadeOut'] as const) if (input[k] !== undefined) { const e = inRange(k, input[k], 0, 600); if (e) errors.push(e); else patch[k] = input[k] as number; }
      if (input.opacity !== undefined) { const e = inRange('opacity', input.opacity, 0, 1); if (e) errors.push(e); else patch.opacity = input.opacity as number; }
      if (input.start !== undefined) { const e = inRange('start', input.start, 0, MAX_SECONDS); if (e) errors.push(e); }
      if (errors.length) return fail('The clip was not changed.', errors);
      oneStep(() => {
        if (Object.keys(patch).length) showTimeline.updateLayerClip(found.id, patch, { discrete: true });
        if (finite(input.start)) showTimeline.moveLayerClip(found.id, input.start);
      });
      return ok({ clipId: found.id, changed: [...Object.keys(patch), ...(finite(input.start) ? ['start'] : [])] });
    }

    case 'remove_clip': {
      const ids = (Array.isArray(input.clipIds) ? input.clipIds : [input.clipId]).map(String);
      const all = new Set(get(showTimeline).layerTracks.flatMap((tr) => tr.clips.map((c) => c.id)));
      const missing = ids.filter((id) => !all.has(id));
      if (!ids.length || missing.length) return fail('Unknown clipId (get_timeline).', missing);
      oneStep(() => showTimeline.removeLayerClips(ids));
      return ok({ removed: ids });
    }

    case 'set_keyframe':
    case 'remove_keyframe': {
      const layer = layerById(input.layerId);
      if (!layer) return fail(UNKNOWN_LAYER);
      const key = String(input.param ?? '');
      const param = discoverKeyframeableParams(layer).find((p) => p.key === key);
      if (!param) return fail(`"${key}" is not a keyframeable param of this layer.`, discoverKeyframeableParams(layer).slice(0, 60).map((p) => p.key));
      const e = inRange('time', input.time, 0, MAX_SECONDS);
      if (e) return fail(e);
      if (action === 'remove_keyframe') {
        oneStep(() => keyframeTimeline.removeKeyframe(layer.id, key, input.time as number));
        return ok({ layerId: layer.id, param: key, removed: input.time });
      }
      const p = param as unknown as { min?: number; max?: number; type?: string; label?: string };
      const value = input.value;
      if (p.type === 'boolean') { if (typeof value !== 'boolean') return fail('value must be true or false'); }
      else {
        const ev = inRange('value', value, finite(p.min) ? p.min : -1e9, finite(p.max) ? p.max : 1e9);
        if (ev) return fail(ev);
      }
      const easing = input.easing ?? 'linear';
      if (!EASINGS.includes(easing as never)) return fail(`easing must be one of ${EASINGS.join(', ')}`);
      oneStep(() => keyframeTimeline.addKeyframe(layer.id, key, input.time as number, value as number | boolean, easing as never, p.label, p.type === 'boolean' ? 'boolean' : 'number'));
      return ok({ layerId: layer.id, param: key, time: input.time, value, easing });
    }

    case 'transport': {
      const op = String(input.op ?? '');
      if (op === 'play') showTimeline.play();
      else if (op === 'pause') showTimeline.pause();
      else if (op === 'stop') showTimeline.stop();
      else if (op === 'seek') { const e = inRange('seconds', input.seconds, 0, MAX_SECONDS); if (e) return fail(e); showTimeline.seek(input.seconds as number); }
      else if (op === 'loop') showTimeline.setLoop(input.on !== false);
      else return fail('op must be play, pause, stop, seek or loop.');
      const s = get(showTimeline);
      return ok({ playing: s.isPlaying, time: s.currentTime, loop: s.loop });
    }

    case 'add_cue': {
      const actions = Array.isArray(input.cueActions) ? input.cueActions : [];
      for (const [i, a] of actions.entries()) {
        if (!isObj(a) || !CUE_KINDS.includes(a.kind as CueActionKind)) return fail(`cueActions[${i}].kind must be one of ${CUE_KINDS.join(', ')}`);
      }
      const name = typeof input.name === 'string' ? input.name.slice(0, 60) : '';
      const id = cueList.addCue({ name, ...(finite(input.timecode) ? { timecode: input.timecode } : {}) });
      for (const a of actions as Array<Record<string, unknown>>) {
        const actionId = cueList.addAction(id, a.kind as CueActionKind);
        const { kind: _k, ...rest } = a;
        if (Object.keys(rest).length) cueList.updateAction(id, actionId, rest);
      }
      const cue = get(cueList).cues.find((c) => c.id === id);
      const { id: _id, ...init } = JSON.parse(JSON.stringify(cue ?? {}));
      let liveId = id;
      journal(`cue ${name || cue?.number}`, () => cueList.removeCue(liveId), () => { liveId = cueList.addCue(init); });
      return ok({ cueId: id, number: cue?.number, actions: cue?.actions.map((x: CueAction) => x.kind) });
    }

    case 'remove_cue': {
      const cue = get(cueList).cues.find((c) => c.id === input.cueId);
      if (!cue) return fail('Unknown cueId (get_timeline).');
      const { id: _id, ...init } = JSON.parse(JSON.stringify(cue));
      let liveId = cue.id;
      cueList.removeCue(cue.id);
      journal(`remove cue ${cue.name || cue.number}`, () => { liveId = cueList.addCue(init); }, () => cueList.removeCue(liveId));
      return ok({ removed: cue.id });
    }

    case 'fire_cue': {
      const cue = get(cueList).cues.find((c) => c.id === input.cueId);
      if (!cue) return fail('Unknown cueId (get_timeline).');
      return cueList.fire(cue.id, 'manual') ? ok({ fired: cue.id }) : fail('The cue did not fire.');
    }

    default:
      return fail('action must be add_track, remove_track, add_clip, add_lyrics, update_clip, remove_clip, set_keyframe, remove_keyframe, transport, add_cue, remove_cue or fire_cue.');
  }
}

export function isTimelineTool(name: string): boolean {
  return (TIMELINE_TOOL_NAMES as readonly string[]).includes(name);
}

export async function executeTimelineTool(name: string, input: Record<string, unknown>): Promise<McpToolResult> {
  if (name === 'get_timeline') return getTimeline(input);
  if (name === 'edit_timeline') return editTimeline(input);
  return fail(`Unknown tool: ${name}`);
}

export function timelineSchema(): Record<string, unknown> {
  return {
    rows: 'One row per mapping layer: add_track { layerId } returns its trackId.',
    clips: [
      'shader: { kind: shader, ref, params? } on a media layer row',
      'map-blocks: { kind: map-blocks, look } on a map-blocks layer row (look ids: list_media_library kind=map-blocks)',
      'words: { kind: text, text } on a text layer row',
      'timing: start, duration (s), fadeIn, fadeOut, endBehaviour stop|loop|hold',
    ],
    lyrics: 'add_lyrics { trackId (a text row), lrc (LRC with [mm:ss.xx], SRT, or plain lines with start and duration) | lines: [{ text, start, end }] }',
    keyframes: 'set_keyframe { layerId, param (e.g. layer:opacity, shader:<input>, fx:<effectId>:<param>), time, value, easing }',
    easings: EASINGS,
    cues: { kinds: CUE_KINDS, shape: 'add_cue { name, timecode?, cueActions: [{ kind, …fields }] }; cue edits undo with history_action scope "journal"' },
    transport: 'transport { op: play|pause|stop|seek|loop, seconds?, on? }',
  };
}
