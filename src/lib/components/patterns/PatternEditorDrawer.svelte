<script lang="ts">
  /**
   * The pattern editor: a bottom drawer (workspaces/bottomDrawer.ts) for one
   * pattern of one Lines layer. Stages on the left, lanes in the middle, the
   * selected move on the right. Edits write to the layer as they happen.
   */
  import './patternEditor.css';
  import { onDestroy, onMount } from 'svelte';
  import { layers } from '../../stores/layers';
  import { launchClockPosition } from '../../stores/launchClock';
  import { closeBottomDrawer } from '../../workspaces/bottomDrawer';
  import { normalizeLinePatterns, type LinePattern, type PatternEnd } from '../../patterns/patternModel';
  import { mirrorPattern, reversePattern } from '../../patterns/patternEdits';
  import { parkPattern, patternPlayBeat, patternPlayback, patternTimes, playPattern, stopPattern } from '../../patterns/patternPlayback';
  import { patternLocalBeat } from '../../patterns/patternEval';
  import { writePattern } from '../../patterns/patternLayer';
  import { formatBeats, linesLeftToRight, PATTERN_DRAWER_ID } from '../../patterns/patternLabels';
  import PatternStages from './PatternStages.svelte';
  import PatternLanes from './PatternLanes.svelte';
  import PatternMoveInspector from './PatternMoveInspector.svelte';

  let { layerId, patternId }: { layerId: string; patternId: string } = $props();

  const layer = $derived($layers.find((l) => l.id === layerId));
  const content = $derived(layer?.type === 'lines' ? layer.linesContent : undefined);
  const elements = $derived(content?.elements ?? []);
  const pattern = $derived(normalizeLinePatterns(content?.patterns).find((p) => p.id === patternId) ?? null);
  const times = $derived(pattern ? patternTimes(pattern) : null);
  const play = $derived($patternPlayback[layerId]?.patternId === patternId ? $patternPlayback[layerId] : null);
  const playing = $derived(!!play && play.startBeat !== null);

  let selectedMoveId = $state<string | null>(null);
  const selectedMove = $derived(pattern?.moves.find((m) => m.id === selectedMoveId) ?? null);

  const now = () => launchClockPosition(performance.now()).beat;
  function change(p: LinePattern) { writePattern(layerId, p); }
  function setEnd(end: PatternEnd) { if (pattern) change({ ...pattern, end }); }

  function togglePlay() {
    if (playing) { stopPattern(layerId); return; }
    playPattern(layerId, patternId, now(), 0);
  }
  function park(beat: number) {
    if (playing) playPattern(layerId, patternId, now(), beat);
    else parkPattern(layerId, patternId, beat);
  }
  function close() {
    stopPattern(layerId);
    closeBottomDrawer(PATTERN_DRAWER_ID);
  }

  // The playhead, read from the beat clock each frame.
  let playBeat = $state<number | null>(null);
  let raf = 0;
  function tick() {
    const p = $patternPlayback[layerId];
    if (p && p.patternId === patternId && pattern && times) {
      const b = patternPlayBeat(p, now());
      const local = patternLocalBeat(b, times.length, pattern.end);
      playBeat = Math.min(local, times.length + 4);
    } else {
      playBeat = null;
    }
    raf = requestAnimationFrame(tick);
  }
  onMount(() => {
    // Opening the editor parks the pattern at its start so the stage shows it.
    if (!$patternPlayback[layerId] || $patternPlayback[layerId].patternId !== patternId) parkPattern(layerId, patternId, 0);
    raf = requestAnimationFrame(tick);
  });
  onDestroy(() => cancelAnimationFrame(raf));
</script>

<div class="pt-drawer" data-pattern-editor={patternId}>
  <div class="pt-head">
    {#if pattern}
      <span class="pt-title">Pattern</span>
      <input class="pt-input" style="width:150px" value={pattern.name} aria-label="Pattern name"
        onchange={(e) => change({ ...pattern, name: (e.target as HTMLInputElement).value.trim() || pattern.name })} />
      <button class="pt-btn" class:pt-live={playing} onclick={togglePlay} title="Play the pattern on the layer (on the app's tempo)">{playing ? '■ Stop' : '▶ Play'}</button>
      <button class="pt-btn" onclick={() => park(0)} title="Back to the start">⏮</button>
      <span class="pt-meta">{formatBeats(times?.length ?? 0)}{playBeat !== null ? ` · beat ${(playBeat + 1).toFixed(1)}` : ''}</span>
      <span class="pt-gap"></span>
      <span class="pt-meta">At the end</span>
      <span class="pt-seg">
        <button class:on={pattern.end === 'hold'} onclick={() => setEnd('hold')} title="Lines stay as they finished">Hold</button>
        <button class:on={pattern.end === 'clear'} onclick={() => setEnd('clear')} title="Every line goes dark">Clear</button>
        <button class:on={pattern.end === 'loop'} onclick={() => setEnd('loop')} title="Start again">Loop</button>
      </span>
      <span class="pt-meta">Other lines</span>
      <span class="pt-seg">
        <button class:on={pattern.others === 'off'} onclick={() => change({ ...pattern, others: 'off' })} title="Lines this pattern doesn't use stay dark">Off</button>
        <button class:on={pattern.others === 'play'} onclick={() => change({ ...pattern, others: 'play' })} title="Lines this pattern doesn't use play as usual">Play</button>
      </span>
      <button class="pt-btn" onclick={() => change(mirrorPattern(pattern, linesLeftToRight(elements)))} title="Swap left and right">Mirror</button>
      <button class="pt-btn" onclick={() => change(reversePattern(pattern))} title="Play it backwards: last stage first, on becomes off">Reverse</button>
    {:else}
      <span class="pt-title">Pattern</span><span class="pt-gap"></span>
    {/if}
    <button class="pt-btn" onclick={close} title="Close">✕</button>
  </div>
  {#if pattern && times}
    <div class="pt-body">
      <div class="pt-col">
        <PatternStages {pattern} {elements} {times} {selectedMoveId} onchange={change} onselect={(id) => (selectedMoveId = id)} />
      </div>
      <div class="pt-col">
        <PatternLanes {pattern} {elements} {times} {selectedMoveId} {playBeat} onchange={change} onselect={(id) => (selectedMoveId = id)} onpark={park} />
      </div>
      <div class="pt-col">
        <PatternMoveInspector {pattern} {elements} {times} move={selectedMove} onchange={change} onselect={(id) => (selectedMoveId = id)} />
      </div>
    </div>
  {:else}
    <div class="pt-empty">This pattern is gone (its layer or the pattern was deleted).</div>
  {/if}
</div>
