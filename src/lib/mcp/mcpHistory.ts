import { get } from 'svelte/store';
import { history } from '../stores/history';

/**
 * Undo and redo for AI clients, through the same handlers as the Edit menu
 * (App.svelte registers them), so an agent's undo restores every store the
 * person's undo does.
 */
interface Handlers { undo: () => void; redo: () => void }
let handlers: Handlers | null = null;

export function registerMcpHistoryHandlers(next: Handlers | null): void {
  handlers = next;
}

export function historyStatus(): { canUndo: number; canRedo: number; step: number | null } {
  const s = get(history) as { past: unknown[]; future: unknown[] };
  return { canUndo: s.past.length, canRedo: s.future.length, step: history.currentStepId() };
}

export function currentHistoryStep(): number | null {
  try { return history.currentStepId(); } catch { return null; }
}

export function runHistory(action: 'undo' | 'redo'): { ok: boolean; reason?: string } {
  if (!handlers) return { ok: false, reason: 'Undo is not available right now (the editor is not ready).' };
  const before = historyStatus();
  if (action === 'undo' && before.canUndo === 0) return { ok: false, reason: 'Nothing to undo.' };
  if (action === 'redo' && before.canRedo === 0) return { ok: false, reason: 'Nothing to redo.' };
  handlers[action]();
  const after = historyStatus();
  // The Studio keeps its own undo while it is open; the project does not move then.
  if (after.step === before.step) return { ok: false, reason: 'The project history did not move (Interactive Studio may be open, which keeps its own undo).' };
  return { ok: true };
}
