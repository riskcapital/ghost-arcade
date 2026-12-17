import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NATIVE_EFFECT_PASS_MANIFEST, getNativeEffectPassShaderSource } from './nativeEffectPass';
import { NATIVE_EFFECT_PASS_WGSL, NATIVE_EFFECT_PASS_WGSL_FILES } from './nativeEffects/wgsl';

// The effect pass shader used to be one inline template in nativeEffectPass.ts.
// It now lives in nativeEffects/wgsl/*.wgsl, joined in file-name order. The hash
// is of the inline template as it was moved; change it only together with a
// deliberate shader change (last: edge feather measured from the shown edges with Fill, 94754ec3e).
const WGSL_SHA256 = '26d9364ad87ab6fcd559d6708882a86f14195c7cbca84c9d5e841374956051a2';
const WGSL_BYTES = 347917;

// Cube LUTs run as a graph of their own (nativeCubeLut.ts), not in the shared pass.
// Cube LUT and imported custom effects run their own shaders.
const MANIFEST_IDS_WITHOUT_SHADER_BLOCK = new Set(['cube-lut', 'custom-fx']);

const dir = join(process.cwd(), 'src', 'lib', 'renderer', 'nativeEffects', 'wgsl');
const filesOnDisk = readdirSync(dir).filter((name) => name.endsWith('.wgsl')).sort();

describe('native effect pass WGSL', () => {
  it('is the moved inline shader, byte for byte', () => {
    expect(Buffer.byteLength(NATIVE_EFFECT_PASS_WGSL)).toBe(WGSL_BYTES);
    expect(createHash('sha256').update(NATIVE_EFFECT_PASS_WGSL).digest('hex')).toBe(WGSL_SHA256);
    expect(getNativeEffectPassShaderSource().source).toBe(NATIVE_EFFECT_PASS_WGSL);
  });

  it('imports every .wgsl file, in file-name order', () => {
    // Scripts (native-wgsl-check, native-effect-pass-golden) assemble the shader
    // from the directory in sorted order, without Vite.
    expect([...NATIVE_EFFECT_PASS_WGSL_FILES]).toEqual(filesOnDisk);
    const fromDisk = filesOnDisk.map((name) => readFileSync(join(dir, name), 'utf8')).join('');
    expect(NATIVE_EFFECT_PASS_WGSL).toBe(fromDisk);
  });

  it('has a block for every manifest effect, and only for those', () => {
    const shaderCodes = new Set([...NATIVE_EFFECT_PASS_WGSL.matchAll(/\bcode == (\d+)u/g)].map((m) => Number(m[1])));
    const expected = NATIVE_EFFECT_PASS_MANIFEST.filter((entry) => !MANIFEST_IDS_WITHOUT_SHADER_BLOCK.has(entry.id));
    expect(expected.filter((entry) => !shaderCodes.has(entry.code)).map((entry) => entry.id)).toEqual([]);
    const manifestCodes = new Set(NATIVE_EFFECT_PASS_MANIFEST.map((entry) => entry.code));
    expect([...shaderCodes].filter((code) => !manifestCodes.has(code))).toEqual([]);
  });
});
