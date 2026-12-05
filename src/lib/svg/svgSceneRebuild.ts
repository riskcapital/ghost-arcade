/**
 * When the browser preview's SVG renderer (src/lib/svg/renderer.ts) has to
 * read the artwork again or rebuild its scene. One decision per frame, so a
 * new layer is built once (it used to be built three times on its first
 * frame) and a slider that only moves a uniform never rebuilds.
 */
import type { SVGContent } from '../types';

/**
 * Settings that change the scene's structure but are dragged on a slider
 * (extrude depth, bevel, connection range, particle density). Dragging one
 * used to tear down and rebuild the whole scene on every pointer move; these
 * rebuild at most every SVG_SLIDER_REBUILD_MS while they move, and once more
 * when they settle.
 */
export const SVG_SLIDER_REBUILD_MS = 150;

export function svgSliderKey(c: SVGContent): string {
  return [c.extrudeDepth, c.bevelSize, c.connectionRange, c.particleFillDensity, c.particleLinkMaxLinks].join(',');
}

/** The settings that change the scene's structure (geometry, materials,
 *  effect objects) and are switched rather than dragged. Everything else
 *  updates live. */
export function svgSceneKey(c: SVGContent): string {
  return [
    c.fillMode,
    c.colorMode,
    c.liquidEnabled,
    c.particlesEnabled,
    c.energyEnabled,
    c.connectionsEnabled,
    c.glowEnabled,
    c.ripplesEnabled,
    c.lightningEnabled,
    c.edgeFlowEnabled,
    c.innerGlowEnabled,
    c.nebulaEnabled,
    c.heartbeatEnabled,
    c.plasmaEnabled,
    c.particleLinksEnabled,
    c.echoEnabled,
    c.arcBridgesEnabled,
    c.renderMode,
    c.materialPreset,
    c.bevelEnabled,
    c.lightPreset,
    c.outlineStyle,
    c.connectionStyle,
    c.particleFillEnabled,
  ].join(',');
}

export type SvgSceneBuilt = { source: string; sceneKey: string; sliderKey: string; builtAt: number };

export type SvgScenePlan = {
  /** Read the SVG source again. */
  parse: boolean;
  /** Rebuild the scene. */
  build: boolean;
  /** No artwork: nothing to draw, and the last picture must go. */
  empty: boolean;
  /** What is built once the plan has run. */
  next: SvgSceneBuilt;
};

export function planSvgScene(
  built: SvgSceneBuilt | null,
  content: SVGContent,
  sizeChanged: boolean,
  now: number = typeof performance !== 'undefined' ? performance.now() : Date.now(),
): SvgScenePlan {
  const source = content.svgSource || '';
  const sceneKey = svgSceneKey(content);
  const sliderKey = svgSliderKey(content);
  const next: SvgSceneBuilt = { source, sceneKey, sliderKey, builtAt: now };
  if (!source) return { parse: false, build: false, empty: true, next };
  const parse = !built || built.source !== source || sizeChanged;
  if (parse || built!.sceneKey !== sceneKey) return { parse, build: true, empty: false, next };
  if (built!.sliderKey === sliderKey) return { parse: false, build: false, empty: false, next: built! };
  // Only a dragged setting moved: rebuild if the last build is old enough,
  // otherwise wait (the plan keeps the old key, so a later frame catches up
  // once the slider stops).
  if (now - built!.builtAt >= SVG_SLIDER_REBUILD_MS) return { parse: false, build: true, empty: false, next };
  return { parse: false, build: false, empty: false, next: built! };
}
