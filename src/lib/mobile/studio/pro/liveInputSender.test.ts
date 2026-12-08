import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveInputSender, imuFrom } from './liveInputSender';

const rect = { left: 0, top: 0, width: 1000, height: 500 };
const pen = (x: number, y: number, t: number, pressure = 0.8) => ({ pointerId: 1, pointerType: 'pen', clientX: x, clientY: y, pressure, altitudeAngle: 1, azimuthAngle: 2, timeStamp: t });
const finger = (id: number, x: number, y: number, t: number) => ({ pointerId: id, pointerType: 'touch', clientX: x, clientY: y, pressure: 0, width: 40, height: 40, timeStamp: t });

describe('LiveInputSender', () => {
  let clock = 0;
  beforeEach(() => { vi.useFakeTimers(); clock = 0; });
  afterEach(() => vi.useRealTimers());

  it('sends at most about 60 times a second, and only when something changed', () => {
    const sent: any[] = [];
    const s = new LiveInputSender((m) => (sent.push(m), true), () => clock);
    s.pointer(pen(500, 250, 0), rect, 'down');
    s.pointer(pen(510, 250, 4), rect, 'move');
    vi.advanceTimersByTime(0);
    expect(sent).toHaveLength(1);
    clock = 5;
    s.pointer(pen(600, 250, 100), rect, 'move');
    vi.advanceTimersByTime(5);
    expect(sent).toHaveLength(1);
    clock = 17; vi.advanceTimersByTime(12);
    expect(sent).toHaveLength(2);
    expect(sent[1].pencil).toMatchObject({ x: 0.6, y: 0.5, pressure: 0.8, down: true, alt: 1, az: 2 });
    expect(sent[1].pencil.vx).toBeCloseTo(0.09 / 0.096, 3);
    clock = 100; vi.advanceTimersByTime(100);
    expect(sent).toHaveLength(2);
  });

  it('tracks up to eight fingers, drops lifted ones, and lets go of everything on release', () => {
    const sent: any[] = [];
    const s = new LiveInputSender((m) => (sent.push(m), true), () => clock);
    for (let i = 0; i < 10; i++) s.pointer(finger(10 + i, i * 50, 100, 0), rect, 'down');
    s.flush();
    expect(sent[0].touches).toHaveLength(8);
    expect(sent[0].touches[0]).toMatchObject({ x: 0, y: 0.2, radius: 0.02, force: 0.5 });
    s.pointer(finger(10, 0, 0, 10), rect, 'up');
    clock = 50; s.flush();
    expect(sent[1].touches).toHaveLength(7);
    s.pointer(pen(0, 0, 0), rect, 'down');
    s.release(); clock = 100; s.flush();
    expect(sent[2].touches).toHaveLength(0);
    expect(sent[2].pencil).toMatchObject({ down: false, pressure: 0 });
  });

  it('turns device motion into tilt in radians and a 0..1 shake', () => {
    const imu = imuFrom({ alpha: 90, beta: 45, gamma: -30 }, { x: 0, y: 25, z: 0 });
    expect(imu.yaw).toBeCloseTo(Math.PI / 2);
    expect(imu.pitch).toBeCloseTo(Math.PI / 4);
    expect(imu.roll).toBeCloseTo(-Math.PI / 6);
    expect(imu.shake).toBe(1);
    expect(imuFrom({ gamma: 10 }, null, { roll: (10 * Math.PI) / 180, pitch: 0 }).roll).toBeCloseTo(0);
  });
});

import { deskInstrument } from './touchStage';
describe('Touch Stage pads', () => {
  it('picks the pad from the desktop layer', () => {
    expect(deskInstrument({ type: 'gpu', gpuLayerContent: { shaderId: '3D-Smoke ' } })).toBe('smoke');
    expect(deskInstrument({ type: 'gpu', gpuLayerContent: { shaderId: 'ink-cloud' } })).toBe('ink');
    expect(deskInstrument({ type: 'interactive', source: { effectSource: { interactiveScene: {} } } })).toBe('world');
    expect(deskInstrument({ type: 'gpu', gpuLayerContent: { shaderId: 'forge-matter' } })).toBe('liquid');
    expect(deskInstrument({ type: 'splat' })).toBe('splat');
    expect(deskInstrument({ type: 'lightpainting' })).toBe('neon');
    expect(deskInstrument({ type: 'media' })).toBe('bus');
    expect(deskInstrument(null)).toBe('bus');
  });
});
