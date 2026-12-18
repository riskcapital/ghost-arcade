<!--
  The block picker (Tab, double-click, or a wire dropped in empty space):
  blocks grouped by kind, with a search field and the keyboard (↑ ↓ Enter
  Esc). When a wire is being connected it lists only blocks that fit it.
-->
<script lang="ts">
  import { tick } from 'svelte';
  import { keepInside } from './keepInside';
  import { CATEGORY_COLORS, familyCategory, type Category } from './graph';
  import type { NodeDef } from './nodes';

  interface Props {
    x: number;
    y: number;
    title: string;
    /** Blocks that fit, best first. */
    defs: NodeDef[];
    onchoose: (def: NodeDef) => void;
    oncancel: () => void;
    /** An extra action under the list (Disconnect). */
    action?: { label: string; hint: string; run: () => void } | null;
  }
  let { x, y, title, defs, onchoose, oncancel, action = null }: Props = $props();

  let query = $state('');
  let at = $state(0);
  let list = $state<HTMLDivElement | null>(null);

  const ORDER: Array<Category | 'other'> = ['sound', 'forms', 'look', 'atmosphere', 'custom', 'other'];
  const GROUP: Record<Category | 'other', string> = {
    sound: 'Sound & Motion', forms: 'Forms & Worlds', look: 'Look & Light', atmosphere: 'Atmosphere & Feedback', custom: 'Custom code', other: 'Output',
  };
  const ICON: Record<Category | 'other', string> = { sound: '♫', forms: '◆', look: '☀', atmosphere: '◌', custom: '⌘', other: '◎' };
  const catOf = (d: NodeDef): Category | 'other' => familyCategory(d.family) ?? 'other';

  const shown = $derived.by(() => {
    const q = query.trim().toLowerCase();
    const hits = defs.filter((d) => !q || `${d.label} ${d.description}`.toLowerCase().includes(q));
    const limited = q ? hits.slice(0, 40) : hits;
    return ORDER.flatMap((c) => limited.filter((d) => catOf(d) === c));
  });
  const groups = $derived(ORDER.map((c) => ({ c, items: shown.filter((d) => catOf(d) === c) })).filter((g) => g.items.length));
  $effect(() => {
    void query;
    at = 0;
  });

  async function move(by: number) {
    if (!shown.length) return;
    at = (at + by + shown.length) % shown.length;
    await tick();
    list?.querySelector('.v.on')?.scrollIntoView({ block: 'nearest' });
  }
  function key(e: KeyboardEvent) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      void move(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      void move(-1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      if (shown[at]) onchoose(shown[at]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      oncancel();
    }
  }
  const short = (s: string) => (s.length > 92 ? s.slice(0, 90).replace(/\s+\S*$/, '') + '…' : s);
</script>

<div class="picker" use:keepInside={[x, y]} style="left: {x}px; top: {y}px" onpointerdown={(e) => e.stopPropagation()} role="dialog" aria-label={title} tabindex="-1">
  <div class="h">{title}</div>
  <!-- svelte-ignore a11y_autofocus -->
  <input class="search" placeholder="Search blocks" bind:value={query} autofocus onkeydown={key} aria-label="Search blocks" />
  <div class="list" bind:this={list} role="listbox" aria-label="Blocks">
    {#each groups as g (g.c)}
      <div class="grp"><span class="sw" style:background={g.c === 'other' ? 'var(--ga-ink-1)' : CATEGORY_COLORS[g.c]}></span>{GROUP[g.c]}</div>
      {#each g.items as def (def.type)}
        {@const i = shown.indexOf(def)}
        <button class="v" class:on={i === at} role="option" aria-selected={i === at} onmouseenter={() => (at = i)} onclick={() => onchoose(def)}>
          <span class="ic" style:--c={g.c === 'other' ? 'var(--ga-ink-1)' : CATEGORY_COLORS[g.c]}>{ICON[g.c]}</span>
          <span class="t"><b>{def.label}</b><small>{short(def.description)}</small></span>
        </button>
      {/each}
    {:else}
      <p class="none">No block fits{query ? ` "${query}"` : ''}.</p>
    {/each}
  </div>
  {#if action}
    <button class="v danger" onclick={action.run}><span class="t"><b>{action.label}</b><small>{action.hint}</small></span></button>
  {/if}
  <div class="foot"><span>↑ ↓ to move · Enter to add</span><span>Esc</span></div>
</div>

<style>
  .picker {
    position: absolute;
    z-index: 20;
    width: 300px;
    display: grid;
    gap: 4px;
    padding: 8px;
    background: var(--ga-panel);
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard);
    box-shadow: 0 18px 44px rgba(0, 0, 0, 0.6);
  }
  .h {
    color: var(--ga-ink-2);
    font-size: var(--ga-text-meta);
    padding: 0 2px 2px;
  }
  .search {
    font: inherit;
    font-size: var(--ga-text-control);
    color: var(--ga-ink-0);
    background: var(--ga-slot);
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard);
    min-height: 26px;
    padding: 0 8px;
  }
  .search:focus {
    outline: none;
    border-color: var(--ga-focus);
  }
  .list {
    max-height: min(360px, 52vh);
    overflow: auto;
  }
  .grp {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 8px 4px 3px;
    color: var(--ga-ink-2);
    font-size: var(--ga-text-eyebrow, 10px);
    letter-spacing: var(--ga-eyebrow-tracking, 0.06em);
    text-transform: uppercase;
  }
  .sw {
    width: 7px;
    height: 7px;
    border-radius: 2px;
  }
  .v {
    display: flex;
    gap: 9px;
    align-items: center;
    width: 100%;
    text-align: left;
    font: inherit;
    color: var(--ga-ink-1);
    background: none;
    border: 1px solid transparent;
    border-radius: var(--ga-r-hard);
    padding: 5px 6px;
    cursor: pointer;
  }
  .v.on {
    background: var(--ga-selection-bg);
    color: var(--ga-selection-ink);
  }
  .ic {
    flex: none;
    width: 26px;
    height: 26px;
    display: grid;
    place-items: center;
    border-radius: 4px;
    color: var(--c);
    background: color-mix(in srgb, var(--c) 16%, transparent);
  }
  .t {
    display: grid;
    min-width: 0;
  }
  .t b {
    font-size: var(--ga-text-control);
    font-weight: 600;
    color: var(--ga-ink-0);
  }
  .t small {
    font-size: var(--ga-text-meta);
    color: var(--ga-ink-2);
  }
  .v.on small {
    color: color-mix(in srgb, var(--ga-selection-ink) 75%, transparent);
  }
  .danger b {
    color: #ffb4a8;
  }
  .none {
    color: var(--ga-ink-2);
    font-size: var(--ga-text-meta);
    margin: 10px 4px;
  }
  .foot {
    display: flex;
    justify-content: space-between;
    color: var(--ga-ink-2);
    font-size: var(--ga-text-micro, 10px);
    padding: 4px 4px 0;
  }
</style>
