<script lang="ts">
  /**
   * The Show Pad on screen: one stage screen of bound controls (showpad/
   * showPad.ts). Play mode presses, slides and reads; Edit mode moves items
   * on the grid, adds them and binds each to anything the app can be
   * controlled by (Audio Lab's controls, the VJ decks, the cue list).
   */
  import { onDestroy, onMount } from 'svelte';
  import { get } from 'svelte/store';
  import {
    addPadItem, createShowPad, deleteShowPad, pressPadItem, releaseHeldPadItems, removePadItem, renameShowPad, setPadValue, setPadXY,
    showPadEditing, showPadOpen, showPads, updatePadItem,
  } from '../../showpad/showPadStore';
  import { SHOW_PAD_COLORS, clampToPad, valueAlong, type ShowPadColor, type ShowPadItem, type ShowPadKind } from '../../showpad/showPad';
  import { studioControl, studioControls, studioControlsVersion } from '../../music/studioControls';
  import { controlPathExamples } from '../../control/controlPaths';
  import { signalProvider, signalProviders, sourceReader, splitSourceId } from '../../control/signalBus';
  import { installSignalSources } from '../../control/signalBusSources';
  import { musicStudio } from '../../music/musicStudioStore';
  import { playSong, songPlayback } from '../../music/songRuntime';
  import { abletonBridge } from '../../ableton/abletonBridge';

  const pad = $derived($showPads.find((p) => p.id === $showPadOpen) ?? null);
  let selected = $state<string | null>(null);
  const item = $derived(pad?.items.find((it) => it.id === selected) ?? null);
  const editing = $derived($showPadEditing);

  // Values a fader, knob or XY shows: read from the control when it can say, else where it was last put.
  let values = $state<Record<string, number>>({});
  let xy = $state<Record<string, [number, number]>>({});
  let meters = $state<Record<string, number>>({});

  function readPath(path: string): number | null {
    if (!path.startsWith('studio:')) return null;
    const c = studioControl(path.slice(7));
    return c?.read ? c.read() : null;
  }

  // Meters and readable controls, at the display rate.
  let raf = 0;
  const releases: Array<() => void> = [];
  function frame() {
    if (pad) {
      const nextMeters: Record<string, number> = {};
      for (const it of pad.items) {
        if (it.kind === 'meter') nextMeters[it.id] = Math.max(0, Math.min(1, sourceReader(it.signal)() || 0));
        else if ((it.kind === 'fader' || it.kind === 'knob') && !dragging) {
          const v = readPath(it.path);
          if (v !== null && Math.abs((values[it.id] ?? -1) - v) > 0.002) values[it.id] = v;
        }
      }
      // Only a meter that moved visibly updates the page.
      if (Object.keys(nextMeters).length !== Object.keys(meters).length || Object.entries(nextMeters).some(([k, v]) => Math.abs((meters[k] ?? -1) - v) > 0.002)) meters = nextMeters;
    }
    raf = pad ? requestAnimationFrame(frame) : 0;
  }

  onMount(() => {
    installSignalSources();
  });
  // Meters and knobs are read only while a pad is open: nothing runs at the display rate otherwise.
  $effect(() => {
    if (!pad || raf) return;
    raf = requestAnimationFrame(frame);
  });
  onDestroy(() => {
    releaseHeldPadItems();
    cancelAnimationFrame(raf);
    for (const r of releases.splice(0)) r();
  });

  // Meters read their providers only while retained (onsets run only then).
  let retainedKey = '';
  $effect(() => {
    const prefixes = [...new Set((pad?.items ?? []).filter((it) => it.kind === 'meter').map((it) => splitSourceId((it as { signal: string }).signal)?.prefix).filter(Boolean))];
    const key = prefixes.join(',');
    if (key === retainedKey) return;
    retainedKey = key;
    for (const r of releases.splice(0)) r();
    for (const p of prefixes) {
      const release = signalProvider(p as never)?.retain?.();
      if (release) releases.push(release);
    }
  });

  // ── Playing ──
  let dragging: string | null = null;

  function down(e: PointerEvent, it: ShowPadItem) {
    if (editing) {
      startMove(e, it);
      return;
    }
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    if (it.kind === 'button' || it.kind === 'pad') pressPadItem(it, true);
    else if (it.kind === 'fader' || it.kind === 'knob' || it.kind === 'xy') {
      dragging = it.id;
      slide(e, it);
    }
  }

  function move(e: PointerEvent, it: ShowPadItem) {
    if (editing) return moveDrag(e);
    if (dragging === it.id) slide(e, it);
  }

  function up(e: PointerEvent, it: ShowPadItem) {
    if (editing) return endMove();
    if (it.kind === 'button' || it.kind === 'pad') pressPadItem(it, false);
    dragging = null;
  }

  function slide(e: PointerEvent, it: ShowPadItem) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    if (it.kind === 'xy') {
      const x = valueAlong(e.clientX - r.left, r.width, false);
      const y = valueAlong(e.clientY - r.top, r.height, true);
      xy[it.id] = [x, y];
      setPadXY(it, x, y);
      return;
    }
    const vertical = it.kind === 'knob' || it.h > it.w;
    const v = vertical ? valueAlong(e.clientY - r.top, r.height, true) : valueAlong(e.clientX - r.left, r.width, false);
    values[it.id] = v;
    setPadValue(it, v);
  }

  // ── Editing: move by dragging, snapped to cells ──
  let gridEl = $state<HTMLDivElement | null>(null);
  let moving: { id: string; startX: number; startY: number; x: number; y: number; dx: number; dy: number } | null = null;
  let ghost = $state<{ id: string; x: number; y: number } | null>(null);

  function cellSize() {
    const r = gridEl!.getBoundingClientRect();
    return { w: r.width / pad!.columns, h: r.height / pad!.rows };
  }
  function startMove(e: PointerEvent, it: ShowPadItem) {
    selected = it.id;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    moving = { id: it.id, startX: e.clientX, startY: e.clientY, x: it.x, y: it.y, dx: 0, dy: 0 };
  }
  function moveDrag(e: PointerEvent) {
    if (!moving || !pad) return;
    const c = cellSize();
    const dx = Math.round((e.clientX - moving.startX) / c.w);
    const dy = Math.round((e.clientY - moving.startY) / c.h);
    const it = pad.items.find((i) => i.id === moving!.id);
    ghost = { id: moving.id, ...clampToPad(moving.x + dx, moving.y + dy, it?.w ?? 1, it?.h ?? 1, pad.columns, pad.rows) };
  }
  function endMove() {
    if (moving && ghost && pad && (ghost.x !== moving.x || ghost.y !== moving.y)) updatePadItem(pad.id, moving.id, { x: ghost.x, y: ghost.y });
    moving = null;
    ghost = null;
  }

  // ── Adding and binding ──
  const controls = $derived.by(() => {
    void $studioControlsVersion;
    return studioControls().map((c) => ({ path: `studio:${c.id}`, label: `${c.group} · ${c.label}`, kind: c.kind }));
  });
  const vjPaths = controlPathExamples(false);
  const signals = $derived(signalProviders().flatMap((p) => (p.list?.() ?? []).map((s) => ({ id: s.id as string, label: `${p.label} · ${s.label}` }))));

  function firstPath(kind: ShowPadKind): string {
    const wantValue = kind === 'fader' || kind === 'knob' || kind === 'xy';
    return controls.find((c) => (c.kind === 'value') === wantValue)?.path ?? (wantValue ? 'vj:crossfader:value' : 'show:go');
  }

  function add(kind: ShowPadKind) {
    if (!pad) return;
    const size = kind === 'section-bar' ? { w: Math.min(pad.columns, 6), h: 1 } : kind === 'fader' ? { w: 1, h: 3 } : kind === 'xy' ? { w: 2, h: 2 } : kind === 'meter' ? { w: 2, h: 1 } : { w: 1, h: 1 };
    const raw: Record<string, unknown> = { kind, ...size, label: KIND_LABELS[kind], color: 'ink' };
    if (kind === 'xy') Object.assign(raw, { pathX: firstPath('xy'), pathY: firstPath('xy') });
    else if (kind === 'meter') raw.signal = 'onset:kick';
    else if (kind === 'section-bar') raw.source = 'song';
    else raw.path = firstPath(kind);
    const r = addPadItem(pad.id, raw as never);
    if (r.id) selected = r.id;
    else note = r.problems[0] ?? '';
  }

  let note = $state('');
  function patch(p: Partial<ShowPadItem>) {
    if (!pad || !item) return;
    const r = updatePadItem(pad.id, item.id, p);
    note = r.problems[0] ?? '';
  }

  const KIND_LABELS: Record<ShowPadKind, string> = { 'section-bar': 'Sections', button: 'Button', pad: 'Pad', fader: 'Fader', knob: 'Knob', xy: 'XY pad', meter: 'Meter' };
  const COLOR_LABELS: Record<ShowPadColor, string> = { coral: 'Coral', blue: 'Blue', green: 'Green', amber: 'Amber', violet: 'Violet', ink: 'Grey' };

  // Section bars.
  const song = $derived($musicStudio.songs.find((x) => x.id === $musicStudio.currentSongId) ?? null);

  function close() {
    releaseHeldPadItems();
    showPadOpen.set(null);
    showPadEditing.set(false);
  }
  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && get(showPadOpen)) close();
  }
</script>

<svelte:window onkeydown={onKey} />

{#if pad}
  <div class="show-pad" role="dialog" aria-label="Show Pad {pad.name}">
    <header>
      <select class="pick" value={pad.id} onchange={(e) => showPadOpen.set(e.currentTarget.value)} aria-label="Show Pad">
        {#each $showPads as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
      </select>
      {#if editing}
        <input class="name" type="text" value={pad.name} maxlength="48" aria-label="Show Pad name" onchange={(e) => renameShowPad(pad.id, e.currentTarget.value)} />
      {/if}
      <span class="spacer"></span>
      {#if editing}
        <span class="add-label">Add</span>
        {#each Object.entries(KIND_LABELS) as [k, label] (k)}
          <button class="btn" onclick={() => add(k as ShowPadKind)}>{label}</button>
        {/each}
      {/if}
      <button class="btn" class:on={editing} aria-pressed={editing} onclick={() => { releaseHeldPadItems(); dragging = null; showPadEditing.set(!editing); selected = null; }}>{editing ? 'Done' : 'Edit'}</button>
      <button class="btn" onclick={() => showPadOpen.set(createShowPad())} title="A new pad, laid out as a gig cockpit to start from">New</button>
      <button class="btn close" onclick={close} aria-label="Close the Show Pad">✕</button>
    </header>

    <div class="body">
      <div class="grid" class:editing bind:this={gridEl} style="grid-template-columns: repeat({pad.columns}, minmax(0, 1fr)); grid-template-rows: repeat({pad.rows}, minmax(0, 1fr));">
        {#if editing}
          {#each { length: pad.columns * pad.rows } as _, cell (cell)}
            <span class="cell" style="grid-column: {(cell % pad.columns) + 1}; grid-row: {Math.floor(cell / pad.columns) + 1}"></span>
          {/each}
        {/if}
        {#each pad.items as it (it.id)}
          {@const at = ghost?.id === it.id ? ghost : it}
          <div
            class="item {it.kind} c-{it.color}"
            class:selected={editing && selected === it.id}
            style="grid-column: {at.x + 1} / span {it.w}; grid-row: {at.y + 1} / span {it.h}"
            role={it.kind === 'button' || it.kind === 'pad' ? 'button' : it.kind === 'meter' || it.kind === 'section-bar' ? 'group' : 'slider'}
            aria-label={it.label || KIND_LABELS[it.kind]}
            aria-valuenow={it.kind === 'fader' || it.kind === 'knob' ? Math.round((values[it.id] ?? 0) * 100) : undefined}
            tabindex="0"
            onpointerdown={(e) => it.kind !== 'section-bar' || editing ? down(e, it) : undefined}
            onpointermove={(e) => move(e, it)}
            onpointerup={(e) => up(e, it)}
            onpointercancel={(e) => up(e, it)}
          >
            {#if it.kind === 'button' || it.kind === 'pad'}
              <span class="label">{it.label}</span>
              {#if it.kind === 'pad'}<span class="hint">Hold</span>{/if}
            {:else if it.kind === 'fader'}
              {@const v = values[it.id] ?? 0}
              <span class="track" class:vertical={it.h > it.w}><span class="fill" style={it.h > it.w ? `height:${v * 100}%` : `width:${v * 100}%`}></span></span>
              <span class="label small">{it.label}<em>{Math.round(v * 100)}%</em></span>
            {:else if it.kind === 'knob'}
              {@const v = values[it.id] ?? 0}
              <svg class="dial" viewBox="0 0 40 40" aria-hidden="true">
                <circle cx="20" cy="20" r="15" class="ring" />
                <path class="arc" d="M {20 + 15 * Math.cos(Math.PI * 0.75)} {20 + 15 * Math.sin(Math.PI * 0.75)} A 15 15 0 {v * 1.5 * Math.PI > Math.PI ? 1 : 0} 1 {20 + 15 * Math.cos(Math.PI * 0.75 + v * 1.5 * Math.PI)} {20 + 15 * Math.sin(Math.PI * 0.75 + v * 1.5 * Math.PI)}" />
              </svg>
              <span class="label small">{it.label}<em>{Math.round(v * 100)}%</em></span>
            {:else if it.kind === 'xy'}
              {@const p = xy[it.id] ?? [0.5, 0.5]}
              <span class="dot" style="left: {p[0] * 100}%; top: {(1 - p[1]) * 100}%"></span>
              <span class="label small corner">{it.label}</span>
            {:else if it.kind === 'meter'}
              <span class="label small">{it.label}</span>
              <span class="level"><span class="fill" style="transform: scaleX({meters[it.id] ?? 0})"></span></span>
            {:else if it.kind === 'section-bar'}
              <div class="sections">
                {#if it.source === 'song'}
                  {#each song?.grid?.sections ?? [] as section, i (i)}
                    <button class="section" class:on={$songPlayback?.songId === song?.id && $songPlayback?.index === i} disabled={editing} onclick={() => playSong(i)}>{section.name || `Section ${i + 1}`}</button>
                  {:else}
                    <span class="empty">{song ? 'This song has no sections' : 'No song up in Audio Lab'}</span>
                  {/each}
                {:else}
                  {#each $abletonBridge.scenes as scene, i (i)}
                    <button class="section" class:on={scene.queued} disabled={editing || !$abletonBridge.connected} onclick={() => abletonBridge.launchScene(i)}>{scene.name || `Scene ${i + 1}`}</button>
                  {:else}
                    <span class="empty">No scenes from Live</span>
                  {/each}
                {/if}
              </div>
            {/if}
          </div>
        {/each}
      </div>

      {#if editing}
        <aside class="inspector" aria-label="Item settings">
          {#if item}
            <div class="row"><span class="k">Kind</span><span class="v">{KIND_LABELS[item.kind]}</span></div>
            <label class="row"><span class="k">Label</span><input type="text" value={item.label} maxlength="32" onchange={(e) => patch({ label: e.currentTarget.value })} /></label>
            <label class="row"><span class="k">Colour</span>
              <select value={item.color} onchange={(e) => patch({ color: e.currentTarget.value as ShowPadColor })}>
                {#each SHOW_PAD_COLORS as c (c)}<option value={c}>{COLOR_LABELS[c]}</option>{/each}
              </select>
            </label>
            {#if item.kind === 'button' || item.kind === 'pad' || item.kind === 'fader' || item.kind === 'knob'}
              {@render bind('Controls', item.path, (path) => patch({ path } as never), item.kind === 'fader' || item.kind === 'knob')}
            {:else if item.kind === 'xy'}
              {@render bind('Across', item.pathX, (pathX) => patch({ pathX } as never), true)}
              {@render bind('Up', item.pathY, (pathY) => patch({ pathY } as never), true)}
            {:else if item.kind === 'meter'}
              <label class="row"><span class="k">Signal</span>
                <select value={item.signal} onchange={(e) => patch({ signal: e.currentTarget.value } as never)}>
                  {#each signals as s (s.id)}<option value={s.id}>{s.label}</option>{/each}
                </select>
              </label>
            {:else if item.kind === 'section-bar'}
              <label class="row"><span class="k">Sections of</span>
                <select value={item.source} onchange={(e) => patch({ source: e.currentTarget.value } as never)}>
                  <option value="song">Audio Lab's song</option>
                  <option value="live-scenes">Live's scenes</option>
                </select>
              </label>
            {/if}
            <label class="row"><span class="k">Width</span><input type="number" min="1" max={pad.columns} value={item.w} onchange={(e) => patch({ w: Number(e.currentTarget.value) })} /></label>
            <label class="row"><span class="k">Height</span><input type="number" min="1" max={pad.rows} value={item.h} onchange={(e) => patch({ h: Number(e.currentTarget.value) })} /></label>
            <div class="row"><span class="k"></span><button class="btn danger" onclick={() => { removePadItem(pad.id, item.id); selected = null; }}>Remove</button></div>
          {:else}
            <p class="muted">Pick an item to set what it controls, or add one. Drag items to move them.</p>
            <div class="row"><span class="k"></span><button class="btn danger" onclick={() => deleteShowPad(pad.id)}>Delete this pad</button></div>
          {/if}
          {#if note}<p class="note" role="alert">{note}</p>{/if}
        </aside>
      {/if}
    </div>
  </div>
{/if}

{#snippet bind(title: string, value: string, set: (path: string) => void, wantValue: boolean)}
  <label class="row"><span class="k">{title}</span>
    <select {value} onchange={(e) => set(e.currentTarget.value)}>
      {#if !controls.some((c) => c.path === value) && !vjPaths.some((p) => p.path === value)}<option {value}>{value}</option>{/if}
      <optgroup label="Audio Lab">
        {#each controls.filter((c) => (c.kind === 'value') === wantValue) as c (c.path)}<option value={c.path}>{c.label}</option>{/each}
      </optgroup>
      <optgroup label="Decks and show">
        {#each vjPaths as p (p.path)}<option value={p.path}>{p.label}</option>{/each}
      </optgroup>
    </select>
  </label>
{/snippet}

<style>
  .show-pad {
    position: fixed;
    inset: 0;
    z-index: 9000;
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 14px 18px 18px;
    background: var(--ga-panel, #0b0d11);
    color: var(--ga-ink-0, #eef0f4);
    font-family: var(--ga-font-ui, inherit);
  }
  header { display: flex; align-items: center; gap: 8px; min-height: 32px; }
  .spacer { flex: 1; }
  .pick { min-width: 160px; }
  .name { width: 180px; }
  .add-label { font-size: var(--ga-text-meta, 11px); color: var(--ga-ink-2, #8a909b); margin-right: 2px; }
  .btn {
    height: 28px;
    padding: 0 12px;
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 4px);
    background: var(--ga-card, #13161c);
    color: var(--ga-ink-1, #c4c9d2);
    font: inherit;
    font-size: var(--ga-text-control, 12px);
    cursor: pointer;
  }
  .btn:hover { color: var(--ga-ink-0, #eef0f4); border-color: var(--ga-line-3, rgba(255, 255, 255, 0.2)); }
  .btn.on { border-color: var(--ga-coral, #ff6f5e); color: var(--ga-coral, #ff6f5e); }
  .btn.close { width: 28px; padding: 0; }
  .btn.danger:hover { border-color: var(--ga-danger, #ff6b6b); color: var(--ga-danger, #ff6b6b); }
  .body { flex: 1; min-height: 0; display: flex; gap: 14px; }
  .grid { flex: 1; min-width: 0; display: grid; gap: 8px; position: relative; }
  .cell { border: 1px dashed var(--ga-line, rgba(255, 255, 255, 0.07)); border-radius: var(--ga-r-hard, 4px); pointer-events: none; }
  .item {
    --c: var(--ga-ink-2, #8a909b);
    position: relative;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 8px;
    border: 1px solid color-mix(in srgb, var(--c) 45%, transparent);
    border-radius: var(--ga-r-soft, 8px);
    background: color-mix(in srgb, var(--c) 10%, var(--ga-card, #13161c));
    touch-action: none;
    user-select: none;
    cursor: pointer;
    overflow: hidden;
  }
  .c-coral { --c: var(--ga-coral, #ff6f5e); }
  .c-blue { --c: var(--ga-selection-line, #7aa7ff); }
  .c-green { --c: var(--ga-green, #46d18a); }
  .c-amber { --c: #f2b84b; }
  .c-violet { --c: var(--ga-violet, #9b87f5); }
  .c-ink { --c: var(--ga-ink-2, #8a909b); }
  .item.button:active, .item.pad:active { background: color-mix(in srgb, var(--c) 55%, var(--ga-card, #13161c)); color: var(--ga-panel, #0b0d11); }
  .grid.editing .item { cursor: grab; }
  .item.selected { outline: 2px solid var(--ga-coral, #ff6f5e); outline-offset: 2px; }
  .label { font-size: 15px; font-weight: 650; text-align: center; line-height: 1.2; }
  .label.small { font-size: var(--ga-text-control, 12px); font-weight: 600; display: flex; gap: 8px; align-items: baseline; }
  .label em { font-style: normal; color: var(--ga-ink-2, #8a909b); font-variant-numeric: tabular-nums; }
  .label.corner { position: absolute; left: 10px; top: 8px; }
  .hint { font-size: 10px; color: var(--ga-ink-2, #8a909b); }
  .track { position: relative; flex: 1; width: 100%; max-height: 14px; border-radius: 3px; background: var(--ga-slot, #050607); overflow: hidden; }
  .track.vertical { width: 18px; max-height: none; }
  .track .fill { position: absolute; left: 0; bottom: 0; height: 100%; background: var(--c); }
  .track.vertical .fill { width: 100%; }
  .dial { width: 56px; height: 56px; max-width: 100%; max-height: 70%; }
  .dial .ring { fill: none; stroke: var(--ga-slot, #050607); stroke-width: 4; }
  .dial .arc { fill: none; stroke: var(--c); stroke-width: 4; stroke-linecap: round; }
  .item.xy { background: color-mix(in srgb, var(--c) 6%, var(--ga-slot, #050607)); cursor: crosshair; }
  .dot { position: absolute; width: 18px; height: 18px; margin: -9px 0 0 -9px; border-radius: 50%; background: var(--c); box-shadow: 0 0 12px var(--c); pointer-events: none; }
  .level { width: 100%; height: 10px; border-radius: 3px; background: var(--ga-slot, #050607); overflow: hidden; }
  .level .fill { display: block; height: 100%; background: var(--c); transform-origin: left center; will-change: transform; }
  .item.section-bar { align-items: stretch; padding: 6px; cursor: default; }
  .sections { display: flex; gap: 6px; height: 100%; }
  .section { flex: 1; min-width: 0; border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12)); border-radius: var(--ga-r-hard, 4px); background: var(--ga-card, #13161c); color: var(--ga-ink-0, #eef0f4); font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .section.on { background: var(--c); color: var(--ga-panel, #0b0d11); border-color: var(--c); }
  .section:disabled { cursor: default; }
  .empty { align-self: center; margin: 0 auto; font-size: var(--ga-text-meta, 11px); color: var(--ga-ink-2, #8a909b); }
  .inspector { flex: 0 0 280px; display: flex; flex-direction: column; gap: 8px; padding: 4px 2px; border-left: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07)); padding-left: 14px; }
  .row { display: grid; grid-template-columns: 82px minmax(0, 1fr); align-items: center; gap: 10px; }
  .k { font-size: var(--ga-text-meta, 11px); color: var(--ga-ink-2, #8a909b); }
  .row select, .row input { min-width: 0; width: 100%; }
  .muted, .note { margin: 0; font-size: var(--ga-text-meta, 11px); color: var(--ga-ink-2, #8a909b); line-height: 1.4; }
  .note { color: var(--ga-danger, #ff6b6b); }
</style>
