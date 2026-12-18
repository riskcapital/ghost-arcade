<!--
  The APPARITION start-up loader: the word gathers out of drifting light
  while the render core starts the engine, then fades when the layer's first
  frame arrives. Plain canvas and CSS (the GPU engine is what it waits for).
  `active` shows it; it fades out on its own when `active` goes false.
  `compact` is the small version for a layer thumbnail: no particles, a
  light sweep and the progress line.
-->
<script lang="ts">
  import { onDestroy } from 'svelte';
  import { drawLoader, layoutLoader, type LoaderLayout } from '../forge/apparitionLoaderArt';
  import { WARMUP_STAGE_LABELS, warmupProgress, warmupStage } from '../forge/apparitionWarmup';

  interface Props {
    active: boolean;
    /** performance.now() when start-up began (the stage and line follow it). */
    since: number;
    compact?: boolean;
  }
  let { active, since, compact = false }: Props = $props();

  const FADE_IN_MS = 220;
  const FADE_OUT_MS = 420;

  let width = $state(0);
  let height = $state(0);
  let canvas: HTMLCanvasElement | undefined = $state();
  let shown = $state(false);
  let fading = $state(false);
  let now = $state(performance.now());
  let shownAt = 0;
  let hideAt = 0;
  let raf = 0;
  let layout: LoaderLayout | null = null;
  let layoutKey = '';
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  const elapsed = $derived(Math.max(0, now - since));
  const stage = $derived(WARMUP_STAGE_LABELS[warmupStage(elapsed)]);
  const progress = $derived(warmupProgress(elapsed, fading));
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
    paint();
    if (!reduced || fading) raf = requestAnimationFrame(frame);
  }

  function paint() {
    if (compact || !canvas || width < 2 || height < 2) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const key = `${width}x${height}@${dpr}`;
    if (key !== layoutKey) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      layout = layoutLoader(width, height, dpr);
      layoutKey = key;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx || !layout) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawLoader(ctx, layout, { t: (now - shownAt) / 1000, progress, alpha: 1, still: reduced });
  }

  $effect(() => {
    if (active) {
      if (!shown || fading) {
        // Restart the gathering only when it was fully gone.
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

  // Reduced motion: repaint the still picture when the size changes.
  $effect(() => {
    void width; void height; void canvas;
    if (shown && reduced) paint();
  });

  // The stage label still moves on under reduced motion.
  $effect(() => {
    if (!shown || !reduced) return;
    const timer = setInterval(() => { now = performance.now(); }, 250);
    return () => clearInterval(timer);
  });

  onDestroy(() => { if (raf) cancelAnimationFrame(raf); });
</script>

{#if shown}
  <div
    class="apparition-loader"
    class:compact
    class:reduced
    style:opacity
    bind:clientWidth={width}
    bind:clientHeight={height}
    role="status"
    aria-label="Apparition is starting"
  >
    {#if compact}
      <div class="sweep" aria-hidden="true"></div>
      <span class="mark" aria-hidden="true" translate="no">A</span>
    {:else}
      <canvas bind:this={canvas} aria-hidden="true"></canvas>
      {#if reduced}<span class="word" aria-hidden="true" translate="no">APPARITION</span>{/if}
      <div class="hud" style:top="calc(50% + {Math.max(14, Math.min(width * 0.062, height * 0.15, 76) * 0.62)}px)">
        <div class="line"><div class="fill" style:width="{progress * 100}%"></div></div>
        <span class="stage">{stage}</span>
      </div>
    {/if}
    {#if compact}
      <div class="line mini" aria-hidden="true"><div class="fill" style:width="{progress * 100}%"></div></div>
    {/if}
  </div>
{/if}

<style>
  .apparition-loader {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
    background: rgba(5, 7, 12, 0.6);
  }
  canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
  .word {
    position: absolute; left: 0; right: 0; top: 50%; transform: translateY(-62%);
    text-align: center; color: #eef3ff; font: 200 clamp(12px, 5vw, 56px)/1 var(--ga-font-ui, 'Geist', system-ui, sans-serif);
    letter-spacing: 0.46em; padding-left: 0.46em; text-shadow: 0 0 18px rgba(120, 150, 255, 0.7);
  }
  .hud {
    position: absolute; left: 50%; transform: translateX(-50%);
    width: min(300px, 46%); display: flex; flex-direction: column; align-items: flex-start; gap: 9px;
  }
  .line { position: relative; width: 100%; height: 1px; background: rgba(255, 255, 255, 0.1); }
  .fill {
    position: absolute; left: 0; top: 0; bottom: 0;
    background: linear-gradient(90deg, rgba(110, 145, 255, 0.15), #dfe8ff);
    transition: width 160ms linear;
  }
  .fill::after {
    content: ''; position: absolute; right: -3px; top: -2px; width: 6px; height: 5px; border-radius: 3px;
    background: #fff; box-shadow: 0 0 8px 2px rgba(140, 170, 255, 0.9);
  }
  .stage {
    font: 500 9.5px/1 var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace);
    letter-spacing: 0.26em; text-transform: uppercase; color: rgba(214, 226, 246, 0.72); white-space: nowrap;
  }
  /* Compact: the layer thumbnail. */
  .compact { background: radial-gradient(circle at 50% 45%, rgba(26, 34, 58, 0.96), rgba(5, 7, 12, 0.96)); }
  .compact .mark {
    position: absolute; left: 0; right: 0; top: 50%; transform: translateY(-58%); text-align: center;
    color: #eef3ff; font: 200 13px/1 var(--ga-font-ui, 'Geist', system-ui, sans-serif);
    text-shadow: 0 0 8px rgba(120, 150, 255, 0.9);
    animation: mark-breathe 1.6s ease-in-out infinite;
  }
  .compact .sweep {
    position: absolute; top: 0; bottom: 0; width: 40%; left: -40%;
    background: linear-gradient(90deg, transparent, rgba(150, 175, 255, 0.28), transparent);
    animation: sweep 1.3s cubic-bezier(0.5, 0, 0.3, 1) infinite;
  }
  .line.mini { position: absolute; left: 3px; right: 3px; bottom: 3px; width: auto; }
  .line.mini .fill::after { width: 3px; height: 3px; top: -1px; right: -1.5px; box-shadow: 0 0 4px 1px rgba(140, 170, 255, 0.9); }
  .reduced .sweep, .reduced .mark { animation: none; }
  @keyframes sweep { to { left: 100%; } }
  @keyframes mark-breathe { 0%, 100% { opacity: 0.55; } 50% { opacity: 1; } }
</style>
