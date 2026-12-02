import { describe, expect, it } from 'vitest';
import { EDITION, PRO_MIN_HEIGHT, PRO_MIN_WIDTH, editionFeatures, parseEdition, usesProWorkspace } from './edition';

describe('edition', () => {
  it('reads the build flag, and anything else is the phone app', () => {
    expect(parseEdition('ipad-pro')).toBe('ipad-pro');
    expect(parseEdition(' iPad-Pro ')).toBe('ipad-pro');
    expect(parseEdition('phone')).toBe('phone');
    expect(parseEdition('')).toBe('phone');
    expect(parseEdition(undefined)).toBe('phone');
    expect(parseEdition('ipad')).toBe('phone');
    expect(parseEdition(1)).toBe('phone');
  });

  it('is the phone app when the bundle is built without the flag (tests run that way)', () => {
    expect(EDITION).toBe('phone');
  });

  it('never gives the phone app the pro workspace, at any size', () => {
    for (const [w, h] of [[390, 844], [834, 1194], [1194, 834], [1376, 1032], [2000, 1400]]) {
      expect(usesProWorkspace('phone', w, h)).toBe(false);
    }
  });

  it('gives the pro app its workspace on an iPad in either orientation', () => {
    expect(usesProWorkspace('ipad-pro', 1194, 834)).toBe(true); // 11-inch landscape (2018 floor)
    expect(usesProWorkspace('ipad-pro', 834, 1194)).toBe(true); // 11-inch portrait
    expect(usesProWorkspace('ipad-pro', 1376, 1032)).toBe(true); // 13-inch landscape
    expect(usesProWorkspace('ipad-pro', 1032, 1376)).toBe(true); // 13-inch portrait
    expect(usesProWorkspace('ipad-pro', 744, 1133)).toBe(true); // iPad mini portrait
  });

  it('falls back to the phone layouts in a narrow Split View or a short window', () => {
    expect(usesProWorkspace('ipad-pro', 375, 834)).toBe(false);
    expect(usesProWorkspace('ipad-pro', PRO_MIN_WIDTH - 1, 1000)).toBe(false);
    expect(usesProWorkspace('ipad-pro', 1000, PRO_MIN_HEIGHT - 1)).toBe(false);
    expect(usesProWorkspace('ipad-pro', PRO_MIN_WIDTH, PRO_MIN_HEIGHT)).toBe(true);
  });

  it('keeps phone audio (the broadcast extension) to the phone app for now', () => {
    expect(editionFeatures('phone').phoneAudio).toBe(true);
    expect(editionFeatures('ipad-pro').phoneAudio).toBe(false);
  });
});
