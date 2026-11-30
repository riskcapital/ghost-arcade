<script lang="ts">
  /**
   * ScreenInspector — the selected Screen, in three tabs.
   *
   *   Output       where it goes (Display / Syphon|Spout / NDI), the display,
   *                its signal, rotation, source, the window. Dome sections
   *                only when the dome is on (or this Screen uses one).
   *   Geometry     input crop, alignment (Off / Corners / Mesh) edited with
   *                full-size handles on the canvas, projector keystone, masks.
   *   Blend & Color  one seam blend for the edges this Screen shares with a
   *                neighbour (outer edges stay hard), the grade, black lift,
   *                and test images.
   *
   * All edits go through `screenActions.update(id, partial)` so the settings
   * store stays the single mutation point.
   */
  import ProjectorCalibrationPanel from './ProjectorCalibrationPanel.svelte';
  import { onMount } from 'svelte';
  import type { OutputSlice } from '../stores/settings';
  import { displayFingerprint, resolveStoredDisplay, type DisplayInfo } from '../output/displayAssignment';
  import { screens, screenActions, selectedScreenId, selectedScreenMaskId, screenMaskPlacing } from '../stores/screens';
  import { recordDiscreteAction, scheduleHistorySnapshot } from '../stores/historyHooks';
  import { isDesktopApp, getTextureShareLabel, getNdiBridge } from '$lib/bridge';
  import { MirrorMeshError, parseMirrorMesh } from '../output/mirrorMesh';
  import { DEFAULT_DOME_PROJECTOR, domeProjectorOf, type DomeProjector } from '../output/domeMath';
  import { settings } from '../stores/settings';
  import { projectionSimScene } from '../projectionSim/store';
  import { coreNdiScreensActive } from '../stores/screenOutputStatus';
  import { leftSidebarTab } from '../stores/uiState';
  import { overlapBandValid, pairedOverlapPatches, type OverlapBand } from '../output/projectorCalibration';
  import { detectSeams, outerEdgeBlendFix, seamBlendPatches, seamWidthPatches } from '../outputs/rigLayouts';
  import { controlDisplay, displayNumber, displayPixels, outputDisplays, shortDisplayName } from '../outputs/displayMap';
  import { screenChip } from '../outputs/outputsStatus';
  import { identifyDisplays, missingSince, rigSetupOpen, rigSetupStep, screenStats, stopWaiting, wantedScreenIds } from '../outputs/outputsLive';

  let ndiAvailable = $state(false);
  let ndiReason = $state('Checking NDI output support…');
  onMount(async () => {
    try {
      const r = await getNdiBridge()?.outputStatus?.();
      ndiAvailable = !!r?.available;
      ndiReason = r?.reason || 'NDI output requires the desktop app and optional NDI runtime.';
    } catch { ndiAvailable = false; ndiReason = 'Could not check NDI output support. See Settings → Output → NDI Output.'; }
  });

  interface Props {
    screen: OutputSlice;
    displays: DisplayInfo[];
    openWindowIds: string[];
    onOpenOnDisplay: (s: OutputSlice) => void;
    onCloseOnDisplay: (s: OutputSlice) => void;
    onRefreshDisplays: () => void;
  }
  let { screen, displays, openWindowIds, onOpenOnDisplay, onCloseOnDisplay, onRefreshDisplays }: Props = $props();

  const tsLabel = getTextureShareLabel();
  type Tab = 'output' | 'geometry' | 'blend';
  let tab = $state<Tab>('output');
  let moreOpen = $state(false);
  let nameInput = $state<HTMLInputElement | null>(null);

  const sendTo = $derived<'display' | 'texshare' | 'ndi'>(
    (screen.targetType ?? 'sender') === 'display' ? 'display' : screen.outputType === 'ndi' ? 'ndi' : 'texshare',
  );
  // The display this Screen goes to now: its stored id, or the display its
  // fingerprint matches when the ids were renumbered or swapped.
  const routedDisplay = $derived(resolveStoredDisplay(displays, screen.displayId, screen.displayFingerprint));
  const displayMissing = $derived(screen.displayId != null && displays.length > 0 && !routedDisplay);
  const control = $derived(controlDisplay(displays));
  const isOpen = $derived(openWindowIds.includes(screen.id));
  const chip = $derived(screenChip(screen, { displays, openIds: openWindowIds, wantedIds: $wantedScreenIds, stats: $screenStats }));
  const stats = $derived($screenStats[screen.id]);
  /** Displays offered: the outputs, and this computer's own only if already chosen. */
  const displayChoices = $derived([
    ...outputDisplays(displays),
    ...(control && routedDisplay?.id === control.id ? [control] : []),
  ]);

  const mapSimProjector = $derived(
    screen.mapSimProjectorId
      ? $projectionSimScene.projectors.find((p) => p.id === screen.mapSimProjectorId) ?? null
      : null,
  );

  function update(partial: Partial<OutputSlice>) {
    screenActions.update(screen.id, partial);
    scheduleHistorySnapshot(`screen:${screen.id}:${Object.keys(partial).sort().join(',')}`);
  }

  // ─── Output ─────────────────────────────────────────────────────────
  function setSendTo(kind: 'display' | 'texshare' | 'ndi') {
    if (kind === 'display') update({ targetType: 'display', outputType: undefined });
    else update({ targetType: 'sender', outputType: kind === 'ndi' ? 'ndi' : undefined, displayId: null });
    recordDiscreteAction();
  }
  function pickDisplay(value: string) {
    const picked = value === '' ? null : displays.find((d) => d.id === parseInt(value)) ?? null;
    update({ displayId: picked?.id ?? null, displayFingerprint: picked ? displayFingerprint(picked, displays) : null });
    recordDiscreteAction();
  }
  function displayOptionLabel(d: DisplayInfo): string {
    if (control && d.id === control.id) return 'This computer (covers the editor)';
    const make = shortDisplayName(d);
    return [`Display ${displayNumber(displays, d.id)}`, make].filter(Boolean).join(' · ');
  }
  function signal(d: DisplayInfo | null): string {
    if (!d) return '';
    const px = displayPixels(d);
    const hz = typeof d.refreshRate === 'number' && d.refreshRate > 0 ? ` · ${Math.round(d.refreshRate)} Hz` : '';
    return `${px.width} × ${px.height}${hz}`;
  }
  function chipText(): string {
    switch (chip.kind) {
      case 'live': return chip.fps !== null ? `${chip.fps} fps` : 'Live';
      case 'missing': return 'Missing';
      case 'ndi': return 'NDI';
      case 'texshare': return tsLabel;
      case 'off': return 'Off';
      default: return 'Closed';
    }
  }
  function reassign() { rigSetupStep.set(2); rigSetupOpen.set(true); }

  function rename() {
    moreOpen = false;
    nameInput?.focus();
    nameInput?.select();
  }
  function duplicate() {
    moreOpen = false;
    const id = screenActions.duplicate(screen.id);
    if (id) selectedScreenId.set(id);
  }
  function remove() {
    moreOpen = false;
    screenActions.remove(screen.id);
  }

  // ─── Dome ───────────────────────────────────────────────────────────
  let mirrorMeshInput: HTMLInputElement | null = $state(null);
  let mirrorMeshError = $state('');
  async function importMirrorMesh(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      const mesh = parseMirrorMesh(await file.arrayBuffer(), file.name);
      mirrorMeshError = '';
      screenActions.update(screen.id, { mirrorMesh: mesh, mirrorMeshEnabled: true });
      recordDiscreteAction();
    } catch (error) {
      mirrorMeshError = error instanceof MirrorMeshError ? error.message : `Could not read ${file.name}.`;
    }
  }
  function removeMirrorMesh() {
    mirrorMeshError = '';
    screenActions.update(screen.id, { mirrorMesh: null });
    recordDiscreteAction();
  }
  let projector = $derived(screen.domeProjector ? domeProjectorOf(screen.domeProjector) : null);
  function setProjector(patch: Partial<DomeProjector>) {
    update({ domeProjector: { ...(projector ?? DEFAULT_DOME_PROJECTOR), ...patch } });
  }
  /** Dome sections only when the dome is on, or this Screen already uses one. */
  const showDome = $derived($settings.output.domeEnabled || !!projector?.enabled || !!screen.mirrorMesh);

  const PROJECTOR_ROWS: { key: keyof DomeProjector; label: string; title: string; min: number; max: number; step: number; unit: string }[] = [
    { key: 'mountAzimuth', label: 'Mounted at', title: 'Around the dome from the front, where the projector sits', min: -180, max: 180, step: 1, unit: '°' },
    { key: 'mountElevation', label: 'Mount height', title: 'Up from the spring line of the dome, as seen from its center', min: -45, max: 80, step: 1, unit: '°' },
    { key: 'mountDistance', label: 'Out from center', title: '0 at the center of the dome, 1 at the dome itself', min: 0, max: 0.98, step: 0.01, unit: '' },
    { key: 'aimAzimuth', label: 'Aims at', title: 'Around the dome from the front, where the lens points', min: -180, max: 180, step: 1, unit: '°' },
    { key: 'aimElevation', label: 'Aim up', title: 'Up from the horizon, where the lens points', min: -30, max: 90, step: 1, unit: '°' },
    { key: 'roll', label: 'Turn', title: 'The projector turned about its lens axis', min: -180, max: 180, step: 1, unit: '°' },
    { key: 'throw', label: 'Throw', title: 'How wide the lens throws the frame, across', min: 10, max: 160, step: 0.5, unit: '°' },
    { key: 'lensShift', label: 'Lens shift', title: 'The frame moved up (or down) off the lens axis, in half frames', min: -1.5, max: 1.5, step: 0.01, unit: '' },
  ];
  const FRAMES = [
    { label: '16:9', aspect: 16 / 9 },
    { label: '16:10', aspect: 16 / 10 },
    { label: '4:3', aspect: 4 / 3 },
    { label: '1:1', aspect: 1 },
  ];
  function wrapDeg(value: number): number {
    return ((((value + 180) % 360) + 360) % 360) - 180;
  }

  // ─── Numbers ────────────────────────────────────────────────────────
  function clampNumber(value: number, min: number, max: number) {
    return Math.max(min, Math.min(max, Number.isFinite(value) ? value : min));
  }
  function numberFromEvent(e: Event, fallback = 0) {
    const value = parseFloat((e.target as HTMLInputElement).value);
    return Number.isFinite(value) ? value : fallback;
  }
  function updateNumber(key: keyof OutputSlice, value: number, min: number, max: number) {
    update({ [key]: clampNumber(value, min, max) } as Partial<OutputSlice>);
  }
  function updatePercent(key: keyof OutputSlice, value: number, min: number, max: number) {
    updateNumber(key, value / 100, min, max);
  }

  // ─── Geometry ───────────────────────────────────────────────────────
  const masterW = $derived($settings.output.masterCanvasWidth || 1920);
  const masterH = $derived($settings.output.masterCanvasHeight || 1080);
  function setCropPx(key: 'cropX' | 'cropY' | 'cropW' | 'cropH', px: number) {
    const total = key === 'cropX' || key === 'cropW' ? masterW : masterH;
    const min = key === 'cropW' || key === 'cropH' ? 0.01 : 0;
    update({ [key]: clampNumber(px / total, min, 1) } as Partial<OutputSlice>);
    recordDiscreteAction();
  }
  /** Its share of a side-by-side row, by its place among the enabled Screens. */
  function fitToSlot() {
    const active = $screens.filter((s) => s.enabled);
    const n = Math.max(1, active.length);
    const i = Math.max(0, active.findIndex((s) => s.id === screen.id));
    update({ cropX: i / n, cropY: 0, cropW: 1 / n, cropH: 1 });
    recordDiscreteAction();
  }
  function wholeCanvas() {
    update({ cropX: 0, cropY: 0, cropW: 1, cropH: 1 });
    recordDiscreteAction();
  }
  const alignMode = $derived(screen.warpMode ?? 'rect');
  /** The warp drawn in the Screen's own box, for the small preview. */
  const alignPreview = $derived.by(() => {
    const W = 240, H = 90;
    const nx = (x: number) => 20 + ((x - screen.cropX) / Math.max(1e-6, screen.cropW)) * (W - 40);
    const ny = (y: number) => 10 + ((y - screen.cropY) / Math.max(1e-6, screen.cropH)) * (H - 20);
    if (alignMode === 'corners' && screen.corners) {
      const c = screen.corners;
      const pts = [c.topLeft, c.topRight, c.bottomRight, c.bottomLeft].map((p) => ({ x: nx(p.x), y: ny(p.y) }));
      return { pts, lines: [] as string[] };
    }
    if (alignMode === 'mesh' && screen.meshGrid) {
      const g = screen.meshGrid;
      const at = (r: number, col: number) => g.points[r]![col]!;
      const lines: string[] = [];
      for (let r = 0; r < g.rows; r++) lines.push(Array.from({ length: g.cols }, (_, col) => `${nx(at(r, col).x)},${ny(at(r, col).y)}`).join(' '));
      for (let col = 0; col < g.cols; col++) lines.push(Array.from({ length: g.rows }, (_, r) => `${nx(at(r, col).x)},${ny(at(r, col).y)}`).join(' '));
      return { pts: [] as { x: number; y: number }[], lines };
    }
    return { pts: [{ x: 20, y: 10 }, { x: W - 20, y: 10 }, { x: W - 20, y: H - 10 }, { x: 20, y: H - 10 }], lines: [] as string[] };
  });
  function editOnCanvas() {
    leftSidebarTab.set('screens');
    selectedScreenId.set(screen.id);
    if (alignMode === 'rect') screenActions.setWarpMode(screen.id, 'corners');
  }
  function selectMask(maskId: string) {
    if ($selectedScreenMaskId !== maskId) screenMaskPlacing.set(false);
    selectedScreenMaskId.set(maskId);
  }

  // ─── Seam blend ─────────────────────────────────────────────────────
  const EDGE_NAME = { left: 'Left edge', right: 'Right edge', top: 'Top edge', bottom: 'Bottom edge' } as const;
  const BLEND_KEY = { left: 'edgeBlendLeft', right: 'edgeBlendRight', top: 'edgeBlendTop', bottom: 'edgeBlendBottom' } as const;
  const seams = $derived(detectSeams($screens)[screen.id] ?? null);
  const seamEdges = $derived(
    seams ? (['left', 'right', 'top', 'bottom'] as const).filter((e) => seams[e] > 0) : [],
  );
  const maxOverlap = $derived(seams ? Math.max(0, ...seamEdges.map((e) => seams[e])) : 0);
  const band = $derived(screen.overlapBand?.enabled && overlapBandValid(screen.overlapBand) ? screen.overlapBand : null);
  const seamOn = $derived(!!band || seamEdges.some((e) => Number(screen[BLEND_KEY[e]] ?? 0) > 0));
  /** The seam's width as a share of this Screen: the band's, else the crops' overlap. */
  const seamWidth = $derived(band ? (band.endTop - band.startTop) / Math.max(1e-6, screen.cropW) : maxOverlap);
  const outerRamps = $derived(outerEdgeBlendFix($screens)[screen.id] ?? null);
  /** Two Screens side by side: the seam can be angled (the paired overlap band). */
  const pairPartner = $derived.by(() => {
    const edge = seamEdges.find((e) => e === 'left' || e === 'right');
    if (!edge || seamEdges.length !== 1 || !seams) return null;
    return $screens.find((s) => s.id === seams.partners[edge]) ?? null;
  });
  const seamAngle = $derived.by(() => {
    if (!band) return 0;
    const top = (band.startTop + band.endTop) / 2;
    const bottom = (band.startBottom + band.endBottom) / 2;
    return Math.round((Math.atan(((top - bottom) * masterW) / masterH) * 180) / Math.PI);
  });

  function applyPatches(patches: Record<string, Partial<OutputSlice>>) {
    for (const [id, patch] of Object.entries(patches)) screenActions.update(id, patch);
  }

  /** Seam blend on (ramps across the whole overlap) or off. */
  function setSeam(enabled: boolean) {
    if (band && pairPartner && !enabled) disableBand(pairPartner);
    applyPatches(seamBlendPatches($screens, screen.id, { enabled }) as Record<string, Partial<OutputSlice>>);
  }

  function disableBand(partner: OutputSlice) {
    if (screen.overlapBand) screenActions.update(screen.id, { overlapBand: { ...screen.overlapBand, enabled: false } });
    if (partner.overlapBand) screenActions.update(partner.id, { overlapBand: { ...partner.overlapBand, enabled: false } });
  }

  /** Width: the crops move so they overlap by exactly this much, and the ramps follow. */
  function setSeamWidth(width: number) {
    if (band && pairPartner) setAngledSeam(width * screen.cropW, seamAngle);
    else applyPatches(seamWidthPatches($screens, screen.id, width) as Record<string, Partial<OutputSlice>>);
  }

  /** Angle: 0 is the plain ramps; anything else tilts the seam (the paired overlap band). */
  function setSeamAngle(angle: number) {
    const partner = pairPartner;
    if (!partner) return;
    const overlap = seamWidth * screen.cropW;
    if (angle === 0) {
      if (!band) return;
      disableBand(partner);
      // Back to straight ramps over a matching overlap, about the same centre.
      const fresh = $screens.map((s) => (s.id === screen.id || s.id === partner.id ? { ...s, overlapBand: undefined } : s));
      applyPatches(seamWidthPatches(fresh, screen.id, overlap / screen.cropW) as Record<string, Partial<OutputSlice>>);
      return;
    }
    setAngledSeam(overlap, angle);
  }

  /** The seam as a band `overlap` wide (canvas share) through its centre, tilted by `angle` degrees. */
  function setAngledSeam(overlap: number, angle: number) {
    const partner = pairPartner;
    if (!partner) return;
    const selfLeft = screen.cropX < partner.cropX;
    const left = selfLeft ? screen : partner;
    const right = selfLeft ? partner : screen;
    const center = band
      ? (band.startTop + band.endTop + band.startBottom + band.endBottom) / 4
      : (right.cropX + left.cropX + left.cropW) / 2;
    const half = Math.max(0.002, overlap / 2);
    const shift = (Math.tan((angle * Math.PI) / 180) * masterH) / masterW / 2;
    const clamp = (v: number) => Math.max(0, Math.min(1, v));
    const next: OverlapBand = {
      enabled: true,
      side: selfLeft ? 'left' : 'right',
      startTop: clamp(center + shift - half), endTop: clamp(center + shift + half),
      startBottom: clamp(center - shift - half), endBottom: clamp(center - shift + half),
      gamma: screen.edgeBlendGamma,
    };
    if (!overlapBandValid(next)) return;
    const flat = { edgeBlendLeft: 0, edgeBlendRight: 0, edgeBlendTop: 0, edgeBlendBottom: 0, warpMode: 'rect' as const };
    for (const [id, patch] of Object.entries(pairedOverlapPatches(next, screen.id, partner.id))) screenActions.update(id, { ...flat, ...patch });
  }

  function setSeamGamma(gamma: number) {
    const g = clampNumber(gamma, 1, 4);
    if (band && pairPartner) {
      screenActions.update(screen.id, { edgeBlendGamma: g, overlapBand: { ...band, gamma: g } });
      if (pairPartner.overlapBand) screenActions.update(pairPartner.id, { edgeBlendGamma: g, overlapBand: { ...pairPartner.overlapBand, gamma: g } });
    } else {
      applyPatches(seamBlendPatches($screens, screen.id, { enabled: seamOn, gamma: g }) as Record<string, Partial<OutputSlice>>);
      if (!seamOn) screenActions.update(screen.id, { edgeBlendGamma: g });
    }
    scheduleHistorySnapshot(`screen-seam:${screen.id}:gamma`);
  }

  // ─── Color ──────────────────────────────────────────────────────────
  const blackLift = $derived(Math.max(screen.blackLevelR ?? 0, screen.blackLevelG ?? 0, screen.blackLevelB ?? 0));
  function setBlackLift(value: number) {
    const v = clampNumber(value, 0, 0.1);
    update({ blackLevelR: v, blackLevelG: v, blackLevelB: v });
  }
  function resetColor() {
    update({ brightness: 1, contrast: 1, gamma: 1, blackLevelR: 0, blackLevelG: 0, blackLevelB: 0, blackLevelFeather: 0.5 });
    recordDiscreteAction();
  }
  const testPattern = $derived($settings.output.testPattern ?? 'none');
  function toggleTest(pattern: 'color-bars' | 'gradient' | 'white') {
    settings.update((s) => ({ ...s, output: { ...s.output, testPattern: s.output.testPattern === pattern ? 'none' : pattern } }));
  }
</script>

<div data-help-page="masks-slices" class="inspector">
  <header class="insp-head">
    <input
      class="title-input"
      bind:this={nameInput}
      value={screen.name}
      aria-label="Screen name"
      onchange={(e) => { update({ name: (e.target as HTMLInputElement).value }); recordDiscreteAction(); }}
    />
    <span class="chip chip-{chip.kind}" class:dropping={chip.kind === 'live' && chip.dropping}>{chipText()}</span>
    <span class="more-wrap">
      <button class="icon-btn" aria-label="More for {screen.name}" aria-expanded={moreOpen} onclick={() => (moreOpen = !moreOpen)}>···</button>
      {#if moreOpen}
        <div class="more-menu" role="menu">
          <button role="menuitem" onclick={rename}>Rename</button>
          <button role="menuitem" onclick={duplicate}>Duplicate</button>
          <button role="menuitem" class="danger" onclick={remove}>Remove</button>
        </div>
      {/if}
    </span>
  </header>

  <div class="tabs" role="tablist" aria-label="Screen settings">
    <button role="tab" aria-selected={tab === 'output'} class:on={tab === 'output'} onclick={() => (tab = 'output')}>Output</button>
    <button role="tab" aria-selected={tab === 'geometry'} class:on={tab === 'geometry'} onclick={() => (tab = 'geometry')}>Geometry</button>
    <button role="tab" aria-selected={tab === 'blend'} class:on={tab === 'blend'} onclick={() => (tab = 'blend')}>Blend &amp; Color</button>
  </div>

  {#if tab === 'output'}
    <section class="rows">
      <div class="row">
        <span class="lbl">Send to</span>
        <span class="seg" role="group" aria-label="Send to">
          <button class:on={sendTo === 'display'} disabled={!isDesktopApp} onclick={() => setSendTo('display')}>Display</button>
          <button class:on={sendTo === 'texshare'} onclick={() => setSendTo('texshare')}>{tsLabel}</button>
          <button class:on={sendTo === 'ndi'} disabled={!ndiAvailable && sendTo !== 'ndi'} title={ndiAvailable ? '' : ndiReason} onclick={() => setSendTo('ndi')}>NDI</button>
        </span>
      </div>

      {#if sendTo === 'display'}
        <div class="row">
          <span class="lbl">Display</span>
          <select value={routedDisplay ? String(routedDisplay.id) : ''} onchange={(e) => pickDisplay((e.target as HTMLSelectElement).value)} aria-label="Display">
            <option value="">{displayMissing ? 'Unplugged: pick a display' : 'Pick a display'}</option>
            {#each displayChoices as d (d.id)}
              <option value={String(d.id)}>{displayOptionLabel(d)}</option>
            {/each}
          </select>
          <button class="icon-btn num" title="Flash a number on every display" onclick={() => identifyDisplays()}>
            {routedDisplay ? displayNumber(displays, routedDisplay.id) || '·' : '?'}
          </button>
        </div>
        {#if routedDisplay}
          <div class="row"><span class="lbl">Signal</span><span class="val mono">{stats?.width && stats?.height ? `${stats.width} × ${stats.height}` : signal(routedDisplay)}</span></div>
        {/if}
        {#if displayMissing}
          <div class="missing-box">
            <strong>Display unplugged.</strong>
            <span>This Screen waits for it and reopens on it when it is back. It never moves to another display by itself.</span>
            <div class="btn-row">
              <button class="chip-btn" onclick={reassign}>Reassign…</button>
              <button class="chip-btn" onclick={() => stopWaiting(screen.id)}>Turn off</button>
              <button class="chip-btn" onclick={onRefreshDisplays}>Check again</button>
            </div>
          </div>
        {:else if routedDisplay && control && routedDisplay.id === control.id}
          <p class="warn-banner">This is the screen the editor runs on. Opening here covers it; press <kbd>Esc</kbd> in the Screen window to close it.</p>
        {/if}
      {:else}
        <div class="row">
          <span class="lbl">Sender</span>
          <input type="text" value={screen.spoutName} aria-label="Sender name" oninput={(e) => update({ spoutName: (e.target as HTMLInputElement).value })} />
        </div>
        {#if sendTo === 'ndi'}
          {#if !ndiAvailable}<p class="ndi-attribution">{ndiReason}</p>
          {:else if !$coreNdiScreensActive}<p class="ndi-attribution">Sends one full composition. This screen’s crop and warp do not apply to NDI.</p>{/if}
          <p class="ndi-attribution"><a href="https://ndi.video/" target="_blank" rel="noreferrer">NDI®</a> is a registered trademark of Vizrt NDI AB.</p>
        {/if}
      {/if}

      <div class="row">
        <span class="lbl">Rotation</span>
        <span class="seg mono" role="group" aria-label="Rotation">
          {#each [0, 90, 180, 270] as r}
            <button class:on={screen.rotation === r} onclick={() => { update({ rotation: r as 0 | 90 | 180 | 270 }); recordDiscreteAction(); }}>{r}°</button>
          {/each}
        </span>
      </div>

      <div class="row" title="Fast: the Screen shows its part of the canvas. Sharp: it redraws every layer at the display's own resolution, sharper when a small part of the canvas fills a big display but much heavier on the GPU. Auto: sharp only when the part is enlarged a lot.">
        <span class="lbl">Detail</span>
        <span class="seg" role="group" aria-label="Detail">
          <button class:on={!screen.fullDetail} onclick={() => { update({ fullDetail: false }); recordDiscreteAction(); }}>Fast</button>
          <button class:on={screen.fullDetail === 'auto'} onclick={() => { update({ fullDetail: 'auto' }); recordDiscreteAction(); }}>Auto</button>
          <button class:on={screen.fullDetail === true} onclick={() => { update({ fullDetail: true }); recordDiscreteAction(); }}>Sharp</button>
        </span>
      </div>

      <div class="row">
        <span class="lbl">Source</span>
        <select aria-label="Screen source" value={screen.mapSimProjectorId ?? ''}
          onchange={(e) => { const v = (e.target as HTMLSelectElement).value; update({ mapSimProjectorId: v || null }); recordDiscreteAction(); }}>
          <option value="">Master canvas</option>
          {#each $projectionSimScene.projectors as p (p.id)}
            <option value={p.id}>Map Sim: {p.name}</option>
          {/each}
          {#if screen.mapSimProjectorId && !mapSimProjector}
            <option value={screen.mapSimProjectorId}>Map Sim: missing projector</option>
          {/if}
        </select>
      </div>
      {#if screen.mapSimProjectorId}
        <p class="hint">
          {#if mapSimProjector}
            Shows what {mapSimProjector.name} must emit: the 3D model through its lens with the content mapped on. Calibrate it in Map Sim.
          {:else}
            The Map Sim projector this Screen showed is gone. Pick another source.
          {/if}
          {#if sendTo !== 'display'}Map Sim views render on display outputs; set Send to Display.{/if}
        </p>
      {/if}

      {#if sendTo === 'display'}
        <div class="row">
          <span class="lbl">Window</span>
          {#if isOpen}
            <button class="chip-btn" onclick={() => onCloseOnDisplay(screen)}>Close</button>
            <span class="val mono"><span class="led on"></span>open{chip.kind === 'live' && chip.fps !== null ? ` · ${chip.fps} fps` : ''}</span>
          {:else}
            <button class="chip-btn" disabled={screen.displayId == null || displayMissing} onclick={() => onOpenOnDisplay(screen)}>Open</button>
            <span class="val mono">{chip.kind === 'missing' && $missingSince[screen.id] ? 'waiting' : 'closed'}</span>
          {/if}
        </div>
      {/if}
    </section>

    {#if showDome}
      <!-- Dome projector: this Screen as one projector of a dome rig; the
           core traces its pixels onto the dome in place of its slice. -->
      <section class="sec">
        <h4>Dome projector</h4>
        <label class="field check-field">
          <input type="checkbox" checked={!!projector?.enabled}
            onchange={(e) => { setProjector({ enabled: (e.target as HTMLInputElement).checked }); recordDiscreteAction(); }} />
          <span>This Screen is a projector of the dome</span>
        </label>
        {#if projector?.enabled}
          {#if !$settings.output.domeEnabled}
            <p class="hint">Turn on the dome output (Dome output, above) so it has a dome to show.</p>
          {/if}
          {#each PROJECTOR_ROWS as row (row.key)}
            {@const value = row.key === 'mountAzimuth' || row.key === 'aimAzimuth' ? wrapDeg(projector[row.key] as number) : (projector[row.key] as number)}
            <label class="field projector-row" title={row.title}>
              <span class="lbl">{row.label}</span>
              <input type="range" min={row.min} max={row.max} step={row.step} value={value}
                oninput={(e) => setProjector({ [row.key]: Number((e.target as HTMLInputElement).value) })} />
              <em>{row.unit ? `${Math.round(value)}${row.unit}` : value.toFixed(2)}</em>
            </label>
          {/each}
          <label class="field">
            <span class="lbl">Frame</span>
            <select value={FRAMES.reduce((best, frame) => (Math.abs(frame.aspect - projector.aspect) < Math.abs(best.aspect - projector.aspect) ? frame : best)).label}
              onchange={(e) => { setProjector({ aspect: FRAMES.find((frame) => frame.label === (e.target as HTMLSelectElement).value)?.aspect ?? 16 / 9 }); recordDiscreteAction(); }}>
              {#each FRAMES as frame (frame.label)}
                <option value={frame.label}>{frame.label}</option>
              {/each}
            </select>
          </label>
          <p class="hint">Its footprint shows on the dome picture. While this is on, the Screen's slice, warp, blend and masks are not used; the rig blends itself (Dome output, Projectors).</p>
        {/if}
      </section>

      <!-- Mirror dome: one projector bouncing off a spherical mirror, through
           a warp mesh in Paul Bourke's format. -->
      <section class="sec">
        <div class="section-row">
          <h4>Mirror dome</h4>
          <button class="section-action" onclick={() => mirrorMeshInput?.click()}>{screen.mirrorMesh ? 'Replace mesh' : 'Import mesh'}</button>
        </div>
        <input bind:this={mirrorMeshInput} type="file" accept=".data,.txt,.mesh,.map,.bin" hidden onchange={importMirrorMesh} />
        {#if screen.mirrorMesh}
          <label class="field check-field">
            <input type="checkbox" checked={screen.mirrorMeshEnabled !== false}
              onchange={(e) => { screenActions.update(screen.id, { mirrorMeshEnabled: (e.target as HTMLInputElement).checked }); recordDiscreteAction(); }} />
            <span>Draw the dome through the mesh</span>
          </label>
          <p class="hint">
            {screen.mirrorMesh.name}: {screen.mirrorMesh.cols} by {screen.mirrorMesh.rows} points,
            {screen.mirrorMesh.drawnCells} cells drawn, made for a {screen.mirrorMesh.aspect.toFixed(2)}:1 projector.
            {#if screen.mirrorMeshEnabled !== false}This Screen's slice, warp, blend and masks are not used while it is on.{/if}
          </p>
          {#if screen.mirrorMeshEnabled !== false && !$settings.output.domeEnabled}
            <p class="hint">Turn on the dome output (Dome output, above) so the mesh gets a dome picture. Until then it shows the canvas.</p>
          {/if}
          <div class="preset-strip"><button class="chip-btn" onclick={removeMirrorMesh}>Remove mesh</button></div>
        {:else}
          <p class="hint">For one projector and a spherical mirror. Import the warp mesh made for your projector, mirror and dome (Paul Bourke's mesh format, from meshmapper or the dome's maker), and this Screen shows the dome picture through it.</p>
        {/if}
        {#if mirrorMeshError}<p class="hint mesh-error" role="alert">{mirrorMeshError}</p>{/if}
      </section>
    {/if}

  {:else if tab === 'geometry'}
    <section class="sec">
      <div class="section-row"><h4>Input crop</h4><button class="section-action" onclick={wholeCanvas}>Reset</button></div>
      <svg class="crop-pic" viewBox="0 0 {masterW} {masterH}" preserveAspectRatio="none" aria-hidden="true">
        <rect x="0" y="0" width={masterW} height={masterH} class="crop-canvas" />
        {#each $screens.filter((s) => s.enabled && s.id !== screen.id) as other (other.id)}
          <rect x={other.cropX * masterW} y={other.cropY * masterH} width={other.cropW * masterW} height={other.cropH * masterH} class="crop-other" />
        {/each}
        <rect x={screen.cropX * masterW} y={screen.cropY * masterH} width={screen.cropW * masterW} height={screen.cropH * masterH} class="crop-own" />
      </svg>
      <div class="xywh">
        <label><span>X</span><input type="number" value={Math.round(screen.cropX * masterW)} onchange={(e) => setCropPx('cropX', numberFromEvent(e))} aria-label="Crop X pixels" /></label>
        <label><span>Y</span><input type="number" value={Math.round(screen.cropY * masterH)} onchange={(e) => setCropPx('cropY', numberFromEvent(e))} aria-label="Crop Y pixels" /></label>
        <label><span>W</span><input type="number" value={Math.round(screen.cropW * masterW)} onchange={(e) => setCropPx('cropW', numberFromEvent(e))} aria-label="Crop width pixels" /></label>
        <label><span>H</span><input type="number" value={Math.round(screen.cropH * masterH)} onchange={(e) => setCropPx('cropH', numberFromEvent(e))} aria-label="Crop height pixels" /></label>
      </div>
      <div class="preset-strip">
        <button class="chip-btn" onclick={fitToSlot}>Fit to slot</button>
        <button class="chip-btn" onclick={wholeCanvas}>Whole canvas</button>
      </div>
    </section>

    <section class="sec">
      <div class="section-row">
        <h4>Alignment</h4>
        <button class="section-action" onclick={() => screenActions.resetWarp(screen.id)} disabled={alignMode === 'rect'}>Reset</button>
      </div>
      <span class="seg full" role="group" aria-label="Alignment">
        <button class:on={alignMode === 'rect'} onclick={() => screenActions.setWarpMode(screen.id, 'rect')}>Off</button>
        <button class:on={alignMode === 'corners'} onclick={() => screenActions.setWarpMode(screen.id, 'corners')}>Corners</button>
        <button class:on={alignMode === 'mesh'} onclick={() => screenActions.setWarpMode(screen.id, 'mesh')}>Mesh</button>
      </span>
      <svg class="align-pic" viewBox="0 0 240 90" aria-hidden="true">
        {#if alignPreview.lines.length}
          {#each alignPreview.lines as pts}<polyline points={pts} class="align-line" />{/each}
        {:else}
          <polygon points={alignPreview.pts.map((p) => `${p.x},${p.y}`).join(' ')} class="align-quad" class:flat={alignMode === 'rect'} />
          {#if alignMode !== 'rect'}
            {#each alignPreview.pts as p}<circle cx={p.x} cy={p.y} r="4" class="align-dot" />{/each}
          {/if}
        {/if}
      </svg>
      {#if alignMode === 'mesh' && screen.meshGrid}
        <label class="field check-field">
          <input type="checkbox" aria-label="Bezier curves" checked={screen.meshGrid.bezier ?? false}
            onchange={(e) => screenActions.setMeshBezier(screen.id, (e.target as HTMLInputElement).checked)} />
          <span>Bezier curves</span>
        </label>
      {/if}
      <button class="wide-btn" onclick={editOnCanvas}>Edit on canvas</button>
      <p class="hint">Full-size handles on the canvas. Arrow keys nudge 1 px (Shift 10).</p>
    </section>

    <details class="sec fold-sec">
      <summary>Projector keystone {#if screen.projectorCalibration?.enabled}<span class="fold-on">on</span>{/if}</summary>
      <ProjectorCalibrationPanel {screen} {displays} outputOpen={isOpen} part="geometry" />
    </details>

    <!-- Masks: polygons cut from this Screen's frame after crop and warp. -->
    <section class="sec controls-sec">
      <div class="section-row">
        <h4>Masks</h4>
        <button class="section-action" onclick={() => screenActions.addMask(screen.id)}>+ Add</button>
      </div>
      {#if (screen.masks ?? []).length === 0}
        <p class="hint">Add a mask, then click on the canvas to place its points. Masks keep the inside of their shape; Invert cuts a hole instead.</p>
      {:else}
        <div class="mask-list">
          {#each screen.masks ?? [] as m (m.id)}
            {@const active = $selectedScreenMaskId === m.id}
            <div class="mask-row" class:active>
              <div class="mask-head">
                <input type="checkbox" aria-label="Enable {m.name}" checked={m.enabled}
                  onchange={(e) => { screenActions.updateMask(screen.id, m.id, { enabled: (e.target as HTMLInputElement).checked }); recordDiscreteAction(); }} />
                <input class="mask-name" aria-label="Mask name" value={m.name}
                  onfocus={() => selectMask(m.id)}
                  onchange={(e) => { screenActions.updateMask(screen.id, m.id, { name: (e.target as HTMLInputElement).value }); recordDiscreteAction(); }} />
                <button class="chip-btn" class:active={active} onclick={() => selectMask(m.id)} title="Show this mask's points on the canvas">Edit</button>
                <button class="icon-btn" aria-label="Delete {m.name}" title="Delete mask" onclick={() => screenActions.removeMask(screen.id, m.id)}>✕</button>
              </div>
              {#if active}
                <div class="preset-strip mask-tools">
                  <button class="chip-btn" class:active={$screenMaskPlacing} onclick={() => screenMaskPlacing.set(!$screenMaskPlacing)}>
                    {$screenMaskPlacing ? 'Done placing' : 'Place points'}
                  </button>
                  <button class="chip-btn" class:active={m.invert}
                    onclick={() => { screenActions.updateMask(screen.id, m.id, { invert: !m.invert }); recordDiscreteAction(); }}>Invert</button>
                  <span class="mask-count" class:warn={m.points.length < 3}>
                    {m.points.length} point{m.points.length === 1 ? '' : 's'}{m.points.length < 3 ? ', needs 3' : ''}
                  </span>
                </div>
                <div class="range-row">
                  <span class="range-label">Feather</span>
                  <input aria-label="Mask feather" type="range" min="0" max="1" step="0.01" value={m.feather}
                    oninput={(e) => { screenActions.updateMask(screen.id, m.id, { feather: numberFromEvent(e) }); scheduleHistorySnapshot(`screen-mask:${screen.id}:${m.id}:feather`); }} />
                  <span class="value-wrap">
                    <input class="value-box" aria-label="Mask feather percent" type="number" min="0" max="100" step="1" value={Math.round(m.feather * 100)}
                      onchange={(e) => { screenActions.updateMask(screen.id, m.id, { feather: numberFromEvent(e) / 100 }); recordDiscreteAction(); }} />
                    <span class="unit">%</span>
                  </span>
                </div>
                <p class="hint">
                  {$screenMaskPlacing
                    ? 'Click on the canvas to add points. Click the first point, right-click, or press Enter to close the mask.'
                    : 'Drag points on the canvas. Click a + to add a point on that edge. Double-click a point to curve it, then drag its round handles (Alt moves one alone). Right-click or Alt-click a point to remove it.'}
                </p>
              {/if}
            </div>
          {/each}
        </div>
      {/if}
    </section>

  {:else}
    <section class="sec controls-sec">
      <div class="section-row">
        <h4>Seam blend</h4>
        {#if seamEdges.length}
          <button class="switch" class:on={seamOn} role="switch" aria-checked={seamOn} aria-label="Seam blend"
            onclick={() => { setSeam(!seamOn); recordDiscreteAction(); }}><span></span></button>
        {/if}
      </div>
      {#if !seamEdges.length}
        <p class="hint">Seam blend off, no overlap. Screens whose crops overlap blend across the shared part.</p>
      {:else}
        {#each seamEdges as edge}
          {@const partner = $screens.find((s) => s.id === seams?.partners[edge])}
          <div class="seam-edge"><span class="edge-tag">{EDGE_NAME[edge]}</span> overlaps {partner?.name ?? 'another Screen'}</div>
        {/each}
        <div class="control-stack">
          <div class="range-row">
            <span class="range-label">Width</span>
            <input aria-label="Seam blend width" type="range" min="0.02" max="0.4" step="0.005" value={seamWidth} disabled={!seamOn}
              oninput={(e) => { setSeamWidth(numberFromEvent(e, seamWidth)); scheduleHistorySnapshot(`screen-seam:${screen.id}:width`); }} />
            <span class="value-wrap"><span class="val mono">{Math.round(seamWidth * 100)}%</span></span>
          </div>
          <div class="range-row">
            <span class="range-label">Gamma</span>
            <input aria-label="Seam blend gamma" type="range" min="1" max="4" step="0.05" value={screen.edgeBlendGamma}
              oninput={(e) => setSeamGamma(numberFromEvent(e, 2.2))} ondblclick={() => setSeamGamma(2.2)} />
            <span class="value-wrap"><span class="val mono">{screen.edgeBlendGamma.toFixed(2)}</span></span>
          </div>
          {#if pairPartner}
            <div class="range-row">
              <span class="range-label">Angle</span>
              <input aria-label="Seam angle" type="range" min="-30" max="30" step="1" value={seamAngle} disabled={!seamOn}
                oninput={(e) => { setSeamAngle(Math.round(numberFromEvent(e))); scheduleHistorySnapshot(`screen-seam:${screen.id}:angle`); }}
                ondblclick={() => { setSeamAngle(0); recordDiscreteAction(); }} />
              <span class="value-wrap"><span class="val mono">{seamAngle}°</span></span>
            </div>
          {/if}
        </div>
        <p class="hint">Only shared edges blend. Outer edges stay hard. Width is how far the projectors overlap: both crops and ramps follow it. On a flat gray image, raise Gamma if the seam looks dark, lower it if bright.</p>
      {/if}
      {#if outerRamps}
        <p class="warn-banner">This Screen fades an outer edge that overlaps nothing, which darkens the rig's border.</p>
        <div class="preset-strip"><button class="chip-btn" onclick={() => { update(outerRamps); recordDiscreteAction(); }}>Clear outer-edge ramps</button></div>
      {/if}
    </section>

    <section class="sec controls-sec">
      <div class="section-row"><h4>Color</h4><button class="section-action" onclick={resetColor}>Reset</button></div>
      <div class="control-stack">
        <div class="range-row">
          <span class="range-label">Brightness</span>
          <input aria-label="Brightness" type="range" min="0" max="2" step="0.01" value={screen.brightness} oninput={(e) => updateNumber('brightness', numberFromEvent(e, 1), 0, 2)} />
          <span class="value-wrap no-unit"><input class="value-box" aria-label="Brightness value" type="number" min="0" max="2" step="0.01" value={screen.brightness.toFixed(2)} onchange={(e) => updateNumber('brightness', numberFromEvent(e, 1), 0, 2)} /></span>
        </div>
        <div class="range-row">
          <span class="range-label">Contrast</span>
          <input aria-label="Contrast" type="range" min="0" max="2" step="0.01" value={screen.contrast} oninput={(e) => updateNumber('contrast', numberFromEvent(e, 1), 0, 2)} />
          <span class="value-wrap no-unit"><input class="value-box" aria-label="Contrast value" type="number" min="0" max="2" step="0.01" value={screen.contrast.toFixed(2)} onchange={(e) => updateNumber('contrast', numberFromEvent(e, 1), 0, 2)} /></span>
        </div>
        <div class="range-row">
          <span class="range-label">Gamma</span>
          <input aria-label="Gamma" type="range" min="0.2" max="5" step="0.05" value={screen.gamma} oninput={(e) => updateNumber('gamma', numberFromEvent(e, 1), 0.2, 5)} />
          <span class="value-wrap no-unit"><input class="value-box" aria-label="Gamma value" type="number" min="0.2" max="5" step="0.05" value={screen.gamma.toFixed(2)} onchange={(e) => updateNumber('gamma', numberFromEvent(e, 1), 0.2, 5)} /></span>
        </div>
        <div class="range-row">
          <span class="range-label">Black lift</span>
          <input aria-label="Black lift" type="range" min="0" max="0.1" step="0.001" value={blackLift} oninput={(e) => setBlackLift(numberFromEvent(e))} />
          <span class="value-wrap no-unit"><span class="val mono">{blackLift.toFixed(2)}</span></span>
        </div>
      </div>
      <div class="rgb">
        <label><span class="r">R</span><input type="number" min="0" max="0.1" step="0.001" aria-label="Red black level" value={(screen.blackLevelR ?? 0).toFixed(3)} onchange={(e) => updateNumber('blackLevelR', numberFromEvent(e), 0, 0.1)} /></label>
        <label><span class="g">G</span><input type="number" min="0" max="0.1" step="0.001" aria-label="Green black level" value={(screen.blackLevelG ?? 0).toFixed(3)} onchange={(e) => updateNumber('blackLevelG', numberFromEvent(e), 0, 0.1)} /></label>
        <label><span class="b">B</span><input type="number" min="0" max="0.1" step="0.001" aria-label="Blue black level" value={(screen.blackLevelB ?? 0).toFixed(3)} onchange={(e) => updateNumber('blackLevelB', numberFromEvent(e), 0, 0.1)} /></label>
      </div>
    </section>

    <section class="sec controls-sec">
      <h4>Check</h4>
      <div class="preset-strip">
        <button class="chip-btn" class:active={testPattern === 'color-bars'} onclick={() => toggleTest('color-bars')}>Test card</button>
        <button class="chip-btn" class:active={testPattern === 'gradient'} onclick={() => toggleTest('gradient')}>Seam ramp</button>
        <button class="chip-btn" class:active={testPattern === 'white'} onclick={() => toggleTest('white')}>White</button>
      </div>
      <p class="hint">Shown on every output until switched off again.</p>
    </section>

    <details class="sec fold-sec">
      <summary>Per-edge ramps</summary>
      <div class="control-stack">
        {#each (['left', 'right', 'top', 'bottom'] as const) as edge}
          {@const key = BLEND_KEY[edge]}
          <div class="range-row">
            <span class="range-label">{EDGE_NAME[edge]}</span>
            <input aria-label="{EDGE_NAME[edge]} blend" type="range" min="0" max="0.5" step="0.01" value={screen[key]} oninput={(e) => updateNumber(key, numberFromEvent(e), 0, 0.5)} />
            <span class="value-wrap">
              <input class="value-box" aria-label="{EDGE_NAME[edge]} blend percent" type="number" min="0" max="50" step="1" value={Math.round(screen[key] * 100)} onchange={(e) => updatePercent(key, numberFromEvent(e), 0, 0.5)} />
              <span class="unit">%</span>
            </span>
          </div>
        {/each}
        <div class="range-row">
          <span class="range-label">Black feather</span>
          <input aria-label="Black-level feather" type="range" min="0" max="1" step="0.01" value={screen.blackLevelFeather ?? 0.5} oninput={(e) => updateNumber('blackLevelFeather', numberFromEvent(e, 0.5), 0, 1)} />
          <span class="value-wrap"><span class="val mono">{Math.round((screen.blackLevelFeather ?? 0.5) * 100)}%</span></span>
        </div>
      </div>
      <p class="hint">Manual ramps per edge, for rigs the seam blend does not cover.</p>
    </details>

    <details class="sec fold-sec">
      <summary>Angled overlap band {#if band}<span class="fold-on">on</span>{/if}</summary>
      <ProjectorCalibrationPanel {screen} {displays} outputOpen={isOpen} part="blend" />
    </details>
  {/if}
</div>

<style>
  .inspector {
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .sec {
    background: rgba(255, 255, 255, 0.02);
    border: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07));
    border-radius: var(--ga-r-hard, 5px);
    padding: 8px;
  }
  /* Section labels: the eyebrow style. */
  .sec > h4,
  .section-row h4 {
    margin: 0;
    font-size: var(--ga-text-eyebrow, 10px);
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    color: var(--ga-ink-2, #8b93a2);
  }
  .sec > h4 {
    margin-bottom: 8px;
  }
  .section-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    margin-bottom: 8px;
  }
  .section-action {
    height: var(--ga-control-h-sm, 22px);
    padding: 0 8px;
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 4px);
    color: var(--ga-ink-1, #a9a4b4);
    font-size: var(--ga-text-meta, 11px);
    font-weight: var(--ga-weight-control, 600);
    font-family: inherit;
    cursor: pointer;
  }
  .section-action:hover {
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.24));
    color: var(--ga-ink-0, #fff);
  }
  .name-input {
    width: 100%;
    height: 30px;
    padding: 0 8px;
    background: var(--ga-slot, rgba(0, 0, 0, 0.28));
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 4px);
    color: var(--ga-ink-0, #f0edf6);
    font-size: var(--ga-text-title, 14px);
    font-weight: var(--ga-weight-control, 600);
    margin-bottom: 8px;
    font-family: inherit;
  }
  .name-input:focus,
  .field input:focus,
  .field select:focus,
  .value-box:focus {
    outline: none;
    border-color: var(--ga-focus, #8aa4ff);
    box-shadow: 0 0 0 1px color-mix(in srgb, var(--ga-focus, #8aa4ff) 25%, transparent);
  }
  .field {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 6px;
  }
  .field:last-child { margin-bottom: 0; }
  .field.check-field {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: var(--ga-text-control, 12px);
    color: var(--ga-ink-1, #a29baa);
    cursor: pointer;
  }
  .field .lbl {
    flex: 0 0 66px;
    color: var(--ga-ink-1, #918b9b);
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-body, 500);
  }
  .field input[type="text"],
  .field input[type="number"],
  .field select {
    flex: 1;
    min-width: 0;
    height: var(--ga-control-h, 26px);
    padding: 0 8px;
    background: var(--ga-slot, rgba(0, 0, 0, 0.28));
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 4px);
    color: var(--ga-ink-0, #e6e1ee);
    font-size: var(--ga-text-control, 12px);
    font-family: inherit;
  }
  .icon-btn {
    min-width: var(--ga-control-h, 26px);
    height: var(--ga-control-h, 26px);
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 4px);
    color: var(--ga-ink-1, #c9c3d2);
    cursor: pointer;
    padding: 0 6px;
    font-size: var(--ga-text-control, 12px);
  }
  .icon-btn:hover {
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.24));
    color: var(--ga-ink-0, #fff);
  }
  .full-btn {
    flex: 1;
    height: var(--ga-control-h, 26px);
    padding: 0 8px;
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-soft, 6px);
    color: var(--ga-ink-0, #eef0f4);
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
    cursor: pointer;
    font-family: inherit;
  }
  .full-btn:hover:not(:disabled) { border-color: var(--ga-line-3, rgba(255, 255, 255, 0.24)); }
  .full-btn:disabled { opacity: 0.4; cursor: not-allowed; }
  .full-btn.ghost {
    background: transparent;
    color: var(--ga-ink-2, #888);
    border-color: var(--ga-line, rgba(255, 255, 255, 0.07));
  }
  .full-btn.danger {
    background: color-mix(in srgb, var(--ga-rec, #ff4438) 8%, transparent);
    border-color: color-mix(in srgb, var(--ga-rec, #ff4438) 35%, transparent);
    color: var(--ga-rec, #ff8080);
  }
  .mesh-error { color: var(--ga-danger, #ff7a7a); }
  .projector-row {
    display: grid;
    grid-template-columns: 92px minmax(0, 1fr) 40px;
    align-items: center;
    gap: 6px;
  }
  .projector-row input[type='range'] { width: 100%; min-width: 0; accent-color: var(--ga-selection-line, #5278ff); }
  .projector-row em {
    color: var(--ga-ink-1, #8f8998);
    font-family: var(--ga-font-mono, ui-monospace, monospace);
    font-size: var(--ga-text-meta, 11px);
    font-style: normal;
    text-align: right;
  }
  .hint {
    margin: 4px 0 0 0;
    color: var(--ga-ink-2, #7a7481);
    font-size: var(--ga-text-meta, 11px);
    line-height: 1.45;
  }
  .controls-sec {
    padding: 8px;
  }
  .preset-strip {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-bottom: 8px;
  }
  .chip-btn {
    height: var(--ga-control-h-sm, 22px);
    padding: 0 8px;
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 4px);
    color: var(--ga-ink-1, #b8b2c2);
    font-size: var(--ga-text-meta, 11px);
    font-family: inherit;
    font-weight: var(--ga-weight-control, 600);
    cursor: pointer;
  }
  .chip-btn:hover:not(.active) {
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.24));
    color: var(--ga-ink-0, #fff);
  }
  .chip-btn.active {
    background: var(--ga-selection-bg, rgba(82, 120, 255, 0.16));
    border-color: var(--ga-selection-line, #5278ff);
    color: var(--ga-selection-ink, #e0e8ff);
  }
  .control-stack {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .range-row {
    display: grid;
    grid-template-columns: 76px minmax(64px, 1fr) 58px;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .range-label {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    color: var(--ga-ink-1, #a29baa);
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-body, 500);
    min-width: 0;
    white-space: nowrap;
  }
  .range-row input[type="range"] {
    width: 100%;
    min-width: 0;
    height: 4px;
    -webkit-appearance: none;
    appearance: none;
    background: var(--ga-slot, #050507);
    border-radius: 999px;
    accent-color: var(--ga-selection-line, #5278ff);
    cursor: pointer;
  }
  .range-row input[type="range"]::-webkit-slider-runnable-track {
    height: 4px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--ga-selection-line, #5278ff) 70%, transparent);
  }
  .range-row input[type="range"]::-webkit-slider-thumb {
    -webkit-appearance: none;
    width: 12px;
    height: 12px;
    margin-top: -4px;
    border-radius: 50%;
    border: 2px solid var(--ga-panel, #111114);
    background: var(--ga-ink-0, #f2ede4);
    box-shadow: 0 0 0 1px var(--ga-line-3, rgba(255, 255, 255, 0.24));
  }
  .range-row input[type="range"]::-moz-range-track {
    height: 4px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--ga-selection-line, #5278ff) 70%, transparent);
  }
  .range-row input[type="range"]::-moz-range-thumb {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    border: 2px solid var(--ga-panel, #111114);
    background: var(--ga-ink-0, #f2ede4);
  }
  .value-wrap {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 2px;
    min-width: 0;
  }
  .value-wrap.no-unit {
    justify-content: flex-end;
  }
  .value-box {
    width: 43px;
    min-width: 0;
    height: var(--ga-control-h-sm, 22px);
    padding: 0 4px;
    background: var(--ga-slot, rgba(0, 0, 0, 0.35));
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 4px);
    color: var(--ga-ink-0, #e7e1ef);
    font-size: var(--ga-text-meta, 11px);
    font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace);
    text-align: right;
  }
  .no-unit .value-box {
    width: 54px;
  }
  .unit {
    width: 11px;
    color: var(--ga-ink-2, #77717d);
    font-size: var(--ga-text-meta, 11px);
    font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace);
  }
  .mask-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .mask-row {
    border: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07));
    border-radius: var(--ga-r-hard, 5px);
    padding: 6px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .mask-row.active {
    border-color: var(--ga-selection-line, #5278ff);
    background: color-mix(in srgb, var(--ga-selection-bg, #1f3170) 40%, transparent);
  }
  .mask-head {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .mask-head input[type="checkbox"] {
    accent-color: var(--ga-selection-line, #5278ff);
    margin: 0;
  }
  .mask-name {
    flex: 1;
    min-width: 0;
    height: var(--ga-control-h-sm, 22px);
    padding: 0 6px;
    background: var(--ga-slot, rgba(0, 0, 0, 0.28));
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 4px);
    color: var(--ga-ink-0, #e6e1ee);
    font-size: var(--ga-text-control, 12px);
    font-family: inherit;
  }
  .mask-head .icon-btn {
    min-width: var(--ga-control-h-sm, 22px);
    height: var(--ga-control-h-sm, 22px);
  }
  .mask-tools {
    align-items: center;
    margin-bottom: 0;
  }
  .mask-count {
    color: var(--ga-ink-2, #8f8998);
    font-size: var(--ga-text-meta, 11px);
    margin-left: auto;
  }
  .mask-count.warn {
    color: #ffc875;
  }
  .swatch {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    display: inline-block;
    box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.12);
  }
  .swatch.red { background: #ff6b6b; }
  .swatch.green { background: #77d98b; }
  .swatch.blue { background: var(--ga-blue-300); }
  .warn-banner {
    margin: 6px 0 0 0;
    padding: 6px 8px;
    background: rgba(255, 180, 60, 0.12);
    border: 1px solid rgba(255, 180, 60, 0.35);
    border-radius: var(--ga-r-hard, 4px);
    color: #ffc875;
    font-size: var(--ga-text-meta, 11px);
    line-height: 1.45;
  }
  .warn-banner kbd {
    background: rgba(255, 255, 255, 0.1);
    border: 1px solid rgba(255, 255, 255, 0.2);
    border-radius: 3px;
    padding: 0 5px;
    font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace);
    font-size: var(--ga-text-meta, 11px);
  }
  .ndi-attribution {
    margin: -2px 0 4px;
    color: var(--ga-ink-2, #77717d);
    font-size: var(--ga-text-meta, 11px);
    line-height: 1.4;
  }
  .ndi-attribution a {
    color: var(--ga-ink-1, #c9c3d2);
    text-decoration: underline;
    text-decoration-color: var(--ga-line-3, rgba(255, 255, 255, 0.24));
  }
  .ndi-attribution a:hover {
    color: var(--ga-ink-0, #fff);
  }
  /* ── Header, tabs, rows (three-tab inspector) ─────────────────── */
  .insp-head { display: flex; align-items: center; gap: 8px; }
  .title-input {
    flex: 1; min-width: 0; height: 28px; padding: 0 4px;
    background: transparent; border: 1px solid transparent; border-radius: var(--ga-r-hard, 4px);
    color: var(--ga-ink-0, #f0edf6); font-size: var(--ga-text-title, 14px); font-weight: var(--ga-weight-control, 600); font-family: inherit;
  }
  .title-input:hover { border-color: var(--ga-line-2, rgba(255, 255, 255, 0.12)); }
  .title-input:focus { outline: none; border-color: var(--ga-focus, #8aa4ff); background: var(--ga-slot, rgba(0, 0, 0, 0.28)); }
  .chip { flex: 0 0 auto; padding: 1px 6px; border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.15)); border-radius: 3px; font-family: var(--ga-font-mono, ui-monospace, monospace); font-size: 10px; color: var(--ga-ink-2, #999); }
  .chip-live { color: var(--ga-green, #46d18a); border-color: color-mix(in srgb, var(--ga-green, #46d18a) 40%, transparent); background: color-mix(in srgb, var(--ga-green, #46d18a) 8%, transparent); }
  .chip-live.dropping { color: #f0a35e; border-color: color-mix(in srgb, #f0a35e 45%, transparent); }
  .chip-missing { color: #ff8a7a; border-color: color-mix(in srgb, #ff5a4a 55%, transparent); background: color-mix(in srgb, #ff5a4a 10%, transparent); }
  .chip-ndi { color: var(--ga-blue-300, #8aa4ff); border-color: color-mix(in srgb, var(--ga-blue-300, #8aa4ff) 45%, transparent); }
  .more-wrap { position: relative; }
  .more-menu { position: absolute; right: 0; top: calc(100% + 4px); z-index: 20; min-width: 130px; padding: 4px; background: var(--ga-faceplate-bg, var(--ga-panel, #14161c)); border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12)); border-radius: 5px; box-shadow: 0 10px 28px rgba(0, 0, 0, 0.5); }
  .more-menu button { display: block; width: 100%; padding: 6px 8px; background: none; border: 0; border-radius: 3px; color: var(--ga-ink-0, #eee); font-size: var(--ga-text-control, 12px); font-family: inherit; text-align: left; cursor: pointer; }
  .more-menu button:hover { background: var(--ga-selection-bg, rgba(82, 120, 255, 0.16)); }
  .more-menu button.danger { color: var(--ga-rec, #ff8080); }
  .tabs { display: flex; gap: 14px; border-bottom: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07)); }
  .tabs button { padding: 6px 2px 7px; background: none; border: 0; border-bottom: 2px solid transparent; margin-bottom: -1px; color: var(--ga-ink-2, #888); font-size: var(--ga-text-control, 12px); font-weight: var(--ga-weight-control, 600); font-family: inherit; cursor: pointer; }
  .tabs button:hover { color: var(--ga-ink-0, #eee); }
  .tabs button.on { color: var(--ga-ink-0, #fff); border-bottom-color: var(--ga-selection-line, #5278ff); }
  .rows { display: flex; flex-direction: column; gap: 8px; padding: 4px 0; }
  .row { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .row .lbl { flex: 0 0 66px; color: var(--ga-ink-1, #918b9b); font-size: var(--ga-text-control, 12px); font-weight: var(--ga-weight-body, 500); }
  .row select, .row input[type="text"] {
    flex: 1; min-width: 0; height: var(--ga-control-h, 26px); padding: 0 8px;
    background: var(--ga-slot, rgba(0, 0, 0, 0.28)); border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12)); border-radius: var(--ga-r-hard, 4px);
    color: var(--ga-ink-0, #e6e1ee); font-size: var(--ga-text-control, 12px); font-family: inherit;
  }
  .val { color: var(--ga-ink-1, #bbb); font-size: var(--ga-text-meta, 11px); display: inline-flex; align-items: center; gap: 5px; }
  .mono { font-family: var(--ga-font-mono, ui-monospace, monospace); }
  .led { width: 6px; height: 6px; border-radius: 50%; background: var(--ga-ink-3, #555); }
  .led.on { background: var(--ga-green, #46d18a); }
  .seg { flex: 1; display: flex; gap: 2px; padding: 2px; background: var(--ga-slot, rgba(0, 0, 0, 0.3)); border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12)); border-radius: var(--ga-r-hard, 4px); }
  .seg.full { margin-bottom: 8px; }
  .seg button { flex: 1; height: 20px; padding: 0 4px; background: none; border: 1px solid transparent; border-radius: 3px; color: var(--ga-ink-1, #ccc); font-size: var(--ga-text-control, 12px); font-family: inherit; cursor: pointer; white-space: nowrap; }
  .seg.mono button { font-family: var(--ga-font-mono, ui-monospace, monospace); font-size: 11px; }
  .seg button.on { background: var(--ga-selection-bg, rgba(82, 120, 255, 0.16)); border-color: var(--ga-selection-line, #5278ff); color: var(--ga-selection-ink, #e0e8ff); }
  .seg button:disabled { opacity: 0.4; cursor: default; }
  .icon-btn.num { font-family: var(--ga-font-mono, ui-monospace, monospace); }
  .missing-box { display: grid; gap: 4px; padding: 8px; border: 1px solid #a5463c; border-radius: var(--ga-r-hard, 4px); background: color-mix(in srgb, #ff5a4a 8%, transparent); font-size: var(--ga-text-meta, 11px); color: var(--ga-ink-1, #ccc); line-height: 1.45; }
  .missing-box strong { color: #ff8a7a; }
  .btn-row { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 2px; }
  .chip-btn:disabled { opacity: 0.4; cursor: default; }
  .section-action:disabled { opacity: 0.4; cursor: default; }
  .crop-pic { display: block; width: 100%; height: 64px; margin-bottom: 8px; border-radius: 3px; }
  .crop-canvas { fill: #0a0b10; stroke: var(--ga-line-2, rgba(255, 255, 255, 0.15)); stroke-width: 6; vector-effect: non-scaling-stroke; }
  .crop-other { fill: rgba(255, 255, 255, 0.03); stroke: var(--ga-line-2, rgba(255, 255, 255, 0.15)); stroke-width: 1; vector-effect: non-scaling-stroke; }
  .crop-own { fill: color-mix(in srgb, var(--ga-blue-300, #5d7bff) 22%, transparent); stroke: var(--ga-blue-300, #5d7bff); stroke-width: 1.5; vector-effect: non-scaling-stroke; }
  .xywh { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: 8px; }
  .xywh label, .rgb label { display: flex; align-items: center; gap: 6px; padding: 0 6px; height: var(--ga-control-h, 26px); background: var(--ga-slot, rgba(0, 0, 0, 0.28)); border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12)); border-radius: var(--ga-r-hard, 4px); }
  .xywh span, .rgb span { color: var(--ga-ink-2, #888); font-family: var(--ga-font-mono, ui-monospace, monospace); font-size: 10px; }
  .xywh input, .rgb input { flex: 1; min-width: 0; background: none; border: 0; color: var(--ga-ink-0, #eee); font-family: var(--ga-font-mono, ui-monospace, monospace); font-size: 11px; appearance: textfield; }
  .xywh input:focus, .rgb input:focus { outline: none; }
  .rgb { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin-top: 8px; }
  .rgb .r { color: #ff7b7b; } .rgb .g { color: #77d98b; } .rgb .b { color: var(--ga-blue-300, #8aa4ff); }
  .align-pic { display: block; width: 100%; height: 90px; margin-bottom: 8px; background: #08090c; border: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07)); border-radius: 3px; }
  .align-quad { fill: #121a33; stroke: #f0a35e; stroke-width: 1.2; }
  .align-quad.flat { stroke: var(--ga-blue-300, #5d7bff); }
  .align-line { fill: none; stroke: #f0a35e; stroke-width: 1; }
  .align-dot { fill: #f0a35e; }
  .wide-btn {
    width: 100%; height: var(--ga-control-h, 26px);
    background: var(--ga-ink-0, #eef0f4); color: #111;
    border: 0; border-radius: var(--ga-r-hard, 4px);
    font-size: var(--ga-text-control, 12px); font-weight: var(--ga-weight-control, 600); font-family: inherit; cursor: pointer;
  }
  .fold-sec summary { cursor: pointer; font-size: var(--ga-text-eyebrow, 10px); font-weight: 700; text-transform: uppercase; letter-spacing: var(--ga-eyebrow-tracking, 0.08em); color: var(--ga-ink-2, #8b93a2); }
  .fold-sec[open] summary { margin-bottom: 8px; }
  .fold-on { margin-left: 6px; color: var(--ga-green, #46d18a); text-transform: none; letter-spacing: 0; font-family: var(--ga-font-mono, ui-monospace, monospace); }
  .switch { position: relative; width: 28px; height: 16px; padding: 0; border-radius: 9px; border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12)); background: rgba(255, 255, 255, 0.06); cursor: pointer; }
  .switch span { position: absolute; top: 2px; left: 2px; width: 10px; height: 10px; border-radius: 50%; background: var(--ga-ink-2, #888); transition: left 0.12s; }
  .switch.on { background: var(--ga-selection-bg, rgba(82, 120, 255, 0.4)); border-color: var(--ga-selection-line, #5278ff); }
  .switch.on span { left: 14px; background: var(--ga-ink-0, #fff); }
  .seam-edge { margin-bottom: 8px; font-size: var(--ga-text-control, 12px); color: var(--ga-ink-1, #ccc); }
  .edge-tag { padding: 1px 6px; margin-right: 4px; border: 1px solid var(--ga-selection-line, #5278ff); border-radius: 3px; background: var(--ga-selection-bg, rgba(82, 120, 255, 0.16)); color: var(--ga-selection-ink, #e0e8ff); font-family: var(--ga-font-mono, ui-monospace, monospace); font-size: 10px; }
  .range-row input[type="range"]:disabled { opacity: 0.4; cursor: default; }
</style>
