/** The agent batch an operator can undo holds only the agent's own steps. */
import { describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

const h = vi.hoisted(() => ({ step: 1 as number | null }));
vi.mock('./mcpHistory', () => ({ currentHistoryStep: () => h.step, runHistory: () => ({ ok: false, reason: 'test' }) }));
vi.mock('../stores/layers', async () => {
  const { writable } = await import('svelte/store');
  return { project: writable({ layers: [] }) };
});

import { agentBatchUndoable, beginAudit, endAudit, lastAgentBatchSteps, noteAgentStep } from './mcpAudit';

describe('agent batches', () => {
  it('a slow read never claims what the person did meanwhile', () => {
    const started = beginAudit();
    h.step = 2; // the person's edit while the frame was read
    const entry = endAudit(started, 'get_preview_frame', 'observe', {}, true);
    expect(entry.step).toBeUndefined();
    expect(lastAgentBatchSteps()).toEqual([]);
    expect(get(agentBatchUndoable)).toBe(false);
  });

  it('a change keeps the step it made, not an edit that landed after it', () => {
    const started = beginAudit();
    h.step = 3;
    noteAgentStep(3);
    h.step = 4; // the person, while the call was still finishing
    const entry = endAudit(started, 'set_layer_source', 'author', {}, true);
    expect(entry.step).toBe(3);
    expect(lastAgentBatchSteps()).toEqual([3]);
    expect(get(agentBatchUndoable)).toBe(true);
  });
});
