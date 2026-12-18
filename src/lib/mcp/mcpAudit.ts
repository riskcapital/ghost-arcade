import { get, writable } from 'svelte/store';
import { project } from '../stores/layers';
import { currentHistoryStep, runHistory } from './mcpHistory';
import type { McpGroup } from './toolGroups';

/**
 * What AI clients have done, newest first, so the person can see it rather
 * than infer it from the output changing, and take a batch back in one go.
 *
 * A batch is a run of calls with no pause longer than BATCH_GAP_MS. The
 * history steps a batch made are remembered, so "Undo last agent batch"
 * steps back only while the project sits on one of them: an edit the
 * person made after the agent is never undone by it.
 */
export interface McpAuditEntry {
  seq: number;
  name: string;
  group: McpGroup | null;
  at: number;
  ms: number;
  ok: boolean;
  /** The target in a few words (layer id, action…). */
  summary: string;
  /** First line of the error, when it failed. */
  error?: string;
  batch: number;
  /** The history step this call ended on, when it made one. */
  step?: number;
}

export const MAX_AUDIT = 60;
const BATCH_GAP_MS = 30_000;

export const mcpAudit = writable<McpAuditEntry[]>([]);

let seq = 0;
let batch = 0;
let lastAt = 0;
const batchSteps = new Map<number, number[]>();
/** Whether there is an agent batch to undo, for the button (updated with the steps). */
export const agentBatchUndoable = writable(false);
function publishUndoable(): void {
  agentBatchUndoable.set(lastAgentBatchSteps().length > 0);
}

/**
 * History steps agent calls made themselves (oneStep notes each), so a slow
 * call never claims an edit the person made while it waited.
 */
const agentSteps: number[] = [];
export function noteAgentStep(step: number | null): void {
  if (step === null) return;
  agentSteps.push(step);
  if (agentSteps.length > 512) agentSteps.splice(0, agentSteps.length - 512);
}

function summarize(input: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const key of ['action', 'kind', 'target', 'type', 'domain', 'layerId', 'path', 'name']) {
    let v = input[key];
    // A layer by its name, which the person recognises, rather than its id.
    if (key === 'layerId' && typeof v === 'string') {
      try { v = get(project).layers.find((l) => l.id === v)?.name ?? v; } catch { /* keep the id */ }
    }
    if (typeof v === 'string' && v) parts.push(v.length > 28 ? v.slice(0, 27) + '…' : v);
  }
  return parts.slice(0, 3).join(' · ');
}

type AuditStart = { stepBefore: number | null; startedAt: number; noted: number };

export function beginAudit(): AuditStart {
  return { stepBefore: currentHistoryStep(), startedAt: Date.now(), noted: agentSteps.length };
}

export function endAudit(
  started: AuditStart,
  name: string,
  group: McpGroup | null,
  input: Record<string, unknown>,
  ok: boolean,
  error?: string,
): McpAuditEntry {
  const now = Date.now();
  if (now - lastAt > BATCH_GAP_MS || batch === 0) batch += 1;
  lastAt = now;
  const stepAfter = currentHistoryStep();
  // The call's own step: one it noted, or (a store action that records its
  // own) the step it ended on, but never for a read, which makes none.
  const noted = agentSteps.slice(Math.min(started.noted, agentSteps.length)).filter((st) => st !== started.stepBefore);
  const made = name === 'history_action' ? []
    : noted.length ? [...new Set(noted)]
    : group !== 'observe' && stepAfter !== null && stepAfter !== started.stepBefore ? [stepAfter] : [];
  const madeStep = made.length > 0;
  if (madeStep) {
    const list = batchSteps.get(batch) ?? [];
    list.push(...made);
    batchSteps.set(batch, list);
    // Only recent batches can be undone; forget the rest.
    for (const key of batchSteps.keys()) if (key < batch - 5) batchSteps.delete(key);
  }
  const entry: McpAuditEntry = {
    seq: ++seq, name, group, at: now, ms: now - started.startedAt, ok, summary: summarize(input), batch,
    ...(error ? { error: error.split('\n')[0].slice(0, 200) } : {}),
    ...(madeStep ? { step: made[made.length - 1] } : {}),
  };
  mcpAudit.update((list) => [entry, ...list].slice(0, MAX_AUDIT));
  publishUndoable();
  return entry;
}

/** History steps of the latest batch that made any. */
export function lastAgentBatchSteps(): number[] {
  const keys = [...batchSteps.keys()].sort((a, b) => b - a);
  for (const key of keys) {
    const steps = batchSteps.get(key)!;
    if (steps.length) return steps;
  }
  return [];
}

/** Undo the latest agent batch, newest step first, stopping at anything that is not the agent's. */
export function undoLastAgentBatch(): { undone: number; reason?: string } {
  const steps = new Set(lastAgentBatchSteps());
  if (!steps.size) return { undone: 0, reason: 'No agent changes to undo.' };
  let undone = 0;
  for (let guard = 0; guard < 200; guard += 1) {
    const at = currentHistoryStep();
    if (at === null || !steps.has(at)) break;
    const res = runHistory('undo');
    if (!res.ok) return { undone, reason: res.reason };
    undone += 1;
  }
  if (undone === 0) return { undone, reason: 'The latest change is not the agent\'s, so nothing was undone.' };
  for (const [key, list] of batchSteps) if (list.some((s) => steps.has(s))) batchSteps.delete(key);
  publishUndoable();
  return { undone };
}

export function clearMcpAudit(): void {
  mcpAudit.set([]);
}

export function latestAuditEntry(): McpAuditEntry | null {
  return get(mcpAudit)[0] ?? null;
}
