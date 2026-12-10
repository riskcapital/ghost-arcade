import { describe, expect, it } from 'vitest';
import type { MeshWarpGrid, Point2D } from '../types';
import { insertMeshColumn, insertMeshPointAt, insertMeshRow, slideMeshColumn, slideMeshRow } from './meshEdit';
import { evaluateMeshGrid } from './meshWarp';

/** An even 3x3 mesh over the layer, row 0 at the top (y up), warped a little. */
function warped(): MeshWarpGrid {
  const points: Point2D[][] = [];
  for (let r = 0; r < 3; r++) {
    const row: Point2D[] = [];
    for (let c = 0; c < 3; c++) row.push({ x: c / 2 + (r === 1 && c === 1 ? 0.08 : 0), y: 1 - r / 2 + (r === 1 && c === 1 ? 0.05 : 0) });
    points.push(row);
  }
  return { rows: 3, cols: 3, points };
}

/** The picture each grid shows at a spread of layer positions. */
function samples(grid: MeshWarpGrid): Point2D[] {
  const out: Point2D[] = [];
  for (let y = 0.05; y < 1; y += 0.1) for (let x = 0.05; x < 1; x += 0.1) out.push(evaluateMeshGrid(grid, x, y));
  return out;
}

describe('mesh lattice editing', () => {
  it('adds a row and a column without moving the picture', () => {
    const grid = warped();
    const row = insertMeshRow(grid, 0.5)!;
    expect(row.rows).toBe(4);
    expect(row.rest![1][0].y).toBeCloseTo(0.75, 6);
    const col = insertMeshColumn(row, 1.25)!;
    expect(col.cols).toBe(4);
    const before = samples(grid), after = samples(col);
    after.forEach((p, i) => { expect(p.x).toBeCloseTo(before[i].x, 2); expect(p.y).toBeCloseTo(before[i].y, 2); });
  });

  it('refuses a line on top of another and a full mesh', () => {
    expect(insertMeshRow(warped(), 1)).toBeNull();
    expect(insertMeshColumn(warped(), 0.02)).toBeNull();
    let g: MeshWarpGrid | null = warped();
    for (let i = 0; i < 13; i++) g = insertMeshRow(g!, 0.5)!;
    expect(g!.rows).toBe(16);
    expect(insertMeshRow(g!, 0.5)).toBeNull();
  });

  it('puts a point where you click', () => {
    const grid = warped();
    const local = evaluateMeshGrid(grid, 0.3, 0.7);
    const out = insertMeshPointAt(grid, local)!;
    expect(out.rows).toBe(4);
    expect(out.cols).toBe(4);
    const hit = out.points.flat().some((p) => Math.hypot(p.x - local.x, p.y - local.y) < 1e-3);
    expect(hit).toBe(true);
  });

  it('slides a row or column along the surface and keeps the picture', () => {
    const grid = warped();
    const row = slideMeshRow(grid, 1, 0.6)!;
    expect(row.rest![1][0].y).toBeCloseTo(0.7, 6);
    const col = slideMeshColumn(row, 1, 1.3)!;
    expect(col.rest![0][1].x).toBeCloseTo(0.65, 6);
    const before = samples(grid), after = samples(col);
    after.forEach((p, i) => { expect(p.x).toBeCloseTo(before[i].x, 1); expect(p.y).toBeCloseTo(before[i].y, 1); });
    // Edges stay where they are; a slide stops short of a neighbour.
    expect(slideMeshRow(grid, 0, 0.3)).toBeNull();
    expect(slideMeshRow(grid, 1, 5)!.rest![1][0].y).toBeGreaterThan(0);
  });
});
