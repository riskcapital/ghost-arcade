import { describe, expect, it } from 'vitest';
import type { ISFInputDef } from '../types';
import {
  agentBrightness, agentMayUsePattern, checkShaderValues, describeShaderInputs, normalizeHex,
  parseColor, safeIsfRef, shaderSourceFor, AGENT_LED_BRIGHTNESS_MAX,
} from './agentSurface';

const INPUTS: ISFInputDef[] = [
  { NAME: 'speed', TYPE: 'float', MIN: 0, MAX: 2, DEFAULT: 1 },
  { NAME: 'tint', TYPE: 'color', DEFAULT: [1, 0, 0, 1] },
  { NAME: 'mirror', TYPE: 'bool', DEFAULT: false },
  { NAME: 'colorMode', TYPE: 'long', VALUES: [0, 1, 4], LABELS: ['Ink', 'Sun', 'Ice'], DEFAULT: 0 },
  { NAME: 'center', TYPE: 'point2D', DEFAULT: [0.5, 0.5] },
  { NAME: 'inputImage', TYPE: 'image' },
];

describe('describeShaderInputs', () => {
  it('lists settable inputs with ranges, choices and current values', () => {
    const d = describeShaderInputs(INPUTS, { speed: 1.5 });
    expect(d.map((x) => x.name)).toEqual(['speed', 'tint', 'mirror', 'colorMode', 'center']);
    expect(d[0]).toMatchObject({ min: 0, max: 2, value: 1.5 });
    expect(d[3].choices).toEqual([{ value: 0, label: 'Ink' }, { value: 1, label: 'Sun' }, { value: 4, label: 'Ice' }]);
  });
});

describe('checkShaderValues', () => {
  it('clamps, snaps and converts, and refuses what does not fit', () => {
    const r = checkShaderValues(INPUTS, {
      speed: 9, Tint: '#00ff00', mirror: 1, colorMode: 3, center: [2, 0.2],
      inputImage: 1, nope: 1,
    });
    expect(r.applied).toEqual({ speed: 2, tint: [0, 1, 0, 1], mirror: true, colorMode: 4, center: [2, 0.2] });
    expect(r.adjusted.sort()).toEqual(['colorMode', 'speed']);
    expect(Object.keys(r.rejected).sort()).toEqual(['inputImage', 'nope']);
  });

  it('refuses non-finite numbers', () => {
    const r = checkShaderValues(INPUTS, { speed: Number.NaN, tint: [1, 2] });
    expect(r.applied).toEqual({});
    expect(Object.keys(r.rejected).sort()).toEqual(['speed', 'tint']);
  });
});

describe('colours and LED rules', () => {
  it('parses colours', () => {
    expect(parseColor([2, 0.5, -1])).toEqual({ value: [1, 0.5, 0, 1], clamped: true });
    expect(normalizeHex('#ABC')).toBe('#aabbcc');
    expect(normalizeHex('red')).toBeNull();
  });

  it('refuses flashing and unknown LED patterns', () => {
    const known = ['breathing', 'strobe', 'aurora'];
    expect(agentMayUsePattern('breathing', known)).toBeNull();
    expect(agentMayUsePattern('strobe', known)).toMatch(/flashes/);
    expect(agentMayUsePattern('laser', known)).toMatch(/unknown/);
  });

  it('caps LED brightness', () => {
    expect(agentBrightness(1)).toBe(AGENT_LED_BRIGHTNESS_MAX);
    expect(agentBrightness(-1)).toBe(0);
    expect(agentBrightness('x')).toBeNull();
  });
});

describe('casting', () => {
  it('only accepts plain .fs names inside the library', () => {
    expect(safeIsfRef('GA2-Eclipse.fs')).toBe('GA2-Eclipse.fs');
    expect(safeIsfRef('../../etc/passwd.fs')).toBeNull();
    expect(safeIsfRef('C:\\x.fs')).toBeNull();
    expect(safeIsfRef('shader.glsl')).toBeNull();
  });

  it('builds a shader source', () => {
    const s = shaderSourceFor('Folder/My Shader.fs', 'code', INPUTS, { speed: 1 }, 'x');
    expect(s).toMatchObject({ type: 'shader', name: 'My Shader', src: './ISF/Folder/My%20Shader.fs', shaderValues: { speed: 1 } });
  });
});
