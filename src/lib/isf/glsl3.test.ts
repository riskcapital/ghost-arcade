/**
 * Shaders with derivatives are drawn as GLSL ES 3.0. Its new keywords and
 * functions must not trip over names the shader already uses.
 */
import { describe, expect, it } from 'vitest';
import { fragmentToGLSL3, usesDerivatives, vertexToGLSL3 } from './glsl3';
import { parseISF } from './parser';

const shader = (body: string) => parseISF(`/*{ "ISFVSN": "2", "INPUTS": [{ "NAME": "inputImage", "TYPE": "image" }] }*/\n${body}`).fragmentShader;

describe('derivatives on WebGL2', () => {
  it('only touches shaders that use them', () => {
    expect(usesDerivatives(shader('void main(){ gl_FragColor = vec4(1.0); }'))).toBe(false);
    expect(usesDerivatives(shader('void main(){ gl_FragColor = vec4(fwidth(isf_FragNormCoord.x)); }'))).toBe(true);
  });

  it('drops the extension, gives the picture an output and reads textures the new way', () => {
    const glsl = fragmentToGLSL3(shader('void main(){ gl_FragColor = texture2D(inputImage, isf_FragNormCoord) * fwidth(isf_FragNormCoord.x); }'));
    expect(glsl).not.toMatch(/#extension/);
    expect(glsl).not.toMatch(/\btexture2D\b/);
    expect(glsl).toMatch(/out vec4 ga_FragColor;/);
    expect(glsl).toMatch(/ga_read2D\(inputImage/);
  });

  it('gives names that 3.0 has taken a name of their own', () => {
    const glsl = fragmentToGLSL3(shader('float round(float x){ return floor(x + 0.5); }\nvoid main(){ float sample = fwidth(isf_FragNormCoord.x); gl_FragColor = vec4(round(sample)); }'));
    expect(glsl).toMatch(/#define round ga_round\n/);
    expect(glsl).toMatch(/#define sample ga_sample\n/);
    expect(glsl).not.toMatch(/#define inverse /);
    // The app's own readers are written before the renaming.
    expect(glsl.indexOf('ga_read2D')).toBeLessThan(glsl.indexOf('#define'));
  });

  it('leaves out the whole-number helpers 3.0 has itself', () => {
    const glsl = fragmentToGLSL3(shader('void main(){ int i = max(1, 2); i = clamp(i, 0, min(i, 4)); gl_FragColor = vec4(fwidth(isf_FragNormCoord.x) * float(i)); }'));
    expect(glsl).not.toMatch(/\bint\s+(clamp|min|max)\s*\(/);
    expect(glsl).toMatch(/i = clamp\(i, 0, min\(i, 4\)\)/);
  });

  it('keeps the vertex shader as it was', () => {
    expect(vertexToGLSL3('attribute vec2 uv;')).toMatch(/#define attribute in\n#define varying out\nattribute vec2 uv;/);
  });
});
