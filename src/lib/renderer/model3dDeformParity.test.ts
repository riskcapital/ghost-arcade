import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Apparition deforms a model with a copy of the classic model3d shader's
 * deformation code (native-renderer/src/ghost_forge/model_deform.wgsl), so
 * a deformation looks the same on both renderers. Change one, and this
 * fails until the other follows.
 */
describe('model deformation parity (classic shader vs Apparition)', () => {
  const block = (src: string, from: string, to: string) => {
    const a = src.indexOf(from);
    const b = src.indexOf(to, a);
    expect(a, from).toBeGreaterThanOrEqual(0);
    expect(b, to).toBeGreaterThan(a);
    return src.slice(a, b).trim();
  };
  const classic = readFileSync(join(process.cwd(), 'src/lib/renderer/model3dNative.ts'), 'utf8');
  const forge = readFileSync(join(process.cwd(), 'native-renderer/src/ghost_forge/model_deform.wgsl'), 'utf8');
  const rename = (s: string) => s
    .replace(/mp\.deform\.([xyzw])/g, (_m, c) => `dp.a.${c}`)
    .replace(/mp\.screen\.z/g, 'dp.b.w')
    .replace(/mp\.deform1\.x/g, 'dp.b.x')
    .replace(/mp\.deform1\.y/g, 'dp.b.y')
    .replace(/mp\.fx3\.z/g, 'dp.b.z');

  it('m_deform is the same code', () => {
    expect(block(forge, 'fn m_deform(', '\n// One vertex')).toBe(rename(block(classic, 'fn m_deform(', '\nstruct VsOut')));
  });
  it('its noise and hash helpers are the same code', () => {
    expect(block(forge, 'fn m_hash3(', 'fn m_noise3_t(')).toBe(block(classic, 'fn m_hash3(', 'fn m_noise3_t('));
    expect(block(forge, 'fn m_fbm3(', '// Deformations:')).toBe(block(classic, 'fn m_fbm3(', '// Deformations:'));
  });
});
