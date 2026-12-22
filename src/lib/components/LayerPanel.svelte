<script lang="ts">
  import { hasShaderContent } from '$lib/types';
  import { forgeSplatLoadFor, forgeSplatLoads, type ForgeSplatLoad } from '../splat/forgeSplatLoads';
  import { apparitionLoaders } from '../forge/apparitionWarmup';
  import ApparitionLoader from './ApparitionLoader.svelte';
  import { splatUsesForge } from '../splat/splatForge';
  import { splatForgeLayerPath } from '../sync/native/media';
  import { dropSpecterOnLayerRow } from '../specters/specterMapping';
  import { isMac } from '../bridge';
  import { duplicateLayerOwnLines } from '../utils/layerCopy';
  import InteractiveLayerPanel from './InteractiveLayerPanel.svelte';
  import MusicMotionMark from './MusicMotionMark.svelte';
  import LayerDomePlacement from './LayerDomePlacement.svelte';
  import VideoPlaybackDirection from './VideoPlaybackDirection.svelte';
  import VideoPlaybackModes from './VideoPlaybackModes.svelte';
  import { nativeVideoTransportSnapshot, nativeVideoLaunchTime } from '../media/nativeTransport';
  import { openSpecterCreator } from '../apparition/actions';
  import { project, layers, selectedLayer, selectedLayerId, selectedLayerIds, getGroupLayers, scheduleHistorySnapshot, recordDiscreteAction } from '../stores/layers';

  // updateEffectParams itself stays un-hooked in the store: the audio-reactive
  // modulation engine (src/lib/audio/autoEngine.ts, src/lib/audio/modulation.ts)
  // calls it continuously too, and a store-level debounce would never quiet
  // down while modulation is active. This wraps every UI-driven call in this
  // panel so slider/dropdown edits still get recorded.
  function updateEffectParamsTracked(layerId: string, effectId: string, params: Record<string, any>) {
    project.updateEffectParams(layerId, effectId, params);
    scheduleHistorySnapshot(`effect-params:${layerId}:${effectId}:${Object.keys(params).sort().join(',')}`);
  }
  // Same for the composition effects: the Auto engine drives their params
  // through the same store call.
  function updateCompositionEffectParamsTracked(effectId: string, params: Record<string, any>) {
    project.updateMappingCompositionEffectParams(effectId, params);
    scheduleHistorySnapshot(`mapping-fx-params:${effectId}:${Object.keys(params).sort().join(',')}`);
  }
  // Screen FX automation settings are edits; play/pause and the hold
  // buttons that also write here are performance and stay out of undo.
  function updateStageAutomationSetting(updates: Parameters<typeof project.updateMappingStageEffectAutomation>[0]) {
    project.updateMappingStageEffectAutomation(updates);
    recordDiscreteAction();
  }
  import { confirmDeleteIfSafeMode } from '../utils/safeMode';
  import ShowBlockBanner from './show/ShowBlockBanner.svelte';
  import { activeBlock, setBlockBlendMode, setBlockOpacity } from '../show/tracks/showBlockEdit';
  import { layerRenderMeshGrid } from '../utils/meshWarp';
  import { fittableShapeOutline } from '../utils/meshShapeFit';
  // import AutoMapPanel from './AutoMapPanel.svelte';
  import { vjClipLauncher } from '../stores/vjClipLauncher';
  import { probeHasAudioTrack } from '../audio/clipAudioBus';
  import type { BlendMode, MediaSource, Effect, EffectType, ContentFitMode, VideoPlaybackMode, StageEffectType, Layer } from '../types';
  import { createDefaultMappingCompositionState, VJ_MIX_SOURCE_INDEX } from '../types';
  import { onDestroy, onMount } from 'svelte';
  import { mappingSolo, toggleMappingSolo } from '../stores/mappingSolo';
  import type { WarpCorners } from '../types';
  // ShapeType import removed — Lines layer uses pen tools instead of shape library
  import { getDefaultEffectParams } from '../renderer/effects';
  import { applyPresetToEffect, getEffectPresets, getNumericEffectParams, effectParamLabels } from '../effects/effectUX';
  import { EFFECT_CATALOG } from '../effects/effectCatalog';
  import { isNativeSelectableEffect } from '../renderer/nativeEffectCoverage';
  import { isNativeReadyGpuShaderId } from '../renderer/gpuShaderCatalog';
  import { createDefaultStageEffect, getEffectDef, STAGE_EFFECT_CATALOG } from '../stores/stageEffects';
  import { writeStageDrag } from '../timeline/stagefx/stageClips';
  import EffectPickerModal from './EffectPickerModal.svelte';
  import EffectChainPresets from './EffectChainPresets.svelte';
  import EdgeEffectsPanel from './EdgeEffectsPanel.svelte';
  import LightBounceSection from './LightBounceSection.svelte';
  import LooksIcon from './LooksIcon.svelte';
  import StageFxChaseControls from './StageFxChaseControls.svelte';
  import { isLookTarget } from '../looks/edgeLooks';
  import { layerSides } from '../lines/linkedLines';
  import { looksTrayOpen } from '../stores/looksTray';
  import EffectParamRow from './EffectParamRow.svelte';
  import CubeLutControls from './CubeLutControls.svelte';
  import PluginIcon from './PluginIcon.svelte';
  import SourceCropModal from './SourceCropModal.svelte';
  import { generateCachedThumbnail } from '../isf/thumbnail';
  import { webgpuSupportedStore } from '../renderer/webgpuCapability';
  import { VIDEO_FILE_ACCEPT } from '../media/mediaFileKind';
  import { createLayerMediaSource, LayerMediaRejected } from '../media/layerMediaImport';
  import VideoDecodeBadge from './VideoDecodeBadge.svelte';
  import { clipFilePath } from '../vj/clipFiles';
  import { NATIVE_ENGINE_ONLY, settings } from '../stores/settings';
  import { nativeRendererRuntime, nativeFailedRouteLayers } from '../stores/nativeRenderer';
  import { createNativeVideoScrubber } from '../renderer/nativeVideoScrubber';
  import { showToast } from '../stores/errorToast';
  import { maskEditingLayerId } from '../stores/maskEditing';
  import { paintBrush, paintMaskLayerId, PAINT_BRUSH_SIZE_MAX, PAINT_BRUSH_SIZE_MIN } from '../stores/paintMaskTool';
  import { nativeUnsupportedEffectTypes, nativeUnsupportedSourceReason } from '../sync/nativeRendererSync';
  import { nativeEffectChainWarning } from '../renderer/nativeEffectChainPolicy';
  import { openSketchEditor } from '../sketchEditor/sketchEditorStore';
  import MapSurfaceControls from './MapSurfaceControls.svelte';
  import LEDFXPanel from './LEDFXPanel.svelte';
  import { interactiveFeatureEnabled, presenterFeatureEnabled } from '../features';
  import {
    splitLayout, ratioAt, clampRatio, loadSplitRatio, saveSplitRatio, loadSplitFocus, saveSplitFocus,
    DEFAULT_SPLIT, SPLITTER_H, type SplitFocus,
  } from '../utils/layerPanelSplit';
  import { addDeckLayer, deckEditorLayerId, deckEditorStartWithTemplates, isDeckLayer, presentingLayerId } from '../presenter/deckLayer';
  import { MAPPING_LAYER_DRAG_TYPE } from '../vj/clipFromLayer';
  import { DEFAULT_APPARITION_SHADER_ID } from '../forge/apparition';
  import { apparitionAvailable } from '../features';
  // Map Blocks and Apparition layers are drawn by the Apparition engine: without it they fade out.
  const engineReady = apparitionAvailable();

  /** Which non-group layers offer the VJ Source select. See the call site. */
  function layerShowsVJSource(layer: Layer): boolean {
    // Screens have their own "Slice source" select further down, writing the
    // same vjLayerIndex/vjGroupId. Showing this one too gave a Screen two
    // selects for one setting.
    if (layer.type === 'screen' || layer.type === 'mask') return false;
    // Legacy assignment: keep the control so it can be undone.
    return layer.vjLayerIndex != null || !!layer.vjGroupId;
  }

  // WebGPU capability — reactive store, NOT a snapshot. The probe is
  // async and may not have resolved when this panel first mounts;
  // subscribing to the store means the GPU Shader layer button
  // appears the instant the probe lands instead of staying hidden
  // until the next remount.

  // Shader thumbnail cache: layerId -> { url, codeSnippet }
  /*
   * Per-layer render scale. The empty value is the default and clears the
   * override, so a layer that has never been touched reads as inheriting
   * rather than claiming to be pinned at 100% -- which is what "Full" said
   * before, on every layer, whatever the global tier was set to.
   *
   * The first four match the global tiers so the two controls speak the same
   * language; the last two go below any global tier, for the one heavy
   * raymarcher that needs to come down on its own.
   */
  const LAYER_RENDER_QUALITY_OPTIONS = [
    { value: '', label: 'Match global' },
    { value: '1.0', label: 'Native (100%)' },
    { value: '0.9', label: 'Ultra (90%)' },
    { value: '0.72', label: 'Balanced (72%)' },
    { value: '0.56', label: 'Performance (56%)' },
    { value: '0.4', label: 'Low (40%)' },
    { value: '0.25', label: 'Minimum (25%)' },
  ];

  // Set when "Outline" could not follow the shape and the bounds were used.

  const CORNER_FIELDS: { key: keyof WarpCorners; label: string }[] = [
    { key: 'topLeft', label: 'Top left' },
    { key: 'topRight', label: 'Top right' },
    { key: 'bottomLeft', label: 'Bottom left' },
    { key: 'bottomRight', label: 'Bottom right' },
  ];
  let copiedCorners: WarpCorners | null = null;
  const cornerPercent = (v: number) => Math.round(v * 1000) / 10;
  function setCornerValue(id: string, corners: WarpCorners, key: keyof WarpCorners, axis: 'x' | 'y', text: string) {
    const pct = Number(text);
    if (!Number.isFinite(pct)) return;
    const v = pct / 100;
    project.setCorners(id, { ...corners, [key]: { ...corners[key], [axis]: axis === 'y' ? 1 - v : v } });
  }

  let meshFitNote: { layerId: string; text: string } | null = null;
  function fitMesh(layerId: string, fit: 'shape' | 'outline' | 'layer') {
    const { fitted, spansInnerCorners } = project.fitMeshGrid(layerId, fit);
    meshFitNote = fit !== 'outline' ? null
      : fitted !== 'outline'
        ? { layerId, text: 'The mesh could not follow this outline without folding, so it covers the shape’s bounds.' }
        : spansInnerCorners
          ? { layerId, text: 'The mesh border runs across the outline’s inner corners, so no cell folds. The shape still hides what is outside it.' }
          : null;
  }

  let shaderThumbnails: Record<string, string> = {};
  let shaderThumbCodes: Record<string, string> = {}; // track which code generated the thumb
  $: nativeInventoryLocked = NATIVE_ENGINE_ONLY && Boolean($settings.experimental?.outputNativeCore);

  function nativeEffectPending(effectType: EffectType | string): boolean {
    return nativeInventoryLocked && !isNativeSelectableEffect(effectType);
  }

  function toggleLayerEffectIfNativeReady(layerId: string, effect: Effect) {
    if (nativeEffectPending(effect.type) && !effect.enabled) return;
    project.toggleEffect(layerId, effect.id);
  }

  function toggleCompositionEffectIfNativeReady(effect: Effect) {
    if (nativeEffectPending(effect.type) && !effect.enabled) return;
    project.toggleMappingCompositionEffect(effect.id);
  }

  /** A Splat layer's Apparition read while it is under way (or failed): the row shows a ring. */
  function splatRowLoad(layer: any, loads: Record<string, ForgeSplatLoad>): ForgeSplatLoad | null {
    const content = layer?.type === 'splat' ? layer.splatContent : null;
    if (!content || !splatUsesForge(content)) return null;
    const load = forgeSplatLoadFor(loads, layer.id, splatForgeLayerPath(content));
    return load && load.state !== 'ready' ? load : null;
  }

  function nativeLayerPendingReason(layer: any): string | null {
    if (!nativeInventoryLocked) return null;
    if ($nativeFailedRouteLayers.includes(layer?.id)) {
      return `gpu-shader:${layer?.gpuLayerContent?.shaderId ?? 'layer'}:route-failed`;
    }
    const effects = nativeUnsupportedEffectTypes(layer);
    if (effects.length > 0) return `effect:${effects.join(',')}:not-native`;
    const sourceReason = nativeUnsupportedSourceReason(layer, false, {
      // Per-feature, not fullV2Ready: full-v2 also waits on unrelated gates
      // (texture-share sender, zero-copy editor preview, Stage3D parity), so
      // gating on it badged video layers the core was already playing.
      nativeVideoDecodePumpReady: $nativeRendererRuntime.nativeVideoDecodePumpReady,
    });
    if (
      hasShaderContent(layer?.type) &&
      typeof sourceReason === 'string' &&
      sourceReason.endsWith(':route-unavailable') &&
      isNativeReadyGpuShaderId(layer.gpuLayerContent?.shaderId)
    ) {
      // Transient: routes report unavailable for a moment during startup
      // shader warm-up; a badge here would flash on every boot. The
      // PERMANENT variant (`:route-failed`, the 3-failure kill switch) is
      // deliberately NOT suppressed — that layer will stay blank and the
      // operator needs to see it.
      return null;
    }
    return sourceReason;
  }

  const nativeGeneratedLayerPendingTitle =
    'Pending native renderer implementation. Use local media or GPU Shader layers in native v2.';

  // Reactively generate thumbnails for shader layers
  $: {
    for (const layer of $layers) {
      if (layer.source?.type === 'shader' && layer.source.shaderCode) {
        const lid = layer.id;
        const code = layer.source.shaderCode;
        const codeKey = code.slice(0, 100); // quick identity check
        if (!shaderThumbnails[lid] || shaderThumbCodes[lid] !== codeKey) {
          shaderThumbCodes[lid] = codeKey;
          generateCachedThumbnail(code).then(url => {
            if (url) shaderThumbnails = { ...shaderThumbnails, [lid]: url };
          });
        }
      }
    }
  }

  // Layer type dropdown state
  let showAddLayerMenu = false;
  // The Looks button opens the Looks tray along the bottom of the canvas.
  $: showLooks = $looksTrayOpen;
  // Invite a first pick: shapes drawn but none dressed yet.
  $: looksInvite = !showLooks && $project.layers.some(isLookTarget) && !$project.layers.some((layer) => layer.edgeEffects?.effects?.length);
  let addMenuPos = { top: 0, left: 0 };
  let addLayerBtnEl: HTMLElement | null = null;
  let showSourceCropModal = false;
  $: sourceCropLayer = showSourceCropModal ? $selectedLayer : null;
  // Context menu state. We snapshot the multi-selection IDs at the moment
  // the menu opens — otherwise some other UI action (canvas click, drag-
  // select clear, layer hit-test on the viewport) can reset the selection
  // between menu open and menu-item click, leaving "Group selected" with
  // only the right-clicked layer in scope.
  let ctxMenu: { x: number; y: number; layerId: string; selectionSnapshot: string[] } | null = null;
  let ctxGroupSubmenu = false; // show "Add to Group" submenu
  // Inline rename state — id of the layer whose name is being edited.
  // Set on dbl-click of the layer name; cleared on Enter / blur / Esc.
  let renamingLayerId: string | null = null;

  function handleLayerContextMenu(layerId: string, e: MouseEvent) {
    e.preventDefault();
    // Snapshot selection NOW. Including the right-clicked layer if not
    // already in the selection — right-clicking on an unselected layer
    // intuitively means "act on this layer too".
    const sel = $selectedLayerIds.includes(layerId)
      ? [...$selectedLayerIds]
      : [...$selectedLayerIds, layerId];
    console.log('[ctxmenu open] right-clicked=', layerId, 'snapshot=', sel);
    ctxMenu = { x: e.clientX, y: e.clientY, layerId, selectionSnapshot: sel };
    ctxGroupSubmenu = false;
  }
  function closeContextMenu() { ctxMenu = null; ctxGroupSubmenu = false; }
  // Layers whose mapped edges can become lines (not groups, masks or Lines).
  function traceableIds(ids: string[]): string[] {
    return ids.filter((id) => {
      const l = $layers.find((x) => x.id === id);
      return !!l && l.type !== 'lines' && l.type !== 'group' && l.type !== 'mask' && !!layerSides(l);
    });
  }
  $: selectionTraceable = $selectedLayerIds.length > 1 ? traceableIds($selectedLayerIds) : [];
  $: linesLayers = $layers.filter((l) => l.type === 'lines');
  // Where "Lines from edges" puts its lines: '' = a new Lines layer.
  let traceInto = '';
  $: if (traceInto && !linesLayers.some((l) => l.id === traceInto)) traceInto = '';
  let shapeWarpEditing = false;
  $: if (!$selectedLayer || !$selectedLayer.layerShape || !($selectedLayer.layerShape.type === 'circle' || $selectedLayer.layerShape.type === 'triangle')) {
    shapeWarpEditing = false;
  }

  const blendModes: BlendMode[] = [
    'normal',
    'multiply',
    'screen',
    'difference',
    'add',
    'subtract',
    'overlay',
    'darken',
    'lighten',
    'exclusion',
    'hardlight',
    'softlight',
    'color-dodge',
    'color-burn',
    'hue',
    'saturation',
    'color',
    'luminosity',
    'divide',
    'average',
    'negation',
    'phoenix',
    'linear-light',
    'hard-mix',
    'vivid-light',
    'pin-light',
  ];
  /** Menu text for a blend mode id: 'color-dodge' -> 'Color dodge'. */
  const BLEND_MODE_NAMES: Partial<Record<string, string>> = { hardlight: 'Hard light', softlight: 'Soft light' };
  function blendModeName(mode: string): string {
    const words = BLEND_MODE_NAMES[mode] ?? mode.replace(/-/g, ' ');
    return words.charAt(0).toUpperCase() + words.slice(1);
  }

  // Drag and drop state
  let draggedIndex: number | null = null;
  let dragOverIndex: number | null = null;
  let lastLayerSelectIndex: number | null = null;

  function selectLayerWithModifiers(layerId: string, index: number, e?: MouseEvent | KeyboardEvent) {
    const isShift = !!e?.shiftKey;
    const isToggle = !!(e && ('ctrlKey' in e ? (e.ctrlKey || (e as MouseEvent).metaKey) : false));
    console.log('[select] layer=', layerId, 'index=', index, 'shift=', isShift, 'toggle=', isToggle, 'meta=', (e as MouseEvent)?.metaKey, 'ctrl=', (e as MouseEvent)?.ctrlKey, 'currentSel=', $selectedLayerIds);
    const idsInOrder = $layers.map(l => l.id);

    if (isShift && lastLayerSelectIndex !== null) {
      const start = Math.min(lastLayerSelectIndex, index);
      const end = Math.max(lastLayerSelectIndex, index);
      const rangeIds = idsInOrder.slice(start, end + 1);
      const nextIds = isToggle
        ? Array.from(new Set([...$selectedLayerIds, ...rangeIds]))
        : rangeIds;
      project.setLayerSelection(layerId, nextIds);
    } else if (isToggle) {
      const exists = $selectedLayerIds.includes(layerId);
      const nextIds = exists
        ? $selectedLayerIds.filter(id => id !== layerId)
        : [...$selectedLayerIds, layerId];
      project.setLayerSelection(layerId, nextIds.length > 0 ? nextIds : [layerId]);
      lastLayerSelectIndex = index;
      return;
    } else {
      project.selectLayer(layerId);
    }

    lastLayerSelectIndex = index;
  }

  let dragOverZone: 'above' | 'below' | 'into' = 'above';

  function handleDragStart(index: number, e: DragEvent, layerId?: string) {
    draggedIndex = index;
    if (e.dataTransfer) {
      // Moving in the list, or a copy onto a VJ clip slot or a Timeline row.
      e.dataTransfer.effectAllowed = layerId ? 'copyMove' : 'move';
      e.dataTransfer.setData('text/plain', String(index));
      if (layerId) e.dataTransfer.setData(MAPPING_LAYER_DRAG_TYPE, layerId);
    }
  }

  function handleDragEnd() {
    draggedIndex = null;
    dragOverIndex = null;
    dragOverZone = 'above';
  }

  function handleLayerDragOver(index: number, e: DragEvent) {
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'move';
    }
    dragOverIndex = index;

    // 3-zone detection for group nesting
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const y = e.clientY - rect.top;
    const third = rect.height / 3;
    if (y < third) {
      dragOverZone = 'above';
    } else if (y > third * 2) {
      dragOverZone = 'below';
    } else {
      // Middle zone: only allow "into" on group layers
      dragOverZone = $layers[index]?.type === 'group' ? 'into' : (y < rect.height / 2 ? 'above' : 'below');
    }
  }

  function handleLayerDragLeave() {
    dragOverIndex = null;
    dragOverZone = 'above';
  }

  function insertionIndex(fromIndex: number, targetIndex: number, zone: 'above' | 'below'): number {
    if (zone === 'above') {
      return fromIndex < targetIndex ? targetIndex - 1 : targetIndex;
    }
    return fromIndex < targetIndex ? targetIndex : targetIndex + 1;
  }

  function handleLayerDrop(toIndex: number, e: DragEvent) {
    e.preventDefault();
    // A Specter from the Media Tray (see specters/specterMapping.ts).
    if (draggedIndex === null && $layers[toIndex] && dropSpecterOnLayerRow($layers[toIndex].id, e.dataTransfer)) {
      dragOverIndex = null;
      return;
    }
    if (draggedIndex !== null && draggedIndex !== toIndex) {
      const draggedLayer = $layers[draggedIndex];
      const targetLayer = $layers[toIndex];

      if (dragOverZone === 'into' && targetLayer?.type === 'group') {
        // Drop into group
        if (draggedLayer) {
          project.addToGroup([draggedLayer.id], targetLayer.id);
        }
      } else {
        // Block-aware reorder: if target is a child of a group, redirect to group boundary
        if (targetLayer?.parentGroupId && draggedLayer?.id !== targetLayer.parentGroupId) {
          // Find group boundaries
          const groupIdx = $layers.findIndex(l => l.id === targetLayer.parentGroupId);
          if (groupIdx >= 0) {
            // Redirect: above goes above the group, below goes below last child
            if (dragOverZone === 'above') {
              project.reorderLayers(draggedIndex, insertionIndex(draggedIndex, groupIdx, 'above'));
            } else {
              let lastChildIdx = groupIdx;
              for (let i = groupIdx + 1; i < $layers.length; i++) {
                if ($layers[i].parentGroupId === targetLayer.parentGroupId) lastChildIdx = i;
                else break;
              }
              project.reorderLayers(draggedIndex, insertionIndex(draggedIndex, lastChildIdx, 'below'));
            }
          }
        } else {
          project.reorderLayers(draggedIndex, insertionIndex(draggedIndex, toIndex, dragOverZone === 'below' ? 'below' : 'above'));
        }
      }
    }
    draggedIndex = null;
    dragOverIndex = null;
  }

  // ─── Video Timeline State ───────────────────────────────────────────
  let videoCurrentTime = 0;
  let videoCurrentDirection = 1;
  let videoDuration = 0;
  let trimDragging: 'start' | 'end' | null = null;
  let timelineScrubbing = false;
  let timelineEl: HTMLDivElement | null = null;
  let videoTickFrame: number | null = null;
  const videoScrubber = createNativeVideoScrubber();
  let videoStepBusy = false;
  let videoScrubRevision = 0;
  let videoScrubSelection = '';
  let stopTimelineDrag: (() => void) | null = null;
  type VideoScrubPatch = {
    isPlaying: boolean;
    _nativePlaybackTimeSeconds: number;
    _nativePlaybackUpdatedAtMs: number;
    _nativePlaybackSeekSeq: number;
  };

  function formatTime(seconds: number): string {
    const millis = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds * 1000)) : 0;
    const minutes = Math.floor(millis / 60000);
    const secondsPart = String(Math.floor(millis / 1000) % 60).padStart(2, '0');
    return `${minutes}:${secondsPart}.${String(millis % 1000).padStart(3, '0')}`;
  }

  function sourceDuration(source: MediaSource): number {
    const duration = Number(source.durationSeconds ?? source.videoElement?.duration);
    return Number.isFinite(duration) && duration > 0 ? duration : 0;
  }

  function sourcePlaybackTime(source: MediaSource, now = performance.now()): number {
    return nativeVideoTransportSnapshot(source, now).timeSeconds;
  }

  function setNativePlaybackTime(layerId: string, source: MediaSource, time: number) {
    const duration = sourceDuration(source);
    const nextTime = Math.max(0, duration > 0 ? Math.min(duration, time) : time);
    source.durationSeconds = duration || source.durationSeconds;
    source._nativePlaybackDirection = (source.playbackRate ?? 1) < 0 ? -1 : 1;
    source._nativePlaybackTimeSeconds = nextTime;
    source._nativePlaybackUpdatedAtMs = performance.now();
    source._nativePlaybackSeekSeq = Math.max(0, source._nativePlaybackSeekSeq ?? 0) + 1;
    videoCurrentTime = nextTime;
    if (source.audioPlayback && source.videoElement) {
      try { source.videoElement.currentTime = nextTime; } catch { /* native transport remains authoritative */ }
    }
    project.updateLayer(layerId, { source: { ...source } });
  }

  function startVideoTick() {
    if (videoTickFrame !== null) return;
    function tick() {
      const layer = $selectedLayer;
      if (layer?.source?.type === 'video') {
        videoDuration = sourceDuration(layer.source);
        if (!timelineScrubbing && !videoStepBusy) {
          const transport = nativeVideoTransportSnapshot(layer.source);
          videoCurrentTime = transport.timeSeconds;
          videoCurrentDirection = transport.direction;
        }
      }
      videoTickFrame = requestAnimationFrame(tick);
    }
    tick();
  }

  function stopVideoTick() {
    if (videoTickFrame !== null) {
      cancelAnimationFrame(videoTickFrame);
      videoTickFrame = null;
    }
  }

  // Start tick when selected layer is a video
  $: if ($selectedLayer?.source?.type === 'video') {
    startVideoTick();
  } else {
    stopVideoTick();
  }

  onDestroy(() => {
    stopVideoTick();
    cancelVideoScrub();
  });

  function setPlaybackMode(layerId: string, source: MediaSource, mode: VideoPlaybackMode) {
    source._nativePlaybackTimeSeconds = sourcePlaybackTime(source);
    source._nativePlaybackUpdatedAtMs = performance.now();
    source._nativePlaybackDirection = (source.playbackRate ?? 1) < 0 ? -1 : 1;
    source._nativePlaybackSeekSeq = (source._nativePlaybackSeekSeq ?? 0) + 1;
    source.playbackMode = mode;
    source._lastFrameTime = performance.now();
    project.updateLayer(layerId, { source: { ...source } });
  }

  function setPlaybackRate(layerId: string, source: MediaSource, rate: number) {
    cancelVideoScrub();
    project.updateLayer(layerId, { source: {
      ...source,
      _nativePlaybackTimeSeconds: sourcePlaybackTime(source),
      _nativePlaybackUpdatedAtMs: performance.now(),
      _nativePlaybackDirection: rate < 0 ? -1 : 1,
      _nativePlaybackSeekSeq: (source._nativePlaybackSeekSeq ?? 0) + 1,
      playbackRate: rate,
    } });
  }

  /** Opt this media layer in/out of audio playback.
   *
   *  layers.ts owns the actual attach/detach — it reconciles the clip audio
   *  bus against the project on every change, so all this has to do is flip
   *  the flag and re-anchor the native transport. Re-anchoring matters
   *  because the audio element is about to start (or stop) chasing the render
   *  clock, and without a fresh anchor its first correction would be an
   *  audible hard seek from wherever the element happened to be. */
  function setSourceAudioPlayback(layerId: string, source: MediaSource, enabled: boolean) {
    const transport = nativeVideoTransportSnapshot(source);
    source._nativePlaybackTimeSeconds = transport.timeSeconds;
    source._nativePlaybackUpdatedAtMs = performance.now();
    source._nativePlaybackSeekSeq = Math.max(0, source._nativePlaybackSeekSeq ?? 0) + 1;
    source._nativePlaybackDirection = transport.direction;
    source.audioPlayback = enabled;
    source.audioVolume = source.audioVolume ?? 1;
    source.audioMuted = source.audioMuted === true;
    project.updateLayer(layerId, { source: { ...source } });
  }

  /** Volume / mute only — no transport re-anchor needed, these are pure
   *  gain writes on an already-attached clip. */
  function setSourceAudioLevels(
    layerId: string,
    source: MediaSource,
    updates: { audioVolume?: number; audioMuted?: boolean },
  ) {
    if (updates.audioVolume !== undefined) source.audioVolume = updates.audioVolume;
    if (updates.audioMuted !== undefined) source.audioMuted = updates.audioMuted;
    project.updateLayer(layerId, { source: { ...source } });
  }

  function cancelVideoScrub() {
    videoScrubRevision++;
    stopTimelineDrag?.();
    stopTimelineDrag = null;
    videoScrubber.cancel();
    videoStepBusy = false;
  }

  function syncVideoScrubSelection(key: string) {
    if (key === videoScrubSelection) return;
    videoScrubSelection = key;
    cancelVideoScrub();
  }

  $: syncVideoScrubSelection(JSON.stringify([
    $selectedLayer?.id, $selectedLayer?.source?.id, $selectedLayer?.source?.src, $selectedLayer?.source?.type,
  ]));

  function currentScrubSource(layerId: string, source: MediaSource, revision: number): MediaSource | null {
    const current = $selectedLayer;
    return revision === videoScrubRevision && current?.id === layerId
      && current.source?.type === 'video' && current.source.id === source.id && current.source.src === source.src
      ? current.source : null;
  }

  function commitVideoScrub(layerId: string, source: MediaSource, revision: number, patch: VideoScrubPatch) {
    const current = currentScrubSource(layerId, source, revision);
    if (!current || Number(current._nativePlaybackSeekSeq ?? 0) > patch._nativePlaybackSeekSeq) return;
    videoCurrentTime = patch._nativePlaybackTimeSeconds;
    project.updateLayer(layerId, { source: { ...current, ...patch } });
  }

  function handleTimelineMouseDown(e: MouseEvent, layerId: string, source: MediaSource) {
    if (!timelineEl || e.button !== 0 || videoStepBusy) return;
    e.stopPropagation();
    e.preventDefault();
    cancelVideoScrub();
    const revision = videoScrubRevision;
    const wasPlaying = source.isPlaying !== false;
    const timeline = timelineEl;
    timeline.focus();
    timelineScrubbing = true;
    let latestTime = sourcePlaybackTime(source);
    const commit = (patch: VideoScrubPatch) => commitVideoScrub(layerId, source, revision, patch);
    const seek = (event: MouseEvent, playing = false, flush = false) => {
      const current = currentScrubSource(layerId, source, revision);
      if (!current) return;
      const rect = timeline.getBoundingClientRect();
      const pct = Math.max(current.trimStart ?? 0, Math.min(current.trimEnd ?? 1,
        (event.clientX - rect.left) / (rect.width || 1)));
      latestTime = pct * sourceDuration(current);
      videoCurrentTime = latestTime;
      videoScrubber.seek(current, latestTime, commit, { playing, flush });
    };
    const cleanup = () => {
      timelineScrubbing = false;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('blur', onBlur);
      if (stopTimelineDrag === cleanup) stopTimelineDrag = null;
    };
    const onMove = (event: MouseEvent) => seek(event);
    const onUp = (event: MouseEvent) => { seek(event, wasPlaying, true); cleanup(); };
    const onBlur = () => {
      const current = currentScrubSource(layerId, source, revision);
      if (current) videoScrubber.seek(current, latestTime, commit, { playing: wasPlaying, flush: true });
      cleanup();
    };
    stopTimelineDrag = cleanup;
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('blur', onBlur);
    seek(e);
  }

  async function stepVideoFrame(layerId: string, source: MediaSource, direction: -1 | 1) {
    if (videoStepBusy || timelineScrubbing) return;
    cancelVideoScrub();
    const revision = videoScrubRevision;
    videoStepBusy = true;
    try {
      await videoScrubber.step(source, direction,
        patch => commitVideoScrub(layerId, source, revision, patch));
    } catch (error) {
      if (currentScrubSource(layerId, source, revision)) {
        showToast(error instanceof Error ? error.message : 'Could not step to the next video frame.', 'error');
      }
    } finally {
      if (revision === videoScrubRevision) videoStepBusy = false;
    }
  }

  function handleTimelineKeyDown(e: KeyboardEvent, layerId: string, source: MediaSource) {
    if (e.target !== e.currentTarget || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    e.stopPropagation();
    void stepVideoFrame(layerId, source, e.key === 'ArrowLeft' ? -1 : 1);
  }

  function handleTrimMouseDown(e: MouseEvent, which: 'start' | 'end', layerId: string, source: MediaSource) {
    e.stopPropagation();
    e.preventDefault();
    trimDragging = which;

    const onMove = (me: MouseEvent) => {
      if (!timelineEl) return;
      const rect = timelineEl.getBoundingClientRect();
      const pct = Math.max(0, Math.min(1, (me.clientX - rect.left) / (rect.width || 1)));

      if (which === 'start') {
        source.trimStart = Math.min(pct, (source.trimEnd ?? 1) - 0.02);
      } else {
        source.trimEnd = Math.max(pct, (source.trimStart ?? 0) + 0.02);
      }
      project.updateLayer(layerId, { source: { ...source } });
    };

    const onUp = () => {
      trimDragging = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }
  // ─── End Video Timeline ────────────────────────────────────────────

  async function applyLayerMediaFile(file: File) {
    const layerId = $selectedLayerId;
    if (!layerId) return;
    try {
      project.setLayerSource(layerId, await createLayerMediaSource(file));
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      const severity = err instanceof LayerMediaRejected ? err.severity : 'error';
      showToast(`${file.name}: ${reason || 'could not be loaded.'}`, severity);
    }
  }

  async function handleFileSelect(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (file) await applyLayerMediaFile(file);
    input.value = '';
  }

  async function handleDrop(e: DragEvent) {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (file) await applyLayerMediaFile(file);
  }

  function handleDragOver(e: DragEvent) {
    e.preventDefault();
  }

  // Available effect types with display names
  const effectTypes: { type: EffectType; label: string; category: string }[] =
    EFFECT_CATALOG.map((e) => ({ type: e.type, label: e.label, category: e.category }));

  // Track which effect's params panel is expanded
  let expandedEffectId: string | null = null;
  let showEffectPicker = false;
  let effectPickerLayerId: string | null = null;
  let effectPickerTarget: 'layer' | 'mappingComposition' = 'layer';
  let layerPresetSelection: Record<string, string> = {};
  let compositionPanelOpen = false;

  // Layers / Properties split (utils/layerPanelSplit.ts): a divider whose
  // spot is kept, and an accordion when there is not room for both.
  let panelH = 0;
  let splitRatio = loadSplitRatio();
  let splitFocus: SplitFocus = loadSplitFocus();
  let panelEl: HTMLDivElement;
  let layersHeaderH = 0;
  let compositionRowH = 0;
  let multiSelectBarH = 0;
  // The Composition row counts toward the fixed rows even when space is
  // short and it hides, so hiding it can't flip the panel out of tight.
  let compositionRowKeptH = 34;
  $: if (compositionRowH > 0) compositionRowKeptH = compositionRowH;
  let multiSelectBarKeptH = 0;
  $: if (multiSelectBarH > 0) multiSelectBarKeptH = multiSelectBarH;
  $: layersChromeH = layersHeaderH + compositionRowKeptH + ($selectedLayerIds.length > 1 ? multiSelectBarKeptH : 0);
  let splitDragging = false;
  $: compositionOpen = mappingComposition.enabled && compositionPanelOpen;
  $: hasProperties = !!($activeBlock && !$activeBlock.onStage)
    || (!!$selectedLayerId && $layers.some((l) => l.id === $selectedLayerId));
  $: split = splitLayout(panelH, layersChromeH, splitRatio);
  $: splitActive = hasProperties && !compositionOpen && panelH > 0;
  $: splitTight = splitActive && split.tight;
  $: layersFolded = splitTight && splitFocus === 'properties';
  $: propertiesFolded = splitTight && splitFocus === 'layers';
  // The list takes only the room its rows need, up to the split; past that it scrolls.
  $: layersSectionStyle = splitActive && !splitTight ? `flex: 0 1 auto; max-height: ${split.layersPx}px; min-height: 0;` : '';
  $: selectedLayerName = $layers.find((l) => l.id === $selectedLayerId)?.name ?? '';

  function setSplitFocus(focus: SplitFocus) {
    splitFocus = focus;
    saveSplitFocus(focus);
  }

  function onSplitterPointerDown(e: PointerEvent) {
    if (e.button !== 0 || !panelEl) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    splitDragging = true;
  }

  function onSplitterPointerMove(e: PointerEvent) {
    if (!splitDragging || !panelEl) return;
    const top = panelEl.getBoundingClientRect().top;
    splitRatio = ratioAt(e.clientY - top, panelH);
  }

  function onSplitterPointerUp(e: PointerEvent) {
    if (!splitDragging) return;
    splitDragging = false;
    (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
    // Keep the spot the panel actually shows, not a drag past a limit.
    splitRatio = clampRatio(split.layersPx / Math.max(1, panelH - SPLITTER_H));
    saveSplitRatio(splitRatio);
  }

  function onSplitterKey(e: KeyboardEvent) {
    const step = e.shiftKey ? 64 : 16;
    const avail = Math.max(1, panelH - SPLITTER_H);
    let px = split.layersPx;
    if (e.key === 'ArrowUp') px -= step;
    else if (e.key === 'ArrowDown') px += step;
    else if (e.key === 'Home') px = 0;
    else if (e.key === 'End') px = avail;
    else return;
    e.preventDefault();
    splitRatio = clampRatio(px / avail);
    saveSplitRatio(splitRatio);
  }

  function resetSplit() {
    splitRatio = DEFAULT_SPLIT;
    saveSplitRatio(splitRatio);
  }
  let compositionTab: 'effects' | 'stage' | 'led' = 'effects';
  let expandedCompositionEffectId: string | null = null;
  let expandedMappingStageEffectId: string | null = null;
  let compositionPresetSelection: Record<string, string> = {};
  let mappingStageAddType: StageEffectType = STAGE_EFFECT_CATALOG[0].type;
  let heldMappingStageEffects: Record<string, boolean> = {};
  let mappingStageEffectHoldStack: string[] = [];
  let mappingStageEffectHoldRestoreId: string | null = null;
  let mappingStageEffectHoldRestoreAutomationPlaying: boolean | null = null;
  let layerMacro1 = 0.5;
  let layerMacro2 = 0.5;
  let layerMacroBindings: Record<string, { m1?: string; m2?: string }> = {};

  const defaultMappingComposition = createDefaultMappingCompositionState();
  $: mappingComposition = $project.mappingComposition ?? defaultMappingComposition;

  function getLayerMacroBinding(effectId: string, which: 'm1' | 'm2'): string {
    return layerMacroBindings[effectId]?.[which] || '';
  }

  function setLayerMacroBinding(effectId: string, which: 'm1' | 'm2', paramName: string) {
    const prev = layerMacroBindings[effectId] || {};
    layerMacroBindings = {
      ...layerMacroBindings,
      [effectId]: {
        ...prev,
        [which]: paramName || undefined,
      },
    };
  }

  function applyLayerPreset(layerId: string, effect: { id: string; type: EffectType; params: Record<string, unknown> }, idx?: number) {
    const presetIndex = idx ?? parseInt(layerPresetSelection[effect.id] ?? '', 10);
    if (Number.isNaN(presetIndex)) return;
    const patch = applyPresetToEffect(effect as any, presetIndex);
    if (!patch) return;
    updateEffectParamsTracked(layerId, effect.id, patch);
  }

  function toggleMappingCompositionEnabled(enabled: boolean) {
    project.setMappingCompositionEnabled(enabled);
    if (enabled) compositionPanelOpen = true;
  }

  function addMappingCompositionEffect(effectType: EffectType) {
    project.addMappingCompositionEffect(effectType, getDefaultEffectParams(effectType));
  }

  function applyCompositionPreset(effect: Effect, idx?: number) {
    const presetIndex = idx ?? parseInt(compositionPresetSelection[effect.id] ?? '', 10);
    if (Number.isNaN(presetIndex)) return;
    const patch = applyPresetToEffect(effect as any, presetIndex);
    if (!patch) return;
    updateCompositionEffectParamsTracked(effect.id, patch);
  }

  function updateCompositionColorParam(effect: Effect, meta: any) {
    return (event: Event) => {
      const hex = (event.target as HTMLInputElement).value;
      const r = parseInt(hex.slice(1, 3), 16) / 255;
      const g = parseInt(hex.slice(3, 5), 16) / 255;
      const b = parseInt(hex.slice(5, 7), 16) / 255;
      updateCompositionEffectParamsTracked(effect.id, {
        [meta.colorParams.r]: r,
        [meta.colorParams.g]: g,
        [meta.colorParams.b]: b,
      } as any);
    };
  }

  function getCompositionColorValue(effect: Effect, meta: any): string {
    return '#' + [meta.colorParams.r, meta.colorParams.g, meta.colorParams.b].map((key) => {
      const v = (effect.params as Record<string, number>)[key] ?? 0;
      return Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0');
    }).join('');
  }

  function addMappingStageEffect(type: StageEffectType) {
    project.addMappingStageEffect(createDefaultStageEffect(type));
    compositionPanelOpen = true;
    compositionTab = 'stage';
  }

  function mappingStageEffectExists(effectId: string | null): boolean {
    return !!effectId && mappingComposition.stageEffects.some(effect => effect.id === effectId);
  }

  function toggleMappingStageActiveEffect(effectId: string) {
    if (mappingComposition.stageEffectAutomation?.playing) {
      project.updateMappingStageEffectAutomation({ playing: false });
    }
    project.setMappingStageEffectActive(
      mappingComposition.activeStageEffectId === effectId ? null : effectId
    );
  }

  function setMappingStageEffectHeld(effectId: string, held: boolean) {
    const next = { ...heldMappingStageEffects };
    if (held) next[effectId] = true;
    else delete next[effectId];
    heldMappingStageEffects = next;
  }

  function pressMappingStageEffectHold(effectId: string) {
    if (!effectId || heldMappingStageEffects[effectId]) return;
    if (mappingStageEffectHoldStack.length === 0) {
      mappingStageEffectHoldRestoreId = mappingComposition.activeStageEffectId ?? null;
      mappingStageEffectHoldRestoreAutomationPlaying = mappingComposition.stageEffectAutomation?.playing ?? false;
      if (mappingStageEffectHoldRestoreAutomationPlaying) {
        project.updateMappingStageEffectAutomation({ playing: false });
      }
    } else {
      heldMappingStageEffects = {};
      mappingStageEffectHoldStack = [];
    }
    mappingStageEffectHoldStack = [effectId];
    setMappingStageEffectHeld(effectId, true);
    project.setMappingStageEffectActive(effectId, { history: false });
  }

  function releaseMappingStageEffectHold(effectId: string) {
    if (!effectId || !heldMappingStageEffects[effectId]) return;
    const nextStack = mappingStageEffectHoldStack.filter(id => id !== effectId);
    setMappingStageEffectHeld(effectId, false);
    mappingStageEffectHoldStack = nextStack;

    if (nextStack.length > 0) {
      project.setMappingStageEffectActive(nextStack[nextStack.length - 1], { history: false });
      return;
    }

    const restoreId = mappingStageEffectExists(mappingStageEffectHoldRestoreId)
      ? mappingStageEffectHoldRestoreId
      : null;
    project.setMappingStageEffectActive(restoreId, { history: false });
    if (mappingStageEffectHoldRestoreAutomationPlaying) {
      project.updateMappingStageEffectAutomation({ playing: true });
    }
    mappingStageEffectHoldRestoreId = null;
    mappingStageEffectHoldRestoreAutomationPlaying = null;
  }

  function releaseAllMappingStageEffectHolds() {
    const hadHeldEffect = mappingStageEffectHoldStack.length > 0;
    const restoreId = mappingStageEffectExists(mappingStageEffectHoldRestoreId)
      ? mappingStageEffectHoldRestoreId
      : null;
    const restoreAutomation = mappingStageEffectHoldRestoreAutomationPlaying;
    heldMappingStageEffects = {};
    mappingStageEffectHoldStack = [];
    mappingStageEffectHoldRestoreId = null;
    mappingStageEffectHoldRestoreAutomationPlaying = null;
    if (hadHeldEffect) project.setMappingStageEffectActive(restoreId, { history: false });
    if (hadHeldEffect && restoreAutomation) project.updateMappingStageEffectAutomation({ playing: true });
  }

  function handleMappingStageEffectHoldPointerDown(event: PointerEvent, effectId: string) {
    event.preventDefault();
    event.stopPropagation();
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    pressMappingStageEffectHold(effectId);
  }

  function handleMappingStageEffectHoldPointerEnd(event: PointerEvent, effectId: string) {
    event.preventDefault();
    event.stopPropagation();
    releaseMappingStageEffectHold(effectId);
  }

  function handleMappingStageEffectHoldEvent(event: Event) {
    const detail = (event as CustomEvent<{ effectId?: string; pressed?: boolean; value?: number }>).detail;
    const effectId = detail?.effectId;
    if (!effectId) return;
    const pressed = typeof detail.pressed === 'boolean'
      ? detail.pressed
      : (detail.value ?? 0) > 0.001;
    if (pressed) pressMappingStageEffectHold(effectId);
    else releaseMappingStageEffectHold(effectId);
  }

  // Canvas's empty-state "Add Layer to Get Started" button opens this
  // panel's Add Layer menu via a window event — the two components have
  // no direct parent/child relationship.
  function handleOpenAddLayerMenuEvent() {
    const btn = addLayerBtnEl;
    if (btn) {
      const rect = btn.getBoundingClientRect();
      addMenuPos = { top: rect.bottom + 4, left: Math.max(8, rect.right - 170) };
    }
    showAddLayerMenu = true;
  }

  onMount(() => {
    window.addEventListener('map-stage-effect-hold', handleMappingStageEffectHoldEvent);
    window.addEventListener('ghost:open-add-layer-menu', handleOpenAddLayerMenuEvent);
  });

  onDestroy(() => {
    window.removeEventListener('map-stage-effect-hold', handleMappingStageEffectHoldEvent);
    window.removeEventListener('ghost:open-add-layer-menu', handleOpenAddLayerMenuEvent);
    releaseAllMappingStageEffectHolds();
  });

  function applyLayerMacroValue(effectId: string, macro: 'm1' | 'm2', value: number) {
    const selected = $selectedLayer;
    if (!selected) return;
    const eff = selected.effects.find((e) => e.id === effectId);
    if (!eff) return;
    const binding = layerMacroBindings[effectId]?.[macro];
    if (!binding) return;
    updateEffectParamsTracked(selected.id, effectId, { [binding]: value } as any);
  }

  function onLayerMacro1Change(v: number) {
    layerMacro1 = v;
    const selected = $selectedLayer;
    if (!selected) return;
    for (const eff of selected.effects) applyLayerMacroValue(eff.id, 'm1', v);
  }

  function onLayerMacro2Change(v: number) {
    layerMacro2 = v;
    const selected = $selectedLayer;
    if (!selected) return;
    for (const eff of selected.effects) applyLayerMacroValue(eff.id, 'm2', v);
  }

  function addEffect(layerId: string, effectType: EffectType) {
    const defaultParams = getDefaultEffectParams(effectType);
    project.addEffect(layerId, effectType, defaultParams);
  }

  function getEffectLabel(type: EffectType): string {
    return effectTypes.find((e) => e.type === type)?.label || type;
  }

  // Effect drag and drop
  let draggedEffectIndex: number | null = null;
  let dragOverEffectIndex: number | null = null;

  function handleEffectDragStart(index: number, e: DragEvent) {
    draggedEffectIndex = index;
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(index));
    }
  }

  function handleEffectDragEnd() {
    draggedEffectIndex = null;
    dragOverEffectIndex = null;
  }

  function handleEffectDragOver(index: number, e: DragEvent) {
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'move';
    }
    dragOverEffectIndex = index;
  }

  function handleEffectDrop(layerId: string, toIndex: number, e: DragEvent) {
    e.preventDefault();
    if (draggedEffectIndex !== null && draggedEffectIndex !== toIndex) {
      project.reorderEffects(layerId, draggedEffectIndex, toIndex);
    }
    draggedEffectIndex = null;
    dragOverEffectIndex = null;
  }

  function toggleShapeWarpEditing() {
    shapeWarpEditing = !shapeWarpEditing;
    window.dispatchEvent(
      new CustomEvent('toggle-layer-shape-warp', {
        detail: { enabled: shapeWarpEditing },
      })
    );
  }

  // Picking a shape drops straight into its warp workflow: circle/triangle
  // get on-canvas warp handles immediately; other shapes leave warp mode.
  function chooseLayerShape(layerId: string, type: import('../types').LayerShapeType) {
    project.setLayerShape(layerId, type);
    const warpable = type === 'circle' || type === 'triangle' || type === 'ellipse' || type === 'polygon' || type === 'star';
    if (warpable !== shapeWarpEditing) {
      toggleShapeWarpEditing();
    }
  }

  function resetShapeWarp(layerId: string) {
    project.resetShapeControlPoints(layerId);
  }
</script>

<div data-help-page="layers" class="layer-panel" class:split-dragging={splitDragging} bind:this={panelEl} bind:clientHeight={panelH}>
  <!-- Layers Section (above the divider when Properties are shown) -->
  <div class="layers-section" class:composition-open={compositionOpen} class:split-tight={splitTight} class:folded={layersFolded}
    style={layersSectionStyle}>
    <div class="panel-header" bind:offsetHeight={layersHeaderH}>
      {#if splitTight}
        <h3><button type="button" class="fold-toggle" aria-expanded={!layersFolded}
          title={layersFolded ? 'Show the layer list' : 'Show Properties'}
          onclick={() => setSplitFocus(layersFolded ? 'layers' : 'properties')}>
          <svg class="fold-chevron" class:open={!layersFolded} width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M3.5 2 L7 5 L3.5 8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
          Layers
        </button></h3>
      {:else}
        <h3>Layers</h3>
      {/if}
      <button class="btn-add btn-looks" class:invite={looksInvite} class:active={showLooks} type="button"
        title="One-click beat-synced looks for your shapes" aria-expanded={showLooks}
        onclick={() => { looksTrayOpen.update((open) => !open); showAddLayerMenu = false; }}>
        <LooksIcon /> Looks
      </button>
      <div class="add-layer-wrapper">
        <button class="btn-add" bind:this={addLayerBtnEl} onclick={(e) => {
          showAddLayerMenu = !showAddLayerMenu;
          if (showAddLayerMenu) {
            const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
            addMenuPos = { top: rect.bottom + 4, left: Math.max(8, rect.right - 170) };
          }
        }}>
          <span class="btn-add__plus" aria-hidden="true">+</span> Add layer
        </button>
        {#if showAddLayerMenu}
          <div class="add-layer-backdrop" onclick={() => showAddLayerMenu = false}></div>
          <div class="add-layer-menu" style="top:{addMenuPos.top}px;left:{addMenuPos.left}px">
            <button onclick={() => { project.addLayer(undefined, 'media', 'rectangle'); showAddLayerMenu = false; }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <rect x="3" y="3" width="18" height="18" rx="2"/>
                <circle cx="8.5" cy="8.5" r="1.5"/>
                <path d="M21 15l-5-5L5 21"/>
              </svg>
              Media layer
            </button>
            {#if interactiveFeatureEnabled()}
            <!-- One Interactive layer: it opens on the Apparition stage, live, with its controls in Properties. -->
            <button title="An interactive Apparition stage, built from the shapes mapped so far" onclick={()=>{project.addInteractive3DLayer();showAddLayerMenu=false;}}>
              <PluginIcon effectType="performer-world" size={14}/> Interactive
            </button>
            {/if}
            <button
              title="Add custom shape media layer"
              onclick={() => { project.addLayer(undefined, 'media', 'custom'); showAddLayerMenu = false; }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <polygon points="4,18 2,8 8,2 18,4 22,14 16,20" />
                <circle cx="4" cy="18" r="1.5" fill="currentColor"/>
                <circle cx="2" cy="8" r="1.5" fill="currentColor"/>
                <circle cx="8" cy="2" r="1.5" fill="currentColor"/>
                <circle cx="18" cy="4" r="1.5" fill="currentColor"/>
                <circle cx="22" cy="14" r="1.5" fill="currentColor"/>
                <circle cx="16" cy="20" r="1.5" fill="currentColor"/>
              </svg>
              Custom shape
            </button>
            <button
              title="Add mask layer — masks every layer below it"
              onclick={() => {
                const id = project.addLayer(undefined, 'mask');
                if (id) maskEditingLayerId.set(id);
                showAddLayerMenu = false;
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18Z"/>
                <path d="M12 3v18"/>
                <path d="M12 3a9 9 0 0 1 0 18" fill="currentColor" opacity="0.35"/>
              </svg>
              Mask layer
            </button>
            <button
              title="Add lines layer"
              onclick={() => { project.addLinesLayer(); showAddLayerMenu = false; }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <polyline points="4 17 10 7 16 13 20 6"/>
                <line x1="4" y1="20" x2="20" y2="20"/>
              </svg>
              Lines layer
            </button>
            {#if presenterFeatureEnabled()}
            <button
              title="Add a presentation: slides that play on the stage"
              onclick={() => { const id = addDeckLayer(); showAddLayerMenu = false; if (id) { deckEditorStartWithTemplates.set(true); deckEditorLayerId.set(id); } }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <rect x="3" y="4" width="18" height="12" rx="1"/>
                <path d="M12 16v4M8 20h8"/>
              </svg>
              Presentation
            </button>
            {/if}
            <button
              title="Add SVG layer"
              onclick={() => { project.addSVGLayer(); showAddLayerMenu = false; }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <polygon points="12,2 22,20 2,20"/>
                <polygon points="12,8 17,16 7,16"/>
              </svg>
              SVG layer
            </button>
            <button
              title="Add light painting layer"
              onclick={() => { project.addLightPaintingLayer(); showAddLayerMenu = false; }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M9 2L7.17 4H4c-1.1 0-2 .9-2 2v0c0 1.1.9 2 2 2h.5"/>
                <path d="M12 2c3 4 7 5 7 10a7 7 0 1 1-14 0c0-5 4-6 7-10z"/>
                <path d="M12 18c-2.2 0-4-1.8-4-4 0-2.5 2-3 4-6"/>
              </svg>
              Light painting
            </button>
            <!-- Adv Light Paint button hidden — superseded by the
                 in-progress "Light Painting GPU" effort that adds GPU
                 brush types (spiral/firefly/sap-flow/etc) directly to
                 the existing Light Painting layer instead of creating
                 a separate toy layer. The advLightPaint layer type
                 + WebGPUAdvLightPaint module remain in the codebase
                 for reference but are not user-reachable.
            <button onclick={() => { project.addAdvLightPaintingLayer(); showAddLayerMenu = false; }}>
              ...
            </button>
            -->

            <button
              title="Add text layer"
              onclick={() => { project.addTextLayer(); showAddLayerMenu = false; }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <polyline points="4 7 4 4 20 4 20 7"/>
                <line x1="9" y1="20" x2="15" y2="20"/>
                <line x1="12" y1="4" x2="12" y2="20"/>
              </svg>
              Text layer
            </button>
            <button
              title="Add splat / point cloud layer"
              onclick={() => { project.addSplatLayer(); showAddLayerMenu = false; }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <circle cx="12" cy="12" r="2"/>
                <circle cx="6" cy="6" r="1.5"/>
                <circle cx="18" cy="6" r="1"/>
                <circle cx="5" cy="14" r="1"/>
                <circle cx="19" cy="15" r="1.5"/>
                <circle cx="8" cy="19" r="1"/>
                <circle cx="16" cy="18" r="1"/>
                <circle cx="14" cy="7" r="0.8"/>
                <circle cx="9" cy="10" r="0.8"/>
                <circle cx="15" cy="13" r="0.8"/>
              </svg>
              Splat / point cloud
            </button>
            <button
              title={engineReady ? 'Add Map Blocks: facade stones that open onto a live layer' : 'Needs the Apparition engine, which this build does not include.'}
              disabled={!engineReady}
              onclick={() => { project.addMapBlocksLayer(); showAddLayerMenu = false; }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <rect x="3" y="4" width="18" height="16"/>
                <path d="M3 9.5h18M3 15h18M9 4v5.5M15 9.5V15M9 15v5"/>
              </svg>
              Map Blocks
            </button>
            <button
              title="Add 3D model layer"
              onclick={() => { project.addModel3DLayer(); showAddLayerMenu = false; }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M12 2L2 7L12 12L22 7L12 2Z"/>
                <path d="M2 17L12 22L22 17"/>
                <path d="M2 12L12 17L22 12"/>
              </svg>
              3D model
            </button>
            <!-- Legacy Pixel FX layer button hidden — Pixel Particles
                 now ships as a shader inside the GPU Shader layer
                 (gives full engine integration: warp, blend, effects).
                 The 'pixel-fx' layer type is kept in the data model
                 so any saved projects that already use it still load. -->
            <!--
            <button onclick={() => { project.addPixelFXLayer(); showAddLayerMenu = false; }}>
              Pixel FX (legacy)
            </button>
            -->

            {#if $webgpuSupportedStore || nativeInventoryLocked}
              <button onclick={() => { project.addGPULayer(); showAddLayerMenu = false; }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <circle cx="12" cy="12" r="9"/>
                  <ellipse cx="12" cy="12" rx="9" ry="3.2"/>
                  <path d="M3 12 a9 9 0 0 0 18 0"/>
                </svg>
                GPU shader
              </button>
            {/if}
            {#if $settings.experimental?.outputNativeCore}
              <button
                title={engineReady ? 'Add a lit 3D Apparition system: kinetic sculptures, glass and liquid, data rooms' : 'Needs the Apparition engine, which this build does not include.'}
                disabled={!engineReady}
                onclick={() => { project.addApparitionLayer('Molting Mill', DEFAULT_APPARITION_SHADER_ID); showAddLayerMenu = false; }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/>
                  <path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/>
                </svg>
                Apparition 3D
              </button>
              <button
                title={engineReady ? 'Open the full-screen 3D Specter Creator to build custom Specters with Optical Lenses, Forms, Models, Splats, and Physics' : 'Needs the Apparition engine, which this build does not include.'}
                disabled={!engineReady}
                onclick={() => { openSpecterCreator(); showAddLayerMenu = false; }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <polygon points="12 2 22 8.5 22 15.5 12 22 2 15.5 2 8.5 12 2"/>
                  <circle cx="12" cy="12" r="3"/>
                </svg>
                3D Specter Creator…
              </button>
            {/if}
            <button
              title="Add screen layer"
              onclick={() => { project.addScreenLayer(); showAddLayerMenu = false; }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <rect x="2" y="3" width="20" height="14" rx="2"/>
                <line x1="8" y1="21" x2="16" y2="21"/>
                <line x1="12" y1="17" x2="12" y2="21"/>
              </svg>
              Screen (VJ output)
            </button>
            <button
              title="Add group layer"
              onclick={() => { project.addGroupLayer(); showAddLayerMenu = false; }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <rect x="3" y="3" width="7" height="7" rx="1"/>
                <rect x="14" y="3" width="7" height="7" rx="1"/>
                <rect x="3" y="14" width="7" height="7" rx="1"/>
              </svg>
              Group
            </button>
          </div>
        {/if}
      </div>
    </div>

    <div class="mapping-composition-row" class:enabled={mappingComposition.enabled} bind:offsetHeight={compositionRowH}>
      <label class="mapping-composition-toggle">
        <input
          type="checkbox"
          checked={mappingComposition.enabled}
          onchange={(e) => toggleMappingCompositionEnabled((e.target as HTMLInputElement).checked)}
        />
        <span>Composition</span>
      </label>
      {#if mappingComposition.enabled}
        <button
          class="composition-edit-btn"
          onclick={() => compositionPanelOpen = !compositionPanelOpen}
        >{compositionPanelOpen ? 'Hide' : 'Edit'}</button>
      {/if}
    </div>

    {#if mappingComposition.enabled && compositionPanelOpen}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex (Focusable scroll region supports keyboard scrolling.) -->
      <div class="mapping-composition-panel" data-help-page="effects" role="region" aria-label="Composition effects controls" tabindex="0">
        <div class="composition-tabs">
          <button class:active={compositionTab === 'effects'} onclick={() => compositionTab = 'effects'}>Effects</button>
          <button class:active={compositionTab === 'stage'} onclick={() => compositionTab = 'stage'}>Screen FX</button>
          <button class:active={compositionTab === 'led'} onclick={() => compositionTab = 'led'}>LED FX</button>
        </div>

        {#if compositionTab === 'effects'}
          {#if nativeInventoryLocked && nativeEffectChainWarning(mappingComposition.effects)}
            <p class="effect-chain-warning" role="status">{nativeEffectChainWarning(mappingComposition.effects)}</p>
          {/if}
          <div class="composition-section-header">
            <span>Output effects</span>
            <button
              class="add-effect-btn"
              onclick={() => {
                effectPickerTarget = 'mappingComposition';
                effectPickerLayerId = null;
                showEffectPicker = true;
              }}
            >+ Add</button>
          </div>

          <EffectChainPresets effects={mappingComposition.effects} nativeOnly={nativeInventoryLocked}
            onApply={(effects) => project.setEffectChain(null, effects)} />
          {#if mappingComposition.effects.length > 0}
            <div class="composition-effect-list">
              {#each mappingComposition.effects as effect, index (effect.id)}
                {@const pendingNativeEffect = nativeEffectPending(effect.type)}
                <div
                  class="composition-effect-item"
                  class:disabled={!effect.enabled}
                  class:native-pending={pendingNativeEffect}
                  draggable="true"
                  ondragstart={(e) => writeStageDrag(e.dataTransfer, 'effects', effect)}
                  title="Drag onto the Timeline's Effects row for a block with this effect"
                  role="listitem"
                  data-composition-effect-card={effect.id}
                >
                  <div class="composition-effect-header">
                    <input
                      type="checkbox"
                      checked={effect.enabled}
                      disabled={pendingNativeEffect && !effect.enabled}
                      title={pendingNativeEffect ? 'Pending native port' : (effect.enabled ? 'Disable effect' : 'Enable effect')}
                      onchange={() => toggleCompositionEffectIfNativeReady(effect)}
                    />
                    <button
                      class="composition-effect-name"
                      onclick={() => expandedCompositionEffectId = expandedCompositionEffectId === effect.id ? null : effect.id}
                    >{getEffectLabel(effect.type)}</button>
                    <button
                      class="composition-mini-btn"
                      disabled={index === 0}
                      onclick={() => project.reorderMappingCompositionEffects(index, index - 1)}
                      title="Move up"
                    >↑</button>
                    <button
                      class="composition-mini-btn"
                      disabled={index === mappingComposition.effects.length - 1}
                      onclick={() => project.reorderMappingCompositionEffects(index, index + 1)}
                      title="Move down"
                    >↓</button>
                    <button
                      class="effect-reset"
                      onclick={() => project.resetMappingCompositionEffectParams(effect.id)}
                      title="Reset"
                    >↺</button>
                    <button
                      class="effect-delete"
                      onclick={() => project.removeMappingCompositionEffect(effect.id)}
                      title="Remove"
                    >x</button>
                  </div>

                  {#if expandedCompositionEffectId === effect.id}
                    <div class="composition-effect-params">
                      {#if pendingNativeEffect}
                        <div class="native-effect-lockout">
                          Pending native port. Disable or remove this effect to keep the composition renderable in native v2.
                        </div>
                      {/if}
                      <div class="effect-mix-row">
                        <div class="effect-opacity-ctrl">
                          <span class="param-label">Opacity</span>
                          <input
                            type="range"
                            min="0"
                            max="1"
                            step="0.01"
                            value={effect.opacity ?? 1}
                            oninput={(e) => project.updateMappingCompositionEffect(effect.id, { opacity: parseFloat((e.target as HTMLInputElement).value) })}
                          />
                          <span class="param-value">{(((effect.opacity ?? 1) * 100)).toFixed(0)}%</span>
                        </div>
                        <div class="effect-blend-ctrl">
                          <span class="param-label">Blend</span>
                          <select
                            value={nativeInventoryLocked ? 'normal' : effect.blendMode ?? 'normal'}
                            disabled={nativeInventoryLocked}
                            title={nativeInventoryLocked ? 'Per-effect blend modes are not available in the native renderer. Use effect opacity or the layer blend mode.' : 'Blend the effect result with its input'}
                            onchange={(e) => project.updateMappingCompositionEffect(effect.id, { blendMode: (e.target as HTMLSelectElement).value as BlendMode })}
                          >
                            {#each blendModes as mode}
                              <option value={mode}>{blendModeName(mode)}</option>
                            {/each}
                          </select>
                        </div>
                      </div>

                      {#if getEffectPresets(effect.type).length > 0}
                        <details open>
                          <summary>Presets</summary>
                          <div class="param-row">
                            <span class="param-label">Preset</span>
                            <select
                              value={compositionPresetSelection[effect.id] ?? ''}
                              onchange={(e) => {
                                const val = (e.target as HTMLSelectElement).value;
                                compositionPresetSelection = { ...compositionPresetSelection, [effect.id]: val };
                                if (val !== '') applyCompositionPreset(effect, parseInt(val, 10));
                              }}
                            >
                              <option value="">Select preset</option>
                              {#each getEffectPresets(effect.type) as preset, i}
                                <option value={String(i)}>{preset.name}</option>
                              {/each}
                            </select>
                          </div>
                        </details>
                      {/if}

                      {#if effect.type === 'cubeLut'}
                        <CubeLutControls lut={effect.params.cubeLut} contextKey={`mapping-comp:${effect.id}`} onChange={(cubeLut) => updateCompositionEffectParamsTracked(effect.id, { cubeLut })} />
                      {/if}
                      {#each [effectParamLabels[effect.type]] as paramMeta}
                        <details open>
                          <summary>Controls</summary>
                          {#if paramMeta}
                            {#each Object.entries(paramMeta) as [paramKey, meta]}
                              {#if meta.type === 'select' && meta.options}
                                <div class="param-row">
                                  <span class="param-label">{meta.label}</span>
                                  <select
                                    value={(effect.params as Record<string, number>)[paramKey] ?? meta.default}
                                    onchange={(e) => updateCompositionEffectParamsTracked(effect.id, { [paramKey]: parseFloat((e.target as HTMLSelectElement).value) })}
                                  >
                                    {#each meta.options as opt}
                                      <option value={opt.value}>{opt.label}</option>
                                    {/each}
                                  </select>
                                </div>
                              {:else if meta.type === 'color' && meta.colorParams}
                                <div class="param-row">
                                  <span class="param-label">{meta.label}</span>
                                  <input
                                    type="color"
                                    value={getCompositionColorValue(effect, meta)}
                                    oninput={updateCompositionColorParam(effect, meta)}
                                  />
                                </div>
                              {:else}
                                <EffectParamRow label={meta.label} value={(effect.params as Record<string, number>)[paramKey] ?? meta.default}
                                  min={meta.min as number} max={meta.max as number} step={meta.step as number}
                                  layerIndex={0} effectId={effect.id} paramName={paramKey} mappingComposition
                                  onChange={(value) => updateCompositionEffectParamsTracked(effect.id, { [paramKey]: value })} />
                              {/if}
                            {/each}
                          {:else}
                            {#each getNumericEffectParams(effect.type) as paramKey}
                              <EffectParamRow label={paramKey} value={(effect.params as Record<string, number>)[paramKey] ?? 0.5}
                                min={0} max={1} step={0.01} layerIndex={0} effectId={effect.id} paramName={paramKey} mappingComposition
                                onChange={(value) => updateCompositionEffectParamsTracked(effect.id, { [paramKey]: value })} />
                            {/each}
                          {/if}
                        </details>
                      {/each}
                    </div>
                  {/if}
                </div>
              {/each}
            </div>
          {:else}
            <div class="composition-empty">No composition effects.</div>
          {/if}
        {:else if compositionTab === 'led'}
          <!-- The same LED FX as VJ mode: one list in the project, sent to the
               LED controllers in either mode. -->
          <LEDFXPanel />
        {:else}
          {@const auto = mappingComposition.stageEffectAutomation}
          <div class="stage-auto-bar mapping-stage-auto">
            <button
              class="stage-auto-play"
              class:playing={auto.playing}
              onclick={() => project.toggleMappingStageEffectAutomation()}
              title={auto.playing ? 'Stop timeline' : 'Start timeline'}
            >{auto.playing ? '⏸' : '▶'}</button>
            <select
              class="stage-auto-mode"
              value={auto.mode}
              onchange={(e) => updateStageAutomationSetting({ mode: (e.target as HTMLSelectElement).value as 'time' | 'beat' })}
            >
              <option value="beat">Beat</option>
              <option value="time">Time</option>
            </select>
            {#if auto.mode === 'beat'}
              <input
                type="number"
                min="1"
                max="64"
                step="1"
                class="stage-auto-interval"
                value={auto.beats}
                onchange={(e) => updateStageAutomationSetting({ beats: parseInt((e.target as HTMLInputElement).value) || 4 })}
              />
              <span class="stage-auto-unit">bts</span>
            {:else}
              <input
                type="number"
                min="0.5"
                max="60"
                step="0.5"
                class="stage-auto-interval"
                value={auto.seconds}
                onchange={(e) => updateStageAutomationSetting({ seconds: parseFloat((e.target as HTMLInputElement).value) || 4 })}
              />
              <span class="stage-auto-unit">sec</span>
            {/if}
          </div>

          <div class="stage-fx-add mapping-stage-add">
            <select bind:value={mappingStageAddType} class="stage-fx-select">
              {#each STAGE_EFFECT_CATALOG as def (def.type)}
                <option value={def.type}>{def.icon} {def.label}</option>
              {/each}
            </select>
            <button class="add-effect-btn" onclick={() => addMappingStageEffect(mappingStageAddType)}>+ Add</button>
          </div>

          {#if mappingComposition.stageEffects.length > 0}
            <div class="effects-section mapping-stage-effects">
              <div class="effects-list">
              {#each mappingComposition.stageEffects as eff (eff.id)}
                {@const def = getEffectDef(eff.type)}
                {@const isLive = mappingComposition.activeStageEffectId === eff.id}
                <div class="effect-item" class:live={isLive} draggable="true"
                  ondragstart={(e) => writeStageDrag(e.dataTransfer, 'screenfx', eff)}
                  title="Drag onto the Timeline's Screen FX row for a block with this Screen FX"
                  role="listitem"
                  data-screen-fx-card={eff.id}>
                  <div class="effect-header" onclick={() => expandedMappingStageEffectId = expandedMappingStageEffectId === eff.id ? null : eff.id}>
                    <button
                      class="effect-live-radio"
                      class:active={isLive}
                      aria-pressed={isLive}
                      onclick={(e) => { e.stopPropagation(); toggleMappingStageActiveEffect(eff.id); }}
                      title={isLive
                        ? 'Turn off this effect and stop auto play'
                        : 'Activate this effect manually and stop auto play'}
                    >{isLive ? '◉' : '○'}</button>
                    <span class="effect-name"
                    >
                      <span class="stage-fx-icon">{def?.icon ?? '◆'}</span>
                      {def?.label ?? eff.type}
                    </span>
                    <button
                      class="stage-effect-hold-button"
                      class:active={isLive}
                      class:pressed={!!heldMappingStageEffects[eff.id]}
                      type="button"
                      title={`Hold to show ${def?.label ?? eff.type}`}
                      aria-label={`Hold to show ${def?.label ?? eff.type}`}
                      data-midi-path={`map:stage-effect:${eff.id}:hold`}
                      data-midi-label={`Mapping Stage FX Hold: ${def?.label ?? eff.type}`}
                      data-midi-mode="toggle"
                      data-midi-min="0"
                      data-midi-max="1"
                      data-keyboard-path={`map:stage-effect:${eff.id}:hold`}
                      data-keyboard-label={`Mapping Stage FX Hold: ${def?.label ?? eff.type}`}
                      data-keyboard-mode="momentary"
                      onpointerdown={(e) => handleMappingStageEffectHoldPointerDown(e, eff.id)}
                      onpointerup={(e) => handleMappingStageEffectHoldPointerEnd(e, eff.id)}
                      onpointercancel={(e) => handleMappingStageEffectHoldPointerEnd(e, eff.id)}
                      onlostpointercapture={(e) => handleMappingStageEffectHoldPointerEnd(e, eff.id)}
                    >
                      <span class="stage-effect-hold-light"></span>
                      <svg class="stage-effect-fire-icon" viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M12.4 2.8c.6 3.1-.7 4.9-2.2 6.7-1.3 1.5-2.7 3.2-2.7 5.6 0 2.8 2.1 5.1 4.9 5.1s5.1-2.1 5.1-5.2c0-2.5-1.4-4.6-3-6.3-.2 2-1.2 3.1-2.5 3.9.4-2.6.2-6.2.4-9.8Z"/>
                        <path d="M11.8 20.2c-1.5-.6-2.5-1.9-2.5-3.5 0-1.5.8-2.5 1.7-3.6.2 1.4.8 2.4 1.8 3-.1-1.1.1-2.4.8-3.8 1.1 1.2 1.8 2.6 1.8 4.2 0 1.9-1.4 3.3-3.6 3.7Z"/>
                      </svg>
                      <span class="stage-effect-hold-icon">▶</span>
                    </button>
                    <button
                      class="effect-cycle-toggle"
                      class:included={eff.enabled}
                      onclick={(e) => { e.stopPropagation(); project.toggleMappingStageEffectInTimeline(eff.id); }}
                      title={eff.enabled ? 'Included in timeline' : 'Excluded from timeline'}
                    >{eff.enabled ? '↻' : '⊘'}</button>
                    <span class="effect-expand">{expandedMappingStageEffectId === eff.id ? '▼' : '▶'}</span>
                    <button
                      class="effect-delete"
                      onclick={(e) => { e.stopPropagation(); project.removeMappingStageEffect(eff.id); }}
                      title="Remove"
                    >×</button>
                  </div>

                  {#if expandedMappingStageEffectId === eff.id}
                    <div class="effect-params">
                      {#if def?.description}<p class="stage-effect-description">{def.description}</p>{/if}
                      <div class="param-row">
                        <span class="param-label">Opacity</span>
                        <input
                          type="range"
                          min="0"
                          max="1"
                          step="0.01"
                          value={eff.opacity}
                          oninput={(e) => project.updateMappingStageEffect(eff.id, { opacity: parseFloat((e.target as HTMLInputElement).value) })}
                        />
                        <span class="param-value">{eff.opacity.toFixed(2)}</span>
                      </div>
                      {#each def?.paramSpecs ?? [] as spec (spec.key)}
                        <div class="param-row">
                          <span class="param-label">{spec.label}</span>
                          <input
                            type="range"
                            min={spec.min}
                            max={spec.max}
                            step={spec.step ?? 0.01}
                            value={eff.params[spec.key] ?? def?.defaultParams[spec.key] ?? 0}
                            oninput={(e) => project.updateMappingStageEffectParam(eff.id, spec.key, parseFloat((e.target as HTMLInputElement).value))}
                          />
                          <span class="param-value">{(eff.params[spec.key] ?? def?.defaultParams[spec.key] ?? 0).toFixed(2)}</span>
                        </div>
                      {/each}
                      <StageFxChaseControls effect={eff} target="mapping" onUpdate={(patch) => project.updateMappingStageEffect(eff.id, patch)} />
                    </div>
                  {/if}
                </div>
              {/each}
              </div>
            </div>
          {:else}
            <div class="composition-empty">No screen effects. Add one to animate the visible mapping layers.</div>
          {/if}
        {/if}
      </div>
    {/if}

    {#if $selectedLayerIds.length > 1}
      <div class="multi-select-bar" data-keep-layer-selection bind:offsetHeight={multiSelectBarH}>
        <div class="msb-row">
          <span>{$selectedLayerIds.length} layers selected</span>
          <button type="button" class="msb-group" title="Put the selected layers in a new group"
            onclick={() => project.createGroupFromIds([...$selectedLayerIds])}>Group ({$selectedLayerIds.length})</button>
        </div>
        {#if selectionTraceable.length > 0}
          <div class="msb-row">
            <button type="button" title="A line along every edge of the selected layers. The lines follow the layers when you re-pin them."
              onclick={() => project.addLinesFromLayers(selectionTraceable, 'edges', traceInto || undefined)}>Lines from edges</button>
            <select bind:value={traceInto} title="Where the lines go" aria-label="Where the lines go">
              <option value="">into a new Lines layer</option>
              {#each linesLayers as l (l.id)}<option value={l.id}>into {l.name}</option>{/each}
            </select>
          </div>
        {/if}
      </div>
    {/if}
    <div class="layer-list">
    {#each $layers as layer, index (layer.id)}
      {@const isChild = !!layer.parentGroupId}
      {@const parentGroup = isChild ? $layers.find(l => l.id === layer.parentGroupId) : null}
      {@const isHiddenByCollapse = isChild && parentGroup?.groupCollapsed}
      {@const nativeLayerReason = nativeLayerPendingReason(layer)}
      {#if !isHiddenByCollapse}
      <div
        class="layer-item"
        class:selected={$selectedLayerId === layer.id}
        class:multi-selected={$selectedLayerIds.includes(layer.id) && $selectedLayerId !== layer.id}
        class:dragging={draggedIndex === index}
        class:drag-over-above={dragOverIndex === index && draggedIndex !== index && dragOverZone === 'above'}
        class:drag-over-below={dragOverIndex === index && draggedIndex !== index && dragOverZone === 'below'}
        class:drag-over-into={dragOverIndex === index && draggedIndex !== index && dragOverZone === 'into'}
        class:group-layer={layer.type === 'group'}
        class:group-child={isChild}
        class:native-pending={!!nativeLayerReason}
        onclick={(e) => selectLayerWithModifiers(layer.id, index, e)}
        oncontextmenu={(e) => handleLayerContextMenu(layer.id, e)}
        role="button"
        tabindex="0"
        onkeypress={(e) => e.key === 'Enter' && selectLayerWithModifiers(layer.id, index, e)}
        draggable="true"
        ondragstart={(e) => handleDragStart(index, e, layer.id)}
        ondragend={handleDragEnd}
        ondragover={(e) => handleLayerDragOver(index, e)}
        ondragleave={handleLayerDragLeave}
        ondrop={(e) => handleLayerDrop(index, e)}
      >
        <!-- Group collapse toggle -->
        {#if layer.type === 'group'}
          <button class="group-collapse-btn" title={layer.groupCollapsed ? 'Expand group' : 'Collapse group'}
            onclick={(e) => { e.stopPropagation(); project.toggleGroupCollapse(layer.id); }}>
            {layer.groupCollapsed ? '▸' : '▾'}
          </button>
        {/if}

        <!-- Drag handle -->
        <div class="drag-handle" title="Drag to reorder">
          <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor">
            <circle cx="3" cy="3" r="1.5"/>
            <circle cx="9" cy="3" r="1.5"/>
            <circle cx="3" cy="9" r="1.5"/>
            <circle cx="9" cy="9" r="1.5"/>
          </svg>
        </div>

        <!-- Thumbnail -->
        <div class="layer-thumbnail" class:lines={layer.type === 'lines'} class:group={layer.type === 'group'}>
          {#if layer.type === 'group'}
            <div class="group-thumb">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                <rect x="3" y="3" width="7" height="7" rx="1"/>
                <rect x="14" y="3" width="7" height="7" rx="1"/>
                <rect x="3" y="14" width="7" height="7" rx="1"/>
              </svg>
            </div>
          {:else if layer.type === 'mask'}
            <div class="mask-layer-thumb">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                <circle cx="12" cy="12" r="9"/>
                <path d="M12 3v18"/>
                <path d="M12 3a9 9 0 0 1 0 18" fill="currentColor" opacity="0.35"/>
              </svg>
            </div>
          {:else if layer.type === 'lines'}
            <!-- Lines layer icon -->
            <div class="lines-thumb">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                <polyline points="4,18 8,8 14,16 20,6"/>
                <line x1="2" y1="20" x2="22" y2="4" stroke-dasharray="2,2"/>
              </svg>
            </div>
          {:else if layer.colorContent && (layer.type === 'color' || (layer.type === 'media' && !layer.source))}
            <!-- Solid color thumbnail; an empty media layer with a fill colour
                 (a Map Sim auto-map face) shows the colour it draws -->
            <div
              class="color-thumb"
              style="background: hsl({layer.colorContent.hue}, {layer.colorContent.saturation}%, {layer.colorContent.lightness}%);"
            ></div>
          {:else if layer.source?.type === 'effect' && layer.source.effectSource?.effectType}
            <!-- Integrated plugin layer — show its custom glyph (same icon as the MediaTray card) -->
            <div class="plugin-thumb">
              <PluginIcon effectType={layer.source.effectSource.effectType} size={22} />
            </div>
          {:else if layer.source?.type === 'image' && layer.source.src}
            <img src={layer.source.src} alt="" />
          {:else if layer.source?.type === 'video' && layer.source.videoElement}
            <video
              src={layer.source.src}
              muted
              playsinline
              style="width:100%;height:100%;object-fit:cover;"
            ></video>
          {:else if layer.source?.type === 'shader'}
            {#if shaderThumbnails[layer.id]}
              <img src={shaderThumbnails[layer.id]} alt="" style="width:100%;height:100%;object-fit:cover;" />
            {:else}
              <div class="shader-thumb">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M12 2L2 7l10 5 10-5-10-5z"/>
                  <path d="M2 17l10 5 10-5"/>
                  <path d="M2 12l10 5 10-5"/>
                </svg>
              </div>
            {/if}
          {:else}
            <div class="empty-thumb">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <rect x="3" y="3" width="18" height="18" rx="2"/>
                <circle cx="8.5" cy="8.5" r="1.5"/>
                <path d="M21 15l-5-5L5 21"/>
              </svg>
            </div>
          {/if}
          {#if $apparitionLoaders[layer.id]}
            <!-- Apparition is still starting this layer's engine. -->
            <ApparitionLoader compact active={$apparitionLoaders[layer.id].active} since={$apparitionLoaders[layer.id].since} />
          {/if}
        </div>

        <button
          class="btn-visibility"
          class:hidden={!layer.visible}
          onclick={(e) => { e.stopPropagation(); project.toggleLayerVisibility(layer.id); }}
          title={layer.visible ? 'Hide layer' : 'Show layer'}
        >
          {#if layer.visible}
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
              <circle cx="12" cy="12" r="3"/>
            </svg>
          {:else}
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/>
              <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/>
              <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/>
              <line x1="1" y1="1" x2="23" y2="23"/>
            </svg>
          {/if}
        </button>

        {#if renamingLayerId === layer.id}
          <!-- Inline rename input. Enter / blur saves; Esc cancels. -->
          <input
            class="layer-name-input"
            type="text"
            value={layer.name}
            autofocus
            onkeydown={(e) => {
              if (e.key === 'Enter') { project.renameLayer(layer.id, (e.target as HTMLInputElement).value); renamingLayerId = null; }
              else if (e.key === 'Escape') { renamingLayerId = null; }
            }}
            onblur={(e) => { project.renameLayer(layer.id, (e.target as HTMLInputElement).value); renamingLayerId = null; }}
            onclick={(e) => e.stopPropagation()}
          />
        {:else}
          <span
            class="layer-name"
            ondblclick={(e) => { e.stopPropagation(); renamingLayerId = layer.id; }}
            title="Double-click to rename"
          >{layer.name}</span>
        {/if}
        {#if layer.source?.type === 'shader' && layer.source.musicMotion?.on}
          <MusicMotionMark size={11} live title="Music motion is on" />
        {/if}
        {#if layer.type === 'splat'}
          {@const splatLoad = splatRowLoad(layer, $forgeSplatLoads)}
          {#if splatLoad}
            {@const pct = splatLoad.state === 'loading' ? Math.round(splatLoad.progress * 100) : 0}
            <span
              class="forge-load-ring"
              class:failed={splatLoad.state === 'failed'}
              role="img"
              aria-label={splatLoad.state === 'failed' ? 'Could not read this file for 3D' : 'Preparing 3D'}
              title={splatLoad.state === 'failed' ? 'Could not read this file for 3D' : 'Preparing 3D'}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                <circle class="track" cx="8" cy="8" r="6" />
                {#if splatLoad.state === 'loading'}
                  <circle class="arc" cx="8" cy="8" r="6" pathLength="100" stroke-dasharray={`${Math.max(4, pct)} 100`} transform="rotate(-90 8 8)" />
                {:else}
                  <line class="arc" x1="8" y1="5" x2="8" y2="9" /><line class="arc" x1="8" y1="11" x2="8" y2="11.2" />
                {/if}
              </svg>
            </span>
          {/if}
        {/if}

        <button
          class="btn-lock"
          class:locked={layer.locked}
          onclick={(e) => { e.stopPropagation(); project.toggleLayerLock(layer.id); }}
          title={layer.locked ? 'Unlock layer' : 'Lock layer'}
        >
          {#if layer.locked}
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
              <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
            </svg>
          {:else}
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
              <path d="M7 11V7a5 5 0 0 1 9.9-1"/>
            </svg>
          {/if}
        </button>

        <button
          class="btn-delete"
          onclick={async (e) => { e.stopPropagation(); if (await confirmDeleteIfSafeMode(`layer "${layer.name}"`, e)) project.removeLayer(layer.id); }}
          title="Delete layer"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="3 6 5 6 21 6"/>
            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
          </svg>
        </button>
      </div>
      {/if}
    {/each}

    <!-- The same Add layer menu, right under the last layer. -->
    <button type="button" class="layer-add-slot" onclick={(e) => {
      showAddLayerMenu = !showAddLayerMenu;
      if (showAddLayerMenu) {
        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
        addMenuPos = { top: rect.bottom + 4, left: Math.max(8, rect.left + rect.width / 2 - 85) };
      }
    }}>
      <span class="btn-add__plus" aria-hidden="true">+</span> Add layer
    </button>
  </div>

  <!-- Right-click context menu -->
  {#if ctxMenu}
    {@const ctxId = ctxMenu.layerId}
    {@const ctxLayer = $layers.find(l => l.id === ctxId)}
    {@const groups = getGroupLayers($layers)}
    {@const hasMultiSelect = $selectedLayerIds.length > 1}
    {@const snap = ctxMenu.selectionSnapshot}
    <div class="ctx-backdrop" onclick={closeContextMenu}></div>
    <div class="layer-ctx-menu" data-keep-layer-selection style="left:{ctxMenu.x}px;top:{ctxMenu.y}px">
      {#if snap.length > 1}
        <button
          class="ctx-item ctx-glow"
          onclick={(e) => {
            e.stopPropagation();
            console.log('[ctxmenu] Group selected — snapshot=', snap);
            project.createGroupFromIds(snap);
            closeContextMenu();
          }}
        >Group selected ({snap.length} layers)</button>
      {/if}
      <button
        class="ctx-item"
        onclick={(e) => {
          e.stopPropagation();
          // Group every non-group layer that is currently a top-level
          // sibling of the right-clicked layer (so an existing group's
          // contents don't get torn out by accident). This is the
          // "I want all my layers in one group" one-click path.
          const ids = $layers.filter((l) => l.type !== 'group' && !l.parentGroupId).map((l) => l.id);
          project.createGroupFromIds(ids);
          closeContextMenu();
        }}
      >Group all top-level layers ({$layers.filter((l) => l.type !== 'group' && !l.parentGroupId).length})</button>
      <button
        class="ctx-item"
        onclick={(e) => {
          e.stopPropagation();
          if (ctxId) project.createGroupFromIds([ctxId]);
          closeContextMenu();
        }}
      >Wrap this layer in a group</button>
      <div class="ctx-divider"></div>
      {#if ctxLayer && ctxLayer.type !== 'group'}
        {#if groups.length > 0}
          <button class="ctx-item ctx-has-sub" onclick={() => ctxGroupSubmenu = !ctxGroupSubmenu}>
            Add to group ▸
          </button>
          {#if ctxGroupSubmenu}
            <div class="ctx-submenu">
              {#each groups as g}
                <button class="ctx-item" onclick={() => {
                  const ids = snap.length > 1 ? snap.filter(id => id !== g.id) : [ctxId];
                  project.addToGroup(ids, g.id);
                  closeContextMenu();
                }}>
                  {g.name}
                </button>
              {/each}
            </div>
          {/if}
        {/if}
        {#if ctxLayer.parentGroupId}
          <button class="ctx-item" onclick={() => { project.removeFromGroup([ctxId]); closeContextMenu(); }}>Remove from group</button>
        {/if}
      {/if}
      {#if ctxLayer?.type === 'group'}
        <button class="ctx-item" onclick={() => { project.dissolveGroup(ctxId); closeContextMenu(); }}>Dissolve group</button>
      {/if}
      {#if traceableIds(snap.length > 1 ? snap : [ctxId]).length > 0}
        {@const traceIds = traceableIds(snap.length > 1 ? snap : [ctxId])}
        {@const many = traceIds.length > 1 ? ` (${traceIds.length} layers)` : ''}
        <div class="ctx-divider"></div>
        <button class="ctx-item" onclick={() => { project.addLinesFromLayers(traceIds, 'edges'); closeContextMenu(); }}>
          Lines from edges{many} in a new Lines layer
        </button>
        <button class="ctx-item" onclick={() => { project.addLinesFromLayers(traceIds, 'outline'); closeContextMenu(); }}>
          Lines from outlines{many} in a new Lines layer
        </button>
        {#each linesLayers as l (l.id)}
          <button class="ctx-item" onclick={() => { project.addLinesFromLayers(traceIds, 'edges', l.id); closeContextMenu(); }}>
            Add edges{many} to {l.name}
          </button>
          <button class="ctx-item" onclick={() => { project.addLinesFromLayers(traceIds, 'outline', l.id); closeContextMenu(); }}>
            Add outlines{many} to {l.name}
          </button>
        {/each}
      {/if}
      <div class="ctx-divider"></div>
      <button class="ctx-item" onclick={() => { duplicateLayerOwnLines(ctxId); closeContextMenu(); }}>Duplicate</button>
      <button class="ctx-item ctx-danger" onclick={async () => {
        // Anchor the popover at the original right-click coords (ctxMenu.x/y)
        // so it appears right where the user is — close the menu first so it
        // doesn't visually compete with the popover.
        const lyr = $layers.find(l => l.id === ctxId);
        const anchor = ctxMenu ? { clientX: ctxMenu.x, clientY: ctxMenu.y } : undefined;
        const id = ctxId;
        closeContextMenu();
        if (await confirmDeleteIfSafeMode(`layer "${lyr?.name ?? id}"`, anchor)) project.removeLayer(id);
      }}>Delete</button>
    </div>
  {/if}

  </div>
  <!-- End of Layers Section -->

  {#if splitActive && !splitTight}
    <!-- Drag to share the height; double-click puts it back halfway. -->
    <div class="panel-splitter" class:dragging={splitDragging} role="separator" aria-orientation="horizontal"
      aria-label="Resize the layer list and Properties" tabindex="0"
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(splitRatio * 100)}
      title="Drag to resize. Double-click to reset."
      onpointerdown={onSplitterPointerDown} onmousedown={(e) => e.preventDefault()} onpointermove={onSplitterPointerMove}
      onpointerup={onSplitterPointerUp} onpointercancel={onSplitterPointerUp}
      ondblclick={resetSplit} onkeydown={onSplitterKey}></div>
  {/if}

  {#if $activeBlock && !$activeBlock.onStage}
    <!-- A show block on a piece the current look does not have: no layer to
         show, so the block's own opacity and blend mode are here. -->
    <div class="properties-effects-panel" class:folded={propertiesFolded}>{#if splitTight}<button type="button" class="props-fold-bar" aria-expanded={!propertiesFolded}
            title={propertiesFolded ? 'Show Properties' : 'Show the layer list'}
            onclick={() => setSplitFocus(propertiesFolded ? 'properties' : 'layers')}>
            <svg class="fold-chevron" class:open={!propertiesFolded} width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M3.5 2 L7 5 L3.5 8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
            <span class="props-fold-title">Properties</span>
            {#if selectedLayerName}<span class="props-fold-name">{selectedLayerName}</span>{/if}
          </button>{/if}<div class="properties-effects-content"><ShowBlockBanner /></div></div>
  {/if}
  {#if $selectedLayerId}
    {@const layer = $layers.find((l) => l.id === $selectedLayerId)}
    {@const editBlock = $activeBlock && $activeBlock.layerId === layer?.id ? $activeBlock : null}
    {#if layer}
      <!-- Properties & Effects Panel (bottom section, scrollable) -->
      <div class="properties-effects-panel" class:folded={propertiesFolded}>
        {#if splitTight}<button type="button" class="props-fold-bar" aria-expanded={!propertiesFolded}
            title={propertiesFolded ? 'Show Properties' : 'Show the layer list'}
            onclick={() => setSplitFocus(propertiesFolded ? 'properties' : 'layers')}>
            <svg class="fold-chevron" class:open={!propertiesFolded} width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M3.5 2 L7 5 L3.5 8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
            <span class="props-fold-title">Properties</span>
            {#if selectedLayerName}<span class="props-fold-name">{selectedLayerName}</span>{/if}
          </button>{/if}
        <div class="properties-effects-content">
          {#if editBlock}<ShowBlockBanner />{/if}

          {#if layer.type === 'group'}
          <!-- ── Group Properties ── (same compact inspector rows as media) -->
          <div class="layer-properties media-properties">
            <h4>Properties (Group)</h4>
            <!-- Source: own content, a VJ row, the deck mix or a VJ group.
                 A live source is the master feed for every child. -->
            <MapSurfaceControls {layer} />

            <div class="property-row">
              <label>Shader mode</label>
              <div class="radio-group">
                <label class="radio-label">
                  <input type="radio" name="group-shader-mode" value="individual"
                    checked={layer.groupConfig?.shaderMode === 'individual'}
                    onchange={() => project.updateGroupConfig(layer.id, { shaderMode: 'individual' })} />
                  Individual
                </label>
                <label class="radio-label">
                  <input type="radio" name="group-shader-mode" value="unified"
                    checked={layer.groupConfig?.shaderMode === 'unified'}
                    onchange={() => project.updateGroupConfig(layer.id, { shaderMode: 'unified' })} />
                  Unified
                </label>
              </div>
            </div>

            <p class="property-hint">
              {layer.groupConfig?.shaderMode === 'unified'
                ? 'One shader spans the full canvas — each child acts as a masked window into it.'
                : 'Shader repeats independently on each child layer.'}
            </p>

            <div class="property-row">
              <label>Override effects</label>
              <label class="toggle">
                <input type="checkbox"
                  checked={layer.groupConfig?.overrideStyles ?? false}
                  onchange={(e) => project.updateGroupConfig(layer.id, { overrideStyles: (e.target as HTMLInputElement).checked })} />
                <span class="toggle-slider"></span>
              </label>
            </div>
            {#if layer.groupConfig?.overrideStyles}
              <p class="property-hint">Group effects replace each child's own effects.</p>
            {/if}

            <div class="property-row">
              <label>Children</label>
              <span class="property-value">{$layers.filter(l => l.parentGroupId === layer.id).length} layers</span>
            </div>

            <!-- Group source (shader/media drop) -->
            <div
              class="media-drop-zone"
              ondrop={handleDrop}
              ondragover={handleDragOver}
              role="button"
              tabindex="0"
              aria-label="Drop shader here to apply across group"
            >
              {#if layer.source}
                <span class="source-name">{layer.source.name}</span>
                <span class="source-type">({layer.source.type})</span>
                <label class="file-label replace-label">
                  <span class="link">Replace</span>
                  <input type="file" accept={`.fs,.isf,image/*,${VIDEO_FILE_ACCEPT}`} onchange={handleFileSelect} style="display: none;" />
                </label>
              {:else}
                <span>Drop shader here for group</span>
                <label class="file-label">
                  or <span class="link">browse</span>
                  <input type="file" accept={`.fs,.isf,image/*,${VIDEO_FILE_ACCEPT}`} onchange={handleFileSelect} style="display: none;" />
                </label>
              {/if}
            </div>

            <!-- Group opacity/blend -->
            <div class="property-row">
              <label>Opacity</label>
              <input type="range" min="0" max="1" step="0.01" value={layer.opacity}
                oninput={(e) => project.updateLayer(layer.id, { opacity: parseFloat((e.target as HTMLInputElement).value) })}
                data-midi-path="map:layer:opacity"
                data-midi-label="Layer Opacity"
                data-midi-min="0"
                data-midi-max="1"
                data-midi-step="0.01" />
              <span class="property-value">{Math.round(layer.opacity * 100)}%</span>
            </div>
            <div class="property-row">
              <label>Blend mode</label>
              <select value={layer.blendMode}
                onchange={(e) => project.updateLayer(layer.id, { blendMode: (e.target as HTMLSelectElement).value as BlendMode })}>
                {#each blendModes as mode}
                  <option value={mode}>{blendModeName(mode)}</option>
                {/each}
              </select>
            </div>

            <!-- Content Fit (when group has a source, individual mode only) -->
            {#if layer.source && layer.groupConfig?.shaderMode === 'individual'}
              <div class="property-row">
                <label>Content fit</label>
                <select value={layer.contentFit || 'stretch'}
                  onchange={(e) => project.updateLayer(layer.id, { contentFit: (e.target as HTMLSelectElement).value as any })}>
                  <option value="stretch">Stretch</option>
                  <option value="fill">Fill</option>
                  <option value="crop">Crop</option>
                </select>
              </div>
            {/if}

            <!-- Render Quality (when group has a shader source) -->
            {#if layer.source?.type === 'shader'}
              <div class="property-row">
                <label>Render quality</label>
                <select
                  value={layer.renderQuality == null ? '' : String(layer.renderQuality)}
                  onchange={(e) => {
                    const raw = (e.target as HTMLSelectElement).value;
                    project.setRenderQuality(layer.id, raw === '' ? undefined : parseFloat(raw));
                  }}
                >
                  {#each LAYER_RENDER_QUALITY_OPTIONS as opt}
                    <option value={opt.value}>{opt.label}</option>
                  {/each}
                </select>
              </div>
            {/if}

            <!-- Warp Mode -->
            <div class="property-row">
              <label>Warp mode</label>
              <div class="warp-mode-buttons">
                <button
                  class="warp-mode-btn"
                  class:active={layer.warpMode === 'corners'}
                  onclick={() => project.setWarpMode(layer.id, 'corners')}
                >
                  Corner
                </button>
                <button
                  class="warp-mode-btn"
                  class:active={layer.warpMode === 'mesh'}
                  onclick={() => project.setWarpMode(layer.id, 'mesh')}
                >
                  Mesh
                </button>
              </div>
            </div>

            <!-- Reset Warp -->
            <button class="reset-warp-btn" onclick={() => project.resetCorners(layer.id)}>Reset warp</button>
          </div>

          <!-- Group Edge Effects -->
          {#if layer.type === 'group'}
            <EdgeEffectsPanel />
          {/if}
          {:else}

          <div class="layer-properties media-properties">
        <h4>Properties ({layer.type === 'lines' ? 'Lines' : layer.type === 'svg' ? 'SVG' : layer.type === 'color' ? 'Color' : layer.type === 'splat' ? 'Point cloud' : layer.type === 'model3d' ? '3D model' : layer.type === 'map-blocks' ? 'Map Blocks' : layer.type === 'apparition' ? 'Apparition 3D' : layer.type === 'gpu' ? 'GPU shader' : layer.type === 'interactive' ? 'Interactive' : 'Media'})</h4>
        <!-- Source picks where a surface's picture comes from, so it only
             belongs on the layers that route someone else's feed. A media or
             custom-shape layer draws its own content -- video, shader,
             plugin -- and offering to replace that with a VJ row here was
             confusing, because the layer already has a source. Groups get
             theirs in the group branch above; Screens get "Slice source"
             below, which sets the same fields.

             The exception is a layer that already carries a VJ assignment
             from before this rule: hiding the control would leave it stuck on
             a VJ feed with no way back, so it stays visible until set back to
             Own content. -->
        <MapSurfaceControls {layer} showSource={layerShowsVJSource(layer)} />


        {#if layer.type === 'color' && layer.colorContent}
          <!-- Solid color layer controls -->
          <div class="color-controls">
            <div class="color-preview-large" style="background: hsl({layer.colorContent.hue}, {layer.colorContent.saturation}%, {layer.colorContent.lightness}%);"></div>
            <div class="property-row">
              <label for="color-hue-{layer.id}">Hue</label>
              <input
                id="color-hue-{layer.id}"
                type="range"
                min="0"
                max="360"
                step="1"
                value={layer.colorContent.hue}
                style="--hue-gradient: linear-gradient(to right, hsl(0, 100%, 50%), hsl(60, 100%, 50%), hsl(120, 100%, 50%), hsl(180, 100%, 50%), hsl(240, 100%, 50%), hsl(300, 100%, 50%), hsl(360, 100%, 50%));"
                class="hue-slider"
                oninput={(e) => project.updateColorContent(layer.id, { hue: parseFloat((e.target as HTMLInputElement).value) })}
              />
              <span class="value">{Math.round(layer.colorContent.hue)}</span>
            </div>
            <div class="property-row">
              <label for="color-sat-{layer.id}">Saturation</label>
              <input
                id="color-sat-{layer.id}"
                type="range"
                min="0"
                max="100"
                step="1"
                value={layer.colorContent.saturation}
                oninput={(e) => project.updateColorContent(layer.id, { saturation: parseFloat((e.target as HTMLInputElement).value) })}
              />
              <span class="value">{Math.round(layer.colorContent.saturation)}%</span>
            </div>
            <div class="property-row">
              <label for="color-light-{layer.id}">Lightness</label>
              <input
                id="color-light-{layer.id}"
                type="range"
                min="0"
                max="100"
                step="1"
                value={layer.colorContent.lightness}
                oninput={(e) => project.updateColorContent(layer.id, { lightness: parseFloat((e.target as HTMLInputElement).value) })}
              />
              <span class="value">{Math.round(layer.colorContent.lightness)}%</span>
            </div>
          </div>
        {:else if layer.type === 'lines'}
          <!-- Lines layer: Elements list -->
          <div class="elements-section">
            <div class="elements-header">
              <span>Lines</span>
              <span class="lines-hint">Draw in viewport with pen tools</span>
            </div>
            {#if layer.linesContent && layer.linesContent.elements.length > 0}
              <div class="element-list">
                {#each layer.linesContent.elements as element (element.id)}
                  <div
                    class="element-item"
                    class:selected={layer.linesContent.selectedElementId === element.id}
                    onclick={() => project.selectElement(layer.id, element.id)}
                    onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); project.selectElement(layer.id, element.id); } }}
                    role="button"
                    tabindex="0"
                  >
                    <span class="element-icon">
                      {#if element.shape.type === 'freehand'}
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3,18 Q8,4 12,12 T21,6"/></svg>
                      {:else}
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3,18 9,6 15,14 21,4"/></svg>
                      {/if}
                    </span>
                    <span class="element-name">{element.name || element.shape.type}</span>
                    <button
                      class="element-delete"
                      onclick={(e) => { e.stopPropagation(); project.removeElement(layer.id, element.id); }}
                      title="Delete element"
                    >x</button>
                  </div>
                {/each}
              </div>
            {:else}
              <div class="no-elements">No lines yet. Use pen tools in the right panel to draw.</div>
            {/if}
          </div>
        {:else if layer.type === 'svg'}
          <!-- SVG layer info -->
          <div class="svg-info">
            <span>SVG controls in right panel</span>
          </div>
        {:else if layer.type === 'splat'}
          <!-- Splat layer: info pointing to right panel -->
          <div class="splat-info">
            {#if layer.splatContent?.filePath}
              <span class="file-loaded-info">{layer.splatContent.pointCount.toLocaleString()} points loaded</span>
            {:else}
              <span class="no-file-info">Load a PLY or .splat file in the right panel</span>
            {/if}
          </div>
        {:else if layer.type === 'map-blocks'}
          <div class="model3d-info">
            <span class="no-file-info">Wall, roles and room in the right panel</span>
          </div>
        {:else if layer.type === 'model3d'}
          <!-- Model3D layer: info pointing to right panel -->
          <div class="model3d-info">
            {#if layer.model3dContent?.modelData}
              <span class="file-loaded-info">{layer.model3dContent.modelName || 'Model loaded'} — {layer.model3dContent.vertexCount.toLocaleString()} vertices</span>
            {:else}
              <span class="no-file-info">Load a 3D model file in the right panel</span>
            {/if}
          </div>
        {:else if layer.type === 'screen'}
          <!-- Screen layer: VJ Layer assignment -->
          <div class="screen-layer-config">
            <label class="screen-label">Slice source</label>
            <select
              class="screen-vj-select"
              value={layer.vjGroupId ? `group:${layer.vjGroupId}` : String(layer.vjLayerIndex ?? 0)}
              onchange={(e) => {
                const value = e.currentTarget.value;
                if (value.startsWith('group:')) project.setLayerVJGroup(layer.id, value.slice(6));
                else project.setLayerVJIndex(layer.id, parseInt(value));
              }}
            >
              <option value={String(VJ_MIX_SOURCE_INDEX)}>VJ mix</option>
              {#if layer.vjGroupId && !($vjClipLauncher.groups ?? []).some(group => group.id === layer.vjGroupId)}
                <option value={`group:${layer.vjGroupId}`}>Unavailable group</option>
              {/if}
              {#each $vjClipLauncher.groups ?? [] as group}<option value={`group:${group.id}`}>{group.name} · Group</option>{/each}
              {#each Array($vjClipLauncher.numLayers) as _, i}
                <option value={String(i)}>VJ layer {i + 1}</option>
              {/each}
            </select>
          </div>
        {:else}
          <!-- Media layer: Source (not shown for shader sources) -->
          {#if layer.source?.type !== 'shader'}
            <div
              class="media-drop-zone"
              ondrop={handleDrop}
              ondragover={handleDragOver}
              role="button"
              tabindex="0"
              aria-label="Drop media file here or click to browse"
            >
              {#if layer.source}
                <span class="source-name">{layer.source.name}</span>
                <span class="source-type">({layer.source.type})</span>
                {#if layer.source.type === 'video'}
                  <VideoDecodeBadge path={clipFilePath(layer.source)} />
                {/if}
                {#if layer.source.jsAnimation?.animationType === 'p5js'}
                  <button class="edit-code-link" onclick={() => openSketchEditor({ layerId: layer.id })}>Edit code</button>
                {/if}
                <label class="file-label replace-label">
                  <span class="link">Replace</span>
                  <input
                    type="file"
                    accept={`image/*,${VIDEO_FILE_ACCEPT},.fs,.isf`}
                    onchange={handleFileSelect}
                    style="display: none;"
                  />
                </label>
              {:else}
                <span>Drop image/video/shader here</span>
                <label class="file-label">
                  or <span class="link">browse</span>
                  <input
                    type="file"
                    accept={`image/*,${VIDEO_FILE_ACCEPT},.fs,.isf`}
                    onchange={handleFileSelect}
                    style="display: none;"
                  />
                </label>
              {/if}
            </div>
          {/if}
        {/if}

        <!-- Video Controls (only for video sources) -->
        {#if layer.type === 'media' && layer.source?.type === 'video'}
          {@const vSrc = layer.source}
          {@const vMode = vSrc.playbackMode || 'loop'}
          {@const vRate = vSrc.playbackRate ?? 1.0}
          {@const vTrimS = vSrc.trimStart ?? 0}
          {@const vTrimE = vSrc.trimEnd ?? 1}
          {@const vAudioOn = vSrc.audioPlayback === true}
          {@const vAudioVolume = vSrc.audioVolume ?? 1}
          {@const vAudioMuted = vSrc.audioMuted === true}
          {@const vHasAudioTrack = probeHasAudioTrack(vSrc.videoElement)}

          <div class="video-controls-panel">
            <div class="inspector-section-title">Playback</div>
            <!-- Transport row -->
            <div class="vt-transport">
              <button
                class="vt-btn vt-play"
                data-midi-path="map:media:play"
                data-midi-label="Media Play / Pause"
                data-midi-min="0"
                data-midi-max="1"
                data-midi-mode="toggle"
                onclick={() => {
                  cancelVideoScrub();
                  const playing = vSrc.isPlaying !== false;
                  const transport = nativeVideoTransportSnapshot(vSrc);
                  vSrc._nativePlaybackDirection = transport.direction;
                  vSrc._nativePlaybackTimeSeconds = transport.timeSeconds;
                  vSrc._nativePlaybackUpdatedAtMs = performance.now();
                  if (playing) {
                    vSrc.videoElement?.pause();
                    vSrc.isPlaying = false;
	                  } else {
	                    vSrc.isPlaying = true;
	                    vSrc._lastFrameTime = performance.now();
	                    if (vSrc.audioPlayback && vSrc.playbackMode !== 'bounce' && (vSrc.playbackRate ?? 1) > 0) vSrc.videoElement?.play().catch(() => {});
	                  }
	                  project.updateLayer(layer.id, { source: { ...vSrc } });
	                }}
                title={(vSrc.isPlaying !== false) ? 'Pause' : 'Play'}
              >
                {#if vSrc.isPlaying === false}
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><polygon points="5,3 19,12 5,21"/></svg>
                {:else}
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="3" width="4" height="18"/><rect x="15" y="3" width="4" height="18"/></svg>
                {/if}
              </button>
              <button
                class="vt-btn"
                data-midi-path="map:media:restart"
                data-midi-label="Media Restart"
                data-midi-min="0"
                data-midi-max="1"
                data-midi-mode="toggle"
                onclick={() => {
                  cancelVideoScrub();
                  setNativePlaybackTime(layer.id, vSrc, nativeVideoLaunchTime(vSrc, sourceDuration(vSrc)));
	                  vSrc.isPlaying = true;
	                  vSrc._nativePlaybackUpdatedAtMs = performance.now();
	                  if (vSrc.audioPlayback && vSrc.playbackMode !== 'bounce' && (vSrc.playbackRate ?? 1) > 0) vSrc.videoElement?.play().catch(() => {});
	                  project.updateLayer(layer.id, { source: { ...vSrc } });
	                }}
                title="Restart"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                  <polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/>
                </svg>
              </button>
              <button class="vt-btn" disabled={videoStepBusy || timelineScrubbing}
                onclick={() => stepVideoFrame(layer.id, vSrc, -1)} title="Previous frame (Left arrow)" aria-label="Previous frame">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><rect x="4" y="4" width="2" height="16"/><path d="M19 4L8 12l11 8z"/></svg>
              </button>
              <button class="vt-btn" disabled={videoStepBusy || timelineScrubbing}
                onclick={() => stepVideoFrame(layer.id, vSrc, 1)} title="Next frame (Right arrow)" aria-label="Next frame">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M5 4l11 8-11 8z"/><rect x="18" y="4" width="2" height="16"/></svg>
              </button>
              <span class="vt-time">{formatTime(videoCurrentTime)} / {formatTime(videoDuration)}</span>
              </div>
                  <div class="vt-playback-options">
                    <VideoPlaybackDirection rate={vRate} bounce={vMode === 'bounce'}
              onselect={(direction) => setPlaybackRate(layer.id, vSrc, Math.abs(vRate) * direction)} />
                    <select
                class="vt-speed"
                aria-label="Playback speed"
                value={String(Math.abs(vRate))}
                onchange={(e) => setPlaybackRate(layer.id, vSrc, Math.abs(parseFloat((e.target as HTMLSelectElement).value)) * (vRate < 0 ? -1 : 1))}
              >
                <option value="0.25">0.25x</option>
                <option value="0.5">0.5x</option>
                <option value="1">1x</option>
                <option value="1.5">1.5x</option>
                <option value="2">2x</option>
                <option value="4">4x</option>
              </select>
            </div>


            <!-- Timeline bar -->
            <div
              class="vt-timeline"
              bind:this={timelineEl}
              data-native-video-timeline
              data-midi-path="map:media:scratch"
              data-midi-label="Media Scratch (hold frame)"
              data-midi-min="0"
              data-midi-max="1"
              data-midi-step="0"
              data-midi-mode="absolute"
              onmousedown={(e) => handleTimelineMouseDown(e, layer.id, vSrc)}
              onkeydown={(e) => handleTimelineKeyDown(e, layer.id, vSrc)}
              role="slider"
              tabindex="0"
              aria-label="Video timeline"
              aria-valuetext={formatTime(videoCurrentTime)}
              aria-busy={videoStepBusy}
              title="Drag to scrub. Left and Right arrows step one frame."
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={videoDuration > 0 ? Math.round(videoCurrentTime / videoDuration * 100) : 0}
            >
              <!-- Grayed areas outside trim -->
              <div class="vt-trim-outside-left" style="width: {vTrimS * 100}%"></div>
              <div class="vt-trim-outside-right" style="width: {(1 - vTrimE) * 100}%"></div>
              <!-- Active trim region -->
              <div class="vt-trim-region" style="left: {vTrimS * 100}%; width: {(vTrimE - vTrimS) * 100}%"></div>
              <!-- Playhead -->
              {#if videoDuration > 0}
                <div class="vt-playhead" style="left: {(videoCurrentTime / videoDuration) * 100}%"></div>
              {/if}
              <!-- Trim handles -->
              <div
                class="vt-trim-handle vt-trim-start"
                style="left: {vTrimS * 100}%"
                onmousedown={(e) => handleTrimMouseDown(e, 'start', layer.id, vSrc)}
                role="slider"
                tabindex="0"
                aria-label="Trim start"
              ></div>
              <div
                class="vt-trim-handle vt-trim-end"
                style="left: {vTrimE * 100}%"
                onmousedown={(e) => handleTrimMouseDown(e, 'end', layer.id, vSrc)}
                role="slider"
                tabindex="0"
                aria-label="Trim end"
              ></div>
            </div>

            <VideoPlaybackModes mode={vMode} direction={videoCurrentDirection}
              onselect={(mode) => setPlaybackMode(layer.id, vSrc, mode)} />

            <!-- Audio: OPT-IN, default off. Same contract as the VJ clip
                 panel — enabling it un-mutes this layer's video element and
                 wires it into clipAudioBus, which chases the native core's
                 render clock. Off = silent, exactly as before. -->
            <div class="vt-audio-block">
              {#if vMode === 'bounce'}
                <div class="vt-audio-note">Audio is silent during bounce playback.</div>
              {/if}
              <div class="vt-audio-head">
                <span class="vt-audio-title">Audio</span>
                <button
                  class="vt-audio-toggle"
                  class:active={vAudioOn}
                  data-midi-path="map:media:audio"
                  data-midi-label="Media Play Audio"
                  data-midi-min="0"
                  data-midi-max="1"
                  data-midi-mode="toggle"
                  onclick={() => setSourceAudioPlayback(layer.id, vSrc, !vAudioOn)}
                  title={vHasAudioTrack === false
                    ? 'This file has no audio track'
                    : 'Play this layer’s audio track through the master output'}
                >
                  {vAudioOn ? 'On' : 'Off'}
                </button>
              </div>

              {#if vHasAudioTrack === false}
                <div class="vt-audio-note">No audio track detected in this file.</div>
              {/if}

              {#if vAudioOn}
                <div class="vt-audio-row">
                  <label for="layer-audio-vol-{layer.id}">Volume</label>
                  <input
                    id="layer-audio-vol-{layer.id}"
                    type="range"
                    min="0" max="1" step="0.01"
                    value={vAudioVolume}
                    disabled={vAudioMuted}
                    data-midi-path="map:media:audioVolume"
                    data-midi-label="Media Audio Volume"
                    data-midi-min="0"
                    data-midi-max="1"
                    data-midi-step="0.01"
                    oninput={(e) => setSourceAudioLevels(layer.id, vSrc, { audioVolume: +(e.target as HTMLInputElement).value })}
                  />
                  <span class="vt-audio-num">{Math.round(vAudioVolume * 100)}%</span>
                </div>
                <div class="vt-audio-row">
                  <label for="layer-audio-mute-{layer.id}">Mute</label>
                  <button
                    id="layer-audio-mute-{layer.id}"
                    class="vt-audio-toggle"
                    class:active={vAudioMuted}
                    data-midi-path="map:media:audioMute"
                    data-midi-label="Media Audio Mute"
                    data-midi-min="0"
                    data-midi-max="1"
                    data-midi-mode="toggle"
                    onclick={() => setSourceAudioLevels(layer.id, vSrc, { audioMuted: !vAudioMuted })}
                    title="Duck this layer without losing its volume setting"
                  >
                    {vAudioMuted ? 'Muted' : 'Live'}
                  </button>
                  <span class="vt-audio-num"></span>
                </div>
              {/if}
            </div>
          </div>
        {/if}

        {#if $settings.output.domeEnabled || layer.domePlacement?.enabled}
          <div class="inspector-section-title">Dome</div>
          <LayerDomePlacement {layer} />
        {/if}

        <div class="inspector-section-title">Appearance</div>
        <!-- Orientation Arrows (all layer types) -->
        <div class="orientation-controls">
          <span class="orient-label">Flip</span>
          <button
            class="orient-btn"
            class:active={!layer.flipV}
            onclick={() => { if (layer.flipV) project.toggleLayerFlipV(layer.id); }}
            title="Normal vertical"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
              <path d="M12 19V5M5 12l7-7 7 7"/>
            </svg>
          </button>
          <button
            class="orient-btn"
            class:active={layer.flipV}
            onclick={() => { if (!layer.flipV) project.toggleLayerFlipV(layer.id); }}
            title="Flip vertically"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
              <path d="M12 5v14M5 12l7 7 7-7"/>
            </svg>
          </button>
          <button
            class="orient-btn"
            class:active={layer.flipH}
            onclick={() => { if (!layer.flipH) project.toggleLayerFlipH(layer.id); }}
            title="Flip horizontally"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
              <path d="M19 12H5M12 5l-7 7 7 7"/>
            </svg>
          </button>
          <button
            class="orient-btn"
            class:active={!layer.flipH}
            onclick={() => { if (layer.flipH) project.toggleLayerFlipH(layer.id); }}
            title="Normal horizontal"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
              <path d="M5 12h14M12 5l7 7-7 7"/>
            </svg>
          </button>
        </div>


        <!-- Opacity (a show block's own while one is being edited) -->
        <div class="property-row" class:block-row={!!editBlock} data-line-key={editBlock ? undefined : 'layer:opacity'}>
          <label title={editBlock ? 'The show block\'s opacity' : undefined}>{editBlock ? 'Block opacity' : 'Opacity'}</label>
          <input
            type="range"
            min="0"
            max="1"
            step="0.01"
            value={editBlock ? editBlock.layer.opacity : layer.opacity}
            oninput={(e) => {
              const v = parseFloat((e.target as HTMLInputElement).value);
              if (editBlock) setBlockOpacity(v);
              else project.setLayerOpacity(layer.id, v);
            }}
            data-block-opacity={editBlock ? '' : undefined}
            data-midi-path={editBlock ? undefined : 'map:layer:opacity'}
            data-midi-label={editBlock ? undefined : 'Layer Opacity'}
            data-midi-min="0"
            data-midi-max="1"
            data-midi-step="0.01"
          />
          <span class="value">{Math.round((editBlock ? editBlock.layer.opacity : layer.opacity) * 100)}%</span>
        </div>

        <!-- Blend Mode -->
        <div class="property-row" class:block-row={!!editBlock}>
          <label title={editBlock ? 'How the show block draws over what is beneath it' : undefined}>{editBlock ? 'Block blend' : 'Blend mode'}</label>
          <select
            value={editBlock ? editBlock.layer.blendMode : layer.blendMode}
            onchange={(e) => {
              const mode = (e.target as HTMLSelectElement).value as BlendMode;
              if (editBlock) setBlockBlendMode(mode);
              else project.setLayerBlendMode(layer.id, mode);
            }}
            data-block-blend={editBlock ? '' : undefined}
          >
            {#each blendModes as mode}
              <option value={mode}>{blendModeName(mode)}</option>
            {/each}
          </select>
        </div>

        <!-- Render Quality (shader layers only) -->
        {#if layer.source?.type === 'shader'}
          <div class="property-row">
            <label>Render quality</label>
            <select
              value={layer.renderQuality == null ? '' : String(layer.renderQuality)}
              onchange={(e) => {
                const raw = (e.target as HTMLSelectElement).value;
                project.setRenderQuality(layer.id, raw === '' ? undefined : parseFloat(raw));
              }}
            >
              {#each LAYER_RENDER_QUALITY_OPTIONS as opt}
                <option value={opt.value}>{opt.label}</option>
              {/each}
            </select>
          </div>
        {/if}

        {#if isDeckLayer(layer)}
          <div class="deck-actions">
            <button class="btn-small" onclick={() => deckEditorLayerId.set(layer.id)}>Edit slides</button>
            <button class="btn-small" onclick={() => presentingLayerId.set(layer.id)}>Present</button>
          </div>
        {/if}
        {#if interactiveFeatureEnabled() && (layer.source?.effectSource?.interactiveScene || layer.source?.effectSource?.scene3d)}
          <InteractiveLayerPanel {layer} />
        {/if}
        <!-- Content Fit Mode (for media/screen/shader layers). A GPU shader
             layer counts as a picture the shape of the canvas: Fill crops it
             to the layer's shape, Contain letterboxes it. -->
        {#if layer.type === 'media' || layer.type === 'screen' || layer.type === 'interactive' || hasShaderContent(layer.type)}
          <div class="property-row">
            <label>Content fit</label>
            <select
              value={layer.contentFit || 'stretch'}
              onchange={(e) =>
                project.setContentFit(layer.id, (e.target as HTMLSelectElement).value as ContentFitMode)}
            >
              <option value="stretch">Stretch</option>
              <option value="fill">Fill</option>
              <option value="crop">Contain</option>
            </select>
          </div>
        {/if}

        {#if layer.type === 'media' || layer.type === 'screen' || layer.type === 'interactive'}
          <div class="property-row source-crop-row">
            <label>Source crop</label>
            <button
              class="btn-small source-crop-edit"
              disabled={!layer.source}
              onclick={() => { if (layer.source) showSourceCropModal = true; }}
            >
              {layer.source ? (layer.cropRegion ? 'Edit crop' : 'Crop source') : 'No source'}
            </button>
            {#if layer.source && layer.cropRegion}
              <button class="btn-small source-crop-reset" onclick={() => project.resetCropRegion(layer.id)}>
                Reset
              </button>
            {:else if layer.source}
              <span class="value source-crop-value">Full</span>
            {:else}
              <span class="value source-crop-value">--</span>
            {/if}
          </div>
        {/if}

        <!-- Quick Edge Feather (adds/updates edgeFeather effect without effects panel) -->
        {#if layer.effects}
          {@const featherEffect = layer.effects.find(e => e.type === 'edgeFeather')}
          <div class="property-row feather-row">
            <label>Edge feather</label>
            {#if !featherEffect}
              <button class="btn-small" onclick={() => project.addEffect(layer.id, 'edgeFeather', { featherTop: 0, featherBottom: 0, featherLeft: 0, featherRight: 0, featherSoftness: 0.5 })}>
                + Enable
              </button>
            {:else}
              <div class="feather-sliders">
                <div class="feather-slider">
                  <span class="feather-label">T</span>
                  <input type="range" min="0" max="1" step="0.01" value={featherEffect.params?.featherTop ?? 0}
                    oninput={(e) => updateEffectParamsTracked(layer.id, featherEffect.id, { featherTop: parseFloat((e.target as HTMLInputElement).value) })} />
                </div>
                <div class="feather-slider">
                  <span class="feather-label">B</span>
                  <input type="range" min="0" max="1" step="0.01" value={featherEffect.params?.featherBottom ?? 0}
                    oninput={(e) => updateEffectParamsTracked(layer.id, featherEffect.id, { featherBottom: parseFloat((e.target as HTMLInputElement).value) })} />
                </div>
                <div class="feather-slider">
                  <span class="feather-label">L</span>
                  <input type="range" min="0" max="1" step="0.01" value={featherEffect.params?.featherLeft ?? 0}
                    oninput={(e) => updateEffectParamsTracked(layer.id, featherEffect.id, { featherLeft: parseFloat((e.target as HTMLInputElement).value) })} />
                </div>
                <div class="feather-slider">
                  <span class="feather-label">R</span>
                  <input type="range" min="0" max="1" step="0.01" value={featherEffect.params?.featherRight ?? 0}
                    oninput={(e) => updateEffectParamsTracked(layer.id, featherEffect.id, { featherRight: parseFloat((e.target as HTMLInputElement).value) })} />
                </div>
              </div>
            {/if}
          </div>
        {:else}
          <div class="property-row feather-row">
            <label>Edge feather</label>
            <button class="btn-small" onclick={() => project.addEffect(layer.id, 'edgeFeather', { featherTop: 0, featherBottom: 0, featherLeft: 0, featherRight: 0, featherSoftness: 0.5 })}>
              + Enable
            </button>
          </div>
        {/if}

        <div class="inspector-section-title">Warp</div>
        <!-- Warp Mode -->
        <div class="property-row">
          <label>Warp mode</label>
          <div class="warp-mode-buttons">
            <button
              class="warp-mode-btn"
              class:active={layer.warpMode === 'corners'}
              onclick={() => project.setWarpMode(layer.id, 'corners')}
            >
              Corner
            </button>
            <button
              class="warp-mode-btn"
              class:active={layer.warpMode === 'mesh'}
              onclick={() => project.setWarpMode(layer.id, 'mesh')}
            >
              Mesh
            </button>
          </div>
        </div>

        <!-- How the four corners pin the picture: stretched, or in perspective
             (a flat wall seen at an angle: straight lines stay straight). -->
        {#if layer.warpMode !== 'mesh'}
          <div class="property-row">
            <label>Corners</label>
            <div class="warp-mode-buttons">
              <button
                class="warp-mode-btn"
                class:active={layer.cornerPerspective !== true}
                title="Stretch the picture between the corners (bilinear): even spacing along each edge"
                onclick={() => project.updateLayer(layer.id, { cornerPerspective: false })}
              >
                Stretch
              </button>
              <button
                class="warp-mode-btn"
                class:active={layer.cornerPerspective === true}
                title="Perspective: the picture lies on a flat surface seen at an angle, so straight lines stay straight and the far side gets smaller"
                onclick={() => project.updateLayer(layer.id, { cornerPerspective: true })}
              >
                Perspective
              </button>
            </div>
          </div>

          <!-- Exact corner positions, % of the canvas from its top-left. -->
          <div class="corner-grid">
            {#each CORNER_FIELDS as c}
              <div class="corner-cell">
                <span class="corner-name">{c.label}</span>
                <div class="corner-pair">
                  <label class="corner-field" title="{c.label}: % across the canvas">
                    <span class="corner-axis" aria-hidden="true">X</span>
                    <input type="number" step="0.1" aria-label="{c.label} X %"
                      value={cornerPercent(layer.corners[c.key].x)}
                      onchange={(e) => setCornerValue(layer.id, layer.corners, c.key, 'x', (e.target as HTMLInputElement).value)} />
                  </label>
                  <label class="corner-field" title="{c.label}: % down the canvas">
                    <span class="corner-axis" aria-hidden="true">Y</span>
                    <input type="number" step="0.1" aria-label="{c.label} Y %"
                      value={cornerPercent(1 - layer.corners[c.key].y)}
                      onchange={(e) => setCornerValue(layer.id, layer.corners, c.key, 'y', (e.target as HTMLInputElement).value)} />
                  </label>
                </div>
              </div>
            {/each}
          </div>
          <div class="corner-actions">
            <div class="warp-mode-buttons corner-clipboard">
              <button class="warp-mode-btn" title="Copy this layer's four corners" onclick={() => (copiedCorners = structuredClone(layer.corners))}>Copy</button>
              <button class="warp-mode-btn" disabled={!copiedCorners} title="Put the copied corners on this layer" onclick={() => copiedCorners && project.setCorners(layer.id, structuredClone(copiedCorners))}>Paste</button>
            </div>
            <div class="warp-mode-buttons corner-solo">
              <button class="warp-mode-btn" class:active={$mappingSolo === layer.id}
                title="Show only this layer on the outputs while you line it up (not saved)"
                onclick={() => toggleMappingSolo(layer.id)}>Solo</button>
            </div>
          </div>
        {/if}

        <!-- Mesh Grid Size (only show when in mesh mode) -->
        {#if layer.warpMode === 'mesh' && layer.meshGrid}
          <div class="property-row">
            <label>Grid size</label>
            <select
              value="{layer.meshGrid.rows}x{layer.meshGrid.cols}"
              onchange={(e) => {
                const [rows, cols] = (e.target as HTMLSelectElement).value.split('x').map(Number);
                project.setMeshGridSize(layer.id, rows, cols);
              }}
            >
              <option value="2x2">2x2</option>
              <option value="3x3">3x3</option>
              <option value="4x4">4x4</option>
              <option value="5x5">5x5</option>
              <option value="6x6">6x6</option>
              <option value="8x8">8x8</option>
              <option value="10x10">10x10</option>
              <option value="12x12">12x12</option>
              {#if !['2x2','3x3','4x4','5x5','6x6','8x8','10x10','12x12'].includes(`${layer.meshGrid.rows}x${layer.meshGrid.cols}`)}
                <option value="{layer.meshGrid.rows}x{layer.meshGrid.cols}">{layer.meshGrid.rows}x{layer.meshGrid.cols}</option>
              {/if}
            </select>
          </div>
          <p class="mesh-edit-hint">{#if isMac}Option-click the mesh to add a point there. Option-drag a point to slide its row or column without warping.{:else}Alt-click the mesh to add a point there. Alt-drag a point to slide its row or column without warping.{/if}</p>
          <!-- Bezier mesh: each selected point shows tangent handles that
               bend the cell edges, so a curved surface needs far fewer
               points than a straight grid. -->
          <div class="property-row">
            <label>
              <input
                type="checkbox"
                checked={layer.meshGrid.bezier ?? false}
                onchange={(e) => project.setMeshBezier(layer.id, (e.target as HTMLInputElement).checked)}
              />
              Bezier curves
            </label>
          </div>
          <!-- A closed Custom Shape: the mesh can rest on the shape instead of
               the whole layer. Fitting starts the mesh over; content stays put. -->
          {#if fittableShapeOutline(layer.layerShape)}
            <div class="property-row">
              <label for="mesh-fit-shape-{layer.id}">Fit mesh to</label>
              <div class="warp-mode-buttons">
                <button
                  id="mesh-fit-shape-{layer.id}"
                  class="warp-mode-btn"
                  class:active={layer.meshGrid.fit === 'shape'}
                  title="An even grid over the shape's bounds"
                  onclick={() => fitMesh(layer.id, 'shape')}
                >
                  Shape
                </button>
                <button
                  class="warp-mode-btn"
                  class:active={layer.meshGrid.fit === 'outline'}
                  title="A grid whose border follows the outline"
                  onclick={() => fitMesh(layer.id, 'outline')}
                >
                  Outline
                </button>
                <button
                  class="warp-mode-btn"
                  class:active={!layer.meshGrid.fit || layer.meshGrid.fit === 'layer'}
                  title="An even grid over the whole layer"
                  onclick={() => fitMesh(layer.id, 'layer')}
                >
                  Layer
                </button>
              </div>
            </div>
            {#if meshFitNote?.layerId === layer.id}
              <p class="property-hint">{meshFitNote.text}</p>
            {/if}
          {/if}
        {/if}

        <!-- Reset warp -->
        <div class="property-row inspector-actions">
          {#if layer.warpMode === 'mesh'}
            <button class="btn-reset" onclick={() => project.resetMeshGrid(layer.id)}>
              Reset mesh
            </button>
          {:else}
            <button class="btn-reset" onclick={() => project.resetCorners(layer.id)}>
              Reset warp
            </button>
            <!-- A warped mesh stays applied under Corner mode, so it can be
                 cleared from here without switching back to Mesh. -->
            {#if layerRenderMeshGrid(layer)}
              <button class="btn-reset" onclick={() => project.resetMeshGrid(layer.id)}>
                Reset mesh
              </button>
            {/if}
          {/if}
        </div>

        <!-- Mask Section -->
        <div class="mask-section">
          <div class="inspector-section-title">Mask</div>
          <div class="property-row">
            <label>
              <input
                type="checkbox"
                checked={layer.mask?.enabled ?? false}
                onchange={() => {
                  if (layer.mask?.enabled) {
                    project.disableMask(layer.id);
                    if ($maskEditingLayerId === layer.id) maskEditingLayerId.set(null);
                  } else {
                    project.enableMask(layer.id);
                    maskEditingLayerId.set(layer.id);
                  }
                }}
              />
              Enable mask
            </label>
            <span class="mask-point-count">
              {#if layer.mask?.shapes}
                {@const totalShapes = layer.mask.shapes.length}
                {@const totalPoints = layer.mask.shapes.reduce((acc, s) => acc + s.points.length, 0)}
                {totalPoints} points · {totalShapes} {totalShapes === 1 ? 'shape' : 'shapes'}
              {:else}
                0 points · 0 shapes
              {/if}
            </span>
          </div>

          {#if layer.mask?.enabled}
            <div class="property-row">
              <label>
                <input
                  type="checkbox"
                  checked={layer.mask?.inverted ?? false}
                  onchange={() => project.toggleMaskInvert(layer.id)}
                />
                Invert mask
              </label>
            </div>

            <div class="property-row">
              <label>Feather</label>
              <input
                type="range"
                min="0"
                max="0.2"
                step="0.005"
                value={layer.mask?.feather ?? 0}
                oninput={(e) => project.setMaskFeather(layer.id, parseFloat((e.target as HTMLInputElement).value))}
              />
              <span class="value">{((layer.mask?.feather ?? 0) * 100).toFixed(0)}%</span>
            </div>

            <!-- Per-shape list. Closed = solid swatch, open = dashed.
                 Edit button re-activates the mask drawing/editing overlay
                 (drag anchors, right-click anchor to delete, right-click
                 empty area to close); × deletes the whole sub-polygon. -->
            {#if (layer.mask?.shapes?.length ?? 0) > 0}
              <div class="mask-shape-list">
                {#each layer.mask.shapes as shape, sIdx}
                  <div class="mask-shape-row">
                    <span class="mask-shape-swatch" class:open={!shape.closed} aria-hidden="true"></span>
                    <span class="mask-shape-label">
                      Shape {sIdx + 1}
                      <span class="mask-shape-meta">
                        · {shape.points.length} pt{shape.points.length === 1 ? '' : 's'}
                        {#if !shape.closed}· <em>open</em>{/if}
                      </span>
                    </span>
                    <button
                      class="mask-shape-edit"
                      title="Edit points (drag to move, right-click anchor to delete)"
                      onclick={() => maskEditingLayerId.set(layer.id)}
                      aria-label="Edit shape {sIdx + 1}"
                    >
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M12 20h9"/>
                        <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>
                      </svg>
                    </button>
                    <button
                      class="mask-shape-delete"
                      title="Delete this shape"
                      onclick={() => project.removeMaskShape(layer.id, sIdx)}
                      aria-label="Delete shape {sIdx + 1}"
                    >×</button>
                  </div>
                {/each}
              </div>
            {/if}

            <div class="property-row mask-actions">
              <button class="btn-secondary" onclick={() => project.clearMask(layer.id)}>
                Clear all
              </button>
              <span class="mask-hint">Click to add points · Click+drag for curves · Click first point or right-click empty area to close · Right-click anchor to delete</span>
            </div>

            {#if $maskEditingLayerId === layer.id}
              <div class="property-row mask-done">
                <button
                  class="btn-primary mask-done-btn"
                  onclick={() => maskEditingLayerId.set(null)}
                >
                  Done editing mask
                </button>
              </div>
            {:else}
              <div class="property-row mask-done">
                <button
                  class="btn-secondary mask-done-btn"
                  onclick={() => maskEditingLayerId.set(layer.id)}
                >
                  Edit mask
                </button>
              </div>
            {/if}
          {/if}
          </div>
          <!-- End mask-section -->

        <!-- Painted mask: erase/restore brush in the layer's content space.
             Combines (multiplies) with the vector mask above. -->
        {#if layer}
        {@const paint = layer.paintMask}
        {@const armed = $paintMaskLayerId === layer.id}
        <div class="mask-section paint-mask-section" data-help-page="masks-slices">
          <div class="inspector-section-title">Paint mask</div>
          <div class="property-row">
            <button
              class={armed ? 'mask-done-btn paint-arm' : 'btn-reset paint-arm'}
              data-testid="paint-mask-arm"
              disabled={layer.locked}
              onclick={() => {
                if (armed) { paintMaskLayerId.set(null); return; }
                maskEditingLayerId.set(null);
                if (paint && paint.enabled === false) project.setPaintMaskVisible(layer.id, true);
                paintMaskLayerId.set(layer.id);
              }}
            >{armed ? 'Done painting' : 'Paint'}</button>
            <span class="mask-point-count">{paint?.strokes.length ?? 0} {(paint?.strokes.length ?? 0) === 1 ? 'stroke' : 'strokes'}</span>
          </div>
          {#if armed}
            <div class="property-row paint-mode-row" role="group" aria-label="Brush mode">
              <button class="shape-icon-btn" class:active={$paintBrush.mode === 'erase'} onclick={() => paintBrush.update({ mode: 'erase' })} title="Erase: hide the layer where you paint">Erase</button>
              <button class="shape-icon-btn" class:active={$paintBrush.mode === 'restore'} onclick={() => paintBrush.update({ mode: 'restore' })} title="Restore: bring erased areas back">Restore</button>
            </div>
            <div class="property-row">
              <label for="paint-size-{layer.id}">Size</label>
              <input id="paint-size-{layer.id}" type="range" min={PAINT_BRUSH_SIZE_MIN} max={PAINT_BRUSH_SIZE_MAX} step="1" value={$paintBrush.size}
                oninput={(e) => paintBrush.update({ size: parseFloat((e.target as HTMLInputElement).value) })} />
              <span class="value">{Math.round($paintBrush.size)} px</span>
            </div>
            <div class="property-row">
              <label for="paint-soft-{layer.id}">Softness</label>
              <input id="paint-soft-{layer.id}" type="range" min="0" max="1" step="0.01" value={$paintBrush.softness}
                oninput={(e) => paintBrush.update({ softness: parseFloat((e.target as HTMLInputElement).value) })} />
              <span class="value">{Math.round($paintBrush.softness * 100)}%</span>
            </div>
            <div class="property-row">
              <label for="paint-opacity-{layer.id}">Opacity</label>
              <input id="paint-opacity-{layer.id}" type="range" min="0.01" max="1" step="0.01" value={$paintBrush.opacity}
                oninput={(e) => paintBrush.update({ opacity: parseFloat((e.target as HTMLInputElement).value) })} />
              <span class="value">{Math.round($paintBrush.opacity * 100)}%</span>
            </div>
            <span class="mask-hint">Drag on the layer to paint · X or Alt swaps Erase/Restore · [ ] resize · Esc to stop</span>
          {/if}
          {#if paint}
            <div class="property-row mask-actions">
              <label>
                <input type="checkbox" checked={paint.enabled !== false}
                  onchange={() => project.setPaintMaskVisible(layer.id, paint.enabled === false)} />
                Show
              </label>
              <label>
                <input type="checkbox" checked={paint.inverted} onchange={() => project.togglePaintMaskInvert(layer.id)} />
                Invert
              </label>
              <button class="btn-secondary" disabled={paint.strokes.length === 0} onclick={() => project.clearPaintMask(layer.id)}>Clear</button>
            </div>
          {/if}
        </div>
        {/if}

        <!-- Layer Shape Section -->
        <div class="shape-mask-section">
          <div class="inspector-section-title">Shape</div>
          {#if layer.type === 'media'}
            {@const shapeType = layer.layerShape?.type ?? 'rectangle'}
            <div class="property-row">
              <label>Shape</label>
              <div class="shape-icon-row">
                <button
                  class="shape-icon-btn"
                  class:active={shapeType === 'rectangle'}
                  onclick={() => chooseLayerShape(layer.id, 'rectangle')}
                  title="Rectangle"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="6" width="16" height="12" rx="1.5"/></svg>
                </button>
                <button
                  class="shape-icon-btn"
                  class:active={shapeType === 'circle'}
                  onclick={() => chooseLayerShape(layer.id, 'circle')}
                  title="Circle"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="8"/></svg>
                </button>
                <button
                  class="shape-icon-btn"
                  class:active={shapeType === 'ellipse'}
                  onclick={() => chooseLayerShape(layer.id, 'ellipse')}
                  title="Ellipse"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="12" cy="12" rx="9" ry="6"/></svg>
                </button>
                <button
                  class="shape-icon-btn"
                  class:active={shapeType === 'triangle'}
                  onclick={() => chooseLayerShape(layer.id, 'triangle')}
                  title="Triangle"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 4l8 16H4L12 4z"/></svg>
                </button>
                <button
                  class="shape-icon-btn"
                  class:active={shapeType === 'polygon'}
                  onclick={() => chooseLayerShape(layer.id, 'polygon')}
                  title="Hexagon"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2l8.66 5v10L12 22l-8.66-5V7z"/></svg>
                </button>
                <!-- Star shape hidden from UI (functionality retained) -->
              </div>
            </div>

            {#if shapeType === 'circle' || shapeType === 'triangle' || shapeType === 'ellipse' || shapeType === 'polygon' || shapeType === 'star'}
              <div class="property-row inspector-actions">
                <button class="btn-secondary" onclick={toggleShapeWarpEditing}>
                  {shapeWarpEditing ? 'Done warping' : 'Warp shape'}
                </button>
                {#if layer.layerShape?.controlPoints?.length}
                  <button class="btn-secondary" onclick={() => resetShapeWarp(layer.id)} title="Reset warp handles to their default positions">
                    Reset warp
                  </button>
                {/if}
              </div>
            {/if}

            {#if layer.layerShape && layer.layerShape.type !== 'custom'}
              <div class="property-row inspector-actions">
                <button class="btn-secondary" onclick={() => project.convertToCustomShape(layer.id)} title="Convert shape to editable polygon with draggable vertices">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="1.5" fill="currentColor"/><path d="M12 5v2m0 10v2m-7-7h2m10 0h2"/></svg>
                  Edit points
                </button>
              </div>
            {/if}
            {#if layer.layerShape?.type === 'custom'}

              <!-- Invert: turns the custom shape into a HOLE / cutout
                   instead of a fill. Stack a second layer underneath
                   and you get cool projection-mapping setups where the
                   shape "punches through" to reveal what's behind. -->
              <div class="property-row">
                <label>Invert</label>
                <input
                  type="checkbox"
                  checked={layer.layerShape.params.invert === true}
                  onchange={(e) => project.updateLayerShapeParams(layer.id, { invert: (e.target as HTMLInputElement).checked })}
                />
                <span class="invert-hint">cutout / negative space</span>
              </div>
            {/if}
          {/if}

          {#if layer.layerShape}
            {@const shapeT = layer.layerShape.type}

            {#if shapeT !== 'rectangle' && shapeT !== 'custom'}
              <!-- Radius controls -->
              {#if shapeT === 'circle' || shapeT === 'ellipse'}
                <div class="property-row">
                  <label>{shapeT === 'ellipse' ? 'Radius X' : 'Radius'}</label>
                  <input
                    type="range"
                    min="0.05"
                    max="1.0"
                    step="0.01"
                    value={layer.layerShape.params.radiusX ?? 0.5}
                    oninput={(e) => {
                      const val = parseFloat((e.target as HTMLInputElement).value);
                      const updates: Record<string, number> = { radiusX: val };
                      if (shapeT === 'circle') updates.radiusY = val;
                      project.updateLayerShapeParams(layer.id, updates);
                    }}
                  />
                  <span class="value">{((layer.layerShape.params.radiusX ?? 0.5) * 100).toFixed(0)}%</span>
                </div>
                {#if shapeT === 'ellipse'}
                  <div class="property-row">
                    <label>Radius Y</label>
                    <input
                      type="range"
                      min="0.05"
                      max="1.0"
                      step="0.01"
                      value={layer.layerShape.params.radiusY ?? 0.35}
                      oninput={(e) => project.updateLayerShapeParams(layer.id, { radiusY: parseFloat((e.target as HTMLInputElement).value) })}
                    />
                    <span class="value">{((layer.layerShape.params.radiusY ?? 0.35) * 100).toFixed(0)}%</span>
                  </div>
                {/if}
              {/if}

              <!-- Sides control for polygon/star -->
              {#if shapeT === 'polygon' || shapeT === 'star'}
                <div class="property-row">
                  <label>Sides</label>
                  <input
                    type="range"
                    min="3"
                    max="12"
                    step="1"
                    value={layer.layerShape.params.sides ?? 6}
                    oninput={(e) => project.updateLayerShapeParams(layer.id, { sides: parseInt((e.target as HTMLInputElement).value) })}
                  />
                  <span class="value">{layer.layerShape.params.sides ?? 6}</span>
                </div>
              {/if}

              <!-- Inner radius for star -->
              {#if shapeT === 'star'}
                <div class="property-row">
                  <label>Inner radius</label>
                  <input
                    type="range"
                    min="0.1"
                    max="0.9"
                    step="0.01"
                    value={layer.layerShape.params.innerRadius ?? 0.4}
                    oninput={(e) => project.updateLayerShapeParams(layer.id, { innerRadius: parseFloat((e.target as HTMLInputElement).value) })}
                  />
                  <span class="value">{((layer.layerShape.params.innerRadius ?? 0.4) * 100).toFixed(0)}%</span>
                </div>
              {/if}

              <!-- Rotation -->
              <div class="property-row">
                <label>Rotation</label>
                <input
                  type="range"
                  min="0"
                  max="360"
                  step="1"
                  value={layer.layerShape.params.rotation ?? 0}
                  oninput={(e) => project.updateLayerShapeParams(layer.id, { rotation: parseFloat((e.target as HTMLInputElement).value) })}
                />
                <span class="value">{(layer.layerShape.params.rotation ?? 0).toFixed(0)}&deg;</span>
              </div>

              <!-- Scale -->
              <div class="property-row">
                <label>Scale</label>
                <input
                  type="range"
                  min="0.1"
                  max="3.0"
                  step="0.01"
                  value={layer.layerShape.params.scale ?? 1.0}
                  oninput={(e) => project.updateLayerShapeParams(layer.id, { scale: parseFloat((e.target as HTMLInputElement).value) })}
                />
                <span class="value">{((layer.layerShape.params.scale ?? 1.0) * 100).toFixed(0)}%</span>
              </div>

              <!-- Feather -->
              <div class="property-row">
                <label>Feather</label>
                <input
                  type="range"
                  min="0"
                  max="0.2"
                  step="0.005"
                  value={layer.layerShape.params.feather ?? 0}
                  oninput={(e) => project.updateLayerShapeParams(layer.id, { feather: parseFloat((e.target as HTMLInputElement).value) })}
                />
                <span class="value">{((layer.layerShape.params.feather ?? 0) * 100).toFixed(0)}%</span>
              </div>

              <!-- Invert -->
              <div class="property-row">
                <label>Invert</label>
                <input
                  type="checkbox"
                  checked={layer.layerShape.params.invert ?? false}
                  onchange={(e) => project.updateLayerShapeParams(layer.id, { invert: (e.target as HTMLInputElement).checked })}
                />
              </div>
            {/if}

            {#if shapeT === 'custom'}
              <!-- Custom shapes just get feather -->
              <div class="property-row">
                <label>Feather</label>
                <input
                  type="range"
                  min="0"
                  max="0.2"
                  step="0.005"
                  value={layer.layerShape.params.feather ?? 0}
                  oninput={(e) => project.updateLayerShapeParams(layer.id, { feather: parseFloat((e.target as HTMLInputElement).value) })}
                />
                <span class="value">{((layer.layerShape.params.feather ?? 0) * 100).toFixed(0)}%</span>
              </div>
            {/if}
          {/if}
        </div>
        <!-- End shape-mask-section -->

        <!-- Edge Effects (all media layers) -->
        {#if (layer.type as string) !== 'group' && layer.type !== 'lines'}
          <EdgeEffectsPanel />
        {/if}
        <LightBounceSection />

        </div>
        {/if}
        <!-- End layer-properties -->

        {#if layer.parentGroupId}
          {@const pg = $layers.find(l => l.id === layer.parentGroupId)}
          {#if pg}
            <div class="grouped-child-note">
              Part of <strong>{pg.name}</strong> — effects and source controlled at group level.
            </div>
          {/if}
        {/if}

        <!-- Effects Section (inside same scrollable area) — hidden for grouped children -->
        {#if !layer.parentGroupId || layer.type === 'group'}
        <div class="effects-section">
            <div class="effects-header">
              <h4>Layer effects</h4>
              <button
                class="add-effect-btn"
                onclick={() => { effectPickerTarget = 'layer'; effectPickerLayerId = layer.id; showEffectPicker = true; }}
              >+ Add effect</button>
            </div>

            {#key layer.id}
              <EffectChainPresets effects={layer.effects} nativeOnly={nativeInventoryLocked}
                onApply={(effects) => project.setEffectChain(layer.id, effects)} />
            {/key}
            <!-- Effect List -->
            {#if nativeInventoryLocked && nativeEffectChainWarning(layer.effects)}
              <p class="effect-chain-warning" role="status">{nativeEffectChainWarning(layer.effects)}</p>
            {/if}
            {#if layer.effects.length > 0}
              <div class="effect-list">
              {#each layer.effects as effect, index (effect.id)}
                {@const pendingNativeEffect = nativeEffectPending(effect.type)}
                <div
                  class="effect-item"
                  class:disabled={!effect.enabled}
                  class:native-pending={pendingNativeEffect}
                  class:expanded={expandedEffectId === effect.id}
                  class:dragging={draggedEffectIndex === index}
                  class:drag-over={dragOverEffectIndex === index && draggedEffectIndex !== index}
                  ondragover={(e) => handleEffectDragOver(index, e)}
                  ondrop={(e) => handleEffectDrop(layer.id, index, e)}
                >
                  <div
                    class="effect-header"
                    draggable="true"
                    ondragstart={(e) => handleEffectDragStart(index, e)}
                    ondragend={handleEffectDragEnd}
                  >
                    <!-- Drag handle -->
                    <div class="effect-drag-handle">
                      <svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor">
                        <circle cx="2" cy="2" r="1.2"/>
                        <circle cx="8" cy="2" r="1.2"/>
                        <circle cx="2" cy="8" r="1.2"/>
                        <circle cx="8" cy="8" r="1.2"/>
                      </svg>
                    </div>

                    <!-- Enable/disable checkbox -->
                    <input
                      type="checkbox"
                      checked={effect.enabled}
                      disabled={pendingNativeEffect && !effect.enabled}
                      onchange={() => toggleLayerEffectIfNativeReady(layer.id, effect)}
                      title={pendingNativeEffect ? 'Pending native port' : (effect.enabled ? 'Disable effect' : 'Enable effect')}
                    />

                    <!-- Effect name (clickable to expand) -->
                    <button
                      class="effect-name"
                      onclick={() => expandedEffectId = expandedEffectId === effect.id ? null : effect.id}
                    >
                      {getEffectLabel(effect.type)}
                    </button>

                    <!-- Reset button — snaps params back to the
                         catalog defaults from getDefaultEffectParams.
                         Cluster of icon-buttons before delete; using
                         a ↺ glyph that matches the existing reset
                         affordance pattern used in macros + snapshots. -->
                    <button
                      class="effect-reset"
                      onclick={(e) => { e.stopPropagation(); project.resetEffectParams(layer.id, effect.id); }}
                      title="Reset to defaults"
                      aria-label="Reset effect to defaults"
                    >↺</button>

                    <!-- Delete button -->
                    <button
                      class="effect-delete"
                      onclick={() => project.removeEffect(layer.id, effect.id)}
                      title="Remove effect"
                    >
                      x
                    </button>
                  </div>

                  <!-- Effect Parameters (expanded) -->
                  {#if expandedEffectId === effect.id}
                    {@const layerIdx = $layers.findIndex(l => l.id === layer.id)}
                    <div
                      class="effect-params"
                      ondragstart={(e) => e.stopPropagation()}
                      draggable="false">
                      {#if pendingNativeEffect}
                        <div class="native-effect-lockout">
                          Pending native port. Disable or remove this effect to render this layer in native v2.
                        </div>
                      {/if}
                      <!-- Per-effect opacity & blend mode -->
                      <div class="effect-mix-row">
                        <div class="effect-opacity-ctrl">
                          <label>Opacity</label>
                          <input
                            type="range"
                            min="0"
                            max="1"
                            step="0.01"
                            value={effect.opacity ?? 1}
                            oninput={(e) => project.updateEffect(layer.id, effect.id, { opacity: parseFloat((e.target as HTMLInputElement).value) })}
                          />
                          <span class="param-value">{(((effect.opacity ?? 1) * 100)).toFixed(0)}%</span>
                        </div>
                        <div class="effect-blend-ctrl">
                          <label>Blend</label>
                          <select
                            value={nativeInventoryLocked ? 'normal' : effect.blendMode ?? 'normal'}
                            disabled={nativeInventoryLocked}
                            title={nativeInventoryLocked ? 'Per-effect blend modes are not available in the native renderer. Use effect opacity or the layer blend mode.' : 'Blend the effect result with its input'}
                            onchange={(e) => project.updateEffect(layer.id, effect.id, { blendMode: (e.target as HTMLSelectElement).value as BlendMode })}
                          >
                            {#each blendModes as mode}
                              <option value={mode}>{blendModeName(mode)}</option>
                            {/each}
                          </select>
                        </div>
                      </div>

                      {#if getEffectPresets(effect.type).length > 0}
                        <details open>
                          <summary>Presets</summary>
                          <div class="param-row">
                            <label>Preset</label>
                            <select
                              value={layerPresetSelection[effect.id] ?? ''}
                              onchange={(e) => {
                                const val = (e.target as HTMLSelectElement).value;
                                layerPresetSelection = { ...layerPresetSelection, [effect.id]: val };
                                if (val !== '') applyLayerPreset(layer.id, effect as any, parseInt(val, 10));
                              }}
                            >
                              <option value="">Select preset</option>
                              {#each getEffectPresets(effect.type) as preset, i}
                                <option value={String(i)}>{preset.name}</option>
                              {/each}
                            </select>
                          </div>
                        </details>
                      {/if}

                      <details open>
                        <summary>Controls</summary>
                      {#if effect.type === 'cubeLut'}
                        <CubeLutControls lut={effect.params.cubeLut} contextKey={`${layer.id}:${effect.id}`} onChange={(cubeLut) => updateEffectParamsTracked(layer.id, effect.id, { cubeLut })} />
                      {/if}
                      {#if effect.type === 'gpuFluidSim'}
                        <!-- ── WebGPU Fluid Simulation ──
                             Real-time Navier-Stokes fluid running on
                             GPU compute. The source is the layer's
                             rendered output (after upstream effects);
                             it injects dye and force into the fluid.
                             EffectParamRow gives each knob the same
                             mod-source dropdown + click-to-type editor
                             the rest of the panel uses. -->
                        <EffectParamRow label="Inject Strength" min={0} max={3} step={0.01}
                          layerIndex={layerIdx} effectId={effect.id} paramName="injectStrength"
                          value={effect.params.injectStrength ?? 1.5}
                          onChange={(v) => updateEffectParamsTracked(layer.id, effect.id, { injectStrength: v })} />
                        <EffectParamRow label="Velocity Push" min={0} max={3} step={0.01}
                          layerIndex={layerIdx} effectId={effect.id} paramName="velocityFromGradient"
                          value={effect.params.velocityFromGradient ?? 1.4}
                          onChange={(v) => updateEffectParamsTracked(layer.id, effect.id, { velocityFromGradient: v })} />
                        <EffectParamRow label="Vorticity" min={0} max={3} step={0.01}
                          layerIndex={layerIdx} effectId={effect.id} paramName="vorticity"
                          value={effect.params.vorticity ?? 1.0}
                          onChange={(v) => updateEffectParamsTracked(layer.id, effect.id, { vorticity: v })} />
                        <EffectParamRow label="Dye Decay" min={0} max={3} step={0.01}
                          layerIndex={layerIdx} effectId={effect.id} paramName="dyeDecay"
                          value={effect.params.dyeDecay ?? 2.4}
                          onChange={(v) => updateEffectParamsTracked(layer.id, effect.id, { dyeDecay: v })} />
                        <EffectParamRow label="Velocity Decay" min={0} max={3} step={0.01}
                          layerIndex={layerIdx} effectId={effect.id} paramName="velocityDecay"
                          value={effect.params.velocityDecay ?? 2.3}
                          onChange={(v) => updateEffectParamsTracked(layer.id, effect.id, { velocityDecay: v })} />
                        <EffectParamRow label="Brightness Boost" min={0.5} max={4} step={0.01}
                          layerIndex={layerIdx} effectId={effect.id} paramName="outputBoost"
                          value={effect.params.outputBoost ?? 0.7}
                          displayValue={(v) => v.toFixed(2) + '×'}
                          onChange={(v) => updateEffectParamsTracked(layer.id, effect.id, { outputBoost: v })} />
                        <EffectParamRow label="Time Scale" min={0.1} max={3} step={0.01}
                          layerIndex={layerIdx} effectId={effect.id} paramName="timeScale"
                          value={effect.params.timeScale ?? 1.6}
                          displayValue={(v) => v.toFixed(2) + '×'}
                          onChange={(v) => updateEffectParamsTracked(layer.id, effect.id, { timeScale: v })} />

                      {:else if effect.type === 'colorama'}
                        <div class="param-row">
                          <label>Palette</label>
                          <select
                            value={effect.params.coloramaPalette ?? 0}
                            onchange={(e) => updateEffectParamsTracked(layer.id, effect.id, { coloramaPalette: parseInt((e.target as HTMLSelectElement).value) })}
                          >
                            <option value="0">Rainbow</option>
                            <option value="1">Sunset</option>
                            <option value="2">Ocean</option>
                            <option value="3">Neon</option>
                            <option value="4">Fire</option>
                            <option value="5">Forest</option>
                            <option value="6">Ice</option>
                            <option value="7">Psychedelic</option>
                          </select>
                        </div>
                        <EffectParamRow label="Offset" min={0} max={1} step={0.01}
                          layerIndex={layerIdx} effectId={effect.id} paramName="coloramaOffset"
                          value={effect.params.coloramaOffset ?? 0}
                          displayValue={(v) => (v * 100).toFixed(0) + '%'}
                          onChange={(v) => updateEffectParamsTracked(layer.id, effect.id, { coloramaOffset: v })} />
                        <EffectParamRow label="Auto Speed" min={0} max={2} step={0.01}
                          layerIndex={layerIdx} effectId={effect.id} paramName="coloramaSpeed"
                          value={effect.params.coloramaSpeed ?? 0.2}
                          onChange={(v) => updateEffectParamsTracked(layer.id, effect.id, { coloramaSpeed: v })} />
                        <EffectParamRow label="Contrast" min={0.5} max={2} step={0.01}
                          layerIndex={layerIdx} effectId={effect.id} paramName="coloramaContrast"
                          value={effect.params.coloramaContrast ?? 1}
                          displayValue={(v) => (v * 100).toFixed(0) + '%'}
                          onChange={(v) => updateEffectParamsTracked(layer.id, effect.id, { coloramaContrast: v })} />
                        <EffectParamRow label="Mix" min={0} max={1} step={0.01}
                          layerIndex={layerIdx} effectId={effect.id} paramName="coloramaMix"
                          value={effect.params.coloramaMix ?? 1}
                          displayValue={(v) => (v * 100).toFixed(0) + '%'}
                          onChange={(v) => updateEffectParamsTracked(layer.id, effect.id, { coloramaMix: v })} />

                      {:else if effect.type === 'invert'}
                        <div class="param-info">No parameters</div>

                      {:else}
                        {@const paramMeta = effectParamLabels[effect.type]}
                        {#if paramMeta}
                          {#each Object.entries(paramMeta) as [paramKey, meta]}
                            {#if meta.type === 'select' && meta.options}
                              <div class="param-row">
                                <label>{meta.label}</label>
                                <select
                                  value={(effect.params as Record<string, number>)[paramKey] ?? meta.default}
                                  onchange={(e) => updateEffectParamsTracked(layer.id, effect.id, { [paramKey]: parseFloat((e.target as HTMLSelectElement).value) })}
                                >
                                  {#each meta.options as opt}
                                    <option value={opt.value}>{opt.label}</option>
                                  {/each}
                                </select>
                              </div>
                            {:else if meta.type === 'color' && meta.colorParams}
                              <div class="param-row">
                                <label>{meta.label}</label>
                                <input type="color"
                                  value={'#' + [meta.colorParams.r, meta.colorParams.g, meta.colorParams.b].map(k => {
                                    const v = (effect.params as Record<string, number>)[k] ?? 0;
                                    return Math.round(v * 255).toString(16).padStart(2, '0');
                                  }).join('')}
                                  oninput={(e) => {
                                    const hex = (e.target as HTMLInputElement).value;
                                    const r = parseInt(hex.slice(1, 3), 16) / 255;
                                    const g = parseInt(hex.slice(3, 5), 16) / 255;
                                    const b = parseInt(hex.slice(5, 7), 16) / 255;
                                    updateEffectParamsTracked(layer.id, effect.id, {
                                      [meta.colorParams!.r]: r, [meta.colorParams!.g]: g, [meta.colorParams!.b]: b
                                    });
                                  }}
                                />
                              </div>
                            {:else}
                              <EffectParamRow
                                label={meta.label}
                                value={(effect.params as Record<string, number>)[paramKey] ?? meta.default}
                                min={meta.min as number}
                                max={meta.max as number}
                                step={meta.step as number}
                                layerIndex={layerIdx}
                                effectId={effect.id}
                                paramName={paramKey}
                                displayValue={(v) => (meta.max as number) <= 1 ? (v * 100).toFixed(0) + '%' : v.toFixed(2)}
                                onChange={(v) => updateEffectParamsTracked(layer.id, effect.id, { [paramKey]: v })}
                              />
                            {/if}
                          {/each}
                        {:else}
                          {#each getNumericEffectParams(effect.type) as paramKey}
                            <EffectParamRow
                              label={paramKey}
                              value={(effect.params as Record<string, number>)[paramKey] ?? 0.5}
                              min={0}
                              max={1}
                              step={0.01}
                              layerIndex={layerIdx}
                              effectId={effect.id}
                              paramName={paramKey}
                              displayValue={(v) => (v * 100).toFixed(0) + '%'}
                              onChange={(v) => updateEffectParamsTracked(layer.id, effect.id, { [paramKey]: v })}
                            />
                          {/each}
                        {/if}
                      {/if}
                      </details>
                    </div>
                  {/if}
                </div>
              {/each}
              </div>
            {:else}
              <div class="no-effects">No effects. Click + Add effect above.</div>
            {/if}
          </div>
          <!-- End effects-section -->
        {/if}
        </div>
        <!-- End properties-effects-content -->
      </div>
      <!-- End properties-effects-panel -->
    {/if}
  {/if}
</div>

<EffectPickerModal
  bind:open={showEffectPicker}
  onAdd={(types) => {
    if (effectPickerTarget === 'mappingComposition') {
      for (const t of types) addMappingCompositionEffect(t);
    } else if (effectPickerLayerId) {
      for (const t of types) addEffect(effectPickerLayerId, t);
    }
    effectPickerTarget = 'layer';
    effectPickerLayerId = null;
    showEffectPicker = false;
  }}
  onClose={() => { effectPickerTarget = 'layer'; effectPickerLayerId = null; showEffectPicker = false; }}
/>

{#if sourceCropLayer?.source}
  <SourceCropModal
    bind:open={showSourceCropModal}
    layerId={sourceCropLayer.id}
    source={sourceCropLayer.source}
    cropRegion={sourceCropLayer.cropRegion}
    onClose={() => { showSourceCropModal = false; }}
  />
{/if}


<style>
  .stage-effect-description { font-size: var(--ga-text-meta, 11px); line-height: 1.5; color: var(--ga-ink-1, #aab2c2); margin: 0 0 8px; }
  .effect-chain-warning { color: #f4c46a; font-size: var(--ga-text-meta, 11px); line-height: 1.5; padding: 6px 8px; }
  .layer-panel {
    width: 300px;
    background: var(--ga-panel, #0b0d11);
    border-right: none;
    display: flex;
    flex-direction: column;
    color: var(--ga-ink-0, #eef0f4);
    font-family: var(--ga-font-ui, system-ui, sans-serif);
    font-size: var(--ga-text-body, 13px);
    height: 100%;
    overflow: hidden;
  }

  /* Top section - layers list (50% height, scrollable) */
  .layers-section {
    display: flex;
    flex-direction: column;
    /* As tall as its rows (Properties moves up under a short list), never
       more than half the panel or the split the user dragged; then it scrolls. */
    flex: 0 1 auto;
    min-height: 100px;
    max-height: 50%;
    overflow: hidden;
  }

  .layer-panel:not(:has(.properties-effects-panel)) .layers-section {
    flex: 1 1 auto;
    max-height: none;
  }

  /* Bottom section - properties & effects (50% height, scrollable) */
  .properties-effects-panel {
    display: flex;
    flex-direction: column;
    flex: 1 1 50%;
    min-height: 100px;
    border-top: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07));
    overflow: hidden;
  }

  /* Divider between the layer list and Properties: a hairline that lights
     up on hover, with a taller grab area than it draws. */
  .panel-splitter {
    position: relative;
    flex: 0 0 6px;
    margin-bottom: -1px; /* sits over the Properties top border */
    cursor: row-resize;
    z-index: 2;
    touch-action: none;
  }
  .panel-splitter::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    top: 2px;
    height: 2px;
    background: transparent;
    transition: background 0.12s ease;
  }
  .panel-splitter:hover::after,
  .panel-splitter:focus-visible::after,
  .panel-splitter.dragging::after {
    background: var(--ga-selection-line, #5278ff);
  }
  .panel-splitter:focus-visible { outline: none; }
  .layer-panel.split-dragging { cursor: row-resize; user-select: none; }

  /* Not enough room for both (a tray open, a large interface size): one is
     open, the other folds to its title bar. */
  .layers-section.split-tight { flex: 1 1 auto; max-height: none; min-height: 0; }
  .layers-section.folded { flex: 0 0 auto; }
  .layers-section.folded > :is(.mapping-composition-row, .mapping-composition-panel, .multi-select-bar, .layer-list) {
    display: none;
  }
  .layers-section.folded > .panel-header { border-bottom: none; }
  /* An unused Composition switch is not worth a row when space is short. */
  .layers-section.split-tight > .mapping-composition-row:not(.enabled) { display: none; }
  .properties-effects-panel.folded { flex: 0 0 auto; min-height: 0; }
  .layers-section.split-tight ~ .properties-effects-panel { min-height: 0; }
  .properties-effects-panel.folded > .properties-effects-content { display: none; }

  .fold-toggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 0;
    border: none;
    background: none;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  .fold-chevron {
    flex: 0 0 auto;
    color: var(--ga-ink-2, #8b93a2);
    transition: transform 0.12s ease;
  }
  .fold-chevron.open { transform: rotate(90deg); }
  .fold-toggle:hover .fold-chevron,
  .props-fold-bar:hover .fold-chevron { color: var(--ga-ink-0, #eef0f4); }

  .props-fold-bar {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 0 0 auto;
    width: 100%;
    min-height: 28px;
    padding: 0 12px;
    border: none;
    border-bottom: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07));
    background: rgba(255, 255, 255, 0.02);
    color: var(--ga-ink-1, #b7bdc9);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .properties-effects-panel.folded > .props-fold-bar { border-bottom: none; }
  .props-fold-bar:hover { background: rgba(255, 255, 255, 0.04); }
  .props-fold-title {
    font-size: var(--ga-text-eyebrow, 10px);
    font-weight: 700;
    color: var(--ga-ink-2, #8b93a2);
    text-transform: uppercase;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
  }
  .props-fold-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-1, #b7bdc9);
  }

  .properties-effects-content {
    min-height: 0;
    flex: 1;
    overflow-y: auto;
    padding: 10px 12px 12px;
  }

  /* Effects section inside properties panel */
  .effects-section {
    margin-top: 12px;
    border-top: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07));
    padding-top: 12px;
  }

  .effects-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 8px;
    /* Match EdgeEffectsPanel's .section-header-row padding so the
       "LAYER EFFECTS" and "EDGE EFFECTS" titles line up at the same
       left edge — fixes visual mismatch where one was indented less. */
    padding: 4px 0;
  }

  /* Eyebrow, like the other section labels in this panel. */
  .effects-header h4 {
    margin: 0;
    font-size: var(--ga-text-eyebrow, 10px);
    font-weight: 700;
    color: var(--ga-ink-2, #8b93a2);
    text-transform: uppercase;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
  }

  .panel-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07));
  }

  .panel-header h3 {
    margin: 0;
    margin-right: auto;
    font-size: var(--ga-text-title, 14px);
    font-weight: var(--ga-weight-title, 650);
    color: var(--ga-ink-0, #eef0f4);
  }

  .mapping-composition-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 34px;
    padding: 4px 12px;
    border-bottom: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07));
    background: rgba(255, 255, 255, 0.015);
  }

  .mapping-composition-row.enabled {
    background: var(--ga-blue-a08);
  }

  .mapping-composition-toggle {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    color: var(--ga-ink-1, #b7bdc9);
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
    cursor: pointer;
  }

  .mapping-composition-toggle input {
    width: 14px;
    height: 14px;
    margin: 0;
    accent-color: var(--ga-selection-line, #5278ff);
  }

  .composition-edit-btn,
  .composition-mini-btn,
  .mapping-stage-live {
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    background: rgba(255, 255, 255, 0.035);
    color: var(--ga-ink-1, #b7bdc9);
    border-radius: var(--ga-r-hard, 2px);
    cursor: pointer;
    font-size: var(--ga-text-meta, 11px);
    font-weight: var(--ga-weight-control, 600);
  }

  .composition-edit-btn {
    height: var(--ga-control-h-sm, 22px);
    padding: 0 10px;
  }

  .composition-edit-btn:hover,
  .composition-mini-btn:hover:not(:disabled),
  .mapping-stage-live:hover {
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.24));
    color: var(--ga-ink-0, #eef0f4);
  }

  .composition-mini-btn {
    min-width: 22px;
    height: var(--ga-control-h-sm, 22px);
    padding: 0 5px;
  }

  .composition-mini-btn:disabled {
    opacity: 0.35;
    cursor: default;
  }

  .composition-mini-btn.active,
  .mapping-stage-live.active {
    background: var(--ga-selection-bg, rgba(82, 120, 255, 0.16));
    border-color: var(--ga-selection-line, #5278ff);
    color: var(--ga-selection-ink, #e0e8ff);
  }

  .layers-section.composition-open {
    flex: 1 1 70%;
    max-height: 70%;
    min-height: 0;
  }
  .layer-panel:has(.layers-section.composition-open) .properties-effects-panel {
    flex: 1 1 30%;
  }
  .layers-section.composition-open .layer-list {
    flex: 0 1 30%;
    min-height: 64px;
  }
  .layers-section > .panel-header,
  .mapping-composition-row { flex-shrink: 0; }

  .mapping-composition-panel {
    flex: 1 1 0;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;

    border-bottom: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07));
    padding: 8px;
    background: rgba(7, 11, 16, 0.72);
  }

  .composition-tabs {
    display: grid;
    grid-template-columns: 1fr 1fr 1fr;
    gap: 4px;
    margin-bottom: 8px;
  }

  .composition-tabs button {
    height: var(--ga-control-h, 26px);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    background: rgba(255, 255, 255, 0.025);
    color: var(--ga-ink-1, #9aa0ac);
    border-radius: var(--ga-r-hard, 2px);
    cursor: pointer;
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
  }
  .composition-tabs button:hover:not(.active) { color: var(--ga-ink-0, #eef0f4); }

  .composition-tabs button.active {
    color: var(--ga-selection-ink, #e0e8ff);
    border-color: var(--ga-selection-line, #5278ff);
    background: var(--ga-selection-bg, rgba(82, 120, 255, 0.16));
  }

  .composition-section-header,
  .stage-fx-add,
  .stage-auto-bar {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .composition-section-header {
    justify-content: space-between;
    color: var(--ga-ink-2, #8b93a2);
    font-size: var(--ga-text-eyebrow, 10px);
    font-weight: 700;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    text-transform: uppercase;
    margin-bottom: 6px;
  }
  .composition-section-header .add-effect-btn { text-transform: none; letter-spacing: 0; }

  .composition-effect-list {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .composition-effect-item {
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    background: rgba(255, 255, 255, 0.025);
    border-radius: var(--ga-r-hard, 2px);
    overflow: hidden;
  }

  .composition-effect-item.disabled {
    opacity: 0.58;
  }

  .composition-effect-item.native-pending,
  .effect-item.native-pending {
    border-color: rgba(255, 180, 70, 0.32);
    background: rgba(255, 160, 50, 0.045);
  }

  .composition-effect-item.live {
    border-color: var(--ga-blue-a45);
  }

  .composition-effect-header {
    min-height: 32px;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 6px;
  }

  .composition-effect-name {
    flex: 1;
    min-width: 0;
    border: 0;
    background: transparent;
    color: var(--ga-ink-0, #eef0f4);
    text-align: left;
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
    cursor: pointer;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .native-effect-badge {
    flex: 0 0 auto;
    border: 1px solid var(--ga-blue-a45);
    background: var(--ga-blue-a08);
    color: var(--ga-blue-300);
    border-radius: 3px;
    padding: 2px 5px;
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 0.08em;
    line-height: 1;
  }

  .native-effect-badge.pending {
    border-color: rgba(255, 170, 64, 0.42);
    background: rgba(255, 170, 64, 0.1);
    color: #ffb85f;
  }

  .native-effect-lockout {
    border: 1px solid rgba(255, 170, 64, 0.28);
    background: rgba(255, 170, 64, 0.08);
    color: #ffcf91;
    border-radius: 4px;
    padding: 7px 8px;
    margin-bottom: 8px;
    font-size: 11px;
    line-height: 1.35;
  }

  .composition-effect-params {
    padding: 8px;
    border-top: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07));
    background: rgba(0, 0, 0, 0.16);
  }

  .composition-empty {
    border: 1px dashed var(--ga-line-2, rgba(255, 255, 255, 0.14));
    border-radius: var(--ga-r-hard, 2px);
    color: var(--ga-ink-2, #747c89);
    padding: 10px;
    font-size: var(--ga-text-meta, 11px);
    text-align: center;
  }

  .stage-auto-bar {
    margin-bottom: 8px;
  }

  .stage-auto-play {
    width: 28px;
    height: var(--ga-control-h, 26px);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    background: rgba(255, 255, 255, 0.035);
    color: var(--ga-ink-1, #b7bdc9);
    border-radius: var(--ga-r-hard, 2px);
    cursor: pointer;
  }

  .stage-auto-play.playing {
    color: var(--ga-live, #59f0b8);
    border-color: color-mix(in srgb, var(--ga-live, #59f0b8) 50%, transparent);
    background: color-mix(in srgb, var(--ga-live, #59f0b8) 11%, transparent);
  }

  .stage-auto-mode,
  .stage-fx-select,
  .stage-auto-interval {
    height: var(--ga-control-h, 26px);
    background: var(--ga-slot, #11141a);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    color: var(--ga-ink-0, #eef0f4);
    border-radius: var(--ga-r-hard, 2px);
    padding: 0 8px;
    min-width: 0;
    font-size: var(--ga-text-control, 12px);
  }

  .stage-auto-mode,
  .stage-fx-select {
    flex: 1;
  }

  .stage-auto-interval {
    width: 58px;
  }

  .stage-auto-unit {
    color: var(--ga-ink-2, #747c89);
    font-size: var(--ga-text-meta, 11px);
    width: 24px;
  }

  .mapping-stage-add {
    margin-bottom: 8px;
  }

  .mapping-stage-live {
    min-width: 44px;
    height: var(--ga-control-h-sm, 22px);
    padding: 0 8px;
  }

  .mapping-stage-effects .effects-list {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .mapping-stage-effects .effect-item {
    background: var(--ga-card, #0d0d10);
    border: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07));
    border-radius: var(--ga-r-hard, 2px);
    overflow: hidden;
  }

  .mapping-stage-effects .effect-item.live {
    background: var(--ga-selection-bg, rgba(82, 120, 255, 0.08));
    border-left: 2px solid var(--ga-selection-line, #5278ff);
  }

  .mapping-stage-effects .effect-header {
    gap: 6px;
    padding: 4px 8px;
    cursor: pointer;
    transition: background 0.1s;
  }

  .mapping-stage-effects .effect-header:hover {
    background: var(--ga-sub, #111114);
  }

  .mapping-stage-effects .effect-header:active {
    cursor: pointer;
  }

  .mapping-stage-effects .effect-name {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    color: var(--ga-ink-0, #ddd);
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .stage-fx-icon {
    color: var(--ga-blue-300);
    flex: 0 0 auto;
  }

  .effect-live-radio {
    width: 22px;
    height: 22px;
    border: 1px solid var(--ga-line-2, #2a2a30);
    background: transparent;
    color: var(--ga-ink-3, #555);
    border-radius: 50%;
    cursor: pointer;
    font-size: 13px;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .effect-live-radio:hover {
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.24));
    color: var(--ga-ink-1, #aaa);
  }

  .effect-live-radio.active {
    color: var(--ga-selection-ink, #e0e8ff);
    border-color: var(--ga-selection-line, #5278ff);
    background: var(--ga-selection-bg, rgba(82, 120, 255, 0.16));
  }

  .stage-effect-hold-button {
    position: relative;
    width: 24px;
    height: 22px;
    flex: 0 0 24px;
    border: 1px solid rgba(255, 255, 255, 0.18);
    border-radius: 4px;
    background:
      radial-gradient(circle at 35% 20%, rgba(255, 255, 255, 0.26), rgba(255, 255, 255, 0.06) 35%, transparent 60%),
      linear-gradient(180deg, #35353a 0%, #202026 46%, #0e0f13 100%);
    color: rgba(238, 242, 247, 0.82);
    cursor: pointer;
    padding: 0;
    display: inline-grid;
    place-items: center;
    overflow: hidden;
    box-shadow:
      inset 0 1px 1px rgba(255, 255, 255, 0.2),
      inset 0 -4px 6px rgba(0, 0, 0, 0.55),
      0 1px 2px rgba(0, 0, 0, 0.6);
    transform: translateY(0);
    transition: transform 80ms ease, border-color 120ms ease, box-shadow 120ms ease, color 120ms ease;
  }

  .stage-effect-hold-button:hover {
    border-color: rgba(255, 255, 255, 0.34);
    color: #fff;
    box-shadow:
      inset 0 1px 1px rgba(255, 255, 255, 0.25),
      inset 0 -4px 6px rgba(0, 0, 0, 0.55),
      0 0 8px rgba(255, 255, 255, 0.08);
  }

  .stage-effect-hold-button.active {
    border-color: rgba(255, 133, 119, 0.48);
  }

  .stage-effect-hold-button.pressed {
    color: #fff;
    border-color: rgba(255, 147, 102, 0.95);
    background:
      radial-gradient(circle at 50% 42%, rgba(255, 244, 218, 0.95), rgba(255, 126, 69, 0.72) 45%, rgba(84, 24, 18, 0.88) 100%),
      linear-gradient(180deg, #4b1f18, #130b0a);
    box-shadow:
      inset 0 1px 2px rgba(255, 255, 255, 0.55),
      inset 0 -5px 8px rgba(0, 0, 0, 0.46),
      0 0 12px rgba(255, 110, 60, 0.72),
      0 0 24px rgba(255, 110, 60, 0.22);
    transform: translateY(1px);
  }

  .stage-effect-hold-light {
    position: absolute;
    inset: 4px;
    border-radius: 4px;
    background: radial-gradient(circle, rgba(255, 255, 255, 0.14), transparent 72%);
    opacity: 0.8;
  }

  .stage-effect-hold-button.pressed .stage-effect-hold-light {
    background: radial-gradient(circle, rgba(255, 244, 214, 0.9), rgba(255, 111, 56, 0.52) 46%, transparent 78%);
    opacity: 1;
    filter: blur(1px);
  }

  .stage-effect-hold-icon {
    display: none;
  }

  .stage-effect-fire-icon {
    position: relative;
    z-index: 1;
    width: 13px;
    height: 13px;
    fill: currentColor;
  }

  .effect-cycle-toggle {
    background: transparent;
    border: 1px solid transparent;
    color: var(--ga-ink-3, #555);
    border-radius: var(--ga-r-hard, 3px);
    cursor: pointer;
    font-size: var(--ga-text-control, 12px);
    padding: 2px 4px;
  }

  .effect-cycle-toggle:hover {
    color: var(--ga-ink-1, #aaa);
    border-color: var(--ga-line-2, #2a2a30);
  }

  .effect-cycle-toggle.included {
    color: var(--ga-blue-300);
    border-color: var(--ga-blue-a28);
  }

  .btn-add {
    height: var(--ga-control-h, 26px);
    background: transparent;
    color: var(--ga-ink-0, #eef0f4);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    padding: 0 10px;
    border-radius: var(--ga-r-soft, 7px);
    cursor: pointer;
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
    white-space: nowrap;
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }

  /* The "+" carries the same accent every other create-affordance uses
     (add-layer menu glyphs, tray tabs), so the label stays ink and the
     action mark is what reads as blue. */
  .btn-add__plus {
    color: var(--ga-icon, #5278ff);
    font-weight: 700;
  }

  .btn-add:hover {
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.24));
  }

  /* Looks shares the Add Layer button's look (class btn-add, so every
     skin rule applies to both); only its mark takes the action accent. */
  .btn-looks {
    margin-left: auto;
  }
  .btn-looks :global(.looks-icon) { color: var(--ga-icon, #5278ff); }
  .btn-looks.invite { animation: looks-invite 1.6s ease-in-out infinite; }
  @keyframes looks-invite {
    0%, 100% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--ga-blue-400) 0%, transparent); }
    50% { box-shadow: 0 0 0 3px var(--ga-blue-a28); }
  }

  .layer-list {
    flex: 0 1 auto;
    min-height: 0;
    overflow-y: auto;
    /* Tightened from 8px 14px 12px — visually align rows to the panel
       edge so there's no inset gutter eating real estate. */
    padding: 4px 8px 6px;
  }

  .layer-item {
    display: flex;
    align-items: center;
    gap: 8px;
    /* Tightened from 9px 10px — rows pack more densely. */
    padding: 6px 8px;
    background: transparent;
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 2px);
    margin-bottom: 3px;
    cursor: pointer;
    position: relative;
    transition: background 0.15s, border-color 0.15s;
  }

  .layer-item:hover {
    background: var(--ga-card, #13161c);
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.20));
  }

  .layer-item.selected {
    background: var(--ga-selection-bg, rgba(82, 120, 255, 0.16));
    border-color: var(--ga-selection-line, #5278ff);
  }

  .layer-item.selected::before {
    content: "";
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    width: 2px;
    background: var(--ga-selection-line, #5278ff);
  }

  .layer-item.multi-selected {
    background: color-mix(in srgb, var(--ga-selection-bg, #1f3170) 55%, transparent);
    border: 1px solid color-mix(in srgb, var(--ga-selection-line, #5278ff) 45%, transparent);
  }

  .layer-item.native-pending {
    border-color: rgba(255, 170, 64, 0.28);
  }

  .layer-item.dragging {
    opacity: 0.5;
    background: rgba(255, 255, 255, 0.08);
  }

  .layer-item.drag-over-above {
    border-color: var(--ga-coral-line, rgba(255, 111, 94, 0.4));
  }
  .layer-item.drag-over-below {
    border-color: var(--ga-coral-line, rgba(255, 111, 94, 0.4));
  }
  .layer-item.drag-over-above::after,
  .layer-item.drag-over-below::after {
    content: "";
    position: absolute;
    left: 6px;
    right: 6px;
    height: 3px;
    border-radius: 999px;
    background: var(--ga-coral, #ff6f5e);
    box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.18), 0 0 18px rgba(255, 111, 94, 0.7);
    pointer-events: none;
    z-index: 4;
  }
  .layer-item.drag-over-above::after {
    top: -5px;
  }
  .layer-item.drag-over-below::after {
    bottom: -5px;
  }
  .layer-item.drag-over-above::before,
  .layer-item.drag-over-below::before {
    content: "";
    position: absolute;
    left: 2px;
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--ga-coral, #ff6f5e);
    box-shadow: 0 0 14px rgba(255, 111, 94, 0.85);
    pointer-events: none;
    z-index: 5;
  }
  .layer-item.drag-over-above::before {
    top: -8px;
  }
  .layer-item.drag-over-below::before {
    bottom: -8px;
  }
  .layer-item.drag-over-into {
    outline: 2px solid var(--ga-selection-line, #5278ff);
    outline-offset: -2px;
    background: var(--ga-selection-bg, rgba(82, 120, 255, 0.16));
  }

  /* Group layer styles */
  .layer-item.group-layer {
    background: var(--ga-sub, rgba(255, 255, 255, 0.03));
    border-left: 2px solid var(--ga-line-3, rgba(255, 255, 255, 0.24));
  }
  .layer-item.group-child {
    /* Hierarchy indent + a vertical tree-line so the user sees which
       layers belong to which group at a glance. Previously the only
       cue was a small left-pad that disappeared once row padding was
       tightened. */
    padding-left: 26px;
    margin-left: 14px;
    position: relative;
  }
  .layer-item.group-child::after {
    content: "";
    position: absolute;
    left: 4px;
    top: -3px;
    bottom: 50%;
    width: 10px;
    border-left: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.18));
    border-bottom: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.18));
    border-bottom-left-radius: 4px;
    pointer-events: none;
  }
  .group-collapse-btn {
    background: none;
    border: none;
    color: var(--ga-ink-2, #5e6571);
    font-size: 13px;
    cursor: pointer;
    padding: 0 2px;
    flex-shrink: 0;
    line-height: 1;
  }
  .group-collapse-btn:hover {
    color: var(--ga-ink-0, #eef0f4);
  }
  .group-thumb {
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--ga-ink-1, #9aa0ac);
  }
  .layer-thumbnail.group {
    background: var(--ga-sub, rgba(255, 255, 255, 0.04));
  }
  .radio-group {
    display: flex;
    gap: 12px;
  }
  .radio-label {
    font-size: var(--ga-text-control, 12px);
    color: var(--ga-ink-1, #ccc);
    display: flex;
    align-items: center;
    gap: 4px;
    cursor: pointer;
  }
  .radio-label input[type="radio"] {
    accent-color: var(--ga-selection-line, #5278ff);
  }
  .property-hint {
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-2, #666);
    margin: 2px 0 8px;
    line-height: 1.4;
  }
  .property-value {
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-1, #aaa);
    font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace);
  }
  .grouped-child-note {
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-1, #888);
    padding: 8px 12px;
    background: var(--ga-sub, rgba(255, 255, 255, 0.03));
    border-left: 2px solid var(--ga-line-3, rgba(255, 255, 255, 0.24));
    margin: 8px 0;
    line-height: 1.4;
  }

  /* Right-click context menu */
  .ctx-backdrop {
    position: fixed;
    inset: 0;
    z-index: 9998;
  }
  .multi-select-bar {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin: 0 8px 6px;
    padding: 6px 8px;
    border-radius: 6px;
    border: 1px solid var(--ga-selection-line);
    background: var(--ga-blue-a08);
    font-size: 12px;
  }
  .msb-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
  .multi-select-bar button {
    flex-shrink: 0;
    padding: 4px 10px;
    border-radius: 4px;
    border: 1px solid var(--ga-selection-line);
    background: transparent;
    color: var(--ga-ink-0, #f2ede4);
    font-size: 12px;
    cursor: pointer;
  }
  .multi-select-bar select { flex: 1; min-width: 0; height: 24px; font-size: 12px; }
  .multi-select-bar .msb-group,
  .layer-ctx-menu .ctx-item.ctx-glow {
    background: var(--ga-selection-line);
    color: #fff;
    animation: group-ready-glow 1.6s ease-in-out infinite;
  }
  @keyframes group-ready-glow {
    0%, 100% { box-shadow: 0 0 0 0 var(--ga-blue-a28); }
    50% { box-shadow: 0 0 10px 2px var(--ga-blue-a45); }
  }
  @media (prefers-reduced-motion: reduce) {
    .multi-select-bar .msb-group, .layer-ctx-menu .ctx-item.ctx-glow { animation: none; box-shadow: 0 0 8px 1px var(--ga-blue-a45); }
  }
  .layer-ctx-menu {
    position: fixed;
    z-index: 9999;
    background: var(--ga-raise, #1a1a20);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.1));
    border-radius: var(--ga-r-soft, 6px);
    padding: 4px 0;
    min-width: 160px;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5);
  }
  .layer-ctx-menu .ctx-item {
    display: block;
    width: 100%;
    text-align: left;
    background: none;
    border: none;
    color: var(--ga-ink-1, #ccc);
    font-size: var(--ga-text-body, 13px);
    font-weight: var(--ga-weight-body, 500);
    padding: 6px 12px;
    cursor: pointer;
  }
  .layer-ctx-menu .ctx-item:hover {
    background: rgba(255, 255, 255, 0.06);
    color: var(--ga-ink-0, #fff);
  }
  .layer-ctx-menu .ctx-item.ctx-danger:hover {
    background: color-mix(in srgb, var(--ga-rec, #ff4757) 15%, transparent);
    color: var(--ga-rec, #ff4757);
  }
  .layer-ctx-menu .ctx-item.ctx-has-sub {
    position: relative;
  }
  .layer-ctx-menu .ctx-divider {
    height: 1px;
    background: var(--ga-line, rgba(255, 255, 255, 0.06));
    margin: 4px 0;
  }
  .ctx-submenu {
    background: var(--ga-sub, #1a1a20);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.1));
    border-radius: var(--ga-r-hard, 4px);
    padding: 4px 0;
    margin: 0 4px 4px 4px;
  }

  .drag-handle {
    cursor: grab;
    color: var(--ga-ink-3, #3a404a);
    padding: 2px;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .drag-handle:hover {
    color: var(--ga-ink-1, #9aa0ac);
  }

  .layer-item.dragging .drag-handle {
    cursor: grabbing;
  }

  .layer-thumbnail {
    position: relative;
    width: 40px;
    height: 25px;
    flex-shrink: 0;
    border-radius: var(--ga-r-hard, 2px);
    overflow: hidden;
    background: var(--ga-slot, #050607);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .layer-thumbnail img,
  .layer-thumbnail video {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .empty-thumb {
    color: var(--ga-ink-3, #3a404a);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .layer-name {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--ga-ink-1, #9aa0ac);
    font-size: var(--ga-text-body, 13px);
    font-weight: var(--ga-weight-control, 600);
  }

  .layer-item.selected .layer-name {
    color: var(--ga-ink-0, #eef0f4);
  }

  .forge-load-ring {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    color: var(--ga-violet, #8f7bff);
  }
  .forge-load-ring svg { display: block; }
  .forge-load-ring .track { fill: none; stroke: var(--ga-line-2, rgba(255, 255, 255, 0.14)); stroke-width: 2; }
  .forge-load-ring .arc { fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; transition: stroke-dasharray 0.25s ease-out; }
  .forge-load-ring.failed { color: var(--ga-danger, #e5484d); }

  .native-layer-row-badge {
    flex: 0 0 auto;
    border: 1px solid rgba(255, 170, 64, 0.42);
    background: rgba(255, 170, 64, 0.1);
    color: #ffb85f;
    border-radius: 3px;
    padding: 2px 4px;
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 0.04em;
    line-height: 1;
    max-width: 54px;
    overflow: hidden;
    text-overflow: clip;
  }

  /* Inline rename input — sits in the same flex slot as `.layer-name`
     so the row layout doesn't reflow when you double-click to edit. */
  .layer-name-input {
    flex: 1;
    background: var(--ga-slot, #050607);
    border: 1px solid var(--ga-selection-line, #5278ff);
    border-radius: var(--ga-r-hard, 2px);
    color: var(--ga-ink-0, #eef0f4);
    font: inherit;
    font-size: var(--ga-text-body, 13px);
    padding: 2px 6px;
    outline: none;
    min-width: 0;
  }
  .layer-name-input:focus { background: var(--ga-slot, #050607); }

  /* Inline hint that sits next to the Invert checkbox so the label stays
     short and stops wrapping into "stacked text". The hint is a single
     italic muted span and is the only flex sibling that's allowed to
     shrink, so the row never overflows. */
  .invert-hint {
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-2, #777);
    font-style: italic;
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .btn-visibility,
  .btn-lock,
  .btn-delete {
    background: none;
    border: none;
    cursor: pointer;
    padding: 2px;
    min-width: 22px;
    min-height: 22px;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: color 0.15s, opacity 0.15s;
    flex-shrink: 0;
  }

  .btn-visibility {
    color: var(--ga-ink-1, #9aa0ac);
    opacity: 0.9;
  }
  .btn-visibility:hover {
    opacity: 1;
    color: var(--ga-ink-0, #eef0f4);
  }
  .btn-visibility.hidden {
    color: var(--ga-ink-3, #3a404a);
    opacity: 0.35;
  }
  .btn-visibility.hidden:hover {
    opacity: 0.6;
    color: var(--ga-ink-2, #5e6571);
  }

  .btn-lock {
    color: var(--ga-ink-2, #5e6571);
    opacity: 0.5;
  }
  .btn-lock:hover {
    opacity: 0.8;
    color: var(--ga-ink-1, #9aa0ac);
  }
  .btn-lock.locked {
    color: #fbbf24;
    opacity: 0.9;
  }
  .btn-lock.locked:hover {
    opacity: 1;
    color: #fde68a;
  }

  .btn-delete {
    color: var(--ga-ink-2, #5e6571);
    opacity: 0.5;
  }
  .btn-delete:hover {
    opacity: 1;
    color: var(--ga-rec, #ff4438);
  }

  .layer-add-slot {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    width: 100%;
    height: 40px;
    margin-top: 2px;
    border: 1px dashed var(--ga-line-3, rgba(255, 255, 255, 0.2));
    border-radius: var(--ga-r-hard, 2px);
    background: transparent;
    color: var(--ga-ink-2, #5e6571);
    font: inherit;
    font-size: var(--ga-text-control, 12px);
    letter-spacing: 0.02em;
    cursor: pointer;
    transition: color 0.15s, border-color 0.15s, background 0.15s;
  }
  .layer-add-slot:hover {
    color: var(--ga-ink-0, #eef0f4);
    border-color: var(--ga-selection-line, #5278ff);
    background: color-mix(in srgb, var(--ga-selection-bg, #1c2850) 40%, transparent);
  }
  .layer-add-slot .btn-add__plus { color: var(--ga-icon, #5278ff); }

  .empty-state {
    text-align: center;
    color: var(--ga-ink-2, #5e6571);
    font-size: var(--ga-text-meta, 11px);
    line-height: 1.5;
    padding: 16px 12px;
  }

  .layer-properties {
    padding: 0;
  }

  .layer-properties h4 {
    margin: 0 0 8px 0;
    font-size: var(--ga-text-title, 14px);
    font-weight: var(--ga-weight-title, 650);
    color: var(--ga-ink-0, #eef0f4);
  }

  .media-drop-zone {
    background: var(--ga-card, #13161c);
    border: 1px dashed var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 2px);
    padding: 10px;
    text-align: center;
    margin-bottom: 8px;
    color: var(--ga-ink-1, #9aa0ac);
    font-size: var(--ga-text-control, 12px);
    transition: border-color 0.2s;
  }

  .media-drop-zone:hover {
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.24));
  }

  .source-name {
    display: block;
    color: var(--ga-ink-0, #eef0f4);
    font-weight: var(--ga-weight-control, 600);
    word-break: break-all;
  }

  .source-type {
    display: block;
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-2, #5e6571);
    margin-bottom: 8px;
  }

  /* ─── Video Timeline Controls ─────────────────────── */
  .video-controls-panel {
    margin-bottom: 12px;
    padding: 8px;
    background: var(--ga-sub, rgba(255, 255, 255, 0.04));
    border-radius: var(--ga-r-soft, 6px);
    border: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07));
  }

  .vt-playback-options { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
  .vt-playback-options .vt-speed { height: var(--ga-control-h, 26px); border-radius: var(--ga-r-hard, 5px); }
  .vt-transport {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    margin-bottom: 8px;
  }

  .vt-btn {
    background: rgba(255, 255, 255, 0.06);
    color: var(--ga-ink-1, #ccc);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    width: var(--ga-control-h, 26px);
    height: var(--ga-control-h, 26px);
    border-radius: var(--ga-r-hard, 4px);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: background 0.15s, color 0.15s;
    flex-shrink: 0;
  }
  .vt-btn:hover { border-color: var(--ga-line-3, rgba(255, 255, 255, 0.24)); color: var(--ga-ink-0, #fff); }
  .vt-btn:disabled { opacity: 0.4; cursor: wait; }

  .vt-play {
    background: var(--ga-selection-bg, #1f3170);
    border-color: var(--ga-selection-line, #5278ff);
    color: var(--ga-selection-ink, #e0e8ff);
  }
  .vt-play:hover { color: var(--ga-ink-0, #fff); border-color: var(--ga-selection-line, #5278ff); }

  .vt-time {
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-2, #888);
    font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace);
    margin-left: 4px;
    flex: 1;
    white-space: nowrap;
  }

  .vt-speed {
    background: var(--ga-slot, rgba(255, 255, 255, 0.08));
    color: var(--ga-ink-1, #aaa);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 3px);
    font-size: var(--ga-text-control, 12px);
    padding: 0 6px;
    cursor: pointer;
    flex-shrink: 0;
  }
  .vt-speed:hover { border-color: var(--ga-line-3, rgba(255, 255, 255, 0.24)); }

  /* Timeline track */
  .vt-timeline {
    position: relative;
    height: 24px;
    background: rgba(255, 255, 255, 0.06);
    border-radius: 3px;
    cursor: pointer;
    margin-bottom: 8px;
    overflow: visible;
    user-select: none;
  }

  .vt-trim-outside-left,
  .vt-trim-outside-right {
    position: absolute;
    top: 0;
    height: 100%;
    background: rgba(0, 0, 0, 0.45);
    pointer-events: none;
    z-index: 1;
  }
  .vt-trim-outside-left { left: 0; border-radius: 3px 0 0 3px; }
  .vt-trim-outside-right { right: 0; border-radius: 0 3px 3px 0; }

  .vt-trim-region {
    position: absolute;
    top: 0;
    height: 100%;
    background: color-mix(in srgb, var(--ga-selection-line, #5278ff) 15%, transparent);
    border-top: 2px solid color-mix(in srgb, var(--ga-selection-line, #5278ff) 45%, transparent);
    border-bottom: 2px solid color-mix(in srgb, var(--ga-selection-line, #5278ff) 45%, transparent);
    pointer-events: none;
    z-index: 1;
  }

  .vt-playhead {
    position: absolute;
    top: -2px;
    width: 2px;
    height: calc(100% + 4px);
    background: var(--ga-ink-0, #f2ede4);
    box-shadow: 0 0 4px rgba(0, 0, 0, 0.6);
    z-index: 3;
    pointer-events: none;
    transform: translateX(-1px);
  }

  .vt-trim-handle {
    position: absolute;
    top: 0;
    width: 8px;
    height: 100%;
    cursor: ew-resize;
    z-index: 4;
    transform: translateX(-4px);
    border-radius: 2px;
    transition: background 0.1s;
  }
  .vt-trim-handle::after {
    content: '';
    position: absolute;
    top: 25%;
    left: 50%;
    transform: translateX(-50%);
    width: 2px;
    height: 50%;
    background: color-mix(in srgb, var(--ga-selection-line, #5278ff) 75%, transparent);
    border-radius: 1px;
  }
  .vt-trim-handle:hover {
    background: color-mix(in srgb, var(--ga-selection-line, #5278ff) 25%, transparent);
  }
  .vt-trim-handle:hover::after {
    background: var(--ga-selection-line, #5278ff);
  }

  /* Mode buttons */


  .file-label {
    cursor: pointer;
  }

  /* Opt-in audio block inside the video controls panel. Amber accent so the
     one control that makes noise reads as distinct from the visual params. */
  .vt-audio-block {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07));
  }
  .vt-audio-head {
    display: grid;
    grid-template-columns: 1fr 64px;
    align-items: center;
    gap: 8px;
  }
  .vt-audio-title {
    font-size: var(--ga-text-eyebrow, 10px);
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    color: var(--ga-ink-2, #777);
  }
  .vt-audio-row {
    display: grid;
    grid-template-columns: 56px minmax(0, 1fr) 40px;
    align-items: center;
    gap: 8px;
  }
  .vt-audio-row label {
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-1, #aaa);
  }
  .vt-audio-row input[type='range'] {
    width: 100%;
    accent-color: #fbbf24;
  }
  .vt-audio-num {
    font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace);
    font-size: 11px;
    color: #fbbf24;
    text-align: right;
  }
  .vt-audio-toggle {
    height: var(--ga-control-h-sm, 22px);
    border-radius: var(--ga-r-hard, 3px);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    background: rgba(255, 255, 255, 0.05);
    color: var(--ga-ink-1, #aaa);
    font-size: var(--ga-text-meta, 11px);
    font-weight: var(--ga-weight-control, 600);
    cursor: pointer;
  }
  .vt-audio-toggle.active {
    border-color: rgba(251, 191, 36, 0.45);
    background: rgba(251, 191, 36, 0.16);
    color: #fbbf24;
  }
  .vt-audio-note {
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-2, #888);
  }

  .link {
    color: var(--ga-ink-0, #eef0f4);
    text-decoration: underline;
    text-decoration-color: var(--ga-line-3, rgba(255, 255, 255, 0.24));
    text-underline-offset: 2px;
  }

  .edit-code-link {
    background: none;
    border: none;
    padding: 0;
    margin-right: 10px;
    color: var(--ga-ink-0, #eef0f4);
    text-decoration: underline;
    text-decoration-color: var(--ga-line-3, rgba(255, 255, 255, 0.24));
    text-underline-offset: 2px;
    font: inherit;
    cursor: pointer;
  }

  .property-row.block-row label { color: #FFD96B; }
  .property-row {
    display: grid;
    grid-template-columns: 84px minmax(0, 1fr) auto;
    align-items: center;
    gap: 8px;
    min-height: var(--ga-control-h, 26px);
    margin-bottom: 6px;
  }

  .feather-row { flex-wrap: wrap; }
  .feather-sliders { width: 100%; display: flex; flex-direction: column; gap: 3px; margin-top: 4px; }
  .feather-slider { display: flex; align-items: center; gap: 4px; }
  .feather-label { width: 12px; font-size: var(--ga-text-eyebrow, 10px); font-weight: 700; color: var(--ga-ink-2, #666); text-align: center; }
  .feather-slider input[type='range'] { flex: 1; }
  .deck-actions { display: flex; gap: 6px; margin: 6px 0 10px; }
  .deck-actions .btn-small { flex: 1; }
  .btn-small { min-height: var(--ga-control-h, 26px); background: rgba(255,255,255,0.05); border: 1px solid var(--ga-line-2, rgba(255,255,255,0.12)); color: var(--ga-ink-1, #aaa); font-size: var(--ga-text-control, 12px); font-weight: var(--ga-weight-control, 600); padding: 0 10px; border-radius: var(--ga-r-hard, 3px); cursor: pointer; }
  .btn-small:hover:not(:disabled) { border-color: var(--ga-line-3, rgba(255,255,255,0.24)); color: var(--ga-ink-0, #fff); }
  .btn-small:disabled { opacity: 0.45; cursor: not-allowed; }
  .source-crop-row .btn-small { min-height: var(--ga-control-h, 26px); }
  .source-crop-edit { color: var(--ga-ink-0, #eef0f4); }
  .source-crop-reset { color: var(--ga-ink-1, #9aa0ac); }
  .source-crop-value { color: var(--ga-ink-2, #5e6571); }

  .property-row label {
    width: auto;
    color: var(--ga-ink-1, #9aa0ac);
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-body, 500);
  }

  .property-row input[type='range'] {
    flex: 1;
    background: var(--ga-slot, #050607);
  }

  .property-row select {
    flex: 1;
    height: var(--ga-control-h, 26px);
    background: transparent;
    color: var(--ga-ink-0, #eef0f4);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    padding: 0 24px 0 8px;
    border-radius: var(--ga-r-hard, 2px);
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-body, 500);
  }

  .property-row .value {
    width: 40px;
    text-align: right;
    color: var(--ga-ink-1, #9aa0ac);
    font-size: var(--ga-text-meta, 11px);
    font-family: var(--ga-font-mono, ui-monospace, monospace);
  }

  .vj-source-select {
    flex: 1;
    min-width: 0;
    max-width: 100%;
    height: var(--ga-control-h, 26px);
    background: var(--ga-slot, #1a1a1e);
    color: var(--ga-ink-0, #eee);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    padding: 0 8px;
    border-radius: var(--ga-r-hard, 4px);
    font-size: var(--ga-text-control, 12px);
  }

  .btn-reset,
  .reset-warp-btn {
    width: 100%;
    height: var(--ga-control-h, 26px);
    background: transparent;
    color: var(--ga-ink-0, #eef0f4);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    padding: 0 12px;
    border-radius: var(--ga-r-hard, 2px);
    cursor: pointer;
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
    transition: color 0.15s, border-color 0.15s, background 0.15s;
  }

  .btn-reset:hover,
  .reset-warp-btn:hover {
    background: var(--ga-card, #13161c);
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.20));
  }

  .warp-mode-buttons {
    display: flex;
    gap: 0;
    flex: 1;
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 2px);
    overflow: hidden;
  }

  .warp-mode-btn {
    flex: 1;
    background: transparent;
    color: var(--ga-ink-2, #5e6571);
    border: none;
    border-right: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    height: calc(var(--ga-control-h, 26px) - 2px);
    padding: 0 6px;
    border-radius: 0;
    cursor: pointer;
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
    transition: all 0.15s;
  }

  .warp-mode-btn:last-child {
    border-right: none;
  }

  .warp-mode-btn:hover:not(.active) {
    background: rgba(255, 255, 255, 0.04);
    color: var(--ga-ink-0, #eef0f4);
  }

  .warp-mode-btn.active {
    background: var(--ga-selection-bg, rgba(82, 120, 255, 0.16));
    color: var(--ga-selection-ink, #e0e8ff);
  }

  /* Mask Section Styles */
  .mask-section {
    margin-top: 12px;
    padding-top: 10px;
    border-top: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07));
  }

  .mask-section .property-row {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 8px;
  }

  .mask-section .property-row label {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: var(--ga-text-control, 12px);
    color: var(--ga-ink-1, #ccc);
  }

  .mask-section .property-row label input[type="checkbox"] {
    margin: 0;
  }

  .mask-point-count {
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-2, #888);
    margin-left: auto;
  }

  .mask-section .property-row input[type="range"] {
    flex: 1;
    min-width: 80px;
  }

  .mask-section .property-row .value {
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-1, #888);
    min-width: 35px;
    text-align: right;
  }

  .mask-actions {
    flex-wrap: wrap;
  }

  .mask-actions .btn-secondary {
    height: var(--ga-control-h-sm, 22px);
    background: rgba(255, 255, 255, 0.05);
    color: var(--ga-ink-0, #fff);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    padding: 0 10px;
    border-radius: var(--ga-r-hard, 4px);
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
    cursor: pointer;
  }

  .mask-actions .btn-secondary:hover:not(:disabled) {
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.24));
  }

  .mask-actions .btn-secondary:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .mask-hint {
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-2, #666);
    line-height: 1.45;
  }

  .mask-shape-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin: 6px 0 8px;
    padding: 6px;
    background: rgba(255, 255, 255, 0.03);
    border-radius: var(--ga-r-hard, 4px);
  }
  .mask-shape-row {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 6px;
    border-radius: 3px;
    background: rgba(255, 0, 255, 0.06);
    border: 1px solid rgba(255, 0, 255, 0.2);
  }
  .mask-shape-swatch {
    width: 12px; height: 12px;
    border-radius: 3px;
    background: #ff00ff;
    flex-shrink: 0;
  }
  .mask-shape-swatch.open {
    background: transparent;
    border: 1.5px dashed #ff00ff;
  }
  .mask-shape-label {
    flex: 1;
    font-size: var(--ga-text-control, 12px);
    color: var(--ga-ink-0, #ddd);
  }
  .mask-shape-meta {
    color: var(--ga-ink-2, #888);
    font-size: var(--ga-text-meta, 11px);
  }
  .mask-shape-meta em {
    color: #ffd400;
    font-style: normal;
    font-weight: 600;
  }
  .mask-shape-delete {
    background: transparent;
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    color: var(--ga-ink-1, #aaa);
    width: 22px; height: 22px;
    border-radius: var(--ga-r-hard, 3px);
    font-size: 14px;
    line-height: 1;
    cursor: pointer;
    display: flex; align-items: center; justify-content: center;
  }
  .mask-shape-delete:hover {
    background: color-mix(in srgb, var(--ga-rec, #ff4438) 12%, transparent);
    border-color: color-mix(in srgb, var(--ga-rec, #ff4438) 50%, transparent);
    color: var(--ga-rec, #ff4438);
  }

  /* Per-shape edit button, same footprint as delete. */
  .mask-shape-edit {
    background: transparent;
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    color: var(--ga-ink-1, #aaa);
    width: 22px; height: 22px;
    border-radius: var(--ga-r-hard, 3px);
    cursor: pointer;
    display: flex; align-items: center; justify-content: center;
    margin-right: 4px;
  }
  .mask-shape-edit:hover {
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.24));
    color: var(--ga-ink-0, #eef0f4);
  }

  .mask-done {
    margin-top: 8px;
  }

  /* Shown while a mask or paint mode is on: the active-state colours. */
  .mask-done-btn {
    width: 100%;
    height: var(--ga-control-h, 26px);
    padding: 0 12px;
    background: var(--ga-selection-bg, #1f3170);
    border: 1px solid var(--ga-selection-line, #5278ff);
    border-radius: var(--ga-r-hard, 4px);
    color: var(--ga-selection-ink, #e0e8ff);
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .mask-done-btn:hover {
    color: var(--ga-ink-0, #fff);
  }

  .paint-arm {
    flex: 1;
    width: auto;
  }

  .paint-mode-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }

  /* Shape Mask Section Styles */
  .shape-mask-section {
    margin-top: 12px;
    padding-top: 10px;
    border-top: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07));
  }

  .shape-mask-section .property-row {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 8px;
  }

  .shape-mask-section .property-row label {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: var(--ga-text-control, 12px);
    color: var(--ga-ink-1, #ccc);
    min-width: 70px;
  }

  .shape-mask-section .property-row label input[type="checkbox"] {
    margin: 0;
  }

  .shape-icon-row {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 6px;
    flex: 1;
  }

  .shape-icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: transparent;
    color: var(--ga-ink-1, #9aa0a6);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 4px);
    height: var(--ga-control-h, 26px);
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .shape-icon-btn:hover:not(.active) {
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.24));
    color: var(--ga-ink-0, #eef0f4);
  }

  .shape-icon-btn.active {
    border-color: var(--ga-selection-line, #5278ff);
    color: var(--ga-selection-ink, #e0e8ff);
    background: var(--ga-selection-bg, rgba(82, 120, 255, 0.16));
  }

  .shape-mask-section .property-row select {
    flex: 1;
    height: var(--ga-control-h, 26px);
    background: var(--ga-slot, #1a1a1e);
    color: var(--ga-ink-0, #fff);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 4px);
    padding: 0 8px;
    font-size: var(--ga-text-control, 12px);
  }

  .shape-mask-section .property-row input[type="range"] {
    flex: 1;
    min-width: 80px;
  }

  .shape-mask-section .property-row .value {
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-1, #888);
    min-width: 35px;
    text-align: right;
  }

  .shape-mask-section .shape-help {
    align-items: flex-start;
    margin-top: 2px;
  }

  .shape-mask-section .shape-help span {
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-2, #9aa0a6);
    line-height: 1.35;
  }

  .shape-mask-section .btn-secondary {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: var(--ga-control-h, 26px);
    background: rgba(255, 255, 255, 0.05);
    color: var(--ga-ink-0, #fff);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    padding: 0 10px;
    border-radius: var(--ga-r-hard, 4px);
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
    cursor: pointer;
  }

  .shape-mask-section .btn-secondary:hover {
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.24));
  }

  .add-effect-btn {
    height: var(--ga-control-h-sm, 22px);
    background: rgba(255, 255, 255, 0.05);
    color: var(--ga-ink-0, #eef0f4);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    padding: 0 10px;
    border-radius: var(--ga-r-hard, 4px);
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
    cursor: pointer;
    transition: border-color 0.15s;
  }

  .add-effect-btn:hover {
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.24));
  }

  .effect-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .effect-item {
    background: rgba(255, 255, 255, 0.04);
    border-radius: var(--ga-r-hard, 4px);
    overflow: hidden;
    transition: all 0.15s;
  }

  .effect-item.disabled {
    opacity: 0.5;
  }

  .effect-item.dragging {
    opacity: 0.5;
    background: rgba(255, 255, 255, 0.08);
  }

  .effect-item.drag-over {
    border-top: 2px solid var(--ga-selection-line, #5278ff);
    margin-top: -2px;
  }

  .effect-header {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 2px 6px;
    min-height: var(--ga-control-h, 26px);
    cursor: grab;
  }

  .effect-header:active {
    cursor: grabbing;
  }

  .effect-drag-handle {
    cursor: grab;
    color: var(--ga-ink-3, #555);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 2px;
    flex-shrink: 0;
  }

  .effect-drag-handle:hover {
    color: var(--ga-ink-1, #888);
  }

  .effect-item.dragging .effect-drag-handle {
    cursor: grabbing;
  }

  .effect-header input[type="checkbox"] {
    accent-color: var(--ga-selection-line, #5278ff);
    cursor: pointer;
    flex-shrink: 0;
  }

  .effect-name {
    flex: 1;
    background: none;
    border: none;
    color: var(--ga-ink-0, #ddd);
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
    cursor: pointer;
    text-align: left;
    padding: 4px 0;
  }

  .effect-name:hover {
    color: var(--ga-ink-0, #fff);
    text-decoration: underline;
    text-decoration-color: var(--ga-line-3, rgba(255, 255, 255, 0.24));
    text-underline-offset: 3px;
  }

  .effect-delete {
    background: none;
    border: none;
    color: var(--ga-rec, #ff4444);
    font-size: 14px;
    cursor: pointer;
    padding: 2px 4px;
    opacity: 0.6;
    flex-shrink: 0;
  }

  .effect-delete:hover {
    opacity: 1;
  }

  /* ↺ Reset-to-defaults button. Tonal-match with the delete button
     (same size + cursor + padding) but in a friendly cyan instead
     of warning red — it's a recoverable action and the eye should
     read it as different from "destroy this". */
  .effect-reset {
    background: none;
    border: none;
    color: var(--ga-ink-1, #9aa0ac);
    font-size: 14px;
    line-height: 1;
    cursor: pointer;
    padding: 2px 4px;
    opacity: 0.55;
    flex-shrink: 0;
  }
  .effect-reset:hover {
    opacity: 1;
  }

  .effect-params {
    padding: 8px;
    background: rgba(255, 255, 255, 0.03);
    border-top: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07));
  }

  .effect-mix-row {
    display: flex;
    gap: 8px;
    margin-bottom: 8px;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07));
  }

  .effect-opacity-ctrl {
    display: flex;
    align-items: center;
    gap: 4px;
    flex: 1;
  }

  .effect-opacity-ctrl label,
  .effect-blend-ctrl label,
  .effect-opacity-ctrl .param-label,
  .effect-blend-ctrl .param-label {
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-1, #888);
    white-space: nowrap;
    min-width: 38px;
  }

  .effect-opacity-ctrl input[type="range"] {
    flex: 1;
    min-width: 50px;
  }

  .effect-blend-ctrl {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .effect-blend-ctrl select {
    height: var(--ga-control-h-sm, 22px);
    background: var(--ga-slot, #1a1a1e);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    color: var(--ga-ink-0, #ccc);
    font-size: var(--ga-text-meta, 11px);
    padding: 0 4px;
    border-radius: var(--ga-r-hard, 3px);
    max-width: 90px;
  }

  .param-row {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 6px;
  }

  .param-row:last-child {
    margin-bottom: 0;
  }

  .param-row label,
  .param-row .param-label {
    width: 70px;
    font-size: var(--ga-text-control, 12px);
    color: var(--ga-ink-1, #888);
    flex-shrink: 0;
  }

  .param-row input[type="range"] {
    flex: 1;
    accent-color: var(--ga-selection-line, #5278ff);
    height: 4px;
  }

  .param-row select {
    flex: 1;
    height: var(--ga-control-h, 26px);
    background: var(--ga-slot, #1a1a1e);
    color: var(--ga-ink-0, #eee);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    padding: 0 6px;
    border-radius: var(--ga-r-hard, 3px);
    font-size: var(--ga-text-control, 12px);
  }

  .param-value {
    width: 40px;
    text-align: right;
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-1, #666);
    flex-shrink: 0;
  }

  .param-info {
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-2, #666);
    padding: 4px 0;
  }

  .macro-hint {
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-2, #555);
    padding: 2px 6px 6px;
  }

  .no-effects {
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-2, #666);
    text-align: center;
    padding: 10px;
    background: rgba(255, 255, 255, 0.03);
    border-radius: var(--ga-r-hard, 4px);
  }

  /* Add layer dropdown menu */
  .add-layer-wrapper {
    position: relative;
  }

  .add-layer-backdrop {
    position: fixed;
    inset: 0;
    z-index: 9998;
  }
  .add-layer-menu {
    position: fixed;
    z-index: 9999;
    background: var(--ga-raise, #1a1a1e);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-soft, 6px);
    padding: 4px 0;
    min-width: 170px;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5);
    max-height: calc(100vh - 80px);
    overflow-y: auto;
  }

  .add-layer-menu button {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 7px 12px;
    background: none;
    border: none;
    color: var(--ga-ink-0, #eee);
    font-size: var(--ga-text-body, 13px);
    font-weight: var(--ga-weight-body, 500);
    cursor: pointer;
    text-align: left;
    transition: background 0.15s;
  }

  .add-layer-menu button:hover {
    background: rgba(255, 255, 255, 0.06);
  }

  .add-layer-menu button:disabled,
  .add-layer-menu button.native-pending {
    cursor: not-allowed;
    color: rgba(238, 240, 244, 0.42);
    background: rgba(255, 170, 64, 0.035);
  }

  .add-layer-menu button:disabled:hover,
  .add-layer-menu button.native-pending:hover {
    background: rgba(255, 170, 64, 0.045);
  }

  .add-layer-menu button svg {
    color: var(--ga-icon, #5278ff);
  }

  .add-layer-menu button:disabled svg,
  .add-layer-menu button.native-pending svg {
    color: rgba(255, 184, 95, 0.55);
  }

  /* Lines layer thumbnail */
  .lines-thumb,
  .shader-thumb {
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--ga-icon, #5278ff);
  }

  .lines-hint {
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-2, #5e6571);
  }

  .color-thumb {
    width: 100%;
    height: 100%;
    border-radius: 3px;
  }

  /* Plugin (integrated effect) thumbnail — centers the PluginIcon SVG */
  .plugin-thumb {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 3px;
    background: var(--ga-slot, #0e0e10);
  }

  /* Color layer controls */
  .color-controls {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 4px 0 8px;
  }

  .color-preview-large {
    width: 100%;
    height: 48px;
    border-radius: var(--ga-r-tile, 6px);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
  }

  .color-slider-group {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .color-slider-group label {
    display: flex;
    justify-content: space-between;
    font-size: var(--ga-text-control, 12px);
    color: var(--ga-ink-1, #888);
  }

  .color-slider-group input[type="range"] {
    width: 100%;
    height: 8px;
    border-radius: 4px;
    background: rgba(255, 255, 255, 0.04);
    cursor: pointer;
    -webkit-appearance: none;
    appearance: none;
  }

  .color-slider-group input[type="range"]::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: #fff;
    border: 2px solid var(--ga-selection-line, #5278ff);
    cursor: pointer;
  }

  /* Hue slider with rainbow gradient */
  .hue-slider {
    background: linear-gradient(to right,
      hsl(0, 100%, 50%),
      hsl(60, 100%, 50%),
      hsl(120, 100%, 50%),
      hsl(180, 100%, 50%),
      hsl(240, 100%, 50%),
      hsl(300, 100%, 50%),
      hsl(360, 100%, 50%)
    ) !important;
  }

  /* Elements section for lines layers */
  .elements-section {
    margin-bottom: 12px;
  }

  .elements-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 8px;
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
    color: var(--ga-ink-1, #888);
  }

  .element-list {
    display: flex;
    flex-direction: column;
    gap: 3px;
    max-height: 150px;
    overflow-y: auto;
  }

  .element-item {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 8px;
    background: var(--ga-sub, #1a1a1e);
    border: 1px solid transparent;
    border-radius: var(--ga-r-hard, 4px);
    cursor: pointer;
    transition: all 0.15s;
  }

  .element-item:hover {
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.24));
  }

  .element-item.selected {
    background: var(--ga-selection-bg, rgba(82, 120, 255, 0.16));
    border: 1px solid var(--ga-selection-line, #5278ff);
  }

  .element-icon {
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--ga-ink-1, #9aa0ac);
    flex-shrink: 0;
  }

  .element-name {
    flex: 1;
    font-size: var(--ga-text-control, 12px);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .element-delete {
    background: none;
    border: none;
    color: var(--ga-rec, #ff4444);
    font-size: 13px;
    cursor: pointer;
    padding: 2px 4px;
    opacity: 0.6;
    flex-shrink: 0;
  }

  .element-delete:hover {
    opacity: 1;
  }

  .no-elements {
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-2, #666);
    text-align: center;
    padding: 12px 8px;
    background: rgba(255, 255, 255, 0.03);
    border-radius: var(--ga-r-hard, 4px);
  }

  .svg-info {
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-2, #888);
    text-align: center;
    padding: 12px 8px;
    background: rgba(255, 255, 255, 0.03);
    border-radius: var(--ga-r-hard, 4px);
  }

  .orientation-controls {
    display: flex;
    gap: 6px;
    padding: 0;
    align-items: center;
    border-bottom: none;
    margin-bottom: 6px;
  }

  .orient-label {
    flex: 0 0 76px;
    font-size: var(--ga-text-control, 12px);
    color: var(--ga-ink-1, #9aa0ac);
    margin-right: 0;
    text-transform: none;
    letter-spacing: 0;
    font-weight: var(--ga-weight-body, 500);
  }

  .orient-btn {
    width: var(--ga-control-h, 26px);
    height: var(--ga-control-h, 26px);
    display: flex;
    align-items: center;
    justify-content: center;
    background: transparent;
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 2px);
    color: var(--ga-ink-2, #8b93a2);
    cursor: pointer;
    padding: 0;
    transition: all 0.15s;
  }

  .orient-btn:hover:not(.active) {
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.24));
    color: var(--ga-ink-0, #eef0f4);
  }

  .orient-btn.active {
    background: var(--ga-selection-bg, rgba(82, 120, 255, 0.16));
    border-color: var(--ga-selection-line, #5278ff);
    color: var(--ga-selection-ink, #e0e8ff);
  }

  .splat-info, .model3d-info {
    padding: 8px;
    background: rgba(255, 255, 255, 0.03);
    border-radius: var(--ga-r-hard, 4px);
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-1, #aaa);
  }
  .splat-info .file-loaded-info, .model3d-info .file-loaded-info {
    color: var(--ga-live, #46d18a);
  }
  .splat-info .no-file-info, .model3d-info .no-file-info {
    color: var(--ga-ink-2, #888);
  }

  .screen-layer-config {
    padding: 8px;
    background: rgba(255, 255, 255, 0.03);
    border-radius: var(--ga-r-hard, 4px);
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .screen-label {
    font-size: var(--ga-text-control, 12px);
    color: var(--ga-ink-1, #888);
    white-space: nowrap;
  }

  .screen-vj-select {
    flex: 1;
    height: var(--ga-control-h, 26px);
    padding: 0 8px;
    background: var(--ga-slot, #1a1a1e);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 4px);
    color: var(--ga-ink-0, #ddd);
    font-size: var(--ga-text-control, 12px);
  }

  .flip-controls {
    display: flex;
    gap: 8px;
    margin-top: 10px;
    justify-content: center;
  }

  .flip-btn {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 0 12px;
    height: var(--ga-control-h, 26px);
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 4px);
    color: var(--ga-ink-1, #aaa);
    font-size: var(--ga-text-control, 12px);
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .flip-btn:hover {
    color: var(--ga-ink-0, #fff);
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.24));
  }

  .flip-btn.active {
    background: var(--ga-selection-bg, #1f3170);
    color: var(--ga-selection-ink, #e0e8ff);
    border-color: var(--ga-selection-line, #5278ff);
  }

  .flip-btn svg {
    width: 14px;
    height: 14px;
  }

  /* Mapping inspector: consistent density, full-width actions, quiet surfaces. */
  .media-properties { font-size: var(--ga-text-control, 12px); line-height: 1.4; min-width: 0; }
  /* Section labels in the inspector: the eyebrow style. */
  .inspector-section-title { font-size: var(--ga-text-eyebrow, 10px); font-weight: 700; letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    text-transform: uppercase; color: var(--ga-ink-2, #8b93a2); margin: 12px 0 8px;
    padding-top: 10px; border-top: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07)); }
  .video-controls-panel .inspector-section-title,
  .mask-section .inspector-section-title,
  .shape-mask-section .inspector-section-title { border: 0; padding: 0; margin: 0 0 8px; }
  .media-properties .property-row { grid-template-columns: 76px minmax(0, 1fr) auto; gap: 6px; margin-bottom: 6px; min-width: 0; }
  .media-properties .property-row > :not(label) { min-width: 0; }
  .media-properties .property-row label { font-size: var(--ga-text-control, 12px); font-weight: var(--ga-weight-body, 500); }
  .media-properties .property-row select { width: 100%; font-size: var(--ga-text-control, 12px); height: var(--ga-control-h, 26px); padding-left: 8px; border-radius: var(--ga-r-hard, 5px); }
  .media-properties .property-row input[type='range'] { width: 100%; min-width: 0; }
  .media-properties .property-row .value { font-size: var(--ga-text-meta, 11px); font-variant-numeric: tabular-nums; }
  .media-properties .property-row.inspector-actions { display: flex; flex-wrap: wrap; gap: 6px; }
  .media-properties .inspector-actions button { width: auto; flex: 1 1 auto; white-space: nowrap; }
  .media-properties .btn-reset, .media-properties .btn-secondary,
  .media-properties .btn-small, .media-properties .warp-mode-btn { font-size: var(--ga-text-control, 12px); font-weight: var(--ga-weight-control, 600); min-height: var(--ga-control-h, 26px); height: auto; padding: 4px 8px; border-radius: var(--ga-r-hard, 5px); line-height: 1.3; }
  .media-properties .warp-mode-buttons { border-radius: var(--ga-r-hard, 5px); }
  .media-properties .warp-mode-btn { border-radius: 0; min-height: calc(var(--ga-control-h, 26px) - 2px); padding: 3px 8px; }
  .media-properties .shape-icon-row { grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 4px; }
  .media-properties .shape-icon-btn { height: var(--ga-control-h, 26px); padding: 0; border-radius: var(--ga-r-hard, 5px); }
  .media-properties .shape-icon-btn.active, .media-properties .warp-mode-btn.active,
  .media-properties .vt-audio-toggle.active { color: var(--ga-selection-ink, #e0e8ff);
    background: var(--ga-selection-bg, var(--ga-blue-700)); border-color: var(--ga-selection-line, var(--ga-blue-500)); }
  .media-properties .mask-section, .media-properties .shape-mask-section { margin-top: 12px; padding-top: 10px; }
  .media-properties .mask-section .property-row label { white-space: nowrap; flex-shrink: 0; }
  .media-properties .mask-point-count { font-size: var(--ga-text-meta, 11px); text-align: right; }
  .media-properties .mask-hint { font-size: var(--ga-text-meta, 11px); font-style: normal; line-height: 1.5; }
  .media-properties .media-drop-zone { border-radius: var(--ga-r-hard, 5px); padding: 8px; }
  .media-properties .source-name { font-size: var(--ga-text-control, 12px); font-weight: var(--ga-weight-control, 600); color: var(--ga-ink-0, #eef0f4); overflow-wrap: anywhere; }
  .media-properties .video-controls-panel { padding: 8px; }
  .media-properties .vt-time { font-size: var(--ga-text-meta, 11px); font-variant-numeric: tabular-nums; margin-left: auto; }
  .media-properties .vt-audio-num { color: var(--ga-ink-1, #9aa0ac); }
  .media-properties button:focus-visible, .media-properties select:focus-visible { outline: 2px solid var(--ga-focus, var(--ga-blue-300)); outline-offset: 2px; }
  .corner-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 10px; margin: 6px 0 8px; }
  .corner-cell { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
  .corner-name { font-size: var(--ga-text-meta, 11px); color: var(--ga-ink-1, #9aa0ac); }
  .corner-pair { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; }
  /* The input is the field (the app theme draws every number box); the
     X / Y letter sits inside its left edge. */
  .corner-field { position: relative; display: block; min-width: 0; }
  .corner-axis {
    position: absolute; left: 7px; top: 50%; transform: translateY(-50%);
    font-size: 10px; font-weight: 600; color: var(--ga-ink-2, #5e6571); pointer-events: none;
  }
  .media-properties .corner-field input[type='number'], .media-properties .corner-field input {
    width: 100%; min-width: 0; height: var(--ga-control-h, 26px);
    padding: 0 7px 0 20px; text-align: right;
    font-size: var(--ga-text-control, 12px); font-variant-numeric: tabular-nums;
    appearance: textfield; -moz-appearance: textfield;
  }
  .corner-field input::-webkit-outer-spin-button,
  .corner-field input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
  .corner-actions { display: flex; gap: 8px; margin-bottom: 6px; }
  .corner-actions .warp-mode-buttons { flex: none; }
  .corner-actions .corner-clipboard { flex: 1; }
  .corner-actions .warp-mode-btn { white-space: nowrap; padding: 3px 12px; }
  .corner-actions .warp-mode-btn:disabled { opacity: 0.4; cursor: default; }
  .mesh-edit-hint { margin: 2px 0 6px; font-size: 11px; line-height: 1.4; color: var(--ga-ink2, #8a8f99); }
</style>
