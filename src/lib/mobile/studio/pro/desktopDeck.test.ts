import { describe, expect, it } from 'vitest';
import { readVjDeck } from './desktopDeck';

describe('the desktop deck', () => {
  it('reads the crossfader, macros and snapshots, dropping what it cannot read', () => {
    const d = readVjDeck({
      crossfaderEnabled: true, crossfaderValue: 4, selectedDeck: 'B',
      macros: [{ id: 'm1', name: 'Glow', value: 0.4, color: '#fff', destCount: 2 }, { name: 'no id' }],
      snapshots: [{ id: 's1', slot: 0, name: 'Drop', populated: true }, null],
    })!;
    expect(d.crossfaderValue).toBe(1);
    expect(d.selectedDeck).toBe('B');
    expect(d.crossfaderCurve).toBe('equal-power');
    expect(d.macros).toEqual([{ id: 'm1', name: 'Glow', value: 0.4, color: '#fff', destCount: 2 }]);
    expect(d.snapshots).toHaveLength(1);
    expect(d.snapshots[0]).toMatchObject({ populated: true, slot: 0 });
    expect(readVjDeck(null)).toBeNull();
  });
});

import { readBounces } from './desktopBounce';
describe('Light Bounce from the desktop sync', () => {
  it('finds each light painting\'s bounce on the layer that lights from it', () => {
    const got = readBounces([
      { id: 'wall', type: 'media', lightBounce: { enabled: true, emitters: ['neon', 'gpu1'], intensity: 2, relief: 'layer', reliefLayerId: 'lidar' } },
      { id: 'neon', type: 'lightpainting' },
      { id: 'gpu1', type: 'gpu' },
      { id: 'lidar', type: 'media', source: { src: 'live://phone-camera/depth' } },
      { id: 'other', type: 'lightpainting' },
    ]);
    expect(Object.keys(got)).toEqual(['neon']);
    expect(got.neon).toMatchObject({ enabled: true, intensity: 2, lightHeight: 40, depthRelief: true });
  });
});
