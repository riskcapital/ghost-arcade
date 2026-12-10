/**
 * The iPad's live sensors over Desktop Link (Ghost Arcade Pro's Touch Stage),
 * as `sensor:ipad.<id>` signals 0..1. Written by liveInput.ts, read by the
 * signal bus. NaN: not seen yet (a route holds its last value).
 */
export const IPAD_SENSORS = [
  { id: 'roll', label: 'iPad · Roll' },
  { id: 'pitch', label: 'iPad · Pitch' },
  { id: 'yaw', label: 'iPad · Yaw' },
  { id: 'shake', label: 'iPad · Shake' },
  { id: 'spread', label: 'iPad · Two-finger spread' },
  ...[1, 2, 3, 4].flatMap((n) => [
    { id: `touch${n}x`, label: `iPad · Finger ${n} X` },
    { id: `touch${n}y`, label: `iPad · Finger ${n} Y` },
  ]),
] as const;

const index = new Map<string, number>(IPAD_SENSORS.map((s, i) => [s.id, i]));
const values = new Float32Array(IPAD_SENSORS.length).fill(NaN);

export function ipadSensorIndex(id: string): number {
  return index.get(id) ?? -1;
}
export function ipadSensor(i: number): number {
  return values[i]!;
}
export function setIpadSensor(id: string, value: number): void {
  const i = index.get(id);
  if (i !== undefined) values[i] = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : NaN;
}
