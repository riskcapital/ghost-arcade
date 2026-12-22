<!--
  3D Specter Creator: 3D-first visual Specter construction powered live by the
  Apparition native Metal engine. Add multiple independent Optical Lenses
  (Chrono Orrery crown-glass family with 7 cuts + 4D warp), kinetic 3D forms,
  GPU particle swarms, 3D models/splats/text, cinema lights, and roll coherent
  variations in Random Mode (with per-item Lock toggles). Compiles 1-to-1 to a
  real ApparitionGraph that can be saved to the Specters library, added straight
  to the Stage, or opened in the Node Editor.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import Monitor from './studio/Monitor.svelte';
  import { compileGraph } from './compiler';
  import { autoControls } from './studio/autoControls';
  import { apparitionParams } from './scene';
  import { installBundle, openStudio, takenIds } from './actions';
  import { freeId } from './generator';
  import { availableMedia } from './studio/mediaSources';
  import { OPTICAL_LENS_STYLES, type OpticalLensStyle } from '../forge/opticalLens';
  import {
    STAGE_CAMERA_PRESETS,
    STAGE_LIGHTING_PRESETS,
    buildLightingPresetParams,
    createDefaultStageLight,
    focusDistanceToStageObject,
    stageEnvironmentOf,
    stageLightSwatch,
    stageLightsOf,
    type StageEnvironmentConfig,
    type StageLight,
    type StageLightKind,
  } from '../forge/stageLighting';
  import type { LightingRigId } from '../forge/lightingRigs';
  import { ENVIRONMENT_ROOMS } from '../forge/environmentRooms';
  import { createStageProjector, floorGridSegments, type StageCameraView } from './stageProjection';
  import {
    CREATOR_ART_MEDIUMS,
    CREATOR_FORM_OPTIONS,
    CREATOR_MATERIAL_OPTIONS,
    CREATOR_MOTION_OPTIONS,
    CREATOR_RANDOM_STYLES,
    compileCreatorToGraph,
    createFormItem,
    createLensItem,
    createMediaItem,
    createParticlesItem,
    createStarterCreatorScene,
    randomizeCreatorScene,
    type CreatorArtMedium,
    type CreatorFormItem,
    type CreatorFormType,
    type CreatorItem,
    type CreatorLensItem,
    type CreatorMaterialPreset,
    type CreatorMotionType,
    type CreatorRandomIntensity,
    type CreatorRandomStyle,
    type CreatorScene,
  } from './specterCreator';

  interface Props {
    /** Called after saving a Specter when the user wants to drop it straight onto the Stage. */
    onAddToStage?: (shaderId: string, label: string) => void;
    /** Switch back to the Stage 3D view. */
    onBackToStage?: () => void;
    /** Close the full-screen 3D workspace. */
    onClose?: () => void;
  }
  let { onAddToStage, onBackToStage, onClose }: Props = $props();

  let scene = $state<CreatorScene>(createStarterCreatorScene());
  let rollHistory = $state<CreatorScene[]>([]);
  let randomStyle = $state<CreatorRandomStyle>('wild');
  let randomIntensity = $state<CreatorRandomIntensity>('balanced');
  let randomSeed = $state(Math.floor(Math.random() * 999999) + 1);

  let selectedTarget = $state<'item' | 'light' | 'camera'>('item');
  let selectedItemId = $state<string | null>(untrack(() => scene.items[0]?.id ?? null));
  let selectedLightId = $state<string | null>(untrack(() => scene.lights[0]?.id ?? null));
  let inspectorTab = $state<'item' | 'lighting' | 'camera'>('item');
  let showGrid = $state(true);
  let showHandles = $state(true);

  let saving = $state(false);
  let statusMsg = $state('');
  let latestThumb: (() => string) | null = null;
  let vpEl: HTMLDivElement | undefined = $state();
  let vpWidth = $state(1280);
  let vpHeight = $state(720);

  const mediaPool = $derived(availableMedia());
  const selectedItem = $derived(
    scene.items.find((it) => it.id === selectedItemId) ?? scene.items[0] ?? null,
  );
  const selectedLight = $derived(
    scene.lights.find((l) => l.id === selectedLightId) ?? scene.lights[0] ?? null,
  );

  // Compile CreatorScene -> ApparitionGraph -> native Metal scene JSON live!
  const compiledGraph = $derived(compileCreatorToGraph(scene));
  const compiledResult = $derived(compileGraph(compiledGraph));
  const liveSceneJson = $derived.by(() => {
    if (!compiledResult.bundle) return '';
    try {
      return JSON.stringify(apparitionParams(compiledResult.bundle, {}));
    } catch {
      return '';
    }
  });

  // 3D viewport camera projection for clickable handles + floor grid
  const camView = $derived<StageCameraView>({
    position: [
      scene.camera.targetX + scene.camera.distance * Math.sin(scene.camera.orbit),
      scene.camera.targetY + scene.camera.height,
      scene.camera.targetZ + scene.camera.distance * Math.cos(scene.camera.orbit),
    ],
    target: [scene.camera.targetX, scene.camera.targetY, scene.camera.targetZ],
    focalLengthMm: scene.camera.lens,
    rollDeg: scene.camera.roll,
  });
  const projector = $derived(createStageProjector(camView, Math.max(1, vpWidth), Math.max(1, vpHeight)));
  const gridSegs = floorGridSegments(4, 1);

  $effect(() => {
    if (!vpEl) return;
    const el = vpEl;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      vpWidth = Math.max(1, Math.round(r.width));
      vpHeight = Math.max(1, Math.round(r.height));
    });
    ro.observe(el);
    const r = el.getBoundingClientRect();
    vpWidth = Math.max(1, Math.round(r.width));
    vpHeight = Math.max(1, Math.round(r.height));
    return () => ro.disconnect();
  });

  // ── Item mutations ─────────────────────────────────────────────────────
  function patchItem(id: string, patch: Record<string, unknown>) {
    scene = {
      ...scene,
      items: scene.items.map((it) => (it.id === id ? ({ ...it, ...patch } as CreatorItem) : it)),
    };
  }

  function addOpticalLens(style: OpticalLensStyle) {
    const existingLenses = scene.items.filter((i) => i.kind === 'lens').length;
    const offset = existingLenses === 0 ? 0 : (existingLenses % 2 === 1 ? 1 : -1) * (0.95 * Math.ceil(existingLenses / 2));
    const item = createLensItem(style, { position: [Number(offset.toFixed(2)), 0, 0.35] });
    scene = { ...scene, items: [...scene.items, item] };
    selectedItemId = item.id;
    selectedTarget = 'item';
    inspectorTab = 'item';
  }

  function addForm(formType: CreatorFormType) {
    const item = createFormItem(formType);
    scene = { ...scene, items: [...scene.items, item] };
    selectedItemId = item.id;
    selectedTarget = 'item';
    inspectorTab = 'item';
  }

  function addParticles() {
    const item = createParticlesItem();
    scene = { ...scene, items: [...scene.items, item] };
    selectedItemId = item.id;
    selectedTarget = 'item';
    inspectorTab = 'item';
  }

  function addMedia(mediaKind: 'model' | 'splat' | 'text', source = '') {
    const item = createMediaItem({ mediaKind, source });
    scene = { ...scene, items: [...scene.items, item] };
    selectedItemId = item.id;
    selectedTarget = 'item';
    inspectorTab = 'item';
  }

  function duplicateItem(item: CreatorItem) {
    const copy: CreatorItem = JSON.parse(JSON.stringify(item));
    copy.id = `${item.kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    copy.label = `${item.label} Copy`;
    copy.locked = false;
    copy.position = [Number((item.position[0] + 0.9).toFixed(2)), item.position[1], item.position[2]];
    scene = { ...scene, items: [...scene.items, copy] };
    selectedItemId = copy.id;
    selectedTarget = 'item';
  }

  function deleteItem(id: string) {
    const next = scene.items.filter((it) => it.id !== id);
    scene = { ...scene, items: next };
    if (selectedItemId === id) selectedItemId = next[0]?.id ?? null;
  }

  // ── Random Mode ────────────────────────────────────────────────────────
  function rollRandom() {
    rollHistory = [...rollHistory.slice(-14), JSON.parse(JSON.stringify(scene))];
    randomSeed = (randomSeed * 1664525 + 1013904223) >>> 0;
    const next = randomizeCreatorScene(scene, {
      style: randomStyle,
      intensity: randomIntensity,
      seed: randomSeed,
    });
    scene = next;
    selectedItemId = next.items[0]?.id ?? null;
    selectedTarget = 'item';
    statusMsg = `Rolled "${next.name}" (${next.items.filter((i) => i.kind === 'lens').length} lens${next.items.filter((i) => i.kind === 'lens').length === 1 ? '' : 'es'})`;
  }

  function undoRoll() {
    if (!rollHistory.length) return;
    const prev = rollHistory[rollHistory.length - 1];
    rollHistory = rollHistory.slice(0, -1);
    scene = prev;
    selectedItemId = prev.items[0]?.id ?? null;
    statusMsg = `Restored "${prev.name}"`;
  }

  // ── Lighting mutations ─────────────────────────────────────────────────
  function applyLightPackage(rigId: LightingRigId) {
    const p = buildLightingPresetParams(rigId);
    const lights = stageLightsOf(p);
    scene = {
      ...scene,
      lightingPackage: rigId,
      lights,
      environment: stageEnvironmentOf(p),
    };
    selectedLightId = lights[0]?.id ?? null;
  }

  function addLight(kind: StageLightKind) {
    const l = createDefaultStageLight(kind, scene.lights);
    scene = { ...scene, lights: [...scene.lights, l] };
    selectedLightId = l.id;
    selectedTarget = 'light';
    inspectorTab = 'lighting';
  }

  function patchLight(id: string, patch: Partial<StageLight>) {
    scene = {
      ...scene,
      lights: scene.lights.map((l) => (l.id === id ? { ...l, ...patch } : l)),
    };
  }

  function removeLight(id: string) {
    const next = scene.lights.filter((l) => l.id !== id);
    scene = { ...scene, lights: next };
    if (selectedLightId === id) selectedLightId = next[0]?.id ?? null;
  }

  // ── Viewport camera orbit / zoom + item drag ───────────────────────────
  let dragState:
    | { mode: 'orbit'; pointerId: number; x: number; y: number; orbit: number; height: number }
    | { mode: 'moveItem'; pointerId: number; x: number; y: number; id: string; startPos: [number, number, number] }
    | { mode: 'moveLight'; pointerId: number; x: number; y: number; id: string; startPos: [number, number, number] }
    | null = null;

  function onVpDown(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    dragState = {
      mode: 'orbit',
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      orbit: scene.camera.orbit,
      height: scene.camera.height,
    };
    window.addEventListener('pointermove', onVpMove, { passive: false });
    window.addEventListener('pointerup', onVpUp, { once: true });
    window.addEventListener('pointercancel', onVpUp, { once: true });
  }

  function startDragItem(item: CreatorItem, e: PointerEvent) {
    e.stopPropagation();
    selectedItemId = item.id;
    selectedTarget = 'item';
    inspectorTab = 'item';
    dragState = {
      mode: 'moveItem',
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      id: item.id,
      startPos: [...item.position],
    };
    window.addEventListener('pointermove', onVpMove, { passive: false });
    window.addEventListener('pointerup', onVpUp, { once: true });
    window.addEventListener('pointercancel', onVpUp, { once: true });
  }

  function startDragLight(light: StageLight, e: PointerEvent) {
    e.stopPropagation();
    selectedLightId = light.id;
    selectedTarget = 'light';
    inspectorTab = 'lighting';
    dragState = {
      mode: 'moveLight',
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      id: light.id,
      startPos: [...light.position],
    };
    window.addEventListener('pointermove', onVpMove, { passive: false });
    window.addEventListener('pointerup', onVpUp, { once: true });
    window.addEventListener('pointercancel', onVpUp, { once: true });
  }

  function onVpMove(e: PointerEvent) {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    e.preventDefault();
    const dx = e.clientX - dragState.x;
    const dy = e.clientY - dragState.y;
    if (dragState.mode === 'orbit') {
      const raw = dragState.orbit - dx * 0.007;
      const wrapped = ((((raw + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI;
      const h = Math.max(-2, Math.min(4, dragState.height + dy * 0.012));
      scene = {
        ...scene,
        camera: { ...scene.camera, orbit: Number(wrapped.toFixed(3)), height: Number(h.toFixed(3)) },
      };
    } else if (dragState.mode === 'moveItem') {
      const cos = Math.cos(scene.camera.orbit);
      const sin = Math.sin(scene.camera.orbit);
      const scale = Math.max(0.004, scene.camera.distance / Math.max(300, vpHeight));
      const nx = Math.max(-5, Math.min(5, dragState.startPos[0] + dx * scale * cos));
      const ny = Math.max(-2, Math.min(4, dragState.startPos[1] - dy * scale));
      const nz = Math.max(-5, Math.min(5, dragState.startPos[2] - dx * scale * sin));
      patchItem(dragState.id, { position: [Number(nx.toFixed(2)), Number(ny.toFixed(2)), Number(nz.toFixed(2))] });
    } else if (dragState.mode === 'moveLight') {
      const scale = Math.max(0.005, scene.camera.distance / Math.max(300, vpHeight));
      const nx = Math.max(-10, Math.min(10, dragState.startPos[0] + dx * scale));
      const ny = Math.max(-1, Math.min(10, dragState.startPos[1] - dy * scale));
      patchLight(dragState.id, { position: [Number(nx.toFixed(2)), Number(ny.toFixed(2)), dragState.startPos[2]] });
    }
  }

  function onVpUp(e: PointerEvent) {
    if (dragState && e.pointerId !== dragState.pointerId) return;
    dragState = null;
    window.removeEventListener('pointermove', onVpMove);
    window.removeEventListener('pointerup', onVpUp);
    window.removeEventListener('pointercancel', onVpUp);
  }

  function onVpWheel(e: WheelEvent) {
    e.preventDefault();
    const nextDist = Math.max(1.2, Math.min(12, scene.camera.distance * Math.exp(e.deltaY * 0.0014)));
    scene = { ...scene, camera: { ...scene.camera, distance: Number(nextDist.toFixed(2)) } };
  }

  function focusOnItem(item: CreatorItem) {
    const d = focusDistanceToStageObject(camView.position, item.position);
    scene = { ...scene, camera: { ...scene.camera, autoFocus: false, focus: d } };
  }

  // ── Save & Install into Specters Library (and optionally add to Stage) ─
  async function saveSpecter(andAddToStage = false) {
    if (saving) return;
    saving = true;
    statusMsg = 'Compiling & installing Specter…';
    try {
      const id = freeId(scene.name || 'custom-specter', takenIds());
      const graphWithControls = autoControls({ ...compiledGraph, id, label: scene.name.trim() || 'Custom Specter' });
      const compiled = compileGraph(graphWithControls);
      if (!compiled.files) {
        statusMsg = compiled.issues[0]?.message ?? 'Compile failed';
        return;
      }
      const thumb = latestThumb ? latestThumb() : undefined;
      const { id: savedId, issues } = await installBundle(
        { ...compiled.files, graph: JSON.stringify(graphWithControls), ...(thumb ? { thumbnail: thumb } : {}) },
        { test: true },
      );
      if (issues.length || !savedId) {
        statusMsg = issues[0]?.message ?? 'Validation failed';
        return;
      }
      statusMsg = `Saved "${graphWithControls.label}" to Specters library!`;
      if (andAddToStage && onAddToStage) {
        onAddToStage(`apparition:${savedId}`, graphWithControls.label);
      }
    } catch (err) {
      statusMsg = err instanceof Error ? err.message : String(err);
    } finally {
      saving = false;
    }
  }

  function openInNodeEditor() {
    const g = autoControls(compiledGraph);
    onClose?.();
    openStudio(g);
  }

  const rgbToHex = (rgb: [number, number, number]) =>
    '#' + rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
  const hexToRgb = (hex: string): [number, number, number] => {
    const h = hex.replace('#', '');
    return [parseInt(h.slice(0, 2), 16) || 255, parseInt(h.slice(2, 4), 16) || 255, parseInt(h.slice(4, 6), 16) || 255];
  };
</script>

<div class="creator-root">
  <div class="creator-subbar">
    <input
      class="name-input"
      type="text"
      aria-label="Specter name"
      value={scene.name}
      oninput={(e) => (scene = { ...scene, name: e.currentTarget.value })}
      placeholder="Specter name…"
    />
    <div class="bar-seg">
      <button class:on={showGrid} onclick={() => (showGrid = !showGrid)}>Grid</button>
      <button class:on={showHandles} onclick={() => (showHandles = !showHandles)}>3D Handles</button>
    </div>
    {#if statusMsg}
      <span class="status-pill">{statusMsg}</span>
    {/if}
    <span class="spacer"></span>
    <button class="act-btn" onclick={openInNodeEditor} title="Inspect & wire this exact Specter in the Node Editor">
      Node Graph ↗
    </button>
    <button class="act-btn" disabled={saving || !compiledResult.bundle} onclick={() => void saveSpecter(false)}>
      {saving ? 'Saving…' : 'Save Specter'}
    </button>
    {#if onAddToStage}
      <button class="act-btn primary" disabled={saving || !compiledResult.bundle} onclick={() => void saveSpecter(true)}>
        Save &amp; Add to Stage
      </button>
    {/if}
    {#if onBackToStage}
      <button class="act-btn" onclick={onBackToStage}>Back to Stage</button>
    {/if}
  </div>

  <div class="creator-body">
    <!-- LEFT RAIL: Random Mode + Quick Add + Scene Outliner -->
    <aside class="c-rail left">
      <section class="card random-card">
        <div class="card-head">
          <span class="card-title">RANDOM MODE</span>
          {#if rollHistory.length > 0}
            <button class="mini-btn" onclick={undoRoll} title="Step back to previous random roll">◀ Prev</button>
          {/if}
        </div>
        <select
          class="c-select"
          aria-label="Random style"
          value={randomStyle}
          onchange={(e) => (randomStyle = e.currentTarget.value as CreatorRandomStyle)}
        >
          {#each CREATOR_RANDOM_STYLES as st (st.id)}
            <option value={st.id}>{st.label}</option>
          {/each}
        </select>
        <div class="seg-row">
          {#each (['subtle', 'balanced', 'wild'] as const) as lvl}
            <button class:on={randomIntensity === lvl} onclick={() => (randomIntensity = lvl)}>
              {lvl[0].toUpperCase() + lvl.slice(1)}
            </button>
          {/each}
        </div>
        <button class="roll-btn" onclick={rollRandom}>
          🎲 Roll New Specter
        </button>
        <p class="hint">Lock 🔒 any lens or form below to keep it while rolling new variations.</p>
      </section>

      <section class="card">
        <div class="card-head">
          <span class="card-title">ADD OPTICAL LENS</span>
          <span class="badge-count">Multi</span>
        </div>
        <div class="chip-grid">
          {#each OPTICAL_LENS_STYLES as st (st.value)}
            <button class="add-chip lens" onclick={() => addOpticalLens(st.value)}>+ {st.label}</button>
          {/each}
        </div>
      </section>

      <section class="card">
        <div class="card-head">
          <span class="card-title">ADD 3D FORMS &amp; MORE</span>
        </div>
        <div class="chip-grid">
          {#each CREATOR_FORM_OPTIONS.slice(0, 8) as f (f.value)}
            <button class="add-chip" onclick={() => addForm(f.value)}>+ {f.label}</button>
          {/each}
          <button class="add-chip swarm" onclick={addParticles}>+ Particle Swarm</button>
          <button class="add-chip" onclick={() => addMedia('text')}>+ 3D Text</button>
          {#if mediaPool.length > 0}
            <button class="add-chip" onclick={() => addMedia(mediaPool[0].kind === 'splat' ? 'splat' : 'model', mediaPool[0].source)}>
              + Layer Model/Splat
            </button>
          {/if}
        </div>
      </section>

      <section class="card outliner">
        <div class="card-head">
          <span class="card-title">SCENE ITEMS ({scene.items.length})</span>
        </div>
        {#each scene.items as item (item.id)}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <div
            class="item-row"
            class:selected={selectedTarget === 'item' && selectedItem?.id === item.id}
            class:dim={!item.enabled}
            role="button"
            tabindex="0"
            onclick={() => {
              selectedItemId = item.id;
              selectedTarget = 'item';
              inspectorTab = 'item';
            }}
          >
            <span class="kind-dot {item.kind}"></span>
            <span class="item-label">{item.label}</span>
            <button
              class="icon-btn"
              class:locked={item.locked}
              title={item.locked ? 'Locked (kept in Random Mode)' : 'Lock for Random Mode'}
              onclick={(e) => { e.stopPropagation(); patchItem(item.id, { locked: !item.locked }); }}
            >{item.locked ? '🔒' : '🔓'}</button>
            <button
              class="icon-btn"
              title={item.enabled ? 'Hide item' : 'Show item'}
              onclick={(e) => { e.stopPropagation(); patchItem(item.id, { enabled: !item.enabled }); }}
            >{item.enabled ? '👁' : '–'}</button>
            <button
              class="icon-btn"
              title="Duplicate item"
              onclick={(e) => { e.stopPropagation(); duplicateItem(item); }}
            >⧉</button>
            <button
              class="icon-btn danger"
              title="Remove item"
              onclick={(e) => { e.stopPropagation(); deleteItem(item.id); }}
            >✕</button>
          </div>
        {/each}
      </section>
    </aside>

    <!-- CENTER: Live Metal 3D Viewport + Draggable 3D Handles -->
    <main class="c-viewport">
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        class="vp-stage"
        bind:this={vpEl}
        onpointerdown={onVpDown}
        onwheel={onVpWheel}
      >
        <div class="monitor-wrap">
          <Monitor
            scene={liveSceneJson}
            label={scene.name || '3D Specter'}
            onframe={(jpeg) => { latestThumb = jpeg; }}
          />
        </div>

        <svg class="vp-overlay" viewBox="0 0 {vpWidth} {vpHeight}" width={vpWidth} height={vpHeight}>
          {#if showGrid}
            <g class="grid" pointer-events="none">
              {#each gridSegs as seg}
                {@const a = projector.project(seg.a)}
                {@const b = projector.project(seg.b)}
                {#if a.visible && b.visible}
                  <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} class:ax={seg.axis === 'x'} class:az={seg.axis === 'z'} />
                {/if}
              {/each}
            </g>
          {/if}

          {#if showHandles}
            {#each scene.lights as light (light.id)}
              {@const p = projector.project(light.position)}
              {#if p.visible}
                <g
                  class="handle light-h"
                  class:sel={selectedTarget === 'light' && selectedLight?.id === light.id}
                  style="--col: {stageLightSwatch(light)};"
                  onpointerdown={(e) => startDragLight(light, e)}
                >
                  <circle cx={p.x} cy={p.y} r="8" class="ring" />
                  <circle cx={p.x} cy={p.y} r="3.5" class="core" />
                  <text x={p.x + 11} y={p.y + 4}>{light.label}</text>
                </g>
              {/if}
            {/each}

            {#each scene.items as item (item.id)}
              {#if item.enabled}
                {@const p = projector.project([item.position[0], item.position[1] + 0.94, item.position[2]])}
                {@const foot = projector.project([item.position[0], 0, item.position[2]])}
                {#if p.visible}
                  <g
                    class="handle item-h {item.kind}"
                    class:sel={selectedTarget === 'item' && selectedItem?.id === item.id}
                    onpointerdown={(e) => startDragItem(item, e)}
                  >
                    {#if foot.visible}
                      <line class="drop" x1={p.x} y1={p.y} x2={foot.x} y2={foot.y} />
                    {/if}
                    <circle cx={p.x} cy={p.y} r={item.kind === 'lens' ? 12 : 10} class="ring" />
                    <circle cx={p.x} cy={p.y} r="3.5" class="core" />
                    <text x={p.x + 14} y={p.y + 4}>{item.label}{item.locked ? ' 🔒' : ''}</text>
                  </g>
                {/if}
              {/if}
            {/each}
          {/if}
        </svg>

        {#if compiledResult.issues.length > 0}
          <div class="compile-warn">{compiledResult.issues[0].message}</div>
        {/if}
      </div>

      <footer class="c-hud">
        <span>Drag background: Orbit camera · Scroll: Zoom · Drag any 3D handle to move in space</span>
        <span class="mono">{scene.camera.lens}mm · f/{scene.camera.fStop.toFixed(1)} · {scene.camera.distance.toFixed(1)}m</span>
      </footer>
    </main>

    <!-- RIGHT RAIL: Contextual Inspector (Item / Light & Look / Camera) -->
    <aside class="c-rail right">
      <div class="tab-bar">
        <button class:on={inspectorTab === 'item'} onclick={() => (inspectorTab = 'item')}>Item</button>
        <button class:on={inspectorTab === 'lighting'} onclick={() => (inspectorTab = 'lighting')}>Light &amp; Look</button>
        <button class:on={inspectorTab === 'camera'} onclick={() => (inspectorTab = 'camera')}>Camera</button>
      </div>

      <div class="rail-scroll">
        {#if inspectorTab === 'item' && selectedItem}
          <section class="card">
            <div class="card-head">
              <span class="card-title">{selectedItem.kind === 'lens' ? 'OPTICAL LENS' : selectedItem.kind.toUpperCase()}</span>
              <button class="mini-btn" onclick={() => focusOnItem(selectedItem)}>Focus Lens</button>
            </div>
            <label class="f-row">
              <span>Name</span>
              <input
                type="text"
                class="c-input"
                value={selectedItem.label}
                oninput={(e) => patchItem(selectedItem.id, { label: e.currentTarget.value })}
              />
            </label>

            {#if selectedItem.kind === 'lens'}
              {@const lens = selectedItem as CreatorLensItem}
              <label class="f-row">
                <span>Cut / Style</span>
                <select class="c-select" value={lens.style} onchange={(e) => patchItem(lens.id, { style: e.currentTarget.value })}>
                  {#each OPTICAL_LENS_STYLES as st (st.value)}
                    <option value={st.value}>{st.label}</option>
                  {/each}
                </select>
              </label>
              <label class="s-row"><span>Radius <b>{lens.radius.toFixed(2)}</b></span><input type="range" min="0.25" max="1.35" step="0.01" value={lens.radius} oninput={(e) => patchItem(lens.id, { radius: Number(e.currentTarget.value) })} /></label>
              <label class="s-row"><span>Thickness <b>{lens.thickness.toFixed(2)}</b></span><input type="range" min="0.35" max="2.0" step="0.02" value={lens.thickness} oninput={(e) => patchItem(lens.id, { thickness: Number(e.currentTarget.value) })} /></label>
              <label class="s-row"><span>Surface Warp <b>{Math.round(lens.warp * 100)}%</b></span><input type="range" min="0" max="1" step="0.01" value={lens.warp} oninput={(e) => patchItem(lens.id, { warp: Number(e.currentTarget.value) })} /></label>
              <label class="s-row"><span>Warp Detail <b>{lens.warpFreq.toFixed(1)}</b></span><input type="range" min="0.5" max="6" step="0.1" value={lens.warpFreq} oninput={(e) => patchItem(lens.id, { warpFreq: Number(e.currentTarget.value) })} /></label>
              <label class="s-row"><span>Warp Speed <b>{lens.warpSpeed.toFixed(2)}</b></span><input type="range" min="0" max="2.5" step="0.05" value={lens.warpSpeed} oninput={(e) => patchItem(lens.id, { warpSpeed: Number(e.currentTarget.value) })} /></label>
              <label class="s-row"><span>Hammered Relief <b>{Math.round(lens.erode * 100)}%</b></span><input type="range" min="0" max="0.45" step="0.01" value={lens.erode} oninput={(e) => patchItem(lens.id, { erode: Number(e.currentTarget.value) })} /></label>
              <label class="s-row"><span>Spin <b>{lens.spin.toFixed(2)}</b></span><input type="range" min="-3" max="3" step="0.05" value={lens.spin} oninput={(e) => patchItem(lens.id, { spin: Number(e.currentTarget.value) })} /></label>
              <label class="s-row"><span>Refraction (IOR) <b>{lens.ior.toFixed(2)}</b></span><input type="range" min="1.04" max="2.25" step="0.01" value={lens.ior} oninput={(e) => patchItem(lens.id, { ior: Number(e.currentTarget.value) })} /></label>
              <label class="s-row"><span>Prism Rainbow <b>{lens.dispersion.toFixed(3)}</b></span><input type="range" min="0" max="0.12" step="0.002" value={lens.dispersion} oninput={(e) => patchItem(lens.id, { dispersion: Number(e.currentTarget.value) })} /></label>
              <label class="s-row"><span>Frost <b>{Math.round(lens.frost * 100)}%</b></span><input type="range" min="0" max="0.55" step="0.01" value={lens.frost} oninput={(e) => patchItem(lens.id, { frost: Number(e.currentTarget.value) })} /></label>
              <div class="color-row">
                <span>Glass Tint</span>
                <input type="color" value={rgbToHex(lens.tint)} oninput={(e) => patchItem(lens.id, { tint: hexToRgb(e.currentTarget.value) })} />
                <input type="range" min="0" max="1" step="0.02" value={lens.tintAmount} oninput={(e) => patchItem(lens.id, { tintAmount: Number(e.currentTarget.value) })} />
              </div>
            {:else if selectedItem.kind === 'form'}
              {@const form = selectedItem as CreatorFormItem}
              <label class="f-row">
                <span>Geometry</span>
                <select class="c-select" value={form.formType} onchange={(e) => patchItem(form.id, { formType: e.currentTarget.value })}>
                  {#each CREATOR_FORM_OPTIONS as opt (opt.value)}
                    <option value={opt.value}>{opt.label}</option>
                  {/each}
                </select>
              </label>
              <label class="f-row">
                <span>Material</span>
                <select class="c-select" value={form.material} onchange={(e) => patchItem(form.id, { material: e.currentTarget.value as CreatorMaterialPreset })}>
                  {#each CREATOR_MATERIAL_OPTIONS as opt (opt.value)}
                    <option value={opt.value}>{opt.label}</option>
                  {/each}
                </select>
              </label>
              <div class="color-row">
                <span>Base Color</span>
                <input type="color" value={rgbToHex(form.color)} oninput={(e) => patchItem(form.id, { color: hexToRgb(e.currentTarget.value) })} />
              </div>
              <label class="s-row"><span>Glow <b>{form.glow.toFixed(1)}</b></span><input type="range" min="0" max="8" step="0.1" value={form.glow} oninput={(e) => patchItem(form.id, { glow: Number(e.currentTarget.value) })} /></label>
              <label class="f-row">
                <span>Motion / Deform</span>
                <select class="c-select" value={form.motion} onchange={(e) => patchItem(form.id, { motion: e.currentTarget.value as CreatorMotionType })}>
                  {#each CREATOR_MOTION_OPTIONS as opt (opt.value)}
                    <option value={opt.value}>{opt.label}</option>
                  {/each}
                </select>
              </label>
              {#if form.motion !== 'none'}
                <label class="s-row"><span>Motion Amount <b>{form.motionAmount.toFixed(2)}</b></span><input type="range" min="0.01" max="0.6" step="0.01" value={form.motionAmount} oninput={(e) => patchItem(form.id, { motionAmount: Number(e.currentTarget.value) })} /></label>
                <label class="f-row">
                  <span>Audio Drive</span>
                  <select class="c-select" value={form.audioDrive} onchange={(e) => patchItem(form.id, { audioDrive: e.currentTarget.value })}>
                    <option value="none">Off</option>
                    <option value="bass">Bass</option>
                    <option value="mid">Mids</option>
                    <option value="high">Highs</option>
                    <option value="level">Master Level</option>
                  </select>
                </label>
              {/if}
            {:else if selectedItem.kind === 'particles'}
              <label class="s-row"><span>Count <b>{Math.round(selectedItem.count / 1000)}k</b></span><input type="range" min="10000" max="600000" step="10000" value={selectedItem.count} oninput={(e) => patchItem(selectedItem.id, { count: Number(e.currentTarget.value) })} /></label>
              <label class="s-row"><span>Spread <b>{selectedItem.spread.toFixed(1)}m</b></span><input type="range" min="0.8" max="8" step="0.1" value={selectedItem.spread} oninput={(e) => patchItem(selectedItem.id, { spread: Number(e.currentTarget.value) })} /></label>
              <label class="s-row"><span>Size <b>{selectedItem.size.toFixed(3)}</b></span><input type="range" min="0.002" max="0.03" step="0.001" value={selectedItem.size} oninput={(e) => patchItem(selectedItem.id, { size: Number(e.currentTarget.value) })} /></label>
              <label class="s-row"><span>Flow Speed <b>{selectedItem.flow.toFixed(2)}</b></span><input type="range" min="0" max="3" step="0.05" value={selectedItem.flow} oninput={(e) => patchItem(selectedItem.id, { flow: Number(e.currentTarget.value) })} /></label>
              <div class="color-row">
                <span>Tint</span>
                <input type="color" value={rgbToHex(selectedItem.color)} oninput={(e) => patchItem(selectedItem.id, { color: hexToRgb(e.currentTarget.value) })} />
              </div>
            {:else if selectedItem.kind === 'media'}
              <label class="f-row">
                <span>Kind</span>
                <select class="c-select" value={selectedItem.mediaKind} onchange={(e) => patchItem(selectedItem.id, { mediaKind: e.currentTarget.value })}>
                  <option value="text">3D Text</option>
                  <option value="model">3D Model Layer</option>
                  <option value="splat">Gaussian Splat Layer</option>
                  <option value="svg">SVG Layer</option>
                </select>
              </label>
              {#if selectedItem.mediaKind === 'text'}
                <label class="f-row"><span>Text</span><input class="c-input" value={selectedItem.text} oninput={(e) => patchItem(selectedItem.id, { text: e.currentTarget.value })} /></label>
              {:else}
                <label class="f-row">
                  <span>Source Layer</span>
                  <select class="c-select" value={selectedItem.source} onchange={(e) => patchItem(selectedItem.id, { source: e.currentTarget.value })}>
                    <option value="">Pick layer…</option>
                    {#each mediaPool as m (m.source)}
                      <option value={m.source}>{m.source} ({m.kind})</option>
                    {/each}
                  </select>
                </label>
              {/if}
              <label class="s-row"><span>Spin <b>{selectedItem.spin.toFixed(2)}</b></span><input type="range" min="-2" max="2" step="0.05" value={selectedItem.spin} oninput={(e) => patchItem(selectedItem.id, { spin: Number(e.currentTarget.value) })} /></label>
              {#if selectedItem.mediaKind === 'text' || selectedItem.mediaKind === 'svg'}
                <label class="chk-row">
                  <input type="checkbox" checked={selectedItem.scatter} onchange={(e) => patchItem(selectedItem.id, { scatter: e.currentTarget.checked })} />
                  <span>Scatter / Flock Pieces</span>
                </label>
              {/if}
            {/if}

            <div class="card-sub">3D TRANSFORM</div>
            <label class="s-row"><span>Pos X <b>{selectedItem.position[0].toFixed(2)}m</b></span><input type="range" min="-4" max="4" step="0.05" value={selectedItem.position[0]} oninput={(e) => patchItem(selectedItem.id, { position: [Number(e.currentTarget.value), selectedItem.position[1], selectedItem.position[2]] })} /></label>
            <label class="s-row"><span>Pos Y <b>{selectedItem.position[1].toFixed(2)}m</b></span><input type="range" min="-2" max="3" step="0.05" value={selectedItem.position[1]} oninput={(e) => patchItem(selectedItem.id, { position: [selectedItem.position[0], Number(e.currentTarget.value), selectedItem.position[2]] })} /></label>
            <label class="s-row"><span>Pos Z <b>{selectedItem.position[2].toFixed(2)}m</b></span><input type="range" min="-4" max="4" step="0.05" value={selectedItem.position[2]} oninput={(e) => patchItem(selectedItem.id, { position: [selectedItem.position[0], selectedItem.position[1], Number(e.currentTarget.value)] })} /></label>
            <label class="s-row"><span>Turn <b>{Math.round(selectedItem.turn)}°</b></span><input type="range" min="-180" max="180" step="1" value={selectedItem.turn} oninput={(e) => patchItem(selectedItem.id, { turn: Number(e.currentTarget.value) })} /></label>
            {#if selectedItem.kind === 'lens'}
              <label class="s-row"><span>Pitch <b>{Math.round(selectedItem.pitch)}°</b></span><input type="range" min="-180" max="180" step="1" value={selectedItem.pitch} oninput={(e) => patchItem(selectedItem.id, { pitch: Number(e.currentTarget.value) })} /></label>
              <label class="s-row"><span>Roll <b>{Math.round(selectedItem.roll)}°</b></span><input type="range" min="-180" max="180" step="1" value={selectedItem.roll} oninput={(e) => patchItem(selectedItem.id, { roll: Number(e.currentTarget.value) })} /></label>
            {/if}
            <label class="s-row"><span>Scale <b>{selectedItem.scale.toFixed(2)}×</b></span><input type="range" min="0.25" max="2.5" step="0.02" value={selectedItem.scale} oninput={(e) => patchItem(selectedItem.id, { scale: Number(e.currentTarget.value) })} /></label>
          </section>
        {:else if inspectorTab === 'lighting'}
          <section class="card">
            <div class="card-head"><span class="card-title">LIGHTING PACKAGES</span></div>
            <div class="chip-grid">
              {#each STAGE_LIGHTING_PRESETS as pkg (pkg.id)}
                <button class="add-chip" class:on={scene.lightingPackage === pkg.id} onclick={() => applyLightPackage(pkg.id)}>
                  {pkg.label}
                </button>
              {/each}
            </div>
            <div class="card-sub">ADD LIGHT</div>
            <div class="chip-grid">
              <button class="add-chip" onclick={() => addLight('spot')}>+ Spot</button>
              <button class="add-chip" onclick={() => addLight('rect')}>+ Softbox</button>
              <button class="add-chip" onclick={() => addLight('strip')}>+ LED Strip</button>
              <button class="add-chip" onclick={() => addLight('disc')}>+ Beauty Dish</button>
              <button class="add-chip" onclick={() => addLight('tube')}>+ Neon Tube</button>
            </div>
            <div class="card-sub">LIGHTS ({scene.lights.length})</div>
            {#each scene.lights as l (l.id)}
              <div class="item-row" class:selected={selectedLight?.id === l.id}>
                <span class="light-sw" style="background: {stageLightSwatch(l)};"></span>
                <button class="item-pick" onclick={() => { selectedLightId = l.id; selectedTarget = 'light'; }}>{l.label}</button>
                <button class="icon-btn" onclick={() => patchLight(l.id, { enabled: !l.enabled })}>{l.enabled ? '👁' : '–'}</button>
                <button class="icon-btn danger" onclick={() => removeLight(l.id)}>✕</button>
              </div>
            {/each}
            {#if selectedLight}
              <label class="s-row"><span>Intensity <b>{Math.round(selectedLight.intensity)}</b></span><input type="range" min="5" max={selectedLight.kind === 'spot' ? 3000 : 300} step="5" value={selectedLight.intensity} oninput={(e) => patchLight(selectedLight.id, { intensity: Number(e.currentTarget.value) })} /></label>
              <label class="s-row"><span>Kelvin <b>{Math.round(selectedLight.kelvin ?? 5600)}K</b></span><input type="range" min="1800" max="12000" step="100" value={selectedLight.kelvin ?? 5600} oninput={(e) => patchLight(selectedLight.id, { kelvin: Number(e.currentTarget.value) })} /></label>
            {/if}
          </section>

          <section class="card">
            <div class="card-head"><span class="card-title">ENVIRONMENT &amp; FINISH</span></div>
            <label class="f-row">
              <span>IBL Room</span>
              <select
                class="c-select"
                value={scene.environment.mode === 'physical-sky' ? 'physical-sky' : (scene.environment.preset ?? 'studio-softbox')}
                onchange={(e) => {
                  const v = e.currentTarget.value;
                  scene = {
                    ...scene,
                    environment: v === 'physical-sky'
                      ? { mode: 'physical-sky', sunElevationDeg: 18, sunAzimuthDeg: -35, turbidity: 2.8, ozone: 1.2, cloudCover: 0.25, eclipse: 0, intensity: 1 }
                      : { mode: 'ibl', preset: v as StageEnvironmentConfig['preset'], intensity: 1, rotation: 0 },
                  };
                }}
              >
                <option value="physical-sky">Physical Atmospheric Sky</option>
                {#each ENVIRONMENT_ROOMS as r (r.id)}
                  <option value={r.id}>{r.label}</option>
                {/each}
              </select>
            </label>
            <label class="f-row">
              <span>3D Art Medium</span>
              <select class="c-select" value={scene.artMedium} onchange={(e) => (scene = { ...scene, artMedium: e.currentTarget.value as CreatorArtMedium })}>
                {#each CREATOR_ART_MEDIUMS as m (m.value)}
                  <option value={m.value}>{m.label}</option>
                {/each}
              </select>
            </label>
            <label class="chk-row">
              <input type="checkbox" checked={scene.furEnabled} onchange={(e) => (scene = { ...scene, furEnabled: e.currentTarget.checked })} />
              <span>GPU Strand Fur / Hair</span>
            </label>
            <label class="s-row"><span>Haze <b>{scene.optics.haze.toFixed(3)}</b></span><input type="range" min="0" max="0.08" step="0.002" value={scene.optics.haze} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, haze: Number(e.currentTarget.value) } })} /></label>
            <label class="s-row"><span>Halation <b>{scene.optics.halation.toFixed(2)}</b></span><input type="range" min="0" max="1.5" step="0.02" value={scene.optics.halation} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, halation: Number(e.currentTarget.value) } })} /></label>
            <label class="s-row"><span>Starburst <b>{scene.optics.starburst.toFixed(2)}</b></span><input type="range" min="0" max="1.5" step="0.02" value={scene.optics.starburst} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, starburst: Number(e.currentTarget.value) } })} /></label>
            <label class="s-row"><span>Anamorphic Streak <b>{scene.optics.streak.toFixed(3)}</b></span><input type="range" min="0" max="0.1" step="0.002" value={scene.optics.streak} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, streak: Number(e.currentTarget.value) } })} /></label>
          </section>
        {:else}
          <section class="card">
            <div class="card-head"><span class="card-title">CINEMA CAMERA &amp; FOCUS</span></div>
            <div class="chip-grid">
              {#each STAGE_CAMERA_PRESETS.slice(0, 6) as p (p.id)}
                <button
                  class="add-chip"
                  onclick={() => (scene = {
                    ...scene,
                    camera: {
                      ...scene.camera,
                      lens: Number(p.params.lens ?? scene.camera.lens),
                      fStop: Number(p.params.aperture ?? scene.camera.fStop),
                      distance: Math.min(8, Number(p.params.distance ?? scene.camera.distance) * 0.65),
                    },
                    optics: {
                      ...scene.optics,
                      halation: Number(p.params.halation ?? scene.optics.halation),
                      starburst: Number(p.params.starburst ?? scene.optics.starburst),
                      catsEye: Number(p.params.catsEye ?? scene.optics.catsEye),
                    },
                  })}
                >{p.label}</button>
              {/each}
            </div>
            <label class="s-row"><span>Focal Length <b>{scene.camera.lens}mm</b></span><input type="range" min="18" max="120" step="1" value={scene.camera.lens} oninput={(e) => (scene = { ...scene, camera: { ...scene.camera, lens: Number(e.currentTarget.value) } })} /></label>
            <label class="s-row"><span>Aperture <b>f/{scene.camera.fStop.toFixed(1)}</b></span><input type="range" min="0.7" max="16" step="0.1" value={scene.camera.fStop} oninput={(e) => (scene = { ...scene, camera: { ...scene.camera, fStop: Number(e.currentTarget.value) } })} /></label>
            <label class="chk-row">
              <input type="checkbox" checked={!scene.camera.autoFocus} onchange={(e) => (scene = { ...scene, camera: { ...scene.camera, autoFocus: !e.currentTarget.checked } })} />
              <span>Manual Focus</span>
            </label>
            {#if !scene.camera.autoFocus}
              <label class="s-row"><span>Focus Distance <b>{scene.camera.focus.toFixed(2)}m</b></span><input type="range" min="0.5" max="12" step="0.05" value={scene.camera.focus} oninput={(e) => (scene = { ...scene, camera: { ...scene.camera, focus: Number(e.currentTarget.value) } })} /></label>
              <div class="chip-grid">
                {#each scene.items.filter((i) => i.enabled) as it (it.id)}
                  <button class="add-chip" onclick={() => focusOnItem(it)}>Focus: {it.label}</button>
                {/each}
              </div>
            {/if}
            <label class="s-row"><span>Distance <b>{scene.camera.distance.toFixed(1)}m</b></span><input type="range" min="1.4" max="11" step="0.1" value={scene.camera.distance} oninput={(e) => (scene = { ...scene, camera: { ...scene.camera, distance: Number(e.currentTarget.value) } })} /></label>
            <label class="s-row"><span>Auto Orbit <b>{scene.camera.orbitSpeed.toFixed(2)}</b></span><input type="range" min="-1" max="1" step="0.02" value={scene.camera.orbitSpeed} oninput={(e) => (scene = { ...scene, camera: { ...scene.camera, orbitSpeed: Number(e.currentTarget.value) } })} /></label>
            <label class="s-row"><span>Exposure <b>{scene.optics.exposure.toFixed(2)}</b></span><input type="range" min="0.2" max="2.5" step="0.02" value={scene.optics.exposure} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, exposure: Number(e.currentTarget.value) } })} /></label>
            <label class="s-row"><span>Bloom <b>{scene.optics.bloom.toFixed(3)}</b></span><input type="range" min="0" max="0.4" step="0.005" value={scene.optics.bloom} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, bloom: Number(e.currentTarget.value) } })} /></label>
          </section>
        {/if}
      </div>
    </aside>
  </div>
</div>

<style>
  .creator-root {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: #090b10;
    color: var(--ga-ink-0, #f3f0ea);
  }
  .creator-subbar {
    flex: 0 0 40px;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 12px;
    background: #0d1018;
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  }
  .name-input {
    width: 190px;
    height: 26px;
    padding: 0 9px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    border-radius: 5px;
    background: rgba(255, 255, 255, 0.05);
    color: inherit;
    font: 600 12px/1 var(--ga-font-ui, system-ui, sans-serif);
  }
  .bar-seg {
    display: inline-flex;
    gap: 2px;
    padding: 2px;
    background: rgba(255, 255, 255, 0.05);
    border-radius: 5px;
  }
  .bar-seg button {
    height: 22px;
    padding: 0 8px;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: rgba(255, 255, 255, 0.65);
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
  }
  .bar-seg button.on {
    background: rgba(95, 201, 214, 0.22);
    color: #b7f6ff;
  }
  .status-pill {
    font-size: 11px;
    color: #9be7f2;
    background: rgba(95, 201, 214, 0.12);
    border: 1px solid rgba(95, 201, 214, 0.25);
    padding: 3px 8px;
    border-radius: 99px;
  }
  .spacer { flex: 1 1 auto; }
  .act-btn {
    height: 26px;
    padding: 0 10px;
    border: 1px solid rgba(255, 255, 255, 0.15);
    border-radius: 5px;
    background: rgba(255, 255, 255, 0.06);
    color: inherit;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
  }
  .act-btn:hover:not(:disabled) { background: rgba(255, 255, 255, 0.13); }
  .act-btn:disabled { opacity: 0.45; cursor: not-allowed; }
  .act-btn.primary {
    background: #2b7cf6;
    border-color: #4f96ff;
    color: #fff;
  }
  .creator-body {
    flex: 1 1 auto;
    min-height: 0;
    display: grid;
    grid-template-columns: 280px minmax(0, 1fr) 295px;
  }
  .c-rail {
    background: #0d1017;
    border-right: 1px solid rgba(255, 255, 255, 0.08);
    overflow-y: auto;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .c-rail.right {
    border-right: 0;
    border-left: 1px solid rgba(255, 255, 255, 0.08);
    padding: 0;
  }
  .tab-bar {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    background: #0a0d14;
  }
  .tab-bar button {
    height: 32px;
    border: 0;
    background: transparent;
    color: rgba(255, 255, 255, 0.58);
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    border-bottom: 2px solid transparent;
  }
  .tab-bar button.on {
    color: #fff;
    border-bottom-color: #5fc9d6;
  }
  .rail-scroll {
    flex: 1 1 auto;
    overflow-y: auto;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .card {
    background: rgba(255, 255, 255, 0.03);
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-radius: 7px;
    padding: 9px;
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .random-card {
    background: linear-gradient(155deg, rgba(95, 201, 214, 0.11), rgba(167, 139, 250, 0.07));
    border-color: rgba(95, 201, 214, 0.28);
  }
  .card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  .card-title {
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.08em;
    color: rgba(255, 255, 255, 0.6);
  }
  .card-sub {
    margin-top: 6px;
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 0.09em;
    color: rgba(255, 255, 255, 0.45);
  }
  .badge-count {
    font-size: 9px;
    font-weight: 700;
    padding: 1px 6px;
    border-radius: 99px;
    background: rgba(95, 201, 214, 0.2);
    color: #9ff0fa;
  }
  .c-select, .c-input {
    width: 100%;
    height: 26px;
    padding: 0 7px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    border-radius: 5px;
    background: #141925;
    color: #f3f0ea;
    font-size: 11px;
  }
  .seg-row {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 3px;
  }
  .seg-row button {
    height: 23px;
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 4px;
    background: rgba(0, 0, 0, 0.25);
    color: rgba(255, 255, 255, 0.68);
    font-size: 10px;
    font-weight: 600;
    cursor: pointer;
  }
  .seg-row button.on {
    background: rgba(95, 201, 214, 0.25);
    border-color: rgba(95, 201, 214, 0.55);
    color: #fff;
  }
  .roll-btn {
    height: 30px;
    border: 1px solid rgba(114, 215, 232, 0.6);
    border-radius: 6px;
    background: linear-gradient(135deg, #257a93, #5548b8);
    color: #fff;
    font-size: 12px;
    font-weight: 700;
    cursor: pointer;
  }
  .roll-btn:hover { filter: brightness(1.12); }
  .hint {
    margin: 0;
    font-size: 10px;
    line-height: 1.35;
    color: rgba(255, 255, 255, 0.52);
  }
  .chip-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .add-chip {
    padding: 4px 7px;
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 4px;
    background: rgba(255, 255, 255, 0.04);
    color: rgba(255, 255, 255, 0.84);
    font-size: 10.5px;
    font-weight: 600;
    cursor: pointer;
  }
  .add-chip:hover { background: rgba(255, 255, 255, 0.11); }
  .add-chip.lens {
    border-color: rgba(95, 201, 214, 0.32);
    background: rgba(95, 201, 214, 0.09);
    color: #bff6ff;
  }
  .add-chip.swarm {
    border-color: rgba(167, 139, 250, 0.35);
    background: rgba(167, 139, 250, 0.1);
    color: #ddd0ff;
  }
  .add-chip.on {
    border-color: #5fc9d6;
    background: rgba(95, 201, 214, 0.24);
    color: #fff;
  }
  .item-row {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 4px 6px;
    border-radius: 5px;
    border: 1px solid transparent;
    background: rgba(255, 255, 255, 0.02);
    cursor: pointer;
  }
  .item-row:hover { background: rgba(255, 255, 255, 0.06); }
  .item-row.selected {
    background: rgba(95, 201, 214, 0.16);
    border-color: rgba(95, 201, 214, 0.45);
  }
  .item-row.dim { opacity: 0.45; }
  .kind-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex: 0 0 auto;
    background: #8aa4ff;
  }
  .kind-dot.lens { background: #5fc9d6; box-shadow: 0 0 6px #5fc9d6; }
  .kind-dot.particles { background: #c084fc; }
  .kind-dot.media { background: #fbbf24; }
  .light-sw {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    flex: 0 0 auto;
  }
  .item-label, .item-pick {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 11px;
    font-weight: 600;
    background: transparent;
    border: 0;
    color: inherit;
    text-align: left;
    cursor: pointer;
    padding: 0;
  }
  .icon-btn {
    width: 20px;
    height: 20px;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: rgba(255, 255, 255, 0.6);
    font-size: 11px;
    cursor: pointer;
    padding: 0;
  }
  .icon-btn:hover { background: rgba(255, 255, 255, 0.12); color: #fff; }
  .icon-btn.locked { color: #ffd166; }
  .icon-btn.danger:hover { color: #ff7b7b; }
  .mini-btn {
    height: 20px;
    padding: 0 6px;
    border: 1px solid rgba(255, 255, 255, 0.15);
    border-radius: 4px;
    background: rgba(255, 255, 255, 0.06);
    color: inherit;
    font-size: 10px;
    font-weight: 600;
    cursor: pointer;
  }
  .f-row {
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 10.5px;
    color: rgba(255, 255, 255, 0.65);
  }
  .s-row {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 10.5px;
    color: rgba(255, 255, 255, 0.72);
  }
  .s-row span {
    display: flex;
    justify-content: space-between;
  }
  .s-row b {
    font-family: var(--ga-font-mono, ui-monospace, monospace);
    font-weight: 600;
    color: #fff;
  }
  .s-row input[type='range'] { width: 100%; accent-color: #5fc9d6; }
  .color-row {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 10.5px;
    color: rgba(255, 255, 255, 0.72);
  }
  .chk-row {
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: 11px;
    cursor: pointer;
  }
  .c-viewport {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    background: #05070b;
  }
  .vp-stage {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
    overflow: hidden;
    cursor: grab;
  }
  .vp-stage:active { cursor: grabbing; }
  .monitor-wrap {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
  }
  .monitor-wrap :global(*) {
    max-width: 100%;
    max-height: 100%;
  }
  .vp-overlay {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    z-index: 4;
  }
  .grid line {
    stroke: rgba(255, 255, 255, 0.08);
    stroke-width: 1;
  }
  .grid line.ax { stroke: rgba(255, 96, 96, 0.35); }
  .grid line.az { stroke: rgba(96, 165, 255, 0.35); }
  .handle { cursor: move; }
  .handle text {
    fill: rgba(255, 255, 255, 0.78);
    font-size: 10.5px;
    font-weight: 600;
    paint-order: stroke;
    stroke: rgba(0, 0, 0, 0.8);
    stroke-width: 3px;
    user-select: none;
  }
  .item-h .ring {
    fill: rgba(95, 201, 214, 0.14);
    stroke: rgba(255, 255, 255, 0.55);
    stroke-width: 1.5;
  }
  .item-h.lens .ring {
    stroke: #5fc9d6;
    stroke-dasharray: 4 2;
  }
  .item-h.sel .ring {
    fill: rgba(95, 201, 214, 0.3);
    stroke: #9ff4ff;
    stroke-width: 2.2;
  }
  .item-h .core { fill: #fff; }
  .item-h .drop {
    stroke: rgba(255, 255, 255, 0.22);
    stroke-dasharray: 3 3;
    stroke-width: 1;
  }
  .light-h .ring {
    fill: transparent;
    stroke: var(--col);
    stroke-width: 1.5;
  }
  .light-h .core { fill: var(--col); }
  .light-h.sel .ring { stroke-width: 2.5; }
  .compile-warn {
    position: absolute;
    left: 14px;
    bottom: 14px;
    z-index: 6;
    padding: 6px 10px;
    border-radius: 5px;
    background: rgba(180, 45, 45, 0.9);
    color: #fff;
    font-size: 11px;
  }
  .c-hud {
    flex: 0 0 28px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 12px;
    background: #0b0e15;
    border-top: 1px solid rgba(255, 255, 255, 0.08);
    font-size: 10.5px;
    color: rgba(255, 255, 255, 0.55);
  }
  .mono {
    font-family: var(--ga-font-mono, ui-monospace, monospace);
    color: rgba(255, 255, 255, 0.78);
  }
</style>
