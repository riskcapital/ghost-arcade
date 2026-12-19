<script lang="ts">
  import { copiedShaderParams, copyableValues, pastableValues } from '../stores/shaderParamClipboard';
  import { prepareVideoImport } from '../video/videoImport';
  import { AUDIO_FILE_HINT, mediaFileKind, VIDEO_FILE_ACCEPT } from '../media/mediaFileKind';
  import { configureSourceVideoElement } from '../media/sourceVideoElement';
  import { onMount, onDestroy, tick } from 'svelte';
  import { midiStore } from '../midi/midiStore';
  import { vjClipLauncher, type VJClip } from '../stores/vjClipLauncher';
  import { get, writable, type Writable } from 'svelte/store';
  import { project, selectedLayerId, selectedLayerIds, selectedLayer, layers } from '../stores/layers';
  import MusicMotionControl from './MusicMotionControl.svelte';
  import MusicMotionMark from './MusicMotionMark.svelte';
  import { isMusicMotionInput, shaderIsMusicMotionReady } from '../audio/musicMotion';
  import { activeMediaTargetLayerIds, applyToMediaTargets } from '../media/mediaTargeting';
  import { runAsOneStep } from '../stores/historyHooks';
  import PluginIcon from './PluginIcon.svelte';
  import VideoDecodeBadge from './VideoDecodeBadge.svelte';
  import { clipFilePath } from '../vj/clipFiles';
  import { keyframeTimeline } from '../stores/keyframeTimeline';
  import { mediaLibrary, type MediaItem } from '../stores/media';
  import { shaderLibrary, type SavedShader } from '../stores/shaderLibrary';
  import { showToast } from '../stores/errorToast';
  import { phoneScanLibrary } from '../stores/phoneScans';
  import MediaTrayScans from './MediaTrayScans.svelte';
  import MediaTraySpecters from './MediaTraySpecters.svelte';
  import MediaTrayMapBlocks from './MediaTrayMapBlocks.svelte';
  import { apparitionAvailable } from '$lib/features';
  import { MAP_BLOCKS_LOOKS } from '../forge/mapBlocks';
  import { mapBlocksPresets } from '../stores/mapBlocksPresets';
  import type { MediaSource, ISFInputDef, ImageInputRef, JSAnimationSource, VideoPlaybackMode, MediaTrayFolder, IntegratedEffectSource, IntegratedEffectType } from '../types';
  import { generateUUID } from '../types';
  import { videoLibrary, type SavedVideo } from '../stores/videoLibrary';
  import { armNativeLibraryVideo } from '../sync/nativeRendererSync';
  import { isPhoneFeedUri, listedPhoneFeeds, phoneFeedMediaId, phoneFeedStatusLabel, phoneFeedUri, phoneFeeds, stopPhoneFeedFromDesktop, type PhoneFeedKey, type PhoneFeedSummary } from '../mobile/phoneFeeds';
  import { parseISF, getInputDefault } from '../isf/parser';
  import { generateCachedThumbnail as generateShaderThumbnail } from '../isf/thumbnail';
  import { estimateShaderLoadRating, type ShaderLoadRating } from '../isf/loadRating';
  import { appendNativeVideoSegment, createLoopWithResult, runtimeVideoUrlToPath, type LoopProgress, type LoopTransitionType, LOOP_TRANSITIONS, LOOP_TRANSITION_GROUPS } from '../utils/videoLoop';
  import { downloadRecording } from '../recording/recorder';
  import { generateOmniVideo, type OmniModel } from '../api/ai-client';
  import { settings } from '../stores/settings';
  import { DEFAULT_APPARITION_SHADER_ID } from '../forge/apparition';
  import { TRAY_TAB_ORDER, TRAY_TAB_ALIASES, type TrayTab } from '../control/trayTabs';
  import { MEDIA_TRAY_REVEAL_EVENT, type MediaTrayRevealDetail } from './show/timeline/clipMenuActions';
  import { activeBlock, replaceActiveBlockMedia, setBlockShaderValue, setBlockShaderValues, setBlockShaderImageInput, setBlockSketchParam } from '../show/tracks/showBlockEdit';
  import { placeOnSelectedGroupRow } from './show/timeline/groupRowUi';
  import { captureJSAnimationThumbnail as captureJSAnimationThumbnailInIframe, jsAnimationWalled, updateJSAnimationParams } from '../renderer/js-animation';
  import { singlePlayablePage } from '../p5sketch/wrapSketch';
  import { jsAnimationFromHtml } from '../renderer/jsAnimationPage';
  import { confirmDeleteIfSafeMode } from '../utils/safeMode';
  // Tier-related imports removed — FluidGen plugin always available.
  import AIShaderGenerator from './AIShaderGenerator.svelte';
  import AIVideoGenerator from './AIVideoGenerator.svelte';
  import P5SketchImport from './P5SketchImport.svelte';
  import { BUILT_IN_SKETCH_PREFIX, onSketchSaved, openSketchEditor, sourceBelongsToItem, type SketchSaved } from '../sketchEditor/sketchEditorStore';
  import { sketchWithFiles } from '../sketchEditor/sketchFiles';
  import { importSketch, type ImportedSketch } from '../p5import/importSketch';
  import { localFilesFromList, looksLikeSketch, sketchFromLocalFiles, takeDroppedFiles, type LocalFile } from '../p5import/localFiles';
  import { sketchFromZip } from '../p5import/zip';
  import type { P5Sketch } from '../p5sketch/files';
  import { loadSketches, removeSketch, saveSketch, updateSketch, sketchLibraryChanges, type StoredSketch } from '../stores/sketchLibrary';
  import { looksLikePluginFile, pluginJsSource, PLUGIN_MAX_BYTES } from '../community/pluginManifest';
  import { sha256Hex } from '../community/catalogV2';
  import { REMOVED_FOR_SAFETY, removedForSafetyMessage, safetyList } from '../community/blocklist';
  import ShaderLibrary from './ShaderLibrary.svelte';
  import * as THREE from 'three';
  import { liveParamsTick, liveLayerValue } from '../audio/liveParams';
  import { modulationStore, setParamModSource, setParamModAmount, updateParamMod, setBaseValue, registerParamRanges, modKeyShader, hasModRange, rangeWithRestAt, type ModSource, type ParamModulation } from '../audio/modulation';
  import ModTray, { modSourceLabel } from './ModTray.svelte';
  import JsDriveButton from './JsDriveButton.svelte';
  import { pageWantsKeyboard } from '../renderer/jsKeyboardDrive';
  import { mediaTrayShaders } from '../stores/mediaTrayShaders';
  import { createDurableAssetRefFromFile, createAssetRefFromGeneratedBlob } from '../storage/assetRegistry';
  import { listScreenCaptureSources, screenCaptureSourcePickerAvailable, type ScreenCaptureSource } from '$lib/capture/screenSources';
  // Built-in Three.js / p5.js animations — auto-discovered from
  // public/threejs/ at build time by the vite plugin (see vite.config.ts).
  // Add a folder there, rebuild, it appears in the JS tab automatically.
  // @ts-expect-error virtual module supplied by vite plugin
  import bundledThreeJSItems from 'virtual:threejs-bundles';

  // Module-level shader cache — survives component remounts
  const _win = window as any;
  if (!_win.__shaderCache) _win.__shaderCache = { shaders: null as ShaderItem[] | null, loading: false };
  const shaderCache = _win.__shaderCache;
  let mediaTrayDestroyed = false;
  let shaderCacheWaitInterval: ReturnType<typeof setInterval> | null = null;
  let resolveShaderCacheWait: (() => void) | null = null;

  // Hidden shaders persistence
  const HIDDEN_SHADERS_KEY = 'ghost-arcade-hidden-shaders';
  let hiddenShaders: Set<string> = new Set(
    JSON.parse(localStorage.getItem(HIDDEN_SHADERS_KEY) || '[]')
  );

  // Shader library modal state
  let showShaderLibrary = false;

  // Tray state
  export let isOpen = false;
  export let embedded = false;
  export let vjMode = false;
  export let onVJAddPayload: ((payload: VJTrayAddPayload) => void) | null = null;
  export let onVJLiveSourcesChange: ((sources: VJTrayLiveSourcePayload[]) => void) | null = null;
  export let isVJLiveSourceInUse: ((sourceId: string) => boolean) | null = null;
  /** Picking for something other than the deck (a clip's visuals): the cards'
   *  hover text, and only the media tabs (no live sources, plugins or scans). */
  export let pickTitle: string | null = null;

  // Active tab: FX opens first (with Shaders / Specters / Map Blocks toggles inside).
  type MediaTrayTabId = Exclude<TrayTab, 'specters' | 'blocks'> | 'scans';
  type FxLibraryMode = 'isf' | 'specters' | 'blocks';
  let activeTab: MediaTrayTabId = 'shaders';
  let fxMode: FxLibraryMode = 'isf';
  const BUILTIN_MAP_BLOCKS_COUNT = MAP_BLOCKS_LOOKS.filter((l) => l.featured).length;
  $: mapBlocksCount = BUILTIN_MAP_BLOCKS_COUNT + $mapBlocksPresets.length;
  // Specters and Map Blocks are drawn by the Apparition engine: without it their tabs fade out.
  const engineReady = apparitionAvailable();

  // --- Plugin System (Integrated) ---
  import { getAllPlugins, getPlugin, type PluginManifest } from '../plugins/registry';
  import { isNativePluginId } from '$lib/renderer/nativePluginInventory';
  import { addonAccess, addonsStatus, addonTierLabel, addonUsable, offerAddon } from '$lib/addons/addonAccess';
  import AddonLock from './addons/AddonLock.svelte';

  // Ghost 2.0 intentionally exposes only plugins with an enabled native graph.
  $: availablePlugins = getAllPlugins().filter((plugin) => isNativePluginId(plugin.id));

  type VJTrayLiveSourcePayload = {
    id: string;
    type: 'live-source';
    sourceType: 'spout' | 'webcam' | 'capture' | 'ndi' | 'phone';
    /** A paired phone's feed (sourceType 'phone'). */
    phoneFeedKey?: PhoneFeedKey;
    name: string;
    status: 'disconnected' | 'connecting' | 'live';
    stream?: MediaStream;
    videoEl?: HTMLVideoElement;
    thumbnail?: string;
    spoutSenderName?: string;
    ndiSourceName?: string;
  };

  type VJTrayPluginPayload = {
    id: string;
    type: 'effect';
    name: string;
    pluginName: string;
    src: string;
    effectType: IntegratedEffectType;
    effectSource: IntegratedEffectSource;
  };

  type VJTrayCreatorPayload = {
    /** 'gpu-shader' | 'text-creator' | 'performer', or a Specter card's id. */
    id: string;
    type: 'gpu' | 'text' | 'synthvision';
    name: string;
    src: string;
    /** GPU cells only: the shader to start on instead of the default. */
    shaderId?: string;
    /** Specter cards: the Look to start on, the card's picture, a preset's settings. */
    lookId?: string;
    thumbnail?: string;
    params?: Record<string, any>;
  };

  type VJTrayMediaPayload = {
    id: string;
    type: 'shader' | 'video' | 'image' | 'threejs' | 'p5js';
    name: string;
    src: string;
    thumbnail?: string;
    shaderCode?: string;
    shaderInputs?: ISFInputDef[];
    shaderValues?: Record<string, any>;
    shaderImageInputs?: Record<string, ImageInputRef | null>;
    jsAnimation?: JSAnimationSource;
    _assetRef?: any;
    durationSeconds?: number;
    videoWidth?: number;
    videoHeight?: number;
  };

  type VJTrayMapBlocksPayload = {
    id: string;
    type: 'map-blocks';
    name: string;
    src?: string;
    mapBlocksContent: unknown;
    mapBlocksLookId?: string;
  };

  type VJTrayAddPayload = VJTrayLiveSourcePayload | VJTrayPluginPayload | VJTrayCreatorPayload | VJTrayMediaPayload | VJTrayMapBlocksPayload;

  // Apply an integrated plugin to the selected layer
  async function applyPluginToLayer(plugin: PluginManifest) {
    // No tier gate in OSS build — every plugin is available to everyone.
    await applySourceToTargetMediaLayers((layerId) => {
      const newSource: MediaSource = {
        id: `plugin-${plugin.id}-${layerId}-${Date.now()}`,
        type: 'effect',
        name: plugin.name,
        src: `plugin://${plugin.id}`,
        effectSource: {
          effectType: plugin.effectType,
          ...plugin.defaultSourceParams,
        },
      };
      console.log('[MediaTray] Applying plugin:', plugin.name, 'effectType:', plugin.effectType);
      project.setLayerSource(layerId, newSource);
    });
  }

  // --- Live Sources State ---
  interface LiveSource {
    id: string;
    name: string;
    type: 'spout' | 'webcam' | 'capture' | 'ndi' | 'depth';
    status: 'disconnected' | 'connecting' | 'live';
    deviceId?: string; // For webcam/capture device selection
    stream?: MediaStream;
    videoEl?: HTMLVideoElement;
    thumbnail?: string;
    spoutSenderName?: string; // Spout sender name for direct receiver in Canvas.svelte
    ndiSourceName?: string; // NDI sender name for direct receiver in Canvas.svelte
    nativeSessionId?: string;
  }

  let liveSources: LiveSource[] = [];
  let availableWebcams: Array<{ id: string; name: string }> = [];
  let nativeCaptureAvailable = !isDesktopApp;
  let nativeCaptureChecked = !isDesktopApp;
  let nativeCaptureHint = 'Native camera and screen capture unavailable';
  let availableSpoutSenders: string[] = []; // Populated from spout store
  let sourcesInitialized = false;
  let showSpoutPicker = false;
  let showNdiPicker = false;

  interface NdiDetectedSource {
    name: string;
    url?: string;
  }

  let ndiSources: NdiDetectedSource[] = [];
  let ndiAvailable = false;
  let ndiChecked = false;
  let ndiScanning = false;
  let ndiScanInterval: ReturnType<typeof setInterval> | null = null;
  let lastVJLiveSourcesSignature = '';
  let ndiStatusHint = 'Open an NDI® sender in another app on this machine or network';

  // Check if running in desktop app (Electron)
  import { invoke as bridgeInvoke, isDesktopApp, getTextureShareLabel, getNdiBridge, isMac, isWindows } from '$lib/bridge';
  import { forgetLiveCaptureSession, liveCaptureImportStates, liveCaptureStatusLabel } from '$lib/renderer/liveCaptureImportState';
  const tsLabel = getTextureShareLabel();
  import { spoutSenders, textureShareInfo, scanSpoutSenders } from '$lib/stores/spout';
  const isDesktop = isDesktopApp || (typeof window !== 'undefined' && !!window.__ELECTRON__);

  function liveSourceIsUsedByLayer(source: LiveSource): boolean {
    if (vjMode && isVJLiveSourceInUse?.(source.id)) return true;
    return liveSourceInUse(source);
  }

  /** Whether a mapping layer or any VJ clip (any block, either deck, playing
   *  or in a cell) shows this source. Reads only the stores, so it still
   *  answers after every tray has unmounted. */
  function liveSourceInUse(source: LiveSource): boolean {
    const candidates = new Set([
      `live://${source.type}/${source.id}`,
      `live://spout/${source.id}`,
      `live://ndi/${source.id}`,
    ]);
    const usedByLayer = get(layers).some(layer => {
      const layerSource = layer.source;
      if (!layerSource) return false;
      if (layerSource.videoElement && source.videoEl && layerSource.videoElement === source.videoEl) return true;
      return candidates.has(layerSource.src);
    });
    if (usedByLayer) return true;
    // VJ Spout and NDI clips name the sender rather than the source.
    const sender = source.spoutSenderName || source.ndiSourceName;
    if (sender) candidates.add(sender);
    const usedByClip = (clip: VJClip | null | undefined) => !!clip && (
      (!!source.videoEl && clip.videoElement === source.videoEl)
      || candidates.has(clip.src)
      || (!!clip.spoutSource && candidates.has(clip.spoutSource))
      || (!!clip.ndiSource?.senderName && candidates.has(clip.ndiSource.senderName)));
    const vj = get(vjClipLauncher);
    const grids = [vj.clipGrid, vj.bankBClipGrid, ...vj.blocks.flatMap(block => [block.clipGrid, block.bankBClipGrid ?? []])];
    return grids.some(grid => grid.some(row => row.some(usedByClip)))
      || [...vj.layerStates, ...vj.bankBLayerStates].some(layer => usedByClip(layer.activeClip));
  }

  // A capture that a layer or VJ clip still shows keeps running when its tray
  // unmounts (the editor sidebar swaps this tray out; VJ's copy goes when VJ
  // closes). It waits here, on the window like the recordings below, until a
  // tray of the same kind mounts and takes it back, or until nothing uses it
  // and it is stopped. A list inside the unmounted tray could never stop it.
  type ParkedLiveSource = { source: LiveSource; vjMode: boolean };
  const liveSourceShared: {
    parked: ParkedLiveSource[];
    check: ReturnType<typeof setTimeout> | null;
    unwatch: (() => void) | null;
  } = (_win.__mediaTrayLiveSources ??= { parked: [], check: null, unwatch: null });

  function parkLiveSources(sources: LiveSource[]) {
    if (!sources.length) return;
    const ids = new Set(sources.map(source => source.id));
    liveSourceShared.parked = [
      ...liveSourceShared.parked.filter(entry => !ids.has(entry.source.id)),
      ...sources.map(source => ({ source, vjMode })),
    ];
    watchParkedLiveSources();
  }

  function adoptParkedLiveSources() {
    const mine = liveSourceShared.parked.filter(entry => entry.vjMode === vjMode);
    if (!mine.length) return;
    liveSourceShared.parked = liveSourceShared.parked.filter(entry => entry.vjMode !== vjMode);
    if (!liveSourceShared.parked.length) unwatchParkedLiveSources();
    const adopted = mine.map(entry => entry.source).filter(source => !liveSources.some(existing => existing.id === source.id));
    if (adopted.length) {
      liveSources = [...liveSources, ...adopted];
      notifyVJLiveSourcesChanged();
    }
  }

  // Check a moment after a change rather than on every write: the project is
  // written every frame while modulation runs.
  function watchParkedLiveSources() {
    if (liveSourceShared.unwatch || !liveSourceShared.parked.length) return;
    const schedule = () => {
      if (liveSourceShared.check === null) liveSourceShared.check = setTimeout(checkParkedLiveSources, 250);
    };
    const stops = [layers.subscribe(schedule), vjClipLauncher.subscribe(schedule), sourceRecActive.subscribe(schedule)];
    liveSourceShared.unwatch = () => stops.forEach(stop => stop());
  }

  function unwatchParkedLiveSources() {
    liveSourceShared.unwatch?.();
    liveSourceShared.unwatch = null;
    if (liveSourceShared.check !== null) clearTimeout(liveSourceShared.check);
    liveSourceShared.check = null;
  }

  function checkParkedLiveSources() {
    liveSourceShared.check = null;
    const recording = get(sourceRecActive);
    const stopped = new Set<string>();
    liveSourceShared.parked = liveSourceShared.parked.filter(({ source }) => {
      if (recording[source.id] || liveSourceInUse(source)) return true;
      disposeLiveSource(source);
      stopped.add(source.id);
      return false;
    });
    const listed = _win.__ghostVJMediaTrayLiveSources;
    if (stopped.size && Array.isArray(listed)) {
      _win.__ghostVJMediaTrayLiveSources = listed.filter((payload: { id: string }) => !stopped.has(payload.id));
    }
    if (!liveSourceShared.parked.length) unwatchParkedLiveSources();
  }

  function disposeLiveSource(source: LiveSource) {
    try { source.stream?.getTracks().forEach(track => { track.onended = null; track.stop(); }); } catch {}
    if (source.videoEl) {
      try { source.videoEl.pause(); } catch {}
      try { source.videoEl.srcObject = null; } catch {}
      try { source.videoEl.removeAttribute('src'); } catch {}
      try { source.videoEl.load(); } catch {}
    }
    if (source.type === 'spout' && isDesktop) {
      const senderName = source.spoutSenderName || source.name.replace(`${tsLabel}: `, '').replace('Spout: ', '');
      bridgeInvoke('spout_stop_receiver', { senderName })
        .catch((err: any) => console.warn(`Failed to stop ${tsLabel} receiver:`, err));
    }
    if (source.type === 'ndi') {
      const senderName = source.ndiSourceName || source.name.replace('NDI: ', '');
      getNdiBridge()?.destroyReceiver?.(senderName).catch((err: any) => console.warn('Failed to stop NDI receiver:', err));
    }
    if ((source.type === 'webcam' || source.type === 'capture') && source.nativeSessionId && isDesktop) {
      bridgeInvoke('native_live_capture_stop', { sessionId: source.nativeSessionId })
        .catch((err: any) => console.warn('Failed to stop native live source:', err));
      forgetLiveCaptureSession(source.nativeSessionId);
    }
  }

  function disposeUnusedLiveSources() {
    const recording = get(sourceRecActive);
    const retained: LiveSource[] = [];
    for (const source of liveSources) {
      // A take in flight keeps its source: stopping the tracks here would end
      // the recorder and write out a truncated clip.
      if (recording[source.id] || liveSourceIsUsedByLayer(source)) {
        retained.push(source);
      } else {
        disposeLiveSource(source);
      }
    }
    liveSources = retained;
    notifyVJLiveSourcesChanged();
  }

  function vjLiveSourcePayload(source: LiveSource): VJTrayLiveSourcePayload {
    return {
      id: source.id,
      type: 'live-source',
      // Depth cameras are not offered to the VJ decks yet (filtered out).
      sourceType: source.type as Exclude<LiveSource['type'], 'depth'>,
      name: source.name,
      status: source.status,
      stream: source.stream,
      videoEl: source.videoEl,
      thumbnail: source.thumbnail,
      spoutSenderName: source.spoutSenderName,
      ndiSourceName: source.ndiSourceName,
    };
  }

  function vjPluginPayload(plugin: PluginManifest): VJTrayPluginPayload {
    const effectSource = {
      effectType: plugin.effectType,
      ...plugin.defaultSourceParams,
    } as IntegratedEffectSource;
    return {
      id: plugin.id,
      type: 'effect',
      name: plugin.name,
      pluginName: plugin.name,
      src: `plugin://${plugin.id}`,
      effectType: plugin.effectType,
      effectSource,
    };
  }

  function vjCreatorPayload(type: 'gpu' | 'text' | 'synthvision' | 'kinect' | 'apparition'): VJTrayCreatorPayload {
    if (type === 'apparition') return { id: 'apparition-3d', type: 'gpu', name: 'Apparition 3D', src: 'gpu-layer', shaderId: DEFAULT_APPARITION_SHADER_ID };
    // Kinect: a GPU cell on Depth FX, which the core draws from the Kinect itself.
    if (type === 'kinect') return { id: 'gpu-shader', type: 'gpu', name: 'Kinect', src: 'gpu-layer', shaderId: KINECT_SHADER_ID };
    if (type === 'gpu') return { id: 'gpu-shader', type: 'gpu', name: 'GPU Shader', src: 'gpu-layer' };
    if (type === 'text') return { id: 'text-creator', type: 'text', name: 'Text Creator', src: 'text-layer' };
    return { id: 'performer', type: 'synthvision', name: 'Performer', src: 'performer' };
  }

  function notifyVJLiveSourcesChanged() {
    if (!vjMode) return;
    const payloads = [...liveSources.filter(source => source.type !== 'depth').map(vjLiveSourcePayload), ...phoneFeedSources.map(phoneFeedPayload)];
    (window as any).__ghostVJMediaTrayLiveSources = payloads;
    if (!onVJLiveSourcesChange) return;
    const signature = liveSources
      .map((source) => [
        source.id,
        source.type,
        source.status,
        source.name,
        !!source.videoEl,
        source.spoutSenderName ?? '',
        source.ndiSourceName ?? '',
      ].join(':'))
      .concat(phoneFeedSources.map((feed) => `phone:${feed.key}:${feed.phase}:${feed.sessionId}`))
      .join('|');
    if (signature === lastVJLiveSourcesSignature) return;
    lastVJLiveSourcesSignature = signature;
    onVJLiveSourcesChange(payloads);
  }

  // Feeds a paired phone sends (Dual Camera, depth map, point cloud, …), each
  // listed by name beside the other live sources. Changes on state
  // transitions only.
  $: phoneFeedSources = listedPhoneFeeds($phoneFeeds);
  $: liveSourceCount = liveSources.filter(s => s.status === 'live').length + phoneFeedSources.filter(f => f.phase === 'live').length;

  function phoneFeedPayload(feed: PhoneFeedSummary): VJTrayLiveSourcePayload {
    return {
      id: phoneFeedMediaId(feed.key),
      type: 'live-source',
      sourceType: 'phone',
      phoneFeedKey: feed.key,
      name: feed.label,
      status: feed.phase === 'live' || feed.phase === 'stalled' ? 'live' : 'connecting',
      thumbnail: feed.thumbnail || undefined,
    };
  }

  /** Placed like any live source: on the VJ deck, or on the selected layers. */
  function addPhoneFeedToCurrentMode(feed: PhoneFeedSummary) {
    if (vjMode) {
      notifyVJLiveSourcesChanged();
      onVJAddPayload?.(phoneFeedPayload(feed));
      return;
    }
    const targetIds = getTargetMediaLayerIds();
    if (targetIds.length === 0) {
      alert('Please select one or more media layers first');
      return;
    }
    void applyToMediaTargets(targetIds, (layerId) => {
      project.setLayerSource(layerId, {
        id: `${phoneFeedMediaId(feed.key)}-${layerId}-${Date.now()}`,
        type: 'video',
        src: phoneFeedUri(feed.key),
        name: feed.label,
        isPlaying: true,
        mirrorX: false,
      });
    });
  }

  function onPhoneFeedCardDragStart(feed: PhoneFeedSummary, e: DragEvent) {
    if (!vjMode || !e.dataTransfer) return;
    const payload = phoneFeedPayload(feed);
    (window as any).__ghostVJMediaTrayDragPayload = payload;
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData('application/x-ghost-media-source', JSON.stringify(payload));
    e.dataTransfer.setData('application/x-ghost-vj-clip', JSON.stringify({ type: 'live-source', id: payload.id, pluginName: payload.name }));
    e.dataTransfer.setData('text/plain', payload.id);
  }

  $: phoneFeedSources, notifyVJLiveSourcesChanged();

  // Subscribe to global Spout sender list
  $: availableSpoutSenders = $spoutSenders;
  $: textureShareUnavailable = !!$textureShareInfo && !$textureShareInfo.available;
  $: textureShareStatusHint = textureShareUnavailable
    ? ($textureShareInfo?.error || `${tsLabel} native addon unavailable`)
    : `Open a ${tsLabel} sender in another app`;

  type NativeLiveTextureInfo = {
    available?: boolean;
    width?: number;
    height?: number;
    handle?: unknown;
  } | null | undefined;

  function hasNativeLiveFrame(info: NativeLiveTextureInfo): boolean {
    return !!info?.available
      && Number(info.width || 0) > 0
      && Number(info.height || 0) > 0
      && info.handle !== undefined
      && info.handle !== null;
  }

  async function waitForNativeLiveFrame(
    receive: () => Promise<NativeLiveTextureInfo>,
    timeoutMs = 12_000,
  ): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        if (hasNativeLiveFrame(await receive())) return true;
      } catch {
        // The receiver may still be waiting for permission or its first frame.
      }
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    return false;
  }

  function setLiveSourceStatus(id: string, status: LiveSource['status']) {
    liveSources = liveSources.map(source => source.id === id ? { ...source, status } : source);
  }

  // Enumerate webcams
  async function enumerateWebcams() {
    if (isDesktop) {
      try {
        const availability = await bridgeInvoke<{ available?: boolean; error?: string }>('native_live_capture_available');
        nativeCaptureChecked = true;
        nativeCaptureAvailable = !!availability?.available;
        nativeCaptureHint = availability?.error || 'Native camera and screen capture unavailable';
        if (!availability?.available) {
          // Surfaced on the disabled Webcam/Capture buttons as a tooltip —
          // log it too, because a disabled button with no explanation is
          // indistinguishable from a missing feature.
          console.warn(`[MediaTray] native capture unavailable: ${nativeCaptureHint}`);
          availableWebcams = [];
          return;
        }
        const devices = await bridgeInvoke<Array<{ id?: string; name?: string }>>('native_live_capture_list_cameras');
        availableWebcams = (Array.isArray(devices) ? devices : [])
          .map((device) => ({ id: String(device?.id || ''), name: String(device?.name || 'Camera') }))
          .filter((device) => !!device.id);
        console.log(
          `[MediaTray] native capture available=${nativeCaptureAvailable} cameras=${availableWebcams.length}`
          + `${availableWebcams.length ? ` (${availableWebcams.map((c) => c.name).join(', ')})` : ''}`,
        );
      } catch (err) {
        console.warn('Could not enumerate native cameras:', err);
        nativeCaptureChecked = true;
        nativeCaptureAvailable = false;
        nativeCaptureHint = err instanceof Error ? err.message : String(err);
        availableWebcams = [];
      }
      return;
    }
    try {
      // Request permission first
      const tempStream = await navigator.mediaDevices.getUserMedia({ video: true });
      tempStream.getTracks().forEach(t => t.stop());
      const devices = await navigator.mediaDevices.enumerateDevices();
      availableWebcams = devices
        .filter(d => d.kind === 'videoinput')
        .map(d => ({ id: d.deviceId, name: d.label || 'Camera' }));
    } catch (err) {
      console.warn('Could not enumerate webcams:', err);
      availableWebcams = [];
    }
  }

  // Kinect v1 (depth camera): the render core runs it through its ga-depthd
  // helper, so there is nothing to open here. One card per picture: depth
  // (false colour), the body mask, and the colour camera. The id is
  // `<device>/<view>`, so the layer source is `live://depth/<device>/<view>`.
  function addKinectSources() {
    const views: Array<[string, string]> = [['depth', 'Kinect · Depth'], ['mask', 'Kinect · Body mask'], ['color', 'Kinect · Colour']];
    const added = views
      .map(([view, name]) => ({ id: `0/${view}`, name, type: 'depth' as const, status: 'live' as const }))
      .filter(source => !liveSources.some(existing => existing.id === source.id));
    if (!added.length) {
      showToast('The Kinect sources are already in the list.', 'info');
      return;
    }
    liveSources = [...liveSources, ...added];
    showToast('Kinect added: double-click a card to put it on the selected layer.', 'info');
  }

  // The body mask is everything nearer than the learned room by 12 cm (and
  // inside 0.4–3 m). Until a background is learned it is the distance window
  // alone.
  async function learnKinectBackground(source: LiveSource) {
    const device = Number(source.id.split('/')[0]) || 0;
    try {
      await bridgeInvoke('native_renderer_depth_learn_background', { device });
      showToast('Learning the background for 1.5 s: keep out of view.', 'info');
    } catch (err) {
      showToast((err as Error)?.message || 'Could not learn the background.', 'error');
    }
  }

  // Start a webcam source
  async function startWebcam(deviceId?: string) {
    if (isDesktop) {
      const sessionId = generateUUID();
      const selected = availableWebcams.find(device => device.id === deviceId);
      try {
        const result = await bridgeInvoke<{ ok?: boolean; error?: string }>('native_live_capture_start_camera', {
          sessionId,
          deviceId: deviceId || '',
        });
        if (!result?.ok) throw new Error(result?.error || 'Native camera did not start');
        const source: LiveSource = {
          id: sessionId,
          name: selected?.name || 'Webcam',
          type: 'webcam',
          status: 'connecting',
          deviceId,
          nativeSessionId: sessionId,
        };
        liveSources = [...liveSources, source];
        const ready = await waitForNativeLiveFrame(() =>
          bridgeInvoke<NativeLiveTextureInfo>('native_live_capture_texture_info', { sessionId })
        );
        setLiveSourceStatus(source.id, ready ? 'live' : 'disconnected');
        if (!ready) {
          await bridgeInvoke('native_live_capture_stop', { sessionId }).catch(() => {});
          showToast('Camera started but did not produce a native frame.', 'error');
        }
      } catch (err) {
        console.error('Failed to start native webcam:', err);
        showToast((err as Error)?.message || 'Could not start camera.', 'error');
      }
      return;
    }
    const constraints: MediaStreamConstraints = {
      video: deviceId ? { deviceId: { exact: deviceId } } : true,
      audio: false,
    };
    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      const videoTrack = stream.getVideoTracks()[0];
      const label = videoTrack.label || 'Webcam';
      const videoEl = document.createElement('video');
      videoEl.srcObject = stream;
      videoEl.muted = true;
      videoEl.playsInline = true;
      videoEl.autoplay = true;
      await videoEl.play();

      const source: LiveSource = {
        id: generateUUID(),
        name: label,
        type: 'webcam',
        status: 'live',
        deviceId: deviceId || videoTrack.getSettings().deviceId,
        stream,
        videoEl,
      };
      liveSources = [...liveSources, source];
    } catch (err) {
      console.error('Failed to start webcam:', err);
    }
  }

  // ── Screen / window capture chooser ─────────────────────────────────
  // The Capture button now opens a modal that lists every screen + every
  // open application window with a thumbnail preview. The user picks one
  // and we start a getUserMedia stream pinned to that desktopCapturer
  // source id — no reliance on platform getDisplayMedia pickers (which
  // pre-Win11 24H2 / pre-macOS 15 don't exist or only show whole-screen).
  //
  // If the IPC isn't available (web build, missing electronAPI) we fall
  // back to the old getDisplayMedia path so non-Electron contexts at least
  // still work.

  type ScreenSource = ScreenCaptureSource;

  let screenPickerOpen = false;
  let screenPickerSources: ScreenSource[] = [];
  let screenPickerLoading = false;

  async function startScreenCapture() {
    // Non-Electron context: keep the old behaviour so the app still runs in browsers.
    if (!screenCaptureSourcePickerAvailable()) {
      if (isDesktop) {
        showToast(nativeCaptureHint, 'error');
        return;
      }
      return startScreenCaptureBrowserFallback();
    }

    screenPickerOpen = true;
    screenPickerLoading = true;
    screenPickerSources = [];
    try {
      screenPickerSources = await listScreenCaptureSources();
    } catch (err) {
      console.error('Failed to enumerate screen sources:', err);
      screenPickerSources = [];
      showToast('Could not list screen capture sources.', 'error');
    } finally {
      screenPickerLoading = false;
    }
  }

  function closeScreenPicker() {
    screenPickerOpen = false;
    screenPickerSources = [];
    screenPickerLoading = false;
  }

  async function pickScreenSource(picked: ScreenSource) {
    closeScreenPicker();
    if (isDesktop) {
      const sessionId = generateUUID();
      try {
        const result = await bridgeInvoke<{ ok?: boolean; error?: string }>('native_live_capture_start_screen', {
          sessionId,
          sourceId: picked.id,
          displayId: picked.display_id || '',
          kind: picked.kind,
        });
        if (!result?.ok) throw new Error(result?.error || 'Native screen capture did not start');
        const source: LiveSource = {
          id: sessionId,
          name: picked.name || 'Capture',
          type: 'capture',
          status: 'connecting',
          thumbnail: picked.thumbnailDataUrl || undefined,
          nativeSessionId: sessionId,
        };
        liveSources = [...liveSources, source];
        const ready = await waitForNativeLiveFrame(() =>
          bridgeInvoke<NativeLiveTextureInfo>('native_live_capture_texture_info', { sessionId })
        );
        setLiveSourceStatus(source.id, ready ? 'live' : 'disconnected');
        if (!ready) {
          await bridgeInvoke('native_live_capture_stop', { sessionId }).catch(() => {});
          showToast('Capture started but did not produce a native frame.', 'error');
        }
      } catch (err) {
        console.error('Failed to start native capture for', picked.name, err);
        showToast((err as Error)?.message || `Could not capture "${picked.name}".`, 'error');
      }
      return;
    }
    try {
      // Chrome legacy mandatory constraints — the only way to pin
      // getUserMedia to a specific desktopCapturer source id in Electron.
      // Standard MediaTrackConstraints typings don't include `mandatory`
      // (it's a legacy WebRTC field), hence the `as any` cast.
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          mandatory: {
            chromeMediaSource: 'desktop',
            chromeMediaSourceId: picked.id,
            // Up to 4096 px on each side, in the window's own aspect
            // ratio: 4K slides and square dome masters arrive sharp. (A
            // 1080p cap here made captured 4K windows blurry.)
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

      const source: LiveSource = {
        id: generateUUID(),
        name: label,
        type: 'capture',
        status: 'live',
        stream,
        videoEl,
        // Stash the chooser thumbnail so the live tile shows something
        // immediately — gets replaced by a live frame on next poll.
        thumbnail: picked.thumbnailDataUrl || undefined,
      };

      // The track ends when the source goes away (user closes the window
      // they were capturing, monitor unplugged, etc). Auto-clean.
      videoTrack.onended = () => stopSource(source.id);

      liveSources = [...liveSources, source];
    } catch (err) {
      console.error('Failed to start capture for', picked.name, err);
      showToast(
        `Could not capture "${picked.name}". The window may have closed or the OS denied access.`,
        'error',
      );
    }
  }

  // Fallback for non-Electron environments (web build) — the old behaviour.
  async function startScreenCaptureBrowserFallback() {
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

      const source: LiveSource = {
        id: generateUUID(),
        name: label,
        type: 'capture',
        status: 'live',
        stream,
        videoEl,
      };
      videoTrack.onended = () => stopSource(source.id);
      liveSources = [...liveSources, source];
    } catch (err) {
      if ((err as any).name !== 'AbortError') {
        console.error('Failed to start screen capture:', err);
      }
    }
  }

  // Add a Spout receiver source — lightweight, no frame polling here.
  // Canvas.svelte handles actual frame reception via IPC (Electron) or WebSocket (Tauri).
  async function addSpoutSource(senderName: string) {
    const source: LiveSource = {
      id: generateUUID(),
      name: `Spout: ${senderName}`,
      type: 'spout',
      status: 'connecting',
      spoutSenderName: senderName,
    };
    liveSources = [...liveSources, source];

    if (!isDesktop) {
      setTimeout(() => {
        liveSources = liveSources.map(s =>
          s.id === source.id ? { ...s, status: 'live' as const } : s
        );
      }, 1500);
      return;
    }

    try {
      // Start receiver via IPC — tells native addon to begin SpoutDX ReceiveImage
      const result = await bridgeInvoke('spout_start_receiver', { senderName });
      console.log('[Spout] Receiver started:', result);

      const ready = await waitForNativeLiveFrame(() =>
        bridgeInvoke<NativeLiveTextureInfo>('spout_receive_texture_info', { senderName })
      );
      setLiveSourceStatus(source.id, ready ? 'live' : 'disconnected');
      if (!ready) {
        await bridgeInvoke('spout_stop_receiver', { senderName }).catch(() => {});
      }
    } catch (err) {
      console.error('Failed to start Spout receiver:', err);
      liveSources = liveSources.map(s =>
        s.id === source.id ? { ...s, status: 'disconnected' as const } : s
      );
    }
  }

  async function scanNdiSources() {
    ndiScanning = true;
    try {
      if (!isDesktop) {
        ndiChecked = true;
        ndiAvailable = false;
        ndiSources = [];
        ndiStatusHint = 'NDI® sources are available in the desktop app';
        return;
      }

      const api = getNdiBridge();
      if (!api) {
        ndiChecked = true;
        ndiAvailable = false;
        ndiSources = [];
        ndiStatusHint = 'NDI® is optional and not bundled in this build';
        return;
      }

      const availability = await api.available();
      ndiChecked = true;
      ndiAvailable = !!availability?.available;
      if (!ndiAvailable) {
        ndiSources = [];
        ndiStatusHint = availability?.error || 'Install NDI and restart Ghost Arcade';
        return;
      }

      const found = await api.findSources();
      ndiSources = (Array.isArray(found) ? found : [])
        .map((src: any) => ({
          name: String(typeof src === 'string' ? src : src?.name || '').trim(),
          url: typeof src === 'object' && src?.url ? String(src.url) : undefined,
        }))
        .filter((src: NdiDetectedSource) => src.name.length > 0);
      ndiStatusHint = 'Open an NDI® sender in another app on this machine or network';
    } catch (err) {
      ndiChecked = true;
      ndiAvailable = false;
      ndiSources = [];
      ndiStatusHint = err instanceof Error ? err.message : String(err);
    } finally {
      ndiScanning = false;
    }
  }

  function startNdiScan() {
    void scanNdiSources();
    if (!ndiScanInterval) {
      ndiScanInterval = setInterval(() => {
        void scanNdiSources();
      }, 2000);
    }
  }

  function stopNdiScan() {
    if (ndiScanInterval) {
      clearInterval(ndiScanInterval);
      ndiScanInterval = null;
    }
  }

  function toggleNdiPicker() {
    showNdiPicker = !showNdiPicker;
    if (showNdiPicker) {
      showSpoutPicker = false;
      startNdiScan();
    } else {
      stopNdiScan();
    }
  }

  async function addNdiSource(sourceName: string) {
    const senderName = sourceName.trim();
    if (!senderName) return;

    const source: LiveSource = {
      id: generateUUID(),
      name: `NDI: ${senderName}`,
      type: 'ndi',
      status: 'connecting',
      ndiSourceName: senderName,
    };
    liveSources = [...liveSources, source];
    showNdiPicker = false;
    stopNdiScan();

    const ndi = getNdiBridge();
    if (!ndi?.createReceiver) {
      liveSources = liveSources.map(item =>
        item.id === source.id ? { ...item, status: 'disconnected' as const } : item
      );
      return;
    }
    try {
      const result = await ndi.createReceiver(senderName);
      if (result?.ok === false) {
        setLiveSourceStatus(source.id, 'disconnected');
        return;
      }
      const ready = await waitForNativeLiveFrame(() => ndi.receiveTextureInfo(senderName));
      setLiveSourceStatus(source.id, ready ? 'live' : 'disconnected');
      if (!ready) await ndi.destroyReceiver?.(senderName).catch(() => {});
    } catch (err) {
      console.error('Failed to start NDI receiver:', err);
      liveSources = liveSources.map(item =>
        item.id === source.id ? { ...item, status: 'disconnected' as const } : item
      );
    }
  }

  // Stop and remove a live source
  async function stopSource(id: string) {
    const source = liveSources.find(s => s.id === id);
    if (source) disposeLiveSource(source);
    liveSources = liveSources.filter(s => s.id !== id);
  }

  // Apply a live source to the selected layer
  function applySourceToLayer(source: LiveSource) {
    const targetIds = getTargetMediaLayerIds();
    if (targetIds.length === 0) {
      alert('Please select one or more media layers first');
      return;
    }

    // One undo step however many layers it goes to.
    runAsOneStep(() => {
      for (const layerId of targetIds) {
        if (source.type === 'depth') {
          const [device, view] = source.id.split('/');
          const ms: MediaSource = {
            id: `kinect-${device}-${view}-${layerId}-${Date.now()}`,
            type: 'video',
            src: `live://depth/${device}/${view}`,
            name: source.name,
            isPlaying: true,
            liveSourceType: 'depth',
          } as MediaSource;
          project.setLayerSource(layerId, ms);
          continue;
        }
        if (source.type === 'spout') {
          const senderName = (source as any).spoutSenderName || source.name.replace('Spout: ', '');
          const ms: MediaSource = {
            id: `${source.id}-${layerId}-${Date.now()}`,
            type: 'spout',
            src: `live://spout/${source.id}`,
            name: source.name,
            spoutSource: {
              senderName,
              width: 1920,
              height: 1080,
            },
            liveSourceType: 'syphon',
            liveSourceSessionId: source.id,
          };
          project.setLayerSource(layerId, ms);
        } else if (source.type === 'ndi') {
          const senderName = source.ndiSourceName || source.name.replace('NDI: ', '');
          const ms: MediaSource = {
            id: `${source.id}-${layerId}-${Date.now()}`,
            type: 'spout',
            src: `live://ndi/${source.id}`,
            name: source.name,
            ndiSource: {
              senderName,
              width: 1920,
              height: 1080,
            },
            liveSourceType: 'ndi',
            liveSourceSessionId: source.id,
          };
          project.setLayerSource(layerId, ms);
        } else {
          const ms: MediaSource = {
            id: `${source.id}-${layerId}-${Date.now()}`,
            type: 'video',
            src: `live://${source.type}/${source.id}`,
            name: source.name,
            videoElement: source.videoEl,
            isPlaying: true,
            mirrorX: source.type === 'webcam',
            liveSourceType: source.type,
            liveSourceSessionId: source.nativeSessionId || source.id,
          };
          project.setLayerSource(layerId, ms);
        }
      }
    });
  }

  function addLiveSourceToCurrentMode(source: LiveSource) {
    if (vjMode && source.type === 'depth') {
      showToast('Kinect sources go on Mapping layers for now.', 'info');
      return;
    }
    if (!vjMode) {
      applySourceToLayer(source);
      return;
    }
    if (source.status !== 'live') return;
    notifyVJLiveSourcesChanged();
    onVJAddPayload?.(vjLiveSourcePayload(source));
  }

  function addPluginToCurrentMode(plugin: PluginManifest) {
    // A locked add-on (a controller can browse to its card too) offers itself instead.
    if (plugin.addon && !addonUsable(plugin.addon)) {
      offerAddon(plugin.addon);
      return;
    }
    if (!vjMode) {
      void applyPluginToLayer(plugin);
      return;
    }
    onVJAddPayload?.(vjPluginPayload(plugin));
  }

  function addApparitionCreator() {
    if (vjMode) {
      addCreatorToVJDeck('apparition');
      return;
    }
    project.addApparitionLayer('Molting Mill', DEFAULT_APPARITION_SHADER_ID);
  }

  function addCreatorToVJDeck(type: 'gpu' | 'text' | 'synthvision' | 'kinect' | 'apparition') {
    if (!vjMode) return;
    onVJAddPayload?.(vjCreatorPayload(type));
  }

  /** The Kinect plugin card: in VJ a cell, in Mapping a new layer, both on Depth FX. */
  const KINECT_SHADER_ID = 'depth-fx';
  // The Kinect helper ships on macOS and Windows; Linux (a udev rule) follows
  // (see scripts/build-depthd.mjs).
  const kinectSupported = isMac || (isWindows && isDesktopApp);
  const KINECT_PLUG_IN = isWindows
    ? 'Plug the Kinect in with its power adapter, and install the libusbK driver for it with Zadig.'
    : 'Plug the Kinect in with its power adapter.';
  function addKinectPlugin() {
    if (vjMode) {
      addCreatorToVJDeck('kinect');
      return;
    }
    project.addGPULayer('Kinect', KINECT_SHADER_ID);
    showToast(`Kinect layer added: pick a look in its properties. ${KINECT_PLUG_IN}`, 'info');
  }

  function liveSourceCardTitle(source: LiveSource): string {
    if (source.status !== 'live') return '';
    return vjMode ? 'Click or drag to add to VJ deck' : 'Double-click to apply to layer';
  }

  function onLiveSourceCardDragStart(source: LiveSource, e: DragEvent) {
    if (!vjMode || source.status !== 'live' || !e.dataTransfer) return;
    const payload = vjLiveSourcePayload(source);
    (window as any).__ghostVJMediaTrayDragPayload = payload;
    const serializablePayload = {
      id: payload.id,
      type: payload.type,
      sourceType: payload.sourceType,
      name: payload.name,
      status: payload.status,
      thumbnail: payload.thumbnail,
      spoutSenderName: payload.spoutSenderName,
      ndiSourceName: payload.ndiSourceName,
    };
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData('application/x-ghost-media-source', JSON.stringify(serializablePayload));
    e.dataTransfer.setData('application/x-ghost-vj-clip', JSON.stringify({
      type: 'live-source',
      id: payload.id,
      pluginName: payload.name,
    }));
    e.dataTransfer.setData('text/plain', payload.id);
  }

  function onPluginCardDragStart(plugin: PluginManifest, e: DragEvent) {
    if (!vjMode || !e.dataTransfer) return;
    const payload = vjPluginPayload(plugin);
    (window as any).__ghostVJMediaTrayDragPayload = payload;
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData('application/x-ghost-media-source', JSON.stringify(payload));
    e.dataTransfer.setData('application/x-ghost-vj-clip', JSON.stringify({
      type: 'effect',
      id: plugin.id,
      pluginName: plugin.name,
      effectType: plugin.effectType,
    }));
    e.dataTransfer.setData('text/plain', plugin.id);
  }

  function onCreatorCardDragStart(type: 'gpu' | 'text' | 'synthvision' | 'kinect' | 'apparition', e: DragEvent) {
    if (!vjMode || !e.dataTransfer) return;
    const payload = vjCreatorPayload(type);
    (window as any).__ghostVJMediaTrayDragPayload = payload;
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData('application/x-ghost-media-source', JSON.stringify(payload));
    e.dataTransfer.setData('application/x-ghost-vj-clip', JSON.stringify({
      type: payload.type,
      id: payload.id,
      pluginName: payload.name,
      shaderId: payload.shaderId,
    }));
    e.dataTransfer.setData('text/plain', payload.id);
  }

  function clearVJMediaTrayDragPayload() {
    if (!vjMode) return;
    setTimeout(() => {
      delete (window as any).__ghostVJMediaTrayDragPayload;
    }, 0);
  }

  // Svelte action to set srcObject on video elements (for MediaStream)
  function setStreamSrc(node: HTMLVideoElement, stream: MediaStream | undefined) {
    if (stream) {
      node.srcObject = stream;
      node.play().catch(() => {});
    }
    return {
      update(newStream: MediaStream | undefined) {
        if (newStream) {
          node.srcObject = newStream;
          node.play().catch(() => {});
        }
      },
      destroy() {
        node.srcObject = null;
      }
    };
  }

  // Saved shaders from library store
  $: savedShaders = $shaderLibrary.shaders;

  // AI Generator state
  let showAIGenerator = false;
  let showVideoGenerator = false;

  function toggleAIGenerator() {
    showAIGenerator = !showAIGenerator;
    if (showAIGenerator) { showVideoGenerator = false; showP5Import = false; }
  }
  function toggleVideoGenerator() {
    showVideoGenerator = !showVideoGenerator;
    if (showVideoGenerator) { showAIGenerator = false; showP5Import = false; }
  }

  // A short window (an interface size of 150% or more, or a bottom tray
  // taking the room) gets a compact header: the AI buttons move up beside
  // the title and the tabs drop their icon row.
  const COMPACT_VIEWPORT_H = 800;
  const COMPACT_TRAY_H = 420;
  let viewportH = typeof window === 'undefined' ? 1000 : window.innerHeight;
  let trayH = 0;
  $: compactHeader = viewportH <= COMPACT_VIEWPORT_H || (trayH > 0 && trayH < COMPACT_TRAY_H);
  const FOLDER_TABS = ['videos', 'images', 'shaders'] as const;
  type FolderTab = (typeof FOLDER_TABS)[number];

  type MediaFolder = MediaTrayFolder;

  // ─── Manifest-driven shader categories ─────────────────────────────────
  // Categories come from the manifest (set in the curator tool).
  // We build folders automatically from the `category` field on each shader.
  let shaderCategoryFilter: string | null = null; // null = show all

  $: shaderCategories = (() => {
    const cats = new Map<string, number>();
    for (const s of shaders) {
      const cat = s.category || 'Uncategorized';
      cats.set(cat, (cats.get(cat) || 0) + 1);
    }
    // Sort: put common categories in a stable order
    const ORDER = ['Visual', 'Generator', 'Audio Reactive', 'Visual Voices', 'Note Reactive', 'Glitch', 'Simulation', '3D Room', 'Uncategorized'];
    return [...cats.entries()]
      .sort((a, b) => {
        const ai = ORDER.indexOf(a[0]);
        const bi = ORDER.indexOf(b[0]);
        if (ai >= 0 && bi >= 0) return ai - bi;
        if (ai >= 0) return -1;
        if (bi >= 0) return 1;
        return a[0].localeCompare(b[0]);
      })
      .map(([name, count]) => ({ name, count }));
  })();

  $: filteredByCategory = (() => {
    // If a user folder is active, show only shaders in that folder
    if (activeFolderId) {
      const folder = activeTabFolders.find(f => f.id === activeFolderId);
      if (folder) {
        const idSet = new Set(folder.itemIds);
        return shaders.filter(s => idSet.has(s.id));
      }
    }
    // Otherwise filter by ISF category
    return shaderCategoryFilter
      ? shaders.filter(s => (s.category || 'Uncategorized') === shaderCategoryFilter)
      : shaders;
  })();

  function ensureDefaultShaderFolders() {
    // Now driven by manifest categories — folders are virtual, no project persistence needed
    // Keep this function as a no-op for the reactive trigger
  }

  let mediaFolders: MediaFolder[] = [];
  let activeFolderId: string | null = null;
  // "Folders" sidebar collapse toggle. Closed by default so the shader
  // grid gets the full panel height — opens on user click.
  let foldersOpen = false;
  let selectedTrayItemIds: string[] = [];
  let lastTraySelectIndex: number | null = null;
  let draggedTrayItemId: string | null = null;
  let dragOverTrayItemId: string | null = null;
  let contextMenuOpen = false;

  // Reorder items within the tray via drag and drop
  function reorderTrayItem(targetId: string) {
    if (!draggedTrayItemId || draggedTrayItemId === targetId) {
      dragOverTrayItemId = null;
      return;
    }
    // Determine which array to reorder based on active tab
    if (activeTab === 'shaders') {
      const fromIdx = shaders.findIndex(s => s.id === draggedTrayItemId);
      const toIdx = shaders.findIndex(s => s.id === targetId);
      if (fromIdx >= 0 && toIdx >= 0) {
        const [item] = shaders.splice(fromIdx, 1);
        shaders.splice(toIdx, 0, item);
        shaders = shaders;
        shaderCache.shaders = shaders;
      }
    } else if (activeTab === 'videos') {
      const fromIdx = videos.findIndex(v => v.id === draggedTrayItemId);
      const toIdx = videos.findIndex(v => v.id === targetId);
      if (fromIdx >= 0 && toIdx >= 0) {
        const [item] = videos.splice(fromIdx, 1);
        videos.splice(toIdx, 0, item);
        videos = videos;
      }
    } else if (activeTab === 'images') {
      const fromIdx = images.findIndex(i => i.id === draggedTrayItemId);
      const toIdx = images.findIndex(i => i.id === targetId);
      if (fromIdx >= 0 && toIdx >= 0) {
        const [item] = images.splice(fromIdx, 1);
        images.splice(toIdx, 0, item);
        images = images;
      }
    }
    dragOverTrayItemId = null;
  }
  let contextMenuX = 0;
  let contextMenuY = 0;

  // JS Animation filter
  let jsFilter: 'all' | 'threejs' | 'p5js' = 'all';

  // JS Animation items
  interface JSAnimationItem {
    id: string;
    name: string;
    type: 'threejs' | 'p5js';
    jsAnimation: JSAnimationSource;
    thumbnail?: string;
  }
  let jsAnimations: JSAnimationItem[] = [];
  /** A plugin plays through the same page host as a three.js page, so it travels as one. */
  function jsItemType(js: Pick<JSAnimationSource, 'animationType'>): 'threejs' | 'p5js' {
    return js.animationType === 'p5js' ? 'p5js' : 'threejs';
  }

  // The p5.js sketch import panel.
  let showP5Import = false;

  // Media library items (local reference to store)
  $: videos = $mediaLibrary.filter(m => m.type === 'video');
  $: images = $mediaLibrary.filter(m => m.type === 'image');
  let autoArmedVideoLibrarySignature = '';
  $: {
    const armCandidates = videos.slice(0, 8);
    const signature = armCandidates
      .map((item) => `${item.id}:${item.src}:${Number(item.videoElement?.duration) || 0}`)
      .join('|');
    if (signature !== autoArmedVideoLibrarySignature) {
      autoArmedVideoLibrarySignature = signature;
      for (const item of armCandidates) armTrayVideoItem(item);
    }
  }

  // Shader library (not shared, local to this component)
  let shaders: ShaderItem[] = [];

  // Mirror the local shaders list into a global store so the WS layer in
  // App.svelte can sync the same list (with thumbnails) to the mobile
  // companion. The mobile uses this list as the SOURCE OF TRUTH for its
  // shader picker — no separate manifest fetch — so adds/removes here are
  // reflected on the phone within one render frame. Excludes hidden
  // shaders since users hide them precisely so they don't see them.
  $: {
    const visible = shaders.filter(s => !hiddenShaders.has(s.id));
    mediaTrayShaders.set(visible.map(s => ({
      id: s.id,
      name: s.name,
      // For library shaders the local `src` is `library-shader:<id>`; for
      // catalog shaders it's `./ISF/...`. Both shapes are understood by
      // the desktop's set_layer_source handler, so we pass them through
      // unchanged. Mobile doesn't need to know the difference.
      src: s.src,
      thumbnail: s.thumbnail,
      custom: !!(s.userAdded || s.cloudShader || s.aiGenerated),
    })));
  }

  // Selected shader for parameter editing
  let selectedShader: ShaderItem | null = null;

  // Loading state for shader thumbnails
  let loadingProgress = 0; // 0 to 1
  let totalShadersCount = 0;
  let loadedShadersCount = 0;
  let isLoadingThumbnails = false;

  // Loop creation state
  let loopingVideoId: string | null = null;
  let loopProgress: LoopProgress | null = null;
  let loopCreationMode: 'crossfade' | 'veo' = 'crossfade';
  let loopTransitionType: LoopTransitionType = 'fade';
  let loopCrossfadeDuration: number = 0.5;
  let loopVeoPrompt = 'Create a smooth seamless visual transition from the first image to the second image with continuous flowing motion.';
  let showLoopOptions: string | null = null; // item.id when options panel is shown
  let loopPopoverPos = { x: 0, y: 0 };

  function toggleLoopOptions(itemId: string, e: MouseEvent) {
    e.stopPropagation();
    if (showLoopOptions === itemId) {
      showLoopOptions = null;
      return;
    }
    // Position popover near the button
    const btn = e.currentTarget as HTMLElement;
    const rect = btn.getBoundingClientRect();
    loopPopoverPos = {
      x: rect.left + rect.width / 2,
      y: rect.top - 8,
    };
    showLoopOptions = itemId;
  }

  interface ShaderItem {
    id: string;
    name: string;
    src: string;
    shaderCode: string;
    inputs: ISFInputDef[];
    values: Record<string, number | boolean | number[]>;
    imageInputRefs: Record<string, ImageInputRef | null>; // References to selected images for image inputs
    description?: string;
    thumbnail?: string; // Generated preview image
    loadRating?: ShaderLoadRating;
    loadingProgress?: number; // Individual shader loading progress (0-1)
    aiGenerated?: boolean; // Whether this was AI-generated
    aiPrompt?: string; // Original prompt used to generate
    tier?: 'demo' | 'starter' | 'pro'; // License tier required
    category?: string; // Manifest category
    userAdded?: boolean; // True if imported via "Add files" — persisted in shaderLibrary
    cloudShader?: boolean; // True if synced from the public catalog
  }

  // Convert a persisted SavedShader back into a ShaderItem for the main list.
  function savedShaderToItem(saved: SavedShader): ShaderItem | null {
    if (saved.type !== 'shader-isf') return null;
    try {
      const parsed = parseISF(saved.code);
      const inputs = (parsed.metadata.INPUTS || []) as ISFInputDef[];
      const values: Record<string, number | boolean | number[]> = {};
      const imageInputRefs: Record<string, ImageInputRef | null> = {};
      for (const input of inputs) {
        if (input.TYPE === 'image') {
          imageInputRefs[input.NAME] = null;
        } else {
          values[input.NAME] = getInputDefault(input) as number | boolean | number[];
        }
      }
      const isCloud = saved.source === 'cloud';
      return {
        id: saved.id,
        name: saved.name,
        // Unique src per shader so Canvas's textureCacheKey (= layer.source.src
        // for non-AI shaders) doesn't collide between different library shaders
        // on the same layer. Without this, the renderer caches the FIRST
        // library shader assigned to a layer and silently reuses it for every
        // subsequent library shader picked on that same layer.
        src: `library-shader:${saved.id}`,
        shaderCode: saved.code,
        inputs,
        values,
        imageInputRefs,
        description: saved.description,
        thumbnail: saved.thumbnail,
        loadRating: getShaderLoadRating(saved.code, inputs.length),
        userAdded: !isCloud,
        cloudShader: isCloud,
        category: isCloud ? 'Cloud' : 'My Library',
      };
    } catch (e) {
      console.warn('Failed to convert saved shader:', saved.name, e);
      return null;
    }
  }

  const shaderLoadRatingCache = new Map<string, ShaderLoadRating>();

  function getShaderLoadRating(shaderCode: string, inputCount = 0): ShaderLoadRating {
    const key = `${shaderCode.length}:${inputCount}:${shaderCode.slice(0, 64)}:${shaderCode.slice(-64)}`;
    let cached = shaderLoadRatingCache.get(key);
    if (!cached) {
      cached = estimateShaderLoadRating(shaderCode, inputCount);
      shaderLoadRatingCache.set(key, cached);
    }
    return cached;
  }

  function withShaderLoadRating(shader: ShaderItem): ShaderItem {
    if (shader.loadRating) return shader;
    return {
      ...shader,
      loadRating: getShaderLoadRating(shader.shaderCode, shader.inputs.length),
    };
  }

  function getShaderLoadBadgeTitle(rating: ShaderLoadRating): string {
    const detail = rating.hints.length ? ` - ${rating.hints.slice(0, 2).join(', ')}` : '';
    return `${rating.label} (score ${rating.score})${detail}`;
  }

  // Editing state
  let editingShader: ShaderItem | null = null;
  let editingJSAnimation: JSAnimationItem | null = null;

  // Selected JS animation for parameter editing
  let selectedJSAnimation: JSAnimationItem | null = null;

  function toggleTray() {
    isOpen = !isOpen;
  }

  // Spout scanning is now handled globally by the spout store (started in App.svelte).
  // MediaTray subscribes to $spoutSenders reactively via the `$:` block above.

  /**
   * Generate thumbnails for any shaders that don't already have one.
   * Works on the current `shaders` array — called after shaders are loaded
   * (whether from cache or fresh fetch).
   */
  async function generateMissingThumbnails() {
    if (mediaTrayDestroyed) return;
    const needsGen = shaders.filter(s => !s.thumbnail);
    if (needsGen.length === 0) return;

    totalShadersCount = shaders.length;
    loadedShadersCount = shaders.length - needsGen.length;
    loadingProgress = loadedShadersCount / totalShadersCount;
    isLoadingThumbnails = true;

    // Check once for pre-generated thumbnail manifest (single fetch, not per-shader)
    let preGenMap: Record<string, string> = {};
    try {
      const manifestResp = await fetch('./ISF/thumbnails/manifest.json');
      if (mediaTrayDestroyed) return;
      if (manifestResp.ok) {
        const manifest = await manifestResp.json();
        if (mediaTrayDestroyed) return;
        preGenMap = manifest.thumbnails || {};
        console.log(`[Thumbnails] Found ${Object.keys(preGenMap).length} pre-generated thumbnails`);
      } else {
        console.warn(
          `[Thumbnails] manifest.json returned ${manifestResp.status}; falling back to runtime WebGL`
          + ' generation for every shader. Run `npm run isf:thumbnails` to rebuild it.',
        );
      }
    } catch (err) {
      // Losing the manifest is not fatal, but it is expensive: every shader
      // then re-renders through WebGL on the UI thread to recreate a JPEG that
      // is already on disk, which saturates the renderer and freezes the
      // editor. This used to fail silently, so say so loudly.
      console.warn(
        '[Thumbnails] could not read thumbnails/manifest.json; falling back to runtime WebGL'
        + ' generation for every shader. Run `npm run isf:thumbnails` to rebuild it.',
        err,
      );
    }

    // Sequential generation loop — one shader at a time
    for (let i = 0; i < shaders.length; i++) {
      if (mediaTrayDestroyed) return;
      const shader = shaders[i];
      if (shader.thumbnail) { continue; } // Already has one

      const baseName = shader.src.split('/').pop()?.replace('.fs', '') || shader.name;

      // Use pre-generated thumbnail if available
      if (preGenMap[baseName]) {
        shader.thumbnail = `./ISF/thumbnails/${encodeURIComponent(preGenMap[baseName])}`;
        shader.loadingProgress = 1;
        loadedShadersCount++;
        loadingProgress = loadedShadersCount / totalShadersCount;
        shaders = [...shaders];
        continue;
      }

      // Runtime WebGL generation
      shader.loadingProgress = 0;
      shaders = [...shaders];

      try {
        shader.loadingProgress = 0.3;
        shaders = [...shaders];

        const thumbnail = await generateShaderThumbnail(shader.shaderCode, 0.5);
        if (mediaTrayDestroyed) return;
        shader.thumbnail = thumbnail;
        shader.loadingProgress = 1;

        // Sync the generated thumbnail back to the persistent shaderLibrary
        // store so it shows up in the Shader Library modal too. Manifest
        // shaders (id starts with 'isf:') aren't in the store; they use
        // ./ISF/thumbnails/* URLs so this only syncs library shaders.
        if (!shader.id.startsWith('isf:')) {
          const inLibrary = get(shaderLibrary).shaders.find(s => s.id === shader.id);
          if (inLibrary && !inLibrary.thumbnail) {
            shaderLibrary.setThumbnail(shader.id, thumbnail);
          }
        }
      } catch (err) {
        console.warn(`Failed to generate thumbnail for ${shader.name}:`, err);
        shader.loadingProgress = 1;
      }

      loadedShadersCount++;
      loadingProgress = loadedShadersCount / totalShadersCount;
      shaders = [...shaders];
    }

    isLoadingThumbnails = false;

    // Update cache with thumbnails included
    shaderCache.shaders = shaders;
  }

  // Load ISF shaders from manifest on mount — uses cache for instant second load
  // Merge persisted user-added + AI-generated shaders from the shader library
  // into the active `shaders` list, de-duped by id. Called on mount (after the
  // manifest load) so those shaders survive layer-switch remounts.
  //
  // NOTE: Cloud-synced shaders are intentionally excluded — they live in the
  // library (visible via the Shader Library modal) and are only added to the
  // tray when the user explicitly picks them in the modal. Without this rule,
  // every Find Latest sync would dump the entire catalog into the tray.
  function hydrateUserShaders() {
    const existingIds = new Set(shaders.map(s => s.id));
    const extra: ShaderItem[] = [];
    for (const saved of get(shaderLibrary).shaders) {
      if (existingIds.has(saved.id)) continue;
      if (saved.source === 'cloud') continue; // library-only by default
      const item = savedShaderToItem(saved);
      if (item) extra.push(item);
    }
    if (extra.length > 0) shaders = [...shaders, ...extra];
  }

  // Add saved-library shaders (cloud / user / AI) to the tray on demand.
  // Triggered by the Shader Library modal when the user picks them.
  function handleSavedShaderAdd(event: CustomEvent) {
    const savedShaders = event.detail as SavedShader[];
    showShaderLibrary = false;
    if (!Array.isArray(savedShaders) || savedShaders.length === 0) return;

    const existingIds = new Set(shaders.map(s => s.id));
    const added: ShaderItem[] = [];
    for (const saved of savedShaders) {
      if (existingIds.has(saved.id)) continue;
      // Un-hide if the user previously hid this shader
      if (hiddenShaders.has(saved.id)) {
        hiddenShaders.delete(saved.id);
        localStorage.setItem(HIDDEN_SHADERS_KEY, JSON.stringify([...hiddenShaders]));
      }
      const item = savedShaderToItem(saved);
      if (item) added.push(item);
    }
    if (added.length > 0) {
      shaders = [...shaders, ...added];
      shaderCache.shaders = shaders;
      generateMissingThumbnails();
    }
  }

  // Note: cloud-sync UI lives inside the Shader Library modal now.
  // The modal manages its own isSyncing state and calls
  // `shaderLibrary.syncFromCloud()` directly. We listen for changes via the
  // store subscription in `hydrateUserShaders()` so the tray reflects synced
  // shaders automatically.

  // Built-in JS animations seeded into jsAnimations on mount. The list
  // is supplied by the vite plugin at build time so dropping a new
  // folder into public/threejs/<name>/ ships it on the next build.
  const BUILT_IN_THREEJS: Array<{ id: string; folder: string; name: string; url: string; thumbnail?: string }> =
    bundledThreeJSItems as any;

  /**
   * Capture a first-frame thumbnail for a JS animation in the background, so
   * the tile appears at once and its picture fills in a moment later.
   */
  function fillJSAnimationThumbnail(id: string, page: string | JSAnimationSource) {
    captureJSAnimationThumbnail(page).then((thumb) => {
      if (!thumb) return;
      const idx = jsAnimations.findIndex((a) => a.id === id);
      if (idx < 0) return;
      jsAnimations[idx] = { ...jsAnimations[idx], thumbnail: thumb };
      jsAnimations = [...jsAnimations];
      // An imported sketch keeps its picture in the library too.
      void updateSketch(id, { thumbnail: thumb });
    }).catch(() => { /* no thumbnail; the tile keeps its icon */ });
  }

  async function seedBuiltInThreeJSItems() {
    for (const def of BUILT_IN_THREEJS) {
      // Skip if already in the list (re-mount of MediaTray would duplicate)
      if (jsAnimations.some(a => a.id === def.id)) continue;
      try {
        const resp = await fetch(def.url);
        if (!resp.ok) {
          console.warn('[MediaTray] failed to fetch built-in', def.url, resp.status);
          continue;
        }
        const htmlCode = await resp.text();
        const jsAnimation = jsAnimationFromHtml(htmlCode);
        const item: JSAnimationItem = {
          id: def.id,
          name: def.name,
          type: jsItemType(jsAnimation),
          jsAnimation,
          thumbnail: def.thumbnail,
        };
        jsAnimations = [...jsAnimations, item];
        // Shipped thumbnail first; capture one only for pages without.
        if (!def.thumbnail) fillJSAnimationThumbnail(def.id, htmlCode);
      } catch (err) {
        console.warn('[MediaTray] error seeding built-in', def.name, err);
      }
    }
  }

  onMount(async () => {
    mediaTrayDestroyed = false;
    // Probe native capture up front rather than waiting for the SRC tab to
    // be clicked. The Webcam and Capture buttons start disabled and only
    // enable once this has run, so gating it on a click meant they stayed
    // dead for anyone who never switched tabs — and left no log line
    // explaining why. Two cheap IPC calls; safe to repeat on tab open.
    void enumerateWebcams();
    // Seed built-in Three.js / p5 animations in the background so the JS
    // tab is never empty out of the box. Doesn't block shader loading.
    seedBuiltInThreeJSItems();
    void restoreImportedSketches();
    stopCommunitySketchWatch = sketchLibraryChanges.subscribe(applySketchLibraryChange);

    // If shaders are already cached, use them instantly (filter out hidden)
    if (shaderCache.shaders) {
      shaders = shaderCache.shaders.filter((s: ShaderItem) => !hiddenShaders.has(s.id)).map(withShaderLoadRating);
      hydrateUserShaders();
      // Check if thumbnails are already generated (e.g., from a previous session)
      const allHaveThumbnails = shaders.every(s => s.thumbnail);
      if (allHaveThumbnails) {
        isLoadingThumbnails = false;
        loadingProgress = 1;
        loadedShadersCount = shaders.length;
        totalShadersCount = shaders.length;
        return;
      }
      // Shaders are cached but thumbnails are missing — fall through to generate them
    } else if (shaderCache.loading) {
      // If another instance is already loading, wait for it
      const waitForCache = () => new Promise<void>((resolve) => {
        resolveShaderCacheWait = resolve;
        if (shaderCacheWaitInterval) clearInterval(shaderCacheWaitInterval);
        shaderCacheWaitInterval = setInterval(() => {
          if (mediaTrayDestroyed || shaderCache.shaders) {
            if (shaderCacheWaitInterval) clearInterval(shaderCacheWaitInterval);
            shaderCacheWaitInterval = null;
          }
          if (shaderCache.shaders && !mediaTrayDestroyed) {
            shaders = shaderCache.shaders!.map(withShaderLoadRating);
          }
          if (mediaTrayDestroyed || shaderCache.shaders) {
            resolveShaderCacheWait = null;
            resolve();
          }
        }, 200);
      });
      await waitForCache();
      if (mediaTrayDestroyed) return;
      hydrateUserShaders();
      // Fall through to generate thumbnails
    } else {
      // Fresh load — fetch all shader files
      shaderCache.loading = true;

      try {
        const response = await fetch('./ISF/manifest.json');
        const manifest = await response.json();

        // Support both v1 (flat array) and v2 (objects with metadata) manifest formats
        const entries: Array<{ file: string; tier?: string; category?: string; tags?: string[]; defaults?: Record<string, any>; featured?: boolean; enabled?: boolean; defaultLoad?: boolean }> =
          manifest.version === 2
            ? manifest.shaders.filter((s: any) => s.enabled !== false && s.retired !== true && s.defaultLoad === true && !hiddenShaders.has(`isf:${s.file}`))
            : manifest.shaders.map((f: string) => ({ file: f }));

        const loadedShaders: ShaderItem[] = [];
        totalShadersCount = entries.length;
        loadedShadersCount = 0;

        // Load shaders in parallel batches for speed, updating UI progressively
        const BATCH_SIZE = 8;
        for (let i = 0; i < entries.length; i += BATCH_SIZE) {
          const batch = entries.slice(i, i + BATCH_SIZE);
          const batchResults = await Promise.allSettled(batch.map(async (entry) => {
            const filename = entry.file;
            const encodedPath = filename.split('/').map(encodeURIComponent).join('/');
            const shaderResponse = await fetch(`./ISF/${encodedPath}`);
            const shaderCode = await shaderResponse.text();
            const parsed = parseISF(shaderCode);

            const shaderItem: ShaderItem = {
              id: `isf:${filename}`,
              name: filename.replace('.fs', '').replace('DM-', '').replace('SM-', '').replace('AR-', ''),
              src: `./ISF/${encodedPath}`,
              shaderCode,
              inputs: parsed.metadata.INPUTS as ISFInputDef[],
              values: {},
              imageInputRefs: {},
              description: parsed.metadata.DESCRIPTION,
              tier: (entry.tier as 'demo' | 'starter' | 'pro') || 'demo',
              category: entry.category || '',
            };
            shaderItem.loadRating = getShaderLoadRating(shaderItem.shaderCode, shaderItem.inputs.length);

            for (const input of shaderItem.inputs) {
              if (input.TYPE === 'image') {
                shaderItem.imageInputRefs[input.NAME] = null;
              } else {
                const manifestDefault = entry.defaults?.[input.NAME];
                shaderItem.values[input.NAME] = manifestDefault !== undefined
                  ? manifestDefault
                  : getInputDefault(input) as number | boolean | number[];
              }
            }
            return shaderItem;
          }));

          for (const result of batchResults) {
            if (result.status === 'fulfilled') {
              loadedShaders.push(result.value);
            }
          }

          // Update UI progressively — shaders appear as they load
          loadedShadersCount = loadedShaders.length;
          shaders = [...loadedShaders];
        }

        shaderCache.shaders = shaders;
        shaderCache.loading = false;
      } catch (err) {
        console.error('Failed to load shader manifest:', err);
        isLoadingThumbnails = false;
        shaderCache.loading = false;
        return;
      }
      hydrateUserShaders();
    }

    // Generate thumbnails in background — shaders are already visible and usable
    generateMissingThumbnails();
  });

  function getMediaType(file: File): 'image' | 'video' | 'shader' | 'threejs' | 'audio' | null {
    const kind = mediaFileKind(file);
    // .html / .htm files are treated as Three.js / p5.js animation sources.
    // The loader will read the file as text and embed it as htmlCode; the
    // iframe-canvas-as-texture pipeline doesn't care whether the HTML was
    // hand-written, exported from a tool, or AI-generated.
    if (kind === 'html') return 'threejs';
    if (kind === 'unknown') return null;
    return kind;
  }

  async function handleDrop(e: DragEvent) {
    e.preventDefault();
    // Taken while the drop is handled; folders are read afterwards.
    await addLocalFiles(await takeDroppedFiles(e.dataTransfer));
  }

  /**
   * Files dropped or picked together. A p5.js sketch, as the zip from the
   * p5.js Web Editor or as its folder or files (sketch.js, index.html, ...),
   * becomes one JS item, kept as written; everything else is added file by
   * file.
   */
  async function addLocalFiles(files: LocalFile[]) {
    // A plugin file (a .js that starts with a ghostPlugin manifest) is its own item.
    const plugins: LocalFile[] = [];
    for (const f of files) {
      if (/\.js$/i.test(f.path) && f.file.size <= PLUGIN_MAX_BYTES * 2 && looksLikePluginFile(await f.file.slice(0, 64 * 1024).text())) plugins.push(f);
    }
    for (const f of plugins) await addPluginFile(f.file);
    files = files.filter((f) => !plugins.includes(f));
    if (files.length === 0) return;
    const zips = files.filter((f) => /\.zip$/i.test(f.path));
    const rest = files.filter((f) => !/\.zip$/i.test(f.path));
    for (const zip of zips) {
      await addSketch(async () => sketchFromZip(zip.file.name, new Uint8Array(await zip.file.arrayBuffer())));
    }
    if (looksLikeSketch(rest.map((f) => f.path))) {
      await addSketch(() => sketchFromLocalFiles(rest));
      return;
    }
    await addMediaFiles(rest.map((f) => f.file));
  }

  /**
   * A plugin file the person brought in themselves. It runs in the same
   * sandbox as a reviewed one, labelled "Not reviewed".
   */
  async function addPluginFile(file: File) {
    const code = await file.text();
    const made = pluginJsSource(code, { sha256: await sha256Hex(code), reviewed: false });
    if (!made.ok) {
      showToast(`${file.name}: ${made.error}`, 'error');
      return;
    }
    const blocked = safetyList.checkSource({ jsAnimation: made.source });
    if (blocked) {
      showToast(`${file.name}: ${REMOVED_FOR_SAFETY}. ${removedForSafetyMessage(blocked.reason)}`, 'error');
      return;
    }
    const item: JSAnimationItem = { id: generateUUID(), name: made.manifest.name, type: 'threejs', jsAnimation: made.source };
    jsAnimations = [...jsAnimations, item];
    activeTab = 'js';
    void saveSketch({ id: item.id, name: item.name, jsAnimation: item.jsAnimation, addedAt: Date.now() });
    fillJSAnimationThumbnail(item.id, item.jsAnimation);
    showToast(`Added the plugin “${made.manifest.name}” to the JS tab (not reviewed).`, 'info');
  }

  async function addSketch(read: () => Promise<P5Sketch>) {
    try {
      const imported = importSketch(await read());
      const compatibility = imported.wrapped.compatibility;
      if (compatibility.level === 'blocked') {
        showToast(`${imported.name}: ${compatibility.message}`, 'error');
        return;
      }
      handleP5Imported(imported);
      showToast(`Added “${imported.name}” to the JS tab.`, 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  }

  function handleDragOver(e: DragEvent) {
    e.preventDefault();
  }

  async function addMediaFiles(files: Iterable<File>) {
    for (const file of files) await addMediaFile(file);
  }

  async function addMediaFile(file: File) {
    // Capture both the runtime URL AND a durable AssetRef. The blob URL dies
    // at session end; the AssetRef carries the absolute disk path so reload
    // works even without the .gha sibling-copy (Electron Save As).
    const mediaType = getMediaType(file);
    if (mediaType === 'audio') {
      showToast(`${file.name}: ${AUDIO_FILE_HINT}`, 'warning');
      return;
    }
    if (!mediaType) {
      showToast(`${file.name}: this file type can't be added. Use a video, an image, an .fs shader or an .html animation.`, 'warning');
      return;
    }
    const { assetRef, runtimeUrl: url } = await createDurableAssetRefFromFile(file);

    if (mediaType === 'video') {
      const video = document.createElement('video');
      // crossOrigin BEFORE src so the load uses anonymous mode from the start.
      video.crossOrigin = 'anonymous';
      video.loop = true;
      video.muted = true;
      video.playsInline = true;
      video.preload = 'auto';
      video.src = url;

      const imported = await prepareVideoImport(video, assetRef).catch(error => {
        video.pause();
        showToast(`${file.name}: ${error instanceof Error ? error.message : 'Could not import video.'}`, 'error');
        return null;
      });
      if (!imported) return;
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
    } else if (mediaType === 'image') {
      const item: MediaItem = {
        id: generateUUID(),
        name: file.name,
        src: url,
        type: 'image',
        thumbnail: url,
        _assetRef: assetRef,
      };
      mediaLibrary.addItem(item);
    } else if (mediaType === 'shader') {
      const shaderCode = await file.text();
      const parsed = parseISF(shaderCode);
      const baseName = file.name.replace('.fs', '').replace('.isf', '');

      // Persist to the app-level shader library (localStorage + optional server sync).
      // This makes the shader survive layer switches and app reloads.
      const saved = shaderLibrary.addShader({
        name: baseName,
        description: parsed.metadata.DESCRIPTION || '',
        type: 'shader-isf',
        code: shaderCode,
        tags: ['user-added'],
        source: 'user',
      });

      // Build the ShaderItem for immediate display using the persisted id so
      // it matches what onMount will hydrate on future mounts.
      const shaderItem: ShaderItem = {
        id: saved.id,
        name: baseName,
        src: url,
        shaderCode,
        inputs: parsed.metadata.INPUTS as ISFInputDef[],
        values: {},
        imageInputRefs: {},
        description: parsed.metadata.DESCRIPTION,
        userAdded: true,
        category: 'My Library',
      };
      shaderItem.loadRating = getShaderLoadRating(shaderItem.shaderCode, shaderItem.inputs.length);

      for (const input of shaderItem.inputs) {
        if (input.TYPE === 'image') {
          shaderItem.imageInputRefs[input.NAME] = null;
        } else {
          shaderItem.values[input.NAME] = getInputDefault(input) as number | boolean | number[];
        }
      }

      shaders = [...shaders, shaderItem];
    } else if (mediaType === 'threejs') {
      // User-supplied Three.js / p5.js animation HTML. Read as text and
      // embed as htmlCode so the iframe loader can blob-URL it without
      // needing a stable disk path.
      try {
        const htmlCode = await file.text();
        const baseName = file.name.replace(/\.html?$/i, '');
        // p5 or three.js, and sliders from the page's shaderParamDefs, or
        // from its flat `window.shaderParams = {...}` when it declares none.
        // The literals are parsed as data, never evaluated.
        const jsAnimation: JSAnimationSource = jsAnimationFromHtml(htmlCode);
        const animationType = jsAnimation.animationType;

        // Snapshot the first rendered frame as a thumbnail. Best-effort —
        // failures (cross-origin, no canvas, slow first frame) fall back
        // to no thumbnail, same as the AI-gen path.
        let thumbnail: string | undefined;
        try { thumbnail = await captureJSAnimationThumbnail(htmlCode); }
        catch { /* leave undefined */ }

        const jsItem: JSAnimationItem = {
          id: generateUUID(),
          name: baseName,
          type: jsItemType(jsAnimation),
          jsAnimation,
          thumbnail,
        };
        jsAnimations = [...jsAnimations, jsItem];
        activeTab = 'js';
      } catch (err) {
        console.error('[MediaTray] failed to import .html as Three.js animation:', err);
      }
    }
  }

  /**
   * Capture the first frame of a page, or of a sketch kept as files, as a
   * 160×90 JPEG thumbnail. Fails silently on no-canvas / slow-load.
   */
  async function captureJSAnimationThumbnail(page: string | JSAnimationSource): Promise<string | undefined> {
    // On desktop the page draws in an offscreen host with the bundled three
    // and p5 it expects, instead of running inside the editor for a moment.
    if (isDesktopApp) {
      const plugin = typeof page === 'string' ? null : page.plugin;
      const result = await bridgeInvoke<{ ok: boolean; data_url?: string }>('js_source_thumbnail', plugin
        ? { html: plugin.code, plugin: { code: plugin.code, capabilities: plugin.manifest.capabilities, params: plugin.manifest.params, reviewed: plugin.reviewed } }
        : { html: typeof page === 'string' ? page : singlePlayablePage(page), walled: typeof page !== 'string' && jsAnimationWalled(page) })
        .catch(() => null);
      return result?.ok ? result.data_url : undefined;
    }
    // A plugin never runs inside the editor, not even for a picture.
    if (typeof page !== 'string' && page.plugin) return undefined;
    return captureJSAnimationThumbnailInIframe(page);
  }

  async function captureVideoThumbnail(video: HTMLVideoElement): Promise<string> {
    return new Promise((resolve) => {
      const capture = () => {
        const canvas = document.createElement('canvas');
        canvas.width = 120;
        canvas.height = 68;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.7));
        } else {
          resolve('');
        }
      };

      // If video already has frame data, capture immediately or after seek
      if (video.readyState >= 2) {
        video.currentTime = 0.1;
        video.onseeked = capture;
        // Fallback if seek doesn't fire (e.g. already at that time or blob not seekable)
        setTimeout(() => {
          video.onseeked = null;
          capture();
        }, 1000);
      } else {
        // Video not loaded yet - wait for it, then capture current frame
        video.onloadeddata = () => capture();
        setTimeout(() => resolve(''), 3000); // Ultimate fallback
      }
    });
  }

  function getTargetMediaLayerIds(): string[] {
    return activeMediaTargetLayerIds($selectedLayerId, $layers, $selectedLayerIds);
  }

  async function applySourceToTargetMediaLayers(
    applyToLayerId: (layerId: string) => Promise<void> | void
  ) {
    const targetIds = getTargetMediaLayerIds();
    if (targetIds.length === 0) {
      alert('Please select a media layer first');
      return;
    }
    await applyToMediaTargets(targetIds, applyToLayerId);
  }

  // Apply media to selected layer
  async function applyToLayer(item: MediaItem | ShaderItem | JSAnimationItem) {
    if ('jsAnimation' in item) {
      // It's a JS animation - delegate to the specialized function
      applyJSAnimationToLayer(item);
    } else if ('shaderCode' in item) {
      // It's a shader
      await applySourceToTargetMediaLayers((layerId) => {
        const imageInputRefs: Record<string, ImageInputRef> = {};
        for (const [name, ref] of Object.entries(item.imageInputRefs)) {
          if (ref) imageInputRefs[name] = ref;
        }

        const source: MediaSource = {
          id: `${item.id}-${layerId}-${Date.now()}`,
          type: 'shader',
          src: item.src,
          name: item.name,
          shaderCode: item.shaderCode,
          shaderInputs: item.inputs,
          shaderValues: { ...item.values },
          shaderImageInputs: imageInputRefs,
        };
        project.setLayerSource(layerId, source);

        // Auto-set medium render quality for extreme (XL) shaders
        if (item.loadRating?.shortLabel === 'XL') {
          project.setRenderQuality(layerId, 0.5);
        }
      });
      selectedShader = item;
    } else {
      // It's a video or image
      await applySourceToTargetMediaLayers(async (layerId) => {
        const source: MediaSource = {
          id: `${item.id}-${layerId}-${Date.now()}`,
          type: item.type,
          src: item.src,
          name: item.name,
          // Carry the library item's AssetRef onto the layer so save+reload
          // can find the original disk file. Without this the layer ends up
          // with a dead blob: URL by save time and reload comes back empty.
          _assetRef: (item as any)._assetRef,
          durationSeconds: (item as MediaItem).durationSeconds,
      videoWidth: (item as MediaItem).videoWidth, videoHeight: (item as MediaItem).videoHeight,
        };

        if (item.type === 'video' && item.videoElement) {
          // Reuse the library item's existing <video> element. Pre-fix:
          // each apply-to-layer click made a fresh element + fresh load,
          // racing 4+ in-flight loads on rapid back-and-forth and stuck
          // textures on garbage frames. Reusing makes apply-A → apply-B
          // → apply-A a near-instant texture swap.
          const video = item.videoElement;
          // Pause whatever video was previously bound to this layer so
          // it doesn't keep decoding in the background. The decoder
          // budget is shared across all <video> elements; a stack of
          // "still playing but offscreen" clips thrashes the GPU.
          const prevLayer = $project.layers.find((l) => l.id === layerId);
          const prevVideo = (prevLayer?.source as any)?.videoElement as HTMLVideoElement | undefined;
          if (prevVideo && prevVideo !== video) {
            try { prevVideo.pause(); } catch { /* ignore */ }
          }
          configureSourceVideoElement(video);
          // Restart from frame 0 on every apply — VJ semantics: clicking
          // a clip means "play this clip from the top", not "resume from
          // wherever it was last paused".
          try { video.currentTime = 0; } catch { /* ignore */ }

          source.videoElement = video;
          // Native playback owns the clock. Never wait for the browser video
          // element to load or play before binding the layer; that put a
          // 1-2 second HTML-media stall directly in the trigger path.
          source.isPlaying = true;
          // Chromium has no duration for formats it cannot decode (ProRes,
          // HAP); keep the one the import read with ffmpeg.
          source.durationSeconds = Number.isFinite(video.duration) && video.duration > 0
            ? video.duration
            : (item as MediaItem).durationSeconds;
          source._nativePlaybackTimeSeconds = 0;
          source._nativePlaybackUpdatedAtMs = performance.now();
          source._nativePlaybackSeekSeq = 1;
        }

        project.setLayerSource(layerId, source);
      });
      selectedShader = null;
    }
  }

  // Set video playback mode on the current layer
  function setPlaybackMode(mode: VideoPlaybackMode) {
    if (!$selectedLayerId || !$selectedLayer?.source) return;
    const source = $selectedLayer.source;
    if (source.type !== 'video') return;
    source.playbackMode = mode;
    // Stop timelapse when switching away
    if (mode !== 'timelapse') {
      stopTimelapse();
    }
    project.setLayerSource($selectedLayerId, { ...source });
  }

  // Get the current playback mode for the selected layer
  $: currentPlaybackMode = $selectedLayer?.source?.type === 'video'
    ? ($selectedLayer.source.playbackMode || 'loop')
    : 'loop';

  // ---- Timelapse state ----
  let timelapseInterval: number = 5; // seconds between frames
  let timelapseTimerId: ReturnType<typeof setInterval> | null = null;
  let timelapseState: 'idle' | 'running' | 'paused' = 'idle';
  let timelapseCurrentFrame: number = 0;
  let timelapseTotalFrames: number = 0;
  let showTimelapsePopover: string | null = null;
  let timelapsePopoverPos = { x: 0, y: 0 };
  const ASSUMED_FPS = 30; // assumed fps for frame calculation

  function toggleTimelapsePopover(itemId: string, e: MouseEvent) {
    e.stopPropagation();
    if (showTimelapsePopover === itemId) {
      showTimelapsePopover = null;
      return;
    }
    const btn = e.currentTarget as HTMLElement;
    const rect = btn.getBoundingClientRect();
    timelapsePopoverPos = {
      x: rect.left + rect.width / 2,
      y: rect.top - 8,
    };

    // Calculate total frames from the video element
    const source = $selectedLayer?.source;
    if (source?.videoElement) {
      const vid = source.videoElement;
      const dur = vid.duration || 0;
      timelapseTotalFrames = Math.max(1, Math.floor(dur * ASSUMED_FPS));
      // Set current frame from currentTime
      timelapseCurrentFrame = Math.floor(vid.currentTime * ASSUMED_FPS);
    }

    showTimelapsePopover = itemId;
  }

  /** Mirror a timelapse position into the native decoder. The core decodes
   *  video itself and never reads videoElement.currentTime, which is why
   *  timelapse "played as a normal loop" natively: the mode UI ran, but no
   *  seek ever reached the decoder. Explicit time + a bumped seek
   *  generation + paused playback is exactly the scrub contract the sync
   *  layer already implements. */
  function writeNativeTimelapseSeek(source: MediaSource, timeSeconds: number, paused: boolean) {
    (source as any)._nativePlaybackTimeSeconds = Math.max(0, timeSeconds);
    (source as any)._nativePlaybackSeekSeq = Math.round(Number((source as any)._nativePlaybackSeekSeq ?? 0)) + 1;
    (source as any)._nativePlaybackUpdatedAtMs = performance.now();
    source.isPlaying = !paused;
  }

  function startTimelapse() {
    if (!$selectedLayerId || !$selectedLayer?.source) return;
    const source = $selectedLayer.source;
    if (source.type !== 'video' || !source.videoElement) return;

    const vid = source.videoElement;
    vid.pause();

    // Set mode to timelapse
    source.playbackMode = 'timelapse';
    source.timelapseInterval = timelapseInterval;
    source.timelapseRunning = true;
    writeNativeTimelapseSeek(source, timelapseState !== 'paused' ? 0 : vid.currentTime, true);

    const dur = vid.duration || 0;
    timelapseTotalFrames = Math.max(1, Math.floor(dur * ASSUMED_FPS));

    // If resuming from pause, keep current frame; otherwise start from 0
    if (timelapseState !== 'paused') {
      timelapseCurrentFrame = 0;
      vid.currentTime = 0;
    }

    project.setLayerSource($selectedLayerId, { ...source });

    // Clear any existing timer
    if (timelapseTimerId) clearInterval(timelapseTimerId);

    // Step one frame immediately, then on interval
    timelapseState = 'running';
    timelapseTimerId = setInterval(() => {
      stepTimelapseFrame();
    }, timelapseInterval * 1000);
  }

  function stepTimelapseFrame() {
    if (!$selectedLayerId || !$selectedLayer?.source) return;
    const source = $selectedLayer.source;
    if (source.type !== 'video' || !source.videoElement) return;

    const vid = source.videoElement;
    const dur = vid.duration || 0;
    const frameDuration = 1 / ASSUMED_FPS;

    timelapseCurrentFrame++;
    const newTime = timelapseCurrentFrame * frameDuration;

    if (newTime >= dur) {
      // Reached the end
      stopTimelapse();
      return;
    }

    vid.currentTime = newTime;
    // Force texture update
    if (source.texture) {
      (source.texture as THREE.VideoTexture).needsUpdate = true;
    }
    // Native decoder: hold paused on the stepped frame.
    writeNativeTimelapseSeek(source, newTime, true);
    project.setLayerSource($selectedLayerId, { ...source });
  }

  function pauseTimelapse() {
    if (timelapseTimerId) {
      clearInterval(timelapseTimerId);
      timelapseTimerId = null;
    }
    timelapseState = 'paused';
    if ($selectedLayerId && $selectedLayer?.source) {
      const source = $selectedLayer.source;
      source.timelapseRunning = false;
      project.setLayerSource($selectedLayerId, { ...source });
    }
  }

  function stopTimelapse() {
    if (timelapseTimerId) {
      clearInterval(timelapseTimerId);
      timelapseTimerId = null;
    }
    timelapseState = 'idle';
    timelapseCurrentFrame = 0;
    if ($selectedLayerId && $selectedLayer?.source) {
      const source = $selectedLayer.source;
      source.timelapseRunning = false;
      source._timelapseFrame = 0;
      // Resume normal native playback from the start.
      source.playbackMode = 'loop';
      writeNativeTimelapseSeek(source, 0, false);
      project.setLayerSource($selectedLayerId, { ...source });
    }
  }

  // Click-outside handler for popovers
  function handleGlobalClick(e: MouseEvent) {
    // Close timelapse popover if clicking outside it (only when idle or stopped)
    if (showTimelapsePopover) {
      const target = e.target as HTMLElement;
      if (!target.closest('.timelapse-popover') && !target.closest('.mode-btn')) {
        // If timelapse is idle, close the popover
        if (timelapseState === 'idle') {
          showTimelapsePopover = null;
        }
      }
    }
    // Close loop popover if clicking outside it
    if (showLoopOptions) {
      const target = e.target as HTMLElement;
      if (!target.closest('.loop-options-popover') && !target.closest('.loop-btn')) {
        showLoopOptions = null;
      }
    }
    if (contextMenuOpen || folderContextMenuOpen) {
      const target = e.target as HTMLElement;
      if (!target.closest('.tray-context-menu')) {
        closeTrayContextMenu();
        closeFolderContextMenu();
      }
    }
  }

  // Register/cleanup global click listener
  onMount(() => {
    // Use setTimeout to avoid registering during the same click that opens a popover
    const id = setTimeout(() => {
      document.addEventListener('click', handleGlobalClick);
    }, 0);

    return () => {
      clearTimeout(id);
      document.removeEventListener('click', handleGlobalClick);
    };
  });

  /**
   * A sketch saved in the sketch editor: its tray item takes the new code. An
   * edited shipped sketch arrives as a new item, so the original stays as it
   * shipped.
   */
  function applySketchSave(saved: SketchSaved) {
    if (saved.newItem) {
      const { id, name } = saved.newItem;
      if (!jsAnimations.some((a) => a.id === id)) {
        jsAnimations = [...jsAnimations, { id, name, type: jsItemType(saved.jsAnimation), jsAnimation: { ...saved.jsAnimation } }];
      }
      fillJSAnimationThumbnail(id, saved.jsAnimation);
      return;
    }
    // The item the editor came from, and any other tile still holding the
    // sketch as it was before the save, is the same sketch.
    const matches = (item: JSAnimationItem) => item.id === saved.itemId
      || item.jsAnimation.htmlCode === saved.previousHtml
      || (!saved.itemId && saved.sourceIds.some((sourceId) => sourceBelongsToItem(sourceId, item.id)));
    const updated = new Map<string, JSAnimationSource>();
    for (const item of jsAnimations) {
      if (!matches(item) || item.id.startsWith(BUILT_IN_SKETCH_PREFIX)) continue;
      // Each tile keeps its own control values, as the layers do.
      updated.set(item.id, sketchWithFiles(item.jsAnimation, saved.files));
    }
    if (updated.size === 0) return;
    jsAnimations = jsAnimations.map((item) => {
      const jsAnimation = updated.get(item.id);
      return jsAnimation ? { ...item, type: jsItemType(jsAnimation), jsAnimation } : item;
    });
    for (const [id, jsAnimation] of updated) fillJSAnimationThumbnail(id, jsAnimation);
  }
  const stopSketchSaves = onSketchSaved(applySketchSave);

  /** Open the sketch editor on a tray item. */
  function editSketchItem(item: JSAnimationItem) {
    openSketchEditor({ item: { id: item.id, name: item.name, jsAnimation: item.jsAnimation } });
  }

  onDestroy(() => {
    mediaTrayDestroyed = true;
    stopSketchSaves();
    stopCommunitySketchWatch?.();
    if (shaderCacheWaitInterval) {
      clearInterval(shaderCacheWaitInterval);
      shaderCacheWaitInterval = null;
    }
    resolveShaderCacheWait?.();
    resolveShaderCacheWait = null;
    document.removeEventListener('click', handleGlobalClick);
    stopNdiScan();
    disposeUnusedLiveSources();
    parkLiveSources(liveSources);
    if (timelapseTimerId) clearInterval(timelapseTimerId);
  });

  // =========================================================================
  // MIDI: Media Library browsing + live-source recording
  // Driven by `tray:*` paths forwarded from midiRouter as `midi-tray` events.
  // =========================================================================
  // Tab order / aliases live in ../control/trayTabs so the tray and the
  // `tray:tab:<arg>` control-path validator cannot drift apart.

  // MediaTray is mounted more than once at a time: the editor's right sidebar
  // keeps its instance alive while VJ mode is open (the main content is only
  // `visibility: hidden`, so the native sync keeps running) and VJModePanel
  // mounts its own. Exactly one of them may act on a `midi-tray` event — two
  // would load a clip into the deck *and* overwrite the selected editor
  // layer, start two MediaRecorders on one camera, or desync the cursors.
  const midiTrayInstances: Array<{ readonly vjMode: boolean }> = (_win.__mediaTrayMidiInstances ??= []);
  const midiTrayInstance = { get vjMode() { return vjMode; } };

  // The tray matching the active mode owns the event. If that one is not
  // mounted — VJ mode with its media browser collapsed, say — the surviving
  // tray takes it rather than nobody, so one instance always responds.
  function midiTrayOwnsEvent(): boolean {
    const wantVJ = get(vjClipLauncher).isOpen;
    const owner = midiTrayInstances.find(t => t.vjMode === wantVJ) ?? midiTrayInstances[0];
    return owner === midiTrayInstance;
  }

  let midiCursor = 0;
  // Mirrors the tab the cursor belongs to, so the cursor resets on every tab
  // change — including the tab buttons, which assign `activeTab` directly.
  let midiCursorTab: MediaTrayTabId = activeTab;
  $: if (activeTab !== midiCursorTab) {
    midiCursorTab = activeTab;
    midiCursor = 0;
  }

  // What a controller can step through on the current tab. The Saved tab is
  // a mixed list with its own load flows, so it is skipped for now.
  $: midiBrowseList = (
    activeTab === 'sources' ? liveSources
    : activeTab === 'plugins' ? availablePlugins
    : activeTab === 'js' ? filteredJSAnimations
    : activeTab === 'library' ? []
    // Phone scans render in their own component with their own load flow.
    : activeTab === 'scans' ? []
    : activeTab === 'shaders' && !pickTitle && fxMode !== 'isf' ? []
    : Array.from(new Map(mediaSections.flatMap(s => s.items).map(i => [i.id, i])).values())
  ) as Array<{ id: string }>;
  $: if (midiCursor > Math.max(0, midiBrowseList.length - 1)) midiCursor = Math.max(0, midiBrowseList.length - 1);
  // The highlight only appears once a controller has driven the library (or
  // while MIDI edit mode is open). Without this the first tile of every tab
  // wore the cursor outline for everyone, controller or not.
  let midiCursorShown = false;
  $: midiCursorId = (midiCursorShown || $midiStore.editMode) ? (midiBrowseList[midiCursor]?.id ?? null) : null;
  // Folder tabs list the same item in both the folder and All Clips sections;
  // only the first one (the copy `midiBrowseList` dedups to) wears the cursor.
  $: midiCursorSectionId = mediaSections.find(s => s.items.some(i => i.id === midiCursorId))?.id ?? null;
  $: midiEditMode = $midiStore.editMode;

  function midiSetTab(tab: TrayTab) {
    if (tab === 'specters') {
      activeTab = 'shaders';
      fxMode = 'specters';
    } else if (tab === 'blocks') {
      activeTab = 'shaders';
      fxMode = 'blocks';
    } else if (tab === 'shaders') {
      activeTab = 'shaders';
      fxMode = 'isf';
    } else {
      activeTab = tab;
    }
    if (tab === 'sources') {
      sourcesInitialized = true;
      enumerateWebcams();
    }
    midiCursor = 0;
    void midiRevealCursor();
  }

  function midiStepTab(delta: number) {
    const n = TRAY_TAB_ORDER.length;
    // The phone Scan tab is not in the controller's tab order (it only exists
    // once a phone has sent a scan). It sits between Img and Src, so stepping
    // off it lands on whichever of those is in the direction of travel.
    if (activeTab === 'scans') {
      midiSetTab(delta > 0 ? 'sources' : 'images');
      return;
    }
    const currentKey: TrayTab =
      activeTab === 'shaders'
        ? (fxMode === 'specters' ? 'specters' : fxMode === 'blocks' ? 'blocks' : 'shaders')
        : activeTab;
    const idx = Math.max(0, TRAY_TAB_ORDER.indexOf(currentKey));
    midiSetTab(TRAY_TAB_ORDER[(idx + Math.sign(delta) + n) % n]);
  }

  function midiStepCursor(delta: number) {
    const n = midiBrowseList.length;
    if (!n) return;
    midiCursor = (midiCursor + Math.sign(delta) + n) % n;
    void midiRevealCursor();
  }

  async function midiRevealCursor() {
    await tick();
    if (!midiCursorId) return;
    // Prefer the tile that actually wears the cursor: on a folder tab the id
    // is rendered twice, and only the highlighted copy is worth scrolling to.
    const sel = `[data-tray-id="${CSS.escape(midiCursorId)}"]`;
    const el = document.querySelector<HTMLElement>(`${sel}.midi-cursor`)
      ?? document.querySelector<HTMLElement>(sel);
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  /** "Show in the media tray" from a show clip: switch to the card's tab
   *  and put the browse outline on it. */
  async function handleRevealRequest(e: Event) {
    const detail = (e as CustomEvent<MediaTrayRevealDetail>).detail;
    if (!detail?.id || detail.handled) return;
    if (detail.kind === 'map-blocks') {
      activeTab = 'shaders';
      fxMode = 'blocks';
      detail.handled = true;
      return;
    }
    const tab: MediaTrayTabId = detail.kind === 'video' ? 'videos' : detail.kind === 'image' ? 'images' : detail.kind === 'sketch' ? 'js' : 'shaders';
    activeTab = tab;
    if (tab === 'shaders') fxMode = 'isf';
    await tick();
    const index = midiBrowseList.findIndex((item) => item.id === detail.id);
    if (index < 0) return;
    detail.handled = true;
    midiCursor = index;
    midiCursorShown = true;
    void midiRevealCursor();
  }

  function handleFxModeRequest(e: Event) {
    const mode = (e as CustomEvent<{ mode?: FxLibraryMode }>).detail?.mode;
    if (mode === 'specters' || mode === 'blocks' || mode === 'isf') {
      activeTab = 'shaders';
      fxMode = mode;
    }
  }

  function midiLoadCursor() {
    const item = midiBrowseList[midiCursor] as any;
    if (!item) return;
    if (activeTab === 'sources') addLiveSourceToCurrentMode(item as LiveSource);
    else if (activeTab === 'plugins') addPluginToCurrentMode(item as PluginManifest);
    else addTrayItemToCurrentMode(item);
  }

  // ---- Live-source recording ---------------------------------------------
  // The recorders live on the window (same trick as `__shaderCache` above) so
  // an incidental remount cannot cut a take short: the editor sidebar swaps
  // this tray out as soon as a non-media layer is selected, and VJModePanel's
  // copy unmounts when VJ mode closes. `addRecordedSourceClip` writes to the
  // mediaLibrary store, so a take needs no component instance to finish.
  interface SourceRecording { recorder: MediaRecorder; startedAt: number; source: LiveSource }
  const sourceRecShared = (_win.__mediaTraySourceRec ??= {
    active: writable<Record<string, SourceRecording>>({}),
    tick: writable(0),
    timer: null as ReturnType<typeof setInterval> | null,
  });
  const sourceRecActive: Writable<Record<string, SourceRecording>> = sourceRecShared.active;
  const sourceRecTick: Writable<number> = sourceRecShared.tick;

  // Elapsed seconds per in-flight take, keyed by source id. This has to be a
  // reactive value the markup indexes into: a helper that reads the tick in
  // its own body is not a dependency of the template that calls it, which
  // froze the badge at 0s.
  $: sourceRecElapsed = sourceRecElapsedMap($sourceRecActive, $sourceRecTick);

  function sourceRecElapsedMap(active: Record<string, SourceRecording>, _tick: number): Record<string, number> {
    const now = Date.now();
    const out: Record<string, number> = {};
    for (const [id, r] of Object.entries(active)) out[id] = Math.floor((now - r.startedAt) / 1000);
    return out;
  }

  function streamForSource(source: LiveSource): MediaStream | null {
    if (source.stream && source.stream.getVideoTracks().length) return source.stream;
    // Spout / NDI frames are drawn by native receivers inside Canvas.svelte
    // and have no MediaStream here; fall back to the preview element if any.
    const v = source.videoEl as (HTMLVideoElement & { captureStream?: () => MediaStream }) | undefined;
    return v?.captureStream ? v.captureStream() : null;
  }

  function pickRecorderMime(): string | undefined {
    // MP4 first: Chromium's WebM output has no duration header, which makes
    // seeking / trim / loop points unreliable. WebM is the fallback.
    return [
      'video/mp4;codecs=avc1',
      'video/mp4',
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm',
    ].find(m => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m));
  }

  function toggleSourceRecording(source: LiveSource | undefined) {
    if (!source) return;
    const active = get(sourceRecActive)[source.id];
    if (active) {
      if (active.recorder.state !== 'inactive') active.recorder.stop();
      return;
    }
    if (source.status !== 'live') return;

    const stream = streamForSource(source);
    if (!stream) {
      showToast(`Can't record ${source.name}. NDI and Spout sources can't be recorded to a clip yet.`, 'warning');
      return;
    }

    const mimeType = pickRecorderMime();
    // Same bitrate the main output recorder uses, read at record-start so a
    // settings change lands on the next take. Video-only stream, so the
    // audioBitrate setting does not apply here.
    const videoBitsPerSecond = settings.get().recording?.videoBitrate || 5_000_000;
    const recorder = new MediaRecorder(
      new MediaStream(stream.getVideoTracks()),
      mimeType ? { mimeType, videoBitsPerSecond } : { videoBitsPerSecond },
    );
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    recorder.onstop = () => {
      sourceRecActive.update(active => {
        const { [source.id]: _done, ...rest } = active;
        return rest;
      });
      if (!Object.keys(get(sourceRecActive)).length && sourceRecShared.timer) {
        clearInterval(sourceRecShared.timer);
        sourceRecShared.timer = null;
      }
      const type = recorder.mimeType || mimeType || 'video/webm';
      void addRecordedSourceClip(new Blob(chunks, { type }), source.name);
    };
    recorder.start(1000);
    sourceRecActive.update(active => ({ ...active, [source.id]: { recorder, startedAt: Date.now(), source } }));
    if (!sourceRecShared.timer) sourceRecShared.timer = setInterval(() => sourceRecTick.update(t => t + 1), 500);
  }

  async function addRecordedSourceClip(blob: Blob, sourceName: string) {
    if (!blob.size) return;
    const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
    const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, '');
    const name = `${sourceName.replace(/^(Spout|NDI):\s*/i, '')} ${stamp}`;
    const id = generateUUID();
    const url = URL.createObjectURL(blob);
    // Persists the blob into the project-assets folder on desktop so the clip
    // survives save / reload (data URL fallback in the browser build).
    const { assetRef } = await createAssetRefFromGeneratedBlob(blob, `${name}.${ext}`, blob.type, url);

    const video = document.createElement('video');
    video.loop = true;
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = url;

    mediaLibrary.addItem({ id, name, src: url, type: 'video', videoElement: video, thumbnail: '', _assetRef: assetRef });
    showToast(`Clip added to Vid: ${name}`, 'info');

    await new Promise<void>((resolve) => {
      let ok = false;
      const done = () => { if (!ok) { ok = true; resolve(); } };
      video.onloadeddata = done;
      video.onerror = done;
      if (video.readyState >= 2) done();
      setTimeout(done, 5000);
    });
    try {
      const thumbnail = await captureVideoThumbnail(video);
      if (thumbnail) mediaLibrary.updateItem(id, { thumbnail });
    } catch { /* tile just stays blank */ }
  }

  function stopAllSourceRecordings() {
    for (const r of Object.values(get(sourceRecActive))) {
      if (r.recorder.state !== 'inactive') r.recorder.stop();
    }
    if (sourceRecShared.timer) { clearInterval(sourceRecShared.timer); sourceRecShared.timer = null; }
  }

  // Genuine app teardown is the only thing that should cut a take short — an
  // unmount must not. Registered once per window, and the closure only touches
  // the shared registry, so it outlives whichever instance installed it.
  if (!_win.__mediaTraySourceRecTeardown) {
    _win.__mediaTraySourceRecTeardown = true;
    window.addEventListener('pagehide', () => stopAllSourceRecordings());
  }

  // ---- Event bridge from midiRouter --------------------------------------
  function handleMidiTray(e: Event) {
    if (!midiTrayOwnsEvent()) return;
    midiCursorShown = true;
    const { action, arg, value, mode } = (e as CustomEvent<{ action: string; arg?: string; value: number; mode: string }>).detail;
    const isRelative = mode === 'relative';
    const pressed = value > 0;

    switch (action) {
      case 'tab':
        if (isRelative) { if (value !== 0) midiStepTab(value); return; }
        if (!pressed) return;
        if (arg === 'next') midiStepTab(1);
        else if (arg === 'prev') midiStepTab(-1);
        else if (arg && TRAY_TAB_ALIASES[arg]) midiSetTab(TRAY_TAB_ALIASES[arg]);
        return;
      case 'next':
        if (pressed) midiStepCursor(1);
        return;
      case 'prev':
        if (pressed) midiStepCursor(-1);
        return;
      case 'browse':
        if (isRelative) { if (value !== 0) midiStepCursor(value); return; }
        // Absolute knob / slider: position maps across the whole list.
        if (midiBrowseList.length) {
          midiCursor = Math.round(Math.max(0, Math.min(1, value)) * (midiBrowseList.length - 1));
          void midiRevealCursor();
        }
        return;
      case 'load':
        if (pressed) midiLoadCursor();
        return;
      case 'rec': {
        if (!pressed) return;
        if (arg !== undefined && /^\d+$/.test(arg)) {
          toggleSourceRecording(liveSources[parseInt(arg, 10)]);
        } else if (activeTab === 'sources') {
          toggleSourceRecording(liveSources[midiCursor]);
        } else {
          // Off the Sources tab: stop whatever take is in flight — including
          // one started by a tray instance that has since unmounted — else
          // start the first live source, so one pad works mid-set.
          const recording = Object.values(get(sourceRecActive))[0];
          toggleSourceRecording(recording ? recording.source : liveSources.find(s => s.status === 'live'));
        }
        return;
      }
    }
  }

  onMount(() => {
    midiTrayInstances.push(midiTrayInstance);
    // Take back the captures an earlier tray left running for a layer or clip.
    adoptParkedLiveSources();
    // Give a take that outlived its tray its card back, so it stays visible
    // and stoppable instead of recording invisibly.
    const orphans = Object.values(get(sourceRecActive))
      .map(r => r.source)
      .filter(s => !liveSources.some(existing => existing.id === s.id));
    if (orphans.length) liveSources = [...liveSources, ...orphans];

    window.addEventListener('midi-tray', handleMidiTray);
    window.addEventListener(MEDIA_TRAY_REVEAL_EVENT, handleRevealRequest);
    window.addEventListener('ga:media-tray-fx-mode', handleFxModeRequest);
    return () => {
      window.removeEventListener('midi-tray', handleMidiTray);
      window.removeEventListener(MEDIA_TRAY_REVEAL_EVENT, handleRevealRequest);
      window.removeEventListener('ga:media-tray-fx-mode', handleFxModeRequest);
      const i = midiTrayInstances.indexOf(midiTrayInstance);
      if (i >= 0) midiTrayInstances.splice(i, 1);
      // Recordings deliberately survive: see the registry comment above.
    };
  });

  // Shader param modulation — cached layer index, shared helpers from modulation.ts
  $: selectedLayerIdx = $layers.findIndex(l => l.id === $selectedLayerId);
  /** What Auto, a modulation or Music motion plays on this shader input now
   *  (liveParams.ts); the stored value is where it rests. `_tick` is the
   *  live tick, passed so the template re-reads it. Not while a show block
   *  is being edited: the values are the block's then. */
  function mapLiveShaderValue(_tick: number, inputName: string): number | undefined {
    return $activeBlock ? undefined : liveLayerValue($selectedLayerId ?? undefined, `shader:${inputName}`);
  }

  // Reactive subscription so the panel re-renders when a mod
  // is added / changed. getShaderModulation READS DIRECTLY from
  // this reactive map (not via modulationStore.getModulation
  // which is a snapshot read) — that's the only way Svelte's
  // template tracking sees the call as a dependency on the store.
  $: mappingModMap = $modulationStore;

  function getShaderModulation(paramName: string): ParamModulation | undefined {
    if (selectedLayerIdx < 0) return undefined;
    // Target='mapping' — these mods write to project.layers[i].source.shaderValues
    // via the mapping updater, not VJ deck slots.
    return mappingModMap.get(modKeyShader(selectedLayerIdx, paramName, 'A', 'mapping'));
  }

  /** Read the current Auto config for a mapping-mode shader param,
   *  reading from the live layer source so Svelte tracks the
   *  dependency from template `{@const}` sites. */
  function getMappingShaderAuto(paramName: string): import('../types').AutoConfig | undefined {
    if (!$selectedLayer?.source) return undefined;
    return $selectedLayer.source.shaderValueAuto?.[paramName];
  }

  /** Update one field on a mapping-mode shader param's Auto config.
   *  Writes through project.setShaderValueAuto so the sidecar rides
   *  with the layer and the autoEngine animates it. */
  function setMappingAutoField<K extends keyof import('../types').AutoConfig>(
    paramName: string,
    field: K,
    value: import('../types').AutoConfig[K],
  ) {
    if (!$selectedLayerId) return;
    const cur = getMappingShaderAuto(paramName);
    if (!cur) return;
    project.setShaderValueAuto($selectedLayerId, paramName, { ...cur, [field]: value });
  }

  /** Source-change handler for mapping-mode shader params. Splits
   *  Auto onto the sidecar path; everything else stays on the audio
   *  modulation store. */
  function setMappingShaderSource(paramName: string, source: ModSource, paramMin: number, paramMax: number) {
    if (!$selectedLayerId) return;
    if (source === 'auto') {
      const existingMod = selectedLayerIdx >= 0
        ? modulationStore.getModulation(selectedLayerIdx, paramName, 'A', 'mapping')
        : undefined;
      if (existingMod && existingMod.source !== 'manual') {
        setParamModSource(selectedLayerIdx, paramName, 'manual', 'A', 'mapping');
      }
      const existingAuto = getMappingShaderAuto(paramName);
      project.setShaderValueAuto(
        $selectedLayerId,
        paramName,
        existingAuto ?? { phase: 0, mode: 'loop', speedHz: 0.15, min: paramMin, max: paramMax, playing: true }
      );
      return;
    }
    // Switching away from Auto — clear the sidecar.
    if (getMappingShaderAuto(paramName)) {
      project.setShaderValueAuto($selectedLayerId, paramName, null);
    }
    if (selectedLayerIdx >= 0) {
      const current = selectedShader?.values?.[paramName];
      setParamModSource(selectedLayerIdx, paramName, source, 'A', 'mapping', undefined,
        { value: typeof current === 'number' ? current : paramMin, min: paramMin, max: paramMax });
    }
  }

  // ── Mod tray (anchored popover owning all modulation tuning) ──────
  let mapModTrayParam: string | null = null;
  let mapModTrayAnchor: HTMLElement | null = null;

  function toggleMapModTray(paramName: string, anchor: HTMLElement) {
    if (mapModTrayParam === paramName) {
      mapModTrayParam = null;
    } else {
      mapModTrayParam = paramName;
      mapModTrayAnchor = anchor;
    }
  }

  function patchMappingShaderMod(paramName: string, patch: Partial<ParamModulation>) {
    if (selectedLayerIdx < 0) return;
    updateParamMod(selectedLayerIdx, paramName, patch, 'A', 'mapping');
  }

  function patchMappingShaderAuto(paramName: string, patch: Partial<import('../types').AutoConfig>) {
    if (!$selectedLayerId) return;
    const cur = getMappingShaderAuto(paramName);
    if (!cur) return;
    project.setShaderValueAuto($selectedLayerId, paramName, { ...cur, ...patch });
  }

  // Close the tray when the shader panel goes away or layer changes.
  $: if (!selectedShader || selectedLayerIdx < 0) mapModTrayParam = null;

  /** Reset every shader param on the open shader to its catalog
   *  default. Also clears any active modulation so the
   *  modulation engine doesn't immediately overwrite the values
   *  we just snapped back. */
  function resetMappingShaderToDefaults() {
    if (selectedShader && $activeBlock) {
      const defaults: Record<string, number | boolean> = {};
      for (const input of selectedShader.inputs) {
        if ((input.TYPE === 'float' || input.TYPE === 'long') && typeof input.DEFAULT === 'number') defaults[input.NAME] = input.DEFAULT;
        else if (input.TYPE === 'bool' && typeof input.DEFAULT === 'boolean') defaults[input.NAME] = input.DEFAULT;
      }
      setBlockShaderValues(defaults);
      return;
    }
    if (!selectedShader || selectedLayerIdx < 0) return;
    for (const input of selectedShader.inputs) {
      const existingMod = modulationStore.getModulation(selectedLayerIdx, input.NAME, 'A', 'mapping');
      if (existingMod && existingMod.source !== 'manual') {
        setParamModSource(selectedLayerIdx, input.NAME, 'manual', 'A', 'mapping');
      }
      // Clear Auto sidecar so the playhead stops driving the value
      // we're about to snap back.
      if ($selectedLayerId && $selectedLayer?.source?.shaderValueAuto?.[input.NAME]) {
        project.setShaderValueAuto($selectedLayerId, input.NAME, null);
      }
      if (input.DEFAULT === undefined || input.DEFAULT === null) continue;
      if (input.TYPE === 'float' || input.TYPE === 'long') {
        if (typeof input.DEFAULT === 'number') {
          updateShaderParam(input.NAME, input.DEFAULT);
        }
      } else if (input.TYPE === 'bool') {
        if (typeof input.DEFAULT === 'boolean') {
          updateShaderParam(input.NAME, input.DEFAULT);
        }
      }
    }
  }

  // Copy this box's shader settings, to paste onto another box.
  function copyShaderSettings() {
    if (!selectedShader) return;
    const live = $activeBlock ? selectedShader.values : ($selectedLayer?.source?.shaderValues ?? selectedShader.values);
    copiedShaderParams.set({
      shaderName: selectedShader.name,
      src: String(selectedShader.src ?? ''),
      values: copyableValues(selectedShader.inputs.map((i) => i.NAME), live as Record<string, unknown>),
    });
  }

  // Paste copied settings: every input this shader shares with the copied one.
  function pasteShaderSettings() {
    const copied = $copiedShaderParams;
    if (!selectedShader || !copied) return;
    const values = pastableValues(copied, selectedShader.inputs.map((i) => i.NAME));
    if ($activeBlock) {
      setBlockShaderValues(values);
      Object.assign(selectedShader.values, values);
      return;
    }
    for (const [name, value] of Object.entries(values)) updateShaderParam(name, value);
  }

  // Update shader parameter value
  function updateShaderParam(inputName: string, value: number | boolean | number[]) {
    // A show block being edited: the value is the block's, not the layer's.
    if (selectedShader && $activeBlock) {
      selectedShader.values[inputName] = value;
      setBlockShaderValue(inputName, value);
      return;
    }
    if (!selectedShader || !$selectedLayerId || !$selectedLayer?.source) return;

    selectedShader.values[inputName] = value;

    // Through the store (a new source, never the stored one written in
    // place): a drag of one slider is one undo step.
    if ($selectedLayer.source.shaderValues) project.setLayerShaderValue($selectedLayerId, inputName, value);

    // Keep modulation base value in sync with slider (mapping mode)
    if (typeof value === 'number' && selectedLayerIdx >= 0) {
      setBaseValue(selectedLayerIdx, inputName, value);
      // Range-mode modulation: the slider sets the resting end.
      const mod = mappingModMap.get(modKeyShader(selectedLayerIdx, inputName, 'A', 'mapping'));
      const input = selectedShader.inputs.find(i => i.NAME === inputName);
      if (mod && hasModRange(mod) && input) {
        const lo = input.MIN ?? 0, hi = input.MAX ?? 1;
        patchMappingShaderMod(inputName, rangeWithRestAt(mod, hi > lo ? (value - lo) / (hi - lo) : 0));
      }
    }

    // Auto-keyframe: if this track is armed, record a keyframe at the current playhead
    if (typeof value === 'number' || typeof value === 'boolean') {
      const trackKey = `shader:${inputName}`;
      const label = selectedShader.inputs?.find(i => i.NAME === inputName)?.LABEL || inputName;
      keyframeTimeline.autoRecord($selectedLayerId, trackKey, value, label, typeof value === 'boolean' ? 'boolean' : 'number');
    }
  }

  // Update shader image input reference
  function updateShaderImageInput(inputName: string, ref: ImageInputRef | null) {
    if (selectedShader && $activeBlock) {
      selectedShader.imageInputRefs[inputName] = ref;
      setBlockShaderImageInput(inputName, ref);
      return;
    }
    if (!selectedShader || !$selectedLayerId || !$selectedLayer?.source) return;

    selectedShader.imageInputRefs[inputName] = ref;

    // Proactively load texture for media items so it's ready when the render loop needs it
    if (ref && ref.type === 'media') {
      const mediaItem = $mediaLibrary.find(m => m.id === ref.id);
      if (mediaItem && !mediaItem.texture) {
        console.log('[Shader Image Input] Proactively loading texture for:', mediaItem.name);
        if (mediaItem.type === 'image') {
          const loader = new THREE.TextureLoader();
          loader.load(
            mediaItem.src,
            (texture) => {
              texture.minFilter = THREE.LinearFilter;
              texture.magFilter = THREE.LinearFilter;
              texture.needsUpdate = true;
              console.log('[Shader Image Input] Texture preloaded for:', mediaItem.name);
              mediaLibrary.setTexture(mediaItem.id, texture);
            },
            undefined,
            (err) => {
              console.error('[Shader Image Input] Failed to preload texture:', mediaItem.name, err);
            }
          );
        } else if (mediaItem.type === 'video' && mediaItem.videoElement) {
          const videoTex = new THREE.VideoTexture(mediaItem.videoElement);
          videoTex.minFilter = THREE.LinearFilter;
          videoTex.magFilter = THREE.LinearFilter;
          console.log('[Shader Image Input] Video texture created for:', mediaItem.name);
          mediaLibrary.setTexture(mediaItem.id, videoTex);
        }
      }
    }

    // Update the layer source
    const source = $selectedLayer.source;
    if (!source.shaderImageInputs) {
      source.shaderImageInputs = {};
    }

    if (ref) {
      source.shaderImageInputs[inputName] = ref;
    } else {
      delete source.shaderImageInputs[inputName];
    }

    project.setLayerSource($selectedLayerId, { ...source });
  }

  function removeItem(item: MediaItem | ShaderItem | JSAnimationItem) {
    if ('jsAnimation' in item) {
      // It's a JS animation
      removeJSAnimation(item.id);
    } else if ('shaderCode' in item) {
      // If it's a manifest shader (ISF path), persist to hidden list
      if (item.src.startsWith('./ISF') || item.src.startsWith('/ISF')) {
        hiddenShaders.add(item.id);
        hiddenShaders = hiddenShaders;
        localStorage.setItem(HIDDEN_SHADERS_KEY, JSON.stringify([...hiddenShaders]));
      }
      shaders = shaders.filter(s => s.id !== item.id);
      if (item.src.startsWith('blob:')) {
        URL.revokeObjectURL(item.src);
      }
    } else {
      mediaLibrary.removeItem(item.id);
    }
  }

  async function handleLibraryAdd(event: CustomEvent) {
    const entries = event.detail as Array<{ file: string; tier?: string; category?: string; defaults?: Record<string, any> }>;
    showShaderLibrary = false;

    for (const entry of entries) {
      const shaderId = `isf:${entry.file}`;
      // Remove from hidden list if previously hidden
      if (hiddenShaders.has(shaderId)) {
        hiddenShaders.delete(shaderId);
        localStorage.setItem(HIDDEN_SHADERS_KEY, JSON.stringify([...hiddenShaders]));
      }
      // Skip if already loaded
      if (shaders.some(s => s.id === shaderId)) continue;

      try {
        const encodedPath = entry.file.split('/').map(encodeURIComponent).join('/');
        const response = await fetch(`./ISF/${encodedPath}`);
        const shaderCode = await response.text();
        const parsed = parseISF(shaderCode);

        const shaderItem: ShaderItem = {
          id: shaderId,
          name: entry.file.replace('.fs', '').replace('DM-', '').replace('SM-', '').replace('AR-', ''),
          src: `./ISF/${encodedPath}`,
          shaderCode,
          inputs: parsed.metadata.INPUTS as ISFInputDef[],
          values: {},
          imageInputRefs: {},
          description: parsed.metadata.DESCRIPTION,
          tier: (entry.tier as 'demo' | 'starter' | 'pro') || 'demo',
          category: entry.category || '',
        };
        shaderItem.loadRating = getShaderLoadRating(shaderItem.shaderCode, shaderItem.inputs.length);

        for (const input of shaderItem.inputs) {
          if (input.TYPE === 'image') {
            shaderItem.imageInputRefs[input.NAME] = null;
          } else {
            const manifestDefault = entry.defaults?.[input.NAME];
            shaderItem.values[input.NAME] = manifestDefault !== undefined
              ? manifestDefault
              : getInputDefault(input) as number | boolean | number[];
          }
        }

        shaders = [...shaders, shaderItem];
      } catch (err) {
        console.error(`Failed to load shader ${entry.file}:`, err);
      }
    }

    // Update cache
    shaderCache.shaders = shaders;
    // Generate thumbnails for newly added shaders
    generateMissingThumbnails();
  }

  function getMediaItemLocalPath(item: MediaItem): string | null {
    return item._assetRef?.originalPath || runtimeVideoUrlToPath(item.src);
  }

  function loopAssetRefFromPath(outputPath: string | undefined, name: string, size?: number): MediaItem['_assetRef'] {
    if (!outputPath) return undefined;
    return {
      kind: 'local-file',
      originalPath: outputPath,
      name,
      mime: 'video/mp4',
      size,
      lastModified: Date.now(),
    };
  }

  async function waitForVideoFrame(video: HTMLVideoElement): Promise<void> {
    await new Promise<void>((resolve) => {
      const done = () => {
        video.removeEventListener('loadeddata', done);
        resolve();
      };
      video.addEventListener('loadeddata', done, { once: true });
      if (video.readyState >= 2) done();
      setTimeout(done, 5000);
    });
  }

  async function blobFromUrl(url: string): Promise<Blob> {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`Failed to read generated loop (${resp.status})`);
    return await resp.blob();
  }

  async function addLoopResultToLibrary(
    item: MediaItem,
    result: { url: string; outputPath?: string; size?: number },
    generatedName: string,
    savePrefix: string,
  ) {
    const loopedUrl = result.url;
    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.loop = true;
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = loopedUrl;

    await waitForVideoFrame(video);

    let loopBlob: Blob | null = null;
    let loopAssetRef = loopAssetRefFromPath(result.outputPath, generatedName, result.size);

    if (!loopAssetRef) {
      try {
        loopBlob = await blobFromUrl(loopedUrl);
        const captured = await createAssetRefFromGeneratedBlob(
          loopBlob,
          generatedName,
          loopBlob.type || 'video/mp4',
          loopedUrl,
        );
        loopAssetRef = captured.assetRef;
      } catch (err) {
        console.warn('[Loop] Failed to persist generated loop asset:', err);
      }
    }

    const newItem: MediaItem = {
      id: generateUUID(),
      name: generatedName,
      src: loopedUrl,
      type: 'video',
      videoElement: video,
      thumbnail: await captureVideoThumbnail(video),
      _assetRef: loopAssetRef,
    };

    mediaLibrary.addItem(newItem);

    try {
      if (!loopBlob) loopBlob = await blobFromUrl(loopedUrl);
      const baseName = item.name.replace(/\.[^/.]+$/, '');
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const safeName = baseName.replace(/[^a-zA-Z0-9_\- ]/g, '').trim().replace(/\s+/g, '_');
      await downloadRecording(loopBlob, `${savePrefix}_${safeName}_${timestamp}.mp4`);
    } catch (err) {
      console.warn('[Loop] Disk save failed (non-fatal):', err);
    }
  }

  function veoAspectFromSize(width: number, height: number): '16:9' | '9:16' {
    return width > 0 && height > 0 && height > width ? '9:16' : '16:9';
  }

  async function seekVideo(video: HTMLVideoElement, time: number): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        video.removeEventListener('seeked', onSeeked);
        video.removeEventListener('error', onError);
      };
      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (err) reject(err);
        else resolve();
      };
      const onSeeked = () => finish();
      const onError = () => finish(new Error('Failed to seek video frame.'));
      video.addEventListener('seeked', onSeeked, { once: true });
      video.addEventListener('error', onError, { once: true });
      video.currentTime = Math.max(0, time);
      setTimeout(() => finish(), 2500);
    });
  }

  async function canvasToJpegBlob(canvas: HTMLCanvasElement): Promise<Blob> {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
    if (!blob) throw new Error('Failed to encode video frame.');
    return blob;
  }

  async function captureLoopBridgeFrames(src: string): Promise<{
    firstFrame: Blob;
    lastFrame: Blob;
    width: number;
    height: number;
    duration: number;
  }> {
    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        video.removeEventListener('loadedmetadata', onLoaded);
        video.removeEventListener('error', onError);
      };
      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (err) reject(err);
        else resolve();
      };
      const onLoaded = () => finish();
      const onError = () => finish(new Error('Failed to load video for loop frames.'));
      video.addEventListener('loadedmetadata', onLoaded, { once: true });
      video.addEventListener('error', onError, { once: true });
      video.src = src;
      video.load();
      setTimeout(() => finish(new Error('Timed out loading video frames.')), 8000);
    });

    const sourceW = video.videoWidth || 1280;
    const sourceH = video.videoHeight || 720;
    const scale = Math.min(1, 1920 / Math.max(sourceW, sourceH));
    const width = Math.max(2, Math.round(sourceW * scale));
    const height = Math.max(2, Math.round(sourceH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not capture video frames.');

    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    await seekVideo(video, Math.min(0.08, Math.max(0, duration * 0.05)));
    ctx.drawImage(video, 0, 0, width, height);
    const firstFrame = await canvasToJpegBlob(canvas);

    await seekVideo(video, Math.max(0, duration - 0.08));
    ctx.drawImage(video, 0, 0, width, height);
    const lastFrame = await canvasToJpegBlob(canvas);

    video.removeAttribute('src');
    video.load();
    return { firstFrame, lastFrame, width, height, duration };
  }

  async function createCrossfadeLoopFromVideo(item: MediaItem, generatedName: string) {
    const result = await createLoopWithResult(item.src, loopCrossfadeDuration, (progress) => {
      loopProgress = progress;
    }, loopTransitionType, {
      inputPath: getMediaItemLocalPath(item),
      inputName: item.name,
      outputName: generatedName,
    });

    await addLoopResultToLibrary(item, result, generatedName, 'Loop');
  }

  async function createVeoBridgeLoopFromVideo(item: MediaItem, generatedName: string) {
    const ai = get(settings).ai;
    if (!ai.geminiApiKey) {
      throw new Error('Gemini API key required. Configure it in Settings > AI.');
    }

    loopProgress = { stage: 'processing', progress: 0.05, message: 'Capturing loop frames...' };
    const frames = await captureLoopBridgeFrames(item.src);

    // Gemini Omni draws the bridge from the clip's last frame back to its first.
    const stepProgress = [0.15, 0.4, 0.8];
    let step = 0;
    const bridge = await generateOmniVideo({
      apiKey: ai.geminiApiKey,
      prompt: loopVeoPrompt.trim() || 'Create a smooth seamless visual transition.',
      model: ai.veoModel as OmniModel,
      aspectRatio: veoAspectFromSize(frames.width, frames.height),
      durationSeconds: 8,
      firstFrame: frames.lastFrame,
      lastFrame: frames.firstFrame,
    }, {
      timeoutMs: 10 * 60_000,
      onStatus: (message) => {
        loopProgress = { stage: 'processing', progress: stepProgress[Math.min(step++, stepProgress.length - 1)], message };
      },
    });
    if (!bridge.blob) throw new Error(bridge.error || 'Gemini Omni did not return a bridge video.');
    const bridgeBlob = bridge.blob;

    const result = await appendNativeVideoSegment(item.src, bridgeBlob, (progress) => {
      loopProgress = {
        ...progress,
        progress: 0.82 + progress.progress * 0.16,
      };
    }, {
      inputPath: getMediaItemLocalPath(item),
      inputName: item.name,
      outputName: generatedName,
      width: frames.width,
      height: frames.height,
    });

    await addLoopResultToLibrary(item, result, generatedName, 'Omni_Loop');
  }

  // Create a seamless loop from a video
  async function createLoopFromVideo(item: MediaItem) {
    if (loopingVideoId) return; // Already processing
    if (item.type !== 'video') return;

    loopingVideoId = item.id;
    showLoopOptions = null;
    loopProgress = { stage: 'loading', progress: 0, message: 'Initializing...' };

    const baseName = item.name.replace(/\.[^/.]+$/, '');
    const generatedName = loopCreationMode === 'veo'
      ? `${baseName} (Omni Loop).mp4`
      : `${baseName} (Loop).mp4`;

    try {
      if (loopCreationMode === 'veo') {
        await createVeoBridgeLoopFromVideo(item, generatedName);
      } else {
        await createCrossfadeLoopFromVideo(item, generatedName);
      }

      loopProgress = { stage: 'complete', progress: 1, message: 'Loop created & saved!' };

      setTimeout(() => {
        loopingVideoId = null;
        loopProgress = null;
      }, 1500);

    } catch (error) {
      console.error('Failed to create loop:', error);
      loopProgress = {
        stage: 'error',
        progress: 0,
        message: error instanceof Error ? error.message : 'Failed to create loop',
      };

      setTimeout(() => {
        loopingVideoId = null;
        loopProgress = null;
      }, 4000);
    }
  }

  $: currentItems = activeTab === 'videos' ? videos : activeTab === 'images' ? images : activeTab === 'js' ? filteredJSAnimations : filteredByCategory;
  // The project is written every frame while modulation runs. Rebuild the
  // folders only when the saved folder list itself is replaced, so the
  // folder views below keep their identity in between.
  let mediaFoldersSource: unknown;
  $: if ($project.mediaFolders !== mediaFoldersSource) {
    mediaFoldersSource = $project.mediaFolders;
    mediaFolders = Array.isArray($project.mediaFolders)
      ? $project.mediaFolders
        .filter((f) => FOLDER_TABS.includes(f.tab as FolderTab))
        .map((f) => ({ ...f, itemIds: Array.from(new Set(f.itemIds || [])) }))
      : [];
  }
  $: activeTabFolders = FOLDER_TABS.includes(activeTab as FolderTab)
    ? mediaFolders.filter(f => f.tab === activeTab)
    : [];
  $: if (activeFolderId && !activeTabFolders.some(f => f.id === activeFolderId)) {
    activeFolderId = null;
  }
  $: activeFolder = activeFolderId
    ? activeTabFolders.find(f => f.id === activeFolderId) || null
    : null;
  $: activeFolderIds = new Set(activeFolder?.itemIds ?? []);
  $: activeFolderItems = activeFolder
    ? currentItems.filter(item => activeFolderIds.has(item.id))
    : [];
  $: isFolderTab = FOLDER_TABS.includes(activeTab as FolderTab);
  // Shaders tab: the section label and the Folders toggle share one row.
  $: shaderHeadRow = activeTab === 'shaders' && shaderCategories.length > 1;
  $: mediaSections = (() => {
    // Shader tab with active folder: show only folder items, no duplicate "All Clips"
    if (activeTab === 'shaders' && activeFolderId && activeFolder) {
      return [{
        id: `folder-${activeFolder.id}`,
        label: activeFolder.name,
        items: currentItems, // already filtered by folder in filteredByCategory
        kind: 'folder' as const,
      }];
    }
    // Shader tab without folder: just show filtered items (by category or all)
    if (activeTab === 'shaders') {
      return [{
        id: 'all-clips',
        label: shaderCategoryFilter || 'All shaders',
        items: currentItems,
        kind: 'all' as const,
      }];
    }
    // Other tabs (videos, images) with folder system
    if (isFolderTab && activeFolder) {
      return [
        {
          id: `folder-${activeFolder.id}`,
          label: `Folder: ${activeFolder.name}`,
          items: activeFolderItems,
          kind: 'folder' as const,
        },
        {
          id: 'all-clips',
          label: 'All clips',
          items: currentItems,
          kind: 'all' as const,
        },
      ];
    }
    return [{
      id: 'all-clips',
      label: 'All clips',
      items: currentItems,
      kind: 'all' as const,
    }];
  })();
  $: if (shaders.length > 0) {
    ensureDefaultShaderFolders();
  }

  // Filtered JS animations based on filter
  $: filteredJSAnimations = jsFilter === 'all'
    ? jsAnimations
    : jsAnimations.filter(a => a.type === jsFilter);

  function getVisibleItemsForSelection() {
    return currentItems;
  }

  /** Hover/drag-start pre-arm so a subsequent click triggers the clip with
   *  zero decoder cold-start — the native core pre-rolls a paused `library:`
   *  session and hands it over at bind time (music-sync trigger latency). */
  function armTrayVideoItem(item: MediaItem | ShaderItem | JSAnimationItem) {
    if (!('type' in item) || item.type !== 'video' || !item.src || isPhoneFeedUri(item.src)) return;
    armNativeLibraryVideo({
      id: item.id,
      src: item.src,
      videoElement: (item as MediaItem).videoElement ?? null,
      durationSeconds: (item as MediaItem).durationSeconds,
      videoWidth: (item as MediaItem).videoWidth, videoHeight: (item as MediaItem).videoHeight,
      assetRef: (item as MediaItem)._assetRef,
    });
  }

  function handleTrayItemClick(itemId: string, e: MouseEvent, apply: () => void) {
    const visible = getVisibleItemsForSelection();
    const index = visible.findIndex(i => i.id === itemId);
    const isToggle = e.ctrlKey || e.metaKey;
    const isShift = e.shiftKey;

    if (isShift && lastTraySelectIndex !== null && index >= 0) {
      const start = Math.min(lastTraySelectIndex, index);
      const end = Math.max(lastTraySelectIndex, index);
      const range = visible.slice(start, end + 1).map(i => i.id);
      selectedTrayItemIds = isToggle
        ? Array.from(new Set([...selectedTrayItemIds, ...range]))
        : range;
      return;
    }

    if (isToggle) {
      selectedTrayItemIds = selectedTrayItemIds.includes(itemId)
        ? selectedTrayItemIds.filter(id => id !== itemId)
        : [...selectedTrayItemIds, itemId];
      lastTraySelectIndex = index >= 0 ? index : lastTraySelectIndex;
      return;
    }

    selectedTrayItemIds = [itemId];
    lastTraySelectIndex = index >= 0 ? index : null;
    apply();
  }

  function openTrayContextMenu(itemId: string, e: MouseEvent) {
    e.preventDefault();
    const inSelection = selectedTrayItemIds.includes(itemId);
    if (!inSelection) {
      selectedTrayItemIds = [itemId];
    }
    const estimatedWidth = 220;
    const estimatedHeight = 52 + Math.max(0, activeTabFolders.length) * 34;
    const margin = 8;
    contextMenuOpen = true;
    contextMenuX = Math.min(e.clientX, window.innerWidth - estimatedWidth - margin);
    contextMenuY = Math.min(e.clientY, window.innerHeight - estimatedHeight - margin);
  }

  function closeTrayContextMenu() {
    contextMenuOpen = false;
  }

  function assignItemsToFolder(folderId: string, itemIds: string[]) {
    const targetIds = Array.from(new Set(itemIds));
    const nextFolders = mediaFolders.map(folder =>
      folder.id === folderId
        ? { ...folder, itemIds: Array.from(new Set([...folder.itemIds, ...targetIds])) }
        : folder
    );
    project.setMediaFolders(nextFolders);
    closeTrayContextMenu();
  }

  function removeItemsFromFolder(folderId: string, itemIds: string[]) {
    const removeSet = new Set(itemIds);
    const nextFolders = mediaFolders.map(folder =>
      folder.id === folderId
        ? { ...folder, itemIds: folder.itemIds.filter(id => !removeSet.has(id)) }
        : folder
    );
    project.setMediaFolders(nextFolders);
    closeTrayContextMenu();
  }

  function renameFolder(folderId: string) {
    const folder = mediaFolders.find(f => f.id === folderId);
    if (!folder) return;
    folderInputMode = 'rename';
    folderInputValue = folder.name;
    folderInputTargetId = folderId;
    closeFolderContextMenu();
  }

  function deleteFolder(folderId: string) {
    const folder = mediaFolders.find(f => f.id === folderId);
    if (!folder) return;
    const nextFolders = mediaFolders.filter(f => f.id !== folderId);
    project.setMediaFolders(nextFolders);
    if (activeFolderId === folderId) activeFolderId = null;
    closeTrayContextMenu();
  }

  // Inline rename/create input state
  let folderInputMode: 'create' | 'rename' | null = null;
  let folderInputValue = '';
  let folderInputTargetId: string | null = null;

  // Folder drag reorder state
  let draggedFolderIndex: number | null = null;
  let dragOverFolderIndex: number | null = null;

  function handleFolderReorder(targetIndex: number) {
    if (draggedFolderIndex === null || draggedFolderIndex === targetIndex) return;
    const tabFolders = activeTabFolders;
    const otherFolders = mediaFolders.filter(f => f.tab !== activeTab);
    const reordered = [...tabFolders];
    const [moved] = reordered.splice(draggedFolderIndex, 1);
    reordered.splice(targetIndex, 0, moved);
    project.setMediaFolders([...otherFolders, ...reordered]);
    draggedFolderIndex = null;
    dragOverFolderIndex = null;
  }

  // Folder chip context menu state
  let folderContextMenuOpen = false;
  let folderContextMenuX = 0;
  let folderContextMenuY = 0;
  let folderContextMenuId: string | null = null;

  function openFolderContextMenu(folderId: string, e: MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    folderContextMenuId = folderId;
    folderContextMenuX = Math.min(e.clientX, window.innerWidth - 200);
    folderContextMenuY = Math.min(e.clientY, window.innerHeight - 120);
    folderContextMenuOpen = true;
    contextMenuOpen = false; // close item context menu if open
  }

  function closeFolderContextMenu() {
    folderContextMenuOpen = false;
    folderContextMenuId = null;
  }

  function createFolderFromSelection() {
    if (!FOLDER_TABS.includes(activeTab as FolderTab)) return;
    if (selectedTrayItemIds.length === 0) return; // Must have items selected
    folderInputMode = 'create';
    folderInputValue = '';
  }

  function confirmFolderInput() {
    const name = folderInputValue.trim();
    if (!name) { folderInputMode = null; return; }

    if (folderInputMode === 'create') {
      const folder: MediaFolder = {
        id: generateUUID(),
        name,
        tab: activeTab as FolderTab,
        itemIds: Array.from(new Set(selectedTrayItemIds)),
      };
      project.setMediaFolders([...mediaFolders, folder]);
      activeFolderId = folder.id;
      // Clear selection so user can immediately start selecting for next folder
      selectedTrayItemIds = [];
      lastTraySelectIndex = null;
    } else if (folderInputMode === 'rename' && folderInputTargetId) {
      const nextFolders = mediaFolders.map(f =>
        f.id === folderInputTargetId ? { ...f, name } : f
      );
      project.setMediaFolders(nextFolders);
    }

    folderInputMode = null;
    folderInputValue = '';
    folderInputTargetId = null;
    closeTrayContextMenu();
    closeFolderContextMenu();
  }

  function mediaTrayDragPayload(item: MediaItem | ShaderItem | JSAnimationItem): VJTrayMediaPayload {
    if ('shaderCode' in item) {
      return {
        id: item.id,
        type: 'shader',
        name: item.name,
        src: item.src,
        thumbnail: item.thumbnail,
        shaderCode: item.shaderCode,
        shaderInputs: item.inputs,
        shaderValues: item.values,
        shaderImageInputs: item.imageInputRefs,
      };
    }
    if ('jsAnimation' in item) {
      return {
        id: item.id,
        type: item.type,
        name: item.name,
        src: 'js-animation',
        thumbnail: item.thumbnail,
        jsAnimation: item.jsAnimation,
      };
    }
    return {
      id: item.id,
      type: item.type,
      name: item.name,
      src: item.src,
      thumbnail: item.thumbnail,
      _assetRef: (item as any)._assetRef,
      durationSeconds: (item as MediaItem).durationSeconds,
      videoWidth: (item as MediaItem).videoWidth, videoHeight: (item as MediaItem).videoHeight,
    };
  }

  function onTrayItemDragStart(item: MediaItem | ShaderItem | JSAnimationItem, e: DragEvent) {
    draggedTrayItemId = item.id;
    const payload = mediaTrayDragPayload(item);
    if (vjMode) {
      (window as any).__ghostVJMediaTrayDragPayload = payload;
    }
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = vjMode ? 'copyMove' : 'move';
      e.dataTransfer.setData('application/x-ghost-media-source', JSON.stringify(payload));
      e.dataTransfer.setData('text/plain', item.id);
    }
  }

  function addTrayItemToCurrentMode(item: MediaItem | ShaderItem | JSAnimationItem) {
    if (!vjMode) {
      // A Timeline block is being edited: the card replaces its media
      // (timing, fades, blend and opacity stay), not the mapping layer's.
      if ($activeBlock && replaceActiveBlockMedia(mediaTrayDragPayload(item))) return;
      // A group row is selected: the card goes on it at the playhead.
      if (placeOnSelectedGroupRow(mediaTrayDragPayload(item))) return;
      applyToLayer(item);
      return;
    }
    onVJAddPayload?.(mediaTrayDragPayload(item));
  }

  function trayItemActionTitle(): string {
    if (pickTitle) return pickTitle;
    return vjMode ? 'Click to add to VJ deck' : $activeBlock ? 'Click to replace the selected Timeline block' : 'Click to apply to selected layer';
  }

  function onFolderDrop(folderId: string, e: DragEvent) {
    e.preventDefault();
    const draggedId = draggedTrayItemId || e.dataTransfer?.getData('text/plain');
    if (!draggedId) return;
    const ids = selectedTrayItemIds.includes(draggedId) ? selectedTrayItemIds : [draggedId];
    assignItemsToFolder(folderId, ids);
    draggedTrayItemId = null;
  }

  // Handle AI-generated content
  function handleAIGenerated(event: CustomEvent<{ item: MediaSource; isEdit: boolean }>) {
    const { item, isEdit } = event.detail;
    showAIGenerator = false;

    if (item.type === 'shader' && item.shaderCode) {
      // Create shader item
      const shaderItem: ShaderItem = {
        id: item.id,
        name: item.name,
        src: 'ai-generated',
        shaderCode: item.shaderCode,
        inputs: item.shaderInputs || [],
        values: item.shaderValues || {},
        imageInputRefs: {},
        description: 'AI Generated Shader',
        aiGenerated: true,
        aiPrompt: item.aiPrompt,
        loadRating: getShaderLoadRating(item.shaderCode, (item.shaderInputs || []).length),
      };

      if (isEdit && editingShader) {
        // Replace the existing shader
        const idx = shaders.findIndex(s => s.id === editingShader!.id);
        if (idx >= 0) {
          shaders[idx] = shaderItem;
          shaders = [...shaders];
        }
        editingShader = null;
      } else {
        // Add new shader
        shaders = [...shaders, shaderItem];
      }

      // Generate thumbnail for the shader
      generateShaderThumbnail(item.shaderCode, 0.5).then(thumbnail => {
        const idx = shaders.findIndex(s => s.id === item.id);
        if (idx >= 0) {
          shaders[idx].thumbnail = thumbnail;
          shaders = [...shaders];
        }
      }).catch(err => console.warn('Failed to generate AI shader thumbnail:', err));

      activeTab = 'shaders';
    } else if ((item.type === 'threejs' || item.type === 'p5js') && item.jsAnimation) {
      // Create JS animation item
      const jsItem: JSAnimationItem = {
        id: item.id,
        name: item.name,
        type: jsItemType(item.jsAnimation),
        jsAnimation: item.jsAnimation,
      };

      if (isEdit && editingJSAnimation) {
        // Replace the existing JS animation
        const idx = jsAnimations.findIndex(a => a.id === editingJSAnimation!.id);
        if (idx >= 0) {
          jsAnimations[idx] = jsItem;
          jsAnimations = [...jsAnimations];
        }
        editingJSAnimation = null;
      } else {
        // Add new JS animation
        jsAnimations = [...jsAnimations, jsItem];
      }
      fillJSAnimationThumbnail(jsItem.id, jsItem.jsAnimation.plugin ? jsItem.jsAnimation : jsItem.jsAnimation.htmlCode);

      activeTab = 'js';
    }
  }

  // Handle AI-generated video
  function openP5Import() {
    showP5Import = true;
    showAIGenerator = false;
    showVideoGenerator = false;
    activeTab = 'js';
  }

  // A sketch imported from the p5.js Web Editor or from its files joins the
  // JS tab like any other page; its origin (author, name, link) travels in
  // its jsAnimation.
  function handleP5Imported(imported: ImportedSketch) {
    const jsItem: JSAnimationItem = {
      id: generateUUID(),
      name: imported.name,
      type: 'p5js',
      jsAnimation: imported.source,
    };
    jsAnimations = [...jsAnimations, jsItem];
    // Kept in the library, so it is still here next time without importing it again.
    void saveSketch({ id: jsItem.id, name: jsItem.name, jsAnimation: jsItem.jsAnimation, addedAt: Date.now() })
      .then(() => fillJSAnimationThumbnail(jsItem.id, jsItem.jsAnimation));
    activeTab = 'js';
  }

  /** "Name by author, from the p5.js Web Editor" for an imported page's tile. */
  function jsItemCredit(item: JSAnimationItem): string {
    const origin = item.jsAnimation.origin;
    if (!origin) return '';
    const by = origin.author ? ` by ${origin.author}` : '';
    if (origin.kind === 'community') {
      const licence = origin.community?.licence ? ` (${origin.community.licence})` : '';
      return `${origin.sketchName}${by}, from the Ghost Arcade community${licence}\n`;
    }
    return origin.kind === 'p5-editor'
      ? `${origin.sketchName}${by}, from the p5.js Web Editor\n`
      : `${origin.sketchName}${by}, a p5.js sketch\n`;
  }

  // Handle AI-generated video
  async function handleAIVideoGenerated(event: CustomEvent<{ id: string; name: string; src: string; blob: Blob }>) {
    const { id, name, src, blob } = event.detail;

    // Close the generator panel + switch to Videos tab first so the UI
    // reflects success even if downstream work hangs or throws.
    showVideoGenerator = false;
    activeTab = 'videos';

    if (!blob) {
      console.warn('[AI Video] handler: no blob in event.detail');
      return;
    }

    // Normalise MIME type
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

    // Add to session media library immediately so the clip appears in
    // the Vid tab right away, even if thumbnail capture takes a moment.
    mediaLibrary.addItem({
      id,
      name,
      src: blobUrl,
      type: 'video',
      videoElement: video,
      thumbnail: '',
      _assetRef: assetRef,
    });

    // Wait (up to 5s) for the video to load, then capture a thumbnail
    // and patch the existing library item so its tile shows a preview.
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
      console.warn('[AI Video] thumbnail capture failed:', e);
    }

    // Push the thumbnail back onto the already-added library item.
    if (thumbnail) {
      try { mediaLibrary.updateItem(id, { thumbnail }); } catch {}
    }

    // Persist to IndexedDB videoLibrary for the Saved tab.
    try {
      const promptText = (name || '').replace(/^AI:\s*/, '');
      await videoLibrary.addVideo({
        name: name || 'AI Video',
        prompt: promptText,
        thumbnail,
        blob: videoBlob,
      });
    } catch (e) {
      console.warn('[AI Video] videoLibrary.addVideo failed:', e);
    }

    // Revoke the original preview URL since we created our own
    if (src && src !== blobUrl) {
      try { URL.revokeObjectURL(src); } catch {}
    }
  }

  // Start editing a shader
  function startEditShader(shader: ShaderItem) {
    editingShader = shader;
    showAIGenerator = true;
  }

  // Start editing a JS animation
  function startEditJSAnimation(item: JSAnimationItem) {
    editingJSAnimation = item;
    showAIGenerator = true;
  }

  // Get editing item for the generator
  $: editingItem = editingShader ? {
    id: editingShader.id,
    type: 'shader' as const,
    src: 'ai-generated',
    name: editingShader.name,
    shaderCode: editingShader.shaderCode,
    aiGenerated: true,
    aiPrompt: editingShader.aiPrompt
  } : editingJSAnimation ? {
    id: editingJSAnimation.id,
    type: editingJSAnimation.type as 'threejs' | 'p5js',
    src: 'js-animation',
    name: editingJSAnimation.name,
    jsAnimation: editingJSAnimation.jsAnimation
  } : null;

  // Apply JS animation to layer
  async function applyJSAnimationToLayer(item: JSAnimationItem) {
    await applySourceToTargetMediaLayers((layerId) => {
      const source: MediaSource = {
        id: `${item.id}-${layerId}-${Date.now()}`,
        type: item.type,
        src: 'js-animation',
        name: item.name,
        jsAnimation: { ...item.jsAnimation },
      };
      project.setLayerSource(layerId, source);
    });
  }

  // Remove JS animation
  function removeJSAnimation(id: string) {
    jsAnimations = jsAnimations.filter(a => a.id !== id);
    // An imported sketch leaves the library with it. Layers, clips and
    // projects that use it keep their own copy.
    void removeSketch(id);
  }

  function storedSketchItem(s: StoredSketch): JSAnimationItem {
    return { id: s.id, name: s.name, type: s.jsAnimation.animationType ? jsItemType(s.jsAnimation) : 'p5js', jsAnimation: s.jsAnimation, thumbnail: s.thumbnail };
  }

  /** Imported sketches and community pages from earlier sessions, back in the JS tab under their own ids. */
  async function restoreImportedSketches() {
    const stored = await loadSketches();
    const fresh = stored.filter((s) => !jsAnimations.some((a) => a.id === s.id));
    if (fresh.length === 0) return;
    jsAnimations = [...jsAnimations, ...fresh.map(storedSketchItem)];
    for (const s of fresh) if (!s.thumbnail) fillJSAnimationThumbnail(s.id, s.jsAnimation);
  }

  // Find latest brings community sketches and pages in (or takes them down)
  // while the tray is open; show the change straight away. Layers already
  // using a removed item keep their own copy.
  let stopCommunitySketchWatch: (() => void) | null = null;
  let lastSketchChangeSeq = 0;
  function applySketchLibraryChange(change: { seq: number; put: StoredSketch[]; removed: string[] }) {
    if (change.seq === lastSketchChangeSeq) return;
    lastSketchChangeSeq = change.seq;
    const gone = new Set(change.removed);
    const incoming = new Map(change.put.map((s) => [s.id, s]));
    let next = jsAnimations.filter((a) => !gone.has(a.id)).map((a) => {
      const updated = incoming.get(a.id);
      return updated ? { ...storedSketchItem(updated), thumbnail: updated.thumbnail ?? a.thumbnail } : a;
    });
    const added = change.put.filter((s) => !next.some((a) => a.id === s.id));
    next = [...next, ...added.map(storedSketchItem)];
    jsAnimations = next;
    for (const s of change.put) if (!s.thumbnail) fillJSAnimationThumbnail(s.id, s.jsAnimation);
  }

  // Load a saved shader from the library and add it to the active list
  async function loadFromLibrary(saved: SavedShader) {
    if (saved.type === 'shader-isf') {
      // Parse the ISF shader
      const parsed = parseISF(saved.code);
      const inputs = parsed.metadata.INPUTS.map(input => ({
        NAME: input.NAME,
        TYPE: input.TYPE as ISFInputDef['TYPE'],
        DEFAULT: input.DEFAULT,
        MIN: input.MIN,
        MAX: input.MAX,
        LABEL: input.LABEL,
        VALUES: input.VALUES,
        LABELS: input.LABELS,
      }));

      // Create default values
      const values: Record<string, number | boolean | number[]> = {};
      for (const input of inputs) {
        values[input.NAME] = getInputDefault(input);
      }

      // Create shader item
      const aiId = generateUUID();
      const shaderItem: ShaderItem = {
        id: aiId,
        name: saved.name,
        // Unique src for cache-key uniqueness — Canvas falls back to src for
        // non-AI items, but include the id here too for consistency with the
        // cloud/user-added path and to defend against any code path that
        // doesn't check the aiGenerated flag.
        src: `library-shader:${aiId}`,
        shaderCode: saved.code,
        inputs,
        values,
        imageInputRefs: {},
        description: saved.description,
        aiGenerated: true,
        aiPrompt: saved.description,
        loadRating: getShaderLoadRating(saved.code, inputs.length),
      };

      // Add to shaders list
      shaders = [...shaders, shaderItem];

      // Generate thumbnail
      try {
        const thumbnail = await generateShaderThumbnail(saved.code, 0.5);
        const idx = shaders.findIndex(s => s.id === shaderItem.id);
        if (idx !== -1) {
          shaders[idx].thumbnail = thumbnail;
          shaders = [...shaders];
        }
      } catch (e) {
        console.warn('Failed to generate thumbnail for library shader:', e);
      }

      // Switch to shaders tab
      activeTab = 'shaders';

    } else {
      // JS animation (threejs or p5js)
      const animationType = saved.type === 'threejs' ? 'threejs' : 'p5js';

      const jsAnimation: JSAnimationSource = {
        animationType,
        htmlCode: saved.code,
        params: saved.params?.map(p => ({
          name: p.name,
          type: p.type as 'number' | 'boolean' | 'color',
          default: p.default as number | boolean | number[],
          min: p.min,
          max: p.max,
          label: p.label
        })),
        paramValues: saved.params?.reduce((acc, p) => {
          acc[p.name] = p.default as number | boolean | number[];
          return acc;
        }, {} as Record<string, number | boolean | number[]>),
        aiGenerated: true,
        aiPrompt: saved.description
      };

      const jsItem: JSAnimationItem = {
        id: generateUUID(),
        name: saved.name,
        type: animationType,
        jsAnimation,
      };

      jsAnimations = [...jsAnimations, jsItem];
      fillJSAnimationThumbnail(jsItem.id, saved.code);

      // Switch to JS tab
      activeTab = 'js';
    }
  }

  // Delete a shader from the library. Safe Mode gates this with the
  // in-app confirm popover.
  async function deleteFromLibrary(savedId: string, event?: MouseEvent) {
    if (!(await confirmDeleteIfSafeMode('this shader from your library', event))) return;
    shaderLibrary.removeShader(savedId);
  }

  // Load a saved video from the persistent library into the session
  async function loadSavedVideo(saved: SavedVideo) {
    const blob = await videoLibrary.loadVideoBlob(saved.blobKey);
    if (!blob) {
      alert('Video data not found. It may have been cleared from storage.');
      return;
    }

    const blobUrl = URL.createObjectURL(blob);
    const { assetRef } = await createAssetRefFromGeneratedBlob(
      blob,
      `${(saved.name || 'Saved Video').replace(/\.[^.]+$/, '')}.mp4`,
      blob.type || 'video/mp4',
      blobUrl,
    );
    const video = document.createElement('video');
    video.loop = true;
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = blobUrl;

    // `.src=` already initiated the load — don't call `.load()`.
    await new Promise<void>((resolve) => {
      let resolved = false;
      const done = () => { if (!resolved) { resolved = true; resolve(); } };
      video.onloadeddata = done;
      video.onerror = done;
      if (video.readyState >= 2) done();
      setTimeout(done, 5000);
    });

    mediaLibrary.addItem({
      id: generateUUID(),
      name: saved.name,
      src: blobUrl,
      type: 'video',
      videoElement: video,
      thumbnail: saved.thumbnail,
      _assetRef: assetRef,
    });

    activeTab = 'videos';
  }

  // Delete a saved video from the persistent library. Safe Mode gates
  // this with the in-app confirm popover.
  async function deleteSavedVideo(id: string, event?: MouseEvent) {
    if (!(await confirmDeleteIfSafeMode('this video from your library', event))) return;
    videoLibrary.removeVideo(id);
  }

  // Saved video library state
  $: savedVideos = $videoLibrary.videos;

  // What the parameter panels show: the selected layer, or a show block
  // being edited (its piece with the block's picture; see showBlockEdit).
  $: panelLayer = $activeBlock ? $activeBlock.layer : $selectedLayer;

  // The tray's shader for a layer's source, looked up again only when the
  // source or the list changes (the block below runs on every layer edit).
  let shaderLookup: { list: ShaderItem[]; id: string; src: string; found: ShaderItem | undefined } | null = null;
  function shaderForSource(sourceId: string, sourceSrc: string): ShaderItem | undefined {
    if (shaderLookup && shaderLookup.list === shaders && shaderLookup.id === sourceId && shaderLookup.src === sourceSrc) return shaderLookup.found;
    // Try exact ID match first, then fall back to matching by src path.
    const found = shaders.find(s => s.id === sourceId) ||
                  shaders.find(s => sourceId.startsWith(s.id)) ||
                  shaders.find(s => s.src === sourceSrc);
    shaderLookup = { list: shaders, id: sourceId, src: sourceSrc, found };
    return found;
  }
  /** What the 'map:' ranges were last registered for. */
  let rangesFor: { index: number; inputs: unknown } = { index: -1, inputs: null };

  // Check if current layer has a shader with the selected shader's id
  $: {
    const block = $activeBlock;
    if (block && block.clip.media.kind === 'shader') {
      // A block's own values, in a panel item of its own: the tray's
      // shader card is never written to.
      const media = block.clip.media;
      const found = shaders.find(s => s.src === media.src) || shaders.find(s => !!media.libraryId && s.id === media.libraryId);
      const inputs = media.shaderInputs?.length ? media.shaderInputs : (found?.inputs ?? []);
      const imageInputRefs: Record<string, ImageInputRef | null> = {};
      for (const [name, ref] of Object.entries(media.shaderImageInputs ?? {})) imageInputRefs[name] = ref;
      selectedShader = {
        ...(found ?? { id: media.libraryId || `show-block:${block.clipId}`, src: media.src, shaderCode: media.shaderCode ?? '' }),
        name: media.name,
        inputs,
        values: { ...(media.shaderValues ?? {}) },
        imageInputRefs,
      } as ShaderItem;
    } else if (block) {
      selectedShader = null;
    } else if ($selectedLayer?.source?.type === 'shader') {
      // Try exact ID match first, then fall back to matching by src path
      // Source IDs are formatted as "${shaderItem.id}-${layerId}-${timestamp}"
      // while shader item IDs are "isf:filename" - so also try matching by src
      const sourceId = $selectedLayer?.source?.id ?? '';
      const sourceSrc = $selectedLayer?.source?.src ?? '';
      const found = shaderForSource(sourceId, sourceSrc);
      if (found) {
        selectedShader = found;
        // Sync values from layer source
        if ($selectedLayer.source.shaderValues) {
          selectedShader.values = { ...$selectedLayer.source.shaderValues };
        }
        // Sync image input refs from layer source
        if ($selectedLayer.source.shaderImageInputs) {
          selectedShader.imageInputRefs = { ...selectedShader.imageInputRefs };
          for (const [name, ref] of Object.entries($selectedLayer.source.shaderImageInputs)) {
            selectedShader.imageInputRefs[name] = ref;
          }
        }
        // Register param ranges in the 'map:' namespace so VJ-mode
        // ranges on the same layer index don't get clobbered.
        // Only when the layer or its shader's inputs change, not on every
        // edit of the layer.
        if (selectedLayerIdx >= 0 && found.inputs && (rangesFor.index !== selectedLayerIdx || rangesFor.inputs !== found.inputs)) {
          registerParamRanges(selectedLayerIdx, found.inputs, 'mapping');
          rangesFor = { index: selectedLayerIdx, inputs: found.inputs };
        }
      }
    } else {
      selectedShader = null;
    }
  }

  // Check if current layer has a JS animation. The layer source's id is a
  // composite `${item.id}-${layerId}-${timestamp}` (see applyJSAnimationToLayer)
  // so an exact `a.id === source.id` match would never succeed — that was
  // the reason params never appeared after applying an animation. Match
  // by source.id starting with the tray item's id instead. Fall back to
  // a name-based lookup for built-in items where the source.id may have
  // been generated differently.
  $: {
    const layerSrc = panelLayer?.source;
    if ($activeBlock && layerSrc?.jsAnimation) {
      // A sketch block: its own parameter values, in a panel item of its own.
      const sid = String(($activeBlock.clip.media.libraryId ?? '') || '');
      const found = jsAnimations.find(a => !!sid && (sid === a.id || sid.startsWith(a.id + '-')))
        ?? jsAnimations.find(a => a.name === layerSrc.name);
      const params = layerSrc.jsAnimation.params?.length ? layerSrc.jsAnimation.params : found?.jsAnimation.params;
      selectedJSAnimation = {
        ...(found ?? { id: `show-block:${$activeBlock.clipId}`, name: layerSrc.name, type: (layerSrc as any).type }),
        name: $activeBlock.clip.media.name,
        jsAnimation: { ...(found?.jsAnimation ?? {}), ...layerSrc.jsAnimation, params, paramValues: { ...(layerSrc.jsAnimation.paramValues ?? {}) } },
      } as any;
    } else if ($activeBlock) {
      selectedJSAnimation = null;
    } else if (layerSrc?.jsAnimation) {
      const sid = layerSrc.id || '';
      let found = jsAnimations.find(a => sid === a.id || sid.startsWith(a.id + '-'));
      if (!found) found = jsAnimations.find(a => a.name === layerSrc.name && a.type === (layerSrc as any).type);
      if (found) {
        selectedJSAnimation = found;
        // Sync param values from layer source so sliders reflect current state
        if (layerSrc.jsAnimation.paramValues) {
          selectedJSAnimation.jsAnimation.paramValues = { ...layerSrc.jsAnimation.paramValues };
        }
      }
    } else {
      selectedJSAnimation = null;
    }
  }

  // Update JS animation parameter
  // Colour controls hold [r, g, b] in 0..1; the picker speaks #rrggbb.
  function jsColorHex(value: unknown): string {
    if (!Array.isArray(value) || value.length < 3) return '#ffffff';
    return '#' + value.slice(0, 3).map((channel) => {
      const numeric = Number(channel);
      const byte = numeric <= 1 ? numeric * 255 : numeric;
      return Math.max(0, Math.min(255, Math.round(byte || 0))).toString(16).padStart(2, '0');
    }).join('');
  }

  function jsColorValue(hex: string): number[] {
    const normalized = hex.replace('#', '').padEnd(6, '0').slice(0, 6);
    return [0, 2, 4].map((offset) => parseInt(normalized.slice(offset, offset + 2), 16) / 255);
  }

  function updateJSAnimationParam(paramName: string, value: number | boolean | string | number[]) {
    if (selectedJSAnimation && $activeBlock) {
      if (!selectedJSAnimation.jsAnimation.paramValues) selectedJSAnimation.jsAnimation.paramValues = {};
      selectedJSAnimation.jsAnimation.paramValues[paramName] = value;
      setBlockSketchParam(paramName, value, typeof value === 'number');
      return;
    }
    if (!selectedJSAnimation || !$selectedLayerId) return;

    // Update local state
    if (!selectedJSAnimation.jsAnimation.paramValues) {
      selectedJSAnimation.jsAnimation.paramValues = {};
    }
    selectedJSAnimation.jsAnimation.paramValues[paramName] = value;
    jsAnimations = [...jsAnimations]; // Trigger reactivity

    // Update the layer source
    const currentSource = $selectedLayer?.source;
    if (currentSource?.jsAnimation) {
      project.setLayerSource($selectedLayerId, {
        ...currentSource,
        jsAnimation: {
          ...currentSource.jsAnimation,
          paramValues: { ...selectedJSAnimation.jsAnimation.paramValues }
        }
      });
    }

    // Send parameter update to the iframe. The iframe cache is keyed by
    // the LAYER source's id (set in Canvas.svelte when createJSAnimationContext
    // is called), NOT by the tray item id — those differ because apply-to-layer
    // constructs `${item.id}-${layerId}-${timestamp}`. Passing the tray id
    // here would miss the cache and the slider would do nothing.
    if (currentSource?.id) {
      updateJSAnimationParams(currentSource.id, { [paramName]: value });
    }
  }

  // Reactive declaration for available image sources
  // Explicitly depend on stores to trigger reactivity when they change
  $: availableImageSources = (() => {
    const sources: Array<{ type: 'layer' | 'media'; id: string; name: string }> = [];

    // Add other layers that have a source
    for (const layer of $layers) {
      if (layer.id !== $selectedLayerId && layer.source) {
        sources.push({
          type: 'layer',
          id: layer.id,
          name: `Layer: ${layer.name}`,
        });
      }
    }

    // Add all media items (videos and images) from the library
    for (const item of $mediaLibrary) {
      sources.push({
        type: 'media',
        id: item.id,
        name: `${item.type === 'video' ? 'Video' : 'Image'}: ${item.name}`,
      });
    }

    return sources;
  })();
</script>

{#if !embedded}
<!-- Toggle button -->
<button data-help-page="custom-shaders" class="tray-toggle" class:open={isOpen} onclick={toggleTray}>
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
    {#if isOpen}
      <path d="M9 18l6-6-6-6" />
    {:else}
      <path d="M15 18l-6-6 6-6" />
    {/if}
  </svg>
  <span class="toggle-label">Media</span>
</button>
{/if}

<!-- Slide-out tray -->
<svelte:window bind:innerHeight={viewportH} />
<div data-help-page="custom-shaders" data-keep-layer-selection class="media-tray" class:open={isOpen || embedded} class:embedded
  class:compact-header={compactHeader} bind:clientHeight={trayH}>
  <div class="tray-header">
    <h3>Media Library</h3>
    {#if compactHeader}
      <div class="tray-header-actions">
        <button class="ai-generate-btn secondary-btn" class:active={showAIGenerator} aria-pressed={showAIGenerator} onclick={toggleAIGenerator}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/>
          </svg>
          AI generate
        </button>
        <button class="ai-generate-btn secondary-btn" class:active={showVideoGenerator} aria-pressed={showVideoGenerator} onclick={toggleVideoGenerator}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polygon points="5 3 19 12 5 21 5 3"/>
          </svg>
          AI video
        </button>
      </div>
    {/if}
  </div>

  {#if midiEditMode}
    <div class="midi-tray-nav">
      <button data-midi-path="tray:tab:prev" data-midi-label="Library: prev tab" data-midi-mode="toggle" onclick={() => midiStepTab(-1)}>Prev tab</button>
      <button data-midi-path="tray:tab:next" data-midi-label="Library: next tab" data-midi-mode="toggle" onclick={() => midiStepTab(1)}>Next tab</button>
      <button data-midi-path="tray:prev" data-midi-label="Library: prev item" data-midi-mode="toggle" onclick={() => midiStepCursor(-1)}>Prev</button>
      <button data-midi-path="tray:browse" data-midi-label="Library: browse (encoder/knob)" data-midi-mode="absolute" data-midi-min="0" data-midi-max="1">Browse</button>
      <button data-midi-path="tray:next" data-midi-label="Library: next item" data-midi-mode="toggle" onclick={() => midiStepCursor(1)}>Next</button>
      <button data-midi-path="tray:load" data-midi-label="Library: load highlighted" data-midi-mode="toggle" onclick={midiLoadCursor}>Load</button>
      <button data-midi-path="tray:rec" data-midi-label="Library: record source" data-midi-mode="toggle">Rec source</button>
    </div>
  {/if}

  <!-- Tabs: 7 spacious top-level tabs (Specters & Map Blocks live as clean toggles inside FX) -->
  <div class="tabs">
    <!-- Label first in the DOM (scripts match a tab by its leading text);
         column-reverse draws the icon row on top. -->
    <div class="tab-row">
      <button class="tab" class:active={activeTab === 'shaders'} data-midi-path="tray:tab:fx" data-midi-label="Library tab: FX" data-midi-mode="toggle" data-tray-tab="shaders" onclick={() => activeTab = 'shaders'}>
        <span class="tab-label">FX</span>
        <span class="tab-glyph"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 2.5l2.3 6.2L20.5 11l-6.2 2.3L12 19.5l-2.3-6.2L3.5 11l6.2-2.3z"/></svg></span>
      </button>
      <button class="tab" class:active={activeTab === 'js'} data-midi-path="tray:tab:js" data-midi-label="Library tab: JS" data-midi-mode="toggle" onclick={() => activeTab = 'js'}>
        <span class="tab-label">JS</span>
        <span class="tab-glyph"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 18l6-6-6-6M8 6l-6 6 6 6"/></svg>{#if jsAnimations.length}<span class="tab-count">{jsAnimations.length}</span>{/if}</span>
      </button>
      <button class="tab" class:active={activeTab === 'library'} data-midi-path="tray:tab:saved" data-midi-label="Library tab: Saved" data-midi-mode="toggle" onclick={() => activeTab = 'library'}>
        <span class="tab-label">Saved</span>
        <span class="tab-glyph"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>{#if savedShaders.length}<span class="tab-count">{savedShaders.length}</span>{/if}</span>
      </button>
      <button class="tab" class:active={activeTab === 'videos'} data-midi-path="tray:tab:vid" data-midi-label="Library tab: Videos" data-midi-mode="toggle" onclick={() => activeTab = 'videos'}>
        <span class="tab-label">Videos</span>
        <span class="tab-glyph"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="5 3 19 12 5 21 5 3"/></svg>{#if videos.length}<span class="tab-count">{videos.length}</span>{/if}</span>
      </button>
      <button class="tab" class:active={activeTab === 'images'} data-midi-path="tray:tab:img" data-midi-label="Library tab: Images" data-midi-mode="toggle" onclick={() => activeTab = 'images'}>
        <span class="tab-label">Images</span>
        <span class="tab-glyph"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>{#if images.length}<span class="tab-count">{images.length}</span>{/if}</span>
      </button>
      {#if $phoneScanLibrary.length && !pickTitle}
        <!-- Scans sent from a paired phone. Only shown once there is one. -->
        <button class="tab" class:active={activeTab === 'scans'} onclick={() => activeTab = 'scans'} data-tray-tab="scans">
          <span class="tab-label">Scans</span>
          <span class="tab-glyph"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="5" cy="6" r="1.5"/><circle cx="12" cy="4" r="1.5"/><circle cx="19" cy="7" r="1.5"/><circle cx="7" cy="13" r="1.5"/><circle cx="15" cy="12" r="1.5"/><circle cx="10" cy="20" r="1.5"/><circle cx="18" cy="18" r="1.5"/></svg><span class="tab-count">{$phoneScanLibrary.length}</span></span>
        </button>
      {/if}
      {#if !pickTitle}
      <button class="tab" class:active={activeTab === 'sources'} data-midi-path="tray:tab:src" data-midi-label="Library tab: Sources" data-midi-mode="toggle" onclick={() => { activeTab = 'sources'; sourcesInitialized = true; enumerateWebcams(); }}>
        <span class="tab-label">Sources</span>
        <span class="tab-glyph"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>{#if liveSourceCount > 0}<span class="tab-count tab-live">{liveSourceCount}</span>{/if}</span>
      </button>
      <button class="tab" class:active={activeTab === 'plugins'} data-midi-path="tray:tab:plug" data-midi-label="Library tab: Plugins" data-midi-mode="toggle" onclick={() => { activeTab = 'plugins'; }}>
        <span class="tab-label">Plugins</span>
        <span class="tab-glyph"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0V8zM12 17v4"/></svg></span>
      </button>
      {/if}
    </div>
  </div>

  <!-- AI Generator Buttons (in the header when it is compact) -->
  {#if !compactHeader}
  <div class="ai-generator-section">
    <!-- Toggles: the open generator shows as pressed rather than renaming the button. -->
    <button class="ai-generate-btn secondary-btn" class:active={showAIGenerator} aria-pressed={showAIGenerator} onclick={toggleAIGenerator}>
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/>
      </svg>
      AI generate
    </button>
    <button class="ai-generate-btn secondary-btn" class:active={showVideoGenerator} aria-pressed={showVideoGenerator} onclick={toggleVideoGenerator}>
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <polygon points="5 3 19 12 5 21 5 3"/>
      </svg>
      AI video
    </button>
  </div>
  {/if}

  {#if showAIGenerator}
    <div class="ai-generator-container">
      <AIShaderGenerator
        editingItem={editingItem}
        on:generated={handleAIGenerated}
        on:close={() => {
          showAIGenerator = false;
          editingShader = null;
          editingJSAnimation = null;
        }}
      />
    </div>
  {/if}

  {#if showVideoGenerator}
    <div class="ai-generator-container">
      <AIVideoGenerator
        on:generated={handleAIVideoGenerated}
        on:close={() => { showVideoGenerator = false; }}
      />
    </div>
  {/if}

  {#if showP5Import}
    <div class="ai-generator-container p5-import-container">
      <P5SketchImport
        onImport={handleP5Imported}
        onClose={() => { showP5Import = false; }}
      />
    </div>
  {/if}

  <!-- FX Sub-toggle (Shaders | Specters | Map Blocks) -->
  {#if activeTab === 'shaders' && !pickTitle}
    <div class="js-filter-row fx-mode-row" role="tablist" aria-label="FX library view">
      <button
        role="tab"
        class="js-filter-btn"
        class:active={fxMode === 'isf'}
        aria-selected={fxMode === 'isf'}
        data-tray-tab="isf"
        onclick={() => fxMode = 'isf'}
      >Shaders {#if shaders.length}<span class="fx-pill-count">{shaders.length}</span>{/if}</button>
      <button
        role="tab"
        class="js-filter-btn"
        class:active={fxMode === 'specters'}
        aria-selected={fxMode === 'specters'}
        data-midi-path="tray:tab:spec"
        data-midi-label="Library tab: Specters"
        data-midi-mode="toggle"
        data-tray-tab="specters"
        class:unavailable={!engineReady}
        disabled={!engineReady}
        title={engineReady ? undefined : 'Needs the Apparition engine, which this build does not include.'}
        onclick={() => fxMode = 'specters'}
      >Specters</button>
      <button
        role="tab"
        class="js-filter-btn"
        class:active={fxMode === 'blocks'}
        aria-selected={fxMode === 'blocks'}
        data-midi-path="tray:tab:blocks"
        data-midi-label="Library tab: Map Blocks"
        data-midi-mode="toggle"
        data-tray-tab="blocks"
        class:unavailable={!engineReady}
        disabled={!engineReady}
        title={engineReady ? undefined : 'Needs the Apparition engine, which this build does not include.'}
        onclick={() => fxMode = 'blocks'}
      >Map Blocks <span class="fx-pill-count">{mapBlocksCount}</span></button>
    </div>
  {/if}

  <!-- JS Filter (only show on JS tab) -->
  {#if activeTab === 'js'}
    <div class="js-filter-row">
      <button class="js-filter-btn" class:active={jsFilter === 'all'} onclick={() => jsFilter = 'all'}>
        All
      </button>
      <button class="js-filter-btn" class:active={jsFilter === 'threejs'} onclick={() => jsFilter = 'threejs'}>
        Three.js
      </button>
      <button class="js-filter-btn" class:active={jsFilter === 'p5js'} onclick={() => jsFilter = 'p5js'}>
        p5.js
      </button>
    </div>
    {#if !showP5Import}
      <div class="js-import-row">
        <button class="js-import-btn" onclick={() => openP5Import()}>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 20h14"/>
          </svg>
          Import p5.js sketch
        </button>
      </div>
    {/if}
  {/if}

  <!-- Global loading progress bar -->
  {#if isLoadingThumbnails}
    <div class="global-loading">
      <div class="global-loading-info">
        <div class="loading-spinner-inline"></div>
        <span>Generating thumbnails... {loadedShadersCount}/{totalShadersCount}</span>
      </div>
      <div class="global-loading-bar-container">
        <div class="global-loading-bar" style="width: {loadingProgress * 100}%"></div>
      </div>
    </div>
  {/if}

  <!-- Shader Parameters Panel (when shader is selected) -->
  {#if !vjMode && selectedShader && selectedShader.inputs.length > 0}
    <div class="shader-params" class:block-params={!!$activeBlock} data-shader-params>
      <div class="params-header">
        {#if $activeBlock}<span class="block-badge" title="These are the values of the show block selected on the timeline. They change that block only, not the mapping layer.">Show block</span>{/if}
        <h4>{selectedShader.name}</h4>
        <!-- ↺ Reset all params + clear modulation. Cyan to read as
             recoverable, matching the VJ Mode shader-params reset. -->
        <button class="copy-params" onclick={copyShaderSettings} title="Copy these settings, to paste onto another box" aria-label="Copy settings">Copy</button>
        <button class="copy-params" onclick={pasteShaderSettings} disabled={!$copiedShaderParams}
          title={$copiedShaderParams ? `Paste the settings copied from ${$copiedShaderParams.shaderName}` : 'Copy settings from a box first'} aria-label="Paste settings">Paste</button>
        <button class="reset-params" onclick={resetMappingShaderToDefaults} title="Reset all params to defaults" aria-label="Reset all params to defaults">↺</button>
        <button class="close-params" onclick={() => selectedShader = null}>x</button>
      </div>
      <div class="params-list">
        {#if $selectedLayerId && $selectedLayer?.source?.type === 'shader'}
          <MusicMotionControl
            settings={$selectedLayer.source.musicMotion}
            inputs={selectedShader.inputs}
            onchange={(next) => $selectedLayerId && project.setLayerMusicMotion($selectedLayerId, next)}
          />
        {/if}
        {#each selectedShader.inputs.filter((i) => !isMusicMotionInput(i.NAME)) as input}
          <!-- Inline modulationMap lookup so Svelte tracks the
               template's reactive dependency on the store (function
               calls hide the dep). target='mapping' so this picks
               up the map:-prefixed key the mapping-mode setter
               writes under — previously this was a legacy VJ-style
               key lookup which never matched after the target-aware
               refactor. -->
          {@const mod = input.TYPE === 'float' && selectedLayerIdx >= 0
            ? mappingModMap.get(modKeyShader(selectedLayerIdx, input.NAME, 'A', 'mapping'))
            : undefined}
          {@const _mapAuto = input.TYPE === 'float' ? $selectedLayer?.source?.shaderValueAuto?.[input.NAME] : undefined}
          {@const _currentSrc = _mapAuto ? 'auto' : (mod?.source ?? 'manual')}
          {@const isModulated = _currentSrc !== 'manual'}
          {#if input.TYPE === 'float'}
            <div class="shader-param" class:modulated={isModulated}>
              <div class="shader-param-header">
                <span class="shader-param-name">{input.LABEL || input.NAME}</span>
                {#if !$activeBlock}
                <button class="mod-source-chip" class:active={isModulated} class:open={mapModTrayParam === input.NAME}
                  title="Modulation — audio bands, LFO with BPM sync, auto playhead"
                  onclick={(e) => toggleMapModTray(input.NAME, e.currentTarget as HTMLElement)}
                >{modSourceLabel(_currentSrc, !!_mapAuto)}</button>
                {/if}
              </div>
              <div class="shader-param-slider">
                <div class="slider-track-wrap">
                  <input
                    type="range"
                    min={input.MIN ?? 0}
                    max={input.MAX ?? 1}
                    step="0.01"
                    value={mapLiveShaderValue($liveParamsTick, input.NAME) ?? selectedShader.values[input.NAME] ?? input.DEFAULT ?? 0}
                    oninput={(e) => updateShaderParam(input.NAME, parseFloat((e.target as HTMLInputElement).value))}
                    class="param-slider"
                    data-midi-path={`map:shader:${input.NAME}`}
                    data-midi-label={input.LABEL || input.NAME}
                    data-midi-min={input.MIN ?? 0}
                    data-midi-max={input.MAX ?? 1}
                    data-midi-step="0.01"
                  />
                  <!-- Auto-mode slippers overlay on the main slider.
                       Slipper inputs use the same min/max as the
                       slider above so the cyan thumb visually aligns
                       with the slider's actual range — internal
                       storage stays as 0..1 fractions. -->
                  {#if _mapAuto}
                    {@const _rMin = input.MIN ?? 0}
                    {@const _rMax = input.MAX ?? 1}
                    {@const _rSpan = (_rMax - _rMin) || 1}
                    {@const _aMin = _mapAuto.min}
                    {@const _aMax = _mapAuto.max}
                    {@const _aMinFrac = (_aMin - _rMin) / _rSpan}
                    {@const _aMaxFrac = (_aMax - _rMin) / _rSpan}
                    <div class="slipper-fill" style="left: {_aMinFrac * 100}%; right: {(1 - _aMaxFrac) * 100}%"></div>
                    <input type="range" min={_rMin} max={_rMax} step={_rSpan / 200} value={_aMin}
                      class="slipper slipper-min"
                      oninput={(e) => {
                        const v = parseFloat((e.target as HTMLInputElement).value);
                        setMappingAutoField(input.NAME, 'min', Math.min(v, _aMax - _rSpan * 0.02));
                      }} />
                    <input type="range" min={_rMin} max={_rMax} step={_rSpan / 200} value={_aMax}
                      class="slipper slipper-max"
                      oninput={(e) => {
                        const v = parseFloat((e.target as HTMLInputElement).value);
                        setMappingAutoField(input.NAME, 'max', Math.max(v, _aMin + _rSpan * 0.02));
                      }} />
                  {/if}
                </div>
                <span class="param-val">
                  {((mapLiveShaderValue($liveParamsTick, input.NAME) ?? selectedShader.values[input.NAME]) as number)?.toFixed(2) ?? '0.00'}
                </span>
              </div>
              <!-- Depth / LFO speed / BPM-sync / auto transport all
                   live in the ModTray popover now; only the range
                   slippers stay on the track above. -->
            </div>
          {:else if input.TYPE === 'long' && input.VALUES && input.LABELS}
            <div class="shader-param">
              <div class="shader-param-header">
                <span class="shader-param-name">{input.LABEL || input.NAME}</span>
              </div>
              <div class="shader-param-slider">
                <select class="param-select"
                  value={selectedShader.values[input.NAME] ?? input.DEFAULT ?? 0}
                  onchange={(e) => updateShaderParam(input.NAME, parseInt((e.target as HTMLSelectElement).value))}>
                  {#each input.VALUES as val, i}
                    <option value={val}>{input.LABELS?.[i] ?? val}</option>
                  {/each}
                </select>
              </div>
            </div>
          {:else if input.TYPE === 'long'}
            <div class="shader-param">
              <div class="shader-param-header">
                <span class="shader-param-name">{input.LABEL || input.NAME}</span>
              </div>
              <div class="shader-param-slider">
                <input type="range" min={input.MIN ?? 0} max={input.MAX ?? 10} step="1"
                  value={selectedShader.values[input.NAME] ?? input.DEFAULT ?? 0}
                  oninput={(e) => updateShaderParam(input.NAME, parseInt((e.target as HTMLInputElement).value))}
                  class="param-slider" />
                <span class="param-val">{selectedShader.values[input.NAME] ?? input.DEFAULT ?? 0}</span>
              </div>
            </div>
          {:else if input.TYPE === 'color'}
            {@const cv = (selectedShader.values[input.NAME] ?? input.DEFAULT ?? [1,1,1,1]) as number[]}
            <div class="shader-param">
              <div class="shader-param-header">
                <span class="shader-param-name">{input.LABEL || input.NAME}</span>
              </div>
              <div class="shader-param-slider">
                <input type="color" class="param-color"
                  value={'#' + Math.round((cv[0]??1)*255).toString(16).padStart(2,'0') + Math.round((cv[1]??1)*255).toString(16).padStart(2,'0') + Math.round((cv[2]??1)*255).toString(16).padStart(2,'0')}
                  oninput={(e) => {
                    const hex = (e.target as HTMLInputElement).value;
                    const r = parseInt(hex.slice(1,3),16)/255;
                    const g = parseInt(hex.slice(3,5),16)/255;
                    const b = parseInt(hex.slice(5,7),16)/255;
                    updateShaderParam(input.NAME, [r, g, b, 1.0]);
                  }} />
              </div>
            </div>
          {:else if input.TYPE === 'event'}
            <!-- ISF `event` inputs are momentary actions, not values. The
                 uniform is a float, so clicking writes a fresh random one:
                 a generative shader reads it as its seed and re-rolls, and
                 a shader that only wants "did it fire" still sees a change.
                 Goes through updateShaderParam like every other control, so
                 it persists, keyframes and MIDI-maps for free. -->
            <div class="param-row">
              <button
                type="button"
                class="param-event-btn"
                title="Re-roll this shader"
                onclick={() => updateShaderParam(input.NAME, Math.random())}
              >{input.LABEL || input.NAME}</button>
            </div>
          {:else if input.TYPE === 'bool'}
            <div class="param-row">
              <label>{input.LABEL || input.NAME}</label>
              <input
                type="checkbox"
                checked={selectedShader.values[input.NAME] as boolean}
                onchange={(e) => updateShaderParam(input.NAME, (e.target as HTMLInputElement).checked)}
              />
            </div>
          {:else if input.TYPE === 'image'}
            <div class="param-row image-input">
              <label>{input.LABEL || input.NAME}</label>
              <select
                class="image-select"
                value={selectedShader.imageInputRefs[input.NAME]?.id ?? ''}
                onchange={(e) => {
                  const selectEl = e.target as HTMLSelectElement;
                  const value = selectEl.value;
                  if (!value) {
                    updateShaderImageInput(input.NAME, null);
                  } else {
                    const source = availableImageSources.find(s => s.id === value);
                    if (source) {
                      updateShaderImageInput(input.NAME, {
                        type: source.type,
                        id: source.id,
                        name: source.name,
                      });
                    }
                  }
                }}
              >
                <option value="">-- Select source --</option>
                {#each availableImageSources as source}
                  <option value={source.id}>{source.name}</option>
                {/each}
              </select>
            </div>
          {/if}
        {/each}
      </div>

      <!-- The mod tray — one instance for the whole panel, anchored
           to whichever param chip was clicked. -->
      {#if mapModTrayParam && mapModTrayAnchor && selectedShader && selectedLayerIdx >= 0}
        {@const _tInput = selectedShader.inputs.find(i => i.NAME === mapModTrayParam)}
        {@const _tMod = mappingModMap.get(modKeyShader(selectedLayerIdx, mapModTrayParam, 'A', 'mapping'))}
        {@const _tAuto = $selectedLayer?.source?.shaderValueAuto?.[mapModTrayParam]}
        <ModTray
          label={_tInput?.LABEL || mapModTrayParam}
          anchor={mapModTrayAnchor}
          source={_tMod?.source ?? 'manual'}
          mod={_tMod}
          auto={_tAuto}
          onClose={() => mapModTrayParam = null}
          onSetSource={(s) => setMappingShaderSource(mapModTrayParam!, s, _tInput?.MIN ?? 0, _tInput?.MAX ?? 1)}
          onPatchMod={(p) => patchMappingShaderMod(mapModTrayParam!, p)}
          onPatchAuto={(p) => patchMappingShaderAuto(mapModTrayParam!, p)}
          paramMin={_tInput?.MIN ?? 0}
          paramMax={_tInput?.MAX ?? 1}
          paramValue={typeof selectedShader.values[mapModTrayParam] === 'number' ? selectedShader.values[mapModTrayParam] as number : undefined}
        />
      {/if}
    </div>
  {/if}

  <!-- JS Animation Parameters Panel (when JS animation is selected) -->
  {#if !vjMode && selectedJSAnimation && selectedJSAnimation.jsAnimation.params && selectedJSAnimation.jsAnimation.params.length > 0}
    <div class="shader-params js-params" class:block-params={!!$activeBlock}>
      <div class="params-header">
        {#if $activeBlock}<span class="block-badge" title="These are the values of the show block selected on the timeline. They change that block only, not the mapping layer.">Show block</span>{/if}
        <h4>{selectedJSAnimation.name}</h4>
        {#if selectedJSAnimation.jsAnimation.plugin && !selectedJSAnimation.jsAnimation.plugin.reviewed}
          <span class="not-reviewed-badge" title="You added this plugin yourself. It runs in the same sandbox as reviewed plugins, but Ghost Arcade hasn't reviewed it.">Not reviewed</span>
        {/if}
        {#if selectedJSAnimation.type === 'p5js' && $selectedLayerId && !$activeBlock}
          <button class="edit-code-btn" onclick={() => openSketchEditor({ layerId: $selectedLayerId })} title="Edit this layer's sketch code">Edit code</button>
        {/if}
        {#if !$activeBlock && $selectedLayer?.source?.id && pageWantsKeyboard(selectedJSAnimation.jsAnimation.htmlCode)}
          <JsDriveButton sourceId={$selectedLayer.source.id} />
        {/if}
        <button class="close-params" onclick={() => selectedJSAnimation = null}>x</button>
      </div>
      <div class="params-list">
        {#each selectedJSAnimation.jsAnimation.params as param}
          {#if param.type === 'number'}
            <div class="param-row" data-line-key={`sketch:${param.name}`}>
              <label>{param.label || param.name}</label>
              <input
                type="range"
                min={param.min ?? 0}
                max={param.max ?? 1}
                step={param.step ?? 0.01}
                value={selectedJSAnimation.jsAnimation.paramValues?.[param.name] ?? param.default ?? 0}
                oninput={(e) => updateJSAnimationParam(param.name, parseFloat((e.target as HTMLInputElement).value))}
              />
              <span class="param-value">
                {((selectedJSAnimation.jsAnimation.paramValues?.[param.name] ?? param.default) as number)?.toFixed(param.step && param.step >= 1 ? 0 : 2) ?? '0.00'}
              </span>
            </div>
          {:else if param.type === 'boolean'}
            <div class="param-row" data-line-key={`sketch:${param.name}`}>
              <label>{param.label || param.name}</label>
              <input
                type="checkbox"
                checked={(selectedJSAnimation.jsAnimation.paramValues?.[param.name] ?? param.default) as boolean}
                onchange={(e) => updateJSAnimationParam(param.name, (e.target as HTMLInputElement).checked)}
              />
            </div>
          {:else if param.type === 'color'}
            <div class="param-row">
              <label>{param.label || param.name}</label>
              <input
                type="color"
                value={jsColorHex(selectedJSAnimation.jsAnimation.paramValues?.[param.name] ?? param.default)}
                oninput={(e) => updateJSAnimationParam(param.name, jsColorValue((e.target as HTMLInputElement).value))}
              />
            </div>
          {:else if param.type === 'text'}
            <div class="param-row param-row-text">
              <label>{param.label || param.name}</label>
              <input
                type="text"
                maxlength="500"
                value={String(selectedJSAnimation.jsAnimation.paramValues?.[param.name] ?? param.default ?? '')}
                oninput={(e) => updateJSAnimationParam(param.name, (e.target as HTMLInputElement).value)}
                onkeydown={(e) => e.stopPropagation()}
              />
            </div>
          {:else if param.type === 'select'}
            <div class="param-row">
              <label>{param.label || param.name}</label>
              <select
                value={String(selectedJSAnimation.jsAnimation.paramValues?.[param.name] ?? param.default ?? '')}
                onchange={(e) => updateJSAnimationParam(param.name, (e.target as HTMLSelectElement).value)}
              >
                {#each param.options ?? [] as option (option)}
                  <option value={option}>{option}</option>
                {/each}
              </select>
            </div>
          {/if}
        {/each}
      </div>
    </div>
  {/if}

  <!-- Media Grid -->
  <div
    class="media-content"
    ondrop={handleDrop}
    ondragover={handleDragOver}
    role="region"
    aria-label="Media drop zone"
  >
    {#if activeTab === 'shaders' && !pickTitle && (fxMode === 'specters' || fxMode === 'blocks') && !engineReady}
      <p class="hint engine-note">Needs the Apparition engine, which this build does not include.</p>
    {:else if activeTab === 'shaders' && !pickTitle && fxMode === 'specters'}
      <MediaTraySpecters {vjMode} onVJAdd={vjMode ? (payload) => onVJAddPayload?.(payload) : null} />
    {:else if activeTab === 'shaders' && !pickTitle && fxMode === 'blocks'}
      <MediaTrayMapBlocks {vjMode} onVJAdd={vjMode ? (payload) => onVJAddPayload?.(payload) : null} />
    {:else if activeTab === 'sources'}
      <!-- Live Sources Panel -->
      <div class="sources-panel">
        <div class="sources-add-row">
          <button
            class="source-add-btn"
            disabled={isDesktop && (!nativeCaptureChecked || !nativeCaptureAvailable)}
            title={isDesktop && !nativeCaptureAvailable ? nativeCaptureHint : 'Add webcam source'}
            onclick={() => startWebcam()}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/>
            </svg>
            Webcam
          </button>
          <button
            class="source-add-btn"
            disabled={isDesktop && (!nativeCaptureChecked || !nativeCaptureAvailable)}
            title={isDesktop && !nativeCaptureAvailable ? nativeCaptureHint : 'Capture a screen or window'}
            onclick={() => startScreenCapture()}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <rect x="2" y="3" width="20" height="14" rx="2" ry="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>
            </svg>
            Capture
          </button>
          {#if isDesktop && kinectSupported}
            <button
              class="source-add-btn"
              title="Add a Kinect (Xbox 360) depth camera: depth, body mask and colour"
              onclick={() => addKinectSources()}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <rect x="2" y="8" width="20" height="7" rx="3"/><circle cx="8" cy="11.5" r="1.5"/><circle cx="16" cy="11.5" r="1.5"/><line x1="12" y1="15" x2="12" y2="19"/><line x1="8" y1="19" x2="16" y2="19"/>
              </svg>
              Kinect
            </button>
          {/if}
          <button class="source-add-btn spout" class:active={showSpoutPicker} onclick={() => { showSpoutPicker = !showSpoutPicker; if (showSpoutPicker) { showNdiPicker = false; stopNdiScan(); scanSpoutSenders(); } }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M1.42 9a16 16 0 0 1 21.16 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><circle cx="12" cy="20" r="1"/>
            </svg>
            {tsLabel} in
          </button>
          <button class="source-add-btn ndi" class:active={showNdiPicker} onclick={toggleNdiPicker}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="11"/>
            </svg>
            NDI® in
          </button>
        </div>

        {#if showSpoutPicker}
          <div class="spout-picker">
            <label class="picker-label">{tsLabel} senders</label>
            {#if availableSpoutSenders.length > 0}
              <div class="spout-sender-list">
                {#each availableSpoutSenders as sender}
                  <button class="spout-sender-btn" onclick={() => { addSpoutSource(sender); showSpoutPicker = false; }}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      <path d="M5 12.55a11 11 0 0 1 14.08 0"/><circle cx="12" cy="20" r="1"/>
                    </svg>
                    {sender}
                  </button>
                {/each}
              </div>
            {:else}
              <div class="spout-no-senders">
                <p>{textureShareUnavailable ? `${tsLabel} native bridge unavailable` : `No ${tsLabel} senders detected`}</p>
                <p class="hint">{textureShareStatusHint}</p>
                <button class="spout-refresh-btn" onclick={() => scanSpoutSenders()}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M23 4v6h-6"/><path d="M1 20v-6h6"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>
                  </svg>
                  Refresh
                </button>
              </div>
            {/if}
          </div>
        {/if}

        {#if showNdiPicker}
          <div class="spout-picker ndi-picker">
            <div class="picker-label">NDI® sources</div>
            {#if ndiSources.length > 0}
              <div class="spout-sender-list">
                {#each ndiSources as src (src.name)}
                  <button class="spout-sender-btn ndi-sender-btn" onclick={() => addNdiSource(src.name)} title={src.url || src.name}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      <circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="7"/>
                    </svg>
                    {src.name}
                  </button>
                {/each}
              </div>
            {:else}
              <div class="spout-no-senders">
                <p>{!ndiChecked || ndiScanning ? 'Scanning for NDI® sources...' : ndiAvailable ? 'No NDI® sources detected' : 'NDI® unavailable'}</p>
                <p class="hint">{ndiStatusHint}</p>
                <button class="spout-refresh-btn" disabled={ndiScanning} onclick={() => scanNdiSources()}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M23 4v6h-6"/><path d="M1 20v-6h6"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>
                  </svg>
                  Refresh
                </button>
              </div>
            {/if}
            <p class="hint">
              <a href="https://ndi.video/" target="_blank" rel="noreferrer">NDI®</a>
              is a registered trademark of Vizrt NDI AB.
            </p>
          </div>
        {/if}

        {#if availableWebcams.length > 1}
          <div class="webcam-picker">
            <label class="picker-label">Camera device</label>
            <select class="device-select" onchange={(e) => { const v = (e.target as HTMLSelectElement).value; if (v) startWebcam(v); }}>
              <option value="">Select camera...</option>
              {#each availableWebcams as cam}
                <option value={cam.id}>{cam.name || `Camera ${availableWebcams.indexOf(cam) + 1}`}</option>
              {/each}
            </select>
          </div>
        {/if}

        {#if liveSources.length === 0 && phoneFeedSources.length === 0}
          <div class="empty-state">
            <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
              <path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/>
            </svg>
            <p>No live sources</p>
            <p class="hint">Add a webcam, screen capture, {tsLabel}, or NDI® input</p>
          </div>
        {:else}
          <div class="sources-list">
            {#each phoneFeedSources as feed (feed.key)}
              {@const shown = phoneFeedStatusLabel(feed.phase)}
              <div
                class="source-card"
                data-tray-id={phoneFeedMediaId(feed.key)}
                class:live={feed.phase === 'live'}
                class:connecting={feed.phase === 'offered' || feed.phase === 'connecting'}
                draggable={vjMode ? 'true' : 'false'}
                role="button"
                tabindex="0"
                onclick={() => vjMode && addPhoneFeedToCurrentMode(feed)}
                ondblclick={() => !vjMode && addPhoneFeedToCurrentMode(feed)}
                onkeydown={(e) => e.key === 'Enter' && addPhoneFeedToCurrentMode(feed)}
                ondragstart={(e) => onPhoneFeedCardDragStart(feed, e)}
                ondragend={clearVJMediaTrayDragPayload}
                title={vjMode ? 'Click or drag to add to VJ deck' : 'Double-click to apply to layer'}
              >
                <div class="source-preview">
                  {#if feed.thumbnail}
                    <img class="source-video-preview" src={feed.thumbnail} alt="" draggable="false" />
                  {:else}
                    <div class="source-icon">
                      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                        <rect x="6" y="2" width="12" height="20" rx="2" ry="2"/><circle cx="12" cy="18" r="1"/>
                      </svg>
                    </div>
                  {/if}
                </div>
                <div class="source-info">
                  <span class="source-name">{feed.label}</span>
                  <span class="source-status">
                    <span class="status-dot {shown.tone}"></span> {shown.label}
                  </span>
                </div>
                <div class="source-actions">
                  <button class="source-apply-btn" onclick={(e) => { e.stopPropagation(); addPhoneFeedToCurrentMode(feed); }} title={vjMode ? 'Add to VJ deck' : 'Apply to selected layer'}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      <polyline points="20 6 9 17 4 12"/>
                    </svg>
                  </button>
                  <button class="source-stop-btn" onclick={(e) => { e.stopPropagation(); stopPhoneFeedFromDesktop(feed.key); }} title="Stop this phone feed">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                    </svg>
                  </button>
                </div>
              </div>
            {/each}
            {#each liveSources as source, sourceIdx (source.id)}
              <div
                class="source-card"
                data-tray-id={source.id}
                class:midi-cursor={midiCursorId === source.id}
                class:recording={!!$sourceRecActive[source.id]}
                class:live={source.status === 'live'}
                class:connecting={source.status === 'connecting'}
                draggable={vjMode && source.status === 'live' ? 'true' : 'false'}
                onclick={() => vjMode && source.status === 'live' && addLiveSourceToCurrentMode(source)}
                ondblclick={() => !vjMode && source.status === 'live' && addLiveSourceToCurrentMode(source)}
                ondragstart={(e) => onLiveSourceCardDragStart(source, e)}
                ondragend={clearVJMediaTrayDragPayload}
                title={liveSourceCardTitle(source)}
              >
                <div class="source-preview">
                  {#if source.status === 'live' && source.type !== 'depth'}
                    <!-- Learned by slot, not by source id: every LiveSource.id
                         is a fresh UUID each session, so an id-keyed mapping
                         would break on every restart. A pad learned here
                         records whatever source occupies this slot later. -->
                    <button
                      class="source-rec-btn"
                      class:active={!!$sourceRecActive[source.id]}
                      title={$sourceRecActive[source.id] ? 'Stop recording (adds the clip to Videos)' : 'Record this source to a clip'}
                      data-midi-path={`tray:rec:${sourceIdx}`}
                      data-midi-label={`Record source ${sourceIdx + 1}: ${source.name}`}
                      data-midi-mode="toggle"
                      onclick={(e) => { e.stopPropagation(); toggleSourceRecording(source); }}
                      ondblclick={(e) => e.stopPropagation()}
                    >
                      ● {#if $sourceRecActive[source.id]}{sourceRecElapsed[source.id] ?? 0}s{/if}
                    </button>
                  {/if}
                  {#if source.videoEl && source.status === 'live'}
                    <!-- svelte-ignore a11y_media_has_caption -->
                    <video
                      class="source-video-preview"
                      class:mirrored={source.type === 'webcam'}
                      use:setStreamSrc={source.stream}
                      muted
                      playsinline
                      autoplay
                      draggable="false"
                    ></video>
                  {:else}
                    <div class="source-icon">
                      {#if source.type === 'ndi'}
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                          <circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="11"/>
                        </svg>
                      {:else if source.type === 'spout'}
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                          <path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><circle cx="12" cy="20" r="1"/>
                        </svg>
                      {:else if source.type === 'capture'}
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                          <rect x="2" y="3" width="20" height="14" rx="2" ry="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>
                        </svg>
                      {:else}
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                          <path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/>
                        </svg>
                      {/if}
                    </div>
                  {/if}
                </div>
                <div class="source-info">
                  <span class="source-name">{source.name}</span>
                  <span class="source-status">
                    {#if source.status === 'live' && source.nativeSessionId}
                      <!-- A native camera or capture: Live only once the render
                           core has shown a frame (it may not be able to). -->
                      {@const shown = liveCaptureStatusLabel($liveCaptureImportStates.get(source.nativeSessionId))}
                      <span class="status-dot {shown.tone}" title={shown.title}></span>
                      <span title={shown.title}>{shown.label}</span>
                    {:else if source.status === 'live'}
                      <span class="status-dot live"></span> Live
                    {:else if source.status === 'connecting'}
                      <span class="status-dot connecting"></span> Connecting...
                    {:else}
                      <span class="status-dot"></span> Disconnected
                    {/if}
                  </span>
                </div>
                <div class="source-actions">
                  {#if source.type === 'depth' && source.id.endsWith('/mask')}
                    <button class="source-apply-btn" onclick={(e) => { e.stopPropagation(); learnKinectBackground(source); }} title="Learn the background: step out of view, click, wait 2 seconds">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 15l5-5 4 4 3-3 6 6"/>
                      </svg>
                    </button>
                  {/if}
                  {#if source.status === 'live'}
                    <button class="source-apply-btn" onclick={(e) => { e.stopPropagation(); addLiveSourceToCurrentMode(source); }} title={vjMode ? 'Add to VJ deck' : 'Apply to selected layer'}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <polyline points="20 6 9 17 4 12"/>
                      </svg>
                    </button>
                  {/if}
                  <button class="source-stop-btn" onclick={(e) => { e.stopPropagation(); stopSource(source.id); }} title="Stop source">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                    </svg>
                  </button>
                </div>
              </div>
            {/each}
          </div>
        {/if}
      </div>
    {:else if activeTab === 'plugins'}
      <!-- Plugins Panel -->
      <div class="plugins-panel">
        <div class="plugins-header">
          <span class="plugins-title">GPU plugins</span>
          <span class="plugins-hint">{vjMode ? 'Click or drag to add to VJ deck' : 'Click to apply to selected layer'}</span>
        </div>
        <div class="plugins-grid">
          {#if vjMode}
            <button
              class="plugin-card creator-card"
              onclick={() => addCreatorToVJDeck('gpu')}
              draggable="true"
              ondragstart={(e) => onCreatorCardDragStart('gpu', e)}
              ondragend={clearVJMediaTrayDragPayload}
              title="Add GPU Shader to VJ deck"
            >
              <div class="plugin-preview creator-icon gpu-icon">
                <PluginIcon pluginId="gpu-shader" size={34} />
              </div>
              <div class="plugin-info">
                <span class="plugin-name">GPU Shader</span>
                <span class="plugin-desc">Native generative shaders with live controls</span>
                <span class="plugin-tier creator-tier">VJ content</span>
              </div>
            </button>
            <button
              class="plugin-card creator-card"
              onclick={() => addCreatorToVJDeck('synthvision')}
              draggable="true"
              ondragstart={(e) => onCreatorCardDragStart('synthvision', e)}
              ondragend={clearVJMediaTrayDragPayload}
              title="Add Performer to VJ deck"
            >
              <div class="plugin-preview creator-icon">
                <PluginIcon pluginId="performer" size={34} />
              </div>
              <div class="plugin-info">
                <span class="plugin-name">Performer</span>
                <span class="plugin-desc">Keyboard-launched worlds, shaders and clips</span>
                <span class="plugin-tier creator-tier">VJ content</span>
              </div>
            </button>
            <button
              class="plugin-card creator-card"
              onclick={() => addCreatorToVJDeck('text')}
              draggable="true"
              ondragstart={(e) => onCreatorCardDragStart('text', e)}
              ondragend={clearVJMediaTrayDragPayload}
              title="Add Text Creator to VJ deck"
            >
              <div class="plugin-preview creator-icon text-icon">
                <PluginIcon pluginId="text-creator" size={34} />
              </div>
              <div class="plugin-info">
                <span class="plugin-name">Text Creator</span>
                <span class="plugin-desc">Animated typography with transforms and depth</span>
                <span class="plugin-tier creator-tier">VJ content</span>
              </div>
            </button>
          {/if}

          <!-- Apparition 3D: its own layer kind (Specters, Stages, Studio systems) -->
          {#if $settings.experimental?.outputNativeCore}
          <button
            class="plugin-card creator-card"
            data-tray-id="apparition-3d"
            class:midi-cursor={midiCursorId === 'apparition-3d'}
            onclick={addApparitionCreator}
            draggable={vjMode ? 'true' : 'false'}
            ondragstart={(e) => onCreatorCardDragStart('apparition', e)}
            ondragend={clearVJMediaTrayDragPayload}
            title={vjMode ? 'Click or drag to add Apparition 3D to the VJ deck' : 'Add an Apparition 3D layer'}
          >
            <div class="plugin-preview creator-icon">
              <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
                <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/>
                <path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/>
              </svg>
            </div>
            <div class="plugin-info">
              <span class="plugin-name">Apparition 3D</span>
              <span class="plugin-desc">Lit 3D Specters, Stages and your Studio systems</span>
              <span class="plugin-tier creator-tier">3D</span>
            </div>
          </button>
          {/if}

          <!-- Kinect: Depth FX on its own card, for Mapping and the VJ decks -->
          {#if kinectSupported}
          <button
            class="plugin-card creator-card"
            data-tray-id="kinect"
            class:midi-cursor={midiCursorId === 'kinect'}
            onclick={addKinectPlugin}
            draggable={vjMode ? 'true' : 'false'}
            ondragstart={(e) => onCreatorCardDragStart('kinect', e)}
            ondragend={clearVJMediaTrayDragPayload}
            title={vjMode ? 'Click or drag to add Kinect to the VJ deck' : 'Add a Kinect layer'}
          >
            <div class="plugin-preview creator-icon">
              <PluginIcon pluginId="kinect" size={34} />
            </div>
            <div class="plugin-info">
              <span class="plugin-name">Kinect</span>
              <span class="plugin-desc">Twenty-one depth-camera looks that react to the people in front of it</span>
              <span class="plugin-tier creator-tier">Depth camera</span>
            </div>
          </button>
          {/if}

          <!-- Integrated plugins (from registry) -->
          {#each availablePlugins as plugin (plugin.id)}
            {#if plugin.addon && !$addonAccess[plugin.addon]}
            <div class="plugin-card locked" data-tray-id={plugin.id} class:midi-cursor={midiCursorId === plugin.id}>
              <div class="plugin-preview">
                <PluginIcon pluginId={plugin.id} effectType={plugin.effectType} size={32} />
              </div>
              <div class="plugin-info">
                <span class="plugin-name">{plugin.name}</span>
                <span class="plugin-desc">{plugin.description}</span>
                <AddonLock product={plugin.addon} />
              </div>
            </div>
            {:else}
            <button
              class="plugin-card"
              data-tray-id={plugin.id}
              class:midi-cursor={midiCursorId === plugin.id}
              onclick={() => addPluginToCurrentMode(plugin)}
              disabled={!vjMode && !$selectedLayer}
              draggable={vjMode ? 'true' : 'false'}
              ondragstart={(e) => onPluginCardDragStart(plugin, e)}
              title={vjMode ? `Add ${plugin.name} to VJ deck` : ($selectedLayer ? `Apply ${plugin.name} to layer` : 'Select a layer first')}
            >
              <div class="plugin-preview">
                <PluginIcon pluginId={plugin.id} effectType={plugin.effectType} size={32} />
              </div>
              <div class="plugin-info">
                <span class="plugin-name">{plugin.name}</span>
                <span class="plugin-desc">{plugin.description}</span>
                <span class="plugin-tier">{plugin.addon ? addonTierLabel($addonsStatus.products[plugin.addon]?.state) : plugin.tier}</span>
              </div>
            </button>
            {/if}
          {/each}

          <!-- Old standalone Bevy Particles3D removed — now integrated via registry above -->
        </div>
        {#if !vjMode && !$selectedLayer}
          <div class="plugins-hint-footer">
            Select a media layer, then click a plugin to apply it
          </div>
        {/if}
      </div>
    {:else if activeTab === 'scans'}
      <MediaTrayScans />
    {:else if activeTab === 'library'}
      {#if savedShaders.length === 0 && savedVideos.length === 0}
        <div class="empty-state">
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
            <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/>
            <polyline points="17 21 17 13 7 13 7 21"/>
            <polyline points="7 3 7 8 15 8"/>
          </svg>
          <p>No saved content yet</p>
          <p class="hint">AI-generated shaders and videos are automatically saved here</p>
        </div>
      {:else}
        <!-- Saved Videos -->
        {#if savedVideos.length > 0}
          <div class="library-section-label">Videos ({savedVideos.length})</div>
          <div class="library-grid">
            {#each savedVideos as sv (sv.id)}
              <div class="library-item video-item">
                <div class="library-item-header">
                  <span class="library-type-badge video-badge">VID</span>
                  <span class="library-date">{new Date(sv.createdAt).toLocaleDateString()}</span>
                </div>
                {#if sv.thumbnail}
                  <img src={sv.thumbnail} alt={sv.name} class="library-thumb" />
                {:else}
                  <div class="library-icon">
                    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                      <polygon points="5 3 19 12 5 21 5 3"/>
                    </svg>
                  </div>
                {/if}
                <span class="library-name" title={sv.name}>{sv.name}</span>
                <span class="library-desc" title={sv.prompt}>{sv.prompt}</span>
                <div class="library-actions">
                  <button class="library-load-btn" onclick={() => loadSavedVideo(sv)} title="Load into session">Load</button>
                  <button class="library-delete-btn" onclick={(e) => deleteSavedVideo(sv.id, e)} title="Delete from library">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
                    </svg>
                  </button>
                </div>
              </div>
            {/each}
          </div>
        {/if}

        <!-- Saved Shaders -->
        {#if savedShaders.length > 0}
          <div class="library-section-label">Shaders ({savedShaders.length})</div>
          <div class="library-grid">
            {#each savedShaders as saved (saved.id)}
              <div
                class="library-item"
                class:isf={saved.type === 'shader-isf'}
                class:threejs={saved.type === 'threejs'}
                class:p5js={saved.type === 'p5js'}
              >
                <div class="library-item-header">
                  <span class="library-type-badge">
                    {#if saved.type === 'shader-isf'}ISF{:else if saved.type === 'threejs'}3JS{:else}P5{/if}
                  </span>
                  <span class="library-date">{new Date(saved.createdAt).toLocaleDateString()}</span>
                </div>
                <div class="library-preview">
                  {#if saved.thumbnail}
                    <img src={saved.thumbnail} alt={saved.name} class="library-thumb" draggable="false" />
                  {:else}
                    <div class="library-icon">
                      {#if saved.type === 'shader-isf'}
                        <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                          <polygon points="12 2 22 8.5 22 15.5 12 22 2 15.5 2 8.5 12 2"/>
                          <line x1="12" y1="22" x2="12" y2="15.5"/>
                          <polyline points="22 8.5 12 15.5 2 8.5"/>
                        </svg>
                      {:else if saved.type === 'threejs'}
                        <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                          <path d="M12 2L2 7v10l10 5 10-5V7L12 2z"/>
                          <circle cx="12" cy="12" r="3"/>
                        </svg>
                      {:else}
                        <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                          <circle cx="12" cy="12" r="10"/>
                          <path d="M8 12l3 3 5-6"/>
                        </svg>
                      {/if}
                    </div>
                  {/if}
                  {#if saved.type === 'shader-isf'}
                    {@const savedLoadRating = getShaderLoadRating(saved.code, saved.params?.length || 0)}
                    <span
                      class="shader-load-badge library"
                      class:low={savedLoadRating.level === 'low'}
                      class:medium={savedLoadRating.level === 'medium'}
                      class:high={savedLoadRating.level === 'high'}
                      class:extreme={savedLoadRating.level === 'extreme'}
                      title={getShaderLoadBadgeTitle(savedLoadRating)}
                    >
                      {savedLoadRating.shortLabel}
                    </span>
                  {/if}
                </div>
                <span class="library-name" title={saved.name}>{saved.name}</span>
                <span class="library-desc" title={saved.description}>{saved.description}</span>
                <div class="library-actions">
                  <button class="library-load-btn" onclick={() => loadFromLibrary(saved)} title="Load and add to active list">Load</button>
                  <button class="library-delete-btn" onclick={(e) => deleteFromLibrary(saved.id, e)} title="Delete from library">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
                    </svg>
                  </button>
                </div>
              </div>
            {/each}
          </div>
        {/if}
      {/if}
    {:else if activeTab === 'js' && jsAnimations.length === 0}
      <div class="empty-state">
        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
          <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4"/>
        </svg>
        <p>No JS animations yet</p>
        <p class="hint">Use AI generate to create Three.js or p5.js animations</p>
      </div>
    {:else if activeTab === 'js'}
      <div class="media-grid">
        {#each filteredJSAnimations as item (item.id)}
          <div
            class="media-item js-item"
            data-tray-id={item.id}
            class:midi-cursor={midiCursorId === item.id}
            class:threejs={item.type === 'threejs'}
            class:p5js={item.type === 'p5js'}
            onclick={() => addTrayItemToCurrentMode(item)}
            draggable="true"
            ondragstart={(e) => onTrayItemDragStart(item, e)}
            ondragend={clearVJMediaTrayDragPayload}
            role="button"
            tabindex="0"
            onkeypress={(e) => e.key === 'Enter' && addTrayItemToCurrentMode(item)}
            title={jsItemCredit(item) + trayItemActionTitle()}
          >
            <div class="js-icon" class:threejs={item.type === 'threejs'} class:p5js={item.type === 'p5js'}>
              {#if item.thumbnail}
                <img src={item.thumbnail} alt={item.name} draggable="false" />
              {:else if item.type === 'threejs'}
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                  <path d="M12 2L2 7v10l10 5 10-5V7L12 2z"/>
                  <circle cx="12" cy="12" r="3"/>
                </svg>
              {:else}
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                  <circle cx="12" cy="12" r="10"/>
                  <path d="M8 12l3 3 5-6"/>
                </svg>
              {/if}
              {#if item.jsAnimation.aiGenerated}
                <span class="ai-badge">AI</span>
              {/if}
            </div>
            <span class="item-name">{item.name}</span>
            <span class="js-type-badge">{item.jsAnimation.plugin ? 'PLUGIN' : item.type === 'threejs' ? '3JS' : 'P5'}</span>
            {#if item.jsAnimation.plugin && !item.jsAnimation.plugin.reviewed}<span class="not-reviewed-badge" title="Added by you; not reviewed by Ghost Arcade. It runs in the same sandbox as reviewed plugins.">Not reviewed</span>{/if}
            <div class="item-actions">
              {#if item.type === 'p5js'}
                <button
                  class="edit-btn"
                  onclick={(e) => { e.stopPropagation(); editSketchItem(item); }}
                  title="Edit code"
                  aria-label="Edit code"
                >
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M8 6l-6 6 6 6M16 6l6 6-6 6"/>
                  </svg>
                </button>
              {/if}
              {#if item.jsAnimation.aiGenerated}
                <button
                  class="edit-btn"
                  onclick={(e) => { e.stopPropagation(); startEditJSAnimation(item); }}
                  title="Edit prompt and regenerate"
                >
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
                    <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
                  </svg>
                </button>
              {/if}
              <button
                class="remove-btn"
                onclick={async (e) => {
                  e.stopPropagation();
                  if (!(await confirmDeleteIfSafeMode(`"${item.name ?? 'this animation'}" from the library`, e))) return;
                  removeJSAnimation(item.id);
                }}
                title="Remove from library"
              >
                x
              </button>
            </div>
          </div>
        {/each}
      </div>
    {:else if currentItems.length === 0}
      <div class="empty-state">
        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
          <path d="M12 5v14M5 12h14" />
          <rect x="3" y="3" width="18" height="18" rx="2" />
        </svg>
        <p>Drop {activeTab} here</p>
        <p class="hint">or click Add files below</p>
      </div>
    {:else}
      {#if shaderHeadRow}
        <!-- One row: what the grid shows, and the Folders toggle that opens
             the category list to change it. -->
        <div class="grid-head">
          <span class="section-label">{mediaSections[0]?.label ?? ''}</span>
          <button
            class="folders-toggle"
            class:open={foldersOpen}
            aria-expanded={foldersOpen}
            onclick={() => foldersOpen = !foldersOpen}
          >
            Folders
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="transform: rotate({foldersOpen ? 90 : 0}deg); transition: transform .15s;">
              <path d="M9 18l6-6-6-6"/>
            </svg>
          </button>
        </div>
        {#if foldersOpen}
        <div class="category-stack">
          <button
            class="category-toggle"
            class:active={shaderCategoryFilter === null && !activeFolderId}
            onclick={() => { shaderCategoryFilter = null; activeFolderId = null; }}
          >
            <span class="category-label">All shaders</span>
            <span class="category-count">{shaders.length}</span>
          </button>
          {#each shaderCategories as cat (cat.name)}
            <button
              class="category-toggle"
              class:active={shaderCategoryFilter === cat.name && !activeFolderId}
              onclick={() => { shaderCategoryFilter = shaderCategoryFilter === cat.name ? null : cat.name; activeFolderId = null; }}
            >
              <span class="category-label">{cat.name}</span>
              <span class="category-count">{cat.count}</span>
            </button>
          {/each}

          <!-- User folders in the same sidebar -->
          {#if activeTabFolders.length > 0}
            <div class="category-sep"></div>
            {#each activeTabFolders as folder, fi (folder.id)}
              <button
                class="category-toggle user-folder"
                class:active={activeFolderId === folder.id}
                onclick={() => { activeFolderId = activeFolderId === folder.id ? null : folder.id; shaderCategoryFilter = null; }}
                oncontextmenu={(e) => openFolderContextMenu(folder.id, e)}
                ondragover={(e) => { e.preventDefault(); dragOverFolderIndex = fi; }}
                ondragleave={() => dragOverFolderIndex = null}
                ondrop={(e) => { onFolderDrop(folder.id, e); handleFolderReorder(fi); }}
                draggable="true"
                ondragstart={(e) => { draggedFolderIndex = fi; if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'; }}
                ondragend={() => { draggedFolderIndex = null; dragOverFolderIndex = null; }}
                class:drag-over={dragOverFolderIndex === fi && draggedFolderIndex !== fi}
                title="Right-click to rename or delete. Drag to reorder."
              >
                <span class="category-label">{folder.name}</span>
                <span class="category-count">{folder.itemIds.length}</span>
              </button>
            {/each}
          {/if}
        </div>
        {/if}
      {:else if isFolderTab}
        <div class="folder-bar">
          {#each activeTabFolders as folder (folder.id)}
            <button
              class="folder-chip"
              class:active={activeFolderId === folder.id}
              onclick={() => activeFolderId = activeFolderId === folder.id ? null : folder.id}
              oncontextmenu={(e) => openFolderContextMenu(folder.id, e)}
              ondragover={(e) => e.preventDefault()}
              ondrop={(e) => onFolderDrop(folder.id, e)}
              title="Right-click to rename or delete"
            >
              <span class="folder-chip-icon">{activeFolderId === folder.id ? '-' : '+'}</span>
              <span>{folder.name} ({folder.itemIds.length})</span>
            </button>
          {/each}
        </div>
      {/if}
      {#each mediaSections as section (section.id)}
        {#if shaderHeadRow}
          <!-- Label already shown in the head row above. -->
        {:else if section.kind === 'folder'}
          <div class="section-label">{section.label}</div>
          <div class="folder-open-divider"></div>
        {:else if isFolderTab}
          <div class="section-label all-clips-label">{section.label}</div>
        {/if}
        {#if section.items.length > 0}
          <div class="media-grid">
          {#each section.items as item (item.id)}
            <div
              class="media-item"
              data-tray-id={item.id}
              class:midi-cursor={midiCursorId === item.id && section.id === midiCursorSectionId}
              class:selected={selectedShader?.id === item.id}
              class:item-selected={selectedTrayItemIds.includes(item.id)}
              class:processing={loopingVideoId === item.id}
              class:drag-over-reorder={dragOverTrayItemId === item.id}
              onclick={(e) => handleTrayItemClick(item.id, e, () => addTrayItemToCurrentMode(item))}
              oncontextmenu={(e) => openTrayContextMenu(item.id, e)}
              onpointerenter={() => armTrayVideoItem(item)}
              draggable="true"
              ondragstart={(e) => { armTrayVideoItem(item); onTrayItemDragStart(item, e); }}
              ondragover={(e) => { e.preventDefault(); dragOverTrayItemId = item.id; }}
              ondragleave={() => { if (dragOverTrayItemId === item.id) dragOverTrayItemId = null; }}
              ondrop={(e) => { e.preventDefault(); e.stopPropagation(); reorderTrayItem(item.id); }}
              ondragend={() => { draggedTrayItemId = null; dragOverTrayItemId = null; clearVJMediaTrayDragPayload(); }}
              role="button"
              tabindex="0"
              onkeypress={(e) => e.key === 'Enter' && addTrayItemToCurrentMode(item)}
              title={trayItemActionTitle()}
            >
              {#if 'shaderCode' in item && item.thumbnail}
                <img src={item.thumbnail} alt={item.name} class="shader-thumb" draggable="false" />
              {:else if 'shaderCode' in item && (item.loadingProgress || 0) < 1}
                <div class="shader-icon loading">
                  <div class="loading-bar-container">
                    <div class="loading-bar" style="width: {(item.loadingProgress || 0) * 100}%"></div>
                  </div>
                  <span class="loading-text">Loading...</span>
                </div>
              {:else if 'shaderCode' in item}
                <div class="shader-icon">
                  <span class="shader-placeholder-text">ISF</span>
                </div>
              {:else if 'thumbnail' in item && item.thumbnail}
                <img src={item.thumbnail} alt={item.name} draggable="false" />
              {:else}
                <div class="placeholder-thumb"></div>
              {/if}
              {#if 'shaderCode' in item}
                {@const itemLoadRating = item.loadRating || getShaderLoadRating(item.shaderCode, item.inputs.length)}
                <span
                  class="shader-load-badge"
                  class:low={itemLoadRating.level === 'low'}
                  class:medium={itemLoadRating.level === 'medium'}
                  class:high={itemLoadRating.level === 'high'}
                  class:extreme={itemLoadRating.level === 'extreme'}
                  title={getShaderLoadBadgeTitle(itemLoadRating)}
                >
                  {itemLoadRating.shortLabel}
                </span>
              {/if}

              {#if !('shaderCode' in item) && item.type === 'video'}
                <!-- How the render core plays this file (nothing = hardware). -->
                <span class="video-decode-slot">
                  <VideoDecodeBadge path={clipFilePath(item)} compact />
                </span>
              {/if}

              <!-- Loop progress overlay for videos being processed -->
              {#if loopingVideoId === item.id && loopProgress}
                <div class="loop-progress-overlay">
                  <div class="loop-progress-content">
                    <svg class="loop-spinner" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                    </svg>
                    <span class="loop-progress-text">{loopProgress.message}</span>
                    <div class="loop-progress-bar-container">
                      <!-- Round to whole percent to avoid 12-digit decimals
                           in the inspector / animations stuttering on
                           floats the user can't see anyway. -->
                      <div class="loop-progress-bar" style="width: {Math.round(loopProgress.progress * 100)}%"></div>
                    </div>
                  </div>
                </div>
              {/if}

              <span class="item-name">
                {#if 'shaderCode' in item && item.userAdded}
                  <span class="user-badge" title="Added from your computer">•</span>
                {:else if 'shaderCode' in item && item.cloudShader}
                  <span class="cloud-badge" title="Synced from ghostarcade.live">•</span>
                {/if}
                {item.name}
                {#if 'shaderCode' in item && shaderIsMusicMotionReady(item.shaderCode)}
                  <MusicMotionMark />
                {/if}
              </span>

              <!-- Action buttons container -->
              <div class="item-actions">
                {#if !('shaderCode' in item) && item.type === 'video'}
                  <button
                    class="loop-btn"
                    onclick={(e) => toggleLoopOptions(item.id, e)}
                    title="Create loop"
                    disabled={loopingVideoId !== null}
                    class:active={showLoopOptions === item.id}
                  >
                    <!-- Loop/infinity icon -->
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                      <path d="M18.178 8c5.096 0 5.096 8 0 8-5.095 0-7.133-8-12.739-8-4.585 0-4.585 8 0 8 5.606 0 7.644-8 12.74-8z" />
                    </svg>
                  </button>
                  <button
                    class="loop-btn"
                    class:active={currentPlaybackMode === 'timelapse' || showTimelapsePopover === item.id}
                    onclick={(e) => { e.stopPropagation(); toggleTimelapsePopover(item.id, e); }}
                    title="Timelapse frame-by-frame"
                  >
                    <!-- Camera icon -->
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                      <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/>
                      <circle cx="12" cy="13" r="4"/>
                    </svg>
                  </button>
                {/if}
                {#if 'shaderCode' in item && item.aiGenerated}
                  <button
                    class="edit-btn"
                    onclick={(e) => { e.stopPropagation(); startEditShader(item); }}
                    title="Edit prompt and regenerate"
                  >
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
                      <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
                    </svg>
                  </button>
                {/if}
                <button
                  class="remove-btn"
                  onclick={async (e) => {
                    e.stopPropagation();
                    const name = ('name' in item ? item.name : 'this item') || 'this item';
                    if (!(await confirmDeleteIfSafeMode(`"${name}" from the tray`, e))) return;
                    removeItem(item);
                  }}
                  title="Remove from tray"
                >
                  x
                </button>
              </div>

            </div>
          {/each}
          </div>
        {:else if section.kind === 'folder'}
          <div class="folder-status">No clips in this folder yet.</div>
        {/if}
      {/each}
    {/if}

    {#if contextMenuOpen && FOLDER_TABS.includes(activeTab as FolderTab)}
      <div
        class="tray-context-menu"
        style="left: {contextMenuX}px; top: {contextMenuY}px;"
        onclick={(e) => e.stopPropagation()}
      >
        {#if folderInputMode}
          <!-- Inline folder name input -->
          <div class="ctx-input-row">
            <input
              type="text"
              class="folder-name-input"
              placeholder={folderInputMode === 'create' ? 'Folder name...' : 'New name...'}
              bind:value={folderInputValue}
              onkeydown={(e) => { if (e.key === 'Enter') confirmFolderInput(); if (e.key === 'Escape') { folderInputMode = null; closeTrayContextMenu(); } }}
              autofocus
            />
            <button class="folder-input-ok" onclick={confirmFolderInput}>OK</button>
          </div>
        {:else}
          {#if activeFolderId && selectedTrayItemIds.length > 0}
            <button class="ctx-btn" onclick={async (e) => {
              const n = selectedTrayItemIds.length;
              if (!(await confirmDeleteIfSafeMode(`${n} ${n === 1 ? 'item' : 'items'} from this folder`, e))) return;
              removeItemsFromFolder(activeFolderId!, selectedTrayItemIds);
            }}>
              Remove from folder ({selectedTrayItemIds.length})
            </button>
            <div class="ctx-sep"></div>
          {/if}
          {#if selectedTrayItemIds.length > 0}
            <button class="ctx-btn" onclick={createFolderFromSelection}>
              Create new folder ({selectedTrayItemIds.length} selected)
            </button>
          {:else}
            <span class="ctx-hint">Ctrl/Cmd+click to select, then right-click</span>
          {/if}
          {#if activeTabFolders.length > 0 && selectedTrayItemIds.length > 0}
            <div class="ctx-sep"></div>
            {#each activeTabFolders as folder (folder.id)}
              <button class="ctx-btn" onclick={() => assignItemsToFolder(folder.id, selectedTrayItemIds)}>
                Add to {folder.name}
              </button>
            {/each}
          {/if}
        {/if}
      </div>
    {/if}

    <!-- Folder chip context menu (right-click on folder tab) -->
    {#if folderContextMenuOpen && folderContextMenuId}
      <div
        class="tray-context-menu"
        style="left: {folderContextMenuX}px; top: {folderContextMenuY}px;"
        onclick={(e) => e.stopPropagation()}
      >
        {#if folderInputMode === 'rename'}
          <div class="ctx-input-row">
            <input
              type="text"
              class="folder-name-input"
              placeholder="New name..."
              bind:value={folderInputValue}
              onkeydown={(e) => { if (e.key === 'Enter') { confirmFolderInput(); closeFolderContextMenu(); } if (e.key === 'Escape') { folderInputMode = null; closeFolderContextMenu(); } }}
              autofocus
            />
            <button class="folder-input-ok" onclick={() => { confirmFolderInput(); closeFolderContextMenu(); }}>OK</button>
          </div>
        {:else}
          <button class="ctx-btn" onclick={() => renameFolder(folderContextMenuId!)}>
            Rename folder
          </button>
          <button class="ctx-btn ctx-btn-danger" onclick={async (e) => {
            const folder = mediaFolders.find(f => f.id === folderContextMenuId);
            const id = folderContextMenuId!;
            closeFolderContextMenu();
            if (!(await confirmDeleteIfSafeMode(`folder "${folder?.name ?? 'this folder'}"`, e))) return;
            deleteFolder(id);
          }}>
            Delete folder
          </button>
        {/if}
      </div>
    {/if}
  </div>

  <!-- Add Files / Browse Library -->
  <div class="tray-footer">
    <label class="add-btn">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M12 5v14M5 12h14" />
      </svg>
      Add files
      <input
        type="file"
        accept={`image/*,${VIDEO_FILE_ACCEPT},.fs,.isf,.html,.htm,.zip,.js,.css`}
        multiple
        onchange={async (e) => {
          const input = e.target as HTMLInputElement;
          const files = localFilesFromList(input.files);
          input.value = '';
          await addLocalFiles(files);
        }}
        style="display: none;"
      />
    </label>
    <button class="browse-library-btn" onclick={() => showShaderLibrary = true}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
        <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
      </svg>
      Shader Library
    </button>
  </div>

  <!-- Shader Library Modal -->
  <ShaderLibrary
    isOpen={showShaderLibrary}
    currentShaderIds={new Set(shaders.map(s => s.id))}
    onClose={() => showShaderLibrary = false}
    on:addShaders={handleLibraryAdd}
    on:addSavedShaders={handleSavedShaderAdd}
  />
</div>

<!-- Fixed-position loop options popover -->
{#if showLoopOptions}
  {@const loopItem = videos.find(i => i.id === showLoopOptions)}
  {#if loopItem}
    <div data-help-page="custom-shaders"
      class="loop-options-popover"
      style="left: {loopPopoverPos.x}px; top: {loopPopoverPos.y}px; transform: translate(-50%, -100%);"
      onclick={(e) => e.stopPropagation()}
    >
      <div class="loop-popover-title">Create seamless loop</div>
      <div class="loop-opt-row">
        <label for="loop-creation-mode">Mode</label>
        <select id="loop-creation-mode" bind:value={loopCreationMode}>
          <option value="crossfade">Crossfade</option>
          <option value="veo">Gemini Omni bridge</option>
        </select>
      </div>
      {#if loopCreationMode === 'crossfade'}
        <div class="loop-opt-row">
          <label for="loop-transition-type">Transition</label>
          <select id="loop-transition-type" bind:value={loopTransitionType}>
            {#each LOOP_TRANSITION_GROUPS as group}
              <optgroup label={group}>
                {#each LOOP_TRANSITIONS.filter((t) => t.group === group) as t}
                  <option value={t.value}>{t.label}</option>
                {/each}
              </optgroup>
            {/each}
          </select>
        </div>
        <div class="loop-opt-row">
          <label for="loop-crossfade-duration">Duration</label>
          <select id="loop-crossfade-duration" bind:value={loopCrossfadeDuration}>
            <option value={0.2}>0.2s</option>
            <option value={0.5}>0.5s</option>
            <option value={1.0}>1.0s</option>
            <option value={1.5}>1.5s</option>
            <option value={2.0}>2.0s</option>
            <option value={3.0}>3.0s</option>
          </select>
        </div>
      {:else}
        <div class="loop-opt-column">
          <label for="loop-veo-prompt">Prompt</label>
          <textarea id="loop-veo-prompt" bind:value={loopVeoPrompt} rows="3"></textarea>
        </div>
      {/if}
      <button class="loop-create-btn" onclick={() => createLoopFromVideo(loopItem)}>
        {loopCreationMode === 'veo' ? 'Create Omni loop' : 'Create loop'}
      </button>
    </div>
  {/if}
{/if}

<!-- Fixed-position timelapse popover -->
{#if showTimelapsePopover}
  <div data-help-page="custom-shaders"
    class="timelapse-popover"
    style="left: {timelapsePopoverPos.x}px; top: {timelapsePopoverPos.y}px; transform: translate(-50%, -100%);"
    onclick={(e) => e.stopPropagation()}
  >
    <div class="timelapse-popover-title">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/>
        <circle cx="12" cy="13" r="4"/>
      </svg>
      Timelapse playback
    </div>

    <div class="timelapse-opt-row">
      <label>Interval</label>
      <select bind:value={timelapseInterval}>
        <option value={1}>1s</option>
        <option value={2}>2s</option>
        <option value={3}>3s</option>
        <option value={5}>5s</option>
        <option value={8}>8s</option>
        <option value={10}>10s</option>
        <option value={15}>15s</option>
        <option value={20}>20s</option>
        <option value={25}>25s</option>
        <option value={30}>30s</option>
      </select>
      <span class="timelapse-interval-label">per frame</span>
    </div>

    <div class="timelapse-frame-display">
      <span class="timelapse-frame-current">{timelapseCurrentFrame}</span>
      <span class="timelapse-frame-sep">/</span>
      <span class="timelapse-frame-total">{timelapseTotalFrames}</span>
      <span class="timelapse-frame-label">frames</span>
    </div>

    {#if timelapseTotalFrames > 0}
      <div class="timelapse-progress-bar">
        <div class="timelapse-progress-fill" style="width: {(timelapseCurrentFrame / timelapseTotalFrames) * 100}%"></div>
      </div>
    {/if}

    <div class="timelapse-controls">
      {#if timelapseState === 'idle' || timelapseState === 'paused'}
        <button class="timelapse-ctrl-btn timelapse-start" onclick={startTimelapse} title={timelapseState === 'paused' ? 'Resume' : 'Start'}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" stroke="none">
            <polygon points="5 3 19 12 5 21 5 3"/>
          </svg>
          {timelapseState === 'paused' ? 'Resume' : 'Start'}
        </button>
      {:else}
        <button class="timelapse-ctrl-btn timelapse-pause" onclick={pauseTimelapse} title="Pause">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" stroke="none">
            <rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/>
          </svg>
          Pause
        </button>
      {/if}
      <button class="timelapse-ctrl-btn timelapse-stop" onclick={stopTimelapse} title="Stop">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" stroke="none">
          <rect x="4" y="4" width="16" height="16" rx="2"/>
        </svg>
        Stop
      </button>
    </div>

    {#if timelapseState === 'running'}
      <div class="timelapse-status running">Running — next frame in {timelapseInterval}s</div>
    {:else if timelapseState === 'paused'}
      <div class="timelapse-status paused">Paused at frame {timelapseCurrentFrame}</div>
    {/if}
  </div>
{/if}

<!-- ── Screen / window capture picker modal ──────────────────────────────
  Opens when the Capture button is clicked in the SRC tab. Lists every
  desktopCapturer source (physical displays + open application windows)
  with a thumbnail preview and an app icon for windows. Clicking a tile
  hands the chosen sourceId to getUserMedia + chromeMediaSource so the
  resulting MediaStream is pinned to that surface — same UX as Zoom /
  Slack / OBS.

  Why a custom modal instead of the OS picker: on Windows pre-24H2 and
  macOS pre-15 there isn't a system screen-share picker that Electron
  can delegate to. Building it here gives every supported platform the
  same "Zoom-style" chooser UX.
-->
{#if screenPickerOpen}
  <div data-help-page="custom-shaders"
    class="capture-picker-backdrop"
    onclick={closeScreenPicker}
    role="dialog"
    aria-modal="true"
    aria-label="Pick a screen or window to capture"
  >
    <div class="capture-picker-modal" onclick={(e) => e.stopPropagation()} role="document">
      <div class="cpm-header">
        <div class="cpm-title">Capture a screen or window</div>
        <button class="cpm-close" onclick={closeScreenPicker} title="Close">×</button>
      </div>

      {#if screenPickerLoading}
        <div class="cpm-loading">Loading sources…</div>
      {:else if screenPickerSources.length === 0}
        <div class="cpm-empty">
          No capturable sources found. On Linux you may need to grant
          screen-share permission in your desktop environment.
        </div>
      {:else}
        {@const screens = screenPickerSources.filter(s => s.kind === 'screen')}
        {@const windows = screenPickerSources.filter(s => s.kind === 'window')}

        {#if screens.length > 0}
          <div class="cpm-section-title">Screens</div>
          <div class="cpm-grid">
            {#each screens as src (src.id)}
              <button class="cpm-card" onclick={() => pickScreenSource(src)} title={src.name}>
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
              <button class="cpm-card" onclick={() => pickScreenSource(src)} title={src.name}>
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
      {/if}
    </div>
  </div>
{/if}

<style>
  .tray-toggle {
    position: fixed;
    right: 0;
    top: 50%;
    transform: translateY(-50%);
    background: var(--ga-card, #13161c);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-right: none;
    border-radius: var(--ga-r-soft, 7px) 0 0 var(--ga-r-soft, 7px);
    padding: 12px 8px;
    cursor: pointer;
    color: var(--ga-violet, #9b87f5);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    z-index: 100;
    transition: all 0.3s ease;
  }

  .tray-toggle:hover {
    background: var(--ga-raise, #1d212a);
    padding-right: 12px;
  }

  .tray-toggle.open {
    right: 348px;
  }

  .toggle-label {
    writing-mode: vertical-rl;
    text-orientation: mixed;
    font-size: 13px;
    font-weight: 600;
  }

  .media-tray {
    position: fixed;
    right: -348px;
    top: 52px;
    bottom: 26px;
    width: 348px;
    background: var(--ga-panel, #0b0d11);
    border-left: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    display: flex;
    flex-direction: column;
    z-index: 99;
    transition: right 0.3s ease;
  }

  .media-tray.open {
    right: 0;
  }

  .media-tray.embedded {
    position: relative;
    right: auto;
    top: auto;
    bottom: auto;
    width: 100%;
    height: 100%;
    border-left: none;
    z-index: auto;
    transition: none;
  }

  .tray-header {
    display: flex;
    align-items: center;
    min-height: 36px;
    padding: 0 12px;
    box-sizing: border-box;
    border-bottom: none;
  }

  /* A panel title like every other panel's. */
  .tray-header h3 {
    margin: 0;
    font-size: var(--ga-text-title);
    font-weight: var(--ga-weight-title);
    line-height: 1.2;
    color: var(--ga-ink-0, #eef0f4);
    letter-spacing: 0;
  }

  /* Compact header: title and AI buttons share one row, tabs are one line. */
  .media-tray.compact-header .tray-header {
    min-height: 30px;
    gap: 8px;
    padding: 0 8px 0 12px;
  }
  .media-tray.compact-header .tray-header h3 {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tray-header-actions {
    display: flex;
    flex: 0 0 auto;
    gap: 4px;
  }
  .tray-header-actions .ai-generate-btn {
    width: auto;
    height: var(--ga-control-h-sm, 22px);
    padding: 0 7px;
    gap: 5px;
    font-size: var(--ga-text-meta, 11px);
  }
  .tray-header-actions .ai-generate-btn.active {
    background: var(--ga-selection-bg, #1f3170) !important;
    border-color: var(--ga-selection-line, #5278ff) !important;
    color: var(--ga-selection-ink, #e0e8ff) !important;
  }
  .media-tray.compact-header .tab {
    flex-direction: row;
    justify-content: center;
    padding: 5px 2px 4px;
  }
  .media-tray.compact-header .tab-glyph:not(:has(.tab-live)),
  .media-tray.compact-header .tab-glyph svg {
    display: none;
  }

  .tabs {
    border-bottom: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    background: var(--ga-panel, #0b0d11);
  }

  .tab-row {
    display: flex;
    gap: 1px;
    padding: 0 4px;
  }

  /* Icon over a sentence-case label; the count sits beside the icon. Tabs
     size to their content so the longer labels get the room. */
  .tab {
    flex: 1 1 auto;
    display: flex;
    flex-direction: column-reverse;
    align-items: center;
    gap: 3px;
    background: none;
    border: none;
    padding: 7px 2px 5px;
    color: var(--ga-ink-1, #9aa0ac);
    font-family: inherit;
    font-size: var(--ga-text-control);
    font-weight: var(--ga-weight-control);
    letter-spacing: 0;
    text-transform: none;
    cursor: pointer;
    transition: background 0.15s, color 0.15s;
    border-bottom: 2px solid transparent;
    border-radius: var(--ga-r-hard, 3px) var(--ga-r-hard, 3px) 0 0;
    position: relative;
    min-width: 0;
  }

  .tab-glyph {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    height: 13px;
  }

  .tab svg {
    opacity: 0.78;
    transition: opacity 0.15s;
    flex-shrink: 0;
  }

  .tab-label {
    line-height: 1.2;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 100%;
  }

  .tab:hover {
    color: var(--ga-ink-0, #eef0f4);
    background: transparent;
  }

  .tab:hover svg {
    opacity: 0.9;
  }

  .tab.active {
    color: var(--ga-selection-ink, #e0e8ff);
    background: var(--ga-selection-bg, #1f3170);
    border-bottom-color: var(--ga-selection-line, #5278ff);
  }

  .tab.active svg {
    opacity: 1;
  }

  /* Count badge. */
  .tab-count {
    box-sizing: border-box;
    height: 13px;
    min-width: 13px;
    padding: 0 3px;
    border-radius: 7px;
    background: var(--ga-line-2, rgba(255, 255, 255, 0.12));
    color: var(--ga-ink-1, #9aa0ac);
    font-size: var(--ga-text-micro);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    line-height: 13px;
    text-align: center;
  }

  .tab.active .tab-count {
    background: color-mix(in srgb, var(--ga-selection-line, #5278ff) 45%, transparent);
    color: var(--ga-selection-ink, #e0e8ff);
  }

  /* Live sources: green because they are live. */
  .tab .tab-count.tab-live {
    background: color-mix(in srgb, var(--ga-live, #46d18a) 22%, transparent);
    color: var(--ga-live, #46d18a);
    animation: pulse-live 2s ease-in-out infinite;
  }

  .fx-pill-count {
    font-size: 9px;
    opacity: 0.72;
    margin-left: 2px;
    font-variant-numeric: tabular-nums;
  }

  @keyframes pulse-live {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.5; }
  }

  /* Global loading indicator */
  .global-loading {
    padding: 8px 12px;
    background: var(--ga-card, #13161c);
    border-bottom: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07));
  }

  .global-loading-info {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 11px;
    color: var(--ga-ink-2, #5e6571);
    margin-bottom: 6px;
  }

  .loading-spinner-inline {
    width: 12px;
    height: 12px;
    border: 2px solid var(--ga-violet-soft, rgba(155, 135, 245, 0.10));
    border-top-color: var(--ga-violet, #9b87f5);
    border-radius: 50%;
    animation: spinner-spin 0.7s linear infinite;
    flex-shrink: 0;
  }

  @keyframes spinner-spin {
    to { transform: rotate(360deg); }
  }

  .global-loading-bar-container {
    width: 100%;
    height: 3px;
    background: var(--ga-slot, #050607);
    border-radius: 2px;
    overflow: hidden;
  }

  .global-loading-bar {
    height: 100%;
    background: linear-gradient(90deg, var(--ga-violet, #9b87f5), var(--ga-green, #46d18a));
    border-radius: 2px;
    transition: width 0.2s ease-out;
  }

  /* Shader Parameters Panel */
  .shader-params {
    background: var(--ga-card, #13161c);
    border-bottom: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    max-height: 250px;
    overflow-y: auto;
  }

  .shader-params.block-params { box-shadow: inset 3px 0 0 #FFD96B; }
  .block-badge {
    flex: 0 0 auto;
    font-size: 9px;
    font-weight: 800;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: #1a1204;
    background: #FFD96B;
    border-radius: 3px;
    padding: 1px 5px;
  }

  .params-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 4px;
    padding: 8px 12px;
    background: var(--ga-card, #13161c);
    position: sticky;
    top: 0;
  }

  .params-header h4 {
    flex: 1;
    min-width: 0;
    margin: 0;
    font-size: var(--ga-text-body);
    font-weight: var(--ga-weight-title);
    color: var(--ga-ink-0, #eef0f4);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .close-params {
    background: none;
    border: none;
    color: var(--ga-ink-2, #5e6571);
    font-size: 16px;
    cursor: pointer;
    padding: 0 4px;
  }

  .close-params:hover {
    color: var(--ga-ink-0, #eef0f4);
  }

  .edit-code-btn {
    margin-left: auto;
    margin-right: 8px;
    background: none;
    border: 1px solid var(--ga-violet-line, rgba(155, 135, 245, 0.36));
    border-radius: var(--ga-r-hard, 3px);
    color: var(--ga-violet, #9b87f5);
    font-size: 11.5px;
    padding: 2px 8px;
    cursor: pointer;
  }

  .edit-code-btn:hover {
    background: var(--ga-violet-soft, rgba(155, 135, 245, 0.12));
  }

  .reset-params {
    background: none;
    border: none;
    color: var(--ga-blue, #5278ff);
    font-size: 14px;
    cursor: pointer;
    padding: 0 6px;
    line-height: 1;
    opacity: 0.6;
    margin-right: 2px;
  }
  .reset-params:hover { opacity: 1; }
  .copy-params {
    background: none;
    border: 1px solid var(--ga-line2, rgba(255,255,255,.12));
    border-radius: 4px;
    color: var(--ga-ink1, #9aa0ac);
    font-size: 10px;
    padding: 1px 6px;
    margin-right: 4px;
    cursor: pointer;
  }
  .copy-params:hover:not(:disabled) { color: var(--ga-ink0, #eef0f4); }
  .copy-params:disabled { opacity: 0.35; cursor: default; }

  /* ─── Per-param auto-automation controls (mapping mode) ─── */
  /* Mirrors VJModePanel exactly so users see the same UI affordances
     in both modes. Compact stack of [play/mode] + [speed] + [range]. */
  /* Auto transport/speed controls moved into the ModTray popover;
     only the range slippers remain on the slider track. */

  .params-list {
    padding: 0 12px 10px;
  }

  .param-row {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 8px;
  }

  .param-row label {
    font-size: var(--ga-text-control);
    color: var(--ga-ink-1, #9aa0ac);
    min-width: 80px;
    max-width: 80px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .param-row input[type="range"] {
    flex: 1;
    accent-color: var(--ga-violet, #9b87f5);
    height: 4px;
  }

  .param-row input[type="checkbox"] {
    accent-color: var(--ga-violet, #9b87f5);
  }

  .param-value {
    font-family: var(--ga-font-mono, ui-monospace, monospace);
    font-size: var(--ga-text-meta);
    font-variant-numeric: tabular-nums;
    color: var(--ga-ink-2, #5e6571);
    min-width: 36px;
    text-align: right;
  }

  .param-row.image-input {
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
  }

  .param-row.image-input label {
    max-width: none;
    margin-bottom: 2px;
  }

  .image-select {
    width: 100%;
    background: var(--ga-slot, #050607);
    color: var(--ga-ink-0, #eef0f4);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    height: var(--ga-control-h, 26px);
    padding: 0 8px;
    border-radius: var(--ga-r-hard, 3px);
    font-size: var(--ga-text-control);
    cursor: pointer;
  }

  /* Shader param modulation (matches VJ mode pattern) */
  .shader-param {
    padding: 4px 0;
    border-left: 2px solid transparent;
    padding-left: 6px;
    margin-bottom: 6px;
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
    font-size: var(--ga-text-control);
    color: var(--ga-ink-1, #9aa0ac);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    flex: 1;
  }
  .mod-source-chip {
    font-size: var(--ga-text-meta);
    padding: 2px 8px;
    background-color: var(--ga-slot, #050607);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 3px);
    color: var(--ga-ink-2, #5e6571);
    cursor: pointer;
    max-width: 85px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    transition: border-color 0.12s, color 0.12s, background 0.12s;
  }
  .mod-source-chip:hover {
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.25));
    color: var(--ga-ink-1, #aab1bd);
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
  .slider-track-wrap {
    position: relative;
    flex: 1;
    min-height: 18px;
    display: flex;
    align-items: center;
  }
  .param-slider {
    flex: 1;
    width: 100%;
    height: 6px;
    accent-color: var(--ga-violet, #9b87f5);
  }
  /* ─── Auto-mode slippers overlay (mapping mode) ─── */
  /* Mirror of VJ panel — two range inputs absolutely positioned
     over the main slider so the slipper 0..1 axis aligns 1:1 with
     input.MIN..input.MAX. Track is invisible; only the cyan thumbs
     show, with a filled bar between them indicating active range. */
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
    height: 8px;
    background: rgba(92, 225, 230, 0.18);
    border-top: 1px solid rgba(92, 225, 230, 0.4);
    border-bottom: 1px solid rgba(92, 225, 230, 0.4);
    pointer-events: none;
    z-index: 1;
  }
  .param-val {
    font-family: var(--ga-font-mono, ui-monospace, monospace);
    font-size: var(--ga-text-meta);
    font-variant-numeric: tabular-nums;
    color: var(--ga-ink-2, #89857e);
    min-width: 36px;
    text-align: right;
  }
  .param-select {
    flex: 1;
    height: var(--ga-control-h, 26px);
    background-color: var(--ga-slot, #050607);
    color: var(--ga-ink-0, #eef0f4);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 3px);
    padding: 0 8px;
    font-size: var(--ga-text-control);
    outline: none;
    cursor: pointer;
  }
  /* ISF `event` inputs: a momentary action, so a button rather than a value. */
  .param-event-btn {
    flex: 1;
    height: var(--ga-control-h, 26px);
    background: var(--ga-hardware-bg, var(--ga-card, #13161c));
    color: var(--ga-ink-0, #eef0f4);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 3px);
    padding: 0 8px;
    font-size: var(--ga-text-control);
    font-weight: var(--ga-weight-control);
    outline: none;
    cursor: pointer;
    transition: border-color 0.15s, color 0.15s;
  }
  .param-event-btn:hover {
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.20));
  }
  .param-event-btn:active {
    transform: translateY(1px);
  }
  .param-select:focus {
    border-color: var(--ga-focus, #8aa4ff);
  }
  .param-color {
    width: 40px;
    height: 24px;
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 3px);
    padding: 0;
    cursor: pointer;
    background: transparent;
  }
  /* Depth rows moved into the ModTray popover. */

  .image-select:hover {
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.20));
  }

  .image-select:focus {
    outline: none;
    border-color: var(--ga-focus, #8aa4ff);
  }

  .media-content {
    flex: 1;
    overflow-y: auto;
    padding: 8px 12px 12px;
    background: var(--ga-panel, #0b0d11);
    /* Its own stacking context: the raised load badges otherwise escape the
       scroller and paint above it, and the compositor gave each one a layer
       of its own (dozens), which made every repaint of the app slower. Above
       the sticky footer so the context menu inside stays on top. */
    position: relative;
    z-index: 2;
  }

  .empty-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 100%;
    color: var(--ga-ink-2, #5e6571);
    text-align: center;
    padding: 20px;
  }

  .empty-state svg {
    margin-bottom: 12px;
    opacity: 0.5;
  }

  .empty-state p {
    margin: 4px 0;
    font-size: var(--ga-text-body);
    color: var(--ga-ink-1, #9aa0ac);
  }

  .empty-state .hint {
    font-size: var(--ga-text-meta);
    color: var(--ga-ink-2, #5e6571);
  }

  .media-grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
  }

  /* Shaders tab: what the grid shows on the left, Folders on the right. */
  .grid-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: var(--ga-control-h-sm, 22px);
    margin-bottom: 6px;
  }

  /* Section labels over the grid use the eyebrow style. */
  .section-label {
    min-width: 0;
    margin: 2px 0 6px;
    font-size: var(--ga-text-eyebrow);
    font-weight: 700;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    text-transform: uppercase;
    color: var(--ga-ink-2, #89857e);
    line-height: 1.2;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .grid-head .section-label {
    margin: 0;
  }

  /* ─── Stacked category toggles ─── */
  .category-stack {
    display: flex;
    flex-direction: column;
    gap: 0;
    margin-bottom: 8px;
    background: transparent;
    border-radius: 0;
    overflow: hidden;
  }

  .category-toggle {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: var(--ga-control-h-sm, 22px);
    padding: 3px 8px;
    background: transparent;
    border: none;
    color: var(--ga-ink-1, #9aa0ac);
    font-size: var(--ga-text-control);
    cursor: pointer;
    transition: background 0.12s, color 0.12s;
    border-left: 2px solid transparent;
    border-radius: var(--ga-r-hard, 2px);
  }

  .category-toggle:hover {
    background: var(--ga-card, #13161c);
    color: var(--ga-ink-0, #eef0f4);
  }

  .category-toggle.active {
    background: var(--ga-selection-bg, #1f3170);
    color: var(--ga-selection-ink, #e0e8ff);
    border-left-color: var(--ga-selection-line, #5278ff);
  }

  /* Your own folders carry a faint rule on the left. */
  .category-toggle.user-folder {
    border-left-color: var(--ga-line-2, rgba(255, 255, 255, 0.12));
  }

  .category-toggle.user-folder.active {
    border-left-color: var(--ga-selection-line, #5278ff);
  }

  .category-toggle.user-folder:hover:not(.active) {
    border-left-color: var(--ga-line-3, rgba(255, 255, 255, 0.20));
  }

  .category-toggle.drag-over {
    border-top: 2px solid var(--ga-selection-line, #5278ff);
  }

  .category-sep {
    height: 1px;
    background: var(--ga-line-1, rgba(255, 255, 255, 0.07));
    margin: 4px 8px;
  }

  .category-label {
    font-weight: 500;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .category-count {
    font-size: var(--ga-text-meta);
    color: var(--ga-ink-2, #5e6571);
    font-variant-numeric: tabular-nums;
    min-width: 22px;
    text-align: right;
  }

  .category-toggle.active .category-count {
    color: var(--ga-selection-ink, #e0e8ff);
  }

  .folder-bar {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
    margin-bottom: 8px;
  }

  .folder-bar:empty {
    display: none;
  }

  .folder-chip {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: var(--ga-control-h-sm, 22px);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    background: var(--ga-card, #13161c);
    color: var(--ga-ink-1, #9aa0ac);
    border-radius: var(--ga-r-hard, 3px);
    padding: 0 8px;
    font-size: var(--ga-text-control);
    font-weight: 500;
    cursor: pointer;
  }

  .folder-chip:hover {
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.20));
    color: var(--ga-ink-0, #eef0f4);
  }

  .folder-chip.active {
    border-color: var(--ga-selection-line, #5278ff);
    color: var(--ga-selection-ink, #e0e8ff);
    background: var(--ga-selection-bg, #1f3170);
  }

  .folder-chip-icon {
    font-weight: 700;
    min-width: 10px;
    text-align: center;
  }

  .folder-status {
    font-size: var(--ga-text-meta);
    color: var(--ga-ink-2, #5e6571);
    margin: 0 0 8px 2px;
  }

  .folder-open-divider {
    height: 1px;
    margin: 0 0 8px;
    background: color-mix(in srgb, var(--ga-selection-line, #5278ff) 60%, transparent);
  }

  .all-clips-label {
    opacity: 0.95;
  }

  .media-item {
    position: relative;
    aspect-ratio: 4/3;
    background: var(--ga-card, #13161c);
    border-radius: var(--ga-r-tile, 9px);
    overflow: hidden;
    cursor: pointer;
    transition: all 0.15s;
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
  }

  .media-item:hover {
    transform: scale(1.02);
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.20));
  }

  .media-item.selected,
  .media-item.item-selected {
    border-color: var(--ga-selection-line, #5278ff);
    box-shadow: 0 0 0 1px var(--ga-selection-line, #5278ff);
  }

  .media-item.drag-over-reorder {
    border-color: var(--ga-selection-line, #5278ff);
    box-shadow: 0 0 8px color-mix(in srgb, var(--ga-selection-line, #5278ff) 45%, transparent);
    transform: scale(0.95);
  }

  .media-item img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .tray-context-menu {
    position: fixed;
    z-index: 9000;
    min-width: 190px;
    background: var(--ga-card, #13161c);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-soft, 7px);
    padding: 4px;
    box-shadow: 0 12px 30px rgba(0, 0, 0, 0.45);
  }

  .ctx-btn {
    width: 100%;
    text-align: left;
    border: none;
    background: transparent;
    color: var(--ga-ink-0, #eef0f4);
    padding: 6px 10px;
    border-radius: var(--ga-r-hard, 3px);
    font-size: var(--ga-text-body);
    font-weight: 500;
    cursor: pointer;
  }

  .ctx-btn:hover {
    background: var(--ga-raise, #1d212a);
    color: var(--ga-ink-0, #eef0f4);
  }

  .ctx-hint {
    display: block;
    padding: 6px 10px;
    font-size: var(--ga-text-meta);
    color: var(--ga-ink-2, #5e6571);
  }

  .ctx-input-row {
    display: flex;
    gap: 4px;
    padding: 4px;
  }
  .folder-name-input {
    flex: 1;
    min-width: 0;
    height: var(--ga-control-h-sm, 22px);
    background: var(--ga-slot, #050607);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    color: var(--ga-ink-0, #eef0f4);
    padding: 0 6px;
    font-size: var(--ga-text-control);
    border-radius: var(--ga-r-hard, 3px);
    outline: none;
  }
  .folder-name-input:focus {
    border-color: var(--ga-focus, #8aa4ff);
  }
  .folder-input-ok {
    height: var(--ga-control-h-sm, 22px);
    background: var(--ga-violet, #9b87f5);
    color: var(--ga-blue-800, #0b0d11);
    border: none;
    padding: 0 10px;
    font-size: var(--ga-text-control);
    font-weight: var(--ga-weight-control);
    border-radius: var(--ga-r-soft, 7px);
    cursor: pointer;
  }

  .ctx-btn-danger:hover {
    background: color-mix(in srgb, var(--ga-rec, #ff4438) 15%, transparent) !important;
    color: var(--ga-rec, #ff4438) !important;
  }

  .ctx-sep {
    height: 1px;
    background: var(--ga-line-1, rgba(255, 255, 255, 0.07));
    margin: 4px;
  }

  .shader-icon {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--ga-violet-soft, rgba(155, 135, 245, 0.10));
    color: var(--ga-violet, #9b87f5);
  }

  .shader-icon.loading {
    background: var(--ga-card, #13161c);
    flex-direction: column;
    gap: 8px;
  }

  .loading-bar-container {
    width: 70%;
    height: 4px;
    background: var(--ga-slot, #050607);
    border-radius: 2px;
    overflow: hidden;
  }

  .loading-bar {
    height: 100%;
    background: linear-gradient(90deg, var(--ga-violet, #9b87f5), var(--ga-green, #46d18a));
    border-radius: 2px;
    transition: width 0.15s ease-out;
  }

  .loading-text {
    font-size: var(--ga-text-meta);
    color: var(--ga-ink-2, #5e6571);
  }

  .shader-placeholder-text {
    font-size: var(--ga-text-control);
    font-weight: 700;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    color: var(--ga-violet, #9b87f5);
    opacity: 0.8;
  }

  .shader-thumb {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .video-decode-slot {
    position: absolute;
    top: 4px;
    left: 4px;
    z-index: 2;
    display: flex;
  }

  .shader-load-badge {
    position: absolute;
    top: 4px;
    left: 4px;
    min-width: 18px;
    height: 18px;
    padding: 0 5px;
    border-radius: 9px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: var(--ga-text-eyebrow);
    font-weight: 700;
    letter-spacing: 0;
    color: #111;
    border: 1px solid rgba(0, 0, 0, 0.25);
    text-shadow: none;
    z-index: 6;
    pointer-events: auto;
  }

  .shader-load-badge.low {
    background: #7ee787;
  }

  .shader-load-badge.medium {
    background: #f2cc60;
  }

  .shader-load-badge.high {
    background: #ff9a5a;
  }

  .shader-load-badge.extreme {
    background: #ff6b6b;
  }

  .shader-load-badge.library {
    top: 6px;
    left: 6px;
  }

  .placeholder-thumb {
    width: 100%;
    height: 100%;
    background: var(--ga-slot, #050607);
  }

  /* Caption: a name, so the UI face rather than mono. */
  .item-name {
    position: absolute;
    bottom: 0;
    left: 0;
    right: 0;
    padding: 2px 5px;
    background: rgba(5, 6, 7, 0.82);
    color: var(--ga-ink-1, #9aa0ac);
    font-size: var(--ga-text-meta);
    font-weight: 500;
    line-height: 1.3;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .user-badge {
    display: inline-block;
    color: var(--ga-blue-300);
    font-weight: bold;
    margin-right: 3px;
    font-size: 13px;
    line-height: 0;
    vertical-align: middle;
  }

  .cloud-badge {
    display: inline-block;
    color: #c08cff;
    font-weight: bold;
    margin-right: 3px;
    font-size: 13px;
    line-height: 0;
    vertical-align: middle;
  }

  /* Action buttons container */
  .item-actions {
    position: absolute;
    top: 4px;
    right: 4px;
    display: flex;
    gap: 4px;
    opacity: 0;
    transition: opacity 0.15s;
  }

  .media-item:hover .item-actions {
    opacity: 1;
  }

  .remove-btn {
    width: 20px;
    height: 20px;
    background: rgba(7, 8, 9, 0.75);
    border: 1px solid rgba(255, 68, 56, 0.35);
    border-radius: 50%;
    color: var(--ga-rec, #ff4438);
    font-size: 13px;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .remove-btn:hover {
    background: rgba(255, 68, 56, 0.14);
  }

  .edit-btn {
    width: 20px;
    height: 20px;
    background: rgba(7, 8, 9, 0.75);
    border: 1px solid var(--ga-blue-line, var(--ga-blue-a08));
    border-radius: 50%;
    color: var(--ga-blue, #5278ff);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: all 0.15s;
  }

  .edit-btn:hover {
    background: var(--ga-blue-soft, var(--ga-blue-a28));
  }

  .loop-btn {
    width: 20px;
    height: 20px;
    background: rgba(7, 8, 9, 0.75);
    border: 1px solid var(--ga-blue-line, var(--ga-blue-a08));
    border-radius: 50%;
    color: var(--ga-blue, #5278ff);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: all 0.15s;
  }

  .loop-btn:hover:not(:disabled) {
    background: var(--ga-blue-soft, var(--ga-blue-a28));
  }

  .loop-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .loop-btn.active {
    background: var(--ga-selection-bg, #1f3170);
    color: var(--ga-selection-ink, #e0e8ff);
    box-shadow: 0 0 0 1px var(--ga-selection-line, #5278ff);
  }

  :global(.loop-options-popover) {
    position: fixed;
    z-index: 9999;
    background: var(--ga-panel, #0d0d10);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-soft, 7px);
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 220px;
    max-width: 280px;
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.7);
  }

  :global(.loop-popover-title) {
    font-size: var(--ga-text-body);
    font-weight: var(--ga-weight-title);
    color: var(--ga-ink-0, #eef0f4);
    margin-bottom: 2px;
  }

  :global(.loop-opt-row) {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  :global(.loop-opt-row label) {
    font-size: var(--ga-text-control);
    color: var(--ga-ink-1, #9aa0ac);
    white-space: nowrap;
  }

  :global(.loop-opt-row select) {
    height: var(--ga-control-h, 26px);
    background-color: var(--ga-slot, #050607);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    color: var(--ga-ink-0, #eef0f4);
    font-size: var(--ga-text-control);
    padding: 0 6px;
    border-radius: var(--ga-r-hard, 3px);
    cursor: pointer;
    flex: 1;
    min-width: 0;
  }

  :global(.loop-opt-row select:focus) {
    outline: none;
    border-color: var(--ga-focus, #8aa4ff);
  }

  :global(.loop-opt-column) {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  :global(.loop-opt-column label) {
    font-size: var(--ga-text-control);
    color: var(--ga-ink-1, #9aa0ac);
  }

  :global(.loop-opt-column textarea) {
    width: 100%;
    min-height: 58px;
    background-color: var(--ga-slot, #050607);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    color: var(--ga-ink-0, #eef0f4);
    font-size: var(--ga-text-control);
    line-height: 1.35;
    padding: 5px 6px;
    border-radius: var(--ga-r-hard, 3px);
    box-sizing: border-box;
    resize: vertical;
    font-family: inherit;
  }

  :global(.loop-opt-column textarea:focus) {
    outline: none;
    border-color: var(--ga-focus, #8aa4ff);
  }

  /* The popover's one primary action. */
  :global(.loop-create-btn) {
    height: var(--ga-control-h, 26px);
    background: var(--ga-violet, #9b87f5);
    border: none;
    color: var(--ga-blue-800, #0b0d11);
    font-size: var(--ga-text-control);
    font-weight: var(--ga-weight-control);
    padding: 0 12px;
    border-radius: var(--ga-r-soft, 7px);
    cursor: pointer;
    transition: filter 0.15s;
  }

  :global(.loop-create-btn:hover) {
    filter: brightness(1.06);
  }

  /* ==========================================
     TIMELAPSE POPOVER (fixed position, :global)
     ========================================== */
  :global(.timelapse-popover) {
    position: fixed;
    z-index: 9999;
    background: var(--ga-panel, #0d0d10);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-soft, 7px);
    padding: 12px;
    width: 220px;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.6);
  }

  :global(.timelapse-popover-title) {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: var(--ga-text-body);
    font-weight: var(--ga-weight-title);
    color: var(--ga-ink-0, #eef0f4);
    margin-bottom: 10px;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
  }

  :global(.timelapse-popover-title svg) {
    color: var(--ga-ink-2, #89857e);
  }

  :global(.timelapse-opt-row) {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 10px;
  }

  :global(.timelapse-opt-row label) {
    font-size: var(--ga-text-control);
    color: var(--ga-ink-1, #9aa0ac);
    min-width: 45px;
  }

  :global(.timelapse-opt-row select) {
    flex: 1;
    height: var(--ga-control-h, 26px);
    background-color: var(--ga-slot, #050607);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 3px);
    color: var(--ga-ink-0, #eef0f4);
    padding: 0 6px;
    font-size: var(--ga-text-control);
    cursor: pointer;
  }

  :global(.timelapse-opt-row select:focus) {
    border-color: var(--ga-focus, #8aa4ff);
    outline: none;
  }

  :global(.timelapse-interval-label) {
    font-size: var(--ga-text-meta);
    color: var(--ga-ink-2, #89857e);
    white-space: nowrap;
  }

  :global(.timelapse-frame-display) {
    display: flex;
    align-items: baseline;
    justify-content: center;
    gap: 3px;
    padding: 8px;
    background: var(--ga-slot, #050607);
    border-radius: var(--ga-r-hard, 3px);
    margin-bottom: 8px;
    font-family: var(--ga-font-mono, ui-monospace, monospace);
    font-variant-numeric: tabular-nums;
  }

  :global(.timelapse-frame-current) {
    font-size: var(--ga-text-display);
    font-weight: 700;
    color: var(--ga-ink-0, #eef0f4);
  }

  :global(.timelapse-frame-sep) {
    font-size: var(--ga-text-title);
    color: var(--ga-ink-3, #3a404a);
  }

  :global(.timelapse-frame-total) {
    font-size: var(--ga-text-title);
    color: var(--ga-ink-1, #9aa0ac);
  }

  :global(.timelapse-frame-label) {
    font-family: var(--ga-font-ui, inherit);
    font-size: var(--ga-text-meta);
    color: var(--ga-ink-2, #89857e);
    margin-left: 4px;
  }

  :global(.timelapse-progress-bar) {
    width: 100%;
    height: 3px;
    background: var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: 2px;
    overflow: hidden;
    margin-bottom: 10px;
  }

  :global(.timelapse-progress-fill) {
    height: 100%;
    background: var(--ga-selection-line, #5278ff);
    border-radius: 2px;
    transition: width 0.3s ease;
  }

  :global(.timelapse-controls) {
    display: flex;
    gap: 6px;
    margin-bottom: 6px;
  }

  :global(.timelapse-ctrl-btn) {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    height: var(--ga-control-h, 26px);
    padding: 0 8px;
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 3px);
    font-size: var(--ga-text-control);
    font-weight: var(--ga-weight-control);
    cursor: pointer;
    transition: border-color 0.15s, background 0.15s;
    background: var(--ga-card, #13161c);
    color: var(--ga-ink-0, #eef0f4);
  }

  :global(.timelapse-ctrl-btn:hover) {
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.20));
  }

  /* Pause amber and stop red carry meaning; start is a plain button. */
  :global(.timelapse-pause) {
    background: rgba(250, 204, 21, 0.15);
    color: #facc15;
    border-color: rgba(250, 204, 21, 0.4);
  }

  :global(.timelapse-pause:hover) {
    background: rgba(250, 204, 21, 0.3);
  }

  :global(.timelapse-stop) {
    background: color-mix(in srgb, var(--ga-rec, #ef4444) 15%, transparent);
    color: var(--ga-rec, #ef4444);
    border-color: color-mix(in srgb, var(--ga-rec, #ef4444) 30%, transparent);
  }

  :global(.timelapse-stop:hover) {
    background: color-mix(in srgb, var(--ga-rec, #ef4444) 30%, transparent);
  }

  :global(.timelapse-status) {
    text-align: center;
    font-size: var(--ga-text-meta);
    padding: 4px;
    border-radius: var(--ga-r-hard, 3px);
  }

  :global(.timelapse-status.running) {
    color: var(--ga-live, #4ade80);
    background: color-mix(in srgb, var(--ga-live, #4ade80) 10%, transparent);
  }

  :global(.timelapse-status.paused) {
    color: #facc15;
    background: rgba(250, 204, 21, 0.1);
  }

  /* Loop progress overlay */
  .loop-progress-overlay {
    position: absolute;
    inset: 0;
    background: rgba(0, 0, 0, 0.85);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 10;
    border-radius: inherit;
  }

  .loop-progress-content {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding: 8px;
  }

  .loop-spinner {
    color: var(--ga-ink-0, #eef0f4);
    animation: spin 1s linear infinite;
  }

  @keyframes spin {
    from { transform: rotate(0deg); }
    to { transform: rotate(360deg); }
  }

  .loop-progress-text {
    font-size: var(--ga-text-meta);
    color: var(--ga-ink-0, #eef0f4);
    text-align: center;
    max-width: 100px;
  }

  .loop-progress-bar-container {
    width: 80px;
    height: 3px;
    background: var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: 2px;
    overflow: hidden;
  }

  .loop-progress-bar {
    height: 100%;
    background: var(--ga-selection-line, #5278ff);
    border-radius: 2px;
    transition: width 0.2s ease-out;
  }

  .media-item.processing {
    border-color: var(--ga-selection-line, #5278ff);
    box-shadow: 0 0 12px color-mix(in srgb, var(--ga-selection-line, #5278ff) 40%, transparent);
  }

  /* Folders: a quiet disclosure button at the right of the grid head. */
  .folders-toggle {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex: 0 0 auto;
    height: var(--ga-control-h-sm, 22px);
    background: transparent;
    border: none;
    border-radius: var(--ga-r-hard, 3px);
    color: var(--ga-ink-1, #9aa0ac);
    font-family: inherit;
    font-size: var(--ga-text-control);
    font-weight: var(--ga-weight-control);
    letter-spacing: 0;
    text-transform: none;
    padding: 0 4px 0 6px;
    cursor: pointer;
  }
  .folders-toggle:hover { color: var(--ga-ink-0, #eef0f4); }
  .folders-toggle.open { color: var(--ga-ink-0, #eef0f4); }

  .tray-footer {
    padding: 8px 12px;
    border-top: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    background: var(--ga-panel, #0b0d11);
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
    /* Stick the action row to the bottom of the tray flex column so it
       never scrolls off the screen even when the grid is long. */
    margin-top: auto;
    flex: 0 0 auto;
    position: sticky;
    bottom: 0;
    z-index: 1;
  }

  /* Two button looks in the tray: Add files is the one primary action;
     the AI toggles and Shader Library share the secondary look (the theme
     skin styles .secondary-btn / .browse-library-btn the same way). */
  .add-btn,
  .browse-library-btn,
  .ai-generate-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    width: 100%;
    min-width: 0;
    height: var(--ga-control-h, 26px);
    padding: 0 8px;
    margin: 0;
    font-family: inherit;
    font-size: var(--ga-text-control);
    font-weight: var(--ga-weight-control);
    letter-spacing: 0;
    white-space: nowrap;
    cursor: pointer;
    box-sizing: border-box;
  }

  .add-btn {
    background: var(--ga-violet, #9b87f5);
    color: var(--ga-blue-800, #0b0d11);
    border: none;
    border-radius: var(--ga-r-soft, 7px);
    transition: filter 0.15s;
  }

  .add-btn:hover {
    filter: brightness(1.06);
  }

  .browse-library-btn,
  .ai-generate-btn {
    background: var(--ga-card, #13161c);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 3px);
    color: var(--ga-ink-1, #9aa0ac);
    transition: border-color 0.15s, color 0.15s;
  }

  .browse-library-btn:hover,
  .ai-generate-btn:hover {
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.20));
    color: var(--ga-ink-0, #eef0f4);
  }

  /* The open generator reads as selected. The skin paints every state of
     .secondary-btn with !important, so the pressed state has to as well. */
  .ai-generator-section .ai-generate-btn.active {
    background: var(--ga-selection-bg, #1f3170) !important;
    border-color: var(--ga-selection-line, #5278ff) !important;
    color: var(--ga-selection-ink, #e0e8ff) !important;
  }

  /* AI Generator Section */
  .ai-generator-section {
    padding: 8px 12px;
    border-bottom: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07));
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }

  .ai-generator-container {
    border-bottom: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    max-height: 500px;
    overflow-y: auto;
  }

  /* JS Filter Row */
  .js-filter-row {
    display: flex;
    gap: 4px;
    padding: 6px 12px;
    background: var(--ga-panel, #0d0d10);
    border-bottom: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
  }

  .js-filter-btn {
    flex: 1;
    height: var(--ga-control-h-sm, 22px);
    padding: 0 8px;
    background: var(--ga-card, #111114);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 3px);
    color: var(--ga-ink-1, #9aa0ac);
    font-size: var(--ga-text-control);
    font-weight: var(--ga-weight-control);
    cursor: pointer;
    transition: border-color 0.15s, color 0.15s;
  }

  .js-filter-btn:hover {
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.20));
    color: var(--ga-ink-0, #eef0f4);
  }

  .js-filter-btn.unavailable { opacity: 0.4; cursor: not-allowed; }
  .engine-note { margin: 12px; color: var(--ga-ink-2, #8a8f98); font-size: 12px; }

  .js-filter-btn.active {
    background: var(--ga-selection-bg, #1f3170);
    border-color: var(--ga-selection-line, #5278ff);
    color: var(--ga-selection-ink, #e0e8ff);
  }

  .js-import-row {
    padding: 8px 12px;
    background: var(--ga-panel, #0d0d10);
    border-bottom: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
  }

  .js-import-btn {
    width: 100%;
    height: 30px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    background: transparent;
    border: 1px dashed var(--ga-line-3, rgba(255, 255, 255, 0.2));
    border-radius: var(--ga-r-hard, 3px);
    color: var(--ga-ink-1, #9aa0ac);
    font-size: 12px;
    cursor: pointer;
    transition: all 0.15s;
  }

  .js-import-btn:hover {
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.20));
    color: var(--ga-ink-0, #eef0f4);
  }

  .p5-import-container {
    max-height: 640px;
  }

  /* JS Animation Items: three.js yellow and p5 pink mark the engine. */
  .media-item.js-item {
    border: 2px solid transparent;
  }

  .media-item.js-item.threejs {
    border-color: #f0db4f33;
  }

  .media-item.js-item.p5js {
    border-color: #ed225d33;
  }

  .media-item.js-item:hover.threejs {
    border-color: #f0db4f;
  }

  .media-item.js-item:hover.p5js {
    border-color: #ed225d;
  }

  .js-icon {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    position: relative;
  }

  .js-icon.threejs {
    color: #f0db4f;
    background: linear-gradient(135deg, #2d2d1a, #1a1a0d);
  }

  .js-icon.p5js {
    color: #ed225d;
    background: linear-gradient(135deg, #2d1a22, #1a0d11);
  }

  .ai-badge {
    position: absolute;
    top: 4px;
    right: 4px;
    background: var(--ga-violet, #9b87f5);
    color: var(--ga-blue-800, #0b0d11);
    font-size: var(--ga-text-micro);
    font-weight: 700;
    padding: 2px 4px;
    border-radius: var(--ga-r-hard, 3px);
  }

  .js-type-badge {
    position: absolute;
    bottom: 20px;
    left: 4px;
    background: rgba(0, 0, 0, 0.7);
    color: var(--ga-ink-1, #9aa0ac);
    font-size: var(--ga-text-micro);
    font-weight: 700;
    padding: 2px 4px;
    border-radius: var(--ga-r-hard, 3px);
  }

  /* Library Grid Styles (Saved tab) */
  .library-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
    gap: 8px;
    padding: 0 0 8px;
  }

  .library-item {
    background: var(--ga-card, #161618);
    border-radius: var(--ga-r-tile, 7px);
    overflow: hidden;
    display: flex;
    flex-direction: column;
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    transition: border-color 0.15s;
  }

  .library-item:hover {
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.20));
  }

  .library-item-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 4px 8px;
    background: var(--ga-slot, #0d0d10);
    font-size: var(--ga-text-meta);
  }

  /* Type code (ISF, 3JS, P5, VID) as a legend. */
  .library-type-badge {
    font-size: var(--ga-text-eyebrow);
    font-weight: 700;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    color: var(--ga-ink-1, #9aa0ac);
  }

  .library-date {
    color: var(--ga-ink-2, #89857e);
  }

  .library-thumb {
    width: 100%;
    height: 70px;
    object-fit: cover;
  }

  .library-preview {
    position: relative;
    width: 100%;
    height: 70px;
  }

  .library-icon {
    width: 100%;
    height: 70px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--ga-slot, #0d0d10);
    color: var(--ga-ink-3, #3a404a);
  }

  .library-name {
    padding: 6px 8px 2px;
    font-size: var(--ga-text-control);
    font-weight: var(--ga-weight-control);
    color: var(--ga-ink-0, #eef0f4);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .library-desc {
    padding: 0 8px 6px;
    font-size: var(--ga-text-meta);
    color: var(--ga-ink-2, #89857e);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    flex: 1;
  }

  .library-actions {
    display: flex;
    gap: 4px;
    padding: 6px 8px;
    border-top: 1px solid var(--ga-line-1, rgba(255, 255, 255, 0.07));
  }

  .library-load-btn {
    flex: 1;
    height: var(--ga-control-h-sm, 22px);
    padding: 0 10px;
    background: var(--ga-violet, #9b87f5);
    border: none;
    border-radius: var(--ga-r-soft, 7px);
    color: var(--ga-blue-800, #0b0d11);
    font-size: var(--ga-text-control);
    font-weight: var(--ga-weight-control);
    cursor: pointer;
    transition: filter 0.15s;
  }

  .library-load-btn:hover {
    filter: brightness(1.06);
  }

  .library-delete-btn {
    height: var(--ga-control-h-sm, 22px);
    padding: 0 7px;
    background: var(--ga-card, #13161c);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 3px);
    color: var(--ga-ink-1, #9aa0ac);
    cursor: pointer;
    transition: color 0.15s, border-color 0.15s, background 0.15s;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .library-delete-btn:hover {
    background: color-mix(in srgb, var(--ga-rec, #ff4438) 12%, transparent);
    border-color: color-mix(in srgb, var(--ga-rec, #ff4438) 45%, transparent);
    color: var(--ga-rec, #ff4438);
  }

  .library-section-label {
    font-size: var(--ga-text-eyebrow);
    font-weight: 700;
    color: var(--ga-ink-2, #89857e);
    padding: 2px 0 6px;
    text-transform: uppercase;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
  }

  /* Playback mode controls removed — camera icon moved to item-actions */

  /* ==========================================
     PLUGINS TAB
     ========================================== */

  .plugins-panel {
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .plugins-header {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
  }

  .plugins-title {
    flex: 0 0 auto;
    font-size: var(--ga-text-eyebrow);
    font-weight: 700;
    color: var(--ga-ink-2, #89857e);
    text-transform: uppercase;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
  }

  .plugins-hint {
    min-width: 0;
    font-size: var(--ga-text-meta);
    color: var(--ga-ink-2, #89857e);
    text-align: right;
  }

  .plugins-grid {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  /* A paid add-on that is locked here: Try / Buy instead of Add. */
  .plugin-card.locked { cursor: default; box-sizing: border-box; }
  .plugin-card.locked .plugin-preview { opacity: 0.6; }

  /* Plugin card: a plain card in the panel's own surfaces. */
  .plugin-card {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px;
    background: var(--ga-card, #13161c);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 3px);
    color: var(--ga-ink-1, #9aa0ac);
    transition: border-color 0.15s, background 0.15s;
    cursor: pointer;
    text-align: left;
    width: 100%;
  }

  .plugin-card:hover:not(:disabled) {
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.20));
    background: var(--ga-sub, var(--ga-card, #13161c));
    color: var(--ga-ink-0, #eef0f4);
  }

  .plugin-card:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .plugin-preview {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 40px;
    height: 40px;
    border-radius: var(--ga-r-hard, 3px);
    background: var(--ga-slot, #050507);
    border: 1px solid var(--ga-line-1, rgba(255, 255, 255, 0.07));
    flex-shrink: 0;
  }

  .plugin-info {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }

  .plugin-name {
    font-size: var(--ga-text-body);
    font-weight: var(--ga-weight-control);
    color: var(--ga-ink-0, #eef0f4);
  }

  .plugin-desc {
    font-size: var(--ga-text-meta);
    color: var(--ga-ink-2, #89857e);
    line-height: 1.35;
  }

  /* Tier as a faceplate legend. */
  .plugin-tier {
    margin-top: 2px;
    font-size: var(--ga-text-micro);
    font-weight: 700;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    text-transform: uppercase;
    color: var(--ga-ink-2, #89857e);
  }

  .plugins-hint-footer {
    font-size: var(--ga-text-meta);
    color: var(--ga-ink-2, #89857e);
    text-align: center;
    padding: 8px;
  }

  .spin {
    animation: spin 1s linear infinite;
  }

  /* ==========================================
     SOURCES TAB
     ========================================== */

  .sources-panel {
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .sources-add-row {
    display: flex;
    gap: 6px;
  }

  .source-add-btn {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    padding: 8px 4px 6px;
    background: var(--ga-card, #0d0d10);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 3px);
    color: var(--ga-ink-1, #9aa0ac);
    font-size: var(--ga-text-control);
    font-weight: var(--ga-weight-control);
    white-space: nowrap;
    cursor: pointer;
    transition: border-color 0.15s, color 0.15s;
  }

  .source-add-btn:hover:not(:disabled) {
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.20));
    color: var(--ga-ink-0, #eef0f4);
  }

  .source-add-btn:disabled {
    cursor: not-allowed;
    opacity: 0.42;
  }

  /* Spout / NDI pickers open below the row; the open one reads as selected. */
  .source-add-btn.active {
    background: var(--ga-selection-bg, #1f3170);
    border-color: var(--ga-selection-line, #5278ff);
    color: var(--ga-selection-ink, #e0e8ff);
  }

  .spout-picker {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px;
    background: var(--ga-card, #0d0d10);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 3px);
  }

  .spout-sender-list {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .spout-sender-btn {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: var(--ga-control-h, 26px);
    padding: 0 10px;
    background: var(--ga-slot, #050607);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 3px);
    color: var(--ga-ink-0, #eef0f4);
    font-size: var(--ga-text-control);
    cursor: pointer;
    transition: border-color 0.15s;
    text-align: left;
  }

  .spout-sender-btn:hover {
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.20));
  }

  .spout-no-senders {
    padding: 8px;
    text-align: center;
    color: var(--ga-ink-1, #9aa0ac);
  }

  .spout-no-senders p {
    margin: 0 0 4px 0;
    font-size: var(--ga-text-control);
  }

  .spout-no-senders .hint {
    color: var(--ga-ink-2, #89857e);
    font-size: var(--ga-text-meta);
  }

  .spout-refresh-btn {
    margin-top: 6px;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: var(--ga-control-h, 26px);
    padding: 0 10px;
    background: var(--ga-card, #13161c);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 3px);
    color: var(--ga-ink-1, #9aa0ac);
    font-size: var(--ga-text-control);
    font-weight: var(--ga-weight-control);
    cursor: pointer;
    transition: border-color 0.15s, color 0.15s;
  }

  .spout-refresh-btn:hover {
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.20));
    color: var(--ga-ink-0, #eef0f4);
  }

  .spout-refresh-btn:disabled {
    opacity: 0.55;
    cursor: progress;
  }

  .webcam-picker {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .picker-label {
    font-size: var(--ga-text-eyebrow);
    font-weight: 700;
    color: var(--ga-ink-2, #89857e);
    text-transform: uppercase;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
  }

  .device-select {
    height: var(--ga-control-h, 26px);
    background: var(--ga-slot, #0d0d10);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 3px);
    color: var(--ga-ink-0, #eef0f4);
    padding: 0 8px;
    font-size: var(--ga-text-control);
  }

  .sources-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .source-card {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px;
    background: var(--ga-card, #0d0d10);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 3px);
    transition: border-color 0.2s;
  }

  .source-card.live {
    border-color: color-mix(in srgb, var(--ga-live, #22c55e) 30%, transparent);
  }

  .source-card.connecting {
    border-color: #f5920040;
  }

  .source-preview {
    position: relative;
    width: 56px;
    height: 36px;
    border-radius: var(--ga-r-hard, 3px);
    overflow: hidden;
    background: var(--ga-slot, #111);
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .source-video-preview {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .source-video-preview.mirrored {
    transform: scaleX(-1);
  }

  .source-icon {
    color: var(--ga-ink-3, #555);
  }

  .source-info {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .source-name {
    font-size: var(--ga-text-control);
    font-weight: var(--ga-weight-control);
    color: var(--ga-ink-0, #eef0f4);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .source-status {
    display: flex;
    align-items: center;
    gap: 4px;
    font-size: var(--ga-text-meta);
    color: var(--ga-ink-2, #89857e);
  }

  .status-dot {
    display: inline-block;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--ga-ink-3, #555);
  }

  .status-dot.live {
    background: var(--ga-live, #22c55e);
    box-shadow: 0 0 6px color-mix(in srgb, var(--ga-live, #22c55e) 50%, transparent);
  }

  .status-dot.connecting {
    background: #f59e0b;
    animation: pulse-dot 1.2s infinite;
  }

  .status-dot.ready {
    background: var(--ga-ink-2, #89857e);
  }

  .status-dot.error {
    background: var(--ga-danger, #ef4444);
  }

  @keyframes pulse-dot {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.3; }
  }

  .source-actions {
    display: flex;
    gap: 4px;
    flex-shrink: 0;
  }

  .source-apply-btn,
  .source-stop-btn {
    width: var(--ga-control-h, 26px);
    height: var(--ga-control-h, 26px);
    border-radius: var(--ga-r-hard, 3px);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    background: var(--ga-card, #161618);
    color: var(--ga-ink-1, #9aa0ac);
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: border-color 0.15s, color 0.15s, background 0.15s;
  }

  .source-apply-btn:hover {
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.20));
    color: var(--ga-ink-0, #eef0f4);
  }

  .source-stop-btn:hover {
    border-color: color-mix(in srgb, var(--ga-rec, #ff4438) 45%, transparent);
    color: var(--ga-rec, #ff4438);
    background: color-mix(in srgb, var(--ga-rec, #ff4438) 12%, transparent);
  }

  /* ── Capture chooser modal ─────────────────────────────────────── */

  .capture-picker-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.78);
    z-index: 9999;
    display: flex;
    align-items: center;
    justify-content: center;
    backdrop-filter: blur(4px);
  }

  .capture-picker-modal {
    background: var(--ga-panel, #141418);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-soft, 7px);
    width: 92vw;
    max-width: 1100px;
    height: 80vh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.5);
    color: var(--ga-ink-0, #e8e8ea);
  }

  .cpm-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 16px;
    border-bottom: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
  }

  .cpm-title {
    font-size: var(--ga-text-heading);
    font-weight: var(--ga-weight-title);
  }

  .cpm-close {
    background: transparent;
    color: var(--ga-ink-1, #9aa0ac);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 3px);
    width: var(--ga-control-h, 26px);
    height: var(--ga-control-h, 26px);
    font-size: var(--ga-text-heading);
    line-height: 1;
    cursor: pointer;
  }

  .cpm-close:hover {
    color: var(--ga-ink-0, #eef0f4);
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.20));
  }

  .cpm-loading,
  .cpm-empty {
    padding: 40px;
    text-align: center;
    color: var(--ga-ink-2, #89857e);
    font-size: var(--ga-text-body);
  }

  .cpm-section-title {
    padding: 16px 16px 6px;
    font-size: var(--ga-text-eyebrow);
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    color: var(--ga-ink-2, #89857e);
  }

  .cpm-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
    gap: 12px;
    padding: 6px 16px 16px;
    overflow-y: auto;
  }

  .capture-picker-modal > .cpm-grid:last-child {
    flex: 1 1 auto;       /* the last grid scrolls; earlier sections are static */
  }

  .cpm-card {
    background: var(--ga-card, #1c1c22);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-tile, 7px);
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    cursor: pointer;
    text-align: left;
    color: inherit;
    transition: border-color 120ms, background 120ms;
  }

  .cpm-card:hover {
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.20));
    background: var(--ga-sub, var(--ga-card, #1c1c22));
  }

  .cpm-thumb {
    width: 100%;
    aspect-ratio: 16 / 9;
    object-fit: cover;
    background: var(--ga-slot, #0a0a0c);
    border-radius: var(--ga-r-hard, 3px);
    display: block;
  }

  .cpm-thumb-empty {
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--ga-ink-2, #89857e);
    font-size: var(--ga-text-meta);
  }

  .cpm-name-row {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .cpm-app-icon {
    width: 16px;
    height: 16px;
    flex: 0 0 16px;
    object-fit: contain;
  }

  .cpm-name {
    font-size: var(--ga-text-body);
    color: var(--ga-ink-0, #eef0f4);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    flex: 1 1 auto;
    min-width: 0;
  }

  .midi-tray-nav {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    padding: 6px 8px;
    border-bottom: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
  }
  .midi-tray-nav button {
    flex: 1 1 auto;
    height: var(--ga-control-h-sm, 22px);
    font-size: var(--ga-text-meta);
    font-weight: var(--ga-weight-control);
    padding: 0 6px;
    border-radius: var(--ga-r-hard, 3px);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    background: var(--ga-card, #13161c);
    color: var(--ga-ink-1, #9aa0ac);
    cursor: pointer;
  }
  .media-item.midi-cursor,
  .plugin-card.midi-cursor,
  .source-card.midi-cursor {
    outline: 2px solid var(--ga-green, #4ade80);
    outline-offset: 1px;
  }
  .source-rec-btn {
    position: absolute;
    top: 4px;
    right: 4px;
    z-index: 2;
    font-size: var(--ga-text-eyebrow);
    line-height: 1;
    padding: 3px 6px;
    border-radius: 10px;
    border: 1px solid color-mix(in srgb, var(--ga-rec, #ff5a5a) 60%, transparent);
    background: rgba(0, 0, 0, 0.6);
    color: var(--ga-rec, #ff5a5a);
    cursor: pointer;
  }
  .source-rec-btn.active {
    background: var(--ga-rec, #e11d48);
    color: #fff;
    animation: source-rec-pulse 1s ease-in-out infinite;
  }
  .source-card.recording { box-shadow: 0 0 0 1px var(--ga-rec, #e11d48) inset; }
  @keyframes source-rec-pulse { 50% { opacity: 0.6; } }
  .not-reviewed-badge {
    font-size: var(--ga-text-small, 11px);
    padding: 1px 6px;
    border-radius: var(--ga-r-hard, 5px);
    border: 1px solid #f59e0b;
    color: #f5c46b;
    white-space: nowrap;
  }
</style>
