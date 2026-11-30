<script lang="ts">
  /**
   * Stage Presenter: choose an icon. Type to search every set by name or
   * meaning; narrow it to one set; pick how it is drawn. Every icon shows in
   * the deck's own colors, as it will look on the slide.
   */
  import { onMount } from 'svelte';
  import { iconEntries, iconForLook, loadIconIndex, searchIcons, withDrawings, type DeckIconEntry, type DeckIconIndex } from '../../presenter/deckIcons';
  import { iconArt, iconPartAttrs, ICON_LOOKS, type DeckIconLook, type IconColors } from '../../presenter/deckIconArt';
  import type { DeckTheme } from '../../presenter/deckTypes';

  interface Props {
    /** The icon, how it is drawn, and its set's usual line thickness. */
    onpick: (icon: DeckIconEntry, look: DeckIconLook, stroke: number) => void;
    onclose: () => void;
    theme: DeckTheme;
    /** The look to start with (an icon being changed keeps its own). */
    look?: DeckIconLook;
  }
  let { onpick, onclose, theme, look: startLook = 'line' }: Props = $props();

  const LOOK_NAMES: Record<DeckIconLook, string> = { line: 'Line', filled: 'Filled', duotone: 'Duotone', '3d': '3D' };
  const PAGE = 160;

  let index = $state<DeckIconIndex | null>(null);
  let query = $state('');
  let setFilter = $state('');
  // svelte-ignore state_referenced_locally
  let look = $state<DeckIconLook>(startLook);
  let limit = $state(PAGE);
  let failed = $state('');
  let input = $state<HTMLInputElement | null>(null);
  let shown = $state<DeckIconEntry[]>([]);
  let more = $state(false);
  let hovered = $state<DeckIconEntry | null>(null);

  const entries = $derived(index ? iconEntries(index) : []);
  const total = $derived(entries.length);
  const families = $derived(index ? new Set(index.sets.map((s) => s.family)).size : 0);
  const setInfo = $derived(new Map((index?.sets ?? []).map((s) => [s.id, s])));
  const colors = $derived<IconColors>({
    accent: theme.accent, accent2: theme.accent2, ink: theme.ink, muted: theme.inkMuted,
    surface: /^#[0-9a-f]{6}$/i.test(theme.background) ? theme.background : '#000000',
  });

  // Search, then load the drawings of what is shown (each set once).
  let serial = 0;
  $effect(() => {
    const found = searchIcons(entries, query, { sets: setFilter ? [setFilter] : [], limit: limit + 1 });
    const mine = ++serial;
    more = found.length > limit;
    if (!index) return;
    // Each icon as its set draws it in this look (a set's own filled drawings for Filled), once.
    const seen = new Set<string>();
    const page = found.slice(0, limit).map((e) => iconForLook(index!, e, look)).filter((e) => !seen.has(`${e.set}:${e.name}`) && !!seen.add(`${e.set}:${e.name}`));
    withDrawings(page).then((list) => { if (mine === serial) shown = list; })
      .catch((e) => { if (mine === serial) failed = e instanceof Error ? e.message : String(e); });
  });

  onMount(() => {
    input?.focus();
    loadIconIndex().then((i) => (index = i)).catch((e) => (failed = e instanceof Error ? e.message : String(e)));
  });
  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') { e.stopPropagation(); onclose(); }
    if (e.key === 'Enter' && shown[0]) { e.preventDefault(); pick(shown[0]); }
  }
  function pick(icon: DeckIconEntry) {
    onpick(icon, look, setInfo.get(icon.set)?.stroke ?? 2);
  }
  function artOf(icon: DeckIconEntry) {
    return iconArt(icon.nodes ?? [], look, { color: 'accent', color2: 'accent2' });
  }
  const label = (icon: DeckIconEntry) => `${icon.name.replace(/-/g, ' ')} · ${setInfo.get(icon.set)?.label ?? icon.set}`;
</script>

<div class="ip-back" role="presentation" onpointerdown={onclose}></div>
<div class="ip dk" role="dialog" aria-label="Choose an icon" tabindex="-1" onkeydown={onKey}>
  <input bind:this={input} bind:value={query} oninput={() => (limit = PAGE)} type="search" placeholder="Search icons: growth, team, money, secure…" aria-label="Search icons" />
  <div class="ip-tools">
    <select bind:value={setFilter} onchange={() => (limit = PAGE)} aria-label="Icon set">
      <option value="">All sets</option>
      {#each index?.sets ?? [] as s (s.id)}<option value={s.id} translate="no">{s.label} ({s.names.length})</option>{/each}
    </select>
    <div class="ip-looks" role="radiogroup" aria-label="How icons are drawn">
      {#each ICON_LOOKS as l (l)}
        <button role="radio" aria-checked={look === l} class:on={look === l} onclick={() => (look = l)}>{LOOK_NAMES[l]}</button>
      {/each}
    </div>
  </div>
  {#if failed}
    <p class="dk-error">The icons did not load: {failed}</p>
  {:else if !index}
    <p class="dk-muted">Loading the icons…</p>
  {:else if !shown.length && query.trim()}
    <p class="dk-muted">No icon for “{query}”. Try another word.</p>
  {:else}
    <div class="ip-grid" role="listbox" aria-label="Icons" style:background={colors.surface}>
      {#each shown as icon (icon.set + ':' + icon.name)}
        {@const art = artOf(icon)}
        <button role="option" aria-selected="false" title={label(icon)} aria-label={label(icon)}
          onclick={() => pick(icon)} onpointerenter={() => (hovered = icon)} onfocus={() => (hovered = icon)}>
          <svg viewBox={art.box} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            {#each art.parts as part, i (i)}
              <svelte:element this={part.tag} xmlns="http://www.w3.org/2000/svg" {...iconPartAttrs(part, colors, setInfo.get(icon.set)?.stroke ?? 2)} />
            {/each}
          </svg>
        </button>
      {/each}
    </div>
    {#if more}<button class="dk-btn ip-more" onclick={() => (limit += PAGE)}>Show more</button>{/if}
  {/if}
  <p class="ip-credit">
    {#if hovered && setInfo.get(hovered.set)}
      {@const s = setInfo.get(hovered.set)}
      <span translate="no">{hovered.name.replace(/-/g, ' ')} · {s?.label} ({s?.license})</span>
    {:else if index}
      {total.toLocaleString('en-US')} icons from {families} open-source sets, each under its own license.
    {/if}
  </p>
</div>

<style>
  .ip-back { position: fixed; inset: 0; z-index: 30; }
  .ip {
    position: absolute;
    z-index: 31;
    left: 0;
    top: calc(100% + 4px);
    width: 452px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px;
    background: var(--ga-faceplate-bg, var(--ga-panel, #100f0d));
    border: 1px solid var(--ga-line-3, rgba(245, 236, 222, 0.22));
    border-radius: var(--ga-r-soft, 7px);
    box-shadow: 0 14px 36px rgba(0, 0, 0, 0.5);
  }
  .ip input { width: 100%; box-sizing: border-box; }
  .ip-tools { display: flex; gap: 8px; align-items: center; }
  .ip-tools select { flex: 1; min-width: 0; }
  .ip-looks { display: flex; border: 1px solid var(--ga-line-3, rgba(245, 236, 222, 0.22)); border-radius: 5px; overflow: hidden; }
  .ip-looks button {
    padding: 4px 9px;
    font: inherit;
    font-size: 12px;
    color: var(--ga-ink-1, #ada9a2);
    background: transparent;
    border: 0;
    border-left: 1px solid var(--ga-line-3, rgba(245, 236, 222, 0.22));
    cursor: pointer;
  }
  .ip-looks button:first-child { border-left: 0; }
  .ip-looks button:hover { color: var(--ga-ink-0, #f2ede4); }
  .ip-looks button.on { color: var(--ga-ink-0, #f2ede4); background: var(--ga-raise, #1d212a); box-shadow: inset 0 -2px 0 var(--ga-icon, #5278ff); }
  .ip-grid {
    display: grid;
    grid-template-columns: repeat(8, 1fr);
    gap: 2px;
    max-height: 320px;
    overflow-y: auto;
    padding: 4px;
    border-radius: 5px;
  }
  .ip-grid button { aspect-ratio: 1; display: grid; place-items: center; padding: 0; background: transparent; border: 1px solid transparent; border-radius: 5px; cursor: pointer; }
  .ip-grid button:hover, .ip-grid button:focus-visible { border-color: var(--ga-icon, #5278ff); }
  .ip-grid svg { width: 30px; height: 30px; overflow: visible; }
  .ip-more { align-self: center; }
  .ip-credit { margin: 0; min-height: 1.3em; font-size: 11px; color: var(--ga-ink-2, #89857e); }
</style>
