<script lang="ts">
  /** Stages: the quick builder. Each stage starts when the one before has finished. */
  import type { LineElement } from '../../lines/types';
  import type { LinePattern, PatternTarget } from '../../patterns/patternModel';
  import type { PatternTimes } from '../../patterns/patternChain';
  import { addStage, addToStage, removeMove, removeStage, setStageGap, updateMove } from '../../patterns/patternEdits';
  import { formatBeats, lineArrow, targetLabel } from '../../patterns/patternLabels';

  let { pattern, elements, times, selectedMoveId, onchange, onselect }: {
    pattern: LinePattern;
    elements: LineElement[];
    times: PatternTimes;
    selectedMoveId: string | null;
    onchange: (p: LinePattern) => void;
    onselect: (moveId: string | null) => void;
  } = $props();

  const groups = $derived([...new Set(elements.map((e) => e.group ?? '').filter(Boolean))]);
  const elementOf = (t: PatternTarget) => (t.kind === 'line' ? elements.find((e) => e.id === t.id) : undefined);
  const movesIn = (stageId: string) => pattern.moves.filter((m) => m.timing.mode === 'stage' && m.timing.stageId === stageId);
  const ACTION_LABEL: Record<string, string> = { drawOn: 'Draw on', drawOff: 'Draw off', wipe: 'Wipe', trace: 'Trace', flash: 'Flash', hold: 'Hold lit' };

  function add(stageId: string, value: string) {
    if (!value) return;
    const [kind, ...rest] = value.split(':');
    const r = addToStage(pattern, stageId, { kind: kind as PatternTarget['kind'], id: rest.join(':') });
    if (!r.moveId) return;
    onchange(r.pattern);
    onselect(r.moveId);
  }

  function addAllLines(stageId: string) {
    let p = pattern;
    for (const el of elements) p = addToStage(p, stageId, { kind: 'line', id: el.id }).pattern;
    onchange(p);
  }

  function summary(stageId: string): string {
    const ms = movesIn(stageId);
    if (!ms.length) return 'Empty';
    const actions = [...new Set(ms.map((m) => ACTION_LABEL[m.action]))].join(' / ');
    const span = times.stages.get(stageId);
    return `${actions} · ${formatBeats(span ? span.end - span.start : 0)}`;
  }
</script>

<div class="pt-eyebrow">Stages: each starts when the one before finishes</div>
{#each pattern.stages as stage, i (stage.id)}
  <div class="st" data-stage={i + 1}>
    <div class="st-head">
      <span class="st-n">Stage {i + 1}</span>
      <span class="st-sum">{summary(stage.id)}</span>
      <span class="pt-gap"></span>
      {#if i > 0}
        <label class="st-gap" title="Beats after the stage before ends; below 0 overlaps it">
          Gap
          <input class="pt-input pt-num" type="number" step="0.5" value={stage.gap}
            onchange={(e) => onchange(setStageGap(pattern, stage.id, parseFloat((e.target as HTMLInputElement).value) || 0))} />
        </label>
      {/if}
      <button class="st-x" title="Remove this stage and its moves" onclick={() => onchange(removeStage(pattern, stage.id))}>×</button>
    </div>
    <div class="st-chips">
      {#each movesIn(stage.id) as m (m.id)}
        <span class="chip" class:sel={m.id === selectedMoveId}>
          <button class="chip-name" onclick={() => onselect(m.id)}>{targetLabel(m.target, elements)}</button>
          <button class="chip-dir" title="Flip direction" onclick={() => onchange(updateMove(pattern, m.id, { reverse: !m.reverse }))}>{lineArrow(elementOf(m.target), m.reverse)}</button>
          <button class="chip-x" title="Remove" onclick={() => { onchange(removeMove(pattern, m.id)); if (m.id === selectedMoveId) onselect(null); }}>×</button>
        </span>
      {/each}
      <select class="pt-select st-add" value="" onchange={(e) => { add(stage.id, (e.target as HTMLSelectElement).value); (e.target as HTMLSelectElement).value = ''; }}>
        <option value="">+ Line…</option>
        {#each elements as el (el.id)}<option value={`line:${el.id}`}>{el.name}</option>{/each}
        {#if groups.length}
          <optgroup label="Groups">
            {#each groups as g}<option value={`group:${g}`}>Group {g}</option>{/each}
          </optgroup>
        {/if}
      </select>
      {#if !movesIn(stage.id).length && elements.length}
        <button class="pt-btn" onclick={() => addAllLines(stage.id)}>All lines</button>
      {/if}
    </div>
  </div>
{/each}
<div class="pt-row">
  <button class="pt-btn" onclick={() => onchange(addStage(pattern))}>+ Stage</button>
  <span class="pt-hint">Click an arrow to flip a line's direction.</span>
</div>

<style>
  .st {
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 4px);
    background: var(--ga-sub, #171a22);
    padding: 6px 8px;
    margin-bottom: 6px;
  }
  .st-head { display: flex; align-items: center; gap: 8px; min-height: 22px; }
  .st-n { font-weight: var(--ga-weight-title, 650); white-space: nowrap; }
  .st-sum { color: var(--ga-ink-1, #9aa0ac); font-size: var(--ga-text-meta, 11px); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .st-gap { display: flex; align-items: center; gap: 4px; color: var(--ga-ink-1, #9aa0ac); font-size: var(--ga-text-meta, 11px); }
  .st-x, .chip-x { border: 0; background: none; color: var(--ga-ink-2, #5e6571); font-size: 14px; padding: 0 2px; line-height: 1; }
  .st-x:hover, .chip-x:hover { color: var(--ga-ink-0, #eef0f4); }
  .st-chips { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 5px; align-items: center; }
  .st-add { width: auto; max-width: 120px; }
  .chip {
    display: inline-flex; align-items: center; height: 22px; white-space: nowrap;
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12)); border-radius: var(--ga-r-hard, 4px);
    background: var(--ga-slot, #0f1218);
  }
  .chip.sel { border-color: var(--ga-selection-line, #5278ff); background: var(--ga-selection-bg, #1c2850); }
  .chip-name, .chip-dir { border: 0; background: none; font: inherit; font-size: var(--ga-text-meta, 11px); color: var(--ga-ink-0, #eef0f4); padding: 0 4px 0 7px; }
  .chip.sel .chip-name { color: var(--ga-selection-ink, #cfd9ff); }
  .chip-dir { padding: 0 3px; font-size: 13px; color: var(--ga-selection-line, #5278ff); }
</style>
