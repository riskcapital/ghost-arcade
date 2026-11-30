<script lang="ts">
  /**
   * Rig setup: two steps from nothing to every output live.
   *
   *  1. Room: pick the rig from pictures. Blended projector rooms take an
   *     overlap; every room takes an output size. The project size, master
   *     canvas, crops and seam blends are all set from it at once.
   *  2. Displays: the connected displays drawn where the OS has them. This
   *     computer's own screen runs the editor and is never an output.
   *     Identify flashes big numbers on the others before anything opens;
   *     Screens are handed out left to right and can go to a display,
   *     Syphon / Spout or NDI. No display is used twice across the Screens,
   *     the Preview monitor, Stage Sim and Map Sim.
   *
   * Opened on step 2 (Reassign…), it re-routes the existing Screens only.
   */
  import { onMount } from 'svelte';
  import { get } from 'svelte/store';
  import { isMac, getTextureShareLabel, getNdiBridge } from '$lib/bridge';
  import { settings } from '../stores/settings';
  import { screens } from '../stores/screens';
  import { screenSetups } from '../stores/screenSetups';
  import { resolveStoredDisplay, type DisplayInfo, type SurfaceTarget } from '../output/displayAssignment';
  import {
    RIG_ROOMS, DEFAULT_OVERLAP, OVERLAP_CHOICES, OUTPUT_SIZES,
    buildRigGeometry, rigOutputCount, rigRoom, type RigRoom, type RigRoomId,
  } from '../outputs/rigLayouts';
  import {
    autoAssignDisplays, controlDisplay, displayConflicts, displayMapLayout, displayNumber,
    displayPixels, outputDisplays, shortDisplayName,
  } from '../outputs/displayMap';
  import { applyRigGeometry, applyRigRouting, saveVenueRig, type RigAssignment, type RigTransport } from '../outputs/rigApply';
  import { connectedDisplays, refreshConnectedDisplays } from '../outputs/outputsActions';
  import { goLive, identifyDisplays, rigSetupOpen, rigSetupStep } from '../outputs/outputsLive';
  import { readPreviewMonitorChoice, writePreviewMonitorChoice } from '../output/previewMonitorChoice';

  const tsLabel = getTextureShareLabel();
  const thisComputer = isMac ? 'This Mac' : 'This PC';

  // ─── Step 1 ─────────────────────────────────────────────────────────
  let step = $state<1 | 2>(get(rigSetupStep));
  /** Step 2 was reached from step 1: applying replaces the Screens. */
  let fromRoom = $state(get(rigSetupStep) === 1);
  const existing = get(screens);
  let roomId = $state<RigRoomId>(guessRoom());
  let overlaps = $state<Record<string, number>>({ 'blend-2': DEFAULT_OVERLAP, 'blend-3': DEFAULT_OVERLAP });
  let sizeIndex = $state(0);

  function guessRoom(): RigRoomId {
    const n = existing.length;
    if (n === 2) return existing.some((s) => s.edgeBlendRight > 0 || s.edgeBlendLeft > 0) ? 'blend-2' : 'wall-2';
    if (n === 3) return existing.some((s) => s.edgeBlendRight > 0 || s.edgeBlendLeft > 0) ? 'blend-3' : 'center-wings';
    if (n === 4) return 'grid-2x2';
    return 'single';
  }

  const room = $derived(rigRoom(roomId));
  const overlap = $derived(room.blended ? overlaps[room.id] ?? DEFAULT_OVERLAP : 0);
  const size = $derived(OUTPUT_SIZES[sizeIndex]!);
  const geometry = $derived(buildRigGeometry(room, { outputWidth: size.width, outputHeight: size.height, overlap }));

  function pickOverlap(id: RigRoomId, value: number, e: Event) {
    e.stopPropagation();
    overlaps = { ...overlaps, [id]: value };
    roomId = id;
  }

  /** Card silhouette: the outputs drawn in a 180×90 box, overlaps hatched. */
  function silhouette(r: RigRoom) {
    const box = { w: 180, h: 90 };
    if (r.id === 'stage-monitor') return { rects: [{ x: 40, y: 22, w: 96, h: 54 }, { x: 146, y: 50, w: 28, h: 18, dim: true }], hatches: [] };
    if (r.id === 'center-wings') return { rects: [{ x: 14, y: 32, w: 38, h: 30 }, { x: 56, y: 20, w: 68, h: 46 }, { x: 128, y: 32, w: 38, h: 30 }], hatches: [] };
    if (r.id === 'led-processor') {
      const rects = [{ x: 40, y: 18, w: 120, h: 44 }];
      return { rects, hatches: [], lines: Array.from({ length: 7 }, (_, i) => 40 + (i + 1) * 15), processor: true };
    }
    const g = buildRigGeometry(r, { outputWidth: 16, outputHeight: 9, overlap: r.blended ? 0.15 : 0 });
    const maxW = r.cols === 1 ? 82 : r.rows > 1 ? 78 : 156;
    const scale = Math.min(maxW / g.canvasWidth, (box.h - 30) / g.canvasHeight);
    const w = g.canvasWidth * scale;
    const h = g.canvasHeight * scale;
    const ox = (box.w - w) / 2;
    const oy = (box.h - h) / 2;
    const rects = g.screens.map((s) => ({ x: ox + s.cropX * w, y: oy + s.cropY * h, w: s.cropW * w, h: s.cropH * h }));
    const hatches = r.blended ? g.screens.slice(1).map((s, i) => {
      const prev = g.screens[i]!;
      return { x: ox + s.cropX * w, y: oy, w: (prev.cropX + prev.cropW - s.cropX) * w, h };
    }) : [];
    return { rects: r.rows > 1 ? rects.map((q) => ({ ...q, w: q.w - 1.5, h: q.h - 1.5 })) : rects.map((q, i) => (r.blended ? q : { ...q, w: q.w - (i < rects.length - 1 ? 1.5 : 0) })), hatches };
  }

  // ─── Step 2 ─────────────────────────────────────────────────────────
  let displays = $derived($connectedDisplays);
  const control = $derived(controlDisplay(displays));
  const outputs = $derived(outputDisplays(displays));

  type Row = { name: string; transport: RigTransport; displayId: number | null };
  let rows = $state<Row[]>([]);
  let rigName = $state(get(screenSetups).defaultSetup?.name ?? '');
  let ndiAvailable = $state(false);

  /** Screens step 2 routes: the room's, or the current ones. */
  function seedRows() {
    if (fromRoom) {
      const auto = autoAssignDisplays(geometry.screens.length, displays);
      rows = geometry.screens.map((g, i) => {
        const keep = existing[i];
        const keepTransport: RigTransport | null = keep && (keep.targetType ?? 'sender') !== 'display'
          ? (keep.outputType === 'ndi' ? 'ndi' : 'texshare') : null;
        return { name: g.name, transport: keepTransport ?? 'display', displayId: keepTransport ? null : auto[i] ?? null };
      });
      if (!rigName) rigName = room.title;
    } else {
      const auto = autoAssignDisplays(existing.length, displays);
      rows = existing.map((s, i) => {
        const transport: RigTransport = (s.targetType ?? 'sender') === 'display' ? 'display' : s.outputType === 'ndi' ? 'ndi' : 'texshare';
        const resolved = resolveStoredDisplay(displays, s.displayId ?? null, s.displayFingerprint ?? null);
        return { name: s.name, transport, displayId: transport === 'display' ? resolved?.id ?? auto[i] ?? null : null };
      });
    }
  }

  function autoLeftToRight() {
    const auto = autoAssignDisplays(rows.length, displays);
    let next = 0;
    rows = rows.map((r) => (r.transport === 'display' ? { ...r, displayId: auto[next++] ?? null } : r));
  }

  function setTransport(i: number, transport: RigTransport) {
    rows = rows.map((r, j) => (j === i ? { ...r, transport, displayId: transport === 'display' ? r.displayId : null } : r));
  }
  function setDisplay(i: number, value: string) {
    const id = value === '' ? null : Number(value);
    rows = rows.map((r, j) => (j === i ? { ...r, displayId: id } : r));
  }

  /** Drag a Screen tag from one display onto another: the two swap. */
  let dragFrom = $state<number | null>(null);
  function dropOn(displayId: number) {
    if (dragFrom === null) return;
    const from = rows.findIndex((r) => r.transport === 'display' && r.displayId === dragFrom);
    const to = rows.findIndex((r) => r.transport === 'display' && r.displayId === displayId);
    rows = rows.map((r, i) => (i === from ? { ...r, displayId } : i === to ? { ...r, displayId: dragFrom } : r));
    dragFrom = null;
  }

  function positionWord(id: number): string {
    const n = displayNumber(displays, id);
    if (outputs.length < 2 || n === 0) return '';
    if (n === 1) return 'left';
    if (n === outputs.length) return 'right';
    return outputs.length === 3 ? 'center' : '';
  }
  function optionLabel(d: DisplayInfo): string {
    const make = shortDisplayName(d);
    const pos = positionWord(d.id);
    return [`Display ${displayNumber(displays, d.id)}`, make, pos].filter(Boolean).join(' · ');
  }
  function hz(d: DisplayInfo): string {
    return typeof d.refreshRate === 'number' && d.refreshRate > 0 ? ` · ${Math.round(d.refreshRate)} Hz` : '';
  }
  function screenOn(displayId: number): number {
    return rows.findIndex((r) => r.transport === 'display' && r.displayId === displayId);
  }

  // Also on this rig: Preview monitor, Stage Sim, Map Sim.
  let previewMonitorId = $state<number | null>(null);
  let stageSim = $state<SurfaceTarget>(get(settings).output.displayAssignments?.stageSim ?? null);
  let mapSim = $state<SurfaceTarget>(get(settings).output.displayAssignments?.mapSim ?? null);

  const conflicts = $derived(displayConflicts([
    ...rows.map((r) => ({ who: r.name, displayId: r.transport === 'display' ? r.displayId : null })),
    { who: 'Preview monitor', displayId: previewMonitorId !== null && previewMonitorId !== control?.id ? previewMonitorId : null },
    { who: 'Stage Sim', displayId: typeof stageSim === 'number' ? stageSim : null },
    { who: 'Map Sim', displayId: typeof mapSim === 'number' ? mapSim : null },
  ]));
  const liveCount = $derived(rows.filter((r) => r.transport === 'display' && r.displayId !== null).length);
  const canvasLabel = $derived(fromRoom
    ? `${geometry.canvasWidth} × ${geometry.canvasHeight}`
    : `${$settings.output.masterCanvasWidth} × ${$settings.output.masterCanvasHeight}`);

  const mapBox = { width: 720, height: 440, padding: 28 };
  const layout = $derived(displayMapLayout(displays, mapBox));

  async function refresh() {
    await refreshConnectedDisplays();
  }

  async function goToDisplays() {
    await refresh();
    seedRows();
    step = 2;
  }

  onMount(() => {
    void refresh().then(() => {
      if (step === 2) seedRows();
      const choice = readPreviewMonitorChoice(get(connectedDisplays));
      previewMonitorId = choice ?? controlDisplay(get(connectedDisplays))?.id ?? null;
    });
    void getNdiBridge()?.outputStatus?.().then((r: any) => { ndiAvailable = !!r?.available; }).catch(() => {});
  });

  function close() {
    rigSetupOpen.set(false);
    rigSetupStep.set(1);
  }

  function apply() {
    const assignments: RigAssignment[] = rows.map((r) => ({ transport: r.transport, displayId: r.displayId }));
    if (fromRoom) applyRigGeometry(geometry, assignments, displays);
    else applyRigRouting(assignments, displays);
    settings.setDisplayAssignment('stageSim', stageSim);
    settings.setDisplayAssignment('mapSim', mapSim);
    const pm = displays.find((d) => d.id === previewMonitorId);
    if (pm) writePreviewMonitorChoice(pm, displays);
  }

  function saveRig() {
    if (conflicts.length) return;
    apply();
    saveVenueRig(rigName.trim() || room.title);
    close();
  }

  async function goLiveNow() {
    if (conflicts.length) return;
    apply();
    close();
    await goLive();
  }

  function simValue(v: SurfaceTarget): string {
    return v === null ? '' : v === 'windowed' ? 'windowed' : String(v);
  }
  function parseSim(value: string): SurfaceTarget {
    return value === '' ? null : value === 'windowed' ? 'windowed' : Number(value);
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
  }
</script>

<svelte:window onkeydown={onKey} />

<div data-help-page="masks-slices" class="backdrop modal-backdrop" role="presentation">
  <section class="rig modal-panel" role="dialog" aria-modal="true" aria-labelledby="rig-title">
    <header class="rig-head">
      <h2 id="rig-title">Rig setup</h2>
      <ol class="steps">
        <li class:current={step === 1} class:done={step === 2 && fromRoom}><span class="step-n">1</span>Room</li>
        <li class="step-line" aria-hidden="true"></li>
        <li class:current={step === 2}><span class="step-n">2</span>Displays</li>
      </ol>
      <button class="x" onclick={close} aria-label="Close Rig setup">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
      </button>
    </header>

    {#if step === 1}
      <div class="body">
        <div class="rooms">
          {#each RIG_ROOMS as r (r.id)}
            {@const sil = silhouette(r)}
            <div
              class="room"
              class:selected={r.id === roomId}
              role="button"
              tabindex="0"
              onclick={() => (roomId = r.id)}
              onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); roomId = r.id; } }}
            >
              <svg class="sil" viewBox="0 0 180 90" aria-hidden="true">
                <defs>
                  <pattern id="hatch-{r.id}" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                    <rect width="5" height="5" fill="#2a1f1c" /><line x1="0" y1="0" x2="0" y2="5" stroke="#d58a5a" stroke-width="2" />
                  </pattern>
                </defs>
                {#each sil.rects as q}
                  <rect x={q.x} y={q.y} width={q.w} height={q.h} rx="1" class:dim={'dim' in q && q.dim} />
                {/each}
                {#each sil.hatches as h}
                  <rect x={h.x} y={h.y} width={h.w} height={h.h} class="hatch" style:fill="url(#hatch-{r.id})" />
                {/each}
                {#if 'lines' in sil && sil.lines}
                  {#each sil.lines as lx}<line x1={lx} y1="18" x2={lx} y2="62" class="ledline" />{/each}
                {/if}
                {#if 'processor' in sil}<rect x="88" y="70" width="24" height="8" rx="1" class="dim" />{/if}
              </svg>
              <div class="room-title">{r.title}</div>
              {#if r.blended}
                <div class="overlap-row">
                  <span class="room-desc">Overlap</span>
                  <span class="seg small" role="group" aria-label="Overlap">
                    {#each OVERLAP_CHOICES as o}
                      <button class:on={(overlaps[r.id] ?? DEFAULT_OVERLAP) === o} onclick={(e) => pickOverlap(r.id, o, e)}>{Math.round(o * 100)}%</button>
                    {/each}
                  </span>
                </div>
              {:else}
                <div class="room-desc">{r.description}</div>
              {/if}
            </div>
          {/each}
        </div>

        <aside class="side">
          <div class="eyebrow">This rig</div>
          <h3>{room.title}</h3>
          <p class="muted">{room.blended ? 'Overlapping projectors blended into one seamless picture.' : room.id === 'wall-2' ? 'Two screens side by side, hard edge between them.' : room.description}</p>
          <div class="field-label">Each output</div>
          <div class="seg wide" role="group" aria-label="Output size">
            {#each OUTPUT_SIZES as s, i}
              <button class:on={sizeIndex === i} onclick={() => (sizeIndex = i)}>{s.width} × {s.height}</button>
            {/each}
          </div>
          <dl class="facts">
            <dt>Outputs</dt><dd>{rigOutputCount(room)}</dd>
            <dt>Canvas</dt><dd class="mono strong">{geometry.canvasWidth} × {geometry.canvasHeight}</dd>
            <dt>Overlap</dt><dd class="mono">{geometry.overlapPx ? `${Math.round(overlap * 100)}% · ${geometry.overlapPx} px` : 'none'}</dd>
            <dt>Seam blend</dt><dd class="mono">{geometry.overlapPx ? 'shared edges' : 'off'}</dd>
          </dl>
          {#if room.previewMonitor}<p class="muted">The confidence monitor is the Preview monitor; pick its display in the next step.</p>{/if}
          <p class="muted">Project and master canvas are set together. Existing layers keep their place on the canvas.</p>
          <p class="current">Current screens: <strong>{existing.length ? existing.length : 'none'}</strong></p>
        </aside>
      </div>
      <footer class="foot">
        <button class="btn" onclick={close}>Cancel</button>
        <span class="spacer"></span>
        <span class="muted">Step 1 of 2</span>
        <button class="btn primary" onclick={goToDisplays}>Next: Displays</button>
      </footer>
    {:else}
      <div class="body wide-side">
        <div class="map-col">
          <div class="map-head">
            <span class="eyebrow">Connected displays <span class="badge">{displays.length}</span></span>
            <span class="spacer"></span>
            <button class="btn" onclick={() => identifyDisplays()} disabled={!outputs.length}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3" y="6" width="18" height="12" rx="2" /><path d="M10 10h2v4" /></svg>
              Identify
            </button>
            <button class="btn" onclick={refresh}>Refresh</button>
          </div>
          <div class="map">
            {#if !displays.length}
              <p class="map-empty">Displays show here in the desktop app.</p>
            {/if}
            {#each layout as box (box.id)}
              {@const d = displays.find((x) => x.id === box.id)}
              {#if d}
                {@const px = displayPixels(d)}
                {#if control && d.id === control.id}
                  <div class="disp control" style:left="calc({(box.x / mapBox.width) * 100}% + 3px)" style:top="calc({(box.y / mapBox.height) * 100}% + 3px)" style:width="calc({(box.width / mapBox.width) * 100}% - 6px)" style:height="calc({(box.height / mapBox.height) * 100}% - 6px)">
                    <span class="disp-name">{d.label || thisComputer}</span>
                    <span class="disp-big dim">{thisComputer}</span>
                    <span class="disp-meta">{px.width} × {px.height} · controls, not an output</span>
                  </div>
                {:else}
                  {@const at = screenOn(d.id)}
                  <div
                    class="disp"
                    class:assigned={at >= 0}
                    role="listitem"
                    style:left="calc({(box.x / mapBox.width) * 100}% + 3px)" style:top="calc({(box.y / mapBox.height) * 100}% + 3px)" style:width="calc({(box.width / mapBox.width) * 100}% - 6px)" style:height="calc({(box.height / mapBox.height) * 100}% - 6px)"
                    ondragover={(e) => e.preventDefault()}
                    ondrop={() => dropOn(d.id)}
                  >
                    <span class="disp-name">{d.label || `Display ${displayNumber(displays, d.id)}`}</span>
                    {#if at >= 0}
                      <span class="tag" draggable="true" role="button" tabindex="-1" ondragstart={() => (dragFrom = d.id)}>{rows[at]!.name}</span>
                    {/if}
                    <span class="disp-big">{displayNumber(displays, d.id)}</span>
                    <span class="disp-meta">{px.width} × {px.height}{hz(d)}</span>
                  </div>
                {/if}
              {/if}
            {/each}
          </div>
          <p class="muted foot-note">Numbers flash full-screen on every TV and projector when you press Identify. Nothing opens until Go Live. Drag a screen tag onto a display to swap.</p>
        </div>

        <aside class="side assign">
          <div class="assign-head">
            <span class="eyebrow">Assign screens</span>
            <button class="link" onclick={autoLeftToRight}>Auto, left to right</button>
          </div>
          <div class="assign-list">
            {#each rows as r, i}
              <div class="assign-card">
                <span class="num">{i + 1}</span>
                <span class="assign-name">{r.name}</span>
                <div class="assign-ctl">
                  {#if r.transport === 'display'}
                    <select value={r.displayId === null ? '' : String(r.displayId)} onchange={(e) => setDisplay(i, (e.target as HTMLSelectElement).value)} aria-label="Display for {r.name}">
                      <option value="">No display yet</option>
                      {#each outputs as d (d.id)}<option value={String(d.id)}>{optionLabel(d)}</option>{/each}
                    </select>
                  {:else}
                    <span class="sender-note">{r.transport === 'ndi' ? 'NDI stream' : `${tsLabel} share`} · {r.name}</span>
                  {/if}
                  <span class="seg" role="group" aria-label="Send {r.name} to">
                    <button class:on={r.transport === 'display'} onclick={() => setTransport(i, 'display')}>Display</button>
                    <button class:on={r.transport === 'texshare'} onclick={() => setTransport(i, 'texshare')}>{tsLabel}</button>
                    <button class:on={r.transport === 'ndi'} onclick={() => setTransport(i, 'ndi')} disabled={!ndiAvailable && r.transport !== 'ndi'} title={ndiAvailable ? '' : 'NDI needs the NDI runtime'}>NDI</button>
                  </span>
                </div>
              </div>
            {/each}
          </div>

          <div class="eyebrow also">Also on this rig</div>
          <label class="also-row">
            <span>Preview monitor</span>
            <select value={previewMonitorId === null ? '' : String(previewMonitorId)} onchange={(e) => { const v = (e.target as HTMLSelectElement).value; previewMonitorId = v === '' ? null : Number(v); }}>
              {#if control}<option value={String(control.id)}>{thisComputer}</option>{/if}
              {#each outputs as d (d.id)}<option value={String(d.id)}>{optionLabel(d)}</option>{/each}
            </select>
          </label>
          <label class="also-row">
            <span>Stage Sim</span>
            <select value={simValue(stageSim)} onchange={(e) => (stageSim = parseSim((e.target as HTMLSelectElement).value))}>
              <option value="">Auto</option>
              <option value="windowed">Beside the editor</option>
              {#each outputs as d (d.id)}<option value={String(d.id)}>{optionLabel(d)}</option>{/each}
            </select>
          </label>
          <label class="also-row">
            <span>Map Sim</span>
            <select value={simValue(mapSim)} onchange={(e) => (mapSim = parseSim((e.target as HTMLSelectElement).value))}>
              <option value="">Auto</option>
              <option value="windowed">Beside the editor</option>
              {#each outputs as d (d.id)}<option value={String(d.id)}>{optionLabel(d)}</option>{/each}
            </select>
          </label>
          {#if conflicts.length}
            {#each conflicts as c}
              {@const d = displays.find((x) => x.id === c.displayId)}
              <p class="conflict">Display {d ? displayNumber(displays, d.id) : ''} is used twice: {c.users.join(' and ')}.</p>
            {/each}
          {:else}
            <p class="ok">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 5 5 9-10" /></svg>
              No display is used twice.
            </p>
          {/if}

          <div class="spacer-v"></div>
          <dl class="facts">
            <dt>Canvas</dt><dd class="mono strong">{canvasLabel}</dd>
          </dl>
          <label class="also-row">
            <span>Rig name</span>
            <input type="text" bind:value={rigName} placeholder="Name this rig" />
          </label>
        </aside>
      </div>
      <footer class="foot">
        {#if fromRoom}<button class="btn" onclick={() => (step = 1)}>Back</button>{:else}<button class="btn" onclick={close}>Cancel</button>{/if}
        <span class="spacer"></span>
        <button class="btn" onclick={saveRig} disabled={conflicts.length > 0}>Save rig</button>
        <button class="btn primary" onclick={goLiveNow} disabled={conflicts.length > 0}>
          <svg width="11" height="11" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5v14l12-7z" fill="currentColor" /></svg>
          {liveCount === 1 ? 'Go Live on 1 display' : liveCount ? `Go Live on ${liveCount} displays` : 'Apply rig'}
        </button>
      </footer>
    {/if}
  </section>
</div>

<style>
  .backdrop { position: fixed; inset: 0; z-index: 1200; display: flex; align-items: center; justify-content: center; padding: 24px; background: color-mix(in srgb, var(--ga-void, #0a0908) 70%, transparent); backdrop-filter: blur(6px); }
  .rig {
    width: min(1180px, 96vw);
    max-height: 92vh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--ga-faceplate-bg, var(--ga-panel, #100f0d));
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    box-shadow: 0 24px 80px rgba(0, 0, 0, 0.58);
    color: var(--ga-ink-1, #ada9a2);
    font-size: var(--ga-text-body, 13px);
  }
  .rig-head { display: flex; align-items: center; gap: 18px; padding: 14px 18px; border-bottom: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.1)); }
  .rig-head h2 { margin: 0; font-size: var(--ga-text-title, 16px); font-weight: 600; color: var(--ga-ink-0, #eef0f4); }
  .steps { display: flex; align-items: center; gap: 10px; margin: 0; padding: 0; list-style: none; font-size: 12px; color: var(--ga-ink-2, #888); }
  .steps li { display: flex; align-items: center; gap: 7px; }
  .steps li.current { color: var(--ga-ink-0, #eef0f4); }
  .step-n { display: inline-grid; place-items: center; width: 18px; height: 18px; border-radius: 50%; border: 1px solid var(--ga-line-3, rgba(255, 255, 255, 0.24)); font-size: 10px; font-family: var(--ga-font-mono, ui-monospace, monospace); }
  .steps li.current .step-n { background: var(--ga-ink-0, #eef0f4); color: #111; border-color: transparent; }
  .steps li.done .step-n { background: var(--ga-selection-bg, rgba(82, 120, 255, 0.3)); border-color: var(--ga-selection-line, #5278ff); color: var(--ga-ink-0, #fff); }
  .step-line { width: 46px; height: 1px; background: var(--ga-line-3, rgba(255, 255, 255, 0.2)); }
  .x { margin-left: auto; display: grid; place-items: center; width: 26px; height: 26px; background: none; border: 0; color: var(--ga-ink-2, #888); cursor: pointer; }
  .x:hover { color: var(--ga-ink-0, #fff); }

  .body { display: grid; grid-template-columns: minmax(0, 1fr) 300px; min-height: 0; overflow: auto; }
  .body.wide-side { grid-template-columns: minmax(0, 1fr) 380px; }
  .rooms { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; padding: 16px 18px; align-content: start; }
  .room { display: flex; flex-direction: column; gap: 6px; padding: 10px; background: rgba(255, 255, 255, 0.025); border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12)); border-radius: var(--ga-r-soft, 6px); cursor: pointer; text-align: left; }
  .room:hover { border-color: var(--ga-line-3, rgba(255, 255, 255, 0.24)); }
  .room.selected { border-color: var(--ga-selection-line, #5278ff); background: var(--ga-selection-bg, rgba(82, 120, 255, 0.12)); box-shadow: 0 0 0 1px var(--ga-selection-line, #5278ff); }
  .sil { width: 100%; aspect-ratio: 2 / 1; background: #08090b; border-radius: 3px; }
  .sil rect { fill: #121a33; stroke: #5d7bff; stroke-width: 1.4; }
  .sil rect.hatch { stroke: #d58a5a; stroke-width: 0.8; }
  .sil pattern rect { fill: #2a1f1c; stroke: none; }
  .sil rect.dim { fill: #15161a; stroke: #6b6f78; }
  .sil .ledline { stroke: #5d7bff; stroke-width: 0.8; opacity: 0.7; }
  .room-title { color: var(--ga-ink-0, #eef0f4); font-size: 13px; font-weight: 600; }
  .room-desc { color: var(--ga-ink-2, #888); font-size: 11px; }
  .overlap-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; }

  .seg { display: inline-flex; padding: 2px; gap: 2px; background: var(--ga-slot, rgba(0, 0, 0, 0.35)); border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12)); border-radius: var(--ga-r-hard, 4px); }
  .seg button { flex: 1; height: 20px; padding: 0 9px; background: none; border: 1px solid transparent; border-radius: 3px; color: var(--ga-ink-1, #bbb); font-size: 11px; font-family: var(--ga-font-mono, ui-monospace, monospace); cursor: pointer; white-space: nowrap; }
  .seg button.on { background: var(--ga-selection-bg, rgba(82, 120, 255, 0.3)); border-color: var(--ga-selection-line, #5278ff); color: var(--ga-ink-0, #fff); }
  .seg button:disabled { opacity: 0.4; cursor: default; }
  .seg.wide { display: flex; }
  .seg.wide button { height: 24px; font-size: 12px; }

  .side { display: flex; flex-direction: column; gap: 8px; padding: 16px 18px; border-left: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.1)); min-width: 0; }
  .side h3 { margin: 0; color: var(--ga-ink-0, #eef0f4); font-size: 16px; font-weight: 600; }
  .eyebrow { font-size: var(--ga-text-eyebrow, 10px); font-weight: 700; letter-spacing: var(--ga-eyebrow-tracking, 0.08em); text-transform: uppercase; color: var(--ga-ink-2, #888); }
  .muted { margin: 0; color: var(--ga-ink-2, #888); font-size: 11px; line-height: 1.5; }
  .field-label { margin-top: 6px; color: var(--ga-ink-1, #ccc); font-size: 12px; }
  .facts { display: grid; grid-template-columns: 1fr auto; gap: 6px 10px; margin: 8px 0 4px; padding-top: 10px; border-top: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.1)); font-size: 12px; }
  .facts dt { color: var(--ga-ink-1, #bbb); }
  .facts dd { margin: 0; text-align: right; color: var(--ga-ink-2, #999); }
  .mono { font-family: var(--ga-font-mono, ui-monospace, monospace); }
  .strong { color: var(--ga-ink-0, #eef0f4) !important; }
  .current { margin: auto 0 0; font-size: 11px; color: var(--ga-ink-2, #888); }
  .current strong { color: var(--ga-ink-0, #eee); font-weight: 600; }

  .foot { display: flex; align-items: center; gap: 10px; padding: 12px 18px; border-top: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.1)); }
  .spacer { flex: 1; }
  .btn { display: inline-flex; align-items: center; gap: 6px; height: var(--ga-control-h, 26px); padding: 0 11px; background: rgba(255, 255, 255, 0.04); border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12)); border-radius: var(--ga-r-hard, 4px); color: var(--ga-ink-0, #eef0f4); font-size: 12px; font-weight: var(--ga-weight-control, 600); font-family: inherit; cursor: pointer; }
  .btn:hover:not(:disabled) { border-color: var(--ga-line-3, rgba(255, 255, 255, 0.24)); }
  .btn:disabled { opacity: 0.45; cursor: default; }
  .btn.primary { background: var(--ga-ink-0, #eef0f4); color: #111; border-color: transparent; }

  .map-col { display: flex; flex-direction: column; gap: 10px; padding: 16px 18px; min-width: 0; }
  .map-head { display: flex; align-items: center; gap: 8px; }
  .badge { display: inline-block; margin-left: 6px; padding: 0 5px; border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.15)); border-radius: 3px; font-family: var(--ga-font-mono, ui-monospace, monospace); letter-spacing: 0; }
  .map {
    position: relative;
    aspect-ratio: 720 / 440;
    background-color: #0b0c0f;
    background-image: linear-gradient(rgba(255, 255, 255, 0.04) 1px, transparent 1px), linear-gradient(90deg, rgba(255, 255, 255, 0.04) 1px, transparent 1px);
    background-size: 22px 22px;
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.1));
    border-radius: var(--ga-r-hard, 4px);
    overflow: hidden;
  }
  .map-empty { position: absolute; inset: 0; display: grid; place-items: center; margin: 0; color: var(--ga-ink-2, #888); }
  .disp { position: absolute; box-sizing: border-box; display: flex; flex-direction: column; padding: 8px 10px; background: #101634; border: 1px solid #5d7bff; border-radius: 2px; overflow: hidden; }
  .disp.control { background: #14130f; border: 1px dashed var(--ga-line-3, rgba(255, 255, 255, 0.25)); }
  .disp-name { color: var(--ga-ink-0, #eef0f4); font-size: 12px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; padding-right: 64px; }
  .disp.control .disp-name { padding-right: 0; color: var(--ga-ink-1, #ccc); }
  .tag { position: absolute; top: 8px; right: 8px; padding: 1px 6px; border: 1px solid #5d7bff; border-radius: 2px; background: #182454; color: #a9bbff; font-family: var(--ga-font-mono, ui-monospace, monospace); font-size: 10px; cursor: grab; }
  .disp-big { flex: 1; display: grid; place-items: center; color: #e7ecff; font-size: clamp(28px, 5vw, 64px); font-weight: 800; font-family: var(--ga-font-mono, ui-monospace, monospace); text-shadow: 0 0 18px rgba(93, 123, 255, 0.7); }
  .disp-big.dim { color: var(--ga-ink-2, #8a8a8a); font-size: 20px; font-weight: 500; font-family: inherit; text-shadow: none; }
  .disp-meta { color: var(--ga-ink-2, #9aa); font-size: 10px; font-family: var(--ga-font-mono, ui-monospace, monospace); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .foot-note { margin-top: 2px; }

  .side.assign { width: auto; }
  .assign-head { display: flex; align-items: center; justify-content: space-between; }
  .link { background: none; border: 0; padding: 0; color: var(--ga-ink-2, #999); font-size: 11px; cursor: pointer; font-family: inherit; }
  .link:hover { color: var(--ga-ink-0, #fff); text-decoration: underline; }
  .assign-list { display: flex; flex-direction: column; gap: 8px; }
  .assign-card { display: grid; grid-template-columns: 18px minmax(0, 0.8fr) minmax(0, 1.6fr); align-items: center; gap: 8px; padding: 10px; border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12)); border-radius: var(--ga-r-hard, 4px); background: rgba(255, 255, 255, 0.02); }
  .num { display: grid; place-items: center; width: 18px; height: 18px; border: 1px solid #5d7bff; border-radius: 2px; color: #a9bbff; font-size: 10px; font-family: var(--ga-font-mono, ui-monospace, monospace); }
  .assign-name { color: var(--ga-ink-0, #eef0f4); font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .assign-ctl { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
  .assign-ctl .seg { display: flex; }
  .sender-note { color: var(--ga-ink-2, #999); font-size: 11px; height: 24px; display: flex; align-items: center; }
  select, input[type=text] { min-width: 0; height: 24px; padding: 0 7px; background: var(--ga-slot, #060504); border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12)); border-radius: var(--ga-r-hard, 3px); color: var(--ga-ink-0, #ddd); font-size: 12px; font-family: inherit; }
  .also { margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.1)); }
  .also-row { display: grid; grid-template-columns: 1fr minmax(0, 1.3fr); align-items: center; gap: 8px; font-size: 12px; color: var(--ga-ink-1, #bbb); }
  .ok { display: flex; align-items: center; gap: 6px; margin: 4px 0 0; color: var(--ga-green, #46d18a); font-size: 12px; }
  .conflict { margin: 4px 0 0; color: #ff8a7a; font-size: 12px; }
  .spacer-v { flex: 1; min-height: 8px; }
</style>
