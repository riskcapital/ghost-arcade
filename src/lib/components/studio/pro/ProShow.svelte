<script lang="ts">
  /**
   * Show: runs a desktop show opened from its Export for iPad file. Cues on the left, the program
   * with now / next above the timeline in the middle, GO and the transport with the presets on the
   * right. Drawn in parts because each sits in its own column of the workspace. With no show open,
   * the middle lists the shows on this iPad and how to open one.
   */
  import Section from '../ui/Section.svelte';
  import Icon from '../StudioIcon.svelte';
  import { formatShowTime } from '../../../ipadShow/ipadShowSchema';
  import { barBeatLabel, bpmAt } from '../../../mobile/studio/pro/show/showTempo';
  import { showSession as ss } from '../../../mobile/studio/pro/show/showSession.svelte';
  import { formatBytes } from '../../../mobile/studio/assets';
  import type { IpadCue, IpadCueAction } from '../../../ipadShow/ipadShowSchema';

  let { part, onopen, onsample }: { part: 'left' | 'centre' | 'right'; onopen: () => void; onsample: () => void } = $props();

  const imported = $derived(ss.imported);
  const show = $derived(imported?.show ?? null);
  const program = $derived(show?.programs[0] ?? null);
  // Re-read the runner whenever the session ticks.
  const r = $derived((ss.beat, ss.runner));
  const t = $derived((ss.beat, r?.t ?? 0));
  const playing = $derived((ss.beat, r?.playing ?? false));
  const holding = $derived((ss.beat, r?.holding ?? false));
  const cueIndex = $derived((ss.beat, r?.cue ?? -1));
  /** The cue GO fires next (the last cue's follow target). */
  const standbyIndex = $derived((ss.beat, r?.standby() ?? -1));
  const cues = $derived(show?.cues ?? []);
  const presetName = (id: string | null | undefined) => show?.presets.find((p) => p.id === id)?.name ?? '';
  const nowPreset = $derived((ss.beat, r?.override ?? r?.presetAt() ?? null));
  const nextPreset = $derived((ss.beat, r?.nextPreset() ?? null));
  const section = $derived((ss.beat, r?.section() ?? null));
  const goLabel = $derived((ss.beat, r?.goLabel() ?? 'GO'));
  const duration = $derived(program?.duration ?? 0);

  function does(c: IpadCue): string {
    const words = (a: IpadCueAction) => a.kind === 'preset' ? `Preset · ${presetName(a.preset)}` : a.kind === 'blackout' ? (a.on ? 'Blackout' : 'Lights up')
      : a.kind === 'timeline' ? (a.op === 'seek' ? `Timeline to ${formatShowTime(a.seconds)}` : `Timeline ${a.op}`) : `${show?.surfaces.find((s) => s.id === a.surface)?.name ?? 'Surface'} to ${Math.round(a.value * 100)}%`;
    return c.actions.map(words).join(' · ') || '—';
  }
  function then(c: IpadCue): string {
    const marker = program?.markers.find((m) => m.cue === c.id);
    if (c.follow.mode === 'auto') return `Auto after ${c.follow.wait} ${c.follow.unit === 'beats' ? 'beats' : 's'}`;
    return marker ? `Marker ${formatShowTime(marker.time)}` : 'Wait for GO';
  }
  const pct = (x: number) => `${duration > 0 ? Math.max(0, Math.min(100, (x / duration) * 100)) : 0}%`;
  let lane: HTMLDivElement | undefined = $state();
  function seekAt(e: PointerEvent) {
    if (!lane || ss.locked || !duration) return;
    const box = lane.getBoundingClientRect();
    ss.seek(((e.clientX - box.left) / box.width) * duration);
  }
  const tracks = $derived((program?.tracks ?? []).slice(0, 6));
  const mediaName = (id: string | undefined) => show?.media.find((m) => m.id === id)?.name ?? '';
  const endWords = { hold: 'At end: hold the last look', rewind: 'At end: back to the start', blackout: 'At end: blackout' } as const;
</script>

{#if part === 'left'}
  <Section class="pro-box pro-cues" title="Cues" icon="controls" tone="output" subtitle={show ? `${show.name} · ${cues.length} cue${cues.length === 1 ? '' : 's'}` : ''}
    info="The desktop's cue list as it came in the show file: what each cue does and what starts it. GO (or Enter) runs the next one.">
    {#if !show}
      <p class="show-empty-note">Open a desktop show to see its cues.</p>
    {:else if !cues.length}
      <p class="show-empty-note">This show has no cue list. GO plays the timeline and moves through its sections.</p>
    {:else}
      <div class="cue-table" role="table" aria-label="Cue list">
        {#each cues as c, i (c.id)}
          <button class="cue-row" role="row" class:now={i === cueIndex} class:next={i === standbyIndex && i !== cueIndex} disabled={ss.locked} onclick={() => ss.fireCue(i)} data-cue={i}>
            <span class="num">{c.number || i + 1}</span>
            <span class="name">{c.name}{#if i === cueIndex}<em class="tag now">Now</em>{:else if i === standbyIndex}<em class="tag next">Next</em>{/if}</span>
            <span class="does">{does(c)} · {then(c)}</span>
          </button>
        {/each}
      </div>
    {/if}
  </Section>
{:else if part === 'centre'}
  {#if !show}
    <Section class="pro-box show-start" title="Open a desktop show" icon="upload" tone="output"
      info="On the computer, File → Export for iPad makes one .ghostshow file. Send it with AirDrop, a USB-C drive, the Files app or iCloud Drive, then open it here. One iPad runs one projector's output.">
      <div class="show-start-actions">
        <button class="ga-act primary" onclick={onopen}><Icon name="upload" size={18} />Open a show file…</button>
        <button onclick={onsample}><Icon name="play" size={18} />Try the sample show</button>
      </div>
      {#if ss.stored.length}
        <h3 class="show-sub">On this iPad</h3>
        <ul class="show-list">
          {#each ss.stored as st (st.folder)}
            <li><span><strong>{st.name}</strong><small>{formatBytes(st.bytes)} · opened {new Date(st.imported).toLocaleDateString()}</small></span>
              <button onclick={() => ss.reopen(st.folder)}>Open</button>
              <button class="pro-icon" aria-label={`Delete ${st.name} from this iPad`} onclick={() => ss.remove(st.folder)}><Icon name="trash" size={16} /></button></li>
          {/each}
        </ul>
      {/if}
    </Section>
  {:else}
    <Section class="pro-box show-timeline" title="Timeline" icon="note" tone="audio" subtitle={program ? `${formatShowTime(t)} / ${formatShowTime(duration)}` : 'Presets only'}
      info="The desktop's Show and Timeline, baked into segments when the show was exported. Tap the lanes to jump (unlocked). Sections hold, loop or jump as on the desktop; GO moves on.">
      {#snippet actions()}
        {#if program}<span class="show-end">{endWords[program.endAction]}</span>{/if}
      {/snippet}
      {#if program}
        <div class="show-transport">
          <button class="pro-icon" class:active={playing} aria-label={playing ? 'Pause' : 'Play'} disabled={ss.locked} onclick={() => ss.playPause()}><Icon name={playing ? 'pause' : 'play'} size={18} /></button>
          <button class="pro-icon" aria-label="Stop" disabled={ss.locked} onclick={() => ss.stopShow()}><Icon name="close" size={18} /></button>
          <strong class="show-clock">{formatShowTime(t)}<small>.{Math.floor((t % 1) * 10)}</small></strong>
          <span class="mono quiet">/ {formatShowTime(duration)}</span>
          {#if program.tempo}<span class="mono">{barBeatLabel(program.tempo, t)}</span><span class="mono quiet">♩ {Math.round(bpmAt(program.tempo, t))}</span>{/if}
          {#if section}<span class="show-section-chip" style:--c={section.color}>{section.name}{#if holding}<em>holding</em>{/if}</span>{/if}
        </div>
        <div class="show-lanes">
          <div class="lane-names">
            <span>Sections</span><span>Cues</span><span>Presets</span>
            {#each tracks as tr (tr.surface)}<span>{show.surfaces.find((s) => s.id === tr.surface)?.name ?? ''}</span>{/each}
          </div>
          <div class="lane-body" bind:this={lane} role="slider" tabindex="-1" aria-label="Show time" aria-valuemin={0} aria-valuemax={duration} aria-valuenow={Math.round(t)} onpointerdown={seekAt}>
            <div class="lane">{#each program.sections as s (s.id)}<span class="blk section" style:left={pct(s.start)} style:width={`calc(${pct(s.end - s.start)} - 2px)`} style:--c={s.color}>{s.name}{#if s.action !== 'through'}<em>{s.action === 'jump' ? `jump ×${s.passes ?? 1}` : s.action}</em>{/if}</span>{/each}</div>
            <div class="lane markers">{#each program.markers as m (m.time + m.cue)}{@const i = cues.findIndex((c) => c.id === m.cue)}<span class="marker" class:done={i <= cueIndex} style:left={pct(m.time)}>{cues[i]?.number || i + 1}</span>{/each}</div>
            <div class="lane">{#each program.presetsAt as p, n (n)}<span class="blk preset" style:left={pct(p.start)} style:width={`calc(${pct(p.end - p.start)} - 2px)`}>{presetName(p.preset)}</span>{/each}</div>
            {#each tracks as tr (tr.surface)}
              <div class="lane">{#each tr.segments as g, n (n)}{@const c = g.state.content}<span class="blk clip" style:left={pct(g.start)} style:width={`calc(${pct(g.end - g.start)} - 2px)`}>{c && 'media' in c ? mediaName(c.media) : 'Deck'}</span>{/each}</div>
            {/each}
            <i class="playhead" style:left={pct(t)} aria-hidden="true"></i>
          </div>
        </div>
      {:else}
        <p class="show-empty-note">This show has no timeline. Run it with its cues and presets.</p>
      {/if}
    </Section>
  {/if}
{:else}
  <Section class="pro-box show-run" title="Run" icon="play" tone="output" subtitle={ss.locked ? 'Locked: GO, Back, Hold and Blackout still work' : ''}
    info="GO runs the next step: it resumes a held section, leaves a loop, fires the next cue, or starts the timeline. Enter on a keyboard is GO.">
    <button class="show-go" disabled={!show} onclick={() => ss.go()} data-go>
      <strong>GO</strong><span>{goLabel}</span><kbd>Enter</kbd>
    </button>
    <div class="show-run-grid">
      <button disabled={!show || cueIndex <= 0} onclick={() => ss.back()}><Icon name="left" size={18} /><span>Back</span></button>
      <button disabled={!show || ss.locked} onclick={() => ss.stopShow()}><Icon name="close" size={18} /><span>Stop</span></button>
    </div>
  </Section>
  <Section class="pro-box show-now" title="Now and next" icon="output" tone="output">
    {#if show}
      <dl class="show-nownext">
        <div><dt>Now</dt><dd class="now">{presetName(nowPreset) || '—'}</dd></div>
        <div><dt>Next</dt><dd class="next">{nextPreset ? `${presetName(nextPreset.preset)} in ${formatShowTime(Math.max(0, nextPreset.at - t))}` : '—'}</dd></div>
        <div><dt>Show clock</dt><dd class="mono">{formatShowTime(t)}</dd></div>
        {#if duration}<div><dt>Ends in</dt><dd class="mono">{formatShowTime(Math.max(0, duration - t))}</dd></div>{/if}
      </dl>
    {:else}<p class="show-empty-note">No show open.</p>{/if}
  </Section>
  {#if show}
    <Section class="pro-box show-presets" title="Presets" icon="layers" tone="map" subtitle={`${show.presets.length}`}
      info="Recall a preset by hand. It shows until the timeline moves into another preset.">
      <div class="preset-grid">
        {#each show.presets as p (p.id)}
          <button class:active={p.id === nowPreset} aria-pressed={p.id === nowPreset} disabled={ss.locked} onclick={() => ss.recall(p.id)}>{p.name}</button>
        {/each}
      </div>
      <button class="show-close" disabled={ss.locked} onclick={() => ss.close()}>Close the show <small>(the map stays)</small></button>
    </Section>
  {/if}
{/if}
