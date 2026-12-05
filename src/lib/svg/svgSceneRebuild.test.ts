import { describe, expect, it } from 'vitest';
import { createDefaultSVGContent, type SVGContent } from '../types';
import { planSvgScene, SVG_SLIDER_REBUILD_MS } from './svgSceneRebuild';

const SVG = '<svg viewBox="0 0 1 1"><rect width="1" height="1"/></svg>';
const content = (patch: Partial<SVGContent> = {}): SVGContent => ({ ...createDefaultSVGContent(), svgSource: SVG, ...patch });

describe('the preview SVG scene', () => {
  it('builds a new layer once', () => {
    const first = planSvgScene(null, content(), false);
    expect(first).toMatchObject({ parse: true, build: true, empty: false });
    const second = planSvgScene(first.next, content(), false);
    expect(second).toMatchObject({ parse: false, build: false });
  });

  it('rebuilds for a structural change but not for a live one', () => {
    const built = planSvgScene(null, content(), false).next;
    expect(planSvgScene(built, content({ glowEnabled: true }), false)).toMatchObject({ parse: false, build: true });
    expect(planSvgScene(built, content({ rotateSpeedY: 2, panX: 0.3 }), false)).toMatchObject({ parse: false, build: false });
  });

  it('reads the artwork again when it or the size changes', () => {
    const built = planSvgScene(null, content(), false).next;
    expect(planSvgScene(built, content({ svgSource: SVG.replace('1"/>', '0.5"/>') }), false).parse).toBe(true);
    expect(planSvgScene(built, content(), true).parse).toBe(true);
  });

  it('has nothing to draw once the artwork is cleared', () => {
    const built = planSvgScene(null, content(), false).next;
    const cleared = planSvgScene(built, content({ svgSource: '' }), false);
    expect(cleared).toMatchObject({ parse: false, build: false, empty: true });
    // Loading art again builds it.
    expect(planSvgScene(cleared.next, content(), false)).toMatchObject({ parse: true, build: true });
  });

  it('rebuilds at most every SVG_SLIDER_REBUILD_MS while a structural slider drags, then once when it stops', () => {
    let built = planSvgScene(null, content({ renderMode: 'extrude' }), false, 0).next;
    let builds = 0;
    // 60 pointer moves over one second, a new depth each frame.
    for (let frame = 1; frame <= 60; frame++) {
      const plan = planSvgScene(built, content({ renderMode: 'extrude', extrudeDepth: 10 + frame }), false, frame * 16.7);
      if (plan.build) builds++;
      expect(plan.parse).toBe(false);
      built = plan.next;
    }
    expect(builds).toBeGreaterThan(0);
    expect(builds).toBeLessThanOrEqual(Math.ceil(1000 / SVG_SLIDER_REBUILD_MS) + 1);
    // The slider stopped at 70; a later frame builds that value exactly once.
    const settled = planSvgScene(built, content({ renderMode: 'extrude', extrudeDepth: 70 }), false, 2000);
    const final = settled.build ? settled : planSvgScene(settled.next, content({ renderMode: 'extrude', extrudeDepth: 70 }), false, 2200);
    expect(final.build).toBe(true);
    expect(final.next.sliderKey.startsWith('70,')).toBe(true);
    expect(planSvgScene(final.next, content({ renderMode: 'extrude', extrudeDepth: 70 }), false, 2400).build).toBe(false);
  });

  it('builds a switched setting at once even mid-drag', () => {
    const built = planSvgScene(null, content(), false, 0).next;
    const dragged = planSvgScene(built, content({ extrudeDepth: 50 }), false, 10);
    expect(planSvgScene(dragged.next, content({ extrudeDepth: 50, glowEnabled: true }), false, 20).build).toBe(true);
  });
});
