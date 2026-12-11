// Which surfaces play a clip of their own this frame. Pure, so the cap and the order are tested.
import { MOBILE_SHADERS } from '../standaloneShaderList';
import { EDITION } from '../edition';
import { forgetSurfaceClip, surfaceClipAllowed, uid, type Clip, type Show } from './model';

/** What can be put on a surface: the deck mix, a library visual, or a clip of this set. */
export type SurfaceChoice = { deck: true } | { shader: string } | { clip: string };

export type SurfaceClipPlan = {
  /** Clip ids that get a render, in the order their first surface appears. */
  playing: string[];
  /** Indexes of surfaces whose clip is over the cap: they show their deck source instead. */
  capped: number[];
  /** Different playable clips the surfaces ask for. */
  wanted: number;
  cap: number;
};

/**
 * Surfaces earlier in the list win: the first `cap` different clips play, and every surface
 * showing one of them shares its render. A clip this device cannot run, or a live camera, never
 * counts against the cap; its surface shows its deck source.
 */
export function planSurfaceClips(show: Pick<Show, 'mapping' | 'surfaces' | 'clips'>, cap: number): SurfaceClipPlan {
  const limit = Math.max(0, Math.floor(cap));
  if (!show.mapping) return { playing: [], capped: [], wanted: 0, cap: limit };
  const playing: string[] = [],
    capped: number[] = [],
    wanted = new Set<string>();
  show.surfaces.forEach((surface, index) => {
    // A show's crossfade plays the clip it is leaving too (Ghost Arcade Pro; never set in the phone app).
    for (const id of [surface.clipId, surface.fadeFrom?.clipId]) {
      if (!surface.enabled || !id || !surfaceClipAllowed(show.clips.find((c) => c.id === id))) continue;
      wanted.add(id);
      if (playing.includes(id)) continue;
      if (playing.length < limit) playing.push(id);
      else if (id === surface.clipId) capped.push(index);
    }
  });
  return { playing, capped, wanted: wanted.size, cap: limit };
}

/**
 * The surface clips to keep loaded: the plan's, then clips starting soon (a show's preload, Ghost
 * Arcade Pro) while the cap has room. A preloaded clip is loaded but never drawn.
 */
export function preloadWanted(plan: SurfaceClipPlan, preload: readonly string[], clips: readonly Clip[]): string[] {
  const out = [...plan.playing];
  for (const id of preload) {
    if (out.length >= plan.cap) break;
    if (!out.includes(id) && surfaceClipAllowed(clips.find((c) => c.id === id))) out.push(id);
  }
  return out;
}

/** Same plan, same answer: lets the owner skip work when nothing changed. */
export const planKey = (plan: SurfaceClipPlan) => `${plan.cap}|${plan.playing.join(',')}|${plan.capped.join(',')}`;

/** The line shown when the cap is reached, or '' when every surface clip plays. */
export function surfaceCapMessage(plan: SurfaceClipPlan, device = 'This device'): string {
  if (!plan.capped.length) return '';
  const surfaces = plan.capped.map((i) => i + 1);
  const list = surfaces.length === 1 ? `Surface ${surfaces[0]} shows` : `Surfaces ${surfaces.slice(0, -1).join(', ')} and ${surfaces.at(-1)} show`;
  return `${device} plays ${plan.cap} different surface clips at once. ${list} the deck instead.`;
}

/** The set's clip for a library shader: an existing plain one (no imported picture), or a new one. */
export function libraryClip(clips: Clip[], shaderId: string): { clip: Clip; added: boolean } | null {
  const shader = MOBILE_SHADERS.find((s) => s.id === shaderId);
  if (!shader || shader.requiresImage) return null;
  const existing = clips.find((c) => c.kind === 'shader' && c.shaderId === shaderId && !c.assetId);
  if (existing) return { clip: existing, added: false };
  return { clip: { id: uid(), shaderId, name: shader.name, kind: 'shader' }, added: true };
}

/** What a clip plays, for "the same visual": a library visual by id, a file by the clip it was copied from. */
export const clipSource = (c: Clip) => (c.kind === 'shader' && !c.assetId && !c.src && c.shaderId ? `shader:${c.shaderId}` : c.copyOf ?? c.id);

/** The set without the surface copies no surface shows any more. */
export function dropUnusedCopies(clips: Clip[], surfaces: Show['surfaces']): Clip[] {
  const shown = new Set(surfaces.flatMap((s) => [s.clipId, s.fadeFrom?.clipId]).filter(Boolean));
  const kept = clips.filter((c) => !c.copyOf || shown.has(c.id));
  return kept.length === clips.length ? clips : kept;
}

/**
 * The set with `choice` on surface `index`: the deck mix takes the surface's own clip off; a
 * library visual reuses (or adds) its clip; a clip of this set must be one a surface can play.
 * With `ownCopy` (Ghost Arcade Pro) the surface gets its own copy instead, so two surfaces showing
 * the same visual or video each keep their own values and playback.
 * Returns the set unchanged when the choice cannot go there.
 */
export function putOnSurface(show: Pick<Show, 'clips' | 'surfaces'>, index: number, choice: SurfaceChoice, ownCopy = EDITION === 'ipad-pro'): Pick<Show, 'clips' | 'surfaces'> {
  const surface = show.surfaces[index];
  if (!surface) return show;
  if ('deck' in choice) {
    if (!surface.clipId) return show;
    const surfaces = [...show.surfaces];
    surfaces[index] = forgetSurfaceClip([surface], surface.clipId)[0];
    return { clips: ownCopy ? dropUnusedCopies(show.clips, surfaces) : show.clips, surfaces };
  }
  let clips = show.clips;
  let clip: Clip | undefined;
  const current = surface.clipId ? clips.find((c) => c.id === surface.clipId) : undefined;
  if (ownCopy) {
    const source: Clip | undefined = 'shader' in choice ? libraryClip([], choice.shader)?.clip : clips.find((c) => c.id === choice.clip);
    if (!source || !surfaceClipAllowed(source)) return show;
    const from = 'shader' in choice ? `shader:${choice.shader}` : source.copyOf ?? source.id;
    // Already showing its own copy of this: nothing changes (its values stay).
    if (current?.copyOf && clipSource(current) === clipSource({ ...source, copyOf: from })) return show;
    clip = { ...source, id: uid(), copyOf: from };
    clips = [...clips, clip];
  } else if ('shader' in choice) {
    const found = libraryClip(clips, choice.shader);
    if (!found) return show;
    clip = found.clip;
    if (found.added) clips = [...clips, clip];
  } else clip = clips.find((c) => c.id === choice.clip);
  if (!surfaceClipAllowed(clip)) return show;
  const surfaces = [...show.surfaces];
  surfaces[index] = { ...surface, clipId: clip.id };
  return { clips: ownCopy ? dropUnusedCopies(clips, surfaces) : clips, surfaces };
}

/**
 * "Same on all": the values of surface clip `clipId` on every other surface showing the same visual
 * or file. Returns the set (unchanged when no other surface shows it) and how many surfaces took them.
 */
export function sameOnAllSurfaces(show: Pick<Show, 'clips' | 'surfaces'>, clipId: string): { clips: Clip[]; count: number } {
  const from = show.clips.find((c) => c.id === clipId);
  if (!from) return { clips: show.clips, count: 0 };
  const targets = new Set(show.surfaces.map((s) => s.clipId).filter((id): id is string => !!id && id !== clipId));
  let count = 0;
  const clips = show.clips.map((c) => {
    if (!targets.has(c.id) || clipSource(c) !== clipSource(from)) return c;
    count += show.surfaces.filter((s) => s.clipId === c.id).length;
    const next = { ...c };
    if (from.params && Object.keys(from.params).length) next.params = structuredClone(from.params); else delete next.params;
    return next;
  });
  return { clips: count ? clips : show.clips, count };
}

/** How many other surfaces show the same visual or file as `clipId` (for the "Same on all" button). */
export function sameSourceSurfaces(show: Pick<Show, 'clips' | 'surfaces'>, clipId: string): number {
  const from = show.clips.find((c) => c.id === clipId);
  if (!from) return 0;
  return show.surfaces.filter((s) => s.clipId && s.clipId !== clipId && (() => { const c = show.clips.find((x) => x.id === s.clipId); return !!c && clipSource(c) === clipSource(from); })()).length;
}
