<script lang="ts">
  /**
   * Stage Presenter: the deck editor, laid out like Keynote or Google Slides.
   * A toolbar along the top, slide thumbnails on the left, the slide in the
   * middle (edited directly), and on the right a panel that follows the
   * selection: Format and Animate for an element; Slide, Animate and Deck
   * otherwise. Every change is saved to the layer a moment after the last
   * edit, and Undo / Redo work inside the editor.
   */
  import { onDestroy } from 'svelte';
  import './deckUi.css';
  import { project } from '../../stores/layers';
  import { settings } from '../../stores/settings';
  import { deckEditorLayerId, deckEditorStartWithTemplates, deckOfLayer, deckStepOfLayer, presentingLayerId, setDeckStep, setLayerDeck } from '../../presenter/deckLayer';
  import { DECK_LAYOUTS, PLACEHOLDER_IMAGE, createSlideFor, duplicateSlide, layoutElementsFor, placeElementFor, sampleChart } from '../../presenter/deckLayouts';
  import { isMultiScreen, onStageOf, stageShape, stageSummary } from '../../presenter/deckStage';
  import { writeDeckWithAi } from '../../presenter/deckAi';
  import { deckFromTemplate, type DeckTemplate } from '../../presenter/deckTemplates';
  import { choosePictureFile, chooseVideoFile, pictureFileToDataUrl } from '../../presenter/deckImages';
  import { loadDeckFonts } from '../../presenter/deckFonts';
  import { clearDeckThumbs } from '../../presenter/deckThumbs';
  import { DECK_TRANSITIONS, newDeckId, type DeckElement, type DeckLayoutId, type DeckShapeType, type DeckSlide, type DeckTextRole, type DeckTransition, type PresentationDeck } from '../../presenter/deckTypes';
  import { exportDeck, type DeckExportKind } from '../../presenter/deckExportFiles';
  import DeckBackdropPicker from './DeckBackdropPicker.svelte';
  import DeckDesignPanel from './DeckDesignPanel.svelte';
  import DeckDataPanel from './DeckDataPanel.svelte';
  import DeckElementInspector from './DeckElementInspector.svelte';
  import DeckIconPicker from './DeckIconPicker.svelte';
  import DeckFindBar from './DeckFindBar.svelte';
  import type { DeckFindHit } from '../../presenter/deckFind';
  import type { DeckIconEntry } from '../../presenter/deckIcons';
  import type { DeckIconLook } from '../../presenter/deckIconArt';
  import DeckTemplateGallery from './DeckTemplateGallery.svelte';
  import DeckFilmstrip from './DeckFilmstrip.svelte';
  import DeckCanvas from './DeckCanvas.svelte';
  import DeckAnimatePanel from './DeckAnimatePanel.svelte';
  import DeckLayoutPicker from './DeckLayoutPicker.svelte';
  import DeckStageSetup from './DeckStageSetup.svelte';
  import DeckWizard from './DeckWizard.svelte';
  import DeckRedesignPicker from './DeckRedesignPicker.svelte';
  import DeckCheckPanel from './DeckCheckPanel.svelte';
  import { applyFix, checkDeck, type DeckAdvice } from '../../presenter/deckCheck';
  import StagePicture from './StagePicture.svelte';

  const ASPECTS = [
    { label: '16:9', width: 1920, height: 1080 },
    { label: '16:10', width: 1920, height: 1200 },
    { label: '4:3', width: 1600, height: 1200 },
    { label: '32:9', width: 3840, height: 1080 },
    { label: '1:1', width: 1080, height: 1080 },
    { label: '9:16', width: 1080, height: 1920 },
  ];
  const TEXT_KINDS: { role: DeckTextRole; name: string; text: string; rect: DeckElement['rect'] }[] = [
    { role: 'title', name: 'Title', text: 'Title', rect: { x: 0.08, y: 0.1, w: 0.84, h: 0.16 } },
    { role: 'subtitle', name: 'Subtitle', text: 'Subtitle', rect: { x: 0.08, y: 0.28, w: 0.84, h: 0.08 } },
    { role: 'body', name: 'Body text', text: 'Text', rect: { x: 0.08, y: 0.4, w: 0.5, h: 0.3 } },
    { role: 'bullets', name: 'Bullet list', text: 'First point\nSecond point\nThird point', rect: { x: 0.08, y: 0.34, w: 0.6, h: 0.5 } },
    { role: 'quote', name: 'Quote', text: '“Quote”', rect: { x: 0.12, y: 0.3, w: 0.76, h: 0.3 } },
    { role: 'caption', name: 'Label', text: 'Label', rect: { x: 0.08, y: 0.06, w: 0.4, h: 0.05 } },
  ];

  let layerId = $state<string | null>(null);
  let deck = $state<PresentationDeck | null>(null);
  let slideIndex = $state(0);
  let selectedId = $state<string | null>(null);
  let version = $state(0);
  let playRequest = $state(0);
  let playing = $state(false);
  let leftTab = $state<'slide' | 'animate' | 'deck'>('slide');
  let elementTab = $state<'format' | 'animate'>('format');
  let showLayouts = $state(false);
  let showTextMenu = $state(false);
  let showShapeMenu = $state(false);
  let showIconPicker = $state(false);
  let showFind = $state(false);
  let showRunMenu = $state(false);
  let runNote = $state('');
  // ── Run the deck from the show ──
  // Its clicks as cues on the show timeline, or its slides as VJ pads, so a
  // timeline, a controller or a live set can drive the talk.
  async function runFromTimeline() {
    showRunMenu = false;
    if (!layerId || !deck) return;
    const [{ cueList, normalizeCueAction }, { deckTimelineCues }] = await Promise.all([import('../../show/cueList'), import('../../presenter/deckRun')]);
    const markers = cueList.state.markers.filter((m) => !m.doc);
    const start = markers.length ? Math.ceil(Math.max(...markers.map((m) => m.time)) + 2) : 0;
    const cues = deckTimelineCues($state.snapshot(deck) as PresentationDeck, start);
    for (const c of cues) {
      const action = normalizeCueAction({ kind: 'deck', layerId, op: 'go', slide: c.slide, build: c.build });
      const cueId = cueList.addCue({ name: c.name, actions: action ? [action] : [] });
      cueList.addMarker(c.time, cueId, c.name, 'show');
    }
    const end = cues.length ? cues[cues.length - 1].time : start;
    const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, '0')}`;
    runNote = cues.length ? `${cues.length} cues on the show timeline, ${clock(start)} to ${clock(end)}${deck.rehearsal ? ', timed from your rehearsal' : ''}.` : '';
  }
  async function runFromVJ() {
    showRunMenu = false;
    if (!layerId || !deck) return;
    const [{ vjClipLauncher }, { deckPads }] = await Promise.all([import('../../stores/vjClipLauncher'), import('../../presenter/deckRun')]);
    const placed = vjClipLauncher.placeSlides(layerId, deckPads($state.snapshot(deck) as PresentationDeck));
    runNote = placed ? `${placed.count} slide pads on row ${placed.row + 1} of the VJ deck.` : 'The VJ deck has no room for another row.';
  }
  function jumpTo(hit: DeckFindHit) {
    if (slideIndex !== hit.slide) selectSlide(hit.slide);
    selectedId = hit.elementId ?? null;
    // A hit in the notes opens them.
    if (!hit.elementId) showNotes = true;
  }
  const SHAPE_KINDS: { shape: DeckShapeType; name: string; icon: string }[] = [
    { shape: 'rect', name: 'Box', icon: 'M4 6h16v12H4z' },
    { shape: 'rounded', name: 'Rounded box', icon: 'M8 6h8a4 4 0 0 1 4 4v4a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4v-4a4 4 0 0 1 4-4z' },
    { shape: 'ellipse', name: 'Circle', icon: 'M12 5a7 7 0 1 0 0 14a7 7 0 1 0 0-14z' },
    { shape: 'triangle', name: 'Triangle', icon: 'M12 5l8 14H4z' },
    { shape: 'star', name: 'Star', icon: 'M12 4l2.4 5 5.6.6-4.2 3.8 1.2 5.6L12 16.2 7 19l1.2-5.6L4 9.6 9.6 9z' },
    { shape: 'line', name: 'Line', icon: 'M4 12h16' },
    { shape: 'arrow', name: 'Arrow', icon: 'M4 12h15M14 7l5 5-5 5' },
  ];
  // Export: a web page, a PDF (with or without notes), PowerPoint.
  let showExportMenu = $state(false);
  let exporting = $state(false);
  let exportNote = $state('');
  async function runExport(kind: DeckExportKind) {
    showExportMenu = false;
    if (!deck || exporting) return;
    exporting = true;
    exportNote = '';
    try {
      const r = await exportDeck($state.snapshot(deck) as PresentationDeck, kind);
      exportNote = r === 'saved' ? 'Exported.' : '';
    } catch (err) {
      exportNote = err instanceof Error ? err.message : String(err);
    }
    exporting = false;
    if (exportNote === 'Exported.') setTimeout(() => { if (exportNote === 'Exported.') exportNote = ''; }, 3000);
  }
  let showTemplates = $state(false);
  let showStage = $state(false);
  let showWizard = $state(false);
  let showRedesign = $state(false);
  let showCheck = $state(false);
  let showNotes = $state(true);
  let previewError = $state('');
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let edited = false;

  // Undo inside the editor. Each step keeps the deck, the slide in view and
  // the selection. Pictures are kept once, in a pool, not once per step.
  interface Step { deck: string; slide: number; selected: string | null }
  let history: Step[] = [];
  let at = -1;
  let lastPush = 0;
  let canUndo = $state(false);
  let canRedo = $state(false);
  const pictures = new Map<string, string>();
  const pictureRefs = new Map<string, string>();
  const REF = 'ghost-undo-picture:';
  function pack(value: unknown): string {
    return JSON.stringify(value, (_k, v) => {
      if (typeof v !== 'string' || v.length < 2048 || !v.startsWith('data:')) return v;
      let ref = pictureRefs.get(v);
      if (!ref) { ref = `${REF}${pictureRefs.size}`; pictureRefs.set(v, ref); pictures.set(ref, v); }
      return ref;
    });
  }
  function unpack(text: string): PresentationDeck {
    return JSON.parse(text, (_k, v) => (typeof v === 'string' && v.startsWith(REF) ? pictures.get(v) ?? v : v));
  }
  function snapshot(): string { return pack($state.snapshot(deck)); }
  function typingInField(): boolean {
    const el = document.activeElement as HTMLElement | null;
    return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
  }
  function pushHistory() {
    if (!deck) return;
    const now = performance.now();
    const s = snapshot();
    if (at >= 0 && history[at].deck === s) return;
    history = history.slice(0, at + 1);
    const step: Step = { deck: s, slide: slideIndex, selected: selectedId };
    // Typing in one field is one step, not one per letter; anything else is its own step.
    if (now - lastPush < 600 && at > 0 && typingInField()) history[at] = step;
    else { history.push(step); at = history.length - 1; }
    if (history.length > 120) { history.shift(); at = history.length - 1; }
    lastPush = now;
    canUndo = at > 0;
    canRedo = false;
  }
  function restore(i: number) {
    if (i < 0 || i >= history.length) return;
    // Going back shows where that change was made.
    const where = i < at ? history[at] : history[i];
    at = i;
    deck = unpack(history[at].deck);
    slideIndex = Math.max(0, Math.min(where.slide, deck!.slides.length - 1));
    selectedId = where.selected;
    if (selectedId && !deck!.slides[slideIndex].elements.some((e) => e.id === selectedId)) selectedId = null;
    lastPush = 0;
    canUndo = at > 0;
    canRedo = at < history.length - 1;
    version++;
    scheduleSave();
  }

  // AI
  let aiOpen = $state(false);
  let aiBrief = $state('');
  let aiBusy = $state(false);
  let aiError = $state('');
  let aiNotes = $state<string[]>([]);
  const aiProvider = $derived($settings.ai.shaderProvider);
  const aiKey = $derived(aiProvider === 'claude' ? $settings.ai.claudeApiKey : $settings.ai.geminiApiKey);
  const aiModel = $derived(aiProvider === 'claude' ? $settings.ai.claudeModel : $settings.ai.geminiModel);

  // Thumbnails made before the typefaces were read are made again once they are.
  void loadDeckFonts().then(() => { version++; });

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
    previewError = '';
    edited = false;
    showTemplates = false;
    showStage = false;
    showWizard = false;
    showRedesign = false;
    showCheck = false;
    pictures.clear();
    pictureRefs.clear();
    // Thumbnails of the deck that was open are not needed any more.
    if (!found) clearDeckThumbs();
    history = found ? [{ deck: pack(found), slide: deckStepOfLayer(layer).slide, selected: null }] : [];
    at = history.length - 1;
    canUndo = false;
    canRedo = false;
    version++;
    if (found) {
      let start = false;
      deckEditorStartWithTemplates.subscribe((v) => (start = v))();
      if (start) { showWizard = true; deckEditorStartWithTemplates.set(false); }
    }
  });
  onDestroy(() => {
    flushSave();
    stopEditor();
  });

  const slide = $derived(deck ? deck.slides[Math.min(slideIndex, deck.slides.length - 1)] ?? null : null);
  const selectedIndex = $derived(slide && selectedId ? slide.elements.findIndex((e) => e.id === selectedId) : -1);

  // ── Saving ────────────────────────────────────────────────────────────
  function changed() {
    edited = true;
    previewError = '';
    pushHistory();
    version++;
    scheduleSave();
  }
  function scheduleSave() {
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
    slideIndex = Math.max(0, Math.min((deck?.slides.length ?? 1) - 1, i));
    selectedId = null;
  }
  function addSlide(layout: DeckLayoutId) {
    if (!deck) return;
    deck.slides.splice(slideIndex + 1, 0, createSlideFor($state.snapshot(deck) as PresentationDeck, layout));
    showLayouts = false;
    changed();
    selectSlide(slideIndex + 1);
  }
  function duplicateAt(i: number) {
    if (!deck) return;
    deck.slides.splice(i + 1, 0, duplicateSlide($state.snapshot(deck.slides[i]) as DeckSlide));
    changed();
    selectSlide(i + 1);
  }
  function deleteAt(i: number) {
    if (!deck || deck.slides.length <= 1) return;
    deck.slides.splice(i, 1);
    changed();
    selectSlide(Math.min(i, deck.slides.length - 1));
  }
  function moveSlide(from: number, to: number) {
    if (!deck) return;
    const [moved] = deck.slides.splice(from, 1);
    deck.slides.splice(to, 0, moved);
    changed();
    selectSlide(to);
  }
  function changeLayout(layout: DeckLayoutId) {
    if (!slide || slide.layout === layout) return;
    const hasContent = slide.elements.some((e) => (e.kind === 'text' ? e.text.trim() : true));
    if (hasContent && !confirm('Change the layout? The slide\'s content is replaced with the new layout\'s.')) return;
    slide.layout = layout;
    slide.elements = layoutElementsFor($state.snapshot(deck) as PresentationDeck, layout);
    selectedId = null;
    changed();
  }
  function pickTemplate(t: DeckTemplate) {
    if (!deck) return;
    if (edited && !confirm('Start from this template? The slides you have now are replaced. Undo brings them back.')) return;
    const current = $state.snapshot(deck) as PresentationDeck;
    // A template is made for one screen; on a stage it goes onto the screens.
    const next = current.stage ? onStageOf(deckFromTemplate(t, { width: 1920, height: 1080 }), current) : deckFromTemplate(t, deck.aspect);
    if (deck.dataSources) next.dataSources = deck.dataSources;
    deck = next;
    showTemplates = false;
    changed();
    selectSlide(0);
  }

  // ── Elements ──────────────────────────────────────────────────────────
  function place(made: DeckElement) {
    if (!slide || !deck) return;
    // Made for one 16:9 slide: on a stage it goes on the main screen.
    const el = placeElementFor($state.snapshot(deck) as PresentationDeck, made);
    slide.elements.push(el);
    selectedId = el.id;
    elementTab = 'format';
    changed();
  }
  function addText(kind: (typeof TEXT_KINDS)[number]) {
    showTextMenu = false;
    place({ id: newDeckId('el'), kind: 'text', role: kind.role, text: kind.text, align: 'left', rect: { ...kind.rect }, build: 0, entrance: kind.role === 'title' ? 'mask' : 'rise', ...(kind.role === 'bullets' ? { revealLines: true, entrance: 'slide-left' as const } : {}) });
  }
  function addNumber() {
    place({ id: newDeckId('el'), kind: 'kpi', value: 100, decimals: 0, prefix: '', suffix: '%', label: 'What the number is', delta: '', countUp: true, align: 'left', rect: { x: 0.3, y: 0.3, w: 0.4, h: 0.4 }, build: 0, entrance: 'zoom' });
  }
  async function addPicture() {
    const file = await choosePictureFile();
    let src = PLACEHOLDER_IMAGE;
    if (file) { try { src = await pictureFileToDataUrl(file); } catch { /* keep the stand-in */ } }
    place({ id: newDeckId('el'), kind: 'image', src, fit: 'cover', radius: 1.2, motion: 'push-in', shade: 0, rect: { x: 0.25, y: 0.2, w: 0.5, h: 0.6 }, build: 0, entrance: 'zoom', duration: 1 });
  }
  function addIcon(icon: DeckIconEntry, look: DeckIconLook, stroke: number) {
    showIconPicker = false;
    const ratio = deck ? deck.aspect.width / deck.aspect.height : 16 / 9;
    const h = 0.16, w = h / ratio;
    place({
      id: newDeckId('el'), kind: 'icon', name: icon.name, set: icon.set, nodes: icon.nodes ?? [], ...(look !== 'line' ? { look } : {}),
      color: 'accent', strokeWidth: stroke, badge: 'none', badgeColor: 'accent', rect: { x: 0.5 - w / 2, y: 0.5 - h / 2, w, h }, build: 0, entrance: 'zoom',
    });
  }
  function addTable() {
    place({
      id: newDeckId('el'), kind: 'table',
      rows: [['', 'Q1', 'Q2', 'Q3'], ['Revenue', '$1.2M', '$1.6M', '$2.1M'], ['Customers', '840', '1,120', '1,530'], ['Churn', '4.1%', '3.2%', '2.4%']],
      header: true, firstColumn: true, striped: false, lines: 'rows',
      rect: { x: 0.1, y: 0.28, w: 0.8, h: 0.5 }, build: 0, entrance: 'rise',
    });
  }
  async function addVideo() {
    let picked: { path: string; name: string } | null = null;
    try { picked = await chooseVideoFile(); } catch (e) { previewError = e instanceof Error ? e.message : String(e); return; }
    if (!picked) return;
    place({ id: newDeckId('el'), kind: 'video', src: picked.path, name: picked.name, fit: 'cover', radius: 1.2, loop: false, muted: false, rect: { x: 0.2, y: 0.18, w: 0.6, h: 0.64 }, build: 0, entrance: 'fade', duration: 0.6 });
  }
  function addLive() {
    // A 16:9 window, whatever the slide's shape.
    const ratio = deck ? deck.aspect.width / deck.aspect.height : 16 / 9;
    place({ id: newDeckId('el'), kind: 'live', layerId: null, label: '', frame: false, rect: { x: 0.55, y: 0.2, w: 0.38, h: Math.min(0.7, 0.38 * ratio * 9 / 16) }, build: 0, entrance: 'fade', duration: 0.5 });
  }
  function addShape(shape: DeckShapeType) {
    showShapeMenu = false;
    const line = shape === 'line' || shape === 'arrow';
    const ratio = deck ? deck.aspect.width / deck.aspect.height : 16 / 9;
    // Round shapes start round, whatever the slide's shape.
    const square = shape === 'ellipse' || shape === 'star' || shape === 'triangle';
    const w = line ? 0.3 : square ? 0.22 / ratio : 0.3;
    const h = line ? 0.08 : 0.22;
    place({
      id: newDeckId('el'), kind: 'shape', shape,
      fill: line ? 'none' : 'accent', stroke: line ? 'ink' : 'none', strokeWidth: line ? 0.5 : 0.3,
      radius: shape === 'rounded' ? 2 : 0, opacity: 1,
      ...(line ? { direction: 'across' as const } : {}),
      rect: { x: 0.5 - w / 2, y: 0.5 - h / 2, w, h }, build: 0, entrance: line ? 'wipe' : 'zoom',
    });
  }
  function addPoll() {
    place({ id: newDeckId('el'), kind: 'poll', question: 'Which should we build next?', options: ['Faster exports', 'More templates', 'Live captions'], qr: true, pulse: true, rect: { x: 0.08, y: 0.3, w: 0.84, h: 0.58 }, build: 0, entrance: 'rise' });
  }
  function addChart() {
    place(sampleChart({ x: 0.1, y: 0.25, w: 0.8, h: 0.62 }));
  }
  function removeElement() {
    if (!slide || !selectedId || slide.elements.find((e) => e.id === selectedId)?.locked) return;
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
    aiNotes = result.problems.slice(0, 6);
    aiBrief = '';
    changed();
    selectSlide(Math.min(slideIndex, deck.slides.length - 1));
  }

  function applyStageSetup(next: PresentationDeck) {
    deck = structuredClone($state.snapshot(next) as PresentationDeck);
    selectedId = null;
    changed();
    flushSave();
  }

  // ── Guided start, Make it better, Check ───────────────────────────────
  function finishWizard(next: PresentationDeck) {
    const made = structuredClone($state.snapshot(next) as PresentationDeck);
    if (deck?.dataSources && !made.dataSources) made.dataSources = deck.dataSources;
    // A deck for several screens covers a canvas the stage's size.
    if (made.stage && isMultiScreen(made)) project.setProjectDimensions(made.aspect.width, made.aspect.height);
    deck = made;
    showWizard = false;
    changed();
    flushSave();
    selectSlide(0);
  }
  function useRedesign(next: DeckSlide) {
    if (!deck) return;
    deck.slides[slideIndex] = structuredClone(next);
    selectedId = null;
    showRedesign = false;
    changed();
    playRequest++;
  }
  function showAdvice(a: DeckAdvice) {
    selectSlide(a.slide);
    if (a.elementId) selectedId = a.elementId;
  }
  function fixAdvice(a: DeckAdvice) {
    if (!deck) return;
    const slides = applyFix($state.snapshot(deck) as PresentationDeck, a);
    if (!slides) return;
    deck.slides.splice(a.slide, 1, ...slides);
    changed();
    selectSlide(a.slide);
  }
  const adviceCount = $derived.by(() => { void version; return deck ? checkDeck($state.snapshot(deck) as PresentationDeck).filter((x) => x.level === 'fix').length : 0; });

  const overlayOpen = $derived(showTemplates || showLayouts || showStage || showWizard || showRedesign);
  function typing(t: EventTarget | null) {
    const el = t as HTMLElement | null;
    return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
  }
  function onKey(event: KeyboardEvent) {
    if (!deck) return;
    // Ctrl+F: find (and replace) across the deck.
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'f' && !overlayOpen) {
      event.preventDefault();
      showFind = true;
      return;
    }
    const mod = event.ctrlKey || event.metaKey;
    if (mod && !typing(event.target) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      if (event.shiftKey) restore(at + 1); else restore(at - 1);
      return;
    }
    if (mod && !typing(event.target) && event.key.toLowerCase() === 'y') { event.preventDefault(); restore(at + 1); return; }
    if (event.key === 'Escape') {
      event.stopPropagation();
      if (showFind) showFind = false;
      else if (showTextMenu) showTextMenu = false;
      else if (showShapeMenu) showShapeMenu = false;
      else if (showIconPicker) showIconPicker = false;
      else if (showRunMenu) showRunMenu = false;
      else if (showExportMenu) showExportMenu = false;
      else if (showRedesign) showRedesign = false;
      else if (showWizard) showWizard = false;
      else if (showCheck) showCheck = false;
      else if (showStage) showStage = false;
      else if (showLayouts) showLayouts = false;
      else if (showTemplates) showTemplates = false;
      else if (aiOpen) aiOpen = false;
      else if (selectedId) selectedId = null;
      else close();
    }
  }
</script>

<svelte:window onkeydown={onKey} />

{#if deck && slide}
  <div class="de-backdrop" role="presentation">
    <div class="de-shell dk" data-help-disabled role="dialog" aria-modal="true" aria-label="Presentation editor">
      <header class="tb-bar">
        <div class="tb-left">
          <button class="de-close" aria-label="Close" title="Close (Esc)" onclick={close}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
          <input class="de-name project-name" translate="no" aria-label="Presentation name" bind:value={deck.name} oninput={changed} />
        </div>
        <div class="tb-tools">
          <button class="tb" onclick={() => (showLayouts = !showLayouts)} class:on={showLayouts}>
            <svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M12 9v6M9 12h6" /></svg><span>Slide</span>
          </button>
          <span class="tb-sep"></span>
          <div class="tb-menu">
            <button class="tb" onclick={() => (showTextMenu = !showTextMenu)} class:on={showTextMenu}>
              <svg viewBox="0 0 24 24"><path d="M5 6h14M12 6v13" /></svg><span>Text</span>
            </button>
            {#if showTextMenu}
              <div class="menu-back" role="presentation" onpointerdown={() => (showTextMenu = false)}></div>
              <div class="menu" role="menu">
                {#each TEXT_KINDS as k}<button role="menuitem" onclick={() => addText(k)}>{k.name}</button>{/each}
              </div>
            {/if}
          </div>
          <div class="tb-menu">
            <button class="tb" onclick={() => (showShapeMenu = !showShapeMenu)} class:on={showShapeMenu} title="Boxes, circles, lines and arrows">
              <svg viewBox="0 0 24 24"><rect x="3" y="4" width="10" height="10" rx="1.5" /><circle cx="16" cy="15" r="5" /></svg><span>Shape</span>
            </button>
            {#if showShapeMenu}
              <div class="menu-back" role="presentation" onpointerdown={() => (showShapeMenu = false)}></div>
              <div class="menu" role="menu">
                {#each SHAPE_KINDS as k}<button role="menuitem" class="shape-item" onclick={() => addShape(k.shape)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={k.icon} /></svg>{k.name}</button>{/each}
              </div>
            {/if}
          </div>
          <button class="tb" onclick={addNumber}>
            <svg viewBox="0 0 24 24"><path d="M9 4L7 20M17 4l-2 16M4 9h16M3 15h16" /></svg><span>Number</span>
          </button>
          <button class="tb" onclick={addPicture}>
            <svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="10" r="1.6" /><path d="M21 16l-5-5-8 8" /></svg><span>Picture</span>
          </button>
          <div class="tb-menu">
            <button class="tb" onclick={() => (showIconPicker = !showIconPicker)} class:on={showIconPicker} title="Icons: search 32,000 of them by name or meaning, drawn in your colors">
              <svg viewBox="0 0 24 24"><path d="M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.4 6.8 19.1l1-5.8L3.5 9.2l5.9-.9z" /></svg><span>Icon</span>
            </button>
            {#if showIconPicker && deck}<DeckIconPicker theme={deck.theme} onpick={addIcon} onclose={() => (showIconPicker = false)} />{/if}
          </div>
          <button class="tb" onclick={addTable} title="Rows and columns: type them, or paste from a spreadsheet">
            <svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="1.5" /><path d="M3 10h18M3 14.5h18M9 5v14" /></svg><span>Table</span>
          </button>
          <button class="tb" onclick={() => void addVideo()} title="A video file from this computer: it plays when it appears">
            <svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M10 9.5v5l4.5-2.5z" /></svg><span>Video</span>
          </button>
          <button class="tb" onclick={addChart}>
            <svg viewBox="0 0 24 24"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></svg><span>Chart</span>
          </button>
          <button class="tb" onclick={addPoll} title="The audience votes from their phones; the answers fill up on the slide">
            <svg viewBox="0 0 24 24"><path d="M4 6h10M4 12h16M4 18h7" /></svg><span>Poll</span>
          </button>
          <button class="tb" onclick={addLive} title="A camera, NDI feed or any layer, live on the slide">
            <svg viewBox="0 0 24 24"><rect x="3" y="6" width="13" height="12" rx="2" /><path d="M16 10l5-3v10l-5-3" /></svg><span>Live</span>
          </button>
          <span class="tb-sep"></span>
          <button class="tb" class:on={showRedesign} onclick={() => (showRedesign = !showRedesign)} title="Other designs for this slide">
            <svg viewBox="0 0 24 24"><rect x="3" y="4" width="8" height="7" rx="1" /><rect x="13" y="4" width="8" height="7" rx="1" /><rect x="3" y="13" width="8" height="7" rx="1" /><path d="M17 13v7M13.5 16.5h7" /></svg><span>Make it better</span>
          </button>
          <button class="tb" class:on={showCheck} onclick={() => (showCheck = !showCheck)} title="Check the presentation">
            <svg viewBox="0 0 24 24"><path d="M4 12l5 5L20 6" /></svg><span>Check{adviceCount ? ` · ${adviceCount}` : ''}</span>
          </button>
          <span class="tb-sep"></span>
          <button class="tb" onclick={() => (showTemplates = true)}>
            <svg viewBox="0 0 24 24"><rect x="3" y="3" width="8" height="8" rx="1" /><rect x="13" y="3" width="8" height="8" rx="1" /><rect x="3" y="13" width="8" height="8" rx="1" /><rect x="13" y="13" width="8" height="8" rx="1" /></svg><span>Templates</span>
          </button>
          <button class="tb" onclick={() => { selectedId = null; leftTab = 'deck'; }}>
            <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" /><path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor" stroke="none" /></svg><span>Theme</span>
          </button>
          <button class="tb" onclick={() => (showStage = true)} class:on={showStage} title="The screens in the room">
            <svg viewBox="0 0 24 24"><rect x="2" y="6" width="5" height="8" rx="1" /><rect x="8.5" y="4" width="7" height="11" rx="1" /><rect x="17" y="6" width="5" height="8" rx="1" /><path d="M3 20h18" /></svg><span>Stage</span>
          </button>
          <div class="tb-menu">
            <button class="tb" onclick={() => (showExportMenu = !showExportMenu)} class:on={showExportMenu} disabled={exporting} title={exportNote || 'Save as a web page, PDF or PowerPoint'}>
              <svg viewBox="0 0 24 24"><path d="M12 3v12M7 10l5 5 5-5" /><path d="M4 17v3h16v-3" /></svg><span>{exporting ? 'Exporting…' : 'Export'}</span>
            </button>
            {#if showExportMenu}
              <div class="menu-back" role="presentation" onpointerdown={() => (showExportMenu = false)}></div>
              <div class="menu" role="menu">
                <button role="menuitem" onclick={() => runExport('pdf')}>PDF</button>
                <button role="menuitem" onclick={() => runExport('pdf-notes')}>PDF with speaker notes</button>
                <button role="menuitem" onclick={() => runExport('pptx')}>PowerPoint (.pptx)</button>
                <button role="menuitem" onclick={() => runExport('html')}>Web page that plays anywhere (.html)</button>
              </div>
            {/if}
          </div>
          <div class="tb-menu">
            <button class="tb" onclick={() => (showRunMenu = !showRunMenu)} class:on={showRunMenu} title="Drive the talk from the show timeline or the VJ deck">
              <svg viewBox="0 0 24 24"><path d="M4 6h10M4 12h16M4 18h7" /><path d="M17 15l4 3-4 3z" /></svg><span>Run</span>
            </button>
            {#if showRunMenu}
              <div class="menu-back" role="presentation" onpointerdown={() => (showRunMenu = false)}></div>
              <div class="menu run-menu" role="menu">
                <button role="menuitem" onclick={() => void runFromTimeline()}><b>From the timeline</b><span>Each click becomes a cue at its time, so the talk can run with music, video or lights.</span></button>
                <button role="menuitem" onclick={() => void runFromVJ()}><b>As a live deck</b><span>Each slide becomes a pad on the VJ deck: jump anywhere, mix visuals over it.</span></button>
              </div>
            {/if}
          </div>
          {#if exportNote}<span class="tb-note" role="status">{exportNote}</span>{/if}
          {#if runNote}<span class="tb-note" role="status">{runNote}</span>{/if}
          <span class="tb-sep"></span>
          <button class="tb" onclick={() => restore(at - 1)} disabled={!canUndo} title="Undo (Ctrl+Z)">
            <svg viewBox="0 0 24 24"><path d="M9 14L4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></svg><span>Undo</span>
          </button>
          <button class="tb" onclick={() => restore(at + 1)} disabled={!canRedo} title="Redo (Ctrl+Shift+Z)">
            <svg viewBox="0 0 24 24"><path d="M15 14l5-5-5-5" /><path d="M20 9H10a6 6 0 0 0 0 12h3" /></svg><span>Redo</span>
          </button>
        </div>
        <div class="tb-right">
          <button class="tb" class:on={aiOpen} onclick={() => (aiOpen = !aiOpen)}>
            <svg viewBox="0 0 24 24"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" /><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" /></svg><span>Write with AI</span>
          </button>
          <button class="tb" onclick={() => playRequest++} disabled={playing}>
            <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" /><path d="M10 8.5v7l6-3.5z" fill="currentColor" /></svg><span>{playing ? 'Playing' : 'Play slide'}</span>
          </button>
          <button class="present" onclick={present}>
            <svg width="14" height="14" viewBox="0 0 24 24"><path d="M7 5v14l12-7z" fill="currentColor" /></svg>
            Present
          </button>
        </div>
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
        <aside class="de-strip">
          <DeckFilmstrip
            {deck}
            current={slideIndex}
            {version}
            onselect={selectSlide}
            onmove={moveSlide}
            onduplicate={duplicateAt}
            ondelete={deleteAt}
            onadd={() => (showLayouts = true)}
          />
        </aside>

        <main class="de-center">
          {#if showFind}
            <DeckFindBar {deck} onjump={jumpTo} onreplaced={() => changed()} onclose={() => (showFind = false)} />
          {/if}
          <DeckCanvas
            bind:deck
            bind:selectedId
            {slideIndex}
            {version}
            {playRequest}
            active={!overlayOpen && !aiOpen}
            onchange={changed}
            onplaying={(p) => (playing = p)}
            onshadererror={(m) => (previewError = m)}
          />
          <div class="notes" class:open={showNotes}>
            <button class="notes-head" onclick={() => (showNotes = !showNotes)}>
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d={showNotes ? 'M6 9l6 6 6-6' : 'M9 6l6 6-6 6'} /></svg>
              Speaker notes
            </button>
            {#if showNotes}
              <textarea rows="3" placeholder="What to say on this slide. Only you see these, on the presenter view." bind:value={slide.notes} oninput={changed}></textarea>
            {/if}
          </div>
        </main>

        <aside class="de-inspector" aria-label="Inspector">
          {#if selectedIndex >= 0}
            <div class="dk-tabs" role="tablist">
              <button role="tab" class:active={elementTab === 'format'} onclick={() => (elementTab = 'format')}>Format</button>
              <button role="tab" class:active={elementTab === 'animate'} onclick={() => (elementTab = 'animate')}>Animate</button>
            </div>
            {#if elementTab === 'format'}
              <DeckElementInspector {deck} part="format" bind:element={deck.slides[slideIndex].elements[selectedIndex]}
                onchange={changed} onremove={removeElement} ondeselect={() => (selectedId = null)} />
            {:else}
              <DeckElementInspector {deck} part="animation" bind:element={deck.slides[slideIndex].elements[selectedIndex]}
                onchange={changed} onremove={removeElement} ondeselect={() => (selectedId = null)} />
              <DeckAnimatePanel bind:slide={deck.slides[slideIndex]} {selectedId} onselect={(id) => (selectedId = id)} onplay={() => playRequest++} onchange={changed} />
            {/if}
          {:else}
            <div class="dk-tabs" role="tablist">
              <button role="tab" class:active={leftTab === 'slide'} onclick={() => (leftTab = 'slide')}>Slide</button>
              <button role="tab" class:active={leftTab === 'animate'} onclick={() => (leftTab = 'animate')}>Animate</button>
              <button role="tab" class:active={leftTab === 'deck'} onclick={() => (leftTab = 'deck')}>Deck</button>
            </div>
            {#if leftTab === 'slide'}
              <div class="dk-section">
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
                <label class="dk-field"><span>Transition</span>
                  <select value={slide.transition ?? 'fade'} onchange={(e) => { const v = (e.target as HTMLSelectElement).value as DeckTransition; if (slide) { if (v === 'fade') delete slide.transition; else slide.transition = v; changed(); playRequest++; } }}>
                    {#each DECK_TRANSITIONS as tr (tr.id)}<option value={tr.id}>{tr.name}</option>{/each}
                  </select>
                </label>
                {#if slide.transition === 'fly'}
                  <p class="dk-muted">Fly moves across the deck's map to this slide. The map's layout is under Design.</p>
                {/if}
                {#if slide.transition === 'magic'}
                  <p class="dk-muted">Magic move glides what this slide shares with the one before: duplicate a slide, then move, resize or restyle things on the copy.</p>
                {/if}
              </div>
              <div class="dk-section">
                <h3>Background</h3>
                <DeckBackdropPicker backdrop={slide.backdrop} theme={deck.theme} deckName={deck.name} allowInherit {previewError}
                  onchange={(b) => { if (slide) { if (b) slide.backdrop = b; else delete slide.backdrop; changed(); } }} />
              </div>
            {:else if leftTab === 'animate'}
              <DeckAnimatePanel bind:slide={deck.slides[slideIndex]} {selectedId} onselect={(id) => { selectedId = id; elementTab = 'animate'; }} onplay={() => playRequest++} onchange={changed} />
            {:else}
              <div class="dk-section">
                <h3>Stage</h3>
                <button class="stage-card" onclick={() => (showStage = true)}>
                  <StagePicture width={deck.aspect.width} height={deck.aspect.height} screens={deck.stage?.screens ?? [{ id: 'main', name: 'Screen', rect: { x: 0, y: 0, w: 1, h: 1 }, width: deck.aspect.width, height: deck.aspect.height }]} speakerMonitor={!!deck.stage?.speakerMonitor} />
                  <span class="stage-name">{deck.stage ? stageShape(deck.stage.shape).name : 'One screen'}</span>
                  <span class="dk-muted">{stageSummary(deck)} · Set up the room</span>
                </button>
                {#if !isMultiScreen(deck)}
                  <label class="dk-field"><span>Slide shape</span>
                    <select value={aspectLabel} onchange={(e) => setAspect((e.target as HTMLSelectElement).value)}>
                      {#if !aspectLabel}<option value="">{deck.aspect.width}×{deck.aspect.height}</option>{/if}
                      {#each ASPECTS as a}<option value={a.label}>{a.label}</option>{/each}
                    </select>
                  </label>
                {/if}
              </div>
              <DeckDesignPanel bind:deck {previewError} onchange={changed} />
              <DeckDataPanel bind:deck bind:slide={deck.slides[slideIndex]} onchange={changed} onselect={(id) => (selectedId = id)} />
            {/if}
          {/if}
        </aside>
      </div>

      {#if showLayouts}
        <DeckLayoutPicker {deck} onpick={addSlide} onclose={() => (showLayouts = false)} />
      {/if}
      {#if showTemplates}
        <DeckTemplateGallery aspect={deck.aspect} onpick={pickTemplate} onclose={() => (showTemplates = false)} />
      {/if}
      {#if showStage}
        <DeckStageSetup {deck} onapply={applyStageSetup} onclose={() => (showStage = false)} />
      {/if}
      {#if showRedesign}
        <DeckRedesignPicker {deck} {slideIndex} onpick={useRedesign} onclose={() => (showRedesign = false)} />
      {/if}
      {#if showCheck}
        <DeckCheckPanel {deck} {version} onshow={showAdvice} onfix={fixAdvice} onclose={() => (showCheck = false)} />
      {/if}
      {#if showWizard}
        <DeckWizard onfinish={finishWizard} ontemplates={() => { showWizard = false; showTemplates = true; }} onclose={() => (showWizard = false)} />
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
    padding: 14px;
    background: color-mix(in srgb, var(--ga-void, #0a0908) 82%, transparent);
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
    border-radius: 8px;
    box-shadow: 0 24px 80px rgba(0, 0, 0, 0.58);
    overflow: hidden;
    user-select: none;
  }
  .de-shell :global(input), .de-shell :global(textarea) { user-select: text; }
  .tb-bar { display: grid; grid-template-columns: minmax(220px, 1fr) auto minmax(220px, 1fr); align-items: center; gap: 12px; padding: 6px 12px; border-bottom: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07)); }
  .tb-left { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .tb-tools { display: flex; align-items: center; gap: 2px; }
  .tb-right { display: flex; align-items: center; justify-content: flex-end; gap: 4px; }
  .tb {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    min-width: 52px;
    padding: 5px 6px 4px;
    font: inherit;
    font-size: 11px;
    color: var(--ga-ink-1, #ada9a2);
    background: transparent;
    border: 1px solid transparent;
    border-radius: 6px;
    cursor: pointer;
  }
  .tb svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
  .tb:hover:not(:disabled), .tb.on { color: var(--ga-ink-0, #f2ede4); background: var(--ga-raise, #1b1915); }
  .tb:disabled { opacity: 0.35; cursor: default; }
  .tb-sep { width: 1px; height: 28px; margin: 0 6px; background: var(--ga-line-2, rgba(245, 236, 222, 0.13)); }
  .tb-menu { position: relative; }
  .run-menu { min-width: 280px; }
  .run-menu button { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; white-space: normal; text-align: left; }
  .run-menu span { font-size: 11.5px; color: var(--ga-ink-2, #89857e); }
  .shape-item { display: flex; align-items: center; gap: 8px; }
  .shape-item svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linejoin: round; stroke-linecap: round; }
  .tb-note { align-self: center; max-width: 260px; color: var(--ga-ink-1, #ada9a2); font-size: var(--ga-text-small, 0.92em); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .menu-back { position: fixed; inset: 0; z-index: 19; }
  .menu {
    position: absolute;
    z-index: 20;
    left: 0;
    top: calc(100% + 4px);
    min-width: 150px;
    display: flex;
    flex-direction: column;
    padding: 4px;
    background: var(--ga-faceplate-bg, var(--ga-panel, #100f0d));
    border: 1px solid var(--ga-line-3, rgba(245, 236, 222, 0.22));
    border-radius: 6px;
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.5);
  }
  .menu button { text-align: left; padding: 6px 10px; font: inherit; color: var(--ga-ink-1, #ada9a2); background: transparent; border: none; border-radius: 4px; cursor: pointer; }
  .menu button:hover { color: var(--ga-ink-0, #f2ede4); background: var(--ga-raise, #1b1915); }
  .present { display: flex; align-items: center; gap: 6px; margin-left: 6px; padding: 8px 16px; font: inherit; font-weight: 600; color: #fff; background: var(--ga-icon, #5278ff); border: none; border-radius: 6px; cursor: pointer; }
  .present:hover { filter: brightness(1.1); }
  .de-name {
    min-width: 0;
    width: 100%;
    max-width: 320px;
    font-size: var(--ga-text-heading) !important;
    font-weight: var(--ga-weight-title);
    background: transparent !important;
    border-color: transparent !important;
  }
  .de-name:hover, .de-name:focus { border-color: var(--ga-line-2, rgba(245, 236, 222, 0.13)) !important; outline: none; }
  .de-close { flex: 0 0 auto; width: 28px; height: 28px; display: inline-grid; place-items: center; padding: 0; color: var(--ga-ink-1, #ada9a2); background: transparent; border: 1px solid transparent; border-radius: var(--ga-r-hard, 5px); cursor: pointer; }
  .de-close:hover { color: var(--ga-ink-0, #f2ede4); background: var(--ga-raise, #26221c); }
  .de-ai { padding: 10px 14px; border-bottom: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07)); }
  .de-ai-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 8px; }

  .de-body { flex: 1; display: grid; grid-template-columns: 200px 1fr 300px; min-height: 0; }
  .de-strip { min-height: 0; border-right: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07)); background: color-mix(in srgb, var(--ga-void, #0a0908) 40%, transparent); }
  .de-center { position: relative; display: flex; flex-direction: column; gap: 10px; padding: 18px 18px 10px; min-width: 0; min-height: 0; background: color-mix(in srgb, var(--ga-void, #0a0908) 55%, transparent); }
  .notes { flex: 0 0 auto; }
  .notes-head { display: flex; align-items: center; gap: 6px; padding: 2px 0; font: inherit; font-size: 12px; color: var(--ga-ink-2, #89857e); background: none; border: none; cursor: pointer; }
  .notes textarea { margin-top: 4px; }
  .de-inspector { padding: 12px 14px; overflow-y: auto; border-left: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07)); }
  .stage-card { display: flex; flex-direction: column; gap: 3px; width: 100%; margin: 0 0 10px; padding: 10px; text-align: left; font: inherit; color: inherit; background: var(--ga-well, #0b0a09); border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); border-radius: var(--ga-r-hard, 5px); cursor: pointer; }
  .stage-card:hover { border-color: var(--ga-icon, #5278ff); }
  .stage-name { color: var(--ga-ink-0, #f2ede4); font-weight: var(--ga-weight-title); }
</style>
