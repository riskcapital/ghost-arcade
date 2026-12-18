<!--
  The APPARITION start-up loader over each warming layer's area in the
  editor preview (never on the projector: this is the app window's DOM, over
  the native preview). The layer's outline clips it, so a mapped surface
  shows it on that surface only. A layer not in the project's list (a VJ
  deck clip) covers the canvas.
-->
<script lang="ts">
  import { project } from '../stores/layers';
  import { apparitionLoaders } from '../forge/apparitionWarmup';
  import ApparitionLoader from './ApparitionLoader.svelte';
  import type { Layer } from '../types';

  interface Props { canvasX: number; canvasY: number; canvasWidth: number; canvasHeight: number }
  let { canvasX, canvasY, canvasWidth, canvasHeight }: Props = $props();

  function area(layer: Layer | undefined) {
    if (!layer?.corners) return { x: 0, y: 0, w: canvasWidth, h: canvasHeight, clip: 'none' };
    const c = layer.corners;
    const pts = [c.topLeft, c.topRight, c.bottomRight, c.bottomLeft].map((p) => ({ x: p.x * canvasWidth, y: (1 - p.y) * canvasHeight }));
    const x0 = Math.max(0, Math.min(...pts.map((p) => p.x)));
    const y0 = Math.max(0, Math.min(...pts.map((p) => p.y)));
    const x1 = Math.min(canvasWidth, Math.max(...pts.map((p) => p.x)));
    const y1 = Math.min(canvasHeight, Math.max(...pts.map((p) => p.y)));
    const clip = `polygon(${pts.map((p) => `${(p.x - x0).toFixed(1)}px ${(p.y - y0).toFixed(1)}px`).join(', ')})`;
    return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0), clip };
  }

  const items = $derived(Object.entries($apparitionLoaders).map(([id, e]) => {
    const layer = $project.layers.find((l) => l.id === id);
    return { id, since: e.since, active: e.active, ...area(layer) };
  }).filter((it) => it.w > 4 && it.h > 4));
</script>

{#if items.length}
  <div class="apparition-loaders" style:left="{canvasX}px" style:top="{canvasY}px" style:width="{canvasWidth}px" style:height="{canvasHeight}px">
    {#each items as it (it.id)}
      <div class="loader-area" style:left="{it.x}px" style:top="{it.y}px" style:width="{it.w}px" style:height="{it.h}px" style:clip-path={it.clip}>
        <ApparitionLoader active={it.active} since={it.since} />
      </div>
    {/each}
  </div>
{/if}

<style>
  .apparition-loaders { position: absolute; pointer-events: none; z-index: 40; overflow: hidden; }
  .loader-area { position: absolute; }
</style>
