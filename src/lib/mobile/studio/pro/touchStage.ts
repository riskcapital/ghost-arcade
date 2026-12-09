/**
 * The Touch Stage: what the iPad plays on the desktop layer picked in Desktop
 * Link, chosen by that layer's kind. Every pad also streams the Pencil, the
 * fingers and the tilt onto the desktop's signal bus.
 */
import type { LiveTool } from './liveInputSender';

export type DeskInstrument = 'smoke' | 'ink' | 'liquid' | 'splat' | 'neon' | 'world' | 'bus';
export type StageTool = { id: LiveTool | 'ignite' | 'pour-fluid' | 'balls' | 'neon' | 'glow'; label: string };

export const INSTRUMENTS: Record<DeskInstrument, { label: string; hint: string; tools: StageTool[] }> = {
  smoke: { label: 'Smoke', hint: 'Each finger pours smoke; flick to shoot it. Press harder with the Pencil for a bigger plume.', tools: [{ id: 'smoke', label: 'Smoke' }] },
  ink: { label: 'Ink cloud', hint: 'Each finger pours ink where it touches.', tools: [{ id: 'ink', label: 'Ink' }] },
  liquid: { label: 'Liquid', hint: 'Pour: the spout follows the Pencil, pressure is the flow. Pull, Push and Vortex move the pool and conduct the layer\'s Dust in the beams. With Tilt on, tilt the iPad to slosh it and shake it to burst the dust.', tools: [{ id: 'pour', label: 'Pour' }, { id: 'attract', label: 'Pull' }, { id: 'sculpt', label: 'Push' }, { id: 'vortex', label: 'Vortex' }] },
  splat: { label: 'Splat', hint: 'Drag over the cloud to pull, push or swirl it. In Forge mode, Spotlight sweeps the key light round the subject as you drag, and Shatter breaks what the Pencil touches into shards that spring back on the next beat.', tools: [{ id: 'attract', label: 'Pull' }, { id: 'repel', label: 'Push' }, { id: 'vortex', label: 'Swirl' }, { id: 'spotlight', label: 'Spotlight' }, { id: 'shatter', label: 'Shatter' }] },
  neon: { label: 'Neon', hint: 'Draw light on the desktop\'s light painting. Bounce casts it onto the wall as real light with soft shadows.', tools: [{ id: 'neon', label: 'Neon' }, { id: 'glow', label: 'Glow' }, { id: 'fire', label: 'Fire' }] },
  world: { label: '3D world', hint: 'Tap the picture to act on the world there.', tools: [{ id: 'pour-fluid', label: 'Pour' }, { id: 'ignite', label: 'Fire' }, { id: 'balls', label: 'Balls' }] },
  bus: { label: 'Signal pad', hint: 'The Pencil, your fingers and the iPad\'s tilt reach the desktop as Pencil and iPad signals. Route any slider there to them.', tools: [{ id: 'bus', label: 'Signals' }] },
};

const SMOKE = new Set(['3d-smoke']);

/** The pad for one layer of the desktop's sync. */
export function deskInstrument(raw: unknown): DeskInstrument {
  const l = (raw ?? {}) as { type?: unknown; gpuLayerContent?: { shaderId?: unknown }; source?: { effectSource?: { interactiveScene?: unknown } } };
  const shader = typeof l.gpuLayerContent?.shaderId === 'string' ? l.gpuLayerContent.shaderId.trim().toLowerCase() : '';
  if (l.type === 'gpu' && SMOKE.has(shader)) return 'smoke';
  if (l.type === 'gpu' && shader === 'ink-cloud') return 'ink';
  if (l.type === 'gpu' && shader === 'forge-matter') return 'liquid';
  if (l.type === 'splat') return 'splat';
  if (l.type === 'lightpainting') return 'neon';
  if (l.source?.effectSource?.interactiveScene) return 'world';
  return 'bus';
}

/** Twelve colours to pour with, the first is the layer's own. */
export const STAGE_COLOURS: ([number, number, number] | null)[] = [
  null, [1, 0.18, 0.4], [1, 0.55, 0.1], [1, 0.9, 0.2], [0.3, 1, 0.45], [0.1, 0.85, 1], [0.3, 0.4, 1], [0.7, 0.3, 1], [1, 1, 1],
];
