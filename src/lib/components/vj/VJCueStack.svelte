<script lang="ts">
  /**
   * The cue stack in Perform's right column: GO / STANDBY, Back / Stop /
   * Reset, the cue list and (folded) pads & phrases. It is the Timeline's
   * Perform panel, moved here so the show and the decks run from one place;
   * Space / Enter is GO while it has focus, Shift+Space is Back.
   *
   * With no show (no cues, nothing playing) it stays folded to one line, so
   * the decks' params and shader picker keep the room; it opens on its own
   * once the show has cues or plays, and a click opens it any time.
   */
  import { get } from 'svelte/store';
  import PerformPanel from '../show/timeline/perform/PerformPanel.svelte';
  import { cueList } from '../../show/cueList';
  import { showTimeline } from '../../stores/showTimeline';

  const FOLD_KEY = 'ga.perform.cueStackFolded';
  let folded = $state(typeof localStorage !== 'undefined' && localStorage.getItem(FOLD_KEY) === '1');
  let selectedMarkerId = $state<string | null>(null);
  /** Opened by hand while there is no show yet (this session only). */
  let openedEmpty = $state(false);
  const hasShow = $derived($cueList.cues.length > 0 || $showTimeline.isPlaying);
  const shut = $derived(folded || (!hasShow && !openedEmpty));

  function toggle() {
    if (!hasShow) {
      // No show yet: open or close it for now, without changing the saved fold.
      if (shut && folded) { folded = false; try { localStorage.setItem(FOLD_KEY, '0'); } catch { /* private mode */ } }
      openedEmpty = shut;
      return;
    }
    folded = !folded;
    try { localStorage.setItem(FOLD_KEY, folded ? '1' : '0'); } catch { /* private mode */ }
  }

  function addMarker() {
    const cues = get(cueList);
    const show = get(showTimeline);
    const cueId = cues.selectedCueId ?? cues.standbyCueId ?? cues.cues[0]?.id ?? null;
    selectedMarkerId = cueList.addMarker(show.currentTime, cueId, '', show.doc);
    showTimeline.select(null);
  }
</script>

<section class="vj-cue-stack" class:folded={shut} data-vj-cue-stack aria-label="Cue stack">
  <header>
    <button class="title" aria-expanded={!shut} onclick={toggle} title={shut ? 'Show the cue stack' : 'Fold the cue stack'}>
      <span class="caret" class:open={!shut}>▸</span>Cue stack
    </button>
    {#if hasShow}
      <span class="keys">Space <kbd>GO</kbd> · Shift+Space <kbd>Back</kbd></span>
    {:else if shut}
      <span class="keys">No show yet</span>
    {/if}
  </header>
  {#if !shut}
    <div class="body">
      <PerformPanel {selectedMarkerId} onselectmarker={(id) => (selectedMarkerId = id)} onaddmarker={addMarker} padsFolded />
    </div>
  {/if}
</section>

<style>
  .vj-cue-stack {
    flex: 0 1 auto;
    min-height: 0;
    max-height: 52%;
    display: flex;
    flex-direction: column;
    border-bottom: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    padding-bottom: 8px;
  }
  .vj-cue-stack.folded { flex: 0 0 auto; padding-bottom: 4px; }
  header { display: flex; align-items: center; gap: 8px; min-height: 24px; }
  .title {
    display: flex; align-items: center; gap: 6px; padding: 0; border: 0; background: none; cursor: pointer;
    color: var(--ga-ink-1, #c9ced8); font: inherit; font-size: var(--ga-text-eyebrow, 10px); font-weight: 600;
    letter-spacing: var(--ga-type-label-tracking, .08em); text-transform: uppercase;
  }
  .title:hover { color: var(--ga-ink-0, #eef0f4); }
  .caret { display: inline-block; transition: transform .12s; }
  .caret.open { transform: rotate(90deg); }
  .keys { margin-left: auto; color: var(--ga-ink-3, #6b7180); font-size: var(--ga-text-meta, 11px); }
  kbd { font: inherit; color: var(--ga-ink-2, #8a8f99); }
  .body { min-height: 0; overflow: auto; padding-top: 6px; }
</style>
