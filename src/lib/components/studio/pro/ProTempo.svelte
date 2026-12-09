<script lang="ts">
  /** Tempo and audio, opened from the tempo chip in the top bar: tap tempo, nudge, quantize, sound source. */
  import Icon from '../StudioIcon.svelte';
  import type { ProActions, ProState } from './proTypes';
  let { s, a, compact = false }: { s: ProState; a: ProActions; compact?: boolean } = $props();
  // Open: the studio keeps the meter, the music's tempo and the player fresh.
  $effect(() => { a.watchTempo(true); return () => a.watchTempo(false); });
  const player = $derived(s.audioPlayer);
  const time = (seconds = 0) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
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
  {#if s.audioSource !== 'off'}<div class="meter" aria-hidden="true"><i style:width={`${Math.round(s.audioLevel * 100)}%`}></i></div>
    {#if s.audioBpm > 0 && Math.abs(s.audioBpm - s.show.bpm) >= 1}<button class="music-bpm" onclick={() => a.setBpm(s.audioBpm)}>Use {s.audioBpm} BPM from the music</button>{/if}{/if}
  {#if s.audioSource === 'player'}
    <div class="tempo-row player" role="group" aria-label="Player">
      <button class="pro-icon" aria-label="Previous track" onclick={() => a.playerCommand('previous')}><Icon name="left" size={16} /></button>
      <button class="pro-icon" aria-label={player?.playing ? 'Pause' : 'Play'} disabled={!player?.tracks.length} onclick={() => a.playerCommand(player?.playing ? 'pause' : 'play')}><Icon name={player?.playing ? 'pause' : 'play'} size={16} /></button>
      <button class="pro-icon" aria-label="Next track" onclick={() => a.playerCommand('next')}><Icon name="right" size={16} /></button>
      <button class="grow" class:active={player?.loop} aria-pressed={!!player?.loop} onclick={() => a.playerCommand('loop', { loop: !player?.loop })}>Loop</button>
    </div>
    {#if player?.tracks.length}<ul class="tracks">
      {#each player.tracks as track (track.id)}<li class:current={track.id === player.trackId}>
        <button class="track" onclick={() => a.playerCommand('play', { id: track.id, position: 0 })}><span>{track.name}</span><small>{track.id === player.trackId && player.position != null ? `${time(player.position)} / ` : ''}{time(track.duration)}</small></button>
        <button class="pro-icon" aria-label={`Remove ${track.name}`} onclick={() => a.removeAudioTrack(track.id)}><Icon name="close" size={14} /></button>
      </li>{/each}
    </ul>{/if}
    <button onclick={a.addAudioTracks}><Icon name="plus" size={16} /><span>Add audio or video</span></button>
  {/if}
</div>
