// Editor canvas layout arithmetic.

/** Calculate the largest rectangle matching projectAspect that fits within parentW × parentH */
export function calcContainerSize(parentW: number, parentH: number, projW: number, projH: number) {
  const projAspect = projW / projH;
  const parentAspect = parentW / parentH;
  if (parentAspect > projAspect) {
    // Parent is wider → height-limited
    return { w: Math.round(parentH * projAspect), h: Math.round(parentH) };
  } else {
    // Parent is taller → width-limited
    return { w: Math.round(parentW), h: Math.round(parentW / projAspect) };
  }
}

export function layoutOffsetWithin(
  element: HTMLElement,
  ancestor: HTMLElement,
): { x: number; y: number } | null {
  let x = 0;
  let y = 0;
  let current: HTMLElement | null = element;
  while (current && current !== ancestor) {
    x += current.offsetLeft;
    y += current.offsetTop;
    current = current.offsetParent as HTMLElement | null;
  }
  return current === ancestor ? { x, y } : null;
}

export function nativePreviewChromeOffsetY(): number {
  if (typeof window === 'undefined') return 0;
  const offset = Number(window.outerHeight || 0) - Number(window.innerHeight || 0);
  return Number.isFinite(offset) ? Math.max(0, Math.min(96, offset)) : 0;
}
