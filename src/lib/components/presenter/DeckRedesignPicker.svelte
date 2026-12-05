<script lang="ts">
  /** Stage Presenter: "Make it better": the slide's content in other designs; click one to use it. */
  import { redesignSlide } from '../../presenter/deckRedesign';
  import { slideThumbPage } from '../../presenter/deckThumbs';
  import type { DeckSlide, PresentationDeck } from '../../presenter/deckTypes';

  interface Props {
    deck: PresentationDeck;
    slideIndex: number;
    onpick: (slide: DeckSlide) => void;
    onclose: () => void;
  }
  let { deck, slideIndex, onpick, onclose }: Props = $props();

  const options = $derived.by(() => {
    const slide = deck.slides[slideIndex];
    if (!slide) return [];
    return redesignSlide(slide, deck).map((o) => ({ ...o, page: slideThumbPage({ ...deck, slides: [o.slide] }, 0) }));
  });
</script>

<div class="rp-back" role="presentation" onpointerdown={onclose}></div>
<div class="rp" role="dialog" aria-label="Make it better">
  <div class="rp-head">
    <h3>Make it better</h3>
    <span class="dk-muted">The same content, designed other ways. Undo brings yours back.</span>
  </div>
  {#if options.length}
    <div class="rp-grid">
      {#each options as o, i (i)}
        <button class="rp-card" onclick={() => onpick(o.slide)}>
          <span class="rp-frame" style="aspect-ratio:{deck.aspect.width} / {deck.aspect.height}">
            <iframe title="" sandbox="allow-scripts" srcdoc={o.page} tabindex="-1"></iframe>
          </span>
          <span class="rp-name">{o.name}</span>
        </button>
      {/each}
    </div>
  {:else}
    <p class="dk-muted">Nothing on this slide to redesign yet. Add a title, some points, a number or a picture.</p>
  {/if}
</div>

<style>
  .rp-back { position: absolute; inset: 0; z-index: 7; }
  .rp { position: absolute; z-index: 8; top: 64px; left: 50%; transform: translateX(-50%); width: min(920px, calc(100% - 40px)); padding: 14px 16px 16px; background: var(--ga-faceplate-bg, var(--ga-panel, #100f0d)); border: 1px solid var(--ga-line-3, rgba(245, 236, 222, 0.22)); border-radius: 8px; box-shadow: 0 20px 60px rgba(0, 0, 0, 0.55); }
  .rp-head { display: flex; align-items: baseline; gap: 12px; margin-bottom: 12px; }
  h3 { margin: 0; font-size: var(--ga-text-heading); color: var(--ga-ink-0, #f2ede4); }
  .rp-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; }
  .rp-card { display: flex; flex-direction: column; gap: 6px; padding: 0; text-align: left; font: inherit; color: inherit; background: transparent; border: none; cursor: pointer; }
  .rp-frame { position: relative; display: block; width: 100%; overflow: hidden; background: #000; border: 2px solid transparent; border-radius: 5px; outline: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); }
  .rp-card:hover .rp-frame { border-color: var(--ga-icon, #5278ff); outline-color: transparent; }
  .rp-frame iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; pointer-events: none; }
  .rp-name { color: var(--ga-ink-1, #ada9a2); }
</style>
