/**
 * Stable ids and package paths, and the JSON form the package stores (keys sorted, numbers
 * rounded), so exporting the same project twice gives the same bytes.
 */

/** The schema's id rule: `^[A-Za-z0-9._:/-]{1,160}$`. Desktop ids pass as they are. */
export function safeId(raw: string, fallback = 'id'): string {
  const cleaned = String(raw ?? '').replace(/[^A-Za-z0-9._:/-]/g, '-').replace(/-+/g, '-').slice(0, 160);
  return cleaned || fallback;
}

/** 32-bit FNV-1a as 8 hex digits: a short, stable name for something with no id of its own. */
export function hashId(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** A path segment the package allows: lower case `[a-z0-9_-]`. Distinct ids that differ only in
 *  case or punctuation get a hash suffix so two files never collide. */
export function pathSegment(id: string): string {
  const lower = id.toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'x';
  return lower === id ? lower : `${lower}-${hashId(id)}`;
}

/** Numbers as the package stores them: 6 decimals, no negative zero. */
export function roundNumber(n: number, digits = 6): number {
  if (!Number.isFinite(n)) return 0;
  const k = 10 ** digits;
  const r = Math.round(n * k) / k;
  return Object.is(r, -0) ? 0 : r;
}

/** A deep copy with object keys sorted, numbers rounded and undefined left out. */
export function canonical<T>(value: T, digits = 6): T {
  const walk = (v: unknown): unknown => {
    if (typeof v === 'number') return roundNumber(v, digits);
    if (Array.isArray(v)) return v.map((x) => (x === undefined ? null : walk(x)));
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(v as Record<string, unknown>).sort()) {
        const x = (v as Record<string, unknown>)[key];
        if (x !== undefined) out[key] = walk(x);
      }
      return out;
    }
    return v;
  };
  return walk(value) as T;
}

/** The JSON text of a package file: canonical and compact (`pretty` for files people read). */
export function canonicalJson(value: unknown, pretty = false): string {
  return pretty ? `${JSON.stringify(canonical(value), null, 2)}\n` : JSON.stringify(canonical(value));
}
