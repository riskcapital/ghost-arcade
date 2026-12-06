import { describe, expect, it } from 'vitest';
import { asUint8FrameData } from './frameData';
import { formatGpuBytes, formatGpuMs, gpuLayerGraphStats, gpuQualityAppliedSummary } from './gpuStats';
import { calcContainerSize } from './layout';

describe('canvas helpers', () => {
  it('fits the project aspect inside the parent', () => {
    expect(calcContainerSize(2000, 1000, 1920, 1080)).toEqual({ w: 1778, h: 1000 });
    expect(calcContainerSize(1000, 2000, 1920, 1080)).toEqual({ w: 1000, h: 563 });
  });

  it('formats GPU HUD values', () => {
    expect(formatGpuMs(1.234)).toBe('1.23ms');
    expect(formatGpuMs('x')).toBe('n/a');
    expect(formatGpuBytes(0)).toBe('0 MB');
    expect(formatGpuBytes(5 * 1024 * 1024)).toBe('5.00 MB');
    expect(formatGpuBytes(20 * 1024 * 1024)).toBe('20.0 MB');
    expect(gpuLayerGraphStats({ shader: { smoke: { graphCpuMs: 2, passes: [1, 2] } } })).toEqual({ cpuMs: '2.00ms', passCount: 2 });
    expect(gpuQualityAppliedSummary({ quality: { applied: { scale: { to: 0.5 } } } })).toBe('scale:0.5');
    expect(gpuQualityAppliedSummary({})).toBe('no caps');
  });

  it('views frame data as bytes without copying', () => {
    const buf = new Uint8Array([1, 2, 3, 4]);
    const view = asUint8FrameData(buf.subarray(1, 3));
    expect([...view]).toEqual([2, 3]);
    expect(view.buffer).toBe(buf.buffer);
    expect([...asUint8FrameData(buf.buffer)]).toEqual([1, 2, 3, 4]);
  });
});
