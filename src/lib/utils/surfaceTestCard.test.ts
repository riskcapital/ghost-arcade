import { describe, expect, it } from 'vitest';
import { createLayer } from '../types';
import { SURFACE_TEST_CARD_SHADER, surfaceTestCardLayer, withSurfaceTestCards } from './surfaceTestCard';

describe('surface test card', () => {
  const wall = {
    ...createLayer('wall', 'Wall', 'lines'),
    opacity: 0.3,
    blendMode: 'add' as const,
    warpMode: 'mesh' as const,
    corners: {
      topLeft: { x: 0.1, y: 0.9 },
      topRight: { x: 0.8, y: 0.95 },
      bottomRight: { x: 0.85, y: 0.1 },
      bottomLeft: { x: 0.05, y: 0.15 },
    },
  };

  it('keeps the surface geometry and swaps the content for the card', () => {
    const card = surfaceTestCardLayer(wall);
    expect(card.id).toBe('wall');
    expect(card.corners).toEqual(wall.corners);
    expect(card.warpMode).toBe('mesh');
    expect(card.type).toBe('media');
    expect(card.linesContent).toBeNull();
    expect(card.opacity).toBe(1);
    expect(card.blendMode).toBe('normal');
    expect(card.source?.type).toBe('shader');
    expect(card.source?.shaderCode).toBe(SURFACE_TEST_CARD_SHADER);
    expect(card.effects ?? []).toEqual([]);
  });

  it('only touches the listed surfaces, and returns the same list when none are', () => {
    const other = createLayer('other', 'Other', 'media');
    const list = [wall, other];
    expect(withSurfaceTestCards(list, new Set())).toBe(list);
    const out = withSurfaceTestCards(list, new Set(['wall']));
    expect(out[0].source?.type).toBe('shader');
    expect(out[1]).toBe(other);
  });

  it('is plain ISF GLSL the core accepts (no WGSL markers, no GLSL 4.5 keywords)', () => {
    expect(SURFACE_TEST_CARD_SHADER).toMatch(/void main\(\)/);
    expect(SURFACE_TEST_CARD_SHADER).toMatch(/gl_FragColor/);
    expect(SURFACE_TEST_CARD_SHADER).not.toMatch(/\bfn\b|->|\blayout\b|\bsample\b|\bsmooth\b|mainImage/);
  });
});
