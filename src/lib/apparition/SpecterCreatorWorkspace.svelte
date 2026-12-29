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
  import { onDestroy, untrack } from 'svelte';
  import Monitor from './studio/Monitor.svelte';
  import { compileGraph } from './compiler';
  import { autoControls } from './studio/autoControls';
  import { apparitionParams } from './scene';
  import { installBundle, openStudio, playSystem, takenIds } from './actions';
  import { freeId } from './generator';
  import { availableMedia } from './studio/mediaSources';
  import { MEDIA_FONTS } from './studio/mediaNodes';
  import { MODEL3D_DEFORMATIONS, model3dDeformInfo } from '../model3d/model3dDeforms';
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
    STAGE_SENSOR_OPTIONS,
    aimStageLightInCameraSpace,
    applyLightGizmoPatch,
    buildLightingPresetParams,
    createDefaultStageLight,
    focusDistanceToStageObject,
    stageEnvironmentOf,
    stageLightSwatch,
    stageLightsOf,
    type StageEnvironmentConfig,
    type StageLight,
    type StageLightKind,
    type StageSkydomeConfig,
    type StageSkydomeMode,
  } from '../forge/stageLighting';
  import {
    LIGHT_PAINT_ANIM_OPTIONS,
    LIGHT_PAINT_BRUSH_OPTIONS,
    LIGHT_PAINT_PLANE_OPTIONS,
    LIGHT_PAINT_PRESET_OPTIONS,
    LIGHT_PAINT_SYMMETRY_OPTIONS,
    buildPaintCameraBasis,
    buildPaintCanvasGrid,
    makeLightPaintPreset,
    projectPoint3D,
    resampleStroke3D,
    unprojectToPaintPlane,
    type LightPaintAnimMode,
    type LightPaintBrushStyle,
    type LightPaintPlaneMode,
    type LightPaintPresetId,
    type LightPaintStroke3D,
  } from './lightPaint3d';
  import type { LightingRigId } from '../forge/lightingRigs';
  import { ENVIRONMENT_ROOMS } from '../forge/environmentRooms';
  import { createStageProjector, floorGridSegments, stageCameraBasis, type StageCameraView } from './stageProjection';
  import {
    CREATOR_ART_MEDIUMS,
    CREATOR_BACKDROP_WORLD_OPTIONS,
    CREATOR_FORM_OPTIONS,
    CREATOR_HERO_FLAGSHIP_OPTIONS,
    FRONTIER_FORM_PRESETS,
    CREATOR_INTERACTION_OPTIONS,
    CREATOR_MATERIAL_OPTIONS,
    CREATOR_MODEL_LOOK_OPTIONS,
    CREATOR_MOTION_OPTIONS,
    CREATOR_RANDOM_STYLES,
    CREATOR_SKYDOME_OPTIONS,
    CREATOR_STARTER_PRESETS,
    CREATOR_WORLD_OPTIONS,
    clearAllFx,
    compileCreatorToGraph,
    countActiveFx,
    countPublishedControls,
    createBlankCreatorScene,
    createClothItem,
    createFormItem,
    createGooItem,
    createLensItem,
    createLightPaintItem,
    createLiquidItem,
    createMediaItem,
    createParticlesItem,
    createSdfItem,
    createStarterCreatorScene,
    createSurfaceItem,
    createWorldItem,
    defaultArtConfig,
    defaultBlueprintConfig,
    defaultFurConfig,
    defaultSkydomeConfig,
    defaultWorldConfig,
    enforcePerfectLoopScene,
    isCreatorArtMediumLoopSafe,
    isCreatorItemLoopSafe,
    isCreatorPostFxLoopSafe,
    randomizeCreatorScene,
    type CreatorArtConfig,
    type CreatorArtMedium,
    type CreatorBlueprintConfig,
    type CreatorClothItem,
    type CreatorFormItem,
    type CreatorFormType,
    type CreatorFurConfig,
    type CreatorGooItem,
    type CreatorInteractionMode,
    type CreatorItem,
    type CreatorLensItem,
    type CreatorLightPaintItem,
    type CreatorLiquidItem,
    type CreatorMaterialPreset,
    type CreatorMediaItem,
    type CreatorModelLook,
    type CreatorMotionType,
    type CreatorParticlesItem,
    type CreatorRandomIntensity,
    type CreatorRandomStyle,
    type CreatorScene,
    type CreatorSdfItem,
    type CreatorSplatFx,
    type CreatorSplatFxDrive,
    type CreatorSplatStyle,
    type CreatorSurfaceItem,
    type CreatorTextAnim,
    type CreatorWorldBackdropMode,
    type CreatorWorldConfig,
    type CreatorWorldItem,
    type CreatorWorldKind,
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
  let inspectorTab = $state<'item' | 'world' | 'lighting' | 'camera' | 'fx'>('item');
  let gizmoMode = $state<'move' | 'rotate' | 'scale'>('move');
  let paintMode = $state(false);
  let paintPlaneMode = $state<LightPaintPlaneMode>('view');
  let paintFreezeScene = $state(true);
  let paintWireframeRef = $state(false);
  let liveStrokePts = $state<[number, number, number][]>([]);
  let selectedStrokeId = $state<string | null>(null);

  function brushStyleLabel(style?: LightPaintBrushStyle): string {
    const found = LIGHT_PAINT_BRUSH_OPTIONS.find((b) => b.value === style);
    return found ? found.label : 'Neon Ribbon';
  }

  function patchStroke(item: CreatorLightPaintItem, strokeId: string, patch: Partial<LightPaintStroke3D>) {
    const nextStrokes = item.strokes.map((s) => (s.id === strokeId ? { ...s, ...patch } : s));
    patchItem(item.id, { strokes: nextStrokes });
  }

  function deleteStroke(item: CreatorLightPaintItem, strokeId: string) {
    const nextStrokes = item.strokes.filter((s) => s.id !== strokeId);
    if (selectedStrokeId === strokeId) {
      selectedStrokeId = nextStrokes[nextStrokes.length - 1]?.id ?? null;
    }
    patchItem(item.id, { strokes: nextStrokes });
    statusMsg = `Deleted stroke (${nextStrokes.length} left)`;
  }

  function applyStrokeToAll(item: CreatorLightPaintItem, src: LightPaintStroke3D) {
    const style = src.brushStyle ?? item.brushStyle;
    const anim = src.animMode ?? item.animMode;
    const glow = src.glow ?? 1.0;
    const nextStrokes = item.strokes.map((s) => ({
      ...s,
      color: [...src.color] as [number, number, number],
      width: src.width,
      brushStyle: style,
      glow,
      animMode: anim,
    }));
    patchItem(item.id, {
      brushColor: [...src.color] as [number, number, number],
      brushWidth: src.width,
      brushStyle: style,
      animMode: anim,
      strokes: nextStrokes,
    });
    statusMsg = `Applied stroke style to all ${nextStrokes.length} strokes`;
  }
  let showGrid = $state(true);
  let showHandles = $state(true);
  let previewHd = $state(true);
  let addFormPick = $state<CreatorFormType>('attractor');

  let saving = $state(false);
  let loadingAsset = $state(false);
  let statusMsg = $state('');
  let latestThumb: (() => string) | null = null;
  let vpEl: HTMLDivElement | undefined = $state();
  let vpFrameEl: HTMLDivElement | undefined = $state();
  let modelInputEl: HTMLInputElement | undefined = $state();
  let splatInputEl: HTMLInputElement | undefined = $state();
  let vpWidth = $state(1280);
  let vpHeight = $state(720);

  // ── 60-Step Undo / Redo History Stack (coalesced across slider/gizmo drags) ──
  const MAX_HISTORY = 60;
  let undoStack = $state<string[]>([]);
  let redoStack = $state<string[]>([]);
  let lastSnapshot = JSON.stringify(initialScene);
  let historyTimer: ReturnType<typeof setTimeout> | null = null;
  let applyingHistory = false;

  $effect(() => {
    const snap = JSON.stringify(scene);
    if (applyingHistory || snap === lastSnapshot) return;
    const prev = lastSnapshot;
    if (historyTimer) clearTimeout(historyTimer);
    // Coalesce continuous pointer/slider drags into one clean Undo step.
    const delay = dragState ? 450 : 220;
    historyTimer = setTimeout(() => {
      if (applyingHistory) return;
      const cur = JSON.stringify(scene);
      if (cur === prev) return;
      undoStack = [...undoStack.slice(-(MAX_HISTORY - 1)), prev];
      redoStack = [];
      lastSnapshot = cur;
    }, delay);
  });

  function undoCreator() {
    if (historyTimer) { clearTimeout(historyTimer); historyTimer = null; }
    const cur = JSON.stringify(scene);
    if (cur !== lastSnapshot) {
      undoStack = [...undoStack.slice(-(MAX_HISTORY - 1)), lastSnapshot];
      lastSnapshot = cur;
    }
    if (undoStack.length === 0) return;
    const target = undoStack[undoStack.length - 1];
    applyingHistory = true;
    redoStack = [...redoStack.slice(-(MAX_HISTORY - 1)), cur];
    undoStack = undoStack.slice(0, -1);
    scene = JSON.parse(target);
    lastSnapshot = target;
    statusMsg = `Undo (${undoStack.length} left)`;
    queueMicrotask(() => { applyingHistory = false; });
  }

  function redoCreator() {
    if (historyTimer) { clearTimeout(historyTimer); historyTimer = null; }
    if (redoStack.length === 0) return;
    const cur = JSON.stringify(scene);
    const target = redoStack[redoStack.length - 1];
    applyingHistory = true;
    undoStack = [...undoStack.slice(-(MAX_HISTORY - 1)), cur];
    redoStack = redoStack.slice(0, -1);
    scene = JSON.parse(target);
    lastSnapshot = target;
    statusMsg = `Redo (${redoStack.length} left)`;
    queueMicrotask(() => { applyingHistory = false; });
  }

  onDestroy(() => {
    if (historyTimer) clearTimeout(historyTimer);
  });

  const mediaPool = $derived(availableMedia());
  const selectedItem = $derived(
    scene.items.find((it) => it.id === selectedItemId) ?? scene.items[0] ?? null,
  );
  const selectedLight = $derived(
    scene.lights.find((l) => l.id === selectedLightId) ?? scene.lights[0] ?? null,
  );
  const publishedCount = $derived(countPublishedControls(scene));
  const activeFxCount = $derived(countActiveFx(scene));
  const activeWorld = $derived<CreatorWorldConfig>({
    ...defaultWorldConfig(scene.world?.mode ?? 'studio'),
    ...(scene.world ?? {}),
  });
  const otherItems = $derived(scene.items.filter((it) => it.enabled && it.id !== selectedItem?.id));

  // Structural fingerprint excludes continuous camera/optics scrubbing so orbiting
  // or adjusting exposure/lens/focus NEVER triggers a full WGSL recompile or freezes motion.
  const structuralKey = $derived(
    JSON.stringify({
      items: scene.items,
      world: scene.world,
      lights: scene.lights,
      environment: scene.environment,
      skydome: scene.skydome,
      artMedium: scene.artMedium,
      artMediumStrength: scene.artMediumStrength,
      artConfig: scene.artConfig,
      furEnabled: scene.furEnabled,
      furLength: scene.furLength,
      furSway: scene.furSway,
      furConfig: scene.furConfig,
      mirrorFloor: scene.optics.mirrorFloor,
      mirrorCeiling: scene.optics.mirrorCeiling,
      caustics: scene.optics.caustics,
      haze: scene.optics.haze,
      hrcGi: scene.optics.hrcGi,
      nrcGi: scene.optics.nrcGi,
      sssss: scene.optics.sssss,
      ssr: scene.optics.ssr,
      postFx: scene.optics.postFx,
      postFxMix: scene.optics.postFxMix,
      blueprint: scene.blueprint,
      perfectLoop: scene.perfectLoop,
      loopDuration: scene.loopDuration,
      publishedGlobal: scene.publishedGlobal,
    }),
  );
  const compiledGraph = $derived.by(() => {
    void structuralKey;
    return compileCreatorToGraph(untrack(() => scene));
  });
  const compiledResult = $derived(compileGraph(compiledGraph));
  const baseNativeScene = $derived.by(() => {
    if (!compiledResult.bundle) return null;
    try {
      return apparitionParams(compiledResult.bundle, {}) as { forge?: Record<string, any> };
    } catch {
      return null;
    }
  });
  // Live native scene sent via Monitor's `liveScene` callback on the SAME revision
  // so every object keeps animating smoothly while you orbit the camera or drag gizmos!
  const liveSceneObj = $derived.by(() => {
    if (!baseNativeScene?.forge) return undefined;
    const cam = scene.camera;
    const opt = scene.optics;
    const target: [number, number, number] = [cam.targetX ?? 0, cam.targetY ?? 0.94, cam.targetZ ?? 0];
    const orbit = cam.orbit ?? 0.28;
    const dist = cam.distance ?? 4.2;
    const height = cam.height ?? 0.55;
    const hasMotion = Boolean(cam.orbitSpeed || cam.dolly || cam.drift);
    const prevCam = (baseNativeScene.forge.camera ?? {}) as Record<string, any>;
    const prevOpt = (baseNativeScene.forge.optics ?? {}) as Record<string, any>;
    const srgbToLin = (c?: [number, number, number]) =>
      c ? ([0, 1, 2].map((i) => Math.pow(Math.max(0, Math.min(255, c[i])) / 255, 2.2)) as [number, number, number]) : undefined;
    const liveSkydome =
      scene.skydome && scene.skydome.mode !== 'none'
        ? {
            mode: scene.skydome.mode,
            intensity: scene.skydome.intensity ?? 1.15,
            speed: scene.skydome.speed ?? 1.0,
            rotation: scene.skydome.rotation ?? 0,
            scale: scene.skydome.scale ?? 1.0,
            ...(scene.skydome.colorA ? { colorA: srgbToLin(scene.skydome.colorA) } : {}),
            ...(scene.skydome.colorB ? { colorB: srgbToLin(scene.skydome.colorB) } : {}),
            ...(scene.skydome.colorC ? { colorC: srgbToLin(scene.skydome.colorC) } : {}),
          }
        : undefined;
    const freezeNow = paintMode && paintFreezeScene;
    const wireRefNow = paintMode && paintWireframeRef;
    const baseProducers = Array.isArray(baseNativeScene.forge.producers) ? baseNativeScene.forge.producers : [];
    const liveProducers = (freezeNow || wireRefNow)
      ? baseProducers.map((prod: Record<string, any>) => {
          let next = prod;
          if (freezeNow) {
            if (next.kind === 'apparition' && next.motion) {
              next = { ...next, motion: { ...next.motion, speed: 0 } };
            } else if (next.kind === 'model' || next.kind === 'splat') {
              next = { ...next, spin: 0, ...(Array.isArray(next.deform) ? { deform: [next.deform[0], next.deform[1], 0, ...next.deform.slice(3)] } : {}) };
            }
          }
          if (wireRefNow && next.kind === 'model') {
            next = { ...next, look: { mode: 2, p: [1, 1, 0, 0], rim: [0.22, 0.72, 1.0, 0], aux: [0, 0, 0, 0] } };
          }
          return next;
        })
      : baseProducers;
    return {
      ...baseNativeScene,
      forge: {
        ...baseNativeScene.forge,
        producers: liveProducers,
        ...(liveSkydome ? { skydome: liveSkydome } : { skydome: undefined }),
        camera: {
          ...prevCam,
          position: [target[0] + dist * Math.sin(orbit), target[1] + height, target[2] + dist * Math.cos(orbit)],
          target,
          roll: cam.roll ?? 0,
          focalLength: cam.lens ?? 42,
          sensorWidth: cam.sensorWidth ?? 36,
          fStop: cam.fStop ?? 3.2,
          focusDistance: cam.autoFocus ? dist : (cam.focus ?? dist),
          ...(hasMotion && !freezeNow
            ? { motion: { orbit: cam.orbitSpeed ?? 0, dolly: cam.dolly ?? 0, period: cam.dollyPeriod ?? 24, drift: cam.drift ?? 0 } }
            : { motion: undefined }),
        },
        optics: {
          ...prevOpt,
          bloom: opt.bloom,
          exposure: opt.exposure,
          halation: opt.halation,
          starburst: opt.starburst,
          catsEye: opt.catsEye,
          denoise: opt.denoise ?? 0.42,
          streak: opt.streak,
          dispersion: opt.dispersion,
          vignette: opt.vignette,
          shutter: cam.shutter ?? 0,
          maxCoc: cam.maxCoc ?? 24,
          cinematic: !!opt.cinematic,
          grain: opt.grain ?? 0,
          tone: opt.tone ?? 'punchy',
        },
      },
    };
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
  const camBasis = $derived(stageCameraBasis(camView));
  // Lock 3D SVG grid, handles & gizmo to the EXACT fitted 16:9 preview frame of <Monitor />!
  const vpFrameW = $derived(Math.max(1, Math.floor(Math.min(vpWidth, (vpHeight * 16) / 9))));
  const vpFrameH = $derived(Math.max(1, Math.floor((vpFrameW * 9) / 16)));
  const projector = $derived(createStageProjector(camView, vpFrameW, vpFrameH));
  const gridSegs = floorGridSegments(4, 1);

  const itemWorldAnchor = (it: CreatorItem): [number, number, number] => {
    if (it.kind === 'cloth' || it.kind === 'surface') return [it.position[0], it.position[1], it.position[2]];
    return [it.position[0], it.position[1] + 0.94, it.position[2]];
  };

  // Active 3D gizmo anchor in world space & screen space
  const gizmoWorldPos = $derived.by<[number, number, number] | null>(() => {
    if (selectedTarget === 'item' && selectedItem && selectedItem.enabled) {
      return itemWorldAnchor(selectedItem);
    }
    if (selectedTarget === 'light' && selectedLight) {
      return selectedLight.position;
    }
    if (selectedTarget === 'camera') {
      return [scene.camera.targetX, scene.camera.targetY, scene.camera.targetZ];
    }
    return null;
  });

  const gizmoGeo = $derived.by(() => {
    if (!gizmoWorldPos) return null;
    const o = projector.project(gizmoWorldPos);
    if (!o.visible) return null;
    const armLen = Math.max(0.35, Math.min(1.4, o.depth * 0.16));
    const px = projector.project([gizmoWorldPos[0] + armLen, gizmoWorldPos[1], gizmoWorldPos[2]]);
    const py = projector.project([gizmoWorldPos[0], gizmoWorldPos[1] + armLen, gizmoWorldPos[2]]);
    const pz = projector.project([gizmoWorldPos[0], gizmoWorldPos[1], gizmoWorldPos[2] + armLen]);
    const ringPts = (axis: 'x' | 'y' | 'z') => {
      const r = armLen * 0.88;
      const pts: string[] = [];
      for (let i = 0; i <= 32; i++) {
        const a = (i / 32) * Math.PI * 2;
        const ca = Math.cos(a) * r;
        const sa = Math.sin(a) * r;
        const wp: [number, number, number] =
          axis === 'x' ? [gizmoWorldPos[0], gizmoWorldPos[1] + ca, gizmoWorldPos[2] + sa]
            : axis === 'y' ? [gizmoWorldPos[0] + ca, gizmoWorldPos[1], gizmoWorldPos[2] + sa]
            : [gizmoWorldPos[0] + ca, gizmoWorldPos[1] + sa, gizmoWorldPos[2]];
        const pr = projector.project(wp);
        pts.push(`${pr.x.toFixed(1)},${pr.y.toFixed(1)}`);
      }
      return pts.join(' ');
    };
    return {
      o,
      armLen,
      x: px,
      y: py,
      z: pz,
      ringX: ringPts('x'),
      ringY: ringPts('y'),
      ringZ: ringPts('z'),
    };
  });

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

  function newBlankScene() {
    paintMode = false;
    liveStrokePts = [];
    scene = createBlankCreatorScene();
    selectedItemId = null;
    selectedTarget = 'camera';
    inspectorTab = 'item';
    statusMsg = 'New blank 3D canvas — add any object, model, splat, or press B to paint in 3D';
  }

  function addOpticalLens(style: OpticalLensStyle) {
    const existingLenses = scene.items.filter((i) => i.kind === 'lens').length;
    const offset = existingLenses === 0 ? 0 : (existingLenses % 2 === 1 ? 1 : -1) * (0.95 * Math.ceil(existingLenses / 2));
    selectCreated(createLensItem(style, { position: [Number(offset.toFixed(2)), 0, 0.35] }));
  }

  function addForm(formType: CreatorFormType) {
    const item = createFormItem(formType);
    selectCreated(item);
    if (formType === 'seaAnemone') {
      scene = {
        ...scene,
        furEnabled: true,
        furConfig: {
          ...defaultFurConfig(),
          ...(scene.furConfig ?? {}),
          mode: 'strands',
          plume: true,
          length: 0.64,
          density: 165,
          thickness: 0.52,
          curl: 0.48,
          gravity: -0.04,
          windStrength: 0.72,
          rootColor: [24, 14, 68],
          tipColor: [255, 96, 212],
          glowWave: 2.1,
          glowSpeed: 2.2,
          glowFreq: 2.8,
          glowColor: [36, 244, 255],
        },
      };
      statusMsg = 'Added Sea Anemone + Bioluminescent GPU Strand Hair waves';
    }
  }

  function activeLightPaint(): CreatorLightPaintItem | null {
    if (selectedItem?.kind === 'lightpaint') return selectedItem;
    return (scene.items.find((it): it is CreatorLightPaintItem => it.kind === 'lightpaint') ?? null);
  }

  function addLightPainting(preset: LightPaintPresetId = 'spiral-halo', enterPaint = true) {
    const item = createLightPaintItem(preset);
    selectCreated(item);
    if (enterPaint) {
      paintMode = true;
      statusMsg = '3D Light Paint active — drag in viewport to paint in 3D space (Scroll = depth)';
    }
  }

  function ensureLightPaintItem(): CreatorLightPaintItem {
    const existing = activeLightPaint();
    if (existing) return existing;
    const fresh = createLightPaintItem('spiral-halo', { strokes: [] });
    selectCreated(fresh);
    return fresh;
  }

  function setSkydomeMode(mode: StageSkydomeMode) {
    const next = mode === 'none'
      ? defaultSkydomeConfig('none')
      : { ...defaultSkydomeConfig(mode), ...(scene.skydome?.mode === mode ? scene.skydome : {}), mode };
    scene = { ...scene, skydome: next };
    const lbl = CREATOR_SKYDOME_OPTIONS.find((o) => o.value === mode)?.label ?? mode;
    statusMsg = mode === 'none' ? '3D Skydome: Off' : `3D Skydome: ${lbl}`;
  }

  function patchSkydome(patch: Partial<StageSkydomeConfig>) {
    const cur = scene.skydome ?? defaultSkydomeConfig('aurora');
    scene = { ...scene, skydome: { ...cur, ...patch } };
  }

  function undoLightPaintStroke(item: CreatorLightPaintItem) {
    if (item.strokes.length === 0) return;
    patchItem(item.id, { strokes: item.strokes.slice(0, -1) });
    statusMsg = `Removed last stroke (${Math.max(0, item.strokes.length - 1)} remaining)`;
  }

  function clearLightPaintStrokes(item: CreatorLightPaintItem) {
    patchItem(item.id, { strokes: [] });
    statusMsg = 'Cleared 3D Light Painting canvas — drag in viewport to paint!';
  }

  function applyLightPaintPresetTo(item: CreatorLightPaintItem, preset: LightPaintPresetId) {
    patchItem(item.id, { strokes: makeLightPaintPreset(preset) });
    statusMsg = `Loaded 3D Light Paint preset: ${preset}`;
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

  function setWorldMode(mode: CreatorWorldBackdropMode) {
    const nextWorld: CreatorWorldConfig = {
      ...defaultWorldConfig(mode),
      ...(scene.world ?? {}),
      mode,
    };
    // Strip any legacy ink/mercurial world items so worlds never duplicate or conflict.
    const cleanedItems = scene.items.filter(
      (it) => !(it.kind === 'world' && (it.worldKind.startsWith('ink:') || it.worldKind.startsWith('mercurial:'))),
    );
    scene = { ...scene, world: nextWorld, items: cleanedItems };
    inspectorTab = 'world';
    const label = CREATOR_BACKDROP_WORLD_OPTIONS.find((w) => w.value === mode)?.label ?? mode;
    statusMsg = `World: ${label}`;
  }

  function patchWorld(patch: Partial<CreatorWorldConfig>) {
    scene = {
      ...scene,
      world: { ...activeWorld, ...patch },
    };
  }

  function addHeroFlagship(worldKind: CreatorWorldKind) {
    if (worldKind === 'v3:v3-soft-signal') {
      const item = createWorldItem('v3:v3-soft-signal', {
        label: 'Hair Ball',
        material: 'silk',
        furCoat: true,
        coldColor: [34, 42, 255],
        hotColor: [255, 10, 76],
        trimColor: [255, 149, 32],
        shape: 0.54,
        motion: 0.67,
        detail: 0.58,
        speed: 1.0,
      });
      selectCreated(item);
      scene = {
        ...scene,
        furEnabled: true,
        furConfig: {
          ...defaultFurConfig(),
          mode: 'strands',
          plume: true,
          length: 0.58,
          density: 168,
          thickness: 0.48,
          windStrength: 0.66,
          windFreq: 1.85,
          curl: 0.43,
          gravity: 0.28,
          clump: 0.58,
          stiffness: 0.34,
          roughness: 0.41,
          rootColor: [18, 4, 31],
          tipColor: [255, 197, 172],
        },
      };
      statusMsg = 'Added Hair Ball';
      return;
    }
    const item = createWorldItem(worldKind);
    selectCreated(item);
  }

  function togglePerfectLoop() {
    if (scene.perfectLoop) {
      scene = { ...scene, perfectLoop: false };
      statusMsg = 'Perfect Loop Mode off — all sims unlocked';
    } else {
      const { scene: next, adjusted } = enforcePerfectLoopScene(scene, scene.loopDuration ?? 8);
      scene = next;
      statusMsg = adjusted.length
        ? `Perfect Loop (${next.loopDuration}s): ${adjusted.join(', ')}`
        : `Perfect Loop Mode ON (${next.loopDuration}s seamless video gen)`;
    }
  }

  function patchFur(patch: Partial<CreatorFurConfig>) {
    scene = {
      ...scene,
      furEnabled: true,
      furConfig: { ...defaultFurConfig(), ...(scene.furConfig ?? {}), ...patch },
    };
  }

  function patchArt(patch: Partial<CreatorArtConfig>) {
    scene = {
      ...scene,
      artConfig: { ...defaultArtConfig(), ...(scene.artConfig ?? {}), ...patch },
    };
  }

  function patchBlueprint(patch: Partial<CreatorBlueprintConfig>) {
    scene = {
      ...scene,
      blueprint: { ...defaultBlueprintConfig(), ...(scene.blueprint ?? {}), ...patch },
    };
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

  // ── Viewport camera orbit / pan / zoom + 3D Move/Rotate/Scale gizmo ────
  type GizmoAxis = 'x' | 'y' | 'z' | 'free';
  let dragState:
    | { mode: 'orbit'; pointerId: number; x: number; y: number; orbit: number; height: number }
    | { mode: 'pan'; pointerId: number; x: number; y: number; target: [number, number, number]; basis: ReturnType<typeof stageCameraBasis> }
    | { mode: 'moveItem'; axis: GizmoAxis; pointerId: number; x: number; y: number; id: string; startPos: [number, number, number]; axisDir2D?: [number, number]; pxPerM?: number }
    | { mode: 'rotateItem'; axis: GizmoAxis; pointerId: number; x: number; y: number; id: string; startTurn: number; startPitch: number; startRoll: number }
    | { mode: 'scaleItem'; axis: GizmoAxis; pointerId: number; x: number; y: number; id: string; startScale: number }
    | { mode: 'moveLight'; axis: GizmoAxis; pointerId: number; x: number; y: number; id: string; startLight: StageLight; axisDir2D?: [number, number]; pxPerM?: number }
    | { mode: 'rotateLight'; axis: GizmoAxis; pointerId: number; x: number; y: number; id: string; startLight: StageLight; basis: ReturnType<typeof stageCameraBasis> }
    | { mode: 'scaleLight'; pointerId: number; x: number; y: number; id: string; startLight: StageLight }
    | { mode: 'moveCam'; axis: GizmoAxis; pointerId: number; x: number; y: number; startCam: typeof scene.camera; basis: ReturnType<typeof stageCameraBasis>; axisDir2D?: [number, number]; pxPerM?: number }
    | { mode: 'rotateCam'; axis: GizmoAxis; pointerId: number; x: number; y: number; startCam: typeof scene.camera }
    | { mode: 'scaleCam'; pointerId: number; x: number; y: number; startLens: number }
    | { mode: 'paint3d'; pointerId: number; x: number; y: number; itemId: string; depth: number; basis: ReturnType<typeof buildPaintCameraBasis> }
    | null = null;

  function beginWindowDrag() {
    window.addEventListener('pointermove', onVpMove, { passive: false });
    window.addEventListener('pointerup', onVpUp, { once: true });
    window.addEventListener('pointercancel', onVpUp, { once: true });
  }

  onDestroy(() => {
    window.removeEventListener('pointermove', onVpMove);
    window.removeEventListener('pointerup', onVpUp);
    window.removeEventListener('pointercancel', onVpUp);
  });

  function axisScreenMetric(axis: 'x' | 'y' | 'z'): { dir: [number, number]; pxPerM: number } {
    if (!gizmoGeo) return { dir: axis === 'y' ? [0, -1] : [1, 0], pxPerM: 120 };
    const tip = axis === 'x' ? gizmoGeo.x : axis === 'y' ? gizmoGeo.y : gizmoGeo.z;
    const dx = tip.x - gizmoGeo.o.x;
    const dy = tip.y - gizmoGeo.o.y;
    const len = Math.hypot(dx, dy);
    const pxPerM = Math.max(25, len / Math.max(0.1, gizmoGeo.armLen));
    return len > 1e-3 ? { dir: [dx / len, dy / len], pxPerM } : { dir: axis === 'y' ? [0, -1] : [1, 0], pxPerM: 120 };
  }

  let activeDragHud = $state('');

  function paintClientToWorld(clientX: number, clientY: number, basis: ReturnType<typeof buildPaintCameraBasis>, depth: number): [number, number, number] {
    const rect = (vpFrameEl ?? vpEl)?.getBoundingClientRect();
    const u = rect && rect.width > 0 ? Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) : 0.5;
    const v = rect && rect.height > 0 ? Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)) : 0.5;
    return unprojectToPaintPlane(u, v, basis, depth, paintPlaneMode, [scene.camera.targetX ?? 0, scene.camera.targetY ?? 1.0, scene.camera.targetZ ?? 0]);
  }

  function onVpDown(e: PointerEvent) {
    if (e.button !== 0 && e.button !== 1 && !(paintMode && e.button === 2)) return;
    e.preventDefault();
    if (paintMode && (e.button === 2 || e.altKey)) {
      // Right-drag or Alt+drag orbits the 3D camera seamlessly without exiting Paint mode!
      dragState = {
        mode: 'orbit',
        pointerId: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        orbit: scene.camera.orbit,
        height: scene.camera.height,
      };
      beginWindowDrag();
      return;
    }
    if (paintMode && e.button === 0 && !e.shiftKey && !e.altKey) {
      const lp = ensureLightPaintItem();
      const aspect = Math.max(0.2, vpFrameW / Math.max(1, vpFrameH));
      const basis = buildPaintCameraBasis(scene.camera, aspect);
      const depth = Math.max(1.2, Math.min(10, lp.paintDepth || scene.camera.distance * 0.88));
      const pt = paintClientToWorld(e.clientX, e.clientY, basis, depth);
      liveStrokePts = [pt, pt];
      dragState = { mode: 'paint3d', pointerId: e.pointerId, x: e.clientX, y: e.clientY, itemId: lp.id, depth, basis };
      activeDragHud = `Painting 3D · Depth ${depth.toFixed(1)}m · Sym ${lp.symmetry}×`;
      beginWindowDrag();
      return;
    }
    if (e.shiftKey || e.button === 1) {
      dragState = {
        mode: 'pan',
        pointerId: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        target: [scene.camera.targetX, scene.camera.targetY, scene.camera.targetZ],
        basis: camBasis,
      };
    } else {
      dragState = {
        mode: 'orbit',
        pointerId: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        orbit: scene.camera.orbit,
        height: scene.camera.height,
      };
    }
    beginWindowDrag();
  }

  function startGizmoDrag(axis: GizmoAxis, e: PointerEvent) {
    e.stopPropagation();
    e.preventDefault();
    const metric = axis === 'free' ? undefined : axisScreenMetric(axis);
    if (selectedTarget === 'item' && selectedItem) {
      if (gizmoMode === 'move') {
        dragState = { mode: 'moveItem', axis, pointerId: e.pointerId, x: e.clientX, y: e.clientY, id: selectedItem.id, startPos: [...selectedItem.position], axisDir2D: metric?.dir, pxPerM: metric?.pxPerM };
      } else if (gizmoMode === 'rotate') {
        dragState = { mode: 'rotateItem', axis, pointerId: e.pointerId, x: e.clientX, y: e.clientY, id: selectedItem.id, startTurn: selectedItem.turn, startPitch: selectedItem.pitch, startRoll: selectedItem.roll };
      } else {
        dragState = { mode: 'scaleItem', axis, pointerId: e.pointerId, x: e.clientX, y: e.clientY, id: selectedItem.id, startScale: selectedItem.scale };
      }
      beginWindowDrag();
    } else if (selectedTarget === 'light' && selectedLight) {
      const snap: StageLight = JSON.parse(JSON.stringify(selectedLight));
      if (gizmoMode === 'move') {
        dragState = { mode: 'moveLight', axis, pointerId: e.pointerId, x: e.clientX, y: e.clientY, id: selectedLight.id, startLight: snap, axisDir2D: metric?.dir, pxPerM: metric?.pxPerM };
      } else if (gizmoMode === 'rotate') {
        dragState = { mode: 'rotateLight', axis, pointerId: e.pointerId, x: e.clientX, y: e.clientY, id: selectedLight.id, startLight: snap, basis: camBasis };
      } else {
        dragState = { mode: 'scaleLight', pointerId: e.pointerId, x: e.clientX, y: e.clientY, id: selectedLight.id, startLight: snap };
      }
      beginWindowDrag();
    } else if (selectedTarget === 'camera') {
      const startCam = { ...scene.camera };
      if (gizmoMode === 'move') {
        dragState = { mode: 'moveCam', axis, pointerId: e.pointerId, x: e.clientX, y: e.clientY, startCam, basis: camBasis, axisDir2D: metric?.dir, pxPerM: metric?.pxPerM };
      } else if (gizmoMode === 'rotate') {
        dragState = { mode: 'rotateCam', axis, pointerId: e.pointerId, x: e.clientX, y: e.clientY, startCam };
      } else {
        dragState = { mode: 'scaleCam', pointerId: e.pointerId, x: e.clientX, y: e.clientY, startLens: scene.camera.lens };
      }
      beginWindowDrag();
    }
  }

  function startDragItem(item: CreatorItem, e: PointerEvent) {
    e.stopPropagation();
    selectedItemId = item.id;
    selectedTarget = 'item';
    inspectorTab = 'item';
    if (gizmoMode === 'rotate') {
      dragState = { mode: 'rotateItem', axis: 'free', pointerId: e.pointerId, x: e.clientX, y: e.clientY, id: item.id, startTurn: item.turn, startPitch: item.pitch, startRoll: item.roll };
    } else if (gizmoMode === 'scale') {
      dragState = { mode: 'scaleItem', axis: 'free', pointerId: e.pointerId, x: e.clientX, y: e.clientY, id: item.id, startScale: item.scale };
    } else {
      dragState = { mode: 'moveItem', axis: 'free', pointerId: e.pointerId, x: e.clientX, y: e.clientY, id: item.id, startPos: [...item.position] };
    }
    beginWindowDrag();
  }

  function startDragLight(light: StageLight, e: PointerEvent) {
    e.stopPropagation();
    selectedLightId = light.id;
    selectedTarget = 'light';
    inspectorTab = 'lighting';
    const snap: StageLight = JSON.parse(JSON.stringify(light));
    if (gizmoMode === 'rotate') {
      dragState = { mode: 'rotateLight', axis: 'free', pointerId: e.pointerId, x: e.clientX, y: e.clientY, id: light.id, startLight: snap, basis: camBasis };
    } else if (gizmoMode === 'scale') {
      dragState = { mode: 'scaleLight', pointerId: e.pointerId, x: e.clientX, y: e.clientY, id: light.id, startLight: snap };
    } else {
      dragState = { mode: 'moveLight', axis: 'free', pointerId: e.pointerId, x: e.clientX, y: e.clientY, id: light.id, startLight: snap };
    }
    beginWindowDrag();
  }

  function resetSelectedTransform() {
    if (selectedTarget === 'item' && selectedItem) {
      patchItem(selectedItem.id, { position: [0, 0, 0], turn: 0, pitch: 0, roll: 0, scale: 1 });
      statusMsg = `Reset transform on "${selectedItem.label}"`;
    } else if (selectedTarget === 'light' && selectedLight) {
      patchLight(selectedLight.id, { position: [-2.2, 3.8, 2.2], target: [0, 1, 0], roll: 0 });
      statusMsg = `Reset "${selectedLight.label}"`;
    } else {
      applyCameraViewpoint('hero');
      statusMsg = 'Reset scene camera';
    }
  }

  function applyCameraViewpoint(view: 'hero' | 'front' | 'side' | 'top' | 'low') {
    const views = {
      hero: { orbit: 0.32, distance: 4.2, height: 0.55, targetX: 0, targetY: 0.94, targetZ: 0, roll: 0 },
      front: { orbit: 0, distance: 4.0, height: 0.0, targetX: 0, targetY: 0.94, targetZ: 0, roll: 0 },
      side: { orbit: 1.57, distance: 4.2, height: 0.15, targetX: 0, targetY: 0.94, targetZ: 0, roll: 0 },
      top: { orbit: 0.0, distance: 3.4, height: 3.6, targetX: 0, targetY: 0.85, targetZ: 0, roll: 0 },
      low: { orbit: 0.25, distance: 4.2, height: -0.75, targetX: 0, targetY: 1.15, targetZ: 0, roll: 0 },
    };
    scene = { ...scene, camera: { ...scene.camera, ...views[view] } };
  }

  function onCreatorKeyDown(e: KeyboardEvent) {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const k = e.key.toLowerCase();
    if ((e.metaKey || e.ctrlKey) && !e.altKey) {
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); undoCreator(); return; }
      if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); redoCreator(); return; }
      return;
    }
    if (e.altKey) return;
    if (k === 'w') { paintMode = false; gizmoMode = 'move'; }
    else if (k === 'e') { paintMode = false; gizmoMode = 'rotate'; }
    else if (k === 's') { paintMode = false; gizmoMode = 'scale'; }
    else if (k === 'b') {
      paintMode = !paintMode;
      if (paintMode) {
        const lp = ensureLightPaintItem();
        selectedItemId = lp.id;
        selectedTarget = 'item';
        inspectorTab = 'item';
        statusMsg = 'Paint 3D mode ON — drag in viewport to sculpt light ribbons in 3D space';
      } else {
        statusMsg = 'Paint 3D mode OFF';
      }
    }
    else if (k === 'f') { e.preventDefault(); resetSelectedTransform(); }
  }

  function onVpMove(e: PointerEvent) {
    if (!dragState) return;
    e.preventDefault();
    if (dragState.mode === 'paint3d') {
      const pt = paintClientToWorld(e.clientX, e.clientY, dragState.basis, dragState.depth);
      const prev = liveStrokePts[liveStrokePts.length - 1];
      if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1], pt[2] - prev[2]) >= 0.025) {
        liveStrokePts = [...liveStrokePts, pt];
        activeDragHud = `Painting 3D · ${liveStrokePts.length} pts · Depth ${dragState.depth.toFixed(1)}m`;
      }
      return;
    }
    const dx = e.clientX - dragState.x;
    const dy = e.clientY - dragState.y;
    const worldScale = Math.max(0.004, scene.camera.distance / Math.max(240, vpFrameH));
    const wrap180 = (deg: number) => Math.round((((deg + 180) % 360) + 360) % 360 - 180);

    if (dragState.mode === 'orbit') {
      const raw = dragState.orbit - dx * 0.007;
      const wrapped = ((((raw + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI;
      const h = Math.max(-2.5, Math.min(5, dragState.height + dy * 0.012));
      scene = {
        ...scene,
        camera: { ...scene.camera, orbit: Number(wrapped.toFixed(3)), height: Number(h.toFixed(3)) },
      };
    } else if (dragState.mode === 'pan') {
      const b = dragState.basis;
      const s = worldScale * 0.9;
      const tx = Math.max(-6, Math.min(6, dragState.target[0] - dx * s * b.right[0] + dy * s * b.up[0]));
      const ty = Math.max(-2, Math.min(5, dragState.target[1] - dx * s * b.right[1] + dy * s * b.up[1]));
      const tz = Math.max(-6, Math.min(6, dragState.target[2] - dx * s * b.right[2] + dy * s * b.up[2]));
      scene = {
        ...scene,
        camera: { ...scene.camera, targetX: Number(tx.toFixed(2)), targetY: Number(ty.toFixed(2)), targetZ: Number(tz.toFixed(2)) },
      };
    } else if (dragState.mode === 'moveItem') {
      let [nx, ny, nz] = dragState.startPos;
      if (dragState.axis === 'free') {
        const b = camBasis;
        nx += (dx * b.right[0] - dy * b.up[0]) * worldScale;
        ny += (dx * b.right[1] - dy * b.up[1]) * worldScale;
        nz += (dx * b.right[2] - dy * b.up[2]) * worldScale;
      } else {
        const dir = dragState.axisDir2D ?? [1, 0];
        const proj = (dx * dir[0] + dy * dir[1]) / Math.max(25, dragState.pxPerM ?? (1 / worldScale));
        if (dragState.axis === 'x') nx += proj;
        else if (dragState.axis === 'y') ny += proj;
        else nz += proj;
      }
      const pos: [number, number, number] = [
        Number(Math.max(-5, Math.min(5, nx)).toFixed(2)),
        Number(Math.max(-2, Math.min(4, ny)).toFixed(2)),
        Number(Math.max(-5, Math.min(5, nz)).toFixed(2)),
      ];
      patchItem(dragState.id, { position: pos });
      activeDragHud = `Move (${dragState.axis.toUpperCase()}) · X ${pos[0].toFixed(2)}m · Y ${pos[1].toFixed(2)}m · Z ${pos[2].toFixed(2)}m`;
    } else if (dragState.mode === 'rotateItem') {
      const dDeg = dx * 0.65;
      const dVert = -dy * 0.65;
      if (dragState.axis === 'x') {
        const p = Math.max(-90, Math.min(90, Math.round(dragState.startPitch + dVert)));
        patchItem(dragState.id, { pitch: p });
        activeDragHud = `Rotate Pitch · ${p}°`;
      } else if (dragState.axis === 'y') {
        const t = wrap180(dragState.startTurn + dDeg);
        patchItem(dragState.id, { turn: t });
        activeDragHud = `Rotate Turn · ${t}°`;
      } else if (dragState.axis === 'z') {
        const r = wrap180(dragState.startRoll + dDeg);
        patchItem(dragState.id, { roll: r });
        activeDragHud = `Rotate Roll · ${r}°`;
      } else {
        const t = wrap180(dragState.startTurn + dDeg);
        const p = Math.max(-90, Math.min(90, Math.round(dragState.startPitch + dVert)));
        patchItem(dragState.id, { turn: t, pitch: p });
        activeDragHud = `Rotate · Turn ${t}° · Pitch ${p}°`;
      }
    } else if (dragState.mode === 'scaleItem') {
      const delta = (dx - dy) * 0.005;
      const next = Number(Math.max(0.15, Math.min(4, dragState.startScale * Math.exp(delta))).toFixed(2));
      patchItem(dragState.id, { scale: next });
      activeDragHud = `Scale · ${next.toFixed(2)}×`;
    } else if (dragState.mode === 'moveLight') {
      let [nx, ny, nz] = dragState.startLight.position;
      if (dragState.axis === 'free') {
        const b = camBasis;
        nx += (dx * b.right[0] - dy * b.up[0]) * worldScale * 1.15;
        ny += (dx * b.right[1] - dy * b.up[1]) * worldScale * 1.15;
        nz += (dx * b.right[2] - dy * b.up[2]) * worldScale * 1.15;
      } else {
        const dir = dragState.axisDir2D ?? [1, 0];
        const proj = (dx * dir[0] + dy * dir[1]) / Math.max(25, dragState.pxPerM ?? (1 / worldScale));
        if (dragState.axis === 'x') nx += proj;
        else if (dragState.axis === 'y') ny += proj;
        else nz += proj;
      }
      const nextL = applyLightGizmoPatch(dragState.startLight, {
        position: [
          Number(Math.max(-10, Math.min(10, nx)).toFixed(2)),
          Number(Math.max(-1, Math.min(10, ny)).toFixed(2)),
          Number(Math.max(-10, Math.min(10, nz)).toFixed(2)),
        ],
      });
      patchLight(dragState.id, nextL);
    } else if (dragState.mode === 'rotateLight') {
      const nextL = aimStageLightInCameraSpace(dragState.startLight, dragState.basis, {
        rightRad: dragState.axis === 'z' ? 0 : dx * 0.008,
        downRad: dragState.axis === 'z' ? 0 : dy * 0.008,
        rollDeltaDeg: dragState.axis === 'z' ? dx * 0.65 : 0,
      });
      patchLight(dragState.id, nextL);
    } else if (dragState.mode === 'scaleLight') {
      const factor = Math.exp((dx - dy) * 0.005);
      const nextL = applyLightGizmoPatch(dragState.startLight, { scaleUniform: factor });
      patchLight(dragState.id, nextL);
    } else if (dragState.mode === 'moveCam') {
      const b = dragState.basis;
      const s = worldScale;
      let tx = dragState.startCam.targetX;
      let ty = dragState.startCam.targetY;
      let tz = dragState.startCam.targetZ;
      let dist = dragState.startCam.distance;
      if (dragState.axis === 'free') {
        tx += (dx * b.right[0] - dy * b.up[0]) * s;
        ty += (dx * b.right[1] - dy * b.up[1]) * s;
        tz += (dx * b.right[2] - dy * b.up[2]) * s;
      } else {
        const dir = dragState.axisDir2D ?? [1, 0];
        const proj = (dx * dir[0] + dy * dir[1]) / Math.max(25, dragState.pxPerM ?? (1 / s));
        if (dragState.axis === 'x') tx += proj;
        else if (dragState.axis === 'y') ty += proj;
        else tz += proj;
      }
      scene = {
        ...scene,
        camera: {
          ...scene.camera,
          targetX: Number(Math.max(-6, Math.min(6, tx)).toFixed(2)),
          targetY: Number(Math.max(-2, Math.min(5, ty)).toFixed(2)),
          targetZ: Number(Math.max(-6, Math.min(6, tz)).toFixed(2)),
          distance: Number(dist.toFixed(2)),
        },
      };
      activeDragHud = `Cam Target · X ${tx.toFixed(2)}m · Y ${ty.toFixed(2)}m · Z ${tz.toFixed(2)}m`;
    } else if (dragState.mode === 'rotateCam') {
      const raw = dragState.startCam.orbit - dx * 0.007;
      const wrapped = ((((raw + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI;
      const h = Math.max(-2.5, Math.min(5, dragState.startCam.height + dy * 0.012));
      const roll = dragState.axis === 'z'
        ? Math.max(-45, Math.min(45, Math.round(dragState.startCam.roll + dx * 0.35)))
        : dragState.startCam.roll;
      scene = {
        ...scene,
        camera: {
          ...scene.camera,
          orbit: dragState.axis === 'z' ? dragState.startCam.orbit : Number(wrapped.toFixed(3)),
          height: dragState.axis === 'z' ? dragState.startCam.height : Number(h.toFixed(3)),
          roll,
        },
      };
    } else if (dragState.mode === 'scaleCam') {
      const nextLens = Math.round(Math.max(18, Math.min(135, dragState.startLens * Math.exp((dx - dy) * 0.004))));
      scene = { ...scene, camera: { ...scene.camera, lens: nextLens } };
    }
  }

  function onVpUp() {
    if (dragState?.mode === 'paint3d') {
      const itemId = dragState.itemId;
      const pts = liveStrokePts;
      liveStrokePts = [];
      if (pts.length >= 2) {
        const cur = scene.items.find((it): it is CreatorLightPaintItem => it.id === itemId && it.kind === 'lightpaint');
        if (cur) {
          const newStroke: LightPaintStroke3D = {
            id: `lp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
            color: [...cur.brushColor] as [number, number, number],
            width: cur.brushWidth,
            brushStyle: cur.brushStyle,
            glow: 1.0,
            animMode: cur.animMode,
            points: resampleStroke3D(pts),
          };
          const nextStrokes = [...cur.strokes.slice(-15), newStroke];
          selectedStrokeId = newStroke.id;
          patchItem(cur.id, { strokes: nextStrokes });
          statusMsg = `Painted 3D stroke #${nextStrokes.length} (${cur.symmetry}× symmetry)`;
        }
      }
    }
    dragState = null;
    activeDragHud = '';
    window.removeEventListener('pointermove', onVpMove);
    window.removeEventListener('pointerup', onVpUp);
    window.removeEventListener('pointercancel', onVpUp);
  }

  function onVpWheel(e: WheelEvent) {
    e.preventDefault();
    if (paintMode) {
      const lp = activeLightPaint();
      if (lp) {
        const nextDepth = Number(Math.max(1.2, Math.min(10, (lp.paintDepth || 3.6) + e.deltaY * 0.004)).toFixed(2));
        patchItem(lp.id, { paintDepth: nextDepth });
        statusMsg = `Paint plane depth: ${nextDepth.toFixed(2)}m`;
        return;
      }
    }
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
      const freshGraph = compileCreatorToGraph(scene);
      const graphWithControls = autoControls({
        ...freshGraph,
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
      const loopTag = compiled.bundle?.manifest.loop === 'exact' ? ' · Exact Perfect Loop' : '';
      statusMsg = `Saved "${label}"${loopTag} (${compiled.bundle?.manifest.controls.length ?? 0} live controls)`;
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
    const g = autoControls(compileCreatorToGraph(scene));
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
    const ch = (i: number) => {
      const n = parseInt(h.slice(i, i + 2), 16);
      return Number.isNaN(n) ? 255 : Math.max(0, Math.min(255, n));
    };
    return [ch(0), ch(2), ch(4)];
  };
  const interactionTag = (it: CreatorItem) =>
    it.interaction === 'repel' ? '⇄' : it.interaction === 'surface' ? '⤓' : it.interaction === 'collide' ? '◈' : it.interaction === 'attract' ? '◎' : '';
</script>

<svelte:window onkeydown={onCreatorKeyDown} />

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
    <button class="act-btn" onclick={newBlankScene} title="Clear everything and start from a blank 3D canvas">
      <svg class="ga-ic" viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5z"/><path d="M14 3v5h5"/><path d="M12 11v6M9 14h6"/></svg>
      New
    </button>
    <div class="bar-seg" role="group" aria-label="Undo and redo">
      <button disabled={undoStack.length === 0} onclick={undoCreator} title="Undo (Cmd/Ctrl+Z)">
        <svg class="ga-ic" viewBox="0 0 24 24"><path d="M9 14L4 9l5-5"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>
      </button>
      <button disabled={redoStack.length === 0} onclick={redoCreator} title="Redo (Cmd/Ctrl+Shift+Z)">
        <svg class="ga-ic" viewBox="0 0 24 24"><path d="M15 14l5-5-5-5"/><path d="M4 20v-7a4 4 0 0 1 4-4h12"/></svg>
      </button>
    </div>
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
    <div class="bar-seg" role="group" aria-label="Perfect Loop video gen mode">
      <button
        class:on={!!scene.perfectLoop}
        onclick={togglePerfectLoop}
        title="Perfect Loop Video Gen Mode: restricts items, forces & FX to 100% seamless loopable options"
      >
        <svg class="ga-ic" viewBox="0 0 24 24"><path d="M17 2l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>
        Loop
      </button>
      {#if scene.perfectLoop}
        <select
          class="loop-sel"
          aria-label="Loop duration"
          value={scene.loopDuration ?? 8}
          onchange={(e) => {
            const dur = Number(e.currentTarget.value);
            scene = { ...scene, loopDuration: dur, camera: { ...scene.camera, dollyPeriod: dur } };
          }}
        >
          {#each [4, 8, 12, 16, 24, 32] as secs}
            <option value={secs}>{secs}s</option>
          {/each}
        </select>
      {/if}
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
            <svg class="ga-ic" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a13 13 0 0 1 0 18M12 3a13 13 0 0 0 0 18"/></svg>
            WORLD &amp; BACKDROP
          </span>
          <button class="mini-btn" onclick={() => (inspectorTab = 'world')}>Edit →</button>
        </div>
        <select
          class="c-select"
          aria-label="Active world backdrop"
          value={activeWorld.mode}
          onchange={(e) => setWorldMode(e.currentTarget.value as CreatorWorldBackdropMode)}
        >
          {#each CREATOR_BACKDROP_WORLD_OPTIONS as w (w.value)}
            <option value={w.value}>{w.label}</option>
          {/each}
        </select>
        <div class="chip-grid">
          <button class="add-chip" class:on={activeWorld.mode === 'studio'} onclick={() => setWorldMode('studio')}>Studio Sky</button>
          <button class="add-chip" class:on={activeWorld.mode === 'mercurial:ocean'} onclick={() => setWorldMode('mercurial:ocean')}>Ocean</button>
          <button class="add-chip" class:on={activeWorld.mode === 'mercurial:space'} onclick={() => setWorldMode('mercurial:space')}>Deep Space</button>
          <button class="add-chip" class:on={activeWorld.mode === 'ink:forge-signal-pass'} onclick={() => setWorldMode('ink:forge-signal-pass')}>Signal Pass</button>
          <button class="add-chip" class:on={activeWorld.mode === 'ink:forge-black-rain'} onclick={() => setWorldMode('ink:forge-black-rain')}>Black Rain</button>
        </div>
        <div class="card-sub" style="margin-top:6px;">360° ANIMATED 3D SKYDOME</div>
        <select
          class="c-select"
          aria-label="360 animated 3D skydome"
          value={scene.skydome?.mode ?? 'none'}
          onchange={(e) => setSkydomeMode(e.currentTarget.value as StageSkydomeMode)}
        >
          {#each CREATOR_SKYDOME_OPTIONS as sk (sk.value)}
            <option value={sk.value}>{sk.label}</option>
          {/each}
        </select>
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
          <button class="add-chip" disabled={loadingAsset} onclick={() => modelInputEl?.click()}>
            <svg class="ga-ic" viewBox="0 0 24 24"><path d="M12 15V4M8 8l4-4 4 4"/><path d="M4 17v2a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-2"/></svg>
            {loadingAsset ? 'Loading…' : 'Load 3D Model…'}
          </button>
          <button class="add-chip" onclick={() => splatInputEl?.click()}>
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
            3D &amp; FRONTIER FORMS ({CREATOR_FORM_OPTIONS.length})
          </span>
        </div>
        <div class="add-form-row">
          <select class="c-select" bind:value={addFormPick} aria-label="Pick procedural form">
            {#each CREATOR_FORM_OPTIONS as f (f.value)}
              <option value={f.value}>{f.label} ({f.category})</option>
            {/each}
          </select>
          <button class="add-chip add-btn" onclick={() => addForm(addFormPick)}>+ Add</button>
        </div>
        <div class="chip-grid">
          <button class="add-chip" onclick={() => addForm('seaAnemone')} title="Abyssal Sea Anemone + Bioluminescent GPU Strand Hair waves">+ Sea Anemone</button>
          <button class="add-chip" onclick={() => addLightPainting('spiral-halo', true)} title="Paint glowing 3D sculptural ribbons directly in space">+ 3D Light Paint</button>
          <button class="add-chip" onclick={() => addForm('fractal3d')}>+ 3D Fractal</button>
          <button class="add-chip" onclick={() => addForm('terrainOcean')}>+ Terrain / Ocean</button>
          <button class="add-chip" onclick={() => addForm('organicGrowth')}>+ Coral / Growth</button>
          <button class="add-chip" onclick={() => addForm('phaseCity')}>+ Cityscape</button>
          {#each CREATOR_FORM_OPTIONS.slice(0, 4) as f (f.value)}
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
          <button class="add-chip" disabled={!!scene.perfectLoop} title={scene.perfectLoop ? 'Disabled in Perfect Loop Mode (stateful boids swarm)' : 'Add GPU Dust Swarm'} onclick={() => addParticles('swarm')}>+ Dust Swarm</button>
          <button class="add-chip" onclick={addSdf}>+ Boolean SDF</button>
          <button class="add-chip" disabled={!!scene.perfectLoop} title={scene.perfectLoop ? 'Disabled in Perfect Loop Mode (stateful sim)' : 'Add Zero-G Goo'} onclick={addGoo}>+ Zero-G Goo</button>
          <button class="add-chip" disabled={!!scene.perfectLoop} title={scene.perfectLoop ? 'Disabled in Perfect Loop Mode (stateful sim)' : 'Add draped XPBD Velvet/Silk Cloth'} onclick={addCloth}>+ XPBD Cloth</button>
          <button class="add-chip" disabled={!!scene.perfectLoop} title={scene.perfectLoop ? 'Disabled in Perfect Loop Mode (stateful sim)' : 'Add MLS-MPM Liquid Pour'} onclick={addLiquid}>+ Liquid Pour</button>
          <button class="add-chip" onclick={() => addSurface('plane')}>+ Mirror Floor</button>
          <button class="add-chip" onclick={() => addSurface('cube')}>+ Plinth</button>
          <button class="add-chip" onclick={() => addSurface('sphere')}>+ Mirror Orb</button>
        </div>
      </section>

      <section class="card">
        <div class="card-head">
          <span class="card-title">
            <svg class="ga-ic" viewBox="0 0 24 24"><path d="M12 2l3 7h7l-5.5 4.2 2.1 7L12 16l-6.6 4.2 2.1-7L2 9h7l3-7z"/></svg>
            HERO 3D GENERATORS
          </span>
        </div>
        <div class="chip-grid">
          <button class="add-chip" onclick={() => addHeroFlagship('v3:v3-soft-signal')} title="Add Soft Signal GPU Strand Hair Ball">
            + Hair Ball
          </button>
          {#each CREATOR_HERO_FLAGSHIP_OPTIONS.filter((h) => h.value !== 'v3:v3-soft-signal') as h (h.value)}
            <button class="add-chip" onclick={() => addHeroFlagship(h.value)}>
              + {h.label.split(' (')[0]}
            </button>
          {/each}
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
              {:else if item.kind === 'world'}
                <circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5a12 12 0 0 1 0 17M12 3.5a12 12 0 0 0 0 17"/>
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
        class:paint-cursor={paintMode}
        bind:this={vpEl}
        onpointerdown={onVpDown}
        oncontextmenu={(e) => { if (paintMode) e.preventDefault(); }}
        onwheel={onVpWheel}
      >
        <!-- Exact 16:9 locked frame so the 3D Metal render, grid & gizmo match pixel-for-pixel -->
        <div class="vp-frame" bind:this={vpFrameEl} style="width:{vpFrameW}px; height:{vpFrameH}px;">
          <div class="monitor-wrap">
            <Monitor
              chromeless
              width={previewHd ? 1280 : 640}
              height={previewHd ? 720 : 360}
              scene={baseNativeScene ? 'creator-live' : ''}
              liveScene={() => liveSceneObj}
              label={scene.name || '3D Specter'}
              onframe={(jpeg) => { latestThumb = jpeg; }}
            />
          </div>

          <svg class="vp-overlay" viewBox="0 0 {vpFrameW} {vpFrameH}" width={vpFrameW} height={vpFrameH}>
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

            {#if showHandles && !paintMode}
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
                  {@const anc = itemWorldAnchor(item)}
                  {@const p = projector.project(anc)}
                  {@const foot = projector.project([anc[0], 0, anc[2]])}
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

              {#if gizmoGeo}
                <g class="gizmo-3d">
                  {#if gizmoMode === 'move'}
                    {#if gizmoGeo.x.visible}
                      <g class="gz-axis ax-x" onpointerdown={(e) => startGizmoDrag('x', e)}>
                        <line class="hit" x1={gizmoGeo.o.x} y1={gizmoGeo.o.y} x2={gizmoGeo.x.x} y2={gizmoGeo.x.y} />
                        <line class="vis" x1={gizmoGeo.o.x} y1={gizmoGeo.o.y} x2={gizmoGeo.x.x} y2={gizmoGeo.x.y} />
                        <circle cx={gizmoGeo.x.x} cy={gizmoGeo.x.y} r="6.5" />
                        <text x={gizmoGeo.x.x + 9} y={gizmoGeo.x.y + 3}>X</text>
                      </g>
                    {/if}
                    {#if gizmoGeo.y.visible}
                      <g class="gz-axis ax-y" onpointerdown={(e) => startGizmoDrag('y', e)}>
                        <line class="hit" x1={gizmoGeo.o.x} y1={gizmoGeo.o.y} x2={gizmoGeo.y.x} y2={gizmoGeo.y.y} />
                        <line class="vis" x1={gizmoGeo.o.x} y1={gizmoGeo.o.y} x2={gizmoGeo.y.x} y2={gizmoGeo.y.y} />
                        <circle cx={gizmoGeo.y.x} cy={gizmoGeo.y.y} r="6.5" />
                        <text x={gizmoGeo.y.x + 9} y={gizmoGeo.y.y + 3}>Y</text>
                      </g>
                    {/if}
                    {#if gizmoGeo.z.visible}
                      <g class="gz-axis ax-z" onpointerdown={(e) => startGizmoDrag('z', e)}>
                        <line class="hit" x1={gizmoGeo.o.x} y1={gizmoGeo.o.y} x2={gizmoGeo.z.x} y2={gizmoGeo.z.y} />
                        <line class="vis" x1={gizmoGeo.o.x} y1={gizmoGeo.o.y} x2={gizmoGeo.z.x} y2={gizmoGeo.z.y} />
                        <circle cx={gizmoGeo.z.x} cy={gizmoGeo.z.y} r="6.5" />
                        <text x={gizmoGeo.z.x + 9} y={gizmoGeo.z.y + 3}>Z</text>
                      </g>
                    {/if}
                    <rect
                      class="gz-center"
                      x={gizmoGeo.o.x - 8}
                      y={gizmoGeo.o.y - 8}
                      width="16"
                      height="16"
                      rx="2.5"
                      onpointerdown={(e) => startGizmoDrag('free', e)}
                    />
                  {:else if gizmoMode === 'rotate'}
                    <g class="gz-ring ax-x" onpointerdown={(e) => startGizmoDrag('x', e)}>
                      <polyline class="hit" points={gizmoGeo.ringX} />
                      <polyline class="vis" points={gizmoGeo.ringX} />
                    </g>
                    <g class="gz-ring ax-y" onpointerdown={(e) => startGizmoDrag('y', e)}>
                      <polyline class="hit" points={gizmoGeo.ringY} />
                      <polyline class="vis" points={gizmoGeo.ringY} />
                    </g>
                    <g class="gz-ring ax-z" onpointerdown={(e) => startGizmoDrag('z', e)}>
                      <polyline class="hit" points={gizmoGeo.ringZ} />
                      <polyline class="vis" points={gizmoGeo.ringZ} />
                    </g>
                    <circle
                      class="gz-free-ring"
                      cx={gizmoGeo.o.x}
                      cy={gizmoGeo.o.y}
                      r="16"
                      onpointerdown={(e) => startGizmoDrag('free', e)}
                    />
                  {:else}
                    {#if gizmoGeo.x.visible}
                      <g class="gz-axis ax-x" onpointerdown={(e) => startGizmoDrag('x', e)}>
                        <line class="hit" x1={gizmoGeo.o.x} y1={gizmoGeo.o.y} x2={gizmoGeo.x.x} y2={gizmoGeo.x.y} />
                        <line class="vis" x1={gizmoGeo.o.x} y1={gizmoGeo.o.y} x2={gizmoGeo.x.x} y2={gizmoGeo.x.y} />
                        <rect x={gizmoGeo.x.x - 5.5} y={gizmoGeo.x.y - 5.5} width="11" height="11" rx="1.5" />
                      </g>
                    {/if}
                    {#if gizmoGeo.y.visible}
                      <g class="gz-axis ax-y" onpointerdown={(e) => startGizmoDrag('y', e)}>
                        <line class="hit" x1={gizmoGeo.o.x} y1={gizmoGeo.o.y} x2={gizmoGeo.y.x} y2={gizmoGeo.y.y} />
                        <line class="vis" x1={gizmoGeo.o.x} y1={gizmoGeo.o.y} x2={gizmoGeo.y.x} y2={gizmoGeo.y.y} />
                        <rect x={gizmoGeo.y.x - 5.5} y={gizmoGeo.y.y - 5.5} width="11" height="11" rx="1.5" />
                      </g>
                    {/if}
                    {#if gizmoGeo.z.visible}
                      <g class="gz-axis ax-z" onpointerdown={(e) => startGizmoDrag('z', e)}>
                        <line class="hit" x1={gizmoGeo.o.x} y1={gizmoGeo.o.y} x2={gizmoGeo.z.x} y2={gizmoGeo.z.y} />
                        <line class="vis" x1={gizmoGeo.o.x} y1={gizmoGeo.o.y} x2={gizmoGeo.z.x} y2={gizmoGeo.z.y} />
                        <rect x={gizmoGeo.z.x - 5.5} y={gizmoGeo.z.y - 5.5} width="11" height="11" rx="1.5" />
                      </g>
                    {/if}
                    <circle
                      class="gz-free-ring"
                      cx={gizmoGeo.o.x}
                      cy={gizmoGeo.o.y}
                      r="26"
                      onpointerdown={(e) => startGizmoDrag('free', e)}
                    />
                  {/if}
                </g>
              {/if}
            {/if}
            {#if paintMode}
              {@const paintLpGrid = activeLightPaint()}
              {@const pBasisGrid = buildPaintCameraBasis(scene.camera, Math.max(0.2, vpFrameW / Math.max(1, vpFrameH)))}
              {@const pDepthGrid = Math.max(1.2, Math.min(10, paintLpGrid?.paintDepth || scene.camera.distance * 0.88))}
              {@const pGridSegs = buildPaintCanvasGrid(pBasisGrid, pDepthGrid, paintPlaneMode, [scene.camera.targetX ?? 0, scene.camera.targetY ?? 1.0, scene.camera.targetZ ?? 0])}
              <g class="paint-canvas-grid" pointer-events="none">
                {#each pGridSegs as seg}
                  {@const pa = projectPoint3D(seg.a, pBasisGrid, vpFrameW, vpFrameH)}
                  {@const pb = projectPoint3D(seg.b, pBasisGrid, vpFrameW, vpFrameH)}
                  {#if pa && pb}
                    <line
                      x1={pa.x}
                      y1={pa.y}
                      x2={pb.x}
                      y2={pb.y}
                      stroke={seg.major ? 'rgba(66, 232, 255, 0.42)' : 'rgba(82, 168, 255, 0.18)'}
                      stroke-width={seg.major ? '1.3' : '0.9'}
                      stroke-dasharray={seg.major ? undefined : '3 4'}
                    />
                  {/if}
                {/each}
              </g>
            {/if}
            {#if liveStrokePts.length >= 2}
              {@const paintLp = activeLightPaint()}
              {@const paintBasis = buildPaintCameraBasis(scene.camera, Math.max(0.2, vpFrameW / Math.max(1, vpFrameH)))}
              {@const symCount = Math.max(1, Math.min(8, Math.round(paintLp?.symmetry ?? 1)))}
              {@const strokeCol = paintLp ? `rgb(${paintLp.brushColor[0]},${paintLp.brushColor[1]},${paintLp.brushColor[2]})` : '#38e8ff'}
              <g class="live-paint-preview" pointer-events="none">
                {#each Array.from({ length: symCount }, (_, si) => si) as si (si)}
                  {@const ang = (si / symCount) * Math.PI * 2}
                  {@const ca = Math.cos(ang)}
                  {@const sa = Math.sin(ang)}
                  {@const poly = liveStrokePts
                    .map((pt) => {
                      const rot: [number, number, number] = [pt[0] * ca + pt[2] * sa, pt[1], -pt[0] * sa + pt[2] * ca];
                      const p2 = projectPoint3D(rot, paintBasis, vpFrameW, vpFrameH);
                      return p2 ? `${p2.x.toFixed(1)},${p2.y.toFixed(1)}` : '';
                    })
                    .filter(Boolean)
                    .join(' ')}
                  {#if poly}
                    <polyline points={poly} fill="none" stroke={strokeCol} stroke-width="6" stroke-linecap="round" stroke-linejoin="round" opacity="0.32" />
                    <polyline points={poly} fill="none" stroke={strokeCol} stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" opacity="0.95" />
                  {/if}
                {/each}
              </g>
            {/if}
          </svg>
        </div>

        <!-- Floating 3D Gizmo Toolbar (Target selectors + Move W / Rotate E / Scale S / Reset F) -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="gizmo-bar" onpointerdown={(e) => e.stopPropagation()}>
          <select
            class="gz-select"
            class:active={selectedTarget === 'item'}
            aria-label="Select item for 3D gizmo"
            value={selectedTarget === 'item' ? (selectedItem?.id ?? '') : ''}
            onchange={(e) => {
              const id = e.currentTarget.value;
              if (id) { paintMode = false; selectedItemId = id; selectedTarget = 'item'; inspectorTab = 'item'; }
            }}
          >
            <option value="" disabled>Items ({scene.items.length})</option>
            {#each scene.items as it, idx (it.id)}
              <option value={it.id}>{idx + 1}. {it.label}</option>
            {/each}
          </select>
          <select
            class="gz-select"
            class:active={selectedTarget === 'light'}
            aria-label="Select light for 3D gizmo"
            value={selectedTarget === 'light' ? (selectedLight?.id ?? '') : ''}
            onchange={(e) => {
              const id = e.currentTarget.value;
              if (id) { paintMode = false; selectedLightId = id; selectedTarget = 'light'; inspectorTab = 'lighting'; }
            }}
          >
            <option value="" disabled>Lights ({scene.lights.length})</option>
            {#each scene.lights as l (l.id)}
              <option value={l.id}>{l.label}</option>
            {/each}
          </select>
          <button
            class="gz-btn"
            class:on={!paintMode && selectedTarget === 'camera'}
            onclick={() => { paintMode = false; selectedTarget = 'camera'; inspectorTab = 'camera'; }}
            title="Select Scene Camera for 3D gizmo"
          >
            <svg class="ga-ic" viewBox="0 0 24 24"><path d="M3 8a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8z"/><path d="M16 10l5-3v10l-5-3"/></svg>
            Cam
          </button>
          <span class="gz-sep"></span>
          <button class="gz-btn" class:on={!paintMode && gizmoMode === 'move'} onclick={() => { paintMode = false; gizmoMode = 'move'; }} title="Move (W)">
            <svg class="ga-ic" viewBox="0 0 24 24"><path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/></svg>
            Move <kbd>W</kbd>
          </button>
          <button class="gz-btn" class:on={!paintMode && gizmoMode === 'rotate'} onclick={() => { paintMode = false; gizmoMode = 'rotate'; }} title="Rotate (E)">
            <svg class="ga-ic" viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-3.2-6.9"/><path d="M21 3v6h-6"/></svg>
            Rotate <kbd>E</kbd>
          </button>
          <button class="gz-btn" class:on={!paintMode && gizmoMode === 'scale'} onclick={() => { paintMode = false; gizmoMode = 'scale'; }} title="Scale (S)">
            <svg class="ga-ic" viewBox="0 0 24 24"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>
            Scale <kbd>S</kbd>
          </button>
          <button
            class="gz-btn"
            class:on={paintMode}
            onclick={() => {
              paintMode = !paintMode;
              if (paintMode) {
                const lp = ensureLightPaintItem();
                selectedItemId = lp.id;
                selectedTarget = 'item';
                inspectorTab = 'item';
                statusMsg = 'Paint 3D mode ON — drag in viewport to paint light ribbons (Scroll = depth)';
              } else {
                statusMsg = 'Paint 3D mode OFF';
              }
            }}
            title="Paint 3D Light Ribbons in Space (B)"
          >
            <svg class="ga-ic" viewBox="0 0 24 24"><path d="M18.5 3.5a2.1 2.1 0 0 1 3 3L10 18l-5 1 1-5L18.5 3.5z"/><path d="M4 20c2 0 3.5-1 4.5-2.5"/></svg>
            Paint 3D <kbd>B</kbd>
          </button>
          <button class="gz-btn" onclick={resetSelectedTransform} title="Reset selected transform (F)">
            <svg class="ga-ic" viewBox="0 0 24 24"><circle cx="12" cy="12" r="7"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>
            <kbd>F</kbd>
          </button>
        </div>

        {#if paintMode}
          {@const barLp = activeLightPaint()}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div class="paint-studio-bar" onpointerdown={(e) => e.stopPropagation()}>
            <select
              class="gz-select"
              aria-label="3D paint plane orientation"
              value={paintPlaneMode}
              onchange={(e) => (paintPlaneMode = e.currentTarget.value as LightPaintPlaneMode)}
            >
              {#each LIGHT_PAINT_PLANE_OPTIONS as pl (pl.value)}
                <option value={pl.value}>{pl.label}</option>
              {/each}
            </select>
            <button class="gz-btn" class:on={paintFreezeScene} onclick={() => (paintFreezeScene = !paintFreezeScene)} title="Freeze scene motion while painting in 3D">
              {paintFreezeScene ? '❄ Frozen' : '▶ Live'}
            </button>
            <button class="gz-btn" class:on={paintWireframeRef} onclick={() => (paintWireframeRef = !paintWireframeRef)} title="Show 3D models as wireframe reference while painting">
              Wireframe Ref
            </button>
            {#if barLp}
              <button class="gz-btn" disabled={barLp.strokes.length === 0} onclick={() => undoLightPaintStroke(barLp)} title="Undo last 3D stroke">
                Undo Stroke
              </button>
              <button class="gz-btn" disabled={barLp.strokes.length === 0} onclick={() => clearLightPaintStrokes(barLp)} title="Clear painted strokes">
                Clear ({barLp.strokes.length})
              </button>
            {/if}
          </div>
        {/if}

        {#if activeDragHud}
          <div class="drag-hud">{activeDragHud}</div>
        {/if}

        {#if compiledResult.issues.length > 0}
          <div class="compile-warn">{compiledResult.issues[0].message}</div>
        {/if}
      </div>

      <footer class="c-hud">
        <span>
          {#if paintMode}
            Paint 3D: Left-Drag to paint · Right-Drag / Alt-Drag: Orbit 3D · Scroll: Plane Depth · B: Exit
          {:else}
            Drag: Orbit · Shift+Drag: Pan · Scroll: Zoom · W Move · E Rotate · S Scale · B Paint 3D · F Reset
          {/if}
        </span>
        <span class="mono">{scene.camera.lens}mm ({scene.camera.sensorWidth ?? 36}mm) · f/{scene.camera.fStop.toFixed(1)} · {scene.camera.distance.toFixed(1)}m</span>
      </footer>
    </main>

    <!-- RIGHT RAIL: Contextual Inspector with Per-Param [✓] Publish Checkboxes -->
    <aside class="c-rail right">
      <div class="tab-bar">
        <button class:on={inspectorTab === 'item'} onclick={() => (inspectorTab = 'item')}>Item</button>
        <button class:on={inspectorTab === 'world'} onclick={() => (inspectorTab = 'world')}>World</button>
        <button class:on={inspectorTab === 'lighting'} onclick={() => (inspectorTab = 'lighting')}>Light</button>
        <button class:on={inspectorTab === 'camera'} onclick={() => (inspectorTab = 'camera')}>Cam</button>
        <button class:on={inspectorTab === 'fx'} onclick={() => (inspectorTab = 'fx')}>
          FX{#if activeFxCount > 0} ({activeFxCount}){/if}
        </button>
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
                <select class="c-select" value={form.formType} onchange={(e) => {
                  const nextType = e.currentTarget.value as CreatorFormType;
                  const defPreset = FRONTIER_FORM_PRESETS[nextType]?.[0]?.value;
                  patchItem(form.id, { formType: nextType, ...(defPreset ? { preset: defPreset } : { preset: undefined }) });
                }}>
                  {#each CREATOR_FORM_OPTIONS as opt (opt.value)}
                    <option value={opt.value}>{opt.label}</option>
                  {/each}
                </select>
              </label>
              {#if FRONTIER_FORM_PRESETS[form.formType]}
                <label class="f-row">
                  <span>Architecture / Species</span>
                  <select class="c-select" value={form.preset ?? FRONTIER_FORM_PRESETS[form.formType][0].value} onchange={(e) => patchItem(form.id, { preset: e.currentTarget.value })}>
                    {#each FRONTIER_FORM_PRESETS[form.formType] as p (p.value)}
                      <option value={p.value}>{p.label}</option>
                    {/each}
                  </select>
                </label>
              {/if}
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
              <label class="chk-row">
                <input type="checkbox" checked={!!form.furCoat} onchange={(e) => patchItem(form.id, { furCoat: e.currentTarget.checked })} />
                <span>Coat with GPU Strand Hair / Fur</span>
              </label>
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
              <label class="chk-row">
                <input type="checkbox" checked={!!sdf.furCoat} onchange={(e) => patchItem(sdf.id, { furCoat: e.currentTarget.checked })} />
                <span>Coat with GPU Strand Hair / Fur</span>
              </label>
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
                <label class="f-row">
                  <span>Particle Coat (Hair / Fabric / Finish)</span>
                  <select class="c-select" value={pt.particleCoat ?? 'standard'} onchange={(e) => patchItem(pt.id, { particleCoat: e.currentTarget.value })}>
                    <option value="standard">Standard Gradient</option>
                    <option value="hair">Hairy Filaments (Fiber Strands)</option>
                    <option value="fabric">Woven Fabric Spheres (Soft Sheen)</option>
                    <option value="mirror">Liquid Mirror Spheres</option>
                    <option value="glass">Refractive Glass Spheres</option>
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
                <span>Fabric Material</span>
                <select class="c-select" value={cl.finish} onchange={(e) => patchItem(cl.id, { finish: e.currentTarget.value })}>
                  <option value="velvet">Velvet</option>
                  <option value="silk">Silk</option>
                  <option value="satin">Satin</option>
                  <option value="wool">Wool</option>
                  <option value="felt">Felt</option>
                  <option value="denim">Denim Twill</option>
                  <option value="cotton">Cotton</option>
                  <option value="linen">Linen</option>
                  <option value="iridescent">Iridescent Foil</option>
                  <option value="chrome">Liquid Chrome</option>
                </select>
              </label>
              <label class="f-row">
                <span>Pinning</span>
                <select class="c-select" value={cl.pin} onchange={(e) => patchItem(cl.id, { pin: e.currentTarget.value })}>
                  <option value="top">Top Edge Curtain</option>
                  <option value="corners">Top Corners Swag</option>
                  <option value="none">Free Falling</option>
                </select>
              </label>
              <label class="f-row">
                <span>Start Drape</span>
                <select class="c-select" value={cl.lay ?? 'hang'} onchange={(e) => patchItem(cl.id, { lay: e.currentTarget.value })}>
                  <option value="hang">Hanging Curtain</option>
                  <option value="flat">Lying Flat (Drape Over Object)</option>
                </select>
              </label>
              <div class="s-row"><span>Width <b>{(cl.width ?? 2.4).toFixed(2)}m</b></span><input type="range" min="0.5" max="5" step="0.1" value={cl.width ?? 2.4} oninput={(e) => patchItem(cl.id, { width: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Drop Length <b>{(cl.drop ?? 2.1).toFixed(2)}m</b></span><input type="range" min="0.5" max="4.5" step="0.1" value={cl.drop ?? 2.1} oninput={(e) => patchItem(cl.id, { drop: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>{@render pubBox('wind')} Wind Side (X) <b>{cl.wind.toFixed(2)}</b></span><input type="range" min="-4" max="4" step="0.05" value={cl.wind} oninput={(e) => patchItem(cl.id, { wind: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>{@render pubBox('windZ')} Wind Depth (Z) <b>{(cl.windZ ?? 0.85).toFixed(2)}</b></span><input type="range" min="-4" max="4" step="0.05" value={cl.windZ ?? 0.85} oninput={(e) => patchItem(cl.id, { windZ: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>{@render pubBox('bend')} Softness / Drape <b>{cl.bend.toFixed(2)}</b></span><input type="range" min="0.05" max="1" step="0.02" value={cl.bend} oninput={(e) => patchItem(cl.id, { bend: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Stretch <b>{cl.stretch.toFixed(2)}</b></span><input type="range" min="0" max="0.5" step="0.01" value={cl.stretch} oninput={(e) => patchItem(cl.id, { stretch: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Roughness <b>{(cl.roughness ?? 0.48).toFixed(2)}</b></span><input type="range" min="0.04" max="1" step="0.02" value={cl.roughness ?? 0.48} oninput={(e) => patchItem(cl.id, { roughness: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Backlight SSS <b>{(cl.sss ?? 0.38).toFixed(2)}</b></span><input type="range" min="0" max="1" step="0.02" value={cl.sss ?? 0.38} oninput={(e) => patchItem(cl.id, { sss: Number(e.currentTarget.value) })} /></div>
              <div class="color-row">{@render pubBox('color')}<span>Fabric Color</span><input type="color" value={rgbToHex(cl.color)} oninput={(e) => patchItem(cl.id, { color: hexToRgb(e.currentTarget.value) })} /></div>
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
                  <option value="plane">Floor Plane</option>
                  <option value="cube">Plinth / Wall</option>
                  <option value="sphere">Sphere / Orb (Goo Collider)</option>
                </select>
              </label>
              <label class="f-row">
                <span>Surface Fabric / Hair / Finish</span>
                <select class="c-select" value={sf.material ?? 'custom'} onchange={(e) => patchItem(sf.id, { material: e.currentTarget.value })}>
                  <option value="custom">Custom Metal / Roughness</option>
                  {#each CREATOR_MATERIAL_OPTIONS as opt (opt.value)}
                    <option value={opt.value}>{opt.label}</option>
                  {/each}
                </select>
              </label>
              {#if sf.shape === 'sphere'}
                <label class="chk-row">
                  <input type="checkbox" checked={!!sf.furCoat} onchange={(e) => patchItem(sf.id, { furCoat: e.currentTarget.checked })} />
                  <span>Grow GPU Strand Hair / Fur on Sphere</span>
                </label>
              {/if}
              <div class="s-row"><span>Metallic <b>{sf.metallic.toFixed(2)}</b></span><input type="range" min="0" max="1" step="0.02" value={sf.metallic} oninput={(e) => patchItem(sf.id, { metallic: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Roughness <b>{sf.roughness.toFixed(2)}</b></span><input type="range" min="0.02" max="1" step="0.02" value={sf.roughness} oninput={(e) => patchItem(sf.id, { roughness: Number(e.currentTarget.value) })} /></div>
              <div class="color-row"><span>Color</span><input type="color" value={rgbToHex(sf.color)} oninput={(e) => patchItem(sf.id, { color: hexToRgb(e.currentTarget.value) })} /></div>
            {:else if selectedItem.kind === 'world'}
              {@const w = selectedItem as CreatorWorldItem}
              <label class="f-row">
                <span>World / Flagship Generator</span>
                <select class="c-select" value={w.worldKind} onchange={(e) => patchItem(w.id, { worldKind: e.currentTarget.value })}>
                  {#each CREATOR_WORLD_OPTIONS as opt (opt.value)}
                    <option value={opt.value} disabled={!!scene.perfectLoop && !opt.value.startsWith('v3:')}>{opt.label}{scene.perfectLoop && !opt.value.startsWith('v3:') ? ' (non-loop)' : ''}</option>
                  {/each}
                </select>
              </label>
              {#if w.worldKind.startsWith('ink:')}
                <div class="s-row"><span>Travel Speed <b>{w.travel.toFixed(2)}</b></span><input type="range" min="-2" max="2" step="0.05" value={w.travel} oninput={(e) => patchItem(w.id, { travel: Number(e.currentTarget.value) })} /></div>
                <div class="s-row"><span>Weather / Rain <b>{Math.round(w.weather * 100)}%</b></span><input type="range" min="0" max="1" step="0.02" value={w.weather} oninput={(e) => patchItem(w.id, { weather: Number(e.currentTarget.value) })} /></div>
                <div class="s-row"><span>Contrast <b>{w.contrast.toFixed(2)}</b></span><input type="range" min="0.6" max="1.8" step="0.02" value={w.contrast} oninput={(e) => patchItem(w.id, { contrast: Number(e.currentTarget.value) })} /></div>
                <div class="s-row"><span>Ink Bleed <b>{w.bleed.toFixed(2)}</b></span><input type="range" min="0" max="1" step="0.02" value={w.bleed} oninput={(e) => patchItem(w.id, { bleed: Number(e.currentTarget.value) })} /></div>
                <div class="s-row"><span>Sun Disc <b>{w.disc.toFixed(2)}</b></span><input type="range" min="0" max="1.2" step="0.02" value={w.disc} oninput={(e) => patchItem(w.id, { disc: Number(e.currentTarget.value) })} /></div>
                <div class="s-row"><span>Light Beams <b>{w.beams.toFixed(2)}</b></span><input type="range" min="0" max="1.5" step="0.02" value={w.beams} oninput={(e) => patchItem(w.id, { beams: Number(e.currentTarget.value) })} /></div>
                <div class="color-row"><span>Ink</span><input type="color" value={rgbToHex(w.inkColor)} oninput={(e) => patchItem(w.id, { inkColor: hexToRgb(e.currentTarget.value) })} /><span>Paper</span><input type="color" value={rgbToHex(w.paperColor)} oninput={(e) => patchItem(w.id, { paperColor: hexToRgb(e.currentTarget.value) })} /><span>Accent</span><input type="color" value={rgbToHex(w.accentColor)} oninput={(e) => patchItem(w.id, { accentColor: hexToRgb(e.currentTarget.value) })} /></div>
              {:else}
                <label class="f-row">
                  <span>World Fabric / Hair / Finish</span>
                  <select class="c-select" value={w.material} onchange={(e) => patchItem(w.id, { material: e.currentTarget.value })}>
                    {#each CREATOR_MATERIAL_OPTIONS as opt (opt.value)}
                      <option value={opt.value}>{opt.label}</option>
                    {/each}
                  </select>
                </label>
                {#if w.worldKind === 'v3:eternalBloom'}
                  <label class="f-row">
                    <span>Flower Species</span>
                    <select class="c-select" value={String(Math.round(w.bloomSpecies ?? 5))} onchange={(e) => patchItem(w.id, { bloomSpecies: Number(e.currentTarget.value) })}>
                      <option value="5">Evolving Mix (Unique Each Bloom)</option>
                      <option value="0">Lotus Cathedral</option>
                      <option value="1">Velvet Peony / Rose</option>
                      <option value="2">Stargazer Orchid</option>
                      <option value="3">Sacred Dahlia</option>
                      <option value="4">Bioluminescent Flora</option>
                    </select>
                  </label>
                  <div class="s-row"><span>Time-Lapse Speed <b>{(w.speed ?? 0.85).toFixed(2)}</b></span><input type="range" min="0.05" max="3" step="0.05" value={w.speed ?? 0.85} oninput={(e) => patchItem(w.id, { speed: Number(e.currentTarget.value) })} /></div>
                  <div class="s-row"><span>Unique Mutation <b>{Math.round((w.bloomMutation ?? 0.78) * 100)}%</b></span><input type="range" min="0" max="1" step="0.02" value={w.bloomMutation ?? 0.78} oninput={(e) => patchItem(w.id, { bloomMutation: Number(e.currentTarget.value) })} /></div>
                  <div class="s-row"><span>Bloom Fullness <b>{(w.shape ?? 1.0).toFixed(2)}</b></span><input type="range" min="0.4" max="1.6" step="0.02" value={w.shape ?? 1.0} oninput={(e) => patchItem(w.id, { shape: Number(e.currentTarget.value) })} /></div>
                  <div class="s-row"><span>Vine Spiral Curve <b>{(w.bloomVineCurve ?? 0.9).toFixed(2)}</b></span><input type="range" min="0" max="1.8" step="0.02" value={w.bloomVineCurve ?? 0.9} oninput={(e) => patchItem(w.id, { bloomVineCurve: Number(e.currentTarget.value) })} /></div>
                  <div class="color-row">
                    <span>Heart</span><input type="color" value={rgbToHex(w.coldColor ?? [92, 18, 86])} oninput={(e) => patchItem(w.id, { coldColor: hexToRgb(e.currentTarget.value) })} />
                    <span>Petal</span><input type="color" value={rgbToHex(w.hotColor ?? [255, 62, 128])} oninput={(e) => patchItem(w.id, { hotColor: hexToRgb(e.currentTarget.value) })} />
                    <span>Glow</span><input type="color" value={rgbToHex(w.trimColor ?? [255, 206, 86])} oninput={(e) => patchItem(w.id, { trimColor: hexToRgb(e.currentTarget.value) })} />
                    <span>Vine</span><input type="color" value={rgbToHex(w.vineColor ?? [32, 128, 84])} oninput={(e) => patchItem(w.id, { vineColor: hexToRgb(e.currentTarget.value) })} />
                  </div>
                  <label class="chk-row">
                    <input type="checkbox" checked={!!w.furCoat} onchange={(e) => patchItem(w.id, { furCoat: e.currentTarget.checked })} />
                    <span>Grow GPU Strand Hair / Fur on Petals</span>
                  </label>
                {:else if w.worldKind.startsWith('v3:')}
                  <div class="s-row"><span>Fullness / Shape <b>{(w.shape ?? 0.54).toFixed(2)}</b></span><input type="range" min="0" max="1" step="0.02" value={w.shape ?? 0.54} oninput={(e) => patchItem(w.id, { shape: Number(e.currentTarget.value) })} /></div>
                  <div class="s-row"><span>Breathing / Motion <b>{(w.motion ?? 0.67).toFixed(2)}</b></span><input type="range" min="0" max="1" step="0.02" value={w.motion ?? 0.67} oninput={(e) => patchItem(w.id, { motion: Number(e.currentTarget.value) })} /></div>
                  <div class="s-row"><span>Pigment Swirl <b>{(w.detail ?? 0.58).toFixed(2)}</b></span><input type="range" min="0" max="1" step="0.02" value={w.detail ?? 0.58} oninput={(e) => patchItem(w.id, { detail: Number(e.currentTarget.value) })} /></div>
                  <div class="s-row"><span>Speed <b>{(w.speed ?? 1).toFixed(2)}</b></span><input type="range" min="-2" max="2" step="0.05" value={w.speed ?? 1} oninput={(e) => patchItem(w.id, { speed: Number(e.currentTarget.value) })} /></div>
                  <div class="color-row">
                    <span>Coat A</span><input type="color" value={rgbToHex(w.coldColor ?? [34, 42, 255])} oninput={(e) => patchItem(w.id, { coldColor: hexToRgb(e.currentTarget.value) })} />
                    <span>B</span><input type="color" value={rgbToHex(w.hotColor ?? [255, 10, 76])} oninput={(e) => patchItem(w.id, { hotColor: hexToRgb(e.currentTarget.value) })} />
                    <span>C</span><input type="color" value={rgbToHex(w.trimColor ?? [255, 149, 32])} oninput={(e) => patchItem(w.id, { trimColor: hexToRgb(e.currentTarget.value) })} />
                  </div>
                  <label class="chk-row">
                    <input type="checkbox" checked={!!w.furCoat} onchange={(e) => patchItem(w.id, { furCoat: e.currentTarget.checked })} />
                    <span>Grow GPU Strand Hair / Fur (edit strands in FX tab)</span>
                  </label>
                {:else}
                  <div class="s-row"><span>Flight Speed <b>{w.travel.toFixed(2)}</b></span><input type="range" min="0.1" max="2" step="0.05" value={w.travel} oninput={(e) => patchItem(w.id, { travel: Number(e.currentTarget.value) })} /></div>
                {/if}
              {/if}
            {:else if selectedItem.kind === 'lightpaint'}
              {@const lp = selectedItem as CreatorLightPaintItem}
              <div class="chip-grid" style="margin-bottom:4px;">
                <button
                  class="add-chip"
                  class:on={paintMode}
                  onclick={() => {
                    paintMode = !paintMode;
                    statusMsg = paintMode ? 'Paint 3D ON — drag in viewport to paint (Scroll = depth)' : 'Paint 3D OFF';
                  }}
                >{paintMode ? '● Painting in 3D (Active)' : 'Start Painting in 3D (B)'}</button>
                <button class="add-chip" disabled={lp.strokes.length === 0} onclick={() => undoLightPaintStroke(lp)}>Undo Stroke</button>
                <button class="add-chip" disabled={lp.strokes.length === 0} onclick={() => clearLightPaintStrokes(lp)}>Clear ({lp.strokes.length})</button>
              </div>
              <label class="f-row">
                <span>Brush Style</span>
                <select class="c-select" value={lp.brushStyle} onchange={(e) => patchItem(lp.id, { brushStyle: e.currentTarget.value as LightPaintBrushStyle })}>
                  {#each LIGHT_PAINT_BRUSH_OPTIONS as b (b.value)}
                    <option value={b.value}>{b.label}</option>
                  {/each}
                </select>
              </label>
              <label class="f-row">
                <span>Animation Mode</span>
                <select class="c-select" value={lp.animMode} onchange={(e) => patchItem(lp.id, { animMode: e.currentTarget.value as LightPaintAnimMode })}>
                  {#each LIGHT_PAINT_ANIM_OPTIONS as a (a.value)}
                    <option value={a.value}>{a.label}</option>
                  {/each}
                </select>
              </label>
              <label class="f-row">
                <span>Specter Material Look</span>
                <select class="c-select" value={lp.material ?? ''} onchange={(e) => patchItem(lp.id, { material: (e.currentTarget.value || undefined) as CreatorMaterialPreset | undefined })}>
                  <option value="">Auto (Per Brush)</option>
                  {#each CREATOR_MATERIAL_OPTIONS as opt (opt.value)}
                    <option value={opt.value}>{opt.label}</option>
                  {/each}
                </select>
              </label>
              <label class="chk-row">
                <input type="checkbox" checked={!!lp.furCoat} onchange={(e) => patchItem(lp.id, { furCoat: e.currentTarget.checked })} />
                <span>Coat Strokes with GPU Strand Hair</span>
              </label>
              <label class="f-row">
                <span>Radial Symmetry</span>
                <select class="c-select" value={lp.symmetry} onchange={(e) => patchItem(lp.id, { symmetry: Number(e.currentTarget.value) })}>
                  {#each LIGHT_PAINT_SYMMETRY_OPTIONS as sy (sy.value)}
                    <option value={sy.value}>{sy.label}</option>
                  {/each}
                </select>
              </label>
              <div class="color-row">
                <span>New Stroke Color</span>
                <input type="color" value={rgbToHex(lp.brushColor)} oninput={(e) => patchItem(lp.id, { brushColor: hexToRgb(e.currentTarget.value) })} />
              </div>
              <div class="s-row"><span>Brush Thickness <b>{(lp.brushWidth * 1000).toFixed(0)}mm</b></span><input type="range" min="0.008" max="0.09" step="0.002" value={lp.brushWidth} oninput={(e) => patchItem(lp.id, { brushWidth: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Paint Plane Depth <b>{lp.paintDepth.toFixed(2)}m</b></span><input type="range" min="1.2" max="9.0" step="0.1" value={lp.paintDepth} oninput={(e) => patchItem(lp.id, { paintDepth: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>{@render pubBox('widthScale')} Ribbon Width <b>{lp.widthScale.toFixed(2)}×</b></span><input type="range" min="0.25" max="3.0" step="0.05" value={lp.widthScale} oninput={(e) => patchItem(lp.id, { widthScale: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>{@render pubBox('glow')} Light Intensity <b>{lp.glow.toFixed(2)}</b></span><input type="range" min="0.2" max="5.5" step="0.1" value={lp.glow} oninput={(e) => patchItem(lp.id, { glow: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>{@render pubBox('speed')} Anim Speed <b>{lp.speed.toFixed(2)}</b></span><input type="range" min="-3" max="3" step="0.05" value={lp.speed} oninput={(e) => patchItem(lp.id, { speed: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>{@render pubBox('audioDrive')} Audio Pulse <b>{lp.audioDrive.toFixed(2)}</b></span><input type="range" min="0" max="2" step="0.05" value={lp.audioDrive} oninput={(e) => patchItem(lp.id, { audioDrive: Number(e.currentTarget.value) })} /></div>
              {#if lp.strokes.length > 0}
                {@const activeStroke = lp.strokes.find((s) => s.id === selectedStrokeId) ?? lp.strokes[lp.strokes.length - 1]}
                <div class="card-sub">PAINTED STROKES ({lp.strokes.length}) — CLICK TO EDIT</div>
                <div class="lp-stroke-list">
                  {#each lp.strokes as st, idx (st.id)}
                    <div class="lp-stroke-row" class:sel={activeStroke.id === st.id}>
                      <button
                        class="lp-stroke-btn"
                        onclick={() => { selectedStrokeId = st.id; }}
                      >
                        <span class="lp-swatch" style="background:{rgbToHex(st.color)}"></span>
                        <span class="lp-stroke-lbl">#{idx + 1} · {brushStyleLabel(st.brushStyle ?? lp.brushStyle)}</span>
                      </button>
                      <button class="lp-stroke-del" title="Delete stroke" onclick={() => deleteStroke(lp, st.id)}>×</button>
                    </div>
                  {/each}
                </div>
                <div class="lp-stroke-card">
                  <div class="lp-stroke-hdr">
                    <span>STROKE #{lp.strokes.findIndex((s) => s.id === activeStroke.id) + 1}</span>
                    <button class="add-chip" onclick={() => applyStrokeToAll(lp, activeStroke)}>Apply to All Strokes</button>
                  </div>
                  <div class="color-row">
                    <span>Stroke Color</span>
                    <input type="color" value={rgbToHex(activeStroke.color)} oninput={(e) => patchStroke(lp, activeStroke.id, { color: hexToRgb(e.currentTarget.value) })} />
                  </div>
                  <label class="f-row">
                    <span>Stroke Brush</span>
                    <select class="c-select" value={activeStroke.brushStyle ?? lp.brushStyle} onchange={(e) => patchStroke(lp, activeStroke.id, { brushStyle: e.currentTarget.value as LightPaintBrushStyle })}>
                      {#each LIGHT_PAINT_BRUSH_OPTIONS as b (b.value)}
                        <option value={b.value}>{b.label}</option>
                      {/each}
                    </select>
                  </label>
                  <label class="f-row">
                    <span>Stroke Anim</span>
                    <select class="c-select" value={activeStroke.animMode ?? lp.animMode} onchange={(e) => patchStroke(lp, activeStroke.id, { animMode: e.currentTarget.value as LightPaintAnimMode })}>
                      {#each LIGHT_PAINT_ANIM_OPTIONS as a (a.value)}
                        <option value={a.value}>{a.label}</option>
                      {/each}
                    </select>
                  </label>
                  <div class="s-row"><span>Stroke Width <b>{(activeStroke.width * 1000).toFixed(0)}mm</b></span><input type="range" min="0.008" max="0.09" step="0.002" value={activeStroke.width} oninput={(e) => patchStroke(lp, activeStroke.id, { width: Number(e.currentTarget.value) })} /></div>
                  <div class="s-row"><span>Stroke Glow <b>{(activeStroke.glow ?? 1.0).toFixed(2)}×</b></span><input type="range" min="0.2" max="3.0" step="0.05" value={activeStroke.glow ?? 1.0} oninput={(e) => patchStroke(lp, activeStroke.id, { glow: Number(e.currentTarget.value) })} /></div>
                </div>
              {/if}
              <div class="card-sub">QUICK 3D SCULPT PRESETS</div>
              <div class="chip-grid">
                {#each LIGHT_PAINT_PRESET_OPTIONS as pr (pr.value)}
                  <button class="add-chip" onclick={() => applyLightPaintPresetTo(lp, pr.value)}>{pr.label}</button>
                {/each}
              </div>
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
              <label class="f-row">
                <span>Font</span>
                <select class="c-select" value={m.font ?? 'Helvetica Neue, sans-serif'} onchange={(e) => patchItem(m.id, { font: e.currentTarget.value })}>
                  {#each MEDIA_FONTS as [val, lbl] (val)}
                    <option value={val}>{lbl}</option>
                  {/each}
                </select>
              </label>
                <label class="f-row">
                  <span>Weight</span>
                  <select class="c-select" value={m.fontWeight ?? 700} onchange={(e) => patchItem(m.id, { fontWeight: Number(e.currentTarget.value) })}>
                    <option value={300}>Light (300)</option>
                    <option value={400}>Regular (400)</option>
                    <option value={700}>Bold (700)</option>
                    <option value={900}>Heavy (900)</option>
                  </select>
                </label>
                <label class="f-row">
                  <span>3D Style</span>
                  <select class="c-select" value={m.textStyle ?? 'extrude'} onchange={(e) => patchItem(m.id, { textStyle: e.currentTarget.value as 'extrude' | 'sculpt' })}>
                    <option value="extrude">Extruded Bevel Slab</option>
                    <option value="sculpt">Sculpted 3D Mesh (All Materials &amp; FX)</option>
                  </select>
                </label>
                {#if (m.textStyle ?? 'extrude') === 'extrude' && !m.scatter && (!m.textAnim || m.textAnim === 'none' || m.textAnim === 'turntable')}
                  <label class="f-row">
                    <span>Surface Look</span>
                    <select class="c-select" value={m.textLook ?? 'chrome'} onchange={(e) => patchItem(m.id, { textLook: e.currentTarget.value })}>
                      <option value="chrome">Mirror Chrome</option>
                      <option value="liquid-chrome">Liquid Chrome</option>
                      <option value="fluted-chrome">Fluted Chrome</option>
                      <option value="brass">Brushed Brass</option>
                      <option value="gold-leaf">Hammered Gold Leaf</option>
                      <option value="neon">Glowing Neon</option>
                      <option value="frosted-neon">Frosted Neon</option>
                      <option value="laser">High-Intensity Laser</option>
                      <option value="frosted-glass">Frosted Glass</option>
                      <option value="glass">Iridescent Glass</option>
                      <option value="emissive">Emissive Light</option>
                    </select>
                  </label>
                  <div class="s-row"><span>{@render pubBox('depth')} Extrude Depth <b>{(m.depth ?? 0.08).toFixed(3)}m</b></span><input type="range" min="0.01" max="0.35" step="0.005" value={m.depth ?? 0.08} oninput={(e) => patchItem(m.id, { depth: Number(e.currentTarget.value) })} /></div>
                  <div class="s-row"><span>{@render pubBox('bevel')} Bevel Rounding <b>{Math.round((m.bevel ?? 0.22) * 100)}%</b></span><input type="range" min="0" max="0.6" step="0.02" value={m.bevel ?? 0.22} oninput={(e) => patchItem(m.id, { bevel: Number(e.currentTarget.value) })} /></div>
                  <div class="s-row"><span>{@render pubBox('audioBreath')} Audio Breath <b>{Math.round((m.audioBreath ?? 0.35) * 100)}%</b></span><input type="range" min="0" max="1" step="0.05" value={m.audioBreath ?? 0.35} oninput={(e) => patchItem(m.id, { audioBreath: Number(e.currentTarget.value) })} /></div>
                {:else}
                  <label class="f-row">
                    <span>Material &amp; Texture</span>
                    <select class="c-select" value={m.material ?? 'chrome'} onchange={(e) => patchItem(m.id, { material: e.currentTarget.value as CreatorMaterialPreset })}>
                      {#each CREATOR_MATERIAL_OPTIONS as opt (opt.value)}
                        <option value={opt.value}>{opt.label}</option>
                      {/each}
                    </select>
                  </label>
                {/if}
                <div class="color-row">
                  {@render pubBox('color')}
                  <span>Color / Tint</span>
                  <input type="color" value={rgbToHex(m.color ?? [255, 168, 92])} oninput={(e) => patchItem(m.id, { color: hexToRgb(e.currentTarget.value) })} />
                </div>
                <div class="s-row"><span>{@render pubBox('glow')} Glow <b>{(m.glow ?? 1.2).toFixed(2)}</b></span><input type="range" min="0" max="6" step="0.05" value={m.glow ?? 1.2} oninput={(e) => patchItem(m.id, { glow: Number(e.currentTarget.value) })} /></div>
                <label class="f-row">
                  <span>Animation</span>
                  <select class="c-select" value={m.textAnim ?? 'none'} onchange={(e) => patchItem(m.id, { textAnim: e.currentTarget.value as CreatorTextAnim })}>
                    <option value="none">Still / Spin Only</option>
                    <option value="turntable">Turntable Spin</option>
                    <option value="wave">3D Standing Wave</option>
                    <option value="twist">3D Twist Warp</option>
                    <option value="curl">3D Curl Flow</option>
                    <option value="vortex">3D Vortex Swirl</option>
                    <option value="shatter">Tectonic Shatter</option>
                    <option value="kickBurst">Audio Kick Burst</option>
                  </select>
                </label>
                {#if m.textAnim && m.textAnim !== 'none' && m.textAnim !== 'turntable'}
                  <div class="s-row"><span>Anim Intensity <b>{(m.textAnimAmount ?? 0.25).toFixed(2)}</b></span><input type="range" min="0.02" max="1.2" step="0.02" value={m.textAnimAmount ?? 0.25} oninput={(e) => patchItem(m.id, { textAnimAmount: Number(e.currentTarget.value) })} /></div>
                {/if}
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
              {#if m.mediaKind === 'model'}
                {@const defInfo = model3dDeformInfo((m.modelDeform ?? 'none') as any)}
                <div class="card-sub">3D MODEL DEFORMATION &amp; ANIMATION</div>
                <label class="f-row">
                  <span>Deformation</span>
                  <select class="c-select" value={m.modelDeform ?? 'none'} onchange={(e) => patchItem(m.id, { modelDeform: e.currentTarget.value })}>
                    {#each MODEL3D_DEFORMATIONS as d (d.value)}
                      <option value={d.value}>{d.label} — {d.description}</option>
                    {/each}
                  </select>
                </label>
                {#if defInfo.value !== 'none'}
                  <div class="s-row"><span>{@render pubBox('modelDeformIntensity')} Intensity <b>{(m.modelDeformIntensity ?? 0.5).toFixed(2)}</b></span><input type="range" min="0" max="4" step="0.02" value={m.modelDeformIntensity ?? 0.5} oninput={(e) => patchItem(m.id, { modelDeformIntensity: Number(e.currentTarget.value) })} /></div>
                  {#if defInfo.speed}
                    <div class="s-row"><span>{@render pubBox('modelDeformSpeed')} Anim Speed <b>{(m.modelDeformSpeed ?? 1.0).toFixed(2)}</b></span><input type="range" min="0" max="5" step="0.05" value={m.modelDeformSpeed ?? 1.0} oninput={(e) => patchItem(m.id, { modelDeformSpeed: Number(e.currentTarget.value) })} /></div>
                  {/if}
                  {#if defInfo.scale}
                    <div class="s-row"><span>{@render pubBox('modelDeformScale')} {defInfo.scaleLabel ?? 'Scale'} <b>{(m.modelDeformScale ?? 2.0).toFixed(2)}</b></span><input type="range" min="0.1" max="12" step="0.1" value={m.modelDeformScale ?? 2.0} oninput={(e) => patchItem(m.id, { modelDeformScale: Number(e.currentTarget.value) })} /></div>
                  {/if}
                  {#if defInfo.spread}
                    <div class="s-row"><span>{@render pubBox('modelDeformSpread')} {defInfo.spreadLabel ?? 'Spread'} <b>{(m.modelDeformSpread ?? 1.0).toFixed(2)}</b></span><input type="range" min="0" max="6" step="0.05" value={m.modelDeformSpread ?? 1.0} oninput={(e) => patchItem(m.id, { modelDeformSpread: Number(e.currentTarget.value) })} /></div>
                  {/if}
                  {#if defInfo.axes.length > 0}
                    <label class="f-row">
                      <span>Axis</span>
                      <select class="c-select" value={m.modelDeformAxis ?? 'all'} onchange={(e) => patchItem(m.id, { modelDeformAxis: e.currentTarget.value as 'all' | 'x' | 'y' | 'z' })}>
                        <option value="all">All Axes</option>
                        {#each defInfo.axes as ax (ax)}
                          <option value={ax}>{ax.toUpperCase()} Axis</option>
                        {/each}
                      </select>
                    </label>
                  {/if}
                {/if}
                <div class="card-sub">3D MODEL SHADER LOOK &amp; FINISH</div>
                <label class="f-row">
                  <span>Shader Look</span>
                  <select class="c-select" value={m.modelLook ?? 'source'} onchange={(e) => {
                    const lk = e.currentTarget.value as CreatorModelLook;
                    const pA = lk === 'hologram' ? 2.0 : lk === 'toon' ? 4.0 : lk === 'dissolve' ? 0.45 : lk === 'fresnel' ? 2.2 : lk === 'ice' ? 0.65 : lk === 'lava' ? 1.2 : 1.5;
                    const pB = lk === 'hologram' ? 30.0 : lk === 'dissolve' ? 0.08 : 1.0;
                    patchItem(m.id, { modelLook: lk, modelParamA: pA, modelParamB: pB });
                  }}>
                    {#each CREATOR_MODEL_LOOK_OPTIONS as opt (opt.value)}
                      <option value={opt.value}>{opt.label}</option>
                    {/each}
                  </select>
                </label>
                <label class="f-row">
                  <span>Surface Finish</span>
                  <select class="c-select" value={m.modelFinish ?? 'own'} onchange={(e) => patchItem(m.id, { modelFinish: e.currentTarget.value })}>
                    <option value="own">Own / Shader Default</option>
                    <option value="chrome">Mirror Chrome</option>
                    <option value="brushed">Brushed Metal</option>
                    <option value="turned">Turned Brass</option>
                    <option value="hammered">Hammered Copper</option>
                    <option value="porcelain">Porcelain / Wax</option>
                    <option value="iridescent">Iridescent Oil</option>
                    <option value="opal">Opal Pearl</option>
                    <option value="mercury">Liquid Mercury</option>
                    <option value="cloth-velvet">Fabric · Velvet</option>
                    <option value="cloth-silk">Fabric · Silk</option>
                    <option value="crushed-diamond">Crushed Diamond Glitter</option>
                    <option value="holographic-foil">Holographic Diffraction</option>
                    <option value="kintsugi-gold">Kintsugi Gold Seams</option>
                    <option value="frosted-crystal">Frosted Crystal</option>
                    <option value="verdigris-patina">Verdigris Patina</option>
                  </select>
                </label>
                <div class="color-row">
                  {@render pubBox('modelColor')}
                  <span>Base</span>
                  <input type="color" value={rgbToHex(m.modelColor ?? [220, 224, 232])} oninput={(e) => patchItem(m.id, { modelColor: hexToRgb(e.currentTarget.value) })} />
                  {#if m.modelLook === 'hologram' || m.modelLook === 'fresnel' || m.modelLook === 'xray' || m.modelLook === 'glitch'}
                    {@render pubBox('modelRimColor')}
                    <span>Rim</span>
                    <input type="color" value={rgbToHex(m.modelRimColor ?? [80, 200, 255])} oninput={(e) => patchItem(m.id, { modelRimColor: hexToRgb(e.currentTarget.value) })} />
                  {/if}
                  {#if m.modelLook === 'lava' || m.modelLook === 'dissolve'}
                    {@render pubBox('modelAuxColor')}
                    <span>Edge</span>
                    <input type="color" value={rgbToHex(m.modelAuxColor ?? [255, 120, 24])} oninput={(e) => patchItem(m.id, { modelAuxColor: hexToRgb(e.currentTarget.value) })} />
                  {/if}
                </div>
                {#if m.modelLook === 'hologram'}
                  <div class="s-row"><span>{@render pubBox('modelParamA')} Scan Speed <b>{(m.modelParamA ?? 2).toFixed(1)}</b></span><input type="range" min="0.1" max="15" step="0.1" value={m.modelParamA ?? 2} oninput={(e) => patchItem(m.id, { modelParamA: Number(e.currentTarget.value) })} /></div>
                  <div class="s-row"><span>{@render pubBox('modelParamB')} Scanlines <b>{Math.round(m.modelParamB ?? 30)}</b></span><input type="range" min="4" max="120" step="1" value={m.modelParamB ?? 30} oninput={(e) => patchItem(m.id, { modelParamB: Number(e.currentTarget.value) })} /></div>
                  <div class="s-row"><span>{@render pubBox('modelGlitch')} Glitch <b>{(m.modelGlitch ?? 0).toFixed(2)}</b></span><input type="range" min="0" max="2" step="0.05" value={m.modelGlitch ?? 0} oninput={(e) => patchItem(m.id, { modelGlitch: Number(e.currentTarget.value) })} /></div>
                {:else if m.modelLook === 'dissolve'}
                  <div class="s-row"><span>{@render pubBox('modelParamA')} Dissolve <b>{Math.round((m.modelParamA ?? 0.45) * 100)}%</b></span><input type="range" min="0" max="1" step="0.01" value={m.modelParamA ?? 0.45} oninput={(e) => patchItem(m.id, { modelParamA: Number(e.currentTarget.value) })} /></div>
                  <div class="s-row"><span>{@render pubBox('modelParamB')} Burn Edge <b>{(m.modelParamB ?? 0.08).toFixed(2)}</b></span><input type="range" min="0.01" max="0.4" step="0.01" value={m.modelParamB ?? 0.08} oninput={(e) => patchItem(m.id, { modelParamB: Number(e.currentTarget.value) })} /></div>
                {:else if m.modelLook === 'lava'}
                  <div class="s-row"><span>{@render pubBox('modelParamA')} Lava Flow <b>{(m.modelParamA ?? 1.2).toFixed(1)}</b></span><input type="range" min="0" max="8" step="0.1" value={m.modelParamA ?? 1.2} oninput={(e) => patchItem(m.id, { modelParamA: Number(e.currentTarget.value) })} /></div>
                  <div class="s-row"><span>{@render pubBox('modelParamB')} Crack Glow <b>{(m.modelParamB ?? 1.2).toFixed(2)}</b></span><input type="range" min="0.1" max="3" step="0.05" value={m.modelParamB ?? 1.2} oninput={(e) => patchItem(m.id, { modelParamB: Number(e.currentTarget.value) })} /></div>
                {:else if m.modelLook === 'fresnel'}
                  <div class="s-row"><span>{@render pubBox('modelParamA')} Fresnel Power <b>{(m.modelParamA ?? 2.2).toFixed(1)}</b></span><input type="range" min="0.3" max="8" step="0.1" value={m.modelParamA ?? 2.2} oninput={(e) => patchItem(m.id, { modelParamA: Number(e.currentTarget.value) })} /></div>
                {:else if m.modelLook === 'toon'}
                  <div class="s-row"><span>{@render pubBox('modelParamA')} Cel Bands <b>{Math.round(m.modelParamA ?? 4)}</b></span><input type="range" min="2" max="12" step="1" value={m.modelParamA ?? 4} oninput={(e) => patchItem(m.id, { modelParamA: Number(e.currentTarget.value) })} /></div>
                {:else if m.modelLook === 'ice'}
                  <div class="s-row"><span>{@render pubBox('modelParamA')} Frost Intensity <b>{(m.modelParamA ?? 0.65).toFixed(2)}</b></span><input type="range" min="0" max="1" step="0.02" value={m.modelParamA ?? 0.65} oninput={(e) => patchItem(m.id, { modelParamA: Number(e.currentTarget.value) })} /></div>
                {:else if m.modelLook === 'glass'}
                  <div class="s-row"><span>{@render pubBox('modelParamA')} Glass IOR <b>{(m.modelParamA ?? 1.5).toFixed(2)}</b></span><input type="range" min="1.0" max="2.5" step="0.02" value={m.modelParamA ?? 1.5} oninput={(e) => patchItem(m.id, { modelParamA: Number(e.currentTarget.value) })} /></div>
                {/if}
                <div class="s-row"><span>{@render pubBox('modelRoughness')} Roughness <b>{(m.modelRoughness ?? 0.45).toFixed(2)}</b></span><input type="range" min="0.02" max="1" step="0.02" value={m.modelRoughness ?? 0.45} oninput={(e) => patchItem(m.id, { modelRoughness: Number(e.currentTarget.value) })} /></div>
                <div class="s-row"><span>{@render pubBox('modelMetallic')} Metallic <b>{(m.modelMetallic ?? 0).toFixed(2)}</b></span><input type="range" min="0" max="1" step="0.02" value={m.modelMetallic ?? 0} oninput={(e) => patchItem(m.id, { modelMetallic: Number(e.currentTarget.value) })} /></div>
                <div class="s-row"><span>{@render pubBox('modelGlow')} Emissive Glow <b>{(m.modelGlow ?? 0).toFixed(2)}</b></span><input type="range" min="0" max="6" step="0.05" value={m.modelGlow ?? 0} oninput={(e) => patchItem(m.id, { modelGlow: Number(e.currentTarget.value) })} /></div>
              {/if}
              {#if m.mediaKind === 'splat'}
                <div class="card-sub">SPLAT MOTION &amp; FX (NATIVE 4D)</div>
                <label class="f-row">
                  <span>Splat Effect</span>
                  <select class="c-select" value={m.splatFx ?? 'none'} onchange={(e) => {
                    const fx = e.currentTarget.value as CreatorSplatFx;
                    patchItem(m.id, { splatFx: fx, ...(fx !== 'none' && !(m.splatFxAmount ?? 0) ? { splatFxAmount: 0.65 } : {}) });
                  }}>
                    <option value="none">None (Static / Flow Only)</option>
                    <option value="shatter">Shatter Shards</option>
                    <option value="dust">Dissolve to Dust</option>
                    <option value="explode">Radial Explode</option>
                    <option value="slice">3D Slice Sweep</option>
                    <option value="melt">Liquid Melt</option>
                    <option value="vortex">Vortex Tornado</option>
                    <option value="pulse">Harmonic Pulse</option>
                    <option value="magnet">Magnet Morph (Sphere/Torus/Cube)</option>
                  </select>
                </label>
                {#if m.splatFx && m.splatFx !== 'none'}
                  <label class="f-row">
                    <span>Effect Drive</span>
                    <select class="c-select" value={m.splatFxDrive ?? 'lfo'} onchange={(e) => patchItem(m.id, { splatFxDrive: e.currentTarget.value as CreatorSplatFxDrive })}>
                      <option value="lfo">Continuous LFO Wave</option>
                      <option value="loop">Seamless Out &amp; Back Loop</option>
                      <option value="audio">Live Audio Level</option>
                      <option value="beat">Beat Kick</option>
                      <option value="manual">Manual Amount</option>
                    </select>
                  </label>
                  <div class="s-row"><span>{@render pubBox('splatFxAmount')} Effect Amount <b>{(m.splatFxAmount ?? 0.65).toFixed(2)}</b></span><input type="range" min="0" max="1.5" step="0.02" value={m.splatFxAmount ?? 0.65} oninput={(e) => patchItem(m.id, { splatFxAmount: Number(e.currentTarget.value) })} /></div>
                  <div class="s-row"><span>{@render pubBox('splatFxRate')} Effect Speed <b>{(m.splatFxRate ?? 0.45).toFixed(2)} Hz</b></span><input type="range" min="0.05" max="4" step="0.05" value={m.splatFxRate ?? 0.45} oninput={(e) => patchItem(m.id, { splatFxRate: Number(e.currentTarget.value) })} /></div>
                  {#if m.splatFx === 'magnet' || m.splatFx === 'slice'}
                    <label class="f-row">
                      <span>{m.splatFx === 'magnet' ? 'Magnet Shape' : 'Slice Axis'}</span>
                      <select class="c-select" value={m.splatFxShape ?? 0} onchange={(e) => patchItem(m.id, { splatFxShape: Number(e.currentTarget.value) })}>
                        {#if m.splatFx === 'magnet'}
                          <option value={0}>Sphere</option>
                          <option value={1}>Torus</option>
                          <option value={2}>Cube</option>
                          <option value={3}>Ring</option>
                        {:else}
                          <option value={0}>Vertical (Up)</option>
                          <option value={1}>Horizontal (Across)</option>
                          <option value={2}>Depth (Z)</option>
                        {/if}
                      </select>
                    </label>
                  {/if}
                {/if}
                <div class="s-row"><span>{@render pubBox('splatFlow')} 3D Flow Speed <b>{(m.splatFlow ?? 0).toFixed(2)}</b></span><input type="range" min="0" max="6" step="0.05" value={m.splatFlow ?? 0} oninput={(e) => patchItem(m.id, { splatFlow: Number(e.currentTarget.value) })} /></div>
                <div class="s-row"><span>{@render pubBox('splatCurl')} Curl Turbulence <b>{(m.splatCurl ?? 0.004).toFixed(3)}</b></span><input type="range" min="0" max="0.4" step="0.005" value={m.splatCurl ?? 0.004} oninput={(e) => patchItem(m.id, { splatCurl: Number(e.currentTarget.value) })} /></div>
                <div class="s-row"><span>{@render pubBox('splatCurlScale')} Curl Scale <b>{(m.splatCurlScale ?? 2.5).toFixed(1)}</b></span><input type="range" min="0.2" max="16" step="0.2" value={m.splatCurlScale ?? 2.5} oninput={(e) => patchItem(m.id, { splatCurlScale: Number(e.currentTarget.value) })} /></div>
                <div class="card-sub">SPLAT RENDER STYLE &amp; RELIGHTING</div>
                <label class="f-row">
                  <span>Render Style</span>
                  <select class="c-select" value={m.splatStyle ?? 'splats'} onchange={(e) => patchItem(m.id, { splatStyle: e.currentTarget.value as CreatorSplatStyle })}>
                    <option value="splats">Gaussian Splats (Full)</option>
                    <option value="points">Point Cloud</option>
                    <option value="spheres">3D Spheres</option>
                    <option value="billboards">Luminous Billboards</option>
                    <option value="cubes">Voxel Cubes</option>
                  </select>
                </label>
                <div class="s-row"><span>{@render pubBox('splatPointScale')} Point / Splat Scale <b>{(m.splatPointScale ?? 1).toFixed(2)}×</b></span><input type="range" min="0.1" max="4" step="0.05" value={m.splatPointScale ?? 1} oninput={(e) => patchItem(m.id, { splatPointScale: Number(e.currentTarget.value) })} /></div>
                <div class="s-row"><span>{@render pubBox('splatRelight')} Scene Relight <b>{Math.round((m.splatRelight ?? 1) * 100)}%</b></span><input type="range" min="0" max="1" step="0.02" value={m.splatRelight ?? 1} oninput={(e) => patchItem(m.id, { splatRelight: Number(e.currentTarget.value) })} /></div>
                <div class="s-row"><span>{@render pubBox('splatBakedGain')} Brightness <b>{(m.splatBakedGain ?? 1).toFixed(2)}×</b></span><input type="range" min="0.1" max="6" step="0.05" value={m.splatBakedGain ?? 1} oninput={(e) => patchItem(m.id, { splatBakedGain: Number(e.currentTarget.value) })} /></div>
                <div class="s-row"><span>{@render pubBox('splatSpecular')} Specular <b>{(m.splatSpecular ?? 0.5).toFixed(2)}</b></span><input type="range" min="0" max="3" step="0.05" value={m.splatSpecular ?? 0.5} oninput={(e) => patchItem(m.id, { splatSpecular: Number(e.currentTarget.value) })} /></div>
                <div class="s-row"><span>{@render pubBox('splatCoreAlpha')} Core Opacity <b>{Math.round((m.splatCoreAlpha ?? 0.5) * 100)}%</b></span><input type="range" min="0.05" max="0.99" step="0.02" value={m.splatCoreAlpha ?? 0.5} oninput={(e) => patchItem(m.id, { splatCoreAlpha: Number(e.currentTarget.value) })} /></div>
              {/if}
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
        {:else if inspectorTab === 'world'}
          <section class="card">
            <div class="card-head">
              <span class="card-title">
                <svg class="ga-ic" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a13 13 0 0 1 0 18M12 3a13 13 0 0 0 0 18"/></svg>
                ACTIVE WORLD &amp; BACKDROP
              </span>
              {#if activeWorld.mode !== 'studio'}
                <button class="mini-btn" onclick={() => setWorldMode('studio')}>Reset</button>
              {/if}
            </div>
            <label class="f-row">
              <span>World Type</span>
              <select
                class="c-select"
                value={activeWorld.mode}
                onchange={(e) => setWorldMode(e.currentTarget.value as CreatorWorldBackdropMode)}
              >
                {#each CREATOR_BACKDROP_WORLD_OPTIONS as w (w.value)}
                  <option value={w.value}>{w.label}</option>
                {/each}
              </select>
            </label>
            {#if activeWorld.mode !== 'studio'}
              <label class="chk-row">
                <input
                  type="checkbox"
                  checked={activeWorld.soloWorld}
                  onchange={(e) => patchWorld({ soloWorld: e.currentTarget.checked })}
                />
                <span>Solo World (Temporarily hide 3D items)</span>
              </label>
              <p class="hint">
                {#if activeWorld.mode.startsWith('ink:')}
                  Your 3D items, lenses, hair &amp; FX composite live in front of this Ink World. Check <b>Solo World</b> to view the pure drawing full-screen.
                {:else}
                  Your 3D items, lenses, hair &amp; all FX (Ink Print, Oil, Kaleidoscope, Caustics) render live inside this 3D World.
                {/if}
              </p>
            {/if}
          </section>

          {@const skCfg = scene.skydome ?? defaultSkydomeConfig('none')}
          <section class="card">
            <div class="card-head">
              <span class="card-title">
                <svg class="ga-ic" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a13 13 0 0 1 0 18M12 3a13 13 0 0 0 0 18"/></svg>
                ANIMATED 360° 3D SKYDOME
              </span>
              {#if skCfg.mode !== 'none'}
                <button class="mini-btn" onclick={() => setSkydomeMode('none')}>Off</button>
              {/if}
            </div>
            <label class="f-row">
              <span>Skydome Style</span>
              <select
                class="c-select"
                value={skCfg.mode}
                onchange={(e) => setSkydomeMode(e.currentTarget.value as StageSkydomeMode)}
              >
                {#each CREATOR_SKYDOME_OPTIONS as sk (sk.value)}
                  <option value={sk.value}>{sk.label}</option>
                {/each}
              </select>
            </label>
            {#if skCfg.mode !== 'none'}
              <div class="s-row"><span>Brightness <b>{(skCfg.intensity ?? 1.15).toFixed(2)}</b></span><input type="range" min="0.05" max="3.5" step="0.05" value={skCfg.intensity ?? 1.15} oninput={(e) => patchSkydome({ intensity: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Anim Speed <b>{(skCfg.speed ?? 1).toFixed(2)}</b></span><input type="range" min="-4" max="4" step="0.05" value={skCfg.speed ?? 1} oninput={(e) => patchSkydome({ speed: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Azimuth Spin <b>{(skCfg.rotation ?? 0).toFixed(2)}</b></span><input type="range" min="-6.28" max="6.28" step="0.05" value={skCfg.rotation ?? 0} oninput={(e) => patchSkydome({ rotation: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Pattern Scale <b>{(skCfg.scale ?? 1).toFixed(2)}</b></span><input type="range" min="0.25" max="3.5" step="0.05" value={skCfg.scale ?? 1} oninput={(e) => patchSkydome({ scale: Number(e.currentTarget.value) })} /></div>
              <div class="color-row">
                <span>Color A</span>
                <input type="color" value={rgbToHex(skCfg.colorA ?? [36, 245, 178])} oninput={(e) => patchSkydome({ colorA: hexToRgb(e.currentTarget.value) })} />
                <span>Color B</span>
                <input type="color" value={rgbToHex(skCfg.colorB ?? [128, 64, 255])} oninput={(e) => patchSkydome({ colorB: hexToRgb(e.currentTarget.value) })} />
                <span>Zenith</span>
                <input type="color" value={rgbToHex(skCfg.colorC ?? [6, 12, 32])} oninput={(e) => patchSkydome({ colorC: hexToRgb(e.currentTarget.value) })} />
              </div>
              <p class="hint">360° loop-exact dome rendered behind all 3D geometry and physically refracted by Optical Lenses.</p>
            {/if}
          </section>

          {#if activeWorld.mode === 'studio'}
            <section class="card">
              <div class="card-head"><span class="card-title">STUDIO ENVIRONMENT &amp; SKY</span></div>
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
                  {#each ENVIRONMENT_ROOMS as r (r.value)}
                    <option value={r.value}>{r.label}</option>
                  {/each}
                </select>
              </label>
              <div class="s-row">
                <span>Environment Intensity <b>{(scene.environment.intensity ?? 1).toFixed(2)}</b></span>
                <input type="range" min="0" max="2.5" step="0.05" value={scene.environment.intensity ?? 1} oninput={(e) => (scene = { ...scene, environment: { ...scene.environment, intensity: Number(e.currentTarget.value) } })} />
              </div>
              {#if scene.environment.mode === 'physical-sky'}
                <div class="s-row"><span>Sun Elevation <b>{Math.round(scene.environment.sunElevationDeg ?? 18)}°</b></span><input type="range" min="-5" max="85" step="1" value={scene.environment.sunElevationDeg ?? 18} oninput={(e) => (scene = { ...scene, environment: { ...scene.environment, sunElevationDeg: Number(e.currentTarget.value) } })} /></div>
                <div class="s-row"><span>Sun Azimuth <b>{Math.round(scene.environment.sunAzimuthDeg ?? -35)}°</b></span><input type="range" min="-180" max="180" step="2" value={scene.environment.sunAzimuthDeg ?? -35} oninput={(e) => (scene = { ...scene, environment: { ...scene.environment, sunAzimuthDeg: Number(e.currentTarget.value) } })} /></div>
                <div class="s-row"><span>Cloud Cover <b>{Math.round((scene.environment.cloudCover ?? 0.25) * 100)}%</b></span><input type="range" min="0" max="1" step="0.02" value={scene.environment.cloudCover ?? 0.25} oninput={(e) => (scene = { ...scene, environment: { ...scene.environment, cloudCover: Number(e.currentTarget.value) } })} /></div>
                <div class="s-row"><span>Solar Eclipse <b>{Math.round((scene.environment.eclipse ?? 0) * 100)}%</b></span><input type="range" min="0" max="1" step="0.02" value={scene.environment.eclipse ?? 0} oninput={(e) => (scene = { ...scene, environment: { ...scene.environment, eclipse: Number(e.currentTarget.value) } })} /></div>
              {/if}
            </section>
          {:else if activeWorld.mode.startsWith('mercurial:')}
            <section class="card">
              <div class="card-head">
                <span class="card-title">{activeWorld.mode === 'mercurial:ocean' ? '3D OCEAN WORLD' : '3D DEEP SPACE WORLD'}</span>
                <button class="mini-btn" onclick={() => (inspectorTab = 'fx')}>FX ({activeFxCount}) →</button>
              </div>
              <div class="seg-row" style="grid-template-columns: repeat(2, minmax(0, 1fr));">
                <button class:on={activeWorld.mode === 'mercurial:ocean'} onclick={() => patchWorld({ mode: 'mercurial:ocean' })}>Underwater Ocean</button>
                <button class:on={activeWorld.mode === 'mercurial:space'} onclick={() => patchWorld({ mode: 'mercurial:space' })}>Deep Space</button>
              </div>
              <label class="f-row">
                <span>World Fabric / Hair / Metal Coating</span>
                <select class="c-select" value={activeWorld.coating} onchange={(e) => patchWorld({ coating: e.currentTarget.value as CreatorMaterialPreset })}>
                  {#each CREATOR_MATERIAL_OPTIONS as opt (opt.value)}
                    <option value={opt.value}>{opt.label}</option>
                  {/each}
                </select>
              </label>
              <label class="f-row">
                <span>Creature Species</span>
                <select class="c-select" value={activeWorld.species} onchange={(e) => patchWorld({ species: Number(e.currentTarget.value) })}>
                  <option value={0}>Liquid Cell</option>
                  <option value={1}>Twisted Spindle</option>
                  <option value={2}>Crown</option>
                  <option value={3}>Folded Shell</option>
                  <option value={4}>Twin Core</option>
                  <option value={5}>Bloom</option>
                </select>
              </label>
              <div class="s-row"><span>Flight Speed <b>{activeWorld.travel.toFixed(2)}</b></span><input type="range" min="0" max="2" step="0.05" value={activeWorld.travel} oninput={(e) => patchWorld({ travel: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Turbulence <b>{activeWorld.turbulence.toFixed(2)}</b></span><input type="range" min="0" max="2" step="0.04" value={activeWorld.turbulence} oninput={(e) => patchWorld({ turbulence: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Creatures (Medusae) <b>{Math.round(activeWorld.medusae)}</b></span><input type="range" min="0" max="64" step="2" value={activeWorld.medusae} oninput={(e) => patchWorld({ medusae: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Glowing Plants <b>{Math.round(activeWorld.plants)}</b></span><input type="range" min="0" max="48" step="2" value={activeWorld.plants} oninput={(e) => patchWorld({ plants: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Mercury Fusion <b>{activeWorld.fusion.toFixed(2)}</b></span><input type="range" min="0" max="1.5" step="0.02" value={activeWorld.fusion} oninput={(e) => patchWorld({ fusion: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Hue Rotation <b>{Math.round(activeWorld.hue)}°</b></span><input type="range" min="0" max="360" step="2" value={activeWorld.hue} oninput={(e) => patchWorld({ hue: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Color Spectrum <b>{activeWorld.spectrum.toFixed(2)}</b></span><input type="range" min="0" max="1.6" step="0.02" value={activeWorld.spectrum} oninput={(e) => patchWorld({ spectrum: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Electric Glow <b>{activeWorld.electric.toFixed(2)}</b></span><input type="range" min="0" max="2.5" step="0.04" value={activeWorld.electric} oninput={(e) => patchWorld({ electric: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Water Atmosphere <b>{activeWorld.water.toFixed(2)}</b></span><input type="range" min="0" max="1.5" step="0.02" value={activeWorld.water} oninput={(e) => patchWorld({ water: Number(e.currentTarget.value) })} /></div>
            </section>
          {:else}
            <section class="card">
              <div class="card-head">
                <span class="card-title">ILLUSTRATED INK WORLD</span>
                <button class="mini-btn" onclick={() => (inspectorTab = 'fx')}>FX ({activeFxCount}) →</button>
              </div>
              <div class="s-row"><span>Travel Speed <b>{activeWorld.travel.toFixed(2)}</b></span><input type="range" min="-2" max="2" step="0.05" value={activeWorld.travel} oninput={(e) => patchWorld({ travel: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Zoom <b>{activeWorld.zoom.toFixed(2)}×</b></span><input type="range" min="0.5" max="2.5" step="0.05" value={activeWorld.zoom} oninput={(e) => patchWorld({ zoom: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Horizon Roll <b>{Math.round(activeWorld.cameraRoll)}°</b></span><input type="range" min="-45" max="45" step="1" value={activeWorld.cameraRoll} oninput={(e) => patchWorld({ cameraRoll: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Weather / Rain <b>{Math.round(activeWorld.weather * 100)}%</b></span><input type="range" min="0" max="1" step="0.02" value={activeWorld.weather} oninput={(e) => patchWorld({ weather: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Wind <b>{activeWorld.wind.toFixed(2)}</b></span><input type="range" min="-1" max="1" step="0.04" value={activeWorld.wind} oninput={(e) => patchWorld({ wind: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Sun Disc <b>{activeWorld.disc.toFixed(2)}</b></span><input type="range" min="0" max="1.5" step="0.02" value={activeWorld.disc} oninput={(e) => patchWorld({ disc: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Light Beams <b>{activeWorld.beams.toFixed(2)}</b></span><input type="range" min="0" max="1.5" step="0.02" value={activeWorld.beams} oninput={(e) => patchWorld({ beams: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Valley Fog <b>{activeWorld.fog.toFixed(2)}</b></span><input type="range" min="0" max="1" step="0.02" value={activeWorld.fog} oninput={(e) => patchWorld({ fog: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Valley Flight Angle <b>{activeWorld.flight.toFixed(2)}</b></span><input type="range" min="0" max="1" step="0.02" value={activeWorld.flight} oninput={(e) => patchWorld({ flight: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Terrain Warp <b>{activeWorld.warp.toFixed(2)}</b></span><input type="range" min="0" max="1" step="0.02" value={activeWorld.warp} oninput={(e) => patchWorld({ warp: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Contrast <b>{activeWorld.contrast.toFixed(2)}</b></span><input type="range" min="0.6" max="1.8" step="0.02" value={activeWorld.contrast} oninput={(e) => patchWorld({ contrast: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Ink Bleed <b>{activeWorld.bleed.toFixed(2)}</b></span><input type="range" min="0" max="1" step="0.02" value={activeWorld.bleed} oninput={(e) => patchWorld({ bleed: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Paper Grain <b>{activeWorld.grain.toFixed(2)}</b></span><input type="range" min="0" max="1" step="0.02" value={activeWorld.grain} oninput={(e) => patchWorld({ grain: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Line Weight <b>{activeWorld.line.toFixed(2)}</b></span><input type="range" min="0.3" max="2" step="0.05" value={activeWorld.line} oninput={(e) => patchWorld({ line: Number(e.currentTarget.value) })} /></div>
              <div class="color-row">
                <span>Ink</span>
                <input type="color" value={rgbToHex(activeWorld.inkColor)} oninput={(e) => patchWorld({ inkColor: hexToRgb(e.currentTarget.value) })} />
                <span>Paper</span>
                <input type="color" value={rgbToHex(activeWorld.paperColor)} oninput={(e) => patchWorld({ paperColor: hexToRgb(e.currentTarget.value) })} />
                <span>Accent</span>
                <input type="color" value={rgbToHex(activeWorld.accentColor)} oninput={(e) => patchWorld({ accentColor: hexToRgb(e.currentTarget.value) })} />
              </div>
            </section>
          {/if}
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
                <button class="icon-btn" title={l.enabled ? 'Hide light' : 'Show light'} onclick={() => patchLight(l.id, { enabled: !l.enabled })}>
                  <svg class="ga-ic" viewBox="0 0 24 24">
                    {#if l.enabled}
                      <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z"/><circle cx="12" cy="12" r="2.8"/>
                    {:else}
                      <path d="M3 3l18 18M6.5 6.8C4.3 8.3 2.5 12 2.5 12s3.5 6 9.5 6"/>
                    {/if}
                  </svg>
                </button>
                <button class="icon-btn danger" title="Remove light" onclick={() => removeLight(l.id)}>
                  <svg class="ga-ic" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>
                </button>
              </div>
            {/each}
            {#if selectedLight}
              <div class="s-row"><span>Intensity <b>{Math.round(selectedLight.intensity)}</b></span><input type="range" min="5" max={selectedLight.kind === 'spot' ? 3000 : 300} step="5" value={selectedLight.intensity} oninput={(e) => patchLight(selectedLight.id, { intensity: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Kelvin <b>{Math.round(selectedLight.kelvin ?? 5600)}K</b></span><input type="range" min="1800" max="12000" step="100" value={selectedLight.kelvin ?? 5600} oninput={(e) => patchLight(selectedLight.id, { kelvin: Number(e.currentTarget.value) })} /></div>
            {/if}
          </section>

          <section class="card">
            <div class="card-head">
              <span class="card-title">ENVIRONMENT &amp; SKY</span>
              <button class="mini-btn" onclick={() => (inspectorTab = 'fx')}>
                FX ({activeFxCount}) →
              </button>
            </div>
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
                {#each ENVIRONMENT_ROOMS as r (r.value)}
                  <option value={r.value}>{r.label}</option>
                {/each}
              </select>
            </label>
            <div class="s-row">
              <span>Environment Intensity <b>{(scene.environment.intensity ?? 1).toFixed(2)}</b></span>
              <input
                type="range"
                min="0"
                max="2.5"
                step="0.05"
                value={scene.environment.intensity ?? 1}
                oninput={(e) => (scene = { ...scene, environment: { ...scene.environment, intensity: Number(e.currentTarget.value) } })}
              />
            </div>
            <p class="hint">Kaleidoscope, Signal Pass Ink Print, GPU Strand Hair, Mirror Room, Caustics &amp; Atmosphere live in the <b>FX</b> tab so you can add or remove any effect cleanly.</p>
          </section>
        {:else if inspectorTab === 'camera'}
          <section class="card">
            <div class="card-head">
              <span class="card-title">
                <svg class="ga-ic" viewBox="0 0 24 24"><path d="M3 8a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8z"/><path d="M16 10l5-3v10l-5-3"/></svg>
                SCENE CAMERA VIEWPOINTS
              </span>
              <button class="mini-btn" onclick={() => applyCameraViewpoint('hero')}>Reset</button>
            </div>
            <div class="chip-grid">
              <button class="add-chip" onclick={() => applyCameraViewpoint('hero')}>3/4 Hero</button>
              <button class="add-chip" onclick={() => applyCameraViewpoint('front')}>Front</button>
              <button class="add-chip" onclick={() => applyCameraViewpoint('side')}>Side</button>
              <button class="add-chip" onclick={() => applyCameraViewpoint('top')}>Top</button>
              <button class="add-chip" onclick={() => applyCameraViewpoint('low')}>Low Angle</button>
            </div>
            <div class="card-sub">CINEMA CAMERA PRESETS</div>
            <div class="chip-grid">
              {#each STAGE_CAMERA_PRESETS as p (p.id)}
                <button
                  class="add-chip"
                  title={p.hint}
                  onclick={() => (scene = {
                    ...scene,
                    camera: {
                      ...scene.camera,
                      orbit: Number(p.params.orbit ?? scene.camera.orbit),
                      distance: Math.min(9, Math.max(2, Number(p.params.distance ?? scene.camera.distance) * 0.62)),
                      height: Number(p.params.height ?? scene.camera.height),
                      lens: Number(p.params.lens ?? scene.camera.lens),
                      sensorWidth: Number(p.params.sensorWidth ?? 36),
                      fStop: Number(p.params.aperture ?? scene.camera.fStop),
                      maxCoc: Number(p.params.maxCoc ?? 24),
                      roll: Number(p.params.cameraRoll ?? 0),
                      shutter: Number(p.params.shutter ?? 0),
                      dolly: p.params.rig === 'dolly' ? 0.55 : 0,
                      dollyPeriod: Number(p.params.dollyPeriod ?? 24),
                      drift: Number(p.params.handheld ?? 0),
                    },
                    optics: {
                      ...scene.optics,
                      bloom: Number(p.params.bloom ?? scene.optics.bloom),
                      exposure: Number(p.params.exposure ?? scene.optics.exposure),
                      halation: Number(p.params.halation ?? scene.optics.halation),
                      starburst: Number(p.params.starburst ?? scene.optics.starburst),
                      catsEye: Number(p.params.catsEye ?? scene.optics.catsEye),
                      streak: Number(p.params.streak ?? scene.optics.streak),
                      dispersion: Number(p.params.dispersion ?? scene.optics.dispersion),
                      vignette: Number(p.params.vignette ?? scene.optics.vignette),
                      cinematic: Boolean(p.params.cinematic),
                      grain: Number(p.params.grain ?? 0),
                      tone: (p.params.tone as 'punchy' | 'base' | 'soft') ?? 'punchy',
                    },
                  })}
                >{p.label}</button>
              {/each}
            </div>
          </section>

          <section class="card">
            <div class="card-head"><span class="card-title">TRANSFORM &amp; AIM</span></div>
            <div class="s-row"><span>Orbit <b>{Math.round((scene.camera.orbit * 180) / Math.PI)}°</b></span><input type="range" min="-3.14" max="3.14" step="0.02" value={scene.camera.orbit} oninput={(e) => (scene = { ...scene, camera: { ...scene.camera, orbit: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span><input type="checkbox" class="pub-chk" checked={!!scene.publishedGlobal?.distance} onchange={() => togglePublishGlobal('distance')} /> Distance <b>{scene.camera.distance.toFixed(2)}m</b></span><input type="range" min="1.2" max="12" step="0.05" value={scene.camera.distance} oninput={(e) => (scene = { ...scene, camera: { ...scene.camera, distance: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span>Elevation <b>{scene.camera.height.toFixed(2)}m</b></span><input type="range" min="-2.5" max="5" step="0.05" value={scene.camera.height} oninput={(e) => (scene = { ...scene, camera: { ...scene.camera, height: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span>Target X <b>{scene.camera.targetX.toFixed(2)}m</b></span><input type="range" min="-6" max="6" step="0.05" value={scene.camera.targetX} oninput={(e) => (scene = { ...scene, camera: { ...scene.camera, targetX: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span>Target Y <b>{scene.camera.targetY.toFixed(2)}m</b></span><input type="range" min="-2" max="5" step="0.05" value={scene.camera.targetY} oninput={(e) => (scene = { ...scene, camera: { ...scene.camera, targetY: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span>Target Z <b>{scene.camera.targetZ.toFixed(2)}m</b></span><input type="range" min="-6" max="6" step="0.05" value={scene.camera.targetZ} oninput={(e) => (scene = { ...scene, camera: { ...scene.camera, targetZ: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span>Dutch Roll <b>{Math.round(scene.camera.roll)}°</b></span><input type="range" min="-45" max="45" step="1" value={scene.camera.roll} oninput={(e) => (scene = { ...scene, camera: { ...scene.camera, roll: Number(e.currentTarget.value) } })} /></div>
          </section>

          <section class="card">
            <div class="card-head"><span class="card-title">LENS, SENSOR &amp; DEPTH OF FIELD</span></div>
            <label class="f-row">
              <span>Sensor Format</span>
              <select class="c-select" value={scene.camera.sensorWidth ?? 36} onchange={(e) => (scene = { ...scene, camera: { ...scene.camera, sensorWidth: Number(e.currentTarget.value) } })}>
                {#each STAGE_SENSOR_OPTIONS as opt (opt.value)}
                  <option value={opt.value}>{opt.label}</option>
                {/each}
              </select>
            </label>
            <div class="s-row"><span>Focal Length <b>{scene.camera.lens}mm</b></span><input type="range" min="18" max="135" step="1" value={scene.camera.lens} oninput={(e) => (scene = { ...scene, camera: { ...scene.camera, lens: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span>Aperture <b>f/{scene.camera.fStop.toFixed(1)}</b></span><input type="range" min="0.7" max="16" step="0.1" value={scene.camera.fStop} oninput={(e) => (scene = { ...scene, camera: { ...scene.camera, fStop: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span>Max Bokeh CoC <b>{Math.round(scene.camera.maxCoc ?? 24)}px</b></span><input type="range" min="0" max="48" step="1" value={scene.camera.maxCoc ?? 24} oninput={(e) => (scene = { ...scene, camera: { ...scene.camera, maxCoc: Number(e.currentTarget.value) } })} /></div>
            <label class="chk-row">
              <input type="checkbox" checked={!scene.camera.autoFocus} onchange={(e) => (scene = { ...scene, camera: { ...scene.camera, autoFocus: !e.currentTarget.checked } })} />
              <span>Manual Focus (Rack Focus)</span>
            </label>
            {#if !scene.camera.autoFocus}
              <div class="s-row"><span>Focus Distance <b>{scene.camera.focus.toFixed(2)}m</b></span><input type="range" min="0.5" max="12" step="0.05" value={scene.camera.focus} oninput={(e) => (scene = { ...scene, camera: { ...scene.camera, focus: Number(e.currentTarget.value) } })} /></div>
              <div class="chip-grid">
                {#each scene.items.filter((i) => i.enabled) as it (it.id)}
                  <button class="add-chip" onclick={() => focusOnItem(it)}>Focus: {it.label}</button>
                {/each}
              </div>
            {/if}
          </section>

          <section class="card">
            <div class="card-head"><span class="card-title">CAMERA MOTION &amp; RIG</span></div>
            <div class="s-row"><span><input type="checkbox" class="pub-chk" checked={!!scene.publishedGlobal?.orbitSpeed} onchange={() => togglePublishGlobal('orbitSpeed')} /> Auto Orbit <b>{scene.camera.orbitSpeed.toFixed(2)}</b></span><input type="range" min="-1" max="1" step="0.02" value={scene.camera.orbitSpeed} oninput={(e) => (scene = { ...scene, camera: { ...scene.camera, orbitSpeed: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span><input type="checkbox" class="pub-chk" checked={!!scene.publishedGlobal?.dolly} onchange={() => togglePublishGlobal('dolly')} /> Spline Dolly Breath <b>{(scene.camera.dolly ?? 0).toFixed(2)}m</b></span><input type="range" min="0" max="2.5" step="0.05" value={scene.camera.dolly ?? 0} oninput={(e) => (scene = { ...scene, camera: { ...scene.camera, dolly: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span>Dolly Period <b>{Math.round(scene.camera.dollyPeriod ?? 24)}s</b></span><input type="range" min="4" max="96" step="2" value={scene.camera.dollyPeriod ?? 24} oninput={(e) => (scene = { ...scene, camera: { ...scene.camera, dollyPeriod: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span><input type="checkbox" class="pub-chk" checked={!!scene.publishedGlobal?.drift} onchange={() => togglePublishGlobal('drift')} /> Handheld Drift <b>{(scene.camera.drift ?? 0).toFixed(2)}</b></span><input type="range" min="0" max="1" step="0.02" value={scene.camera.drift ?? 0} oninput={(e) => (scene = { ...scene, camera: { ...scene.camera, drift: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span>Motion Blur Shutter <b>{(scene.camera.shutter ?? 0).toFixed(2)}</b></span><input type="range" min="0" max="0.8" step="0.02" value={scene.camera.shutter ?? 0} oninput={(e) => (scene = { ...scene, camera: { ...scene.camera, shutter: Number(e.currentTarget.value) } })} /></div>
          </section>

          <section class="card">
            <div class="card-head"><span class="card-title">OPTICS, COLOR &amp; FILM CHAIN</span></div>
            <label class="f-row">
              <span>AgX Tone Look</span>
              <select class="c-select" value={scene.optics.tone ?? 'punchy'} onchange={(e) => (scene = { ...scene, optics: { ...scene.optics, tone: e.currentTarget.value as 'punchy' | 'base' | 'soft' } })}>
                <option value="punchy">AgX Punchy (Cinema Contrast)</option>
                <option value="base">AgX Base (Neutral)</option>
                <option value="soft">AgX Soft (Filmic Highlight Roll)</option>
              </select>
            </label>
            <label class="chk-row">
              <input type="checkbox" checked={!!scene.optics.cinematic} onchange={(e) => (scene = { ...scene, optics: { ...scene.optics, cinematic: e.currentTarget.checked } })} />
              <span>Cinematic LUT &amp; Settled Bloom Chain</span>
            </label>
            <div class="s-row"><span>Exposure <b>{scene.optics.exposure.toFixed(2)}</b></span><input type="range" min="0.2" max="2.5" step="0.02" value={scene.optics.exposure} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, exposure: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span>Bloom <b>{scene.optics.bloom.toFixed(3)}</b></span><input type="range" min="0" max="0.4" step="0.005" value={scene.optics.bloom} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, bloom: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span><input type="checkbox" class="pub-chk" checked={!!scene.publishedGlobal?.denoise} onchange={() => togglePublishGlobal('denoise')} /> HDR Denoise <b>{Math.round((scene.optics.denoise ?? 0.42) * 100)}%</b></span><input type="range" min="0" max="1" step="0.02" value={scene.optics.denoise ?? 0.42} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, denoise: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span><input type="checkbox" class="pub-chk" checked={!!scene.publishedGlobal?.halation} onchange={() => togglePublishGlobal('halation')} /> Film Halation <b>{scene.optics.halation.toFixed(2)}</b></span><input type="range" min="0" max="1.5" step="0.02" value={scene.optics.halation} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, halation: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span><input type="checkbox" class="pub-chk" checked={!!scene.publishedGlobal?.starburst} onchange={() => togglePublishGlobal('starburst')} /> Aperture Starburst <b>{scene.optics.starburst.toFixed(2)}</b></span><input type="range" min="0" max="1.5" step="0.02" value={scene.optics.starburst} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, starburst: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span><input type="checkbox" class="pub-chk" checked={!!scene.publishedGlobal?.catsEye} onchange={() => togglePublishGlobal('catsEye')} /> Cat&apos;s-Eye Bokeh <b>{scene.optics.catsEye.toFixed(2)}</b></span><input type="range" min="0" max="1" step="0.02" value={scene.optics.catsEye} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, catsEye: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span>Anamorphic Streak <b>{scene.optics.streak.toFixed(3)}</b></span><input type="range" min="0" max="0.1" step="0.002" value={scene.optics.streak} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, streak: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span>Lens Dispersion <b>{scene.optics.dispersion.toFixed(4)}</b></span><input type="range" min="0" max="0.025" step="0.0005" value={scene.optics.dispersion} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, dispersion: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span>Vignette <b>{scene.optics.vignette.toFixed(2)}</b></span><input type="range" min="0" max="1.2" step="0.02" value={scene.optics.vignette} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, vignette: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span>Film Grain <b>{(scene.optics.grain ?? 0).toFixed(2)}</b></span><input type="range" min="0" max="0.8" step="0.02" value={scene.optics.grain ?? 0} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, grain: Number(e.currentTarget.value) } })} /></div>
          </section>
        {:else}
          {@const furCfg = { ...defaultFurConfig(), ...(scene.furConfig ?? {}) }}
          {@const artCfg = { ...defaultArtConfig(), ...(scene.artConfig ?? {}) }}
          {@const bpCfg = { ...defaultBlueprintConfig(), ...(scene.blueprint ?? {}) }}
          {@const bpActive = !!bpCfg.enabled}
          {@const anyItemFur = scene.items.some((it) => it.enabled && 'furCoat' in it && !!it.furCoat)}
          {@const furActive = scene.furEnabled || anyItemFur}
          {@const artActive = scene.artMedium !== 'none' || !!artCfg.painterlySplats}
          {@const postFxActive = !!scene.optics.postFx && scene.optics.postFx !== 'none'}
          {@const mirrorActive = scene.optics.mirrorFloor !== 'off' || !!scene.optics.mirrorCeiling}

          <section class="card">
            <div class="card-head">
              <span class="card-title">
                <svg class="ga-ic" viewBox="0 0 24 24"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/></svg>
                ADD EFFECT ({activeFxCount} ACTIVE)
              </span>
              {#if activeFxCount > 0}
                <button class="mini-btn danger" onclick={() => { scene = clearAllFx(scene); statusMsg = 'Cleared all active FX'; }} title="Remove Kaleidoscope, Art Medium, Fur, Mirror Room and atmosphere FX">
                  Clear All
                </button>
              {/if}
            </div>
            <div class="card-sub">HAND-DRAWN &amp; PRINT (3D-AWARE · PICK ONE)</div>
            <div class="chip-grid">
              {#each CREATOR_ART_MEDIUMS.filter((m) => m.group === 'Hand-Drawn & Print') as m (m.value)}
                <button
                  class="add-chip"
                  class:on={scene.artMedium === m.value}
                  onclick={() => (scene = { ...scene, artMedium: scene.artMedium === m.value ? 'none' : m.value, artMediumStrength: scene.artMediumStrength || 0.92 })}
                >+ {m.label.split(' (')[0]}</button>
              {/each}
            </div>
            <div class="card-sub">APPARITION 3D-EXCLUSIVE FX (DEPTH · NORMALS · VELOCITY)</div>
            <div class="chip-grid">
              {#each CREATOR_ART_MEDIUMS.filter((m) => m.group === 'Apparition 3D FX') as m (m.value)}
                <button
                  class="add-chip"
                  class:on={scene.artMedium === m.value}
                  disabled={!!scene.perfectLoop && !m.loopSafe}
                  title={scene.perfectLoop && !m.loopSafe ? 'Disabled in Perfect Loop Mode (temporal trail)' : m.label}
                  onclick={() => (scene = { ...scene, artMedium: scene.artMedium === m.value ? 'none' : m.value, artMediumStrength: scene.artMediumStrength || 0.92 })}
                >+ {m.label}</button>
              {/each}
              <button class="add-chip" class:on={furActive} onclick={() => {
                if (furActive) {
                  scene = { ...scene, furEnabled: false, items: scene.items.map((it) => ('furCoat' in it ? ({ ...it, furCoat: false } as CreatorItem) : it)) };
                } else {
                  patchFur({ mode: 'strands', plume: true });
                }
              }}>+ GPU Strand Hair</button>
              <button class="add-chip" class:on={artCfg.painterlySplats} onclick={() => patchArt({ painterlySplats: !artCfg.painterlySplats })}>+ 3D Brush Splats</button>
              <button class="add-chip" class:on={bpActive} onclick={() => patchBlueprint({ enabled: !bpActive })}>+ 3D Blueprint Telemetry</button>
            </div>
            <div class="card-sub">NEXT-GEN GI, WARP &amp; MIRROR FX</div>
            <div class="chip-grid">
              <button class="add-chip" class:on={(scene.optics.hrcGi ?? 0) > 0.02} onclick={() => (scene = { ...scene, optics: { ...scene.optics, hrcGi: (scene.optics.hrcGi ?? 0) > 0.02 ? 0 : 0.75 } })}>+ HRC 2.5D GI</button>
              <button class="add-chip" class:on={(scene.optics.nrcGi ?? 0) > 0.02} onclick={() => (scene = { ...scene, optics: { ...scene.optics, nrcGi: (scene.optics.nrcGi ?? 0) > 0.02 ? 0 : 0.7 } })}>+ Neural GI</button>
              <button class="add-chip" class:on={(scene.optics.sssss ?? 0) > 0.02} onclick={() => (scene = { ...scene, optics: { ...scene.optics, sssss: (scene.optics.sssss ?? 0) > 0.02 ? 0 : 0.55 } })}>+ Subsurface SSS</button>
              <button class="add-chip" class:on={(scene.optics.ssr ?? 0) > 0.02} onclick={() => (scene = { ...scene, optics: { ...scene.optics, ssr: (scene.optics.ssr ?? 0) > 0.02 ? 0 : 0.65 } })}>+ SSR Reflections</button>
              <button class="add-chip" class:on={scene.optics.postFx === 'kaleido'} onclick={() => (scene = { ...scene, optics: { ...scene.optics, postFx: scene.optics.postFx === 'kaleido' ? 'none' : 'kaleido', postFxMix: scene.optics.postFxMix || 0.65 } })}>+ Kaleidoscope</button>
              <button class="add-chip" class:on={scene.optics.postFx === 'feedback'} disabled={!!scene.perfectLoop} title={scene.perfectLoop ? 'Disabled in Perfect Loop Mode (feedback trail)' : 'Feedback Trails'} onclick={() => (scene = { ...scene, optics: { ...scene.optics, postFx: scene.optics.postFx === 'feedback' ? 'none' : 'feedback', postFxMix: scene.optics.postFxMix || 0.6 } })}>+ Feedback Trails</button>
              <button class="add-chip" class:on={scene.optics.postFx === 'liquid-warp'} onclick={() => (scene = { ...scene, optics: { ...scene.optics, postFx: scene.optics.postFx === 'liquid-warp' ? 'none' : 'liquid-warp', postFxMix: scene.optics.postFxMix || 0.55 } })}>+ Liquid Warp</button>
              <button class="add-chip" class:on={scene.optics.postFx === 'prism-warp'} onclick={() => (scene = { ...scene, optics: { ...scene.optics, postFx: scene.optics.postFx === 'prism-warp' ? 'none' : 'prism-warp', postFxMix: scene.optics.postFxMix || 0.55 } })}>+ Prism Warp</button>
              <button class="add-chip" class:on={mirrorActive} onclick={() => (scene = { ...scene, optics: { ...scene.optics, mirrorFloor: mirrorActive ? 'off' : 'mirror', mirrorCeiling: false } })}>+ Mirror Room</button>
              <button class="add-chip" class:on={scene.optics.caustics !== 'off'} onclick={() => (scene = { ...scene, optics: { ...scene.optics, caustics: scene.optics.caustics === 'off' ? 'auto' : 'off' } })}>+ Caustics</button>
              <button class="add-chip" class:on={scene.optics.haze > 0.002} onclick={() => (scene = { ...scene, optics: { ...scene.optics, haze: scene.optics.haze > 0.002 ? 0 : 0.022 } })}>+ Volumetric Haze</button>
              <button class="add-chip" class:on={scene.optics.halation > 0.02} onclick={() => (scene = { ...scene, optics: { ...scene.optics, halation: scene.optics.halation > 0.02 ? 0 : 0.45 } })}>+ Film Halation</button>
            </div>
            <p class="hint">Every active effect appears below with a 1-click remove button. 3D-Aware FX read real Depth, Normals &amp; Velocity from Ghost Forge.</p>
          </section>

          {#if bpActive}
            <section class="card fx-card">
              <div class="card-head">
                <span class="card-title">3D BLUEPRINT &amp; BLOB TELEMETRY</span>
                <button
                  class="icon-btn danger"
                  title="Remove 3D Blueprint Telemetry"
                  onclick={() => patchBlueprint({ enabled: false })}
                >
                  <svg class="ga-ic" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>
                </button>
              </div>
              <label class="f-row">
                <span>Drafting Palette</span>
                <select class="c-select" value={String(bpCfg.palette)} onchange={(e) => patchBlueprint({ palette: Number(e.currentTarget.value) })}>
                  <option value="0">Classic Blueprint (Cobalt)</option>
                  <option value="1">Technical CAD Dark</option>
                  <option value="2">Architectural Vellum</option>
                  <option value="3">Neon Telemetry</option>
                  <option value="4">Phosphor Radar</option>
                </select>
              </label>
              <div class="s-row"><span><input type="checkbox" class="pub-chk" checked={!!scene.publishedGlobal?.bpMix} onchange={() => togglePublishGlobal('bpMix')} /> HUD Opacity <b>{Math.round(bpCfg.mix * 100)}%</b></span><input type="range" min="0" max="1" step="0.02" value={bpCfg.mix} oninput={(e) => patchBlueprint({ mix: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span><input type="checkbox" class="pub-chk" checked={!!scene.publishedGlobal?.bpWash} onchange={() => togglePublishGlobal('bpWash')} /> Blueprint Wash <b>{Math.round(bpCfg.blueprintWash * 100)}%</b></span><input type="range" min="0" max="1" step="0.02" value={bpCfg.blueprintWash} oninput={(e) => patchBlueprint({ blueprintWash: Number(e.currentTarget.value) })} /></div>
              <label class="f-row">
                <span>Blob Track Mode</span>
                <select class="c-select" value={String(bpCfg.trackMode)} onchange={(e) => patchBlueprint({ trackMode: Number(e.currentTarget.value) })}>
                  <option value="0">Highlights</option>
                  <option value="1">Mass / Luminance</option>
                  <option value="2">Edges / Contours</option>
                  <option value="3">Free Orbit (Loop-Safe)</option>
                </select>
              </label>
              <div class="s-row"><span><input type="checkbox" class="pub-chk" checked={!!scene.publishedGlobal?.bpTargets} onchange={() => togglePublishGlobal('bpTargets')} /> Tracked Blobs <b>{Math.round(bpCfg.targetCount)}</b></span><input type="range" min="1" max="12" step="1" value={bpCfg.targetCount} oninput={(e) => patchBlueprint({ targetCount: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Blob Threshold <b>{bpCfg.threshold.toFixed(2)}</b></span><input type="range" min="0.01" max="0.7" step="0.01" value={bpCfg.threshold} oninput={(e) => patchBlueprint({ threshold: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Track Smoothing <b>{Math.round(bpCfg.follow * 100)}%</b></span><input type="range" min="0" max="0.95" step="0.02" value={bpCfg.follow} oninput={(e) => patchBlueprint({ follow: Number(e.currentTarget.value) })} /></div>
              {#if bpCfg.trackMode === 3}
                <div class="s-row"><span>Orbit Drift <b>{bpCfg.drift.toFixed(2)}</b></span><input type="range" min="0" max="1.5" step="0.05" value={bpCfg.drift} oninput={(e) => patchBlueprint({ drift: Number(e.currentTarget.value) })} /></div>
              {/if}
              <div class="card-sub">AXES, DIMENSIONS &amp; NOTCHES</div>
              <label class="chk-row">
                <input type="checkbox" checked={bpCfg.showAxes} onchange={(e) => patchBlueprint({ showAxes: e.currentTarget.checked })} />
                <span>X / Y / Z &amp; 0 Datum Axes</span>
              </label>
              <label class="chk-row">
                <input type="checkbox" checked={bpCfg.showDimensions} onchange={(e) => patchBlueprint({ showDimensions: e.currentTarget.checked })} />
                <span>CAD Dimension &amp; Witness Lines</span>
              </label>
              <label class="chk-row">
                <input type="checkbox" checked={bpCfg.showNotches} onchange={(e) => patchBlueprint({ showNotches: e.currentTarget.checked })} />
                <span>Ruler Notches / Tick Marks</span>
              </label>
              <label class="f-row">
                <span>Measure Axes (Point-to-Point)</span>
                <select class="c-select" value={String(bpCfg.measureAxes ?? 0)} onchange={(e) => patchBlueprint({ measureAxes: Number(e.currentTarget.value) })}>
                  <option value="0">X + Y + Z (Full 3D Depth)</option>
                  <option value="1">X + Y (Orthogonal)</option>
                  <option value="2">X Only (Horizontal Span)</option>
                  <option value="3">Y Only (Vertical Span)</option>
                  <option value="4">Z Only (Depth Span)</option>
                  <option value="5">Direct Distance</option>
                </select>
              </label>
              <label class="chk-row">
                <input type="checkbox" checked={bpCfg.showGrid} onchange={(e) => patchBlueprint({ showGrid: e.currentTarget.checked })} />
                <span>Drafting Graph Grid</span>
              </label>
              <label class="chk-row">
                <input type="checkbox" checked={!!bpCfg.show3dCage} onchange={(e) => patchBlueprint({ show3dCage: e.currentTarget.checked })} />
                <span>3D Static Object CAD Cage</span>
              </label>
              {#if bpCfg.showAxes}
                <div class="s-row"><span>0 Origin X <b>{bpCfg.originX.toFixed(2)}</b></span><input type="range" min="-0.45" max="0.45" step="0.01" value={bpCfg.originX} oninput={(e) => patchBlueprint({ originX: Number(e.currentTarget.value) })} /></div>
                <div class="s-row"><span>0 Origin Y <b>{bpCfg.originY.toFixed(2)}</b></span><input type="range" min="-0.45" max="0.45" step="0.01" value={bpCfg.originY} oninput={(e) => patchBlueprint({ originY: Number(e.currentTarget.value) })} /></div>
              {/if}
              {#if bpCfg.showNotches}
                <div class="s-row"><span><input type="checkbox" class="pub-chk" checked={!!scene.publishedGlobal?.bpNotchDensity} onchange={() => togglePublishGlobal('bpNotchDensity')} /> Notch Density <b>{Math.round(bpCfg.notchDensity)}</b></span><input type="range" min="4" max="32" step="1" value={bpCfg.notchDensity} oninput={(e) => patchBlueprint({ notchDensity: Number(e.currentTarget.value) })} /></div>
              {/if}
              {#if bpCfg.showGrid}
                <div class="s-row"><span>Grid Density <b>{Math.round(bpCfg.gridDensity)}</b></span><input type="range" min="4" max="24" step="1" value={bpCfg.gridDensity} oninput={(e) => patchBlueprint({ gridDensity: Number(e.currentTarget.value) })} /></div>
              {/if}
              <label class="f-row">
                <span>Connectors</span>
                <select class="c-select" value={String(bpCfg.connectorMode)} onchange={(e) => patchBlueprint({ connectorMode: Number(e.currentTarget.value) })}>
                  <option value="0">Off</option>
                  <option value="1">Chain</option>
                  <option value="2">Closed Circuit</option>
                  <option value="3">Origin 0 Hub</option>
                  <option value="4">Orthogonal 90° CAD</option>
                  <option value="5">Dashed Telemetry</option>
                </select>
              </label>
              <label class="f-row">
                <span>Point Marker / Frame</span>
                <select class="c-select" value={String(bpCfg.boxStyle)} onchange={(e) => patchBlueprint({ boxStyle: Number(e.currentTarget.value) })}>
                  <option value="0">CAD Point Crosshair</option>
                  <option value="1">CAD Corner Brackets</option>
                  <option value="2">Full Bounding Box</option>
                  <option value="3">3D Wireframe Cube</option>
                  <option value="4">Polar Target Ring</option>
                  <option value="5">Points Only</option>
                </select>
              </label>
              <label class="f-row">
                <span>Telemetry Labels</span>
                <select class="c-select" value={String(bpCfg.showLabels)} onchange={(e) => patchBlueprint({ showLabels: Number(e.currentTarget.value) })}>
                  <option value="0">Off</option>
                  <option value="1">ΔX / ΔY / ΔZ Span Distances</option>
                  <option value="2">Point X / Y / Z Coords</option>
                  <option value="3">ID + Dist from 0</option>
                </select>
              </label>
              <div class="s-row"><span><input type="checkbox" class="pub-chk" checked={!!scene.publishedGlobal?.bpLineWeight} onchange={() => togglePublishGlobal('bpLineWeight')} /> Line Weight <b>{bpCfg.lineWeight.toFixed(2)}px</b></span><input type="range" min="0.4" max="3.5" step="0.05" value={bpCfg.lineWeight} oninput={(e) => patchBlueprint({ lineWeight: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Frame Scale <b>{bpCfg.boxScale.toFixed(2)}×</b></span><input type="range" min="0.3" max="2.0" step="0.05" value={bpCfg.boxScale} oninput={(e) => patchBlueprint({ boxScale: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span><input type="checkbox" class="pub-chk" checked={!!scene.publishedGlobal?.bpAudioPulse} onchange={() => togglePublishGlobal('bpAudioPulse')} /> Audio Pulse <b>{bpCfg.audioPulse.toFixed(2)}</b></span><input type="range" min="0" max="1.5" step="0.05" value={bpCfg.audioPulse} oninput={(e) => patchBlueprint({ audioPulse: Number(e.currentTarget.value) })} /></div>
            </section>
          {/if}

          {#if postFxActive}
            <section class="card fx-card">
              <div class="card-head">
                <span class="card-title">2D WARP &amp; KALEIDOSCOPE FX</span>
                <button
                  class="icon-btn danger"
                  title="Remove 2D Post FX"
                  onclick={() => (scene = { ...scene, optics: { ...scene.optics, postFx: 'none' } })}
                >
                  <svg class="ga-ic" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>
                </button>
              </div>
              <label class="f-row">
                <span>Effect Type</span>
                <select class="c-select" value={scene.optics.postFx} onchange={(e) => (scene = { ...scene, optics: { ...scene.optics, postFx: e.currentTarget.value as CreatorScene['optics']['postFx'] } })}>
                  <option value="kaleido">Kaleidoscope Warp</option>
                  <option value="feedback">Feedback Trails</option>
                  <option value="liquid-warp">Liquid Warp</option>
                  <option value="prism-warp">Prism Warp</option>
                </select>
              </label>
              <div class="s-row">
                <span>Mix / Strength <b>{Math.round((scene.optics.postFxMix ?? 0.6) * 100)}%</b></span>
                <input type="range" min="0" max="1" step="0.02" value={scene.optics.postFxMix ?? 0.6} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, postFxMix: Number(e.currentTarget.value) } })} />
              </div>
            </section>
          {/if}

          {#if artActive}
            <section class="card fx-card">
              <div class="card-head">
                <span class="card-title">3D DRAWING &amp; ART MEDIUM</span>
                <button
                  class="icon-btn danger"
                  title="Remove Art Medium & Painterly Splats"
                  onclick={() => (scene = { ...scene, artMedium: 'none', artConfig: { ...artCfg, painterlySplats: false } })}
                >
                  <svg class="ga-ic" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>
                </button>
              </div>
              <label class="f-row">
                <span>Drawing / Paint Style (applies to ANY 3D scene)</span>
                <select class="c-select" value={scene.artMedium} onchange={(e) => (scene = { ...scene, artMedium: e.currentTarget.value as CreatorArtMedium })}>
                  {#each CREATOR_ART_MEDIUMS as m (m.value)}
                    <option value={m.value}>{m.label}</option>
                  {/each}
                </select>
              </label>
              {#if scene.artMedium !== 'none'}
                <div class="s-row"><span>Medium Blend <b>{Math.round(scene.artMediumStrength * 100)}%</b></span><input type="range" min="0" max="1" step="0.02" value={scene.artMediumStrength} oninput={(e) => (scene = { ...scene, artMediumStrength: Number(e.currentTarget.value) })} /></div>
                <div class="s-row"><span>Stroke / Cut Scale <b>{artCfg.strokeScale.toFixed(2)}</b></span><input type="range" min="0.4" max="2.5" step="0.05" value={artCfg.strokeScale} oninput={(e) => patchArt({ strokeScale: Number(e.currentTarget.value) })} /></div>
                <div class="s-row"><span>Outline Ink Weight <b>{artCfg.inkWeight.toFixed(2)}</b></span><input type="range" min="0" max="2" step="0.05" value={artCfg.inkWeight} oninput={(e) => patchArt({ inkWeight: Number(e.currentTarget.value) })} /></div>
                <div class="s-row"><span>Impasto / Relief <b>{artCfg.relief.toFixed(2)}</b></span><input type="range" min="0" max="2" step="0.05" value={artCfg.relief} oninput={(e) => patchArt({ relief: Number(e.currentTarget.value) })} /></div>
                <div class="s-row"><span>Paper / Canvas Grain <b>{artCfg.paperGrain.toFixed(2)}</b></span><input type="range" min="0" max="1" step="0.02" value={artCfg.paperGrain} oninput={(e) => patchArt({ paperGrain: Number(e.currentTarget.value) })} /></div>
                <div class="s-row"><span>Hand-Drawn Boil <b>{Math.round(artCfg.boilFps)} fps</b></span><input type="range" min="0" max="24" step="1" value={artCfg.boilFps} oninput={(e) => patchArt({ boilFps: Number(e.currentTarget.value) })} /></div>
                <div class="s-row"><span>Pigment Palette Mix <b>{Math.round(artCfg.pigment * 100)}%</b></span><input type="range" min="0" max="1" step="0.02" value={artCfg.pigment} oninput={(e) => patchArt({ pigment: Number(e.currentTarget.value) })} /></div>
              {/if}
              <label class="chk-row">
                <input type="checkbox" checked={artCfg.painterlySplats} onchange={(e) => patchArt({ painterlySplats: e.currentTarget.checked })} />
                <span>3D Painterly Brush Splats</span>
              </label>
              {#if artCfg.painterlySplats}
                <div class="s-row"><span>Brush Splat Count <b>{Math.round(artCfg.splatCount / 1000)}k</b></span><input type="range" min="8000" max="120000" step="4000" value={artCfg.splatCount} oninput={(e) => patchArt({ splatCount: Number(e.currentTarget.value) })} /></div>
                <div class="s-row"><span>Brush Size <b>{artCfg.splatSize.toFixed(3)}</b></span><input type="range" min="0.02" max="0.14" step="0.005" value={artCfg.splatSize} oninput={(e) => patchArt({ splatSize: Number(e.currentTarget.value) })} /></div>
              {/if}
            </section>
          {/if}

          {#if furActive}
            <section class="card fx-card">
              <div class="card-head">
                <span class="card-title">GPU STRAND HAIR &amp; FUR</span>
                <button
                  class="icon-btn danger"
                  title="Remove Hair & Fur from scene and items"
                  onclick={() => (scene = { ...scene, furEnabled: false, items: scene.items.map((it) => ('furCoat' in it ? ({ ...it, furCoat: false } as CreatorItem) : it)) })}
                >
                  <svg class="ga-ic" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>
                </button>
              </div>
              <label class="f-row">
                <span>Hair Engine Mode</span>
                <select class="c-select" value={furCfg.mode} onchange={(e) => patchFur({ mode: e.currentTarget.value as 'strands' | 'shells' })}>
                  <option value="strands">GPU Ribbon Strands (Marschner PBR)</option>
                  <option value="shells">Volumetric Fur Shells (Soft Plush)</option>
                </select>
              </label>
              <label class="chk-row">
                <input type="checkbox" checked={furCfg.plume} onchange={(e) => patchFur({ plume: e.currentTarget.checked })} />
                <span>Flowing Plume Curl &amp; Silhouette</span>
              </label>
              <div class="s-row"><span>Strand Length <b>{furCfg.length.toFixed(2)}m</b></span><input type="range" min="0.04" max="0.95" step="0.01" value={furCfg.length} oninput={(e) => patchFur({ length: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Strand Density <b>{Math.round(furCfg.density)}</b></span><input type="range" min="32" max="240" step="4" value={furCfg.density} oninput={(e) => patchFur({ density: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Thickness <b>{furCfg.thickness.toFixed(2)}</b></span><input type="range" min="0.15" max="1.2" step="0.02" value={furCfg.thickness} oninput={(e) => patchFur({ thickness: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Clump Grouping <b>{furCfg.clump.toFixed(2)}</b></span><input type="range" min="0" max="1" step="0.02" value={furCfg.clump} oninput={(e) => patchFur({ clump: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Stiffness <b>{furCfg.stiffness.toFixed(2)}</b></span><input type="range" min="0.05" max="1" step="0.02" value={furCfg.stiffness} oninput={(e) => patchFur({ stiffness: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Gravity Droop <b>{furCfg.gravity.toFixed(2)}</b></span><input type="range" min="0" max="1" step="0.02" value={furCfg.gravity} oninput={(e) => patchFur({ gravity: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Curl Wave <b>{furCfg.curl.toFixed(2)}</b></span><input type="range" min="0" max="1" step="0.02" value={furCfg.curl} oninput={(e) => patchFur({ curl: Number(e.currentTarget.value) })} /></div>
              <div class="s-row"><span>Wind Sway <b>{furCfg.windStrength.toFixed(2)}</b></span><input type="range" min="0" max="1.6" step="0.02" value={furCfg.windStrength} oninput={(e) => patchFur({ windStrength: Number(e.currentTarget.value) })} /></div>
              <div class="color-row">
                <span>Root</span>
                <input type="color" value={rgbToHex(furCfg.rootColor)} oninput={(e) => patchFur({ rootColor: hexToRgb(e.currentTarget.value) })} />
                <span>Tip</span>
                <input type="color" value={rgbToHex(furCfg.tipColor)} oninput={(e) => patchFur({ tipColor: hexToRgb(e.currentTarget.value) })} />
              </div>
              <div class="card-sub">BIOLUMINESCENT HAIR WAVES (ANEMONE / ABYSSAL)</div>
              <div class="s-row"><span>Glow Wave Intensity <b>{(furCfg.glowWave ?? 0).toFixed(2)}</b></span><input type="range" min="0" max="4" step="0.05" value={furCfg.glowWave ?? 0} oninput={(e) => patchFur({ glowWave: Number(e.currentTarget.value) })} /></div>
              {#if (furCfg.glowWave ?? 0) > 0.01}
                <div class="s-row"><span>Wave Speed <b>{(furCfg.glowSpeed ?? 1.8).toFixed(2)}</b></span><input type="range" min="-6" max="6" step="0.1" value={furCfg.glowSpeed ?? 1.8} oninput={(e) => patchFur({ glowSpeed: Number(e.currentTarget.value) })} /></div>
                <div class="s-row"><span>Wave Ripples <b>{(furCfg.glowFreq ?? 2.4).toFixed(1)}</b></span><input type="range" min="0.5" max="10" step="0.1" value={furCfg.glowFreq ?? 2.4} oninput={(e) => patchFur({ glowFreq: Number(e.currentTarget.value) })} /></div>
                <div class="color-row">
                  <span>Wave Glow Color</span>
                  <input type="color" value={rgbToHex(furCfg.glowColor ?? [46, 235, 255])} oninput={(e) => patchFur({ glowColor: hexToRgb(e.currentTarget.value) })} />
                </div>
              {/if}
            </section>
          {/if}

          {#if mirrorActive}
            <section class="card fx-card">
              <div class="card-head">
                <span class="card-title">MIRROR ROOM</span>
                <button
                  class="icon-btn danger"
                  title="Remove Mirror Room"
                  onclick={() => (scene = { ...scene, optics: { ...scene.optics, mirrorFloor: 'off', mirrorCeiling: false } })}
                >
                  <svg class="ga-ic" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>
                </button>
              </div>
              <label class="f-row">
                <span>Mirror Floor</span>
                <select class="c-select" value={scene.optics.mirrorFloor} onchange={(e) => (scene = { ...scene, optics: { ...scene.optics, mirrorFloor: e.currentTarget.value as 'off' | 'mirror' | 'water' } })}>
                  <option value="off">Off</option>
                  <option value="mirror">Infinite Mirror</option>
                  <option value="water">Rippling Water Mirror</option>
                </select>
              </label>
              <label class="chk-row">
                <input type="checkbox" checked={!!scene.optics.mirrorCeiling} onchange={(e) => (scene = { ...scene, optics: { ...scene.optics, mirrorCeiling: e.currentTarget.checked } })} />
                <span>Mirror Ceiling</span>
              </label>
            </section>
          {/if}

          <section class="card">
            <div class="card-head">
              <span class="card-title">CAUSTICS, ATMOSPHERE &amp; DENOISE</span>
              <button
                class="mini-btn"
                onclick={() => (scene = { ...scene, optics: { ...scene.optics, caustics: 'off', haze: 0, halation: 0, starburst: 0, streak: 0 } })}
                title="Zero out atmospheric & optical glow passes"
              >Zero</button>
            </div>
            <label class="f-row">
              <span>Spectral Caustics</span>
              <select class="c-select" value={scene.optics.caustics} onchange={(e) => (scene = { ...scene, optics: { ...scene.optics, caustics: e.currentTarget.value as CreatorScene['optics']['caustics'] } })}>
                <option value="auto">Auto (Refractive Glass)</option>
                <option value="full">Full Spectral Caustics</option>
                <option value="floor">Floor Caustics Only</option>
                <option value="off">Off</option>
              </select>
            </label>
            <div class="s-row"><span><input type="checkbox" class="pub-chk" checked={!!scene.publishedGlobal?.denoise} onchange={() => togglePublishGlobal('denoise')} /> HDR Denoise <b>{Math.round((scene.optics.denoise ?? 0.42) * 100)}%</b></span><input type="range" min="0" max="1" step="0.02" value={scene.optics.denoise ?? 0.42} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, denoise: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span>HRC 2.5D Global Illumination <b>{(scene.optics.hrcGi ?? 0).toFixed(2)}</b></span><input type="range" min="0" max="2" step="0.05" value={scene.optics.hrcGi ?? 0} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, hrcGi: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span>Neural Radiance Cache GI <b>{(scene.optics.nrcGi ?? 0).toFixed(2)}</b></span><input type="range" min="0" max="2" step="0.05" value={scene.optics.nrcGi ?? 0} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, nrcGi: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span>Subsurface Scattering (SSS) <b>{(scene.optics.sssss ?? 0).toFixed(2)}</b></span><input type="range" min="0" max="1" step="0.02" value={scene.optics.sssss ?? 0} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, sssss: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span>Screen-Space Reflections <b>{(scene.optics.ssr ?? 0).toFixed(2)}</b></span><input type="range" min="0" max="1" step="0.02" value={scene.optics.ssr ?? 0} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, ssr: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span>Volumetric Haze <b>{scene.optics.haze.toFixed(3)}</b></span><input type="range" min="0" max="0.08" step="0.002" value={scene.optics.haze} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, haze: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span><input type="checkbox" class="pub-chk" checked={!!scene.publishedGlobal?.halation} onchange={() => togglePublishGlobal('halation')} /> Film Halation <b>{scene.optics.halation.toFixed(2)}</b></span><input type="range" min="0" max="1.5" step="0.02" value={scene.optics.halation} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, halation: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span><input type="checkbox" class="pub-chk" checked={!!scene.publishedGlobal?.starburst} onchange={() => togglePublishGlobal('starburst')} /> Aperture Starburst <b>{scene.optics.starburst.toFixed(2)}</b></span><input type="range" min="0" max="1.5" step="0.02" value={scene.optics.starburst} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, starburst: Number(e.currentTarget.value) } })} /></div>
            <div class="s-row"><span>Anamorphic Streak <b>{scene.optics.streak.toFixed(3)}</b></span><input type="range" min="0" max="0.1" step="0.002" value={scene.optics.streak} oninput={(e) => (scene = { ...scene, optics: { ...scene.optics, streak: Number(e.currentTarget.value) } })} /></div>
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
    grid-template-columns: repeat(5, minmax(0, 1fr));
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
  .fx-card {
    border-color: var(--ga-selection-line, rgba(82, 120, 255, 0.34));
  }
  .mini-btn.danger:hover {
    border-color: var(--tl-on, #ff725f);
    color: var(--tl-on, #ff725f);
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
    align-items: center;
    gap: 5px;
    min-width: 0;
    width: 100%;
  }
  .add-form-row .c-select {
    flex: 1 1 0;
    min-width: 0;
    width: 0;
  }
  .add-form-row .add-btn {
    flex: 0 0 auto;
    height: 26px;
    padding: 0 7px;
    font-size: 10px;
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
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: grab;
  }
  .vp-stage:active { cursor: grabbing; }
  .vp-stage.paint-cursor, .vp-stage.paint-cursor:active { cursor: crosshair; }
  .vp-frame {
    position: relative;
    flex: none;
    overflow: hidden;
    border: 1px solid var(--ga-line-1, rgba(255, 255, 255, 0.08));
    box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.65);
  }
  .drag-hud {
    position: absolute;
    left: 50%;
    bottom: 12px;
    transform: translateX(-50%);
    z-index: 9;
    padding: 4px 10px;
    border-radius: 99px;
    background: rgba(14, 18, 30, 0.92);
    border: 1px solid var(--ga-selection-line, #5278ff);
    color: var(--ga-selection-ink, #e0e8ff);
    font: 600 11px/1.2 var(--ga-font-mono, ui-monospace, monospace);
    pointer-events: none;
    white-space: nowrap;
  }
  .loop-sel {
    height: 20px;
    border: 0;
    border-radius: 4px;
    background: var(--ga-sub, #14171f);
    color: var(--ga-selection-ink, #e0e8ff);
    font-size: 10.5px;
    font-weight: 700;
    padding: 0 4px;
  }
  .add-chip:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }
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
  .handle { cursor: move; pointer-events: all; }
  .handle text {
    fill: var(--ga-ink-0, #e8ecf5);
    font-size: 10.5px;
    font-weight: 600;
    paint-order: stroke;
    stroke: rgba(5, 7, 11, 0.85);
    stroke-width: 3px;
    user-select: none;
    pointer-events: none;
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
  .gizmo-bar {
    position: absolute;
    top: 10px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 8;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 4px 6px;
    background: rgba(14, 16, 22, 0.9);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.14));
    border-radius: var(--ga-r-soft, 8px);
    backdrop-filter: blur(8px);
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45);
    max-width: calc(100% - 20px);
    overflow-x: auto;
  }
  .paint-studio-bar {
    position: absolute;
    top: 48px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 8;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 6px;
    background: rgba(10, 18, 28, 0.92);
    border: 1px solid rgba(66, 200, 255, 0.32);
    border-radius: var(--ga-r-soft, 8px);
    backdrop-filter: blur(8px);
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45);
    max-width: calc(100% - 20px);
    overflow-x: auto;
  }
  .gz-select {
    height: 24px;
    max-width: 126px;
    padding: 0 6px;
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: 5px;
    background: var(--ga-slot, #07090e);
    color: var(--ga-ink-1, #c8c4bc);
    font-size: 11px;
    font-weight: 600;
  }
  .gz-select.active {
    border-color: var(--ga-selection-line, #5278ff);
    background: var(--ga-selection-bg, #1c2a5c);
    color: var(--ga-selection-ink, #e0e8ff);
  }
  .gz-sep {
    width: 1px;
    height: 16px;
    background: var(--ga-line-2, rgba(255, 255, 255, 0.14));
    margin: 0 2px;
  }
  .gz-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 24px;
    padding: 0 7px;
    border: 1px solid transparent;
    border-radius: 5px;
    background: transparent;
    color: var(--ga-ink-1, #c8c4bc);
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }
  .gz-btn:hover {
    background: var(--ga-raise, #1b202c);
    color: var(--ga-ink-0, #f2ede4);
  }
  .gz-btn.on {
    background: var(--ga-selection-bg, #1c2a5c);
    border-color: var(--ga-selection-line, #5278ff);
    color: var(--ga-selection-ink, #e0e8ff);
  }
  .gz-btn kbd {
    font-family: var(--ga-font-mono, ui-monospace, monospace);
    font-size: 9.5px;
    opacity: 0.7;
    padding: 0 2px;
  }
  .gz-axis { cursor: pointer; pointer-events: all; }
  .gz-axis .hit {
    stroke: transparent;
    stroke-width: 22;
    stroke-linecap: round;
    pointer-events: stroke;
  }
  .gz-axis .vis {
    stroke-width: 2.5;
    stroke-linecap: round;
    pointer-events: none;
  }
  .gz-axis text {
    font-size: 10.5px;
    font-weight: 700;
    user-select: none;
    paint-order: stroke;
    stroke: rgba(5, 7, 11, 0.9);
    stroke-width: 2.5px;
    pointer-events: none;
  }
  .gz-axis.ax-x .vis { stroke: #ff5c5c; }
  .gz-axis.ax-x circle, .gz-axis.ax-x rect, .gz-axis.ax-x text { fill: #ff5c5c; }
  .gz-axis.ax-y .vis { stroke: #46d18a; }
  .gz-axis.ax-y circle, .gz-axis.ax-y rect, .gz-axis.ax-y text { fill: #46d18a; }
  .gz-axis.ax-z .vis { stroke: #5a8bff; }
  .gz-axis.ax-z circle, .gz-axis.ax-z rect, .gz-axis.ax-z text { fill: #5a8bff; }
  .gz-axis:hover .vis { stroke-width: 3.4; filter: brightness(1.25); }
  .gz-center {
    fill: rgba(28, 42, 92, 0.85);
    stroke: #8aa4ff;
    stroke-width: 1.6;
    cursor: move;
  }
  .gz-center:hover { fill: #5278ff; }
  .gz-ring { cursor: grab; pointer-events: all; }
  .gz-ring .hit {
    fill: none;
    stroke: transparent;
    stroke-width: 18;
    pointer-events: stroke;
  }
  .gz-ring .vis {
    fill: none;
    stroke-width: 2;
    opacity: 0.85;
  }
  .gz-ring.ax-x .vis { stroke: #ff5c5c; }
  .gz-ring.ax-y .vis { stroke: #46d18a; }
  .gz-ring.ax-z .vis { stroke: #5a8bff; }
  .gz-ring:hover .vis { stroke-width: 3.2; opacity: 1; }
  .gz-free-ring {
    fill: rgba(82, 120, 255, 0.08);
    stroke: #8aa4ff;
    stroke-width: 1.5;
    stroke-dasharray: 4 3;
    cursor: pointer;
  }
  .gz-free-ring:hover {
    fill: rgba(82, 120, 255, 0.22);
    stroke: #c6d6ff;
  }
  .lp-stroke-list {
    display: flex;
    flex-direction: column;
    gap: 3px;
    max-height: 132px;
    overflow-y: auto;
    margin-bottom: 6px;
  }
  .lp-stroke-row {
    display: flex;
    align-items: center;
    gap: 4px;
    border: 1px solid var(--ga-line-1, rgba(255, 255, 255, 0.08));
    border-radius: 5px;
    background: var(--ga-slot, #07090e);
    padding: 2px 4px;
  }
  .lp-stroke-row.sel {
    border-color: var(--ga-selection-line, #5278ff);
    background: rgba(28, 42, 92, 0.55);
  }
  .lp-stroke-btn {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 6px;
    background: transparent;
    border: none;
    color: var(--ga-ink-1, #d8d4cc);
    font-size: 11px;
    text-align: left;
    cursor: pointer;
    padding: 2px 0;
    overflow: hidden;
  }
  .lp-swatch {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    flex-shrink: 0;
    border: 1px solid rgba(255, 255, 255, 0.35);
  }
  .lp-stroke-lbl {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .lp-stroke-del {
    background: transparent;
    border: none;
    color: var(--ga-ink-2, #8e8a82);
    font-size: 13px;
    cursor: pointer;
    padding: 0 4px;
    line-height: 1;
  }
  .lp-stroke-del:hover { color: #ff6b6b; }
  .lp-stroke-card {
    border: 1px solid rgba(82, 120, 255, 0.35);
    border-radius: 6px;
    background: rgba(14, 20, 38, 0.65);
    padding: 7px 8px;
    margin-bottom: 8px;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .lp-stroke-hdr {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.06em;
    color: #9eb4ff;
  }
</style>
