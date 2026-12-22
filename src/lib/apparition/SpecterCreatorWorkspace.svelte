<!--
  3D Specter Creator: 3D-first visual Specter studio powered live by the
  Apparition native Metal engine. Supports multiple independent Optical Lenses,
  20 procedural 3D forms, Boolean SDF sculptures, 4M-particle GPU Particle
  Fields, Zero-G Goo, XPBD Cloth, MLS-MPM Liquid Pours, Stage Surfaces,
  direct `.glb/.gltf/.obj/.fbx` Model & `.ply/.splat` Gaussian Splat loading,
  real item-to-item physics interactions, per-parameter Publish checkboxes,
  and Random Mode with per-item Locks.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import Monitor from './studio/Monitor.svelte';
  import { compileGraph } from './compiler';
  import { autoControls } from './studio/autoControls';
  import { apparitionParams } from './scene';
  import { installBundle, openStudio, playSystem, takenIds } from './actions';
  import { freeId } from './generator';
  import { availableMedia } from './studio/mediaSources';
  import type { ApparitionGraph } from './studio/graph';
  import {
    creatorAssetRef,
    creatorAssets,
    loadCreatorModelFile,
    loadCreatorSplatFile,
    type CreatorAsset,
  } from './creatorAssets';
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
    CREATOR_INTERACTION_OPTIONS,
    CREATOR_MATERIAL_OPTIONS,
    CREATOR_MOTION_OPTIONS,
    CREATOR_RANDOM_STYLES,
    CREATOR_STARTER_PRESETS,
    compileCreatorToGraph,
    countPublishedControls,
    createClothItem,
    createFormItem,
    createGooItem,
    createLensItem,
    createLiquidItem,
    createMediaItem,
    createParticlesItem,
    createSdfItem,
    createStarterCreatorScene,
    createSurfaceItem,
    randomizeCreatorScene,
    type CreatorArtMedium,
    type CreatorClothItem,
    type CreatorFormItem,
    type CreatorFormType,
    type CreatorGooItem,
    type CreatorInteractionMode,
    type CreatorItem,
    type CreatorLensItem,
    type CreatorLiquidItem,
    type CreatorMaterialPreset,
    type CreatorMediaItem,
    type CreatorMotionType,
    type CreatorParticlesItem,
    type CreatorRandomIntensity,
    type CreatorRandomStyle,
    type CreatorScene,
    type CreatorSdfItem,
    type CreatorSurfaceItem,
  } from './specterCreator';

  interface Props {
    initialScene?: CreatorScene;
    onOpenInNodes?: (graph: ApparitionGraph) => void;
    onPlayOnLayer?: (savedId: string, label: string) => void;
    onAddToStage?: (shaderId: string, label: string) => void;
    onBackToStage?: () => void;
    onClose?: () => void;
  }
  let { initialScene, onOpenInNodes, onPlayOnLayer, onAddToStage, onBackToStage, onClose }: Props = $props();

  let scene = $state<CreatorScene>(
    untrack(() => (initialScene ? JSON.parse(JSON.stringify(initialScene)) : createStarterCreatorScene())),
  );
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
  let previewHd = $state(true);
  let addFormPick = $state<CreatorFormType>('attractor');

  let saving = $state(false);
  let loadingAsset = $state(false);
  let statusMsg = $state('');
  let latestThumb: (() => string) | null = null;
  let vpEl: HTMLDivElement | undefined = $state();
  let modelInputEl: HTMLInputElement | undefined = $state();
  let splatInputEl: HTMLInputElement | undefined = $state();
  let vpWidth = $state(1280);
  let vpHeight = $state(720);

  const mediaPool = $derived(availableMedia());
  const selectedItem = $derived(
    scene.items.find((it) => it.id === selectedItemId) ?? scene.items[0] ?? null,
  );
  const selectedLight = $derived(
    scene.lights.find((l) => l.id === selectedLightId) ?? scene.lights[0] ?? null,
  );
  const publishedCount = $derived(countPublishedControls(scene));
  const otherItems = $derived(scene.items.filter((it) => it.enabled && it.id !== selectedItem?.id));

  // Compile CreatorScene -> ApparitionGraph -> native Metal scene JSON live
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

  // ── Item & Publish Checkbox mutations ──────────────────────────────────
  function patchItem(id: string, patch: Record<string, unknown>) {
    scene = {
      ...scene,
      items: scene.items.map((it) => (it.id === id ? ({ ...it, ...patch } as CreatorItem) : it)),
    };
  }

  function togglePublishItem(item: CreatorItem, key: string) {
    const next = { ...(item.published ?? {}), [key]: !item.published?.[key] };
    patchItem(item.id, { published: next });
  }

  function togglePublishGlobal(key: string) {
    scene = {
      ...scene,
      publishedGlobal: { ...(scene.publishedGlobal ?? {}), [key]: !scene.publishedGlobal?.[key] },
    };
  }

  function selectCreated(item: CreatorItem) {
    scene = { ...scene, items: [...scene.items, item] };
    selectedItemId = item.id;
    selectedTarget = 'item';
    inspectorTab = 'item';
  }

  function addOpticalLens(style: OpticalLensStyle) {
    const existingLenses = scene.items.filter((i) => i.kind === 'lens').length;
    const offset = existingLenses === 0 ? 0 : (existingLenses % 2 === 1 ? 1 : -1) * (0.95 * Math.ceil(existingLenses / 2));
    selectCreated(createLensItem(style, { position: [Number(offset.toFixed(2)), 0, 0.35] }));
  }

  function addForm(formType: CreatorFormType) {
    selectCreated(createFormItem(formType));
  }

  function addSdf() {
    selectCreated(createSdfItem());
  }

  function addParticles(engine: 'field' | 'swarm') {
    selectCreated(createParticlesItem({ engine }));
  }

  function addGoo() {
    selectCreated(createGooItem());
  }

  function addCloth() {
    selectCreated(createClothItem());
  }

  function addLiquid() {
    selectCreated(createLiquidItem());
  }

  function addSurface(shape: 'plane' | 'cube' | 'sphere') {
    selectCreated(createSurfaceItem(shape));
  }

  function addMedia(mediaKind: 'model' | 'splat' | 'svg' | 'text', source = '', label?: string) {
    selectCreated(createMediaItem({ mediaKind, source, ...(label ? { label } : {}) }));
  }

  function addAssetFromRegistry(asset: CreatorAsset) {
    addMedia(asset.kind, creatorAssetRef(asset), asset.name);
    statusMsg = `Added ${asset.name}`;
  }

  async function onModelFilePicked(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    loadingAsset = true;
    statusMsg = `Loading 3D model "${file.name}"…`;
    try {
      const asset = await loadCreatorModelFile(file);
      addAssetFromRegistry(asset);
      statusMsg = `Loaded 3D model "${asset.name}" into Ghost Forge`;
    } catch (err) {
      statusMsg = err instanceof Error ? err.message : String(err);
    } finally {
      loadingAsset = false;
    }
  }

  function onSplatFilePicked(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      const asset = loadCreatorSplatFile(file);
      addAssetFromRegistry(asset);
      statusMsg = `Loaded Gaussian Splat "${asset.name}"`;
    } catch (err) {
      statusMsg = err instanceof Error ? err.message : String(err);
    }
  }

  function duplicateItem(item: CreatorItem) {
    const copy: CreatorItem = JSON.parse(JSON.stringify(item));
    copy.id = `${item.kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    copy.label = `${item.label} Copy`;
    copy.locked = false;
    copy.position = [Number((item.position[0] + 0.9).toFixed(2)), item.position[1], item.position[2]];
    selectCreated(copy);
  }

  function deleteItem(id: string) {
    const next = scene.items.filter((it) => it.id !== id);
    scene = { ...scene, items: next };
    if (selectedItemId === id) selectedItemId = next[0]?.id ?? null;
  }

  function loadStarterPreset(presetId: string) {
    const found = CREATOR_STARTER_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    rollHistory = [...rollHistory.slice(-14), JSON.parse(JSON.stringify(scene))];
    scene = found.make();
    selectedItemId = scene.items[0]?.id ?? null;
    selectedTarget = 'item';
    statusMsg = `Loaded preset "${found.label}"`;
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
    const lensCount = next.items.filter((i) => i.kind === 'lens').length;
    statusMsg = `Rolled "${next.name}" (${next.items.length} items · ${lensCount} lens${lensCount === 1 ? '' : 'es'})`;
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

  // ── Save & Install into Specters Library ───────────────────────────────
  async function saveSpecter(dest: 'library' | 'layer' | 'stage' = 'library') {
    if (saving) return;
    saving = true;
    statusMsg = 'Compiling & installing Specter…';
    try {
      const id = freeId(scene.name || 'custom-specter', takenIds());
      const graphWithControls = autoControls({
        ...compiledGraph,
        id,
        label: scene.name.trim() || 'Custom Specter',
        creatorScene: JSON.parse(JSON.stringify(scene)),
      });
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
      const label = graphWithControls.label;
      statusMsg = `Saved "${label}" (${compiled.bundle?.manifest.controls.length ?? 0} live controls)`;
      if (dest === 'stage' && onAddToStage) {
        onAddToStage(`apparition:${savedId}`, label);
      } else if (dest === 'layer') {
        if (onPlayOnLayer) onPlayOnLayer(savedId, label);
        else {
          playSystem(savedId, label, { newLayer: true });
          onClose?.();
        }
      }
    } catch (err) {
      statusMsg = err instanceof Error ? err.message : String(err);
    } finally {
      saving = false;
    }
  }

  function openInNodeEditor() {
    const g = autoControls(compiledGraph);
    if (onOpenInNodes) {
      onOpenInNodes(g);
    } else {
      onClose?.();
      openStudio(g);
    }
  }

  const rgbToHex = (rgb: [number, number, number]) =>
    '#' + rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
  const hexToRgb = (hex: string): [number, number, number] => {
    const h = hex.replace('#', '');
    return [parseInt(h.slice(0, 2), 16) || 255, parseInt(h.slice(2, 4), 16) || 255, parseInt(h.slice(4, 6), 16) || 255];
  };
  const interactionTag = (it: CreatorItem) =>
    it.interaction === 'repel' ? '⇄' : it.interaction === 'surface' ? '⤓' : it.interaction === 'collide' ? '◈' : it.interaction === 'attract' ? '◎' : '';
</script>

<input
  bind:this={modelInputEl}
  type="file"
  accept=".glb,.gltf,.obj,.fbx"
  style="display:none"
  onchange={onModelFilePicked}
/>
<input
  bind:this={splatInputEl}
  type="file"
  accept=".ply,.splat"
  style="display:none"
  onchange={onSplatFilePicked}
/>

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
    <select
      class="preset-select"
      aria-label="Load starter preset"
      value=""
      onchange={(e) => { loadStarterPreset(e.currentTarget.value); e.currentTarget.value = ''; }}
    >
      <option value="" disabled>Starter Presets…</option>
      {#each CREATOR_STARTER_PRESETS as pr (pr.id)}
        <option value={pr.id}>{pr.label}</option>
      {/each}
    </select>
    <div class="bar-seg" role="group" aria-label="Viewport guides">
      <button class:on={showGrid} onclick={() => (showGrid = !showGrid)} title="Toggle 3D floor grid">
        <svg class="ga-ic" viewBox="0 0 24 24"><path d="M3 15l9-5 9 5-9 5-9-5z"/><path d="M7.5 12.5l9 5M16.5 12.5l-9 5"/></svg>
        Grid
      </button>
      <button class:on={showHandles} onclick={() => (showHandles = !showHandles)} title="Toggle draggable 3D handles">
        <svg class="ga-ic" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 3v5M12 16v5M3 12h5M16 12h5"/></svg>
        Handles
      </button>
    </div>
    <div class="bar-seg" role="group" aria-label="Preview resolution">
      <button class:on={previewHd} onclick={() => (previewHd = true)} title="Crisp 1280×720 HD preview">HD</button>
      <button class:on={!previewHd} onclick={() => (previewHd = false)} title="Fast 640×360 preview">360p</button>
    </div>
    <span
      class="pub-pill"
      title="Check the box beside any parameter in the Inspector to expose it as a live VJ / Mapping slider on the saved Specter"
    >
      <svg class="ga-ic" viewBox="0 0 24 24"><path d="M5 12.5l4.2 4.2L19 7"/></svg>
      {publishedCount}/64
    </span>
    {#if statusMsg}
      <span class="status-pill" title={statusMsg}>{statusMsg}</span>
    {/if}
    <span class="spacer"></span>
    <button class="act-btn" onclick={openInNodeEditor} title="Switch to Node Graph to inspect or wire this exact Specter">
      <svg class="ga-ic" viewBox="0 0 24 24"><circle cx="5" cy="7" r="2.5"/><circle cx="19" cy="12" r="2.5"/><circle cx="5" cy="17" r="2.5"/><path d="M7.5 7h4c2 0 2.5 5 5 5M7.5 17h4c2 0 2.5-5 5-5"/></svg>
      Nodes
    </button>
    <button class="act-btn" disabled={saving || !compiledResult.bundle} onclick={() => void saveSpecter('library')} title="Save Specter to library">
      <svg class="ga-ic" viewBox="0 0 24 24"><path d="M5 4h11l3 3v13H5V4z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/></svg>
      {saving ? 'Saving…' : 'Save'}
    </button>
    <button class="act-btn primary" disabled={saving || !compiledResult.bundle} onclick={() => void saveSpecter('layer')} title="Save Specter and create a new Mapping layer">
      <svg class="ga-ic" viewBox="0 0 24 24"><path d="M12 4l8 4.5-8 4.5-8-4.5L12 4z"/><path d="M4 13l8 4.5 8-4.5"/><path d="M4 17l8 4.5 8-4.5"/></svg>
      Save &amp; Layer
    </button>
    {#if onAddToStage}
      <button class="act-btn primary" disabled={saving || !compiledResult.bundle} onclick={() => void saveSpecter('stage')}>
        Save &amp; Stage
      </button>
    {/if}
    {#if onBackToStage}
      <button class="act-btn" onclick={onBackToStage}>Stage</button>
    {/if}
  </div>

  <div class="creator-body">
    <!-- LEFT RAIL: Random Mode + Full Creative Add Palette + Scene Outliner -->
    <aside class="c-rail left">
      <section class="card random-card">
        <div class="card-head">
          <span class="card-title">
            <svg class="ga-ic" viewBox="0 0 24 24"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z"/></svg>
            RANDOM MODE
          </span>
          {#if rollHistory.length > 0}
            <button class="mini-btn" onclick={undoRoll} title="Step back to previous random roll">
              <svg class="ga-ic" viewBox="0 0 24 24"><path d="M9 14L4 9l5-5"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>
              Prev
            </button>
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
          <svg class="ga-ic" viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="9" cy="9" r="1" fill="currentColor"/><circle cx="15" cy="9" r="1" fill="currentColor"/><circle cx="12" cy="12" r="1" fill="currentColor"/><circle cx="9" cy="15" r="1" fill="currentColor"/><circle cx="15" cy="15" r="1" fill="currentColor"/></svg>
          Roll New Specter
        </button>
        <p class="hint">Lock any item below to preserve it across random rolls.</p>
      </section>

      <section class="card">
        <div class="card-head">
          <span class="card-title">
            <svg class="ga-ic" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><ellipse cx="12" cy="12" rx="3.5" ry="8"/></svg>
            OPTICAL LENSES
          </span>
          <span class="badge-count">Multi</span>
        </div>
        <div class="chip-grid">
          {#each OPTICAL_LENS_STYLES as st (st.value)}
            <button class="add-chip" onclick={() => addOpticalLens(st.value)}>+ {st.label}</button>
          {/each}
        </div>
      </section>

      <section class="card">
        <div class="card-head">
          <span class="card-title">
            <svg class="ga-ic" viewBox="0 0 24 24"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/></svg>
            3D MODELS, SPLATS &amp; TEXT
          </span>
        </div>
        <div class="chip-grid">
          <button class="add-chip accent" disabled={loadingAsset} onclick={() => modelInputEl?.click()}>
            <svg class="ga-ic" viewBox="0 0 24 24"><path d="M12 15V4M8 8l4-4 4 4"/><path d="M4 17v2a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-2"/></svg>
            {loadingAsset ? 'Loading…' : 'Load 3D Model…'}
          </button>
          <button class="add-chip accent" onclick={() => splatInputEl?.click()}>
            <svg class="ga-ic" viewBox="0 0 24 24"><circle cx="12" cy="12" r="2"/><circle cx="7" cy="8" r="1.2"/><circle cx="17" cy="9" r="1.4"/><circle cx="8" cy="16" r="1.4"/><circle cx="16.5" cy="16" r="1.1"/></svg>
            Load Splat…
          </button>
          <button class="add-chip" onclick={() => addMedia('text')}>+ 3D Text</button>
        </div>
        {#if $creatorAssets.length > 0 || mediaPool.length > 0}
          <div class="chip-grid" style="margin-top:2px;">
            {#each $creatorAssets.slice(0, 4) as a (a.id)}
              <button class="add-chip" onclick={() => addAssetFromRegistry(a)} title="Reuse loaded {a.kind}">
                + {a.name}
              </button>
            {/each}
            {#each mediaPool.slice(0, 3) as m (m.source)}
              <button class="add-chip" onclick={() => addMedia(m.kind, m.source, m.source)} title="Use project {m.kind} layer">
                + Layer: {m.source}
              </button>
            {/each}
          </div>
        {/if}
      </section>

      <section class="card">
        <div class="card-head">
          <span class="card-title">
            <svg class="ga-ic" viewBox="0 0 24 24"><polygon points="12 3 21 8.5 21 15.5 12 21 3 15.5 3 8.5 12 3"/><circle cx="12" cy="12" r="2.5"/></svg>
            PROCEDURAL FORMS (20)
          </span>
        </div>
        <div class="add-form-row">
          <select class="c-select" bind:value={addFormPick} aria-label="Pick procedural form">
            {#each CREATOR_FORM_OPTIONS as f (f.value)}
              <option value={f.value}>{f.label} ({f.category})</option>
            {/each}
          </select>
          <button class="add-chip accent" onclick={() => addForm(addFormPick)}>+ Add</button>
        </div>
        <div class="chip-grid">
          {#each CREATOR_FORM_OPTIONS.slice(0, 6) as f (f.value)}
            <button class="add-chip" onclick={() => addForm(f.value)}>+ {f.label}</button>
          {/each}
        </div>
      </section>

      <section class="card">
        <div class="card-head">
          <span class="card-title">
            <svg class="ga-ic" viewBox="0 0 24 24"><path d="M3 12c2.5-4 5.5-4 8 0s5.5 4 10 0"/><path d="M3 17c2.5-3 5.5-3 8 0s5.5 3 10 0" opacity=".55"/></svg>
            PHYSICS, MATTER &amp; SURFACES
          </span>
        </div>
        <div class="chip-grid">
          <button class="add-chip" onclick={() => addParticles('field')}>+ 4M Particle Field</button>
          <button class="add-chip" onclick={() => addParticles('swarm')}>+ Dust Swarm</button>
          <button class="add-chip" onclick={addSdf}>+ Boolean SDF</button>
          <button class="add-chip" onclick={addGoo}>+ Zero-G Goo</button>
          <button class="add-chip" onclick={addCloth}>+ XPBD Cloth</button>
          <button class="add-chip" onclick={addLiquid}>+ Liquid Pour</button>
          <button class="add-chip" onclick={() => addSurface('plane')}>+ Mirror Floor</button>
          <button class="add-chip" onclick={() => addSurface('cube')}>+ Plinth</button>
          <button class="add-chip" onclick={() => addSurface('sphere')}>+ Mirror Orb</button>
        </div>
      </section>

      <section class="card outliner">
        <div class="card-head">
          <span class="card-title">
            <svg class="ga-ic" viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h10"/></svg>
            SCENE ITEMS ({scene.items.length})
          </span>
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
            <svg class="ga-ic kind-ic" viewBox="0 0 24 24">
              {#if item.kind === 'lens'}
                <circle cx="12" cy="12" r="8"/><ellipse cx="12" cy="12" rx="3.2" ry="8"/>
              {:else if item.kind === 'particles'}
                <circle cx="12" cy="12" r="2"/><circle cx="6.5" cy="8" r="1.3"/><circle cx="17.5" cy="9" r="1.3"/><circle cx="8" cy="17" r="1.3"/><circle cx="16.5" cy="16.5" r="1.2"/>
              {:else if item.kind === 'media'}
                <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z"/>
              {:else if item.kind === 'goo' || item.kind === 'liquid' || item.kind === 'cloth'}
                <path d="M3 13c3-4 6-4 9 0s6 4 9 0"/>
              {:else}
                <polygon points="12 4 20 8.5 20 15.5 12 20 4 15.5 4 8.5"/>
              {/if}
            </svg>
            <span class="item-label">{item.label}</span>
            {#if interactionTag(item)}
              <span class="int-tag" title="Interaction: {item.interaction}">{interactionTag(item)}</span>
            {/if}
            <button
              class="icon-btn"
              class:locked={item.locked}
              title={item.locked ? 'Locked (kept in Random Mode)' : 'Lock for Random Mode'}
              onclick={(e) => { e.stopPropagation(); patchItem(item.id, { locked: !item.locked }); }}
            >
              <svg class="ga-ic" viewBox="0 0 24 24">
                {#if item.locked}
                  <rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>
                {:else}
                  <rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.6-1.7"/>
                {/if}
              </svg>
            </button>
            <button
              class="icon-btn"
              title={item.enabled ? 'Hide item' : 'Show item'}
              onclick={(e) => { e.stopPropagation(); patchItem(item.id, { enabled: !item.enabled }); }}
            >
              <svg class="ga-ic" viewBox="0 0 24 24">
                {#if item.enabled}
                  <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z"/><circle cx="12" cy="12" r="2.8"/>
                {:else}
                  <path d="M3 3l18 18M10.6 10.6a2.5 2.5 0 0 0 2.8 2.8M6.5 6.8C4.3 8.3 2.5 12 2.5 12s3.5 6 9.5 6c1.8 0 3.4-.5 4.8-1.3M14.5 6.4c3.5.9 7 5.6 7 5.6s-1.2 2.1-3.2 3.8"/>
                {/if}
              </svg>
            </button>
            <button
              class="icon-btn"
              title="Duplicate item"
              onclick={(e) => { e.stopPropagation(); duplicateItem(item); }}
            >
              <svg class="ga-ic" viewBox="0 0 24 24"><rect x="8" y="8" width="11" height="11" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>
            </button>
            <button
              class="icon-btn danger"
              title="Remove item"
              onclick={(e) => { e.stopPropagation(); deleteItem(item.id); }}
            >
              <svg class="ga-ic" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>
            </button>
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
            chromeless
            width={previewHd ? 1280 : 640}
            height={previewHd ? 720 : 360}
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
                    <text x={p.x + 14} y={p.y + 4}>{item.label}{item.locked ? ' · locked' : ''}</text>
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
        <span>Drag background: Orbit camera · Scroll: Zoom · Drag any 3D handle to move in space · Check ✓ on any param to expose it on the saved Specter</span>
        <span class="mono">{scene.camera.lens}mm · f/{scene.camera.fStop.toFixed(1)} · {scene.camera.distance.toFixed(1)}m</span>
      </footer>
    </main>

    <!-- RIGHT RAIL: Contextual Inspector with Per-Param [✓] Publish Checkboxes -->
    <aside class="c-rail right">
      <div class="tab-bar">
        <button class:on={inspectorTab === 'item'} onclick={() => (inspectorTab = 'item')}>Item</button>
        <button class:on={inspectorTab === 'lighting'} onclick={() => (inspectorTab = 'lighting')}>Light &amp; World</button>
        <button class:on={inspectorTab === 'camera'} onclick={() => (inspectorTab = 'camera')}>Camera</button>
      </div>

      <div class="rail-scroll">
        {#if inspectorTab === 'item' && selectedItem}
          {#snippet pubBox(key: string)}
            <input
              type="checkbox"
              class="pub-chk"
              checked={!!selectedItem.published?.[key]}
              onchange={() => togglePublishItem(selectedItem, key)}
              title="Expose on final Specter Layer Panel"
            />
          {/snippet}

          <section class="card">
            <div class="card-head">
              <span class="card-title">{selectedItem.kind === 'lens' ? 'OPTICAL LENS' : selectedItem.kind.toUpperCase()}</span>
              <span class="pub-legend">✓ = Publish</span>
              <button class="mini-btn" onclick={() => focusOnItem(selectedItem)}>Focus</button>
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
                <span>Optical Cut / Style</span>
                <select class="c-select" value={lens.style} onchange={(e) => patchItem(lens.id, { style: e.currentTarget.value })}>
                  {#each OPTICAL_LENS_STYLES as st (st.value)}
                    <option value={st.value}>{st.label}</option>
                  {/each}
                </select>
              </label>
              <div class="s-row"><span>{@render pubBox('radius')} Radius <b>{lens.radius.toFixed(2)}</b></span><input type="range" min="0.25" max="1.35" step="0.01" value={lens.radius} oninput={(e) => patchItem(lens.id, { radius: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>{@render pubBox('thickness')} Thickness <b>{lens.thickness.toFixed(2)}</b></span><input type="range" min="0.35" max="2.0" step="0.02" value={lens.thickness} oninput={(e) => patchItem(lens.id, { thickness: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>{@render pubBox('warp')} Surface Warp <b>{Math.round(lens.warp * 100)}%</b></span><input type="range" min="0" max="1" step="0.01" value={lens.warp} oninput={(e) => patchItem(lens.id, { warp: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>{@render pubBox('warpFreq')} Warp Detail <b>{lens.warpFreq.toFixed(1)}</b></span><input type="range" min="0.5" max="6" step="0.1" value={lens.warpFreq} oninput={(e) => patchItem(lens.id, { warpFreq: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>{@render pubBox('warpSpeed')} Warp Speed <b>{lens.warpSpeed.toFixed(2)}</b></span><input type="range" min="0" max="2.5" step="0.05" value={lens.warpSpeed} oninput={(e) => patchItem(lens.id, { warpSpeed: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>{@render pubBox('erode')} Hammered Relief <b>{Math.round(lens.erode * 100)}%</b></span><input type="range" min="0" max="0.45" step="0.01" value={lens.erode} oninput={(e) => patchItem(lens.id, { erode: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>{@render pubBox('spin')} Spin <b>{lens.spin.toFixed(2)}</b></span><input type="range" min="-3" max="3" step="0.05" value={lens.spin} oninput={(e) => patchItem(lens.id, { spin: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>{@render pubBox('ior')} Refraction (IOR) <b>{lens.ior.toFixed(2)}</b></span><input type="range" min="1.04" max="2.25" step="0.01" value={lens.ior} oninput={(e) => patchItem(lens.id, { ior: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>{@render pubBox('dispersion')} Prism Rainbow <b>{lens.dispersion.toFixed(3)}</b></span><input type="range" min="0" max="0.12" step="0.002" value={lens.dispersion} oninput={(e) => patchItem(lens.id, { dispersion: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>{@render pubBox('frost')} Frost <b>{Math.round(lens.frost * 100)}%</b></span><input type="range" min="0" max="0.55" step="0.01" value={lens.frost} oninput={(e) => patchItem(lens.id, { frost: Number(e.currentTarget.value) })} /></div>
              <div class="color-row">
                {@render pubBox('tint')}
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
                <span>Material &amp; Finish</span>
                <select class="c-select" value={form.material} onchange={(e) => patchItem(form.id, { material: e.currentTarget.value as CreatorMaterialPreset })}>
                  {#each CREATOR_MATERIAL_OPTIONS as opt (opt.value)}
                    <option value={opt.value}>{opt.label}</option>
                  {/each}
                </select>
              </label>
              <div class="color-row">
                {@render pubBox('color')}
                <span>Base Color</span>
                <input type="color" value={rgbToHex(form.color)} oninput={(e) => patchItem(form.id, { color: hexToRgb(e.currentTarget.value) })} />
              </div>
              <div class="s-row"><span>{@render pubBox('glow')} Glow <b>{form.glow.toFixed(1)}</b></span><input type="range" min="0" max="8" step="0.1" value={form.glow} oninput={(e) => patchItem(form.id, { glow: Number(e.currentTarget.value) })} /></div>
              <label class="f-row">
                <span>Motion / Deform</span>
                <select class="c-select" value={form.motion} onchange={(e) => patchItem(form.id, { motion: e.currentTarget.value as CreatorMotionType })}>
                  {#each CREATOR_MOTION_OPTIONS as opt (opt.value)}
                    <option value={opt.value}>{opt.label}</option>
                  {/each}
                </select>
              </label>
              {#if form.motion !== 'none'}
                <div class="s-row"><span>{@render pubBox('motionAmount')} Motion Amount <b>{form.motionAmount.toFixed(2)}</b></span><input type="range" min="0.01" max="0.6" step="0.01" value={form.motionAmount} oninput={(e) => patchItem(form.id, { motionAmount: Number(e.currentTarget.value) })} /></div>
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
            {:else if selectedItem.kind === 'sdf'}
              {@const sdf = selectedItem as CreatorSdfItem}
              <label class="f-row">
                <span>SDF Primitive</span>
                <select class="c-select" value={sdf.sdfKind} onchange={(e) => patchItem(sdf.id, { sdfKind: e.currentTarget.value })}>
                  <option value="gyroid">Gyroid Lattice</option>
                  <option value="sphere">Sphere</option>
                  <option value="torus">Torus</option>
                  <option value="box">Rounded Box</option>
                  <option value="pillars">Fluted Pillars</option>
                </select>
              </label>
              <label class="f-row">
                <span>Domain Warp</span>
                <select class="c-select" value={sdf.warpKind} onchange={(e) => patchItem(sdf.id, { warpKind: e.currentTarget.value })}>
                  <option value="none">None</option>
                  <option value="twist">Twist</option>
                  <option value="kaleidoscope">Polar Kaleidoscope</option>
                  <option value="curl">3D Curl</option>
                  <option value="ripple">Ripple</option>
                  <option value="mirror">Quad Mirror</option>
                </select>
              </label>
              <div class="s-row"><span>{@render pubBox('warpAmount')} Warp Amount <b>{sdf.warpAmount.toFixed(2)}</b></span><input type="range" min="0" max="2" step="0.02" value={sdf.warpAmount} oninput={(e) => patchItem(sdf.id, { warpAmount: Number(e.currentTarget.value) })} /></div>
              <label class="f-row">
                <span>Mesh Output</span>
                <select class="c-select" value={sdf.outputMode} onchange={(e) => patchItem(sdf.id, { outputMode: e.currentTarget.value })}>
                  <option value="surface">Solid Lit Mesh</option>
                  <option value="scatter">Crystalline Shards Scatter</option>
                </select>
              </label>
              <label class="f-row">
                <span>Material</span>
                <select class="c-select" value={sdf.material} onchange={(e) => patchItem(sdf.id, { material: e.currentTarget.value })}>
                  {#each CREATOR_MATERIAL_OPTIONS as opt (opt.value)}
                    <option value={opt.value}>{opt.label}</option>
                  {/each}
                </select>
              </label>
              <div class="color-row">{@render pubBox('color')}<span>Color</span><input type="color" value={rgbToHex(sdf.color)} oninput={(e) => patchItem(sdf.id, { color: hexToRgb(e.currentTarget.value) })} /></div>
            {:else if selectedItem.kind === 'particles'}
              {@const pt = selectedItem as CreatorParticlesItem}
              <label class="f-row">
                <span>Particle Engine</span>
                <select class="c-select" value={pt.engine} onchange={(e) => patchItem(pt.id, { engine: e.currentTarget.value })}>
                  <option value="field">4M GPU Particle Field (Boids / Spheres / Plexus)</option>
                  <option value="swarm">Volumetric Dust Swarm</option>
                </select>
              </label>
              {#if pt.engine === 'field'}
                <label class="f-row">
                  <span>Emitter Shape</span>
                  <select class="c-select" value={pt.emitterShape ?? 'knot'} onchange={(e) => patchItem(pt.id, { emitterShape: e.currentTarget.value })}>
                    <option value="knot">Torus Knot</option>
                    <option value="ball">Ball</option>
                    <option value="ring">Ring</option>
                    <option value="gyroid">Gyroid</option>
                    <option value="cloud">Billowing Cloud</option>
                    <option value="shell">Sphere Shell</option>
                    <option value="funnel">Funnel</option>
                  </select>
                </label>
                <label class="f-row">
                  <span>Physics Force</span>
                  <select class="c-select" value={pt.forceMode ?? 'flock'} onchange={(e) => patchItem(pt.id, { forceMode: e.currentTarget.value })}>
                    <option value="flock">400k Boids Flock</option>
                    <option value="flow">Loop-Safe Curl Flow</option>
                    <option value="swirl">Vortex Swirl</option>
                    <option value="fluid">SPH Fluid-Lite</option>
                    <option value="gravity">Gravity &amp; Floor Bounce</option>
                    <option value="atoms">Atomic Orbital Shells</option>
                  </select>
                </label>
                <label class="f-row">
                  <span>Render Style</span>
                  <select class="c-select" value={pt.renderMode ?? 'spheres'} onchange={(e) => patchItem(pt.id, { renderMode: e.currentTarget.value })}>
                    <option value="spheres">Ray-Traced Spheres</option>
                    <option value="grains">Lit Cloud Grains</option>
                    <option value="connectors">Plexus Connectors</option>
                    <option value="wires">Glowing Wireframes</option>
                    <option value="puffs">Volumetric Puffs</option>
                  </select>
                </label>
              {/if}
              <div class="s-row"><span>{@render pubBox('count')} Count <b>{Math.round(pt.count / 1000)}k</b></span><input type="range" min="10000" max="800000" step="10000" value={pt.count} oninput={(e) => patchItem(pt.id, { count: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Spread <b>{pt.spread.toFixed(1)}m</b></span><input type="range" min="0.8" max="7" step="0.1" value={pt.spread} oninput={(e) => patchItem(pt.id, { spread: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>{@render pubBox('flow')} Flow Speed <b>{pt.flow.toFixed(2)}</b></span><input type="range" min="0.05" max="2.5" step="0.05" value={pt.flow} oninput={(e) => patchItem(pt.id, { flow: Number(e.currentTarget.value) })} /></div>
              <div class="color-row">{@render pubBox('color')}<span>Tint</span><input type="color" value={rgbToHex(pt.color)} oninput={(e) => patchItem(pt.id, { color: hexToRgb(e.currentTarget.value) })} /></div>
            {:else if selectedItem.kind === 'goo'}
              {@const g = selectedItem as CreatorGooItem}
              <label class="f-row">
                <span>Goo Finish</span>
                <select class="c-select" value={g.finish} onchange={(e) => patchItem(g.id, { finish: e.currentTarget.value })}>
                  <option value="iridescent">Iridescent</option>
                  <option value="chrome">Chrome</option>
                  <option value="glass">Glass</option>
                  <option value="gloss">Gloss Paint</option>
                  <option value="milk">Milk</option>
                  <option value="glow">Glow</option>
                </select>
              </label>
              <label class="f-row">
                <span>Motion</span>
                <select class="c-select" value={g.motion} onchange={(e) => patchItem(g.id, { motion: e.currentTarget.value })}>
                  <option value="vortex">Vortex</option>
                  <option value="cloud">Zero-G Cloud</option>
                  <option value="tendrils">Tendrils</option>
                </select>
              </label>
              <label class="f-row">
                <span>Center Core</span>
                <select class="c-select" value={g.centre} onchange={(e) => patchItem(g.id, { centre: e.currentTarget.value })}>
                  <option value="mirrorBall">Mirror Ball</option>
                  <option value="crystal">Crystal</option>
                  <option value="knot">Knot</option>
                  <option value="gyroid">Gyroid</option>
                  <option value="star">Star</option>
                  <option value="none">None</option>
                </select>
              </label>
              <div class="s-row"><span>{@render pubBox('swirl')} Swirl <b>{g.swirl.toFixed(2)}</b></span><input type="range" min="0" max="3" step="0.05" value={g.swirl} oninput={(e) => patchItem(g.id, { swirl: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>{@render pubBox('spread')} Spread <b>{g.spread.toFixed(2)}</b></span><input type="range" min="0.3" max="3.5" step="0.05" value={g.spread} oninput={(e) => patchItem(g.id, { spread: Number(e.currentTarget.value) })} /></div>
              <div class="color-row">{@render pubBox('colorA')}<span>Color A</span><input type="color" value={rgbToHex(g.colorA)} oninput={(e) => patchItem(g.id, { colorA: hexToRgb(e.currentTarget.value) })} /></div>
              <div class="color-row">{@render pubBox('colorB')}<span>Color B</span><input type="color" value={rgbToHex(g.colorB)} oninput={(e) => patchItem(g.id, { colorB: hexToRgb(e.currentTarget.value) })} /></div>
            {:else if selectedItem.kind === 'cloth'}
              {@const cl = selectedItem as CreatorClothItem}
              <label class="f-row">
                <span>Pinning</span>
                <select class="c-select" value={cl.pin} onchange={(e) => patchItem(cl.id, { pin: e.currentTarget.value })}>
                  <option value="top">Top Edge</option>
                  <option value="corners">Top Corners</option>
                  <option value="none">Free Falling</option>
                </select>
              </label>
              <div class="s-row"><span>Wind Force <b>{cl.wind.toFixed(2)}</b></span><input type="range" min="-3" max="3" step="0.05" value={cl.wind} oninput={(e) => patchItem(cl.id, { wind: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Bend Stiffness <b>{cl.bend.toFixed(2)}</b></span><input type="range" min="0.05" max="1" step="0.02" value={cl.bend} oninput={(e) => patchItem(cl.id, { bend: Number(e.currentTarget.value) })} /></div>
              <div class="color-row"><span>Fabric Color</span><input type="color" value={rgbToHex(cl.color)} oninput={(e) => patchItem(cl.id, { color: hexToRgb(e.currentTarget.value) })} /></div>
            {:else if selectedItem.kind === 'liquid'}
              {@const liq = selectedItem as CreatorLiquidItem}
              <label class="f-row">
                <span>Pour Preset</span>
                <select class="c-select" value={liq.preset} onchange={(e) => patchItem(liq.id, { preset: e.currentTarget.value })}>
                  <option value="gold-pour">Molten Gold Pour</option>
                  <option value="viscous-ink">Viscous Ink</option>
                  <option value="gold-over-glass">Gold Over Glass</option>
                  <option value="morph-glass">Morph Glass</option>
                </select>
              </label>
              <label class="f-row">
                <span>Liquid Look</span>
                <select class="c-select" value={liq.style} onchange={(e) => patchItem(liq.id, { style: e.currentTarget.value })}>
                  <option value="mercury">Mirror Mercury</option>
                  <option value="ink">Gloss Ink</option>
                  <option value="water">Clear Water</option>
                  <option value="lava">Glowing Lava</option>
                  <option value="chocolate">Thick Glaze</option>
                </select>
              </label>
              <div class="s-row"><span>{@render pubBox('pour')} Pour Rate <b>{liq.pour.toFixed(2)}</b></span><input type="range" min="0" max="2.5" step="0.05" value={liq.pour} oninput={(e) => patchItem(liq.id, { pour: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>{@render pubBox('viscosity')} Viscosity <b>{liq.viscosity.toFixed(2)}</b></span><input type="range" min="0.2" max="4" step="0.05" value={liq.viscosity} oninput={(e) => patchItem(liq.id, { viscosity: Number(e.currentTarget.value) })} /></div>
              <div class="color-row">{@render pubBox('color')}<span>Liquid Color</span><input type="color" value={rgbToHex(liq.color)} oninput={(e) => patchItem(liq.id, { color: hexToRgb(e.currentTarget.value) })} /></div>
            {:else if selectedItem.kind === 'surface'}
              {@const sf = selectedItem as CreatorSurfaceItem}
              <label class="f-row">
                <span>Surface Shape</span>
                <select class="c-select" value={sf.shape} onchange={(e) => patchItem(sf.id, { shape: e.currentTarget.value })}>
                  <option value="plane">Reflective Floor</option>
                  <option value="cube">Plinth / Wall</option>
                  <option value="sphere">Mirror Orb (Goo Collider)</option>
                </select>
              </label>
              <div class="s-row"><span>Metallic <b>{sf.metallic.toFixed(2)}</b></span><input type="range" min="0" max="1" step="0.02" value={sf.metallic} oninput={(e) => patchItem(sf.id, { metallic: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Roughness <b>{sf.roughness.toFixed(2)}</b></span><input type="range" min="0.02" max="1" step="0.02" value={sf.roughness} oninput={(e) => patchItem(sf.id, { roughness: Number(e.currentTarget.value) })} /></div>
              <div class="color-row"><span>Color</span><input type="color" value={rgbToHex(sf.color)} oninput={(e) => patchItem(sf.id, { color: hexToRgb(e.currentTarget.value) })} /></div>
            {:else if selectedItem.kind === 'media'}
              {@const m = selectedItem as CreatorMediaItem}
              <label class="f-row">
                <span>Kind</span>
                <select class="c-select" value={m.mediaKind} onchange={(e) => patchItem(m.id, { mediaKind: e.currentTarget.value })}>
                  <option value="model">3D Model (.glb/.obj/.fbx)</option>
                  <option value="splat">Gaussian Splat (.ply/.splat)</option>
                  <option value="text">3D Text</option>
                  <option value="svg">SVG Layer</option>
                </select>
              </label>
              {#if m.mediaKind === 'text'}
                <label class="f-row"><span>Text</span><input class="c-input" value={m.text} oninput={(e) => patchItem(m.id, { text: e.currentTarget.value })} /></label>
              {:else}
                <div class="chip-grid">
                  {#if m.mediaKind === 'model'}
                    <button class="add-chip media" onclick={() => modelInputEl?.click()}>Browse 3D Model…</button>
                  {:else if m.mediaKind === 'splat'}
                    <button class="add-chip media" onclick={() => splatInputEl?.click()}>Browse Splat…</button>
                  {/if}
                </div>
                <label class="f-row">
                  <span>Source Asset / Layer</span>
                  <select class="c-select" value={m.source} onchange={(e) => patchItem(m.id, { source: e.currentTarget.value })}>
                    <option value="">Choose loaded asset or layer…</option>
                    {#each $creatorAssets.filter((a) => a.kind === m.mediaKind) as a (a.id)}
                      <option value={creatorAssetRef(a)}>Asset: {a.name}</option>
                    {/each}
                    {#each mediaPool.filter((x) => x.kind === m.mediaKind) as p (p.source)}
                      <option value={p.source}>Layer: {p.source}</option>
                    {/each}
                  </select>
                </label>
              {/if}
              <div class="s-row"><span>{@render pubBox('spin')} Spin <b>{m.spin.toFixed(2)}</b></span><input type="range" min="-2" max="2" step="0.05" value={m.spin} oninput={(e) => patchItem(m.id, { spin: Number(e.currentTarget.value) })} /></div>
              {#if m.mediaKind === 'text' || m.mediaKind === 'svg'}
                <label class="chk-row">
                  <input type="checkbox" checked={m.scatter} onchange={(e) => patchItem(m.id, { scatter: e.currentTarget.checked })} />
                  <span>Scatter / Flock Pieces</span>
                </label>
              {/if}
            {/if}

            <!-- PHYSICS & INTERACTIONS CARD -->
            {#if selectedItem.kind === 'form' || selectedItem.kind === 'particles' || selectedItem.kind === 'goo' || selectedItem.kind === 'cloth' || selectedItem.kind === 'liquid'}
              <div class="card-sub">PHYSICS &amp; INTERACTION</div>
              <label class="f-row">
                <span>Interaction Mode</span>
                <select
                  class="c-select"
                  value={selectedItem.interaction ?? 'pass'}
                  onchange={(e) => patchItem(selectedItem.id, { interaction: e.currentTarget.value as CreatorInteractionMode })}
                >
                  {#each CREATOR_INTERACTION_OPTIONS as opt (opt.value)}
                    <option value={opt.value}>{opt.label}</option>
                  {/each}
                </select>
              </label>
              {#if (selectedItem.interaction === 'repel' || selectedItem.interaction === 'surface' || selectedItem.interaction === 'attract') && otherItems.length > 0}
                <label class="f-row">
                  <span>Target Object</span>
                  <select
                    class="c-select"
                    value={selectedItem.interactionTargetId ?? ''}
                    onchange={(e) => patchItem(selectedItem.id, { interactionTargetId: e.currentTarget.value })}
                  >
                    <option value="">Auto (First Lens / Orb)</option>
                    {#each otherItems as ot (ot.id)}
                      <option value={ot.id}>{ot.label}</option>
                    {/each}
                  </select>
                </label>
                <div class="s-row">
                  <span>Interaction Strength <b>{(selectedItem.interactionStrength ?? 0.55).toFixed(2)}</b></span>
                  <input
                    type="range"
                    min="0.1"
                    max="2.0"
                    step="0.05"
                    value={selectedItem.interactionStrength ?? 0.55}
                    oninput={(e) => patchItem(selectedItem.id, { interactionStrength: Number(e.currentTarget.value) })}
                  />
                </div>
              {/if}
            {/if}

            <div class="card-sub">3D TRANSFORM (✓ = LIVE KNOB)</div>
            <div class="s-row"><span>{@render pubBox('posX')} Pos X <b>{selectedItem.position[0].toFixed(2)}m</b></span><input type="range" min="-4" max="4" step="0.05" value={selectedItem.position[0]} oninput={(e) => patchItem(selectedItem.id, { position: [Number(e.currentTarget.value), selectedItem.position[1], selectedItem.position[2]] })} /></div>
            <div class="s-row"><span>{@render pubBox('posY')} Pos Y <b>{selectedItem.position[1].toFixed(2)}m</b></span><input type="range" min="-2" max="3" step="0.05" value={selectedItem.position[1]} oninput={(e) => patchItem(selectedItem.id, { position: [selectedItem.position[0], Number(e.currentTarget.value), selectedItem.position[2]] })} /></div>
            <div class="s-row"><span>{@render pubBox('posZ')} Pos Z <b>{selectedItem.position[2].toFixed(2)}m</b></span><input type="range" min="-4" max="4" step="0.05" value={selectedItem.position[2]} oninput={(e) => patchItem(selectedItem.id, { position: [selectedItem.position[0], selectedItem.position[1], Number(e.currentTarget.value)] })} /></div>
            <div class="s-row"><span>{@render pubBox('turn')} Turn <b>{Math.round(selectedItem.turn)}°</b></span><input type="range" min="-180" max="180" step="1" value={selectedItem.turn} oninput={(e) => patchItem(selectedItem.id, { turn: Number(e.currentTarget.value) })} /></div>
            {#if selectedItem.kind === 'lens'}
              <div class="s-row"><span>{@render pubBox('pitch')} Pitch <b>{Math.round(selectedItem.pitch)}°</b></span><input type="range" min="-180" max="180" step="1" value={selectedItem.pitch} oninput={(e) => patchItem(selectedItem.id, { pitch: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>{@render pubBox('roll')} Roll <b>{Math.round(selectedItem.roll)}°</b></span><input type="range" min="-180" max="180" step="1" value={selectedItem.roll} oninput={(e) => patchItem(selectedItem.id, { roll: Number(e.currentTarget.value) })} /></div>
            {/if}
            <div class="s-row"><span>{@render pubBox('scale')} Scale <b>{selectedItem.scale.toFixed(2)}×</b></span><input type="range" min="0.25" max="2.5" step="0.02" value={selectedItem.scale} oninput={(e) => patchItem(selectedItem.id, { scale: Number(e.currentTarget.value) })} /></div>
          </section>
        {:else if inspectorTab === 'lighting'}
          <section class="card">
            <div class="card-head"><span class="card-title">CINEMA LIGHTING PACKAGES</span></div>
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
              <div class="s-row"><span>Intensity <b>{Math.round(selectedLight.intensity)}</b></span><input type="range" min="5" max={selectedLight.kind === 'spot' ? 3000 : 300} step="5" value={selectedLight.intensity} oninput={(e) => patchLight(selectedLight.id, { intensity: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Kelvin <b>{Math.round(selectedLight.kelvin ?? 5600)}K</b></span><input type="range" min="1800" max="12000" step="100" value={selectedLight.kelvin ?? 5600} oninput={(e) => patchLight(selectedLight.id, { kelvin: Number(e.currentTarget.value) })} /></div>
            {/if}
          </section>

          <section class="card">
            <div class="card-head"><span class="card-title">WORLD, MIRROR ROOM &amp; FX</span></div>
            <label class="f-row">
              <span>IBL Environment / Sky</span>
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
              <span>Mirror Room Floor</span>
              <select class="c-select" value={scene.optics.mirrorFloor ?? 'off'} onchange={(e) => (scene = { ...scene, optics: { ...scene.optics, mirrorFloor: e.currentTarget.value as 'off' | 'mirror' | 'water' } })}>
                <option value="off">Off</option>
                <option value="mirror">Infinite Mirror</option>
                <option value="water">Rippling Water Mirror</option>
              </select>
            </label>
            <label class="chk-row">
              <input type="checkbox" checked={!!scene.optics.mirrorCeiling} onchange={(e) => (scene = { ...scene, optics: { ...scene.optics, mirrorCeiling: e.currentTarget.checked } })} />
              <span>Mirror Ceiling</span>
            </label>
            <label class="f-row">
              <span>2D Post FX</span>
              <select class="c-select" value={scene.optics.postFx ?? 'none'} onchange={(e) => (scene = { ...scene, optics: { ...scene.optics, postFx: e.currentTarget.value as CreatorScene['optics']['postFx'] } })}>
                <option value="none">None</option>
                <option value="feedback">Feedback Trails</option>
                <option value="kaleido">Kaleidoscope Warp</option>
                <option value="liquid-warp">Liquid Warp</option>
                <option value="prism-warp">Prism Warp</option>
              </select>
            </label>
            {#if scene.optics.postFx && scene.optics.postFx !== 'none'}
              <div class="s-row"><span>Post FX Mix <b>{Math.round((scene.optics.postFxMix ?? 0.6) * 100)}%</b></span><input type="range" min="0" max="1" step="0.02" value={scene.optics.postFxMix ?? 0.6} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, postFxMix: Number(e.currentTarget.value) } })} /></div>
            {/if}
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
            <div class="s-row"><span><input type="checkbox" class="pub-chk" checked={!!scene.publishedGlobal?.denoise} onchange={() => togglePublishGlobal('denoise')} /> HDR Denoise <b>{Math.round((scene.optics.denoise ?? 0.42) * 100)}%</b></span><input type="range" min="0" max="1" step="0.02" value={scene.optics.denoise ?? 0.42} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, denoise: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span>Haze <b>{scene.optics.haze.toFixed(3)}</b></span><input type="range" min="0" max="0.08" step="0.002" value={scene.optics.haze} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, haze: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span><input type="checkbox" class="pub-chk" checked={!!scene.publishedGlobal?.halation} onchange={() => togglePublishGlobal('halation')} /> Halation <b>{scene.optics.halation.toFixed(2)}</b></span><input type="range" min="0" max="1.5" step="0.02" value={scene.optics.halation} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, halation: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span><input type="checkbox" class="pub-chk" checked={!!scene.publishedGlobal?.starburst} onchange={() => togglePublishGlobal('starburst')} /> Starburst <b>{scene.optics.starburst.toFixed(2)}</b></span><input type="range" min="0" max="1.5" step="0.02" value={scene.optics.starburst} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, starburst: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span>Anamorphic Streak <b>{scene.optics.streak.toFixed(3)}</b></span><input type="range" min="0" max="0.1" step="0.002" value={scene.optics.streak} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, streak: Number(e.currentTarget.value) } })} /></div>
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
            <div class="s-row"><span>Focal Length <b>{scene.camera.lens}mm</b></span><input type="range" min="18" max="120" step="1" value={scene.camera.lens} oninput={(e) => (scene = { ...scene, camera: { ...scene.camera, lens: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span>Aperture <b>f/{scene.camera.fStop.toFixed(1)}</b></span><input type="range" min="0.7" max="16" step="0.1" value={scene.camera.fStop} oninput={(e) => (scene = { ...scene, camera: { ...scene.camera, fStop: Number(e.currentTarget.value) } })} /></div>
            <label class="chk-row">
              <input type="checkbox" checked={!scene.camera.autoFocus} onchange={(e) => (scene = { ...scene, camera: { ...scene.camera, autoFocus: !e.currentTarget.checked } })} />
              <span>Manual Focus</span>
            </label>
            {#if !scene.camera.autoFocus}
              <div class="s-row"><span>Focus Distance <b>{scene.camera.focus.toFixed(2)}m</b></span><input type="range" min="0.5" max="12" step="0.05" value={scene.camera.focus} oninput={(e) => (scene = { ...scene, camera: { ...scene.camera, focus: Number(e.currentTarget.value) } })} /></div>
              <div class="chip-grid">
                {#each scene.items.filter((i) => i.enabled) as it (it.id)}
                  <button class="add-chip" onclick={() => focusOnItem(it)}>Focus: {it.label}</button>
                {/each}
              </div>
            {/if}
            <div class="s-row"><span><input type="checkbox" class="pub-chk" checked={!!scene.publishedGlobal?.distance} onchange={() => togglePublishGlobal('distance')} /> Distance <b>{scene.camera.distance.toFixed(1)}m</b></span><input type="range" min="1.4" max="11" step="0.1" value={scene.camera.distance} oninput={(e) => (scene = { ...scene, camera: { ...scene.camera, distance: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span><input type="checkbox" class="pub-chk" checked={!!scene.publishedGlobal?.orbitSpeed} onchange={() => togglePublishGlobal('orbitSpeed')} /> Auto Orbit <b>{scene.camera.orbitSpeed.toFixed(2)}</b></span><input type="range" min="-1" max="1" step="0.02" value={scene.camera.orbitSpeed} oninput={(e) => (scene = { ...scene, camera: { ...scene.camera, orbitSpeed: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span><input type="checkbox" class="pub-chk" checked={!!scene.publishedGlobal?.dolly} onchange={() => togglePublishGlobal('dolly')} /> Spline Dolly Breath <b>{(scene.camera.dolly ?? 0).toFixed(2)}m</b></span><input type="range" min="0" max="2.5" step="0.05" value={scene.camera.dolly ?? 0} oninput={(e) => (scene = { ...scene, camera: { ...scene.camera, dolly: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span><input type="checkbox" class="pub-chk" checked={!!scene.publishedGlobal?.drift} onchange={() => togglePublishGlobal('drift')} /> Handheld Drift <b>{(scene.camera.drift ?? 0).toFixed(2)}</b></span><input type="range" min="0" max="1" step="0.02" value={scene.camera.drift ?? 0} oninput={(e) => (scene = { ...scene, camera: { ...scene.camera, drift: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span>Exposure <b>{scene.optics.exposure.toFixed(2)}</b></span><input type="range" min="0.2" max="2.5" step="0.02" value={scene.optics.exposure} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, exposure: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span>Bloom <b>{scene.optics.bloom.toFixed(3)}</b></span><input type="range" min="0" max="0.4" step="0.005" value={scene.optics.bloom} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, bloom: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span><input type="checkbox" class="pub-chk" checked={!!scene.publishedGlobal?.denoise} onchange={() => togglePublishGlobal('denoise')} /> HDR Denoise <b>{Math.round((scene.optics.denoise ?? 0.42) * 100)}%</b></span><input type="range" min="0" max="1" step="0.02" value={scene.optics.denoise ?? 0.42} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, denoise: Number(e.currentTarget.value) } })} /></div>
          </section>
        {/if}
      </div>
    </aside>
  </div>
</div>

<style>
  .creator-root {
    flex: 1 1 auto;
    width: 100%;
    max-width: 100%;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    background: var(--ga-slot, #07090e);
    color: var(--ga-ink-0, #f2ede4);
    box-sizing: border-box;
  }
  .creator-root *,
  .creator-root *::before,
  .creator-root *::after {
    box-sizing: border-box;
  }
  .ga-ic {
    width: 13px;
    height: 13px;
    flex: none;
    display: inline-block;
    fill: none;
    stroke: var(--ga-blue-400, #6d92ff);
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .creator-subbar {
    flex: 0 0 40px;
    width: 100%;
    min-width: 0;
    overflow: hidden;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 10px;
    background: var(--ga-bar, #0e1014);
    border-bottom: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.11));
  }
  .name-input {
    width: 148px;
    min-width: 96px;
    flex: 0 1 148px;
    height: 26px;
    padding: 0 8px;
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 6px);
    background: var(--ga-slot, #07090e);
    color: var(--ga-ink-0, #f2ede4);
    font: 600 var(--ga-text-control, 12px)/1 var(--ga-font-ui, system-ui, sans-serif);
  }
  .name-input:focus {
    outline: none;
    border-color: var(--ga-selection-line, var(--ga-blue-500, #5278ff));
  }
  .preset-select {
    height: 26px;
    max-width: 150px;
    flex: 0 1 150px;
    padding: 0 7px;
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 6px);
    background: var(--ga-sub, #14171f);
    color: var(--ga-ink-1, #d4d1c9);
    font-size: var(--ga-text-meta, 11px);
    font-weight: 600;
  }
  .bar-seg {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 2px;
    background: var(--ga-slot, #07090e);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.11));
    border-radius: var(--ga-r-hard, 6px);
    flex: 0 0 auto;
  }
  .bar-seg button {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 20px;
    padding: 0 7px;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--ga-ink-2, #8e8b84);
    font-size: var(--ga-text-meta, 11px);
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }
  .bar-seg button:hover {
    color: var(--ga-ink-0, #f2ede4);
  }
  .bar-seg button.on {
    background: var(--ga-selection-bg, #1c2a5c);
    color: var(--ga-selection-ink, #e0e8ff);
  }
  .pub-pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: var(--ga-text-eyebrow, 10px);
    font-weight: 700;
    color: var(--ga-selection-ink, #e0e8ff);
    background: var(--ga-blue-a16, rgba(82, 120, 255, 0.14));
    border: 1px solid var(--ga-selection-line, rgba(82, 120, 255, 0.42));
    padding: 3px 8px;
    border-radius: 99px;
    white-space: nowrap;
    flex: 0 0 auto;
  }
  .status-pill {
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-1, #d4d1c9);
    background: var(--ga-sub, #14171f);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    padding: 3px 8px;
    border-radius: 99px;
    max-width: 190px;
    min-width: 0;
    flex: 0 1 190px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .spacer { flex: 1 1 auto; min-width: 4px; }
  .act-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 26px;
    padding: 0 9px;
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.13));
    border-radius: var(--ga-r-hard, 6px);
    background: var(--ga-sub, #14171f);
    color: var(--ga-ink-0, #f2ede4);
    font-size: var(--ga-text-meta, 11px);
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    flex: 0 0 auto;
  }
  .act-btn:hover:not(:disabled) {
    background: var(--ga-raise, #1c202b);
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.22));
  }
  .act-btn:disabled { opacity: 0.45; cursor: not-allowed; }
  .act-btn.primary {
    background: var(--ga-selection-bg, #1c2a5c);
    border-color: var(--ga-selection-line, #5278ff);
    color: var(--ga-selection-ink, #e0e8ff);
  }
  .act-btn.primary:hover:not(:disabled) {
    background: var(--ga-blue-600, #2b48a8);
    border-color: var(--ga-blue-400, #6d92ff);
  }
  .creator-body {
    flex: 1 1 auto;
    width: 100%;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    display: grid;
    grid-template-columns: 264px minmax(0, 1fr) 292px;
  }
  .c-rail {
    min-width: 0;
    min-height: 0;
    background: var(--ga-bar, #0e1014);
    border-right: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.1));
    overflow-y: auto;
    overflow-x: hidden;
    padding: 9px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .c-rail.right {
    border-right: 0;
    border-left: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.1));
    padding: 0;
  }
  .tab-bar {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    border-bottom: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.1));
    background: var(--ga-slot, #080a0f);
    flex: 0 0 auto;
  }
  .tab-bar button {
    height: 32px;
    border: 0;
    background: transparent;
    color: var(--ga-ink-2, #8e8b84);
    font-size: var(--ga-text-meta, 11px);
    font-weight: 600;
    cursor: pointer;
    border-bottom: 2px solid transparent;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    padding: 0 4px;
  }
  .tab-bar button:hover {
    color: var(--ga-ink-0, #f2ede4);
  }
  .tab-bar button.on {
    color: var(--ga-selection-ink, #e0e8ff);
    border-bottom-color: var(--ga-blue-500, #5278ff);
    background: var(--ga-blue-a08, rgba(82, 120, 255, 0.08));
  }
  .rail-scroll {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    padding: 9px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .card {
    min-width: 0;
    background: var(--ga-sub, #13161d);
    border: 1px solid var(--ga-line-1, rgba(255, 255, 255, 0.08));
    border-radius: var(--ga-r-hard, 6px);
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .random-card {
    background: var(--ga-sub, #13161d);
    border-color: var(--ga-selection-line, rgba(82, 120, 255, 0.35));
  }
  .card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    min-width: 0;
  }
  .card-title {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: var(--ga-text-eyebrow, 10px);
    font-weight: 700;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    color: var(--ga-ink-2, #9b9993);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .pub-legend {
    font-size: 9.5px;
    color: var(--ga-blue-300, #8aa4ff);
    margin-left: auto;
    white-space: nowrap;
  }
  .card-sub {
    margin-top: 5px;
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 0.08em;
    color: var(--ga-ink-2, #8e8b84);
  }
  .badge-count {
    font-size: 9px;
    font-weight: 700;
    padding: 1px 6px;
    border-radius: 99px;
    background: var(--ga-blue-a16, rgba(82, 120, 255, 0.16));
    border: 1px solid var(--ga-selection-line, rgba(82, 120, 255, 0.35));
    color: var(--ga-selection-ink, #e0e8ff);
  }
  .add-form-row {
    display: flex;
    gap: 5px;
    min-width: 0;
  }
  .c-select, .c-input {
    width: 100%;
    min-width: 0;
    height: 26px;
    padding: 0 7px;
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 6px);
    background: var(--ga-slot, #07090e);
    color: var(--ga-ink-0, #f2ede4);
    font-size: var(--ga-text-meta, 11px);
  }
  .seg-row {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 3px;
  }
  .seg-row button {
    height: 23px;
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.1));
    border-radius: 4px;
    background: var(--ga-slot, #07090e);
    color: var(--ga-ink-2, #8e8b84);
    font-size: 10px;
    font-weight: 600;
    cursor: pointer;
  }
  .seg-row button.on {
    background: var(--ga-selection-bg, #1c2a5c);
    border-color: var(--ga-selection-line, #5278ff);
    color: var(--ga-selection-ink, #e0e8ff);
  }
  .roll-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 30px;
    border: 1px solid var(--ga-selection-line, #5278ff);
    border-radius: var(--ga-r-hard, 6px);
    background: var(--ga-selection-bg, #1c2a5c);
    color: var(--ga-selection-ink, #e0e8ff);
    font-size: var(--ga-text-control, 12px);
    font-weight: 650;
    cursor: pointer;
  }
  .roll-btn:hover {
    background: var(--ga-blue-600, #2b48a8);
    border-color: var(--ga-blue-400, #6d92ff);
  }
  .hint {
    margin: 0;
    font-size: 10px;
    line-height: 1.35;
    color: var(--ga-ink-2, #8e8b84);
  }
  .chip-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .add-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 4px 7px;
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.11));
    border-radius: 5px;
    background: var(--ga-slot, #090c12);
    color: var(--ga-ink-1, #d4d1c9);
    font-size: 10.5px;
    font-weight: 600;
    cursor: pointer;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .add-chip:hover {
    background: var(--ga-raise, #1b202c);
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.22));
    color: var(--ga-ink-0, #f2ede4);
  }
  .add-chip.accent {
    border-color: var(--ga-selection-line, rgba(82, 120, 255, 0.45));
    background: var(--ga-blue-a12, rgba(82, 120, 255, 0.11));
    color: var(--ga-selection-ink, #e0e8ff);
  }
  .add-chip.accent:hover {
    background: var(--ga-selection-bg, #1c2a5c);
  }
  .add-chip.on {
    border-color: var(--ga-selection-line, #5278ff);
    background: var(--ga-selection-bg, #1c2a5c);
    color: var(--ga-selection-ink, #e0e8ff);
  }
  .item-row {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px 6px;
    border-radius: 5px;
    border: 1px solid transparent;
    background: var(--ga-slot, #090c12);
    cursor: pointer;
    min-width: 0;
  }
  .item-row:hover {
    background: var(--ga-raise, #191d27);
    border-color: var(--ga-line-1, rgba(255, 255, 255, 0.08));
  }
  .item-row.selected {
    background: var(--ga-selection-bg, #1c2a5c);
    border-color: var(--ga-selection-line, #5278ff);
  }
  .item-row.dim { opacity: 0.45; }
  .kind-ic {
    width: 13px;
    height: 13px;
  }
  .int-tag {
    font-size: 10px;
    color: var(--ga-blue-300, #8aa4ff);
    padding: 0 2px;
    flex: none;
  }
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
    font-size: var(--ga-text-meta, 11px);
    font-weight: 600;
    background: transparent;
    border: 0;
    color: inherit;
    text-align: left;
    cursor: pointer;
    padding: 0;
  }
  .icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--ga-ink-2, #8e8b84);
    cursor: pointer;
    padding: 0;
    flex: none;
  }
  .icon-btn .ga-ic {
    stroke: var(--ga-blue-400, #6d92ff);
    opacity: 0.78;
  }
  .icon-btn:hover {
    background: var(--ga-raise, #1e2433);
  }
  .icon-btn:hover .ga-ic {
    opacity: 1;
  }
  .icon-btn.locked .ga-ic {
    stroke: var(--ga-selection-ink, #e0e8ff);
    opacity: 1;
  }
  .icon-btn.danger:hover .ga-ic {
    stroke: var(--tl-on, #ff725f);
  }
  .mini-btn {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    height: 20px;
    padding: 0 6px;
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.13));
    border-radius: 4px;
    background: var(--ga-slot, #090c12);
    color: var(--ga-ink-1, #d4d1c9);
    font-size: 10px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    flex: none;
  }
  .mini-btn:hover {
    border-color: var(--ga-selection-line, #5278ff);
    color: var(--ga-ink-0, #f2ede4);
  }
  .f-row {
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 10.5px;
    color: var(--ga-ink-2, #9b9993);
    min-width: 0;
  }
  .s-row {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 10.5px;
    color: var(--ga-ink-1, #c8c4bc);
    min-width: 0;
  }
  .s-row span {
    display: flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
  }
  .s-row b {
    margin-left: auto;
    font-family: var(--ga-font-mono, ui-monospace, monospace);
    font-weight: 600;
    color: var(--ga-ink-0, #f2ede4);
    flex: none;
  }
  .s-row input[type='range'] {
    width: 100%;
    min-width: 0;
    accent-color: var(--ga-blue-500, #5278ff);
  }
  .pub-chk {
    width: 13px;
    height: 13px;
    margin: 0;
    accent-color: var(--ga-blue-500, #5278ff);
    cursor: pointer;
    flex: 0 0 auto;
  }
  .color-row {
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: 10.5px;
    color: var(--ga-ink-1, #c8c4bc);
  }
  .chk-row {
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: 11px;
    color: var(--ga-ink-1, #c8c4bc);
    cursor: pointer;
  }
  .chk-row input[type='checkbox'] {
    accent-color: var(--ga-blue-500, #5278ff);
  }
  .c-viewport {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    background: var(--ga-slot, #05070b);
  }
  .vp-stage {
    position: relative;
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    cursor: grab;
  }
  .vp-stage:active { cursor: grabbing; }
  .monitor-wrap {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  .vp-overlay {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    z-index: 4;
  }
  .grid line {
    stroke: rgba(140, 168, 255, 0.09);
    stroke-width: 1;
  }
  .grid line.ax { stroke: rgba(255, 114, 95, 0.38); }
  .grid line.az { stroke: rgba(82, 120, 255, 0.45); }
  .handle { cursor: move; }
  .handle text {
    fill: var(--ga-ink-0, #e8ecf5);
    font-size: 10.5px;
    font-weight: 600;
    paint-order: stroke;
    stroke: rgba(5, 7, 11, 0.85);
    stroke-width: 3px;
    user-select: none;
  }
  .item-h .ring {
    fill: rgba(82, 120, 255, 0.12);
    stroke: rgba(138, 164, 255, 0.72);
    stroke-width: 1.5;
  }
  .item-h.lens .ring {
    stroke: #6d92ff;
    stroke-dasharray: 4 2;
  }
  .item-h.sel .ring {
    fill: rgba(82, 120, 255, 0.28);
    stroke: #9fb8ff;
    stroke-width: 2.2;
  }
  .item-h .core { fill: #e0e8ff; }
  .item-h .drop {
    stroke: rgba(138, 164, 255, 0.25);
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
    min-width: 0;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 0 12px;
    background: var(--ga-bar, #0e1014);
    border-top: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.1));
    font-size: 10.5px;
    color: var(--ga-ink-2, #8e8b84);
    white-space: nowrap;
  }
  .c-hud > span:first-child {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .mono {
    font-family: var(--ga-font-mono, ui-monospace, monospace);
    color: var(--ga-ink-1, #c8c4bc);
    flex: none;
  }
</style>
