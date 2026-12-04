import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createDefaultSVGContent, type SVGContent } from '../types';
import { buildSvgNativeComputeGraph } from '../renderer/svgNative';
import { SVG_AUTOMATABLE_PARAM_MAP, SVG_AUTOMATABLE_PARAMS, svgParamValue } from './svgParamSchema';

const SQUARE = '<svg viewBox="0 0 10 10"><rect x="1" y="1" width="8" height="8" fill="#f00"/></svg>';

function header(content: SVGContent): number[] {
  const graph = buildSvgNativeComputeGraph({
    sourceId: 'schema-test', content, width: 640, height: 360, time: 1.37, frameDelta: 1 / 60, frameIndex: 1, rasterReady: true,
  } as Parameters<typeof buildSvgNativeComputeGraph>[0]);
  return Array.from(graph.config.buffers[0].initial_f32 as ArrayLike<number>);
}

describe('svgParamSchema', () => {
  it('has unique keys and valid numeric ranges with the fallback inside', () => {
    expect(SVG_AUTOMATABLE_PARAM_MAP.size).toBe(SVG_AUTOMATABLE_PARAMS.length);
    for (const param of SVG_AUTOMATABLE_PARAMS) {
      expect(param.max, param.key).toBeGreaterThan(param.min);
      expect(param.step, param.key).toBeGreaterThan(0);
      expect(param.fallback, param.key).toBeGreaterThanOrEqual(param.min);
      expect(param.fallback, param.key).toBeLessThanOrEqual(param.max);
    }
  });

  it('names numeric fields of the SVG content', () => {
    const content = createDefaultSVGContent() as unknown as Record<string, unknown>;
    for (const param of SVG_AUTOMATABLE_PARAMS) expect(typeof content[param.key], param.key).toBe('number');
  });

  it('lists only fields the native renderer reads, so every one moves the picture', () => {
    // Every effect that gates a param is on, in 3D, so each field reaches the header.
    const base: SVGContent = {
      ...createDefaultSVGContent(), svgSource: SQUARE, renderMode: 'extrude', bevelEnabled: true, breatheEnabled: true,
    };
    const before = header(base);
    for (const param of SVG_AUTOMATABLE_PARAMS) {
      const current = svgParamValue(base, param);
      const moved = current + (param.max - param.min) * 0.37 > param.max ? param.min : current + (param.max - param.min) * 0.37;
      expect(header({ ...base, [param.key]: moved }), param.key).not.toEqual(before);
    }
  });

  it('reads the renderer default for a field that is not set', () => {
    const depth = SVG_AUTOMATABLE_PARAM_MAP.get('extrudeDepth')!;
    expect(svgParamValue({}, depth)).toBe(24);
    expect(svgParamValue({ extrudeDepth: 60 }, depth)).toBe(60);
    expect(svgParamValue({ extrudeDepth: Number.NaN }, depth)).toBe(24);
  });

  it('follows the panel: each param with a slider has its modulation button and MIDI learn', () => {
    const tray = readFileSync('src/lib/components/SVGSourceTray.svelte', 'utf8');
    const withSlider = SVG_AUTOMATABLE_PARAMS.filter((param) => tray.includes(`updateParam('${param.key}', parseFloat(`));
    expect(withSlider.length).toBeGreaterThan(20);
    for (const param of withSlider) {
      expect(tray, param.key).toContain(`{@render svgModButton('${param.key}')}`);
      expect(tray, param.key).toContain(`{...svgMidi('${param.key}')}`);
    }
  });
});
