<script lang="ts">
  /**
   * The speaker monitor's window (?mode=speaker-view): the speaker view for
   * the presenter standing on the stage. The editor sends the deck, the
   * step and the timer; buttons, arrows and a clicker on this window send
   * the clicks back.
   */
  import { onMount } from 'svelte';
  import { invoke, onElectronEvent } from '$lib/bridge';
  import { normalizeDeck } from '$lib/presenter/deckNormalize';
  import type { DeckStep, DeckTimer, PresentationDeck } from '$lib/presenter/deckTypes';
  import SpeakerView from '$lib/components/presenter/SpeakerView.svelte';

  let deck = $state<PresentationDeck | null>(null);
  let step = $state<DeckStep>({ slide: 0, build: 0 });
  let timer = $state<DeckTimer>({ startedAt: Date.now(), pausedAt: null, pausedMs: 0 });
  let overview = $state(false);
  let pace = $state('');

  const NEXT = new Set(['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter']);
  const BACK = new Set(['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace']);
  function send(command: 'next' | 'back' | 'stop' | 'pause' | 'reset' | 'overview') { void invoke('speaker_view_command', { command }).catch(() => {}); }

  onMount(() => {
    document.getElementById('splash')?.remove();
    const off = onElectronEvent('speaker-view-state', (state: { deck?: unknown; step?: DeckStep; timer?: DeckTimer; overview?: boolean; pace?: string } | null) => {
      if (!state) return;
      if (state.deck) deck = normalizeDeck(state.deck).deck;
      if (state.step) step = { slide: Number(state.step.slide) || 0, build: Number(state.step.build) || 0 };
      if (state.timer) timer = state.timer;
      if (typeof state.overview === 'boolean') overview = state.overview;
      if (typeof state.pace === 'string') pace = state.pace;
    });
    const key = (e: KeyboardEvent) => {
      if (NEXT.has(e.key)) { e.preventDefault(); send('next'); }
      else if (BACK.has(e.key)) { e.preventDefault(); send('back'); }
      else if (e.key === 'o' || e.key === 'O') send('overview');
      else if (e.key === 'Escape') void invoke('speaker_view_close').catch(() => {});
    };
    window.addEventListener('keydown', key);
    return () => { off?.(); window.removeEventListener('keydown', key); };
  });
</script>

{#if deck}
  <SpeakerView {deck} {step} {timer} onnext={() => send('next')} onback={() => send('back')}
    {overview} {pace} onoverview={() => send('overview')}
    onpause={() => send('pause')} onreset={() => send('reset')} onstop={() => send('stop')} />
{:else}
  <div class="wait">Waiting for the presentation…</div>
{/if}

<style>
  :global(html), :global(body) { margin: 0; background: #07080c !important; }
  .wait { position: fixed; inset: 0; display: grid; place-items: center; color: #8f8c86; font-family: system-ui, sans-serif; font-size: 18px; }
</style>
