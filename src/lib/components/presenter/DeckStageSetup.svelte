<script lang="ts">
  /**
   * Stage Presenter: set up the room. First pick what the screens look like
   * from pictures; then match each one to a display (every display can show
   * a big number to tell them apart). The app then makes the outputs itself:
   * no crops, master canvas or output types to learn.
   */
  import { onMount } from 'svelte';
  import { isDesktopApp } from '$lib/bridge';
  import { STAGE_SHAPES, applyStage, deckStage, screensInOrder, stageShape } from '../../presenter/deckStage';
  import {
    displayNumbers,
    guessTargets,
    identifyDisplays,
    listDisplays,
    openStageOutputs,
    otherScreens,
    setUpStageOutputs,
    type DisplayInfo,
    type ScreenTarget,
  } from '../../presenter/deckOutputs';
  import { displayFingerprint, resolveStoredDisplay } from '../../output/displayAssignment';
  import type { DeckStageShapeId, PresentationDeck } from '../../presenter/deckTypes';
  import StagePicture from './StagePicture.svelte';

  interface Props {
    deck: PresentationDeck;
    onapply: (deck: PresentationDeck) => void;
    onclose: () => void;
  }
  let { deck, onapply, onclose }: Props = $props();

  let step = $state<1 | 2>(1);
  // Starts on the deck's own stage; the deck does not change while this is open.
  const startShape = () => deckStage(deck).shape;
  let shapeId = $state<DeckStageShapeId>(startShape());
  let displays = $state<DisplayInfo[]>([]);
  let numbers = $state<Map<number, number>>(new Map());
  let flashed = $state(false);
  let targets = $state<Record<string, string>>({});
  let speaker = $state('');
  let status = $state('');

  const shape = $derived(stageShape(shapeId));
  // The deck as it will be on the chosen stage.
  const staged = $derived(shapeId === deckStage(deck).shape ? deck : applyStage(deck, shapeId));
  const ordered = $derived(screensInOrder(deckStage(staged)));
  const replacing = $derived(otherScreens().length);
  const resizes = $derived(staged.aspect.width !== deck.aspect.width || staged.aspect.height !== deck.aspect.height);

  onMount(() => { void refresh(); });

  async function refresh() {
    displays = await listDisplays();
    numbers = displayNumbers(displays);
  }

  function encode(t: ScreenTarget): string {
    return t.kind === 'display' ? `d:${t.displayId}` : t.kind;
  }
  function decode(v: string): ScreenTarget {
    if (v.startsWith('d:')) return { kind: 'display', displayId: Number(v.slice(2)) };
    return v === 'ndi' ? { kind: 'ndi' } : { kind: 'none' };
  }

  async function toScreens() {
    await refresh();
    const guess = guessTargets(staged, displays);
    const next: Record<string, string> = {};
    for (const s of ordered) next[s.id] = encode(guess[s.id] ?? { kind: 'none' });
    targets = next;
    const sd = deckStage(deck).speakerDisplay;
    const known = sd ? resolveStoredDisplay(displays, sd.id, sd) : null;
    speaker = known ? `d:${known.id}` : guess.__speaker ? encode(guess.__speaker) : '';
    step = 2;
  }

  async function flash() {
    const got = await identifyDisplays();
    if (got.size) numbers = got;
    flashed = true;
  }

  function displayLabel(d: DisplayInfo): string {
    const n = numbers.get(d.id);
    const f = displayFingerprint(d);
    const name = d.label || d.name || 'Display';
    return `${n ? `Screen ${n} · ` : ''}${name} · ${f.width} × ${f.height}${d.isPrimary ? ' · this computer' : ''}`;
  }

  function finish(show: boolean) {
    const chosen: Record<string, ScreenTarget> = {};
    for (const s of ordered) chosen[s.id] = decode(targets[s.id] ?? 'none');
    let next = staged;
    if (next.stage) {
      const d = speaker.startsWith('d:') ? displays.find((x) => x.id === Number(speaker.slice(2))) : undefined;
      const speakerDisplay = d ? { id: d.id, ...displayFingerprint(d) } : null;
      next = { ...next, stage: { ...next.stage, speakerDisplay } };
    }
    onapply(next);
    setUpStageOutputs(next, chosen, displays);
    if (show) {
      status = 'Opening the screens…';
      void openStageOutputs().then((r) => {
        status = r.error ? r.error : '';
        if (!r.error) onclose();
      });
    } else {
      onclose();
    }
  }
</script>

<div class="ss" role="dialog" aria-label="Stage setup">
  <div class="ss-head">
    <div>
      <h2>{step === 1 ? 'What does the room look like?' : 'Which screen is which?'}</h2>
      <p class="dk-muted">{step === 1
        ? 'Pick the screens the audience will see. You design across all of them at once; the app sends each screen its part.'
        : 'Plug in the screens first. Then show a number on each one and match them here.'}</p>
    </div>
    <button class="dk-btn" onclick={onclose}>Cancel</button>
  </div>

  {#if step === 1}
    <div class="ss-grid">
      {#each STAGE_SHAPES as s (s.id)}
        <button class="ss-card" class:on={s.id === shapeId} onclick={() => (shapeId = s.id)} aria-pressed={s.id === shapeId}>
          <StagePicture width={s.width} height={s.height} screens={s.screens} speakerMonitor={s.speakerMonitor} />
          <span class="ss-name">{s.name}</span>
          <span class="ss-hint">{s.hint}</span>
        </button>
      {/each}
    </div>
    <div class="ss-foot">
      <span class="dk-muted">
        {shape.screens.length === 1 ? 'One screen' : `${shape.screens.length} screens`}, designed as one picture of {shape.width} × {shape.height}.
        {#if resizes}Your slides are moved onto the new stage; Undo brings them back.{/if}
      </span>
      <button class="dk-btn primary" onclick={toScreens}>Next</button>
    </div>
  {:else}
    <div class="ss-body">
      <div class="ss-flash">
        <button class="dk-btn" onclick={flash} disabled={!isDesktopApp}>Show numbers on my screens</button>
        <span class="dk-muted">{flashed
          ? 'Each screen shows its number for a few seconds. Pick that number for each screen below.'
          : displays.length > 1 ? `${displays.length} displays are connected.` : 'Only this computer\'s display is connected. You can set the screens up now and connect them later.'}</span>
        <button class="dk-btn" onclick={refresh} title="Look for displays again">Look again</button>
      </div>
      <div class="ss-rows">
        {#each ordered as s (s.id)}
          <div class="ss-row">
            <div class="ss-pic"><StagePicture width={staged.aspect.width} height={staged.aspect.height} screens={ordered} highlight={s.id} /></div>
            <div class="ss-what">
              <span class="ss-name">{s.name}</span>
              <span class="dk-muted">{s.width} × {s.height}</span>
            </div>
            <select bind:value={targets[s.id]} aria-label="Where {s.name} goes">
              {#each displays as d (d.id)}<option value="d:{d.id}">{displayLabel(d)}</option>{/each}
              <option value="ndi">Over the network (NDI)</option>
              <option value="none">Not connected yet</option>
            </select>
          </div>
        {/each}
        {#if staged.stage?.speakerMonitor}
          <div class="ss-row">
            <div class="ss-pic"><StagePicture width={staged.aspect.width} height={staged.aspect.height} screens={[]} speakerMonitor /></div>
            <div class="ss-what">
              <span class="ss-name">Speaker monitor</span>
              <span class="dk-muted">Your notes, the next slide and a timer</span>
            </div>
            <select bind:value={speaker} aria-label="Where the speaker view goes">
              <option value="">This computer's screen</option>
              {#each displays as d (d.id)}<option value="d:{d.id}">{displayLabel(d)}</option>{/each}
            </select>
          </div>
        {/if}
      </div>
      <ul class="ss-notes dk-muted">
        {#if resizes}<li>The project becomes {staged.aspect.width} × {staged.aspect.height}, the size of the whole stage.</li>{/if}
        {#if replacing > 0}<li>This replaces the {replacing === 1 ? 'Screen' : `${replacing} Screens`} set up in the Screens panel now.</li>{/if}
        <li>Your laptop shows the speaker view while you present.</li>
      </ul>
    </div>
    <div class="ss-foot">
      <button class="dk-btn" onclick={() => (step = 1)}>Back</button>
      <span class="ss-status" role="status">{status}</span>
      <button class="dk-btn" onclick={() => finish(false)}>Done</button>
      <button class="dk-btn primary" onclick={() => finish(true)} disabled={!isDesktopApp}>Done, show on the screens</button>
    </div>
  {/if}
</div>

<style>
  .ss { position: absolute; inset: 0; z-index: 6; display: flex; flex-direction: column; background: var(--ga-faceplate-bg, var(--ga-panel, #100f0d)); }
  .ss-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; padding: 16px 20px; border-bottom: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07)); }
  h2 { margin: 0 0 4px; font-size: var(--ga-text-heading); font-weight: var(--ga-weight-title); color: var(--ga-ink-0, #f2ede4); }
  .ss-head p { margin: 0; max-width: 640px; }
  .ss-grid { flex: 1; overflow-y: auto; display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 14px; padding: 20px; align-content: start; }
  .ss-card { display: flex; flex-direction: column; gap: 4px; padding: 14px 14px 12px; text-align: left; font: inherit; color: inherit; background: var(--ga-well, #0b0a09); border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); border-radius: 6px; cursor: pointer; }
  .ss-card:hover { border-color: var(--ga-line-3, rgba(245, 236, 222, 0.22)); }
  .ss-card.on { border-color: var(--ga-icon, #5278ff); }
  .ss-name { color: var(--ga-ink-0, #f2ede4); font-weight: var(--ga-weight-title); }
  .ss-hint { color: var(--ga-ink-2, #89857e); font-size: var(--ga-text-small, 0.92em); line-height: 1.35; }
  .ss-foot { display: flex; align-items: center; justify-content: flex-end; gap: 10px; padding: 12px 20px; border-top: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07)); }
  .ss-foot > .dk-muted { margin-right: auto; }
  .ss-status { margin-right: auto; color: var(--ga-ink-1, #ada9a2); }
  .ss-body { flex: 1; overflow-y: auto; padding: 18px 20px; }
  .ss-flash { display: flex; align-items: center; gap: 12px; margin-bottom: 16px; }
  .ss-flash .dk-muted { flex: 1; }
  .ss-rows { display: flex; flex-direction: column; }
  .ss-row { display: grid; grid-template-columns: 120px minmax(160px, 220px) minmax(280px, 420px); justify-content: start; align-items: center; gap: 20px; padding: 10px 0; border-top: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07)); }
  .ss-what { display: flex; flex-direction: column; gap: 2px; }
  .ss-row select { width: 100%; }
  .ss-notes { margin: 16px 0 0; padding-left: 18px; line-height: 1.6; }
</style>
