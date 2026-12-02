<script lang="ts">
  /**
   * Every parameter of a visual, always open: the few a performer rides most first, then Look,
   * Motion, Colour and Audio, each with its name and how many it holds. Used for a deck layer's
   * clip in Play and a surface's own clip in Map.
   */
  import Icon from '../StudioIcon.svelte';
  import InfoTip from '../ui/InfoTip.svelte';
  import type { ISFInput } from '../../../isf/parser';
  import { groupParams, paramLabel } from '../../../mobile/studio/paramGroups';

  type Value = number | boolean | number[];
  let {
    inputs,
    values,
    onchange,
    onstart,
    loading = false,
  }: {
    inputs: ISFInput[];
    values: Record<string, Value>;
    onchange: (name: string, value: Value) => void;
    /** Before a change that is one undo step (a slider's press, a switch, a menu). */
    onstart: () => void;
    /** The visual is still being prepared, so its parameters are not known yet. */
    loading?: boolean;
  } = $props();

  const shown = $derived(inputs.filter((p) => ['float', 'long', 'bool', 'color', 'point2D', 'event'].includes(p.TYPE)));
  const grouped = $derived(groupParams(shown));
  const ICONS: Record<string, string> = { look: 'look', motion: 'wave', colour: 'paint', audio: 'mic' };
  const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
  const lo = (p: ISFInput) => num(p.MIN, 0);
  const hi = (p: ISFInput) => num(p.MAX, 1);
  const value = (p: ISFInput) => values[p.NAME] ?? p.DEFAULT;
  const fill = (v: number, a: number, b: number) => (b > a ? Math.max(0, Math.min(1, (v - a) / (b - a))) : 0);
  const show = (v: number, p: ISFInput) => (p.TYPE === 'long' ? String(Math.round(v)) : Math.abs(hi(p) - lo(p)) >= 20 ? v.toFixed(0) : v.toFixed(2));
  function hex(v: unknown) {
    const c = Array.isArray(v) ? v : [1, 1, 1];
    return '#' + c.slice(0, 3).map((n) => Math.round(Math.max(0, Math.min(1, Number(n))) * 255).toString(16).padStart(2, '0')).join('');
  }
  const rgba = (h: string) => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255, 1];
</script>

{#snippet row(p: ISFInput)}
  {@const label = paramLabel(p)}
  {#if p.TYPE === 'bool'}
    <label class="pp-row toggle"><span>{label}</span><input type="checkbox" role="switch" checked={Boolean(value(p))} onchange={(e) => { onstart(); onchange(p.NAME, e.currentTarget.checked); }} /></label>
  {:else if p.TYPE === 'color'}
    <label class="pp-row colour"><span>{label}</span><input type="color" value={hex(value(p))} onchange={(e) => { onstart(); onchange(p.NAME, rgba(e.currentTarget.value)); }} /></label>
  {:else if p.TYPE === 'event'}
    <div class="pp-row"><span>{label}</span><button onclick={() => onchange(p.NAME, num(value(p), 0) + 1)}>Fire</button></div>
  {:else if p.TYPE === 'long' && p.VALUES?.length}
    <label class="pp-row"><span>{label}</span><select value={num(value(p), Number(p.VALUES[0]))} onchange={(e) => { onstart(); onchange(p.NAME, Number(e.currentTarget.value)); }}>{#each p.VALUES as v, i}<option value={v}>{p.LABELS?.[i] || v}</option>{/each}</select></label>
  {:else if p.TYPE === 'point2D'}
    {#each [0, 1] as axis}
      {@const point = (Array.isArray(value(p)) ? value(p) : [0, 0]) as number[]}
      {@const a = Array.isArray(p.MIN) ? p.MIN[axis] : 0}
      {@const b = Array.isArray(p.MAX) ? p.MAX[axis] : 1}
      <label class="pp-row slider"><span>{label} {axis ? 'Y' : 'X'}</span><input type="range" min={a} max={b} step={(b - a) / 200} value={point[axis]} data-default={Array.isArray(p.DEFAULT) ? p.DEFAULT[axis] : undefined} style:--range-fill={fill(point[axis], a, b)} onpointerdown={onstart} oninput={(e) => { const next = [...point]; next[axis] = Number(e.currentTarget.value); onchange(p.NAME, next); }} /><output>{point[axis].toFixed(2)}</output></label>
    {/each}
  {:else}
    {@const v = num(value(p), lo(p))}
    <label class="pp-row slider"><span>{label}</span><input type="range" min={lo(p)} max={hi(p)} step={p.TYPE === 'long' ? 1 : (hi(p) - lo(p)) / 200} value={v} data-default={typeof p.DEFAULT === 'number' ? p.DEFAULT : undefined} style:--range-fill={fill(v, lo(p), hi(p))} onpointerdown={onstart} oninput={(e) => onchange(p.NAME, Number(e.currentTarget.value))} /><output>{show(v, p)}</output></label>
  {/if}
{/snippet}

<div class="pro-params">
  <div class="pp-row"><span>Audio per parameter</span><select disabled aria-disabled="true" aria-label="Audio per parameter, coming in a later update"><option>Off</option></select><InfoTip label="About audio per parameter" text="Coming in a later update: choose a sound (bass, mids, highs, beat) or a slow sweep for any single parameter, as on the desktop. Today Audio response moves the whole visual with the music." /></div>
  {#if loading}<p class="pp-empty">Getting the visual ready…</p>
  {:else if !shown.length}<p class="pp-empty">This visual has no parameters.</p>{/if}
  {#if grouped.pinned.length}
    <div class="pp-group">
      <h5><Icon name="sliders" size={14} /><span>Main</span><em>{grouped.pinned.length}</em></h5>
      {#each grouped.pinned as p (p.NAME)}{@render row(p)}{/each}
    </div>
  {/if}
  {#each grouped.groups as group (group.id)}
    <div class="pp-group">
      <h5><Icon name={ICONS[group.id]} size={14} /><span>{group.label}</span><em>{group.params.length}</em></h5>
      {#each group.params as p (p.NAME)}{@render row(p)}{/each}
    </div>
  {/each}
</div>
