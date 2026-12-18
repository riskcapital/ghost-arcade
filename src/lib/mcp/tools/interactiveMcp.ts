import { project } from '../../stores/layers';
import type { Layer } from '../../types';
import {
  OBJECT_ROLES, validateScene, type InteractiveScene, type InteractiveSurface,
} from '../../mobile/studio/interactive';
import {
  EFFECT_NAMES, MAX_INTERACTIVE_EFFECTS, OFFERED_EFFECT_KINDS, OFFERED_WORLD_EFFECT_KINDS, effectParams, makeEffect, reactsTo,
  type EffectKind, type InteractiveEffect,
} from '../../mobile/studio/interactiveEffects';
import { REAL_OBJECT_PRESETS, applyRealObjectPreset } from '../../interactive/realObjectPresets';
import { queueWorldAction, setLivePointer } from '../../interactive/interactiveLive';
import { validateReliefWorld } from '../../scene3d/worldModel';
import type { McpToolResult } from '../mcpTools';
import { UNKNOWN_LAYER, fail, finite, inRange, isObj, layerById, ok, oneStep } from './common';

/**
 * The Interactive Studio for AI clients, on its own model: objects (shapes
 * on the wall with a role), effects that react to objects (or to touch),
 * the scene presets, the look and light of the world, and virtual touch to
 * test or choreograph it.
 *
 * Every edit works on a copy of the layer's scene and writes it back with
 * setInteractiveScene, which validates it: one undo step per call, and a
 * scene the Studio would refuse is refused here too. Touch is live input,
 * never saved.
 */

export const INTERACTIVE_TOOL_NAMES = ['edit_interactive_scene'] as const;

const EFFECT_KINDS: readonly string[] = [...OFFERED_EFFECT_KINDS, ...OFFERED_WORLD_EFFECT_KINDS];
const MAX_OBJECTS = 32;

function sceneOf(layer: Layer): InteractiveScene | null {
  const scene = layer.source?.effectSource?.interactiveScene as InteractiveScene | undefined;
  return scene ? JSON.parse(JSON.stringify(scene)) : null;
}

function points(raw: unknown, errors: string[], name: string): Array<{ x: number; y: number }> | null {
  if (!Array.isArray(raw) || raw.length < 3 || raw.length > 64) { errors.push(`${name} must be 3..64 points { x, y } in 0..1`); return null; }
  const out: Array<{ x: number; y: number }> = [];
  raw.forEach((p, i) => {
    if (!isObj(p) || inRange('x', p.x, 0, 1) || inRange('y', p.y, 0, 1)) errors.push(`${name}[${i}] must be { x, y } in 0..1`);
    else out.push({ x: p.x as number, y: p.y as number });
  });
  return errors.length ? null : out;
}

function describe(scene: InteractiveScene) {
  return {
    preset: scene.recipe ?? null,
    objects: scene.surfaces.map((s) => ({ id: s.id, name: s.name, role: s.role ?? 'solid', behavior: s.behavior, points: s.points.length, height: s.height })),
    effects: (scene.effects ?? []).map((e) => ({ id: e.id, kind: e.kind, name: e.name, enabled: e.enabled, reactsTo: reactsTo(e), emission: e.emission, params: e.params })),
    look: scene.world ? { source: scene.world.source, look: scene.world.look, bloom: scene.world.bloom, exposure: scene.world.exposure, sun: scene.world.sun } : null,
    input: scene.input ?? null,
  };
}

function write(layerId: string, scene: InteractiveScene): string | null {
  try {
    validateScene(scene);
  } catch (err) {
    return (err as Error).message;
  }
  let okWrite = false;
  oneStep(() => { okWrite = project.setInteractiveScene(layerId, scene); });
  return okWrite ? null : 'The scene was refused.';
}

function checkParams(kind: EffectKind, raw: unknown, errors: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  if (raw === undefined) return out;
  if (!isObj(raw)) { errors.push('params must be { key: number }'); return out; }
  const defs = effectParams(kind);
  for (const [k, v] of Object.entries(raw)) {
    const d = defs.find((p) => p.key === k);
    if (!d) { errors.push(`${EFFECT_NAMES[kind]} has no param "${k}" (${defs.map((p) => p.key).join(', ')})`); continue; }
    const e = inRange(k, v, d.min, d.max);
    if (e) errors.push(e); else out[k] = v as number;
  }
  return out;
}

const touchTimers = new Map<string, ReturnType<typeof setInterval>>();

async function edit(input: Record<string, unknown>): Promise<McpToolResult> {
  const layer = layerById(input.layerId);
  if (!layer) return fail(UNKNOWN_LAYER);
  if (layer.type !== 'interactive') return fail('That is not an Interactive layer (create_layer type interactive).');
  const scene = sceneOf(layer);
  if (!scene) return fail('That Interactive layer has no scene yet.');
  const action = String(input.action ?? '');
  const errors: string[] = [];

  switch (action) {
    case 'get':
      return ok({ layerId: layer.id, ...describe(scene) });

    case 'apply_preset': {
      const id = String(input.preset ?? '');
      if (!REAL_OBJECT_PRESETS.some((p) => p.id === id)) return fail(`preset must be one of ${REAL_OBJECT_PRESETS.map((p) => p.id).join(', ')}`);
      const why = write(layer.id, applyRealObjectPreset(scene, id));
      return why ? fail(why) : ok({ layerId: layer.id, ...describe(sceneOf(layerById(layer.id)!)!) });
    }

    case 'add_object': {
      if (scene.surfaces.length >= MAX_OBJECTS) return fail(`A scene holds at most ${MAX_OBJECTS} objects.`);
      const pts = points(input.points, errors, 'points');
      const role = input.role ?? 'solid';
      if (!OBJECT_ROLES.includes(role as never)) errors.push(`role must be one of ${OBJECT_ROLES.join(', ')}`);
      if (input.height !== undefined) { const e = inRange('height', input.height, 0, 2); if (e) errors.push(e); }
      if (errors.length || !pts) return fail('No object was added.', errors);
      const surface: InteractiveSurface = {
        id: crypto.randomUUID(), name: typeof input.name === 'string' ? input.name.slice(0, 40) : `Object ${scene.surfaces.length + 1}`,
        behavior: 'solid', role: role as InteractiveSurface['role'], points: pts,
        ...(finite(input.height) ? { height: input.height } : {}),
      } as InteractiveSurface;
      scene.surfaces.push(surface);
      const why = write(layer.id, scene);
      return why ? fail(why) : ok({ layerId: layer.id, objectId: surface.id, role });
    }

    case 'update_object':
    case 'remove_object': {
      const at = scene.surfaces.findIndex((s) => s.id === input.objectId);
      if (at < 0) return fail('Unknown objectId (action get).');
      if (action === 'remove_object') {
        const id = scene.surfaces[at].id;
        scene.surfaces.splice(at, 1);
        // Effects that reacted to it fall back to touch, as in the Studio.
        scene.effects = (scene.effects ?? []).map((e) => ({ ...e, target: e.target === id ? 'point' : e.target, also: e.also?.filter((x) => x !== id) }));
      } else {
        const s = scene.surfaces[at];
        if (input.points !== undefined) { const p = points(input.points, errors, 'points'); if (p) s.points = p; }
        if (input.role !== undefined) { if (!OBJECT_ROLES.includes(input.role as never)) errors.push(`role must be one of ${OBJECT_ROLES.join(', ')}`); else s.role = input.role as InteractiveSurface['role']; }
        if (input.height !== undefined) { const e = inRange('height', input.height, 0, 2); if (e) errors.push(e); else s.height = input.height as number; }
        if (typeof input.name === 'string') s.name = input.name.slice(0, 40);
        if (errors.length) return fail('The object was not changed.', errors);
      }
      const why = write(layer.id, scene);
      return why ? fail(why) : ok({ layerId: layer.id, objects: scene.surfaces.length });
    }

    case 'add_effect': {
      const kind = String(input.kind ?? '') as EffectKind;
      if (!EFFECT_KINDS.includes(kind)) return fail(`kind must be one of ${EFFECT_KINDS.join(', ')}`);
      if ((scene.effects ?? []).length >= MAX_INTERACTIVE_EFFECTS) return fail(`A scene holds at most ${MAX_INTERACTIVE_EFFECTS} effects.`);
      const reacts = Array.isArray(input.reactsTo) ? input.reactsTo.map(String) : [];
      const unknown = reacts.filter((id) => !scene.surfaces.some((s) => s.id === id));
      if (unknown.length) errors.push(`reactsTo names unknown objects: ${unknown.join(', ')}`);
      const params = checkParams(kind, input.params, errors);
      if (errors.length) return fail('No effect was added.', errors);
      const effect: InteractiveEffect = makeEffect(kind, reacts[0] ?? 'point');
      if (reacts.length > 1) effect.also = reacts.slice(1);
      effect.params = { ...effect.params, ...params };
      if (input.emission === 'continuous' || input.emission === 'pulse' || input.emission === 'burst') effect.emission = input.emission;
      scene.effects = [...(scene.effects ?? []), effect];
      const why = write(layer.id, scene);
      return why ? fail(why) : ok({ layerId: layer.id, effectId: effect.id, kind, reactsTo: reactsTo(effect) });
    }

    case 'update_effect':
    case 'remove_effect': {
      const effects = scene.effects ?? [];
      const at = effects.findIndex((e) => e.id === input.effectId);
      if (at < 0) return fail('Unknown effectId (action get).');
      if (action === 'remove_effect') effects.splice(at, 1);
      else {
        const e = effects[at];
        Object.assign(e.params, checkParams(e.kind, input.params, errors));
        if (input.enabled !== undefined) e.enabled = input.enabled !== false;
        if (Array.isArray(input.reactsTo)) {
          const ids = input.reactsTo.map(String);
          if (ids.some((id) => !scene.surfaces.some((s) => s.id === id))) errors.push('reactsTo names unknown objects');
          else { e.target = ids[0] ?? 'point'; e.also = ids.slice(1); }
        }
        if (errors.length) return fail('The effect was not changed.', errors);
      }
      scene.effects = effects;
      const why = write(layer.id, scene);
      return why ? fail(why) : ok({ layerId: layer.id, effects: effects.length });
    }

    case 'set_look': {
      const look = isObj(input.look) ? input.look : null;
      if (!look) return fail('look is a partial world: { look: shaded|effects, bloom, exposure, sun: { azimuth, elevation, color, power }, fill, wall, floor … }');
      try {
        scene.world = validateReliefWorld({ ...(scene.world ?? {}), ...look, ...(isObj(look.sun) ? { sun: { ...(scene.world?.sun ?? {}), ...look.sun } } : {}) });
      } catch (err) {
        return fail(`The look was refused: ${(err as Error).message}`);
      }
      const why = write(layer.id, scene);
      return why ? fail(why) : ok({ layerId: layer.id, look: describe(scene).look });
    }

    case 'set_input': {
      const i = isObj(input.input) ? input.input : {};
      if (i.tracking !== undefined && !['off', 'hands', 'body', 'both'].includes(String(i.tracking))) errors.push('tracking must be off, hands, body or both');
      if (i.force !== undefined && !['attract', 'repel', 'vortex'].includes(String(i.force))) errors.push('force must be attract, repel or vortex');
      if (i.strength !== undefined) { const e = inRange('strength', i.strength, 0, 2); if (e) errors.push(e); }
      if (errors.length) return fail('Input was not changed.', errors);
      scene.input = { tracking: 'off', force: 'attract', strength: 1, ...(scene.input ?? {}), ...i } as InteractiveScene['input'];
      const why = write(layer.id, scene);
      return why ? fail(why) : ok({ layerId: layer.id, input: scene.input });
    }

    case 'touch': {
      // Live input only: never saved, no undo.
      const p = isObj(input.point) ? input.point : null;
      if (!p || inRange('x', p.x, 0, 1) || inRange('y', p.y, 0, 1)) return fail('point must be { x, y } in 0..1.');
      const point = { x: p.x as number, y: p.y as number };
      const mode = String(input.mode ?? 'attract');
      if (mode === 'ignite' || mode === 'pour' || mode === 'balls') {
        queueWorldAction(layer.id, mode, point);
        return ok({ layerId: layer.id, world: mode, point });
      }
      if (!['attract', 'repel', 'vortex', 'push', 'throw'].includes(mode)) return fail('mode must be attract, repel, vortex, push, throw, ignite, pour or balls.');
      const seconds = finite(input.seconds) ? Math.min(10, Math.max(0.1, input.seconds)) : 1;
      const strength = finite(input.strength) ? Math.min(2, Math.max(0, input.strength)) : 1;
      clearInterval(touchTimers.get(layer.id));
      const until = performance.now() + seconds * 1000;
      const send = () => setLivePointer(layer.id, [{ id: 'mcp', point, strength, mode: mode as never }]);
      send();
      // A pointer goes stale after 250 ms: hold it by sending it again.
      touchTimers.set(layer.id, setInterval(() => {
        if (performance.now() > until) { clearInterval(touchTimers.get(layer.id)); touchTimers.delete(layer.id); setLivePointer(layer.id, []); return; }
        send();
      }, 100));
      return ok({ layerId: layer.id, touch: mode, point, seconds });
    }

    default:
      return fail('action must be get, apply_preset, add_object, update_object, remove_object, add_effect, update_effect, remove_effect, set_look, set_input or touch.');
  }
}

export function isInteractiveTool(name: string): boolean {
  return (INTERACTIVE_TOOL_NAMES as readonly string[]).includes(name);
}

export async function executeInteractiveTool(name: string, input: Record<string, unknown>): Promise<McpToolResult> {
  return name === 'edit_interactive_scene' ? edit(input) : fail(`Unknown tool: ${name}`);
}

export function interactiveSchema(): Record<string, unknown> {
  return {
    objects: { points: '3..64 points { x, y } in 0..1 of the output, as the Interactive Studio stores them', roles: OBJECT_ROLES, height: '0..2 depth', max: MAX_OBJECTS },
    effects: Object.fromEntries(EFFECT_KINDS.map((k) => [k, { name: EFFECT_NAMES[k as EffectKind], params: effectParams(k as EffectKind).map((p) => `${p.key} ${p.min}..${p.max}`) }])),
    reactsTo: 'object ids the effect reacts to; empty = touch (a point)',
    presets: REAL_OBJECT_PRESETS.map((p) => ({ id: p.id, name: p.name, description: p.description })),
    touch: 'touch { point: { x, y }, mode: attract|repel|vortex|push|throw|ignite|pour|balls, seconds ≤ 10, strength ≤ 2 } is live input, never saved',
  };
}
