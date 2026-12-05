import { describe, expect, it } from 'vitest';
import { readSvgGizmoPrefs, svgGizmoArtworkSpot, svgGizmoCornerSpot } from './svgGizmoPrefs';

const full = {
  topLeft: { x: 0, y: 1 }, topRight: { x: 1, y: 1 },
  bottomLeft: { x: 0, y: 0 }, bottomRight: { x: 1, y: 0 },
};

describe('SVG gizmo placement', () => {
  it('sits on the artwork centre: the canvas centre for a full-frame layer at pan 0', () => {
    expect(svgGizmoArtworkSpot(full, 0, 0, 1920, 1080)).toEqual({ x: 960, y: 540 });
  });

  it('follows the pan: +X right, +Y down, half a layer per unit', () => {
    expect(svgGizmoArtworkSpot(full, 0.5, 0.5, 1000, 1000)).toEqual({ x: 750, y: 750 });
  });

  it('follows a corner-pinned layer', () => {
    const half = {
      topLeft: { x: 0.5, y: 1 }, topRight: { x: 1, y: 1 },
      bottomLeft: { x: 0.5, y: 0.5 }, bottomRight: { x: 1, y: 0.5 },
    };
    expect(svgGizmoArtworkSpot(half, 0, 0, 1000, 1000)).toEqual({ x: 750, y: 250 });
  });

  it('stays on the canvas when the artwork is panned off it', () => {
    const p = svgGizmoArtworkSpot(full, 2, -2, 1000, 600);
    expect(p.x).toBe(960);
    expect(p.y).toBe(40);
  });

  it('keeps the old corner spot as the alternative', () => {
    expect(svgGizmoCornerSpot(1920, 1080)).toEqual({ x: 1808, y: 976 });
  });

  it('reads stored preferences and falls back on junk', () => {
    expect(readSvgGizmoPrefs('{"visible":false,"anchor":"corner"}')).toEqual({ visible: false, anchor: 'corner' });
    expect(readSvgGizmoPrefs('nope')).toEqual({ visible: true, anchor: 'artwork' });
    expect(readSvgGizmoPrefs(null)).toEqual({ visible: true, anchor: 'artwork' });
    expect(readSvgGizmoPrefs('{"anchor":"elsewhere"}')).toEqual({ visible: true, anchor: 'artwork' });
  });
});
