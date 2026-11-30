/**
 * Icons for slides. The set (Lucide, ISC license, in deckIcons.json) loads
 * only when the picker opens; a placed icon carries its own drawing, so the
 * slides and exports need no icon set.
 *
 * An icon's drawing is a short list of SVG shapes with their numbers. It
 * comes from decks, files and the AI, so it is checked strictly: only these
 * shapes, these attributes and plain numbers and path data. Nothing else can
 * reach the page.
 */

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
    if (Object.keys(attrs).length) out.push([node[0], attrs]);
  }
  return out;
}

/** The icon as a whole SVG file, drawn in one color (for exports). */
export function iconSvgFile(nodes: DeckIconNode[], color: string, strokeWidth = 2, size = 240): string {
  const shapes = cleanIconNodes(nodes).map(([tag, a]) => `<${tag} ${Object.entries(a).map(([k, v]) => `${k}="${v}"`).join(' ')}/>`).join('');
  const c = /^#[0-9a-f]{6}$/i.test(color) ? color : '#ffffff';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="${Math.max(0.25, Math.min(4, strokeWidth))}" stroke-linecap="round" stroke-linejoin="round">${shapes}</svg>`;
}

export interface DeckIconEntry {
  name: string;
  /** Its name and the words it is known by, for searching. */
  words: string;
  nodes: DeckIconNode[];
}

let loading: Promise<DeckIconEntry[]> | null = null;
/** The whole set, loaded once, on first use. */
export function loadIconSet(): Promise<DeckIconEntry[]> {
  loading ??= import('./deckIcons.json').then((m) => {
    const data = (m.default ?? m) as unknown as { icons: [string, string, DeckIconNode[]][] };
    return data.icons.map(([name, words, nodes]) => ({ name, words, nodes }));
  });
  return loading;
}

/** Icons for a search: names first, then the words they are known by. */
export function searchIcons(set: DeckIconEntry[], query: string, limit = 160): DeckIconEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return set.filter((i) => STARTERS.has(i.name)).concat(set.filter((i) => !STARTERS.has(i.name))).slice(0, limit);
  const terms = q.split(/\s+/);
  const scored: { icon: DeckIconEntry; score: number }[] = [];
  for (const icon of set) {
    const name = icon.name.replace(/-/g, ' ');
    if (!terms.every((t) => icon.words.includes(t))) continue;
    const score = name === q ? 0 : name.startsWith(q) ? 1 : name.includes(q) ? 2 : 3;
    scored.push({ icon, score });
  }
  return scored.sort((a, b) => a.score - b.score || a.icon.name.length - b.icon.name.length).slice(0, limit).map((s) => s.icon);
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
 * Icons a model (or an MCP client) named without their drawing: each gets
 * its drawing from the set by name, or from the deck it was editing, by id.
 * Runs on the raw reply, before the deck is read.
 */
export async function fillIconDrawings(next: unknown, current: { slides: { elements: { id: string; kind: string; nodes?: unknown }[] }[] } | null): Promise<unknown> {
  const n = next as { slides?: { elements?: { id?: string; kind?: string; name?: string; nodes?: unknown }[] }[] } | null;
  const wanted = (n?.slides ?? []).flatMap((s) => s.elements ?? []).filter((e) => e && e.kind === 'icon' && !(Array.isArray(e.nodes) && e.nodes.length));
  if (!wanted.length) return next;
  const before = new Map<string, unknown>();
  for (const s of current?.slides ?? []) for (const e of s.elements) if (e.kind === 'icon') before.set(e.id, e.nodes);
  let set: DeckIconEntry[] = [];
  try { set = await loadIconSet(); } catch { /* none: only the deck's own */ }
  const byName = new Map(set.map((i) => [i.name, i.nodes]));
  for (const e of wanted) {
    const name = String(e.name ?? '').trim().toLowerCase().replace(/\s+/g, '-');
    e.nodes = (e.id && before.get(e.id)) || byName.get(name) || searchIcons(set, name.replace(/-/g, ' '), 1)[0]?.nodes || [];
  }
  return next;
}

/** A deck for a model to read: icons by name, without their drawings. */
export function iconsByName<T extends { kind: string }>(e: T): T {
  return e.kind === 'icon' ? ({ ...e, nodes: '(drawing)' } as T) : e;
}
