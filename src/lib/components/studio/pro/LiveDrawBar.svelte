<script lang="ts">
  /** The bar under the program while drawing live: brush, colour, size, "Finger draws", Undo, Done. */
  import Icon from '../StudioIcon.svelte';
  import { brushById } from '../../../mobile/studio/pro/paint/brushes';
  import { LIVE_BRUSHES, LIVE_SWATCHES, type LiveTools } from './liveTools';

  let { tools = $bindable(), canUndo, onundo, onclose }: { tools: LiveTools; canUndo: boolean; onundo: () => void; onclose: () => void } = $props();
  const css = (c: [number, number, number]) => `rgb(${c.map((v) => Math.round(v * 255)).join(',')})`;
  function pickBrush(id: string) { tools = { ...tools, brushId: id, size: brushById(id)?.size ?? tools.size }; }
</script>

<div class="live-bar" role="toolbar" aria-label="Live drawing">
  <div class="brushes" role="radiogroup" aria-label="Brush">
    {#each LIVE_BRUSHES as b (b.id)}<button role="radio" aria-checked={tools.brushId === b.id} class:active={tools.brushId === b.id} onclick={() => pickBrush(b.id)}>{b.name}</button>{/each}
  </div>
  <div class="row">
    <div class="swatches" role="radiogroup" aria-label="Colour">
      {#each LIVE_SWATCHES as c, i (i)}<button role="radio" class="swatch" aria-checked={c.join() === tools.color.join()} aria-label={`Colour ${i + 1}`} class:on={c.join() === tools.color.join()} style:background={css(c)} onclick={() => (tools = { ...tools, color: c })}></button>{/each}
    </div>
    <label class="size"><span>Size</span><input type="range" min="2" max="120" step="1" value={tools.size} oninput={(e) => (tools = { ...tools, size: Number(e.currentTarget.value) })} aria-label="Brush size" /></label>
    <label class="pro-switch small"><span>Finger draws</span><input type="checkbox" role="switch" checked={tools.fingerDraws} onchange={(e) => (tools = { ...tools, fingerDraws: e.currentTarget.checked })} aria-label="A finger draws too" /></label>
    <span class="grow"></span>
    <button class="icon" aria-label="Undo the last live stroke" disabled={!canUndo} onclick={onundo}><Icon name="undo" size={18} /></button>
    <button class="done" onclick={onclose}>Done</button>
  </div>
</div>

<style>
  .live-bar { display: grid; gap: 6px; margin-top: 8px; padding: 6px 8px; border: 1px solid var(--ga-line-2); border-radius: 8px; background: var(--ga-panel); }
  .brushes { display: flex; gap: 4px; overflow-x: auto; scrollbar-width: none; }
  .brushes button { flex: none; min-height: 34px; padding: 0 12px; font-size: 12px; }
  .row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; }
  .swatches { display: flex; gap: 6px; }
  .swatch { width: 26px; height: 26px; min-height: 0 !important; padding: 0 !important; border-radius: 50% !important; border: 2px solid transparent !important; box-shadow: none !important; }
  .swatch.on { border-color: #fff !important; }
  .size { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--ga-ink-1); }
  .size input { width: 110px; accent-color: var(--ga-selection-line); }
  .grow { flex: 1; }
  .icon { display: grid; place-items: center; width: 40px; min-height: 34px; padding: 0; }
  .done { min-height: 34px; padding: 0 16px; font-weight: 650; }
</style>
