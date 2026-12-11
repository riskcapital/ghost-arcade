<script lang="ts">
  /**
   * A pattern block in the Timeline's block inspector: which pattern (the
   * layer's preset or the block's own copy), Edit, Make unique, how it fits
   * the block (Loop / Stretch / Once), speed, the way in from the block before
   * (Cut / Crossfade / Hand-off) and a tint.
   */
  import type { ShowLayerClip } from '../../types';
  import { showTimeline } from '../../stores/showTimeline';
  import { SHOW_MAX_RATE, SHOW_MIN_RATE } from '../../show/tracks/showTrackEval';
  import { blockPattern, type PatternFit } from '../../patterns/patternBlock';
  import { fitBlockToPattern, libraryOf, makeBlockUnique, patchPatternBlock, usePresetAgain } from '../../patterns/patternBlockEdits';
  import { patternTimes } from '../../patterns/patternPlayback';
  import { formatBeats } from '../../patterns/patternLabels';
  import { openBlockPattern } from './openPatternEditor';

  let { clip, layerId, locked, hasPrev, onxfade }: {
    clip: ShowLayerClip;
    layerId: string;
    locked: boolean;
    /** A block touches this one on the left (a way in can be set). */
    hasPrev: boolean;
    onxfade: (on: boolean) => void;
  } = $props();

  const block = $derived(clip.media.pattern!);
  const pattern = $derived(blockPattern(block, libraryOf(layerId)));
  const way = $derived(clip.transitionIn !== 'dissolve' ? 'cut' : block.handoff ? 'handoff' : 'xfade');

  const FITS: Array<{ value: PatternFit; label: string; hint: string }> = [
    { value: 'loop', label: 'Loop', hint: 'Plays again from the start until the block ends' },
    { value: 'stretch', label: 'Stretch', hint: 'The whole pattern fits the block, faster or slower' },
    { value: 'once', label: 'Once', hint: 'Plays once; the pattern\'s own end decides what follows' },
  ];

  function setWay(w: 'cut' | 'xfade' | 'handoff') {
    onxfade(w !== 'cut');
    if ((w === 'handoff') !== !!block.handoff) patchPatternBlock(clip.id, { handoff: w === 'handoff' ? true : undefined });
  }
  function setRate(v: number) {
    showTimeline.updateLayerClip(clip.id, { rate: Math.max(SHOW_MIN_RATE, Math.min(SHOW_MAX_RATE, v || 1)) }, { discrete: true });
  }
</script>

<section class="pb-sec" data-pattern-block={clip.id}>
  <h4 class="pb-eyebrow">Line pattern</h4>
  <div class="pb-row">
    <b class="pb-name">{pattern?.name ?? 'Deleted pattern'}</b>
    <span class="pb-badge" title={block.own ? 'Edits change only this block' : 'Edits change every block that plays this preset'}>{block.own ? 'This block only' : 'Preset'}</span>
    {#if pattern}<span class="pb-meta">{formatBeats(patternTimes(pattern).length)}</span>{/if}
  </div>
  <div class="pb-two">
    <button class="pb-btn" disabled={!pattern} onclick={() => openBlockPattern(clip.id)} title="Open the pattern editor at the playhead (or double-click the block)">Edit…</button>
    {#if block.own}
      <button class="pb-btn" disabled={locked} onclick={() => usePresetAgain(clip.id)} title="Drop this block's copy and play the preset again">Use preset</button>
    {:else}
      <button class="pb-btn" disabled={locked || !pattern} onclick={() => makeBlockUnique(clip.id)} title="Give this block its own copy: edits change only this block">Make unique</button>
    {/if}
  </div>
  <div class="pb-row">
    <span class="pb-l">Fit</span>
    <span class="pb-seg">
      {#each FITS as f (f.value)}
        <button class:on={block.fit === f.value} disabled={locked} title={f.hint} onclick={() => patchPatternBlock(clip.id, { fit: f.value })}>{f.label}</button>
      {/each}
    </span>
  </div>
  <div class="pb-row">
    <span class="pb-l">Speed</span>
    <span class="pb-field">
      <input type="number" min={SHOW_MIN_RATE} max={SHOW_MAX_RATE} step="0.25" value={(clip.rate ?? 1).toFixed(2)} disabled={locked || block.fit === 'stretch'}
        title={block.fit === 'stretch' ? 'Stretch sets the speed from the block\'s length' : ''}
        onchange={(e) => setRate(Number((e.currentTarget as HTMLInputElement).value))} data-pattern-rate />
      <span class="pb-u">×</span>
    </span>
    <button class="pb-btn pb-fit" disabled={locked || !pattern} onclick={() => fitBlockToPattern(clip.id)} title="Make the block exactly one play of the pattern">Fit length</button>
  </div>
  {#if hasPrev}
    <div class="pb-row">
      <span class="pb-l">Way in</span>
      <span class="pb-seg">
        <button class:on={way === 'cut'} disabled={locked} onclick={() => setWay('cut')} title="Straight from the block before">Cut</button>
        <button class:on={way === 'xfade'} disabled={locked} onclick={() => setWay('xfade')} title="The two fade across each other">Crossfade</button>
        <button class:on={way === 'handoff'} disabled={locked} onclick={() => setWay('handoff')} title="The old lines draw off while the new ones draw on">Hand-off</button>
      </span>
    </div>
  {/if}
  <div class="pb-row">
    <span class="pb-l">Tint</span>
    <input type="color" class="pb-color" value={block.tint ?? '#ffffff'} disabled={locked}
      onchange={(e) => patchPatternBlock(clip.id, { tint: (e.currentTarget as HTMLInputElement).value })} aria-label="Tint" />
    {#if block.tint}
      <button class="pb-btn pb-fit" disabled={locked} onclick={() => patchPatternBlock(clip.id, { tint: undefined })} title="Each line in its own colour again">No tint</button>
    {:else}
      <span class="pb-meta">Lines keep their own colours</span>
    {/if}
  </div>
</section>

<style>
  .pb-sec { display: flex; flex-direction: column; gap: 7px; padding-top: 9px; border-top: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); }
  .pb-eyebrow { margin: 0 0 2px; font-size: var(--ga-text-eyebrow, 10px); font-weight: 700; letter-spacing: var(--ga-eyebrow-tracking, 0.08em); text-transform: uppercase; color: var(--ga-ink-2, #89857e); }
  .pb-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .pb-name { font-size: var(--ga-text-control, 12px); font-weight: 650; color: var(--ga-ink-0, #f2ede4); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .pb-badge {
    font-size: var(--ga-text-meta, 11px); color: var(--ga-selection-ink, #cfd9ff); white-space: nowrap;
    border: 1px solid var(--ga-selection-line, #5278ff); background: var(--ga-selection-bg, #1c2850);
    border-radius: var(--ga-r-hard, 4px); padding: 0 5px;
  }
  .pb-meta { font-size: var(--ga-text-meta, 11px); color: var(--ga-ink-2, #89857e); white-space: nowrap; }
  .pb-l { font-size: var(--ga-text-meta, 11px); color: var(--ga-ink-2, #89857e); width: 46px; flex: none; }
  .pb-two { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
  .pb-btn {
    height: var(--ga-control-h-sm, 24px); padding: 0 8px; border-radius: var(--ga-r-hard, 4px);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); background: var(--ga-sub, #14120f);
    color: var(--ga-ink-1, #c9c3b8); font: inherit; font-size: var(--ga-text-control, 12px); cursor: pointer; white-space: nowrap;
  }
  .pb-btn:hover:not(:disabled) { background: var(--ga-raise, #26221c); color: var(--ga-ink-0, #f2ede4); }
  .pb-btn:disabled { opacity: 0.4; cursor: default; }
  .pb-fit { margin-left: auto; }
  .pb-seg { display: inline-flex; border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); border-radius: var(--ga-r-hard, 4px); overflow: hidden; }
  .pb-seg button {
    height: 22px; padding: 0 8px; border: 0; border-right: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    background: var(--ga-slot, #060504); color: var(--ga-ink-1, #c9c3b8); font: inherit; font-size: var(--ga-text-meta, 11px); cursor: pointer;
  }
  .pb-seg button:last-child { border-right: 0; }
  .pb-seg button.on { background: var(--ga-selection-bg, #1c2850); color: var(--ga-selection-ink, #cfd9ff); }
  .pb-seg button:disabled { opacity: 0.4; cursor: default; }
  .pb-field { display: inline-flex; align-items: center; gap: 4px; }
  .pb-field input {
    width: 58px; height: 22px; padding: 0 6px; border-radius: var(--ga-r-hard, 4px);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); background: var(--ga-slot, #060504); color: var(--ga-ink-0, #f2ede4); font: inherit; font-size: var(--ga-text-control, 12px);
  }
  .pb-u { font-size: var(--ga-text-meta, 11px); color: var(--ga-ink-2, #89857e); }
  .pb-color { width: 34px; height: 22px; padding: 0; border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); border-radius: var(--ga-r-hard, 4px); background: none; }
</style>
