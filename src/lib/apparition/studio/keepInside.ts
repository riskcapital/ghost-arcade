/**
 * Keeps a menu placed at the pointer inside the canvas it opens in: near
 * the right edge it shifts left, near the bottom it opens upward instead.
 * Re-checked when its size or the window changes, so nothing is clipped.
 */
/** `_at` is the placement; a new one re-checks the fit. */
export function keepInside(el: HTMLElement, _at?: unknown) {
  const margin = 8;
  const fit = () => {
    el.style.translate = '';
    const parent = el.offsetParent as HTMLElement | null;
    if (!parent) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const maxX = parent.clientWidth - margin;
    const maxY = parent.clientHeight - margin;
    let dx = 0;
    let dy = 0;
    if (el.offsetLeft + w > maxX) dx = Math.max(margin - el.offsetLeft, maxX - (el.offsetLeft + w));
    // Opens upward from the pointer when there is room above, else slides up just enough.
    if (el.offsetTop + h > maxY) dy = el.offsetTop - h >= margin ? -h : Math.max(margin - el.offsetTop, maxY - (el.offsetTop + h));
    if (dx || dy) el.style.translate = `${dx}px ${dy}px`;
  };
  fit();
  const ro = new ResizeObserver(fit);
  ro.observe(el);
  addEventListener('resize', fit);
  return {
    update: fit,
    destroy() {
      ro.disconnect();
      removeEventListener('resize', fit);
    },
  };
}
