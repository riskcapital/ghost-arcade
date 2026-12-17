/**
 * Review scenes for Interactive on real objects: a wall with a painting, a
 * window and a shelf, and a stack of boxes, each traced from a photo of the
 * real thing (`objects` below, x right / y down on the output). Effects
 * react to the objects; the projector draws nothing on them. Used by the
 * stills harnesses only (GA_REAL_OBJECTS_DIR).
 */
import { defaultInteractive, type InteractiveScene, type InteractiveSurface } from '../mobile/studio/interactive';
import { makeEffect, type EffectKind, type InteractiveEffect } from '../mobile/studio/interactiveEffects';
import { defaultReliefWorld, type ReliefWorld } from '../scene3d/worldModel';

export type TracedObject = { name: string; role: string; points: { x: number; y: number }[]; height?: number };
export type TracedWall = { width: number; height: number; objects: Record<string, TracedObject> };

/** Metres of protrusion to a relief height (the frame is 4 units tall, the photo's wall about 2.5 m, depth = height × 1.6). */
const HEIGHT_BY_ROLE: Record<string, number> = { burnable: 0.05, glass: 0.06, ledge: 0.22, solid: 0.17 };

export function tracedSurfaces(wall: TracedWall): InteractiveSurface[] {
  return Object.entries(wall.objects).map(([id, o]) => ({
    id,
    name: o.name,
    behavior: 'solid',
    points: o.points,
    height: Math.max(0.02, Math.min(0.9, o.height ?? HEIGHT_BY_ROLE[o.role] ?? 0.1)),
  }));
}

/** Effects only, on black: the objects are catchers, nothing flat is thrown, no floor ledge in view. */
export function realObjectsWorld(patch: Partial<ReliefWorld> = {}): ReliefWorld {
  const d = defaultReliefWorld();
  return {
    ...d,
    look: 'effects',
    wall: { ...d.wall, color: '#000000', catcher: true },
    flat: 'off',
    floor: false,
    lens: 0.3,
    fill: { color: '#000000', power: 0 },
    sun: { ...d.sun, sway: 0 },
    ...patch,
  };
}

export function effect(kind: EffectKind, target: string, params: Record<string, number>): InteractiveEffect {
  const e = makeEffect(kind, target, false);
  e.params = { ...e.params, ...params };
  return e;
}

export function realObjectsScene(wall: TracedWall, effects: InteractiveEffect[], world: Partial<ReliefWorld> = {}): InteractiveScene {
  return { ...defaultInteractive(), surfaces: tracedSurfaces(wall), effects, world: realObjectsWorld(world) };
}
