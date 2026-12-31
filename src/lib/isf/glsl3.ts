/**
 * Derivatives (fwidth, dFdx, dFdy) in library shaders.
 *
 * ISF code is GLSL ES 1.0, where derivatives come with an extension. The app
 * draws on WebGL2, and WebGL2 offers that extension to nobody: there they are
 * part of GLSL ES 3.0. So a shader that uses them is handed over as 3.0. All
 * others stay as they were written.
 */

/** Words that are free to use as names in 1.0 and taken in 3.0. */
const TAKEN = [
  'sample', 'smooth', 'flat', 'centroid', 'layout', 'uint', 'uvec2', 'uvec3', 'uvec4', 'case', 'switch', 'default',
  'texture', 'textureLod', 'textureGrad', 'textureSize', 'texelFetch',
];
/** Functions 3.0 has of its own and forbids writing again. */
const BUILT_IN = [
  'tanh', 'sinh', 'cosh', 'asinh', 'acosh', 'atanh', 'round', 'roundEven', 'trunc', 'modf', 'isnan', 'isinf',
  'transpose', 'inverse', 'determinant', 'outerProduct',
];

/** Whole-number versions a 1.0 shader has to bring along and 3.0 already has. */
const INT_HELPER = /\bint\s+(?:clamp|min|max|abs|sign)\s*\([^)]*\)\s*\{[^{}]*\}/g;

export function usesDerivatives(glsl: string): boolean {
  return /^\s*#extension\s+GL_OES_standard_derivatives\b/m.test(glsl);
}

/** The fragment shader as GLSL ES 3.0, without its #version line (the renderer adds it). */
export function fragmentToGLSL3(glsl: string): string {
  const body = glsl.replace(/^[ \t]*#extension\s+GL_OES_standard_derivatives\b.*$/gm, '').replace(INT_HELPER, '');
  const renamed = [
    ...TAKEN.filter((word) => new RegExp(`\\b${word}\\b`).test(body)),
    ...BUILT_IN.filter((fn) => new RegExp(`\\b(?:float|int|bool|[ib]?vec\\d|mat\\d)\\s+${fn}\\s*\\(`).test(body)),
  ];
  // The readers come before the renaming, so a shader's own `texture` stays its own.
  return `precision highp float;
out vec4 ga_FragColor;
vec4 ga_read2D(sampler2D s, vec2 p) { return texture(s, p); }
vec4 ga_read2D(sampler2D s, vec2 p, float bias) { return texture(s, p, bias); }
vec4 ga_lod2D(sampler2D s, vec2 p, float lod) { return textureLod(s, p, lod); }
#define varying in
#define gl_FragColor ga_FragColor
${renamed.map((word) => `#define ${word} ga_${word}\n`).join('')}${body
    .replace(/\btexture2DLod(?:EXT)?\b/g, 'ga_lod2D')
    .replace(/\btexture2D\b/g, 'ga_read2D')}`;
}

export function vertexToGLSL3(glsl: string): string {
  return `#define attribute in\n#define varying out\n${glsl}`;
}
