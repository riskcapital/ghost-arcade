<script lang="ts">
  /**
   * Stage Presenter: "New presentation", four plain questions. What it's
   * for, the room, the brand (drop in a logo: its colors become the theme),
   * and what to say (paste an outline, let AI write it, or start from the
   * sample slides). Every answer shows in the preview straight away.
   */
  import { settings } from '../../stores/settings';
  import { DECK_TEMPLATES } from '../../presenter/deckTemplates';
  import { STAGE_SHAPES } from '../../presenter/deckStage';
  import { imagePixels, paletteFromPixels } from '../../presenter/deckBrand';
  import { choosePictureFile, pictureFileToDataUrl } from '../../presenter/deckImages';
  import { slideThumbPage } from '../../presenter/deckThumbs';
  import { deckFromTemplate } from '../../presenter/deckTemplates';
  import { writeDeckWithAi } from '../../presenter/deckAi';
  import { templateMode, wizardBase, wizardBrief, wizardDeck, type WizardAnswers } from '../../presenter/deckWizard';
  import { paletteFromSvg } from '../../presenter/deckBrand';
  import { isSvg } from '../../presenter/deckImages';
  import type { PresentationDeck } from '../../presenter/deckTypes';
  import StagePicture from './StagePicture.svelte';

  interface Props {
    onfinish: (deck: PresentationDeck) => void;
    /** The full template gallery instead. */
    ontemplates: () => void;
    onclose: () => void;
  }
  let { onfinish, ontemplates, onclose }: Props = $props();

  const STEPS = ['What it’s for', 'The room', 'Your brand', 'What you’ll say'];
  let step = $state(0);
  let a = $state<WizardAnswers>({
    name: '', templateId: 'keynote', shape: 'single', logo: null, colors: [], mode: 'dark',
    logoOnSlides: true, content: 'outline', outline: '', walkIn: false,
  });
  let found = $state<string[]>([]);
  // Dark or light follows the template picked, until it is chosen by hand.
  let modeChosen = false;
  $effect(() => {
    const id = a.templateId;
    if (!modeChosen) a.mode = templateMode(id);
  });
  function chooseMode(mode: 'dark' | 'light') {
    modeChosen = true;
    a.mode = mode;
  }
  let busy = $state(false);
  let error = $state('');

  const purposeThumbs = DECK_TEMPLATES.map((t) => ({ t, page: slideThumbPage(deckFromTemplate(t), 0) }));
  const template = $derived(DECK_TEMPLATES.find((t) => t.id === a.templateId) ?? DECK_TEMPLATES[0]);

  // The preview: the opening slide as the answers make it.
  const preview = $derived.by(() => {
    const answers = $state.snapshot(a) as WizardAnswers;
    const deck = wizardDeck({ ...answers, content: answers.content === 'ai' ? 'sample' : answers.content });
    const index = Math.max(0, deck.slides.findIndex((s) => s.layout === 'title'));
    return { page: slideThumbPage(deck, index), aspect: `${deck.aspect.width} / ${deck.aspect.height}`, count: deck.slides.length };
  });

  const provider = $derived($settings.ai.shaderProvider);
  const apiKey = $derived(provider === 'claude' ? $settings.ai.claudeApiKey : $settings.ai.geminiApiKey);
  const model = $derived(provider === 'claude' ? $settings.ai.claudeModel : $settings.ai.geminiModel);

  async function addLogo() {
    const file = await choosePictureFile();
    if (!file) return;
    error = '';
    try {
      const src = await pictureFileToDataUrl(file, 800);
      a.logo = src;
      // A vector logo says its colors exactly; a picture's are found in its pixels.
      const exact = isSvg(file) ? paletteFromSvg(await file.text()) : [];
      const px = exact.length ? null : await imagePixels(src);
      found = exact.length ? exact : px ? paletteFromPixels(px) : [];
      a.colors = found.slice(0, 2);
      if (!found.length) error = 'No colors found in that picture. Pick the theme’s own, or try another file.';
    } catch {
      error = 'That picture could not be read.';
    }
  }
  function useColor(c: string) {
    // The one clicked becomes the main color; the next one found goes second.
    a.colors = [c, ...found.filter((x) => x !== c)].slice(0, 2);
  }

  async function create() {
    error = '';
    if (a.content !== 'ai') { onfinish(wizardDeck($state.snapshot(a) as WizardAnswers)); return; }
    if (!apiKey) { error = 'Add an API key for the AI provider in Settings → AI, or paste an outline instead.'; return; }
    busy = true;
    const answers = $state.snapshot(a) as WizardAnswers;
    const result = await writeDeckWithAi(wizardBrief(answers, template.name), wizardBase(answers), { provider, apiKey, model });
    busy = false;
    if (!result.ok) { error = result.error; return; }
    onfinish(wizardDeck(answers, result.deck));
  }

  const canNext = $derived(step < 3);
</script>

<div class="wz" role="dialog" aria-label="New presentation">
  <header class="wz-head">
    <div>
      <h2>New presentation</h2>
      <ol class="wz-steps">
        {#each STEPS as s, i}
          <li class:on={i === step} class:done={i < step}><button onclick={() => (step = i)}>{i + 1}. {s}</button></li>
        {/each}
      </ol>
    </div>
    <div class="wz-head-actions">
      <button class="dk-btn" onclick={ontemplates}>All templates</button>
      <button class="dk-btn" onclick={onclose}>Start blank</button>
    </div>
  </header>

  <div class="wz-body">
    <section class="wz-main">
      {#if step === 0}
        <label class="wz-name">
          <span>Name</span>
          <input type="text" bind:value={a.name} placeholder={template.name} />
        </label>
        <div class="wz-grid">
          {#each purposeThumbs as { t, page } (t.id)}
            <button class="wz-card" class:on={a.templateId === t.id} onclick={() => (a.templateId = t.id)} aria-pressed={a.templateId === t.id}>
              <span class="wz-frame"><iframe title="" sandbox="allow-scripts" srcdoc={page} tabindex="-1"></iframe></span>
              <span class="wz-card-name">{t.name}</span>
              <span class="wz-card-hint">{t.description}</span>
            </button>
          {/each}
        </div>
      {:else if step === 1}
        <p class="dk-muted">Where will people see it? You can connect the actual screens later, with Stage in the toolbar.</p>
        <div class="wz-grid">
          {#each STAGE_SHAPES as s (s.id)}
            <button class="wz-card pad" class:on={a.shape === s.id} onclick={() => (a.shape = s.id)} aria-pressed={a.shape === s.id}>
              <StagePicture width={s.width} height={s.height} screens={s.screens} speakerMonitor={s.speakerMonitor} />
              <span class="wz-card-name">{s.name}</span>
              <span class="wz-card-hint">{s.hint}</span>
            </button>
          {/each}
        </div>
      {:else if step === 2}
        <div class="wz-brand">
          <div class="wz-logo">
            {#if a.logo}<img src={a.logo} alt="Your logo" />{:else}<span class="dk-muted">No logo yet</span>{/if}
          </div>
          <div class="wz-brand-side">
            <button class="dk-btn primary" onclick={addLogo}>{a.logo ? 'Choose another logo' : 'Add your logo'}</button>
            <p class="dk-muted">Its colors become the presentation’s. Click a color to make it the main one.</p>
            {#if found.length}
              <div class="wz-swatches">
                {#each found as c (c)}
                  <button class="wz-swatch" class:on={a.colors[0] === c} style="background:{c}" title={c} aria-label="Use {c} as the main color" onclick={() => useColor(c)}></button>
                {/each}
              </div>
            {/if}
            <div class="wz-row">
              <span>Look</span>
              <button class="dk-btn" class:on={a.mode === 'dark'} onclick={() => chooseMode('dark')}>Dark</button>
              <button class="dk-btn" class:on={a.mode === 'light'} onclick={() => chooseMode('light')}>Light</button>
            </div>
            {#if a.logo}
              <label class="dk-check"><input type="checkbox" bind:checked={a.logoOnSlides} /> Put the logo on the opening and closing slides</label>
              <button class="dk-btn" onclick={() => { a.logo = null; a.colors = []; found = []; }}>Use the template’s colors instead</button>
            {/if}
          </div>
        </div>
      {:else}
        <div class="wz-choices" role="radiogroup" aria-label="What you’ll say">
          <button class="wz-choice" class:on={a.content === 'outline'} role="radio" aria-checked={a.content === 'outline'} onclick={() => (a.content = 'outline')}>
            <span class="wz-card-name">Paste an outline</span>
            <span class="wz-card-hint">Headings and points, as you’d write them. Each part becomes the right kind of slide.</span>
          </button>
          <button class="wz-choice" class:on={a.content === 'ai'} role="radio" aria-checked={a.content === 'ai'} onclick={() => (a.content = 'ai')}>
            <span class="wz-card-name">Let AI write it</span>
            <span class="wz-card-hint">Say what it’s about, or paste notes; AI drafts the slides and what to say.</span>
          </button>
          <button class="wz-choice" class:on={a.content === 'sample'} role="radio" aria-checked={a.content === 'sample'} onclick={() => (a.content = 'sample')}>
            <span class="wz-card-name">Start from the sample</span>
            <span class="wz-card-hint">The template’s own slides, ready to change.</span>
          </button>
        </div>
        {#if a.content !== 'sample'}
          <textarea rows="11" bind:value={a.outline} disabled={busy}
            placeholder={a.content === 'ai'
              ? 'What is it about, who is it for, what should they remember? Paste notes or a document summary.'
              : 'Q4 results\n- For the board, January 2027\nRevenue\n- $14.2M revenue this year, +28% on last year\nBy the numbers\n- 42 new customers\n- 87% renewals\n- 3x pipeline\nWhat we learned\n- Customers want it faster\n- Support load halved'}></textarea>
          {#if a.content === 'ai'}<p class="dk-muted">Uses {provider === 'claude' ? 'Claude' : 'Gemini'} with your key from Settings → AI.</p>{/if}
        {/if}
        <label class="dk-check"><input type="checkbox" bind:checked={a.walkIn} /> Start with a walk-in slide, on screen while people arrive</label>
      {/if}
      {#if error}<p class="dk-error">{error}</p>{/if}
    </section>

    <aside class="wz-preview">
      <span class="dk-muted">Preview</span>
      <div class="wz-pframe" style="aspect-ratio:{preview.aspect}">
        {#key preview.page}<iframe title="Preview" sandbox="allow-scripts" srcdoc={preview.page} tabindex="-1"></iframe>{/key}
      </div>
      <span class="dk-muted">{a.content === 'ai' ? 'AI writes the slides when you create it.' : `${preview.count} slides`}</span>
    </aside>
  </div>

  <footer class="wz-foot">
    {#if step > 0}<button class="dk-btn" onclick={() => (step -= 1)} disabled={busy}>Back</button>{/if}
    <span class="wz-gap"></span>
    {#if canNext}
      <button class="dk-btn primary" onclick={() => (step += 1)}>Next</button>
    {:else}
      <button class="dk-btn primary" onclick={create} disabled={busy}>{busy ? 'Writing…' : 'Create presentation'}</button>
    {/if}
  </footer>
</div>

<style>
  .wz { position: absolute; inset: 0; z-index: 6; display: flex; flex-direction: column; background: var(--ga-faceplate-bg, var(--ga-panel, #100f0d)); }
  .wz-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; padding: 16px 20px 12px; border-bottom: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07)); }
  h2 { margin: 0 0 8px; font-size: var(--ga-text-heading); font-weight: var(--ga-weight-title); color: var(--ga-ink-0, #f2ede4); }
  .wz-steps { display: flex; gap: 18px; margin: 0; padding: 0; list-style: none; }
  .wz-steps button { padding: 0 0 4px; font: inherit; color: var(--ga-ink-2, #89857e); background: none; border: none; border-bottom: 2px solid transparent; cursor: pointer; }
  .wz-steps li.done button { color: var(--ga-ink-1, #ada9a2); }
  .wz-steps li.on button { color: var(--ga-ink-0, #f2ede4); border-bottom-color: var(--ga-icon, #5278ff); }
  .wz-head-actions { display: flex; gap: 8px; }
  .wz-body { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr) 380px; }
  .wz-main { min-height: 0; overflow-y: auto; padding: 18px 20px; }
  .wz-preview { display: flex; flex-direction: column; gap: 8px; padding: 18px 20px; border-left: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07)); }
  .wz-pframe { position: relative; width: 100%; overflow: hidden; background: #000; border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); border-radius: var(--ga-r-hard, 5px); }
  .wz-pframe iframe, .wz-frame iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; pointer-events: none; }
  .wz-name { display: flex; align-items: center; gap: 12px; margin: 0 0 16px; }
  .wz-name span { color: var(--ga-ink-2, #89857e); }
  .wz-name input { width: 360px; font-size: 15px !important; padding: 7px 10px !important; }
  .wz-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 14px; }
  .wz-card { display: flex; flex-direction: column; gap: 4px; padding: 0; text-align: left; font: inherit; color: inherit; background: transparent; border: none; cursor: pointer; }
  .wz-card.pad { padding: 12px; background: var(--ga-well, #0b0a09); border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); border-radius: 6px; }
  .wz-card.pad.on { border-color: var(--ga-icon, #5278ff); }
  .wz-frame { position: relative; display: block; width: 100%; aspect-ratio: 16 / 9; overflow: hidden; background: #000; border: 2px solid transparent; border-radius: 5px; outline: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); }
  .wz-card.on .wz-frame { border-color: var(--ga-icon, #5278ff); outline-color: transparent; }
  .wz-card-name { margin-top: 4px; color: var(--ga-ink-0, #f2ede4); font-weight: var(--ga-weight-title); }
  .wz-card-hint { color: var(--ga-ink-2, #89857e); font-size: var(--ga-text-small, 0.92em); line-height: 1.35; }
  .wz-brand { display: grid; grid-template-columns: 260px 1fr; gap: 24px; align-items: start; }
  .wz-logo { display: grid; place-items: center; height: 180px; padding: 16px; background: repeating-conic-gradient(#1b1b1b 0 25%, #222 0 50%) 0 0 / 16px 16px; border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); border-radius: 6px; }
  .wz-logo img { max-width: 100%; max-height: 100%; object-fit: contain; }
  .wz-brand-side { display: flex; flex-direction: column; align-items: flex-start; gap: 12px; }
  .wz-brand-side p { margin: 0; }
  .wz-swatches { display: flex; gap: 8px; }
  .wz-swatch { width: 34px; height: 34px; padding: 0; border: 2px solid transparent; border-radius: 6px; outline: 1px solid var(--ga-line-3, rgba(245, 236, 222, 0.22)); cursor: pointer; }
  .wz-swatch.on { border-color: #fff; outline-color: var(--ga-icon, #5278ff); }
  .wz-row { display: flex; align-items: center; gap: 8px; }
  .wz-row > span { min-width: 44px; color: var(--ga-ink-2, #89857e); }
  .wz-choices { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin-bottom: 14px; }
  .wz-choice { display: flex; flex-direction: column; gap: 4px; padding: 12px 14px; text-align: left; font: inherit; color: inherit; background: var(--ga-well, #0b0a09); border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); border-radius: 6px; cursor: pointer; }
  .wz-choice.on { border-color: var(--ga-icon, #5278ff); }
  .wz-main textarea { margin-bottom: 8px; }
  .wz-foot { display: flex; align-items: center; gap: 10px; padding: 12px 20px; border-top: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07)); }
  .wz-gap { flex: 1; }
</style>
