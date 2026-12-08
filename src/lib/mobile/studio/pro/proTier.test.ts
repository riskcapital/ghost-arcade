import { describe, expect, it } from 'vitest';
import { chipOfModel, proDeviceTier, tierOfModel } from './proTier';

describe('Pro device tier by chip', () => {
  it('ranks by chip, not memory', () => {
    // The 1 TB 2018 iPad Pro has 6 GB: memory alone said "high".
    expect(proDeviceTier({ machine: 'iPad8,3', memoryGB: 6 })).toBe('balanced');
    expect(proDeviceTier({ machine: 'iPad11,1', memoryGB: 3 })).toBe('economy');
    expect(proDeviceTier({ machine: 'iPad13,8', memoryGB: 8 })).toBe('high');
    expect(proDeviceTier({ machine: 'iPad13,18', memoryGB: 4 })).toBe('balanced');
    expect(tierOfModel('iPad17,3')).toBe('high');
    expect(tierOfModel('arm64')).toBeNull();
    expect(proDeviceTier({ machine: 'arm64', memoryGB: 8 })).toBe('high');
  });
  it('names the chip', () => {
    expect(chipOfModel('iPad8,1')).toBe('A12X');
    expect(chipOfModel('iPad8,11')).toBe('A12Z');
    expect(chipOfModel('iPad13,4')).toBe('M1');
    expect(chipOfModel('iPad16,4')).toBe('M4');
  });
});

describe('pro default picture size', () => {
  it('starts M-series iPads at 1080p and the rest at 720p', async () => {
    const { proDefaultQuality } = await import('./proTier');
    expect(proDefaultQuality('high')).toBe(1080);
    expect(proDefaultQuality('balanced')).toBe(720);
    expect(proDefaultQuality('economy')).toBe(720);
  });
});
