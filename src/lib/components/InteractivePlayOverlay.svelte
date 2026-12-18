<script lang="ts">
  /**
   * Play on canvas (playOnCanvas.ts): an overlay over the picture that
   * plays the Interactive layer under it. It takes every pointer event it
   * sees, so a play gesture never moves a warp handle. Esc stops playing.
   */
  import { onDestroy } from 'svelte';
  import { setLivePointer } from '../interactive/interactiveLive';
  import { playOnCanvas, playPointer, playTool, type Rect } from '../interactive/playOnCanvas';
  import type { Interaction } from '../mobile/studio/interactive';
  import type { WarpCorners } from '../types';

  interface Props {
    layerId: string;
    corners: WarpCorners;
    /** The picture, in the viewport's pixels. */
    canvas: Rect;
  }
  let { layerId, corners, canvas }: Props = $props();
  let el: HTMLDivElement | undefined = $state();
  let held: Interaction[] = [];
  let frame = 0;

  const viewport = () => {
    const r = el?.parentElement?.getBoundingClientRect();
    return { left: r?.left ?? 0, top: r?.top ?? 0 };
  };
  // A held pointer is resent every frame: the layer lets go of a pointer it has not heard from in 250 ms.
  function keepAlive() {
    if (!held.length) return;
    setLivePointer(layerId, held);
    frame = requestAnimationFrame(keepAlive);
  }
  function down(e: PointerEvent) {
    el?.setPointerCapture(e.pointerId);
    held = playPointer(e, viewport(), canvas, corners, $playTool, `canvas-${e.pointerId}`);
    setLivePointer(layerId, held);
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(keepAlive);
  }
  function move(e: PointerEvent) {
    const next = playPointer(e, viewport(), canvas, corners, $playTool, `canvas-${e.pointerId}`);
    if (!held.length) return;
    held = next;
    setLivePointer(layerId, held);
  }
  function up(e: PointerEvent) {
    playPointer(e, viewport(), canvas, corners, $playTool);
    held = [];
    cancelAnimationFrame(frame);
    setLivePointer(layerId, []);
  }
  function key(e: KeyboardEvent) {
    if (e.key === 'Escape') playOnCanvas.set(null);
  }
  onDestroy(() => {
    cancelAnimationFrame(frame);
    setLivePointer(layerId, []);
  });
  // Everything else a mouse does here stays here too (the viewport's mouse handlers move warp handles).
  const swallow = (e: Event) => {
    e.stopPropagation();
    e.preventDefault();
  };
</script>

<svelte:window onkeydown={key} />
<div
  bind:this={el}
  class="play-overlay"
  style:left="{canvas.x}px"
  style:top="{canvas.y}px"
  style:width="{canvas.width}px"
  style:height="{canvas.height}px"
  role="application"
  aria-label="Play the Interactive layer"
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
  onmousedown={swallow}
  onmousemove={swallow}
  onmouseup={swallow}
  oncontextmenu={swallow}
>
  <span class="play-badge">Playing on the canvas · Esc to stop</span>
</div>

<style>
  .play-overlay {
    position: absolute;
    z-index: 40;
    cursor: crosshair;
    touch-action: none;
    outline: 1px solid var(--ga-accent, #4c8dff);
    outline-offset: -1px;
  }
  .play-badge {
    position: absolute;
    top: 8px;
    left: 8px;
    padding: 3px 8px;
    border-radius: var(--ga-r-hard, 3px);
    background: rgba(5, 6, 7, 0.72);
    color: var(--ga-ink-1, #aab1bd);
    font-size: var(--ga-text-meta, 11px);
    pointer-events: none;
  }
</style>
