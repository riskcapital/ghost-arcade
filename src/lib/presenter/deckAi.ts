/**
 * Writing and changing decks with an AI model: the in-app "Write with AI"
 * box (the provider and key from Settings → AI) and the MCP tools share the
 * same deck description, so a model sees the same rules either way.
 *
 * A model always hands back a whole deck as JSON. It goes through
 * normalizeDeck like any other deck from outside, so a bad reply can only
 * ever produce a deck the page can draw.
 */
import { completeWithAI, type AIProvider } from '../api/ai-client';
import { normalizeDeck, type DeckNormalizeResult } from './deckNormalize';
import type { PresentationDeck } from './deckTypes';

/** The deck format, written for a model. */
export const DECK_FORMAT_GUIDE = `A deck is JSON:
{
  "name": string,
  "aspect": { "width": 1920, "height": 1080 },
  "theme": { "id": "night" | "paper" | "stage" | "mono", "background": "#rrggbb" or "transparent", "ink": "#rrggbb", "inkMuted": "#rrggbb", "accent": "#rrggbb", "displayFont": "sans" | "serif" | "mono" | "condensed", "bodyFont": same },
  "slides": [ {
    "layout": "title" | "section" | "bullets" | "split" | "kpi" | "kpi-row" | "quote" | "blank",
    "notes": "what the presenter says; never shown on the slide",
    "background": optional "#rrggbb" or "transparent",
    "elements": [ element, ... ]
  } ]
}
Elements are positioned with "rect": { "x", "y", "w", "h" } as fractions of the slide (0..1 from the top left). Keep 0.08 margins.
A text element: { "kind": "text", "role": "title" | "subtitle" | "body" | "bullets" | "quote" | "caption", "text": string, "align": "left" | "center" | "right", "size": optional percent of slide height (title 9, subtitle 4.4, body 3.6, bullets 3.8, quote 6, caption 2.4), "revealLines": bullets only, true to show one line per click, "rect", "build", "entrance" }.
Bullets are one per line in "text" ("\\n" between lines). Captions are short uppercase labels.
A number element: { "kind": "kpi", "value": number, "decimals": 0-6, "prefix": e.g. "$", "suffix": e.g. "M" or "%", "label": string, "delta": e.g. "+28% on last year", "countUp": true, "align", "rect", "build", "entrance" }.
"build" is the click an element appears on: 0 when the slide opens, then 1, 2, ... "entrance" is "none" | "fade" | "rise" | "wipe".
"transparent" backgrounds show the live visuals behind the slide: use them for stage shows, solid colours for boardrooms.
Good slides: one idea each, few words, big type, at most 5 bullets, numbers as kpi elements, builds for things the presenter reveals in order.`;

const SYSTEM = `You design presentation decks for Ghost Arcade, a live visuals app whose slides play on screens, LED walls and projection-mapped stages.
${DECK_FORMAT_GUIDE}
Reply with the complete deck as one JSON object and nothing else: no prose, no code fences.`;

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

export function deckAiPrompt(brief: string, current: PresentationDeck | null): string {
  return current
    ? `Here is the current deck:\n${JSON.stringify(current)}\n\nChange it as asked, keeping everything not mentioned. Keep element and slide "id"s for things that stay.\nAsked: ${brief}`
    : `Write a new deck.\nBrief: ${brief}`;
}

export async function writeDeckWithAi(brief: string, current: PresentationDeck | null, options: DeckAiOptions): Promise<DeckAiResult> {
  if (!brief.trim()) return { ok: false, error: 'Say what the deck should be.' };
  try {
    const reply = await completeWithAI({ ...options, system: SYSTEM, prompt: deckAiPrompt(brief, current), maxTokens: 16000 });
    if (reply.truncated) return { ok: false, error: 'The reply was cut off before the deck was finished. Try asking for fewer slides.' };
    const result = normalizeDeck(deckJsonFromReply(reply.text));
    return { ok: true, ...result };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
