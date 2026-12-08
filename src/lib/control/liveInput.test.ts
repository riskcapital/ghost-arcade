import { describe, expect, it, vi } from 'vitest';

// The real sources pull in the whole app; the pencil is a plain record here.
const pencil: Record<string, number> = {};
vi.mock('./signalBusSources', () => ({ setPencilSignal: (axis: string, v: number) => { pencil[axis] = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : NaN; } }));

import { onLiveInput, parseLiveInput, receiveLiveInput } from './liveInput';
import { ipadSensor, ipadSensorIndex } from './ipadSensors';

const read = (id: string) => (id.startsWith('pencil:') ? pencil[id.slice(7)]! : ipadSensor(ipadSensorIndex(id.slice(12))));

describe('studio_live_input', () => {
  it('checks every field and keeps at most eight fingers', () => {
    const touches = Array.from({ length: 12 }, (_, i) => ({ id: i, x: 2, y: -1, vx: 999 }));
    const input = parseLiveInput({ type: 'studio_live_input', tool: 'nope', color: [2, 0.5, -1], touches, pencil: { x: 0.2 } })!;
    expect(input.tool).toBe('bus');
    expect(input.color).toEqual([1, 0.5, 0]);
    expect(input.touches).toHaveLength(8);
    expect(input.touches[0]).toMatchObject({ x: 1, y: 0, vx: 50 });
    expect(input.pencil).toBeUndefined();
    expect(parseLiveInput({ type: 'other' })).toBeNull();
  });

  it('publishes the Pencil, fingers and tilt on the signal bus', () => {
    receiveLiveInput({
      type: 'studio_live_input', tool: 'smoke',
      pencil: { x: 0.25, y: 0.75, pressure: 0.6, alt: 0, az: Math.PI, vx: 4, vy: 0, down: true },
      touches: [{ id: 1, x: 0, y: 0 }, { id: 2, x: 1, y: 1 }],
      imu: { roll: Math.PI / 2, pitch: 0, yaw: 0, shake: 0.3 },
    });
    expect(read('pencil:x')).toBeCloseTo(0.25);
    expect(read('pencil:pressure')).toBeCloseTo(0.6);
    expect(read('pencil:tilt')).toBeCloseTo(1);
    expect(read('pencil:azimuth')).toBeCloseTo(0.5);
    expect(read('pencil:velocity')).toBeCloseTo(1);
    expect(read('pencil:down')).toBe(1);
    expect(read('sensor:ipad.touch2x')).toBe(1);
    expect(read('sensor:ipad.spread')).toBeCloseTo(1);
    expect(read('sensor:ipad.roll')).toBeCloseTo(1);
    expect(read('sensor:ipad.shake')).toBeCloseTo(0.3);
    // Fingers lifted: their signals let go (NaN holds a route's last value).
    receiveLiveInput({ type: 'studio_live_input', touches: [], pencil: { x: 0.25, y: 0.75, down: false } });
    expect(read('sensor:ipad.touch1x')).toBeNaN();
    expect(read('pencil:pressure')).toBe(0);
  });

  it('hands each message to the instruments listening', () => {
    const got: string[] = [];
    const off = onLiveInput((i) => got.push(i.tool));
    receiveLiveInput({ type: 'studio_live_input', tool: 'ink' });
    off();
    receiveLiveInput({ type: 'studio_live_input', tool: 'ink' });
    expect(got).toEqual(['ink']);
  });
});
