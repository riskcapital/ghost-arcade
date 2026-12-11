import type { ParamAudio } from '../../../mobile/studio/paramAudio';
import type { PaintDoc } from '../../../mobile/studio/pro/paint/paintDoc';
import type { LiveStroke } from '../../../mobile/studio/pro/paint/brushRenderer';
/**
 * What the iPad pro workspace receives from the studio (MobileStudio.svelte), which keeps owning the
 * set, the engine, undo and saving. The workspace only arranges the screen and calls these, so a
 * change made in it is the same change the phone layout makes.
 */
import type { Clip, Layer, Show, Surface } from '../../../mobile/studio/model';
import type { SurfacePattern } from '../../../mobile/studio/compositor';
import type { SurfaceChoice, SurfaceClipPlan } from '../../../mobile/studio/surfaceClips';
import type { OutputStatus } from '../../../mobile/studio/externalOutput';
import type { AudioSourceKind, NativeAudioHandle, NativeAudioStatus, PlayerAction } from '../../../mobile/nativeAudio';
import type { MobileShader } from '../../../mobile/standaloneShaderList';
import type { NewSurfaceKind } from '../../../mobile/studio/mapping/surfaceKinds';
import type { PathPoint } from '../../../mobile/studio/mapping/pathGeometry';
import type { FluxState } from '../../../mobile/studio/flux';
import type { CrossfadeSettings } from '../../../mobile/studio/crossfade';
import type { DeviceTier } from '../../../mobile/studio/qualityGovernor';
import type { ISFInput } from '../../../isf/parser';
import type { EffectChain } from '../../../mobile/studio/model';

/** Where an effect chain lives: the composition (the output), a deck layer, or a clip. */
export type ChainTarget = { kind: 'comp' } | { kind: 'layer'; row: number } | { kind: 'clip'; clipId: string };

export type MaskTool = 'edit' | 'polygon' | 'freehand';
/** A group of the Map inspector, to jump to. */
export type InspectorGroup = 'shape' | 'content' | 'visual' | 'effects' | 'looks' | 'mask' | 'arrange';
export type Slot = { row: number; column: number };

export type ProState = {
  show: Show;
  selectedSurface: number;
  selectedPoint: number;
  mapSelection: number[];
  mapMulti: boolean;
  mapSolo: boolean;
  mapPatterns: Record<string, SurfacePattern>;
  mapIdentify: boolean;
  mapMask: number;
  mapMaskPoint: number;
  mapMaskTool: MaskTool;
  mapTapped: number;
  mapDraw: boolean;
  mappingGrid: boolean;
  mappingSnap: boolean;
  testGrid: boolean;
  mapBasis: { width: number; height: number };
  dropSurface: number | null;
  selectedLayer: number;
  pending: Record<number, { clip: Clip; at: number }>;
  loading: boolean[];
  canUndo: boolean;
  canRedo: boolean;
  outputStatus: OutputStatus;
  fps: number;
  detail: number;
  blackout: boolean;
  frozen: boolean;
  audioSource: AudioSourceKind;
  audioSources: { id: AudioSourceKind; label: string }[];
  micBusy: boolean;
  audioLevel: number;
  /** The tempo heard in the music (0 when none yet). */
  audioBpm: number;
  /** Offer the guided tour (first launch of Ghost Arcade Pro, until it is taken or skipped). */
  tourOffer: boolean;
  autoOn: boolean;
  autoPaused: boolean;
  /** Autopilot has something to change (clips or parameters). */
  autoReady: boolean;
  /** The audio player's tracks and transport, when the source is Player. */
  audioPlayer: NativeAudioStatus | null;
  beat: number;
  surfacePlan: SurfaceClipPlan;
  capNotice: string;
  tier: DeviceTier;
  /** The chip, when the device says which (Ghost Arcade Pro: "A12X"). */
  chip: string;
  libraryShaders: MobileShader[];
  stageShown: string;
  visualsDown: boolean;
  visualsRestarting: boolean;
  canvasGeneration: number;
  error: string;
  notice: string;
  noticeLabel: string;
  fluxPerform: boolean;
  flux: FluxState;
  pickerOpen: boolean;
  pickerTarget: string;
  depth: boolean;
  depthReason: string;
  /** The picture alone, full screen (Output settings → Full-screen preview). */
  clean: boolean;
  /** The selected deck layer's shader inputs. */
  layerParams: ISFInput[];
  videoPosition: number;
  videoDuration: number;
  ghostMovement: number | undefined;
  /** The selected surface's own clip's shader inputs (empty until it has loaded). */
  surfaceParams: ISFInput[];
};

export type ProActions = {
  /** Open a set made outside the set list (a desktop show's map). False when there is no room. */
  openSet: (set: Show) => Promise<boolean>;
  /** A show clip's video kept at the timeline's media time; its length, or null. */
  syncShowMedia: (clipId: string, seconds: number, playing: boolean) => number | null;
  /** Load clips a show starts soon, unseen (preload). */
  preloadShowClips: (clipIds: string[]) => void;
  /** A show clip's live shader parameters (null clears them). */
  showClipParams: (clipId: string, params: Record<string, number | boolean | number[]> | null) => void;
  /** The show's soundtrack as what the visuals hear (null: Audio response's own source). */
  listenToShow: (handle: NativeAudioHandle | null) => void;
  /** A Paint studio painting onto the selected surface (its clip made or refreshed). */
  usePainting: (doc: { id: string; name: string }) => void;
  /** The show's stage lines: which painting, shown or not, how strong; null removes them. */
  setLines: (lines: { paintingId: string; visible: boolean; opacity: number } | null) => void;
  /** A painting was saved in the Paint studio: whatever shows it reads it again. */
  paintingSaved: (id: string) => void;
  /** Which part of the studio is in front, for the engine's editor-only views. */
  setView: (view: 'map' | 'play' | 'library') => void;
  selectSurface: (index: number, point?: number, selection?: number[]) => void;
  mapChange: (next: Surface[]) => void;
  mapBegin: () => void;
  mapCanvasBegin: (what?: 'point' | 'move') => void;
  /** One finished mapping edit: a single undo step. */
  mapApply: (next: Surface[], point?: number) => void;
  persist: () => void;
  checkpoint: () => void;
  mapMaskSet: (mask: number, point: number, tool: MaskTool) => void;
  setTapped: (count: number) => void;
  /** Patch the selected surface (take a checkpoint first for an undo step). */
  patchSurface: (patch: Partial<Surface>) => void;
  assignSurface: (index: number, choice: SurfaceChoice) => void;
  /** A saved painting joins the set's clips (as `painting-<id>`), ready to go on a surface. */
  addPainting: (paintingId: string) => void;
  /** Play's Draw with no painting playing: a new live painting goes in the selected row and plays. */
  drawLiveNew: () => Promise<void>;
  /** The guided tour was finished or skipped: the welcome card does not come back. */
  finishTour: () => void;
  /** The capture toolkit: LiDAR auto-map, the 3D scanner, cameras. */
  openTools: () => void;
  /** The interactive 3D studio. */
  openInteractive: () => void;
  /** Autopilot on or off (it pauses itself when a clip is launched by hand). */
  toggleAuto: () => void;
  addSurface: (kind: NewSurfaceKind) => void;
  drawnSurface: (path: PathPoint[]) => void;
  setDraw: (on: boolean) => void;
  setMulti: (on: boolean) => void;
  setSolo: (on: boolean) => void;
  setPattern: (surfaceId: string, pattern: SurfacePattern | null) => void;
  setGrid: (on: boolean) => void;
  setSnap: (on: boolean) => void;
  toggleTestGrid: () => void;
  setIdentify: (on: boolean) => void;
  setMapping: (on: boolean) => void;
  setDrop: (index: number | null) => void;
  undo: () => void;
  redo: () => void;
  hold: () => void;
  blackout: () => void;
  openOutput: (setup: boolean) => void;
  openSettings: () => void;
  openTemplates: () => void;
  saveCopy: () => void;
  flash: (message: string) => void;
  dismissError: () => void;
  runNotice: () => void;
  restartVisuals: () => void;
  programCanvas: () => HTMLCanvasElement | null;
  onRecorded: (moment: 'recording-saved' | 'recording-shared') => void;
  changeLayer: (row: number) => void;
  launchClip: (row: number, clip: Clip) => void;
  tapClip: (row: number, clip: Clip) => void;
  stopRow: (row: number) => void;
  removeSlot: (row: number, column: number) => void;
  moveSlot: (from: Slot, to: Slot) => void;
  arrange: () => void;
  openPicker: (slot: Slot | null) => void;
  closePicker: () => void;
  pickerVisual: (id: string) => void;
  pickerClip: (clip: Clip) => void;
  /** A painting from this device on the deck (Paintings tab). */
  pickerPainting: (id: string) => void;
  /** A new empty painting at the output size, on the deck, ready to draw on live. */
  pickerNewPainting: () => void;
  /** Play's Draw: the stroke being drawn over the program, into this painting (null when it ends). */
  paintLive: (paintingId: string, live: LiveStroke | null) => void;
  /** Play's Draw: the painting with a live stroke kept or undone (already saving). */
  paintDoc: (doc: PaintDoc) => void;
  pickerImport: (kind: 'video' | 'photo' | 'any') => void;
  pickerCamera: (facing: 'user' | 'environment') => void;
  pickerDepth: () => void;
  pickerRemove: (clip: Clip) => void;
  setDual: (on: boolean) => void;
  setCrossfade: (value: number) => void;
  setCrossfadeSettings: (value: CrossfadeSettings) => void;
  setMaster: (value: number) => void;
  patchLayerAt: (row: number, patch: Partial<Layer>) => void;
  prepareBlends: () => void;
  selectBlock: (id: string) => void;
  newBlock: () => void;
  renameBlock: (id: string, name: string) => void;
  copyBlock: (id: string) => void;
  deleteBlock: (id: string) => void;
  moveBlock: (from: number, to: number) => void;
  lift: () => void;
  setBpm: (bpm: number) => void;
  tap: () => void;
  toggleQuantize: () => void;
  chooseAudio: (source: AudioSourceKind) => void;
  /** The tempo popover opened or closed: keeps the meter, player and music tempo fresh while open. */
  watchTempo: (open: boolean) => void;
  /** Paint is open full screen over the workspace: the program behind it can rest while no projector shows it. */
  paintCovers: (on: boolean) => void;
  playerCommand: (action: PlayerAction, options?: { id?: string; position?: number; loop?: boolean }) => void;
  addAudioTracks: () => void;
  removeAudioTrack: (id: string) => void;
  scramble: () => void;
  setFluxPerform: (on: boolean) => void;
  setFlux: (value: FluxState) => void;
  exitClean: () => void;
  /** A parameter of the selected deck layer's clip (remembered as that clip's look). */
  setParam: (name: string, value: number | boolean | number[]) => void;
  /** A parameter of the selected layer follows the music, or stops (null). One undo step. */
  setParamAudio: (name: string, binding: ParamAudio | null) => void;
  resetLook: () => void;
  variation: () => void;
  ghostMove: (direction: number) => void;
  seek: (time: number) => void;
  chainOf: (target: ChainTarget) => EffectChain;
  setChain: (target: ChainTarget, effects: EffectChain) => void;
  addEffect: (target: ChainTarget, type: string) => void;
  /** The look (shader parameters) of a clip, as a surface plays it. */
  setClipParams: (clipId: string, values: Record<string, number | boolean | number[]>) => void;
  /** "Same on all": this surface clip's values on every other surface showing the same visual; returns how many took them. */
  sameOnAllSurfaces: (clipId: string) => number;
};
