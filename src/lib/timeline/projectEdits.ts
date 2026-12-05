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
  /** Pieces (not groups) added and deleted. */
  added: string[];
  removed: string[];
  /** Pieces whose group changed (moved into, out of or between groups). */
  regrouped: string[];
  /** A group was made or removed. */
  groups?: boolean;
}

type PieceLike = Pick<Layer, 'id' | 'name'> & { type?: string; parentGroupId?: string | null };

/** What changed among the project's pieces (names; empty lists when nothing did). */
export type { PieceLike };

export function diffPieces(before: readonly PieceLike[], after: readonly PieceLike[]): PieceChange {
  const was = new Map(before.map((l) => [l.id, l]));
  const now = new Map(after.map((l) => [l.id, l]));
  const added: string[] = [];
  const removed: string[] = [];
  const regrouped: string[] = [];
  let groups = false;
  const isGroup = (l: PieceLike) => String(l.type) === 'group';
  for (const l of after) {
    const old = was.get(l.id);
    if (!old) { if (isGroup(l)) groups = true; else added.push(nameOf(l)); }
    else if (!isGroup(l) && (old.parentGroupId ?? null) !== (l.parentGroupId ?? null)) regrouped.push(nameOf(l));
  }
  for (const l of before) if (!now.has(l.id)) { if (isGroup(l)) groups = true; else removed.push(nameOf(l)); }
  return groups ? { added, removed, regrouped, groups } : { added, removed, regrouped };
}

export function isEmptyChange(c: PieceChange): boolean {
  return !c.added.length && !c.removed.length && !c.regrouped.length && !c.groups;
}

/** Only the grouping changed: no piece was added or deleted. */
export function isRegroupOnly(c: PieceChange): boolean {
  return !c.added.length && !c.removed.length && (c.regrouped.length > 0 || !!c.groups);
}

function nameOf(l: PieceLike): string {
  return (l.name ?? '').trim() || (l.type === 'group' ? 'a group' : 'a piece');
}

/** A project edit as the Live key bar shows it: each part is its own text (and translates on its own). */
export interface ProjectEditNote {
  /** A named operation (Auto map), or null. */
  what: string | null;
  /** "Added “Cube · Front”", "Deleted 2 pieces"… */
  parts: string[];
}

/** The words of a project edit (each translates on its own: `{0}` is a name or a count). */
export const PROJECT_EDIT_TEXT = {
  head: 'Project edit:',
  tail: 'Not keyed: it is in the whole show.',
  addedOne: 'Added “{0}”',
  addedMany: 'Added {0} pieces',
  deletedOne: 'Deleted “{0}”',
  deletedMany: 'Deleted {0} pieces',
  regroupedOne: 'Regrouped “{0}”',
  regroupedMany: 'Regrouped {0} pieces',
  autoMap: 'Auto map',
} as const;

export const PROJECT_EDIT_HEAD = PROJECT_EDIT_TEXT.head;
export const PROJECT_EDIT_TAIL = PROJECT_EDIT_TEXT.tail;

const fill = (text: string, value: string | number) => text.replace('{0}', String(value));
const part = (names: readonly string[], one: string, many: string) => (names.length === 1 ? fill(one, names[0]) : fill(many, names.length));
const addedPart = (names: readonly string[]) => part(names, PROJECT_EDIT_TEXT.addedOne, PROJECT_EDIT_TEXT.addedMany);
const deletedPart = (names: readonly string[]) => part(names, PROJECT_EDIT_TEXT.deletedOne, PROJECT_EDIT_TEXT.deletedMany);
const regroupedPart = (names: readonly string[]) => part(names, PROJECT_EDIT_TEXT.regroupedOne, PROJECT_EDIT_TEXT.regroupedMany);

/** The bar's parts for a project edit; `what` names an operation (Auto map). */
export function projectEditNote(change: PieceChange, what?: string): ProjectEditNote {
  const parts: string[] = [];
  if (change.added.length) parts.push(addedPart(change.added));
  if (change.removed.length) parts.push(deletedPart(change.removed));
  // Pieces an add or a delete took into or out of a group are part of that edit.
  if (change.regrouped.length && !parts.length) parts.push(regroupedPart(change.regrouped));
  return { what: what ?? null, parts };
}

/** The note as one line of text (tests, logs). */
export function projectEditText(note: ProjectEditNote): string {
  const body = [note.what ? `${note.what}:` : null, note.parts.join(', ')].filter(Boolean).join(' ');
  return `${PROJECT_EDIT_HEAD} ${body}. ${PROJECT_EDIT_TAIL}`;
}

/** Auto map's name in the bar. */
export const AUTO_MAP_EDIT = PROJECT_EDIT_TEXT.autoMap;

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
  notice(note: ProjectEditNote): void;
  /** Only the grouping changed, from `before`: true when Live key holds it as a group arrangement (no notice then). */
  regroup?(before: readonly PieceLike[]): boolean;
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
    host.notice(projectEditNote(change, what));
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
      if (isRegroupOnly(change) && host.regroup?.(before)) return;
      // An empty group made or removed shows nothing: nothing to name.
      if (!change.added.length && !change.removed.length && !change.regrouped.length) return;
      host.notice(projectEditNote(change));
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
