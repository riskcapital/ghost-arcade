/**
 * Live windows on slides: where each live layer goes for a deck's step.
 *
 * A live element names a project layer (a camera, NDI, a video, a shader).
 * While its slide is up, from its click on, that layer is placed over the
 * element's spot on the stage, above the deck; otherwise it is hidden. The
 * layer is the real thing (full quality, its own effects and masks), not a
 * copy drawn into the slide.
 */
import type { DeckLiveElement, DeckRect, DeckStep, DeckTransition, PresentationDeck } from './deckTypes';

/** Corners as the layers use them: 0..1 of the output, y up. */
export interface LiveCorners {
  topLeft: { x: number; y: number };
  topRight: { x: number; y: number };
  bottomLeft: { x: number; y: number };
  bottomRight: { x: number; y: number };
}

export interface LivePlacement {
  layerId: string;
  /** On the slide now, from its click on. */
  show: boolean;
  /** Where on the slide (0..1, y down). */
  rect: DeckRect;
}

/** How long each slide transition runs in the page (ms), so a live layer appears as it ends. */
export const TRANSITION_LENGTH_MS: Record<DeckTransition, number> = {
  none: 0, fade: 650, dissolve: 900, push: 850, zoom: 950, 'light-sweep': 1200, magic: 1000, fly: 1700,
};
export const OVERVIEW_LENGTH_MS = 1300;

/** Every live element of the deck. */
export function liveElements(deck: PresentationDeck): { slide: number; element: DeckLiveElement }[] {
  const out: { slide: number; element: DeckLiveElement }[] = [];
  deck.slides.forEach((s, slide) => {
    for (const e of s.elements) if (e.kind === 'live' && e.layerId) out.push({ slide, element: e });
  });
  return out;
}

/**
 * What each live layer does at a step. A layer used on several slides goes
 * where the current slide wants it; in the overview, every one is hidden
 * (the slides are small cards on the map then).
 */
export function livePlacements(deck: PresentationDeck, step: DeckStep, overview = false): LivePlacement[] {
  const byLayer = new Map<string, LivePlacement>();
  for (const { slide, element } of liveElements(deck)) {
    const show = !overview && slide === step.slide && element.build <= step.build;
    const have = byLayer.get(element.layerId!);
    if (!have || (show && !have.show) || (!have.show && slide === step.slide)) {
      byLayer.set(element.layerId!, { layerId: element.layerId!, show, rect: element.rect });
    }
  }
  return [...byLayer.values()];
}

/**
 * A spot on the slide as layer corners, through the corners of the deck's own
 * layer (a deck pinned or warped by hand carries its live windows with it).
 */
export function liveCorners(rect: DeckRect, deckCorners: LiveCorners): LiveCorners {
  const at = (u: number, v: number) => {
    const top = { x: deckCorners.topLeft.x + (deckCorners.topRight.x - deckCorners.topLeft.x) * u, y: deckCorners.topLeft.y + (deckCorners.topRight.y - deckCorners.topLeft.y) * u };
    const bottom = { x: deckCorners.bottomLeft.x + (deckCorners.bottomRight.x - deckCorners.bottomLeft.x) * u, y: deckCorners.bottomLeft.y + (deckCorners.bottomRight.y - deckCorners.bottomLeft.y) * u };
    return { x: top.x + (bottom.x - top.x) * v, y: top.y + (bottom.y - top.y) * v };
  };
  return {
    topLeft: at(rect.x, rect.y),
    topRight: at(rect.x + rect.w, rect.y),
    bottomLeft: at(rect.x, rect.y + rect.h),
    bottomRight: at(rect.x + rect.w, rect.y + rect.h),
  };
}

/** The whole output, as corners. */
export const FULL_CORNERS: LiveCorners = {
  topLeft: { x: 0, y: 1 }, topRight: { x: 1, y: 1 }, bottomLeft: { x: 0, y: 0 }, bottomRight: { x: 1, y: 0 },
};
