/**
 * Undo for agent edits to stores the project history does not hold: the VJ
 * decks, the cue list and the Sims. Each agent edit there pushes the action
 * that takes it back (built from the store's own public actions), so
 * history_action scope "journal" can step back exactly one call.
 */
export interface JournalEntry {
  label: string;
  undo: () => void;
  redo: () => void;
  at: number;
}

const MAX = 100;
const done: JournalEntry[] = [];
const undone: JournalEntry[] = [];

export function journal(label: string, undo: () => void, redo: () => void): void {
  done.push({ label, undo, redo, at: Date.now() });
  if (done.length > MAX) done.shift();
  undone.length = 0;
}

export function journalStatus(): { canUndo: number; canRedo: number; next: string | null } {
  return { canUndo: done.length, canRedo: undone.length, next: done[done.length - 1]?.label ?? null };
}

export function journalStep(direction: 'undo' | 'redo'): { ok: boolean; label?: string; reason?: string } {
  const from = direction === 'undo' ? done : undone;
  const to = direction === 'undo' ? undone : done;
  const entry = from.pop();
  if (!entry) return { ok: false, reason: `Nothing to ${direction} in the agent journal.` };
  try {
    entry[direction]();
  } catch (err) {
    return { ok: false, reason: `Could not ${direction} "${entry.label}": ${(err as Error).message}` };
  }
  to.push(entry);
  return { ok: true, label: entry.label };
}

export function clearJournal(): void {
  done.length = 0;
  undone.length = 0;
}
