<script lang="ts">
  /**
   * Stage Presenter: the deck editor. Slides on the left, the slide as it
   * plays in the middle (the same page the layer runs), and on the right the
   * selected element, or the slide, the deck's design and its data. Every
   * change is saved to the layer a moment after the last edit.
   */
  import { onDestroy } from 'svelte';
  import './deckUi.css';
  import { project } from '../../stores/layers';
  import { settings } from '../../stores/settings';
  import { deckEditorLayerId, deckEditorStartWithTemplates, deckOfLayer, deckStepOfLayer, presentingLayerId, setDeckStep, setLayerDeck } from '../../presenter/deckLayer';
  import { DECK_LAYOUTS, PLACEHOLDER_IMAGE, createSlide, duplicateSlide, layoutElements, sampleChart } from '../../presenter/deckLayouts';
  import { buildDeckPage } from '../../presenter/deckPage';
  import { slideBuildCount, splitLines } from '../../presenter/deckSteps';
  import { writeDeckWithAi } from '../../presenter/deckAi';
  import { deckFromTemplate, type DeckTemplate } from '../../presenter/deckTemplates';
  import { choosePictureFile, pictureFileToDataUrl } from '../../presenter/deckImages';
  import { loadDeckFonts } from '../../presenter/deckFonts';
  import { newDeckId, type DeckElement, type DeckLayoutId, type DeckSlide, type PresentationDeck } from '../../presenter/deckTypes';
  import DeckBackdropPicker from './DeckBackdropPicker.svelte';
  import DeckDesignPanel from './DeckDesignPanel.svelte';
  import DeckDataPanel from './DeckDataPanel.svelte';
  import DeckElementInspector from './DeckElementInspector.svelte';
  import DeckTemplateGallery from './DeckTemplateGallery.svelte';

  const ASPECTS = [
    { label: '16:9', width: 1920, height: 1080 },
    { label: '16:10', width: 1920, height: 1200 },
    { label: '4:3', width: 1600, height: 1200 },
    { label: '32:9', width: 3840, height: 1080 },
    { label: '1:1', width: 1080, height: 1080 },
    { label: '9:16', width: 1080, height: 1920 },
  ];

  let layerId = $state<string | null>(null);
  let deck = $state<PresentationDeck | null>(null);
  let slideIndex = $state(0);
  let selectedId = $state<string | null>(null);
  let tab = $state<'slide' | 'design' | 'data'>('slide');
  let showLayouts = $state(false);
  let showTemplates = $state(false);
  let frame = $state<HTMLIFrameElement | null>(null);
  let previewError = $state('');
  let fontsReady = $state(false);
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let playTimer: ReturnType<typeof setInterval> | null = null;
  let playing = $state(false);
  let edited = false;

  // AI
  let aiOpen = $state(false);
  let aiBrief = $state('');
  let aiBusy = $state(false);
  let aiError = $state('');
  let aiNotes = $state<string[]>([]);
  const aiProvider = $derived($settings.ai.shaderProvider);
  const aiKey = $derived(aiProvider === 'claude' ? $settings.ai.claudeApiKey : $settings.ai.geminiApiKey);
  const aiModel = $derived(aiProvider === 'claude' ? $settings.ai.claudeModel : $settings.ai.geminiModel);

  void loadDeckFonts().then(() => { fontsReady = true; });

  const stopEditor = deckEditorLayerId.subscribe((id) => {
    flushSave();
    stopPlay();
    layerId = id;
    const layer = id ? $project.layers.find((l) => l.id === id) : null;
    const found = deckOfLayer(layer);
    deck = found ? structuredClone(found) : null;
    slideIndex = found ? deckStepOfLayer(layer).slide : 0;
    selectedId = null;
    aiOpen = false;
    aiError = '';
    aiNotes = [];
    previewError = '';
    edited = false;
    showTemplates = false;
    if (found) {
      let start = false;
      deckEditorStartWithTemplates.subscribe((v) => (start = v))();
      if (start) { showTemplates = true; deckEditorStartWithTemplates.set(false); }
    }
  });
  onDestroy(() => {
    flushSave();
    stopPlay();
    stopEditor();
  });

  const slide = $derived(deck ? deck.slides[Math.min(slideIndex, deck.slides.length - 1)] ?? null : null);
  const selectedIndex = $derived(slide && selectedId ? slide.elements.findIndex((e) => e.id === selectedId) : -1);
  // Rebuilt when the fonts arrive too, so the preview uses them.
  const page = $derived(deck ? (void fontsReady, buildDeckPage($state.snapshot(deck) as PresentationDeck)) : '');

  // ── Preview ───────────────────────────────────────────────────────────
  function post(msg: Record<string, unknown>) {
    frame?.contentWindow?.postMessage({ ghostDeck: msg }, '*');
  }
  function showInPreview() {
    post({ slide: slideIndex, build: 999, instant: true, pick: selectedId });
  }
  $effect(() => {
    void slideIndex; void selectedId;
    if (!playing) showInPreview();
  });
  function stopPlay() {
    if (playTimer) clearInterval(playTimer);
    playTimer = null;
    playing = false;
  }
  function playSlide() {
    if (!slide) return;
    stopPlay();
    const last = slideBuildCount(slide);
    let build = 0;
    playing = true;
    post({ slide: slideIndex, build: 0, instant: false, replay: true, pick: null });
    playTimer = setInterval(() => {
      build++;
      if (build > last) { stopPlay(); return; }
      post({ slide: slideIndex, build, instant: false, pick: null });
    }, 1300);
  }

  function onFrameMessage(event: MessageEvent) {
    if (!frame || event.source !== frame.contentWindow) return;
    const data = event.data;
    if (!data || typeof data !== 'object') return;
    if ('ghostDeckPicked' in data && !playing) selectedId = data.ghostDeckPicked ?? null;
    if ('ghostDeckShaderError' in data) {
      const log = String(data.ghostDeckShaderError?.log ?? '');
      previewError = `The background shader did not compile: ${log.slice(0, 400)}`;
    }
  }

  // ── Saving ────────────────────────────────────────────────────────────
  function changed() {
    edited = true;
    previewError = '';
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSave, 350);
  }
  function flushSave() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = null;
    if (layerId && deck) setLayerDeck(layerId, $state.snapshot(deck) as PresentationDeck);
  }
  function close() {
    flushSave();
    deckEditorLayerId.set(null);
  }
  function present() {
    if (!layerId) return;
    flushSave();
    const id = layerId;
    setDeckStep(id, { slide: slideIndex, build: 0 });
    deckEditorLayerId.set(null);
    presentingLayerId.set(id);
  }

  // ── Slides ────────────────────────────────────────────────────────────
  function selectSlide(i: number) {
    stopPlay();
    slideIndex = i;
    selectedId = null;
  }
  function addSlide(layout: DeckLayoutId) {
    if (!deck) return;
    deck.slides.splice(slideIndex + 1, 0, createSlide(layout));
    selectSlide(slideIndex + 1);
    showLayouts = false;
    changed();
  }
  function duplicate() {
    if (!deck || !slide) return;
    deck.slides.splice(slideIndex + 1, 0, duplicateSlide($state.snapshot(slide) as DeckSlide));
    selectSlide(slideIndex + 1);
    changed();
  }
  function removeSlide() {
    if (!deck || deck.slides.length <= 1) return;
    deck.slides.splice(slideIndex, 1);
    selectSlide(Math.max(0, slideIndex - 1));
    changed();
  }
  function moveSlide(by: -1 | 1) {
    if (!deck) return;
    const to = slideIndex + by;
    if (to < 0 || to >= deck.slides.length) return;
    const [moved] = deck.slides.splice(slideIndex, 1);
    deck.slides.splice(to, 0, moved);
    slideIndex = to;
    changed();
  }
  function changeLayout(layout: DeckLayoutId) {
    if (!slide || slide.layout === layout) return;
    const hasContent = slide.elements.some((e) => (e.kind === 'text' ? e.text.trim() : true));
    if (hasContent && !confirm('Change the layout? The slide\'s content is replaced with the new layout\'s.')) return;
    slide.layout = layout;
    slide.elements = layoutElements(layout);
    selectedId = null;
    changed();
  }
  function pickTemplate(t: DeckTemplate) {
    if (!deck) return;
    if (edited && !confirm('Start from this template? The slides you have now are replaced. Undo brings them back.')) return;
    const next = deckFromTemplate(t, deck.aspect);
    if (deck.dataSources) next.dataSources = deck.dataSources;
    deck = next;
    selectSlide(0);
    showTemplates = false;
    changed();
  }

  // ── Elements ──────────────────────────────────────────────────────────
  async function addElement(kind: 'text' | 'kpi' | 'image' | 'chart') {
    if (!slide) return;
    let el: DeckElement;
    if (kind === 'text') el = { id: newDeckId('el'), kind: 'text', role: 'body', text: 'Text', align: 'left', rect: { x: 0.3, y: 0.4, w: 0.4, h: 0.2 }, build: 0, entrance: 'rise' };
    else if (kind === 'kpi') el = { id: newDeckId('el'), kind: 'kpi', value: 100, decimals: 0, prefix: '', suffix: '', label: 'Label', delta: '', countUp: true, align: 'left', rect: { x: 0.3, y: 0.3, w: 0.4, h: 0.4 }, build: 0, entrance: 'zoom' };
    else if (kind === 'chart') el = sampleChart({ x: 0.1, y: 0.25, w: 0.8, h: 0.62 });
    else {
      const file = await choosePictureFile();
      let src = PLACEHOLDER_IMAGE;
      if (file) { try { src = await pictureFileToDataUrl(file); } catch { /* keep the stand-in */ } }
      el = { id: newDeckId('el'), kind: 'image', src, fit: 'cover', radius: 1.2, motion: 'push-in', shade: 0, rect: { x: 0.25, y: 0.2, w: 0.5, h: 0.6 }, build: 0, entrance: 'zoom', duration: 1 };
    }
    slide.elements.push(el);
    selectedId = el.id;
    changed();
  }
  function removeElement() {
    if (!slide || !selectedId) return;
    slide.elements = slide.elements.filter((e) => e.id !== selectedId);
    selectedId = null;
    changed();
  }

  function setAspect(label: string) {
    const a = ASPECTS.find((x) => x.label === label);
    if (!deck || !a) return;
    deck.aspect = { width: a.width, height: a.height };
    changed();
  }
  const aspectLabel = $derived(deck ? (ASPECTS.find((a) => a.width === deck!.aspect.width && a.height === deck!.aspect.height)?.label ?? '') : '');

  function slideTitle(s: DeckSlide): string {
    const text = s.elements.find((e) => e.kind === 'text' && (e.role === 'title' || e.role === 'quote'))
      ?? s.elements.find((e) => e.kind === 'text');
    if (text?.kind === 'text') return splitLines(text.text)[0] ?? '';
    const kpi = s.elements.find((e) => e.kind === 'kpi');
    return kpi?.kind === 'kpi' ? `${kpi.prefix}${kpi.value}${kpi.suffix}` : '';
  }

  async function runAi() {
    if (!deck || aiBusy) return;
    aiError = '';
    aiNotes = [];
    if (!aiKey) { aiError = 'Add an API key for the AI provider in Settings → AI.'; return; }
    aiBusy = true;
    const result = await writeDeckWithAi(aiBrief, $state.snapshot(deck) as PresentationDeck, { provider: aiProvider, apiKey: aiKey, model: aiModel });
    aiBusy = false;
    if (!result.ok) { aiError = result.error; return; }
    deck = result.deck;
    slideIndex = Math.min(slideIndex, deck.slides.length - 1);
    selectedId = null;
    aiNotes = result.problems.slice(0, 6);
    aiBrief = '';
    changed();
  }

  function onKey(event: KeyboardEvent) {
    if (!deck) return;
    if (event.key === 'Escape') {
      event.stopPropagation();
      if (showLayouts) showLayouts = false;
      else if (showTemplates) showTemplates = false;
      else if (aiOpen) aiOpen = false;
      else if (selectedId) selectedId = null;
      else close();
    }
  }
</script>

<svelte:window onmessage={onFrameMessage} onkeydown={onKey} />

{#if deck && slide}
  <div class="de-backdrop" role="presentation">
    <div class="de-shell dk" data-help-disabled role="dialog" aria-modal="true" aria-label="Presentation editor">
      <header class="de-head">
        <input class="de-name project-name" translate="no" aria-label="Presentation name" bind:value={deck.name} oninput={changed} />
        <button class="dk-btn" onclick={() => (showTemplates = true)}>Templates</button>
        <label class="dk-field inline">
          <span>Shape</span>
          <select value={aspectLabel} onchange={(e) => setAspect((e.target as HTMLSelectElement).value)}>
            {#if !aspectLabel}<option value="">{deck.aspect.width}×{deck.aspect.height}</option>{/if}
            {#each ASPECTS as a}<option value={a.label}>{a.label}</option>{/each}
          </select>
        </label>
        <span class="de-grow"></span>
        <button class="dk-btn" class:on={aiOpen} onclick={() => (aiOpen = !aiOpen)}>Write with AI</button>
        <button class="dk-btn primary" onclick={present}>Present</button>
        <button class="de-close" aria-label="Close" title="Close" onclick={close}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </header>

      {#if aiOpen}
        <div class="de-ai">
          <textarea rows="2" bind:value={aiBrief} disabled={aiBusy}
            placeholder="Describe the deck, or what to change: “Ten slides on our Q4 results for the board, big numbers, a calm blue background that fits our brand.”"
            onkeydown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) runAi(); }}></textarea>
          <div class="de-ai-row">
            <span class="dk-muted">Uses {aiProvider === 'claude' ? 'Claude' : 'Gemini'} with your key from Settings → AI. The whole deck is rewritten; Undo brings the last one back. AI apps that connect to the MCP server can build decks too.</span>
            <button class="dk-btn primary" disabled={aiBusy || !aiBrief.trim()} onclick={runAi}>{aiBusy ? 'Writing…' : 'Write'}</button>
          </div>
          {#if aiError}<p class="dk-error">{aiError}</p>{/if}
          {#if aiNotes.length}<p class="dk-muted">Fixed in the reply: {aiNotes.join('; ')}</p>{/if}
        </div>
      {/if}

      <div class="de-body">
        <aside class="de-slides" aria-label="Slides">
          <ol>
            {#each deck.slides as s, i (s.id)}
              <li>
                <button class="de-slide" class:active={i === slideIndex} onclick={() => selectSlide(i)}>
                  <span class="de-slide-n">{i + 1}</span>
                  <span class="de-slide-t item-name" translate="no">{slideTitle(s) || DECK_LAYOUTS.find((l) => l.id === s.layout)?.name}</span>
                  {#if slideBuildCount(s) === 1}<span class="de-slide-b">1 click</span>{:else if slideBuildCount(s) > 1}<span class="de-slide-b">{slideBuildCount(s)} clicks</span>{/if}
                </button>
              </li>
            {/each}
          </ol>
          <div class="de-slide-actions">
            <button class="dk-btn" onclick={() => (showLayouts = !showLayouts)}>Add slide</button>
            <button class="dk-icon" title="Duplicate slide" aria-label="Duplicate slide" onclick={duplicate}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="8" y="8" width="12" height="12" rx="1" /><path d="M4 16V4h12" /></svg>
            </button>
            <button class="dk-icon" title="Move up" aria-label="Move up" disabled={slideIndex === 0} onclick={() => moveSlide(-1)}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 15l6-6 6 6" /></svg>
            </button>
            <button class="dk-icon" title="Move down" aria-label="Move down" disabled={slideIndex >= deck.slides.length - 1} onclick={() => moveSlide(1)}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 9l6 6 6-6" /></svg>
            </button>
            <button class="dk-icon" title="Delete slide" aria-label="Delete slide" disabled={deck.slides.length <= 1} onclick={removeSlide}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></svg>
            </button>
          </div>
          {#if showLayouts}
            <div class="de-layouts" role="menu">
              {#each DECK_LAYOUTS as l}
                <button role="menuitem" onclick={() => addSlide(l.id)}>{l.name}</button>
              {/each}
            </div>
          {/if}
        </aside>

        <main class="de-center">
          <div class="de-preview" style="aspect-ratio:{deck.aspect.width} / {deck.aspect.height}">
            <iframe bind:this={frame} title="Slide preview" sandbox="allow-scripts" srcdoc={page} onload={showInPreview}></iframe>
          </div>
          <div class="de-tools">
            <button class="dk-btn" onclick={playSlide} disabled={playing}>{playing ? 'Playing…' : 'Play slide'}</button>
            <span class="dk-muted">Click anything in the slide to edit it.</span>
          </div>
          <label class="de-notes">
            <span>Speaker notes</span>
            <textarea rows="3" placeholder="What to say on this slide. Shown to the presenter only." bind:value={slide.notes} oninput={changed}></textarea>
          </label>
        </main>

        <aside class="de-inspector" aria-label="Inspector">
          {#if selectedIndex >= 0}
            <DeckElementInspector
              {deck}
              bind:element={deck.slides[slideIndex].elements[selectedIndex]}
              onchange={changed}
              onremove={removeElement}
              ondeselect={() => (selectedId = null)}
            />
          {:else}
            <div class="dk-tabs" role="tablist">
              <button role="tab" class:active={tab === 'slide'} onclick={() => (tab = 'slide')}>Slide</button>
              <button role="tab" class:active={tab === 'design'} onclick={() => (tab = 'design')}>Design</button>
              <button role="tab" class:active={tab === 'data'} onclick={() => (tab = 'data')}>Data</button>
            </div>
            {#if tab === 'slide'}
              <div class="dk-section">
                <h3>Slide {slideIndex + 1}</h3>
                <label class="dk-field"><span>Layout</span>
                  <select value={slide.layout} onchange={(e) => changeLayout((e.target as HTMLSelectElement).value as DeckLayoutId)}>
                    {#each DECK_LAYOUTS as l}<option value={l.id}>{l.name}</option>{/each}
                  </select>
                </label>
                <label class="dk-field"><span>Fill</span>
                  <select value={slide.background ?? ''} onchange={(e) => { const v = (e.target as HTMLSelectElement).value; if (slide) { if (v) slide.background = v; else delete slide.background; changed(); } }}>
                    <option value="">Theme</option>
                    <option value="transparent">See-through</option>
                    <option value="#000000">Black</option>
                    <option value="#ffffff">White</option>
                  </select>
                </label>
                <p class="dk-muted">See-through shows the layers below the slide: shaders, video, the stage.</p>
              </div>
              <div class="dk-section">
                <h3>Add to the slide</h3>
                <div class="dk-grid2">
                  <button class="dk-btn" onclick={() => addElement('text')}>Text</button>
                  <button class="dk-btn" onclick={() => addElement('kpi')}>Number</button>
                  <button class="dk-btn" onclick={() => addElement('image')}>Picture…</button>
                  <button class="dk-btn" onclick={() => addElement('chart')}>Chart</button>
                </div>
              </div>
              <div class="dk-section">
                <h3>Background</h3>
                <DeckBackdropPicker
                  backdrop={slide.backdrop}
                  theme={deck.theme}
                  deckName={deck.name}
                  allowInherit
                  {previewError}
                  onchange={(b) => { if (slide) { if (b) slide.backdrop = b; else delete slide.backdrop; changed(); } }}
                />
              </div>
            {:else if tab === 'design'}
              <DeckDesignPanel bind:deck {previewError} onchange={changed} />
            {:else}
              <DeckDataPanel bind:deck bind:slide={deck.slides[slideIndex]} onchange={changed} onselect={(id) => (selectedId = id)} />
            {/if}
          {/if}
        </aside>
      </div>

      {#if showTemplates}
        <DeckTemplateGallery aspect={deck.aspect} onpick={pickTemplate} onclose={() => (showTemplates = false)} />
      {/if}
    </div>
  </div>
{/if}

<style>
  .de-backdrop {
    position: fixed;
    inset: 0;
    z-index: 200000;
    display: flex;
    padding: 20px;
    background: color-mix(in srgb, var(--ga-void, #0a0908) 80%, transparent);
    -webkit-app-region: no-drag;
  }
  .de-shell {
    position: relative;
    flex: 1;
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: var(--ga-faceplate-bg, var(--ga-panel, #100f0d));
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    box-shadow: 0 24px 80px rgba(0, 0, 0, 0.58);
    overflow: hidden;
  }
  .de-head { display: flex; align-items: center; gap: 10px; padding: 10px 14px; border-bottom: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07)); }
  .de-head .inline { margin: 0; }
  .de-name {
    min-width: 200px;
    font-size: var(--ga-text-heading) !important;
    font-weight: var(--ga-weight-title);
    background: transparent !important;
    border-color: transparent !important;
  }
  .de-name:hover, .de-name:focus { border-color: var(--ga-line-2, rgba(245, 236, 222, 0.13)) !important; outline: none; }
  .de-grow { flex: 1; }
  .de-close { width: 28px; height: 28px; display: inline-grid; place-items: center; padding: 0; color: var(--ga-ink-1, #ada9a2); background: transparent; border: 1px solid transparent; border-radius: var(--ga-r-hard, 5px); cursor: pointer; }
  .de-close:hover { color: var(--ga-ink-0, #f2ede4); background: var(--ga-raise, #26221c); }
  .de-ai { padding: 10px 14px; border-bottom: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07)); }
  .de-ai-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 8px; }

  .de-body { flex: 1; display: grid; grid-template-columns: 210px 1fr 300px; min-height: 0; }
  .de-slides { position: relative; display: flex; flex-direction: column; min-height: 0; border-right: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07)); }
  .de-slides ol { list-style: none; margin: 0; padding: 8px; overflow-y: auto; flex: 1; }
  .de-slide {
    width: 100%;
    display: grid;
    grid-template-columns: 22px 1fr;
    gap: 2px 8px;
    align-items: baseline;
    text-align: left;
    padding: 8px;
    margin: 0 0 4px;
    font: inherit;
    color: var(--ga-ink-1, #ada9a2);
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--ga-r-hard, 5px);
    cursor: pointer;
  }
  .de-slide:hover { background: var(--ga-raise, #1b1915); }
  .de-slide.active { color: var(--ga-ink-0, #f2ede4); background: var(--ga-raise, #1b1915); border-color: var(--ga-line-3, rgba(245, 236, 222, 0.22)); }
  .de-slide-n { color: var(--ga-ink-2, #89857e); font-variant-numeric: tabular-nums; }
  .de-slide-t { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .de-slide-b { grid-column: 2; color: var(--ga-ink-2, #89857e); font-size: var(--ga-text-small, 0.92em); }
  .de-slide-actions { display: flex; gap: 4px; padding: 8px; border-top: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07)); }
  .de-slide-actions :global(.dk-btn) { flex: 1; padding: 5px 8px; }
  .de-layouts {
    position: absolute;
    left: 8px;
    right: 8px;
    bottom: 48px;
    max-height: 70%;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    padding: 4px;
    background: var(--ga-faceplate-bg, var(--ga-panel, #100f0d));
    border: 1px solid var(--ga-line-3, rgba(245, 236, 222, 0.22));
    border-radius: var(--ga-r-hard, 5px);
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.5);
  }
  .de-layouts button { text-align: left; padding: 6px 8px; font: inherit; color: var(--ga-ink-1, #ada9a2); background: transparent; border: none; border-radius: var(--ga-r-hard, 5px); cursor: pointer; }
  .de-layouts button:hover { color: var(--ga-ink-0, #f2ede4); background: var(--ga-raise, #1b1915); }

  .de-center { display: flex; flex-direction: column; gap: 10px; padding: 16px; min-width: 0; min-height: 0; overflow: auto; }
  .de-preview {
    width: 100%;
    max-height: calc(100% - 150px);
    margin: 0 auto;
    background-color: #1c1c1c;
    background-image: linear-gradient(45deg, #232323 25%, transparent 25%, transparent 75%, #232323 75%), linear-gradient(45deg, #232323 25%, transparent 25%, transparent 75%, #232323 75%);
    background-size: 20px 20px;
    background-position: 0 0, 10px 10px;
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
  }
  .de-preview iframe { width: 100%; height: 100%; border: 0; display: block; }
  .de-tools { display: flex; align-items: center; gap: 12px; }
  .de-tools :global(.dk-muted) { margin: 0; }
  .de-notes { display: flex; flex-direction: column; gap: 4px; }
  .de-notes > span { color: var(--ga-ink-2, #89857e); }
  .de-inspector { padding: 12px 14px; overflow-y: auto; border-left: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07)); }
</style>
