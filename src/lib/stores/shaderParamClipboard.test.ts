import { describe, expect, it } from 'vitest';
import { copyableValues, pastableValues } from './shaderParamClipboard';

describe('shader settings clipboard', () => {
  it('copies plain values only and pastes the inputs the target has', () => {
    const copied = copyableValues(['gain', 'border', 'tint', 'image', 'missing'], { gain: 0.4, border: true, tint: [1, 0, 0, 1], image: { id: 'x' } });
    expect(copied).toEqual({ gain: 0.4, border: true, tint: [1, 0, 0, 1] });
    const pasted = pastableValues({ shaderName: 'Quotron', src: 'Quotron.fs', values: copied }, ['gain', 'tint', 'other']);
    expect(pasted).toEqual({ gain: 0.4, tint: [1, 0, 0, 1] });
    // Arrays are copies, not shared.
    expect(pasted.tint).not.toBe(copied.tint);
  });
});
