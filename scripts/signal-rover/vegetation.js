// Vegetation: timberline conifers, low shrubs and grass tufts, all instanced.
//
// Trees are not one mesh stamped everywhere. The seed builds a set of tree forms (straight, leaning, wind-flagged with
// branches only on the leeward side, two-stemmed, dead snags), each from irregular tiers that are jittered per vertex.
// Every instance then gets its own height, width, turn and colour. Placement follows the terrain: groves in hollows
// and on gentle slopes, thinning with height, none on rock faces or in the water.
//
// Wind: a small sway in the vertex shader, scaled by height in the plant, with a phase from the instance's position.
import * as THREE from 'three';
import { rng, noise2, smooth } from './rng.js';

function merge(parts) {
  let count = 0, idx = 0;
  for (const p of parts) { count += p.attributes.position.count; idx += p.index ? p.index.count : p.attributes.position.count; }
  const pos = new Float32Array(count * 3), nrm = new Float32Array(count * 3), col = new Float32Array(count * 3), index = new Uint32Array(idx);
  let vo = 0, io = 0;
  for (const p of parts) {
    pos.set(p.attributes.position.array, vo * 3); nrm.set(p.attributes.normal.array, vo * 3); col.set(p.attributes.color.array, vo * 3);
    const ix = p.index ? p.index.array : [...Array(p.attributes.position.count).keys()];
    for (let i = 0; i < ix.length; i++) index[io + i] = ix[i] + vo;
    vo += p.attributes.position.count; io += ix.length;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  return g;
}

const paint = (g, fn) => {
  const p = g.attributes.position, c = new Float32Array(p.count * 3), t = new THREE.Color();
  for (let k = 0; k < p.count; k++) { fn(t, p.getX(k), p.getY(k), p.getZ(k)); c.set([t.r, t.g, t.b], k * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
};

// One conifer form, about 1 unit tall before instance scaling (scaled to metres by the instance).
// Grass and shrubs live on their own layer: the main camera sees them, the water's reflection pass does not (they are
// most of the triangles and too small to read in a reflection).
export const SMALL_LAYER = 1;

export function treeForm(r, kind, radial) {
  const parts = [];
  const lean = kind === 'lean' ? r.range(0.06, 0.14) : r.range(-0.02, 0.02);
  const bark = new THREE.Color(0x3b2e24), barkGrey = new THREE.Color(0x77726a);
  const trunk = new THREE.CylinderGeometry(0.012, 0.03, 1, 5, 4).translate(0, 0.5, 0);
  const tp = trunk.attributes.position;
  for (let k = 0; k < tp.count; k++) { const y = tp.getY(k); tp.setX(k, tp.getX(k) + lean * y * y); }
  trunk.computeVertexNormals();
  parts.push(paint(trunk, c => c.copy(kind === 'snag' ? barkGrey : bark)));
  if (kind === 'snag') {
    // Dead tree: a few bare branch stubs.
    for (let b = 0; b < 6; b++) {
      const y = r.range(0.35, 0.9), len = r.range(0.06, 0.16) * (1.1 - y), a = r() * 6.28;
      const br = new THREE.CylinderGeometry(0.003, 0.008, len, 3, 1).translate(0, len / 2, 0).rotateZ(-1.2 + r.range(-0.3, 0.3)).rotateY(a).translate(lean * y * y, y, 0);
      parts.push(paint(br, c => c.copy(barkGrey)));
    }
    return merge(parts);
  }
  // Crown: whorls of separate branch pads, not stacked cones. Each pad is a flattened, drooping spike pointing out
  // from the trunk; whorls lose pads at random, lengths shrink toward the top, and a flagged tree keeps only the
  // leeward pads. This gives the ragged, gappy silhouette of a timberline spruce or fir.
  const flagged = kind === 'flag', twin = kind === 'twin';
  const leeward = r() * 6.28, whorls = r.int(15, 21), hue = r.range(0.29, 0.34);
  const stems = twin ? [[-0.035, 0.94], [0.045, 0.8]] : [[0, 1]];
  const pad = new THREE.ConeGeometry(1, 1, radial > 6 ? 4 : 3, 1).translate(0, 0.5, 0).rotateZ(-Math.PI / 2);   // points along +x
  for (const [ox, top] of stems) {
    for (let w = 0; w < whorls; w++) {
      const f = w / (whorls - 1), y = 0.16 + f * (top - 0.2) + r.range(-0.015, 0.015);
      const len = (0.06 + 0.26 * Math.pow(1 - f, 1.15)) * r.range(0.8, 1.15);
      const pads = Math.max(4, Math.round(r.range(6, 9) * (1 - 0.35 * f)));
      const turn = r() * 6.28;
      for (let k = 0; k < pads; k++) {
        const a = turn + (k / pads) * 6.28 + r.range(-0.35, 0.35);
        if (r() < 0.16) continue;                                   // gaps in the crown
        let L = len * r.range(0.7, 1.2);
        if (flagged) L *= 0.2 + 0.95 * smooth(-0.3, 0.9, Math.cos(a - leeward));
        if (L < 0.025) continue;
        const g = pad.clone().scale(L, L * r.range(0.16, 0.26), L * r.range(0.24, 0.38));
        g.rotateZ(-r.range(0.15, 0.45) - f * 0.1);                   // droop
        g.rotateY(-a);
        g.translate(ox + lean * y * y, y, 0);
        const l = r.range(0.11, 0.2) * (0.9 + 0.3 * f);
        parts.push(paint(g, (c, x, yy) => c.setHSL(hue + r.range(-0.012, 0.012), 0.34, l * (0.8 + 0.5 * Math.min(1, Math.hypot(x - ox, 0) / (L + 1e-3))))));
      }
    }
    const tip = new THREE.ConeGeometry(0.03, 0.09, 4).translate(ox + lean * top * top, top - 0.01, 0);
    parts.push(paint(tip, c => c.setHSL(hue, 0.34, 0.16)));
  }
  return merge(parts);
}

export function shrubForm(r, n) {
  const g = new THREE.IcosahedronGeometry(1, 1);
  const p = g.attributes.position;
  for (let k = 0; k < p.count; k++) {
    const x = p.getX(k), y = p.getY(k), z = p.getZ(k), s = 1 + 0.35 * n(x * 2 + r() * 9, z * 2) + r.range(-0.1, 0.1);
    p.setXYZ(k, x * s, Math.max(-0.2, y) * 0.45 * s, z * s);
  }
  g.computeVertexNormals();
  const hue = r.range(0.2, 0.32);
  return paint(g, (c, x, y) => c.setHSL(hue, 0.35, 0.12 + 0.08 * (y + 0.2)));
}

// A tuft: 6 to 9 bent blades fanning from one point, coloured dark at the root and pale at the tip.
export function tuftForm(r, maxBlades = 9) {
  const pos = [], col = [], idx = [];
  const blades = r.int(Math.min(6, maxBlades), maxBlades);
  for (let b = 0; b < blades; b++) {
    const a = r() * 6.28, lean = r.range(0.15, 0.6), h = r.range(0.6, 1), w = r.range(0.035, 0.06), base = pos.length / 3;
    const dx = Math.cos(a), dz = Math.sin(a), px = -dz * w, pz = dx * w;
    for (let s = 0; s <= 3; s++) {
      const t = s / 3, bend = lean * t * t, y = h * t * (1 - 0.15 * t), ww = 1 - t;
      pos.push(dx * bend - px * ww, y, dz * bend - pz * ww, dx * bend + px * ww, y, dz * bend + pz * ww);
      const l = 0.6 + 0.65 * t;
      col.push(l, l, l, l, l, l);
      if (s < 3) { const i = base + s * 2; idx.push(i, i + 1, i + 2, i + 1, i + 3, i + 2); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // Grass is lit as if its normal points up, so thin blades do not flicker dark when seen edge-on.
  const nr = g.attributes.normal;
  for (let k = 0; k < nr.count; k++) nr.setXYZ(k, 0, 1, 0);
  return g;
}

export function windMaterial(base, wind, amp) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: base.side || THREE.FrontSide, ...base });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = wind.time; sh.uniforms.uWind = wind.strength;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uWind;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 ip = instanceMatrix[3].xyz;
          float ph = ip.x * 0.37 + ip.z * 0.23;
          float sway = sin(uTime * 1.3 + ph) * 0.6 + sin(uTime * 2.9 + ph * 1.7) * 0.4;
          transformed.x += sway * uWind * ${amp.toFixed(3)} * position.y * position.y;
          transformed.z += sway * uWind * ${(amp * 0.6).toFixed(3)} * position.y * position.y;
        #endif`);
  };
  if (base.side === THREE.DoubleSide) {
    // Grass blades: keep the up-facing normal on both faces. three flips normals on back faces, which would light
    // half the blades as if they faced the ground and turn them black.
    const prev = mat.onBeforeCompile;
    mat.onBeforeCompile = (sh) => { prev(sh); sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n  normal = normalize(vNormal);'); };
  }
  mat.customProgramCacheKey = () => 'wind' + amp + (base.side || 0);
  return mat;
}

export function buildVegetation(field, q, layout, preset, wind) {
  const r = rng(field.seed, 'plants'), n = noise2(field.seed, 'groves');
  const group = new THREE.Group();
  const m = new THREE.Matrix4(), qt = new THREE.Quaternion(), sc = new THREE.Vector3(), pos = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const inWater = (x, z, h) => h < field.tarn.level + 0.35 && Math.hypot(x - field.tarn.x, (z - field.tarn.z) * 1.25) < field.tarn.r * 1.6;
  const clear = (x, z, rad) => !layout.sight(x, z, rad * 2.2) && Math.hypot(x - layout.anchor.x, z - layout.anchor.z) > rad && Math.hypot(x - layout.view.x, z - layout.view.z) > rad + 2;

  // Trees.
  const kinds = ['straight', 'straight', 'lean', 'flag', 'flag', 'twin', 'straight', 'snag'];
  const forms = kinds.slice(0, q.treeForms).map(k => ({ g: treeForm(r, k, q.treeRadial), list: [], kind: k }));
  const treeMat = windMaterial({}, wind, 0.035);
  const target = Math.round(q.trees * preset.trees);
  let tries = 0, count = 0;
  while (count < target && tries++ < target * 60) {
    const x = r.range(-49, 49), z = r.range(-49, 49), h = field.sample(x, z), nrm = field.normal(x, z), slope = 1 - nrm.y;
    if (inWater(x, z, h) || !clear(x, z, 3.5)) continue;
    if (z > 16 && r() > 0.12) continue;                // keep the foreground shelf open
    // Grove mask: low-frequency noise, so trees gather; timberline thins with height and on steep ground.
    const grove = smooth(0.0, 0.45, n(x * 0.045, z * 0.045));
    const alt = 1 - smooth(preset.timberline - 6, preset.timberline + 4, h);
    const p = grove * alt * (1 - smooth(0.1, 0.24, slope)) * (0.5 + 0.5 * field.flowAt(x, z) + 0.3);
    if (r() > p) continue;
    // Near the timberline trees get shorter and more of them are wind-flagged or dead.
    const stress = smooth(preset.timberline - 14, preset.timberline, h);
    let f = r.pick(forms);
    if (stress > 0.5 && r() < 0.5) f = forms.find(o => o.kind === 'flag') || f;
    if (r() < 0.06 + stress * 0.08) f = forms.find(o => o.kind === 'snag') || f;
    const ht = r.range(3.5, 11) * (1 - 0.55 * stress) * (f.kind === 'snag' ? 0.8 : 1);
    sc.set(ht * r.range(0.8, 1.25), ht, ht * r.range(0.8, 1.25));
    qt.setFromAxisAngle(up, r() * 6.28);
    pos.set(x, h - 0.15, z);
    m.compose(pos, qt, sc);
    f.list.push([m.clone(), new THREE.Color().setHSL(0.3 + r.range(-0.03, 0.04), r.range(0.8, 1.1), r.range(0.82, 1.15))]);
    count++;
  }
  for (const f of forms) {
    if (!f.list.length) continue;
    const im = new THREE.InstancedMesh(f.g, treeMat, f.list.length);
    f.list.forEach(([mm, c], i) => { im.setMatrixAt(i, mm); im.setColorAt(i, c); });
    im.castShadow = true; im.receiveShadow = true;
    im.userData.obstacle = 'tree';
    group.add(im);
  }

  // Shrubs: juniper mats and low heath, on gentle ground above and among the trees.
  const shrubForms = [0, 1, 2, 3].map(() => ({ g: shrubForm(r, n), list: [] }));
  const shrubMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
  for (let i = 0, t = 0; i < q.shrubs * preset.shrubs && t < q.shrubs * 30; t++) {
    const x = r.range(-49, 49), z = r.range(-49, 49), h = field.sample(x, z), slope = 1 - field.normal(x, z).y;
    if (inWater(x, z, h) || !clear(x, z, 1.5) || slope > 0.25 || r() > 0.55) continue;
    const s = r.range(0.25, 0.9);
    sc.set(s * r.range(0.9, 1.6), s * r.range(0.6, 1.1), s * r.range(0.9, 1.6));
    qt.setFromAxisAngle(up, r() * 6.28);
    pos.set(x, h - 0.05, z);
    m.compose(pos, qt, sc);
    r.pick(shrubForms).list.push([m.clone(), new THREE.Color().setHSL(0.1, 0.2, r.range(0.75, 1.2))]);
    i++;
  }
  for (const f of shrubForms) {
    if (!f.list.length) continue;
    const im = new THREE.InstancedMesh(f.g, shrubMat, f.list.length);
    f.list.forEach(([mm, c], i) => { im.setMatrixAt(i, mm); im.setColorAt(i, c); });
    im.castShadow = q.shadowSize > 1024; im.receiveShadow = true;
    im.layers.set(SMALL_LAYER);
    group.add(im);
  }

  // Grass: thousands of tufts on meadow ground, denser in damp hollows, sparse on the shelf near the camera so the
  // anchor stays legible. Tint per instance between preset green and preset straw.
  const tufts = [0, 1, 2].map(() => tuftForm(r));
  const grassMat = windMaterial({ side: THREE.DoubleSide }, wind, 0.18);
  const lists = tufts.map(() => []);
  const green = new THREE.Color(preset.grass), straw = new THREE.Color(preset.grassDry), c = new THREE.Color();
  for (let i = 0, t = 0; i < q.grass * preset.grassAmt && t < q.grass * 12; t++) {
    const x = r.range(-49.5, 49.5), z = r.range(-49.5, 49.5), h = field.sample(x, z), slope = 1 - field.normal(x, z).y;
    if (inWater(x, z, h) || slope > preset.rockSlope - 0.08) continue;
    const meadow = (1 - smooth(0.12, preset.rockSlope - 0.08, slope)) * (0.45 + 0.55 * smooth(-0.3, 0.4, n(x * 0.11 + 5, z * 0.11)));
    if (r() > meadow * (0.6 + field.flowAt(x, z) * 0.6)) continue;
    const s = r.range(0.22, 0.55) * (1 + field.flowAt(x, z) * 0.6);
    sc.set(s * r.range(0.8, 1.3), s, s * r.range(0.8, 1.3));
    qt.setFromAxisAngle(up, r() * 6.28);
    pos.set(x, h - 0.03, z);
    m.compose(pos, qt, sc);
    c.copy(green).lerp(straw, Math.min(1, Math.max(0, r() * 0.7 + preset.dryness + h * 0.01))).multiplyScalar(r.range(0.8, 1.15));
    lists[i % 3].push([m.clone(), c.clone()]);
    i++;
  }
  tufts.forEach((g, k) => {
    if (!lists[k].length) return;
    const im = new THREE.InstancedMesh(g, grassMat, lists[k].length);
    lists[k].forEach(([mm, cc], i) => { im.setMatrixAt(i, mm); im.setColorAt(i, cc); });
    im.receiveShadow = true;
    im.layers.set(SMALL_LAYER);
    group.add(im);
  });
  return { group, counts: { trees: count } };
}
