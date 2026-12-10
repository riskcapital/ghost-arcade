/**
 * `studio_live_input`: Ghost Arcade Pro's Touch Stage streams the Apple Pencil,
 * up to eight fingers and the iPad's tilt about 60 times a second. Every
 * message lands on the signal bus (`pencil:*`, `sensor:ipad.*`), so any routed
 * slider follows it, and goes to the instruments listening (smoke, ink, ...).
 */
import { setPencilSignal } from './signalBusSources';
import { setIpadSensor } from './ipadSensors';
import { recordLiveInput } from './liveEmitters';

export const LIVE_TOOLS = ['smoke', 'ink', 'pour', 'sculpt', 'vortex', 'attract', 'repel', 'shatter', 'spotlight', 'fluid', 'fire', 'bus'] as const;
export type LiveTool = (typeof LIVE_TOOLS)[number];

export interface LivePencil { x: number; y: number; pressure: number; alt: number; az: number; vx: number; vy: number; down: boolean; hover: boolean }
export interface LiveTouch { id: number; x: number; y: number; vx: number; vy: number; force: number; radius: number }
export interface LiveImu { roll: number; pitch: number; yaw: number; ax: number; ay: number; az: number; shake: number }
export interface LiveInput {
  targetLayerId?: string;
  tool: LiveTool;
  color?: [number, number, number];
  pencil?: LivePencil;
  touches: LiveTouch[];
  imu?: LiveImu;
  /** The phone that sent it (stamped by the relay when known). */
  from?: string;
}

const n = (v: unknown, lo: number, hi: number, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
const unit = (v: unknown) => n(v, 0, 1);
const vel = (v: unknown) => n(v, -50, 50);

/** A checked copy of a `studio_live_input` message, or null when it isn't one. */
export function parseLiveInput(msg: unknown): LiveInput | null {
  if (!msg || typeof msg !== 'object') return null;
  const m = msg as Record<string, any>;
  if (m.type !== undefined && m.type !== 'studio_live_input') return null;
  const tool = LIVE_TOOLS.includes(m.tool) ? (m.tool as LiveTool) : 'bus';
  const out: LiveInput = { tool, touches: [] };
  if (typeof m.targetLayerId === 'string' && m.targetLayerId.length <= 200) out.targetLayerId = m.targetLayerId;
  if (typeof m.from === 'string') out.from = m.from;
  if (Array.isArray(m.color) && m.color.length >= 3) out.color = [unit(m.color[0]), unit(m.color[1]), unit(m.color[2])];
  const p = m.pencil;
  if (p && typeof p === 'object' && Number.isFinite(p.x) && Number.isFinite(p.y)) {
    out.pencil = {
      x: unit(p.x), y: unit(p.y), pressure: unit(p.pressure),
      alt: n(p.alt, 0, Math.PI / 2, Math.PI / 2), az: n(p.az, -Math.PI * 2, Math.PI * 2),
      vx: vel(p.vx), vy: vel(p.vy), down: p.down === true, hover: p.hover === true,
    };
  }
  if (Array.isArray(m.touches)) {
    for (const t of m.touches.slice(0, 8)) {
      if (!t || !Number.isFinite(t.x) || !Number.isFinite(t.y)) continue;
      out.touches.push({ id: n(t.id, 0, 1e9) | 0, x: unit(t.x), y: unit(t.y), vx: vel(t.vx), vy: vel(t.vy), force: n(t.force, 0, 1, 0.5), radius: n(t.radius, 0, 1, 0.02) });
    }
  }
  const i = m.imu;
  if (i && typeof i === 'object') {
    out.imu = { roll: n(i.roll, -Math.PI, Math.PI), pitch: n(i.pitch, -Math.PI, Math.PI), yaw: n(i.yaw, -Math.PI, Math.PI), ax: n(i.ax, -20, 20), ay: n(i.ay, -20, 20), az: n(i.az, -20, 20), shake: unit(i.shake) };
  }
  return out;
}

const turn = (a: number) => (((a / (Math.PI * 2)) % 1) + 1) % 1;

/** Put one message on the signal bus. */
export function publishLiveInput(input: LiveInput): void {
  const p = input.pencil;
  if (p) {
    setPencilSignal('x', p.x);
    setPencilSignal('y', p.y);
    setPencilSignal('pressure', p.down ? p.pressure : 0);
    // Upright Pencil: no tilt. Lying flat: full tilt.
    setPencilSignal('tilt', 1 - p.alt / (Math.PI / 2));
    setPencilSignal('azimuth', turn(p.az));
    setPencilSignal('velocity', Math.min(1, Math.hypot(p.vx, p.vy) / 4));
    setPencilSignal('down', p.down ? 1 : 0);
  }
  for (let k = 0; k < 4; k++) {
    const t = input.touches[k];
    setIpadSensor(`touch${k + 1}x`, t ? t.x : NaN);
    setIpadSensor(`touch${k + 1}y`, t ? t.y : NaN);
  }
  const [a, b] = input.touches;
  setIpadSensor('spread', a && b ? Math.hypot(a.x - b.x, a.y - b.y) / Math.SQRT2 : NaN);
  const imu = input.imu;
  if (imu) {
    // Tilt angles: level is the middle (0.5); a quarter turn either way is 0 or 1.
    setIpadSensor('roll', 0.5 + imu.roll / Math.PI);
    setIpadSensor('pitch', 0.5 + imu.pitch / Math.PI);
    setIpadSensor('yaw', turn(imu.yaw));
    setIpadSensor('shake', imu.shake);
  }
}

type Listener = (input: LiveInput) => void;
const listeners = new Set<Listener>();
/** Instruments that play from the iPad (smoke, ink, ...). Returns the unsubscribe. */
export function onLiveInput(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** A `studio_live_input` from Desktop Link: the signal bus, then every instrument. */
export function receiveLiveInput(msg: unknown): LiveInput | null {
  const input = parseLiveInput(msg);
  if (!input) return null;
  publishLiveInput(input);
  recordLiveInput(input);
  for (const fn of listeners) fn(input);
  return input;
}

/** A Pencil hover or stroke sample of light painting: on the bus as the Pencil too. */
export function pencilFromStroke(x: unknown, y: unknown, pressure: unknown, down: boolean): void {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  setPencilSignal('x', x as number);
  setPencilSignal('y', y as number);
  setPencilSignal('pressure', down ? (Number.isFinite(pressure) ? (pressure as number) : 0.5) : 0);
  setPencilSignal('down', down ? 1 : 0);
}
