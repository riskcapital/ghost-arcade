/**
 * Which edges continue from which: edge j follows edge i when j starts
 * within `radius` of where i ends. A grid lookup, so a detailed logo with
 * thousands of edges builds in linear time (comparing every pair stalled
 * the preview on complex files).
 */
export type EdgeEnds = { start: { x: number; y: number }; end: { x: number; y: number } };

export function connectEdges(edges: readonly EdgeEnds[], radius: number): Map<number, number[]> {
  const cell = Math.max(radius, 1e-6);
  const grid = new Map<string, number[]>();
  const key = (cx: number, cy: number) => `${cx},${cy}`;
  edges.forEach((edge, index) => {
    const k = key(Math.floor(edge.start.x / cell), Math.floor(edge.start.y / cell));
    const bucket = grid.get(k);
    if (bucket) bucket.push(index);
    else grid.set(k, [index]);
  });
  const r2 = radius * radius;
  const out = new Map<number, number[]>();
  edges.forEach((edge, i) => {
    const cx = Math.floor(edge.end.x / cell);
    const cy = Math.floor(edge.end.y / cell);
    const connected: number[] = [];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = grid.get(key(cx + dx, cy + dy));
        if (!bucket) continue;
        for (const j of bucket) {
          if (j === i) continue;
          const ex = edges[j].start.x - edge.end.x;
          const ey = edges[j].start.y - edge.end.y;
          if (ex * ex + ey * ey < r2) connected.push(j);
        }
      }
    }
    connected.sort((a, b) => a - b);
    out.set(i, connected);
  });
  return out;
}
