/**
 * A deck on a layer.
 *
 * The layer's source is a web page (deckPage.ts) with two controls, `slide`
 * and `build`. Editing the deck rebuilds the page; moving through it only
 * changes the controls, which reach the running page without a reload.
 */
import { get, writable } from 'svelte/store';
import { project } from '../stores/layers';
import { updateJSAnimationParams } from '../renderer/js-animation';
import type { Layer, MediaSource } from '../types';
import { createDeck } from './deckLayouts';
import { buildDeckPage } from './deckPage';
import { deckFontsLoaded, loadDeckFonts } from './deckFonts';
import { clampStep, nextStep, previousStep } from './deckSteps';
import type { DeckStep, PresentationDeck } from './deckTypes';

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

/** The layer source that plays a deck at a step. */
export function deckSource(deck: PresentationDeck, step: DeckStep, sourceId: string): MediaSource {
  const at = clampStep(deck, step);
  return {
    id: sourceId,
    type: 'threejs',
    src: 'js-animation',
    name: deck.name,
    presenterDeck: deck,
    jsAnimation: {
      animationType: 'threejs',
      htmlCode: buildDeckPage(deck),
      params: [
        { name: 'slide', type: 'number', default: 0, min: 0, max: Math.max(0, deck.slides.length - 1), label: 'Slide' },
        { name: 'build', type: 'number', default: 0, min: 0, max: 40, label: 'Build' },
      ],
      paramValues: { slide: at.slide, build: at.build },
    },
  };
}

function newSourceId(layerId: string): string {
  return `deck-${layerId}-${Date.now().toString(36)}`;
}

/** The project's output shape, for a new deck. */
export function projectAspect(): { width: number; height: number } | undefined {
  const $project = get(project);
  return $project.width > 0 && $project.height > 0 ? { width: $project.width, height: $project.height } : undefined;
}

/** A new layer with a deck (a starter deck when none is given). Returns its id. */
export function addDeckLayer(name = 'Presentation', deck?: PresentationDeck): string | undefined {
  const layerId = project.addLayer(deck?.name ?? name, 'media');
  if (!layerId) return undefined;
  const start = deck ?? createDeck(name, projectAspect());
  project.setLayerSource(layerId, deckSource(start, { slide: 0, build: 0 }, newSourceId(layerId)));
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
  const step = deckStepOfLayer(layer);
  // The source id stays the same so the page host keeps its window.
  const sourceId = layer.source?.presenterDeck && layer.source.id ? layer.source.id : newSourceId(layerId);
  project.setLayerSource(layerId, deckSource(deck, step, sourceId), { history: options.history ?? true, gesture: `deck-edit:${layerId}` });
  rebuildWhenFontsArrive(layerId);
}

/** Move a deck layer to a step. */
export function setDeckStep(layerId: string, step: DeckStep): DeckStep | null {
  const layer = findLayer(layerId);
  const deck = deckOfLayer(layer);
  if (!layer?.source?.jsAnimation || !deck) return null;
  const at = clampStep(deck, step);
  project.setLayerSource(layerId, {
    ...layer.source,
    jsAnimation: { ...layer.source.jsAnimation, paramValues: { ...(layer.source.jsAnimation.paramValues ?? {}), slide: at.slide, build: at.build } },
  }, { history: false });
  updateJSAnimationParams(layer.source.id, { slide: at.slide, build: at.build });
  return at;
}

export function advanceDeck(layerId: string, direction: 1 | -1): DeckStep | null {
  const layer = findLayer(layerId);
  const deck = deckOfLayer(layer);
  if (!deck) return null;
  const current = deckStepOfLayer(layer);
  return setDeckStep(layerId, direction > 0 ? nextStep(deck, current) : previousStep(deck, current));
}

/** Deck layers in the project, top first. */
export function deckLayers(): Layer[] {
  return get(project).layers.filter(isDeckLayer);
}
