import { describe, expect, it, vi } from 'vitest';
import type { Layer, MaskShape } from '../../types';
import { createGroupLayer, createLayer, createMeshGrid, getShapeVertices } from '../../types';
import { layerUvToCanvas } from '../../utils/layerQuad';
import { layerRenderMeshGrid, invertLayerMesh } from '../../utils/meshWarp';
import { normalizeIpadShow } from '../ipadShowSchema';
import {
  deckFeedFor,
  exportScreen,
  fitFor,
  flattenToScreen,
  maskLayersAbove,
  outputWarpFor,
  resolveExportLayers,
  surfaceGeometry,
  WARP_ERROR_LIMIT_PX,
} from './geometry';
import { evaluate, generatedLayers, insidePolygon, ipadMaskCoverage, rng, surfaceWarp } from './geometryTestKit';

const PROGRAM = { width: 1920, height: 1080 };
const WHOLE = exportScreen(null);

/** The desktop's own forward map, as the core draws it, on the whole canvas (y down). */
function desktopPoint(layer: Layer, u: number, v: number) {
  const p = layerUvToCanvas(layer.corners, layerRenderMeshGrid(layer), { x: u, y: 1 - v }, layer.warpMode !== 'mesh' && layer.cornerPerspective === true);
  return { x: p.x, y: 1 - p.y };
}

/** Inside a polygon (even-odd). */
function inside(poly: { x: number; y: number }[], p: { x: number; y: number }) {
  let r = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) r = !r;
  }
  return r;
}

/**
 * Largest distance in program px between the desktop and the iPad (its own
 * evaluate), on a 33 × 33 grid of the surface's content. A mesh resting on
 * part of the layer is compared where the desktop draws (inside its rest lattice).
 */
function measured(layer: Layer, g: ReturnType<typeof surfaceGeometry>): number {
  const w = surfaceWarp(g.surface);
  const cb = g.warp.contentBox ?? { x: 0, y: 0, w: 1, h: 1 };
  const rest = layer.meshGrid?.rest;
  const ring = rest ? [...rest[0], ...rest.slice(1).map((r) => r[r.length - 1]), ...[...rest[rest.length - 1]].reverse().slice(1), ...rest.slice(1, -1).map((r) => r[0]).reverse()] : null;
  let worst = 0;
  for (let j = 0; j <= 32; j++) for (let i = 0; i <= 32; i++) {
    const u = cb.x + (i / 32) * cb.w, v = cb.y + (j / 32) * cb.h;
    if (ring && !inside(ring, { x: u, y: 1 - v })) continue;
    const a = desktopPoint(layer, u, v), b = evaluate(w, i / 32, j / 32);
    worst = Math.max(worst, Math.hypot((a.x - b.x) * PROGRAM.width, (a.y - b.y) * PROGRAM.height));
  }
  return worst;
}

describe('warps (spec 2.3, 2.4)', () => {
  const layers = generatedLayers();

  it('generates the twenty layers of the pass criteria', () => {
    expect(layers).toHaveLength(20);
    expect(layers.some((l) => l.meshGrid?.rows === 16)).toBe(true);
    expect(layers.some((l) => l.meshGrid?.rest)).toBe(true);
    expect(layers.some((l) => l.meshGrid?.bezier)).toBe(true);
  });

  for (const layer of generatedLayers()) {
    it(`${layer.id}: converts within ${WARP_ERROR_LIMIT_PX} px where density allows, and says how far`, () => {
      const g = surfaceGeometry(layer, WHOLE, { program: PROGRAM });
      const truth = measured(layer, g);
      // The stored error is the measured one (the iPad's evaluate, not the port).
      expect(Math.abs((g.surface.warpError ?? 0) - truth)).toBeLessThan(0.01);
      const atMax = g.surface.kind === 'mesh' && g.surface.grid!.cols === 9 && g.surface.grid!.rows === 9;
      if (!atMax) expect(truth).toBeLessThanOrEqual(WARP_ERROR_LIMIT_PX);
      const reported = g.reportItems.find((r) => r.code === 'geometry.mesh-simplified');
      expect(!!reported).toBe(truth > WARP_ERROR_LIMIT_PX);
      if (reported) expect(reported.values?.px).toBeCloseTo(Math.round(truth * 10) / 10, 5);
      if (layer.meshGrid?.rows === 16 && layer.warpMode === 'mesh') {
        expect(typeof g.surface.warpError).toBe('number');
        console.info(`[geometry] ${layer.id}: 16 × 16 → ${g.surface.grid!.cols} × ${g.surface.grid!.rows}, ${truth.toFixed(3)} px`);
      }
      // The package reader takes it.
      const show = normalizeIpadShow({ format: 'ghost-arcade-show', version: 1, name: 'x', canvas: PROGRAM, output: { rotation: 0 }, media: [], surfaces: [{ ...g.surface }], groups: [], presets: [], programs: [] }, { files: [] });
      expect(show.surfaces).toHaveLength(1);
    });
  }

  it('copies a small mesh on a parallelogram exactly, tangents included', () => {
    const layer = generatedLayers().find((l) => l.id === 'bezier-6-slant')!;
    const g = surfaceGeometry(layer, WHOLE, { program: PROGRAM });
    expect(g.warp.method).toBe('copy');
    expect(g.surface.grid).toEqual({ cols: 6, rows: 6 });
    expect(g.surface.bezier).toBe(true);
    expect(measured(layer, g)).toBeLessThan(0.01);
  });

  it('keeps a perspective corner pin a quad, and turns a strong bilinear keystone into an exact 2 × 2 lattice', () => {
    const [persp, key] = ['pin-perspective', 'pin-keystone'].map((id) => generatedLayers().find((l) => l.id === id)!);
    expect(surfaceGeometry(persp, WHOLE).surface.kind).toBe('quad');
    const k = surfaceGeometry(key, WHOLE, { program: PROGRAM });
    expect(k.surface.kind).toBe('mesh');
    expect(k.surface.grid).toEqual({ cols: 2, rows: 2 });
    expect(measured(key, k)).toBeLessThan(0.01);
    // Corner order TL, TR, BR, BL, y down.
    const box = surfaceGeometry(generatedLayers()[0], WHOLE).surface.corners!;
    expect(box[0]).toEqual({ x: 0.1, y: 0.1 });
    expect(box[2]).toEqual({ x: 0.9, y: 0.9 });
  });
});

describe('the Screen (spec 2.2)', () => {
  const slice = { id: 's1', name: 'Left', enabled: true, cropX: 0.5, cropY: 0.25, cropW: 0.5, cropH: 0.5, rotation: 90 as const } as any;

  it('flattens a y-up output point into the Screen, y down', () => {
    const s = exportScreen(slice);
    expect(flattenToScreen(s, { x: 0.75, y: 0.5 })).toEqual({ x: 0.5, y: 0.5 });
    expect(flattenToScreen(s, { x: 0.5, y: 0.75 })).toEqual({ x: 0, y: 0 });
    expect(s.rotation).toBe(90);
  });

  it('leaves out a surface that is off the Screen, and reports it', () => {
    const layer = { ...createLayer('off', 'Off stage'), corners: { topLeft: { x: 0, y: 1 }, topRight: { x: 0.3, y: 1 }, bottomLeft: { x: 0, y: 0 }, bottomRight: { x: 0.3, y: 0 } } };
    const g = surfaceGeometry(layer, exportScreen(slice));
    expect(g.outside).toBe(true);
    expect(g.reportItems.map((r) => r.code)).toContain('output.surface-outside');
  });

  it('has no output warp when nothing moves', () => {
    expect(outputWarpFor(WHOLE, {}).warp).toBeUndefined();
    expect(outputWarpFor(exportScreen(slice), { outputMasterWarp: { enabled: true, mode: 'corners', corners: { topLeft: { x: 0, y: 0 }, topRight: { x: 1, y: 0 }, bottomLeft: { x: 0, y: 1 }, bottomRight: { x: 1, y: 1 } } } }).warp).toBeUndefined();
  });

  it('turns a Master Warp keystone into the corners where the program lands', () => {
    const mw = { enabled: true, mode: 'corners' as const, corners: { topLeft: { x: 0.05, y: 0.02 }, topRight: { x: 0.95, y: 0 }, bottomLeft: { x: 0, y: 1 }, bottomRight: { x: 1, y: 0.97 } } };
    const out = outputWarpFor(WHOLE, { outputMasterWarp: mw });
    expect(out.warp!.corners[0].x).toBeCloseTo(0.05);
    expect(out.warp!.corners[2].y).toBeCloseTo(0.97);
    expect(out.warp!.points).toBeUndefined();
    // On a Screen: the same canvas corners, seen from that Screen.
    const onSlice = outputWarpFor(exportScreen(slice), { outputMasterWarp: mw });
    expect(onSlice.warp!.corners[1].x).toBeCloseTo((0.95 - 0.5) / 0.5, 1);
  });

  it('adds a 9 × 9 lattice for a mesh warp, and reports it when the corners alone are not enough', () => {
    const grid = createMeshGrid(3, 3);
    // Output meshes are y down, row 0 at the top.
    const points = grid.points.map((row, r) => row.map((p, c) => ({ x: c / 2, y: r / 2 })));
    points[1][1] = { x: 0.56, y: 0.47 };
    const out = outputWarpFor(WHOLE, { outputMasterWarp: { enabled: true, mode: 'mesh', meshGrid: { rows: 3, cols: 3, points } } }, PROGRAM);
    expect(out.warp!.grid).toEqual({ cols: 9, rows: 9 });
    expect(out.warp!.points![40].x).toBeCloseTo(0.56);
    expect(out.warp!.points![40].y).toBeCloseTo(0.47);
    expect(out.cornerError).toBeGreaterThan(WARP_ERROR_LIMIT_PX);
    expect(out.reportItems.map((r) => r.code)).toContain('output.warp-simplified');
  });

  it('inverts a Screen corner quad: the canvas quad it samples fills the projector', () => {
    const s = exportScreen({ ...slice, cropX: 0, cropY: 0, cropW: 1, cropH: 1, warpMode: 'corners', corners: { topLeft: { x: 0.1, y: 0.1 }, topRight: { x: 0.9, y: 0.1 }, bottomLeft: { x: 0.1, y: 0.9 }, bottomRight: { x: 0.9, y: 0.9 } } });
    const out = outputWarpFor(s, {});
    // The canvas's own corners land outside the projector by the same ratio.
    expect(out.warp!.corners[0].x).toBeCloseTo(-0.125);
    expect(out.warp!.corners[2].y).toBeCloseTo(1.125);
  });
});

describe('masks (spec 2.5, 2.6): the same coverage as the desktop on 256²', () => {
  const N = 256;
  const square = (cx: number, cy: number, r: number, curve = false): MaskShape => ({
    closed: true,
    points: [
      { x: cx - r, y: cy - r, ...(curve ? { cpOut: { x: cx, y: cy - r * 1.4 } } : {}) },
      { x: cx + r, y: cy - r },
      { x: cx + r, y: cy + r },
      { x: cx - r, y: cy + r },
    ],
  });
  const tess = (s: MaskShape) => {
    const out: { x: number; y: number }[] = [];
    for (let i = 0; i < s.points.length; i++) {
      const a = s.points[i], b = s.points[(i + 1) % s.points.length];
      out.push(a);
      if (!a.cpOut && !b.cpIn) continue;
      const c1 = a.cpOut ?? a, c2 = b.cpIn ?? b;
      for (let k = 1; k < 64; k++) {
        const t = k / 64, m = 1 - t;
        out.push({ x: m * m * m * a.x + 3 * m * m * t * c1.x + 3 * m * t * t * c2.x + t * t * t * b.x, y: m * m * m * a.y + 3 * m * m * t * c1.y + 3 * m * t * t * c2.y + t * t * t * b.y });
      }
    }
    return out;
  };

  /** Desktop coverage at content point (x, y up): shape × vector mask (union, maybe inverted). */
  function desktopCoverage(layer: Layer, p: { x: number; y: number }): number {
    let shape = 1;
    const ls = layer.layerShape;
    if (ls?.enabled && ls.type !== 'rectangle') {
      const verts = ls.type === 'custom' ? tess({ closed: true, points: ls.params.customPoints! }) : getShapeVertices(ls);
      const inside = ls.type === 'circle' && !ls.controlPoints
        ? Math.hypot(p.x - 0.5, p.y - 0.5) <= (ls.params.radiusX ?? 0.5) * 0.5 * (ls.params.scale ?? 1)
        : insidePolygon(verts, p);
      shape = inside !== !!ls.params.invert ? 1 : 0;
    }
    let vector = 1;
    if (layer.mask?.enabled && layer.mask.shapes.length) {
      const any = layer.mask.shapes.some((s) => insidePolygon(tess(s), p));
      vector = any !== layer.mask.inverted ? 1 : 0;
    }
    return shape * vector;
  }

  function agreement(layer: Layer, extra?: (p: { x: number; y: number }) => number, maskLayers: Layer[] = []) {
    const g = surfaceGeometry(layer, WHOLE, { maskLayers });
    const masks = g.surface.masks ?? [];
    let same = 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const down = { x: (i + 0.5) / N, y: (j + 0.5) / N };
      const up = { x: down.x, y: 1 - down.y };
      const want = desktopCoverage(layer, up) * (extra ? extra(up) : 1);
      if (want === ipadMaskCoverage(masks, down)) same++;
    }
    return { ratio: same / (N * N), masks, report: g.reportItems };
  }

  const base = () => createLayer('m', 'Masked', 'media');
  const cases: [string, () => Layer][] = [
    ['a union of two shapes', () => ({ ...base(), mask: { enabled: true, inverted: false, feather: 0, shapes: [square(0.3, 0.3, 0.15, true), square(0.6, 0.6, 0.2)] } })],
    ['an inverted union', () => ({ ...base(), mask: { enabled: true, inverted: true, feather: 0, shapes: [square(0.3, 0.3, 0.15), square(0.6, 0.6, 0.2)] } })],
    ['a circle shape', () => ({ ...base(), layerShape: { type: 'circle', enabled: true, params: { radiusX: 0.8 } } })],
    ['an inverted star', () => ({ ...base(), layerShape: { type: 'star', enabled: true, params: { sides: 5, innerRadius: 0.45, invert: true } } })],
    ['a union intersected with a polygon shape', () => ({ ...base(), layerShape: { type: 'polygon', enabled: true, params: { sides: 6 } }, mask: { enabled: true, inverted: false, feather: 0, shapes: [square(0.35, 0.4, 0.2), square(0.65, 0.6, 0.2)] } })],
    ['an inverted union with an inverted shape', () => ({ ...base(), layerShape: { type: 'triangle', enabled: true, params: { invert: true } }, mask: { enabled: true, inverted: true, feather: 0, shapes: [square(0.3, 0.7, 0.1), square(0.7, 0.3, 0.12)] } })],
    ['a Custom Shape mask with a vector mask', () => ({ ...base(), contentFit: 'fill', layerShape: { type: 'custom', enabled: true, params: { customClosed: true, customPoints: [{ x: 0.1, y: 0.2 }, { x: 0.8, y: 0.1, cpOut: { x: 0.95, y: 0.5 } }, { x: 0.7, y: 0.9 }, { x: 0.2, y: 0.8 }] } }, mask: { enabled: true, inverted: false, feather: 0, shapes: [square(0.4, 0.4, 0.3)] } })],
  ];
  for (const [name, make] of cases) {
    it(name, () => {
      const { ratio, masks } = agreement(make());
      expect(masks.length).toBeGreaterThan(0);
      expect(masks.length).toBeLessThanOrEqual(8);
      expect(ratio).toBeGreaterThanOrEqual(0.99);
    });
  }

  it('a mask layer over a layer with its own mask: the mask layer cuts it in its content space', () => {
    const target: Layer = { ...base(), corners: { topLeft: { x: 0.1, y: 0.9 }, topRight: { x: 0.9, y: 0.95 }, bottomLeft: { x: 0.05, y: 0.1 }, bottomRight: { x: 0.95, y: 0.05 } }, mask: { enabled: true, inverted: false, feather: 0, shapes: [square(0.3, 0.3, 0.2), square(0.7, 0.6, 0.25)] } };
    const maskLayer: Layer = { ...createLayer('ml', 'Hole', 'mask'), mask: { enabled: true, inverted: true, feather: 0, shapes: [square(0.5, 0.5, 0.15)] } };
    const cutAt = (up: { x: number; y: number }) => {
      // Where this content point lands, then whether the mask layer's (inverted) square covers it.
      const out = layerUvToCanvas(target.corners, null, up);
      return insidePolygon(tess(square(0.5, 0.5, 0.15)), out) ? 0 : 1;
    };
    const { ratio, masks } = agreement(target, cutAt, [maskLayer]);
    expect(masks.filter((m) => m.op === 'add')).toHaveLength(2);
    expect(ratio).toBeGreaterThanOrEqual(0.99);
  });

  it('maps a vector mask on a straight mesh from quad UV into content', () => {
    const grid = createMeshGrid(3, 3);
    grid.points[1][1] = { x: 0.62, y: 0.4 };
    const layer: Layer = { ...base(), warpMode: 'mesh', meshGrid: grid, mask: { enabled: true, inverted: false, feather: 0, shapes: [square(0.5, 0.5, 0.2)] } };
    const g = surfaceGeometry(layer, WHOLE);
    expect(g.surface.masks![0].kind).toBe('freehand');
    // A content point inside the mapped outline lands inside the drawn square on the quad.
    let same = 0, total = 0;
    for (let j = 0; j < 64; j++) for (let i = 0; i < 64; i++) {
      const down = { x: (i + 0.5) / 64, y: (j + 0.5) / 64 };
      const local = invertLayerMesh(grid, { x: down.x, y: 1 - down.y });
      if (!local) continue;
      total++;
      // Forward: content → quad UV is the mesh.
      const q = layerUvToCanvas({ topLeft: { x: 0, y: 1 }, topRight: { x: 1, y: 1 }, bottomLeft: { x: 0, y: 0 }, bottomRight: { x: 1, y: 0 } }, grid, { x: down.x, y: 1 - down.y });
      const want = insidePolygon(tess(square(0.5, 0.5, 0.2)), q) ? 1 : 0;
      if (want === ipadMaskCoverage(g.surface.masks!, down)) same++;
    }
    expect(same / total).toBeGreaterThanOrEqual(0.98);
  });

  it('keeps at most 8 masks and reports what it dropped', () => {
    const shapes = Array.from({ length: 8 }, (_, i) => square(0.1 + i * 0.1, 0.5, 0.03 + i * 0.002));
    const layer: Layer = { ...base(), layerShape: { type: 'circle', enabled: true, params: {} }, mask: { enabled: true, inverted: false, feather: 0, shapes } };
    const g = surfaceGeometry(layer, WHOLE);
    expect(g.surface.masks).toHaveLength(8);
    expect(g.reportItems.find((r) => r.code === 'mask.dropped')?.values?.count).toBe(1);
  });

  it('feather: desktop 0–1 becomes 0–0.5, halved', () => {
    const layer: Layer = { ...base(), mask: { enabled: true, inverted: false, feather: 0.4, shapes: [square(0.5, 0.5, 0.2)] } };
    expect(surfaceGeometry(layer, WHOLE).surface.masks![0].feather).toBeCloseTo(0.2);
  });
});

describe('painted masks', () => {
  const painted = (): Layer => ({ ...createLayer('p', 'Painted', 'media'), paintMask: { enabled: true, inverted: true, strokes: [{ id: 's', mode: 'erase', rx: 0.1, ry: 0.1, softness: 0, opacity: 1, points: '' }] } });

  it('asks the renderer for a 512 px picture and adds it as an image mask', () => {
    const rasterize = vi.fn(() => ({ file: 'media/mask-p.png' }));
    const g = surfaceGeometry(painted(), WHOLE, { rasterizePaintMask: rasterize });
    expect(rasterize).toHaveBeenCalledWith(expect.objectContaining({ enabled: true }), { layerId: 'p', size: 512 });
    expect(g.surface.masks).toEqual([expect.objectContaining({ kind: 'image', op: 'add', invert: true, image: { file: 'media/mask-p.png', channel: 'alpha' } })]);
  });

  it('intersects it with the other cuts', () => {
    const layer = { ...painted(), layerShape: { type: 'circle', enabled: true, params: {} } } as Layer;
    const g = surfaceGeometry(layer, WHOLE, { rasterizePaintMask: () => ({ file: 'media/m.png' }) });
    expect(g.surface.masks!.map((m) => [m.kind, m.op, m.invert])).toEqual([['ellipse', 'add', false], ['image', 'subtract', false]]);
  });

  it('reports a painted mask it could not make', () => {
    expect(surfaceGeometry(painted(), WHOLE).reportItems.map((r) => r.code)).toEqual(['mask.image-dropped']);
  });
});

describe('Custom Shapes (spec 2.5)', () => {
  const outline = [{ x: 0.2, y: 0.2 }, { x: 0.8, y: 0.25, cpOut: { x: 0.9, y: 0.5 } }, { x: 0.7, y: 0.8 }, { x: 0.25, y: 0.75 }];
  const shaped = (patch: Partial<Layer> = {}): Layer => ({
    ...createLayer('c', 'Custom'),
    corners: { topLeft: { x: 0.1, y: 0.9 }, topRight: { x: 0.9, y: 0.9 }, bottomLeft: { x: 0.1, y: 0.1 }, bottomRight: { x: 0.9, y: 0.1 } },
    layerShape: { type: 'custom', enabled: true, params: { customClosed: true, customPoints: outline } },
    ...patch,
  });

  it('stretched over a corner pin: an iPad shape surface, its frame the outline box', () => {
    const g = surfaceGeometry(shaped(), WHOLE);
    expect(g.surface.kind).toBe('shape');
    expect(g.surface.outline).toHaveLength(4);
    // Point 0 at local (0.2, 0.2 y up) → output (0.26, 0.26) → program y down 0.74.
    expect(g.surface.outline![0].x).toBeCloseTo(0.26);
    expect(g.surface.outline![0].y).toBeCloseTo(0.74);
    // The handle is an offset, y down.
    expect(g.surface.outline![1].out!.x).toBeCloseTo(0.08);
    expect(g.surface.outline![1].out!.y).toBeCloseTo(-0.2);
    expect(g.surface.corners![0].x).toBeCloseTo(0.26);
    expect(g.surface.masks).toBeUndefined();
  });

  it('on Fill it only cuts: a content polygon mask', () => {
    const g = surfaceGeometry(shaped({ contentFit: 'fill' }), WHOLE);
    expect(g.surface.kind).toBe('quad');
    expect(g.surface.masks![0]).toEqual(expect.objectContaining({ kind: 'polygon', op: 'add', invert: false }));
    expect(g.surface.masks![0].points![0]).toEqual({ x: 0.2, y: 0.8 });
    expect(g.fit).toBe('stretch');
  });

  it('on a mesh: the outline mapped back through the mesh as a freehand mask, the picture spread over its box', () => {
    const grid = createMeshGrid(3, 3);
    grid.points[1][1] = { x: 0.55, y: 0.45 };
    const g = surfaceGeometry(shaped({ warpMode: 'mesh', meshGrid: grid }), WHOLE);
    expect(g.surface.kind).toBe('mesh');
    expect(g.surface.masks![0].kind).toBe('freehand');
    expect(g.placement!.w).toBeGreaterThan(1);
  });

  it('reports a content-follow drag as approximated', () => {
    const layer = shaped();
    layer.layerShape!.params.customBasePoints = outline.map((p, i) => (i === 2 ? { x: 0.6, y: 0.7 } : p));
    expect(surfaceGeometry(layer, WHOLE).reportItems.map((r) => r.code)).toContain('geometry.shape-follow-approximated');
  });
});

describe('groups (spec 2.7)', () => {
  const corners = (x0: number, x1: number, y0: number, y1: number) => ({ topLeft: { x: x0, y: y1 }, topRight: { x: x1, y: y1 }, bottomLeft: { x: x0, y: y0 }, bottomRight: { x: x1, y: y0 } });

  it('spreads a unified group shader over its pieces by their boxes, and names the top-level group', () => {
    const outer = createGroupLayer('outer', 'Wall');
    const group = { ...createGroupLayer('g', 'Strip'), parentGroupId: 'outer', groupConfig: { shaderMode: 'unified' as const, overrideStyles: false, shaderSource: { id: 'sh', type: 'shader', name: 'S', src: '' } as any } };
    const top = { ...createLayer('top', 'Top'), parentGroupId: 'g', corners: corners(0, 1, 0.6, 0.9) };
    const bottom = { ...createLayer('bottom', 'Bottom'), parentGroupId: 'g', corners: corners(0.2, 0.6, 0.1, 0.4) };
    const { layers, groupOf } = resolveExportLayers([outer, group, top, bottom]);
    expect(layers.map((l) => l.id)).toEqual(['top', 'bottom']);
    expect(layers[0].source?.id).toBe('sh');
    expect(groupOf.get('top')).toEqual({ groupId: 'outer', span: { x0: 0, x1: 1, y0: expect.closeTo(0.1), y1: expect.closeTo(0.4) } });
    const g = surfaceGeometry(layers[0], WHOLE, { group: groupOf.get('top') });
    expect(g.surface.group).toBe('outer');
    expect(g.placement).toEqual({ x: 0.5, y: expect.closeTo(0.25), w: 1, h: expect.closeTo(0.3), angle: 0 });
    expect(g.fit).toBe('stretch');
  });

  it('feeds a group VJ row into every child as a deck', () => {
    const group = { ...createGroupLayer('g', 'Booth'), vjLayerIndex: 2 };
    const child = { ...createLayer('c', 'Piece', 'screen'), parentGroupId: 'g' };
    const { layers } = resolveExportLayers([group, child]);
    const report: any[] = [];
    expect(deckFeedFor(layers[0], report)).toEqual({ deck: 2 });
    expect(deckFeedFor({ vjLayerIndex: -1, name: 'x' }, report)).toEqual({ deck: 'mix' });
    expect(deckFeedFor({ vjLayerIndex: 6, name: 'x' }, report)).toEqual({ deck: 2 });
    expect(report.map((r) => r.code)).toEqual(['deck.row-mapped']);
  });

  it('lists the mask layers that cut a layer: those above it', () => {
    const ml = createLayer('ml', 'Mask', 'mask');
    const a = createLayer('a', 'A'), b = createLayer('b', 'B');
    expect(maskLayersAbove([a, ml, b], 2).map((l) => l.id)).toEqual(['ml']);
    expect(maskLayersAbove([a, ml, b], 0)).toEqual([]);
  });
});

describe('transforms, crop, fit, flips (spec 2.9)', () => {
  it('crop becomes the placement, flips ride on it, crop fit letterboxes', () => {
    const layer = { ...createLayer('t', 'T'), cropRegion: { x: 0.2, y: 0.1, width: 0.5, height: 0.4 }, flipH: true, contentFit: 'crop' as const, position: { x: 0.3, y: 0.2 }, scale: { x: 2, y: 2 }, rotation: 40 };
    const g = surfaceGeometry(layer, WHOLE);
    expect(g.placement).toEqual({ x: 0.45, y: 0.30000000000000004, w: 0.5, h: 0.4, angle: 0, flipH: true });
    expect(g.fit).toBe('contain');
    // position / scale / rotation change nothing.
    const plain = surfaceGeometry({ ...layer, position: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, rotation: 0 }, WHOLE);
    expect(plain.surface).toEqual(g.surface);
    expect(fitFor({ contentFit: 'fill', type: 'media', layerShape: null })).toBe('fill');
    expect(fitFor({ contentFit: 'fill', type: 'media', layerShape: { type: 'circle', enabled: true, params: {} } })).toBe('stretch');
  });

  it('no placement for the whole picture', () => {
    expect(surfaceGeometry(createLayer('w', 'W'), WHOLE).placement).toBeUndefined();
  });

  it('a random set of layers always gives surfaces the reader takes', () => {
    const r = rng(7);
    const surfaces = generatedLayers().map((l, i) => ({ ...surfaceGeometry({ ...l, id: `s${i}`, cropRegion: r() > 0.5 ? { x: 0.1, y: 0.1, width: 0.5, height: 0.5 } : null }, WHOLE).surface }));
    const show = normalizeIpadShow({ format: 'ghost-arcade-show', version: 1, name: 'x', canvas: PROGRAM, output: { rotation: 0 }, media: [], surfaces, groups: [], presets: [], programs: [] }, { files: [] });
    expect(show.surfaces).toHaveLength(surfaces.length);
  });
});
