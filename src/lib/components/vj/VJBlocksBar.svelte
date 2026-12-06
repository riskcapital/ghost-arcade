<script lang="ts">
  // Block tabs above the deck grid, with the snapshot bank, Audio Lab and show-underneath controls.
  // Moved out of VJModePanel.svelte; the panel passes in what it uses.
  import { addonAccess, offerAddon } from '../../addons/addonAccess';
  import { musicStudio } from '../../music/musicStudioStore';
  import { vjClipLauncher, type VJBlock } from '../../stores/vjClipLauncher';
  import { vjLayerSequencer } from '../../stores/vjLayerSequencer';
  import AudioLabIcon from '../AudioLabIcon.svelte';
  import ShowUnderneathBanner from '../show/ShowUnderneathBanner.svelte';
  import SnapshotBank from '../SnapshotBank.svelte';

  let {
    blockInputEl = $bindable(),
    dragOverBlockIndex,
    editingBlockId,
    editingBlockName = $bindable(),
    finishEditingBlock,
    handleAddBlock,
    handleBlockDragEnd,
    handleBlockDragOver,
    handleBlockDragStart,
    handleBlockDrop,
    handleBlockKeyDown,
    handleDeleteBlock,
    handleSelectBlock,
    openBlockContextMenu,
    startEditingBlock,
  }: {
    blockInputEl: HTMLInputElement | null;
    dragOverBlockIndex: number | null;
    editingBlockId: string | null;
    editingBlockName: string;
    finishEditingBlock: () => void;
    handleAddBlock: () => void;
    handleBlockDragEnd: () => void;
    handleBlockDragOver: (e: DragEvent, blockIdx: number) => void;
    handleBlockDragStart: (e: DragEvent, blockIdx: number) => void;
    handleBlockDrop: (e: DragEvent, blockIdx: number) => void;
    handleBlockKeyDown: (e: KeyboardEvent) => void;
    handleDeleteBlock: (blockId: string, e: MouseEvent) => void;
    handleSelectBlock: (blockId: string) => void;
    openBlockContextMenu: (e: MouseEvent, blockId: string) => void;
    startEditingBlock: (block: VJBlock, e: MouseEvent) => void;
  } = $props();
</script>

<div class="blocks-tab-bar">
  <div class="blocks-tabs">
    {#each $vjClipLauncher.blocks as block, blockIdx (block.id)}
      <div
        class="block-tab"
        class:active={$vjClipLauncher.activeBlockId === block.id}
        class:dragover={dragOverBlockIndex === blockIdx}
        draggable={editingBlockId !== block.id}
        onclick={() => handleSelectBlock(block.id)}
        ondblclick={(e) => startEditingBlock(block, e)}
        oncontextmenu={(e) => openBlockContextMenu(e, block.id)}
        ondragstart={(e) => handleBlockDragStart(e, blockIdx)}
        ondragover={(e) => handleBlockDragOver(e, blockIdx)}
        ondrop={(e) => handleBlockDrop(e, blockIdx)}
        ondragend={handleBlockDragEnd}
        role="tab"
        tabindex="0"
        data-midi-path="vj:block:{blockIdx}"
        data-midi-label="Block {blockIdx + 1}: {block.name}"
        data-midi-mode="toggle"
      >
        {#if editingBlockId === block.id}
          <input
            bind:this={blockInputEl}
            type="text"
            class="block-name-input"
            bind:value={editingBlockName}
            onblur={finishEditingBlock}
            onkeydown={handleBlockKeyDown}
            onclick={(e) => e.stopPropagation()}
          />
        {:else}
          <span class="block-name">{block.name}</span>
        {/if}
        {#if $vjClipLauncher.blocks.length > 1}
          <button
            class="block-delete-btn"
            onclick={(e) => handleDeleteBlock(block.id, e)}
            title="Delete block"
          >
            x
          </button>
        {/if}
      </div>
    {/each}
    <button class="add-block-btn" onclick={handleAddBlock} title="Add new block" aria-label="Add new block">+</button>
  </div>
  <!-- The show underneath and its Return live by the decks: in the
       header they overran the MIX/STAGE/MAP toggle and the macro
       bank below 1800 px. -->
  <ShowUnderneathBanner />
  <div class="grid-snaps">
    <SnapshotBank placement="inline" />
  </div>
  <div class="vj-dock-group vj-dock-tools">
    <button
      class="vj-seq-toggle-btn dock-labelled-btn"
      class:active={$vjLayerSequencer.isOpen}
      onclick={() => vjLayerSequencer.toggleOpen()}
      title="Layer sequencer"
    >
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <rect x="3" y="5" width="4" height="14" rx="1.2" fill="currentColor"/>
        <rect x="10" y="8" width="4" height="11" rx="1.2" fill="currentColor"/>
        <rect x="17" y="3" width="4" height="16" rx="1.2" fill="currentColor"/>
        <path d="M4 20h16" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
      </svg>
      Sequencer
    </button>

    {#if $addonAccess['addon.audio-lab']}
    <button
      class="vj-seq-toggle-btn dock-labelled-btn"
      class:active={$musicStudio.isOpen}
      onclick={() => musicStudio.toggleOpen()}
      title="Audio Lab: play instruments and beats that drive note-reactive visuals"
    >
      <AudioLabIcon size={15} compact />
      Audio Lab
    </button>
    {:else}
    <button
      class="vj-seq-toggle-btn dock-labelled-btn addon-locked"
      onclick={() => offerAddon('addon.audio-lab')}
      title="Audio Lab is a paid add-on: try it free for 3 days"
      data-addon-dock="addon.audio-lab"
    >
      <AudioLabIcon size={15} compact />
      Audio Lab
      <svg class="dock-lock" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>
    </button>
    {/if}

    {#if $vjClipLauncher.isLive}
      <button
        class="ab-toggle-btn dock-labelled-btn"
        class:active={$vjClipLauncher.crossfaderEnabled}
        onclick={() => vjClipLauncher.setCrossfaderEnabled(!$vjClipLauncher.crossfaderEnabled)}
        title="Split the deck into two independent banks with a transition fader between them"
        data-midi-path="vj:crossfader:enabled"
        data-midi-label="Crossfader Enabled"
        data-midi-mode="toggle"
      >
        Split Deck A/B
      </button>
    {/if}
  </div>
</div>

<style>
  /* ===== Deck toolbar toggles: Sequencer, Music, Split deck A/B =====
     Same chip as the dock's tempo controls: card face, hairline, sentence
     case. On is the selection colour, as for every other toggle. */
  .ab-toggle-btn,
  .vj-seq-toggle-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: var(--vj-control-h);
    box-sizing: border-box;
    padding: 0 12px;
    border-radius: var(--ga-r-hard, 5px);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    background: var(--ga-card, #16140f);
    color: var(--ga-ink-1, #ada9a2);
    font-family: inherit;
    font-size: var(--vj-header-font);
    font-weight: var(--ga-weight-control, 600);
    letter-spacing: 0;
    cursor: pointer;
    transition: background 0.15s, color 0.15s, border-color 0.15s;
    flex: 0 0 auto;
  }
  /* The mark takes the shared icon blue in every state (as in the add-layer
     menu, plugin cards and the Looks button); the label stays ink. */
  .vj-seq-toggle-btn :global(svg) {
    color: var(--ga-icon, #5278ff);
  }
  .ab-toggle-btn:hover,
  .vj-seq-toggle-btn:hover {
    border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24));
    color: var(--ga-ink-0, #f2ede4);
  }
  .ab-toggle-btn.active,
  .vj-seq-toggle-btn.active {
    background: var(--ga-selection-bg, #1f3170);
    border-color: var(--ga-selection-line, #5278ff);
    color: var(--ga-selection-ink, #e0e8ff);
  }
  .ab-toggle-btn:focus-visible,
  .vj-seq-toggle-btn:focus-visible {
    outline: 2px solid var(--ga-focus, #8aa4ff);
    outline-offset: 1px;
  }

  /* The deck bars (blocks row and this dock) use the top bar's control
     size, so their own chips match the tempo widgets that sit in them:
     30px, 13px, 600. Compact controls wrap as groups on narrow decks;
     popovers stay unclipped. */
  .vj-dock-group {
    flex: 1 1 auto;
    flex-wrap: wrap;
    display: flex;
    align-items: center;
    gap: var(--vj-meter-gap);
    min-width: 0;
  }
  .vj-dock-tools {
    flex-wrap: nowrap;
    --vj-header-font: var(--ga-text-body, 13px);
    --vj-control-h: var(--ga-bar-control-h, 30px);
    margin-left: auto;
    gap: var(--ga-bar-gap, 6px);
    flex: 0 0 auto;
  }
  /* Labelled toolbar buttons: icon + word, sized like the other chips. */
  .dock-labelled-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    width: auto;
    height: var(--vj-control-h);
    padding: 0 12px;
    font-size: var(--vj-header-font);
    font-weight: var(--ga-weight-control, 600);
    letter-spacing: 0;
    white-space: nowrap;
  }

  /* Blocks Tab Bar: the deck's top bar. Same face, padding and control
     size as the dock under it, so the two read as one pair. */
  .blocks-tab-bar {
    --vj-header-font: var(--ga-text-body, 13px);
    --vj-control-h: var(--ga-bar-control-h, 30px);
    background: var(--ga-bar, #100f0d);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-soft, 8px);
    min-height: 44px;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 8px;
    padding: 6px 8px;
  }

  .blocks-tabs {
    display: flex;
    align-items: center;
    gap: 4px;
    flex: 1;
    min-width: 0;
    overflow-x: auto;
  }

  .grid-snaps {
    display: flex;
    align-items: center;
    margin-left: auto;
    flex: 0 0 auto;
    position: relative;
    /* The snapshot tray opens over the transport dock (z-index: 15).
       Its parent must also sit above that dock's stacking context. */
    z-index: 20;
  }

  .blocks-tabs::-webkit-scrollbar {
    height: 4px;
  }

  .blocks-tabs::-webkit-scrollbar-track {
    background: var(--ga-bar, #100f0d);
  }

  .blocks-tabs::-webkit-scrollbar-thumb {
    background: var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: 2px;
  }

  .block-tab {
    display: flex;
    align-items: center;
    gap: 6px;
    height: var(--vj-control-h);
    box-sizing: border-box;
    padding: 0 12px;
    background: var(--ga-card, #16140f);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    cursor: pointer;
    transition: background 0.15s, border-color 0.15s, color 0.15s;
    white-space: nowrap;
    min-width: 80px;
    flex: 0 0 auto;
  }

  .block-tab:hover {
    border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24));
  }

  .block-tab:hover .block-name {
    color: var(--ga-ink-0, #f2ede4);
  }

  .block-tab:focus-visible {
    outline: 2px solid var(--ga-focus, #8aa4ff);
    outline-offset: 1px;
  }

  .block-tab.active {
    background: var(--ga-selection-bg, #1f3170);
    border-color: var(--ga-selection-line, #5278ff);
    color: var(--ga-selection-ink, #e0e8ff);
  }

  .block-tab.active .block-name {
    color: var(--ga-selection-ink, #e0e8ff);
  }

  .block-tab.dragover {
    border-color: var(--ga-selection-line, #5278ff);
    box-shadow: 0 0 0 1px var(--ga-selection-line, #5278ff);
    transform: translateY(-1px);
  }

  .block-name {
    font-size: var(--vj-header-font);
    font-weight: var(--ga-weight-control, 600);
    color: var(--ga-ink-1, #ada9a2);
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .block-name-input {
    background: var(--ga-slot, #060504);
    border: 1px solid var(--ga-focus, #8aa4ff);
    border-radius: 3px;
    color: var(--ga-ink-0, #f2ede4);
    font-family: inherit;
    font-size: var(--vj-header-font);
    font-weight: var(--ga-weight-control, 600);
    padding: 2px 6px;
    width: 80px;
    outline: none;
  }

  .block-delete-btn {
    background: none;
    border: none;
    color: var(--ga-ink-2, #89857e);
    font-size: var(--ga-text-body, 13px);
    font-weight: 700;
    cursor: pointer;
    padding: 0;
    width: 16px;
    height: 16px;
    line-height: 16px;
    text-align: center;
    border-radius: 50%;
    opacity: 0;
    transition: opacity 0.1s, background 0.1s, color 0.1s;
  }

  .block-tab:hover .block-delete-btn {
    opacity: 1;
  }

  .block-delete-btn:hover {
    background: color-mix(in srgb, var(--ga-rec, #ff3b30) 25%, transparent);
    color: var(--ga-rec, #ff3b30);
  }

  .block-tab.active .block-delete-btn {
    color: var(--ga-selection-ink, #e0e8ff);
  }

  .block-tab.active .block-delete-btn:hover {
    background: rgba(0, 0, 0, 0.25);
    color: var(--ga-selection-ink, #e0e8ff);
  }

  /* Add block: a dashed slot where the next tab will go. */
  .add-block-btn {
    width: 36px;
    height: var(--vj-control-h);
    box-sizing: border-box;
    background: transparent;
    border: 1px dashed var(--ga-line-3, rgba(245, 236, 222, 0.24));
    border-radius: var(--ga-r-hard, 5px);
    color: var(--ga-ink-2, #89857e);
    font-size: 16px;
    font-weight: 400;
    line-height: 1;
    cursor: pointer;
    transition: background 0.15s, border-color 0.15s, color 0.15s;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
  }

  .add-block-btn:hover {
    background: var(--ga-card, #16140f);
    border-color: var(--ga-ink-2, #89857e);
    color: var(--ga-ink-0, #f2ede4);
  }

  /* A paid add-on that is locked here: not draggable, its card offers Try / Buy. */
  .addon-locked { opacity: 0.75; }
  .dock-lock { margin-left: 2px; opacity: 0.8; }
</style>
