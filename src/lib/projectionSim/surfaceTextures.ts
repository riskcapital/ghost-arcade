/**
 * Building finishes for Map Sim: brick and limestone. Each is a small
 * procedural colour map plus a matching roughness/bump map, built once and
 * tiled to the size of the object, so a mapped facade reads as masonry:
 * mortar lines darken the picture, stone takes it softly.
 */
import * as THREE from 'three';

function hash(x: number, y: number) { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); }
function vnoise(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

export interface SurfaceMaps { color: THREE.CanvasTexture; rough: THREE.CanvasTexture }

function build(N: number, pixel: (x: number, y: number) => { rgb: [number, number, number]; rough: number }): SurfaceMaps {
  const make = () => { const c = document.createElement('canvas'); c.width = c.height = N; return c; };
  const cc = make(), rc = make();
  const cg = cc.getContext('2d')!, rg = rc.getContext('2d')!;
  const ci = cg.createImageData(N, N), ri = rg.createImageData(N, N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const { rgb, rough } = pixel(x, y);
    const i = (y * N + x) * 4;
    ci.data[i] = rgb[0]; ci.data[i + 1] = rgb[1]; ci.data[i + 2] = rgb[2]; ci.data[i + 3] = 255;
    ri.data[i] = ri.data[i + 1] = ri.data[i + 2] = Math.max(0, Math.min(255, rough * 255)); ri.data[i + 3] = 255;
  }
  cg.putImageData(ci, 0, 0);
  rg.putImageData(ri, 0, 0);
  const color = new THREE.CanvasTexture(cc);
  color.colorSpace = THREE.SRGBColorSpace;
  const rough = new THREE.CanvasTexture(rc);
  rough.colorSpace = THREE.NoColorSpace;
  for (const t of [color, rough]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; }
  return { color, rough };
}

let brick: SurfaceMaps | null = null;
/** Running-bond brick, 8 courses per tile (a tile is about 0.6 m), recessed mortar. */
export function brickMaps(): SurfaceMaps {
  if (brick) return brick;
  const N = 512, courses = 8, perRow = 4;
  const rowH = N / courses, brickW = N / perRow, mortar = 5;
  brick = build(N, (x, y) => {
    const row = Math.floor(y / rowH);
    const offset = row % 2 ? brickW / 2 : 0;
    const bx = Math.floor(((x + offset) % N) / brickW);
    const inX = ((x + offset) % brickW), inY = y % rowH;
    const isMortar = inX < mortar || inY < mortar;
    const n = vnoise(x * 0.08, y * 0.08) * 0.5 + vnoise(x * 0.4, y * 0.4) * 0.25;
    if (isMortar) {
      const m = 150 + n * 30;
      return { rgb: [m, m * 0.96, m * 0.9], rough: 0.25 };
    }
    // Each brick its own fired shade, with grit.
    const shade = hash(bx + row * 13, row * 7.3);
    const r = 128 + shade * 52 + n * 30, g = 58 + shade * 24 + n * 16, b = 44 + shade * 16 + n * 12;
    return { rgb: [r, g, b], rough: 0.75 + n * 0.25 };
  });
  return brick;
}

let stone: SurfaceMaps | null = null;
/** Pale limestone ashlar: large blocks with fine joints and soft mottling (a tile is about 2 m). */
export function limestoneMaps(): SurfaceMaps {
  if (stone) return stone;
  const N = 512, rows = 4, perRow = 2, joint = 2;
  const rowH = N / rows, blockW = N / perRow;
  stone = build(N, (x, y) => {
    const row = Math.floor(y / rowH);
    const offset = row % 2 ? blockW / 2 : 0;
    const inX = ((x + offset) % blockW), inY = y % rowH;
    const isJoint = inX < joint || inY < joint;
    const mottle = vnoise(x * 0.02, y * 0.02) * 0.6 + vnoise(x * 0.09, y * 0.09) * 0.3 + vnoise(x * 0.5, y * 0.5) * 0.1;
    const base = 206 + mottle * 30;
    if (isJoint) return { rgb: [base * 0.72, base * 0.7, base * 0.66], rough: 0.95 };
    return { rgb: [base, base * 0.97, base * 0.9], rough: 0.82 + mottle * 0.15 };
  });
  return stone;
}
