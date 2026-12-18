// Terrain: one height function over the whole plane, sampled twice.
//  - The core: a 100 m x 100 m grid that gets a hydraulic erosion pass, ambient occlusion and the flow map.
//  - The far range: a coarse 1.2 km grid with a square hole where the core sits, giving the skyline.
// Both read the same function, and the erosion fades out over the last 8 m of the core, so the two meet at the same
// heights. A short skirt under the core edge covers the tiny gaps where the coarse grid's triangles span that edge.
//
// Composition rules (keep most seeds looking intended): the camera stands on the south side looking north.
// The south third is a low foreground shelf, the middle holds a tarn basin, the land rises into a ridge to the north,
// and the far range climbs on every side, highest behind the ridge.
import * as THREE from 'three';
import { rng, noise2, fbm, ridged, smooth, clamp, lerp } from './rng.js';

export const CORE = 100;            // metres
const HALF = CORE / 2;

export function heightFunction(seed) {
  const r = rng(seed, 'layout');
  const n = noise2(seed, 'terrain'), w = noise2(seed, 'warp'), big = noise2(seed, 'range');
  // Seeded layout: where the tarn sits, how tall the ridge is, which way the range leans.
  const tarn = { x: r.range(-12, 10), z: r.range(-4, 6), r: r.range(9, 12) };
  const ridgeH = r.range(30, 42), lean = r.range(-0.3, 0.3), peakH = r.range(150, 230), wallH = r.range(10, 18);
  const f = (x, z) => {
    // Domain warp: bends the ridges so they never read as straight noise stripes.
    const wx = x + 16 * fbm(w, x * 0.009, z * 0.009, 3), wz = z + 16 * fbm(w, x * 0.009 + 7.3, z * 0.009 - 2.1, 3);
    const m = fbm(n, wx * 0.04, wz * 0.04, 5);                // small rolling breakup, about 25 m
    const rd = ridged(n, wx * 0.016, wz * 0.016, 6);          // ridge network, about 60 m
    const back = smooth(16, -46, z + lean * x);               // 0 on the shelf, 1 at the back of the core
    const side = smooth(14, 50, Math.abs(x + lean * z * 0.5));
    const shelf = smooth(6, 28, z) * (1 - side * 0.8);
    let h = 1.0 + 2.4 * m;
    // The ridge behind the tarn: crests from the ridged noise, steepest at the back.
    h += Math.pow(back, 1.4) * ridgeH * (0.3 + 0.95 * rd);
    // Valley walls on both sides close the pocket, lower toward the camera.
    h += side * (wallH * (0.5 + 0.8 * rd) + 4 * m) * (0.45 + 0.55 * back);
    // The tarn basin: a soft bowl, so erosion and the water level find a natural shoreline.
    const dt = Math.hypot(x - tarn.x, (z - tarn.z) * 1.25);
    h -= 4.5 * Math.exp(-(dt * dt) / (2 * tarn.r * tarn.r)) * (1 - shelf);
    // The foreground shelf flattens toward a walkable bench with low hummocks.
    h = lerp(h, 1.4 + 1.5 * m + 1.0 * rd, shelf * 0.85);
    // The far range: rises from about 60 m out, highest to the north, never a needle (pow 1.6, smooth low octaves).
    const d = Math.hypot(x * 0.85, z + 30);
    const ring = smooth(58, 420, d);
    if (ring > 0) {
      const north = 0.4 + 0.6 * smooth(120, -320, z);
      const pk = ridged(big, wx * 0.0026 + 3.1, wz * 0.0026, 6, 2.0, 0.47);
      h += ring * north * (30 + peakH * Math.pow(pk, 1.6) * 1.5) + ring * 25 * m;
    }
    return h;
  };
  return { f, tarn };
}

// Droplet hydraulic erosion (after Hans Theobald Beyer's method). Each droplet runs downhill, picks up sediment when
// it speeds up and drops it when it slows or the slope flattens. Brush radius 1 (bilinear corners) keeps it fast in JS;
// a thermal relax pass afterwards removes the single-cell pits that small brushes leave.
function erode(H, N, cell, drops, seed, flow) {
  const r = rng(seed, 'erosion');
  const inertia = 0.06, capacity = 6, minCap = 0.01, depositR = 0.25, erodeR = 0.5, evap = 0.025, gravity = 9, steps = 48;
  const at = (x, y) => H[y * N + x];
  const grad = (px, py) => {
    const x = Math.floor(px), y = Math.floor(py), u = px - x, v = py - y, i = y * N + x;
    const a = H[i], b = H[i + 1], c = H[i + N], d = H[i + N + 1];
    return { h: a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v,
      gx: ((b - a) * (1 - v) + (d - c) * v) / cell, gy: ((c - a) * (1 - u) + (d - b) * u) / cell };
  };
  for (let k = 0; k < drops; k++) {
    let px = r() * (N - 2), py = r() * (N - 2), dx = 0, dy = 0, speed = 1, water = 1, sed = 0;
    for (let s = 0; s < steps; s++) {
      const x = Math.floor(px), y = Math.floor(py), u = px - x, v = py - y, i = y * N + x;
      const g = grad(px, py);
      dx = dx * inertia - g.gx * (1 - inertia); dy = dy * inertia - g.gy * (1 - inertia);
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) break;
      dx /= len; dy /= len;
      const nx = px + dx, ny = py + dy;
      if (nx < 0 || ny < 0 || nx >= N - 2 || ny >= N - 2) break;
      flow[i] += water;
      const dh = grad(nx, ny).h - g.h;
      const cap = Math.max(-dh * speed * water * capacity, minCap);
      const wa = (1 - u) * (1 - v), wb = u * (1 - v), wc = (1 - u) * v, wd = u * v;
      if (sed > cap || dh > 0) {
        const amt = dh > 0 ? Math.min(dh, sed) : (sed - cap) * depositR;
        sed -= amt;
        H[i] += amt * wa; H[i + 1] += amt * wb; H[i + N] += amt * wc; H[i + N + 1] += amt * wd;
      } else {
        const amt = Math.min((cap - sed) * erodeR, -dh);
        H[i] -= amt * wa; H[i + 1] -= amt * wb; H[i + N] -= amt * wc; H[i + N + 1] -= amt * wd;
        sed += amt;
      }
      speed = Math.sqrt(Math.max(0, speed * speed + dh * gravity));
      water *= 1 - evap;
      px = nx; py = ny;
    }
  }
  // Thermal relax: material slides where the local step is steeper than the talus angle.
  const talus = cell * 0.9, tmp = new Float32Array(H);
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) {
      const i = y * N + x, h = H[i];
      const avg = (at(x - 1, y) + at(x + 1, y) + at(x, y - 1) + at(x, y + 1)) * 0.25;
      if (h - avg > talus * 0.5 || avg - h > talus * 0.5) tmp[i] = h + (avg - h) * 0.35;
    }
    H.set(tmp);
  }
}

export async function buildField(seed, q, yieldFrame) {
  const { f, tarn } = heightFunction(seed);
  const N = q.grid, cell = CORE / (N - 1);
  const base = new Float32Array(N * N), H = new Float32Array(N * N), flow = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = -HALF + i * cell, z = -HALF + j * cell;
    base[j * N + i] = H[j * N + i] = f(x, z);
  }
  await yieldFrame('Eroding terrain');
  erode(H, N, cell, q.drops, seed, flow);
  // Fade the erosion out toward the core edge so it meets the unchanged far range exactly.
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = -HALF + i * cell, z = -HALF + j * cell, k = j * N + i;
    const e = smooth(HALF, HALF - 8, Math.max(Math.abs(x), Math.abs(z)));
    H[k] = base[k] + (H[k] - base[k]) * e;
  }
  await yieldFrame('Shading terrain');
  // Flow: log scale so the main channels read without every droplet track lighting up.
  let fmax = 0;
  for (let k = 0; k < flow.length; k++) { flow[k] = Math.log1p(flow[k]); if (flow[k] > fmax) fmax = flow[k]; }
  for (let k = 0; k < flow.length; k++) flow[k] = smooth(0.35, 0.9, flow[k] / fmax);

  const sample = (x, z) => {
    if (Math.abs(x) > HALF || Math.abs(z) > HALF) return f(x, z);
    const gx = clamp((x + HALF) / cell, 0, N - 1.001), gz = clamp((z + HALF) / cell, 0, N - 1.001);
    const i = Math.floor(gx), j = Math.floor(gz), u = gx - i, v = gz - j, k = j * N + i;
    return H[k] * (1 - u) * (1 - v) + H[k + 1] * u * (1 - v) + H[k + N] * (1 - u) * v + H[k + N + 1] * u * v;
  };
  const normal = (x, z, e = 0.5) => new THREE.Vector3(sample(x - e, z) - sample(x + e, z), 2 * e, sample(x, z - e) - sample(x, z + e)).normalize();
  const flowAt = (x, z) => {
    const i = clamp(Math.round((x + HALF) / cell), 0, N - 1), j = clamp(Math.round((z + HALF) / cell), 0, N - 1);
    return flow[j * N + i];
  };

  // Horizon ambient occlusion: for each vertex, the mean steepest rise toward 8 directions at three distances.
  // Valleys and the foot of cliffs darken; crests stay open. Baked once, so it costs nothing per frame.
  const ao = new Float32Array(N * N), dirs = [];
  for (let a = 0; a < 8; a++) dirs.push([Math.cos(a * Math.PI / 4), Math.sin(a * Math.PI / 4)]);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = -HALF + i * cell, z = -HALF + j * cell, h = H[j * N + i];
    let occ = 0;
    for (const [dx, dz] of dirs) {
      let m = 0;
      for (const d of [1.2, 3.5, 9]) m = Math.max(m, (sample(x + dx * d, z + dz * d) - h) / d);
      occ += Math.atan(Math.max(0, m)) / (Math.PI / 2);
    }
    ao[j * N + i] = 1 - Math.min(1, occ / 8) * 1.25;
  }

  // Water level: a little above the lowest point of the basin after erosion.
  let low = Infinity;
  for (let a = 0; a < 40; a++) for (let rr = 0; rr < tarn.r; rr += 0.7) {
    low = Math.min(low, sample(tarn.x + Math.cos(a / 40 * 6.283) * rr, tarn.z + Math.sin(a / 40 * 6.283) * rr / 1.25));
  }
  tarn.floor = low;
  return { N, cell, H, flow, ao, f, sample, normal, flowAt, tarn, seed };
}

// Ground colour per vertex. Recomputed on a preset change (dryness, wetness, snow line), not on every frame.
// Fine detail comes from the shader (surface.js), so these colours only need to be right at the 0.4 m scale.
const C = (hex) => new THREE.Color(hex);
export function groundColor(out, x, z, h, ny, flow, ao, nn, p) {
  const slope = 1 - ny;
  const rockA = C(0x6b675f), rockB = C(0x4f4b45), rockWarm = C(0x7a6650);
  const grass = C(p.grass), grassDry = C(p.grassDry), scree = C(0x8a857b), snow = C(0xe8edf2), soil = C(0x3d3328);
  const v = nn(x * 0.09, z * 0.09), v2 = nn(x * 0.31 + 11, z * 0.31);
  // Rock: cool grey with warm iron-stained patches.
  const rock = rockA.clone().lerp(rockB, 0.5 + 0.5 * v2).lerp(rockWarm, smooth(0.2, 0.7, v) * 0.6);
  // Meadow: green in hollows and on flats, drier on convex ground and with height.
  const dry = clamp(0.35 + 0.6 * v + h * 0.012 + p.dryness, 0, 1);
  const meadow = grass.clone().lerp(grassDry, dry).lerp(soil, smooth(0.3, 0.55, slope) * 0.5);
  const rockMask = smooth(p.rockSlope - 0.12, p.rockSlope + 0.08, slope + 0.08 * v2 + Math.max(0, h - 30) * 0.004);
  out.copy(meadow).lerp(rock, rockMask);
  // Scree fans: lighter broken stone below steep ground.
  out.lerp(scree, smooth(0.16, 0.3, slope) * (1 - rockMask) * smooth(0, 0.6, v2) * 0.55);
  // Snow on the far range: gentle slopes only, so it reads as lying snow rather than paint.
  const snowMask = smooth(p.snowLine, p.snowLine + 40, h + 30 * v) * (1 - smooth(0.3, 0.55, slope));
  out.lerp(snow, snowMask);
  // Drainage lines darken and green up; wet presets darken everything a little.
  out.lerp(C(0x2c3524), flow * 0.45 * (1 - rockMask));
  out.multiplyScalar(1 - p.wet * (0.08 + 0.2 * flow));
  out.multiplyScalar(0.55 + 0.45 * ao);
  return rockMask;
}

export function buildTerrain(field, q, preset) {
  const { N, cell, H, flow, ao, f } = field;
  const nn = noise2(field.seed, 'ground');
  // Core grid.
  const geo = new THREE.PlaneGeometry(CORE, CORE, N - 1, N - 1);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let k = 0; k < pos.count; k++) {
    const i = k % N, j = Math.floor(k / N);
    pos.setY(k, H[j * N + i]);
  }
  geo.computeVertexNormals();
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3));
  geo.setAttribute('aRock', new THREE.BufferAttribute(new Float32Array(pos.count), 1));

  // Far range: a grid whose spacing grows with distance (about 3 m at the core edge, 14 m at 600 m), with the core
  // edges inserted as exact grid lines. Cells inside the core are skipped; edge vertices sit 0.15 m low, under the skirt.
  const S = 600, axis = [];
  for (let i = 0; i <= 200; i++) { const u = i / 100 - 1; axis.push(Math.sign(u) * Math.pow(Math.abs(u), 1.8) * S); }
  const xs = [...new Set([...axis.filter(v => Math.abs(v) > HALF + 0.5 || Math.abs(v) < HALF - 0.5), -HALF, HALF])].sort((a, b) => a - b);
  const M = xs.length, fpos = [], fidx = [];
  const inCore = (x, z) => Math.abs(x) <= HALF + 1e-6 && Math.abs(z) <= HALF + 1e-6;
  for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) {
    const x = xs[i], z = xs[j];
    fpos.push(x, f(x, z) - (inCore(x, z) ? 0.15 : 0), z);
  }
  for (let j = 0; j < M - 1; j++) for (let i = 0; i < M - 1; i++) {
    if (inCore((xs[i] + xs[i + 1]) / 2, (xs[j] + xs[j + 1]) / 2)) continue;
    const a = j * M + i, b = a + 1, c = a + M, d = c + 1;
    fidx.push(a, c, b, b, c, d);
  }
  const far = new THREE.BufferGeometry();
  far.setAttribute('position', new THREE.Float32BufferAttribute(fpos, 3));
  far.setIndex(fidx);
  far.computeVertexNormals();
  far.setAttribute('color', new THREE.BufferAttribute(new Float32Array(fpos.length), 3));
  far.setAttribute('aRock', new THREE.BufferAttribute(new Float32Array(fpos.length / 3), 1));

  // Skirt: a 3 m curtain hanging from the core edge.
  const sk = [], skc = [];
  const edgePts = [];
  // Walk the edge once, side by side: north, east, south, west.
  for (let i = 0; i < N; i++) edgePts.push([i, 0]);
  for (let i = 1; i < N; i++) edgePts.push([N - 1, i]);
  for (let i = N - 2; i >= 0; i--) edgePts.push([i, N - 1]);
  for (let i = N - 2; i >= 0; i--) edgePts.push([0, i]);
  for (let e = 0; e < edgePts.length - 1; e++) {
    const [i0, j0] = edgePts[e], [i1, j1] = edgePts[e + 1];
    const p0 = [-HALF + i0 * cell, H[j0 * N + i0], -HALF + j0 * cell], p1 = [-HALF + i1 * cell, H[j1 * N + i1], -HALF + j1 * cell];
    sk.push(...p0, ...p1, p0[0], p0[1] - 3, p0[2], ...p1, p1[0], p1[1] - 3, p1[2], p0[0], p0[1] - 3, p0[2]);
  }
  const skirt = new THREE.BufferGeometry();
  skirt.setAttribute('position', new THREE.Float32BufferAttribute(sk, 3));
  skirt.computeVertexNormals();

  const recolor = (p) => {
    const col = geo.attributes.color, rk = geo.attributes.aRock, nrm = geo.attributes.normal, c = new THREE.Color();
    for (let k = 0; k < pos.count; k++) {
      const x = pos.getX(k), z = pos.getZ(k), i = k % N, j = Math.floor(k / N);
      const m = groundColor(c, x, z, pos.getY(k), nrm.getY(k), flow[j * N + i], ao[j * N + i], nn, p);
      col.setXYZ(k, c.r, c.g, c.b); rk.setX(k, m);
    }
    col.needsUpdate = rk.needsUpdate = true;
    // The far range lies outside the shadow map, so its terrain shadows are baked here: march from each vertex
    // toward the light and darken it if the height function rises above the ray. Without this the far slopes stay
    // sunlit while the core beside them is in shadow, and the seam shows.
    const fc = far.attributes.color, fr = far.attributes.aRock, fn = far.attributes.normal, fp = far.attributes.position;
    const sd = new THREE.Vector3(...p.sun).normalize(), hl = Math.hypot(sd.x, sd.z), tanE = sd.y / hl, ux = sd.x / hl, uz = sd.z / hl;
    for (let k = 0; k < fp.count; k++) {
      const x = fp.getX(k), z = fp.getZ(k), y = fp.getY(k);
      const m = groundColor(c, x, z, y, fn.getY(k), 0, 1, nn, p);
      let vis = 1;
      for (let t = 4; t < 500; t *= 1.32) {
        const over = f(x + ux * t, z + uz * t) - (y + t * tanE);
        vis = Math.min(vis, 1 - smooth(-2, 6, over));
        if (vis <= 0) break;
      }
      const lam = Math.max(0, fn.getX(k) * sd.x + fn.getY(k) * sd.y + fn.getZ(k) * sd.z);
      c.multiplyScalar(0.5 + 0.5 * Math.min(vis, 0.15 + lam * 1.2));
      fc.setXYZ(k, c.r, c.g, c.b); fr.setX(k, m);
    }
    fc.needsUpdate = fr.needsUpdate = true;
  };
  recolor(preset);
  return { core: geo, far, skirt, recolor };
}
