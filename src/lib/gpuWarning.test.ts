import { describe, expect, it } from 'vitest';
import { nativeGpuInfo, shouldShowIntegratedGpuBanner } from './gpuWarning';

const caps = (adapter_device_type: string, adapter_vendor = 0) => ({ adapter_device_type, adapter_vendor });

describe('nativeGpuInfo', () => {
  it('returns null when the core named no adapter', () => {
    expect(nativeGpuInfo(null)).toBeNull();
    expect(nativeGpuInfo({ adapter_name: null })).toBeNull();
  });

  it('does not flag Apple silicon, the Mac\'s only GPU', () => {
    expect(nativeGpuInfo({ adapter_name: 'Apple M1 Max', native_caps: caps('IntegratedGpu', 0x106b) }))
      .toEqual({ renderer: 'Apple M1 Max', vendor: 'Apple', isIntegrated: false });
    // Older cores without caps still match by name.
    expect(nativeGpuInfo({ adapter_name: 'Apple M3' })?.isIntegrated).toBe(false);
  });

  it('flags an Intel or AMD integrated adapter by device type', () => {
    expect(nativeGpuInfo({ adapter_name: 'Intel(R) UHD Graphics 630', native_caps: caps('IntegratedGpu', 0x8086) }))
      .toMatchObject({ vendor: 'Intel', isIntegrated: true });
    expect(nativeGpuInfo({ adapter_name: 'AMD Radeon(TM) Graphics', native_caps: caps('IntegratedGpu', 0x1002) })?.isIntegrated)
      .toBe(true);
  });

  it('does not flag a discrete adapter', () => {
    expect(nativeGpuInfo({ adapter_name: 'NVIDIA GeForce RTX 4070', native_caps: caps('DiscreteGpu', 0x10de) }))
      .toMatchObject({ vendor: 'NVIDIA', isIntegrated: false });
    expect(nativeGpuInfo({ adapter_name: 'AMD Radeon Pro 5500M', native_caps: caps('DiscreteGpu', 0x1002) })?.isIntegrated)
      .toBe(false);
  });

  it('flags software rendering', () => {
    expect(nativeGpuInfo({ adapter_name: 'Microsoft Basic Render Driver', adapter_is_software: true })?.isIntegrated).toBe(true);
    expect(nativeGpuInfo({ adapter_name: 'llvmpipe (LLVM 15.0.7, 256 bits)', native_caps: caps('Cpu') })?.isIntegrated).toBe(true);
  });

  it('falls back to known names when the device type is missing or unhelpful', () => {
    expect(nativeGpuInfo({ adapter_name: 'Intel(R) Iris(R) Xe Graphics' })?.isIntegrated).toBe(true);
    expect(nativeGpuInfo({ adapter_name: 'NVIDIA GeForce GTX 1080', native_caps: caps('Other') })?.isIntegrated).toBe(false);
    expect(nativeGpuInfo({ adapter_name: 'Some Virtual GPU', native_caps: caps('VirtualGpu') })?.isIntegrated).toBe(false);
  });
});

describe('shouldShowIntegratedGpuBanner', () => {
  const integrated = { renderer: 'Intel(R) UHD Graphics 630', vendor: 'Intel', isIntegrated: true };

  it('shows for integrated graphics that were not dismissed', () => {
    expect(shouldShowIntegratedGpuBanner(integrated, { dismissed: false, isLinux: false })).toBe(true);
  });

  it('respects "Don\'t show again"', () => {
    expect(shouldShowIntegratedGpuBanner(integrated, { dismissed: true, isLinux: false })).toBe(false);
  });

  it('stays hidden for a discrete or unknown GPU', () => {
    expect(shouldShowIntegratedGpuBanner({ ...integrated, isIntegrated: false }, { dismissed: false, isLinux: false })).toBe(false);
    expect(shouldShowIntegratedGpuBanner(null, { dismissed: false, isLinux: false })).toBe(false);
  });

  it('leaves Linux software rendering to its own setup notice', () => {
    const llvmpipe = { renderer: 'llvmpipe', vendor: 'Unknown', isIntegrated: true };
    expect(shouldShowIntegratedGpuBanner(llvmpipe, { dismissed: false, isLinux: true, adapterIsSoftware: true })).toBe(false);
    expect(shouldShowIntegratedGpuBanner(llvmpipe, { dismissed: false, isLinux: false, adapterIsSoftware: true })).toBe(true);
  });

  it('shows on the native path in Pro (regression: an early return skipped it)', () => {
    const info = nativeGpuInfo({ adapter_name: 'Intel(R) UHD Graphics 620', native_caps: caps('IntegratedGpu', 0x8086) });
    expect(shouldShowIntegratedGpuBanner(info, { dismissed: false, isLinux: false })).toBe(true);
  });
});
