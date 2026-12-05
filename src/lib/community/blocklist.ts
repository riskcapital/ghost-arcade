/**
 * The safety blocklist from the signed community catalog: SHA-256 hashes of
 * files taken down for safety (malware, abuse). A blocked file never runs:
 * not from the library, not from a saved project, not from the app's own
 * bundled content. Wherever it was, a "Removed for safety" picture shows in
 * its place.
 *
 * The list is cached here so it holds offline. A newly fetched list is kept
 * (`latest`) but only takes effect (`active`) at the next launch or project
 * open, never in the middle of a show: a running item is already contained
 * by its sandbox.
 *
 * This also keeps the newest catalog `generatedAt` the app has accepted, so
 * an older signed catalog (a replay that still lists a revoked item) is
 * refused (catalogV2.readSignedCatalog).
 */
import { sha256HexSync } from './sha256Sync';

export type BlockReason = 'malware' | 'abuse' | 'legal' | 'other';
export const BLOCK_REASONS: readonly BlockReason[] = ['malware', 'abuse', 'legal', 'other'];

export interface BlockedFile {
  sha256: string;
  reason: BlockReason;
}

export interface SafetyHit {
  sha256: string;
  reason: BlockReason;
}

const STORAGE_KEY = 'ghost-arcade_community_safety_v1';
const MAX_HASH_CACHE = 512;

interface Stored {
  blocked: BlockedFile[];
  generatedAt: string | null;
}

export interface BlocklistStorage {
  read(): string | null;
  write(value: string): void;
}

function browserStorage(): BlocklistStorage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return {
      read: () => localStorage.getItem(STORAGE_KEY),
      write: (v) => localStorage.setItem(STORAGE_KEY, v),
    };
  } catch {
    return null;
  }
}

export function cleanBlockedList(raw: unknown): BlockedFile[] {
  if (!Array.isArray(raw)) return [];
  const out: BlockedFile[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const sha = typeof item?.sha256 === 'string' ? item.sha256.toLowerCase() : '';
    if (!/^[0-9a-f]{64}$/.test(sha) || seen.has(sha)) continue;
    seen.add(sha);
    out.push({ sha256: sha, reason: BLOCK_REASONS.includes(item.reason) ? item.reason : 'other' });
  }
  return out;
}

/** The blocklist and rollback state; one per app (`safetyList`), separate ones in tests. */
export class SafetyBlocklist {
  private latest = new Map<string, BlockReason>();
  private active = new Map<string, BlockReason>();
  private generatedAt: string | null = null;
  private readonly hashes = new Map<string, string>();
  private readonly listeners = new Set<() => void>();
  /** Bumped whenever the enforced list changes; cached verdicts from before are stale. */
  private generation = 0;
  private readonly safeCache = new WeakMap<object, { generation: number; safe: object }>();

  constructor(private readonly storage: BlocklistStorage | null = browserStorage()) {
    this.load();
  }

  private load(): void {
    let stored: Stored | null = null;
    try {
      const text = this.storage?.read();
      stored = text ? JSON.parse(text) : null;
    } catch {
      stored = null;
    }
    const list = cleanBlockedList(stored?.blocked);
    this.latest = new Map(list.map((b) => [b.sha256, b.reason]));
    this.active = new Map(this.latest);
    this.generatedAt = typeof stored?.generatedAt === 'string' ? stored.generatedAt : null;
  }

  private save(): void {
    const value: Stored = {
      blocked: Array.from(this.latest, ([sha256, reason]) => ({ sha256, reason })),
      generatedAt: this.generatedAt,
    };
    try {
      this.storage?.write(JSON.stringify(value));
    } catch {
      /* storage full or unavailable: the list still holds for this run */
    }
  }

  /** The newest catalog `generatedAt` accepted so far (null before the first signed catalog). */
  lastGeneratedAt(): string | null {
    return this.generatedAt;
  }

  /**
   * A signed catalog was accepted: keep its blocklist and `generatedAt`.
   * The new list applies from the next launch or project open (activate()).
   */
  record(catalog: { generatedAt: string; blocked: BlockedFile[] }): void {
    this.latest = new Map(cleanBlockedList(catalog.blocked).map((b) => [b.sha256, b.reason]));
    const next = Date.parse(catalog.generatedAt);
    const prev = this.generatedAt ? Date.parse(this.generatedAt) : NaN;
    if (Number.isFinite(next) && (!Number.isFinite(prev) || next > prev)) this.generatedAt = catalog.generatedAt;
    this.save();
  }

  /** Make the newest list the one enforced (at project open). */
  activate(): void {
    const same = this.latest.size === this.active.size && [...this.latest.keys()].every((k) => this.active.has(k));
    this.active = new Map(this.latest);
    if (!same) {
      this.generation += 1;
      for (const fn of this.listeners) fn();
    }
  }

  /**
   * The source to play for `src`: itself, or the "Removed for safety"
   * placeholder when its code is blocked. Cached per source object, so a
   * render sync can call it every frame.
   */
  safeSource<T extends object>(src: T): T {
    if (this.active.size === 0 || !src || typeof src !== 'object') return src;
    const cached = this.safeCache.get(src);
    if (cached && cached.generation === this.generation) return cached.safe as T;
    const hit = this.checkSource(src as SourceWithCode);
    const safe = hit ? removedForSafetySource(src as SourceWithCode, hit) as T : src;
    this.safeCache.set(src, { generation: this.generation, safe });
    return safe;
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Is this hash on the newest list? (The library check: removal from the library may happen at once.) */
  latestReason(sha256: string): BlockReason | null {
    return this.latest.get(sha256) ?? null;
  }

  hashOf(text: string): string {
    let hash = this.hashes.get(text);
    if (hash) return hash;
    hash = sha256HexSync(text);
    if (this.hashes.size >= MAX_HASH_CACHE) this.hashes.clear();
    this.hashes.set(text, hash);
    return hash;
  }

  /** The enforced block for a file's text, or null. Free when nothing is blocked. */
  check(text: string | null | undefined, list: 'active' | 'latest' = 'active'): SafetyHit | null {
    const map = list === 'active' ? this.active : this.latest;
    if (map.size === 0 || typeof text !== 'string' || !text) return null;
    const sha256 = this.hashOf(text);
    const reason = map.get(sha256);
    return reason ? { sha256, reason } : null;
  }

  /** The first blocked file among a media source's own code (shader, page, sketch files, plugin). */
  checkSource(src: SourceWithCode | null | undefined, list: 'active' | 'latest' = 'active'): SafetyHit | null {
    const map = list === 'active' ? this.active : this.latest;
    if (!src || map.size === 0) return null;
    for (const text of sourceTexts(src)) {
      const hit = this.check(text, list);
      if (hit) return hit;
    }
    return null;
  }
}

export interface SourceWithCode {
  shaderCode?: string;
  jsAnimation?: {
    htmlCode?: string;
    sketch?: { files?: Array<{ text?: string }> };
    plugin?: { code?: string };
    removedForSafety?: unknown;
  } | null;
}

/** Every text a source runs: what a catalog hash can name. */
export function sourceTexts(src: SourceWithCode): string[] {
  const out: string[] = [];
  if (typeof src.shaderCode === 'string') out.push(src.shaderCode);
  const js = src.jsAnimation;
  if (js && !js.removedForSafety) {
    if (typeof js.plugin?.code === 'string') out.push(js.plugin.code);
    if (typeof js.htmlCode === 'string') out.push(js.htmlCode);
    for (const f of js.sketch?.files ?? []) if (typeof f?.text === 'string') out.push(f.text);
  }
  return out;
}

export const REMOVED_FOR_SAFETY = 'Removed for safety';

const REASON_TEXT: Record<BlockReason, string> = {
  malware: 'Ghost Arcade took this item down: it was found to be harmful.',
  abuse: 'Ghost Arcade took this item down for abuse.',
  legal: 'Ghost Arcade took this item down for a legal reason.',
  other: 'Ghost Arcade took this item down.',
};

export function removedForSafetyMessage(reason: BlockReason | string): string {
  return REASON_TEXT[(BLOCK_REASONS as readonly string[]).includes(reason) ? (reason as BlockReason) : 'other'];
}

/**
 * The page shown in a blocked item's place: a plain 2D canvas, no network,
 * no code of the item. Kept as a page so it plays through the same host as
 * any other page.
 */
export function removedForSafetyPage(reason: BlockReason | string): string {
  const detail = JSON.stringify(removedForSafetyMessage(reason));
  return `<!doctype html><html><head><meta charset="utf-8"><title>${REMOVED_FOR_SAFETY}</title></head><body>
<canvas id="c"></canvas>
<script>
(function () {
  var c = document.getElementById('c');
  var g = c.getContext('2d');
  function draw() {
    var w = c.width = window.innerWidth || 1280, h = c.height = window.innerHeight || 720;
    g.fillStyle = '#141418'; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(255,255,255,0.06)'; g.lineWidth = Math.max(8, w / 80);
    for (var x = -h; x < w; x += g.lineWidth * 4) { g.beginPath(); g.moveTo(x, h); g.lineTo(x + h, 0); g.stroke(); }
    var s = Math.max(18, Math.min(w / 16, h / 7));
    g.fillStyle = '#f2f2f2'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '600 ' + s + 'px system-ui, -apple-system, sans-serif';
    g.fillText(${JSON.stringify(REMOVED_FOR_SAFETY)}, w / 2, h / 2 - s * 0.35);
    g.fillStyle = 'rgba(242,242,242,0.7)'; g.font = Math.round(s * 0.36) + 'px system-ui, -apple-system, sans-serif';
    g.fillText(${detail}, w / 2, h / 2 + s * 0.55);
  }
  draw();
  window.addEventListener('resize', draw);
})();
</script></body></html>`;
}

/**
 * A blocked source made safe: the same id and name, the blocked code gone,
 * the placeholder page in its place. The hit is kept so the editor can say
 * why.
 */
export function removedForSafetySource<T extends SourceWithCode>(src: T, hit: SafetyHit): T {
  const { shaderCode: _dropped, ...rest } = src as T & { shaderCode?: string };
  return {
    ...rest,
    type: 'threejs',
    jsAnimation: {
      animationType: 'threejs',
      htmlCode: removedForSafetyPage(hit.reason),
      removedForSafety: { sha256: hit.sha256, reason: hit.reason },
    },
  } as unknown as T;
}

/** The app's blocklist. */
export const safetyList = new SafetyBlocklist();
