import { describe, expect, it } from 'vitest';
import { DmxUniverses, fixtureAddress, readDmxFixture, strobeGate } from './dmxFixtures';

describe('DMX desk lights', () => {
  it('lights in one element take consecutive channel blocks', () => {
    expect(fixtureAddress('mover', 1, 0)).toBe(1);
    expect(fixtureAddress('mover', 1, 2)).toBe(17);
    expect(fixtureAddress('wash', 10, 1)).toBe(16);
    expect(fixtureAddress('blinder', 100, 3)).toBe(115);
  });

  it('reads a moving head: pan, tilt, dimmer, RGB, strobe, zoom', () => {
    const u = new Uint8Array(512);
    u.set([255, 0, 255, 255, 128, 0, 0, 255], 9); // address 10
    const s = readDmxFixture('mover', u, 10)!;
    expect(s.pan).toBe(1);
    expect(s.tilt).toBe(0);
    expect(s.dimmer).toBe(1);
    expect([s.r, Math.round(s.g * 100) / 100, s.b]).toEqual([1, 0.5, 0]);
    expect(s.strobeHz).toBe(0);
    expect(s.zoom).toBe(1);
  });

  it('a wash has no pan/tilt (centred) and a fixture past channel 512 is skipped', () => {
    const u = new Uint8Array(512);
    u.set([200, 10, 20, 30, 0, 0], 0);
    const s = readDmxFixture('wash', u, 1)!;
    expect(s.pan).toBe(0.5);
    expect(s.dimmer).toBeCloseTo(200 / 255);
    expect(readDmxFixture('wash', u, 510)).toBeNull();
    expect(readDmxFixture('wash', null, 1)).toBeNull();
  });

  it('strobe: low values are open, higher values flash on a third of each cycle', () => {
    const u = new Uint8Array(512);
    u[4] = 255; // blinder strobe channel
    const s = readDmxFixture('blinder', u, 1)!;
    expect(s.strobeHz).toBeCloseTo(20);
    expect(strobeGate(0, 1.23)).toBe(1);
    expect(strobeGate(2, 0.1)).toBe(1);
    expect(strobeGate(2, 0.3)).toBe(0);
  });

  it('applies change batches as [channel, value] pairs', () => {
    const d = new DmxUniverses();
    d.apply({ universes: [{ universe: 3, changes: [0, 255, 511, 7] }] });
    (globalThis as any).window = undefined;
    const u = (d as any).data.get(3) as Uint8Array;
    expect(u[0]).toBe(255);
    expect(u[511]).toBe(7);
  });
});
