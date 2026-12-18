import { project } from '../../stores/layers';
import type { Layer, LightPaintingStroke, SplatContent } from '../../types';
import { createDefaultLightPaintingBrush } from '../../types';
import { apparitionAvailable } from '../../features';
import { createDefaultPointClickLine, createLineElement } from '../../lines/types';
import { LINE_STROKE_TYPES, strokeOfType } from '../../lines/strokeFactory';
import { LINE_LOOKS_3D, PAINT_BRUSHES_3D, SVG_LOOKS_3D } from '../../forge/creative3d';
import { TEXT_LETTER_LOOKS, applyTextLetterLook } from '../../forge/text3d';
import { LYRIC_PRESETS, applyLyricPreset } from '../../text/lyricLook';
import { LIGHT_PAINTING_BRUSH_TYPES } from '../../lightpainting/brushTypes';
import { isUsableSvgSource } from '../../svg/svgSourceCheck';
import { MODEL3D_APPARITION_FINISHES, applyModel3dLook } from '../../renderer/model3dApparition';
import { SPLAT_FORGE_FX } from '../../splat/splatForge';
import type { McpToolResult } from '../mcpTools';
import { UNKNOWN_LAYER, fail, finite, inRange, isObj, layerById, ok, oneStep } from './common';

/**
 * Text, Lines, Light Painting, SVG, 3D model and Splat content for AI
 * clients. Looks are looks: a lit (Apparition) look is just another entry,
 * offered when the engine is available, never a render mode. One undo step
 * per call. Files are not loaded here: a model or point cloud comes from
 * the person's own import, as with every other file an agent touches.
 */

export const CREATIVE_TOOL_NAMES = ['edit_creative_layer'] as const;

const LIT_REFUSED = 'Lit looks are not available in this build.';
const SPLAT_RENDER_MODES = ['points', 'spheres', 'gaussians', 'billboards', 'cubes', 'wireframe'] as const;
const SVG_FILL_MODES = ['liquid', 'solid', 'gradient', 'shimmer', 'pulse', 'noise', 'particles', 'fluid', 'flow'] as const;
const SVG_COLOR_MODES = ['perShape', 'rainbow', 'monochrome', 'complementary', 'analogous', 'white'] as const;

function pts(raw: unknown, min: number, max: number, errors: string[]): Array<{ x: number; y: number }> {
  if (!Array.isArray(raw) || raw.length < min || raw.length > max) { errors.push(`points must be ${min}..${max} points { x, y } in 0..1`); return []; }
  const out: Array<{ x: number; y: number }> = [];
  raw.forEach((p, i) => {
    if (!isObj(p) || inRange('x', p.x, 0, 1) || inRange('y', p.y, 0, 1)) errors.push(`points[${i}] must be { x, y } in 0..1`);
    else out.push({ x: p.x as number, y: p.y as number });
  });
  return out;
}

function rgb(raw: unknown, errors: string[], name: string, scale: 1 | 255): number[] | null {
  if (raw === undefined) return null;
  if (typeof raw === 'string' && /^#[0-9a-f]{6}$/i.test(raw)) {
    const n = parseInt(raw.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => (scale === 1 ? v / 255 : v));
  }
  if (Array.isArray(raw) && raw.length >= 3 && raw.slice(0, 3).every((v) => finite(v) && v >= 0 && v <= scale)) return raw.slice(0, 3) as number[];
  errors.push(`${name} must be "#rrggbb" or [r, g, b] in 0..${scale}`);
  return null;
}

function text(layer: Layer, action: string, input: Record<string, unknown>): McpToolResult {
  const errors: string[] = [];
  if (action === 'set_text') {
    const patch: Record<string, unknown> = {};
    if (input.text !== undefined) { if (typeof input.text !== 'string' || input.text.length > 2000) errors.push('text must be up to 2000 characters'); else patch.text = input.text; }
    if (input.fontSize !== undefined) { const e = inRange('fontSize', input.fontSize, 4, 1000); if (e) errors.push(e); else patch.fontSize = input.fontSize; }
    if (input.color !== undefined) {
      if (typeof input.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(input.color)) errors.push('color must be "#rrggbb"'); else patch.color = input.color;
    }
    if (input.alignment !== undefined) { if (!['left', 'center', 'right'].includes(String(input.alignment))) errors.push('alignment must be left, center or right'); else patch.alignment = input.alignment; }
    if (errors.length || !Object.keys(patch).length) return fail('The text was not changed.', errors.length ? errors : ['give text, fontSize, color or alignment']);
    oneStep(() => project.updateTextContent(layer.id, patch as never));
    return ok({ layerId: layer.id, changed: Object.keys(patch) });
  }
  if (action === 'letter_look') {
    const look = TEXT_LETTER_LOOKS.find((l) => l.id === input.look);
    if (!look) return fail(`look must be one of ${TEXT_LETTER_LOOKS.map((l) => l.id).join(', ')}`);
    if (look.engine === 'apparition' && !apparitionAvailable()) return fail(LIT_REFUSED);
    const patch = applyTextLetterLook(look.id, layer.textContent?.apparition3d as never);
    if (!patch) return fail(LIT_REFUSED);
    oneStep(() => project.updateTextContent(layer.id, patch));
    return ok({ layerId: layer.id, letterLook: look.id, lit: look.engine === 'apparition' });
  }
  if (action === 'lyric_look') {
    const preset = LYRIC_PRESETS.find((p) => p.id === input.look);
    if (!preset) return fail(`look must be one of ${LYRIC_PRESETS.map((p) => p.id).join(', ')}`);
    const lit = !!(preset as { apparition?: unknown }).apparition;
    if (lit && !apparitionAvailable()) return fail(LIT_REFUSED);
    oneStep(() => project.updateTextContent(layer.id, applyLyricPreset(preset.id, layer.textContent?.lyricLook, layer.textContent?.apparition3d as never)));
    return ok({ layerId: layer.id, lyricLook: preset.id, lit });
  }
  return fail('A text layer takes set_text, letter_look or lyric_look (lyric lines go on the Timeline: edit_timeline add_lyrics).');
}

function lines(layer: Layer, action: string, input: Record<string, unknown>): McpToolResult {
  const errors: string[] = [];
  const styleTypes = LINE_STROKE_TYPES.map((s) => s.type as string);
  const look3d = input.look3d;
  if (look3d !== undefined && look3d !== null) {
    if (!LINE_LOOKS_3D.some((l) => l.id === look3d)) errors.push(`look3d must be one of ${LINE_LOOKS_3D.map((l) => l.id).join(', ')}, or null`);
    else if (!apparitionAvailable()) return fail(LIT_REFUSED);
  }
  const stroke = isObj(input.stroke) ? input.stroke : null;
  if (stroke) {
    if (stroke.type !== undefined && !styleTypes.includes(String(stroke.type))) errors.push(`stroke.type must be one of ${styleTypes.join(', ')}`);
    if (stroke.width !== undefined) { const e = inRange('stroke.width', stroke.width, 0.5, 80); if (e) errors.push(e); }
  }
  const color = stroke ? rgb(stroke.color, errors, 'stroke.color', 1) : null;
  const makeStroke = (current?: { type?: string; color?: number[]; width?: number }) => strokeOfType(
    (stroke?.type ?? current?.type ?? 'glow') as never,
    [...(color ?? current?.color?.slice(0, 3) ?? [0, 1, 0.5]), 1] as [number, number, number, number],
    finite(stroke?.width) ? stroke!.width as number : current?.width ?? 3,
  );

  if (action === 'add_line') {
    const points = pts(input.points, 2, 256, errors);
    if (errors.length) return fail('No line was added.', errors);
    const shape = createDefaultPointClickLine(points);
    shape.closed = input.closed === true;
    const element = { ...createLineElement(shape), stroke: makeStroke(), ...(look3d !== undefined ? { look3d: look3d as string | null } : {}) };
    oneStep(() => project.addLineElementDirect(layer.id, element as never));
    return ok({ layerId: layer.id, elementId: element.id, stroke: element.stroke.type, look3d: element.look3d ?? null });
  }
  const el = layer.linesContent?.elements.find((e) => e.id === input.elementId);
  if ((action === 'update_line' || action === 'remove_line') && !el) return fail('Unknown elementId (action list).');
  if (action === 'update_line') {
    if (errors.length) return fail('The line was not changed.', errors);
    const patch: Record<string, unknown> = {};
    if (stroke) patch.stroke = makeStroke(el!.stroke as never);
    if (look3d !== undefined) patch.look3d = look3d;
    if (!Object.keys(patch).length) return fail('Give stroke or look3d.');
    oneStep(() => project.updateElement(layer.id, el!.id, patch as never));
    return ok({ layerId: layer.id, elementId: el!.id, changed: Object.keys(patch) });
  }
  if (action === 'remove_line') {
    oneStep(() => project.removeElement(layer.id, el!.id));
    return ok({ layerId: layer.id, removed: el!.id });
  }
  if (action === 'list') {
    return ok({ layerId: layer.id, lines: (layer.linesContent?.elements ?? []).map((e) => ({ id: e.id, name: e.name, stroke: e.stroke.type, look3d: e.look3d ?? null, points: (e.shape as { points?: unknown[] }).points?.length ?? 0 })) });
  }
  return fail('A lines layer takes list, add_line, update_line or remove_line.');
}

function lightPainting(layer: Layer, action: string, input: Record<string, unknown>): McpToolResult {
  const errors: string[] = [];
  if (action === 'add_stroke') {
    const points = pts(input.points, 2, 4000, errors);
    const b = isObj(input.brush) ? input.brush : {};
    const brush = createDefaultLightPaintingBrush();
    const lit = b.look3d !== undefined && b.look3d !== null ? PAINT_BRUSHES_3D.find((x) => x.id === b.look3d) : null;
    if (b.look3d !== undefined && b.look3d !== null && !lit) errors.push(`brush.look3d must be one of ${PAINT_BRUSHES_3D.map((x) => x.id).join(', ')}`);
    if (lit && !apparitionAvailable()) return fail(LIT_REFUSED);
    if (b.type !== undefined && !LIGHT_PAINTING_BRUSH_TYPES.some((t) => t.type === b.type)) errors.push(`brush.type must be one of ${LIGHT_PAINTING_BRUSH_TYPES.map((t) => t.type).join(', ')}`);
    for (const [k, lo, hi] of [['size', 1, 200], ['opacity', 0, 1], ['glow', 0, 1]] as const) {
      if (b[k] !== undefined) { const e = inRange(`brush.${k}`, b[k], lo, hi); if (e) errors.push(e); }
    }
    const color = rgb(b.color, errors, 'brush.color', 255);
    const duration = finite(input.durationMs) ? input.durationMs : 1500;
    if (duration < 50 || duration > 600_000) errors.push('durationMs must be 50..600000');
    if (errors.length) return fail('No stroke was added.', errors);
    if (lit) { brush.type = lit.base as never; (brush as { look3d?: string }).look3d = lit.id; }
    else if (b.type !== undefined) brush.type = b.type as never;
    if (color) brush.color = color as never;
    for (const k of ['size', 'opacity', 'glow'] as const) if (finite(b[k])) (brush as unknown as Record<string, unknown>)[k] = b[k];
    const stroke: LightPaintingStroke = {
      id: crypto.randomUUID(),
      points: points.map((p, i) => ({ x: p.x, y: p.y, pressure: 1, timestamp: (duration * i) / Math.max(1, points.length - 1) })),
      brush, duration, visible: true, locked: false, drawMode: 'freehand',
    } as LightPaintingStroke;
    oneStep(() => project.addLightPaintingStroke(layer.id, stroke));
    return ok({ layerId: layer.id, strokeId: stroke.id, brush: brush.type, look3d: lit?.id ?? null });
  }
  if (action === 'remove_stroke') {
    if (!layer.lightPaintingContent?.strokes.some((s) => s.id === input.strokeId)) return fail('Unknown strokeId (action list).');
    oneStep(() => project.removeLightPaintingStroke(layer.id, String(input.strokeId)));
    return ok({ layerId: layer.id, removed: input.strokeId });
  }
  if (action === 'clear') {
    oneStep(() => project.clearLightPaintingStrokes(layer.id));
    return ok({ layerId: layer.id, cleared: true });
  }
  if (action === 'list') {
    return ok({ layerId: layer.id, strokes: (layer.lightPaintingContent?.strokes ?? []).map((s) => ({ id: s.id, brush: s.brush.type, look3d: (s.brush as { look3d?: string }).look3d ?? null, points: s.points.length })) });
  }
  return fail('A light painting layer takes list, add_stroke, remove_stroke or clear.');
}

function svg(layer: Layer, action: string, input: Record<string, unknown>): McpToolResult {
  if (action === 'set_source') {
    const markup = typeof input.svg === 'string' ? input.svg : '';
    if (markup.length > 2_000_000) return fail('svg is over 2 MB.');
    // Markup only, never a file path; scripts and external references are not drawn.
    if (/<script|\bon\w+\s*=|javascript:|<foreignObject/i.test(markup)) return fail('The SVG may not contain scripts, event handlers or foreignObject.');
    if (!isUsableSvgSource(markup)) return fail('That is not a usable SVG (it needs an <svg> root with shapes).');
    oneStep(() => project.setSVGSource(layer.id, markup));
    return ok({ layerId: layer.id, svg: 'set' });
  }
  if (action === 'set_style') {
    const errors: string[] = [];
    const patch: Record<string, unknown> = {};
    if (input.fillMode !== undefined) { if (!SVG_FILL_MODES.includes(input.fillMode as never)) errors.push(`fillMode must be one of ${SVG_FILL_MODES.join(', ')}`); else patch.fillMode = input.fillMode; }
    if (input.colorMode !== undefined) { if (!SVG_COLOR_MODES.includes(input.colorMode as never)) errors.push(`colorMode must be one of ${SVG_COLOR_MODES.join(', ')}`); else patch.colorMode = input.colorMode; }
    if (input.look3d !== undefined) {
      if (input.look3d === null) patch.look3d = null;
      else if (!SVG_LOOKS_3D.some((l) => l.id === input.look3d)) errors.push(`look3d must be one of ${SVG_LOOKS_3D.map((l) => l.id).join(', ')}, or null`);
      else if (!apparitionAvailable()) return fail(LIT_REFUSED);
      else patch.look3d = input.look3d;
    }
    if (errors.length || !Object.keys(patch).length) return fail('The SVG was not changed.', errors.length ? errors : ['give fillMode, colorMode or look3d']);
    oneStep(() => project.updateSVGContent(layer.id, patch as never));
    return ok({ layerId: layer.id, changed: Object.keys(patch) });
  }
  return fail('An SVG layer takes set_source (markup) or set_style.');
}

function model3d(layer: Layer, action: string, input: Record<string, unknown>): McpToolResult {
  if (action === 'set_look') {
    const look = String(input.look ?? '');
    const finish = look.startsWith('lit:') ? look.slice(4) : null;
    if (finish && !MODEL3D_APPARITION_FINISHES.some((f) => f.value === finish)) return fail(`look must be lit:<${MODEL3D_APPARITION_FINISHES.map((f) => f.value).join('|')}> or a classic material`);
    if (finish && !apparitionAvailable()) return fail(LIT_REFUSED);
    const patch = applyModel3dLook(look, layer.model3dContent);
    if (!patch) return fail(finish ? LIT_REFUSED : `"${look}" is not a model look.`);
    oneStep(() => project.updateModel3DContent(layer.id, patch));
    return ok({ layerId: layer.id, look });
  }
  if (action === 'transform') {
    const errors: string[] = [];
    const patch: Record<string, number> = {};
    if (input.scale !== undefined) { const e = inRange('scale', input.scale, 0.01, 100); if (e) errors.push(e); else patch.scaleUniform = input.scale as number; }
    for (const axis of ['X', 'Y', 'Z'] as const) {
      const r = input[`rotation${axis}`];
      if (r !== undefined) { const e = inRange(`rotation${axis}`, r, -360, 360); if (e) errors.push(e); else patch[`rotation${axis}`] = r as number; }
      const p = input[`position${axis}`];
      if (p !== undefined) { const e = inRange(`position${axis}`, p, -100, 100); if (e) errors.push(e); else patch[`position${axis}`] = p as number; }
    }
    if (errors.length || !Object.keys(patch).length) return fail('The model was not changed.', errors.length ? errors : ['give scale, rotationX/Y/Z or positionX/Y/Z']);
    oneStep(() => project.updateModel3DContent(layer.id, patch as never));
    return ok({ layerId: layer.id, changed: Object.keys(patch) });
  }
  return fail('A 3D model layer takes set_look or transform. The model file is the person\'s own import.');
}

function splat(layer: Layer, action: string, input: Record<string, unknown>): McpToolResult {
  if (action !== 'set_style') return fail('A splat layer takes set_style. The point cloud file is the person\'s own import.');
  const errors: string[] = [];
  const patch: Partial<SplatContent> = {};
  if (input.renderMode !== undefined) { if (!SPLAT_RENDER_MODES.includes(input.renderMode as never)) errors.push(`renderMode must be one of ${SPLAT_RENDER_MODES.join(', ')}`); else patch.renderMode = input.renderMode as never; }
  if (input.forgeFx !== undefined) {
    if (!SPLAT_FORGE_FX.some((f) => f.value === input.forgeFx)) errors.push(`forgeFx must be one of ${SPLAT_FORGE_FX.map((f) => f.value).join(', ')}`);
    else if (input.forgeFx !== 'none' && !apparitionAvailable()) return fail(LIT_REFUSED);
    else (patch as Record<string, unknown>).forgeFx = input.forgeFx;
  }
  if (errors.length || !Object.keys(patch).length) return fail('The splat was not changed.', errors.length ? errors : ['give renderMode or forgeFx']);
  oneStep(() => project.updateSplatContent(layer.id, patch));
  return ok({ layerId: layer.id, changed: Object.keys(patch) });
}

async function editCreative(input: Record<string, unknown>): Promise<McpToolResult> {
  const layer = layerById(input.layerId);
  if (!layer) return fail(UNKNOWN_LAYER);
  const action = String(input.action ?? '');
  switch (layer.type) {
    case 'text': return text(layer, action, input);
    case 'lines': return lines(layer, action, input);
    case 'lightpainting': return lightPainting(layer, action, input);
    case 'svg': return svg(layer, action, input);
    case 'model3d': return model3d(layer, action, input);
    case 'splat': return splat(layer, action, input);
    default: return fail(`edit_creative_layer works on text, lines, lightpainting, svg, model3d and splat layers, not ${layer.type}.`);
  }
}

export function isCreativeTool(name: string): boolean {
  return (CREATIVE_TOOL_NAMES as readonly string[]).includes(name);
}

export async function executeCreativeTool(name: string, input: Record<string, unknown>): Promise<McpToolResult> {
  return name === 'edit_creative_layer' ? editCreative(input) : fail(`Unknown tool: ${name}`);
}

export function creativeSchema(): Record<string, unknown> {
  const lit = apparitionAvailable();
  return {
    note: 'Looks are entries in one list; lit ones draw with the Apparition engine and are offered only when it is available. There is no render mode.',
    litAvailable: lit,
    text: { actions: 'set_text { text, fontSize, color "#rrggbb", alignment } | letter_look { look } | lyric_look { look }', letterLooks: TEXT_LETTER_LOOKS.map((l) => ({ id: l.id, lit: l.engine === 'apparition' })), lyricLooks: LYRIC_PRESETS.map((p) => ({ id: p.id, lit: !!(p as { apparition?: unknown }).apparition })) },
    lines: { actions: 'list | add_line { points ≥2, closed?, stroke: { type, color, width }, look3d? } | update_line { elementId, stroke?, look3d? } | remove_line { elementId }', strokes: LINE_STROKE_TYPES.map((s) => s.type), litLooks: LINE_LOOKS_3D.map((l) => l.id) },
    lightpainting: { actions: 'list | add_stroke { points, durationMs, brush: { type | look3d, color, size, opacity, glow } } | remove_stroke | clear', brushes: LIGHT_PAINTING_BRUSH_TYPES.map((b) => b.type), litBrushes: PAINT_BRUSHES_3D.map((b) => b.id) },
    svg: { actions: 'set_source { svg (markup, no scripts) } | set_style { fillMode, colorMode, look3d }', fillModes: SVG_FILL_MODES, colorModes: SVG_COLOR_MODES, litLooks: SVG_LOOKS_3D.map((l) => l.id) },
    model3d: { actions: 'set_look { look: lit:<finish> | classic material } | transform { scale, rotationX/Y/Z, positionX/Y/Z }', litFinishes: MODEL3D_APPARITION_FINISHES.map((f) => f.value) },
    splat: { actions: 'set_style { renderMode, forgeFx }', renderModes: SPLAT_RENDER_MODES, forgeFx: SPLAT_FORGE_FX.map((f) => f.value) },
    files: 'Models and point clouds load from the person\'s own import only.',
    coordinates: 'Line points are 0..1 across the layer with y up (0 is the bottom), as the corners are.',
  };
}
