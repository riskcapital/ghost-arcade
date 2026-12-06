<script lang="ts">
  /**
   * The patch matrix: every signal → parameter route in the project, as a
   * grid of signal rows by target columns, with an inspector for the
   * route picked (mode, amount, attack, release, curve and a preview of
   * its envelope). Click an empty cell to patch, a filled one to edit it.
   *
   * Self-contained: it reads and writes Project.signalRoutes through the
   * project store (each edit one undo step, a knob drag one step) and
   * draws its open state from control/signalBusUi.ts. In Map and Perform
   * it mounts in the workspace's bottom drawer slot (`docked`, normal flow,
   * filling the slot); in Timeline and Studio, which have no slot, it sits
   * over the bottom of the window.
   */
  import { onDestroy } from 'svelte';
  import { project } from '../../stores/layers';
  import {
    SIGNAL_CURVES, SIGNAL_ROUTE_MODES, makeSignalRoute, sourceReader,
    type SignalCurve, type SignalReader, type SignalRoute, type SignalRouteMode, type SignalSourceId,
  } from '../../control/signalBus';
  import { currentSignalBus, signalBusFrameMs, projectTargetResolver } from '../../control/signalBusRuntime';
  import { patchMatrix, type PatchMatrixFilter } from '../../control/signalBusUi';
  import {
    busTargetId, busTargetLabel, routeTarget, signalCatalog, signalLabel,
    type BusTarget, type SignalGroup,
  } from '../../control/signalBusTargets';
  import { previewRoute } from '../../control/signalBusPreview';
  import { layerParams, ledParams, stageParams, type ParamEntry } from '../../timeline/lines/paramRegistry';

  const FILTERS: Array<{ id: PatchMatrixFilter; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'layer', label: 'Selected layer' },
    { id: 'led', label: 'LEDs' },
    { id: 'stage', label: 'Stage' },
  ];
  const MODE_LABELS: Record<SignalRouteMode, string> = { env: 'Env', trig: 'Trig', add: 'Add', mul: 'Mul' };
  const MODE_HELP: Record<SignalRouteMode, string> = {
    env: 'Envelope: the signal sets the value across its range',
    trig: 'Trigger: a hit fires a full pulse that falls over the release',
    add: 'Add: the signal pushes the value up from where it rests',
    mul: 'Multiply: the signal scales the value toward its minimum',
  };
  const CURVE_PATHS: Record<SignalCurve, string> = {
    linear: 'M2 14 L24 2',
    exp: 'M2 14 C16 14 20 10 24 2',
    log: 'M2 14 C6 6 10 2 24 2',
    step: 'M2 14 H13 V2 H24',
  };
  const CURVE_LABELS: Record<SignalCurve, string> = { linear: 'Linear', exp: 'Exponential', log: 'Logarithmic', step: 'Step' };
  const ATTACK_MAX = 2000;
  const RELEASE_MAX = 5000;

  /** In a bottom drawer slot: fill it, in normal flow, rather than float. */
  export let docked = false;
  /** Floating (no slot): px from the window's bottom, clear of the status bar. */
  export let floatBottom = 0;

  let catalog: SignalGroup[] = signalCatalog();
  /** Rows and columns added here that have no route yet. */
  let extraSignals: SignalSourceId[] = [];
  let extraTargets: BusTarget[] = [];

  $: open = $patchMatrix.open;
  $: filter = $patchMatrix.filter;
  $: routes = $project.signalRoutes ?? [];
  $: selectedLayerId = $project.selectedLayerId ?? null;
  $: if (open) catalog = signalCatalog();

  // Columns: every target a route drives, then the ones added here.
  $: allTargets = uniqueTargets([...routes.map(routeTarget), ...extraTargets]);
  $: targets = allTargets.filter((t) => passes(t, filter, selectedLayerId));
  $: targetIds = new Set(targets.map(busTargetId));
  // Rows: every signal a shown route reads, then the ones added here.
  $: shownRoutes = routes.filter((r) => targetIds.has(busTargetId(routeTarget(r))));
  $: signals = [...new Set<SignalSourceId>([...shownRoutes.map((r) => r.source), ...extraSignals])];
  $: cells = cellMap(shownRoutes);
  $: selected = routes.find((r) => r.id === $patchMatrix.routeId) ?? null;
  $: selectedTarget = selected ? busTargetLabel(routeTarget(selected), $project) : null;
  $: selectedSignal = selected ? signalLabel(selected.source, catalog) : null;
  $: preview = selected ? previewPath(previewRoute(selected)) : '';
  $: targetChoices = open ? choicesFor($project, selectedLayerId) : [];

  function uniqueTargets(list: BusTarget[]): BusTarget[] {
    const seen = new Set<string>();
    return list.filter((t) => { const id = busTargetId(t); if (seen.has(id)) return false; seen.add(id); return true; });
  }

  function passes(t: BusTarget, f: PatchMatrixFilter, layerId: string | null): boolean {
    if (f === 'all') return true;
    if (f === 'layer') return t.scope === 'layer' && t.layerId === layerId;
    return t.scope === f;
  }

  function cellMap(list: SignalRoute[]): Map<string, SignalRoute> {
    const map = new Map<string, SignalRoute>();
    for (const r of list) {
      const id = `${r.source}→${busTargetId(routeTarget(r))}`;
      if (!map.has(id)) map.set(id, r);
    }
    return map;
  }

  function cellAt(source: string, t: BusTarget): SignalRoute | undefined {
    return cells.get(`${source}→${busTargetId(t)}`);
  }

  function setFilter(f: PatchMatrixFilter) {
    patchMatrix.update((s) => ({ ...s, filter: f }));
  }

  function select(routeId: string | null) {
    patchMatrix.update((s) => ({ ...s, routeId }));
  }

  function close() {
    patchMatrix.update((s) => ({ ...s, open: false }));
  }

  function clickCell(source: SignalSourceId, t: BusTarget) {
    const existing = cellAt(source, t);
    if (existing) { select(existing.id); return; }
    const route = makeSignalRoute({ source, targetPath: t.key, ...(t.scope === 'layer' ? { layerId: t.layerId } : {}) });
    project.addSignalRoute(route);
    select(route.id);
  }

  function edit(patch: Partial<Omit<SignalRoute, 'id'>>, continuous = false) {
    if (selected) project.updateSignalRoute(selected.id, patch, continuous);
  }

  function remove() {
    if (!selected) return;
    project.removeSignalRoute(selected.id);
    select(null);
  }

  // ── Adding rows and columns ──
  interface TargetChoice { group: string; items: Array<{ value: string; label: string }> }

  function choicesFor(p: typeof $project, layerId: string | null): TargetChoice[] {
    const resolve = projectTargetResolver(p);
    const out: TargetChoice[] = [];
    const add = (group: string, scope: BusTarget['scope'], lid: string, entries: ParamEntry[]) => {
      const items = entries
        .filter((e) => resolve(scope, lid, e.key) !== null)
        .map((e) => ({ value: JSON.stringify({ scope, layerId: lid, key: e.key }), label: `${e.group} · ${e.label}` }));
      if (items.length) out.push({ group, items });
    };
    const layer = layerId ? p.layers.find((l) => l.id === layerId) : undefined;
    if (layer) add(layer.name, 'layer', layer.id, layerParams(layer));
    add('Stage FX', 'stage', '', stageParams(p));
    add('LEDs', 'led', '', ledParams(p));
    return out;
  }

  function addSignal(e: Event) {
    const el = e.currentTarget as HTMLSelectElement;
    const id = el.value as SignalSourceId;
    el.value = '';
    if (id && !signals.includes(id)) extraSignals = [...extraSignals, id];
  }

  function addTarget(e: Event) {
    const el = e.currentTarget as HTMLSelectElement;
    const value = el.value;
    el.value = '';
    if (!value) return;
    const t = JSON.parse(value) as BusTarget;
    if (!allTargets.some((x) => busTargetId(x) === busTargetId(t))) extraTargets = [...extraTargets, t];
    if (!passes(t, filter, selectedLayerId)) setFilter('all');
  }

  // ── The amount knob runs −1…+1 about a centre line ──
  function amountText(a: number): string {
    return `${a >= 0 ? '+' : '−'}${Math.abs(a).toFixed(2)}`;
  }

  /** The preview as an SVG path, 300 × 52, the target's range bottom to top. */
  function previewPath(values: Float32Array): string {
    const w = 300, h = 52, pad = 4;
    let d = '';
    for (let i = 0; i < values.length; i++) {
      const x = (i / (values.length - 1)) * w;
      const y = pad + (1 - values[i]!) * (h - pad * 2);
      d += `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`;
    }
    return d;
  }

  // ── Live: row meters and the header's numbers, while open ──
  let stats = { routes: 0, signals: 0, targets: 0, ms: 0 };
  const rowMeters = new Map<HTMLElement, SignalReader>();
  let timer: ReturnType<typeof setInterval> | null = null;

  function meter(el: HTMLElement, id: string) {
    rowMeters.set(el, sourceReader(id));
    return {
      update(next: string) { rowMeters.set(el, sourceReader(next)); },
      destroy() { rowMeters.delete(el); },
    };
  }

  function tickLive() {
    for (const [el, read] of rowMeters) {
      let v = Number.NaN;
      try { v = read(); } catch { /* not connected */ }
      el.style.transform = `scaleX(${Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0})`;
    }
    const bus = currentSignalBus();
    stats = {
      routes: bus?.routeCount ?? 0,
      signals: bus?.sourceIds.length ?? 0,
      targets: bus?.targetCount ?? 0,
      ms: signalBusFrameMs(),
    };
  }

  $: if (open && !timer) { tickLive(); timer = setInterval(tickLive, 1000 / 15); }
  $: if (!open && timer) { clearInterval(timer); timer = null; }
  onDestroy(() => { if (timer) clearInterval(timer); });

  function onKey(e: KeyboardEvent) {
    if (!open || !selected) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && (e.target as HTMLElement | null)?.closest?.('.pm-drawer')) {
      e.preventDefault();
      remove();
    }
  }
</script>

<svelte:window onkeydown={onKey} />

{#if open}
  <section class="pm-drawer" class:docked style:bottom={docked ? null : `${floatBottom}px`} aria-label="Patch matrix">
    <header class="pm-head">
      <span class="pm-title">Patch matrix</span>
      <span class="pm-meta">{stats.routes} routes · {stats.signals} signals · {stats.targets} targets · {stats.ms.toFixed(3)} ms a frame</span>
      <div class="pm-seg" role="group" aria-label="Show">
        {#each FILTERS as f (f.id)}
          <button type="button" class:on={filter === f.id} aria-pressed={filter === f.id} onclick={() => setFilter(f.id)}>{f.label}</button>
        {/each}
      </div>
      <span class="pm-gap"></span>
      <select class="pm-btn" aria-label="Add a signal row" onchange={addSignal}>
        <option value="">+ Signal</option>
        {#each catalog as g (g.prefix)}
          <optgroup label={g.label}>
            {#each g.items as item (item.id)}<option value={item.id}>{item.label}</option>{/each}
          </optgroup>
        {/each}
      </select>
      <select class="pm-btn pm-pri" aria-label="Add a target column" onchange={addTarget}>
        <option value="">+ Target</option>
        {#each targetChoices as g (g.group)}
          <optgroup label={g.group}>
            {#each g.items as item (item.value)}<option value={item.value}>{item.label}</option>{/each}
          </optgroup>
        {/each}
      </select>
      <button type="button" class="pm-btn pm-close" aria-label="Close the patch matrix" title="Close" onclick={close}>✕</button>
    </header>

    <div class="pm-body">
      <div class="pm-grid">
        {#if !signals.length || !targets.length}
          <p class="pm-empty">
            {#if !routes.length}
              Right-click a slider and pick “Modulate from…”, or add a signal and a target here, then click where they cross.
            {:else}
              Nothing patched in this view. Add a signal and a target, then click where they cross.
            {/if}
          </p>
        {/if}
        {#if signals.length || targets.length}
          <table>
            <thead>
              <tr>
                <th class="pm-corner">Signal → target</th>
                {#each targets as t (busTargetId(t))}
                  {@const l = busTargetLabel(t, $project)}
                  <th class="pm-col" title="{l.owner} · {l.name}"><span class="pm-g">{l.owner} · </span><b>{l.name}</b></th>
                {/each}
              </tr>
            </thead>
            <tbody>
              {#each signals as source (source)}
                {@const s = signalLabel(source, catalog)}
                <tr>
                  <th class="pm-src" scope="row" title={source}>
                    <span class="pm-g">{s.group}</span>{s.name}<span class="pm-mm"><i use:meter={source}></i></span>
                  </th>
                  {#each targets as t (busTargetId(t))}
                    {@const r = cellAt(source, t)}
                    <td class:sel={r && r.id === selected?.id}>
                      <button type="button" class="pm-cell" aria-label={r ? `Edit ${s.name} to ${busTargetLabel(t, $project).name}` : `Patch ${s.name} to ${busTargetLabel(t, $project).name}`}
                        onclick={() => clickCell(source, t)}>
                        {#if r}
                          <span class="pm-dot" class:neg={r.amount < 0} class:sm={Math.abs(r.amount) < 0.5} class:off={r.enabled === false}>{r.amount < 0 ? '−' : ''}</span>
                        {/if}
                      </button>
                    </td>
                  {/each}
                </tr>
              {/each}
            </tbody>
          </table>
        {/if}
      </div>

      <aside class="pm-insp" aria-label="Route">
        {#if selected && selectedTarget && selectedSignal}
          <div class="pm-route">
            <b>{selectedSignal.name}</b> ({selectedSignal.group}) → <b>{selectedTarget.owner} · {selectedTarget.name}</b>
          </div>
          <div class="pm-row">
            <span class="pm-lab">Mode</span>
            <div class="pm-seg" role="group" aria-label="Mode">
              {#each SIGNAL_ROUTE_MODES as m (m)}
                <button type="button" class:on={selected.mode === m} aria-pressed={selected.mode === m} title={MODE_HELP[m]} onclick={() => edit({ mode: m })}>{MODE_LABELS[m]}</button>
              {/each}
            </div>
          </div>
          <label class="pm-row">
            <span class="pm-lab">Amount</span>
            <span class="pm-knob pm-centred">
              <input type="range" min="-1" max="1" step="0.01" value={selected.amount}
                oninput={(e) => edit({ amount: parseFloat(e.currentTarget.value) }, true)}
                ondblclick={() => edit({ amount: 1 })} />
              <span class="pm-v">{amountText(selected.amount)}</span>
            </span>
          </label>
          <label class="pm-row">
            <span class="pm-lab">Attack</span>
            <span class="pm-knob">
              <input type="range" min="0" max={ATTACK_MAX} step="1" value={selected.attackMs}
                oninput={(e) => edit({ attackMs: parseFloat(e.currentTarget.value) }, true)} />
              <span class="pm-v">{Math.round(selected.attackMs)} ms</span>
            </span>
          </label>
          <label class="pm-row">
            <span class="pm-lab">Release</span>
            <span class="pm-knob">
              <input type="range" min="0" max={RELEASE_MAX} step="1" value={selected.releaseMs}
                oninput={(e) => edit({ releaseMs: parseFloat(e.currentTarget.value) }, true)} />
              <span class="pm-v">{Math.round(selected.releaseMs)} ms</span>
            </span>
          </label>
          <div class="pm-row">
            <span class="pm-lab">Curve</span>
            <div class="pm-curves" role="group" aria-label="Curve">
              {#each SIGNAL_CURVES as c (c)}
                <button type="button" class:on={selected.curve === c} aria-pressed={selected.curve === c} title={CURVE_LABELS[c]} aria-label={CURVE_LABELS[c]} onclick={() => edit({ curve: c })}>
                  <svg width="26" height="16" viewBox="0 0 26 16" aria-hidden="true"><path d={CURVE_PATHS[c]} /></svg>
                </button>
              {/each}
            </div>
          </div>
          <svg class="pm-scope" viewBox="0 0 300 52" preserveAspectRatio="none" role="img" aria-label="The route's response to a test kick">
            <line x1="0" x2="300" y1="26" y2="26" class="pm-scope-mid" />
            <path d={preview} />
          </svg>
          <div class="pm-foot">
            <label class="pm-on"><input type="checkbox" checked={selected.enabled !== false} onchange={(e) => edit({ enabled: e.currentTarget.checked })} /> On</label>
            <button type="button" class="pm-btn" onclick={remove}>Remove</button>
          </div>
        {:else}
          <p class="pm-empty">Pick a patch in the grid to edit its mode, amount, attack, release and curve.</p>
        {/if}
      </aside>
    </div>
  </section>
{/if}

<style>
  .pm-drawer {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    /* Over the workspace pages (Studio's is 900), under their modals and the menu. */
    z-index: 950;
    height: 330px;
    display: grid;
    grid-template-rows: 38px minmax(0, 1fr);
    background: var(--ga-panel, #0b0d11);
    border-top: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    box-shadow: 0 -12px 30px rgba(0, 0, 0, 0.45);
    color: var(--ga-ink-0, #eef0f4);
    font-family: var(--ga-font-ui, inherit);
    font-size: 12px;
  }
  /* In the slot: the slot owns the height, the top line and the background. */
  .pm-drawer.docked {
    position: relative;
    bottom: auto;
    z-index: auto;
    height: 100%;
    border-top: 0;
    box-shadow: none;
  }
  .pm-head {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 0 14px;
    background: var(--ga-bar, #0e1014);
    border-bottom: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07));
    min-width: 0;
  }
  .pm-title { font-size: 13px; font-weight: 650; }
  .pm-meta { font-size: 11px; color: var(--ga-ink-1, #9aa0ac); white-space: nowrap; font-variant-numeric: tabular-nums; }
  .pm-gap { flex: 1; }
  .pm-seg {
    display: inline-flex;
    height: 24px;
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 4px);
    overflow: hidden;
    flex: none;
  }
  .pm-seg button {
    padding: 0 10px;
    border: 0;
    border-right: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    background: none;
    font: inherit;
    font-size: 11px;
    font-weight: 600;
    color: var(--ga-ink-1, #9aa0ac);
  }
  .pm-seg button:last-child { border-right: 0; }
  .pm-seg button.on {
    background: color-mix(in srgb, var(--ga-selection-line, #5278ff) 18%, transparent);
    color: #cfd9ff;
    box-shadow: inset 0 -2px 0 var(--ga-selection-line, #5278ff);
  }
  .pm-btn {
    height: 24px;
    padding: 0 10px;
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 4px);
    background: var(--ga-sub, #171a22);
    color: var(--ga-ink-0, #eef0f4);
    font: inherit;
    font-size: 11px;
    font-weight: 600;
  }
  select.pm-btn { flex: none; width: auto !important; max-width: 160px; padding: 0 6px; }
  .pm-pri { background: var(--ga-selection-line, #5278ff); border-color: var(--ga-selection-line, #5278ff); color: #fff; }
  .pm-close { padding: 0 8px; }
  .pm-body { display: grid; grid-template-columns: minmax(0, 1fr) 330px; min-height: 0; }
  .pm-grid { overflow: auto; border-right: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07)); min-height: 0; }
  table { border-collapse: collapse; }
  thead th { position: sticky; top: 0; z-index: 1; background: var(--ga-panel, #0b0d11); }
  .pm-corner {
    vertical-align: bottom;
    text-align: left;
    padding: 6px 10px;
    font-size: 11px;
    font-weight: 600;
    color: var(--ga-ink-1, #9aa0ac);
    border-bottom: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    white-space: nowrap;
    position: sticky;
    left: 0;
    z-index: 2;
  }
  .pm-col {
    writing-mode: vertical-rl;
    transform: rotate(180deg);
    height: 124px;
    max-height: 124px;
    width: 58px;
    padding: 8px 4px;
    text-align: left;
    font-size: 11px;
    font-weight: 500;
    color: var(--ga-ink-1, #9aa0ac);
    border-bottom: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .pm-col b { font-weight: 600; color: var(--ga-ink-0, #eef0f4); }
  .pm-g { color: var(--ga-ink-2, #5e6571); }
  .pm-src {
    position: sticky;
    left: 0;
    z-index: 1;
    padding: 0 10px;
    height: 31px;
    background: var(--ga-panel, #0b0d11);
    text-align: left;
    font-weight: 500;
    white-space: nowrap;
    border-bottom: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07));
    border-right: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
  }
  .pm-src .pm-g { margin-right: 6px; font-size: 10px; letter-spacing: 0.06em; text-transform: uppercase; }
  .pm-mm {
    display: inline-block;
    position: relative;
    vertical-align: middle;
    width: 40px;
    height: 4px;
    margin-left: 8px;
    border-radius: 2px;
    background: var(--ga-sub, #171a22);
    overflow: hidden;
  }
  .pm-mm i { position: absolute; inset: 0; background: var(--ga-ink-1, #9aa0ac); transform-origin: left center; transform: scaleX(0); }
  td {
    width: 58px;
    height: 31px;
    padding: 0;
    text-align: center;
    border-bottom: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07));
    border-right: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07));
  }
  td.sel {
    background: color-mix(in srgb, var(--ga-selection-line, #5278ff) 16%, transparent);
    box-shadow: inset 0 0 0 1px var(--ga-selection-line, #5278ff);
  }
  .pm-cell { width: 100%; height: 100%; border: 0; background: none; display: flex; align-items: center; justify-content: center; }
  .pm-cell:hover { background: color-mix(in srgb, var(--ga-selection-line, #5278ff) 8%, transparent); }
  .pm-dot {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    box-sizing: border-box;
    border-radius: 50%;
    background: var(--ga-selection-line, #5278ff);
    color: #fff;
    font-size: 9px;
    font-weight: 700;
  }
  .pm-dot.neg { background: transparent; border: 2px solid var(--ga-selection-line, #5278ff); color: #cfd9ff; }
  .pm-dot.sm { transform: scale(0.72); }
  .pm-dot.off { opacity: 0.35; }
  .pm-insp { padding: 10px 14px; overflow-y: auto; min-height: 0; }
  .pm-route { color: var(--ga-ink-1, #9aa0ac); line-height: 1.4; }
  .pm-route b { color: var(--ga-ink-0, #eef0f4); font-weight: 600; }
  .pm-row { display: grid; grid-template-columns: 78px 1fr; gap: 8px; align-items: center; margin-top: 9px; }
  .pm-lab { color: var(--ga-ink-1, #9aa0ac); }
  .pm-knob { display: grid; grid-template-columns: 1fr 56px; gap: 8px; align-items: center; position: relative; }
  .pm-knob input { width: 100%; margin: 0; accent-color: var(--ga-selection-line, #5278ff); }
  .pm-centred::before {
    content: '';
    position: absolute;
    left: calc((100% - 64px) / 2 + 0px);
    top: 2px;
    bottom: 2px;
    width: 1px;
    background: var(--ga-line-3, rgba(255, 255, 255, 0.2));
    pointer-events: none;
  }
  .pm-v { text-align: right; font-family: var(--ga-font-mono, monospace); font-variant-numeric: tabular-nums; }
  .pm-curves { display: flex; gap: 6px; }
  .pm-curves button {
    width: 40px;
    height: 26px;
    display: flex;
    align-items: center;
    justify-content: center;
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 4px);
    background: none;
  }
  .pm-curves path { stroke: var(--ga-ink-1, #9aa0ac); stroke-width: 1.4; fill: none; }
  .pm-curves button.on {
    border-color: var(--ga-selection-line, #5278ff);
    background: color-mix(in srgb, var(--ga-selection-line, #5278ff) 14%, transparent);
  }
  .pm-curves button.on path { stroke: var(--ga-selection-line, #5278ff); stroke-width: 1.6; }
  .pm-scope {
    display: block;
    width: 100%;
    height: 52px;
    margin-top: 10px;
    border: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07));
    border-radius: var(--ga-r-hard, 4px);
    background: var(--ga-slot, #050607);
    box-sizing: border-box;
  }
  .pm-scope path { stroke: var(--ga-selection-line, #5278ff); stroke-width: 1.6; fill: none; vector-effect: non-scaling-stroke; }
  .pm-scope-mid { stroke: var(--ga-line, rgba(255, 255, 255, 0.07)); stroke-dasharray: 3 3; vector-effect: non-scaling-stroke; }
  .pm-foot { display: flex; align-items: center; justify-content: space-between; margin-top: 10px; }
  .pm-on { display: inline-flex; align-items: center; gap: 6px; color: var(--ga-ink-1, #9aa0ac); }
  .pm-empty { margin: 14px; max-width: 520px; color: var(--ga-ink-2, #5e6571); line-height: 1.5; }
</style>
