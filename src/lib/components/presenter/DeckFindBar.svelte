<script lang="ts">
  /** Stage Presenter: find and replace across the whole deck (Ctrl+F). */
  import { onMount } from 'svelte';
  import { findInDeck, replaceInDeck, type DeckFindHit } from '../../presenter/deckFind';
  import type { PresentationDeck } from '../../presenter/deckTypes';

  interface Props {
    deck: PresentationDeck;
    /** Show where a hit is: its slide, its element selected. */
    onjump: (hit: DeckFindHit) => void;
    /** Words were replaced (the deck was changed in place). */
    onreplaced: (count: number) => void;
    onclose: () => void;
  }
  let { deck, onjump, onreplaced, onclose }: Props = $props();

  let query = $state('');
  let replacement = $state('');
  let matchCase = $state(false);
  let wholeWord = $state(false);
  let at = $state(0);
  let note = $state('');
  let input = $state<HTMLInputElement | null>(null);
  const options = $derived({ matchCase, wholeWord });
  const hits = $derived(query ? findInDeck(deck, query, options) : []);
  const total = $derived(hits.reduce((n, h) => n + h.count, 0));

  onMount(() => { input?.focus(); input?.select(); });
  $effect(() => { void query; void matchCase; void wholeWord; at = 0; note = ''; });

  function go(step: number) {
    if (!hits.length) return;
    at = (at + step + hits.length) % hits.length;
    onjump(hits[at]);
  }
  function replaceHere() {
    const hit = hits[at];
    if (!hit) return;
    const n = replaceInDeck(deck, query, replacement, options, hit);
    if (n) { onreplaced(n); note = n === 1 ? '1 replaced' : `${n} replaced`; }
    // The next one is now first in its place.
    if (hits.length) { at = Math.min(at, hits.length - 1); if (hits[at]) onjump(hits[at]); }
  }
  function replaceAll() {
    const n = replaceInDeck(deck, query, replacement, options);
    if (n) onreplaced(n);
    note = n === 1 ? '1 replaced' : `${n} replaced`;
  }
  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') { e.stopPropagation(); onclose(); }
    else if (e.key === 'Enter') { e.preventDefault(); go(e.shiftKey ? -1 : 1); }
  }
</script>

<!-- Enter and Esc work from either box. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="fb dk" role="search" aria-label="Find and replace" onkeydown={onKey}>
  <div class="fb-row">
    <input bind:this={input} bind:value={query} placeholder="Find in the deck" aria-label="Find" />
    <span class="fb-count" aria-live="polite">{#if query}{#if total}<span>{Math.min(at + 1, hits.length)} of {hits.length}</span> · <span>{total === 1 ? '1 match' : `${total} matches`}</span>{:else}Not found{/if}{/if}</span>
    <button class="dk-btn" onclick={() => go(-1)} disabled={!hits.length} aria-label="Previous" title="Shift+Enter">↑</button>
    <button class="dk-btn" onclick={() => go(1)} disabled={!hits.length} aria-label="Next" title="Enter">↓</button>
    <button class="dk-btn" onclick={onclose} aria-label="Close find" title="Esc">×</button>
  </div>
  <div class="fb-row">
    <input bind:value={replacement} placeholder="Replace with" aria-label="Replace with" />
    <button class="dk-btn" onclick={replaceHere} disabled={!hits.length}>Replace</button>
    <button class="dk-btn" onclick={replaceAll} disabled={!hits.length}>Replace all</button>
  </div>
  <div class="fb-row fb-opts">
    <label class="dk-check"><input type="checkbox" bind:checked={matchCase} /> Match case</label>
    <label class="dk-check"><input type="checkbox" bind:checked={wholeWord} /> Whole words</label>
    {#if note}<span class="fb-note">{note}</span>{/if}
  </div>
  {#if hits.length}
    <ol class="fb-hits">
      {#each hits as hit, i (i)}
        <li><button class:on={i === at} onclick={() => { at = i; onjump(hit); }}>
          <span class="fb-where"><span>Slide {hit.slide + 1}</span> · <span>{hit.where}</span></span>
          <span class="fb-ctx" translate="no">{hit.context}</span>
        </button></li>
      {/each}
    </ol>
  {/if}
</div>

<style>
  .fb { position: absolute; top: 8px; right: 8px; z-index: 25; width: 360px; display: flex; flex-direction: column; gap: 6px; padding: 10px; background: var(--ga-faceplate-bg, var(--ga-panel, #100f0d)); border: 1px solid var(--ga-line-3, rgba(245, 236, 222, 0.22)); border-radius: var(--ga-r-soft, 7px); box-shadow: 0 14px 36px rgba(0, 0, 0, 0.5); }
  .fb-row { display: flex; align-items: center; gap: 4px; }
  .fb-row input:not([type='checkbox']) { flex: 1; min-width: 0; }
  .fb-count { min-width: 0; color: var(--ga-ink-2, #89857e); font-size: 11.5px; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .fb-opts { gap: 12px; }
  .fb-note { margin-left: auto; color: var(--ga-ink-1, #ada9a2); font-size: 11.5px; }
  .fb-hits { margin: 0; padding: 0; list-style: none; max-height: 220px; overflow-y: auto; border-top: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); }
  .fb-hits button { width: 100%; display: flex; flex-direction: column; gap: 1px; padding: 5px 6px; text-align: left; font: inherit; color: var(--ga-ink-1, #ada9a2); background: transparent; border: none; border-radius: 4px; cursor: pointer; }
  .fb-hits button:hover, .fb-hits button.on { color: var(--ga-ink-0, #f2ede4); background: var(--ga-raise, #1d212a); }
  .fb-where { font-size: 11px; color: var(--ga-ink-2, #89857e); }
  .fb-ctx { font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
