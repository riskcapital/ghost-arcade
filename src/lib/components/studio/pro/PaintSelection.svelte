<script lang="ts">
  /**
   * Paint's Select tool on screen: the lasso, the box with its handles (corners scale, the middles of
   * the sides stretch, the dot above turns), and the selection bar. ProPaint does the dragging.
   */
  import { boxPoints, type Pt, type SelBox } from '../../../mobile/studio/pro/paint/selection';
  let { lasso, box, count, across, layerName, lift, scr, onflip, onduplicate, ondelete, ondeselect, onselectall, onacross, ondone }: {
    lasso: Pt[] | null; box: SelBox | null; count: number | null; across: boolean; layerName: string;
    /** The turn handle's distance above the box, in painting pixels. */
    lift: number;
    /** A painting point to the canvas's CSS pixels. */
    scr: (q: Pt) => Pt;
    onflip: (x: boolean) => void; onduplicate: () => void; ondelete: () => void; ondeselect: () => void; onselectall: () => void; onacross: () => void; ondone: () => void;
  } = $props();
  const bp = $derived(box ? boxPoints(box, lift) : null);
</script>

<svg class="sel-overlay" aria-hidden="true">
  {#if lasso && lasso.length > 1}<polyline points={lasso.map((q) => { const v = scr(q); return `${v.x},${v.y}`; }).join(' ')} />{/if}
  {#if bp}
    {@const cs = bp.corners.map(scr)}
    {@const tp = scr(bp.top)}
    {@const tn = scr(bp.turn)}
    <polygon points={cs.map((v) => `${v.x},${v.y}`).join(' ')} />
    <line x1={tp.x} y1={tp.y} x2={tn.x} y2={tn.y} />
    {#each cs as v, i (i)}<circle class="h" cx={v.x} cy={v.y} r="7" />{/each}
    {#each bp.edges.map(scr) as v, i (i)}<rect class="h" x={v.x - 5} y={v.y - 5} width="10" height="10" rx="2" />{/each}
    <circle class="h turn" cx={tn.x} cy={tn.y} r="8" />
  {/if}
</svg>
<div class="sel-bar" role="toolbar" aria-label="Selection">
  {#if count !== null}
    <span>{count} selected{across ? ' on all layers' : ''}</span>
    <button onclick={() => onflip(true)}>Flip ↔</button>
    <button onclick={() => onflip(false)}>Flip ↕</button>
    <button onclick={onduplicate}>Duplicate</button>
    <button onclick={ondelete}>Delete</button>
    <button onclick={ondeselect}>Deselect</button>
  {:else}
    <span>Draw around strokes on {across ? 'every shown layer' : layerName}</span>
    <button onclick={onselectall}>Select all</button>
  {/if}
  <button class:on={across} aria-pressed={across} aria-label="Select on all layers" onclick={onacross}>All layers</button>
  <button class="done" onclick={ondone}>Done</button>
</div>
