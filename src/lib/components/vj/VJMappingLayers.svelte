<script lang="ts">
  /**
   * The Mapping layers a clip can be made from, as chips over the media
   * tray: drag one onto a clip slot (either deck) and the slot plays a copy
   * of that layer: Lines, Light Painting, an Interactive world, a fill, or
   * the layer's own media. The same drag works from Map's Layers panel.
   */
  import { project } from '../../stores/layers';
  import { clipFromMappingLayer, MAPPING_LAYER_DRAG_TYPE } from '../../vj/clipFromLayer';
  import type { Layer } from '../../types';

  const KIND: Partial<Record<Layer['type'], string>> = {
    lines: 'Lines',
    lightpainting: 'Light painting',
    interactive: 'Interactive',
    color: 'Color',
    text: 'Text',
    svg: 'SVG',
    gpu: 'Shader',
    apparition: 'Apparition 3D',
    splat: 'Point cloud',
    model3d: '3D model',
    media: 'Media',
  };
  // Only the layers a clip can play (a screen or a group cannot).
  const layers = $derived(($project?.layers ?? []).filter((l) => clipFromMappingLayer(l) !== null));

  function dragStart(e: DragEvent, layer: Layer) {
    if (!e.dataTransfer) return;
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData(MAPPING_LAYER_DRAG_TYPE, layer.id);
  }
</script>

{#if layers.length}
  <div class="vj-map-layers" role="list" aria-label="Map layers" data-vj-map-layers>
    <span class="label" title="Drag a Map layer onto a clip slot to play it from a deck">Map layers</span>
    {#each layers as layer (layer.id)}
      <span class="chip" role="listitem" draggable="true" ondragstart={(e) => dragStart(e, layer)}
        title="{layer.name}: drag onto a clip slot" data-vj-map-layer={layer.id}>
        <span class="kind">{KIND[layer.type] ?? layer.type}</span>{layer.name}
      </span>
    {/each}
  </div>
{/if}

<style>
  .vj-map-layers {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px 6px;
    overflow-x: auto;
    flex: 0 0 auto;
    border-bottom: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07));
    font-size: 11px;
    scrollbar-width: thin;
  }
  .label {
    flex: 0 0 auto;
    color: var(--ga-ink-2, #89857e);
    margin-right: 4px;
  }
  .chip {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 22px;
    padding: 0 8px;
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: 4px;
    background: var(--ga-raise, #26221c);
    color: var(--ga-ink-0, #f2ede4);
    white-space: nowrap;
    cursor: grab;
  }
  .chip:hover { border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24)); }
  .kind { color: var(--ga-ink-2, #89857e); font-size: 10px; text-transform: uppercase; letter-spacing: 0.04em; }
</style>
