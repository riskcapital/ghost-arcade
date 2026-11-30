<script lang="ts">
  /** Stage Presenter: the deck's look. A theme, the brand's colors, two typefaces and the background every slide uses. */
  import { DECK_THEMES, type PresentationDeck } from '../../presenter/deckTypes';
  import { DECK_FONTS } from '../../presenter/deckFonts';
  import { DECK_MAP_LAYOUTS, deckMapLayout } from '../../presenter/deckMap';
  import { pptxTheme, readPptx } from '../../presenter/deckPptx';
  import { chooseFile } from '../../presenter/deckImages';
  import DeckBackdropPicker from './DeckBackdropPicker.svelte';

  interface Props {
    deck: PresentationDeck;
    previewError?: string;
    onchange: () => void;
  }
  let { deck = $bindable(), previewError = '', onchange }: Props = $props();

  function setFooter(change: Partial<{ text: string; numbers: boolean; skipTitles: boolean }>) {
    const next = { text: '', numbers: false, skipTitles: true, ...(deck.footer ?? {}), ...change };
    if (!next.text.trim() && !next.numbers) delete deck.footer;
    else deck.footer = next;
    onchange();
  }

  const COLORS: [keyof PresentationDeck['theme'], string][] = [
    ['background', 'Slide fill'],
    ['ink', 'Text'],
    ['inkMuted', 'Quiet text'],
    ['accent', 'Brand color'],
    ['accent2', 'Second color'],
  ];

  function applyTheme(id: string) {
    const preset = DECK_THEMES.find((t) => t.id === id);
    if (!preset) return;
    deck.theme = structuredClone(preset);
    onchange();
  }
  // A company's PowerPoint template: its colors and typefaces become the theme.
  let pptxError = $state('');
  async function matchPowerPoint() {
    pptxError = '';
    const file = await chooseFile('.pptx,.potx,application/vnd.openxmlformats-officedocument.presentationml.presentation');
    if (!file) return;
    try {
      const content = readPptx(new Uint8Array(await file.arrayBuffer()), { pictures: false });
      deck.theme = pptxTheme(deck.theme, content);
      onchange();
    } catch (err) {
      pptxError = err instanceof Error ? err.message : String(err);
    }
  }
  const mapLayout = $derived(deckMapLayout(deck));
  const flying = $derived(deck.slides.filter((s, i) => i > 0 && s.transition === 'fly').length);
  function setMapLayout(id: string) {
    const found = DECK_MAP_LAYOUTS.find((l) => l.id === id);
    if (!found) return;
    if (found.id === 'topics') delete deck.map;
    else deck.map = { layout: found.id };
    onchange();
  }
  // Every slide arrives by flying across the map: the whole talk as one journey.
  function flyEverywhere(on: boolean) {
    deck.slides.forEach((s, i) => {
      if (i === 0) return;
      if (on) s.transition = 'fly';
      else if (s.transition === 'fly') delete s.transition;
    });
    onchange();
  }
  function setColor(key: keyof PresentationDeck['theme'], value: string) {
    (deck.theme as unknown as Record<string, unknown>)[key] = value;
    onchange();
  }
</script>

<div class="dk-section">
  <h3>Theme</h3>
  <div class="themes">
    {#each DECK_THEMES as t (t.id)}
      <button class="theme" class:active={deck.theme.id === t.id} onclick={() => applyTheme(t.id)} title={t.name}
        style="background:{t.background === 'transparent' ? 'repeating-conic-gradient(#222 0 25%, #2c2c2c 0 50%) 0 0 / 12px 12px' : t.background}">
        <i style="background:{t.accent}"></i><i style="background:{t.accent2}"></i>
        <span style="color:{t.background === 'transparent' ? '#fff' : t.ink}">{t.name}</span>
      </button>
    {/each}
  </div>
</div>

<div class="dk-section">
  <h3>Brand colors</h3>
  {#each COLORS as [key, label]}
    <label class="dk-field"><span>{label}</span>
      {#if key === 'background' && deck.theme.background === 'transparent'}
        <button class="dk-link" onclick={() => setColor('background', '#000000')}>See-through · make solid</button>
      {:else}
        <span class="color">
          <input type="color" value={String(deck.theme[key])} oninput={(e) => setColor(key, (e.target as HTMLInputElement).value)} />
          <input class="hex" value={String(deck.theme[key])} onchange={(e) => { const v = (e.target as HTMLInputElement).value.trim(); if (/^#[0-9a-f]{6}$/i.test(v)) setColor(key, v); }} />
        </span>
      {/if}
    </label>
  {/each}
  {#if deck.theme.background !== 'transparent'}
    <button class="dk-link" onclick={() => setColor('background', 'transparent')}>Make slides see-through</button>
  {/if}
</div>

<div class="dk-section">
  <button class="dk-btn" onclick={matchPowerPoint} title="Its colors and typefaces become this presentation's">Match a PowerPoint…</button>
  {#if pptxError}<p class="dk-error">{pptxError}</p>{/if}
</div>

<div class="dk-section">
  <h3>Typefaces</h3>
  <label class="dk-field"><span>Headings</span>
    <select bind:value={deck.theme.displayFont} onchange={onchange}>{#each DECK_FONTS as f}<option value={f.id}>{f.name}</option>{/each}</select>
  </label>
  <label class="dk-field"><span>Text</span>
    <select bind:value={deck.theme.bodyFont} onchange={onchange}>{#each DECK_FONTS as f}<option value={f.id}>{f.name}</option>{/each}</select>
  </label>
</div>

<div class="dk-section">
  <h3>Background for every slide</h3>
  <DeckBackdropPicker
    backdrop={deck.theme.backdrop}
    theme={deck.theme}
    deckName={deck.name}
    {previewError}
    onchange={(b) => { deck.theme.backdrop = b; onchange(); }}
  />
</div>

<div class="dk-section">
  <h3>Footer</h3>
  <label class="dk-stack"><span>Words along the bottom</span>
    <input value={deck.footer?.text ?? ''} maxlength="160" placeholder="Acme · Q3 review" oninput={(e) => setFooter({ text: (e.target as HTMLInputElement).value })} />
  </label>
  <label class="dk-check"><input type="checkbox" checked={!!deck.footer?.numbers} onchange={(e) => setFooter({ numbers: (e.target as HTMLInputElement).checked })} /> Slide numbers</label>
  {#if deck.footer}
    <label class="dk-check"><input type="checkbox" checked={deck.footer.skipTitles} onchange={(e) => setFooter({ skipTitles: (e.target as HTMLInputElement).checked })} /> Not on title and section slides</label>
  {/if}
</div>

<div class="dk-section">
  <h3>Map</h3>
  <p class="dk-muted">Every slide has a place on one big canvas. Slides set to Fly arrive by flying across it, and in the show O pulls back to see the whole talk.</p>
  <label class="dk-field"><span>Layout</span>
    <select value={mapLayout} onchange={(e) => setMapLayout((e.target as HTMLSelectElement).value)}>
      {#each DECK_MAP_LAYOUTS as l (l.id)}<option value={l.id}>{l.name}</option>{/each}
    </select>
  </label>
  <p class="dk-muted">{DECK_MAP_LAYOUTS.find((l) => l.id === mapLayout)?.hint}</p>
  {#if flying < deck.slides.length - 1}
    <button class="dk-btn" onclick={() => flyEverywhere(true)}>Fly between every slide</button>
  {:else}
    <button class="dk-btn" onclick={() => flyEverywhere(false)}>Go back to fades</button>
  {/if}
</div>

<style>
  .themes { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
  .theme { position: relative; height: 52px; padding: 6px 8px; text-align: left; font: inherit; border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); border-radius: var(--ga-r-hard, 5px); cursor: pointer; overflow: hidden; }
  .theme.active { border-color: var(--ga-icon, #5278ff); box-shadow: 0 0 0 1px var(--ga-icon, #5278ff); }
  .theme i { display: inline-block; width: 10px; height: 10px; margin-right: 3px; border-radius: 50%; }
  .theme span { position: absolute; left: 8px; bottom: 6px; font-size: 11.5px; font-weight: 600; }
  .color { display: flex; align-items: center; gap: 6px; }
  .dk-field .hex { width: 84px !important; font-family: var(--ga-font-mono, 'Geist Mono', monospace); font-size: 11.5px; }
</style>
