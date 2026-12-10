<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { launchClockPosition } from '../stores/launchClock';
  import {
    createDefaultLinesSequence, currentStep, LINE_STEP_ACTIONS, LINES_STEP_DIVISIONS, normalizeLinesSequence, sequenceBeat,
    type LineStepAction, type LinesOrder, type LinesSequence, type LinesStepDivision,
  } from '../lines/sequence';
  import { project, selectedLayer, layers, scheduleHistorySnapshot } from '../stores/layers';
  import { linesStore } from '../stores/lines';
  import { generateUUID } from '../types';
  import type {
    LinesContent,
    LineElement,
    LineStroke,
    LineStrokeType,
    LineDrawAnimation,
    LineToolMode,
    LineLoopMode,
    LinesRevealMode,
  } from '../lines/types';
  import { LINE_STYLE2, LINE_EFFECTS, LINE_LOOK_DEFAULTS, LINE_STYLE_CONTROLS, type LineEffect, type LineEffectType, type LineLook } from '../lines/types';
  import { createDefaultDrawAnimation, LINES_REVEAL_DEFAULTS, LINES_SHADER_DEFAULTS, type LinesShaderMapping, type LinesShaderAcross, type LinesShaderCombine } from '../lines/types';
  import { restartLinesAnimation } from '../lines/linesClock';
  import { nextLineZIndex } from '../lines/geometry';
  import { layerSides, traceLayers, type TraceMode } from '../lines/linkedLines';
  import { LINES_BORDER_MODE_LIST, type LinesBorderMode } from '../lines/types';

  // Dual-mode props: no props = mapping mode, with props = VJ mode
  export let content: LinesContent | undefined = undefined;
  export let onUpdate: ((updates: Partial<LinesContent>) => void) | undefined = undefined;
  export let compact: boolean = false;

  // Tab state
  let activeTab: 'tools' | 'stroke' | 'animation' | 'settings' = 'tools';
  // Draw Animation edits every line unless "This line" is picked.
  let drawScope: 'all' | 'one' = 'all';
  // Shape (Closed, corners, smoothing) edits every line of the same kind,
  // unless "This line" is picked.
  let shapeScope: 'all' | 'one' = 'all';

  // Listen for lines mode resets from App.svelte
  onMount(() => {
    const handleModeChange = (e: CustomEvent<{ mode: LineToolMode }>) => {
      linesStore.setToolMode(e.detail.mode);
    };
    window.addEventListener('lines-mode-change', handleModeChange as EventListener);
    return () => {
      window.removeEventListener('lines-mode-change', handleModeChange as EventListener);
    };
  });

  // Stroke type options
  const strokeTypes: { type: LineStrokeType; label: string }[] = [
    { type: 'solid', label: 'Solid' },
    { type: 'dashed', label: 'Dashed' },
    { type: 'dotted', label: 'Dotted' },
    { type: 'glow', label: 'Glow' },
    { type: 'neon', label: 'Neon' },
    { type: 'electric', label: 'Electric' },
    { type: 'fire', label: 'Fire' },
    { type: 'snake', label: 'Snake' },
    { type: 'multiTail', label: 'Multi-tail' },
    { type: 'pulse', label: 'Pulse' },
    { type: 'scanner', label: 'Scanner' },
    { type: 'rainbow', label: 'Rainbow' },
    { type: 'laser', label: 'Laser' },
    { type: 'pipe', label: 'Pipe' },
    ...Object.entries(LINE_STYLE2).map(([type, d]) => ({ type: type as LineStrokeType, label: d.label })),
  ];

  // === Reactive derivations ===
  $: layer = $selectedLayer;
  $: layerId = layer?.id ?? null;
  $: lc = content ?? (layer?.type === 'lines' ? layer.linesContent : null);
  $: elements = lc?.elements ?? [];
  $: selectedElementId = lc?.selectedElementId ?? null;
  $: selectedEl = elements.find((e) => e.id === selectedElementId) ?? null;
  // The line whose draw settings the Animation tab shows: the selected one,
  // or the first when editing all lines with none selected.
  $: animEl = selectedEl ?? (drawScope === 'all' ? elements[0] ?? null : null);
  $: revealMode = (lc?.revealMode ?? 'off') as LinesRevealMode;
  // ── Trace mapped layers ──
  let traceMode: TraceMode = 'edges';
  let traceFollow = true;
  let tracePicked: string[] = [];
  $: traceable = content ? [] : $layers.filter((l) => l.id !== layerId && l.type !== 'lines' && l.type !== 'group' && l.type !== 'mask' && !!layerSides(l));
  $: tracePicked = tracePicked.filter((id) => traceable.some((l) => l.id === id));
  function toggleTrace(id: string) {
    tracePicked = tracePicked.includes(id) ? tracePicked.filter((x) => x !== id) : [...tracePicked, id];
  }
  function addTraced() {
    if (!lc) return;
    const picked = traceable.filter((l) => tracePicked.includes(l.id));
    const traced = traceLayers(picked, traceMode, layer?.corners, traceFollow);
    if (!traced.length) return;
    let z = nextLineZIndex(elements);
    for (const el of traced) el.zIndex = z++;
    updateContent({ elements: [...elements, ...traced], selectedElementId: traced[0].id });
    tracePicked = [];
  }
  $: linkedLayerName = selectedEl?.link ? ($layers.find((l) => l.id === selectedEl!.link!.layerId)?.name ?? null) : null;
  // ── Border ──
  $: borderMode = (lc?.borderMode ?? 'off') as LinesBorderMode;
  const BORDER_LABELS: Record<LinesBorderMode, { label: string; title: string }> = {
    off: { label: 'Off', title: 'Every edge lit' },
    blink: { label: 'Blink', title: 'All edges on, then all off, on the beat' },
    half: { label: 'Half', title: 'Every other edge lit, swapping on the beat' },
    quarter: { label: 'Quarter', title: 'Every fourth edge lit, stepping round on the beat' },
  };
  // ── Order and the step sequencer ──
  $: lineOrder = (lc?.sequenceOrder ?? 'drawn') as LinesOrder;
  $: seq = normalizeLinesSequence(lc?.sequence);
  $: groups = [...new Set(elements.map((e) => (e.group ?? '').trim()).filter(Boolean))].sort();
  const ORDERS: { id: LinesOrder; label: string; title: string }[] = [
    { id: 'drawn', label: 'Drawn', title: 'In the order the lines were drawn' },
    { id: 'leftRight', label: 'Left → right', title: 'Across the canvas from left to right' },
    { id: 'fromPoint', label: 'From point', title: 'Outward from a point' },
    { id: 'random', label: 'Random', title: 'A shuffled order' },
    { id: 'steps', label: 'Steps', title: 'A step sequencer on the beat: rows of lines or groups' },
  ];
  const STEP_ACTION_LABELS = ['Off', 'Draw on', 'Flash', 'Draw off'];
  const DRAW_MOTIONS: { id: 'draw' | 'boomerang' | 'chase' | 'yoyo'; label: string; title: string }[] = [
    { id: 'draw', label: 'Draw on', title: 'The line grows from its start (Trail makes it a moving stroke)' },
    { id: 'boomerang', label: 'Boomerang', title: 'A lit piece runs from end to end and back' },
    { id: 'chase', label: 'Chase', title: 'Evenly spaced pieces run along the line' },
    { id: 'yoyo', label: 'Yoyo', title: 'Draws on, then wipes off into the far end; Ping-pong brings it back' },
  ];
  function setSeq(updates: Partial<LinesSequence>) {
    updateContent({ sequence: normalizeLinesSequence({ ...seq, ...updates }) });
  }
  function setCell(r: number, k: number, action: LineStepAction) {
    const rows = seq.rows.map((row, i) => (i === r ? { ...row, cells: row.cells.map((c, j) => (j === k ? action : c)) } : row));
    setSeq({ rows });
  }
  function cycleCell(r: number, k: number) {
    setCell(r, k, (((seq.rows[r].cells[k] ?? 0) + 1) % LINE_STEP_ACTIONS) as LineStepAction);
  }
  function addRow(value: string) {
    const [kind, ...rest] = value.split(':');
    const id = rest.join(':');
    setSeq({ rows: [...seq.rows, { id: `${value}:${Date.now().toString(36)}`, target: { kind: kind as 'line' | 'group', id }, cells: new Array(seq.steps).fill(0) }] });
  }
  function removeRow(r: number) {
    setSeq({ rows: seq.rows.filter((_, i) => i !== r) });
  }
  function rowLabel(row: LinesSequence['rows'][number]): string {
    if (row.target.kind === 'group') return row.target.id;
    return elements.find((e) => e.id === row.target.id)?.name ?? 'Missing line';
  }
  function setElementGroup(id: string, group: string) {
    updateElements(elements.map((e) => (e.id === id ? { ...e, group: group.trim() || undefined } : e)));
  }
  // The playhead: the app's beat, sampled a few times a second.
  let playStep = -1;
  let playTimer: ReturnType<typeof setInterval> | null = null;
  $: if (lineOrder === 'steps' && !playTimer) {
    playTimer = setInterval(() => {
      const s = normalizeLinesSequence(lc?.sequence);
      playStep = currentStep(s, sequenceBeat(s, launchClockPosition(performance.now()).beat, performance.now() / 1000));
    }, 50);
  } else if (lineOrder !== 'steps' && playTimer) {
    clearInterval(playTimer);
    playTimer = null;
    playStep = -1;
  }
  onDestroy(() => { if (playTimer) clearInterval(playTimer); });
  $: shaderMapping = (lc?.shaderMapping ?? 'window') as LinesShaderMapping;
  const SHADER_MAPPINGS: { id: LinesShaderMapping; label: string; title: string }[] = [
    { id: 'window', label: 'Window', title: 'Look through the lines at the picture where it is on screen' },
    { id: 'stretch', label: 'Stretch', title: 'The whole picture once along each line, end to end' },
    { id: 'repeat', label: 'Repeat', title: 'The picture repeats along the line every tile length' },
    { id: 'crop', label: 'Crop', title: 'The picture at its own size from the start of the line; the rest of the line goes dark' },
  ];
  const SHADER_ACROSS: { id: LinesShaderAcross; label: string; title: string }[] = [
    { id: 'fit', label: 'Fit width', title: "The picture's full height fitted to the line's width" },
    { id: 'strip', label: 'Centre strip', title: 'A 1:1 strip from the middle of the picture' },
    { id: 'mirror', label: 'Mirror', title: 'Mirrored from the centre of the line out to both edges' },
  ];
  const SHADER_COMBINES: { id: LinesShaderCombine; label: string; title: string }[] = [
    { id: 'replace', label: 'Replace colour', title: "The shader's colour on the style's shape and glow" },
    { id: 'glow', label: 'Colour the glow', title: "The style's brightness, tinted by the shader (white cores stay white)" },
    { id: 'mask', label: 'Mask only', title: "The shader on the line's solid shape, with no glow" },
  ];
  $: toolMode = $linesStore.toolMode;
  $: newLine = $linesStore.newLine;

  // === Color helpers ===
  function rgbaToHex(rgba: [number, number, number, number]): string {
    const r = Math.round(rgba[0] * 255).toString(16).padStart(2, '0');
    const g = Math.round(rgba[1] * 255).toString(16).padStart(2, '0');
    const b = Math.round(rgba[2] * 255).toString(16).padStart(2, '0');
    return `#${r}${g}${b}`;
  }

  function hexToRgba(hex: string, alpha: number = 1): [number, number, number, number] {
    const r = parseInt(hex.slice(1, 3), 16) / 255;
    const g = parseInt(hex.slice(3, 5), 16) / 255;
    const b = parseInt(hex.slice(5, 7), 16) / 255;
    return [r, g, b, alpha];
  }

  // === Content update helpers ===
  function updateContent(updates: Partial<LinesContent>) {
    if (onUpdate) {
      // VJ mode
      onUpdate(updates);
    } else if (layerId && lc) {
      // Mapping mode
      project.updateLayer(layerId, { linesContent: { ...lc, ...updates } }, { history: false });
      scheduleHistorySnapshot(`lines:${layerId}:${Object.keys(updates).sort().join(',')}`);
    }
  }

  function updateElements(updatedElements: LineElement[]) {
    updateContent({ elements: updatedElements });
  }

  function updateSelectedElement(updates: Partial<LineElement>) {
    if (!selectedEl || !lc) return;
    const updated = elements.map((e) =>
      e.id === selectedEl!.id ? { ...e, ...updates } : e
    );
    updateElements(updated);
  }

  function updateSelectedStroke(stroke: LineStroke) {
    updateSelectedElement({ stroke });
  }

  function updateShapeProp(key: string, value: unknown) {
    if (!selectedEl) return;
    if (shapeScope === 'all' && elements.length > 1) {
      // Only the changed setting goes to every line of the same kind; a
      // line too short to close stays open.
      const kind = selectedEl.shape.type;
      updateElements(elements.map((e) => {
        if (e.shape.type !== kind) return e;
        if (key === 'closed' && value && e.shape.points.length < 3) return e;
        return { ...e, shape: { ...e.shape, [key]: value } as LineElement['shape'] };
      }));
      return;
    }
    updateSelectedElement({ shape: { ...selectedEl.shape, [key]: value } as LineElement['shape'] });
  }

  function updateLook(patch: Partial<LineLook>) {
    if (!selectedEl) return;
    updateSelectedElement({ look: { ...(selectedEl.look ?? {}), ...patch } });
  }

  function updateStrokeProp(key: string, value: unknown) {
    if (!selectedEl) return;
    updateSelectedStroke({ ...selectedEl.stroke, [key]: value } as LineStroke);
  }

  function updateSelectedMotionFx(updates: Partial<import('../lines/types').LineMotionFx>) {
    if (!elements.length) return;
    // Motion FX is a layer-wide look: apply to every line so picking a mode
    // moves the whole drawing together.
    const updated = elements.map((element) => {
      const current = element.motionFx ?? { mode: 'none' as const, amount: 0.5, speed: 1 };
      return { ...element, motionFx: { ...current, ...updates } };
    });
    updateElements(updated);
  }

  function updateSelectedDrawAnimation(updates: Partial<LineDrawAnimation>) {
    if (drawScope === 'all') {
      if (!elements.length) return;
      // Only the changed setting goes to every line; the rest stay their own.
      updateElements(elements.map((e) => ({ ...e, drawAnimation: { ...e.drawAnimation, ...updates } })));
      return;
    }
    if (!selectedEl) return;
    updateSelectedElement({ drawAnimation: { ...selectedEl.drawAnimation, ...updates } });
  }

  /**
   * Every line's draw animation and motion, the layer's stagger and Light Up
   * back to their defaults, and the animations restarted. Undo brings the
   * settings back.
   */
  function resetAllAnimations() {
    if (!lc) return;
    updateContent({
      elements: elements.map((e) => ({
        ...e,
        drawAnimation: createDefaultDrawAnimation(),
        motionFx: { mode: 'none', amount: 0.5, speed: 1 },
      })),
      globalDrawSpeed: 1,
      staggerMode: 'simultaneous',
      staggerDelay: 200,
      waveWindowSize: 3,
      ...LINES_REVEAL_DEFAULTS,
    });
    if (layerId && !onUpdate) restartLinesAnimation(layerId);
    window.dispatchEvent(new CustomEvent('lines-reset-animations'));
  }

  // === Tool mode ===
  function setToolMode(mode: LineToolMode) {
    linesStore.setToolMode(mode);
    window.dispatchEvent(new CustomEvent('lines-mode-change', { detail: { mode } }));
  }

  // === Per-line effects ===
  function writeEffects(effects: LineEffect[]) {
    if (!selectedEl) return;
    const id = selectedEl.id;
    updateElements(elements.map((e) => (e.id === id ? { ...e, effects } : e)));
  }
  function addLineEffect(type: LineEffectType) {
    writeEffects([...(selectedEl?.effects ?? []), { type, amount: type === 'strobe' ? 1 : 0.5, speed: type === 'strobe' ? 4 : 1 }]);
  }
  function setLineEffect(type: LineEffectType, patch: Partial<LineEffect>) {
    writeEffects((selectedEl?.effects ?? []).map((f) => (f.type === type ? { ...f, ...patch } : f)));
  }
  function removeLineEffect(type: LineEffectType) {
    writeEffects((selectedEl?.effects ?? []).filter((f) => f.type !== type));
  }

  // === Stroke type switching ===
  function changeStrokeType(type: LineStrokeType) {
    if (!selectedEl) return;
    const currentColor: [number, number, number, number] =
      'color' in selectedEl.stroke ? selectedEl.stroke.color : [0, 1, 0.5, 1];
    const currentWidth = selectedEl.stroke.width;

    let stroke: LineStroke;
    switch (type) {
      case 'solid':
        stroke = { type: 'solid', color: currentColor, width: currentWidth, cap: 'round', join: 'round' };
        break;
      case 'dashed':
        stroke = { type: 'dashed', color: currentColor, width: currentWidth, dashLength: 0.3, gapLength: 0.2, animated: true, animationSpeed: 1 };
        break;
      case 'dotted':
        stroke = { type: 'dotted', color: currentColor, width: currentWidth, dotSize: 0.1, spacing: 0.15, animated: false, animationSpeed: 1 };
        break;
      case 'glow':
        stroke = { type: 'glow', color: currentColor, width: currentWidth, glowSize: 15, glowIntensity: 1, pulseSpeed: 0 };
        break;
      case 'neon':
        stroke = { type: 'neon', color: currentColor, width: currentWidth, glowSize: 20, flickerSpeed: 0.5, flickerIntensity: 0.3 };
        break;
      case 'electric':
        stroke = { type: 'electric', color: currentColor, width: currentWidth, arcIntensity: 1, speed: 1, branches: 3 };
        break;
      case 'fire':
        stroke = { type: 'fire', color: [1, 0.4, 0, 1], width: currentWidth, intensity: 1, speed: 1 };
        break;
      case 'snake':
        stroke = { type: 'snake', color: currentColor, width: currentWidth, length: 0.5, speed: 1, tailFade: true, headGlow: true, bidirectional: false, snakeCount: 1 };
        break;
      case 'multiTail':
        stroke = { type: 'multiTail', color: currentColor, width: currentWidth, tailCount: 3, tailLength: 0.3, spacing: 0.2, speed: 1, tailFade: true, headGlow: true, colorShift: false, colorShiftAmount: 0.1 };
        break;
      case 'pulse':
        stroke = { type: 'pulse', color: currentColor, width: currentWidth, pulseCount: 5, speed: 1, fadeLength: 0.2, direction: 'forward' };
        break;
      case 'scanner':
        stroke = { type: 'scanner', color: currentColor, width: currentWidth, beamWidth: 0.1, speed: 1, trail: 0.3 };
        break;
      case 'rainbow':
        stroke = { type: 'rainbow', width: currentWidth, saturation: 1, brightness: 1, speed: 0.5, segments: 6 };
        break;
      case 'laser':
        stroke = { type: 'laser', color: currentColor, width: currentWidth, intensity: 1.5, scatter: 0.3, flicker: 0.1 };
        break;
      case 'pipe':
        stroke = { type: 'pipe', color: currentColor, width: currentWidth, depth: 0.5, edgeLight: 1, edgeLightColor: [1, 1, 1, 0.5], specular: 0.5, roughness: 0.3 };
        break;
      default:
        stroke = LINE_STYLE2[type]
          ? ({ type, color: currentColor, width: currentWidth, ...LINE_STYLE2[type].defaults } as LineStroke)
          : { type: 'solid', color: currentColor, width: currentWidth, cap: 'round', join: 'round' };
    }
    updateSelectedStroke(stroke);
  }

  // === Element CRUD ===
  function selectElement(elementId: string | null) {
    updateContent({ selectedElementId: elementId });
  }

  function removeElement(elementId: string) {
    if (!lc) return;
    const filtered = elements.filter((e) => e.id !== elementId);
    const newSelectedId = selectedElementId === elementId ? null : selectedElementId;
    updateContent({ elements: filtered, selectedElementId: newSelectedId });
  }

  function duplicateElement(elementId: string) {
    if (!lc) return;
    const el = elements.find((e) => e.id === elementId);
    if (!el) return;
    const newEl: LineElement = {
      ...structuredClone(el),
      id: generateUUID(),
      name: `${el.name} Copy`,
      position: { x: el.position.x + 0.05, y: el.position.y + 0.05 },
      zIndex: nextLineZIndex(elements),
    };
    updateContent({ elements: [...elements, newEl], selectedElementId: newEl.id });
  }

  function toggleElementVisibility(elementId: string) {
    const updated = elements.map((e) =>
      e.id === elementId ? { ...e, visible: !e.visible } : e
    );
    updateElements(updated);
  }

  function toggleElementLock(elementId: string) {
    const updated = elements.map((e) =>
      e.id === elementId ? { ...e, locked: !e.locked } : e
    );
    updateElements(updated);
  }

  // === Apply to all ===
  function applyAnimationToAll() {
    if (!selectedEl || !lc) return;
    const animSettings = { ...selectedEl.drawAnimation };
    const updated = elements.map((e) => ({
      ...e,
      drawAnimation: { ...animSettings },
    }));
    updateElements(updated);
  }

  function applyStrokeToAll() {
    if (!selectedEl || !lc) return;
    const strokeSettings = structuredClone(selectedEl.stroke);
    const look = selectedEl.look ? structuredClone(selectedEl.look) : undefined;
    const updated = elements.map((e) => ({
      ...e,
      stroke: { ...strokeSettings },
      look: look ? { ...look } : e.look,
    }));
    updateElements(updated);
  }

  // === Available sources for shared shader mask (from other layers in the project) ===
  $: sharedShaderSources = ($layers || [])
    .filter((l: any) => l.id !== layerId && l.source?.src)
    .map((l: any) => ({
      id: l.source.src === 'ai-generated' || l.source.src === 'js-animation'
        ? l.source.id : l.source.src,
      label: l.source.name || l.name || 'Unnamed',
      type: l.source.type || 'unknown',
      layerName: l.name,
    }));

  // === Element list collapsed state ===
  let elementsCollapsed = false;
</script>

{#if lc}
  <div data-help-page="layers" class="lines-panel" class:compact>
    <!-- Header -->
    <div class="lp-header">
      <span class="lp-title">Lines</span>
      <span class="el-badge">{elements.length}</span>
    </div>

    <!-- Compact elements list — always visible -->
    {#if elements.length > 0}
      <div class="elements-strip">
        <button class="strip-toggle" onclick={() => elementsCollapsed = !elementsCollapsed}>
          {elementsCollapsed ? '▶' : '▼'} Elements ({elements.length})
        </button>
        {#if !elementsCollapsed}
          <div class="elements-strip-list">
            {#each elements as el}
              <div
                class="strip-el"
                class:selected={selectedElementId === el.id}
                onclick={() => selectElement(el.id)}
                title="{el.name} — {el.stroke.type}"
                role="button"
                tabindex="0"
              >
                <span class="strip-name">{el.name}</span>
                <span class="strip-type">{el.stroke.type}</span>
                <button class="strip-del" title="Delete" onclick={(e) => { e.stopPropagation(); removeElement(el.id); }}>✕</button>
              </div>
            {/each}
          </div>
        {/if}
      </div>
    {/if}

    <!-- Tabs -->
    <div class="lp-tabs">
      <button class:active={activeTab === 'tools'} onclick={() => activeTab = 'tools'}>Draw</button>
      <button class:active={activeTab === 'stroke'} onclick={() => activeTab = 'stroke'}>Stroke</button>
      <button class:active={activeTab === 'animation'} onclick={() => activeTab = 'animation'}>Animation</button>
      <button class:active={activeTab === 'settings'} onclick={() => activeTab = 'settings'}>Settings</button>
    </div>

    <!-- Content -->
    <div class="lp-content">
      <!-- ============ TAB 1: DRAW TOOLS ============ -->
      {#if activeTab === 'tools'}
        <div class="sec-label">Tool Mode</div>
        <div class="tool-grid">
          <button class="tool-btn" class:active={toolMode === 'select'} onclick={() => setToolMode('select')}>
            <span class="tool-icon">&#10022;</span>
            <span class="tool-label">Select</span>
          </button>
          <button class="tool-btn" class:active={toolMode === 'freehand'} onclick={() => setToolMode('freehand')}>
            <span class="tool-icon">&#9998;</span>
            <span class="tool-label">Freehand</span>
          </button>
          <button class="tool-btn" class:active={toolMode === 'pointClick'} onclick={() => setToolMode('pointClick')}>
            <span class="tool-icon">&#8889;</span>
            <span class="tool-label">Point-click</span>
          </button>
        </div>

        {#if toolMode === 'freehand'}
          <div class="sec-label">Freehand Settings</div>
          <div class="slider-col">
            <div class="sc">
              <label>Smoothing <b>{newLine.smoothing.toFixed(2)}</b></label>
              <input type="range" min="0" max="1" step="0.05" value={newLine.smoothing}
                oninput={(e) => linesStore.setNewLineSettings({ smoothing: parseFloat((e.target as HTMLInputElement).value) })} />
            </div>
          </div>
          <div class="drawing-hint">Click and drag to draw. Hold Shift to constrain.</div>
        {/if}

        {#if toolMode === 'pointClick'}
          <div class="sec-label">Point-Click Settings</div>
          <div class="slider-col">
            <div class="sc">
              <label>Corner style</label>
              <select class="inline-select" value={newLine.cornerStyle}
                onchange={(e) => linesStore.setNewLineSettings({ cornerStyle: (e.target as HTMLSelectElement).value as typeof newLine.cornerStyle })}>
                <option value="sharp">Sharp</option>
                <option value="rounded">Rounded</option>
                <option value="chamfer">Chamfer</option>
              </select>
            </div>
            {#if newLine.cornerStyle !== 'sharp'}
              <div class="sc">
                <label>Corner radius <b>{newLine.cornerRadius}</b></label>
                <input type="range" min="0" max="50" step="1" value={newLine.cornerRadius}
                  oninput={(e) => linesStore.setNewLineSettings({ cornerRadius: parseFloat((e.target as HTMLInputElement).value) })} />
              </div>
            {/if}
          </div>
          <div class="check-row">
            <label><input type="checkbox" checked={newLine.closed}
              onchange={(e) => linesStore.setNewLineSettings({ closed: (e.target as HTMLInputElement).checked })} /> Closed</label>
          </div>
          <div class="drawing-hint">Click to add points. Shift = straight. Double-click or right-click to finish. Esc to cancel.</div>
        {/if}

        {#if toolMode === 'select'}
          <div class="drawing-hint">Click elements on canvas to select. Use Freehand or Point-click to draw new lines.</div>
        {/if}

        {#if selectedEl?.link}
          <div class="sec-label">Traced line</div>
          <div class="control-row">
            <span class="control-label">Follows</span>
            <span class="link-name">{linkedLayerName ?? 'a deleted layer'}{selectedEl.link.edge === 'outline' ? ', outline' : `, edge ${Number(selectedEl.link.edge) + 1}`}</span>
            <button class="mini-btn" title="Stop following the layer; the line keeps its place and its points can be edited"
              onclick={() => updateSelectedElement({ link: undefined })}>Unlink</button>
          </div>
        {/if}

        {#if !content}
          <div class="sec-label">Trace mapped layers</div>
          {#if traceable.length === 0}
            <div class="drawing-hint">Map a layer first: its edges can then be traced into lines here.</div>
          {:else}
            {@const allPicked = tracePicked.length === traceable.length}
            <div class="trace-all">
              <span>{tracePicked.length} of {traceable.length} picked</span>
              <button type="button" onclick={() => (tracePicked = allPicked ? [] : traceable.map((l) => l.id))}>{allPicked ? 'Deselect all' : 'Select all'}</button>
            </div>
            <div class="trace-list">
              {#each traceable as l (l.id)}
                <label class="trace-item"><input type="checkbox" checked={tracePicked.includes(l.id)} onchange={() => toggleTrace(l.id)} /> {l.name}</label>
              {/each}
            </div>
            <div class="control-row">
              <span class="control-label">Make</span>
              <div class="seg">
                <button class:on={traceMode === 'edges'} title="One line for each side, so they can draw on one after another" onclick={() => (traceMode = 'edges')}>A line per edge</button>
                <button class:on={traceMode === 'outline'} title="One closed line round each layer" onclick={() => (traceMode = 'outline')}>One outline</button>
              </div>
            </div>
            <div class="check-row">
              <label title="When the layer is re-pinned, its lines move with it"><input type="checkbox" bind:checked={traceFollow} /> Follow the layers</label>
            </div>
            <button class="trace-btn" disabled={tracePicked.length === 0} onclick={addTraced}>
              Add {tracePicked.length > 1 ? `lines for ${tracePicked.length} layers` : 'lines'}
            </button>
          {/if}
        {/if}

      <!-- ============ TAB 2: STROKE EFFECTS ============ -->
      {:else if activeTab === 'stroke'}
        {#if selectedEl}
          <div class="sec-label">Shape</div>
          {#if elements.length > 1}
            <div class="scope-toggle" role="group" aria-label="Which lines the shape settings change">
              <button class:active={shapeScope === 'all'} onclick={() => (shapeScope = 'all')}
                title="Change every line of this kind">All lines</button>
              <button class:active={shapeScope === 'one'} onclick={() => (shapeScope = 'one')}
                title="Change only the selected line">This line</button>
            </div>
          {/if}
          {#if selectedEl.shape.type === 'freehand'}
            <div class="control-row">
              <span class="control-label">Smoothing</span>
              <input type="range" min="0" max="1" step="0.05" value={selectedEl.shape.smoothing ?? 0.5}
                oninput={(e) => updateShapeProp('smoothing', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{(selectedEl.shape.smoothing ?? 0.5).toFixed(2)}</span>
            </div>
          {:else if selectedEl.shape.type === 'pointClick'}
            <div class="check-row">
              <label><input type="checkbox" checked={!!selectedEl.shape.closed}
                disabled={selectedEl.shape.points.length < 3}
                onchange={(e) => updateShapeProp('closed', (e.target as HTMLInputElement).checked)} /> Closed</label>
            </div>
            <div class="control-row">
              <span class="control-label">Corner style</span>
              <select value={selectedEl.shape.cornerStyle ?? 'sharp'}
                onchange={(e) => updateShapeProp('cornerStyle', (e.target as HTMLSelectElement).value)}>
                <option value="sharp">Sharp</option>
                <option value="rounded">Rounded</option>
                <option value="chamfer">Chamfer</option>
              </select>
            </div>
            {#if (selectedEl.shape.cornerStyle ?? 'sharp') !== 'sharp'}
              <div class="control-row">
                <span class="control-label">Corner radius</span>
                <input type="range" min="0" max="50" step="1" value={selectedEl.shape.cornerRadius ?? 0}
                  oninput={(e) => updateShapeProp('cornerRadius', parseFloat((e.target as HTMLInputElement).value))} />
                <span class="control-value">{selectedEl.shape.cornerRadius ?? 0}</span>
              </div>
            {/if}
          {/if}

          <div class="sec-label">Style</div>
          <div class="style-grid" role="listbox" aria-label="Line style">
            {#each strokeTypes as st}
              <button class="style-card" class:on={selectedEl.stroke.type === st.type} role="option" aria-selected={selectedEl.stroke.type === st.type}
                title={st.label} onclick={() => changeStrokeType(st.type)}>
                <img src={`${import.meta.env.BASE_URL}lines-styles/${st.type}.jpg`} alt="" loading="lazy" draggable="false" />
                <span>{st.label}</span>
              </button>
            {/each}
          </div>

          <!-- Color (all types except rainbow) -->
          {#if 'color' in selectedEl.stroke}
            <div class="control-row">
              <span class="control-label">Color</span>
              <input
                type="color"
                value={rgbaToHex(selectedEl.stroke.color)}
                oninput={(e) => {
                  if (!selectedEl) return;
                  const c = hexToRgba((e.target as HTMLInputElement).value, 'color' in selectedEl.stroke ? selectedEl.stroke.color[3] : 1);
                  updateStrokeProp('color', c);
                }}
              />
              <span class="control-label" style="width:auto">Alpha</span>
              <input
                type="range" min="0" max="1" step="0.05"
                value={selectedEl.stroke.color[3]}
                oninput={(e) => {
                  if (!selectedEl || !('color' in selectedEl.stroke)) return;
                  const c = selectedEl.stroke.color;
                  updateStrokeProp('color', [c[0], c[1], c[2], parseFloat((e.target as HTMLInputElement).value)]);
                }}
              />
            </div>
          {/if}

          <!-- Width (all types) -->
          <div class="control-row">
            <span class="control-label">Width</span>
            <input
              type="range" min="1" max="50" step="0.5"
              value={selectedEl.stroke.width}
              oninput={(e) => updateStrokeProp('width', parseFloat((e.target as HTMLInputElement).value))}
            />
            <span class="control-value">{selectedEl.stroke.width}</span>
          </div>

          <!-- Type-specific controls -->
          <!-- Line ends are always round; how corners join follows Corner
               style above (Sharp and Chamfer mitre, Rounded is round). -->
          {#if selectedEl.stroke.type === 'dashed'}
            <div class="sec-label">Dash Options</div>
            <div class="control-row">
              <span class="control-label">Dash</span>
              <input type="range" min="0.05" max="1" step="0.05" value={selectedEl.stroke.dashLength}
                oninput={(e) => updateStrokeProp('dashLength', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.dashLength.toFixed(2)}</span>
            </div>
            <div class="control-row">
              <span class="control-label">Gap</span>
              <input type="range" min="0.05" max="1" step="0.05" value={selectedEl.stroke.gapLength}
                oninput={(e) => updateStrokeProp('gapLength', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.gapLength.toFixed(2)}</span>
            </div>
            <div class="check-row">
              <label><input type="checkbox" checked={selectedEl.stroke.animated}
                onchange={(e) => updateStrokeProp('animated', (e.target as HTMLInputElement).checked)} /> Animated</label>
            </div>
            {#if selectedEl.stroke.animated}
              <div class="control-row">
                <span class="control-label">Speed</span>
                <input type="range" min="0.1" max="5" step="0.1" value={selectedEl.stroke.animationSpeed}
                  oninput={(e) => updateStrokeProp('animationSpeed', parseFloat((e.target as HTMLInputElement).value))} />
                <span class="control-value">{selectedEl.stroke.animationSpeed.toFixed(1)}</span>
              </div>
            {/if}

          {:else if selectedEl.stroke.type === 'dotted'}
            <div class="sec-label">Dot Options</div>
            <div class="control-row">
              <span class="control-label">Dot size</span>
              <input type="range" min="0.01" max="0.5" step="0.01" value={selectedEl.stroke.dotSize}
                oninput={(e) => updateStrokeProp('dotSize', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.dotSize.toFixed(2)}</span>
            </div>
            <div class="control-row">
              <span class="control-label">Spacing</span>
              <input type="range" min="0.02" max="0.5" step="0.01" value={selectedEl.stroke.spacing}
                oninput={(e) => updateStrokeProp('spacing', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.spacing.toFixed(2)}</span>
            </div>
            <div class="check-row">
              <label><input type="checkbox" checked={selectedEl.stroke.animated}
                onchange={(e) => updateStrokeProp('animated', (e.target as HTMLInputElement).checked)} /> Animated</label>
            </div>
            {#if selectedEl.stroke.animated}
              <div class="control-row">
                <span class="control-label">Speed</span>
                <input type="range" min="0.1" max="5" step="0.1" value={selectedEl.stroke.animationSpeed}
                  oninput={(e) => updateStrokeProp('animationSpeed', parseFloat((e.target as HTMLInputElement).value))} />
                <span class="control-value">{selectedEl.stroke.animationSpeed.toFixed(1)}</span>
              </div>
            {/if}

          {:else if selectedEl.stroke.type === 'glow'}
            <div class="sec-label">Glow Options</div>
            <div class="control-row">
              <span class="control-label">Glow size</span>
              <input type="range" min="1" max="100" step="1" value={selectedEl.stroke.glowSize}
                oninput={(e) => updateStrokeProp('glowSize', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.glowSize}</span>
            </div>
            <div class="control-row">
              <span class="control-label">Intensity</span>
              <input type="range" min="0" max="3" step="0.1" value={selectedEl.stroke.glowIntensity}
                oninput={(e) => updateStrokeProp('glowIntensity', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.glowIntensity.toFixed(1)}</span>
            </div>
            <div class="control-row">
              <span class="control-label">Pulse</span>
              <input type="range" min="0" max="10" step="0.1" value={selectedEl.stroke.pulseSpeed}
                oninput={(e) => updateStrokeProp('pulseSpeed', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.pulseSpeed.toFixed(1)}</span>
            </div>

          {:else if selectedEl.stroke.type === 'neon'}
            <div class="sec-label">Neon Options</div>
            <div class="control-row">
              <span class="control-label">Glow size</span>
              <input type="range" min="1" max="100" step="1" value={selectedEl.stroke.glowSize}
                oninput={(e) => updateStrokeProp('glowSize', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.glowSize}</span>
            </div>
            <div class="control-row">
              <span class="control-label">Flicker speed</span>
              <input type="range" min="0" max="5" step="0.1" value={selectedEl.stroke.flickerSpeed}
                oninput={(e) => updateStrokeProp('flickerSpeed', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.flickerSpeed.toFixed(1)}</span>
            </div>
            <div class="control-row">
              <span class="control-label">Flicker amount</span>
              <input type="range" min="0" max="1" step="0.05" value={selectedEl.stroke.flickerIntensity}
                oninput={(e) => updateStrokeProp('flickerIntensity', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.flickerIntensity.toFixed(2)}</span>
            </div>

          {:else if selectedEl.stroke.type === 'electric'}
            <div class="sec-label">Electric Options</div>
            <div class="control-row">
              <span class="control-label">Arc</span>
              <input type="range" min="0" max="3" step="0.1" value={selectedEl.stroke.arcIntensity}
                oninput={(e) => updateStrokeProp('arcIntensity', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.arcIntensity.toFixed(1)}</span>
            </div>
            <div class="control-row">
              <span class="control-label">Speed</span>
              <input type="range" min="0.1" max="5" step="0.1" value={selectedEl.stroke.speed}
                oninput={(e) => updateStrokeProp('speed', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.speed.toFixed(1)}</span>
            </div>
            <div class="control-row">
              <span class="control-label">Branches</span>
              <input type="range" min="1" max="10" step="1" value={selectedEl.stroke.branches}
                oninput={(e) => updateStrokeProp('branches', parseInt((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.branches}</span>
            </div>

          {:else if selectedEl.stroke.type === 'fire'}
            <div class="sec-label">Fire Options</div>
            <div class="control-row">
              <span class="control-label">Intensity</span>
              <input type="range" min="0" max="3" step="0.1" value={selectedEl.stroke.intensity}
                oninput={(e) => updateStrokeProp('intensity', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.intensity.toFixed(1)}</span>
            </div>
            <div class="control-row">
              <span class="control-label">Speed</span>
              <input type="range" min="0.1" max="5" step="0.1" value={selectedEl.stroke.speed}
                oninput={(e) => updateStrokeProp('speed', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.speed.toFixed(1)}</span>
            </div>

          {:else if selectedEl.stroke.type === 'snake'}
            <div class="sec-label">Snake Options</div>
            <div class="control-row">
              <span class="control-label">Length</span>
              <input type="range" min="0.01" max="2" step="0.01" value={selectedEl.stroke.length}
                oninput={(e) => updateStrokeProp('length', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.length.toFixed(2)}</span>
            </div>
            <div class="control-row">
              <span class="control-label">Speed</span>
              <input type="range" min="0.1" max="5" step="0.1" value={selectedEl.stroke.speed}
                oninput={(e) => updateStrokeProp('speed', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.speed.toFixed(1)}</span>
            </div>
            <div class="control-row">
              <span class="control-label">Count</span>
              <input type="range" min="1" max="8" step="1" value={selectedEl.stroke.snakeCount}
                oninput={(e) => updateStrokeProp('snakeCount', parseInt((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.snakeCount}</span>
            </div>
            <div class="check-row">
              <label><input type="checkbox" checked={selectedEl.stroke.tailFade}
                onchange={(e) => updateStrokeProp('tailFade', (e.target as HTMLInputElement).checked)} /> Tail fade</label>
              <label><input type="checkbox" checked={selectedEl.stroke.headGlow}
                onchange={(e) => updateStrokeProp('headGlow', (e.target as HTMLInputElement).checked)} /> Head glow</label>
              <label><input type="checkbox" checked={selectedEl.stroke.bidirectional}
                onchange={(e) => updateStrokeProp('bidirectional', (e.target as HTMLInputElement).checked)} /> Bidir</label>
            </div>

          {:else if selectedEl.stroke.type === 'multiTail'}
            <div class="sec-label">Multi-Tail Options</div>
            <div class="control-row">
              <span class="control-label">Tails</span>
              <input type="range" min="2" max="12" step="1" value={selectedEl.stroke.tailCount}
                oninput={(e) => updateStrokeProp('tailCount', parseInt((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.tailCount}</span>
            </div>
            <div class="control-row">
              <span class="control-label">Tail length</span>
              <input type="range" min="0" max="1" step="0.05" value={selectedEl.stroke.tailLength}
                oninput={(e) => updateStrokeProp('tailLength', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.tailLength.toFixed(2)}</span>
            </div>
            <div class="control-row">
              <span class="control-label">Spacing</span>
              <input type="range" min="0" max="1" step="0.05" value={selectedEl.stroke.spacing}
                oninput={(e) => updateStrokeProp('spacing', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.spacing.toFixed(2)}</span>
            </div>
            <div class="control-row">
              <span class="control-label">Speed</span>
              <input type="range" min="0.1" max="5" step="0.1" value={selectedEl.stroke.speed}
                oninput={(e) => updateStrokeProp('speed', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.speed.toFixed(1)}</span>
            </div>
            <div class="check-row">
              <label><input type="checkbox" checked={selectedEl.stroke.tailFade}
                onchange={(e) => updateStrokeProp('tailFade', (e.target as HTMLInputElement).checked)} /> Tail fade</label>
              <label><input type="checkbox" checked={selectedEl.stroke.headGlow}
                onchange={(e) => updateStrokeProp('headGlow', (e.target as HTMLInputElement).checked)} /> Head glow</label>
            </div>
            <div class="check-row">
              <label><input type="checkbox" checked={selectedEl.stroke.colorShift}
                onchange={(e) => updateStrokeProp('colorShift', (e.target as HTMLInputElement).checked)} /> Color shift</label>
            </div>
            {#if selectedEl.stroke.colorShift}
              <div class="control-row">
                <span class="control-label">Shift amount</span>
                <input type="range" min="0" max="1" step="0.05" value={selectedEl.stroke.colorShiftAmount}
                  oninput={(e) => updateStrokeProp('colorShiftAmount', parseFloat((e.target as HTMLInputElement).value))} />
                <span class="control-value">{selectedEl.stroke.colorShiftAmount.toFixed(2)}</span>
              </div>
            {/if}

          {:else if selectedEl.stroke.type === 'pulse'}
            <div class="sec-label">Pulse Options</div>
            <div class="control-row">
              <span class="control-label">Pulses</span>
              <input type="range" min="1" max="20" step="1" value={selectedEl.stroke.pulseCount}
                oninput={(e) => updateStrokeProp('pulseCount', parseInt((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.pulseCount}</span>
            </div>
            <div class="control-row">
              <span class="control-label">Speed</span>
              <input type="range" min="0.1" max="5" step="0.1" value={selectedEl.stroke.speed}
                oninput={(e) => updateStrokeProp('speed', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.speed.toFixed(1)}</span>
            </div>
            <div class="control-row">
              <span class="control-label">Fade length</span>
              <input type="range" min="0" max="1" step="0.05" value={selectedEl.stroke.fadeLength}
                oninput={(e) => updateStrokeProp('fadeLength', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.fadeLength.toFixed(2)}</span>
            </div>
            <div class="control-row">
              <span class="control-label">Direction</span>
              <select value={selectedEl.stroke.direction}
                onchange={(e) => updateStrokeProp('direction', (e.target as HTMLSelectElement).value)}>
                <option value="forward">Forward</option>
                <option value="backward">Backward</option>
                <option value="both">Both</option>
              </select>
            </div>

          {:else if selectedEl.stroke.type === 'scanner'}
            <div class="sec-label">Scanner Options</div>
            <div class="control-row">
              <span class="control-label">Beam width</span>
              <input type="range" min="0" max="1" step="0.05" value={selectedEl.stroke.beamWidth}
                oninput={(e) => updateStrokeProp('beamWidth', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.beamWidth.toFixed(2)}</span>
            </div>
            <div class="control-row">
              <span class="control-label">Speed</span>
              <input type="range" min="0.1" max="5" step="0.1" value={selectedEl.stroke.speed}
                oninput={(e) => updateStrokeProp('speed', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.speed.toFixed(1)}</span>
            </div>
            <div class="control-row">
              <span class="control-label">Trail</span>
              <input type="range" min="0" max="1" step="0.05" value={selectedEl.stroke.trail}
                oninput={(e) => updateStrokeProp('trail', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.trail.toFixed(2)}</span>
            </div>

          {:else if selectedEl.stroke.type === 'rainbow'}
            <div class="sec-label">Rainbow Options</div>
            <div class="control-row">
              <span class="control-label">Saturation</span>
              <input type="range" min="0" max="1" step="0.05" value={selectedEl.stroke.saturation}
                oninput={(e) => updateStrokeProp('saturation', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.saturation.toFixed(2)}</span>
            </div>
            <div class="control-row">
              <span class="control-label">Brightness</span>
              <input type="range" min="0" max="1" step="0.05" value={selectedEl.stroke.brightness}
                oninput={(e) => updateStrokeProp('brightness', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.brightness.toFixed(2)}</span>
            </div>
            <div class="control-row">
              <span class="control-label">Speed</span>
              <input type="range" min="0.1" max="5" step="0.1" value={selectedEl.stroke.speed}
                oninput={(e) => updateStrokeProp('speed', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.speed.toFixed(1)}</span>
            </div>
            <div class="control-row">
              <span class="control-label">Segments</span>
              <input type="range" min="1" max="20" step="1" value={selectedEl.stroke.segments}
                oninput={(e) => updateStrokeProp('segments', parseInt((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.segments}</span>
            </div>

          {:else if selectedEl.stroke.type === 'laser'}
            <div class="sec-label">Laser Options</div>
            <div class="control-row">
              <span class="control-label">Intensity</span>
              <input type="range" min="0" max="3" step="0.1" value={selectedEl.stroke.intensity}
                oninput={(e) => updateStrokeProp('intensity', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.intensity.toFixed(1)}</span>
            </div>
            <div class="control-row">
              <span class="control-label">Scatter</span>
              <input type="range" min="0" max="1" step="0.05" value={selectedEl.stroke.scatter}
                oninput={(e) => updateStrokeProp('scatter', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.scatter.toFixed(2)}</span>
            </div>
            <div class="control-row">
              <span class="control-label">Flicker</span>
              <input type="range" min="0" max="1" step="0.05" value={selectedEl.stroke.flicker}
                oninput={(e) => updateStrokeProp('flicker', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.flicker.toFixed(2)}</span>
            </div>

          {:else if LINE_STYLE2[selectedEl.stroke.type]}
            {@const style2 = LINE_STYLE2[selectedEl.stroke.type]}
            <div class="sec-label">{style2.label} Options</div>
            {#each style2.params as prm}
              {@const val = Number((selectedEl.stroke as unknown as Record<string, number>)[prm.key] ?? style2.defaults[prm.key])}
              <div class="control-row">
                <span class="control-label">{prm.label}</span>
                <input type="range" min={prm.min} max={prm.max} step={prm.step} value={val}
                  oninput={(e) => updateStrokeProp(prm.key, parseFloat((e.target as HTMLInputElement).value))} />
                <span class="control-value">{prm.step >= 1 ? Math.round(val) : val.toFixed(2)}</span>
              </div>
            {/each}

          {:else if selectedEl.stroke.type === 'pipe'}
            <div class="sec-label">Pipe Options</div>
            <div class="control-row">
              <span class="control-label">Depth</span>
              <input type="range" min="0" max="1" step="0.05" value={selectedEl.stroke.depth}
                oninput={(e) => updateStrokeProp('depth', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.depth.toFixed(2)}</span>
            </div>
            <div class="control-row">
              <span class="control-label">Edge light</span>
              <input type="range" min="0" max="2" step="0.1" value={selectedEl.stroke.edgeLight}
                oninput={(e) => updateStrokeProp('edgeLight', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.edgeLight.toFixed(1)}</span>
            </div>
            <div class="control-row">
              <span class="control-label">Edge color</span>
              <input
                type="color"
                value={rgbaToHex(selectedEl.stroke.edgeLightColor)}
                oninput={(e) => {
                  if (!selectedEl || selectedEl.stroke.type !== 'pipe') return;
                  const c = hexToRgba((e.target as HTMLInputElement).value, selectedEl.stroke.edgeLightColor[3]);
                  updateStrokeProp('edgeLightColor', c);
                }}
              />
            </div>
            <div class="control-row">
              <span class="control-label">Specular</span>
              <input type="range" min="0" max="1" step="0.05" value={selectedEl.stroke.specular}
                oninput={(e) => updateStrokeProp('specular', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.specular.toFixed(2)}</span>
            </div>
            <div class="control-row">
              <span class="control-label">Roughness</span>
              <input type="range" min="0" max="1" step="0.05" value={selectedEl.stroke.roughness}
                oninput={(e) => updateStrokeProp('roughness', parseFloat((e.target as HTMLInputElement).value))} />
              <span class="control-value">{selectedEl.stroke.roughness.toFixed(2)}</span>
            </div>

          {/if}

          <!-- Apply stroke to all lines -->
          <!-- This style's own controls, beyond thickness and colour -->
          {#if LINE_STYLE_CONTROLS[selectedEl.stroke.type]?.length}
            <div class="sec-label">Style</div>
            {#each LINE_STYLE_CONTROLS[selectedEl.stroke.type] ?? [] as ctl (ctl.key)}
              {@const val = Number((selectedEl.stroke as unknown as Record<string, number>)[ctl.key] ?? ctl.default)}
              <div class="control-row">
                <span class="control-label">{ctl.label}</span>
                {#if ctl.options}
                  <select class="param-select" value={String(Math.round(val))}
                    onchange={(e) => updateStrokeProp(ctl.key, Number((e.target as HTMLSelectElement).value))}>
                    {#each ctl.options as opt, i}<option value={String(i)}>{opt}</option>{/each}
                  </select>
                {:else}
                  <input type="range" min={ctl.min} max={ctl.max} step={ctl.step} value={val}
                    oninput={(e) => updateStrokeProp(ctl.key, parseFloat((e.target as HTMLInputElement).value))} />
                  <span class="control-value">{ctl.step >= 1 ? Math.round(val) : val.toFixed(2)}</span>
                {/if}
              </div>
            {/each}
          {/if}

          <!-- Look: on every style -->
          {@const look = { ...LINE_LOOK_DEFAULTS, ...(selectedEl.look ?? {}) }}
          <div class="sec-label">Look</div>
          <div class="control-row">
            <span class="control-label">Edge feather</span>
            <input type="range" min="0" max="1" step="0.01" value={look.feather}
              oninput={(e) => updateLook({ feather: parseFloat((e.target as HTMLInputElement).value) })} />
            <span class="control-value">{look.feather.toFixed(2)}</span>
          </div>
          <div class="control-row">
            <span class="control-label">Glow</span>
            <input type="range" min="0" max="3" step="0.05" value={look.glow}
              oninput={(e) => updateLook({ glow: parseFloat((e.target as HTMLInputElement).value) })} />
            <span class="control-value">{look.glow.toFixed(2)}</span>
          </div>
          <div class="control-row">
            <span class="control-label">Taper start</span>
            <input type="range" min="0" max="1" step="0.01" value={look.taperStart}
              oninput={(e) => updateLook({ taperStart: parseFloat((e.target as HTMLInputElement).value) })} />
            <span class="control-value">{look.taperStart.toFixed(2)}</span>
          </div>
          <div class="control-row">
            <span class="control-label">Taper end</span>
            <input type="range" min="0" max="1" step="0.01" value={look.taperEnd}
              oninput={(e) => updateLook({ taperEnd: parseFloat((e.target as HTMLInputElement).value) })} />
            <span class="control-value">{look.taperEnd.toFixed(2)}</span>
          </div>
          <div class="control-row">
            <span class="control-label">Colour to</span>
            <input type="color" value={rgbaToHex(look.endColor)}
              oninput={(e) => updateLook({ endColor: hexToRgba((e.target as HTMLInputElement).value, 1) })} />
            <input type="range" min="0" max="1" step="0.01" value={look.gradient}
              oninput={(e) => updateLook({ gradient: parseFloat((e.target as HTMLInputElement).value) })} />
            <span class="control-value">{look.gradient.toFixed(2)}</span>
          </div>

          {#if elements.length > 1}
            <button class="apply-all-btn" onclick={applyStrokeToAll}>
              Apply Stroke to All Lines
            </button>
          {/if}

          <!-- Effects on this line -->
          <div class="sec-label">Effects</div>
          {#each selectedEl.effects ?? [] as fx (fx.type)}
            {@const def = LINE_EFFECTS.find((d) => d.type === fx.type)}
            <div class="fx-chip">
              <div class="fx-head">
                <span title={def?.title}>{def?.label ?? fx.type}</span>
                <button class="icon-btn del" title="Remove effect" onclick={() => removeLineEffect(fx.type)}>&#10005;</button>
              </div>
              <div class="control-row">
                <span class="control-label">Amount</span>
                <input type="range" min="0" max="1" step="0.01" value={fx.amount}
                  oninput={(e) => setLineEffect(fx.type, { amount: parseFloat((e.target as HTMLInputElement).value) })} />
                <span class="control-value">{fx.amount.toFixed(2)}</span>
              </div>
              <div class="control-row">
                <span class="control-label">{def?.speedLabel ?? 'Speed'}</span>
                <input type="range" min="0.1" max="8" step="0.05" value={fx.speed}
                  oninput={(e) => setLineEffect(fx.type, { speed: parseFloat((e.target as HTMLInputElement).value) })} />
                <span class="control-value">{fx.speed.toFixed(2)}</span>
              </div>
            </div>
          {/each}
          {#if (selectedEl.effects?.length ?? 0) < LINE_EFFECTS.length}
            <div class="control-row">
              <select class="param-select" value="" onchange={(e) => { const v = (e.target as HTMLSelectElement).value as LineEffectType; (e.target as HTMLSelectElement).value = ''; if (v) addLineEffect(v); }}>
                <option value="">+ Add effect…</option>
                {#each LINE_EFFECTS.filter((d) => !(selectedEl.effects ?? []).some((f) => f.type === d.type)) as d}
                  <option value={d.type} title={d.title}>{d.label}</option>
                {/each}
              </select>
            </div>
          {/if}

          <!-- Compositing -->
          <div class="sec-label">Compositing</div>
          <div class="control-row">
            <span class="control-label">Blend</span>
            <select value={selectedEl.blendMode}
              onchange={(e) => updateSelectedElement({ blendMode: (e.target as HTMLSelectElement).value as LineElement['blendMode'] })}>
              <option value="normal">Normal</option>
              <option value="add">Add</option>
              <option value="multiply">Multiply</option>
              <option value="screen">Screen</option>
            </select>
          </div>
          <div class="control-row">
            <span class="control-label">Opacity</span>
            <input type="range" min="0" max="1" step="0.05" value={selectedEl.opacity}
              oninput={(e) => updateSelectedElement({ opacity: parseFloat((e.target as HTMLInputElement).value) })} />
            <span class="control-value">{(selectedEl.opacity * 100).toFixed(0)}%</span>
          </div>
        {:else}
          <div class="empty-msg">Select an element to edit its stroke effects</div>
        {/if}

      <!-- ============ TAB 3: ANIMATION ============ -->
      {:else if activeTab === 'animation'}
        <!-- Animation status -->
        {@const animatedCount = elements.filter(e => e.drawAnimation.enabled).length}
        <div class="anim-status">{animatedCount} / {elements.length} lines animated</div>

        {#if animEl}
          <div class="sec-label">Draw Animation</div>
          {#if elements.length > 1}
            <div class="scope-toggle" role="group" aria-label="Which lines the draw animation changes">
              <button class:active={drawScope === 'all'} onclick={() => (drawScope = 'all')}>All lines</button>
              <button class:active={drawScope === 'one'} onclick={() => (drawScope = 'one')} disabled={!selectedEl}
                title={selectedEl ? 'Change only the selected line' : 'Select a line first'}>This line</button>
            </div>
          {/if}
          <div class="check-row">
            <label><input type="checkbox" checked={animEl.drawAnimation.enabled}
              onchange={(e) => updateSelectedDrawAnimation({ enabled: (e.target as HTMLInputElement).checked })} /> Enabled</label>
          </div>

          {#if animEl.drawAnimation.enabled}
            <div class="control-row">
              <span class="control-label">Motion</span>
              <div class="seg">
                {#each DRAW_MOTIONS as m}
                  <button class:on={(animEl.drawAnimation.motion ?? 'draw') === m.id} title={m.title}
                    onclick={() => updateSelectedDrawAnimation({ motion: m.id })}>{m.label}</button>
                {/each}
              </div>
            </div>
            {#if animEl.drawAnimation.motion === 'boomerang' || animEl.drawAnimation.motion === 'chase'}
              <div class="slider-col">
                <div class="sc">
                  <label>Piece length <b>{Math.round((animEl.drawAnimation.segment ?? 0.25) * 100)}%</b></label>
                  <input type="range" min="0.02" max="0.98" step="0.01" value={animEl.drawAnimation.segment ?? 0.25}
                    oninput={(e) => updateSelectedDrawAnimation({ segment: parseFloat((e.target as HTMLInputElement).value) })} />
                </div>
                {#if animEl.drawAnimation.motion === 'chase'}
                  <div class="sc">
                    <label>Pieces <b>{animEl.drawAnimation.chaseCount ?? 4}</b></label>
                    <input type="range" min="1" max="32" step="1" value={animEl.drawAnimation.chaseCount ?? 4}
                      oninput={(e) => updateSelectedDrawAnimation({ chaseCount: parseInt((e.target as HTMLInputElement).value) })} />
                  </div>
                {/if}
              </div>
            {/if}
            <div class="slider-col">
              <div class="sc">
                <label>Draw speed <b>{animEl.drawAnimation.drawSpeed.toFixed(1)}</b></label>
                <input type="range" min="0.1" max="10" step="0.1" value={animEl.drawAnimation.drawSpeed}
                  oninput={(e) => updateSelectedDrawAnimation({ drawSpeed: parseFloat((e.target as HTMLInputElement).value) })} />
              </div>
              <div class="sc">
                <label>Trail length <b>{animEl.drawAnimation.trailLength.toFixed(2)}</b></label>
                <input type="range" min="0" max="1" step="0.01" value={animEl.drawAnimation.trailLength}
                  oninput={(e) => updateSelectedDrawAnimation({ trailLength: parseFloat((e.target as HTMLInputElement).value) })} />
              </div>
            </div>

            <div class="control-row">
              <span class="control-label">Loop</span>
              <select value={animEl.drawAnimation.loopMode}
                onchange={(e) => updateSelectedDrawAnimation({ loopMode: (e.target as HTMLSelectElement).value as LineLoopMode })}>
                <option value="once">Once</option>
                <option value="loop">Loop</option>
                <option value="pingpong">Ping-pong</option>
                <option value="continuous">Continuous</option>
              </select>
            </div>

            <div class="check-row">
              <label><input type="checkbox" checked={animEl.drawAnimation.reverse}
                onchange={(e) => updateSelectedDrawAnimation({ reverse: (e.target as HTMLInputElement).checked })} /> Reverse</label>
            </div>

            <div class="control-row">
              <span class="control-label">Easing</span>
              <select value={animEl.drawAnimation.easing}
                onchange={(e) => updateSelectedDrawAnimation({ easing: (e.target as HTMLSelectElement).value as LineDrawAnimation['easing'] })}>
                <option value="linear">Linear</option>
                <option value="easeIn">Ease in</option>
                <option value="easeOut">Ease out</option>
                <option value="easeInOut">Ease in/out</option>
              </select>
            </div>

            <div class="slider-col">
              <div class="sc">
                <label title="Softens the leading edge of the draw into a fade">Head feather <b>{(animEl.drawAnimation.headFeather ?? 0).toFixed(2)}</b></label>
                <input type="range" min="0" max="1" step="0.01" value={animEl.drawAnimation.headFeather ?? 0}
                  oninput={(e) => updateSelectedDrawAnimation({ headFeather: parseFloat((e.target as HTMLInputElement).value) })} />
              </div>
              <div class="sc">
                <label title="Thins the line toward the leading edge">Head taper <b>{(animEl.drawAnimation.headTaper ?? 0).toFixed(2)}</b></label>
                <input type="range" min="0" max="1" step="0.01" value={animEl.drawAnimation.headTaper ?? 0}
                  oninput={(e) => updateSelectedDrawAnimation({ headTaper: parseFloat((e.target as HTMLInputElement).value) })} />
              </div>
            </div>

            <!-- Copy this line's animation to the others -->
            {#if elements.length > 1 && drawScope === 'one' && selectedEl}
              <button class="apply-all-btn" onclick={applyAnimationToAll}>
                Apply Animation to All Lines
              </button>
            {/if}
          {/if}

        {:else}
          <div class="empty-msg">Draw a line to animate it</div>
        {/if}

        {#if elements.length > 0}
          {@const motionFx = elements[0].motionFx ?? { mode: 'none', amount: 0.5, speed: 1 }}
          <div class="sec-label">Motion FX (all lines)</div>
          <div class="control-row">
            <span class="control-label">Motion</span>
            <select value={motionFx.mode}
              onchange={(e) => updateSelectedMotionFx({ mode: (e.target as HTMLSelectElement).value as import('../lines/types').LineMotionFxMode })}>
              <option value="none">None</option>
              <option value="breathe">Breathe</option>
              <option value="shimmer">Shimmer</option>
              <option value="audioPulse">Audio pulse</option>
              <!-- These move lines off the surface they are mapped to: only listed so an old project can switch them off. -->
              {#if motionFx.mode === 'wave' || motionFx.mode === 'spin' || motionFx.mode === 'orbit'}
                <option value={motionFx.mode}>{motionFx.mode === 'wave' ? 'Wave' : motionFx.mode === 'spin' ? 'Spin' : 'Orbit'} (moves off the surface)</option>
              {/if}
            </select>
          </div>
          {#if motionFx.mode !== 'none'}
            <div class="slider-col">
              <div class="sc">
                <label>Amount <b>{motionFx.amount.toFixed(2)}</b></label>
                <input type="range" min="0" max="1" step="0.01" value={motionFx.amount}
                  oninput={(e) => updateSelectedMotionFx({ amount: parseFloat((e.target as HTMLInputElement).value) })} />
              </div>
              <div class="sc">
                <label>Speed <b>{motionFx.speed.toFixed(1)}</b></label>
                <input type="range" min="0.1" max="4" step="0.1" value={motionFx.speed}
                  oninput={(e) => updateSelectedMotionFx({ speed: parseFloat((e.target as HTMLInputElement).value) })} />
              </div>
            </div>
          {/if}
        {/if}

        {#if elements.length > 0}
          <div class="sec-label">Border (all lines)</div>
          <div class="control-row">
            <span class="control-label">Mode</span>
            <div class="seg">
              {#each LINES_BORDER_MODE_LIST as m}
                <button class:on={borderMode === m} title={BORDER_LABELS[m].title} onclick={() => updateContent({ borderMode: m })}>{BORDER_LABELS[m].label}</button>
              {/each}
            </div>
          </div>
          {#if borderMode !== 'off'}
            <div class="control-row">
              <span class="control-label">Every</span>
              <select value={lc?.borderRate ?? '1/4'}
                onchange={(e) => updateContent({ borderRate: (e.target as HTMLSelectElement).value as LinesStepDivision })}>
                {#each LINES_STEP_DIVISIONS as d}<option value={d}>{d}</option>{/each}
              </select>
            </div>
            <div class="slider-col">
              <div class="sc">
                <label>Unlit brightness <b>{Math.round((lc?.borderDim ?? 0) * 100)}%</b></label>
                <input type="range" min="0" max="1" step="0.05" value={lc?.borderDim ?? 0}
                  oninput={(e) => updateContent({ borderDim: parseFloat((e.target as HTMLInputElement).value) })} />
              </div>
            </div>
            <div class="drawing-hint">Edges are the stretches between the points you placed; Half and Quarter count them through every line, in drawn order.</div>
          {/if}

          <div class="sec-label">Light Up (all lines)</div>
          <div class="control-row">
            <span class="control-label">Mode</span>
            <select value={revealMode}
              onchange={(e) => updateContent({ revealMode: (e.target as HTMLSelectElement).value as LinesRevealMode })}>
              <option value="off">Off</option>
              <option value="waveRight">Wave, left to right</option>
              <option value="waveLeft">Wave, right to left</option>
              <option value="wavePingPong">Wave, back and forth</option>
              <option value="random">Random</option>
            </select>
          </div>
          {#if revealMode !== 'off'}
            <div class="slider-col">
              <div class="sc">
                <label>Speed <b>{(lc.revealSpeed ?? LINES_REVEAL_DEFAULTS.revealSpeed).toFixed(2)}</b></label>
                <input type="range" min="0.02" max="2" step="0.01" value={lc.revealSpeed ?? LINES_REVEAL_DEFAULTS.revealSpeed}
                  oninput={(e) => updateContent({ revealSpeed: parseFloat((e.target as HTMLInputElement).value) })} />
              </div>
              <div class="sc">
                <label title="How many of the lines are lit at once">Lit at once <b>{Math.round((lc.revealWidth ?? LINES_REVEAL_DEFAULTS.revealWidth) * 100)}%</b></label>
                <input type="range" min="0.05" max="1" step="0.01" value={lc.revealWidth ?? LINES_REVEAL_DEFAULTS.revealWidth}
                  oninput={(e) => updateContent({ revealWidth: parseFloat((e.target as HTMLInputElement).value) })} />
              </div>
              <div class="sc">
                <label title="How gently lines fade in and out">Fade <b>{(lc.revealFade ?? LINES_REVEAL_DEFAULTS.revealFade).toFixed(2)}</b></label>
                <input type="range" min="0" max="1" step="0.01" value={lc.revealFade ?? LINES_REVEAL_DEFAULTS.revealFade}
                  oninput={(e) => updateContent({ revealFade: parseFloat((e.target as HTMLInputElement).value) })} />
              </div>
              <div class="sc">
                <label title="How bright a line stays while it is not lit">Dim to <b>{Math.round((lc.revealFloor ?? 0) * 100)}%</b></label>
                <input type="range" min="0" max="1" step="0.01" value={lc.revealFloor ?? 0}
                  oninput={(e) => updateContent({ revealFloor: parseFloat((e.target as HTMLInputElement).value) })} />
              </div>
            </div>
          {/if}
        {/if}

        <!-- Layer-level animation -->
        <div class="sec-label">Layer Animation</div>
        <div class="slider-col">
          <div class="sc">
            <label>Global speed <b>{(lc.globalDrawSpeed).toFixed(1)}x</b></label>
            <input type="range" min="0.1" max="5" step="0.1" value={lc.globalDrawSpeed}
              oninput={(e) => updateContent({ globalDrawSpeed: parseFloat((e.target as HTMLInputElement).value) })} />
          </div>
        </div>

        <div class="control-row">
          <span class="control-label">Stagger</span>
          <select value={lc.staggerMode}
            onchange={(e) => updateContent({ staggerMode: (e.target as HTMLSelectElement).value as LinesContent['staggerMode'] })}>
            <option value="simultaneous">Simultaneous</option>
            <option value="sequential">Sequential (one at a time)</option>
            <option value="cascade">Cascade (staggered start)</option>
            <option value="solo">Solo (draw on/off)</option>
            <option value="random">Random</option>
            <option value="wave">Wave (sliding window)</option>
          </select>
        </div>

        {#if lc.staggerMode === 'cascade' || lc.staggerMode === 'sequential' || lc.staggerMode === 'solo' || lc.staggerMode === 'random' || lc.staggerMode === 'wave'}
          <div class="slider-col">
            <div class="sc">
              <label>Stagger delay <b>{lc.staggerDelay}ms</b></label>
              <input type="range" min="0" max="2000" step="50" value={lc.staggerDelay}
                oninput={(e) => updateContent({ staggerDelay: parseInt((e.target as HTMLInputElement).value) })} />
            </div>
          </div>
        {/if}

        {#if lc.staggerMode === 'wave'}
          <div class="slider-col">
            <div class="sc">
              <label>Wave window size <b>{lc.waveWindowSize ?? 3}</b></label>
              <input type="range" min="1" max="12" step="1" value={lc.waveWindowSize ?? 3}
                oninput={(e) => updateContent({ waveWindowSize: parseInt((e.target as HTMLInputElement).value) })} />
            </div>
          </div>
        {/if}

        <!-- Order: which line goes first, or the step sequencer. -->
        <div class="control-row">
          <span class="control-label">Order</span>
          <div class="seg">
            {#each ORDERS as o}
              <button class:on={lineOrder === o.id} title={o.title} onclick={() => updateContent({ sequenceOrder: o.id, ...(o.id === 'steps' && !lc.sequence ? { sequence: createDefaultLinesSequence() } : {}) })}>{o.label}</button>
            {/each}
          </div>
        </div>
        {#if lineOrder === 'fromPoint'}
          <div class="slider-col">
            <div class="sc">
              <label>Point across <b>{Math.round((lc.sequenceOrigin?.x ?? 0.5) * 100)}%</b></label>
              <input type="range" min="0" max="1" step="0.01" value={lc.sequenceOrigin?.x ?? 0.5}
                oninput={(e) => updateContent({ sequenceOrigin: { x: parseFloat((e.target as HTMLInputElement).value), y: lc.sequenceOrigin?.y ?? 0.5 } })} />
            </div>
            <div class="sc">
              <label>Point down <b>{Math.round((1 - (lc.sequenceOrigin?.y ?? 0.5)) * 100)}%</b></label>
              <input type="range" min="0" max="1" step="0.01" value={1 - (lc.sequenceOrigin?.y ?? 0.5)}
                oninput={(e) => updateContent({ sequenceOrigin: { x: lc.sequenceOrigin?.x ?? 0.5, y: 1 - parseFloat((e.target as HTMLInputElement).value) } })} />
            </div>
          </div>
        {/if}

        {#if lineOrder === 'steps'}
          <div class="seq-bar">
            <select value={String(seq.steps)} title="Steps in the loop"
              onchange={(e) => setSeq({ steps: parseInt((e.target as HTMLSelectElement).value) })}>
              {#each [4, 8, 12, 16, 24, 32, 48, 64] as n}<option value={String(n)}>{n} steps</option>{/each}
            </select>
            <select value={seq.division} title="Length of a step"
              onchange={(e) => setSeq({ division: (e.target as HTMLSelectElement).value as LinesStepDivision })}>
              {#each LINES_STEP_DIVISIONS as d}<option value={d}>{d}</option>{/each}
            </select>
            <label class="toggle-row" title="Follow the app's tempo (and Link); off runs at its own BPM">
              <input type="checkbox" checked={seq.followTempo} onchange={(e) => setSeq({ followTempo: (e.target as HTMLInputElement).checked })} />
              <span>Follow BPM</span>
            </label>
            {#if !seq.followTempo}
              <input class="bpm-input" type="number" min="20" max="300" step="0.1" value={seq.bpm}
                onchange={(e) => setSeq({ bpm: parseFloat((e.target as HTMLInputElement).value) })} aria-label="BPM" />
            {/if}
          </div>
          <div class="slider-col">
            <div class="sc">
              <label>Swing <b>{Math.round(seq.swing * 200)}%</b></label>
              <input type="range" min="0" max="0.5" step="0.01" value={seq.swing} oninput={(e) => setSeq({ swing: parseFloat((e.target as HTMLInputElement).value) })} />
            </div>
            <div class="sc">
              <label>Draw length <b>{seq.drawSteps} step{seq.drawSteps === 1 ? '' : 's'}</b></label>
              <input type="range" min="0.25" max="8" step="0.25" value={seq.drawSteps} oninput={(e) => setSeq({ drawSteps: parseFloat((e.target as HTMLInputElement).value) })} />
            </div>
            <div class="sc">
              <label>Flash fade <b>{seq.flashSteps} step{seq.flashSteps === 1 ? '' : 's'}</b></label>
              <input type="range" min="0.25" max="8" step="0.25" value={seq.flashSteps} oninput={(e) => setSeq({ flashSteps: parseFloat((e.target as HTMLInputElement).value) })} />
            </div>
          </div>

          <div class="seq-grid" style="--steps: {seq.steps}">
            {#each seq.rows as row, r (row.id)}
              <div class="seq-row">
                <span class="seq-name" title={rowLabel(row)}>{rowLabel(row)}</span>
                <div class="seq-cells">
                  {#each row.cells as cell, k}
                    <button class="seq-cell a{cell}" class:beat={k % 4 === 0} class:now={k === playStep}
                      title={STEP_ACTION_LABELS[cell] + ' (click to change, right-click to clear)'}
                      onclick={() => cycleCell(r, k)}
                      oncontextmenu={(e) => { e.preventDefault(); setCell(r, k, 0); }}
                      aria-label={`${rowLabel(row)} step ${k + 1}: ${STEP_ACTION_LABELS[cell]}`}></button>
                  {/each}
                </div>
                <button class="icon-btn del" title="Remove row" onclick={() => removeRow(r)}>&#10005;</button>
              </div>
            {/each}
          </div>
          <div class="control-row">
            <select class="param-select" value="" onchange={(e) => { const v = (e.target as HTMLSelectElement).value; (e.target as HTMLSelectElement).value = ''; if (v) addRow(v); }}>
              <option value="">+ Add row…</option>
              {#if groups.length}
                <optgroup label="Groups">
                  {#each groups as g}<option value={'group:' + g}>{g}</option>{/each}
                </optgroup>
              {/if}
              <optgroup label="Lines">
                {#each elements as el}<option value={'line:' + el.id}>{el.name}</option>{/each}
              </optgroup>
            </select>
          </div>
          <div class="seq-legend">
            <span><i class="seq-cell a1"></i> Draw on</span>
            <span><i class="seq-cell a2"></i> Flash</span>
            <span><i class="seq-cell a3"></i> Draw off</span>
            <span class="hint-text">Lines in no row play as usual. Name groups in Settings → Elements.</span>
          </div>
        {/if}

        <button class="reset-btn" onclick={resetAllAnimations}
          title="Every line's draw animation, motion, stagger and Light Up back to the defaults, restarted">
          Reset All Animations
        </button>

      <!-- ============ TAB 4: SETTINGS ============ -->
      {:else if activeTab === 'settings'}
        <div class="sec-label">Elements</div>
        {#if elements.length === 0}
          <div class="empty-msg">No elements yet. Use the Draw tab to add lines.</div>
        {:else}
          <datalist id="lines-groups">{#each groups as g}<option value={g}></option>{/each}</datalist>
          <div class="elements-list">
            {#each elements as el}
              <div class="element-row" class:selected={selectedElementId === el.id} onclick={() => selectElement(el.id)}>
                <div class="el-info">
                  <span class="el-name">{el.name}</span>
                  <span class="el-meta">{el.shape.type} / {el.stroke.type}</span>
                </div>
                <input class="group-input" list="lines-groups" placeholder="Group" value={el.group ?? ''}
                  title="Group: lines with the same group name can be sequenced together"
                  onclick={(e) => e.stopPropagation()}
                  onchange={(e) => setElementGroup(el.id, (e.target as HTMLInputElement).value)} />
                <button class="icon-btn" class:off={!el.visible} title="Visibility"
                  onclick={(e) => { e.stopPropagation(); toggleElementVisibility(el.id); }}>
                  {#if el.visible}&#128065;{:else}&#128064;{/if}
                </button>
                <button class="icon-btn" class:on={el.locked} title="Lock"
                  onclick={(e) => { e.stopPropagation(); toggleElementLock(el.id); }}>
                  {#if el.locked}&#128274;{:else}&#128275;{/if}
                </button>
                <button class="icon-btn" title="Duplicate"
                  onclick={(e) => { e.stopPropagation(); duplicateElement(el.id); }}>&#10697;</button>
                <button class="icon-btn del" title="Delete"
                  onclick={(e) => { e.stopPropagation(); removeElement(el.id); }}>&#10005;</button>
              </div>
            {/each}
          </div>
        {/if}

        <div class="sec-label">Layer Settings</div>
        <div class="control-row">
          <span class="control-label">Background</span>
          <input type="color"
            value={rgbaToHex(lc.backgroundColor)}
            oninput={(e) => {
              const c = hexToRgba((e.target as HTMLInputElement).value, lc!.backgroundColor[3]);
              updateContent({ backgroundColor: c });
            }} />
          <span class="control-label" style="width:auto">Alpha</span>
          <input type="range" min="0" max="1" step="0.05"
            value={lc.backgroundColor[3]}
            oninput={(e) => {
              const c = lc!.backgroundColor;
              updateContent({ backgroundColor: [c[0], c[1], c[2], parseFloat((e.target as HTMLInputElement).value)] });
            }} />
        </div>

        <div class="slider-col">
          <div class="sc">
            <label>Bloom <b>{lc.bloom.toFixed(1)}</b></label>
            <input type="range" min="0" max="3" step="0.1" value={lc.bloom}
              oninput={(e) => updateContent({ bloom: parseFloat((e.target as HTMLInputElement).value) })} />
          </div>
          <div class="sc">
            <label>Afterglow <b>{lc.afterglow.toFixed(2)}</b></label>
            <input type="range" min="0" max="1" step="0.01" value={lc.afterglow}
              oninput={(e) => updateContent({ afterglow: parseFloat((e.target as HTMLInputElement).value) })} />
          </div>
        </div>

        <!-- Shader on line: a shader or video layer laid on the lines. -->
        <div class="sec-label">Shader on line</div>
        <div class="control-row">
          <label class="toggle-row">
            <input type="checkbox"
              checked={lc.sharedShaderMode ?? false}
              onchange={(e) => updateContent({ sharedShaderMode: (e.target as HTMLInputElement).checked })} />
            <span>Draw a shader or video on the lines</span>
          </label>
        </div>
        {#if lc.sharedShaderMode}
          <div class="control-row">
            <span class="control-label">Source layer</span>
            <select class="param-select"
              value={lc.sharedShaderSourceId ?? ''}
              onchange={(e) => updateContent({ sharedShaderSourceId: (e.target as HTMLSelectElement).value })}>
              <option value="">— Select a layer —</option>
              {#each sharedShaderSources as src}
                <option value={src.id}>{src.layerName} ({src.type})</option>
              {/each}
            </select>
          </div>
          {#if sharedShaderSources.length === 0}
            <div class="hint-text" style="color: #f59e0b;">Add a shader or video layer to the project to use as the source.</div>
          {/if}
          <div class="control-row">
            <span class="control-label">Mapping</span>
            <div class="seg">
              {#each SHADER_MAPPINGS as m}
                <button class:on={shaderMapping === m.id} title={m.title} onclick={() => updateContent({ shaderMapping: m.id })}>{m.label}</button>
              {/each}
            </div>
          </div>
          {#if shaderMapping !== 'window'}
            <div class="slider-col">
              {#if shaderMapping === 'repeat'}
                <div class="sc">
                  <label>Tile <b>{Math.round(lc.shaderTile ?? LINES_SHADER_DEFAULTS.shaderTile)} px</b></label>
                  <input type="range" min="20" max="2000" step="1" value={lc.shaderTile ?? LINES_SHADER_DEFAULTS.shaderTile}
                    oninput={(e) => updateContent({ shaderTile: parseFloat((e.target as HTMLInputElement).value) })} />
                </div>
              {/if}
              <div class="sc">
                <label>Scroll <b>{(lc.shaderScroll ?? 0).toFixed(2)}</b></label>
                <input type="range" min="-2" max="2" step="0.01" value={lc.shaderScroll ?? 0}
                  title="Moves the picture along the line (lengths per second; minus runs backwards)"
                  oninput={(e) => updateContent({ shaderScroll: parseFloat((e.target as HTMLInputElement).value) })} />
              </div>
            </div>
            <div class="control-row">
              <span class="control-label">Across width</span>
              <div class="seg">
                {#each SHADER_ACROSS as m}
                  <button class:on={(lc.shaderAcross ?? 'fit') === m.id} title={m.title} onclick={() => updateContent({ shaderAcross: m.id })}>{m.label}</button>
                {/each}
              </div>
            </div>
            <div class="control-row">
              <span class="control-label">Path</span>
              <div class="seg">
                <button class:on={(lc.shaderPath ?? 'each') === 'each'} title="Each line gets the whole picture" onclick={() => updateContent({ shaderPath: 'each' })}>Each line</button>
                <button class:on={lc.shaderPath === 'joined'} title="One path runs through every line in order, so the picture continues from line to line" onclick={() => updateContent({ shaderPath: 'joined' })}>One path through all</button>
              </div>
            </div>
          {/if}
          <div class="control-row">
            <span class="control-label">With style</span>
            <div class="seg">
              {#each SHADER_COMBINES as m}
                <button class:on={(lc.shaderCombine ?? 'replace') === m.id} title={m.title} onclick={() => updateContent({ shaderCombine: m.id })}>{m.label}</button>
              {/each}
            </div>
          </div>
        {/if}
      {/if}
    </div>
  </div>
{:else}
  <div data-help-page="layers" class="lines-panel">
    <div class="empty-msg">No Lines layer selected</div>
  </div>
{/if}

<style>
  .lines-panel {
    width: 100%;
    background: var(--ga-panel);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    flex: 1;
    color: var(--ga-ink-0);
    font-size: var(--ga-text-body);
  }

  .lines-panel.compact {
    font-size: var(--ga-text-control);
  }

  /* Header */
  .lp-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 12px 8px;
  }
  .lp-title { font-size: var(--ga-text-title); font-weight: var(--ga-weight-title); color: var(--ga-ink-0); }
  .el-badge {
    min-width: 18px; text-align: center;
    background: var(--ga-sub); color: var(--ga-ink-1); border: 1px solid var(--ga-line-2);
    font-size: var(--ga-text-micro); font-weight: 700; font-variant-numeric: tabular-nums;
    padding: 1px 5px; border-radius: var(--ga-r-hard);
  }

  /* Tabs: the shared segmented look */
  .lp-tabs {
    display: flex; gap: 2px; flex-shrink: 0;
    margin: 0 12px 4px; padding: 2px;
    background: var(--ga-slot); border: 1px solid var(--ga-line-2); border-radius: var(--ga-r-hard);
  }
  .lp-tabs button {
    flex: 1; height: calc(var(--ga-control-h) - 4px); background: none; border: none; color: var(--ga-ink-1);
    padding: 0 4px; font-size: var(--ga-text-control); font-weight: var(--ga-weight-control); cursor: pointer;
    border-radius: calc(var(--ga-r-hard) - 1px);
  }
  .lp-tabs button:hover:not(.active) { color: var(--ga-ink-0); background: rgba(255, 255, 255, 0.05); }
  .lp-tabs button.active { color: var(--ga-selection-ink); background: var(--ga-selection-bg); box-shadow: inset 0 0 0 1px var(--ga-selection-line); }

  /* Content */
  .lp-content { padding: 8px 12px 12px; overflow-y: auto; flex: 1; }

  /* Eyebrow section label, same as every layer editor. */
  .sec-label {
    display: flex; align-items: center; justify-content: space-between;
    font-size: var(--ga-text-eyebrow); font-weight: 700; color: var(--ga-ink-2); text-transform: uppercase; letter-spacing: var(--ga-eyebrow-tracking);
    margin: 16px 0 8px; padding-top: 12px; border-top: 1px solid var(--ga-line-1);
  }
  .sec-label:first-child { margin-top: 4px; padding-top: 0; border-top: 0; }

  /* Tool grid */
  .tool-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px; margin-bottom: 8px; }
  .tool-btn {
    display: flex; flex-direction: column; align-items: center; gap: 4px;
    padding: 8px 4px; background: var(--ga-sub); border: 1px solid var(--ga-line-2); color: var(--ga-ink-1);
    border-radius: var(--ga-r-hard); cursor: pointer; text-align: center;
    transition: all 0.15s;
  }
  .tool-btn:hover:not(.active) { color: var(--ga-ink-0); border-color: var(--ga-line-3); }
  .tool-btn.active { background: var(--ga-selection-bg); color: var(--ga-selection-ink); border-color: var(--ga-selection-line); }
  .tool-icon { font-size: 20px; line-height: 1; }
  .tool-label { font-size: var(--ga-text-meta); font-weight: var(--ga-weight-control); }
  .tool-btn.active .tool-label { color: var(--ga-selection-ink); }

  /* Drawing hint */
  .drawing-hint {
    padding: 6px 8px; margin: 6px 0;
    font-size: var(--ga-text-meta); line-height: 1.4; color: var(--ga-ink-2);
    background: var(--ga-card);
    border-left: 2px solid var(--ga-line-3);
    border-radius: 0 var(--ga-r-hard) var(--ga-r-hard) 0;
  }

  /* Control rows */
  .control-row {
    display: flex; align-items: center; gap: 8px; min-height: var(--ga-control-h); margin-bottom: 4px;
  }
  .control-label {
    width: 84px; font-size: var(--ga-text-control); color: var(--ga-ink-1); flex-shrink: 0;
  }
  .control-row input[type="range"] {
    flex: 1; min-width: 0; height: 4px; appearance: none; background: var(--ga-line-2); border-radius: 2px; outline: none;
  }
  .control-row input[type="range"]::-webkit-slider-thumb {
    appearance: none; width: 14px; height: 14px; border-radius: 50%;
    background: var(--ga-selection-line); cursor: pointer; border: 2px solid var(--ga-panel);
  }
  .control-row input[type="color"] {
    width: 40px; height: var(--ga-control-h-sm); border: 1px solid var(--ga-line-2); border-radius: var(--ga-r-hard); cursor: pointer; padding: 0;
  }
  .control-row select, .inline-select {
    flex: 1; min-width: 0; height: var(--ga-control-h); background: var(--ga-slot); color: var(--ga-ink-0); border: 1px solid var(--ga-line-2);
    padding: 0 8px; border-radius: var(--ga-r-hard); font-size: var(--ga-text-control);
  }
  .control-value {
    width: 45px; text-align: right; font-size: var(--ga-text-meta); color: var(--ga-ink-1); font-variant-numeric: tabular-nums; flex-shrink: 0;
  }

  /* Full-width slider column */
  .slider-col { display: flex; flex-direction: column; gap: 8px; margin-bottom: 8px; }
  .sc { display: flex; flex-direction: column; }
  .sc label {
    font-size: var(--ga-text-control); color: var(--ga-ink-1); margin-bottom: 4px; display: flex; align-items: baseline;
  }
  .sc label b { color: var(--ga-ink-0); font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace); font-size: var(--ga-text-meta); font-weight: 400; font-variant-numeric: tabular-nums; margin-left: auto; }
  .sc select {
    height: var(--ga-control-h); background: var(--ga-slot); color: var(--ga-ink-0); border: 1px solid var(--ga-line-2);
    padding: 0 8px; border-radius: var(--ga-r-hard); font-size: var(--ga-text-control);
  }
  .sc input[type="range"] {
    width: 100%; height: 4px; appearance: none; background: var(--ga-line-2); border-radius: 2px; outline: none;
  }
  .sc input[type="range"]::-webkit-slider-thumb {
    appearance: none; width: 14px; height: 14px; border-radius: 50%;
    background: var(--ga-selection-line); cursor: pointer; border: 2px solid var(--ga-panel);
  }

  /* Check row */
  .check-row { display: flex; gap: 12px; min-height: var(--ga-control-h-sm); margin-bottom: 8px; flex-wrap: wrap; }
  .check-row label { display: flex; align-items: center; gap: 6px; font-size: var(--ga-text-control); color: var(--ga-ink-1); cursor: pointer; }
  .check-row input[type="checkbox"] { accent-color: var(--ga-selection-line); width: 13px; height: 13px; }

  /* Text input */
  .text-input {
    flex: 1; height: var(--ga-control-h); background: var(--ga-slot); color: var(--ga-ink-0); border: 1px solid var(--ga-line-2);
    padding: 0 8px; border-radius: var(--ga-r-hard); font-size: var(--ga-text-control); outline: none;
  }
  .text-input:focus { border-color: var(--ga-focus); }

  /* Elements list */
  .elements-list { max-height: 260px; overflow-y: auto; margin-bottom: 8px; }
  .element-row {
    display: flex; align-items: center; gap: 6px; min-height: var(--ga-control-h); padding: 4px 8px;
    border: 1px solid var(--ga-line-1); border-radius: var(--ga-r-hard); margin-bottom: 4px;
    cursor: pointer; transition: all 0.1s;
  }
  .element-row:hover { background: var(--ga-card); border-color: var(--ga-line-2); }
  .element-row.selected { background: var(--ga-selection-bg); border-color: var(--ga-selection-line); }
  .el-info { flex: 1; min-width: 0; }
  .el-name { display: block; font-size: var(--ga-text-control); font-weight: var(--ga-weight-control); color: var(--ga-ink-0); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .element-row.selected .el-name { color: var(--ga-selection-ink); }
  .el-meta { display: block; font-size: var(--ga-text-meta); color: var(--ga-ink-2); }

  .icon-btn {
    background: none; border: 1px solid transparent; color: var(--ga-ink-2);
    font-size: 13px; cursor: pointer; padding: 2px 4px; border-radius: var(--ga-r-hard);
    line-height: 1; flex-shrink: 0;
  }
  .icon-btn:hover { color: var(--ga-ink-0); background: rgba(255,255,255,0.05); }
  .icon-btn.off { opacity: 0.4; }
  .icon-btn.on { color: var(--ga-selection-ink); }
  .icon-btn.del:hover { color: var(--ga-rec); background: color-mix(in srgb, var(--ga-rec) 10%, transparent); border-color: color-mix(in srgb, var(--ga-rec) 30%, transparent); }

  /* Empty state */
  .empty-msg { text-align: center; color: var(--ga-ink-2); font-size: var(--ga-text-control); padding: 20px; }

  /* Elements strip — always visible above tabs */
  .elements-strip {
    margin: 0 12px 8px;
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard);
    background: var(--ga-card);
  }
  /* Collapsible eyebrow header */
  .strip-toggle {
    width: 100%; height: var(--ga-control-h-sm);
    background: none; border: none; color: var(--ga-ink-2);
    font-size: var(--ga-text-eyebrow); font-weight: 700; text-align: left;
    padding: 0 8px; cursor: pointer;
    text-transform: uppercase; letter-spacing: var(--ga-eyebrow-tracking);
  }
  .strip-toggle:hover { color: var(--ga-ink-1); }
  .elements-strip-list {
    max-height: 120px; overflow-y: auto;
    padding: 0 4px 4px;
    display: flex; flex-direction: column; gap: 2px;
  }
  .strip-el {
    display: flex; align-items: center; gap: 6px;
    min-height: var(--ga-control-h-sm); padding: 0 8px; background: var(--ga-panel);
    border: 1px solid var(--ga-line-1); border-radius: var(--ga-r-hard);
    cursor: pointer; font-size: var(--ga-text-control); color: var(--ga-ink-1);
    text-align: left;
  }
  .strip-el:hover { color: var(--ga-ink-0); border-color: var(--ga-line-2); }
  .strip-el.selected { background: var(--ga-selection-bg); border-color: var(--ga-selection-line); color: var(--ga-selection-ink); }
  .strip-name { flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: var(--ga-text-control); }
  .strip-type { font-size: var(--ga-text-meta); color: var(--ga-ink-2); flex-shrink: 0; }
  .strip-del {
    background: none; border: none; color: var(--ga-ink-2); font-size: var(--ga-text-meta);
    cursor: pointer; padding: 0 2px; line-height: 1; flex-shrink: 0;
  }
  .strip-del:hover { color: var(--ga-rec); }

  /* Apply to all button */
  .apply-all-btn {
    width: 100%; height: var(--ga-control-h); padding: 0 12px; margin: 8px 0;
    background: var(--ga-sub);
    border: 1px solid var(--ga-line-2);
    color: var(--ga-ink-1); border-radius: var(--ga-r-hard);
    font-size: var(--ga-text-control); font-weight: var(--ga-weight-control); cursor: pointer;
  }
  .apply-all-btn:hover {
    color: var(--ga-ink-0);
    border-color: var(--ga-line-3);
  }

  /* Draw Animation scope: all lines or the selected one */
  .scope-toggle {
    display: grid; grid-template-columns: 1fr 1fr; gap: 2px;
    margin: 2px 0 8px; padding: 2px; background: var(--ga-slot); border: 1px solid var(--ga-line-2); border-radius: var(--ga-r-hard);
  }
  .scope-toggle button {
    height: calc(var(--ga-control-h) - 6px); padding: 0 8px; font-size: var(--ga-text-control); font-weight: var(--ga-weight-control); background: transparent; color: var(--ga-ink-1);
    border: none; border-radius: calc(var(--ga-r-hard) - 1px); cursor: pointer;
  }
  .scope-toggle button:hover:not(.active):not(:disabled) { color: var(--ga-ink-0); background: rgba(255, 255, 255, 0.05); }
  .scope-toggle button.active { background: var(--ga-selection-bg); color: var(--ga-selection-ink); box-shadow: inset 0 0 0 1px var(--ga-selection-line); }
  .scope-toggle button:disabled { opacity: 0.4; cursor: default; }

  /* Reset animations button */
  .reset-btn {
    width: 100%; height: var(--ga-control-h); padding: 0 12px; margin: 6px 0;
    background: var(--ga-sub);
    border: 1px solid var(--ga-line-2); color: var(--ga-ink-1);
    border-radius: var(--ga-r-hard); font-size: var(--ga-text-control); font-weight: var(--ga-weight-control); cursor: pointer;
  }
  .reset-btn:hover { color: var(--ga-ink-0); border-color: var(--ga-line-3); }

  /* Animation status */
  .anim-status {
    font-size: var(--ga-text-meta); color: var(--ga-ink-1);
    padding: 4px 0 6px; margin-bottom: 4px;
    border-bottom: 1px solid var(--ga-line-1);
    text-align: center; font-weight: var(--ga-weight-control);
  }

  /* Toggle row */
  .toggle-row {
    display: flex; align-items: center; gap: 8px; min-height: var(--ga-control-h-sm);
    cursor: pointer; font-size: var(--ga-text-control); color: var(--ga-ink-0);
  }
  .toggle-row input[type="checkbox"] {
    accent-color: var(--ga-selection-line);
  }

  /* Hint text */
  .hint-text {
    font-size: var(--ga-text-meta); color: var(--ga-ink-2);
    padding: 2px 0 4px; line-height: 1.4;
  }
  .seg { display: inline-flex; flex-wrap: wrap; border: 1px solid rgba(255,255,255,0.14); border-radius: 6px; overflow: hidden; }
  .seg button { font-size: 11px; padding: 4px 8px; background: transparent; border: 0; border-right: 1px solid rgba(255,255,255,0.08); color: inherit; opacity: 0.75; cursor: pointer; }
  .seg button:last-child { border-right: 0; }
  .seg button.on { background: rgba(99,140,255,0.22); opacity: 1; }
  .seq-bar { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin: 4px 0 6px; }
  .bpm-input { width: 64px; }
  .seq-grid { display: flex; flex-direction: column; gap: 3px; margin: 6px 0; }
  .seq-row { display: grid; grid-template-columns: 72px 1fr auto; gap: 6px; align-items: center; }
  .seq-name { font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; opacity: 0.85; }
  .seq-cells { display: grid; grid-template-columns: repeat(var(--steps), minmax(0, 1fr)); gap: 2px; }
  .seq-cell { display: inline-block; height: 16px; min-width: 6px; padding: 0; border-radius: 3px; border: 1px solid rgba(255,255,255,0.10); background: rgba(255,255,255,0.05); cursor: pointer; }
  .seq-cell.beat { background: rgba(255,255,255,0.09); }
  .seq-cell.a1 { background: #5DCAA5; border-color: #1D9E75; }
  .seq-cell.a2 { background: #AFA9EC; border-color: #7F77DD; }
  .seq-cell.a3 { background: #F0997B; border-color: #D85A30; }
  .seq-cell.now { outline: 1px solid rgba(255,255,255,0.85); outline-offset: 0; }
  .seq-legend { display: flex; flex-wrap: wrap; gap: 10px; font-size: 11px; align-items: center; opacity: 0.85; }
  .seq-legend i.seq-cell { width: 12px; height: 10px; vertical-align: -1px; cursor: default; }
  .group-input { width: 70px; font-size: 11px; padding: 2px 4px; }
  .fx-chip { border: 1px solid rgba(255,255,255,0.10); border-radius: 6px; padding: 4px 6px; margin: 4px 0; }
  .fx-head { display: flex; justify-content: space-between; align-items: center; font-size: 11px; }
  .style-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(78px, 1fr)); gap: 5px; margin: 4px 0 8px; }
  .style-card { display: flex; flex-direction: column; gap: 2px; padding: 3px; border-radius: 6px; border: 1px solid rgba(255,255,255,0.10); background: rgba(0,0,0,0.25); color: inherit; cursor: pointer; text-align: center; }
  .style-card img { width: 100%; aspect-ratio: 240 / 136; object-fit: cover; border-radius: 4px; display: block; background: #05050a; }
  .style-card span { font-size: 10.5px; opacity: 0.85; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .style-card:hover { border-color: rgba(255,255,255,0.28); }
  .style-card.on { border-color: rgba(120,160,255,0.9); background: rgba(99,140,255,0.16); }
  .style-card.on span { opacity: 1; }
  .trace-all { display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-top: 4px; font-size: 11px; color: rgba(255,255,255,0.6); }
  .trace-all button { padding: 2px 8px; font-size: 11px; border-radius: 4px; border: 1px solid rgba(255,255,255,0.14); background: transparent; color: #fff; cursor: pointer; }
  .trace-all button:hover { border-color: var(--ga-selection-line); }
  .trace-list { display: flex; flex-direction: column; gap: 2px; max-height: 140px; overflow-y: auto; margin: 4px 0 6px; padding: 4px 6px; border: 1px solid rgba(255,255,255,0.08); border-radius: 4px; }
  .trace-item { display: flex; align-items: center; gap: 6px; font-size: 11px; cursor: pointer; }
  .trace-btn { width: 100%; margin-top: 6px; padding: 6px; font-size: 11px; border-radius: 4px; border: 1px solid var(--ga-selection-line); background: var(--ga-selection-line); color: #fff; cursor: pointer; }
  .trace-btn:disabled { opacity: 0.4; cursor: default; }
  .link-name { flex: 1; font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .mini-btn { font-size: 10px; padding: 2px 8px; border-radius: 3px; border: 1px solid rgba(255,255,255,0.15); background: transparent; color: inherit; cursor: pointer; }
</style>
