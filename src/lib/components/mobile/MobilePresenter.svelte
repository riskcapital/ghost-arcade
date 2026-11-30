<script lang="ts">
  /**
   * Stage Presenter on the phone: the talk's remote. The slide, its notes,
   * what comes next and the clock, with a big Next and a Back. The phone
   * keeps its screen on while it is the remote.
   */
  import { onDestroy, onMount } from 'svelte';
  import type { DeckCommand, DeckRemoteState } from '../../presenter/deckRemote';
  import { createInkSender, type DeckInkOp } from '../../presenter/deckInk';

  interface Props {
    talk: DeckRemoteState | null;
    /** When the state arrived (this phone's clock). */
    receivedAt: number;
    connected: boolean;
    send: (command: DeckCommand) => void;
    /** The finger as the laser pointer or the pen. */
    sendInk: (op: DeckInkOp) => void;
  }
  let { talk, receivedAt, connected, send, sendInk }: Props = $props();

  // ── Pointing and drawing with a finger ──
  // The notes give way to a pad shaped like the slide: where the finger is
  // on it is where the pointer is on the audience's screens.
  let tool = $state<'none' | 'point' | 'draw'>('none');
  // One message a frame at most, whatever the touch rate.
  const ink = createInkSender((ops) => { for (const op of ops) sendInk(op); });
  let touching = false;
  function padAt(e: PointerEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  }
  function padDown(e: PointerEvent) {
    touching = true;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const p = padAt(e);
    ink.apply(tool === 'draw' ? { op: 'start', ...p } : { op: 'point', ...p });
  }
  function padMove(e: PointerEvent) {
    if (!touching) return;
    const p = padAt(e);
    ink.apply(tool === 'draw' ? { op: 'to', ...p } : { op: 'point', ...p });
  }
  function padUp() {
    if (!touching) return;
    touching = false;
    ink.apply(tool === 'draw' ? { op: 'end' } : { op: 'hide' });
  }
  function useTool(next: 'point' | 'draw') {
    if (tool === 'point') ink.apply({ op: 'hide' });
    tool = tool === next ? 'none' : next;
  }
  let padBox = $state({ w: 300, h: 300 });
  const pad = $derived.by(() => {
    const a = talk?.aspect && talk.aspect > 0 ? talk.aspect : 16 / 9;
    let w = padBox.w, h = w / a;
    if (h > padBox.h) { h = padBox.h; w = h * a; }
    return { w: Math.floor(w), h: Math.floor(h) };
  });

  let now = $state(Date.now());
  const tick = setInterval(() => (now = Date.now()), 500);
  onDestroy(() => clearInterval(tick));

  // The clock goes on from what the app last said.
  const elapsed = $derived(talk ? talk.elapsedMs + (talk.paused ? 0 : Math.max(0, now - receivedAt)) : 0);
  function clock(ms: number): string {
    const s = Math.floor(ms / 1000);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
  }

  function press(command: DeckCommand) {
    if (!connected) return;
    try { navigator.vibrate?.(12); } catch { /* not on every phone */ }
    send(command);
  }

  // The screen stays on while this is the remote.
  let lock: { release(): Promise<void> } | null = null;
  async function keepAwake() {
    try {
      const wl = (navigator as unknown as { wakeLock?: { request(kind: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
      if (wl && document.visibilityState === 'visible') lock = await wl.request('screen');
    } catch { /* not allowed here: the phone sleeps as it would */ }
  }
  function onVisible() { if (document.visibilityState === 'visible') void keepAwake(); }
  onMount(() => {
    void keepAwake();
    document.addEventListener('visibilitychange', onVisible);
  });
  onDestroy(() => {
    document.removeEventListener('visibilitychange', onVisible);
    void lock?.release().catch(() => {});
  });

  // Swiping across the notes moves the talk too: left for next, right for back.
  let swipe: { x: number; y: number } | null = null;
  function onTouchStart(e: TouchEvent) {
    const t = e.touches[0];
    swipe = t ? { x: t.clientX, y: t.clientY } : null;
  }
  function onTouchEnd(e: TouchEvent) {
    const t = e.changedTouches[0];
    if (!swipe || !t) return;
    const dx = t.clientX - swipe.x, dy = t.clientY - swipe.y;
    swipe = null;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) press(dx < 0 ? 'next' : 'back');
  }
</script>

<div class="pr">
  {#if !talk?.active}
    <div class="pr-idle">
      <p class="pr-idle-title">No presentation running</p>
      <p class="pr-idle-sub">Start presenting a deck in Ghost Arcade and this phone becomes its remote: next and back, your notes and the clock.</p>
    </div>
  {:else}
    <header class="pr-head">
      <span class="pr-pos">Slide {talk.slide} of {talk.slides}{talk.label.includes('.') ? ` · click ${talk.label.split('.')[1]}` : ''}</span>
      <span class="pr-gap"></span>
      {#if talk.rehearsing}<span class="pr-rehearse">Rehearsing</span>{/if}
      {#if talk.pace}<span class="pr-pace" class:behind={talk.pace.includes('behind')}>{talk.pace}</span>{/if}
      <button class="pr-clock" class:paused={talk.paused} onclick={() => press('pause')} aria-label={talk.paused ? 'Start the clock' : 'Pause the clock'}>
        {clock(elapsed)}{#if talk.paused}<span class="pr-clock-note"> paused</span>{/if}
      </button>
    </header>
    <div class="pr-progress" aria-hidden="true"><span style="width:{(talk.at / Math.max(1, talk.total)) * 100}%"></span></div>

    {#if tool !== 'none'}
      <section class="pr-padwrap" bind:clientWidth={padBox.w} bind:clientHeight={padBox.h}>
        <div class="pr-pad" class:draw={tool === 'draw'} style="width:{pad.w}px;height:{pad.h}px"
          role="application" aria-label={tool === 'draw' ? 'Draw on the slide' : 'Point at the slide'}
          onpointerdown={padDown} onpointermove={padMove} onpointerup={padUp} onpointercancel={padUp}>
          <span>{tool === 'draw' ? 'Draw here: it shows on the slide' : 'Touch and move: the pointer follows'}</span>
        </div>
      </section>
    {:else}
      <section class="pr-body" ontouchstart={onTouchStart} ontouchend={onTouchEnd}>
        <h1 class="pr-title" translate="no">{talk.title || `Slide ${talk.slide}`}</h1>
        {#if talk.notes}
          <p class="pr-notes" translate="no">{talk.notes}</p>
        {:else}
          <p class="pr-nonotes">No notes for this slide.</p>
        {/if}
      </section>
    {/if}

    <div class="pr-next-line">
      {#if talk.slide < talk.slides}
        <span class="pr-next-k">Next</span><span class="pr-next-t" translate="no">{talk.nextTitle || `Slide ${talk.slide + 1}`}</span>
      {:else}
        <span class="pr-next-k">Last slide</span>
      {/if}
    </div>

    <div class="pr-small">
      {#if tool === 'none'}
        <button onclick={() => press('first')}>First</button>
        <button class:on={talk.overview} onclick={() => press('overview')}>Overview</button>
        <button onclick={() => press('last')}>Last</button>
      {:else}
        <button onclick={() => (tool = 'none', ink.apply({ op: 'hide' }))}>Notes</button>
        {#if tool === 'draw'}<button onclick={() => ink.apply({ op: 'clear' })}>Clear</button>{/if}
      {/if}
      <button class:on={tool === 'point'} aria-pressed={tool === 'point'} onclick={() => useTool('point')}>Point</button>
      <button class:on={tool === 'draw'} aria-pressed={tool === 'draw'} onclick={() => useTool('draw')}>Draw</button>
    </div>
    <div class="pr-pads">
      <button class="pr-back" onclick={() => press('back')} disabled={!connected} aria-label="Back">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
      </button>
      <button class="pr-next" onclick={() => press('next')} disabled={!connected} aria-label="Next">
        <span>Next</span>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>
      </button>
    </div>
    {#if !connected}<p class="pr-lost">Reconnecting to Ghost Arcade…</p>{/if}
  {/if}
</div>

<style>
  .pr {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px 14px calc(14px + env(safe-area-inset-bottom, 0px));
    background: #0a0a0c;
    color: #e9e6e0;
    font-family: var(--ga-font-ui, system-ui, sans-serif);
    -webkit-user-select: none;
    user-select: none;
  }
  .pr-idle { margin: auto 8px; text-align: center; }
  .pr-idle-title { margin: 0 0 8px; font-size: 18px; font-weight: 600; color: #fff; }
  .pr-idle-sub { margin: 0; font-size: 14px; line-height: 1.5; color: #8f8c86; }
  .pr-head { display: flex; align-items: center; gap: 10px; font-size: 13px; color: #8f8c86; font-variant-numeric: tabular-nums; }
  .pr-gap { flex: 1; }
  .pr-rehearse { color: #fff; }
  .pr-pace { color: #b7b3ac; }
  .pr-pace.behind { color: #ffb36b; }
  .pr-clock { padding: 4px 8px; font: inherit; font-size: 17px; font-weight: 600; color: #fff; background: transparent; border: 1px solid rgba(255, 255, 255, 0.12); border-radius: 6px; }
  .pr-clock.paused { color: #8f8c86; }
  .pr-clock-note { font-size: 12px; font-weight: 400; }
  .pr-progress { height: 3px; background: rgba(255, 255, 255, 0.07); border-radius: 2px; overflow: hidden; }
  .pr-progress span { display: block; height: 100%; background: var(--ga-icon, #5278ff); transition: width 0.3s ease; }
  .pr-body { flex: 1; min-height: 0; overflow-y: auto; -webkit-overflow-scrolling: touch; }
  .pr-title { margin: 4px 0 12px; font-size: 22px; line-height: 1.25; font-weight: 650; color: #fff; }
  .pr-notes { margin: 0; font-size: 20px; line-height: 1.5; white-space: pre-wrap; color: #f2efe9; -webkit-user-select: text; user-select: text; }
  .pr-nonotes { margin: 0; font-size: 15px; color: #6f6c66; }
  .pr-padwrap { flex: 1; min-height: 0; display: grid; place-items: center; }
  .pr-pad { display: grid; place-items: center; background: #121217; border: 1px solid rgba(255, 255, 255, 0.14); border-radius: 6px; touch-action: none; color: #6f6c66; font-size: 13px; text-align: center; padding: 8px; box-sizing: border-box; }
  .pr-pad.draw { border-color: var(--ga-icon, #5278ff); }
  .pr-next-line { display: flex; gap: 8px; align-items: baseline; padding-top: 8px; border-top: 1px solid rgba(255, 255, 255, 0.07); font-size: 14px; min-width: 0; }
  .pr-next-k { color: #8f8c86; flex-shrink: 0; }
  .pr-next-t { color: #d9d6d0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pr-small { display: flex; gap: 8px; }
  .pr-small button { flex: 1; height: 36px; font: inherit; font-size: 14px; color: #b7b3ac; background: #15151a; border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 8px; }
  .pr-small button.on { color: #fff; border-color: var(--ga-icon, #5278ff); }
  .pr-pads { display: grid; grid-template-columns: 1fr 2.2fr; gap: 10px; height: min(30vh, 220px); min-height: 120px; }
  .pr-pads button { display: flex; align-items: center; justify-content: center; gap: 10px; font: inherit; border-radius: 14px; touch-action: manipulation; }
  .pr-pads button:disabled { opacity: 0.4; }
  .pr-pads svg { width: 30px; height: 30px; fill: none; stroke: currentColor; stroke-width: 2.4; stroke-linecap: round; stroke-linejoin: round; }
  .pr-back { color: #d9d6d0; background: #15151a; border: 1px solid rgba(255, 255, 255, 0.1); }
  .pr-back:active { background: #1f1f26; }
  .pr-pads .pr-next { font-size: 22px; font-weight: 650; color: #fff; background: var(--ga-icon, #5278ff); border: none; }
  .pr-next:active { filter: brightness(1.15); }
  .pr-lost { margin: 0; text-align: center; font-size: 13px; color: #ffb36b; }
</style>
