<script lang="ts">
  /** The bar under the program while drawing live: brush, colour, size, "Finger draws", Undo, Done. */
  import Icon from '../StudioIcon.svelte';
  import { brushById } from '../../../mobile/studio/pro/paint/brushes';
  import { LIVE_BRUSHES, LIVE_MODES, LIVE_SWATCHES, type LiveMode, type LiveTools } from './liveTools';

  let { tools = $bindable(), canUndo, onundo, onclear, onclose }: { tools: LiveTools; canUndo: boolean; onundo: () => void; onclear: () => void; onclose: () => void } = $props();
  const css = (c: [number, number, number]) => `rgb(${c.map((v) => Math.round(v * 255)).join(',')})`;
  function pickBrush(id: string) { tools = { ...tools, brushId: id, size: brushById(id)?.size ?? tools.size }; }
</script>

<div class="live-bar" role="toolbar" aria-label="Live drawing">
  <select aria-label="Brush" value={tools.brushId} onchange={(e) => pickBrush(e.currentTarget.value)}>
    {#each LIVE_BRUSHES as b (b.id)}<option value={b.id}>{b.name}</option>{/each}
  </select>
  <select aria-label="How live strokes play" value={tools.mode} onchange={(e) => (tools = { ...tools, mode: e.currentTarget.value as LiveMode })}>
    {#each LIVE_MODES as m (m.id)}<option value={m.id}>{m.label}</option>{/each}
  </select>
  <button class="icon" aria-label="Undo the last live stroke" disabled={!canUndo} onclick={onundo}><Icon name="undo" size={18} /></button>
  <button class="clear" aria-label="Clear the painting (Undo brings it back)" title="Clear (Undo brings it back)" onclick={onclear}><Icon name="trash" size={16} /></button>
  <button class="done" onclick={onclose}>Done</button>
  <div class="swatches" role="radiogroup" aria-label="Colour">
    {#each LIVE_SWATCHES as c, i (i)}<button role="radio" class="swatch" aria-checked={c.join() === tools.color.join()} aria-label={`Colour ${i + 1}`} class:on={c.join() === tools.color.join()} style:background={css(c)} onclick={() => (tools = { ...tools, color: c })}></button>{/each}
  </div>
  <input class="size" type="range" min="2" max="120" step="1" value={tools.size} oninput={(e) => (tools = { ...tools, size: Number(e.currentTarget.value) })} aria-label="Brush size" title="Size" />
  <label class="pro-switch small"><span>Finger</span><input type="checkbox" role="switch" checked={tools.fingerDraws} onchange={(e) => (tools = { ...tools, fingerDraws: e.currentTarget.checked })} aria-label="A finger draws too" /></label>
</div>

<style>
  /* One row along the bottom of the program, so the picture keeps its size. */
  .live-bar {
    position: absolute; left: 8px; right: 8px; bottom: 8px; z-index: 7; display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px;
    padding: 6px 8px;
    border: 1px solid var(--ga-line-2); border-radius: 8px; background: color-mix(in srgb, var(--ga-panel) 92%, transparent);
  }
  .live-bar > * { flex: none; }
  select { min-height: 34px; max-width: 170px; }
  .swatches { display: flex; gap: 5px; }
  .swatch { width: 24px; height: 24px; min-height: 0 !important; padding: 0 !important; border-radius: 50% !important; border: 2px solid transparent !important; box-shadow: none !important; }
  .swatch.on { border-color: #fff !important; }
  .size { width: 90px; accent-color: var(--ga-selection-line); }
  .icon, .clear { display: grid; place-items: center; width: 38px; min-height: 34px; padding: 0; }
  .done { min-height: 34px; padding: 0 14px; font-weight: 650; margin-right: auto; }
</style>
