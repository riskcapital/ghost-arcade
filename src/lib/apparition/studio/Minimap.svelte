<!--
  The canvas overview, bottom right: every block as a small coloured box and
  the view as a frame. Click or drag in it to move the view there.
-->
<script lang="ts">
  interface Box {
    id: string;
    x: number;
    y: number;
    w: number;
    h: number;
    color: string;
  }
  interface Props {
    boxes: Box[];
    pan: { x: number; y: number };
    zoom: number;
    view: { w: number; h: number };
    onpan: (pan: { x: number; y: number }) => void;
  }
  let { boxes, pan, zoom, view, onpan }: Props = $props();

  const W = 176;
  const H = 108;
  const world = $derived.by(() => {
    const vx = -pan.x / zoom, vy = -pan.y / zoom, vw = view.w / zoom, vh = view.h / zoom;
    const xs = [...boxes.map((b) => b.x), vx], ys = [...boxes.map((b) => b.y), vy];
    const x2 = [...boxes.map((b) => b.x + b.w), vx + vw], y2 = [...boxes.map((b) => b.y + b.h), vy + vh];
    const minX = Math.min(...xs) - 40, minY = Math.min(...ys) - 40;
    const w = Math.max(...x2) + 40 - minX, h = Math.max(...y2) + 40 - minY;
    const k = Math.min(W / w, H / h);
    return { minX, minY, k, vx, vy, vw, vh, ox: (W - w * k) / 2, oy: (H - h * k) / 2 };
  });
  let dragging = false;
  function go(e: PointerEvent) {
    const r = (e.currentTarget as SVGElement).getBoundingClientRect();
    const g = world;
    const gx = (e.clientX - r.left - g.ox) / g.k + g.minX;
    const gy = (e.clientY - r.top - g.oy) / g.k + g.minY;
    onpan({ x: view.w / 2 - gx * zoom, y: view.h / 2 - gy * zoom });
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<svg
  class="minimap"
  width={W}
  height={H}
  onpointerdown={(e) => {
    e.stopPropagation();
    dragging = true;
    (e.currentTarget as SVGElement).setPointerCapture(e.pointerId);
    go(e);
  }}
  onpointermove={(e) => dragging && go(e)}
  onpointerup={() => (dragging = false)}
  aria-label="Overview"
>
  {#each boxes as b (b.id)}
    <rect x={world.ox + (b.x - world.minX) * world.k} y={world.oy + (b.y - world.minY) * world.k} width={Math.max(2, b.w * world.k)} height={Math.max(2, b.h * world.k)} rx="1.5" fill={b.color} opacity="0.75" />
  {/each}
  <rect class="view" x={world.ox + (world.vx - world.minX) * world.k} y={world.oy + (world.vy - world.minY) * world.k} width={world.vw * world.k} height={world.vh * world.k} rx="2" />
</svg>

<style>
  .minimap {
    position: absolute;
    right: 10px;
    bottom: 10px;
    z-index: 4;
    background: color-mix(in srgb, var(--ga-panel) 90%, transparent);
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard);
    cursor: pointer;
  }
  .view {
    fill: color-mix(in srgb, var(--ga-ink-0) 6%, transparent);
    stroke: var(--ga-ink-1);
    stroke-width: 1;
  }
</style>
