<!-- Media Library, Specters tab: the native 3D instruments as picture cards.
     A card, or one of its Looks, drags straight onto a VJ cell or the
     Mapping canvas; a click adds it to the deck (VJ) or puts it on the
     selected GPU layer / a new one (Mapping). -->
<script lang="ts">
  import { get } from 'svelte/store';
  import { selectedLayer } from '../stores/layers';
  import { addSpecterLayer, putSpecterOnLayer } from '../specters/specterMapping';
  import { gpuShaderFavourites, toggleGpuShaderFavourite } from '../stores/gpuShaderFavourites';
  import {
    SPECTER_GROUPS, filterSpecters, specterCatalog, specterPayload, specterThumbUrl,
    type SpecterGroup, type SpecterPayload,
  } from '../specters/specters';
  import type { GpuShaderDef, GpuShaderLook } from '../renderer/gpuShaderTypes';

  interface Props {
    vjMode?: boolean;
    onVJAdd?: ((payload: SpecterPayload) => void) | null;
  }
  let { vjMode = false, onVJAdd = null }: Props = $props();

  const specters = specterCatalog();

  // The rendered pictures, listed once per session.
  let baked = $state<Set<string>>(new Set());
  $effect(() => {
    void fetch('./gpu-shader-thumbs/index.json')
      .then((r) => (r.ok ? r.json() : []))
      .catch(() => [])
      .then((list) => { baked = new Set(Array.isArray(list) ? list : []); });
  });

  let group = $state<SpecterGroup | 'all' | 'starred'>('all');
  let query = $state('');
  let openLooks = $state<string | null>(null);
  const shown = $derived(filterSpecters(specters, { group, query, starred: $gpuShaderFavourites }));

  function add(def: GpuShaderDef, look: GpuShaderLook | null) {
    const payload = specterPayload(def, look, baked);
    if (vjMode) {
      onVJAdd?.(payload);
      return;
    }
    // Mapping: the selected GPU layer changes Specter; otherwise a new layer.
    const target = get(selectedLayer);
    if (!(target && putSpecterOnLayer(target.id, payload))) addSpecterLayer(payload);
  }

  function dragStart(def: GpuShaderDef, look: GpuShaderLook | null, e: DragEvent) {
    if (!e.dataTransfer) return;
    const payload = specterPayload(def, look, baked);
    (window as any).__ghostVJMediaTrayDragPayload = payload;
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData('application/x-ghost-media-source', JSON.stringify(payload));
    e.dataTransfer.setData('application/x-ghost-vj-clip', JSON.stringify({
      type: 'gpu', id: payload.id, pluginName: payload.name, shaderId: def.id, lookId: look?.id, thumbnail: payload.thumbnail, src: payload.src,
    }));
    e.dataTransfer.setData('text/plain', payload.id);
  }

  function dragEnd() {
    setTimeout(() => { delete (window as any).__ghostVJMediaTrayDragPayload; }, 0);
  }

</script>

<div class="specters" data-specter-library>
  <div class="head">
    <div class="groups" role="tablist">
      <button class:active={group === 'all'} onclick={() => (group = 'all')}>All</button>
      {#each SPECTER_GROUPS as g (g.id)}
        <button class:active={group === g.id} onclick={() => (group = g.id)}>{g.label}</button>
      {/each}
      <button class:active={group === 'starred'} onclick={() => (group = 'starred')} title="Starred Specters">★</button>
    </div>
    <input class="search" type="search" placeholder="Search Specters" bind:value={query} />
  </div>
  <p class="hint">{#if vjMode}Click or drag to add to VJ deck{:else}Click to put on the selected GPU layer, or drag onto the canvas{/if}</p>

  <div class="grid">
    {#each shown as def (def.id)}
      {@const thumb = specterThumbUrl(def.id, baked)}
      {@const looks = def.looks ?? []}
      <div class="specter" class:expanded={openLooks === def.id} data-specter-id={def.id}>
        <button
          class="card"
          draggable="true"
          ondragstart={(e) => dragStart(def, null, e)}
          ondragend={dragEnd}
          onclick={() => add(def, null)}
          title={def.description}
        >
          <span class="pic">
            {#if thumb}<img src={thumb} alt="" draggable="false" loading="lazy" />{/if}
          </span>
          <span class="name">{def.label}</span>
        </button>
        <button
          class="star"
          class:on={$gpuShaderFavourites.includes(def.id)}
          onclick={() => toggleGpuShaderFavourite(def.id)}
          aria-label="Star {def.label}"
          title="Star"
        >★</button>
        {#if looks.length}
          <button class="looks-toggle" aria-expanded={openLooks === def.id} onclick={() => (openLooks = openLooks === def.id ? null : def.id)}>
            {looks.length} Looks <span class="chev" aria-hidden="true">{openLooks === def.id ? '▴' : '▾'}</span>
          </button>
        {/if}
      </div>
      {#if openLooks === def.id}
        <div class="looks" data-specter-looks={def.id}>
          {#each looks as look (look.id)}
            {@const lookThumb = specterThumbUrl(def.id, baked, look.id)}
            <button
              class="look"
              draggable="true"
              ondragstart={(e) => dragStart(def, look, e)}
              ondragend={dragEnd}
              onclick={() => add(def, look)}
              title="{def.label} · {look.label}"
              data-look-id={look.id}
            >
              {#if lookThumb && lookThumb !== thumb}<img src={lookThumb} alt="" draggable="false" loading="lazy" />{/if}
              <span>{look.label}</span>
            </button>
          {/each}
        </div>
      {/if}
    {:else}
      <p class="empty">No Specters match.</p>
    {/each}
  </div>
</div>

<style>
  .specters { display: flex; flex-direction: column; gap: 6px; font-size: var(--ga-text-control); }
  .head { display: flex; flex-direction: column; gap: 6px; }
  .groups { display: flex; flex-wrap: wrap; gap: 4px; }
  .groups button {
    height: var(--ga-control-h-sm, 22px);
    padding: 0 8px;
    font: inherit;
    font-size: var(--ga-text-meta);
    color: var(--ga-ink-1, #bbb);
    background: transparent;
    border: 1px solid var(--ga-line-2, #3a3a42);
    border-radius: var(--ga-r-hard, 3px);
    cursor: pointer;
  }
  .groups button:hover { color: var(--ga-ink-0, #eee); }
  .groups button.active { color: var(--ga-selection-ink, #e0e8ff); background: var(--ga-selection-bg, #1f3170); border-color: var(--ga-selection-line, #5278ff); }
  .search {
    height: var(--ga-control-h-sm, 24px);
    padding: 0 8px;
    font: inherit;
    color: var(--ga-ink-0, #eee);
    background: var(--ga-field, rgba(0, 0, 0, 0.25));
    border: 1px solid var(--ga-line-2, #3a3a42);
    border-radius: var(--ga-r-hard, 3px);
  }
  .hint, .empty { margin: 0; color: var(--ga-ink-2, #888); font-size: var(--ga-text-meta); }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(132px, 1fr)); gap: 8px; }
  .specter { position: relative; display: flex; flex-direction: column; gap: 2px; }
  .card {
    display: flex;
    flex-direction: column;
    padding: 0;
    font: inherit;
    color: var(--ga-ink-0, #eee);
    text-align: left;
    background: none;
    border: 1px solid var(--ga-line-2, #2c2c33);
    border-radius: var(--ga-r-hard, 3px);
    overflow: hidden;
    cursor: grab;
  }
  .card:hover { border-color: var(--ga-line-3, #4a4a52); }
  .specter.expanded .card { border-color: var(--ga-selection-line, #5278ff); }
  .pic { display: block; aspect-ratio: 16 / 9; background: #000; }
  .pic img { display: block; width: 100%; height: 100%; object-fit: cover; }
  .name { padding: 4px 6px; font-weight: var(--ga-weight-control); overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .star {
    position: absolute;
    top: 2px;
    right: 2px;
    width: 22px;
    height: 22px;
    padding: 0;
    font-size: 13px;
    line-height: 1;
    color: rgba(255, 255, 255, 0.45);
    background: none;
    border: 0;
    text-shadow: 0 1px 2px #000;
    cursor: pointer;
  }
  .star:hover, .star.on { color: #ffd34d; }
  .looks-toggle {
    align-self: flex-start;
    padding: 0 2px;
    font: inherit;
    font-size: var(--ga-text-meta);
    color: var(--ga-ink-2, #888);
    background: none;
    border: 0;
    cursor: pointer;
  }
  .looks-toggle:hover, .specter.expanded .looks-toggle { color: var(--ga-ink-0, #eee); }
  .chev { font-size: 11px; }
  .looks { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 4px; padding: 2px 0 4px; }
  .look {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 26px;
    padding: 0 8px;
    font: inherit;
    font-size: var(--ga-text-meta);
    color: var(--ga-ink-1, #bbb);
    background: var(--ga-card, rgba(255, 255, 255, 0.03));
    border: 1px solid var(--ga-line-2, #3a3a42);
    border-radius: var(--ga-r-hard, 3px);
    cursor: grab;
  }
  .look:hover { color: var(--ga-ink-0, #eee); border-color: var(--ga-line-3, #4a4a52); }
  .look img { height: 18px; aspect-ratio: 16 / 9; object-fit: cover; border-radius: 2px; }
</style>
