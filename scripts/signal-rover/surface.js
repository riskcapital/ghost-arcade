// Surface detail for ground and rock, added to three's MeshStandardMaterial through onBeforeCompile so it keeps the
// standard lighting, shadows and fog. No textures: albedo breakup, strata and a bump normal come from 3D value noise
// on the world position. World-space noise has no UVs and no repeat period, so nothing tiles.
import * as THREE from 'three';

const NOISE = /* glsl */`
varying vec3 vWPos;
float h31(vec3 p){ p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float vn(vec3 p){
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm3(vec3 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++){ s += a * vn(p); p = p * 2.07 + 1.7; a *= 0.5; } return s; }
`;

// opts: { rockAttr: name of a 0..1 rock-mask attribute, or null for always-rock; scale; bump; wet uniform }
export function surfaceMaterial(opts = {}) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, ...(opts.params || {}) });
  const uniforms = { uWet: opts.wet || { value: 0 }, uDetail: opts.detail || { value: 1 } };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    const rockIn = opts.rockAttr ? `attribute float ${opts.rockAttr};\nvarying float vRock;` : 'varying float vRock;';
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${rockIn}\nvarying vec3 vWPos;`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        vec4 wp4 = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wp4 = instanceMatrix * wp4;
        #endif
        vWPos = (modelMatrix * wp4).xyz;
        vRock = ${opts.rockAttr ? opts.rockAttr : '1.0'};`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${NOISE}\nvarying float vRock;\nuniform float uWet;\nuniform float uDetail;\nfloat gDetail; float gNear;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float s = ${(opts.scale || 1).toFixed(2)};
        // Fade fine noise as a pixel covers more ground, so distant slopes do not sparkle.
        float fw = length(fwidth(vWPos));
        float nearF = 1.0 - smoothstep(0.04, 0.25, fw * s);
        float big = fbm3(vWPos * 0.45 * s);
        float fine = fbm3(vWPos * 3.1 * s + 4.0);
        // Strata: tilted bands that wander with the large noise, only on rock.
        float strata = smoothstep(0.35, 0.5, abs(fract(vWPos.y * 0.55 + vWPos.x * 0.08 + big * 2.2) - 0.5));
        float lichen = smoothstep(0.64, 0.76, fbm3(vWPos * 0.9 * s + 9.0)) * vRock * nearF;
        diffuseColor.rgb *= mix(1.0, 0.86 + 0.26 * big + 0.1 * mix(0.5, fine, nearF), uDetail);
        diffuseColor.rgb *= mix(1.0, 0.86 + 0.14 * strata, vRock * uDetail);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.6, 0.38) * (0.7 + 0.4 * fine), lichen * 0.35 * uDetail);
        gDetail = big * 0.6 + fine * 0.4;
        gNear = nearF;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        // Wet presets: rock gets glossier in hollows where water would sit.
        roughnessFactor = mix(roughnessFactor, 0.42 + 0.3 * gDetail, uWet * vRock);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          // Bump from the same noise (three's derivative bump formula), stronger on rock than on turf.
          // Low frequency only: a derivative bump on fine noise breaks into 2x2-pixel blocks.
          float bh = fbm3(vWPos * 1.6 * ${(opts.scale || 1).toFixed(2)}) * (0.25 + 0.75 * vRock) * uDetail * (0.3 + 0.7 * gNear);
          vec3 sp = -vViewPosition, sx = dFdx(sp), sy = dFdy(sp);
          float dbx = dFdx(bh) * ${(opts.bump || 1.4).toFixed(2)}, dby = dFdy(bh) * ${(opts.bump || 1.4).toFixed(2)};
          vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
          float det = dot(sx, r1);
          vec3 gr = sign(det) * (dbx * r1 + dby * r2);
          normal = normalize(abs(det) * normal - gr);
        }`);
  };
  mat.customProgramCacheKey = () => 'surface-' + (opts.rockAttr || 'rock') + (opts.scale || 1) + (opts.bump || 1.4);
  mat.userData.uniforms = uniforms;
  return mat;
}
