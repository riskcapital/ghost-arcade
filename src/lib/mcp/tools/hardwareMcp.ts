import { get } from 'svelte/store';
import { project } from '../../stores/layers';
import { settings } from '../../stores/settings';
import { liveOutput, toggleOutputWindow } from '../../stores/liveOutput';
import { screens, screenActions } from '../../stores/screens';
import { closeAllOutputs, goLive, mainOutputOpen } from '../../outputs/outputsLive';
import { setBlackout } from '../../show/showActions';
import { workspace } from '../../stores/workspace';
import { stage3dScene } from '../../stage3d/store';
import { DEFAULT_ATMOSPHERE, DEFAULT_CROWD, DEFAULT_LIGHTING } from '../../stage3d/types';
import { STAGE_PRESETS, clonePreset } from '../../stage3d/presets';
import { projectionSimScene } from '../../projectionSim/store';
import { PROJECTION_SIM_PRESETS } from '../../projectionSim/presets';
import { createPixelMapFixture } from '../../pixelmap/fixtures';
import { pixelMapBlackout } from '../../pixelmap/sender';
import { dmxStore } from '../../dmx/dmxStore';
import { journal } from '../mcpJournal';
import type { McpToolResult } from '../mcpTools';
import { fail, finite, inRange, isObj, ok, oneStep } from './common';

/**
 * Outputs, the Stage and Map Sims, the LED pixel map and DMX input for AI
 * clients. Opening and closing outputs is live-locked (toolGroups.ts);
 * blackout is live operation. Sim edits undo with history_action scope
 * "journal" (each Sim keeps its own history); pixel map edits are one
 * project undo step. Fixtures may only address this computer's local
 * network, so an agent cannot aim lighting traffic at the internet.
 */

export const HARDWARE_TOOL_NAMES = ['manage_hardware'] as const;

type Vec3 = [number, number, number];
function vec3(raw: unknown, name: string, errors: string[], limit = 500): Vec3 | null {
  if (raw === undefined) return null;
  if (!Array.isArray(raw) || raw.length !== 3 || !raw.every((v) => finite(v) && Math.abs(v) <= limit)) { errors.push(`${name} must be [x, y, z], each within ±${limit}`); return null; }
  return raw as Vec3;
}

function camera(raw: unknown, current: { position: Vec3; target: Vec3; fov: number }, errors: string[]) {
  const c = isObj(raw) ? raw : {};
  const position = vec3(c.position, 'camera.position', errors) ?? current.position;
  const target = vec3(c.target, 'camera.target', errors) ?? current.target;
  let fov = current.fov;
  if (c.fov !== undefined) { const e = inRange('camera.fov', c.fov, 15, 120); if (e) errors.push(e); else fov = c.fov as number; }
  return { ...current, position, target, fov };
}

/** Patch an object's known fields only, keeping each field's type. */
function typedPatch(current: Record<string, unknown>, raw: unknown, name: string, errors: string[], ranges: Record<string, [number, number]> = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!isObj(raw)) { errors.push(`${name} must be an object`); return out; }
  for (const [k, v] of Object.entries(raw)) {
    if (!(k in current)) { errors.push(`${name}.${k} is not a setting (${Object.keys(current).join(', ')})`); continue; }
    const t = typeof current[k];
    if (t !== typeof v) { errors.push(`${name}.${k} must be a ${t}`); continue; }
    if (t === 'number') {
      const [lo, hi] = ranges[k] ?? [0, 10];
      const e = inRange(`${name}.${k}`, v, lo, hi);
      if (e) { errors.push(e); continue; }
    }
    if (t === 'string' && (v as string).length > 64) { errors.push(`${name}.${k} is too long`); continue; }
    out[k] = v;
  }
  return out;
}

/** Private networks (and Art-Net's 2.x / 10.x) and sACN multicast only. */
function localAddress(addr: string): boolean {
  if (addr === '') return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(addr);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if ([m[1], m[2], m[3], m[4]].some((p) => Number(p) > 255)) return false;
  return a === 10 || a === 2 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254) || (a >= 224 && a <= 239);
}

function outputs(action: string, input: Record<string, unknown>): Promise<McpToolResult> | McpToolResult {
  const s = get(settings).output;
  switch (action) {
    case 'list':
      return ok({
        mainOutput: { mode: get(liveOutput).mode, open: get(mainOutputOpen), windowOpen: !!s.outputWindowOpen },
        blackout: !!s.blackout,
        spout: !!s.spoutEnabled,
        screens: get(screens).map((sc) => ({ id: sc.id, name: sc.name, transport: sc.outputType ?? 'display' })),
      });
    case 'set_blackout':
      setBlackout(input.on !== false);
      return ok({ blackout: input.on !== false });
    case 'open_window':
    case 'close_window': {
      const open = get(liveOutput).mode !== 'embedded' || !!s.outputWindowOpen;
      if ((action === 'open_window') !== open) toggleOutputWindow();
      return ok({ window: action === 'open_window' ? 'opening' : 'closing' });
    }
    case 'go_live':
      return goLive().then(() => ok({ live: true }));
    case 'close_all':
      return closeAllOutputs().then(() => ok({ closed: true }));
    case 'set_screen_transport': {
      const screen = get(screens).find((sc) => sc.id === input.screenId);
      if (!screen) return fail('Unknown screenId (action list).');
      const t = input.transport;
      if (t !== null && t !== 'spout' && t !== 'syphon' && t !== 'ndi') return fail('transport must be spout, syphon, ndi or null (a display).');
      screenActions.update(screen.id, { outputType: (t ?? undefined) as never });
      return ok({ screenId: screen.id, transport: t ?? 'display' });
    }
    default:
      return fail('outputs actions: list, set_blackout, open_window, close_window, go_live, close_all, set_screen_transport.');
  }
}

function stageSim(action: string, input: Record<string, unknown>): McpToolResult {
  const scene = get(stage3dScene);
  const errors: string[] = [];
  const done = (label: string, data: unknown) => {
    journal(`Stage Sim ${label}`, () => stage3dScene.undo(), () => stage3dScene.redo());
    return ok(data);
  };
  switch (action) {
    case 'open':
      workspace.openStage();
      return ok({ open: 'stage' });
    case 'get':
      return ok({
        name: scene.name, camera: scene.camera,
        lighting: { ...DEFAULT_LIGHTING, ...(scene.lighting ?? {}) }, crowd: { ...DEFAULT_CROWD, ...(scene.crowd ?? {}) }, atmosphere: { ...DEFAULT_ATMOSPHERE, ...(scene.atmosphere ?? {}) },
        presets: STAGE_PRESETS.map((p) => p.preset.id),
      });
    case 'preset': {
      const next = clonePreset(String(input.preset ?? ''));
      if (!next) return fail(`preset must be one of ${STAGE_PRESETS.map((p) => p.preset.id).join(', ')}`);
      stage3dScene.loadScene(next);
      return done('preset', { preset: input.preset });
    }
    case 'camera': {
      const cam = camera(input.camera, scene.camera as never, errors);
      if (errors.length) return fail('The camera was not moved.', errors);
      stage3dScene.setCamera(cam as never);
      return done('camera', { camera: cam });
    }
    case 'lighting':
    case 'crowd':
    case 'atmosphere': {
      // A scene that never set these reads the store's own defaults, as the store does.
      const defaults = { lighting: DEFAULT_LIGHTING, crowd: DEFAULT_CROWD, atmosphere: DEFAULT_ATMOSPHERE }[action] as unknown as Record<string, unknown>;
      const current = { ...defaults, ...((scene as unknown as Record<string, Record<string, unknown>>)[action] ?? {}) };
      const patch = typedPatch(current, input[action], action, errors, { density: [0, 1], motion: [0, 2], phoneAmount: [0, 1], beamBrightness: [0, 4] });
      if (errors.length || !Object.keys(patch).length) return fail(`The ${action} was not changed.`, errors.length ? errors : [`give ${action}: { … }`]);
      if (action === 'lighting') stage3dScene.setLighting(patch as never);
      else if (action === 'crowd') stage3dScene.setCrowd(patch as never);
      else stage3dScene.setAtmosphere(patch as never);
      return done(action, { [action]: patch });
    }
    default:
      return fail('stage_sim actions: open, get, preset, camera, lighting, crowd, atmosphere.');
  }
}

function mapSim(action: string, input: Record<string, unknown>): McpToolResult {
  const scene = get(projectionSimScene);
  const errors: string[] = [];
  switch (action) {
    case 'open':
      workspace.openProjectionSim();
      return ok({ open: 'projection-sim' });
    case 'get':
      return ok({ name: scene.name, camera: scene.camera, projectors: scene.projectors?.length ?? 0, presets: PROJECTION_SIM_PRESETS.map((p) => p.id) });
    case 'preset': {
      if (!PROJECTION_SIM_PRESETS.some((p) => p.id === input.preset)) return fail(`preset must be one of ${PROJECTION_SIM_PRESETS.map((p) => p.id).join(', ')}`);
      projectionSimScene.loadPreset(String(input.preset));
      journal('Map Sim preset', () => projectionSimScene.undo(), () => projectionSimScene.redo());
      return ok({ preset: input.preset });
    }
    case 'camera': {
      const cam = camera(input.camera, scene.camera as never, errors);
      if (errors.length) return fail('The camera was not moved.', errors);
      projectionSimScene.setCamera(cam as never);
      journal('Map Sim camera', () => projectionSimScene.undo(), () => projectionSimScene.redo());
      return ok({ camera: cam });
    }
    default:
      return fail('map_sim actions: open, get, preset, camera.');
  }
}

function pixelMap(action: string, input: Record<string, unknown>): McpToolResult {
  const pm = get(project).pixelMap;
  const fixtures = pm?.fixtures ?? [];
  const errors: string[] = [];
  switch (action) {
    case 'list':
      return ok({ enabled: !!pm?.enabled, blackout: get(pixelMapBlackout), fixtures: fixtures.map((f) => ({ id: f.id, name: f.name, enabled: f.enabled, type: f.type, pixels: f.pixelCount, protocol: f.protocol, address: f.address, universe: f.universe, channel: f.channel })) });
    case 'enable':
      oneStep(() => project.updatePixelMap({ enabled: input.on !== false }));
      return ok({ enabled: input.on !== false });
    case 'blackout':
      pixelMapBlackout.set(input.on !== false);
      return ok({ blackout: input.on !== false });
    case 'add_fixture':
    case 'update_fixture': {
      const f = action === 'add_fixture' ? createPixelMapFixture(fixtures, input.protocol === 'sacn' ? 'sacn' : 'artnet') : fixtures.find((x) => x.id === input.fixtureId);
      if (!f) return fail('Unknown fixtureId (action list).');
      const patch: Record<string, unknown> = {};
      if (input.name !== undefined) patch.name = String(input.name).slice(0, 60);
      if (input.pixelCount !== undefined) { const e = inRange('pixelCount', input.pixelCount, 1, 10_000); if (e || !Number.isInteger(input.pixelCount)) errors.push(e ?? 'pixelCount must be whole'); else patch.pixelCount = input.pixelCount; }
      if (input.universe !== undefined) { const e = inRange('universe', input.universe, 0, 63999); if (e) errors.push(e); else patch.universe = input.universe; }
      if (input.channel !== undefined) { const e = inRange('channel', input.channel, 1, 512); if (e) errors.push(e); else patch.channel = input.channel; }
      if (input.address !== undefined) { if (typeof input.address !== 'string' || !localAddress(input.address)) errors.push('address must be an IPv4 address on the local network (or empty for broadcast)'); else patch.address = input.address; }
      if (input.enabled !== undefined) patch.enabled = input.enabled !== false;
      if (errors.length) return fail('The fixture was not changed.', errors);
      if (action === 'add_fixture') oneStep(() => project.addPixelMapFixture({ ...f, ...patch } as never));
      else oneStep(() => project.updatePixelMapFixture(f.id, patch as never));
      return ok({ fixtureId: f.id, ...patch });
    }
    case 'remove_fixture': {
      const f = fixtures.find((x) => x.id === input.fixtureId);
      if (!f) return fail('Unknown fixtureId (action list).');
      oneStep(() => project.removePixelMapFixture(f.id));
      return ok({ removed: f.id });
    }
    default:
      return fail('pixel_map actions: list, enable, blackout, add_fixture, update_fixture, remove_fixture.');
  }
}

function dmxInput(action: string): McpToolResult {
  if (action !== 'list') return fail('dmx_input: list. DMX input is set up by the person in Settings > DMX; there is no DMX output patch in this app.');
  const s = get(dmxStore);
  return ok({ enabled: s.enabled, listening: s.listening, universes: s.universes, bindings: s.bindings.map((b) => ({ id: b.id, universe: b.universe, channel: b.channel, path: b.path, mode: b.mode })) });
}

async function manage(input: Record<string, unknown>): Promise<McpToolResult> {
  const area = String(input.area ?? '');
  const action = String(input.action ?? '');
  switch (area) {
    case 'outputs': return outputs(action, input);
    case 'stage_sim': return stageSim(action, input);
    case 'map_sim': return mapSim(action, input);
    case 'pixel_map': return pixelMap(action, input);
    case 'dmx_input': return dmxInput(action);
    default: return fail('area must be outputs, stage_sim, map_sim, pixel_map or dmx_input.');
  }
}

export function isHardwareTool(name: string): boolean {
  return (HARDWARE_TOOL_NAMES as readonly string[]).includes(name);
}

export async function executeHardwareTool(name: string, input: Record<string, unknown>): Promise<McpToolResult> {
  return name === 'manage_hardware' ? manage(input) : fail(`Unknown tool: ${name}`);
}

export function hardwareSchema(): Record<string, unknown> {
  return {
    outputs: 'list | set_blackout { on } | open_window | close_window | go_live | close_all | set_screen_transport { screenId, transport: spout|syphon|ndi|null }',
    stage_sim: { actions: 'open | get | preset { preset } | camera { camera: { position [x,y,z], target, fov 15..120 } } | lighting | crowd | atmosphere { partial }', presets: STAGE_PRESETS.map((p) => p.preset.id) },
    map_sim: { actions: 'open | get | preset { preset } | camera { camera }', presets: PROJECTION_SIM_PRESETS.map((p) => p.id) },
    pixel_map: 'list | enable { on } | blackout { on } | add_fixture { protocol artnet|sacn, name, pixelCount, universe, channel, address (local network) } | update_fixture { fixtureId, … } | remove_fixture { fixtureId }',
    dmx_input: 'list (DMX input bindings; there is no DMX output patch)',
    undo: 'Sim edits undo with history_action scope "journal"; pixel map edits are project undo steps; outputs are not undoable.',
  };
}
