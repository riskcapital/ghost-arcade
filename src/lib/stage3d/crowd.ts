/**
 * An audience for scale: instanced silhouettes on the floor in front of the
 * stage, some with their hands up. Matte and dark, so they read against the
 * light rather than as figures; two draws for the whole crowd, no shadows.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

function rand(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let z = s; z = Math.imul(z ^ (z >>> 15), z | 1); z ^= z + Math.imul(z ^ (z >>> 7), z | 61); return ((z ^ (z >>> 14)) >>> 0) / 4294967296; };
}

function personGeometry(armsUp: boolean): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  // Torso and legs as one tapered capsule, shoulders, head.
  parts.push(new THREE.CapsuleGeometry(0.2, 0.95, 3, 8).translate(0, 0.72, 0));
  parts.push(new THREE.CapsuleGeometry(0.09, 0.28, 2, 6).rotateZ(Math.PI / 2).translate(0, 1.32, 0));
  parts.push(new THREE.SphereGeometry(0.115, 10, 8).translate(0, 1.62, 0));
  if (armsUp) {
    for (const side of [-1, 1]) {
      parts.push(new THREE.CapsuleGeometry(0.045, 0.62, 2, 5).rotateZ(side * -0.25).translate(side * 0.3, 1.78, 0));
    }
  }
  const merged = mergeGeometries(parts.map((g) => g.toNonIndexed()), false)!;
  for (const p of parts) p.dispose();
  return merged;
}

export class Crowd {
  readonly group = new THREE.Group();
  private meshes: THREE.InstancedMesh[] = [];

  /** Fill the floor from `frontZ` out toward the camera, `width` wide, at floor height `y`. */
  constructor(frontZ: number, width: number, y: number, maxZ = Infinity, seed = 7) {
    const r = rand(seed);
    const mat = new THREE.MeshStandardMaterial({ color: 0x0b0c0f, roughness: 0.92, metalness: 0.05 });
    const spots: { x: number; z: number }[] = [];
    const depth = Math.max(0, Math.min(26, width * 0.75, maxZ - frontZ - 2.6));
    const pitch = 0.78;
    for (let z = frontZ + 2.6; z < frontZ + 2.6 + depth; z += pitch) {
      // The crowd widens away from the barrier and thins at the back.
      const half = (width * 0.55) * (0.8 + 0.4 * ((z - frontZ) / depth));
      for (let x = -half; x < half; x += pitch) {
        if (r() < 0.12 + 0.35 * ((z - frontZ) / depth) ** 2) continue;
        spots.push({ x: x + (r() - 0.5) * pitch * 0.8, z: z + (r() - 0.5) * pitch * 0.8 });
      }
    }
    const up = spots.filter(() => r() < 0.2);
    const down = spots.filter((s) => !up.includes(s));
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pos = new THREE.Vector3();
    for (const [list, arms] of [[down, false], [up, true]] as const) {
      if (!list.length) continue;
      const inst = new THREE.InstancedMesh(personGeometry(arms), mat, list.length);
      list.forEach((s, i) => {
        const h = 0.92 + r() * 0.16;
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI + (r() - 0.5) * 0.9);
        m.compose(pos.set(s.x, y, s.z), q, sc.set(h, h, h));
        inst.setMatrixAt(i, m);
      });
      inst.instanceMatrix.needsUpdate = true;
      inst.castShadow = false;
      inst.receiveShadow = false;
      inst.raycast = () => {};
      this.group.add(inst);
      this.meshes.push(inst);
    }
  }

  dispose(): void {
    for (const m of this.meshes) { m.geometry.dispose(); }
    (this.meshes[0]?.material as THREE.Material | undefined)?.dispose();
  }
}
