<script lang="ts">
  // Stage mode: saved stage presets, rename, update in place, save to project or global.
  // Moved out of VJModePanel.svelte; the panel passes in what it uses.
  import { vjClipLauncher } from '../../stores/vjClipLauncher';
  import type { StagePreset } from '../../types';

  let {
    allStagePresets,
    cancelStageRename,
    commitStageRename,
    focusOnMount,
    loadStagePresetFromUI,
    openStageContextMenu,
    saveStagePresetWithScope,
    stageRenameValue = $bindable(),
    stageRenamingPresetId,
    stageSaveScope = $bindable(),
    startStageRename,
    updateStagePresetInPlace,
  }: {
    allStagePresets: (StagePreset & { _scope: 'project' | 'global' })[];
    cancelStageRename: () => void;
    commitStageRename: (preset: any) => void;
    focusOnMount: (node: HTMLInputElement) => void;
    loadStagePresetFromUI: (preset: (typeof allStagePresets)[number], history?: boolean) => void;
    openStageContextMenu: (e: MouseEvent, preset: any) => void;
    saveStagePresetWithScope: () => void;
    stageRenameValue: string;
    stageRenamingPresetId: string | null;
    stageSaveScope: "project" | "global";
    startStageRename: (preset: any, e: Event) => void;
    updateStagePresetInPlace: (preset: any) => void;
  } = $props();
</script>

<div class="stage-presets-bar">
  <span class="stage-presets-label">Stage Presets</span>
  <div class="stage-presets-list">
    {#each allStagePresets as preset, presetIdx (preset.id)}
      <button
        class="stage-preset-btn"
        class:active={$vjClipLauncher.stagePresetId === preset.id}
        onclick={() => stageRenamingPresetId !== preset.id && loadStagePresetFromUI(preset)}
        oncontextmenu={(e) => openStageContextMenu(e, preset)}
        title="{preset.name} — double-click name to rename · right-click for Update / Delete"
        data-midi-path={`vj:stage:${presetIdx}`}
        data-midi-label={`Stage Preset: ${preset.name}`}
        data-midi-mode="toggle"
      >
        {#if preset._scope === 'global'}<span class="stage-preset-scope">G</span>{/if}
        {#if preset.thumbnail}
          <img src={preset.thumbnail} alt={preset.name} class="stage-preset-thumb" />
        {/if}
        {#if stageRenamingPresetId === preset.id}
          <input
            class="stage-preset-name-input"
            type="text"
            bind:value={stageRenameValue}
            onclick={(e) => e.stopPropagation()}
            onkeydown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') commitStageRename(preset);
              if (e.key === 'Escape') cancelStageRename();
            }}
            onblur={() => commitStageRename(preset)}
            use:focusOnMount
          />
        {:else}
          <span
            class="stage-preset-name"
            ondblclick={(e) => startStageRename(preset, e)}
            title="Double-click to rename"
          >{preset.name}</span>
        {/if}
      </button>
    {/each}
  </div>
  <button class="stage-preset-save-btn" onclick={() => saveStagePresetWithScope()} title="Save current mapping as a new stage preset">
    + Save
  </button>
  <!-- Update — overwrites the currently-active stage preset
       with the current layers + effects bundle. Only shown
       when a preset is active (no surprise overwrites of the
       "wrong" preset). Two buttons (vs one chameleon) so the
       destructive overwrite isn't reached by muscle memory
       when the user means "save a new one." -->
  {#if $vjClipLauncher.stagePresetId}
    {@const activePreset = allStagePresets.find(p => p.id === $vjClipLauncher.stagePresetId)}
    {#if activePreset}
      <button
        class="stage-preset-update-btn"
        onclick={() => updateStagePresetInPlace(activePreset)}
        title={`Overwrite "${activePreset.name}" with the current layers + effects`}
      >
        ↻ Update
      </button>
    {/if}
  {/if}
  <button class="stage-scope-toggle"
    class:global={stageSaveScope === 'global'}
    onclick={() => stageSaveScope = stageSaveScope === 'project' ? 'global' : 'project'}
    title={stageSaveScope === 'project' ? 'Save to project' : 'Save globally'}
    aria-label={stageSaveScope === 'project' ? 'Save stage preset to project' : 'Save stage preset globally'}>
    {#if stageSaveScope === 'project'}
      <svg class="stage-scope-icon" viewBox="0 0 24 24" aria-hidden="true">
        <path class="scope-fill" d="M3.5 8.2h17v10.2h-17z"/>
        <path class="scope-stroke" d="M3.5 8.2h17v10.2h-17zM5.6 8.2l1.8-3h4.6l1.7 3M7.2 12.2h9.6"/>
      </svg>
    {:else}
      <svg class="stage-scope-icon" viewBox="0 0 24 24" aria-hidden="true">
        <circle class="scope-stroke" cx="12" cy="12" r="8.2"/>
        <path class="scope-stroke" d="M3.8 12h16.4M12 3.8c2 2.3 3 5 3 8.2s-1 5.9-3 8.2M12 3.8c-2 2.3-3 5-3 8.2s1 5.9 3 8.2"/>
      </svg>
    {/if}
  </button>
</div>

<style>
  /* ── Stage Presets Bar ── */
  .stage-presets-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 12px;
    border-top: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-bottom: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    background: var(--ga-bar, #100f0d);
    flex-shrink: 0;
  }

  .stage-presets-label {
    font-size: var(--ga-text-eyebrow, 10px);
    font-weight: 700;
    color: var(--ga-ink-2, #89857e);
    text-transform: uppercase;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    flex-shrink: 0;
  }

  .stage-presets-list {
    display: flex;
    gap: 6px;
    overflow-x: auto;
    flex: 1;
  }

  .stage-preset-btn {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    padding: 4px 8px;
    background: var(--ga-card, #16140f);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    color: var(--ga-ink-1, #ada9a2);
    font-size: var(--ga-text-meta, 11px);
    cursor: pointer;
    flex-shrink: 0;
    min-width: 60px;
    transition: background 0.15s, border-color 0.15s, color 0.15s;
  }

  .stage-preset-btn:hover {
    border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24));
    color: var(--ga-ink-0, #f2ede4);
  }

  .stage-preset-btn.active {
    border-color: var(--ga-selection-line, #5278ff);
    background: var(--ga-selection-bg, #1f3170);
    color: var(--ga-selection-ink, #e0e8ff);
  }

  .stage-preset-thumb {
    width: 48px;
    height: 28px;
    object-fit: cover;
    border-radius: 2px;
  }

  .stage-preset-name {
    max-width: 60px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .stage-preset-name-input {
    width: 70px;
    background: var(--ga-slot, #060504);
    border: 1px solid var(--ga-focus, #8aa4ff);
    color: var(--ga-ink-0, #f2ede4);
    border-radius: 3px;
    padding: 1px 4px;
    font-size: var(--ga-text-control, 12px);
    font-family: inherit;
    outline: none;
  }

  .stage-preset-save-btn {
    height: var(--ga-control-h, 26px);
    padding: 0 10px;
    background: transparent;
    border: 1px dashed var(--ga-line-3, rgba(245, 236, 222, 0.24));
    border-radius: var(--ga-r-hard, 5px);
    color: var(--ga-ink-1, #ada9a2);
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
    cursor: pointer;
    flex-shrink: 0;
  }

  .stage-preset-save-btn:hover {
    border-color: var(--ga-ink-2, #89857e);
    color: var(--ga-ink-0, #f2ede4);
  }

  /* Update-active-preset button — outlined cyan, distinct from
     "+ Save" so the destructive overwrite isn't reached by muscle
     memory. Filled on hover to confirm intent. */
  .stage-preset-update-btn {
    height: var(--ga-control-h, 26px);
    padding: 0 10px;
    background: var(--ga-card, #16140f);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    color: var(--ga-ink-0, #f2ede4);
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
    cursor: pointer;
    flex-shrink: 0;
  }
  .stage-preset-update-btn:hover {
    border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24));
  }

  .stage-scope-toggle {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 24px;
    padding: 0;
    border: 1px solid rgba(57, 255, 20, 0.34);
    border-radius: 5px;
    background: rgba(57, 255, 20, 0.06);
    color: #39ff14;
    cursor: pointer;
    flex-shrink: 0;
    filter: drop-shadow(0 0 8px rgba(57, 255, 20, 0.16));
    transition: background 0.14s, border-color 0.14s, box-shadow 0.14s, color 0.14s;
  }
  .stage-scope-toggle:hover {
    background: rgba(57, 255, 20, 0.12);
    border-color: rgba(57, 255, 20, 0.7);
    box-shadow: 0 0 14px rgba(57, 255, 20, 0.24);
  }
  .stage-scope-toggle.global {
    border-color: rgba(57, 255, 20, 0.56);
    background: rgba(57, 255, 20, 0.1);
  }
  .stage-scope-icon {
    width: 16px;
    height: 16px;
    color: inherit;
    overflow: visible;
    filter: drop-shadow(0 0 6px rgba(57, 255, 20, 0.62));
  }
  .stage-scope-icon .scope-stroke {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .stage-scope-icon .scope-fill {
    fill: currentColor;
    opacity: 0.16;
  }
  .stage-preset-scope {
    font-size: 9px;
    font-weight: bold;
    color: color-mix(in srgb, var(--ga-blue-300) 80%, transparent);
    margin-right: 2px;
  }
</style>
