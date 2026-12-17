<script lang="ts">
  /**
   * Hybrid: Ableton Live beside Audio Lab. One compact row over Audio Lab's
   * own session: whether Live is connected, its transport, its scenes (fired
   * on Live's launch quantization) and its Loopers (one press each: record,
   * then play, then overdub). Audio Lab keeps its loops, drums, instruments
   * and Loop Station; Ableton Link keeps both on one clock.
   */
  import { onDestroy, onMount } from 'svelte';
  import { abletonBridge } from '../../ableton/abletonBridge';
  import { liveColor } from '../../ableton/abletonLinks';
  import { commandForPress, looperState } from '../../ableton/abletonLooper';
  import { abletonLink } from '../../sync/abletonLink';

  const b = $derived($abletonBridge);
  const linked = $derived($abletonLink.enabled && $abletonLink.peers > 0);

  onMount(() => abletonBridge.watchLoopers(true, 'hybrid-strip'));
  onDestroy(() => abletonBridge.watchLoopers(false, 'hybrid-strip'));

  const status = $derived(
    !b.listening ? 'Not listening for Live' : !b.connected ? 'Waiting for Live' : linked ? 'Live · one clock over Ableton Link' : 'Live · Ableton Link disabled, tempo only',
  );
</script>

<div class="hybrid" role="group" aria-label="Ableton Live in Hybrid">
  <span class="led" class:on={b.connected} class:linked={b.connected && linked} title={status}></span>
  <span class="name">Live</span>
  <button class="studio-btn" class:on={b.playing} aria-pressed={b.playing} disabled={!b.connected} onclick={() => (b.playing ? abletonBridge.stop() : abletonBridge.play())} title={b.playing ? "Stop Live's transport" : "Start Live's transport"}>{b.playing ? 'Stop' : 'Play'}</button>
  <span class="label">Scenes</span>
  <div class="scenes">
    {#each b.scenes as scene, i (i)}
      <button class="scene" class:queued={scene.queued} style="--clip: {liveColor(scene.color)}" disabled={!b.connected} onclick={() => abletonBridge.launchScene(i)} title="Launch {scene.name || `scene ${i + 1}`} in Live">{scene.name || i + 1}</button>
    {:else}
      <span class="empty">{b.connected ? 'No scenes in this set' : status}</span>
    {/each}
  </div>
  {#if b.loopers.length}
    <span class="label">Loopers</span>
    <div class="loopers">
      {#each b.loopers as looper (looper.path)}
        {@const st = looperState(looper)}
        <button class="studio-btn looper" class:rec={st === 'record' || st === 'overdub'} class:on={st === 'play'} onclick={() => abletonBridge.looperCommand(looper.path, commandForPress(looper, 'press'))} title="{looper.trackName}: {st ?? 'stopped'}. Press to record, play, then overdub">{looper.trackName}</button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .hybrid { display: flex; align-items: center; gap: 8px; min-width: 0; padding: 4px 2px 6px; border-bottom: 1px solid var(--studio-edge-soft); }
  .led { flex: 0 0 auto; width: 7px; height: 7px; border-radius: 50%; background: var(--studio-edge); }
  .led.on { background: var(--studio-slot); box-shadow: inset 0 0 0 1px var(--studio-accent); }
  .led.linked { background: var(--studio-accent); box-shadow: 0 0 6px var(--studio-accent); }
  .name { font-size: var(--ga-text-control, 12px); font-weight: var(--ga-weight-control, 600); color: var(--studio-ink); }
  .label { font-size: var(--ga-text-meta, 11px); color: var(--studio-muted); margin-left: 4px; }
  .scenes, .loopers { display: flex; gap: 4px; min-width: 0; overflow-x: auto; }
  .scenes { flex: 1; }
  .scene {
    flex: 0 0 auto;
    height: 22px;
    max-width: 120px;
    padding: 0 8px;
    border: 1px solid var(--studio-edge);
    border-left: 3px solid var(--clip, var(--studio-edge));
    border-radius: var(--studio-radius);
    background: var(--studio-cell);
    color: var(--studio-ink);
    font: inherit;
    font-size: var(--ga-text-control, 12px);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    cursor: pointer;
  }
  .scene.queued { border-color: var(--studio-accent); }
  .scene:disabled, .studio-btn:disabled { opacity: 0.45; cursor: default; }
  .empty { font-size: var(--ga-text-meta, 11px); color: var(--studio-muted); white-space: nowrap; }
  .looper.rec { border-color: var(--ga-rec, #ff3b30); color: var(--ga-rec, #ff3b30); }
</style>
