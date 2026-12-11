<script lang="ts">
  /** Lanes: every move on its line's row, on a beat ruler. Drag to move, drag the right edge to change its length. */
  import type { LineElement } from '../../lines/types';
  import type { LinePattern, PatternMove, PatternTarget } from '../../patterns/patternModel';
  import { PATTERN_MIN_LENGTH } from '../../patterns/patternModel';
  import type { PatternTimes } from '../../patterns/patternChain';
  import { setMoveStart, updateMove } from '../../patterns/patternEdits';
  import { lineArrow, targetLabel } from '../../patterns/patternLabels';
  import { strokeLabel } from '../../lines/strokeFactory';

  let { pattern, elements, times, selectedMoveId, playBeat, onchange, onselect, onpark }: {
    pattern: LinePattern;
    elements: LineElement[];
    times: PatternTimes;
    selectedMoveId: string | null;
    /** Beats into the pattern, or null when it isn't playing or parked. */
    playBeat: number | null;
    onchange: (p: LinePattern) => void;
    onselect: (moveId: string | null) => void;
    onpark: (beat: number) => void;
  } = $props();

  const SNAP = 0.25;
  const HEAD = 96;
  let trackWidth = $state(600);

  // While dragging the ruler keeps its scale, so the block stays under the pointer.
  let heldSpan = $state(0);
  const span = $derived(Math.max(8, Math.ceil(times.length / 4) * 4 + 4, heldSpan));
  const ppb = $derived(Math.max(6, trackWidth / span));
  const bars = $derived(Array.from({ length: Math.floor(span / 4) + 1 }, (_, i) => i));

  const key = (t: PatternTarget) => `${t.kind}:${t.id}`;
  const rows = $derived.by(() => {
    const out: { target: PatternTarget; label: string }[] = elements.map((e) => ({ target: { kind: 'line' as const, id: e.id }, label: e.name }));
    const seen = new Set(out.map((r) => key(r.target)));
    for (const m of pattern.moves) {
      if (seen.has(key(m.target))) continue;
      seen.add(key(m.target));
      out.push({ target: m.target, label: targetLabel(m.target, elements) });
    }
    return out;
  });
  const movesOn = (t: PatternTarget) => pattern.moves.filter((m) => key(m.target) === key(t));
  const elementOf = (t: PatternTarget) => (t.kind === 'line' ? elements.find((e) => e.id === t.id) : undefined);
  const ACTION_LABEL: Record<string, string> = { drawOn: 'Draw on', drawOff: 'Draw off', wipe: 'Wipe', trace: 'Trace', flash: 'Flash', hold: 'Hold' };

  let drag: { id: string; mode: 'move' | 'size'; x0: number; start0: number; len0: number; base: LinePattern } | null = null;

  function down(e: PointerEvent, m: PatternMove) {
    if (e.button !== 0) return;
    e.stopPropagation();
    onselect(m.id);
    const el = e.currentTarget as HTMLElement;
    const r = el.getBoundingClientRect();
    const ms = times.moves.get(m.id);
    drag = { id: m.id, mode: e.clientX > r.right - 7 ? 'size' : 'move', x0: e.clientX, start0: ms?.start ?? 0, len0: m.length, base: pattern };
    heldSpan = span;
    el.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent) {
    if (!drag) return;
    const snap = (v: number) => (e.shiftKey ? v : Math.round(v / SNAP) * SNAP);
    const d = (e.clientX - drag.x0) / ppb;
    if (drag.mode === 'size') onchange(updateMove(drag.base, drag.id, { length: Math.max(PATTERN_MIN_LENGTH, snap(drag.len0 + d)) }));
    else onchange(setMoveStart(drag.base, drag.id, Math.max(0, snap(drag.start0 + d))));
  }
  function up() { drag = null; heldSpan = 0; }

  function park(e: MouseEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    onpark(Math.max(0, Math.round(((e.clientX - r.left) / ppb) / SNAP) * SNAP));
  }
</script>

<div class="pt-eyebrow">Lanes: drag to move · drag the right edge to change length · Shift for no snap</div>
<div class="ln" style:--head={`${HEAD}px`}>
  <div class="ln-ruler">
    <span class="ln-h"></span>
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="ln-track ln-ticks" bind:clientWidth={trackWidth} onclick={park} title="Click to park the playhead here">
      {#each bars as b}<span class="ln-bar" style:left={`${b * 4 * ppb}px`}>{b + 1}</span>{/each}
      <span class="ln-end" style:left={`${times.length * ppb}px`} title="Pattern end"></span>
    </div>
  </div>
  {#each rows as row (key(row.target))}
    <div class="ln-row">
      <span class="ln-h" title={row.label}>{row.label}</span>
      <div class="ln-track">
        {#each bars as b}<span class="ln-grid" style:left={`${b * 4 * ppb}px`}></span>{/each}
        {#each movesOn(row.target) as m (m.id)}
          {@const s = times.moves.get(m.id)}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div class="mv" class:sel={m.id === selectedMoveId} class:linked={m.timing.mode === 'after'} class:flash={m.action === 'flash'}
            style:left={`${(s?.start ?? 0) * ppb}px`} style:width={`${Math.max(8, m.length * ppb - 2)}px`}
            onpointerdown={(e) => down(e, m)} onpointermove={move} onpointerup={up} onpointercancel={up}
            title={`${ACTION_LABEL[m.action]} ${lineArrow(elementOf(m.target), m.reverse)}`}>
            {#if m.timing.mode === 'after'}<span class="mv-link">↳</span>{/if}{lineArrow(elementOf(m.target), m.reverse)} {ACTION_LABEL[m.action]}{m.look ? ' · ' + strokeLabel(m.look.type) : ''}
          </div>
        {/each}
      </div>
    </div>
  {/each}
  {#if playBeat !== null}
    <span class="ln-play" style:left={`${HEAD + playBeat * ppb}px`}></span>
  {/if}
</div>

<style>
  .ln { position: relative; user-select: none; }
  .ln-ruler, .ln-row { display: grid; grid-template-columns: var(--head) minmax(0, 1fr); }
  .ln-row { height: 26px; border-bottom: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07)); }
  .ln-h { font-size: var(--ga-text-meta, 11px); color: var(--ga-ink-1, #9aa0ac); align-self: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; padding-right: 6px; }
  .ln-track { position: relative; min-width: 0; overflow: hidden; }
  .ln-ticks { height: 18px; cursor: pointer; border-bottom: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12)); }
  .ln-bar { position: absolute; top: 2px; font-size: var(--ga-text-micro, 9px); color: var(--ga-ink-2, #5e6571); padding-left: 3px; border-left: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12)); height: 14px; font-variant-numeric: tabular-nums; }
  .ln-end { position: absolute; top: 0; bottom: 0; border-left: 2px solid var(--ga-ink-2, #5e6571); }
  .ln-grid { position: absolute; top: 0; bottom: 0; border-left: 1px solid var(--ga-line, rgba(255, 255, 255, 0.07)); }
  .mv {
    position: absolute; top: 3px; height: 19px; box-sizing: border-box; padding: 0 6px; cursor: grab;
    font-size: var(--ga-text-meta, 11px); line-height: 17px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    border: 1px solid color-mix(in srgb, var(--ga-slider-fill, #4565dc) 70%, transparent);
    background: color-mix(in srgb, var(--ga-slider-fill, #4565dc) 28%, var(--ga-sub, #171a22));
    border-radius: var(--ga-r-hard, 4px); color: var(--ga-ink-0, #eef0f4);
  }
  .mv::after { content: ''; position: absolute; right: 0; top: 0; bottom: 0; width: 6px; cursor: ew-resize; }
  .mv.flash { background: color-mix(in srgb, var(--ga-focus, #ffb17f) 22%, var(--ga-sub, #171a22)); border-color: color-mix(in srgb, var(--ga-focus, #ffb17f) 60%, transparent); }
  .mv.sel { border-color: var(--ga-selection-line, #5278ff); background: var(--ga-selection-bg, #1c2850); color: var(--ga-selection-ink, #cfd9ff); box-shadow: 0 0 0 1px var(--ga-selection-line, #5278ff); }
  .mv-link { color: var(--ga-focus, #ffb17f); margin-right: 3px; }
  .ln-play { position: absolute; top: 0; bottom: 0; width: 1px; background: var(--ga-rec, #ff5a4f); pointer-events: none; }
</style>
