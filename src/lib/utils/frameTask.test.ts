import { describe, expect, it, vi } from 'vitest';
import { createFrameTask, type FrameTaskHost } from './frameTask';

function fakeHost(withRaf = true) {
  const frames = new Map<number, () => void>();
  const timers = new Map<number, () => void>();
  let next = 1;
  const host: FrameTaskHost = {
    ...(withRaf ? {
      requestAnimationFrame: (cb: () => void) => { const id = next++; frames.set(id, cb); return id; },
      cancelAnimationFrame: (id: number) => { frames.delete(id); },
    } : {}),
    setTimeout: (cb: () => void) => { const id = next++; timers.set(id, cb); return id; },
    clearTimeout: (id: number) => { timers.delete(id); },
  };
  const runFrame = () => { const cbs = [...frames.values()]; frames.clear(); cbs.forEach((cb) => cb()); };
  const runTimers = () => { const cbs = [...timers.values()]; timers.clear(); cbs.forEach((cb) => cb()); };
  return { host, frames, timers, runFrame, runTimers };
}

describe('createFrameTask', () => {
  it('runs once per frame however often it is asked for', () => {
    const fake = fakeHost();
    const task = vi.fn();
    const t = createFrameTask(task, { host: fake.host });
    for (let i = 0; i < 12; i++) t.schedule();
    expect(task).not.toHaveBeenCalled();
    expect(t.pending).toBe(true);
    fake.runFrame();
    expect(task).toHaveBeenCalledTimes(1);
    // The backup timer was dropped with it.
    expect(fake.timers.size).toBe(0);
    fake.runTimers();
    expect(task).toHaveBeenCalledTimes(1);
    t.schedule();
    fake.runFrame();
    expect(task).toHaveBeenCalledTimes(2);
  });

  it('still runs in a hidden window, where no frame comes', () => {
    const fake = fakeHost();
    const task = vi.fn();
    const t = createFrameTask(task, { host: fake.host });
    t.schedule();
    fake.runTimers();
    expect(task).toHaveBeenCalledTimes(1);
    expect(fake.frames.size).toBe(0);
  });

  it('runs without animation frames at all', () => {
    const fake = fakeHost(false);
    const task = vi.fn();
    createFrameTask(task, { host: fake.host }).schedule();
    fake.runTimers();
    expect(task).toHaveBeenCalledTimes(1);
  });

  it('flushes a waiting run now and cancels one', () => {
    const fake = fakeHost();
    const task = vi.fn();
    const t = createFrameTask(task, { host: fake.host });
    t.flush();
    expect(task).not.toHaveBeenCalled();
    t.schedule();
    t.flush();
    expect(task).toHaveBeenCalledTimes(1);
    fake.runFrame();
    fake.runTimers();
    expect(task).toHaveBeenCalledTimes(1);
    t.schedule();
    t.cancel();
    fake.runFrame();
    fake.runTimers();
    expect(task).toHaveBeenCalledTimes(1);
    expect(t.pending).toBe(false);
  });
});
