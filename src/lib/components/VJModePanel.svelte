<script lang="ts">
  import PreviewMonitorControl from './PreviewMonitorControl.svelte';
  import OutputsButton from './OutputsButton.svelte';
  import MusicMotionControl from './MusicMotionControl.svelte';
  import MusicMotionMark from './MusicMotionMark.svelte';
  import { isMusicMotionInput, shaderIsMusicMotionReady } from '../audio/musicMotion';
  import VJGroups from './VJGroups.svelte';
  import VJFluxPanel from './VJFluxPanel.svelte';
  import StageFxChaseControls from './StageFxChaseControls.svelte';
  import LooksGallery from './LooksGallery.svelte';
  import ShowUnderneathBanner from './show/ShowUnderneathBanner.svelte';
  import LooksIcon from './LooksIcon.svelte';
  import { videoBeatFit } from '../media/videoBeatFit';
  import { launchClock, TEMPO_NUDGE_AMOUNT } from '../stores/launchClock';
  import { abletonLink } from '../sync/abletonLink';
  // The Timeline's A/V phrases: a strip of pads under the decks once the
  // Timeline has sections (active or parked behind the Show tab).
  const timelineDocSlice = showSlice('doc');
  const timelineSectionsSlice = showSlice('sections');
  $: timelineHasSections = ($timelineDocSlice === 'timeline' ? $timelineSectionsSlice : ($parkedShowDoc.sections ?? [])).length > 0;
  $: fitTempo = $abletonLink.enabled && $abletonLink.peers > 0 ? $abletonLink.tempo : ($audioManualBpm || $audioBpm || 120) * (1 + $launchClock.nudge * TEMPO_NUDGE_AMOUNT);
  import VJAudioOutput from './VJAudioOutput.svelte';
  import ShowSoundtrackBar from './ShowSoundtrackBar.svelte';
  import VideoPlaybackDirection from './VideoPlaybackDirection.svelte';
  import VideoPlaybackModes from './VideoPlaybackModes.svelte';
  import { nativeVideoLaunchTime, nativeVideoTransportSnapshot } from '../media/nativeTransport';
  import { nativeEffectChainWarning } from '../renderer/nativeEffectChainPolicy';
  import { createNativeVideoScrubber } from '../renderer/nativeVideoScrubber';
  // VJ Mode Panel - Layers/Columns Grid
  // Uses vjClipLauncher store for state management

  import { onMount, onDestroy, tick } from 'svelte';
  import { isMac, isDesktopApp, getTextureShareLabel, invoke } from '$lib/bridge';
  import { jsAnimationFromHtml } from '../renderer/jsAnimationPage';
  import { nativePreviewClaim, nativePreviewHostEl } from '../stores/nativePreviewHost';
  import { acquireNativeCompositeMirror, type CompositeMirrorHandle } from '../sync/nativeCompositeMirror';
  import { startNativeDeckMonitorMirror, type DeckMonitorMirrorHandle } from '../sync/nativeDeckMonitorMirror';
  import { getNativeRendererCapabilities } from '$lib/api/native-renderer';
  import { getNdiBridge } from '$lib/bridge';
  import { get } from 'svelte/store';
  import { prepareVideoImport } from '../video/videoImport';
  import { AUDIO_FILE_HINT, mediaFileKind, VIDEO_FILE_ACCEPT } from '../media/mediaFileKind';
  import { mediaLibrary, type MediaItem } from '../stores/media';
  import { vjClipLauncher, vjCrossfader, vjSlice, MAX_VJ_COLUMNS, type VJClip, type VJBlock, type VJDeck } from '../stores/vjClipLauncher';
  import { isPhoneFeedUri, phoneFeedCellNotice, phoneFeedClip, phoneFeedKeyFromUri, phoneFeedSummaries, phoneFeeds, type PhoneFeedKey } from '../mobile/phoneFeeds';
  import { liveOutput, toggleOutputFullscreen, openOutputDisplayMenu } from '../stores/liveOutput';
  import { probeHasAudioTrack } from '../audio/clipAudioBus';
  import { vjLayerSequencer } from '../stores/vjLayerSequencer';
  import { keyframeTrayOpen } from '../stores/keyframeTimeline';
  import { workspace } from '../stores/workspace';
  import { vjStageEdit } from '../stores/vjStageEdit';
  import { project, stagePresets, compositions, activeCompositionId } from '../stores/layers';
  import { slideShowing } from '../show/deckBridge';
  import { STAGE_EFFECT_CATALOG, getEffectDef } from '../stores/stageEffects';
  import { surfaceStore, activeSurface } from '../stores/surface';
  import { synthVisionStore } from '../stores/synthVision';
  import { liveSourceIdsInUse } from '../vj/liveSourcesInUse';
  import type { StageEffectType, IntegratedEffectType, IntegratedEffectSource, MediaSource } from '../types';

  // Stage Effects tab UX state — which effect type the user has
  // chosen in the "Add" picker. Defaults to the first catalog entry.
  let stageAddType: StageEffectType = STAGE_EFFECT_CATALOG[0].type;
  import { globalStagePresets } from '../stores/globalPresets';
  import { parseISF, getInputDefault } from '../isf/parser';
  import { generateCachedThumbnail as generateShaderThumbnail } from '../isf/thumbnail';
  import type { BlendMode, Effect, EffectType, ISFInputDef, JSAnimationSource, SplatContent, Model3DContent, Model3DFormat, SplatAnimationType, SplatDisplacementType, Model3DAnimationType, Model3DDeformationType, Model3DMaterialType, Model3DWireframeMode, Model3DLightingPreset } from '../types';
  import { BLEND_MODE_ORDER, blendModeLabel, generateUUID, createDefaultSplatContent, createDefaultModel3DContent, createDefaultGPULayerContent, createDefaultTextContent, createDefaultSVGContent } from '../types';
  import { audioStore, audioBpm, audioManualBpm } from '../stores/audio';
  import { createDurableAssetRefFromFile, createAssetRefFromGeneratedBlob, pathToFileUrl } from '../storage/assetRegistry';
  import ClipPreviewPanel from './ClipPreviewPanel.svelte';
  import { markUserInteracting } from '../midi/midiRouter';
  import { liveParamsTick, liveDeckValue } from '../audio/liveParams';
  import { modulationStore, modulationEngine, setParamModSource, hasModRange, rangeWithRestAt, setCrossfaderModSource, updateParamMod, registerParamRanges, getModulatedValue, setBaseValue, clearBaseValues, clearModulatedValues, modKeyShader, MOD_KEY_XFADE_VALUE, type ModSource, type ParamModulation } from '../audio/modulation';
  import ModTray, { modSourceLabel } from './ModTray.svelte';
  import { defaultAutoFor } from '../audio/autoEngine';
  import { CrossfaderAutoPlayer } from '../audio/crossfaderAuto';
  import type { AutoConfig } from '../types';
  import { performanceStore } from '../audio/performanceEngine';
  import type { ISFInput } from '../isf/parser';
  import { getPluginByEffectType, getAllPlugins } from '../plugins/registry';
  import PluginIcon from './PluginIcon.svelte';
  import PluginLayerPanel from './PluginLayerPanel.svelte';
  import MediaTray from './MediaTray.svelte';
  import VJClipTransform from './VJClipTransform.svelte';
  import VJTempoControls from './VJTempoControls.svelte';
  import VJClipLaunchOptions from './VJClipLaunchOptions.svelte';
  import VJLayerSettings from './VJLayerSettings.svelte';
  import VJTransitionControls from './VJTransitionControls.svelte';
  import AIShaderGenerator from './AIShaderGenerator.svelte';
  import AIVideoGenerator from './AIVideoGenerator.svelte';
  import { shaderLibrary } from '../stores/shaderLibrary';
  import { videoLibrary } from '../stores/videoLibrary';
  import { NATIVE_ENGINE_ONLY, settings } from '../stores/settings';
  import { stageRenderSize, screensActive } from '../outputs/stageRenderSize';
  import { previewAspect } from '../outputs/previewAspect';
  import { vjFluxWidth } from '../stores/vjFluxWidth';
  import { startRecording as startRec, formatRecordingDuration, type RecorderHandle } from '../recording/recorder';
  import RecordingSourcePicker from './RecordingSourcePicker.svelte';
  import { showLoading } from '../stores/loading';
  import { showToast } from '../stores/errorToast';
  import { missingClipFiles, checkClipFiles, searchFolderForFiles, chooseReplacementFile, findFilesBeside, noteMediaRelinked } from '../stores/missingMedia';
  import { clipFilePath, clipFilePaths, fileNameOf, matchFoundFiles } from '../vj/clipFiles';
  import VideoDecodeBadge from './VideoDecodeBadge.svelte';
  import { checkVideoDecodes, decodeBadge, videoDecodeHealth } from '../video/videoDecodeHealth';
  import { convertForSmoothPlayback } from '../video/playbackConversionFlow';
  import { listScreenCaptureSources, screenCaptureSourcePickerAvailable, type ScreenCaptureSource } from '$lib/capture/screenSources';
  import SynthVision from './SynthVision.svelte';
  import VJAudioBar from './VJAudioBar.svelte';
  import AudioInputPicker from './AudioInputPicker.svelte';
  import AudioMeterPanel from './AudioMeterPanel.svelte';
  import MacroKnobBar from './MacroKnobBar.svelte';
  import SnapshotBank from './SnapshotBank.svelte';
  import AbletonBridgePanel from './ableton/AbletonBridgePanel.svelte';
  import PhrasePads from './show/PhrasePads.svelte';
  import { parkedShowDoc } from '../stores/showTimeline';
  import { showSlice } from './show/timeline/timelineSlices';
  import AbletonCountdown from './ableton/AbletonCountdown.svelte';
  import { abletonConnected } from '../ableton/abletonBridge';
  import VJLayerSequencer from './VJLayerSequencer.svelte';
  import { addonAccess, offerAddon, type AddonProductId } from '../addons/addonAccess';
  import AddonLock from './addons/AddonLock.svelte';
  import AudioLabIcon from './AudioLabIcon.svelte';
  import VJMusicStudio from './music/VJMusicStudio.svelte';
  import StudioDeckStrip from './music/StudioDeckStrip.svelte';
  import StudioView from './music/StudioView.svelte';
  import { musicStudio } from '../music/musicStudioStore';
  import { isNoteDrivenInput } from '../music/noteVisuals';
  import { isVoiceDrivenInput } from '../music/visualVoices';
  // VJAudioBar import retained for fallback / type compatibility but the
  // standalone strip below the header was dropped — its contents are now
  // inline in the header (single source of truth, no second tap/tempo row).
  void VJAudioBar;
  import { applyPresetToEffect, getEffectPresets, getNumericEffectParams, effectParamLabels } from '../effects/effectUX';
  import { EFFECT_CATALOG } from '../effects/effectCatalog';
  import { EFFECT_PARAM_DEFS } from '../effects/effectParamDefs';
  import { isNativeSelectableEffect } from '../renderer/nativeEffectCoverage';
  import EffectParamRow from './EffectParamRow.svelte';
  import CubeLutControls from './CubeLutControls.svelte';
  // Tier-related imports removed — recording / Particles3D always available.
  import { getDefaultEffectParams as getRendererDefaultEffectParams } from '../renderer/effects';
  import EffectPickerModal from './EffectPickerModal.svelte';
  import EffectChainPresets from './EffectChainPresets.svelte';
  import SplatPanel from './SplatPanel.svelte';
  import Model3DPanel from './Model3DPanel.svelte';
  import VJGPUClipPanel from './VJGPUClipPanel.svelte';
  import VJTextClipPanel from './VJTextClipPanel.svelte';
  import VJSVGClipPanel from './VJSVGClipPanel.svelte';
  import { isUsableSvgSource } from '../svg/svgSourceCheck';
  import LEDFXPanel from './LEDFXPanel.svelte';
  import { getShaderDef } from '../renderer/gpuShaderCatalog';
  // Same build-time JS animation catalog used by mapping-mode MediaTray.
  // @ts-expect-error virtual module supplied by vite plugin
  import bundledThreeJSItems from 'virtual:threejs-bundles';

  // File menu callback (wired by parent App.svelte)
  export let onFileAction: ((action: 'new' | 'open' | 'save' | 'saveAs' | 'importPresets' | 'undo' | 'redo') => void) | null = null;
  let vjFileMenuOpen = false;
  function vjFileAction(action: 'new' | 'open' | 'save' | 'saveAs' | 'importPresets' | 'undo' | 'redo') {
    vjFileMenuOpen = false;
    onFileAction?.(action);
  }

  // VJ Plugins tab — mirrors the mapping-mode Media Library plugin set
  // (the shared plugin registry) so the two stay identical. Each card is
  // draggable: drop onto a clip slot to spawn an effect clip (the drop
  // handler seeds defaults from the manifest via getPluginByEffectType).
  // Point Cloud + 3D Model are VJ content types the registry doesn't
  // cover, appended at the end with their own inline icons.
  type VJPluginCard = {
    id: string;
    name: string;
    description: string;
    tier: string;
    clipType: 'effect' | 'splat' | 'model3d' | 'gpu' | 'text' | 'synthvision';
    effectType?: IntegratedEffectType;
    inlineIcon?: 'splat' | 'model3d' | 'gpu' | 'text' | 'synthvision';
    /** A paid add-on: locked until this computer has a licence or trial. */
    addon?: AddonProductId;
  };

  const vjPluginCards: VJPluginCard[] = [
    { id: 'gpu-shader', name: 'GPU Shader', description: 'GPU visual instruments and particle shaders', tier: 'free', clipType: 'gpu', inlineIcon: 'gpu' },
    { id: 'text-creator', name: 'Text Creator', description: 'Live typography, animation, glow, and 3D text', tier: 'free', clipType: 'text', inlineIcon: 'text' },
    ...getAllPlugins().map((p): VJPluginCard => ({
      id: p.id,
      name: p.name,
      description: p.description,
      tier: p.tier,
      clipType: 'effect',
      effectType: p.effectType,
      addon: p.addon,
    })),
    { id: 'performer', name: 'Performer', description: 'Keyboard-launched worlds, shaders and clips', tier: 'free', clipType: 'synthvision', inlineIcon: 'synthvision' },
    { id: 'pointcloud', name: 'Point Cloud', description: 'PLY point cloud / splat', tier: 'free', clipType: 'splat', inlineIcon: 'splat' },
    { id: 'model3d', name: '3D Model', description: 'GLTF/OBJ/FBX models', tier: 'free', clipType: 'model3d', inlineIcon: 'model3d' },
  ];

  // Performer panel state
  let showPerformer = false;
  let performerStarted = false; // Once started, keeps running in background

  // Media tray collapse state
  let mediaTrayCollapsed = false;

  // Effects tab: Composition / Layer / Clip / Stage.
  // Stage is the new tab — manages procedural per-slice stage effects
  // (radial pulse, sweep, chase, strobe, beat-pulse, …) that modulate
  // the bound mapping layers created by Apply Stage. Always available;
  // the only way to activate stage effects.
  let effectsTab: 'composition' | 'layer' | 'clip' | 'stage' | 'led' = 'layer';

  // Effect types available
  const effectTypes: { value: EffectType; label: string }[] =
    EFFECT_CATALOG.map((e) => ({ value: e.type, label: e.label }));

  // Expanded effect param
  let expandedEffectId: string | null = null;
  let showEffectPicker = false;
  let vjPresetSelection: Record<string, string> = {};
  let vjMacro1 = 0.5;
  let vjMacro2 = 0.5;
  let vjMacroBindings: Record<string, { m1?: string; m2?: string }> = {};

  let stageSaveScope: 'project' | 'global' = 'project';

  async function openLiveStageEditor() {
    if (!$project.layers.some(layer => layer.type === 'screen')) {
      if ($activeSurface?.slices.length) {
        await surfaceStore.applyStage({ stayInVJ: true });
        for (const layer of get(project).layers) {
          if (layer.type === 'screen' && layer.vjLayerIndex === 0 && !layer.vjGroupId) project.setLayerVJIndex(layer.id, -1);
        }
      } else {
        project.addScreenLayer('Main Screen');
        const screenId = get(project).selectedLayerId;
        if (screenId) {
          project.setLayerVJIndex(screenId, -1);
          const screen = get(project).layers.find(layer => layer.id === screenId);
          if (screen) surfaceStore.registerLiveScreenLayer(screen);
        }
      }
    }
    // This view change must not clear active clip transitions.
    vjClipLauncher.setStageMode(true);
    vjStageEdit.set(true);
  }

  $: allStagePresets = [
    ...$stagePresets.map(p => ({ ...p, _scope: (p.scope || 'project') as 'project' | 'global' })),
    ...$globalStagePresets.map(p => ({ ...p, _scope: 'global' as const })),
  ];

  // A click is an undo step; a controller trigger during a show is not.
  function loadStagePresetFromUI(preset: (typeof allStagePresets)[number], history = true) {
    if (preset._scope === 'global') {
      project.loadStagePresetSnapshot(preset, { history });
    } else {
      project.loadStagePreset(preset.id, { history });
    }
  }

  // MIDI: bridge vj:stage:<index> triggers into loadStagePreset(). The
  // router fires `midi-stage-preset` events but nothing listened until
  // now. Index targets the combined project+global list (allStagePresets)
  // — same ordering the user binds against visually. Declared at module
  // top so onDestroy can remove it; attached in onMount, detached below.
  const stagePresetHandler = (e: Event) => {
    const idx = (e as CustomEvent<{ index: number }>).detail?.index;
    if (typeof idx !== 'number') return;
    const preset = allStagePresets[idx];
    if (preset) loadStagePresetFromUI(preset, false);
  };

  let heldStageEffects: Record<string, boolean> = {};
  let showVjLooks = false;
  let stageEffectHoldStack: string[] = [];
  let stageEffectHoldRestoreId: string | null = null;
  let stageEffectHoldRestoreAutomationPlaying: boolean | null = null;

  function setStageActiveEffect(effectId: string | null) {
    const surfaceId = $activeSurface?.id;
    if (!surfaceId) return;
    surfaceStore.setActiveEffect(surfaceId, effectId);
  }

  function toggleStageActiveEffect(effectId: string) {
    const surface = $activeSurface;
    if (!surface) return;
    if (surface.effectAutomation?.playing) {
      surfaceStore.updateEffectAutomation({ playing: false });
    }
    setStageActiveEffect(surface.activeEffectId === effectId ? null : effectId);
  }

  function setStageEffectHeld(effectId: string, held: boolean) {
    const next = { ...heldStageEffects };
    if (held) next[effectId] = true;
    else delete next[effectId];
    heldStageEffects = next;
  }

  function pressStageEffectHold(effectId: string) {
    if (!effectId || heldStageEffects[effectId]) return;
    if (stageEffectHoldStack.length === 0) {
      stageEffectHoldRestoreId = $activeSurface?.activeEffectId ?? null;
      stageEffectHoldRestoreAutomationPlaying = $activeSurface?.effectAutomation?.playing ?? false;
      if (stageEffectHoldRestoreAutomationPlaying) {
        surfaceStore.updateEffectAutomation({ playing: false });
      }
    } else {
      heldStageEffects = {};
      stageEffectHoldStack = [];
    }
    stageEffectHoldStack = [effectId];
    setStageEffectHeld(effectId, true);
    setStageActiveEffect(effectId);
  }

  function releaseStageEffectHold(effectId: string) {
    if (!effectId || !heldStageEffects[effectId]) return;
    const nextStack = stageEffectHoldStack.filter(id => id !== effectId);
    setStageEffectHeld(effectId, false);
    stageEffectHoldStack = nextStack;

    if (nextStack.length > 0) {
      setStageActiveEffect(nextStack[nextStack.length - 1]);
      return;
    }

    setStageActiveEffect(stageEffectHoldRestoreId ?? null);
    if (stageEffectHoldRestoreAutomationPlaying) {
      surfaceStore.updateEffectAutomation({ playing: true });
    }
    stageEffectHoldRestoreId = null;
    stageEffectHoldRestoreAutomationPlaying = null;
  }

  function releaseAllStageEffectHolds() {
    const hadHeldEffect = stageEffectHoldStack.length > 0;
    const restoreId = stageEffectHoldRestoreId;
    const restoreAutomation = stageEffectHoldRestoreAutomationPlaying;
    heldStageEffects = {};
    stageEffectHoldStack = [];
    stageEffectHoldRestoreId = null;
    stageEffectHoldRestoreAutomationPlaying = null;
    if (hadHeldEffect) setStageActiveEffect(restoreId ?? null);
    if (hadHeldEffect && restoreAutomation) surfaceStore.updateEffectAutomation({ playing: true });
  }

  function handleStageEffectHoldPointerDown(event: PointerEvent, effectId: string) {
    event.preventDefault();
    event.stopPropagation();
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    pressStageEffectHold(effectId);
  }

  function handleStageEffectHoldPointerEnd(event: PointerEvent, effectId: string) {
    event.preventDefault();
    event.stopPropagation();
    releaseStageEffectHold(effectId);
  }

  const stageEffectHoldHandler = (e: Event) => {
    const detail = (e as CustomEvent<{ effectId: string; pressed: boolean }>).detail;
    if (!detail?.effectId) return;
    if (detail.pressed) pressStageEffectHold(detail.effectId);
    else releaseStageEffectHold(detail.effectId);
  };

  // Stable index arrays for the clip-grid {#each ... (key)} loops. Without these,
  // `{#each Array($vjClipLauncher.numLayers)}` creates a fresh anonymous array
  // on every reactive tick, forcing Svelte to tear down and recreate every row
  // and every cell on every store change (incl. audio-driven ones). Keyed by
  // integer index so rows/cells keep their DOM when only the contents change.
  let layerIndices: number[] = [];
  let columnIndices: number[] = [];

  // The deck grid reads the launcher through these slices rather than the
  // whole state, so a fader or opacity move re-renders only the rows it
  // touches instead of every cell on both decks.
  const deckClipGridA = vjSlice(s => s.clipGrid);
  const deckClipGridB = vjSlice(s => s.bankBClipGrid);
  const deckLayerStatesA = vjSlice(s => s.layerStates);
  const deckLayerStatesB = vjSlice(s => s.bankBLayerStates);
  const deckCrossfaderOn = vjSlice(s => s.crossfaderEnabled);
  const deckSelected = vjSlice(s => s.selectedDeck);
  const deckMapMode = vjSlice(s => s.mapMode);
  const deckPendingTriggers = vjSlice(s => s.pendingTriggers);
  const deckColumnCount = vjSlice(s => s.numColumns);

  // ---- Deck resolution helpers --------------------------------------------
  // When the crossfader is on, the UI renders TWO complete decks side-by-side.
  // These helpers route reads to the right state slice based on the deck tag.
  // All write paths flow through `vjClipLauncher.<method>(..., deck)` which
  // takes the same VJDeck parameter.
  function deckGrid(bank: VJDeck): (VJClip | null)[][] {
    return bank === 'B' ? $vjClipLauncher.bankBClipGrid : $vjClipLauncher.clipGrid;
  }
  function deckLayerStates(bank: VJDeck) {
    return bank === 'B' ? $vjClipLauncher.bankBLayerStates : $vjClipLauncher.layerStates;
  }

  // (The pulsing ▶ scroll-hint was replaced with color-coded scrollbars
  // — cyan for Deck A, coral for Deck B — so users still get a visual cue
  // that more columns exist beyond the visible area without the chrome.)
  $: {
    const n = $vjClipLauncher.numLayers;
    if (layerIndices.length !== n) {
      layerIndices = Array.from({ length: n }, (_, i) => i);
    }
  }
  $: {
    const n = $vjClipLauncher.numColumns;
    if (columnIndices.length !== n) {
      columnIndices = Array.from({ length: n }, (_, i) => i);
    }
  }

  function getVJMacroBinding(effectId: string, which: 'm1' | 'm2'): string {
    return vjMacroBindings[effectId]?.[which] || '';
  }

  function setVJMacroBinding(effectId: string, which: 'm1' | 'm2', paramName: string) {
    const prev = vjMacroBindings[effectId] || {};
    vjMacroBindings = {
      ...vjMacroBindings,
      [effectId]: { ...prev, [which]: paramName || undefined },
    };
  }

  function saveStagePresetWithScope() {
    const name = `Preset ${allStagePresets.length + 1}`;
    if (stageSaveScope === 'global') {
      globalStagePresets.add(project.createStagePresetSnapshot(name, undefined, 'global'));
    } else {
      project.saveStagePreset(name);
    }
  }

  function deleteStagePreset(preset: any) {
    if (preset._scope === 'global') {
      globalStagePresets.remove(preset.id);
    } else {
      project.deleteStagePreset(preset.id);
    }
  }

  // Overwrite a stage preset with the CURRENT mapping layers. Triggered from
  // the right-click "Update Preset" item — saves the user from deleting +
  // re-saving when iterating on a layout under the same name.
  function updateStagePresetInPlace(preset: any) {
    if (preset._scope === 'global') {
      // Global presets: re-snapshot the full stage state and overwrite.
      const snapshot = project.createStagePresetSnapshot(
        preset.name,
        preset.thumbnail,
        'global',
        preset.id,
      );
      globalStagePresets.updateContents(preset.id, snapshot);
    } else {
      project.updateStagePreset(preset.id);
    }
  }

  // ===== Right-click context menus =====
  // Block tab right-click — gives quick access to "Save Project" so the
  // user can resave the .gha file without hunting for the File menu.
  function openBlockContextMenu(e: MouseEvent, blockId: string) {
    e.preventDefault();
    blockContextMenu = { x: e.clientX, y: e.clientY, blockId };
  }
  function closeBlockContextMenu() { blockContextMenu = null; }

  function blockMenuSaveProject() {
    blockContextMenu = null;
    onFileAction?.('save');
  }
  function blockMenuRename() {
    if (!blockContextMenu) return;
    const block = $vjClipLauncher.blocks.find(b => b.id === blockContextMenu!.blockId);
    blockContextMenu = null;
    if (block) startEditingBlock(block, new MouseEvent('click'));
  }
  function blockMenuDuplicate() {
    if (!blockContextMenu) return;
    vjClipLauncher.duplicateBlock(blockContextMenu.blockId);
    blockContextMenu = null;
  }
  // Merge another block's clips into the right-clicked one (both decks).
  let blockMergeFromId = '';
  $: if (blockContextMenu) {
    const others = $vjClipLauncher.blocks.filter(b => b.id !== blockContextMenu!.blockId);
    if (!others.some(b => b.id === blockMergeFromId)) blockMergeFromId = others[0]?.id ?? '';
  }
  function blockMenuMerge() {
    if (!blockContextMenu || !blockMergeFromId) return;
    const blocks = $vjClipLauncher.blocks;
    const into = blocks.find(b => b.id === blockContextMenu!.blockId);
    const from = blocks.find(b => b.id === blockMergeFromId);
    blockContextMenu = null;
    if (!into || !from) return;
    if (!confirm(`Merge "${from.name}" into "${into.name}"? Its columns go after the ones "${into.name}" uses (adding columns as needed) and "${from.name}" is removed.`)) return;
    const result = vjClipLauncher.mergeBlocks(into.id, from.id);
    if (!result) return;
    const added = result.addedColumns > 0 ? ` Added ${result.addedColumns} column${result.addedColumns === 1 ? '' : 's'}.` : '';
    if (result.leftOver > 0) {
      showToast(`Merged ${result.moved} clip${result.moved === 1 ? '' : 's'} into "${into.name}".${added} ${result.leftOver} did not fit in the ${MAX_VJ_COLUMNS}-column grid and stay in "${from.name}".`, 'warning');
    } else {
      showToast(`Merged "${from.name}" into "${into.name}".${added}`, 'info');
    }
  }
  function blockMenuDelete() {
    if (!blockContextMenu) return;
    if ($vjClipLauncher.blocks.length <= 1) { blockContextMenu = null; return; }
    if (confirm('Delete this block?')) {
      vjClipLauncher.deleteBlock(blockContextMenu.blockId);
    }
    blockContextMenu = null;
  }

  // Stage preset right-click — replaces the dangerous bare delete with a
  // proper menu offering Update / Rename / Delete.
  function openStageContextMenu(e: MouseEvent, preset: any) {
    e.preventDefault();
    stageContextMenu = { x: e.clientX, y: e.clientY, preset };
  }
  function closeStageContextMenu() { stageContextMenu = null; }

  function stageMenuUpdate() {
    if (!stageContextMenu) return;
    updateStagePresetInPlace(stageContextMenu.preset);
    stageContextMenu = null;
  }
  function stageMenuRename() {
    if (!stageContextMenu) return;
    // Route into the SAME inline editor double-click uses. This used to call
    // window.prompt(), which Electron does not implement — it throws
    // "prompt() is not supported", so context-menu rename was dead in the
    // desktop app while the double-click path worked fine. Reported as #5.
    const preset = stageContextMenu.preset;
    stageContextMenu = null;
    startStageRename(preset, new Event('rename'));
  }
  function stageMenuDelete() {
    if (!stageContextMenu) return;
    if (confirm(`Delete "${stageContextMenu.preset.name}"?`)) {
      deleteStagePreset(stageContextMenu.preset);
    }
    stageContextMenu = null;
  }
  function stageMenuSaveProject() {
    stageContextMenu = null;
    onFileAction?.('save');
  }

  // Block editing state
  let editingBlockId: string | null = null;
  let editingBlockName: string = '';
  let blockInputEl: HTMLInputElement | null = null;

  // Block drag-reorder state (VJ block tab strip)
  let draggedBlockIndex: number | null = null;
  let dragOverBlockIndex: number | null = null;

  // Preview canvas
  let previewCanvas: HTMLCanvasElement;
  let previewContainerEl: HTMLDivElement | null = null;
  let previewWrapperEl: HTMLDivElement | null = null;
  // A/B monitoring centres the program over the crossfader, the middle of
  // the two decks below; measured, because the decks' widths are not fixed.
  let crossfaderStripEl: HTMLDivElement | null = null;
  let abDeckCentre: number | null = null;
  function measureAbDeckCentre() {
    if (!previewWrapperEl || !crossfaderStripEl) { abDeckCentre = null; return; }
    const wrapper = previewWrapperEl.getBoundingClientRect();
    const strip = crossfaderStripEl.getBoundingClientRect();
    if (strip.width <= 0 || wrapper.width <= 0) { abDeckCentre = null; return; }
    const next = Math.round((strip.left + strip.right) / 2 - wrapper.left);
    if (next !== abDeckCentre) abDeckCentre = next;
  }
  let abCentreObserver: ResizeObserver | null = null;
  $: if (typeof ResizeObserver !== 'undefined') {
    abCentreObserver?.disconnect();
    abCentreObserver = new ResizeObserver(() => measureAbDeckCentre());
    if (previewWrapperEl) abCentreObserver.observe(previewWrapperEl);
    if (crossfaderStripEl) abCentreObserver.observe(crossfaderStripEl);
    measureAbDeckCentre();
  }
  onDestroy(() => abCentreObserver?.disconnect());
  // Flipping the layout moves the decks without resizing anything.
  $: $settings.ui.vjLayoutReversed, deckMonitorsVisible, void tick().then(measureAbDeckCentre);
  // Full-native mode: the render core's output is shown by repositioning the
  // native presenter underlay into our preview box (registered below).
  const nativeEngineActive = isDesktopApp && NATIVE_ENGINE_ONLY;
  // Where the core cannot export a shared texture (Linux) there is no
  // presenter to show through the box, and a transparent box is just an
  // empty one. The panel keeps its own canvas there and draws the core's
  // composite into it from the shared mirror, as the editor canvas does.
  let nativePresenterUnsupported = false;
  $: nativePreviewActive = nativeEngineActive && !nativePresenterUnsupported;
  $: mirrorPreviewWanted = nativeEngineActive && nativePresenterUnsupported
    && $vjClipLauncher.isOpen && !$vjStageEdit;
  let previewMirror: CompositeMirrorHandle | null = null;
  $: if (mirrorPreviewWanted && !previewMirror) {
    previewMirror = acquireNativeCompositeMirror({ maxDim: 1024, fps: 30 });
  } else if (!mirrorPreviewWanted && previewMirror) {
    previewMirror.release();
    previewMirror = null;
  }
  onMount(() => {
    if (!nativeEngineActive) return;
    // The capability report only exists once the core is up; ask until it
    // answers. The answer cannot change afterwards.
    let cancelled = false;
    const ask = async () => {
      while (!cancelled) {
        try {
          const caps = await getNativeRendererCapabilities() as any;
          const platform = caps?.output_shared_texture_export?.platform;
          if (platform) {
            nativePresenterUnsupported = platform === 'unsupported';
            return;
          }
        } catch { /* core still starting */ }
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
    };
    void ask();
    return () => { cancelled = true; };
  });
  $: if (nativePreviewActive) {
    // The Studio view claims the preview for its own frame while it is up.
    if ($vjClipLauncher.isOpen && !$vjStageEdit && !$musicStudio.studioView && !$nativePreviewClaim && previewContainerEl) {
      if ($nativePreviewHostEl !== previewContainerEl) nativePreviewHostEl.set(previewContainerEl);
    } else if ($nativePreviewHostEl === previewContainerEl && !$nativePreviewClaim) {
      nativePreviewHostEl.set(null);
    }
  }
  let previewCtx: CanvasRenderingContext2D | null = null;
  let previewAnimationFrame: number | null = null;

  // ── Deck A/B confidence monitors (native split-deck mode) ──
  // Two named AppKit presenter views track these hole divs, fed by the
  // core's bank-monitor shared textures — no duplicate render, decode,
  // or readback. Geometry re-measures on a low-rate tick so layout,
  // resize, and panel changes are all picked up.
  let deckMonitorAEl: HTMLDivElement | null = null;
  let deckMonitorBEl: HTMLDivElement | null = null;
  let deckMonitorTimer: ReturnType<typeof setInterval> | null = null;
  let deckMonitorGeneration = 0;
  let deckMonitorLastSig = '';
  let deckMonitorsAttached = false;
  // Output-stage overrides that change what leaves the app but live in global
  // settings, not the project — so they survive project switches and upgrades.
  // A user hit dome projection and could not tell what had happened or where
  // it lived; the preview showed a warped image and named nothing. There was
  // already precedent for this shape (blackout and test pattern latching on
  // after an upgrade), so this names whatever is active rather than waiting
  // for the next mode to catch someone out.
  $: activeOutputOverrides = (() => {
    const out = $settings?.output;
    if (!out) return [] as string[];
    const active: string[] = [];
    if (out.blackout) active.push('Blackout');
    if (out.testPattern && out.testPattern !== 'none') active.push('Test pattern');
    if (out.domeEnabled) active.push('Dome');
    if (out.masterWarp?.enabled) active.push('Master warp');
    if (out.outputRotation) active.push(`Rotated ${out.outputRotation}°`);
    if ((out.outputCropWidth ?? 1) < 1 || (out.outputCropHeight ?? 1) < 1) active.push('Cropped');
    return active;
  })();

  // The program and deck monitors take the shape of the composition's
  // output: the project canvas, or the master canvas when Screens show the
  // picture at another shape (a 3840x1080 wall is a 32:9 monitor).
  $: outputAspect = previewAspect(stageRenderSize({
    projectWidth: $project.width,
    projectHeight: $project.height,
    masterWidth: $settings.output?.masterCanvasWidth,
    masterHeight: $settings.output?.masterCanvasHeight,
    screensActive: screensActive($settings.output?.slices),
  }));
  // Flux pulled out on the preview's left moves the preview's area right by
  // its width (on the right, reversed, the area just ends sooner).
  // With the A/B deck monitors up Flux slides out over the preview instead.
  $: fluxPushes = $vjFluxWidth > 0 && !deckMonitorsVisible;
  $: fluxShift = fluxPushes && !$settings.ui.vjLayoutReversed ? $vjFluxWidth + 8 : 0;
  $: deckMonitorsVisible = nativeEngineActive
    && $vjClipLauncher.isOpen
    && $vjClipLauncher.crossfaderEnabled
    && !$musicStudio.studioView;

  // With no presenter to import the monitors' shared textures, the panel
  // reads each deck back from the core into a canvas of its own.
  let deckMonitorACanvas: HTMLCanvasElement | null = null;
  let deckMonitorBCanvas: HTMLCanvasElement | null = null;
  let deckMonitorMirror: DeckMonitorMirrorHandle | null = null;
  $: deckMonitorMirrorWanted = nativePresenterUnsupported && deckMonitorsVisible
    && !!deckMonitorACanvas && !!deckMonitorBCanvas;
  $: if (deckMonitorMirrorWanted && !deckMonitorMirror && deckMonitorACanvas && deckMonitorBCanvas) {
    deckMonitorMirror = startNativeDeckMonitorMirror({ a: deckMonitorACanvas, b: deckMonitorBCanvas });
  } else if (!deckMonitorMirrorWanted && deckMonitorMirror) {
    deckMonitorMirror.release();
    deckMonitorMirror = null;
  }

  function deckMonitorRect(el: HTMLElement) {
    const rect = el.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width));
    const height = Math.max(1, Math.round(rect.height));
    return {
      x: Math.round(rect.left),
      y: Math.round(rect.top),
      width,
      height,
      contentX: 0,
      contentY: 0,
      contentWidth: width,
      contentHeight: height,
      generation: ++deckMonitorGeneration,
      pixelRatio: window.devicePixelRatio || 1,
    };
  }

  async function syncDeckMonitors() {
    if (!deckMonitorsVisible || !deckMonitorAEl?.isConnected || !deckMonitorBEl?.isConnected) {
      if (deckMonitorsAttached) {
        deckMonitorsAttached = false;
        deckMonitorLastSig = '';
        try { await invoke('deck_monitor_detach'); } catch { /* main may be gone */ }
      }
      return;
    }
    const rectA = deckMonitorRect(deckMonitorAEl);
    const rectB = deckMonitorRect(deckMonitorBEl);
    const sig = `${rectA.x}:${rectA.y}:${rectA.width}:${rectA.height}:${rectA.pixelRatio}|${rectB.x}:${rectB.y}:${rectB.width}:${rectB.height}:${rectB.pixelRatio}`;
    if (deckMonitorsAttached && sig === deckMonitorLastSig) return;
    try {
      const result = await invoke('deck_monitor_attach', {
        monitors: [
          { name: 'deck-a', rect: rectA },
          { name: 'deck-b', rect: rectB },
        ],
      }) as { attached?: boolean };
      deckMonitorsAttached = !!result?.attached;
      deckMonitorLastSig = deckMonitorsAttached ? sig : '';
    } catch {
      deckMonitorsAttached = false;
    }
  }

  $: if (nativePreviewActive && (deckMonitorsVisible || deckMonitorsAttached)) {
    if (!deckMonitorTimer) {
      deckMonitorTimer = setInterval(() => { void syncDeckMonitors(); }, 250);
    }
    // Re-measure promptly on visibility flips (the interval covers layout).
    setTimeout(() => { void syncDeckMonitors(); }, 0);
  } else if (deckMonitorTimer) {
    clearInterval(deckMonitorTimer);
    deckMonitorTimer = null;
  }

  // Resizable preview section
  let previewSectionHeight = 350;
  let isResizingPreview = false;
  let resizeStartY = 0;
  let resizeStartHeight = 0;

  // ─── VJ Video Controls State ───────────────────────────────────────
  // Mirrors LayerPanel.svelte's mapping-mode video controls. Refreshed
  // by a requestAnimationFrame tick whenever the active clip is a video,
  // so the timeline scrubber + time readout stay live without forcing
  // store updates 60×/sec.
  let vjVideoCurrentTime = 0;
  let vjVideoCurrentDirection = 1;
  let vjVideoDuration = 0;
  let vjTrimDragging: 'start' | 'end' | null = null;
  let vjTimelineScrubbing = false;
  let vjTimelineEl: HTMLDivElement | null = null;
  let vjVideoTickFrame: number | null = null;
  const vjVideoScrubber = createNativeVideoScrubber();
  let vjVideoStepBusy = false;
  let vjVideoScrubRevision = 0;
  let vjVideoScrubSelection = '';
  let stopVjTimelineDrag: (() => void) | null = null;
  type VjVideoScrubPatch = {
    isPlaying: boolean;
    _nativePlaybackTimeSeconds: number;
    _nativePlaybackUpdatedAtMs: number;
    _nativePlaybackSeekSeq: number;
  };

  function vjFormatTime(seconds: number): string {
    const millis = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds * 1000)) : 0;
    const minutes = Math.floor(millis / 60000);
    const secondsPart = String(Math.floor(millis / 1000) % 60).padStart(2, '0');
    return `${minutes}:${secondsPart}.${String(millis % 1000).padStart(3, '0')}`;
  }

  function vjClipDuration(clip: VJClip): number {
    const duration = Number(clip.durationSeconds ?? clip.videoElement?.duration);
    return Number.isFinite(duration) && duration > 0 ? duration : 0;
  }

  function hasClipOverrides(clip: VJClip): boolean {
    return clip.faderStart !== undefined || clip.ignoreColumnTrigger !== undefined
      || clip.transitionDuration !== undefined || clip.transitionStyle !== undefined
      || (clip.triggerStyle !== undefined && clip.triggerStyle !== 'normal');
  }

  function vjClipPlaybackTime(clip: VJClip, now = performance.now()): number {
    return nativeVideoTransportSnapshot(clip, now).timeSeconds;
  }

  function vjSetNativePlaybackTime(layerIdx: number, clip: VJClip, time: number, play = clip.isPlaying !== false) {
    const duration = vjClipDuration(clip);
    const nextTime = Math.max(0, duration > 0 ? Math.min(duration, time) : time);
    if (clip.audioPlayback && clip.videoElement) {
      try { clip.videoElement.currentTime = nextTime; } catch { /* native transport remains authoritative */ }
    }
    vjVideoCurrentTime = nextTime;
    vjClipLauncher.updateActiveClipVideoProps(layerIdx, {
      durationSeconds: duration || clip.durationSeconds,
      _nativePlaybackTimeSeconds: nextTime,
      _nativePlaybackUpdatedAtMs: performance.now(),
      _nativePlaybackSeekSeq: Math.max(0, clip._nativePlaybackSeekSeq ?? 0) + 1,
      isPlaying: play,
    }, paramDeck);
  }

  function startVjVideoTick() {
    if (vjVideoTickFrame !== null) return;
    function tick() {
      const clip = selectedLayerState?.activeClip;
      const v = clip?.videoElement;
      if (clip?.type === 'video') {
        vjVideoDuration = vjClipDuration(clip);
        if (!vjTimelineScrubbing && !vjVideoStepBusy) {
          const transport = nativeVideoTransportSnapshot(clip);
          vjVideoCurrentTime = transport.timeSeconds;
          vjVideoCurrentDirection = transport.direction;
        }
      } else if (v) {
        vjVideoCurrentTime = v.currentTime;
        vjVideoDuration = v.duration || 0;
      }
      vjVideoTickFrame = requestAnimationFrame(tick);
    }
    tick();
  }

  function stopVjVideoTick() {
    if (vjVideoTickFrame !== null) {
      cancelAnimationFrame(vjVideoTickFrame);
      vjVideoTickFrame = null;
    }
  }

  function cancelVjVideoScrub() {
    vjVideoScrubRevision++;
    stopVjTimelineDrag?.();
    stopVjTimelineDrag = null;
    vjVideoScrubber.cancel();
    vjVideoStepBusy = false;
  }

  onMount(() => {
    const cancelForCue = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.layerIndex === selectedLayerIndex && detail?.deck === paramDeck) cancelVjVideoScrub();
    };
    window.addEventListener('ghost:vj-cue-seek', cancelForCue);
    return () => window.removeEventListener('ghost:vj-cue-seek', cancelForCue);
  });

  function vjPressCue(event: MouseEvent, cueIndex: number) {
    if (selectedLayerIndex === null) return;
    cancelVjVideoScrub();
    const clip = selectedLayerState?.activeClip;
    if (!clip || clip.type !== 'video') return;
    if (event.shiftKey) vjClipLauncher.setActiveClipCuePoint(selectedLayerIndex, cueIndex, vjClipPlaybackTime(clip), paramDeck);
    else vjClipLauncher.pressCuePoint(selectedLayerIndex, cueIndex, paramDeck);
  }

  function syncVjVideoScrubSelection(key: string) {
    if (key === vjVideoScrubSelection) return;
    vjVideoScrubSelection = key;
    cancelVjVideoScrub();
  }

  $: syncVjVideoScrubSelection(JSON.stringify([
    $vjClipLauncher.isOpen, paramDeck, selectedLayerIndex,
    selectedLayerState?.activeClip?.id, selectedLayerState?.activeClip?.src, selectedLayerState?.activeClip?.type,
  ]));

  function currentVjScrubClip(layerIdx: number, clip: VJClip, deck: VJDeck, revision: number): VJClip | null {
    const currentDeck = $vjClipLauncher.crossfaderEnabled ? $vjClipLauncher.selectedDeck : 'A';
    const current = (deck === 'B' ? $vjClipLauncher.bankBLayerStates : $vjClipLauncher.layerStates)[layerIdx]?.activeClip;
    return revision === vjVideoScrubRevision && currentDeck === deck && selectedLayerIndex === layerIdx
      && current?.type === 'video' && current.id === clip.id && current.src === clip.src
      ? current : null;
  }

  function commitVjVideoScrub(layerIdx: number, clip: VJClip, deck: VJDeck, revision: number, patch: VjVideoScrubPatch) {
    const current = currentVjScrubClip(layerIdx, clip, deck, revision);
    if (!current || Number(current._nativePlaybackSeekSeq ?? 0) > patch._nativePlaybackSeekSeq) return;
    vjVideoCurrentTime = patch._nativePlaybackTimeSeconds;
    vjClipLauncher.updateActiveClipVideoProps(layerIdx, patch, deck);
  }

  function vjHandleTimelineMouseDown(e: MouseEvent) {
    const clip = selectedLayerState?.activeClip;
    if (!vjTimelineEl || selectedLayerIndex === null || clip?.type !== 'video' || e.button !== 0 || vjVideoStepBusy) return;
    e.stopPropagation();
    e.preventDefault();
    cancelVjVideoScrub();
    const revision = vjVideoScrubRevision;
    const layerIdx = selectedLayerIndex;
    const deck = paramDeck;
    const wasPlaying = clip.isPlaying !== false;
    const timeline = vjTimelineEl;
    timeline.focus();
    vjTimelineScrubbing = true;
    let latestTime = vjClipPlaybackTime(clip);
    const commit = (patch: VjVideoScrubPatch) => commitVjVideoScrub(layerIdx, clip, deck, revision, patch);
    const seek = (event: MouseEvent, playing = false, flush = false) => {
      const current = currentVjScrubClip(layerIdx, clip, deck, revision);
      if (!current) return;
      const rect = timeline.getBoundingClientRect();
      const pct = Math.max(current.trimStart ?? 0, Math.min(current.trimEnd ?? 1,
        (event.clientX - rect.left) / (rect.width || 1)));
      latestTime = pct * vjClipDuration(current);
      vjVideoCurrentTime = latestTime;
      vjVideoScrubber.seek(current, latestTime, commit, { playing, flush });
    };
    const cleanup = () => {
      vjTimelineScrubbing = false;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('blur', onBlur);
      if (stopVjTimelineDrag === cleanup) stopVjTimelineDrag = null;
    };
    const onMove = (event: MouseEvent) => seek(event);
    const onUp = (event: MouseEvent) => { seek(event, wasPlaying, true); cleanup(); };
    const onBlur = () => {
      const current = currentVjScrubClip(layerIdx, clip, deck, revision);
      if (current) vjVideoScrubber.seek(current, latestTime, commit, { playing: wasPlaying, flush: true });
      cleanup();
    };
    stopVjTimelineDrag = cleanup;
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('blur', onBlur);
    seek(e);
  }

  async function vjStepVideoFrame(direction: -1 | 1) {
    const clip = selectedLayerState?.activeClip;
    if (vjVideoStepBusy || vjTimelineScrubbing || selectedLayerIndex === null || clip?.type !== 'video') return;
    cancelVjVideoScrub();
    const revision = vjVideoScrubRevision;
    const layerIdx = selectedLayerIndex;
    const deck = paramDeck;
    vjVideoStepBusy = true;
    try {
      await vjVideoScrubber.step(clip, direction,
        patch => commitVjVideoScrub(layerIdx, clip, deck, revision, patch));
    } catch (error) {
      if (currentVjScrubClip(layerIdx, clip, deck, revision)) {
        showToast(error instanceof Error ? error.message : 'Could not step to the next video frame.', 'error');
      }
    } finally {
      if (revision === vjVideoScrubRevision) vjVideoStepBusy = false;
    }
  }

  function vjHandleTimelineKeyDown(e: KeyboardEvent) {
    if (e.target !== e.currentTarget || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    e.stopPropagation();
    void vjStepVideoFrame(e.key === 'ArrowLeft' ? -1 : 1);
  }

  function vjHandleTrimMouseDown(e: MouseEvent, which: 'start' | 'end', layerIdx: number) {
    e.stopPropagation();
    e.preventDefault();
    vjTrimDragging = which;
    const onMove = (me: MouseEvent) => {
      if (!vjTimelineEl) return;
      const rect = vjTimelineEl.getBoundingClientRect();
      const pct = Math.max(0, Math.min(1, (me.clientX - rect.left) / (rect.width || 1)));
      const clip = paramLayerStates[layerIdx]?.activeClip;
      if (!clip) return;
      const trimS = clip.trimStart ?? 0;
      const trimE = clip.trimEnd ?? 1;
      const updates: { trimStart?: number; trimEnd?: number } = {};
      if (which === 'start') updates.trimStart = Math.min(pct, trimE - 0.02);
      else updates.trimEnd = Math.max(pct, trimS + 0.02);
      vjClipLauncher.updateActiveClipVideoProps(layerIdx, updates, paramDeck);
    };
    const onUp = () => {
      vjTrimDragging = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  function vjSetVideoPlaying(layerIdx: number, playing: boolean) {
    cancelVjVideoScrub();
    const clip = paramLayerStates[layerIdx]?.activeClip;
    const v = clip?.videoElement;
    if (!clip) return;
    const time = vjClipPlaybackTime(clip);
    if (playing && clip.audioPlayback && clip.playbackMode !== 'bounce' && (clip.playbackRate ?? 1) > 0) {
      v?.play().catch(() => {});
    } else {
      v?.pause();
    }
    vjClipLauncher.updateActiveClipVideoProps(layerIdx, {
      isPlaying: playing,
      durationSeconds: vjClipDuration(clip) || clip.durationSeconds,
      _nativePlaybackTimeSeconds: time,
      _nativePlaybackUpdatedAtMs: performance.now(),
    }, paramDeck);
  }

  function vjRestartVideo(layerIdx: number) {
    cancelVjVideoScrub();
    const clip = paramLayerStates[layerIdx]?.activeClip;
    const v = clip?.videoElement;
    if (!clip) return;
    vjSetNativePlaybackTime(layerIdx, clip, nativeVideoLaunchTime(clip, vjClipDuration(clip)), true);
    if (clip.audioPlayback && clip.playbackMode !== 'bounce' && (clip.playbackRate ?? 1) > 0) v?.play().catch(() => {});
  }

  function vjSetPlaybackRate(layerIdx: number, rate: number, preserveSync = false) {
    const clip = paramLayerStates[layerIdx]?.activeClip;
    const v = clip?.videoElement;
    if (!clip) return;
    const time = vjClipPlaybackTime(clip);
    if (v && rate > 0) v.playbackRate = rate;
    if (v && rate < 0) v.pause();
    // Picking a manual speed releases beat/bar sync (release parity).
    vjClipLauncher.updateActiveClipVideoProps(layerIdx, {
      playbackRate: rate,
      _nativePlaybackSeekSeq: Math.max(0, clip._nativePlaybackSeekSeq ?? 0) + 1,
      playbackSyncBeats: preserveSync ? clip.playbackSyncBeats : null,
      durationSeconds: vjClipDuration(clip) || clip.durationSeconds,
      _nativePlaybackTimeSeconds: time,
      _nativePlaybackUpdatedAtMs: performance.now(),
    }, paramDeck);
  }

  function vjSetPlaybackSync(layerIdx: number, beats: number | null) {
    vjClipLauncher.updateActiveClipVideoProps(layerIdx, { playbackSyncBeats: beats }, paramDeck);
  }

  /** Enable or mute a clip audio track without disturbing its video transport. */
  function vjSetClipAudioPlayback(layerIdx: number, enabled: boolean) {
    const clip = paramLayerStates[layerIdx]?.activeClip;
    if (!clip) return;
    vjClipLauncher.updateActiveClipVideoProps(layerIdx, {
      audioPlayback: enabled,
      audioVolume: clip.audioVolume ?? 1,
      audioMuted: clip.audioMuted === true,
    }, paramDeck);
  }

  function vjSetPlaybackMode(layerIdx: number, mode: 'loop' | 'once' | 'bounce') {
    const clip = paramLayerStates[layerIdx]?.activeClip;
    if (!clip) return;
    vjClipLauncher.updateActiveClipVideoProps(layerIdx, {
      playbackMode: mode,
      _nativePlaybackSeekSeq: Math.max(0, clip._nativePlaybackSeekSeq ?? 0) + 1,
      durationSeconds: vjClipDuration(clip) || clip.durationSeconds,
      _nativePlaybackTimeSeconds: vjClipPlaybackTime(clip),
      _nativePlaybackUpdatedAtMs: performance.now(),
    }, paramDeck);
  }
  // ─── End VJ Video Controls ──────────────────────────────────────────

  function onPreviewResizeStart(e: PointerEvent) {
    isResizingPreview = true;
    resizeStartY = e.clientY;
    resizeStartHeight = previewSectionHeight;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  }

  function onPreviewResizeMove(e: PointerEvent) {
    if (!isResizingPreview) return;
    const delta = e.clientY - resizeStartY;
    previewSectionHeight = Math.max(150, Math.min(800, resizeStartHeight + delta));
  }

  function onPreviewResizeEnd() {
    isResizingPreview = false;
  }

  // Resizable performer tray (drag top edge)
  let performerTopOverride: number | null = null;
  let isResizingPerformer = false;
  let performerResizeStartY = 0;
  let performerResizeStartTop = 0;

  $: performerTop = performerTopOverride ?? (previewSectionHeight + 56);

  function onPerformerResizeStart(e: PointerEvent) {
    isResizingPerformer = true;
    performerResizeStartY = e.clientY;
    performerResizeStartTop = performerTop;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  }

  function onPerformerResizeMove(e: PointerEvent) {
    if (!isResizingPerformer) return;
    const delta = e.clientY - performerResizeStartY;
    const minTop = 56; // don't go above the header bar
    const maxTop = window.innerHeight - 150; // leave at least 150px for performer
    performerTopOverride = Math.max(minTop, Math.min(maxTop, performerResizeStartTop + delta));
  }

  function onPerformerResizeEnd() {
    isResizingPerformer = false;
  }

  // Access the main output canvas via window (set by App.svelte)
  function getMainCanvas(): HTMLCanvasElement | null {
    return (window as any).__ghostarcadeOutputCanvas || null;
  }

  // Preview loop perf budget — controlled by Settings → Performance.
  // Defaults to full resolution at 60fps so capable machines look crisp;
  // users on weak hardware can downgrade either axis to free GPU budget.
  let _lastPreviewFrameTime = 0;

  // Start preview loop when VJ mode opens
  function startPreviewLoop() {
    if (previewAnimationFrame !== null) return;

    function updatePreview(now: number) {
      previewAnimationFrame = requestAnimationFrame(updatePreview);

      const perf = (get(settings) as any)?.performance;
      const fpsTarget = perf?.previewFrameRate ?? 60;
      const resCap = perf?.previewMaxDim ?? 0;
      const frameIntervalMs = 1000 / Math.max(1, fpsTarget);

      if (fpsTarget < 60 && now - _lastPreviewFrameTime < frameIntervalMs) return;
      _lastPreviewFrameTime = now;

      if (nativePreviewActive) return;
      if (previewMirror) {
        drawMirrorPreview(previewMirror.canvas);
        return;
      }
      const mainCanvas = getMainCanvas();
      if (!previewCanvas || !mainCanvas || !previewCtx) return;
      const srcW = mainCanvas.width;
      const srcH = mainCanvas.height;
      if (srcW === 0 || srcH === 0) return;

      const longEdge = Math.max(srcW, srcH);
      const scale = resCap > 0 && longEdge > resCap ? resCap / longEdge : 1;
      const dstW = Math.max(1, Math.round(srcW * scale));
      const dstH = Math.max(1, Math.round(srcH * scale));
      if (previewCanvas.width !== dstW || previewCanvas.height !== dstH) {
        previewCanvas.width = dstW;
        previewCanvas.height = dstH;
      }
      previewCtx.drawImage(mainCanvas, 0, 0, dstW, dstH);
    }
    previewAnimationFrame = requestAnimationFrame(updatePreview);
  }

  /** Draw the mirrored composite into the preview box, letterboxed: this is
   *  what the operator judges framing from, so its aspect has to hold. */
  // The preview box's size, measured when it resizes rather than every
  // frame; a frame is only redrawn when the mirror has a new picture or the
  // box changed size.
  let mirrorPreviewBox: { width: number; height: number } | null = null;
  let mirrorPreviewBoxObserver: ResizeObserver | null = null;
  let mirrorPreviewObservedEl: HTMLCanvasElement | null = null;
  let mirrorPreviewDrawnSeq = -1;
  let mirrorPreviewDrawnKey = '';
  function observeMirrorPreviewBox(el: HTMLCanvasElement): void {
    if (mirrorPreviewObservedEl === el) return;
    mirrorPreviewBoxObserver?.disconnect();
    mirrorPreviewObservedEl = el;
    mirrorPreviewBox = null;
    if (typeof ResizeObserver === 'undefined') return;
    mirrorPreviewBoxObserver = new ResizeObserver(() => {
      const box = el.getBoundingClientRect();
      mirrorPreviewBox = { width: box.width, height: box.height };
    });
    mirrorPreviewBoxObserver.observe(el);
  }
  function drawMirrorPreview(source: HTMLCanvasElement) {
    if (!previewCanvas || !previewCtx || !source.width || !source.height) return;
    observeMirrorPreviewBox(previewCanvas);
    const box = mirrorPreviewBox ?? previewCanvas.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(box.width * ratio));
    const height = Math.max(1, Math.round(box.height * ratio));
    const seq = (source as any).__gaFrameSeq ?? 0;
    const key = `${width}x${height}:${source.width}x${source.height}`;
    if (seq === mirrorPreviewDrawnSeq && key === mirrorPreviewDrawnKey
      && previewCanvas.width === width && previewCanvas.height === height) return;
    mirrorPreviewDrawnSeq = seq;
    mirrorPreviewDrawnKey = key;
    if (previewCanvas.width !== width || previewCanvas.height !== height) {
      previewCanvas.width = width;
      previewCanvas.height = height;
    }
    const scale = Math.min(width / source.width, height / source.height);
    const w = Math.round(source.width * scale);
    const h = Math.round(source.height * scale);
    previewCtx.clearRect(0, 0, width, height);
    previewCtx.drawImage(source, Math.round((width - w) / 2), Math.round((height - h) / 2), w, h);
  }

  // Stop preview loop when VJ mode closes
  function stopPreviewLoop() {
    if (previewAnimationFrame !== null) {
      cancelAnimationFrame(previewAnimationFrame);
      previewAnimationFrame = null;
    }
  }

  // Watch for VJ mode open/close
  // While the native presenter shows the picture through the box the loop
  // has nothing to draw, so it does not run.
  $: if ($vjClipLauncher.isOpen && previewCanvas && !nativePreviewActive) {
    previewCtx = previewCanvas.getContext('2d');
    startPreviewLoop();
  } else {
    stopPreviewLoop();
  }

  // Cleanup on destroy
  onDestroy(() => {
    vjClipLauncher.releaseInputs('panel:');
    previewMirror?.release();
    previewMirror = null;
    deckMonitorMirror?.release();
    deckMonitorMirror = null;
    if (deckMonitorTimer) {
      clearInterval(deckMonitorTimer);
      deckMonitorTimer = null;
    }
    if (deckMonitorsAttached) {
      deckMonitorsAttached = false;
      void invoke('deck_monitor_detach').catch(() => { /* main may be gone */ });
    }
    stopPreviewLoop();
    mirrorPreviewBoxObserver?.disconnect();
    mirrorPreviewBoxObserver = null;
    stopModGhostLoop();
    stopCrossfaderAutoLoop();
    stopCrossfaderGlide();
    stopVjVideoTick();
    cancelVjVideoScrub();
    vjStopNdiScan();
    stopAllVjLiveSources();
    window.removeEventListener('midi-stage-preset', stagePresetHandler);
    window.removeEventListener('midi-vj-rec', midiRecHandler);
    window.removeEventListener('vj-stage-effect-hold', stageEffectHoldHandler);
    releaseAllStageEffectHolds();
    if (vjRecorderHandle && vjIsRecording) {
      try { vjRecorderHandle.stop(); } catch {}
    }
  });

  // Blend modes (shared order; see BLEND_MODE_ORDER in types)
  const blendModes = BLEND_MODE_ORDER;
  const blendModeName = blendModeLabel;


  // Shader library
  interface ShaderItem {
    id: string;
    name: string;
    src: string;
    shaderCode: string;
    inputs: ISFInputDef[];
    values: Record<string, any>;
    thumbnail?: string;
  }

  let shaders: ShaderItem[] = [];
  let shadersLoading = true;

  // Recording state (shared recorder with audio support)
  let vjRecorderHandle: RecorderHandle | null = null;
  let vjIsRecording = false;
  // The Ableton tray covers the decks; the output preview stays visible.
  let abletonBridgeOpen = false;
  let vjRecordingDuration = 0;

  function vjStartRecording() {
    vjRecordingDuration = 0;
    vjRecorderHandle = startRec({
      namePrefix: 'VJ Recording',
      onDurationUpdate: (s) => { vjRecordingDuration = s; },
      onComplete: () => { vjIsRecording = false; vjRecorderHandle = null; },
      onError: (err) => {
        vjIsRecording = false;
        vjRecorderHandle = null;
        alert('Failed to start recording: ' + err.message);
      },
    });
    if (vjRecorderHandle) {
      vjIsRecording = true;
    }
  }

  function vjStopRecording() {
    if (vjRecorderHandle) {
      vjRecorderHandle.stop();
      vjIsRecording = false;
      vjRecorderHandle = null;
    }
  }

  // vj:rec from midiRouter — toggles the same recorder as the header button.
  const midiRecHandler = () => {
    if (vjIsRecording) vjStopRecording();
    else vjStartRecording();
  };

  function formatVJRecordingDuration(seconds: number): string {
    return formatRecordingDuration(seconds);
  }

  type VJDragPayload = {
    type: 'shader' | 'video' | 'image' | 'threejs' | 'spout' | 'effect' | 'splat' | 'model3d' | 'gpu' | 'text' | 'preset' | 'live-source' | 'synthvision';
    id: string;
    spoutName?: string;
    pluginName?: string;
    effectType?: IntegratedEffectType;
    /** A GPU cell that starts on this shader (the Kinect card: 'depth-fx'). */
    shaderId?: string;
  };

  type MediaTrayMediaPayload = {
    id: string;
    type: 'shader' | 'video' | 'image' | 'threejs' | 'p5js';
    name: string;
    src: string;
    thumbnail?: string;
    shaderCode?: string;
    shaderValues?: Record<string, any>;
    jsAnimation?: JSAnimationSource;
    _assetRef?: any;
    durationSeconds?: number;
    videoWidth?: number;
    videoHeight?: number;
  };

  type MediaTrayLiveSourcePayload = {
    id: string;
    type: 'live-source';
    sourceType: 'spout' | 'webcam' | 'capture' | 'ndi' | 'phone';
    /** A paired phone's feed (sourceType 'phone'). */
    phoneFeedKey?: PhoneFeedKey;
    name: string;
    status?: 'disconnected' | 'connecting' | 'live';
    stream?: MediaStream;
    videoEl?: HTMLVideoElement;
    thumbnail?: string;
    spoutSenderName?: string;
    ndiSourceName?: string;
  };

  type MediaTrayPluginPayload = {
    id: string;
    type: 'effect';
    name: string;
    pluginName?: string;
    src?: string;
    effectType?: IntegratedEffectType;
    effectSource?: IntegratedEffectSource;
  };

  type MediaTrayCreatorPayload = {
    id: 'gpu-shader' | 'text-creator' | 'performer';
    type: 'gpu' | 'text' | 'synthvision';
    name: string;
    src: 'gpu-layer' | 'text-layer' | 'performer';
    /** GPU cells only: the shader to start on instead of the default. */
    shaderId?: string;
  };

  type MediaTrayPresetPayload = {
    id: string;
    type: 'preset';
    name?: string;
  };

  type MediaTrayDropPayload = MediaTrayMediaPayload | MediaTrayLiveSourcePayload | MediaTrayPluginPayload | MediaTrayCreatorPayload | MediaTrayPresetPayload;

  // Drag state for clips
  let draggedClip: VJDragPayload | null = null;
  // Cells now carry a bank tag so cross-deck drag/drop works correctly when
  // the crossfader is on (drag from Bank A cell → Bank B cell, etc.)
  let dragOverCell: { layer: number; column: number; bank: VJDeck } | null = null;
  let dragSourceCell: { layer: number; column: number; bank: VJDeck } | null = null;
  type VJCellPress = {
    pointerId: number;
    layer: number;
    column: number;
    bank: VJDeck;
    startX: number;
    startY: number;
    moved: boolean;
  };
  let cellPress: VJCellPress | null = null;
  let cellDragInProgress = false;
  let lastPointerTriggerAt = -Infinity;
  const CELL_PRESS_SLOP_PX = 12;

  // Copy/paste state
  let clipboardClip: VJClip | null = null;
  let cellContextMenu: { x: number; y: number; layer: number; column: number; bank: VJDeck } | null = null;
  /** A cell being renamed from its menu: where, and the name being typed. */
  let cellRename: { x: number; y: number; layer: number; column: number; bank: VJDeck; value: string } | null = null;
  function startCellRename() {
    if (!cellContextMenu) return;
    const clip = deckGrid(cellContextMenu.bank)[cellContextMenu.layer]?.[cellContextMenu.column];
    if (clip) cellRename = { ...cellContextMenu, value: clip.name };
    cellContextMenu = null;
  }
  function commitCellRename() {
    if (!cellRename) return;
    const { layer, column, bank, value } = cellRename;
    const clip = deckGrid(bank)[layer]?.[column];
    const name = value.trim();
    if (clip && name && name !== clip.name) vjClipLauncher.setClip(layer, column, { ...clip, name }, bank);
    cellRename = null;
  }
  // Block-tab right-click context menu — gives quick access to "Save Project"
  // (overwrite the .gha file) plus the existing Rename / Duplicate / Delete
  // actions without forcing the user up to the File menu.
  let blockContextMenu: { x: number; y: number; blockId: string } | null = null;
  // Stage-preset right-click context menu — adds "Update Preset" so the user
  // can overwrite an existing preset with the current scene state instead
  // of having to delete and re-save.
  let stageContextMenu: { x: number; y: number; preset: any } | null = null;
  // Inline rename state for stage presets — double-click the name to
  // enter edit mode. Right-click → Rename still works (prompt-based);
  // this is the discoverable in-place path.
  let stageRenamingPresetId: string | null = null;
  let stageRenameValue = '';
  function startStageRename(preset: any, e: Event) {
    e.stopPropagation();
    stageRenamingPresetId = preset.id;
    stageRenameValue = preset.name;
  }
  function commitStageRename(preset: any) {
    const name = stageRenameValue.trim();
    if (name && name !== preset.name) {
      if (preset._scope === 'global') {
        globalStagePresets.rename(preset.id, name);
      } else {
        project.renameStagePreset(preset.id, name);
      }
    }
    stageRenamingPresetId = null;
    stageRenameValue = '';
  }
  function cancelStageRename() {
    stageRenamingPresetId = null;
    stageRenameValue = '';
  }
  /** Tiny Svelte action — focus + select the input on mount so the
   *  user can type immediately. Used by the inline rename input. */
  function focusOnMount(node: HTMLInputElement) {
    queueMicrotask(() => { node.focus(); node.select(); });
  }
  // Clip-preview panel state — opened from the cell context menu's Edit/Preview item.
  let previewPanel: { layer: number; column: number; clip: VJClip; bank: VJDeck } | null = null;

  // Drag state for layer reordering
  let draggedLayerIndex: number | null = null;
  let dragOverLayerIndex: number | null = null;

  // Selected layer for effects editing
  let selectedLayerIndex: number | null = null;
  let selectedTriggerCell: { row: number; column: number; bank: VJDeck; clipId: string; blockId: string } | null = null;
  // Keep vjClipLauncher store's selectedLayerIndex in sync so keyframe timeline can pick it up
  $: vjClipLauncher.setSelectedLayerIndex(selectedLayerIndex);

  // Media tab (matching mapping mode tabs)
  let vjMediaTab: 'shaders' | 'js' | 'library' | 'videos' | 'images' | 'sources' | 'plugins' | 'maps' = 'shaders';

  // When MAP sub-mode engages, open the media tray on the Maps tab. MAP
  // rows also take ordinary clips, so every other tab stays available.
  // When LEAVING MAP, if the user was still pointed at Maps, fall back to
  // Shaders since Maps is hidden outside MAP mode.
  let vjMediaTabMapMode = false;
  $: {
    const mapMode = $vjClipLauncher.mapMode;
    if (mapMode && !vjMediaTabMapMode) vjMediaTab = 'maps';
    vjMediaTabMapMode = mapMode;
  }
  $: if (!$vjClipLauncher.mapMode && vjMediaTab === 'maps') {
    vjMediaTab = 'shaders';
  }

  // AI generator state
  let vjShowAIGenerator = false;
  let vjShowVideoGenerator = false;

  // Shader params overlay visibility
  let showShaderParams = true;

  // Get the current effects list based on the active effects tab.
  // Reads from the deck the parameter panel is currently following
  // (Bank A by default, Bank B when crossfader is on + selectedDeck === 'B').
  $: currentEffects = (() => {
    // Pull paramLayerStates / paramClipGrid as locals so Svelte tracks the
    // dependency on $vjClipLauncher properly.
    const _states = paramLayerStates;
    const _grid = paramClipGrid;
    if (effectsTab === 'composition') {
      return $vjClipLauncher.compositionEffects;
    } else if (effectsTab === 'clip') {
      if (selectedLayerIndex === null) return [];
      const activeCol = _states[selectedLayerIndex].activeColumn;
      if (activeCol === null) return [];
      const clip = _grid[selectedLayerIndex][activeCol];
      return clip?.effects || [];
    } else {
      // layer
      return selectedLayerState?.effects || [];
    }
  })();
  $: nativeInventoryLocked = NATIVE_ENGINE_ONLY && Boolean($settings.experimental?.outputNativeCore);
  $: effectChainWarning = nativeInventoryLocked ? nativeEffectChainWarning(
    effectsTab === 'composition' ? currentEffects : [
      ...(selectedLayerState?.activeClip?.effects ?? []),
      ...(selectedLayerState?.effects ?? []),
    ],
  ) : null;

  function nativeEffectPending(effectType: EffectType | string): boolean {
    return nativeInventoryLocked && !isNativeSelectableEffect(effectType);
  }

  function toggleVJEffectIfNativeReady(effect: Effect) {
    if (nativeEffectPending(effect.type) && !effect.enabled) return;
    toggleEffect(effect.id);
  }

  // Get label for current effects tab context
  $: effectsTabLabel = (() => {
    const _states = paramLayerStates;
    const _grid = paramClipGrid;
    const deckTag = $vjClipLauncher.crossfaderEnabled ? ` (Deck ${paramDeck})` : '';
    if (effectsTab === 'composition') return 'COMPOSITION FX';
    if (effectsTab === 'led') return 'LED FX';
    if (effectsTab === 'clip') {
      if (selectedLayerIndex === null) return 'CLIP FX';
      const activeCol = _states[selectedLayerIndex].activeColumn;
      const clip = activeCol !== null ? _grid[selectedLayerIndex][activeCol] : null;
      return clip ? `CLIP: ${clip.name}${deckTag}` : 'CLIP FX';
    }
    return selectedLayerIndex !== null ? `LAYER ${selectedLayerIndex + 1} FX${deckTag}` : 'LAYER FX';
  })();

  // Track active clip ID to force shader params re-render when clip changes.
  $: activeClipId = selectedLayerIndex !== null ? paramLayerStates[selectedLayerIndex]?.activeClip?.id : null;
  // We no longer clear modulations on clip switch — modulations are
  // now keyed by clip ID (vjc:CLIPID:paramName) so they automatically
  // become inactive when the clip leaves the deck and resume when
  // the user re-fires it. That's the perform-ready behavior — set
  // a clip up with its automation once, trigger it whenever, the
  // automation just plays alongside without bleeding into other clips.
  // Base values are also keyed per-bank-per-layer-per-param so they
  // were never the right place for clip-switch invalidation anyway;
  // the per-clip mod path captures fresh base on each (re-)activation.
  let _prevActiveClipId: string | null = null;
  $: {
    if (activeClipId !== _prevActiveClipId) {
      _prevActiveClipId = activeClipId ?? null;
    }
  }
  // Force re-parse shader inputs when clip changes
  $: selectedClipShaderInputs = (() => {
    if (selectedLayerIndex === null) return [];
    // Reference activeClipId to make this reactive to clip changes
    void activeClipId;
    // Note and visual voice inputs are played by the music studio every frame, not set by hand.
    // Music motion inputs are fed by Music motion, not set by hand.
    return getActiveShaderInputs(selectedLayerIndex).filter((input) => !isNoteDrivenInput(input.NAME) && !isVoiceDrivenInput(input.NAME) && !isMusicMotionInput(input.NAME));
  })();
  // Music motion sees every input, so it knows a shader made for it.
  $: selectedClipMotionInputs = (() => {
    if (selectedLayerIndex === null) return [];
    void activeClipId;
    return getActiveShaderInputs(selectedLayerIndex);
  })();

  // Audio-ready badge: true if current shader uses audio uniforms
  $: clipIsAudioReady = (() => {
    if (selectedLayerIndex === null) return false;
    const clip = paramLayerStates[selectedLayerIndex]?.activeClip;
    return (clip as any)?._isAudioReady === true;
  })();

  // Saved items
  $: savedShaders = $shaderLibrary.shaders;
  $: savedVideos = $videoLibrary.videos;

  // --- Live Sources for VJ ---
  interface VJLiveSource {
    id: string;
    name: string;
    type: 'spout' | 'webcam' | 'capture' | 'ndi';
    spoutSenderName?: string;
    /** For NDI sources, the discovered sender name (used by the
     *  native addon's createReceiver). Spout uses the sender name
     *  directly in `name` so doesn't need this field. */
    ndiSourceName?: string;
    status: 'disconnected' | 'connecting' | 'live';
    stream?: MediaStream;
    videoEl?: HTMLVideoElement;
  }

  type VJScreenSource = ScreenCaptureSource;

  let vjLiveSources: VJLiveSource[] = [];
  let mediaTrayLiveSources: MediaTrayLiveSourcePayload[] = [];
  let vjScreenPickerOpen = false;
  let vjScreenPickerSources: VJScreenSource[] = [];
  let vjScreenPickerLoading = false;

  function disposeVjLiveSource(source: VJLiveSource) {
    try { source.stream?.getTracks().forEach(track => { track.onended = null; track.stop(); }); } catch {}
    if (source.videoEl) {
      try { source.videoEl.pause(); } catch {}
      try { source.videoEl.srcObject = null; } catch {}
      try { source.videoEl.removeAttribute('src'); } catch {}
      try { source.videoEl.load(); } catch {}
    }
    // Native live-capture sessions must be released on the addon side too —
    // both webcam and screen sessions on Windows/macOS. Otherwise MF /
    // DesktopDuplication holds the device or the duplication open, which on
    // Windows blocks the next start of the same capture with an "already in
    // use" error.
    const nativeSessionId = (source as any).nativeSessionId;
    if (nativeSessionId && isDesktopApp) {
      void invoke('native_live_capture_stop', { sessionId: String(nativeSessionId) }).catch(() => {});
    }
  }

  function stopAllVjLiveSources() {
    for (const source of vjLiveSources) disposeVjLiveSource(source);
    vjLiveSources = [];
  }

  /** Close every live input except those a playing clip still shows. */
  function stopUnusedVjLiveSources(playing: (VJClip | null | undefined)[]) {
    const used = liveSourceIdsInUse(vjLiveSources, playing);
    for (const source of vjLiveSources) if (!used.has(source.id)) disposeVjLiveSource(source);
    vjLiveSources = vjLiveSources.filter((source) => used.has(source.id));
  }

  /** Clips still playing on either deck. */
  function playingVjClips(): VJClip[] {
    const state = get(vjClipLauncher);
    return [...state.layerStates, ...state.bankBLayerStates].map((ls) => ls.activeClip).filter((c): c is VJClip => !!c);
  }

  // VJ mode was left while a show takeover kept rows playing: their live
  // inputs and Performer stay until the takeover no longer needs the VJ
  // (the launcher stops the rows then), unless VJ mode is open again.
  let leaveCleanupPending = false;
  $: if (leaveCleanupPending && ($vjClipLauncher.isOpen || !$vjClipLauncher.takeoverLive)) finishLeaveCleanup($vjClipLauncher.isOpen);
  function finishLeaveCleanup(reopened: boolean) {
    leaveCleanupPending = false;
    if (reopened) return;
    try { stopUnusedVjLiveSources(playingVjClips()); } catch (err) { console.warn('[VJPanel] live source cleanup failed:', err); }
    try { vjClipLauncher.clearSynthVisionClips(); } catch (err) { console.warn('[VJPanel] synthvision cleanup failed:', err); }
    showPerformer = false;
    performerStarted = false;
  }

  function closeVjScreenPicker() {
    vjScreenPickerOpen = false;
    vjScreenPickerSources = [];
    vjScreenPickerLoading = false;
  }

  function vjLiveSourceIconLabel(source: VJLiveSource): string {
    if (source.type === 'webcam') return 'CAM';
    if (source.type === 'capture') return 'SCR';
    if (source.type === 'ndi') return 'NDI';
    return getTextureShareLabel().slice(0, 3).toUpperCase();
  }

  function vjSpoutSenderName(source: VJLiveSource): string {
    return source.spoutSenderName
      || source.name.replace(`${getTextureShareLabel()}: `, '').replace('Spout: ', '').trim();
  }

  function createVJClipFromLiveSource(source: VJLiveSource): VJClip | null {
    const id = generateUUID();
    if (source.type === 'webcam' || source.type === 'capture') {
      // Under NATIVE_ENGINE_ONLY there is no browser videoEl — the capture
      // frames arrive as shared textures polled from win_capture_addon /
      // live_capture_addon. The sync recognises `live://webcam|capture/<id>`
      // and drives the addon via `native_live_capture_texture_info`, so a
      // missing videoEl is expected and must NOT block the clip.
      if (!source.videoEl && !isDesktopApp) return null;
      return {
        id,
        type: 'video',
        name: source.name,
        src: `live://${source.type}/${source.id}`,
        videoElement: source.videoEl,
        playbackMode: 'loop',
        isPlaying: true,
        mirrorX: source.type === 'webcam',
      };
    }

    if (source.type === 'spout') {
      const senderName = vjSpoutSenderName(source);
      if (!senderName) return null;
      return {
        id,
        type: 'spout',
        name: source.name,
        src: senderName,
        spoutSource: senderName,
      };
    }

    if (source.type === 'ndi') {
      const senderName = source.ndiSourceName?.trim();
      if (!senderName) return null;
      return {
        id,
        type: 'spout',
        name: source.name,
        src: senderName,
        ndiSource: {
          senderName,
          width: 1920,
          height: 1080,
        },
      };
    }

    return null;
  }

  function handleMediaTrayLiveSourcesChange(sources: MediaTrayLiveSourcePayload[]) {
    mediaTrayLiveSources = sources;
  }

  function windowMediaTrayLiveSources(): MediaTrayLiveSourcePayload[] {
    const sources = (window as any).__ghostVJMediaTrayLiveSources;
    return Array.isArray(sources) ? sources : [];
  }

  function findMediaTrayLiveSource(sourceId: string): MediaTrayLiveSourcePayload | null {
    return mediaTrayLiveSources.find((source) => source.id === sourceId)
      || windowMediaTrayLiveSources().find((source) => source.id === sourceId)
      || null;
  }

  function ensureMediaTrayLiveVideoElement(source: MediaTrayLiveSourcePayload): HTMLVideoElement | undefined {
    if (source.videoEl) return source.videoEl;
    if (!source.stream) return undefined;
    const videoEl = document.createElement('video');
    videoEl.srcObject = source.stream;
    videoEl.muted = true;
    videoEl.playsInline = true;
    videoEl.autoplay = true;
    videoEl.play().catch(() => {});
    source.videoEl = videoEl;
    return videoEl;
  }

  function mediaTraySourceAsVJLiveSource(source: MediaTrayLiveSourcePayload): VJLiveSource {
    const videoEl = (source.sourceType === 'webcam' || source.sourceType === 'capture')
      ? ensureMediaTrayLiveVideoElement(source)
      : source.videoEl;
    return {
      id: source.id,
      name: source.name,
      // Phone feeds never get here (createVJClipFromMediaTrayLiveSource).
      type: source.sourceType as VJLiveSource['type'],
      status: source.status ?? 'live',
      stream: source.stream,
      videoEl,
      spoutSenderName: source.spoutSenderName,
      ndiSourceName: source.ndiSourceName,
    };
  }

  function createVJClipFromMediaTrayLiveSource(source: MediaTrayLiveSourcePayload): VJClip | null {
    if (source.sourceType === 'phone') {
      // The cell names the feed, so it shows the phone's picture whenever
      // that feed is on the desktop, and "Phone camera disconnected" otherwise.
      const feed = source.phoneFeedKey ? phoneFeedSummaries().get(source.phoneFeedKey) : undefined;
      return feed ? phoneFeedClip(feed, generateUUID()) : null;
    }
    return createVJClipFromLiveSource(mediaTraySourceAsVJLiveSource(source));
  }

  function isMediaTrayLiveSourceInUse(sourceId: string): boolean {
    const source = findMediaTrayLiveSource(sourceId);
    const sourceType = source?.sourceType;
    const senderName = source?.spoutSenderName || source?.ndiSourceName || '';
    const candidates = new Set([
      `live://${sourceType ?? 'webcam'}/${sourceId}`,
      `live://webcam/${sourceId}`,
      `live://capture/${sourceId}`,
      `live://spout/${sourceId}`,
      `live://ndi/${sourceId}`,
      sourceId,
      senderName,
    ].filter(Boolean));

    const grids = [deckGrid('A'), deckGrid('B')];
    return grids.some((grid) => grid.some((row) => row.some((clip) => {
      if (!clip) return false;
      if (candidates.has(clip.src) || (clip.spoutSource && candidates.has(clip.spoutSource))) return true;
      if (clip.ndiSource?.senderName && candidates.has(clip.ndiSource.senderName)) return true;
      return false;
    })));
  }

  function activeVJDeckForAdd(): VJDeck {
    return $vjClipLauncher.crossfaderEnabled ? $vjClipLauncher.selectedDeck : 'A';
  }

  function findNextEmptyVJCell(bank: VJDeck): { layer: number; column: number } | null {
    const grid = deckGrid(bank);
    const startLayer = selectedLayerIndex ?? 0;
    const layerOrder = [
      startLayer,
      ...layerIndices.filter((idx) => idx !== startLayer),
    ];
    for (const layer of layerOrder) {
      for (const column of columnIndices) {
        if (!grid[layer]?.[column]) return { layer, column };
      }
    }
    return null;
  }

  function findNextEmptyVJColumn(layerIndex: number, bank: VJDeck): number | null {
    const row = deckGrid(bank)[layerIndex];
    if (!row) return null;
    for (const column of columnIndices) {
      if (!row[column]) return column;
    }
    return null;
  }

  function placeMediaTrayPayloadOnLayer(payload: MediaTrayDropPayload, layerIndex: number, bank: VJDeck): boolean {
    // A full row grows a column rather than refusing the drop.
    const column = findNextEmptyVJColumn(layerIndex, bank) ?? nextRowColumn(layerIndex, -1, bank);
    if (column === null) {
      showToast('That VJ layer has no more columns.', 'warning');
      return true;
    }

    const clip = createVJClipFromMediaTrayPayload(payload);
    if (!clip) {
      showToast('That source is not ready for the VJ deck yet.', 'warning');
      return true;
    }

    vjClipLauncher.setClip(layerIndex, column, clip, bank);
    selectedLayerIndex = layerIndex;
    showShaderParams = true;
    if ($vjClipLauncher.crossfaderEnabled) vjClipLauncher.setSelectedDeck(bank);
    return true;
  }

  function mediaTrayPayloadFromDataTransfer(dataTransfer: DataTransfer | null): MediaTrayDropPayload | null {
    const runtimePayload = (window as any).__ghostVJMediaTrayDragPayload as MediaTrayDropPayload | undefined;
    const raw = dataTransfer?.getData('application/x-ghost-media-source');
    if (!raw) {
      return runtimePayload && typeof runtimePayload.type === 'string' && typeof runtimePayload.id === 'string'
        ? runtimePayload
        : null;
    }
    try {
      const payload = JSON.parse(raw) as MediaTrayDropPayload;
      if (payload && typeof payload.type === 'string' && typeof payload.id === 'string') {
        if (payload.type === 'live-source' && runtimePayload?.type === 'live-source' && runtimePayload.id === payload.id) {
          return runtimePayload;
        }
        return payload;
      }
    } catch {
      return runtimePayload && typeof runtimePayload.type === 'string' && typeof runtimePayload.id === 'string'
        ? runtimePayload
        : null;
    }
    return runtimePayload && typeof runtimePayload.type === 'string' && typeof runtimePayload.id === 'string'
      ? runtimePayload
      : null;
  }

  function addLiveSourceToDeck(source: VJLiveSource, bank: VJDeck = activeVJDeckForAdd()) {
    const target = findNextEmptyVJCell(bank);
    const clip = createVJClipFromLiveSource(source);
    if (!target || !clip) return;
    vjClipLauncher.setClip(target.layer, target.column, clip, bank);
    selectedLayerIndex = target.layer;
    if ($vjClipLauncher.crossfaderEnabled) vjClipLauncher.setSelectedDeck(bank);
  }

  function addMediaTrayPayloadToDeck(payload: MediaTrayDropPayload, bank: VJDeck = activeVJDeckForAdd()) {
    const target = findNextEmptyVJCell(bank);
    if (!target) {
      showToast('No empty VJ deck slot available.', 'warning');
      return;
    }

    const clip = createVJClipFromMediaTrayPayload(payload);
    if (!clip) {
      showToast('That source is not ready for the VJ deck yet.', 'warning');
      return;
    }

    vjClipLauncher.setClip(target.layer, target.column, clip, bank);
    selectedLayerIndex = target.layer;
    showShaderParams = true;
    if ($vjClipLauncher.crossfaderEnabled) vjClipLauncher.setSelectedDeck(bank);
  }

  function handleLiveSourceDragStart(e: DragEvent, source: VJLiveSource) {
    if (source.status !== 'live') return;
    handleDragStart(e, { type: 'live-source', id: source.id, pluginName: source.name });
  }

  // NDI source discovery state. The native addon's findSources is
  // polled on an interval — the underlying NDIlib finder runs an
  // mDNS scan in the background and we just sample its current
  // result list. The 2s cadence is enough for users to notice when
  // a new sender comes online without flooding IPC.
  let vjDetectedNdiSources: { name: string; url: string }[] = [];
  let vjNdiScanInterval: ReturnType<typeof setInterval> | null = null;
  let vjNdiAvailable = false;
  let vjNdiChecked = false;
  let vjNdiScanning = false;
  let vjNdiStatusHint = 'Open an NDI® sender in another app on this machine or network';
  async function vjStartNdiScan() {
    const api = getNdiBridge();
    if (!api) {
      vjNdiChecked = true;
      vjNdiAvailable = false;
      vjDetectedNdiSources = [];
      vjNdiStatusHint = 'NDI® is optional and not bundled in this build';
      return;
    }
    try {
      const avail = await api.available();
      vjNdiChecked = true;
      vjNdiAvailable = !!avail?.available;
      if (!vjNdiAvailable) {
        vjDetectedNdiSources = [];
        vjNdiStatusHint = avail?.error || 'Install NDI and restart Ghost Arcade';
      }
    } catch {
      vjNdiChecked = true;
      vjNdiAvailable = false;
      vjDetectedNdiSources = [];
      vjNdiStatusHint = 'Install NDI and restart Ghost Arcade';
    }
    // VJ may have closed while availability was being checked.
    if (!vjNdiAvailable || !vjPanelOpen) return;
    if (vjNdiScanInterval) return;
    const tick = async () => {
      vjNdiScanning = true;
      try {
        const found = await api.findSources();
        vjDetectedNdiSources = (Array.isArray(found) ? found : [])
          .map((src: any) => ({
            name: String(typeof src === 'string' ? src : src?.name || '').trim(),
            url: typeof src === 'object' && src?.url ? String(src.url) : '',
          }))
          .filter((src: { name: string }) => src.name.length > 0);
        vjNdiStatusHint = 'Open an NDI® sender in another app on this machine or network';
      } catch (err) {
        vjNdiStatusHint = err instanceof Error ? err.message : String(err);
      } finally {
        vjNdiScanning = false;
      }
    };
    void tick();
    vjNdiScanInterval = setInterval(tick, 2000);
  }
  function vjStopNdiScan() {
    if (vjNdiScanInterval) { clearInterval(vjNdiScanInterval); vjNdiScanInterval = null; }
  }
  // The panel stays mounted while VJ is closed. Poll for NDI senders (so the
  // Sources tab follows senders coming and going) only while it is open.
  let vjPanelOpen = false;
  $: vjPanelOpen = $vjClipLauncher.isOpen;
  $: if (vjPanelOpen) void vjStartNdiScan(); else vjStopNdiScan();
  function vjAddNdiSource(sourceName: string) {
    const senderName = sourceName.trim();
    if (!senderName) return;
    const src: VJLiveSource = {
      id: crypto.randomUUID?.() || Date.now().toString(),
      name: `NDI: ${senderName}`,
      type: 'ndi',
      ndiSourceName: senderName,
      status: 'live',
    };
    vjLiveSources = [...vjLiveSources, src];
  }

  async function vjStartWebcam() {
    // Under NATIVE_ENGINE_ONLY the browser videoEl produced by getUserMedia
    // never reaches the compositor (WebGL renderer is disabled). Route
    // through the native live-capture addon instead — it publishes frames as
    // shared textures the render core imports directly.
    if (isDesktopApp) {
      try {
        const sessionId = (crypto.randomUUID?.() || Date.now().toString());
        const result = await invoke<{ ok?: boolean; error?: string }>(
          'native_live_capture_start_camera',
          { sessionId, deviceId: '' },
        );
        if (!result?.ok) throw new Error(result?.error || 'native camera did not start');
        vjLiveSources = [...vjLiveSources, {
          id: sessionId,
          name: 'Webcam',
          type: 'webcam',
          status: 'live',
          nativeSessionId: sessionId,
        } as any];
      } catch (err) {
        console.error('VJ native webcam start failed:', err);
        showToast((err as Error)?.message || 'Could not start camera.', 'error');
      }
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      const videoTrack = stream.getVideoTracks()[0];
      const label = videoTrack.label || 'Webcam';
      const videoEl = document.createElement('video');
      videoEl.srcObject = stream;
      videoEl.muted = true;
      videoEl.playsInline = true;
      videoEl.autoplay = true;
      await videoEl.play();
      vjLiveSources = [...vjLiveSources, {
        id: crypto.randomUUID?.() || Date.now().toString(),
        name: label,
        type: 'webcam',
        status: 'live',
        stream,
        videoEl,
      }];
    } catch (err) {
      console.error('VJ webcam error:', err);
    }
  }

  async function vjStartCapture() {
    if (!screenCaptureSourcePickerAvailable()) return vjStartCaptureBrowserFallback();

    vjShowSpoutPicker = false;
    vjShowNdiPicker = false;
    vjScreenPickerOpen = true;
    vjScreenPickerLoading = true;
    vjScreenPickerSources = [];
    try {
      vjScreenPickerSources = await listScreenCaptureSources({ preferFast: true });
    } catch (err) {
      console.error('VJ capture source list error:', err);
      vjScreenPickerSources = [];
      showToast('Could not list screen capture sources.', 'error');
    } finally {
      vjScreenPickerLoading = false;
    }
  }

  async function vjPickScreenSource(picked: VJScreenSource) {
    closeVjScreenPicker();
    // Same reasoning as vjStartWebcam: the browser videoEl won't reach the
    // native compositor, so hand off to the native live-capture addon.
    if (isDesktopApp) {
      try {
        const sessionId = (crypto.randomUUID?.() || Date.now().toString());
        const result = await invoke<{ ok?: boolean; error?: string }>(
          'native_live_capture_start_screen',
          {
            sessionId,
            sourceId: picked.id,
            displayId: (picked as any).display_id || '',
            kind: (picked as any).kind || 'screen',
          },
        );
        if (!result?.ok) throw new Error(result?.error || 'native screen capture did not start');
        vjLiveSources = [...vjLiveSources, {
          id: sessionId,
          name: picked.name || 'Capture',
          type: 'capture',
          status: 'live',
          nativeSessionId: sessionId,
        } as any];
      } catch (err) {
        console.error('VJ native capture start failed:', err);
        showToast((err as Error)?.message || `Could not capture "${picked.name}".`, 'error');
      }
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          mandatory: {
            chromeMediaSource: 'desktop',
            chromeMediaSourceId: picked.id,
            // Up to 4096 px on each side, in the window's own aspect ratio.
            maxWidth: 4096,
            maxHeight: 4096,
            maxFrameRate: 60,
          },
        } as any,
      });
      const videoTrack = stream.getVideoTracks()[0];
      const label = picked.name || videoTrack.label || 'Capture';
      const videoEl = document.createElement('video');
      videoEl.srcObject = stream;
      videoEl.muted = true;
      videoEl.playsInline = true;
      videoEl.autoplay = true;
      await videoEl.play();
      const src: VJLiveSource = {
        id: crypto.randomUUID?.() || Date.now().toString(),
        name: label,
        type: 'capture',
        status: 'live',
        stream,
        videoEl,
      };
      videoTrack.onended = () => vjStopSource(src.id);
      vjLiveSources = [...vjLiveSources, src];
    } catch (err) {
      console.error('VJ capture source error:', err);
      showToast(`Could not capture "${picked.name}".`, 'error');
    }
  }

  async function vjStartCaptureBrowserFallback() {
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { cursor: 'always' } as any,
        audio: false,
      });
      const videoTrack = stream.getVideoTracks()[0];
      const label = videoTrack.label || 'Screen Capture';
      const videoEl = document.createElement('video');
      videoEl.srcObject = stream;
      videoEl.muted = true;
      videoEl.playsInline = true;
      videoEl.autoplay = true;
      await videoEl.play();
      const src: VJLiveSource = {
        id: generateUUID(),
        name: label,
        type: 'capture',
        status: 'live',
        stream,
        videoEl,
      };
      videoTrack.onended = () => vjStopSource(src.id);
      vjLiveSources = [...vjLiveSources, src];
    } catch (err) {
      if ((err as any).name !== 'AbortError') console.error('VJ capture fallback error:', err);
    }
  }

  let vjShowSpoutPicker = false;
  let vjShowNdiPicker = false;
  let vjSpoutInput = '';
  let vjDetectedSpoutSenders: string[] = [];
  let vjTextureShareAvailable = true;
  let vjTextureShareHint = `Open a ${getTextureShareLabel()} sender in another app`;

  async function vjScanSpout() {
    const { invoke: bridgeInvoke, isDesktopApp } = await import('$lib/bridge');
    if (isDesktopApp) {
      try {
        const info = await bridgeInvoke<{
          label: string;
          available: boolean;
          error?: string | null;
        }>('texture_share_info');
        vjTextureShareAvailable = !!info.available;
        vjTextureShareHint = info.available
          ? `Open a ${info.label} sender in another app`
          : (info.error || `${info.label} native addon unavailable`);
        if (!info.available) {
          vjDetectedSpoutSenders = [];
          return;
        }
        vjDetectedSpoutSenders = await bridgeInvoke('spout_list_senders');
      } catch (err) {
        console.warn('VJ Spout scan failed:', err);
        vjTextureShareAvailable = false;
        vjTextureShareHint = err instanceof Error ? err.message : String(err);
        vjDetectedSpoutSenders = [];
      }
    } else {
      vjDetectedSpoutSenders = [];
    }
  }

  function vjAddSpoutInput(name: string) {
    const src: VJLiveSource = {
      id: crypto.randomUUID?.() || Date.now().toString(),
      name: `${getTextureShareLabel()}: ${name}`,
      type: 'spout',
      spoutSenderName: name,
      status: 'connecting',
    };
    vjLiveSources = [...vjLiveSources, src];
    setTimeout(() => {
      vjLiveSources = vjLiveSources.map(s =>
        s.id === src.id ? { ...s, status: 'live' as const } : s
      );
    }, 1500);
  }

  function vjStopSource(id: string) {
    const s = vjLiveSources.find(s => s.id === id);
    if (s) disposeVjLiveSource(s);
    vjLiveSources = vjLiveSources.filter(s => s.id !== id);
  }

  // Three.js items (built-in)
  interface ThreeJSItem {
    id: string;
    name: string;
    src: string;
    thumbnail?: string;
  }

  const bundledVJThreeJSItems: Array<{ id: string; folder: string; name: string; url: string; thumbnail?: string }> =
    bundledThreeJSItems as any;

  // Default JS animation items that ship with every build. This mirrors
  // MediaTray's virtual:threejs-bundles catalog so VJ sees the same built-ins.
  const fallbackThreeJSItems: ThreeJSItem[] = [
    {
      id: 'threejs-embryo',
      name: 'Embryo',
      src: `${import.meta.env.BASE_URL}threejs/embryo/index.html`,
      thumbnail: undefined,
    },
  ];

  const defaultThreeJSItems: ThreeJSItem[] =
    bundledVJThreeJSItems.length > 0
      ? bundledVJThreeJSItems.map((def) => ({
          id: def.id,
          name: def.name,
          src: def.url,
          // The page's shipped thumb.jpg, as the JS tab shows it. Without it
          // every page was loaded and run in the background to capture one.
          thumbnail: def.thumbnail,
        }))
      : fallbackThreeJSItems;

  let threejsItems: ThreeJSItem[] = [...defaultThreeJSItems];

  // Generate thumbnail from Three.js iframe
  async function generateThreeJSThumbnail(src: string): Promise<string | undefined> {
    return new Promise((resolve) => {
      const iframe = document.createElement('iframe');
      iframe.style.cssText = 'position: absolute; left: -9999px; top: -9999px; width: 320px; height: 180px; border: none;';
      iframe.src = src;
      document.body.appendChild(iframe);

      // Give it time to render
      setTimeout(() => {
        try {
          const iframeDoc = iframe.contentDocument || iframe.contentWindow?.document;
          if (iframeDoc) {
            const iframeCanvas = iframeDoc.querySelector('canvas');
            if (iframeCanvas) {
              const thumbCanvas = document.createElement('canvas');
              thumbCanvas.width = 160;
              thumbCanvas.height = 90;
              const ctx = thumbCanvas.getContext('2d');
              if (ctx) {
                ctx.drawImage(iframeCanvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
                resolve(thumbCanvas.toDataURL('image/jpeg', 0.7));
              } else {
                resolve(undefined);
              }
            } else {
              resolve(undefined);
            }
          } else {
            resolve(undefined);
          }
        } catch (err) {
          // Cross-origin or other error
          console.warn('Could not generate Three.js thumbnail:', err);
          resolve(undefined);
        } finally {
          document.body.removeChild(iframe);
        }
      }, 2000); // Wait 2 seconds for Three.js to render
    });
  }

  // Load shaders on mount
  onMount(() => {
    window.addEventListener('midi-stage-preset', stagePresetHandler);
    window.addEventListener('midi-vj-rec', midiRecHandler);
    window.addEventListener('vj-stage-effect-hold', stageEffectHoldHandler);

    const init = async () => {
      try {
        const response = await fetch('./ISF/manifest.json');
        const manifest = await response.json();

        const loadedShaders: ShaderItem[] = [];

        // Support both v1 (flat array) and v2 (objects with metadata) manifest formats
        const entries: Array<{ file: string; defaults?: Record<string, any> }> =
          manifest.version === 2
            ? manifest.shaders.filter((s: any) => s.enabled !== false)
            : manifest.shaders.map((f: string) => ({ file: f }));

        for (const entry of entries) {
          const filename = entry.file;
          try {
            const encodedPath = filename.split('/').map(encodeURIComponent).join('/');
            const shaderResponse = await fetch(`./ISF/${encodedPath}`);
            const shaderCode = await shaderResponse.text();
            const parsed = parseISF(shaderCode);

            const shaderItem: ShaderItem = {
              id: generateUUID(),
              name: filename.replace('.fs', '').replace('DM-', ''),
              src: `./ISF/${encodedPath}`,
              shaderCode,
              inputs: parsed.metadata.INPUTS as ISFInputDef[],
              values: {},
            };

            for (const input of shaderItem.inputs) {
              if (input.TYPE !== 'image') {
                // Apply manifest default overrides if present
                const manifestDefault = entry.defaults?.[input.NAME];
                shaderItem.values[input.NAME] = manifestDefault !== undefined
                  ? manifestDefault
                  : getInputDefault(input);
              }
            }

            loadedShaders.push(shaderItem);
          } catch (err) {
            console.warn(`Failed to load shader ${filename}:`, err);
          }
        }

        shaders = loadedShaders;
        shadersLoading = false;

        // Generate shader thumbnails in background. Only between frames
        // (they render and encode on this thread, and the first opening of
        // a fresh profile makes one per library shader, often mid-set), and
        // the list redraws every few thumbnails rather than after each one.
        const idle = () => new Promise<void>((resolve) => {
          const ric = (window as any).requestIdleCallback as ((cb: () => void, opts?: { timeout: number }) => number) | undefined;
          if (ric) ric(() => resolve(), { timeout: 500 });
          else setTimeout(resolve, 16);
        });
        let pendingThumbs = 0;
        for (const shader of shaders) {
          try {
            await idle();
            shader.thumbnail = await generateShaderThumbnail(shader.shaderCode, 0.5);
            if (++pendingThumbs >= 8) { pendingThumbs = 0; shaders = [...shaders]; }
          } catch (err) {}
        }
        if (pendingThumbs) shaders = [...shaders];

        // Generate Three.js thumbnails in background
        for (let i = 0; i < threejsItems.length; i++) {
          const item = threejsItems[i];
          if (!item.thumbnail) {
            try {
              await idle();
              const thumbnail = await generateThreeJSThumbnail(item.src);
              if (thumbnail) {
                threejsItems[i] = { ...item, thumbnail };
                threejsItems = [...threejsItems]; // Trigger reactivity
              }
            } catch (err) {}
          }
        }
      } catch (err) {
        console.error('Failed to load shaders:', err);
        shadersLoading = false;
      }
    };

    init();

    // Listen for MIDI macro events (dispatched by midiRouter for component-local macro state)
    const handleMidiMacro = (e: Event) => {
      const { macro, value } = (e as CustomEvent).detail;
      if (macro === 1) onVJMacro1Change(value);
      else if (macro === 2) onVJMacro2Change(value);
    };
    window.addEventListener('midi-vj-macro', handleMidiMacro);

    return () => {
      window.removeEventListener('midi-vj-macro', handleMidiMacro);
    };
  });

  // === Audio State ===
  // Audio source orchestration moved into AudioInputPicker.svelte (single
  // source of truth across mapping / VJ / Performer modes). VJAudioBar still
  // accepts a setAudioSource prop for backward compat (it's not rendered
  // here anymore — see header above), so we keep this thin shim wired to
  // the same store calls.
  async function setAudioSource(source: 'none' | 'microphone' | 'system') {
    if (source === 'none') {
      await audioStore.stop();
    } else if (source === 'microphone') {
      await audioStore.stop();
      await audioStore.startMicrophone();
    } else if (source === 'system') {
      await audioStore.stop();
      await audioStore.startSystemAudio();
    }
  }
  // Suppress unused-function warning since the strip that called this is gone.
  void setAudioSource;

  function handleTapTempo() {
    audioStore.tapTempo();
  }

  function clearTapTempo() {
    audioStore.clearManualBPM();
  }

  // Close VJ mode
  function closeVJMode() {
    console.log('[VJPanel] closeVJMode: start');
    closeVjScreenPicker();

    // First make the workspace and renderer leave VJ. Cleanup below is
    // best-effort; it must never leave the overlay visible or VJ output live.
    // Rows a show takeover is showing keep playing until it is handed back.
    try { vjClipLauncher.stopAllForLeave(); } catch (err) { console.warn('[VJPanel] stopAll failed during close:', err); }
    try { vjClipLauncher.setLive(false); } catch (err) { console.warn('[VJPanel] setLive(false) failed during close:', err); }
    try { vjClipLauncher.setOpen(false, { fromWorkspace: true }); } catch (err) { console.warn('[VJPanel] setOpen(false) failed during close:', err); }
    try { workspace.closeAll(); } catch (err) { console.warn('[VJPanel] workspace close failed during close:', err); }

    try { modulationEngine.stop(); } catch (err) { console.warn('[VJPanel] modulation stop failed:', err); }
    try { performanceStore.stop(); } catch (err) { console.warn('[VJPanel] performance stop failed:', err); }
    try { releaseAllStageEffectHolds(); } catch (err) { console.warn('[VJPanel] stage effect hold cleanup failed:', err); }
    // Only rows a show takeover is showing are still playing now. Their
    // live inputs (camera, screen, NDI, Spout) and, on Performer's row,
    // Performer itself keep running until the takeover hands them back.
    const kept = playingVjClips();
    const performerRow = $synthVisionStore.assignedLayer;
    const state = get(vjClipLauncher);
    const keepPerformer = performerStarted && performerRow !== null
      && (!!state.layerStates[performerRow]?.activeClip || !!state.bankBLayerStates[performerRow]?.activeClip);
    try { stopUnusedVjLiveSources(kept); } catch (err) { console.warn('[VJPanel] live source cleanup failed:', err); }
    try { vjClipLauncher.clearRuntimeSourceCache(); } catch (err) { console.warn('[VJPanel] runtime source cache cleanup failed:', err); }
    if (!keepPerformer) {
      try {
        // Clear synthvision clips after VJ is no longer live so stale
        // performer textures cannot keep feeding the renderer.
        vjClipLauncher.clearSynthVisionClips();
        console.log('[VJPanel] closeVJMode: synthvision clips cleared');
      } catch (err) {
        console.warn('[VJPanel] synthvision cleanup failed:', err);
      }
    }
    showPerformer = false;
    if (!keepPerformer) performerStarted = false;
    leaveCleanupPending = kept.length > 0;
    console.log(`[VJPanel] closeVJMode: performer ${keepPerformer ? 'kept for a show takeover' : 'destroyed'}`);
    console.log('[VJPanel] closeVJMode: VJ closed');
  }

  function handleExitVJClick(e?: MouseEvent) {
    e?.preventDefault();
    e?.stopPropagation();
    closeVJMode();
  }

  // === Shader Parameter Controls ===
  // Cache parsed ISF inputs per shader code hash to avoid re-parsing every frame
  let cachedShaderInputs: Map<string, ISFInput[]> = new Map();

  function getActiveShaderInputs(layerIndex: number): ISFInput[] {
    // Reads from whichever deck the parameter panel is following — Bank A
    // by default, Bank B when crossfader is on + selectedDeck === 'B'.
    const clip = paramLayerStates[layerIndex]?.activeClip;
    if (!clip || clip.type !== 'shader' || !clip.shaderCode) return [];

    // Use clip ID + first 64 chars as cache key to distinguish different shaders
    const cacheKey = clip.id + ':' + clip.shaderCode.substring(0, 64);
    if (cachedShaderInputs.has(cacheKey)) {
      const cached = cachedShaderInputs.get(cacheKey)!;
      // Re-register param ranges every time so they stay fresh after
      // shader / mode switches. Namespace under the CLIP ID so
      // mapping-mode ranges or other VJ shaders can't clobber this
      // shader's range entries on mode switch.
      registerParamRanges(layerIndex, cached, 'vj', clip.id);
      return cached;
    }

    // Parse the ISF metadata from shader code
    try {
      const parsed = parseISF(clip.shaderCode);
      const inputs = parsed.metadata.INPUTS.filter(
        i => i.TYPE !== 'image' && i.TYPE !== 'audio' && i.TYPE !== 'audioFFT'
      );
      cachedShaderInputs.set(cacheKey, inputs);
      // Register param ranges in the per-clip namespace.
      registerParamRanges(layerIndex, inputs, 'vj', clip.id);
      // Ensure all float/long params have their DEFAULT written to shaderValues
      // so modulation can find a base value even if the user hasn't moved the slider
      // (one store update for all of them; showing the params is not an edit
      // to the project).
      const defaults: Record<string, number> = {};
      for (const inp of inputs) {
        if ((inp.TYPE === 'float' || inp.TYPE === 'long') && inp.DEFAULT !== undefined) {
          const current = clip.shaderValues?.[inp.NAME];
          if (current === undefined) defaults[inp.NAME] = inp.DEFAULT as number;
        }
      }
      vjClipLauncher.fillActiveClipShaderDefaults(layerIndex, defaults);
      // Store audio-ready flag on the clip for UI badges
      if (clip.shaderCode) {
        (clip as any)._isAudioReady = parsed.isAudioReady;
      }
      return inputs;
    } catch {
      return [];
    }
  }

  /** What Auto, a modulation, Music motion or the Music Studio plays on this
   *  shader input now (liveParams.ts); the clip's own value is where it
   *  rests. `_tick` is the live tick, passed so the template re-reads it. */
  function deckLiveShaderValue(_tick: number, layerIndex: number, paramName: string): number | undefined {
    return liveDeckValue(paramDeck, layerIndex, paramLayerStates[layerIndex]?.activeClip?.id, `shader:${paramName}`);
  }

  function getShaderParamValue(layerIndex: number, paramName: string, defaultValue: number): number {
    // Reads from the deck the parameter panel is following.
    const clip = paramLayerStates[layerIndex]?.activeClip;
    if (!clip || !clip.shaderValues) return defaultValue;
    const val = clip.shaderValues[paramName];
    return typeof val === 'number' ? val : defaultValue;
  }

  function setShaderParamValue(layerIndex: number, paramName: string, value: number) {
    vjClipLauncher.updateActiveClipShaderValue(layerIndex, paramName, value, paramDeck);
    setBaseValue(layerIndex, paramName, value, paramDeck); // Keep modulation base in sync with slider
    // Range-mode modulation: the slider sets the resting end (Min, or
    // Max when inverted), like effect params.
    const keyClip = activeClipId ? modKeyShader(layerIndex, paramName, paramDeck, 'vj', activeClipId) : null;
    const mod = (keyClip ? modulationMap.get(keyClip) : undefined) ?? modulationMap.get(modKeyShader(layerIndex, paramName, paramDeck, 'vj'));
    const input = selectedClipShaderInputs.find(i => i.NAME === paramName);
    if (mod && hasModRange(mod) && input && layerIndex === selectedLayerIndex) {
      const lo = input.MIN ?? 0, hi = input.MAX ?? 1;
      patchShaderMod(paramName, rangeWithRestAt(mod, hi > lo ? (value - lo) / (hi - lo) : 0));
    }
  }

  function setJSAnimationParamValue(
    layerIndex: number,
    paramName: string,
    value: number | boolean | number[] | string
  ) {
    vjClipLauncher.updateActiveClipJSAnimationParam(layerIndex, paramName, value, paramDeck);
  }

  function jsAnimationColorHex(value: unknown): string {
    if (!Array.isArray(value) || value.length < 3) return '#ffffff';
    const channels = value.slice(0, 3).map((channel) => {
      const numeric = Number(channel);
      const byte = numeric <= 1 ? numeric * 255 : numeric;
      return Math.max(0, Math.min(255, Math.round(byte))).toString(16).padStart(2, '0');
    });
    return `#${channels.join('')}`;
  }

  function jsAnimationColorValue(hex: string): number[] {
    const normalized = hex.replace('#', '').padEnd(6, '0').slice(0, 6);
    return [0, 2, 4].map((offset) => parseInt(normalized.slice(offset, offset + 2), 16) / 255);
  }

  /** Reset every shader input on the currently-open shader-params
   *  panel back to the values the curator saved — the per-shader
   *  manifest defaults. Falls back to INPUT.DEFAULT (the ISF
   *  metadata baseline) when the curator hasn't set an override
   *  for a given param. Also clears any active audio / auto
   *  modulation so the engine doesn't immediately overwrite the
   *  values we just snapped back; without that, the visible
   *  slider would bounce right back to wherever the playhead /
   *  audio is driving it. */
  function resetShaderParamsToDefaults() {
    if (selectedLayerIndex === null) return;
    const activeClip = selectedLayerState?.activeClip;
    // Locate the manifest entry for this clip's shader so we can
    // read the curator defaults out of its `values` map. The
    // shader library's loaded items have `values` already merged
    // from manifest.defaults + INPUT.DEFAULT at load time.
    const libraryEntry = activeClip
      ? shaders.find(s => s.src === activeClip.src)
        ?? shaders.find(s => s.shaderCode === activeClip.shaderCode)
      : undefined;
    for (const input of selectedClipShaderInputs) {
      // Clear modulations on BOTH the per-clip and legacy layer
      // keys so reset wipes everything regardless of which path
      // the original binding used.
      if (activeClipId) {
        const m = modulationStore.getModulation(selectedLayerIndex, input.NAME, paramDeck, 'vj', activeClipId);
        if (m && m.source !== 'manual') {
          setParamModSource(selectedLayerIndex, input.NAME, 'manual', paramDeck, 'vj', activeClipId);
        }
      }
      const existingMod = modulationStore.getModulation(selectedLayerIndex, input.NAME, paramDeck);
      if (existingMod && existingMod.source !== 'manual') {
        setParamModSource(selectedLayerIndex, input.NAME, 'manual', paramDeck);
      }
      // Drop any Auto sidecar on the clip so the playhead stops
      // overriding the value we're about to restore to defaults.
      if (activeClipId && getShaderAuto(input.NAME)) {
        vjClipLauncher.setClipShaderValueAuto(activeClipId, input.NAME, null);
      }
      // Prefer curator-saved value from the library entry; fall
      // through to INPUT.DEFAULT for params the curator didn't
      // explicitly override.
      let target: number | boolean | undefined;
      const curatorVal = libraryEntry?.values?.[input.NAME];
      if (typeof curatorVal === 'number' || typeof curatorVal === 'boolean') {
        target = curatorVal;
      } else if (input.DEFAULT !== undefined && input.DEFAULT !== null) {
        if (typeof input.DEFAULT === 'number' || typeof input.DEFAULT === 'boolean') {
          target = input.DEFAULT;
        }
      }
      if (target === undefined) continue;
      const numeric = typeof target === 'boolean' ? (target ? 1 : 0) : target;
      setShaderParamValue(selectedLayerIndex, input.NAME, numeric);
    }
  }

  // Subscribe reactively to the modulation store so the
  // shader-params panel re-renders when the user picks a new
  // source. getParamModulation READS DIRECTLY from this reactive
  // value (not via modulationStore.getModulation which does a
  // snapshot read) — that's the only way Svelte's template
  // reactivity sees the call as dependent on the store. Earlier
  // rev did `void modulationMap` inside the function which DID
  // re-run the assignment but the template uses
  // getParamModulation() not modulationMap, and Svelte doesn't
  // trace dependencies through function calls.
  $: modulationMap = $modulationStore;

  // Modulation helpers — read directly from the reactive map so
  // Svelte tracks each call site (in {@const mod = ...}) as
  // dependent on the store. Mods are layer-keyed (same model as
  // mapping mode): the modulation lives on the deck layer and
  // applies to whichever clip is currently active there.
  function getParamModulation(layerIndex: number, paramName: string): ParamModulation | undefined {
    return modulationMap.get(modKeyShader(layerIndex, paramName, paramDeck));
  }

  /** Read the live Auto config for a shader param on the active clip.
   *  Reads through the reactive vjLauncherState so Svelte tracks the
   *  dependency from template `{@const}` sites. */
  function getShaderAuto(paramName: string): AutoConfig | undefined {
    if (selectedLayerIndex === null) return undefined;
    const ls = paramLayerStates[selectedLayerIndex];
    return ls?.activeClip?.shaderValueAuto?.[paramName];
  }

  /** Update one field on a shader param's Auto config. Writes through
   *  vjClipLauncher.setClipShaderValueAuto so the change rides with
   *  the clip — survives clip-grid moves, deck swaps, project saves. */
  function setShaderAutoField<K extends keyof AutoConfig>(
    paramName: string,
    field: K,
    value: AutoConfig[K],
  ) {
    if (!activeClipId) return;
    const cur = getShaderAuto(paramName);
    if (!cur) return;
    vjClipLauncher.setClipShaderValueAuto(activeClipId, paramName, { ...cur, [field]: value });
  }

  /** Replacement for setParamModSource that knows about the new
   *  Auto-as-sidecar architecture. Auto goes to the clip's
   *  shaderValueAuto; everything else continues through the audio
   *  modulation store. Switching between auto and audio-source
   *  clears the OTHER path to keep them mutually exclusive. */
  function setShaderParamSource(layerIndex: number, paramName: string, source: ModSource, paramMin: number, paramMax: number) {
    if (source === 'auto') {
      // Clear any audio modulation for this param.
      const mClip = activeClipId ? modulationStore.getModulation(layerIndex, paramName, paramDeck, 'vj', activeClipId) : undefined;
      if (mClip && mClip.source !== 'manual' && activeClipId) {
        setParamModSource(layerIndex, paramName, 'manual', paramDeck, 'vj', activeClipId);
      }
      const mLayer = modulationStore.getModulation(layerIndex, paramName, paramDeck);
      if (mLayer && mLayer.source !== 'manual') {
        setParamModSource(layerIndex, paramName, 'manual', paramDeck);
      }
      // Seed sidecar (or reuse if user is just toggling back).
      if (activeClipId) {
        const existing = getShaderAuto(paramName) ?? defaultAutoFor(paramMin, paramMax);
        vjClipLauncher.setClipShaderValueAuto(activeClipId, paramName, existing);
      }
      return;
    }
    // Switching away from Auto — clear the sidecar.
    if (activeClipId && getShaderAuto(paramName)) {
      vjClipLauncher.setClipShaderValueAuto(activeClipId, paramName, null);
    }
    // Delegate to the audio modulation path.
    setParamModSource(layerIndex, paramName, source, paramDeck, 'vj', activeClipId ?? undefined,
      { value: getShaderParamValue(layerIndex, paramName, paramMin), min: paramMin, max: paramMax });
  }

  // ── Mod tray (anchored popover owning all modulation tuning) ──────
  // One tray instance for the whole shader-params panel; opens against
  // the clicked param's chip. Replaces the old inline source <select> +
  // Depth/Speed rows (whose writes were silently dropped — they looked
  // the mod up by layer key while the mod was stored clip-keyed).
  let modTrayParam: string | null = null;
  let modTrayAnchor: HTMLElement | null = null;

  function toggleModTray(paramName: string, anchor: HTMLElement) {
    if (modTrayParam === paramName) {
      modTrayParam = null;
    } else {
      modTrayParam = paramName;
      modTrayAnchor = anchor;
    }
  }

  /** Patch the param's modulation wherever it actually lives —
   *  clip-keyed (vjc:) when present, legacy layer-keyed otherwise. */
  function patchShaderMod(paramName: string, patch: Partial<ParamModulation>) {
    if (selectedLayerIndex === null) return;
    const keyClip = activeClipId ? modKeyShader(selectedLayerIndex, paramName, paramDeck, 'vj', activeClipId) : null;
    if (keyClip && modulationMap.has(keyClip)) {
      updateParamMod(selectedLayerIndex, paramName, patch, paramDeck, 'vj', activeClipId!);
    } else {
      updateParamMod(selectedLayerIndex, paramName, patch, paramDeck, 'vj');
    }
  }

  function patchShaderAuto(paramName: string, patch: Partial<AutoConfig>) {
    if (!activeClipId) return;
    const cur = getShaderAuto(paramName);
    if (!cur) return;
    vjClipLauncher.setClipShaderValueAuto(activeClipId, paramName, { ...cur, ...patch });
  }

  // A/B crossfader modulation. Audio/LFO/sync use the shared
  // modulation engine target; Auto is a tiny playhead of its own
  // (crossfaderAuto.ts) because the global fader is not a clip/layer param
  // with an Auto sidecar. The playhead lives in the player, so the
  // settings below change only when someone edits them.
  let crossfaderModTrayAnchor: HTMLElement | null = null;
  let crossfaderMod: ParamModulation | undefined;
  let crossfaderCurrentSource: ModSource = 'manual';
  let crossfaderModActive = false;
  let crossfaderAuto: AutoConfig | undefined = undefined;
  const crossfaderAutoPlayer = new CrossfaderAutoPlayer({
    setValue: (value) => vjClipLauncher.setCrossfaderValue(value),
    enabled: () => get(vjClipLauncher).crossfaderEnabled,
  });
  let crossfaderGlideRaf: number | null = null;

  $: crossfaderMod = modulationMap.get(MOD_KEY_XFADE_VALUE);
  $: crossfaderCurrentSource = crossfaderAuto ? 'auto' : (crossfaderMod?.source ?? 'manual');
  $: crossfaderModActive = crossfaderCurrentSource !== 'manual';

  function clamp01(value: number): number {
    return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
  }

  function startCrossfaderAutoLoop() {
    crossfaderAutoPlayer.start();
  }

  function stopCrossfaderAutoLoop() {
    crossfaderAutoPlayer.stop();
  }

  function stopCrossfaderGlide() {
    if (crossfaderGlideRaf !== null) {
      cancelAnimationFrame(crossfaderGlideRaf);
      crossfaderGlideRaf = null;
    }
  }

  function toggleCrossfaderModTray(anchor: HTMLElement) {
    crossfaderModTrayAnchor = crossfaderModTrayAnchor === anchor ? null : anchor;
  }

  function setCrossfaderSource(source: ModSource) {
    if (source === 'auto') {
      setCrossfaderModSource('manual');
      crossfaderAuto = crossfaderAuto ?? defaultAutoFor(0, 1);
      crossfaderAutoPlayer.setConfig(crossfaderAuto);
      vjClipLauncher.setCrossfaderValue(crossfaderAutoPlayer.value() ?? 0);
      startCrossfaderAutoLoop();
      return;
    }
    crossfaderAuto = undefined;
    crossfaderAutoPlayer.setConfig(undefined);
    setCrossfaderModSource(source);
  }

  function patchCrossfaderMod(patch: Partial<ParamModulation>) {
    const cur = modulationStore.getCrossfaderModulation();
    if (!cur) return;
    modulationStore.setCrossfaderModulation({ ...cur, ...patch });
    if (cur.source !== 'manual' && !modulationEngine.running) modulationEngine.start();
  }

  function patchCrossfaderAuto(patch: Partial<AutoConfig>) {
    const cur = crossfaderAuto ?? defaultAutoFor(0, 1);
    const next = { ...cur, ...patch };
    const min = clamp01(next.min);
    const max = clamp01(next.max);
    crossfaderAuto = {
      ...next,
      min: Math.min(min, max),
      max: Math.max(min, max),
    };
    crossfaderAutoPlayer.setConfig(crossfaderAuto);
  }

  function setCrossfaderManualValue(value: number) {
    stopCrossfaderGlide();
    if (crossfaderCurrentSource !== 'manual') {
      crossfaderAuto = undefined;
      crossfaderAutoPlayer.setConfig(undefined);
      setCrossfaderModSource('manual');
    }
    vjClipLauncher.setCrossfaderValue(clamp01(value));
  }

  function glideCrossfaderTo(target: number) {
    stopCrossfaderGlide();
    if (crossfaderCurrentSource !== 'manual') {
      crossfaderAuto = undefined;
      crossfaderAutoPlayer.setConfig(undefined);
      setCrossfaderModSource('manual');
    }

    const start = clamp01($vjCrossfader);
    const end = clamp01(target);
    const durationSec = Math.max(0, Math.min(8, $vjClipLauncher.crossfaderFadeDuration ?? 0));
    if (durationSec <= 0 || Math.abs(start - end) < 0.0005) {
      vjClipLauncher.setCrossfaderValue(end);
      return;
    }

    const started = performance.now();
    const ease = (t: number) => {
      const c = Math.max(0, Math.min(1, t));
      return c * c * (3 - 2 * c);
    };
    const tick = (now: number) => {
      const t = ease((now - started) / (durationSec * 1000));
      vjClipLauncher.setCrossfaderValue(start + (end - start) * t);
      if (t < 1) {
        crossfaderGlideRaf = requestAnimationFrame(tick);
      } else {
        crossfaderGlideRaf = null;
      }
    };
    crossfaderGlideRaf = requestAnimationFrame(tick);
  }

  $: if (!$vjClipLauncher.crossfaderEnabled) {
    crossfaderModTrayAnchor = null;
    stopCrossfaderAutoLoop();
    stopCrossfaderGlide();
  }
  $: if ($vjClipLauncher.crossfaderEnabled && crossfaderAuto?.playing) {
    startCrossfaderAutoLoop();
  }

  // Close the tray when the params panel goes away.
  $: if (!showShaderParams || selectedLayerIndex === null) modTrayParam = null;

  // Live modulated values for ghost indicator on sliders
  let modGhostValues: Record<string, number> = {};
  let modGhostRaf: number | null = null;

  function startModGhostLoop() {
    if (modGhostRaf !== null) return;
    const tick = () => {
      if (!vjPanelOpen || selectedLayerIndex === null || !showShaderParams) {
        modGhostValues = {};
        modGhostRaf = null;
        return;
      }
      // Reassigned only when a value changed: a new object every frame
      // re-rendered every slider 60 times a second with no modulation at all.
      const newVals: Record<string, number> = {};
      let count = 0;
      let changed = false;
      for (const input of selectedClipShaderInputs) {
        const v = getModulatedValue(selectedLayerIndex, input.NAME);
        if (v === null) continue;
        newVals[input.NAME] = v;
        count += 1;
        if (modGhostValues[input.NAME] !== v) changed = true;
      }
      if (changed || count !== Object.keys(modGhostValues).length) modGhostValues = newVals;
      modGhostRaf = requestAnimationFrame(tick);
    };
    modGhostRaf = requestAnimationFrame(tick);
  }

  function stopModGhostLoop() {
    if (modGhostRaf !== null) {
      cancelAnimationFrame(modGhostRaf);
      modGhostRaf = null;
    }
    modGhostValues = {};
  }

  // Start/stop ghost loop when shader params panel is visible
  $: if (vjPanelOpen && showShaderParams && selectedLayerIndex !== null) {
    startModGhostLoop();
  } else {
    stopModGhostLoop();
  }

  // Drag handlers
  function handleDragStart(e: DragEvent, clip: VJDragPayload) {
    vjClipLauncher.releaseInputs('panel:pointer:');
    cellDragInProgress = true;
    cellPress = null;
    draggedClip = clip;
    // Electron/Chromium requires dataTransfer.setData() for drag to work
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'copy';
      const payload = JSON.stringify(clip);
      e.dataTransfer.setData('application/x-ghost-vj-clip', payload);
      e.dataTransfer.setData('text/plain', payload);
    }
  }

  function handleDragEnd() {
    draggedClip = null;
    dragOverCell = null;
    dragSourceCell = null;
    cellPress = null;
    // Native dragend can arrive just before pointerup on macOS. Keep the
    // guard through this task so releasing a trackpad drag cannot fire a clip.
    setTimeout(() => { cellDragInProgress = false; }, 0);
  }

  // ─── VJ Media Library File Import (drag/drop + file picker) ────────
  let vjMediaFileInput: HTMLInputElement | null = null;
  let vjMediaDragOver = false;

  function vjMediaGetType(file: File): 'video' | 'image' | 'shader' | 'audio' | null {
    const kind = mediaFileKind(file);
    return kind === 'video' || kind === 'image' || kind === 'shader' || kind === 'audio' ? kind : null;
  }

  async function vjAddMediaFile(file: File): Promise<MediaItem | null> {
    const kind = vjMediaGetType(file);
    if (kind === 'audio') { showToast(`${file.name}: ${AUDIO_FILE_HINT}`, 'warning'); return null; }
    if (!kind) { showToast(`${file.name}: this file type can't be a clip. Use a video, an image or an .fs shader.`, 'warning'); return null; }
    // Capture both runtime URL and durable AssetRef so VJ media library entries
    // survive save/reload (the blob URL alone won't).
    const { assetRef, runtimeUrl: url } = await createDurableAssetRefFromFile(file);
    if (kind === 'video') {
      const video = document.createElement('video');
      // crossOrigin BEFORE src — order matters on Chromium 130.
      video.crossOrigin = 'anonymous'; video.loop = true; video.muted = true; video.playsInline = true; video.preload = 'auto';
      video.src = url;
      const imported = await prepareVideoImport(video, assetRef).catch(error => {
        video.pause();
        showToast(`${file.name}: ${error instanceof Error ? error.message : 'Could not import video.'}`, 'error');
        return null;
      });
      if (!imported) return null;
      const item: MediaItem = {
        id: generateUUID(),
        name: file.name,
        src: url,
        type: 'video',
        videoElement: video,
        ...imported,
        _assetRef: assetRef,
      };
      mediaLibrary.addItem(item);
      return item;
    } else if (kind === 'image') {
      const item: MediaItem = {
        id: generateUUID(),
        name: file.name,
        src: url,
        type: 'image',
        thumbnail: url,
        _assetRef: assetRef,
      };
      mediaLibrary.addItem(item);
      return item;
    }
    return null;
  }

  async function vjHandleMediaDrop(e: DragEvent) {
    const files = e.dataTransfer?.files;
    if (!files || files.length === 0) return;
    e.preventDefault();
    vjMediaDragOver = false;
    for (const f of Array.from(files)) { await vjAddMediaFile(f); }
  }

  function vjHandleMediaDragOver(e: DragEvent) {
    // Only show overlay for actual file drops, not clip drags from the grid
    if (e.dataTransfer?.types.includes('Files')) {
      e.preventDefault();
      vjMediaDragOver = true;
    }
  }

  function vjHandleMediaDragLeave(e: DragEvent) {
    // Only clear when leaving the outer container
    if ((e.currentTarget as HTMLElement) === e.target) vjMediaDragOver = false;
  }

  async function vjHandleMediaFilePick(e: Event) {
    const input = e.target as HTMLInputElement;
    const files = input.files;
    if (!files) return;
    for (const f of Array.from(files)) { await vjAddMediaFile(f); }
    input.value = '';
  }

  function handleClipCellDragStart(e: DragEvent, layerIndex: number, columnIndex: number, bank: VJDeck = 'A') {
    const clip = deckGrid(bank)[layerIndex]?.[columnIndex];
    if (!clip || !e.dataTransfer) return;
    vjClipLauncher.releaseInputs('panel:pointer:');
    cellDragInProgress = true;
    cellPress = null;
    dragSourceCell = { layer: layerIndex, column: columnIndex, bank };
    draggedClip = { type: clip.type as any, id: clip.id };
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', 'cell-move');
  }

  function handleCellDragOver(e: DragEvent, layerIndex: number, columnIndex: number, bank: VJDeck = 'A') {
    e.preventDefault();
    // A row is being moved: the whole row is the drop target, cells included.
    if (draggedLayerIndex !== null) return;
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = e.dataTransfer.files.length > 0 ? 'copy' : (dragSourceCell ? 'move' : 'copy');
    }
    dragOverCell = { layer: layerIndex, column: columnIndex, bank };
  }

  function handleCellDragLeave() {
    dragOverCell = null;
  }

  // File loading helper for splat/model3d VJ clips
  function fileToDataURL(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  function triggerVJFileLoad(layerIndex: number, columnIndex: number, type: 'splat' | 'model3d', bank: VJDeck = 'A') {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = type === 'splat' ? '.ply,.splat' : '.glb,.gltf,.obj,.fbx';
    input.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;

      // Capture the outgoing clip's blob URL (if any) so we can revoke after
      // the swap. Without this, overwriting a 500MB .ply on a cell accumulates
      // the old blob forever — a 4-hour set cycling through clips accumulates
      // gigabytes in renderer heap.
      const existing = deckGrid(bank)[layerIndex]?.[columnIndex] as any;
      const priorBlobUrl: string | null =
        existing?.splatContent?.filePath && existing.splatContent.filePath.startsWith('blob:')
          ? existing.splatContent.filePath
          : (existing?.model3dContent || existing?.model3DContent)?.modelData?.startsWith?.('blob:')
          ? (existing.model3dContent || existing.model3DContent).modelData
          : null;

      if (type === 'splat') {
        // Use blob URL for splat files (more efficient than data URLs for binary).
        // Pair with AssetRef so the clip survives save/reload — without it,
        // every VJ splat clip comes back broken after closing the app.
        const { assetRef, runtimeUrl: blobUrl } = await createDurableAssetRefFromFile(file);
        const isSplatFormat = file.name.toLowerCase().endsWith('.splat');
        vjClipLauncher.updateClipSplatContent(layerIndex, columnIndex, {
          filePath: blobUrl,
          dataType: isSplatFormat ? 'gaussian' : 'pointcloud',
          _originalFileName: file.name,  // Pass filename so Canvas can detect .splat format
          _assetRef: assetRef,
        } as any, bank);
        vjClipLauncher.setClip(layerIndex, columnIndex, {
          ...(deckGrid(bank)[layerIndex]?.[columnIndex] as VJClip),
          name: file.name.replace(/\.[^.]+$/, ''),
        }, bank);
      } else {
        // Use blob URL for 3D model files. AssetRef carries the durable disk
        // path so save/reload restores the model — blob URLs alone can't.
        const { assetRef, runtimeUrl: blobUrl } = await createDurableAssetRefFromFile(file);
        const ext = file.name.split('.').pop()?.toLowerCase() || 'glb';
        vjClipLauncher.updateClipModel3DContent(layerIndex, columnIndex, {
          modelData: blobUrl,
          modelFormat: ext as Model3DFormat,
          modelName: file.name,
          _assetRef: assetRef,
        } as any, bank);
        vjClipLauncher.setClip(layerIndex, columnIndex, {
          ...(deckGrid(bank)[layerIndex]?.[columnIndex] as VJClip),
          name: file.name.replace(/\.[^.]+$/, ''),
        }, bank);
      }

      // Revoke after a short tick — gives Canvas a frame to swap in the new
      // texture before we yank the old one from memory.
      if (priorBlobUrl) {
        setTimeout(() => { try { URL.revokeObjectURL(priorBlobUrl); } catch {} }, 500);
      }
    };
    input.click();
  }

  // Re-trigger file load for existing splat/model3d clip (right-click or double-click)
  function reloadVJClipFile(layerIndex: number, columnIndex: number, bank: VJDeck = 'A') {
    const clip = deckGrid(bank)[layerIndex]?.[columnIndex];
    if (!clip) return;
    if (clip.type === 'splat' || clip.type === 'model3d') {
      triggerVJFileLoad(layerIndex, columnIndex, clip.type, bank);
    }
  }

  // Built-in pages are stored as JS animation clips carrying their HTML and
  // sliders. A clip holding only the page URL renders nothing under the
  // native engine, which takes JavaScript sources from their HTML alone.
  async function setBuiltInPageClip(
    item: ThreeJSItem,
    layerIndex: number,
    columnIndex: number,
    bank: Parameters<typeof vjClipLauncher.setClip>[3],
  ) {
    let clip: VJClip = { id: generateUUID(), type: 'threejs', name: item.name, src: item.src, thumbnail: item.thumbnail };
    try {
      const resp = await fetch(item.src);
      if (resp.ok) {
        const jsAnimation = jsAnimationFromHtml(await resp.text());
        clip = { ...clip, type: jsAnimation.animationType === 'p5js' ? 'p5js' : 'jsanimation', jsAnimation };
      }
    } catch (err) {
      console.warn('[VJModePanel] could not load built-in page:', item.src, err);
    }
    vjClipLauncher.setClip(layerIndex, columnIndex, clip, bank);
  }

  function createVJClipFromMediaTrayPayload(payload: MediaTrayDropPayload): VJClip | null {
    if (payload.type === 'preset') {
      // Mapping preset dragged in from the bottom Presets tray (VJ MAP
      // sub-mode) — same clip shape the in-panel Maps tab drag creates.
      const comp = $compositions.find((c) => c.id === payload.id);
      if (!comp) return null;
      return {
        id: generateUUID(),
        type: 'preset',
        name: comp.name,
        src: comp.id,
        thumbnail: comp.thumbnail,
        presetId: comp.id,
      };
    }

    if (payload.type === 'gpu') {
      const gpuLayerContent = createDefaultGPULayerContent();
      if (payload.shaderId) gpuLayerContent.shaderId = payload.shaderId;
      const shaderDef = getShaderDef(gpuLayerContent.shaderId);
      gpuLayerContent.params = { ...(shaderDef?.defaultParams || {}) };
      return {
        id: generateUUID(),
        type: 'gpu',
        name: payload.name,
        src: payload.src,
        gpuLayerContent,
      };
    }

    if (payload.type === 'text') {
      return {
        id: generateUUID(),
        type: 'text',
        name: payload.name,
        src: payload.src,
        textContent: createDefaultTextContent(),
      };
    }

    if (payload.type === 'synthvision') {
      // Performer clip — firing the cell opens the keyboard overlay bound to
      // that layer. Effects live on the clip, not the layer row.
      return {
        id: generateUUID(),
        type: 'synthvision',
        name: payload.name || 'Performer',
        src: payload.src || 'performer',
        effects: [],
      };
    }

    if (payload.type === 'live-source') {
      const registeredSource = findMediaTrayLiveSource(payload.id);
      const source = (payload.videoEl || payload.stream) ? payload : (registeredSource ?? payload);
      return createVJClipFromMediaTrayLiveSource(source);
    }

    if (payload.type === 'effect') {
      const effectType = payload.effectSource?.effectType || payload.effectType || 'fluid';
      const manifest = getPluginByEffectType(effectType);
      return {
        id: generateUUID(),
        type: 'effect',
        name: payload.pluginName || payload.name || manifest?.name || payload.id,
        src: payload.src || effectType,
        effectSource: {
          effectType,
          ...(manifest?.defaultSourceParams ?? {}),
          ...(payload.effectSource ?? {}),
        },
      };
    }

    if (payload.type === 'shader') {
      if (!payload.shaderCode) return null;
      return {
        id: generateUUID(),
        type: 'shader',
        name: payload.name,
        src: payload.src,
        thumbnail: payload.thumbnail,
        shaderCode: payload.shaderCode,
        shaderValues: { ...(payload.shaderValues ?? {}) },
      };
    }

    if (payload.type === 'video' || payload.type === 'image') {
      return {
        id: generateUUID(),
        type: payload.type,
        name: payload.name,
        src: payload.src,
        thumbnail: payload.thumbnail,
        _assetRef: payload._assetRef,
        durationSeconds: payload.durationSeconds,
      videoWidth: payload.videoWidth, videoHeight: payload.videoHeight,
      };
    }

    if ('jsAnimation' in payload && payload.jsAnimation) {
      return {
        id: generateUUID(),
        type: payload.type === 'p5js' ? 'p5js' : 'jsanimation',
        name: payload.name,
        src: payload.src || 'js-animation',
        thumbnail: payload.thumbnail,
        jsAnimation: { ...payload.jsAnimation },
      };
    }

    if (payload.type === 'threejs') {
      return {
        id: generateUUID(),
        type: 'threejs',
        name: payload.name,
        src: payload.src,
        thumbnail: payload.thumbnail,
      };
    }

    return null;
  }

  function createVJClipFromMediaItem(item: MediaItem): VJClip {
    return {
      id: generateUUID(),
      type: item.type,
      name: item.name,
      src: item.src,
      thumbnail: item.thumbnail,
      _assetRef: item._assetRef,
      durationSeconds: item.durationSeconds,
      videoWidth: item.videoWidth, videoHeight: item.videoHeight,
    };
  }

  /**
   * The next column on a row for a clip dropped as part of a batch: the first
   * empty column to the right of `after`, else an empty one to its left, else
   * a new column on the end. Null only when the deck is at its column limit.
   */
  function nextRowColumn(layerIndex: number, after: number, bank: VJDeck): number | null {
    const state = get(vjClipLauncher);
    const row = (bank === 'B' ? state.bankBClipGrid : state.clipGrid)[layerIndex] ?? [];
    for (let column = after + 1; column < state.numColumns; column++) if (!row[column]) return column;
    for (let column = 0; column < after; column++) if (!row[column]) return column;
    if (state.numColumns >= MAX_VJ_COLUMNS) return null;
    vjClipLauncher.addColumn();
    return state.numColumns;
  }

  /** An SVG file as an SVG clip (its own look, 3D, MIDI and params), or
   *  null when it is not usable artwork (it then imports as an image). */
  async function svgClipFromFile(file: File): Promise<VJClip | null> {
    if (!/\.svg$/i.test(file.name) && file.type !== 'image/svg+xml') return null;
    const svgSource = await file.text().catch(() => '');
    if (!isUsableSvgSource(svgSource)) return null;
    return {
      id: generateUUID(),
      type: 'svg',
      name: file.name.replace(/\.[^.]+$/, ''),
      src: 'svg-layer',
      // The artwork itself as the cell picture, unless it is big enough to
      // bloat the saved show (it is saved again in svgContent).
      thumbnail: svgSource.length <= 200_000 ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgSource)}` : undefined,
      svgContent: { ...createDefaultSVGContent(), svgSource },
    };
  }

  // Finder / Explorer files can go straight to the performance deck. The
  // target cell receives the first supported file and the rest fill along
  // the same row, adding columns when the row runs out. A batch never spills
  // onto another layer. Every file also enters the Media Library, except an
  // SVG, which becomes an SVG clip carrying its artwork.
  // (Async because the native import path awaits video loadeddata before
  // the clip element is deck-ready.)
  async function importDroppedFilesToDeck(files: File[], layerIndex: number, columnIndex: number, bank: VJDeck) {
    let placed = 0;
    let column: number | null = columnIndex;
    for (const file of files) {
      const svgClip = await svgClipFromFile(file);
      const item = svgClip ? null : await vjAddMediaFile(file);
      if (!svgClip && !item) continue;
      if (placed > 0) column = nextRowColumn(layerIndex, column ?? columnIndex, bank);
      if (column === null) {
        showToast('Media imported, but that layer has no more columns.', 'warning');
        break;
      }
      vjClipLauncher.setClip(layerIndex, column, svgClip ?? createVJClipFromMediaItem(item!), bank);
      placed += 1;
    }
    if (placed > 0) {
      selectedLayerIndex = layerIndex;
      showShaderParams = true;
      if ($vjClipLauncher.crossfaderEnabled) vjClipLauncher.setSelectedDeck(bank);
    }
  }

  /** Materialize a saved (IndexedDB) video into a deck cell. Loads the blob,
   *  captures a durable AssetRef so the clip survives save/reload, and binds
   *  a ready <video> element to the cell. */
  async function bindSavedVideoToCell(
    saved: { id: string; name: string; thumbnail?: string; blobKey: string },
    layerIndex: number,
    columnIndex: number,
    bank: VJDeck,
  ) {
    try {
      const blob = await videoLibrary.loadVideoBlob(saved.blobKey);
      if (!blob) {
        console.warn('[VJ] saved video blob missing:', saved.name);
        return;
      }
      const blobUrl = URL.createObjectURL(blob);
      const { assetRef } = await createAssetRefFromGeneratedBlob(
        blob,
        `${(saved.name || 'Saved Video').replace(/\.[^.]+$/, '')}.mp4`,
        blob.type || 'video/mp4',
        blobUrl,
      );
      // The desktop app writes the video to a file: play that and let the
      // blob go. Elsewhere the blob URL is the clip's only source.
      const filePath = assetRef.kind === 'local-file' ? assetRef.originalPath : undefined;
      if (filePath) URL.revokeObjectURL(blobUrl);
      // setClip makes the cell's video element.
      vjClipLauncher.setClip(layerIndex, columnIndex, {
        id: generateUUID(),
        type: 'video',
        name: saved.name || 'Saved Video',
        src: filePath ? pathToFileUrl(filePath) : blobUrl,
        thumbnail: saved.thumbnail,
        _assetRef: assetRef,
      } as VJClip, bank);
    } catch (err) {
      console.warn('[VJ] failed to load saved video into cell:', err);
    }
  }

  function isLockedPlayingCell(row: number, column: number, bank: VJDeck): boolean {
    const layer = (bank === 'A' ? $vjClipLauncher.layerStates : $vjClipLauncher.bankBLayerStates)[row];
    return layer?.locked === true && !!layer.activeClip && layer.activeClip.id === deckGrid(bank)[row]?.[column]?.id;
  }

  function handleCellDrop(e: DragEvent, layerIndex: number, columnIndex: number, bank: VJDeck = 'A') {
    e.preventDefault();
    if (draggedLayerIndex !== null) return; // handled by the row
    e.stopPropagation();
    dragOverCell = null;

    if (isLockedPlayingCell(layerIndex, columnIndex, bank)
      || (dragSourceCell && isLockedPlayingCell(dragSourceCell.layer, dragSourceCell.column, dragSourceCell.bank))) {
      draggedClip = null;
      dragSourceCell = null;
      cellPress = null;
      cellDragInProgress = false;
      return;
    }

    // Windows Chromium can include the dragged thumbnail in files alongside
    // our shader/clip payload. Only treat a drop as external when no internal
    // drag exists; otherwise an animated shader becomes its still JPEG.
    const externalFiles = Array.from(e.dataTransfer?.files ?? []);
    const internalDrop = draggedClip || dragSourceCell
      || mediaTrayPayloadFromDataTransfer(e.dataTransfer)
      || e.dataTransfer?.getData('application/x-ghost-vj-clip');
    if (externalFiles.length > 0 && !internalDrop) {
      void importDroppedFilesToDeck(externalFiles, layerIndex, columnIndex, bank);
      draggedClip = null;
      dragSourceCell = null;
      cellPress = null;
      cellDragInProgress = false;
      return;
    }

    // Cell-to-cell move OR swap. conventional behavior: if the
    // destination cell is empty, move the source clip into it (clearing
    // the source). If the destination cell ALREADY has a clip, SWAP the
    // two — neither clip is destroyed, they just trade places. This is
    // what users expect when dragging clips between layers in the grid;
    // the previous "always replace / clear source" behavior was nuking
    // work mid-set when users dropped onto a populated cell. Swap also
    // works across decks (Bank A ↔ Bank B).
    if (dragSourceCell) {
      const srcClip = deckGrid(dragSourceCell.bank)[dragSourceCell.layer]?.[dragSourceCell.column];
      const destClip = deckGrid(bank)[layerIndex]?.[columnIndex];
      const sameSpot =
        dragSourceCell.bank === bank &&
        dragSourceCell.layer === layerIndex &&
        dragSourceCell.column === columnIndex;
      if (srcClip && !sameSpot) {
        const movedClip: VJClip = { ...srcClip, id: generateUUID() };
        vjClipLauncher.setClip(layerIndex, columnIndex, movedClip, bank);
        if (destClip) {
          // Dest had a clip → swap it back to the source slot.
          const swappedClip: VJClip = { ...destClip, id: generateUUID() };
          vjClipLauncher.setClip(dragSourceCell.layer, dragSourceCell.column, swappedClip, dragSourceCell.bank);
        } else {
          // Dest was empty → clear the source (true move semantics).
          vjClipLauncher.clearClip(dragSourceCell.layer, dragSourceCell.column, dragSourceCell.bank);
        }
      }
      dragSourceCell = null;
      draggedClip = null;
      return;
    }

    if (!draggedClip && e.dataTransfer) {
      const payload = mediaTrayPayloadFromDataTransfer(e.dataTransfer);
      if (payload) {
        const vjClip = createVJClipFromMediaTrayPayload(payload);
        if (vjClip) {
          vjClipLauncher.setClip(layerIndex, columnIndex, vjClip, bank);
          selectedLayerIndex = layerIndex;
          showShaderParams = true;
          if ($vjClipLauncher.crossfaderEnabled) vjClipLauncher.setSelectedDeck(bank);
          return;
        }
      }
    }

    if (!draggedClip && e.dataTransfer) {
      const raw = e.dataTransfer.getData('application/x-ghost-vj-clip') || e.dataTransfer.getData('text/plain');
      try {
        const parsed = raw ? JSON.parse(raw) as VJDragPayload : null;
        if (parsed && typeof parsed.type === 'string' && typeof parsed.id === 'string') {
          draggedClip = parsed;
        }
      } catch {
        const media = raw ? $mediaLibrary.find(m => m.id === raw) : null;
        if (media) {
          draggedClip = { type: media.type, id: media.id };
        } else if (raw && shaders.some(s => s.id === raw)) {
          draggedClip = { type: 'shader', id: raw };
        } else if (raw && threejsItems.some(t => t.id === raw)) {
          draggedClip = { type: 'threejs', id: raw };
        }
      }
    }

    if (!draggedClip) return;

    if (draggedClip.type === 'live-source') {
      const liveSource = vjLiveSources.find((source) => source.id === draggedClip!.id);
      const traySource = findMediaTrayLiveSource(draggedClip.id);
      const vjClip = liveSource
        ? createVJClipFromLiveSource(liveSource)
        : (traySource ? createVJClipFromMediaTrayLiveSource(traySource) : null);
      if (vjClip) {
        vjClipLauncher.setClip(layerIndex, columnIndex, vjClip, bank);
      }
    } else if (draggedClip.type === 'shader') {
      // Library-tab items live in the saved-shader store, not the built-in
      // catalog — without this fallback, dragging one onto a cell silently
      // did nothing because the id was never found.
      const catalogShader = shaders.find(s => s.id === draggedClip!.id);
      const savedShader = catalogShader ? null : savedShaders.find(s => s.id === draggedClip!.id);
      const shader = catalogShader ?? (savedShader
        ? {
            id: savedShader.id,
            name: savedShader.name,
            src: '',
            thumbnail: savedShader.thumbnail,
            shaderCode: savedShader.code,
            values: {} as Record<string, any>,
          }
        : null);
      if (shader) {
        const vjClip: VJClip = {
          id: generateUUID(),
          type: 'shader',
          name: shader.name,
          src: shader.src,
          thumbnail: shader.thumbnail,
          shaderCode: shader.shaderCode,
          shaderValues: { ...shader.values },
        };
        vjClipLauncher.setClip(layerIndex, columnIndex, vjClip, bank);
      }
    } else if (draggedClip.type === 'threejs') {
      const threejsItem = threejsItems.find(t => t.id === draggedClip!.id);
      if (threejsItem) {
        void setBuiltInPageClip(threejsItem, layerIndex, columnIndex, bank);
      }
    } else if (draggedClip.type === 'spout') {
      // Spout drag — covers two cases distinguished by whether the
      // dragged source.id matches an NDI live source. NDI clips
      // travel through the 'spout' clip type to reuse all the
      // receiver / texture / render plumbing; Canvas tells them apart
      // by source.ndiSource vs spoutSource. Naming is regrettable
      // ("spout" became the umbrella for live-stream-from-elsewhere
      // because Spout was the first one) — kept for back-compat with
      // saved projects.
      const ndiLive = vjLiveSources.find(s => s.id === draggedClip!.id && s.type === 'ndi');
      const vjClip: VJClip = {
        id: generateUUID(),
        type: 'spout',
        name: draggedClip.pluginName || draggedClip.id,
        src: draggedClip.spoutName || draggedClip.id,
      };
      if (ndiLive) {
        // Stash the NDI source name in the clip's media-source bundle
        // so the Canvas receiver-loader picks the NDI branch instead
        // of Spout's. ndiSourceName carried through from the live-source.
        vjClip.ndiSource = {
          senderName: ndiLive.ndiSourceName || draggedClip.spoutName || draggedClip.id,
          width: 1920,
          height: 1080,
        };
      } else {
        vjClip.spoutSource = draggedClip.spoutName;
      }
      vjClipLauncher.setClip(layerIndex, columnIndex, vjClip, bank);
    } else if (draggedClip.type === 'effect') {
      // Handle integrated effect (FluidGen, Particles3D, Milkdrop running natively).
      // Seed the effectSource with the plugin's defaultSourceParams so the
      // clip behaves the same as a freshly-applied plugin layer — without
      // this, a dropped Milkdrop clip would have no preset pack, no
      // sensitivity, etc., and fall back to per-field "??" defaults in the
      // Canvas hook (still works, but the panel shows empty values).
      const effectType = draggedClip.effectType || 'fluid';
      const manifest = getPluginByEffectType(effectType);
      const vjClip: VJClip = {
        id: generateUUID(),
        type: 'effect',
        name: draggedClip.pluginName || draggedClip.id,
        src: effectType,
        effectSource: {
          effectType,
          ...(manifest?.defaultSourceParams ?? {}),
        },
      };
      vjClipLauncher.setClip(layerIndex, columnIndex, vjClip, bank);
    } else if (draggedClip.type === 'gpu') {
      const gpuLayerContent = createDefaultGPULayerContent();
      if (draggedClip.shaderId) gpuLayerContent.shaderId = draggedClip.shaderId;
      const shaderDef = getShaderDef(gpuLayerContent.shaderId);
      gpuLayerContent.params = { ...(shaderDef?.defaultParams || {}) };
      const vjClip: VJClip = {
        id: generateUUID(),
        type: 'gpu',
        name: draggedClip.pluginName || 'GPU Shader',
        src: 'gpu-layer',
        gpuLayerContent,
      };
      vjClipLauncher.setClip(layerIndex, columnIndex, vjClip, bank);
    } else if (draggedClip.type === 'text') {
      const vjClip: VJClip = {
        id: generateUUID(),
        type: 'text',
        name: 'Text Creator',
        src: 'text-layer',
        textContent: createDefaultTextContent(),
      };
      vjClipLauncher.setClip(layerIndex, columnIndex, vjClip, bank);
    } else if (draggedClip.type === 'synthvision') {
      // Performer is a deck clip like any other plugin: dropping it claims a
      // cell, and firing that cell opens the keyboard overlay bound to this
      // layer. Its effects live on the clip (see clip-scoped effect calls in
      // SynthVision) rather than on the shared layer row.
      const vjClip: VJClip = {
        id: generateUUID(),
        type: 'synthvision',
        name: 'Performer',
        src: 'performer',
        effects: [],
      };
      vjClipLauncher.setClip(layerIndex, columnIndex, vjClip, bank);
    } else if (draggedClip.type === 'splat') {
      // Handle point cloud / splat clip
      const vjClip: VJClip = {
        id: generateUUID(),
        type: 'splat',
        name: draggedClip.pluginName || 'Point Cloud',
        src: '',
        splatContent: createDefaultSplatContent(),
      };
      vjClipLauncher.setClip(layerIndex, columnIndex, vjClip, bank);
      // Trigger file picker for PLY file
      triggerVJFileLoad(layerIndex, columnIndex, 'splat', bank);
    } else if (draggedClip.type === 'model3d') {
      // Handle 3D model clip
      const vjClip: VJClip = {
        id: generateUUID(),
        type: 'model3d',
        name: draggedClip.pluginName || '3D Model',
        src: '',
        model3dContent: createDefaultModel3DContent(),
      };
      vjClipLauncher.setClip(layerIndex, columnIndex, vjClip, bank);
      // Trigger file picker for 3D model file
      triggerVJFileLoad(layerIndex, columnIndex, 'model3d', bank);
    } else if (draggedClip.type === 'preset') {
      // Handle mapping-preset clip: stores the composition id; firing
      // calls project.loadComposition() to swap the mapping topology.
      const comp = $compositions.find((c) => c.id === draggedClip!.id);
      if (comp) {
        const vjClip: VJClip = {
          id: generateUUID(),
          type: 'preset',
          name: comp.name,
          src: comp.id,
          thumbnail: comp.thumbnail,
          presetId: comp.id,
        };
        vjClipLauncher.setClip(layerIndex, columnIndex, vjClip, bank);
      }
    } else {
      const media = $mediaLibrary.find(m => m.id === draggedClip!.id);
      if (media) {
        const vjClip: VJClip = {
          id: generateUUID(),
          type: draggedClip.type,
          name: media.name,
          src: media.src,
          thumbnail: media.thumbnail,
          _assetRef: (media as any)._assetRef,
          durationSeconds: media.durationSeconds,
      videoWidth: media.videoWidth, videoHeight: media.videoHeight,
        };
        vjClipLauncher.setClip(layerIndex, columnIndex, vjClip, bank);
      } else {
        // Saved videos live in IndexedDB, not the session media library —
        // materialize the blob (and a durable AssetRef) before binding the
        // cell, the same way the media tray's Load button does.
        const savedVideo = savedVideos.find(v => v.id === draggedClip!.id);
        if (savedVideo) {
          void bindSavedVideoToCell(savedVideo, layerIndex, columnIndex, bank);
        }
      }
    }

    // Don't auto-trigger - user clicks to play
    draggedClip = null;
  }

  // Click on clip cell to trigger it and auto-select layer for shader params
  function handleCellClick(layerIndex: number, columnIndex: number, bank: VJDeck = 'A', inputId?: string) {
    const selected = deckGrid(bank)[layerIndex]?.[columnIndex];
    selectedTriggerCell = selected ? { row: layerIndex, column: columnIndex, bank, clipId: selected.id, blockId: $vjClipLauncher.activeBlockId } : null;
    vjClipLauncher.triggerClip(layerIndex, columnIndex, bank, inputId);
    // Auto-select this layer so shader params show, and remember which deck
    // we're operating on (panels follow this when the crossfader is on).
    selectedLayerIndex = layerIndex;
    showShaderParams = true;
    if ($vjClipLauncher.crossfaderEnabled) vjClipLauncher.setSelectedDeck(bank);

    // Firing a Performer clip opens the keyboard overlay bound to the layer
    // the clip sits on — that binding is what keeps its worlds, clips and
    // effects on this row instead of a separately-chosen one.
    const firedClip = deckGrid(bank)[layerIndex]?.[columnIndex];
    if (firedClip?.type === 'synthvision') {
      synthVisionStore.setAssignedLayer(layerIndex);
      performerStarted = true;
      showPerformer = true;
    }
  }

  function isCellControlTarget(target: EventTarget | null): boolean {
    return target instanceof Element && Boolean(target.closest('button, input, select, textarea, a'));
  }

  function handleCellPointerDown(e: PointerEvent, layerIndex: number, columnIndex: number, bank: VJDeck) {
    if (!e.isPrimary || e.button !== 0 || isCellControlTarget(e.target)) return;
    if (deckGrid(bank)[layerIndex]?.[columnIndex]?.triggerStyle === 'piano') {
      handleCellClick(layerIndex, columnIndex, bank, `panel:pointer:${e.pointerId}`);
      lastPointerTriggerAt = performance.now();
    }
    cellPress = {
      pointerId: e.pointerId,
      layer: layerIndex,
      column: columnIndex,
      bank,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
    };
  }

  function handleCellPointerMove(e: PointerEvent) {
    if (!cellPress || cellPress.pointerId !== e.pointerId || cellPress.moved) return;
    cellPress.moved = Math.hypot(e.clientX - cellPress.startX, e.clientY - cellPress.startY) > CELL_PRESS_SLOP_PX;
  }

  function handleCellPointerUp(e: PointerEvent, layerIndex: number, columnIndex: number, bank: VJDeck) {
    const press = cellPress;
    vjClipLauncher.releaseInputs(`panel:pointer:${e.pointerId}`);
    cellPress = null;
    if (deckGrid(bank)[layerIndex]?.[columnIndex]?.triggerStyle === 'piano') {
      lastPointerTriggerAt = performance.now();
      return;
    }
    if (
      !press ||
      press.pointerId !== e.pointerId ||
      press.layer !== layerIndex ||
      press.column !== columnIndex ||
      press.bank !== bank ||
      press.moved ||
      cellDragInProgress ||
      isCellControlTarget(e.target)
    ) return;
    lastPointerTriggerAt = performance.now();
    handleCellClick(layerIndex, columnIndex, bank);
  }

  function handleCellPointerCancel() {
    vjClipLauncher.releaseInputs('panel:pointer:');
    cellPress = null;
  }

  function handleCellClickEvent(e: MouseEvent, layerIndex: number, columnIndex: number, bank: VJDeck) {
    // Pointerup already handled physical clicks. Keep zero-detail synthetic
    // clicks available for accessibility and external control integrations.
    if (e.detail > 0 && performance.now() - lastPointerTriggerAt < 350) return;
    // Accessibility activation has no held pointer or key: send a complete tap.
    handleCellClick(layerIndex, columnIndex, bank, 'panel:activation');
    vjClipLauncher.releaseInputs('panel:activation');
  }

  function handleCellKeyDown(e: KeyboardEvent, layerIndex: number, columnIndex: number, bank: VJDeck) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    if (e.repeat) return;
    handleCellClick(layerIndex, columnIndex, bank, `panel:key:${e.code}`);
  }

  // Clear a clip from cell
  function handleClearClip(layerIndex: number, columnIndex: number, e: Event, bank: VJDeck = 'A') {
    e.stopPropagation();
    vjClipLauncher.clearClip(layerIndex, columnIndex, bank);
  }

  // Trigger entire column
  function handleColumnTrigger(columnIndex: number, bank: VJDeck = 'A') {
    vjClipLauncher.triggerColumn(columnIndex, bank);
  }

  // Stop layer
  function handleStopLayer(layerIndex: number, bank: VJDeck = 'A') {
    vjClipLauncher.stopLayer(layerIndex, bank);
  }

  // Stop all (always sweeps both decks — store-side stopAll handles both
  // banks). The same as vj:stopall: rows a show takeover is showing keep
  // playing until it hands them back, unless VJ output is live.
  function handleStopAll() {
    vjClipLauncher.stopAllKeepingTakeover();
  }

  // Context menu for clip cells
  function handleCellContextMenu(e: MouseEvent, layerIndex: number, columnIndex: number, bank: VJDeck = 'A') {
    e.preventDefault();
    cellContextMenu = { x: e.clientX, y: e.clientY, layer: layerIndex, column: columnIndex, bank };
  }

  function closeCellContextMenu() {
    cellContextMenu = null;
  }

  function copyClipToClipboard() {
    if (!cellContextMenu) return;
    const clip = deckGrid(cellContextMenu.bank)[cellContextMenu.layer]?.[cellContextMenu.column];
    if (clip) clipboardClip = { ...clip };
    cellContextMenu = null;
  }

  function pasteClipFromClipboard() {
    if (!cellContextMenu || !clipboardClip) return;
    const pasted: VJClip = { ...clipboardClip, id: generateUUID() };
    vjClipLauncher.setClip(cellContextMenu.layer, cellContextMenu.column, pasted, cellContextMenu.bank);
    cellContextMenu = null;
  }

  function openClipPreview() {
    if (!cellContextMenu) return;
    const clip = deckGrid(cellContextMenu.bank)[cellContextMenu.layer]?.[cellContextMenu.column];
    if (!clip) return;
    previewPanel = { layer: cellContextMenu.layer, column: cellContextMenu.column, clip, bank: cellContextMenu.bank };
    cellContextMenu = null;
  }

  function clearClipFromMenu() {
    if (!cellContextMenu) return;
    vjClipLauncher.clearClip(cellContextMenu.layer, cellContextMenu.column, cellContextMenu.bank);
    cellContextMenu = null;
  }

  // Layer controls
  function handleLayerOpacityChange(layerIndex: number, e: Event, bank: VJDeck = 'A') {
    markUserInteracting(`vj${bank === 'B' ? '-b' : ''}:${layerIndex}:opacity`);
    const value = parseFloat((e.target as HTMLInputElement).value);
    vjClipLauncher.setLayerOpacity(layerIndex, value, bank);
  }

  function handleLayerBlendChange(layerIndex: number, e: Event, bank: VJDeck = 'A') {
    const value = (e.target as HTMLSelectElement).value as BlendMode;
    vjClipLauncher.setLayerBlendMode(layerIndex, value, bank);
  }

  function handleToggleSolo(layerIndex: number, bank: VJDeck = 'A') {
    vjClipLauncher.toggleLayerSolo(layerIndex, bank);
  }

  function handleToggleMute(layerIndex: number, bank: VJDeck = 'A') {
    vjClipLauncher.toggleLayerMute(layerIndex, bank);
  }

  // Master opacity
  function handleMasterOpacityChange(e: Event) {
    markUserInteracting('vj:master:opacity');
    const value = parseFloat((e.target as HTMLInputElement).value);
    vjClipLauncher.setMasterOpacity(value);
  }

  // Select layer for shader params editing
  function selectLayerForEffects(layerIndex: number) {
    selectedLayerIndex = selectedLayerIndex === layerIndex ? null : layerIndex;
    // Re-show shader params when selecting a new layer
    if (selectedLayerIndex !== null) {
      showShaderParams = true;
    }
  }

  // Block management handlers
  function handleAddBlock() {
    vjClipLauncher.addBlock();
  }

  function handleSelectBlock(blockId: string) {
    vjClipLauncher.setActiveBlock(blockId);
  }

  function startEditingBlock(block: VJBlock, e: MouseEvent) {
    e.stopPropagation();
    editingBlockId = block.id;
    editingBlockName = block.name;
    // Focus the input after render
    setTimeout(() => blockInputEl?.focus(), 0);
  }

  function finishEditingBlock() {
    if (editingBlockId && editingBlockName.trim()) {
      vjClipLauncher.renameBlock(editingBlockId, editingBlockName.trim());
    }
    editingBlockId = null;
    editingBlockName = '';
  }

  function handleBlockKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      finishEditingBlock();
    } else if (e.key === 'Escape') {
      editingBlockId = null;
      editingBlockName = '';
    }
  }

  function handleDeleteBlock(blockId: string, e: MouseEvent) {
    e.stopPropagation();
    vjClipLauncher.deleteBlock(blockId);
  }

  function handleBlockDragStart(e: DragEvent, blockIdx: number) {
    if (editingBlockId) {
      e.preventDefault();
      return;
    }
    draggedBlockIndex = blockIdx;
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('application/x-ghost-vj-block', String(blockIdx));
    }
  }

  function handleBlockDragOver(e: DragEvent, blockIdx: number) {
    if (draggedBlockIndex === null) return;
    e.preventDefault();
    dragOverBlockIndex = blockIdx;
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
  }

  function handleBlockDrop(e: DragEvent, blockIdx: number) {
    e.preventDefault();
    const rawIndex = e.dataTransfer?.getData('application/x-ghost-vj-block');
    const fromIndex = draggedBlockIndex ?? (rawIndex ? Number(rawIndex) : NaN);
    if (Number.isFinite(fromIndex)) {
      vjClipLauncher.reorderBlocks(fromIndex, blockIdx);
    }
    draggedBlockIndex = null;
    dragOverBlockIndex = null;
  }

  function handleBlockDragEnd() {
    draggedBlockIndex = null;
    dragOverBlockIndex = null;
  }

  // ---- Fill a row by dragging a clip's corner ----
  // Like a spreadsheet's fill handle: drag either bottom corner of a clip
  // sideways and every column the drag passes gets that clip.
  let fillDrag: { layer: number; column: number; bank: VJDeck; to: number } | null = null;
  function handleFillPointerDown(e: PointerEvent, layer: number, column: number, bank: VJDeck) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    fillDrag = { layer, column, bank, to: column };
    // Followed on the window so the drag keeps working off the handle.
    window.addEventListener('pointermove', handleFillPointerMove);
    window.addEventListener('pointerup', handleFillPointerUp, { once: true });
    window.addEventListener('pointercancel', handleFillPointerUp, { once: true });
  }
  function handleFillPointerMove(e: PointerEvent) {
    if (!fillDrag) return;
    // Any cell in the pointer's column counts, so the drag need not stay on the row.
    const cell = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>('.clip-cell');
    if (!cell || cell.dataset.bank !== fillDrag.bank) return;
    const column = Number(cell.dataset.column);
    if (Number.isInteger(column) && column !== fillDrag.to) fillDrag = { ...fillDrag, to: column };
  }
  function handleFillPointerUp(e: PointerEvent) {
    const drag = fillDrag;
    fillDrag = null;
    window.removeEventListener('pointermove', handleFillPointerMove);
    window.removeEventListener('pointerup', handleFillPointerUp);
    window.removeEventListener('pointercancel', handleFillPointerUp);
    if (!drag || e.type === 'pointercancel' || drag.to === drag.column) return;
    const filled = vjClipLauncher.fillClipAcross(drag.layer, drag.column, drag.to, drag.bank);
    if (!filled) showToast('Those cells are locked while their clip is playing.', 'warning');
  }
  function inFillRange(layer: number, column: number, bank: VJDeck, drag: typeof fillDrag): boolean {
    if (!drag || drag.layer !== layer || drag.bank !== bank || column === drag.column) return false;
    return column >= Math.min(drag.column, drag.to) && column <= Math.max(drag.column, drag.to);
  }

  // ---- Clips whose file has gone ----
  // Files get moved, renamed or unplugged while a show is open. Every few
  // seconds the deck asks which of its clip files are still there, marks the
  // clips that lost theirs and clears the mark when the file is back.
  const MISSING_FILE_CHECK_MS = 4000;
  let missingFileTimer: ReturnType<typeof setInterval> | null = null;
  let locatingFiles = false;
  // Every block's clips, not only the block on screen: a show opened on
  // another computer should say what is missing before a block is switched to.
  const deckClipFiles = () => {
    const state = get(vjClipLauncher);
    const others = (state.blocks ?? [])
      .filter((block) => block.id !== state.activeBlockId)
      .flatMap((block) => [block.clipGrid, block.bankBClipGrid]);
    return clipFilePaths([state.clipGrid, state.bankBClipGrid, ...others]);
  };
  const refreshMissingFiles = () => checkClipFiles(deckClipFiles());
  // Ask the core how each clip on the decks will play (once per file), so a
  // clip that decodes in software or cannot play is marked before it is hit.
  let decodeCheckKey = '';
  $: {
    const videoPaths = clipFilePaths([$vjClipLauncher.clipGrid, $vjClipLauncher.bankBClipGrid]
      .map((grid) => grid.map((row) => row.filter((clip) => clip?.type === 'video'))));
    const key = videoPaths.join('\n');
    if (key !== decodeCheckKey) {
      decodeCheckKey = key;
      checkVideoDecodes(videoPaths);
    }
  }
  onMount(() => {
    void refreshMissingFiles();
    missingFileTimer = setInterval(() => void refreshMissingFiles(), MISSING_FILE_CHECK_MS);
    return () => { if (missingFileTimer) clearInterval(missingFileTimer); };
  });
  function clipFileMissing(clip: VJClip | null | undefined, missing: Set<string>): boolean {
    if (!clip || !missing.size) return false;
    const filePath = clipFilePath(clip);
    return !!filePath && missing.has(filePath);
  }
  $: missingClipCount = $missingClipFiles.size === 0 ? 0
    : [$vjClipLauncher.clipGrid, $vjClipLauncher.bankBClipGrid]
        .reduce((n, grid) => n + grid.reduce((m, row) => m + row.filter(c => clipFileMissing(c, $missingClipFiles)).length, 0), 0);

  /** Pick a folder; every missing clip whose file name is in it is relinked. */
  async function searchFolderForMissingClips() {
    if (locatingFiles) return;
    locatingFiles = true;
    cellContextMenu = null;
    try {
      const missing = [...await refreshMissingFiles()];
      if (!missing.length) { showToast('Every clip file is in place.', 'info'); return; }
      const result = await searchFolderForFiles(missing.map(fileNameOf));
      if (result.canceled) return;
      const moves = matchFoundFiles(missing, result.found);
      const found = Object.keys(moves).length;
      if (!found) { showToast('None of the missing files are in that folder.', 'warning'); return; }
      const clips = vjClipLauncher.relinkClipFiles(moves);
      noteMediaRelinked();
      const left = (await refreshMissingFiles()).size;
      showToast(`Found ${found} file${found === 1 ? '' : 's'} and relinked ${clips} clip${clips === 1 ? '' : 's'}.${left ? ` ${left} still missing.` : ''} Save the project to keep this.`, left ? 'warning' : 'info');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not search that folder.', 'error');
    } finally {
      locatingFiles = false;
    }
  }
  /** Pick the replacement for one clip's file. Other clips on that file follow. */
  async function chooseFileForClip(clip: VJClip | null | undefined) {
    const from = clipFilePath(clip);
    cellContextMenu = null;
    if (!clip || !from || locatingFiles) return;
    locatingFiles = true;
    try {
      const to = await chooseReplacementFile(fileNameOf(from));
      if (!to) return;
      // The other missing clips usually moved with it: look beside it.
      const others = [...await refreshMissingFiles()].filter((p) => p !== from);
      const moves = { ...matchFoundFiles(others, await findFilesBeside(to, others.map(fileNameOf))), [from]: to };
      const clips = vjClipLauncher.relinkClipFiles(moves);
      noteMediaRelinked();
      await refreshMissingFiles();
      const extra = Object.keys(moves).length - 1;
      showToast(`Relinked ${clips} clip${clips === 1 ? '' : 's'} to ${fileNameOf(to)}${extra ? ` and ${extra} other file${extra === 1 ? '' : 's'} found beside it` : ''}. Save the project to keep this.`, 'info');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not use that file.', 'error');
    } finally {
      locatingFiles = false;
    }
  }

  // Layer drag handlers for reordering
  function handleLayerDragStart(layerIndex: number, e: DragEvent) {
    draggedLayerIndex = layerIndex;
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', layerIndex.toString());
      // Show the whole row moving, not just the handle.
      const row = (e.currentTarget as HTMLElement | null)?.closest('.layer-row');
      try { if (row) e.dataTransfer.setDragImage(row, 20, 20); } catch { /* the default drag image is fine */ }
    }
  }

  function handleLayerDragEnd() {
    draggedLayerIndex = null;
    dragOverLayerIndex = null;
  }

  function handleLayerDragOver(layerIndex: number, e: DragEvent) {
    e.preventDefault();
    if (draggedLayerIndex !== null) {
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      dragOverLayerIndex = draggedLayerIndex !== layerIndex ? layerIndex : null;
    }
  }

  function handleLayerDragLeave() {
    dragOverLayerIndex = null;
  }

  function handleLayerDrop(layerIndex: number, e: DragEvent, bank: VJDeck = 'A') {
    e.preventDefault();
    const payload = mediaTrayPayloadFromDataTransfer(e.dataTransfer);
    if (payload) {
      placeMediaTrayPayloadOnLayer(payload, layerIndex, bank);
      draggedLayerIndex = null;
      dragOverLayerIndex = null;
      return;
    }

    // Files dropped on the row itself, not on a cell: start at its first
    // empty column and fill along it.
    const rowFiles = Array.from(e.dataTransfer?.files ?? []);
    if (rowFiles.length > 0 && draggedLayerIndex === null) {
      const start = findNextEmptyVJColumn(layerIndex, bank) ?? nextRowColumn(layerIndex, -1, bank);
      if (start !== null) void importDroppedFilesToDeck(rowFiles, layerIndex, start, bank);
      else showToast('That VJ layer has no more columns.', 'warning');
      dragOverLayerIndex = null;
      return;
    }

    if (draggedLayerIndex !== null && draggedLayerIndex !== layerIndex) {
      vjClipLauncher.reorderLayers(draggedLayerIndex, layerIndex);
    }
    draggedLayerIndex = null;
    dragOverLayerIndex = null;
  }

  // Handle multi-add from the effect picker modal
  function handlePickerAdd(types: EffectType[]) {
    for (const type of types) {
      addEffect(type);
    }
    showEffectPicker = false;
  }

  // Effect management
  function addEffect(type: EffectType) {
    const newEffect: Effect = {
      id: generateUUID(),
      type,
      enabled: true,
      params: getRendererDefaultEffectParams(type),
    };
    if (effectsTab === 'composition') {
      vjClipLauncher.addCompositionEffect(newEffect);
    } else if (effectsTab === 'clip') {
      if (selectedLayerIndex === null) return;
      const activeCol = paramLayerStates[selectedLayerIndex].activeColumn;
      if (activeCol === null) return;
      vjClipLauncher.addClipEffect(selectedLayerIndex, activeCol, newEffect, paramDeck);
    } else {
      // layer
      if (selectedLayerIndex === null) return;
      vjClipLauncher.addLayerEffect(selectedLayerIndex, newEffect, paramDeck);
    }
  }

  function toggleEffect(effectId: string) {
    if (effectsTab === 'composition') {
      vjClipLauncher.toggleCompositionEffect(effectId);
    } else if (effectsTab === 'clip') {
      if (selectedLayerIndex === null) return;
      const activeCol = paramLayerStates[selectedLayerIndex].activeColumn;
      if (activeCol === null) return;
      vjClipLauncher.toggleClipEffect(selectedLayerIndex, activeCol, effectId, paramDeck);
    } else {
      if (selectedLayerIndex === null) return;
      vjClipLauncher.toggleLayerEffect(selectedLayerIndex, effectId, paramDeck);
    }
  }

  function deleteEffect(effectId: string) {
    if (effectsTab === 'composition') {
      vjClipLauncher.removeCompositionEffect(effectId);
    } else if (effectsTab === 'clip') {
      if (selectedLayerIndex === null) return;
      const activeCol = paramLayerStates[selectedLayerIndex].activeColumn;
      if (activeCol === null) return;
      vjClipLauncher.removeClipEffect(selectedLayerIndex, activeCol, effectId, paramDeck);
    } else {
      if (selectedLayerIndex === null) return;
      vjClipLauncher.removeLayerEffect(selectedLayerIndex, effectId, paramDeck);
    }
    expandedEffectId = null;
  }

  function updateEffectParam(effectId: string, paramName: string, value: number | boolean | import('../color/cubeLut').CubeLut | undefined) {
    if (effectsTab === 'composition') {
      vjClipLauncher.updateCompositionEffectParams(effectId, { [paramName]: value });
    } else if (effectsTab === 'clip') {
      if (selectedLayerIndex === null) return;
      const activeCol = paramLayerStates[selectedLayerIndex].activeColumn;
      if (activeCol === null) return;
      vjClipLauncher.updateClipEffectParams(selectedLayerIndex, activeCol, effectId, { [paramName]: value }, paramDeck);
    } else {
      if (selectedLayerIndex === null) return;
      vjClipLauncher.updateLayerEffectParams(selectedLayerIndex, effectId, { [paramName]: value }, paramDeck);
    }
  }

  function applyVJPreset(effect: Effect) {
    const raw = vjPresetSelection[effect.id];
    if (raw === undefined || raw === '') return;
    const idx = parseInt(raw, 10);
    if (Number.isNaN(idx)) return;
    const patch = applyPresetToEffect(effect, idx);
    if (!patch) return;
    for (const [k, v] of Object.entries(patch)) {
      if (typeof v === 'number' || typeof v === 'boolean') {
        updateEffectParam(effect.id, k, v);
      }
    }
  }

  function applyVJMacroValue(effectId: string, which: 'm1' | 'm2', value: number) {
    const binding = vjMacroBindings[effectId]?.[which];
    if (!binding) return;
    updateEffectParam(effectId, binding, value);
  }

  function onVJMacro1Change(v: number) {
    vjMacro1 = v;
    for (const eff of currentEffects) applyVJMacroValue(eff.id, 'm1', v);
  }

  function onVJMacro2Change(v: number) {
    vjMacro2 = v;
    for (const eff of currentEffects) applyVJMacroValue(eff.id, 'm2', v);
  }

  // Get filtered media based on active tab.
  //
  // Memoized per-tab: the previous implementation walked the full `$mediaLibrary`
  // twice (video+image filter), mapped shaders, and mapped threejsItems on every
  // reactive tick — including every audio-frame tick — even when the user was
  // on a single tab that only needed one of the four source arrays. With audio
  // running that was ~60 × (2N+M+K) allocations/second. Now we only do the work
  // for the currently-selected tab, and only when its source changed.
  let _vjMediaVideos: any[] = [];
  let _vjMediaImages: any[] = [];
  let _vjMediaShaders: any[] = [];
  let _vjMediaThreejs: any[] = [];
  let _vjMediaLib: any = null;
  let _vjMediaShadersSrc: any = null;
  let _vjMediaThreejsSrc: any = null;

  $: {
    // $mediaLibrary changed → refresh the video/image-derived slices
    if ($mediaLibrary !== _vjMediaLib) {
      _vjMediaLib = $mediaLibrary;
      _vjMediaVideos = $mediaLibrary
        .filter(m => m.type === 'video')
        .map(m => ({ ...m, itemType: 'video' as const }));
      _vjMediaImages = $mediaLibrary
        .filter(m => m.type === 'image')
        .map(m => ({ ...m, itemType: 'image' as const }));
    }
    if (shaders !== _vjMediaShadersSrc) {
      _vjMediaShadersSrc = shaders;
      _vjMediaShaders = shaders.map(s => ({
        id: s.id, name: s.name, thumbnail: s.thumbnail, src: s.src,
        itemType: 'shader' as const,
      }));
    }
    if (threejsItems !== _vjMediaThreejsSrc) {
      _vjMediaThreejsSrc = threejsItems;
      _vjMediaThreejs = threejsItems.map(t => ({
        id: t.id, name: t.name, thumbnail: t.thumbnail, src: t.src,
        itemType: 'threejs' as const,
      }));
    }
  }

  $: vjFilteredMedia =
      vjMediaTab === 'videos' ? _vjMediaVideos
    : vjMediaTab === 'images' ? _vjMediaImages
    : vjMediaTab === 'shaders' ? _vjMediaShaders
    : vjMediaTab === 'js' ? _vjMediaThreejs
    : [..._vjMediaShaders, ..._vjMediaThreejs, ..._vjMediaVideos, ..._vjMediaImages];

  // Handle AI generated shader in VJ mode
  function handleVJAIGenerated() {
    vjShowAIGenerator = false;
  }

  // Handle AI generated video in VJ mode — add the clip to the media
  // library (shared with mapping mode) so it shows up in the Vid tab
  // immediately with a thumbnail, and persist to IndexedDB for the
  // Saved tab. Mirrors MediaTray.handleAIVideoGenerated.
  async function handleVJAIVideoGenerated(event: CustomEvent<{ id: string; name: string; src: string; blob: Blob }>) {
    const { id, name, src, blob } = event.detail || ({} as any);

    vjShowVideoGenerator = false;
    vjMediaTab = 'videos';

    if (!blob) {
      console.warn('[VJ AI Video] no blob in event.detail');
      return;
    }

    const videoBlob = blob.type.startsWith('video/') ? blob : new Blob([blob], { type: 'video/mp4' });
    const blobUrl = URL.createObjectURL(videoBlob);
    const { assetRef } = await createAssetRefFromGeneratedBlob(
      videoBlob,
      `${(name || 'AI Video').replace(/\.[^.]+$/, '')}.mp4`,
      videoBlob.type || 'video/mp4',
      blobUrl,
    );

    const video = document.createElement('video');
    video.loop = true;
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = blobUrl;

    mediaLibrary.addItem({
      id,
      name,
      src: blobUrl,
      type: 'video',
      videoElement: video,
      thumbnail: '',
      _assetRef: assetRef,
    } as any);

    // `.src=` already initiated the load — don't call `.load()`.
    await new Promise<void>((resolve) => {
      let resolved = false;
      const done = () => { if (!resolved) { resolved = true; resolve(); } };
      video.oncanplaythrough = done;
      video.onloadeddata = done;
      video.onerror = done;
      if (video.readyState >= 2) done();
      setTimeout(done, 5000);
    });

    let thumbnail = '';
    try {
      await video.play().catch(() => {});
      await new Promise(r => setTimeout(r, 120));
      video.pause();
      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 90;
      const ctx = canvas.getContext('2d');
      if (ctx && video.videoWidth > 0) {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        thumbnail = canvas.toDataURL('image/jpeg', 0.7);
      }
      video.currentTime = 0;
    } catch (e) {
      console.warn('[VJ AI Video] thumbnail capture failed:', e);
    }

    if (thumbnail) {
      try { mediaLibrary.updateItem(id, { thumbnail }); } catch {}
    }

    try {
      const promptText = (name || '').replace(/^AI:\s*/, '');
      await videoLibrary.addVideo({
        name: name || 'AI Video',
        prompt: promptText,
        thumbnail,
        blob: videoBlob,
      });
    } catch (e) {
      console.warn('[VJ AI Video] videoLibrary.addVideo failed:', e);
    }

    if (src && src !== blobUrl) {
      try { URL.revokeObjectURL(src); } catch {}
    }
  }

  // ---- Selected-deck reactive resolution -----------------------------------
  // When the crossfader is on, the parameter panel / clip-effects panel /
  // shader-input panel follows whichever deck the user last interacted with
  // (selectedDeck). When off, Bank A is canonical. These reactive helpers
  // route all parameter-panel reads to the right state slice.
  $: paramDeck = $vjClipLauncher.crossfaderEnabled ? $vjClipLauncher.selectedDeck : 'A';
  $: paramLayerStates = paramDeck === 'B' ? $vjClipLauncher.bankBLayerStates : $vjClipLauncher.layerStates;
  $: paramClipGrid = paramDeck === 'B' ? $vjClipLauncher.bankBClipGrid : $vjClipLauncher.clipGrid;
  $: selectedLayerState = selectedLayerIndex !== null ? paramLayerStates[selectedLayerIndex] : null;

  function vjEffectMediaSource(clip: VJClip): MediaSource | null {
    if (clip.type !== 'effect' || !clip.effectSource) return null;
    return {
      id: clip.id,
      type: 'effect',
      name: clip.name,
      src: clip.src,
      effectSource: clip.effectSource,
    };
  }

  function activeEffectColumn(layerIndex: number): number | null {
    const state = paramLayerStates[layerIndex];
    const activeClip = state?.activeClip;
    if (!activeClip) return null;
    if (state.activeColumn !== null && state.activeColumn !== undefined) {
      return state.activeColumn;
    }
    const col = paramClipGrid[layerIndex]?.findIndex((clip) => clip?.id === activeClip.id) ?? -1;
    return col >= 0 ? col : null;
  }

  function updateActiveEffectClipSource(next: IntegratedEffectSource) {
    if (selectedLayerIndex === null) return;
    const col = activeEffectColumn(selectedLayerIndex);
    if (col === null) return;
    vjClipLauncher.updateClipEffectSource(selectedLayerIndex, col, next, paramDeck);
  }

  function vjEffectControlLayerId(layerIndex: number, deck: VJDeck): string {
    return $vjClipLauncher.crossfaderEnabled
      ? `vj-layer-${layerIndex}-${deck}`
      : `vj-layer-${layerIndex}`;
  }

  /** The deck's other layers, for a plugin that takes a picture from one
   *  (Analog Synth's input), named with the clip each is playing. */
  function vjInputLayers(state: typeof $vjClipLauncher, selfIndex: number, selfDeck: VJDeck): { id: string; name: string }[] {
    const decks: VJDeck[] = state.crossfaderEnabled ? ['A', 'B'] : ['A'];
    const out: { id: string; name: string }[] = [];
    for (const deck of decks) {
      const states = deck === 'B' ? state.bankBLayerStates : state.layerStates;
      for (let i = 0; i < state.numLayers; i++) {
        if (i === selfIndex && deck === selfDeck) continue;
        const layer = state.crossfaderEnabled ? `Deck ${deck} · Layer ${i + 1}` : `Layer ${i + 1}`;
        const clip = states[i]?.activeClip?.name;
        out.push({ id: vjEffectControlLayerId(i, deck), name: clip ? `${layer} · ${clip}` : `${layer} (empty)` });
      }
    }
    return out;
  }

  // Drive the video-controls polling tick from the selected clip type. Same
  // pattern as LayerPanel's startVideoTick — only run when a video clip is
  // selected, so the rAF loop is dormant for shader/splat/model3d clips.
  $: if (selectedLayerState?.activeClip?.type === 'video') {
    startVjVideoTick();
  } else {
    stopVjVideoTick();
  }
</script>

<!-- VJ Mode Full Overlay -->
<svelte:window
  onpointerup={(e) => vjClipLauncher.releaseInputs(`panel:pointer:${e.pointerId}`)}
  onpointercancel={() => handleCellPointerCancel()}
  onkeyup={(e) => vjClipLauncher.releaseInputs(`panel:key:${e.code}`)}
  onblur={() => vjClipLauncher.releaseInputs('panel:')}
  onclick={(e) => { const t = e.target as HTMLElement; if (vjFileMenuOpen && !t.closest?.('.vj-file-menu-container')) vjFileMenuOpen = false; }}
/>

{#if $vjClipLauncher.isOpen}
  <div data-help-page="vj-mode"
    class="vj-overlay"
    class:kf-tray-open={$keyframeTrayOpen}
    class:native-underlay={nativePreviewActive}
    class:mac-titlebar-offset={isMac}
    class:stage-edit-hidden={$vjStageEdit}
    class:studio-view-open={$musicStudio.studioView}
  >
    <!-- Header -->
    <div
      class="vj-header"
      class:frameless-caption={isDesktopApp && !isMac}
      onmousedown={(event) => {
        if (!isDesktopApp || isMac || event.button !== 0) return;
        const t = event.target as HTMLElement | null;
        if (t?.closest('button, a, input, select, textarea, label, [role="button"], .dropdown, .vj-file-menu-container, .vj-win-controls, .vj-audio-strip, .macro-bank, .audio-meter, .stage-mix-btn')) return;
        void invoke('win_drag_start');
        const end = () => {
          void invoke('win_drag_end');
          window.removeEventListener('mouseup', end, true);
          window.removeEventListener('blur', end, true);
        };
        window.addEventListener('mouseup', end, true);
        window.addEventListener('blur', end, true);
      }}
      ondblclick={(event) => {
        if (!isDesktopApp || isMac) return;
        const t = event.target as HTMLElement | null;
        if (t?.closest('button, a, input, select, textarea, label, [role="button"], .dropdown, .vj-file-menu-container, .vj-win-controls, .vj-audio-strip, .macro-bank')) return;
        void invoke('win_drag_end');
        void invoke('win_maximize_toggle');
      }}
    >
      <!-- Lead column: fixed-size left controls, then the MIX/STAGE/MAP
           toggle centred in whatever space is left before the macro bank. -->
      <div class="header-lead">
      <div class="header-left">
        <img src="{import.meta.env.BASE_URL}icon-new.png" alt="Ghost Arcade" class="vj-logo" />
        <!-- File Menu -->
        <div class="vj-file-menu-container">
          <button class="vj-file-menu-btn" class:active={vjFileMenuOpen} onclick={() => vjFileMenuOpen = !vjFileMenuOpen}>
            File
            <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><path d="M7 10l5 5 5-5z"/></svg>
          </button>
          {#if vjFileMenuOpen}
            <div class="vj-file-menu-dropdown">
              <button class="vj-menu-item" onclick={() => vjFileAction('new')}>New<span class="vj-menu-sc">Ctrl+N</span></button>
              <button class="vj-menu-item" onclick={() => vjFileAction('open')}>Open...<span class="vj-menu-sc">Ctrl+O</span></button>
              <div class="vj-menu-sep"></div>
              <button class="vj-menu-item" onclick={() => vjFileAction('save')}>Save<span class="vj-menu-sc">Ctrl+S</span></button>
              <button class="vj-menu-item" onclick={() => vjFileAction('saveAs')}>Save as...<span class="vj-menu-sc">Ctrl+Shift+S</span></button>
              <div class="vj-menu-sep"></div>
              <button class="vj-menu-item" onclick={() => vjFileAction('importPresets')}>Import presets...</button>
              <div class="vj-menu-sep"></div>
              <button class="vj-menu-item" onclick={() => vjFileAction('undo')}>Undo<span class="vj-menu-sc">Ctrl+Z</span></button>
              <button class="vj-menu-item" onclick={() => vjFileAction('redo')}>Redo<span class="vj-menu-sc">Ctrl+Y</span></button>
              {#if isDesktopApp && !isMac}
                <div class="vj-menu-sep"></div>
                <button class="vj-menu-item" onclick={() => { vjFileMenuOpen = false; void invoke('win_minimize'); }}>Minimize</button>
                <button class="vj-menu-item" onclick={() => { vjFileMenuOpen = false; void invoke('win_maximize_toggle'); }}>Maximize / Restore</button>
                <div class="vj-menu-sep"></div>
                <button class="vj-menu-item" onclick={() => { vjFileMenuOpen = false; void invoke('win_close'); }}>Exit Ghost Arcade<span class="vj-menu-sc">Alt+F4</span></button>
              {/if}
            </div>
          {/if}
        </div>
        <div class="master-control" title="Master output opacity">
          <span class="master-label">M</span>
          <input
            type="range"
            min="0"
            max="1"
            step="0.01"
            value={$vjClipLauncher.masterOpacity}
            oninput={handleMasterOpacityChange}
            class="master-slider"
            data-midi-path="vj:master:opacity"
            data-midi-label="Master Opacity"
            data-midi-min="0"
            data-midi-max="1"
            data-midi-step="0.01"
          />
          <span class="master-value">{Math.round($vjClipLauncher.masterOpacity * 100)}%</span>
        </div>
        <!-- Kill output: matches the mapping-mode blackout icon (circle
             with diagonal slash). Stops every clip on every layer + bank,
             which is the VJ-mode equivalent of "go dark". The previous
             "STOP ALL" pill ate ~110px of header real estate; this icon
             button is 32px and uses the same visual vocabulary so users
             trained on mapping mode recognize it immediately. -->
        <button class="kill-output-btn" onclick={handleStopAll}
          data-midi-path="vj:stopall"
          data-midi-label="Stop All"
          data-midi-mode="toggle"
          title="Stop All Clips (kills output)"
          aria-label="Stop all clips"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="12" cy="12" r="10"/>
            <line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/>
          </svg>
        </button>
      </div>

      <div class="header-stage-slot">
      {#if $vjClipLauncher.isLive}
        <div class="header-stage">
          <div class="ga-segmented" role="group" aria-label="Output routing">
            <button class="stage-mix-btn" class:active={!$vjClipLauncher.stageMode && !$vjClipLauncher.mapMode} aria-pressed={!$vjClipLauncher.stageMode && !$vjClipLauncher.mapMode} onclick={() => vjClipLauncher.setSubMode('mix')} title="Raw VJ clip output">Mix</button>
            <button class="stage-mix-btn" class:active={$vjClipLauncher.stageMode} aria-pressed={$vjClipLauncher.stageMode} onclick={() => vjClipLauncher.setSubMode('stage')} title="Route VJ content through the active mapping topology">Stage</button>
            <button class="stage-mix-btn" class:active={$vjClipLauncher.mapMode} aria-pressed={$vjClipLauncher.mapMode} onclick={() => vjClipLauncher.setSubMode('map')} title="Mapping presets and live clips on the shared map. Rows hold presets that stack with opacity and blend modes, or clips that play on any surface whose Source is that row">Map</button>
          </div>
          {#if $vjClipLauncher.mapMode}
            <button class="minimize-btn stage-sim-btn vj-looks-btn" class:active={showVjLooks} aria-pressed={showVjLooks} onclick={() => (showVjLooks = !showVjLooks)}
              title="One-click beat-synced looks for the shapes on the map"><LooksIcon size={14} /> Looks</button>
          {/if}
        </div>
        {#if showVjLooks && $vjClipLauncher.mapMode}<LooksGallery mapSurfaces onClose={() => (showVjLooks = false)} />{/if}
      {/if}
      </div>
      </div>

      <!-- Macros — 8 user-assignable knobs that each drive any number of
           parameters with per-destination curves and ranges. Beginners
           use pre-loaded "Energy / Drama / Chaos" presets. Pros build
           build-up combinators (one knob ramps speed + bloom + sat at
           once). Right-click a knob → destination editor + learn flow. -->
      <div class="header-macros">
        <MacroKnobBar />
      </div>

      <!-- Right cluster — tight icon grid that mirrors the mapping-mode
           toolbar-right. Order matches mapping (REC → mode toggles → Stage →
           Settings → Back) so users moving between modes find the same
           controls in the same places. Flip-layout was removed; the option
           now lives in Settings → Appearance. -->
      <div class="header-right">
        <!-- The same Outputs button as the mapping toolbar: every rig
             Screen live at once, or the main output fullscreen on the
             projector with no rig. Right-click picks the main output's display. -->
        <span class="vj-outputs" role="presentation" oncontextmenu={openOutputDisplayMenu}>
          <OutputsButton compact midiPath="vj:output" midiLabel="Outputs Go Live" />
        </span>
        <PreviewMonitorControl recording={vjIsRecording} />
        <!-- Same glyph mapping mode's Stage Sim button uses, so the two
             modes read as the same destination. -->
        <button class="minimize-btn stage-sim-btn" onclick={() => window.dispatchEvent(new CustomEvent('open-stage3d'))} title="Open Stage Simulator" aria-label="Open Stage Simulator">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M4 16.4 12 12l8 4.4-8 4.5-8-4.5Z" />
            <path d="M7.2 14.7V8.6L12 5.5l4.8 3.1v6.1" />
            <path d="M7.2 8.6 12 11.5l4.8-2.9" />
            <path d="M12 5.5v6" />
          </svg>
          <span class="hdr-lbl">Stage Sim</span>
        </button>
        <button class="minimize-btn stage-sim-btn" onclick={openLiveStageEditor} title="Edit live 2D stage screens, warp, and VJ routing" aria-label="Edit live 2D stage">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="15" rx="2"/><path d="M7 15 17 8M17 8l-1 4M17 8l-4 1"/></svg>
          <span class="hdr-lbl">Stage Edit</span>
        </button>
        <span class="vj-divider" aria-hidden="true"></span>
        <div class="rec-split">
        {#if vjIsRecording}
          <div class="vj-recording-indicator">
            <span class="vj-rec-dot"></span>
            <span class="vj-rec-time">{formatVJRecordingDuration(vjRecordingDuration)}</span>
          </div>
          <button
            class="vj-stop-rec-btn"
            onclick={vjStopRecording}
            data-midi-path="vj:rec"
            data-midi-label="Record Output"
            data-midi-mode="toggle"
          >
            Stop Rec
          </button>
        {:else}
          <button
            class="vj-rec-btn"
            onclick={vjStartRecording}
            title="Record Output"
            aria-label="Record output"
            data-midi-path="vj:rec"
            data-midi-label="Record Output"
            data-midi-mode="toggle"
          >
            ●
          </button>
        {/if}
        {#if nativeEngineActive}
          <RecordingSourcePicker disabled={vjIsRecording} compact />
        {/if}
        </div>

        <button class="minimize-btn" onclick={() => window.dispatchEvent(new CustomEvent('open-settings'))} title="Settings">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/>
          </svg>
        </button>
        <!-- Mode switch: the same control, in the same place, in mapping mode. -->
        <div class="ga-mode-switch" role="group" aria-label="Mode">
          <button onclick={handleExitVJClick} aria-pressed="false" title="Switch to mapping (stops the live output)">Mapping</button>
          <button class="active" aria-pressed="true" title="VJ">VJ</button>
        </div>
        {#if isDesktopApp && !isMac}
          <!-- Frameless window controls, mirroring the mapping-mode toolbar's
               top-right cluster (App.svelte). VJ mode hides the mapping
               toolbar entirely, so without these there is no min/maximize/close
               reachable in VJ. -->
          <div class="vj-win-controls">
            <button class="vj-win-ctl" title="Minimize" aria-label="Minimize"
                    onclick={() => invoke('win_minimize')}>
              <svg width="10" height="10" viewBox="0 0 10 10"><rect x="0" y="4.5" width="10" height="1" fill="currentColor"/></svg>
            </button>
            <button class="vj-win-ctl" title="Maximize" aria-label="Maximize"
                    onclick={() => { void invoke('win_maximize_toggle'); }}>
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1"><rect x="0.5" y="0.5" width="9" height="9"/></svg>
            </button>
            <button class="vj-win-ctl vj-win-close" title="Close" aria-label="Close"
                    onclick={() => invoke('win_close')}>
              <svg width="10" height="10" viewBox="0 0 10 10" stroke="currentColor" stroke-width="1.2"><path d="M0.5 0.5L9.5 9.5M9.5 0.5L0.5 9.5"/></svg>
            </button>
          </div>
        {/if}
      </div>
    </div>

    <!-- Stage Presets Bar (visible when stage mode active, stays above overlay content) -->
    {#if $vjClipLauncher.stageMode}
      <div class="stage-presets-bar">
        <span class="stage-presets-label">Stage Presets</span>
        <div class="stage-presets-list">
          {#each allStagePresets as preset, presetIdx (preset.id)}
            <button
              class="stage-preset-btn"
              class:active={$vjClipLauncher.stagePresetId === preset.id}
              onclick={() => stageRenamingPresetId !== preset.id && loadStagePresetFromUI(preset)}
              oncontextmenu={(e) => openStageContextMenu(e, preset)}
              title="{preset.name} — double-click name to rename · right-click for Update / Delete"
              data-midi-path={`vj:stage:${presetIdx}`}
              data-midi-label={`Stage Preset: ${preset.name}`}
              data-midi-mode="toggle"
            >
              {#if preset._scope === 'global'}<span class="stage-preset-scope">G</span>{/if}
              {#if preset.thumbnail}
                <img src={preset.thumbnail} alt={preset.name} class="stage-preset-thumb" />
              {/if}
              {#if stageRenamingPresetId === preset.id}
                <input
                  class="stage-preset-name-input"
                  type="text"
                  bind:value={stageRenameValue}
                  onclick={(e) => e.stopPropagation()}
                  onkeydown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter') commitStageRename(preset);
                    if (e.key === 'Escape') cancelStageRename();
                  }}
                  onblur={() => commitStageRename(preset)}
                  use:focusOnMount
                />
              {:else}
                <span
                  class="stage-preset-name"
                  ondblclick={(e) => startStageRename(preset, e)}
                  title="Double-click to rename"
                >{preset.name}</span>
              {/if}
            </button>
          {/each}
        </div>
        <button class="stage-preset-save-btn" onclick={() => saveStagePresetWithScope()} title="Save current mapping as a new stage preset">
          + Save
        </button>
        <!-- Update — overwrites the currently-active stage preset
             with the current layers + effects bundle. Only shown
             when a preset is active (no surprise overwrites of the
             "wrong" preset). Two buttons (vs one chameleon) so the
             destructive overwrite isn't reached by muscle memory
             when the user means "save a new one." -->
        {#if $vjClipLauncher.stagePresetId}
          {@const activePreset = allStagePresets.find(p => p.id === $vjClipLauncher.stagePresetId)}
          {#if activePreset}
            <button
              class="stage-preset-update-btn"
              onclick={() => updateStagePresetInPlace(activePreset)}
              title={`Overwrite "${activePreset.name}" with the current layers + effects`}
            >
              ↻ Update
            </button>
          {/if}
        {/if}
        <button class="stage-scope-toggle"
          class:global={stageSaveScope === 'global'}
          onclick={() => stageSaveScope = stageSaveScope === 'project' ? 'global' : 'project'}
          title={stageSaveScope === 'project' ? 'Save to project' : 'Save globally'}
          aria-label={stageSaveScope === 'project' ? 'Save stage preset to project' : 'Save stage preset globally'}>
          {#if stageSaveScope === 'project'}
            <svg class="stage-scope-icon" viewBox="0 0 24 24" aria-hidden="true">
              <path class="scope-fill" d="M3.5 8.2h17v10.2h-17z"/>
              <path class="scope-stroke" d="M3.5 8.2h17v10.2h-17zM5.6 8.2l1.8-3h4.6l1.7 3M7.2 12.2h9.6"/>
            </svg>
          {:else}
            <svg class="stage-scope-icon" viewBox="0 0 24 24" aria-hidden="true">
              <circle class="scope-stroke" cx="12" cy="12" r="8.2"/>
              <path class="scope-stroke" d="M3.8 12h16.4M12 3.8c2 2.3 3 5 3 8.2s-1 5.9-3 8.2M12 3.8c-2 2.3-3 5-3 8.2s1 5.9 3 8.2"/>
            </svg>
          {/if}
        </button>
      </div>
    {/if}

    <!-- (Audio strip merged into the header above as <AudioMeterPanel /> +
         <AudioInputPicker />. Single source of truth — no second tap/tempo,
         no duplicate FFT bars, no two ways to switch audio source.) -->

    <!-- Main Layout -->
    <div class="vj-main" class:tray-collapsed={mediaTrayCollapsed}>
      <!-- Preview Section: Effects (left) | Preview 16:9 (center) | Shader Params + Media (right) -->
      <div class="vj-preview-section" class:reversed={$settings.ui.vjLayoutReversed} style="height: {previewSectionHeight}px">

        <!-- LEFT: Composition / Layer / Clip effects -->
        <div class="effects-panel-vj">
          <div class="effects-tabs">
            <button class="fx-tab" class:active={effectsTab === 'composition'} onclick={() => effectsTab = 'composition'}>
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9" y1="21" x2="9" y2="9"/></svg>
              Comp
            </button>
            <button class="fx-tab" class:active={effectsTab === 'layer'} onclick={() => effectsTab = 'layer'}>
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/></svg>
              Layer
            </button>
            <button class="fx-tab" class:active={effectsTab === 'clip'} onclick={() => effectsTab = 'clip'}>
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="5 3 19 12 5 21 5 3"/></svg>
              Clip
            </button>
            <button class="fx-tab" class:active={effectsTab === 'stage'} onclick={() => effectsTab = 'stage'} title="Stage Effects — procedural per-slice modulation that animates the bound mapping layers">
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="11"/></svg>
              Stage
            </button>
            {#if ($project.wledControllers ?? []).some(controller => controller.enabled) || ($project.pixelMap?.fixtures ?? []).some(fixture => fixture.enabled)}
              <button class="fx-tab" class:active={effectsTab === 'led'} onclick={() => effectsTab = 'led'} title="LED patterns and performance controls">
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/><path d="M7 12h3m4 0h3"/></svg>
                LED
              </button>
            {/if}
          </div>

          <div class="effects-panel-content">
            {#if effectsTab === 'led'}
              <LEDFXPanel />
            {:else if effectsTab === 'stage'}
              <!-- Stage Effects — procedural per-slice modulation that
                   drives the brightness of slice-bound mapping layers.
                   Effects live on the active Surface (Surface.effects[]),
                   persist with the project, and tick continuously in
                   the background via the stageEffects store regardless
                   of which workspace is open. -->
              {#if !$activeSurface}
                <div class="no-effects">
                  Build a stage first (open Stage → draw slices → Apply Stage), then add effects here to animate your slice layers.
                </div>
              {:else}
                {@const effects = $activeSurface.effects ?? []}
                {@const activeId = $activeSurface.activeEffectId ?? 'still'}
                {@const auto = $activeSurface.effectAutomation}
                <div class="effects-info">
                  <span class="effects-info-label">STAGE FX</span>
                  <p class="effects-info-hint">{effects.length} effect{effects.length === 1 ? '' : 's'} on "{$activeSurface.name}" · one runs at a time</p>
                </div>

                <!-- Automation transport — play/pause cycles through
                     auto-cycle-included effects at the configured
                     interval (Beat mode follows audioStore beatPhase). -->
                <div class="stage-auto-bar">
                  <button
                    class="stage-auto-play"
                    class:playing={auto?.playing}
                    onclick={() => surfaceStore.toggleEffectAutomation()}
                    title={auto?.playing ? 'Stop auto-cycle' : 'Start auto-cycle through ↻-included effects'}
                  >{auto?.playing ? '⏸' : '▶'}</button>
                  <select
                    class="stage-auto-mode"
                    value={auto?.mode ?? 'beat'}
                    onchange={(e) => surfaceStore.updateEffectAutomation({ mode: (e.target as HTMLSelectElement).value as 'time' | 'beat' })}
                  >
                    <option value="beat">Beat</option>
                    <option value="time">Time</option>
                  </select>
                  {#if (auto?.mode ?? 'beat') === 'beat'}
                    <input
                      type="number" min="1" max="64" step="1"
                      class="stage-auto-interval"
                      value={auto?.beats ?? 8}
                      onchange={(e) => surfaceStore.updateEffectAutomation({ beats: parseInt((e.target as HTMLInputElement).value) || 8 })}
                      title="Beats per step"
                    />
                    <span class="stage-auto-unit">bts</span>
                  {:else}
                    <input
                      type="number" min="0.5" max="60" step="0.5"
                      class="stage-auto-interval"
                      value={auto?.seconds ?? 4}
                      onchange={(e) => surfaceStore.updateEffectAutomation({ seconds: parseFloat((e.target as HTMLInputElement).value) || 4 })}
                      title="Seconds per step"
                    />
                    <span class="stage-auto-unit">sec</span>
                  {/if}
                </div>

                <!-- Add new effect — dropdown + button so the user
                     picks the type, clicks Add, and the effect
                     appears at the bottom of the list with defaults. -->
                <div class="stage-fx-add">
                  <select bind:value={stageAddType} class="stage-fx-select">
                    {#each STAGE_EFFECT_CATALOG as def (def.type)}
                      <option value={def.type}>{def.icon} {def.label}</option>
                    {/each}
                  </select>
                  <button class="add-effect-btn" onclick={() => surfaceStore.addStageEffect(stageAddType)}>+ Add</button>
                </div>

                <div class="effects-section">
                  <div class="effects-list">
                    {#each effects as eff (eff.id)}
                      {@const def = getEffectDef(eff.type)}
                      {@const isLive = activeId === eff.id}
                      <div class="effect-item" class:live={isLive}>
                        <div class="effect-header" onclick={() => expandedEffectId = expandedEffectId === eff.id ? null : eff.id}>
                          <!-- Live radio — exactly one effect runs at a time. -->
                          <button
                            class="effect-live-radio"
                            class:active={isLive}
                            onclick={(e) => { e.stopPropagation(); toggleStageActiveEffect(eff.id); }}
                            title="Activate this effect (only one runs at a time)"
                          >{isLive ? '◉' : '○'}</button>
                          <span class="effect-name">
                            <span class="stage-fx-icon">{def?.icon ?? '◆'}</span>
                            {def?.label ?? eff.type}
                          </span>
                          <!-- Cycle-include toggle. Auto-cycle visits
                               only ↻-included effects; muting this
                               doesn't deactivate the effect if it's
                               currently live. -->
                          <button
                            class="stage-effect-hold-button"
                            class:active={isLive}
                            class:pressed={!!heldStageEffects[eff.id]}
                            type="button"
                            title={`Hold to show ${def?.label ?? eff.type}`}
                            aria-label={`Hold to show ${def?.label ?? eff.type}`}
                            data-midi-path={`vj:stage-effect:${eff.id}:hold`}
                            data-midi-label={`Stage FX Hold: ${def?.label ?? eff.type}`}
                            data-midi-mode="toggle"
                            data-midi-min="0"
                            data-midi-max="1"
                            data-keyboard-mode="momentary"
                            onpointerdown={(e) => handleStageEffectHoldPointerDown(e, eff.id)}
                            onpointerup={(e) => handleStageEffectHoldPointerEnd(e, eff.id)}
                            onpointercancel={(e) => handleStageEffectHoldPointerEnd(e, eff.id)}
                            onlostpointercapture={(e) => handleStageEffectHoldPointerEnd(e, eff.id)}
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
                            onclick={(e) => { e.stopPropagation(); surfaceStore.updateStageEffect(eff.id, { enabled: !eff.enabled }); }}
                            title={eff.enabled ? 'In auto-cycle (click to exclude)' : 'Excluded from auto-cycle (click to include)'}
                          >{eff.enabled ? '↻' : '⊘'}</button>
                          <span class="effect-expand">{expandedEffectId === eff.id ? '▼' : '▶'}</span>
                          <button
                            class="effect-delete"
                            onclick={(e) => { e.stopPropagation(); surfaceStore.deleteStageEffect(eff.id); }}
                            title="Remove"
                          >×</button>
                        </div>
                        {#if expandedEffectId === eff.id}
                          <div class="effect-params">
                      {#if def?.description}<p class="stage-effect-description">{def.description}</p>{/if}
                            <div class="param-row">
                              <span>Opacity</span>
                              <input
                                type="range" min="0" max="1" step="0.01"
                                value={eff.opacity}
                                oninput={(e) => surfaceStore.updateStageEffect(eff.id, {
                                  opacity: parseFloat((e.target as HTMLInputElement).value)
                                })}
                              />
                              <span class="param-val">{eff.opacity.toFixed(2)}</span>
                            </div>
                            {#each def?.paramSpecs ?? [] as spec (spec.key)}
                              <div class="param-row">
                                <span>{spec.label}</span>
                                <input
                                  type="range"
                                  min={spec.min}
                                  max={spec.max}
                                  step={spec.step ?? 0.01}
                                  value={eff.params[spec.key] ?? def?.defaultParams[spec.key] ?? 0}
                                  oninput={(e) => surfaceStore.updateStageEffectParam(eff.id, spec.key,
                                    parseFloat((e.target as HTMLInputElement).value)
                                  )}
                                />
                                <span class="param-val">{(eff.params[spec.key] ?? def?.defaultParams[spec.key] ?? 0).toFixed(2)}</span>
                              </div>
                            {/each}
                            <StageFxChaseControls effect={eff} target="surface" onUpdate={(patch) => surfaceStore.updateStageEffect(eff.id, patch)} />
                          </div>
                        {/if}
                      </div>
                    {/each}
                    {#if effects.length === 0}
                      <div class="no-effects">No effects yet. Pick one above and click <strong>+ Add</strong>.</div>
                    {/if}
                  </div>
                </div>
              {/if}
            {:else if (effectsTab === 'layer' || effectsTab === 'clip') && selectedLayerIndex === null}
              <div class="no-effects">Click a layer to edit effects</div>
            {:else if effectsTab === 'clip' && selectedLayerIndex !== null && paramLayerStates[selectedLayerIndex].activeColumn === null}
              <div class="no-effects">No active clip on layer {selectedLayerIndex + 1}</div>
              {#if selectedTriggerCell && selectedTriggerCell.row === selectedLayerIndex && selectedTriggerCell.bank === paramDeck && selectedTriggerCell.blockId === $vjClipLauncher.activeBlockId}
                {@const selectedCell = selectedTriggerCell}
                {@const selectedClip = deckGrid(paramDeck)[selectedCell.row]?.[selectedCell.column]}
                {#if selectedClip?.id === selectedCell.clipId}
                  <details class="clip-overrides" data-help-page="clip-launcher">
                    <summary>Clip overrides <span class:custom={hasClipOverrides(selectedClip)}>{hasClipOverrides(selectedClip) ? 'Custom' : 'Default'}</span></summary>
                    <p>Use the layer settings by default. Changes here apply only to this clip.</p>
                  <VJClipLaunchOptions clip={selectedClip}
                    onChange={(patch) => vjClipLauncher.setClipLaunchOptions(selectedCell.row, selectedCell.column, patch, paramDeck)} />
                  <label class="launch-option-row">
                    Trigger
                    <select aria-label="Clip trigger mode" value={selectedClip.triggerStyle ?? 'normal'}
                      onchange={(e) => vjClipLauncher.setClipTriggerStyle(selectedCell.row, selectedCell.column, e.currentTarget.value as 'normal' | 'toggle' | 'piano', paramDeck)}>
                      <option value="normal">Normal — restart</option>
                      <option value="toggle">Toggle — start / stop</option>
                      <option value="piano">Piano — hold to play</option>
                    </select>
                  </label>
                  </details>
                {/if}
              {/if}
            {:else}
              <div class="effects-info">
                <span class="effects-info-label">{effectsTabLabel}</span>
                {#if effectsTab === 'composition'}
                  <p class="effects-info-hint">Applied to all output</p>
                {/if}
              </div>
              {#if selectedLayerIndex !== null && (effectsTab === 'layer' || effectsTab === 'clip')}
                {@const transitionLayer = paramLayerStates[selectedLayerIndex]}
                {#if effectsTab === 'clip' && transitionLayer.activeClip && transitionLayer.activeColumn !== null}
                  <details class="clip-overrides" data-help-page="clip-launcher">
                    <summary>Clip overrides <span class:custom={hasClipOverrides(transitionLayer.activeClip)}>{hasClipOverrides(transitionLayer.activeClip) ? 'Custom' : 'Default'}</span></summary>
                    <p>Fader start, column protection and transitions use the layer settings unless overridden here. Trigger mode belongs to this clip.</p>
                  <VJClipLaunchOptions clip={transitionLayer.activeClip}
                    onChange={(patch) => vjClipLauncher.setClipLaunchOptions(selectedLayerIndex!, transitionLayer.activeColumn!, patch, paramDeck)} />
                  <label class="launch-option-row">
                    Trigger
                    <select aria-label="Clip trigger mode" value={transitionLayer.activeClip.triggerStyle ?? 'normal'}
                      onchange={(e) => vjClipLauncher.setClipTriggerStyle(selectedLayerIndex!, transitionLayer.activeColumn!, e.currentTarget.value as 'normal' | 'toggle' | 'piano', paramDeck)}>
                      <option value="normal">Normal — restart</option>
                      <option value="toggle">Toggle — start / stop</option>
                      <option value="piano">Piano — hold to play</option>
                    </select>
                  </label>
                  <VJTransitionControls clipOverride contextKey={`${paramDeck}:${selectedLayerIndex}:${transitionLayer.activeColumn}:${transitionLayer.activeClip.id}`}
                    duration={transitionLayer.activeClip.transitionDuration}
                    style={transitionLayer.activeClip.transitionStyle}
                    inheritedDuration={transitionLayer.transitionDuration ?? 0}
                    inheritedStyle={transitionLayer.transitionStyle ?? 'dissolve'}
                    onChange={(patch) => vjClipLauncher.setClipTransition(selectedLayerIndex!, transitionLayer.activeColumn!, patch, paramDeck)}
                  />
                  </details>
                {/if}
              {/if}
              <div class="effects-section">
                <div class="effects-header">
                  <span>Effects</span>
                  <button class="add-effect-btn" onclick={() => showEffectPicker = true}>+ Add</button>
                </div>
                {#key `${effectsTab}:${paramDeck}:${selectedLayerIndex}:${selectedLayerState?.activeClip?.id ?? ''}`}
                  <EffectChainPresets effects={currentEffects} nativeOnly={nativeInventoryLocked}
                    companionEffects={effectsTab === 'composition' ? [] : effectsTab === 'clip' ? (selectedLayerState?.effects ?? []) : (selectedLayerState?.activeClip?.effects ?? [])}
                    disabled={effectsTab !== 'composition' && (selectedLayerIndex === null || (effectsTab === 'clip' && !selectedLayerState?.activeClip))}
                    onApply={(effects) => {
                      if (effectsTab === 'composition' || effectsTab === 'layer' || effectsTab === 'clip')
                        vjClipLauncher.setEffectChain(effectsTab, effects, selectedLayerIndex ?? 0, paramDeck);
                      expandedEffectId = null;
                    }} />
                {/key}
                <div class="effects-list">
                  {#if effectChainWarning}
                    <p class="effect-chain-warning" role="status">{effectChainWarning}</p>
                  {/if}
                  {#each currentEffects as effect (effect.id)}
                    {@const pendingNativeEffect = nativeEffectPending(effect.type)}
                    <div class="effect-item" class:disabled={!effect.enabled} class:native-pending={pendingNativeEffect}>
                      <div class="effect-header" onclick={() => expandedEffectId = expandedEffectId === effect.id ? null : effect.id}>
                        <button class="effect-toggle" class:active={effect.enabled}
                          disabled={pendingNativeEffect && !effect.enabled}
                          title={pendingNativeEffect ? 'Pending native port' : (effect.enabled ? 'Bypass this effect' : 'Enable this effect')}
                          onclick={(e) => { e.stopPropagation(); toggleVJEffectIfNativeReady(effect); }}>
                          {effect.enabled ? '●' : '○'}
                        </button>
                        <span class="effect-name">{effect.type}</span>
                        <span class="effect-expand">{expandedEffectId === effect.id ? '▼' : '▶'}</span>
                        <button aria-label="Delete this effect" class="effect-delete" onclick={(e) => { e.stopPropagation(); deleteEffect(effect.id); }}>×</button>
                      </div>
                      {#if expandedEffectId === effect.id}
                        <div class="effect-params">
                          {#if pendingNativeEffect}
                            <div class="native-effect-lockout">
                              Pending native port. Disable or remove this effect before using it in native v2.
                            </div>
                          {/if}
                          {#if getEffectPresets(effect.type).length > 0}
                            <details open>
                              <summary>Presets</summary>
                              <div class="param-row">
                                <span>Preset</span>
                                <select
                                  value={vjPresetSelection[effect.id] ?? ''}
                                  onchange={(e) => {
                                    vjPresetSelection = { ...vjPresetSelection, [effect.id]: (e.target as HTMLSelectElement).value };
                                  }}
                                >
                                  <option value="">Select preset</option>
                                  {#each getEffectPresets(effect.type) as preset, i}
                                    <option value={String(i)}>{preset.name}</option>
                                  {/each}
                                </select>
                              </div>
                              <div class="param-row">
                                <button class="btn-small" onclick={() => applyVJPreset(effect)}>Apply preset</button>
                              </div>
                            </details>
                          {/if}

                          <details open>
                            <summary>Controls</summary>
                          {#if effect.type === 'cubeLut'}
                            <CubeLutControls lut={effect.params.cubeLut} contextKey={`${effectsTab}:${paramDeck}:${selectedLayerIndex}:${selectedLayerState?.activeClip?.id ?? ''}:${effect.id}`} onChange={(lut) => updateEffectParam(effect.id, 'cubeLut', lut)} />
                          {/if}
                          <!-- Param renderer mirrors LayerPanel: try
                               effectParamLabels (rich metadata covering
                               every effect with curated min/max/step),
                               fall back to getNumericEffectParams which
                               extracts numeric keys from the renderer's
                               default-params catalog. This eliminates
                               the "no available parameters" pit that
                               older effects with no EFFECT_PARAM_DEFS
                               entry used to fall into.

                               For the 'layer' tab (deck slot effects),
                               numeric params route through EffectParamRow
                               so the user gets the Auto / audio
                               modulation dropdown just like mapping mode.
                               The 'clip' and 'composition' tabs use a
                               simpler slider since their effects don't
                               live on the layer state the audio engine
                               + autoEngine drive. -->
                          {#if (effectParamLabels[effect.type] && Object.keys(effectParamLabels[effect.type]!).length > 0) || getNumericEffectParams(effect.type).length > 0}
                            {@const _paramMeta = effectParamLabels[effect.type]}
                            {@const _fallbackKeys = !_paramMeta ? getNumericEffectParams(effect.type) : []}
                            {#if _paramMeta}
                              {#each Object.entries(_paramMeta) as [paramKey, meta]}
                                {#if meta.type === 'select' && meta.options}
                                  <div class="param-row">
                                    <span class="param-name">{meta.label}</span>
                                    <select
                                      value={(effect.params as Record<string, number>)[paramKey] ?? meta.default}
                                      onchange={(e) => updateEffectParam(effect.id, paramKey, parseFloat((e.target as HTMLSelectElement).value))}
                                      style="flex:1; height:var(--ga-control-h-sm, 22px); background:var(--ga-slot, #060504); color:var(--ga-ink-0, #f2ede4); border:1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); border-radius:var(--ga-r-hard, 5px); padding:0 4px; font-size:var(--ga-text-control, 12px);">
                                      {#each meta.options as opt}
                                        <option value={opt.value}>{opt.label}</option>
                                      {/each}
                                    </select>
                                  </div>
                                {:else if meta.type === 'color' && meta.colorParams}
                                  <div class="param-row">
                                    <span class="param-name">{meta.label}</span>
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
                                        if (meta.colorParams) {
                                          updateEffectParam(effect.id, meta.colorParams.r, r);
                                          updateEffectParam(effect.id, meta.colorParams.g, g);
                                          updateEffectParam(effect.id, meta.colorParams.b, b);
                                        }
                                      }}
                                      style="flex:0 0 40px; height:22px; padding:0; border:1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); border-radius:3px; cursor:pointer;" />
                                  </div>
                                {:else if effectsTab === 'composition' || ((effectsTab === 'layer' || effectsTab === 'clip') && selectedLayerIndex !== null)}
                                  <EffectParamRow
                                    label={meta.label}
                                    value={(effect.params as Record<string, number>)[paramKey] ?? meta.default}
                                    min={meta.min as number}
                                    max={meta.max as number}
                                    step={meta.step as number}
                                    layerIndex={selectedLayerIndex ?? 0}
                                    effectId={effect.id}
                                    paramName={paramKey}
                                    target="vj"
                                    vjBank={paramDeck}
                                    vjEffectScope={effectsTab === 'composition' ? 'composition' : effectsTab === 'clip' ? 'clip' : 'layer'}
                                    displayValue={(v) => (meta.max as number) <= 1 ? (v * 100).toFixed(0) + '%' : v.toFixed(2)}
                                    onChange={(v) => updateEffectParam(effect.id, paramKey, v)}
                                  />
                                {:else}
                                  <!-- Composition / clip tabs: plain slider, no modulation dropdown. -->
                                  {@const val = (effect.params as Record<string, number>)[paramKey] ?? meta.default}
                                  <div class="param-row">
                                    <span class="param-name">{meta.label}</span>
                                    <input type="range" min={meta.min as number} max={meta.max as number} step={meta.step as number} value={val}
                                      oninput={(e) => updateEffectParam(effect.id, paramKey, parseFloat((e.target as HTMLInputElement).value))}
                                      data-midi-path="vj:fx:{effect.id}:{paramKey}"
                                      data-midi-label="{effect.type} {meta.label}"
                                      data-midi-min={meta.min}
                                      data-midi-max={meta.max}
                                      data-midi-step={meta.step} />
                                    <span class="param-value">{val.toFixed((meta.step as number) < 0.1 ? 2 : (meta.step as number) < 1 ? 1 : 0)}</span>
                                  </div>
                                {/if}
                              {/each}
                            {:else}
                              <!-- Fallback: effect has no curated metadata.
                                   Walk the numeric defaults so users still
                                   get sliders (0..1 range, 0.01 step) for
                                   every adjustable param. -->
                              {#each _fallbackKeys as paramKey}
                                {#if effectsTab === 'composition' || ((effectsTab === 'layer' || effectsTab === 'clip') && selectedLayerIndex !== null)}
                                  <EffectParamRow
                                    label={paramKey}
                                    value={(effect.params as Record<string, number>)[paramKey] ?? 0.5}
                                    min={0}
                                    max={1}
                                    step={0.01}
                                    layerIndex={selectedLayerIndex ?? 0}
                                    effectId={effect.id}
                                    paramName={paramKey}
                                    target="vj"
                                    vjBank={paramDeck}
                                    vjEffectScope={effectsTab === 'composition' ? 'composition' : effectsTab === 'clip' ? 'clip' : 'layer'}
                                    displayValue={(v) => (v * 100).toFixed(0) + '%'}
                                    onChange={(v) => updateEffectParam(effect.id, paramKey, v)}
                                  />
                                {:else}
                                  {@const val = (effect.params as Record<string, number>)[paramKey] ?? 0.5}
                                  <div class="param-row">
                                    <span class="param-name">{paramKey}</span>
                                    <input type="range" min="0" max="1" step="0.01" value={val}
                                      oninput={(e) => updateEffectParam(effect.id, paramKey, parseFloat((e.target as HTMLInputElement).value))} />
                                    <span class="param-value">{(val * 100).toFixed(0)}%</span>
                                  </div>
                                {/if}
                              {/each}
                            {/if}
                          {:else}
                            <div class="param-row"><span class="no-params">No adjustable parameters</span></div>
                          {/if}
                          </details>
                        </div>
                      {/if}
                    </div>
                  {/each}
                  {#if currentEffects.length === 0}
                    <div class="no-effects">No effects - add one above</div>
                  {/if}
                </div>
              </div>
            {/if}
          </div>
        </div>

        <!-- CENTER: Preview 16:9 (+ stacked deck confidence monitors in split-deck mode) -->
        <div class="preview-wrapper" class:ab-monitoring={deckMonitorsVisible} style:--vj-out-aspect={outputAspect} bind:this={previewWrapperEl}>
          <VJFluxPanel wrapperEl={previewWrapperEl} previewEl={previewContainerEl} reversed={!!$settings.ui.vjLayoutReversed} layoutKey={`${abDeckCentre}:${deckMonitorsVisible}`} overlay={deckMonitorsVisible} />
          <div class="preview-layout" style:--ab-cx-measured={abDeckCentre === null ? null : `${abDeckCentre - fluxShift}px`} style:left={fluxShift ? `${fluxShift}px` : null} style:right={fluxPushes && $settings.ui.vjLayoutReversed ? `${$vjFluxWidth + 8}px` : null}>
            <div class="preview-container program-preview" class:native-hole={nativePreviewActive} bind:this={previewContainerEl}>
              <canvas bind:this={previewCanvas} class="preview-canvas" class:hidden-for-native={nativePreviewActive}></canvas>
              <AbletonCountdown />
              {#if $vjClipLauncher.stageMode && !$vjClipLauncher.layerStates.some(state => state.activeClip) && !$vjClipLauncher.bankBLayerStates.some(state => state.activeClip)}
                {#if $project.layers.some(layer => layer.type === 'screen' && layer.visible)}
                  <svg class="stage-preview-guides" viewBox="0 0 100 100" preserveAspectRatio="none" aria-label="Stage screen slice boundaries">
                    {#each $project.layers.filter(layer => layer.type === 'screen' && layer.visible) as screen (screen.id)}
                      <polygon points={`${screen.corners.topLeft.x * 100},${(1 - screen.corners.topLeft.y) * 100} ${screen.corners.topRight.x * 100},${(1 - screen.corners.topRight.y) * 100} ${screen.corners.bottomRight.x * 100},${(1 - screen.corners.bottomRight.y) * 100} ${screen.corners.bottomLeft.x * 100},${(1 - screen.corners.bottomLeft.y) * 100}`} />
                    {/each}
                  </svg>
                {:else}
                  <div class="stage-preview-empty">No stage screens · open Stage Edit to create one</div>
                {/if}
              {/if}
              <div class="preview-label">{deckMonitorsVisible ? 'PROGRAM' : 'OUTPUT PREVIEW'}</div>
              {#if activeOutputOverrides.length > 0}
                <div
                  class="output-override-badge"
                  title="Output overrides are active. They live in Screens → Output, not in the project, so they stay on until turned off."
                >
                  {activeOutputOverrides.join(' · ')}
                </div>
              {/if}
            </div>
            {#if deckMonitorsVisible}
              <div class="deck-preview-stack" aria-label="Deck confidence monitors">
                <div
                  class="deck-preview-container deck-monitor-hole"
                  class:deck-live={$vjCrossfader < 0.5}
                  bind:this={deckMonitorAEl}
                >
                  {#if nativePresenterUnsupported}
                    <canvas class="deck-preview-canvas" bind:this={deckMonitorACanvas}></canvas>
                  {/if}
                  <div class="deck-preview-label">
                    <strong>A</strong>
                    <span>DECK A</span>
                  </div>
                </div>
                <div
                  class="deck-preview-container deck-monitor-hole"
                  class:deck-live={$vjCrossfader >= 0.5}
                  bind:this={deckMonitorBEl}
                >
                  {#if nativePresenterUnsupported}
                    <canvas class="deck-preview-canvas" bind:this={deckMonitorBCanvas}></canvas>
                  {/if}
                  <div class="deck-preview-label">
                    <strong>B</strong>
                    <span>DECK B</span>
                  </div>
                </div>
              </div>
            {/if}
          </div>
        </div>

        <!-- RIGHT: Full-height VJ tray. Uses the shared mapping MediaTray so browser controls stay identical. -->
        <div class="right-panel-vj" class:collapsed={mediaTrayCollapsed}>
          <button
            class="vj-right-tray-toggle"
            onclick={() => mediaTrayCollapsed = !mediaTrayCollapsed}
            title={mediaTrayCollapsed ? 'Open media and controls' : 'Close media and controls'}
            aria-label={mediaTrayCollapsed ? 'Open media and controls' : 'Close media and controls'}
          >
            <svg class="media-tray-glyph" viewBox="0 0 28 28" fill="none" aria-hidden="true">
              <path class="ghost-body" d="M14 4.2c-4.25 0-7.5 3.35-7.5 7.7v10l2.55-1.9 2.35 2.05 2.6-2.05 2.6 2.05L18.95 20l2.55 1.9v-10c0-4.35-3.25-7.7-7.5-7.7Z" />
              <circle class="ghost-eye" cx="11.1" cy="12.2" r="1.25" />
              <circle class="ghost-eye" cx="16.9" cy="12.2" r="1.25" />
              <path class="ghost-mouth" d="M12 16.1c1.25.85 2.75.85 4 0" />
            </svg>
            <span class="media-tray-tab-label">media</span>
          </button>

          {#if !mediaTrayCollapsed}
          <div class="vj-right-tray-content">
            <div class="vj-clip-controls-stack">
          <!-- Shader Parameters (above media tabs) -->
          <!-- Performer-driven clips edit their params inside Performer's own
               SHADER tab; showing this panel too would give the user two
               copies, and this one writes to a grid cell the transient clip
               does not occupy, so its edits went nowhere. -->
          {#if selectedLayerIndex !== null && selectedLayerState?.activeClip?.type === 'shader' && selectedLayerState?.activeClip?.shaderCode && showShaderParams && !(selectedLayerState.activeClip as any)._performerOwned}
            {#if selectedClipShaderInputs.length > 0}
              <div class="shader-params-panel">
                <div class="shader-params-panel-header">
                  <span class="shader-params-overlay-title">
                    {selectedLayerState.activeClip.name}
                    <span class="shader-params-layer-badge">L{selectedLayerIndex! + 1}</span>
                    {#if clipIsAudioReady}
                      <span class="audio-ready-badge" title="Audio-reactive shader">♪</span>
                    {/if}
                  </span>
                  <!-- ↺ Reset every shader param to its ISF
                       INPUT.DEFAULT. Sits beside close — matches the
                       per-effect reset button pattern in LayerPanel. -->
                  <button class="shader-params-reset" onclick={resetShaderParamsToDefaults} title="Reset all params to defaults" aria-label="Reset all params to defaults">↺</button>
                  <button aria-label="Close shader parameters" class="shader-params-close" onclick={() => showShaderParams = false}>×</button>
                </div>
                <!-- Audio-warn: only show when there's an actual AUDIO
                     source bound to a param (not Auto / not Manual).
                     The warning is specifically about audio uniforms
                     vs the shader's lack of them; "Auto" is a
                     playhead, not audio-reactive, so showing this
                     for an auto-bound param is just noise. -->
                {#if !clipIsAudioReady && selectedClipShaderInputs.some(i => {
                  const kClip = activeClipId ? modulationMap.get(modKeyShader(selectedLayerIndex!, i.NAME, paramDeck, 'vj', activeClipId)) : undefined;
                  const m = kClip ?? modulationMap.get(modKeyShader(selectedLayerIndex!, i.NAME, paramDeck));
                  return m && m.source !== 'manual' && m.source !== 'auto';
                })}
                  <div class="audio-warn">This shader doesn't use audio uniforms — modulation controls parameters only, not the shader's internal audio response.</div>
                {/if}
                <div class="shader-params-panel-list">
                  {#if selectedLayerState.activeClip}
                    {@const _mmClip = selectedLayerState.activeClip}
                    <MusicMotionControl
                      settings={_mmClip.musicMotion}
                      inputs={selectedClipMotionInputs}
                      onchange={(next) => vjClipLauncher.setClipMusicMotion(_mmClip.id, next)}
                    />
                  {/if}
                  {#each selectedClipShaderInputs as input (input.NAME)}
                    <!-- Inline the modulationMap lookup so the @const
                         expression's reactive dependency on the store
                         map is visible to Svelte's template tracker.
                         Going through getParamModulation() hid the
                         dependency since Svelte doesn't trace through
                         function bodies — that's why earlier revs
                         didn't re-render after the dropdown change. -->
                    <!-- Prefer the clip-keyed (vjc:) modulation so two
                         different shaders with the same param name
                         (e.g. both have "speed") don't share an auto
                         binding. Falls back to legacy layer-keyed for
                         older mods that haven't been migrated. -->
                    {@const _modKeyClip = activeClipId ? modKeyShader(selectedLayerIndex!, input.NAME, paramDeck, 'vj', activeClipId) : null}
                    {@const _modKey = modKeyShader(selectedLayerIndex!, input.NAME, paramDeck, 'vj')}
                    {@const mod = (_modKeyClip ? modulationMap.get(_modKeyClip) : undefined) ?? modulationMap.get(_modKey)}
                    <!-- Auto state lives on the clip itself (shaderValueAuto sidecar);
                         audio / LFO sources still go through the modulation store.
                         The select value reflects whichever is active — Auto wins
                         if both somehow exist (mutually exclusive in normal flow). -->
                    {@const _shaderAuto = paramLayerStates[selectedLayerIndex!]?.activeClip?.shaderValueAuto?.[input.NAME] as (AutoConfig | undefined)}
                    {@const _currentSource = _shaderAuto ? 'auto' : (mod?.source ?? 'manual')}
                    {@const isModulated = _currentSource !== 'manual'}
                    <div class="shader-param" class:modulated={isModulated} data-modkey={_modKey} data-modsrc={_currentSource}>
                      <div class="shader-param-header">
                        <span class="shader-param-name">{input.LABEL || input.NAME}</span>
                        <button class="mod-source-chip" class:active={isModulated} class:open={modTrayParam === input.NAME}
                          title="Modulation — audio bands, LFO with BPM sync, auto playhead"
                          onclick={(e) => toggleModTray(input.NAME, e.currentTarget as HTMLElement)}
                        >{modSourceLabel(_currentSource, !!_shaderAuto)}</button>
                      </div>
                      {#if input.TYPE === 'float' || input.TYPE === 'event'}
                        <!-- Inline the value read against paramLayerStates
                             so Svelte sees the reactive dependency in the
                             template — going through getShaderParamValue()
                             hid the dep, so the slider thumb didn't move
                             when the modulation engine wrote new values to
                             the active clip. Same pattern fix as the
                             {@const mod = ...} above. -->
                        {@const _baseVal = paramLayerStates[selectedLayerIndex!]?.activeClip?.shaderValues?.[input.NAME] as number | undefined}
                        {@const _liveVal = deckLiveShaderValue($liveParamsTick, selectedLayerIndex!, input.NAME)}
                        {@const _sliderVal = typeof _liveVal === 'number' ? _liveVal : typeof _baseVal === 'number' ? _baseVal : ((input.DEFAULT as number) ?? input.MIN ?? 0)}
                        <div class="shader-param-slider">
                          <div class="slider-track-wrap">
                            <input type="range" min={input.MIN ?? 0} max={input.MAX ?? 1} step={((input.MAX ?? 1) - (input.MIN ?? 0)) / 200}
                              value={_sliderVal}
                              oninput={(e) => { markUserInteracting(`vj:${selectedLayerIndex}:shader:${input.NAME}`); setShaderParamValue(selectedLayerIndex!, input.NAME, parseFloat((e.target as HTMLInputElement).value)); }} class="param-slider"
                              data-midi-path="{paramDeck === 'B' ? 'vj-b' : 'vj'}:{selectedLayerIndex}:shader:{input.NAME}"
                              data-midi-label="{input.LABEL || input.NAME}"
                              data-midi-min={input.MIN ?? 0}
                              data-midi-max={input.MAX ?? 1}
                              data-midi-step={((input.MAX ?? 1) - (input.MIN ?? 0)) / 200} />
                            {#if isModulated && modGhostValues[input.NAME] !== undefined}
                              <div class="mod-ghost" style="left: {((modGhostValues[input.NAME] - (input.MIN ?? 0)) / ((input.MAX ?? 1) - (input.MIN ?? 0))) * 100}%"></div>
                            {/if}
                            <!-- Auto-mode slippers — overlay on the
                                 main slider track. Slipper inputs use
                                 the SAME min/max as the slider above
                                 so the cyan thumb visually aligns
                                 with the slider's actual range, even
                                 for shaders with non-0..1 inputs
                                 (e.g. MIN=-5 MAX=5 used to squish the
                                 slippers into the left 10% of the
                                 track). Internal storage stays as
                                 0..1 fractions; we map to/from the
                                 absolute slider range at the boundary. -->
                            {#if _shaderAuto}
                              {@const _rMin = input.MIN ?? 0}
                              {@const _rMax = input.MAX ?? 1}
                              {@const _rSpan = (_rMax - _rMin) || 1}
                              {@const _aMin = _shaderAuto.min}
                              {@const _aMax = _shaderAuto.max}
                              {@const _aMinFrac = (_aMin - _rMin) / _rSpan}
                              {@const _aMaxFrac = (_aMax - _rMin) / _rSpan}
                              <div class="slipper-fill" style="left: {_aMinFrac * 100}%; right: {(1 - _aMaxFrac) * 100}%"></div>
                              <input type="range" min={_rMin} max={_rMax} step={_rSpan / 200} value={_aMin}
                                class="slipper slipper-min"
                                oninput={(e) => {
                                  const v = parseFloat((e.target as HTMLInputElement).value);
                                  setShaderAutoField(input.NAME, 'min', Math.min(v, _aMax - _rSpan * 0.02));
                                }} />
                              <input type="range" min={_rMin} max={_rMax} step={_rSpan / 200} value={_aMax}
                                class="slipper slipper-max"
                                oninput={(e) => {
                                  const v = parseFloat((e.target as HTMLInputElement).value);
                                  setShaderAutoField(input.NAME, 'max', Math.max(v, _aMin + _rSpan * 0.02));
                                }} />
                            {/if}
                          </div>
                          <span class="param-val">{(isModulated && modGhostValues[input.NAME] !== undefined ? modGhostValues[input.NAME] : _sliderVal).toFixed(2)}</span>
                        </div>
                        <!-- Auto transport / speed moved into the
                             ModTray popover. Range slippers stay on
                             the main slider track above (see .slipper
                             inputs) since they map 1:1 to the param's
                             pixels. -->

                      {:else if input.TYPE === 'bool'}
                        <div class="shader-param-toggle">
                          <button class="bool-toggle" class:on={getShaderParamValue(selectedLayerIndex!, input.NAME, 0) > 0.5}
                            onclick={() => { const cur = getShaderParamValue(selectedLayerIndex!, input.NAME, 0); setShaderParamValue(selectedLayerIndex!, input.NAME, cur > 0.5 ? 0 : 1); }}
                            data-midi-path="{paramDeck === 'B' ? 'vj-b' : 'vj'}:{selectedLayerIndex}:shader:{input.NAME}"
                            data-midi-label="{input.LABEL || input.NAME}"
                            data-midi-discrete="true">
                            {getShaderParamValue(selectedLayerIndex!, input.NAME, 0) > 0.5 ? 'On' : 'Off'}
                          </button>
                        </div>
                      {:else if input.TYPE === 'long' && input.VALUES && input.LABELS}
                        <div class="shader-param-select">
                          <select class="long-select" value={getShaderParamValue(selectedLayerIndex!, input.NAME, (input.DEFAULT as number) ?? 0)}
                            onchange={(e) => setShaderParamValue(selectedLayerIndex!, input.NAME, parseInt((e.target as HTMLSelectElement).value))}
                            data-midi-path="{paramDeck === 'B' ? 'vj-b' : 'vj'}:{selectedLayerIndex}:shader:{input.NAME}"
                            data-midi-label="{input.LABEL || input.NAME}"
                            data-midi-discrete="true">
                            {#each input.VALUES as val, i}<option value={val}>{input.LABELS?.[i] ?? val}</option>{/each}
                          </select>
                        </div>
                      {:else if input.TYPE === 'long'}
                        <div class="shader-param-slider">
                          <input type="range" min={input.MIN ?? 0} max={input.MAX ?? 10} step="1"
                            value={getShaderParamValue(selectedLayerIndex!, input.NAME, (input.DEFAULT as number) ?? 0)}
                            oninput={(e) => setShaderParamValue(selectedLayerIndex!, input.NAME, parseInt((e.target as HTMLInputElement).value))} class="param-slider"
                            data-midi-path="{paramDeck === 'B' ? 'vj-b' : 'vj'}:{selectedLayerIndex}:shader:{input.NAME}"
                            data-midi-label="{input.LABEL || input.NAME}"
                            data-midi-min={input.MIN ?? 0}
                            data-midi-max={input.MAX ?? 10}
                            data-midi-step="1" />
                          <span class="param-val">{getShaderParamValue(selectedLayerIndex!, input.NAME, (input.DEFAULT as number) ?? 0)}</span>
                        </div>
                      {/if}
                    </div>
                  {/each}
                </div>

                <!-- The mod tray — one instance for the whole panel,
                     anchored to whichever param chip was clicked. All
                     depth / invert / LFO speed / BPM-sync / auto
                     transport tuning lives here. -->
                {#if modTrayParam && modTrayAnchor && selectedLayerIndex !== null}
                  {@const _tInput = selectedClipShaderInputs.find(i => i.NAME === modTrayParam)}
                  {@const _tModClipKey = activeClipId ? modKeyShader(selectedLayerIndex, modTrayParam, paramDeck, 'vj', activeClipId) : null}
                  {@const _tMod = (_tModClipKey ? modulationMap.get(_tModClipKey) : undefined) ?? modulationMap.get(modKeyShader(selectedLayerIndex, modTrayParam, paramDeck, 'vj'))}
                  {@const _tAuto = paramLayerStates[selectedLayerIndex]?.activeClip?.shaderValueAuto?.[modTrayParam] as (AutoConfig | undefined)}
                  <ModTray
                    label={_tInput?.LABEL || modTrayParam}
                    anchor={modTrayAnchor}
                    source={_tMod?.source ?? 'manual'}
                    mod={_tMod}
                    auto={_tAuto}
                    onClose={() => modTrayParam = null}
                    onSetSource={(s) => setShaderParamSource(selectedLayerIndex!, modTrayParam!, s, _tInput?.MIN ?? 0, _tInput?.MAX ?? 1)}
                    onPatchMod={(p) => patchShaderMod(modTrayParam!, p)}
                    onPatchAuto={(p) => patchShaderAuto(modTrayParam!, p)}
                    paramMin={_tInput?.MIN ?? 0}
                    paramMax={_tInput?.MAX ?? 1}
                    paramValue={getShaderParamValue(selectedLayerIndex, modTrayParam, _tInput?.MIN ?? 0)}
                  />
                {/if}
              </div>
            {/if}
          {/if}

          <!-- JS Animation Parameters. VJ owns this editor; the embedded
               MediaTray deliberately suppresses Mapping's selected-layer
               parameter panels so stale editors cannot appear below it. -->
          {#if selectedLayerIndex !== null
            && selectedLayerState?.activeClip?.jsAnimation
            && (selectedLayerState.activeClip.type === 'jsanimation' || selectedLayerState.activeClip.type === 'p5js')}
            {@const jsClip = selectedLayerState.activeClip}
            {@const jsAnimation = jsClip.jsAnimation}
            {@const jsParams = jsAnimation?.params ?? []}
            <div class="shader-params-panel js-animation-params-panel">
              <div class="shader-params-panel-header">
                <span class="shader-params-overlay-title">
                  {jsClip.name || 'JS Animation'}
                  <span class="shader-params-layer-badge js-animation-badge">
                    {jsClip.type === 'p5js' ? 'P5' : 'JS'}
                  </span>
                  <span class="shader-params-layer-badge">L{selectedLayerIndex + 1}</span>
                </span>
              </div>
              <div class="shader-params-panel-list">
                {#if jsParams.length > 0}
                  {#each jsParams as param (param.name)}
                    {@const currentValue = jsAnimation?.paramValues?.[param.name] ?? param.default}
                    <div class="shader-param">
                      <div class="shader-param-header">
                        <span class="shader-param-name">{param.label || param.name}</span>
                      </div>
                      {#if param.type === 'number'}
                        {@const minimum = param.min ?? 0}
                        {@const maximum = param.max ?? 1}
                        {@const numericValue = typeof currentValue === 'number' ? currentValue : Number(param.default) || minimum}
                        <div class="shader-param-slider">
                          <input
                            type="range"
                            min={minimum}
                            max={maximum}
                            step={Math.max((maximum - minimum) / 200, 0.001)}
                            value={numericValue}
                            oninput={(event) => setJSAnimationParamValue(
                              selectedLayerIndex!,
                              param.name,
                              parseFloat((event.target as HTMLInputElement).value)
                            )}
                            class="param-slider"
                            data-midi-path="{paramDeck === 'B' ? 'vj-b' : 'vj'}:{selectedLayerIndex}:js:{param.name}"
                            data-midi-label={param.label || param.name}
                            data-midi-min={minimum}
                            data-midi-max={maximum}
                            data-midi-step={Math.max((maximum - minimum) / 200, 0.001)}
                          />
                          <span class="param-val">{numericValue.toFixed(2)}</span>
                        </div>
                      {:else if param.type === 'boolean'}
                        <div class="shader-param-toggle">
                          <button
                            class="bool-toggle"
                            class:on={Boolean(currentValue)}
                            onclick={() => setJSAnimationParamValue(selectedLayerIndex!, param.name, !Boolean(currentValue))}
                            data-midi-path="{paramDeck === 'B' ? 'vj-b' : 'vj'}:{selectedLayerIndex}:js:{param.name}"
                            data-midi-label={param.label || param.name}
                            data-midi-discrete="true"
                          >
                            {Boolean(currentValue) ? 'On' : 'Off'}
                          </button>
                        </div>
                      {:else if param.type === 'color'}
                        <div class="js-color-param">
                          <input
                            type="color"
                            value={jsAnimationColorHex(currentValue)}
                            oninput={(event) => setJSAnimationParamValue(
                              selectedLayerIndex!,
                              param.name,
                              jsAnimationColorValue((event.target as HTMLInputElement).value)
                            )}
                            aria-label={param.label || param.name}
                          />
                          <span>{jsAnimationColorHex(currentValue).toUpperCase()}</span>
                        </div>
                      {:else if param.type === 'text'}
                        <input
                          class="js-text-param"
                          type="text"
                          maxlength="500"
                          value={typeof currentValue === 'string' ? currentValue : String(param.default ?? '')}
                          oninput={(event) => setJSAnimationParamValue(
                            selectedLayerIndex!,
                            param.name,
                            (event.target as HTMLInputElement).value
                          )}
                          onkeydown={(event) => event.stopPropagation()}
                          aria-label={param.label || param.name}
                        />
                      {:else if param.type === 'select'}
                        <select
                          class="js-select-param"
                          value={typeof currentValue === 'string' ? currentValue : String(param.default ?? '')}
                          onchange={(event) => setJSAnimationParamValue(
                            selectedLayerIndex!,
                            param.name,
                            (event.target as HTMLSelectElement).value
                          )}
                          aria-label={param.label || param.name}
                        >
                          {#each param.options ?? [] as option (option)}
                            <option value={option}>{option}</option>
                          {/each}
                        </select>
                      {/if}
                    </div>
                  {/each}
                {:else}
                  <div class="js-no-params">This visual has no adjustable parameters.</div>
                {/if}
              </div>
            </div>
          {/if}

          {#if selectedLayerIndex !== null && selectedLayerState?.activeClip?.type === 'gpu'}
            {@const gpuClip = selectedLayerState.activeClip}
            {@const vjGPUContent = gpuClip.gpuLayerContent || createDefaultGPULayerContent()}
            <div class="shader-params-panel gpu-params-panel">
              <div class="shader-params-panel-header">
                <span class="shader-params-overlay-title">
                  {gpuClip.name || 'GPU Shader'}
                  <span class="shader-params-layer-badge" style="background: var(--ga-blue-a28); color: var(--ga-blue-300);">GPU</span>
                </span>
              </div>
              <div class="shader-params-panel-list">
                <VJGPUClipPanel
                  content={vjGPUContent}
                  onUpdate={(updates) => vjClipLauncher.updateActiveClipGPUContent(selectedLayerIndex!, updates, paramDeck)}
                />
              </div>
            </div>
          {/if}

          {#if selectedLayerIndex !== null && selectedLayerState?.activeClip?.type === 'text'}
            {@const textClip = selectedLayerState.activeClip}
            {@const vjTextContent = textClip.textContent || createDefaultTextContent()}
            <div class="shader-params-panel text-params-panel">
              <div class="shader-params-panel-header">
                <span class="shader-params-overlay-title">
                  {textClip.name || 'Text Creator'}
                  <span class="shader-params-layer-badge" style="background: rgba(244, 114, 182, 0.22); color: #f9a8d4;">TXT</span>
                </span>
              </div>
              <div class="shader-params-panel-list">
                <VJTextClipPanel
                  content={vjTextContent}
                  onUpdate={(updates) => vjClipLauncher.updateActiveClipTextContent(selectedLayerIndex!, updates, paramDeck)}
                />
              </div>
            </div>
          {/if}

          {#if selectedLayerIndex !== null && selectedLayerState?.activeClip?.type === 'svg'}
            {@const svgClip = selectedLayerState.activeClip}
            {@const vjSvgContent = svgClip.svgContent || createDefaultSVGContent()}
            <div class="shader-params-panel svg-params-panel">
              <div class="shader-params-panel-header">
                <span class="shader-params-overlay-title">
                  {svgClip.name || 'SVG'}
                  <span class="shader-params-layer-badge" style="background: var(--ga-blue-a28); color: var(--ga-blue-300);">SVG</span>
                </span>
              </div>
              <div class="shader-params-panel-list">
                <VJSVGClipPanel
                  content={vjSvgContent}
                  midiPrefix={`${paramDeck === 'B' ? 'vj-b' : 'vj'}:${selectedLayerIndex}`}
                  onUpdate={(updates) => vjClipLauncher.updateActiveClipSVGContent(selectedLayerIndex!, updates, paramDeck)}
                />
              </div>
            </div>
          {/if}

          <!-- Point Cloud (Splat) Parameters — Full controls via reusable SplatPanel -->
          {#if selectedLayerIndex !== null && selectedLayerState?.activeClip?.type === 'splat'}
            {@const splatClip = selectedLayerState.activeClip}
            {@const vjSplatContent = splatClip.splatContent || createDefaultSplatContent()}
            <div class="shader-params-panel splat-params-panel">
              <div class="shader-params-panel-header">
                <span class="shader-params-overlay-title">
                  {splatClip.name || 'Point Cloud'}
                  <span class="shader-params-layer-badge" style="background: rgba(52, 211, 153, 0.3); color: #34d399;">PLY</span>
                </span>
              </div>
              <div class="shader-params-panel-list">
                <SplatPanel
                  content={vjSplatContent}
                  onUpdate={(updates) => vjClipLauncher.updateActiveClipSplatContent(selectedLayerIndex!, updates, paramDeck)}
                  onFileLoad={() => reloadVJClipFile(selectedLayerIndex!, paramLayerStates[selectedLayerIndex!]?.activeColumn ?? 0, paramDeck)}
                  compact={true}
                />
              </div>
            </div>
          {/if}

          <!-- 3D Model Parameters — Full controls via reusable Model3DPanel -->
          {#if selectedLayerIndex !== null && selectedLayerState?.activeClip?.type === 'model3d'}
            {@const modelClip = selectedLayerState.activeClip}
            {@const vjModel3DContent = modelClip.model3dContent || createDefaultModel3DContent()}
            <div class="shader-params-panel model3d-params-panel">
              <div class="shader-params-panel-header">
                <span class="shader-params-overlay-title">
                  {modelClip.name || '3D Model'}
                  <span class="shader-params-layer-badge" style="background: rgba(251, 191, 36, 0.3); color: #fbbf24;">3DM</span>
                </span>
              </div>
              <div class="shader-params-panel-list">
                <Model3DPanel
                  content={vjModel3DContent}
                  onUpdate={(updates) => vjClipLauncher.updateActiveClipModel3DContent(selectedLayerIndex!, updates, paramDeck)}
                  onFileLoad={() => reloadVJClipFile(selectedLayerIndex!, paramLayerStates[selectedLayerIndex!]?.activeColumn ?? 0, paramDeck)}
                  compact={true}
                />
              </div>
            </div>
          {/if}

          <!-- Plugin/Effect Parameters (FluidGen, Particles3D, etc.) -->
          {#if selectedLayerIndex !== null && selectedLayerState?.activeClip?.type === 'effect'}
            {@const effectClip = selectedLayerState.activeClip}
            {@const vjPluginSource = vjEffectMediaSource(effectClip)}
            {#if vjPluginSource}
              <div class="shader-params-panel effect-params-panel">
                <div class="shader-params-panel-list plugin-param-list">
                  <PluginLayerPanel
                    source={vjPluginSource}
                    onUpdateEffectSource={updateActiveEffectClipSource}
                    controlLayerId={vjEffectControlLayerId(selectedLayerIndex, paramDeck)}
                    inputLayers={vjInputLayers($vjClipLauncher, selectedLayerIndex, paramDeck)}
                    midiPrefix={paramDeck === 'B' ? `vj-b:${selectedLayerIndex}:plugin` : `vj:${selectedLayerIndex}:plugin`}
                  />
                </div>
              </div>
            {/if}
          {/if}

          <!-- Video Controls Panel (matches LayerPanel mapping-mode controls) -->
          {#if selectedLayerIndex !== null && selectedLayerState?.activeClip?.type === 'video'}
            {@const vClip = selectedLayerState.activeClip}
            {@const vEl = vClip.videoElement}
            {@const vMode = vClip.playbackMode || 'loop'}
            {@const vRate = vClip.playbackRate ?? 1.0}
            {@const vSyncBeats = vClip.playbackSyncBeats ?? null}
            {@const vTrimS = vClip.trimStart ?? 0}
            {@const vTrimE = vClip.trimEnd ?? 1}
            {@const beatFit = vSyncBeats ? videoBeatFit(vClip.durationSeconds || vEl?.duration || 0, vTrimS, vTrimE, vSyncBeats, fitTempo, vMode === 'bounce', vRate) : null}
            {@const vIsPlaying = vClip.isPlaying !== false}
            {@const vZoom = vClip.zoom ?? 1}
            {@const vFit = vClip.fit ?? 'cover'}
            {@const vAnchorX = vClip.anchorX ?? 0.5}
            {@const vAnchorY = vClip.anchorY ?? 0.5}
            {@const vRotation = vClip.rotation ?? 0}
            {@const vOpacity = vClip.opacity ?? 1}
            {@const vMirrorX = !!vClip.mirrorX}
            {@const vAudioOn = isDesktopApp ? vClip.audioPlayback !== false : vClip.audioPlayback === true}
            {@const vAudioVolume = vClip.audioVolume ?? 1}
            {@const vAudioMuted = vClip.audioMuted === true}
            {@const vHasAudioTrack = probeHasAudioTrack(vEl)}
            <div class="shader-params-panel video-params-panel">
              <div class="shader-params-panel-header">
                <span class="shader-params-overlay-title">
                  {vClip.name || 'Video'}
                  <span class="shader-params-layer-badge" style="background: var(--ga-blue-a28); color: var(--ga-blue-300);">VID</span>
                </span>
              </div>
              <div class="shader-params-panel-list">
                <div class="video-controls-panel">
                  <!-- Transport row -->
                  <div class="vt-transport">
                    <button
                      class="vt-btn vt-play"
                      onclick={() => vjSetVideoPlaying(selectedLayerIndex!, !vIsPlaying)}
                      title={vIsPlaying ? 'Pause' : 'Play'}
                      data-midi-path="{paramDeck === 'B' ? 'vj-b' : 'vj'}:{selectedLayerIndex}:video:play"
                      data-midi-label="{vClip.name} Play/Pause"
                      data-midi-discrete="true"
                    >
                      {#if !vIsPlaying}
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><polygon points="5,3 19,12 5,21"/></svg>
                      {:else}
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="3" width="4" height="18"/><rect x="15" y="3" width="4" height="18"/></svg>
                      {/if}
                    </button>
                    <button
                      class="vt-btn"
                      onclick={() => vjRestartVideo(selectedLayerIndex!)}
                      title="Restart"
                      data-midi-path="{paramDeck === 'B' ? 'vj-b' : 'vj'}:{selectedLayerIndex}:video:restart"
                      data-midi-label="{vClip.name} Restart"
                      data-midi-discrete="true"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                        <polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/>
                      </svg>
                    </button>
                    <button class="vt-btn" disabled={vjVideoStepBusy || vjTimelineScrubbing}
                      onclick={() => vjStepVideoFrame(-1)} title="Previous frame (Left arrow)" aria-label="Previous frame">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><rect x="4" y="4" width="2" height="16"/><path d="M19 4L8 12l11 8z"/></svg>
                    </button>
                    <button class="vt-btn" disabled={vjVideoStepBusy || vjTimelineScrubbing}
                      onclick={() => vjStepVideoFrame(1)} title="Next frame (Right arrow)" aria-label="Next frame">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M5 4l11 8-11 8z"/><rect x="18" y="4" width="2" height="16"/></svg>
                    </button>
                    <span class="vt-time">{vjFormatTime(vjVideoCurrentTime)} / {vjFormatTime(vjVideoDuration)}</span>
                    </div>
                  <div class="vt-playback-options">
                    <VideoPlaybackDirection rate={vRate} bounce={vMode === 'bounce'}
                    onselect={(direction) => vjSetPlaybackRate(selectedLayerIndex!, Math.abs(vRate) * direction, true)} />
                    <select
                      class="vt-speed"
                      value={String(Math.abs(vRate))}
                      onchange={(e) => vjSetPlaybackRate(selectedLayerIndex!, Math.abs(parseFloat((e.target as HTMLSelectElement).value)) * (vRate < 0 ? -1 : 1))}
                      disabled={!!vSyncBeats}
                      title={vSyncBeats ? 'Speed is locked to beat/bar sync' : 'Playback speed'}
                    >
                      <option value="0.25">0.25x</option>
                      <option value="0.5">0.5x</option>
                      <option value="1">1x</option>
                      <option value="1.5">1.5x</option>
                      <option value="2">2x</option>
                      <option value="4">4x</option>
                    </select>
                    <select
                      class="vt-speed"
                      value={vSyncBeats ? String(vSyncBeats) : ''}
                      onchange={(e) => {
                        const raw = (e.target as HTMLSelectElement).value;
                        vjSetPlaybackSync(selectedLayerIndex!, raw ? parseFloat(raw) : null);
                      }}
                      title="Beat sync: fit this cycle to the master tempo; hardware loops follow beat phase with smooth speed corrections"
                    >
                      <option value="">Free</option>
                      <option value="1">1 beat</option>
                      <option value="2">2 beats</option>
                      <option value="4">1 bar</option>
                      <option value="8">2 bars</option>
                      <option value="16">4 bars</option>
                    </select>
                  </div>

                  {#if beatFit?.limited}
                    <p class="beat-fit-warning" role="status">Tempo fit limited to {Math.abs(beatFit.rate)}× — this cycle takes {beatFit.actualBeats.toFixed(2)} beats. Choose a different beat length or trim the clip.</p>
                  {/if}

                  <!-- Timeline bar -->
                  <div
                    class="vt-timeline"
                    bind:this={vjTimelineEl}
                    data-native-video-timeline
                    data-midi-path="{paramDeck === 'B' ? 'vj-b' : 'vj'}:{selectedLayerIndex}:video:scratch"
                    data-midi-label="{vClip.name} Scratch (hold frame)"
                    data-midi-min="0"
                    data-midi-max="1"
                    data-midi-step="0"
                    data-midi-mode="absolute"
                    onmousedown={vjHandleTimelineMouseDown}
                    onkeydown={vjHandleTimelineKeyDown}
                    role="slider"
                    tabindex="0"
                    aria-label="Video timeline"
                    aria-valuetext={vjFormatTime(vjVideoCurrentTime)}
                    aria-busy={vjVideoStepBusy}
                    title="Drag to scrub. Left and Right arrows step one frame."
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={vjVideoDuration > 0 ? Math.round(vjVideoCurrentTime / vjVideoDuration * 100) : 0}
                  >
                    <!-- Grayed areas outside trim -->
                    <div class="vt-trim-outside-left" style="width: {vTrimS * 100}%"></div>
                    <div class="vt-trim-outside-right" style="width: {(1 - vTrimE) * 100}%"></div>
                    <!-- Active trim region -->
                    <div class="vt-trim-region" style="left: {vTrimS * 100}%; width: {(vTrimE - vTrimS) * 100}%"></div>
                    <!-- Playhead -->
                    {#if vjVideoDuration > 0}
                      <div class="vt-playhead" style="left: {(vjVideoCurrentTime / vjVideoDuration) * 100}%"></div>
                    {/if}
                    <!-- Trim handles -->
                    <div
                      class="vt-trim-handle vt-trim-start"
                      style="left: {vTrimS * 100}%"
                      onmousedown={(e) => vjHandleTrimMouseDown(e, 'start', selectedLayerIndex!)}
                      role="slider"
                      tabindex="0"
                      aria-label="Trim start"
                    ></div>
                    <div
                      class="vt-trim-handle vt-trim-end"
                      style="left: {vTrimE * 100}%"
                      onmousedown={(e) => vjHandleTrimMouseDown(e, 'end', selectedLayerIndex!)}
                      role="slider"
                      tabindex="0"
                      aria-label="Trim end"
                    ></div>
                  </div>

                  <div class="vt-cues" aria-label="Video cue points">
                    <div class="vt-cues-label">CUE POINTS</div>
                    <div class="vt-cue-pads">
                      {#each Array.from({ length: 8 }, (_, index) => index) as cueIndex}
                        {@const cueTime = vClip.cuePoints?.[cueIndex]}
                        <div class="vt-cue-slot">
                          <button class="vt-cue-pad" class:saved={cueTime != null}
                            aria-label={cueTime == null ? `Set cue ${cueIndex + 1}` : `Jump to cue ${cueIndex + 1}, ${vjFormatTime(cueTime)}`}
                            title={cueTime == null ? 'Save current position' : `${vjFormatTime(cueTime)} — Shift-click to replace`}
                            disabled={vjVideoDuration <= 0}
                            onclick={(event) => vjPressCue(event, cueIndex)}
                            data-midi-path="{paramDeck === 'B' ? 'vj-b' : 'vj'}:{selectedLayerIndex}:video:cue:{cueIndex}"
                            data-midi-label="{vClip.name} Cue {cueIndex + 1}"
                            data-midi-mode="toggle" data-midi-min="0" data-midi-max="1">{cueIndex + 1}</button>
                          <button class="vt-cue-clear" aria-label="Clear cue {cueIndex + 1}" title="Clear cue {cueIndex + 1}"
                            disabled={cueTime == null}
                            onclick={() => vjClipLauncher.setActiveClipCuePoint(selectedLayerIndex!, cueIndex, null, paramDeck)}>×</button>
                        </div>
                      {/each}
                    </div>
                    <p>Empty pad: save position. Saved pad: jump. Shift-click: replace.</p>
                  </div>

                  <VideoPlaybackModes mode={vMode} direction={vjVideoCurrentDirection}
                    onselect={(mode) => vjSetPlaybackMode(selectedLayerIndex!, mode)} />

                  <!-- Desktop audio follows the native video clock. -->
                  <div class="vt-transform vt-audio">
                    <div class="vt-section-title">Audio</div>

                    <label class="vt-tf-row vt-tf-toggle-row">
                      <span class="vt-tf-label">Play audio</span>
                      <button
                        class="vt-toggle-btn"
                        class:active={vAudioOn}
                        onclick={() => vjSetClipAudioPlayback(selectedLayerIndex!, !vAudioOn)}
                        title={vHasAudioTrack === false
                          ? 'This file has no audio track'
                          : 'Play this clip’s audio track through the master output'}
                        data-midi-path="{paramDeck === 'B' ? 'vj-b' : 'vj'}:{selectedLayerIndex}:video:audio"
                        data-midi-label="{vClip.name} Audio"
                        data-midi-discrete="true"
                      >
                        {vAudioOn ? 'On' : 'Off'}
                      </button>
                    </label>

                    {#if !isDesktopApp && (vRate < 0 || vMode === 'bounce')}
                      <div class="vt-audio-note">Audio is silent during {vMode === 'bounce' ? 'bounce' : 'reverse'} playback.</div>
                    {/if}
                    {#if !isDesktopApp && vHasAudioTrack === false}
                      <div class="vt-audio-note">No audio track detected in this file.</div>
                    {/if}

                    {#if vAudioOn}
                      <label class="vt-tf-row">
                        <span class="vt-tf-label">Volume</span>
                        <input
                          type="range"
                          min="0" max="1" step="0.01"
                          value={vAudioVolume}
                          disabled={vAudioMuted}
                          oninput={(e) => vjClipLauncher.updateActiveClipVideoProps(selectedLayerIndex!, { audioVolume: +(e.target as HTMLInputElement).value }, paramDeck)}
                          data-midi-path="{paramDeck === 'B' ? 'vj-b' : 'vj'}:{selectedLayerIndex}:video:audioVolume"
                          data-midi-label="{vClip.name} Audio Volume"
                        />
                        <span class="vt-tf-num">{Math.round(vAudioVolume * 100)}%</span>
                      </label>

                      <label class="vt-tf-row">
                        <span class="vt-tf-label">Pan</span>
                        <input type="range" min="-1" max="1" step="0.01" value={vClip.audioPan ?? 0}
                          aria-label="Clip audio pan" oninput={(e) => vjClipLauncher.updateActiveClipVideoProps(selectedLayerIndex!, { audioPan: +e.currentTarget.value }, paramDeck)}
                          data-midi-path="{paramDeck === 'B' ? 'vj-b' : 'vj'}:{selectedLayerIndex}:video:audioPan" data-midi-label="Clip audio pan" data-midi-min="-1" data-midi-max="1" />
                        <span class="vt-tf-num">{Math.abs(vClip.audioPan ?? 0) < .01 ? 'C' : `${Math.round(Math.abs(vClip.audioPan ?? 0) * 100)}${(vClip.audioPan ?? 0) < 0 ? 'L' : 'R'}`}</span>
                      </label>
                      <label class="vt-tf-row vt-tf-toggle-row">
                        <span class="vt-tf-label">Mute</span>
                        <button
                          class="vt-toggle-btn"
                          class:active={vAudioMuted}
                          onclick={() => vjClipLauncher.updateActiveClipVideoProps(selectedLayerIndex!, { audioMuted: !vAudioMuted }, paramDeck)}
                          title="Duck this clip without losing its volume setting"
                          data-midi-path="{paramDeck === 'B' ? 'vj-b' : 'vj'}:{selectedLayerIndex}:video:audioMute"
                          data-midi-label="{vClip.name} Audio Mute"
                          data-midi-discrete="true"
                        >
                          {vAudioMuted ? 'Muted' : 'Live'}
                        </button>
                      </label>
                    {/if}
                  </div>

                  <VJClipTransform
                    clip={vClip}
                    layerIndex={selectedLayerIndex!}
                    deck={paramDeck}
                  />
                </div>
              </div>
            </div>
          {/if}

          <!-- Image Controls Panel.
               Images get the same transform as video: it is baked into the
               layer's warp-quad corners, which does not care what the source
               is. It was only ever unavailable because the controls lived
               inside the video-only panel, so an image clip could not be
               scaled or repositioned at all. -->
          {#if selectedLayerIndex !== null && selectedLayerState?.activeClip?.type === 'image'}
            {@const iClip = selectedLayerState.activeClip}
            <div class="shader-params-panel video-params-panel">
              <div class="shader-params-panel-header">
                <span class="shader-params-overlay-title">
                  {iClip.name || 'Image'}
                  <span class="shader-params-layer-badge" style="background: rgba(167, 139, 250, 0.3); color: #a78bfa;">IMG</span>
                </span>
              </div>
              <div class="shader-params-panel-list">
                <div class="video-controls-panel">
                  <VJClipTransform
                    clip={iClip}
                    layerIndex={selectedLayerIndex!}
                    deck={paramDeck}
                  />
                </div>
              </div>
            </div>
          {/if}
            </div>
            <div class="vj-shared-media-host">
              <MediaTray
                embedded={true}
                vjMode={true}
                onVJAddPayload={addMediaTrayPayloadToDeck}
                onVJLiveSourcesChange={handleMediaTrayLiveSourcesChange}
                isVJLiveSourceInUse={isMediaTrayLiveSourceInUse}
              />
            </div>
          </div>
          {/if}
      </div>
      </div>

      <!-- Resize handle for preview section -->
      <div
        class="preview-resize-handle"
        onpointerdown={onPreviewResizeStart}
        onpointermove={onPreviewResizeMove}
        onpointerup={onPreviewResizeEnd}
        onpointercancel={onPreviewResizeEnd}
      >
        <div class="resize-grip"></div>
      </div>

      <!-- Bottom Section: Grid + Media Tray -->
      <div class="vj-bottom">
      <!-- The Ableton tray slides over the decks; the output stays in view. -->
      {#if abletonBridgeOpen}
        <AbletonBridgePanel onClose={() => (abletonBridgeOpen = false)} />
      {/if}
      <!-- Clip Grid (now takes more space without left panel) -->
      <div class="grid-section" class:reversed={$settings.ui.vjLayoutReversed}>
        <!-- Blocks Tab Bar -->
        <div class="blocks-tab-bar">
          <div class="blocks-tabs">
            {#each $vjClipLauncher.blocks as block, blockIdx (block.id)}
              <div
                class="block-tab"
                class:active={$vjClipLauncher.activeBlockId === block.id}
                class:dragover={dragOverBlockIndex === blockIdx}
                draggable={editingBlockId !== block.id}
                onclick={() => handleSelectBlock(block.id)}
                ondblclick={(e) => startEditingBlock(block, e)}
                oncontextmenu={(e) => openBlockContextMenu(e, block.id)}
                ondragstart={(e) => handleBlockDragStart(e, blockIdx)}
                ondragover={(e) => handleBlockDragOver(e, blockIdx)}
                ondrop={(e) => handleBlockDrop(e, blockIdx)}
                ondragend={handleBlockDragEnd}
                role="tab"
                tabindex="0"
                data-midi-path="vj:block:{blockIdx}"
                data-midi-label="Block {blockIdx + 1}: {block.name}"
                data-midi-mode="toggle"
              >
                {#if editingBlockId === block.id}
                  <input
                    bind:this={blockInputEl}
                    type="text"
                    class="block-name-input"
                    bind:value={editingBlockName}
                    onblur={finishEditingBlock}
                    onkeydown={handleBlockKeyDown}
                    onclick={(e) => e.stopPropagation()}
                  />
                {:else}
                  <span class="block-name">{block.name}</span>
                {/if}
                {#if $vjClipLauncher.blocks.length > 1}
                  <button
                    class="block-delete-btn"
                    onclick={(e) => handleDeleteBlock(block.id, e)}
                    title="Delete block"
                  >
                    x
                  </button>
                {/if}
              </div>
            {/each}
            <button class="add-block-btn" onclick={handleAddBlock} title="Add new block" aria-label="Add new block">+</button>
          </div>
          <!-- The show underneath and its Return live by the decks: in the
               header they overran the MIX/STAGE/MAP toggle and the macro
               bank below 1800 px. -->
          <ShowUnderneathBanner />
          <div class="grid-snaps">
            <SnapshotBank placement="inline" />
          </div>
          <div class="vj-dock-group vj-dock-tools">
            <button
              class="vj-seq-toggle-btn dock-labelled-btn"
              class:active={$vjLayerSequencer.isOpen}
              onclick={() => vjLayerSequencer.toggleOpen()}
              title="Layer sequencer"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <rect x="3" y="5" width="4" height="14" rx="1.2" fill="currentColor"/>
                <rect x="10" y="8" width="4" height="11" rx="1.2" fill="currentColor"/>
                <rect x="17" y="3" width="4" height="16" rx="1.2" fill="currentColor"/>
                <path d="M4 20h16" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
              </svg>
              Sequencer
            </button>

            {#if $addonAccess['addon.audio-lab']}
            <button
              class="vj-seq-toggle-btn dock-labelled-btn"
              class:active={$musicStudio.isOpen}
              onclick={() => musicStudio.toggleOpen()}
              title="Audio Lab: play instruments and beats that drive note-reactive visuals"
            >
              <AudioLabIcon size={15} compact />
              Audio Lab
            </button>
            {:else}
            <button
              class="vj-seq-toggle-btn dock-labelled-btn addon-locked"
              onclick={() => offerAddon('addon.audio-lab')}
              title="Audio Lab is a paid add-on: try it free for 3 days"
              data-addon-dock="addon.audio-lab"
            >
              <AudioLabIcon size={15} compact />
              Audio Lab
              <svg class="dock-lock" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>
            </button>
            {/if}

            {#if $vjClipLauncher.isLive}
              <button
                class="ab-toggle-btn dock-labelled-btn"
                class:active={$vjClipLauncher.crossfaderEnabled}
                onclick={() => vjClipLauncher.setCrossfaderEnabled(!$vjClipLauncher.crossfaderEnabled)}
                title="Split the deck into two independent banks with a transition fader between them"
                data-midi-path="vj:crossfader:enabled"
                data-midi-label="Crossfader Enabled"
                data-midi-mode="toggle"
              >
                Split Deck A/B
              </button>
            {/if}
          </div>
        </div>

      <div class="vj-dock" role="toolbar" aria-label="Deck controls">
        <div class="grid-dimension-controls">
          <div class="dim-group">
            <span class="dim-label">Rows</span>
            <button class="dim-btn" onclick={() => vjClipLauncher.removeLayer()} title="Remove row" aria-label="Remove row">−</button>
            <span class="dim-value">{$vjClipLauncher.numLayers}</span>
            <button class="dim-btn" onclick={() => vjClipLauncher.addLayer()} title="Add row" aria-label="Add row">+</button>
          </div>
          <div class="dim-group">
            <span class="dim-label">Cols</span>
            <button class="dim-btn" onclick={() => vjClipLauncher.removeColumn()} title="Remove column" aria-label="Remove column">−</button>
            <span class="dim-value">{$vjClipLauncher.numColumns}</span>
            <button class="dim-btn" onclick={() => vjClipLauncher.addColumn()} title="Add column" aria-label="Add column">+</button>
          </div>
        </div>
        <VJGroups />
        <div class="vj-dock-group">
          <AudioMeterPanel openUp={false} alwaysShow={true} />
          <VJTempoControls />

          <!-- Same picker component mapping and Performer use; state flows
               through audioStore, so toggling here flips every mode. -->
          <AudioInputPicker showWaveform={false} openUp={false} />
          {#if isDesktopApp}<VJAudioOutput />{/if}
          <!-- The Show timeline's soundtrack, when the show has one: its
               transport keeps running in VJ mode. -->
          <ShowSoundtrackBar />

          <!-- Launch quantization. OFF = instant trigger (default); 1/4..4bar
               align launches to detected beats (or the virtual clock at the
               current BPM when audio is off). -->
          <div class="dock-quant" title="Launch quantize — clips and columns fire together on the next selected beat boundary">
            <span class="dock-quant-label">Quantize</span>
            <select
              class="dock-quant-select"
              aria-label="Launch quantization"
              value={$vjClipLauncher.quantization}
              onchange={(e) => vjClipLauncher.setQuantization((e.target as HTMLSelectElement).value as any)}
              data-midi-path="vj:quantize"
              data-midi-label="Launch Quantize"
              data-midi-discrete="true"
            >
              <option value="off">Off</option>
              <option value="1/4">1/4</option>
              <option value="1/2">1/2</option>
              <option value="1bar">1 bar</option>
              <option value="2bar">2 bars</option>
              <option value="4bar">4 bars</option>
            </select>
            <!-- Queued launches: a badge on the box's corner, so it never
                 widens the bar and pushes the controls onto another line. -->
            {#if $vjClipLauncher.pendingTriggers.length > 0}
              <span class="dock-quant-pending" title="{$vjClipLauncher.pendingTriggers.length} launch{$vjClipLauncher.pendingTriggers.length === 1 ? '' : 'es'} queued">
                {$vjClipLauncher.pendingTriggers.length}
              </span>
            {/if}
          </div>
          <button class="dock-ableton" class:connected={$abletonConnected} onclick={() => (abletonBridgeOpen = true)} title={$abletonConnected ? 'Ableton Live connected — link scenes and clips to visuals' : 'Link Ableton Live scenes and clips to visuals'} aria-label="Open Ableton bridge">
            <span class="dock-ableton-dot" aria-hidden="true"></span>
            Ableton
          </button>
        </div>


      </div>

        <!-- ====================================================================
             DECK SNIPPET: renders one full deck (column triggers + layer rows
             + cells), parameterized by `bank`. In single-deck mode it's
             rendered once with bank='A'. When the crossfader is enabled, it
             renders TWICE — once per deck — with a vertical fader strip
             between. Each deck reads its own clipGrid + layerStates and
             writes through to the matching bank in the store.
             ==================================================================== -->
        {#snippet deckUI(bank: VJDeck)}
          {@const grid = bank === 'B' ? $deckClipGridB : $deckClipGridA}
          {@const states = bank === 'B' ? $deckLayerStatesB : $deckLayerStatesA}
          {@const isSelectedDeck = !$deckCrossfaderOn || $deckSelected === bank}
          {@const midiPrefix = bank === 'B' ? 'vj-b' : 'vj'}

          <!-- Column headers (per-deck — column triggers fire only on this deck) -->
          <div class="column-headers">
            {#if $deckCrossfaderOn}
              <div class="deck-corner-header">
                <span class="deck-label">DECK {bank}</span>
                <span class="deck-corner-live">LIVE</span>
              </div>
            {:else}
              <div class="live-preview-header">LIVE</div>
              <div class="layer-controls-header"></div>
            {/if}
            {#each columnIndices as colIdx (colIdx)}
              {@const columnQueued = $deckPendingTriggers.some(p => p.kind === 'column' && p.columnIndex === colIdx && p.bank === bank)}
              <button
                class="column-trigger"
                class:queued={columnQueued}
                aria-pressed={columnQueued}
                onclick={() => handleColumnTrigger(colIdx, bank)}
                onpointerenter={() => vjClipLauncher.prepareColumn(colIdx, bank)}
                onfocus={() => vjClipLauncher.prepareColumn(colIdx, bank)}
                title={columnQueued ? `Cancel queued column ${colIdx + 1} on Deck ${bank}` : `Trigger column ${colIdx + 1} on Deck ${bank}`}
                data-midi-path="{midiPrefix}:column:{colIdx}"
                data-midi-label="Deck {bank} Column {colIdx + 1}"
                data-midi-mode="toggle"
              >
                {colIdx + 1}
              </button>
            {/each}
          </div>

          <!-- Layer rows -->
          {#each layerIndices as layerIdx (layerIdx)}
            {@const activeClip = states[layerIdx].activeClip}
            <div
              class="layer-row"
              class:selected={isSelectedDeck && selectedLayerIndex === layerIdx}
              class:dragging={draggedLayerIndex === layerIdx}
              class:drag-over={dragOverLayerIndex === layerIdx && draggedLayerIndex !== null && draggedLayerIndex > layerIdx}
              class:drag-over-below={dragOverLayerIndex === layerIdx && draggedLayerIndex !== null && draggedLayerIndex < layerIdx}
              ondragover={(e) => handleLayerDragOver(layerIdx, e)}
              ondragleave={handleLayerDragLeave}
              ondrop={(e) => handleLayerDrop(layerIdx, e, bank)}
            >
              <!-- Live Preview Thumbnail (drag handle for layer reorder) -->
              <div class="layer-live-preview" class:has-clip={activeClip !== null}
                draggable="true"
                ondragstart={(e) => handleLayerDragStart(layerIdx, e)}
                ondragend={handleLayerDragEnd}
                title="Drag to move layer {layerIdx + 1} up or down"
              >
                <span class="layer-grip" aria-hidden="true">⠿</span>
                <span class="layer-number" aria-hidden="true">{layerIdx + 1}</span>
                {#if activeClip}
                  {#if activeClip.thumbnail}
                    <img src={activeClip.thumbnail} alt={activeClip.name} class="live-preview-thumb" />
                  {:else}
                    <div class="live-preview-placeholder {activeClip.type}">
                      {activeClip.type === 'shader' ? 'ISF' : activeClip.type === 'video' ? 'VID' : activeClip.type === 'spout' ? 'SPT' : activeClip.type === 'threejs' ? '3JS' : activeClip.type === 'synthvision' ? 'PERF' : 'IMG'}
                    </div>
                  {/if}
                  <div class="live-indicator-dot"></div>
                {:else}
                  <div class="live-preview-empty">-</div>
                {/if}
              </div>

              <!-- Layer controls -->
              <div class="layer-controls" draggable="false"
                ondragstart={(e) => { e.preventDefault(); e.stopPropagation(); }}
                onclick={() => { selectLayerForEffects(layerIdx); if ($vjClipLauncher.crossfaderEnabled) vjClipLauncher.setSelectedDeck(bank); }}>
                <div class="layer-header">
                  <button class="layer-select-icon" class:selected={isSelectedDeck && selectedLayerIndex === layerIdx}
                    onclick={(e) => { e.stopPropagation(); selectLayerForEffects(layerIdx); if ($vjClipLauncher.crossfaderEnabled) vjClipLauncher.setSelectedDeck(bank); }}
                    title="Select layer {layerIdx + 1} on Deck {bank}">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 12l10 5 10-5"/></svg>
                  </button>
                  <span class="layer-num" title={states[layerIdx].locked ? 'Content locked' : states[layerIdx].ignoreColumnTrigger ? 'Ignores column triggers' : ''}>{layerIdx + 1}</span>
                  <div class="layer-buttons">
                    <button
                      class="layer-btn solo"
                      class:active={states[layerIdx].solo}
                      onclick={(e) => { e.stopPropagation(); handleToggleSolo(layerIdx, bank); }}
                      title="Solo (Deck {bank})"
                      data-midi-path="{midiPrefix}:{layerIdx}:solo"
                      data-midi-label="Deck {bank} L{layerIdx + 1} Solo"
                      data-midi-mode="toggle"
                    >S</button>
                    <button
                      class="layer-btn mute"
                      class:active={states[layerIdx].mute}
                      onclick={(e) => { e.stopPropagation(); handleToggleMute(layerIdx, bank); }}
                      title="Mute (Deck {bank})"
                      data-midi-path="{midiPrefix}:{layerIdx}:mute"
                      data-midi-label="Deck {bank} L{layerIdx + 1} Mute"
                      data-midi-mode="toggle"
                    >M</button>
                    <button
                      class="layer-btn stop"
                      disabled={states[layerIdx].locked === true}
                      onclick={(e) => { e.stopPropagation(); handleStopLayer(layerIdx, bank); }}
                      title="Stop layer (Deck {bank})"
                      data-midi-path="{midiPrefix}:{layerIdx}:stop"
                      data-midi-label="Deck {bank} L{layerIdx + 1} Stop"
                      data-midi-mode="toggle"
                    >■</button>
                  </div>
                </div>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.01"
                  value={states[layerIdx].opacity}
                  oninput={(e) => handleLayerOpacityChange(layerIdx, e, bank)}
                  class="opacity-slider"
                  draggable="false"
                  onmousedown={(e) => e.stopPropagation()}
                  onclick={(e) => e.stopPropagation()}
                  onpointerdown={(e) => e.stopPropagation()}
                  data-midi-path="{midiPrefix}:{layerIdx}:opacity"
                  data-midi-label="Deck {bank} L{layerIdx + 1} Opacity"
                  data-midi-min="0"
                  data-midi-max="1"
                  data-midi-step="0.01"
                />
                <div class="layer-bottom-row">
                <select
                  aria-label="Blend mode for layer {layerIdx + 1} on Deck {bank}"
                  title={blendModeName(states[layerIdx].blendMode)}
                  class="blend-select"
                  value={states[layerIdx].blendMode}
                  onchange={(e) => handleLayerBlendChange(layerIdx, e, bank)}
                  onclick={(e) => e.stopPropagation()}
                  data-midi-path="{midiPrefix}:{layerIdx}:blend"
                  data-midi-label="Deck {bank} L{layerIdx + 1} Blend"
                  data-midi-discrete="true"
                >
                  {#each blendModes as mode}
                    <option value={mode}>{blendModeName(mode)}</option>
                  {/each}
                </select>
                <VJLayerSettings layer={states[layerIdx]} index={layerIdx} deck={bank} columns={$deckColumnCount} />
                </div>
              </div>

              <!-- Clip cells. In MIX/STAGE firing a preset loads it into the editor,
                   so the editor's active preset marks its cell. In MAP a preset plays
                   from the row (the editor is left alone), so only the row's playing
                   clip does; the editor's preset would stay lit after Stop All. -->
              {#each columnIndices as colIdx (colIdx)}
                {@const clip = grid[layerIdx]?.[colIdx]}
                {@const isActive = activeClip !== null && clip != null && activeClip.id === clip.id}
                {@const isPresetActive = !$deckMapMode && clip != null && clip.type === 'preset' && clip.presetId === $activeCompositionId}
                {@const isSlideActive = clip != null && clip.type === 'slide' && !!clip.deckLayerId && slideShowing(clip.deckLayerId, $project.layers) === (clip.slide ?? 1)}
                {@const isQueued = $deckPendingTriggers.some(p => (p.kind === 'column' ? (!states[layerIdx].locked && !states[layerIdx].ignoreColumnTrigger && (!p.layerIndices || p.layerIndices.includes(layerIdx))) : p.layerIndex === layerIdx) && p.columnIndex === colIdx && p.bank === bank)}
                {@const isClipFirable = clip == null || clip.type !== 'preset' || $deckMapMode}
                {@const isFileMissing = clipFileMissing(clip, $missingClipFiles)}
                {@const phoneFeedNotice = clip != null && isPhoneFeedUri(clip.src) ? phoneFeedCellNotice($phoneFeeds.get(phoneFeedKeyFromUri(clip.src) ?? 'camera')) : null}
                <div
                  class="clip-cell"
                  class:file-missing={isFileMissing}
                  class:feed-offline={!!phoneFeedNotice}
                  class:fill-target={inFillRange(layerIdx, colIdx, bank, fillDrag)}
                  class:fill-source={fillDrag?.layer === layerIdx && fillDrag?.column === colIdx && fillDrag?.bank === bank}
                  data-column={colIdx}
                  data-bank={bank}
                  class:has-clip={clip != null}
                  class:active={isActive || isPresetActive || isSlideActive}
                  class:queued={isQueued}
                  class:dragover={dragOverCell?.layer === layerIdx && dragOverCell?.column === colIdx && dragOverCell?.bank === bank}
                  class:wrong-mode={clip != null && !isClipFirable}
                  draggable={clip != null ? 'true' : 'false'}
                  onclick={(e) => clip && isClipFirable && handleCellClickEvent(e, layerIdx, colIdx, bank)}
                  onpointerdown={(e) => clip && isClipFirable && handleCellPointerDown(e, layerIdx, colIdx, bank)}
                  onpointermove={handleCellPointerMove}
                  onpointerup={(e) => clip && isClipFirable && handleCellPointerUp(e, layerIdx, colIdx, bank)}
                  onpointercancel={handleCellPointerCancel}
                  onkeydown={(e) => clip && isClipFirable && handleCellKeyDown(e, layerIdx, colIdx, bank)}
                  ondragstart={(e) => { if (fillDrag) { e.preventDefault(); return; } if (clip) handleClipCellDragStart(e, layerIdx, colIdx, bank); }}
                  ondragend={handleDragEnd}
                  ondragenter={(e) => handleCellDragOver(e, layerIdx, colIdx, bank)}
                  ondragover={(e) => handleCellDragOver(e, layerIdx, colIdx, bank)}
                  ondragleave={handleCellDragLeave}
                  ondrop={(e) => handleCellDrop(e, layerIdx, colIdx, bank)}
                  oncontextmenu={(e) => handleCellContextMenu(e, layerIdx, colIdx, bank)}
                  role="button"
                  tabindex="0"
                  data-midi-path="{midiPrefix}:{layerIdx}:trigger:{colIdx}"
                  data-midi-label="Deck {bank} L{layerIdx + 1} C{colIdx + 1}"
                  data-midi-mode="toggle"
                >
                  {#if clip}
                    <div class="clip-content" class:mm-on={clip.type === 'shader' && clip.musicMotion?.on}>
                      {#if clip.thumbnail}
                        <img src={clip.thumbnail} alt={clip.name} class="clip-thumb" draggable="false" />
                      {:else}
                        {#if clip.type === 'effect' && clip.effectSource?.effectType}
                          <!-- A plugin has no picture of its own: its mark, large and faint behind, small and sharp in front. -->
                          <div class="clip-plugin">
                            <span class="ghost" aria-hidden="true"><PluginIcon effectType={clip.effectSource.effectType} size={120} /></span>
                            <PluginIcon effectType={clip.effectSource.effectType} size={30} />
                          </div>
                        {:else}
                        <div class="clip-placeholder {clip.type}">
                          {clip.type === 'shader' ? 'ISF' : clip.type === 'video' ? 'VID' : clip.type === 'spout' ? 'SPT' : clip.type === 'threejs' ? '3JS' : clip.type === 'splat' ? 'PLY' : clip.type === 'model3d' ? '3DM' : clip.type === 'gpu' ? 'GPU' : clip.type === 'text' ? 'TXT' : clip.type === 'effect' ? 'FX' : clip.type === 'preset' ? 'MAP' : clip.type === 'slide' ? 'SLD' : clip.type === 'synthvision' ? 'PERF' : 'IMG'}
                        </div>
                        {/if}
                      {/if}
                      <span class="clip-name">{#if clip.type === 'shader' && clip.musicMotion?.on}<MusicMotionMark size={11} live title="Music motion is on" /> {:else if clip.type === 'shader' && shaderIsMusicMotionReady(clip.shaderCode)}<MusicMotionMark size={10} /> {/if}{clip.name}</span>
                      {#if isFileMissing}
                        <button
                          class="missing-badge"
                          aria-label="File not found for {clip.name}. Locate it."
                          title={`File not found:\n${clipFilePath(clip)}\nClick to locate it.`}
                          onpointerdown={(e) => e.stopPropagation()}
                          onclick={(e) => { e.stopPropagation(); cellContextMenu = { x: e.clientX, y: e.clientY, layer: layerIdx, column: colIdx, bank }; }}
                        >?</button>
                      {:else if phoneFeedNotice}
                        <span class="phone-feed-notice" role="status">{phoneFeedNotice}</span>
                      {:else if clip.type === 'video' && !isPhoneFeedUri(clip.src)}
                        <span class="decode-slot">
                          <VideoDecodeBadge path={clipFilePath(clip)} compact
                            onopen={(e) => { cellContextMenu = { x: e.clientX, y: e.clientY, layer: layerIdx, column: colIdx, bank }; }} />
                        </span>
                      {/if}
                      {#each ['left', 'right'] as side}
                        <span
                          class="fill-handle {side}"
                          draggable="false"
                          title="Drag sideways to fill the row with this clip"
                          onpointerdown={(e) => handleFillPointerDown(e, layerIdx, colIdx, bank)}
                          onclick={(e) => e.stopPropagation()}
                          ondragstart={(e) => { e.preventDefault(); e.stopPropagation(); }}
                        ></span>
                      {/each}
                      <button aria-label="Remove clip from this slot" class="clear-btn" onclick={(e) => handleClearClip(layerIdx, colIdx, e, bank)}>×</button>
                    </div>
                  {:else}
                    <div class="empty-cell"></div>
                  {/if}
                </div>
              {/each}
            </div>
          {/each}
        {/snippet}

        {#if missingClipCount > 0}
          <div class="missing-files-bar" role="status">
            <span class="missing-files-mark" aria-hidden="true">?</span>
            <span class="missing-files-text">{missingClipCount} clip{missingClipCount === 1 ? '' : 's'} can't find {missingClipCount === 1 ? 'its' : 'their'} file. Moved or renamed?</span>
            <button disabled={locatingFiles} onclick={searchFolderForMissingClips}>Search a folder…</button>
            <button disabled={locatingFiles} onclick={() => void refreshMissingFiles()}>Check again</button>
          </div>
        {/if}

        <!-- Render single deck or dual decks based on crossfader state -->
        {#if $vjClipLauncher.crossfaderEnabled}
          <div class="dual-decks">
            <div class="deck-wrapper deck-a" class:focused={$vjClipLauncher.selectedDeck === 'A'}>
              {@render deckUI('A')}
            </div>

            <!-- Vertical crossfader strip between the two decks -->
            <div class="crossfader-strip" bind:this={crossfaderStripEl}>
              <div class="xfade-mod-row">
                <span class="xfade-mod-label">XFADE</span>
                <button
                  class="mod-source-chip xfade-mod-chip"
                  class:active={crossfaderModActive}
                  class:open={crossfaderModTrayAnchor !== null}
                  class:auto={!!crossfaderAuto}
                  title="Crossfader modulation - audio bands, LFO with BPM sync, auto playhead"
                  onclick={(e) => toggleCrossfaderModTray(e.currentTarget as HTMLElement)}
                >{modSourceLabel(crossfaderCurrentSource, !!crossfaderAuto)}</button>
              </div>
              <button
                class="cut-btn cut-a"
                class:active={$vjCrossfader === 0}
                onclick={() => glideCrossfaderTo(0)}
                title="Cut to Deck A"
                data-midi-path="vj:crossfader:cut-a"
                data-midi-label="Cut to Deck A"
                data-midi-mode="toggle"
              >◀</button>
              <div class="xfade-vertical-track">
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.001"
                  value={1 - $vjCrossfader}
                  oninput={(e) => setCrossfaderManualValue(1 - parseFloat((e.target as HTMLInputElement).value))}
                  class="xfade-vertical-input"
                  data-midi-path="vj:crossfader:value"
                  data-midi-label="Crossfader"
                  data-midi-min="0"
                  data-midi-max="1"
                  data-midi-step="0.001"
                />
                <div class="xfade-vertical-rail" aria-hidden="true"></div>
                <div
                  class="xfade-vertical-knob"
                  style={`top: clamp(9px, ${$vjCrossfader * 100}%, calc(100% - 9px));`}
                  aria-hidden="true"
                ></div>
              </div>
              <button
                class="cut-btn cut-b"
                class:active={$vjCrossfader === 1}
                onclick={() => glideCrossfaderTo(1)}
                title="Cut to Deck B"
                data-midi-path="vj:crossfader:cut-b"
                data-midi-label="Cut to Deck B"
                data-midi-mode="toggle"
              >▶</button>

              <div class="xfade-readout">{Math.round($vjCrossfader * 100)}%</div>

              <label class="xfade-time-control" title="Fade time for Cut A/B buttons">
                <span>TIME</span>
                <select
                  class="xfade-select xfade-time"
                  value={$vjClipLauncher.crossfaderFadeDuration ?? 0}
                  onchange={(e) => vjClipLauncher.setCrossfaderFadeDuration(parseFloat((e.target as HTMLSelectElement).value))}
                  data-midi-path="vj:crossfader:fadeDuration"
                  data-midi-label="Crossfader Fade Time"
                  data-midi-discrete="true"
                >
                  <option value={0}>0s</option>
                  <option value={0.25}>0.25s</option>
                  <option value={0.5}>0.5s</option>
                  <option value={1}>1s</option>
                  <option value={2}>2s</option>
                  <option value={4}>4s</option>
                  <option value={8}>8s</option>
                </select>
              </label>

              <select
                class="xfade-select"
                value={$vjClipLauncher.crossfaderTransition}
                onchange={(e) => vjClipLauncher.setCrossfaderTransition((e.target as HTMLSelectElement).value as any)}
                title="Transition style"
                data-midi-path="vj:crossfader:transition"
                data-midi-label="Crossfader Transition"
                data-midi-discrete="true"
              >
                <option value="dissolve">Dissolve</option>
                <option value="wipe">Wipe</option>
                <option value="rgb-split">RGB Split</option>
                <option value="cube">Cube</option>
                <option value="shatter">Shatter</option>
                <option value="halftone">Halftone</option>
                <option value="glitch">Glitch</option>
                <option value="liquid">Liquid</option>
                <option value="strobe">Strobe</option>
                <option value="slide">Slide</option>
              </select>

              <!-- Output blend mode for the dual-deck composite. The
                   transition shader (dissolve/wipe/etc.) above shapes the
                   *journey* A↔B; this dropdown picks the *math* used to
                   combine A and B at the mix point. 'normal' = transition
                   output verbatim. multiply/screen/add/etc. replace it
                   with a triangular sweep A → blend(A,B) → B.
                   Replaces the old curve dropdown — operators rarely
                   touched the curve and the blend mode is a creative knob. -->
              <select
                class="xfade-select xfade-curve"
                value={$vjClipLauncher.crossfaderBlendMode || 'normal'}
                onchange={(e) => vjClipLauncher.setCrossfaderBlendMode((e.target as HTMLSelectElement).value as any)}
                title="Output blend mode — A↔B combination math at the mix point"
                data-midi-path="vj:crossfader:blendMode"
                data-midi-label="Crossfader Blend Mode"
                data-midi-discrete="true"
              >
                <option value="normal">Normal</option>
                <option value="multiply">Multiply</option>
                <option value="screen">Screen</option>
                <option value="add">Add</option>
                <option value="difference">Difference</option>
                <option value="darken">Darken</option>
                <option value="lighten">Lighten</option>
                <option value="overlay">Overlay</option>
                <option value="exclusion">Exclusion</option>
              </select>

              {#if crossfaderModTrayAnchor}
                <ModTray
                  label="A/B Crossfader"
                  anchor={crossfaderModTrayAnchor}
                  source={crossfaderMod?.source ?? 'manual'}
                  mod={crossfaderMod}
                  auto={crossfaderAuto}
                  autoHint="Auto sweeps the A/B fader between Deck A and Deck B."
                  onClose={() => crossfaderModTrayAnchor = null}
                  onSetSource={setCrossfaderSource}
                  onPatchMod={patchCrossfaderMod}
                  onPatchAuto={patchCrossfaderAuto}
                />
              {/if}
            </div>

            <div class="deck-wrapper deck-b" class:focused={$vjClipLauncher.selectedDeck === 'B'}>
              {@render deckUI('B')}
            </div>
          </div>
        {:else}
          <div class="deck-scroll">
            {@render deckUI('A')}
          </div>
        {/if}
        {#if timelineHasSections}
          <PhrasePads variant="vj" />
        {/if}
      </div>

      <!-- Clip Context Menu — bound to the deck the right-click came from -->
      {#if cellContextMenu}
        {@const ctxClip = deckGrid(cellContextMenu.bank)[cellContextMenu.layer]?.[cellContextMenu.column]}
        <div class="ctx-backdrop" onclick={closeCellContextMenu}></div>
        <div class="ctx-menu" style="left:{cellContextMenu.x}px;top:{cellContextMenu.y}px">
          {#if clipFileMissing(ctxClip, $missingClipFiles)}
            <div class="ctx-item ctx-disabled ctx-note" title={clipFilePath(ctxClip) ?? ''}>File not found</div>
            <button class="ctx-item ctx-primary" disabled={locatingFiles} onclick={searchFolderForMissingClips}>Search a folder…</button>
            <button class="ctx-item" disabled={locatingFiles} onclick={() => chooseFileForClip(ctxClip)}>Choose file…</button>
            <button class="ctx-item" onclick={() => { cellContextMenu = null; void refreshMissingFiles(); }}>Check again</button>
          {/if}
          {#if ctxClip?.type === 'video'}
            {@const ctxPath = clipFilePath(ctxClip)}
            {@const ctxDecode = ctxPath ? decodeBadge($videoDecodeHealth[ctxPath]) : null}
            {#if ctxPath && ctxDecode}
              <div class="ctx-item ctx-disabled ctx-note" title={$videoDecodeHealth[ctxPath]?.detail ?? ''}>{ctxDecode.title}</div>
              {#if ctxDecode.canConvert}
                <button class="ctx-item ctx-primary" onclick={() => { cellContextMenu = null; void convertForSmoothPlayback(ctxPath); }}>Convert for smooth playback</button>
              {/if}
            {/if}
          {/if}
          {#if ctxClip}
            <button class="ctx-item" onclick={openClipPreview}>Edit / Preview</button>
            <button class="ctx-item" onclick={startCellRename}>Rename…</button>
            <button class="ctx-item" onclick={copyClipToClipboard}>Copy</button>
          {/if}
          {#if clipboardClip}
            <button class="ctx-item" onclick={pasteClipFromClipboard}>Paste</button>
          {/if}
          {#if ctxClip}
            <button class="ctx-item ctx-danger" onclick={clearClipFromMenu}>Clear</button>
          {/if}
          {#if !ctxClip && !clipboardClip}
            <div class="ctx-item ctx-disabled">No actions</div>
          {/if}
        </div>
      {/if}

      {#if cellRename}
        <div class="ctx-backdrop" onclick={commitCellRename} role="presentation"></div>
        <form class="ctx-menu cell-rename" style="left: {cellRename.x}px; top: {cellRename.y}px" onsubmit={(e) => { e.preventDefault(); commitCellRename(); }}>
          <!-- svelte-ignore a11y_autofocus -->
          <input bind:value={cellRename.value} autofocus aria-label="Cell name" maxlength="60" onkeydown={(e) => { if (e.key === 'Escape') cellRename = null; }} />
        </form>
      {/if}

      <!-- Block tab context menu — Save Project + Rename / Duplicate / Delete -->
      {#if blockContextMenu}
        <div class="ctx-backdrop" onclick={closeBlockContextMenu}></div>
        <div class="ctx-menu" style="left:{blockContextMenu.x}px;top:{blockContextMenu.y}px">
          <button class="ctx-item ctx-primary" onclick={blockMenuSaveProject}>
            Save project<span class="ctx-shortcut">Ctrl+S</span>
          </button>
          <div class="ctx-separator"></div>
          <button class="ctx-item" onclick={blockMenuRename}>Rename block</button>
          <button class="ctx-item" onclick={blockMenuDuplicate}>Duplicate block</button>
          {#if $vjClipLauncher.blocks.length > 1}
            <div class="ctx-separator"></div>
            <div class="ctx-merge">
              <span class="ctx-merge-label">Merge into this block</span>
              <div class="ctx-merge-row">
                <select bind:value={blockMergeFromId} aria-label="Block to merge into this one">
                  {#each $vjClipLauncher.blocks.filter(b => b.id !== blockContextMenu?.blockId) as other (other.id)}
                    <option value={other.id}>{other.name}</option>
                  {/each}
                </select>
                <button class="ctx-merge-btn" onclick={blockMenuMerge} disabled={!blockMergeFromId}>Merge</button>
              </div>
            </div>
            <div class="ctx-separator"></div>
            <button class="ctx-item ctx-danger" onclick={blockMenuDelete}>Delete block</button>
          {/if}
        </div>
      {/if}

      <!-- Stage preset context menu — Update / Rename / Delete + Save Project -->
      {#if stageContextMenu}
        <div class="ctx-backdrop" onclick={closeStageContextMenu}></div>
        <div class="ctx-menu" style="left:{stageContextMenu.x}px;top:{stageContextMenu.y}px">
          <button class="ctx-item ctx-primary" onclick={stageMenuUpdate}>
            Update preset
          </button>
          <button class="ctx-item" onclick={stageMenuRename}>Rename preset</button>
          <div class="ctx-separator"></div>
          <button class="ctx-item" onclick={stageMenuSaveProject}>
            Save project<span class="ctx-shortcut">Ctrl+S</span>
          </button>
          <div class="ctx-separator"></div>
          <button class="ctx-item ctx-danger" onclick={stageMenuDelete}>Delete preset</button>
        </div>
      {/if}

      <!-- Clip Preview Panel — opened from cell context menu's Edit/Preview.
           Bank tag passed through so writes target the correct deck. -->
      {#if previewPanel}
        <ClipPreviewPanel
          layerIndex={previewPanel.layer}
          columnIndex={previewPanel.column}
          clip={previewPanel.clip}
          bank={previewPanel.bank}
          onClose={() => previewPanel = null}
        />
      {/if}

      <!-- Right Panel: Media Tray (collapsible) -->
      <div class="media-tray-vj" class:collapsed={mediaTrayCollapsed}>
        <button class="tray-collapse-btn" onclick={() => mediaTrayCollapsed = !mediaTrayCollapsed} title={mediaTrayCollapsed ? 'Expand media tray' : 'Collapse media tray'}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            {#if mediaTrayCollapsed}
              <polyline points="15 18 9 12 15 6"/>
            {:else}
              <polyline points="9 18 15 12 9 6"/>
            {/if}
          </svg>
        </button>
        {#if !mediaTrayCollapsed}
        <!-- Tab Icons Row (matching mapping mode). MAP sub-mode adds the
             Maps tab: its rows take presets and ordinary clips alike, and
             mapped surfaces bound to a row show that row's clip. -->
        <div class="vj-tabs">
          <div class="vj-tab-row">
            <button class="vj-tab" class:active={vjMediaTab === 'shaders'} onclick={() => vjMediaTab = 'shaders'}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/></svg>
              <span>FX</span>
              {#if shaders.length}<span class="vj-tab-count">{shaders.length}</span>{/if}
            </button>
            <button class="vj-tab" class:active={vjMediaTab === 'js'} onclick={() => vjMediaTab = 'js'}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 18l6-6-6-6M8 6l-6 6 6 6"/></svg>
              <span>JS</span>
              {#if threejsItems.length}<span class="vj-tab-count">{threejsItems.length}</span>{/if}
            </button>
            <button class="vj-tab" class:active={vjMediaTab === 'library'} onclick={() => vjMediaTab = 'library'}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>
              <span>Saved</span>
              {#if savedShaders.length}<span class="vj-tab-count">{savedShaders.length}</span>{/if}
            </button>
            <button class="vj-tab" class:active={vjMediaTab === 'videos'} onclick={() => vjMediaTab = 'videos'}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="5 3 19 12 5 21 5 3"/></svg>
              <span>Vid</span>
              {#if $mediaLibrary.filter(m => m.type === 'video').length}<span class="vj-tab-count">{$mediaLibrary.filter(m => m.type === 'video').length}</span>{/if}
            </button>
            <button class="vj-tab" class:active={vjMediaTab === 'images'} onclick={() => vjMediaTab = 'images'}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
              <span>Img</span>
              {#if $mediaLibrary.filter(m => m.type === 'image').length}<span class="vj-tab-count">{$mediaLibrary.filter(m => m.type === 'image').length}</span>{/if}
            </button>
            <button class="vj-tab" class:active={vjMediaTab === 'sources'} onclick={() => vjMediaTab = 'sources'}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>
              <span>Src</span>
              {#if vjLiveSources.filter(s => s.status === 'live').length > 0}
                <span class="vj-tab-count live">{vjLiveSources.filter(s => s.status === 'live').length}</span>
              {/if}
            </button>
            <button class="vj-tab" class:active={vjMediaTab === 'plugins'} onclick={() => vjMediaTab = 'plugins'}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2C6.5 8 4 12 4 15a8 8 0 1 0 16 0c0-3-2.5-7-8-13Z"/></svg>
              <span>Plug</span>
            </button>
            {#if $vjClipLauncher.mapMode}
              <button class="vj-tab" class:active={vjMediaTab === 'maps'} onclick={() => vjMediaTab = 'maps'} title="Saved mapping presets — drag onto a clip cell. Stack with VJ layer opacity + blend.">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="1 6 7 3 17 6 23 3 23 18 17 21 7 18 1 21 1 6"/><line x1="7" y1="3" x2="7" y2="18"/><line x1="17" y1="6" x2="17" y2="21"/></svg>
                <span>Maps</span>
                {#if $compositions.length}<span class="vj-tab-count">{$compositions.length}</span>{/if}
              </button>
            {/if}
          </div>
        </div>

        <!-- AI Generator Buttons -->
        <div class="vj-ai-section">
          <button class="vj-ai-btn" onclick={() => { vjShowAIGenerator = !vjShowAIGenerator; if (vjShowAIGenerator) vjShowVideoGenerator = false; }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/>
            </svg>
            {vjShowAIGenerator ? 'Hide AI' : 'AI Generate'}
          </button>
          <button class="vj-ai-btn vj-ai-video-btn" onclick={() => { vjShowVideoGenerator = !vjShowVideoGenerator; if (vjShowVideoGenerator) vjShowAIGenerator = false; }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <polygon points="5 3 19 12 5 21 5 3"/>
            </svg>
            {vjShowVideoGenerator ? 'Hide' : 'AI Video'}
          </button>
        </div>

        <!-- AI Generator Panels -->
        {#if vjShowAIGenerator}
          <div class="vj-ai-container">
            <AIShaderGenerator
              on:generated={handleVJAIGenerated}
              on:close={() => { vjShowAIGenerator = false; }}
            />
          </div>
        {/if}

        {#if vjShowVideoGenerator}
          <div class="vj-ai-container">
            <AIVideoGenerator
              on:generated={handleVJAIVideoGenerated}
              on:close={() => { vjShowVideoGenerator = false; }}
            />
          </div>
        {/if}

        <!-- Loading indicator -->
        {#if shadersLoading && (vjMediaTab === 'shaders' || vjMediaTab === 'js')}
          <div class="loading">Loading shaders...</div>
        {/if}

        <!-- Import bar: file picker for VJ-only media import -->
        {#if vjMediaTab === 'videos' || vjMediaTab === 'images'}
          <div class="vj-import-bar">
            <button class="vj-import-btn" onclick={() => vjMediaFileInput?.click()} title="Import files from disk">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
              Import {vjMediaTab === 'videos' ? 'Videos' : 'Images'}
            </button>
            <input
              type="file"
              bind:this={vjMediaFileInput}
              accept={vjMediaTab === 'videos' ? VIDEO_FILE_ACCEPT : 'image/*'}
              multiple
              style="display:none;"
              onchange={vjHandleMediaFilePick}
            />
          </div>
        {/if}

        <!-- Media List -->
        <div
          class="media-list"
          class:vj-media-drag-over={vjMediaDragOver}
          ondragover={vjHandleMediaDragOver}
          ondragleave={vjHandleMediaDragLeave}
          ondrop={vjHandleMediaDrop}
          role="region">
          {#if vjMediaTab === 'sources'}
            <!-- Live Sources Panel for VJ -->
            <div class="vj-sources-panel">
              <div class="vj-sources-btns">
                <button class="vj-src-btn" onclick={() => vjStartWebcam()}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/>
                  </svg>
                  Webcam
                </button>
                <button class="vj-src-btn" onclick={() => vjStartCapture()}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <rect x="2" y="3" width="20" height="14" rx="2" ry="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>
                  </svg>
                  Capture
                </button>
                <button class="vj-src-btn spout-btn" class:active={vjShowSpoutPicker} onclick={() => { vjShowSpoutPicker = !vjShowSpoutPicker; if (vjShowSpoutPicker) vjScanSpout(); }}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><circle cx="12" cy="20" r="1"/>
                  </svg>
                  {getTextureShareLabel()}
                </button>
                <button class="vj-src-btn ndi-btn" class:active={vjShowNdiPicker} onclick={() => { vjShowNdiPicker = !vjShowNdiPicker; if (vjShowNdiPicker) { vjShowSpoutPicker = false; void vjStartNdiScan(); } }}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="11"/>
                  </svg>
                  NDI®
                </button>
              </div>
              {#if vjShowNdiPicker}
                <div class="vj-spout-picker">
                  {#if vjDetectedNdiSources.length > 0}
                    <div class="vj-spout-list">
                      {#each vjDetectedNdiSources as src (src.name)}
                        <button class="vj-spout-sender" onclick={() => { vjAddNdiSource(src.name); vjShowNdiPicker = false; }} title={src.url}>
                          {src.name}
                        </button>
                      {/each}
                    </div>
                  {:else}
                    <div class="empty-media" style="padding: 12px 14px;">
                      <p>{!vjNdiChecked || vjNdiScanning ? 'Scanning for NDI® sources...' : vjNdiAvailable ? 'No NDI® sources detected' : 'NDI® unavailable'}</p>
                      <p class="hint">{vjNdiStatusHint}</p>
                    </div>
                  {/if}
                  <p class="hint" style="padding: 0 14px 10px;">
                    <a href="https://ndi.video/" target="_blank" rel="noreferrer">NDI®</a>
                    is a registered trademark of Vizrt NDI AB.
                  </p>
                </div>
              {/if}
              {#if vjShowSpoutPicker}
                <div class="vj-spout-picker">
                  {#if vjDetectedSpoutSenders.length > 0}
                    <div class="vj-spout-list">
                      {#each vjDetectedSpoutSenders as sender}
                        <button class="vj-spout-sender" onclick={() => { vjAddSpoutInput(sender); vjShowSpoutPicker = false; }}>
                          {sender}
                        </button>
                      {/each}
                    </div>
                  {:else}
                    <div class="empty-media" style="padding: 12px 14px;">
                      <p>{vjTextureShareAvailable ? `No ${getTextureShareLabel()} senders detected` : `${getTextureShareLabel()} native bridge unavailable`}</p>
                      <p class="hint">{vjTextureShareHint}</p>
                    </div>
                  {/if}
                  <div class="vj-spout-manual">
                    <input type="text" class="vj-spout-input" placeholder="Sender name..." bind:value={vjSpoutInput} onkeydown={(e) => { if (e.key === 'Enter' && vjSpoutInput.trim()) { vjAddSpoutInput(vjSpoutInput.trim()); vjSpoutInput = ''; vjShowSpoutPicker = false; } }} />
                    <button class="vj-spout-connect" disabled={!vjSpoutInput.trim()} onclick={() => { if (vjSpoutInput.trim()) { vjAddSpoutInput(vjSpoutInput.trim()); vjSpoutInput = ''; vjShowSpoutPicker = false; } }}>
                      Go
                    </button>
                  </div>
                </div>
              {/if}
              {#if vjLiveSources.length === 0}
                <div class="empty-media">
                  <p>No live sources active</p>
                  <p class="hint">Add webcam, capture, {getTextureShareLabel()}, or NDI® input above</p>
                </div>
              {:else}
                <div class="vj-live-source-list">
                  {#each vjLiveSources as src (src.id)}
                    <div
                      class="vj-source-item"
                      class:source-live={src.status === 'live'}
                      class:source-pending={src.status !== 'live'}
                      draggable={src.status === 'live' ? 'true' : 'false'}
                      ondragstart={(e) => handleLiveSourceDragStart(e, src)}
                      ondragend={handleDragEnd}
                      title="Drag onto a clip slot or click +"
                    >
                      <div class="source-thumb">
                        <span class="source-type-icon">{vjLiveSourceIconLabel(src)}</span>
                        {#if src.status === 'live'}
                          <span class="thumb-live-dot"></span>
                        {/if}
                      </div>
                      <div class="source-info">
                        <span class="source-name">{src.name}</span>
                        <span class="source-status">{src.status}</span>
                      </div>
                      <div class="source-actions">
                        <button
                          class="vj-src-add"
                          disabled={src.status !== 'live'}
                          onclick={(e) => { e.stopPropagation(); addLiveSourceToDeck(src); }}
                          title="Add to deck"
                        >+</button>
                        <button
                          class="vj-src-stop"
                          onclick={(e) => { e.stopPropagation(); vjStopSource(src.id); }}
                          title="Stop"
                        >
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                          </svg>
                        </button>
                      </div>
                    </div>
                  {/each}
                </div>
              {/if}
            </div>
          {:else if vjMediaTab === 'plugins'}
            <!-- Plugins Panel (FluidGen, Particles3D) - Integrated WebGL effects -->
            <div class="vj-plugins-panel">
              {#each vjPluginCards as plugin (plugin.id)}
                {@const locked = !!plugin.addon && !$addonAccess[plugin.addon]}
                <div
                  class="vj-plugin-card running"
                  class:locked
                  draggable={locked ? 'false' : 'true'}
                  ondragstart={(e) => { if (locked) { e.preventDefault(); return; } handleDragStart(e, { type: plugin.clipType, id: plugin.id, effectType: plugin.effectType, pluginName: plugin.name }); }}
                  ondragend={handleDragEnd}
                  title="Drag {plugin.name} onto a clip slot"
                  data-plugin-card={plugin.id}
                >
                  <div class="vj-plugin-icon">
                    {#if plugin.inlineIcon === 'gpu'}
                      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                        <circle cx="12" cy="12" r="9"/>
                        <path d="M3 12h18M12 3c3 3 4 6 4 9s-1 6-4 9c-3-3-4-6-4-9s1-6 4-9Z"/>
                      </svg>
                    {:else if plugin.inlineIcon === 'text'}
                      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                        <path d="M4 5h16M12 5v14M8 19h8"/>
                      </svg>
                    {:else if plugin.inlineIcon === 'splat'}
                      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                        <circle cx="12" cy="12" r="1.5"/>
                        <circle cx="8" cy="8" r="1"/>
                        <circle cx="16" cy="8" r="1"/>
                        <circle cx="6" cy="14" r="1"/>
                        <circle cx="18" cy="14" r="1"/>
                        <circle cx="10" cy="18" r="1"/>
                        <circle cx="15" cy="17" r="1"/>
                        <circle cx="4" cy="10" r="0.8"/>
                        <circle cx="20" cy="10" r="0.8"/>
                        <circle cx="12" cy="6" r="0.8"/>
                        <circle cx="9" cy="12" r="0.6"/>
                        <circle cx="15" cy="12" r="0.6"/>
                      </svg>
                    {:else if plugin.inlineIcon === 'model3d'}
                      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                        <path d="M12 2L2 7l10 5 10-5-10-5Z"/>
                        <path d="M2 17l10 5 10-5"/>
                        <path d="M2 12l10 5 10-5"/>
                      </svg>
                    {:else if plugin.inlineIcon === 'synthvision'}
                      <!-- Atom glyph the Performer button used to carry. -->
                      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4">
                        <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/>
                        <ellipse cx="12" cy="12" rx="10" ry="4"/>
                        <ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(60 12 12)"/>
                        <ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(120 12 12)"/>
                      </svg>
                    {:else}
                      <PluginIcon pluginId={plugin.id} effectType={plugin.effectType ?? null} size={24} />
                    {/if}
                  </div>
                  <div class="vj-plugin-info">
                    <span class="vj-plugin-name">{plugin.name}</span>
                    <span class="vj-plugin-desc">{plugin.description}</span>
                    {#if locked && plugin.addon}
                      <AddonLock product={plugin.addon} />
                    {:else}
                      <span class="vj-plugin-status live">{plugin.tier.toUpperCase()}</span>
                    {/if}
                  </div>
                </div>
              {/each}
              <div class="vj-plugin-hint">
                <p>Drag effect onto a clip slot to use it</p>
                <p>Same plugin set as the editor's Plugins tab</p>
              </div>
            </div>
          {:else if vjMediaTab === 'maps'}
            <!-- Maps tab — saved mapping presets, drag onto a clip cell to
                 install a "load preset on fire" trigger. Firing the cell
                 calls project.loadComposition() (mapping swap), not a
                 normal content-feed-into-layer trigger. -->
            {#if $compositions.length === 0}
              <div class="empty-media">
                <p>No saved mapping presets</p>
                <p class="hint">Save a mapping preset (Presets tray ▲) then come back — drag it onto a clip cell to launch it from the VJ mixer.</p>
              </div>
            {:else}
              {#each $compositions as comp (comp.id)}
                <div
                  class="media-item"
                  draggable="true"
                  ondragstart={(e) => handleDragStart(e, { type: 'preset', id: comp.id })}
                  ondragend={handleDragEnd}
                  role="button"
                  tabindex="0"
                  title="Drag onto a clip cell — firing it loads this mapping preset"
                >
                  <div class="item-thumb">
                    {#if comp.thumbnail}
                      <img src={comp.thumbnail} alt={comp.name} />
                    {:else}
                      <div class="thumb-placeholder"><span>MAP</span></div>
                    {/if}
                  </div>
                  <div class="item-info">
                    <span class="item-name">{comp.name}</span>
                    <span class="item-type">preset · {comp.layers.length} layer{comp.layers.length === 1 ? '' : 's'}</span>
                  </div>
                </div>
              {/each}
            {/if}
          {:else if vjMediaTab === 'library'}
            <!-- Saved shaders/videos -->
            {#if savedShaders.length === 0 && savedVideos.length === 0}
              <div class="empty-media">
                <p>No saved items</p>
                <p class="hint">Generate shaders or videos with AI to save them here</p>
              </div>
            {:else}
              {#each savedShaders as saved (saved.id)}
                <div
                  class="media-item"
                  draggable="true"
                  ondragstart={(e) => handleDragStart(e, { type: 'shader', id: saved.id })}
                  ondragend={handleDragEnd}
                  role="button"
                  tabindex="0"
                >
                  <div class="item-thumb">
                    {#if saved.thumbnail}
                      <img src={saved.thumbnail} alt={saved.name} draggable="false" />
                    {:else}
                      <div class="thumb-placeholder shader"><span>ISF</span></div>
                    {/if}
                  </div>
                  <div class="item-info">
                    <span class="item-name">{saved.name}</span>
                    <span class="item-type">saved shader</span>
                  </div>
                </div>
              {/each}
              {#each savedVideos as vid (vid.id)}
                <div class="media-item" draggable="true" ondragstart={(e) => handleDragStart(e, { type: 'video', id: vid.id })} ondragend={handleDragEnd} role="button" tabindex="0">
                  <div class="item-thumb">
                    {#if vid.thumbnail}
                      <img src={vid.thumbnail} alt={vid.name} draggable="false" />
                    {:else}
                      <div class="thumb-placeholder video"><span>VID</span></div>
                    {/if}
                  </div>
                  <div class="item-info">
                    <span class="item-name">{vid.name}</span>
                    <span class="item-type">saved video</span>
                  </div>
                </div>
              {/each}
            {/if}
          {:else if vjFilteredMedia.length === 0}
            <div class="empty-media">
              <p>No media available</p>
              <p class="hint">Drag & drop files or use AI Generate</p>
            </div>
          {:else}
            {#each vjFilteredMedia as item (item.id)}
              <div
                class="media-item"
                class:dragging={draggedClip?.id === item.id}
                draggable="true"
                ondragstart={(e) => handleDragStart(e, { type: item.itemType, id: item.id })}
                ondragend={handleDragEnd}
                role="button"
                tabindex="0"
              >
                <div class="item-thumb">
                  {#if item.thumbnail}
                    <img src={item.thumbnail} alt={item.name} draggable="false" />
                  {:else}
                    <div class="thumb-placeholder {item.itemType}">
                      <span>{item.itemType === 'shader' ? 'ISF' : item.itemType === 'video' ? 'VID' : item.itemType === 'threejs' ? '3JS' : 'IMG'}</span>
                    </div>
                  {/if}
                </div>
                <div class="item-info">
                  <span class="item-name">{item.name}</span>
                  <span class="item-type">{item.itemType}</span>
                </div>
              </div>
            {/each}
          {/if}
        </div>
        {/if}
      </div>
      </div> <!-- End vj-bottom -->


    </div>

    <VJLayerSequencer />
    {#if $addonAccess['addon.audio-lab']}
      <VJMusicStudio />
      <StudioDeckStrip />
      <StudioView nativePreview={nativePreviewActive} />
    {/if}
</div>
{/if}

{#if vjScreenPickerOpen}
  <div data-help-page="vj-mode"
    class="capture-picker-backdrop"
    onclick={closeVjScreenPicker}
    role="dialog"
    aria-modal="true"
    aria-label="Pick a screen or window to capture"
  >
    <div class="capture-picker-modal" onclick={(e) => e.stopPropagation()} role="document">
      <div class="cpm-header">
        <div class="cpm-title">Capture a screen or window</div>
        <button class="cpm-close" onclick={closeVjScreenPicker} title="Close">x</button>
      </div>

      {#if vjScreenPickerLoading}
        <div class="cpm-loading">Loading sources...</div>
      {:else if vjScreenPickerSources.length === 0}
        <div class="cpm-empty">
          No capturable sources found. Make sure screen recording permission is enabled for Ghost Arcade.
        </div>
      {:else}
        {@const screens = vjScreenPickerSources.filter(s => s.kind === 'screen')}
        {@const windows = vjScreenPickerSources.filter(s => s.kind === 'window')}

        <div class="cpm-body">
          {#if screens.length > 0}
            <div class="cpm-section-title">Screens</div>
            <div class="cpm-grid">
              {#each screens as src (src.id)}
                <button class="cpm-card" onclick={() => vjPickScreenSource(src)} title={src.name}>
                  {#if src.thumbnailDataUrl}
                    <img class="cpm-thumb" src={src.thumbnailDataUrl} alt={src.name} />
                  {:else}
                    <div class="cpm-thumb cpm-thumb-empty">No preview</div>
                  {/if}
                  <div class="cpm-name">{src.name}</div>
                </button>
              {/each}
            </div>
          {/if}

          {#if windows.length > 0}
            <div class="cpm-section-title">Application windows</div>
            <div class="cpm-grid">
              {#each windows as src (src.id)}
                <button class="cpm-card" onclick={() => vjPickScreenSource(src)} title={src.name}>
                  {#if src.thumbnailDataUrl}
                    <img class="cpm-thumb" src={src.thumbnailDataUrl} alt={src.name} />
                  {:else}
                    <div class="cpm-thumb cpm-thumb-empty">No preview</div>
                  {/if}
                  <div class="cpm-name-row">
                    {#if src.appIconDataUrl}
                      <img class="cpm-app-icon" src={src.appIconDataUrl} alt="" />
                    {/if}
                    <div class="cpm-name">{src.name}</div>
                  </div>
                </button>
              {/each}
            </div>
          {/if}
        </div>
      {/if}
    </div>
  </div>
{/if}

<!-- Performer - persists outside VJ panel lifecycle to avoid destroy/recreate on VJ close -->
{#if performerStarted}
  <div data-help-page="vj-mode" class="performer-overlay" class:hidden={!showPerformer || !$vjClipLauncher.isOpen} style="top: {performerTop}px">
    <div
      class="performer-resize-handle"
      onpointerdown={onPerformerResizeStart}
      onpointermove={onPerformerResizeMove}
      onpointerup={onPerformerResizeEnd}
      onpointercancel={onPerformerResizeEnd}
    >
      <div class="resize-grip"></div>
    </div>
    <SynthVision
      onClose={() => showPerformer = false}
      visible={showPerformer && $vjClipLauncher.isOpen}
      hostLayer={$synthVisionStore.assignedLayer ?? 0}
    />
  </div>
{/if}

<!-- Effect Picker Modal (full catalog, multi-select, 3-col grid) -->
<EffectPickerModal
  bind:open={showEffectPicker}
  onAdd={handlePickerAdd}
  onClose={() => showEffectPicker = false}
/>

<style>
  .stage-effect-description { font-size: var(--ga-text-control, 12px); line-height: 1.5; color: var(--ga-ink-1, #ada9a2); margin: 0 0 10px; }
  .clip-overrides { margin: 8px 12px 12px; border: 1px solid var(--ga-line-2, #303540); border-radius: 7px; }
  .clip-overrides summary { padding: 9px 12px; cursor: pointer; color: var(--ga-ink-1, #adb3bf); font-size: 12px; font-weight: 600; }
  .clip-overrides summary span { float: right; font-size: 10px; font-weight: 400; opacity: .75; }
  .clip-overrides summary span.custom { color: var(--ga-blue-200); opacity: 1; }
  .clip-overrides[open] summary { color: var(--ga-selection-ink, #e0e8ff); background: var(--ga-selection-bg, var(--ga-blue-700)); border-radius: 6px 6px 0 0; }
  .clip-overrides > p { margin: 10px 12px; color: var(--ga-ink-1, #adb3bf); font-size: 11px; line-height: 1.5; }

  .beat-fit-warning { margin: 6px 0; padding: 7px 9px; border: 1px solid #80612d; border-radius: 5px; color: #e6c888; font-size: 11px; line-height: 1.4; }
  .launch-option-row { display:flex; gap:9px; align-items:center; min-height:34px; padding:6px 12px;
    font-size:var(--ga-type-control, 12px); line-height:1.4; color:var(--ga-ink-0, #eef0f4); }
  .launch-option-row input { flex:0 0 auto; }

  .vt-cues { margin: 8px 0; }
  .vt-cues-label { font-size: var(--ga-text-eyebrow, 10px); font-weight: 700; letter-spacing: var(--ga-eyebrow-tracking, 0.08em); text-transform: uppercase; color: var(--ga-ink-2, #89857e); margin-bottom: 6px; }
  .vt-cue-pads { display: grid; grid-template-columns: repeat(8, minmax(0, 1fr)); gap: 3px; }
  .vt-cue-slot { display: flex; flex-direction: column; gap: 2px; }
  .vt-cue-pad { min-width: 0; height: var(--ga-control-h, 26px); padding: 0; border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); border-radius: var(--ga-r-hard, 5px); background: var(--ga-card, #16140f); color: var(--ga-ink-1, #ada9a2); font-size: var(--ga-text-control, 12px); font-weight: 600; cursor: pointer; }
  .vt-cue-pad:hover:not(:disabled) { border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24)); color: var(--ga-ink-0, #f2ede4); }
  .vt-cue-pad.saved { background: var(--ga-selection-bg, #1f3170); border-color: var(--ga-selection-line, #5278ff); color: var(--ga-selection-ink, #e0e8ff); }
  .vt-cue-clear { padding: 0; border: none; background: transparent; color: var(--ga-ink-2, #89857e); cursor: pointer; }
  .vt-cue-clear:hover:not(:disabled) { color: var(--ga-rec, #ff3b30); }
  .vt-cue-clear:disabled { opacity: 0.2; cursor: default; }
  .vt-cues p { margin: 4px 0; color: var(--ga-ink-2, #89857e); font-size: var(--ga-text-meta, 11px); }

  .effect-chain-warning { color: #f4c46a; font-size: 11px; line-height: 1.5; padding: 6px 8px; }
  /* VJ Overlay */
  .vj-overlay {
    position: fixed;
    inset: 0;
    background: #0a0a0a;
    z-index: 1000;
    display: flex;
    flex-direction: column;
    transition: bottom 0.2s ease-out;
    --vj-header-h: 48px;
    --vj-header-pad-x: 12px;
    --vj-header-gap: 6px;
    --vj-half-gap: 4px;
    --vj-meter-gap: 6px;
    --vj-right-gap: 6px;
    --vj-control-h: 30px;
    --vj-icon-btn: 30px;
    --vj-header-font: 13px;
    --vj-label-font: 11px;
    --vj-stage-pad-x: 13px;
    --vj-file-pad-x: 10px;
    --vj-master-slider-w: 58px;
    --vj-logo-h: 26px;
    --vj-macro-slot: 44px;
    --vj-macro-knob: 26px;
    --vj-macro-bank-w: 368px;
    --vj-macro-gap: 0px;
    --vj-macro-name-font: 9px;
    --vj-snap-font: 13px;
    --vj-snap-pad-x: 9px;
    --vj-aip-chevron-w: 14px;
    --vj-amp-bar-w: 5px;
    --vj-amp-bar-gap: 3px;
  }
  .vj-overlay.kf-tray-open {
    bottom: 300px;
  }

  /* Header Stage/Mix toggle */
  /* Centred in the gap between the left controls and the macro bank: the
     wrapper takes the leftover lead-column width, the pill centres in it. */
  .header-stage-slot {
    display: flex;
    /* Never narrower than the MIX/STAGE/MAP toggle: it overran the macro
       bank when the show-underneath banner shared the lead column. */
    flex: 1 0 auto;
    justify-content: center;
    min-width: 0;
  }
  .header-stage {
    display: flex;
    align-items: center;
    gap: var(--ga-bar-gap, 6px);
    flex: 0 0 auto;
    z-index: 2;
  }

  /* ===== Deck toolbar toggles: Sequencer, Music, Split deck A/B =====
     Same chip as the dock's tempo controls: card face, hairline, sentence
     case. On is the selection colour, as for every other toggle. */
  .ab-toggle-btn,
  .vj-seq-toggle-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: var(--vj-control-h);
    box-sizing: border-box;
    padding: 0 12px;
    border-radius: var(--ga-r-hard, 5px);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    background: var(--ga-card, #16140f);
    color: var(--ga-ink-1, #ada9a2);
    font-family: inherit;
    font-size: var(--vj-header-font);
    font-weight: var(--ga-weight-control, 600);
    letter-spacing: 0;
    cursor: pointer;
    transition: background 0.15s, color 0.15s, border-color 0.15s;
    flex: 0 0 auto;
  }
  /* The mark takes the shared icon blue in every state (as in the add-layer
     menu, plugin cards and the Looks button); the label stays ink. */
  .vj-seq-toggle-btn :global(svg) {
    color: var(--ga-icon, #5278ff);
  }
  .ab-toggle-btn:hover,
  .vj-seq-toggle-btn:hover {
    border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24));
    color: var(--ga-ink-0, #f2ede4);
  }
  .ab-toggle-btn.active,
  .vj-seq-toggle-btn.active {
    background: var(--ga-selection-bg, #1f3170);
    border-color: var(--ga-selection-line, #5278ff);
    color: var(--ga-selection-ink, #e0e8ff);
  }
  .ab-toggle-btn:focus-visible,
  .vj-seq-toggle-btn:focus-visible {
    outline: 2px solid var(--ga-focus, #8aa4ff);
    outline-offset: 1px;
  }

  /* ===== Dual decks (crossfader on) ===== */
  /* When the crossfader is enabled the grid splits into two complete decks
     with a vertical fader strip between. Each deck is a full clip launcher
     UI bound to its own bank state. */
  .dual-decks {
    display: flex;
    align-items: stretch;
    gap: 8px;
    flex: 1;
    min-height: 0;
  }
  .deck-wrapper {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-soft, 8px);
    background: var(--ga-void, #0a0908);
    padding: 8px;
    transition: border-color 0.18s, box-shadow 0.18s;
  }
  .deck-wrapper.deck-a { border-top: 2px solid color-mix(in srgb, var(--ga-blue-200) 55%, transparent); }
  .deck-wrapper.deck-b { border-top: 2px solid rgba(255, 133, 119, 0.55); }
  .deck-wrapper.focused {
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
    border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24));
  }
  /* Eyebrow, in the deck's own colour. */
  .deck-label {
    font-size: var(--ga-text-eyebrow, 10px);
    font-weight: 700;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    text-transform: uppercase;
    line-height: 1.2;
    color: var(--ga-ink-2, #89857e);
  }
  /* Deck name and LIVE share the pinned corner above the layer controls. */
  .deck-corner-header {
    position: sticky;
    left: 0;
    z-index: 4;
    flex: 0 0 210px;
    width: 210px;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 10px;
    background: var(--vj-deck-bg);
    box-shadow: 0 0 0 4px var(--vj-deck-bg), -12px 0 0 4px var(--vj-deck-bg);
  }
  .grid-section.reversed .deck-corner-header {
    left: auto;
    right: 0;
  }
  .deck-corner-live {
    font-size: var(--ga-text-eyebrow, 10px);
    font-weight: 700;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    text-transform: uppercase;
    line-height: 1.2;
    color: var(--ga-ink-2, #89857e);
  }
  /* The header fills the wrapper's top padding so rows scrolling up
     cannot show above it. */
  .deck-wrapper .column-headers {
    top: -8px;
    margin-top: -8px;
    padding-top: 8px;
  }
  .deck-wrapper.deck-a .deck-label { color: var(--ga-blue-200); }
  .deck-wrapper.deck-b .deck-label { color: #FF8577; }

  /* Vertical crossfader strip between the two decks */
  .crossfader-strip {
    flex: 0 0 88px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    padding: 12px 8px;
    background: var(--ga-bar, #100f0d);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-soft, 8px);
  }
  .xfade-mod-row {
    width: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 3px;
    margin-bottom: 1px;
  }
  /* Faceplate legends on the fader strip. */
  .xfade-mod-label {
    font-size: var(--ga-text-micro, 9px);
    font-weight: 700;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    text-transform: uppercase;
    color: var(--ga-ink-2, #89857e);
    line-height: 1;
  }
  .crossfader-strip .mod-source-chip.xfade-mod-chip {
    width: 58px;
    max-width: 58px;
    height: 20px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0 6px;
    font-size: 10px;
    line-height: 1;
    text-align: center;
  }
  .crossfader-strip .mod-source-chip.xfade-mod-chip.active {
    border-color: color-mix(in srgb, var(--ga-blue-200) 85%, transparent);
    color: var(--ga-blue-100);
    background: color-mix(in srgb, var(--ga-blue-200) 10%, transparent);
  }
  .crossfader-strip .mod-source-chip.xfade-mod-chip.auto {
    border-color: color-mix(in srgb, var(--ga-blue-300) 90%, transparent);
    color: #9af7ff;
    background: var(--ga-blue-a08);
  }
  .cut-btn {
    width: 44px;
    height: var(--ga-control-h-sm, 22px);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    background: var(--ga-card, #16140f);
    color: var(--ga-ink-1, #ada9a2);
    border-radius: var(--ga-r-hard, 5px);
    font-size: var(--ga-text-control, 12px);
    line-height: 1;
    cursor: pointer;
    transition: background 0.12s, border-color 0.12s, color 0.12s;
  }
  .cut-btn:hover { border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24)); color: var(--ga-ink-0, #f2ede4); }
  .cut-btn.cut-a.active { background: var(--ga-blue-200); color: #000; border-color: var(--ga-blue-200); }
  .cut-btn.cut-b.active { background: #FF8577; color: #000; border-color: #FF8577; }

  .xfade-vertical-track {
    flex: 1;
    min-height: 140px;
    display: flex;
    align-items: stretch;
    justify-content: center;
    width: 44px;
    position: relative;
  }
  /* Vertical range input. Two things were breaking it:
       1. The global skin (App.svelte + studio-skin.css) restyles every
          range input into a HORIZONTAL custom slider unless the element is
          on the crossfader exemption list — this class is now exempt there.
       2. The old `appearance: slider-vertical` keyword is removed in current
          Chromium (Electron 33 / Chromium 130) and collapses the control to
          an unusable horizontal sliver. We use the standards-track
          `writing-mode: vertical-lr` + `direction: rtl` and a custom
          `::-webkit-slider-thumb` (same recipe as SynthVision's .sv-xf-range).
     value=0 (full Deck A) sits at the TOP, value=1 (full Deck B) at the
     BOTTOM — matching the Cut A / Cut B buttons above and below the fader. */
  .xfade-vertical-input {
    position: absolute;
    inset: 0;
    z-index: 2;
    writing-mode: vertical-lr;
    direction: rtl;
    -webkit-appearance: none;
    appearance: none;
    width: 44px;
    height: 100%;
    min-height: 140px;
    margin: 0;
    padding: 0;
    background: transparent;
    opacity: 0;
    accent-color: var(--ga-selection-line, #5278ff);
    cursor: pointer;
  }
  .xfade-vertical-rail {
    position: absolute;
    top: 9px;
    bottom: 9px;
    left: 50%;
    width: 6px;
    transform: translateX(-50%);
    background: linear-gradient(to bottom, var(--ga-blue-200), #9f75ad 50%, #FF8577);
    border-radius: 999px;
    box-shadow:
      inset 0 0 0 1px rgba(255, 255, 255, 0.08),
      0 0 12px color-mix(in srgb, var(--ga-blue-200) 18%, transparent),
      0 0 18px rgba(255, 133, 119, 0.12);
    pointer-events: none;
  }
  .xfade-vertical-knob {
    position: absolute;
    left: 50%;
    z-index: 1;
    width: 34px;
    height: 18px;
    transform: translate(-50%, -50%);
    background:
      linear-gradient(90deg, rgba(255, 255, 255, 0.2), transparent 24%, transparent 76%, rgba(0, 0, 0, 0.22)),
      linear-gradient(180deg, #f7f8fb 0%, #d8dde8 48%, #8f98ab 52%, #f4f6fb 100%);
    border-radius: 5px;
    border: 1px solid rgba(4, 6, 12, 0.9);
    box-shadow:
      0 3px 8px rgba(0, 0, 0, 0.55),
      0 0 12px rgba(255, 255, 255, 0.22),
      inset 0 1px 0 rgba(255, 255, 255, 0.85),
      inset 0 -1px 1px rgba(0, 0, 0, 0.28);
    pointer-events: none;
  }
  .xfade-vertical-input:active ~ .xfade-vertical-knob {
    box-shadow:
      0 5px 12px rgba(0, 0, 0, 0.65),
      0 0 16px rgba(255, 255, 255, 0.32),
      inset 0 1px 0 rgba(255, 255, 255, 0.9),
      inset 0 -1px 1px rgba(0, 0, 0, 0.32);
  }
  .xfade-vertical-input:focus-visible ~ .xfade-vertical-knob {
    outline: 2px solid color-mix(in srgb, var(--ga-blue-200) 80%, transparent);
    outline-offset: 3px;
  }
  .xfade-vertical-input::-webkit-slider-runnable-track {
    width: 6px;
    background: linear-gradient(to bottom, var(--ga-blue-200), #9f75ad 50%, #FF8577);
    border-radius: 3px;
    box-shadow:
      inset 0 0 0 1px rgba(255, 255, 255, 0.08),
      0 0 10px color-mix(in srgb, var(--ga-blue-200) 18%, transparent);
  }
  .xfade-vertical-input::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    width: 34px;
    height: 18px;
    background:
      linear-gradient(90deg, rgba(255, 255, 255, 0.2), transparent 24%, transparent 76%, rgba(0, 0, 0, 0.22)),
      linear-gradient(180deg, #f7f8fb 0%, #d8dde8 48%, #8f98ab 52%, #f4f6fb 100%);
    border-radius: 5px;
    border: 1px solid rgba(4, 6, 12, 0.9);
    box-shadow:
      0 3px 8px rgba(0, 0, 0, 0.55),
      0 0 12px rgba(255, 255, 255, 0.22),
      inset 0 1px 0 rgba(255, 255, 255, 0.85),
      inset 0 -1px 1px rgba(0, 0, 0, 0.28);
    margin-left: -14px;
    cursor: grab;
  }
  .xfade-vertical-input::-webkit-slider-thumb:active { cursor: grabbing; }
  .xfade-vertical-input::-moz-range-track {
    width: 6px;
    background: linear-gradient(to bottom, var(--ga-blue-200), #9f75ad 50%, #FF8577);
    border-radius: 3px;
    border: 0;
  }
  .xfade-vertical-input::-moz-range-thumb {
    width: 34px;
    height: 18px;
    background:
      linear-gradient(90deg, rgba(255, 255, 255, 0.2), transparent 24%, transparent 76%, rgba(0, 0, 0, 0.22)),
      linear-gradient(180deg, #f7f8fb 0%, #d8dde8 48%, #8f98ab 52%, #f4f6fb 100%);
    border-radius: 5px;
    border: 1px solid rgba(4, 6, 12, 0.9);
    box-shadow:
      0 3px 8px rgba(0, 0, 0, 0.55),
      0 0 12px rgba(255, 255, 255, 0.22),
      inset 0 1px 0 rgba(255, 255, 255, 0.85),
      inset 0 -1px 1px rgba(0, 0, 0, 0.28);
    cursor: grab;
  }

  .xfade-readout {
    font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace);
    font-size: var(--ga-text-meta, 11px);
    font-variant-numeric: tabular-nums;
    color: var(--ga-ink-1, #ada9a2);
    padding: 2px 6px;
    background: var(--ga-slot, #060504);
    border-radius: var(--ga-r-hard, 5px);
  }

  .xfade-time-control {
    width: 76px;
    display: flex;
    flex-direction: column;
    gap: 3px;
    align-items: center;
    color: var(--ga-ink-2, #89857e);
    font-size: var(--ga-text-micro, 9px);
    font-weight: 700;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    text-transform: uppercase;
    line-height: 1;
  }

  .xfade-select {
    width: 76px;
    height: var(--ga-control-h-sm, 22px);
    padding: 0 6px;
    background: var(--ga-slot, #060504);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    color: var(--ga-ink-0, #f2ede4);
    font-size: var(--ga-text-meta, 11px);
    font-weight: 600;
    letter-spacing: 0;
    text-transform: none;
    cursor: pointer;
    text-align: center;
  }
  .xfade-select:hover { border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24)); }

  /* When dual decks are active, individual deck-wrappers handle their own
     horizontal + vertical scroll so the vertical fader between them stays
     put. Column headers and layer rows scroll together because they're
     siblings inside the same scrollable container — they stay aligned
     at every scroll offset. */
  .deck-wrapper {
    overflow: auto;
    position: relative;       /* anchor for the .scroll-hint arrow below */
    --vj-deck-bg: var(--ga-void, #0a0908);
  }

  /* Lock cell + column-trigger widths inside dual-deck mode so the two
     stay perfectly aligned and ~5 columns are visible per deck before
     scroll. The natural single-deck mode keeps its flex:1 stretch
     behavior because these selectors are scoped under .deck-wrapper. */
  .deck-wrapper .column-trigger {
    flex: 0 0 110px;
    width: 110px;
  }
  .deck-wrapper .clip-cell {
    flex: 0 0 110px;
    width: 110px;
    min-width: 110px;
    /* aspect-ratio: 16/9 stays from the base rule */
  }
  /* Headers and rows must size to the full width of all their cells so the
     wrapper detects the horizontal overflow correctly. */
  .deck-wrapper .column-headers {
    width: max-content;
    min-width: 100%;
  }
  .deck-wrapper .layer-row {
    width: max-content;
    min-width: 100%;
  }

  /* Color-coded horizontal scrollbars per deck — cyan for A, coral for B.
     Replaces the old pulsing ▶ arrow indicator: when the scrollbar is
     visible at all the user knows there's more content, and the accent
     color makes it obvious which deck they're scrolling. WebKit (Chromium /
     Electron) supports custom scrollbar styling via -webkit-scrollbar
     pseudo-elements. */
  .deck-wrapper::-webkit-scrollbar {
    width: 8px;
    height: 10px;            /* horizontal — the part users actually see */
  }
  .deck-wrapper::-webkit-scrollbar-track {
    background: var(--ga-line-1, rgba(245, 236, 222, 0.07));
    border-radius: 5px;
  }
  .deck-wrapper.deck-a::-webkit-scrollbar-thumb {
    background: color-mix(in srgb, var(--ga-blue-200) 55%, transparent);
    border-radius: 5px;
    border: 2px solid var(--vj-deck-bg);
  }
  .deck-wrapper.deck-a::-webkit-scrollbar-thumb:hover {
    background: color-mix(in srgb, var(--ga-blue-200) 85%, transparent);
  }
  .deck-wrapper.deck-b::-webkit-scrollbar-thumb {
    background: rgba(255, 133, 119, 0.55);
    border-radius: 5px;
    border: 2px solid var(--vj-deck-bg);
  }
  .deck-wrapper.deck-b::-webkit-scrollbar-thumb:hover {
    background: rgba(255, 133, 119, 0.85);
  }

  /* Header */
  /* Frameless caption: the VJ header acts as the OS title bar on Windows —
     drag-to-move and dblclick-to-maximize are wired in JS above. */
  .vj-header.frameless-caption {
    cursor: default;
    user-select: none;
  }

  .vj-win-controls {
    display: flex;
    align-items: center;
    gap: 2px;
    margin-left: 6px;
  }
  .vj-win-ctl {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 34px;
    height: 30px;
    border: none;
    background: transparent;
    color: var(--text-secondary, #b8bcc4);
    cursor: pointer;
    border-radius: 4px;
  }
  .vj-win-ctl:hover {
    background: rgba(255, 255, 255, 0.08);
    color: #fff;
  }
  .vj-win-ctl.vj-win-close:hover {
    background: #e81123;
    color: #fff;
  }

  /* Three columns: lead controls | macro bank | right cluster. The two side
     columns are equal fractions, so the macro bank lands dead centre no
     matter how wide either side's contents are. */
  .vj-header {
    display: grid;
    /* Each side is at least as wide as what is in it, so the macro bank never sits on its neighbors. */
    grid-template-columns: minmax(max-content, 1fr) auto minmax(max-content, 1fr);
    align-items: center;
    position: relative;
    gap: var(--ga-bar-group-gap, 14px);
    min-height: var(--vj-header-h);
    box-sizing: border-box;
    padding: 0 var(--vj-header-pad-x);
    background: var(--ga-bar, #100f0d);
    border-bottom: 1px solid var(--ga-line-2);
    flex-shrink: 0;
    overflow: visible;
    font-size: var(--vj-header-font);
    z-index: 20;
  }

  .header-lead {
    display: flex;
    align-items: center;
    gap: var(--vj-header-gap);
    min-width: 0;
  }
  .header-left {
    display: flex;
    align-items: center;
    gap: var(--vj-header-gap);
    flex: 0 0 auto;
    min-width: 0;
  }
  /* Right cluster is a tight icon grid — REC, A/B, Performer, 3D Stage,
     Settings, Back-arrow, Back text. 4px gap matches the mapping-mode
     toolbar-right so the two modes feel like one product. */
  .header-right {
    display: flex;
    align-items: center;
    gap: var(--vj-right-gap);
    margin-left: 0;
    z-index: 3;
    /* Right column, pinned to the end. Never wraps — Exit VJ has to stay
       reachable. */
    justify-self: end;
    flex-wrap: nowrap;
    background: transparent;
    padding-left: 0;
  }

  /* Macro knob row — sits between the crossfader toggle and the audio
     meter. Always visible; users can resize / reorder by editing the
     header layout. The bar self-sizes to its content. */
  .header-macros {
    display: flex;
    align-items: center;
    justify-content: center;
    justify-self: center;
    width: var(--vj-macro-bank-w);
    min-width: 0;
    max-width: var(--vj-macro-bank-w);
    overflow: visible;
    padding: 0;
    margin: 0;
    z-index: 2;
  }

  /* Audio meter slot in the header — sits between the MIX/STAGE/AB cluster
     and the right-side icons. Self-collapses when audio is off. */
  .header-meter {
    display: flex;
    align-items: center;
    flex: 0 0 auto;
    min-width: 0;
    gap: var(--vj-meter-gap);
  }

  .header-meter :global(.amp-strip) {
    gap: var(--vj-meter-gap);
    padding: 0;
  }
  .header-meter :global(.amp-fft-btn) {
    height: var(--vj-control-h);
    padding: 0 calc(var(--vj-file-pad-x) - 2px);
    gap: var(--vj-meter-gap);
  }
  /* Band strip under the scope — the responsive tiers below narrow it on
     smaller windows the same way the old 8-bar meter was tuned. */
  .header-meter :global(.amp-bandstrip) {
    gap: var(--vj-amp-bar-gap);
  }
  .header-meter :global(.aip-btn) {
    width: calc(var(--vj-icon-btn) + 2px);
    height: var(--vj-control-h);
  }
  .header-meter :global(.aip-mic-chevron) {
    width: var(--vj-aip-chevron-w);
  }

  /* Quantize selector — small inline label + native select. Pulses when
     there are pending triggers to draw the eye to the queue. */
  .header-quant {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 0 calc(var(--vj-file-pad-x) - 4px);
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-radius: 4px;
    height: var(--vj-control-h);
  }
  .header-quant-label {
    font-size: var(--vj-label-font);
    font-weight: 700;
    letter-spacing: 0.1em;
    color: var(--text-muted, #888);
  }
  .header-quant-select {
    background: transparent;
    border: 1px solid rgba(255, 255, 255, 0.12);
    color: var(--text-primary, #ddd);
    font-size: calc(var(--vj-header-font) - 1px);
    font-weight: 700;
    letter-spacing: 0.05em;
    padding: 2px 4px;
    border-radius: 3px;
    cursor: pointer;
    font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace);
  }
  .header-quant-select:hover {
    border-color: rgba(255, 255, 255, 0.3);
  }
  .header-quant-pending {
    font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace);
    font-size: calc(var(--vj-header-font) - 1px);
    font-weight: 700;
    color: var(--accent-primary, #BB86FC);
    animation: quantPendingPulse 0.8s ease-in-out infinite;
  }
  @keyframes quantPendingPulse {
    0%, 100% { opacity: 0.6; }
    50%      { opacity: 1; }
  }
  /* Audio input picker now lives inside .header-meter (right of the
     analyzer), so no positioning override is needed in the right
     cluster anymore. */

  .vj-logo {
    height: var(--vj-logo-h);
    width: auto;
    margin-right: var(--vj-half-gap);
    border-radius: 6px;
  }

  .vj-file-menu-container { position: relative; margin-right: var(--vj-half-gap); }
  .vj-file-menu-btn {
    display: flex; align-items: center; gap: 7px;
    background: var(--ga-card, #16140f); border: 1px solid var(--ga-line-2);
    color: var(--ga-ink-0); font-size: var(--vj-header-font); font-weight: 600; height: var(--vj-control-h); padding: 0 12px; border-radius: var(--ga-r-hard, 5px); cursor: pointer;
  }
  .vj-file-menu-btn:hover, .vj-file-menu-btn.active { border-color: var(--ga-line-3); color: var(--ga-ink-0); }
  .vj-file-menu-dropdown {
    position: absolute; top: 100%; left: 0; margin-top: 4px;
    background: var(--ga-card, #16140f); border: 1px solid var(--ga-line-2); border-radius: var(--ga-r-soft, 8px);
    min-width: 220px; padding: 4px 0; z-index: 10000;
    box-shadow: 0 8px 24px rgba(0,0,0,0.5);
  }
  .vj-menu-item {
    display: flex; justify-content: space-between; align-items: center;
    width: 100%; background: none; border: none; color: var(--ga-ink-0);
    font-size: var(--ga-text-body, 13px); padding: 7px 14px; cursor: pointer; text-align: left;
  }
  .vj-menu-item:hover { background: rgba(255,255,255,0.06); color: var(--ga-ink-0); }
  .vj-menu-sc { color: var(--ga-ink-2); font-size: var(--ga-text-meta, 11px); margin-left: 16px; font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace); }
  .vj-menu-sep { height: 1px; background: var(--ga-line-1); margin: 4px 0; }

  @keyframes blink {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.4; }
  }

  /* Master opacity in the desktop top bar — kept as compact as
     possible so the header fits on a 13" laptop alongside the menu,
     stage toggles, A/B crossfader toggle, and macro bank. Was eating
     ~180px (label + 120px slider + 40px value); now ~110px total. */
  .master-control {
    display: flex;
    align-items: center;
    gap: var(--vj-meter-gap);
    padding-left: var(--vj-file-pad-x);
    border-left: 1px solid var(--ga-line-2);
  }

  .master-label {
    font-size: var(--vj-label-font);
    font-weight: 700;
    color: var(--ga-ink-2);
    width: 10px;
    text-align: center;
  }

  .master-slider {
    width: var(--vj-master-slider-w);
    -webkit-appearance: none;
    appearance: none;
    height: 5px;
    background: #000000;
    border-radius: 3px;
    cursor: pointer;
  }
  .master-slider::-webkit-slider-thumb {
    -webkit-appearance: none;
    width: 13px;
    height: 13px;
    background: var(--accent-primary, #BB86FC);
    border-radius: 50%;
    cursor: pointer;
  }

  .master-value {
    font-size: calc(var(--vj-header-font) - 1px);
    font-family: var(--ga-font-mono, ui-monospace, monospace);
    color: var(--ga-ink-1);
    min-width: 32px;
    font-variant-numeric: tabular-nums;
    text-align: right;
  }

  /* Compact icon-only kill-output button. Same visual treatment as the
     mapping-mode .blackout-btn so users get the same shape/color/hover
     behavior across modes. Sized to match the rec-btn / settings icon
     so the header reads as a clean row of equal-height controls. */
  .kill-output-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--vj-icon-btn);
    height: var(--vj-control-h);
    padding: 0;
    background: rgba(255, 51, 51, 0.12);
    border: 1px solid rgba(255, 51, 51, 0.4);
    border-radius: 4px;
    color: #ff5555;
    cursor: pointer;
    transition: background 0.12s, border-color 0.12s, color 0.12s, box-shadow 0.12s;
  }
  .kill-output-btn:hover {
    background: rgba(255, 51, 51, 0.25);
    border-color: #ff3333;
    color: #fff;
    box-shadow: 0 0 8px rgba(255, 51, 51, 0.4);
  }
  .kill-output-btn:active {
    transform: scale(0.94);
  }

  /* VJ Recording — matches the mapping-mode rec-btn (transparent box,
     red outline, fixed 32px height) so the same control reads the same
     in both modes. */
  /* Record and its source menu are one control: joined, same height and outline. */
  .rec-split {
    display: flex;
    align-items: stretch;
    flex: 0 0 auto;
  }
  .rec-split:has(:global(.rec-source)) .vj-rec-btn {
    border-top-right-radius: 0;
    border-bottom-right-radius: 0;
  }
  .rec-split :global(.rec-source) {
    align-self: stretch;
  }
  .rec-split :global(.rec-source-toggle) {
    width: 24px;
    height: 100%;
    border-color: rgba(255, 68, 56, 0.4);
  }
  .vj-rec-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    width: var(--vj-icon-btn);
    height: var(--vj-control-h);
    padding: 0;
    background: transparent;
    border: 1px solid rgba(255, 68, 56, 0.4);
    border-radius: var(--ga-r-hard, 5px);
    color: var(--ga-rec, #ff4438);
    font-size: var(--vj-header-font);
    font-weight: 700;
    cursor: pointer;
    transition: background 0.15s, border-color 0.15s;
    white-space: nowrap;
  }

  .vj-rec-btn:hover {
    background: rgba(255, 68, 56, 0.12);
    border-color: rgba(255, 68, 56, 0.6);
    color: var(--ga-rec, #ff3b30);
  }

  .vj-stop-rec-btn {
    background: #ff4444;
    border: none;
    color: #fff;
    height: var(--vj-control-h);
    padding: 0 var(--vj-file-pad-x);
    border-radius: 4px;
    font-size: var(--vj-header-font);
    font-weight: 600;
    cursor: pointer;
  }

  .vj-stop-rec-btn:hover {
    background: #ff6666;
  }

  .vj-recording-indicator {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .vj-rec-dot {
    width: 8px;
    height: 8px;
    background: #ff4444;
    border-radius: 50%;
    animation: vj-rec-blink 1s infinite;
  }

  @keyframes vj-rec-blink {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.3; }
  }

  .vj-rec-time {
    font-size: var(--vj-header-font);
    font-weight: 600;
    color: #ff4444;
    font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace);
  }

  /* Compact square icon button — same footprint as mapping-mode's
     settings/3D buttons (32×32). No padding around the SVG so the
     icons crowd into a tidy grid. */
  /* Labelled variant — matches mapping mode's "Stage Sim" chip. */
  .minimize-btn.stage-sim-btn {
    width: auto;
    padding: 0 10px;
    gap: 7px;
    font-size: var(--vj-header-font);
    font-weight: 600;
    white-space: nowrap;
  }
  /* Live while the output is fullscreen on a projector. */
  .output-send-btn.active {
    color: var(--ga-live, #46d18a);
    border-color: color-mix(in srgb, var(--ga-live, #46d18a) 60%, transparent);
    background: color-mix(in srgb, var(--ga-live, #46d18a) 14%, transparent);
  }

  .minimize-btn {
    width: var(--vj-icon-btn);
    height: var(--vj-control-h);
    padding: 0;
    background: var(--ga-card, #16140f);
    border: 1px solid var(--ga-line-2);
    color: var(--ga-ink-0);
    border-radius: var(--ga-r-hard, 5px);
    cursor: pointer;
    transition: background 0.15s, border-color 0.15s, color 0.15s;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 auto;
  }

  .minimize-btn:hover {
    border-color: var(--ga-line-3);
    color: var(--ga-ink-0);
  }
  .minimize-btn.active {
    background: var(--ga-selection-bg);
    border-color: var(--ga-selection-line);
    color: var(--ga-selection-ink);
  }

  .vj-header :is(button, select) {
    font-size: var(--vj-header-font);
  }
  .vj-header :is(.master-label, .header-quant-label) {
    font-size: var(--vj-label-font);
  }
  .vj-header :is(.master-value, .header-quant-select, .header-quant-pending) {
    font-size: calc(var(--vj-header-font) - 1px);
  }
  .vj-looks-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .vj-header .ga-segmented {
    height: var(--vj-control-h);
  }
  .vj-header .ga-segmented > button {
    font-size: var(--vj-header-font);
    padding: 0 var(--vj-stage-pad-x);
  }
  /* A hairline between groups, as in the mapping toolbar. */
  .vj-divider {
    flex: 0 0 auto;
    width: 1px;
    height: 18px;
    margin: 0 4px;
    background: var(--ga-line-2);
  }

  @media (min-width: 1800px) {
    .vj-overlay {
      --vj-header-h: 48px;
      --vj-header-pad-x: 12px;
      --vj-header-gap: 6px;
      --vj-half-gap: 5px;
      --vj-meter-gap: 8px;
      --vj-control-h: 30px;
      --vj-icon-btn: 30px;
      --vj-header-font: 13px;
      --vj-label-font: 11px;
      --vj-stage-pad-x: 14px;
      --vj-file-pad-x: 12px;
      --vj-master-slider-w: 72px;
      --vj-logo-h: 26px;
      --vj-macro-slot: 46px;
      --vj-macro-knob: 28px;
      --vj-macro-bank-w: 384px;
      --vj-macro-gap: 1px;
      --vj-macro-name-font: 9px;
      --vj-snap-font: 13px;
      --vj-snap-pad-x: 10px;
      --vj-aip-chevron-w: 16px;
      --vj-amp-bar-w: 5px;
      --vj-amp-bar-gap: 3px;
    }
  }

  /* Before anything is squeezed: Preview, Stage Sim and Stage Edit show their icons alone (tooltips name them). */
  @media (max-width: 2040px) {
    .vj-header .hdr-lbl,
    .vj-header :global(.pm-btn .lbl) { display: none; }
  }
  /* Next, the master level keeps its mute and number and drops the slider. */
  @media (max-width: 1720px) {
    .vj-header :global(.master-slider) { display: none; }
  }

  @media (max-width: 1500px) {
    .vj-overlay {
      --vj-header-h: 48px;
      --vj-header-pad-x: 8px;
      --vj-header-gap: 5px;
      --vj-half-gap: 3px;
      --vj-meter-gap: 4px;
      --vj-right-gap: 3px;
      --vj-control-h: 28px;
      --vj-icon-btn: 28px;
      --vj-header-font: 12px;
      --vj-label-font: 10px;
      --vj-stage-pad-x: 9px;
      --vj-file-pad-x: 8px;
      --vj-master-slider-w: 44px;
      --vj-logo-h: 24px;
      --vj-macro-slot: 40px;
      --vj-macro-knob: 24px;
      --vj-macro-bank-w: 336px;
      --vj-macro-gap: 0px;
      --vj-macro-name-font: 9px;
      --vj-snap-font: 11px;
      --vj-snap-pad-x: 8px;
      --vj-aip-chevron-w: 13px;
      --vj-amp-bar-w: 4px;
      --vj-amp-bar-gap: 2px;
    }

    .master-value {
      min-width: 28px;
    }

    .header-quant-label {
      display: none;
    }

  }

  @media (max-width: 1280px) {
    .vj-overlay {
      --vj-header-pad-x: 7px;
      --vj-header-gap: 4px;
      --vj-meter-gap: 3px;
      --vj-right-gap: 2px;
      --vj-stage-pad-x: 7px;
      --vj-file-pad-x: 6px;
      --vj-master-slider-w: 40px;
      --vj-macro-slot: 38px;
      --vj-macro-bank-w: 320px;
      --vj-aip-chevron-w: 12px;
      --vj-amp-bar-w: 3px;
    }
  }

  /* Narrow: the macro bank drops to a second row spanning both columns.
     Below ~1400 px the logo, File, master and the MIX/STAGE/MAP toggle no
     longer fit beside a centred bank (the toggle went under the knobs). */
  @media (max-width: 1400px) {
    .vj-header {
      grid-template-columns: 1fr auto;
      row-gap: 3px;
      min-height: calc(var(--vj-header-h) + 38px);
    }

    .header-macros {
      grid-column: 1 / -1;
      grid-row: 2;
      width: 100%;
      max-width: none;
      justify-self: center;
    }
  }

  /* Main Layout */
  .vj-main {
    --vj-effects-center-offset: 236px;
    --vj-media-tray-center-offset: 348px;
    flex: 1;
    display: flex;
    flex-direction: column;
    position: relative;
    padding-right: 348px;
    overflow: hidden;
  }

  .vj-main.tray-collapsed {
    --vj-media-tray-center-offset: 0px;
    padding-right: 0;
  }

  /* Preview Section - 3 columns: effects | preview | shader params */
  .vj-preview-section {
    flex-shrink: 0;
    display: flex;
    align-items: stretch;
    padding: 8px;
    background: var(--ga-void, #0a0908);
    gap: 8px;
    min-height: 150px;
  }
  .vj-preview-section.reversed { flex-direction: row-reverse; }

  /* Resize handle between preview and grid */
  .preview-resize-handle {
    flex-shrink: 0;
    height: 6px;
    background: var(--ga-bar, #100f0d);
    border-top: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-bottom: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    cursor: ns-resize;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: background 0.15s;
  }

  .preview-resize-handle:hover,
  .preview-resize-handle:active {
    background: var(--ga-sub, #1e1b16);
  }

  .resize-grip {
    width: 40px;
    height: 2px;
    background: var(--ga-line-3, rgba(245, 236, 222, 0.24));
    border-radius: 1px;
  }

  .preview-resize-handle:hover .resize-grip {
    background: var(--ga-ink-2, #89857e);
  }

  /* LEFT: Effects Panel */
  .effects-panel-vj {
    width: 270px;
    flex-shrink: 0;
    background: var(--ga-panel, #100f0d);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: 6px;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  /* Comp / Layer / Clip / Stage: a segmented track across the panel top. */
  .effects-tabs {
    display: flex;
    gap: 2px;
    padding: 4px;
    background: var(--ga-bar, #100f0d);
    border-bottom: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
  }

  .fx-tab {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    height: var(--ga-control-h, 26px);
    padding: 0 6px;
    background: transparent;
    border: 1px solid transparent;
    border-radius: calc(var(--ga-r-hard, 5px) - 1px);
    color: var(--ga-ink-1, #ada9a2);
    font-family: inherit;
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
    letter-spacing: 0;
    text-transform: none;
    cursor: pointer;
    transition: background 0.15s, color 0.15s, border-color 0.15s;
  }

  .fx-tab:hover:not(.active) {
    color: var(--ga-ink-0, #f2ede4);
    background: rgba(255, 255, 255, 0.05);
  }

  .fx-tab.active {
    color: var(--ga-selection-ink, #e0e8ff);
    border-color: var(--ga-selection-line, #5278ff);
    background: var(--ga-selection-bg, #1f3170);
  }

  .fx-tab svg {
    width: 13px;
    height: 13px;
    flex: 0 0 auto;
  }

  .effects-panel-content {
    flex: 1;
    overflow-y: auto;
    padding: 12px;
  }

  .effects-panel-content::-webkit-scrollbar { width: 4px; }
  .effects-panel-content::-webkit-scrollbar-thumb { background: var(--ga-line-2, rgba(245, 236, 222, 0.13)); border-radius: 2px; }

  .effects-info {
    margin-bottom: 8px;
  }

  /* Eyebrow: LAYER 1 FX, COMPOSITION FX, STAGE FX. */
  .effects-info-label {
    font-size: var(--ga-text-eyebrow, 10px);
    font-weight: 700;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    text-transform: uppercase;
    line-height: 1.2;
    color: var(--ga-ink-2, #89857e);
  }

  .effects-info-hint {
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-2, #89857e);
    margin: 2px 0 0;
  }

  .effects-section {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .effects-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
    color: var(--ga-ink-1, #ada9a2);
  }

  .add-effect-btn {
    height: var(--ga-control-h-sm, 22px);
    background: var(--ga-card, #16140f);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    color: var(--ga-ink-0, #f2ede4);
    padding: 0 10px;
    border-radius: var(--ga-r-hard, 5px);
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
    cursor: pointer;
    transition: border-color 0.15s;
  }
  .add-effect-btn:hover {
    border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24));
  }

  /* Stage Effects tab — its own +Add row with a picker + button.
     Matches the existing effect-row aesthetic (compact, dark, accent
     cyan for stage-FX specifically since they're a different class
     of effect than the layer/clip post-fx). */
  .stage-fx-add {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 8px 0;
    border-bottom: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07));
    margin-bottom: 6px;
  }
  .stage-fx-select {
    flex: 1;
    height: var(--ga-control-h, 26px);
    background: var(--ga-slot, #060504);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    color: var(--ga-ink-0, #f2ede4);
    border-radius: var(--ga-r-hard, 5px);
    padding: 0 8px;
    font-size: var(--ga-text-control, 12px);
  }
  .stage-fx-select:focus {
    border-color: var(--ga-focus, #8aa4ff);
    outline: none;
  }
  .stage-fx-icon {
    color: var(--ga-blue-300);
    margin-right: 4px;
  }

  /* ── Stage Effects: automation transport ── */
  .stage-auto-bar {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 0;
    border-bottom: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07));
    margin-bottom: 4px;
  }
  .stage-auto-play {
    width: 30px; height: var(--ga-control-h, 26px);
    background: var(--ga-card, #16140f);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    color: var(--ga-ink-1, #ada9a2);
    border-radius: var(--ga-r-hard, 5px);
    font-size: var(--ga-text-control, 12px);
    cursor: pointer;
  }
  .stage-auto-play:hover { border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24)); color: var(--ga-ink-0, #f2ede4); }
  .stage-auto-play.playing {
    background: var(--ga-selection-bg, #1f3170);
    color: var(--ga-selection-ink, #e0e8ff);
    border-color: var(--ga-selection-line, #5278ff);
  }
  .stage-auto-mode {
    background: var(--ga-slot, #060504);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    color: var(--ga-ink-0, #f2ede4);
    border-radius: var(--ga-r-hard, 5px);
    padding: 0 6px;
    font-size: var(--ga-text-control, 12px);
    height: var(--ga-control-h, 26px);
  }
  .stage-auto-interval {
    width: 48px;
    box-sizing: border-box;
    background: var(--ga-slot, #060504);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    color: var(--ga-ink-0, #f2ede4);
    border-radius: var(--ga-r-hard, 5px);
    padding: 0 6px;
    font-size: var(--ga-text-control, 12px);
    font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace);
    height: var(--ga-control-h, 26px);
  }
  .stage-auto-unit {
    color: var(--ga-ink-2, #89857e);
    font-size: var(--ga-text-meta, 11px);
  }
  /* ── Stage Effects: live-radio + cycle toggle on each row ── */
  .effect-live-radio {
    width: 22px; height: 22px;
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    background: transparent;
    color: var(--ga-ink-2, #89857e);
    border-radius: 50%;
    cursor: pointer;
    font-size: 13px;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .stage-effect-hold-button {
    position: relative;
    width: 24px; height: 22px;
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

  .effect-live-radio:hover {
    border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24));
    color: var(--ga-ink-0, #f2ede4);
  }
  .effect-live-radio.active {
    color: var(--ga-selection-ink, #e0e8ff);
    border-color: var(--ga-selection-line, #5278ff);
    background: var(--ga-selection-bg, #1f3170);
  }
  .effect-cycle-toggle {
    background: transparent;
    border: 1px solid transparent;
    color: var(--ga-ink-2, #89857e);
    border-radius: 3px;
    cursor: pointer;
    font-size: var(--ga-text-control, 12px);
    padding: 2px 4px;
  }
  .effect-cycle-toggle:hover { color: var(--ga-ink-0, #f2ede4); border-color: var(--ga-line-2, rgba(245, 236, 222, 0.13)); }
  .effect-cycle-toggle.included {
    color: var(--ga-selection-ink, #e0e8ff);
    border-color: var(--ga-selection-line, #5278ff);
  }
  .effect-item.live {
    background: color-mix(in srgb, var(--ga-selection-bg, #1f3170) 35%, var(--ga-card, #16140f));
    border-left: 2px solid var(--ga-selection-line, #5278ff);
  }

  .effects-list {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .effect-item {
    background: var(--ga-card, #16140f);
    border-radius: var(--ga-r-hard, 5px);
    overflow: hidden;
    border: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07));
  }

  .effect-item.native-pending {
    border-color: rgba(255, 170, 64, 0.32);
    background: rgba(255, 170, 64, 0.045);
  }

  .effect-item + .effect-item {
    margin-top: 3px;
  }

  .effect-item.disabled { opacity: 0.4; }

  .effect-header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 10px;
    cursor: pointer;
    transition: background 0.1s;
  }

  .effect-header:hover { background: var(--ga-sub, #1e1b16); }

  .effect-toggle {
    background: none;
    border: none;
    color: var(--ga-selection-line, #5278ff);
    font-size: var(--ga-text-body, 13px);
    cursor: pointer;
    padding: 2px;
    width: 18px;
    text-align: center;
  }

  .effect-toggle:not(.active) { color: var(--ga-ink-2, #89857e); }

  .effect-name {
    flex: 1;
    font-size: var(--ga-text-control, 12px);
    color: var(--ga-ink-0, #f2ede4);
    text-transform: capitalize;
    font-weight: 500;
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

  .effect-expand {
    font-size: 9px;
    color: var(--ga-ink-2, #89857e);
    padding: 2px;
  }

  .effect-delete {
    background: none;
    border: none;
    color: var(--ga-ink-2, #89857e);
    font-size: 16px;
    cursor: pointer;
    padding: 2px;
    opacity: 0;
    transition: opacity 0.1s;
  }

  .effect-header:hover .effect-delete { opacity: 1; }
  .effect-delete:hover { color: var(--ga-rec, #ff3b30); }

  .effect-params {
    padding: 8px 12px 10px;
    background: var(--ga-slot, #060504);
    border-top: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07));
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .param-row {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-1, #ada9a2);
    padding: 6px 0;
  }

  .param-row + .param-row {
    border-top: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07));
  }

  .param-row .param-name,
  .param-row span:first-child {
    width: 56px;
    flex-shrink: 0;
    font-weight: 500;
    color: var(--ga-ink-1, #ada9a2);
  }

  .param-row input[type="range"] {
    flex: 1;
    height: 6px;
    accent-color: var(--ga-selection-line, #5278ff);
    border-radius: 3px;
    cursor: pointer;
  }

  .param-row input[type="range"]::-webkit-slider-thumb {
    width: 14px;
    height: 14px;
  }

  .param-value {
    width: 38px;
    text-align: right;
    color: var(--ga-ink-2, #89857e);
    font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace);
    font-size: var(--ga-text-meta, 11px);
    font-variant-numeric: tabular-nums;
  }

  .no-effects {
    color: var(--ga-ink-1, #ada9a2);
    font-size: var(--ga-text-meta, 11px);
    text-align: center;
    padding: 28px 12px;
    line-height: 1.45;
  }

  .no-params {
    color: var(--ga-ink-2, #89857e);
    font-style: italic;
  }

  /* CENTER: Preview wrapper + 16:9 container */
  .preview-wrapper {
    flex: 1;
    position: relative;
    min-width: 0;
  }

  .preview-container {
    position: absolute;
    top: 50%;
    left: calc(50% + ((var(--vj-media-tray-center-offset) - var(--vj-effects-center-offset)) / 2));
    transform: translate(-50%, -50%);
    /* The output's shape, letterboxed: as wide as fits the height, or as
       tall as fits the width for a wide wall. */
    aspect-ratio: var(--vj-out-aspect, 1.7778);
    width: min(100cqw, calc(100cqh * var(--vj-out-aspect, 1.7778)));
    height: auto;
    max-width: 100%;
    max-height: 100%;
    background: #000;
    border: 2px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: 4px;
    overflow: hidden;
  }

  /* Deck A/B confidence monitors — the layout wrapper is a passthrough
     until split-deck monitoring is active, so the native absolute
     centering above keeps working untouched. */
  .preview-layout {
    position: absolute;
    inset: 0;
    container-type: size;
  }

  /* A/B monitoring: the program stays centred over the decks below (the
     same centre the single preview uses) and the A/B stack sits beside it,
     exactly as tall as the program: two 16:9 monitors and an 8px gap, so
     (program width / 2 − 64/9 px) wide. The program takes the largest
     width that fits the height, the stack's side and the other side; the
     Flux panel fills whatever is left on the effects side. */
  .preview-wrapper.ab-monitoring .preview-layout {
    container-type: size;
    min-width: 0;
    --ab-cx: var(--ab-cx-measured, calc(50cqw + ((var(--vj-media-tray-center-offset) - var(--vj-effects-center-offset)) / 2)));
    /* 178px = the narrowest Flux panel (170) and its gap. */
    --ab-pw: min(calc(100cqh * var(--vj-out-aspect, 1.7778)), calc(100cqw - var(--ab-cx) - 3px), calc((var(--ab-cx) - 178px) * 2));
  }
  .vj-preview-section.reversed .preview-wrapper.ab-monitoring .preview-layout {
    --ab-pw: min(calc(100cqh * var(--vj-out-aspect, 1.7778)), calc(var(--ab-cx) - 3px), calc((100cqw - var(--ab-cx) - 178px) * 2));
  }

  .preview-wrapper.ab-monitoring .program-preview {
    position: absolute;
    top: 50%;
    bottom: auto;
    left: var(--ab-cx);
    transform: translate(-50%, -50%);
    aspect-ratio: var(--vj-out-aspect, 1.7778);
    width: var(--ab-pw);
    height: auto;
    max-width: none;
    max-height: 100%;
  }

  .deck-preview-stack {
    position: absolute;
    top: 50%;
    left: calc(var(--ab-cx) + var(--ab-pw) / 2 + 10px);
    transform: translateY(-50%);
    /* Two monitors and the 8px gap as tall as the program (previewAspect.ts deckMonitorWidth). */
    width: calc(var(--ab-pw) / 2 - 4px * var(--vj-out-aspect, 1.7778));
    min-width: 0;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 8px;
  }
  .vj-preview-section.reversed .deck-preview-stack {
    left: calc(var(--ab-cx) - var(--ab-pw) / 2 - 10px - (var(--ab-pw) / 2 - 4px * var(--vj-out-aspect, 1.7778)));
  }

  .deck-preview-container {
    position: relative;
    aspect-ratio: var(--vj-out-aspect, 1.7778);
    min-height: 0;
    overflow: hidden;
    background: #000;
    border: 1px solid var(--ga-blue-a45);
    border-radius: 3px;
    box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.75);
    transition: border-color 120ms ease, box-shadow 120ms ease;
  }

  .deck-preview-canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
  }

  .deck-preview-container.deck-live {
    border-color: rgba(255, 115, 96, 0.9);
    box-shadow:
      0 0 10px rgba(255, 98, 80, 0.16),
      inset 0 0 0 1px rgba(255, 115, 96, 0.2);
  }

  /* The native presenter shows through this hole — keep the DOM box
     transparent so the Metal view beneath is visible. */
  .deck-monitor-hole {
    background: transparent;
  }

  .deck-preview-label {
    position: absolute;
    top: 5px;
    left: 5px;
    display: flex;
    align-items: center;
    gap: 5px;
    color: var(--ga-ink-1, #ada9a2);
    font-size: var(--ga-text-eyebrow, 10px);
    font-weight: 700;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    text-transform: uppercase;
    pointer-events: none;
  }

  .deck-preview-label strong {
    display: grid;
    place-items: center;
    width: 18px;
    height: 16px;
    color: var(--ga-ink-0, #f2ede4);
    background: rgba(0, 0, 0, 0.72);
    border: 1px solid var(--ga-line-3, rgba(245, 236, 222, 0.24));
    border-radius: 3px;
    letter-spacing: 0;
    line-height: 1;
  }

  /* Full-native: the preview box is a transparent hole in the VJ overlay —
     the Metal underlay shows through wherever the whole DOM stack is
     transparent. Every VJ section paints its own opaque background, so only
     the ancestor chain above the preview box needs clearing; the window's
     opaque backdrop (#05070b) fills the remaining gaps. App.svelte hides the
     editor DOM while VJ mode is open in native so nothing bleeds through. */
  .vj-overlay.native-underlay {
    background: transparent;
  }
  .vj-overlay.stage-edit-hidden { display: none; }
  /* Keep the VJ header clear of the macOS traffic-light strip — the app
     titlebar (30px, z-index 2000) always paints above this overlay. */
  .vj-overlay.mac-titlebar-offset {
    top: 30px;
  }
  /* The full-screen Studio view is fixed to the window, so it needs the
     same clearance or its top bar sits under the titlebar. */
  .vj-overlay.mac-titlebar-offset :global(.studio-view) {
    top: 30px;
  }
  .vj-overlay.native-underlay .vj-preview-section {
    background: transparent;
  }
  .preview-container.native-hole {
    background: transparent;
  }
  .preview-canvas.hidden-for-native {
    display: none;
  }
  .stage-preview-guides { position:absolute; inset:0; width:100%; height:100%; pointer-events:none; overflow:visible; }
  .stage-preview-guides polygon { fill:color-mix(in srgb, var(--ga-blue-600) 7%, transparent); stroke:var(--ga-blue-300); stroke-width:1.2; stroke-dasharray:5 3; vector-effect:non-scaling-stroke; }
  .stage-preview-empty { position:absolute; inset:auto 12px 12px; text-align:center; color:var(--ga-ink-1, #ada9a2); font-size:var(--ga-text-meta, 11px); pointer-events:none; }

  .preview-canvas {
    width: 100%;
    height: 100%;
    object-fit: contain;
    background: #000;
  }

  /* Eyebrow over the picture, on a dark chip so it reads over any frame. */
  .preview-label {
    position: absolute;
    top: 8px;
    left: 8px;
    font-size: var(--ga-text-eyebrow, 10px);
    font-weight: 700;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    text-transform: uppercase;
    line-height: 1.2;
    color: var(--ga-ink-2, #89857e);
    background: rgba(0, 0, 0, 0.6);
    padding: 2px 6px;
    border-radius: 3px;
  }

  /* Sits directly under the OUTPUT PREVIEW label. Amber rather than the
     label's grey because this is reporting something the user probably did
     not mean to leave on — it should read as a notice, not a caption. */
  .output-override-badge {
    position: absolute;
    top: 28px;
    left: 8px;
    font-size: var(--ga-text-meta, 11px);
    font-weight: 600;
    color: #ffb000;
    background: rgba(0, 0, 0, 0.72);
    border: 1px solid rgba(255, 176, 0, 0.45);
    padding: 2px 6px;
    border-radius: 3px;
    pointer-events: auto;
    cursor: help;
    max-width: calc(100% - 16px);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* RIGHT: Shader Params Panel (above media tabs) */
  .right-panel-vj {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    width: 348px;
    display: flex;
    flex-direction: column;
    background: var(--ga-panel, #0b0d11);
    border-left: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    overflow: visible;
    transition: width 0.2s ease;
    z-index: 12;
  }

  .right-panel-vj.collapsed {
    width: 0;
    padding: 0;
    border-left: 0;
    background: transparent;
    pointer-events: none;
  }

  .vj-right-tray-toggle {
    position: absolute;
    top: 12px;
    left: -46px;
    width: 46px;
    height: 64px;
    flex: 0 0 auto;
    background:
      linear-gradient(180deg, rgba(16, 38, 18, 0.98), rgba(5, 15, 8, 0.98));
    border: 1px solid rgba(57, 255, 20, 0.55);
    border-right: 0;
    border-radius: 8px 0 0 8px;
    color: #39ff14;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    box-shadow:
      0 0 18px rgba(57, 255, 20, 0.26),
      inset 0 1px 0 rgba(183, 255, 170, 0.28),
      inset -1px 0 0 rgba(57, 255, 20, 0.20);
    pointer-events: auto;
    z-index: 2;
  }

  .vj-right-tray-toggle:hover {
    color: #b7ffaa;
    border-color: rgba(57, 255, 20, 0.85);
    background:
      linear-gradient(180deg, rgba(26, 58, 25, 0.98), rgba(7, 23, 10, 0.98));
    box-shadow:
      0 0 24px rgba(57, 255, 20, 0.42),
      inset 0 1px 0 rgba(214, 255, 206, 0.34),
      inset -1px 0 0 rgba(57, 255, 20, 0.30);
  }

  .media-tray-glyph {
    width: 25px;
    height: 25px;
    overflow: visible;
    filter: drop-shadow(0 0 5px rgba(57, 255, 20, 0.65));
  }

  .media-tray-glyph .ghost-body {
    stroke: currentColor;
    stroke-width: 1.8;
    fill: rgba(57, 255, 20, 0.08);
  }

  .media-tray-glyph .ghost-mouth {
    stroke: currentColor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .media-tray-glyph .ghost-eye {
    fill: currentColor;
    opacity: 0.95;
  }

  .media-tray-tab-label {
    font-size: 9px;
    font-weight: 700;
    line-height: 1;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: currentColor;
    text-shadow: 0 0 7px rgba(57, 255, 20, 0.72);
  }

  .vj-right-tray-content {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px;
    overflow: hidden;
  }

  .vj-clip-controls-stack {
    flex: 0 0 auto;
    max-height: 45%;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
    overflow: auto;
  }

  .vj-shared-media-host {
    flex: 1;
    min-height: 0;
    display: flex;
    overflow: hidden;
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: 6px;
    background: var(--ga-panel, #0b0d11);
  }

  .vj-shared-media-host :global(.media-tray.embedded) {
    flex: 1;
    width: 100%;
    height: 100%;
    min-height: 0;
    overflow: hidden;
  }

  .shader-params-panel {
    background: var(--ga-panel, #100f0d);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: 6px;
    display: flex;
    flex-direction: column;
    flex: 1;
    overflow: hidden;
  }

  .shader-params-panel-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    min-height: 32px;
    box-sizing: border-box;
    padding: 0 6px 0 10px;
    background: var(--ga-bar, #100f0d);
    border-bottom: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    flex-shrink: 0;
  }

  /* The clip's name, as the panel's eyebrow. */
  .shader-params-overlay-title {
    min-width: 0;
    font-size: var(--ga-text-eyebrow, 10px);
    font-weight: 700;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    text-transform: uppercase;
    color: var(--ga-ink-2, #89857e);
    display: flex;
    align-items: center;
    gap: 6px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .shader-params-layer-badge {
    font-size: var(--ga-text-micro, 9px);
    padding: 1px 4px;
    background: var(--ga-sub, #1e1b16);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: 3px;
    color: var(--ga-ink-1, #ada9a2);
    font-weight: 700;
    letter-spacing: 0;
  }

  .js-animation-badge {
    background: rgba(92, 225, 230, 0.14);
    border-color: rgba(92, 225, 230, 0.42);
    color: #5ce1e6;
  }

  .js-color-param {
    display: flex;
    align-items: center;
    gap: 8px;
    color: var(--ga-ink-2, #89857e);
    font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace);
    font-size: var(--ga-text-meta, 11px);
    font-variant-numeric: tabular-nums;
  }

  .js-color-param input {
    width: 42px;
    height: 24px;
    padding: 2px;
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: 3px;
    background: var(--ga-slot, #060504);
    cursor: pointer;
  }

  .js-text-param,
  .js-select-param {
    width: 100%;
    box-sizing: border-box;
    height: var(--ga-control-h, 26px);
    padding: 0 8px;
    background: var(--ga-slot, #060504);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    color: var(--ga-ink-0, #f2ede4);
    font-size: var(--ga-text-control, 12px);
  }
  .js-text-param:focus,
  .js-select-param:focus { outline: none; border-color: var(--ga-focus, #8aa4ff); }
  .js-no-params {
    padding: 14px 10px;
    color: var(--ga-ink-2, #89857e);
    font-size: var(--ga-text-meta, 11px);
    text-align: center;
  }

  .shader-params-close {
    background: none;
    border: none;
    color: var(--ga-ink-2, #89857e);
    font-size: 16px;
    cursor: pointer;
    padding: 0 2px;
    line-height: 1;
  }

  .shader-params-close:hover {
    color: var(--ga-rec, #ff3b30);
  }

  /* ↺ Reset-all-params button, to the left of the close ×. */
  .shader-params-reset {
    background: none;
    border: none;
    color: var(--ga-ink-2, #89857e);
    font-size: var(--ga-text-title, 14px);
    cursor: pointer;
    padding: 0 6px;
    line-height: 1;
    margin-left: auto;
    margin-right: 2px;
  }
  .shader-params-reset:hover {
    color: var(--ga-ink-0, #f2ede4);
  }

  .shader-params-panel-list {
    overflow-y: auto;
    padding: 6px 8px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    flex: 1;
  }

  .shader-params-panel-list::-webkit-scrollbar { width: 4px; }
  .shader-params-panel-list::-webkit-scrollbar-thumb { background: var(--ga-line-2, rgba(245, 236, 222, 0.13)); border-radius: 2px; }

  /* Bottom Section: Grid + Media Tray */
  .vj-bottom {
    position: relative;
    flex: 1;
    display: flex;
    overflow: hidden;
    min-height: 200px;
  }

  /* The deck bars (blocks row and this dock) use the top bar's control
     size, so their own chips match the tempo widgets that sit in them:
     30px, 13px, 600. Compact controls wrap as groups on narrow decks;
     popovers stay unclipped. */
  .vj-dock {
    flex-wrap: wrap;
    white-space: nowrap;
    --vj-header-font: var(--ga-text-body, 13px);
    --vj-control-h: var(--ga-bar-control-h, 30px);
    --vj-meter-gap: 4px;
    --vj-right-gap: 4px;
    margin-bottom: 8px;
    border-radius: var(--ga-r-soft, 8px);
    display: flex;
    align-items: center;
    justify-content: flex-start;
    gap: 8px;
    flex: 0 0 auto;
    box-sizing: border-box;
    padding: 6px 8px;
    background: var(--ga-bar, #100f0d);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    /* Popovers open upward out of this bar, so it can't clip them. */
    overflow: visible;
    position: relative;
    z-index: 15;
  }
  .vj-dock-group {
    flex: 1 1 auto;
    flex-wrap: wrap;
    display: flex;
    align-items: center;
    gap: var(--vj-meter-gap);
    min-width: 0;
  }
  .vj-dock-tools {
    flex-wrap: nowrap;
    --vj-header-font: var(--ga-text-body, 13px);
    --vj-control-h: var(--ga-bar-control-h, 30px);
    margin-left: auto;
    gap: var(--ga-bar-gap, 6px);
    flex: 0 0 auto;
  }
  /* Quantize: label and field in one chip, like Nudge beside it. */
  .dock-quant {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    box-sizing: border-box;
    padding: 0 3px 0 10px;
    background: var(--ga-card, #16140f);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    height: var(--vj-control-h);
  }
  .dock-quant:hover { border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24)); }
  .dock-ableton {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    box-sizing: border-box;
    height: var(--vj-control-h);
    padding: 0 12px;
    background: var(--ga-card, #16140f);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    color: var(--ga-ink-1, #ada9a2);
    font-family: inherit;
    font-size: var(--vj-header-font);
    font-weight: var(--ga-weight-control, 600);
    letter-spacing: 0;
    cursor: pointer;
  }
  .dock-ableton:hover { color: var(--ga-ink-0, #f2ede4); border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24)); }
  .dock-ableton:focus-visible { outline: 2px solid var(--ga-focus, #8aa4ff); outline-offset: 1px; }
  .dock-ableton-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--ga-ink-3, #39342c); }
  .dock-ableton.connected .dock-ableton-dot { background: var(--ga-live, #46d18a); }
  .dock-quant-label {
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
    color: var(--ga-ink-2, #89857e);
  }
  .dock-quant-select {
    height: calc(var(--vj-control-h) - 8px);
    box-sizing: border-box;
    background: var(--ga-slot, #060504);
    color: var(--ga-ink-0, #f2ede4);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    font-family: inherit;
    font-size: var(--vj-header-font);
    font-weight: var(--ga-weight-control, 600);
    padding: 0 6px;
    cursor: pointer;
  }
  .dock-quant-select:focus-visible { outline: 2px solid var(--ga-focus, #8aa4ff); outline-offset: 1px; }
  /* Labelled toolbar buttons: icon + word, sized like the other chips. */
  .dock-labelled-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    width: auto;
    height: var(--vj-control-h);
    padding: 0 12px;
    font-size: var(--vj-header-font);
    font-weight: var(--ga-weight-control, 600);
    letter-spacing: 0;
    white-space: nowrap;
  }
  .dock-quant-pending {
    position: absolute;
    top: -6px;
    right: -6px;
    min-width: 16px;
    height: 16px;
    padding: 0 4px;
    border-radius: 8px;
    background: #ffd166;
    color: #1a1406;
    font-size: 10px;
    font-weight: 700;
    line-height: 16px;
    text-align: center;
    pointer-events: none;
  }
  .vj-dock :global(.amp-strip),
  .vj-dock :global(.audio-input-picker) {
    gap: var(--vj-meter-gap);
  }
  .vj-dock :global(.amp-bandstrip) {
    gap: var(--vj-amp-bar-gap);
  }

  /* ── Deck bar fills its row ──
     Every control takes a share of the width in proportion to how much it
     holds, never less than its content. The buttons inside stop growing at
     a sensible width and sit centred in their share. On a narrow deck the
     bar wraps control by control, and each line fills the same way. Scoped to this bar: the same components
     sit at their natural size in mapping mode and Performer. */
  .vj-dock {
    gap: 6px 8px;
    justify-content: space-between;
  }
  .vj-dock > .grid-dimension-controls { flex: 1.4 1 auto; }
  .vj-dock .dim-group { flex: 1 1 0; justify-content: space-between; }
  .vj-dock .dim-group .dim-value { flex: 1 1 auto; }
  .vj-dock .dim-group .dim-btn { width: 28px; flex: 0 0 auto; }
  .vj-dock > :global(.groups) { flex: 0.7 1 auto; }
  .vj-dock > :global(.groups) > :global(.groups-trigger) { width: 100%; height: var(--vj-control-h); display: inline-flex; align-items: center; justify-content: center; }
  /* The group's controls wrap one by one with the rest of the bar, so a
     narrow deck fills every line rather than leaving a gap at the end of
     the first. */
  .vj-dock > .vj-dock-group { display: contents; }
  .vj-dock > .vj-dock-group > :global(*) { flex: 1 1 auto; }
  .vj-dock > .vj-dock-group :global(button),
  .vj-dock > .vj-dock-group :global(label) { justify-content: center; }

  /* Meter + tap tempo: the widest group. */
  .vj-dock > .vj-dock-group > :global(.amp-strip) { flex-grow: 4; }
  .vj-dock > .vj-dock-group :global(.amp-fft-btn) { flex: 1 1 auto; max-width: 200px; }
  .vj-dock > .vj-dock-group :global(.bpm-tap-widget) { flex: 3 1 auto; }
  .vj-dock > .vj-dock-group :global(.bpm-tap-btn) { flex: 1 1 auto; max-width: 90px; }
  .vj-dock > .vj-dock-group :global(.bpm-readout) { flex: 1.2 1 auto; max-width: 120px; }
  .vj-dock > .vj-dock-group :global(.bpm-auto-btn) { flex: 2 1 auto; max-width: 190px; }

  /* Nudge and resync. */
  .vj-dock > .vj-dock-group > :global(.tempo-controls) { flex-grow: 1.6; }
  .vj-dock > .vj-dock-group :global(.nudge-group) { flex: 2 1 auto; }
  .vj-dock > .vj-dock-group :global(.nudge-group button) { flex: 1 1 auto; }
  .vj-dock > .vj-dock-group :global(.tempo-controls > button) { flex: 1 1 auto; }

  /* Audio in and out. */
  .vj-dock > .vj-dock-group > :global(.audio-input-picker) { flex-grow: 0.8; }
  .vj-dock > .vj-dock-group :global(.aip-mic-group) { flex: 2 1 auto; }
  .vj-dock > .vj-dock-group :global(.aip-mic-main) { flex: 1 1 auto; }
  .vj-dock > .vj-dock-group :global(.audio-input-picker > .aip-btn) { flex: 1 1 auto; }
  .vj-dock > .vj-dock-group > :global(.audio-output) { flex-grow: 1.2; }
  .vj-dock > .vj-dock-group :global(.audio-output > .output-button) { width: 100%; }

  /* Launch quantize and the Ableton tray. */
  .vj-dock > .vj-dock-group > .dock-quant { flex-grow: 1.1; justify-content: center; gap: 10px; }
  .vj-dock > .vj-dock-group > .dock-quant .dock-quant-select { flex: 1 1 auto; max-width: 90px; text-align: center; }
  .vj-dock > .vj-dock-group > .dock-ableton { flex-grow: 1.1; justify-content: center; }
  /* Media tray stays right; only the grid internals flip */

  /* Layer select icon */
  /* Layer select: the same 20px strip button as lock / A / settings. */
  .layer-select-icon {
    width: 20px;
    height: 20px;
    background: var(--ga-card, #16140f);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: 3px;
    color: var(--ga-ink-1, #ada9a2);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    transition: background 0.15s, color 0.15s, border-color 0.15s;
    flex-shrink: 0;
  }

  .layer-select-icon:hover {
    border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24));
    color: var(--ga-ink-0, #f2ede4);
  }

  .layer-select-icon.selected {
    background: var(--ga-selection-bg, #1f3170);
    border-color: var(--ga-selection-line, #5278ff);
    color: var(--ga-selection-ink, #e0e8ff);
  }

  /* Grid Section */
  .grid-section {
    flex: 1;
    display: flex;
    flex-direction: column;
    /* The block tabs and deck toolbar stay put; only the deck scrolls. */
    overflow: hidden;
    min-height: 0;
    background: var(--ga-void, #0a0908);
    padding: 12px;
    --vj-deck-bg: var(--ga-void, #0a0908);
  }

  .deck-scroll {
    flex: 1;
    min-height: 0;
    overflow: auto;
  }
  /* Rows span every column so the pinned controls hold for the whole
     sideways scroll. */
  .deck-scroll .column-headers,
  .deck-scroll .layer-row {
    width: max-content;
    min-width: 100%;
  }
  /* One shared base width keeps the column buttons lined up with the
     cells whether the columns fit or overflow. */
  .deck-scroll .column-trigger,
  .deck-scroll .clip-cell {
    flex: 1 1 76px;
    width: 76px;
  }

  /* Layer preview + controls stay pinned while columns scroll sideways and
     travel with their row on a vertical scroll. */
  .layer-row .layer-live-preview,
  .live-preview-header {
    position: sticky;
    left: 0;
    z-index: 4;
  }
  .layer-controls,
  .layer-controls-header {
    position: sticky;
    left: 60px;
    z-index: 4;
  }
  .live-preview-header,
  .layer-controls-header {
    background: var(--vj-deck-bg);
  }
  .live-preview-header,
  .layer-controls-header {
    box-shadow: 0 0 0 4px var(--vj-deck-bg), -12px 0 0 4px var(--vj-deck-bg);
  }
  /* Full-height backing behind the pinned preview so cells never show
     through under the thumbnail or in the gap beside the controls. */
  .layer-row::before {
    content: '';
    position: sticky;
    left: 0;
    z-index: 3;
    flex: 0 0 60px;
    margin-right: -64px;
    background: var(--vj-deck-bg);
    box-shadow: -12px 0 0 var(--vj-deck-bg);
  }
  .grid-section.reversed .layer-row::before {
    left: auto;
    right: 0;
    margin-right: 0;
    margin-left: -64px;
    box-shadow: 12px 0 0 var(--vj-deck-bg);
  }
  .grid-section.reversed .layer-live-preview,
  .grid-section.reversed .live-preview-header {
    left: auto;
    right: 0;
  }
  .grid-section.reversed .layer-controls,
  .grid-section.reversed .layer-controls-header {
    left: auto;
    right: 60px;
  }

  .column-headers {
    display: flex;
    gap: 4px;
    margin-bottom: 8px;
    position: sticky;
    top: 0;
    background: var(--vj-deck-bg, #0a0908);
    z-index: 10;
    padding-bottom: 8px;
    min-width: 100%;
    width: 100%;
    box-sizing: border-box;
  }

  .layer-controls-header {
    width: 150px;
    flex-shrink: 0;
    box-sizing: border-box;
  }

  .column-trigger {
    flex: 1 1 0;
    min-width: 76px;
    box-sizing: border-box;
    height: var(--ga-control-h, 26px);
    background: var(--ga-card, #16140f);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    color: var(--ga-ink-1, #ada9a2);
    font-family: inherit;
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
    font-variant-numeric: tabular-nums;
    cursor: pointer;
    transition: background 0.1s, border-color 0.1s, color 0.1s;
  }

  .column-trigger:hover {
    background: var(--ga-sub, #1e1b16);
    border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24));
    color: var(--ga-ink-0, #f2ede4);
  }

  .layer-row {
    display: flex;
    gap: 4px;
    margin-bottom: 4px;
    min-width: 100%;
    width: 100%;
    box-sizing: border-box;
  }

  /* Reversed layout: controls on right, clips flow left-to-right */
  .grid-section.reversed .column-headers { flex-direction: row-reverse; }
  .grid-section.reversed .layer-row { flex-direction: row-reverse; }

  .layer-row.selected .layer-controls {
    border-color: var(--ga-selection-line, #5278ff);
  }

  .layer-controls {
    width: 150px;
    flex-shrink: 0;
    box-sizing: border-box;
    background: var(--ga-card, #16140f);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    cursor: pointer;
    transition: border-color 0.15s;
  }

  .layer-controls:hover {
    border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24));
  }

  .layer-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .layer-num {
    font-size: var(--ga-text-title, 14px);
    font-weight: var(--ga-weight-title, 650);
    font-variant-numeric: tabular-nums;
    color: var(--ga-ink-1, #ada9a2);
  }
  .layer-row.selected .layer-num { color: var(--ga-ink-0, #f2ede4); }

  .layer-buttons {
    display: flex;
    gap: 2px;
  }

  /* S / M / stop: the same 20px strip button as lock / A / settings.
     Solo amber and mute red keep their mixer meaning. */
  .layer-btn {
    width: 20px;
    height: 20px;
    padding: 0;
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: 3px;
    background: var(--ga-card, #16140f);
    color: var(--ga-ink-2, #89857e);
    font-family: inherit;
    font-size: var(--ga-text-eyebrow, 10px);
    font-weight: 700;
    line-height: 1;
    cursor: pointer;
    transition: background 0.1s, color 0.1s, border-color 0.1s;
  }

  .layer-btn:hover:not(:disabled) {
    border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24));
  }

  .layer-btn.solo:hover {
    color: #FFD54F;
  }

  .layer-btn.solo.active {
    background: #FFD54F;
    border-color: #FFD54F;
    color: #000;
  }

  .layer-btn.mute:hover {
    color: var(--ga-rec, #ff3b30);
  }

  .layer-btn.mute.active {
    background: var(--ga-rec, #ff3b30);
    border-color: var(--ga-rec, #ff3b30);
    color: #fff;
  }

  .layer-btn.stop:hover:not(:disabled) {
    background: var(--ga-rec, #ff3b30);
    border-color: var(--ga-rec, #ff3b30);
    color: #fff;
  }

  .layer-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }

  .opacity-slider {
    width: 100%;
    height: 18px;
    accent-color: var(--ga-selection-line, #5278ff);
    cursor: pointer;
    -webkit-appearance: none;
    appearance: none;
    background: transparent;
    outline: none;
    margin: 0;
    padding: 0;
  }

  .opacity-slider::-webkit-slider-runnable-track {
    width: 100%;
    height: 8px;
    background: var(--ga-slot, #060504);
    border-radius: 4px;
    cursor: pointer;
  }

  .opacity-slider::-webkit-slider-thumb {
    -webkit-appearance: none;
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background: var(--ga-selection-line, #5278ff);
    cursor: pointer;
    border: 2px solid var(--ga-slot, #060504);
    margin-top: -5px;
  }

  .opacity-slider::-webkit-slider-thumb:hover {
    background: var(--ga-selection-ink, #e0e8ff);
  }

  .layer-bottom-row { display: flex; align-items: center; gap: 4px; min-width: 0; }

  .blend-select {
    flex: 1 1 0;
    min-width: 0;
    width: 0;
    height: 20px;
    background-color: var(--ga-slot, #060504);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    color: var(--ga-ink-1, #ada9a2);
    padding: 0 4px;
    border-radius: 3px;
    font-family: inherit;
    font-size: var(--ga-text-meta, 11px);
    font-weight: 500;
    cursor: pointer;
  }
  .blend-select:hover { border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24)); color: var(--ga-ink-0, #f2ede4); }

  /* Clip Cells: sunken pads. A playing clip is lit in full ink. */
  .clip-cell {
    flex: 1 1 0;
    align-self: flex-start;
    aspect-ratio: 16 / 9;
    min-width: 76px;
    min-height: 60px;
    box-sizing: border-box;
    background: var(--ga-slot, #060504);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    overflow: hidden;
    cursor: pointer;
    transition: border-color 0.1s, box-shadow 0.1s, background 0.1s;
    position: relative;
    contain: layout paint;
  }

  .clip-cell:hover {
    border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24));
  }

  .clip-cell.has-clip:hover {
    border-color: var(--ga-ink-2, #89857e);
  }

  .clip-cell:focus-visible {
    outline: 2px solid var(--ga-focus, #8aa4ff);
    outline-offset: 1px;
  }

  .clip-cell.active {
    border-color: var(--ga-ink-0, #f2ede4);
    box-shadow: 0 0 0 1px var(--ga-ink-0, #f2ede4), 0 0 12px color-mix(in srgb, var(--ga-ink-0, #f2ede4) 30%, transparent);
  }

  /* Queued (waiting to fire on the next quantize boundary). Pulses the
     border so the user can see exactly which clips are armed without
     having to read the queue counter in the header. */
  .column-trigger.queued,
  .clip-cell.queued {
    border-color: #f97316;
    animation: cellQueuedPulse 0.7s ease-in-out infinite;
  }
  .clip-cell.queued.active {
    /* If the queued clip happens to be the currently-playing one,
       blend the two glows so it reads as "armed to re-trigger". */
    box-shadow: 0 0 14px rgba(249, 115, 22, 0.55), 0 0 12px color-mix(in srgb, var(--ga-ink-0, #f2ede4) 30%, transparent);
  }
  @keyframes cellQueuedPulse {
    0%, 100% { box-shadow: 0 0 6px rgba(249, 115, 22, 0.45); }
    50%      { box-shadow: 0 0 18px rgba(249, 115, 22, 0.85); }
  }

  .clip-cell.dragover {
    border-color: var(--ga-selection-line, #5278ff);
    background: color-mix(in srgb, var(--ga-selection-bg, #1f3170) 60%, transparent);
  }

  /* Wrong-mode cells: preset clips while in MIX/STAGE, or non-preset
     clips while in MAP. Still draggable (move/swap) and right-clickable
     (delete) — the onclick handler is short-circuited at the binding
     site. Visual cue is a heavy dim + a slash icon overlay so the user
     immediately reads "this clip can't fire in this mode" without
     reading any tooltip. Hover still subtly brightens so a quick scrub
     across the grid reveals what's there. */
  .clip-cell.wrong-mode {
    cursor: not-allowed;
  }
  .clip-cell.wrong-mode .clip-content {
    opacity: 0.28;
    filter: grayscale(0.65);
    transition: opacity 0.15s, filter 0.15s;
  }
  .clip-cell.wrong-mode:hover .clip-content {
    opacity: 0.45;
    filter: grayscale(0.35);
  }
  .clip-cell.wrong-mode::after {
    content: '';
    position: absolute;
    inset: 0;
    pointer-events: none;
    background:
      repeating-linear-gradient(
        135deg,
        rgba(0, 0, 0, 0.0) 0px,
        rgba(0, 0, 0, 0.0) 6px,
        rgba(255, 255, 255, 0.04) 6px,
        rgba(255, 255, 255, 0.04) 7px
      );
    border-radius: inherit;
  }
  /* Suppress the active-glow on wrong-mode cells so the user doesn't
     read a dimmed-yellow cell as "currently firing" — the cell is
     dim and inert. Active highlight returns automatically when the
     mode matches again. */
  .clip-cell.wrong-mode.active {
    box-shadow: none;
    border-color: var(--ga-line-2, rgba(245, 236, 222, 0.13));
  }

  .clip-content {
    width: 100%;
    height: 100%;
    position: relative;
    min-width: 0;
    overflow: hidden;
  }
  /* Music motion on: an even ring in the icon blue, all the way round. */
  .clip-content.mm-on::after {
    content: '';
    position: absolute;
    inset: 2px;
    border: 2px solid var(--ga-icon, #5278ff);
    border-radius: var(--ga-r-hard, 3px);
    pointer-events: none;
  }

  .clip-thumb {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
    min-width: 0;
    max-width: 100%;
    pointer-events: none;
  }

  .clip-placeholder {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 12px;
    font-weight: 700;
    min-width: 0;
  }

  .clip-placeholder.shader {
    background: linear-gradient(135deg, #3a2a4a, var(--ga-blue-mute-800));
    color: #a080c0;
  }

  .clip-placeholder.video {
    background: linear-gradient(135deg, var(--ga-blue-mute-800), var(--ga-blue-mute-800));
    color: var(--ga-blue-mute-300);
  }

  .clip-placeholder.image {
    background: linear-gradient(135deg, #3a4a2a, #2a3a2a);
    color: #a0c080;
  }

  .clip-placeholder.spout {
    background: linear-gradient(135deg, #4a3a2a, #3a2a2a);
    color: #ffa050;
  }

  .clip-placeholder.threejs {
    background: linear-gradient(135deg, #2a4a4a, #2a3a3a);
    color: #50c0c0;
  }

  .clip-placeholder.splat {
    background: linear-gradient(135deg, #1a3a2a, #2a3a2a);
    color: #34d399;
  }

  .clip-placeholder.model3d {
    background: linear-gradient(135deg, #3a3a1a, #3a2a1a);
    color: #fbbf24;
  }

  .clip-plugin {
    position: relative;
    width: 100%;
    height: 100%;
    display: grid;
    place-items: center;
    overflow: hidden;
    background: #060504;
    color: var(--ga-icon, #5278ff);
  }
  .clip-plugin .ghost {
    position: absolute;
    right: -34px;
    top: 50%;
    opacity: 0.14;
    transform: translateY(-50%) rotate(-12deg);
    pointer-events: none;
  }

  .clip-placeholder.effect {
    background: linear-gradient(135deg, var(--ga-blue-800), var(--ga-blue-mute-800));
    color: #a78bfa;
  }

  .clip-name {
    position: absolute;
    bottom: 0;
    left: 0;
    right: 0;
    padding: 2px 5px;
    background: rgba(0, 0, 0, 0.8);
    font-size: var(--ga-text-meta, 11px);
    line-height: 1.3;
    color: var(--ga-ink-1, #ada9a2);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
    pointer-events: none;
  }

  .clear-btn {
    position: absolute;
    top: 2px;
    right: 2px;
    width: 16px;
    height: 16px;
    background: var(--ga-rec, #ff3b30);
    border: none;
    border-radius: 50%;
    color: #fff;
    font-size: 11px;
    cursor: pointer;
    opacity: 0;
    transition: opacity 0.1s;
    padding: 0;
    line-height: 1;
  }

  .clip-cell:hover .clear-btn {
    opacity: 1;
  }

  .empty-cell {
    width: 100%;
    height: 100%;
  }

  /* Context menu */
  .ctx-backdrop {
    position: fixed;
    inset: 0;
    z-index: 999;
  }
  .ctx-merge {
    padding: 4px 10px 6px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .ctx-merge-label {
    font-size: var(--ga-text-eyebrow, 10px);
    font-weight: 700;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    text-transform: uppercase;
    color: var(--ga-ink-2, #89857e);
  }
  .ctx-merge-row {
    display: flex;
    gap: 4px;
  }
  .ctx-merge-row select {
    flex: 1;
    min-width: 110px;
    height: var(--ga-control-h-sm, 22px);
    font-size: var(--ga-text-control, 12px);
    background: var(--ga-slot, #060504);
    color: var(--ga-ink-0, #f2ede4);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    padding: 0 4px;
  }
  .ctx-merge-btn {
    height: var(--ga-control-h-sm, 22px);
    font-family: inherit;
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
    padding: 0 10px;
    border-radius: var(--ga-r-hard, 5px);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    background: var(--ga-sub, #1e1b16);
    color: var(--ga-ink-0, #f2ede4);
    cursor: pointer;
  }
  .ctx-merge-btn:hover:not(:disabled) { border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24)); }
  .ctx-merge-btn:disabled { opacity: 0.4; cursor: default; }
  .ctx-menu {
    position: fixed;
    z-index: 1000;
    background: var(--ga-card, #16140f);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    padding: 4px 0;
    min-width: 100px;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.55);
  }
  .cell-rename { padding: 6px; }
  .cell-rename input { width: 200px; height: 24px; padding: 0 6px; border: 1px solid var(--ga-line2, rgba(245, 236, 222, 0.13)); border-radius: 4px; background: var(--ga-slot, #060504); color: var(--ga-ink0, #f2ede4); font: inherit; }
  .ctx-item {
    display: block;
    width: 100%;
    padding: 6px 14px;
    background: none;
    border: none;
    color: var(--ga-ink-0, #f2ede4);
    font-size: var(--ga-text-body, 13px);
    font-weight: 500;
    text-align: left;
    cursor: pointer;
    font-family: inherit;
  }
  .ctx-item:hover {
    background: var(--ga-sub, #1e1b16);
    color: var(--ga-ink-0, #f2ede4);
  }
  .ctx-danger { color: var(--ga-rec, #ff3b30); }
  .ctx-danger:hover { background: color-mix(in srgb, var(--ga-rec, #ff3b30) 14%, transparent); color: var(--ga-rec, #ff3b30); }
  .ctx-disabled { color: var(--ga-ink-2, #89857e); cursor: default; }
  .ctx-disabled:hover { background: none; color: var(--ga-ink-2, #89857e); }
  /* The most likely action ("Save project", "Update preset"), set in the
     stronger weight so it leads the menu. */
  .ctx-primary {
    color: var(--ga-ink-0, #f2ede4);
    font-weight: var(--ga-weight-control, 600);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
  }
  .ctx-primary:hover {
    background: var(--ga-sub, #1e1b16);
  }
  .ctx-shortcut {
    font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace);
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-2, #89857e);
    font-weight: 400;
  }
  .ctx-separator {
    height: 1px;
    background: var(--ga-line-1, rgba(245, 236, 222, 0.07));
    margin: 4px 0;
  }

  /* Media Tray (compact, matching mapping mode) */
  .media-tray-vj {
    width: 220px;
    background: var(--bg-secondary, #111114);
    border-left: 1px solid #161618;
    display: none;
    flex-direction: column;
    flex-shrink: 0;
    transition: width 0.2s ease;
  }

  .media-tray-vj.collapsed {
    width: 40px;
    min-width: 40px;
  }

  .tray-collapse-btn {
    width: 100%;
    height: 36px;
    background: var(--bg-secondary, #111114);
    border: none;
    border-bottom: 1px solid #161618;
    color: var(--text-muted, #888);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    transition: color 0.15s;
  }

  .tray-collapse-btn:hover {
    color: var(--accent-primary, #BB86FC);
  }

  /* VJ Tab Row (matching mapping mode icons) */
  .vj-tabs {
    background: var(--bg-primary, #0d0d10);
    border-bottom: 1px solid #161618;
  }

  .vj-tab-row {
    display: flex;
  }

  .vj-tab {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    padding: 8px 4px 6px;
    background: transparent;
    border: none;
    border-bottom: 2px solid transparent;
    color: #666;
    font-size: 10px;
    cursor: pointer;
    transition: all 0.15s;
    position: relative;
  }

  .vj-tab:hover {
    color: var(--text-secondary, #aaa);
    background: rgba(187, 134, 252, 0.03);
  }

  .vj-tab.active {
    color: var(--accent-primary, #BB86FC);
    border-bottom-color: var(--accent-primary, #BB86FC);
    background: rgba(187, 134, 252, 0.06);
  }

  .vj-tab svg {
    opacity: 0.7;
  }

  .vj-tab.active svg {
    opacity: 1;
  }

  .vj-tab-count {
    position: absolute;
    top: 2px;
    right: 4px;
    font-size: 9px;
    color: #555;
    font-weight: 600;
  }

  .vj-tab.active .vj-tab-count {
    color: var(--accent-primary, #BB86FC);
  }

  .vj-tab-count.live {
    color: #22c55e;
  }

  /* AI Generator Section */
  .vj-ai-section {
    display: flex;
    gap: 4px;
    padding: 6px 8px;
    background: var(--bg-primary, #0d0d10);
    border-bottom: 1px solid #161618;
  }

  .vj-ai-btn {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 6px 10px;
    background: linear-gradient(135deg, #2a1a3a, var(--ga-blue-mute-800));
    border: 1px solid #a855f740;
    border-radius: 4px;
    color: #a855f7;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.15s;
  }

  .vj-ai-btn:hover {
    border-color: #a855f7;
    background: linear-gradient(135deg, #3a2a4a, var(--ga-blue-mute-800));
  }

  .vj-ai-video-btn {
    background: linear-gradient(135deg, var(--ga-blue-mute-800), #1a3a2a);
    border-color: var(--ga-blue-a28);
    color: var(--ga-blue-400);
  }

  .vj-ai-video-btn:hover {
    border-color: var(--ga-blue-400);
    background: linear-gradient(135deg, var(--ga-blue-mute-800), #2a4a3a);
  }

  .vj-ai-container {
    border-bottom: 1px solid #161618;
    max-height: 300px;
    overflow-y: auto;
  }

  .loading {
    padding: 12px;
    font-size: 12px;
    color: #666;
    text-align: center;
  }

  .media-list {
    flex: 1;
    overflow-y: auto;
    padding: 4px;
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    grid-auto-rows: 80px;
    gap: 4px;
    align-content: start;
    position: relative;
    transition: background 0.15s, outline-color 0.15s;
    outline: 2px dashed transparent;
    outline-offset: -4px;
  }
  .media-list.vj-media-drag-over {
    background: var(--ga-blue-a08);
    outline-color: var(--ga-blue-a70);
  }
  .vj-import-bar {
    padding: 6px 8px;
    border-bottom: 1px solid rgba(255,255,255,0.06);
  }
  .vj-import-btn {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 7px 10px;
    background: rgba(255,255,255,0.06);
    border: 1px solid rgba(255,255,255,0.12);
    border-radius: 4px;
    color: var(--text-primary, #ddd);
    font-size: 12px;
    cursor: pointer;
    transition: background 0.15s;
  }
  .vj-import-btn:hover { background: rgba(255,255,255,0.14); color: #fff; }

  .empty-media {
    text-align: center;
    color: #444;
    padding: 20px 12px;
    grid-column: 1 / -1;
  }

  .empty-media p {
    margin: 0;
    font-size: 12px;
  }

  .empty-media .hint {
    font-size: 10px;
    color: #333;
    margin-top: 8px;
  }

  .media-item {
    position: relative;
    background: #333;
    border-radius: 4px;
    overflow: hidden;
    cursor: grab;
    transition: transform 0.15s, box-shadow 0.15s;
  }

  .media-item:hover {
    transform: scale(1.02);
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.3);
  }

  .media-item.dragging {
    opacity: 0.5;
    cursor: grabbing;
  }

  .item-thumb {
    width: 100%;
    height: 100%;
  }

  .item-thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }

  .thumb-placeholder {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 10px;
    font-weight: 600;
  }

  .thumb-placeholder.shader {
    background: linear-gradient(135deg, #3a2a4a, var(--ga-blue-mute-800));
    color: #a080c0;
  }

  .thumb-placeholder.video {
    background: linear-gradient(135deg, var(--ga-blue-mute-800), var(--ga-blue-mute-800));
    color: var(--ga-blue-mute-300);
  }

  .thumb-placeholder.image {
    background: linear-gradient(135deg, #3a4a2a, #2a3a2a);
    color: #a0c080;
  }

  .thumb-placeholder.threejs {
    background: linear-gradient(135deg, #4a3a2a, #3a2a1a);
    color: #c0a080;
  }

  .item-info {
    position: absolute;
    bottom: 0;
    left: 0;
    right: 0;
    padding: 2px 4px;
    background: rgba(0, 0, 0, 0.8);
  }

  .item-name {
    font-size: 10px;
    color: var(--text-primary, #eee);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .item-type {
    font-size: 9px;
    color: var(--text-muted, #888);
    text-transform: uppercase;
  }

  /* Scrollbar */
  .media-list::-webkit-scrollbar,
  .grid-section::-webkit-scrollbar,
  .deck-scroll::-webkit-scrollbar {
    width: 6px;
  }

  .media-list::-webkit-scrollbar-track,
  .grid-section::-webkit-scrollbar-track,
  .deck-scroll::-webkit-scrollbar-track {
    background: var(--ga-bar, #100f0d);
  }

  .media-list::-webkit-scrollbar-thumb,
  .grid-section::-webkit-scrollbar-thumb,
  .deck-scroll::-webkit-scrollbar-thumb {
    background: var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: 3px;
  }

  .media-list::-webkit-scrollbar-thumb:hover,
  .grid-section::-webkit-scrollbar-thumb:hover,
  .deck-scroll::-webkit-scrollbar-thumb:hover {
    background: var(--ga-line-3, rgba(245, 236, 222, 0.24));
  }

  /* Blocks Tab Bar: the deck's top bar. Same face, padding and control
     size as the dock under it, so the two read as one pair. */
  .blocks-tab-bar {
    --vj-header-font: var(--ga-text-body, 13px);
    --vj-control-h: var(--ga-bar-control-h, 30px);
    background: var(--ga-bar, #100f0d);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-soft, 8px);
    min-height: 44px;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 8px;
    padding: 6px 8px;
  }

  .blocks-tabs {
    display: flex;
    align-items: center;
    gap: 4px;
    flex: 1;
    min-width: 0;
    overflow-x: auto;
  }

  .grid-snaps {
    display: flex;
    align-items: center;
    margin-left: auto;
    flex: 0 0 auto;
    position: relative;
    /* The snapshot tray opens over the transport dock (z-index: 15).
       Its parent must also sit above that dock's stacking context. */
    z-index: 20;
  }

  .blocks-tabs::-webkit-scrollbar {
    height: 4px;
  }

  .blocks-tabs::-webkit-scrollbar-track {
    background: var(--ga-bar, #100f0d);
  }

  .blocks-tabs::-webkit-scrollbar-thumb {
    background: var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: 2px;
  }

  .block-tab {
    display: flex;
    align-items: center;
    gap: 6px;
    height: var(--vj-control-h);
    box-sizing: border-box;
    padding: 0 12px;
    background: var(--ga-card, #16140f);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    cursor: pointer;
    transition: background 0.15s, border-color 0.15s, color 0.15s;
    white-space: nowrap;
    min-width: 80px;
    flex: 0 0 auto;
  }

  .block-tab:hover {
    border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24));
  }

  .block-tab:hover .block-name {
    color: var(--ga-ink-0, #f2ede4);
  }

  .block-tab:focus-visible {
    outline: 2px solid var(--ga-focus, #8aa4ff);
    outline-offset: 1px;
  }

  .block-tab.active {
    background: var(--ga-selection-bg, #1f3170);
    border-color: var(--ga-selection-line, #5278ff);
    color: var(--ga-selection-ink, #e0e8ff);
  }

  .block-tab.active .block-name {
    color: var(--ga-selection-ink, #e0e8ff);
  }

  .block-tab.dragover {
    border-color: var(--ga-selection-line, #5278ff);
    box-shadow: 0 0 0 1px var(--ga-selection-line, #5278ff);
    transform: translateY(-1px);
  }

  .block-name {
    font-size: var(--vj-header-font);
    font-weight: var(--ga-weight-control, 600);
    color: var(--ga-ink-1, #ada9a2);
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .block-name-input {
    background: var(--ga-slot, #060504);
    border: 1px solid var(--ga-focus, #8aa4ff);
    border-radius: 3px;
    color: var(--ga-ink-0, #f2ede4);
    font-family: inherit;
    font-size: var(--vj-header-font);
    font-weight: var(--ga-weight-control, 600);
    padding: 2px 6px;
    width: 80px;
    outline: none;
  }

  .block-delete-btn {
    background: none;
    border: none;
    color: var(--ga-ink-2, #89857e);
    font-size: var(--ga-text-body, 13px);
    font-weight: 700;
    cursor: pointer;
    padding: 0;
    width: 16px;
    height: 16px;
    line-height: 16px;
    text-align: center;
    border-radius: 50%;
    opacity: 0;
    transition: opacity 0.1s, background 0.1s, color 0.1s;
  }

  .block-tab:hover .block-delete-btn {
    opacity: 1;
  }

  .block-delete-btn:hover {
    background: color-mix(in srgb, var(--ga-rec, #ff3b30) 25%, transparent);
    color: var(--ga-rec, #ff3b30);
  }

  .block-tab.active .block-delete-btn {
    color: var(--ga-selection-ink, #e0e8ff);
  }

  .block-tab.active .block-delete-btn:hover {
    background: rgba(0, 0, 0, 0.25);
    color: var(--ga-selection-ink, #e0e8ff);
  }

  /* Add block: a dashed slot where the next tab will go. */
  .add-block-btn {
    width: 36px;
    height: var(--vj-control-h);
    box-sizing: border-box;
    background: transparent;
    border: 1px dashed var(--ga-line-3, rgba(245, 236, 222, 0.24));
    border-radius: var(--ga-r-hard, 5px);
    color: var(--ga-ink-2, #89857e);
    font-size: 16px;
    font-weight: 400;
    line-height: 1;
    cursor: pointer;
    transition: background 0.15s, border-color 0.15s, color 0.15s;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
  }

  .add-block-btn:hover {
    background: var(--ga-card, #16140f);
    border-color: var(--ga-ink-2, #89857e);
    color: var(--ga-ink-0, #f2ede4);
  }

  /* Layer Live Preview */
  .layer-live-preview {
    width: 56px;
    height: 42px;
    flex-shrink: 0;
    box-sizing: border-box;
    background: var(--ga-slot, #060504);
    border: 2px solid var(--ga-line-1, rgba(245, 236, 222, 0.07));
    border-radius: var(--ga-r-hard, 5px);
    overflow: hidden;
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: grab;
  }

  .layer-live-preview:active {
    cursor: grabbing;
  }

  /* Lit in full ink while the layer plays, like its playing cell. */
  .layer-live-preview.has-clip {
    border-color: color-mix(in srgb, var(--ga-ink-0, #f2ede4) 70%, transparent);
  }

  .live-preview-thumb {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .live-preview-placeholder {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 10px;
    font-weight: 700;
  }

  .live-preview-placeholder.shader {
    background: linear-gradient(135deg, #3a2a4a, var(--ga-blue-mute-800));
    color: #a080c0;
  }

  .live-preview-placeholder.video {
    background: linear-gradient(135deg, var(--ga-blue-mute-800), var(--ga-blue-mute-800));
    color: var(--ga-blue-mute-300);
  }

  .live-preview-placeholder.image {
    background: linear-gradient(135deg, #3a4a2a, #2a3a2a);
    color: #a0c080;
  }

  .live-preview-placeholder.spout {
    background: linear-gradient(135deg, #4a3a2a, #3a2a2a);
    color: #ffa050;
  }

  .live-preview-placeholder.threejs {
    background: linear-gradient(135deg, #2a4a4a, #2a3a3a);
    color: #50c0c0;
  }

  .live-preview-empty {
    color: var(--ga-ink-3, #39342c);
    font-size: var(--ga-text-title, 14px);
  }

  .live-indicator-dot {
    position: absolute;
    top: 3px;
    right: 3px;
    width: 6px;
    height: 6px;
    background: var(--ga-rec, #ff3b30);
    border-radius: 50%;
    animation: blink 1s infinite;
  }

  /* Layer Row Dragging */
  .layer-row {
    cursor: grab;
  }

  .layer-row:active {
    cursor: grabbing;
  }

  .layer-row.dragging {
    opacity: 0.5;
    background: var(--ga-void, #0a0908);
  }

  .layer-row.drag-over {
    border-top: 2px solid var(--ga-selection-line, #5278ff);
    margin-top: -2px;
  }

  /* Moving a row down: it lands after the row under the pointer. */
  .layer-row.drag-over-below {
    border-bottom: 2px solid var(--ga-selection-line, #5278ff);
    margin-bottom: -2px;
  }

  .layer-grip,
  .layer-number {
    position: absolute;
    z-index: 2;
    font-size: var(--ga-text-eyebrow, 10px);
    line-height: 1;
    color: var(--ga-ink-0, #f2ede4);
    background: rgba(0, 0, 0, 0.6);
    border-radius: 3px;
    padding: 2px 3px;
    pointer-events: none;
  }
  .layer-grip { top: 2px; left: 2px; opacity: 0.75; }
  .layer-number { bottom: 2px; left: 2px; font-weight: 600; font-variant-numeric: tabular-nums; }
  .layer-live-preview:hover .layer-grip { opacity: 1; background: var(--ga-selection-line, #5278ff); color: var(--ga-selection-ink, #e0e8ff); }

  /* Corner handles for filling a row with a clip. */
  .fill-handle {
    position: absolute;
    bottom: 0;
    width: 12px;
    height: 12px;
    z-index: 4;
    cursor: ew-resize;
    opacity: 0;
    background: var(--ga-selection-line, #5278ff);
    touch-action: none;
  }
  .fill-handle.left { left: 0; border-top-right-radius: 8px; }
  .fill-handle.right { right: 0; border-top-left-radius: 8px; }
  .clip-cell:hover .fill-handle,
  .clip-cell.fill-source .fill-handle { opacity: 0.9; }
  .clip-cell.fill-source { border-color: var(--ga-selection-line, #5278ff); }
  .clip-cell.fill-target {
    border-color: var(--ga-selection-line, #5278ff);
    box-shadow: inset 0 0 0 2px var(--ga-selection-line, #5278ff);
    background: color-mix(in srgb, var(--ga-selection-bg, #1f3170) 50%, transparent);
  }

  /* A phone feed that is not on the desktop right now. */
  .clip-cell.feed-offline .clip-thumb,
  .clip-cell.feed-offline .clip-placeholder {
    opacity: 0.35;
    filter: grayscale(1);
  }
  .phone-feed-notice {
    position: absolute;
    left: 2px;
    right: 2px;
    top: 2px;
    z-index: 2;
    padding: 1px 3px;
    border-radius: 3px;
    background: rgba(0, 0, 0, 0.72);
    color: #ffb454;
    font-size: 9px;
    line-height: 1.25;
    text-align: center;
    pointer-events: none;
  }

  /* A clip whose file is not on disk. */
  .clip-cell.file-missing {
    border-color: #ffb454;
    border-style: dashed;
  }
  .clip-cell.file-missing .clip-thumb,
  .clip-cell.file-missing .clip-placeholder {
    opacity: 0.3;
    filter: grayscale(1);
  }
  .decode-slot {
    position: absolute;
    top: 2px;
    left: 2px;
    z-index: 2;
    display: flex;
  }

  .missing-badge {
    position: absolute;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -60%);
    width: 26px;
    height: 26px;
    border-radius: 50%;
    border: 2px solid #1a1206;
    background: #ffb454;
    color: #1a1206;
    font-size: 16px;
    font-weight: 700;
    line-height: 1;
    padding: 0;
    cursor: pointer;
    z-index: 3;
  }
  .missing-badge:hover { background: #ffd08a; }
  .missing-files-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 0 6px;
    padding: 6px 8px;
    border: 1px solid #ffb454;
    border-radius: 6px;
    background: rgba(255, 180, 84, 0.1);
    color: #ffd9a3;
    font-size: 12px;
  }
  .missing-files-mark {
    flex: 0 0 auto;
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background: #ffb454;
    color: #1a1206;
    font-weight: 700;
    text-align: center;
    line-height: 18px;
  }
  .missing-files-text { flex: 1; min-width: 0; }
  .missing-files-bar button {
    flex: 0 0 auto;
    border: 1px solid #ffb454;
    background: transparent;
    color: inherit;
    border-radius: 4px;
    padding: 3px 8px;
    font-size: 12px;
    cursor: pointer;
  }
  .missing-files-bar button:hover:not(:disabled) { background: rgba(255, 180, 84, 0.2); }
  .missing-files-bar button:disabled { opacity: 0.5; cursor: default; }
  .ctx-note { font-size: 11px; color: #ffb454; max-width: 280px; white-space: normal; line-height: 1.35; }

  /* Eyebrow over the live thumbnails. */
  .live-preview-header {
    width: 56px;
    flex-shrink: 0;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: var(--ga-text-eyebrow, 10px);
    font-weight: 700;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    text-transform: uppercase;
    line-height: 1.2;
    color: var(--ga-ink-2, #89857e);
    text-align: center;
    padding: 4px 0;
  }

  /* Sources Filter */
  .sources-filter-btn {
    position: relative;
  }

  .vj-live-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 14px;
    height: 14px;
    padding: 0 3px;
    border-radius: 7px;
    background: #22c55e;
    color: #000;
    font-size: 9px;
    font-weight: 700;
    margin-left: 3px;
    vertical-align: middle;
  }

  .vj-sources-panel {
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    grid-column: 1 / -1;
  }

  .vj-sources-btns {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
  }

  .vj-src-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    min-width: 0;
    min-height: 32px;
    padding: 7px 6px;
    background: var(--bg-primary, #0d0d10);
    border: 1px solid #333;
    border-radius: 4px;
    color: var(--text-secondary, #aaa);
    font-size: 11px;
    cursor: pointer;
    transition: all 0.15s;
  }

  .vj-src-btn:hover {
    border-color: var(--accent-primary, #BB86FC);
    color: var(--accent-primary, #BB86FC);
    background: var(--ga-blue-mute-800);
  }

  .spout-btn:hover,
  .spout-btn.active {
    border-color: #a78bfa;
    color: #a78bfa;
    background: var(--ga-blue-mute-800);
  }

  .vj-spout-picker {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 6px;
    background: #151515;
    border: 1px solid #333;
    border-radius: 4px;
  }

  .vj-spout-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .vj-spout-sender {
    padding: 5px 8px;
    background: var(--bg-primary, #0d0d10);
    border: 1px solid #333;
    border-radius: 3px;
    color: var(--text-primary, #ccc);
    font-size: 11px;
    cursor: pointer;
    text-align: left;
    transition: all 0.15s;
  }

  .vj-spout-sender:hover {
    border-color: #a78bfa;
    color: #a78bfa;
  }

  .vj-spout-manual {
    display: flex;
    gap: 3px;
  }

  .vj-spout-input {
    flex: 1;
    background: var(--bg-primary, #0d0d10);
    border: 1px solid #333;
    border-radius: 3px;
    color: var(--text-primary, #ccc);
    padding: 5px 6px;
    font-size: 11px;
  }

  .vj-spout-input:focus {
    outline: none;
    border-color: #a78bfa;
  }

  .vj-spout-connect {
    padding: 5px 8px;
    background: #a78bfa20;
    border: 1px solid #a78bfa;
    border-radius: 3px;
    color: #a78bfa;
    font-size: 10px;
    font-weight: 700;
    cursor: pointer;
  }

  .vj-spout-connect:disabled {
    opacity: 0.3;
    cursor: default;
  }

  .vj-source-item {
    position: relative;
    display: grid;
    grid-template-columns: 42px minmax(0, 1fr) auto;
    align-items: center;
    gap: 8px;
    min-height: 54px;
    padding: 7px;
    background: rgba(255, 255, 255, 0.035);
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-radius: 4px;
    cursor: grab;
    transition: border-color 0.15s, background 0.15s, transform 0.15s;
  }

  .vj-source-item:hover {
    border-color: var(--ga-blue-a45);
    background: var(--ga-blue-a08);
  }

  .vj-source-item.source-pending {
    cursor: progress;
    opacity: 0.72;
  }

  .vj-source-item.source-live {
    border-left: 2px solid #22c55e;
  }

  .vj-live-source-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .source-thumb {
    width: 42px;
    height: 36px;
    border-radius: 3px;
    background: #111;
    border: 1px solid rgba(255, 255, 255, 0.08);
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .source-type-icon {
    font-size: 10px;
    font-weight: 700;
    color: var(--accent-primary, #BB86FC);
    letter-spacing: 0.5px;
  }

  .thumb-live-dot {
    position: absolute;
    top: 3px;
    right: 3px;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: #22c55e;
    box-shadow: 0 0 6px #22c55e80;
  }

  .source-info {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .source-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--text-primary, #ddd);
    font-size: 12px;
  }

  .source-status {
    color: var(--text-muted, #777);
    font-size: 10px;
    text-transform: uppercase;
  }

  .source-actions {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .vj-src-add,
  .vj-src-stop {
    width: 20px;
    height: 20px;
    border-radius: 3px;
    border: 1px solid rgba(255, 255, 255, 0.08);
    background: rgba(0,0,0,0.6);
    color: var(--text-muted, #888);
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: all 0.15s;
  }

  .vj-src-add {
    color: var(--ga-blue-200);
    background: var(--ga-blue-a08);
    border-color: var(--ga-blue-a28);
    font-size: 16px;
    line-height: 1;
  }

  .vj-src-add:hover:not(:disabled) {
    color: #d9f5ff;
    background: var(--ga-blue-a16);
    border-color: var(--ga-blue-a45);
  }

  .vj-src-add:disabled {
    opacity: 0.35;
    cursor: progress;
  }

  .vj-src-stop:hover {
    color: #f44;
    background: rgba(255,68,68,0.2);
  }

  .capture-picker-backdrop {
    position: fixed;
    inset: 0;
    z-index: 10000;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;
    background: rgba(0, 0, 0, 0.78);
    backdrop-filter: blur(4px);
  }

  .capture-picker-modal {
    width: min(1100px, 92vw);
    height: min(760px, 82vh);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--ga-panel, #100f0d);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-soft, 8px);
    color: var(--ga-ink-0, #f2ede4);
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.5);
  }

  .cpm-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex: 0 0 auto;
    padding: 14px 18px;
    border-bottom: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
  }

  .cpm-title {
    font-size: var(--ga-text-heading, 16px);
    font-weight: var(--ga-weight-title, 650);
  }

  .cpm-close {
    width: 28px;
    height: 28px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: transparent;
    color: var(--ga-ink-1, #ada9a2);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    cursor: pointer;
  }

  .cpm-close:hover {
    color: var(--ga-ink-0, #f2ede4);
    border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24));
  }

  .cpm-body {
    flex: 1 1 auto;
    overflow-y: auto;
    padding-bottom: 14px;
  }

  .cpm-loading,
  .cpm-empty {
    padding: 40px;
    text-align: center;
    color: var(--ga-ink-1, #ada9a2);
    font-size: var(--ga-text-body, 13px);
  }

  .cpm-section-title {
    padding: 16px 18px 6px;
    color: var(--ga-ink-2, #89857e);
    font-size: var(--ga-text-eyebrow, 10px);
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
  }

  .cpm-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
    gap: 12px;
    padding: 6px 18px 18px;
  }

  .cpm-card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px;
    background: var(--ga-card, #16140f);
    color: inherit;
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-tile, 7px);
    cursor: pointer;
    text-align: left;
    transition: border-color 120ms, background 120ms;
  }

  .cpm-card:hover {
    background: var(--ga-sub, #1e1b16);
    border-color: var(--ga-selection-line, #5278ff);
  }

  .cpm-thumb {
    width: 100%;
    aspect-ratio: 16 / 9;
    object-fit: cover;
    background: var(--ga-slot, #060504);
    border-radius: 4px;
  }

  .cpm-thumb-empty {
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--ga-ink-2, #89857e);
    font-size: var(--ga-text-control, 12px);
  }

  .cpm-name,
  .cpm-name-row {
    min-width: 0;
  }

  .cpm-name-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .cpm-app-icon {
    width: 18px;
    height: 18px;
    flex: 0 0 auto;
    border-radius: 3px;
  }

  .cpm-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--ga-ink-0, #f2ede4);
    font-size: var(--ga-text-body, 13px);
  }

  /* ========== Audio Control Bar ========== */
  /* Audio bar styles moved to VJAudioBar.svelte (see extraction note in template) */

  /* ========== Shader Parameters ========== */
  .active-clip-name {
    font-size: 11px;
    color: var(--accent-primary, #BB86FC);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 120px;
  }

  .shader-params-section {
    border-bottom: 1px solid #161618;
    padding-bottom: 8px;
    margin-bottom: 8px;
  }

  .section-header {
    padding: 6px 0;
    font-size: 11px;
    font-weight: 700;
    color: var(--accent-primary, #BB86FC);
    letter-spacing: 0.5px;
  }

  .shader-params-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .shader-param {
    padding: 4px 0;
    border-left: 2px solid transparent;
    padding-left: 6px;
  }

  .shader-param.modulated {
    border-left-color: var(--ga-violet, #9b87f5);
    background: var(--ga-violet-soft, rgba(155, 135, 245, 0.10));
    border-radius: 0 4px 4px 0;
  }

  .shader-param-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    margin-bottom: 3px;
  }

  .shader-param-name {
    font-size: var(--ga-text-control, 12px);
    color: var(--ga-ink-1, #ada9a2);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    flex: 1;
  }

  /* Same chip as the mapping media tray's shader params. */
  .mod-source-chip {
    font-family: inherit;
    font-size: var(--ga-text-meta, 11px);
    padding: 2px 8px;
    background: var(--ga-slot, #060504);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    color: var(--ga-ink-2, #89857e);
    cursor: pointer;
    max-width: 85px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    transition: border-color 0.12s, color 0.12s, background 0.12s;
  }

  .mod-source-chip:hover {
    border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24));
    color: var(--ga-ink-1, #ada9a2);
  }

  .mod-source-chip.active {
    border-color: var(--ga-violet-line, rgba(155, 135, 245, 0.36));
    color: var(--ga-violet, #9b87f5);
    background: var(--ga-violet-soft, rgba(155, 135, 245, 0.10));
  }

  .mod-source-chip.open {
    border-color: var(--ga-violet, #9b87f5);
    box-shadow: 0 0 0 1px var(--ga-violet-line, rgba(155, 135, 245, 0.36));
  }

  .shader-param-slider {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  /* Per-param auto transport/speed controls moved into the ModTray
     popover; only the range slippers remain on the slider track. */

  .slider-track-wrap {
    position: relative;
    flex: 1;
    /* Extra vertical space when slippers overlay — keeps the cyan
       thumbs visible above/below the main slider line. */
    min-height: 14px;
    display: flex;
    align-items: center;
  }

  .param-slider {
    width: 100%;
    height: 3px;
    accent-color: var(--ga-violet, #9b87f5);
  }

  /* ─── Auto-mode slippers (overlay on slider track) ─── */
  /* Two range inputs positioned absolutely over the main slider so
     their 0..1 thumb positions line up exactly with the main
     slider's input.MIN..input.MAX. Tracks are invisible so the
     main slider shows through; only the cyan thumbs are visible.
     The filled bar between thumbs highlights the active sweep
     range. pointer-events: none on the input itself with auto on
     the thumb pseudo-element lets users click the main slider's
     track without the slippers eating the click. */
  .slipper {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    background: transparent;
    pointer-events: none;
    -webkit-appearance: none;
    appearance: none;
    margin: 0;
  }
  .slipper::-webkit-slider-runnable-track { background: transparent; height: 100%; }
  .slipper::-moz-range-track             { background: transparent; height: 100%; }
  .slipper::-webkit-slider-thumb {
    -webkit-appearance: none;
    pointer-events: auto;
    cursor: ew-resize;
    width: 6px;
    height: 18px;
    border-radius: 2px;
    background: #5ce1e6;
    box-shadow: 0 0 4px rgba(92, 225, 230, 0.5);
    border: none;
  }
  .slipper::-moz-range-thumb {
    pointer-events: auto;
    cursor: ew-resize;
    width: 6px;
    height: 18px;
    border-radius: 2px;
    background: #5ce1e6;
    box-shadow: 0 0 4px rgba(92, 225, 230, 0.5);
    border: none;
  }
  .slipper-fill {
    position: absolute;
    top: 50%;
    transform: translateY(-50%);
    height: 5px;
    background: rgba(92, 225, 230, 0.18);
    border-top: 1px solid rgba(92, 225, 230, 0.4);
    border-bottom: 1px solid rgba(92, 225, 230, 0.4);
    pointer-events: none;
    z-index: 1;
  }
  .auto-val-grow { min-width: 0; flex: 1; text-align: left; color: #5ce1e6; opacity: 0.75; }

  .mod-ghost {
    position: absolute;
    top: 50%;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: #5ce1e6;
    box-shadow: 0 0 6px #5ce1e6;
    transform: translate(-50%, -50%);
    pointer-events: none;
    z-index: 2;
    transition: left 0.03s linear;
  }

  .param-val {
    font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace);
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-2, #89857e);
    font-variant-numeric: tabular-nums;
    min-width: 36px;
    text-align: right;
  }

  .shader-param-toggle {
    display: flex;
  }

  .bool-toggle {
    height: var(--ga-control-h-sm, 22px);
    min-width: 48px;
    padding: 0 10px;
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    background: var(--ga-card, #16140f);
    color: var(--ga-ink-1, #ada9a2);
    font-family: inherit;
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
    cursor: pointer;
    transition: background 0.1s, border-color 0.1s, color 0.1s;
  }

  .bool-toggle:hover {
    border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24));
    color: var(--ga-ink-0, #f2ede4);
  }

  .bool-toggle.on {
    background: var(--ga-selection-bg, #1f3170);
    border-color: var(--ga-selection-line, #5278ff);
    color: var(--ga-selection-ink, #e0e8ff);
  }

  .shader-param-select {
    display: flex;
  }

  .long-select {
    width: 100%;
    height: var(--ga-control-h, 26px);
    font-size: var(--ga-text-control, 12px);
    padding: 0 8px;
    background-color: var(--ga-slot, #060504);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    color: var(--ga-ink-0, #f2ede4);
  }

  .audio-ready-badge {
    display: inline-block;
    font-size: 11px;
    color: #5ce1e6;
    background: rgba(92, 225, 230, 0.15);
    border: 1px solid rgba(92, 225, 230, 0.3);
    border-radius: 3px;
    padding: 0 4px;
    margin-left: 4px;
    line-height: 1.4;
    vertical-align: middle;
  }

  .audio-warn {
    font-size: var(--ga-text-meta, 11px);
    color: #f59e0b;
    background: rgba(245, 158, 11, 0.08);
    border: 1px solid rgba(245, 158, 11, 0.2);
    border-radius: 3px;
    padding: 4px 6px;
    margin: 0 0 6px 0;
    line-height: 1.4;
  }

  /* Depth / Speed rows moved into the ModTray popover. */

  /* Performer atom icon — compact 32×28 button matching the other
     header-right icons (settings/minimize/blackout shape). Purple to
     keep the SynthVision/Performer brand color. Idle = translucent
     outline; .active = solid purple glow; .running (idle but the
     overlay was opened earlier) = green pulse so the user knows the
     keyboard launcher is still alive in the background. */
  .performer-atom-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--vj-icon-btn);
    height: var(--vj-control-h);
    padding: 0;
    background: rgba(187, 134, 252, .08);
    border: 1px solid rgba(187, 134, 252, .25);
    border-radius: 4px;
    color: var(--accent-primary, #BB86FC);
    cursor: pointer;
    transition: background .15s, border-color .15s, color .15s, box-shadow .15s, transform .08s;
  }
  .performer-atom-btn svg {
    /* Slow continuous spin so the atom feels alive even when idle.
       Only runs while the VJ overlay is open (the entire panel is
       conditionally rendered, so the animation doesn't burn CPU in
       mapping mode). transform-box+transform-origin pinned to ensure
       webkit doesn't rotate around (0,0). */
    animation: performer-atom-spin 12s linear infinite;
    transform-box: fill-box;
    transform-origin: 50% 50%;
  }
  /* Honor reduced-motion preference — disable the spin entirely so
     vestibular-sensitive users don't get a constantly rotating
     icon in their field of view. */
  @media (prefers-reduced-motion: reduce) {
    .performer-atom-btn svg { animation: none; }
  }
  .performer-atom-btn:hover {
    background: rgba(187, 134, 252, .18);
    border-color: rgba(187, 134, 252, .5);
    color: #DAB6FF;
  }
  .performer-atom-btn:active { transform: scale(.94); }
  .performer-atom-btn.active {
    background: rgba(187, 134, 252, .22);
    border-color: rgba(187, 134, 252, .7);
    color: #fff;
    box-shadow: 0 0 12px rgba(187, 134, 252, .55);
  }
  .performer-atom-btn.active svg { animation-duration: 4s; }
  @keyframes performer-atom-spin {
    from { transform: rotate(0deg); }
    to   { transform: rotate(360deg); }
  }

  /* Performer Overlay - aligns exactly over vj-bottom section */
  .performer-overlay {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    /* top is set dynamically via inline style */
    z-index: 1001; /* Above vj-overlay (z-index: 1000) */
    animation: performer-slide-up .25s ease-out;
    display: flex;
    flex-direction: column;
  }

  .performer-resize-handle {
    flex-shrink: 0;
    height: 8px;
    background: var(--ga-bar, #100f0d);
    border-bottom: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    cursor: ns-resize;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: background 0.15s;
    touch-action: none;
  }

  .performer-resize-handle:hover,
  .performer-resize-handle:active {
    background: var(--ga-sub, #1e1b16);
  }

  .performer-resize-handle .resize-grip {
    width: 48px;
    height: 3px;
    background: var(--ga-line-3, rgba(245, 236, 222, 0.24));
    border-radius: 2px;
  }

  .performer-resize-handle:hover .resize-grip {
    background: var(--ga-ink-2, #89857e);
  }
  .performer-overlay.hidden {
    pointer-events: none;
    opacity: 0;
    transform: translateY(100%);
    transition: opacity .2s, transform .25s;
  }
  @keyframes performer-slide-up {
    from { transform: translateY(100%); opacity: 0; }
    to { transform: translateY(0); opacity: 1; }
  }

  /* Performer atom running state — overlay was opened earlier and is
     still alive but currently minimized. Green pulse so the user knows
     they have a SynthVision session running in the background. */
  .performer-atom-btn.running {
    background: rgba(105, 240, 174, .12);
    border-color: rgba(105, 240, 174, .4);
    color: #69F0AE;
    animation: sv-pulse 2s ease-in-out infinite;
  }
  .performer-atom-btn.running svg { animation-duration: 6s; }
  @keyframes sv-pulse {
    0%, 100% { box-shadow: 0 0 4px rgba(105, 240, 174, .2); }
    50% { box-shadow: 0 0 12px rgba(105, 240, 174, .4); }
  }

  /* Plugin Panel Styles */
  .vj-plugins-panel {
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  /* App-native VJ plugin card — matches MediaTray's coral-on-dark style.
     One uniform look for every visualizer engine; the per-type icon
     classes still set the SVG color but everything else stays unified. */
  .vj-plugin-card {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 9px 10px;
    background: #0a0a0d;
    border: 1px solid rgba(255, 107, 107, 0.10);
    border-radius: 6px;
    cursor: grab;
    transition: border-color 0.15s, background 0.15s, box-shadow 0.15s;
  }

  .vj-plugin-card:hover {
    border-color: rgba(255, 107, 107, 0.55);
    background: #100a0c;
    box-shadow: 0 0 0 1px rgba(255, 107, 107, 0.06), 0 0 10px rgba(255, 107, 107, 0.10);
  }

  .vj-plugin-card:hover .vj-plugin-icon {
    color: var(--accent-primary, #FF6B6B);
    filter: drop-shadow(0 0 4px rgba(255, 107, 107, 0.4));
  }

  .vj-plugin-card.running {
    border-color: var(--accent-primary, #FF6B6B);
    background: rgba(255, 107, 107, 0.05);
  }

  /* A paid add-on that is locked here: not draggable, its card offers Try / Buy. */
  .vj-plugin-card.locked {
    cursor: default;
    border-color: var(--ga-line-2, rgba(255, 255, 255, 0.12));
    background: #0a0a0d;
  }
  .vj-plugin-card.locked .vj-plugin-icon { opacity: 0.6; }
  .addon-locked { opacity: 0.75; }
  .dock-lock { margin-left: 2px; opacity: 0.8; }

  .vj-plugin-icon {
    width: 40px;
    height: 40px;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 5px;
    background: var(--bg-primary, #050507);
    border: 1px solid rgba(255, 107, 107, 0.08);
    color: var(--accent-secondary, #FF8585);
    transition: color 0.15s, filter 0.15s;
  }

  /* Per-type classes kept for selector specificity, but all share the
     same coral tint so the row reads as one cohesive set of options. */
  .vj-plugin-icon.fluid,
  .vj-plugin-icon.particles,
  .vj-plugin-icon.milkdrop,
  .vj-plugin-icon.audiomotion,
  .vj-plugin-icon.wavejs,
  .vj-plugin-icon.hydra,
  .vj-plugin-icon.ghostfx {
    color: var(--accent-secondary, #FF8585);
  }

  /* Splat / Model3D param panel details sections */
  .shader-params-panel details {
    border-bottom: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07));
  }

  /* Section eyebrows. */
  .shader-params-panel summary {
    padding: 8px;
    font-size: var(--ga-text-eyebrow, 10px);
    font-weight: 700;
    color: var(--ga-ink-2, #89857e);
    cursor: pointer;
    user-select: none;
    text-transform: uppercase;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
  }

  .shader-params-panel summary:hover {
    color: var(--ga-ink-1, #ada9a2);
    background: rgba(255, 255, 255, 0.03);
  }

  .shader-params-panel details[open] summary {
    color: var(--ga-ink-1, #ada9a2);
    border-bottom: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07));
  }

  .shader-params-panel details > div {
    padding: 4px 8px 8px;
  }

  .shader-params-panel .param-row select {
    flex: 1;
    height: var(--ga-control-h-sm, 22px);
    background-color: var(--ga-slot, #060504);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    color: var(--ga-ink-0, #f2ede4);
    border-radius: var(--ga-r-hard, 5px);
    font-size: var(--ga-text-control, 12px);
    padding: 0 4px;
  }

  .splat-params-panel {
    border-color: rgba(52, 211, 153, 0.2);
  }

  .model3d-params-panel {
    border-color: rgba(251, 191, 36, 0.2);
  }

  .vj-plugin-icon.splat,
  .vj-plugin-icon.model3d {
    color: var(--accent-secondary, #FF8585);
    background: var(--bg-primary, #050507);
    border: 1px solid rgba(255, 107, 107, 0.08);
  }

  .vj-plugin-info {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .vj-plugin-name {
    font-size: 13px;
    font-weight: 600;
    color: var(--text-primary, #eee);
  }

  .vj-plugin-desc {
    font-size: 11px;
    color: var(--text-muted, #888);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .vj-plugin-status {
    font-size: 10px;
    color: #666;
  }

  .vj-plugin-status.live {
    color: #4ade80;
  }

  .vj-plugin-actions {
    flex-shrink: 0;
  }

  .vj-plugin-btn {
    padding: 5px 10px;
    border-radius: 4px;
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
    transition: all 0.15s;
    border: 1px solid transparent;
  }

  .vj-plugin-btn.start {
    background: linear-gradient(135deg, #166534, #15803d);
    color: #4ade80;
    border-color: #22c55e;
  }

  .vj-plugin-btn.start:hover {
    box-shadow: 0 0 8px rgba(74, 222, 128, 0.3);
  }

  .vj-plugin-btn.stop {
    background: linear-gradient(135deg, #7f1d1d, #991b1b);
    color: #f87171;
    border-color: #ef4444;
  }

  .vj-plugin-btn.stop:hover {
    box-shadow: 0 0 8px rgba(248, 113, 113, 0.3);
  }

  .vj-plugin-hint {
    text-align: center;
    padding: 12px;
    color: #555;
    font-size: 11px;
  }

  .vj-plugin-hint p {
    margin: 2px 0;
  }

  /* ── Grid Dimension Controls ── */
  /* Rows / Cols steppers: built like the Nudge group in the same bar. */
  .grid-dimension-controls {
    display: flex;
    align-items: center;
    flex-shrink: 0;
    gap: 6px;
    padding: 0 8px 0 0;
    border-right: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    margin: 0;
  }

  .dim-group {
    display: flex;
    box-sizing: border-box;
    align-items: center;
    gap: 0;
    height: var(--vj-control-h, 30px);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    background: var(--ga-card, #16140f);
    overflow: hidden;
  }

  .dim-group:hover {
    border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24));
  }

  .dim-label {
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
    color: var(--ga-ink-2, #89857e);
    letter-spacing: 0;
    text-transform: none;
    margin-right: 0;
    padding: 0 8px;
  }

  .dim-btn {
    width: 28px;
    height: 100%;
    background: transparent;
    border: 0;
    border-left: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: 0;
    color: var(--ga-ink-0, #f2ede4);
    font-family: inherit;
    font-size: var(--ga-text-title, 14px);
    font-weight: 600;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    line-height: 1;
    padding: 0;
  }

  .dim-btn:hover {
    background: var(--ga-sub, #1e1b16);
  }

  .dim-btn:focus-visible {
    outline: 2px solid var(--ga-focus, #8aa4ff);
    outline-offset: -2px;
  }

  .dim-value {
    align-self: stretch;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: var(--ga-text-body, 13px);
    color: var(--ga-ink-0, #f2ede4);
    font-weight: 600;
    min-width: 24px;
    font-variant-numeric: tabular-nums;
    text-align: center;
    border-left: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    background: var(--ga-slot, #060504);
  }

  .stage-toggle {
    margin-left: auto;
    padding: 4px 12px;
    background: #222;
    border: 1px solid #444;
    border-radius: 4px;
    color: var(--text-muted, #888);
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 1px;
    cursor: pointer;
    transition: all 0.15s;
  }

  .stage-toggle:hover {
    border-color: #f90;
    color: #f90;
  }

  .stage-toggle.active {
    background: #f90;
    border-color: #f90;
    color: #000;
  }

  /* ── Stage Presets Bar ── */
  .stage-presets-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 12px;
    border-top: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-bottom: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    background: var(--ga-bar, #100f0d);
    flex-shrink: 0;
  }

  .stage-presets-label {
    font-size: var(--ga-text-eyebrow, 10px);
    font-weight: 700;
    color: var(--ga-ink-2, #89857e);
    text-transform: uppercase;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    flex-shrink: 0;
  }

  .stage-presets-list {
    display: flex;
    gap: 6px;
    overflow-x: auto;
    flex: 1;
  }

  .stage-preset-btn {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    padding: 4px 8px;
    background: var(--ga-card, #16140f);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    color: var(--ga-ink-1, #ada9a2);
    font-size: var(--ga-text-meta, 11px);
    cursor: pointer;
    flex-shrink: 0;
    min-width: 60px;
    transition: background 0.15s, border-color 0.15s, color 0.15s;
  }

  .stage-preset-btn:hover {
    border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24));
    color: var(--ga-ink-0, #f2ede4);
  }

  .stage-preset-btn.active {
    border-color: var(--ga-selection-line, #5278ff);
    background: var(--ga-selection-bg, #1f3170);
    color: var(--ga-selection-ink, #e0e8ff);
  }

  .stage-preset-thumb {
    width: 48px;
    height: 28px;
    object-fit: cover;
    border-radius: 2px;
  }

  .stage-preset-name {
    max-width: 60px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .stage-preset-name-input {
    width: 70px;
    background: var(--ga-slot, #060504);
    border: 1px solid var(--ga-focus, #8aa4ff);
    color: var(--ga-ink-0, #f2ede4);
    border-radius: 3px;
    padding: 1px 4px;
    font-size: var(--ga-text-control, 12px);
    font-family: inherit;
    outline: none;
  }

  .stage-preset-save-btn {
    height: var(--ga-control-h, 26px);
    padding: 0 10px;
    background: transparent;
    border: 1px dashed var(--ga-line-3, rgba(245, 236, 222, 0.24));
    border-radius: var(--ga-r-hard, 5px);
    color: var(--ga-ink-1, #ada9a2);
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
    cursor: pointer;
    flex-shrink: 0;
  }

  .stage-preset-save-btn:hover {
    border-color: var(--ga-ink-2, #89857e);
    color: var(--ga-ink-0, #f2ede4);
  }

  /* Update-active-preset button — outlined cyan, distinct from
     "+ Save" so the destructive overwrite isn't reached by muscle
     memory. Filled on hover to confirm intent. */
  .stage-preset-update-btn {
    height: var(--ga-control-h, 26px);
    padding: 0 10px;
    background: var(--ga-card, #16140f);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    color: var(--ga-ink-0, #f2ede4);
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
    cursor: pointer;
    flex-shrink: 0;
  }
  .stage-preset-update-btn:hover {
    border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24));
  }

  .stage-scope-toggle {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 24px;
    padding: 0;
    border: 1px solid rgba(57, 255, 20, 0.34);
    border-radius: 5px;
    background: rgba(57, 255, 20, 0.06);
    color: #39ff14;
    cursor: pointer;
    flex-shrink: 0;
    filter: drop-shadow(0 0 8px rgba(57, 255, 20, 0.16));
    transition: background 0.14s, border-color 0.14s, box-shadow 0.14s, color 0.14s;
  }
  .stage-scope-toggle:hover {
    background: rgba(57, 255, 20, 0.12);
    border-color: rgba(57, 255, 20, 0.7);
    box-shadow: 0 0 14px rgba(57, 255, 20, 0.24);
  }
  .stage-scope-toggle.global {
    border-color: rgba(57, 255, 20, 0.56);
    background: rgba(57, 255, 20, 0.1);
  }
  .stage-scope-icon {
    width: 16px;
    height: 16px;
    color: inherit;
    overflow: visible;
    filter: drop-shadow(0 0 6px rgba(57, 255, 20, 0.62));
  }
  .stage-scope-icon .scope-stroke {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .stage-scope-icon .scope-fill {
    fill: currentColor;
    opacity: 0.16;
  }
  .stage-preset-scope {
    font-size: 9px;
    font-weight: bold;
    color: color-mix(in srgb, var(--ga-blue-300) 80%, transparent);
    margin-right: 2px;
  }

  /* ── A/B crossfader ──────────────────────────────────────────────── */
  .stage-mix-btn.xfade-toggle.active {
    background: linear-gradient(135deg, rgba(255, 133, 119, 0.3), color-mix(in srgb, var(--ga-blue-200) 30%, transparent));
    border-color: rgba(255, 133, 119, 0.7);
    color: #fff;
    text-shadow: 0 0 8px rgba(255, 133, 119, 0.8);
  }

  /* The bar itself sits flush above the column-headers row */
  .xfade-bar {
    background: linear-gradient(180deg, rgba(20, 20, 28, 0.95), rgba(15, 15, 22, 0.98));
    border: 1px solid color-mix(in srgb, var(--ga-blue-200) 18%, transparent);
    border-radius: 6px;
    padding: 8px 12px 10px;
    margin-bottom: 6px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    box-shadow: 0 4px 18px rgba(0, 0, 0, 0.35);
  }

  .xfade-controls-row {
    display: flex;
    align-items: center;
    gap: 8px;
    justify-content: space-between;
  }

  .xfade-cut-btn {
    background: rgba(255, 255, 255, 0.06);
    border: 1px solid rgba(255, 255, 255, 0.15);
    color: #d4d4d4;
    border-radius: 5px;
    padding: 5px 14px;
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.05em;
    cursor: pointer;
    transition: all 0.15s;
    font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace);
  }
  .xfade-cut-btn:hover {
    background: rgba(255, 133, 119, 0.18);
    color: #fff;
    border-color: rgba(255, 133, 119, 0.4);
  }
  .xfade-cut-btn.cut-a:hover {
    background: linear-gradient(90deg, rgba(255, 133, 119, 0.28), transparent);
  }
  .xfade-cut-btn.cut-b:hover {
    background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--ga-blue-200) 28%, transparent));
  }

  .xfade-transition-selector {
    display: flex;
    align-items: center;
    gap: 4px;
    flex: 1;
    justify-content: center;
  }
  .xfade-trans-arrow {
    background: rgba(255, 255, 255, 0.06);
    border: 1px solid rgba(255, 255, 255, 0.12);
    color: var(--text-secondary, #aaa);
    border-radius: 4px;
    width: 22px;
    height: 24px;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 13px;
    transition: all 0.15s;
  }
  .xfade-trans-arrow:hover { background: rgba(255, 255, 255, 0.12); color: #fff; }
  .xfade-trans-select {
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid color-mix(in srgb, var(--ga-blue-200) 25%, transparent);
    color: #fff;
    border-radius: 4px;
    padding: 4px 8px;
    font-size: 12px;
    font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace);
    text-transform: uppercase;
    letter-spacing: 0.06em;
    min-width: 110px;
    cursor: pointer;
    text-align: center;
  }

  .xfade-curve-select {
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid rgba(255, 255, 255, 0.12);
    color: var(--text-secondary, #aaa);
    border-radius: 4px;
    padding: 4px 8px;
    font-size: 11px;
    font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace);
    cursor: pointer;
  }

  .xfade-fader-row {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 0 4px;
  }
  .xfade-end-label {
    font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace);
    font-size: 12px;
    font-weight: 700;
    color: var(--text-muted, #888);
    min-width: 16px;
    text-align: center;
    transition: color 0.15s, text-shadow 0.15s;
  }
  .xfade-end-label.peaked.xfade-end-a { color: #FF8577; text-shadow: 0 0 8px rgba(255, 133, 119, 0.7); }
  .xfade-end-label.peaked.xfade-end-b { color: var(--ga-blue-200); text-shadow: 0 0 8px color-mix(in srgb, var(--ga-blue-200) 70%, transparent); }

  .xfade-fader {
    flex: 1;
    height: 28px;
    -webkit-appearance: none;
    appearance: none;
    background: linear-gradient(90deg, rgba(255, 133, 119, 0.45), rgba(140, 100, 175, 0.35), color-mix(in srgb, var(--ga-blue-200) 45%, transparent));
    border-radius: 14px;
    outline: none;
    border: 1px solid rgba(255, 255, 255, 0.1);
    cursor: pointer;
    box-shadow: inset 0 2px 6px rgba(0, 0, 0, 0.4);
  }
  .xfade-fader::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    width: 22px;
    height: 32px;
    background: linear-gradient(180deg, #fff, #ddd);
    border: 2px solid #333;
    border-radius: 4px;
    cursor: grab;
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.5), 0 0 12px rgba(255, 255, 255, 0.3);
    margin-top: -2px;
  }
  .xfade-fader::-webkit-slider-thumb:active { cursor: grabbing; }
  .xfade-fader::-moz-range-thumb {
    width: 22px;
    height: 32px;
    background: linear-gradient(180deg, #fff, #ddd);
    border: 2px solid #333;
    border-radius: 4px;
    cursor: grab;
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.5), 0 0 12px rgba(255, 255, 255, 0.3);
  }

  /* Column header tinting when crossfader is on */
  .column-trigger.bank-a {
    background: linear-gradient(180deg, rgba(255, 133, 119, 0.12), transparent);
    border-bottom: 2px solid rgba(255, 133, 119, 0.5);
  }
  .column-trigger.bank-b {
    background: linear-gradient(180deg, color-mix(in srgb, var(--ga-blue-200) 12%, transparent), transparent);
    border-bottom: 2px solid color-mix(in srgb, var(--ga-blue-200) 50%, transparent);
  }
  .column-trigger.bank-divider {
    border-left: 2px solid rgba(255, 255, 255, 0.18);
  }

  /* Cell tinting per bank */
  .clip-cell.cell-bank-a { box-shadow: inset 2px 0 0 rgba(255, 133, 119, 0.18); }
  .clip-cell.cell-bank-b { box-shadow: inset -2px 0 0 color-mix(in srgb, var(--ga-blue-200) 18%, transparent); }
  .clip-cell.cell-bank-divider { border-left: 2px solid rgba(255, 255, 255, 0.18); }
  .clip-cell.cell-bank-dimmed { opacity: 0.45; }

  /* Per-row bank routing pill */
  .bank-pill {
    display: inline-flex;
    margin-left: 6px;
    border: 1px solid rgba(255, 255, 255, 0.15);
    border-radius: 4px;
    overflow: hidden;
    background: rgba(0, 0, 0, 0.25);
  }
  .bank-pill-seg {
    background: transparent;
    border: none;
    color: var(--text-muted, #888);
    font-size: 10px;
    font-weight: 700;
    font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace);
    padding: 3px 6px;
    cursor: pointer;
    transition: background 0.15s, color 0.15s;
    letter-spacing: 0.05em;
  }
  .bank-pill-seg:hover { background: rgba(255, 255, 255, 0.08); color: #fff; }
  .bank-pill-seg.active {
    background: linear-gradient(135deg, rgba(255, 133, 119, 0.3), color-mix(in srgb, var(--ga-blue-200) 30%, transparent));
    color: #fff;
  }
  .bank-pill-seg + .bank-pill-seg { border-left: 1px solid rgba(255, 255, 255, 0.1); }

  /* ─── VJ Video Controls Panel — mirrors LayerPanel mapping-mode video ─── */
  .video-controls-panel {
    margin: 0;
    padding: 8px;
    background: var(--ga-card, #16140f);
    border-radius: 6px;
    border: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07));
  }
  .vt-playback-options { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
  .vt-playback-options .vt-speed { height: var(--ga-control-h, 26px); border-radius: var(--ga-r-hard, 5px); }
  .vt-transport {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    margin-bottom: 8px;
  }
  .vt-btn {
    background: var(--ga-card, #16140f);
    color: var(--ga-ink-1, #ada9a2);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    width: var(--ga-control-h, 26px);
    height: var(--ga-control-h, 26px);
    padding: 0;
    border-radius: var(--ga-r-hard, 5px);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: background 0.15s, color 0.15s;
    flex-shrink: 0;
  }
  .vt-btn:hover:not(:disabled) { border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24)); color: var(--ga-ink-0, #f2ede4); }
  .vt-btn:disabled { opacity: 0.4; cursor: wait; }
  .vt-play {
    background: var(--ga-selection-bg, #1f3170);
    border-color: var(--ga-selection-line, #5278ff);
    color: var(--ga-selection-ink, #e0e8ff);
  }
  .vt-play:hover:not(:disabled) { border-color: var(--ga-selection-ink, #e0e8ff); color: var(--ga-selection-ink, #e0e8ff); }
  .vt-time {
    font-size: var(--ga-text-control, 12px);
    color: var(--ga-ink-2, #89857e);
    font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace);
    margin-left: 4px;
    flex: 1;
    white-space: nowrap;
  }
  .vt-speed {
    background: var(--ga-slot, #060504);
    color: var(--ga-ink-0, #f2ede4);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    font-size: var(--ga-text-control, 12px);
    padding: 0 6px;
    cursor: pointer;
    flex-shrink: 0;
  }
  .vt-speed:hover { border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24)); }

  .vt-timeline {
    position: relative;
    height: 24px;
    background: var(--ga-slot, #060504);
    box-shadow: inset 0 0 0 1px var(--ga-line-2, rgba(245, 236, 222, 0.13));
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
    background: color-mix(in srgb, var(--ga-selection-bg, #1f3170) 55%, transparent);
    border-top: 2px solid color-mix(in srgb, var(--ga-selection-line, #5278ff) 60%, transparent);
    border-bottom: 2px solid color-mix(in srgb, var(--ga-selection-line, #5278ff) 60%, transparent);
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
    background: var(--ga-selection-line, #5278ff);
    border-radius: 1px;
  }
  .vt-trim-handle:hover { background: color-mix(in srgb, var(--ga-selection-line, #5278ff) 30%, transparent); }
  .vt-trim-handle:hover::after { background: var(--ga-selection-ink, #e0e8ff); }


  /* Per-clip transform section — sits below the trim/playback row.
     Compact rows with label + range + numeric readout. */
  .vt-transform {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07));
  }
  .vt-section-title {
    font-size: var(--ga-text-eyebrow, 10px);
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    color: var(--ga-ink-2, #89857e);
    margin-bottom: 2px;
  }
  .vt-tf-row {
    display: grid;
    grid-template-columns: 56px 1fr 44px;
    align-items: center;
    gap: 8px;
  }
  .vt-tf-label {
    font-size: var(--ga-text-control, 12px);
    color: var(--ga-ink-1, #ada9a2);
  }
  .vt-tf-num {
    font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace);
    font-size: var(--ga-text-meta, 11px);
    font-variant-numeric: tabular-nums;
    color: var(--ga-ink-1, #ada9a2);
    text-align: right;
  }
  .vt-tf-row input[type="range"] {
    width: 100%;
    accent-color: var(--ga-selection-line, #5278ff);
  }
  .vt-tf-select {
    background: rgba(255, 255, 255, 0.05);
    border: 1px solid rgba(255, 255, 255, 0.1);
    color: var(--text-primary, #ddd);
    padding: 3px 6px;
    border-radius: 3px;
    font-size: 11px;
    cursor: pointer;
    width: 100%;
  }
  .vt-tf-toggle-row {
    grid-template-columns: 56px 1fr;
  }
  .vt-toggle-btn {
    width: 100%;
    height: var(--ga-control-h-sm, 22px);
    border-radius: var(--ga-r-hard, 5px);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    background: var(--ga-card, #16140f);
    color: var(--ga-ink-1, #ada9a2);
    font-family: inherit;
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
    cursor: pointer;
  }
  .vt-toggle-btn:hover { border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24)); color: var(--ga-ink-0, #f2ede4); }
  .vt-toggle-btn.active {
    border-color: var(--ga-selection-line, #5278ff);
    background: var(--ga-selection-bg, #1f3170);
    color: var(--ga-selection-ink, #e0e8ff);
  }
  .vt-audio-note {
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-2, #89857e);
    font-style: italic;
  }
  .vt-tf-reset {
    margin-top: 4px;
    background: rgba(255, 255, 255, 0.05);
    border: 1px solid rgba(255, 255, 255, 0.1);
    color: var(--text-secondary, #aaa);
    padding: 5px;
    border-radius: 3px;
    font-size: 11px;
    cursor: pointer;
  }
  .vt-tf-reset:hover {
    background: rgba(255, 255, 255, 0.1);
    color: #fff;
  }
</style>
