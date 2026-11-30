import { describe, expect, it } from 'vitest';
import { deckMonitorWidth, previewAspect } from './previewAspect';
import { stageRenderSize } from './stageRenderSize';

describe('VJ preview aspect', () => {
  it('follows the output size', () => {
    expect(previewAspect({ width: 1920, height: 1080 })).toBeCloseTo(16 / 9, 3);
    expect(previewAspect({ width: 3840, height: 1080 })).toBeCloseTo(32 / 9, 3);
    expect(previewAspect({ width: 1080, height: 1920 })).toBeCloseTo(9 / 16, 3);
  });

  it('uses the master canvas when Screens show the picture at its shape', () => {
    const size = stageRenderSize({ projectWidth: 1920, projectHeight: 1080, masterWidth: 3840, masterHeight: 1080, screensActive: true });
    expect(previewAspect(size)).toBeCloseTo(32 / 9, 3);
    const off = stageRenderSize({ projectWidth: 1920, projectHeight: 1080, masterWidth: 3840, masterHeight: 1080, screensActive: false });
    expect(previewAspect(off)).toBeCloseTo(16 / 9, 3);
  });

  it('stays usable for extreme or missing sizes', () => {
    expect(previewAspect({ width: 20000, height: 100 })).toBe(6);
    expect(previewAspect({ width: 100, height: 20000 })).toBe(0.25);
    expect(previewAspect({ width: 0, height: 0 })).toBeCloseTo(16 / 9, 3);
    expect(previewAspect(null)).toBeCloseTo(16 / 9, 3);
  });

  it('keeps two deck monitors and their gap as tall as the program', () => {
    for (const aspect of [16 / 9, 32 / 9, 4 / 3, 9 / 16]) {
      const program = 900;
      const deck = deckMonitorWidth(program, aspect);
      expect(2 * (deck / aspect) + 8).toBeCloseTo(program / aspect, 6);
    }
  });
});
