import { describe, expect, it } from 'vitest';
import { connectEdges, type EdgeEnds } from './svgEdgeGraph';

/** The old all-pairs loop, as the reference. */
function bruteForce(edges: EdgeEnds[], radius: number) {
  const out = new Map<number, number[]>();
  edges.forEach((e, i) => {
    const c: number[] = [];
    edges.forEach((f, j) => {
      if (i !== j && Math.hypot(f.start.x - e.end.x, f.start.y - e.end.y) < radius) c.push(j);
    });
    out.set(i, c);
  });
  return out;
}

describe('connectEdges', () => {
  it('matches the all-pairs answer on random edges', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 200 - 100;
    const edges: EdgeEnds[] = Array.from({ length: 400 }, () => ({ start: { x: rnd(), y: rnd() }, end: { x: rnd(), y: rnd() } }));
    expect(connectEdges(edges, 5)).toEqual(bruteForce(edges, 5));
  });

  it('links a closed loop end to start', () => {
    const sq = [[0, 0], [10, 0], [10, 10], [0, 10]];
    const edges = sq.map((p, i) => ({ start: { x: p[0], y: p[1] }, end: { x: sq[(i + 1) % 4][0], y: sq[(i + 1) % 4][1] } }));
    const g = connectEdges(edges, 5);
    expect(g.get(0)).toEqual([1]);
    expect(g.get(3)).toEqual([0]);
  });

  it('handles 20,000 edges quickly', () => {
    const edges: EdgeEnds[] = Array.from({ length: 20000 }, (_, i) => ({ start: { x: i, y: 0 }, end: { x: i + 1, y: 0 } }));
    const t0 = performance.now();
    connectEdges(edges, 0.5);
    expect(performance.now() - t0).toBeLessThan(1000);
  });
});
