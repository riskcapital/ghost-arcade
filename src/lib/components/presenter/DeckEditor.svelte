<script lang="ts">
  /**
   * Stage Presenter: the deck editor. Slides on the left, the slide as it
   * plays in the middle (the same page the layer runs), the selected slide
   * or element on the right. Every change is saved to the layer a moment
   * after the last edit.
   */
  import { onDestroy } from 'svelte';
  import { project } from '../../stores/layers';
  import { settings } from '../../stores/settings';
  import { deckEditorLayerId, deckOfLayer, deckStepOfLayer, presentingLayerId, setDeckStep, setLayerDeck } from '../../presenter/deckLayer';
  import { DECK_LAYOUTS, createSlide, duplicateSlide, layoutElements } from '../../presenter/deckLayouts';
  import { buildDeckPage } from '../../presenter/deckPage';
  import { slideBuildCount, splitLines } from '../../presenter/deckSteps';
  import { writeDeckWithAi } from '../../presenter/deckAi';
  import { DECK_THEMES, DECK_TEXT_SIZES, newDeckId, type DeckElement, type DeckLayoutId, type DeckSlide, type PresentationDeck } from '../../presenter/deckTypes';

  const ASPECTS = [
    { label: '16:9', width: 1920, height: 1080 },
    { label: '16:10', width: 1920, height: 1200 },
    { label: '4:3', width: 1600, height: 1200 },
    { label: '32:9', width: 3840, height: 1080 },
    { label: '1:1', width: 1080, height: 1080 },
  ];
  const ROLES = [
    { id: 'title', name: 'Title' },
    { id: 'subtitle', name: 'Subtitle' },
    { id: 'body', name: 'Body' },
    { id: 'bullets', name: 'Bullets' },
    { id: 'quote', name: 'Quote' },
    { id: 'caption', name: 'Caption' },
  ];
  const ENTRANCES = [
    { id: 'fade', name: 'Fade' },
    { id: 'rise', name: 'Rise' },
    { id: 'wipe', name: 'Wipe' },
    { id: 'none', name: 'None' },
  ];
  const ALIGNS = [
    { id: 'left', name: 'Left' },
    { id: 'center', name: 'Center' },
    { id: 'right', name: 'Right' },
  ];

  let layerId = $state<string | null>(null);
  let deck = $state<PresentationDeck | null>(null);
  let slideIndex = $state(0);
  let selectedId = $state<string | null>(null);
  let showLayouts = $state(false);
  let frame = $state<HTMLIFrameElement | null>(null);
  let saveTimer: ReturnType<typeof setTimeout> | null = null;

  // AI
  let aiOpen = $state(false);
  let aiBrief = $state('');
  let aiBusy = $state(false);
  let aiError = $state('');
  let aiNotes = $state<string[]>([]);
  const aiProvider = $derived($settings.ai.shaderProvider);
  const aiKey = $derived(aiProvider === 'claude' ? $settings.ai.claudeApiKey : $settings.ai.geminiApiKey);
  const aiModel = $derived(aiProvider === 'claude' ? $settings.ai.claudeModel : $settings.ai.geminiModel);

  const stopEditor = deckEditorLayerId.subscribe((id) => {
    flushSave();
    layerId = id;
    const layer = id ? $project.layers.find((l) => l.id === id) : null;
    const found = deckOfLayer(layer);
    deck = found ? structuredClone(found) : null;
    slideIndex = found ? deckStepOfLayer(layer).slide : 0;
    selectedId = null;
    aiOpen = false;
    aiError = '';
    aiNotes = [];
  });
  onDestroy(() => {
    flushSave();
    stopEditor();
  });

  const slide = $derived(deck ? deck.slides[Math.min(slideIndex, deck.slides.length - 1)] ?? null : null);
  const selected = $derived(slide?.elements.find((e) => e.id === selectedId) ?? null);
  const page = $derived(deck ? buildDeckPage($state.snapshot(deck) as PresentationDeck) : '');

  // The preview shows the slide with every build in, without animating.
  function showInPreview() {
    frame?.contentWindow?.postMessage({ ghostDeck: { slide: slideIndex, build: 999, instant: true, pick: selectedId } }, '*');
  }
  $effect(() => {
    void slideIndex; void selectedId;
    showInPreview();
  });

  function onFrameMessage(event: MessageEvent) {
    if (!frame || event.source !== frame.contentWindow) return;
    const data = event.data;
    if (data && typeof data === 'object' && 'ghostDeckPicked' in data) selectedId = data.ghostDeckPicked ?? null;
  }

  function changed() {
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

  function selectSlide(i: number) {
    slideIndex = i;
    selectedId = null;
  }

  function addSlide(layout: DeckLayoutId) {
    if (!deck) return;
    deck.slides.splice(slideIndex + 1, 0, createSlide(layout));
    slideIndex += 1;
    selectedId = null;
    showLayouts = false;
    changed();
  }
  function duplicate() {
    if (!deck || !slide) return;
    deck.slides.splice(slideIndex + 1, 0, duplicateSlide($state.snapshot(slide) as DeckSlide));
    slideIndex += 1;
    changed();
  }
  function removeSlide() {
    if (!deck || deck.slides.length <= 1) return;
    deck.slides.splice(slideIndex, 1);
    slideIndex = Math.max(0, slideIndex - 1);
    selectedId = null;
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
    const hasText = slide.elements.some((e) => (e.kind === 'text' ? e.text.trim() : true));
    if (hasText && !confirm('Change the layout? The slide\'s text and numbers are replaced with the new layout\'s.')) return;
    slide.layout = layout;
    slide.elements = layoutElements(layout);
    selectedId = null;
    changed();
  }

  function addElement(kind: 'text' | 'kpi') {
    if (!slide) return;
    const el: DeckElement = kind === 'text'
      ? { id: newDeckId('el'), kind: 'text', role: 'body', text: 'Text', align: 'left', rect: { x: 0.3, y: 0.4, w: 0.4, h: 0.2 }, build: 0, entrance: 'fade' }
      : { id: newDeckId('el'), kind: 'kpi', value: 100, decimals: 0, prefix: '', suffix: '', label: 'Label', delta: '', countUp: true, align: 'left', rect: { x: 0.3, y: 0.3, w: 0.4, h: 0.4 }, build: 0, entrance: 'rise' };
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

  function setTheme(id: string) {
    if (!deck) return;
    const preset = DECK_THEMES.find((t) => t.id === id);
    if (preset) deck.theme = { ...preset };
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

  function num(v: string, fallback: number): number {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }
  function setRect(key: 'x' | 'y' | 'w' | 'h', percent: string) {
    if (!selected) return;
    selected.rect[key] = Math.max(0, Math.min(1, num(percent, selected.rect[key] * 100) / 100));
    changed();
  }

  async function runAi() {
    if (!deck || aiBusy) return;
    aiError = '';
    aiNotes = [];
    if (!aiKey) {
      aiError = 'Add an API key for the AI provider in Settings → AI.';
      return;
    }
    aiBusy = true;
    const result = await writeDeckWithAi(aiBrief, $state.snapshot(deck) as PresentationDeck, { provider: aiProvider, apiKey: aiKey, model: aiModel });
    aiBusy = false;
    if (!result.ok) {
      aiError = result.error;
      return;
    }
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
      else if (aiOpen) aiOpen = false;
      else close();
    }
  }
</script>

<svelte:window onmessage={onFrameMessage} onkeydown={onKey} />

{#if deck && slide}
  <div class="de-backdrop" role="presentation">
    <div class="de-shell" data-help-disabled role="dialog" aria-modal="true" aria-label="Presentation editor">
      <header class="de-head">
        <input class="de-name project-name" translate="no" aria-label="Presentation name" bind:value={deck.name} oninput={changed} />
        <label class="de-field">
          <span>Theme</span>
          <select value={deck.theme.id} onchange={(e) => setTheme((e.target as HTMLSelectElement).value)}>
            {#each DECK_THEMES as t}<option value={t.id}>{t.name}</option>{/each}
          </select>
        </label>
        <label class="de-field">
          <span>Shape</span>
          <select value={aspectLabel} onchange={(e) => setAspect((e.target as HTMLSelectElement).value)}>
            {#if !aspectLabel}<option value="">{deck.aspect.width}×{deck.aspect.height}</option>{/if}
            {#each ASPECTS as a}<option value={a.label}>{a.label}</option>{/each}
          </select>
        </label>
        <span class="de-grow"></span>
        <button class="de-btn" class:on={aiOpen} onclick={() => (aiOpen = !aiOpen)}>Write with AI</button>
        <button class="de-btn primary" onclick={present}>Present</button>
        <button class="de-close" aria-label="Close" title="Close" onclick={close}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </header>

      {#if aiOpen}
        <div class="de-ai">
          <textarea
            rows="2"
            placeholder="Describe the deck, or what to change: “Ten slides on our Q4 results for the board, big numbers, transparent backgrounds for the LED wall.”"
            bind:value={aiBrief}
            disabled={aiBusy}
            onkeydown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) runAi(); }}
          ></textarea>
          <div class="de-ai-row">
            <span class="de-muted">Uses {aiProvider === 'claude' ? 'Claude' : 'Gemini'} with your key from Settings → AI. The whole deck is rewritten; Undo brings the last one back.</span>
            <button class="de-btn primary" disabled={aiBusy || !aiBrief.trim()} onclick={runAi}>{aiBusy ? 'Writing…' : 'Write'}</button>
          </div>
          {#if aiError}<p class="de-error">{aiError}</p>{/if}
          {#if aiNotes.length}<p class="de-muted">Fixed in the reply: {aiNotes.join('; ')}</p>{/if}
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
                  {#if slideBuildCount(s) > 0}<span class="de-slide-b">{slideBuildCount(s)} clicks</span>{/if}
                </button>
              </li>
            {/each}
          </ol>
          <div class="de-slide-actions">
            <button class="de-btn" onclick={() => (showLayouts = !showLayouts)}>Add slide</button>
            <button class="de-icon" title="Duplicate slide" aria-label="Duplicate slide" onclick={duplicate}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="8" y="8" width="12" height="12" rx="1" /><path d="M4 16V4h12" /></svg>
            </button>
            <button class="de-icon" title="Move up" aria-label="Move up" disabled={slideIndex === 0} onclick={() => moveSlide(-1)}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 15l6-6 6 6" /></svg>
            </button>
            <button class="de-icon" title="Move down" aria-label="Move down" disabled={slideIndex >= deck.slides.length - 1} onclick={() => moveSlide(1)}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 9l6 6 6-6" /></svg>
            </button>
            <button class="de-icon" title="Delete slide" aria-label="Delete slide" disabled={deck.slides.length <= 1} onclick={removeSlide}>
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
            <iframe
              bind:this={frame}
              title="Slide preview"
              sandbox="allow-scripts"
              srcdoc={page}
              onload={showInPreview}
            ></iframe>
          </div>
          <label class="de-notes">
            <span>Speaker notes</span>
            <textarea rows="4" placeholder="What to say on this slide. Shown to the presenter only." bind:value={slide.notes} oninput={changed}></textarea>
          </label>
        </main>

        <aside class="de-inspector" aria-label="Inspector">
          {#if selected}
            <div class="de-section">
              <div class="de-section-head">
                <h3>{selected.kind === 'kpi' ? 'Number' : 'Text'}</h3>
                <button class="de-link" onclick={() => (selectedId = null)}>Slide</button>
              </div>
              {#if selected.kind === 'text'}
                <label class="de-stack"><span>Text</span>
                  <textarea rows={selected.role === 'bullets' ? 6 : 3} bind:value={selected.text} oninput={changed}></textarea>
                </label>
                {#if selected.role === 'bullets'}<p class="de-muted">One point per line.</p>{/if}
                <label class="de-field"><span>Style</span>
                  <select bind:value={selected.role} onchange={changed}>{#each ROLES as r}<option value={r.id}>{r.name}</option>{/each}</select>
                </label>
                <label class="de-field"><span>Size</span>
                  <input type="number" min="1" max="40" step="0.2" value={selected.size ?? DECK_TEXT_SIZES[selected.role]}
                    oninput={(e) => { if (selected?.kind === 'text') { selected.size = num((e.target as HTMLInputElement).value, DECK_TEXT_SIZES[selected.role]); changed(); } }} />
                </label>
                {#if selected.role === 'bullets'}
                  <label class="de-check"><input type="checkbox" bind:checked={selected.revealLines} onchange={changed} /> One line per click</label>
                {/if}
              {:else}
                <label class="de-field"><span>Number</span>
                  <input type="number" value={selected.value} oninput={(e) => { if (selected?.kind === 'kpi') { selected.value = num((e.target as HTMLInputElement).value, selected.value); changed(); } }} />
                </label>
                <label class="de-field"><span>Decimals</span>
                  <input type="number" min="0" max="6" value={selected.decimals} oninput={(e) => { if (selected?.kind === 'kpi') { selected.decimals = Math.max(0, Math.min(6, Math.round(num((e.target as HTMLInputElement).value, 0)))); changed(); } }} />
                </label>
                <label class="de-field"><span>Before</span><input bind:value={selected.prefix} oninput={changed} placeholder="$" /></label>
                <label class="de-field"><span>After</span><input bind:value={selected.suffix} oninput={changed} placeholder="M" /></label>
                <label class="de-stack"><span>Label</span><input bind:value={selected.label} oninput={changed} /></label>
                <label class="de-stack"><span>Change</span><input bind:value={selected.delta} oninput={changed} placeholder="+28% on last year" /></label>
                <label class="de-check"><input type="checkbox" bind:checked={selected.countUp} onchange={changed} /> Count up when it appears</label>
              {/if}
              <label class="de-field"><span>Align</span>
                <select bind:value={selected.align} onchange={changed}>{#each ALIGNS as a}<option value={a.id}>{a.name}</option>{/each}</select>
              </label>
            </div>
            <div class="de-section">
              <h3>Appears</h3>
              <label class="de-field"><span>On click</span>
                <input type="number" min="0" max="40" value={selected.build}
                  oninput={(e) => { if (selected) { selected.build = Math.max(0, Math.min(40, Math.round(num((e.target as HTMLInputElement).value, 0)))); changed(); } }} />
              </label>
              <p class="de-muted">0 shows it when the slide opens.</p>
              <label class="de-field"><span>Animation</span>
                <select bind:value={selected.entrance} onchange={changed}>{#each ENTRANCES as en}<option value={en.id}>{en.name}</option>{/each}</select>
              </label>
            </div>
            <div class="de-section">
              <h3>Position</h3>
              <div class="de-grid">
                {#each [['x', 'Left'], ['y', 'Top'], ['w', 'Width'], ['h', 'Height']] as [key, label]}
                  <label class="de-field small"><span>{label}</span>
                    <input type="number" min="0" max="100" step="1" value={Math.round(selected.rect[key as 'x'] * 1000) / 10}
                      oninput={(e) => setRect(key as 'x', (e.target as HTMLInputElement).value)} />
                  </label>
                {/each}
              </div>
              <p class="de-muted">Percent of the slide.</p>
            </div>
            <button class="de-btn danger" onclick={removeElement}>Delete element</button>
          {:else}
            <div class="de-section">
              <h3>Slide {slideIndex + 1}</h3>
              <label class="de-field"><span>Layout</span>
                <select value={slide.layout} onchange={(e) => changeLayout((e.target as HTMLSelectElement).value as DeckLayoutId)}>
                  {#each DECK_LAYOUTS as l}<option value={l.id}>{l.name}</option>{/each}
                </select>
              </label>
              <label class="de-field"><span>Background</span>
                <select value={slide.background ?? ''} onchange={(e) => { const v = (e.target as HTMLSelectElement).value; if (slide) { if (v) slide.background = v; else delete slide.background; changed(); } }}>
                  <option value="">Theme</option>
                  <option value="transparent">See-through</option>
                  <option value="#000000">Black</option>
                  <option value="#ffffff">White</option>
                </select>
              </label>
              <p class="de-muted">See-through shows the layers below the slide: shaders, video, the stage.</p>
            </div>
            <div class="de-section">
              <h3>Add to the slide</h3>
              <div class="de-row">
                <button class="de-btn" onclick={() => addElement('text')}>Text</button>
                <button class="de-btn" onclick={() => addElement('kpi')}>Number</button>
              </div>
              <p class="de-muted">Click an element in the slide to edit it.</p>
            </div>
          {/if}
        </aside>
      </div>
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
    flex: 1;
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: var(--ga-faceplate-bg, var(--ga-panel, #100f0d));
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    box-shadow: 0 24px 80px rgba(0, 0, 0, 0.58);
    color: var(--ga-ink-1, #ada9a2);
    font-family: var(--ga-font-ui, inherit);
    font-size: var(--ga-text-body);
    overflow: hidden;
  }
  .de-head {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 14px;
    border-bottom: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07));
  }
  .de-name {
    min-width: 200px;
    font-size: var(--ga-text-heading);
    font-weight: var(--ga-weight-title);
    color: var(--ga-ink-0, #f2ede4);
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--ga-r-hard, 5px);
    padding: 4px 6px;
  }
  .de-name:hover, .de-name:focus { border-color: var(--ga-line-2, rgba(245, 236, 222, 0.13)); outline: none; }
  .de-grow { flex: 1; }
  .de-field { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 0 0 8px; }
  .de-head .de-field { margin: 0; }
  .de-field > span, .de-stack > span, .de-notes > span { color: var(--ga-ink-2, #89857e); }
  .de-field.small { flex-direction: column; align-items: stretch; gap: 3px; margin: 0; }
  .de-stack { display: flex; flex-direction: column; gap: 4px; margin: 0 0 8px; }
  .de-check { display: flex; align-items: center; gap: 6px; margin: 0 0 8px; }
  input:not([type='checkbox']), select, textarea {
    font: inherit;
    color: var(--ga-ink-0, #f2ede4);
    background: var(--ga-well, #0b0a09);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    padding: 4px 6px;
    min-width: 0;
  }
  .de-field input, .de-field select { width: 120px; }
  .de-field.small input { width: auto; }
  textarea { resize: vertical; width: 100%; box-sizing: border-box; line-height: 1.4; }
  .de-btn, .de-icon, .de-close, .de-link {
    font: inherit;
    color: var(--ga-ink-1, #ada9a2);
    background: var(--ga-raise, #1b1915);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    cursor: pointer;
  }
  .de-btn { padding: 5px 12px; }
  .de-btn:hover:not(:disabled), .de-icon:hover:not(:disabled) { color: var(--ga-ink-0, #f2ede4); border-color: var(--ga-line-3, rgba(245, 236, 222, 0.22)); }
  .de-btn.on { color: var(--ga-ink-0, #f2ede4); border-color: var(--ga-icon, #5278ff); }
  .de-btn.primary { color: #fff; background: var(--ga-icon, #5278ff); border-color: var(--ga-icon, #5278ff); }
  .de-btn.primary:hover:not(:disabled) { filter: brightness(1.1); color: #fff; }
  .de-btn.danger { margin-top: 4px; }
  .de-btn.danger:hover { color: #ff8a7a; border-color: #ff8a7a; }
  .de-btn:disabled, .de-icon:disabled { opacity: 0.4; cursor: not-allowed; }
  .de-icon { width: 28px; height: 28px; display: inline-grid; place-items: center; padding: 0; }
  .de-close { width: 28px; height: 28px; display: inline-grid; place-items: center; padding: 0; background: transparent; border-color: transparent; }
  .de-close:hover { color: var(--ga-ink-0, #f2ede4); background: var(--ga-raise, #26221c); }
  .de-link { background: transparent; border: none; padding: 0; color: var(--ga-icon, #5278ff); }

  .de-ai { padding: 10px 14px; border-bottom: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07)); }
  .de-ai-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 8px; }
  .de-error { color: #ff8a7a; margin: 8px 0 0; }
  .de-muted { color: var(--ga-ink-2, #89857e); margin: 4px 0 8px; font-size: var(--ga-text-small, 0.92em); }

  .de-body { flex: 1; display: grid; grid-template-columns: 220px 1fr 280px; min-height: 0; }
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
  .de-slide-actions .de-btn { flex: 1; white-space: nowrap; padding: 5px 8px; }
  .de-layouts {
    position: absolute;
    left: 8px;
    right: 8px;
    bottom: 48px;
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

  .de-center { display: flex; flex-direction: column; gap: 12px; padding: 16px; min-width: 0; min-height: 0; overflow: auto; }
  .de-preview {
    width: 100%;
    max-height: calc(100% - 130px);
    margin: 0 auto;
    background-color: #1c1c1c;
    background-image: linear-gradient(45deg, #232323 25%, transparent 25%, transparent 75%, #232323 75%), linear-gradient(45deg, #232323 25%, transparent 25%, transparent 75%, #232323 75%);
    background-size: 20px 20px;
    background-position: 0 0, 10px 10px;
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
  }
  .de-preview iframe { width: 100%; height: 100%; border: 0; display: block; }
  .de-notes { display: flex; flex-direction: column; gap: 4px; }

  .de-inspector { padding: 12px 14px; overflow-y: auto; border-left: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07)); }
  .de-section { padding: 0 0 12px; margin: 0 0 12px; border-bottom: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07)); }
  .de-section-head { display: flex; align-items: center; justify-content: space-between; }
  h3 { margin: 0 0 10px; font-size: var(--ga-text-body); font-weight: var(--ga-weight-title); color: var(--ga-ink-0, #f2ede4); }
  .de-row { display: flex; gap: 6px; }
  .de-row .de-btn { flex: 1; }
  .de-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
</style>
