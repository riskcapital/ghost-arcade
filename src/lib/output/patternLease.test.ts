import { describe, expect, it } from 'vitest';
import { PATTERN_LEASE_MS, PatternLease, type PatternFrames } from './patternLease';

function rig(initial: PatternFrames = null) {
  let frames: PatternFrames = initial;
  let t = 0;
  const lease = new PatternLease(() => frames, (f) => (frames = f), () => t);
  return { lease, frames: () => frames, advance: (ms: number) => (t += ms) };
}

describe('scan patterns on the projectors: one owner at a time (audit 01)', () => {
  it('a late end from an earlier scan clears nothing a newer scan put up', () => {
    const { lease, frames } = rig();
    expect(lease.show('A', { left: 2, right: 0 }).ok).toBe(true);
    expect(lease.end('A')).toBe(true);
    const b = lease.show('B', { left: 0, right: 3 });
    expect(b.ok).toBe(true);
    expect(lease.end('A')).toBe(false); // A ends late
    expect(frames()).toEqual({ left: 0, right: 3 });
  });

  it('refuses a second scan while the first holds the projectors', () => {
    const { lease, frames } = rig();
    lease.show('A', { left: 2 });
    const b = lease.show('B', { left: 5 });
    expect(b.ok).toBe(false);
    expect(frames()).toEqual({ left: 2 });
  });

  it('an acknowledgement for a frame that was replaced is not sent', () => {
    const { lease } = rig();
    const first = lease.show('A', { left: 1 });
    const second = lease.show('A', { left: 2 });
    if (!first.ok || !second.ok) throw new Error('unexpected');
    expect(lease.stillShowing('A', first.generation)).toBe(false);
    expect(lease.stillShowing('A', second.generation)).toBe(true);
    lease.end('A');
    expect(lease.stillShowing('A', second.generation)).toBe(false);
  });

  it('ending, dropping or expiring puts back exactly what was there before', () => {
    const { lease, frames, advance } = rig({ left: 7 }); // a local calibration was showing a checker
    lease.show('A', { left: 1, right: 0 });
    advance(PATTERN_LEASE_MS + 1);
    expect(lease.expire()).toBe(true);
    expect(frames()).toEqual({ left: 7 });
    // After expiry another scan may take over.
    expect(lease.show('B', { left: 3 }).ok).toBe(true);
    expect(lease.end('B')).toBe(true);
    expect(frames()).toEqual({ left: 7 });
  });

  it('each show renews the lease', () => {
    const { lease, advance } = rig();
    lease.show('A', { left: 1 });
    for (let i = 0; i < 5; i++) { advance(PATTERN_LEASE_MS - 1000); expect(lease.show('A', { left: i }).ok).toBe(true); }
    expect(lease.current.owner).toBe('A');
  });
});
