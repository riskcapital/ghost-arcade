/**
 * The paired iPad as a touch pad for an Interactive layer: its Touch Stage
 * messages (`studio_live_input`, liveInput.ts) reach the layer's live
 * pointer, the same path an open Studio's pointer takes, so fingers throw,
 * sweep, pull, push away and swirl the stage's orbs (or the flat effects)
 * with the editor closed.
 *
 * Which layer: the message's `targetLayerId` when it names an Interactive
 * layer; with none, the selected layer if it is Interactive. A message for
 * another layer, or with no Interactive layer to play, is left to the other
 * instruments. Every finger is a pointer at most 8; the Pencil, when down, is
 * one more. Strength is the finger's force (the Pencil's pressure).
 *
 * Live state only: never saved, never an undo step.
 */
import type { Interaction } from '../mobile/studio/interactive';
import type { LiveInput, LiveTool } from '../control/liveInput';
import { setLivePointer } from './interactiveLive';

/** What each Touch Stage tool does on an Interactive layer. */
const MODE: Partial<Record<LiveTool, Interaction['mode']>> = {
  attract: 'attract',
  repel: 'repel',
  vortex: 'vortex',
  shatter: 'throw',
  pour: 'push',
  smoke: 'push',
  ink: 'push',
  fluid: 'push',
  fire: 'push',
  sculpt: 'push',
  spotlight: 'attract',
  bus: 'push',
};
const MAX = 8;

export type StageLayers = { layers: ReadonlyArray<{ id: string; source?: { effectSource?: { interactiveScene?: unknown } | null } | null }>; selectedLayerId?: string | null };

/** The Interactive layer a message plays, if any. */
export function ipadTargetLayer(input: LiveInput, project: StageLayers): string | undefined {
  const interactive = (id: string | null | undefined) => !!id && project.layers.some((l) => l.id === id && !!l.source?.effectSource?.interactiveScene);
  if (input.targetLayerId) return interactive(input.targetLayerId) ? input.targetLayerId : undefined;
  return interactive(project.selectedLayerId) ? project.selectedLayerId! : undefined;
}

/** The message's fingers (and a down Pencil) as the layer's pointer. */
export function ipadPointers(input: LiveInput): Interaction[] {
  const mode = MODE[input.tool] ?? 'push';
  const out: Interaction[] = input.touches.slice(0, MAX).map((t) => ({ id: `ipad-${input.from ?? ''}-${t.id}`, point: { x: t.x, y: t.y }, strength: Math.max(0.2, t.force), mode }));
  const p = input.pencil;
  if (p?.down && out.length < MAX) out.push({ id: `ipad-${input.from ?? ''}-pencil`, point: { x: p.x, y: p.y }, strength: Math.max(0.2, p.pressure), mode });
  return out;
}

/** Route one message; returns the layer it played, if any. */
export function routeIpadStageInput(input: LiveInput, project: StageLayers, now?: number): string | undefined {
  const layerId = ipadTargetLayer(input, project);
  if (!layerId) return undefined;
  setLivePointer(layerId, ipadPointers(input), now);
  return layerId;
}
