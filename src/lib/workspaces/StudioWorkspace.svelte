<script lang="ts">
  /**
   * Studio workspace: the p5.js sketch editor, and the Interactive Studio
   * dialog with its phone calibration page. The editor (App) owns the
   * studio's state and handlers; this is where they are shown.
   */
  import type { ComponentProps } from 'svelte';
  import InteractiveStudio from '../components/studio/InteractiveStudio.svelte';
  import DesktopCalibrationImport from '../components/studio/DesktopCalibrationImport.svelte';
  import KeyframeTimeline from '../components/KeyframeTimeline.svelte';
  import { sketchEditorTarget } from '../sketchEditor/sketchEditorStore';
  import { project } from '../stores/layers';
  import type { Layer } from '../types';

  type Studio = ComponentProps<typeof InteractiveStudio>;

  interface Props {
    showInteractiveStudio: boolean;
    /** Interactive Studio is on in this build; without it only calibration shows. */
    interactiveOn: boolean;
    studioPage: 'interactive' | 'calibration';
    studioDialog?: HTMLElement;
    studioEditor?: InteractiveStudio;
    pendingPhoneCalibration: string;
    studioWatchTarget: () => void;
    closeInteractiveStudio: () => void;
    studioEditorRevision: number;
    canvasAspect: number;
    studioEditorPaused: Studio['initialPaused'];
    studioNativeFrame: Studio['nativeFrame'];
    studioEditorActive: Studio['initialActive'];
    studioEditorScene: Studio['initialScene'];
    studioPhoneScan: Studio['phoneScan'];
    editStudioScene: Studio['onscene'];
    studioPointer: Studio['onpointer'];
    studioView: Studio['onview'];
    studioWorldAction: Studio['onworldaction'];
    captureStudioScene: Studio['captureScene'];
    restoreStudioAnimation: Studio['onrestore'];
    studioParamRecord: Studio['onparam'];
    studioLiveValue: Studio['liveValue'];
    studioAddKeyframe: Studio['onkeyframe'];
    studioToggleTimeline: Studio['ontimeline'];
    studioMappingSurfaces: (layers: Layer[], editing: string) => Studio['mappingSurfaces'];
    studioEditorLayer: string;
    studioTimelineId: string;
  }

  let {
    showInteractiveStudio,
    interactiveOn,
    studioPage = $bindable(),
    studioDialog = $bindable(),
    studioEditor = $bindable(),
    pendingPhoneCalibration,
    studioWatchTarget,
    closeInteractiveStudio,
    studioEditorRevision,
    canvasAspect,
    studioEditorPaused,
    studioNativeFrame,
    studioEditorActive,
    studioEditorScene,
    studioPhoneScan,
    editStudioScene,
    studioPointer,
    studioView,
    studioWorldAction,
    captureStudioScene,
    restoreStudioAnimation,
    studioParamRecord,
    studioLiveValue,
    studioAddKeyframe,
    studioToggleTimeline,
    studioMappingSurfaces,
    studioEditorLayer,
    studioTimelineId,
  }: Props = $props();
</script>

<!-- The p5.js sketch editor, opened from a sketch layer or a tray item.
     Loaded on first use, so the code editor is not part of start-up. -->
{#if $sketchEditorTarget}
  {#key $sketchEditorTarget}
    {#await import('../sketchEditor/SketchEditor.svelte') then { default: SketchEditor }}
      <SketchEditor target={$sketchEditorTarget} />
    {/await}
  {/key}
{/if}

{#if showInteractiveStudio}
  <div class="studio-workshop-backdrop"><section bind:this={studioDialog} class="studio-workshop" role="dialog" aria-label={interactiveOn?'Interactive Studio tools':'Phone calibration'} aria-modal="true" tabindex="-1">
    <nav>
      <div class="ga-segmented" role="group" aria-label="Interactive Studio pages">
        {#if interactiveOn}<button class:active={studioPage==='interactive'} aria-pressed={studioPage==='interactive'} onclick={()=>{studioPage='interactive';studioWatchTarget();}}>Interactive Studio</button>{/if}
        <button class:active={studioPage==='calibration'} aria-pressed={studioPage==='calibration'} onclick={()=>studioPage='calibration'}>Phone calibration{pendingPhoneCalibration?' •':''}</button>
      </div>
      <!-- The editor's own header closes it; the calibration page needs a way out. -->
      {#if studioPage==='calibration'}<button class="studio-workshop-close" onclick={closeInteractiveStudio}>Close</button>{/if}
    </nav>
    <!-- The editor stays mounted behind the calibration page: remounting it
         would restore the scene it was opened with and publish that over
         every edit made since. -->
    {#if interactiveOn}<div class="studio-page" style:display={studioPage==='interactive'?'contents':'none'}>
      {#key studioEditorRevision}<InteractiveStudio bind:this={studioEditor} aspect={canvasAspect} visible={studioPage==='interactive'} initialPaused={studioEditorPaused} nativeOutput nativeFrame={studioNativeFrame} initialActive={studioEditorActive} initialScene={studioEditorScene} phoneScan={studioPhoneScan} onscene={editStudioScene} onpointer={studioPointer} onview={studioView} onworldaction={studioWorldAction} captureScene={captureStudioScene} onrestore={restoreStudioAnimation} onparam={studioParamRecord} liveValue={studioLiveValue} onkeyframe={studioAddKeyframe} ontimeline={studioToggleTimeline} mappingSurfaces={studioMappingSurfaces($project.layers,studioEditorLayer)} onclose={closeInteractiveStudio}><KeyframeTimeline slot="timeline" embedded targetId={studioTimelineId}/></InteractiveStudio>{/key}
    </div>{/if}
    {#if studioPage==='calibration'}<DesktopCalibrationImport incoming={pendingPhoneCalibration}/>{/if}
  </section></div>
{/if}

<style>
.studio-workshop-backdrop{position:fixed;inset:0;z-index:9999;background:#000b;display:grid;place-items:center;padding:24px}.studio-workshop{width:min(1200px,96vw);max-height:94vh;overflow:auto;background:var(--ga-inspector-bg,var(--ga-card,#141414));color:var(--ga-ink-0,#eee);border:1px solid var(--ga-line-3,#444);border-radius:var(--ga-r-soft,6px)}.studio-workshop nav{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px 12px;border-bottom:1px solid var(--ga-line-2)}.studio-workshop-close{height:var(--ga-bar-control-h);padding:0 12px;background:var(--ga-card,#16140f);color:var(--ga-ink-0);border:1px solid var(--ga-line-2);border-radius:var(--ga-r-hard,5px);font:inherit;font-size:var(--ga-text-body);font-weight:600;cursor:pointer}.studio-workshop-close:hover{border-color:var(--ga-line-3)}.studio-workshop:focus{outline:none}
</style>
