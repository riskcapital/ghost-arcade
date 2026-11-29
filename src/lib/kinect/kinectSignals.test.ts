import { describe, expect, it } from 'vitest';
import {
  ZONE_BASE_NOTE, ccBytes, decodeMask, nextZoneOn, oscAddress, readingValues, zoneLevel, zoneNoteBytes, zonesForCore,
  type KinectReading,
} from './kinectSignals';

const reading: KinectReading = {
  present: true,
  body: { x: 0.5, y: 0.55, z: 0.4 },
  top: { x: 0.5, y: 0.2 },
  width: 0.3,
  motion: 0.2,
  hands: {
    left: { x: 0.3, y: 0.4, z: 0.38, reach: 0.1 },
    right: { x: 0.85, y: 0.3, z: 0.35, reach: 0.9 },
    spread: 0.6,
  },
  zones: [0.02],
};

describe('kinect signals', () => {
  it('turns a reading into 0..1 values, height from the top of the body', () => {
    const v = readingValues(reading);
    expect(v['body.present']).toBe(1);
    expect(v['body.height']).toBeCloseTo(0.8);
    expect(v['hand.right.reach']).toBeCloseTo(0.9);
    expect(v['hands.spread']).toBeCloseTo(0.6);
  });

  it('holds positions but drops presence and motion when nobody is there', () => {
    const before = readingValues(reading);
    const after = readingValues({ present: false }, before);
    expect(after['body.present']).toBe(0);
    expect(after['body.motion']).toBe(0);
    expect(after['body.x']).toBe(before['body.x']);
  });

  it('zones switch on and off with hysteresis', () => {
    expect(zoneLevel(0.015, { fullArea: 0.03 })).toBeCloseTo(0.5);
    expect(nextZoneOn(false, 0.4)).toBe(false);
    expect(nextZoneOn(false, 0.6)).toBe(true);
    expect(nextZoneOn(true, 0.3)).toBe(true);
    expect(nextZoneOn(true, 0.2)).toBe(false);
  });

  it('sends the core a picture rect and a depth slice in mm', () => {
    const [z] = zonesForCore([{ id: 'a', name: 'A', x: 0.8, y: 0.1, w: 0.5, h: 0.2, nearM: 1, farM: 0.5, fullArea: 0.03 }]);
    expect(z).toEqual({ x0: 0.8, y0: 0.1, x1: 1, y1: expect.closeTo(0.3), near_mm: 1000, far_mm: 1050 });
  });

  it('builds OSC addresses and MIDI messages', () => {
    expect(oscAddress('/kinect/', 'hand.left.x')).toBe('/kinect/hand/left/x');
    expect(oscAddress('/kinect', '', 2)).toBe('/kinect/zone/2');
    expect(zoneNoteBytes(0, true, 1)).toEqual([0x90, ZONE_BASE_NOTE, 100]);
    expect(zoneNoteBytes(2, false, 10)).toEqual([0x89, ZONE_BASE_NOTE + 2, 0]);
    expect(ccBytes(21, 1, 1)).toEqual([0xb0, 21, 127]);
  });

  it('decodes the 80x60 mask and rejects anything else', () => {
    const bytes = new Uint8Array(80 * 60).fill(7);
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    expect(decodeMask(btoa(bin))?.[100]).toBe(7);
    expect(decodeMask(btoa('short'))).toBeNull();
  });
});
