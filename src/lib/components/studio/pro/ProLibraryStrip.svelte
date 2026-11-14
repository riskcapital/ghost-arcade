<script lang="ts">
  /**
   * The library under the picture in Map: one row of pictures on the 11-inch, a two-row drawer with
   * search on the 13-inch. Drag a tile onto a surface in the picture, or tap it to put it on the
   * selected surface. With a finger a sideways swipe scrolls the row and an upward drag lifts the
   * tile; with a Pencil, trackpad or mouse any drag lifts it.
   */
  import Section from '../ui/Section.svelte';
  import Icon from '../StudioIcon.svelte';
  import ProLibraryTile from './ProLibraryTile.svelte';
  import { LIBRARY_TABS, isCurrentItem, libraryCounts, libraryItems, type LibraryItem, type LibraryTab } from '../../../mobile/studio/pro/proLibrary';
  import type { ProActions, ProState } from './proTypes';

  let {
    s,
    a,
    mode = 'strip',
    tab = $bindable<LibraryTab>('visuals'),
    hitAt,
    onfull,
  }: { s: ProState; a: ProActions; mode?: 'strip' | 'drawer'; tab?: LibraryTab; hitAt: (x: number, y: number) => number | null; onfull: () => void } = $props();

  let query = $state('');
  const media = $derived(s.show.clips);
  const items = $derived(libraryItems(tab, s.libraryShaders, media, mode === 'drawer' ? query : ''));
  const counts = $derived(libraryCounts(s.libraryShaders, media));
  const surface = $derived(s.show.surfaces[s.selectedSurface]);

  let start: { x: number; y: number; id: number; touch: boolean; item: LibraryItem } | null = null;
  let drag = $state<{ item: LibraryItem; x: number; y: number; over: number | null } | null>(null);
  let suppress = false;

  function down(e: PointerEvent, item: LibraryItem) {
    if (e.button > 0) return;
    start = { x: e.clientX, y: e.clientY, id: e.pointerId, touch: e.pointerType === 'touch', item };
  }
  function move(e: PointerEvent) {
    if (!start || e.pointerId !== start.id) return;
    if (!drag) {
      const dx = e.clientX - start.x,
        dy = e.clientY - start.y;
      if (Math.hypot(dx, dy) < 8) return;
      if (start.touch && Math.abs(dx) > Math.abs(dy)) { start = null; return; }
      try { (e.currentTarget as Element).setPointerCapture(e.pointerId); } catch { /* the pointer is gone */ }
      drag = { item: start.item, x: e.clientX, y: e.clientY, over: null };
    }
    e.preventDefault();
    const over = hitAt(e.clientX, e.clientY);
    if (over !== drag.over) a.setDrop(over);
    drag = { ...drag, x: e.clientX, y: e.clientY, over };
  }
  function up(e: PointerEvent) {
    if (!start || e.pointerId !== start.id) return;
    start = null;
    if (!drag) return;
    const { item } = drag;
    const over = hitAt(e.clientX, e.clientY);
    drag = null;
    a.setDrop(null);
    suppress = true;
    setTimeout(() => (suppress = false), 300);
    if (over !== null) a.assignSurface(over, item.choice);
  }
  function cancel() {
    start = null;
    if (drag) { drag = null; a.setDrop(null); }
  }
  function tap(item: LibraryItem) {
    if (suppress || !surface) return;
    a.assignSurface(s.selectedSurface, item.choice);
  }
</script>

{#snippet head()}
  {#if mode === 'drawer'}<label class="lib-search"><Icon name="search" size={15} /><input type="search" placeholder="Search" aria-label="Search the library" bind:value={query} /></label>{/if}
  <button class="lib-full" onclick={onfull}><Icon name="library" size={16} /><span>Full library</span></button>
{/snippet}

<Section title="Library" icon="library" tone="deck" class={`pro-box pro-strip ${mode}`} subtitle={surface ? `tap to put on ${surface.name}` : ''} actions={head}
  info="Drag a picture onto any surface in the picture above, or tap it to put it on the selected surface. Deck mix shows whatever plays in Play. L, M and XL say how hard a visual works this iPad; the wave mark means it moves with the music.">
  <div class="lib-tabs pro-seg" role="tablist" aria-label="Library">
    {#each LIBRARY_TABS as t (t.id)}<button role="tab" aria-selected={tab === t.id} class:active={tab === t.id} onclick={() => (tab = t.id)}><Icon name={t.icon} size={15} /><span>{t.label}</span><em>{counts[t.id]}</em></button>{/each}
  </div>
  {#if tab === 'media' && !items.length}
    <div class="pro-empty row"><p>No photos or videos in this set yet.</p><button onclick={() => a.pickerImport('any')}><Icon name="upload" size={16} />Add photos or videos</button></div>
  {:else}
    <div class="lib-row" role="group" aria-label="Pictures" onpointermove={move} onpointerup={up} onpointercancel={cancel} onlostpointercapture={() => { if (drag) cancel(); }}>
      {#each items as item (item.key)}
        <button class="lib-cell" data-library-item={item.key} aria-label={`${item.name}${item.cost ? `, ${item.cost}` : ''}. Tap to put on the selected surface, or drag onto a surface.`}
          onpointerdown={(e) => down(e, item)} onclick={() => tap(item)}>
          <ProLibraryTile {item} current={isCurrentItem(item, surface, s.show.clips)} />
        </button>
      {/each}
    </div>
  {/if}
</Section>
{#if drag}<div class="pro-drag" style:left={`${drag.x}px`} style:top={`${drag.y}px`} aria-hidden="true"><ProLibraryTile item={drag.item} /><span>{drag.over !== null ? `On ${s.show.surfaces[drag.over]?.name}` : 'Drop on a surface'}</span></div>{/if}
