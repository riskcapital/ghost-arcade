<!-- Media Library, Blocks tab: Map Blocks presets (user-saved + 32 built-in)
     as draggable & clickable cards. Drag onto any Timeline row (single slice,
     overlay sub-row, or multi-slice Group Row), or click to place at the
     playhead on the active Timeline row (or apply/create a Map Blocks layer
     in Mapping mode). In VJ mode a click adds the preset to the deck as a
     clip with its own copy of the wall; a drag drops it on a cell. -->
<script lang="ts">
  import { get } from 'svelte/store';
  import { project, selectedLayer } from '../stores/layers';
  import {
    MAP_BLOCKS_CATEGORIES,
    MAP_BLOCKS_LOOKS,
    defaultClipTimingForBehavior,
    mapBlocksLookContent,
    normalizeMapBlocksContent,
    type MapBlocksCategory,
    type MapBlocksContent,
    type MapBlocksLook,
  } from '../forge/mapBlocks';
  import {
    mapBlocksPresets,
    removeMapBlocksPreset,
    type MapBlocksUserPreset,
  } from '../stores/mapBlocksPresets';
  import { placeOnSelectedGroupRow } from './show/timeline/groupRowUi';
  import { MEDIA_SOURCE_DRAG_TYPE } from './show/timeline/clipMedia';
  import { mapBlocksLookThumb } from '../vj/mapBlocksClip';

  interface Props {
    vjMode?: boolean;
    /** VJ mode: put the card on the deck (the next empty cell). */
    onVJAdd?: ((payload: ReturnType<typeof makePayload>) => void) | null;
  }
  let { vjMode = false, onVJAdd = null }: Props = $props();

  let category = $state<'all' | 'mine' | MapBlocksCategory>('all');
  let query = $state('');

  const featuredLooks = MAP_BLOCKS_LOOKS.filter((l) => l.featured);

  const userList = $derived.by(() => {
    const q = query.trim().toLowerCase();
    if (category !== 'all' && category !== 'mine') return [];
    return $mapBlocksPresets.filter((p) => !q || p.name.toLowerCase().includes(q) || p.tag.toLowerCase().includes(q));
  });

  const builtInList = $derived.by(() => {
    const q = query.trim().toLowerCase();
    if (category === 'mine') return [];
    return featuredLooks.filter((l) => {
      if (category !== 'all' && l.category !== category) return false;
      if (!q) return true;
      return l.label.toLowerCase().includes(q) || l.tag.toLowerCase().includes(q);
    });
  });

  function makePayload(name: string, content: MapBlocksContent, lookId?: string) {
    const clean = normalizeMapBlocksContent(content);
    return {
      id: lookId ? `map-blocks:${lookId}` : 'map-blocks:custom',
      type: 'map-blocks' as const,
      name,
      src: `map-blocks://${lookId ?? 'custom'}`,
      mapBlocksContent: clean,
      mapBlocksLookId: lookId,
      mapBlocksTiming: defaultClipTimingForBehavior(clean.behavior),
    };
  }

  function clickPreset(name: string, content: MapBlocksContent, lookId?: string) {
    const payload = makePayload(name, content, lookId);
    if (vjMode) {
      onVJAdd?.(payload);
      return;
    }
    // If a Timeline row or Group Row is targeted, place the clip right at the playhead!
    if (placeOnSelectedGroupRow(payload)) return;
    // Otherwise in Mapping mode: apply to selected Map Blocks layer, or add a new Map Blocks layer.
    const target = get(selectedLayer);
    if (target?.type === 'map-blocks') {
      project.updateLayer(target.id, {
        mapBlocksContent: normalizeMapBlocksContent({
          ...payload.mapBlocksContent,
          room: target.mapBlocksContent?.room ?? 'alpha',
          facadeLayerId: target.mapBlocksContent?.facadeLayerId ?? null,
          revealLayerId: target.mapBlocksContent?.revealLayerId ?? null,
        }),
      });
    } else {
      project.addMapBlocksLayer(name);
      const latest = get(selectedLayer);
      if (latest?.type === 'map-blocks') {
        project.updateLayer(latest.id, { mapBlocksContent: payload.mapBlocksContent });
      }
    }
  }

  function dragStart(name: string, content: MapBlocksContent, lookId: string | undefined, e: DragEvent) {
    if (!e.dataTransfer) return;
    const payload = makePayload(name, content, lookId);
    (window as any).__ghostVJMediaTrayDragPayload = payload;
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData(MEDIA_SOURCE_DRAG_TYPE, JSON.stringify(payload));
    e.dataTransfer.setData('text/plain', name);
  }

  function dragEnd() {
    setTimeout(() => { delete (window as any).__ghostVJMediaTrayDragPayload; }, 0);
  }

  function lookContent(look: MapBlocksLook): MapBlocksContent {
    return mapBlocksLookContent(look.id);
  }
</script>

<div class="mb-tray" data-map-blocks-library>
  <div class="head">
    <div class="cats" role="tablist">
      <button class:active={category === 'all'} onclick={() => (category = 'all')}>All</button>
      {#if $mapBlocksPresets.length > 0}
        <button class:active={category === 'mine'} onclick={() => (category = 'mine')}>Mine ({$mapBlocksPresets.length})</button>
      {/if}
      {#each MAP_BLOCKS_CATEGORIES as c (c.id)}
        <button class:active={category === c.id} onclick={() => (category = c.id)}>{c.label}</button>
      {/each}
    </div>
    <input class="search" type="search" placeholder="Search Map Blocks presets" bind:value={query} />
  </div>
  {#if vjMode}
    <p class="hint">Click to add to the VJ deck, or drag onto a cell. Each clip keeps its own copy of the wall.</p>
  {:else}
    <p class="hint">Drag any preset onto a Timeline row (or Group row for multiple slices) and stretch to fit.</p>
  {/if}

  {#if userList.length > 0}
    <div class="section">My Map Blocks Presets</div>
    <div class="grid">
      {#each userList as preset (preset.id)}
        <div class="item">
          <button
            class="card"
            style="--accent: {preset.accent}"
            draggable="true"
            ondragstart={(e) => dragStart(preset.name, preset.content, `user:${preset.id}`, e)}
            ondragend={dragEnd}
            onclick={() => clickPreset(preset.name, preset.content, `user:${preset.id}`)}
            title="{preset.name} · {preset.tag}"
          >
            <span class="bar"></span>
            <span class="meta">
              <span class="name">{preset.name}</span>
              <span class="tag">{preset.tag}</span>
            </span>
          </button>
          <button class="del" onclick={() => removeMapBlocksPreset(preset.id)} aria-label="Remove {preset.name}" title="Delete preset">×</button>
        </div>
      {/each}
    </div>
  {/if}

  {#if builtInList.length > 0}
    {#if userList.length > 0}<div class="section">Built-in Presets ({builtInList.length})</div>{/if}
    <div class="grid">
      {#each builtInList as look (look.id)}
        <button
          class="card"
          style="--accent: {look.accent}"
          draggable="true"
          ondragstart={(e) => dragStart(look.label, lookContent(look), look.id, e)}
          ondragend={dragEnd}
          onclick={() => clickPreset(look.label, lookContent(look), look.id)}
          title="{look.label} · {look.tag}"
          data-map-blocks-preset={look.id}
        >
          {#if mapBlocksLookThumb(look.id)}
            <img class="pic" src={mapBlocksLookThumb(look.id)} alt="" draggable="false" />
          {:else}
            <span class="bar"></span>
          {/if}
          <span class="meta">
            <span class="name">{look.label}</span>
            <span class="tag">{look.tag}</span>
          </span>
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .mb-tray {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px 10px 16px;
    overflow-y: auto;
    height: 100%;
    box-sizing: border-box;
  }

  .head {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .cats {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .cats button {
    height: 22px;
    padding: 0 8px;
    border-radius: 999px;
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.14));
    background: var(--ga-sub, rgba(255, 255, 255, 0.04));
    color: var(--ga-ink-2, #9b9790);
    font-size: 10px;
    font-weight: 600;
    cursor: pointer;
  }

  .cats button.active {
    border-color: var(--ga-selection-line, #5278ff);
    background: var(--ga-selection-bg, #1f3170);
    color: var(--ga-selection-ink, #e0e8ff);
  }

  .search {
    height: 26px;
    padding: 0 8px;
    border-radius: 5px;
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.14));
    background: var(--ga-slot, #0a0908);
    color: var(--ga-ink-0, #f2ede4);
    font-size: 11px;
  }

  .hint {
    margin: 0;
    font-size: 10px;
    color: var(--ga-ink-2, #89857e);
    line-height: 1.35;
  }

  .section {
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.07em;
    text-transform: uppercase;
    color: var(--ga-ink-2, #89857e);
    margin-top: 2px;
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
  }

  .item {
    position: relative;
    display: flex;
  }

  .item .card { flex: 1; }

  .card {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 8px;
    border-radius: 6px;
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.14));
    background: var(--ga-sub, rgba(255, 255, 255, 0.04));
    color: var(--ga-ink-0, #f2ede4);
    text-align: left;
    cursor: grab;
    min-width: 0;
  }

  .card:hover {
    border-color: rgba(235, 240, 255, 0.5);
    background: rgba(255, 255, 255, 0.08);
  }

  .bar {
    width: 6px;
    height: 26px;
    border-radius: 3px;
    background: var(--accent, #e8eaee);
    flex-shrink: 0;
  }

  .pic {
    width: 46px;
    height: 26px;
    border-radius: 3px;
    object-fit: cover;
    background: #000;
    flex-shrink: 0;
  }

  .meta {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .name {
    font-size: 11px;
    font-weight: 700;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .tag {
    font-size: 9px;
    color: var(--ga-ink-2, #9b9790);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .del {
    position: absolute;
    top: 3px;
    right: 3px;
    width: 17px;
    height: 17px;
    padding: 0;
    border-radius: 3px;
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.14));
    background: rgba(16, 15, 13, 0.9);
    color: var(--ga-ink-1, #ada9a2);
    font-size: 11px;
    line-height: 1;
    cursor: pointer;
    opacity: 0;
  }

  .item:hover .del { opacity: 1; }
  .del:hover { color: #ff8e80; border-color: #ff8e80; }
</style>
