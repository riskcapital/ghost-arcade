/**
 * A deck on a layer.
 *
 * The layer's source is a web page (deckPage.ts) with two controls, `slide`
 * and `build`. Editing the deck rebuilds the page; moving through it only
 * changes the controls, which reach the running page without a reload.
 *
 * A deck on a stage of several screens is drawn by one page per screen (one
 * page could not draw 5760 pixels sharply). The deck's own layer draws the
 * first screen; a part layer per other screen draws the rest. Each is placed
 * over its screen's part of the canvas, and every step reaches all of them.
 */
import { get, writable } from 'svelte/store';
import { setDeckRunner } from '../show/deckBridge';
import { project } from '../stores/layers';
import { updateJSAnimationParams } from '../renderer/js-animation';
import { createDefaultCorners, type Layer, type MediaSource, type WarpCorners } from '../types';
import { createDeck } from './deckLayouts';
import { buildDeckPage, deckLiveUpdate } from './deckPage';
import { invoke, isDesktopApp } from '../bridge';
import { deckFontsLoaded, loadDeckFonts } from './deckFonts';
import { clampStep, nextStep, previousStep } from './deckSteps';
import { isMultiScreen, stageParts, type StagePart } from './deckStage';
import type { DeckRect, DeckStep, PresentationDeck } from './deckTypes';
import { FULL_CORNERS, liveCorners, livePlacements, OVERVIEW_LENGTH_MS, TRANSITION_LENGTH_MS } from './deckLive';

/** The deck layer open in the deck editor. */
export const deckEditorLayerId = writable<string | null>(null);
/** Open the editor on its template gallery (a deck just added). */
export const deckEditorStartWithTemplates = writable(false);

// Read the bundled fonts early so the first page built carries them.
void loadDeckFonts();
/** The deck layer being presented: the clicker and arrow keys move it. */
export const presentingLayerId = writable<string | null>(null);

export function deckOfLayer(layer: Layer | null | undefined): PresentationDeck | null {
  return layer?.source?.presenterDeck ?? null;
}

export function isDeckLayer(layer: Layer | null | undefined): boolean {
  return !!deckOfLayer(layer);
}

export function deckStepOfLayer(layer: Layer | null | undefined): DeckStep {
  const deck = deckOfLayer(layer);
  const values = layer?.source?.jsAnimation?.paramValues ?? {};
  const step = { slide: Number(values.slide) || 0, build: Number(values.build) || 0 };
  return deck ? clampStep(deck, step) : step;
}

function findLayer(layerId: string): Layer | null {
  return get(project).layers.find((l) => l.id === layerId) ?? null;
}

/** Set while this module changes layers itself, so its tidy-up below stays out. */
let tidying = false;

/** Where one page of a stage draws, and the clock its backgrounds share. */
interface PagePart { part: StagePart; epoch: number }

/** The layer source that plays a deck at a step (or one screen of it). */
export function deckSource(deck: PresentationDeck, step: DeckStep, sourceId: string, part?: PagePart, partOf?: string): MediaSource {
  const at = clampStep(deck, step);
  return {
    id: sourceId,
    type: 'threejs',
    src: 'js-animation',
    name: part && partOf ? `${deck.name} · ${part.part.name}` : deck.name,
    ...(partOf && part ? { presenterPart: { deckLayerId: partOf, part: part.part.id } } : { presenterDeck: deck }),
    jsAnimation: {
      animationType: 'threejs',
      htmlCode: buildDeckPage(deck, part ? { view: { rect: part.part.rect, epoch: part.epoch } } : {}),
      params: [
        { name: 'slide', type: 'number', default: 0, min: 0, max: Math.max(0, deck.slides.length - 1), label: 'Slide' },
        { name: 'build', type: 'number', default: 0, min: 0, max: 40, label: 'Build' },
      ],
      paramValues: { slide: at.slide, build: at.build },
      ...(part ? { pageSize: { width: part.part.width, height: part.part.height } } : {}),
    },
  };
}

/** Layer corners (0..1, y up) covering a stage rect (0..1, y down). */
export function cornersOfRect(r: DeckRect): WarpCorners {
  return {
    topLeft: { x: r.x, y: 1 - r.y },
    topRight: { x: r.x + r.w, y: 1 - r.y },
    bottomLeft: { x: r.x, y: 1 - (r.y + r.h) },
    bottomRight: { x: r.x + r.w, y: 1 - (r.y + r.h) },
  };
}

/**
 * More than one page draws this deck: a stage of several screens, or one too
 * wide for one page. Only a deck set up for a stage (whose canvas stage setup
 * sized to match); any other deck is one page, letterboxed as before.
 */
function drawnInParts(deck: PresentationDeck): boolean {
  return !!deck.stage && (isMultiScreen(deck) || stageParts(deck).length > 1);
}

/** The layers drawing the other screens of a deck layer's stage. */
export function deckPartLayers(deckLayerId: string): Layer[] {
  return get(project).layers.filter((l) => l.source?.presenterPart?.deckLayerId === deckLayerId);
}

/**
 * Put a deck on its layer and on one part layer per other screen, each over
 * its screen's part of the canvas. A one-screen deck has no part layers.
 */
function placeDeck(layerId: string, deck: PresentationDeck, step: DeckStep, history: boolean): void {
  const was = tidying;
  tidying = true;
  try {
    placeDeckLayers(layerId, deck, step, history);
  } finally {
    tidying = was;
  }
  syncLiveLayers(layerId);
}

function placeDeckLayers(layerId: string, deck: PresentationDeck, step: DeckStep, history: boolean): void {
  const layer = findLayer(layerId);
  if (!layer) return;
  const gesture = `deck-edit:${layerId}`;
  // The source id stays the same so the page host keeps its window.
  const sourceId = layer.source?.presenterDeck && layer.source.id ? layer.source.id : newSourceId(layerId);
  const existing = deckPartLayers(layerId);
  const parts = drawnInParts(deck) ? stageParts(deck).map((p) => ({ ...p, rect: bleed(p.rect, deck), screenRect: p.rect })) : [];
  // Layers are placed over their screens only when the stage changed (or a
  // layer is new): a corner pin or warp mapped by hand stays as it was.
  const before = layer.source?.presenterDeck;
  const restaged = !before || !layer.source?.jsAnimation?.pageSize || stageKey(before) !== stageKey(deck);
  if (parts.length === 0) {
    const wasStaged = !!layer.source?.jsAnimation?.pageSize;
    project.setLayerSource(layerId, live(deckSource(deck, step, sourceId), deck), { history, gesture });
    if (wasStaged) project.setCorners(layerId, createDefaultCorners());
    for (const l of existing) project.removeLayer(l.id);
    return;
  }
  const epoch = Date.now();
  project.setLayerSource(layerId, live(deckSource(deck, step, sourceId, { part: parts[0], epoch }), deck, parts[0], layerId), { history, gesture });
  if (restaged || autoPlaced(layer, parts[0])) project.setCorners(layerId, cornersOfRect(parts[0].rect));
  const byPart = new Map(existing.map((l) => [l.source!.presenterPart!.part, l]));
  let added = false;
  for (const part of parts.slice(1)) {
    const partLayer = byPart.get(part.id);
    byPart.delete(part.id);
    const partId = partLayer?.id ?? project.addLayer(`${deck.name} · ${part.name}`, 'media');
    if (!partId) continue;
    if (!partLayer) added = true;
    const partSourceId = partLayer?.source?.id ?? newSourceId(partId);
    project.setLayerSource(partId, live(deckSource(deck, step, partSourceId, { part, epoch }, layerId), deck, part, layerId), { history, gesture });
    if (restaged || !partLayer || autoPlaced(partLayer, part)) {
      project.setCorners(partId, cornersOfRect(part.rect));
      // A new screen layer looks like the deck's own.
      if (!partLayer) project.updateLayer(partId, { visible: layer.visible, opacity: layer.opacity, blendMode: layer.blendMode }, { history: false });
    }
  }
  for (const l of byPart.values()) project.removeLayer(l.id);
  // Adding a layer selects it; the deck's own layer stays the one selected.
  if (added) project.selectLayer(layerId);
}

/**
 * A deck page takes its edits live. Its key stays the same while the page is
 * the same page (its source, and its part of the stage), so an edit reaches
 * the running page as a message: the backgrounds keep moving, nothing reloads.
 * The screens of a stage are one frame group, sent to the core together.
 */
function live(source: MediaSource, deck: PresentationDeck, part?: StagePart, group?: string): MediaSource {
  const js = source.jsAnimation!;
  const liveKey = `deck:${source.id}:${part ? `${part.id}:${JSON.stringify(part.rect)}` : 'main'}`;
  sendDeckEdit(source.id, deck, js.htmlCode);
  return { ...source, jsAnimation: { ...js, liveKey, ...(part && group ? { hostGroup: `deck-group:${group}` } : {}) } };
}

/** The running page (if it is open) gets the edited deck at once, and its new text for a later reload. */
function sendDeckEdit(sourceId: string, deck: PresentationDeck, html: string): void {
  if (!isDesktopApp) return;
  void invoke('js_source_message', {
    id: sourceId,
    html,
    message: { ghostDeckLoad: { ...deckLiveUpdate(deck), instant: true } },
  }).catch(() => {});
}

/**
 * True when a layer sits exactly where the app put it (over its part, with
 * or without the bleed), not where someone mapped it by hand: it can be
 * placed again.
 */
function autoPlaced(layer: Layer, part: { rect: DeckRect; screenRect: DeckRect }): boolean {
  const c = layer.corners;
  if (!c) return true;
  const same = (r: DeckRect) => {
    const w = cornersOfRect(r);
    return (['topLeft', 'topRight', 'bottomLeft', 'bottomRight'] as const).every((k) => Math.abs(c[k].x - w[k].x) < 1e-6 && Math.abs(c[k].y - w[k].y) < 1e-6);
  };
  return !same(part.rect) && same(part.screenRect);
}

/**
 * Each part drawn a pixel and a half past its edges (inside the stage), so
 * neighbouring parts overlap: they draw the same picture there, and the soft
 * edge of one layer never shows the dark behind it as a line at the join.
 */
function bleed(r: DeckRect, deck: PresentationDeck): DeckRect {
  const dx = 1.5 / Math.max(1, deck.aspect.width);
  const dy = 1.5 / Math.max(1, deck.aspect.height);
  const x0 = Math.max(0, r.x - dx), y0 = Math.max(0, r.y - dy);
  const x1 = Math.min(1, r.x + r.w + dx), y1 = Math.min(1, r.y + r.h + dy);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Where a deck's screens are: when this changes, its layers are placed again. */
function stageKey(deck: PresentationDeck): string {
  return JSON.stringify([deck.aspect, deck.stage?.screens.map((s) => [s.id, s.rect, s.width, s.height]) ?? null]);
}

function newSourceId(layerId: string): string {
  return `deck-${layerId}-${Date.now().toString(36)}`;
}

/** The project's output shape, for a new deck. */
export function projectAspect(): { width: number; height: number } | undefined {
  const $project = get(project);
  if (!($project.width > 0 && $project.height > 0)) return undefined;
  // A canvas sized for a stage of several screens is not one slide's shape:
  // a new deck starts at 16:9 and goes on the stage with Stage setup.
  if ($project.width / $project.height > 2.2) return undefined;
  return { width: $project.width, height: $project.height };
}

/** A new layer with a deck (a starter deck when none is given). Returns its id. */
export function addDeckLayer(name = 'Presentation', deck?: PresentationDeck): string | undefined {
  const layerId = project.addLayer(deck?.name ?? name, 'media');
  if (!layerId) return undefined;
  const start = deck ?? createDeck(name, projectAspect());
  placeDeck(layerId, start, { slide: 0, build: 0 }, true);
  rebuildWhenFontsArrive(layerId);
  return layerId;
}

/** A page built before the font files were read uses system faces; build it again once they are. */
function rebuildWhenFontsArrive(layerId: string) {
  if (deckFontsLoaded()) return;
  void loadDeckFonts().then(() => {
    const layer = findLayer(layerId);
    const deck = deckOfLayer(layer);
    if (deck && deckFontsLoaded()) setLayerDeck(layerId, deck, { history: false });
  });
}

/** Turn a layer into a deck layer (or replace its deck). */
export function setLayerDeck(layerId: string, deck: PresentationDeck, options: { history?: boolean } = {}): void {
  const layer = findLayer(layerId);
  if (!layer) return;
  placeDeck(layerId, deck, deckStepOfLayer(layer), options.history ?? true);
  rebuildWhenFontsArrive(layerId);
}

/** Move a deck layer to a step. */
export function setDeckStep(layerId: string, step: DeckStep): DeckStep | null {
  const layer = findLayer(layerId);
  const deck = deckOfLayer(layer);
  if (!layer?.source?.jsAnimation || !deck) return null;
  const at = clampStep(deck, step);
  const before = deckStepOfLayer(layer);
  // Every screen's page moves on the same frame.
  for (const l of [layer, ...deckPartLayers(layerId)]) {
    if (!l.source?.jsAnimation) continue;
    project.setLayerSource(l.id, {
      ...l.source,
      jsAnimation: { ...l.source.jsAnimation, paramValues: { ...(l.source.jsAnimation.paramValues ?? {}), slide: at.slide, build: at.build } },
    }, { history: false });
    updateJSAnimationParams(l.source.id, { slide: at.slide, build: at.build });
  }
  // A live window on the new slide appears as the slide's transition ends
  // (going back, the transition is the one of the slide being left).
  const via = at.slide > before.slide ? deck.slides[at.slide] : at.slide < before.slide ? deck.slides[before.slide] : null;
  syncLiveLayers(layerId, via ? TRANSITION_LENGTH_MS[via.transition ?? 'fade'] : 0);
  return at;
}

export function advanceDeck(layerId: string, direction: 1 | -1): DeckStep | null {
  const layer = findLayer(layerId);
  const deck = deckOfLayer(layer);
  if (!deck) return null;
  const current = deckStepOfLayer(layer);
  const at = setDeckStep(layerId, direction > 0 ? nextStep(deck, current) : previousStep(deck, current));
  // From the overview, the next click flies down to the slide.
  if (deckOverviewOf(layer)) setDeckOverview(layerId, false);
  return at;
}

/**
 * A deck moved from outside the presenter: a timeline cue, a VJ pad, a show
 * control (MIDI, OSC, a phone). 'go' is to a slide (1-based) and click; next
 * and back are one step. A cue that names a deck no longer in the project does
 * nothing.
 */
export function runDeckStep(layerId: string, op: 'go' | 'next' | 'back', slide = 1, build = 0): DeckStep | null {
  if (!layerId || !deckOfLayer(findLayer(layerId))) return null;
  if (op === 'next') return advanceDeck(layerId, 1);
  if (op === 'back') return advanceDeck(layerId, -1);
  const at = setDeckStep(layerId, { slide: Math.max(0, Math.round(slide) - 1), build: Math.max(0, Math.round(build)) });
  if (deckOverviewOf(findLayer(layerId))) setDeckOverview(layerId, false);
  return at;
}

// Show control (cues, MIDI, OSC, phones, zones, VJ pads) moves decks through this.
setDeckRunner({
  step: (layerId, op, slide, build) => !!runDeckStep(layerId, op, slide, build),
  defaultDeck: () => {
    const presenting = get(presentingLayerId);
    if (presenting) return presenting;
    const decks = deckLayerChoices();
    return decks.length === 1 ? decks[0].id : '';
  },
});

/** Every deck in the project, for pickers: its layer and its name. */
export function deckLayerChoices(): { id: string; name: string; slides: number }[] {
  return get(project).layers
    .filter((l) => isDeckLayer(l) && !l.source?.presenterPart)
    .map((l) => ({ id: l.id, name: deckOfLayer(l)?.name || l.name || 'Presentation', slides: deckOfLayer(l)?.slides.length ?? 0 }));
}

/** Whether a deck layer is showing the overview of its map. */
export function deckOverviewOf(layer: Layer | null | undefined): boolean {
  return Number(layer?.source?.jsAnimation?.paramValues?.overview) > 0.5;
}

/**
 * Pull back to the overview of the deck's map (every slide where it sits), or
 * fly back down to the slide. Every screen's page moves together.
 */
export function setDeckOverview(layerId: string, on: boolean): void {
  const layer = findLayer(layerId);
  if (!layer?.source?.jsAnimation || !deckOfLayer(layer)) return;
  const value = on ? 1 : 0;
  for (const l of [layer, ...deckPartLayers(layerId)]) {
    if (!l.source?.jsAnimation) continue;
    project.setLayerSource(l.id, {
      ...l.source,
      jsAnimation: { ...l.source.jsAnimation, paramValues: { ...(l.source.jsAnimation.paramValues ?? {}), overview: value } },
    }, { history: false });
    updateJSAnimationParams(l.source.id, { overview: value });
  }
  syncLiveLayers(layerId, on ? 0 : OVERVIEW_LENGTH_MS);
}

const liveTimers = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * Put each live layer a deck uses where the deck's step wants it: over its
 * window on the current slide (from its click on), hidden otherwise. Hiding
 * is at once; showing can wait for a transition to finish (delayMs).
 */
export function syncLiveLayers(layerId: string, delayMs = 0): void {
  const pending = liveTimers.get(layerId);
  if (pending) { clearTimeout(pending); liveTimers.delete(layerId); }
  const layer = findLayer(layerId);
  const deck = deckOfLayer(layer);
  if (!layer || !deck) return;
  const placements = livePlacements(deck, deckStepOfLayer(layer), deckOverviewOf(layer));
  if (!placements.length) return;
  // A stage's canvas is the project's; a single deck carries its windows
  // wherever its own layer is pinned.
  const frame = drawnInParts(deck) ? FULL_CORNERS : (layer.corners ?? FULL_CORNERS);
  const apply = (show: boolean) => {
    for (const p of placements) {
      if (p.show !== show) continue;
      const target = findLayer(p.layerId);
      if (!target || target.id === layerId || target.source?.presenterDeck || target.source?.presenterPart) continue;
      if (show) project.setCorners(target.id, liveCorners(p.rect, frame) as WarpCorners);
      if (target.visible !== show) project.updateLayer(target.id, { visible: show }, { history: false });
    }
  };
  apply(false);
  if (delayMs > 0) liveTimers.set(layerId, setTimeout(() => { liveTimers.delete(layerId); apply(true); }, delayMs));
  else apply(true);
}

/** A message to every page drawing a deck (its own and its screens'), e.g. a poll's counts. */
export function sendDeckMessage(layerId: string, message: unknown): void {
  if (!isDesktopApp) return;
  for (const l of [findLayer(layerId), ...deckPartLayers(layerId)]) {
    if (!l?.source?.id) continue;
    void invoke('js_source_message', { id: l.source.id, message }).catch(() => {});
  }
}

/** Layers a live window can show: anything in the project but decks. */
export function liveLayerChoices(): { id: string; name: string }[] {
  return get(project).layers
    .filter((l) => l.type !== 'group' && !l.source?.presenterDeck && !l.source?.presenterPart)
    .map((l) => ({ id: l.id, name: l.name }));
}

/** A layer chosen for a live window goes above the deck, so it shows over the slide. */
export function liftAboveDeck(deckLayerId: string, liveLayerId: string): void {
  const layers = get(project).layers;
  const deckAt = layers.findIndex((l) => l.id === deckLayerId);
  const liveAt = layers.findIndex((l) => l.id === liveLayerId);
  // Top first: a higher index is further down.
  if (deckAt >= 0 && liveAt > deckAt) project.reorderLayers(liveAt, deckAt);
}

/** Deck layers in the project, top first. */
export function deckLayers(): Layer[] {
  return get(project).layers.filter(isDeckLayer);
}

// Keep part layers with their deck: a part whose deck layer was deleted goes
// too, and a deck brought back (undo) gets its screens back.
project.subscribe(($project) => {
  if (tidying) return;
  const ids = new Set($project.layers.map((l) => l.id));
  const orphans = $project.layers.filter((l) => l.source?.presenterPart && !ids.has(l.source.presenterPart.deckLayerId)).map((l) => l.id);
  const short: string[] = [];
  const follow: { id: string; updates: Partial<Layer> }[] = [];
  for (const l of $project.layers) {
    const deck = l.source?.presenterDeck;
    if (!deck) continue;
    if (!drawnInParts(deck)) {
      // Pages are not saved with the project: build them on open.
      if (!l.source?.jsAnimation?.htmlCode) short.push(l.id);
      continue;
    }
    const want = stageParts(deck).length - 1;
    const mine = $project.layers.filter((p) => p.source?.presenterPart?.deckLayerId === l.id);
    // Pages are not saved with the project: build them on open.
    const unbuilt = !l.source?.jsAnimation?.htmlCode || mine.some((p) => !p.source?.jsAnimation?.htmlCode);
    if (mine.length !== want || unbuilt) short.push(l.id);
    // The other screens show and hide, fade and blend with the deck's layer.
    for (const p of mine) {
      if (p.visible !== l.visible || p.opacity !== l.opacity || p.blendMode !== l.blendMode) {
        follow.push({ id: p.id, updates: { visible: l.visible, opacity: l.opacity, blendMode: l.blendMode } });
      }
    }
  }
  if (!orphans.length && !short.length && !follow.length) return;
  queueMicrotask(() => {
    if (tidying) return;
    tidying = true;
    try {
      for (const id of orphans) if (findLayer(id)) project.removeLayer(id);
      for (const f of follow) if (findLayer(f.id)) project.updateLayer(f.id, f.updates, { history: false });
      for (const id of short) {
        const layer = findLayer(id);
        const deck = deckOfLayer(layer);
        if (deck) placeDeck(id, deck, deckStepOfLayer(layer), false);
      }
    } finally {
      tidying = false;
    }
  });
});
