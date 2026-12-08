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
  import { listPaintings } from '../../../mobile/studio/pro/paint/paintStore';
  import { LIBRARY_TABS, isCurrentItem, libraryCounts, libraryItems, type LibraryItem, type LibraryTab } from '../../../mobile/studio/pro/proLibrary';
  import type { ProActions, ProState } from './proTypes';

  let {
    s,
    a,
    mode = 'strip',
    tab = $bindable<LibraryTab>('visuals'),
    hitAt,
    onfull,
    compact = false,
  }: { s: ProState; a: ProActions; mode?: 'strip' | 'drawer'; tab?: LibraryTab; hitAt: (x: number, y: number) => number | null; onfull: () => void; compact?: boolean } = $props();

  let query = $state('');
  /** As many rows of pictures as the space under the program holds. */
  let rowHeight = $state(0);
  // Rows of about 100 pt fill the height exactly; the pictures widen to keep 16:9 (name under each).
  const rows = $derived(Math.max(1, Math.floor((rowHeight + 8) / 100)));
  const rowPx = $derived(rowHeight > 0 ? Math.max(80, Math.min(130, (rowHeight - 8 * (rows - 1)) / rows)) : 100);
  const colPx = $derived(Math.round(((rowPx - 22) * 16) / 9));
  const media = $derived(s.show.clips);
  // Saved paintings: read again when the set's clips change (a painting saved or placed) or the tab opens.
  const paintings = $derived.by(() => { void media; void tab; return listPaintings(); });
  const items = $derived(libraryItems(tab, s.libraryShaders, media, mode === 'drawer' && !compact ? query : '', paintings));
  const counts = $derived(libraryCounts(s.libraryShaders, media, paintings));
  /** Put a tile on a surface (a painting joins the set's clips first). */
  function place(index: number, item: LibraryItem) {
    if (item.paintingId) a.addPainting(item.paintingId);
    a.assignSurface(index, item.choice);
  }
  const surface = $derived(s.show.surfaces[s.selectedSurface]);

  let drag = $state<{ item: LibraryItem; x: number; y: number; over: number | null } | null>(null);
  let suppress = false;

  /**
   * Picking a tile up, as the 1.2 strip does: a finger runs on touch events with a move listener
   * that may cancel scrolling (the first movement decides: sideways scrolls the row, towards the
   * picture lifts the tile); a Pencil, trackpad or mouse uses pointer events and any drag lifts.
   */
  function dragSource(node: HTMLElement) {
    let start: { x: number; y: number; item: LibraryItem; touch: boolean } | null = null;
    let decided = false;
    const itemAt = (el: EventTarget | null) => {
      const key = (el as HTMLElement | null)?.closest?.('[data-library-item]')?.getAttribute('data-library-item');
      return items.find((i) => i.key === key) ?? null;
    };
    const begin = (x: number, y: number, el: EventTarget | null, touch: boolean) => {
      const item = itemAt(el);
      start = item && s.show.surfaces.length ? { x, y, item, touch } : null;
      decided = false;
    };
    /** True while the movement belongs to a drag (so the page must not scroll). */
    const moveTo = (x: number, y: number): boolean => {
      if (drag) {
        const over = hitAt(x, y);
        if (over !== drag.over) a.setDrop(over);
        drag = { ...drag, x, y, over };
        return true;
      }
      if (!start || decided) return false;
      const dx = x - start.x,
        dy = y - start.y;
      if (Math.hypot(dx, dy) < 8) return false;
      decided = true;
      if (start.touch && (dy > 0 || Math.abs(dx) > Math.abs(dy))) { start = null; return false; }
      drag = { item: start.item, x, y, over: null };
      return true;
    };
    const end = (x: number, y: number) => {
      start = null;
      if (!drag) return;
      const { item } = drag;
      const over = hitAt(x, y);
      drag = null;
      a.setDrop(null);
      suppress = true;
      setTimeout(() => (suppress = false), 400);
      if (over !== null) place(over, item);
    };
    const abandon = () => {
      start = null;
      if (drag) { drag = null; a.setDrop(null); }
    };
    const touchstart = (e: TouchEvent) => {
      if (e.touches.length !== 1) { abandon(); return; }
      begin(e.touches[0].clientX, e.touches[0].clientY, e.target, true);
    };
    const touchmove = (e: TouchEvent) => {
      const t = e.touches[0];
      if (t && moveTo(t.clientX, t.clientY) && e.cancelable) e.preventDefault();
    };
    const touchend = (e: TouchEvent) => {
      const t = e.changedTouches[0];
      if (t) end(t.clientX, t.clientY); else abandon();
    };
    const pointermove = (e: PointerEvent) => { if (moveTo(e.clientX, e.clientY)) e.preventDefault(); };
    const pointerup = (e: PointerEvent) => { stopPointer(); end(e.clientX, e.clientY); };
    const pointercancel = () => { stopPointer(); abandon(); };
    const stopPointer = () => {
      window.removeEventListener('pointermove', pointermove);
      window.removeEventListener('pointerup', pointerup);
      window.removeEventListener('pointercancel', pointercancel);
    };
    const pointerdown = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || e.button > 0) return;
      begin(e.clientX, e.clientY, e.target, false);
      window.addEventListener('pointermove', pointermove);
      window.addEventListener('pointerup', pointerup);
      window.addEventListener('pointercancel', pointercancel);
    };
    node.addEventListener('touchstart', touchstart, { passive: true });
    node.addEventListener('touchmove', touchmove, { passive: false });
    node.addEventListener('touchend', touchend);
    node.addEventListener('touchcancel', abandon);
    node.addEventListener('pointerdown', pointerdown);
    return {
      destroy() {
        stopPointer();
        node.removeEventListener('touchstart', touchstart);
        node.removeEventListener('touchmove', touchmove);
        node.removeEventListener('touchend', touchend);
        node.removeEventListener('touchcancel', abandon);
        node.removeEventListener('pointerdown', pointerdown);
      },
    };
  }
  function tap(item: LibraryItem) {
    if (suppress || !surface) return;
    place(s.selectedSurface, item);
  }
</script>

{#snippet tabsBar()}
  <div class="lib-tabs pro-seg" role="tablist" aria-label="Library">
    {#each LIBRARY_TABS as t (t.id)}<button role="tab" aria-selected={tab === t.id} class:active={tab === t.id} onclick={() => (tab = t.id)}><Icon name={t.icon} size={15} /><span>{t.label}</span><em>{counts[t.id]}</em></button>{/each}
  </div>
{/snippet}
{#snippet head()}
  {#if compact}{@render tabsBar()}{/if}
  <button class="lib-full" onclick={onfull}><Icon name="library" size={16} /><span>Full library</span></button>
{/snippet}

<Section title="Library" subtitle={surface && !compact ? `tap or drag onto ${surface.name}` : ''} icon="library" tone="deck" class={`pro-box pro-strip ${mode}`} actions={head}
  info="Drag a picture onto any surface in the picture above, or tap it to put it on the selected surface. Deck mix shows whatever plays in Play. L, M and XL say how hard a visual works this iPad; the wave mark means it moves with the music.">
  {#if !compact}<div class="lib-bar">
    {@render tabsBar()}
    {#if mode === 'drawer'}<label class="lib-search"><Icon name="search" size={15} /><input type="search" placeholder="Search" aria-label="Search the library" bind:value={query} /></label>{/if}
  </div>{/if}
  {#if tab === 'media' && !items.length}
    <div class="pro-empty row"><p>No photos or videos in this set yet.</p><button onclick={() => a.pickerImport('any')}><Icon name="upload" size={16} />Add photos or videos</button></div>
  {:else if tab === 'paintings' && !items.length}
    <div class="pro-empty row"><p>No paintings on this iPad yet. Open Paint (top right) to make one; it shows up here to drag onto a surface.</p></div>
  {:else}
    <div class="lib-row" role="group" aria-label="Pictures" use:dragSource bind:clientHeight={rowHeight} style:--rows={rows} style:--row={`${rowPx}px`} style:--col={`${colPx}px`}>
      {#each items as item (item.key)}
        <button class="lib-cell" data-library-item={item.key} aria-label={`${item.name}${item.cost ? `, ${item.cost}` : ''}. Tap to put on the selected surface, or drag onto a surface.`}
          onclick={() => tap(item)}>
          <ProLibraryTile {item} current={isCurrentItem(item, surface, s.show.clips)} />
        </button>
      {/each}
    </div>
  {/if}
</Section>
{#if drag}<div class="pro-drag" style:left={`${drag.x}px`} style:top={`${drag.y}px`} aria-hidden="true"><ProLibraryTile item={drag.item} /><span>{drag.over !== null ? `On ${s.show.surfaces[drag.over]?.name}` : 'Drop on a surface'}</span></div>{/if}
