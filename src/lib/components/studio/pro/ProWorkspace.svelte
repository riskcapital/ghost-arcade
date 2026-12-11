<script lang="ts">
  /**
   * Ghost Arcade Pro for iPad: the desktop-style workspace. Map, Play and Library share one top
   * bar, one status bar and one picture (the program canvas never leaves the page, so the engine
   * keeps drawing into it while the columns around it change). The studio (MobileStudio.svelte)
   * owns the set and hands in its state (`s`) and actions (`a`).
   */
  import './proWorkspace.css';
  import './proShow.css';
  import '../mapping/mappingPanel.css';
  import '../../../mobile/studio/touchSliders.css';
  import { onDestroy, onMount, untrack } from 'svelte';
  import Icon from '../StudioIcon.svelte';
  import MapIcon from '../mapping/MapIcon.svelte';
  import InfoTip from '../ui/InfoTip.svelte';
  import MappingCanvas from '../mapping/MappingCanvas.svelte';
  import StageBackdrop from '../StageBackdrop.svelte';
  import FluxPad from '../FluxPad.svelte';
  import RecordControl from '../RecordControl.svelte';
  import ClipPicker from '../ClipPicker.svelte';
  import EffectBrowser from '../EffectBrowser.svelte';
  import ProSurfaceList from './ProSurfaceList.svelte';
  import ProInspector from './ProInspector.svelte';
  import ProDesktopLayers from './ProDesktopLayers.svelte';
  import ProDesktopInspector from './ProDesktopInspector.svelte';
  import ProContent from './ProContent.svelte';
  import ProLibraryStrip from './ProLibraryStrip.svelte';
  import ProLibraryView from './ProLibraryView.svelte';
  import ProPlay from './ProPlay.svelte';
  import LiveDraw from './LiveDraw.svelte';
  import LiveDrawBar from './LiveDrawBar.svelte';
  import { newLiveTools } from './liveTools';
  import ProMenu from './ProMenu.svelte';
  import ProShortcuts from './ProShortcuts.svelte';
  import ProTempo from './ProTempo.svelte';
  import ProShow from './ProShow.svelte';
  import ProShowOpen from './ProShowOpen.svelte';
  import ProPaint from './ProPaint.svelte';
  import ProGuidedTour from './ProGuidedTour.svelte';
  import { TOUR_STEPS } from '../../../mobile/studio/pro/proTour';
  import { showSession as ss } from '../../../mobile/studio/pro/show/showSession.svelte';
  import { debugAction, onShowArrived, pickShow, useBlob } from '../../../mobile/studio/pro/show/showFiles';
  import { samplePainting } from '../../../mobile/studio/pro/paint/samplePainting';
  import { listPaintings, loadPainting, savePainting, saveReference } from '../../../mobile/studio/pro/paint/paintStore';
  import { desktopLink } from '../../../mobile/studio/pro/desktopLink.svelte';
  import { desktopBrush, streamsToDesktop } from '../../../mobile/studio/pro/desktopLink';
  import ProDesktopLink from './ProDesktopLink.svelte';
  import ProDesktopMap from './ProDesktopMap.svelte';
  import ProDeskDeck from './ProDeskDeck.svelte';
  import { newStageLines, surfaceGuide } from '../../../mobile/studio/pro/paint/stageLines';
  import type { PaintDoc, Stroke } from '../../../mobile/studio/pro/paint/paintDoc';
  import { pencilSwitch, type CanvasTool } from '../../../mobile/studio/pro/proPencil';
  import { nativeKeys, onPencilGesture, setNativeKeys, startNativeKeys } from '../../../mobile/studio/pro/proNative';
  import { nativeKeysFor } from '../../../mobile/studio/pro/proNativeKeys';
  import { samplePackage } from '../../../ipadShow/sampleShow';
  import { touchSliders } from '../../../mobile/studio/touchSliders';
  import { secondFingerTaps } from '../../../mobile/studio/secondFingerTaps';
  import { MOBILE_EFFECTS } from '../../../mobile/standaloneEffects';
  import { noDisplayConnected } from '../../../mobile/studio/outputSetup';
  import { proRegions } from '../../../mobile/studio/pro/proLayout';
  import { keyOwner, proCommand, type ProKeyTarget, type ProView } from '../../../mobile/studio/pro/proKeyboard';
  import { layerMenu, surfaceMenu, type MenuItem } from '../../../mobile/studio/pro/proMenus';
  import { cycleIndex, duplicateAt, maxSurfaces, moveAt, nudgePixels, removeAt } from '../../../mobile/studio/pro/proSurfaces';
  import type { LibraryTab } from '../../../mobile/studio/pro/proLibrary';
  import type { ChainTarget, InspectorGroup, ProActions, ProState } from './proTypes';

  let {
    s,
    a,
    output = $bindable(),
    preview = $bindable(),
    mappingCanvas = $bindable(),
    stageLayer = $bindable(null),
    view = $bindable('map'),
    tourRequest = 0,
  }: {
    s: ProState;
    a: ProActions;
    output?: HTMLCanvasElement;
    preview?: HTMLDivElement;
    mappingCanvas?: MappingCanvas;
    stageLayer?: HTMLDivElement | null;
    /** The workspace shown; the studio sets it too (Output's "Go to Map"). */
    view?: ProView;
    /** Bumped by Settings' Replay the tour. */
    tourRequest?: number;
  } = $props();

  let width = $state(typeof window === 'undefined' ? 1194 : window.innerWidth);
  let height = $state(typeof window === 'undefined' ? 834 : window.innerHeight);
  const r = $derived(proRegions(width, height));
  const portrait = $derived(r.orientation === 'portrait');
  let sideOpen = $state(false);
  let inspectorFocus = $state<InspectorGroup | null>(null);
  /** The chain the effect browser adds to, and how it names it. */
  let fxTarget = $state<{ target: ChainTarget; scope: string } | null>(null);
  const openEffects = (target: ChainTarget, scope: string) => (fxTarget = { target, scope });
  let stripTab = $state<LibraryTab>('visuals');
  let libTab = $state<LibraryTab>('visuals');
  let libQuery = $state('');
  let libPick = $state('');
  let renaming = $state(-1);
  let adding = $state(false);
  let tempoOpen = $state(false);
  let shortcutsOpen = $state(false);
  /** The Paint studio, full screen over the workspace. */
  let paintOpen = $state(false);
  let paintInitial = $state<PaintDoc | null>(null);
  let paintLines = $state(false);
  // Full-screen Paint hides the program: it rests (unless a projector shows it), giving the Pencil the GPU.
  $effect(() => { const on = paintOpen && !paintLines; a.paintCovers(on); return () => a.paintCovers(false); });
  let linkOpen = $state(false);
  let deskMap = $state(false);
  /** Play: the linked desktop's crossfader, macros and snapshots. */
  let deckOpen = $state(false);
  // Flux lets go on the desktop when Play's pad goes away or the link drops.
  $effect(() => { if (view !== 'play' || !s.fluxPerform || desktopLink.state !== 'linked') desktopLink.flux.stop(); });
  let deskMapper: ProDesktopMap | undefined = $state();
  /** Play's Draw: draw over the program into the painting the selected deck row plays. */
  let liveDraw = $state(false);
  let liveTools = $state(newLiveTools());
  let liveDrawer: LiveDraw | undefined = $state();
  let liveUndo = $state(false);
  const livePainting = $derived.by(() => {
    const clipId = s.show.layers[s.selectedLayer]?.clipId;
    const clip = clipId ? s.show.clips.find((c) => c.id === clipId) : undefined;
    return clip?.kind === 'painting' && clip.paintingId ? clip.paintingId : null;
  });
  /** Draw waits for a new live painting to start playing, then opens over it. */
  let drawPending = $state(false);
  $effect(() => { if (view !== 'play' || (!livePainting && !drawPending)) liveDraw = false; });
  $effect(() => { if (drawPending && livePainting) { drawPending = false; liveDraw = true; } });
  async function drawLive() {
    if (liveDraw) { liveDraw = false; return; }
    if (livePainting) { liveDraw = true; return; }
    drawPending = true;
    try { await a.drawLiveNew(); } catch { drawPending = false; }
    setTimeout(() => (drawPending = false), 4000);
  }
  $effect(() => { if (desktopLink.state === 'off' || view !== 'map') deskMap = false; });
  /** Stage lines also go to the desktop's light-painting layer while linked (with pressure). */
  function linesLive(e: { kind: 'start'; stroke: Stroke; layerId: string; width: number } | { kind: 'point'; x: number; y: number; p: number; t: number } | { kind: 'end' } | { kind: 'hover'; x: number; y: number }) {
    if (e.kind === 'start') { if (streamsToDesktop(e.stroke.brush)) desktopLink.strokeStart(desktopBrush(e.stroke, e.width), e.stroke); desktopLink.feedLive({ layerId: e.layerId, stroke: e.stroke }); }
    else if (e.kind === 'point') desktopLink.strokePoint(e.x, e.y, e.p, e.t);
    else if (e.kind === 'end') desktopLink.strokeEnd();
    else desktopLink.hover(e.x, e.y);
  }
  function linesDoc(prev: PaintDoc, next: PaintDoc) {
    desktopLink.linesChanged(prev, next);
    desktopLink.feedDoc(next);
    desktopLink.feedLive(null);
  }
  // Stage lines as a picture on the desktop: sent while linked with Picture chosen and the show has lines.
  $effect(() => {
    const id = s.show.lines?.paintingId, bpm = s.show.bpm;
    if (desktopLink.state === 'linked' && desktopLink.linesAs === 'picture' && id) untrack(() => void loadPainting(id).then((d) => desktopLink.startLinesFeed(d, bpm)));
    else untrack(() => desktopLink.stopLinesFeed());
  });
  /** Stage lines: open the show's lines painting (made the first time) over a fresh guide of the surfaces. */
  async function openLines() {
    paintInitial = await ensureLines(); paintLines = true; paintOpen = true;
  }
  /** The show's stage-lines painting, made the first time, over a fresh guide of the surfaces. */
  async function ensureLines(): Promise<PaintDoc> {
    const w = s.mapBasis.width, h = s.mapBasis.height;
    let doc = s.show.lines ? await loadPainting(s.show.lines.paintingId) : null;
    if (!doc || doc.width !== w || doc.height !== h) doc = doc ? { ...doc, width: w, height: h } : newStageLines(w, h);
    try {
      await saveReference(doc.id, await surfaceGuide(s.show.surfaces, w, h));
      doc = { ...doc, reference: doc.reference ?? { visible: true, opacity: 0.55, mode: 'behind', fit: 'contain' } };
    } catch { /* no guide: the lines still paint */ }
    await savePainting(doc);
    if (!s.show.lines || s.show.lines.paintingId !== doc.id) a.setLines({ paintingId: doc.id, visible: true, opacity: 1 });
    return doc;
  }
  /** Map's live stage graffiti: draw the stage lines right over the program, the visuals playing underneath. */
  let linesLiveOn = $state(false);
  let linesDrawer: LiveDraw | undefined = $state();
  let linesUndo = $state(false);
  let linesPrev: PaintDoc | null = null;
  async function drawLinesLive() {
    if (linesLiveOn) { linesLiveOn = false; return; }
    const doc = await ensureLines();
    linesPrev = doc;
    if (s.show.lines && !s.show.lines.visible) a.setLines({ ...s.show.lines, visible: true });
    linesLiveOn = true;
  }
  $effect(() => { if (view !== 'map' || ss.locked || deskMap) linesLiveOn = false; });
  let menu = $state<{ x: number; y: number; title: string; items: MenuItem[]; run: (id: string) => void } | null>(null);

  // ── Guided tour ──────────────────────────────────────────────────────────
  /** The step showing, or null; the welcome card is the first launch's way in. */
  let tourIndex = $state<number | null>(null);
  let tourWelcome = $state(false);
  /** Paint was opened by the tour (and closes when it moves on). */
  let tourPaint = false;
  function tourStep(i: number) {
    const step = TOUR_STEPS[i];
    if (!step) return;
    tourWelcome = false;
    tourIndex = i;
    menu = null; tempoOpen = false; linkOpen = false; shortcutsOpen = false;
    if (step.view === 'paint') {
      if (!paintOpen) { paintInitial = { ...samplePainting(), id: 'sample-neon-garden' }; paintLines = false; paintOpen = true; tourPaint = true; }
      return;
    }
    if (tourPaint) { paintOpen = false; paintInitial = null; tourPaint = false; }
    setView(step.view);
    if (portrait && step.side) sideOpen = true;
  }
  function tourStart() { tourStep(0); }
  function tourClose(finished: boolean) {
    tourIndex = null; tourWelcome = false;
    if (tourPaint) { paintOpen = false; paintInitial = null; tourPaint = false; }
    if (portrait) sideOpen = false;
    a.finishTour();
    if (finished) a.flash('That is the tour. Replay it any time from ? in the top bar.');
  }
  onMount(() => { if (s.tourOffer && !ss.opening) tourWelcome = true; });
  // Settings' Replay the tour.
  let tourAsked = untrack(() => tourRequest);
  $effect(() => { if (tourRequest !== tourAsked) { tourAsked = tourRequest; tourStart(); } });
  /** The ? menu: the tour, the shortcuts, and samples to try. */
  function helpMenu(e: MouseEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    menu = {
      x: r.left, y: r.bottom + 6, title: 'Help',
      items: [
        { id: 'tour', label: 'Guided tour', icon: 'play' },
        { id: 'keys', label: 'Keyboard and Pencil shortcuts', icon: 'controls', keys: '?' },
        { id: 'painting', label: 'Try the sample painting', icon: 'paint' },
        { id: 'show', label: 'Try the sample show', icon: 'output' },
      ],
      run: (id) => {
        if (id === 'tour') tourStart();
        else if (id === 'keys') shortcutsOpen = true;
        else if (id === 'painting') { paintInitial = { ...samplePainting(), id: 'sample-neon-garden' }; paintLines = false; paintOpen = true; }
        else if (id === 'show') { setView('show'); void openSample(); }
      },
    };
  }
  let now = $state(new Date());

  $effect(() => a.setView(view === 'show' ? 'map' : view));
  // The show session reads and writes the set through the studio.
  ss.attach({
    surfaces: () => s.show.surfaces,
    apply: (next) => a.mapChange(next),
    blackout: () => s.blackout,
    setBlackout: (on) => { if (s.blackout !== on) a.blackout(); },
    openSet: (set) => a.openSet(set),
    syncMedia: (clipId, seconds, playing) => a.syncShowMedia(clipId, seconds, playing),
    flash: (m) => a.flash(m),
  });
  $effect(() => { ss.tier = s.tier; });
  /** A show file arrived (AirDrop, Files, a drive) or was picked: start opening it in Show. */
  async function showWaiting() {
    if (!(await ss.offerWaiting())) return;
    setView('show');
    const o = ss.opening;
    if (o?.step === 'file' && o.file.auto) {
      await ss.check();
      const checked = ss.opening;
      console.info(`[show auto-open] ${checked?.step === 'error' ? `error: ${checked.message}` : checked?.step ?? 'none'}`);
      if (await ss.confirmOpening()) { ss.go(); console.info(`[show auto-open] running ${s.show.name} · ${s.show.surfaces.length} surfaces · ${s.show.bpm} BPM`); }
    }
  }
  async function openShowFile() { try { if (await pickShow()) await showWaiting(); } catch (e) { a.flash(e instanceof Error ? e.message : 'The file could not be opened.'); } }
  async function openSample() { useBlob(new Blob([(await samplePackage()) as BlobPart]), 'Harbour Hall Sample.ghostshow'); await showWaiting(); }
  // Apple Pencil double-tap or squeeze in Map: the canvas tool in use and the one before it trade places.
  const canvasTool = $derived<CanvasTool>(s.mapDraw ? 'draw' : s.mapMulti ? 'multi' : 'points');
  let toolNow: CanvasTool = 'points';
  let toolBefore: CanvasTool | null = null;
  $effect(() => { const t = canvasTool; if (t !== toolNow) { toolBefore = toolNow; toolNow = t; } });
  function pencilTool() {
    if (view !== 'map' || ss.locked) return;
    const next = pencilSwitch(canvasTool, toolBefore);
    a.setMulti(next === 'multi');
    a.setDraw(next === 'draw');
  }
  onMount(() => {
    let stop = () => {};
    const stopPencil = onPencilGesture(pencilTool);
    const stopKeys = startNativeKeys();
    // Debug builds on the simulator: open the sample painting in Paint, or put it on a surface.
    void debugAction().then(async (action) => {
      if (action === 'paint-sample') { paintInitial = samplePainting(); paintOpen = true; }
      else if (action === 'paint-surface') { const d = samplePainting(); await savePainting(d); a.usePainting(d); console.info('[debug] sample painting on surface 1'); }
    });
    void onShowArrived(() => void showWaiting()).then((f) => (stop = f));
    void showWaiting();
    void ss.refresh();
    void ss.resume(s.show);
    return () => { stop(); stopPencil(); stopKeys(); };
  });
  // The ⌘ shortcuts iPadOS lists while ⌘ is held: those that apply in front of the person now.
  $effect(() => setNativeKeys(nativeKeysFor(view, { paint: paintOpen, opening: !!ss.opening, deskMap })));
  // A rotation, or a Split View resize into another size class, closes what floats.
  let shape = '';
  $effect(() => {
    const next = `${r.orientation}:${r.size}`;
    if (next === shape) return;
    shape = next;
    sideOpen = false;
    tempoOpen = false;
  });
  onMount(() => {
    const clock = setInterval(() => (now = new Date()), 15000);
    return () => clearInterval(clock);
  });

  const surfaces = $derived(s.show.surfaces);
  const surface = $derived(surfaces[s.selectedSurface]);
  const noDisplay = $derived(noDisplayConnected(s.outputStatus));
  const live = $derived(s.outputStatus.state === 'live');
  const tierName = $derived(s.tier === 'high' ? 'High' : s.tier === 'economy' ? 'Economy' : 'Balanced');
  const playing = $derived(s.show.layers.slice(0, s.show.dualDeck ? 8 : 4).filter((l) => l.clipId && l.enabled).length);
  const blockName = $derived(s.show.scenes.find((b) => b.id === s.show.activeBlockId)?.name ?? 'Block 1');
  const clock = $derived(now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
  const statusLine = $derived(
    view === 'map'
      ? [`${surfaces.length} surface${surfaces.length === 1 ? '' : 's'}`, surface ? `Selected: ${surface.name}` : '', s.mappingSnap ? 'Snap on' : '', s.mapSelection.length > 1 ? `${s.mapSelection.length} selected` : ''].filter(Boolean).join(' · ')
      : view === 'play'
        ? `${blockName} · ${playing} playing · ${s.show.bpm} BPM`
        : view === 'show'
          ? (ss.beat, ss.imported ? [`Show ${ss.runner?.playing ? 'running' : 'stopped'}`, ss.imported.show.cues?.length ? `Cue ${(ss.runner?.cue ?? -1) + 1} of ${ss.imported.show.cues.length}` : '', ss.locked ? 'Locked' : ''].filter(Boolean).join(' · ') : 'No show open')
          : `Library · ${s.libraryShaders.length} visuals`,
  );

  function setView(next: ProView) {
    view = next;
    sideOpen = false;
    menu = null;
  }

  // ── Edits the keyboard and the menus make ────────────────────────────────
  function duplicate(index = s.selectedSurface) {
    const out = duplicateAt(surfaces, index);
    if (!out) { a.flash(`A set supports up to ${maxSurfaces()} surfaces.`); return; }
    a.mapApply(out.surfaces, 0);
    a.selectSurface(out.index, 0, []);
  }
  function remove(index = s.selectedSurface) {
    if (!surfaces[index]) return;
    const name = surfaces[index].name;
    const out = removeAt(surfaces, index);
    a.mapApply(out.surfaces, 0);
    a.selectSurface(out.index, 0, []);
    a.flash(`${name} deleted. ⌘Z brings it back.`);
  }
  function move(index: number, by: number) {
    const out = moveAt(surfaces, index, by);
    if (out.surfaces === surfaces) return;
    a.mapApply(out.surfaces);
    a.selectSurface(out.index, 0, []);
  }
  function patchAt(index: number, patch: Partial<(typeof surfaces)[number]>) {
    a.mapApply(surfaces.map((x, i) => (i === index ? { ...x, ...patch } : x)));
  }
  function nudge(dx: number, dy: number, repeat: boolean) {
    if (!surface) return;
    const next = nudgePixels(surfaces, s.selectedSurface, s.selectedPoint, dx, dy, s.mapBasis, s.mapSelection);
    if (next === surfaces) { if (surface.locked) a.flash(`${surface.name} is locked.`); return; }
    // Holding an arrow key is one undo step, like one drag.
    if (!repeat) a.mapBegin();
    a.mapChange(next);
    a.persist();
  }

  function surfaceMenuAt(index: number, x: number, y: number) {
    if (!surfaces[index]) return;
    if (index !== s.selectedSurface) a.selectSurface(index, 0, []);
    menu = {
      x, y, title: surfaces[index].name, items: surfaceMenu(s.show, index),
      run: (id) => {
        const target = surfaces[index];
        if (!target) return;
        if (id === 'duplicate') duplicate(index);
        else if (id === 'rename') { if (portrait) sideOpen = true; renaming = index; }
        else if (id === 'lock') patchAt(index, { locked: !target.locked });
        else if (id === 'hide') patchAt(index, { enabled: !target.enabled });
        else if (id === 'forward') move(index, 1);
        else if (id === 'backward') move(index, -1);
        else if (id === 'deck') a.assignSurface(index, { deck: true });
        else if (id === 'delete') remove(index);
      },
    };
  }
  function layerMenuAt(row: number, x: number, y: number) {
    const l = s.show.layers[row];
    if (!l) return;
    a.changeLayer(row);
    const name = s.show.dualDeck ? `${row < 4 ? 'A' : 'B'}${(row % 4) + 1}` : `Layer ${row + 1}`;
    menu = {
      x, y, title: name, items: layerMenu(s.show, row),
      run: (id) => {
        if (id === 'controls') { a.changeLayer(row); if (portrait) sideOpen = false; }
        else if (id === 'mute') { a.checkpoint(); a.patchLayerAt(row, { enabled: !l.enabled }); }
        else if (id === 'solo') { a.checkpoint(); a.patchLayerAt(row, { solo: !l.solo }); }
        else if (id === 'clear') a.stopRow(row);
      },
    };
  }

  // ── Keyboard ─────────────────────────────────────────────────────────────
  let commandHold: ReturnType<typeof setTimeout> | undefined;
  let heldOpen = false;
  function keyTarget(el: Element | null): ProKeyTarget {
    if (!el || !(el instanceof HTMLElement)) return 'other';
    if (el.isContentEditable || el.matches('textarea, input:not([type]), input[type=text], input[type=search], input[type=number], input[type=url], input[type=email]')) return 'text';
    if (el.matches('input[type=range], select, [role=slider], [role=menuitem], [role=menu] *')) return 'adjust';
    return 'other';
  }
  function keydown(e: KeyboardEvent) {
    // The tour takes arrows, Enter and Escape for itself.
    if (tourIndex !== null || tourWelcome) return;
    // Paint and the show sheet sit over the workspace and handle their own keys.
    if (paintOpen || ss.opening) return;
    if (e.key === 'Meta') {
      clearTimeout(commandHold);
      // The app lists the ⌘ shortcuts itself (iPadOS's own list); the sheet waits for ? or ⌘/.
      if (!e.repeat && !nativeKeys()) commandHold = setTimeout(() => { if (!shortcutsOpen) { shortcutsOpen = true; heldOpen = true; } }, 700);
      return;
    }
    clearTimeout(commandHold);
    // A dialog of the studio (settings, output, templates) keeps its keys.
    const target = e.target as Element | null;
    if (target?.closest?.('dialog, [role=dialog][aria-modal=true]') && !target.closest('.pro-studio')) return;
    if (document.querySelector('dialog[open]') && e.key !== 'Escape') return;
    const command = proCommand({ key: e.key, metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, repeat: e.repeat, target: keyTarget(target) }, view);
    if (!command) return;
    const owner = keyOwner({ paint: paintOpen, opening: !!ss.opening, deskMap }, command);
    if (owner === 'pass') return;
    if (owner === 'desk') {
      // The desktop editor is in front: its undo and delete, never the iPad surfaces behind it.
      e.preventDefault();
      e.stopPropagation();
      if (command.kind === 'undo') desktopLink.undo();
      else if (command.kind === 'delete') deskMapper?.deleteSelected();
      return;
    }
    // Locked during a show: only GO, Hold and Blackout (and Escape) reach the show.
    if (ss.locked && view === 'show' && !['go', 'hold', 'blackout', 'escape'].includes(command.kind)) { e.preventDefault(); return; }
    if (command.kind === 'escape') {
      if (menu || shortcutsOpen || tempoOpen || adding || sideOpen) { menu = null; shortcutsOpen = false; tempoOpen = false; adding = false; sideOpen = false; e.preventDefault(); return; }
      if (s.mapMulti || s.mapSelection.length > 1) { a.setMulti(false); a.selectSurface(s.selectedSurface, s.selectedPoint, []); e.preventDefault(); }
      if (s.mapDraw) a.setDraw(false);
      (target as HTMLElement | null)?.blur?.();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    switch (command.kind) {
      case 'hold': a.hold(); break;
      case 'go': ss.go(); break;
      case 'undo': a.undo(); break;
      case 'redo': a.redo(); break;
      case 'blackout': a.blackout(); break;
      case 'view': setView(command.view); break;
      case 'shortcuts': shortcutsOpen = !shortcutsOpen; heldOpen = false; break;
      case 'testGrid': a.toggleTestGrid(); break;
      case 'snap': a.setSnap(!s.mappingSnap); break;
      case 'grid': a.setGrid(!s.mappingGrid); break;
      case 'duplicate': duplicate(); break;
      case 'delete': remove(); break;
      case 'cycle': if (surfaces.length) a.selectSurface(cycleIndex(s.selectedSurface, surfaces.length, command.step), 0, []); break;
      case 'nudge': nudge(command.dx, command.dy, !!e.repeat); break;
    }
  }
  function keyup(e: KeyboardEvent) {
    if (e.key !== 'Meta') return;
    clearTimeout(commandHold);
    if (heldOpen) { shortcutsOpen = false; heldOpen = false; }
  }
  onDestroy(() => clearTimeout(commandHold));

  const canvasHelp = 'Drag a point to move it; drag inside a surface to move it all. Two fingers pan, pinch zooms (or ⌘-scroll with a trackpad). With an Apple Pencil the tip is the point, and the hand resting on the glass is ignored. Right-click or two-finger click a surface for its menu.';
</script>

<svelte:window bind:innerWidth={width} bind:innerHeight={height} onkeydowncapture={keydown} onkeyup={keyup} onblur={() => { clearTimeout(commandHold); if (heldOpen) { shortcutsOpen = false; heldOpen = false; } }} />

<div class="pro-studio" data-view={view} data-orient={r.orientation} data-size={r.size} data-library={r.library} class:side-open={sideOpen} class:clean={s.clean}
  style:--left={`${r.left}px`} style:--insp={`${view === 'play' && r.inspector ? r.inspector + 40 : r.inspector}px`} use:touchSliders={s.show} use:secondFingerTaps>
  <!-- Top bar: the same on every workspace. -->
  <header class="pro-top">
    <div class="pro-set">
      <img class="mark" src="./icon-new.png" alt="" />
      <button class="set-name" onclick={a.openSettings} aria-label={`${s.show.name}. Sets and settings`}><strong>{s.show.name}</strong><small>Saved on this iPad</small></button>
    </div>
    {#if portrait && view !== 'play'}<button class="pro-tool" class:active={sideOpen} aria-pressed={sideOpen} onclick={() => (sideOpen = !sideOpen)}><Icon name={view === 'library' ? 'library' : view === 'show' ? 'controls' : 'surface'} size={17} /><span>{view === 'library' ? 'Sources' : view === 'show' ? 'Cues' : 'Surfaces'}</span></button>{/if}
    <div class="pro-tools" role="group" aria-label="Workspace tools">
      {#if view === 'map'}
        <button class="pro-tool" class:active={adding} aria-expanded={adding} onclick={() => { adding = !adding; if (portrait) sideOpen = true; }}><Icon name="plus" size={17} /><span>Add surface</span></button>
        <button class="pro-tool templates" aria-label="Templates" title="Templates" onclick={a.openTemplates}><Icon name="library" size={17} /><span>Templates</span></button>
        <button class="pro-icon" aria-label="Tools: LiDAR auto-map, 3D scanner, cameras and the interactive studio" title="Tools" data-tools onclick={a.openTools}><Icon name="scan" size={18} /></button>
      {:else if view === 'play'}
        <button class="pro-tool" class:active={s.fluxPerform} aria-pressed={s.fluxPerform} onclick={() => a.setFluxPerform(!s.fluxPerform)}><Icon name="flux" size={17} /><span>Flux</span></button>
        <button class="pro-tool" onclick={a.scramble} title="New settings for every playing visual and effect"><Icon name="fx" size={17} /><span>Random</span></button>
        <button class="pro-tool" class:active={s.autoOn} aria-pressed={s.autoOn} disabled={!s.autoReady} title={s.autoPaused ? 'Autopilot paused by a launch by hand: tap to resume' : 'Autopilot: launches clips and varies looks on the beat'} onclick={a.toggleAuto} data-auto><Icon name="autopilot" size={17} /><span>{s.autoPaused ? 'Auto paused' : 'Auto'}</span></button>
      {:else if view === 'show'}
        <button class="pro-tool" disabled={ss.locked} onclick={openShowFile}><Icon name="upload" size={17} /><span>Open show</span></button>
        {#if !ss.locked}<button class="pro-icon" class:active={s.testGrid} aria-pressed={s.testGrid} aria-label="Test grid on the projector" title="Test grid on the projector (T)" onclick={a.toggleTestGrid}><Icon name="frame" size={18} /></button>
          <button class="pro-icon" aria-label="Nudge the mapping in Map" title="Nudge the mapping to the venue in Map" onclick={() => setView('map')}><MapIcon name="point" size={18} /></button>{/if}
        {#if ss.imported}<button class="pro-tool lock" class:active={ss.locked} aria-pressed={ss.locked} title={ss.locked ? 'Tap to unlock' : 'Lock the screen during the show'} onclick={() => (ss.locked = !ss.locked)}><Icon name={ss.locked ? 'lock' : 'unlock'} size={17} /><span>{ss.locked ? 'Locked' : 'Lock'}</span></button>{/if}
      {/if}
    </div>
    <span class="grow"></span>
    <button class="pro-output" class:live class:none={noDisplay} onclick={() => a.openOutput(noDisplay)} aria-label={noDisplay ? 'No projector connected. Connect a projector' : live ? `Projector live on ${s.outputStatus.display?.name ?? 'the display'}. Output settings` : 'Output settings'}>
      <i aria-hidden="true"></i><span>Projector</span><small>{live ? (s.outputStatus.display?.name ?? 'Live') : s.outputStatus.state === 'connecting' ? 'Connecting' : 'None'}</small>
    </button>
    <div class="pro-tempo-anchor">
      <button class="pro-icon pro-link" class:live={desktopLink.state === 'linked'} class:lost={desktopLink.state === 'lost' || desktopLink.state === 'connecting'} class:active={linkOpen} aria-expanded={linkOpen}
        aria-label={desktopLink.state === 'linked' ? `Linked to the desktop ${desktopLink.host}. Desktop Link` : 'Desktop Link: work with Ghost Arcade on your computer'} title="Desktop Link" onclick={() => (linkOpen = !linkOpen)}><Icon name="link" size={18} /><i aria-hidden="true"></i></button>
      {#if linkOpen}<div class="pro-pop link" role="dialog" aria-label="Desktop Link"><ProDesktopLink onclose={() => (linkOpen = false)} /></div>{/if}
    </div>
    <div class="pro-tempo-anchor">
      <button class="pro-bpm" class:active={tempoOpen} aria-expanded={tempoOpen} aria-label={`Tempo ${s.show.bpm} BPM. Tempo and audio`} onclick={() => (tempoOpen = !tempoOpen)}><strong>{s.show.bpm}</strong><small>BPM</small>{#if s.audioSource !== 'off'}<i class="listening" aria-hidden="true"></i>{/if}</button>
      {#if tempoOpen}<div class="pro-pop" role="dialog" aria-label="Tempo and audio"><ProTempo {s} {a} /></div>{/if}
    </div>
    <div class="pro-icons" role="group" aria-label="Edit">
      <button class="pro-icon" class:active={view === 'library'} aria-pressed={view === 'library'} aria-label="Library" title="Library (⌘L)" onclick={() => setView(view === 'library' ? 'map' : 'library')}><Icon name="library" size={18} /></button>
      <button class="pro-icon" disabled={!s.canUndo} aria-label="Undo" title="Undo (⌘Z)" onclick={a.undo}><Icon name="undo" size={18} /></button>
      <button class="pro-icon" disabled={!s.canRedo} aria-label="Redo" title="Redo (⇧⌘Z)" onclick={a.redo}><Icon name="redo" size={18} /></button>
    </div>
    <div class="pro-icons" role="group" aria-label="Output">
      <button class="pro-icon" class:active={s.frozen} aria-pressed={s.frozen} aria-label={s.frozen ? 'Resume output' : 'Hold output'} title="Hold (Space)" onclick={a.hold}><Icon name={s.frozen ? 'play' : 'pause'} size={18} /></button>
      <button class="pro-icon blackout" class:on={s.blackout} aria-pressed={s.blackout} aria-label="Blackout" title="Blackout (B)" onclick={a.blackout}><Icon name="blackout" size={18} /></button>
      <button class="pro-icon" aria-label="Help: guided tour, shortcuts and samples" title="Help" data-help onclick={helpMenu}><Icon name="help" size={18} /></button>
      <button class="pro-icon" aria-label="Settings" onclick={a.openSettings}><Icon name="settings" size={18} /></button>
    </div>
    <nav class="pro-switch-views" aria-label="Workspace">
      {#each [{ id: 'map', label: 'Map' }, { id: 'play', label: 'Play' }, { id: 'show', label: 'Show' }] as w (w.id)}
        <button class:active={view === w.id} aria-current={view === w.id ? 'page' : undefined} aria-pressed={view === w.id} disabled={ss.locked && view === 'show' && w.id !== 'show'} onclick={() => setView(w.id as ProView)}>{w.label}</button>
      {/each}
      <button class:active={paintOpen} aria-pressed={paintOpen} disabled={ss.locked} onclick={() => (paintOpen = true)} data-open-paint>Paint</button>
    </nav>
  </header>

  <!-- Left column (slides in over the picture in portrait). -->
  <aside class="pro-left" aria-label={view === 'map' ? (deskMap ? 'Desktop layers' : 'Surfaces') : view === 'play' ? 'Tempo and the layer\'s visual' : 'Sources'} inert={portrait && view !== 'play' && !sideOpen} aria-hidden={portrait && view !== 'play' && !sideOpen ? 'true' : undefined}>
    {#if portrait && view !== 'play'}<button class="pro-icon side-close" aria-label="Close the side panel" onclick={() => (sideOpen = false)}><Icon name="close" size={18} /></button>{/if}
    {#if view === 'map' && deskMap}
      <ProDesktopLayers />
    {:else if view === 'map'}
      <ProSurfaceList {s} {a} bind:renaming bind:adding onmenu={surfaceMenuAt} />
      {#if !portrait}<ProContent {s} {a} onlibrary={() => { libTab = 'visuals'; setView('library'); }} />{/if}
    {:else if view === 'play'}
      <ProPlay {s} {a} part="left" {portrait} onlayermenu={layerMenuAt} />
    {:else if view === 'show'}
      <ProShow part="left" onopen={openShowFile} onsample={openSample} />
    {:else}
      <ProLibraryView {s} {a} part="left" bind:tab={libTab} bind:query={libQuery} bind:pick={libPick} onmap={() => setView('map')} />
    {/if}
  </aside>
  {#if portrait && sideOpen}<div class="pro-scrim" role="presentation" onclick={() => (sideOpen = false)}></div>{/if}

  <!-- The program: always on the page, in the middle (Map, Play) or at the top right (Library). -->
  <section class="pro-monitor" aria-label="Program">
    {#if view === 'map'}
      <div class="pro-canvas-tools" role="toolbar" aria-label="Canvas tools">
        <div class="pro-seg" role="group" aria-label="Canvas tool">
          <button class:active={!s.mapMulti && !s.mapDraw} aria-pressed={!s.mapMulti && !s.mapDraw} aria-label="Points" title="Points" onclick={() => { a.setMulti(false); a.setDraw(false); }}><MapIcon name="point" size={16} /><span>Points</span></button>
          <button class:active={s.mapMulti} aria-pressed={s.mapMulti} aria-label="Select several" title="Select several" onclick={() => { a.setDraw(false); a.setMulti(!s.mapMulti); }}><MapIcon name="group" size={16} /><span>Several</span></button>
          <button class:active={s.mapDraw} aria-pressed={s.mapDraw} aria-label="Draw a shape" title="Draw a shape" onclick={() => { a.setMulti(false); a.setDraw(!s.mapDraw); }}><MapIcon name="draw" size={16} /><span>Draw</span></button>
          <button aria-label="Mask" title="Mask" onclick={() => (inspectorFocus = 'mask')}><MapIcon name="mask" size={16} /><span>Mask</span></button>
        </div>
        <div class="pro-seg" role="group" aria-label="Stage lines">
          <button class:active={linesLiveOn} aria-pressed={linesLiveOn} onclick={drawLinesLive} disabled={ss.locked} data-lines-live aria-label="Draw stage lines live over the program" title="Draw stage lines live over the program"><MapIcon name="draw" size={16} /><span>Live</span></button>
          <button onclick={openLines} disabled={ss.locked} data-open-lines aria-label="Stage lines: draw across every surface" title="Stage lines: draw across every surface"><Icon name="paint" size={16} /><span>Lines</span></button>
          <button class:active={!!s.show.lines?.visible} aria-pressed={!!s.show.lines?.visible} disabled={!s.show.lines} aria-label="Show the stage lines on the projector" title="Show the stage lines on the projector" onclick={() => s.show.lines && a.setLines({ ...s.show.lines, visible: !s.show.lines.visible })}><Icon name="eye" size={16} /></button>
        </div>
        <span class="grow"></span>
        <div class="pro-seg" role="group" aria-label="Guides">
          <button class:active={s.mappingSnap} aria-pressed={s.mappingSnap} aria-label="Snap" title="Snap (N)" onclick={() => a.setSnap(!s.mappingSnap)}><Icon name="snap" size={16} /><span>Snap</span></button>
          <button class:active={s.mappingGrid} aria-pressed={s.mappingGrid} aria-label="Grid" title="Grid (G)" onclick={() => a.setGrid(!s.mappingGrid)}><Icon name="grid" size={16} /><span>Grid</span></button>
          <button class:active={s.testGrid} aria-pressed={s.testGrid} aria-label="Test grid on the projector" title="Test grid on the projector (T)" onclick={a.toggleTestGrid}><Icon name="frame" size={16} /><span>Test</span></button>
          <button class:active={s.mapIdentify} aria-pressed={s.mapIdentify} aria-label="Number every surface on the projector" title="Number every surface on the projector" onclick={() => a.setIdentify(!s.mapIdentify)}><MapIcon name="identify" size={16} /><span>Numbers</span></button>
        </div>
        <InfoTip label="How the canvas works" glyph="help" text={canvasHelp} />
      </div>
    {/if}
    <div class="pro-monitor-head">
      <span class="out" class:live><i aria-hidden="true"></i>{view === 'map' ? 'Output' : 'Program'}<small>{s.mapBasis.width} × {s.mapBasis.height}</small></span>
      {#if s.blackout}<span class="state danger">Blackout</span>{:else if s.frozen}<span class="state">Held</span>{/if}
      {#if view === 'map' && !s.show.mapping}<span class="state">Mapping off: the projector shows the whole picture</span>{/if}
      {#if s.stageShown && view === 'map'}<span class="state quiet">Demo stage, only on this iPad</span>{/if}
      {#if view === 'play'}<span class="grow"></span>{#if desktopLink.state === 'linked'}<button class="desk-edit" class:active={deckOpen} aria-pressed={deckOpen} data-desk-deck title="The desktop's crossfader, macros and snapshots" onclick={() => (deckOpen = !deckOpen)}><Icon name="link" size={14} />Desktop deck</button>{/if}<button class="desk-edit" class:active={liveDraw} aria-pressed={liveDraw} data-draw-live title={livePainting ? 'Draw on the painting this row plays, over the program' : 'Start a live painting on this row and draw over the program'} onclick={drawLive}><Icon name="paint" size={14} />Draw</button>{/if}
      {#if view === 'map'}<span class="grow"></span>{#if desktopLink.state === 'linked' || desktopLink.state === 'lost'}<button class="desk-edit" class:active={deskMap} aria-pressed={deskMap} onclick={() => (deskMap = !deskMap)}><Icon name="link" size={14} />Edit the desktop</button>{/if}<label class="pro-switch small mapping-switch"><span><Icon name="power" size={14} />Mapping</span><input type="checkbox" role="switch" aria-label="Mapping" checked={s.show.mapping} onchange={(e) => a.setMapping(e.currentTarget.checked)} /></label>{/if}
    </div>
    <div class="pro-stage">
      <div class="pro-frame" class:staged={!!s.stageShown} bind:this={preview}>
        {#if s.stageShown}<div class="stage-layer" bind:this={stageLayer}><StageBackdrop template={s.stageShown} width={1280} /></div>{/if}
        {#key s.canvasGeneration}<canvas bind:this={output} aria-label="Live video output"></canvas>{/key}
        {#if s.visualsDown}<div class="visuals-down" role="alert"><strong>{s.visualsRestarting ? 'Restarting visuals…' : 'Visuals interrupted'}</strong><span>Your set is safe.</span><button disabled={s.visualsRestarting} onclick={a.restartVisuals}>Restart visuals</button></div>{/if}
        {#if view === 'map' && !s.clean}
          <MappingCanvas bind:this={mappingCanvas} {surfaces} selected={s.selectedSurface} selection={s.mapSelection} point={s.selectedPoint} snap={s.mappingSnap} grid={s.mappingGrid} multi={s.mapMulti}
            tool={s.mapDraw ? 'draw' : 'edit'} canvas={output} backdrop={stageLayer} basis={s.mapBasis} highlight={s.dropSurface} quietLabels={!!s.stageShown} precise
            onchange={a.mapChange} onbegin={a.mapCanvasBegin} oncommit={a.persist} onnotice={a.flash} ondrawn={a.drawnSurface}
            mask={s.mapMask} maskPoint={s.mapMaskPoint} maskTool={s.mapMaskTool} onmask={(m, p, t) => { a.mapMaskSet(m, p, t); inspectorFocus = 'mask'; }} ontaps={a.setTapped}
            onselect={(index, point, selection) => a.selectSurface(index, point, selection)}
            oncontext={(index, x, y) => { if (index !== null) surfaceMenuAt(index, x, y); }} />
        {/if}
        {#if view === 'map' && linesLiveOn && s.show.lines}<LiveDraw bind:this={linesDrawer} paintingId={s.show.lines.paintingId} tools={liveTools} onlive={a.paintLive}
          ondoc={(d) => { a.paintDoc(d); if (linesPrev && desktopLink.state === 'linked') linesDoc(linesPrev, d); linesPrev = d; linesUndo = !!linesDrawer?.canUndo(); }}
          onhover={(p) => { if (desktopLink.state === 'linked' && p) desktopLink.hover(p.x, p.y); }} />
          <LiveDrawBar bind:tools={liveTools} canUndo={linesUndo} onundo={() => linesDrawer?.undo()} onclear={() => linesDrawer?.clear()} onclose={() => (linesLiveOn = false)} />{/if}
        {#if view === 'play' && s.fluxPerform && !s.visualsDown && !liveDraw}<FluxPad value={s.flux} onchange={(v) => { a.setFlux(v); if (desktopLink.fluxToDesk && desktopLink.state === 'linked') desktopLink.flux.send(v); }} />{/if}
        {#if view === 'play' && deckOpen && desktopLink.state === 'linked' && !liveDraw}<ProDeskDeck onclose={() => (deckOpen = false)} />{/if}
        {#if view === 'play' && liveDraw && livePainting}<LiveDraw bind:this={liveDrawer} paintingId={livePainting} tools={liveTools} onlive={a.paintLive} ondoc={(d) => { a.paintDoc(d); liveUndo = !!liveDrawer?.canUndo(); }}
          onhover={(p) => { if (desktopLink.state === 'linked') { if (p) desktopLink.hover(p.x, p.y); } }} />{/if}
        {#if view === 'play' && liveDraw && livePainting}<LiveDrawBar bind:tools={liveTools} canUndo={liveUndo} onundo={() => liveDrawer?.undo()} onclear={() => liveDrawer?.clear()} onclose={() => (liveDraw = false)} />{/if}

      </div>
      <RecordControl source={a.programCanvas} hidden={view === 'library' || s.visualsDown} onsuccess={a.onRecorded} audioSource={s.audioSource} />
    </div>
    {#if s.capNotice && view === 'map'}<p class="ga-note cap" role="status">{s.capNotice}</p>{/if}
    {#if deskMap}<ProDesktopMap bind:this={deskMapper} chips={portrait} onclose={() => (deskMap = false)} />{/if}
  </section>

  <!-- Under the program: the library strip (Map), the clip grid (Play); the library grid (Library). -->
  <section class="pro-centre" aria-label={view === 'map' ? 'Library' : view === 'play' ? 'Clips' : 'Library'}>
    {#if view === 'map'}
      <ProLibraryStrip {s} {a} mode={r.library} compact={portrait} bind:tab={stripTab} hitAt={(x, y) => mappingCanvas?.surfaceAtClient(x, y) ?? null} onfull={() => { libTab = stripTab; setView('library'); }} />
    {:else if view === 'play'}
      <ProPlay {s} {a} part="centre" onlayermenu={layerMenuAt} />
    {:else if view === 'show'}
      <ProShow part="centre" onopen={openShowFile} onsample={openSample} />
    {:else}
      <ProLibraryView {s} {a} part="centre" bind:tab={libTab} bind:query={libQuery} bind:pick={libPick} columns={r.size === '13' ? 6 : portrait ? 5 : 4} onmap={() => setView('map')} />
    {/if}
  </section>

  <aside class="pro-inspector" aria-label="Inspector">
    {#if view === 'map' && deskMap}
      <ProDesktopInspector {portrait} />
    {:else if view === 'map'}
      <ProInspector {s} {a} withContent={portrait} bind:focus={inspectorFocus} oneffect={openEffects} onmenu={surfaceMenuAt} onlibrary={() => { libTab = 'visuals'; setView('library'); }} onfinishpolygon={() => mappingCanvas?.finishPolygon()} />
    {:else if view === 'play'}
      <ProPlay {s} {a} part="right" {portrait} onlayermenu={layerMenuAt} oneffect={openEffects} />
    {:else if view === 'show'}
      <ProShow part="right" onopen={openShowFile} onsample={openSample} />
    {:else}
      <ProLibraryView {s} {a} part="right" bind:tab={libTab} bind:query={libQuery} bind:pick={libPick} onmap={() => setView('map')} />
    {/if}
  </aside>

  <!-- Status bar: read only (the home indicator sits over its middle). -->
  <footer class="pro-status" aria-label="Status">
    <span>{statusLine}</span>
    <span class="grow"></span>
    {#if s.detail < 1}<span class="warn">Detail {Math.round(s.detail * 100)}%</span>{/if}
    <span class:good={s.fps >= 50}>{s.fps} FPS</span>
    <span>{tierName}</span>
    <span>{live ? 'Projector live' : 'No projector'}</span>
    <span>{clock}</span>
  </footer>

  {#if s.error}<div class="pro-toast error" role="alert"><span>{s.error}</span><button class="pro-icon" aria-label="Dismiss" onclick={a.dismissError}><Icon name="close" size={16} /></button></div>
  {:else if s.notice}<div class="pro-toast" role="status"><span>{s.notice}</span>{#if s.noticeLabel}<button onclick={a.runNotice}>{s.noticeLabel}</button>{/if}</div>{/if}
  {#if s.clean}<button class="pro-exit-clean" onclick={a.exitClean}>Return to the workspace</button>{/if}
</div>

{#if paintOpen}<ProPaint bpm={s.show.bpm} initial={paintInitial} lines={paintLines} onsaved={(doc) => a.paintingSaved(doc.id)} onlive={paintLines ? linesLive : undefined} ondoc={paintLines ? linesDoc : undefined} onclose={() => { paintOpen = false; paintInitial = null; paintLines = false; }} onuse={(doc) => { a.usePainting(doc); paintOpen = false; setView('map'); }} />{/if}
{#if ss.opening}<ProShowOpen tier={s.tier} chip={s.chip} onopened={() => setView('show')} />{/if}
{#if menu}<ProMenu x={menu.x} y={menu.y} title={menu.title} items={menu.items} onpick={menu.run} onclose={() => (menu = null)} />{/if}
{#if tourIndex !== null || tourWelcome}<ProGuidedTour index={tourIndex ?? 0} welcome={tourWelcome} onstep={tourStep} onstart={tourStart} onclose={tourClose} />{/if}
{#if shortcutsOpen}<ProShortcuts onclose={() => { shortcutsOpen = false; heldOpen = false; }} />{/if}
{#if s.pickerOpen}<ClipPicker target={s.pickerTarget} visuals={s.libraryShaders} media={s.show.clips.filter((c) => c.kind === 'video' || c.kind === 'image')} paintings={listPaintings()} onpainting={a.pickerPainting} onnewpainting={a.pickerNewPainting}
  depth={s.depth} depthReason={s.depthReason} onvisual={a.pickerVisual} onclip={a.pickerClip} onimport={a.pickerImport} oncamera={a.pickerCamera} ondepth={a.pickerDepth} onremove={a.pickerRemove} onclose={a.closePicker} />{/if}
{#if fxTarget}<EffectBrowser effects={MOBILE_EFFECTS} scope={fxTarget.scope} onadd={(type) => { const t = fxTarget!.target; fxTarget = null; a.addEffect(t, type); }} onclose={() => (fxTarget = null)} />{/if}
