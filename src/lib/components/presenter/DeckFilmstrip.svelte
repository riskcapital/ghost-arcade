<script lang="ts">
  /** Stage Presenter: slide thumbnails, as in Keynote or Google Slides. Drag to reorder. */
  import type { PresentationDeck } from '../../presenter/deckTypes';
  import { slideThumbPage } from '../../presenter/deckThumbs';
  import { slideBuildCount } from '../../presenter/deckSteps';

  interface Props {
    deck: PresentationDeck;
    current: number;
    version: number;
    onselect: (index: number) => void;
    onmove: (from: number, to: number) => void;
    onduplicate: (index: number) => void;
    ondelete: (index: number) => void;
    onadd: () => void;
  }
  let { deck, current, version, onselect, onmove, onduplicate, ondelete, onadd }: Props = $props();

  // Rebuilt only when the deck changes (version), not on every render.
  const thumbs = $derived.by(() => {
    void version;
    return deck.slides.map((s, i) => ({ id: s.id, page: slideThumbPage(deck, i), clicks: slideBuildCount(s) }));
  });

  let dragFrom = $state<number | null>(null);
  let dropAt = $state<number | null>(null);

  function onKey(event: KeyboardEvent) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') { event.preventDefault(); onselect(Math.min(deck.slides.length - 1, current + 1)); }
    if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') { event.preventDefault(); onselect(Math.max(0, current - 1)); }
    if ((event.key === 'Delete' || event.key === 'Backspace') && deck.slides.length > 1) { event.preventDefault(); ondelete(current); }
  }
</script>

<div class="strip" role="listbox" aria-label="Slides" tabindex="0" onkeydown={onKey}>
  {#each thumbs as t, i (t.id)}
    <div
      class="row"
      class:drop-before={dropAt === i && dragFrom !== null && dragFrom !== i && dragFrom !== i - 1}
      class:drop-after={i === thumbs.length - 1 && dropAt === thumbs.length && dragFrom !== null && dragFrom !== i}
      role="option"
      aria-selected={i === current}
      tabindex="-1"
      draggable="true"
      ondragstart={(e) => { dragFrom = i; e.dataTransfer?.setData('text/plain', String(i)); }}
      ondragover={(e) => {
        e.preventDefault();
        // The drop point is a gap between slides: above this one, or below it.
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        dropAt = e.clientY > r.top + r.height / 2 ? i + 1 : i;
      }}
      ondragend={() => { dragFrom = null; dropAt = null; }}
      ondrop={(e) => {
        e.preventDefault();
        if (dragFrom !== null && dropAt !== null) {
          const to = dropAt > dragFrom ? dropAt - 1 : dropAt;
          if (to !== dragFrom) onmove(dragFrom, to);
        }
        dragFrom = null;
        dropAt = null;
      }}
    >
      <span class="n">{i + 1}</span>
      <button class="thumb" class:active={i === current} style="aspect-ratio:{deck.aspect.width} / {deck.aspect.height}" onclick={() => onselect(i)} aria-label="Slide {i + 1}">
        <iframe title="" sandbox="allow-scripts" srcdoc={t.page} tabindex="-1"></iframe>
        {#if t.clicks > 0}<span class="clicks" title="Clicks on this slide">{t.clicks}</span>{/if}
      </button>
      <div class="tools">
        <button title="Duplicate" aria-label="Duplicate slide {i + 1}" onclick={() => onduplicate(i)}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="8" y="8" width="12" height="12" rx="1" /><path d="M4 16V4h12" /></svg>
        </button>
        {#if deck.slides.length > 1}
          <button title="Delete" aria-label="Delete slide {i + 1}" onclick={() => ondelete(i)}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></svg>
          </button>
        {/if}
      </div>
    </div>
  {/each}
  <button class="add" onclick={onadd}>
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 5v14M5 12h14" /></svg>
    Add slide
  </button>
</div>

<style>
  .strip { height: 100%; overflow-y: auto; padding: 12px 10px 16px 6px; outline: none; }
  .row { position: relative; display: grid; grid-template-columns: 20px 1fr; gap: 4px; align-items: start; margin: 0 0 12px; }
  .row.drop-after::after { content: ''; position: absolute; left: 22px; right: 0; bottom: -7px; height: 2px; background: var(--ga-icon, #5278ff); border-radius: 2px; }
  .row.drop-before::before { content: ''; position: absolute; left: 22px; right: 0; top: -7px; height: 2px; background: var(--ga-icon, #5278ff); border-radius: 2px; }
  .n { padding-top: 2px; text-align: right; color: var(--ga-ink-2, #89857e); font-size: 11px; font-variant-numeric: tabular-nums; }
  .thumb { position: relative; display: block; width: 100%; padding: 0; overflow: hidden; background: #000; border: 2px solid transparent; border-radius: 4px; outline: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); cursor: pointer; }
  .thumb.active { border-color: var(--ga-icon, #5278ff); outline-color: transparent; }
  .thumb iframe { width: 100%; height: 100%; border: 0; display: block; pointer-events: none; }
  .clicks { position: absolute; right: 4px; bottom: 4px; min-width: 14px; padding: 0 3px; font-size: 10px; line-height: 14px; color: #fff; background: rgba(0, 0, 0, 0.6); border-radius: 3px; }
  .tools { position: absolute; right: 4px; top: 4px; display: none; gap: 2px; }
  .row:hover .tools { display: flex; }
  .tools button { width: 22px; height: 22px; display: grid; place-items: center; padding: 0; color: #fff; background: rgba(0, 0, 0, 0.65); border: none; border-radius: 3px; cursor: pointer; }
  .tools button:hover { background: rgba(0, 0, 0, 0.85); }
  .add { display: flex; align-items: center; justify-content: center; gap: 6px; width: calc(100% - 24px); margin-left: 24px; padding: 10px 0; font: inherit; color: var(--ga-ink-1, #ada9a2); background: transparent; border: 1px dashed var(--ga-line-3, rgba(245, 236, 222, 0.22)); border-radius: 4px; cursor: pointer; }
  .add:hover { color: var(--ga-ink-0, #f2ede4); border-color: var(--ga-icon, #5278ff); }
</style>
