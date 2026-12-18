/**
 * The bundled dancer loops (built by scripts/dancer/build-dancer-library.mjs)
 * and the clip a layer plays: loaded on first use and kept, so the frame
 * code can ask for a clip every frame and simply gets null until it is in.
 */
import { decodeClip, type DancerClip, type EncodedClip } from './motion';

export { DANCER_LIBRARY, DEFAULT_DANCER, DANCER_CREDITS, type DancerLibraryEntry } from './catalog';

const files = import.meta.glob('./library/*.json', { import: 'default' }) as Record<string, () => Promise<EncodedClip>>;

const cache = new Map<string, DancerClip | null>();
const loading = new Map<string, Promise<DancerClip | null>>();

/** Load a bundled loop (resolves null for an unknown id). */
export function loadDancerClip(id: string): Promise<DancerClip | null> {
  if (cache.has(id)) return Promise.resolve(cache.get(id) ?? null);
  let p = loading.get(id);
  if (!p) {
    const file = files[`./library/${id}.json`];
    p = (file ? file() : Promise.resolve(null))
      .then((data) => decodeClip(data))
      .catch(() => null)
      .then((clip) => { cache.set(id, clip); loading.delete(id); return clip; });
    loading.set(id, p);
  }
  return p;
}

/** A bundled loop now if it is loaded, else null (and it starts loading). */
export function dancerClipNow(id: string): DancerClip | null {
  if (cache.has(id)) return cache.get(id) ?? null;
  void loadDancerClip(id);
  return null;
}

const imported = new WeakMap<object, DancerClip | null>();

/** A layer's own imported loop (kept in its settings as an encoded clip), decoded once. */
export function importedDancerClip(encoded: unknown): DancerClip | null {
  if (!encoded || typeof encoded !== 'object') return null;
  if (!imported.has(encoded)) imported.set(encoded, decodeClip(encoded));
  return imported.get(encoded) ?? null;
}
