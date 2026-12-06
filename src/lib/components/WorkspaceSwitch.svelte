<script lang="ts">
  /**
   * Map | Perform | Timeline | Studio: the one workspace switch, in the same
   * top-right place in every workspace (it replaces Mapping | VJ). Switching
   * changes the view only; a live set keeps playing, and Perform carries a
   * green dot while it does in the background. Ctrl/Cmd + 1–4 switch too.
   */
  import { vjClipLauncher, vjSetInBackground } from '../stores/vjClipLauncher';
  import { WORKSPACE_VIEWS, setWorkspaceView, workspaceForShortcut, workspaceView } from '../stores/workspaceView';

  /** Only one switch on screen handles the shortcuts. */
  let { shortcuts = false }: { shortcuts?: boolean } = $props();

  const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);
  const mod = isMac ? '⌘' : 'Ctrl+';
  const setLive = $derived(vjSetInBackground($vjClipLauncher));

  function onKey(e: KeyboardEvent) {
    if (!shortcuts || e.defaultPrevented || e.repeat) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    const next = workspaceForShortcut(e);
    if (!next) return;
    e.preventDefault();
    setWorkspaceView(next);
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="ga-mode-switch ga-workspace-switch" role="group" aria-label="Workspace" data-workspace-switch>
  {#each WORKSPACE_VIEWS as v (v.id)}
    {@const active = $workspaceView === v.id}
    <button
      class:active
      aria-pressed={active}
      data-workspace={v.id}
      title={v.id === 'perform' && setLive
        ? `Perform: the set is live on the outputs (${mod}${v.key})`
        : `${v.label} (${mod}${v.key})`}
      data-midi-path={v.id === 'perform' ? 'vj:mode' : undefined}
      data-midi-label={v.id === 'perform' ? 'VJ Mode' : undefined}
      data-midi-mode={v.id === 'perform' ? 'toggle' : undefined}
      onclick={() => { if (!active) setWorkspaceView(v.id); }}
    >
      {v.label}{#if v.id === 'perform' && setLive}<span class="live-dot" aria-label="live"></span>{/if}
    </button>
  {/each}
</div>

<style>
  .live-dot {
    display: inline-block;
    width: 6px;
    height: 6px;
    margin-left: 6px;
    vertical-align: 1px;
    border-radius: 50%;
    background: var(--ga-live, var(--ga-green, #46d18a));
    box-shadow: 0 0 6px var(--ga-live, var(--ga-green, #46d18a));
  }
</style>
