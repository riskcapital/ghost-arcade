<script lang="ts">
  /**
   * Stage Presenter: the speaker view. What the audience sees now, what the
   * next click brings, the notes in big type, and a timer and clock. It runs
   * on the presenter's laptop and, for a stage with one, on the speaker
   * monitor at the front of the stage.
   */
  import { onDestroy, onMount } from 'svelte';
  import './deckUi.css';
  import { buildDeckPage } from '../../presenter/deckPage';
  import { loadDeckFonts } from '../../presenter/deckFonts';
  import { slideThumbPage } from '../../presenter/deckThumbs';
  import { deckSteps, nextStep, stepIndex, stepLabel } from '../../presenter/deckSteps';
  import type { DeckStep, DeckTimer, PresentationDeck } from '../../presenter/deckTypes';
  import type { DeckInkMode, DeckInkOp } from '../../presenter/deckInk';

  interface Props {
    deck: PresentationDeck;
    step: DeckStep;
    timer: DeckTimer;
    /** A line about the audience's screens, e.g. "3 screens showing". */
    screens?: string;
    onnext: () => void;
    onback: () => void;
    onstop?: () => void;
    onpause?: () => void;
    onreset?: () => void;
    onminimize?: () => void;
    onedit?: () => void;
    /** Whether the audience sees the overview of the deck's map. */
    overview?: boolean;
    onoverview?: () => void;
    /** Against the last rehearsal: "On pace", "1:20 behind". */
    pace?: string;
    /** A rehearsal is being timed; the button starts or finishes one. */
    rehearsing?: boolean;
    onrehearse?: () => void;
    /** The laser pointer and the pen, drawn over "Now" and shown to the audience. */
    inkMode?: DeckInkMode;
    oninkmode?: (mode: DeckInkMode) => void;
    onink?: (op: DeckInkOp) => void;
    /** Ink from anywhere (a phone too), to show on "Now". */
    inkFeed?: (show: (ops: DeckInkOp[]) => void) => () => void;
  }
  let { deck, step, timer, screens = '', onnext, onback, onstop, onpause, onreset, onminimize, onedit, overview = false, onoverview, pace = '', rehearsing = false, onrehearse, inkMode = 'off', oninkmode, onink, inkFeed }: Props = $props();

  let fontsReady = $state(false);
  let now = $state(Date.now());
  let noteSize = $state(readNoteSize());
  let frame = $state<HTMLIFrameElement | null>(null);
  let loaded = $state(false);

  function readNoteSize(): number {
    try { return Number(localStorage.getItem('ga-speaker-note-size')) || 26; } catch { return 26; }
  }
  function setNoteSize(v: number) {
    noteSize = Math.max(16, Math.min(56, v));
    try { localStorage.setItem('ga-speaker-note-size', String(noteSize)); } catch { /* not kept */ }
  }

  let tick: ReturnType<typeof setInterval> | null = null;
  onMount(() => {
    void loadDeckFonts().then(() => (fontsReady = true));
    tick = setInterval(() => (now = Date.now()), 500);
  });
  onDestroy(() => { if (tick) clearInterval(tick); });

  // The live slide: built once per deck, moved by messages so builds play.
  const page = $derived.by(() => { void fontsReady; return buildDeckPage(deck); });
  $effect(() => { void page; loaded = false; });
  $effect(() => {
    if (!loaded || !frame) return;
    frame.contentWindow?.postMessage({ ghostDeck: { slide: step.slide, build: step.build } }, '*');
  });

  // ── Pointer and pen over "Now" ──
  $effect(() => {
    if (!inkFeed) return;
    return inkFeed((ops) => { if (loaded) frame?.contentWindow?.postMessage({ ghostDeckInk: ops }, '*'); });
  });
  let pressing = false;
  function inkAt(e: PointerEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  }
  function inkMove(e: PointerEvent) {
    if (!onink) return;
    const p = inkAt(e);
    if (inkMode === 'point') onink({ op: 'point', ...p });
    else if (inkMode === 'draw' && pressing) onink({ op: 'to', ...p });
  }
  function inkDown(e: PointerEvent) {
    if (inkMode !== 'draw' || !onink || e.button !== 0) return;
    pressing = true;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    onink({ op: 'start', ...inkAt(e) });
  }
  function inkUp(e: PointerEvent) {
    if (!pressing) return;
    pressing = false;
    try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId); } catch { /* already */ }
    onink?.({ op: 'end' });
  }
  function inkLeave() {
    if (inkMode === 'point') onink?.({ op: 'hide' });
  }

  const steps = $derived(deckSteps(deck));
  const at = $derived(stepIndex(deck, step));
  const next = $derived(nextStep(deck, step));
  const atEnd = $derived(at >= steps.length - 1);
  const sameSlide = $derived(!atEnd && next.slide === step.slide);
  // Exactly what the next click shows: this slide one click on, or the next slide as it opens.
  const nextPage = $derived(atEnd ? '' : slideThumbPage(deck, next.slide, next.build));
  const notes = $derived(deck.slides[step.slide]?.notes?.trim() ?? '');

  const elapsed = $derived(Math.max(0, (timer.pausedAt ?? now) - timer.startedAt - timer.pausedMs));
  function clock(ms: number): string {
    const s = Math.floor(ms / 1000);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
  }
  const timeOfDay = $derived(new Date(now).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
  const aspect = $derived(`${deck.aspect.width} / ${deck.aspect.height}`);
  const ratio = $derived(deck.aspect.width / Math.max(1, deck.aspect.height));
  // A very wide stage reads better stacked: the slide across the top, next and notes below.
  const wide = $derived(deck.aspect.width / deck.aspect.height > 2.2);
</script>

<div class="sv dk" class:wide role="region" aria-label="Speaker view" style="--ar:{ratio}">
  <header class="sv-top">
    <span class="sv-pos">Slide {step.slide + 1} of {deck.slides.length}{step.build > 0 ? ` · click ${step.build}` : ''}</span>
    {#if screens}<span class="sv-screens">{screens}</span>{/if}
    <span class="sv-gap"></span>
    <span class="sv-clock" title="Time now">{timeOfDay}</span>
    {#if rehearsing}<span class="sv-pace rec" title="Every slide is being timed">Rehearsing</span>{:else if pace}<span class="sv-pace" class:behind={pace.endsWith('behind')} title="Against your last rehearsal">{pace}</span>{/if}
    <span class="sv-timer" class:paused={timer.pausedAt !== null} title="Time since you started">{clock(elapsed)}</span>
    {#if onrehearse}<button class="dk-btn" class:on={rehearsing} onclick={onrehearse} title="Time every slide, then see how it went">{rehearsing ? 'Finish rehearsal' : 'Rehearse'}</button>{/if}
    {#if onoverview}<button class="dk-btn" class:on={overview} aria-pressed={overview} onclick={onoverview} title="O: the whole talk as one map, then back to this slide">{overview ? 'Back to the slide' : 'Overview'}</button>{/if}
    {#if onpause}<button class="dk-btn" onclick={onpause}>{timer.pausedAt !== null ? 'Resume' : 'Pause'}</button>{/if}
    {#if onreset}<button class="dk-btn" onclick={onreset}>Restart timer</button>{/if}
    {#if onedit}<button class="dk-btn" onclick={onedit}>Edit</button>{/if}
    {#if onminimize}<button class="dk-btn" onclick={onminimize}>Show the app</button>{/if}
    {#if onstop}<button class="dk-btn" onclick={onstop} title="Esc">End show</button>{/if}
  </header>

  <div class="sv-main">
    <section class="sv-now">
      <div class="sv-now-head">
        <span class="sv-label">Now</span>
        <span class="sv-gap"></span>
        {#if oninkmode}
          <span class="sv-tools" role="group" aria-label="Point and draw">
            <button class="dk-btn" class:on={inkMode === 'point'} aria-pressed={inkMode === 'point'} onclick={() => oninkmode(inkMode === 'point' ? 'off' : 'point')} title="L: a laser pointer on the audience's screens. Move the mouse over this slide.">Pointer</button>
            <button class="dk-btn" class:on={inkMode === 'draw'} aria-pressed={inkMode === 'draw'} onclick={() => oninkmode(inkMode === 'draw' ? 'off' : 'draw')} title="P: draw on this slide for the audience. It clears when the slide changes.">Pen</button>
            <button class="dk-btn" onclick={() => onink?.({ op: 'clear' })} title="E: clear the drawing">Clear</button>
          </span>
        {/if}
      </div>
      <div class="sv-frame" style="aspect-ratio:{aspect}">
        {#key page}
          <iframe bind:this={frame} title="Current slide" sandbox="allow-scripts" srcdoc={page} tabindex="-1" onload={() => (loaded = true)}></iframe>
        {/key}
        {#if inkMode !== 'off'}
          <div class="sv-ink" class:draw={inkMode === 'draw'} role="application" aria-label={inkMode === 'draw' ? 'Draw on the slide' : 'Point at the slide'}
            onpointermove={inkMove} onpointerdown={inkDown} onpointerup={inkUp} onpointercancel={inkUp} onpointerleave={inkLeave}></div>
        {/if}
      </div>
      <div class="sv-moves">
        <button class="sv-move" onclick={onback} disabled={at <= 0} aria-label="Back">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 6l-6 6 6 6" /></svg>
          Back
        </button>
        <span class="sv-step">{stepLabel(step)} · {at + 1} of {steps.length}</span>
        <button class="sv-move next" onclick={onnext} disabled={atEnd} aria-label="Next">
          Next
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 6l6 6-6 6" /></svg>
        </button>
      </div>
    </section>

    <aside class="sv-side">
      <div class="sv-next">
      <span class="sv-label">{atEnd ? 'Next' : sameSlide ? `Next: click ${next.build} on this slide` : `Next: slide ${next.slide + 1}`}</span>
      <div class="sv-frame small" style="aspect-ratio:{aspect}">
        {#if atEnd}
          <div class="sv-end">End of the presentation</div>
        {:else}
          <iframe title="Next slide" sandbox="allow-scripts" srcdoc={nextPage} tabindex="-1"></iframe>
        {/if}
      </div>
      </div>
      <div class="sv-notebox">
      <div class="sv-notes-head">
        <span class="sv-label">Notes</span>
        <span class="sv-gap"></span>
        <button class="dk-btn" onclick={() => setNoteSize(noteSize - 3)} aria-label="Smaller notes">A−</button>
        <button class="dk-btn" onclick={() => setNoteSize(noteSize + 3)} aria-label="Bigger notes">A+</button>
      </div>
      <div class="sv-notes" style="font-size:{noteSize}px" translate="no">
        {#if notes}{notes}{:else}<span class="sv-none">No notes on this slide.</span>{/if}
      </div>
      </div>
    </aside>
  </div>
</div>

<style>
  .sv { position: fixed; inset: 0; z-index: 210000; display: flex; flex-direction: column; background: #07080c; color: #d9d6d0; }
  .sv-top { display: flex; align-items: center; gap: 12px; padding: 12px 20px; border-bottom: 1px solid rgba(255, 255, 255, 0.08); }
  .sv-pos { color: #fff; font-weight: 600; font-size: 16px; }
  .sv-screens { color: #8f8c86; }
  .sv-gap { flex: 1; }
  .sv-clock { color: #8f8c86; font-variant-numeric: tabular-nums; font-size: 16px; }
  .sv-timer { min-width: 90px; text-align: right; color: #fff; font-size: 30px; font-weight: 600; font-variant-numeric: tabular-nums; }
  .sv-timer.paused { color: #8f8c86; }
  .sv-pace { color: #8f8c86; font-variant-numeric: tabular-nums; font-size: 16px; }
  .sv-pace.behind { color: #fff; font-weight: 600; }
  .sv-pace.rec { color: #fff; }
  .sv-main { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(300px, 1fr); gap: 24px; padding: 20px; }
  .sv-now, .sv-side { display: flex; flex-direction: column; gap: 10px; min-height: 0; }
  .sv-label { color: #8f8c86; font-size: 13px; letter-spacing: 0.04em; }
  /* As wide as fits, but never taller than its share of the screen, keeping the slide's shape. */
  .sv-frame { --mh: 62vh; position: relative; width: min(100%, calc(var(--mh) * var(--ar))); max-height: var(--mh); overflow: hidden; background: #000; border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 4px; }
  .sv-frame.small { --mh: 30vh; }
  .sv-frame iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; pointer-events: none; }
  .sv-now-head { display: flex; align-items: center; gap: 8px; }
  .sv-tools { display: inline-flex; gap: 6px; }
  .sv-ink { position: absolute; inset: 0; cursor: none; touch-action: none; }
  .sv-ink.draw { cursor: crosshair; }
  .sv-end { position: absolute; inset: 0; display: grid; place-items: center; color: #8f8c86; }
  .sv-moves { display: flex; align-items: center; gap: 12px; }
  .sv-step { flex: 1; text-align: center; color: #8f8c86; font-variant-numeric: tabular-nums; }
  .sv-move { display: flex; align-items: center; gap: 8px; padding: 14px 26px; font: inherit; font-size: 17px; font-weight: 600; color: #e8e5df; background: #15171d; border: 1px solid rgba(255, 255, 255, 0.12); border-radius: 6px; cursor: pointer; }
  .sv-move.next { color: #fff; background: var(--ga-icon, #5278ff); border-color: var(--ga-icon, #5278ff); }
  .sv-move:disabled { opacity: 0.35; cursor: default; }
  .sv-next, .sv-notebox { display: flex; flex-direction: column; gap: 10px; min-height: 0; }
  .sv-notebox { flex: 1; }
  .sv.wide .sv-main { grid-template-columns: 1fr; grid-template-rows: auto minmax(0, 1fr); }
  .sv.wide .sv-frame { --mh: 34vh; }
  .sv.wide .sv-side { flex-direction: row; gap: 24px; }
  .sv.wide .sv-next { flex: 0 0 42%; }
  .sv.wide .sv-frame.small { --mh: 22vh; }
  .sv-notes-head { display: flex; align-items: center; gap: 6px; margin-top: 6px; }
  .sv-notes { flex: 1; min-height: 0; overflow-y: auto; white-space: pre-wrap; line-height: 1.45; color: #f4f2ee; }
  .sv-none { color: #5f5c57; }
</style>
