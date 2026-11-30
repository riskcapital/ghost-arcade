import { describe, expect, it } from 'vitest';
import { rigsDiffer, rigSummary, venueDecision } from './venueRig';

const fp = { label: 'INSIGNIA', width: 3840, height: 2160 };
const studio = {
  slices: [
    { enabled: true, cropX: 0, cropY: 0, cropW: 0.5, cropH: 1, targetType: 'display', displayId: 5, displayFingerprint: fp, brightness: 1 },
    { enabled: true, cropX: 0.5, cropY: 0, cropW: 0.5, cropH: 1, targetType: 'display', displayId: 7, displayFingerprint: fp, brightness: 1 },
  ],
  masterCanvasWidth: 3840,
  masterCanvasHeight: 1080,
};

describe('venue rig vs project screens', () => {
  it('same rig from another machine (other ids, other grade) is not a difference', () => {
    const fromFile = { ...studio, slices: studio.slices.map((s, i) => ({ ...s, displayId: 100 + i, brightness: 0.8 })) };
    expect(rigsDiffer(studio, fromFile)).toBe(false);
  });

  it('a different layout or canvas is', () => {
    expect(rigsDiffer(studio, { ...studio, masterCanvasWidth: 5184 })).toBe(true);
    expect(rigsDiffer(studio, { ...studio, slices: studio.slices.slice(0, 1) })).toBe(true);
    expect(rigsDiffer(studio, { ...studio, slices: [studio.slices[0], { ...studio.slices[1], targetType: 'sender', outputType: 'ndi' }] })).toBe(true);
  });

  it('asks only when there is a venue rig and the screens differ', () => {
    const other = { ...studio, masterCanvasWidth: 5184 };
    expect(venueDecision({ venueRig: null, current: studio, project: other, projectHasScreens: true, alwaysKeepVenue: false })).toBe('project');
    expect(venueDecision({ venueRig: studio, current: studio, project: studio, projectHasScreens: true, alwaysKeepVenue: false })).toBe('project');
    expect(venueDecision({ venueRig: studio, current: studio, project: other, projectHasScreens: true, alwaysKeepVenue: false })).toBe('ask');
    expect(venueDecision({ venueRig: studio, current: studio, project: other, projectHasScreens: true, alwaysKeepVenue: true })).toBe('venue');
    expect(venueDecision({ venueRig: studio, current: studio, project: {}, projectHasScreens: false, alwaysKeepVenue: false })).toBe('venue');
  });

  it('summarises a rig for the prompt', () => {
    expect(rigSummary(studio)).toEqual({ screens: 2, displays: 2, width: 3840, height: 1080 });
  });
});
