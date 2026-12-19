<!--
  The APPARITION start-up loader, in the main splash's style (index.html): the
  word, in the Ghost Arcade wordmark's lettering (forge/apparitionWordmark.ts),
  traces itself, fills, and its nodes pop, on the splash's 5.2 s loop;
  a thin progress line runs under it. No subtitle. It fades when the layer's
  first frame arrives. `active` shows it; it fades out on its own when `active`
  goes false. `compact` is the small version for a layer thumbnail: a light
  sweep and the progress line.
-->
<script lang="ts">
  import { onDestroy } from 'svelte';
  import { wordmark } from '../forge/apparitionWordmark';
  import { warmupProgress } from '../forge/apparitionWarmup';

  interface Props {
    active: boolean;
    /** performance.now() when start-up began (the progress line follows it). */
    since: number;
    compact?: boolean;
  }
  let { active, since, compact = false }: Props = $props();

  const FADE_IN_MS = 220;
  const FADE_OUT_MS = 420;
  /** Room around the word for the nodes that sit on its edges. */
  const PAD = 12;
  const MARK = wordmark();

  let shown = $state(false);
  let fading = $state(false);
  let now = $state(performance.now());
  let shownAt = 0;
  let hideAt = 0;
  let raf = 0;
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  const progress = $derived(warmupProgress(Math.max(0, now - since), fading));
  const opacity = $derived.by(() => {
    if (!shown) return 0;
    if (fading) return Math.max(0, 1 - (now - hideAt) / FADE_OUT_MS);
    return reduced ? 1 : Math.min(1, (now - shownAt) / FADE_IN_MS);
  });

  function frame() {
    raf = 0;
    now = performance.now();
    if (fading && now - hideAt >= FADE_OUT_MS) {
      shown = false;
      fading = false;
      return;
    }
    raf = requestAnimationFrame(frame);
  }

  $effect(() => {
    if (active) {
      if (!shown || fading) {
        if (!shown) shownAt = performance.now();
        shown = true;
        fading = false;
      }
    } else if (shown && !fading) {
      fading = true;
      hideAt = performance.now();
    }
    if (shown && !raf) raf = requestAnimationFrame(frame);
  });

  onDestroy(() => { if (raf) cancelAnimationFrame(raf); });
</script>

{#if shown}
  <div class="apparition-loader" class:compact class:reduced style:opacity role="status" aria-label="Apparition is starting">
    {#if compact}
      <div class="sweep" aria-hidden="true"></div>
      <span class="mark" aria-hidden="true" translate="no">A</span>
      <div class="line mini" aria-hidden="true"><div class="fill" style:width="{progress * 100}%"></div></div>
    {:else}
      <div class="stack">
        <svg
          class="word"
          viewBox="{-PAD} {-PAD} {MARK.width + PAD * 2} {MARK.height + PAD * 2}"
          aria-hidden="true"
        >
          <path class="trace" d={MARK.d} pathLength="1200" />
          <path class="body" d={MARK.d} />
          <g class="nodes">
            {#each MARK.nodes as [x, y] (`${x},${y}`)}<rect x={x - 4.5} y={y - 4.5} width="9" height="9" />{/each}
          </g>
        </svg>
        <div class="track"><div class="bar" style:width="{progress * 100}%"></div></div>
      </div>
    {/if}
  </div>
{/if}

<style>
  .apparition-loader {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
    background: rgba(10, 10, 12, 0.78);
    display: grid;
    place-items: center;
  }
  /* The splash's proportions: the mark, then the bar 36px under it. */
  .stack { width: min(520px, 72%); display: flex; flex-direction: column; align-items: center; gap: 30px; }
  .word { width: 100%; height: auto; overflow: visible; }
  /* Colors from src/lib/brand/wordmark.svg. */
  .trace { fill: none; stroke: #dfe9f2; stroke-width: 1.1; stroke-dasharray: 1200; stroke-dashoffset: 1200; animation: draw 5.2s ease-in-out infinite; }
  .body { fill: none; stroke: #e7eef5; stroke-width: 12; stroke-linejoin: round; opacity: 0; animation: bloom 5.2s ease-in-out infinite; }
  .nodes { fill: #0a0a0c; stroke: #e7eef5; stroke-width: 1.4; opacity: 0; animation: nodes 5.2s ease-in-out infinite; }
  @keyframes draw {
    0%   { stroke-dashoffset: 1200; opacity: 1; }
    52%  { stroke-dashoffset: 0; opacity: 1; }
    93%  { stroke-dashoffset: 0; opacity: 1; }
    100% { stroke-dashoffset: 0; opacity: 0; }
  }
  @keyframes bloom {
    0%, 52% { opacity: 0; }
    68%, 93% { opacity: 1; }
    100% { opacity: 0; }
  }
  @keyframes nodes {
    0%, 46% { opacity: 0; }
    64%, 93% { opacity: 1; }
    100% { opacity: 0; }
  }
  /* The splash bar, filling with start-up progress. */
  .track { width: min(200px, 46%); height: 3px; background: rgba(255, 255, 255, 0.08); border-radius: 2px; overflow: hidden; }
  .bar { height: 100%; background: linear-gradient(90deg, #f6fafd, #92aabf); border-radius: 2px; transition: width 160ms linear; }
  .reduced .trace, .reduced .body, .reduced .nodes { animation: none; stroke-dashoffset: 0; opacity: 1; }

  /* Compact: the layer thumbnail. */
  .compact { display: block; background: radial-gradient(circle at 50% 45%, rgba(26, 30, 40, 0.96), rgba(10, 10, 12, 0.96)); }
  .compact .mark {
    position: absolute; left: 0; right: 0; top: 50%; transform: translateY(-58%); text-align: center;
    color: #e7eef5; font: 200 13px/1 var(--ga-font-ui, 'Geist', system-ui, sans-serif);
    animation: mark-breathe 1.6s ease-in-out infinite;
  }
  .compact .sweep {
    position: absolute; top: 0; bottom: 0; width: 40%; left: -40%;
    background: linear-gradient(90deg, transparent, rgba(231, 238, 245, 0.2), transparent);
    animation: sweep 1.3s cubic-bezier(0.5, 0, 0.3, 1) infinite;
  }
  .line { position: relative; height: 1px; background: rgba(255, 255, 255, 0.1); }
  .line.mini { position: absolute; left: 3px; right: 3px; bottom: 3px; }
  .fill { position: absolute; left: 0; top: 0; bottom: 0; background: linear-gradient(90deg, #f6fafd, #92aabf); transition: width 160ms linear; }
  .reduced .sweep, .reduced .mark { animation: none; }
  @keyframes sweep { to { left: 100%; } }
  @keyframes mark-breathe { 0%, 100% { opacity: 0.55; } 50% { opacity: 1; } }
</style>
