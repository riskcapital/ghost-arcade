import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildPatterns, translateText } from './i18n';

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

describe('the two builds', () => {
  it('Ghost Arcade Pro by default', async () => {
    const brand = await import('./brand');
    expect(brand.IS_DROSTIC).toBe(false);
    expect(brand.BRAND.name).toBe('Ghost Arcade Pro');
  });

  it('Drostic when built as Drostic, with its own words for the modes', async () => {
    vi.stubEnv('VITE_FLAVOR', 'drostic');
    vi.resetModules();
    const brand = await import('./brand');
    expect(brand.IS_DROSTIC).toBe(true);
    expect(brand.BRAND).toMatchObject({ name: 'Drostic', projectExtension: 'drostic' });
    const words = brand.DROSTIC_WORDS;
    const patterns = buildPatterns(words);
    expect(translateText('VJ', words, patterns)).toBe('Live');
    expect(translateText('Mapping', words, patterns)).toBe('Stage');
    // Whole labels only: a sentence mentioning VJ is left as written.
    expect(translateText('Launch a VJ clip', words, patterns)).toBeNull();
  });
});
