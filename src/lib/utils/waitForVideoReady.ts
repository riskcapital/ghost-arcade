/**
 * Wait until a video has a current frame (readyState >= 2). Listens with
 * addEventListener, so other listeners on the element are left alone, and
 * gives up on an error, a deadline or when `cancelled()` turns true (the
 * thing that asked for it went away), so a broken video never keeps the
 * wait and its owner alive.
 */
export function waitForVideoReady(
  video: HTMLVideoElement,
  { timeoutMs = 10000, cancelled = () => false }: { timeoutMs?: number; cancelled?: () => boolean } = {},
): Promise<void> {
  if (video.readyState >= 2) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const started = Date.now();
    let timer: ReturnType<typeof setInterval> | null = null;
    const done = (error?: Error) => {
      video.removeEventListener('canplay', onReady);
      video.removeEventListener('loadeddata', onReady);
      video.removeEventListener('error', onError);
      if (timer !== null) clearInterval(timer);
      timer = null;
      if (error) reject(error);
      else resolve();
    };
    const onReady = () => { if (video.readyState >= 2) done(); };
    const onError = () => done(new Error('The video could not be loaded.'));
    video.addEventListener('canplay', onReady);
    video.addEventListener('loadeddata', onReady);
    video.addEventListener('error', onError);
    // A few checks a second cover a ready state reached without an event,
    // the deadline and a cancelled owner.
    timer = setInterval(() => {
      if (cancelled()) done(new Error('Video load cancelled.'));
      else if (video.readyState >= 2) done();
      else if (Date.now() - started >= timeoutMs) done(new Error('The video did not become ready in time.'));
    }, 100);
  });
}
