/**
 * Icons for slides, from the icon catalog in ./icons: twenty open-source
 * sets (Lucide, Tabler, Phosphor, Heroicons, Iconoir, Bootstrap, Material
 * Symbols, Carbon, Fluent, Ionicons, Octicons, Radix), each with its license
 * beside it, built by scripts/build-deck-icons.mjs. Nothing loads until the
 * picker opens: first the names and the words they're known by, then each
 * set's drawings as its icons are shown. A placed icon carries its own
 * drawing, so the slides and exports need no catalog.
 *
 * An icon's drawing is a short list of SVG shapes with their numbers. It
 * comes from decks, files and the AI, so it is checked strictly: only these
 * shapes, these attributes and plain numbers and path data. Nothing else can
 * reach the page.
 */
import { iconArt, iconArtSvg, type DeckIconLook, type IconColors } from './deckIconArt';

export type DeckIconNode = [string, Record<string, string>];

const TAGS = new Set(['path', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'rect']);
const ATTRS = new Set(['d', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'width', 'height', 'points']);
// Path data and numbers: letters for path commands, digits, signs, dots, commas, spaces.
const VALUE = /^[MmLlHhVvCcSsQqTtAaZz0-9eE.,\s+-]{1,4000}$/;

/** The drawing, if it is one; anything not allowed is dropped. */
export function cleanIconNodes(raw: unknown): DeckIconNode[] {
  if (!Array.isArray(raw)) return [];
  const out: DeckIconNode[] = [];
  for (const node of raw.slice(0, 40)) {
    if (!Array.isArray(node) || typeof node[0] !== 'string' || !TAGS.has(node[0])) continue;
    const attrs: Record<string, string> = {};
    const src = node[1] && typeof node[1] === 'object' ? (node[1] as Record<string, unknown>) : {};
    for (const [k, v] of Object.entries(src)) {
      const value = typeof v === 'number' ? String(v) : v;
      if (ATTRS.has(k) && typeof value === 'string' && VALUE.test(value)) attrs[k] = value;
    }
    if (!Object.keys(attrs).length) continue;
    // A shape drawn as a filled area (most sets but the line ones), and how its holes are cut.
    if (src.paint === 'fill') attrs.paint = 'fill';
    if (src.paint === 'fill' && src['fill-rule'] === 'evenodd') attrs['fill-rule'] = 'evenodd';
    out.push([node[0], attrs]);
  }
  return out;
}

/** The icon as a whole SVG file, drawn in one color as lines (kept for older callers). */
export function iconSvgFile(nodes: DeckIconNode[], color: string, strokeWidth = 2, size = 240): string {
  const c = /^#[0-9a-f]{6}$/i.test(color) ? color : '#ffffff';
  return iconArtSvg(iconArt(cleanIconNodes(nodes), 'line', { color: c }), { accent: c, accent2: c, ink: c, muted: c, surface: '#000000' }, Math.max(0.25, Math.min(4, strokeWidth)), size);
}

/** A placed icon as a picture, in its look and the deck's colors (for exports). */
export function iconPictureSvg(el: { nodes: DeckIconNode[]; look?: DeckIconLook; color: string; color2?: string; strokeWidth: number }, colors: IconColors, size = 480): string {
  return iconArtSvg(iconArt(cleanIconNodes(el.nodes), el.look, { color: el.color, color2: el.color2 }), colors, Math.max(0.25, Math.min(4, el.strokeWidth || 2)), size);
}

// ── The catalog ────────────────────────────────────────────────────────

export interface DeckIconSetInfo {
  id: string;
  /** Sets from one family share a license file (Tabler and Tabler filled). */
  family: string;
  label: string;
  /** SPDX id: MIT, ISC or Apache-2.0. */
  license: string;
  url: string;
  version: string;
  /** How the set draws: as lines, or as filled areas. */
  drawn: 'line' | 'fill';
  /** Its line thickness on the 24 grid. */
  stroke: number;
  names: string[];
}

export interface DeckIconIndex {
  sets: DeckIconSetInfo[];
  /** Words each name is known by, shared by every set that has it. */
  words: Record<string, string>;
  /** Older names (Lucide's renames) and the icon each now is. */
  aliases: Record<string, string>;
}

export interface DeckIconEntry {
  set: string;
  name: string;
  /** Its name and the words it is known by, for searching. */
  words: string;
  /** Its drawing, once its set has loaded. */
  nodes?: DeckIconNode[];
}

/** The name without its style ending, so "rocket-fill" is found as "rocket" (as the build script does). */
export function iconBaseName(name: string): string {
  return name.replace(/(?:[-_](?:fill|filled|outline|outlined|solid|regular|bold|light|thin|duotone|sharp))+$/, '') || name;
}

let indexLoading: Promise<DeckIconIndex> | null = null;
/** The catalog's names and words, loaded once, on first use. */
export function loadIconIndex(): Promise<DeckIconIndex> {
  indexLoading ??= import('./icons/index.json').then((m) => (m.default ?? m) as unknown as DeckIconIndex);
  return indexLoading;
}

let entriesMemo: { index: DeckIconIndex; entries: DeckIconEntry[] } | null = null;
/** Every icon in the catalog, in set order. */
export function iconEntries(index: DeckIconIndex): DeckIconEntry[] {
  if (entriesMemo?.index === index) return entriesMemo.entries;
  const entries: DeckIconEntry[] = [];
  for (const s of index.sets) {
    for (const name of s.names) entries.push({ set: s.id, name, words: index.words[iconBaseName(name)] ?? name.replace(/-/g, ' ') });
  }
  entriesMemo = { index, entries };
  return entries;
}

/** Sets drawn as outlines that come with a filled set of the same icons. */
const FILLED_TWIN: Record<string, string> = {
  tabler: 'tabler-filled', phosphor: 'phosphor-fill', heroicons: 'heroicons-solid', iconoir: 'iconoir-solid',
  material: 'material-fill', fluent: 'fluent-filled', ionicons: 'ionicons-filled',
};
const OUTLINE_TWIN = Object.fromEntries(Object.entries(FILLED_TWIN).map(([a, b]) => [b, a]));
let twinMemo: { index: DeckIconIndex; byKey: Map<string, DeckIconEntry> } | null = null;
/**
 * The same icon as its set's designers drew it for a look: "Filled" takes a
 * set's own filled drawing where it has one (Phosphor's fill weight,
 * Bootstrap's -fill icons); any other look takes the outline back.
 */
export function iconForLook(index: DeckIconIndex, entry: DeckIconEntry, look: DeckIconLook | undefined): DeckIconEntry {
  if (twinMemo?.index !== index) twinMemo = { index, byKey: new Map(iconEntries(index).map((e) => [`${e.set}:${e.name}`, e])) };
  const find = (set: string | undefined, name: string) => (set ? twinMemo!.byKey.get(`${set}:${name}`) : undefined);
  if (look === 'filled') {
    return find(FILLED_TWIN[entry.set], entry.name) ?? (entry.set === 'bootstrap' && !entry.name.endsWith('-fill') ? find('bootstrap', `${entry.name}-fill`) : undefined) ?? entry;
  }
  return find(OUTLINE_TWIN[entry.set], entry.name) ?? (entry.set === 'bootstrap' && entry.name.endsWith('-fill') ? find('bootstrap', entry.name.slice(0, -5)) : undefined) ?? entry;
}

const DRAWINGS = import.meta.glob<{ default: { drawn: 'line' | 'fill'; icons: [string, DeckIconNode[]][] } }>(['./icons/*.json', '!./icons/index.json']);
const drawingsLoading = new Map<string, Promise<Map<string, DeckIconNode[]>>>();
/** One set's drawings, by name, loaded once. */
export function loadIconDrawings(set: string): Promise<Map<string, DeckIconNode[]>> {
  let p = drawingsLoading.get(set);
  if (!p) {
    const load = DRAWINGS[`./icons/${set}.json`];
    p = load
      ? load().then((m) => {
        const data = m.default ?? (m as unknown as { drawn: 'line' | 'fill'; icons: [string, DeckIconNode[]][] });
        // A filled set's shapes are filled unless they say otherwise.
        const fill = data.drawn === 'fill';
        return new Map(data.icons.map(([name, nodes]) => [name, nodes.map(([tag, a]): DeckIconNode => {
          if (a.paint === 'line') { const { paint: _drop, ...rest } = a; void _drop; return [tag, rest]; }
          return fill && !a.paint ? [tag, { ...a, paint: 'fill' }] : [tag, a];
        })]));
      })
      : Promise.reject(new Error(`No icon set "${set}"`));
    p.catch(() => drawingsLoading.delete(set));
    drawingsLoading.set(set, p);
  }
  return p;
}

/** Fills in the drawings of these entries (their sets load as needed). */
export async function withDrawings(entries: DeckIconEntry[]): Promise<DeckIconEntry[]> {
  const sets = [...new Set(entries.filter((e) => !e.nodes).map((e) => e.set))];
  const loaded = new Map(await Promise.all(sets.map(async (s) => [s, await loadIconDrawings(s)] as const)));
  for (const e of entries) if (!e.nodes) e.nodes = loaded.get(e.set)?.get(e.name) ?? [];
  return entries;
}

/** Lucide, with drawings: the set decks have used from the start. */
export async function loadIconSet(): Promise<DeckIconEntry[]> {
  const index = await loadIconIndex();
  return withDrawings(iconEntries(index).filter((e) => e.set === 'lucide'));
}

export interface IconSearch {
  /** Only these sets (all when empty or left out). */
  sets?: readonly string[];
  limit?: number;
}

/** Icons for a search: names first, then the words they are known by; one name's drawings from each set together. */
export function searchIcons(entries: DeckIconEntry[], query: string, options: IconSearch | number = {}): DeckIconEntry[] {
  const { sets, limit = 160 } = typeof options === 'number' ? { limit: options } : options;
  const only = sets?.length ? new Set(sets) : null;
  const pool = only ? entries.filter((e) => only.has(e.set)) : entries;
  const setOrder = new Map<string, number>();
  for (const e of entries) if (!setOrder.has(e.set)) setOrder.set(e.set, setOrder.size);
  const q = query.trim().toLowerCase();
  if (!q) {
    const starters = pool.filter((i) => STARTERS.has(iconBaseName(i.name)) && i.name === iconBaseName(i.name));
    // One of each starter first (from the first set that has it), then the rest.
    const seen = new Set<string>();
    const first = starters.filter((i) => !seen.has(i.name) && seen.add(i.name));
    const firstSet = new Set(first);
    return first.concat(pool.filter((i) => !firstSet.has(i))).slice(0, limit);
  }
  const terms = q.split(/\s+/);
  const scored: { icon: DeckIconEntry; score: number }[] = [];
  const dashed = q.replace(/\s+/g, '-');
  for (const icon of pool) {
    const name = icon.name.replace(/-/g, ' ');
    if (!terms.every((t) => icon.words.includes(t) || name.includes(t))) continue;
    const base = iconBaseName(icon.name).replace(/-/g, ' ');
    const score = icon.name === dashed || base === q ? 0 : name.startsWith(q) ? 1 : name.includes(q) ? 2 : 3;
    scored.push({ icon, score });
  }
  return scored.sort((a, b) => a.score - b.score || iconBaseName(a.icon.name).length - iconBaseName(b.icon.name).length ||
    iconBaseName(a.icon.name).localeCompare(iconBaseName(b.icon.name)) || (setOrder.get(a.icon.set) ?? 0) - (setOrder.get(b.icon.set) ?? 0))
    .slice(0, limit).map((s) => s.icon);
}

/** What the picker shows before anything is typed: the icons talks use most. */
const STARTERS = new Set([
  'rocket', 'target', 'trending-up', 'trending-down', 'chart-line', 'chart-pie', 'chart-column', 'users', 'user', 'globe', 'lightbulb',
  'check', 'circle-check', 'x', 'shield-check', 'lock', 'zap', 'clock', 'calendar', 'dollar-sign', 'piggy-bank', 'wallet', 'briefcase',
  'building-2', 'handshake', 'heart', 'star', 'award', 'trophy', 'flag', 'map-pin', 'mail', 'phone', 'message-circle', 'sparkles',
  'settings', 'wrench', 'layers', 'puzzle', 'leaf', 'recycle', 'graduation-cap', 'book-open', 'cpu', 'cloud', 'database', 'server',
  'smartphone', 'monitor', 'search', 'eye', 'thumbs-up', 'gift', 'shopping-cart', 'package', 'truck', 'factory', 'flask-conical',
  'arrow-right', 'arrow-up-right', 'repeat', 'refresh-cw', 'git-branch', 'link', 'play', 'music', 'camera', 'image', 'mic',
]);

/**
 * An icon by name: "set:name" from that set, a plain name from Lucide first
 * (older names too), then from any set that has it, then the best match for
 * its words. Null when nothing fits.
 */
export async function findIcon(wanted: string): Promise<DeckIconEntry | null> {
  let index: DeckIconIndex;
  try { index = await loadIconIndex(); } catch { return null; }
  const entries = iconEntries(index);
  const raw = String(wanted ?? '').trim().toLowerCase();
  const [setPart, namePart] = raw.includes(':') ? raw.split(':', 2) : ['', raw];
  const name = namePart.replace(/\s+/g, '-');
  if (!name) return null;
  const pool = setPart && index.sets.some((s) => s.id === setPart) ? entries.filter((e) => e.set === setPart) : entries;
  const exact = pool.find((e) => e.name === name) ?? pool.find((e) => e.name === index.aliases[name]) ?? searchIcons(pool, name.replace(/-/g, ' '), 1)[0];
  if (!exact) return null;
  const [found] = await withDrawings([{ ...exact }]);
  return found.nodes?.length ? found : null;
}

/**
 * Icons a model (or an MCP client) named without their drawing: each gets
 * its drawing from the catalog by name, or from the deck it was editing, by
 * id. Runs on the raw reply, before the deck is read.
 */
export async function fillIconDrawings(next: unknown, current: { slides: { elements: { id: string; kind: string; nodes?: unknown }[] }[] } | null): Promise<unknown> {
  const n = next as { slides?: { elements?: { id?: string; kind?: string; name?: string; set?: string; nodes?: unknown }[] }[] } | null;
  const wanted = (n?.slides ?? []).flatMap((s) => s.elements ?? []).filter((e) => e && e.kind === 'icon' && !(Array.isArray(e.nodes) && e.nodes.length));
  if (!wanted.length) return next;
  const before = new Map<string, unknown>();
  for (const s of current?.slides ?? []) for (const e of s.elements) if (e.kind === 'icon') before.set(e.id, e.nodes);
  for (const e of wanted) {
    const kept = e.id ? before.get(e.id) : undefined;
    if (kept) { e.nodes = kept; continue; }
    const name = String(e.name ?? '').trim();
    const found = await findIcon(e.set && !name.includes(':') ? `${e.set}:${name}` : name);
    e.nodes = found?.nodes ?? [];
    if (found) e.set = found.set;
  }
  return next;
}

/** A deck for a model to read: icons by name, without their drawings. */
export function iconsByName<T extends { kind: string }>(e: T): T {
  return e.kind === 'icon' ? ({ ...e, nodes: '(drawing)' } as T) : e;
}
