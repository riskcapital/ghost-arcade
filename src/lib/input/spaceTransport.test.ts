import { afterEach, describe, expect, it } from 'vitest';
import { claimSpace, resetSpaceTransports, spaceTransport } from './spaceTransport';

afterEach(resetSpaceTransports);

describe('Space transport', () => {
  it('goes to the latest claim, and back when it is released', () => {
    const a = { id: 'a', toggle() {} };
    const b = { id: 'b', toggle() {} };
    const releaseA = claimSpace(a);
    const releaseB = claimSpace(b);
    expect(spaceTransport()).toBe(b);
    releaseB();
    expect(spaceTransport()).toBe(a);
    releaseA();
    expect(spaceTransport()).toBeNull();
  });

  it('skips a claim that cannot take Space right now, and re-claiming moves to the top', () => {
    let open = false;
    const a = { id: 'a', toggle() {} };
    const b = { id: 'b', toggle() {}, active: () => open };
    claimSpace(a);
    claimSpace(b);
    expect(spaceTransport()).toBe(a);
    open = true;
    expect(spaceTransport()).toBe(b);
    claimSpace(a);
    expect(spaceTransport()).toBe(a);
  });
});
