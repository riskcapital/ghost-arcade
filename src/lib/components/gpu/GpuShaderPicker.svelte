<!-- The Specter picker: a card with the current Specter's picture and
     name; clicking it opens the Specters browser, every Specter as a picture
     tile, with search, stars and (when there is more than one) category
     tabs, so the library can keep growing without the panel growing with
     it. Arrows move, Enter chooses, Esc closes. Pictures are rendered ahead (scripts/build-gpu-shader-thumbs.mjs). -->
<script lang="ts">
  import { tick } from 'svelte';
  import { apparitionSystems } from '../../apparition/registry';
  import { apparitionThumbMap } from '../../specters/specters';
  import { gpuShaderFavourites, toggleGpuShaderFavourite } from '../../stores/gpuShaderFavourites';
  import { filterShaders, shaderBlurb, shaderCategories, shaderMeta, shaderThumbUrl, type BrowsableShader } from './gpuShaderBrowser';

  interface Props {
    shaders: readonly BrowsableShader[];
    currentId: string | null | undefined;
    onPick: (id: string) => void;
    /** Compile a shader ahead, while the pointer is on its tile. */
    onPrewarm?: (id: string) => void;
    /** Modal title (defaults to "Specters"). */
    title?: string;
    /** When set, renders a compact action button instead of the current-Specter preview card. */
    triggerLabel?: string;
    /** When set, tiles returning a non-null reason are shown disabled with that tooltip. */
    disabledReason?: (id: string) => string | null;
    /** Allow picking even if the tile matches currentId (used when adding to a Stage). */
    allowReselect?: boolean;
  }
  let {
    shaders,
    currentId,
    onPick,
    onPrewarm,
    title = 'Specters',
    triggerLabel,
    disabledReason,
    allowReselect = false,
  }: Props = $props();

  // The rendered pictures, listed once per session.
  let baked = $state<Set<string>>(new Set());
  let bakedLoaded = false;
  async function loadBaked() {
    if (bakedLoaded) return;
    bakedLoaded = true;
    const list = await fetch('./gpu-shader-thumbs/index.json').then((r) => (r.ok ? r.json() : [])).catch(() => []);
    baked = new Set(Array.isArray(list) ? list : []);
  }
  $effect(() => { void loadBaked(); });

  // Saved Apparition systems carry their own picture (or featured static fallback).
  const ownThumbs = $derived(apparitionThumbMap($apparitionSystems));
  const thumbOf = (id: string) => ownThumbs.get(id) ?? shaderThumbUrl(id, baked);
  const current = $derived(shaders.find((s) => s.id === currentId) ?? null);
  const categories = $derived(shaderCategories(shaders));

  let open = $state(false);
  let category = $state<string>('all');
  let query = $state('');
  let starredOnly = $state(false);
  let focus = $state(0);
  let grid = $state<HTMLDivElement | null>(null);
  let searchEl = $state<HTMLInputElement | null>(null);

  // One category (every Apparition 3D Specter) needs no tabs: show them all.
  const shown = $derived(filterShaders(shaders, { category: categories.length > 1 ? category : 'all', query, starredOnly, starred: $gpuShaderFavourites }));
  $effect(() => {
    if (focus >= shown.length) focus = Math.max(0, shown.length - 1);
  });

  async function show() {
    query = '';
    open = true;
    const i = shown.findIndex((s) => s.id === currentId);
    focus = Math.max(0, i);
    await tick();
    grid?.querySelectorAll<HTMLElement>('.tile')[focus]?.scrollIntoView({ block: 'nearest' });
    searchEl?.focus();
  }

  function close() {
    open = false;
  }

  function choose(s: BrowsableShader) {
    if (disabledReason?.(s.id)) return;
    close();
    if (allowReselect || s.id !== currentId) onPick(s.id);
  }

  function columns(): number {
    const tiles = grid?.querySelectorAll<HTMLElement>('.tile');
    if (!tiles || tiles.length < 2) return 1;
    const top = tiles[0].offsetTop;
    let n = 0;
    for (const t of tiles) {
      if (t.offsetTop !== top) break;
      n++;
    }
    return Math.max(1, n);
  }

  function key(e: KeyboardEvent) {
    if (!open) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    const s = shown[focus];
    if (e.key === 'Enter' && s) {
      e.preventDefault();
      e.stopPropagation();
      choose(s);
      return;
    }
    if (e.target === searchEl && !['ArrowDown', 'ArrowUp'].includes(e.key)) return;
    const move = ({ ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns(), ArrowUp: -columns() } as Record<string, number>)[e.key];
    if (move !== undefined) {
      e.preventDefault();
      e.stopPropagation();
      focus = Math.max(0, Math.min(shown.length - 1, focus + move));
      void tick().then(() => grid?.querySelectorAll<HTMLElement>('.tile')[focus]?.scrollIntoView({ block: 'nearest' }));
    }
  }

  /** Mounts the browser on the page body: a panel ancestor with a
   *  transform would otherwise pin the fixed backdrop to the panel. */
  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    return { destroy: () => node.remove() };
  }

  function setCategory(c: string) {
    category = c;
    focus = 0;
  }
</script>

<svelte:window onkeydowncapture={key} />

{#if triggerLabel}
  <button class="trigger-btn" onclick={show} title={title} aria-haspopup="dialog">
    {triggerLabel}
  </button>
{:else}
  <button class="card" onclick={show} title="Browse Specters" aria-haspopup="dialog">
    <span class="card-pic">
      {#if current && thumbOf(current.id)}<img src={thumbOf(current.id)} alt="" />{/if}
    </span>
    <span class="card-text">
      <span class="card-name">{current?.label ?? 'Pick a Specter'}</span>
      <span class="card-cat">{current ? shaderMeta(current) : ''}</span>
    </span>
    <span class="card-browse">Browse…</span>
  </button>
{/if}

{#if open}
  <div class="backdrop" use:portal role="presentation" onpointerdown={(e) => e.target === e.currentTarget && close()}>
    <div class="browser" role="dialog" aria-label={title}>
      <header>
        <h2>{title}</h2>
        <span class="count">{shown.length} Specters</span>
        {#if categories.length > 1}
          <div class="tabs" role="tablist" aria-label="Category">
            <button role="tab" aria-selected={category === 'all'} class:active={category === 'all'} onclick={() => setCategory('all')}>All</button>
            {#each categories as c (c)}
              <button role="tab" aria-selected={category === c} class:active={category === c} onclick={() => setCategory(c)}>{c}</button>
            {/each}
          </div>
        {/if}
        <span class="spacer"></span>
        <input class="search" type="search" placeholder="Search" bind:value={query} bind:this={searchEl} aria-label="Search Specters" oninput={() => (focus = 0)} />
        <button class="text-btn" class:on={starredOnly} aria-pressed={starredOnly} onclick={() => { starredOnly = !starredOnly; focus = 0; }} title="Only the Specters you starred">★ Starred</button>
        <button class="close" onclick={close} aria-label="Close"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
      </header>

      <div class="grid" bind:this={grid} role="listbox" aria-label={title}>
        {#each shown as s, i (s.id)}
          {@const thumb = thumbOf(s.id)}
          {@const blocked = disabledReason?.(s.id) ?? null}
          <div
            class="tile"
            class:focus={focus === i}
            class:current={s.id === currentId}
            class:disabled={!!blocked}
            role="option"
            aria-selected={s.id === currentId}
            aria-disabled={!!blocked}
            tabindex="-1"
            title={blocked ?? s.description}
            onclick={() => { if (blocked) return; focus = i; choose(s); }}
            onpointerenter={() => { focus = i; if (!blocked) onPrewarm?.(s.id); }}
            onkeydown={() => {}}
          >
            <div class="pic">
              {#if thumb}<img src={thumb} alt="" loading="lazy" />{:else}<span class="words">{shaderBlurb(s)}</span>{/if}
              {#if blocked}<span class="blocked-badge">On stage</span>{/if}
            </div>
            <div class="top">
              <span class="name">{s.label}</span>
              <button class="star" class:on={$gpuShaderFavourites.includes(s.id)} aria-pressed={$gpuShaderFavourites.includes(s.id)}
                aria-label="Star {s.label}" title="Star"
                onclick={(e) => { e.stopPropagation(); toggleGpuShaderFavourite(s.id); }}>★</button>
            </div>
            <span class="meta">{shaderMeta(s)}</span>
          </div>
        {:else}
          <p class="empty">No Specters match. Clear the search or the Starred filter.</p>
        {/each}
      </div>
      <p class="hint">Arrows move · Enter chooses · Esc closes</p>
    </div>
  </div>
{/if}

<style>
  .card {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 5px;
    background: var(--ga-card, var(--ga-surface-2));
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard, 4px);
    color: var(--ga-ink-1);
    cursor: pointer;
    text-align: left;
  }
  .card:hover { border-color: var(--ga-line-3); color: var(--ga-ink-0); }
  .card-pic { flex: 0 0 96px; aspect-ratio: 16 / 9; border-radius: 3px; overflow: hidden; background: #000; }
  .card-pic img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .card-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .card-name { font-size: var(--ga-text-control); font-weight: var(--ga-weight-title, 650); color: var(--ga-ink-0); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .card-cat { font-size: var(--ga-text-meta); color: var(--ga-ink-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .card-browse { flex: 0 0 auto; font-size: var(--ga-text-meta); color: var(--ga-ink-2); border: 1px solid var(--ga-line-2); border-radius: var(--ga-r-hard, 4px); padding: 3px 7px; }
  .card:hover .card-browse { color: var(--ga-ink-0); border-color: var(--ga-line-3); }

  /* Over the VJ workspace and the tray (it lives in <body>); under menus and confirms. */
  .backdrop { position: fixed; inset: 0; z-index: 10001; display: grid; place-items: center; background: rgba(0, 0, 0, 0.45); }
  .browser {
    width: min(1180px, 94vw);
    height: min(720px, 88vh);
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px 14px;
    background: var(--ga-surface-2, #17171a);
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-soft, 8px);
    box-shadow: 0 24px 60px rgba(0, 0, 0, 0.6);
    color: var(--ga-ink-0);
  }
  header { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  header .count { margin-left: 2px; margin-right: 6px; }
  h2 { margin: 0; font-size: var(--ga-text-title, 14px); font-weight: var(--ga-weight-title, 650); }
  .tabs { display: flex; border: 1px solid var(--ga-line-2); border-radius: var(--ga-r-hard, 4px); overflow: hidden; }
  .tabs button { padding: 0 10px; height: var(--ga-control-h-sm, 24px); border: 0; border-right: 1px solid var(--ga-line-2); background: transparent; color: var(--ga-ink-1); font: inherit; font-size: var(--ga-text-control); cursor: pointer; }
  .tabs button:last-child { border-right: 0; }
  .tabs button.active { background: var(--ga-selection-bg); color: var(--ga-selection-ink); }
  .search { width: 180px; height: var(--ga-control-h-sm, 24px); padding: 0 8px; border: 1px solid var(--ga-line-2); background: var(--ga-surface-3, #101012); color: var(--ga-ink-0); border-radius: var(--ga-r-hard, 4px); font: inherit; font-size: var(--ga-text-control); }
  .text-btn { height: var(--ga-control-h-sm, 24px); padding: 0 9px; border: 1px solid var(--ga-line-2); background: transparent; color: var(--ga-ink-1); border-radius: var(--ga-r-hard, 4px); font: inherit; font-size: var(--ga-text-control); cursor: pointer; }
  .text-btn.on { color: var(--ga-selection-line); border-color: var(--ga-selection-line); }
  .spacer { flex: 1; }
  .count { font-size: var(--ga-text-meta); color: var(--ga-ink-2); }
  .close { width: 26px; height: 26px; padding: 0; display: grid; place-items: center; border: 1px solid var(--ga-line-2); background: transparent; color: var(--ga-ink-2); border-radius: var(--ga-r-hard, 4px); cursor: pointer; }
  .close svg { width: 14px; height: 14px; }
  .grid { flex: 1; min-height: 0; overflow: auto; display: grid; grid-template-columns: repeat(auto-fill, minmax(176px, 1fr)); grid-auto-rows: min-content; gap: 8px; align-content: start; }
  .tile { display: flex; flex-direction: column; gap: 5px; padding: 6px; border: 1px solid var(--ga-line-1, var(--ga-line-2)); background: var(--ga-card, var(--ga-surface-3)); border-radius: var(--ga-r-hard, 4px); cursor: pointer; }
  .tile:hover { border-color: var(--ga-line-3); }
  .tile.focus { border-color: var(--ga-selection-line); }
  .trigger-btn {
    width: 100%;
    height: var(--ga-control-h, 28px);
    padding: 0 10px;
    background: var(--ga-card, #1d2028);
    border: 1px dashed var(--ga-line-2, #2c303b);
    border-radius: var(--ga-r-hard, 6px);
    color: var(--ga-ink-1, #d0d4de);
    font: inherit;
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
    cursor: pointer;
    text-align: center;
  }
  .trigger-btn:hover { border-color: var(--ga-selection-line, #6ea8ff); color: var(--ga-ink-0, #fff); }
  .tile.disabled { opacity: 0.45; cursor: not-allowed; }
  .tile.disabled:hover { border-color: var(--ga-line-1, var(--ga-line-2)); }
  .pic { position: relative; aspect-ratio: 16 / 9; display: grid; place-items: center; overflow: hidden; background: #000; border-radius: 3px; }
  .blocked-badge {
    position: absolute;
    bottom: 4px;
    right: 4px;
    padding: 2px 6px;
    border-radius: 3px;
    background: rgba(12, 14, 18, 0.86);
    border: 1px solid rgba(255, 255, 255, 0.16);
    color: var(--ga-ink-1, #d0d4de);
    font-size: 10px;
    font-weight: 600;
  }
  .pic img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .words { display: -webkit-box; -webkit-line-clamp: 4; line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; padding: 0 12px; text-align: center; font-size: var(--ga-text-meta); line-height: 1.4; color: var(--ga-ink-2); }
  .top { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--ga-text-control); font-weight: var(--ga-weight-title, 650); }
  .tile.current .name { color: var(--ga-selection-line); }
  .star { flex: 0 0 auto; padding: 0 2px; border: 0; background: transparent; color: var(--ga-line-3); cursor: pointer; font-size: 13px; }
  .star.on { color: var(--ga-selection-line); }
  .meta { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--ga-text-meta); color: var(--ga-ink-2); }
  .empty, .hint { margin: 0; font-size: var(--ga-text-meta); color: var(--ga-ink-2); }
</style>
