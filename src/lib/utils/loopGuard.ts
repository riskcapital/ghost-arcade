/**
 * The browser render loop's teardown guard: a disposed flag plus the error
 * back-off timer, kept apart from the animation-frame handle. Cancelling an
 * animation frame does not stop a timeout, so a back-off stored in the frame
 * slot restarted a loop after its canvas was destroyed.
 */
export function createLoopGuard() {
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  return {
    get disposed() {
      return disposed;
    },
    /** Run `fn` after `ms`, unless the loop is disposed first. */
    retryLater(fn: () => void, ms: number) {
      if (disposed) return;
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        if (!disposed) fn();
      }, ms);
    },
    dispose() {
      disposed = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
  };
}
