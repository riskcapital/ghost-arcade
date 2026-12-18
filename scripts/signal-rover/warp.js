// Beat warp: the land heaves in rings that roll outward from the rover on each beat, and swells gently with the bass.
//
// Everything happens in the vertex shader, so the terrain, the lake, the plants and the rocks move together and the
// height function the rover drives on never changes. Each beat starts a ring at the rover's position; up to RINGS rings
// travel at once. A ring is a soft crest with a shallow trough behind it, it grows taller with distance so the far
// slopes visibly roll, and it fades out over a few seconds. The rover's own patch of ground stays still, so the rover
// never sinks into a wave. Plants and rocks move with the ground under their base, so they ride the wave whole.
// The crest also carries a faint glow in the beam's colour.
import * as THREE from 'three';

export const RINGS = 8;    // enough for one ring every 0.4 s (MIN_GAP) to live out its LIFE
export const MIN_GAP = 0.4;
const SPEED = 42;          // metres per second the ring travels
const LIFE = 2.8;          // seconds a ring lasts

export const WARP_GLSL = /* glsl */`
uniform vec4 uGaRing[${RINGS}];   // x, z: centre; z: start time; w: height (0 = unused)
uniform float uGaTime;
uniform vec3 uGaHome;             // the rover: its ground stays still
uniform vec2 uGaSwell;            // x: bass swell height, y: swell phase
uniform vec3 uGaCrest;            // crest glow colour, already scaled by its strength
varying float vGaCrest;
// Height of the warp at a point, its slope (for lighting) and how much crest is there (for the glow).
vec3 gaWarp(vec2 p, out float crest) {
  float h = 0.0; vec2 g = vec2(0.0); crest = 0.0;
  float dh = distance(p, uGaHome.xz);
  float still = smoothstep(4.0, 14.0, dh);
  for (int i = 0; i < ${RINGS}; i++) {
    vec4 r = uGaRing[i];
    if (r.w <= 0.0) continue;
    float age = uGaTime - r.z;
    if (age < 0.0 || age > ${LIFE.toFixed(1)}) continue;
    vec2 d = p - r.xy;
    float dist = max(length(d), 0.001);
    float u = (dist - age * ${SPEED.toFixed(1)}) / 7.0;
    // Soft crest with a shallow trough behind it; taller with distance, fading with age.
    float env = r.w * smoothstep(0.0, 0.25, age) * (1.0 - smoothstep(${(LIFE * 0.45).toFixed(2)}, ${LIFE.toFixed(1)}, age)) * (1.0 + smoothstep(12.0, 140.0, dist));
    float e = exp(-u * u);
    float shape = (1.0 - 0.55 * u * u) * e;
    h += env * shape;
    // d(shape)/du = e * (-2u - 1.1u + 1.1u^3)
    g += env * e * (-3.1 * u + 1.1 * u * u * u) / 7.0 * (d / dist);
    crest += env * e * step(0.0, u + 0.6);
  }
  // Bass swell: long slow rolls across the land.
  float sw = sin(p.x * 0.045 + uGaSwell.y) * sin(p.y * 0.038 - uGaSwell.y * 0.7);
  h += uGaSwell.x * sw * (0.5 + smoothstep(20.0, 160.0, dh));
  h *= still; g *= still; crest *= still;
  return vec3(h, g);
}
`;

const PROJECT = /* glsl */`
vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  mvPosition = instanceMatrix * mvPosition;
#endif
{
  vec4 gaW = modelMatrix * mvPosition;
  float gaCrest;
  #ifdef USE_INSTANCING
    // Plants and rocks ride the ground under their base, whole.
    vec3 gaBase = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz;
    vec3 gaH = gaWarp(gaBase.xz, gaCrest);
  #else
    vec3 gaH = gaWarp(gaW.xz, gaCrest);
  #endif
  gaW.y += gaH.x;
  vGaCrest = gaCrest;
  mvPosition = viewMatrix * gaW;
}
gl_Position = projectionMatrix * mvPosition;
`;

// Bend the normal of plain (not instanced) ground meshes with the wave's slope, so the light shows the roll.
const NORMAL = /* glsl */`
vec3 objectNormal = vec3( normal );
#ifndef USE_INSTANCING
{
  float gaC;
  vec3 gaN = gaWarp((modelMatrix * vec4(position, 1.0)).xz, gaC);
  objectNormal = normalize(objectNormal - vec3(gaN.y, 0.0, gaN.z) * 0.9);
}
#endif
`;

export function createWarp() {
  const u = {
    uGaRing: { value: Array.from({ length: RINGS }, () => new THREE.Vector4(0, 0, -100, 0)) },
    uGaTime: { value: 0 },
    uGaHome: { value: new THREE.Vector3() },
    uGaSwell: { value: new THREE.Vector2() },
    uGaCrest: { value: new THREE.Color(0, 0, 0) },
  };
  let next = 0;
  const seen = new WeakSet();

  // Add the warp to one material: chained after its own onBeforeCompile, so wind, fades and surface detail stay.
  function apply(mat) {
    if (!mat || seen.has(mat) || mat.isShaderMaterial || mat.userData.noWarp) return;
    seen.add(mat);
    const prev = mat.onBeforeCompile, key = mat.customProgramCacheKey;
    mat.onBeforeCompile = (sh, r) => {
      if (prev) prev.call(mat, sh, r);
      Object.assign(sh.uniforms, u);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>\n${WARP_GLSL}`)
        .replace('#include <beginnormal_vertex>', NORMAL)
        .replace('#include <project_vertex>', PROJECT);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 uGaCrest;\nvarying float vGaCrest;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uGaCrest * clamp(vGaCrest, 0.0, 1.0);');
    };
    mat.customProgramCacheKey = () => (key ? key.call(mat) : '') + '|gawarp';
    mat.needsUpdate = true;
  }

  // Walk the scene for materials that do not have the warp yet (new chunks reuse shared materials, so this is cheap).
  function sweep(root, skip) {
    root.traverse((o) => {
      if (skip && skip(o)) return;
      if (!o.isMesh) return;
      if (Array.isArray(o.material)) o.material.forEach(apply); else apply(o.material);
    });
  }

  // A new ring at a point, `height` metres tall at its crest. Rings closer together than MIN_GAP are skipped, so a
  // fast beat does not pile the waves up.
  let lastAt = -100;
  function pulse(x, z, height) {
    if (u.uGaTime.value - lastAt < MIN_GAP) return;
    lastAt = u.uGaTime.value;
    const r = u.uGaRing.value[next];
    r.set(x, z, u.uGaTime.value, height);
    next = (next + 1) % RINGS;
  }

  // The same height function on the CPU, without the crest: for checks.
  function heightAt(x, z) {
    const t = u.uGaTime.value, home = u.uGaHome.value;
    const dh = Math.hypot(x - home.x, z - home.z);
    const ss = (a, b, v) => { const k = Math.min(1, Math.max(0, (v - a) / (b - a))); return k * k * (3 - 2 * k); };
    let h = 0;
    for (const r of u.uGaRing.value) {
      if (r.w <= 0) continue;
      const age = t - r.z;
      if (age < 0 || age > LIFE) continue;
      const dist = Math.max(Math.hypot(x - r.x, z - r.y), 0.001), uu = (dist - age * SPEED) / 7;
      const env = r.w * ss(0, 0.25, age) * (1 - ss(LIFE * 0.45, LIFE, age)) * (1 + ss(12, 140, dist));
      h += env * (1 - 0.55 * uu * uu) * Math.exp(-uu * uu);
    }
    const sw = Math.sin(x * 0.045 + u.uGaSwell.value.y) * Math.sin(z * 0.038 - u.uGaSwell.value.y * 0.7);
    h += u.uGaSwell.value.x * sw * (0.5 + ss(20, 160, dh));
    return h * ss(4, 14, dh);
  }

  return { u, apply, sweep, pulse, heightAt };
}
