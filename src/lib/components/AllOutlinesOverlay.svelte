<script lang="ts">
  import { layers, selectedLayerId } from '../stores/layers';
  import { showAllOutlines, showOutlineNames, surfaceTestCards } from '../stores/mappingTools';
  import { layerSnapOutline } from '../utils/mappingSnap';

  /**
   * Every visible surface's outline and name over the mapping canvas (the
   * All outlines switch), so overlapping and hidden-behind surfaces can be
   * seen and told apart. Drawn in canvas pixels; it takes no clicks.
   */
  export let canvasX = 0;
  export let canvasY = 0;
  export let canvasWidth = 0;
  export let canvasHeight = 0;
  export let zoom = 1;

  $: outlines = $showAllOutlines
    ? $layers
        .map((layer, index) => ({ layer, index, outline: layer.visible ? layerSnapOutline(layer) : null }))
        .filter((o) => o.outline && o.outline.path.length >= 2)
        .map(({ layer, index, outline }) => {
          const pts = outline!.path.map((p) => ({ x: p.x * canvasWidth, y: (1 - p.y) * canvasHeight }));
          const c = outline!.corners.length ? outline!.corners : outline!.path;
          const cx = c.reduce((s, p) => s + p.x, 0) / c.length;
          const cy = c.reduce((s, p) => s + p.y, 0) / c.length;
          return {
            id: layer.id,
            name: layer.name,
            number: $layers.length - index,
            points: pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '),
            label: { x: cx * canvasWidth, y: (1 - cy) * canvasHeight },
            selected: layer.id === $selectedLayerId,
            locked: !!layer.locked,
            card: $surfaceTestCards.has(layer.id),
          };
        })
    : [];
</script>

{#if outlines.length}
  <div class="all-outlines" style="left: {canvasX}px; top: {canvasY}px; width: {canvasWidth}px; height: {canvasHeight}px;">
    <svg width={canvasWidth} height={canvasHeight} aria-hidden="true">
      {#each outlines as o (o.id)}
        <polygon points={o.points} class="outline" class:selected={o.selected} class:locked={o.locked} vector-effect="non-scaling-stroke" />
      {/each}
    </svg>
    {#each $showOutlineNames ? outlines : [] as o (o.id)}
      <span class="pill" class:selected={o.selected} style="left: {o.label.x}px; top: {o.label.y}px; transform: scale({1 / Math.max(0.1, zoom)}) translate(-50%, 26px);">
        <b>{o.number}</b><span class="layer-name" translate="no">{o.name}</span>{#if o.locked}<i>Locked</i>{/if}{#if o.card}<i>Test card</i>{/if}
      </span>
    {/each}
  </div>
{/if}

<style>
  .all-outlines {
    position: absolute;
    pointer-events: none;
    z-index: 4;
  }
  svg {
    position: absolute;
    inset: 0;
    overflow: visible;
  }
  .outline {
    fill: none;
    stroke: rgba(255, 255, 255, 0.55);
    stroke-width: 1.25;
    stroke-dasharray: 6 4;
  }
  .outline.locked {
    stroke: rgba(255, 255, 255, 0.3);
  }
  .outline.selected {
    stroke: var(--ga-selection-line, #4d9bff);
    stroke-dasharray: none;
    stroke-width: 1.5;
  }
  .pill {
    position: absolute;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 2px 8px 2px 3px;
    border-radius: 999px;
    background: rgba(12, 14, 18, 0.78);
    border: 1px solid rgba(255, 255, 255, 0.16);
    color: #e8ecf2;
    font-size: 11px;
    line-height: 16px;
    white-space: nowrap;
    transform-origin: 0 0;
  }
  .pill b {
    min-width: 16px;
    height: 16px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.14);
    font-weight: 600;
    font-size: 10px;
    text-align: center;
  }
  .pill i {
    font-style: normal;
    opacity: 0.6;
  }
  .pill.selected {
    border-color: var(--ga-selection-line, #4d9bff);
  }
</style>
