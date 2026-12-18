<!--
  The Audition bar: what drives the Studio preview. A source (a silent test
  beat, an audio file, the Audio Lab, the mic, the app's live input), play and
  pause, a small spectrum, and Kick, Snare and Drop pads for hits in silence.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { AUDITION_SOURCES, type AuditionEngine, type AuditionSource } from './auditionAudio';

  interface Props {
    engine: AuditionEngine;
  }
  let { engine }: Props = $props();

  let source = $state<AuditionSource>(engine.source);
  let playing = $state(engine.playing);
  let note = $state('');
  let fileInput = $state<HTMLInputElement | null>(null);
  let bars = $state<HTMLCanvasElement | null>(null);
  let lit = $state<Record<string, boolean>>({});

  async function choose(next: AuditionSource) {
    note = '';
    if (next === 'file') return fileInput?.click();
    try {
      await engine.useSource(next);
      source = next;
      playing = true;
    } catch {
      note = next === 'mic' ? 'The mic is not available' : 'Not available';
    }
  }
  async function pickFile(e: Event) {
    const file = (e.currentTarget as HTMLInputElement).files?.[0];
    if (!file) return;
    await engine.useSource('file', file);
    source = 'file';
    playing = true;
    note = file.name;
  }
  function toggle() {
    playing = !playing;
    engine.setPlaying(playing);
  }
  function pad(which: 'kick' | 'snare' | 'drop') {
    engine.hit(which);
    lit = { ...lit, [which]: true };
    setTimeout(() => (lit = { ...lit, [which]: false }), which === 'drop' ? 900 : 140);
  }
  onMount(() => {
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const c = bars;
      const g = c?.getContext('2d');
      if (!c || !g) return;
      const w = c.width, h = c.height, n = engine.spectrum.length;
      g.clearRect(0, 0, w, h);
      g.fillStyle = '#5cc29a';
      const bw = w / n;
      for (let i = 0; i < n; i++) {
        const v = Math.max(0.06, engine.spectrum[i]);
        g.globalAlpha = 0.45 + 0.55 * v;
        g.fillRect(i * bw + 1, h - v * h, Math.max(1, bw - 2), v * h);
      }
    };
    draw();
    return () => cancelAnimationFrame(raf);
  });
</script>

<div class="audition" role="toolbar" aria-label="Audition">
  <span class="lbl">Audition</span>
  <div class="seg">
    {#each AUDITION_SOURCES as [id, label]}
      <button class:on={source === id} onclick={() => choose(id)}>{label}</button>
    {/each}
  </div>
  <input bind:this={fileInput} type="file" accept="audio/*" hidden onchange={pickFile} />
  <button class="icon" onclick={toggle} title={playing ? 'Pause' : 'Play'} aria-label={playing ? 'Pause' : 'Play'}>{playing ? '❚❚' : '▶'}</button>
  <canvas bind:this={bars} width="112" height="22" aria-hidden="true"></canvas>
  {#if note}<span class="note" translate="no">{note}</span>{/if}
  <!-- The pads stay together at the right; on a narrow canvas they wrap as one group. -->
  <span class="pads">
    <button class="pad" class:hit={lit.kick} onclick={() => pad('kick')} title="A kick hit">Kick</button>
    <button class="pad" class:hit={lit.snare} onclick={() => pad('snare')} title="A snare hit">Snare</button>
    <button class="pad" class:hit={lit.drop} onclick={() => pad('drop')} title="A drop: everything surges for two seconds">Drop</button>
  </span>
</div>

<style>
  .audition {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 8px;
    min-height: 34px;
    padding: 4px 10px;
    box-sizing: border-box;
    border-bottom: 1px solid var(--ga-line-1);
    background: var(--ga-panel);
  }
  .lbl {
    color: var(--ga-ink-2);
    font-size: var(--ga-text-meta);
  }
  .seg {
    display: flex;
    flex-shrink: 0;
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard);
    overflow: hidden;
  }
  .seg button {
    border: none;
    border-right: 1px solid var(--ga-line-2);
    border-radius: 0;
    background: transparent;
    white-space: nowrap;
  }
  .seg button:last-child {
    border-right: none;
  }
  button {
    font: inherit;
    font-size: var(--ga-text-control);
    color: var(--ga-ink-1);
    background: var(--ga-raise);
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard);
    min-height: var(--ga-control-h-sm);
    padding: 0 10px;
    cursor: pointer;
  }
  button.on {
    background: var(--ga-selection-bg);
    color: var(--ga-selection-ink);
  }
  button.icon {
    padding: 0 8px;
    min-width: 28px;
  }
  .pad {
    min-width: 54px;
    transition: background 120ms, border-color 120ms;
  }
  .pad.hit {
    background: color-mix(in srgb, #5cc29a 30%, var(--ga-raise));
    border-color: #5cc29a;
    color: var(--ga-ink-0);
  }
  canvas {
    width: 112px;
    height: 22px;
  }
  .note {
    color: var(--ga-ink-2);
    font-size: var(--ga-text-meta);
    max-width: 180px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .pads {
    display: flex;
    gap: 6px;
    margin-left: auto;
  }
</style>
