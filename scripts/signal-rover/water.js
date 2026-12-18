// The tarn. A flat disc at the water level; the terrain cuts its real shoreline through the depth test.
// High quality renders a planar reflection (the scene mirrored in the water plane, at a third of the resolution,
// without grass and shrubs, with an oblique near plane so nothing under the water leaks into it). Lite skips that pass
// and reflects only the sky colour. The surface rides the beat warp with the land around it.
// Ripples are two drifting noise fields that bend the reflection lookup and the specular highlight.
import * as THREE from 'three';
import { WARP_GLSL } from './warp.js';

const WATER_VS = /* glsl */`
uniform mat4 uTexMatrix;
${WARP_GLSL}
varying vec4 vRefl; varying vec3 vW; varying float vDepth;
attribute float aDepth;
#include <fog_pars_vertex>
void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vRefl = uTexMatrix * wp;
  // The water rides the beat warp with the land around it.
  float crest;
  wp.y += gaWarp(wp.xz, crest).x;
  vGaCrest = crest;
  vW = wp.xyz; vDepth = aDepth;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const WATER_FS = /* glsl */`
uniform sampler2D uRefl; uniform float uHasRefl, uTime, uRipple;
uniform vec3 uSky, uDeep, uShallow, uSun, uSunColor;
varying vec4 vRefl; varying vec3 vW; varying float vDepth;
#include <fog_pars_fragment>
float h(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
void main(){
  vec2 p = vW.xz;
  float t = uTime;
  // Ripple normal from finite differences of two noise layers moving in different directions.
  float e = 0.08;
  float a = n(p * 1.7 + vec2(t * 0.25, t * 0.11)) + 0.5 * n(p * 4.3 - vec2(t * 0.18, -t * 0.3));
  float ax = n((p + vec2(e,0)) * 1.7 + vec2(t * 0.25, t * 0.11)) + 0.5 * n((p + vec2(e,0)) * 4.3 - vec2(t * 0.18, -t * 0.3));
  float az = n((p + vec2(0,e)) * 1.7 + vec2(t * 0.25, t * 0.11)) + 0.5 * n((p + vec2(0,e)) * 4.3 - vec2(t * 0.18, -t * 0.3));
  // Ripples fade as one pixel covers more water, so grazing views do not alias into stripes.
  float rf = 1.0 - smoothstep(0.03, 0.3, length(fwidth(vW.xz)));
  a = mix(0.75, a, rf);
  vec3 nrm = normalize(vec3((a - ax) * uRipple * rf, 1.0, (a - az) * uRipple * rf));
  vec3 v = normalize(cameraPosition - vW);
  float fres = 0.02 + 0.98 * pow(1.0 - max(dot(v, nrm), 0.0), 5.0);
  // Lite: no reflection pass, so reflect a darkened sky that varies with the ripples instead of a flat slab.
  // Low reflected rays would hit the surrounding mountains, so they get a dark land tone; high rays get the sky.
  vec3 rr = reflect(-v, nrm);
  vec3 refl = mix(uDeep * 1.1 + uSky * 0.05, uSky * 0.7, smoothstep(0.02, 0.4, rr.y)) * (0.85 + 0.3 * a);
  if (uHasRefl > 0.5) {
    vec4 rc = vRefl; rc.xy += nrm.xz * 0.6;
    refl = texture2DProj(uRefl, rc).rgb;
  }
  vec3 body = mix(uShallow, uDeep, smoothstep(0.0, 1.4, vDepth));
  vec3 col = mix(body, refl, clamp(fres + 0.25, 0.0, 1.0));
  vec3 hlf = normalize(uSun + v);
  col += uSunColor * pow(max(dot(nrm, hlf), 0.0), 240.0) * 2.5 * smoothstep(0.1, 0.5, vDepth);
  // Soft shoreline: the last few centimetres of depth fade out over the ground.
  gl_FragColor = vec4(col, smoothstep(0.0, 0.18, vDepth));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

export function buildWater(field, q, renderer, warp) {
  const t = field.tarn;
  const g = new THREE.CircleGeometry(t.r * 1.9, 72);
  g.rotateX(-Math.PI / 2);
  g.scale(1, 1, 0.8);
  const depth = new Float32Array(g.attributes.position.count);
  g.setAttribute('aDepth', new THREE.BufferAttribute(depth, 1));
  const rt = q.reflection ? new THREE.WebGLRenderTarget(512, 512, { type: THREE.HalfFloatType }) : null;
  const u = {
    uRefl: { value: rt ? rt.texture : null }, uHasRefl: { value: rt ? 1 : 0 }, uTime: { value: 0 }, uRipple: { value: 0.5 },
    uTexMatrix: { value: new THREE.Matrix4() }, uSky: { value: new THREE.Color() },
    uDeep: { value: new THREE.Color(0x0d1a1c) }, uShallow: { value: new THREE.Color(0x3a4a40) },
    uSun: { value: new THREE.Vector3(0, 1, 0) }, uSunColor: { value: new THREE.Color() },
  };
  const mat = new THREE.ShaderMaterial({ uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {}]), vertexShader: WATER_VS, fragmentShader: WATER_FS, transparent: true, fog: true });
  Object.assign(mat.uniforms, u, warp.u);
  const mesh = new THREE.Mesh(g, mat);
  mesh.position.set(t.x, 0, t.z);
  mesh.renderOrder = 1;

  const setLevel = (extra) => {
    t.level = t.floor + extra;
    mesh.position.y = t.level;
    const p = g.attributes.position;
    for (let k = 0; k < p.count; k++) depth[k] = Math.max(0, t.level - field.sample(t.x + p.getX(k), t.z + p.getZ(k)));
    g.attributes.aDepth.needsUpdate = true;
  };

  // Planar reflection, the same maths as three's Reflector example, written out here so the page loads no add-ons.
  const mirrorCam = new THREE.PerspectiveCamera();
  mirrorCam.layers.set(0);                          // land, rocks and trees; not grass and shrubs
  const plane = new THREE.Plane(), normal = new THREE.Vector3(), wp = new THREE.Vector3(), cp = new THREE.Vector3();
  const rot = new THREE.Matrix4(), look = new THREE.Vector3(), target = new THREE.Vector3(), view = new THREE.Vector3();
  const clip = new THREE.Vector4(), qv = new THREE.Vector4();
  const bias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
  const reflect = (scene, camera, w, h) => {
    if (!rt || !mesh.visible) return;
    const W = Math.max(256, Math.round(w / 3)), Hh = Math.max(256, Math.round(h / 3));
    if (rt.width !== W || rt.height !== Hh) rt.setSize(W, Hh);
    wp.setFromMatrixPosition(mesh.matrixWorld); normal.set(0, 1, 0);
    cp.setFromMatrixPosition(camera.matrixWorld);
    view.subVectors(wp, cp);
    if (view.dot(normal) > 0) return;                   // camera below the water: no reflection
    view.reflect(normal).negate().add(wp);
    rot.extractRotation(camera.matrixWorld);
    look.set(0, 0, -1).applyMatrix4(rot).add(cp);
    target.subVectors(wp, look).reflect(normal).negate().add(wp);
    mirrorCam.position.copy(view);
    mirrorCam.up.set(0, 1, 0).applyMatrix4(rot).reflect(normal);
    mirrorCam.lookAt(target);
    mirrorCam.far = camera.far;
    mirrorCam.updateMatrixWorld();
    mirrorCam.projectionMatrix.copy(camera.projectionMatrix);
    u.uTexMatrix.value.copy(bias).multiply(mirrorCam.projectionMatrix).multiply(mirrorCam.matrixWorldInverse);
    // Oblique near plane = the water plane, so the reflection clips at the surface.
    plane.setFromNormalAndCoplanarPoint(normal, wp).applyMatrix4(mirrorCam.matrixWorldInverse);
    clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const pm = mirrorCam.projectionMatrix, e = pm.elements;
    qv.x = (Math.sign(clip.x) + e[8]) / e[0]; qv.y = (Math.sign(clip.y) + e[9]) / e[5]; qv.z = -1; qv.w = (1 + e[10]) / e[14];
    clip.multiplyScalar(2 / clip.dot(qv));
    e[2] = clip.x; e[6] = clip.y; e[10] = clip.z + 1; e[14] = clip.w;
    mesh.visible = false;
    const prev = renderer.getRenderTarget(), prevShadow = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, mirrorCam);
    renderer.setRenderTarget(prev); renderer.shadowMap.autoUpdate = prevShadow;
    mesh.visible = true;
  };
  return { mesh, u, setLevel, reflect, dispose: () => { rt && rt.dispose(); g.dispose(); mat.dispose(); } };
}
