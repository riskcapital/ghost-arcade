<script lang="ts">
  // Pick a screen or window to capture as a VJ source.
  // Moved out of VJModePanel.svelte; the panel passes in what it uses.
  import type { ScreenCaptureSource } from '$lib/capture/screenSources';

  let {
    closeVjScreenPicker,
    vjPickScreenSource,
    vjScreenPickerLoading,
    vjScreenPickerOpen,
    vjScreenPickerSources,
  }: {
    closeVjScreenPicker: () => void;
    vjPickScreenSource: (picked: ScreenCaptureSource) => Promise<void>;
    vjScreenPickerLoading: boolean;
    vjScreenPickerOpen: boolean;
    vjScreenPickerSources: ScreenCaptureSource[];
  } = $props();
</script>

{#if vjScreenPickerOpen}
  <div data-help-page="vj-mode"
    class="capture-picker-backdrop"
    onclick={closeVjScreenPicker}
    role="dialog"
    aria-modal="true"
    aria-label="Pick a screen or window to capture"
  >
    <div class="capture-picker-modal" onclick={(e) => e.stopPropagation()} role="document">
      <div class="cpm-header">
        <div class="cpm-title">Capture a screen or window</div>
        <button class="cpm-close" onclick={closeVjScreenPicker} title="Close">x</button>
      </div>

      {#if vjScreenPickerLoading}
        <div class="cpm-loading">Loading sources...</div>
      {:else if vjScreenPickerSources.length === 0}
        <div class="cpm-empty">
          No capturable sources found. Make sure screen recording permission is enabled for Ghost Arcade.
        </div>
      {:else}
        {@const screens = vjScreenPickerSources.filter(s => s.kind === 'screen')}
        {@const windows = vjScreenPickerSources.filter(s => s.kind === 'window')}

        <div class="cpm-body">
          {#if screens.length > 0}
            <div class="cpm-section-title">Screens</div>
            <div class="cpm-grid">
              {#each screens as src (src.id)}
                <button class="cpm-card" onclick={() => vjPickScreenSource(src)} title={src.name}>
                  {#if src.thumbnailDataUrl}
                    <img class="cpm-thumb" src={src.thumbnailDataUrl} alt={src.name} />
                  {:else}
                    <div class="cpm-thumb cpm-thumb-empty">No preview</div>
                  {/if}
                  <div class="cpm-name">{src.name}</div>
                </button>
              {/each}
            </div>
          {/if}

          {#if windows.length > 0}
            <div class="cpm-section-title">Application windows</div>
            <div class="cpm-grid">
              {#each windows as src (src.id)}
                <button class="cpm-card" onclick={() => vjPickScreenSource(src)} title={src.name}>
                  {#if src.thumbnailDataUrl}
                    <img class="cpm-thumb" src={src.thumbnailDataUrl} alt={src.name} />
                  {:else}
                    <div class="cpm-thumb cpm-thumb-empty">No preview</div>
                  {/if}
                  <div class="cpm-name-row">
                    {#if src.appIconDataUrl}
                      <img class="cpm-app-icon" src={src.appIconDataUrl} alt="" />
                    {/if}
                    <div class="cpm-name">{src.name}</div>
                  </div>
                </button>
              {/each}
            </div>
          {/if}
        </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  .capture-picker-backdrop {
    position: fixed;
    inset: 0;
    z-index: 10000;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;
    background: rgba(0, 0, 0, 0.78);
    backdrop-filter: blur(4px);
  }

  .capture-picker-modal {
    width: min(1100px, 92vw);
    height: min(760px, 82vh);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--ga-panel, #100f0d);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-soft, 8px);
    color: var(--ga-ink-0, #f2ede4);
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.5);
  }

  .cpm-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex: 0 0 auto;
    padding: 14px 18px;
    border-bottom: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
  }

  .cpm-title {
    font-size: var(--ga-text-heading, 16px);
    font-weight: var(--ga-weight-title, 650);
  }

  .cpm-close {
    width: 28px;
    height: 28px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: transparent;
    color: var(--ga-ink-1, #ada9a2);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    cursor: pointer;
  }

  .cpm-close:hover {
    color: var(--ga-ink-0, #f2ede4);
    border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24));
  }

  .cpm-body {
    flex: 1 1 auto;
    overflow-y: auto;
    padding-bottom: 14px;
  }

  .cpm-loading,
  .cpm-empty {
    padding: 40px;
    text-align: center;
    color: var(--ga-ink-1, #ada9a2);
    font-size: var(--ga-text-body, 13px);
  }

  .cpm-section-title {
    padding: 16px 18px 6px;
    color: var(--ga-ink-2, #89857e);
    font-size: var(--ga-text-eyebrow, 10px);
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
  }

  .cpm-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
    gap: 12px;
    padding: 6px 18px 18px;
  }

  .cpm-card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px;
    background: var(--ga-card, #16140f);
    color: inherit;
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-tile, 7px);
    cursor: pointer;
    text-align: left;
    transition: border-color 120ms, background 120ms;
  }

  .cpm-card:hover {
    background: var(--ga-sub, #1e1b16);
    border-color: var(--ga-selection-line, #5278ff);
  }

  .cpm-thumb {
    width: 100%;
    aspect-ratio: 16 / 9;
    object-fit: cover;
    background: var(--ga-slot, #060504);
    border-radius: 4px;
  }

  .cpm-thumb-empty {
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--ga-ink-2, #89857e);
    font-size: var(--ga-text-control, 12px);
  }

  .cpm-name,
  .cpm-name-row {
    min-width: 0;
  }

  .cpm-name-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .cpm-app-icon {
    width: 18px;
    height: 18px;
    flex: 0 0 auto;
    border-radius: 3px;
  }

  .cpm-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--ga-ink-0, #f2ede4);
    font-size: var(--ga-text-body, 13px);
  }
</style>
