import { describe, expect, it } from 'vitest';
import { keepDrawingsOnSurfaces } from './drawOverSurface';
import type { Project } from '../types';

const corners = (x: number) => ({ topLeft: { x, y: 1 }, topRight: { x: 1, y: 1 }, bottomRight: { x: 1, y: 0 }, bottomLeft: { x: 0, y: 0 } });
const proj = (layers: unknown[]) => ({ layers } as unknown as Project);

describe('a drawing layer follows the surface it was drawn over', () => {
  it('takes the surface warp, and only changed layers are copied', () => {
    const video = { id: 'v', corners: corners(0.2), warpMode: 'corners' };
    const ink = { id: 'i', corners: corners(0), warpMode: 'corners', drawOverLayerId: 'v' };
    const other = { id: 'o', corners: corners(0.5) };
    const p = keepDrawingsOnSurfaces(proj([video, ink, other]));
    expect(p.layers[1]!.corners).toBe(video.corners);
    expect(p.layers[2]).toBe(other);
    expect(keepDrawingsOnSurfaces(p)).toBe(p);
  });
  it('keeps the last geometry when its surface is gone, and leaves projects without drawings alone', () => {
    const ink = { id: 'i', corners: corners(0.3), drawOverLayerId: 'gone' };
    const p = proj([ink]);
    expect(keepDrawingsOnSurfaces(p)).toBe(p);
    const plain = proj([{ id: 'a', corners: corners(0) }]);
    expect(keepDrawingsOnSurfaces(plain)).toBe(plain);
  });
});
