import { describe, expect, it } from 'vitest';
import type { DisplayInfo } from '../output/displayAssignment';
import {
  autoAssignDisplays,
  controlDisplay,
  displayConflicts,
  displayNumber,
  displayTitle,
  outputDisplays,
  shortDisplayName,
} from './displayMap';

const MAC: DisplayInfo = { id: 1, label: 'Built-in Retina Display', width: 1728, height: 1117, x: 0, y: 0, isPrimary: true, internal: true, scaleFactor: 2 };
// Arranged in the OS right TV first in the list, left TV second.
const TV_R: DisplayInfo = { id: 7, label: 'INSIGNIA 4K TV', width: 1920, height: 1080, x: 1920, y: -1080, isPrimary: false, scaleFactor: 2 };
const TV_L: DisplayInfo = { id: 5, label: 'INSIGNIA 4K TV', width: 1920, height: 1080, x: 0, y: -1080, isPrimary: false, scaleFactor: 2 };

describe('display map', () => {
  it('the built-in panel is the control display and never an output', () => {
    expect(controlDisplay([TV_R, MAC, TV_L])?.id).toBe(1);
    expect(outputDisplays([TV_R, MAC, TV_L]).map((d) => d.id)).toEqual([5, 7]);
  });

  it('without a built-in panel the primary runs the editor', () => {
    const desk = { ...MAC, internal: false };
    expect(controlDisplay([TV_R, desk])?.id).toBe(1);
    expect(outputDisplays([TV_R, desk]).map((d) => d.id)).toEqual([7]);
  });

  it('auto-assigns left to right and leaves the rest unassigned', () => {
    expect(autoAssignDisplays(3, [TV_R, MAC, TV_L])).toEqual([5, 7, null]);
    expect(autoAssignDisplays(1, [TV_R, MAC, TV_L])).toEqual([5]);
  });

  it('numbers and names displays without raw ids', () => {
    expect(displayNumber([TV_R, MAC, TV_L], 7)).toBe(2);
    expect(displayTitle([TV_R, MAC, TV_L], TV_R)).toBe('Display 2 · INSIGNIA');
    expect(shortDisplayName({ label: 'Display 69733382' })).toBe('');
  });

  it('flags a display used twice', () => {
    expect(displayConflicts([
      { who: 'Screen 1', displayId: 5 },
      { who: 'Screen 2', displayId: 7 },
      { who: 'Map Sim', displayId: 7 },
      { who: 'Stage Sim', displayId: null },
    ])).toEqual([{ displayId: 7, users: ['Screen 2', 'Map Sim'] }]);
  });
});
