/**
 * Every use of a picture in a show is its own instance (Justin, 2026-12-11): the same video on two
 * surfaces, or in two sections, keeps its own media time; the same shader keeps its own parameters
 * and its own motion, never a copy of the other use.
 *
 * A use is keyed by surface, picture, its starting parameters and its effects. On one surface the
 * same key in two segments in a row is one instance (the picture carries on); two segments with the
 * same key that overlap (a crossfade from a picture into itself) get two.
 */
import type { IpadProgram, IpadSurfaceState } from '../../../../ipadShow/ipadShowSchema';

const sig = (v: unknown) => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));

/** The use a surface state makes of its picture, or null when it shows none. */
export function useKey(state: IpadSurfaceState): string | null {
  const c = state.content;
  if (!c || !('media' in c)) return null;
  const fx = state.effects?.filter((e) => e.enabled).map((e) => [e.type, e.params, e.opacity ?? 1]) ?? [];
  return `${state.surface}|${c.media}|${sig(c.params ?? {})}|${sig(fx)}`;
}

const trackKeys = new WeakMap<IpadProgram['tracks'][number], (string | null)[]>();

/** The use keys of a track's segments, in order: an overlap with the same key takes a second instance. */
export function segmentUseKeys(track: IpadProgram['tracks'][number]): (string | null)[] {
  let keys = trackKeys.get(track);
  if (keys) return keys;
  keys = [];
  track.segments.forEach((g, i) => {
    const key = useKey(g.state);
    const prev = i ? track.segments[i - 1] : null;
    const overlaps = !!prev && prev.end > g.start && keys![i - 1] === key;
    keys!.push(key && overlaps ? `${key}|alt` : key);
  });
  trackKeys.set(track, keys);
  return keys;
}

/** Every use in the show's programs and presets (deduplicated), with the state that starts it. */
export function allUses(presets: readonly { states: IpadSurfaceState[] }[], programs: readonly IpadProgram[]): Map<string, IpadSurfaceState> {
  const out = new Map<string, IpadSurfaceState>();
  for (const p of presets) for (const st of p.states) { const k = useKey(st); if (k && !out.has(k)) out.set(k, st); }
  for (const program of programs) for (const track of program.tracks) {
    const keys = segmentUseKeys(track);
    track.segments.forEach((g, i) => { const k = keys[i]; if (k && !out.has(k)) out.set(k, g.state); });
  }
  return out;
}
