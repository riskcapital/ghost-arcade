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
