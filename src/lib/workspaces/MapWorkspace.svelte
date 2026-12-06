<script lang="ts">
  /**
   * Map workspace: the mapping overlays App lays over the canvas — Screens
   * and master warp handles, the dome gizmo, the live edit frame, the
   * mapping loupe, every layer's outline, and the Where pickers. Each sits at
   * the canvas's offset and size inside the viewport.
   */
  import ScreenWarpHandles from '../components/ScreenWarpHandles.svelte';
  import MasterWarpHandles from '../components/MasterWarpHandles.svelte';
  import DomeGizmo from '../components/DomeGizmo.svelte';
  import DomeViewControls from '../components/DomeViewControls.svelte';
  import LiveEditBar from '../components/LiveEditBar.svelte';
  import MappingLoupe from '../components/MappingLoupe.svelte';
  import AllOutlinesOverlay from '../components/AllOutlinesOverlay.svelte';
  import WherePickOverlay from '../components/WherePickOverlay.svelte';
  import ChaseOrderBadges from '../components/ChaseOrderBadges.svelte';
  import WhereStageHighlight from '../components/show/timeline/WhereStageHighlight.svelte';
  import { domeView } from '../stores/domeView';
  import { leftSidebarTab } from '../stores/uiState';
  import { settings } from '../stores/settings';

  interface Props {
    /** The canvas's offset and size inside the viewport, in CSS pixels. */
    canvasOffsetX: number;
    canvasOffsetY: number;
    canvasWidth: number;
    canvasHeight: number;
    viewportZoom: number;
  }

  let { canvasOffsetX, canvasOffsetY, canvasWidth, canvasHeight, viewportZoom }: Props = $props();

  let loupeCanvasBox: HTMLDivElement | undefined = $state();
</script>

<!-- Screen warp overlay (Screens tab only).
     Mounted at the same offset as the layer warp handles so
     normalized 0..1 master-canvas coords map onto pixel coords
     identically. Hides layer warp handles below when active so
     the two overlays don't compete visually. -->
{#if $leftSidebarTab === 'screens'}
  <div class="warp-handles-offset" style="left: {canvasOffsetX}px; top: {canvasOffsetY}px;">
    <ScreenWarpHandles containerWidth={canvasWidth} containerHeight={canvasHeight} zoom={viewportZoom} />
    <!-- Global master-warp handles (orange) sit above the screen
         handles. Self-hides unless output.masterWarp.enabled. -->
    <MasterWarpHandles containerWidth={canvasWidth} containerHeight={canvasHeight} zoom={viewportZoom} />
  </div>
{/if}
<!-- Dome output on: the canvas shows the dome picture, and layers
     placed on the dome are moved, sized and turned here instead of
     with their canvas handles (hidden below for them). -->
{#if $settings.output.domeEnabled}
  <div class="warp-handles-offset" style="left: {canvasOffsetX}px; top: {canvasOffsetY}px; width: {canvasWidth}px; height: {canvasHeight}px;">
    <DomeGizmo containerWidth={canvasWidth} containerHeight={canvasHeight} zoom={viewportZoom} inside={$domeView.inside} />
  </div>
  <!-- Over the whole viewport, not the canvas: its switch stays in
       view when the canvas is zoomed or panned, and the Inside view
       turns from a drag anywhere. -->
  <DomeViewControls />
{/if}
<!-- Live edit: a red frame round the canvas and a bar saying where
     edits go, with Update / Discard for held changes. -->
<LiveEditBar canvasX={canvasOffsetX} canvasY={canvasOffsetY} canvasWidth={canvasWidth} canvasHeight={canvasHeight} />
<!-- The canvas's own box, for the mapping loupe to find the point under the cursor. -->
<div bind:this={loupeCanvasBox} class="loupe-canvas-box" style="position: absolute; pointer-events: none; left: {canvasOffsetX}px; top: {canvasOffsetY}px; width: {canvasWidth}px; height: {canvasHeight}px;"></div>
<MappingLoupe canvasEl={loupeCanvasBox} />
{#if $leftSidebarTab !== 'screens'}
  <AllOutlinesOverlay canvasX={canvasOffsetX} canvasY={canvasOffsetY} canvasWidth={canvasWidth} canvasHeight={canvasHeight} zoom={viewportZoom} />
{/if}
<!-- A block's ⇄ Where: choosing its pieces on the canvas. -->
<WherePickOverlay canvasX={canvasOffsetX} canvasY={canvasOffsetY} canvasWidth={canvasWidth} canvasHeight={canvasHeight} />
<div class="chase-badges-offset" style="position: absolute; pointer-events: none; left: {canvasOffsetX}px; top: {canvasOffsetY}px;">
  <ChaseOrderBadges containerWidth={canvasWidth} containerHeight={canvasHeight} />
  <WhereStageHighlight containerWidth={canvasWidth} containerHeight={canvasHeight} />
</div>

<style>
  .warp-handles-offset {
    position: absolute;
    pointer-events: none;
    z-index: 50;
  }
</style>
