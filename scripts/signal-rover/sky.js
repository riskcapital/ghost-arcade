// Sky and light rig. The sky is a shader on an inverted sphere that follows the camera: a zenith-to-horizon gradient,
// a glow around the sun, a sun or moon disc, hashed stars and a layer of fbm clouds lit from the sun's side.
// The rig: one directional key (sun or moon) with soft shadows, a hemisphere fill so shadow sides keep colour instead
// of going black, and for Night on Stone a low lamp on the ground raking across the standing stone.
import * as THREE from 'three';

const SKY_VS = /* glsl */`
varying vec3 vDir;
void main(){
  vDir = normalize((modelMatrix * vec4(position, 1.0)).xyz - cameraPosition);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;                    // pinned to the far plane
}`;
const SKY_FS = /* glsl */`
uniform vec3 uZenith, uHorizon, uGlow, uSun, uSunColor, uCloudColor, uCloudShade;
uniform float uGlowPower, uCloud, uStars, uMoon, uTime, uSeed;
varying vec3 vDir;
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32 + uSeed); return fract(p.x * p.y); }
float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++){ s += a * n2(p); p = p * 2.03 + 3.1; a *= 0.5; } return s; }
void main(){
  vec3 d = normalize(vDir);
  float y = max(d.y, 0.0);
  vec3 col = mix(uHorizon, uZenith, pow(y, 0.42));
  // Below the horizon: hold the horizon colour, darkened (the far range covers almost all of it).
  col = mix(col, uHorizon * 0.55, smoothstep(0.0, -0.15, d.y));
  float sd = max(dot(d, uSun), 0.0);
  col += uGlow * pow(sd, uGlowPower) * (0.55 + 0.45 * (1.0 - y));
  // Stars: one hashed point per cell on a direction grid, faded near the horizon.
  if (uStars > 0.0) {
    vec2 sp = vec2(atan(d.z, d.x) * 180.0, d.y * 260.0);
    vec2 cell = floor(sp), f = fract(sp) - 0.5;
    float h = h21(cell);
    float star = smoothstep(0.995, 1.0, h) * smoothstep(0.08, 0.0, length(f)) * (0.4 + 0.6 * fract(h * 97.0));
    col += vec3(0.85, 0.9, 1.0) * star * uStars * smoothstep(0.02, 0.3, d.y) * 1.6;
  }
  // Sun or moon disc.
  float disc = smoothstep(0.9993, 0.99965, sd);
  if (uMoon > 0.5) {
    vec3 mcol = vec3(0.92, 0.94, 1.0) * (0.85 + 0.15 * n2(d.xz * 900.0));
    col = mix(col, mcol * 1.6, disc);
  } else col += uSunColor * disc * 6.0;
  // Clouds: a plane above the scene seen in perspective, so they thin and compress toward the horizon.
  if (uCloud > 0.0 && d.y > 0.0) {
    vec2 uv = d.xz / (d.y + 0.08) * 0.9 + vec2(uTime * 0.004, uTime * 0.0015);
    float c = fbm(uv * 1.4 + uSeed);
    float cov = smoothstep(1.0 - uCloud, 1.0 - uCloud + 0.35, c);
    float lit = clamp(0.5 + 0.9 * (fbm(uv * 1.4 + uSeed + uSun.xz * 0.06) - c) * -3.0 + 0.4 * sd, 0.0, 1.0);
    vec3 cc = mix(uCloudShade, uCloudColor, lit) + uGlow * pow(sd, 3.0) * 0.35;
    col = mix(col, cc, cov * smoothstep(0.0, 0.12, d.y) * 0.95);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function buildSky(seed) {
  const u = {
    uZenith: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uGlow: { value: new THREE.Color() },
    uSun: { value: new THREE.Vector3(0, 1, 0) }, uSunColor: { value: new THREE.Color() },
    uCloudColor: { value: new THREE.Color() }, uCloudShade: { value: new THREE.Color() },
    uGlowPower: { value: 6 }, uCloud: { value: 0.3 }, uStars: { value: 0 }, uMoon: { value: 0 }, uTime: { value: 0 }, uSeed: { value: (seed % 997) * 0.013 },
  };
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(3000, 48, 24),
    new THREE.ShaderMaterial({ uniforms: u, vertexShader: SKY_VS, fragmentShader: SKY_FS, side: THREE.BackSide, depthWrite: false, fog: false }));
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return { mesh, u };
}

export function buildLights(scene, q) {
  const key = new THREE.DirectionalLight(0xffffff, 1);
  key.castShadow = q.shadowSize > 0;
  key.shadow.mapSize.set(q.shadowSize || 512, q.shadowSize || 512);
  const sc = key.shadow.camera;
  sc.left = sc.bottom = -62; sc.right = sc.top = 62; sc.near = 1; sc.far = 400;
  key.shadow.bias = -0.0006; key.shadow.normalBias = 0.09;
  key.target.position.set(0, 4, -4);
  scene.add(key, key.target);
  const hemi = new THREE.HemisphereLight(0xffffff, 0x000000, 1);
  scene.add(hemi);
  // The lamp: a small warm source on the ground, aimed up across the stone's face. It is a light in the world with a
  // body you can find, not an image painted on the rock.
  const lamp = new THREE.SpotLight(0xffb066, 0, 26, 0.42, 0.55, 1.6);
  lamp.castShadow = q.shadowSize > 1024;
  lamp.shadow.mapSize.set(1024, 1024); lamp.shadow.bias = -0.0006; lamp.shadow.normalBias = 0.02;
  const body = new THREE.Group();
  const housing = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 0.22, 10), new THREE.MeshStandardMaterial({ color: 0x1c1c1e, roughness: 0.6, metalness: 0.4 }));
  const glass = new THREE.Mesh(new THREE.CircleGeometry(0.085, 16), new THREE.MeshBasicMaterial({ color: 0xffd39a }));
  glass.position.y = 0.111; glass.rotation.x = -Math.PI / 2;
  body.add(housing, glass);
  scene.add(lamp, lamp.target, body);
  return { key, hemi, lamp, lampBody: body };
}

// Sun direction: kept above the horizon enough for shadows to land on the core. The shadow camera sits on the light
// direction from the core centre.
export function applyPreset(p, rig, sky, scene, renderer) {
  const dir = new THREE.Vector3(...p.sun).normalize();
  rig.key.position.copy(dir).multiplyScalar(180).add(rig.key.target.position);
  rig.key.color.set(p.sunColor); rig.key.intensity = p.sunIntensity;
  rig.key.shadow.radius = p.shadowSoft;
  rig.hemi.color.set(p.hemiSky); rig.hemi.groundColor.set(p.hemiGround); rig.hemi.intensity = p.hemiIntensity;
  const s = sky.u, k = p.sky;
  s.uZenith.value.set(k.zenith); s.uHorizon.value.set(k.horizon); s.uGlow.value.set(k.glow); s.uSunColor.value.set(p.sunColor);
  s.uCloudColor.value.set(k.cloudColor); s.uCloudShade.value.set(k.cloudShade);
  s.uGlowPower.value = k.glowPower; s.uCloud.value = k.cloud; s.uStars.value = k.stars; s.uMoon.value = k.moon ? 1 : 0;
  s.uSun.value.copy(dir);
  scene.fog.color.set(p.fog.color); scene.fog.density = p.fog.density;
  renderer.toneMappingExposure = p.exposure;
  rig.lamp.intensity = p.lamp ? 95 : 0;
  rig.lampBody.visible = p.lamp;
}
