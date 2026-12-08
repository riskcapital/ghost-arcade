<script lang="ts">
  /**
   * The guided tour over the workspace: the page dims except for what the step is about (one or
   * more rounded cut-outs), and a card beside it says what it is and what to try. Taps go through
   * to the page, so every step can be tried while the tour is open. The first launch opens on a
   * welcome card instead (Start the tour, or Jump straight in).
   */
  import { onDestroy, onMount } from 'svelte';
  import Icon from '../StudioIcon.svelte';
  import { TOUR_STEPS, cardPlace, cutout, normalizeRect, type Rect } from '../../../mobile/studio/pro/proTour';

  let { index, welcome = false, onstep, onstart, onclose }: {
    index: number;
    welcome?: boolean;
    onstep: (index: number) => void;
    onstart: () => void;
    /** `finished`: the last step was reached (otherwise skipped). */
    onclose: (finished: boolean) => void;
  } = $props();

  const step = $derived(TOUR_STEPS[index]);
  const last = $derived(index === TOUR_STEPS.length - 1);
  let screen = $state({ w: 1194, h: 834 });
  let holes = $state<Rect[]>([]);
  let card: HTMLDivElement | undefined = $state();
  let cardSize = $state({ w: 360, h: 220 });
  let probe: HTMLDivElement | undefined = $state();

  /** What CSS zoom does to measured rects here (1 when nothing). */
  function zoomFactor(): number {
    if (!probe) return 1;
    const left = probe.getBoundingClientRect().left;
    return left > 0 ? left / 100 : 1;
  }
  function measure() {
    const f = zoomFactor();
    const root = document.documentElement.getBoundingClientRect();
    screen = { w: Math.round(window.innerWidth), h: Math.round(window.innerHeight) };
    if (root.width > 0 && Math.abs(root.width / f - screen.w) > 2) screen = { w: root.width / f, h: root.height / f };
    if (welcome || !step) { holes = []; return; }
    const next: Rect[] = [];
    for (const sel of step.anchors) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const c = cutout(normalizeRect(r, f), screen);
      if (c) next.push(c);
    }
    if (JSON.stringify(next) !== JSON.stringify(holes)) holes = next;
    if (card) { const r = card.getBoundingClientRect(); cardSize = { w: r.width / f, h: r.height / f }; }
  }
  let timer: ReturnType<typeof setInterval> | undefined;
  onMount(() => {
    measure();
    // Panels slide and the program resizes as the view changes: follow them for the step's life.
    timer = setInterval(measure, 160);
  });
  onDestroy(() => clearInterval(timer));
  $effect(() => { void index; void welcome; requestAnimationFrame(measure); });

  const place = $derived(welcome ? cardPlace(null, cardSize, screen) : cardPlace(holes[0] ?? null, cardSize, screen));

  function key(e: KeyboardEvent) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onclose(false); }
    else if (!welcome && (e.key === 'ArrowRight' || e.key === 'Enter')) { e.preventDefault(); e.stopPropagation(); if (last) onclose(true); else onstep(index + 1); }
    else if (!welcome && e.key === 'ArrowLeft' && index > 0) { e.preventDefault(); e.stopPropagation(); onstep(index - 1); }
  }
</script>

<svelte:window onkeydowncapture={key} onresize={measure} />

<div class="tour" aria-live="polite">
  <div class="probe" bind:this={probe} aria-hidden="true"></div>
  <svg class="dim" width={screen.w} height={screen.h} viewBox={`0 0 ${screen.w} ${screen.h}`} aria-hidden="true">
    <defs>
      <mask id="tour-holes">
        <rect x="0" y="0" width={screen.w} height={screen.h} fill="#fff" />
        {#each holes as h, i (i)}<rect x={h.x} y={h.y} width={h.w} height={h.h} rx="10" fill="#000" />{/each}
      </mask>
    </defs>
    <rect x="0" y="0" width={screen.w} height={screen.h} fill="#000" fill-opacity={welcome ? 0.55 : 0.5} mask="url(#tour-holes)" />
    {#each holes as h, i (i)}<rect class="ring" x={h.x} y={h.y} width={h.w} height={h.h} rx="10" />{/each}
  </svg>

  <div class="card" bind:this={card} role="dialog" aria-label={welcome ? 'Welcome to Ghost Arcade Pro' : `Tour step ${index + 1} of ${TOUR_STEPS.length}: ${step?.title}`}
    style:left={`${place.x}px`} style:top={`${place.y}px`}>
    {#if welcome}
      <img class="mark" src="./icon-new.png" alt="" />
      <h2>Welcome to Ghost Arcade Pro</h2>
      <p>Map, play, paint and run shows on a projector from this iPad. A one-minute tour shows where everything is; you can replay it any time from the ? menu or Settings.</p>
      <div class="actions">
        <button class="quiet" onclick={() => onclose(false)}>Jump straight in</button>
        <button class="go" onclick={onstart} data-tour-start>Start the 60-second tour</button>
      </div>
    {:else if step}
      <small class="count">Step {index + 1} of {TOUR_STEPS.length}</small>
      <h2>{step.title}</h2>
      <p>{step.body}</p>
      {#if step.tries.length}<ul>{#each step.tries as t (t)}<li>{t}</li>{/each}</ul>{/if}
      <div class="actions">
        <button class="quiet" onclick={() => onclose(false)}>Skip</button>
        <span class="dots" aria-hidden="true">{#each TOUR_STEPS as _s, i (i)}<i class:on={i === index}></i>{/each}</span>
        <button disabled={index === 0} aria-label="Back" onclick={() => onstep(index - 1)}><Icon name="left" size={16} /></button>
        <button class="go" onclick={() => (last ? onclose(true) : onstep(index + 1))} data-tour-next>{last ? 'Done' : 'Next'}</button>
      </div>
    {/if}
  </div>
</div>

<style>
  /* Above Paint and every sheet; taps pass through the dimming to the page. */
  .tour { position: fixed; inset: 0; z-index: 120; pointer-events: none; }
  .probe { position: fixed; left: 100px; top: 0; width: 1px; height: 1px; visibility: hidden; }
  .dim { position: absolute; left: 0; top: 0; }
  .ring { fill: none; stroke: var(--ga-coral-400, #ff7a5c); stroke-width: 2; filter: drop-shadow(0 0 6px var(--ga-coral-a45, #ff7a5c88)); }
  .card {
    position: absolute; width: min(360px, calc(100vw - 24px)); pointer-events: auto;
    display: grid; gap: 8px; padding: 16px 16px 12px;
    border: 1px solid var(--ga-line-2); border-radius: 12px;
    background: color-mix(in srgb, var(--ga-card) 88%, transparent);
    -webkit-backdrop-filter: blur(18px) saturate(1.4); backdrop-filter: blur(18px) saturate(1.4);
    box-shadow: 0 18px 50px #000b; color: var(--ga-ink-0);
    transition: left 0.22s ease, top 0.22s ease;
  }
  .mark { width: 36px; height: 36px; border-radius: 8px; }
  h2 { margin: 0; font-size: 17px; font-weight: 650; letter-spacing: -0.01em; }
  p { margin: 0; font-size: 13px; line-height: 1.45; color: var(--ga-ink-1); }
  .count { font-size: 11px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--ga-coral-400, #ff7a5c); }
  ul { margin: 0; padding: 0 0 0 16px; display: grid; gap: 2px; font-size: 12px; color: var(--ga-ink-2); }
  .actions { display: flex; align-items: center; gap: 8px; margin-top: 4px; }
  .actions button { min-height: 36px; padding: 0 12px; border-radius: 8px; }
  .actions .quiet { background: transparent; border-color: transparent; color: var(--ga-ink-2); padding: 0 6px; }
  .actions .go { margin-left: auto; font-weight: 650; background: var(--ga-selection-bg); border-color: var(--ga-selection-line); color: var(--ga-ink-0); }
  .dots { display: flex; gap: 4px; margin-left: auto; }
  .dots i { width: 6px; height: 6px; border-radius: 50%; background: var(--ga-ink-3); }
  .dots i.on { background: var(--ga-coral-400, #ff7a5c); }
  .dots + button { margin-left: 4px; }
  .dots ~ .go { margin-left: 0; }
</style>
