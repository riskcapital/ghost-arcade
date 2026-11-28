/**
 * Find latest with the signed community catalog: brings in new and updated
 * shaders, p5.js sketches, three.js pages and effects, and removes ones that
 * were taken down. Shaders go to the shader library; sketches and pages go
 * to the sketch library (the media tray's JS tab); effects go to the custom
 * effects in the effect picker. Layers and clips that use an item keep their
 * own copy, so removing one never breaks a show.
 */
import { CatalogTrustError, communityJsSource, downloadVerified, readSignedCatalog, type CommunityCatalog, type CommunityEntry, type ReadCatalogOptions } from './catalogV2';
import type { SafetyBlocklist } from './blocklist';
import type { StoredSketch } from '../stores/sketchLibrary';

export interface CommunitySyncResult {
  added: number;
  updated: number;
  removed: number;
  skipped: number;
  total: number;
  /** Items left out because they failed a check; named so they can be reported. */
  rejected: string[];
  /** Library items removed because their file was blocked for safety. */
  blocked: number;
}

/** A shader as the shader library keeps it. */
export interface CommunityShaderRecord {
  id: string;
  name: string;
  description: string;
  code: string;
  thumbnail?: string;
  tags: string[];
  version: number;
  author?: string;
  authorUrl?: string;
  licence?: 'MIT' | 'CC0';
  createdAt: number;
}

export interface CommunitySyncDeps {
  fetch: typeof fetch;
  /** Local cloud/community shaders: id → version. */
  shaderVersions(): Map<string, number>;
  putShader(record: CommunityShaderRecord, isNew: boolean): Promise<void>;
  removeShader(id: string): Promise<void>;
  /** Community sketches and pages already kept. */
  loadSketches(): Promise<StoredSketch[]>;
  putSketch(sketch: StoredSketch): Promise<boolean>;
  removeSketch(id: string): Promise<void>;
  /** Tell the tray what changed. */
  sketchesChanged(change: { put: StoredSketch[]; removed: string[] }): void;
  /** Community effects already installed: catalog id -> version. */
  effectVersions?(): Map<string, number>;
  /** Install an effect file. A message when it can't be (unreadable, or its name is taken). */
  putEffect?(entry: CommunityEntry, code: string): string | null;
  removeEffect?(id: string): void;
  /**
   * The safety blocklist: the catalog's `blocked` list is kept there (for
   * offline use and for projects and bundled content), and library items
   * whose file is on it are removed.
   */
  safety?: SafetyBlocklist;
  /** Every kept sketch, plugin and page, the person's own too (for the blocklist). Defaults to loadSketches. */
  loadAllSketches?(): Promise<StoredSketch[]>;
  /** Every shader in the library (bundled and the person's own too): id → code. */
  shaderCodes?(): Map<string, string>;
  /** Remove a blocked shader from the library, whatever its source. */
  removeBlockedShader?(id: string): Promise<void>;
  /** Installed community effects: id → the SHA-256 of the file they were installed from. */
  effectHashes?(): Map<string, string>;
  now?: () => number;
}

/**
 * Fetch {base}/catalog/v2. Null when the site has no signed catalog to offer
 * (older site, or not signed yet), so the caller uses the v1 shader feed.
 */
export async function fetchCommunityCatalog(base: string, fetchImpl: typeof fetch, options: ReadCatalogOptions = {}): Promise<CommunityCatalog | null> {
  let res: Response;
  try {
    res = await fetchImpl(`${base}/catalog/v2`, { cache: 'no-store' });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/Failed to fetch|NetworkError|TypeError/i.test(msg)) throw new Error('offline');
    throw e;
  }
  if (res.status === 404) {
    // Once a signed catalog has been accepted, falling back to the unsigned feed would be a downgrade.
    if (options.lastGeneratedAt) throw new CatalogTrustError('The signed catalog is missing');
    return null;
  }
  if (!res.ok) throw new Error(`Catalog responded ${res.status}`);
  return readSignedCatalog(await res.json(), new URL(res.url || base).origin, options);
}

export async function syncCommunityCatalog(catalog: CommunityCatalog, deps: CommunitySyncDeps): Promise<CommunitySyncResult> {
  const now = deps.now ?? Date.now;
  const result: CommunitySyncResult = { added: 0, updated: 0, removed: 0, skipped: 0, total: catalog.entries.length, rejected: [], blocked: 0 };
  deps.safety?.record(catalog);

  const shaderVersions = deps.shaderVersions();
  const effectVersions = deps.effectVersions?.() ?? new Map<string, number>();
  const stored = await deps.loadSketches();
  const sketchVersions = new Map<string, number>();
  for (const s of stored) {
    const c = s.jsAnimation.origin?.community;
    if (c) sketchVersions.set(c.id, c.version);
  }

  const put: StoredSketch[] = [];
  for (const entry of catalog.entries) {
    // Without an effects library to put them in, effects wait for a newer app.
    if (entry.kind === 'effect' && !deps.putEffect) continue;
    const local = entry.kind === 'isf' ? shaderVersions.get(entry.id)
      : entry.kind === 'effect' ? effectVersions.get(entry.id)
      : sketchVersions.get(entry.id);
    if (local !== undefined && local >= entry.version) {
      result.skipped++;
      continue;
    }
    let code: string;
    try {
      code = await downloadVerified(entry, deps.fetch);
    } catch (e) {
      if (e instanceof CatalogTrustError) result.rejected.push(entry.name);
      else console.warn(`[community-sync] skipped ${entry.name}:`, e);
      continue;
    }

    if (entry.kind === 'isf') {
      await deps.putShader(shaderRecord(entry, code), local === undefined);
    } else if (entry.kind === 'effect') {
      const problem = deps.putEffect!(entry, code);
      if (problem) {
        console.warn(`[community-sync] skipped ${entry.name}: ${problem}`);
        result.rejected.push(entry.name);
        continue;
      }
    } else {
      let jsAnimation;
      try {
        jsAnimation = communityJsSource(entry, code, now());
      } catch (e) {
        // A plugin whose own header doesn't check out never reaches the library.
        if (e instanceof CatalogTrustError) result.rejected.push(entry.name);
        else console.warn(`[community-sync] skipped ${entry.name}:`, e);
        continue;
      }
      const sketch: StoredSketch = {
        id: entry.id,
        name: entry.name,
        jsAnimation,
        ...(entry.thumbnailUrl ? { thumbnail: entry.thumbnailUrl } : {}),
        addedAt: entry.dateAdded || now(),
      };
      if (!(await deps.putSketch(sketch))) continue;
      put.push(sketch);
    }
    if (local === undefined) result.added++;
    else result.updated++;
  }

  const removed: string[] = [];
  for (const id of catalog.withdrawn) {
    if (shaderVersions.has(id)) {
      await deps.removeShader(id);
      result.removed++;
    }
    if (sketchVersions.has(id)) {
      await deps.removeSketch(id);
      removed.push(id);
      result.removed++;
    }
    if (effectVersions.has(id) && deps.removeEffect) {
      deps.removeEffect(id);
      result.removed++;
    }
  }

  // Blocked for safety: out of the library, whatever its id or where it came from.
  if (deps.safety) {
    const safety = deps.safety;
    const gone = new Set(removed);
    const all = deps.loadAllSketches ? await deps.loadAllSketches() : stored;
    const byId = new Map([...all, ...put].map((s) => [s.id, s]));
    for (const s of byId.values()) {
      if (gone.has(s.id) || !safety.checkSource({ jsAnimation: s.jsAnimation }, 'latest')) continue;
      await deps.removeSketch(s.id);
      removed.push(s.id);
      gone.add(s.id);
      result.blocked++;
    }
    for (const [id, code] of deps.shaderCodes?.() ?? []) {
      if (!safety.check(code, 'latest')) continue;
      await (deps.removeBlockedShader ?? deps.removeShader)(id);
      result.blocked++;
    }
    for (const [id, sha] of deps.effectHashes?.() ?? []) {
      if (!safety.latestReason(sha) || !deps.removeEffect) continue;
      deps.removeEffect(id);
      result.blocked++;
    }
  }

  const putKept = put.filter((s) => !removed.includes(s.id));
  if (putKept.length || removed.length) deps.sketchesChanged({ put: putKept, removed });
  return result;
}

function shaderRecord(entry: CommunityEntry, code: string): CommunityShaderRecord {
  return {
    id: entry.id,
    name: entry.name,
    description: entry.description,
    code,
    ...(entry.thumbnailUrl ? { thumbnail: entry.thumbnailUrl } : {}),
    tags: entry.tags,
    version: entry.version,
    ...(entry.author?.name ? { author: entry.author.name } : {}),
    ...(entry.author?.url ? { authorUrl: entry.author.url } : {}),
    ...(entry.licence ? { licence: entry.licence } : {}),
    createdAt: entry.dateAdded,
  };
}
