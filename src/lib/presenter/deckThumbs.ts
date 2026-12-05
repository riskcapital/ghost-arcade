/**
 * Slide thumbnails for the editor: each is a tiny page of one slide, fully
 * built, over a still of its background. No WebGL per thumbnail, so a long
 * deck's filmstrip stays cheap. Pages and stills are cached until the slide
 * or the theme changes.
 */
import { backdropKey, buildDeckPage, slideBackdrop } from './deckPage';
import { deckFontsLoaded } from './deckFonts';
import { backdropThumbnail, deckShader } from './deckShaders';
import type { DeckBackdrop, PresentationDeck } from './deckTypes';

const stills = new Map<string, string | null>();
const pages = new Map<string, string>();

function backdropCode(b: DeckBackdrop): string | null {
  if (b.kind === 'solid') return null;
  if (b.kind === 'gradient') return deckShader('gradient')?.code ?? null;
  if (b.shader === 'custom') return b.code ?? null;
  return deckShader(b.shader)?.code ?? null;
}

/** A still of a slide's background, sized for thumbnails. */
export function slideBackdropStill(deck: PresentationDeck, index: number): string | null {
  const slide = deck.slides[index];
  if (!slide) return null;
  const b = slideBackdrop(deck, slide);
  const code = backdropCode(b);
  const fill = slide.background ?? deck.theme.background;
  if (!code || fill === 'transparent') return null;
  const t = deck.theme;
  const key = `${backdropKey(b)}|${fill}|${t.ink}|${t.accent}|${t.accent2}|${b.intensity}|${b.vignette}|${b.grain}|${deck.aspect.width}x${deck.aspect.height}`;
  if (!stills.has(key)) {
    const w = 320;
    const h = Math.max(40, Math.round(w * deck.aspect.height / deck.aspect.width));
    stills.set(key, backdropThumbnail(code, { bg: fill, ink: t.ink, accent: t.accent, accent2: t.accent2 }, w, h, 6, { intensity: b.intensity, vignette: b.vignette, grain: b.grain }));
    if (stills.size > 200) stills.delete(stills.keys().next().value as string);
  }
  return stills.get(key) ?? null;
}

/** A still of a slide's background at a size for export (not kept). */
export function slideBackdropStillAt(deck: PresentationDeck, index: number, width: number): string | null {
  const slide = deck.slides[index];
  if (!slide) return null;
  const b = slideBackdrop(deck, slide);
  const code = backdropCode(b);
  const fill = slide.background ?? deck.theme.background;
  if (!code || fill === 'transparent') return null;
  const t = deck.theme;
  const h = Math.max(40, Math.round(width * deck.aspect.height / deck.aspect.width));
  return backdropThumbnail(code, { bg: fill, ink: t.ink, accent: t.accent, accent2: t.accent2 }, width, h, 6, { intensity: b.intensity, vignette: b.vignette, grain: b.grain });
}

/** The page for one slide's thumbnail. */
export function slideThumbPage(deck: PresentationDeck, index: number, build?: number): string {
  const slide = deck.slides[index];
  const image = slideBackdropStill(deck, index);
  // Pages built before the typefaces were read are built again once they are.
  const key = JSON.stringify([slide, deck.theme, deck.aspect, image ? image.length + image.slice(-40) : null, build ?? null, deckFontsLoaded()]);
  let page = pages.get(key);
  if (!page) {
    page = buildDeckPage(deck, { thumbnail: { slide: index, image, build } });
    pages.set(key, page);
    if (pages.size > 300) pages.delete(pages.keys().next().value as string);
  }
  return page;
}

/** Let go of every cached thumbnail (the editor closed). */
export function clearDeckThumbs(): void {
  stills.clear();
  pages.clear();
}
