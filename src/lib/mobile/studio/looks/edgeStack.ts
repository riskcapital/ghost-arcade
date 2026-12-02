// A surface's own edge effects: a Look turned into a list the person edits effect by effect, as
// the desktop's Edge Effects panel does. Saved on the Look as `stack` with id 'stack' (types.ts)
// and drawn by EdgeLookRenderer. Everything here is pure, so it is tested without a GPU.

import { EDGE_LOOKS } from './edgeLookCatalog';
import { buildLookEffects, lookPalette } from './edgeLooks';
import { edgeTypeDefaults } from './edgeEffectCatalog';
import { MOBILE_EDGE_ANIMATIONS, MOBILE_EDGE_FILLS, MOBILE_EDGE_STROKES } from './renderer';
import type { EdgeEffect, LookConfig } from './types';

/** Edge effects a surface can hold. */
export const MAX_EDGE_EFFECTS = 8;
const REACT_MODES = ['pulse', 'boost', 'strobe', 'step'];
const CHASE_MODES = ['order', 'leftToRight', 'radial'];

const finite = (v: unknown, lo: number, hi: number, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fallback;
};

/** One part (stroke, fill or animation) kept to values the renderer can take: numbers, colours, flags and short words. */
function part(raw: unknown, kind: 'stroke' | 'fill' | 'animation', allowed: string[]): Record<string, unknown> {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const type = typeof src.type === 'string' && allowed.includes(src.type) ? src.type : 'none';
  const out: Record<string, unknown> = { ...edgeTypeDefaults(kind, type), type };
  for (const [key, value] of Object.entries(src).slice(0, 40)) {
    if (key === 'type') continue;
    if (typeof value === 'number' && Number.isFinite(value)) out[key] = Math.max(-1e4, Math.min(1e4, value));
    else if (typeof value === 'boolean') out[key] = value;
    else if (typeof value === 'string' && value.length <= 40) out[key] = value;
    else if (Array.isArray(value) && value.length === 4 && value.every((n) => typeof n === 'number' && Number.isFinite(n)))
      out[key] = value.map((n) => Math.max(0, Math.min(1, n)));
  }
  return out;
}

/** A stack read from a saved set or a shared file: at most eight effects, every value checked. */
export function normalizeEdgeStack(raw: unknown): EdgeEffect[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((e) => e && typeof e === 'object')
    .slice(0, MAX_EDGE_EFFECTS)
    .map((e: Record<string, unknown>, i) => {
      const effect: EdgeEffect = {
        id: typeof e.id === 'string' && e.id ? e.id.slice(0, 64) : `edge-${i}`,
        enabled: e.enabled !== false,
        stroke: part(e.stroke, 'stroke', MOBILE_EDGE_STROKES),
        fill: part(e.fill, 'fill', MOBILE_EDGE_FILLS),
        animation: part(e.animation, 'animation', MOBILE_EDGE_ANIMATIONS),
        blendMode: e.blendMode === 'add' ? 'add' : 'normal',
        opacity: finite(e.opacity, 0, 1, 1),
      };
      if (typeof e.chaseMode === 'string' && CHASE_MODES.includes(e.chaseMode)) {
        effect.chaseMode = e.chaseMode;
        effect.chaseSpread = finite(e.chaseSpread, 0, 4, 0.5);
      }
      const react = e.react as Record<string, unknown> | undefined;
      if (react && typeof react.mode === 'string' && REACT_MODES.includes(react.mode)) {
        effect.react = {
          mode: react.mode,
          source: react.source === 'kick' ? 'kick' : 'beat',
          amount: finite(react.amount, 0, 1, 0.6),
          decay: finite(react.decay, 0.1, 8, 2),
          chaseBeats: finite(react.chaseBeats, 0, 4, 0),
          hueStep: finite(react.hueStep, 0, 1, 0),
        };
      }
      return effect;
    });
}

/**
 * A Look as its own edge effects, to edit one by one. A gallery Look gives its recipe's effects in
 * the Look's palette; the custom Look its stroke and fill; a stack stays as it is. Amount, speed
 * and width carry over.
 */
export function lookAsStack(look: LookConfig | undefined): LookConfig {
  const base = { palette: look?.palette ?? 'neon', enabled: true, amount: look?.amount ?? 1, speed: look?.speed ?? 1, width: look?.width ?? 1 };
  if (look?.id === 'stack') return { ...look, stack: normalizeEdgeStack(look.stack) };
  const def = look ? EDGE_LOOKS.find((l) => l.id === look.id) : undefined;
  if (def) return { id: 'stack', ...base, stack: normalizeEdgeStack(buildLookEffects(def, look!.palette)) };
  const colors = lookPalette(look?.palette).colors;
  return {
    id: 'stack',
    ...base,
    stack: normalizeEdgeStack([
      {
        id: crypto.randomUUID(),
        enabled: true,
        stroke: { ...edgeTypeDefaults('stroke', look?.stroke || 'neon'), color: colors[0] },
        fill: { ...edgeTypeDefaults('fill', look?.fill || 'none'), color: colors[1], color2: [0, 0, 0, 0] },
        animation: { type: 'none' },
        blendMode: 'normal',
        opacity: 1,
      },
    ]),
  };
}

/** A new edge effect for "Add edge effect": a glowing outline in the palette's first colour. */
export function newEdgeEffect(palette?: string): EdgeEffect {
  const [a] = lookPalette(palette).colors;
  return {
    id: crypto.randomUUID(),
    enabled: true,
    stroke: { ...edgeTypeDefaults('stroke', 'glow'), type: 'glow', color: a },
    fill: { ...edgeTypeDefaults('fill', 'none'), type: 'none' },
    animation: { type: 'none' },
    blendMode: 'add',
    opacity: 1,
  };
}

/** One effect of a stack changed; the others as they were. */
export function withEdgeEffect(look: LookConfig, index: number, change: (e: EdgeEffect) => EdgeEffect): LookConfig {
  const stack = (look.stack ?? []).map((e, i) => (i === index ? change(e) : e));
  return { ...look, stack };
}

/** A part switched to another type: that type's defaults, keeping the colours already chosen. */
export function withPartType(e: EdgeEffect, kind: 'stroke' | 'fill' | 'animation', type: string): EdgeEffect {
  const keep: Record<string, unknown> = {};
  for (const key of ['color', 'color2']) if (Array.isArray(e[kind]?.[key])) keep[key] = e[kind][key];
  return { ...e, [kind]: { ...edgeTypeDefaults(kind, type), ...(kind === 'animation' ? {} : keep), type } };
}
