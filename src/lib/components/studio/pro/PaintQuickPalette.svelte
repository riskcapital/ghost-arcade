<script lang="ts">
  /**
   * Paint's quick palette: a squeeze of the Apple Pencil (Show contextual palette in Settings →
   * Apple Pencil) opens it beside the tip. The last brushes, the eraser, size, opacity, recent
   * colours, undo and redo: what a painter reaches for without leaving the stroke.
   */
  import { onMount } from 'svelte';
  import Icon from '../StudioIcon.svelte';
  import { brushById } from '../../../mobile/studio/pro/paint/brushes';
  import { isEraser, palettePlace } from '../../../mobile/studio/pro/paint/paintPencil';
  import { PAINT_CAPS } from '../../../mobile/studio/pro/paint/paintDoc';

  let { at, area, brush, recentBrushes, previews, size, opacity, color, colors, canUndo, canRedo, onbrush, onsize, onopacity, oncolor, onmorecolors, onundo, onredo, onclose }: {
    /** The Pencil's tip in the canvas's CSS pixels, or null (then top right). */
    at: { x: number; y: number } | null;
    area: { w: number; h: number };
    brush: string; recentBrushes: string[]; previews: Record<string, string>;
    size: number; opacity: number; color: string; colors: string[]; canUndo: boolean; canRedo: boolean;
    onbrush: (id: string) => void; onsize: (v: number) => void; onopacity: (v: number) => void; oncolor: (hex: string) => void;
    onmorecolors: () => void; onundo: () => void; onredo: () => void; onclose: () => void;
  } = $props();

  let box = $state<HTMLDivElement>();
  let measured = $state({ w: 300, h: 260 });
  const place = $derived(palettePlace(at, measured, area));
  onMount(() => { if (box) measured = { w: box.offsetWidth, h: box.offsetHeight }; });
  const eraser = $derived(recentBrushes.find(isEraser) ?? 'erase-soft');
  const brushes = $derived(recentBrushes.filter((id) => !isEraser(id)).slice(0, 4));
  const sizeSlider = $derived(Math.sqrt((size - 1) / (PAINT_CAPS.sizeMax - 1)));
</script>

<svelte:window onkeydown={(e) => { if (e.key === 'Escape') onclose(); }} />
<div class="qp" bind:this={box} role="dialog" aria-label="Quick palette" style:left={`${place.x}px`} style:top={`${place.y}px`}>
  <div class="qp-brushes">
    {#each brushes as id (id)}
      {@const b = brushById(id)}
      <button class="qp-brush" class:on={id === brush} aria-pressed={id === brush} onclick={() => onbrush(id)}>
        {#if previews[id]}<img src={previews[id]} alt="" />{:else}<i data-shape={b.shape}></i>{/if}<span>{b.name}</span>
      </button>
    {/each}
    <button class="qp-brush" class:on={isEraser(brush)} aria-pressed={isEraser(brush)} onclick={() => onbrush(eraser)}><Icon name="erase" size={18} /><span>Eraser</span></button>
    <button class="qp-brush" aria-label="Undo" disabled={!canUndo} onclick={onundo}><Icon name="undo" size={18} /><span>Undo</span></button>
    <button class="qp-brush" aria-label="Redo" disabled={!canRedo} onclick={onredo}><Icon name="redo" size={18} /><span>Redo</span></button>
  </div>
  <label class="qp-row"><span>Size</span><input type="range" min="0" max="1" step="0.001" value={sizeSlider} oninput={(e) => onsize(1 + Math.pow(+e.currentTarget.value, 2) * (PAINT_CAPS.sizeMax - 1))} /><b>{Math.round(size)}</b></label>
  <label class="qp-row"><span>Opacity</span><input type="range" min="0.02" max="1" step="0.01" value={opacity} oninput={(e) => onopacity(+e.currentTarget.value)} /><b>{Math.round(opacity * 100)}</b></label>
  <div class="qp-colors">
    <button class="qp-swatch now" style:--c={color} aria-label="All colours" onclick={onmorecolors}></button>
    {#each colors.filter((c) => c !== color).slice(0, 6) as c (c)}<button class="qp-swatch" style:--c={c} aria-label={`Colour ${c}`} onclick={() => oncolor(c)}></button>{/each}
  </div>
</div>

<style>
  .qp { position: absolute; z-index: 70; width: 360px; padding: 10px; display: flex; flex-direction: column; gap: 8px; border-radius: 16px; border: 1px solid var(--ga-line-3, rgba(245, 236, 222, 0.24)); background: rgba(22, 20, 15, 0.97); box-shadow: 0 20px 50px rgba(0, 0, 0, 0.6); }
  .qp-brushes { display: grid; grid-template-columns: repeat(7, 1fr); gap: 2px; }
  .qp-brush { min-height: 56px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; padding: 4px 2px; border-radius: 10px; border: 1px solid transparent; background: transparent; font-size: 12px; color: var(--ga-ink-1, #ada9a2); overflow: hidden; }
  .qp-brush:disabled { opacity: 0.35; }
  .qp-brush img, .qp-brush i { width: 40px; height: 22px; object-fit: cover; border-radius: 4px; background: #060504; }
  .qp-brush span { max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .qp-brush.on { border-color: var(--ga-coral-400, #ff7759); color: #ffc1af; background: #3a1912; }
  .qp-row { display: grid; grid-template-columns: 58px 1fr 34px; align-items: center; gap: 8px; min-height: 44px; font-size: 12px; color: var(--ga-ink-2, #89857e); }
  .qp-row input { width: 100%; height: 44px; margin: 0; accent-color: var(--ga-coral-400, #ff7759); }
  .qp-row b { font: 500 12px var(--ga-font-mono, ui-monospace); color: var(--ga-ink-0, #f2ede4); text-align: right; }
  .qp-colors { display: grid; grid-template-columns: repeat(7, 44px); justify-content: space-between; }
  .qp-swatch { width: 44px; height: 44px; border: 0; padding: 0; background: radial-gradient(circle, var(--c) 0 13px, transparent 14px); }
  .qp-swatch.now { background: radial-gradient(circle, var(--c) 0 15px, var(--ga-coral-400, #ff7759) 16px 17px, transparent 18px); }
</style>
