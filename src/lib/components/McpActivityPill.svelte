<script lang="ts">
  /**
   * A small pill in the top bar while an AI client is working the app over
   * MCP: it shows the latest call, and opens a list of recent calls with
   * Undo last agent batch and Turn off. Hidden when nothing has called for
   * a couple of minutes.
   */
  import { onDestroy } from 'svelte';
  import { mcpStore } from '../mcp/mcpStore';
  import { mcpAudit, lastAgentBatchSteps, undoLastAgentBatch } from '../mcp/mcpAudit';

  const ACTIVE_MS = 120_000;
  let now = $state(Date.now());
  const tick = setInterval(() => { now = Date.now(); }, 5000);
  onDestroy(() => clearInterval(tick));

  let open = $state(false);
  let note = $state('');
  let root: HTMLDivElement | undefined = $state();

  const latest = $derived($mcpAudit[0] ?? null);
  const visible = $derived($mcpStore.running && !!latest && now - latest.at < ACTIVE_MS);
  const busy = $derived(!!latest && now - latest.at < 8000);
  const canUndoBatch = $derived($mcpAudit.length > 0 && lastAgentBatchSteps().length > 0);

  function ago(at: number): string {
    const s = Math.max(0, Math.round((now - at) / 1000));
    return s < 60 ? `${s}s` : `${Math.round(s / 60)}m`;
  }

  function undoBatch() {
    const res = undoLastAgentBatch();
    note = res.undone > 0 ? `Undid ${res.undone} ${res.undone === 1 ? 'step' : 'steps'}` : (res.reason ?? '');
  }

  function turnOff() {
    open = false;
    void mcpStore.setEnabled(false);
  }

  function onWindowClick(e: MouseEvent) {
    if (open && root && !root.contains(e.target as Node)) open = false;
  }
</script>

<svelte:window onclick={onWindowClick} />

{#if visible || open}
  <div class="mcp-pill-wrap" bind:this={root}>
    <button class="mcp-pill" class:busy class:failed={latest && !latest.ok}
      onclick={() => { open = !open; note = ''; }}
      title="An AI client is working in Ghost Arcade">
      <span class="dot"></span>
      <span class="label">AI</span>
      {#if latest}<span class="tool" translate="no">{latest.name}</span>{/if}
    </button>
    {#if open}
      <div class="mcp-drawer" role="dialog" aria-label="AI activity">
        <div class="head">
          <span class="title">AI activity</span>
          <span class="meta">Port {$mcpStore.port}</span>
        </div>
        <ol class="calls">
          {#each $mcpAudit.slice(0, 14) as call (call.seq)}
            <li class:failed={!call.ok}>
              <span class="name" translate="no">{call.name}</span>
              <span class="summary" translate="no">{call.summary}</span>
              <span class="when">{ago(call.at)}</span>
            </li>
          {:else}
            <li class="empty">No calls yet</li>
          {/each}
        </ol>
        {#if note}<p class="note">{note}</p>{/if}
        <div class="actions">
          <button class="secondary-btn" disabled={!canUndoBatch} onclick={undoBatch}>Undo last agent batch</button>
          <button class="secondary-btn" onclick={turnOff}>Turn off</button>
        </div>
      </div>
    {/if}
  </div>
{/if}

<style>
  .mcp-pill-wrap { position: relative; display: flex; align-items: center; }
  .mcp-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 32px;
    max-width: 200px;
    padding: 0 10px;
    background: var(--ga-card, #13161c);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 2px);
    color: var(--ga-ink-1, #9aa0ac);
    font-size: var(--ga-text-meta, 11px);
    cursor: pointer;
  }
  .mcp-pill:hover { color: var(--ga-ink-0, #eef0f4); border-color: var(--ga-line-3, rgba(255, 255, 255, 0.2)); }
  .dot { width: 6px; height: 6px; border-radius: 50%; background: var(--ga-ink-2, #6b7280); flex: none; }
  .mcp-pill.busy .dot { background: #34d399; }
  .mcp-pill.failed .dot { background: #f87171; }
  .label { font-weight: 600; color: var(--ga-ink-0, #eef0f4); }
  .tool { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .mcp-drawer {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    z-index: 1200;
    width: 320px;
    padding: 10px 12px 12px;
    background: var(--ga-panel, #0d0f13);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-soft, 4px);
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
    color: var(--ga-ink-1, #9aa0ac);
    font-size: var(--ga-text-meta, 11px);
  }
  .head { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 8px; }
  .title { color: var(--ga-ink-0, #eef0f4); font-weight: 600; font-size: 12px; }
  .calls { list-style: none; margin: 0; padding: 0; max-height: 260px; overflow-y: auto; }
  .calls li {
    display: grid;
    grid-template-columns: auto 1fr auto;
    gap: 8px;
    padding: 4px 0;
    border-top: 1px solid var(--ga-line-1, rgba(255, 255, 255, 0.06));
  }
  .calls li:first-child { border-top: none; }
  .calls .name { color: var(--ga-ink-0, #eef0f4); }
  .calls li.failed .name { color: #f87171; }
  .calls .summary { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .calls .when { color: var(--ga-ink-2, #6b7280); }
  .calls .empty { display: block; color: var(--ga-ink-2, #6b7280); }
  .note { margin: 8px 0 0; color: var(--ga-ink-0, #eef0f4); }
  .actions { display: flex; gap: 8px; margin-top: 10px; }
  .actions button { flex: 1; }
</style>
