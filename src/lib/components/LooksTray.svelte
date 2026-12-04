<script lang="ts">
  // The Looks tray: every Look in two scrolling rows along the bottom of the
  // mapping canvas, so a show can flip between them with one click (or keys
  // 1-9 while the tray is open). The Look playing on the targets gets its own
  // settings on the right; the tray remembers each Look's settings, and the
  // shapes carry the ones they play with (saved with the project, undoable,
  // and taken onto the Timeline when a card is dragged there).
  import { project, selectedLayerIds } from '../stores/layers';
  import { scheduleHistorySnapshot } from '../stores/historyHooks';
  import { EDGE_LOOKS } from '../looks/edgeLookCatalog';
  import {
    DEFAULT_LOOK_PARAMS, LOOK_BEAT_STEPS, LOOK_PALETTES, LOOK_PARAM_RANGES,
    isLookTarget, lookParamKeys, lookTargetLayerIds, normalizeLookParams,
    type LookParamKey, type LookScope, type Rgba,
  } from '../looks/edgeLooks';
  import { EDGE_LOOK_DRAG_TYPE, type EdgeLookDragPayload } from '../looks/edgeLookDrag';
  import { lookTrayParams, looksTrayOpen } from '../stores/looksTray';
  import type { LookParams } from '../types';

  const base = import.meta.env.BASE_URL ?? './';
  const thumb = (id: string) => `${base}looks/${id}.png`;
  const css = (c: Rgba) => `rgb(${Math.round(c[0] * 255)} ${Math.round(c[1] * 255)} ${Math.round(c[2] * 255)})`;

  let scopeChoice = $state<LookScope | null>(null);
  let paletteChoice = $state<string | null>(null);
  /** The Look the settings panel shows when the targets wear none. */
  let focusId = $state<string>(EDGE_LOOKS[0].id);
  let message = $state('');

  const shapes = $derived($project.layers.filter(isLookTarget));
  const selectedTargets = $derived(lookTargetLayerIds($project.layers, $selectedLayerIds, 'selected'));
  const scope = $derived<LookScope>(scopeChoice ?? (selectedTargets.length > 1 ? 'selected' : 'all'));
  const targets = $derived(scope === 'all' ? shapes.map((layer) => layer.id) : selectedTargets);
  const plural = (count: number) => `${count} shape${count === 1 ? '' : 's'}`;

  // The Look every target wears, when they all wear the same one.
  const wearing = $derived.by(() => {
    const refs = $project.layers.filter((layer) => targets.includes(layer.id)).map((layer) => layer.edgeEffects?.look ?? null);
    const first = refs[0];
    return first && refs.every((ref) => ref?.id === first.id && ref.paletteId === first.paletteId) ? first : null;
  });
  const palette = $derived(paletteChoice ?? wearing?.paletteId ?? null);
  const focus = $derived(EDGE_LOOKS.find((look) => look.id === (wearing?.id ?? focusId)) ?? EDGE_LOOKS[0]);
  // The panel shows what the shapes play with; for a Look they do not wear,
  // what the tray remembers for it.
  // While a change glides in, the sliders show where it is going.
  let glideTarget = $state<Required<LookParams> | null>(null);
  const params = $derived<Required<LookParams>>(
    glideTarget ?? (wearing && wearing.id === focus.id
      ? { ...DEFAULT_LOOK_PARAMS, ...(wearing.params ?? {}) }
      : { ...DEFAULT_LOOK_PARAMS, ...($lookTrayParams[focus.id] ?? {}) }),
  );
  const shownKeys = $derived(lookParamKeys(focus));

  function pickLook(id: string) {
    focusId = id;
    if (!targets.length) { message = 'Draw a shape first: Add Layer, then Custom Shape.'; return; }
    const look = EDGE_LOOKS.find((item) => item.id === id)!;
    const count = project.applyLook(targets, id, paletteChoice ?? look.palette, $lookTrayParams[id]);
    message = `${look.name} on ${plural(count)}.`;
  }

  function pickPalette(id: string) {
    paletteChoice = id;
    if (wearing) project.applyLook(targets, wearing.id, id, wearing.params);
  }

  // A change glides to its new value over about a tenth of a second
  // instead of jumping, re-dressing the shapes each frame without undo
  // steps; the finished change is one undo step.
  let glideFrame = 0;
  let applied: Required<LookParams> = { ...DEFAULT_LOOK_PARAMS };
  let glideLook = '';

  function setParam(key: LookParamKey, value: number) {
    const target = { ...params, [key]: value };
    const stored = normalizeLookParams(target);
    lookTrayParams.update((all) => {
      const out = { ...all };
      if (stored) out[focus.id] = stored; else delete out[focus.id];
      return out;
    });
    glideTo(target);
  }

  function glideTo(target: Required<LookParams>) {
    if (!wearing || wearing.id !== focus.id) { glideTarget = null; return; }
    if (!glideFrame || glideLook !== focus.id) {
      applied = { ...DEFAULT_LOOK_PARAMS, ...(wearing.params ?? {}) };
      glideLook = focus.id;
    }
    glideTarget = target;
    if (!glideFrame) glideFrame = requestAnimationFrame(glideStep);
  }

  function glideStep() {
    glideFrame = 0;
    const target = glideTarget;
    if (!target || !wearing || wearing.id !== glideLook) { glideTarget = null; return; }
    let done = true;
    const next = { ...applied };
    for (const key of Object.keys(target) as LookParamKey[]) {
      const gap = target[key] - applied[key];
      if (Math.abs(gap) > 0.004) { next[key] = applied[key] + gap * 0.35; done = false; } else next[key] = target[key];
    }
    applied = next;
    project.applyLook(targets, wearing.id, wearing.paletteId, normalizeLookParams(next), { history: false });
    if (done) {
      glideTarget = null;
      scheduleHistorySnapshot(`look-params:${glideLook}`);
    } else {
      glideFrame = requestAnimationFrame(glideStep);
    }
  }

  $effect(() => () => { if (glideFrame) cancelAnimationFrame(glideFrame); });

  function resetParams() {
    lookTrayParams.update((all) => { const out = { ...all }; delete out[focus.id]; return out; });
    glideTo({ ...DEFAULT_LOOK_PARAMS });
  }

  function removeLook() {
    const count = project.clearLook(targets);
    message = count ? `Look removed from ${plural(count)}.` : 'These shapes have no Look.';
  }

  function dragLook(e: DragEvent, id: string) {
    if (!e.dataTransfer) return;
    const look = EDGE_LOOKS.find((item) => item.id === id)!;
    const tuned = $lookTrayParams[id];
    const payload: EdgeLookDragPayload = {
      lookId: id,
      paletteId: paletteChoice ?? look.palette,
      ...(tuned ? { params: tuned } : {}),
      ...(scope === 'selected' && selectedTargets.length ? { scope: 'pieces', layerIds: selectedTargets } : { scope: 'all' }),
    };
    e.dataTransfer.setData(EDGE_LOOK_DRAG_TYPE, JSON.stringify(payload));
    e.dataTransfer.setData('text/plain', look.name);
    e.dataTransfer.effectAllowed = 'copy';
  }

  // Keys 1-9 launch the first nine Looks while the tray is open.
  $effect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (!/^[1-9]$/.test(e.key)) return;
      const look = EDGE_LOOKS[Number(e.key) - 1];
      if (!look) return;
      e.preventDefault();
      pickLook(look.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  type Slider = { label: string; title: string; fmt: (v: number) => string };
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const SLIDERS: Record<Exclude<LookParamKey, 'beat'>, Slider> = {
    intensity: { label: 'Intensity', title: 'How hard it reacts to the beat', fmt: pct },
    speed: { label: 'Speed', title: 'How fast strokes and fills move', fmt: (v) => `${v.toFixed(2)}×` },
    width: { label: 'Line width', title: 'Stroke and line thickness', fmt: pct },
    glow: { label: 'Glow', title: 'Glow size', fmt: pct },
    spread: { label: 'Spread', title: 'How far the effect ripples from shape to shape', fmt: pct },
    size: { label: 'Size', title: 'Size of the pattern', fmt: pct },
    count: { label: 'Count', title: 'How many', fmt: pct },
    depth: { label: 'Depth', title: 'Depth of the shape', fmt: pct },
    flash: { label: 'Flash length', title: 'How long each strobe flash lasts', fmt: pct },
  };
  // What a setting means on a particular Look.
  const LOOK_LABELS: Record<string, Partial<Record<LookParamKey, string>>> = {
    'hypno-rings': { size: 'Ring width' },
    'laser-grid': { size: 'Grid spacing' },
    'halftone-breathe': { size: 'Dot size' },
    'stripe-sweep': { size: 'Stripe width' },
    'rush-hour': { size: 'Stripe width' },
    'mosaic-shimmer': { size: 'Tile size' },
    'marching-ants': { size: 'Dash length' },
    'comet-chase': { size: 'Tail length' },
    'twin-snakes': { size: 'Snake length', count: 'Snakes' },
    'echo-rings': { size: 'Echo gap', count: 'Echoes' },
    'zigzag': { size: 'Wavelength', depth: 'Height' },
    'wireframe-origami': { depth: 'Fold depth' },
    'electric-nodes': { size: 'Node size', depth: 'Arcs' },
  };
  const labelFor = (key: LookParamKey) => LOOK_LABELS[focus.id]?.[key] ?? SLIDERS[key as Exclude<LookParamKey, 'beat'>]?.label ?? key;
  const sliderKeys = $derived(shownKeys.filter((key): key is Exclude<LookParamKey, 'beat'> => key !== 'beat'));
  const beatLabel = (v: number) => (v === 0.25 ? '¼' : v === 0.5 ? '½' : String(v));
</script>

<div class="looks-tray" data-keep-layer-selection data-help-page="edge-effects" role="region" aria-label="Looks">
  <div class="tray-left">
    <div class="tray-title">
      <span>Looks</span>
      <button type="button" class="tray-close" aria-label="Close Looks" title="Close" onclick={() => looksTrayOpen.set(false)}>×</button>
    </div>
    <div class="seg" role="radiogroup" aria-label="Apply to">
      <button type="button" role="radio" aria-checked={scope === 'all'} class:on={scope === 'all'}
        onclick={() => (scopeChoice = 'all')}>All shapes {shapes.length}</button>
      <button type="button" role="radio" aria-checked={scope === 'selected'} class:on={scope === 'selected'}
        disabled={!selectedTargets.length} onclick={() => (scopeChoice = 'selected')}>Selected {selectedTargets.length}</button>
    </div>
    <div class="pals" role="radiogroup" aria-label="Colors">
      {#each LOOK_PALETTES as p (p.id)}
        <button type="button" role="radio" class="pal" class:on={palette === p.id} aria-checked={palette === p.id}
          title={p.name} aria-label={`${p.name} colors`} onclick={() => pickPalette(p.id)}>
          {#each p.colors as c, i (i)}<span style:background={css(c)}></span>{/each}
        </button>
      {/each}
    </div>
    <span class="tray-msg" role="status">{message || 'Click to dress the shapes, keys 1–9, or drag a card onto the Timeline.'}</span>
  </div>

  <div class="strip">
    {#each EDGE_LOOKS as look, i (look.id)}
      <button type="button" class="card" class:on={wearing?.id === look.id} class:focus={!wearing && focus.id === look.id}
        title={`${look.name}${i < 9 ? ` (${i + 1})` : ''}: ${look.blurb}`} aria-label={`Apply ${look.name}`} aria-pressed={wearing?.id === look.id} data-look-id={look.id}
        onclick={() => pickLook(look.id)} draggable="true" ondragstart={(e) => dragLook(e, look.id)}>
        <span class="thumb">
          <img src={thumb(look.id)} alt="" draggable="false" />
          {#if wearing?.id === look.id}<span class="live">LIVE</span>{/if}
          {#if $lookTrayParams[look.id]}<span class="tuned" title="Has its own settings">●</span>{/if}
        </span>
      </button>
    {/each}
  </div>

  <div class="params">
    <div class="params-head">
      <span class="params-name">{focus.name}</span>
      <small>{wearing?.id === focus.id ? `on ${plural(targets.length)}` : 'not playing'}</small>
    </div>
    {#each sliderKeys as key (key)}
      <label class="prm" title={SLIDERS[key].title}>
        <span>{labelFor(key)}</span>
        <input type="range" min={LOOK_PARAM_RANGES[key][0]} max={LOOK_PARAM_RANGES[key][1]} step="0.05" value={params[key]}
          oninput={(e) => setParam(key, Number((e.target as HTMLInputElement).value))} />
        <output>{SLIDERS[key].fmt(params[key])}</output>
      </label>
    {/each}
    {#if shownKeys.includes('beat')}
    <div class="beat" title="Beats between shapes in the chase">
      <span>Beat</span>
      <div class="seg" role="radiogroup" aria-label="Beat">
        {#each LOOK_BEAT_STEPS as v (v)}
          <button type="button" role="radio" aria-checked={Math.abs(params.beat - v) < 1e-6} class:on={Math.abs(params.beat - v) < 1e-6}
            onclick={() => setParam('beat', v)}>{beatLabel(v)}</button>
        {/each}
      </div>
    </div>
    {/if}
    <div class="prow">
      <button type="button" onclick={resetParams}>Reset</button>
      <button type="button" disabled={!targets.length} onclick={removeLook}>Remove look</button>
    </div>
  </div>
</div>

<style>
  .looks-tray {
    position: fixed; left: 0; right: 0; bottom: var(--ga-bottom-rail-offset, 74px); height: 224px; z-index: 90;
    display: grid; grid-template-columns: 220px minmax(0, 1fr) 300px;
    background: var(--ga-panel, #0a0a0c); border-top: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    color: var(--ga-ink-0, #f2ede4); font-size: var(--ga-text-control, 12px);
    animation: slideUp 0.2s ease-out;
  }
  @keyframes slideUp { from { transform: translateY(100%); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
  .tray-left { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border-right: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07)); min-height: 0; }
  .tray-title { display: flex; justify-content: space-between; align-items: center; font-size: var(--ga-text-eyebrow, 10px); font-weight: var(--ga-weight-control, 600); letter-spacing: 0.1em; text-transform: uppercase; color: var(--ga-ink-1, #ada9a2); }
  .tray-close { background: none; border: 0; color: var(--ga-ink-2, #89857e); font-size: 18px; line-height: 1; cursor: pointer; height: 20px; }
  .tray-close:hover { color: var(--ga-ink-0, #fff); }
  .seg { display: flex; padding: 2px; gap: 2px; box-sizing: border-box; background: var(--ga-slot, #060504); border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12)); border-radius: var(--ga-r-hard, 5px); }
  .seg button { flex: 1; height: 22px; padding: 0 6px; background: none; border: 0; border-radius: calc(var(--ga-r-hard, 5px) - 1px); color: var(--ga-ink-1, #b9bdc8); font: inherit; font-weight: var(--ga-weight-control, 600); cursor: pointer; white-space: nowrap; }
  .seg button:hover:not(.on):not(:disabled) { color: var(--ga-ink-0, #fff); }
  .seg button.on { background: var(--ga-selection-bg, #1f3170); color: var(--ga-selection-ink, #e0e8ff); box-shadow: inset 0 0 0 1px var(--ga-selection-line, #5278ff); }
  .seg button:disabled { opacity: 0.4; cursor: default; }
  .pals { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; }
  .pal { display: flex; height: 22px; box-sizing: border-box; padding: 3px; gap: 1px; border-radius: var(--ga-r-hard, 5px); border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12)); background: var(--ga-slot, #0b0b0f); cursor: pointer; }
  .pal span { flex: 1; border-radius: 2px; }
  .pal.on { border-color: var(--ga-selection-line, #5278ff); box-shadow: 0 0 0 1px var(--ga-selection-line, #5278ff); }
  .tray-msg { margin-top: auto; color: var(--ga-ink-2, #89857e); font-size: var(--ga-text-meta, 11px); line-height: 1.35; }
  /* Two rows that scroll sideways together. */
  .strip { display: grid; grid-auto-flow: column; grid-template-rows: repeat(2, minmax(0, 1fr)); grid-auto-columns: max-content; gap: 8px; overflow-x: auto; overflow-y: hidden; padding: 10px 12px; align-content: stretch; scrollbar-width: thin; }
  .card { display: block; height: 100%; min-height: 0; padding: 0; background: none; border: 0; color: inherit; cursor: pointer; font: inherit; }
  .thumb { position: relative; display: block; height: 100%; width: auto; aspect-ratio: 16 / 9; overflow: hidden; border-radius: var(--ga-r-tile, 6px); background: #000; border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12)); }
  .thumb img { position: absolute; left: 0; top: 0; height: 100%; width: 800%; max-width: none; animation: look-strip 1s steps(8) infinite; }
  .card:hover .thumb { border-color: var(--ga-line-3, rgba(255, 255, 255, 0.24)); }
  .card.focus .thumb { border-color: var(--ga-line-3, rgba(255, 255, 255, 0.4)); }
  .card.on .thumb { border-color: var(--ga-selection-line, #5278ff); box-shadow: 0 0 0 2px var(--ga-selection-line, #5278ff); }
  .live { position: absolute; top: 4px; left: 4px; padding: 1px 5px; border-radius: 3px; background: var(--ga-selection-line, #5278ff); color: #fff; font-size: 9px; font-weight: 700; letter-spacing: 0.06em; }
  .tuned { position: absolute; top: 2px; right: 5px; color: var(--ga-selection-line, #5278ff); font-size: 10px; }
  .params { display: flex; flex-direction: column; gap: 6px; padding: 10px 14px; border-left: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07)); min-height: 0; overflow-y: auto; }
  .params-head { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
  .params-name { font-size: var(--ga-text-title, 13px); font-weight: var(--ga-weight-title, 650); }
  .params-head small { color: var(--ga-ink-2, #89857e); font-size: var(--ga-text-meta, 11px); }
  .prm { display: grid; grid-template-columns: 64px 1fr 40px; align-items: center; gap: 8px; color: var(--ga-ink-1, #ada9a2); }
  .prm input { width: 100%; accent-color: var(--ga-selection-line, #5278ff); }
  .prm output { text-align: right; color: var(--ga-ink-0, #f2ede4); font-variant-numeric: tabular-nums; }
  .beat { display: grid; grid-template-columns: 64px 1fr; align-items: center; gap: 8px; color: var(--ga-ink-1, #ada9a2); }
  .prow { display: flex; gap: 6px; }
  .prow button { flex: 1; height: 24px; border-radius: var(--ga-r-hard, 5px); border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12)); background: var(--ga-card, #16140f); color: var(--ga-ink-1, #ada9a2); font: inherit; font-weight: var(--ga-weight-control, 600); cursor: pointer; }
  .prow button:hover:not(:disabled) { color: var(--ga-ink-0, #fff); border-color: var(--ga-line-3, rgba(255, 255, 255, 0.24)); }
  .prow button:disabled { opacity: 0.4; cursor: default; }
  @keyframes look-strip { to { transform: translateX(-100%); } }
  @media (prefers-reduced-motion: reduce) { .thumb img, .looks-tray { animation: none; } }
</style>
