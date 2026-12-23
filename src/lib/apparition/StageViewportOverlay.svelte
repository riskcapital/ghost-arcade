<!--
  Interactive 3D vector overlay over the live Stage Metal viewport:
  - Subtle 3D perspective floor grid (y = 0)
  - Clickable 3D Specter markers with drop-lines to the floor
  - Clickable 3D Spotlight cones + aim rays & LTC Area Light frames (softboxes, strips, dishes, neon tubes)
  - Dragging empty viewport space orbits the Stage camera; scrolling zooms Distance
-->
<script lang="ts">
  import { onDestroy } from 'svelte';
  import { project, recordDiscreteAction } from '../stores/layers';
  import { getShaderDef } from '../renderer/gpuShaderCatalog';
  import { stageInstances, type StageInstance } from '../forge/apparitionStage';
  import { stageLightSwatch, stageLightingModeOf, stageLightsOf, type StageLight } from '../forge/stageLighting';
  import {
    areaLightOutline,
    createStageProjector,
    floorGridSegments,
    spotConePoints,
    stageWorldCamera,
    type Projected2D,
  } from './stageProjection';
  import {
    resolveStageLightSelection,
    resolveStageSelection,
    selectStageInstance,
    selectStageLight,
    stageGizmoKind,
    stageLightSelection,
    stageSelection,
  } from './stageSelection';

  interface Props {
    layerId: string;
    params: Record<string, any>;
    width: number;
    height: number;
    showGrid?: boolean;
    showHandles?: boolean;
  }
  let { layerId, params, width, height, showGrid = true, showHandles = true }: Props = $props();

  const cam = $derived(stageWorldCamera(params));
  const projector = $derived(createStageProjector(cam, Math.max(1, width), Math.max(1, height)));
  const objects = $derived(stageInstances(params).filter((s) => !s.broken));
  const lights = $derived(stageLightingModeOf(params) !== 'specters' ? stageLightsOf(params) : []);
  const activeKind = $derived(
    $stageGizmoKind[layerId] === 'camera'
      ? 'camera'
      : $stageGizmoKind[layerId] === 'light' && lights.length > 0
        ? 'light'
        : 'object',
  );
  const activeObj = $derived(resolveStageSelection(objects, $stageSelection[layerId]));
  const activeLight = $derived(resolveStageLightSelection(lights, $stageLightSelection[layerId]));

  const gridSegs = floorGridSegments(4, 1);

  const labelOf = (inst: StageInstance) => inst.label || getShaderDef(inst.system)?.label || inst.system;
  const polyPoints = (pts: Projected2D[]) => pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

  // ── Direct viewport camera orbit (drag empty space) & wheel zoom ──
  let camDrag: { pointerId: number; x: number; y: number; orbit: number; height: number; moved: boolean } | null = null;

  function onBgPointerDown(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    camDrag = {
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      orbit: Number(params.orbit ?? 0.25),
      height: Number(params.height ?? 1.1),
      moved: false,
    };
    window.addEventListener('pointermove', onBgPointerMove, { passive: false });
    window.addEventListener('pointerup', onBgPointerUp, { once: true });
    window.addEventListener('pointercancel', onBgPointerUp, { once: true });
  }

  onDestroy(() => {
    window.removeEventListener('pointermove', onBgPointerMove);
    window.removeEventListener('pointerup', onBgPointerUp);
    window.removeEventListener('pointercancel', onBgPointerUp);
  });

  function onBgPointerMove(e: PointerEvent) {
    if (!camDrag || e.pointerId !== camDrag.pointerId) return;
    e.preventDefault();
    const dx = e.clientX - camDrag.x;
    const dy = e.clientY - camDrag.y;
    if (dx !== 0 || dy !== 0) camDrag.moved = true;
    const rawOrbit = camDrag.orbit - dx * 0.007;
    const wrappedOrbit = ((((rawOrbit + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI;
    const nextHeight = Math.max(-1, Math.min(5, camDrag.height + dy * 0.012));
    project.updateGPULayerParams(layerId, {
      orbit: Math.round(wrappedOrbit * 1000) / 1000,
      height: Math.round(nextHeight * 1000) / 1000,
    });
  }

  function onBgPointerUp(e: PointerEvent) {
    if (camDrag && e.pointerId !== camDrag.pointerId) return;
    const moved = !!camDrag?.moved;
    camDrag = null;
    window.removeEventListener('pointermove', onBgPointerMove);
    window.removeEventListener('pointerup', onBgPointerUp);
    window.removeEventListener('pointercancel', onBgPointerUp);
    if (moved) recordDiscreteAction();
  }

  function onWheel(e: WheelEvent) {
    e.preventDefault();
    const cur = Number(params.distance ?? 7.5);
    const next = Math.round(Math.max(2, Math.min(14, cur * Math.exp(e.deltaY * 0.0014))) * 1000) / 1000;
    if (Math.abs(next - cur) > 1e-4) {
      project.updateGPULayerParams(layerId, { distance: next });
    }
  }

  function pickObject(inst: StageInstance, e: MouseEvent) {
    e.stopPropagation();
    selectStageInstance(layerId, inst.id);
  }

  function pickLight(light: StageLight, e: MouseEvent) {
    e.stopPropagation();
    selectStageLight(layerId, light.id);
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="stage-vp-overlay"
  onpointerdown={onBgPointerDown}
  onwheel={onWheel}
>
  <svg viewBox="0 0 {Math.max(1, width)} {Math.max(1, height)}" width={width} height={height} aria-label="3D Stage viewport overlay">
    {#if showGrid}
      <g class="grid-lines" pointer-events="none">
        {#each gridSegs as seg}
          {@const pa = projector.project(seg.a)}
          {@const pb = projector.project(seg.b)}
          {#if pa.visible && pb.visible}
            <line
              x1={pa.x}
              y1={pa.y}
              x2={pb.x}
              y2={pb.y}
              class:axis-x={seg.axis === 'x'}
              class:axis-z={seg.axis === 'z'}
            />
          {/if}
        {/each}
      </g>
    {/if}

    {#if showHandles}
      <!-- Stage Light 3D wireframes (cones, softbox/strip/disc/tube frames, aim rays) -->
      {#each lights as light (light.id)}
        {@const selected = activeKind === 'light' && activeLight?.id === light.id}
        {@const swatch = stageLightSwatch(light)}
        <g
          class="light-wire"
          class:selected
          class:muted={!light.enabled}
          style="--light-col: {swatch};"
        >
          {#if light.kind === 'spot'}
            {@const cone = spotConePoints(light)}
            {@const apex = projector.project(cone.apex)}
            {@const tgt = projector.project(cone.target)}
            {@const rim2d = cone.rim.map((pt) => projector.project(pt))}
            {#if apex.visible}
              {#if rim2d.every((p) => p.visible)}
                <polygon class="cone-rim" points={polyPoints(rim2d)} />
                {#each cone.ribs as rib}
                  {@const ra = projector.project(rib[0])}
                  {@const rb = projector.project(rib[1])}
                  {#if ra.visible && rb.visible}
                    <line class="cone-rib" x1={ra.x} y1={ra.y} x2={rb.x} y2={rb.y} />
                  {/if}
                {/each}
              {/if}
              {#if tgt.visible}
                <line class="aim-ray" x1={apex.x} y1={apex.y} x2={tgt.x} y2={tgt.y} />
                <polygon
                  class="aim-diamond"
                  points="{tgt.x},{tgt.y - 5} {tgt.x + 5},{tgt.y} {tgt.x},{tgt.y + 5} {tgt.x - 5},{tgt.y}"
                />
              {/if}
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <g
                class="handle-hit"
                role="button"
                tabindex="0"
                aria-label="Select light {light.label}"
                onpointerdown={(e) => e.stopPropagation()}
                onclick={(e) => pickLight(light, e)}
              >
                <circle class="light-ring" cx={apex.x} cy={apex.y} r={selected ? 11 : 8} />
                <circle class="light-core" cx={apex.x} cy={apex.y} r={selected ? 5.5 : 4} />
                <text class="handle-label" x={apex.x + 13} y={apex.y + 4}>{light.label}</text>
              </g>
            {/if}
          {:else}
            {@const outline = areaLightOutline(light)}
            {@const ctr = projector.project(outline.center)}
            {@const tip = projector.project(outline.aimTip)}
            {@const pts = outline.loop.map((pt) => projector.project(pt))}
            {#if ctr.visible}
              {#if pts.every((p) => p.visible)}
                {#if outline.closed}
                  <polygon class="area-frame" points={polyPoints(pts)} />
                {:else}
                  <line class="tube-frame" x1={pts[0].x} y1={pts[0].y} x2={pts[1].x} y2={pts[1].y} />
                {/if}
              {/if}
              {#if tip.visible}
                <line class="aim-ray" x1={ctr.x} y1={ctr.y} x2={tip.x} y2={tip.y} />
              {/if}
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <g
                class="handle-hit"
                role="button"
                tabindex="0"
                aria-label="Select light {light.label}"
                onpointerdown={(e) => e.stopPropagation()}
                onclick={(e) => pickLight(light, e)}
              >
                <circle class="light-ring" cx={ctr.x} cy={ctr.y} r={selected ? 10 : 7} />
                <circle class="light-core" cx={ctr.x} cy={ctr.y} r={selected ? 5 : 3.5} />
                <text class="handle-label" x={ctr.x + 12} y={ctr.y + 4}>{light.label}</text>
              </g>
            {/if}
          {/if}
        </g>
      {/each}

      <!-- Stage Specter 3D object markers -->
      {#each objects as inst, idx (inst.id)}
        {@const selected = activeKind === 'object' && activeObj?.id === inst.id}
        {@const pos = inst.place.position}
        {@const center = projector.project([pos[0], pos[1] + 1, pos[2]])}
        {@const foot = projector.project([pos[0], 0, pos[2]])}
        {#if center.visible}
          <g class="obj-wire" class:selected class:muted={!!inst.hidden}>
            {#if foot.visible}
              <line class="drop-line" x1={center.x} y1={center.y} x2={foot.x} y2={foot.y} />
              <circle class="foot-dot" cx={foot.x} cy={foot.y} r="3" />
            {/if}
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <g
              class="handle-hit"
              role="button"
              tabindex="0"
              aria-label="Select {labelOf(inst)}"
              onpointerdown={(e) => e.stopPropagation()}
              onclick={(e) => pickObject(inst, e)}
            >
              <circle class="obj-ring" cx={center.x} cy={center.y} r={selected ? 13 : 9} />
              <text class="obj-num" x={center.x} y={center.y + 3.5} text-anchor="middle">{idx + 1}</text>
              <text class="handle-label obj-label" x={center.x + 16} y={center.y + 4}>{labelOf(inst)}</text>
            </g>
          </g>
        {/if}
      {/each}
    {/if}
  </svg>
</div>

<style>
  .stage-vp-overlay {
    position: absolute;
    inset: 0;
    z-index: 4;
    cursor: grab;
    user-select: none;
    touch-action: none;
  }
  .stage-vp-overlay:active {
    cursor: grabbing;
  }
  svg {
    display: block;
    width: 100%;
    height: 100%;
  }
  .grid-lines line {
    stroke: rgba(255, 255, 255, 0.1);
    stroke-width: 1;
  }
  .grid-lines line.axis-x {
    stroke: rgba(255, 95, 87, 0.38);
    stroke-width: 1.4;
  }
  .grid-lines line.axis-z {
    stroke: rgba(96, 152, 255, 0.38);
    stroke-width: 1.4;
  }
  .light-wire {
    opacity: 0.72;
  }
  .light-wire.selected {
    opacity: 1;
  }
  .light-wire.muted,
  .obj-wire.muted {
    opacity: 0.25;
  }
  .cone-rim,
  .area-frame {
    fill: color-mix(in srgb, var(--light-col) 9%, transparent);
    stroke: var(--light-col);
    stroke-width: 1.2;
    stroke-dasharray: 4 3;
    pointer-events: none;
  }
  .light-wire.selected .cone-rim,
  .light-wire.selected .area-frame {
    fill: color-mix(in srgb, var(--light-col) 18%, transparent);
    stroke-width: 1.8;
    stroke-dasharray: none;
  }
  .tube-frame {
    stroke: var(--light-col);
    stroke-width: 3.5;
    stroke-linecap: round;
    pointer-events: none;
  }
  .cone-rib {
    stroke: var(--light-col);
    stroke-width: 1;
    opacity: 0.55;
    pointer-events: none;
  }
  .aim-ray {
    stroke: var(--light-col);
    stroke-width: 1;
    stroke-dasharray: 3 4;
    opacity: 0.5;
    pointer-events: none;
  }
  .aim-diamond {
    fill: var(--light-col);
    opacity: 0.75;
    pointer-events: none;
  }
  .handle-hit {
    cursor: pointer;
    pointer-events: auto;
  }
  .light-ring {
    fill: rgba(10, 12, 18, 0.72);
    stroke: var(--light-col);
    stroke-width: 1.6;
  }
  .light-wire.selected .light-ring {
    stroke-width: 2.4;
    filter: drop-shadow(0 0 6px var(--light-col));
  }
  .light-core {
    fill: var(--light-col);
  }
  .drop-line {
    stroke: rgba(110, 168, 255, 0.35);
    stroke-width: 1;
    stroke-dasharray: 3 3;
    pointer-events: none;
  }
  .foot-dot {
    fill: rgba(110, 168, 255, 0.5);
    pointer-events: none;
  }
  .obj-ring {
    fill: rgba(14, 18, 28, 0.82);
    stroke: rgba(255, 255, 255, 0.45);
    stroke-width: 1.5;
  }
  .obj-wire.selected .obj-ring {
    fill: rgba(45, 76, 170, 0.9);
    stroke: #8bb4ff;
    stroke-width: 2.2;
    filter: drop-shadow(0 0 7px rgba(110, 168, 255, 0.75));
  }
  .obj-num {
    fill: #eef3ff;
    font-size: 10px;
    font-weight: 700;
    font-family: var(--ga-font-mono, ui-monospace, monospace);
    pointer-events: none;
  }
  .handle-label {
    fill: rgba(240, 244, 255, 0.9);
    font-size: 11px;
    font-weight: 600;
    paint-order: stroke;
    stroke: rgba(6, 8, 12, 0.88);
    stroke-width: 3px;
    stroke-linejoin: round;
    pointer-events: none;
  }
</style>
