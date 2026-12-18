// Rocks: a family of seeded boulder shapes, each instanced with its own rotation, non-uniform scale and tint, plus
// the scene's anchor: a weathered standing stone with a small cairn beside it.
//
// Each shape starts as a subdivided icosahedron, is cut by 3 to 6 random planes (points past a plane are pushed back
// onto it), then displaced with 3D noise. The cuts give the flat fracture faces that make stone read as stone; noise
// alone gives potatoes. Every instance is turned on all three axes and stretched differently, so even two instances
// of one shape do not show the same silhouette.
import * as THREE from 'three';
import { rng, noise3, smooth } from './rng.js';
import { surfaceMaterial } from './surface.js';

export function rockShape(r, n, detail, kind = 'boulder') {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.attributes.position, v = new THREE.Vector3();
  const planes = [];
  const cuts = r.int(3, 6);
  for (let c = 0; c < cuts; c++) {
    const nrm = new THREE.Vector3(r.gauss(), r.gauss() * 0.6, r.gauss()).normalize();
    planes.push([nrm, r.range(0.55, 0.85)]);
  }
  planes.push([new THREE.Vector3(0, -1, 0), r.range(0.35, 0.6)]);     // flat-ish base so it sits on the ground
  const ox = r() * 50, oy = r() * 50, oz = r() * 50;
  for (let k = 0; k < p.count; k++) {
    v.fromBufferAttribute(p, k);
    if (kind === 'slab') v.y *= 0.45;
    for (const [nrm, d] of planes) { const t = v.dot(nrm) - d; if (t > 0) v.addScaledVector(nrm, -t); }
    const d1 = n(v.x * 1.6 + ox, v.y * 1.6 + oy, v.z * 1.6 + oz), d2 = n(v.x * 4.5 + oz, v.y * 4.5 + ox, v.z * 4.5 + oy);
    v.multiplyScalar(1 + 0.12 * d1 + 0.04 * d2);
    p.setXYZ(k, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

// Vertex colour on a rock: darker underside and crevices, a lighter weathered top.
export function shadeRock(g, base, r) {
  const p = g.attributes.position, nrm = g.attributes.normal, col = new Float32Array(p.count * 3), c = new THREE.Color();
  const warm = new THREE.Color(0x7d6a55), dark = new THREE.Color(0x2e2c29);
  for (let k = 0; k < p.count; k++) {
    const up = nrm.getY(k);
    c.copy(base).lerp(warm, smooth(0.2, 0.9, Math.sin(p.getX(k) * 3.1 + p.getZ(k) * 2.3) * 0.5 + 0.5) * 0.35 * r)
      .lerp(dark, smooth(0.1, -0.8, up) * 0.6).multiplyScalar(0.92 + 0.12 * smooth(0.2, 1, up));
    col.set([c.r, c.g, c.b], k * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
}

export function buildRocks(field, q, layout, wet) {
  const r = rng(field.seed, 'rocks'), n = noise3(field.seed, 'rockshape');
  const group = new THREE.Group();
  const mat = surfaceMaterial({ wet, scale: 0.8, bump: 0.9, params: { roughness: 0.88 } });
  const shapes = [];
  for (let s = 0; s < q.rockShapes; s++) {
    const g = rockShape(r, n, q.rockDetail, s % 4 === 3 ? 'slab' : 'boulder');
    shadeRock(g, new THREE.Color().setHSL(0.09 + r.range(-0.03, 0.02), r.range(0.05, 0.13), r.range(0.24, 0.33)), r());
    shapes.push({ g, list: [] });
  }

  // Placement: rejection sampling on the field. Boulders favour steep ground and the foot of slopes (scree);
  // a few big erratics sit on the flats. Keep clear of the water and of the anchor.
  const m = new THREE.Matrix4(), qt = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3(), pos = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  let placed = 0, tries = 0;
  while (placed < q.rocks && tries++ < q.rocks * 40) {
    const x = r.range(-49, 49), z = r.range(-49, 49);
    const h = field.sample(x, z), nrm = field.normal(x, z), slope = 1 - nrm.y;
    if (h < field.tarn.level + 0.15 && Math.hypot(x - field.tarn.x, z - field.tarn.z) < field.tarn.r * 1.3) continue;
    if (Math.hypot(x - layout.anchor.x, z - layout.anchor.z) < 3.2) continue;
    if (Math.hypot(x - layout.view.x, z - layout.view.z) < 4) continue;
    const big = r() < 0.5;
    if (big && layout.sight(x, z, 5)) continue;
    const want = 0.12 + smooth(0.1, 0.35, slope) * 0.8 + field.flowAt(x, z) * 0.2;
    if (r() > want) continue;
    // Size: mostly small, a long tail of large ones (power law), larger on the flats.
    const size = 0.25 + Math.pow(r(), 3.2) * (slope < 0.2 ? 3.2 : 1.8);
    sc.set(size * r.range(0.7, 1.4), size * r.range(0.5, 1.0), size * r.range(0.7, 1.4));
    e.set(r.range(-0.4, 0.4), r() * Math.PI * 2, r.range(-0.4, 0.4));
    qt.setFromEuler(e);
    // Lean partly into the slope so rocks bed in instead of balancing on a point.
    qt.premultiply(new THREE.Quaternion().setFromUnitVectors(up, nrm.clone().lerp(up, 0.45).normalize()));
    pos.set(x, h - sc.y * r.range(0.25, 0.45), z);
    m.compose(pos, qt, sc);
    const tint = new THREE.Color().setHSL(0.08, 0.05, r.range(0.85, 1.12));
    r.pick(shapes).list.push([m.clone(), tint]);
    placed++;
  }
  for (const { g, list } of shapes) {
    if (!list.length) continue;
    const im = new THREE.InstancedMesh(g, mat, list.length);
    list.forEach(([mm, c], i) => { im.setMatrixAt(i, mm); im.setColorAt(i, c); });
    im.castShadow = im.receiveShadow = true;
    im.userData.obstacle = 'rock';
    group.add(im);
  }

  // The anchor: a standing stone about 3.4 m tall, tapered, leaning a few degrees, weathered by noise.
  const ar = rng(field.seed, 'anchor');
  const sg = new THREE.BoxGeometry(1.15, 3.6, 0.62, 10, 30, 6);
  const sp = sg.attributes.position, v = new THREE.Vector3();
  for (let k = 0; k < sp.count; k++) {
    v.fromBufferAttribute(sp, k);
    const t = (v.y + 1.8) / 3.6;
    const taper = 1 - 0.32 * t;
    v.x *= taper * (1 + 0.08 * Math.sin(t * 5 + 1)); v.z *= taper * 0.95;
    // Rounded shoulders and an uneven top.
    if (t > 0.85) { v.y -= Math.pow((t - 0.85) / 0.15, 2) * (0.25 + 0.35 * Math.abs(v.x)); v.x *= 1 - (t - 0.85) * 1.2; }
    const d = n(v.x * 2.2 + 31, v.y * 2.2, v.z * 2.2) * 0.07 + n(v.x * 6 + 7, v.y * 6, v.z * 6) * 0.025;
    v.x += d * Math.sign(v.x) * 1.2; v.z += d * Math.sign(v.z);
    v.x += 0.12 * t * t;                                            // lean
    sp.setXYZ(k, v.x, v.y + 1.8, v.z);
  }
  sg.computeVertexNormals();
  shadeRock(sg, new THREE.Color(0x56534d), 0.8);
  const stone = new THREE.Mesh(sg, mat);
  const a = layout.anchor;
  stone.position.set(a.x, field.sample(a.x, a.z) - 0.35, a.z);
  stone.rotation.y = a.face;
  stone.castShadow = stone.receiveShadow = true;
  stone.userData.obstacle = 'stone';
  group.add(stone);

  // Cairn: stacked flat stones, each from the boulder family, getting smaller toward the top.
  const cairn = new THREE.Group();
  let y = 0;
  const cx = a.x + Math.cos(a.face) * 2.4 + 1.1, cz = a.z - Math.sin(a.face) * 2.4 + 0.6;
  for (let i = 0; i < 6; i++) {
    const s = 0.42 - i * 0.055, mesh = new THREE.Mesh(shapes[(i * 3 + 1) % shapes.length].g, mat);
    mesh.scale.set(s * ar.range(1, 1.3), s * 0.55, s * ar.range(1, 1.3));
    mesh.rotation.set(ar.range(-0.08, 0.08), ar() * 6.28, ar.range(-0.08, 0.08));
    y += s * 0.5;
    mesh.position.set(ar.range(-0.05, 0.05), y, ar.range(-0.05, 0.05));
    y += s * 0.42;
    mesh.castShadow = mesh.receiveShadow = true;
    cairn.add(mesh);
  }
  cairn.position.set(cx, field.sample(cx, cz) - 0.08, cz);
  group.add(cairn);
  return { group, stone, mat };
}
