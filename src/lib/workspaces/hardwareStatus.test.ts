import { describe, expect, it } from 'vitest';
import { cameraStatus, dmxInStatus, kinectStatus, lidarStatus, outputsReadout, pixelMapStatus, wledStatus } from './hardwareStatus';

describe('hardware dock status', () => {
  it('WLED: not set up, off, sending, stalled', () => {
    expect(wledStatus([], {}, [], 0).state).toBe('off');
    expect(wledStatus([{ enabled: false, ledCount: 300 }], {}, ['a'], 0)).toMatchObject({ state: 'idle', meta: '1 controller · off' });
    const two = [{ enabled: true, ledCount: 300 }, { enabled: true, ledCount: 300 }];
    expect(wledStatus(two, { a: { updatedAt: 9000 }, b: { updatedAt: 9500 } }, ['a', 'b'], 10000)).toMatchObject({ state: 'live', meta: '2 controllers · 600 LEDs' });
    expect(wledStatus(two, { a: { updatedAt: 1000 } }, ['a', 'b'], 10000)).toMatchObject({ state: 'warn', meta: '2 controllers · 600 LEDs · not sending' });
  });

  it('pixel map: sending, blackout, errors', () => {
    const cfg = { enabled: true, fixtures: [{}, {}] };
    const stats = { sending: true, fps: 40, universes: 3, sendErrors: 0, lastError: null };
    expect(pixelMapStatus(null, null, false).state).toBe('off');
    expect(pixelMapStatus(cfg, stats, false)).toMatchObject({ state: 'live', meta: '3 universes · 40 fps' });
    expect(pixelMapStatus(cfg, stats, true)).toMatchObject({ state: 'warn', meta: 'Blackout' });
    expect(pixelMapStatus(cfg, { ...stats, sendErrors: 2, lastError: 'EHOSTUNREACH' }, false)).toMatchObject({ state: 'error', meta: 'EHOSTUNREACH' });
    expect(pixelMapStatus({ ...cfg, enabled: false }, stats, false).state).toBe('idle');
  });

  it('DMX in: off, listening with and without data', () => {
    const dmx = { enabled: true, listening: true, lastError: null, artnet: true, sacn: false, universes: [0] };
    expect(dmxInStatus({ ...dmx, enabled: false }, 0, 0).state).toBe('off');
    expect(dmxInStatus(dmx, 9500, 10000)).toMatchObject({ state: 'live', meta: 'Art-Net · universe 0' });
    expect(dmxInStatus(dmx, 1000, 10000)).toMatchObject({ state: 'idle', meta: 'Art-Net · universe 0 · no data' });
  });

  it('Kinect, camera and phone', () => {
    expect(kinectStatus({ polling: false, reading: null, error: null }).state).toBe('off');
    expect(kinectStatus({ polling: true, reading: { present: true }, error: null })).toMatchObject({ state: 'live', meta: 'Tracking a person' });
    expect(cameraStatus({ running: true, starting: false, error: null }).state).toBe('live');
    expect(cameraStatus({ running: false, starting: false, error: 'No camera' }).state).toBe('error');
    expect(lidarStatus(false, { status: 'idle', label: '', error: '' })).toMatchObject({ state: 'off', meta: 'No phone' });
    expect(lidarStatus(true, { status: 'live', label: 'iPhone · 30 fps', error: '' })).toMatchObject({ state: 'live', meta: 'iPhone · 30 fps' });
  });

  it('outputs readout', () => {
    expect(outputsReadout({ kind: 'live', count: 2, fps: 59.6 })).toEqual({ state: 'live', text: '2 screens live · 60 fps' });
    expect(outputsReadout({ kind: 'idle', count: 0 }).text).toBe('Outputs closed');
  });
});
