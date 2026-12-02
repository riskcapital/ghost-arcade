import { describe, expect, it } from 'vitest';
import { pencilSwitch } from './proPencil';

describe('Pencil double-tap', () => {
  it('goes back to the tool used before, and returns', () => {
    expect(pencilSwitch('draw', 'multi')).toBe('multi');
    expect(pencilSwitch('multi', 'draw')).toBe('draw');
  });
  it('trades Points and Draw a shape when no other tool was used', () => {
    expect(pencilSwitch('points', null)).toBe('draw');
    expect(pencilSwitch('draw', 'draw')).toBe('points');
  });
});
