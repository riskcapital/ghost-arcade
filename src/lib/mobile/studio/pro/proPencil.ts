/**
 * Apple Pencil double-tap or squeeze in Map: switch between the canvas tool in use and the one used
 * before it (Apple's "switch between current tool and last used"). With no other tool used yet,
 * Points and Draw a shape trade places.
 */
export type CanvasTool = 'points' | 'multi' | 'draw';

export function pencilSwitch(current: CanvasTool, previous: CanvasTool | null): CanvasTool {
  if (previous && previous !== current) return previous;
  return current === 'points' ? 'draw' : 'points';
}
