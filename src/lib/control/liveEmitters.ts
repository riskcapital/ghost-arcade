/**
 * The Touch Stage's fingers and Pencil as emitters for one desktop layer's
 * smoke or ink (PT-8): each finger (and the Pencil while it touches) becomes
 * a point in the volume that pours colour where it is and blows the way it
 * moves. Tilting the iPad steers the wind. Fed by `studio_live_input` messages
 * that name the layer; quiet after a moment without one.
 */
// Types only: the render sync reads this module, and must not pull in the signal bus.
import type { LiveInput } from './liveInput';

export interface LiveEmitter {
  /** Position in the volume, -1..1 (y up). */
  x: number; y: number; z: number;
  /** How it moves, volume units per second. */
  vx: number; vy: number;
  /** Pressure or finger force, 0..1. */
  force: number;
  color: [number, number, number] | null;
}
export interface LiveEmitterSet {
  emitters: LiveEmitter[];
  /** Extra wind from the iPad's tilt, or null. */
  wind: [number, number] | null;
  tool: LiveInput['tool'];
  /** How hard the iPad is being shaken, 0..1 (0 without motion). */
  shake?: number;
}

/** A layer stops following the iPad this long after the last message. */
export const LIVE_EMITTER_TIMEOUT_MS = 300;
const MAX = 8;

export function emittersFromInput(input: LiveInput): LiveEmitterSet {
  const emitters: LiveEmitter[] = [];
  const p = input.pencil;
  if (p?.down) {
    // An upright Pencil pours at the front of the volume; laid down, at the back.
    const z = (p.alt / (Math.PI / 2)) * 2 - 1;
    emitters.push({ x: p.x * 2 - 1, y: 1 - p.y * 2, z, vx: p.vx * 2, vy: -p.vy * 2, force: p.pressure, color: input.color ?? null });
  }
  for (const t of input.touches) {
    if (emitters.length >= MAX) break;
    emitters.push({ x: t.x * 2 - 1, y: 1 - t.y * 2, z: 0, vx: t.vx * 2, vy: -t.vy * 2, force: t.force, color: input.color ?? null });
  }
  const imu = input.imu;
  return { emitters, wind: imu ? [Math.sin(imu.roll) * 1.5, -Math.sin(imu.pitch) * 1.5] : null, tool: input.tool, shake: imu?.shake ?? 0 };
}

const latest = new Map<string, { set: LiveEmitterSet; at: number }>();

/** Keep the latest input for the layer it names (liveInput.ts calls this for every message). */
export function recordLiveInput(input: LiveInput, now = performance.now()): void {
  if (input.targetLayerId) latest.set(input.targetLayerId, { set: emittersFromInput(input), at: now });
}

/** What the iPad is doing on this layer now, or null (nobody touching, or quiet too long). */
export function liveEmittersFor(layerId: string, now = performance.now()): LiveEmitterSet | null {
  const got = latest.get(layerId);
  if (!got) return null;
  if (now - got.at > LIVE_EMITTER_TIMEOUT_MS) { latest.delete(layerId); return null; }
  return got.set.emitters.length || got.set.wind ? got.set : null;
}

type SplatPointer = { x: number; y: number; active: boolean; down: boolean };
/**
 * A point-graph splat layer under the Touch Stage: the first finger (or the Pencil) is the
 * pointer, and Attract, Repel or Vortex picks what it does to the cloud.
 */
export function liveSplatPointer(live: LiveEmitterSet | null, own: SplatPointer): { pointer: SplatPointer; pointerMode?: 'attract' | 'repel' | 'swirl' } {
  const e = live?.emitters[0];
  const mode = live?.tool === 'attract' ? 'attract' : live?.tool === 'repel' || live?.tool === 'sculpt' ? 'repel' : live?.tool === 'vortex' ? 'swirl' : null;
  if (!e || !mode) return { pointer: own };
  return { pointer: { x: (e.x + 1) / 2, y: (1 - e.y) / 2, active: true, down: true }, pointerMode: mode };
}
