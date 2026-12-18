import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * The SVG layer's panels reach the shared systems the way splat's do. These
 * components have no DOM harness here, so the wiring is checked in their
 * source: each route the 'svg' kind needs is present.
 */
const read = (file: string) => readFileSync(`src/lib/components/${file}`, 'utf8');

describe('SVG layer wiring in the panels', () => {
  it('EffectParamRow routes the svg kind to its own modulation, Auto, range and MIDI path', () => {
    const row = read('EffectParamRow.svelte');
    expect(row).toContain(`effectKind: 'fx' | 'edge' | 'gpu' | 'splat' | 'svg'`);
    expect(row).toContain('registerSvgParamRange(layerIndex, paramName, min, max)');
    expect(row).toContain('modulationStore.setSvgParamModulation(layerIndex, paramName, mod)');
    expect(row).toContain('project.setSvgParamAuto(currentMappingLayer.id, paramName, auto)');
    expect(row).toContain('`map:${layerIndex}:svg:${paramName}`');
    expect(row).toContain('`map:svg:${paramName}`');
    expect(row).toContain('svgContent?.paramAuto');
  });

  it('the transform gizmo records SVG moves into armed keyframe tracks', () => {
    const gizmo = read('Object3DTransformGizmo.svelte');
    expect(gizmo).toContain("keyframeTimeline.autoRecord(layer.id, `svg:${key}`");
    expect(gizmo).toMatch(/project\.updateSVGContent\(layer\.id, svg\);\s*for \(const \[key, value\] of Object\.entries\(svg\)\) recordAutomatable\(key, value\);/);
  });

  it('the SVG gizmo can sit on the artwork or in the corner, and can be hidden and shown again', () => {
    const gizmo = read('Object3DTransformGizmo.svelte');
    expect(gizmo).toContain("$svgGizmoPrefs.anchor === 'artwork'");
    expect(gizmo).toContain('svgGizmoArtworkSpot(layer.corners');
    expect(gizmo).toContain("(layer.type === 'svg' && $svgGizmoPrefs.visible)");
    expect(gizmo).toContain('visible: false');
    const tray = read('SVGSourceTray.svelte');
    expect(tray).toContain('Show gizmo');
    expect(tray).toContain('visible: !p.visible');
  });

  it('every setting the native SVG layer draws with has a control in the SVG panel', () => {
    const native = readFileSync('src/lib/renderer/svgNative.ts', 'utf8');
    const tray = read('SVGSourceTray.svelte');
    const read_ = new Set([...native.matchAll(/content\.([a-zA-Z]+)/g)].map((m) => m[1]));
    // Not a slider: the artwork itself. The rest have no control on purpose:
    // the native draw-on sweep (growth) waits for the real draw-on feature,
    // and chromatic is packed but not yet drawn by the native shader.
    const noControl = new Set(['svgSource', 'growthEnabled', 'growthSpeed', 'chromatic']);
    const missing = [...read_].filter((key) => !noControl.has(key)
      && !tray.includes(`Param('${key}'`)
      && !(key === 'fillMode' && tray.includes('setSVGFillMode'))
      && !(key === 'colorMode' && tray.includes('setSVGColorMode'))
      // The Render mode picker sets it, next to the lit looks.
      && !(key === 'renderMode' && tray.includes('renderMode: value as SVGRenderMode')));
    expect(missing).toEqual([]);
  });

  it('VJ mode shows an SVG clip panel learnable per deck row, and drops .svg files in as SVG clips', () => {
    const vj = read('VJModePanel.svelte');
    expect(vj).toContain("activeClip?.type === 'svg'");
    expect(vj).toContain('<VJSVGClipPanel');
    expect(vj).toContain("midiPrefix={`${paramDeck === 'B' ? 'vj-b' : 'vj'}:${selectedLayerIndex}`}");
    expect(vj).toContain('vjClipLauncher.updateActiveClipSVGContent(selectedLayerIndex!, updates, paramDeck)');
    expect(vj).toContain('const svgClip = await svgClipFromFile(file)');
    const panel = read('VJSVGClipPanel.svelte');
    expect(panel).toContain('data-midi-path={`${midiPrefix}:svg:${param.key}`}');
    expect(panel).toContain('SVG_AUTOMATABLE_PARAMS');
  });

  it('a preset clears a lit look, and the 2D extrude controls hide under a lit look', () => {
    const tray = read('SVGSourceTray.svelte');
    expect(tray).toMatch(/\.\.\.config,\s*\/\/[^\n]*\n\s*look3d: null,/);
    expect(tray).toContain("{#if !svgLook3d($selectedSVGContent) && ($selectedSVGContent.renderMode ?? 'source') === 'extrude'}");
  });
});
