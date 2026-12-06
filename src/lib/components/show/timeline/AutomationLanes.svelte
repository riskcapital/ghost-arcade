<script lang="ts">
  /**
   * The Automation group in the lanes: its header strip and, open, the Show,
   * Keyframes, Sequencer and Lyrics lanes. Show presets and keys are drawn
   * on their own documents' clocks from 0 (the Show, the Keyframes loop);
   * lyric lines are the Timeline's own text blocks. A click opens the editor
   * (a lyric line selects its block for the Inspector).
   */
  import RowSectionLane from './RowSectionLane.svelte';
  import { AUTOMATION_LANE_HEIGHT, automationOpen, openAutomationEditor, type Span } from './automationLanes';

  interface Props {
    zoom: number;
    viewStart: number;
    viewEnd: number;
    showSpans: Span[];
    keyTimes: number[];
    keyLoop: number;
    keySummary: string;
    seqSummary: string;
    lyrics: Span[];
  }
  let { zoom, viewStart, viewEnd, showSpans, keyTimes, keyLoop, keySummary, seqSummary, lyrics }: Props = $props();

  const inView = (s: Span) => s.start + s.duration >= viewStart && s.start <= viewEnd;
  const open = $derived($automationOpen);
</script>

<RowSectionLane id="automation" />
{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="al-lane" style:height="{AUTOMATION_LANE_HEIGHT}px" data-automation-lane="show" onclick={(e) => { e.stopPropagation(); openAutomationEditor('show'); }} title="Show presets (the Show's own timeline). Click to open the Show">
    {#each showSpans.filter(inView) as s (s.id)}
      <span class="al-block show" style:left="{s.start * zoom}px" style:width="{Math.max(2, s.duration * zoom)}px">{s.label}</span>
    {:else}
      <span class="al-hint">No show presets. Click to open the Show.</span>
    {/each}
  </div>
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="al-lane" style:height="{AUTOMATION_LANE_HEIGHT}px" data-automation-lane="keyframes" onclick={(e) => { e.stopPropagation(); openAutomationEditor('keyframes'); }} title="Keys on the Keyframes tray's own {Math.round(keyLoop)} s loop. Click to open Keyframes">
    {#if keyTimes.length}
      <span class="al-loop" style:width="{keyLoop * zoom}px"></span>
      {#each keyTimes as t (t)}
        {#if t >= viewStart && t <= viewEnd}<span class="al-key" style:left="{t * zoom}px"></span>{/if}
      {/each}
      <span class="al-hint sticky">{keySummary}</span>
    {:else}
      <span class="al-hint">No keyframes. Click to open Keyframes (⌘K).</span>
    {/if}
  </div>
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="al-lane" style:height="{AUTOMATION_LANE_HEIGHT}px" data-automation-lane="sequencer" onclick={(e) => { e.stopPropagation(); openAutomationEditor('sequencer'); }} title="The Sequencer's step pattern. Click to open the Sequencer">
    <span class="al-hint sticky">{seqSummary}</span>
  </div>
  <div class="al-lane" style:height="{AUTOMATION_LANE_HEIGHT}px" data-automation-lane="lyrics">
    {#each lyrics.filter(inView) as s (s.id)}
      <button class="al-block lyric" style:left="{s.start * zoom}px" style:width="{Math.max(2, s.duration * zoom)}px" title={s.label}
        onclick={(e) => { e.stopPropagation(); openAutomationEditor('lyrics', s.id); }} data-automation-lyric={s.id}>{s.label}</button>
    {:else}
      <span class="al-hint">No lyrics. Drop a .lrc or .srt on a Text row, or use Find lyrics in the Text panel.</span>
    {/each}
  </div>
{/if}

<style>
  .al-lane {
    position: relative;
    box-sizing: border-box;
    border-bottom: 1px solid var(--ga-line, rgba(245, 236, 222, 0.07));
    cursor: pointer;
    overflow: clip;
  }
  .al-lane:hover { background: rgba(245, 236, 222, 0.025); }
  .al-block {
    position: absolute;
    top: 3px;
    bottom: 3px;
    box-sizing: border-box;
    padding: 0 6px;
    border-radius: 3px;
    font: inherit;
    font-size: 11px;
    line-height: 20px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    text-align: left;
    color: var(--ga-ink-0, #f2ede4);
  }
  .al-block.show { background: color-mix(in srgb, var(--ga-coral, #ff6f5e) 28%, #16140f); border: 1px solid color-mix(in srgb, var(--ga-coral, #ff6f5e) 55%, transparent); }
  .al-block.lyric { background: color-mix(in srgb, #d8b45a 24%, #16140f); border: 1px solid color-mix(in srgb, #d8b45a 50%, transparent); cursor: pointer; }
  .al-loop { position: absolute; left: 0; top: 13px; height: 1px; background: color-mix(in srgb, #8c78ff 40%, transparent); }
  .al-key {
    position: absolute;
    top: 9px;
    width: 9px;
    height: 9px;
    margin-left: -4.5px;
    transform: rotate(45deg);
    background: #8c78ff;
    border: 1px solid #c8bdff;
    box-sizing: border-box;
  }
  .al-hint {
    position: absolute;
    left: 8px;
    top: 0;
    line-height: 27px;
    font-size: 11px;
    color: var(--ga-ink-2, #89857e);
    white-space: nowrap;
    pointer-events: none;
  }
  .al-hint.sticky { position: sticky; left: 8px; display: inline-block; margin-left: 8px; }
</style>
