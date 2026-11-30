<script lang="ts">
  /**
   * ScreenPanel — left-sidebar panel for the output Screens.
   *
   * Top: Go Live all, Identify (1·2), the alignment grid on every Screen and
   * Rig setup. Then the rig preview, one row per Screen with live telemetry
   * (fps, dropped frames, Missing / NDI / Syphon|Spout / Closed), the rig-wide
   * sections folded to one line each (Master canvas, Master warp, Dome
   * output, Saved rigs), and the selected Screen's inspector in three tabs.
   *
   * Screen windows are opened and closed through outputs/outputsActions.ts,
   * the one adapter shared with the Outputs button and Rig setup.
   */
  import { onMount, onDestroy } from 'svelte';
  import { screenOutputError } from '../stores/screenOutputStatus';
  import { screens, selectedScreenId, selectedScreen, screenActions } from '../stores/screens';
  import { settings, identityOutputMesh, masterWarpIsActive, type OutputSlice } from '../stores/settings';
  import { maxOutputSlices } from '../stores/license';
  import { screenSetups } from '../stores/screenSetups';
  import { recordDiscreteAction, scheduleHistorySnapshot } from '../stores/historyHooks';
  import { isDesktopApp, getTextureShareLabel } from '$lib/bridge';
  import { resolveStoredDisplay } from '../output/displayAssignment';
  import {
    closeScreenWindow, connectedDisplays, openScreenWindowIds, openScreens,
    refreshConnectedDisplays, trackScreenWindows,
  } from '../outputs/outputsActions';
  import {
    goLive, closeAllOutputs, identifyDisplays, toggleAlignmentGridAll, alignmentGridAllOn,
    wantedScreenIds, missingSince, screenStats, rigSetupOpen, rigSetupStep, stopWaiting,
  } from '../outputs/outputsLive';
  import { screenChip, rigDisplayScreens, type ScreenChip } from '../outputs/outputsStatus';
  import { displayTitle, displayPixels, outputDisplays } from '../outputs/displayMap';
  import OutputCanvasPreview from './OutputCanvasPreview.svelte';
  import ScreenInspector from './ScreenInspector.svelte';
  import DomePanel from './DomePanel.svelte';

  const tsLabel = getTextureShareLabel();

  const displays = $derived($connectedDisplays);
  const openWindowIds = $derived($openScreenWindowIds);
  onMount(() => trackScreenWindows());

  async function refreshDisplays() {
    if (!isDesktopApp) return;
    await refreshConnectedDisplays();
  }

  // A window whose Screen was removed, disabled or retargeted closes.
  $effect(() => {
    if (!isDesktopApp || openWindowIds.length === 0) return;
    const live = $screens
      .filter((s) => s.enabled && (s.targetType ?? 'sender') === 'display' && s.displayId != null)
      .map((s) => s.id);
    const stale = openWindowIds.filter((id) => !live.includes(id));
    if (stale.length > 0) void Promise.all(stale.map((id) => closeScreenWindow(id)));
  });

  async function openOnDisplay(s: OutputSlice) {
    if (!isDesktopApp || s.displayId == null) return;
    // openScreens re-resolves the display against what is connected now, and
    // never opens a Screen whose display is gone somewhere else.
    wantedScreenIds.update((ids) => (ids.includes(s.id) ? ids : [...ids, s.id]));
    await openScreens({ only: [s.id] });
  }
  async function closeOnDisplay(s: OutputSlice) {
    if (!isDesktopApp) return;
    wantedScreenIds.update((ids) => ids.filter((id) => id !== s.id));
    await closeScreenWindow(s.id);
  }

  // ─── Rows ───────────────────────────────────────────────────────────
  let now = $state(Date.now());
  const tick = setInterval(() => { if (Object.keys($missingSince).length) now = Date.now(); }, 1000);
  onDestroy(() => clearInterval(tick));

  const ctx = $derived({ displays, openIds: openWindowIds, wantedIds: $wantedScreenIds, stats: $screenStats });
  const chips = $derived(Object.fromEntries($screens.map((s) => [s.id, screenChip(s, ctx)])) as Record<string, ScreenChip>);
  const missingIds = $derived($screens.filter((s) => chips[s.id]?.kind === 'missing').map((s) => s.id));
  const rigCount = $derived(rigDisplayScreens($screens).length);
  const anyLive = $derived(openWindowIds.length > 0);
  const outputCount = $derived(outputDisplays(displays).length);

  function elapsed(id: string): string {
    const since = $missingSince[id];
    const s = since ? Math.max(0, Math.floor((now - since) / 1000)) : 0;
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  function chipText(chip: ScreenChip): string {
    switch (chip.kind) {
      case 'live': return chip.fps !== null ? `${chip.fps} fps` : 'Live';
      case 'missing': return 'Missing';
      case 'ndi': return 'NDI';
      case 'texshare': return tsLabel;
      case 'off': return 'Off';
      default: return 'Closed';
    }
  }

  /** Second line: where it goes, its size, and drops when there are any. No raw display ids. */
  function subline(s: OutputSlice): string {
    const chip = chips[s.id];
    const stats = $screenStats[s.id];
    if ((s.targetType ?? 'sender') !== 'display') {
      const w = Math.round(s.cropW * $settings.output.masterCanvasWidth);
      const h = Math.round(s.cropH * $settings.output.masterCanvasHeight);
      const parts = [s.spoutName || s.name, `${w}×${h}`];
      if (typeof stats?.fps === 'number') parts.push(`${Math.round(stats.fps)} fps`);
      return parts.join(' · ');
    }
    if (s.displayId == null) return 'No display chosen';
    const display = resolveStoredDisplay(displays, s.displayId, s.displayFingerprint ?? null);
    if (chip?.kind === 'missing' || !display) {
      const make = (s.displayFingerprint?.label ?? '').split(/\s+/)[0];
      return [make || 'Display', `unplugged ${elapsed(s.id)}`].join(' · ');
    }
    const title = displayTitle(displays, display);
    if (stats?.dropped) return `${title} · ${stats.dropped} dropped`;
    const px = stats?.width && stats?.height ? { width: stats.width, height: stats.height } : displayPixels(display);
    return `${title} · ${px.width}×${px.height}`;
  }

  function reassign() {
    rigSetupStep.set(2);
    rigSetupOpen.set(true);
  }
  function openRig() {
    rigSetupStep.set(1);
    rigSetupOpen.set(true);
  }

  // ─── Master canvas ─────────────────────────────────────────────────
  function setMaster(w: number, h: number) {
    const W = Math.max(128, Math.min(15360, Math.round(w)));
    const H = Math.max(128, Math.min(15360, Math.round(h)));
    settings.update((s) => ({ ...s, output: { ...s.output, masterCanvasWidth: W, masterCanvasHeight: H } }));
  }
  function autoFitMaster() {
    const active = $screens.filter((s) => s.enabled && s.targetType === 'display' && s.displayId != null);
    let totalW = 0, maxH = 0;
    for (const s of active) {
      const d = resolveStoredDisplay(displays, s.displayId, s.displayFingerprint ?? null);
      if (!d) continue;
      const px = displayPixels(d);
      totalW += px.width - px.width * (s.edgeBlendLeft + s.edgeBlendRight) / 2;
      maxH = Math.max(maxH, px.height);
    }
    if (totalW > 0 && maxH > 0) setMaster(totalW, maxH);
  }
  function matchSpoutToMaster() {
    settings.update((s) => ({
      ...s,
      output: { ...s.output, spoutResolution: 'custom', customWidth: s.output.masterCanvasWidth, customHeight: s.output.masterCanvasHeight },
    }));
  }
  const spoutMatchesMaster = $derived(
    $settings.output.spoutResolution === 'custom'
    && $settings.output.customWidth === $settings.output.masterCanvasWidth
    && $settings.output.customHeight === $settings.output.masterCanvasHeight,
  );

  // ─── Master warp ───────────────────────────────────────────────────
  // One output-side warp on the whole master canvas, dragged on the editor
  // canvas (MasterWarpHandles, orange). Identity is a no-op.
  const masterWarp = $derived($settings.output.masterWarp ?? { enabled: false, mode: 'corners' as const });
  const masterMode = $derived(masterWarp.mode === 'mesh' && masterWarp.meshGrid ? 'mesh' : 'corners');
  const masterWarpActive = $derived(masterWarpIsActive(masterWarp));

  function focusMasterWarp() { selectedScreenId.set(null); }
  function toggleMasterWarp(enabled: boolean) {
    // On enable, drop stale geometry from an earlier toggle so a collapsed
    // quad cannot black the output out.
    if (enabled) {
      settings.setMasterWarp({ enabled: true, corners: undefined, meshGrid: undefined });
      focusMasterWarp();
    } else {
      settings.setMasterWarp({ enabled: false });
    }
    recordDiscreteAction();
  }
  function setMasterMode(mode: 'corners' | 'mesh') {
    if (mode === 'mesh') settings.setMasterWarp({ mode, meshGrid: masterWarp.meshGrid ?? identityOutputMesh() });
    else settings.setMasterWarp({ mode });
    focusMasterWarp();
    recordDiscreteAction();
  }
  function resetMasterWarp() {
    if (masterMode === 'mesh') {
      const bezier = masterWarp.meshGrid?.bezier ? { bezier: true } : {};
      settings.setMasterWarp({ meshGrid: { ...identityOutputMesh(), ...bezier } });
    } else settings.setMasterWarp({ corners: undefined });
    focusMasterWarp();
    recordDiscreteAction();
  }
  function setMasterBezier(bezier: boolean) {
    if (!masterWarp.meshGrid) return;
    settings.setMasterWarp({ meshGrid: { ...masterWarp.meshGrid, bezier } });
    focusMasterWarp();
    recordDiscreteAction();
  }

  // ─── Saved rigs ────────────────────────────────────────────────────
  // The venue rig is the machine's default: restored on launch and by New
  // Project. Named rigs cover one machine, several venues.
  let newRigName = $state('');
  let rigFeedback = $state('');
  let feedbackTimer: ReturnType<typeof setTimeout> | null = null;
  function flashFeedback(message: string) {
    rigFeedback = message;
    if (feedbackTimer) clearTimeout(feedbackTimer);
    feedbackTimer = setTimeout(() => { rigFeedback = ''; }, 2600);
  }
  function saveCurrentRig() {
    const entry = screenSetups.save(newRigName || `Rig ${$screenSetups.saved.length + 1}`);
    newRigName = '';
    flashFeedback(`Saved "${entry.name}"`);
  }
  function makeVenueRig() {
    const entry = screenSetups.saveVenueRig(newRigName || 'Venue rig');
    newRigName = '';
    flashFeedback(`"${entry.name}" is this machine's venue rig`);
  }

  // ─── List editing ──────────────────────────────────────────────────
  let dragFromIdx = -1;
  function onDrop(i: number) {
    if (dragFromIdx < 0 || dragFromIdx === i) return;
    screenActions.reorder(dragFromIdx, i);
    dragFromIdx = -1;
  }
  function add() {
    const id = screenActions.add();
    if (id) selectedScreenId.set(id);
  }
</script>

<div data-help-page="masks-slices" class="screen-panel">
  {#if $screenOutputError}
    <div class="screen-output-error" role="alert">
      <strong>Output change not applied</strong>
      <span>{$screenOutputError}</span>
      <span>Previously active outputs are preserved.</span>
    </div>
  {/if}
  <div class="screens-section">
    <div class="section-head">
      <span class="section-title">Screens</span>
      <span class="section-count">{$screens.length}{$maxOutputSlices === Infinity ? '' : `/${$maxOutputSlices}`}</span>
    </div>

    <div class="top-row">
      {#if anyLive}
        <button class="top-btn live-btn" onclick={() => closeAllOutputs()}>
          <span class="live-dot"></span>Close all
        </button>
      {:else}
        <button class="top-btn go" onclick={() => goLive()} disabled={!rigCount} title={rigCount ? 'Open every Screen on its display' : 'Send a Screen to a display first'}>
          <svg width="10" height="10" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5v14l12-7z" fill="currentColor" /></svg>Go Live all
        </button>
      {/if}
      <button class="top-btn icon" onclick={() => identifyDisplays()} disabled={!outputCount} title="Flash a number on every display">
        {Array.from({ length: Math.max(1, Math.min(outputCount, 3)) }, (_, i) => i + 1).join('·')}
      </button>
      <button class="top-btn icon" class:on={$alignmentGridAllOn} onclick={toggleAlignmentGridAll} disabled={!anyLive} title="Alignment grid on every open Screen" aria-label="Alignment grid on all">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="1" /><path d="M9 4v16M15 4v16M3 10h18M3 16h18" /></svg>
      </button>
      <button class="top-btn" onclick={openRig} title="Rig setup">Rig…</button>
    </div>

    {#if $screens.length}
    <div class="preview-host">
      <OutputCanvasPreview
        slices={$screens}
        masterWidth={$settings.output.masterCanvasWidth}
        masterHeight={$settings.output.masterCanvasHeight}
        selectedId={$selectedScreenId}
        {missingIds}
        compact
        onSelect={(id) => selectedScreenId.set(id)}
        onChange={(id, partial) => { screenActions.update(id, partial); scheduleHistorySnapshot(`screen:${id}:${Object.keys(partial).sort().join(',')}`); }}
      />
    </div>
    {/if}

    {#if $screens.length === 0}
      <div class="empty">
        <p>No screens yet. Rig setup builds them from the room: single screen, walls, blended projectors.</p>
        <button class="add-screen solid" onclick={openRig}>Rig setup…</button>
      </div>
    {/if}

    <div class="screen-list" role="list">
      {#each $screens as s, i (s.id)}
        {@const chip = chips[s.id] ?? { kind: 'closed' }}
        <div
          class="screen-row"
          class:selected={$selectedScreenId === s.id}
          class:disabled={!s.enabled}
          class:missing={chip.kind === 'missing'}
          draggable="true"
          ondragstart={() => (dragFromIdx = i)}
          ondragover={(e) => e.preventDefault()}
          ondrop={() => onDrop(i)}
          onclick={() => selectedScreenId.set(s.id)}
          onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectedScreenId.set(s.id); } }}
          role="button"
          tabindex="0"
          title={s.name}
        >
          <input
            type="checkbox"
            class="row-enable"
            aria-label="Enable {s.name}"
            checked={s.enabled}
            onclick={(e) => e.stopPropagation()}
            onchange={(e) => { screenActions.update(s.id, { enabled: (e.target as HTMLInputElement).checked }); recordDiscreteAction(); }}
          />
          <div class="row-main">
            <div class="row-line">
              <span class="row-name">{s.name}</span>
              <span class="chip chip-{chip.kind}" class:dropping={chip.kind === 'live' && chip.dropping}>{chipText(chip)}</span>
            </div>
            <div class="row-sub">{subline(s)}</div>
            {#if chip.kind === 'missing'}
              <div class="row-actions">
                <button class="mini-btn" onclick={(e) => { e.stopPropagation(); reassign(); }}>Reassign…</button>
                <button class="mini-btn" onclick={(e) => { e.stopPropagation(); stopWaiting(s.id); }}>Turn off</button>
              </div>
            {/if}
          </div>
        </div>
      {/each}
    </div>

    <button class="add-screen" onclick={add} disabled={$screens.length >= $maxOutputSlices}>+ Add screen</button>

    {#if missingIds.length}
      <p class="missing-note">
        {$screens.find((s) => s.id === missingIds[0])?.name} keeps its crop, warp and blend. It reopens on the same display when it comes back.
      </p>
    {/if}

    <!-- Rig-wide sections, one line each until opened. -->
    <details class="fold">
      <summary><span>Master canvas</span><span class="fold-val">{$settings.output.masterCanvasWidth} × {$settings.output.masterCanvasHeight}</span></summary>
      <div class="master-row">
        <input type="number" min="128" max="15360" step="2" class="master-num" aria-label="Master canvas width"
          value={$settings.output.masterCanvasWidth}
          onchange={(e) => setMaster(parseInt((e.target as HTMLInputElement).value) || 1920, $settings.output.masterCanvasHeight)} />
        <span class="dim-x">×</span>
        <input type="number" min="128" max="15360" step="2" class="master-num" aria-label="Master canvas height"
          value={$settings.output.masterCanvasHeight}
          onchange={(e) => setMaster($settings.output.masterCanvasWidth, parseInt((e.target as HTMLInputElement).value) || 1080)} />
      </div>
      <div class="master-row">
        <button class="mini-btn" onclick={autoFitMaster} disabled={!$screens.some((s) => s.enabled && s.targetType === 'display' && s.displayId != null)}>Auto-fit</button>
        <button class="mini-btn" onclick={matchSpoutToMaster} disabled={spoutMatchesMaster}>
          {spoutMatchesMaster ? `${tsLabel} matches ✓` : `Match ${tsLabel}`}
        </button>
      </div>
      <p class="hint">Rig setup sets this and the project size together.</p>
    </details>

    <details class="fold">
      <summary>
        <span>Master warp</span>
        <span class="fold-val">{masterWarp.enabled ? (masterWarpActive ? 'on' : 'on, flat') : 'off'}</span>
      </summary>
      <label class="check-row">
        <input type="checkbox" checked={masterWarp.enabled} onchange={(e) => toggleMasterWarp((e.target as HTMLInputElement).checked)} />
        <span>Warp entire output</span>
      </label>
      {#if masterWarp.enabled}
        <div class="seg" role="group" aria-label="Master warp mode">
          <button class:on={masterMode === 'corners'} onclick={() => setMasterMode('corners')}>Edge / corners</button>
          <button class:on={masterMode === 'mesh'} onclick={() => setMasterMode('mesh')}>Mesh</button>
        </div>
        {#if masterMode === 'mesh' && masterWarp.meshGrid}
          <label class="check-row">
            <input type="checkbox" checked={masterWarp.meshGrid.bezier ?? false} onchange={(e) => setMasterBezier((e.target as HTMLInputElement).checked)} />
            <span>Bezier curves</span>
          </label>
        {/if}
        <p class="hint">
          {masterMode === 'mesh' && masterWarp.meshGrid?.bezier
            ? 'Drag the orange handles on the canvas. Click a point to show its curve handles: drag one to bend, Alt-drag to move it on its own, double-click to straighten.'
            : 'Drag the orange handles on the canvas to warp the whole output.'}
        </p>
        <div class="master-row"><button class="mini-btn" onclick={resetMasterWarp}>Reset to identity</button></div>
      {/if}
    </details>

    <details class="fold" open={$settings.output.domeEnabled}>
      <summary><span>Dome output</span><span class="fold-val">{$settings.output.domeEnabled ? 'on' : 'off'}</span></summary>
      <DomePanel />
    </details>

    <details class="fold">
      <summary><span>Saved rigs</span><span class="fold-val">{$screenSetups.defaultSetup?.name ?? 'none'}</span></summary>
      <p class="hint">The venue rig is this machine's: it comes back at launch and with New Project. Opening a project with other screens asks which to keep.</p>
      <div class="master-row">
        <input type="text" class="setup-name" placeholder="Name this rig" bind:value={newRigName} />
      </div>
      <div class="master-row">
        <button class="mini-btn" onclick={makeVenueRig}>Make venue rig</button>
        <button class="mini-btn" onclick={saveCurrentRig}>Save rig</button>
      </div>
      {#if $screenSetups.defaultSetup}
        <div class="setup-default-row">
          <span class="setup-default-label">
            Venue rig: <strong>{$screenSetups.defaultSetup.name}</strong>
            <span class="setup-summary">{$screenSetups.defaultSetup.summary}</span>
          </span>
          <button class="row-act" title="No venue rig: new projects start with no screens" onclick={() => { screenSetups.clearDefault(); flashFeedback('No venue rig on this machine'); }}>Clear</button>
        </div>
        <label class="check-row">
          <input type="checkbox" checked={$screenSetups.alwaysKeepVenueRig === true} onchange={(e) => screenSetups.setAlwaysKeepVenueRig((e.target as HTMLInputElement).checked)} />
          <span>Always keep the venue rig on this machine</span>
        </label>
      {/if}
      {#if $screenSetups.saved.length > 0}
        <div class="setup-list">
          {#each $screenSetups.saved as entry (entry.id)}
            <div class="setup-row">
              <span class="setup-row-name" title={entry.summary}>
                {entry.name}
                <span class="setup-summary">{entry.summary}</span>
              </span>
              <button class="mini-btn" onclick={() => { screenSetups.load(entry.id); recordDiscreteAction(); flashFeedback(`Loaded "${entry.name}"`); }}>Load</button>
              <button class="mini-btn" title="Make this the venue rig" onclick={() => { screenSetups.setDefaultFromSaved(entry.id); flashFeedback(`"${entry.name}" is this machine's venue rig`); }}>Venue</button>
              <button class="row-act danger" title="Delete" onclick={() => screenSetups.remove(entry.id)}>×</button>
            </div>
          {/each}
        </div>
      {/if}
      {#if rigFeedback}<div class="setup-feedback">{rigFeedback}</div>{/if}
    </details>

    <div class="inspector-section">
      {#if $selectedScreen}
        <ScreenInspector
          screen={$selectedScreen}
          {displays}
          {openWindowIds}
          onOpenOnDisplay={openOnDisplay}
          onCloseOnDisplay={closeOnDisplay}
          onRefreshDisplays={refreshDisplays}
        />
      {:else}
        <div class="inspector-empty">Select a Screen to set where it goes, its geometry, blend and color.</div>
      {/if}
    </div>
  </div>
</div>

<style>
  .screen-output-error { display: grid; gap: 5px; margin: 8px; padding: 10px; border: 1px solid #9c7139; border-radius: var(--ga-r-hard, 5px); background: #241e16; color: #e8d5b5; font-size: var(--ga-text-meta, 11px); line-height: 1.4; }
  .screen-output-error strong { font-weight: 600; }
  .screen-panel {
    width: 280px;
    background: var(--ga-panel, #111114);
    border-right: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07));
    color: var(--ga-ink-0, #eee);
    font-size: var(--ga-text-body, 13px);
    height: 100%;
    overflow: auto;
  }
  .screens-section { display: flex; flex-direction: column; gap: 6px; min-height: 100%; padding: 10px 12px 12px; }
  .section-head {
    display: flex; justify-content: space-between; align-items: center;
    font-size: var(--ga-text-eyebrow, 10px); font-weight: 700; text-transform: uppercase;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em); color: var(--ga-ink-2, #888);
  }
  .section-count { font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace); letter-spacing: 0; }

  .top-row { display: flex; gap: 6px; }
  .top-btn {
    display: inline-flex; align-items: center; justify-content: center; gap: 6px;
    height: var(--ga-control-h, 26px); padding: 0 9px;
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 4px);
    color: var(--ga-ink-0, #eef0f4);
    font-size: var(--ga-text-control, 12px); font-weight: var(--ga-weight-control, 600); font-family: inherit;
    cursor: pointer; white-space: nowrap;
  }
  .top-btn.go, .top-btn.live-btn { flex: 1; }
  .top-btn.icon { min-width: 30px; font-family: var(--ga-font-mono, ui-monospace, monospace); }
  .top-btn.on { background: var(--ga-selection-bg, rgba(82, 120, 255, 0.16)); border-color: var(--ga-selection-line, #5278ff); }
  .top-btn:hover:not(:disabled) { border-color: var(--ga-line-3, rgba(255, 255, 255, 0.24)); }
  .top-btn:disabled { opacity: 0.4; cursor: default; }
  .top-btn.live-btn { border-color: color-mix(in srgb, var(--ga-green, #46d18a) 40%, transparent); }
  .live-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--ga-green, #46d18a); }

  .empty { padding: 10px; border: 1px dashed var(--ga-line-2, rgba(255, 255, 255, 0.12)); border-radius: var(--ga-r-hard, 4px); }
  .empty p { margin: 0 0 8px; font-size: var(--ga-text-meta, 11px); color: var(--ga-ink-2, #888); line-height: 1.45; }

  .screen-list { display: flex; flex-direction: column; gap: 4px; }
  .screen-row {
    display: flex; align-items: flex-start; gap: 8px;
    padding: 7px 8px;
    background: rgba(255, 255, 255, 0.03);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 4px);
    cursor: pointer; text-align: left; font-family: inherit;
  }
  .screen-row:hover { border-color: var(--ga-line-3, rgba(255, 255, 255, 0.24)); }
  .screen-row.selected { background: var(--ga-selection-bg, rgba(82, 120, 255, 0.16)); border-color: var(--ga-selection-line, #5278ff); }
  .screen-row.missing { border-color: #a5463c; background: color-mix(in srgb, #ff5a4a 7%, transparent); }
  .screen-row.disabled .row-name { opacity: 0.45; text-decoration: line-through; }
  .row-enable { margin: 3px 0 0; cursor: pointer; }
  .row-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .row-line { display: flex; align-items: center; gap: 6px; }
  .row-name { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--ga-ink-0, #eef0f4); font-size: var(--ga-text-body, 13px); font-weight: var(--ga-weight-control, 600); }
  .row-sub { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--ga-ink-2, #888); font-family: var(--ga-font-mono, ui-monospace, monospace); font-size: 10.5px; }
  .row-actions { display: flex; gap: 6px; margin-top: 5px; }
  .chip {
    flex: 0 0 auto; padding: 1px 6px;
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.15)); border-radius: 3px;
    font-family: var(--ga-font-mono, ui-monospace, monospace); font-size: 10px; font-weight: 500;
    color: var(--ga-ink-2, #999); background: rgba(255, 255, 255, 0.03);
  }
  .chip-live { color: var(--ga-green, #46d18a); border-color: color-mix(in srgb, var(--ga-green, #46d18a) 40%, transparent); background: color-mix(in srgb, var(--ga-green, #46d18a) 8%, transparent); }
  .chip-live.dropping { color: #f0a35e; border-color: color-mix(in srgb, #f0a35e 45%, transparent); background: color-mix(in srgb, #f0a35e 9%, transparent); }
  .chip-missing { color: #ff8a7a; border-color: color-mix(in srgb, #ff5a4a 55%, transparent); background: color-mix(in srgb, #ff5a4a 10%, transparent); }
  .chip-ndi { color: var(--ga-blue-300, #8aa4ff); border-color: color-mix(in srgb, var(--ga-blue-300, #8aa4ff) 45%, transparent); }

  .add-screen {
    width: 100%; height: var(--ga-control-h, 26px); padding: 0 10px;
    background: transparent;
    border: 1px dashed var(--ga-line-2, rgba(255, 255, 255, 0.14));
    border-radius: var(--ga-r-soft, 6px);
    color: var(--ga-ink-1, #ccc);
    font-size: var(--ga-text-control, 12px); font-weight: var(--ga-weight-control, 600); font-family: inherit;
    cursor: pointer;
  }
  .add-screen.solid { border-style: solid; color: var(--ga-ink-0, #fff); }
  .add-screen:hover:not(:disabled) { border-color: var(--ga-line-3, rgba(255, 255, 255, 0.24)); }
  .add-screen:disabled { opacity: 0.4; cursor: not-allowed; }
  .missing-note { margin: 2px 0; font-size: var(--ga-text-meta, 11px); color: var(--ga-ink-2, #888); line-height: 1.45; }

  .fold {
    padding: 0 8px;
    background: rgba(255, 255, 255, 0.02);
    border: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07));
    border-radius: var(--ga-r-hard, 4px);
  }
  .fold[open] { padding-bottom: 8px; }
  .fold summary {
    display: flex; align-items: center; gap: 8px;
    min-height: 30px; padding: 0;
    font-size: var(--ga-text-eyebrow, 10px); font-weight: 700;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em); text-transform: uppercase;
    color: var(--ga-ink-2, #888); cursor: pointer;
  }
  .fold summary:hover { color: var(--ga-ink-0, #eef0f4); }
  .fold-val { margin-left: auto; font-family: var(--ga-font-mono, ui-monospace, monospace); font-size: 11px; font-weight: 500; letter-spacing: 0; text-transform: none; color: var(--ga-ink-1, #bbb); max-width: 50%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .master-row { display: flex; align-items: center; gap: 6px; margin-top: 6px; }
  .master-num {
    width: 70px; height: var(--ga-control-h, 26px); padding: 0 6px;
    background: var(--ga-slot, rgba(0, 0, 0, 0.3));
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12)); border-radius: var(--ga-r-hard, 3px);
    color: var(--ga-ink-0, #ddd); font-family: var(--ga-font-mono, ui-monospace, monospace); font-size: var(--ga-text-control, 12px);
  }
  .dim-x { color: var(--ga-ink-2, #666); font-family: var(--ga-font-mono, ui-monospace, monospace); }
  .mini-btn {
    flex: 1; height: var(--ga-control-h-sm, 22px); padding: 0 8px;
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12)); border-radius: var(--ga-r-hard, 3px);
    color: var(--ga-ink-1, #ccc);
    font-size: var(--ga-text-control, 12px); font-weight: var(--ga-weight-control, 600); font-family: inherit;
    cursor: pointer; white-space: nowrap;
  }
  .row-actions .mini-btn { flex: 0 0 auto; color: var(--ga-ink-0, #eee); }
  .mini-btn:hover:not(:disabled) { border-color: var(--ga-line-3, rgba(255, 255, 255, 0.24)); color: var(--ga-ink-0, #fff); }
  .mini-btn:disabled { opacity: 0.4; cursor: not-allowed; }
  .hint { margin: 6px 0 0; font-size: var(--ga-text-meta, 11px); line-height: 1.45; color: var(--ga-ink-2, #777); }
  .check-row { display: flex; align-items: center; gap: 8px; margin-top: 6px; font-size: var(--ga-text-control, 12px); color: var(--ga-ink-1, #ccc); cursor: pointer; }
  .check-row input { margin: 0; }
  .seg { display: flex; gap: 2px; margin-top: 8px; padding: 2px; background: var(--ga-slot, rgba(0, 0, 0, 0.3)); border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12)); border-radius: var(--ga-r-hard, 4px); }
  .seg button { flex: 1; height: 20px; background: none; border: 1px solid transparent; border-radius: 3px; color: var(--ga-ink-1, #ccc); font-size: var(--ga-text-control, 12px); font-family: inherit; cursor: pointer; }
  .seg button.on { background: var(--ga-selection-bg, rgba(82, 120, 255, 0.16)); border-color: var(--ga-selection-line, #5278ff); color: var(--ga-selection-ink, #e0e8ff); }
  .setup-name {
    flex: 1; min-width: 0; height: var(--ga-control-h, 26px); padding: 0 8px;
    background: var(--ga-slot, #060504);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12)); border-radius: var(--ga-r-hard, 3px);
    color: var(--ga-ink-0, #d1d5db); font-size: var(--ga-text-control, 12px);
  }
  .setup-default-row {
    display: flex; align-items: center; gap: 6px; margin-top: 8px; padding: 6px;
    border: 1px solid color-mix(in srgb, var(--ga-green, #46d18a) 35%, transparent);
    border-radius: var(--ga-r-hard, 3px);
    background: color-mix(in srgb, var(--ga-green, #46d18a) 7%, transparent);
  }
  .setup-default-label { flex: 1; min-width: 0; font-size: var(--ga-text-meta, 11px); color: var(--ga-ink-1, #9ca3af); }
  .setup-default-label strong { color: var(--ga-ink-0, #d1d5db); }
  .setup-summary { display: block; font-size: var(--ga-text-meta, 11px); font-weight: 500; color: var(--ga-ink-2, #6b7280); }
  .setup-list { margin-top: 8px; display: flex; flex-direction: column; gap: 4px; }
  .setup-row { display: flex; align-items: center; gap: 4px; padding: 4px 6px; border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12)); border-radius: var(--ga-r-hard, 3px); }
  .setup-row-name { flex: 1; min-width: 0; font-size: var(--ga-text-control, 12px); font-weight: var(--ga-weight-control, 600); color: var(--ga-ink-0, #d1d5db); overflow: hidden; text-overflow: ellipsis; }
  .setup-feedback { margin-top: 8px; font-size: var(--ga-text-meta, 11px); color: var(--ga-green, #46d18a); }
  .row-act { background: transparent; border: none; color: var(--ga-ink-2, #888); cursor: pointer; padding: 0 4px; font-size: 12px; line-height: 1; }
  .row-act:hover { color: var(--ga-ink-0, #fff); }
  .row-act.danger:hover { color: var(--ga-rec, #ff6464); }
  .inspector-section { margin-top: 8px; border-top: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07)); padding-top: 10px; }
  .inspector-empty { padding: 20px 12px; color: var(--ga-ink-2, #666); font-size: var(--ga-text-meta, 11px); text-align: center; line-height: 1.5; }
</style>
