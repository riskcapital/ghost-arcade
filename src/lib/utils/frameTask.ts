/**
 * Run a task at most once per animation frame, however often it is asked for.
 *
 * Dragging a slider fires a store update on every mousemove, often several
 * per frame; work that only matters once per frame (rebuilding and sending a
 * payload to the render core) is asked for with `schedule()` and done once,
 * at the next frame. Unlike createFrameCoalescer (pointer handlers, which
 * only run while the window is in front), a timer backs the animation frame
 * up: a hidden or minimised editor gets no animation frames, and an output
 * change made then (from a remote, a cue, a schedule) must still land.
 */

export interface FrameTask {
  /** Ask for the task to run at the next frame (once, however often asked). */
  schedule(): void;
  /** Run it now if it is waiting. */
  flush(): void;
  /** Drop a waiting run. */
  cancel(): void;
  readonly pending: boolean;
}

export interface FrameTaskHost {
  requestAnimationFrame?: (cb: () => void) => number;
  cancelAnimationFrame?: (id: number) => void;
  setTimeout: (cb: () => void, ms: number) => unknown;
  clearTimeout: (id: any) => void;
}

function defaultHost(): FrameTaskHost {
  const g = globalThis as any;
  return {
    requestAnimationFrame: typeof g.requestAnimationFrame === 'function' ? g.requestAnimationFrame.bind(g) : undefined,
    cancelAnimationFrame: typeof g.cancelAnimationFrame === 'function' ? g.cancelAnimationFrame.bind(g) : undefined,
    setTimeout: g.setTimeout.bind(g),
    clearTimeout: g.clearTimeout.bind(g),
  };
}

export function createFrameTask(
  task: () => void,
  { fallbackMs = 50, host = defaultHost() }: { fallbackMs?: number; host?: FrameTaskHost } = {},
): FrameTask {
  let raf: number | null = null;
  let timer: unknown = null;
  let pending = false;

  const clear = () => {
    if (raf !== null) host.cancelAnimationFrame?.(raf);
    if (timer !== null) host.clearTimeout(timer);
    raf = null;
    timer = null;
  };

  const run = () => {
    if (!pending) return;
    pending = false;
    clear();
    task();
  };

  return {
    schedule() {
      if (pending) return;
      pending = true;
      if (host.requestAnimationFrame) raf = host.requestAnimationFrame(run);
      timer = host.setTimeout(run, fallbackMs);
    },
    flush: run,
    cancel() {
      pending = false;
      clear();
    },
    get pending() {
      return pending;
    },
  };
}
