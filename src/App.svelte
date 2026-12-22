<script lang="ts">
  import { getRawElectronApi } from '$lib/bridge';
  import { mappingLoupeEnabled } from './lib/stores/mappingLoupe';
  import { mobileConnectionUrl, mobileControlAppLink, IPHONE_APP_STORE_URL } from './lib/remote/mobileConnectionUrl';
  import { onMount, onDestroy } from 'svelte';
  import { get } from 'svelte/store';
  import { sanitizeRemoteMask, sanitizeRemoteTangents } from './lib/sync/remoteMapEdits';
  import { DESKTOP_LINK_CAPABILITIES, remoteBrush, remoteStroke, remoteStrokeBatch, remoteStrokeId, sanitizeRemotePlayback, sanitizeRemotePoints, type RemotePoint } from './lib/sync/remoteLightPainting';
  import Canvas from './lib/components/Canvas.svelte';
  import { projectionSimHistoryVersion } from './lib/projectionSim/store';
  import { startProjectionSimSceneSync } from './lib/projectionSim/sceneSync';
  import WebGPUCanvas from './lib/components/WebGPUCanvas.svelte';
  import AudioInputPicker from './lib/components/AudioInputPicker.svelte';
  import ClipAudioMasterControl from './lib/components/ClipAudioMasterControl.svelte';
  import AudioMeterPanel from './lib/components/AudioMeterPanel.svelte';
  import TempoMenu from './lib/components/TempoMenu.svelte';
  // The guided tour and starter templates are offered from the welcome
  // screen and the "?" overlay, never opened by themselves: an earlier tour
  // that popped up on first launch got in the way of experienced users.
  import GuidedTour from './lib/components/GuidedTour.svelte';
  import TemplatePicker from './lib/components/TemplatePicker.svelte';
  import { onboarding } from './lib/stores/onboarding';
  import { startAutoMapHost } from './lib/projectionSim/autoMap';
  import WarpHandles from './lib/components/WarpHandles.svelte';
  import MeshWarpHandles from './lib/components/MeshWarpHandles.svelte';
  import { domeView } from './lib/stores/domeView';
  import { isPlacedOnDome } from './lib/output/domeMath';
  import Object3DTransformGizmo from './lib/components/Object3DTransformGizmo.svelte';
  import CustomShapeHandles from './lib/components/CustomShapeHandles.svelte';
  // LayerPanel now mounts via LeftSidebar (which swaps it for
  // ScreenPanel when the user is on the Screens tab).
  import LeftSidebar from './lib/components/LeftSidebar.svelte';
  import LinesPanel from './lib/components/LinesPanel.svelte';
  import SVGSourceTray from './lib/components/SVGSourceTray.svelte';
  import LightPaintingPanel from './lib/components/LightPaintingPanel.svelte';
  import AdvLightPaintingPanel from './lib/components/AdvLightPaintingPanel.svelte';
  import TextPanel from './lib/components/TextPanel.svelte';
  import SplatPanel from './lib/components/SplatPanel.svelte';
  import MapBlocksPanel from './lib/components/MapBlocksPanel.svelte';
  import { activeBlock } from './lib/show/tracks/showBlockEdit';
  import Model3DPanel from './lib/components/Model3DPanel.svelte';
  import PixelFXPanel from './lib/components/PixelFXPanel.svelte';
  import GPULayerPanel from './lib/components/GPULayerPanel.svelte';
  import ApparitionLayerPanel from './lib/apparition/ApparitionLayerPanel.svelte';
  import { openSpecterCreator, studioTarget } from './lib/apparition/actions';
  import MediaTray from './lib/components/MediaTray.svelte';
  import Stage3DDesigner from './lib/components/stage3d/Stage3DDesigner.svelte';
  import PluginLayerPanel from './lib/components/PluginLayerPanel.svelte';
  import { preloadShaders } from './lib/shaderPreload';

  // Kick off shader preloading immediately — don't wait for MediaTray to mount
  preloadShaders();
  import MobileApp from './lib/components/MobileApp.svelte';
  import OutputWindow from './lib/components/OutputWindow.svelte';
  import { getOutputSharedTexturePresenterStats } from './lib/sync/outputSharedTexturePresenter';
  import { broadcastCursorClear, broadcastCursorPosition, broadcastFrozenState } from './lib/sync/stateBroadcast';
  import { createFrameCoalescer } from './lib/utils/frameCoalescer';
  // Real "is a projector window attached" state, independent of the local
  // outputIsOpen intent flag (which resets to false on editor reload while
  // the output BrowserWindow lives on). Used to stop the Output/Fullscreen
  // buttons from re-opening the same named window — a re-`window.open`
  // reloads it and forces a full re-handshake (pump restart storm).
  const isOutputAttached = () => {
    try { return getOutputSharedTexturePresenterStats().targetAttached; }
    catch { return false; }
  };
  import PerformWorkspace from './lib/workspaces/PerformWorkspace.svelte';
  import MapWorkspace from './lib/workspaces/MapWorkspace.svelte';
  import ApparitionLoaderOverlay from './lib/components/ApparitionLoaderOverlay.svelte';
  import StudioWorkspace from './lib/workspaces/StudioWorkspace.svelte';
  import TimelineWorkspace from './lib/workspaces/TimelineWorkspace.svelte';
  import WorkspaceSwitch from './lib/components/WorkspaceSwitch.svelte';
  import HardwareDock from './lib/workspaces/HardwareDock.svelte';
  import BottomDrawerSlot from './lib/workspaces/BottomDrawerSlot.svelte';
  import { workspaceView } from './lib/stores/workspaceView';
  import { phoneLinked as phoneLinkedStore } from './lib/stores/phoneLink';
  import VJStageEditPanel from './lib/components/VJStageEditPanel.svelte';
  import VJStageInspector from './lib/components/VJStageInspector.svelte';
  import StageEditorHeader from './lib/components/StageEditorHeader.svelte';
  import { stageScreenGuidePath } from './lib/utils/stageScreenGuide';
  import { vjStageEdit } from './lib/stores/vjStageEdit';
  import ProjectionSimulatorPanel from './lib/components/ProjectionSimulatorPanel.svelte';
  import OfflineRenderModal from './lib/components/OfflineRenderModal.svelte';
  import { perfectLoopRequest } from './lib/recording/perfectLoop';
  import VideoConverterModal from './lib/components/VideoConverterModal.svelte';
  import ProjectMediaModal from './lib/components/ProjectMediaModal.svelte';
  import ProjectPackageModal from './lib/components/ProjectPackageModal.svelte';
  import IpadExportModal from './lib/components/IpadExportModal.svelte';
  import { workspace } from './lib/stores/workspace';
  import PresetTray from './lib/components/PresetTray.svelte';
  import { trayShortcut } from './lib/workspaces/trayShortcuts';
  import StudioTabs from './lib/workspaces/StudioTabs.svelte';
  import { timelineRowTray } from './lib/components/show/timeline/rowSelect';
  import DeckEditor from './lib/components/presenter/DeckEditor.svelte';
  import DeckPresentMode from './lib/components/presenter/DeckPresentMode.svelte';
  import { deckRemotePhone, deckRemoteState, runDeckRemoteCommand, runDeckRemoteInk } from './lib/presenter/deckRemote';
  import { addDeckLayer, deckEditorLayerId, deckEditorStartWithTemplates } from './lib/presenter/deckLayer';
  import { IS_DROSTIC } from './lib/brand';
  import SurfaceLinkModal from './lib/components/SurfaceLinkModal.svelte';
  import { pickSongForShow } from './lib/show/showFromAudio';
  import SettingsPanel from './lib/components/SettingsPanel.svelte';
  import DataHubPanel from './lib/components/datahub/DataHubPanel.svelte'; // W5 DataHub: opens from Settings → Data Feeds
  import InteractiveStudio from './lib/components/studio/InteractiveStudio.svelte';
  import {readMobileCalibration} from './lib/output/mobileCalibrationImport';
  import { openScreenOutputList, releaseScreenPattern, screenPatternIsCurrent, showScreenPattern } from './lib/stores/screenOutputStatus';
  import { fluxRegionsFor, receivePhoneFlux, setFluxRegionsSource } from './lib/output/phoneFlux';
  import { STRIPE_BLACK, STRIPE_CELLS, STRIPE_FRAME_LIMIT } from './lib/mobile/studio/structuredLightCodes';
  import { calibrationAssembler, offeredCalibration } from './lib/mobile/studio/calibrationTransfer';
  import {tick as studioTick} from 'svelte';
  import {defaultInteractive,validateScene as validateInteractiveScene,type InteractiveScene,type Interaction} from './lib/mobile/studio/interactive';
  import {liveWorldView, queueWorldAction, setLivePointer, setLiveWorldView} from './lib/interactive/interactiveLive';
  import {describePhoneClient,keepPhoneWorld,phoneShowActions,phoneWorldOn,studioCapabilities,withPhoneZoneDefaults} from './lib/mobile/studio/phoneWorld';
  import {DEPTH_REQUEST_ID,DepthCaptureOffers,parseDepthCaptureOffer,type DepthCaptureOffer,type DepthCaptureStatus,type WaitingDepthOffer} from './lib/mobile/studio/depthCaptureOffer';
  import {answersDepthScan,scanPhones,stepDepthScan,type DepthScanEvent,type DepthScanFlow,type ScanPhone} from './lib/mobile/studio/depthScanFlow';
  import {ZONE_WORLD_ACTIONS,type ZoneWorldAction} from './lib/mobile/studio/interactive';
  import PhoneDepthCaptureInbox from './lib/components/PhoneDepthCaptureInbox.svelte';
  import {interactiveFeatureEnabled} from './lib/features';
  import {mergeInteractiveEdit,editableEffects,interactiveEditSignature} from './lib/mobile/studio/interactiveEffects';
  import {PhoneSessions,PHONE_SCENE_MAX_BYTES,phoneSenderId,sanitizePhoneInputs,type PhoneSceneState} from './lib/mobile/studio/phoneSessions';
  import {pickEditorClipRow,pickEditorClipSlot,pickPhoneClipSlot,isPhoneInteractiveClip} from './lib/mobile/studio/studioTargets';
  import {calibrationEscape,isTypingTarget,studioModalKeyAction} from './lib/utils/studioModalKeys';
  import { isTextEntryTarget, undoShortcut } from './lib/utils/undoShortcut';
  import {createNativeSourcePreview} from './lib/sync/nativeSourcePreview';
  import {createNativeLayerView} from './lib/sync/nativeLayerView';
  import {beginGesture,endGesture,recordDiscreteAction,runAsOneStep,scheduleHistorySnapshot} from './lib/stores/historyHooks';
  import { RemoteGestures } from './lib/sync/remoteGestures';
  import { layerInstrument, readInstrumentParam } from './lib/sync/layerInstrument';
  import { readPaintStroke, PAINT_STROKE_MAX_CHARS } from './lib/sync/paintMaskShared';
  import { DESKTOP_LINK_PROTOCOL } from './lib/sync/remoteLightPainting';
  import { LIGHT_PAINTING_BRUSH_TYPES } from './lib/lightpainting/brushTypes';
  import { MAP_BLOCKS_LOOKS, applyMapBlocksLook } from './lib/forge/mapBlocks';
  import { mapGeometrySignature } from './lib/sync/mapGeometrySignature';
  import { canvasToLinesLayer, traceLayers } from './lib/lines/linkedLines';
  import { createDefaultPointClickLine, createLineElement } from './lib/lines/types';
  import { getShaderDef } from './lib/renderer/gpuShaderCatalog';

  // ── Interactive Studio (desktop editor) ───────────────────────────────
  let pendingPhoneCalibration='';
  // Development only: show a saved phone package in the panel without a phone.
  if (import.meta.env.DEV && typeof window !== 'undefined') window.addEventListener('ga-dev-phone-calibration', (event) => {
    pendingPhoneCalibration = String((event as CustomEvent).detail); showInteractiveStudio = true; studioPage = 'calibration';
  });
  // Hidden in releases (lib/features.ts): the workshop then opens on phone calibration only.
  const interactiveOn=interactiveFeatureEnabled();
  let showInteractiveStudio=false, studioPage:'interactive'|'calibration'='interactive';
  let studioDialog:HTMLElement|undefined;
  /** The layer being edited, or in VJ mode the clip. Exactly one is set while open. */
  let studioEditorLayer='',studioEditorClip:{row:number;col:number;id:string;deck:'A'|'B'}|null=null;
  let studioEditorScene:InteractiveScene|null=null,studioPreviousEdit:InteractiveScene|undefined;
  let studioEditor:InteractiveStudio|undefined,studioEditorPaused=false;
  let studioEditorActive=true,studioEditorProject='',studioEditorRevision=0,studioEditorSignature='';
  /** The scene object and authoring signature this editor last put in the
   *  store. Anything else showing up there was written from outside. */
  let studioSeenScene:InteractiveScene|undefined,studioOwnSignature='';
  // A layer's scene edited in the open Studio, not yet an undo step.
  let studioUnrecordedEdit=false;
  /** True while an editor instance is being replaced: its teardown flush
   *  carries the scene that was just superseded and must not be written back. */
  let studioEditorMuted=false;
  $: studioTimelineId=studioEditorClip?`vj-${studioEditorClip.id}`:studioEditorLayer;

  function studioClipStates(deck:'A'|'B'){const v=get(vjClipLauncher);return {grid:deck==='B'?v.bankBClipGrid:v.clipGrid,states:deck==='B'?v.bankBLayerStates:v.layerStates};}
  function studioCurrentSource(){
    if(studioEditorClip){const clip=studioClipStates(studioEditorClip.deck).grid[studioEditorClip.row]?.[studioEditorClip.col];return clip?.id===studioEditorClip.id?clip.effectSource:undefined;}
    return get(project).layers.find(l=>l.id===studioEditorLayer)?.source?.effectSource;
  }
  /** The edited scene is on the output: its layer is visible, or its clip is the one playing. */
  function studioTargetLive(){
    if(studioEditorClip)return studioClipStates(studioEditorClip.deck).states[studioEditorClip.row]?.activeClip?.id===studioEditorClip.id;
    return get(project).layers.find(l=>l.id===studioEditorLayer)?.visible!==false;
  }
  /** The layer the output draws the edited scene on: the layer, or in VJ mode its clip's row. */
  function studioOutputLayerId(){
    return studioEditorClip?`vj-layer-${studioEditorClip.row}${get(vjClipLauncher).crossfaderEnabled?'-'+studioEditorClip.deck:''}`:studioEditorLayer;
  }
  /** The editor shows its layer as the output draws it: nothing for a hidden page, a stopped layer or one that is gone. */
  const studioPreviewLive=()=>showInteractiveStudio&&studioPage==='interactive'&&!!studioCurrentSource()?.interactiveScene&&studioTargetLive();
  // Zero copy: the layer's own frame, shared on the GPU (one stage, rendered once).
  const studioLayerView=createNativeLayerView({layerId:studioOutputLayerId,live:studioPreviewLive});
  const studioNativeFrame=async(canvas:HTMLCanvasElement)=>{const drawn=studioLayerView.paint(canvas);return drawn===null?studioReadbackFrame(canvas):drawn;};
  // Where the texture cannot be shared: a small JPEG readback of the same frame.
  const studioReadbackFrame=createNativeSourcePreview({
    layerId:studioOutputLayerId,
    live:studioPreviewLive,
    // A paused or empty scene does not move: read it once per edit, not 30 times a second.
    // A 3D world moves without effects (sun, throws, pours), and Orbit turns
    // even a paused one, so the view is part of the key.
    stillKey:()=>{const source=studioCurrentSource();const world=!!source?.interactiveScene?.world?.enabled;
      if(!source?.interactivePaused&&(world||source?.interactiveScene?.effects?.some(e=>e.enabled)))return null;
      return `${studioEditorSignature}|${JSON.stringify(liveWorldView(studioOutputLayerId())??null)}`;},
  });

  /** `notPhone`: never open (and so take over) a layer a phone is driving, even when it is selected. */
  function openInteractiveStudio(layerId?:string,notPhone=false){
    if(!interactiveOn)return;
    if(showInteractiveStudio)closeInteractiveStudio();
    const p=get(project),vj=get(vjClipLauncher);studioEditorClip=null;studioEditorLayer='';
    // Keys are cut off while the Studio is open, so a held Space would never be released.
    isSpacePressed=false;isPanning=false;
    if(!layerId&&vj.isOpen){
      // VJ mode edits a clip. Reuse the Interactive clip already in the row;
      // a new one is placed but never launched, so opening the editor does
      // not change what is on the output.
      const deck=vj.selectedDeck??'A',{grid,states}=studioClipStates(deck);
      const activeColumns=states.map(s=>s?.activeColumn??null);
      const row=vj.selectedLayerIndex??pickEditorClipRow(grid,activeColumns);
      const slot=pickEditorClipSlot(grid[row]??[],activeColumns[row],vj.numColumns);
      if(!slot){showToast('Free a clip slot before opening Interactive Studio.','warning');return;}
      if(slot.addColumn)vjClipLauncher.addColumn();
      if(slot.create){
        const scene=defaultInteractive();scene.effects=editableEffects(scene);
        vjClipLauncher.setClip(row,slot.col,{id:crypto.randomUUID(),type:'effect',name:'Interactive Studio',src:'plugin://performer-world',effectSource:{effectType:'performer-world',interactiveScene:scene}},deck);
      }
      const clip=studioClipStates(deck).grid[row]?.[slot.col];if(!clip)return;
      studioEditorClip={row,col:slot.col,id:clip.id,deck};
    }else{
      const scenic=(l:Layer)=>!!l.source?.effectSource?.interactiveScene;
      // An older Interactive 3D layer chosen by name comes into the Studio as a 3D world.
      const older=layerId?p.layers.find(l=>l.id===layerId&&!!l.source?.effectSource?.scene3d):undefined;
      if(older)project.convertScene3DLayer(older.id);
      const chosen=get(project).layers.find(l=>l.id===(layerId??p.selectedLayerId)&&scenic(l)&&!(notPhone&&l.source?.effectSource?.interactiveRemote));
      // Without an explicit choice, never fall back to a layer a phone is driving.
      studioEditorLayer=chosen?.id??(!layerId?p.layers.find(l=>scenic(l)&&!l.source?.effectSource?.interactiveRemote)?.id:'')??'';
      if(!studioEditorLayer)studioEditorLayer=project.addLayer('Interactive Studio','interactive')??'';
      if(!studioEditorLayer)return;
      project.selectLayer(studioEditorLayer);
      adoptPhoneLayerForDesktop(studioEditorLayer);
    }
    const source=studioCurrentSource();
    studioEditorActive=studioTargetLive();
    studioEditorPaused=source?.interactivePaused??false;
    studioEditorScene=structuredClone(source?.interactiveScene??defaultInteractive());
    studioSeenScene=source?.interactiveScene;studioOwnSignature=interactiveEditSignature(studioEditorScene);
    studioPreviousEdit=undefined;studioEditorSignature='';studioEditorProject=p.id;studioEditorRevision++;
    studioPage='interactive';showInteractiveStudio=true;
    void studioTick().then(()=>studioDialog?.focus({preventScroll:true}));
  }
  /** The scene object last written, and its text: the editor hands the same object back 20 times a second. */
  let studioSceneRef:InteractiveScene|undefined,studioSceneText='';
  function editStudioScene(scene:InteractiveScene,inputs:Interaction[],active:boolean,paused:boolean){
    if(!showInteractiveStudio||studioEditorMuted||get(project).id!==studioEditorProject)return;
    const current=studioCurrentSource();if(!current?.interactiveScene)return;
    if(scene!==studioSceneRef){studioSceneRef=scene;studioSceneText=JSON.stringify(scene);}
    // A layer's pointer reaches it every frame without the project (studioPointer):
    // a moving touch is not a project change, only a touch starting or ending is.
    // A VJ clip has no such path, so its touches still go with the scene.
    const touches=studioEditorClip?JSON.stringify(inputs):inputs.length?'touching':'';
    const signature=`${studioSceneText}|${touches}|${active}|${paused}`;if(signature===studioEditorSignature)return;
    const edited=mergeInteractiveEdit(studioPreviousEdit,validateInteractiveScene(scene),current.interactiveScene);
    studioPreviousEdit=structuredClone(scene);studioEditorSignature=signature;
    const effectSource={...current,interactiveScene:edited,interactiveInputs:inputs,interactivePaused:paused};
    if(studioEditorClip){
      const {row,col,deck,id}=studioEditorClip;vjClipLauncher.updateClipEffectSource(row,col,effectSource,deck);
      if(active!==studioEditorActive){
        if(active)vjClipLauncher.triggerClip(row,col,deck);
        // Stop only our own clip: the row may be playing something else by now.
        else if(studioClipStates(deck).states[row]?.activeClip?.id===id)vjClipLauncher.stopLayer(row,deck);
      }
    }
    else project.update(p=>({...p,layers:p.layers.map(l=>l.id===studioEditorLayer&&l.source?{...l,visible:active,source:{...l.source,effectSource}}:l)}));
    studioEditorActive=active;
    const editSignature=interactiveEditSignature(edited);
    // A layer's scene becomes an undo step when the Studio closes; until then it is unsaved work.
    if(!studioEditorClip&&editSignature!==studioOwnSignature)studioUnrecordedEdit=true;
    studioSeenScene=studioCurrentSource()?.interactiveScene;studioOwnSignature=editSignature;
  }
  /** What Auto plays on one of the edited scene's effect params now (the Studio's sliders show it). */
  function studioLiveValue(effectId:string,key:string){
    const at=`interactive:${effectId}:${key}`;
    if(studioEditorClip)return liveDeckValue(studioEditorClip.deck,studioEditorClip.row,studioEditorClip.id,at);
    return liveLayerValue(studioEditorLayer,at);
  }
  /** The editor's pointer straight to the layer, every frame (VJ clips use the scene path). */
  /** Where the editor's live input goes: its layer, or its clip's row while that clip is the one playing. */
  function studioLiveLayerId(){
    if(!showInteractiveStudio||(!studioEditorClip&&!studioEditorLayer))return '';
    return studioEditorClip&&!studioTargetLive()?'':studioOutputLayerId();
  }
  function studioPointer(inputs:Interaction[]){const id=studioLiveLayerId();if(id)setLivePointer(id,inputs);}
  /** The Studio's Orbit view turns the layer's 3D world; closing it turns it back (Studio onDestroy). */
  let studioViewLayer='';
  function studioView(view:{yaw:number;pitch:number}|null){
    // A view is undone where it was set, even if the clip has stopped since.
    if(studioViewLayer)setLiveWorldView(studioViewLayer,null);
    studioViewLayer='';
    const id=view?studioLiveLayerId():'';
    if(id){setLiveWorldView(id,view);studioViewLayer=id;}
  }
  function studioWorldAction(what:import('./lib/mobile/studio/interactive').ZoneWorldAction,point:{x:number;y:number}){const id=studioLiveLayerId();if(id)queueWorldAction(id,what,point);}
  function closeInteractiveStudio(){
    if(!showInteractiveStudio)return;
    stepPhoneScan({type:'cancel',message:'Interactive Studio was closed on the desktop.'});
    studioEditor?.flush();showInteractiveStudio=false;recordDiscreteAction();studioUnrecordedEdit=false;
    // The core stops copying the layer for the editor.
    studioLayerView.release();
  }
  /** Escape on the calibration page (the editor handles its own): out of a field first, then close. */
  function studioWorkshopKey(event:KeyboardEvent){
    const escape=calibrationEscape(event,{calibration:studioPage==='calibration',typing:isTypingTarget(event.target)});
    if(!escape)return;
    event.preventDefault();
    if(escape==='close')return closeInteractiveStudio();
    if(event.target instanceof HTMLElement)event.target.blur();
    studioDialog?.focus({preventScroll:true});
  }
  /** The layer or clip under the editor went away (deleted, undone, another
   *  project). There is nothing left to flush into, so close and say why. */
  function studioTargetLost(message:string){
    if(!showInteractiveStudio)return;
    stepPhoneScan({type:'cancel',message:'Interactive Studio was closed on the desktop.'});
    showInteractiveStudio=false;studioUnrecordedEdit=false;showToast(message,'info');
  }
  /** The stored scene changed without the editor writing it (an undo, a
   *  preset, the same project reloaded). Remount the editor on what is stored
   *  so the editor and the output cannot drift apart. */
  function studioReloadEditor(){
    const source=studioCurrentSource();if(!source?.interactiveScene)return;
    studioEditorMuted=true;
    studioEditorActive=studioTargetLive();studioEditorPaused=source.interactivePaused??false;
    studioEditorScene=structuredClone(source.interactiveScene);
    studioSeenScene=source.interactiveScene;studioOwnSignature=interactiveEditSignature(source.interactiveScene);
    studioPreviousEdit=undefined;studioEditorSignature='';studioEditorRevision++;
    void studioTick().then(()=>{studioEditorMuted=false;});
    showToast('The scene changed outside the editor, so the editor reloaded it.','info');
  }
  function studioWatchTarget(){
    if(!showInteractiveStudio)return;
    // Phone calibration edits no layer, and opened from a phone's offer there
    // is none to watch: checked again on the way back to the editor.
    if(studioPage==='calibration')return;
    if(get(project).id!==studioEditorProject){studioTargetLost('Interactive Studio closed because another project was opened.');return;}
    const scene=studioCurrentSource()?.interactiveScene;
    if(!scene){studioTargetLost(studioEditorClip?'Interactive Studio closed because its clip was removed.':'Interactive Studio closed because its layer was removed.');return;}
    if(scene===studioSeenScene)return;
    studioSeenScene=scene;
    if(interactiveEditSignature(scene)!==studioOwnSignature)studioReloadEditor();
  }
  let studioWatchQueued=false;
  function studioQueueWatch(){
    if(!showInteractiveStudio||studioWatchQueued)return;
    studioWatchQueued=true;queueMicrotask(()=>{studioWatchQueued=false;studioWatchTarget();});
  }

  /**
   * The Studio is modal. This listener sits on <html>, so a key reaches it
   * after the Studio's own controls (and anything shown above it, like the
   * Mod tray or a confirm) have had their turn, and before the app-wide
   * shortcut handlers on document and window, which it cuts off.
   * See studioModalKeys.ts for the two keys that are deliberately kept.
   */
  function studioKeyGate(event:KeyboardEvent){
    if(!showInteractiveStudio)return;
    event.stopPropagation();
    studioWorkshopKey(event);
    const action=studioModalKeyAction(event,{typing:isTypingTarget(event.target),timelineOpen:get(keyframeTimeline).isOpen});
    if(action==='blackout'){
      event.preventDefault();
      const blackout=!get(settings).output.blackout;
      settings.update(s=>({...s,output:{...s.output,blackout}}));
      showToast(blackout?'Output blacked out. Press B to bring it back.':'Blackout ended.','warning');
    }else if(action==='timeline-transport'){
      event.preventDefault();
      if(get(keyframeTimeline).config.isPlaying)keyframeTimeline.pause();else keyframeTimeline.play();
    }
  }
  // An add-on licence near its offline limit says so once, after the launch settles.
  onMount(() => { const t = setTimeout(() => warnIfOffline(), 4000); return () => clearTimeout(t); });
  // Lines traced from mapped layers follow those layers when they are re-pinned.
  onMount(() => startLinkedLinesSync(project));
  // The paired iPad's Touch Stage plays the Interactive layer it names (or the selected one).
  onMount(() => onLiveInput((input) => { routeIpadStageInput(input, get(project)); }));
  // Interactive stages set to follow the mapping take the mapped outlines again as they move.
  onMount(() => startInteractiveStageFollow());
  // .svg files dropped on the canvas or the layer list become SVG layers.
  onMount(() => installSvgFileDrop());
  onMount(()=>{
    const open=(event:Event)=>openInteractiveStudio((event as CustomEvent).detail?.layerId);
    window.addEventListener('open-interactive-studio',open);
    const root=document.documentElement;
    root.addEventListener('keydown',studioKeyGate);root.addEventListener('keyup',studioKeyGate);
    const unwatch=[project.subscribe(studioQueueWatch),vjClipLauncher.subscribe(studioQueueWatch),
      // Another project ends every room scan waiting or under way.
      project.subscribe(p=>{if(p.id===depthOfferProject)return;depthOfferProject=p.id;depthOffers.cancelAll('Another project was opened on the desktop.');stepPhoneScan({type:'cancel',message:'Another project was opened on the desktop.'});})];
    return()=>{
      window.removeEventListener('open-interactive-studio',open);
      root.removeEventListener('keydown',studioKeyGate);root.removeEventListener('keyup',studioKeyGate);
      unwatch.forEach(stop=>stop());phoneSessions.dispose();clearInterval(phoneScanTimer);
    };
  });

  function studioParamRecord(id:string,key:string,value:number,label:string){keyframeTimeline.autoRecord(studioTimelineId,`interactive:${id}:${key}`,value,label,'number');}
  function studioAddKeyframe(id:string,key:string,value:number,label:string){
    keyframeTimeline.addKeyframe(studioTimelineId,`interactive:${id}:${key}`,keyframeTimeline.currentTime(),value,'sine',label,'number');
  }
  function captureStudioScene(scene:InteractiveScene):InteractiveScene{
    const k=get(keyframeTimeline),live=studioCurrentSource()?.interactiveScene;
    const merged=live?mergeInteractiveEdit(studioPreviousEdit,scene,live):scene;
    return {...merged,animation:{duration:k.config.duration,loop:k.config.isLooping,tracks:structuredClone(k.timelines[studioTimelineId]?.tracks.filter(t=>t.key.startsWith('interactive:'))??[])}};
  }
  function restoreStudioAnimation(scene:InteractiveScene){
    studioPreviousEdit=undefined;
    const others=keyframeTimeline.exportAll().filter(t=>t.layerId!==studioTimelineId);
    keyframeTimeline.importAll([...others,{layerId:studioTimelineId,tracks:scene.animation?.tracks??[]}]);
    if(!scene.animation)return;
    keyframeTimeline.setDuration(Math.max(get(keyframeTimeline).config.duration,scene.animation.duration));keyframeTimeline.setLooping(scene.animation.loop);keyframeTimeline.seek(0);
  }
  function studioToggleTimeline(){keyframeTimeline.selectLayer(studioTimelineId);keyframeTimeline.toggleOpen();}
  /** Other layers' corner quads, offered to the editor as outlines to import. */
  function studioMappingSurfaces(layers:Layer[],editing:string){
    const unit=(v:number)=>Math.max(0,Math.min(1,v));
    return layers.filter(l=>l.id!==editing&&l.corners).map(l=>({id:l.id,name:l.name,enabled:l.visible,mode:l.warpMode==='mesh'?'mesh':'corners',
      points:[l.corners.topLeft,l.corners.topRight,l.corners.bottomRight,l.corners.bottomLeft].map(p=>({x:unit(p.x),y:unit(1-p.y)}))}));
  }

  // ── Interactive scenes from paired phones ─────────────────────────────
  // A phone only ever writes to the layer or clip that carries its own
  // sender id (effectSource.interactiveRemote). Desktop-authored scenes never
  // carry one, so a phone cannot overwrite or hide them.
  const PHONE_SCENE_NAME='Phone Interactive';
  function phoneLayerId(phone:string){return get(project).layers.find(l=>l.source?.effectSource?.interactiveScene&&l.source.effectSource.interactiveRemote===phone)?.id;}
  function phoneClipSlot(phone:string){
    const grid=get(vjClipLauncher).clipGrid;
    for(let row=0;row<grid.length;row++){const col=grid[row].findIndex(clip=>isPhoneInteractiveClip(clip,phone));if(col>=0)return {row,col,id:grid[row][col]!.id};}
    return null;
  }
  /** Change the phone's scene wherever it lives. Returns false when it has no target. */
  function patchPhoneTargets(phone:string,patch:(source:NonNullable<Layer['source']>['effectSource'])=>NonNullable<Layer['source']>['effectSource'],layerPatch:Partial<Layer>={}){
    const layerId=phoneLayerId(phone),slot=phoneClipSlot(phone);
    if(layerId)project.update(p=>({...p,layers:p.layers.map(l=>l.id===layerId&&l.source?{...l,...layerPatch,source:{...l.source,effectSource:patch(l.source.effectSource)}}:l)}));
    if(slot)vjClipLauncher.updateClipEffectSource(slot.row,slot.col,patch(get(vjClipLauncher).clipGrid[slot.row][slot.col]!.effectSource));
    return !!layerId||!!slot;
  }
  function startPhoneScene(phone:string,effectSource:NonNullable<Layer['source']>['effectSource']){
    const vj=get(vjClipLauncher);
    if(vj.isOpen){
      const activeColumns=vj.layerStates.map(s=>s?.activeColumn??null);
      const slot=pickPhoneClipSlot(vj.clipGrid,activeColumns,phone,vj.numColumns);
      if(!slot){showToast('No free clip slot for the phone scene. Free a slot, then launch from the phone again.','warning');return;}
      if(slot.create)vjClipLauncher.setClip(slot.row,slot.col,{id:crypto.randomUUID(),type:'effect',name:PHONE_SCENE_NAME,src:'plugin://performer-world',effectSource});
      else vjClipLauncher.updateClipEffectSource(slot.row,slot.col,effectSource);
      if(!slot.launch)showToast(`Phone scene is ready on VJ layer ${slot.row+1}. Launch it when you want it on the output.`,'info');
      else if(activeColumns[slot.row]!==slot.col)vjClipLauncher.triggerClip(slot.row,slot.col);
      return;
    }
    let layerId=phoneLayerId(phone);
    if(!layerId){
      // A layer of its own. Creating it must not move the operator's selection.
      const selected=get(project).selectedLayerId;
      layerId=project.addLayer(PHONE_SCENE_NAME,'interactive')??undefined;
      if(!layerId){showToast('Could not create a layer for the phone scene.','warning');return;}
      if(selected)project.selectLayer(selected);
    }
    project.update(p=>({...p,layers:p.layers.map(l=>l.id===layerId&&l.source?{...l,visible:true,source:{...l.source,name:PHONE_SCENE_NAME,effectSource}}:l)}));
  }
  const phoneSessions=new PhoneSessions({
    apply(phone,state:PhoneSceneState,starting){
      const effectSource={effectType:'performer-world' as const,interactiveScene:state.scene,interactiveInputs:state.inputs,interactivePaused:state.paused,interactiveRemote:phone};
      // A phone app from before the 3D world sends scenes without one: the
      // world set up here stays (phoneWorld.ts).
      const keepWorld=(source:typeof effectSource|undefined)=>({...effectSource,interactiveScene:keepPhoneWorld(state.scene,source?.interactiveScene as InteractiveScene|undefined)});
      // A target the operator deleted is recreated like a fresh start.
      if(starting||!patchPhoneTargets(phone,source=>keepWorld(source as typeof effectSource|undefined)))startPhoneScene(phone,effectSource);
      tellPhoneWorld(phone,starting);
    },
    hasTarget:phone=>!!phoneLayerId(phone)||!!phoneClipSlot(phone),
    releaseInputs(phone){patchPhoneTargets(phone,source=>({...source!,interactiveInputs:[]}));},
    stop(phone){
      // Hide the phone's own layer and stop its own clip. Touches go too, so a
      // finger held at disconnect is neither replayed nor saved with the project.
      const slot=phoneClipSlot(phone),layerId=phoneLayerId(phone);
      phoneWorldSent.delete(phone);
      if(layerId)setLiveWorldView(layerId,null);
      patchPhoneTargets(phone,source=>({...source!,interactiveInputs:[]}),{visible:false});
      if(slot&&get(vjClipLauncher).layerStates[slot.row]?.activeClip?.id===slot.id)vjClipLauncher.stopLayer(slot.row);
    },
  });
  /** The scene on the phone's layer or clip. */
  function phoneTargetScene(phone:string):InteractiveScene|undefined{
    const layerId=phoneLayerId(phone);
    if(layerId)return get(project).layers.find(l=>l.id===layerId)?.source?.effectSource?.interactiveScene as InteractiveScene|undefined;
    const slot=phoneClipSlot(phone);
    return slot?get(vjClipLauncher).clipGrid[slot.row][slot.col]?.effectSource?.interactiveScene as InteractiveScene|undefined:undefined;
  }
  /** Whether a 3D world plays on the phone's layer, told when it starts and when that changes. */
  const phoneWorldSent=new Map<string,boolean>();
  function tellPhoneWorld(phone:string,starting:boolean){
    const on=phoneWorldOn(phoneTargetScene(phone));
    if(!starting&&phoneWorldSent.get(phone)===on)return;
    phoneWorldSent.set(phone,on);
    sendPhoneVisionSignal({type:'studio_scene_status',to:phone,accepted:true,world:{on}});
  }
  /** The phone editor's zone Test on the world, and its Orbit view, reach the phone's own layer. */
  function receivePhoneWorldMessage(msg:Record<string,any>){
    // Ghost Arcade Pro's Touch Stage names any desktop layer with a 3D world; other phones play their own layer.
    const named=typeof msg.layerId==='string'&&get(project).layers.some(l=>l.id===msg.layerId&&l.source?.effectSource?.interactiveScene)?msg.layerId as string:null;
    const layerId=named??phoneLayerId(phoneSenderId(msg.from));if(!layerId)return;
    const unit=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)?Math.max(0,Math.min(1,v)):null;
    if(msg.type==='studio_world_action'){
      const x=unit(msg.point?.x),y=unit(msg.point?.y);
      if(x!==null&&y!==null&&(ZONE_WORLD_ACTIONS as readonly unknown[]).includes(msg.what))queueWorldAction(layerId,msg.what as ZoneWorldAction,{x,y});
      return;
    }
    const turn=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)?Math.max(-70,Math.min(70,v)):0;
    setLiveWorldView(layerId,msg.view&&typeof msg.view==='object'?{yaw:turn(msg.view.yaw),pitch:turn(msg.view.pitch)}:null);
  }
  /** Opening a phone's layer in the desktop editor makes it a desktop scene;
   *  the phone gets a new layer of its own the next time it sends. */
  function adoptPhoneLayerForDesktop(layerId:string){
    const phone=get(project).layers.find(l=>l.id===layerId)?.source?.effectSource?.interactiveRemote;if(!phone)return;
    phoneSessions.forget(phone);phoneWorldSent.delete(phone);setLiveWorldView(layerId,null);
    project.update(p=>({...p,layers:p.layers.map(l=>{if(l.id!==layerId||!l.source?.effectSource)return l;const {interactiveRemote:_owner,...effectSource}=l.source.effectSource;return {...l,source:{...l.source,effectSource:{...effectSource,interactiveInputs:[]}}};})}));
  }
  function receivePhoneScene(data:Record<string,any>){
    const phone=phoneSenderId(data.from);
    const reject=(reason:string,error:string)=>{
      // Still proof the phone is there: keep what it already has on the output.
      phoneSessions.keepAlive(phone);
      console.warn('[Interactive Studio] Phone scene rejected:',error);
      if(phoneSessions.shouldNotifyRejection(phone))sendPhoneVisionSignal({type:'studio_scene_status',to:phone,accepted:false,reason,error,limit:PHONE_SCENE_MAX_BYTES});
    };
    const size=JSON.stringify(data).length;
    if(size>PHONE_SCENE_MAX_BYTES){reject('too-large',`Scene is too large to send (${Math.round(size/1000)} KB, limit ${PHONE_SCENE_MAX_BYTES/1000} KB). Remove some objects or points.`);return;}
    let scene:InteractiveScene;
    // Phone app 1.2's trigger zones carry no trigger: they fire as a new zone does.
    try{scene=withPhoneZoneDefaults(validateInteractiveScene(data.scene));}catch(error){reject('invalid',error instanceof Error?error.message:'Invalid scene.');return;}
    phoneSessions.receive(phone,{scene,inputs:sanitizePhoneInputs(data.inputs),paused:data.paused===true},data.active===true);
  }
  // ── Room scans for Depth mode from paired phones ───────────────────────
  // A scan the phone started (its own Auto-map with depth) waits for the
  // operator's answer in a prompt; a scan asked for in Depth setup → Scan
  // with the phone is applied as it arrives. See depthCaptureOffer.ts and
  // depthScanFlow.ts for the states.
  let depthOfferList:WaitingDepthOffer[]=[];
  const depthOffers=new DepthCaptureOffers(status=>sendPhoneVisionSignal(status),()=>{depthOfferList=depthOffers.waiting();});
  let phoneScanFlow:DepthScanFlow={kind:'idle'};
  let phoneScanTimer:ReturnType<typeof setInterval>|undefined;
  let scanPhoneList:ScanPhone[]=[];
  let phonePair:{qr:string;url:string}|null=null;
  /** The project the waiting offers belong to: opening another ends them. */
  let depthOfferProject='';
  function stepPhoneScan(event:DepthScanEvent){
    const step=stepDepthScan(phoneScanFlow,event);
    if(step.tell)sendPhoneVisionSignal(step.tell);
    if(step.flow===phoneScanFlow)return;
    phoneScanFlow=step.flow;
    // A once-a-second check, only while the phone is asked or scanning.
    const waiting=phoneScanFlow.kind==='asking'||phoneScanFlow.kind==='scanning';
    if(waiting&&!phoneScanTimer)phoneScanTimer=setInterval(()=>stepPhoneScan({type:'tick',now:Date.now()}),1000);
    else if(!waiting&&phoneScanTimer){clearInterval(phoneScanTimer);phoneScanTimer=undefined;}
  }
  /** What Depth setup scans for: the edited layer, or in VJ mode the clip. */
  const studioScanTarget=()=>studioEditorClip?.id??studioEditorLayer;
  function startPhoneScan(phone:string){
    const target=studioScanTarget();if(!target||!scanPhoneList.some(p=>p.id===phone))return;
    const requestId=crypto.randomUUID();
    stepPhoneScan({type:'start',requestId,phone,target,now:Date.now()});
    if(phoneScanFlow.kind!=='asking'||phoneScanFlow.requestId!==requestId)return;
    const p=get(project),open=get(openScreenOutputList);
    // The scan lights the projector with stripes: with nothing open on one, the phone would only see a dark room.
    if(!open.length){stepPhoneScan({type:'failed',requestId,message:'Nothing is on a projector. Open the output (or a Screen) on the projector first, then scan.'});return;}
    sendPhoneVisionSignal({type:'studio_depth_scan_request',to:phone,requestId,layerId:target,...(open.length===1?{screenId:open[0].id}:{}),output:{width:Math.round(p.width||1920),height:Math.round(p.height||1080)}});
  }
  async function showPhonePairing(){
    await loadRemotePairing();await fetchLocalIPs();await generateQRCode();
    if(!wsServerReady&&!ws)connectToServer();
    phonePair=qrCodeDataUrl?{qr:qrCodeDataUrl,url:getMobileUrl(selectedIP)}:null;
  }
  $: studioPhoneScan={phones:scanPhoneList,flow:phoneScanFlow,pair:phonePair,
    onstart:startPhoneScan,oncancel:()=>stepPhoneScan({type:'cancel'}),ondismiss:()=>stepPhoneScan({type:'dismiss'}),onpair:()=>void showPhonePairing()};
  /** Apply a checked scan in the open editor. */
  function applyDepthCapture(offer:DepthCaptureOffer):{ok:true;message:string}|{ok:false;message:string}{
    if(!showInteractiveStudio||!studioEditor)return {ok:false,message:'Interactive Studio could not open on the desktop.'};
    studioPage='interactive';
    return studioEditor.applyPhoneCapture(offer.capture);
  }
  function receiveDepthCaptureOffer(msg:Record<string,any>){
    const requestId=typeof msg.requestId==='string'&&DEPTH_REQUEST_ID.test(msg.requestId)?msg.requestId:null;if(!requestId)return;
    const reply=(state:DepthCaptureStatus['state'],message?:string)=>sendPhoneVisionSignal({type:'studio_depth_capture_status',requestId,state,...(message?{message}:{})});
    let offer:DepthCaptureOffer;
    try{offer=parseDepthCaptureOffer(msg,JSON.stringify(msg.capture??null).length);}
    catch(error){
      const message=error instanceof Error?error.message:'The room scan could not be read.';
      console.warn('[Depth scan] Refused a room scan:',message);
      reply('error',message);
      stepPhoneScan({type:'failed',requestId,message});
      return;
    }
    // Every room scan can also be Light Bounce relief (nothing changes until it is picked there).
    keepRoomScanForRelief(offer.capture);
    // Room scans feed the Interactive Studio's Depth mode, hidden in this build: here they are only that relief.
    if(!interactiveOn){reply('received');reply('applied','Kept on the desktop for Light Bounce: pick the LiDAR scan under Relief from.');return;}
    if(answersDepthScan(phoneScanFlow,requestId)){
      // The scan Depth setup asked for: no second question.
      stepPhoneScan({type:'offer',requestId});
      reply('received');
      const target=phoneScanFlow.kind==='applying'?phoneScanFlow.target:'';
      const result=target===studioScanTarget()?applyDepthCapture(offer):{ok:false as const,message:'Interactive Studio moved to another layer before the scan arrived.'};
      reply(result.ok?'applied':'error',result.message);
      stepPhoneScan(result.ok?{type:'applied',requestId,summary:result.message}:{type:'failed',requestId,message:result.message});
      return;
    }
    depthOfferProject=get(project).id;
    depthOffers.offer(phoneSenderId(msg.from),offer);
  }
  /** The operator said yes to a phone's scan: open the Studio on Depth setup and apply it there. */
  async function acceptDepthCapture(phone:string){
    const run=depthOffers.accept(phone);if(!run)return;
    // One step: with the Studio closed and an Interactive layer selected, the
    // scan lands straight on that layer's stage as a shadow catcher (one undo step).
    const chosen=!showInteractiveStudio?get(project).layers.find(l=>l.id===get(project).selectedLayerId&&l.source?.effectSource?.interactiveScene):undefined;
    if(chosen){
      if(!depthOffers.applying(phone,run.token))return;
      const p=get(project);
      const done=sceneFromScan(chosen.source!.effectSource!.interactiveScene as InteractiveScene,run.offer.capture,(p.width||1920)/(p.height||1080));
      const result=done.ok&&project.setInteractiveScene(chosen.id,done.scene)?{ok:true as const,message:done.message}:{ok:false as const,message:done.ok?'The scan could not be applied to the layer.':done.message};
      depthOffers.finish(phone,run.token,result);
      showToast(result.ok?`${chosen.name}: ${result.message}`:result.message,result.ok?'info':'warning');
      return;
    }
    // A layer the desktop owns: a phone's own layer would be taken from it,
    // and the phone's next scene would replace the room anyway.
    if(!showInteractiveStudio)openInteractiveStudio(undefined,true);
    else studioPage='interactive';
    // The editor mounts on the next tick.
    await studioTick();
    if(!depthOffers.applying(phone,run.token))return;
    const result=applyDepthCapture(run.offer);
    depthOffers.finish(phone,run.token,result);
    if(!result.ok)showToast(result.message,'warning');
  }
  import MediaPipeLearnHUD from './lib/components/MediaPipeLearnHUD.svelte';
  import MediaPipeLearnOverlay from './lib/components/MediaPipeLearnOverlay.svelte';
  import GridOverlay from './lib/components/GridOverlay.svelte';
  import ShortcutsOverlay from './lib/components/ShortcutsOverlay.svelte';
  import ConfirmPopover from './lib/components/ConfirmPopover.svelte';
  import MapAudioLab from './lib/workspaces/MapAudioLab.svelte';
  import PhoneScanInbox from './lib/components/PhoneScanInbox.svelte';
  import { handlePhoneScanMessage, loadPhoneScanLibrary, phoneScanCapability } from './lib/stores/phoneScans';
  import { keepRoomScanForRelief } from './lib/stores/roomScanRelief';
  import WelcomeModal from './lib/components/WelcomeModal.svelte';
  // EULAModal removed — no EULA in the open-source build.
  import UpdateModal from './lib/components/UpdateModal.svelte';
  import AddonOfferDialog from './lib/components/addons/AddonOfferDialog.svelte';
  import { warnIfOffline } from './lib/addons/addonAccess';
  import { updateModalOpen, leftSidebarTab } from './lib/stores/uiState';
  import { showToast } from './lib/stores/errorToast';
  import { maskEditingLayerId } from './lib/stores/maskEditing';
  import { clearMappingPointSelection, mappingCornerGroup, mappingMeshGroup, mappingPointSelection, meshGroupHas, selectMappingPoint } from './lib/stores/mappingPointSelection';
  import { linkSharedCorners, showAllOutlines, showOutlineNames, surfaceTestCards, toggleSurfaceTestCard } from './lib/stores/mappingTools';
  import { followCornerMove, layersAtPoint } from './lib/utils/mappingSeams';
  import { arrowDirection, classifyKeyTarget, meshPointsMovedBy, planMappingArrowKey } from './lib/utils/mappingNudge';
  import { advanceDragTravel, beginDragTravel, dragTravelNormalized, type DragTravel } from './lib/utils/mappingSnap';
  import { dragCanvasPoint, dragQuadPoint, moveBezierAnchor, moveBezierHandle } from './lib/utils/warpDrag';
  import { layerUsesPerspective, quadInverse, quadPoint } from './lib/utils/layerQuad';
  import { guardAltRelease, noteAltArrow } from './lib/utils/altArrowGuard';
  import { paintMaskLayerId } from './lib/stores/paintMaskTool';
  import PaintMaskOverlay from './lib/components/PaintMaskOverlay.svelte';
  import { compositions, resetProjectOwnedStores } from './lib/stores/layers';
  import { EDGE_LOOKS } from './lib/looks/edgeLookCatalog';
  import { automatedRecalls, project, selectedLayer, selectedLayerIds, selectedLinesLayer, selectedLineElement, selectedLightPaintingLayer, selectedAdvLightPaintingLayer, selectedTextLayer, selectedSVGLayer, selectedMediaLayer, selectedSplatLayer, selectedModel3DLayer, selectedPixelFXLayer, selectedGPULayer, selectedGroupLayer, setHistoryCallback, flushPendingHistorySnapshot, isProjectFileData } from './lib/stores/layers';
  import { layerSides, startLinkedLinesSync } from './lib/lines/linkedLines';
  import { installSvgFileDrop } from './lib/svg/svgFileDrop';
  import LooksTray from './lib/components/LooksTray.svelte';
  import LooksIcon from './lib/components/LooksIcon.svelte';
  import { looksTrayOpen } from './lib/stores/looksTray';
  import { keyframeTimeline, keyframeTrayOpen } from './lib/stores/keyframeTimeline';
  import { beginHistoryRestore, endHistoryRestore, cancelPendingHistorySnapshot, setProjectReplacedCallback, amendLastHistoryStep, hasPendingHistorySnapshot, noteLiveChange } from './lib/stores/historyHooks';
  import { isProjectDirty, projectSettingsSections, recallSectionSignature, withRecallsAsSaved, type ProjectDirtySnapshot, type RecallSection } from './lib/stores/projectDirty';
  import { musicStudio } from './lib/music/musicStudioStore';
  import { releaseNativeLibraryPrerolls } from './lib/sync/nativeRendererSync';
  import { stage3dScene } from './lib/stage3d/store';
  import { showTimeline, setShowTransitionSink, parkedShowDoc } from './lib/stores/showTimeline';
  import { handleShowKeydown } from './lib/show/showKeyboard';
  import { installShowTrackRuntime } from './lib/show/tracks/showTrackRuntime';
  import { installTimelineLines } from './lib/timeline/lines/timelineLines';
  import { installVjTimelineRecorder } from './lib/timeline/vjRecord/vjTimelineRecorder';
  import { installSignalBus } from './lib/control/signalBusRuntime';
  import { receiveLiveInput, pencilFromStroke, onLiveInput } from './lib/control/liveInput';
  import { routeIpadStageInput } from './lib/interactive/ipadStageInput';
  import { playOnCanvas } from './lib/interactive/playOnCanvas';
  import { sceneFromScan } from './lib/scene3d/stageFromScan';
  import { startInteractiveStageFollow } from './lib/stores/layers';
  import InteractivePlayOverlay from './lib/components/InteractivePlayOverlay.svelte';
  import { planRemoteBounce, readRemoteBounce } from './lib/sync/remoteLightBounce';
  import { setPencilSignal } from './lib/control/signalBusSources';
  import ShowPadView from './lib/components/showpad/ShowPadView.svelte';
  import SignalBusUi from './lib/components/control/SignalBusUi.svelte';
  import { spaceTransport } from './lib/input/spaceTransport';
  import PatternEditorHost from './lib/components/patterns/PatternEditorHost.svelte';
  import { patchMatrix, togglePatchMatrix } from './lib/control/signalBusUi';
  import { installTimelineSound } from './lib/timeline/sound/soundEngine';
  import { installTakeoverRuntime } from './lib/show/takeover/takeoverRuntime';
  import { installEditorRehearsal } from './lib/show/rehearsal/editorRehearsal';
  import { installShowControl, showRuntimeHooks } from './lib/show/showControlRuntime';
  import { hydrateShowControl, serializeShowControl } from './lib/show/showControlPersistence';
  import { cueList } from './lib/show/cueList';
  import {
    installPromptSuppression,
    isShowModeLaunch,
    launchConfig,
    promptsSuppressed,
  } from './lib/show/showStartup';
  import { startInstallRuntime } from './lib/install/installRuntime';
  import { compositionTransition } from './lib/stores/compositionTransition';
  import { layerSequencer } from './lib/stores/layerSequencer';
  import { NATIVE_ENGINE_ONLY, settings, outputFrozen } from './lib/stores/settings';
  import { showState } from './lib/show/showState';
  import { liveOutput, LIVE_OUTPUT_FULLSCREEN_EVENT, LIVE_OUTPUT_WINDOW_EVENT, LIVE_OUTPUT_DISPLAY_MENU_EVENT } from './lib/stores/liveOutput';
  import { screenSetups } from './lib/stores/screenSetups';
  import OutputsButton from './lib/components/OutputsButton.svelte';
  import RigSetupModal from './lib/components/RigSetupModal.svelte';
  import VenueRigPrompt from './lib/components/VenueRigPrompt.svelte';
  import { startOutputsWatcher, registerMainOutput, mainOutputOpen, rigSetupOpen } from './lib/outputs/outputsLive';
  // The venue rig is the machine's: back on at launch, before any project
  // opens (a project whose screens differ then asks which to keep).
  screenSetups.restoreOnLaunch();
  import { mcpStore } from './lib/mcp/mcpStore';
  import { registerMcpHistoryHandlers } from './lib/mcp/mcpHistory';
  import { registerMcpProjectHandlers } from './lib/mcp/mcpProject';
  import McpActivityPill from './lib/components/McpActivityPill.svelte';
  import { checkForUpdate, type VersionCheckResult } from './lib/utils/versionCheck';
  import { fitToolbar } from './lib/utils/toolbarFit';
  import { isToolbarCaption } from './lib/utils/toolbarCaption';
  import { fitMenuHeight } from './lib/utils/menuFit';
  import { startRecording as startRec, formatRecordingDuration, type RecorderHandle } from './lib/recording/recorder';
  import RecordingSourcePicker from './lib/components/RecordingSourcePicker.svelte';
  import { vjClipLauncher, vjEditVersion, vjPhoneGridStructureId } from './lib/stores/vjClipLauncher';
  import { liveDeckValue, liveLayerValue } from './lib/audio/liveParams';
  import { mediaRelinkVersion, noteMediaRelinked } from './lib/stores/missingMedia';
  import { audioStore, audioBpm, audioManualBpm, isBeat } from './lib/stores/audio';
  // Side effect: the analyser follows clip audio when no live input runs.
  import './lib/audio/clipAudioFollow';
  // macros.ts registers a callback with midiRouter on import so
  // `vj:macro:N:value` MIDI messages route into the macro store. Pulled in
  // here to guarantee it runs at app boot, even if the VJ panel hasn't
  // been opened yet. Binding also used by newComposition() to reset.
  import { macros } from './lib/stores/macros';
  import { snapshots } from './lib/stores/snapshots';
  // Aliased import — `snapshots` is also used as a local variable name
  // elsewhere in this file. Aliased *Store import for use inside
  // reactive blocks like syncVJClips.
  import { snapshots as snapshotsStore } from './lib/stores/snapshots';
  import { mediaLibrary } from './lib/stores/media';
  import { createAssetRefFromGeneratedBlob, type AssetRef } from './lib/storage/assetRegistry';
  import {
    defaultPhoneVisionCapabilities,
    defaultPhoneVisionState,
    phoneVision,
    type PhoneVisionAuraPreset,
    type PhoneVisionCalibrationPoint,
    type PhoneVisionCapabilities,
    type PhoneVisionCaptureProfile,
    type PhoneVisionDepthPipeline,
    type PhoneVisionNativeFrame,
    type PhoneVisionNativeRasterSample,
    type PhoneVisionPointCloudPreset,
    type PhoneVisionSegmentationPipeline,
  } from './lib/stores/phoneVision';
  import { PHONE_FEED_LABELS, phoneFeedKeyFromOffer, phoneFeedMediaId, phoneFeedUri, setPhoneFeedStopHandler } from './lib/mobile/phoneFeeds';
  import { PhoneFeedReceiver, type PhoneFeedSessionView } from './lib/mobile/phoneFeedReceiver';
  import { canvasScaler, phoneFeedThumbnail, trackFrameSource } from './lib/mobile/phoneFeedPump';
  import { phoneFeedCoreSink, phoneFeedSlotEdge } from './lib/mobile/phoneFeedCore';
  import { history, canUndo, canRedo, outputHistoryPatch, showHistoryRestore, type HistorySnapshot } from './lib/stores/history';
  import { selectedScreenId, selectedScreenMaskId, screenMaskPlacing } from './lib/stores/screens';
  import { clearAutosaveSnapshot, findAutosave, hasAutosave, readAutosave, writeAutosave } from './lib/storage/autosaveStore';
  import { createAutosaveGate } from './lib/storage/autosaveGate';
  import { recentFiles } from './lib/stores/recentFiles';
  import { initLicense, destroyLicense } from './lib/stores/license';
  import { startUpdateChecker, stopUpdateChecker } from './lib/stores/updateChecker';
  import { signalCodeReady } from './lib/stores/codeUpdate';
  import { startAutoEngine, stopAutoEngine } from './lib/audio/autoEngine';
  import { startMusicMotionEngine, stopMusicMotionEngine } from './lib/audio/musicMotionEngine';
  import { linesStore, linesDrawingModeForTool, createDrawnLineShape } from './lib/stores/lines';
  import { startInterfaceScale } from './lib/stores/interfaceScale';
  import { startTranslation } from './lib/i18n';
  import { loadShadersFromServer, loadCloudShadersFromDisk, shaderLibrary } from './lib/stores/shaderLibrary';
  import { mediaTrayShaders } from './lib/stores/mediaTrayShaders';
  import {
    getNativeRendererStatus,
    setNativeEditorPreviewOverlay,
    type NativeEditorPreviewOverlay,
    type NativeEditorPreviewOverlayHandle,
    type NativeEditorPreviewOverlayPoint,
  } from './lib/api/native-renderer';
  import { nativeGpuInfo, shouldShowIntegratedGpuBanner } from './lib/gpuWarning';
  import {
    nativeRendererRuntime,
    type NativeRendererRuntimeState,
  } from './lib/stores/nativeRenderer';
  import { startSpoutScanner, stopSpoutScanner } from './lib/stores/spout';
  import { preloadShaderLibrary, populateShaderListForSync } from './lib/preload';
  import { invoke, isMac, isLinux, isDesktopApp, openExternalUrl, onElectronEvent } from './lib/bridge';
  import LinuxGpuNotice from './lib/components/LinuxGpuNotice.svelte';
  import {
    DEFAULT_REMOTE_HTTP_PORT,
    DEFAULT_REMOTE_WS_PORT,
    PAIRING_QUERY_PARAM,
    formatPairingCode,
    getRemotePairingInfo,
    localServerFetch,
    resetRemotePairing,
    withPairingToken,
  } from './lib/remote/remotePairing';
  import type { Point2D, BezierPoint, Layer, WarpCorners, MediaSource, LayerShapeParams, LayerShapeType, Project } from './lib/types';
  import { createDefaultCorners, generateUUID } from './lib/types';
  import { withOwnLineIds, duplicateLayerOwnLines } from './lib/utils/layerCopy';
  import {
    hitTestLineElements,
    lineElementCanvasPoints,
    lineElementToCanvas,
    canvasToLineElement,
    trimDuplicateTailPoints,
  } from './lib/lines/geometry';
  // qrcode is lazy-loaded inside generateQRCode() so it stays out of the
  // main App chunk — it's only needed when the mobile-connect panel opens.
  import { midiManager } from './lib/midi/midiManager';
  import { oscStore } from './lib/osc/oscStore';
  import { abletonBridge } from './lib/ableton/abletonBridge';
  import { dmxStore } from './lib/dmx/dmxStore';
  import { midiStore } from './lib/midi/midiStore';
  import { keyboardStore } from './lib/keyboard/keyboardStore';
  import { synthVisionStore, sessionClipCache, isfShaderCache } from './lib/stores/synthVision';
  import { modulationStore } from './lib/audio/modulation';
  import MidiDeviceSelector from './lib/components/MidiDeviceSelector.svelte';
  import MidiOverlay from './lib/components/MidiOverlay.svelte';
  import KeyboardOverlay from './lib/components/KeyboardOverlay.svelte';
  import LoadingOverlay from './lib/components/LoadingOverlay.svelte';
  import ToastContainer from './lib/components/ToastContainer.svelte';
  import PluginPausedCards from './lib/components/PluginPausedCards.svelte';
  import { installPluginWatch } from './lib/community/pluginWatch';
  // Director feature (disabled for this release — coming in a future update)
  // import DirectorPanel from './lib/components/DirectorPanel.svelte';
  // import { directorStore } from './lib/stores/director';
  import { fpsStore } from './lib/stores/fps';
  import { editorCanvasGeometry } from './lib/stores/editorCanvasGeometry';

  // Drawing mode for lines layers (connected to LinesPanel)
  let linesDrawingMode: 'none' | 'freehand' | 'pointClick' = 'none';
  let linesDrawingPoints: Point2D[] = [];
  /** Points taken back with undo while drawing, for redo (newest last). */
  let linesRedoPoints: Point2D[] = [];
  let isLinesDrawing = false;
  let nativePreviewOverlayRaf: number | null = null;
  let nativePreviewOverlaySignature = '';
  // Frameless window-control state (Windows/Linux, where the transparent
  // underlay window has no OS title bar).
  let winMaximized = false;
  // The maximise button follows the window, whether it was maximised from
  // here, by a double-click, a snap or the OS.
  onMount(() => {
    if (!isDesktopApp || isMac) return;
    const api = getRawElectronApi();
    void invoke<boolean>('win_is_maximized').then((value) => { winMaximized = !!value; }).catch(() => {});
    const stop = api?.on?.('win-maximized-changed', (value: unknown) => { winMaximized = !!value; });
    return () => { if (typeof stop === 'function') stop(); };
  });

  function presenterPoint(point: Point2D): NativeEditorPreviewOverlayPoint {
    return { x: point.x, y: 1 - point.y };
  }

  function appendPresenterSegment(
    lines: NativeEditorPreviewOverlayPoint[],
    a: Point2D,
    b: Point2D,
  ): void {
    lines.push(presenterPoint(a), presenterPoint(b));
  }

  function selectedLayerPresenterOverlay(): NativeEditorPreviewOverlay {
    const layer = get(selectedLayer);
    if (!layer?.corners || get(leftSidebarTab) === 'screens') {
      return { lines: [], points: [], handles: [] };
    }

    const corners = layer.corners;
    const lines: NativeEditorPreviewOverlayPoint[] = [];
    const points: NativeEditorPreviewOverlayPoint[] = [];
    const handles: NativeEditorPreviewOverlayHandle[] = [];
    if (layer.warpMode === 'mesh' && layer.meshGrid) {
      const rows = Math.max(0, Math.min(layer.meshGrid.rows, layer.meshGrid.points.length));
      const cols = Math.max(0, layer.meshGrid.cols);
      const warped: Point2D[][] = [];
      for (let row = 0; row < rows; row++) {
        const sourceRow = layer.meshGrid.points[row] ?? [];
        const outputRow: Point2D[] = [];
        for (let col = 0; col < Math.min(cols, sourceRow.length); col++) {
          const point = sourceRow[col];
          const screenPoint = warpPointThroughCorners(corners, point.x, point.y);
          outputRow.push(screenPoint);
          points.push(presenterPoint(screenPoint));
        }
        warped.push(outputRow);
      }
      for (let row = 0; row < warped.length; row++) {
        for (let col = 0; col + 1 < warped[row].length; col++) {
          appendPresenterSegment(lines, warped[row][col], warped[row][col + 1]);
        }
      }
      for (let row = 0; row + 1 < warped.length; row++) {
        const sharedCols = Math.min(warped[row].length, warped[row + 1].length);
        for (let col = 0; col < sharedCols; col++) {
          appendPresenterSegment(lines, warped[row][col], warped[row + 1][col]);
        }
      }
    } else {
      appendPresenterSegment(lines, corners.topLeft, corners.topRight);
      appendPresenterSegment(lines, corners.topRight, corners.bottomRight);
      appendPresenterSegment(lines, corners.bottomRight, corners.bottomLeft);
      appendPresenterSegment(lines, corners.bottomLeft, corners.topLeft);
      handles.push(
        { ...presenterPoint(corners.topLeft), kind: 'corner' },
        { ...presenterPoint(corners.topRight), kind: 'corner' },
        { ...presenterPoint(corners.bottomRight), kind: 'corner' },
        { ...presenterPoint(corners.bottomLeft), kind: 'corner' },
      );
    }

    const topMidpoint = {
      x: (corners.topLeft.x + corners.topRight.x) / 2,
      y: (corners.topLeft.y + corners.topRight.y) / 2,
    };
    const bottomMidpoint = {
      x: (corners.bottomLeft.x + corners.bottomRight.x) / 2,
      y: (corners.bottomLeft.y + corners.bottomRight.y) / 2,
    };
    const center = {
      x: (corners.topLeft.x + corners.topRight.x + corners.bottomLeft.x + corners.bottomRight.x) / 4,
      y: (corners.topLeft.y + corners.topRight.y + corners.bottomLeft.y + corners.bottomRight.y) / 4,
    };
    const topPresenter = presenterPoint(topMidpoint);
    const bottomPresenter = presenterPoint(bottomMidpoint);
    const leftPresenter = presenterPoint({
      x: (corners.topLeft.x + corners.bottomLeft.x) / 2,
      y: (corners.topLeft.y + corners.bottomLeft.y) / 2,
    });
    const rightPresenter = presenterPoint({
      x: (corners.topRight.x + corners.bottomRight.x) / 2,
      y: (corners.topRight.y + corners.bottomRight.y) / 2,
    });
    const rotatePoint = {
      x: topPresenter.x,
      y: topPresenter.y - 40 / Math.max(1, canvasHeight),
    };
    const scalePoint = {
      x: bottomPresenter.x,
      y: bottomPresenter.y + 40 / Math.max(1, canvasHeight),
    };
    const movePoint = layer.warpMode === 'mesh'
      ? {
          x: corners.topLeft.x - 30 / Math.max(1, canvasWidth),
          y: 1 - corners.topLeft.y - 30 / Math.max(1, canvasHeight),
        }
      : presenterPoint(center);

    lines.push(topPresenter, rotatePoint, bottomPresenter, scalePoint);
    handles.push(
      { ...topPresenter, kind: 'edge-horizontal' },
      { ...bottomPresenter, kind: 'edge-horizontal' },
      { ...leftPresenter, kind: 'edge-vertical' },
      { ...rightPresenter, kind: 'edge-vertical' },
      { ...movePoint, kind: 'move' },
      { ...rotatePoint, kind: 'rotate' },
      { ...scalePoint, kind: 'scale' },
    );
    return { lines, points, handles };
  }

  function scheduleNativePresenterOverlay(): void {
    if (nativePreviewOverlayRaf !== null || typeof requestAnimationFrame === 'undefined') return;
    nativePreviewOverlayRaf = requestAnimationFrame(() => {
      nativePreviewOverlayRaf = null;
      // The native preview is an underlay on both platforms now (macOS Metal
      // subview below the web content; Windows a top-level window behind the
      // transparent Electron window). Editor chrome therefore belongs entirely
      // to the DOM — controls, menus and modals share one z-order and hit-test
      // system — and the presenter supplies composite pixels only.
      const overlay = { lines: [], points: [], handles: [] };
      const signature = JSON.stringify(overlay);
      if (signature === nativePreviewOverlaySignature) return;
      nativePreviewOverlaySignature = signature;
      void setNativeEditorPreviewOverlay(overlay).catch(() => {
        nativePreviewOverlaySignature = '';
      });
    });
  }

  $: {
    void $selectedLayer;
    void $leftSidebarTab;
    void $nativeRendererRuntime.nativeEditorPreviewProductionReady;
    void canvasWidth;
    void canvasHeight;
    scheduleNativePresenterOverlay();
  }

  onDestroy(() => {
    if (nativePreviewOverlayRaf !== null) cancelAnimationFrame(nativePreviewOverlayRaf);
    nativePreviewOverlayRaf = null;
    nativePreviewOverlaySignature = '';
    void setNativeEditorPreviewOverlay({ lines: [], points: [], handles: [] }).catch(() => {});
  });

  // File menu state
  let fileMenuOpen = false;
  let currentFileHandle: any = null; // For Save functionality (remembers last saved location)

  let outputWindow: OutputWindow;
  let outputIsOpen = false;
  // 3D Stage Designer. Electron uses a separate BrowserWindow
  // (`?mode=stage-3d`) so the stage can live on an external monitor
  // while the editor remains available for performance. The pop-out
  // renders its own synced compositor and draws Stage 3D in that same
  // WebGL context, so LED screens sample the local composite texture
  // without a canvas/media bridge.
  let showStage3D = false;
  import {
    isWindowed,
    assignedDisplay,
    resolveDisplayForSurface,
    surfacesDisplacedBy,
    SURFACE_LABELS,
    displayForBounds,
    type DisplayInfo,
    type OutputSurface,
  } from './lib/output/displayAssignment';

  let stage3DWindowOpen = false;
  let projectionSimWindowOpen = false;
  // The editor owns the Map Sim scene that is saved with the project and
  // drives the native projector views; the pop-out edits the same scene.
  const stopProjectionSimSceneSync = startProjectionSimSceneSync('editor');
  onDestroy(() => stopProjectionSimSceneSync());
  /*
   * Output surfaces and the screens they compete for.
   *
   * Live Output, Stage Sim and Map Sim used to each resolve "first non-primary
   * display" independently, so with a projector AND a monitor they all landed on
   * the same one. Now each has an assignment, and when two share a screen they
   * take turns: opening one closes whoever is holding it. A surface set to
   * `windowed` opts out and floats beside the editor instead.
   */
  let cachedDisplays: DisplayInfo[] = [];

  async function refreshDisplays(): Promise<DisplayInfo[]> {
    if (!isDesktopApp) return [];
    try {
      cachedDisplays = (await invoke<DisplayInfo[]>('get_displays')) ?? [];
    } catch (e) {
      console.warn('[Displays] enumeration failed:', e);
    }
    return cachedDisplays;
  }

  function openSurfaces(): OutputSurface[] {
    const open: OutputSurface[] = [];
    if (outputIsOpen) open.push('liveOutput');
    if (stage3DWindowOpen) open.push('stageSim');
    if (projectionSimWindowOpen) open.push('mapSim');
    return open;
  }

  /** Close whatever is holding the screen this surface is about to take. */
  async function yieldDisplayFor(surface: OutputSurface) {
    const displays = await refreshDisplays();
    const assignments = $settings.output.displayAssignments;
    for (const other of surfacesDisplacedBy(displays, assignments, surface, openSurfaces())) {
      if (other === 'liveOutput') {
        closeOutputWindow();
      } else if (other === 'stageSim') {
        await invoke('stage3d_window_closing').catch(() => {});
        stage3DWindowOpen = false;
      } else if (other === 'mapSim') {
        await invoke('projection_sim_window_closing').catch(() => {});
        projectionSimWindowOpen = false;
      }
    }
  }

  /* Right-click menu state for the three output buttons. */
  let displayMenu: { surface: OutputSurface; x: number; y: number } | null = null;

  async function openDisplayMenu(event: MouseEvent, surface: OutputSurface) {
    if (!isDesktopApp) return;
    event.preventDefault();
    await refreshDisplays();
    displayMenu = { surface, x: event.clientX, y: event.clientY };
  }

  function chooseSurfaceTarget(surface: OutputSurface, target: number | 'windowed' | null) {
    settings.setDisplayAssignment(surface, target);
    displayMenu = null;
  }

  /*
   * Remember where the user dragged a sim window. Main reports the bounds when
   * the window settles or closes; mapping the centre back to a display is what
   * makes "put it here and keep it here" work across launches.
   */
  function handleSimWindowMoved(payload: { surface?: string; bounds?: { x: number; y: number; width: number; height: number } }) {
    const surface = payload?.surface as OutputSurface | undefined;
    const bounds = payload?.bounds;
    if (!surface || !bounds || !cachedDisplays.length) return;
    // A window the user parked as a floating one should stay floating.
    if (isWindowed($settings.output.displayAssignments, surface)) return;
    const display = displayForBounds(cachedDisplays, bounds);
    if (display && $settings.output.displayAssignments[surface] !== display.id) {
      settings.setDisplayAssignment(surface, display.id);
    }
  }

  async function openStage3D() {
    if (isDesktopApp) {
      // Toggle: a second click on the button that owns the screen closes it.
      if (stage3DWindowOpen) {
        await invoke('stage3d_window_closing').catch(() => {});
        stage3DWindowOpen = false;
        return;
      }
      try {
        await yieldDisplayFor('stageSim');
        const displays = await refreshDisplays();
        const assignments = $settings.output.displayAssignments;
        const target = isWindowed(assignments, 'stageSim')
          ? null
          : resolveDisplayForSurface(displays, assignments, 'stageSim');
        await invoke('open_stage3d_window', { displayId: target?.id ?? null, explicit: !!assignedDisplay(displays, assignments, 'stageSim') });
        stage3DWindowOpen = true;
        return;
      } catch (e) {
        console.warn('[Stage3D] IPC open failed, falling back to overlay:', e);
      }
    }
    showStage3D = true;
  }

  async function openProjectionSim() {
    if (isDesktopApp) {
      if (projectionSimWindowOpen) {
        await invoke('projection_sim_window_closing').catch(() => {});
        projectionSimWindowOpen = false;
        return;
      }
      try {
        await yieldDisplayFor('mapSim');
        const displays = await refreshDisplays();
        const assignments = $settings.output.displayAssignments;
        const target = isWindowed(assignments, 'mapSim')
          ? null
          : resolveDisplayForSurface(displays, assignments, 'mapSim');
        await invoke('open_projection_sim_window', { displayId: target?.id ?? null, explicit: !!assignedDisplay(displays, assignments, 'mapSim') });
        projectionSimWindowOpen = true;
        return;
      } catch (e) {
        console.warn('[ProjectionSim] IPC open failed, falling back to overlay:', e);
      }
    }
    workspace.openProjectionSim();
  }

  let stage3dWindowPoll: ReturnType<typeof setInterval> | null = null;
  $: if (isDesktopApp && stage3DWindowOpen && !stage3dWindowPoll) {
    stage3dWindowPoll = setInterval(async () => {
      try {
        const open = await invoke<boolean>('stage3d_is_open');
        if (!open) stage3DWindowOpen = false;
      } catch {
        stage3DWindowOpen = false;
      }
    }, 1000);
  }
  $: if ((!isDesktopApp || !stage3DWindowOpen) && stage3dWindowPoll) {
    clearInterval(stage3dWindowPoll);
    stage3dWindowPoll = null;
  }
  let projectionSimWindowPoll: ReturnType<typeof setInterval> | null = null;
  $: if (isDesktopApp && projectionSimWindowOpen && !projectionSimWindowPoll) {
    projectionSimWindowPoll = setInterval(async () => {
      try {
        const open = await invoke<boolean>('projection_sim_is_open');
        if (!open) projectionSimWindowOpen = false;
      } catch {
        projectionSimWindowOpen = false;
      }
    }, 1000);
  }
  $: if ((!isDesktopApp || !projectionSimWindowOpen) && projectionSimWindowPoll) {
    clearInterval(projectionSimWindowPoll);
    projectionSimWindowPoll = null;
  }
  let canvasComponent: Canvas | null = null;

  // Composite mirror handle for the in-editor projection simulator. Held
  // only while the sim workspace is open so the snapshot pump is free the
  // rest of the time.
  let projectionSimMirror: import('$lib/sync/nativeCompositeMirror').CompositeMirrorHandle | null = null;
  $: if (nativePrimaryRenderer && $workspace === 'projection-sim' && !projectionSimMirror) {
    void import('$lib/sync/nativeCompositeMirror').then(({ acquireNativeCompositeMirror }) => {
      if ($workspace === 'projection-sim' && !projectionSimMirror) {
        projectionSimMirror = acquireNativeCompositeMirror({ maxDim: 960, fps: 24 });
      }
    });
  } else if ($workspace !== 'projection-sim' && projectionSimMirror) {
    projectionSimMirror.release();
    projectionSimMirror = null;
  }
  // Phase 3.0 bridge: bound when experimental.editorWebGPU is on so
  // we can push the WebGL canvas reference into it after both
  // components mount. See the WebGPUCanvas mount block for the
  // explicit push.
  let webgpuBridgeComponent: WebGPUCanvas | null = null;
  let lastReactiveBridgeSource: HTMLCanvasElement | null = null;
  let lastReactiveBridge: WebGPUCanvas | null = null;
  let nativePrimaryRenderer = false;
  let nativePreviewGlassActive = false;
  // VJ mode in full-native punches a transparent hole in its overlay for the
  // Metal underlay; the editor DOM must not bleed through that hole.
  let vjNativeUnderlayActive = false;
  $: nativePrimaryRenderer = isDesktopApp && NATIVE_ENGINE_ONLY;
  $: vjNativeUnderlayActive = nativePrimaryRenderer && $vjClipLauncher.isOpen && !$vjStageEdit;
  $: if ($vjStageEdit && $vjClipLauncher.isOpen && !$vjClipLauncher.stageMode) vjStageEdit.set(false);
  $: nativePreviewGlassActive = !!(
    nativePrimaryRenderer
    && $nativeRendererRuntime.running
    && $nativeRendererRuntime.backendReady
    && $nativeRendererRuntime.sharedTextureOutputExportReady
    && $nativeRendererRuntime.readinessChecks
      ?.find((check) => check.id === 'native-editor-preview-frame-source')
      ?.ok === true
  );
  $: if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('native-primary-presenter', nativePreviewGlassActive);
    document.body.classList.toggle('native-primary-presenter', nativePreviewGlassActive);
  }
  $: if (!nativePrimaryRenderer && $settings.experimental?.editorWebGPU && !showStage3D && canvasComponent && webgpuBridgeComponent) {
    const source = canvasComponent.getCanvas?.();
    if (source && (source !== lastReactiveBridgeSource || webgpuBridgeComponent !== lastReactiveBridge)) {
      webgpuBridgeComponent.setSourceCanvas(source);
      lastReactiveBridgeSource = source;
      lastReactiveBridge = webgpuBridgeComponent;
    }
  }

  // GPU info state (populated after engine init)
  let gpuInfo: { renderer: string; vendor: string; isIntegrated: boolean } | null = null;
  // Persisted "user has seen the integrated-GPU warning" flag.
  // Linux with the render core on a software rasterizer: check the machine
  // once per launch and say what to do (LinuxGpuNotice).
  let linuxGpuNoticeDone = false;
  // The notice waits for the loading splash to finish fading, then comes
  // before the welcome screen (which is held back until it closes).
  let splashGone = false;
  // Dev only: `window.dispatchEvent(new CustomEvent('ga-preview-linux-gpu-notice', { detail: setup }))`
  // shows the notice with a sample setup on any OS.
  let linuxGpuNoticePreview: import('$lib/linuxGpuSetup').LinuxGpuSetup | null = null;
  $: showLinuxGpuNotice = splashGone && (!!linuxGpuNoticePreview
    || (isDesktopApp && isLinux && !linuxGpuNoticeDone && $nativeRendererRuntime.adapterIsSoftware));
  const INTEGRATED_GPU_BANNER_DISMISSED_KEY = 'ga.integratedGpuBannerDismissed';
  let showIntegratedGpuBanner = false;
  function dismissIntegratedGpuBanner(persist: boolean) {
    showIntegratedGpuBanner = false;
    if (persist && typeof window !== 'undefined') {
      try { window.localStorage?.setItem(INTEGRATED_GPU_BANNER_DISMISSED_KEY, '1'); } catch { /* */ }
    }
  }
  /*
   * Show the OUTPUT frame rate whenever the native core is rendering.
   *
   * This counter used to report the editor's own render loop and label it "UI",
   * which was honest but not useful: with the core owning rendering, the
   * editor's loop rate says nothing about what actually reaches a projector.
   * state.outputFps is measured from the core's presented-frame counter, so it
   * is the real figure. The UI rate is kept in the tooltip, since a stalled
   * editor is still worth being able to see.
   *
   * It falls back to the UI rate for the first poll or two, while the frame
   * delta has no interval to measure over -- better a briefly stale honest
   * number than a fabricated one.
   */
  function fpsCounterLabel(state: NativeRendererRuntimeState, fps: number): string {
    const nativeOwns = state.driverMode !== 'offline' || nativePrimaryRenderer;
    if (!nativeOwns) return `${fps} FPS`;
    const out = state.outputFps;
    return Number.isFinite(out ?? NaN) ? `${Math.round(out as number)} FPS` : `UI ${fps} FPS`;
  }
  function fpsCounterTitle(state: NativeRendererRuntimeState): string {
    if (state.driverMode === 'offline' && !nativePrimaryRenderer) return 'Editor render loop frame rate';
    const out = state.outputFps;
    const nativeMs = Number.isFinite(state.averageGpuMs ?? NaN)
      ? ` Native GPU average: ${Number(state.averageGpuMs).toFixed(2)} ms.`
      : '';
    if (Number.isFinite(out ?? NaN)) {
      return `Output frame rate, measured from frames presented by the native render core.${nativeMs}`;
    }
    return `Editor UI refresh rate. Waiting on the first output measurement from the native core.${nativeMs}`;
  }
  async function checkGPU() {
    // First try native render-core status (this is the real GPU for native shader rendering)
    let nativeAdapterIsSoftware = false;
    try {
      const status = await getNativeRendererStatus();
      const info = nativeGpuInfo(status);
      if (info) {
        gpuInfo = info;
        nativeAdapterIsSoftware = !!status?.adapter_is_software;
        console.log(`[GPU] Native ${status.backend ?? 'render-core'} renderer on: ${info.renderer} (${status.native_caps?.adapter_device_type ?? (info.isIntegrated ? 'integrated' : 'discrete')})`);
      }
    } catch (_) {
      if (nativePrimaryRenderer) {
        gpuInfo = { renderer: 'Native renderer unavailable', vendor: 'Native', isIntegrated: false };
        return;
      }
    }

    // Non-native builds can still read from the browser engine.
    if (!gpuInfo) {
      const engine = canvasComponent?.getEngine();
      if (engine) {
        gpuInfo = engine.getGPUInfo();
      }
    }
    // Surface a one-time warning if running on integrated / software
    // graphics. Routes the user to Settings → Performance. This used to sit
    // after an early return on the native path, so Pro never showed it.
    if (typeof window !== 'undefined') {
      let dismissed = false;
      try { dismissed = !!window.localStorage?.getItem(INTEGRATED_GPU_BANNER_DISMISSED_KEY); } catch { /* */ }
      if (shouldShowIntegratedGpuBanner(gpuInfo, { dismissed, isLinux, adapterIsSoftware: nativeAdapterIsSoftware })) {
        showIntegratedGpuBanner = true;
      }
    }
  }
  // Check GPU after a short delay to let native renderer initialize
  $: if (canvasComponent) { setTimeout(checkGPU, 2000); }

  // Output rotation / crop / cursor used to live as local component state
  // here. Moved into $settings.output so they auto-sync to the output window
  // via the existing BroadcastChannel and apply via CSS on the output canvas.
  // SettingsPanel now reads/writes them directly through the settings store.
  let showOutputSettings = false;

  // Audio input picker state moved into AudioInputPicker.svelte component.

  // Mask editing state
  // -- Anchor dragging --
  // Tracks which anchor across which sub-polygon is currently being dragged.
  let draggingMaskAnchor: { shapeIndex: number; pointIndex: number } | null = null;
  // -- Bezier handle dragging --
  // Tracks which cpIn/cpOut handle is being dragged.
  let draggingMaskHandle: { shapeIndex: number; pointIndex: number; which: 'cpIn' | 'cpOut' } | null = null;
  // The mask point as it was at the press. A drag moves it from there by
  // the pointer's travel (pointDragTravel), so grabbing it never moves it.
  let maskDragStart: BezierPoint | null = null;
  // -- Pen-tool draft --
  // While the user is mid-mousedown on empty canvas we hold the future anchor
  // here and watch for drag distance > DRAG_BEND_THRESHOLD to decide between
  // a sharp corner and a smooth bezier point (Illustrator-style).
  type MaskPenDraft = {
    anchor: Point2D;       // Normalized 0-1 UV
    anchorPx: { x: number; y: number }; // Pixel position of anchor (fixed at mousedown)
    dragPx: { x: number; y: number };   // Current pixel position (tracks during drag)
    isCurve: boolean;      // Set once drag distance exceeds threshold
  };
  let maskPenDraft: MaskPenDraft | null = null;
  const MASK_DRAG_BEND_THRESHOLD = 6; // px

  // -- Pen tool mode for closed shapes --
  // Mirrors the CustomShapeHandles pen toolbar. `edit` is the default
  // (drag anchors, drag handles); `add` lets the user click an edge to
  // insert a knot mid-segment; `remove` lets the user delete an anchor
  // with a left-click (vs. having to right-click). Per-shape Edit button
  // in LayerPanel flips this to `edit` so the toolbar appears even when
  // the user re-enters edit mode after closing all shapes.
  let maskPenMode: 'edit' | 'add' | 'remove' = 'edit';
  // Add and Remove only act on closed shapes, and their toolbar stays hidden
  // until a shape is closed. A mode left over from an earlier mask turned
  // every click on a new one into a silent no-op, so each mask editing session
  // starts in Edit, and without a closed shape the pen always draws.
  let maskPenModeTarget: string | null = null;
  // The paint brush is armed on one layer; selecting another disarms it.
  $: if ($paintMaskLayerId && $selectedLayer?.id !== $paintMaskLayerId) paintMaskLayerId.set(null);

  $: if (($maskEditingLayerId ?? null) !== maskPenModeTarget) {
    maskPenModeTarget = $maskEditingLayerId ?? null;
    maskPenMode = 'edit';
  }
  function activeMaskPenMode(): 'edit' | 'add' | 'remove' {
    return $selectedLayer?.mask?.shapes?.some((shape) => shape.closed) ? maskPenMode : 'edit';
  }
  // Currently-hovered edge index keyed by shape, for add-mode visual.
  // -1 means "no edge under cursor."
  let maskHoverShapeIdx: number = -1;
  let maskHoverEdgeIdx: number = -1;
  let maskHoverPx: { x: number; y: number } = { x: 0, y: 0 };
  const MASK_EDGE_HIT_THRESHOLD = 10; // px

  let shapeWarpModeEnabled = false;
  let draggingShapeControlPointIndex: number | null = null;
  // The shape warp point (layer UV) as it was at the press.
  let shapeControlDragStart: Point2D | null = null;
  // Pointer travel of a shape warp or mask point drag since the press
  // (Shift: a tenth as far; see utils/mappingSnap.ts).
  let pointDragTravel: DragTravel | null = null;
  let shapeWarpOverlayEl: SVGSVGElement;
  let layerShapeControlPoints: Point2D[] = [];

  let viewportEl: HTMLDivElement;
  /** The Interactive layer played on the canvas (Play on canvas), while it is there and shown. */
  $: playLayer = $playOnCanvas ? $project.layers.find((l) => l.id === $playOnCanvas && l.visible !== false && !!l.source?.effectSource?.interactiveScene) : undefined;
  let viewportWidth = 800;
  let viewportHeight = 600;

  // Canvas.svelte owns editor geometry. These overlays use the layout-space
  // half of the same revision that positions the native Metal presenter.
  $: canvasAspect = ($project.width || 1920) / ($project.height || 1080);
  $: viewportAspect = viewportWidth / viewportHeight;
  $: canvasWidth = $editorCanvasGeometry?.layoutWidth ?? (viewportAspect > canvasAspect
    ? viewportHeight * canvasAspect
    : viewportWidth);
  $: canvasHeight = $editorCanvasGeometry?.layoutHeight ?? (viewportAspect > canvasAspect
    ? viewportHeight
    : viewportWidth / canvasAspect);
  $: canvasOffsetX = $editorCanvasGeometry?.layoutX ?? (viewportWidth - canvasWidth) / 2;
  $: canvasOffsetY = $editorCanvasGeometry?.layoutY ?? (viewportHeight - canvasHeight) / 2;

  // Recalculate viewport size when keyframe tray opens/closes.
  // Subscribe directly instead of using $: reactive block, because $keyframeTimeline
  // updates at 60Hz during playback and Svelte re-evaluates every $: block that
  // reads the store — even if we only care about .isOpen.
  {
    let lastOpen: boolean | null = null;
    keyframeTimeline.subscribe(s => {
      if (lastOpen !== null && lastOpen !== s.isOpen) {
        requestAnimationFrame(() => updateViewportSize());
        setTimeout(() => updateViewportSize(), 350);
      }
      lastOpen = s.isOpen;
    });
  }

  // The canvas tools (zoom, Snap, Grid, Loupe…) fold behind a gear in the
  // corner of the mapping view; open or closed is remembered.
  const CANVAS_TOOLS_KEY = 'ghost-arcade_canvas_tools_open';
  let canvasToolsOpen = (() => { try { return localStorage.getItem(CANVAS_TOOLS_KEY) === '1'; } catch { return false; } })();
  function toggleCanvasTools() {
    canvasToolsOpen = !canvasToolsOpen;
    try { localStorage.setItem(CANVAS_TOOLS_KEY, canvasToolsOpen ? '1' : '0'); } catch { /* private window */ }
  }

  // Viewport pan/zoom state
  let viewportZoom = 1;
  let viewportPanX = 0;
  let viewportPanY = 0;
  let isPanning = false;
  let panStartX = 0;
  let panStartY = 0;
  let panStartPanX = 0;
  let panStartPanY = 0;
  let isSpacePressed = false;

  /**
   * Does the show transport own the spacebar right now?
   *
   * True only while the show tray is genuinely the thing on screen: mapping
   * workspace, tray open, no full-screen takeover (VJ / Stage Designer /
   * projection sim) and no modal in front of it. Everywhere else Space keeps
   * its original job of arming canvas panning.
   *
   * The typing guard is NOT here — the caller checks the event target,
   * because only it can see what was focused.
   */
  function showTransportOwnsSpace(): boolean {
    if (!$showTimeline.isOpen) return false;
    // ShowTimeline.svelte force-closes itself when the VJ panel opens, but
    // check anyway so the two can never disagree for a frame.
    if ($vjClipLauncher.isOpen) return false;
    // 'main' is the mapping workspace; 'vj' / 'stage' / 'projection-sim' are
    // full-screen takeovers with their own key handling.
    if ($workspace !== 'main') return false;
    if (
      showSettings ||
      showShortcutHelp ||
      showOfflineRender ||
      showVideoConverter ||
      showProjectMedia ||
      showWelcome ||
      showCloseModal ||
      showRecoveryModal ||
      showNewProjectModal ||
      showMobileInfo ||
      showOutputSettings
    ) {
      return false;
    }
    // Anything that opened a native <dialog> or an ARIA modal on top.
    if (typeof document !== 'undefined' && document.querySelector('dialog[open], [aria-modal="true"]')) {
      return false;
    }
    return true;
  }

  // Light painting draw mode toggle — when off, warp/mesh handles are accessible
  let lpDrawingEnabled = true;

  // Path-edit state shared between the overlay LightPaintingPanel
  // (renders handles into the viewport SVG) and the sidebar
  // LightPaintingPanel (owns the toggle UI). Both instances bind: to
  // these so toggling Edit Path in the sidebar reaches the overlay's
  // {#if isPathEditMode ...} block.
  let lpIsPathEditMode = false;
  let lpPathEditTool: 'move' | 'delete' | 'insert' = 'move';
  let lpPathEditShowAllRawPoints = false;

  // Check if we're on mobile route
  let isMobile = false;

  // First-run welcome modal (EULA gate removed in OSS build)
  let showWelcome = false;
  // Offline render-to-video modal. File menu → "Render to Video…"
  // toggles this; the modal owns its own progress + cancel flow via
  // the offlineRender store.
  let showOfflineRender = false;
  let showVideoConverter = false;
  let showProjectMedia = false;
  // File → Export Package…: the show and its media in one .zip.
  let showProjectPackage = false;
  // File → Export for iPad…: the show as one .ghostshow for the iPad app.
  let showIpadExport = false;

  /** File → Open Package…: unpack a package and open the project in it.
   *  `zipPath` is a package already picked (File → Open on a .zip). */
  async function openProjectPackage(zipPath?: string) {
    fileMenuOpen = false;
    try {
      const unpacked = await getRawElectronApi().invoke('open_project_package', zipPath ? { zipPath } : {});
      if (unpacked?.canceled || !unpacked?.projectPath) return;
      if (!(await openProjectAtPath(unpacked.projectPath))) {
        alert('The package unpacked, but its project could not be opened.');
        return;
      }
      showToast(`Unpacked to ${unpacked.folder}`, 'info');
    } catch (err: any) {
      alert(`Could not open the package: ${err?.message || err}`);
    }
  }

  function applyMediaRelinks(json: string) {
    const sep = currentProjectPath?.includes('\\') ? '\\' : '/';
    const dir = currentProjectPath?.substring(0, currentProjectPath.lastIndexOf(sep) + 1);
    vjClipLauncher.stopAll();
    if (!project.importProjectJSON(json, dir)) throw new Error('Could not reload the relinked project.');
    noteMediaRelinked();
  }

  /**
   * Say what opening a project found about its media: files that moved and
   * were found in their new place (an unsaved change until the project is
   * saved), and files that could not be found.
   */
  function reportOpenedMedia(media: { moved?: string[]; missing?: string[]; icloud?: string[] } | null | undefined) {
    const moved = media?.moved?.length ?? 0;
    const missing = media?.missing?.length ?? 0;
    const inIcloud = media?.icloud?.length ?? 0;
    if (moved) noteMediaRelinked();
    if (inIcloud) {
      // Not lost: iCloud keeps only a stub until a file is downloaded, and the
      // download has been started.
      const names = media!.icloud!.slice(0, 3).join(', ') + (inIcloud > 3 ? ` and ${inIcloud - 3} more` : '');
      showToast(
        `${inIcloud} media file${inIcloud === 1 ? ' is' : 's are'} in iCloud and not downloaded to this Mac yet (${names}). `
          + `${inIcloud === 1 ? 'It is' : 'They are'} downloading now. If ${inIcloud === 1 ? 'it does' : 'any do'} not appear once downloaded, reopen the project.`,
        'warning',
      );
    }
    if (missing) {
      showToast(
        `${missing} media file${missing === 1 ? ' is' : 's are'} missing${moved ? ` (${moved} found in a new place)` : ''}. File → Project media… can find ${missing === 1 ? 'it' : 'them'}.`,
        'warning',
      );
    } else if (moved) {
      showToast(`Found ${moved} media file${moved === 1 ? '' : 's'} in a new place. Save the project to keep ${moved === 1 ? 'it' : 'them'}.`, 'info');
    }
  }

  // Keyboard shortcut help overlay
  let showShortcutHelp = false;

  // App version baked in at build time from package.json (see vite.config.ts).
  // Auto-tracks the actual shipped version so the footer pill never
  // drifts from package.json.
  const appVersion: string = (typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '?');
  // Background update check — quietly polls GitHub Releases once on
  // startup (rate-limited to once / 24 h locally) and stores the
  // result. The footer version label turns into a "→ vX.Y.Z available"
  // link when an upgrade exists. Settings panel exposes a manual
  // "Check now" button for users who want to force a fresh check.
  let versionInfo: VersionCheckResult | null = null;
  let versionCheckInFlight = false;
  async function runVersionCheck(force = false) {
    if (versionCheckInFlight) return;
    versionCheckInFlight = true;
    try {
      versionInfo = await checkForUpdate({ force });
    } catch (err) {
      console.warn('[VersionCheck] failed:', err);
    } finally {
      versionCheckInFlight = false;
    }
  }

  // VJ Preset name for saving from mapping mode
  let vjPresetName = '';
  // PresetTray bottom drawer open flag, controlled by the status bar's
  // "Presets" pill and ⌘P. Bound to PresetTray so the existing toggle
  // button inside it stays in sync.
  let presetTrayOpen = false;
  // ⌘P / ⌘B / ⌘K open the Presets, Sequencer and Keyframes trays (the old
  // bottom dock's shortcuts; it listened only while it was mounted).
  function onTrayShortcut(e: KeyboardEvent) {
    if (vjNativeUnderlayActive || $vjStageEdit) return;
    const tray = trayShortcut(e);
    if (!tray) return;
    e.preventDefault();
    if (tray === 'presets') presetTrayOpen = !presetTrayOpen;
    else if (tray === 'sequencer') layerSequencer.toggleOpen();
    else keyframeTimeline.toggleOpen();
  }
  onMount(() => {
    window.addEventListener('keydown', onTrayShortcut);
    return () => window.removeEventListener('keydown', onTrayShortcut);
  });
  // VJ MAP sub-mode: surface the mapping-preset tray above the VJ overlay
  // so presets can be dragged into the deck. Auto-open on entry; the
  // user's pill toggle still works to tuck it away.
  $: vjMapPresetDragActive = $vjClipLauncher.isOpen && $vjClipLauncher.mapMode;
  let _prevVjMapPresetDrag = false;
  $: {
    if (vjMapPresetDragActive && !_prevVjMapPresetDrag) presetTrayOpen = true;
    _prevVjMapPresetDrag = vjMapPresetDragActive;
  }

  // The four bottom trays (Presets, Sequencer, Keyframes, Show) share one
  // fixed slot above the dock, and the viewport only reserves room for one
  // of them, so they are exclusive: opening one closes the others. Before,
  // the Show tray could sit on top of Presets and hide its "+ Save".
  type BottomTray = 'presets' | 'sequencer' | 'keyframes' | 'show' | 'looks';
  let _prevBottomTrays: Record<BottomTray, boolean> = { presets: false, sequencer: false, keyframes: false, show: false, looks: false };
  $: {
    const open: Record<BottomTray, boolean> = {
      presets: presetTrayOpen,
      sequencer: $layerSequencer.isOpen,
      keyframes: $keyframeTrayOpen,
      show: $showTimeline.isOpen,
      looks: $looksTrayOpen,
    };
    const opened = (Object.keys(open) as BottomTray[]).filter((tray) => open[tray] && !_prevBottomTrays[tray]);
    const keep = opened[opened.length - 1];
    if (keep) {
      if (keep !== 'presets' && presetTrayOpen) { presetTrayOpen = false; open.presets = false; }
      if (keep !== 'sequencer' && open.sequencer) { layerSequencer.setOpen(false); open.sequencer = false; }
      if (keep !== 'keyframes' && open.keyframes) { keyframeTimeline.setOpen(false); open.keyframes = false; }
      if (keep !== 'show' && open.show) { showTimeline.setOpen(false); open.show = false; }
      if (keep !== 'looks' && open.looks) { looksTrayOpen.set(false); open.looks = false; }
    }
    _prevBottomTrays = open;
  }

  // Unsaved changes (see stores/projectDirty.ts). `savedProjectState` is the
  // project as it was last saved or opened; null after recovering an
  // autosave, which is not on disk until it is saved.
  let savedProjectState: ProjectDirtySnapshot | null = null;
  let hasUnsavedChanges = false;

  // Close confirmation modal state
  let showCloseModal = false;
  let pendingCloseResolve: (() => void) | null = null;
  // The close modal is answering a quit (Cmd+Q, Dock) rather than a window
  // close, so its answer goes back to the main process.
  let closeModalForQuit = false;
  // The user chose Save or Don't Save: let the window close without asking.
  let closeConfirmed = false;
  // The modal is asking about opening another project: its answer resolves
  // confirmLeaveProject() instead of closing anything.
  let openGuardResolve: ((go: boolean) => void) | null = null;
  // A project double-clicked while the recovery offer was up: it opens once
  // the offer is answered, so the earlier session's work is never passed over.
  let deferredProjectOpen: string | null = null;

  // Auto-save & crash recovery state
  let autosaveInterval: ReturnType<typeof setInterval> | null = null;
  /** The autosave gate's store subscriptions (released with the interval). */
  let autosaveStoreWatch: Array<() => void> = [];
  // An autosave left by an earlier session that has not been recovered or
  // discarded yet. It is not this session's to clear.
  let autosaveFromEarlierSession = false;
  // Projects double-clicked in the Finder / Explorer while the app runs.
  let stopProjectOpenListener: (() => void) | null = null;
  let stopInstallRuntime: (() => void) | null = null;
  let showRecoveryModal = false;
  let recoveryTimestamp = '';

  /** What the unsaved-changes check reads, taken once so the autosave can
   *  write the same export instead of exporting the project a second time. */
  interface ProjectDirtyParts {
    exported: Record<string, any>;
    showTimeline: unknown;
    showControl: unknown;
  }
  function takeProjectDirtyParts(): ProjectDirtyParts {
    return {
      exported: project.exportProject() as Record<string, any>,
      // A snapshot only: the check must not rewrite the show's track
      // templates in the store (a save still does).
      showTimeline: showTimeline.serialize({ updateStore: false }),
      showControl: serializeShowControl(),
    };
  }

  /**
   * `asSaved`: the state as it is, for a baseline. Otherwise sections still
   * as an automated recall left them read as saved (see recallImprint).
   */
  function projectDirtySnapshot(asSaved = false, parts: ProjectDirtyParts = takeProjectDirtyParts()): ProjectDirtySnapshot {
    const sections = projectSettingsSections({
      exported: parts.exported,
      showTimeline: parts.showTimeline,
      showControl: parts.showControl,
      stage3d: get(stage3dScene),
    });
    const compared = asSaved ? sections : withRecallsAsSaved(sections, recallImprint, savedProjectState?.sections);
    return {
      stepId: history.currentStepId(),
      settings: JSON.stringify(compared),
      sections,
      // Map Sim edits, relinked media and VJ clip/deck edits are counted where they happen.
      counters: JSON.stringify([get(projectionSimHistoryVersion), get(mediaRelinkVersion), get(vjEditVersion)]),
    };
  }

  // What automated recalls (show cues, VJ clip presets, MIDI- or Live-
  // triggered stage presets) left in the sections they rewrote. Playing a
  // show is not editing it; a section changed again after that counts.
  let recallImprint: Partial<Record<RecallSection, string>> = {};
  const recallSectionValue: Record<RecallSection, () => unknown> = {
    sequencer: () => layerSequencer.serialize(),
    keyframeSettings: () => keyframeTimeline.exportSettings(),
    surfaces: () => get(project).surfaces || [],
    stage3d: () => get(stage3dScene),
    studioSound: () => musicStudio.serialize(),
    studioBand: () => musicStudio.serialize(),
    studioVisuals: () => musicStudio.serialize(),
  };
  const stopRecallWatch = automatedRecalls.subscribe(({ count, sections }) => {
    if (count === 0) return;
    const next = { ...recallImprint };
    for (const section of sections) next[section] = recallSectionSignature(section, recallSectionValue[section]());
    recallImprint = next;
  });
  onDestroy(stopRecallWatch);

  /** Work out whether the project has unsaved changes, now. */
  function refreshUnsavedChanges(parts?: ProjectDirtyParts): boolean {
    // An edit still waiting for its undo debounce is a change too. (Not
    // flushed here: the autosave tick must not split a drag in two.)
    hasUnsavedChanges = hasPendingHistorySnapshot() || studioUnrecordedEdit || isProjectDirty(savedProjectState, projectDirtySnapshot(false, parts));
    return hasUnsavedChanges;
  }

  /**
   * `baseline` is the state that was written (taken when the save exported
   * it): an edit made while the file was being written is not in it, so it
   * still counts as unsaved.
   */
  function markAsSaved(baseline: ProjectDirtySnapshot | null = null) {
    hasUnsavedChanges = false;
    // Taken a moment later: opening a project resets the undo history in a
    // microtask queued during the import, and the saved step is that one.
    queueMicrotask(() => {
      flushPendingHistorySnapshot();
      // What the file holds now includes what any recall wrote.
      recallImprint = {};
      savedProjectState = baseline ?? projectDirtySnapshot(true);
      hasUnsavedChanges = baseline ? isProjectDirty(baseline, projectDirtySnapshot()) : false;
    });
  }

  let saveBaseline: ProjectDirtySnapshot | null = null;
  /** Export the project for a save, noting what is being written. */
  async function exportForSave(): Promise<string> {
    flushPendingHistorySnapshot();
    saveBaseline = projectDirtySnapshot(true);
    return project.exportProjectJSONForSave();
  }
  function takeSaveBaseline(): ProjectDirtySnapshot | null {
    const baseline = saveBaseline;
    saveBaseline = null;
    return baseline;
  }

  /** The project is not on disk as it stands (a recovered autosave). */
  function markAsUnsaved() {
    savedProjectState = null;
    hasUnsavedChanges = true;
  }

  // The template picker warns before replacing a project with unsaved work.
  $: if ($onboarding.templatesOpen) refreshUnsavedChanges();

  // Auto-save cleanup
  onDestroy(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.classList.remove('native-primary-presenter');
      document.body.classList.remove('native-primary-presenter');
    }
    for (const stop of autosaveStoreWatch) stop();
    autosaveStoreWatch = [];
    if (autosaveInterval) {
      clearInterval(autosaveInterval);
      autosaveInterval = null;
    }
    stopProjectOpenListener?.();
    stopProjectOpenListener = null;
    viewportEl?.removeEventListener('wheel', handleViewportWheel);
    destroyPhoneVisionSession(true);
    oscStore.destroy();
    abletonBridge.destroy();
    dmxStore.destroy();
  });

  // Recovery modal actions
  async function recoverAutosave() {
    let savedData = await readAutosave();
    if (savedData) {
      // Recover against the same project directory the snapshot was taken
      // in, so relative / sibling asset references resolve exactly as they
      // do on a normal Open.
      const savedPath = localStorage.getItem('ghostarcade-autosave-path') || '';
      let projectDir: string | undefined;
      if (savedPath) {
        const sep = savedPath.includes('\\') ? '\\' : '/';
        projectDir = savedPath.substring(0, savedPath.lastIndexOf(sep) + 1) || undefined;
        currentProjectPath = savedPath;
      }
      let media: { moved?: string[]; missing?: string[] } | null = null;
      const api = getRawElectronApi();
      if (isDesktopApp && api?.invoke) {
        try {
          const prepared = await api.invoke('prepare_project_media', { json: savedData, projectPath: savedPath || undefined });
          if (typeof prepared?.content === 'string') savedData = prepared.content;
          media = prepared?.media ?? null;
        } catch (err) {
          console.warn('[Recovery] Could not check the media of the recovered project:', err);
        }
      }
      if (!project.importProjectJSON(savedData!, projectDir)) {
        // Keep the snapshot: it may open in a later version, and it is the
        // only copy of that work.
        showRecoveryModal = false;
        alert('The recovered project could not be opened. Its snapshot is kept and will be offered again next time.');
        openDeferredProject();
        return;
      }
      // Recovered work is not in any file yet: it stays unsaved (and keeps
      // being autosaved) until it is saved.
      markAsUnsaved();
      reportOpenedMedia(media);
    }
    clearAutosaveSnapshot();
    localStorage.removeItem('ghostarcade-autosave-timestamp');
    localStorage.removeItem('ghostarcade-autosave-path');
    autosaveFromEarlierSession = false;
    showRecoveryModal = false;
    openDeferredProject();
  }

  function discardAutosave() {
    clearAutosaveSnapshot();
    localStorage.removeItem('ghostarcade-autosave-timestamp');
    autosaveFromEarlierSession = false;
    showRecoveryModal = false;
    openDeferredProject();
  }

  /** Open the project double-clicked while the recovery offer was up. */
  function openDeferredProject() {
    const path = deferredProjectOpen;
    deferredProjectOpen = null;
    if (path) void openProjectFromUser(path);
  }

  /** Open a project the user picked by path, asking about unsaved changes first. */
  async function openProjectFromUser(path: string, name?: string): Promise<void> {
    if (!(await confirmLeaveProject())) return;
    try {
      if (!(await openProjectAtPath(path, name))) alert('Failed to load project. The file may be corrupted or invalid.');
    } catch (err: any) {
      alert(`Failed to load project: ${err?.message || err}`);
    }
  }

  function clearAutosave() {
    clearAutosaveSnapshot();
    localStorage.removeItem('ghostarcade-autosave-timestamp');
  }

  /** The close (or quit) the modal was asking about goes ahead. */
  function finishClose() {
    closeConfirmed = true;
    if (pendingCloseResolve) pendingCloseResolve();
    pendingCloseResolve = null;
    if (closeModalForQuit) {
      closeModalForQuit = false;
      void invoke('app_quit_proceed').catch(() => {});
    } else {
      window.close();
    }
  }

  /** The close (or quit) is called off; the app keeps running. */
  function abandonClose() {
    if (pendingCloseResolve) pendingCloseResolve();
    pendingCloseResolve = null;
    if (closeModalForQuit) {
      closeModalForQuit = false;
      void invoke('app_quit_cancel').catch(() => {});
    }
  }

  /**
   * Before another project replaces this one: ask about unsaved changes, as
   * closing does. Resolves true to go ahead (saved, or the changes were
   * let go), false to stay.
   */
  function confirmLeaveProject(): Promise<boolean> {
    if (promptsSuppressed() || !refreshUnsavedChanges()) return Promise.resolve(true);
    // Already asking about something: this open waits for another try.
    if (showCloseModal) return Promise.resolve(false);
    showCloseModal = true;
    return new Promise((resolve) => (openGuardResolve = resolve));
  }

  function answerOpenGuard(go: boolean) {
    const resolve = openGuardResolve;
    openGuardResolve = null;
    resolve?.(go);
  }

  // Close modal actions
  async function closeModalSave() {
    showCloseModal = false;
    // Only go on once the project is really saved: a cancelled Save As or a
    // failed write keeps the work where it is.
    const saved = await saveComposition();
    if (openGuardResolve) return answerOpenGuard(saved);
    if (!saved) {
      abandonClose();
      return;
    }
    finishClose();
  }

  async function closeModalDiscard() {
    showCloseModal = false;
    hasUnsavedChanges = false;
    // The user chose to throw the changes away; do not offer them back.
    if (!autosaveFromEarlierSession) clearAutosave();
    if (openGuardResolve) return answerOpenGuard(true);
    finishClose();
  }

  function closeModalCancel() {
    showCloseModal = false;
    if (openGuardResolve) return answerOpenGuard(false);
    abandonClose();
  }

  /** Cmd+Q, Quit in the Dock or logging out: the main process holds the
   *  quit until this answers (electron/quit-guard.cjs). */
  function handleQuitRequest() {
    void invoke('app_quit_ack').catch(() => {});
    if (showCloseModal) {
      // Already asking about a window close (or an open); answer for the quit instead.
      answerOpenGuard(false);
      closeModalForQuit = true;
      return;
    }
    if (closeConfirmed || promptsSuppressed() || !refreshUnsavedChanges()) {
      if (!hasUnsavedChanges && !autosaveFromEarlierSession) clearAutosave();
      void invoke('app_quit_proceed').catch(() => {});
      return;
    }
    closeModalForQuit = true;
    showCloseModal = true;
  }

  // Recording state (shared recorder)
  let recorderHandle: RecorderHandle | null = null;
  let isRecording = false;
  let recordingDuration = 0;

  // Settings panel state
  let showSettings = false;
  let mediaSidebarTab: 'media' | 'plugin' = 'media';
  let selectedMediaSource: any = null;
  let selectedPluginId: string | null = null;
  let hasPluginControls = false;

  // Start recording from header (uses shared recorder with audio support)
  function startRecording() {
    recordingDuration = 0;
    recorderHandle = startRec({
      namePrefix: 'Recording',
      onDurationUpdate: (s) => { recordingDuration = s; },
      onComplete: () => { isRecording = false; recorderHandle = null; },
      // A take the core refuses fails after the button has already flipped
      // to Stop Rec, so put it back before saying why.
      onError: (err) => {
        isRecording = false;
        recorderHandle = null;
        alert('Failed to start recording: ' + err.message);
      },
    });
    if (recorderHandle) {
      isRecording = true;
    }
  }

  function stopRecording() {
    if (recorderHandle) {
      recorderHandle.stop();
      isRecording = false;
      recorderHandle = null;
    }
  }

  // =========================================================================
  // FREEZE OUTPUT (pause rendering — last frame stays on screen)
  // =========================================================================
  function toggleFreeze() {
    outputFrozen.update(v => {
      const next = !v;
      // Broadcast to output window so it also freezes
      broadcastFrozenState(next);
      return next;
    });
  }

  // Mic / system audio toggle + device picker logic moved into
  // AudioInputPicker.svelte (single source of truth for all three modes).

  // =========================================================================
  // SCREENSHOT — capture canvas as PNG, save to recordings folder + media lib
  // =========================================================================
  // Native mode: the WebGL canvas is a cleared underlay — snapshot the
  // core's presented frame instead. Returns null when unavailable so the
  // canvas path stays as fallback.
  async function captureNativeScreenshotBlob(): Promise<Blob | null> {
    if (!nativePrimaryRenderer) return null;
    try {
      const snap = await invoke('native_renderer_get_frame_snapshot', { include_pixels: true }) as {
        rgba_b64?: string;
        width?: number;
        height?: number;
        format?: string;
        bytes_per_row?: number;
        padded_bytes_per_row?: number;
      } | null;
      if (!snap?.rgba_b64 || !snap.width || !snap.height) return null;
      const raw = atob(snap.rgba_b64);
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      const w = snap.width;
      const h = snap.height;
      // Rows arrive packed; padded_bytes_per_row describes the GPU copy.
      const stride = snap.bytes_per_row || w * 4;
      const bgra = /bgra/i.test(String(snap.format ?? ''));
      const img = new ImageData(w, h);
      for (let y = 0; y < h; y++) {
        const src = y * stride;
        const dst = y * w * 4;
        for (let x = 0; x < w; x++) {
          const si = src + x * 4;
          const di = dst + x * 4;
          img.data[di]     = bytes[bgra ? si + 2 : si];
          img.data[di + 1] = bytes[si + 1];
          img.data[di + 2] = bytes[bgra ? si : si + 2];
          img.data[di + 3] = 255;
        }
      }
      const full = document.createElement('canvas');
      full.width = w;
      full.height = h;
      full.getContext('2d')!.putImageData(img, 0, 0);
      return await new Promise<Blob | null>((resolve) => full.toBlob(resolve, 'image/png'));
    } catch (err) {
      console.warn('[App] Native screenshot failed, falling back to canvas:', err);
      return null;
    }
  }

  async function takeScreenshot() {
    try {
      let blob: Blob | null = await captureNativeScreenshotBlob();
      if (!blob) {
        const canvas = document.querySelector('canvas.main-canvas') as HTMLCanvasElement ||
                       document.querySelector('.canvas-container canvas') as HTMLCanvasElement ||
                       document.querySelector('canvas') as HTMLCanvasElement;

        if (!canvas) {
          console.warn('[App] No canvas found for screenshot');
          return;
        }

        // Capture full-resolution PNG blob from canvas
        blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
      }
      if (!blob) {
        console.warn('[App] Failed to capture screenshot');
        return;
      }

      const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const filename = `Screenshot_${timestamp}.png`;

      // Create blob URL for media library
      const blobUrl = URL.createObjectURL(blob);

      // Generate thumbnail (120x68) from the captured blob — works for
      // both the native-snapshot and canvas capture paths.
      let thumbnail: string | undefined;
      try {
        const bitmap = await createImageBitmap(blob);
        const thumbCanvas = document.createElement('canvas');
        thumbCanvas.width = 120;
        thumbCanvas.height = 68;
        const ctx = thumbCanvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(bitmap, 0, 0, thumbCanvas.width, thumbCanvas.height);
          thumbnail = thumbCanvas.toDataURL('image/jpeg', 0.7);
        }
        bitmap.close();
      } catch { /* thumbnail is optional */ }

      // Save to the same folder used for recordings (File System Access API)
      const currentSettings = settings.get();
      const dirHandle = currentSettings.recording.saveDirectoryHandle;
      let savedPath: string | null = null;
      if (dirHandle) {
        try {
          const fileHandle = await dirHandle.getFileHandle(filename, { create: true });
          const writable = await fileHandle.createWritable();
          await writable.write(blob);
          await writable.close();
          // The Electron shim handle carries the absolute directory path, so
          // the file we just wrote is itself a core-readable asset.
          const dirPath = (dirHandle as any)._path;
          if (typeof dirPath === 'string' && dirPath) savedPath = `${dirPath}/${filename}`;
          console.log('[App] Screenshot saved to:', dirHandle.name + '/' + filename);
        } catch (err) {
          console.warn('[App] Failed to save screenshot to folder, falling back to download:', err);
          downloadBlob(blob, filename);
        }
      } else {
        // Fallback: browser download
        downloadBlob(blob, filename);
      }

      // The native core reads files, not the browser's blob: object URLs, so a
      // library entry carrying only a blob URL is unassignable to a layer
      // (`image:native-readable-uri-required`). Attach an AssetRef the same way
      // file imports and recordings do — reusing the file we just wrote when we
      // know its path, otherwise persisting a managed copy.
      let assetRef: AssetRef | undefined;
      if (savedPath) {
        assetRef = {
          kind: 'local-file',
          originalPath: savedPath,
          name: filename,
          mime: 'image/png',
          size: blob.size,
          lastModified: Date.now(),
        };
      } else {
        try {
          ({ assetRef } = await createAssetRefFromGeneratedBlob(blob, filename, 'image/png', blobUrl));
        } catch (err) {
          console.warn('[App] Failed to persist screenshot asset:', err);
        }
      }

      // Add to media library as image
      mediaLibrary.addItem({
        id: generateUUID(),
        name: filename,
        type: 'image',
        src: blobUrl,
        thumbnail,
        _assetRef: assetRef,
      });
      console.log('[App] Screenshot added to media library:', filename, assetRef?.originalPath ?? '(no disk path)');
    } catch (err) {
      console.error('[App] Screenshot failed:', err);
    }
  }

  function downloadBlob(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // Selected media layer plugin source state for sidebar tab routing
  $: selectedMediaSource = $selectedMediaLayer?.source ?? null;
  $: selectedPluginId = selectedMediaSource?.effectSource?.effectType ?? selectedMediaSource?.spoutSource?.pluginId ?? null;
  // Show the plugin-controls tab for any registered integrated effect type
  // (fluid, particles, …) plus the legacy Spout plugin ids.
  $: hasPluginControls = selectedPluginId === 'fluid' || selectedPluginId === 'fluidgen' || selectedPluginId === 'particles' || selectedPluginId === 'particles3d' || selectedPluginId === 'audiomotion' || selectedPluginId === 'wavejs' || selectedPluginId === 'hydra' || selectedPluginId === 'ghostfx' || selectedPluginId === 'handfx' || selectedPluginId === 'music-studio' || selectedPluginId === 'videosynth';
  // Auto-switch to plugin tab when a plugin layer is first selected
  let prevPluginId: string | null = null;
  $: if (hasPluginControls && selectedPluginId !== prevPluginId) {
    prevPluginId = selectedPluginId;
    mediaSidebarTab = 'plugin';
  }
  // Reset when no plugin controls, but only if we were on plugin tab
  $: if (!hasPluginControls && prevPluginId !== null) {
    prevPluginId = null;
    if (mediaSidebarTab === 'plugin') mediaSidebarTab = 'media';
  }

  // Save current state as VJ preset (captures thumbnail)
  async function saveVJPreset() {
    const name = vjPresetName.trim() || `Preset ${($project.compositions || []).length + 1}`;

    // Capture canvas thumbnail
    let thumbnail: string | undefined;
    if (canvasComponent) {
      try {
        const canvas = document.querySelector('canvas.main-canvas') as HTMLCanvasElement ||
                       document.querySelector('.canvas-container canvas') as HTMLCanvasElement ||
                       document.querySelector('canvas') as HTMLCanvasElement;
        if (canvas) {
          const thumbCanvas = document.createElement('canvas');
          thumbCanvas.width = 120;
          thumbCanvas.height = 68;
          const ctx = thumbCanvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
            thumbnail = thumbCanvas.toDataURL('image/jpeg', 0.7);
          }
        }
      } catch (e) {
        console.warn('Failed to capture thumbnail:', e);
      }
    }

    project.saveComposition(name, thumbnail);
    vjPresetName = '';
  }

  // ── Global error reporting to ghostarcade.live ──
  function reportError(error: string, stack?: string, context?: string, severity: string = 'error') {
    invoke('report_error', { error, stack, context, severity }).catch(() => {});
  }

  onMount(() => {
    let appMounted = true;
    // Flux (from the VJ pad or a phone) plays inside each Screen on its own.
    setFluxRegionsSource(() => fluxRegionsFor(get(vjClipLauncher), get(project).layers));
    const stopInterfaceScale = startInterfaceScale();
    const stopTranslation = startTranslation();
    // Drostic opens into a presentation: with nothing in the project once
    // start-up has settled (a restored or opened project has its layers by
    // then), it starts a new deck and shows the templates.
    const drosticStart = IS_DROSTIC ? setTimeout(() => {
      if (!appMounted || get(project).layers.length || get(deckEditorLayerId)) return;
      const id = addDeckLayer();
      if (id) { deckEditorStartWithTemplates.set(true); deckEditorLayerId.set(id); }
    }, 1500) : null;
    // Scans received from a phone in earlier sessions (Media Library, Scan tab).
    void loadPhoneScanLibrary();
    // Sim windows report where they settle so the assignment follows a drag.
    void refreshDisplays();
    const offSimMoved = getRawElectronApi()?.on?.('sim-window-moved', handleSimWindowMoved);
    // Debug/automation hook: expose the live store singletons on window so
    // CDP-driven tests and DevTools reach the SAME instances the render
    // loop uses (a dynamic `import('/src/...')` over CDP can resolve to a
    // separate module record after a Vite dep re-optimization). Harmless
    // read/write surface; no behaviour depends on it.
    // `showTimeline` and `getEngine` are here for the same stated reason as
    // project/settings: a CDP-driven check of a show crossfade has to observe
    // the SAME store and the SAME RenderEngine the transport and the render
    // loop use, and a dynamic import cannot reach either.
    try {
      (window as any).__ghostArcade = {
        project,
        settings,
        showTimeline,
        // DMX input and the VJ deck, so a CDP check of a desk binding reads
        // the same bindings and clip state the router writes.
        dmxStore,
        vjClipLauncher,
        // Audio Lab, so a CDP check can open it and add visuals from its rack.
        musicStudio,
        // First-run tour and templates, and the modulation links templates
        // create, for CDP checks of those flows.
        onboarding,
        modulationStore,
        getEngine: () => canvasComponent?.getEngine() ?? null,
        // A show render checked against live playback needs the keyframe
        // tray and the offline renderer the export path uses.
        keyframeTimeline,
        offlineRender: () => import('./lib/recording/offlineRender').then((m) => m.offlineRender),
        // Phone camera / depth feeds: open sessions, frame pacing and latency.
        phoneFeeds: { sessions: () => phoneFeedReceiver.activeSessions(), stats: () => phoneFeedReceiver.stats() },
      };
    } catch { /* sealed */ }

    // Show control: cue list executor, show:* control paths, timeline
    // markers, timecode chase, the scheduler and projector polling.
    const stopShowControl = installShowControl();
    // Show layer tracks: track frames into the scene, scrubbing, the video
    // phase follower, pre-rolls and track templates.
    const stopShowTracks = installShowTrackRuntime({ project });
    // Timeline control lines: ticked with the show, saved with the Timeline.
    const stopTimelineLines = installTimelineLines();
    // VJ launches of Map-layer clips recorded onto the Timeline while it records.
    let stopVjTimelineRecorder = () => {};
    void installVjTimelineRecorder().then((stop) => { stopVjTimelineRecorder = stop; });
    // Signal bus routes: live signals patched to parameters (control/signalBus.ts).
    const stopSignalBus = installSignalBus();
    // Timeline sound rows (effects, fades, ducking, builds) and Live clip blocks.
    const stopTimelineSound = installTimelineSound();
    // Live takeover: VJ rows, the mix or media over show tracks, handed back
    // on a beat, bar, phrase or marker.
    const stopTakeover = installTakeoverRuntime();
    // Rehearsing in the Stage Sim window: its transport, camera lane and
    // recordings talk to the show here.
    const stopRehearsal = installEditorRehearsal();
    showRuntimeHooks.ensureOutputs = ensureOutputsFullscreen;
    // Show mode (start at boot): nothing modal may stand between a machine
    // booting in an empty room and the show starting.
    // Plugins the watchdog pauses get a card (never in Show mode).
    const stopPluginWatch = installPluginWatch();
    const restorePrompts = promptsSuppressed()
      ? installPromptSuppression((message) => showToast(message, 'warning'))
      : () => {};

    // Show timeline → renderer transitions.
    //
    // This used to call `engine.startTransition()`, which is WebGL-only: this
    // build runs NATIVE_ENGINE_ONLY, `getEngine()` returns null, and every
    // show boundary (and every preset-tray click) hard-cut no matter what the
    // transition menu said. The native implementation instead puts BOTH
    // compositions' layers in the scene and crossfades their opacity, driven
    // by a `progress` the show timeline resolves from show time on every
    // `seek()` — so a scrub, a playing transport and an offline render all
    // land on the identical frame.
    setShowTransitionSink((transition) => compositionTransition.driveFromClock(transition));
    const bridgeTimeouts = new Set<ReturnType<typeof setTimeout>>();
    const scheduleBridgeTimeout = (fn: () => void, delay: number) => {
      const id = setTimeout(() => {
        bridgeTimeouts.delete(id);
        if (appMounted) fn();
      }, delay);
      bridgeTimeouts.add(id);
      return id;
    };

    // Phase 3.0 WebGPU bridge: when editorWebGPU is on, both Canvas
    // and WebGPUCanvas are mounted. Push the WebGL canvas DOM ref
    // from Canvas (via getCanvas()) into the WebGPU bridge's setter
    // so it knows what to sample. We poll for up to 2s in case
    // Canvas's own onMount hasn't fired yet — bind:this fires after
    // mount but Canvas's `canvas` element binding is set inside
    // ITS onMount which runs in a separate microtask.
    // Push the WebGL source canvas into the WebGPU bridge whenever
    // editorWebGPU is on. CRITICAL: must be reactive — the flag can be
    // toggled at runtime via Settings. If we only ran this once at App
    // mount, toggling the flag ON later would reactively mount
    // WebGPUCanvas but nobody would ever call setSourceCanvas() on it,
    // so presentFrame early-returns each frame and the visible
    // presentCanvas stays black while Canvas's WebGL canvas is hidden
    // via opacity:0 → total blackout.
    let _bridgeWiringInFlight = false;
    let _lastWiredSource: HTMLCanvasElement | null = null;
    let _lastWiredBridge: WebGPUCanvas | null = null;
    const unsubscribeSettings = settings.subscribe((s) => {
      if (!appMounted) return;
      if (isDesktopApp && s.experimental?.outputNativeCore) return;
      if (!s.experimental?.editorWebGPU) return;
      // Idempotent — only re-wire when the canvas or bridge instance
      // actually changes (component remount). Otherwise every settings
      // emit (every corner-drag frame) re-pushes the same canvas and
      // floods the console.
      const c0 = canvasComponent?.getCanvas?.();
      if (c0 && webgpuBridgeComponent
          && c0 === _lastWiredSource
          && webgpuBridgeComponent === _lastWiredBridge) {
        return;
      }
      if (_bridgeWiringInFlight) return;
      _bridgeWiringInFlight = true;
      let attempts = 0;
      const tryPushSource = () => {
        const c = canvasComponent?.getCanvas?.();
        if (c && webgpuBridgeComponent) {
          webgpuBridgeComponent.setSourceCanvas(c);
          _lastWiredSource = c;
          _lastWiredBridge = webgpuBridgeComponent;
          console.log('[App] WebGPU bridge source canvas wired:', c.width, 'x', c.height);
          _bridgeWiringInFlight = false;
          return;
        }
        if (attempts++ < 40) scheduleBridgeTimeout(tryPushSource, 50);
        else {
          console.warn('[App] WebGPU bridge: source canvas never appeared (Canvas.getCanvas() returned null after 2s)');
          _bridgeWiringInFlight = false;
        }
      };
      scheduleBridgeTimeout(tryPushSource, 0);
    });

    // Auto-report uncaught errors and promise rejections
    const onError = (e: ErrorEvent) => {
      reportError(e.message || 'Uncaught error', e.error?.stack, 'window.onerror', 'crash');
    };
    const onRejection = (e: PromiseRejectionEvent) => {
      const msg = e.reason?.message || String(e.reason || 'Unhandled rejection');
      reportError(msg, e.reason?.stack, 'unhandledrejection', 'error');
    };
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);

    // Multi-select collapse on control interaction.
    // User report: drag-selecting on the canvas (which selects multiple
    // layers) then trying to use a slider in the property panel applied
    // the change to ALL selected layers — surprising and unwanted. This
    // handler watches for pointerdown on form controls inside any panel
    // and, if a multi-select is active, collapses it to just the
    // currently-active layer FIRST so the control affects only one
    // layer. Capture-phase so we beat any handlers on the controls.
    const collapseMultiSelectOnControl = (e: PointerEvent) => {
      const ids = get(selectedLayerIds);
      if (!ids || ids.length <= 1) return;
      const tgt = e.target as Element | null;
      if (!tgt) return;
      // Only collapse for actual editable controls — not arbitrary divs.
      const ctl = tgt.closest('input, select, textarea, button, [role="slider"]');
      if (!ctl) return;
      // Don't collapse for the canvas/viewport or the layer-row chrome
      // itself (visibility/lock/delete buttons live there and the user
      // expects those to apply to the multi-selection).
      if (tgt.closest('.viewport, .layer-row, .layer-list')) return;
      // Controls built to act on every selected layer (Edge Effect presets).
      if (tgt.closest('[data-keep-layer-selection]')) return;
      const active = get(selectedLayer);
      if (!active) return;
      if (ctl instanceof HTMLSelectElement) {
        // Native select menus are opened by the browser during the same
        // pointer sequence. Replacing the selected-layer panel here can
        // detach the clicked <select> before Chromium opens its popup.
        return;
      }
      project.selectLayer(active.id);
    };
    window.addEventListener('pointerdown', collapseMultiSelectOnControl, true);
    const handleViewportSelectionWindowMove = (e: MouseEvent) => {
      if (viewportSelectionGesture) updateViewportSelectionGesture(e);
    };
    const handleViewportSelectionWindowUp = (e: MouseEvent) => {
      if (e.button === 0 && viewportSelectionGesture) finishViewportSelectionGesture(e);
    };
    const handleViewportSelectionWindowPointerMove = (e: PointerEvent) => {
      if (viewportSelectionGesture && e.isPrimary !== false) updateViewportSelectionGesture(e);
    };
    const handleViewportSelectionWindowPointerUp = (e: PointerEvent) => {
      if (e.button === 0 && viewportSelectionGesture && e.isPrimary !== false) finishViewportSelectionGesture(e);
    };
    window.addEventListener('mousemove', handleViewportSelectionWindowMove, true);
    window.addEventListener('mouseup', handleViewportSelectionWindowUp, true);
    window.addEventListener('pointermove', handleViewportSelectionWindowPointerMove, true);
    window.addEventListener('pointerup', handleViewportSelectionWindowPointerUp, true);

    // Save-on-close modal: existing showCloseModal infrastructure (modal
    // body + Save/Discard/Cancel buttons + handlers) was wired but never
    // TRIGGERED. Hook it up to the window's beforeunload event so users
    // get prompted before losing their work when they hit ⌘W / Alt+F4 /
    // the window's X button. preventDefault() keeps the window open
    // while we show the modal; the modal's button handlers call
    // window.close() programmatically when the user makes a choice.
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (closeConfirmed || promptsSuppressed()) return;
      // The prompt is already up (for an earlier close, an open or a quit):
      // a second close waits for the user's answer instead of closing the
      // window with the work unsaved. The answer closes the window itself
      // (finishClose sets closeConfirmed first) or quits through the main
      // process, which does not go through beforeunload.
      if (showCloseModal) {
        e.preventDefault();
        e.returnValue = '';
        return;
      }
      if (!refreshUnsavedChanges()) return;
      e.preventDefault();
      // Required for some browsers / Electron versions to honor
      // preventDefault and keep the window open.
      e.returnValue = '';
      showCloseModal = true;
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    const stopQuitRequests = getRawElectronApi()?.on?.('app-quit-requested', handleQuitRequest);

    // Background update check — first run shows cached result if any,
    // then re-fetches if it's been > 24 h since last check. Manual
    // "Check now" from Settings calls runVersionCheck(true).
    // (Show mode skips both update checks: no banners or modals over a show.)
    if (!promptsSuppressed()) runVersionCheck(false);

    // No license check in the OSS build — go straight to first-run UX.
    // The welcome screen opens on every launch, not only the first: it is
    // the way in to the tour, the templates and recent work. Show mode and a
    // crash-recovery offer skip it; automated UI scripts set
    // ghostarcade-welcome-skip to keep it out of their way.
    initLicense().then(() => {
      let skip = false;
      try { skip = localStorage.getItem('ghostarcade-welcome-skip') === 'true'; } catch { /* storage unavailable */ }
      if (!skip && !promptsSuppressed() && !showRecoveryModal) {
        showWelcome = true;
      }
    });

    // The editor came up: an installed code update counts as started, so
    // main stops counting this launch towards giving it up.
    signalCodeReady();

    // Check for app updates (compares against latest GitHub release)
    if (!promptsSuppressed()) startUpdateChecker();

    // Start the per-param Auto playhead engine. Walks every layer's
    // paramAuto / shaderValueAuto each frame and writes resolved
    // values directly into the underlying param data — survives
    // mode switching, layer reorder, and project save/load because
    // the state lives on the layer, not in a side map.
    startAutoEngine();
    // Music motion: shaders whose time and main params follow the music.
    startMusicMotionEngine();

    // Start preloading shaders in background (non-blocking — don't wait for completion)
    preloadShaderLibrary().catch(() => {});

    // Populate the mobile-sync shader list in parallel. preloadShaderLibrary
    // also calls this when it finishes, but it bails early when the
    // window cache is already warm (from a prior MediaTray mount), and we
    // need this to run unconditionally so mobile gets the list even when
    // preload short-circuits.
    populateShaderListForSync().catch(() => {});

    // Show the main window and dismiss splash immediately
    invoke('show_main_window').catch(() => {
      // Not running in Tauri/Electron (dev browser) — window is already visible
    });
    const splash = document.getElementById('splash');
    if (splash) {
      splash.classList.add('hidden');
      setTimeout(() => { splash.remove(); splashGone = true; }, 600);
    } else {
      splashGone = true;
    }
    if (import.meta.env.DEV) {
      window.addEventListener('ga-preview-linux-gpu-notice', (e) => {
        linuxGpuNoticePreview = ((e as CustomEvent).detail ?? null) as typeof linuxGpuNoticePreview;
      });
    }

    // Wire up history recording callback for the project store
    setHistoryCallback(recordHistory, {
      capture: captureHistoryState,
      commit: commitHistoryState,
      amend: () => {
        const state = captureHistoryState();
        history.amend(state.project, state.keyframes, state.output, {}, state.show);
      },
      amendTo: (captured) => {
        const state = captured as CapturedHistoryState;
        history.amend(state.project, state.keyframes, state.output, { live: true }, state.show);
      },
      // What captureHistoryState reads, by reference: live control notes its
      // state only when one of these changed.
      stamp: () => [get(project), get(keyframeTimeline), get(settings).output, get(showTimeline), get(parkedShowDoc)],
    });
    // Opening a project (any path: File, Open Recent, recovery, relink,
    // package) starts its history over. Deferred to a microtask so the steps
    // the opening path takes right after the import (naming the project
    // after its file) are part of the starting point, not the first undo.
    setProjectReplacedCallback(() => queueMicrotask(resetHistoryToCurrent));

    // Simple routing: check URL hash
    isMobile = window.location.hash === '#/mobile' || window.location.pathname.includes('mobile');
    const handleHashChange = () => {
      isMobile = window.location.hash === '#/mobile';
    };
    window.addEventListener('hashchange', handleHashChange);

    // Allow child components (e.g. VJ mode) to open settings via custom event
    const handleOpenSettings = () => { showSettings = true; };
    window.addEventListener('open-settings', handleOpenSettings);
    // The macOS app menu's Settings item (Cmd+,) arrives over IPC.
    const stopMenuOpenSettings = onElectronEvent('open-settings', handleOpenSettings);
    // The Timeline's Help menu opens the keyboard sheet.
    const handleOpenShortcuts = () => { showShortcutHelp = true; };
    window.addEventListener('ga-open-shortcuts', handleOpenShortcuts);
    // Launch 3D Stage from inside VJ mode without minimizing the panel.
    // VJModePanel's header button dispatches this; we route to the same
    // openStage3D() that the toolbar button hits.
    const handleOpenStage3D = () => { openStage3D(); };
    window.addEventListener('open-stage3d', handleOpenStage3D);
    // The guided tour's "Open the output window" step.
    const handleTourOpenOutput = () => { if (!outputIsOpen) void openOutputWindow(); };
    window.addEventListener('ga-open-output-window', handleTourOpenOutput);
    // The VJ header and Settings → Display send the output the same way the
    // mapping toolbar does.
    const handleToggleOutputFullscreen = () => { void toggleFullscreen(); };
    const handleToggleOutputWindow = () => { if (outputIsOpen) closeOutputWindow(); else void openOutputWindow(); };
    const handleOutputDisplayMenu = (event: Event) => {
      const { x, y } = (event as CustomEvent<{ x: number; y: number }>).detail ?? { x: 0, y: 0 };
      void openDisplayMenu({ clientX: x, clientY: y, preventDefault() {} } as MouseEvent, 'liveOutput');
    };
    window.addEventListener(LIVE_OUTPUT_FULLSCREEN_EVENT, handleToggleOutputFullscreen);
    window.addEventListener(LIVE_OUTPUT_WINDOW_EVENT, handleToggleOutputWindow);
    window.addEventListener(LIVE_OUTPUT_DISPLAY_MENU_EVENT, handleOutputDisplayMenu);
    // Map Sim's Auto-map button works from the pop-out too; the layers
    // belong to this window's project.
    const stopAutoMapHost = startAutoMapHost();
    const handleTourCloseSettings = () => { showSettings = false; };
    window.addEventListener('ga-close-settings', handleTourCloseSettings);

    // Load saved AI shaders from server
    loadShadersFromServer().catch(e => {
      console.debug('Failed to load shaders from server (this is OK if server is not running):', e);
    });

    // Hydrate cloud shaders from the user data directory on disk.
    // Disk is the source of truth for synced cloud shaders — survives
    // localStorage clears and reinstalls. No-op outside Electron.
    loadCloudShadersFromDisk().catch(e => {
      console.debug('Disk shader hydration skipped:', e);
    });

    // Start Spout sender scanner (desktop only — detects available Spout senders)
    startSpoutScanner();

    // Initialize MIDI controller support
    midiManager.init().then(ok => {
      if (ok) console.log('[MIDI] Ready — devices detected');
    });
    // Attach OSC bridge listeners + restore the saved enable/port state
    // so the listener comes back on boot without a Settings visit.
    void oscStore.initialize();
    abletonBridge.initialize();
    // DMX input comes back only if it was switched on on this machine.
    void dmxStore.initialize();
    // Restores the server if it was enabled last session, and attaches the
    // tool bridge either way so a later enable does not need a restart.
    void mcpStore.initialize();
    // AI clients undo through the Edit menu's own handlers.
    registerMcpHistoryHandlers({ undo: handleUndo, redo: handleRedo });
    // AI clients save where the person already saved, through the same save.
    registerMcpProjectHandlers({
      info: () => ({ name: get(project).name ?? '', path: isDesktopApp ? currentProjectPath : null, unsaved: hasUnsavedChanges }),
      save: () => saveComposition(),
    });

    // Rejoin the Ableton Link session if the user had it enabled last
    // run (no-op otherwise; lazy — doesn't load the native addon until
    // the flag is set).
    void import('./lib/sync/abletonLink').then(({ abletonLink }) => abletonLink.restore());

    // Auto-connect to built-in WebSocket server (Tauri desktop or dev with server running)
    // Try connecting after a short delay to let the Rust WS server start
    let autoConnectTimeout: ReturnType<typeof setTimeout> | null = null;
    let retryInterval: ReturnType<typeof setInterval> | null = null;
    if (!isMobile) {
      const autoConnect = async () => {
        // The server refuses anyone without the pairing token, this window included.
        await loadRemotePairing();
        if (!ws || ws.readyState === WebSocket.CLOSED) {
          connectToServer();
        }
      };
      // Initial attempt after 1s (give Rust server time to bind)
      autoConnectTimeout = setTimeout(() => void autoConnect(), 1000);
      // Retry every 5s if not connected
      retryInterval = setInterval(() => {
        if (wsServerReady) {
          if (retryInterval) {
            clearInterval(retryInterval);
            retryInterval = null;
          }
        } else {
          void autoConnect();
        }
      }, 5000);
    }

    // Listen for drawing mode changes from LinesPanel
    const handleLinesModeChange = (e: CustomEvent<{ mode: unknown }>) => {
      linesDrawingMode = linesDrawingModeForTool(e.detail.mode);
      linesDrawingPoints = [];
      isLinesDrawing = false;
    };
    window.addEventListener('lines-mode-change', handleLinesModeChange as EventListener);
    const handleLayerShapeWarpToggle = (e: CustomEvent<{ enabled: boolean }>) => {
      shapeWarpModeEnabled = !!e.detail?.enabled;
      if (shapeWarpModeEnabled) ensureActiveLayerShapeControlPoints();
    };
    window.addEventListener('toggle-layer-shape-warp', handleLayerShapeWarpToggle as EventListener);

    // Window close interception removed — Electron handles this via main-process
    // 'before-quit' handlers if needed in the future.

    // Initialize saved state snapshot
    markAsSaved();

    // --- Crash recovery: check for auto-saved project ---
    const savedAutosave = hasAutosave();
    autosaveFromEarlierSession = savedAutosave;
    // Show mode opens its own project; the recovery offer would sit on top
    // of the show forever. The autosave is left in place for the next
    // normal launch.
    if (savedAutosave && !promptsSuppressed()) {
      const ts = localStorage.getItem('ghostarcade-autosave-timestamp');
      recoveryTimestamp = ts ? new Date(parseInt(ts, 10)).toLocaleString() : 'unknown time';
      showRecoveryModal = true;
    } else if (!savedAutosave && !promptsSuppressed()) {
      // A large snapshot lives in IndexedDB, which keeps it through a crash
      // even when localStorage lost the marker pointing at it. Offer it only
      // while nothing has been opened or started in the meantime.
      void findAutosave().then((found) => {
        if (!found || showRecoveryModal || currentProjectPath || get(project).layers.length > 0) return;
        autosaveFromEarlierSession = true;
        const ts = localStorage.getItem('ghostarcade-autosave-timestamp');
        recoveryTimestamp = ts ? new Date(parseInt(ts, 10)).toLocaleString() : 'unknown time';
        showRecoveryModal = true;
      });
    }

    // --- A project double-clicked in the Finder / Explorer ---
    // The main process holds the file until the editor is ready for it;
    // later ones arrive while the app is running.
    const desktopApi = getRawElectronApi();
    if (isDesktopApp && desktopApi?.invoke && !isShowModeLaunch()) {
      const openPendingProject = async () => {
        try {
          const pending: string | null = await desktopApi.invoke('take_pending_project_open');
          if (!pending) return;
          // The recovery offer is answered first; the file opens after it.
          if (showRecoveryModal) {
            deferredProjectOpen = pending;
            return;
          }
          await openProjectFromUser(pending);
        } catch (err: any) {
          alert(`Failed to load project: ${err?.message || err}`);
        }
      };
      void openPendingProject();
      const stop = desktopApi.on?.('open-project-file', () => void openPendingProject());
      if (typeof stop === 'function') stopProjectOpenListener = stop;
    }

    // --- Install mode: open the project, run the schedule, the outputs,
    // the show and the watchdog heartbeat (lib/install/installRuntime) ---
    if (isShowModeLaunch()) {
      const config = launchConfig();
      if (config) {
        // Give the render core a moment to come up before driving outputs.
        scheduleBridgeTimeout(() => {
          stopInstallRuntime = startInstallRuntime(config, {
            openProject: (path) => openProjectAtPath(path),
            openMainOutput: ensureOutputsFullscreen,
            notify: (message) => showToast(message, 'info'),
          });
        }, 1500);
      }
    }

    // --- Auto-save interval: every 30 seconds ---
    // Edit signals for the autosave gate: any of these changing means the
    // next tick must look; otherwise a clean, quiet project is not exported.
    const autosaveGate = createAutosaveGate();
    const touchAutosave = () => autosaveGate.touch();
    let autosaveStep: unknown = null;
    autosaveStoreWatch = [project, showTimeline, stage3dScene, vjClipLauncher, musicStudio, layerSequencer, keyframeTimeline,
      projectionSimHistoryVersion, mediaRelinkVersion, vjEditVersion, automatedRecalls]
      .map((store) => (store as { subscribe: (fn: () => void) => () => void }).subscribe(touchAutosave));
    autosaveInterval = setInterval(() => {
      // Nothing to recover while the recovery offer is still open.
      if (showRecoveryModal) return;
      const step = history.currentStepId();
      if (step !== autosaveStep || hasPendingHistorySnapshot() || studioUnrecordedEdit) autosaveGate.touch();
      autosaveStep = step;
      const now = Date.now();
      if (!autosaveGate.shouldCheck(now)) return;
      // One export serves both the check and the autosave written below.
      let parts: ProjectDirtyParts | undefined;
      try {
        parts = takeProjectDirtyParts();
      } catch (e) {
        // As before: the check and the write export on their own.
        console.warn('[AutoSave] project export failed:', e);
      }
      // Only unsaved work is worth recovering. Writing the autosave every
      // 30 s regardless (and clearing it only on Save or New) meant nearly
      // every launch offered to recover a project that had been saved.
      const dirty = refreshUnsavedChanges(parts);
      autosaveGate.checked(now, dirty);
      if (!dirty) {
        if (!autosaveFromEarlierSession) clearAutosave();
        return;
      }
      // Any unsaved work is kept, not only work with layers or VJ clips: a
      // show-only, Stage-only or Studio-only project is recoverable too.
      {
        autosaveFromEarlierSession = false;
        // A project too large for localStorage (a p5.js sketch carrying its
        // sounds, a Stage 3D scene with an inline model) is kept whole in
        // IndexedDB instead (lib/storage/autosaveStore).
        const pathAtSnapshot = currentProjectPath ?? '';
        let jsonStr: string;
        try {
          jsonStr = project.exportProjectJSON(parts ?? {});
        } catch (e) {
          console.warn('[AutoSave] Failed to auto-save project:', e);
          return;
        }
        writeAutosave(jsonStr)
          .then((where) => {
            // Saved (or New) while it was being written: nothing to recover.
            if (where === 'cleared') return;
            localStorage.setItem('ghostarcade-autosave-timestamp', Date.now().toString());
            // Remember which file this snapshot belongs to so recovery can
            // resolve its media the same way Open does.
            localStorage.setItem('ghostarcade-autosave-path', pathAtSnapshot);
          })
          .catch((e) => console.warn('[AutoSave] Failed to auto-save project:', e));
      }
    }, 30000);

    // Keyboard handlers for spacebar panning + undo/redo
    const handleKeyDown = (e: KeyboardEvent) => {
      // The Interactive Studio is modal and owns the keyboard (studioKeyGate
      // normally stops the event before it gets here).
      if (showInteractiveStudio) return;
      const target = e.target as HTMLElement;
      // A focused <select> takes letters as typeahead; without it here, typing
      // to pick an option also fired single-key shortcuts (B blacks out the
      // output, T cycles its test pattern).
      const inInput = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable;

      // ESC exits lines drawing mode
      if (e.key === 'Escape' && linesDrawingMode !== 'none') {
        exitLinesDrawingMode();
        e.preventDefault();
        return;
      }

      // ESC exits MIDI edit mode
      if (e.key === 'Escape' && get(midiStore).editMode) {
        midiStore.setEditMode(false);
        e.preventDefault();
        return;
      }

      // Classic Settings shortcut: Cmd+, on macOS, Ctrl+, elsewhere.
      if ((e.metaKey || e.ctrlKey) && e.key === ',' && !e.shiftKey && !e.altKey) {
        showSettings = true;
        e.preventDefault();
        return;
      }

      // Toggle MIDI Learn edit mode. Kept on Cmd/Ctrl+M so it is easy to
      // reach during setup without stealing normal single-key performance
      // shortcuts from VJ mode.
      if ((e.metaKey || e.ctrlKey) && (e.key === 'm' || e.key === 'M') && !e.shiftKey && !e.altKey && !e.repeat) {
        const currentMidi = get(midiStore);
        midiStore.setEditMode(!currentMidi.editMode);
        e.preventDefault();
        return;
      }

      // The aiming cursor on the outputs (Settings > Display & output), on and off.
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && !e.repeat && (e.key === 'c' || e.key === 'C')) {
        let showing = false;
        settings.update(s => {
          showing = !(s.output?.outputShowCursor ?? false);
          return { ...s, output: { ...s.output, outputShowCursor: showing } };
        });
        showToast(showing ? 'Cursor on output: on' : 'Cursor on output: off', 'info');
        e.preventDefault();
        return;
      }

      // ESC exits keyboard edit mode
      if (e.key === 'Escape' && get(keyboardStore).editMode) {
        keyboardStore.setEditMode(false);
        e.preventDefault();
        return;
      }

      // ESC closes shortcut help overlay
      if (e.key === 'Escape' && showShortcutHelp) {
        showShortcutHelp = false;
        e.preventDefault();
        return;
      }

      // ? key toggles shortcut help overlay (don't trigger in inputs)
      if (e.key === '?' && !inInput && !e.ctrlKey && !e.metaKey && !e.altKey) {
        showShortcutHelp = !showShortcutHelp;
        e.preventDefault();
        return;
      }

      // B key toggles blackout (not in inputs)
      // Shift+B is the Timeline's Ripple tool: Blackout is B alone.
      if ((e.key === 'b' || e.key === 'B') && !inInput && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
        settings.update(s => ({ ...s, output: { ...s.output, blackout: !s.output.blackout } }));
        e.preventDefault();
        return;
      }

      // T key cycles test patterns (not in inputs)
      if ((e.key === 't' || e.key === 'T') && !inInput && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const patterns = ['none', 'grid', 'crosshair', 'color-bars', 'white', 'gradient', 'checkerboard'];
        settings.update(s => {
          const idx = patterns.indexOf(s.output.testPattern ?? 'none');
          const next = patterns[(idx + 1) % patterns.length];
          return { ...s, output: { ...s.output, testPattern: next } };
        });
        e.preventDefault();
        return;
      }

      // Mapping canvas zoom: Ctrl/Cmd 0 fits it in view, + and − step.
      if (!inInput && (e.ctrlKey || e.metaKey) && !e.altKey && !get(vjClipLauncher).isOpen) {
        if (e.key === '0') { resetViewportTransform(); e.preventDefault(); return; }
        if (e.key === '=' || e.key === '+') { zoomViewportStep(1); e.preventDefault(); return; }
        if (e.key === '-') { zoomViewportStep(-1); e.preventDefault(); return; }
      }

      // VJ Mode keyboard shortcuts: 1-9/0 for columns, F1-F8 for blocks.
      // Skip when SynthVision/Performer is active — those keys belong to
      // SynthVision's own document keydown handler in that mode, and the VJ
      // desk would otherwise steal them even with the VJ panel open.
      if (!inInput && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const vjState = get(vjClipLauncher);
        const svState = get(synthVisionStore);
        if (vjState.isOpen && !svState.keyboardActive) {
          // Number keys 1-9 trigger columns 0-8, 0 triggers column 9
          const num = parseInt(e.key, 10);
          if (!isNaN(num) && e.key.length === 1 && e.key >= '0' && e.key <= '9') {
            const colIdx = num === 0 ? 9 : num - 1;
            vjClipLauncher.triggerColumn(colIdx);
            e.preventDefault();
            return;
          }
          // F1-F8 switch blocks 0-7
          if (e.key.startsWith('F') && e.key.length <= 3) {
            const fNum = parseInt(e.key.slice(1), 10);
            if (fNum >= 1 && fNum <= 8 && fNum - 1 < vjState.blocks.length) {
              vjClipLauncher.setActiveBlock(vjState.blocks[fNum - 1].id);
              e.preventDefault();
              return;
            }
          }
        }
      }

      // Undo: Cmd/Ctrl+Z. Redo: Cmd/Ctrl+Shift+Z or Cmd/Ctrl+Y.
      const undoKey = undoShortcut(e);
      if (undoKey) {
        // In a text or number field the keys undo the typing, not the project.
        if (isTextEntryTarget(e.target)) return;
        // The Stage 3D Designer and Map Sim have their own undo and handle
        // these keys while they are open; running the project's undo as well
        // undid two things at once.
        if (showStage3D || get(workspace) === 'projection-sim') return;
        e.preventDefault();
        // Drawing a line: the keys take back and put back its points one at
        // a time. The line is not in the project until it is finished, so
        // the project's undo would go back past it (to before the layer).
        if (linesDrawingMode !== 'none' && stepLinesDrawing(undoKey)) return;
        if (undoKey === 'undo') handleUndo();
        else handleRedo();
        return;
      }

      // File actions use the same guarded flows as the File menu.
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.repeat) {
        const key = e.key.toLowerCase();
        if (key === 'n' && !e.shiftKey && !inInput) {
          e.preventDefault(); newComposition(); return;
        }
        if (key === 'o' && !e.shiftKey && !inInput) {
          e.preventDefault(); loadComposition(); return;
        }
        if (key === 's' && e.shiftKey) {
          e.preventDefault(); saveCompositionAs(); return;
        }
      }

      // Save: Ctrl+S
      if ((e.ctrlKey || e.metaKey) && e.key === 's' && !e.shiftKey) {
        e.preventDefault();
        saveComposition();
        return;
      }

      // The show timeline's own keys come first while the pointer is over
      // its tray: Delete on a show clip must not also delete the selected
      // mapping layer below.
      if (handleShowKeydown(e)) return;

      // Copy: Ctrl+C (supports multi-selection)
      if ((e.ctrlKey || e.metaKey) && e.key === 'c' && !e.shiftKey) {
        if (inInput) return;
        const selIds = get(selectedLayerIds);
        const proj = get(project);
        if (selIds.length > 0) {
          // Copy all selected layers
          clipboardLayers = [];
          for (const id of selIds) {
            const layer = proj.layers.find(l => l.id === id);
            if (layer) {
              const { texture, videoElement, ...safeLayer } = layer as any;
              clipboardLayers.push(JSON.stringify(safeLayer));
            }
          }
        } else {
          // Fallback: copy single selected layer
          const sel = get(selectedLayer);
          if (sel) {
            const { texture, videoElement, ...safeLayer } = sel as any;
            clipboardLayers = [JSON.stringify(safeLayer)];
          }
        }
        return;
      }

      // Paste: Ctrl+V
      if ((e.ctrlKey || e.metaKey) && e.key === 'v' && !e.shiftKey) {
        if (inInput) return;
        if (clipboardLayers.length > 0) {
          e.preventDefault();
          const proj = get(project);
          for (let ci = 0; ci < clipboardLayers.length; ci++) {
            const parsed = JSON.parse(clipboardLayers[ci]);
            // Lands exactly on top of the original, ready to move or edit.
            const newLayer: Layer = withOwnLineIds({
              ...parsed,
              id: generateUUID(),
              name: parsed.name + ' Copy',
              texture: undefined,
              videoElement: undefined,
            });
            project.update(p => ({ ...p, layers: [newLayer, ...p.layers] }));
            project.selectLayer(newLayer.id);
          }
          recordDiscreteAction();
        }
        return;
      }

      // Duplicate: Ctrl+D
      if ((e.ctrlKey || e.metaKey) && e.key === 'd') {
        if (inInput) return;
        e.preventDefault();
        const sel = get(selectedLayer);
        if (sel) {
          duplicateLayerOwnLines(sel.id);
          recordDiscreteAction();
        }
        return;
      }

      // Delete selected layer: Delete or Backspace key.
      // BUT: if a keyframe is currently selected in the timeline,
      // the user pressing Delete intends to delete that keyframe —
      // not blow away the entire layer.  Without this guard, the
      // global handler races ahead and `project.removeLayer(sel.id)`
      // takes out the whole mapping layer the moment the user clicks
      // a kf bubble and hits Delete (on macOS Backspace too —
      // there's no separate forward-delete on most Mac keyboards).
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (inInput || e.defaultPrevented) return;
        const kfSel = get(keyframeTimeline).selectedKeyframe;
        if (kfSel) {
          e.preventDefault();
          keyframeTimeline.removeKeyframe(kfSel.layerId, kfSel.trackKey, kfSel.time);
          return;
        }
        const sel = get(selectedLayer);
        if (sel) {
          e.preventDefault();
          project.removeLayer(sel.id);
        }
        return;
      }

      // ── Spacebar ──────────────────────────────────────────────────────
      // Two jobs, and the show timeline wins when it is on screen.
      //
      // Historically Space was ONLY "arm canvas panning" (hold Space, drag
      // with the left button). That is still what it does with the show
      // tray closed. With the tray open it is the transport, because that is
      // what Space means in every editor the user is comparing this to —
      // and a panel that shows a playhead but does not respond to Space
      // reads as broken.
      //
      // Conflicts checked before claiming it: VJ mode's own shortcuts are
      // 1-9/0 and F1-F8 (above); SynthVision/Performer binds its keys on its
      // own capture-phase document handler and is only live in VJ mode,
      // where the show tray force-closes itself; the Stage 3D Designer uses
      // Space as its hand tool and is skipped below.
      if (e.code === 'Space' && !e.repeat) {
        if (inInput || e.ctrlKey || e.metaKey || e.altKey) return;
        // The Stage 3D Designer owns Space while it is open: hold it to
        // grab and pan the stage camera (Stage3DRenderer).
        if (showStage3D) return;
        // SELECT is not covered by `inInput` and Space opens a native
        // dropdown — never steal it from one.
        if (target.tagName === 'SELECT') return;
        // An open editor with its own playhead (Keyframes, Sequencer, the
        // pattern editor) plays first: input/spaceTransport.ts.
        const owner = document.querySelector('dialog[open], [aria-modal="true"]') ? null : spaceTransport();
        if (owner) {
          e.preventDefault();
          owner.toggle();
          return;
        }
        if (showTransportOwnsSpace()) {
          e.preventDefault();
          showTimeline.togglePlay();
          return;
        }
        e.preventDefault();
        isSpacePressed = true;
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (showInteractiveStudio) return;
      if (e.code === 'Space') {
        isSpacePressed = false;
        // Stop panning when space is released
        if (isPanning) {
          isPanning = false;
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('keydown', handleMappingKeyDown);
    window.addEventListener('keyup', handleMappingKeyUp);

    // Close file menu when clicking outside
    document.addEventListener('click', handleClickOutside);

    // Attach wheel handler with {passive: false} so preventDefault() works in Electron/Chromium.
    // Must be synchronous (not deferred via rAF) to register before compositor claims wheel events.
    // Svelte's onwheel uses passive listeners by default, which silently ignores preventDefault().
    if (viewportEl) {
      viewportEl.addEventListener('wheel', handleViewportWheel, { passive: false });
    }

    updateViewportSize();

    // Window resize listener so layer bounds snap immediately when resizing the app
    const handleWindowResize = () => {
      updateViewportSize();
      requestAnimationFrame(() => updateViewportSize());
    };
    window.addEventListener('resize', handleWindowResize);

    // Use ResizeObserver on viewport so viewportWidth/Height update when sidebars open/close
    const viewportResizeObserver = new ResizeObserver(() => {
      updateViewportSize();
    });
    if (viewportEl) {
      viewportResizeObserver.observe(viewportEl);
      // Force immediate viewport size calculation to prevent stale 800x600 defaults
      updateViewportSize();
      // Schedule deferred updates as Electron window chrome and layout settle
      requestAnimationFrame(() => updateViewportSize());
      setTimeout(() => updateViewportSize(), 100);
      setTimeout(() => updateViewportSize(), 300);
      setTimeout(() => updateViewportSize(), 500);
      setTimeout(() => updateViewportSize(), 1000);
      setTimeout(() => updateViewportSize(), 2000);
    }

    return () => {
      appMounted = false;
      stopShowControl();
      stopShowTracks();
      stopTimelineLines();
      stopVjTimelineRecorder();
      stopSignalBus();
      stopTimelineSound();
      stopTakeover();
      stopRehearsal();
      stopInstallRuntime?.();
      showRuntimeHooks.ensureOutputs = null;
      restorePrompts();
      stopPluginWatch();
      stopInterfaceScale();
      stopTranslation();
      if (drosticStart) clearTimeout(drosticStart);
      setShowTransitionSink(null);
      compositionTransition.clear();
      unsubscribeSettings();
      offSimMoved?.();
      for (const id of bridgeTimeouts) clearTimeout(id);
      bridgeTimeouts.clear();
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
      window.removeEventListener('pointerdown', collapseMultiSelectOnControl, true);
      window.removeEventListener('mousemove', handleViewportSelectionWindowMove, true);
      window.removeEventListener('mouseup', handleViewportSelectionWindowUp, true);
      window.removeEventListener('pointermove', handleViewportSelectionWindowPointerMove, true);
      window.removeEventListener('pointerup', handleViewportSelectionWindowPointerUp, true);
      window.removeEventListener('beforeunload', onBeforeUnload);
      if (typeof stopQuitRequests === 'function') stopQuitRequests();
      window.removeEventListener('hashchange', handleHashChange);
      window.removeEventListener('open-settings', handleOpenSettings);
      stopMenuOpenSettings?.();
      window.removeEventListener('ga-open-shortcuts', handleOpenShortcuts);
      window.removeEventListener('open-stage3d', handleOpenStage3D);
      window.removeEventListener('ga-open-output-window', handleTourOpenOutput);
      window.removeEventListener(LIVE_OUTPUT_FULLSCREEN_EVENT, handleToggleOutputFullscreen);
      window.removeEventListener(LIVE_OUTPUT_WINDOW_EVENT, handleToggleOutputWindow);
      window.removeEventListener(LIVE_OUTPUT_DISPLAY_MENU_EVENT, handleOutputDisplayMenu);
      stopAutoMapHost();
      window.removeEventListener('ga-close-settings', handleTourCloseSettings);
      if (autoConnectTimeout) {
        clearTimeout(autoConnectTimeout);
        autoConnectTimeout = null;
      }
      if (retryInterval) {
        clearInterval(retryInterval);
        retryInterval = null;
      }
      window.removeEventListener('lines-mode-change', handleLinesModeChange as EventListener);
      window.removeEventListener('toggle-layer-shape-warp', handleLayerShapeWarpToggle as EventListener);
      endShapeControlPointDrag();
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('keydown', handleMappingKeyDown);
      window.removeEventListener('keyup', handleMappingKeyUp);
      document.removeEventListener('click', handleClickOutside);
      viewportEl?.removeEventListener('wheel', handleViewportWheel);
      viewportResizeObserver.disconnect();
      stopSpoutScanner();
      if (ws) {
        try { ws.close(); } catch {}
        ws = null;
      }
      destroyLicense();
      stopUpdateChecker();
      stopAutoEngine();
      stopMusicMotionEngine();
    };
  });

  // Track only the viewport fallback size. Canvas.svelte publishes the actual
  // canvas rectangle; App.svelte must never independently remeasure it.
  function updateViewportSize() {
    if (viewportEl) {
      viewportWidth = viewportEl.offsetWidth;
      viewportHeight = viewportEl.offsetHeight;
    }
  }

  /**
   * Bilinear interpolation: map a normalized (0-1) UV point through the layer's corner warp.
   * Returns the point in canvas-normalized (0-1) space.
   */
  function warpPointThroughCorners(corners: WarpCorners, u: number, v: number): Point2D {
    // u = horizontal (0=left, 1=right), v = vertical (0=bottom, 1=top) in our Y-up system
    const u1 = 1 - u;
    const v1 = 1 - v;
    return {
      x: corners.bottomLeft.x * u1 * v1
        + corners.bottomRight.x * u * v1
        + corners.topLeft.x * u1 * v
        + corners.topRight.x * u * v,
      y: corners.bottomLeft.y * u1 * v1
        + corners.bottomRight.y * u * v1
        + corners.topLeft.y * u1 * v
        + corners.topRight.y * u * v,
    };
  }

  /**
   * Inverse bilinear: map a canvas-normalized point back to the layer's local UV space.
   * Uses Newton-Raphson iteration. Returns { x: u, y: v }.
   */
  function inverseBilinearCorners(corners: WarpCorners, px: number, py: number): Point2D {
    let u = 0.5, v = 0.5;
    for (let i = 0; i < 8; i++) {
      const mapped = warpPointThroughCorners(corners, u, v);
      const ex = px - mapped.x;
      const ey = py - mapped.y;
      if (Math.abs(ex) < 0.0001 && Math.abs(ey) < 0.0001) break;

      // Partial derivatives
      const v1 = 1 - v;
      const dxdu = -corners.bottomLeft.x * v1 + corners.bottomRight.x * v1 - corners.topLeft.x * v + corners.topRight.x * v;
      const dxdv = -corners.bottomLeft.x * (1 - u) - corners.bottomRight.x * u + corners.topLeft.x * (1 - u) + corners.topRight.x * u;
      const dydu = -corners.bottomLeft.y * v1 + corners.bottomRight.y * v1 - corners.topLeft.y * v + corners.topRight.y * v;
      const dydv = -corners.bottomLeft.y * (1 - u) - corners.bottomRight.y * u + corners.topLeft.y * (1 - u) + corners.topRight.y * u;

      const det = dxdu * dydv - dxdv * dydu;
      if (Math.abs(det) < 1e-8) break;

      u += (ex * dydv - ey * dxdv) / det;
      v += (dxdu * ey - dydu * ex) / det;
    }
    return { x: Math.max(0, Math.min(1, u)), y: Math.max(0, Math.min(1, v)) };
  }

  const QUAD_WARP_SHAPE_TYPES = new Set(['circle', 'ellipse', 'star']);

  function isLayerShapeWarpable(layer: Layer | null | undefined): boolean {
    const t = layer?.layerShape?.type;
    return !!t && (QUAD_WARP_SHAPE_TYPES.has(t) || t === 'triangle');
  }

  function getDefaultLayerShapeControlPoints(type: string, shapeParams?: import('./lib/types').LayerShapeParams): Point2D[] {
    if (type === 'polygon') {
      // Handles ARE the polygon vertices (regular n-gon to start).
      const sides = Math.max(3, Math.min(12, Math.round(Number(shapeParams?.sides ?? 6))));
      const rotationRad = (Number(shapeParams?.rotation ?? 0) * Math.PI) / 180;
      const scale = Number(shapeParams?.scale ?? 1) || 1;
      const circumradius = (0.4 / Math.cos(Math.PI / sides)) * scale;
      const vertices: Point2D[] = [];
      for (let index = 0; index < sides; index++) {
        const angle = ((2 * index + 1) * Math.PI) / sides + rotationRad;
        vertices.push({
          x: 0.5 + circumradius * Math.cos(angle),
          y: 0.5 + circumradius * Math.sin(angle),
        });
      }
      return vertices;
    }
    if (QUAD_WARP_SHAPE_TYPES.has(type)) {
      // Corners at the layer bounds = identity warp until dragged.
      return [
        { x: 0, y: 1 },
        { x: 1, y: 1 },
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 0.5, y: 0.5 },
      ];
    }
    return [
      { x: 0.5, y: 0.88 },
      { x: 0.14, y: 0.14 },
      { x: 0.86, y: 0.14 },
    ];
  }

  function ensureActiveLayerShapeControlPoints() {
    if (!$selectedLayer || !$selectedLayer.layerShape || !isLayerShapeWarpable($selectedLayer)) return;
    const layerShape = $selectedLayer.layerShape;
    const existing = layerShape.controlPoints;
    const expected = getDefaultLayerShapeControlPoints(layerShape.type, layerShape.params);
    // Re-seed when absent, or when a polygon's side count changed (topology
    // change resets the warp, same rule as custom shapes).
    if (existing && existing.length > 0 && existing.length === expected.length) return;
    project.initShapeControlPoints($selectedLayer.id, expected);
  }

  $: if (
    shapeWarpModeEnabled &&
    $selectedLayer?.layerShape?.type === 'polygon' &&
    ($selectedLayer.layerShape.controlPoints?.length ?? 0) > 0 &&
    ($selectedLayer.layerShape.controlPoints?.length ?? 0) !==
      Math.max(3, Math.min(12, Math.round(Number($selectedLayer.layerShape.params.sides ?? 6))))
  ) {
    ensureActiveLayerShapeControlPoints();
  }

  /** Pointer travel since the press of a shape warp or mask point drag, as
   *  a canvas offset (y up). Shift moves the point a tenth as far. */
  function pointTravelTo(e: MouseEvent): Point2D {
    pointDragTravel = advanceDragTravel(pointDragTravel ?? beginDragTravel(e.clientX, e.clientY), e.clientX, e.clientY, e.shiftKey);
    return dragTravelNormalized(pointDragTravel, { width: canvasWidth, height: canvasHeight, zoom: viewportZoom }, true);
  }

  function startShapeControlPointDrag(index: number, e: MouseEvent) {
    if (!$selectedLayer || !$selectedLayer.layerShape) return;
    e.preventDefault();
    e.stopPropagation();
    ensureActiveLayerShapeControlPoints();
    selectMappingPoint({ kind: 'shape-control', layerId: $selectedLayer.id, index });
    draggingShapeControlPointIndex = index;
    // The drag starts from where the point is, not from the pointer.
    const start = get(selectedLayer)?.layerShape?.controlPoints?.[index];
    shapeControlDragStart = start ? { x: start.x, y: start.y } : null;
    pointDragTravel = beginDragTravel(e.clientX, e.clientY);
    window.addEventListener('mousemove', handleShapeControlPointDrag);
    window.addEventListener('mouseup', endShapeControlPointDrag);
  }

  function handleShapeControlPointDrag(e: MouseEvent) {
    if (draggingShapeControlPointIndex === null || !$selectedLayer || !$selectedLayer.layerShape || !shapeControlDragStart) return;
    // Moved where it is drawn (through the layer's corners) and mapped
    // back, so it follows the pointer and stays on the layer.
    const travel = pointTravelTo(e);
    const corners = $selectedLayer.corners;
    const next = corners
      ? dragQuadPoint(corners, shapeControlDragStart, travel, layerUsesPerspective($selectedLayer))
      : dragCanvasPoint(shapeControlDragStart, travel);
    if (next) project.setShapeControlPoint($selectedLayer.id, draggingShapeControlPointIndex, next);
  }

  function endShapeControlPointDrag() {
    if (draggingShapeControlPointIndex !== null) recordDiscreteAction();
    draggingShapeControlPointIndex = null;
    shapeControlDragStart = null;
    pointDragTravel = null;
    window.removeEventListener('mousemove', handleShapeControlPointDrag);
    window.removeEventListener('mouseup', endShapeControlPointDrag);
  }

  // ── Arrow keys on the mapping canvas ──
  // The one owner of the arrow keys for layer points: they move the point
  // pressed last (a corner or edge, a mesh point or tangent, a custom shape
  // vertex or curve handle, a shape warp point, a mask point), or the
  // selected layers when nothing is. One project pixel per press, Shift
  // ten, Alt a tenth (Alt moves a selected curve handle on its own). A held
  // key is one undo step. See lib/utils/mappingNudge.ts. The Screens tab's
  // handles have their own keys.
  function handleMappingKeyDown(e: KeyboardEvent) {
    if (e.key !== 'Escape' && !arrowDirection(e.key)) return;
    if (e.defaultPrevented || showInteractiveStudio) return;
    // The mapping canvas is on screen in the main workspace, and in VJ mode
    // while the stage screens are being edited on it.
    const canvasShown = get(workspace) === 'main' || (get(workspace) === 'vj' && get(vjStageEdit));
    if (!canvasShown || get(leftSidebarTab) === 'screens') return;
    const layer = get(selectedLayer);
    const proj = get(project);
    const plan = planMappingArrowKey({
      key: e.key,
      shiftKey: e.shiftKey,
      altKey: e.altKey,
      metaKey: e.metaKey,
      ctrlKey: e.ctrlKey,
      target: classifyKeyTarget(e.target as HTMLElement | null),
      focus: classifyKeyTarget(document.activeElement as HTMLElement | null),
    }, {
      layer,
      layers: proj.layers,
      selectedIds: get(selectedLayerIds),
      selection: get(mappingPointSelection),
      ctx: {
        shapeWarpEditing: shapeWarpModeEnabled,
        maskEditing: !!layer && get(maskEditingLayerId) === layer.id,
      },
      granularity: get(settings).ui.warpDragGranularity,
      projectWidth: proj.width,
      projectHeight: proj.height,
    });
    if (!plan) return;
    if (plan.type === 'release-handle') {
      selectMappingPoint(plan.selection);
      return;
    }
    if (plan.type === 'clear-selection') {
      clearMappingPointSelection();
      if (e.key !== 'Escape') e.preventDefault();
      return;
    }
    e.preventDefault();
    noteAltArrow(e);
    // A nudged corner takes its Shift-click group and, with linked corners
    // on, the other surfaces' corners on the same spot along with it.
    const sel = get(mappingPointSelection);
    const followed = sel?.kind === 'corner' && layer && sel.layerId === layer.id
      ? plan.patches.find((p) => p.layerId === layer.id && (p.patch as any).corners)
      : null;
    if (followed && sel?.kind === 'corner' && layer) {
      const moving = new Set(get(selectedLayerIds));
      const moves = followCornerMove(
        proj.layers, layer.id, sel.corner, layer.corners, (followed.patch as any).corners,
        get(mappingCornerGroup), get(linkSharedCorners), proj.width, proj.height, moving,
      );
      for (const { layerId, patch } of plan.patches) {
        if (!moves.has(layerId)) project.updateLayer(layerId, patch);
      }
      for (const [layerId, corners] of moves) {
        const patch = plan.patches.find((p) => p.layerId === layerId)?.patch ?? {};
        project.updateLayer(layerId, { ...patch, corners });
      }
      return;
    }
    // A nudged mesh point takes its Shift-click group along: each grouped
    // point moves by the same step on the screen.
    const meshGroup = get(mappingMeshGroup);
    if (sel?.kind === 'mesh' && !sel.tangent && layer?.meshGrid && sel.layerId === layer.id
      && meshGroup.length > 1 && meshGroupHas(meshGroup, sel)) {
      const own = plan.patches.find((p) => p.layerId === layer.id)?.patch as Partial<Layer> | undefined;
      const before = layer.meshGrid.points[sel.row]?.[sel.col];
      const after = own?.meshGrid?.points[sel.row]?.[sel.col];
      if (own && before && after) {
        const a0 = quadPoint(layer.corners, before.x, before.y);
        const a1 = quadPoint(layer.corners, after.x, after.y);
        const points = meshPointsMovedBy(layer.meshGrid.points, layer.corners, meshGroup, { x: a1.x - a0.x, y: a1.y - a0.y });
        for (const { layerId, patch } of plan.patches) {
          project.updateLayer(layerId, layerId === layer.id && points ? { ...patch, meshGrid: { ...layer.meshGrid, ...(patch as any).meshGrid, points } } : patch);
        }
        return;
      }
    }
    // updateLayer schedules one history snapshot after the last press.
    for (const { layerId, patch } of plan.patches) project.updateLayer(layerId, patch);
  }

  // Windows: releasing Alt on its own shows the menu bar. After Alt+arrow
  // nudges (here, on the Screens tab, in the Stage Designer) the release is
  // part of the nudge, so keep it from the menu.
  function handleMappingKeyUp(e: KeyboardEvent) {
    guardAltRelease(e);
  }

  // Viewport pan/zoom handlers
  /** Zoom the mapping canvas by `factor`, keeping the point (x, y) of the viewport still. */
  function zoomViewportAt(factor: number, x: number, y: number) {
    const newZoom = Math.max(0.1, Math.min(16, viewportZoom * factor));
    const zoomRatio = newZoom / viewportZoom;
    viewportPanX = x - (x - viewportPanX) * zoomRatio;
    viewportPanY = y - (y - viewportPanY) * zoomRatio;
    viewportZoom = newZoom;
  }

  /** Zoom buttons and shortcuts zoom around the middle of the canvas view. */
  function zoomViewportStep(direction: 1 | -1) {
    const rect = viewportEl?.getBoundingClientRect();
    zoomViewportAt(direction > 0 ? 1.25 : 0.8, (rect?.width ?? 0) / 2, (rect?.height ?? 0) / 2);
  }

  function handleViewportWheel(e: WheelEvent) {
    e.preventDefault();

    // Get mouse position relative to viewport
    const rect = viewportEl.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;
    const ui = get(settings).ui;
    // Line and page wheels (some mice, Windows) count in lines; trackpads in pixels.
    const pixels = (delta: number) => (e.deltaMode === 1 ? delta * 16 : e.deltaMode === 2 ? delta * rect.height : delta);

    // Trackpad style: a two-finger scroll pans. A pinch arrives as a
    // ctrl-wheel and always zooms.
    if (!e.ctrlKey && ui.canvasScrollGesture === 'pan') {
      viewportPanX -= pixels(e.deltaX);
      viewportPanY -= pixels(e.deltaY);
      return;
    }

    // Zoom by how far the wheel or fingers moved, not a fixed step per
    // event: a trackpad sends dozens of small events per gesture, and a
    // whole 10% step for each made the zoom race. Pinch deltas are smaller
    // still, so they count for more.
    const speed = Math.max(0.25, Math.min(3, Number(ui.canvasZoomSpeed) || 1));
    const perPixel = (e.ctrlKey ? 0.01 : 0.0015) * speed;
    const factor = Math.max(0.8, Math.min(1.25, Math.exp(-pixels(e.deltaY) * perPixel)));
    zoomViewportAt(factor, mouseX, mouseY);
  }

  // ── Layer hit-testing for click-to-select ──

  /** Cross product sign for point-in-triangle test */
  function triSign(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
    return (px - x2) * (y1 - y2) - (x1 - x2) * (py - y2);
  }

  /** Point-in-triangle using barycentric sign method */
  function pointInTriangle(px: number, py: number, v1: Point2D, v2: Point2D, v3: Point2D): boolean {
    const d1 = triSign(px, py, v1.x, v1.y, v2.x, v2.y);
    const d2 = triSign(px, py, v2.x, v2.y, v3.x, v3.y);
    const d3 = triSign(px, py, v3.x, v3.y, v1.x, v1.y);
    const hasNeg = (d1 < 0) || (d2 < 0) || (d3 < 0);
    const hasPos = (d1 > 0) || (d2 > 0) || (d3 > 0);
    return !(hasNeg && hasPos);
  }

  /** Point-in-quad: split the quad into two triangles and test both */
  function pointInQuad(px: number, py: number, corners: WarpCorners): boolean {
    const { topLeft: tl, topRight: tr, bottomLeft: bl, bottomRight: br } = corners;
    return pointInTriangle(px, py, tl, tr, br) || pointInTriangle(px, py, tl, br, bl);
  }

  /** Hit-test layers (topmost first). Returns layer id or null. */
  function hitTestLayers(normalizedX: number, normalizedY: number): string | null {
    const currentLayers = get(project).layers;
    // layers[0] is rendered on top (engine.render reverses the plan), so
    // iterate forward to hit the visually topmost layer first.
    for (let i = 0; i < currentLayers.length; i++) {
      const layer = currentLayers[i];
      if (!layer.visible || layer.locked) continue;
      if (!layer.corners || !pointInQuad(normalizedX, normalizedY, layer.corners)) continue;
      // For layers with a non-rect layerShape, narrow the hit to the
      // actual polygon — bbox quad is a click-area trap; users
      // dragging across a busy stage of polygons would lose select
      // accuracy on overlapping bboxes. Tessellate the customPoints
      // (so beziers contribute their curve, not just their anchors)
      // and run a ray-cast point-in-polygon test in layer-local UV
      // space (inverseBilinear unwraps the warp).
      const shape = layer.layerShape;
      if (
        shape?.enabled &&
        shape.type === 'custom' &&
        shape.params?.customPoints &&
        shape.params.customPoints.length >= 3
      ) {
        const local = inverseBilinearCorners(layer.corners, normalizedX, normalizedY);
        const tessellated = tessellateBezierPolygon(shape.params.customPoints);
        if (!pointInPolygon2D(local.x, local.y, tessellated)) {
          continue;  // Inside the bbox but outside the shape → skip.
        }
      }
      return layer.id;
    }
    return null;
  }

  /** Tessellate a BezierPoint[] polygon into a dense point list for
   *  hit-testing.  Mirrors engine.ts tessellateMaskShape but in this
   *  module to avoid pulling renderer code into the UI layer. 16
   *  samples per curve segment is enough resolution for click
   *  accuracy without hot-path overhead. */
  function tessellateBezierPolygon(anchors: import('./lib/types').BezierPoint[]): Point2D[] {
    const out: Point2D[] = [];
    const STEPS = 16;
    for (let i = 0; i < anchors.length; i++) {
      const a = anchors[i];
      const b = anchors[(i + 1) % anchors.length];
      out.push({ x: a.x, y: a.y });
      if (a.cpOut || b.cpIn) {
        const cp1 = a.cpOut ?? a;
        const cp2 = b.cpIn  ?? b;
        for (let s = 1; s < STEPS; s++) {
          const t = s / STEPS, mt = 1 - t;
          out.push({
            x: mt*mt*mt*a.x + 3*mt*mt*t*cp1.x + 3*mt*t*t*cp2.x + t*t*t*b.x,
            y: mt*mt*mt*a.y + 3*mt*mt*t*cp1.y + 3*mt*t*t*cp2.y + t*t*t*b.y,
          });
        }
      }
    }
    return out;
  }

  function pointInPolygon2D(px: number, py: number, poly: Point2D[]): boolean {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x, yi = poly[i].y;
      const xj = poly[j].x, yj = poly[j].y;
      const intersect = ((yi > py) !== (yj > py)) &&
        (px < ((xj - xi) * (py - yi)) / ((yj - yi) || 1e-9) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  // Clipboard state for copy/paste
  let clipboardLayers: string[] = []; // Serialized JSON strings (safe to clone)

  const DRAG_SELECT_THRESHOLD_PX = 5;
  const VIEWPORT_SELECTION_INTERACTIVE_SELECTOR = [
    '.viewport-info',
    '.warp-handles-offset .handle',
    '.warp-handles-offset .tangent-handle',
    '.warp-handles-offset .mask-place-layer',
    '.custom-shape-handles',
    '.chase-badges-done',
    '.layer-shape-warp-overlay',
    '.shape-interaction-overlay',
    '.mask-overlay',
    '.mask-anchor',
    '.mask-handle',
    '.mask-pen-toolbar',
    '.paint-mask-overlay',
    '.light-painting-overlay',
    '.lp-draw-overlay',
    '[data-editor-pointer-owner="light-painting"]',
    '.native-engine-pending',
    '.native-engine-pending__actions',
    // Map Sim calibration pad (the crosshair the operator drags onto a
    // physical feature) when Map Sim runs inside the editor window.
    '.psim-calibration-pad',
    // Any control over the canvas (the dome view switch and its sliders,
    // the Live edit bar, a pick's Done): pressing one must not start a
    // selection, whose pointer capture would take the click from it.
    'button',
    'input',
    'select',
    'textarea',
    'label',
    'a[href]',
    '[role="button"]',
    '[role="radio"]',
    '[role="checkbox"]',
    '[data-viewport-ui]',
  ].join(', ');

  // Right-click on the canvas: the surfaces under the pointer, topmost
  // first, to pick one hidden behind others or show a test card on it.
  let layersHereMenu: { x: number; y: number; items: Array<{ id: string; name: string; locked: boolean }>; selection: string[]; traceable: string[] } | null = null;

  function handleViewportContextMenu(e: MouseEvent) {
    if (e.defaultPrevented || linesDrawingMode !== 'none') return;
    if (get(leftSidebarTab) === 'screens') return;
    const target = e.target instanceof Element ? e.target : null;
    if (target?.closest('.viewport-zoom, .handle, input, textarea, select, button')) return;
    const at = viewportClientToCanvasCoords(e.clientX, e.clientY);
    if (!pointIsInsideCanvas(at)) return;
    const all = get(project).layers;
    const items = layersAtPoint(all, at).map((l) => ({ id: l.id, name: l.name, locked: !!l.locked }));
    // With several layers selected, the menu also acts on the selection.
    const ids = get(selectedLayerIds);
    const selection = ids.length > 1 ? [...ids] : [];
    const traceable = selection.filter((id) => {
      const l = all.find((x) => x.id === id);
      return !!l && l.type !== 'lines' && l.type !== 'group' && l.type !== 'mask' && !!layerSides(l);
    });
    if (items.length === 0 && selection.length === 0) return;
    e.preventDefault();
    layersHereMenu = { x: e.clientX, y: e.clientY, items, selection, traceable };
  }

  function pickLayerHere(id: string) {
    project.selectLayer(id);
    layersHereMenu = null;
  }

  function viewportClientToCanvasCoords(clientX: number, clientY: number): Point2D {
    const rect = viewportEl.getBoundingClientRect();
    const mouseX = clientX - rect.left;
    const mouseY = clientY - rect.top;
    const contentX = (mouseX - viewportPanX) / viewportZoom;
    const contentY = (mouseY - viewportPanY) / viewportZoom;
    return {
      x: (contentX - canvasOffsetX) / canvasWidth,
      y: 1 - ((contentY - canvasOffsetY) / canvasHeight),
    };
  }

  function viewportClientToLocalCoords(clientX: number, clientY: number): { x: number; y: number } {
    const rect = viewportEl.getBoundingClientRect();
    return {
      x: clientX - rect.left,
      y: clientY - rect.top,
    };
  }

  function layerIntersectsSelectionRect(layer: Layer, minX: number, maxX: number, minY: number, maxY: number): boolean {
    if (!layer.corners) return false;
    const c = layer.corners;
    const points = [c.topLeft, c.topRight, c.bottomLeft, c.bottomRight];
    if (points.some(pt => pt.x >= minX && pt.x <= maxX && pt.y >= minY && pt.y <= maxY)) return true;

    const layerMinX = Math.min(...points.map(pt => pt.x));
    const layerMaxX = Math.max(...points.map(pt => pt.x));
    const layerMinY = Math.min(...points.map(pt => pt.y));
    const layerMaxY = Math.max(...points.map(pt => pt.y));
    const centerX = (layerMinX + layerMaxX) / 2;
    const centerY = (layerMinY + layerMaxY) / 2;
    if (centerX >= minX && centerX <= maxX && centerY >= minY && centerY <= maxY) return true;

    const rectCorners: Point2D[] = [
      { x: minX, y: minY },
      { x: maxX, y: minY },
      { x: maxX, y: maxY },
      { x: minX, y: maxY },
    ];
    if (rectCorners.some(pt => pointInQuad(pt.x, pt.y, c))) return true;

    return layerMaxX >= minX && layerMinX <= maxX && layerMaxY >= minY && layerMinY <= maxY;
  }

  function collectLayerIdsInSelectionRect(a: Point2D, b: Point2D): string[] {
    const minX = Math.max(0, Math.min(a.x, b.x));
    const maxX = Math.min(1, Math.max(a.x, b.x));
    const minY = Math.max(0, Math.min(a.y, b.y));
    const maxY = Math.min(1, Math.max(a.y, b.y));
    if (maxX < minX || maxY < minY) return [];

    const hitIds: string[] = [];
    for (const layer of get(project).layers) {
      if (!layer.visible || layer.locked || !layer.corners) continue;
      if (layerIntersectsSelectionRect(layer, minX, maxX, minY, maxY)) hitIds.push(layer.id);
    }
    return hitIds;
  }

  function pointIsInsideCanvas(p: Point2D): boolean {
    return p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1;
  }

  function beginViewportSelectionGesture(e: MouseEvent | PointerEvent): boolean {
    if (!viewportEl) return false;
    if (viewportSelectionGesture) {
      e.preventDefault();
      return true;
    }
    // Never start a marquee drag-select while a modal canvas editing tool owns
    // the pointer. Mask pen editing and light-painting draw/path-edit each have
    // their own click-to-add-point / click-to-stroke handlers on full-viewport
    // overlays; because the marquee begins on pointerdown (which those overlays
    // don't stop), without this guard it hijacks those clicks.
    // The Screens tab edits screens, not layers: a click or drag on the
    // canvas there must not pick or marquee-select the layers behind them.
    if (get(leftSidebarTab) === 'screens') return false;
    if ($selectedLayer?.mask?.enabled && $maskEditingLayerId === $selectedLayer.id) return false;
    if ($selectedLayer && $paintMaskLayerId === $selectedLayer.id) return false;
    if ($selectedLightPaintingLayer && (lpDrawingEnabled || lpIsPathEditMode)) return false;
    const target = e.target instanceof Element ? e.target : null;
    if (
      target?.closest(VIEWPORT_SELECTION_INTERACTIVE_SELECTOR)
    ) return false;

    const start = viewportClientToCanvasCoords(e.clientX, e.clientY);
    const hitLayerId = pointIsInsideCanvas(start) ? hitTestLayers(start.x, start.y) : null;
    const isToggle = e.ctrlKey || e.metaKey;
    viewportSelectionGesture = {
      start,
      startClientX: e.clientX,
      startClientY: e.clientY,
      hitLayerId,
      isToggle,
      initialSelection: get(selectedLayerIds),
      active: false,
    };

    if (!hitLayerId && !isToggle) {
      clearMappingPointSelection();
    }
    e.preventDefault();
    return true;
  }

  function handleViewportPointerDown(e: PointerEvent) {
    if (e.button !== 0 || e.isPrimary === false) return;
    if (e.altKey || isSpacePressed) return;
    if (beginViewportSelectionGesture(e)) {
      try {
        (e.currentTarget as HTMLElement | null)?.setPointerCapture?.(e.pointerId);
      } catch {
        // Pointer capture is best-effort; window listeners still keep the drag alive.
      }
    }
  }

  function handleViewportMouseDown(e: MouseEvent) {
    // Middle mouse button, Alt+left click, or Space+left click for panning
    if (e.button === 1 || (e.button === 0 && e.altKey) || (e.button === 0 && isSpacePressed)) {
      e.preventDefault();
      e.stopPropagation();
      isPanning = true;
      panStartX = e.clientX;
      panStartY = e.clientY;
      panStartPanX = viewportPanX;
      panStartPanY = viewportPanY;
      return;
    }

    // Left click: click-to-select, or drag into marquee select even when
    // the drag starts on top of an existing slice/layer body.
    if (e.button === 0 && viewportEl) {
      beginViewportSelectionGesture(e);
    }
  }

  // Drag-select state
  let dragSelectStart: { x: number; y: number } | null = null;
  let dragSelectCurrent: { x: number; y: number } | null = null;
  let dragSelectViewportStart: { x: number; y: number } | null = null;
  let dragSelectViewportCurrent: { x: number; y: number } | null = null;
  let isDragSelecting = false;
  let viewportSelectionGesture: {
    start: Point2D;
    startClientX: number;
    startClientY: number;
    hitLayerId: string | null;
    isToggle: boolean;
    initialSelection: string[];
    active: boolean;
  } | null = null;

  function updateViewportSelectionGesture(e: MouseEvent | PointerEvent): boolean {
    const gesture = viewportSelectionGesture;
    if (!gesture) return false;

    const distance = Math.hypot(e.clientX - gesture.startClientX, e.clientY - gesture.startClientY);
    if (!gesture.active && distance < DRAG_SELECT_THRESHOLD_PX) return true;

    e.preventDefault();
    if (!gesture.active) {
      gesture.active = true;
      isDragSelecting = true;
      dragSelectStart = gesture.start;
      dragSelectViewportStart = viewportClientToLocalCoords(gesture.startClientX, gesture.startClientY);
      clearMappingPointSelection();
    }

    const current = viewportClientToCanvasCoords(e.clientX, e.clientY);
    dragSelectCurrent = current;
    dragSelectViewportCurrent = viewportClientToLocalCoords(e.clientX, e.clientY);

    const hitIds = collectLayerIdsInSelectionRect(gesture.start, current);
    const nextIds = gesture.isToggle
      ? [...gesture.initialSelection, ...hitIds.filter(id => !gesture.initialSelection.includes(id))]
      : hitIds;
    if (nextIds.length > 0) {
      project.setLayerSelection(nextIds[0], nextIds);
    } else if (!gesture.isToggle) {
      project.selectLayer(null);
    }
    return true;
  }

  function finishViewportSelectionGesture(e?: MouseEvent | PointerEvent): boolean {
    const gesture = viewportSelectionGesture;
    if (!gesture) return false;

    if (!gesture.active) {
      clearMappingPointSelection();
      if (gesture.hitLayerId) {
        if (gesture.isToggle) {
          const exists = gesture.initialSelection.includes(gesture.hitLayerId);
          const nextIds = exists
            ? gesture.initialSelection.filter(id => id !== gesture.hitLayerId)
            : [...gesture.initialSelection, gesture.hitLayerId];
          project.setLayerSelection(gesture.hitLayerId, nextIds.length > 0 ? nextIds : [gesture.hitLayerId]);
        } else {
          project.selectLayer(gesture.hitLayerId);
        }
      } else if (!gesture.isToggle) {
        project.selectLayer(null);
      }
    } else {
      e?.preventDefault();
    }

    viewportSelectionGesture = null;
    dragSelectStart = null;
    dragSelectCurrent = null;
    dragSelectViewportStart = null;
    dragSelectViewportCurrent = null;
    isDragSelecting = false;
    if (e && 'pointerId' in e) {
      try {
        viewportEl?.releasePointerCapture?.(e.pointerId);
      } catch {
        // Capture auto-releases on pointerup in browsers that support it.
      }
    }
    return true;
  }

  function handleViewportMouseMove(e: MouseEvent) {
    if (updateViewportSelectionGesture(e)) return;

    if (isPanning) {
      viewportPanX = panStartPanX + (e.clientX - panStartX);
      viewportPanY = panStartPanY + (e.clientY - panStartY);
    }

    // Send cursor position to output window (normalized 0-1 canvas
    // coordinates), at most once per frame.
    if (viewportEl) {
      const coords = mouseToCanvasCoords(e);
      if (coords.x >= 0 && coords.x <= 1 && coords.y >= 0 && coords.y <= 1) {
        cursorBroadcastFrame.schedule(coords.x, coords.y);
      }
    }
  }

  const cursorBroadcastFrame = createFrameCoalescer((x: number, y: number) => broadcastCursorPosition(x, y));

  function handleViewportMouseUp(e: MouseEvent) {
    if (e.button === 0 && finishViewportSelectionGesture(e)) return;

    if (e.button === 1 || e.button === 0) {
      isPanning = false;
    }
  }

  function handleViewportMouseLeave() {
    // Clear cursor on output window when mouse leaves viewport (a position
    // still waiting for its frame would draw it again).
    cursorBroadcastFrame.cancel();
    broadcastCursorClear();
  }

  function resetViewportTransform() {
    viewportZoom = 1;
    viewportPanX = 0;
    viewportPanY = 0;
  }

  // WebSocket connection state for mobile
  let wsServerReady = false;   // Desktop is connected to WS server (can show QR)
  let mobileConnected = false; // At least one mobile client is connected
  let clientCount = 0;
  let wsPort = DEFAULT_REMOTE_WS_PORT;
  let httpPort = DEFAULT_REMOTE_HTTP_PORT; // HTTP info server port
  // Every device on the remote's servers presents this, the desktop included.
  let pairingToken = '';
  let desktopCredential = '';

  // Token and ports for the LAN remote, from main. Outside the desktop app
  // there are none and the defaults stand.
  async function loadRemotePairing() {
    const info = await getRemotePairingInfo();
    if (!info) return;
    pairingToken = info.token;
    desktopCredential = info.desktopCredential || '';
    wsPort = info.wsPort;
    httpPort = info.httpPort;
  }
  const LP_LIVE_PREVIEW_SYNC_INTERVAL_MS = 50;
  const LP_LIVE_PREVIEW_MAX_POINTS = 300;

  function resampleLightPaintingPreviewPoints(points: any[], maxCount = LP_LIVE_PREVIEW_MAX_POINTS) {
    if (points.length <= maxCount) return points.slice();

    const result: any[] = [];
    const step = (points.length - 1) / (maxCount - 1);
    for (let i = 0; i < maxCount; i++) {
      const idx = i * step;
      const lo = Math.floor(idx);
      const hi = Math.min(lo + 1, points.length - 1);
      const t = idx - lo;
      const a = points[lo];
      const b = points[hi];
      result.push({
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
        pressure: (a.pressure ?? 0.5) + ((b.pressure ?? 0.5) - (a.pressure ?? 0.5)) * t,
        timestamp: (a.timestamp ?? 0) + ((b.timestamp ?? 0) - (a.timestamp ?? 0)) * t,
      });
    }
    return result;
  }

  /** A finished stroke from the iPad: smoothed as the desktop's own, replacing one with the same id (one undo step). */
  function addRemoteLightPaintingStroke(layerId: string, brush: unknown, points: RemotePoint[], duration: number, strokeId: string | null) {
    const layer = get(project).layers.find((l) => l.id === layerId);
    if (!layer?.lightPaintingContent) return;
    runAsOneStep(() => {
      if (strokeId && layer.lightPaintingContent!.strokes.some((st) => st.id === strokeId)) project.removeLightPaintingStroke(layerId, strokeId);
      project.addLightPaintingStroke(layerId, remoteStroke(strokeId ?? generateUUID(), brush, points, duration));
    });
  }

  function cancelMobileLightPaintingPreview(state: any) {
    if (state?.previewRafId !== null && state?.previewRafId !== undefined) {
      cancelAnimationFrame(state.previewRafId);
      state.previewRafId = null;
    }
  }

  function flushMobileLightPaintingPreview(state: any, force = false) {
    if (!state || state.points.length < 2) return;

    const now = performance.now();
    // Link ink previews every display frame (its samples already arrive once per iPad frame).
    if (!force && !state.ink && now - (state.lastPreviewSyncTime ?? 0) < LP_LIVE_PREVIEW_SYNC_INTERVAL_MS) return;

    state.lastPreviewSyncTime = now;
    project.updateLightPaintingContent(state.layerId, {
      livePreviewStroke: {
        points: resampleLightPaintingPreviewPoints(state.points),
        brush: state.brush,
      },
    });
  }

  /** Line looks an iPad may pick (stroke types the desktop draws natively). */
  const IPAD_LINE_STYLES = [
    { type: 'neon', label: 'Neon' }, { type: 'glow', label: 'Glow' }, { type: 'laser', label: 'Laser' }, { type: 'electric', label: 'Electric' },
    { type: 'comet', label: 'Comet' }, { type: 'neonTube', label: 'Neon tube' }, { type: 'fiber', label: 'Fiber' }, { type: 'scanner', label: 'Scanner' },
  ];
  /** The Lines layer an iPad draws into: the one it names, or a new full-frame one above `overLayerId` (its id, never a guess). */
  function ensureLinesLayer(layerId: unknown, overLayerId: unknown, name?: string): string | null {
    const have = typeof layerId === 'string' && layerId !== 'new' ? get(project).layers.find((l) => l.id === layerId && l.type === 'lines') : null;
    if (have) return have.id;
    if (typeof overLayerId === 'string' && get(project).layers.some((l) => l.id === overLayerId)) project.selectLayer(overLayerId);
    const before = new Set(get(project).layers.map((l) => l.id));
    project.addLinesLayer(name);
    return get(project).layers.find((l) => !before.has(l.id) && l.type === 'lines')?.id ?? null;
  }
  const nextLineZ = (layer: any) => Math.max(-1, ...(layer.linesContent?.elements ?? []).map((e: any) => e.zIndex ?? 0)) + 1;
  /** An iPad's line look onto a line: the style type, colour (0..1 rgb), width and glow, checked. */
  function applyIpadLineStyle(el: any, style: any) {
    if (!style || typeof style !== 'object') return;
    const type = IPAD_LINE_STYLES.some((t) => t.type === style.type) ? style.type : el.stroke.type;
    const color = Array.isArray(style.color) && style.color.length >= 3 && style.color.every((v: unknown) => Number.isFinite(v)) ? [...style.color.slice(0, 3).map((v: number) => Math.max(0, Math.min(1, v))), 1] : el.stroke.color;
    el.stroke = { ...el.stroke, type, color, ...(Number.isFinite(style.width) ? { width: Math.max(0.5, Math.min(60, style.width)) } : {}), ...(Number.isFinite(style.glow) ? { glowSize: Math.max(0, Math.min(80, style.glow)) } : {}) };
  }
  /** Desktop Link ink streams, by the iPad's stream id (several at once, each owned). */
  const inkStreams = new Map<string, any>();
  function scheduleMobileLightPaintingPreview(state: any) {
    if (!state || state.previewRafId != null) return;
    state.previewRafId = requestAnimationFrame(() => {
      state.previewRafId = null;
      flushMobileLightPaintingPreview(state);
    });
  }

  let ws: WebSocket | null = null;

  // Connect to WebSocket server as desktop host
  let connectionError = '';

  /** The newest phone camera or Phone Vision session: what the Phone Vision tools act on. */
  let phoneVisionSessionId: string | null = null;
  let phoneVisionDataChannel: RTCDataChannel | null = null;

  // Phone camera / depth feeds (WebRTC): each a named live source whose frames
  // go to the render core. See lib/mobile/phoneFeedReceiver.ts.
  const phoneFeedReceiver = new PhoneFeedReceiver({
    send: (payload) => sendPhoneVisionSignal(payload),
    createPeer: () => new RTCPeerConnection(),
    sink: phoneFeedCoreSink(),
    maxEdge: phoneFeedSlotEdge,
    frameSource: trackFrameSource,
    scale: canvasScaler(),
    thumbnail: (frame) => phoneFeedThumbnail(frame),
    media: {
      put: (item) => {
        if (get(mediaLibrary).some(existing => existing.id === item.id)) mediaLibrary.updateItem(item.id, item);
        else mediaLibrary.addItem(item);
      },
      remove: (id) => {
        if (get(mediaLibrary).some(existing => existing.id === id)) mediaLibrary.removeItem(id);
      },
    },
    onDataChannel: (sessionId, channel) => {
      if (sessionId === phoneVisionSessionId) attachPhoneVisionDataChannel(channel);
      else try { channel.close(); } catch {}
    },
    onChange: (session) => followPhoneFeedSession(session),
  });
  setPhoneFeedStopHandler((key) => phoneFeedReceiver.stopFromDesktop(key));
  onDestroy(() => {
    setPhoneFeedStopHandler(null);
    phoneFeedReceiver.stopAll('stopped');
  });

  /** The Phone Vision panel follows the newest camera session's state. */
  function followPhoneFeedSession(session: PhoneFeedSessionView) {
    if (session.sessionId !== phoneVisionSessionId) return;
    const state = session.state;
    if (state.phase === 'ended') {
      if (state.reason === 'failed') {
        phoneVision.update(current => ({ ...current, status: 'failed', error: state.message }));
        try { phoneVisionDataChannel?.close(); } catch {}
        phoneVisionDataChannel = null;
        phoneVisionSessionId = null;
      } else {
        destroyPhoneVisionSession(true);
      }
      return;
    }
    const status = state.phase === 'live' || state.phase === 'stalled' ? 'live' : 'connecting';
    const error = state.phase === 'stalled' ? 'No frames from the phone.' : '';
    phoneVision.update(current => (current.status === status && current.error === error && current.label === session.label
      ? current
      : { ...current, status, sessionId: session.sessionId, label: session.label, error }));
  }

  function isPhoneVisionRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function clampPhoneVision01(value: unknown): number {
    const n = Number(value);
    return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;
  }

  function phoneVisionFacingMode(raw: Record<string, unknown>): 'environment' | 'user' {
    return raw.facingMode === 'user' ? 'user' : 'environment';
  }

  function phoneVisionCaptureProfileFrom(raw: unknown): PhoneVisionCaptureProfile {
    return raw === 'rgb-fast' || raw === 'person-aura' || raw === 'lidar-depth' || raw === 'object-relief'
      ? raw
      : 'object-relief';
  }

  function phoneVisionDepthPipelineFrom(raw: unknown, fallback: PhoneVisionDepthPipeline): PhoneVisionDepthPipeline {
    return raw === 'none' || raw === 'image-estimated' || raw === 'native-depth'
      ? raw
      : fallback;
  }

  function phoneVisionSegmentationPipelineFrom(
    raw: unknown,
    fallback: PhoneVisionSegmentationPipeline,
  ): PhoneVisionSegmentationPipeline {
    return raw === 'none' || raw === 'person-mask' || raw === 'object-edge'
      ? raw
      : fallback;
  }

  function phoneVisionCapabilitiesFrom(raw: unknown, facingMode: 'environment' | 'user'): PhoneVisionCapabilities {
    const fallback = defaultPhoneVisionCapabilities(facingMode);
    if (!isPhoneVisionRecord(raw)) return fallback;
    const captureProfile = phoneVisionCaptureProfileFrom(raw.captureProfile ?? fallback.captureProfile);
    const profiledFallback = defaultPhoneVisionCapabilities(facingMode, captureProfile);
    const depthPipeline = phoneVisionDepthPipelineFrom(raw.depthPipeline, profiledFallback.depthPipeline);
    const segmentationPipeline = phoneVisionSegmentationPipelineFrom(raw.segmentationPipeline, profiledFallback.segmentationPipeline);
    const nativeDepth = raw.nativeDepth === true || depthPipeline === 'native-depth';
    return {
      transport: raw.transport === 'browser-rtc' ? 'browser-rtc' : 'native-rtc',
      captureProfile,
      depthPipeline,
      segmentationPipeline,
      color: raw.color !== false,
      depth: raw.depth === true || depthPipeline !== 'none',
      nativeDepth,
      segmentation: raw.segmentation === true || segmentationPipeline !== 'none',
      calibration: raw.calibration !== false,
      facingMode: raw.facingMode === 'user' ? 'user' : facingMode,
      width: Number.isFinite(Number(raw.width)) ? Math.max(1, Math.floor(Number(raw.width))) : profiledFallback.width,
      height: Number.isFinite(Number(raw.height)) ? Math.max(1, Math.floor(Number(raw.height))) : profiledFallback.height,
      frameRate: Number.isFinite(Number(raw.frameRate)) ? Math.max(1, Math.min(120, Number(raw.frameRate))) : profiledFallback.frameRate,
    };
  }

  function phoneVisionRasterSampleFrom(raw: unknown, allowedFormats: string[]): PhoneVisionNativeRasterSample | undefined {
    if (!isPhoneVisionRecord(raw)) return undefined;
    const width = Math.floor(Number(raw.width));
    const height = Math.floor(Number(raw.height));
    const data = typeof raw.data === 'string' ? raw.data : '';
    const format = typeof raw.format === 'string' ? raw.format : '';
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return undefined;
    if (width > 256 || height > 256 || !allowedFormats.includes(format)) return undefined;
    if (!data || data.length > width * height * 4) return undefined;
    const sample: PhoneVisionNativeRasterSample = {
      kind: typeof raw.kind === 'string' ? raw.kind : 'sample',
      format,
      width,
      height,
      timestamp: Number.isFinite(Number(raw.timestamp)) ? Number(raw.timestamp) : Date.now(),
      data,
    };
    if (Number.isFinite(Number(raw.minDepth))) sample.minDepth = Number(raw.minDepth);
    if (Number.isFinite(Number(raw.maxDepth))) sample.maxDepth = Number(raw.maxDepth);
    return sample;
  }

  function phoneVisionNativeFrameFrom(raw: Record<string, unknown>): PhoneVisionNativeFrame {
    const depthSample = phoneVisionRasterSampleFrom(raw.depthSample, ['r8-depth-normalized']);
    const maskSample = phoneVisionRasterSampleFrom(raw.maskSample, ['r8-mask']);
    return {
      timestamp: Number.isFinite(Number(raw.timestamp)) ? Number(raw.timestamp) : Date.now(),
      width: Number.isFinite(Number(raw.width)) ? Math.max(1, Math.floor(Number(raw.width))) : 0,
      height: Number.isFinite(Number(raw.height)) ? Math.max(1, Math.floor(Number(raw.height))) : 0,
      captureProfile: phoneVisionCaptureProfileFrom(raw.captureProfile),
      facingMode: phoneVisionFacingMode(raw),
      depth: raw.depth === true || !!depthSample,
      ...(depthSample ? { depthSample } : {}),
      ...(maskSample ? { maskSample } : {}),
    };
  }

  function handlePhoneVisionNativeFrame(raw: Record<string, unknown>) {
    if (!phoneVisionSessionId && typeof raw.sessionId === 'string') {
      registerPhoneVisionNativeSession(raw.sessionId, raw);
    }
    if (raw.sessionId && raw.sessionId !== phoneVisionSessionId) return;
    const nativeFrame = phoneVisionNativeFrameFrom(raw);
    phoneVision.update(state => ({
      ...state,
      nativeFrame,
      capabilities: {
        ...state.capabilities,
        captureProfile: nativeFrame.captureProfile,
        facingMode: nativeFrame.facingMode,
        depth: state.capabilities.depth || !!nativeFrame.depthSample,
        nativeDepth: state.capabilities.nativeDepth || !!nativeFrame.depthSample,
        depthPipeline: nativeFrame.depthSample ? 'native-depth' : state.capabilities.depthPipeline,
        segmentation: state.capabilities.segmentation || !!nativeFrame.maskSample,
        segmentationPipeline: nativeFrame.maskSample ? 'person-mask' : state.capabilities.segmentationPipeline,
      },
    }));
  }

  function registerPhoneVisionNativeSession(
    sessionId: string,
    detail: Record<string, unknown> = {},
  ) {
    destroyPhoneVisionSession(false);
    phoneVisionSessionId = sessionId;
    const facingMode = phoneVisionFacingMode(detail);
    const capabilityDetail = isPhoneVisionRecord(detail.capabilities)
      ? {
          ...detail.capabilities,
          captureProfile: detail.capabilities.captureProfile ?? detail.captureProfile,
        }
      : {
          captureProfile: detail.captureProfile,
        };
    const capabilities = phoneVisionCapabilitiesFrom(capabilityDetail, facingMode);
    phoneVision.set({
      status: 'live',
      sessionId,
      label: 'Phone Vision',
      error: '',
      capabilities,
      nativeFrame: null,
      calibrationPoints: [],
      activeLayers: [],
      lastEffect: null,
    });
    sendPhoneVisionStatus('live', { nativeOnly: true });
  }

  function phoneVisionCalibrationFrom(raw: unknown): PhoneVisionCalibrationPoint[] {
    if (!Array.isArray(raw)) return [];
    return raw
      .map((entry, fallbackIndex) => {
        if (!isPhoneVisionRecord(entry)) return null;
        const rawIndex = Number(entry.index);
        const index = Number.isFinite(rawIndex)
          ? Math.max(0, Math.min(3, Math.floor(rawIndex)))
          : Math.max(0, Math.min(3, fallbackIndex));
        return {
          x: clampPhoneVision01(entry.x),
          y: clampPhoneVision01(entry.y),
          index,
        };
      })
      .filter((point): point is PhoneVisionCalibrationPoint => !!point)
      .slice(0, 4);
  }

  function phoneVisionCornersFrom(raw: unknown): WarpCorners | null {
    const points = phoneVisionCalibrationFrom(raw);
    const byIndex = new Map<number, PhoneVisionCalibrationPoint>();
    for (const point of points) byIndex.set(point.index, point);
    const tl = byIndex.get(0);
    const tr = byIndex.get(1);
    const br = byIndex.get(2);
    const bl = byIndex.get(3);
    if (!tl || !tr || !br || !bl) return null;
    return {
      topLeft: { x: tl.x, y: tl.y },
      topRight: { x: tr.x, y: tr.y },
      bottomRight: { x: br.x, y: br.y },
      bottomLeft: { x: bl.x, y: bl.y },
    };
  }

  function applyPhoneVisionCalibration(layerId: string, raw: unknown): boolean {
    const corners = phoneVisionCornersFrom(raw);
    if (!corners) return false;
    project.updateLayer(layerId, { warpMode: 'corners', corners });
    return true;
  }

  function applyPhoneVisionCalibrationToActiveLayers(raw: unknown): number {
    const corners = phoneVisionCornersFrom(raw);
    if (!corners) return 0;
    const active = get(phoneVision).activeLayers;
    if (active.length === 0) return 0;
    const existingIds = new Set(get(project).layers.map(layer => layer.id));
    let calibratedCount = 0;
    for (const activeLayer of active) {
      if (!existingIds.has(activeLayer.id)) continue;
      project.updateLayer(activeLayer.id, { warpMode: 'corners', corners });
      calibratedCount += 1;
    }
    const existingActiveCount = active.filter(layer => existingIds.has(layer.id)).length;
    if (calibratedCount > 0 || existingActiveCount !== active.length) {
      phoneVision.update(state => ({
        ...state,
        activeLayers: state.activeLayers
          .filter(layer => existingIds.has(layer.id))
          .map(layer => ({ ...layer, calibrated: calibratedCount > 0 ? true : layer.calibrated })),
      }));
    }
    return calibratedCount;
  }

  function resetPhoneVisionActiveLayerCalibration(): number {
    const active = get(phoneVision).activeLayers;
    if (active.length === 0) return 0;
    const existingIds = new Set(get(project).layers.map(layer => layer.id));
    const corners = createDefaultCorners();
    let resetCount = 0;
    for (const activeLayer of active) {
      if (!existingIds.has(activeLayer.id)) continue;
      project.updateLayer(activeLayer.id, { warpMode: 'corners', corners });
      resetCount += 1;
    }
    phoneVision.update(state => ({
      ...state,
      activeLayers: state.activeLayers
        .filter(layer => existingIds.has(layer.id))
        .map(layer => ({ ...layer, calibrated: false })),
    }));
    return resetCount;
  }

  function phoneVisionAuraParams(raw: Record<string, unknown>): Record<string, any> {
    const preset = (raw.auraPreset === 'object-halo' || raw.auraPreset === 'edge-trace' || raw.auraPreset === 'body-glow')
      ? raw.auraPreset as PhoneVisionAuraPreset
      : 'body-glow';
    const capabilities = phoneVisionCapabilitiesFrom(raw.capabilities, phoneVisionFacingMode(raw));
    const base = {
      afIntensity: 1.25,
      afRadius: 18,
      afEdgeAmount: 0.75,
      afLumaAmount: 0.35,
      afAudioReact: 0.35,
      afHueShift: 0.2,
      afTintR: 0.45,
      afTintG: 0.9,
      afTintB: 1,
      afMode: 1,
    };
    const presets: Record<PhoneVisionAuraPreset, Partial<typeof base>> = {
      'body-glow': {
        afIntensity: 1.35,
        afRadius: 22,
        afEdgeAmount: 0.55,
        afLumaAmount: 0.42,
        afAudioReact: 0.42,
      },
      'object-halo': {
        afIntensity: 1.1,
        afRadius: 14,
        afEdgeAmount: 0.9,
        afLumaAmount: 0.25,
        afHueShift: 0.05,
        afTintR: 0.55,
        afTintG: 1,
        afTintB: 0.78,
      },
      'edge-trace': {
        afIntensity: 1.6,
        afRadius: 8,
        afEdgeAmount: 1,
        afLumaAmount: 0.12,
        afAudioReact: 0.2,
        afHueShift: 0.38,
        afTintR: 0.25,
        afTintG: 0.75,
        afTintB: 1,
      },
    };
    const pipelineTuning = capabilities.segmentationPipeline === 'person-mask'
      ? { afEdgeAmount: 0.78, afLumaAmount: 0.48, afRadius: 24 }
      : capabilities.segmentationPipeline === 'object-edge'
        ? { afEdgeAmount: 0.95, afLumaAmount: 0.28 }
        : {};
    const nativeFrame = get(phoneVision).nativeFrame;
    const wantsNativeMask = capabilities.segmentationPipeline === 'person-mask' || !!nativeFrame?.maskSample;
    const nativeTuning = wantsNativeMask
      ? {
          nativeMaskStream: true,
          ...(nativeFrame?.maskSample ? {
            nativeMaskWidth: nativeFrame.maskSample.width,
            nativeMaskHeight: nativeFrame.maskSample.height,
            nativeMaskFormat: nativeFrame.maskSample.format,
          } : {}),
        }
      : {};
    return { ...base, ...presets[preset], ...pipelineTuning, ...nativeTuning };
  }

  function phoneVisionPointCloudParams(raw: Record<string, unknown>) {
    const rawPreset = raw.pointCloudPreset;
    const preset = (rawPreset === 'human-ghost' || rawPreset === 'liquid-swarm' || rawPreset === 'object-relief')
      ? rawPreset as PhoneVisionPointCloudPreset
      : 'object-relief';
    const capabilities = phoneVisionCapabilitiesFrom(raw.capabilities, phoneVisionFacingMode(raw));
    const profile = capabilities.captureProfile;
    const nativeFrame = get(phoneVision).nativeFrame;
    const hasNativeDepth = capabilities.nativeDepth || !!nativeFrame?.depthSample;
    let depthSource = 'edge-density';
    if (hasNativeDepth) {
      depthSource = 'native-depth';
    } else if (profile === 'person-aura') {
      depthSource = 'luminance';
    } else if (profile === 'rgb-fast') {
      depthSource = 'saturation';
    }
    const base = {
      source: { type: 'media', mediaId: phoneFeedMediaId('camera') },
      mirrorX: phoneVisionFacingMode(raw) === 'user',
      captureProfile: profile,
      depthPipeline: capabilities.depthPipeline,
      segmentationPipeline: capabilities.segmentationPipeline,
      mode: 'depth-shift',
      depthAmount: 1.15,
      depthSource,
      depthCurve: 1.15,
      depthContrast: 1.35,
      depthSmoothing: 0.28,
      depthCenter: 0.42,
      depthMotion: 'breathe',
      depthMotionAmount: 0.22,
      depthMotionSpeed: 0.42,
      depthMotionScale: 4.2,
      depthMotionCoupling: 0.85,
      particleCount: 360000,
      baseSize: 0.0045,
      opacity: 1,
      anchorJitter: 0.45,
      fovDeg: 48,
      cameraZ: 2.15,
      lightEnabled: true,
      lightX: 0.7,
      lightY: 1.1,
      lightZ: 1.5,
      lightIntensity: 1.65,
      lightAmbient: 0.22,
      lightHeightStrength: 1.8,
      noiseAmpXY: 0,
      noiseAmpZ: 0,
      noiseFreq: 4,
      noiseSpeed: 0.5,
    };
    const presets: Record<PhoneVisionPointCloudPreset, Partial<typeof base>> = {
      'object-relief': {},
      'human-ghost': {
        depthAmount: 0.95,
        depthSource: 'luminance',
        depthContrast: 1.18,
        depthCenter: 0.5,
        depthMotion: 'drift',
        depthMotionAmount: 0.18,
        depthMotionSpeed: 0.32,
        depthMotionScale: 6.5,
        particleCount: 300000,
        baseSize: 0.0052,
        anchorJitter: 0.34,
        fovDeg: 54,
        lightAmbient: 0.34,
      },
      'liquid-swarm': {
        depthAmount: 1.45,
        depthSource: 'saturation',
        depthCurve: 0.82,
        depthContrast: 1.55,
        depthSmoothing: 0.36,
        depthMotion: 'swarm',
        depthMotionAmount: 0.44,
        depthMotionSpeed: 0.62,
        depthMotionScale: 8,
        depthMotionCoupling: 1.45,
        particleCount: 460000,
        baseSize: 0.0038,
        anchorJitter: 0.68,
        noiseAmpXY: 0.035,
        noiseAmpZ: 0.22,
        noiseFreq: 7.5,
        noiseSpeed: 0.7,
      },
    };
    const pipelineTuning = hasNativeDepth
      ? { depthSource: 'native-depth', depthAmount: 1.65, depthSmoothing: 0.18, depthContrast: 1.1, depthCenter: 0.5 }
      : capabilities.segmentationPipeline === 'person-mask'
        ? { depthAmount: 1.05, depthSmoothing: 0.34, depthMotion: 'drift' }
        : {};
    const nativeTuning = nativeFrame?.depthSample
      ? {
          nativeDepthStream: true,
          nativeDepthWidth: nativeFrame.depthSample.width,
          nativeDepthHeight: nativeFrame.depthSample.height,
          nativeDepthFormat: nativeFrame.depthSample.format,
          nativeDepthMin: nativeFrame.depthSample.minDepth ?? 0,
          nativeDepthMax: nativeFrame.depthSample.maxDepth ?? 0,
        }
      : {};
    return { ...base, ...presets[preset], ...pipelineTuning, ...nativeTuning };
  }

  function sendPhoneVisionSignal(payload: Record<string, unknown>) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify(payload));
  }

  function sendPhoneVisionStatus(status: string, detail: Record<string, unknown> = {}) {
    const payload = {
      type: 'phone_vision_status',
      sessionId: phoneVisionSessionId,
      status,
      ...detail,
    };
    sendPhoneVisionSignal(payload);
    try {
      if (phoneVisionDataChannel?.readyState === 'open') {
        phoneVisionDataChannel.send(JSON.stringify(payload));
      }
    } catch {}
  }

  /** Lets go of the Phone Vision session (its data channel and panel state). Feeds end in the receiver. */
  function destroyPhoneVisionSession(updateState = true) {
    try { phoneVisionDataChannel?.close(); } catch {}
    phoneVisionDataChannel = null;
    phoneVisionSessionId = null;
    if (updateState) {
      phoneVision.set(defaultPhoneVisionState());
    }
  }

  /** The newest phone feed with a picture on the desktop, as a layer source. */
  function phoneCameraMediaSource(emitError = true): MediaSource | null {
    const live = phoneFeedReceiver.newestLive();
    if (!live) {
      if (emitError) sendPhoneVisionStatus('error', { error: 'Start the phone camera first.' });
      return null;
    }
    return {
      id: `phone-camera-${Date.now()}`,
      type: 'video',
      src: phoneFeedUri(live.key),
      name: live.label,
      isPlaying: true,
      mirrorX: false,
    };
  }

  function phoneVisionCanCreateNativeAura(raw: Record<string, unknown>): boolean {
    const capabilities = phoneVisionCapabilitiesFrom(raw.capabilities, phoneVisionFacingMode(raw));
    const state = get(phoneVision);
    return capabilities.segmentationPipeline === 'person-mask'
      || state.capabilities.segmentationPipeline === 'person-mask'
      || !!state.nativeFrame?.maskSample;
  }

  function phoneVisionCanCreateNativeDepth(raw: Record<string, unknown>): boolean {
    const capabilities = phoneVisionCapabilitiesFrom(raw.capabilities, phoneVisionFacingMode(raw));
    const state = get(phoneVision);
    return capabilities.nativeDepth
      || capabilities.depthPipeline === 'native-depth'
      || state.capabilities.nativeDepth
      || state.capabilities.depthPipeline === 'native-depth'
      || !!state.nativeFrame?.depthSample;
  }

  function createPhoneAuraLayer(raw: Record<string, unknown> = {}) {
    const source = phoneCameraMediaSource(false);
    const nativeOnly = !source && phoneVisionCanCreateNativeAura(raw);
    if (!source && !nativeOnly) {
      sendPhoneVisionStatus('error', { error: 'Start the phone camera first.' });
      return;
    }
    if (source) {
      project.addLayer('Phone Aura', 'media');
    } else {
      project.addColorLayer('Phone Aura');
    }
    const layerId = get(project).selectedLayerId;
    if (!layerId) return;
    if (source) {
      project.setLayerSource(layerId, source);
    } else {
      project.updateColorContent(layerId, { hue: 0, saturation: 0, lightness: 0, alpha: 1 });
    }
    project.setLayerBlendMode(layerId, 'screen');
    const calibrated = applyPhoneVisionCalibration(layerId, raw.calibrationPoints);
    project.addEffect(layerId, 'auraField', phoneVisionAuraParams(raw));
    phoneVision.update(state => ({
      ...state,
      activeLayers: [
        ...state.activeLayers.filter(layer => layer.id !== layerId),
        {
          id: layerId,
          kind: 'aura',
          preset: (raw.auraPreset === 'object-halo' || raw.auraPreset === 'edge-trace' || raw.auraPreset === 'body-glow')
            ? raw.auraPreset
            : 'body-glow',
          calibrated,
        },
      ],
      lastEffect: 'aura',
    }));
    sendPhoneVisionStatus('created_aura_layer', {
      layerId,
      calibrated,
      effectKind: 'aura',
      preset: raw.auraPreset || 'body-glow',
    });
  }

  function createPhonePointCloudLayer(raw: Record<string, unknown> = {}) {
    const live = phoneFeedReceiver.newestLive();
    const nativeOnly = !live && phoneVisionCanCreateNativeDepth(raw);
    if ((!live && !nativeOnly) || !phoneVisionSessionId) {
      sendPhoneVisionStatus('error', { error: 'Start the phone camera first.' });
      return;
    }
    project.addGPULayer('Phone Point Cloud');
    const layerId = get(project).selectedLayerId;
    if (!layerId) return;

    const params: Record<string, any> = phoneVisionPointCloudParams(raw);
    if (live) params.source = { type: 'media', mediaId: phoneFeedMediaId(live.key) };
    if (nativeOnly) {
      delete (params as Record<string, unknown>).source;
      params.depthSource = 'native-depth';
      params.nativeDepthStream = true;
      params.depthPipeline = 'native-depth';
      params.blendMode = 'screen';
    }

    project.updateGPULayerContent(layerId, {
      shaderId: 'pixel-particles',
      params,
      paramsByShader: { 'pixel-particles': params },
      bgOpacity: 0,
    });
    project.setLayerBlendMode(layerId, 'screen');
    const calibrated = applyPhoneVisionCalibration(layerId, raw.calibrationPoints);
    phoneVision.update(state => ({
      ...state,
      activeLayers: [
        ...state.activeLayers.filter(layer => layer.id !== layerId),
        {
          id: layerId,
          kind: 'point-cloud',
          preset: (raw.pointCloudPreset === 'human-ghost' || raw.pointCloudPreset === 'liquid-swarm' || raw.pointCloudPreset === 'object-relief')
            ? raw.pointCloudPreset
            : 'object-relief',
          calibrated,
        },
      ],
      lastEffect: 'point-cloud',
    }));
    sendPhoneVisionStatus('created_point_cloud_layer', {
      layerId,
      calibrated,
      effectKind: 'point-cloud',
      preset: raw.pointCloudPreset || 'object-relief',
    });
  }

  function setPhoneCalibrationPoint(point: { x?: unknown; y?: unknown; index?: unknown }) {
    const x = Math.max(0, Math.min(1, Number(point.x) || 0));
    const y = Math.max(0, Math.min(1, Number(point.y) || 0));
    let resolvedIndex = 0;
    let nextCalibrationPoints: PhoneVisionCalibrationPoint[] = [];
    phoneVision.update(state => {
      const next = [...state.calibrationPoints];
      const rawIndex = Number(point.index);
      const index = Number.isFinite(rawIndex) ? Math.max(0, Math.min(3, Math.floor(rawIndex))) : Math.min(3, next.length);
      resolvedIndex = index;
      const p: PhoneVisionCalibrationPoint = { x, y, index };
      const existing = next.findIndex(item => item.index === index);
      if (existing >= 0) next[existing] = p;
      else next.push(p);
      next.sort((a, b) => a.index - b.index);
      nextCalibrationPoints = next.slice(0, 4);
      return { ...state, calibrationPoints: nextCalibrationPoints };
    });
    const calibratedLayerCount = applyPhoneVisionCalibrationToActiveLayers(nextCalibrationPoints);
    sendPhoneVisionStatus('calibration_point', { x, y, index: resolvedIndex, calibratedLayerCount });
  }

  function resetPhoneCalibration() {
    phoneVision.update(state => ({ ...state, calibrationPoints: [] }));
    const resetLayerCount = resetPhoneVisionActiveLayerCalibration();
    sendPhoneVisionStatus('calibration_reset', { resetLayerCount });
  }

  function handlePhoneVisionCommand(raw: Record<string, unknown>) {
    const command = String(raw.command || raw.action || '');
    switch (command) {
      case 'create_point_cloud_layer':
        createPhonePointCloudLayer(raw);
        break;
      case 'create_aura_layer':
        createPhoneAuraLayer(raw);
        break;
      case 'calibration_point':
        setPhoneCalibrationPoint(raw);
        break;
      case 'calibration_reset':
        resetPhoneCalibration();
        break;
    }
  }

  function attachPhoneVisionDataChannel(channel: RTCDataChannel) {
    phoneVisionDataChannel = channel;
    channel.onopen = () => sendPhoneVisionStatus(get(phoneVision).status);
    channel.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data));
        if (msg?.type === 'phone_vision_native_frame') handlePhoneVisionNativeFrame(msg);
        else if (msg?.type === 'phone_vision_command') handlePhoneVisionCommand(msg);
        else handlePhoneVisionCommand(msg);
      } catch (err) {
        console.warn('[PhoneVision] Bad data channel message:', err);
      }
    };
    channel.onclose = () => {
      if (phoneVisionDataChannel === channel) phoneVisionDataChannel = null;
    };
  }

  async function handlePhoneCameraOffer(
    sessionId: string,
    offer: RTCSessionDescriptionInit,
    detail: Record<string, unknown> = {},
  ) {
    const feed = phoneFeedKeyFromOffer(detail);
    if (!('error' in feed)) {
      // Phone Vision follows the newest camera session.
      destroyPhoneVisionSession(false);
      phoneVisionSessionId = sessionId;
      const facingMode = phoneVisionFacingMode(detail);
      const capabilityDetail = isPhoneVisionRecord(detail.capabilities)
        ? {
            ...detail.capabilities,
            captureProfile: detail.capabilities.captureProfile ?? detail.captureProfile,
          }
        : {
            captureProfile: detail.captureProfile,
          };
      phoneVision.set({
        status: 'connecting',
        sessionId,
        label: PHONE_FEED_LABELS[feed.key],
        error: '',
        capabilities: phoneVisionCapabilitiesFrom(capabilityDetail, facingMode),
        nativeFrame: null,
        calibrationPoints: [],
        activeLayers: [],
        lastEffect: null,
      });
    }
    await phoneFeedReceiver.offer(sessionId, offer, detail);
  }

  async function handlePhoneCameraIce(sessionId: string, candidate: RTCIceCandidateInit) {
    await phoneFeedReceiver.ice(sessionId, candidate);
  }

  function connectToServer() {
    connectionError = '';
    const url = withPairingToken(`ws://127.0.0.1:${wsPort}`, pairingToken);

    if (ws) {
      ws.onopen = null;
      ws.onclose = null;
      ws.onerror = null;
      ws.onmessage = null;
      try {
        if (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN) {
          ws.close();
        }
      } catch {}
      ws = null;
    }

    try {
      ws = new WebSocket(url);
    } catch (err) {
      connectionError = 'Failed to create WebSocket connection. Is the server running?';
      console.error('WebSocket creation failed:', err);
      return;
    }

    ws.onopen = () => {
      wsServerReady = true;
      connectionError = '';
      // Register as desktop client — mobileConnected will be set by client_count messages
      ws?.send(JSON.stringify({ type: 'register_desktop', credential: desktopCredential }));
      // State goes out when a phone connects (pushAllToPhone), not now.
    };

    ws.onclose = () => {
      wsServerReady = false;
      mobileConnected = false;
      clientCount = 0;
      phoneLastSent = new Map();
      import('./lib/sync/outputPreviewStream').then((m) => m.stopOutputPreview());
    };

    ws.onerror = (event) => {
      mobileConnected = false;
      connectionError = 'Could not connect to WebSocket server. Retrying...';
      console.error('WebSocket error:', event);
    };

    ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data);
        handleServerMessage(msg);
      } catch (err) {
        console.error('Failed to parse message:', err);
      }
    };
  }

  // Whitelist a bank value coming off the wire. Defaults garbage / null /
  // undefined / 'C' / etc. to 'A' so a malformed mobile payload can't push
  // unexpected values into the vjClipLauncher store. Used by every
  // bank-aware case in handleServerMessage.
  function safeBank(b: any): 'A' | 'B' { return b === 'B' ? 'B' : 'A'; }

  const phoneCalibrationParts=calibrationAssembler();
  function acceptPhoneCalibration(requestId:unknown,json:string|null){
    try{
      if(json===null)throw Error('Invalid calibration size.');
      // Surfaces measured by the stripe scan stand on their own: accept
      // them even if the older whole-photo part of the package is unusable.
      let scanned=false;
      try{const list=JSON.parse(json).mappedSurfaces;scanned=Array.isArray(list)&&list.length>0;}catch{}
      if(!scanned)readMobileCalibration(json);
      pendingPhoneCalibration=json;
      // Show what arrived instead of leaving it behind a closed panel.
      showInteractiveStudio=true;studioPage='calibration';
      sendPhoneVisionSignal({type:'studio_calibration_status',requestId,accepted:true});
    }catch(error){sendPhoneVisionSignal({type:'studio_calibration_status',requestId,accepted:false,error:error instanceof Error?error.message:'Invalid calibration.'});}
  }
  /** Phone apps already named in the log (a phone asks for capabilities until it is answered). */
  const phoneClientsLogged=new Set<string>();
  /** Mapping edits a linked iPad sends as part of a gesture (dropped when that gesture was refused). */
  const GESTURE_EDITS = new Set(['control_point', 'mesh_point', 'mesh_bezier', 'mesh_tangents', 'layer_mask', 'warp_mode', 'mesh_resize', 'paint_mask_stroke', 'paint_mask_stroke_remove', 'paint_mask_set']);
  function handleServerMessage(msg: { type: string; [key: string]: unknown }) {
    if (GESTURE_EDITS.has(msg.type) && !remoteGestures.accepts({ gestureId: msg.gestureId })) return;
    switch (msg.type) {
      case 'client_count':
        clientCount = msg.count as number;
        // Desktop itself is 1 client; mobile clients = total - 1
        mobileConnected = clientCount > 1;
        break;

      case 'request_resync':
        // Server is asking us to re-send state (mobile connected before we sent)
        console.log('[Desktop] Server requested re-sync, sending current state');
        syncState();
        syncMediaLibrary();
        // Push the current freeze state too so the mobile pause/play pill
        // reflects reality from the moment it mounts (rather than waiting
        // for the user to toggle it for the first time).
        syncOutputFreeze(get(outputFrozen));
        break;

      case 'studio_flux':
        receivePhoneFlux(msg);
        break;
      case 'studio_live_input':
        receiveLiveInput(msg);
        break;
      case 'studio_automap_request': {
        // A paired phone is photographing stripe frames to map a projector.
        // It names one open Screen and a frame; every other open Screen goes
        // black so only that projector lights the wall.
        const requestId = msg.requestId, seq = msg.seq;
        // The owner of the projector stripes for this request (see screenOutputStatus).
        const patternOwner = String(requestId);
        const open = get(openScreenOutputList);
        // Desktop-driven run: the phone's camera is open and takes a photo
        // whenever asked. window.__gaAutoMap is the handle a run uses.
        const remote = ((window as any).__gaAutoMap ??= {
          camera: null, pending: new Map<number, (frame: any) => void>(), seq: 0, showing: null as unknown,
          screens: () => get(openScreenOutputList),
          show: (screenId: string, frame: number) => showScreenPattern('desktop', Object.fromEntries(get(openScreenOutputList).map(s => [s.id, s.id === screenId ? frame : STRIPE_BLACK]))),
          clear: () => releaseScreenPattern('desktop'),
          grab() {
            if (!this.camera) return Promise.reject(new Error('No phone camera is waiting.'));
            const seq = ++this.seq;
            sendPhoneVisionSignal({ type: 'studio_automap_reply', requestId: this.camera.requestId, seq, grab: true });
            return new Promise((resolve, reject) => {
              const timer = setTimeout(() => { this.pending.delete(seq); reject(new Error('The phone did not send a photo.')); }, 10000);
              this.pending.set(seq, (frame: any) => { clearTimeout(timer); frame.error ? reject(new Error(frame.error)) : resolve(frame); });
            });
          },
        });
        if (msg.op === 'camera_ready') { remote.camera = { requestId, at: Date.now(), turn: msg.turn }; break; }
        if (msg.op === 'camera_gone') {
          if (remote.camera?.requestId === requestId) {
            remote.camera = null;
            // A photo asked of a camera that has gone will not come.
            for (const done of remote.pending.values()) done({ error: 'The phone camera closed.' });
            remote.pending.clear();
          }
          // The pairing server says so when the phone of a running scan disconnects: stop the stripes now.
          if (remote.showing === requestId) remote.showing = null;
          releaseScreenPattern(patternOwner);
          break;
        }
        if (msg.op === 'frame') { const done = remote.pending.get(seq as number); remote.pending.delete(seq as number); done?.(msg); break; }
        if (msg.op === 'screens') {
          sendPhoneVisionSignal({ type: 'studio_automap_reply', requestId, seq, screens: open, cells: STRIPE_CELLS });
        } else if (msg.op === 'show' && open.some(s => s.id === msg.screenId) && Number.isInteger(msg.frame) && (msg.frame as number) >= 0 && (msg.frame as number) < STRIPE_FRAME_LIMIT) {
          // The projectors are this request's until it ends or another scan takes them over.
          const shownSeq = showScreenPattern(patternOwner, Object.fromEntries(open.map(s => [s.id, s.id === msg.screenId ? (msg.frame as number) : STRIPE_BLACK])));
          remote.showing = requestId;
          // Answer once the projector has had time to show it, with the raster it is drawn at now, so the
          // phone can tell if the Screen changed size after it planned the stripes (their bit counts would differ).
          // A show replaced in the meantime is not acknowledged as shown.
          const target = open.find(s => s.id === msg.screenId)!;
          setTimeout(() => sendPhoneVisionSignal(screenPatternIsCurrent(patternOwner, shownSeq)
            ? { type: 'studio_automap_reply', requestId, seq, shown: true, width: target.width, height: target.height }
            : { type: 'studio_automap_reply', requestId, seq, error: 'Another scan took over the projector.' }), 120);
        } else if (msg.op === 'end') {
          if (remote.showing === requestId) remote.showing = null;
          // Only the scan that owns the stripes clears them.
          releaseScreenPattern(patternOwner);
          sendPhoneVisionSignal({ type: 'studio_automap_reply', requestId, seq, done: true });
        } else {
          sendPhoneVisionSignal({ type: 'studio_automap_reply', requestId, seq, error: open.length ? 'That Screen is not open on a display.' : 'Nothing is on a projector. Open the output (or a Screen, for several projectors) first.' });
        }
        break;
      }
      case 'studio_automap_diagnostics':
        // One auto-map run from the phone, in chunks: saved to userData/diagnostics/automap and logged.
        void import('./lib/output/autoMapDiagnostics').then(m => m.receiveDiagnosticsChunk(msg as any).then(m.announceReceivedRun)).catch(e => console.warn('[AutoMap] diagnostics not saved:', e));
        break;
      case 'studio_calibration_offer':
        acceptPhoneCalibration(msg.requestId,offeredCalibration(msg));
        break;
      // A large package (a painting's photo) in pieces: accepted once the last one is in.
      case 'studio_calibration_chunk': {
        const json=phoneCalibrationParts.receive(msg);
        if(json!==null)acceptPhoneCalibration(msg.requestId,json);
        break;
      }
      case 'studio_scene':
        receivePhoneScene(msg as Record<string,any>);
        break;
      // A saved scan sent from a paired phone, in chunks (stores/phoneScans.ts).
      case 'studio_scan_offer':
      case 'studio_scan_chunk':
      case 'studio_scan_abort':
        handlePhoneScanMessage(msg, sendPhoneVisionSignal);
        break;
      case 'studio_capabilities_request': {
        const client=describePhoneClient(msg.client);
        if(client&&!phoneClientsLogged.has(client)&&phoneClientsLogged.size<16){phoneClientsLogged.add(client);console.log('[Phone] Paired app:',client);}
        const p=get(project);
        // The show actions a phone's zone may add: the desktop picker's kinds, Looks, presets and sections now.
        const showActions=phoneShowActions({looks:EDGE_LOOKS,presets:get(compositions),sections:get(showTimeline).sections??[]});
        sendPhoneVisionSignal(studioCapabilities(phoneScanCapability(),{width:p.width||1920,height:p.height||1080},showActions,{depthCapture:interactiveOn}));
        break;
      }
      case 'studio_peers':
        scanPhoneList=scanPhones(msg.peers);
        break;
      case 'studio_world_action':
      case 'studio_world_view':
        receivePhoneWorldMessage(msg as Record<string,any>);
        break;
      case 'studio_depth_capture_offer':
        receiveDepthCaptureOffer(msg as Record<string,any>);
        break;
      case 'studio_depth_scan_progress':
        stepPhoneScan({type:'progress',requestId:String(msg.requestId),stage:String(msg.stage),pct:msg.pct as number|undefined,message:msg.message as string|undefined,now:Date.now()});
        break;

      case 'phone_camera_offer': {
        const { sessionId, sdp } = (msg as unknown) as {
          sessionId?: string;
          sdp?: RTCSessionDescriptionInit;
        };
        if (sessionId && sdp) void handlePhoneCameraOffer(sessionId, sdp, msg);
        break;
      }

      case 'phone_camera_ice': {
        const { sessionId, candidate } = (msg as unknown) as {
          sessionId?: string;
          candidate?: RTCIceCandidateInit;
        };
        if (sessionId && candidate) void handlePhoneCameraIce(sessionId, candidate);
        break;
      }

      case 'phone_camera_stop': {
        const { sessionId, reason } = (msg as unknown) as { sessionId?: string; reason?: string };
        if (!sessionId) break;
        // From the phone, or from the pairing server when the phone's socket
        // closed. A camera feed ends (the phone stops it then too); a Phone
        // Vision data-only session carries on when its phone reconnects.
        const socketGone = reason === 'phone-disconnected';
        phoneFeedReceiver.phoneStopped(sessionId, socketGone ? 'disconnected' : 'stopped');
        if (!socketGone && sessionId === phoneVisionSessionId) destroyPhoneVisionSession(true);
        break;
      }

      case 'phone_vision_native_start': {
        const { sessionId } = (msg as unknown) as { sessionId?: string };
        if (sessionId) registerPhoneVisionNativeSession(sessionId, msg);
        break;
      }

      case 'phone_vision_command':
        handlePhoneVisionCommand(msg);
        break;

      case 'phone_vision_native_frame':
        handlePhoneVisionNativeFrame(msg);
        break;

      // A linked iPad's mapping gesture: its point edits until commit are one undo step here.
      case 'mapping_edit_begin':
        remoteGestures.begin(msg as Record<string, unknown>);
        break;
      case 'mapping_edit_commit':
        remoteGestures.commit(msg as Record<string, unknown>);
        break;

      case 'control_point': {
        const { layerId, corner, position } = (msg as unknown) as {
          layerId: string;
          corner: 'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight';
          position: { x: number; y: number };
        };
        project.setCorner(layerId, corner, position);
        // A drag on the phone: one undo step once it settles.
        scheduleHistorySnapshot(`remote-corner:${layerId}:${corner}`);
        break;
      }

      case 'mesh_point': {
        const { layerId, row, col, position } = (msg as unknown) as {
          layerId: string;
          row: number;
          col: number;
          position: { x: number; y: number };
        };
        project.setMeshPoint(layerId, row, col, position);
        scheduleHistorySnapshot(`remote-mesh:${layerId}:${row}:${col}`);
        break;
      }

      // A paired iPad editing this mapping wants the output picture behind its outlines.
      case 'output_preview_request':
        import('./lib/sync/outputPreviewStream').then((m) => m.handleOutputPreviewRequest(msg as any, () => ws));
        break;

      // Curves and masks from a paired iPad (Ghost Arcade Pro's "Edit the desktop").
      case 'mesh_bezier': {
        const { layerId, bezier } = msg as any;
        if (typeof layerId === 'string') project.setMeshBezier(layerId, bezier === true);
        break;
      }
      case 'mesh_tangents': {
        const { layerId, row, col, tangents } = msg as any;
        if (typeof layerId !== 'string' || !Number.isInteger(row) || !Number.isInteger(col) || row < 0 || col < 0) break;
        const t = sanitizeRemoteTangents(tangents);
        if (t === undefined) break;
        project.setMeshPointTangents(layerId, row, col, t);
        scheduleHistorySnapshot(`remote-tangents:${layerId}:${row}:${col}`);
        break;
      }
      case 'layer_mask': {
        const { layerId, mask } = msg as any;
        if (typeof layerId !== 'string') break;
        const clean = sanitizeRemoteMask(mask);
        if (clean !== undefined) project.updateLayer(layerId, { mask: clean });
        break;
      }

      case 'parameter': {
        const { layerId, param, value } = (msg as unknown) as {
          layerId: string;
          param: string;
          value: number | string | boolean;
        };
        if (param === 'opacity' && typeof value === 'number') {
          project.setLayerOpacity(layerId, value);
        } else if (param === 'blendMode' && typeof value === 'string') {
          project.setLayerBlendMode(layerId, value as import('./lib/types').BlendMode);
        } else if (param === 'visible' && typeof value === 'boolean') {
          if (value) {
            // Make visible
            const layer = $project.layers.find(l => l.id === layerId);
            if (layer && !layer.visible) project.toggleLayerVisibility(layerId);
          } else {
            // Make hidden
            const layer = $project.layers.find(l => l.id === layerId);
            if (layer && layer.visible) project.toggleLayerVisibility(layerId);
          }
        }
        break;
      }

      case 'select_layer':
        project.selectLayer(msg.layerId as string);
        break;

      case 'warp_mode': {
        const { layerId, mode } = (msg as unknown) as { layerId: string; mode: 'corners' | 'mesh' };
        project.setWarpMode(layerId, mode);
        break;
      }

      case 'mesh_resize': {
        const { layerId, rows, cols } = (msg as unknown) as { layerId: string; rows: number; cols: number };
        project.setMeshGridSize(layerId, rows, cols);
        break;
      }

      case 'set_layer_source': {
        // Mobile triggered a media source
        const { layerId, sourceType, sourceSrc, sourceName } = (msg as unknown) as {
          layerId: string;
          sourceType: 'threejs' | 'color' | 'shader' | 'video' | 'image';
          sourceSrc: string;
          sourceName: string;
        };

        if (sourceType === 'threejs') {
          // Set threejs source on layer
          const source: import('./lib/types').MediaSource = {
            id: generateUUID(),
            type: 'threejs',
            src: sourceSrc,
            name: sourceName,
          };
          project.setLayerSource(layerId, source);
        } else if (sourceType === 'color') {
          // Set color source on layer
          const source: import('./lib/types').MediaSource = {
            id: generateUUID(),
            type: 'color',
            src: sourceSrc,
            name: sourceName,
          };
          project.setLayerSource(layerId, source);
        } else if (sourceType === 'shader') {
          // Two src formats from mobile:
          //   - "library-shader:<id>" → look up code in the shaderLibrary store
          //     (custom user shaders, AI-generated, cloud-synced — none are
          //     fetchable over HTTP)
          //   - normal HTTP URL → fetch the .fs file from public/ISF/...
          (async () => {
            try {
              let shaderCode: string;
              if (sourceSrc.startsWith('library-shader:')) {
                const id = sourceSrc.slice('library-shader:'.length);
                const lib = get(shaderLibrary);
                const saved = lib.shaders.find(s => s.id === id);
                if (!saved) {
                  console.warn('[Mobile shader trigger] not found in library:', id);
                  return;
                }
                shaderCode = saved.code;
              } else {
                const response = await fetch(sourceSrc);
                shaderCode = await response.text();
              }
              const source: import('./lib/types').MediaSource = {
                id: generateUUID(),
                type: 'shader',
                src: sourceSrc,
                name: sourceName,
                shaderCode,
              };
              project.setLayerSource(layerId, source);
            } catch (err) {
              console.error('Failed to load shader from mobile trigger:', err);
            }
          })();
        } else if (sourceType === 'video' || sourceType === 'image') {
          // Set video/image source - find it in the media library
          const mediaItem = $mediaLibrary.find(m => m.src === sourceSrc);
          if (mediaItem) {
            const source: import('./lib/types').MediaSource = {
              id: generateUUID(),
              type: sourceType,
              src: sourceSrc,
              name: sourceName,
              videoElement: mediaItem.videoElement,
              // Carry the library item's durable AssetRef so save+reload
              // restores the original disk file instead of a dead blob URL.
              _assetRef: (mediaItem as any)._assetRef,
            };
            project.setLayerSource(layerId, source);
          } else {
            console.warn('Media item not found in library:', sourceSrc);
          }
        }
        break;
      }

      // ── Bank-aware mobile-input handlers ──
      // `bank` defaults to 'A' for backward compat with older mobile
      // builds. `safeBank()` (defined at module scope further up) whitelists
      // to 'A' | 'B' so a malformed payload can't push garbage into the
      // launcher store. The store already does its own pickGrid fallback,
      // but defending at the boundary is cheap and makes intent explicit.
      case 'trigger_vj_clip': {
        const { layerIndex, columnIndex, bank } = (msg as unknown) as {
          layerIndex: number;
          columnIndex: number;
          bank?: 'A' | 'B';
        };
        vjClipLauncher.triggerClip(layerIndex, columnIndex, safeBank(bank));
        break;
      }

      case 'trigger_vj_column': {
        const { columnIndex, bank } = (msg as unknown) as { columnIndex: number; bank?: 'A' | 'B' };
        vjClipLauncher.triggerColumn(columnIndex, safeBank(bank));
        break;
      }

      case 'stop_vj_layer': {
        const { layerIndex, bank } = (msg as unknown) as { layerIndex: number; bank?: 'A' | 'B' };
        vjClipLauncher.stopLayer(layerIndex, safeBank(bank));
        break;
      }

      case 'stop_all_vj': {
        // Mobile stopped all VJ clips (sweeps both banks — store handles it)
        vjClipLauncher.stopAll();
        break;
      }

      case 'set_vj_block': {
        // Mobile switched VJ block — both banks flip together (store handles per-block A+B)
        const { blockId } = (msg as unknown) as { blockId: string };
        vjClipLauncher.setActiveBlock(blockId);
        break;
      }

      case 'set_vj_live': {
        // Mobile toggled VJ live mode
        const { isLive } = (msg as unknown) as { isLive: boolean };
        vjClipLauncher.setLive(isLive);
        break;
      }

      case 'set_vj_layer_opacity': {
        const { layerIndex, opacity, bank } = (msg as unknown) as { layerIndex: number; opacity: number; bank?: 'A' | 'B' };
        const clamped = Math.max(0, Math.min(1, Number(opacity) || 0));
        vjClipLauncher.setLayerOpacity(layerIndex, clamped, safeBank(bank));
        break;
      }

      case 'set_vj_layer_blend_mode': {
        const { layerIndex, blendMode, bank } = (msg as unknown) as { layerIndex: number; blendMode: string; bank?: 'A' | 'B' };
        vjClipLauncher.setLayerBlendMode(layerIndex, blendMode as import('./lib/types').BlendMode, safeBank(bank));
        break;
      }

      case 'toggle_vj_layer_solo': {
        const { layerIndex, bank } = (msg as unknown) as { layerIndex: number; bank?: 'A' | 'B' };
        vjClipLauncher.toggleLayerSolo(layerIndex, safeBank(bank));
        break;
      }

      case 'toggle_vj_layer_mute': {
        const { layerIndex, bank } = (msg as unknown) as { layerIndex: number; bank?: 'A' | 'B' };
        vjClipLauncher.toggleLayerMute(layerIndex, safeBank(bank));
        break;
      }

      case 'set_vj_master_opacity': {
        // Mobile adjusted VJ master opacity
        const { opacity } = (msg as unknown) as { opacity: number };
        vjClipLauncher.setMasterOpacity(opacity);
        break;
      }

      // ===== Crossfader (new mobile messages) =====
      // All crossfader/quantize/macro/snapshot handlers validate their
      // payloads at the WS boundary. Mobile is generally trusted but
      // a hostile LAN client (or malformed message after a network
      // glitch) shouldn't be able to push out-of-range/garbage values
      // through to the stores. Whitelist enums and clamp numbers.
      case 'set_vj_crossfader_enabled': {
        const { enabled } = (msg as unknown) as { enabled: boolean };
        vjClipLauncher.setCrossfaderEnabled(!!enabled);
        break;
      }
      case 'set_vj_crossfader_value': {
        const { value } = (msg as unknown) as { value: number };
        const clamped = Math.max(0, Math.min(1, Number(value) || 0));
        vjClipLauncher.setCrossfaderValue(clamped);
        break;
      }
      case 'set_vj_crossfader_transition': {
        const { transition } = (msg as unknown) as { transition: string };
        // Whitelist MUST match the CrossfaderTransition union in
        // vjClipLauncher.ts. Earlier this carried stale strings
        // ('cut', 'wipe-left', 'fade-black', etc.) from a v1 mobile
        // surface that never shipped — anything the iPad's transition
        // dropdown sent (glitch, shatter, liquid, etc.) was silently
        // rejected here and the store stayed on the prior transition,
        // making the iPad dropdown appear to do nothing but dissolve.
        const allowed = ['dissolve', 'wipe', 'rgb-split', 'cube', 'shatter', 'halftone', 'glitch', 'liquid', 'strobe', 'slide'];
        if (allowed.includes(transition)) {
          vjClipLauncher.setCrossfaderTransition(transition as any);
        }
        break;
      }
      case 'set_vj_crossfader_curve': {
        const { curve } = (msg as unknown) as { curve: string };
        const allowed = ['linear', 'constant-power', 'sharp-cut'];
        if (allowed.includes(curve)) {
          vjClipLauncher.setCrossfaderCurve(curve as any);
        }
        break;
      }
      case 'set_vj_crossfader_blend_mode': {
        const { blendMode } = (msg as unknown) as { blendMode: string };
        const allowed = ['normal','multiply','screen','add','difference','darken','lighten','overlay','exclusion'];
        if (allowed.includes(blendMode)) {
          vjClipLauncher.setCrossfaderBlendMode(blendMode as any);
        }
        break;
      }
      case 'vj_cut_to_a': { vjClipLauncher.cutToA(); break; }
      case 'vj_cut_to_b': { vjClipLauncher.cutToB(); break; }

      // ===== Quantization (new) =====
      case 'set_vj_quantization': {
        const { grid } = (msg as unknown) as { grid: string };
        const allowed = ['off', '1/16', '1/8', '1/4', '1/2', '1', '2', '4', '8', '1bar', '2bar', '4bar'];
        if (allowed.includes(grid)) {
          vjClipLauncher.setQuantization(grid as any);
        }
        break;
      }
      case 'clear_vj_pending_triggers': {
        vjClipLauncher.clearPendingTriggers();
        break;
      }

      // ===== Macros (new) =====
      case 'set_vj_macro_value': {
        const { macroId, value } = (msg as unknown) as { macroId: string; value: number };
        if (typeof macroId === 'string' && macroId.length > 0) {
          const clamped = Math.max(0, Math.min(1, Number(value) || 0));
          macros.setMacroValue(macroId, clamped);
        }
        break;
      }

      // ===== Snapshots (new) =====
      case 'recall_vj_snapshot': {
        const { index } = (msg as unknown) as { index: number };
        if (Number.isInteger(index) && index >= 0 && index < 16) {
          snapshotsStore.recall(index);
        }
        break;
      }
      case 'save_vj_snapshot': {
        // Mobile request to save current state to a slot. Useful for tablet
        // performers who want to capture without reaching for the desktop.
        const { index, name } = (msg as unknown) as { index: number; name?: string };
        if (Number.isInteger(index) && index >= 0 && index < 16) {
          // name is user-input; clamp length to match desktop's 18-char rename limit.
          const safeName = typeof name === 'string' ? name.slice(0, 18) : undefined;
          snapshotsStore.save(index, safeName);
        }
        break;
      }

      // ===== Tap tempo (new) =====
      case 'vj_tap_tempo': {
        audioStore.tapTempo();
        break;
      }
      case 'vj_clear_manual_bpm': {
        audioStore.clearManualBPM();
        break;
      }

      case 'load_composition': {
        // Mobile loaded a composition/preset
        const { compositionId } = (msg as unknown) as { compositionId: string };
        project.loadComposition(compositionId);
        break;
      }

      case 'deck_command':
        // A paired phone running the talk (Stage Presenter): next, back and the like.
        runDeckRemoteCommand((msg as { command?: unknown }).command);
        break;
      case 'deck_ink':
        // Its finger as the laser pointer or the pen.
        runDeckRemoteInk(msg);
        break;

      case 'set_output_freeze': {
        // Mobile pressed the pause/play pill. Reuse the exact same path
        // the desktop's freeze button takes — set the store + broadcast
        // to the output window — so the behaviour is identical whether
        // you trigger it from desktop, B-key, or phone.
        const want = !!(msg as { frozen?: boolean }).frozen;
        const cur = get(outputFrozen);
        console.log(`[Mobile freeze] received set_output_freeze frozen=${want} (cur=${cur})`);
        if (cur !== want) {
          // toggleFreeze() is the canonical desktop path — it does the
          // store update + the BroadcastChannel ping to the output window
          // in one place. Calling it directly keeps mobile in lockstep
          // with whatever toggleFreeze grows to do in the future.
          toggleFreeze();
        }
        break;
      }

      case 'add_mapping_layer_effect': {
        const { layerId, effect } = (msg as unknown) as {
          layerId: string;
          effect: import('./lib/types').Effect;
        };
        if (layerId && effect?.id && effect.type) {
          project.addEffectInstance(layerId, effect);
        }
        break;
      }

      case 'remove_mapping_layer_effect': {
        const { layerId, effectId } = (msg as unknown) as {
          layerId: string;
          effectId: string;
        };
        if (layerId && effectId) {
          project.removeEffect(layerId, effectId);
        }
        break;
      }

      case 'toggle_mapping_layer_effect': {
        const { layerId, effectId } = (msg as unknown) as {
          layerId: string;
          effectId: string;
        };
        if (layerId && effectId) {
          project.toggleEffect(layerId, effectId);
        }
        break;
      }

      case 'update_mapping_layer_effect_params': {
        const { layerId, effectId, params } = (msg as unknown) as {
          layerId: string;
          effectId: string;
          params: Partial<import('./lib/types').EffectParams>;
        };
        if (layerId && effectId && params) {
          project.updateEffectParams(layerId, effectId, params);
        }
        break;
      }

      case 'set_mapping_layer_shape': {
        const { layerId, shapeType } = (msg as unknown) as {
          layerId: string;
          shapeType: LayerShapeType | null;
        };
        if (layerId) {
          project.setLayerShape(layerId, shapeType);
        }
        break;
      }

      case 'toggle_mapping_layer_shape': {
        const { layerId } = (msg as unknown) as { layerId: string };
        if (layerId) {
          project.toggleLayerShapeEnabled(layerId);
        }
        break;
      }

      case 'clear_mapping_layer_shape': {
        const { layerId } = (msg as unknown) as { layerId: string };
        if (layerId) {
          project.clearLayerShape(layerId);
        }
        break;
      }

      case 'update_mapping_layer_shape_params': {
        const { layerId, params } = (msg as unknown) as {
          layerId: string;
          params: Partial<LayerShapeParams>;
        };
        if (layerId && params) {
          project.updateLayerShapeParams(layerId, params);
        }
        break;
      }

      case 'add_vj_layer_effect': {
        // Mobile added an effect to a VJ layer
        const { layerIndex, effect } = (msg as unknown) as { layerIndex: number; effect: import('./lib/types').Effect };
        vjClipLauncher.addLayerEffect(layerIndex, effect);
        break;
      }

      case 'remove_vj_layer_effect': {
        // Mobile removed an effect from a VJ layer
        const { layerIndex, effectId } = (msg as unknown) as { layerIndex: number; effectId: string };
        vjClipLauncher.removeLayerEffect(layerIndex, effectId);
        break;
      }

      case 'toggle_vj_layer_effect': {
        // Mobile toggled an effect on a VJ layer
        const { layerIndex, effectId } = (msg as unknown) as { layerIndex: number; effectId: string };
        vjClipLauncher.toggleLayerEffect(layerIndex, effectId);
        break;
      }

      case 'update_vj_layer_effect_params': {
        // Mobile updated effect parameters on a VJ layer
        const { layerIndex, effectId, params } = (msg as unknown) as {
          layerIndex: number;
          effectId: string;
          params: Partial<import('./lib/types').EffectParams>;
        };
        vjClipLauncher.updateLayerEffectParams(layerIndex, effectId, params);
        break;
      }

      case 'update_vj_shader_value': {
        // Mobile updated a shader parameter value on an active clip
        const { layerIndex, paramName, value } = (msg as unknown) as {
          layerIndex: number;
          paramName: string;
          value: any;
        };
        vjClipLauncher.updateActiveClipShaderValue(layerIndex, paramName, value);
        break;
      }

      // ═══ Composition effect messages from mobile ═══
      case 'add_vj_comp_effect': {
        const { effect } = (msg as unknown) as { effect: import('./lib/types').Effect };
        vjClipLauncher.addCompositionEffect(effect);
        break;
      }

      case 'remove_vj_comp_effect': {
        const { effectId } = (msg as unknown) as { effectId: string };
        vjClipLauncher.removeCompositionEffect(effectId);
        break;
      }

      case 'toggle_vj_comp_effect': {
        const { effectId } = (msg as unknown) as { effectId: string };
        vjClipLauncher.toggleCompositionEffect(effectId);
        break;
      }

      case 'update_vj_comp_effect_params': {
        const { effectId, params } = (msg as unknown) as {
          effectId: string;
          params: Record<string, any>;
        };
        vjClipLauncher.updateCompositionEffectParams(effectId, params);
        break;
      }

      // ═══ Clip effect messages from mobile ═══
      case 'add_vj_clip_effect': {
        const { layerIndex, columnIndex, effect } = (msg as unknown) as {
          layerIndex: number;
          columnIndex: number;
          effect: import('./lib/types').Effect;
        };
        vjClipLauncher.addClipEffect(layerIndex, columnIndex, effect);
        break;
      }

      case 'remove_vj_clip_effect': {
        const { layerIndex, columnIndex, effectId } = (msg as unknown) as {
          layerIndex: number;
          columnIndex: number;
          effectId: string;
        };
        vjClipLauncher.removeClipEffect(layerIndex, columnIndex, effectId);
        break;
      }

      case 'toggle_vj_clip_effect': {
        const { layerIndex, columnIndex, effectId } = (msg as unknown) as {
          layerIndex: number;
          columnIndex: number;
          effectId: string;
        };
        vjClipLauncher.toggleClipEffect(layerIndex, columnIndex, effectId);
        break;
      }

      case 'update_vj_clip_effect_params': {
        const { layerIndex, columnIndex, effectId, params } = (msg as unknown) as {
          layerIndex: number;
          columnIndex: number;
          effectId: string;
          params: Record<string, any>;
        };
        vjClipLauncher.updateClipEffectParams(layerIndex, columnIndex, effectId, params);
        break;
      }

      // ── Desktop Link ink (protocol 2): owned streams, samples batched per iPad frame, one commit at lift ──
      case 'ink_begin': {
        const m = msg as any;
        const streamId = remoteStrokeId(m.streamId), strokeId = remoteStrokeId(m.strokeId);
        const layer = get(project).layers.find((l) => l.id === m.layerId);
        if (!streamId || !strokeId) break;
        if (!layer?.lightPaintingContent || layer.locked) {
          sendPhoneVisionSignal({ type: 'ink_committed', streamId, strokeId, layerId: m.layerId, ok: false, error: !layer ? 'That layer is not on the desktop.' : layer.locked ? 'That layer is locked on the desktop.' : 'That layer does not take Light Painting strokes.' });
          break;
        }
        inkStreams.set(streamId, { layerId: layer.id, strokeId, brush: remoteBrush(m.brush), points: [], startTime: performance.now(), previewRafId: null, lastPreviewSyncTime: 0, ink: true });
        break;
      }
      case 'ink_samples': {
        const m = msg as any;
        const state = inkStreams.get(String(m.streamId));
        if (!state || !Array.isArray(m.points)) break;
        // Samples from `from` on: a resent batch replaces what it overlaps, so nothing doubles.
        const from = Number.isInteger(m.from) && m.from >= 0 ? Math.min(m.from, state.points.length) : state.points.length;
        state.points.length = from;
        for (const q of sanitizeRemotePoints(m.points, 4096 - from)) state.points.push(q);
        const last = state.points[state.points.length - 1];
        if (last) pencilFromStroke(last.x, last.y, last.pressure, true);
        scheduleMobileLightPaintingPreview(state);
        break;
      }
      case 'ink_end': {
        const m = msg as any;
        const streamId = String(m.streamId);
        const state = inkStreams.get(streamId);
        inkStreams.delete(streamId);
        setPencilSignal('pressure', 0);
        setPencilSignal('down', 0);
        if (!state) { sendPhoneVisionSignal({ type: 'ink_committed', streamId, ok: false, error: 'The desktop lost this stroke. It will be sent again.' }); break; }
        cancelMobileLightPaintingPreview(state);
        // The complete stroke at lift (bounded), so a lost sample batch cannot leave a gap.
        const whole = Array.isArray(m.points) ? sanitizeRemotePoints(m.points) : [];
        const points = whole.length >= state.points.length ? whole : state.points;
        // A tap makes a dot: one sample is drawn as a tiny stroke.
        if (points.length === 1) points.push({ ...points[0], x: points[0].x + 0.0005, timestamp: points[0].timestamp + 1 });
        if (points.length >= 2) addRemoteLightPaintingStroke(state.layerId, state.brush, points, Math.max(0, points[points.length - 1].timestamp - points[0].timestamp), state.strokeId);
        project.updateLightPaintingContent(state.layerId, { isRecording: false, livePreviewStroke: null });
        broadcastCursorClear();
        sendPhoneVisionSignal({ type: 'ink_committed', streamId, strokeId: state.strokeId, layerId: state.layerId, ok: points.length >= 2, ...(points.length >= 2 ? {} : { error: 'No samples arrived for this stroke.' }) });
        if (!inkStreams.size) schedulePhoneProjectSync();
        break;
      }
      case 'ink_cancel': {
        const state = inkStreams.get(String((msg as any).streamId));
        inkStreams.delete(String((msg as any).streamId));
        if (state) { cancelMobileLightPaintingPreview(state); project.updateLightPaintingContent(state.layerId, { isRecording: false, livePreviewStroke: null }); }
        if (!inkStreams.size) schedulePhoneProjectSync();
        break;
      }
      // A new drawing layer over a mapped surface, placed exactly on it (one undo step); its id comes back.
      case 'ink_layer_new': {
        const m = msg as any;
        const requestId = typeof m.requestId === 'string' && m.requestId.length <= 100 ? m.requestId : null;
        const over = get(project).layers.find((l) => l.id === m.overLayerId);
        let layerId: string | null = null;
        if (m.kind === 'lines') {
          runAsOneStep(() => { layerId = ensureLinesLayer('new', over?.id ?? null, typeof m.name === 'string' && m.name.trim() ? m.name.trim().slice(0, 60) : undefined); });
        } else if (m.kind === 'lightpainting') {
          runAsOneStep(() => {
            if (over) project.selectLayer(over.id);
            project.addLightPaintingLayer(typeof m.name === 'string' && m.name.trim() ? m.name.trim().slice(0, 60) : undefined);
            const id = get(project).selectedLayerId;
            if (!id || id === over?.id) return;
            layerId = id;
            // It follows the surface it was drawn over: that layer's warp is its warp (keepDrawingsOnSurfaces).
            if (over) project.updateLayer(id, { drawOverLayerId: over.id } as any);
          });
        }
        sendPhoneVisionSignal({ type: 'ink_layer_created', requestId, layerId, overLayerId: over?.id ?? null, kind: m.kind, ...(layerId ? {} : { error: m.kind === 'lightpainting' ? 'The desktop could not make the layer.' : 'That kind of drawing layer is not supported yet.' }) });
        if (layerId) syncState();
        break;
      }
      // Save from a linked iPad: the desktop's own Save (Cmd+S), and what happened.
      case 'desktop_save': {
        const requestId = typeof (msg as any).requestId === 'string' ? (msg as any).requestId.slice(0, 100) : null;
        const hadPath = !!currentProjectPath;
        void saveComposition().then((ok) => {
          sendPhoneVisionSignal({ type: 'desktop_saved', requestId, ok, name: String(get(project).name ?? ''), ...(ok ? {} : { error: hadPath ? 'The desktop could not save the project.' : 'The project has no file yet: finish Save As on the desktop.' }) });
          syncState();
        }).catch((e) => sendPhoneVisionSignal({ type: 'desktop_saved', requestId, ok: false, error: e instanceof Error ? e.message : 'Save failed.' }));
        break;
      }
      // What the iPad's drawing tools offer: this desktop's Light Paint brushes and line styles.
      case 'desktop_catalog_request':
        sendPhoneVisionSignal({ type: 'desktop_catalog', brushes: LIGHT_PAINTING_BRUSH_TYPES, lineStyles: IPAD_LINE_STYLES, mapBlocks: MAP_BLOCKS_LOOKS.map((l) => ({ id: l.id, label: l.label, category: l.category ?? null })) });
        break;
      // Lines from a linked iPad: a real Lines layer and LineElements, editable here (one undo step each).
      case 'lines_add': {
        const m = msg as any;
        const requestId = typeof m.requestId === 'string' ? m.requestId.slice(0, 100) : null;
        const pts = sanitizeRemotePoints(m.points, 4096).map((q) => ({ x: q.x, y: q.y }));
        let layerId: string | null = null, elementId: string | null = null, error = '';
        if (pts.length < 2) error = 'A line needs two points.';
        else runAsOneStep(() => {
          layerId = ensureLinesLayer(m.layerId, m.overLayerId);
          const layer = layerId ? get(project).layers.find((l) => l.id === layerId) : null;
          if (!layer) { error = 'The desktop could not make the Lines layer.'; return; }
          const mapped = pts.map((q) => canvasToLinesLayer(q, layer.corners));
          const shape = m.shape === 'pointClick'
            ? { ...createDefaultPointClickLine(mapped), closed: m.closed === true }
            : { type: 'freehand' as const, points: mapped, smoothing: 0.5, ...(Array.isArray(m.pressure) ? { pressure: m.pressure.slice(0, 4096).map((v: unknown) => Math.max(0, Math.min(1, Number(v) || 0.5))) } : {}) };
          const el = createLineElement(shape as any);
          applyIpadLineStyle(el, m.style);
          el.zIndex = nextLineZ(layer);
          project.addLineElementDirect(layer.id, el);
          elementId = el.id;
          if (typeof m.overLayerId === 'string' && get(project).layers.some((l) => l.id === m.overLayerId)) project.selectLayer(m.overLayerId);
        });
        sendPhoneVisionSignal({ type: 'lines_added', requestId, layerId, elementIds: elementId ? [elementId] : [], ...(error ? { error } : {}) });
        if (layerId) syncState();
        break;
      }
      // Trace edge: a line along one side (or the whole outline) of a mapped layer, following it when it is re-pinned.
      case 'lines_trace': {
        const m = msg as any;
        const requestId = typeof m.requestId === 'string' ? m.requestId.slice(0, 100) : null;
        const over = get(project).layers.find((l) => l.id === m.overLayerId);
        let layerId: string | null = null, ids: string[] = [], error = '';
        if (!over) error = 'That layer is not on the desktop.';
        else runAsOneStep(() => {
          layerId = ensureLinesLayer(m.layerId, null, `Lines on ${over.name}`);
          const layer = layerId ? get(project).layers.find((l) => l.id === layerId) : null;
          if (!layer) { error = 'The desktop could not make the Lines layer.'; return; }
          let traced = traceLayers([over], m.mode === 'outline' ? 'outline' : 'edges', layer.corners, true);
          if (m.mode !== 'outline' && Number.isInteger(m.side)) traced = traced.filter((el) => el.link?.edge === m.side);
          if (!traced.length) { error = 'That layer has no edge to trace.'; return; }
          let z = nextLineZ(layer);
          for (const el of traced) { applyIpadLineStyle(el, m.style); el.zIndex = z++; if (m.chase !== false) el.drawAnimation = { ...el.drawAnimation, enabled: true, motion: 'chase', chaseCount: 3, segment: 0.18, drawSpeed: 1, loopMode: 'loop' }; if (m.reverse === true) el.drawAnimation = { ...el.drawAnimation, reverse: true }; project.addLineElementDirect(layer.id, el); }
          ids = traced.map((el) => el.id);
          // The iPad keeps drawing on the surface it traced: the selection stays there.
          project.selectLayer(over.id);
        });
        sendPhoneVisionSignal({ type: 'lines_added', requestId, layerId, elementIds: ids, ...(error ? { error } : {}) });
        if (layerId) syncState();
        break;
      }
      // A line's look from the iPad (colour, width, glow, style, chase speed).
      case 'lines_style': {
        const m = msg as any;
        const layer = get(project).layers.find((l) => l.id === m.layerId && l.type === 'lines');
        const el = layer?.linesContent?.elements.find((e) => e.id === m.elementId);
        if (!layer || !el) break;
        const next = structuredClone(el);
        applyIpadLineStyle(next, m.style);
        if (Number.isFinite(m.style?.speed)) next.drawAnimation = { ...next.drawAnimation, drawSpeed: Math.max(0.1, Math.min(10, m.style.speed)) };
        project.updateElement(layer.id, el.id, { stroke: next.stroke, drawAnimation: next.drawAnimation });
        recordDiscreteAction();
        break;
      }
      // A Light Painting stroke's look from the iPad (brush type, colour, size, glow; timing through `speed`).
      case 'lightpainting_stroke_style': {
        const m = msg as any;
        const layer = get(project).layers.find((l) => l.id === m.layerId);
        const st = layer?.lightPaintingContent?.strokes.find((x) => x.id === m.strokeId);
        if (!layer || !st || !m.brush || typeof m.brush !== 'object') break;
        const b = m.brush, nb: any = { ...st.brush };
        if (typeof b.type === 'string' && LIGHT_PAINTING_BRUSH_TYPES.some((t) => t.type === b.type)) nb.type = b.type;
        if (Array.isArray(b.color) && b.color.length === 3 && b.color.every((v: unknown) => Number.isFinite(v))) nb.color = b.color.map((v: number) => Math.max(0, Math.min(255, Math.round(v))));
        for (const [k, lo, hi] of [['size', 1, 200], ['glow', 0, 3], ['opacity', 0, 1], ['speed', 0.05, 10]] as const) if (Number.isFinite(b[k])) nb[k] = Math.max(lo, Math.min(hi, b[k]));
        project.updateLightPaintingStrokeBrush(layer.id, st.id, nb);
        break;
      }
      // Set a desktop layer's content from a linked iPad: a Map Blocks look, a shader or a Specter (one undo step).
      // On a layer that plays that kind it changes in place; on any other surface a new layer is made over it and
      // follows its warp. The content id is checked here; a layer changed since the iPad last saw it is a conflict.
      case 'layer_content_set': {
        const m = msg as any;
        const requestId = typeof m.requestId === 'string' ? m.requestId.slice(0, 100) : null;
        const reply = (body: Record<string, unknown>) => sendPhoneVisionSignal({ type: 'layer_content_done', requestId, ...body });
        const layer = get(project).layers.find((l) => l.id === m.layerId);
        const c = m.content && typeof m.content === 'object' ? m.content : {};
        if (!layer) { reply({ ok: false, error: 'That layer is not on the desktop.' }); break; }
        if (layer.locked) { reply({ ok: false, error: `${layer.name} is locked on the desktop.` }); break; }
        if (typeof m.base === 'string' && m.base && m.base !== mapGeometrySignature(layer as any)) { reply({ ok: false, conflict: true, layerId: layer.id, error: `${layer.name} changed on the desktop. Look again, then choose.` }); break; }
        let target: string | null = null, error = '';
        if (c.kind === 'map-blocks') {
          const look = MAP_BLOCKS_LOOKS.find((l) => l.id === c.look);
          if (!look) { reply({ ok: false, error: 'That Map Blocks look is not on this desktop.' }); break; }
          runAsOneStep(() => {
            if (layer.type === 'map-blocks' && layer.mapBlocksContent) { project.updateLayer(layer.id, { mapBlocksContent: applyMapBlocksLook(layer.mapBlocksContent, look.id) } as any); target = layer.id; return; }
            project.selectLayer(layer.id);
            const before = new Set(get(project).layers.map((l) => l.id));
            project.addMapBlocksLayer(`${look.label} on ${layer.name}`.slice(0, 60));
            const made = get(project).layers.find((l) => !before.has(l.id));
            if (!made?.mapBlocksContent) { error = 'The desktop could not make the Map Blocks layer.'; return; }
            project.updateLayer(made.id, { mapBlocksContent: applyMapBlocksLook(made.mapBlocksContent, look.id), drawOverLayerId: layer.id } as any);
            target = made.id;
          });
        } else if (c.kind === 'shader' || c.kind === 'specter') {
          const def = typeof c.shaderId === 'string' ? getShaderDef(c.shaderId) : undefined;
          if (!def) { reply({ ok: false, error: 'That visual is not on this desktop.' }); break; }
          runAsOneStep(() => {
            if (layer.gpuLayerContent && layer.type === (c.kind === 'specter' ? 'apparition' : 'gpu')) { project.updateLayer(layer.id, { gpuLayerContent: { ...layer.gpuLayerContent, shaderId: def.id, params: {} } } as any); target = layer.id; return; }
            project.selectLayer(layer.id);
            const id = c.kind === 'specter' ? project.addApparitionLayer(`${def.label ?? def.id} on ${layer.name}`.slice(0, 60), def.id) : project.addGPULayer(`${def.label ?? def.id} on ${layer.name}`.slice(0, 60), def.id);
            if (!id) { error = 'The desktop could not make the layer.'; return; }
            project.updateLayer(id, { drawOverLayerId: layer.id } as any);
            target = id;
          });
        } else { reply({ ok: false, error: 'That kind of content cannot be set from the iPad yet.' }); break; }
        if (target) { project.selectLayer(layer.id); recordDiscreteAction(); syncState(); }
        reply(target ? { ok: true, layerId: target, surfaceId: layer.id } : { ok: false, error: error || 'Nothing changed.' });
        break;
      }
      // Round trip for the link's Test panel.
      case 'link_ping':
        sendPhoneVisionSignal({ type: 'link_pong', id: (msg as any).id, t: (msg as any).t, desktopAt: Date.now() });
        break;
      // ── Light painting from mobile (iPad Apple Pencil) ──
      case 'lightpainting_hover': {
        const { x, y } = msg as any;
        broadcastCursorPosition(x, y);
        pencilFromStroke(x, y, 0, false);
        break;
      }
      case 'lightpainting_stroke_start': {
        const { layerId } = msg as any;
        // iPads before the fix sent pressure as `pressureSensitivity`; the renderers read `pressureSensitive`.
        const brush = remoteBrush((msg as any).brush);
        (window as any).__mobileLPState = {
          layerId,
          brush,
          // Ghost Arcade Pro sends its own stroke id, so its Undo can remove the stroke here.
          strokeId: remoteStrokeId((msg as any).strokeId),
          points: [],
          startTime: performance.now(),
          previewRafId: null,
          lastPreviewSyncTime: 0,
        };
        project.updateLightPaintingContent(layerId, { isRecording: true });
        break;
      }
      case 'lightpainting_stroke_point': {
        const state = (window as any).__mobileLPState;
        if (!state) break;
        const { x, y, pressure, timestamp, coalesced } = msg as any;
        // In-between Pencil samples the phone collected for this event.
        if (Array.isArray(coalesced)) {
          for (const c of coalesced) {
            if (!c || !Number.isFinite(c.x) || !Number.isFinite(c.y)) continue;
            state.points.push({ x: c.x, y: c.y, pressure: c.pressure ?? 0.5, timestamp: c.timestamp ?? (performance.now() - state.startTime) });
          }
        }
        state.points.push({ x, y, pressure: pressure ?? 0.5, timestamp: timestamp ?? (performance.now() - state.startTime) });
        pencilFromStroke(x, y, pressure, true);
        scheduleMobileLightPaintingPreview(state);
        break;
      }
      case 'lightpainting_stroke_end': {
        const state = (window as any).__mobileLPState;
        setPencilSignal('pressure', 0);
        setPencilSignal('down', 0);
        if (!state || state.points.length < 2) {
          cancelMobileLightPaintingPreview(state);
          if (state?.layerId) project.updateLightPaintingContent(state.layerId, { isRecording: false, livePreviewStroke: null });
          (window as any).__mobileLPState = null;
          break;
        }
        cancelMobileLightPaintingPreview(state);
        addRemoteLightPaintingStroke(state.layerId, state.brush, state.points, performance.now() - state.startTime, state.strokeId);
        project.updateLightPaintingContent(state.layerId, { isRecording: false, livePreviewStroke: null });
        (window as any).__mobileLPState = null;
        // Clear cursor from output
        broadcastCursorClear();
        break;
      }
      // A whole stroke again (Ghost Arcade Pro's Redo, or a stroke changed there), or strokes its Undo took away.
      case 'lightpainting_stroke_add': {
        const { layerId } = msg as any;
        const id = remoteStrokeId((msg as any).strokeId);
        const points = sanitizeRemotePoints((msg as any).points);
        if (typeof layerId !== 'string' || !id || points.length < 2) break;
        addRemoteLightPaintingStroke(layerId, (msg as any).brush, points, Math.max(0, points[points.length - 1].timestamp - points[0].timestamp), id);
        break;
      }
      case 'lightpainting_stroke_remove': {
        const { layerId, strokeIds } = msg as any;
        if (typeof layerId !== 'string' || !Array.isArray(strokeIds)) break;
        const have = new Set((get(project).layers.find((l) => l.id === layerId)?.lightPaintingContent?.strokes ?? []).map((st) => st.id));
        const gone = strokeIds.slice(0, 4000).map(remoteStrokeId).filter((id: string | null): id is string => !!id && have.has(id));
        if (gone.length) runAsOneStep(() => { for (const id of gone) project.removeLightPaintingStroke(layerId, id); });
        break;
      }
      // A whole painting from the iPad ("Send to desktop"): one undo step; layerId 'new' makes the layer.
      case 'lightpainting_strokes_add': {
        const { layerId, requestId } = msg as any;
        if (typeof layerId !== 'string') break;
        const strokes = remoteStrokeBatch((msg as any).strokes, generateUUID);
        const playback = sanitizeRemotePlayback((msg as any).playback);
        const target = strokes.length || layerId === 'new' ? project.addLightPaintingStrokes(layerId, strokes, playback) : null;
        if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({
          type: 'lightpainting_strokes_added',
          ...(typeof requestId === 'string' && requestId.length <= 100 ? { requestId } : {}),
          layerId: target,
          created: layerId === 'new' && target !== null,
          count: target ? strokes.length : 0,
          ...(target ? {} : { error: layerId === 'new' ? 'The desktop could not make a Light Painting layer.' : strokes.length ? 'That Light Painting layer is not on the desktop.' : 'No strokes to add.' }),
        }));
        if (target) syncState();
        break;
      }
      case 'lightpainting_undo': {
        const { layerId } = msg as any;
        const strokes = get(project).layers.find(l => l.id === layerId)?.lightPaintingContent?.strokes;
        const last = strokes?.[strokes.length - 1];
        if (last) project.removeLightPaintingStroke(layerId, last.id);
        break;
      }
      case 'lightpainting_clear': {
        const { layerId } = msg as any;
        if (typeof layerId === 'string') project.clearLightPaintingStrokes(layerId);
        break;
      }
      // Ghost Arcade Pro's Touch Stage: Light Bounce for the light painting it draws on.
      // A linked iPad's paint-mask brush: one finished stroke per gesture (one undo step), its Undo, Clear and Invert.
      // A linked iPad's Undo / Redo: this desktop's own history, as Cmd+Z here.
      case 'desktop_history':
        if ((msg as any).op === 'undo') handleUndo();
        else if ((msg as any).op === 'redo') handleRedo();
        break;
      case 'paint_mask_stroke': {
        const { layerId } = msg as any;
        const stroke = readPaintStroke((msg as any).stroke, PAINT_STROKE_MAX_CHARS);
        if (typeof layerId === 'string' && stroke && get(project).layers.some((l) => l.id === layerId)) project.addPaintMaskStroke(layerId, stroke);
        break;
      }
      case 'paint_mask_stroke_remove': {
        const { layerId, strokeId } = msg as any;
        if (typeof layerId === 'string' && typeof strokeId === 'string') project.removePaintMaskStroke(layerId, strokeId);
        break;
      }
      case 'paint_mask_set': {
        const { layerId, op } = msg as any;
        if (typeof layerId !== 'string') break;
        if (op === 'clear') project.clearPaintMask(layerId);
        else if (op === 'invert') project.togglePaintMaskInvert(layerId);
        break;
      }
      case 'instrument_param': {
        // A linked iPad's Touch Stage moving one of the controls this layer advertises (layerInstrument.ts).
        const { layerId, key, value } = msg as any;
        const layer = get(project).layers.find((l) => l.id === layerId);
        const ok = readInstrumentParam(layer, (id) => getShaderDef(id)?.paramSchema, key, value);
        if (ok && layer) project.updateGPULayerParams(layer.id, { [ok.key]: ok.value });
        break;
      }
      case 'lightpainting_bounce': {
        const { layerId, continuous } = msg as any;
        const ask = readRemoteBounce((msg as any).bounce);
        const layers = get(project).layers;
        if (typeof layerId !== 'string' || !ask || !layers.some((l) => l.id === layerId && l.type === 'lightpainting')) break;
        const plan = planRemoteBounce(layers, layerId, ask, ask.relief === 'depth' ? depthReliefLayer() : null);
        if (plan) project.setLightBounce(plan.host, plan.patch, continuous === true);
        break;
      }
    }
  }

  /** The layer showing the iPad's LiDAR depth feed, for relief; made once, unseen (opacity 0) and kept. */
  function depthReliefLayer(): string | null {
    const src = phoneFeedUri('depth');
    const p = get(project);
    const have = p.layers.find((l) => l.type === 'media' && l.source?.src === src);
    if (have) return have.id;
    const selected = p.selectedLayerId;
    const id = project.addLayer('iPad LiDAR relief', 'media');
    if (!id) return null;
    project.setLayerSource(id, { id: `${phoneFeedMediaId('depth')}-${id}-${Date.now()}`, type: 'video', src, name: PHONE_FEED_LABELS.depth, isPlaying: true, mirrorX: false });
    project.updateLayer(id, { opacity: 0 });
    // Adding a layer picks it; the desktop's own pick stays.
    project.update((cur) => ({ ...cur, selectedLayerId: selected }));
    return id;
  }

  // Sync project state to server.  We sanitize before JSON.stringify to
  // strip runtime objects that the renderer attaches to layer / clip
  // structures at draw time (THREE textures, WebGL render targets, DOM
  // canvases, video elements, internal `_*` caches). Any one of those
  // can introduce a circular structure that aborts the serialization
  // for the entire frame — which then freezes the reactive graph
  // because the effect throws on every tick. Strip them here once and
  // the mobile companion still gets the data it actually needs (ids,
  // names, params, layouts).
  const _SKIP_KEYS = new Set(['texture', 'imageElement', 'videoElement', 'iframeElement', 'renderTarget', 'synthVisionCanvas', 'threejsCanvas']);
  function _sanitizeForSync(key: string, value: any): any {
    if (_SKIP_KEYS.has(key)) return undefined;
    if (typeof key === 'string' && key.startsWith('_')) return undefined;
    if (value && typeof value === 'object') {
      const ctor = (value as any).constructor?.name;
      // THREE objects + DOM elements — strip on identity rather than key.
      if ((value as any).isTexture) return undefined;
      if ((value as any).isWebGLRenderTarget) return undefined;
      if ((value as any).isMesh || (value as any).isObject3D) return undefined;
      if (typeof HTMLElement !== 'undefined' && value instanceof HTMLElement) return undefined;
      if (ctor && ctor.startsWith('_')) return undefined;
    }
    return value;
  }
  // Last payload sent per message type. The server keeps the latest of
  // each and replays it to a phone that connects, so a payload identical to
  // the last one is never worth sending again: loading a project re-emits
  // the shader list a dozen times with the same contents.
  let phoneLastSent = new Map<string, string>();
  function sendToPhone(message: { type: string; [key: string]: unknown }, replacer?: (key: string, value: any) => any): void {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const text = JSON.stringify(message, replacer);
    if (phoneLastSent.get(message.type) === text) return;
    phoneLastSent.set(message.type, text);
    ws.send(text);
  }

  /** Gestures from a linked iPad (remoteGestures.ts). */
  const remoteGestures = new RemoteGestures({
    layer: (id) => (get(project).layers.find((l) => l.id === id) as any) ?? null,
    begin: beginGesture,
    end: endGesture,
    send: (m) => { if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); },
  });
  /** This desktop's identity for a linked iPad (kept across launches). */
  const desktopLinkId = (() => {
    try {
      const k = 'ga.desktop.linkId';
      const v = localStorage.getItem(k) || crypto.randomUUID();
      localStorage.setItem(k, v);
      return v;
    } catch { return crypto.randomUUID(); }
  })();
  let linkRevision = 0, linkRevisionOf: unknown = null;
  /** Who this desktop is, its project, outputs and what a linked iPad may do (relayed checked). */
  /** Unsaved changes for a linked iPad's top bar, worked out at most once a second (it snapshots the project). */
  let linkDirtyAt = 0;
  function linkDirty(): boolean {
    const now = Date.now();
    if (now - linkDirtyAt > 1000) { linkDirtyAt = now; try { refreshUnsavedChanges(); } catch { /* keep the last answer */ } }
    return hasUnsavedChanges;
  }
  function linkInfo(p: typeof $project) {
    const open = get(openScreenOutputList);
    const outputs = open.length
      ? open.map((s) => ({ id: s.id, name: s.name, width: s.width, height: s.height }))
      : [{ id: 'output', name: 'Output', width: p.width || 1920, height: p.height || 1080 }];
    // A new revision for a changed project only, so an identical re-sent sync stays identical (and is not sent again).
    if (p !== linkRevisionOf) { linkRevisionOf = p; linkRevision++; }
    return { desktopId: desktopLinkId, name: 'Ghost Arcade', projectId: String(p.id ?? 'project'), revision: linkRevision, outputs, permissions: { geometry: true, performance: true, patterns: open.length > 0 }, history: { canUndo: get(canUndo), canRedo: get(canRedo) }, project: { name: String(p.name ?? 'Untitled'), dirty: linkDirty(), saved: !!currentProjectPath }, app: { version: String(typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0'), protocol: DESKTOP_LINK_PROTOCOL } };
  }

  /** The project with each layer's Touch Stage instrument; the same object for the same project, so re-sends stay identical. */
  let instrumentsFor: unknown = null, instrumented: typeof $project | null = null;
  function withInstruments(p: typeof $project): typeof $project {
    if (p === instrumentsFor && instrumented) return instrumented;
    instrumentsFor = p;
    instrumented = { ...p, layers: p.layers.map((l) => ({ ...l, instrument: layerInstrument(l, (id) => getShaderDef(id)?.paramSchema) })) } as typeof $project;
    return instrumented;
  }

  function syncState() {
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        sendToPhone({
          type: 'sync',
          // Each layer says what a linked iPad's Touch Stage can play on it (layerInstrument.ts).
          project: withInstruments($project),
          // What this desktop understands, so a linked iPad only sends what arrives (released desktops drop unknown types).
          capabilities: DESKTOP_LINK_CAPABILITIES,
          link: linkInfo($project),
        }, _sanitizeForSync);
      } catch (err) {
        // Belt-and-suspenders: even with the replacer, an exotic
        // circular structure could slip through. Don't let it brick
        // the reactive graph.
        console.error('[syncState] serialize failed, skipping frame:', err);
      }
    }
  }

  // Cache of converted image data URLs keyed by source blob: URL.
  // Image library items use their own blob: URL as the thumbnail value
  // (the thumbnail _is_ the source image), but blob URLs are scoped to
  // the desktop window — sending one to mobile yields a broken <img>.
  // We rasterize each blob: thumbnail to a small JPEG data URL once and
  // reuse that data URL for every subsequent sync. Cache survives until
  // the desktop reload (no eviction needed; thumbnails are tiny).
  const _imageThumbCache = new Map<string, string>();
  async function ensureImageDataUrl(blobUrl: string): Promise<string | undefined> {
    if (!blobUrl?.startsWith('blob:')) return undefined;
    const cached = _imageThumbCache.get(blobUrl);
    if (cached) return cached;
    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.src = blobUrl;
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('image load failed'));
      });
      const c = document.createElement('canvas');
      const ratio = (img.naturalWidth || 1) / (img.naturalHeight || 1);
      c.width = 160;
      c.height = Math.max(1, Math.round(160 / Math.max(ratio, 0.1)));
      const ctx = c.getContext('2d');
      if (!ctx) return undefined;
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const data = c.toDataURL('image/jpeg', 0.7);
      _imageThumbCache.set(blobUrl, data);
      return data;
    } catch {
      return undefined;
    }
  }

  // Sync media library to mobile (videos and images only — serializable data).
  // Async because image thumbnails (which start life as blob: URLs from drag-
  // drop / file-picker) need to be rasterized to portable data: URLs before
  // the mobile can render them. Video thumbnails are already data URLs from
  // captureVideoThumbnail, so they pass through unchanged.
  async function syncMediaLibrary() {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const items = $mediaLibrary;
    const out = await Promise.all(items.map(async (item) => {
      let thumb = item.thumbnail || '';
      if (thumb.startsWith('blob:')) {
        const data = await ensureImageDataUrl(thumb);
        if (data) thumb = data;
        else thumb = '';
      }
      return {
        id: item.id,
        name: item.name,
        src: item.src,
        type: item.type,
        thumbnail: thumb,
      };
    }));
    sendToPhone({
      type: 'library_sync',
      library: out,
    });
  }

  // ─── Phone link ──────────────────────────────────────────────────────
  // The phone drives the desktop; it does not mirror it. What it needs to
  // draw its controls goes out only while a phone is connected, and each
  // item has exactly one trigger: every trigger depends on `phoneLinked`, so
  // it fires once when a phone connects and again only when its own state
  // changes. With no phone the desktop sends nothing, so editing, dragging
  // and crossfading never serialize state for no one. Project edits arrive
  // at frame rate during a drag; the phone's layer list needs a tenth.
  const PHONE_PROJECT_SYNC_MS = 100;
  let phoneProjectSyncTimer: ReturnType<typeof setTimeout> | null = null;
  function schedulePhoneProjectSync() {
    // While an iPad is inking, its live preview changes the project every frame: the whole project
    // is not sent back to the iPad for each one (it is sent once the stroke lands).
    if (inkStreams.size) return;
    if (phoneProjectSyncTimer) return;
    phoneProjectSyncTimer = setTimeout(() => {
      phoneProjectSyncTimer = null;
      if (wsServerReady && mobileConnected) syncState();
    }, PHONE_PROJECT_SYNC_MS);
  }
  $: phoneLinked = wsServerReady && mobileConnected;
  // A linked iPad shows whether Undo / Redo are available here: say so when that changes.
  $: if (phoneLinked) { void $canUndo; void $canRedo; schedulePhoneProjectSync(); }
  $: phoneLinkedStore.set(phoneLinked);

  $: if (phoneLinked && $project) {
    schedulePhoneProjectSync();
  }
  // A Screen opening or closing changes the outputs and scan permission a linked iPad is told (linkInfo).
  $: if (phoneLinked && $openScreenOutputList) {
    schedulePhoneProjectSync();
  }

  $: if (phoneLinked && $mediaLibrary) {
    syncMediaLibrary();
  }

  // Push the current output-freeze state to mobile every time it changes
  // (so the phone's pause/play pill stays in sync with the desktop's
  // freeze button + B-key shortcut + any other connected mobile peer).
  function syncOutputFreeze(frozen: boolean) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      sendToPhone({ type: 'output_freeze_state', frozen });
    }
  }
  $: if (phoneLinked) syncOutputFreeze($outputFrozen);

  // The show as it is (read-only: section, GO, takeover, install health),
  // for a phone remote. Only while a phone is connected; it changes at most
  // 10 times a second and not at all while the show is paused.
  let stopShowStateToPhone: (() => void) | null = null;
  function linkShowStateToPhone(linked: boolean) {
    if (linked && !stopShowStateToPhone) {
      stopShowStateToPhone = showState.subscribe((state) => sendToPhone({ type: 'show_state', state }));
    } else if (!linked && stopShowStateToPhone) {
      stopShowStateToPhone();
      stopShowStateToPhone = null;
    }
  }
  $: linkShowStateToPhone(phoneLinked);

  // The talk being given, for a phone used as its remote (Stage Presenter).
  let stopDeckStateToPhone: (() => void) | null = null;
  function linkDeckStateToPhone(linked: boolean) {
    if (linked && !stopDeckStateToPhone) {
      stopDeckStateToPhone = deckRemoteState.subscribe((state) => sendToPhone({ type: 'deck_state', state: state ?? { active: false } }));
    } else if (!linked && stopDeckStateToPhone) {
      stopDeckStateToPhone();
      stopDeckStateToPhone = null;
    }
  }
  $: linkDeckStateToPhone(phoneLinked);
  $: deckRemotePhone.set(phoneLinked);
  onDestroy(() => linkShowStateToPhone(false));

  // Sync the MediaTray's canonical shader list to mobile. This is the
  // EXACT same list the desktop user picks from (manifest catalog +
  // user-added + AI generated + cloud-synced), with the same thumbnails
  // already rendered for the desktop tiles. Mobile uses this as its
  // sole source of truth — no separate manifest fetch — so any
  // add/remove on desktop appears on the phone within one render frame.
  // The store is published by MediaTray.svelte's reactive `$:` block
  // and survives MediaTray remounts because it lives at module scope.
  function syncShaderLibrary(list: Array<{
    id: string;
    name: string;
    src: string;
    thumbnail?: string;
    custom?: boolean;
  }>) {
    sendToPhone({ type: 'shader_library_sync', shaders: list });
  }
  // The shader list settles over a burst of updates while a project loads:
  // send it once the burst is over.
  let phoneShaderSyncTimer: ReturnType<typeof setTimeout> | null = null;
  $: if (phoneLinked) {
    const shaders = $mediaTrayShaders;
    if (phoneShaderSyncTimer) clearTimeout(phoneShaderSyncTimer);
    phoneShaderSyncTimer = setTimeout(() => {
      phoneShaderSyncTimer = null;
      syncShaderLibrary(shaders);
    }, 150);
  }

  // The grid part of the mobile sync, kept until the launcher's blocks
  // change. A crossfader sweep, a macro or a layer opacity re-sends the
  // light fields only in effect: the grid is serialized once per edit. A
  // shader value edit copies the blocks but keeps their structure id
  // (vjPhoneGridStructureId): the phone's grid carries no shader values.
  let serializedGridFor = 0;
  let serializedGrid: unknown[] = [];

  // Sync VJ Clip Launcher state to mobile (clips in the grid)
  function syncVJClips() {
    if (ws && ws.readyState === WebSocket.OPEN) {
      // Common per-clip serializer used for both Bank A grid and Bank B grid.
      // No shader source here: the phone reads it only from the clips that
      // are playing (layerStates[].activeClip, below), and the grid's copy
      // was ~1.5 MB of every message for a 256-clip set.
      const serializeClip = (clip: any) => clip ? {
        id: clip.id,
        type: clip.type,
        name: clip.name,
        src: clip.src,
        thumbnail: clip.thumbnail,
        effects: clip.effects || [],
      } : null;
      const serializeLayerState = (ls: any) => ({
        opacity: ls.opacity,
        blendMode: ls.blendMode,
        activeColumn: ls.activeColumn,
        activeClip: ls.activeClip ? {
          id: ls.activeClip.id,
          type: ls.activeClip.type,
          name: ls.activeClip.name,
          src: ls.activeClip.src,
          thumbnail: ls.activeClip.thumbnail,
          shaderCode: ls.activeClip.shaderCode,
          shaderValues: ls.activeClip.shaderValues,
        } : null,
        solo: ls.solo,
        mute: ls.mute,
        effects: ls.effects || [],
      });

      // Send serializable VJ clip data (strip runtime objects). Now includes
      // every new feature surface so the mobile companion can render the
      // dual decks, crossfader, macros, snapshots, and quantize grid
      // alongside the original clip-grid + mixer + master controls.
      const gridStructure = vjPhoneGridStructureId($vjClipLauncher.blocks);
      if (serializedGridFor !== gridStructure) {
        serializedGridFor = gridStructure;
        serializedGrid = $vjClipLauncher.blocks.map(block => ({
          id: block.id,
          name: block.name,
          clipGrid: block.clipGrid.map(row => row.map(serializeClip)),
          // Per-block Bank B grid — new in v0.3.x. Switching blocks on
          // mobile flips both decks together (matching desktop behavior).
          bankBClipGrid: (block.bankBClipGrid || []).map(row => row.map(serializeClip)),
        }));
      }
      const serializableClips = {
        blocks: serializedGrid,
        activeBlockId: $vjClipLauncher.activeBlockId,
        layerStates: $vjClipLauncher.layerStates.map(serializeLayerState),
        // Bank B per-layer state (independent of Bank A — opacity / blend /
        // solo / mute / activeClip all distinct per deck).
        bankBLayerStates: $vjClipLauncher.bankBLayerStates.map(serializeLayerState),
        isLive: $vjClipLauncher.isLive,
        masterOpacity: $vjClipLauncher.masterOpacity,
        compositionEffects: $vjClipLauncher.compositionEffects || [],
        // ===== Crossfader =====
        crossfaderEnabled: $vjClipLauncher.crossfaderEnabled,
        crossfaderValue: $vjClipLauncher.crossfaderValue,
        crossfaderTransition: $vjClipLauncher.crossfaderTransition,
        crossfaderCurve: $vjClipLauncher.crossfaderCurve,
        crossfaderBlendMode: $vjClipLauncher.crossfaderBlendMode,
        selectedDeck: $vjClipLauncher.selectedDeck,
        // ===== Quantization =====
        quantization: $vjClipLauncher.quantization,
        pendingTriggerCount: $vjClipLauncher.pendingTriggers.length,
        // ===== Macros (8 knobs — values + names + colors + effect counts) =====
        // v2 macros: each macro is an effect bundle with a wet/dry knob.
        // The mobile surface only needs the metadata needed to render
        // the knob; the bundle itself stays on the desktop.
        macros: $macros.macros.map(m => ({
          id: m.id,
          name: m.name,
          color: m.color,
          value: m.value,
          destCount: m.effects.length,  // re-purposed: now effect count for the badge
          pulseMode: m.pulseMode,
        })),
        // ===== Snapshots (16 slots — minimal metadata, just enough to render the bank) =====
        snapshots: $snapshotsStore.snapshots.map(s => ({
          id: s.id,
          slot: s.slot,
          name: s.name,
          color: s.color,
          populated: s.capturedAt > 0,
        })),
        activeSnapshotId: $snapshotsStore.activeId,
        // ===== Tempo / audio readout =====
        // `beat` deliberately omitted — it's a 10ms momentary flag at
        // 120 BPM and would never reliably catch the up-edge through
        // the throttled sync. See `beat_pulse` channel emitted from
        // the audio analyzer's beat callback below.
        bpm: $audioBpm,
        manualBPM: $audioManualBpm,
      };
      sendToPhone({
        type: 'vj_clips_sync',
        vjClips: serializableClips,
      });
    }
  }

  // Sync compositions/presets to mobile
  function syncCompositions() {
    if (ws && ws.readyState === WebSocket.OPEN && $project.vjMode) {
      // Send only essential composition data (id, name, thumbnail)
      const serializableCompositions = $project.vjMode.compositions.map(comp => ({
        id: comp.id,
        name: comp.name,
        thumbnail: comp.thumbnail,
      }));
      sendToPhone({
        type: 'compositions_sync',
        compositions: serializableCompositions,
      });
    }
  }

  // ─── Mobile state-sync (throttled) ──────────────────────────────────
  // Beat-pulsed macros and crossfader sweeps can mutate the launcher /
  // macro stores at rAF frequency (~60Hz). The serialized payload is
  // 30-50KB (Bank A grid + Bank B grid + N layers + 8 macros + 16
  // snapshots + audio). Without a throttle the WS socket
  // would queue ~480 sync messages per second during a heavy show.
  // Trailing-edge timer at 33ms matches the mobile sender throttle so
  // there's symmetric pressure on both sides of the wire.
  let syncVJClipsPending = false;
  let syncVJClipsTimer: ReturnType<typeof setTimeout> | null = null;
  function scheduleSyncVJClips() {
    // Nobody to tell: the server only relays this to phones. Skipping it
    // keeps a crossfade or a macro sweep from serializing and sending the
    // whole deck dozens of times a second for no one. A phone that connects
    // gets the current state at once (the mobileConnected trigger below).
    if (!wsServerReady || !mobileConnected) return;
    if (syncVJClipsTimer) {
      syncVJClipsPending = true;
      return;
    }
    syncVJClips();
    syncVJClipsTimer = setTimeout(() => {
      syncVJClipsTimer = null;
      if (syncVJClipsPending) {
        syncVJClipsPending = false;
        scheduleSyncVJClips();
      }
    }, 33);
  }

  // Sync VJ clips when they change. We watch every store whose state
  // ends up in the serialized payload — `$vjClipLauncher` covers the
  // grids + decks, but macros / snapshots / audio each have
  // their own store and Svelte's reactive system only tracks the
  // identifiers it actually sees in the `if (...)` expression.
  // (CRITICAL fix v17.1: prior version only watched vjClipLauncher,
  // so dragging a macro on desktop never reached mobile.)
  $: if (phoneLinked && $vjClipLauncher) {
    scheduleSyncVJClips();
  }
  $: if (phoneLinked && $macros) {
    scheduleSyncVJClips();
  }
  $: if (phoneLinked && $snapshotsStore) {
    scheduleSyncVJClips();
  }
  // Audio: BPM / manualBPM only (NOT beat — that's emitted via the
  // dedicated beat_pulse channel because it's a 10ms momentary flag).
  // The BPM-only stores change when the tempo does, not on every analysed
  // frame like audioStore (which re-ran this, and the sync, every frame).
  $: if (phoneLinked && ($audioBpm || $audioManualBpm)) {
    scheduleSyncVJClips();
  }

  // ── Beat pulse (separate channel) ────────────────────────────────
  // Detect rising edges of the beat flag and fire a tiny
  // dedicated WS message. Mobile UI listens for `beat_pulse` to
  // momentarily flash the TAP button + BPM number. This bypasses the
  // syncVJClips throttle so beats stay tight (within one rAF frame).
  // `isBeat` changes only on the edges, so this runs per beat, not per frame.
  let lastBeatFlag = false;
  $: if (phoneLinked && ws && ws.readyState === WebSocket.OPEN) {
    const now = !!$isBeat;
    if (now && !lastBeatFlag) {
      const beat = get(audioStore).beat;
      try {
        ws.send(JSON.stringify({
          type: 'beat_pulse',
          intensity: beat?.beatIntensity ?? 1,
          count: beat?.beatCount ?? 0,
        }));
      } catch { /* socket may have closed mid-send */ }
    }
    lastBeatFlag = now;
  }

  // Sync compositions when project vjMode changes
  $: if (phoneLinked && $project.vjMode?.compositions) {
    syncCompositions();
  }

  // Output window state
  let outputMode: 'embedded' | 'window' | 'fullscreen' = 'embedded';
  $: liveOutput.set({ mode: outputIsOpen ? outputMode : 'embedded' });
  $: mainOutputOpen.set(outputIsOpen);
  // The Outputs button opens the single main output (the old Fullscreen)
  // when there is no rig, and closes it with everything else.
  onMount(() => {
    registerMainOutput({
      open: async () => { if (!outputIsOpen) await toggleFullscreen(); },
      close: () => closeOutputWindow(),
    });
    const stop = startOutputsWatcher();
    return () => { stop(); registerMainOutput(null); };
  });

  async function openOutputWindow() {
    outputMode = 'window';
    // Already attached (e.g. after an editor reload) — don't re-open the
    // 'ga-output' window; that reloads it and re-handshakes. Just resync
    // local intent state.
    if (isOutputAttached()) {
      outputIsOpen = true;
      settings.setOutputWindowOpen(true);
      return;
    }
    if (outputWindow) {
      // Take the screen from a sim holding it, as Stage Sim and Map Sim do.
      await yieldDisplayFor('liveOutput');
      const opened = await outputWindow.openPopup();
      outputIsOpen = !!opened;
      outputMode = opened ? 'window' : 'embedded';
      settings.setOutputWindowOpen(!!opened);
    }
  }

  function closeOutputWindow() {
    if (outputWindow) {
      outputWindow.close();
    }
    outputIsOpen = false;
    outputMode = 'embedded';
    settings.setOutputWindowOpen(false);
  }

  async function matchOutputDisplayResolution(reason: string) {
    if (!isDesktopApp) return;
    try {
      const info: any = await invoke('get_output_display_info');
      if (!info?.nativeWidth || !info?.nativeHeight) return;
      const current = get(project);
      if (current.width === info.nativeWidth && current.height === info.nativeHeight) return;
      console.log(`[Output] Matching project resolution for ${reason}: ${current.width}x${current.height} -> ${info.nativeWidth}x${info.nativeHeight} (${info.label || 'display'})`);
      project.setProjectDimensions(info.nativeWidth, info.nativeHeight);
    } catch (err) {
      console.warn('[Output] Could not match output display resolution:', err);
    }
  }

  async function toggleFullscreen() {
    if (isDesktopApp && NATIVE_ENGINE_ONLY) {
      if (outputIsOpen && outputMode === 'fullscreen' && outputWindow) {
        closeOutputWindow();
        return;
      }
      if (outputWindow) {
        await yieldDisplayFor('liveOutput');
        const opened = await outputWindow.openFullscreenExternal();
        outputIsOpen = !!opened;
        outputMode = opened ? 'fullscreen' : 'embedded';
        settings.setOutputWindowOpen(!!opened);
      }
      return;
    }

    const status = outputWindow ? await outputWindow.getStatus() : null;
    if (outputMode === 'fullscreen' || (status?.exists && status.isExternal)) {
      // Close the dedicated projector/external fullscreen output.
      if (outputWindow) {
        outputWindow.close();
      }
      outputIsOpen = false;
      outputMode = 'embedded';
      settings.setOutputWindowOpen(false);
      return;
    }

    if (!outputWindow) return;

    try {
      const displays: any[] = await invoke('get_displays');
      const external = displays.find((d: any) => !(d.isPrimary ?? d.primary));
      if (!external) {
        showToast('Connect an external display or projector to use fullscreen output.', 'info');
        return;
      }
    } catch {
      // If display probing fails, keep the old behavior rather than
      // blocking a real projector setup.
    }

    // Fullscreen means "dedicated projector output". If a preview output
    // window is already open, close it first so window.open does not reuse
    // the named ga-output window and ignore the fullscreen placement.
    if (outputIsOpen || isOutputAttached()) {
      outputWindow.close();
      outputIsOpen = false;
      settings.setOutputWindowOpen(false);
      await new Promise((resolve) => setTimeout(resolve, 120));
    }

    await matchOutputDisplayResolution('fullscreen output');
    const opened = await outputWindow.openFullscreenExternal();
    if (!opened) {
      outputMode = 'embedded';
      outputIsOpen = false;
      settings.setOutputWindowOpen(false);
      return;
    }
    outputIsOpen = true;
    outputMode = 'fullscreen';
    settings.setOutputWindowOpen(true);
  }

  // Show mobile connection info
  let showMobileInfo = false;
  let localIPs: string[] = [];
  let qrCodeDataUrl: string = '';
  let selectedIP: string = '';

  // Detect local IP addresses - tries server first, then WebRTC fallback
  async function fetchLocalIPs() {
    const ips: string[] = [];

    // If we're already accessing via a network IP, use that first
    const currentHost = window.location.hostname;
    if (currentHost && currentHost !== 'localhost' && currentHost !== '127.0.0.1') {
      ips.push(currentHost);
    }

    // Method 1: Ask the WebSocket server for IPs (most reliable)
    // The server uses Node's os.networkInterfaces() which is accurate
    try {
      const response = await localServerFetch('/info', {
        signal: AbortSignal.timeout(2000)
      });
      if (response.ok) {
        const data = await response.json();
        if (data.ips && Array.isArray(data.ips)) {
          data.ips.forEach((ip: string) => {
            if (!ips.includes(ip) && ip !== '127.0.0.1' && !ip.startsWith('169.254.')) {
              ips.push(ip);
            }
          });
        }
      }
    } catch (err) {
      console.log('Server IP fetch failed, trying WebRTC:', err);
    }

    // Method 2: Try to detect local IP via WebRTC (fallback)
    if (ips.length === 0) {
      try {
        const rtc = new RTCPeerConnection({ iceServers: [] });
        rtc.createDataChannel('');

        const localIPPromise = new Promise<string[]>((resolve) => {
          const foundIPs: string[] = [];
          setTimeout(() => {
            rtc.close();
            resolve(foundIPs);
          }, 1000);

          rtc.onicecandidate = (e) => {
            if (!e.candidate) return;
            const match = e.candidate.candidate.match(/([0-9]{1,3}\.){3}[0-9]{1,3}/);
            if (match) {
              const ip = match[0];
              // Filter out localhost and link-local addresses
              if (ip !== '127.0.0.1' && !ip.startsWith('169.254.') && !foundIPs.includes(ip)) {
                foundIPs.push(ip);
              }
            }
          };

          rtc.createOffer().then(offer => rtc.setLocalDescription(offer));
        });

        const detectedIPs = await localIPPromise;
        detectedIPs.forEach(ip => {
          if (!ips.includes(ip)) ips.push(ip);
        });
      } catch (err) {
        console.log('WebRTC IP detection not available:', err);
      }
    }

    // Never fall back to localhost - that won't work for mobile devices
    // If no IPs found, show a helpful message
    if (ips.length === 0) {
      console.warn('Could not detect network IP. Make sure you are connected to a network.');
    }

    localIPs = ips;
    if (localIPs.length > 0 && !selectedIP) {
      selectedIP = localIPs[0];
    }
  }

  function getMobileUrl(ip?: string) {
    const host = ip || selectedIP || localIPs[0] || window.location.hostname;
    // In production: serve from the remote's HTTP server (accessible over LAN)
    // In dev: use the Vite dev server this window was loaded from
    const isDev = window.location.protocol !== 'file:' && !!window.location.port;
    const port = isDev ? window.location.port : httpPort;
    return mobileConnectionUrl(host, port, pairingToken, wsPort);
  }

  function getWebSocketUrl(ip?: string) {
    const host = ip || selectedIP || localIPs[0] || window.location.hostname;
    if (!host) return '';
    const authority = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
    return `ws://${authority}:${wsPort}`;
  }

  // Reset asks first: it disconnects every phone, mid-set if that is when
  // someone presses it.
  let confirmingPairingReset = false;
  let pairingResetBusy = false;

  async function confirmPairingReset() {
    pairingResetBusy = true;
    try {
      const info = await resetRemotePairing();
      if (info) {
        pairingToken = info.token;
        desktopCredential = info.desktopCredential || '';
        // The server dropped every connection made with the old token, this
        // window's included, so come back with the new one.
        connectToServer();
        await generateQRCode();
      }
    } catch (err) {
      console.error('[Remote] Pairing reset failed:', err);
      connectionError = 'Pairing could not be reset. The existing code is still active.';
    } finally {
      pairingResetBusy = false;
      confirmingPairingReset = false;
    }
  }

  // Which link Mobile Control's QR carries. 'app' is the ghostarcade.live/connect link: the phone's
  // camera opens the iPhone app if it is installed, the browser version otherwise. Both of those
  // need the phone to have had internet at some point (the browser page loads from the website), so
  // 'direct' carries the plain LAN link for venues with no internet. One code at a time: two codes
  // side by side would leave the phone camera to pick whichever it frames first.
  const MOBILE_QR_KIND_KEY = 'ga-mobile-qr-kind';
  let mobileQrKind: 'app' | 'direct' = (() => {
    try { return localStorage.getItem(MOBILE_QR_KIND_KEY) === 'direct' ? 'direct' : 'app'; } catch { return 'app'; }
  })();
  function setMobileQrKind(kind: 'app' | 'direct') {
    mobileQrKind = kind;
    try { localStorage.setItem(MOBILE_QR_KIND_KEY, kind); } catch { /* storage unavailable: the choice lasts this session */ }
  }

  // Generate QR code for the mobile URL
  async function generateQRCode() {
    if (!selectedIP && localIPs.length > 0) {
      selectedIP = localIPs[0];
    }
    const lanUrl = getMobileUrl(selectedIP);
    const url = mobileQrKind === 'direct' ? lanUrl : (mobileControlAppLink(lanUrl) || lanUrl);
    qrCodeDataUrl = '';
    if (!url) return;
    try {
      const QRCode = (await import('qrcode')).default;
      qrCodeDataUrl = await QRCode.toDataURL(url, {
        width: 200,
        margin: 2,
        color: {
          dark: '#7d9aff',
          light: '#1a1a1a'
        }
      });
    } catch (err) {
      console.error('Failed to generate QR code:', err);
    }
  }

  // Regenerate QR when the IP selection or the kind of link changes
  $: if (selectedIP && showMobileInfo && mobileQrKind) {
    generateQRCode();
  }

  // ============================================================================
  // SAVE / LOAD COMPOSITION
  // ============================================================================

  let fileInput: HTMLInputElement;
  // After the first successful native save, remember the directory so re-saves
  // materialize blobs to the same place.
  let currentProjectPath: string | null = null;
  // Re-entrance guard for save flows. Prevents Ctrl+S firing twice rapidly
  // (or menu-click + key-binding both hitting saveComposition) from popping
  // two native dialogs or queuing a second save against the file the first
  // one is still writing.
  let saveInFlight = false;

  /**
   * Walk a project JSON and ensure every media-bearing node carries a
   * resolvable identity in the saved file. The save NEVER copies files —
   * earlier versions did, and on top of being slow it polluted the user's
   * folders with `*_2.mp4` duplicates whenever the .gha lived in the same
   * directory as the source media. We just save the path.
   *
   * What actually happens:
   *   - Nodes with `_assetRef.originalPath`: leave the assetRef alone.
   *     Reload converts originalPath → ghost-asset:// URL via the resolver.
   *   - Nodes with `_assetRef.dataUrl` / `_assetRef.url`: same — pass through.
   *   - Legacy nodes with a raw `blob:` URL on the runtime field but no
   *     assetRef: nothing we can do — the blob dies at session end and we
   *     have no path to recover. Mark them by clearing the dead URL so
   *     the layer comes back as "missing media" instead of an unresolvable
   *     phantom. Users with old projects need to re-import the file once;
   *     the new import flow captures originalPath.
   *
   * Returns JSON unchanged if not running in Electron (browser builds rely
   * on whatever URL the renderer captured, since they have no disk paths).
   */
  async function materializeAssetsInProject(jsonStr: string, projectDir: string): Promise<string> {
    if (!isDesktopApp) return jsonStr;

    let data: any;
    try { data = JSON.parse(jsonStr); } catch { return jsonStr; }

    // Walk the project tree and clean up any runtime URLs we can't resolve
    // on reload. We do NOT copy any files. The user's folders are theirs;
    // the .gha just remembers paths.
    const BLOB_FIELDS = ['src', 'modelData', 'filePath', 'texturePath', 'sourceUrl', 'url', 'thumbnail', 'assetUrl'] as const;
    let kept = 0;        // assetRef-backed (originalPath, dataUrl, or url)
    let cleared = 0;     // blob: with no assetRef — runtime-only, can't recover

    function walk(node: any) {
      if (!node) return;
      if (Array.isArray(node)) { node.forEach(walk); return; }
      if (typeof node !== 'object') return;

      // Tally assetRef-backed fields. Nothing to do — the resolver on
      // reload reads the assetRef to compute the runtime URL.
      if (node._assetRef?.projectPath || node._assetRef?.originalPath || node._assetRef?.dataUrl || node._assetRef?.url) kept++;
      if (node._textureAssetRef?.projectPath || node._textureAssetRef?.originalPath || node._textureAssetRef?.dataUrl || node._textureAssetRef?.url) kept++;
      if (node._sourceAssetRef?.projectPath || node._sourceAssetRef?.originalPath || node._sourceAssetRef?.dataUrl || node._sourceAssetRef?.url) kept++;
      if (node.assetRef?.projectPath || node.assetRef?.originalPath || node.assetRef?.dataUrl || node.assetRef?.url) kept++;

      // Strip dead blob: URLs from runtime fields when there's no AssetRef
      // to recover from. Keeping them in the saved file leads to the
      // dreaded "stale blob URL on reopen" bug — the renderer tries to
      // load `blob:http://localhost:1420/<gone>` and fails forever.
      for (const field of BLOB_FIELDS) {
        const v = node[field];
        if (typeof v !== 'string' || !v.startsWith('blob:')) continue;
        const hasRef =
          (field === 'src' && (node._assetRef?.projectPath || node._assetRef?.originalPath || node._assetRef?.dataUrl || node._assetRef?.url)) ||
          (field === 'modelData' && (node._assetRef?.projectPath || node._assetRef?.originalPath || node._assetRef?.dataUrl)) ||
          (field === 'filePath' && (node._assetRef?.projectPath || node._assetRef?.originalPath || node._assetRef?.dataUrl)) ||
          (field === 'texturePath' && (node._textureAssetRef?.projectPath || node._textureAssetRef?.originalPath || node._textureAssetRef?.dataUrl)) ||
          (field === 'sourceUrl' && (node._sourceAssetRef?.projectPath || node._sourceAssetRef?.originalPath || node._sourceAssetRef?.dataUrl)) ||
          (field === 'url' && (node.assetRef?.projectPath || node.assetRef?.originalPath || node.assetRef?.dataUrl || node.assetRef?.url || node._assetRef?.projectPath || node._assetRef?.originalPath || node._assetRef?.dataUrl || node._assetRef?.url)) ||
          (field === 'thumbnail' && (node._assetRef?.projectPath || node._assetRef?.originalPath || node._assetRef?.dataUrl || node._assetRef?.url)) ||
          (field === 'assetUrl' && (node.assetRef?.projectPath || node.assetRef?.originalPath || node.assetRef?.dataUrl || node.assetRef?.url));
        if (hasRef) {
          // The reload resolver will rebuild the URL from assetRef, so the
          // dead blob in the runtime field is harmless — but blank it out
          // anyway so JSON inspection isn't misleading.
          node[field] = '';
        } else {
          // No assetRef. Clear the dead URL so reload shows "missing
          // media" rather than retrying a blob:http://localhost/<gone>
          // forever. The user will have to re-import the file once.
          node[field] = '';
          cleared++;
        }
      }

      for (const [k, v] of Object.entries(node)) {
        if (k.startsWith('_')) continue;
        walk(v);
      }
    }
    walk(data);

    if (cleared > 0) {
      console.warn(
        `[Save] Cleared ${cleared} dead blob URL(s) — those layers had no ` +
        `originalPath captured (likely added before AssetRef wiring). ` +
        `Re-add the file in the layer to make it survive future save/reload.`,
      );
    }
    console.log(`[Save] Saved with ${kept} resolvable asset reference(s); no files copied.`);
    return JSON.stringify(data, null, 2);
  }
  // Back-compat alias — older code paths still call materializeBlobsInProject
  // by name. Kept thin so nothing else has to change.
  const materializeBlobsInProject = materializeAssetsInProject;

  // Save to existing file (or trigger Save As if no file).
  // Re-entrant guard: a fast double-press of Ctrl+S, or menu-click + key
  // overlap, used to fire two native dialogs back-to-back; the user reported
  // "saved and then immediately asked to save again, then dialog stopped
  // coming up". The mutex is the fix — second invocation no-ops while the
  // first is still in flight.
  // The project is named after its file: nothing else names it, and the
  // status bar showed "Untitled Project" for every saved show. Save As
  // takes the chosen file's name; opening a file saved before that (still
  // "Untitled Project") takes the file's name too.
  const DEFAULT_PROJECT_NAME = 'Untitled Project';
  function projectNameFromFile(fileName: string): string {
    return fileName.replace(/^.*[\\/]/, '').replace(/\.gha$/i, '').trim();
  }
  function nameProjectAfterFile(fileName: string, onlyIfUntitled = false): void {
    const name = projectNameFromFile(fileName);
    const current = get(project).name;
    if (!name || name === current || (onlyIfUntitled && current && current !== DEFAULT_PROJECT_NAME)) return;
    project.setProjectName(name);
    // Naming the project after its file is not an edit: fold it into the
    // current undo step, and into the earlier ones, or undoing would rename
    // it back.
    amendLastHistoryStep();
    history.renameSteps(name);
  }

  /** Save to the project's file (Save As when it has none). Resolves true
   *  only when the project was written. */
  async function saveComposition(): Promise<boolean> {
    await (await import('./lib/stores/settings')).flushSettings();
    if (saveInFlight) {
      console.log('[Save] suppressed — save already in flight');
      return false;
    }
    saveInFlight = true;
    fileMenuOpen = false;
    try {
      const jsonStr = await exportForSave();

      // Electron path: re-save to the previously-chosen filesystem path,
      // re-materializing any new blob assets to the same project dir.
      if (isDesktopApp && currentProjectPath) {
        const api = getRawElectronApi();
        if (api?.invoke) {
          try {
            const sep = currentProjectPath.includes('\\') ? '\\' : '/';
            const projectDir = currentProjectPath.substring(0, currentProjectPath.lastIndexOf(sep) + 1);
            const portableJson = await materializeAssetsInProject(jsonStr, projectDir);
            const result = await api.invoke('save_project_file', { path: currentProjectPath, content: portableJson });
            // A path the app only remembers (a recovered autosave from an
            // older version) was never chosen in a dialog: ask where to save.
            if (result?.code === 'path-not-allowed') {
              return await saveCompositionAsInner();
            }
            if (!result?.success) {
              alert(`Save failed: ${result?.error || 'unknown error'}`);
              return false;
            }
            console.log('Project saved successfully:', currentProjectPath);
            // Bump to top of Recent Files and re-record with its path,
            // so clicking the entry later loads directly without the
            // file picker. Without this an in-place Electron save never
            // refreshes the recent-files entry.
            recentFiles.add(currentProjectPath.split(sep).pop() || 'project.gha', currentProjectPath);
            markAsSaved(takeSaveBaseline());
            clearAutosave();
            return true;
          } catch (err: any) {
            // Don't fall through to Save As here — that pops a second dialog
            // for what was meant to be an in-place save and confused users
            // into a save loop. Surface the error instead.
            console.error('[Save] Electron save failed:', err);
            alert(`Save failed: ${err?.message || err}`);
            return false;
          }
        }
      }

      // If we have a file handle, save directly to it
      if (currentFileHandle) {
        try {
          const writable = await currentFileHandle.createWritable();
          await writable.write(jsonStr);
          await writable.close();
          console.log('Project saved successfully');
          // currentProjectPath is non-null when this save originated
          // from a file we opened by absolute path (Electron picker /
          // recent-file click). Forwarding it makes the recent-files
          // entry directly loadable next time. Browser File System
          // Access handles don't expose a disk path → currentProjectPath
          // stays null in that case, which is the expected web behaviour.
          recentFiles.add(currentFileHandle.name, currentProjectPath);
          markAsSaved(takeSaveBaseline());
          clearAutosave();
          return true;
        } catch (err: any) {
          console.warn('Failed to save to existing file, showing save dialog:', err);
        }
      }

      // No known target — trigger Save As. saveCompositionAs has its own
      // mutex check that becomes a no-op while saveInFlight is still true,
      // so we call its inner implementation directly to avoid the guard
      // bouncing this through.
      return await saveCompositionAsInner();
    } finally {
      saveInFlight = false;
    }
  }

  // Save As — public entry point that takes the mutex.
  async function saveCompositionAs(): Promise<boolean> {
    if (saveInFlight) {
      console.log('[Save] Save As suppressed — save already in flight');
      return false;
    }
    saveInFlight = true;
    fileMenuOpen = false;
    try {
      return await saveCompositionAsInner();
    } finally {
      saveInFlight = false;
    }
  }

  // The actual Save As work. Always shows a file picker. Caller owns the
  // mutex — split out so saveComposition can re-use it without lock thrash.
  async function saveCompositionAsInner(): Promise<boolean> {
    await (await import('./lib/stores/settings')).flushSettings();
    let jsonStr = await exportForSave();
    const suggestedName = `${$project.name.replace(/[^a-z0-9]/gi, '_')}_${new Date().toISOString().split('T')[0]}.gha`;

    // In Electron: use the native save dialog so we get a real filesystem
    // path, then materialize any blob: URLs into sibling files alongside the
    // .gha so the project is portable. Without this step, every video the
    // user dragged in saves as a session-only blob URL that can't be reopened
    // on another machine (or even the same machine after restart).
    if (isDesktopApp) {
      const api = getRawElectronApi();
      if (api?.invoke) {
        try {
          const dialogResult = await api.invoke('save_project_dialog', {
            defaultPath: suggestedName,
            title: 'Save Project As',
          });
          if (dialogResult?.canceled || !dialogResult?.filePath) return false;
          const filePath: string = dialogResult.filePath;
          nameProjectAfterFile(filePath);
          jsonStr = await exportForSave();
          // Derive project dir from the chosen file path
          const sep = filePath.includes('\\') ? '\\' : '/';
          const projectDir = filePath.substring(0, filePath.lastIndexOf(sep) + 1);
          const portableJson = await materializeAssetsInProject(jsonStr, projectDir);
          const writeResult = await api.invoke('save_project_file', { path: filePath, content: portableJson });
          if (!writeResult?.success) {
            alert(`Save failed: ${writeResult?.error || 'unknown error'}`);
            return false;
          }
          currentProjectPath = filePath;
          console.log('Project saved successfully (Electron native):', filePath);
          // Store the absolute path so clicking this entry in Recent
          // Files loads it directly instead of re-prompting the picker.
          recentFiles.add(filePath.split(sep).pop() || 'project.gha', filePath);
          markAsSaved(takeSaveBaseline());
          clearAutosave();
          return true;
        } catch (err: any) {
          // In Electron, do NOT fall through to the browser File System
          // Access API — that pops a second native picker on top of the
          // failed one and explains the "two dialogs in a row" bug. Surface
          // the error and let the user retry.
          console.error('[Save As] Electron save failed:', err);
          alert(`Save failed: ${err?.message || err}`);
          return false;
        }
      }
    }

    // Try to use the File System Access API for native save dialog
    if ('showSaveFilePicker' in window) {
      try {
        const handle = await (window as any).showSaveFilePicker({
          suggestedName,
          types: [
            {
              description: 'Ghost Arcade Project',
              accept: { 'application/json': ['.gha'] },
            },
          ],
        });
        nameProjectAfterFile(handle.name);
        jsonStr = await exportForSave();
        const writable = await handle.createWritable();
        await writable.write(jsonStr);
        await writable.close();
        currentFileHandle = handle; // Remember for future saves
        console.log('Project saved successfully');
        recentFiles.add(handle.name, null);
        markAsSaved(takeSaveBaseline());
        clearAutosave();
        return true;
      } catch (err: any) {
        // User cancelled or API not supported
        if (err.name !== 'AbortError') {
          console.warn('File System Access API failed, falling back to download:', err);
        } else {
          // User cancelled, don't fall back
          return false;
        }
      }
    }

    // Fallback to download method
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = suggestedName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    markAsSaved(takeSaveBaseline());
    clearAutosave();
    return true;
  }

  async function loadComposition() {
    fileMenuOpen = false;
    if (!(await confirmLeaveProject())) return;
    fileInput?.click();
  }

  function handleFileLoad(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    // Resolve the absolute disk path BEFORE the import runs so we can
    // pass it as projectDir. Without this, sibling-file references in
    // the .gha (the relative `./video.mp4` paths that
    // materializeBlobsInProject wrote at save-time) can't be resolved
    // and every media layer comes back with a dead `./filename` src
    // — looking like the saved-then-reopened project lost everything.
    //
    // Electron 32+ removed the non-standard `File.path` extension;
    // `webUtils.getPathForFile` is the official replacement. Returns
    // null in the web build or when the file came from a remote drop.
    const electronPath: string | null = getRawElectronApi()?.getPathForFile?.(file) || null;
    let projectDir: string | undefined;
    if (electronPath) {
      const sep = electronPath.includes('\\') ? '\\' : '/';
      projectDir = electronPath.substring(0, electronPath.lastIndexOf(sep) + 1);
    }

    // On the desktop, open by path: the main process finds the project's
    // media where it is now before the project loads.
    if (electronPath && isDesktopApp && /\.zip$/i.test(electronPath)) {
      input.value = '';
      void openProjectPackage(electronPath);
      return;
    }
    if (electronPath && isDesktopApp) {
      input.value = '';
      openProjectAtPath(electronPath, file.name)
        .then((ok) => { if (!ok) alert('Failed to load project. The file may be corrupted or invalid.'); })
        .catch((err) => alert(`Failed to load project: ${err?.message || err}`));
      return;
    }

    const reader = new FileReader();
    reader.onload = (e) => {
      const content = e.target?.result as string;
      if (content) {
        const data = readProjectFileData(content);
        // Clear stale performer / session / runtime caches before loading so
        // older project files can't carry legacy clip bindings into the new
        // build (only once the file is known to be a project).
        if (data) clearProjectRuntimeCaches();
        const success = !!data && project.importProject(data, projectDir);
        if (success) {
          console.log('Project loaded successfully', projectDir ? `(projectDir=${projectDir})` : '(no projectDir)');
          currentFileHandle = null; // Clear file handle since we loaded via file input
          // Track the loaded path so Save (Ctrl+S) overwrites the same .gha
          // file instead of triggering a Save As dialog.
          currentProjectPath = electronPath;
          nameProjectAfterFile(file.name, true);
          recentFiles.add(file.name, electronPath);
          markAsSaved();
        } else {
          alert('Failed to load project. The file may be corrupted or invalid.');
        }
      }
    };
    reader.onerror = () => {
      alert('Failed to read the file.');
    };
    reader.readAsText(file);

    // Reset input so the same file can be loaded again
    input.value = '';
  }

  // Styled modal for the "New" file action — replaces the native confirm()
  // dialog so the prompt matches the rest of the in-app modals (close,
  // recovery) and shows below the menubar instead of as an OS-level alert.
  let showNewProjectModal = false;
  function newComposition() {
    fileMenuOpen = false;
    showNewProjectModal = true;
  }
  function newProjectConfirm() {
    showNewProjectModal = false;
    startFreshProject('Untitled Project');
  }
  /** Clear everything a project owns, as File → New does. Templates call
   *  this before building their own deck. */
  function startFreshProject(name: string) {
    project.newProject(name);
    // Everything else the project owns goes back to a new project's state:
    // clips, media, modulation, keyframes, macros (whose destinations would
    // otherwise write to layers that no longer exist), snapshots, control
    // bindings, the sequencer, GeoDeck, audio calibration, Stage Designer
    // surfaces, the Stage 3D and Map Sim scenes, the show timeline and the
    // cue list (a schedule left armed would fire cues into the empty
    // project). The same list opening an older file uses, so the two cannot
    // drift apart. Machine wiring (OSC and DMX listeners, the Ableton
    // connection, the audio input) stays as it is.
    resetProjectOwnedStores();
    // The media tray's pre-rolled videos belong to the project that was open.
    releaseNativeLibraryPrerolls();
    // Output settings are global rather than per-project, so without this a
    // new project inherits the last one's screens (the project saves
    // outputSlices and restores them, but a new project has none to overwrite
    // them with) along with any latched dome, warp or blackout.
    //
    // A saved default setup takes priority: a permanent install's rig belongs
    // to the room, not to whichever project happened to be open, and should
    // not have to be rebuilt every time someone starts fresh.
    settings.resetOutputStageForNewProject(screenSetups.defaultSnapshot());
    currentFileHandle = null; // Clear file handle for new project
    // Also clear the Electron path so Save doesn't accidentally overwrite
    // the previously-loaded .gha with a fresh empty project.
    currentProjectPath = null;
    // A fresh history whose first step is the empty project, so the first
    // edit can be undone (clearing it left nothing to undo back to).
    resetHistoryToCurrent();
    markAsSaved();
    clearAutosave();
  }
  function newProjectCancel() {
    showNewProjectModal = false;
  }

  // =========================================================================
  // OPEN RECENT FILE
  // =========================================================================
  /** A project file's content, parsed, or null when it is not a project. */
  function readProjectFileData(content: string): unknown | null {
    try {
      const data = JSON.parse(content);
      return isProjectFileData(data) ? data : null;
    } catch {
      return null;
    }
  }

  /** Runtime caches an opened project must not inherit from the last one. */
  function clearProjectRuntimeCaches() {
    try { synthVisionStore.reset(); } catch {}
    try { sessionClipCache.clear(); } catch {}
    try { isfShaderCache.clear(); } catch {}
    try { modulationStore.clearAll(); } catch {}
    try { releaseNativeLibraryPrerolls(); } catch {}
  }

  /** Open a .gha from disk by path (Electron). Throws when it cannot be
   *  read; resolves false when it is not a valid project. Shared by Open
   *  Recent and the show-mode startup. */
  async function openProjectAtPath(path: string, name = path.split(/[\\/]/).pop() || path): Promise<boolean> {
    const { invoke } = await import('$lib/bridge');
    const result = await invoke<{ content: string; dir: string; media?: { moved?: string[]; missing?: string[] } | null }>('read_project_file', { path });
    // Checked before anything is cleared: a file that is not a project
    // leaves the open one exactly as it was.
    const data = readProjectFileData(result.content);
    if (!data) return false;
    clearProjectRuntimeCaches();
    const success = project.importProject(data, result.dir);
    if (success) {
      console.log('Project loaded:', path);
      currentFileHandle = null;
      // Track the loaded path so Save updates this file in place.
      currentProjectPath = path;
      nameProjectAfterFile(path, true);
      recentFiles.add(name, path); // Bump to top
      markAsSaved();
      reportOpenedMedia(result.media);
    }
    return success;
  }

  /** Open the outputs fullscreen unless they already are (show mode and
   *  scheduled starts). */
  async function ensureOutputsFullscreen(): Promise<void> {
    if (outputIsOpen && outputMode === 'fullscreen') return;
    await toggleFullscreen();
  }

  async function openRecentFile(entry: { name: string; path: string | null; timestamp: number }) {
    fileMenuOpen = false;
    if (!(await confirmLeaveProject())) return;

    // Electron: read the file directly from disk via IPC
    if (isDesktopApp && entry.path) {
      try {
        const success = await openProjectAtPath(entry.path, entry.name);
        if (success) {
          return;
        }
        alert('Failed to load project. The file may be corrupted or invalid.');
      } catch (err: any) {
        const missing = /not found|ENOENT/i.test(err?.message || '');
        if (missing) {
          if (confirm(`"${entry.name}" could not be found.\n\nRemove it from recent files?`)) {
            recentFiles.remove(entry);
          }
        } else {
          alert(`Failed to open recent file: ${err?.message || err}`);
        }
      }
      return;
    }

    // Web / no path: fall back to the file picker (already asked above).
    fileInput?.click();
  }

  // =========================================================================
  // EXPORT PRESETS TO FILE
  // =========================================================================
  async function exportPresetsToFile() {
    fileMenuOpen = false;
    const proj = get(project);
    const count = (proj.stagePresets?.length || 0) + (proj.svKeyboardPresets?.length || 0);
    if (count === 0) {
      alert('This project has no presets to export.');
      return;
    }

    const jsonStr = project.exportPresetsJSON();
    const suggestedName = `${proj.name.replace(/[^a-z0-9]/gi, '_')}_presets_${new Date().toISOString().split('T')[0]}.json`;

    // Prefer File System Access API for native save dialog
    if ('showSaveFilePicker' in window) {
      try {
        const handle = await (window as any).showSaveFilePicker({
          suggestedName,
          types: [{ description: 'Ghost Arcade Presets', accept: { 'application/json': ['.json'] } }],
        });
        const writable = await handle.createWritable();
        await writable.write(jsonStr);
        await writable.close();
        return;
      } catch (err: any) {
        if (err.name === 'AbortError') return;
        console.warn('File System Access API failed, falling back to download:', err);
      }
    }

    // Fallback to browser download
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = suggestedName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // =========================================================================
  // IMPORT PRESETS FROM FILE
  // =========================================================================
  function importPresetsFromFile() {
    fileMenuOpen = false;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.gha,.shrnk,.json';
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const data = JSON.parse(reader.result as string);
          const presets = project.importPresetsFromFile(data);
          if (!presets) {
            alert('No presets found in this file.');
            return;
          }
          const count = presets.stagePresets.length + presets.svKeyboardPresets.length;
          if (count === 0) {
            alert('No presets found in this file.');
            return;
          }
          if (confirm(`Import ${presets.stagePresets.length} stage preset(s) and ${presets.svKeyboardPresets.length} keyboard preset(s) into this project?`)) {
            project.mergeImportedPresets(presets);
          }
        } catch {
          alert('Failed to read presets from file.');
        }
      };
      reader.readAsText(file);
    };
    input.click();
  }

  // =========================================================================
  // UNDO / REDO
  // =========================================================================
  // Initialize history with first project state
  let historyInitialized = false;
  $: if ($project && !historyInitialized) {
    resetHistoryToCurrent();
    historyInitialized = true;
  }

  // Keyframe timelines and the output stage (Screens, Master Warp) live in
  // their own stores rather than inside Project, so every step captures them
  // alongside it; this is the only place that can see all three. Each store
  // replaces its value on every edit rather than mutating it, so holding the
  // three references is a complete, cheap capture.
  // The show timeline's arrangement rides along the same way (its edits were
  // outside undo before).
  type CapturedHistoryState = { project: Project; keyframes: unknown; output: ReturnType<typeof settings.captureOutputHistory>; show: unknown };
  function captureHistoryState(): CapturedHistoryState {
    return { project: get(project), keyframes: keyframeTimeline.exportAll(), output: settings.captureOutputHistory(), show: showTimeline.exportArrangement() };
  }
  function commitHistoryState(captured: unknown) {
    const state = captured as CapturedHistoryState;
    history.record(state.project, state.keyframes, state.output, state.show);
  }

  // Record a snapshot — call this AFTER discrete user actions (warp end, layer
  // add/delete, keyframe edits, screen and mask edits, etc.). Nothing records
  // on a store subscription, so live automation never lands in the history.
  function recordHistory() {
    commitHistoryState(captureHistoryState());
  }

  /** Start the undo history over at the project as it is now: after a
   *  project is opened, recovered or created, undo must not reach back into
   *  the project that was open before. */
  function resetHistoryToCurrent() {
    cancelPendingHistorySnapshot();
    const state = captureHistoryState();
    history.init(state.project, state.keyframes, state.output, state.show);
  }

  /** Restore a snapshot into every store it spans. */
  function applyHistorySnapshot(snapshot: HistorySnapshot) {
    // beginHistoryRestore() first: the project's own subscribers (live record,
    // Follow edits) must see the restore as a restore, not as a person's edit,
    // and importAll() must not record the state it is restoring as a fresh
    // undo entry (which would poison the redo stack).
    beginHistoryRestore();
    try {
      project.set(snapshot.project);
      // The multi-selection may still name a layer the step removed.
      project.setSelectedLayerIds(get(selectedLayerIds));
      keyframeTimeline.importAll(Array.isArray(snapshot.keyframes) ? snapshot.keyframes as any : []);
      // Only what this step changed goes back into the output stage.
      const outputPatch = outputHistoryPatch(snapshot.output, snapshot.leavingOutput);
      if (outputPatch) {
        settings.applyOutputStage(outputPatch);
        // An undone screen or mask may have been the selected one.
        const slices = get(settings).output.slices ?? [];
        const screenId = get(selectedScreenId);
        const screen = slices.find((s) => s.id === screenId);
        if (screenId && !screen) selectedScreenId.set(null);
        const maskId = get(selectedScreenMaskId);
        if (maskId && !screen?.masks?.some((m) => m.id === maskId)) {
          selectedScreenMaskId.set(null);
          screenMaskPlacing.set(false);
        }
      }
      // Only a step that changed the show puts its arrangement back; the
      // transport keeps running either way.
      const show = showHistoryRestore(snapshot.show, snapshot.leavingShow, snapshot.showChanged);
      if (show !== undefined) showTimeline.restoreArrangement(show);
    } finally {
      endHistoryRestore();
    }
  }

  function handleUndo() {
    // The Studio keeps its own undo. Rolling the project back under it would
    // leave the editor and the output showing different scenes.
    if (showInteractiveStudio) return;
    fileMenuOpen = false;
    // Commit any debounced-but-not-yet-recorded slider or keyframe edit first,
    // so it becomes its own undo step instead of being silently lost or merged
    // into whatever the undo below jumps back to.
    flushPendingHistorySnapshot();
    history.suppress();
    const previousState = history.undo(get(project));
    if (previousState) {
      applyHistorySnapshot(previousState);
      // Live changes the undo kept go into the step it went back to when
      // the next edit begins.
      noteLiveChange();
    }
    history.unsuppress();
  }

  function handleRedo() {
    if (showInteractiveStudio) return;
    fileMenuOpen = false;
    flushPendingHistorySnapshot();
    history.suppress();
    const nextState = history.redo(get(project));
    if (nextState) {
      applyHistorySnapshot(nextState);
      noteLiveChange();
    }
    history.unsuppress();
  }

  // Close file menu when clicking outside
  function handleClickOutside(e: MouseEvent) {
    const target = e.target as HTMLElement;
    if (!target.closest('.file-menu-container')) {
      fileMenuOpen = false;
    }
  }

  // Shape drag state for lines layers
  let isDraggingShape = false;
  let dragStartPos: Point2D | null = null;
  let dragStartShapePos: Point2D | null = null;
  let draggedElementId: string | null = null;

  /**
   * Calculate the centroid of a polygon (array of vertices)
   */
  function getPolygonCentroid(vertices: Point2D[]): Point2D {
    if (vertices.length === 0) return { x: 0.5, y: 0.5 };
    let cx = 0, cy = 0;
    for (const v of vertices) {
      cx += v.x;
      cy += v.y;
    }
    return { x: cx / vertices.length, y: cy / vertices.length };
  }

  function handleShapeClick(e: MouseEvent) {
    if (!$selectedLinesLayer?.linesContent) return;

    const { x: clickX, y: clickY } = mouseToCanvasCoords(e);

    // Top-most visible, unlocked line under the pointer, tested where the
    // line is drawn (its move/rotate/scale applied). Open lines hit only on
    // the stroke; closed shapes also inside.
    const element = hitTestLineElements($selectedLinesLayer.linesContent.elements, { x: clickX, y: clickY });
    if (element) {
      // Reset warp mode when selecting a different element
      if ($selectedLinesLayer.linesContent?.selectedElementId !== element.id) {
        warpModeEnabled = false;
      }
      project.selectElement($selectedLinesLayer.id, element.id);
      isDraggingShape = true;
      dragStartPos = { x: clickX, y: clickY };
      dragStartShapePos = getPolygonCentroid(lineElementCanvasPoints(element));
      draggedElementId = element.id;
      return;
    }

    // Clicked on empty space - deselect and exit warp mode
    warpModeEnabled = false;
    project.selectElement($selectedLinesLayer.id, null);
  }

  // Store original vertices when starting drag of custom vertex shape
  let dragStartCustomVertices: Point2D[] | null = null;

  function handleShapeDrag(e: MouseEvent) {
    if (!isDraggingShape || !dragStartPos || !dragStartShapePos || !draggedElementId) return;
    if (!$selectedLinesLayer) return;

    const { x: currentX, y: currentY } = mouseToCanvasCoords(e);

    const dx = currentX - dragStartPos.x;
    const dy = currentY - dragStartPos.y;

    // Find the element being dragged
    const element = $selectedLinesLayer.linesContent?.elements.find(
      el => el.id === draggedElementId
    );
    if (!element || element.locked) return;

    // Store original points on first drag move
    if (!dragStartCustomVertices) {
      dragStartCustomVertices = element.shape.points.map(v => ({ ...v }));
    }

    // Move all points by the drag delta, measured on the canvas and mapped
    // back through the line's own move/rotate/scale.
    const newPoints = dragStartCustomVertices.map(v => {
      const onCanvas = lineElementToCanvas(v, element);
      return canvasToLineElement({ x: onCanvas.x + dx, y: onCanvas.y + dy }, element);
    });

    project.updateElementShape($selectedLinesLayer.id, draggedElementId, {
      points: newPoints
    } as any);
  }

  function handleShapeDragEnd(_e: MouseEvent) {
    if (isDraggingShape) recordDiscreteAction();
    isDraggingShape = false;
    dragStartPos = null;
    dragStartShapePos = null;
    draggedElementId = null;
    dragStartCustomVertices = null;
  }

  // ============================================================================
  // COORDINATE HELPERS — convert mouse events to normalized canvas 0-1 coords
  // ============================================================================

  /** Convert a mouse event to normalized 0-1 canvas coordinates, accounting for
   *  letterbox offset, pan, and zoom. Matches the hit-test coordinate system. */
  function mouseToCanvasCoords(e: MouseEvent): { x: number, y: number } {
    const rect = viewportEl.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;
    // Undo pan and zoom
    const contentX = (mouseX - viewportPanX) / viewportZoom;
    const contentY = (mouseY - viewportPanY) / viewportZoom;
    // Normalize relative to the canvas area (subtract letterbox offset)
    return {
      x: (contentX - canvasOffsetX) / canvasWidth,
      y: 1 - ((contentY - canvasOffsetY) / canvasHeight)
    };
  }

  /** Convert normalized 0-1 canvas coords to SVG pixel coords within the overlay */
  function canvasToSvgX(nx: number): number { return canvasOffsetX + nx * canvasWidth; }
  function canvasToSvgY(ny: number): number { return canvasOffsetY + (1 - ny) * canvasHeight; }

  // Mask points are positions on the layer (layer UV, y up), where both
  // renderers cut them; the overlay draws and places them through the
  // layer's corners so a mask stays on its layer, however small or warped.
  function maskToCanvas(p: Point2D): Point2D {
    const layer = $selectedLayer;
    return layer?.corners ? quadPoint(layer.corners, p.x, p.y, layerUsesPerspective(layer)) : p;
  }
  function canvasToMask(p: Point2D): Point2D {
    const layer = $selectedLayer;
    if (!layer?.corners) return p;
    return quadInverse(layer.corners, p, undefined, layerUsesPerspective(layer)) ?? p;
  }
  function maskSvgX(p: Point2D): number { return canvasToSvgX(maskToCanvas(p).x); }
  function maskSvgY(p: Point2D): number { return canvasToSvgY(maskToCanvas(p).y); }
  /** A mask point dragged by the pointer's travel (canvas units), moved where it is drawn. */
  function maskDragTo(start: Point2D, travel: Point2D): Point2D {
    const layer = $selectedLayer;
    if (!layer?.corners) return dragCanvasPoint(start, travel);
    return dragQuadPoint(layer.corners, start, travel, layerUsesPerspective(layer)) ?? start;
  }

  // Distance from point to a line segment, plus the t-parameter of the
  // closest point along the segment. Used by the mask add-point mode to
  // pick the edge under the cursor + interpolate the insertion point.
  function distToMaskSegment(p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): { dist: number; t: number } {
    const dx = b.x - a.x, dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    if (len2 === 0) return { dist: Math.hypot(p.x - a.x, p.y - a.y), t: 0 };
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
    return { dist: Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)), t };
  }

  // Find the closest edge across all closed mask shapes to the given SVG
  // pixel position. Returns { shapeIdx, edgeIdx, t, insertNorm } or null
  // if no edge is within MASK_EDGE_HIT_THRESHOLD. insertNorm is the
  // normalized 0..1 UV coordinate where a new anchor would land if
  // inserted on that edge.
  function findClosestMaskEdge(px: number, py: number): {
    shapeIdx: number; edgeIdx: number; t: number; insertNorm: Point2D
  } | null {
    if (!$selectedLayer?.mask?.shapes) return null;
    let best: { shapeIdx: number; edgeIdx: number; t: number; dist: number; aN: Point2D; bN: Point2D } | null = null;
    for (let si = 0; si < $selectedLayer.mask.shapes.length; si++) {
      const shape = $selectedLayer.mask.shapes[si];
      if (!shape.closed || shape.points.length < 3) continue;
      for (let i = 0; i < shape.points.length; i++) {
        const a = shape.points[i];
        const b = shape.points[(i + 1) % shape.points.length];
        const aPx = { x: maskSvgX(a), y: maskSvgY(a) };
        const bPx = { x: maskSvgX(b), y: maskSvgY(b) };
        const r = distToMaskSegment({ x: px, y: py }, aPx, bPx);
        if (!best || r.dist < best.dist) {
          best = { shapeIdx: si, edgeIdx: i, t: r.t, dist: r.dist, aN: a, bN: b };
        }
      }
    }
    if (!best || best.dist > MASK_EDGE_HIT_THRESHOLD) return null;
    return {
      shapeIdx: best.shapeIdx,
      edgeIdx: best.edgeIdx,
      t: best.t,
      insertNorm: {
        x: best.aN.x + best.t * (best.bN.x - best.aN.x),
        y: best.aN.y + best.t * (best.bN.y - best.aN.y),
      },
    };
  }

  // ============================================================================
  // GENERATIVE DRAWING HANDLERS (for freehand and point-click lines)
  // ============================================================================

  function handleLinesDrawingStart(e: MouseEvent) {
    if (!$selectedLinesLayer || linesDrawingMode === 'none') return;

    let { x, y } = mouseToCanvasCoords(e);

    // Shift+click: constrain to 45-degree angles from last point
    if (e.shiftKey && linesDrawingPoints.length > 0) {
      const lastPt = linesDrawingPoints[linesDrawingPoints.length - 1];
      const dx = x - lastPt.x;
      const dy = y - lastPt.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const angle = Math.atan2(dy, dx);
      // Snap to nearest 45° (π/4) increment
      const snappedAngle = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
      x = lastPt.x + dist * Math.cos(snappedAngle);
      y = lastPt.y + dist * Math.sin(snappedAngle);
    }

    linesRedoPoints = [];
    if (linesDrawingMode === 'freehand') {
      isLinesDrawing = true;
      linesDrawingPoints = [{ x, y }];
    } else if (linesDrawingMode === 'pointClick') {
      if (!isLinesDrawing) {
        isLinesDrawing = true;
        linesDrawingPoints = [{ x, y }];
      } else {
        linesDrawingPoints = [...linesDrawingPoints, { x, y }];
      }
    }
  }

  function handleLinesDrawingMove(e: MouseEvent) {
    if (!isLinesDrawing || linesDrawingMode !== 'freehand') return;

    let { x, y } = mouseToCanvasCoords(e);

    // Shift: constrain freehand to straight line from the start point
    if (e.shiftKey && linesDrawingPoints.length > 0) {
      const startPt = linesDrawingPoints[0];
      const dx = x - startPt.x;
      const dy = y - startPt.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const angle = Math.atan2(dy, dx);
      const snappedAngle = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
      x = startPt.x + dist * Math.cos(snappedAngle);
      y = startPt.y + dist * Math.sin(snappedAngle);
    }

    // Only add if moved enough distance
    const lastPt = linesDrawingPoints[linesDrawingPoints.length - 1];
    const dist = Math.sqrt((x - lastPt.x) ** 2 + (y - lastPt.y) ** 2);
    if (dist > 0.005) {
      linesDrawingPoints = [...linesDrawingPoints, { x, y }];
    }
  }

  function handleLinesDrawingEnd(_e: MouseEvent) {
    if (linesDrawingMode === 'freehand' && isLinesDrawing) {
      finishLinesDrawing();
    }
    // pointClick waits for double-click or right-click
  }

  function handleLinesDrawingDoubleClick(_e: MouseEvent) {
    if (linesDrawingMode === 'pointClick' && isLinesDrawing) {
      // Both clicks of the double-click also landed as points; keep one.
      linesDrawingPoints = trimDuplicateTailPoints(linesDrawingPoints, 0.003);
      finishLinesDrawing();
    }
  }

  function handleLinesDrawingRightClick(e: MouseEvent) {
    if (linesDrawingMode === 'pointClick' && isLinesDrawing) {
      e.preventDefault();
      finishLinesDrawing();
    }
  }

  /** Undo / redo while a point-click line is being drawn: one point at a
   *  time. False when there is nothing to step, so the project's own
   *  undo / redo runs instead. */
  function stepLinesDrawing(direction: 'undo' | 'redo'): boolean {
    if (linesDrawingMode !== 'pointClick') return false;
    if (direction === 'undo') {
      if (!isLinesDrawing || linesDrawingPoints.length === 0) return false;
      linesRedoPoints = [...linesRedoPoints, linesDrawingPoints[linesDrawingPoints.length - 1]];
      linesDrawingPoints = linesDrawingPoints.slice(0, -1);
      if (linesDrawingPoints.length === 0) isLinesDrawing = false;
      return true;
    }
    if (linesRedoPoints.length === 0) return false;
    linesDrawingPoints = [...linesDrawingPoints, linesRedoPoints[linesRedoPoints.length - 1]];
    linesRedoPoints = linesRedoPoints.slice(0, -1);
    isLinesDrawing = true;
    return true;
  }

  /** Leave line drawing (Esc / Cancel) and put the Lines toolbox on Select. */
  function exitLinesDrawingMode() {
    linesDrawingMode = 'none';
    isLinesDrawing = false;
    linesDrawingPoints = [];
    linesRedoPoints = [];
    linesStore.setToolMode('select');
    window.dispatchEvent(new CustomEvent('lines-mode-change', { detail: { mode: 'select' } }));
  }

  function finishLinesDrawing() {
    if (!$selectedLinesLayer || linesDrawingPoints.length < 2) {
      isLinesDrawing = false;
      linesDrawingPoints = [];
      return;
    }

    // Create the line shape (with the Draw tab's smoothing / corner /
    // closed settings) and add it to the layer
    if (linesDrawingMode === 'freehand' || linesDrawingMode === 'pointClick') {
      const shape = createDrawnLineShape(linesDrawingMode, linesDrawingPoints, get(linesStore).newLine);
      project.addLineElement($selectedLinesLayer.id, shape);
    }

    isLinesDrawing = false;
    linesDrawingPoints = [];
    linesRedoPoints = [];
    recordDiscreteAction();
    // Mode stays active — user can immediately draw the next line
  }

  // ============================================================================
  // MASK POINT INTERACTION HANDLERS
  //
  // The mask is a UNION of one-or-more bezier sub-polygons. The pen tool
  // mirrors CustomShapeHandles.svelte's Illustrator-style UX:
  //   - mousedown on empty canvas -> start a `maskPenDraft` (deferred anchor)
  //   - drag past MASK_DRAG_BEND_THRESHOLD -> flip draft to "curve" mode and
  //     show preview handles
  //   - mouseup -> commit anchor (sharp or smooth) to the current open shape
  //   - right-click or double-click empty canvas -> close the open shape
  //   - right-click an anchor -> delete it
  //   - drag an anchor or one of its handles -> live-update via the store
  // ============================================================================

  /** True if the layer's mask currently has an open sub-polygon. */
  function hasOpenMaskShape(layer: Layer | null | undefined): boolean {
    return !!layer?.mask?.shapes?.some((s) => !s.closed && s.points.length > 0);
  }

  /** Mousedown on the mask overlay (empty canvas — anchor / handle clicks are
   *  caught by their own mousedown handlers and stopPropagation). */
  function handleMaskMouseDown(e: MouseEvent) {
    if (e.button !== 0) return;
    if (!$selectedLayer?.mask?.enabled) return;
    e.stopPropagation();
    e.preventDefault();
    // Ignore clicks that originate on anchor / handle dots
    const target = e.target as Element | null;
    if (target && target.closest('.mask-anchor, .mask-handle, .mask-pen-toolbar')) return;

    // Add mode: detect edge under cursor and insert a knot there instead
    // of treating the click as a new draw-mode anchor. Add only operates
    // on closed shapes; empty-canvas clicks while in add mode and not over
    // any edge are intentionally a no-op so the user doesn't accidentally
    // start a new shape.
    const penMode = activeMaskPenMode();
    if (penMode === 'add') {
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      // The overlay is inside the zoomed view: back to its own pixels.
      const svgX = (e.clientX - rect.left) / viewportZoom;
      const svgY = (e.clientY - rect.top) / viewportZoom;
      const hit = findClosestMaskEdge(svgX, svgY);
      if (hit) {
        project.insertMaskPoint($selectedLayer.id, hit.shapeIdx, hit.edgeIdx, hit.insertNorm);
        recordDiscreteAction();
      }
      return;
    }
    // Remove mode: empty-canvas clicks are no-op; user must click an
    // anchor (handled by handleMaskAnchorMouseDown which checks the mode).
    if (penMode === 'remove') return;

    const norm = canvasToMask(mouseToCanvasCoords(e));
    const clampedAnchor: Point2D = {
      x: Math.max(0, Math.min(1, norm.x)),
      y: Math.max(0, Math.min(1, norm.y)),
    };
    // Convert anchor back to SVG-pixel space for the live preview overlay so
    // drag-distance math is in pixels (consistent with the threshold).
    const anchorPx = { x: maskSvgX(clampedAnchor), y: maskSvgY(clampedAnchor) };
    maskPenDraft = {
      anchor: clampedAnchor,
      anchorPx,
      dragPx: { ...anchorPx },
      isCurve: false,
    };
    window.addEventListener('mousemove', handleMaskPenMove);
    window.addEventListener('mouseup', handleMaskPenUp);
  }

  function handleMaskPenMove(e: MouseEvent) {
    if (!maskPenDraft) return;
    // Track the cursor in normalized-canvas space, then convert to SVG-pixel
    // space for the preview and drag-distance calculation.
    const norm = canvasToMask(mouseToCanvasCoords(e));
    const clamped: Point2D = {
      x: Math.max(0, Math.min(1, norm.x)),
      y: Math.max(0, Math.min(1, norm.y)),
    };
    const dragPx = { x: maskSvgX(clamped), y: maskSvgY(clamped) };
    maskPenDraft.dragPx = dragPx;
    const dist = Math.hypot(dragPx.x - maskPenDraft.anchorPx.x, dragPx.y - maskPenDraft.anchorPx.y);
    maskPenDraft.isCurve = dist > MASK_DRAG_BEND_THRESHOLD;
    // Reassign to trigger reactivity for the preview overlay
    maskPenDraft = maskPenDraft;
  }

  function handleMaskPenUp(e: MouseEvent) {
    window.removeEventListener('mousemove', handleMaskPenMove);
    window.removeEventListener('mouseup', handleMaskPenUp);
    if (!maskPenDraft || !$selectedLayer) {
      maskPenDraft = null;
      return;
    }
    const draft = maskPenDraft;
    maskPenDraft = null;
    const layerId = $selectedLayer.id;

    // Commit the anchor — the store routes it to the last unclosed shape, or
    // starts a new shape if none is open.
    const anchorPoint: BezierPoint = { x: draft.anchor.x, y: draft.anchor.y };
    project.addMaskPoint(layerId, anchorPoint);

    if (draft.isCurve) {
      // Compute cpOut in normalized space from the final mouse position.
      const finalNorm = canvasToMask(mouseToCanvasCoords(e));
      const cpOutNorm: Point2D = {
        x: Math.max(-2, Math.min(3, finalNorm.x)),
        y: Math.max(-2, Math.min(3, finalNorm.y)),
      };
      const cpInNorm: Point2D = {
        x: 2 * draft.anchor.x - cpOutNorm.x,
        y: 2 * draft.anchor.y - cpOutNorm.y,
      };
      // Find the just-added anchor — it's the last point of the last unclosed shape.
      const post = $selectedLayer;
      const shapes = post?.mask?.shapes ?? [];
      // Prefer the LAST UNCLOSED shape (consistent with how addMaskPoint routes).
      let targetShapeIdx = -1;
      for (let i = shapes.length - 1; i >= 0; i--) {
        if (!shapes[i].closed) { targetShapeIdx = i; break; }
      }
      // Fallback: if every shape is somehow closed, use the absolute last.
      if (targetShapeIdx < 0) targetShapeIdx = shapes.length - 1;
      if (targetShapeIdx >= 0) {
        const targetShape = shapes[targetShapeIdx];
        const newPointIdx = targetShape.points.length - 1;
        if (newPointIdx >= 0) {
          project.setMaskPointHandle(layerId, targetShapeIdx, newPointIdx, 'cpOut', cpOutNorm);
          project.setMaskPointHandle(layerId, targetShapeIdx, newPointIdx, 'cpIn', cpInNorm);
        }
      }
    }
    recordDiscreteAction();
  }

  /** Right-click on empty canvas: close the current open shape. */
  function handleMaskOverlayContextMenu(e: MouseEvent) {
    if (!$selectedLayer?.mask?.enabled) return;
    // Anchor right-click is handled separately and stopPropagation()s.
    const target = e.target as Element | null;
    if (target && target.closest('.mask-anchor, .mask-handle')) return;
    e.preventDefault();
    e.stopPropagation();
    project.closeMaskShape($selectedLayer.id);
    recordDiscreteAction();
  }

  /** Anchor mousedown — start dragging this anchor (move x/y + carry handles).
   *  Special case: clicking the FIRST anchor of the currently-open shape
   *  closes the shape (provided it has at least 3 anchors). This matches
   *  the conventional pen-tool "click first point to close" UX. */
  function handleMaskAnchorMouseDown(shapeIndex: number, pointIndex: number, e: MouseEvent) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const mask = $selectedLayer?.mask;
    // Remove mode: left-click on anchor deletes it. Match the
    // CustomShapeHandles behaviour where the toolbar shifts what a
    // click does without forcing the user to right-click.
    if (activeMaskPenMode() === 'remove' && mask) {
      const shape = mask.shapes[shapeIndex];
      // Don't drop a closed shape below 3 anchors — that's the minimum
      // for a valid polygon. The store would otherwise nuke the whole
      // shape (consistent with right-click delete) which is surprising
      // when the user just wanted to trim one point.
      if (shape?.closed && shape.points.length <= 3) return;
      project.removeMaskPoint($selectedLayer!.id, shapeIndex, pointIndex);
      recordDiscreteAction();
      return;
    }
    if (mask && pointIndex === 0) {
      const shape = mask.shapes[shapeIndex];
      if (shape && !shape.closed && shape.points.length >= 3) {
        project.closeMaskShape($selectedLayer!.id);
        recordDiscreteAction();
        return;
      }
    }
    if ($selectedLayer) selectMappingPoint({ kind: 'mask-point', layerId: $selectedLayer.id, shapeIndex, index: pointIndex });
    draggingMaskAnchor = { shapeIndex, pointIndex };
    beginMaskPointDrag(shapeIndex, pointIndex, e);
    window.addEventListener('mousemove', handleMaskAnchorDrag);
    window.addEventListener('mouseup', handleMaskAnchorDragEnd);
  }

  // Track cursor over the mask overlay for add-mode hover feedback.
  function handleMaskOverlayMouseMove(e: MouseEvent) {
    if (activeMaskPenMode() !== 'add' || !$selectedLayer?.mask?.enabled) {
      if (maskHoverEdgeIdx !== -1) {
        maskHoverEdgeIdx = -1;
        maskHoverShapeIdx = -1;
      }
      return;
    }
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const svgX = (e.clientX - rect.left) / viewportZoom;
    const svgY = (e.clientY - rect.top) / viewportZoom;
    maskHoverPx = { x: svgX, y: svgY };
    const hit = findClosestMaskEdge(svgX, svgY);
    if (hit) {
      maskHoverShapeIdx = hit.shapeIdx;
      maskHoverEdgeIdx = hit.edgeIdx;
    } else {
      maskHoverShapeIdx = -1;
      maskHoverEdgeIdx = -1;
    }
  }

  /** A mask point or handle drag starts from where the point is: the
   *  point moves by the pointer's travel (Shift: a tenth as far), so
   *  grabbing it off its centre never moves it. */
  function beginMaskPointDrag(shapeIndex: number, pointIndex: number, e: MouseEvent) {
    const pt = get(selectedLayer)?.mask?.shapes[shapeIndex]?.points[pointIndex];
    maskDragStart = pt
      ? { ...pt, ...(pt.cpIn ? { cpIn: { ...pt.cpIn } } : {}), ...(pt.cpOut ? { cpOut: { ...pt.cpOut } } : {}) }
      : null;
    pointDragTravel = beginDragTravel(e.clientX, e.clientY);
  }

  function endMaskPointDrag() {
    maskDragStart = null;
    pointDragTravel = null;
  }

  function handleMaskAnchorDrag(e: MouseEvent) {
    if (!draggingMaskAnchor || !$selectedLayer?.mask || !maskDragStart) return;
    // The point and its curve handles move together, kept on the canvas.
    const moved = moveBezierAnchor(maskDragStart, maskDragTo(maskDragStart, pointTravelTo(e)));
    project.updateMaskPoint($selectedLayer.id, draggingMaskAnchor.shapeIndex, draggingMaskAnchor.pointIndex, moved);
  }

  function handleMaskAnchorDragEnd() {
    if (draggingMaskAnchor !== null) recordDiscreteAction();
    draggingMaskAnchor = null;
    endMaskPointDrag();
    window.removeEventListener('mousemove', handleMaskAnchorDrag);
    window.removeEventListener('mouseup', handleMaskAnchorDragEnd);
  }

  /** Right-click an anchor: delete it. */
  function handleMaskAnchorRightClick(shapeIndex: number, pointIndex: number, e: MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (!$selectedLayer?.mask) return;
    project.removeMaskPoint($selectedLayer.id, shapeIndex, pointIndex);
    recordDiscreteAction();
  }

  /** Control-handle mousedown — drag a cpIn/cpOut handle, mirror the other side. */
  function handleMaskHandleMouseDown(shapeIndex: number, pointIndex: number, which: 'cpIn' | 'cpOut', e: MouseEvent) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    if ($selectedLayer) selectMappingPoint({ kind: 'mask-point', layerId: $selectedLayer.id, shapeIndex, index: pointIndex, handle: which });
    draggingMaskHandle = { shapeIndex, pointIndex, which };
    beginMaskPointDrag(shapeIndex, pointIndex, e);
    window.addEventListener('mousemove', handleMaskHandleDrag);
    window.addEventListener('mouseup', handleMaskHandleDragEnd);
  }

  function handleMaskHandleDrag(e: MouseEvent) {
    if (!draggingMaskHandle || !$selectedLayer?.mask || !maskDragStart) return;
    const { shapeIndex, pointIndex, which } = draggingMaskHandle;
    const start = maskDragStart[which];
    const pt = $selectedLayer.mask.shapes[shapeIndex]?.points[pointIndex];
    if (!start || !pt) return;
    // The handle is kept on the canvas; the opposite one mirrors through
    // the point unless Alt is held (matches CustomShapeHandles).
    const moved = moveBezierHandle(pt, which, maskDragTo(start, pointTravelTo(e)), e.altKey);
    project.updateMaskPoint($selectedLayer.id, shapeIndex, pointIndex, moved);
  }

  function handleMaskHandleDragEnd() {
    if (draggingMaskHandle !== null) recordDiscreteAction();
    draggingMaskHandle = null;
    endMaskPointDrag();
    window.removeEventListener('mousemove', handleMaskHandleDrag);
    window.removeEventListener('mouseup', handleMaskHandleDragEnd);
  }

  /** Return the trailing open sub-polygon (with at least one anchor), or null
   *  if every shape is closed. Mirrors how the store routes new anchors. */
  function findOpenMaskShape(shapes: Array<{ points: BezierPoint[]; closed: boolean }>): { points: BezierPoint[]; closed: boolean } | null {
    for (let i = shapes.length - 1; i >= 0; i--) {
      const s = shapes[i];
      if (!s.closed && s.points.length > 0) return s;
    }
    return null;
  }

  /** Build an SVG path "d" string for one mask sub-polygon. Uses C-curves
   *  between any two anchors when either side carries a handle, else L lines.
   *  Closed shapes terminate with Z. */
  function buildMaskShapePath(shape: { points: BezierPoint[]; closed: boolean }): string {
    const pts = shape.points;
    if (pts.length < 2) return '';
    let d = `M ${maskSvgX(pts[0])},${maskSvgY(pts[0])}`;
    const segCount = shape.closed ? pts.length : pts.length - 1;
    for (let i = 0; i < segCount; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const hasCurve = a.cpOut || b.cpIn;
      if (hasCurve) {
        const cp1 = a.cpOut ?? a;
        const cp2 = b.cpIn ?? b;
        d += ` C ${maskSvgX(cp1)},${maskSvgY(cp1)} ${maskSvgX(cp2)},${maskSvgY(cp2)} ${maskSvgX(b)},${maskSvgY(b)}`;
      } else {
        d += ` L ${maskSvgX(b)},${maskSvgY(b)}`;
      }
    }
    if (shape.closed) d += ' Z';
    return d;
  }

  // Exit shape-warp mode automatically if selected layer can't use it
  $: if (shapeWarpModeEnabled && (!$selectedLayer || !isLayerShapeWarpable($selectedLayer))) {
    shapeWarpModeEnabled = false;
  }
  $: if (shapeWarpModeEnabled) {
    ensureActiveLayerShapeControlPoints();
  }
  $: layerShapeControlPoints = $selectedLayer?.layerShape?.controlPoints ?? [];

  // ============================================================================
  // SHAPE VERTEX DRAGGING (for editing shape control points)
  // ============================================================================

  let isDraggingVertex = false;
  let draggedVertexInfo: { elementId: string; vertexIndex: number; vertexType: string } | null = null;

  // Warp mode toggle - only show vertex handles and allow vertex editing when enabled
  let warpModeEnabled = false;

  /**
   * Get the display vertices for a line element's shape.
   * Lines always have points arrays — no parametric shapes.
   */
  function getShapeVertices(element: typeof $selectedLineElement): { x: number; y: number; index: number; type: string }[] {
    if (!element) return [];
    // Where each point is drawn (the line's move/rotate/scale applied).
    return lineElementCanvasPoints(element).map((pt, i) => ({
      x: pt.x,
      y: pt.y,
      index: i,
      type: 'point'
    }));
  }

  function handleVertexMouseDown(e: MouseEvent, elementId: string, vertexIndex: number, _vertexType: string) {
    e.stopPropagation();
    isDraggingVertex = true;
    draggedVertexInfo = { elementId, vertexIndex, vertexType: 'point' };
  }

  function handleVertexDrag(e: MouseEvent) {
    if (!isDraggingVertex || !draggedVertexInfo || !$selectedLinesLayer) return;

    const { x, y } = mouseToCanvasCoords(e);

    const element = $selectedLinesLayer.linesContent?.elements.find(
      el => el.id === draggedVertexInfo!.elementId
    );
    if (!element || element.locked) return;

    // Update the point directly in the shape's points array (pointer is on
    // the canvas; the point is stored in the line's own space).
    const newPoints = [...element.shape.points];
    if (draggedVertexInfo.vertexIndex < newPoints.length) {
      newPoints[draggedVertexInfo.vertexIndex] = canvasToLineElement({ x, y }, element);
      project.updateElementShape($selectedLinesLayer.id, element.id, { points: newPoints } as any);
    }
  }

  function handleVertexDragEnd(_e: MouseEvent) {
    if (isDraggingVertex) recordDiscreteAction();
    isDraggingVertex = false;
    draggedVertexInfo = null;
  }

  /**
   * Add a new vertex to the selected line shape.
   * Inserts a midpoint between afterIndex and the next point.
   */
  function addVertexToShape(afterIndex: number) {
    if (!$selectedLinesLayer || !$selectedLineElement) return;

    const points = [...$selectedLineElement.shape.points];
    if (points.length < 2) return;

    // Calculate midpoint between afterIndex and next point
    const nextIndex = (afterIndex + 1) % points.length;
    const p1 = points[afterIndex];
    const p2 = points[nextIndex];
    const newPt: Point2D = {
      x: (p1.x + p2.x) / 2,
      y: (p1.y + p2.y) / 2
    };

    points.splice(afterIndex + 1, 0, newPt);
    project.updateElementShape($selectedLinesLayer.id, $selectedLineElement.id, { points } as any);
    recordDiscreteAction();
  }

  /**
   * Remove a vertex from the selected line shape (keep at least 2 points)
   */
  function removeVertexFromShape(index: number) {
    if (!$selectedLinesLayer || !$selectedLineElement) return;

    const points = [...$selectedLineElement.shape.points];
    if (points.length <= 2) return; // Lines need at least 2 points

    points.splice(index, 1);
    project.updateElementShape($selectedLinesLayer.id, $selectedLineElement.id, { points } as any);
    recordDiscreteAction();
  }

  // Reactive: get vertices for selected element
  $: selectedVertices = $selectedLineElement ? getShapeVertices($selectedLineElement) : [];
</script>

{#if isMobile}
  <MobileApp />
{:else}
  <div class="native-backdrop" aria-hidden="true"></div>
  <div data-help-page="interface" class="app" class:native-primary-presenter={nativePreviewGlassActive}>
    {#if isDesktopApp && isMac}
      <div class="mac-window-titlebar" aria-hidden="true"></div>
    {/if}
    <!-- Integrated/software GPU warning banner. Surfaces ONCE per
         install when the detected renderer is integrated/software.
         Routes the user to Settings → Performance. -->
    {#if showIntegratedGpuBanner && gpuInfo}
      <div class="gpu-warning-banner" role="alert">
        <div class="gpu-warning-icon" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
            <line x1="12" y1="9" x2="12" y2="13"/>
            <circle cx="12" cy="17" r="1" fill="currentColor"/>
          </svg>
        </div>
        <div class="gpu-warning-body">
          <strong>Running on integrated graphics</strong>
          <span class="gpu-warning-detail">Detected: <code>{gpuInfo.renderer}</code>. For smoother playback you can either switch to your dedicated GPU in system settings, or dial down the editor's performance settings to match.</span>
          <a class="gpu-warning-link"
             href="https://ghostarcade.live/docs/performance"
             target="_blank"
             rel="noopener noreferrer">Performance guide →</a>
        </div>
        <div class="gpu-warning-actions">
          <button class="gpu-warning-dismiss persist" onclick={() => { showSettings = true; window.location.hash = '#performance'; }} title="Open Settings → Performance">Tune Performance</button>
          <button class="gpu-warning-dismiss" onclick={() => dismissIntegratedGpuBanner(false)} title="Dismiss for this session">Dismiss</button>
          <button class="gpu-warning-dismiss" onclick={() => dismissIntegratedGpuBanner(true)} title="Never show this again">Don't show again</button>
        </div>
      </div>
    {/if}

    {#if showLinuxGpuNotice}
      <LinuxGpuNotice
        adapterName={linuxGpuNoticePreview ? 'llvmpipe (LLVM 15.0.7, 256 bits)' : $nativeRendererRuntime.adapterName}
        previewSetup={linuxGpuNoticePreview}
        onClose={() => { linuxGpuNoticeDone = true; linuxGpuNoticePreview = null; }} />
    {/if}

    <!-- Header / Toolbar -->
    <header
      class="toolbar"
      use:fitToolbar
      class:vj-native-hidden={vjNativeUnderlayActive}
      class:stage-edit-toolbar-hidden={$vjStageEdit}
      class:frameless-drag={isDesktopApp && !isMac}
      onmousedown={(event) => {
        // Caption drag: empty toolbar space moves the window. The main process
        // follows the OS cursor while the button is held.
        if (!isDesktopApp || isMac || event.button !== 0) return;
        if (!isToolbarCaption(event.target as HTMLElement | null, event.currentTarget)) return;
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
        // Caption double-click: maximize/restore, like a real title bar.
        if (!isDesktopApp || isMac) return;
        if (!isToolbarCaption(event.target as HTMLElement | null, event.currentTarget)) return;
        void invoke('win_drag_end');
        void invoke('win_maximize_toggle').then((v) => { winMaximized = !!v; });
      }}
    >
      <div class="toolbar-left" data-tb-fixed>
        <img src="{import.meta.env.BASE_URL}icon-new.png" alt="Ghost Arcade" class="header-logo" />
        <!-- Windows-style File Menu -->
        <div class="file-menu-container">
          <button
            class="file-menu-btn"
            class:active={fileMenuOpen}
            onclick={() => fileMenuOpen = !fileMenuOpen}
          >
            File
            <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor">
              <path d="M7 10l5 5 5-5z"/>
            </svg>
          </button>
          {#if fileMenuOpen}
            <div class="file-menu-dropdown" use:fitMenuHeight>
              <button class="menu-item" onclick={newComposition}>
                <span class="menu-icon">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                    <polyline points="14 2 14 8 20 8"></polyline>
                    <line x1="12" y1="18" x2="12" y2="12"></line>
                    <line x1="9" y1="15" x2="15" y2="15"></line>
                  </svg>
                </span>
                <span class="menu-label">New</span>
                <span class="menu-shortcut">Ctrl+N</span>
              </button>
              <button class="menu-item" onclick={() => { fileMenuOpen = false; onboarding.openTemplates(); }}>
                <span class="menu-icon">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <rect x="3" y="3" width="7" height="7" rx="1"></rect>
                    <rect x="14" y="3" width="7" height="7" rx="1"></rect>
                    <rect x="3" y="14" width="7" height="7" rx="1"></rect>
                    <rect x="14" y="14" width="7" height="7" rx="1"></rect>
                  </svg>
                </span>
                <span class="menu-label">New from template...</span>
              </button>
              <button class="menu-item" onclick={() => { fileMenuOpen = false; pickSongForShow(); }}>
                <span class="menu-icon">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M9 18V5l12-2v13"></path>
                    <circle cx="6" cy="18" r="3"></circle>
                    <circle cx="18" cy="16" r="3"></circle>
                  </svg>
                </span>
                <span class="menu-label">New show from audio...</span>
              </button>
              <button class="menu-item" onclick={loadComposition}>
                <span class="menu-icon">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
                  </svg>
                </span>
                <span class="menu-label">Open...</span>
                <span class="menu-shortcut">Ctrl+O</span>
              </button>
              {#if $recentFiles.length > 0}
                <div class="menu-separator"></div>
                <div class="menu-section-label">Recent files</div>
                {#each $recentFiles as recent (recent.timestamp)}
                  <button
                    class="menu-item menu-item-recent"
                    onclick={() => openRecentFile(recent)}
                    title={recent.path || recent.name}
                  >
                    <span class="menu-icon">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"></path>
                        <polyline points="13 2 13 9 20 9"></polyline>
                      </svg>
                    </span>
                    <span class="menu-label menu-label-truncate">{recent.name}</span>
                  </button>
                {/each}
                <button class="menu-item menu-item-small" onclick={() => { recentFiles.clear(); fileMenuOpen = false; }}>
                  <span class="menu-icon"></span>
                  <span class="menu-label">Clear recent files</span>
                </button>
              {/if}
              <div class="menu-separator"></div>
              <button class="menu-item" onclick={saveComposition}>
                <span class="menu-icon">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path>
                    <polyline points="17 21 17 13 7 13 7 21"></polyline>
                    <polyline points="7 3 7 8 15 8"></polyline>
                  </svg>
                </span>
                <span class="menu-label">Save</span>
                <span class="menu-shortcut">Ctrl+S</span>
              </button>
              <button class="menu-item" onclick={saveCompositionAs}>
                <span class="menu-icon">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path>
                    <polyline points="17 21 17 13 7 13 7 21"></polyline>
                    <polyline points="7 3 7 8 15 8"></polyline>
                  </svg>
                </span>
                <span class="menu-label">Save as...</span>
                <span class="menu-shortcut">Ctrl+Shift+S</span>
              </button>
              <div class="menu-separator"></div>
              <!-- Offline render — opens the modal where the user
                   picks duration / fps / resolution and the system
                   deterministically renders + encodes to MP4. -->
              <button class="menu-item" onclick={() => { fileMenuOpen = false; showOfflineRender = true; }}>
                <span class="menu-icon">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <polygon points="23 7 16 12 23 17 23 7"></polygon>
                    <rect x="1" y="5" width="15" height="14" rx="2" ry="2"></rect>
                  </svg>
                </span>
                <span class="menu-label">Render to video...</span>
              </button>
              <button class="menu-item" onclick={() => { fileMenuOpen = false; showVideoConverter = true; }}>
                <span class="menu-icon">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                    <polyline points="14 2 14 8 20 8"></polyline>
                    <path d="m10 12 4 3-4 3v-6z"></path>
                  </svg>
                </span>
                <span class="menu-label">Video converter...</span>
              </button>
              {#if isDesktopApp}
                <button class="menu-item" onclick={() => { fileMenuOpen = false; showProjectMedia = true; }}>
                  <span class="menu-icon"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/></svg></span><span class="menu-label">Project media...</span>
                </button>
                <button class="menu-item" onclick={() => { fileMenuOpen = false; showProjectPackage = true; }}>
                  <span class="menu-icon"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8v13H3V8"/><path d="M1 3h22v5H1z"/><path d="M12 17v-6M9 14l3-3 3 3"/></svg></span><span class="menu-label">Export package...</span>
                </button>
                <button class="menu-item" onclick={() => { fileMenuOpen = false; showIpadExport = true; }}>
                  <span class="menu-icon"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2" width="16" height="20" rx="2"/><path d="M11 18h2"/></svg></span><span class="menu-label">Export for iPad...</span>
                </button>
                <button class="menu-item" onclick={async () => { if (await confirmLeaveProject()) void openProjectPackage(); }}>
                  <span class="menu-icon"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8v13H3V8"/><path d="M1 3h22v5H1z"/><path d="M12 11v6M9 14l3 3 3-3"/></svg></span><span class="menu-label">Open package...</span>
                </button>
              {/if}
              <div class="menu-separator"></div>
              <button class="menu-item" onclick={importPresetsFromFile}>
                <span class="menu-icon">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                    <polyline points="7 10 12 15 17 10"></polyline>
                    <line x1="12" y1="15" x2="12" y2="3"></line>
                  </svg>
                </span>
                <span class="menu-label">Import presets...</span>
              </button>
              <button class="menu-item" onclick={exportPresetsToFile}>
                <span class="menu-icon">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                    <polyline points="17 8 12 3 7 8"></polyline>
                    <line x1="12" y1="3" x2="12" y2="15"></line>
                  </svg>
                </span>
                <span class="menu-label">Export presets...</span>
              </button>
              <div class="menu-separator"></div>
              <button class="menu-item" onclick={handleUndo} disabled={!$canUndo}>
                <span class="menu-icon">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M3 7v6h6"></path>
                    <path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"></path>
                  </svg>
                </span>
                <span class="menu-label">Undo</span>
                <span class="menu-shortcut">Ctrl+Z</span>
              </button>
              <button class="menu-item" onclick={handleRedo} disabled={!$canRedo}>
                <span class="menu-icon">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M21 7v6h-6"></path>
                    <path d="M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3L21 13"></path>
                  </svg>
                </span>
                <span class="menu-label">Redo</span>
                <span class="menu-shortcut">Ctrl+Y</span>
              </button>
              {#if isDesktopApp && !isMac}
                <div class="menu-separator"></div>
                <button class="menu-item" onclick={() => { fileMenuOpen = false; void invoke('win_minimize'); }}>
                  <span class="menu-icon"></span><span class="menu-label">Minimize</span>
                </button>
                <button class="menu-item" onclick={async () => { fileMenuOpen = false; winMaximized = await invoke('win_maximize_toggle'); }}>
                  <span class="menu-icon"></span><span class="menu-label">Maximize / Restore</span>
                </button>
                <div class="menu-separator"></div>
                <button class="menu-item" onclick={() => { fileMenuOpen = false; void invoke('win_close'); }}>
                  <span class="menu-icon"></span><span class="menu-label">Exit Ghost Arcade</span>
                  <span class="menu-shortcut">Alt+F4</span>
                </button>
              {/if}
            </div>
          {/if}
        </div>
        <!-- VJ Preset Save moved to the Presets panel/tab —
             top bar reserved for navigation only now. -->
      </div>
      <!-- Hidden file input for loading compositions -->
      <input
        type="file"
        accept={isDesktopApp ? '.gha,.zip,.shrnk,.json' : '.gha,.shrnk,.json'}
        style="display: none;"
        bind:this={fileInput}
        onchange={handleFileLoad}
      />

      <div class="toolbar-center">
        <!-- One control for every output (rig Screens, or the single main
             output with no rig); replaces Output Window + Fullscreen.
             Right-click keeps the main output's display menu. -->
        <span class="outputs-slot" role="presentation" oncontextmenu={(e) => openDisplayMenu(e, 'liveOutput')}>
          <OutputsButton />
        </span>
        <span class="tb-divider" aria-hidden="true"></span>
        <button
          class="output-btn sim-launch-btn stage-sim-btn"
          class:active={showStage3D || stage3DWindowOpen}
          onclick={openStage3D}
          oncontextmenu={(e) => openDisplayMenu(e, 'stageSim')}
          title="Open Stage Simulator — right-click to choose its display"
          aria-label="Open Stage Simulator"
        >
          <svg class="sim-launch-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M4 16.4 12 12l8 4.4-8 4.5-8-4.5Z" />
            <path d="M7.2 14.7V8.6L12 5.5l4.8 3.1v6.1" />
            <path d="M7.2 8.6 12 11.5l4.8-2.9" />
            <path d="M12 5.5v6" />
          </svg>
          <span class="tb-label">Stage Sim</span>
        </button>
        <!-- Mapping and VJ open the same live 2D stage editor, from the same place. -->
        <button
          class="output-btn sim-launch-btn stage-edit-btn"
          class:active={$vjStageEdit}
          onclick={() => vjStageEdit.set(true)}
          title="Open Stage Editor"
          aria-label="Open Stage Editor"
        >
          <svg class="sim-launch-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="3" y="4" width="18" height="15" rx="2" />
            <path d="M7 15 17 8M17 8l-1 4M17 8l-4 1" />
          </svg>
          <span class="tb-label">Stage Edit</span>
        </button>
        <button
          class="output-btn sim-launch-btn map-sim-btn"
          class:active={$workspace === 'projection-sim' || projectionSimWindowOpen}
          onclick={openProjectionSim}
          oncontextmenu={(e) => openDisplayMenu(e, 'mapSim')}
          title="Open Projection Mapping Simulator — right-click to choose its display"
          aria-label="Open Projection Mapping Simulator"
        >
          <svg class="sim-launch-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M3.5 8.2h4.2l2.2 1.7v4.2l-2.2 1.7H3.5V8.2Z" />
            <path d="M9.9 10.1 20.5 5v14L9.9 13.9" />
            <path d="M16.8 6.8v10.4" />
            <path d="M5.5 15.8v2.3" />
            <path d="M4.4 18.1h3.4" />
          </svg>
          <span class="tb-label">Map Sim</span>
        </button>
        {#if $settings.experimental?.outputNativeCore}
        <button
          class="output-btn sim-launch-btn"
          class:active={!!$studioTarget}
          onclick={() => openSpecterCreator()}
          title="Open 3D Specter Creator & Apparition Studio"
          aria-label="Open 3D Specter Creator"
        >
          <svg class="sim-launch-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <polygon points="12 3 21 8 21 16 12 21 3 16 3 8 12 3" />
            <circle cx="12" cy="12" r="3" />
          </svg>
          <span class="tb-label">3D Studio</span>
        </button>
        {/if}
        {#if interactiveOn}
        <button
          class="output-btn sim-launch-btn interactive-studio-btn"
          class:active={showInteractiveStudio}
          onclick={() => openInteractiveStudio()}
          title="Interactive Studio and phone calibration"
          aria-label="Interactive Studio"
        >
          <svg class="sim-launch-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="3" y="3" width="18" height="18" rx="3" />
            <circle cx="9" cy="9" r="2" />
            <path d="m6 18 5-5 3 3 4-6" />
          </svg>
          <span class="tb-label">Interactive</span>
        </button>
        {/if}
      </div>


      <div class="toolbar-right">
        <McpActivityPill />
        <!-- Blackout Button -->
        <button
          class="blackout-btn"
          class:active={$settings.output.blackout}
          onclick={() => settings.update(s => ({ ...s, output: { ...s.output, blackout: !s.output.blackout } }))}
          title={$settings.output.blackout ? 'End Blackout (B)' : 'Blackout (B)'}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="12" cy="12" r="10"/>
            <line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/>
          </svg>
        </button>

        <!-- Test Pattern Button — toggles 'none' ↔ 'grid'. Pulses orange
             when active so the user can't forget to turn it off. v0.3.5
             removed the global Settings UI for this because users left
             it on by accident; this top-bar version is impossible to
             miss. Right-click menu (future) can pick which pattern. -->
        <button
          class="testpattern-btn"
          class:active={$settings.output.testPattern && $settings.output.testPattern !== 'none'}
          onclick={() => settings.update(s => {
            const active = s.output.testPattern && s.output.testPattern !== 'none';
            return { ...s, output: { ...s.output, testPattern: active ? 'none' : 'grid' } };
          })}
          title={
            $settings.output.testPattern && $settings.output.testPattern !== 'none'
              ? 'Test Pattern ON — click to hide and see content'
              : 'Show alignment grid (test pattern)'
          }
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="3" width="18" height="18" rx="1" />
            <line x1="9" y1="3" x2="9" y2="21" />
            <line x1="15" y1="3" x2="15" y2="21" />
            <line x1="3" y1="9" x2="21" y2="9" />
            <line x1="3" y1="15" x2="21" y2="15" />
          </svg>
        </button>

        <!-- Freeze Button -->
        <button
          class="freeze-btn"
          class:active={$outputFrozen}
          onclick={toggleFreeze}
          title={$outputFrozen ? 'Resume Output' : 'Freeze Output'}
        >
          {#if $outputFrozen}
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
              <polygon points="5,3 19,12 5,21"/>
            </svg>
          {:else}
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
              <rect x="4" y="3" width="6" height="18"/>
              <rect x="14" y="3" width="6" height="18"/>
            </svg>
          {/if}
        </button>

        <!-- Audio input picker — shared component used in mapping, VJ, and
             Performer modes so users see the same UI everywhere. Includes
             mic toggle, device-picker chevron + popover, and system-audio
             toggle. State is wired through the global audioStore so toggling
             in one mode is reflected in every other mode. -->
        <AudioInputPicker showWaveform={false} />

        <!-- Master output level for opt-in clip audio. Self-hides until at
             least one clip has audio playback turned on, so a project that
             never uses the feature sees no change here. -->
        <ClipAudioMasterControl />

        <!-- Live waveform + beat/kick/snare dots, with the audio-input tweaks
             popover (sensitivity, smoothing, per-band gain) behind the
             waveform. The meter VJ mode uses, so tuning audio reactivity
             doesn't require switching modes. Always shown, so the bar never
             rearranges when audio starts. -->
        <AudioMeterPanel alwaysShow tempo={false} />

        <!-- Tap and BPM behind one button that shows the BPM. -->
        <TempoMenu />

        <!-- Screenshot Button -->
        <button class="screenshot-btn" onclick={takeScreenshot} title="Take Screenshot">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/>
            <circle cx="12" cy="13" r="4"/>
          </svg>
        </button>

        <!-- Recording Button -->
        <div class="rec-split">
        {#if isRecording}
          <div class="recording-indicator">
            <span class="rec-dot"></span>
            {#if recorderHandle?.hasAudio}<span class="rec-audio-badge" title="Recording audio">🔊</span>{/if}
            <span class="rec-time">{formatRecordingDuration(recordingDuration)}</span>
          </div>
          <button class="stop-rec-btn" onclick={stopRecording}>
            Stop Rec
          </button>
        {:else}
          <button class="rec-btn" onclick={startRecording} aria-label="Record output" title="Record Output (with audio if active)">
            ●
          </button>
        {/if}
        {#if nativePrimaryRenderer}
          <RecordingSourcePicker disabled={isRecording} />
        {/if}
        </div>

        <!-- Settings Button -->
        <button class="settings-btn" onclick={() => showSettings = true} title="Settings">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="12" cy="12" r="3"/>
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/>
          </svg>
        </button>

        <div class="mobile-btn-wrapper">
          <button
            class="connection-btn"
            class:connected={mobileConnected}
            class:error={!!connectionError}
            title={mobileConnected ? `Mobile: ${clientCount - 1} connected` : 'Connect a phone or tablet'}
            onclick={async () => {
              showMobileInfo = !showMobileInfo;
              confirmingPairingReset = false;
              if (showMobileInfo) {
                await loadRemotePairing();
                await fetchLocalIPs();
                await generateQRCode();
                if (!wsServerReady && !ws) {
                  connectToServer();
                }
              }
            }}
          >
            <span class="dot"></span>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="2"/><path d="M11 18h2"/></svg>
            <span>Mobile</span>
          </button>

          {#if showMobileInfo}
            <div class="mobile-info-popup">
            <h4>Mobile Control</h4>

            <!-- Connection Status -->
            {#if connectionError}
              <div class="connection-error">
                <p>{connectionError}</p>
                <button class="retry-btn" onclick={() => { connectionError = ''; connectToServer(); }}>
                  Retry Connection
                </button>
              </div>
            {:else if !wsServerReady}
              <div class="connecting-status">
                <p>Connecting to WebSocket server...</p>
                <p class="hint">WebSocket server starting... please wait</p>
              </div>
            {:else}
              <!-- QR Code -->
              {#if qrCodeDataUrl}
                <div class="qr-container">
                  <div class="qr-kind" role="group" aria-label="QR code link">
                    <button class:active={mobileQrKind === 'app'} aria-pressed={mobileQrKind === 'app'} onclick={() => setMobileQrKind('app')}>App or browser</button>
                    <button class:active={mobileQrKind === 'direct'} aria-pressed={mobileQrKind === 'direct'} onclick={() => setMobileQrKind('direct')}>No internet</button>
                  </div>
                  <img src={qrCodeDataUrl} alt="QR Code for mobile connection" class="qr-code" />
                  {#if mobileQrKind === 'app'}
                    <p class="qr-hint">Scan with your phone's camera. It opens the Ghost Arcade app if it is installed, or the browser version.</p>
                  {:else}
                    <p class="qr-hint">For a venue with no internet: this code goes straight to this computer and opens the browser version.</p>
                  {/if}
                  <p class="qr-fallback">Browser version acting up? In the Ghost Arcade app, open Tools → Mobile Control → Scan desktop QR, and scan this code there instead of with the camera.</p>
                  <button class="qr-store" onclick={() => openExternalUrl(IPHONE_APP_STORE_URL)}>Get the iPhone app</button>
                  {#if pairingToken}
                    <!-- The QR link carries this already; it is shown for devices
                         that cannot scan, such as the native app. -->
                    <div class="pairing-code">
                      <span class="pairing-code-label">Pairing code</span>
                      <code class="pairing-code-value">{formatPairingCode(pairingToken)}</code>
                    </div>
                  {/if}
                </div>
              {/if}

              {#if pairingToken}
                <div class="pairing-reset">
                  {#if confirmingPairingReset}
                    <p>Every paired phone and tablet disconnects and has to scan the new code to connect again.</p>
                    <div class="pairing-reset-actions">
                      <button onclick={() => (confirmingPairingReset = false)} disabled={pairingResetBusy}>Cancel</button>
                      <button class="pairing-reset-confirm" onclick={confirmPairingReset} disabled={pairingResetBusy}>
                        Reset pairing
                      </button>
                    </div>
                  {:else}
                    <button onclick={() => (confirmingPairingReset = true)}>Reset pairing...</button>
                  {/if}
                </div>
              {/if}

              <!-- Network Selection -->
              {#if localIPs.length > 1}
                <div class="ip-selector">
                  <label>Select Network:</label>
                  <select bind:value={selectedIP}>
                    {#each localIPs as ip}
                      <option value={ip}>{ip}</option>
                    {/each}
                  </select>
                </div>
              {/if}

              <!-- Connection Details -->
              <div class="connection-details">
                <div class="detail-row">
                  <span class="detail-label">URL:</span>
                  <code class="detail-value">{getMobileUrl(selectedIP) || 'No network address available. Connect to Wi-Fi or Ethernet and reopen Mobile Control.'}</code>
                </div>
                <div class="detail-row">
                  <span class="detail-label">WebSocket:</span>
                  <code class="detail-value">{getWebSocketUrl(selectedIP) || 'Waiting for network address'}</code>
                </div>
              </div>

              <div class="instructions">
                <p><strong>Quick Setup:</strong></p>
                <ol>
                  <li>Connect the phone or iPad to the same Wi-Fi or hotspot</li>
                  <li>Scan the QR code, or enter the URL manually</li>
                  <li>If asked, enter the WebSocket URL and pairing code</li>
                  <li>Tap Connect - drag corners to warp!</li>
                </ol>
              </div>
            {/if}

            <button onclick={() => (showMobileInfo = false)}>Close</button>
          </div>
          {/if}
        </div>
      </div>

      <!-- Pinned to the right at full size in both modes (data-tb-fixed: never scaled),
           so the mode switch sits in the same place whatever else the bar shows. -->
      <div class="toolbar-mode" data-tb-fixed>
          <!-- Workspace switch: the same control, in the same place, in every workspace. -->
          <WorkspaceSwitch />

        {#if isDesktopApp && !isMac}
          <!-- Frameless window controls: the transparent BrowserWindow needed
               for the native preview underlay has no OS title bar on Windows.
               The inert strip beside them is the window drag handle. -->
          <div class="win-controls">
            <button class="win-ctl" title="Minimize" onclick={() => invoke('win_minimize')} aria-label="Minimize">
              <svg width="10" height="10" viewBox="0 0 10 10"><rect x="0" y="4.5" width="10" height="1" fill="currentColor"/></svg>
            </button>
            <button class="win-ctl" title="Maximize" onclick={async () => { winMaximized = await invoke('win_maximize_toggle'); }} aria-label="Maximize">
              {#if winMaximized}
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1"><rect x="0.5" y="2.5" width="6" height="6"/><path d="M2.5 2.5V0.5H9.5V7.5H7.5"/></svg>
              {:else}
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1"><rect x="0.5" y="0.5" width="9" height="9"/></svg>
              {/if}
            </button>
            <button class="win-ctl win-close" title="Close" onclick={() => invoke('win_close')} aria-label="Close">
              <svg width="10" height="10" viewBox="0 0 10 10" stroke="currentColor" stroke-width="1.2"><path d="M0.5 0.5L9.5 9.5M9.5 0.5L0.5 9.5"/></svg>
            </button>
          </div>
        {/if}
      </div>
    </header>

    {#if $vjStageEdit}
      <StageEditorHeader onUndo={handleUndo} onRedo={handleRedo} onFit={resetViewportTransform} zoom={viewportZoom} />
    {/if}

    <!-- Main Content -->
    <main
      class="main-content"
      class:vj-native-hidden={vjNativeUnderlayActive}
      class:native-primary-presenter={nativePreviewGlassActive}
      class:preset-tray-open={presetTrayOpen}
      class:looks-tray-open={$looksTrayOpen && !vjNativeUnderlayActive && !$vjStageEdit}
      class:seq-tray-open={$layerSequencer.isOpen}
      class:kf-tray-open={$keyframeTrayOpen}
      class:show-tray-open={$showTimeline.isOpen && $showTimeline.doc !== 'timeline'}
      class:timeline-tray-open={$showTimeline.isOpen && $showTimeline.doc === 'timeline'}
    >
      <!-- Left sidebar — Layers / Screens tabs.
           LeftSidebar swaps LayerPanel ↔ ScreenPanel based on the
           active tab (uiState.leftSidebarTab). Screens tab also
           enables the warp-handle overlay in the editor viewport. -->
      {#if $vjStageEdit}
        <VJStageEditPanel />
      {:else}
        <LeftSidebar />
      {/if}

      <!-- Viewport with canvas and warp handles -->
      <div
        class="viewport"
        class:native-primary-presenter={nativePreviewGlassActive}
        bind:this={viewportEl}
        onpointerdown={handleViewportPointerDown}
        onmousedown={handleViewportMouseDown}
        oncontextmenu={handleViewportContextMenu}
        onmousemove={handleViewportMouseMove}
        onmouseup={handleViewportMouseUp}
        onmouseleave={(e) => { handleViewportMouseUp(e); handleViewportMouseLeave(); }}
        class:panning={isPanning}
        class:space-ready={isSpacePressed}
        role="presentation"
      >
        <!-- Play on canvas: the selected Interactive layer plays under the pointer; the mapping stays put. -->
        {#if playLayer}
          <InteractivePlayOverlay
            layerId={playLayer.id}
            corners={playLayer.corners}
            canvas={{ x: viewportPanX + canvasOffsetX * viewportZoom, y: viewportPanY + canvasOffsetY * viewportZoom, width: canvasWidth * viewportZoom, height: canvasHeight * viewportZoom }}
          />
        {/if}
        <div
          class="viewport-content"
          style="transform: translate({viewportPanX}px, {viewportPanY}px) scale({viewportZoom}); transform-origin: 0 0; --inv-zoom: {1 / Math.max(0.01, viewportZoom)};"
        >
        <!--
          Phase 3.0 (Bridge-A) of the editor renderer migration.

          When the editor frame bridge is OFF: mount Canvas alone —
          the existing WebGL renderer path.

          When ON (default, only when the native core is not primary): mount BOTH:
            - Canvas in bridgeMode (its WebGL <canvas> is hidden via
              opacity:0 but still painted by Chromium each frame)
            - WebGPUCanvas overlaid on top, sourcing the WebGL canvas
              and presenting it via VideoFrame + importExternalTexture
              on a WebGPU canvas

          Native v2 is different: when outputNativeCore is enabled in
          the desktop shell, nativePrimaryRenderer disables this bridge.
          The browser canvas remains mounted for editor hit-testing and
          state sync, but it no longer presents a competing graphics
          interpretation. The Rust/wgpu renderer is the live source.

          canvasComponent is bound to the Canvas instance in BOTH
          cases so all downstream code that calls getEngine() etc.
          continues to work transparently.

          See docs/WEBGPU_MIGRATION.md for the full roadmap.
        -->
        {#if !nativePrimaryRenderer && $settings.experimental?.editorWebGPU && !showStage3D}
          <Canvas bind:this={canvasComponent} bridgeMode={true} stage3DOutput={showStage3D} />
          <WebGPUCanvas bind:this={webgpuBridgeComponent} />
        {:else}
          <Canvas
            bind:this={canvasComponent}
            stage3DOutput={showStage3D}
            nativePrimary={nativePrimaryRenderer && !showStage3D}
          />
        {/if}
        <!-- Grid overlay — mounted at App.svelte level (sibling to
             Canvas + WebGPUCanvas) so it stays visible regardless of
             which presenter is active. The WebGPU bridge overlay sits
             at z-index 10 over .canvas-wrapper, so anything mounted
             inside Canvas's .canvas-container is hidden when WebGPU
             is on. Wrapper is positioned + sized to mirror Canvas's
             aspect-ratio-constrained .canvas-container rect, and the
             grid SVG self-sizes 100% × 100% inside it. -->
        {#if $settings.ui.gridSettings?.enabled}
          <div
            class="grid-overlay-offset"
            style="left: {canvasOffsetX}px; top: {canvasOffsetY}px; width: {canvasWidth}px; height: {canvasHeight}px;"
          >
            <GridOverlay />
          </div>
        {/if}
        {#if $vjStageEdit}
          <svg class="vj-stage-guides" style="left: {canvasOffsetX}px; top: {canvasOffsetY}px; width: {canvasWidth}px; height: {canvasHeight}px;" viewBox={`0 0 ${canvasWidth} ${canvasHeight}`} aria-label="Live VJ screen outlines">
            <defs><pattern id="live-stage-grid" width={canvasWidth / 8} height={canvasHeight / 4} patternUnits="userSpaceOnUse"><path d={`M ${canvasWidth / 8} 0 L 0 0 0 ${canvasHeight / 4}`} fill="none" stroke="var(--ga-blue-mute-300)" stroke-width="0.6" opacity="0.28" /></pattern></defs>
            <rect width={canvasWidth} height={canvasHeight} fill="url(#live-stage-grid)" pointer-events="none" />
            {#each $project.layers.filter(layer => layer.type === 'screen' && layer.visible) as screen, index (screen.id)}
              <path
                d={stageScreenGuidePath(screen, canvasWidth, canvasHeight)}
                class:selected={screen.id === $project.selectedLayerId}
                onclick={(event) => { event.stopPropagation(); project.selectLayer(screen.id); }}
                role="button"
                aria-label={`Select ${screen.name}`}
              />
              <text x={screen.corners.topLeft.x * canvasWidth + 8} y={(1 - screen.corners.topLeft.y) * canvasHeight - 9} class="vj-stage-screen-label">{index + 1} · {screen.name}</text>
            {/each}
          </svg>
        {/if}
        <!-- Map workspace: mapping overlays over the canvas (Screens warp,
             dome, live edit, loupe, outlines, Where pickers). -->
        <MapWorkspace {canvasOffsetX} {canvasOffsetY} {canvasWidth} {canvasHeight} {viewportZoom} />
        <!-- APPARITION start-up loader over layers whose engine is still starting. -->
        <ApparitionLoaderOverlay canvasX={canvasOffsetX} canvasY={canvasOffsetY} {canvasWidth} {canvasHeight} />
        {#if $selectedLayer && $selectedLayer.type !== 'mask' && $leftSidebarTab !== 'screens' && !isPlacedOnDome($selectedLayer, $settings.output) && !($settings.output.domeEnabled && $domeView.inside)}
          <!-- Warp handles positioned to match the aspect-ratio-constrained canvas -->
          <div class="warp-handles-offset" style="left: {canvasOffsetX}px; top: {canvasOffsetY}px;">
            <WarpHandles containerWidth={canvasWidth} containerHeight={canvasHeight} zoom={viewportZoom} hideCorners={$selectedLayer.warpMode === 'mesh'} shapeWarpActive={shapeWarpModeEnabled} interactionOnly={nativePrimaryRenderer} />
            {#if $selectedLayer.type !== 'splat' || $selectedLayer.splatContent?.showTransformGizmo !== false}
              <Object3DTransformGizmo containerWidth={canvasWidth} containerHeight={canvasHeight} zoom={viewportZoom} />
            {/if}
            {#if $selectedLayer.warpMode === 'mesh'}
              <MeshWarpHandles containerWidth={canvasWidth} containerHeight={canvasHeight} zoom={viewportZoom} interactionOnly={nativePrimaryRenderer} />
            {/if}

            <!-- Painted-mask brush: owns the pointer while armed on this layer. -->
            {#if $paintMaskLayerId === $selectedLayer.id}
              <PaintMaskOverlay containerWidth={canvasWidth} containerHeight={canvasHeight} />
            {/if}

            {#if $selectedLayer.layerShape?.type === 'custom'}
              <CustomShapeHandles containerWidth={canvasWidth} containerHeight={canvasHeight} zoom={viewportZoom} />
            {/if}

            {#if isLayerShapeWarpable($selectedLayer)}
              {@const warpCorners = $selectedLayer.corners}
              <svg
                class="layer-shape-warp-overlay"
                bind:this={shapeWarpOverlayEl}
                style="width: {canvasWidth}px; height: {canvasHeight}px;"
                class:editing={shapeWarpModeEnabled}
              >
                {#if QUAD_WARP_SHAPE_TYPES.has($selectedLayer.layerShape?.type ?? '') && layerShapeControlPoints.length >= 5 && warpCorners}
                  {@const w0 = warpPointThroughCorners(warpCorners, layerShapeControlPoints[0].x, layerShapeControlPoints[0].y)}
                  {@const w1 = warpPointThroughCorners(warpCorners, layerShapeControlPoints[1].x, layerShapeControlPoints[1].y)}
                  {@const w2 = warpPointThroughCorners(warpCorners, layerShapeControlPoints[2].x, layerShapeControlPoints[2].y)}
                  {@const w3 = warpPointThroughCorners(warpCorners, layerShapeControlPoints[3].x, layerShapeControlPoints[3].y)}
                  {@const wc = warpPointThroughCorners(warpCorners, layerShapeControlPoints[4].x, layerShapeControlPoints[4].y)}
                  <line x1={w0.x * canvasWidth} y1={(1 - w0.y) * canvasHeight} x2={w3.x * canvasWidth} y2={(1 - w3.y) * canvasHeight} stroke="var(--ga-blue-300)" stroke-width="1.5" />
                  <line x1={w1.x * canvasWidth} y1={(1 - w1.y) * canvasHeight} x2={w2.x * canvasWidth} y2={(1 - w2.y) * canvasHeight} stroke="var(--ga-blue-300)" stroke-width="1.5" />
                  <line x1={wc.x * canvasWidth} y1={(1 - wc.y) * canvasHeight} x2={w0.x * canvasWidth} y2={(1 - w0.y) * canvasHeight} stroke="var(--ga-blue-300)" stroke-width="1" opacity="0.55" />
                  <line x1={wc.x * canvasWidth} y1={(1 - wc.y) * canvasHeight} x2={w1.x * canvasWidth} y2={(1 - w1.y) * canvasHeight} stroke="var(--ga-blue-300)" stroke-width="1" opacity="0.55" />
                  <line x1={wc.x * canvasWidth} y1={(1 - wc.y) * canvasHeight} x2={w2.x * canvasWidth} y2={(1 - w2.y) * canvasHeight} stroke="var(--ga-blue-300)" stroke-width="1" opacity="0.55" />
                  <line x1={wc.x * canvasWidth} y1={(1 - wc.y) * canvasHeight} x2={w3.x * canvasWidth} y2={(1 - w3.y) * canvasHeight} stroke="var(--ga-blue-300)" stroke-width="1" opacity="0.55" />
                {:else if ($selectedLayer.layerShape?.type === 'triangle' || $selectedLayer.layerShape?.type === 'polygon') && layerShapeControlPoints.length >= 3 && warpCorners}
                  <polygon
                    points={layerShapeControlPoints.map((p) => { const w = warpPointThroughCorners(warpCorners, p.x, p.y); return `${w.x * canvasWidth},${(1 - w.y) * canvasHeight}`; }).join(' ')}
                    fill="none"
                    stroke="var(--ga-blue-300)"
                    stroke-width="2"
                    opacity={shapeWarpModeEnabled ? 1 : 0.75}
                  />
                {/if}

                {#if shapeWarpModeEnabled && warpCorners}
                  {#each layerShapeControlPoints as point, i}
                    {@const isCircleCenter = QUAD_WARP_SHAPE_TYPES.has($selectedLayer.layerShape?.type ?? '') && i === 4}
                    {@const warped = warpPointThroughCorners(warpCorners, point.x, point.y)}
                    {@const isPicked = $mappingPointSelection?.kind === 'shape-control' && $mappingPointSelection.layerId === $selectedLayer.id && $mappingPointSelection.index === i}
                    <circle
                      cx={warped.x * canvasWidth}
                      cy={(1 - warped.y) * canvasHeight}
                      r={isCircleCenter ? 7 : 10}
                      fill={isPicked ? '#00ff88' : isCircleCenter ? 'var(--ga-blue-900)' : 'var(--ga-blue-300)'}
                      stroke={isPicked ? '#ffffff' : 'var(--ga-blue-300)'}
                      stroke-width="2"
                      style="cursor: move;"
                      onmousedown={(e) => startShapeControlPointDrag(i, e)}
                    />
                  {/each}
                {/if}
              </svg>
            {/if}

          </div>
        {/if}

        <!-- Multi-select outlines for all selected layers (except primary which has WarpHandles) -->
        {#if $selectedLayerIds.length > 1}
          <div class="multi-select-overlay" style="left: {canvasOffsetX}px; top: {canvasOffsetY}px;">
            <svg width={canvasWidth} height={canvasHeight} class="multi-select-svg">
              {#each $selectedLayerIds as selId}
                {#if selId !== $selectedLayer?.id}
                  {@const selLayer = $project.layers.find(l => l.id === selId)}
                  {#if selLayer?.corners}
                    {@const tl = selLayer.corners.topLeft}
                    {@const tr = selLayer.corners.topRight}
                    {@const bl = selLayer.corners.bottomLeft}
                    {@const br = selLayer.corners.bottomRight}
                    <polygon
                      points="{tl.x * canvasWidth},{(1 - tl.y) * canvasHeight} {tr.x * canvasWidth},{(1 - tr.y) * canvasHeight} {br.x * canvasWidth},{(1 - br.y) * canvasHeight} {bl.x * canvasWidth},{(1 - bl.y) * canvasHeight}"
                      fill="rgba(76,175,80,0.06)"
                      stroke="#4CAF50"
                      stroke-width="1.5"
                      stroke-dasharray="6,3"
                    />
                  {/if}
                {/if}
              {/each}
            </svg>
          </div>
        {/if}

        <!-- Shape interaction overlay for lines layers (not on the Screens
             tab, where it sat over the screen handles) -->
        {#if $selectedLinesLayer && $leftSidebarTab !== 'screens'}
          <div
            class="shape-interaction-overlay"
            class:drawing-active={linesDrawingMode !== 'none'}
            onmousedown={(e) => {
              if (linesDrawingMode !== 'none') {
                handleLinesDrawingStart(e);
              } else if (!isDraggingVertex) {
                handleShapeClick(e);
              }
            }}
            onmousemove={(e) => {
              if (linesDrawingMode !== 'none') {
                handleLinesDrawingMove(e);
              } else if (isDraggingVertex) {
                handleVertexDrag(e);
              } else {
                handleShapeDrag(e);
              }
            }}
            onmouseup={(e) => {
              if (linesDrawingMode !== 'none') {
                handleLinesDrawingEnd(e);
              } else if (isDraggingVertex) {
                handleVertexDragEnd(e);
              } else {
                handleShapeDragEnd(e);
              }
            }}
            onmouseleave={(e) => {
              if (isDraggingVertex) handleVertexDragEnd(e);
              else handleShapeDragEnd(e);
            }}
            ondblclick={(e) => {
              if (linesDrawingMode === 'pointClick') {
                handleLinesDrawingDoubleClick(e);
              }
            }}
            oncontextmenu={(e) => {
              if (linesDrawingMode !== 'none') {
                handleLinesDrawingRightClick(e);
              }
            }}
            role="presentation"
          >
            <!-- Selection indicators and vertex handles for line elements -->
            {#if $selectedLinesLayer.linesContent}
              <svg class="shape-handles">
                {#each $selectedLinesLayer.linesContent.elements as element}
                  {@const isSelected = $selectedLinesLayer.linesContent.selectedElementId === element.id}
                  {@const drawnPoints = isSelected ? lineElementCanvasPoints(element) : element.shape.points}
                  {@const centroid = getPolygonCentroid(drawnPoints)}
                  {@const screenX = canvasToSvgX(centroid.x)}
                  {@const screenY = canvasToSvgY(centroid.y)}
                  <!-- Selection bounding box -->
                  {#if isSelected && drawnPoints.length >= 2}
                    {@const minX = Math.min(...drawnPoints.map(v => v.x))}
                    {@const maxX = Math.max(...drawnPoints.map(v => v.x))}
                    {@const minY = Math.min(...drawnPoints.map(v => v.y))}
                    {@const maxY = Math.max(...drawnPoints.map(v => v.y))}
                    <rect
                      x={canvasToSvgX(minX) - 5}
                      y={canvasToSvgY(maxY) - 5}
                      width={(maxX - minX) * canvasWidth + 10}
                      height={(maxY - minY) * canvasHeight + 10}
                      fill="none"
                      stroke="var(--ga-blue-300)"
                      stroke-width="2"
                      stroke-dasharray="5,5"
                    />
                    <!-- Center handle - draggable for moving the whole line (not when locked) -->
                    {#if !element.locked}
                    <circle
                      cx={screenX}
                      cy={screenY}
                      r="8"
                      fill="var(--ga-blue-300)"
                      stroke="#fff"
                      stroke-width="2"
                      class="center-handle"
                      style="cursor: move; pointer-events: all;"
                      onmousedown={(e) => {
                        e.stopPropagation();
                        isDraggingShape = true;
                        const coords = mouseToCanvasCoords(e);
                        dragStartPos = { x: coords.x, y: coords.y };
                        dragStartShapePos = { x: centroid.x, y: centroid.y };
                        draggedElementId = element.id;
                        dragStartCustomVertices = null;
                      }}
                    >
                      <title>Drag to move line</title>
                    </circle>
                    {/if}
                  {/if}
                {/each}

                <!-- Edit Points toggle button when line element is selected -->
                {#if $selectedLineElement && !$selectedLineElement.locked}
                  {@const centroid = getPolygonCentroid(lineElementCanvasPoints($selectedLineElement))}
                  <foreignObject
                    x={canvasToSvgX(centroid.x) - 50}
                    y={canvasToSvgY(centroid.y) + 30}
                    width="100"
                    height="28"
                  >
                    <div xmlns="http://www.w3.org/1999/xhtml" style="width: 100%; height: 100%;">
                      <button
                        class="warp-mode-btn"
                        onmousedown={(e) => e.stopPropagation()}
                        onclick={(e) => {
                          e.stopPropagation();
                          warpModeEnabled = !warpModeEnabled;
                          window.dispatchEvent(new CustomEvent('lines-mode-change', { detail: { mode: 'select' } }));
                        }}
                        style="
                          background: {warpModeEnabled ? 'rgba(0, 255, 255, 0.3)' : 'rgba(60, 60, 60, 0.9)'};
                          border: 1px solid {warpModeEnabled ? '#00ffff' : '#666'};
                          color: {warpModeEnabled ? '#00ffff' : '#aaa'};
                          padding: 4px 10px;
                          border-radius: 12px;
                          font-size: 11px;
                          cursor: pointer;
                          width: 100%;
                          font-weight: {warpModeEnabled ? 'bold' : 'normal'};
                        "
                      >{warpModeEnabled ? 'Exit Edit' : 'Edit Points'}</button>
                    </div>
                  </foreignObject>
                {/if}

                <!-- Vertex handles for selected element - ONLY when edit mode is enabled -->
                {#if $selectedLineElement && !$selectedLineElement.locked && warpModeEnabled && selectedVertices.length > 0}
                  <!-- Determine if line is closed (pointClick with closed=true) -->
                  {@const isClosedShape = $selectedLineElement.shape.type === 'pointClick' &&
                    'closed' in $selectedLineElement.shape && $selectedLineElement.shape.closed}
                  <!-- Guide: open lines must not show a closing edge. -->
                  {#if isClosedShape}
                    <polygon
                      points={selectedVertices.map(v => `${canvasToSvgX(v.x)},${canvasToSvgY(v.y)}`).join(' ')}
                      fill="none"
                      stroke="#00ffff"
                      stroke-width="1"
                      stroke-dasharray="4,4"
                      style="pointer-events: none;"
                    />
                  {:else}
                    <polyline
                      points={selectedVertices.map(v => `${canvasToSvgX(v.x)},${canvasToSvgY(v.y)}`).join(' ')}
                      fill="none"
                      stroke="#00ffff"
                      stroke-width="1"
                      stroke-dasharray="4,4"
                      style="pointer-events: none;"
                    />
                  {/if}

                  <!-- Edge midpoint handles for adding vertices -->
                  {#each selectedVertices as vertex, i}
                      {@const nextIdx = (i + 1) % selectedVertices.length}
                      {@const nextV = selectedVertices[nextIdx]}
                      {@const showEdge = isClosedShape || i < selectedVertices.length - 1}
                      {#if showEdge}
                        {@const midX = canvasToSvgX((vertex.x + nextV.x) / 2)}
                        {@const midY = canvasToSvgY((vertex.y + nextV.y) / 2)}
                        <circle
                          cx={midX}
                          cy={midY}
                          r="5"
                          fill="#333"
                          stroke="var(--ga-blue-300)"
                          stroke-width="1.5"
                          class="add-vertex-handle"
                          style="cursor: pointer; pointer-events: all; opacity: 0.7;"
                          onmousedown={(e) => { e.stopPropagation(); addVertexToShape(i); }}
                        >
                          <title>Click to add vertex</title>
                        </circle>
                        <text
                          x={midX}
                          y={midY + 3}
                          text-anchor="middle"
                          fill="var(--ga-blue-300)"
                          font-size="12"
                          font-weight="bold"
                          style="pointer-events: none;"
                        >+</text>
                      {/if}
                    {/each}

                  <!-- Vertex handles -->
                  {#each selectedVertices as vertex}
                    {@const vx = canvasToSvgX(vertex.x)}
                    {@const vy = canvasToSvgY(vertex.y)}
                    <circle
                      cx={vx}
                      cy={vy}
                      r="7"
                      fill="#00ffff"
                      stroke="#fff"
                      stroke-width="2"
                      class="vertex-handle"
                      style="cursor: move; pointer-events: all;"
                      onmousedown={(e) => handleVertexMouseDown(e, $selectedLineElement!.id, vertex.index, vertex.type)}
                      oncontextmenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (selectedVertices.length > 2) removeVertexFromShape(vertex.index);
                      }}
                    >
                      <title>Drag to move point, right-click to remove</title>
                    </circle>
                    <!-- Vertex number label -->
                    {#if selectedVertices.length <= 20}
                      <text
                        x={vx}
                        y={vy - 12}
                        text-anchor="middle"
                        fill="#00ffff"
                        font-size="12"
                        style="pointer-events: none;"
                      >
                        {vertex.index + 1}
                      </text>
                    {/if}
                  {/each}
                {/if}
              </svg>
            {/if}

            <!-- Lines drawing preview -->
            {#if isLinesDrawing && linesDrawingPoints.length > 0}
              <svg class="drawing-preview">
                <polyline
                  points={linesDrawingPoints.map(p => `${canvasToSvgX(p.x)},${canvasToSvgY(p.y)}`).join(' ')}
                  fill="none"
                  stroke="#ff00ff"
                  stroke-width="3"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
                {#if linesDrawingMode === 'pointClick'}
                  {#each linesDrawingPoints as point, i}
                    <circle
                      cx={canvasToSvgX(point.x)}
                      cy={canvasToSvgY(point.y)}
                      r="5"
                      fill="#ff00ff"
                      stroke="#fff"
                      stroke-width="2"
                    />
                    <text
                      x={canvasToSvgX(point.x)}
                      y={canvasToSvgY(point.y) - 10}
                      text-anchor="middle"
                      fill="#ff00ff"
                      font-size="13"
                    >
                      {i + 1}
                    </text>
                  {/each}
                {/if}
              </svg>
            {/if}

            {#if isDraggingShape}
              <div class="drag-hint">Dragging line...</div>
            {/if}
            {#if isDraggingVertex}
              <div class="drag-hint vertex-drag">Editing vertex...</div>
            {/if}
            {#if linesDrawingMode !== 'none'}
              <div class="drawing-mode-hint">
                {#if linesDrawingMode === 'freehand'}
                  Freehand: Click and drag to draw
                {:else if linesDrawingMode === 'pointClick'}
                  Polyline: Click to add points, double-click to finish
                {/if}
                <button class="cancel-btn" onclick={exitLinesDrawingMode}>
                  Cancel
                </button>
              </div>
            {/if}
          </div>
        {/if}

        <!-- Mask editing overlay (multi-shape bezier pen tool) -->
        {#if $selectedLayer?.mask?.enabled && $maskEditingLayerId === $selectedLayer.id && $leftSidebarTab !== 'screens'}
          {@const maskShapes = $selectedLayer.mask.shapes ?? []}
          {@const maskHasClosedShape = maskShapes.some(s => s.closed)}
          <div
            class="mask-overlay"
            class:add-mode={maskHasClosedShape && maskPenMode === 'add'}
            class:remove-mode={maskHasClosedShape && maskPenMode === 'remove'}
            onmousedown={handleMaskMouseDown}
            onmousemove={handleMaskOverlayMouseMove}
            oncontextmenu={handleMaskOverlayContextMenu}
            role="presentation"
          >
            <svg class="mask-handles" style="width: 100%; height: 100%;">
              <!-- One <path> per sub-polygon. Closed shapes get a solid stroke and
                   light fill; the in-progress (open) shape gets a dashed stroke. -->
              {#each maskShapes as shape, sIdx}
                {#if shape.points.length >= 2}
                  <path
                    d={buildMaskShapePath(shape)}
                    fill={shape.closed ? 'rgba(255, 0, 255, 0.1)' : 'none'}
                    stroke="#ff00ff"
                    stroke-width="2"
                    stroke-dasharray={shape.closed ? 'none' : '4 4'}
                  />
                {/if}
                <!-- Per-anchor handle preview lines (only for closed shapes;
                     open-shape handles get rendered after pen draft). -->
                {#if shape.closed}
                  {#each shape.points as pt, pIdx}
                    {#if pt.cpIn}
                      <line
                        x1={maskSvgX(pt)} y1={maskSvgY(pt)}
                        x2={maskSvgX(pt.cpIn)} y2={maskSvgY(pt.cpIn)}
                        stroke="#ff00ff" stroke-width="1" opacity="0.6"
                      />
                    {/if}
                    {#if pt.cpOut}
                      <line
                        x1={maskSvgX(pt)} y1={maskSvgY(pt)}
                        x2={maskSvgX(pt.cpOut)} y2={maskSvgY(pt.cpOut)}
                        stroke="#ff00ff" stroke-width="1" opacity="0.6"
                      />
                    {/if}
                  {/each}
                {/if}
                <!-- Anchor dots + indices (for ALL anchors, open or closed) -->
                {#each shape.points as pt, pIdx}
                  {@const ax = maskSvgX(pt)}
                  {@const ay = maskSvgY(pt)}
                  {@const isDragging = draggingMaskAnchor?.shapeIndex === sIdx && draggingMaskAnchor?.pointIndex === pIdx}
                  {@const isCloseTarget = !shape.closed && pIdx === 0 && shape.points.length >= 3}
                  {@const isPicked = $mappingPointSelection?.kind === 'mask-point' && $mappingPointSelection.layerId === $selectedLayer.id && $mappingPointSelection.shapeIndex === sIdx && $mappingPointSelection.index === pIdx && !$mappingPointSelection.handle}
                  <!-- First anchor of an open shape with >=3 points is the
                       "click to close" target. Bigger + yellow rim so it's
                       obvious you can click it to finish the polygon. -->
                  {#if isCloseTarget}
                    <circle
                      cx={ax} cy={ay} r="13"
                      fill="none"
                      stroke="#ffd400"
                      stroke-width="2"
                      stroke-dasharray="3 3"
                      pointer-events="none"
                    />
                  {/if}
                  <circle
                    class="mask-anchor"
                    cx={ax}
                    cy={ay}
                    r="8"
                    fill={isDragging ? '#ff00ff' : isCloseTarget ? '#ffd400' : isPicked ? '#00ff88' : '#fff'}
                    stroke={isCloseTarget ? '#ffd400' : '#ff00ff'}
                    stroke-width="2"
                    style="cursor: {isCloseTarget ? 'pointer' : 'grab'};"
                    onmousedown={(e) => handleMaskAnchorMouseDown(sIdx, pIdx, e)}
                    oncontextmenu={(e) => handleMaskAnchorRightClick(sIdx, pIdx, e)}
                    role="button"
                    tabindex="0"
                  />
                  <text
                    x={ax}
                    y={ay - 12}
                    text-anchor="middle"
                    fill="#ff00ff"
                    font-size="12"
                    font-weight="bold"
                    pointer-events="none"
                  >{pIdx + 1}</text>
                  <!-- cpIn / cpOut handle dots (only when a handle exists) -->
                  {#if pt.cpIn}
                    <circle
                      class="mask-handle"
                      cx={maskSvgX(pt.cpIn)}
                      cy={maskSvgY(pt.cpIn)}
                      r="5"
                      fill={$mappingPointSelection?.kind === 'mask-point' && $mappingPointSelection.layerId === $selectedLayer.id && $mappingPointSelection.shapeIndex === sIdx && $mappingPointSelection.index === pIdx && $mappingPointSelection.handle === 'cpIn' ? '#00ff88' : '#ff00ff'}
                      stroke="#fff"
                      stroke-width="1.5"
                      style="cursor: grab;"
                      onmousedown={(e) => handleMaskHandleMouseDown(sIdx, pIdx, 'cpIn', e)}
                      role="button"
                      tabindex="0"
                    />
                  {/if}
                  {#if pt.cpOut}
                    <circle
                      class="mask-handle"
                      cx={maskSvgX(pt.cpOut)}
                      cy={maskSvgY(pt.cpOut)}
                      r="5"
                      fill={$mappingPointSelection?.kind === 'mask-point' && $mappingPointSelection.layerId === $selectedLayer.id && $mappingPointSelection.shapeIndex === sIdx && $mappingPointSelection.index === pIdx && $mappingPointSelection.handle === 'cpOut' ? '#00ff88' : '#ff00ff'}
                      stroke="#fff"
                      stroke-width="1.5"
                      style="cursor: grab;"
                      onmousedown={(e) => handleMaskHandleMouseDown(sIdx, pIdx, 'cpOut', e)}
                      role="button"
                      tabindex="0"
                    />
                  {/if}
                {/each}
              {/each}

              <!-- Pen draft preview: in-progress anchor + handles -->
              {#if maskPenDraft}
                {@const anchorPx = maskPenDraft.anchorPx}
                {@const cpOutPx = maskPenDraft.dragPx}
                {@const cpInPx = { x: 2 * anchorPx.x - cpOutPx.x, y: 2 * anchorPx.y - cpOutPx.y }}
                <!-- Find the trailing open shape (if any) for the ghost-segment preview -->
                {@const openShapeForDraft = findOpenMaskShape(maskShapes)}
                {#if openShapeForDraft && openShapeForDraft.points.length > 0}
                  {@const lastPt = openShapeForDraft.points[openShapeForDraft.points.length - 1]}
                  {@const prevPx = { x: maskSvgX(lastPt), y: maskSvgY(lastPt) }}
                  {@const prevCpOutPx = lastPt.cpOut
                    ? { x: maskSvgX(lastPt.cpOut), y: maskSvgY(lastPt.cpOut) }
                    : prevPx}
                  <path
                    d={`M ${prevPx.x},${prevPx.y} C ${prevCpOutPx.x},${prevCpOutPx.y} ${cpInPx.x},${cpInPx.y} ${anchorPx.x},${anchorPx.y}`}
                    fill="none"
                    stroke="#ff00ff"
                    stroke-width="2"
                    stroke-dasharray={maskPenDraft.isCurve ? 'none' : '4 4'}
                    opacity="0.85"
                  />
                {/if}
                <!-- Handle bar + handle dots while in curve mode -->
                {#if maskPenDraft.isCurve}
                  <line
                    x1={cpInPx.x} y1={cpInPx.y}
                    x2={cpOutPx.x} y2={cpOutPx.y}
                    stroke="#ff00ff" stroke-width="1" opacity="0.7"
                  />
                  <circle cx={cpInPx.x} cy={cpInPx.y} r="4" fill="#ff00ff" stroke="#fff" stroke-width="1" />
                  <circle cx={cpOutPx.x} cy={cpOutPx.y} r="4" fill="#ff00ff" stroke="#fff" stroke-width="1" />
                {/if}
                <!-- Anchor preview dot, drawn last so it sits on top -->
                <circle cx={anchorPx.x} cy={anchorPx.y} r="6" fill="#fff" stroke="#ff00ff" stroke-width="2" />
              {/if}

              <!-- Add-mode edge hover indicator: green crosshair at the
                   insertion point so the user can SEE where the new anchor
                   will land before they click. -->
              {#if maskPenMode === 'add' && maskHoverEdgeIdx >= 0}
                <circle cx={maskHoverPx.x} cy={maskHoverPx.y} r="6" fill="none" stroke="#00ff88" stroke-width="2" />
                <line x1={maskHoverPx.x - 4} y1={maskHoverPx.y} x2={maskHoverPx.x + 4} y2={maskHoverPx.y} stroke="#00ff88" stroke-width="2" />
                <line x1={maskHoverPx.x} y1={maskHoverPx.y - 4} x2={maskHoverPx.x} y2={maskHoverPx.y + 4} stroke="#00ff88" stroke-width="2" />
              {/if}
            </svg>

            <!-- Pen-tool toolbar — only appears once at least one shape is
                 closed (modes only make sense for finished polygons). The
                 toolbar mirrors CustomShapeHandles' pen toolbar exactly so
                 users get the same UX between masks and custom shapes. -->
            {#if maskHasClosedShape}
              <div class="mask-pen-toolbar" role="toolbar" aria-label="Mask pen tool">
                <button
                  class="mask-pen-btn"
                  class:active={maskPenMode === 'edit'}
                  title="Select & Move"
                  onclick={(e) => { e.stopPropagation(); maskPenMode = 'edit'; }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M3 3l7.07 16.97 2.51-7.39 7.39-2.51L3 3z"/>
                  </svg>
                </button>
                <button
                  class="mask-pen-btn"
                  class:active={maskPenMode === 'add'}
                  title="Add Point — click an edge to insert"
                  onclick={(e) => { e.stopPropagation(); maskPenMode = 'add'; }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M4 20L8 4l4 10 6-2"/>
                    <line x1="16" y1="6" x2="16" y2="14"/>
                    <line x1="12" y1="10" x2="20" y2="10"/>
                  </svg>
                </button>
                <button
                  class="mask-pen-btn"
                  class:active={maskPenMode === 'remove'}
                  title="Remove Point — click an anchor to delete"
                  onclick={(e) => { e.stopPropagation(); maskPenMode = 'remove'; }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M4 20L8 4l4 10 6-2"/>
                    <line x1="12" y1="10" x2="20" y2="10"/>
                  </svg>
                </button>
                <span class="mask-pen-hint">
                  {#if maskPenMode === 'edit'}
                    Drag anchors. Right-click anchor to delete.
                  {:else if maskPenMode === 'add'}
                    Click an edge to insert a point.
                  {:else}
                    Click an anchor to remove it.
                  {/if}
                </span>
              </div>
            {/if}

            <div class="mask-hint">
              Click to add points · Drag to add curves · Right-click empty area to close shape · Right-click anchor to delete
            </div>
          </div>
        {/if}
        </div><!-- End viewport-content -->

        <!-- Drag-select box overlay: viewport-local so zoom/pan and canvas
             overlay stacking cannot hide or offset the marquee feedback. -->
        {#if isDragSelecting && dragSelectViewportStart && dragSelectViewportCurrent}
          {@const vx1 = Math.min(dragSelectViewportStart.x, dragSelectViewportCurrent.x)}
          {@const vy1 = Math.min(dragSelectViewportStart.y, dragSelectViewportCurrent.y)}
          {@const vx2 = Math.max(dragSelectViewportStart.x, dragSelectViewportCurrent.x)}
          {@const vy2 = Math.max(dragSelectViewportStart.y, dragSelectViewportCurrent.y)}
          <div class="drag-select-box" style="
            left: {vx1}px;
            top: {vy1}px;
            width: {vx2 - vx1}px;
            height: {vy2 - vy1}px;
          "></div>
        {/if}

        <!-- Viewport info overlay (outside transform so it stays fixed) -->
        <div class="viewport-info">
          {$project.width} x {$project.height}
          {#if $selectedLayer}
            | {$selectedLayer.warpMode === 'mesh' ? 'Corner + Mesh' : 'Corner Warp'}
          {/if}
          {#if linesDrawingMode !== 'none'}
            | Drawing: {linesDrawingMode}
          {/if}
        </div>

        <!-- Canvas zoom: always on hand, and Fit brings back the default view
             however far the canvas was zoomed or panned. -->
        <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
        <div class="viewport-zoom" role="group" aria-label="Canvas tools"
          onpointerdown={(e) => e.stopPropagation()} onmousedown={(e) => e.stopPropagation()}>
          {#if !canvasToolsOpen && (viewportZoom !== 1 || viewportPanX !== 0 || viewportPanY !== 0)}
            <!-- Closed but zoomed or panned: the level stays in sight, and a click fits the canvas. -->
            <button class="viewport-zoom-level viewport-zoom-fit-active" onclick={resetViewportTransform}
              title="Zoomed or moved: fit the canvas in view (Ctrl/Cmd 0)">{(viewportZoom * 100).toFixed(0)}%</button>
          {/if}
          {#if canvasToolsOpen}
          <button class="viewport-zoom-btn" onclick={() => zoomViewportStep(-1)} title="Zoom out (Ctrl/Cmd −)" aria-label="Zoom out">−</button>
          <button class="viewport-zoom-level" onclick={resetViewportTransform} title="Fit the canvas in view (Ctrl/Cmd 0)">{(viewportZoom * 100).toFixed(0)}%</button>
          <button class="viewport-zoom-btn" onclick={() => zoomViewportStep(1)} title="Zoom in (Ctrl/Cmd +)" aria-label="Zoom in">+</button>
          <button class="viewport-zoom-fit" class:viewport-zoom-fit-active={viewportZoom !== 1 || viewportPanX !== 0 || viewportPanY !== 0}
            onclick={resetViewportTransform} title="Fit the canvas in view (Ctrl/Cmd 0)">Fit</button>
          {#if $workspace === 'main'}
            <!-- Snap: dragged points snap to other layers and the canvas edges
                 (Cmd/Ctrl while dragging overrides it for one drag). Grid
                 lines join in with the grid's own Snap to grid. -->
            <button class="viewport-zoom-fit" class:viewport-toggle-on={$settings.ui.gridSettings?.snapToLayers !== false}
              aria-pressed={$settings.ui.gridSettings?.snapToLayers !== false}
              onclick={() => settings.toggleLayerSnap()}
              title="Snap points to other layers and the canvas edges. Hold {isMac ? 'Cmd' : 'Ctrl'} while dragging to move freely.">Snap</button>
            <button class="viewport-zoom-fit" class:viewport-toggle-on={$settings.ui.gridSettings?.enabled}
              aria-pressed={!!$settings.ui.gridSettings?.enabled}
              onclick={() => settings.toggleGrid()} title="Mapping grid">Grid</button>
            {#if $settings.ui.gridSettings?.enabled}
              <select class="viewport-grid-select"
                value="{$settings.ui.gridSettings?.columns || 12}x{$settings.ui.gridSettings?.rows || 12}"
                title="Grid size"
                onchange={(e) => {
                  const [c, r] = e.currentTarget.value.split('x').map(Number);
                  settings.setGridDimensions(c, r);
                }}>
                <option value="8x8">8×8</option>
                <option value="12x12">12×12</option>
                <option value="16x16">16×16</option>
                <option value="32x32">32×32</option>
                <option value="64x64">64×64</option>
              </select>
              <button class="viewport-zoom-fit" class:viewport-toggle-on={$settings.ui.gridSettings?.snapToGrid}
                aria-pressed={!!$settings.ui.gridSettings?.snapToGrid}
                onclick={() => settings.toggleSnap()} title="Snap mapping handles to the grid">Snap to grid</button>
            {/if}
          {/if}
          <button class="viewport-zoom-fit" class:viewport-toggle-on={$mappingLoupeEnabled} aria-pressed={$mappingLoupeEnabled}
            onclick={() => mappingLoupeEnabled.update((on) => !on)}
            title="Loupe: show a magnified circle of the output while you drag a point">Loupe</button>
          <button class="viewport-zoom-fit" class:viewport-toggle-on={$linkSharedCorners} aria-pressed={$linkSharedCorners}
            onclick={() => linkSharedCorners.update((on) => !on)}
            title="Linked corners: dragging a corner also moves other surfaces' corners on the same spot, so shared seams stay closed">Linked</button>
          <button class="viewport-zoom-fit" class:viewport-toggle-on={$showAllOutlines} aria-pressed={$showAllOutlines}
            onclick={() => showAllOutlines.update((on) => !on)}
            title="Show every surface's outline and name. Right-click the canvas to pick a surface under the pointer">Outlines</button>
          {#if $showAllOutlines}
            <button class="viewport-zoom-fit" class:viewport-toggle-on={$showOutlineNames} aria-pressed={$showOutlineNames}
              onclick={() => showOutlineNames.update((on) => !on)}
              title="Each surface's number and name over its outline">Names</button>
          {/if}
          {#if $surfaceTestCards.size > 0}
            <button class="viewport-zoom-fit viewport-zoom-fit-active"
              onclick={() => surfaceTestCards.set(new Set())}
              title="Turn every surface test card off">Cards off</button>
          {/if}
          {/if}
          <button class="viewport-tools-gear" class:viewport-toggle-on={canvasToolsOpen} aria-pressed={canvasToolsOpen} aria-label="Canvas tools"
            onclick={toggleCanvasTools} title={canvasToolsOpen ? 'Hide the canvas tools' : 'Canvas tools: zoom, Snap, Grid, Loupe, Linked, Outlines'}>
            <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="3"/>
              <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>
            </svg>
          </button>
        </div>

        <!-- Light Painting draw overlay (inside viewport for correct
             coordinates). Mount whenever the layer is selected — NOT
             just when drawing is enabled — so the path-edit handles
             can render in Edit mode too. The overlay panel itself
             self-disables pointer events when neither drawing nor
             path-editing is active so layer-level transform handles
             behind it keep working in normal Edit mode. -->
        {#if $selectedLightPaintingLayer && $leftSidebarTab !== 'screens'}
          <LightPaintingPanel
            overlayOnly={true}
            viewportEl={viewportEl}
            {viewportPanX}
            {viewportPanY}
            {viewportZoom}
            {viewportWidth}
            {viewportHeight}
            {canvasOffsetX}
            {canvasOffsetY}
            {canvasWidth}
            {canvasHeight}
            drawingEnabled={lpDrawingEnabled}
            spacePanActive={isSpacePressed}
            bind:isPathEditMode={lpIsPathEditMode}
            bind:pathEditTool={lpPathEditTool}
            bind:pathEditShowAllRawPoints={lpPathEditShowAllRawPoints}
          />
        {/if}
      </div>

      <!-- Right sidebar panel (always present to keep viewport size stable) -->
      {#if $vjStageEdit}
        <VJStageInspector />
      {:else}
      <div class="right-sidebar">
        {#if $selectedLinesLayer}
          <LinesPanel />
        {:else if $selectedLightPaintingLayer}
          <LightPaintingPanel
            overlayOnly={false}
            viewportEl={viewportEl}
            {viewportPanX}
            {viewportPanY}
            {viewportZoom}
            {viewportWidth}
            {viewportHeight}
            {canvasOffsetX}
            {canvasOffsetY}
            {canvasWidth}
            {canvasHeight}
            bind:drawingEnabled={lpDrawingEnabled}
            bind:isPathEditMode={lpIsPathEditMode}
            bind:pathEditTool={lpPathEditTool}
            bind:pathEditShowAllRawPoints={lpPathEditShowAllRawPoints}
          />
        {:else if $selectedAdvLightPaintingLayer}
          <AdvLightPaintingPanel />
        {:else if $selectedTextLayer}
          <div class="text-panel-sidebar">
            <TextPanel />
          </div>
        {:else if $selectedSplatLayer}
          <div class="splat-panel-sidebar">
            <SplatPanel />
          </div>
        {:else if $selectedModel3DLayer}
          <div class="model3d-panel-sidebar">
            <Model3DPanel />
          </div>
        {:else if $selectedPixelFXLayer}
          <div class="pixel-fx-panel-sidebar">
            <PixelFXPanel />
          </div>
        {:else if $selectedLayer?.type === 'map-blocks' || $activeBlock?.clip.media.kind === 'map-blocks'}
          <div class="map-blocks-panel-sidebar">
            <MapBlocksPanel />
          </div>
        {:else if $selectedGPULayer?.type === 'apparition'}
          <div class="gpu-layer-panel-sidebar">
            <ApparitionLayerPanel />
          </div>
        {:else if $selectedGPULayer}
          <div class="gpu-layer-panel-sidebar">
            <GPULayerPanel />
          </div>
        {:else if $selectedSVGLayer}
          <SVGSourceTray embedded={true} />
        {:else if $selectedGroupLayer}
          <!-- Group layer: show media tray so user can assign a shader to the group -->
          <MediaTray embedded={true} />
        {:else if $selectedMediaLayer}
          {#if hasPluginControls}
            <div class="media-sidebar-tabs">
              <div class="ga-segmented" role="group" aria-label="Plugin controls or media">
                <button
                  class="media-sidebar-tab"
                  class:active={mediaSidebarTab === 'plugin'}
                  aria-pressed={mediaSidebarTab === 'plugin'}
                  onclick={() => mediaSidebarTab = 'plugin'}
                >
                  Plugin controls
                </button>
                <button
                  class="media-sidebar-tab"
                  class:active={mediaSidebarTab === 'media'}
                  aria-pressed={mediaSidebarTab === 'media'}
                  onclick={() => mediaSidebarTab = 'media'}
                >
                  Media
                </button>
              </div>
            </div>
            {#if mediaSidebarTab === 'plugin'}
              <PluginLayerPanel source={selectedMediaSource} />
            {:else}
              <MediaTray embedded={true} />
            {/if}
          {:else}
            <MediaTray embedded={true} />
          {/if}
        {:else if $timelineRowTray}
          <!-- A Timeline row is selected (a group row is no mapping layer):
               the Media Library, to drag media onto it. -->
          <MediaTray embedded={true} />
        {/if}
      </div>
      {/if}

    </main>

    <!-- Preset Tray at bottom. In VJ MAP sub-mode it floats above the
         VJ overlay (auto-opened) so mapping presets drag into deck cells. -->
    <PresetTray
      bind:isOpen={presetTrayOpen}
      vjDragMode={vjMapPresetDragActive}
      onBeforeLoad={(duration, style, toCompositionId) => {
        // Same native crossfade the show timeline uses, on a wall clock —
        // a tray click has no timeline behind it to derive progress from.
        // Called while the OUTGOING composition is still the loaded one, so
        // `activeCompositionId` here is the side that fades away.
        compositionTransition.beginTimed(
          $project.vjMode?.activeCompositionId ?? null,
          toCompositionId,
          style,
          duration,
        );
      }}
    />

    <!-- Looks tray (slide-up panel): every Look in a row, with its settings. -->
    {#if $looksTrayOpen && !vjNativeUnderlayActive && !$vjStageEdit}<LooksTray />{/if}

    <!-- Timeline workspace: Layer Sequencer, Keyframes, Show Timeline -->
    <TimelineWorkspace interactiveStudioOpen={showInteractiveStudio} />
    <!-- Stage Presenter: deck editor and present mode -->
    <DeckEditor />
    <DeckPresentMode />
    <!-- Link to existing surface (Geometry panel, a preset's menu) -->
    <SurfaceLinkModal />

    <!-- Studio workspace: Audio Lab, Analog Synth (docked), Light Painting. -->
    {#if $workspaceView === 'studio'}<StudioTabs />{/if}

    <!-- Perform workspace: the VJ panel (full screen overlay) -->
    <PerformWorkspace
      onFileAction={(action) => {
        if (action === 'new') newComposition();
        else if (action === 'open') loadComposition();
        else if (action === 'save') saveComposition();
        else if (action === 'saveAs') saveCompositionAs();
        else if (action === 'importPresets') importPresetsFromFile();
        else if (action === 'undo') handleUndo();
        else if (action === 'redo') handleRedo();
      }}
    />

    <!-- Projection simulator remains a separate workspace. -->
    {#if $workspace === 'projection-sim'}
      <!-- Native mode: the browser canvas is a cleared underlay, so the sim
           projects the composite mirror instead — the true native output,
           including live capture sources the WebGL path could never show. -->
      <ProjectionSimulatorPanel
        sourceCanvas={nativePrimaryRenderer
          ? (projectionSimMirror?.canvas ?? null)
          : (canvasComponent?.getCanvas?.() ?? null)}
      />
    {/if}


    <!-- Offline render-to-video modal — opened from File →
         Render to Video. Owns its own progress + cancel + result
         state via the offlineRender store. -->
    {#if $rigSetupOpen}
      <RigSetupModal />
    {/if}
    <VenueRigPrompt />
    <OfflineRenderModal
      isOpen={showOfflineRender || !!$perfectLoopRequest}
      onClose={() => { showOfflineRender = false; perfectLoopRequest.set(null); }}
    />
    <VideoConverterModal
      isOpen={showVideoConverter}
      onClose={() => showVideoConverter = false}
    />
    {#if showProjectMedia}
      <ProjectMediaModal projectPath={currentProjectPath} exportProject={() => project.exportProjectJSONForSave()}
        applyProject={applyMediaRelinks} onClose={() => showProjectMedia = false} />
    {/if}
    {#if showProjectPackage && isDesktopApp}
      <ProjectPackageModal projectPath={currentProjectPath} projectName={$project.name}
        exportProject={() => project.exportProjectJSONForSave()} onClose={() => showProjectPackage = false} />
    {/if}
    {#if showIpadExport && isDesktopApp}
      <IpadExportModal projectPath={currentProjectPath} onClose={() => showIpadExport = false} />
    {/if}

    {#if layersHereMenu}
      {@const _here = layersHereMenu}
      <div class="display-menu-backdrop" onclick={() => (layersHereMenu = null)} oncontextmenu={(e) => { e.preventDefault(); layersHereMenu = null; }} role="presentation"></div>
      <div class="display-menu layers-here-menu" data-keep-layer-selection style="left:{_here.x}px; top:{_here.y}px;" role="menu">
        {#if _here.selection.length > 1}
          {@const many = ` (${_here.traceable.length})`}
          <div class="display-menu-title">{_here.selection.length} layers selected</div>
          <button class="display-menu-item here-glow" role="menuitem" onclick={() => { project.createGroupFromIds(_here.selection); layersHereMenu = null; }}>
            <span class="display-menu-check"></span>Group selected ({_here.selection.length})
          </button>
          {#if _here.traceable.length > 0}
            <button class="display-menu-item" role="menuitem" onclick={() => { project.addLinesFromLayers(_here.traceable, 'edges'); layersHereMenu = null; }}>
              <span class="display-menu-check"></span>Lines from edges{many} in a new Lines layer
            </button>
            <button class="display-menu-item" role="menuitem" onclick={() => { project.addLinesFromLayers(_here.traceable, 'outline'); layersHereMenu = null; }}>
              <span class="display-menu-check"></span>Lines from outlines{many} in a new Lines layer
            </button>
            {#each $project.layers.filter((l) => l.type === 'lines') as l (l.id)}
              <button class="display-menu-item" role="menuitem" onclick={() => { project.addLinesFromLayers(_here.traceable, 'edges', l.id); layersHereMenu = null; }}>
                <span class="display-menu-check"></span>Add edges{many} to <span class="layer-name" translate="no">{l.name}</span>
              </button>
              <button class="display-menu-item" role="menuitem" onclick={() => { project.addLinesFromLayers(_here.traceable, 'outline', l.id); layersHereMenu = null; }}>
                <span class="display-menu-check"></span>Add outlines{many} to <span class="layer-name" translate="no">{l.name}</span>
              </button>
            {/each}
          {/if}
        {/if}
        {#if _here.items.length > 0}<div class="display-menu-title">Layers here</div>{/if}
        {#each _here.items as item (item.id)}
          <div class="layers-here-row">
            <button class="display-menu-item" class:checked={$selectedLayer?.id === item.id} role="menuitem"
              onclick={() => pickLayerHere(item.id)}>
              <span class="display-menu-check">{$selectedLayer?.id === item.id ? '✓' : ''}</span>
              <span class="layer-name" translate="no">{item.name}</span>
              {#if item.locked}<span class="display-menu-dim">Locked</span>{/if}
            </button>
            <button class="layers-here-card" class:on={$surfaceTestCards.has(item.id)}
              onclick={() => toggleSurfaceTestCard(item.id)}
              title="Show a test card on this surface in the output, in place of its content">Test card</button>
          </div>
        {/each}
      </div>
    {/if}

    <!-- Display picker for the output and the sims. At the top level so it
         opens from the VJ header and Settings too, not only the mapping
         toolbar (hidden in VJ mode). -->
      {#if displayMenu}
        {@const _menu = displayMenu}
        {@const _assigned = $settings.output.displayAssignments[_menu.surface]}
        <!-- Display picker. Right-click lives on the button that launches the
             surface, so the assignment is set where you look for it rather than
             buried in Settings. -->
        <div class="display-menu-backdrop" onclick={() => (displayMenu = null)} oncontextmenu={(e) => { e.preventDefault(); displayMenu = null; }} role="presentation"></div>
        <div class="display-menu" style="left:{_menu.x}px; top:{_menu.y}px;" role="menu">
          <div class="display-menu-title">{SURFACE_LABELS[_menu.surface]} — display</div>
          <button class="display-menu-item" class:checked={_assigned == null}
            onclick={() => chooseSurfaceTarget(_menu.surface, null)}>
            <span class="display-menu-check">{_assigned == null ? '✓' : ''}</span>
            Auto
          </button>
          {#each cachedDisplays as display}
            <button class="display-menu-item" class:checked={_assigned === display.id}
              onclick={() => chooseSurfaceTarget(_menu.surface, display.id)}>
              <span class="display-menu-check">{_assigned === display.id ? '✓' : ''}</span>
              {display.name || display.label}{display.isPrimary ? ' (main)' : ''}
              <span class="display-menu-dim">{display.width}×{display.height}</span>
            </button>
          {/each}
          {#if _menu.surface !== 'liveOutput'}
            <div class="display-menu-sep"></div>
            <button class="display-menu-item" class:checked={_assigned === 'windowed'}
              onclick={() => chooseSurfaceTarget(_menu.surface, 'windowed')}>
              <span class="display-menu-check">{_assigned === 'windowed' ? '✓' : ''}</span>
              Open in window
            </button>
            <div class="display-menu-hint">
              A floating window never gives up a screen, so this can stay open
              while the show holds the projector.
            </div>
          {/if}
        </div>
      {/if}

    <!-- Welcome screen, on every launch — EULA gate removed in OSS build. -->
    {#if showWelcome && splashGone && !showLinuxGpuNotice}
      <WelcomeModal
        onClose={() => { showWelcome = false; }}
        onTour={() => onboarding.startTour()}
        onTemplates={() => onboarding.openTemplates()}
        onOpenProject={loadComposition}
      />
    {/if}

    <TemplatePicker {hasUnsavedChanges} startFresh={(name) => {
      startFreshProject(name);
      // A template is a fresh start; saving it is the user's choice.
      markAsSaved();
    }} />
    <GuidedTour />

    <!-- Update available modal — shown when user clicks the Settings update
         banner. Handles download + install + auto-quit so the user never
         has to find the installer file themselves. -->
    {#if $updateModalOpen}
      <UpdateModal open={true} onClose={() => updateModalOpen.set(false)} />
    {/if}
    <!-- Try / Buy / licence key for a locked add-on (addons/addonAccess.ts). -->
    <AddonOfferDialog />

    <!-- Studio workspace: the p5.js sketch editor and the Interactive Studio
         / phone calibration dialog. -->
    <StudioWorkspace
      {showInteractiveStudio}
      {interactiveOn}
      bind:studioPage
      bind:studioDialog
      bind:studioEditor
      {pendingPhoneCalibration}
      {studioWatchTarget}
      {closeInteractiveStudio}
      {studioEditorRevision}
      {canvasAspect}
      {studioEditorPaused}
      {studioNativeFrame}
      {studioEditorActive}
      {studioEditorScene}
      {studioPhoneScan}
      {editStudioScene}
      {studioPointer}
      {studioView}
      {studioWorldAction}
      {captureStudioScene}
      {restoreStudioAnimation}
      {studioParamRecord}
      {studioLiveValue}
      {studioAddKeyframe}
      {studioToggleTimeline}
      {studioMappingSurfaces}
      {studioEditorLayer}
      {studioTimelineId}
    />

    <!-- Settings Panel — output transforms now read from $settings.output -->
    <SettingsPanel
      isOpen={showSettings}
      onClose={() => showSettings = false}
    />
    <DataHubPanel />

    <!-- Stage designer authoring UI; Canvas owns the render viewport. -->
    {#if showStage3D}
      <Stage3DDesigner
        renderViewport={false}
        onClose={() => showStage3D = false}
      />
    {/if}

    <!-- Global learn-mode UI for MediaPipe bindings. Top-level so they
         survive Settings modal closing during a binding tap. The overlay
         outlines every bindable param; the modal stays open through the
         whole session, sticky signal picker so the user can multi-bind. -->
    <MediaPipeLearnOverlay />
    <MediaPipeLearnHUD />

    <!-- Map's bottom drawer slot (the Patch Matrix), above the status bar. -->
    {#if $workspaceView === 'map'}<BottomDrawerSlot workspace="map" />{/if}

    <!-- Footer / Status bar -->
    <footer class="statusbar" class:stage-edit-status-hidden={$vjStageEdit}>
      <div class="status-left">
      <span>Project: {$project.name}</span>
      <span>Layers: {$project.layers.length}</span>
      {#if $selectedLayer}
        <span>Selected: {$selectedLayer.name}</span>
      {/if}
      {#if outputIsOpen}
        <span class="output-status">Output: Active</span>
      {/if}
      {#if $settings.output.blackout}
        <span class="blackout-status">Blackout</span>
      {/if}
      {#if $settings.output.testPattern && $settings.output.testPattern !== 'none'}
        <span class="test-pattern-status">Test pattern: {$settings.output.testPattern}</span>
      {/if}
      </div>
      <div class="status-tabs">

      <!-- Inline tool pills — Presets and Looks live in the status bar so
           they're always visible and the tray panels open ABOVE this bar
           instead of covering it. -->
      <button
        class="status-pill"
        class:on={presetTrayOpen}
        onclick={() => presetTrayOpen = !presetTrayOpen}
        title="Presets (⌘P)"
      >
        <svg class="status-pill-icon preset-icon" width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
          <path class="ga-neon-fill" d="M4 8.4h16v10.2H4z"/>
          <path class="ga-neon-stroke" d="M4 8.4h16v10.2H4zM6.3 8.4l1.8-3h5.1l1.7 3M7.2 12h9.6M7.2 15.5h6.6"/>
        </svg>
        Presets
      </button>
      <button
        class="status-pill"
        class:on={$looksTrayOpen}
        aria-pressed={$looksTrayOpen}
        onclick={() => looksTrayOpen.update((open) => !open)}
        title="Looks: one-click beat-synced looks for your shapes"
      >
        <LooksIcon />
        Looks
      </button>
      <button
        class="status-pill"
        class:on={$layerSequencer.isOpen}
        onclick={() => layerSequencer.toggleOpen()}
        title="Sequencer (⌘B)"
      >
        <svg class="status-pill-icon sequencer-icon" width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
          <path class="ga-neon-stroke" d="M3.5 18.7h17M5.5 14.6h3.1v4.1H5.5zM10.5 8h3.1v10.7h-3.1zM15.5 11.6h3.1v7.1h-3.1z"/>
          <path class="ga-neon-stroke ga-neon-thin" d="M7.1 5.5v5.2M12.1 3.5v2.1M17.1 6.3v2.1"/>
        </svg>
        Sequencer
      </button>
      <button
        class="status-pill"
        class:on={$keyframeTrayOpen}
        onclick={() => keyframeTimeline.toggleOpen()}
        title="Keyframes (⌘K)"
      >
        <svg class="status-pill-icon keyframe-icon" width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
          <path class="ga-neon-stroke" d="M12 3.8l8.2 8.2-8.2 8.2L3.8 12z"/>
          <path class="ga-neon-fill" d="M12 8.1l3.9 3.9-3.9 3.9L8.1 12z"/>
          <path class="ga-neon-stroke ga-neon-thin" d="M2.8 21.2h18.4"/>
        </svg>
        Keyframes
      </button>
      <button
        class="status-pill"
        class:on={$showTimeline.isOpen && $showTimeline.doc !== 'timeline'}
        onclick={() => showTimeline.toggleDoc('show')}
        title="Show: presets along a timeline with music and transitions"
        data-doc-pill="show"
      >
        <svg class="status-pill-icon show-icon" width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
          <path class="ga-neon-fill" d="M2.8 4.4h8v5.2h-8zM13.2 4.4h8v5.2h-8z"/>
          <path class="ga-neon-stroke" d="M2.8 4.4h8v5.2h-8zM13.2 4.4h8v5.2h-8z"/>
          <path class="ga-neon-stroke ga-neon-thin" d="M2.8 16.4h2.4l1.4-3.4 1.8 7 1.6-5 1.2 3.2h2.2l1.3-3 1.5 5.4 1.4-4.2h2.2"/>
        </svg>
        Show
      </button>
      <button
        class="status-pill"
        class:on={$showTimeline.isOpen && $showTimeline.doc === 'timeline'}
        onclick={() => showTimeline.toggleDoc('timeline')}
        title="Timeline: every mapping piece on its own row, blocks, keyframes and looks"
        data-doc-pill="timeline"
      >
        <svg class="status-pill-icon timeline-icon" width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
          <path class="ga-neon-fill" d="M7 5.2h9v3.2H7zM4 10.4h7v3.2H4zM10 15.6h10v3.2H10z"/>
          <path class="ga-neon-stroke" d="M7 5.2h9v3.2H7zM4 10.4h7v3.2H4zM10 15.6h10v3.2H10z"/>
          <path class="ga-neon-stroke ga-neon-thin" d="M2.5 3v18"/>
        </svg>
        Timeline
      </button>
      <button class="status-pill" class:on={$patchMatrix.open} aria-pressed={$patchMatrix.open} onclick={togglePatchMatrix}
        title="Patch matrix: signals patched to parameters">
        <svg class="status-pill-icon" width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
          <path class="ga-neon-stroke" d="M4 5h16v14H4zM4 10h16M4 14.5h16M9.5 5v14M15 5v14"/>
          <path class="ga-neon-fill" d="M10.6 11h3.3v2.5h-3.3z"/>
        </svg>
        Patch
      </button>
      </div>
      <div class="status-right">
      {#if $workspaceView === 'map'}
        <!-- Hardware & Sensors, folded to its status dots (the full dock is in Perform). -->
        <HardwareDock compact />
      {/if}
      <span
        class="fps-counter"
        class:native={nativePrimaryRenderer || $nativeRendererRuntime.driverMode !== 'offline'}
        class:fps-good={$fpsStore > 50}
        class:fps-warn={$fpsStore >= 30 && $fpsStore <= 50}
        class:fps-bad={$fpsStore < 30 && $fpsStore > 0}
        title={fpsCounterTitle($nativeRendererRuntime)}
      >{fpsCounterLabel($nativeRendererRuntime, $fpsStore)}</span>
      {#if versionInfo?.hasUpdate && versionInfo.releaseUrl}
        <!-- Update available — clickable badge that opens the download page. -->
        <a
          class="version-label version-update"
          href={versionInfo.releaseUrl}
          onclick={(event) => {
            event.preventDefault();
            openExternalUrl(versionInfo?.releaseUrl || '');
          }}
          title="A newer version is available - open the download page"
        >v{appVersion} → {versionInfo.latest}</a>
      {:else}
        <span class="version-label" title="Ghost Arcade Pro {appVersion}">v{appVersion}</span>
      {/if}
      <button class="shortcut-help-btn" onclick={() => showShortcutHelp = true} title="Keyboard shortcuts (?)">?</button>
      </div>
    </footer>
  </div>

  <!-- Output Window Manager — display transforms now flow via $settings.output
       broadcast to the output window, applied via CSS on its canvas. -->
  <OutputWindow
    bind:this={outputWindow}
    bind:isOpen={outputIsOpen}
    mainEngine={canvasComponent?.getEngine()}
    onClose={() => { outputIsOpen = false; outputMode = 'embedded'; settings.setOutputWindowOpen(false); }}
  />
{/if}

<!-- Keyboard Shortcut Help Overlay -->
<ShortcutsOverlay visible={showShortcutHelp} onClose={() => showShortcutHelp = false}
  onTour={() => { showShortcutHelp = false; onboarding.startTour(); }}
  onTemplates={() => { showShortcutHelp = false; onboarding.openTemplates(); }} />

<!-- Safe Mode in-app confirm popover (replaces window.confirm) -->
<!-- Audio Lab's full studio over Mapping (VJ hosts its own). -->
<MapAudioLab />
<ConfirmPopover />
<PhoneScanInbox />
<PhoneDepthCaptureInbox offers={depthOfferList} onaccept={phone=>void acceptDepthCapture(phone)} ondecline={phone=>depthOffers.decline(phone)} />

<!-- Close Confirmation Modal -->
{#if showNewProjectModal}
  <div data-help-page="interface" class="close-modal-backdrop" onclick={newProjectCancel}>
    <div class="close-modal" onclick={(e) => e.stopPropagation()}>
      <div class="close-modal-icon">
        <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="var(--warning)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
          <polyline points="14 2 14 8 20 8"/>
          <line x1="12" y1="18" x2="12" y2="12"/>
          <line x1="9" y1="15" x2="15" y2="15"/>
        </svg>
      </div>
      <h2 class="close-modal-title">New Composition</h2>
      <p class="close-modal-desc">Start a new project? Any unsaved changes will be lost.</p>
      <div class="close-modal-actions">
        <button class="close-modal-btn btn-save" onclick={newProjectConfirm}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <line x1="12" y1="5" x2="12" y2="19"/>
            <line x1="5" y1="12" x2="19" y2="12"/>
          </svg>
          Create New
        </button>
        <button class="close-modal-btn btn-cancel" onclick={newProjectCancel}>
          Cancel
        </button>
      </div>
    </div>
  </div>
{/if}

{#if showCloseModal}
  <div data-help-page="interface" class="close-modal-backdrop" onclick={closeModalCancel}>
    <div class="close-modal" onclick={(e) => e.stopPropagation()}>
      <div class="close-modal-icon">
        <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="var(--warning)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
          <line x1="12" y1="9" x2="12" y2="13"/>
          <line x1="12" y1="17" x2="12.01" y2="17"/>
        </svg>
      </div>
      <h2 class="close-modal-title">Unsaved Changes</h2>
      <p class="close-modal-desc">{openGuardResolve
        ? 'Your project has unsaved changes that will be lost if you open another project without saving.'
        : closeModalForQuit
        ? 'Your project has unsaved changes that will be lost if you quit without saving.'
        : 'Your project has unsaved changes that will be lost if you close without saving.'}</p>
      <div class="close-modal-actions">
        <button class="close-modal-btn btn-save" onclick={closeModalSave}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/>
            <polyline points="17 21 17 13 7 13 7 21"/>
            <polyline points="7 3 7 8 15 8"/>
          </svg>
          {openGuardResolve ? 'Save & Open' : closeModalForQuit ? 'Save & Quit' : 'Save & Close'}
        </button>
        <button class="close-modal-btn btn-discard" onclick={closeModalDiscard}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="3 6 5 6 21 6"/>
            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
          </svg>
          {openGuardResolve ? 'Open Without Saving' : closeModalForQuit ? 'Quit Without Saving' : 'Close Without Saving'}
        </button>
        <button class="close-modal-btn btn-cancel" onclick={closeModalCancel}>
          Cancel
        </button>
      </div>
    </div>
  </div>
{/if}

<!-- Crash Recovery Modal. The backdrop deliberately does nothing: a stray
     click outside the dialog (easy while the app is still coming up) used to
     call discardAutosave and delete the only copy of the unsaved project.
     Only the Discard button throws it away. -->
{#if showRecoveryModal}
  <div data-help-page="interface" class="close-modal-backdrop recovery-backdrop">
    <div class="close-modal" onclick={(e) => e.stopPropagation()}>
      <div class="close-modal-icon">
        <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#4ecdc4" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="1 4 1 10 7 10"/>
          <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/>
        </svg>
      </div>
      <h2 class="close-modal-title">Recover Unsaved Project?</h2>
      <p class="close-modal-desc">An auto-saved project was found from {recoveryTimestamp}. Would you like to recover it?</p>
      <div class="close-modal-actions">
        <button class="close-modal-btn btn-recover" onclick={recoverAutosave}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="1 4 1 10 7 10"/>
            <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/>
          </svg>
          Recover
        </button>
        <button class="close-modal-btn btn-discard" onclick={discardAutosave}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="3 6 5 6 21 6"/>
            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
          </svg>
          Discard
        </button>
      </div>
    </div>
  </div>
{/if}

<!-- MIDI Edit Mode Overlay -->
<MidiOverlay />
<SignalBusUi />
<ShowPadView />
<PatternEditorHost />
<KeyboardOverlay />

<!-- Global loading overlay (blocks interaction during heavy operations) -->
<LoadingOverlay />
<ToastContainer />
<PluginPausedCards />

<!-- Director AI Agent (disabled for this release) -->

<style>
  /* CSS Variables are set dynamically by applyColorScheme() in settings.ts */
  :global(:root) {
    /* Default fallback values (Midnight Coral theme) */
    --bg-primary: #0a0a0c;
    --bg-secondary: rgba(18, 18, 22, 0.95);
    --bg-tertiary: #141418;
    --bg-overlay: rgba(0, 0, 0, 0.85);
    --accent-primary: #FF725F;
    --accent-secondary: #FF9A84;
    --accent-hover: #FF5F4C;
    --text-primary: #e8e8e8;
    --text-secondary: #a0a0a0;
    --text-muted: #666666;
    --border-primary: rgba(255, 114, 95, 0.22);
    --border-secondary: rgba(255, 255, 255, 0.06);
    --danger: #FF4757;
    --success: #2ED573;
    --warning: #FFA502;
    --ga-statusbar-height: 26px;
    --ga-bottom-dock-height: 48px;
    --ga-bottom-rail-offset: calc(var(--ga-statusbar-height) + var(--ga-bottom-dock-height));
    --ga-slider-fill: color-mix(in srgb, var(--ga-blue, #5278ff) 42%, transparent);
  }

  :global(*) {
    margin: 0;
    padding: 0;
    box-sizing: border-box;
  }

  /* Dark mode scrollbar styling */
  :global(*::-webkit-scrollbar) {
    width: 6px;
    height: 6px;
  }
  :global(*::-webkit-scrollbar-track) {
    background: transparent;
  }
  :global(*::-webkit-scrollbar-thumb) {
    background: rgba(255, 255, 255, 0.08);
    border-radius: 3px;
  }
  :global(*::-webkit-scrollbar-thumb:hover) {
    background: rgba(255, 255, 255, 0.15);
  }
  :global(*::-webkit-scrollbar-corner) {
    background: transparent;
  }

  /* Global select dropdown styling (remove stock browser arrow) */
  :global(select) {
    -webkit-appearance: none;
    appearance: none;
    background-color: #141418;
    background-image: url("data:image/svg+xml;charset=UTF-8,%3csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23666' stroke-width='2'%3e%3cpolyline points='6 9 12 15 18 9'%3e%3c/polyline%3e%3c/svg%3e");
    background-repeat: no-repeat;
    background-position: right 6px center;
    background-size: 12px;
    padding: 5px 26px 5px 8px;
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 4px;
    color: var(--text-primary, #e0e0e0);
    font-size: 12px;
    font-family: inherit;
    cursor: pointer;
    transition: border-color 0.15s, box-shadow 0.15s;
  }
  :global(select:hover) {
    border-color: rgba(255, 255, 255, 0.2);
  }
  :global(select:focus) {
    outline: none;
    border-color: #BB86FC;
    box-shadow: 0 0 0 2px rgba(187, 134, 252, 0.15);
  }
  :global(select option) {
    background: var(--bg-tertiary, #1a1a22);
    color: var(--text-primary, #e0e0e0);
    padding: 4px 8px;
  }

  /* Global button base style */
  :global(button.btn-small) {
    background: rgba(187, 134, 252, 0.1);
    border: 1px solid rgba(187, 134, 252, 0.3);
    color: #BB86FC;
    font-size: 11px;
    font-weight: 600;
    padding: 4px 10px;
    border-radius: 4px;
    cursor: pointer;
    letter-spacing: 0.3px;
    transition: all 0.15s;
  }
  :global(button.btn-small:hover) {
    background: rgba(187, 134, 252, 0.2);
    border-color: #BB86FC;
  }

  /* Global details/summary styling for premium collapsible sections */
  :global(details) {
    border-bottom: 1px solid rgba(255, 255, 255, 0.04);
  }
  :global(details summary) {
    cursor: pointer;
    font-size: var(--ga-text-eyebrow, 10px);
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    color: #999;
    padding: 8px 0 6px;
    user-select: none;
    list-style: none;
    display: flex;
    align-items: center;
    gap: 6px;
  }
  :global(details summary::-webkit-details-marker) {
    display: none;
  }
  :global(details summary::before) {
    content: '▸';
    font-size: 11px;
    color: #666;
    transition: transform 0.15s;
  }
  :global(details[open] summary::before) {
    transform: rotate(90deg);
  }
  :global(details summary:hover) {
    color: var(--text-primary, #ccc);
  }
  :global(details[open] summary) {
    color: #bbb;
  }

  /* Global text input styling */
  :global(input[type="text"]) {
    background: #141418;
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 4px;
    color: var(--text-primary, #e0e0e0);
    font-size: 12px;
    font-family: inherit;
    padding: 5px 8px;
    transition: border-color 0.15s;
  }
  :global(input[type="text"]:focus) {
    outline: none;
    border-color: #BB86FC;
    box-shadow: 0 0 0 2px rgba(187, 134, 252, 0.15);
  }

  /* Global custom checkbox styling */
  :global(input[type="checkbox"]) {
    -webkit-appearance: none;
    appearance: none;
    width: 14px;
    height: 14px;
    background: var(--bg-tertiary, #161618);
    border: 1px solid #444;
    border-radius: 3px;
    cursor: pointer;
    position: relative;
    flex-shrink: 0;
    transition: all 0.15s;
  }
  :global(input[type="checkbox"]:checked) {
    background: #BB86FC;
    border-color: #BB86FC;
  }
  :global(input[type="checkbox"]:checked::after) {
    content: '';
    position: absolute;
    left: 4px;
    top: 1px;
    width: 4px;
    height: 8px;
    border: solid #121212;
    border-width: 0 2px 2px 0;
    transform: rotate(45deg);
  }
  :global(input[type="checkbox"]:hover) {
    border-color: #BB86FC;
  }

  /* Global range slider style — v10 segmented slot + metal cap.
     Special two-handle overlays, crossfaders, and hue/color ramps keep
     their own classes so this skin doesn't flatten custom controls. */
  :global(input[type="range"]:not(.slipper):not(.epr-slipper):not(.auto-range-input):not(.xfade-fader):not(.sv-xf-range):not(.xfade-vertical-input):not(.hue-slider)) {
    --ga-range-progress: 0%;
    -webkit-appearance: none;
    appearance: none;
    width: 100%;
    height: 12px;
    border: 0;
    border-radius: 8px;
    background:
      repeating-linear-gradient(
        90deg,
        transparent 0,
        transparent calc(16.666% - 1px),
        rgba(255, 255, 255, 0.10) calc(16.666% - 1px),
        rgba(255, 255, 255, 0.10) 16.666%
      ),
      linear-gradient(
        90deg,
        var(--ga-slider-fill, color-mix(in srgb, var(--ga-blue, #5278ff) 42%, transparent)) 0 var(--ga-range-progress),
        transparent var(--ga-range-progress) 100%
      ),
      var(--ga-slot, #050607);
    box-shadow: inset 0 0 0 1px var(--ga-line-2, rgba(255, 255, 255, 0.12));
    cursor: pointer;
    outline: none;
    padding: 0;
    vertical-align: middle;
  }
  :global(input[type="range"]:not(.slipper):not(.epr-slipper):not(.auto-range-input):not(.xfade-fader):not(.sv-xf-range):not(.xfade-vertical-input):not(.hue-slider):hover) {
    box-shadow:
      inset 0 0 0 1px var(--ga-line-3, rgba(255, 255, 255, 0.20)),
      0 0 0 1px color-mix(in srgb, var(--ga-violet, #9b87f5) 18%, transparent);
  }
  :global(input[type="range"]:not(.slipper):not(.epr-slipper):not(.auto-range-input):not(.xfade-fader):not(.sv-xf-range):not(.xfade-vertical-input):not(.hue-slider):focus-visible) {
    box-shadow:
      inset 0 0 0 1px var(--ga-violet-line, rgba(155, 135, 245, 0.36)),
      0 0 0 2px color-mix(in srgb, var(--ga-violet, #9b87f5) 22%, transparent);
  }
  :global(input[type="range"]:not(.slipper):not(.epr-slipper):not(.auto-range-input):not(.xfade-fader):not(.sv-xf-range):not(.xfade-vertical-input):not(.hue-slider)::-webkit-slider-runnable-track) {
    height: 12px;
    border-radius: 8px;
    background: transparent;
  }
  :global(input[type="range"]:not(.slipper):not(.epr-slipper):not(.auto-range-input):not(.xfade-fader):not(.sv-xf-range):not(.xfade-vertical-input):not(.hue-slider)::-webkit-slider-thumb) {
    -webkit-appearance: none;
    appearance: none;
    width: 22px;
    height: 30px;
    margin-top: -9px;
    border-radius: 5px;
    border: 1px solid #050506;
    background:
      linear-gradient(
        90deg,
        transparent 0 5px,
        var(--ga-violet, #9b87f5) 5px calc(100% - 5px),
        transparent calc(100% - 5px) 100%
      ) center / 100% 2px no-repeat,
      linear-gradient(180deg, #40394f 0%, #231d30 52%, #15111d 100%);
    box-shadow:
      0 2px 5px rgba(0, 0, 0, 0.65),
      inset 0 1px 0 rgba(255, 255, 255, 0.10);
    cursor: pointer;
  }
  :global(input[type="range"]:not(.slipper):not(.epr-slipper):not(.auto-range-input):not(.xfade-fader):not(.sv-xf-range):not(.xfade-vertical-input):not(.hue-slider)::-moz-range-track) {
    height: 12px;
    background:
      repeating-linear-gradient(
        90deg,
        transparent 0,
        transparent calc(16.666% - 1px),
        rgba(255, 255, 255, 0.10) calc(16.666% - 1px),
        rgba(255, 255, 255, 0.10) 16.666%
      ),
      var(--ga-slot, #050607);
    border-radius: 8px;
    border: none;
    box-shadow: inset 0 0 0 1px var(--ga-line-2, rgba(255, 255, 255, 0.12));
  }
  :global(input[type="range"]:not(.slipper):not(.epr-slipper):not(.auto-range-input):not(.xfade-fader):not(.sv-xf-range):not(.xfade-vertical-input):not(.hue-slider)::-moz-range-progress) {
    height: 12px;
    background: var(--ga-slider-fill, color-mix(in srgb, var(--ga-blue, #5278ff) 42%, transparent));
    border-radius: 8px 0 0 8px;
  }
  :global(input[type="range"]:not(.slipper):not(.epr-slipper):not(.auto-range-input):not(.xfade-fader):not(.sv-xf-range):not(.xfade-vertical-input):not(.hue-slider)::-moz-range-thumb) {
    width: 22px;
    height: 30px;
    border-radius: 5px;
    border: 1px solid #050506;
    background:
      linear-gradient(
        90deg,
        transparent 0 5px,
        var(--ga-violet, #9b87f5) 5px calc(100% - 5px),
        transparent calc(100% - 5px) 100%
      ) center / 100% 2px no-repeat,
      linear-gradient(180deg, #40394f 0%, #231d30 52%, #15111d 100%);
    box-shadow:
      0 2px 5px rgba(0, 0, 0, 0.65),
      inset 0 1px 0 rgba(255, 255, 255, 0.10);
    cursor: pointer;
  }
  :global(input[type="range"]:not(.slipper):not(.epr-slipper):not(.auto-range-input):not(.xfade-fader):not(.sv-xf-range):not(.xfade-vertical-input):not(.hue-slider):disabled) {
    cursor: not-allowed;
    opacity: 0.45;
  }

  .app {
    display: flex;
    flex-direction: column;
    height: 100vh;
    background: var(--ga-void, var(--bg-primary));
    color: var(--ga-ink-0, var(--text-primary));
    font-family: var(--ga-font-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif);
    font-size: 14px;
    -webkit-font-smoothing: antialiased;
  }
  .app.native-primary-presenter {
    background: transparent;
  }

  /* Solid backdrop behind the whole UI so gaps between panels never show the
     apps behind the transparent window; the hole is where the native preview
     is attached (see lib/ui/nativePreviewHole.ts). */
  .native-backdrop {
    position: fixed;
    inset: 0;
    z-index: -1;
    pointer-events: none;
    background: var(--ga-void, var(--bg-primary, #0a0908));
  }
  :global(html.native-preview-hole) .native-backdrop {
    -webkit-mask-image: linear-gradient(#000, #000), linear-gradient(#000, #000);
    -webkit-mask-size: 100% 100%, var(--native-hole-w) var(--native-hole-h);
    -webkit-mask-position: 0 0, var(--native-hole-x) var(--native-hole-y);
    -webkit-mask-repeat: no-repeat;
    -webkit-mask-composite: xor;
    mask-composite: exclude;
  }

  .mac-window-titlebar {
    flex: 0 0 30px;
    width: 100%;
    background: #20262a;
    border-bottom: 1px solid #30373c;
    -webkit-app-region: drag;
    user-select: none;
    position: relative;
    z-index: 2000;
  }
  /* The strip above is a window-drag region, and Chromium hands every press
     inside a drag region to the window, whatever is drawn on top. Menus,
     popovers and dialogs that reach into it carve themselves out, so they
     can be clicked there. */
  :global(:is([role="dialog"], [aria-modal="true"], [class*="modal"], [class*="backdrop"], [class*="popover"], [class*="dropdown"], [class*="popup"], .ctx-menu, .context-menu, .display-menu, .tray-context-menu, .sv-ctx-menu)) {
    -webkit-app-region: no-drag;
  }

  /* Toolbar — uses theme tokens with the legacy accent vars as
     fallback so existing component CSS keeps working before each
     panel is migrated to the new system. */
  /* Frameless (transparent underlay) window: the toolbar acts as the title bar.
     Deliberately NOT `-webkit-app-region: drag` — Chromium handles input over
     drag regions in the browser process, which makes the window un-double-
     clickable (the renderer never sees the event). The move is driven from the
     main process instead, so drag AND double-click-to-maximize both work. */
  .toolbar.frameless-drag {
    cursor: default;
    user-select: none;
  }

  .win-controls {
    display: flex;
    align-items: center;
    gap: 2px;
    margin-left: 6px;
  }
  .win-ctl {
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
  .win-ctl:hover {
    background: rgba(255, 255, 255, 0.08);
    color: #fff;
  }
  .win-ctl.win-close:hover {
    background: #e81123;
    color: #fff;
  }

  .toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 14px;
    background: var(--ga-bar, var(--bg-secondary));
    backdrop-filter: blur(12px);
    border-bottom: 1px solid var(--ga-line-2, var(--border-secondary));
    height: var(--ga-bar-h);
    position: relative;
    z-index: 1000;
    font-family: var(--ga-font-ui, inherit);
  }

  .toolbar-left {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  /* fitToolbar (lib/utils/toolbarFit.ts) measures the groups at full size
     with tb-measuring on (the centre buttons at their own width rather than
     stretched over the spare room) and holds transitions with tb-still until
     the buttons are stretched again. */
  .toolbar:global(.tb-still) :global(*) {
    transition: none !important;
  }
  .toolbar:global(.tb-measuring) .toolbar-center > :global(*) {
    flex-grow: 0 !important;
  }

  /* A label that changes (Output, Mobile) keeps the width of its longest
     form: every form sits in the same grid cell, the unused ones hidden. */
  .tb-swap {
    display: inline-grid;
    justify-items: center;
  }
  .tb-swap > :global(*) {
    grid-area: 1 / 1;
  }
  .tb-swap > :global(.tb-swap-off) {
    visibility: hidden;
  }

  .header-logo {
    height: 28px;
    width: auto;
    margin-right: 12px;
    border-radius: 6px;
  }

  .version {
    font-size: 12px;
    color: #555;
    background: rgba(255, 255, 255, 0.04);
    padding: 2px 6px;
    border-radius: 3px;
  }

  /* ─── Integrated-GPU warning banner ───────────────────────────── */
  .gpu-warning-banner {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 16px;
    background: linear-gradient(90deg, rgba(245, 158, 11, 0.18), rgba(245, 158, 11, 0.08));
    border-bottom: 1px solid rgba(245, 158, 11, 0.35);
    color: #fde68a;
    font-size: 13px;
    line-height: 1.4;
  }
  .gpu-warning-icon { flex: 0 0 auto; color: #fbbf24; display: flex; align-items: center; }
  .gpu-warning-body { flex: 1 1 auto; display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 10px; }
  .gpu-warning-body strong { color: #fef3c7; }
  .gpu-warning-detail { color: #fde68a; opacity: 0.9; }
  .gpu-warning-detail code {
    font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace);
    font-size: 12px;
    background: rgba(0, 0, 0, 0.25);
    padding: 1px 5px;
    border-radius: 3px;
    color: #fef3c7;
  }
  .gpu-warning-link { color: #fbbf24; text-decoration: underline; font-weight: 600; }
  .gpu-warning-link:hover { color: #fde68a; }
  .gpu-warning-actions { flex: 0 0 auto; display: flex; gap: 6px; }
  .gpu-warning-dismiss {
    background: rgba(0, 0, 0, 0.25);
    color: #fef3c7;
    border: 1px solid rgba(245, 158, 11, 0.35);
    border-radius: 4px;
    padding: 4px 10px;
    font-size: 12px;
    cursor: pointer;
    transition: background 0.15s, border-color 0.15s;
  }
  .gpu-warning-dismiss:hover { background: rgba(0, 0, 0, 0.4); border-color: rgba(245, 158, 11, 0.55); }
  .gpu-warning-dismiss.persist { background: rgba(245, 158, 11, 0.18); }
  .gpu-warning-dismiss.persist:hover { background: rgba(245, 158, 11, 0.3); }

  .gpu-indicator {
    height: 32px;
    padding: 0 12px;
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 2px);
    background: var(--ga-card, #13161c);
    color: var(--ga-ink-1, #9aa0ac);
    font-family: var(--ga-font-mono, ui-monospace, monospace);
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.02em;
    cursor: default;
    display: inline-flex;
    align-items: center;
    gap: 7px;
    white-space: nowrap;
  }
  .gpu-indicator.integrated {
    color: var(--warning, #fbbf24);
    background: rgba(245, 158, 11, 0.10);
    border-color: rgba(245, 158, 11, 0.35);
  }
  .gpu-indicator.native {
    color: var(--ga-neon-cyan, #5ce1e6);
    background: rgba(92, 225, 230, 0.08);
    border-color: rgba(92, 225, 230, 0.32);
  }
  .gpu-indicator.native-ready {
    color: var(--ga-green, #46d18a);
    background: rgba(70, 209, 138, 0.09);
    border-color: rgba(70, 209, 138, 0.36);
  }
  .gpu-indicator.native-active {
    color: #061014;
    background: linear-gradient(90deg, #46d18a, #5ce1e6);
    border-color: rgba(92, 225, 230, 0.70);
    box-shadow: 0 0 14px rgba(92, 225, 230, 0.22);
  }
  .gpu-indicator.native-blocked {
    color: #ffd36e;
    background: rgba(255, 211, 110, 0.10);
    border-color: rgba(255, 211, 110, 0.38);
  }
  .gpu-indicator.native-diagnostic {
    color: #ffd36e;
    background: rgba(255, 211, 110, 0.10);
    border-color: rgba(255, 211, 110, 0.38);
  }
  .gpu-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--ga-green, #46d18a);
    box-shadow: 0 0 7px rgba(70, 209, 138, 0.6);
    display: inline-block;
  }
  .gpu-indicator.integrated .gpu-dot {
    background: #ff9800;
    animation: gpu-pulse 1.5s ease-in-out infinite;
  }
  .gpu-indicator.native .gpu-dot {
    background: currentColor;
    box-shadow: 0 0 8px currentColor;
  }
  @keyframes gpu-pulse {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.3; }
  }

  /* File Menu Dropdown */
  .file-menu-container {
    position: relative;
  }

  .file-menu-btn {
    display: flex;
    align-items: center;
    gap: 7px;
    height: 32px;
    padding: 0 12px;
    background: var(--ga-card, #13161c);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 2px);
    color: var(--ga-ink-1, #9aa0ac);
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.15s;
    white-space: nowrap;
  }

  .file-menu-btn:hover,
  .file-menu-btn.active {
    background: var(--ga-card, #13161c);
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.2));
    color: var(--ga-ink-0, #eef0f4);
  }

  .file-menu-btn svg {
    width: 10px;
    height: 10px;
    transition: transform 0.15s;
  }

  .file-menu-btn.active svg {
    transform: rotate(180deg);
  }

  .file-menu-dropdown {
    position: absolute;
    top: 100%;
    left: 16px;
    margin-top: 4px;
    background: color-mix(in srgb, var(--ga-card, #13161c) 94%, transparent);
    backdrop-filter: blur(20px);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-soft, 7px);
    box-shadow: 0 8px 32px rgba(0, 0, 0, 0.6);
    min-width: 200px;
    z-index: 1000;
    /* Short windows: fitMenuHeight sets the exact max-height; the menu
       scrolls past it rather than running off the bottom. */
    max-height: calc(100vh - 96px);
    overflow-x: hidden;
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .menu-item {
    display: flex;
    align-items: center;
    width: 100%;
    padding: 8px 12px;
    background: transparent;
    border: none;
    color: var(--ga-ink-1, #9aa0ac);
    font-size: 13px;
    cursor: pointer;
    transition: background 0.1s;
    text-align: left;
  }

  .menu-item:hover:not(:disabled) {
    background: var(--ga-violet-soft, rgba(155, 135, 245, 0.10));
    color: var(--ga-ink-0, #eef0f4);
  }

  .menu-item:disabled {
    color: #444;
    cursor: not-allowed;
  }

  .menu-icon {
    width: 16px;
    height: 16px;
    margin-right: 10px;
    flex-shrink: 0;
    color: #666;
  }

  .menu-item:hover:not(:disabled) .menu-icon {
    color: var(--ga-violet, #9b87f5);
  }

  .menu-label {
    flex: 1;
  }

  .menu-shortcut {
    font-family: var(--ga-font-mono, ui-monospace, monospace);
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-2);
    margin-left: 16px;
  }

  .menu-separator {
    height: 1px;
    background: var(--ga-line-1);
    margin: 4px 0;
  }

  .menu-section-label {
    padding: 6px 12px 4px;
    font-size: var(--ga-text-eyebrow, 10px);
    text-transform: uppercase;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    color: var(--ga-ink-2);
    font-weight: 700;
  }

  .menu-item-recent .menu-label {
    font-size: 13px;
  }

  .menu-label-truncate {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 240px;
  }

  .menu-item-small .menu-label {
    font-size: 12px;
    color: rgba(255, 255, 255, 0.55);
  }

  .vj-preset-save {
    display: flex;
    gap: 6px;
    margin-left: 16px;
    padding-left: 16px;
    border-left: 1px solid rgba(255, 255, 255, 0.06);
    align-items: center;
  }

  .vj-preset-input {
    height: 32px;
    background: var(--ga-slot, #050607);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    color: var(--ga-ink-1, #9aa0ac);
    padding: 0 12px;
    border-radius: var(--ga-r-hard, 2px);
    font-size: 13px;
    width: 140px;
    transition: all 0.15s;
  }

  .vj-preset-input:focus {
    outline: none;
    border-color: var(--ga-violet-line, rgba(155, 135, 245, 0.36));
    box-shadow: 0 0 0 2px var(--ga-violet-soft, rgba(155, 135, 245, 0.10));
  }

  .vj-preset-btn {
    height: 32px;
    background: var(--ga-coral, #ff6f5e);
    border: none;
    color: #23110c;
    padding: 0 13px;
    border-radius: var(--ga-r-soft, 7px);
    font-size: 13px;
    font-weight: 700;
    cursor: pointer;
    transition: all 0.15s;
    white-space: nowrap;
  }

  .vj-preset-btn:hover {
    filter: brightness(1.06);
  }

  .vj-preset-btn:active {
    transform: scale(0.98);
  }

  .toolbar-center {
    display: flex;
    align-items: center;
    gap: 10px;
    position: relative;
    flex: 1;
    justify-content: center;
    min-width: 0;
  }
  /* No empty stretches: the five main buttons share whatever room is left
     between the menu on the left and the controls on the right. */
  .toolbar .toolbar-center {
    margin: 0 10px;
  }
  .toolbar .toolbar-center > :is(button, .output-btn, .sim-launch-btn) {
    flex: 1 1 auto;
    justify-content: center;
  }
  .outputs-slot { display: inline-flex; flex: 0 0 auto; }
  /* Record and its source menu are one control: joined, same outline. */
  .rec-split {
    display: flex;
    align-items: stretch;
  }
  .rec-split :global(.rec-source) {
    align-self: stretch;
  }
  .rec-split:has(:global(.rec-source)) :global(.rec-btn) {
    border-top-right-radius: 0 !important;
    border-bottom-right-radius: 0 !important;
  }
  .rec-split :global(.rec-source-toggle) {
    width: 22px;
    height: 100%;
    border-color: rgba(255, 68, 56, 0.4);
  }
  /* Every control keeps its full size; the bar as a whole scales (toolbarFit.ts). */
  .toolbar :is(.toolbar-left, .toolbar-center, .toolbar-right, .toolbar-mode) > * {
    flex-shrink: 0;
  }
  .toolbar :is(button, .tb-label, .tb-swap) {
    white-space: nowrap;
  }

  /* Display picker (right-click on the output buttons). */
  .layers-here-row {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .layers-here-menu .here-glow {
    background: var(--ga-selection-line);
    color: #fff;
    animation: here-group-glow 1.6s ease-in-out infinite;
  }
  @keyframes here-group-glow {
    0%, 100% { box-shadow: 0 0 0 0 var(--ga-blue-a28); }
    50% { box-shadow: 0 0 10px 2px var(--ga-blue-a45); }
  }
  @media (prefers-reduced-motion: reduce) { .layers-here-menu .here-glow { animation: none; } }
  .layers-here-row .display-menu-item {
    flex: 1;
    min-width: 0;
  }
  .layers-here-card {
    flex: none;
    padding: 3px 8px;
    border-radius: 4px;
    border: 1px solid var(--ga-border, rgba(255, 255, 255, 0.14));
    background: transparent;
    color: inherit;
    font-size: 11px;
    opacity: 0.75;
    cursor: pointer;
  }
  .layers-here-card:hover {
    opacity: 1;
  }
  .layers-here-card.on {
    opacity: 1;
    border-color: var(--ga-selection-line, #4d9bff);
    color: var(--ga-selection-line, #4d9bff);
  }
  .display-menu-backdrop {
    position: fixed;
    inset: 0;
    z-index: 200100;
  }
  .display-menu {
    position: fixed;
    z-index: 200101;
    min-width: 230px;
    padding: 6px;
    background: #14161c;
    border: 1px solid var(--ga-blue-mute-800);
    border-radius: 6px;
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
    font-size: 12px;
  }
  .display-menu-title {
    padding: 5px 8px 7px;
    color: #7d8595;
    font-size: var(--ga-text-eyebrow, 10px);
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    text-transform: uppercase;
  }
  .display-menu-item {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    padding: 6px 8px;
    background: none;
    border: 0;
    border-radius: 4px;
    color: #d7dbe4;
    text-align: left;
    cursor: pointer;
  }
  .display-menu-item:hover { background: var(--ga-blue-mute-800); }
  .display-menu-item.checked { color: #fff; }
  .display-menu-check {
    width: 10px;
    color: var(--ga-blue-300);
  }
  .display-menu-dim {
    margin-left: auto;
    color: #6c7484;
    font-size: 10px;
  }
  .display-menu-sep {
    height: 1px;
    margin: 5px 4px;
    background: var(--ga-blue-mute-800);
  }
  .display-menu-hint {
    padding: 4px 8px 6px;
    color: #6c7484;
    font-size: 10px;
    line-height: 1.4;
  }

  .output-btn {
    height: var(--ga-bar-control-h);
    background: var(--ga-card, #13161c);
    color: var(--ga-ink-1, #9aa0ac);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    padding: 0 13px;
    border-radius: var(--ga-r-hard, 2px);
    cursor: pointer;
    font-size: 13px;
    font-weight: 600;
    transition: all 0.15s;
    display: inline-flex;
    align-items: center;
    gap: 7px;
    white-space: nowrap;
  }

  .output-btn:hover {
    background: var(--ga-card, #13161c);
    color: var(--ga-ink-0, #eef0f4);
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.20));
  }

	  .output-btn.active {
	    background: var(--ga-violet-soft, rgba(155, 135, 245, 0.10));
	    color: var(--ga-violet, #9b87f5);
	    border-color: var(--ga-violet-line, rgba(155, 135, 245, 0.36));
	  }

	  .sim-launch-btn {
	    padding: 0 12px;
	    font-weight: 700;
	  }

	  .sim-launch-icon {
	    flex: 0 0 auto;
	    stroke: currentColor;
	    stroke-width: 1.8;
	    stroke-linecap: round;
	    stroke-linejoin: round;
	  }

	  .sim-launch-icon {
	    width: 17px;
	    height: 17px;
	  }

	  .stage-sim-btn:hover,
	  .stage-sim-btn.active,
	  .stage-edit-btn:hover,
	  .stage-edit-btn.active {
	    background: var(--ga-blue-a08);
	    border-color: var(--ga-blue-a45);
	    color: var(--ga-blue-200);
	  }

	  .map-sim-btn:hover,
	  .map-sim-btn.active {
	    background: rgba(245, 158, 11, 0.12);
	    border-color: rgba(245, 158, 11, 0.42);
	    color: #fbbf24;
	  }

	  .output-btn.settings-btn {
	    padding: 6px 10px;
	    font-size: 14px;
	  }

  .output-settings-popover {
    position: absolute;
    top: 100%;
    left: 50%;
    transform: translateX(-50%);
    background: rgba(18, 18, 26, 0.95);
    backdrop-filter: blur(20px);
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-radius: 10px;
    padding: 12px;
    margin-top: 8px;
    min-width: 240px;
    z-index: 1000;
    box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5);
  }

  .output-settings-popover .settings-header {
    font-weight: 700;
    font-size: var(--ga-text-eyebrow, 10px);
    color: var(--accent-primary);
    margin-bottom: 12px;
    text-transform: uppercase;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
  }

  .output-settings-popover .settings-section {
    margin-bottom: 12px;
  }

  .output-settings-popover .settings-section:last-child {
    margin-bottom: 0;
  }

  .output-settings-popover .settings-section > label {
    display: block;
    font-size: 12px;
    color: #777;
    margin-bottom: 6px;
  }

  .output-settings-popover .rotation-buttons {
    display: flex;
    gap: 4px;
  }

  .output-settings-popover .rotation-buttons button {
    flex: 1;
    background: rgba(255, 255, 255, 0.04);
    color: #999;
    border: 1px solid transparent;
    padding: 6px 8px;
    border-radius: 6px;
    font-size: 12px;
    cursor: pointer;
  }

  .output-settings-popover .rotation-buttons button:hover {
    background: rgba(255, 255, 255, 0.08);
    color: var(--text-primary, #eee);
  }

  .output-settings-popover .rotation-buttons button.active {
    background: rgba(187, 134, 252, 0.12);
    color: var(--accent-primary);
    border: 1px solid rgba(187, 134, 252, 0.3);
  }

  .output-settings-popover .crop-controls {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .output-settings-popover .crop-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .output-settings-popover .crop-row span {
    font-size: 12px;
    color: #777;
    min-width: 20px;
  }

  .output-settings-popover .crop-row span.value {
    min-width: 35px;
    text-align: right;
  }

  .output-settings-popover .crop-row input[type="range"] {
    flex: 1;
    height: 4px;
    background: rgba(255, 255, 255, 0.06);
    border-radius: 2px;
    cursor: pointer;
  }

  .output-settings-popover .reset-crop {
    background: rgba(255, 255, 255, 0.04);
    color: #999;
    border: none;
    padding: 6px 12px;
    border-radius: 6px;
    font-size: 12px;
    cursor: pointer;
    margin-top: 4px;
  }

  .output-settings-popover .reset-crop:hover {
    background: rgba(255, 255, 255, 0.08);
    color: var(--text-primary, #eee);
  }

  .output-settings-popover .cursor-toggle {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    color: #bbb;
    cursor: pointer;
  }

  .output-settings-popover .cursor-toggle input[type="checkbox"] {
    cursor: pointer;
  }

  .output-settings-popover .cursor-hint {
    font-size: 11px;
    color: #555;
    margin-top: 4px;
  }

  .toolbar-right {
    display: flex;
    align-items: center;
    gap: 10px;
    position: relative;
  }

  /* The mode switch (and the window controls) at the far right, never scaled,
     at the same place as in the VJ header. */
  .toolbar-mode {
    display: flex;
    align-items: center;
    /* The VJ header's right-column gap, so the switch lands at the same x. */
    gap: 6px;
    flex: 0 0 auto;
    margin-left: var(--ga-bar-group-gap, 14px);
  }

  /* Recording button in header */
  /* Icon-only record button — the dot alone reads as "record" and keeps
     the header tight next to VJ / STAGE. */
  .rec-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    background: transparent;
    border: 1px solid rgba(255, 68, 56, 0.4);
    color: var(--ga-rec, #ff4438);
    padding: 0;
    border-radius: var(--ga-r-hard, 2px);
    font-size: 14px;
    line-height: 1;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.15s;
  }

  .rec-btn:hover {
    background: rgba(255, 68, 56, 0.10);
    border-color: rgba(255, 68, 56, 0.55);
  }

  .stop-rec-btn {
    height: 32px;
    background: var(--ga-rec, #ff4438);
    border: none;
    color: #fff;
    padding: 0 12px;
    border-radius: var(--ga-r-soft, 7px);
    font-size: 13px;
    font-weight: 700;
    cursor: pointer;
  }

  .stop-rec-btn:hover {
    filter: brightness(1.08);
  }

  .recording-indicator {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .rec-dot {
    width: 8px;
    height: 8px;
    background: var(--ga-rec, #ff4438);
    border-radius: 50%;
    animation: header-blink 1s infinite;
  }

  @keyframes header-blink {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.3; }
  }

  .rec-time {
    font-size: 12px;
    font-weight: 600;
    color: var(--ga-rec, #ff4438);
    font-family: var(--ga-font-mono, ui-monospace, monospace);
    /* The timer ticks every second; a fixed width keeps the bar still. */
    display: inline-block;
    min-width: 5ch;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  /* Freeze button in header */
  .freeze-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 34px;
    height: 32px;
    background: var(--ga-card, #13161c);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    color: var(--ga-ink-1, #9aa0ac);
    border-radius: var(--ga-r-hard, 2px);
    cursor: pointer;
    transition: all 0.15s;
  }

  .freeze-btn:hover {
    background: var(--ga-card, #13161c);
    color: var(--ga-ink-0, #eef0f4);
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.20));
  }

  .freeze-btn.active {
    background: var(--ga-blue-soft, var(--ga-blue-a28));
    border-color: var(--ga-blue-line, var(--ga-blue-a08));
    color: var(--ga-blue, #5278ff);
    box-shadow: none;
  }

  .freeze-btn.active:hover {
    background: var(--ga-blue-soft, var(--ga-blue-a28));
    color: var(--ga-blue, #5278ff);
  }

  /* Blackout button */
  .blackout-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 34px;
    height: 32px;
    background: var(--ga-card, #13161c);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    color: var(--ga-ink-1, #9aa0ac);
    border-radius: var(--ga-r-hard, 2px);
    cursor: pointer;
    transition: all 0.15s;
  }
  .blackout-btn:hover {
    background: var(--ga-card, #13161c);
    color: var(--ga-ink-0, #eef0f4);
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.20));
  }
  .blackout-btn.active {
    background: rgba(255, 68, 56, 0.10);
    border-color: rgba(255, 68, 56, 0.55);
    color: var(--ga-rec, #ff4438);
    box-shadow: none;
    animation: blackout-pulse 1.5s ease-in-out infinite;
  }
  @keyframes blackout-pulse {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.7; }
  }

  /* Test pattern button — same shape/size as blackout. Pulses orange
     when ON so the user can never wonder why their content isn't
     showing. Distinct color from blackout's red so the two states are
     unmistakable at a glance. */
  .testpattern-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 34px;
    height: 32px;
    background: var(--ga-card, #13161c);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    color: var(--ga-ink-1, #9aa0ac);
    border-radius: var(--ga-r-hard, 2px);
    cursor: pointer;
    transition: all 0.15s;
  }
  .testpattern-btn:hover {
    background: var(--ga-card, #13161c);
    color: var(--ga-ink-0, #eef0f4);
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.20));
  }
  .testpattern-btn.active {
    background: rgba(245, 158, 11, 0.14);
    border-color: rgba(245, 158, 11, 0.50);
    color: #fbbf24;
    box-shadow: none;
    animation: testpattern-pulse 1.2s ease-in-out infinite;
  }
  @keyframes testpattern-pulse {
    0%, 100% {
      box-shadow: 0 0 8px rgba(255, 165, 0, 0.4);
      background: rgba(255, 165, 0, 0.18);
    }
    50% {
      box-shadow: 0 0 18px rgba(255, 165, 0, 0.85), 0 0 4px rgba(255, 200, 80, 0.6) inset;
      background: rgba(255, 165, 0, 0.32);
    }
  }

  /* Screenshot button in header */
  .screenshot-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 34px;
    height: 32px;
    background: var(--ga-card, #13161c);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    color: var(--ga-ink-1, #9aa0ac);
    border-radius: var(--ga-r-hard, 2px);
    cursor: pointer;
    transition: all 0.15s;
  }

  .screenshot-btn:hover {
    background: var(--ga-card, #13161c);
    color: var(--ga-ink-0, #eef0f4);
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.20));
  }

  .screenshot-btn:active {
    background: var(--ga-coral-soft, rgba(255, 111, 94, 0.11));
    color: var(--ga-coral, #ff6f5e);
    border-color: var(--ga-coral-line, rgba(255, 111, 94, 0.4));
  }

  /* Mic/Audio toggle button in header */
  .mic-btn {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 28px;
    background: rgba(255, 255, 255, 0.06);
    border: 1px solid rgba(255, 255, 255, 0.12);
    color: #a0a0a0;
    border-radius: 6px;
    cursor: pointer;
    transition: all 0.15s;
  }

  .mic-btn:hover {
    background: rgba(255, 255, 255, 0.12);
    color: var(--text-primary, #e8e8e8);
    border-color: rgba(255, 255, 255, 0.2);
  }

  .mic-btn.active {
    background: rgba(46, 213, 115, 0.15);
    border-color: rgba(46, 213, 115, 0.4);
    color: #2ED573;
    box-shadow: 0 0 8px rgba(46, 213, 115, 0.2);
  }

  .mic-btn.active:hover {
    background: rgba(46, 213, 115, 0.25);
    color: #5AE08C;
  }

  .mic-active-dot {
    position: absolute;
    top: 2px;
    right: 2px;
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: #2ED573;
    box-shadow: 0 0 6px #2ED57380;
    animation: mic-pulse 1.5s infinite;
  }

  /* Mic main button + device-picker chevron grouped as a single visual unit */
  .mic-btn-group {
    position: relative;
    display: inline-flex;
    align-items: stretch;
  }
  .mic-btn-group .mic-btn-main {
    border-top-right-radius: 0;
    border-bottom-right-radius: 0;
    border-right: none;
  }
  .mic-btn-group .mic-btn-chevron {
    width: 16px;
    border-top-left-radius: 0;
    border-bottom-left-radius: 0;
    padding: 0;
    color: #808080;
  }
  .mic-btn-group .mic-btn-chevron:hover {
    color: var(--text-primary, #e8e8e8);
  }

  .mic-picker {
    position: absolute;
    top: calc(100% + 4px);
    right: 0;
    min-width: 220px;
    max-width: 320px;
    background: #1a1a1a;
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 6px;
    padding: 6px;
    box-shadow: 0 6px 24px rgba(0, 0, 0, 0.5);
    z-index: 1000;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .mic-picker-label {
    font-size: var(--ga-text-eyebrow, 10px);
    font-weight: 700;
    color: #808080;
    text-transform: uppercase;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    padding: 4px 8px 2px;
  }
  .mic-picker-item {
    text-align: left;
    font-size: 13px;
    color: #d0d0d0;
    background: transparent;
    border: 1px solid transparent;
    padding: 6px 8px;
    border-radius: 4px;
    cursor: pointer;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .mic-picker-item:hover {
    background: rgba(255, 255, 255, 0.06);
    color: #ffffff;
  }
  .mic-picker-item.selected {
    background: rgba(46, 213, 115, 0.12);
    border-color: rgba(46, 213, 115, 0.3);
    color: #2ED573;
  }
  .mic-picker-empty {
    padding: 8px;
    font-size: 12px;
    color: #707070;
    font-style: italic;
  }
  .mic-picker-hint {
    margin-top: 4px;
    padding: 6px 8px;
    border-top: 1px solid rgba(255, 255, 255, 0.08);
    font-size: 11px;
    color: #808080;
    line-height: 1.4;
  }

  .mic-label {
    position: absolute;
    bottom: -1px;
    left: 50%;
    transform: translateX(-50%);
    font-size: 9px;
    font-weight: 700;
    color: #2ED573;
    letter-spacing: 0.5px;
  }

  @keyframes mic-pulse {
    0%, 100% { opacity: 1; box-shadow: 0 0 6px #2ED57380; }
    50% { opacity: 0.6; box-shadow: 0 0 3px #2ED57340; }
  }

  .settings-btn {
    width: var(--ga-bar-control-h);
    height: var(--ga-bar-control-h);
    background: var(--ga-card, #13161c);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    color: var(--ga-ink-1, #9aa0ac);
    padding: 0;
    border-radius: var(--ga-r-hard, 2px);
    cursor: pointer;
    transition: all 0.15s;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .settings-btn:hover {
    background: var(--ga-card, #13161c);
    color: var(--ga-ink-0, #eef0f4);
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.20));
  }

  .settings-btn svg {
    width: 18px;
    height: 18px;
  }

  .connection-btn {
    display: flex;
    align-items: center;
    gap: 7px;
    height: 32px;
    font-size: 13px;
    font-weight: 600;
    color: var(--ga-ink-1, #9aa0ac);
    background: transparent;
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    padding: 0 13px;
    border-radius: var(--ga-r-hard, 2px);
    cursor: pointer;
    transition: all 0.15s;
    white-space: nowrap;
  }

  .connection-btn:hover {
    background: transparent;
    color: var(--ga-ink-0, #eef0f4);
    border-color: var(--ga-line-3, rgba(255, 255, 255, 0.20));
  }

  .connection-btn.connected {
    background: rgba(70, 209, 138, 0.08);
    border-color: rgba(70, 209, 138, 0.28);
    color: var(--ga-green, #46d18a);
  }

  .connection-btn .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--ga-rec, #ff4438);
  }

  .connection-btn.connected .dot {
    background: var(--ga-green, #46d18a);
    box-shadow: 0 0 6px rgba(70, 209, 138, 0.6);
  }

  .mobile-btn-wrapper {
    position: relative;
  }

  .mobile-info-popup {
    position: fixed;
    top: 56px;
    right: 16px;
    background: #12121a;
    border: 1px solid #444;
    border-radius: 10px;
    padding: 16px;
    width: 340px;
    z-index: 999999;
    box-shadow: 0 8px 32px rgba(0, 0, 0, 0.8);
    max-height: calc(100vh - 80px);
    overflow-y: auto;
  }

  .mobile-info-popup h4 {
    margin-bottom: 12px;
    color: var(--accent-primary);
    text-align: center;
  }

  .mobile-info-popup p {
    font-size: 13px;
    color: #999;
    margin-bottom: 8px;
  }

  /* QR Code Styles */
  .qr-container {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 16px;
    background: rgba(0, 0, 0, 0.3);
    border-radius: 10px;
    margin-bottom: 12px;
  }

  .qr-code {
    width: 200px;
    height: 200px;
    border-radius: 6px;
  }

  .qr-hint {
    margin-top: 8px;
    font-size: 12px;
    color: #666;
    text-align: center;
  }

  /* Which link the QR carries: one code at a time. */
  .qr-kind {
    display: flex;
    width: 100%;
    gap: 2px;
    padding: 2px;
    margin-bottom: 12px;
    background: rgba(255, 255, 255, 0.04);
    border-radius: 6px;
  }

  .mobile-info-popup .qr-kind button {
    flex: 1;
    margin-top: 0;
    padding: 5px 6px;
    font-size: 12px;
    background: transparent;
    color: #999;
  }

  .mobile-info-popup .qr-kind button.active {
    background: rgba(125, 154, 255, 0.18);
    color: var(--text-primary, #eee);
  }

  .mobile-info-popup .qr-fallback {
    margin: 4px 0 0;
    font-size: 11px;
    line-height: 1.45;
    color: #777;
    text-align: center;
  }

  .mobile-info-popup .qr-store {
    margin-top: 10px;
    color: #7d9aff;
  }

  /* IP Selector */
  .ip-selector {
    margin-bottom: 12px;
  }

  .ip-selector label {
    display: block;
    font-size: 12px;
    color: #777;
    margin-bottom: 4px;
  }

  .ip-selector select {
    width: 100%;
    padding: 8px;
    background: var(--bg-tertiary, #1a1a1e);
    border: 1px solid #444;
    border-radius: 6px;
    color: var(--text-primary, #eee);
    font-size: 14px;
  }

  /* Connection Details */
  .connection-details {
    background: rgba(255, 255, 255, 0.03);
    border-radius: 8px;
    padding: 10px;
    margin-bottom: 12px;
  }

  .detail-row {
    display: flex;
    align-items: flex-start;
    margin-bottom: 6px;
  }

  .detail-row:last-child {
    margin-bottom: 0;
  }

  .detail-label {
    font-size: 12px;
    color: #777;
    width: 70px;
    flex-shrink: 0;
  }

  .detail-value {
    flex: 1;
    font-size: 12px;
    color: var(--accent-primary);
    word-break: break-all;
    background: transparent;
    padding: 0;
  }

  .mobile-info-popup .instructions {
    background: rgba(255, 255, 255, 0.03);
    border-radius: 8px;
    padding: 10px;
    margin-top: 12px;
  }

  .mobile-info-popup .instructions p {
    margin-bottom: 6px;
    color: #fff;
  }

  .mobile-info-popup .instructions ol {
    margin: 0;
    padding-left: 18px;
    font-size: 12px;
    color: #999;
  }

  .mobile-info-popup .instructions li {
    margin-bottom: 4px;
  }

  .mobile-info-popup .hint {
    font-size: 12px;
    color: #555;
  }

  .mobile-info-popup button {
    width: 100%;
    margin-top: 12px;
    padding: 8px;
    background: rgba(255, 255, 255, 0.06);
    border: none;
    border-radius: 6px;
    color: var(--text-primary, #ddd);
    cursor: pointer;
    transition: all 0.15s;
  }

  .mobile-info-popup button:hover {
    background: rgba(255, 255, 255, 0.1);
  }

  .connection-error {
    background: rgba(255, 68, 68, 0.08);
    border: 1px solid rgba(255, 68, 68, 0.2);
    border-radius: 8px;
    padding: 12px;
    margin-bottom: 12px;
    text-align: center;
  }

  .connection-error p {
    color: #FF8888;
    margin-bottom: 10px;
  }

  .retry-btn {
    background: #FF6B6B !important;
    color: #fff !important;
  }

  .retry-btn:hover {
    background: #FF8888 !important;
  }

  .connecting-status {
    background: rgba(187, 134, 252, 0.05);
    border: 1px solid rgba(255, 255, 255, 0.06);
    border-radius: 8px;
    padding: 16px;
    margin-bottom: 12px;
    text-align: center;
  }

  .connecting-status p {
    color: #999;
  }

  .connecting-status .hint {
    font-size: 12px;
    color: #666;
    margin-top: 8px;
  }

  .connecting-status code {
    background: rgba(187, 134, 252, 0.1);
    padding: 2px 6px;
    border-radius: 4px;
    color: var(--accent-primary);
  }

  .connection-btn.error .dot {
    background: #FF6B6B;
  }

  /* Pairing code beside the QR, and the reset under it */
  .pairing-code {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    margin-top: 12px;
  }

  .pairing-code-label {
    font-size: var(--ga-text-eyebrow, 10px);
    color: #777;
    text-transform: uppercase;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
  }

  .pairing-code-value {
    font-size: 16px;
    letter-spacing: 0.08em;
    color: var(--accent-primary);
    background: transparent;
    padding: 0;
    user-select: all;
  }

  .pairing-reset {
    margin-bottom: 12px;
  }

  .pairing-reset p {
    font-size: 12px;
    color: #999;
    margin: 0 0 8px;
  }

  .pairing-reset button {
    margin-top: 0;
  }

  .pairing-reset-actions {
    display: flex;
    gap: 8px;
  }

  .mobile-info-popup .pairing-reset-confirm {
    background: rgba(255, 68, 68, 0.18);
    color: #FF8888;
  }

  .mobile-info-popup .pairing-reset-confirm:hover {
    background: rgba(255, 68, 68, 0.28);
  }

  /* Main Content */
  .main-content.vj-native-hidden,
  .toolbar.vj-native-hidden {
    /* visibility (not display): layout must survive so the native sync and
       geometry publishing keep running while VJ mode owns the screen. */
    visibility: hidden;
  }
  .toolbar.stage-edit-toolbar-hidden { display: none !important; }
  .statusbar.stage-edit-status-hidden { display: none !important; }
  .vj-stage-guides { position: absolute; z-index: 11; overflow: visible; pointer-events: none; }
  .vj-stage-guides path { fill: color-mix(in srgb, var(--ga-blue-mute-600) 2.5%, transparent); stroke: var(--ga-blue-200); stroke-width: 1.5; stroke-dasharray: 7 5; vector-effect: non-scaling-stroke; pointer-events: visiblePainted; cursor: pointer; }
  .vj-stage-guides path.selected { stroke: #e6f2ff; stroke-width: 2; stroke-dasharray: none; }
  .vj-stage-screen-label { fill: #c6dbf7; font: 600 11px Inter, system-ui, sans-serif; paint-order: stroke; stroke: #0d1119; stroke-width: 3px; pointer-events: none; }

  .main-content {
    flex: 1;
    display: flex;
    overflow: hidden;
    background: var(--ga-void, #070809);
    transition: margin-bottom 0.2s ease-out;
  }
  .main-content.native-primary-presenter {
    background: transparent;
  }
  /* The trays sit just above the status bar (see the `bottom: 30px` rule
     below), and .main-content already ends at the status bar, so it gives
     up exactly the tray's own height. Adding the hidden dock's rail offset
     here left a 74 px empty strip between the preview and the tray. */
  .main-content.preset-tray-open {
    margin-bottom: 180px;
  }
  .main-content.looks-tray-open {
    margin-bottom: 224px;
  }
  .main-content.seq-tray-open {
    margin-bottom: 280px;
  }
  .main-content.kf-tray-open {
    margin-bottom: 300px;
  }
  /* The show tray is the only one of the four whose height is not a
     constant — it fits its own content and is drag-resizable — so it
     publishes `--ga-show-tray-height` from ShowTimeline.svelte instead of
     hard-coding a number here. */
  .main-content.show-tray-open {
    margin-bottom: var(--ga-show-tray-height, 220px);
  }
  /* The Timeline tab: the same tray, its own height. */
  .main-content.timeline-tray-open {
    margin-bottom: var(--ga-timeline-tray-height, 220px);
  }

  .viewport {
    flex: 1;
    position: relative;
    background: var(--ga-void, #070809);
    overflow: hidden;
    user-select: none;
    touch-action: none;
  }
  .viewport.native-primary-presenter {
    background: transparent;
  }

  .viewport.panning {
    cursor: grabbing;
  }

  .viewport.space-ready {
    cursor: grab;
  }

  .viewport.space-ready.panning {
    cursor: grabbing;
  }

  .viewport-content {
    width: 100%;
    height: 100%;
    position: relative;
    will-change: transform;
  }

  .drag-select-box {
    position: absolute;
    border: 1px solid rgba(255, 107, 107, 0.6);
    background: rgba(255, 107, 107, 0.08);
    pointer-events: none;
    z-index: 45;
    border-radius: 2px;
  }

  .warp-handles-offset {
    position: absolute;
    pointer-events: none;
    z-index: 50;
  }
  /* Grid overlay sits above the WebGPU bridge (z-index 10) but below
     warp/multi-select handles so mapping interactions stay reachable. */
  .grid-overlay-offset {
    position: absolute;
    pointer-events: none;
    z-index: 15;
  }
  .multi-select-overlay {
    position: absolute;
    pointer-events: none;
    z-index: 49;
  }
  .multi-select-svg {
    display: block;
  }

  .layer-shape-warp-overlay {
    position: absolute;
    top: 0;
    left: 0;
    pointer-events: none;
    opacity: 0.78;
  }

  .layer-shape-warp-overlay.editing {
    opacity: 1;
  }

  .layer-shape-warp-overlay circle {
    pointer-events: all;
  }

  .viewport-info {
    position: fixed;
    bottom: 8px;
    left: 250px;
    background: color-mix(in srgb, var(--ga-bar, #0e1014) 92%, transparent);
    backdrop-filter: blur(8px);
    color: var(--ga-ink-2, #5e6571);
    border: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07));
    font-size: 12px;
    padding: 4px 8px;
    border-radius: var(--ga-r-hard, 2px);
    pointer-events: auto;
    display: flex;
    align-items: center;
    gap: 8px;
    z-index: 50;
  }

  /* In the canvas's own corner, not the window's: pinned to the window it
     sat under the side panels, away from the canvas it controls. */
  .viewport-zoom {
    position: absolute;
    bottom: 10px;
    right: 12px;
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 2px;
    background: color-mix(in srgb, var(--ga-bar, #0e1014) 92%, transparent);
    backdrop-filter: blur(8px);
    border: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07));
    border-radius: var(--ga-r-hard, 2px);
    z-index: 30;
  }
  .viewport-zoom button {
    background: transparent;
    border: 0;
    color: var(--ga-ink-1, #9aa0ac);
    font-size: 12px;
    line-height: 1;
    padding: 4px 7px;
    border-radius: var(--ga-r-hard, 2px);
    cursor: pointer;
  }
  .viewport-zoom button:hover { color: var(--ga-ink-0, #eef0f4); background: var(--ga-line, rgba(255, 255, 255, 0.07)); }
  .viewport-zoom-level { min-width: 44px; font-variant-numeric: tabular-nums; }
  .viewport-tools-gear { display: inline-flex; align-items: center; justify-content: center; padding: 4px 6px !important; }
  .viewport-zoom > :not(:first-child).viewport-tools-gear { border-left: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07)) !important; }
  .viewport-zoom-fit { border-left: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07)) !important; }
  .viewport-zoom-fit-active { color: var(--ga-ink-0, #eef0f4) !important; }
  /* Loupe, Linked and Outlines: switched on reads blue, like other toggles. */
  .viewport-toggle-on {
    color: #fff !important;
    background: var(--ga-selection-line, #5278ff) !important;
  }

  /* Grid controls */
  .grid-controls {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    margin-left: 4px;
    border-left: 1px solid rgba(255, 255, 255, 0.1);
    padding-left: 8px;
  }

  .grid-toggle-btn, .snap-toggle-btn {
    background: rgba(255, 255, 255, 0.06);
    border: none;
    color: var(--text-muted, #888);
    padding: 3px 6px;
    border-radius: 4px;
    font-size: 11px;
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 3px;
  }

  .grid-toggle-btn:hover, .snap-toggle-btn:hover {
    background: rgba(255, 255, 255, 0.12);
    color: var(--text-primary, #ccc);
  }

  .grid-toggle-btn.active {
    background: var(--ga-blue-a16);
    color: var(--ga-blue-300);
  }

  .snap-toggle-btn.active {
    background: rgba(255, 170, 0, 0.15);
    color: #ffaa00;
  }

  .grid-size-select {
    background: rgba(255, 255, 255, 0.06);
    border: 1px solid rgba(255, 255, 255, 0.1);
    color: var(--text-secondary, #aaa);
    padding: 2px 4px;
    border-radius: 4px;
    font-size: 11px;
    cursor: pointer;
  }

  /* Status Bar */
  .statusbar {
    display: flex;
    align-items: center;
    gap: 0;
    height: 30px;
    padding: 0;
    background: var(--ga-bar, #0e1014);
    border-top: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    font-family: var(--ga-font-ui, inherit);
    font-size: var(--ga-text-meta, 11px);
    font-weight: 500;
    color: var(--ga-ink-2, #5e6571);
    flex: 0 0 30px;
    z-index: 60;
  }

  /* Inline pill — Presets / Sequencer / Keyframes. Coral when active so
     the user can spot the open tool in their peripheral vision. */
  .status-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 24px;
    padding: 0 12px !important;
    margin: 0 4px;
    border: 1px solid var(--ga-line-2, rgba(255,255,255,.12)) !important;
    border-radius: var(--ga-r-pill, 999px);
    background: color-mix(in srgb, var(--ga-card, #13161c) 72%, transparent);
    color: var(--ga-ink-0, #eef0f4);
    font-family: var(--ga-font-ui, inherit);
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.01em;
    cursor: pointer;
    transition: color 0.14s, background 0.14s, border-color 0.14s, box-shadow 0.14s;
  }
  .status-pill:hover {
    color: var(--ga-ink-0, #eef0f4);
    border-color: var(--ga-line-3) !important;
  }
  /* An open tool or a switch that is on: the selection colours, as everywhere. */
  .status-pill.on {
    color: var(--ga-selection-ink);
    background: var(--ga-selection-bg);
    border-color: var(--ga-selection-line) !important;
  }
  .status-pill-icon {
    flex: none;
    color: var(--ga-ink-1, #9aa0ac);
    filter: none;
  }
  .status-pill-icon .ga-neon-stroke {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .status-pill-icon .ga-neon-thin {
    stroke-width: 1.25;
    opacity: 0.72;
  }
  .status-pill-icon .ga-neon-fill {
    fill: currentColor;
    opacity: 0.18;
  }
  .status-pill.on .status-pill-icon {
    color: var(--ga-selection-ink);
    filter: none;
  }
  /* Grid size in the canvas bar: as flat as the buttons beside it. */
  .viewport-grid-select {
    height: 20px;
    margin: 0 2px;
    padding: 0 4px;
    border: 0;
    border-left: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07));
    border-radius: var(--ga-r-hard, 2px);
    background: transparent;
    color: var(--ga-ink-1, #9aa0ac);
    font-family: var(--ga-font-ui, inherit);
    font-size: 12px;
    cursor: pointer;
  }
  .viewport-grid-select:hover {
    color: var(--ga-ink-0, #eef0f4);
    background: var(--ga-line, rgba(255, 255, 255, 0.07));
  }

  /* The trays' own legacy toggle buttons stay hidden: the status bar and
     the Timeline's Automation lanes open them (this rule moved here from
     the removed bottom dock). */
  :global(.tray-toggle),
  :global(.seq-toggle),
  :global(.kf-toggle),
  :global(.show-toggle) { display: none !important; }

  /* Float-up trays used to anchor at bottom:0 and cover the status bar
     with no way out. Push them up 30px so the status pills stay
     visible and the user can always click the pill again to close. */
  :global(.preset-tray),
  :global(.seq-tray),
  :global(.kf-tray),
  :global(.show-tray),
  :global(.looks-tray) {
    bottom: 30px !important;
  }

  /* Left: project facts. Centre: the tool tabs. Right: hardware dots, fps and version.
     The two sides share the leftover width equally, so the tabs sit in the
     middle of the bar. */
  .status-left,
  .status-right {
    flex: 1 1 0;
    min-width: 0;
    height: 100%;
    display: flex;
    align-items: center;
  }
  .status-left { overflow: hidden; }
  .status-right { justify-content: flex-end; }
  .status-tabs {
    flex: none;
    display: flex;
    align-items: center;
  }

  .status-left > span,
  .status-right > span,
  .status-right > a {
    height: 100%;
    padding: 0 13px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    border-right: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07));
  }
  /* Facts stay on one line; a long project name shortens with an ellipsis. */
  .status-left > span {
    white-space: nowrap;
    flex: none;
  }
  .status-left > span:first-child {
    flex: 0 1 auto;
    min-width: 0;
    display: block;
    align-content: center;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .output-status {
    color: var(--ga-green, #46d18a);
    font-weight: 600;
  }

  .blackout-status {
    color: var(--ga-rec, #ff4438);
    font-weight: 700;
    animation: blackout-pulse 1.5s ease-in-out infinite;
  }

  .test-pattern-status {
    color: #FFD740;
    font-weight: 600;
  }

  .fps-counter {
    font-family: var(--ga-font-mono, 'Consolas', 'Monaco', 'Courier New', monospace);
    font-size: var(--ga-text-meta, 11px);
    font-weight: 600;
    color: var(--ga-ink-1, #9aa0ac);
    padding: 0 13px;
    border-radius: 0;
    background: transparent;
  }
  .fps-counter.fps-good {
    color: var(--ga-green, #46d18a);
  }
  .fps-counter.fps-warn {
    color: #FFD54F;
  }
  .fps-counter.fps-bad {
    color: var(--ga-rec, #ff4438);
  }

  .version-label {
    font-family: var(--ga-font-mono, 'Consolas', 'Monaco', 'Courier New', monospace);
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-2, #5e6571);
    background: transparent;
    padding: 0 13px;
    border-radius: 0;
    border: none;
    border-right: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07));
    font-weight: 500;
    letter-spacing: 0.02em;
  }
  /* Active when an upgrade is available — clickable, accent-colored,
     subtle pulse to attract attention without being intrusive. */
  .version-label.version-update {
    color: var(--ga-violet, #9b87f5);
    text-decoration: none;
    background: var(--ga-violet-soft, rgba(155, 135, 245, 0.10));
    border-color: var(--ga-violet-line, rgba(155, 135, 245, 0.36));
    cursor: pointer;
  }
  .version-label.version-update:hover {
    color: var(--ga-ink-0, #eef0f4);
  }

  /* Shape Interaction Overlay for Lines Layers */
  .shape-interaction-overlay {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    cursor: pointer;
    z-index: 45;
  }

  .shape-interaction-overlay.drawing-active {
    cursor: crosshair;
  }

  .shape-handles {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }

  .shape-handles .vertex-handle {
    pointer-events: all;
    cursor: move;
    transition: r 0.1s, fill 0.1s;
  }

  .shape-handles .warp-mode-btn {
    pointer-events: all;
  }

  .shape-handles foreignObject {
    pointer-events: all;
    overflow: visible;
  }

  .shape-handles .vertex-handle:hover {
    r: 9;
  }

  .shape-handles .center-handle {
    pointer-events: none;
  }

  .drag-hint {
    position: absolute;
    bottom: 60px;
    left: 50%;
    transform: translateX(-50%);
    background: rgba(187, 134, 252, 0.15);
    color: var(--accent-primary);
    padding: 6px 12px;
    border-radius: 6px;
    font-size: 13px;
    pointer-events: none;
  }

  .drag-hint.vertex-drag {
    background: rgba(105, 240, 174, 0.15);
    color: #69F0AE;
  }

  .drawing-mode-hint {
    position: absolute;
    bottom: 40px;
    left: 50%;
    transform: translateX(-50%);
    background: rgba(57, 255, 20, 0.12);
    border: 1px solid rgba(57, 255, 20, 0.4);
    color: var(--accent-secondary);
    padding: 8px 16px;
    border-radius: 20px;
    font-size: 13px;
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .drawing-mode-hint .cancel-btn {
    background: rgba(255, 255, 255, 0.06);
    border: 1px solid rgba(57, 255, 20, 0.4);
    color: var(--accent-secondary);
    padding: 4px 10px;
    border-radius: 12px;
    font-size: 12px;
    cursor: pointer;
    transition: all 0.15s;
  }

  .drawing-mode-hint .cancel-btn:hover {
    background: rgba(57, 255, 20, 0.2);
  }

  /* Drawing Overlay */
  .drawing-overlay {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    cursor: crosshair;
    z-index: 50;
  }

  .drawing-preview {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }

  .drawing-hint {
    position: absolute;
    bottom: 40px;
    left: 50%;
    transform: translateX(-50%);
    background: rgba(57, 255, 20, 0.12);
    border: 1px solid rgba(57, 255, 20, 0.4);
    color: var(--accent-secondary);
    padding: 8px 16px;
    border-radius: 20px;
    font-size: 13px;
    pointer-events: none;
  }

  /* Mask Overlay */
  .mask-overlay {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    cursor: crosshair;
    z-index: 55;
  }

  .mask-handles {
    position: absolute;
    top: 0;
    left: 0;
    overflow: visible;
  }

  .mask-handles circle {
    transition: fill 0.1s ease;
  }

  .mask-handles circle:hover {
    fill: var(--accent-secondary);
  }

  .mask-hint {
    position: absolute;
    bottom: 40px;
    left: 50%;
    transform: translateX(-50%);
    background: rgba(57, 255, 20, 0.12);
    border: 1px solid rgba(57, 255, 20, 0.4);
    color: var(--accent-secondary);
    padding: 8px 16px;
    border-radius: 20px;
    font-size: 13px;
    pointer-events: none;
    white-space: nowrap;
  }

  /* Mask pen tool overrides the crosshair cursor for non-edit modes so the
     user has a visual cue that left-click does something different. */
  .mask-overlay.add-mode { cursor: copy; }
  .mask-overlay.remove-mode { cursor: not-allowed; }

  /* Pen toolbar overlay — mirrors CustomShapeHandles.pen-toolbar styles
     so masks and custom shapes have the same look. Positioned at the top
     center of the mask overlay so it doesn't overlap the bottom hint. */
  .mask-pen-toolbar {
    position: absolute;
    top: 8px;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 2px;
    background: rgba(0, 0, 0, 0.85);
    border: 1px solid rgba(255, 0, 255, 0.4);
    border-radius: 6px;
    padding: 3px 8px;
    pointer-events: auto;
    z-index: 60;
  }
  .mask-pen-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 26px;
    border: 1px solid transparent;
    border-radius: 4px;
    background: transparent;
    color: var(--text-secondary, #aaa);
    cursor: pointer;
    padding: 0;
  }
  .mask-pen-btn:hover {
    background: rgba(255, 255, 255, 0.1);
    color: #fff;
  }
  .mask-pen-btn.active {
    background: rgba(255, 0, 255, 0.2);
    border-color: #ff00ff;
    color: #ff00ff;
  }
  .mask-pen-hint {
    font-size: 11px;
    color: var(--text-muted, #888);
    white-space: nowrap;
    user-select: none;
    margin-left: 6px;
  }

  .text-panel-sidebar {
    width: 100%;
    background: var(--bg-secondary, #111114);
    overflow-y: auto;
    flex: 1;
  }

  .splat-panel-sidebar {
    width: 100%;
    background: var(--bg-secondary, #111114);
    overflow-y: auto;
    flex: 1;
  }

  .map-blocks-panel-sidebar,
  .model3d-panel-sidebar {
    width: 100%;
    background: var(--bg-secondary, #111114);
    overflow-y: auto;
    flex: 1;
  }

  .media-sidebar-tabs {
    padding: 8px 12px;
    border-bottom: 1px solid var(--ga-line-2);
  }
  .media-sidebar-tabs .ga-segmented {
    display: flex;
    height: var(--ga-control-h);
  }
  .media-sidebar-tab {
    flex: 1;
    justify-content: center;
    font-size: var(--ga-text-control) !important;
  }

  .right-sidebar {
    width: 348px;
    flex-shrink: 0;
    background: var(--ga-panel, #0b0d11);
    border-left: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    display: flex;
    flex-direction: column;
    overflow-y: auto;
    overflow-x: hidden;
  }
  .right-sidebar.stage-edit-hidden { display: none; }

  /* ─── Close Confirmation Modal ─── */
  .close-modal-backdrop {
    position: fixed;
    inset: 0;
    z-index: 99999;
    background: rgba(0, 0, 0, 0.7);
    backdrop-filter: blur(6px);
    display: flex;
    align-items: center;
    justify-content: center;
    animation: fadeIn 0.15s ease-out;
  }

  .close-modal {
    background: linear-gradient(145deg, #1a1a20, #141418);
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 16px;
    padding: 32px 36px;
    width: 420px;
    max-width: 90vw;
    text-align: center;
    box-shadow:
      0 24px 80px rgba(0, 0, 0, 0.6),
      0 0 0 1px rgba(255, 255, 255, 0.05),
      inset 0 1px 0 rgba(255, 255, 255, 0.05);
    animation: modalSlideIn 0.2s ease-out;
  }

  .close-modal-icon {
    margin-bottom: 16px;
    display: flex;
    justify-content: center;
  }

  .close-modal-title {
    font-size: 20px;
    font-weight: 600;
    color: var(--text-primary);
    margin-bottom: 8px;
    letter-spacing: -0.01em;
  }

  .close-modal-desc {
    font-size: 14px;
    color: var(--text-secondary);
    line-height: 1.5;
    margin-bottom: 28px;
  }

  .close-modal-actions {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .close-modal-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 11px 20px;
    border-radius: 10px;
    font-size: 14px;
    font-weight: 500;
    cursor: pointer;
    border: 1px solid transparent;
    transition: all 0.15s ease;
  }

  .close-modal-btn.btn-save {
    background: var(--accent-primary);
    color: #fff;
    border-color: var(--accent-primary);
  }
  .close-modal-btn.btn-save:hover {
    background: var(--accent-hover);
    transform: translateY(-1px);
    box-shadow: 0 4px 16px rgba(255, 107, 107, 0.3);
  }

  .close-modal-btn.btn-discard {
    background: rgba(255, 71, 87, 0.1);
    color: var(--danger);
    border-color: rgba(255, 71, 87, 0.25);
  }
  .close-modal-btn.btn-discard:hover {
    background: rgba(255, 71, 87, 0.2);
    border-color: rgba(255, 71, 87, 0.4);
  }

  .close-modal-btn.btn-cancel {
    background: rgba(255, 255, 255, 0.04);
    color: var(--text-secondary);
    border-color: rgba(255, 255, 255, 0.08);
  }
  .close-modal-btn.btn-cancel:hover {
    background: rgba(255, 255, 255, 0.08);
    color: var(--text-primary);
  }

  .close-modal-btn.btn-recover {
    background: #4ecdc4;
    color: #fff;
    border-color: #4ecdc4;
  }
  .close-modal-btn.btn-recover:hover {
    background: #45b7af;
    transform: translateY(-1px);
    box-shadow: 0 4px 16px rgba(78, 205, 196, 0.3);
  }

  @keyframes fadeIn {
    from { opacity: 0; }
    to { opacity: 1; }
  }

  @keyframes modalSlideIn {
    from {
      opacity: 0;
      transform: scale(0.95) translateY(8px);
    }
    to {
      opacity: 1;
      transform: scale(1) translateY(0);
    }
  }

  /* ─── Shortcut Help Button (statusbar) ─── */
  .shortcut-help-btn {
    background: rgba(255, 255, 255, 0.06);
    border: 1px solid rgba(255, 255, 255, 0.12);
    color: #999;
    width: 22px;
    height: 22px;
    border-radius: 6px;
    font-size: 14px;
    font-weight: 700;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: all 0.15s ease;
    flex-shrink: 0;
    line-height: 1;
    padding: 0;
  }
  .shortcut-help-btn:hover {
    background: rgba(255, 255, 255, 0.12);
    color: var(--text-primary, #e8e8e8);
    border-color: rgba(255, 255, 255, 0.2);
  }
  .director-toolbar-btn {
    background: rgba(255, 255, 255, 0.06);
    border: 1px solid rgba(255, 255, 255, 0.12);
    width: 32px;
    height: 32px;
    border-radius: 6px;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: all 0.15s ease;
    flex-shrink: 0;
    padding: 0;
  }
  .director-toolbar-btn:hover {
    background: rgba(232, 67, 147, 0.12);
    border-color: rgba(232, 67, 147, 0.3);
  }
  .director-footer-btn {
    background: rgba(255, 255, 255, 0.06);
    border: 1px solid rgba(255, 255, 255, 0.12);
    width: 22px;
    height: 22px;
    border-radius: 6px;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: all 0.15s ease;
    flex-shrink: 0;
    padding: 0;
  }
  .director-footer-btn:hover {
    background: rgba(232, 67, 147, 0.12);
    border-color: rgba(232, 67, 147, 0.3);
  }

  /* ─── Keyboard Shortcut Help Overlay ─── */
  .shortcut-overlay-backdrop {
    position: fixed;
    inset: 0;
    z-index: 99998;
    background: rgba(0, 0, 0, 0.85);
    backdrop-filter: blur(8px);
    display: flex;
    align-items: center;
    justify-content: center;
    animation: fadeIn 0.15s ease-out;
  }

  .shortcut-overlay {
    background: var(--bg-tertiary, #1a1a1e);
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 12px;
    padding: 28px 32px 32px;
    max-width: 600px;
    width: 90vw;
    max-height: 80vh;
    overflow-y: auto;
    position: relative;
    box-shadow:
      0 24px 80px rgba(0, 0, 0, 0.6),
      0 0 0 1px rgba(255, 255, 255, 0.05);
    animation: modalSlideIn 0.2s ease-out;
  }

  .shortcut-overlay-close {
    position: absolute;
    top: 12px;
    right: 16px;
    background: none;
    border: none;
    color: #666;
    font-size: 25px;
    cursor: pointer;
    padding: 4px 8px;
    line-height: 1;
    border-radius: 6px;
    transition: all 0.15s ease;
  }
  .shortcut-overlay-close:hover {
    color: var(--text-primary, #e8e8e8);
    background: rgba(255, 255, 255, 0.08);
  }

  .shortcut-overlay-title {
    font-size: 20px;
    font-weight: 600;
    color: var(--text-primary, #e8e8e8);
    margin: 0 0 24px 0;
    letter-spacing: -0.01em;
  }

  .shortcut-columns {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
    gap: 24px;
  }

  .shortcut-section h3 {
    font-size: var(--ga-text-eyebrow, 10px);
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    color: #999;
    margin: 0 0 12px 0;
  }

  .shortcut-row {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 8px;
    font-size: 13px;
    color: var(--text-primary, #e8e8e8);
  }

  .shortcut-row span {
    color: #999;
    white-space: nowrap;
  }

  .shortcut-overlay kbd {
    display: inline-block;
    background: #2a2a30;
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-bottom-width: 2px;
    border-radius: 4px;
    padding: 2px 6px;
    font-family: inherit;
    font-size: 12px;
    font-weight: 600;
    color: var(--text-primary, #ccc);
    line-height: 1.3;
    min-width: 20px;
    text-align: center;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.3);
  }


</style>
