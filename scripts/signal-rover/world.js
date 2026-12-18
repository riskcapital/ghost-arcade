// Walk mode: an endless world streamed in 100 m chunks around the walker.
//
// The composed pocket stays at the origin (chunk 0,0 is the eroded core). Outside it, the height function blends
// from the pocket's own function into an endless mountain field, so the edge of the core matches exactly and the land
// opens out over the first 200 m. The endless field changes as you travel: a slow "region" noise moves between
// forested valleys with lakes, open alpine meadows, bare high passes and snowfields, so a long walk keeps changing.
//
// Chunks: 51 x 51 vertices (2 m), normals from the height function so neighbouring chunks share edges exactly.
// Beyond the chunk ring a coarse horizon mesh (25 m cells) carries the skyline; it re-centres in whole-chunk steps
// with its hole aligned to the chunk ring, so the two never overlap.
// Plants and rocks: one InstancedMesh per form for the whole world, refilled when chunks come and go. They shrink to
// nothing over the last 40 m of their range in the vertex shader, so nothing pops in.
import * as THREE from 'three';
import { rng, noise2, fbm, ridged, smooth, clamp, lerp, noise3 } from './rng.js';
import { heightFunction, groundColor } from './terrain.js';
import { surfaceMaterial } from './surface.js';
import { rockShape, shadeRock } from './rocks.js';
import { treeForm, shrubForm, tuftForm, windMaterial, SMALL_LAYER } from './vegetation.js';

export const CHUNK = 100, RES = 51;
export const WATER = -7;                               // lake level for the endless field

export function endlessHeight(seed) {
  const pocket = heightFunction(seed).f;
  const n = noise2(seed, 'world'), w = noise2(seed, 'worldwarp'), reg = noise2(seed, 'region'), v = noise2(seed, 'valley');
  // Region: -1..1 over about 1.5 km. Low values: deep forested valleys and lakes. High values: high bare country.
  const region = (x, z) => fbm(reg, x * 0.0007 + 11.2, z * 0.0007 - 3.7, 3);
  const field = (x, z) => {
    const wx = x + 60 * fbm(w, x * 0.003, z * 0.003, 3), wz = z + 60 * fbm(w, x * 0.003 + 5.2, z * 0.003 + 1.3, 3);
    const rg = region(x, z), high = smooth(-0.35, 0.45, rg);
    const mtn = ridged(n, wx * 0.0032, wz * 0.0032, 6, 2.05, 0.5);
    // Valleys: a band where low-frequency noise crosses zero, carved and flattened toward a floor near the lakes.
    const vb = Math.abs(fbm(v, x * 0.0016, z * 0.0016, 4));
    const valley = 1 - smooth(0.05, 0.34, vb);
    let h = 25 + (60 + 190 * high) * mtn * mtn + 18 * fbm(n, wx * 0.02, wz * 0.02, 4);
    h = lerp(h, WATER - 10 + 13 * smooth(-0.1, 0.7, rg) + 6 * fbm(n, x * 0.01, z * 0.01, 3), valley * (0.95 - 0.4 * high));
    // Basins: scattered lakes outside the valleys, from a second slow noise.
    const bs = smooth(0.18, 0.42, fbm(v, x * 0.004 + 31, z * 0.004 - 17, 3)) * (1 - 0.6 * high);
    h = lerp(h, Math.min(h, WATER - 3), bs);
    return h;
  };
  const f = (x, z) => {
    const d = Math.max(Math.abs(x), Math.abs(z)) - CHUNK / 2;
    if (d <= 0) return pocket(x, z);
    const m = smooth(0, 220, d);
    return m >= 1 ? field(x, z) : lerp(pocket(x, z), field(x, z), m);
  };
  return { f, region };
}

// The ground colour preset used for the endless world (fixed; the light changes, the land does not).
const LAND = { grass: 0x6f8c3a, grassDry: 0xb8a060, dryness: 0.05, wet: 0, snowLine: 95, rockSlope: 0.3 };

function addFade(mat, fade) {
  const prev = mat.onBeforeCompile, key = mat.customProgramCacheKey;
  mat.onBeforeCompile = (sh) => {
    if (prev) prev(sh);
    sh.uniforms.uFadeC = fade.center; sh.uniforms.uFadeR = fade.range; sh.uniforms.uFadeInv = { value: fade.invert ? 1 : 0 };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uFadeC; uniform vec2 uFadeR; uniform float uFadeInv;')
      .replace('#include <project_vertex>', `#ifdef USE_INSTANCING
        { vec3 ipw = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz;
          float fv = smoothstep(uFadeR.x, uFadeR.y, distance(ipw.xz, uFadeC.xz));
          transformed *= mix(1.0 - fv, fv, uFadeInv); }
        #endif
        #include <project_vertex>`);
  };
  mat.customProgramCacheKey = () => (key ? key.call(mat) : '') + 'fade' + fade.id;
  return mat;
}

// Tree obstacles carry their height and foot: [x, z, trunk radius, 0, height, foot]. The crown is a rough cone from
// 16% of the height to the top, as wide as about 0.3 of the height at its base.
export function inCrown(list, x, z, y) {
  for (const o of list) {
    if (!o[4]) continue;
    const d = Math.hypot(x - o[0], z - o[1]);
    if (d > o[4] * 0.3 + 0.3) continue;
    const u = (y - o[5]) / o[4];
    if (u < 0.12 || u > 1.05) continue;
    if (d < o[4] * 0.3 * (1 - Math.max(0, u - 0.16) / 0.84) + 0.3) return true;
  }
  return false;
}

export function domes(list, x, z) {
  let b = 0;
  for (const o of list) {
    if (!o[3]) continue;
    const d = Math.hypot(x - o[0], z - o[1]) / o[2];
    if (d < 1) b = Math.max(b, o[3] * Math.sqrt(1 - d * d));
  }
  return b;
}

export function createWorld(seed, q, scene, wind, wet) {
  const { f, region } = endlessHeight(seed);
  const nn = noise2(seed, 'ground'), groves = noise2(seed, 'groves2');
  const group = new THREE.Group();
  scene.add(group);
  const radius = q.name === 'high' ? 4 : 3;            // chunks each way
  const groundMat = surfaceMaterial({ rockAttr: 'aRock', wet, scale: 1, bump: 0.7 });
  const chunks = new Map();
  const queue = [];
  let center = null;

  // ---- shared plant and rock forms, one InstancedMesh each, refilled on change ----
  const fr = rng(seed, 'worldforms'), n3 = noise3(seed, 'worldrock');
  // Near detail within NEAR chunks; beyond, trees switch to a light form that grows in exactly where the detailed one
  // shrinks away, so the change reads as a morph rather than a pop. Grass stays close to the rover.
  const NEAR = q.name === 'high' ? 2 : 1, nearR = NEAR * 100 - 40;
  const fades = {
    tree: { center: { value: new THREE.Vector3() }, range: { value: new THREE.Vector2(nearR - 40, nearR) }, id: 't' },
    far: { center: { value: new THREE.Vector3() }, range: { value: new THREE.Vector2(nearR - 40, nearR) }, id: 'f', invert: true },
    rock: { center: { value: new THREE.Vector3() }, range: { value: new THREE.Vector2(nearR - 50, nearR - 10) }, id: 'r' },
    grass: { center: { value: new THREE.Vector3() }, range: { value: q.name === 'high' ? new THREE.Vector2(30, 42) : new THREE.Vector2(16, 24) }, id: 'g' },
  };
  const treeMat = addFade(windMaterial({}, wind, 0.035), fades.tree);
  const grassMat = addFade(windMaterial({ side: THREE.DoubleSide }, wind, 0.18), fades.grass);
  const rockMat = addFade(surfaceMaterial({ wet, scale: 0.8, bump: 0.9, params: { roughness: 0.88 } }), fades.rock);
  const shrubMat = addFade(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), fades.tree);
  const farMat = addFade(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), fades.far);
  const kinds = ['straight', 'straight', 'lean', 'flag', 'flag', 'twin', 'straight', 'snag'].slice(0, q.treeForms);
  const sets = {
    tree: kinds.map(k => ({ g: treeForm(fr, k, q.treeRadial), mat: treeMat, kind: k, shadow: true })),
    rock: Array.from({ length: Math.min(8, q.rockShapes) }, (_, i) => {
      const g = rockShape(fr, n3, q.name === 'high' ? 3 : 2, i % 4 === 3 ? 'slab' : 'boulder');
      shadeRock(g, new THREE.Color().setHSL(0.1, 0.04, fr.range(0.3, 0.38)), fr());
      return { g, mat: rockMat, shadow: true };
    }),
    shrub: [0, 1, 2].map(() => ({ g: shrubForm(fr, groves), mat: shrubMat, shadow: false })),
    // The light tree: two irregular cones and a trunk, about 30 triangles.
    far: [0, 1].map(() => {
      const parts = [new THREE.CylinderGeometry(0.015, 0.03, 0.3, 4).translate(0, 0.15, 0), new THREE.ConeGeometry(0.28, 0.55, 6).translate(0, 0.42, 0), new THREE.ConeGeometry(0.19, 0.45, 6).translate(0, 0.75, 0)];
      const pos = [], col = [];
      parts.forEach((pg, i) => { const ng = pg.toNonIndexed(); const a = ng.attributes.position.array; for (let k = 0; k < a.length; k += 3) { pos.push(a[k] * (1 + fr.range(-0.12, 0.12)), a[k + 1], a[k + 2] * (1 + fr.range(-0.12, 0.12))); const c = new THREE.Color(); if (i === 0) c.set(0x3b2e24); else c.setHSL(0.31, 0.32, 0.15 + 0.05 * i); col.push(c.r, c.g, c.b); } });
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals();
      return { g, mat: farMat, shadow: false };
    }),
  };
  for (const list of Object.values(sets)) for (const s of list) { s.mesh = null; s.cap = 0; }

  // ---- terrain chunk ----
  function chunkGeo(cx, cz) {
    const x0 = cx * CHUNK - CHUNK / 2, z0 = cz * CHUNK - CHUNK / 2, step = CHUNK / (RES - 1);
    const pos = new Float32Array(RES * RES * 3), nrm = new Float32Array(RES * RES * 3), col = new Float32Array(RES * RES * 3), rk = new Float32Array(RES * RES);
    const c = new THREE.Color(), e = 1.0;
    for (let j = 0, k = 0; j < RES; j++) for (let i = 0; i < RES; i++, k++) {
      const x = x0 + i * step, z = z0 + j * step, h = f(x, z);
      const nx = f(x - e, z) - f(x + e, z), nz = f(x, z - e) - f(x, z + e), ny = 2 * e, l = Math.hypot(nx, ny, nz);
      pos.set([x, h, z], k * 3); nrm.set([nx / l, ny / l, nz / l], k * 3);
      rk[k] = groundColor(c, x, z, h, ny / l, 0, 1, nn, LAND);
      col.set([c.r, c.g, c.b], k * 3);
    }
    const idx = new Uint32Array((RES - 1) * (RES - 1) * 6);
    for (let j = 0, t = 0; j < RES - 1; j++) for (let i = 0; i < RES - 1; i++) {
      const a = j * RES + i, b = a + 1, cc = a + RES, d = cc + 1;
      idx.set([a, cc, b, b, cc, d], t); t += 6;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aRock', new THREE.BufferAttribute(rk, 1));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeBoundingSphere();
    return g;
  }

  // ---- scatter for one chunk: plain arrays of [matrix, color], seeded by chunk coordinates ----
  const m4 = new THREE.Matrix4(), qt = new THREE.Quaternion(), sc = new THREE.Vector3(), p3 = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  function scatter(cx, cz, near) {
    const r = rng(seed ^ (cx * 73856093) ^ (cz * 19349663), 'chunk');
    const out = { obst: [], tree: kinds.map(() => []), far: [[], []], rock: sets.rock.map(() => []), shrub: [[], [], []], grass: [[], [], [], []] };
    const x0 = cx * CHUNK - CHUNK / 2, z0 = cz * CHUNK - CHUNK / 2;
    const slopeAt = (x, z) => { const a = f(x - 1, z) - f(x + 1, z), b = f(x, z - 1) - f(x, z + 1); return 1 - 2 / Math.hypot(a, 2, b); };
    const rg = region(cx * CHUNK, cz * CHUNK);
    const timber = 45 + 40 * smooth(0.3, -0.4, rg);               // forests climb higher in the low country
    const treeN = Math.round(q.trees * 0.45 * (0.4 + 0.9 * smooth(0.5, -0.3, rg)));
    for (let i = 0, t = 0; i < treeN && t < treeN * 8; t++) {
      const x = x0 + r() * CHUNK, z = z0 + r() * CHUNK, h = f(x, z), s = slopeAt(x, z);
      if (h < WATER + 0.6 || s > 0.26) continue;
      const g = smooth(-0.05, 0.4, groves(x * 0.03, z * 0.03)) * (1 - smooth(timber - 15, timber + 5, h));
      if (r() > g) continue;
      const stress = smooth(timber - 25, timber, h);
      let k = r.int(0, kinds.length - 1);
      if (stress > 0.5 && r() < 0.5) k = Math.max(0, kinds.indexOf('flag'));
      const ht = r.range(4, 12) * (1 - 0.5 * stress);
      sc.set(ht * r.range(0.8, 1.25), ht, ht * r.range(0.8, 1.25)); qt.setFromAxisAngle(up, r() * 6.28); p3.set(x, h - 0.15, z);
      const mm = m4.compose(p3, qt, sc).clone(), tc = new THREE.Color().setHSL(0.3 + r.range(-0.03, 0.04), r.range(0.8, 1.1), r.range(0.82, 1.15));
      out.tree[k].push([mm, tc]);
      if (kinds[k] !== 'snag') out.far[i % 2].push([mm, tc]);
      out.obst.push([x, z, 0.35 + ht * 0.03, 0, ht, h - 0.15]);   // trunk radius; crown height and foot for the camera
      i++;
    }
    const rockN = Math.round(q.rocks * 0.22 * (0.6 + 0.8 * smooth(-0.2, 0.5, rg)));
    for (let i = 0, t = 0; i < rockN && t < rockN * 6; t++) {
      const x = x0 + r() * CHUNK, z = z0 + r() * CHUNK, h = f(x, z), s = slopeAt(x, z);
      if (h < WATER - 0.5 || r() > 0.15 + smooth(0.1, 0.35, s) * 0.8) continue;
      const size = 0.25 + Math.pow(r(), 3.4) * (s < 0.2 ? 2.2 : 1.4);
      sc.set(size * r.range(0.7, 1.4), size * r.range(0.5, 1), size * r.range(0.7, 1.4));
      qt.setFromEuler(new THREE.Euler(r.range(-0.4, 0.4), r() * 6.28, r.range(-0.4, 0.4))); p3.set(x, h - sc.y * 0.35, z);
      if (size > 0.3) out.obst.push([x, z, Math.max(sc.x, sc.z) * 0.95, sc.y * 0.65]);   // climbable: radius and top above ground
      out.rock[r.int(0, sets.rock.length - 1)].push([m4.compose(p3, qt, sc).clone(), new THREE.Color().setHSL(0.08, 0.05, r.range(0.85, 1.12))]);
      i++;
    }
    for (let i = 0, t = 0; i < q.shrubs * 0.4 && t < q.shrubs * 4; t++) {
      const x = x0 + r() * CHUNK, z = z0 + r() * CHUNK, h = f(x, z);
      if (h < WATER + 0.3 || slopeAt(x, z) > 0.25 || h > timber + 30 || r() > 0.5) continue;
      const s = r.range(0.2, 0.6);
      sc.set(s * r.range(0.9, 1.6), s * r.range(0.6, 1.1), s * r.range(0.9, 1.6)); qt.setFromAxisAngle(up, r() * 6.28); p3.set(x, h - 0.05, z);
      out.shrub[i % 3].push([m4.compose(p3, qt, sc).clone(), new THREE.Color().setHSL(0.26, 0.25, r.range(0.75, 1.1))]);
      i++;
    }
    return out;
  }

  // ---- grass carpet: dense tiles of tufts around the rover, built a tile per frame as it moves ----
  // Scattered tufts per chunk can never reach meadow density, so grass lives in 16 m tiles within about 40 m (High)
  // or 24 m (Lite) of the rover, at several tufts per square metre, and fades out at the edge of that ring.
  const GT = 16, GR = q.name === 'high' ? 2 : 1, GD = q.name === 'high' ? 0.42 : 0.65;
  const tuftForms = [0, 1, 2, 3].map(() => tuftForm(fr, 9));
  const gTiles = new Map(), gQueue = [];
  let gCenter = null;
  const green = new THREE.Color(LAND.grass), straw = new THREE.Color(LAND.grassDry), gc = new THREE.Color();
  function grassTile(tx, tz) {
    const r = rng(seed ^ (tx * 83492791) ^ (tz * 2971215073), 'gtile'), x0 = tx * GT, z0 = tz * GT, n = Math.round(GT / GD);
    const mats = [], cols = [];
    const core = (x, z) => Math.max(Math.abs(x), Math.abs(z)) < CHUNK / 2 - 1;  // the pocket keeps its own grass and tarn
    for (let iz = 0; iz < n; iz++) for (let ix = 0; ix < n; ix++) {
      const x = x0 + (ix + r()) * GD, z = z0 + (iz + r()) * GD;
      if (core(x, z)) continue;
      const h = f(x, z);
      if (h < WATER + 0.12 || h > LAND.snowLine + 8) continue;
      const a = f(x - 0.7, z) - f(x + 0.7, z), b = f(x, z - 0.7) - f(x, z + 0.7), sl = 1 - 1.4 / Math.hypot(a, 1.4, b);
      const meadow = 0.45 + 0.55 * smooth(-0.35, 0.25, groves(x * 0.05 + 17, z * 0.05 - 9));
      if (r() > meadow * (1 - smooth(0.2, 0.34, sl)) * (1 - smooth(LAND.snowLine - 25, LAND.snowLine + 5, h))) continue;
      const k = r.range(0.35, 0.8) * (0.75 + 0.45 * meadow);
      sc.set(k * r.range(1.2, 1.7), k, k * r.range(1.2, 1.7)); qt.setFromAxisAngle(up, r() * 6.28); p3.set(x, h - 0.04, z);
      mats.push(m4.compose(p3, qt, sc).clone());
      gc.copy(green).lerp(straw, clamp(r() * 0.5 + (1 - meadow) * 0.4 + h * 0.004, 0, 1)).multiplyScalar(r.range(0.78, 1.15));
      cols.push(gc.clone());
    }
    const im = new THREE.InstancedMesh(tuftForms[((tx % 4) + 4 + tz * 3) % 4 & 3], grassMat, Math.max(1, mats.length));
    mats.forEach((m, i) => { im.setMatrixAt(i, m); im.setColorAt(i, cols[i]); });
    im.count = mats.length; im.receiveShadow = true; im.castShadow = false;
    im.layers.set(SMALL_LAYER);
    im.frustumCulled = true; im.geometry.computeBoundingSphere();
    im.boundingSphere = new THREE.Sphere(new THREE.Vector3(x0 + GT / 2, f(x0 + GT / 2, z0 + GT / 2), z0 + GT / 2), GT * 0.75 + 4);
    return im;
  }
  function updateGrass(pos) {
    const tx = Math.floor(pos.x / GT), tz = Math.floor(pos.z / GT), key = `${tx},${tz}`;
    if (key !== gCenter) {
      gCenter = key;
      const want = new Set();
      for (let dz = -GR; dz <= GR; dz++) for (let dx = -GR; dx <= GR; dx++) want.add(`${tx + dx},${tz + dz}`);
      for (const [k, im] of gTiles) if (!want.has(k)) { group.remove(im); im.dispose(); gTiles.delete(k); }
      gQueue.length = 0;
      for (const k of want) if (!gTiles.has(k)) gQueue.push(k.split(',').map(Number));
      gQueue.sort((a, b) => Math.hypot(a[0] - tx, a[1] - tz) - Math.hypot(b[0] - tx, b[1] - tz));
    }
    if (gQueue.length) { const [a, b] = gQueue.shift(); const im = grassTile(a, b); gTiles.set(`${a},${b}`, im); group.add(im); }
  }

  let dirty = false;
  function refill() {
    for (const [name, list] of Object.entries(sets)) {
      list.forEach((s, k) => {
        const use = (ch) => ch.scatter && (name === 'far' || ch.ring <= NEAR);
        let n = 0;
        for (const ch of chunks.values()) if (use(ch)) n += ch.scatter[name][k].length;
        if (!s.mesh || n > s.cap) {
          if (s.mesh) { group.remove(s.mesh); s.mesh.dispose(); }
          s.cap = Math.ceil((n + 64) * 1.4);
          s.mesh = new THREE.InstancedMesh(s.g, s.mat, s.cap);
          s.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          s.mesh.castShadow = s.shadow; s.mesh.receiveShadow = true; s.mesh.frustumCulled = false;
          if (name === 'shrub') s.mesh.layers.set(SMALL_LAYER);
          s.mesh.setColorAt(0, new THREE.Color());
          group.add(s.mesh);
        }
        let i = 0;
        for (const ch of chunks.values()) if (use(ch)) for (const [mm, c] of ch.scatter[name][k]) { s.mesh.setMatrixAt(i, mm); s.mesh.setColorAt(i, c); i++; }
        s.mesh.count = i;
        s.mesh.instanceMatrix.needsUpdate = true;
        if (s.mesh.instanceColor) s.mesh.instanceColor.needsUpdate = true;
      });
    }
    dirty = false;
  }

  // ---- horizon: coarse ring beyond the chunks ----
  const H_STEP = 25, H_HALF = 1600;
  let horizon = null, horizonAt = null;
  function buildHorizon(ccx, ccz) {
    const hole = (radius + 0.5) * CHUNK, ox = ccx * CHUNK, oz = ccz * CHUNK, M = (2 * H_HALF) / H_STEP + 1;
    const pos = new Float32Array(M * M * 3), col = new Float32Array(M * M * 3), rk = new Float32Array(M * M), c = new THREE.Color(), idx = [];
    for (let j = 0, k = 0; j < M; j++) for (let i = 0; i < M; i++, k++) {
      const x = ox - H_HALF + i * H_STEP, z = oz - H_HALF + j * H_STEP, h = f(x, z);
      const inside = Math.abs(x - ox) <= hole && Math.abs(z - oz) <= hole;
      pos.set([x, h - (inside ? 0.3 : 0), z], k * 3);
      const ny = 2 * H_STEP / Math.hypot(f(x - H_STEP, z) - f(x + H_STEP, z), 2 * H_STEP, f(x, z - H_STEP) - f(x, z + H_STEP));
      rk[k] = groundColor(c, x, z, h, ny, 0, 1, nn, LAND);
      col.set([c.r, c.g, c.b], k * 3);
    }
    for (let j = 0; j < M - 1; j++) for (let i = 0; i < M - 1; i++) {
      const xm = -H_HALF + (i + 0.5) * H_STEP, zm = -H_HALF + (j + 0.5) * H_STEP;
      if (Math.abs(xm) < hole && Math.abs(zm) < hole) continue;
      const a = j * M + i, b = a + 1, cc = a + M, d = cc + 1;
      idx.push(a, cc, b, b, cc, d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aRock', new THREE.BufferAttribute(rk, 1));
    g.setIndex(idx);
    g.computeVertexNormals();
    if (horizon) { group.remove(horizon); horizon.geometry.dispose(); }
    horizon = new THREE.Mesh(g, groundMat);
    horizon.receiveShadow = false;
    group.add(horizon);
    horizonAt = `${ccx},${ccz}`;
  }

  // ---- lakes: one water plane at the lake level, following the walker ----
  const lakeMat = new THREE.MeshStandardMaterial({ color: 0x0f1d22, roughness: 0.08, metalness: 0.0, transparent: true, opacity: 0.92 });
  const lake = new THREE.Mesh(new THREE.PlaneGeometry(2 * H_HALF, 2 * H_HALF).rotateX(-Math.PI / 2), lakeMat);
  lake.position.y = WATER;
  lake.receiveShadow = true;
  group.add(lake);

  function update(pos) {
    const ccx = Math.round(pos.x / CHUNK), ccz = Math.round(pos.z / CHUNK), key = `${ccx},${ccz}`;
    for (const fd of Object.values(fades)) fd.center.value.copy(pos);
    updateGrass(pos);
    lake.position.x = ccx * CHUNK; lake.position.z = ccz * CHUNK;
    if (key !== center) {
      center = key;
      const want = new Set();
      for (let dz = -radius; dz <= radius; dz++) for (let dx = -radius; dx <= radius; dx++) {
        const k = `${ccx + dx},${ccz + dz}`;
        want.add(k);
        if (!chunks.has(k)) chunks.set(k, { cx: ccx + dx, cz: ccz + dz, mesh: null, scatter: null, near: false });
      }
      for (const [k, ch] of chunks) if (!want.has(k)) { if (ch.mesh) { group.remove(ch.mesh); ch.mesh.geometry.dispose(); } chunks.delete(k); dirty = true; }
      queue.length = 0;
      for (const ch of chunks.values()) ch.ring = Math.max(Math.abs(ch.cx - ccx), Math.abs(ch.cz - ccz));
      dirty = true;
      for (const ch of chunks.values()) {
        const near = Math.max(Math.abs(ch.cx - ccx), Math.abs(ch.cz - ccz)) <= 1;
        if (!ch.mesh || ch.near !== near) queue.push(ch);
      }
      queue.sort((a, b) => Math.hypot(a.cx - ccx, a.cz - ccz) - Math.hypot(b.cx - ccx, b.cz - ccz));
    }
    // Build a little each frame: about 4 ms, nearest first, so a 60 fps output keeps its frame time.
    const t0 = performance.now();
    while (queue.length && performance.now() - t0 < 4) {
      const ch = queue.shift();
      const near = Math.max(Math.abs(ch.cx - ccx), Math.abs(ch.cz - ccz)) <= 1;
      if (!ch.mesh && !(ch.cx === 0 && ch.cz === 0)) {       // chunk 0,0 is the eroded core, already in the scene
        ch.mesh = new THREE.Mesh(chunkGeo(ch.cx, ch.cz), groundMat);
        ch.mesh.receiveShadow = ch.mesh.castShadow = true;
        group.add(ch.mesh);
      }
      if (!(ch.cx === 0 && ch.cz === 0)) { ch.scatter = scatter(ch.cx, ch.cz, near); ch.near = near; dirty = true; }
      else { ch.near = near; ch.mesh = ch.mesh || 'core'; }
    }
    if (dirty && (!queue.length || performance.now() - t0 < 6)) refill();
    if (!queue.length && horizonAt !== key) buildHorizon(ccx, ccz);
    return queue.length;
  }

  function dispose() {
    scene.remove(group);
    group.traverse(o => { if (o.geometry) o.geometry.dispose(); });
    tuftForms.forEach(g => g.dispose());
    [groundMat, treeMat, grassMat, rockMat, shrubMat, lakeMat, farMat].forEach(m => m.dispose());
  }
  // Obstacles near a point: trunks and large rocks from the chunks around it.
  function hit(x, z, rad) {
    const cx = Math.round(x / CHUNK), cz = Math.round(z / CHUNK);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const ch = chunks.get(`${cx + dx},${cz + dz}`);
      if (!ch || !ch.scatter) continue;
      for (const o of ch.scatter.obst) if (!o[3] && Math.hypot(x - o[0], z - o[1]) < o[2] + rad) return o;
    }
    return null;
  }
  // Height of rock tops above the terrain at a point: a dome over each boulder, so the rover can climb them.
  function bump(x, z) {
    const cx = Math.round(x / CHUNK), cz = Math.round(z / CHUNK);
    let b = 0;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const ch = chunks.get(`${cx + dx},${cz + dz}`);
      if (ch && ch.scatter) b = Math.max(b, domes(ch.scatter.obst, x, z));
    }
    return b;
  }
  // Inside a tree's crown at a point (for the chase camera, which pulls in rather than sit in the branches).
  function crown(x, z, y) {
    const cx = Math.round(x / CHUNK), cz = Math.round(z / CHUNK);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const ch = chunks.get(`${cx + dx},${cz + dz}`);
      if (ch && ch.scatter && inCrown(ch.scatter.obst, x, z, y)) return true;
    }
    return false;
  }
  return { update, dispose, height: f, group, hit, bump, crown, pending: () => queue.length };
}
