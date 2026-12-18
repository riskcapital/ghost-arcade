/**
 * When the autosave tick needs to export the project to check it. Exporting
 * a large project, serializing its show and stringifying its settings every
 * 30 s while nothing changes is main-thread work for nothing. The gate is
 * touched by any edit signal (store changes, a new undo step); a quiet,
 * clean project skips the export, and a full check still runs every few
 * minutes in case a change came by a path with no signal.
 */
export function createAutosaveGate(fullCheckEveryMs = 5 * 60_000) {
  let stale = true;
  let lastCheck = -Infinity;
  return {
    /** Something may have changed. */
    touch() {
      stale = true;
    },
    shouldCheck(now: number): boolean {
      return stale || now - lastCheck >= fullCheckEveryMs;
    },
    /** A check ran; a dirty project keeps checking (and writing) every tick. */
    checked(now: number, dirty: boolean) {
      lastCheck = now;
      stale = dirty;
    },
  };
}
