/**
 * Writing and changing decks, and designing background shaders, with an AI
 * model: the in-app AI boxes (the provider and key from Settings → AI) and
 * the MCP tools share the same descriptions, so a model sees the same rules
 * either way.
 *
 * A model hands back a whole deck as JSON, or a shader's GLSL. Decks go
 * through normalizeDeck and shaders are compiled before they are used, so a
 * bad reply can only ever produce something the page can draw.
 */
import { completeWithAI, type AIProvider } from '../api/ai-client';
import { normalizeDeck, type DeckNormalizeResult } from './deckNormalize';
import { BACKDROP_SHADER_GUIDE, DECK_SHADERS, checkBackdropShader } from './deckShaders';
import { DECK_FONTS } from './deckFonts';
import { PLACEHOLDER_IMAGE } from './deckLayouts';
import type { DeckTheme, PresentationDeck } from './deckTypes';
import { fillIconDrawings, iconsByName } from './deckIcons';

/** The deck format, written for a model. */
export const DECK_FORMAT_GUIDE = `A deck is JSON:
{
  "name": string,
  "aspect": { "width": 1920, "height": 1080 },
  "theme": { "id": string, "name": string, "background": "#rrggbb" or "transparent", "ink": "#rrggbb", "inkMuted": "#rrggbb", "accent": "#rrggbb", "accent2": "#rrggbb", "displayFont": font, "bodyFont": font, "backdrop": backdrop },
  "slides": [ { "layout": layout, "notes": "what the presenter says; never shown", "background": optional "#rrggbb"/"transparent", "backdrop": optional backdrop for this slide, "elements": [ element, ... ] } ]
}
font: ${DECK_FONTS.map((f) => `"${f.id}" (${f.name})`).join(', ')}.
layout: "title" | "section" | "statement" | "bullets" | "agenda" | "split" | "image-left" | "image-full" | "kpi" | "kpi-row" | "chart" | "chart-insight" | "quote" | "blank" (a label; positions come from each element's rect).
backdrop: { "kind": "solid" } or { "kind": "shader", "shader": one of ${DECK_SHADERS.map((s) => `"${s.id}"`).join(', ')} or "custom" with "code" (see the background shader rules), "speed": 0..2 (0.6), "intensity": 0..1, "vignette": 0..1 (0.35), "grain": 0..1 (0.25), "react": 0..1 how much it swells with the show's music (0 or absent: still) }. Shaders are colored by the theme's background, accent, accent2 and ink.
Every element has "rect": { "x", "y", "w", "h" } as fractions of the slide (0..1 from the top left; keep 0.08 margins), "build": the click it appears on (0 when the slide opens, then 1, 2, ...), "entrance": "none" | "fade" | "rise" | "drop" | "slide-left" | "slide-right" | "zoom" | "blur" | "wipe" | "mask" | "words" | "letters" | "typewriter", optional "duration" (seconds, 0.7) and "delay" (seconds).
Text: { "kind": "text", "role": "title" | "subtitle" | "body" | "bullets" | "quote" | "caption", "text": string, "align": "left" | "center" | "right", "size": optional percent of slide height (title 9, subtitle 4.4, body 3.6, bullets 3.8, quote 6, caption 2.4), "gradient": true for an accent gradient fill on a big title, "revealLines": bullets only, one line per click }. Bullets are one per line ("\\n"). Inside any text, **bold**, *italic* and ==highlight== (the accent color) style a few key words: use them sparingly, for the one number or phrase the audience must remember. "words" and "letters" suit titles and statements.
Number: { "kind": "kpi", "value": number, "decimals": 0-6, "prefix": "$", "suffix": "M" or "%", "label": string, "delta": "+28% on last year", "countUp": true, "align", "size": optional (18) }.
Chart: { "kind": "chart", "chartType": "column" | "bar" | "line" | "area" | "donut" | "progress", "labels": [categories], "series": [ { "name", "values": [numbers, one per label] } ], "highlight": index to light up or -1, "showValues": true, "prefix", "suffix", "decimals", "stacked": false, "buildSeries": false }. Use line/area for time, donut for parts of a whole (one series), bar for many or long labels, progress for percentages toward 100.
Icon: { "kind": "icon", "name": a Lucide icon name (e.g. "rocket", "users", "shield-check", "trending-up", "globe", "lightbulb", "target", "clock", "dollar-sign"), or "set:name" from another set (tabler, phosphor, heroicons, iconoir, bootstrap, material, carbon, fluent, ionicons, octicons, radix), "look": "line" | "filled" | "duotone" | "3d" (default "line"; keep one look across a deck), "color": a paint as for shapes (default "accent"), "color2": duotone's second tone (default "accent2"), "badge": "none" | "circle" | "square" | "soft" (a disc, a rounded square, or a soft tinted tile behind it), "badgeColor" }. "entrance": "draw" draws an icon's lines in. Keep icons square (w and h equal in pixels) and small; one per point in a row of points reads well. Leave "nodes" out: the app draws it.
Table: { "kind": "table", "rows": [ [cells], … ] (first row the header; up to 8 rows and 6 columns read well), "header": true, "firstColumn": true when the first column names the rows, "striped": false, "lines": "rows" | "grid" | "none", "highlightRow": index of the row to pick out, "buildRows": true to show a row per click }. Use a table for comparisons a chart can't show (features, plans, options); a chart for trends.
Shape: { "kind": "shape", "shape": "rect" | "rounded" | "ellipse" | "triangle" | "star" | "line" | "arrow", "fill" and "stroke": "accent" | "accent2" | "ink" | "muted" | "none" | "#rrggbb", "strokeWidth": percent of slide height (0.3 outline, 0.5 line), "radius" (rounded corners), "opacity": 0..1, "direction" for lines and arrows: "across" | "down" | "diagonal" | "diagonal-up", "reverse": true to point an arrow back, "text": optional words centered inside, "size": its text size }. Use shapes for simple diagrams (steps in boxes joined by arrows, a process, a before and after), never as decoration.
Pictures can't be written by a model; leave image layouts' pictures to the person.
Good slides: one idea each, few words, big type, at most 5 bullets, numbers as kpi elements, data as charts with one highlighted insight, builds for things the presenter reveals in order. "transparent" slide backgrounds show the live visuals behind the slide (stage shows); otherwise pick a shader backdrop that suits the brand and keep it calm behind text.`;

const DECK_SYSTEM = `You design presentation decks for Ghost Arcade, a live visuals app whose slides play on screens, LED walls and projection-mapped stages.
${DECK_FORMAT_GUIDE}
Reply with the complete deck as one JSON object and nothing else: no prose, no code fences.`;

const SHADER_SYSTEM = `You write animated slide backgrounds (GLSL fragment code) for presentations in Ghost Arcade.
${BACKDROP_SHADER_GUIDE}
Make it beautiful, premium and calm: think high-end keynote and brand film, not a screensaver. Express the brand and the concept through motion and form, using its colors via the uniforms.
Reply with the GLSL only: no prose, no code fences.`;

export interface DeckAiOptions { provider: AIProvider; apiKey: string; model?: string }

export type DeckAiResult =
  | ({ ok: true } & DeckNormalizeResult)
  | { ok: false; error: string };

/** The JSON object in a model's reply, with or without code fences around it. */
export function deckJsonFromReply(text: string): unknown {
  const body = String(text ?? '').trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(body);
  const candidate = fenced ? fenced[1] : body;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('The reply had no deck in it.');
  return JSON.parse(candidate.slice(start, end + 1));
}

/** The GLSL in a model's reply, with or without code fences. */
export function shaderFromReply(text: string): string {
  const body = String(text ?? '').trim();
  const fenced = /```(?:glsl|c|cpp)?\s*([\s\S]*?)```/i.exec(body);
  return (fenced ? fenced[1] : body).trim();
}

/** A deck without its pictures, for a prompt: they are large and a model cannot change them. */
function deckForPrompt(deck: PresentationDeck): unknown {
  return {
    ...deck,
    dataSources: undefined,
    slides: deck.slides.map((s) => ({ ...s, elements: s.elements.map((e) => iconsByName(e.kind === 'image' ? { ...e, src: '(picture)' } : e)) })),
  };
}

export function deckAiPrompt(brief: string, current: PresentationDeck | null): string {
  return current
    ? `Here is the current deck:\n${JSON.stringify(deckForPrompt(current))}\n\nChange it as asked, keeping everything not mentioned. Keep element and slide "id"s for things that stay, and keep "(picture)" sources exactly as they are.\nAsked: ${brief}`
    : `Write a new deck.\nBrief: ${brief}`;
}

/** Put the deck's own pictures back where a model left "(picture)". */
/**
 * Pictures come back from a model as "(picture)": the same element gets its
 * picture again; one the model added gets the stand-in, never another
 * element's picture.
 */
export function restorePictures(next: unknown, current: PresentationDeck | null): unknown {
  if (!next || typeof next !== 'object') return next;
  const pictures = new Map<string, string>();
  for (const s of current?.slides ?? []) for (const e of s.elements) if (e.kind === 'image') pictures.set(e.id, e.src);
  const n = next as { slides?: { elements?: { id?: string; kind?: string; src?: string }[] }[] };
  for (const s of n.slides ?? []) for (const e of s.elements ?? []) {
    if (e.kind === 'image' && e.src === '(picture)') e.src = (e.id && pictures.get(e.id)) || PLACEHOLDER_IMAGE;
  }
  return next;
}

export async function writeDeckWithAi(brief: string, current: PresentationDeck | null, options: DeckAiOptions): Promise<DeckAiResult> {
  if (!brief.trim()) return { ok: false, error: 'Say what the deck should be.' };
  try {
    const reply = await completeWithAI({ ...options, system: DECK_SYSTEM, prompt: deckAiPrompt(brief, current), maxTokens: 20000 });
    if (reply.truncated) return { ok: false, error: 'The reply was cut off before the deck was finished. Try asking for fewer slides.' };
    const result = normalizeDeck(await fillIconDrawings(restorePictures(deckJsonFromReply(reply.text), current), current));
    if (current?.dataSources && !result.deck.dataSources) result.deck.dataSources = current.dataSources;
    return { ok: true, ...result };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function backdropAiPrompt(brief: string, theme: DeckTheme, deckName: string): string {
  return `Presentation: ${deckName}
Brand colors (reach them through the uniforms): background ${theme.background}, accent ${theme.accent}, second accent ${theme.accent2}, text ${theme.ink}.
What the background should feel like: ${brief}`;
}

export type BackdropAiResult = { ok: true; code: string } | { ok: false; error: string; code?: string };

/** A background shader for a brand, compiled before it is returned; one retry with the compiler's message. */
export async function writeBackdropWithAi(brief: string, theme: DeckTheme, deckName: string, options: DeckAiOptions): Promise<BackdropAiResult> {
  if (!brief.trim()) return { ok: false, error: 'Describe the background.' };
  try {
    let prompt = backdropAiPrompt(brief, theme, deckName);
    let code = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      const reply = await completeWithAI({ ...options, system: SHADER_SYSTEM, prompt, maxTokens: 6000 });
      code = shaderFromReply(reply.text);
      const error = checkBackdropShader(code);
      if (!error) return { ok: true, code };
      prompt = `${backdropAiPrompt(brief, theme, deckName)}\n\nYour last shader failed:\n${error}\n\nIt was:\n${code}\n\nReply with a corrected shader only.`;
    }
    return { ok: false, error: 'The shader did not compile after a second try.', code };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
