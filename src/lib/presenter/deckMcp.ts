/**
 * Stage Presenter's MCP tools (schemas in electron/mcp-server.cjs), so an AI
 * client (Claude, ChatGPT, Gemini, any MCP client) can design and build
 * decks. Every deck goes through normalizeDeck, and every write is a normal
 * undoable edit. Moving through a deck in front of an audience is not a
 * tool: that stays with the person presenting.
 */
import { get } from 'svelte/store';
import { DECK_FORMAT_GUIDE } from './deckAi';
import { addDeckLayer, deckLayers, deckOfLayer, deckStepOfLayer, presentingLayerId, setDeckStep, setLayerDeck } from './deckLayer';
import { normalizeDeck } from './deckNormalize';
import { deckSteps, stepLabel } from './deckSteps';
import { project } from '../stores/layers';

export const DECK_MCP_TOOL_NAMES = [
  'get_deck_format',
  'list_decks',
  'get_deck',
  'create_deck',
  'write_deck',
  'update_deck_element',
  'show_deck_slide',
] as const;

export interface DeckToolResult { text: string; isError?: boolean }

const fail = (text: string): DeckToolResult => ({ text, isError: true });

function deckFor(layerId: unknown) {
  const layer = get(project).layers.find((l) => l.id === String(layerId ?? ''));
  const deck = deckOfLayer(layer);
  return layer && deck ? { layer, deck } : null;
}

function fixed(problems: string[]): string {
  return problems.length ? ` Fixed on the way in: ${problems.slice(0, 20).join('; ')}.` : '';
}

const ELEMENT_FIELDS = new Set(['text', 'role', 'align', 'size', 'revealLines', 'value', 'decimals', 'prefix', 'suffix', 'label', 'delta', 'countUp', 'rect', 'build', 'entrance']);

export function isDeckMcpTool(name: string): boolean {
  return (DECK_MCP_TOOL_NAMES as readonly string[]).includes(name);
}

export function executeDeckMcpTool(name: string, input: Record<string, unknown>): DeckToolResult {
  switch (name) {
    case 'get_deck_format':
      return { text: DECK_FORMAT_GUIDE };

    case 'list_decks':
      return {
        text: JSON.stringify(deckLayers().map((layer) => {
          const deck = deckOfLayer(layer)!;
          return {
            layerId: layer.id,
            name: deck.name,
            slides: deck.slides.length,
            steps: deckSteps(deck).length,
            onSlide: stepLabel(deckStepOfLayer(layer)),
            presenting: get(presentingLayerId) === layer.id,
          };
        }), null, 1),
      };

    case 'get_deck': {
      const found = deckFor(input.layerId);
      return found ? { text: JSON.stringify(found.deck, null, 1) } : fail('No deck on that layer. Call list_decks for the ids.');
    }

    case 'create_deck': {
      const layerId = addDeckLayer(typeof input.name === 'string' && input.name.trim() ? input.name.trim().slice(0, 120) : undefined);
      if (!layerId) return fail('A layer could not be added.');
      if (input.deck === undefined) return { text: `Created deck layer ${layerId} with a starter deck.` };
      const { deck, problems } = normalizeDeck(input.deck);
      setLayerDeck(layerId, deck);
      return { text: `Created deck layer ${layerId}: ${deck.slides.length} slides.${fixed(problems)}` };
    }

    case 'write_deck': {
      const found = deckFor(input.layerId);
      if (!found) return fail('No deck on that layer. Call list_decks for the ids.');
      const { deck, problems } = normalizeDeck(input.deck);
      setLayerDeck(found.layer.id, deck);
      return { text: `Wrote ${deck.slides.length} slides.${fixed(problems)}` };
    }

    case 'update_deck_element': {
      const found = deckFor(input.layerId);
      if (!found) return fail('No deck on that layer. Call list_decks for the ids.');
      const changes = input.changes && typeof input.changes === 'object' ? input.changes as Record<string, unknown> : null;
      if (!changes) return fail('changes must be an object of element fields.');
      const unknown = Object.keys(changes).filter((key) => !ELEMENT_FIELDS.has(key));
      const draft = structuredClone(found.deck);
      let hit = false;
      for (const slide of draft.slides) {
        const at = slide.elements.findIndex((e) => e.id === input.elementId);
        if (at < 0) continue;
        const allowed = Object.fromEntries(Object.entries(changes).filter(([key]) => ELEMENT_FIELDS.has(key)));
        slide.elements[at] = { ...slide.elements[at], ...allowed } as typeof slide.elements[number];
        hit = true;
        break;
      }
      if (!hit) return fail('No element with that id. Call get_deck for the ids.');
      const { deck, problems } = normalizeDeck(draft);
      setLayerDeck(found.layer.id, deck);
      const ignored = unknown.length ? ` Ignored unknown fields: ${unknown.join(', ')}.` : '';
      return { text: `Updated.${ignored}${fixed(problems)}` };
    }

    case 'show_deck_slide': {
      const found = deckFor(input.layerId);
      if (!found) return fail('No deck on that layer. Call list_decks for the ids.');
      if (get(presentingLayerId) === found.layer.id) return fail('This deck is being presented; the presenter moves it.');
      const slide = Math.round(Number(input.slide)) - 1;
      if (!Number.isFinite(slide) || slide < 0 || slide >= found.deck.slides.length) return fail(`slide must be 1 to ${found.deck.slides.length}.`);
      const at = setDeckStep(found.layer.id, { slide, build: 999 });
      return { text: at ? `Showing slide ${stepLabel(at)}. Call get_output_frame to see it (allow a second for its animations).` : 'Could not move the deck.' };
    }

    default:
      return fail(`Unknown tool: ${name}`);
  }
}
