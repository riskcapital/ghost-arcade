/**
 * The Studio document: identity, revisions, undo and draft recovery.
 *
 * A document has an id for its whole life in the editor and a revision that
 * rises on every edit, undo and redo. Async work (core checks, saving)
 * captures `{ doc, revision }` and may only apply its result while that
 * token is still current. Library files are written only by explicit Save
 * or Add; drafts (with layout and disconnected experiments) live apart, in
 * local storage, so recovery never touches installed bundles.
 */
import type { ApparitionGraph, GraphWire } from './graph';

export interface DocToken {
  doc: string;
  revision: number;
}

export const newDocId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2);

/** A fresh library id for a new creation: base from the label, unique suffix. */
export function creationId(label: string, taken: Iterable<string> = []): string {
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 34) || 'apparition';
  const used = new Set(taken);
  for (;;) {
    const id = `${base}-${newDocId().replace(/-/g, '').slice(0, 10)}`;
    if (!used.has(id)) return id;
  }
}

/** Give every wire a stable id (old graphs have none). Mutates and returns the graph. */
export function ensureWireIds(graph: ApparitionGraph): ApparitionGraph {
  const seen = new Set<string>();
  let n = 0;
  for (const w of graph.wires as (GraphWire & { id?: string })[]) {
    if (!w.id || seen.has(w.id)) {
      do w.id = `w${(++n).toString(36)}`;
      while (seen.has(w.id) || graph.wires.some((o) => o !== w && (o as { id?: string }).id === w.id));
    }
    seen.add(w.id);
  }
  return graph;
}

export function nextWireId(graph: ApparitionGraph): string {
  const taken = new Set(graph.wires.map((w) => (w as { id?: string }).id));
  let n = graph.wires.length;
  let id = '';
  do id = `w${(++n).toString(36)}`;
  while (taken.has(id));
  return id;
}

/**
 * Bounded, symmetric undo. A gesture (drag, scrub, nudge run) opens with
 * `begin(key)` and closes with `end()`: one entry however many frames it
 * touched, and none if nothing changed.
 */
export class History {
  private past: string[] = [];
  private future: string[] = [];
  private open: { key: string; before: string } | null = null;
  constructor(private limit = 100) {}

  get canUndo() {
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }

  /** Record a completed change from `before`. */
  push(before: string, after: string) {
    if (before === after) return;
    this.past.push(before);
    if (this.past.length > this.limit) this.past.shift();
    this.future.length = 0;
  }
  begin(key: string, current: string) {
    if (this.open?.key === key) return;
    this.open = { key, before: current };
  }
  end(current: string) {
    if (!this.open) return;
    this.push(this.open.before, current);
    this.open = null;
  }
  /** Abandon the open gesture, returning the state to restore. */
  cancel(): string | null {
    const before = this.open?.before ?? null;
    this.open = null;
    return before;
  }
  get gesture() {
    return this.open?.key ?? null;
  }
  undo(current: string): string | null {
    this.end(current);
    const prev = this.past.pop();
    if (prev === undefined) return null;
    this.future.push(current);
    return prev;
  }
  redo(current: string): string | null {
    const next = this.future.pop();
    if (next === undefined) return null;
    this.past.push(current);
    return next;
  }
  clear() {
    this.past = [];
    this.future = [];
    this.open = null;
  }
}

/**
 * Latest-wins async work: at most one job in flight plus the newest
 * pending. A result is delivered only if its token is still current when
 * the job finishes; `cancel()` drops pending work and any late result.
 */
export class LatestWork<T> {
  private running = false;
  private pending: { token: DocToken; job: () => Promise<T> } | null = null;
  private epoch = 0;
  constructor(
    private isCurrent: (token: DocToken) => boolean,
    private deliver: (result: T, token: DocToken) => void,
    private fail?: (error: unknown, token: DocToken) => void,
  ) {}

  schedule(token: DocToken, job: () => Promise<T>) {
    this.pending = { token, job };
    if (!this.running) void this.pump();
  }
  cancel() {
    this.pending = null;
    this.epoch++;
  }
  get busy() {
    return this.running;
  }

  private async pump() {
    this.running = true;
    try {
      while (this.pending) {
        const { token, job } = this.pending;
        this.pending = null;
        const epoch = this.epoch;
        try {
          const result = await job();
          if (epoch === this.epoch && this.isCurrent(token)) this.deliver(result, token);
        } catch (e) {
          if (epoch === this.epoch && this.isCurrent(token)) this.fail?.(e, token);
        }
      }
    } finally {
      this.running = false;
    }
  }
}

// ── Draft recovery ─────────────────────────────────────────────────────

export interface StoredDraft {
  doc: string;
  revision: number;
  savedAt: number;
  graph: ApparitionGraph;
  /** What the draft edits, when it came from a Stage instance. */
  target?: { layerId: string; instanceId?: string; shader?: string };
}

const KEY = 'apparition.studio.drafts.v1';
const MAX_DRAFTS = 8;

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** What a draft is, ignoring its creation id and where nodes sit: two drafts with the same key are the same work. */
export function draftKey(g: ApparitionGraph): string {
  return JSON.stringify([
    g.label,
    g.nodes.map((n) => [n.id, n.type, n.values]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    g.wires.map((w) => [w.from.node, w.from.port, w.to.node, w.to.port]).sort(),
  ]);
}

export function listDrafts(): StoredDraft[] {
  try {
    const raw = storage()?.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as StoredDraft[]) : [];
    if (!Array.isArray(list)) return [];
    // Newest first; one per document and one per identical graph.
    const docs = new Set<string>();
    const graphs = new Set<string>();
    return list
      .filter((d) => d && typeof d.doc === 'string' && d.graph && Array.isArray(d.graph.nodes))
      .sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0))
      .filter((d) => {
        const g = draftKey(d.graph);
        if (docs.has(d.doc) || graphs.has(g)) return false;
        docs.add(d.doc);
        graphs.add(g);
        return true;
      });
  } catch {
    return [];
  }
}

export function storeDraft(draft: StoredDraft) {
  // One recoverable draft per document, and never two copies of the same graph.
  const same = draftKey(draft.graph);
  const list = listDrafts().filter((d) => d.doc !== draft.doc && draftKey(d.graph) !== same);
  list.unshift(draft);
  try {
    storage()?.setItem(KEY, JSON.stringify(list.slice(0, MAX_DRAFTS)));
  } catch {
    /* quota: recovery is best-effort */
  }
}

export function dropDraft(doc: string) {
  try {
    storage()?.setItem(KEY, JSON.stringify(listDrafts().filter((d) => d.doc !== doc)));
  } catch {
    /* ignore */
  }
}

/**
 * Keep the artist's layout across a generated change: nodes that existed in
 * `before` keep their positions; new nodes are placed beside the node they
 * feed. Mutates and returns `after`.
 */
export function keepLayout(before: ApparitionGraph, after: ApparitionGraph): ApparitionGraph {
  const was = new Map(before.nodes.map((n) => [n.id, n]));
  const fresh = after.nodes.filter((n) => !was.has(n.id));
  for (const n of after.nodes) {
    const old = was.get(n.id);
    if (old) [n.x, n.y] = [old.x, old.y];
  }
  fresh.forEach((n, i) => {
    const next = after.wires.find((w) => w.from.node === n.id);
    const to = after.nodes.find((m) => m.id === next?.to.node && was.has(m.id));
    const prev = after.wires.find((w) => w.to.node === n.id);
    const from = after.nodes.find((m) => m.id === prev?.from.node && was.has(m.id));
    if (to && from) [n.x, n.y] = [Math.round((to.x + from.x) / 2), Math.round(Math.max(to.y, from.y) + 120)];
    else if (to) [n.x, n.y] = [to.x - 250, to.y + 40 + i * 30];
    else if (from) [n.x, n.y] = [from.x + 250, from.y + 40 + i * 30];
    else [n.x, n.y] = [40, Math.max(40, ...before.nodes.map((m) => m.y)) + 200 + i * 190];
  });
  return after;
}
