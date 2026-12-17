<!-- Save the Specter as it is now (settings, Look, a fresh picture from the
     render core) as the user's own preset in the Media Library. -->
<script lang="ts">
  import { tick } from 'svelte';
  import { getShaderDef } from '../../renderer/gpuShaderCatalog';
  import { saveSpecterPreset } from '../../stores/specterPresets';
  import { captureLayerThumbnail } from '../../specters/specterThumbnail';
  import { showToast } from '../../stores/errorToast';

  interface Props {
    shaderId: string;
    lookId?: string;
    params: Record<string, any>;
    /** Render-core layer ids to take the picture from, first answer wins. */
    layerIds: readonly string[];
  }
  let { shaderId, lookId, params, layerIds }: Props = $props();

  let naming = $state(false);
  let saving = $state(false);
  let name = $state('');
  let input = $state<HTMLInputElement | null>(null);

  async function begin() {
    const def = getShaderDef(shaderId);
    const look = lookId ? def?.looks?.find((l) => l.id === lookId) : undefined;
    name = `${def?.label ?? 'Specter'}${look ? ` · ${look.label}` : ''} (mine)`;
    naming = true;
    await tick();
    input?.select();
  }

  async function save() {
    if (saving) return;
    saving = true;
    try {
      const thumbnail = await captureLayerThumbnail(layerIds);
      const preset = saveSpecterPreset({ name, shaderId, lookId, params: $state.snapshot(params), thumbnail: thumbnail ?? undefined });
      showToast(`Saved "${preset.name}" to the Media Library`, 'info');
      naming = false;
    } finally {
      saving = false;
    }
  }

  function key(e: KeyboardEvent) {
    if (e.key === 'Enter') { e.preventDefault(); void save(); }
    if (e.key === 'Escape') { e.preventDefault(); naming = false; }
  }
</script>

{#if naming}
  <div class="preset-save" data-specter-preset-save>
    <input bind:this={input} bind:value={name} onkeydown={key} aria-label="Preset name" />
    <button class="go" onclick={save} disabled={saving}>Save</button>
    <button onclick={() => (naming = false)}>Cancel</button>
  </div>
{:else}
  <button class="open" onclick={begin} title="Save these settings, with a picture, to the Media Library for any project" data-specter-preset-open>Save as preset</button>
{/if}

<style>
  .preset-save { display: flex; gap: 4px; }
  input {
    flex: 1;
    min-width: 0;
    height: var(--ga-control-h-sm, 24px);
    padding: 0 6px;
    font: inherit;
    font-size: 11px;
    color: var(--ga-ink-0, #eee);
    background: var(--ga-field, rgba(0, 0, 0, 0.25));
    border: 1px solid var(--ga-line-2, #3a3a42);
    border-radius: var(--ga-r-hard, 3px);
  }
  button {
    height: var(--ga-control-h-sm, 24px);
    padding: 0 9px;
    font: inherit;
    font-size: 11px;
    color: var(--ga-ink-1, #bbb);
    background: var(--ga-surface-2, rgba(255, 255, 255, 0.04));
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 3px);
    cursor: pointer;
  }
  button:hover:not(:disabled) { color: var(--ga-ink-0, #fff); }
  button.go { color: var(--ga-selection-ink, #e0e8ff); background: var(--ga-selection-bg, #1f3170); border-color: var(--ga-selection-line, #5278ff); }
  button:disabled { opacity: 0.5; cursor: default; }
  .open { align-self: flex-start; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
</style>
