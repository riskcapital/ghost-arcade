<script lang="ts">
  /** The Lines panel's pattern list: new, duplicate, rename, delete, play live, edit. */
  import './patternEditor.css';
  import { launchClockPosition } from '../../stores/launchClock';
  import { bottomDrawer } from '../../workspaces/bottomDrawer';
  import { showToast } from '../../stores/errorToast';
  import { PATTERN_DRAG_TYPE, placePatternBlock } from '../../patterns/patternPlace';
  import { openPatternEditor } from './openPatternEditor';
  import TimelineIcon from '../show/timeline/TimelineIcon.svelte';
  import { createLinePattern, duplicateLinePattern, normalizeLinePatterns } from '../../patterns/patternModel';
  import { patternPlayback, playPattern, stopPattern } from '../../patterns/patternPlayback';
  import { patternTimes } from '../../patterns/patternPlayback';
  import { writePatterns } from '../../patterns/patternLayer';
  import { formatBeats, PATTERN_DRAWER_ID } from '../../patterns/patternLabels';
  import type { LinePattern } from '../../patterns/patternModel';

  let { layerId, content, rows = 'lines' }: {
    layerId: string;
    /** The layer's rows (lines, or Light Paint strokes) and its saved patterns. */
    content: { elements?: readonly unknown[]; patterns?: LinePattern[] };
    rows?: 'lines' | 'strokes';
  } = $props();

  const patterns = $derived(normalizeLinePatterns(content.patterns));
  const play = $derived($patternPlayback[layerId] ?? null);
  const editing = $derived($bottomDrawer?.id === PATTERN_DRAWER_ID && $bottomDrawer.props?.layerId === layerId ? String($bottomDrawer.props?.patternId) : null);

  function edit(patternId: string) {
    openPatternEditor({ layerId, patternId });
  }
  function toTimeline(patternId: string) {
    if (placePatternBlock(layerId, patternId)) showToast('On the Timeline at the playhead.', 'info');
  }
  function dragStart(e: DragEvent, patternId: string) {
    if (!e.dataTransfer) return;
    e.dataTransfer.setData(PATTERN_DRAG_TYPE, JSON.stringify({ layerId, patternId }));
    e.dataTransfer.effectAllowed = 'copy';
  }
  function add() {
    const p = createLinePattern(`Pattern ${patterns.length + 1}`);
    writePatterns(layerId, [...patterns, p], 'patterns:add');
    edit(p.id);
  }
  function duplicate(id: string) {
    const src = patterns.find((p) => p.id === id);
    if (src) writePatterns(layerId, [...patterns, duplicateLinePattern(src)], 'patterns:add');
  }
  function remove(id: string) {
    if (play?.patternId === id) stopPattern(layerId);
    writePatterns(layerId, patterns.filter((p) => p.id !== id), 'patterns:remove');
  }
  function toggle(id: string) {
    if (play?.patternId === id && play.startBeat !== null) stopPattern(layerId);
    else playPattern(layerId, id, launchClockPosition(performance.now()).beat);
  }
</script>

<div class="lp-label">Patterns</div>
<div class="lp-list">
  {#each patterns as p (p.id)}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="lp-item" class:editing={editing === p.id} draggable="true" ondragstart={(e) => dragStart(e, p.id)} title="Drag onto the Timeline">
      <button class="lp-play" class:live={play?.patternId === p.id && play.startBeat !== null} title="Play live / stop" onclick={() => toggle(p.id)}>
        <TimelineIcon name={play?.patternId === p.id && play.startBeat !== null ? 'stop' : 'play'} size={11} />
      </button>
      <button class="lp-name" title="Edit" onclick={() => edit(p.id)}>{p.name}</button>
      <span class="lp-len">{formatBeats(patternTimes(p).length)}</span>
      <button class="lp-icon" title="Put on the Timeline at the playhead" aria-label="Put on the Timeline" onclick={() => toTimeline(p.id)}><TimelineIcon name="out" size={13} /></button>
      <button class="lp-icon" title="Duplicate" aria-label="Duplicate" onclick={() => duplicate(p.id)}><TimelineIcon name="dup" size={13} /></button>
      <button class="lp-icon lp-del" title="Delete" aria-label="Delete" onclick={() => remove(p.id)}><TimelineIcon name="close" size={12} /></button>
    </div>
  {:else}
    <div class="pt-hint" style="padding:4px 0">{rows === 'strokes' ? 'Choreograph these strokes: which draw when, which way, and how they look. Saved patterns go on the Timeline.' : 'Choreograph these lines: which go when, which way, and how they look. Saved patterns go on the Timeline.'}</div>
  {/each}
</div>
<div class="lp-actions">
  <button class="pt-btn" onclick={add} disabled={!content.elements?.length} title={content.elements?.length ? 'A new pattern' : rows === 'strokes' ? 'Paint some strokes first' : 'Draw some lines first'}>+ New pattern</button>
  {#if play}<button class="pt-btn" onclick={() => stopPattern(layerId)}>Stop</button>{/if}
</div>

<style>
  /* As the Lines panel's section labels. */
  .lp-label {
    font-size: var(--ga-text-eyebrow); font-weight: 700; color: var(--ga-ink-2); text-transform: uppercase; letter-spacing: var(--ga-eyebrow-tracking);
    margin: 4px 0 8px;
  }
  .lp-list { display: flex; flex-direction: column; gap: 3px; margin-bottom: 6px; }
  .lp-item {
    display: flex; align-items: center; gap: 6px; height: 26px; padding: 0 4px;
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12)); border-radius: var(--ga-r-hard, 4px);
    background: var(--ga-sub, #171a22);
  }
  .lp-item { cursor: grab; }
  .lp-item.editing { border-color: var(--ga-selection-line, #5278ff); background: var(--ga-selection-bg, #1c2850); }
  .lp-play, .lp-icon {
    display: inline-flex; align-items: center; justify-content: center; flex: none;
    width: 22px; height: 22px; padding: 0; border: 1px solid transparent; border-radius: var(--ga-r-hard, 4px);
    background: none; color: var(--ga-ink-2, #5e6571); cursor: pointer;
  }
  .lp-icon:hover, .lp-play:hover { background: rgba(255, 255, 255, 0.05); }
  .lp-del:hover { color: var(--ga-rec, #ff5a4f); background: color-mix(in srgb, var(--ga-rec, #ff5a4f) 10%, transparent); border-color: color-mix(in srgb, var(--ga-rec, #ff5a4f) 30%, transparent); }
  .lp-play.live { color: var(--ga-rec, #ff5a4f); }
  .lp-icon:hover, .lp-play:hover { color: var(--ga-ink-0, #eef0f4); }
  .lp-name { flex: 1; min-width: 0; text-align: left; border: 0; background: none; color: var(--ga-ink-0, #eef0f4); font: inherit; font-size: var(--ga-text-control, 12px); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; padding: 0; }
  .lp-item.editing .lp-name { color: var(--ga-selection-ink, #cfd9ff); }
  .lp-len { color: var(--ga-ink-2, #5e6571); font-size: var(--ga-text-meta, 11px); white-space: nowrap; font-variant-numeric: tabular-nums; }
  .lp-actions { display: flex; gap: 6px; margin-bottom: 10px; }
</style>
