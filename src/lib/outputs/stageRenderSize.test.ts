import { describe, expect, it } from 'vitest';
import { screensActive, stageRenderSize } from './stageRenderSize';

describe('stageRenderSize', () => {
  it('is the project size without Screens', () => {
    expect(stageRenderSize({ projectWidth: 1920, projectHeight: 1080, masterWidth: 3840, masterHeight: 1080, screensActive: false }))
      .toEqual({ width: 1920, height: 1080 });
  });

  it('is the master canvas when Screens stretch the project to a different shape', () => {
    expect(stageRenderSize({ projectWidth: 1920, projectHeight: 1080, masterWidth: 3840, masterHeight: 1080, screensActive: true }))
      .toEqual({ width: 3840, height: 1080 });
  });

  it('keeps the project size when the shapes already match (Rig setup)', () => {
    expect(stageRenderSize({ projectWidth: 3840, projectHeight: 1080, masterWidth: 3840, masterHeight: 1080, screensActive: true }))
      .toEqual({ width: 3840, height: 1080 });
    expect(stageRenderSize({ projectWidth: 1920, projectHeight: 1080, masterWidth: 3840, masterHeight: 2160, screensActive: true }))
      .toEqual({ width: 1920, height: 1080 });
  });

  it('falls back to 1920x1080 for an unknown project size', () => {
    expect(stageRenderSize({ projectWidth: 0, projectHeight: 0, screensActive: false })).toEqual({ width: 1920, height: 1080 });
  });

  it('counts enabled Screens only', () => {
    expect(screensActive(undefined)).toBe(false);
    expect(screensActive([{ enabled: false }])).toBe(false);
    expect(screensActive([{ enabled: false }, {}])).toBe(true);
  });
});

import { shaderRenderSize } from './stageRenderSize';
describe('shader RENDERSIZE', () => {
  it('is the project canvas, whatever the master canvas is', () => {
    expect(shaderRenderSize(1920, 1080)).toEqual({ width: 1920, height: 1080 });
    expect(shaderRenderSize(3840, 1080)).toEqual({ width: 3840, height: 1080 });
    expect(shaderRenderSize(0, 0)).toEqual({ width: 1920, height: 1080 });
  });
});
