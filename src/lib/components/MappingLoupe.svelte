<script lang="ts">
  /**
   * Mapping loupe: while a point is dragged on the canvas, a circle near the
   * cursor shows the output under it, magnified, with a crosshair, so an edge
   * can be put on the exact pixel. The picture is the core's output, shared
   * into this window (window.simSharedTexture), read only while dragging.
   */
  import { onDestroy, onMount } from 'svelte';
  import { mappingLoupeEnabled } from '../stores/mappingLoupe';
  import { claimSimSharedTexture, releaseSimSharedTexture } from '../sync/simSharedTexture';

  let { canvasEl }: { canvasEl: HTMLElement | undefined } = $props();

  const SIZE = 150;
  const MAG = 6;
  const HANDLE = '.handle, .vertex-handle, .cp-handle, .tangent-handle, .mask-anchor, .mask-handle';

  interface Bridge {
    available: boolean;
    attach(force?: boolean): Promise<{ ok: boolean; reason?: string }>;
    info(): { width: number; height: number; flipped: boolean } | null;
    frame(): VideoFrame | null;
  }
  const bridge = (): Bridge | null => {
    const b = (window as unknown as { simSharedTexture?: Bridge }).simSharedTexture;
    return b?.available ? b : null;
  };

  let active = $state(false);
  let cursor = $state({ x: 0, y: 0 });
  let canvas: HTMLCanvasElement | undefined = $state();
  let attached = false;
  let raf = 0;
  const loupeOwner = {};
  let host: HTMLDivElement | undefined = $state();

  function onDown(e: PointerEvent) {
    if (!$mappingLoupeEnabled || e.button !== 0) return;
    const t = e.target as Element | null;
    if (!t?.closest?.(HANDLE) || !canvasEl) return;
    active = true;
    cursor = { x: e.clientX, y: e.clientY };
    // Every drag start revalidates: main answers "unchanged" when the core
    // still has the same output surface and size, and sends the new one when
    // it was replaced (resize, GPU restart), so the loupe never samples an
    // old surface. Forced when this window holds no texture at all.
    const b = bridge();
    if (b) {
      claimSimSharedTexture(loupeOwner);
      attached = true;
      void b.attach(!b.info()).then((r) => { if (!r?.ok) attached = false; }, () => { attached = false; });
    }
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(draw);
  }
  function onMove(e: PointerEvent) {
    if (active) cursor = { x: e.clientX, y: e.clientY };
  }
  function onUp() {
    active = false;
    cancelAnimationFrame(raf);
  }

  function draw() {
    if (!active) return;
    raf = requestAnimationFrame(draw);
    const c = canvas;
    if (!c || !canvasEl) return;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== SIZE * dpr) { c.width = c.height = SIZE * dpr; }
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, SIZE, SIZE);
    const r = canvasEl.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return;
    // The cursor as a fraction of the canvas, and how much of it the loupe shows.
    const u = (cursor.x - r.left) / r.width;
    const v = (cursor.y - r.top) / r.height;
    const spanU = SIZE / (MAG * r.width);
    const spanV = SIZE / (MAG * r.height);
    const b = bridge();
    const frame = attached ? b?.frame() : null;
    if (frame) {
      const W = frame.displayWidth, H = frame.displayHeight;
      const flipped = !!b?.info()?.flipped;
      ctx.imageSmoothingEnabled = false;
      if (flipped) {
        ctx.save();
        ctx.translate(0, SIZE);
        ctx.scale(1, -1);
        ctx.drawImage(frame, (u - spanU / 2) * W, (1 - v - spanV / 2) * H, spanU * W, spanV * H, 0, 0, SIZE, SIZE);
        ctx.restore();
      } else {
        ctx.drawImage(frame, (u - spanU / 2) * W, (v - spanV / 2) * H, spanU * W, spanV * H, 0, 0, SIZE, SIZE);
      }
      frame.close();
    }
    // Crosshair: a gap in the middle so the pixel under it stays visible.
    const m = SIZE / 2;
    ctx.lineWidth = 1;
    for (const [col, w] of [['rgba(0,0,0,0.7)', 3], ['#fff', 1]] as const) {
      ctx.strokeStyle = col;
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.moveTo(m, 6); ctx.lineTo(m, m - 5);
      ctx.moveTo(m, m + 5); ctx.lineTo(m, SIZE - 6);
      ctx.moveTo(6, m); ctx.lineTo(m - 5, m);
      ctx.moveTo(m + 5, m); ctx.lineTo(SIZE - 6, m);
      ctx.stroke();
    }
  }

  // Up and to the side of the cursor, kept inside the window.
  const pos = $derived.by(() => {
    const off = 40;
    let x = cursor.x + off;
    let y = cursor.y - off - SIZE;
    if (typeof window !== 'undefined') {
      if (x + SIZE > window.innerWidth - 8) x = cursor.x - off - SIZE;
      if (y < 8) y = cursor.y + off;
    }
    return { x, y };
  });

  onMount(() => {
    if (host) document.body.appendChild(host);
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onUp, true);
  });
  onDestroy(() => {
    host?.remove();
    window.removeEventListener('pointerdown', onDown, true);
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', onUp, true);
    window.removeEventListener('pointercancel', onUp, true);
    cancelAnimationFrame(raf);
    // Release the import only if no other user in this window still needs it.
    releaseSimSharedTexture(loupeOwner);
  });
</script>

<!-- Moved to <body> on mount: the canvas view is transformed (zoom/pan), which would carry a fixed element with it. -->
<div bind:this={host} class="mapping-loupe-host">
{#if active}
  <canvas bind:this={canvas} class="mapping-loupe" style="left: {pos.x}px; top: {pos.y}px; width: {SIZE}px; height: {SIZE}px;" aria-hidden="true"></canvas>
{/if}
</div>

<style>
  .mapping-loupe {
    position: fixed;
    z-index: 10000;
    border-radius: 50%;
    border: 2px solid rgba(255, 255, 255, 0.85);
    box-shadow: 0 6px 24px rgba(0, 0, 0, 0.55);
    pointer-events: none;
    background: #000;
  }
</style>
