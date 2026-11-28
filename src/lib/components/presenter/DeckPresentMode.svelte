<script lang="ts">
  /**
   * Stage Presenter: present mode. While a deck layer is presented, a USB
   * clicker or the arrow keys move it (clickers send Page Down / Page Up or
   * the arrows), and a small bar says where the deck is.
   */
  import { onDestroy } from 'svelte';
  import { project } from '../../stores/layers';
  import { advanceDeck, deckEditorLayerId, deckOfLayer, deckStepOfLayer, presentingLayerId, setDeckStep } from '../../presenter/deckLayer';
  import { deckSteps, stepIndex, stepLabel } from '../../presenter/deckSteps';

  const NEXT = new Set(['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter']);
  const BACK = new Set(['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace']);

  let layerId = $state<string | null>(null);
  let showNotes = $state(true);
  const stop = presentingLayerId.subscribe((id) => (layerId = id));
  onDestroy(stop);

  const layer = $derived(layerId ? $project.layers.find((l) => l.id === layerId) ?? null : null);
  const deck = $derived(deckOfLayer(layer));
  const step = $derived(deckStepOfLayer(layer));
  const total = $derived(deck ? deckSteps(deck).length : 0);
  const at = $derived(deck ? stepIndex(deck, step) + 1 : 0);
  const notes = $derived(deck?.slides[step.slide]?.notes?.trim() ?? '');

  // The layer went away (deleted, a project opened): stop presenting.
  $effect(() => {
    if (layerId && !deck) presentingLayerId.set(null);
  });

  function typing(target: EventTarget | null): boolean {
    const el = target as HTMLElement | null;
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
  }

  function onKey(event: KeyboardEvent) {
    if (!layerId || !deck || typing(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
    let handled = true;
    if (NEXT.has(event.key)) advanceDeck(layerId, 1);
    else if (BACK.has(event.key)) advanceDeck(layerId, -1);
    else if (event.key === 'Home') setDeckStep(layerId, { slide: 0, build: 0 });
    else if (event.key === 'End') setDeckStep(layerId, { slide: deck.slides.length - 1, build: 99 });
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

  $effect(() => {
    if (!layerId) return;
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });
</script>

{#if layerId && deck}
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
      <button class="pm-text" onclick={edit}>Edit</button>
      <button class="pm-text" title="Esc" onclick={() => presentingLayerId.set(null)}>Stop</button>
    </div>
    {#if showNotes && notes}
      <p class="pm-notes" translate="no">{notes}</p>
    {/if}
  </div>
{/if}

<style>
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
