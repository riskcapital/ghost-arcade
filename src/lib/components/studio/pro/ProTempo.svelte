<script lang="ts">
  /** Tempo and audio, opened from the tempo chip in the top bar: tap tempo, nudge, quantize, sound source. */
  import Icon from '../StudioIcon.svelte';
  import type { ProActions, ProState } from './proTypes';
  let { s, a, compact = false }: { s: ProState; a: ProActions; compact?: boolean } = $props();
</script>

<div class="pro-tempo" class:compact>
  <div class="tempo-row">
    <output class="bpm" aria-live="polite"><strong>{s.show.bpm}</strong><small>BPM</small></output>
    <span class="beat-dots" aria-hidden="true">{#each [0, 1, 2, 3] as n}<i class:lit={s.beat === n}></i>{/each}</span>
    <button class="pro-icon" aria-label="Slower" onclick={() => a.setBpm(s.show.bpm - 1)}><Icon name="left" size={16} /></button>
    <button class="pro-icon" aria-label="Faster" onclick={() => a.setBpm(s.show.bpm + 1)}><Icon name="right" size={16} /></button>
  </div>
  <div class="tempo-row">
    <button class="grow" onclick={a.tap}>Tap tempo</button>
    <button class:active={s.show.quantize} aria-pressed={s.show.quantize} onclick={a.toggleQuantize} title="Clips start on the next beat">Quantize</button>
  </div>
  <div class="pro-seg" role="radiogroup" aria-label="Audio source">
    {#each s.audioSources as option (option.id)}<button role="radio" aria-checked={s.audioSource === option.id} class:active={s.audioSource === option.id} disabled={s.micBusy} onclick={() => a.chooseAudio(option.id)}>{option.label}</button>{/each}
  </div>
  {#if s.audioSource !== 'off'}<div class="meter" aria-hidden="true"><i style:width={`${Math.round(s.audioLevel * 100)}%`}></i></div>{/if}
</div>
