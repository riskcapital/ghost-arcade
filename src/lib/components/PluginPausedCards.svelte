<script lang="ts">
  /**
   * A card for each plugin the watchdog paused. Not a dialog: it sits in the
   * corner, the plugin's layers keep its last frame, and Resume runs it
   * again. Never shown in Show mode (pluginWatch.ts keeps the list empty).
   */
  import { dismissPausedPlugin, pausedPlugins, pauseReasonText } from '../community/pluginWatch';
  import { nativeJsCanvasHosts } from '../renderer/nativeJsCanvasHosts';
</script>

{#if $pausedPlugins.length > 0}
  <div class="plugin-cards" role="status" aria-live="polite">
    {#each $pausedPlugins as p (p.id)}
      <div class="plugin-card">
        <div class="text">
          <strong>This plugin was paused</strong>
          <span>“{p.name}”: {pauseReasonText(p.reason)}. Its layers hold the last good frame.</span>
        </div>
        <div class="actions">
          <button type="button" class="primary" onclick={() => nativeJsCanvasHosts.resumePlugin(p.id)}>Resume</button>
          <button type="button" onclick={() => dismissPausedPlugin(p.id)}>Dismiss</button>
        </div>
      </div>
    {/each}
  </div>
{/if}

<style>
  .plugin-cards {
    position: fixed;
    right: 16px;
    bottom: calc(24px + var(--ga-tray-toast-lift, 0px));
    z-index: 100000;
    display: flex;
    flex-direction: column;
    gap: 8px;
    max-width: 360px;
  }
  .plugin-card {
    background: var(--ga-panel, #100f0d);
    color: var(--ga-ink-0, #f2ede4);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-left: 3px solid #f59e0b;
    border-radius: var(--ga-r-hard, 5px);
    padding: 10px 12px;
    font-size: var(--ga-text-body);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .text {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .text span {
    color: var(--ga-ink-1, rgba(242, 237, 228, 0.75));
  }
  .actions {
    display: flex;
    gap: 6px;
    justify-content: flex-end;
  }
  button {
    background: none;
    color: inherit;
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    padding: 3px 10px;
    cursor: pointer;
    font: inherit;
  }
  button.primary {
    border-color: var(--ga-selection-line, #5278ff);
  }
</style>
