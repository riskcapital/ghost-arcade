/**
 * Project edits while Live key is on.
 *
 * Live key puts what a person changes onto the Timeline at the playhead. A
 * few edits change the project itself and cannot be keyed: adding or
 * deleting a piece, regrouping pieces, re-running Auto map. They still
 * happen (in the whole show), and Live key says so in its bar, so nobody
 * expects them to start at the playhead.
 *
 * `createProjectEditWatcher` compares the project's pieces before and after
 * each change while Live key is on. An undo, a redo or an engine's move is
 * not a person's edit and is only the new baseline. `asProjectEdit` names a
 * larger operation (Auto map): what it adds and deletes, even across
 * awaits, is one notice under its name.
 */
import type { Layer } from '../types';

export interface PieceChange {
  added: string[];
  removed: string[];
  /** Pieces whose group changed (moved into, out of or between groups). */
  regrouped: string[];
}

type PieceLike = Pick<Layer, 'id' | 'name'> & { type?: string; parentGroupId?: string | null };

/** What changed among the project's pieces (names; empty lists when nothing did). */
export function diffPieces(before: readonly PieceLike[], after: readonly PieceLike[]): PieceChange {
  const was = new Map(before.map((l) => [l.id, l]));
  const now = new Map(after.map((l) => [l.id, l]));
  const added: string[] = [];
  const removed: string[] = [];
  const regrouped: string[] = [];
  for (const l of after) {
    const old = was.get(l.id);
    if (!old) added.push(nameOf(l));
    else if ((old.parentGroupId ?? null) !== (l.parentGroupId ?? null)) regrouped.push(nameOf(l));
  }
  for (const l of before) if (!now.has(l.id)) removed.push(nameOf(l));
  return { added, removed, regrouped };
}

export function isEmptyChange(c: PieceChange): boolean {
  return !c.added.length && !c.removed.length && !c.regrouped.length;
}

function nameOf(l: PieceLike): string {
  return (l.name ?? '').trim() || (l.type === 'group' ? 'a group' : 'a piece');
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function listed(verb: string, names: readonly string[], one: string, many: string): string {
  return names.length === 1 ? `${verb} “${names[0]}”` : `${verb} ${count(names.length, one, many)}`;
}

export const PROJECT_EDIT_TAIL = 'Not keyed: it is in the whole show.';

/** The bar's words for a project edit; `what` names an operation (Auto map). */
export function projectEditNotice(change: PieceChange, what?: string): string {
  const parts: string[] = [];
  if (change.added.length) parts.push(listed('added', change.added, 'piece', 'pieces'));
  if (change.removed.length) parts.push(listed('deleted', change.removed, 'piece', 'pieces'));
  // Pieces a delete or add took into or out of a group are part of that edit.
  if (change.regrouped.length && !parts.length) parts.push(listed('regrouped', change.regrouped, 'piece', 'pieces'));
  const body = parts.join(', ');
  const head = what ? `${what}${body ? ` (${body})` : ''}` : body.charAt(0).toUpperCase() + body.slice(1);
  return `Project edit: ${head}. ${PROJECT_EDIT_TAIL}`;
}

// ── Named operations ────────────────────────────────────────────────────────

let namedDepth = 0;
let namedWhat: string | null = null;
const namedEnd = new Set<() => void>();

/** The operation running now under a name (Auto map), or null. */
export function namedProjectEdit(): string | null {
  return namedDepth > 0 ? namedWhat : null;
}

/** Run `fn` as one named project edit: what it changes is one notice, named `what`. Awaits a promise. */
export async function asProjectEdit<T>(what: string, fn: () => T | Promise<T>): Promise<T> {
  if (namedDepth === 0) namedWhat = what;
  namedDepth++;
  try {
    return await fn();
  } finally {
    namedDepth--;
    if (namedDepth === 0) {
      for (const end of [...namedEnd]) end();
      namedWhat = null;
    }
  }
}

// ── Watcher ─────────────────────────────────────────────────────────────────

export interface ProjectEditWatcherHost {
  /** Is Live key on. */
  on(): boolean;
  /** An undo or redo is being put back, or an engine is writing. */
  notAPerson(): boolean;
  /** Say it in the Live key bar. */
  notice(text: string): void;
}

export interface ProjectEditWatcher {
  /** The project changed: its layers now. */
  observe(layers: readonly PieceLike[]): void;
  stop(): void;
}

export function createProjectEditWatcher(host: ProjectEditWatcherHost): ProjectEditWatcher {
  let last: readonly PieceLike[] | null = null;
  /** What a named operation changed so far, and its name. */
  let pending: { what: string; change: PieceChange } | null = null;

  const flush = () => {
    if (!pending) return;
    const { what, change } = pending;
    pending = null;
    host.notice(projectEditNotice(change, what));
  };
  namedEnd.add(flush);

  return {
    observe(layers) {
      if (!host.on()) { last = null; pending = null; return; }
      const before = last;
      last = layers;
      if (!before || before === layers || host.notAPerson()) return;
      const change = diffPieces(before, layers);
      if (isEmptyChange(change)) return;
      const what = namedProjectEdit();
      if (what) {
        const p = pending ?? { what, change: { added: [], removed: [], regrouped: [] } };
        const add = p.change.added.concat(change.added);
        const rem = p.change.removed.concat(change.removed);
        p.change = { added: add, removed: rem, regrouped: p.change.regrouped.concat(change.regrouped) };
        pending = p;
        return;
      }
      host.notice(projectEditNotice(change));
    },
    stop() {
      namedEnd.delete(flush);
      last = null;
      pending = null;
    },
  };
}

/** For tests. */
export function _resetProjectEditsForTest(): void {
  namedDepth = 0;
  namedWhat = null;
  namedEnd.clear();
}
