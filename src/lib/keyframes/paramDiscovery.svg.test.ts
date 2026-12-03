import { describe, expect, it } from 'vitest';
import { createLayer } from '../types';
import { discoverKeyframeableParams } from './paramDiscovery';
import { applyParamOverrides } from './applyParamOverrides';

describe('svg params', () => {
  it('an SVG layer offers its transform, 3D, material and look to lines, keys and MIDI', () => {
    const layer = createLayer('s', 'SVG', 'svg');
    const keys = discoverKeyframeableParams(layer).map((p) => p.key);
    expect(keys).toEqual(expect.arrayContaining(['svg:rotateY', 'svg:extrudeDepth', 'svg:glowIntensity', 'svg:contentScale']));
  });
  it('overrides write a copy, leaving the layer alone', () => {
    const layer = createLayer('s', 'SVG', 'svg');
    const before = layer.svgContent!.extrudeDepth;
    const next = { ...layer };
    applyParamOverrides(next, { 'svg:extrudeDepth': 80, 'svg:rotateY': 30 });
    expect(next.svgContent!.extrudeDepth).toBe(80);
    expect(next.svgContent!.rotateY).toBe(30);
    expect(layer.svgContent!.extrudeDepth).toBe(before);
  });
});
