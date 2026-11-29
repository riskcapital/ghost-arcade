<script lang="ts">
  /** Stage Presenter: choose a new slide's layout, each shown in the deck's own theme. */
  import { DECK_LAYOUTS, createSlideFor } from '../../presenter/deckLayouts';
  import { slideThumbPage } from '../../presenter/deckThumbs';
  import type { DeckLayoutId, PresentationDeck } from '../../presenter/deckTypes';

  interface Props {
    deck: PresentationDeck;
    onpick: (layout: DeckLayoutId) => void;
    onclose: () => void;
  }
  let { deck, onpick, onclose }: Props = $props();

  const sample = $derived<PresentationDeck>({ ...deck, slides: DECK_LAYOUTS.map((l) => createSlideFor(deck, l.id)), dataSources: undefined });
  const pages = $derived(DECK_LAYOUTS.map((l, i) => ({ l, page: slideThumbPage(sample, i) })));
</script>

<div class="lp-back" role="presentation" onpointerdown={onclose}></div>
<div class="lp" role="dialog" aria-label="New slide">
  <div class="lp-head">
    <h3>New slide</h3>
    <span class="dk-muted">Pick a layout. You can change everything on it.</span>
  </div>
  <div class="lp-grid">
    {#each pages as { l, page } (l.id)}
      <button class="lp-card" onclick={() => onpick(l.id)}>
        <span class="lp-frame" style="aspect-ratio:{deck.aspect.width} / {deck.aspect.height}">
          <iframe title="" sandbox="allow-scripts" srcdoc={page} tabindex="-1"></iframe>
        </span>
        <span class="lp-name">{l.name}</span>
      </button>
    {/each}
  </div>
</div>

<style>
  .lp-back { position: absolute; inset: 0; z-index: 9; }
  .lp {
    position: absolute;
    z-index: 10;
    left: 12px;
    top: 56px;
    width: min(760px, calc(100% - 24px));
    max-height: calc(100% - 80px);
    overflow-y: auto;
    padding: 14px;
    background: var(--ga-faceplate-bg, var(--ga-panel, #100f0d));
    border: 1px solid var(--ga-line-3, rgba(245, 236, 222, 0.22));
    border-radius: 8px;
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.6);
  }
  .lp-head { display: flex; align-items: baseline; gap: 10px; margin: 0 0 10px; }
  .lp-head h3 { margin: 0; }
  .lp-head :global(.dk-muted) { margin: 0; }
  .lp-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; }
  .lp-card { display: flex; flex-direction: column; gap: 5px; padding: 0; font: inherit; color: var(--ga-ink-1, #ada9a2); background: none; border: none; cursor: pointer; text-align: left; }
  .lp-frame { display: block; overflow: hidden; background: #000; border: 2px solid transparent; border-radius: 4px; outline: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); }
  .lp-card:hover .lp-frame, .lp-card:focus-visible .lp-frame { border-color: var(--ga-icon, #5278ff); outline-color: transparent; }
  .lp-frame iframe { width: 100%; height: 100%; border: 0; display: block; pointer-events: none; }
  .lp-name { font-size: 12px; }
  .lp-card:hover .lp-name { color: var(--ga-ink-0, #f2ede4); }
</style>
