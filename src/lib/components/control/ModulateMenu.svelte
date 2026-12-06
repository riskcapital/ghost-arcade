<script lang="ts">
  /**
   * The right-click menu on a parameter slider: "Modulate from…" (every
   * signal the bus offers, searchable, with live meters) and the routes
   * already "Patched here". Picking a signal patches it with the bus's
   * defaults (one undo step); the patch matrix edits it from there.
   */
  import { onDestroy, tick } from 'svelte';
  import { project } from '../../stores/layers';
  import { makeSignalRoute, sourceReader, type SignalReader, type SignalRoute, type SignalSourceId } from '../../control/signalBus';
  import { busMenu, openPatchMatrix } from '../../control/signalBusUi';
  import { busTargetLabel, filterSignalCatalog, routeTargetId, busTargetId, signalCatalog, signalLabel, type SignalGroup } from '../../control/signalBusTargets';

  const MENU_W = 228;
  const SUB_W = 276;

  let menuEl: HTMLDivElement | null = null;
  let subEl: HTMLDivElement | null = null;
  let searchEl: HTMLInputElement | null = null;
  let query = '';
  let catalog: SignalGroup[] = [];
  let menuH = 0;
  let subH = 0;

  $: state = $busMenu;
  $: target = state?.target ?? null;
  $: label = target ? busTargetLabel(target, $project) : null;
  $: here = target ? ($project.signalRoutes ?? []).filter((r) => routeTargetId(r) === busTargetId(target!)) : [];
  $: patchedSources = new Set(here.map((r) => r.source));
  $: shown = filterSignalCatalog(catalog, query);

  // Place the menu at the pointer, inside the window; the signal list beside it.
  $: vw = typeof window !== 'undefined' ? window.innerWidth : 1600;
  $: vh = typeof window !== 'undefined' ? window.innerHeight : 1000;
  $: left = state ? Math.max(8, Math.min(state.x, vw - MENU_W - SUB_W - 8)) : 0;
  $: top = state ? Math.max(8, Math.min(state.y, vh - menuH - 8)) : 0;
  $: subLeft = left + MENU_W - 2;
  $: subTop = Math.max(8, Math.min(top - 40, vh - subH - 8));

  let opened: typeof state = null;
  $: if (state !== opened) {
    opened = state;
    if (state) onOpen();
    else stopMeters();
  }

  async function onOpen() {
    query = '';
    catalog = signalCatalog();
    await tick();
    searchEl?.focus();
    startMeters();
  }

  function close() {
    busMenu.set(null);
  }

  function patch(source: SignalSourceId) {
    if (!target) return;
    const existing = here.find((r) => r.source === source);
    if (existing) {
      openPatchMatrix(existing.id);
      close();
      return;
    }
    const route = makeSignalRoute({ source, targetPath: target.key, ...(target.scope === 'layer' ? { layerId: target.layerId } : {}) });
    project.addSignalRoute(route);
    close();
  }

  function unpatch(route: SignalRoute) {
    project.removeSignalRoute(route.id);
  }

  function showRoute(route: SignalRoute) {
    openPatchMatrix(route.id);
    close();
  }

  function amountText(a: number): string {
    return `${a >= 0 ? '+' : '−'}${Math.abs(a).toFixed(2)}`;
  }

  function onSearchKey(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      const first = shown[0]?.items[0];
      if (first) { e.preventDefault(); patch(first.id); }
    }
  }

  function onKey(e: KeyboardEvent) {
    if (state && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  }

  function onPointerDown(e: PointerEvent) {
    if (!state) return;
    const node = e.target as Node | null;
    if (node && (menuEl?.contains(node) || subEl?.contains(node))) return;
    close();
  }

  // ── Live meters: each row's bar follows its signal while the menu is open ──
  const meters = new Map<HTMLElement, { read: SignalReader; row: HTMLElement | null }>();
  let raf: number | null = null;

  function meter(el: HTMLElement, id: string) {
    meters.set(el, { read: sourceReader(id), row: el.closest('.bm-item') });
    return {
      update(next: string) { meters.set(el, { read: sourceReader(next), row: el.closest('.bm-item') }); },
      destroy() { meters.delete(el); },
    };
  }

  function drawMeters() {
    raf = null;
    for (const [el, m] of meters) {
      let v = Number.NaN;
      try { v = m.read(); } catch { /* a failing source reads as not connected */ }
      const quiet = !Number.isFinite(v);
      el.style.transform = `scaleX(${quiet ? 0 : Math.max(0, Math.min(1, v))})`;
      m.row?.classList.toggle('bm-quiet', quiet);
    }
    if (state) raf = requestAnimationFrame(drawMeters);
  }

  function startMeters() {
    if (raf === null && typeof requestAnimationFrame === 'function') raf = requestAnimationFrame(drawMeters);
  }

  function stopMeters() {
    if (raf !== null) cancelAnimationFrame(raf);
    raf = null;
  }

  onDestroy(stopMeters);
</script>

<svelte:window onkeydown={onKey} onpointerdown={onPointerDown} onblur={close} onresize={close} />

{#if state && target && label}
  <div class="bm-menu" role="menu" aria-label="Modulate {label.name}" bind:this={menuEl} bind:offsetHeight={menuH}
    style="left:{left}px; top:{top}px; width:{MENU_W}px">
    <div class="bm-title"><span class="bm-owner">{label.owner}</span> · {label.name}</div>
    <div class="bm-div"></div>
    <div class="bm-item bm-hi" role="menuitem" tabindex="-1" aria-haspopup="true">Modulate from…<span class="bm-chev">▶</span></div>
    {#if here.length}
      <div class="bm-div"></div>
      <div class="bm-cap">Patched here</div>
      {#each here as route (route.id)}
        {@const sig = signalLabel(route.source, catalog)}
        <div class="bm-item bm-route" class:bm-off={route.enabled === false}>
          <button type="button" class="bm-route-open" title="Edit in the patch matrix" onclick={() => showRoute(route)}>
            <span class="bm-dot"></span>{sig.name}<span class="bm-k">{route.mode} · {amountText(route.amount)}</span>
          </button>
          <button type="button" class="bm-x" aria-label="Remove {sig.name} from {label.name}" title="Remove this patch" onclick={() => unpatch(route)}>✕</button>
        </div>
      {/each}
    {/if}
    <div class="bm-div"></div>
    <button type="button" class="bm-item" role="menuitem" onclick={() => { openPatchMatrix(here[0]?.id); close(); }}>Patch matrix…</button>
  </div>

  <div class="bm-menu bm-sub" role="menu" aria-label="Signals" bind:this={subEl} bind:offsetHeight={subH}
    style="left:{subLeft}px; top:{subTop}px; width:{SUB_W}px">
    <input class="bm-search" type="search" placeholder="Search signals" aria-label="Search signals"
      bind:this={searchEl} bind:value={query} onkeydown={onSearchKey} />
    <div class="bm-list">
      {#each shown as group (group.prefix)}
        <div class="bm-cap">{group.label}</div>
        {#each group.items as item (item.id)}
          <button type="button" class="bm-item" class:bm-patched={patchedSources.has(item.id)} role="menuitem" onclick={() => patch(item.id)}>
            <span class="bm-name">{item.label}</span>
            {#if patchedSources.has(item.id)}<span class="bm-badge">patched</span>{/if}
            <span class="bm-meter"><i use:meter={item.id}></i></span>
          </button>
        {/each}
      {:else}
        <div class="bm-empty">No signal matches “{query}”.</div>
      {/each}
    </div>
  </div>
{/if}

<style>
  .bm-menu {
    position: fixed;
    z-index: 100050;
    box-sizing: border-box;
    padding: 4px 0;
    background: var(--ga-raise, #1d212a);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-soft, 6px);
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.55);
    color: var(--ga-ink-0, #eef0f4);
    font-family: var(--ga-font-ui, inherit);
  }
  .bm-sub { display: flex; flex-direction: column; max-height: min(560px, calc(100vh - 16px)); }
  .bm-list { overflow-y: auto; min-height: 0; }
  .bm-title {
    padding: 6px 12px 5px;
    font-size: 12px;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .bm-owner { color: var(--ga-ink-1, #9aa0ac); font-weight: 500; }
  .bm-item {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    box-sizing: border-box;
    padding: 6px 12px;
    border: 0;
    background: none;
    font: inherit;
    font-size: 13px;
    font-weight: 500;
    text-align: left;
    color: var(--ga-ink-1, #9aa0ac);
    white-space: nowrap;
    cursor: default;
  }
  button.bm-item:hover, button.bm-item:focus-visible, .bm-route:hover {
    background: color-mix(in srgb, var(--ga-selection-line, #5278ff) 16%, transparent);
    color: var(--ga-ink-0, #fff);
    outline: none;
  }
  .bm-hi {
    background: color-mix(in srgb, var(--ga-selection-line, #5278ff) 16%, transparent);
    color: var(--ga-ink-0, #fff);
    box-shadow: inset 2px 0 0 var(--ga-selection-line, #5278ff);
  }
  .bm-chev { margin-left: auto; font-size: 10px; color: var(--ga-ink-2, #5e6571); }
  .bm-div { height: 1px; margin: 4px 0; background: var(--ga-line, rgba(255, 255, 255, 0.07)); }
  .bm-cap {
    padding: 6px 12px 4px;
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--ga-ink-2, #5e6571);
  }
  .bm-search {
    flex: none;
    margin: 6px 8px 4px;
    height: 26px;
    padding: 0 8px;
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 4px);
    background: var(--ga-slot, #050607);
    color: var(--ga-ink-0, #eef0f4);
    font: inherit;
    font-size: 12px;
  }
  .bm-search:focus { border-color: var(--ga-focus, #7b9bff); outline: none; }
  .bm-name { overflow: hidden; text-overflow: ellipsis; }
  .bm-meter {
    position: relative;
    flex: none;
    width: 46px;
    height: 4px;
    margin-left: auto;
    border-radius: 2px;
    background: var(--ga-sub, #171a22);
    overflow: hidden;
  }
  .bm-meter i {
    position: absolute;
    inset: 0;
    border-radius: 2px;
    background: var(--ga-selection-line, #5278ff);
    transform-origin: left center;
    transform: scaleX(0);
  }
  .bm-item:global(.bm-quiet) .bm-meter::after {
    content: '';
    position: absolute;
    inset: 0;
    background: repeating-linear-gradient(90deg, var(--ga-line-2, rgba(255, 255, 255, 0.12)) 0 3px, transparent 3px 6px);
  }
  .bm-badge {
    flex: none;
    padding: 1px 6px;
    border-radius: 3px;
    font-size: 10px;
    font-weight: 600;
    color: var(--ga-selection-line, #5278ff);
    background: color-mix(in srgb, var(--ga-selection-line, #5278ff) 14%, transparent);
  }
  .bm-patched { color: var(--ga-ink-0, #fff); }
  .bm-route { padding: 0 6px 0 0; }
  .bm-route-open {
    display: flex;
    flex: 1;
    min-width: 0;
    align-items: center;
    gap: 8px;
    padding: 6px 4px 6px 12px;
    border: 0;
    background: none;
    font: inherit;
    color: inherit;
    text-align: left;
    cursor: default;
  }
  .bm-off .bm-route-open { opacity: 0.5; }
  .bm-dot { flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--ga-selection-line, #5278ff); }
  .bm-k { margin-left: auto; font-size: 11px; color: var(--ga-ink-2, #5e6571); font-family: var(--ga-font-mono, monospace); }
  .bm-x {
    flex: none;
    width: 20px;
    height: 20px;
    border: 0;
    border-radius: 3px;
    background: none;
    color: var(--ga-ink-2, #5e6571);
    font-size: 10px;
  }
  .bm-x:hover { color: var(--ga-ink-0, #fff); background: var(--ga-sub, #171a22); }
  .bm-empty { padding: 8px 12px; font-size: 12px; color: var(--ga-ink-2, #5e6571); }
</style>
