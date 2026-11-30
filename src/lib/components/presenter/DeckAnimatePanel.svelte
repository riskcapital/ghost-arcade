<script lang="ts">
  /**
   * Stage Presenter: the order things appear on a slide, as in Keynote's
   * build order. Each group is a click; move an item to an earlier or later
   * click, pick how it arrives, and play the slide to see it.
   */
  import type { DeckElement, DeckSlide } from '../../presenter/deckTypes';
  import { elementLastBuild } from '../../presenter/deckSteps';

  interface Props {
    slide: DeckSlide;
    selectedId: string | null;
    onselect: (id: string) => void;
    onplay: () => void;
    onchange: () => void;
  }
  let { slide = $bindable(), selectedId, onselect, onplay, onchange }: Props = $props();

  const ENTRANCE_NAMES: [string, string][] = [
    ['fade', 'Fade'], ['rise', 'Rise'], ['drop', 'Drop'], ['slide-left', 'Slide in from right'], ['slide-right', 'Slide in from left'],
    ['zoom', 'Zoom'], ['blur', 'Blur in'], ['wipe', 'Wipe'], ['mask', 'Mask up'], ['words', 'Word by word'], ['letters', 'Letter cascade'],
    ['typewriter', 'Typewriter'], ['draw', 'Draw in (icons)'], ['none', 'Appear'],
  ];

  function name(el: DeckElement): string {
    if (el.kind === 'text') {
      const first = el.text.split('\n')[0].trim();
      return first ? (first.length > 34 ? `${first.slice(0, 33)}…` : first) : el.role;
    }
    if (el.kind === 'kpi') return `${el.prefix}${el.value}${el.suffix}`;
    if (el.kind === 'image') return 'Picture';
    if (el.kind === 'live') return el.label ? `Live · ${el.label}` : 'Live';
    if (el.kind === 'poll') return `Poll · ${el.question || 'question'}`;
    if (el.kind === 'icon') return `Icon · ${el.name.replace(/-/g, ' ')}`;
    if (el.kind === 'table') return `Table · ${el.rows[0]?.slice(0, 3).join(', ') ?? ''}`;
    if (el.kind === 'video') return `Video · ${el.name || 'file'}`;
    if (el.kind === 'shape') return el.text ? `Shape · ${el.text.slice(0, 30)}` : 'Shape';
    return `Chart · ${el.labels.slice(0, 3).join(', ')}`;
  }

  const groups = $derived.by(() => {
    const max = Math.max(0, ...slide.elements.map((e) => e.build));
    const out: { build: number; items: DeckElement[] }[] = [];
    for (let b = 0; b <= max; b++) {
      const items = slide.elements.filter((e) => e.build === b);
      if (items.length || b === 0) out.push({ build: b, items });
    }
    return out;
  });

  function move(el: DeckElement, by: -1 | 1) {
    el.build = Math.max(0, Math.min(40, el.build + by));
    // Close gaps so clicks stay 1, 2, 3… "When the slide opens" (0) stays 0,
    // even when nothing is left in it.
    const used = [...new Set(slide.elements.map((e) => e.build).filter((b) => b > 0))].sort((a, b) => a - b);
    const remap = new Map(used.map((b, i) => [b, i + 1]));
    for (const e of slide.elements) e.build = remap.get(e.build) ?? e.build;
    onchange();
  }
</script>

<div class="dk-section">
  <div class="dk-section-head">
    <h3>Build order</h3>
    <button class="dk-btn" onclick={onplay}>Play slide</button>
  </div>
  {#if !slide.elements.length}
    <p class="dk-muted">Nothing on this slide yet. Add text, a number, a picture or a chart, then choose how each one arrives.</p>
  {/if}
  {#each groups as g (g.build)}
    <div class="group">
      <div class="when">{g.build === 0 ? 'When the slide opens' : `Click ${g.build}`}</div>
      {#each g.items as el (el.id)}
        <div class="item" class:active={el.id === selectedId}>
          <button class="pick item-name" translate="no" onclick={() => onselect(el.id)}>{name(el)}</button>
          <select value={el.entrance} onchange={(e) => { el.entrance = (e.target as HTMLSelectElement).value as DeckElement['entrance']; onchange(); }} aria-label="How it arrives">
            {#each ENTRANCE_NAMES as [id, label]}<option value={id}>{label}</option>{/each}
          </select>
          <div class="moves">
            <button title="Earlier" aria-label="Earlier" disabled={el.build === 0} onclick={() => move(el, -1)}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 15l6-6 6 6" /></svg>
            </button>
            <button title="Later" aria-label="Later" onclick={() => move(el, 1)}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 9l6 6 6-6" /></svg>
            </button>
          </div>
          {#if elementLastBuild(el) > el.build}
            <div class="note">{el.kind === 'chart' ? 'One series per click' : 'One line per click'}, to click {elementLastBuild(el)}</div>
          {/if}
        </div>
      {/each}
      {#if !g.items.length}<p class="dk-muted empty">Nothing yet.</p>{/if}
    </div>
  {/each}
  <p class="dk-muted">The presenter's clicker or arrow keys move through these. Select an item to change its timing.</p>
</div>

<style>
  .group { margin: 0 0 10px; }
  .when { margin: 0 0 4px; font-size: 11px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--ga-ink-2, #89857e); }
  .item { display: grid; grid-template-columns: 1fr auto; gap: 4px 6px; padding: 6px; margin: 0 0 4px; background: var(--ga-well, #0b0a09); border: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07)); border-radius: var(--ga-r-hard, 5px); }
  .item.active { border-color: var(--ga-icon, #5278ff); }
  .pick { grid-column: 1 / 3; text-align: left; padding: 0; font: inherit; color: var(--ga-ink-0, #f2ede4); background: none; border: none; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .item select { min-width: 0; }
  .moves { display: flex; gap: 2px; }
  .moves button { width: 24px; height: 24px; display: grid; place-items: center; padding: 0; color: var(--ga-ink-1, #ada9a2); background: var(--ga-raise, #1b1915); border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); border-radius: var(--ga-r-hard, 5px); cursor: pointer; }
  .moves button:disabled { opacity: 0.35; cursor: default; }
  .note { grid-column: 1 / 3; font-size: 11px; color: var(--ga-ink-2, #89857e); }
  .empty { margin: 0; }
</style>
