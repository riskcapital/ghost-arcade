<script lang="ts">
  /**
   * Stage Presenter: present mode. While a deck layer is presented, a USB
   * clicker or the arrow keys move it (clickers send Page Down / Page Up or
   * the arrows). The laptop shows the speaker view; the stage's screens get
   * their outputs; a speaker monitor, when the stage has one, gets the
   * speaker view too. "Show the app" folds the speaker view to a small bar.
   */
  import { onDestroy, untrack } from 'svelte';
  import { project } from '../../stores/layers';
  import { invoke, isDesktopApp, onElectronEvent } from '$lib/bridge';
  import { advanceDeck, deckEditorLayerId, deckOfLayer, deckOverviewOf, deckStepOfLayer, presentingLayerId, sendDeckMessage, setDeckOverview, setDeckStep, setLayerDeck } from '../../presenter/deckLayer';
  import { deckSteps, stepIndex, stepLabel } from '../../presenter/deckSteps';
  import { deckStage } from '../../presenter/deckStage';
  import { listDisplays, openStageOutputs, STAGE_SCREEN_PREFIX } from '../../presenter/deckOutputs';
  import { resolveStoredDisplay } from '../../output/displayAssignment';
  import { settings } from '../../stores/settings';
  import type { DeckTimer, PresentationDeck } from '../../presenter/deckTypes';
  import SpeakerView from './SpeakerView.svelte';
  import { runDeckPolls, type PollRun } from '../../presenter/deckPolls';
  import { addSlideTime, clockText, paceDelta, paceText, rehearsalSummary, type RehearsalSummary } from '../../presenter/deckRehearsal';
  import { deckRemotePhone, deckRemoteState, deckRemoteStateOf, setDeckInkHandler, setDeckRemoteHandler, type DeckCommand } from '../../presenter/deckRemote';
  import { createInkSender, type DeckInkMode, type DeckInkOp } from '../../presenter/deckInk';

  const NEXT = new Set(['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter']);
  const BACK = new Set(['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace']);

  let layerId = $state<string | null>(null);
  let compact = $state(false);
  let showNotes = $state(true);
  let timer = $state<DeckTimer>({ startedAt: Date.now(), pausedAt: null, pausedMs: 0 });
  let screensLine = $state('');
  let monitorOpen = $state(false);
  const stop = presentingLayerId.subscribe((id) => (layerId = id));
  onDestroy(stop);

  const layer = $derived(layerId ? $project.layers.find((l) => l.id === layerId) ?? null : null);
  const deck = $derived(deckOfLayer(layer));
  const step = $derived(deckStepOfLayer(layer));
  const overview = $derived(deckOverviewOf(layer));
  const total = $derived(deck ? deckSteps(deck).length : 0);
  const at = $derived(deck ? stepIndex(deck, step) + 1 : 0);
  const notes = $derived(deck?.slides[step.slide]?.notes?.trim() ?? '');

  // ── Rehearsal coach ──
  // Each slide's time is counted while rehearsing; in a show, the last
  // rehearsal says whether the talk is on pace.
  let polls: PollRun | null = null;
  let rehearsing = $state(false);
  let times: Record<string, number> = {};
  let slideId = '';
  let slideSince = $state(Date.now());
  let summary = $state<RehearsalSummary | null>(null);
  let clockNow = $state(Date.now());
  const ticker = setInterval(() => (clockNow = Date.now()), 1000);
  onDestroy(() => clearInterval(ticker));
  // A new slide: the time on the last one is counted (paused time is not).
  $effect(() => {
    const id = deck?.slides[step.slide]?.id ?? '';
    if (id === slideId) return;
    const now = Date.now();
    if (rehearsing && slideId && timer.pausedAt === null) times = addSlideTime(times, slideId, now - slideSince);
    slideId = id;
    slideSince = now;
  });
  function startRehearsal() {
    if (!layerId || !deck) return;
    summary = null;
    times = {};
    setDeckOverview(layerId, false);
    setDeckStep(layerId, { slide: 0, build: 0 });
    slideId = deck.slides[0]?.id ?? '';
    slideSince = Date.now();
    timer = { startedAt: Date.now(), pausedAt: null, pausedMs: 0 };
    rehearsing = true;
  }
  function finishRehearsal() {
    if (!layerId || !deck) return;
    if (slideId && timer.pausedAt === null) times = addSlideTime(times, slideId, Date.now() - slideSince);
    rehearsing = false;
    const rehearsal = { at: new Date().toISOString(), slides: times, ...(deck.rehearsal?.targetMinutes ? { targetMinutes: deck.rehearsal.targetMinutes } : {}) };
    const next = { ...$state.snapshot(deck), rehearsal };
    setLayerDeck(layerId, next);
    summary = rehearsalSummary(next, rehearsal, rehearsal.targetMinutes);
  }
  function setTarget(minutes: number) {
    if (!layerId || !deck?.rehearsal) return;
    const rehearsal = { ...deck.rehearsal, targetMinutes: minutes > 0 ? Math.round(minutes) : undefined };
    const next = { ...$state.snapshot(deck), rehearsal };
    setLayerDeck(layerId, next, { history: false });
    summary = rehearsalSummary(next, rehearsal, rehearsal.targetMinutes);
  }
  const elapsedShow = $derived(Math.max(0, (timer.pausedAt ?? clockNow) - timer.startedAt - timer.pausedMs));
  const pace = $derived(!deck || rehearsing ? '' : paceText(paceDelta(deck, step.slide, elapsedShow, clockNow - slideSince)));
  const longest = $derived(summary ? Math.max(1, ...summary.slides.map((s) => s.ms)) : 1);

  // The layer went away (deleted, a project opened): stop presenting.
  $effect(() => {
    if (layerId && !deck) presentingLayerId.set(null);
  });

  // Starting: the timer, the stage's screens and the speaker monitor.
  let startedFor: string | null = null;
  $effect(() => {
    const id = layerId;
    const d = deck;
    if (!id || !d) {
      // The show ends on a slide, not on the overview.
      if (startedFor) { setDeckOverview(startedFor, false); void endShow(); }
      // Voting closes when the show ends.
      polls?.stop();
      polls = null;
      // A rehearsal left unfinished is not kept.
      rehearsing = false;
      summary = null;
      startedFor = null;
      return;
    }
    if (startedFor === id) return;
    startedFor = id;
    compact = false;
    timer = { startedAt: Date.now(), pausedAt: null, pausedMs: 0 };
    // The deck's audience polls open now, so their codes are up before their slides.
    polls?.stop();
    polls = runDeckPolls($state.snapshot(d) as PresentationDeck, () => step, (message) => sendDeckMessage(id, message));
    void startShow(d);
  });

  async function startShow(d: PresentationDeck) {
    screensLine = '';
    const stageSlices = $settings.output.slices.filter((s) => s.id.startsWith(STAGE_SCREEN_PREFIX) && s.enabled);
    if (stageSlices.length) {
      const r = await openStageOutputs();
      screensLine = r.error ? r.error : r.opened ? `${r.opened === 1 ? '1 screen' : `${r.opened} screens`} showing` : '';
    }
    const stage = deckStage(d);
    if (isDesktopApp && stage.speakerMonitor && stage.speakerDisplay) {
      const displays = await listDisplays();
      const target = resolveStoredDisplay(displays, stage.speakerDisplay.id, stage.speakerDisplay);
      if (target) {
        const r = await invoke<{ ok: boolean }>('speaker_view_open', { displayId: target.id }).catch(() => null);
        monitorOpen = !!r?.ok;
        sentDeck = null;
      }
    }
  }

  async function endShow() {
    if (monitorOpen) await invoke('speaker_view_close').catch(() => {});
    monitorOpen = false;
    sentDeck = null;
  }

  // The speaker monitor follows: the deck when it changes, the step and timer always.
  let sentDeck: PresentationDeck | null = null;
  $effect(() => {
    if (!monitorOpen || !deck) return;
    const state: Record<string, unknown> = { step: $state.snapshot(step), timer: $state.snapshot(timer), overview, pace };
    if (sentDeck !== deck) { state.deck = $state.snapshot(deck); sentDeck = deck; }
    void invoke('speaker_view_state', state).catch(() => {});
  });

  $effect(() => {
    if (!layerId) return;
    const offCommand = onElectronEvent('speaker-view-command', (command: string) => {
      if (!layerId) return;
      if (command === 'next') advanceDeck(layerId, 1);
      else if (command === 'back') advanceDeck(layerId, -1);
      else if (command === 'stop') presentingLayerId.set(null);
      else if (command === 'pause') togglePause();
      else if (command === 'overview') toggleOverview();
      else if (command === 'reset') timer = { startedAt: Date.now(), pausedAt: null, pausedMs: 0 };
    });
    const offClosed = onElectronEvent('speaker-view-closed', () => { monitorOpen = false; sentDeck = null; });
    return () => { offCommand?.(); offClosed?.(); };
  });

  // ── Pointer and pen ──
  // From the speaker view's mouse or a phone's finger, to every screen and
  // back to the speaker view. Pages clear a drawing when the slide changes.
  let inkMode = $state<DeckInkMode>('off');
  const inkWatchers = new Set<(ops: DeckInkOp[]) => void>();
  const ink = createInkSender((ops) => {
    if (layerId) sendDeckMessage(layerId, { ghostDeckInk: ops });
    for (const show of inkWatchers) show(ops);
  });
  function inkFeed(show: (ops: DeckInkOp[]) => void) {
    inkWatchers.add(show);
    return () => { inkWatchers.delete(show); };
  }
  function setInkMode(mode: DeckInkMode) {
    if (inkMode === 'point' && mode !== 'point') ink.apply({ op: 'hide' });
    if (inkMode === 'draw' && mode !== 'draw') ink.apply({ op: 'end' });
    inkMode = mode;
  }
  $effect(() => {
    if (!layerId) return;
    setDeckInkHandler((op) => ink.apply(op));
    return () => setDeckInkHandler(null);
  });

  // A paired phone as the remote: it is told where the talk is, and its
  // next, back and the rest do what the speaker view's buttons do.
  function remoteCommand(command: DeckCommand) {
    if (!layerId || !deck) return;
    if (command === 'next') advanceDeck(layerId, 1);
    else if (command === 'back') advanceDeck(layerId, -1);
    else if (command === 'overview') toggleOverview();
    else if (command === 'pause') togglePause();
    else if (command === 'first') setDeckStep(layerId, { slide: 0, build: 0 });
    else if (command === 'last') setDeckStep(layerId, { slide: deck.slides.length - 1, build: 99 });
  }
  $effect(() => {
    if (!layerId) return;
    setDeckRemoteHandler(remoteCommand);
    return () => { setDeckRemoteHandler(null); deckRemoteState.set(null); };
  });
  $effect(() => {
    if (!layerId || !deck) { deckRemoteState.set(null); return; }
    const state = deckRemoteStateOf(deck, step, timer, untrack(() => Date.now()), { pace, overview, rehearsing });
    deckRemoteState.set(state);
  });

  function typing(target: EventTarget | null): boolean {
    const el = target as HTMLElement | null;
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
  }

  // With the app shown (the speaker view folded away), only a clicker's
  // Page Up / Page Down move the deck: arrows, Space and Esc belong to the app.
  const CLICKER = new Set(['PageDown', 'PageUp']);
  function onKey(event: KeyboardEvent) {
    if (!layerId || !deck || typing(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
    if (compact && !CLICKER.has(event.key)) return;
    let handled = true;
    const k = event.key.toLowerCase();
    if (!compact && k === 'l') setInkMode(inkMode === 'point' ? 'off' : 'point');
    else if (!compact && k === 'p') setInkMode(inkMode === 'draw' ? 'off' : 'draw');
    else if (!compact && k === 'e') ink.apply({ op: 'clear' });
    // Esc puts the pointer or pen away before it ends the show.
    else if (event.key === 'Escape' && inkMode !== 'off') setInkMode('off');
    else if (NEXT.has(event.key)) advanceDeck(layerId, 1);
    else if (BACK.has(event.key)) advanceDeck(layerId, -1);
    else if (event.key === 'Home') setDeckStep(layerId, { slide: 0, build: 0 });
    else if (event.key === 'End') setDeckStep(layerId, { slide: deck.slides.length - 1, build: 99 });
    else if (event.key === 'o' || event.key === 'O') toggleOverview();
    else if (event.key === 'Escape') presentingLayerId.set(null);
    else handled = false;
    // Ahead of the app's own shortcuts (Space, arrows) while presenting.
    if (handled) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }

  function edit() {
    const id = layerId;
    presentingLayerId.set(null);
    deckEditorLayerId.set(id);
  }
  function toggleOverview() {
    if (layerId) setDeckOverview(layerId, !overview);
  }
  function togglePause() {
    const now = Date.now();
    timer = timer.pausedAt === null
      ? { ...timer, pausedAt: now }
      : { ...timer, pausedAt: null, pausedMs: timer.pausedMs + (now - timer.pausedAt) };
  }

  $effect(() => {
    if (!layerId) return;
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });
</script>

{#if layerId && deck}
  <!-- Folding to the bar hides the speaker view; it keeps running, so it comes back at once. -->
  <div class="pm-sv" class:folded={compact}>
    <SpeakerView
      {deck}
      {step}
      {timer}
      screens={[screensLine, $deckRemotePhone ? 'Phone remote connected' : ''].filter(Boolean).join(' · ')}
      onnext={() => layerId && advanceDeck(layerId, 1)}
      onback={() => layerId && advanceDeck(layerId, -1)}
      onstop={() => presentingLayerId.set(null)}
      onpause={togglePause}
      onreset={() => (timer = { startedAt: Date.now(), pausedAt: null, pausedMs: 0 })}
      onminimize={() => (compact = true)}
      onedit={edit}
      {overview}
      onoverview={toggleOverview}
      {pace}
      {rehearsing}
      onrehearse={() => (rehearsing ? finishRehearsal() : startRehearsal())}
      {inkMode}
      oninkmode={setInkMode}
      onink={(op) => ink.apply(op)}
      {inkFeed}
    />
  </div>
  {#if summary && deck.rehearsal}
    <div class="pm-sum" role="dialog" aria-label="How the rehearsal went">
      <div class="pm-sum-box">
        <header>
          <h2>Rehearsal: {clockText(summary.totalMs)}</h2>
          <label class="pm-target">Aim for
            <input type="number" min="0" max="600" value={deck.rehearsal.targetMinutes ?? ''} placeholder="–" onchange={(e) => setTarget(Number((e.target as HTMLInputElement).value))} />
            minutes</label>
        </header>
        <ul class="pm-advice">{#each summary.advice as line, i (i)}<li>{line}</li>{/each}</ul>
        <ol class="pm-times">
          {#each summary.slides as s (s.index)}
            <li class:flag={!!s.flag}>
              <span class="pm-n">{s.index + 1}</span>
              <span class="pm-bar-track"><span class="pm-bar-fill" style="width:{(s.ms / longest) * 100}%"></span></span>
              <span class="pm-t">{s.ms ? clockText(s.ms) : '–'}</span>
              <span class="pm-f">{s.flag === 'long' ? 'Long' : s.flag === 'rushed' ? 'Too fast' : ''}</span>
            </li>
          {/each}
        </ol>
        <footer>
          <span class="dk-muted">Kept with the presentation: in the show, the speaker view says if you are on pace.</span>
          <span class="pm-gap"></span>
          <button class="dk-btn" onclick={startRehearsal}>Rehearse again</button>
          <button class="dk-btn primary" onclick={() => (summary = null)}>Done</button>
        </footer>
      </div>
    </div>
  {/if}
  {#if compact}
    <div class="pm-bar" role="status" aria-live="polite">
      <div class="pm-row">
        <span class="pm-live">Presenting</span>
        <span class="pm-name item-name" translate="no">{deck.name}</span>
        <span class="pm-pos">Slide {stepLabel(step)} · {at} of {total}</span>
        <button class="pm-btn" title="Back (←, Page Up)" aria-label="Back" onclick={() => layerId && advanceDeck(layerId, -1)}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 6l-6 6 6 6" /></svg>
        </button>
        <button class="pm-btn" title="Next (→, Page Down, Space)" aria-label="Next" onclick={() => layerId && advanceDeck(layerId, 1)}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 6l6 6-6 6" /></svg>
        </button>
        <button class="pm-text" onclick={() => (showNotes = !showNotes)}>{showNotes ? 'Hide notes' : 'Notes'}</button>
        <button class="pm-text" onclick={() => (compact = false)}>Speaker view</button>
        <button class="pm-text" title="Esc" onclick={() => presentingLayerId.set(null)}>Stop</button>
      </div>
      {#if showNotes && notes}
        <p class="pm-notes" translate="no">{notes}</p>
      {/if}
    </div>
  {/if}
{/if}

<style>
  .pm-sv.folded { display: none; }
  .pm-sum { position: fixed; inset: 0; z-index: 210001; display: grid; place-items: center; background: rgba(4, 5, 8, 0.72); }
  .pm-sum-box { width: min(760px, calc(100vw - 32px)); max-height: calc(100vh - 64px); display: flex; flex-direction: column; gap: 14px; padding: 20px 22px; overflow: auto; color: #d9d6d0; background: #0d0e12; border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 8px; }
  .pm-sum-box header, .pm-sum-box footer { display: flex; align-items: center; gap: 12px; }
  .pm-sum-box h2 { flex: 1; margin: 0; color: #fff; font-size: 22px; font-weight: 600; font-variant-numeric: tabular-nums; }
  .pm-target { display: flex; align-items: center; gap: 6px; color: #8f8c86; }
  .pm-target input { width: 60px; }
  .pm-advice { margin: 0; padding-left: 18px; color: #fff; line-height: 1.5; }
  .pm-times { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0; list-style: none; }
  .pm-times li { display: grid; grid-template-columns: 28px minmax(0, 1fr) 54px 70px; gap: 10px; align-items: center; color: #8f8c86; font-variant-numeric: tabular-nums; }
  .pm-times li.flag { color: #fff; }
  .pm-bar-track { height: 8px; background: rgba(255, 255, 255, 0.06); border-radius: 2px; overflow: hidden; }
  .pm-bar-fill { display: block; height: 100%; background: var(--ga-icon, #5278ff); }
  .pm-t { text-align: right; }
  .pm-gap { flex: 1; }
  .pm-bar {
    position: fixed;
    left: 50%;
    bottom: 64px;
    transform: translateX(-50%);
    z-index: 150000;
    max-width: min(720px, calc(100vw - 32px));
    padding: 8px 10px;
    background: var(--ga-faceplate-bg, var(--ga-panel, #100f0d));
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    box-shadow: 0 12px 40px rgba(0, 0, 0, 0.5);
    color: var(--ga-ink-1, #ada9a2);
    font-family: var(--ga-font-ui, inherit);
    font-size: var(--ga-text-body);
  }
  .pm-row { display: flex; align-items: center; gap: 10px; white-space: nowrap; }
  .pm-live { color: var(--ga-icon, #5278ff); font-weight: var(--ga-weight-title); }
  .pm-name { color: var(--ga-ink-0, #f2ede4); overflow: hidden; text-overflow: ellipsis; max-width: 200px; }
  .pm-pos { font-variant-numeric: tabular-nums; }
  .pm-btn, .pm-text {
    font: inherit;
    color: var(--ga-ink-1, #ada9a2);
    background: var(--ga-raise, #1b1915);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    cursor: pointer;
  }
  .pm-btn { width: 28px; height: 26px; display: inline-grid; place-items: center; padding: 0; }
  .pm-text { padding: 3px 9px; }
  .pm-btn:hover, .pm-text:hover { color: var(--ga-ink-0, #f2ede4); }
  .pm-notes {
    margin: 8px 2px 2px;
    max-height: 7.5em;
    overflow-y: auto;
    white-space: pre-wrap;
    line-height: 1.45;
    color: var(--ga-ink-0, #f2ede4);
  }
</style>
