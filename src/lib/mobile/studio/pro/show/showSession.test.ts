import { describe, expect, it, vi } from 'vitest';
import { ShowSession } from './showSession.svelte';
import type { ShowRunner } from './showRunner';

/** A runner that only records what the session asked of it. */
function fakeRunner() {
  return { back: vi.fn(() => []), stop: vi.fn(), go: vi.fn(() => []), playing: false, holding: false, following: false, tick: () => [] } as unknown as ShowRunner & { back: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> };
}

vi.stubGlobal('requestAnimationFrame', () => 1);
vi.stubGlobal('cancelAnimationFrame', () => {});

describe('show lock', () => {
  it('Back still works while locked, as the Run panel promises', () => {
    const ss = new ShowSession();
    const r = fakeRunner();
    ss.runner = r;
    ss.locked = true;
    ss.back();
    expect(r.back).toHaveBeenCalledOnce();
  });
  it('Stop is refused while locked (one stray tap must not end the show)', () => {
    const ss = new ShowSession();
    const r = fakeRunner();
    ss.runner = r;
    ss.locked = true;
    ss.stopShow();
    expect(r.stop).not.toHaveBeenCalled();
    ss.locked = false;
    ss.stopShow();
    expect(r.stop).toHaveBeenCalledOnce();
  });
});
