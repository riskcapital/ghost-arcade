import { afterEach, expect, it, vi } from 'vitest';
import { createLoopGuard } from './loopGuard';

afterEach(() => vi.useRealTimers());

it('six frame errors then teardown during the back-off: no frame runs afterwards', () => {
  vi.useFakeTimers();
  const guard = createLoopGuard();
  let frames = 0;
  const animate = () => { frames++; };
  // The loop has hit its error streak and backs off for a second.
  guard.retryLater(animate, 1000);
  vi.advanceTimersByTime(400);
  guard.dispose(); // the canvas is destroyed mid back-off
  vi.advanceTimersByTime(5000);
  expect(frames).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
  guard.retryLater(animate, 10);
  vi.advanceTimersByTime(100);
  expect(frames).toBe(0);
});
