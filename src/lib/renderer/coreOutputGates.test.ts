import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const { coreOutputGates } = createRequire(import.meta.url)('../../../electron/core-output-gates.cjs');

const allOn = { textureShare: true, sliceSenders: true, ndi: true, ndiScreens: false };
const allOff = { textureShare: false, sliceSenders: false, ndi: false, ndiScreens: false };

describe('coreOutputGates', () => {
  it('sends Spout, the Screen senders and NDI from the core on Windows by default, as on macOS', () => {
    expect(coreOutputGates('win32', {})).toEqual(allOn);
    expect(coreOutputGates('darwin', {})).toEqual(allOn);
  });

  it('never uses the core senders on Linux', () => {
    expect(coreOutputGates('linux', {})).toEqual(allOff);
    expect(coreOutputGates('linux', { GA_CORE_SPOUT: '1', GA_CORE_NDI: '1' })).toEqual(allOff);
  });

  it('keeps an older path per output for diagnosis', () => {
    expect(coreOutputGates('win32', { GA_CORE_SPOUT: '0' })).toEqual({ ...allOn, textureShare: false, sliceSenders: false });
    expect(coreOutputGates('win32', { GA_CORE_SLICE_SENDERS: '0' })).toEqual({ ...allOn, sliceSenders: false });
    expect(coreOutputGates('win32', { GA_CORE_NDI: '0' })).toEqual({ ...allOn, ndi: false });
    expect(coreOutputGates('darwin', { GA_CORE_SYPHON: '0' })).toEqual({ ...allOn, textureShare: false, sliceSenders: false });
  });

  it('reads the platform\'s own variable for the whole-output sender', () => {
    expect(coreOutputGates('win32', { GA_CORE_SYPHON: '0' }).textureShare).toBe(true);
    expect(coreOutputGates('darwin', { GA_CORE_SPOUT: '0' }).textureShare).toBe(true);
  });

  it('turns every core sender off with GA_LEGACY_OUTPUT_PUMPS=1', () => {
    expect(coreOutputGates('win32', { GA_LEGACY_OUTPUT_PUMPS: '1' })).toEqual(allOff);
    expect(coreOutputGates('darwin', { GA_LEGACY_OUTPUT_PUMPS: '1', GA_CORE_NDI_SCREENS: '1' })).toEqual(allOff);
  });

  it('still asks for per-Screen NDI explicitly', () => {
    expect(coreOutputGates('win32', { GA_CORE_NDI_SCREENS: '1' }).ndiScreens).toBe(true);
    expect(coreOutputGates('win32', { GA_CORE_NDI_SCREENS: '1', GA_CORE_NDI: '0' }).ndiScreens).toBe(false);
  });

  it('keeps the old opt-in values working', () => {
    expect(coreOutputGates('win32', { GA_CORE_SPOUT: '1', GA_CORE_NDI: '1' })).toEqual(allOn);
  });
});
