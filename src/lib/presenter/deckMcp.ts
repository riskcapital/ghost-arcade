/**
 * Stage Presenter's MCP tools (schemas in electron/mcp-server.cjs), so an AI
 * client (Claude, ChatGPT, Gemini, any MCP client) can design and build
 * decks. Every deck goes through normalizeDeck, and every write is a normal
 * undoable edit. Moving through a deck in front of an audience is not a
 * tool: that stays with the person presenting.
 */
import { get } from 'svelte/store';
import { DECK_FORMAT_GUIDE, restorePictures } from './deckAi';
import { addDeckLayer, deckLayers, deckOfLayer, deckStepOfLayer, presentingLayerId, setDeckStep, setLayerDeck } from './deckLayer';
import { normalizeBackdrop, normalizeDeck } from './deckNormalize';
import { deckSteps, stepLabel } from './deckSteps';
import { BACKDROP_SHADER_GUIDE, DECK_SHADERS, checkBackdropShader } from './deckShaders';
import { autoChart, type Table } from './deckData';
import { DECK_TEMPLATES, deckFromTemplate } from './deckTemplates';
import { projectAspect } from './deckLayer';
import { newDeckId, type DeckStageShapeId, type PresentationDeck } from './deckTypes';
import { STAGE_SHAPES, applyStage, deckStage, screensInOrder } from './deckStage';
import { project } from '../stores/layers';
import { oneStep } from '../mcp/tools/common';
import { fillIconDrawings, iconsByName } from './deckIcons';

export const DECK_MCP_TOOL_NAMES = [
  'get_deck_format',
  'list_decks',
  'get_deck',
  'create_deck',
  'write_deck',
  'update_deck_element',
  'show_deck_slide',
  'list_deck_templates',
  'get_background_shader_rules',
  'check_background_shader',
  'set_deck_background',
  'add_deck_chart',
  'set_deck_stage',
] as const;

export interface DeckToolResult { text: string; isError?: boolean }

const fail = (text: string): DeckToolResult => ({ text, isError: true });

function deckFor(layerId: unknown) {
  const layer = get(project).layers.find((l) => l.id === String(layerId ?? ''));
  const deck = deckOfLayer(layer);
  return layer && deck ? { layer, deck } : null;
}

/** A deck small enough for a model to read: no picture bytes, tables summarised. */
function compactDeck(deck: PresentationDeck): unknown {
  return {
    ...deck,
    slides: deck.slides.map((s) => ({ ...s, elements: s.elements.map((e) => iconsByName(e.kind === 'image' ? { ...e, src: '(picture)' } : e)) })),
    ...(deck.dataSources ? {
      dataSources: deck.dataSources.map((d) => ({
        id: d.id,
        name: d.name,
        sheets: Object.fromEntries(Object.entries(d.sheets).map(([k, t]) => [k, { rows: t.length, firstRows: t.slice(0, 3) }])),
      })),
    } : {}),
  };
}

function fixed(problems: string[]): string {
  return problems.length ? ` Fixed on the way in: ${problems.slice(0, 20).join('; ')}.` : '';
}

const ELEMENT_FIELDS = new Set(['text', 'role', 'align', 'size', 'revealLines', 'gradient', 'value', 'decimals', 'prefix', 'suffix', 'label', 'delta', 'countUp', 'rect', 'build', 'entrance', 'duration', 'delay', 'fit', 'motion', 'shade', 'radius', 'chartType', 'labels', 'series', 'highlight', 'showValues', 'stacked', 'buildSeries']);

export function isDeckMcpTool(name: string): boolean {
  return (DECK_MCP_TOOL_NAMES as readonly string[]).includes(name);
}

export async function executeDeckMcpTool(name: string, input: Record<string, unknown>): Promise<DeckToolResult> {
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
      if (!found) return fail('No deck on that layer. Call list_decks for the ids.');
      return {
        text: `${JSON.stringify(compactDeck(found.deck), null, 1)}

Pictures show as "(picture)": leave them so and write_deck keeps each one. `
          + 'Imported tables are summarised in dataSources; write_deck keeps them.',
      };
    }

    case 'list_deck_templates':
      return { text: JSON.stringify(DECK_TEMPLATES.map((t) => ({ id: t.id, name: t.name, description: t.description })), null, 1) };

    case 'get_background_shader_rules':
      return { text: `${BACKDROP_SHADER_GUIDE}

Built-in backgrounds (use by id, or write "custom" code): ${DECK_SHADERS.map((sh) => sh.id).join(', ')}.
Example:
${DECK_SHADERS[1].code}` };

    case 'check_background_shader': {
      const error = checkBackdropShader(String(input.code ?? ''));
      return error ? fail(`Does not compile: ${error}`) : { text: 'Compiles.' };
    }

    case 'set_deck_background': {
      const found = deckFor(input.layerId);
      if (!found) return fail('No deck on that layer. Call list_decks for the ids.');
      const problems: string[] = [];
      const backdrop = normalizeBackdrop(input.backdrop, problems, 'backdrop');
      if (!backdrop) return fail('backdrop must be an object, e.g. { "kind": "shader", "shader": "aurora" }.');
      if (backdrop.shader === 'custom') {
        const error = checkBackdropShader(backdrop.code ?? '');
        if (error) return fail(`The custom shader does not compile: ${error}`);
      }
      const draft = structuredClone(found.deck);
      const slideNo = input.slide === undefined ? null : Math.round(Number(input.slide)) - 1;
      if (slideNo === null) draft.theme.backdrop = backdrop;
      else if (slideNo >= 0 && slideNo < draft.slides.length) draft.slides[slideNo].backdrop = backdrop;
      else return fail(`slide must be 1 to ${draft.slides.length}, or left out for the whole deck.`);
      setLayerDeck(found.layer.id, draft);
      return { text: `Background set${slideNo === null ? ' for the deck' : ` on slide ${slideNo + 1}`}.${fixed(problems)}` };
    }

    case 'add_deck_chart': {
      const found = deckFor(input.layerId);
      if (!found) return fail('No deck on that layer. Call list_decks for the ids.');
      const slideNo = Math.round(Number(input.slide)) - 1;
      if (!(slideNo >= 0 && slideNo < found.deck.slides.length)) return fail(`slide must be 1 to ${found.deck.slides.length}.`);
      if (!Array.isArray(input.table)) return fail('table must be rows of cells, the first row the headers.');
      const draft = structuredClone(found.deck);
      const slide = draft.slides[slideNo];
      const existing = slide.elements.findIndex((e) => e.kind === 'chart');
      const rect = existing >= 0 ? slide.elements[existing].rect : { x: 0.08, y: 0.28, w: 0.84, h: 0.62 };
      const made = autoChart(input.table as Table, rect);
      if (!made) return fail('No numbers found in the table. Put labels in the first column and numbers in the others, headers in the first row.');
      if (typeof input.chartType === 'string' && ['column', 'bar', 'line', 'area', 'donut', 'progress'].includes(input.chartType)) made.chart.chartType = input.chartType as typeof made.chart.chartType;
      if (existing >= 0) slide.elements[existing] = { ...made.chart, id: slide.elements[existing].id, build: slide.elements[existing].build };
      else slide.elements.push(made.chart);
      if (typeof input.title === 'string' && input.title.trim()) {
        const title = slide.elements.find((e) => e.kind === 'text' && e.role === 'title');
        if (title && title.kind === 'text') title.text = input.title.trim();
        else slide.elements.push({ id: newDeckId('el'), kind: 'text', role: 'title', text: input.title.trim(), align: 'left', size: 6.4, rect: { x: 0.08, y: 0.08, w: 0.84, h: 0.14 }, build: 0, entrance: 'mask' });
      }
      setLayerDeck(found.layer.id, normalizeDeck(draft).deck);
      return { text: `Added a ${made.chart.chartType} chart to slide ${slideNo + 1}. Insight: ${made.insight}` };
    }

    case 'create_deck': {
      const template = DECK_TEMPLATES.find((t) => t.id === input.template);
      const name = typeof input.name === 'string' && input.name.trim() ? input.name.trim().slice(0, 120) : '';
      // The deck is read first, so the layer and its deck are one undo step.
      const given = input.deck === undefined ? null : normalizeDeck(await fillIconDrawings(input.deck, null));
      let layerId: string | null | undefined = null;
      oneStep(() => {
        layerId = template && !given
          ? addDeckLayer(name || template.name, { ...deckFromTemplate(template, projectAspect()), ...(name ? { name } : {}) })
          : addDeckLayer(name || undefined);
        if (layerId && given) setLayerDeck(layerId, given.deck);
      });
      if (!layerId) return fail('A layer could not be added.');
      if (template && !given) return { text: `Created deck layer ${layerId} from the ${template.name} template.` };
      if (!given) return { text: `Created deck layer ${layerId} with a starter deck.` };
      return { text: `Created deck layer ${layerId}: ${given.deck.slides.length} slides.${fixed(given.problems)}` };
    }

    case 'write_deck': {
      const found = deckFor(input.layerId);
      if (!found) return fail('No deck on that layer. Call list_decks for the ids.');
      // Pictures sent back as "(picture)" and the imported tables are kept.
      const { deck, problems } = normalizeDeck(await fillIconDrawings(restorePictures(input.deck, found.deck), found.deck));
      if (found.deck.dataSources && !deck.dataSources) deck.dataSources = found.deck.dataSources;
      setLayerDeck(found.layer.id, deck);
      return { text: `Wrote ${deck.slides.length} slides.${fixed(problems.filter((p) => !/dataSources/i.test(p)))}` };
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

    case 'set_deck_stage': {
      const found = deckFor(input.layerId);
      if (!found) return fail('No deck on that layer. Call list_decks for the ids.');
      const shape = STAGE_SHAPES.find((s) => s.id === input.shape);
      if (!shape) return fail(`shape must be one of ${STAGE_SHAPES.map((s) => s.id).join(', ')}.`);
      const next = applyStage(found.deck, shape.id as DeckStageShapeId);
      // The canvas is the stage: each screen's part sits on it at its own shape.
      oneStep(() => {
        project.setProjectDimensions(next.aspect.width, next.aspect.height);
        setLayerDeck(found.layer.id, next);
      });
      const screens = screensInOrder(deckStage(next)).map((s) => ({ name: s.name, rect: s.rect, pixels: `${s.width}x${s.height}` }));
      return {
        text: `${shape.name}: the deck and the project are now ${next.aspect.width}x${next.aspect.height}. Screens: ${JSON.stringify(screens)}. `
          + 'The person sets up which display each screen goes to with Stage in the editor.',
      };
    }

    default:
      return fail(`Unknown tool: ${name}`);
  }
}
