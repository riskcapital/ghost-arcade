import { afterEach, describe, expect, it, vi } from 'vitest';
import { interactiveFeatureEnabled, presenterFeatureEnabled } from './features';

describe('interactiveFeatureEnabled', () => {
  afterEach(() => vi.unstubAllEnvs());
  it('is on by default', () => {
    vi.stubEnv('VITE_INTERACTIVE', '');
    expect(interactiveFeatureEnabled()).toBe(true);
  });
  it('turns off with VITE_INTERACTIVE=0, off or false', () => {
    for (const value of ['0', 'off', 'FALSE']) {
      vi.stubEnv('VITE_INTERACTIVE', value);
      expect(interactiveFeatureEnabled()).toBe(false);
    }
    vi.stubEnv('VITE_INTERACTIVE', '1');
    expect(interactiveFeatureEnabled()).toBe(true);
  });
});

describe('presenterFeatureEnabled', () => {
  afterEach(() => vi.unstubAllEnvs());
  it('is off in a Ghost Arcade Pro build', () => {
    vi.stubEnv('VITE_FLAVOR', '');
    vi.stubEnv('VITE_PRESENTER', '');
    expect(presenterFeatureEnabled()).toBe(false);
    vi.stubEnv('VITE_PRESENTER', '0');
    expect(presenterFeatureEnabled()).toBe(false);
  });
  it('turns on with VITE_PRESENTER=1, on or true', () => {
    vi.stubEnv('VITE_FLAVOR', '');
    for (const value of ['1', 'on', 'TRUE']) {
      vi.stubEnv('VITE_PRESENTER', value);
      expect(presenterFeatureEnabled()).toBe(true);
    }
  });
  it('is always on in the Drostic build', () => {
    vi.stubEnv('VITE_FLAVOR', 'drostic');
    vi.stubEnv('VITE_PRESENTER', '');
    expect(presenterFeatureEnabled()).toBe(true);
  });
});

describe('apparitionAvailable', async () => {
  const { apparitionAvailable } = await import('./features');
  afterEach(() => vi.unstubAllEnvs());
  it('is on by default and off with VITE_APPARITION=0, off or false', () => {
    vi.stubEnv('VITE_APPARITION', '');
    expect(apparitionAvailable()).toBe(true);
    for (const value of ['0', 'off', 'False']) {
      vi.stubEnv('VITE_APPARITION', value);
      expect(apparitionAvailable()).toBe(false);
    }
  });
});
