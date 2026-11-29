<script lang="ts">
  /**
   * Stage Presenter: present mode. While a deck layer is presented, a USB
   * clicker or the arrow keys move it (clickers send Page Down / Page Up or
   * the arrows). The laptop shows the speaker view; the stage's screens get
   * their outputs; a speaker monitor, when the stage has one, gets the
   * speaker view too. "Show the app" folds the speaker view to a small bar.
   */
  import { onDestroy } from 'svelte';
  import { project } from '../../stores/layers';
  import { invoke, isDesktopApp, onElectronEvent } from '$lib/bridge';
  import { advanceDeck, deckEditorLayerId, deckOfLayer, deckOverviewOf, deckStepOfLayer, presentingLayerId, setDeckOverview, setDeckStep } from '../../presenter/deckLayer';
  import { deckSteps, stepIndex, stepLabel } from '../../presenter/deckSteps';
  import { deckStage } from '../../presenter/deckStage';
  import { listDisplays, openStageOutputs, STAGE_SCREEN_PREFIX } from '../../presenter/deckOutputs';
  import { resolveStoredDisplay } from '../../output/displayAssignment';
  import { settings } from '../../stores/settings';
  import type { DeckTimer, PresentationDeck } from '../../presenter/deckTypes';
  import SpeakerView from './SpeakerView.svelte';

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
      startedFor = null;
      return;
    }
    if (startedFor === id) return;
    startedFor = id;
    compact = false;
    timer = { startedAt: Date.now(), pausedAt: null, pausedMs: 0 };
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
    const state: Record<string, unknown> = { step: $state.snapshot(step), timer: $state.snapshot(timer), overview };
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
    if (NEXT.has(event.key)) advanceDeck(layerId, 1);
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
      screens={screensLine}
      onnext={() => layerId && advanceDeck(layerId, 1)}
      onback={() => layerId && advanceDeck(layerId, -1)}
      onstop={() => presentingLayerId.set(null)}
      onpause={togglePause}
      onreset={() => (timer = { startedAt: Date.now(), pausedAt: null, pausedMs: 0 })}
      onminimize={() => (compact = true)}
      onedit={edit}
      {overview}
      onoverview={toggleOverview}
    />
  </div>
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
