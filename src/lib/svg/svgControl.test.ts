import { describe, expect, it } from 'vitest';
import { createDefaultSVGContent } from '../types';
import { svgControlPatch } from './svgControl';

const knob = { mode: 'absolute' as const };

describe('svgControlPatch', () => {
  const content = { ...createDefaultSVGContent(), svgSource: '<svg/>' };

  it('writes a schema param by name, matching an older lowercased path', () => {
    expect(svgControlPatch(content, 'extrudeDepth', 64, knob)).toEqual({ extrudeDepth: 64 });
    expect(svgControlPatch(content, 'extrudedepth', 12, knob)).toEqual({ extrudeDepth: 12 });
  });

  it('writes a schema param the stored layer never had', () => {
    const { warpAmount: _drop, ...older } = content;
    expect(svgControlPatch(older, 'warpAmount', 9, knob)).toEqual({ warpAmount: 9 });
  });

  it('flips a switch on toggle mode and ignores toggles on numbers', () => {
    expect(svgControlPatch({ ...content, bevelEnabled: false }, 'bevelEnabled', 1, { mode: 'toggle' })).toEqual({ bevelEnabled: true });
    expect(svgControlPatch(content, 'extrudeDepth', 1, { mode: 'toggle' })).toBeNull();
  });

  it('picks a select value by index', () => {
    const modes = ['source', 'flat', 'extrude'];
    expect(svgControlPatch(content, 'renderMode', 2, { mode: 'absolute', discreteValues: modes })).toEqual({ renderMode: 'extrude' });
    expect(svgControlPatch(content, 'renderMode', 9, { mode: 'absolute', discreteValues: modes })).toEqual({ renderMode: 'extrude' });
  });

  it('never replaces the artwork or the Auto settings, nor writes unknown or non-numeric fields', () => {
    expect(svgControlPatch(content, 'svgSource', 1, { mode: 'absolute', discreteValues: ['<svg/>'] })).toBeNull();
    expect(svgControlPatch(content, 'svgSource', 1, knob)).toBeNull();
    expect(svgControlPatch(content, 'paramAuto', 1, knob)).toBeNull();
    expect(svgControlPatch(content, 'nope', 1, knob)).toBeNull();
    expect(svgControlPatch(content, 'renderMode', 1, knob)).toBeNull();
    expect(svgControlPatch(content, 'extrudeDepth', Number.NaN, knob)).toBeNull();
    expect(svgControlPatch(null, 'extrudeDepth', 1, knob)).toBeNull();
  });
});
