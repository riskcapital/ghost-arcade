<script lang="ts">
  /** Stage Presenter: choose an icon. Type to search the whole set by name or meaning. */
  import { onMount } from 'svelte';
  import { loadIconSet, searchIcons, type DeckIconEntry } from '../../presenter/deckIcons';

  interface Props {
    onpick: (icon: DeckIconEntry) => void;
    onclose: () => void;
  }
  let { onpick, onclose }: Props = $props();

  let set = $state<DeckIconEntry[]>([]);
  let query = $state('');
  let failed = $state('');
  let input = $state<HTMLInputElement | null>(null);
  const shown = $derived(searchIcons(set, query));

  onMount(() => {
    input?.focus();
    loadIconSet().then((s) => (set = s)).catch((e) => (failed = e instanceof Error ? e.message : String(e)));
  });
  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') { e.stopPropagation(); onclose(); }
    if (e.key === 'Enter' && shown[0]) { e.preventDefault(); onpick(shown[0]); }
  }
</script>

<div class="ip-back" role="presentation" onpointerdown={onclose}></div>
<div class="ip dk" role="dialog" aria-label="Choose an icon" tabindex="-1" onkeydown={onKey}>
  <input bind:this={input} bind:value={query} type="search" placeholder="Search icons: growth, team, money, secure…" aria-label="Search icons" />
  {#if failed}
    <p class="dk-error">The icons did not load: {failed}</p>
  {:else if !set.length}
    <p class="dk-muted">Loading the icons…</p>
  {:else if !shown.length}
    <p class="dk-muted">No icon for “{query}”. Try another word.</p>
  {:else}
    <div class="ip-grid" role="listbox" aria-label="Icons">
      {#each shown as icon (icon.name)}
        <button role="option" aria-selected="false" title={icon.name.replace(/-/g, ' ')} onclick={() => onpick(icon)}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            {#each icon.nodes as [tag, a]}
              {#if tag === 'path'}<path d={a.d} />
              {:else if tag === 'circle'}<circle cx={a.cx} cy={a.cy} r={a.r} />
              {:else if tag === 'ellipse'}<ellipse cx={a.cx} cy={a.cy} rx={a.rx} ry={a.ry} />
              {:else if tag === 'line'}<line x1={a.x1} y1={a.y1} x2={a.x2} y2={a.y2} />
              {:else if tag === 'polyline'}<polyline points={a.points} />
              {:else if tag === 'polygon'}<polygon points={a.points} />
              {:else if tag === 'rect'}<rect x={a.x} y={a.y} width={a.width} height={a.height} rx={a.rx} ry={a.ry} />{/if}
            {/each}
          </svg>
        </button>
      {/each}
    </div>
  {/if}
  <p class="ip-credit">Icons: Lucide (ISC license)</p>
</div>

<style>
  .ip-back { position: fixed; inset: 0; z-index: 30; }
  .ip {
    position: absolute;
    z-index: 31;
    left: 0;
    top: calc(100% + 4px);
    width: 380px;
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
  .ip-grid { display: grid; grid-template-columns: repeat(8, 1fr); gap: 2px; max-height: 300px; overflow-y: auto; }
  .ip-grid button { aspect-ratio: 1; display: grid; place-items: center; padding: 0; color: var(--ga-ink-1, #ada9a2); background: transparent; border: 1px solid transparent; border-radius: 5px; cursor: pointer; }
  .ip-grid button:hover, .ip-grid button:focus-visible { color: var(--ga-ink-0, #f2ede4); background: var(--ga-raise, #1d212a); border-color: var(--ga-icon, #5278ff); }
  .ip-grid svg { width: 22px; height: 22px; }
  .ip-credit { margin: 0; font-size: 11px; color: var(--ga-ink-2, #89857e); }
</style>
