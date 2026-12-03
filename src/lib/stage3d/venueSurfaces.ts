/**
 * Surface detail for venue scenery: flat hex colours read as CG, so decks,
 * floors and walls get a scuffed roughness and a faint bump (a worn marley
 * deck, painted plywood, concrete), and trusses get brushed-aluminium
 * streaks. Two small procedural textures, built once; each material takes a
 * repeat to suit the size of what it is on.
 */
import * as THREE from 'three';

function hash(x: number, y: number) { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); }
function vnoise(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

let scuffTex: THREE.CanvasTexture | null = null;
/** Grey = roughness: mostly satin with matte scuffs, scratches and worn patches. Tiles. */
export function scuffTexture(): THREE.CanvasTexture {
  if (scuffTex) return scuffTex;
  const N = 256;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d')!;
  const img = g.createImageData(N, N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    // Tileable: sample noise on a torus.
    const u = (x / N) * Math.PI * 2, v = (y / N) * Math.PI * 2;
    const nx = Math.cos(u) * 3, ny = Math.sin(u) * 3, nz = Math.cos(v) * 3, nw = Math.sin(v) * 3;
    const n = vnoise(nx + nz * 1.7, ny + nw * 1.3) * 0.6 + vnoise((nx + nz) * 4, (ny - nw) * 4) * 0.4;
    const scratch = Math.pow(Math.abs(Math.sin((x * 0.9 + y * 0.31) * 0.21 + vnoise(x * 0.05, y * 0.05) * 6)), 40);
    const val = 0.45 + n * 0.4 + scratch * 0.25;
    const i = (y * N + x) * 4;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.max(0, Math.min(255, val * 255));
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  scuffTex = new THREE.CanvasTexture(c);
  scuffTex.wrapS = scuffTex.wrapT = THREE.RepeatWrapping;
  scuffTex.colorSpace = THREE.NoColorSpace;
  return scuffTex;
}

let brushedTex: THREE.CanvasTexture | null = null;
/** Brushed aluminium: fine streaks along one direction. */
function brushedTexture(): THREE.CanvasTexture {
  if (brushedTex) return brushedTex;
  const W = 256, H = 16;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  const img = g.createImageData(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const streak = hash(Math.floor(x / 1.5), 0.37) * 0.5 + hash(Math.floor(x / 7), 1.3) * 0.5;
    const val = 0.25 + streak * 0.35;
    const i = (y * W + x) * 4;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = val * 255;
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  brushedTex = new THREE.CanvasTexture(c);
  brushedTex.wrapS = brushedTex.wrapT = THREE.RepeatWrapping;
  brushedTex.colorSpace = THREE.NoColorSpace;
  return brushedTex;
}

const done = new WeakSet<THREE.Material>();

/** Give every plain standard material in `root` surface detail. Emissive and transparent materials are left alone. */
export function applySurfaceDetail(root: THREE.Object3D): void {
  const box = new THREE.Box3(), size = new THREE.Vector3();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || (mesh as unknown as THREE.InstancedMesh).isInstancedMesh) return;
    const mat = mesh.material as THREE.MeshStandardMaterial;
    if (!mat || Array.isArray(mat) || !(mat instanceof THREE.MeshStandardMaterial) || done.has(mat)) return;
    if (mat.transparent || mat.map || mat.roughnessMap || (mat.emissiveIntensity > 0 && mat.emissive.getHex() !== 0)) return;
    done.add(mat);
    box.setFromObject(mesh).getSize(size);
    const extent = Math.max(size.x, size.y, size.z, 0.5);
    if (mat.userData.role === 'truss') {
      const t = brushedTexture().clone();
      t.repeat.set(1, Math.max(1, extent / 2));
      mat.roughnessMap = t;
      mat.roughness = Math.max(0.3, mat.roughness);
    } else {
      // Roughly one tile per 3 m, so the grain keeps its scale on a riser or a 220 m floor.
      const t = scuffTexture().clone();
      const rep = Math.max(1, Math.min(80, extent / 3));
      t.repeat.set(rep, rep);
      mat.roughnessMap = t;
      mat.bumpMap = t;
      mat.bumpScale = 0.6;
      mat.roughness = Math.min(1, mat.roughness + 0.15);
    }
    mat.needsUpdate = true;
  });
}
