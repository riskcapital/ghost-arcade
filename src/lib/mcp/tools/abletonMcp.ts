import { get } from 'svelte/store';
import { abletonBridge, abletonCrossfader, normalizeSetupPlan } from '../../ableton/abletonBridge';
import { LOOPER_COMMANDS, type LooperCommand } from '../../ableton/abletonLooper';
import { sanitizeAction, type AbletonSource, type VisualAction } from '../../ableton/abletonLinks';
import { abletonLink } from '../../sync/abletonLink';
import { linkAudio } from '../../sync/linkAudio';
import type { McpToolResult } from '../mcpTools';
import { fail, finite, inRange, isObj, ok } from './common';

let looperWatch: ReturnType<typeof setTimeout> | null = null;

/**
 * Ableton Live and Link for AI clients, through the Ableton bridge store
 * (the Ghost Arcade control surface script in Live), Link and Link Audio.
 * Every command is one the Ableton panel already sends.
 *
 * Routing a Link Audio channel into the visual analyzer or the Audio Lab,
 * and publishing the Audio Lab mix, arrive with the next Audio Lab update;
 * until then they answer "not available in this build".
 */

export const ABLETON_TOOL_NAMES = ['get_ableton_state', 'control_ableton_live', 'link_ableton_visuals', 'manage_link_audio'] as const;

const NOT_CONNECTED = 'Ableton Live is not connected. Turn on Ableton Live in Ghost Arcade and open Live with the Ghost Arcade control surface.';

// ── get_ableton_state ───────────────────────────────────────────────────

function state(input: Record<string, unknown>): McpToolResult {
  const s = get(abletonBridge);
  const link = get(abletonLink);
  const out: Record<string, unknown> = {
    bridge: { enabled: s.enabled, connected: s.connected, protocol: s.protocol, error: s.error, script: s.script },
    transport: { playing: s.playing, tempo: s.tempo, signature: `${s.numerator}/${s.denominator}`, quantize: s.quantize, crossfader: get(abletonCrossfader) },
    scenes: s.scenes.map((sc, i) => ({ index: i, name: sc.name, queued: sc.queued })),
    tracks: s.tracks.map((t, i) => ({
      index: i, name: t.name, midi: t.midi, side: t.side, playing: t.playing, queued: t.fired,
      clips: t.slots.map((c, slot) => (c ? { slot, name: c.name, length: c.length } : null)).filter(Boolean),
    })),
    locators: s.cues,
    link: { available: link.available, enabled: link.enabled, peers: link.peers, tempo: link.tempo, playing: link.playing, quantum: link.quantum },
    visualLinks: s.links.length,
  };
  if (input.includeDevices === true) {
    out.devices = s.devices;
    out.note = 'Devices are filled for tracks asked about: call again after control_ableton_live action request_devices.';
  }
  if (input.includeLoopers === true) {
    // Live sends its Loopers only while asked: keep asking for a minute after each call.
    abletonBridge.watchLoopers(true, 'mcp');
    if (looperWatch) clearTimeout(looperWatch);
    looperWatch = setTimeout(() => { looperWatch = null; abletonBridge.watchLoopers(false, 'mcp'); }, 60_000);
    out.loopers = s.loopers;
    if (!s.loopers.length) out.loopersNote = 'Live is being asked for its Loopers: call again in a moment.';
  }
  if (input.includeLinkAudio === true) {
    const la = get(linkAudio);
    out.linkAudio = { enabled: la.enabled, channels: la.channels, listening: la.listening, error: la.error };
  }
  return ok(out);
}

// ── control_ableton_live ────────────────────────────────────────────────

const index = (v: unknown, max: number) => Number.isInteger(v) && (v as number) >= 0 && (v as number) < max;

async function control(input: Record<string, unknown>): Promise<McpToolResult> {
  const s = get(abletonBridge);
  const action = String(input.action ?? '');
  if (!s.connected) return fail(NOT_CONNECTED);
  const q = finite(input.quantize) ? { q: input.quantize } : {};
  switch (action) {
    case 'play': abletonBridge.play(); return ok({ playing: true });
    case 'stop': abletonBridge.stop(); return ok({ playing: false });
    case 'stop_all_clips': abletonBridge.stopAllClips(q); return ok({ stopped: 'all clips' });
    case 'launch_scene':
      if (!index(input.scene, s.scenes.length)) return fail(`scene must be 0..${s.scenes.length - 1}`);
      abletonBridge.launchScene(input.scene as number, q);
      return ok({ launched: s.scenes[input.scene as number].name });
    case 'launch_clip': {
      if (!index(input.track, s.tracks.length)) return fail(`track must be 0..${s.tracks.length - 1}`);
      const t = s.tracks[input.track as number];
      if (!index(input.slot, t.slots.length) || !t.slots[input.slot as number]) return fail('slot must hold a clip on that track.');
      abletonBridge.launchClip(input.track as number, input.slot as number, q);
      return ok({ launched: t.slots[input.slot as number]!.name, track: t.name });
    }
    case 'stop_track':
      if (!index(input.track, s.tracks.length)) return fail(`track must be 0..${s.tracks.length - 1}`);
      abletonBridge.stopTrack(input.track as number, q);
      return ok({ stopped: s.tracks[input.track as number].name });
    case 'set_crossfader': {
      const e = inRange('value', input.value, 0, 1);
      if (e) return fail(e);
      abletonBridge.setCrossfader(input.value as number);
      return ok({ crossfader: input.value });
    }
    case 'jump': {
      if (!finite(input.beat) || input.beat < 0) return fail('beat must be a number of beats from the start.');
      abletonBridge.jump(input.beat);
      return ok({ beat: input.beat });
    }
    case 'request_devices':
      if (!index(input.track, s.tracks.length)) return fail(`track must be 0..${s.tracks.length - 1}`);
      abletonBridge.requestDevices(input.track as number);
      return ok({ requested: s.tracks[input.track as number].name, next: 'get_ableton_state includeDevices' });
    case 'set_param': {
      if (!Number.isInteger(input.track) || !Number.isInteger(input.device)) return fail('give track and device (indices from get_ableton_state includeDevices).');
      if (!index(input.track, s.tracks.length)) return fail(`track must be 0..${s.tracks.length - 1}`);
      const devices = s.devices[input.track as number];
      if (!devices) return fail('No devices known for that track yet: control_ableton_live action request_devices, then get_ableton_state includeDevices.');
      if (!index(input.device, devices.length)) return fail(`device must be 0..${devices.length - 1} on that track.`);
      if (!(Number.isInteger(input.param) || typeof input.param === 'string')) return fail('param is an index or a name.');
      const e = inRange('value', input.value, 0, 1);
      if (e) return fail(`${e} (normalized 0..1)`);
      const sent = abletonBridge.setDeviceParam({ track: input.track as number, device: input.device as number }, input.param as number | string, { v: input.value as number });
      return sent ? ok({ set: true }) : fail('Live did not take it: the control surface script needs updating (protocol 8), or the device is not there.');
    }
    case 'looper_cmd': {
      const cmd = String(input.command ?? '');
      if (!(LOOPER_COMMANDS as readonly string[]).includes(cmd)) return fail(`command must be one of ${LOOPER_COMMANDS.join(', ')}`);
      if (typeof input.path !== 'string') return fail('path is the Looper\'s device path from get_ableton_state includeLoopers.');
      const res = await abletonBridge.looperCommand(input.path, cmd as LooperCommand);
      return res.ok ? ok({ command: cmd, via: res.via }) : fail(res.error ?? (res.needsUpdate ? 'The control surface script needs updating.' : 'Live did not take it.'));
    }
    case 'play_track': {
      if (!index(input.track, s.tracks.length)) return fail(`track must be 0..${s.tracks.length - 1}`);
      const res = await abletonBridge.playTrack(input.track as number, String(input.input ?? ''));
      if (res.needsUpdate) return fail('The control surface script needs updating to arm and play a track.');
      return res.error ? fail(res.error) : ok({ armed: res.armed, input: res.input });
    }
    case 'setup_set': {
      const plan = normalizeSetupPlan(input.plan);
      if (typeof plan === 'string') return fail(`${plan}. plan is { tracks?: [{ name, midi, color? }], scenes?: [{ name, color? }], rename?: [{ k: track|scene, i, name?, color? }] }.`);
      const res = await abletonBridge.setupSet(plan);
      return res ? ok(res) : fail('Live did not answer (the control surface script may need updating).');
    }
    case 'set_locators': {
      const items = Array.isArray(input.locators) ? input.locators : null;
      if (!items || items.some((l) => !isObj(l) || typeof l.name !== 'string' || !finite(l.beat) || l.beat < 0)) {
        return fail('locators is [{ name, beat }] with beat ≥ 0.');
      }
      const res = await abletonBridge.setLocators(items as Array<{ name: string; beat: number }>);
      if (!res) return fail('Live did not answer.');
      return 'needsUpdate' in res ? fail('The control surface script needs updating to place locators.') : ok(res);
    }
    default:
      return fail('action must be play, stop, stop_all_clips, launch_scene, launch_clip, stop_track, set_crossfader, jump, request_devices, set_param, looper_cmd, play_track, setup_set or set_locators.');
  }
}

// ── link_ableton_visuals ────────────────────────────────────────────────

function readSource(raw: unknown): AbletonSource | string {
  const s = get(abletonBridge);
  if (!isObj(raw)) return 'source is { kind: scene, scene } | { kind: clip, track, slot } | { kind: locator, index }';
  if (raw.kind === 'scene') {
    if (!index(raw.scene, s.scenes.length)) return `source.scene must be 0..${s.scenes.length - 1}`;
    return { kind: 'scene', scene: raw.scene as number, name: s.scenes[raw.scene as number].name };
  }
  if (raw.kind === 'clip') {
    if (!index(raw.track, s.tracks.length)) return `source.track must be 0..${s.tracks.length - 1}`;
    const t = s.tracks[raw.track as number];
    const clip = index(raw.slot, t.slots.length) ? t.slots[raw.slot as number] : null;
    if (!clip) return 'source.slot must hold a clip';
    return { kind: 'clip', track: raw.track as number, slot: raw.slot as number, trackName: t.name, name: clip.name };
  }
  if (raw.kind === 'locator') {
    if (!index(raw.index, s.cues.length)) return `source.index must be 0..${s.cues.length - 1}`;
    return { kind: 'locator', index: raw.index as number, name: s.cues[raw.index as number].name };
  }
  return 'source.kind must be scene, clip or locator';
}

async function visuals(input: Record<string, unknown>): Promise<McpToolResult> {
  const action = String(input.action ?? '');
  const s = get(abletonBridge);
  switch (action) {
    case 'list':
      return ok({ links: s.links, missing: s.missing, signals: s.signals, scoreTracks: s.scoreTracks, scoreMap: s.scoreMap });
    case 'add_link': {
      const source = readSource(input.source);
      if (typeof source === 'string') return fail(source);
      const action = sanitizeAction(input.visual) as VisualAction | null;
      if (!action) return fail('visual is { kind: column, deck: A|B, column } | { kind: clip, deck, layer, column } | { kind: snapshot, slot } | { kind: stage, presetId, scope, name } | { kind: control, path, label, value, release } | { kind: phrase, sectionId, name }.');
      return ok({ link: abletonBridge.addLink(source, action) });
    }
    case 'remove_link': {
      if (!s.links.some((l) => l.id === input.linkId)) return fail('Unknown linkId. Use action list.');
      abletonBridge.removeLink(String(input.linkId));
      return ok({ removed: input.linkId });
    }
    case 'set_score_track':
      if (typeof input.trackName !== 'string' || !s.tracks.some((t) => t.name === input.trackName)) return fail('trackName must name a Live track.');
      abletonBridge.setScoreTrack(input.trackName, input.on !== false);
      return ok({ scoreTracks: get(abletonBridge).scoreTracks });
    case 'set_score_lane': {
      if (!Number.isInteger(input.pitch) || (input.pitch as number) < 0 || (input.pitch as number) > 127) return fail('pitch must be a MIDI note 0..127.');
      const visual = input.visual === null ? null : sanitizeAction(input.visual) as VisualAction | null;
      if (input.visual !== null && !visual) return fail('visual must be a visual action, or null to clear the lane.');
      abletonBridge.setScoreLane(input.pitch as number, visual);
      return ok({ pitch: input.pitch, visual });
    }
    case 'add_signal': {
      const src = isObj(input.signalSource) ? input.signalSource : null;
      const target = isObj(input.target) ? input.target : null;
      if (!src || !['level', 'phrase', 'color', 'param', 'looper'].includes(String(src.kind))) return fail('signalSource is { kind: level|phrase|color, track } or { kind: param, track, device, param }.');
      if (!target || typeof target.path !== 'string') return fail('target is { path (a control path, see list_controls), label?, min?, max? }.');
      const t = Number(src.track);
      if (!index(t, s.tracks.length) && t !== -1) return fail(`signalSource.track must be 0..${s.tracks.length - 1} (or -1 for master)`);
      const trackName = t === -1 ? 'Master' : s.tracks[t].name;
      const source = { ...src, track: t, trackName } as never;
      const tgt = { path: target.path, label: String(target.label ?? target.path), min: finite(target.min) ? target.min : 0, max: finite(target.max) ? target.max : 1 };
      abletonBridge.addSignal(source, tgt);
      return ok({ signals: get(abletonBridge).signals });
    }
    case 'remove_signal':
      if (!s.signals.some((x) => x.id === input.signalId)) return fail('Unknown signalId. Use action list.');
      abletonBridge.removeSignal(String(input.signalId));
      return ok({ removed: input.signalId });
    case 'set_studio_role':
      return setStudioRole(input);
    default:
      return fail('action must be list, add_link, remove_link, set_score_track, set_score_lane, add_signal, remove_signal or set_studio_role.');
  }
}

async function setStudioRole(input: Record<string, unknown>): Promise<McpToolResult> {
  const { musicStudio } = await import('../../music/musicStudioStore');
  const { VOICE_SOURCES } = await import('../../music/visualVoices');
  const roles = (VOICE_SOURCES as ReadonlyArray<{ id: string }>).map((v) => v.id);
  if (typeof input.trackName !== 'string' || !get(abletonBridge).tracks.some((t) => t.name === input.trackName)) return fail('trackName must name a Live track.');
  if (input.role !== null && !roles.includes(String(input.role))) return fail(`role must be one of ${roles.join(', ')}, or null.`);
  musicStudio.setLiveRole(input.trackName, input.role as never);
  return ok({ trackName: input.trackName, role: input.role });
}

// ── manage_link_audio ───────────────────────────────────────────────────

async function linkAudioTool(input: Record<string, unknown>): Promise<McpToolResult> {
  const action = String(input.action ?? '');
  switch (action) {
    case 'enable': {
      if (!get(abletonLink).enabled) return fail('Turn on Ableton Link first (Link Audio rides on the Link session).');
      return (await linkAudio.enable()) ? ok({ enabled: true }) : fail(get(linkAudio).error ?? 'Link Audio could not start.');
    }
    case 'disable':
      await linkAudio.disable();
      return ok({ enabled: false });
    case 'list_channels': {
      const la = get(linkAudio);
      return ok({ enabled: la.enabled, channels: la.channels, listening: la.listening });
    }
    case 'route_input': {
      const dest = String(input.destination ?? '');
      const la = get(linkAudio);
      if (!la.channels.some((c) => c.id === input.channelId)) return fail('Unknown channelId. Use action list_channels.');
      const channelId = String(input.channelId);
      if (dest === 'monitor') {
        // monitor false: listen (and meter) without playing it here.
        const heard = input.monitor !== false;
        await linkAudio.listen(channelId, heard);
        return ok({ listening: channelId, destination: 'monitor', monitor: heard });
      }
      if (dest === 'visual-analyzer' || dest === 'audio-lab-band') {
        const { routeLinkAudioChannel } = await import('../../music/audioLabActions');
        const band = input.bandInput === undefined ? 0 : input.bandInput;
        if (dest === 'audio-lab-band' && (!Number.isInteger(band) || (band as number) < 0)) return fail('bandInput is a band input number from 0.');
        const r = await routeLinkAudioChannel(channelId, dest === 'visual-analyzer' ? { visuals: true } : { bandInput: band as number });
        return r.ok ? ok({ routed: channelId, destination: dest, ...(dest === 'audio-lab-band' ? { bandInput: band, monitor: false } : {}) }) : fail(r.error);
      }
      return fail('destination is monitor, visual-analyzer or audio-lab-band. (The looper records what it hears from a band input: route the channel there.)');
    }
    case 'publish_output':
    case 'unpublish_output': {
      const { publishAudioLab } = await import('../../music/audioLabActions');
      const on = action === 'publish_output';
      const r = await publishAudioLab(on, typeof input.name === 'string' ? input.name.slice(0, 64) : undefined);
      return r.ok ? ok({ publishing: on }) : fail(r.error);
    }
    default:
      return fail('action must be enable, disable, list_channels, route_input, publish_output or unpublish_output.');
  }
}

export function isAbletonTool(name: string): boolean {
  return (ABLETON_TOOL_NAMES as readonly string[]).includes(name);
}

export async function executeAbletonTool(name: string, input: Record<string, unknown>): Promise<McpToolResult> {
  switch (name) {
    case 'get_ableton_state': return state(input);
    case 'control_ableton_live': return control(input);
    case 'link_ableton_visuals': return visuals(input);
    case 'manage_link_audio': return linkAudioTool(input);
    default: return fail(`Unknown tool: ${name}`);
  }
}

/** For get_schema domain "ableton". */
export function abletonSchema(): Record<string, unknown> {
  return {
    control: {
      actions: ['play', 'stop', 'stop_all_clips', 'launch_scene', 'launch_clip', 'stop_track', 'set_crossfader', 'jump', 'request_devices', 'set_param', 'looper_cmd', 'play_track', 'setup_set', 'set_locators'],
      quantize: 'optional launch quantization in beats; Live\'s own setting otherwise',
      looperCommands: LOOPER_COMMANDS,
    },
    visuals: {
      sources: ['{ kind: scene, scene }', '{ kind: clip, track, slot }', '{ kind: locator, index }'],
      visualActions: ['{ kind: column, deck: A|B, column }', '{ kind: clip, deck, layer, column }', '{ kind: snapshot, slot }', '{ kind: stage, presetId, scope: project|global, name }', '{ kind: control, path, label, value, release }', '{ kind: phrase, sectionId, name }'],
      signals: '{ kind: level|phrase|color, track } or { kind: param, track, device, param } → { path, label, min, max }',
    },
    linkAudio: { actions: ['enable', 'disable', 'list_channels', 'route_input (destination monitor)', 'publish_output (next update)'] },
    structural: 'setup_set and set_locators change the Live set and are refused while the show is live with the lock on.',
  };
}
