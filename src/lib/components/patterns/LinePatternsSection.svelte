<script lang="ts">
  /** The Lines panel's pattern list: new, duplicate, rename, delete, play live, edit. */
  import './patternEditor.css';
  import { launchClockPosition } from '../../stores/launchClock';
  import { bottomDrawer, openBottomDrawer } from '../../workspaces/bottomDrawer';
  import { createLinePattern, duplicateLinePattern, normalizeLinePatterns } from '../../patterns/patternModel';
  import { patternPlayback, playPattern, stopPattern } from '../../patterns/patternPlayback';
  import { patternTimes } from '../../patterns/patternPlayback';
  import { writePatterns } from '../../patterns/patternLayer';
  import { formatBeats, PATTERN_DRAWER_ID } from '../../patterns/patternLabels';
  import type { LinesContent } from '../../lines/types';
  import PatternEditorDrawer from './PatternEditorDrawer.svelte';

  let { layerId, content }: { layerId: string; content: LinesContent } = $props();

  const patterns = $derived(normalizeLinePatterns(content.patterns));
  const play = $derived($patternPlayback[layerId] ?? null);
  const editing = $derived($bottomDrawer?.id === PATTERN_DRAWER_ID && $bottomDrawer.props?.layerId === layerId ? String($bottomDrawer.props?.patternId) : null);

  function edit(patternId: string) {
    openBottomDrawer({ id: PATTERN_DRAWER_ID, component: PatternEditorDrawer, props: { layerId, patternId }, height: 330, workspaces: ['map'] });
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
    <div class="lp-item" class:editing={editing === p.id}>
      <button class="lp-play" class:live={play?.patternId === p.id && play.startBeat !== null} title="Play live / stop" onclick={() => toggle(p.id)}>
        {play?.patternId === p.id && play.startBeat !== null ? '■' : '▶'}
      </button>
      <button class="lp-name" title="Edit" onclick={() => edit(p.id)}>{p.name}</button>
      <span class="lp-len">{formatBeats(patternTimes(p).length)}</span>
      <button class="lp-icon" title="Duplicate" onclick={() => duplicate(p.id)}>⧉</button>
      <button class="lp-icon" title="Delete" onclick={() => remove(p.id)}>×</button>
    </div>
  {:else}
    <div class="pt-hint" style="padding:4px 0">Choreograph these lines: which go when, which way, and how they look. Saved patterns go on the Timeline.</div>
  {/each}
</div>
<div class="lp-actions">
  <button class="pt-btn" onclick={add} disabled={!content.elements?.length} title={content.elements?.length ? 'A new pattern' : 'Draw some lines first'}>+ New pattern</button>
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
  .lp-item.editing { border-color: var(--ga-selection-line, #5278ff); background: var(--ga-selection-bg, #1c2850); }
  .lp-play, .lp-icon { border: 0; background: none; color: var(--ga-ink-1, #9aa0ac); font-size: 11px; width: 20px; padding: 0; }
  .lp-play.live { color: var(--ga-rec, #ff5a4f); }
  .lp-icon:hover, .lp-play:hover { color: var(--ga-ink-0, #eef0f4); }
  .lp-name { flex: 1; min-width: 0; text-align: left; border: 0; background: none; color: var(--ga-ink-0, #eef0f4); font: inherit; font-size: var(--ga-text-control, 12px); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; padding: 0; }
  .lp-item.editing .lp-name { color: var(--ga-selection-ink, #cfd9ff); }
  .lp-len { color: var(--ga-ink-2, #5e6571); font-size: var(--ga-text-meta, 11px); white-space: nowrap; font-variant-numeric: tabular-nums; }
  .lp-actions { display: flex; gap: 6px; margin-bottom: 10px; }
</style>
