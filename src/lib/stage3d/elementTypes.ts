import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
// Stage 3D element-type registry — the parametric library of trusses,
// lights, speakers, and decks that the user places by hand.
//
// Ported from the STAGEFORGE reference HTML. LED screens / projection
// scrims are deliberately NOT here: those auto-sync from the project's
// screen layers via Apply Stage and render through Stage3DRenderer's
// LED pipeline.
//
// Each entry's `build()` returns an array of THREE.Object3D that
// becomes the children of the element's wrapping THREE.Group (the same
// group that carries position/rotation/scale).

import * as THREE from 'three';
import type { UserStageElement } from './types';
import { buildPixelStrip } from './atmosphere';

/** A single tweakable field — translates 1:1 into an inspector control. */
export interface ElementField {
  k: string;
  l: string;
  type?: 'range' | 'color' | 'select' | 'vj-source';
  min?: number;
  max?: number;
  step?: number;
  int?: boolean;
  options?: { value: number | string; label: string }[];
}

export interface ElementTypeDef {
  group: 'Stage' | 'Visual' | 'Lighting' | 'Audio' | 'FX';
  label: string;
  icon: string;
  defaults: Record<string, number | string>;
  fields: ElementField[];
  build(p: Record<string, any>): THREE.Object3D[];
}

export interface UserLightAnim {
  kind: 'mover' | 'wash' | 'blinder';
  elementId?: string;
  light?: THREE.SpotLight;
  lens?: THREE.Mesh;
  yoke?: THREE.Object3D;
  head?: THREE.Object3D;
  target?: THREE.Object3D;
  restPan?: number;
  restTilt?: number;
  index: number;
  total: number;
  phase: number;
  color: string;
  color2: string;
  intensity: number;
  pattern: string;
  timing: string;
  speed: number;
  pan: number;
  tilt: number;
  spread: number;
  angle: number;
  distance: number;
  /** With pattern 'dmx': the desk universe and first channel (1-based) of the element. */
  dmxUniverse?: number;
  dmxAddress?: number;
}

const LIGHT_PATTERN_OPTIONS = [
  { value: 'static', label: 'Static' },
  { value: 'pulse', label: 'Pulse' },
  { value: 'breathe', label: 'Breathe' },
  { value: 'chase', label: 'Chase' },
  { value: 'alternate', label: 'Alternate' },
  { value: 'sweep', label: 'Sweep' },
  { value: 'strobe', label: 'Strobe' },
  { value: 'blackout', label: 'Blackout' },
  { value: 'dmx', label: 'DMX desk' },
] as const;

const TIMING_OPTIONS = [
  { value: 'manual', label: 'Manual speed' },
  { value: 'bpm', label: 'BPM sync' },
  { value: 'audio', label: 'Audio reactive' },
] as const;

const LED_MODE_OPTIONS = [
  { value: 0, label: 'Fill' },
  { value: 1, label: 'Chase' },
  { value: 2, label: 'Pulse' },
  { value: 3, label: 'Solid' },
] as const;

const PALETTE_SYNC_OPTIONS = [
  { value: 0, label: 'Own color' },
  { value: 1, label: 'Show palette' },
] as const;

function num(p: Record<string, any>, k: string, fallback: number): number {
  const value = Number(p[k]);
  return Number.isFinite(value) ? value : fallback;
}

function str(p: Record<string, any>, k: string, fallback: string): string {
  const value = p[k];
  return typeof value === 'string' && value.length > 0 ? value : fallback;
}

function userLightAnim(
  kind: UserLightAnim['kind'],
  light: THREE.SpotLight | null,
  lens: THREE.Mesh | undefined,
  p: Record<string, any>,
  index: number,
  total: number,
  extras: Partial<UserLightAnim> = {},
): UserLightAnim {
  return {
    kind,
    ...(light ? { light } : {}),
    lens,
    index,
    total,
    phase: index * 0.73,
    color: str(p, 'color', '#ffffff'),
    color2: str(p, 'color2', str(p, 'color', '#ffffff')),
    intensity: num(p, 'intensity', 1),
    pattern: str(p, 'pattern', 'static'),
    timing: str(p, 'timing', 'manual'),
    speed: num(p, 'speed', 1),
    pan: THREE.MathUtils.degToRad(num(p, 'pan', 0)),
    tilt: THREE.MathUtils.degToRad(num(p, 'tilt', 0)),
    spread: num(p, 'spread', 0.65),
    angle: THREE.MathUtils.degToRad(num(p, 'beamAngle', 28)),
    distance: num(p, 'distance', 28),
    dmxUniverse: num(p, 'dmxUniverse', 0),
    dmxAddress: num(p, 'dmxAddress', 1),
    ...extras,
  };
}

const MOVING_LIGHT_FIELDS: ElementField[] = [
  { k: 'color', l: 'Color A', type: 'color' },
  { k: 'color2', l: 'Color B', type: 'color' },
  { k: 'intensity', l: 'Output', min: 0, max: 4, step: 0.05 },
  { k: 'pattern', l: 'Pattern', type: 'select', options: [...LIGHT_PATTERN_OPTIONS] },
  { k: 'timing', l: 'Timing', type: 'select', options: [...TIMING_OPTIONS] },
  { k: 'speed', l: 'Speed', min: 0, max: 4, step: 0.05 },
  { k: 'pan', l: 'Pan Offset', min: -90, max: 90, step: 1 },
  { k: 'tilt', l: 'Tilt Offset', min: -50, max: 50, step: 1 },
  { k: 'spread', l: 'Sweep Width', min: 0, max: 1.5, step: 0.02 },
  { k: 'beamAngle', l: 'Beam Angle', min: 8, max: 55, step: 1 },
  { k: 'distance', l: 'Throw', min: 4, max: 80, step: 1 },
  { k: 'dmxUniverse', l: 'DMX universe', min: 0, max: 63, step: 1, int: true },
  { k: 'dmxAddress', l: 'DMX address', min: 1, max: 512, step: 1, int: true },
];

const WASH_LIGHT_FIELDS: ElementField[] = [
  { k: 'color', l: 'Color A', type: 'color' },
  { k: 'color2', l: 'Color B', type: 'color' },
  { k: 'intensity', l: 'Output', min: 0, max: 4, step: 0.05 },
  { k: 'pattern', l: 'Pattern', type: 'select', options: [...LIGHT_PATTERN_OPTIONS] },
  { k: 'timing', l: 'Timing', type: 'select', options: [...TIMING_OPTIONS] },
  { k: 'speed', l: 'Speed', min: 0, max: 4, step: 0.05 },
  { k: 'beamAngle', l: 'Wash Angle', min: 18, max: 90, step: 1 },
  { k: 'distance', l: 'Throw', min: 4, max: 60, step: 1 },
  { k: 'dmxUniverse', l: 'DMX universe', min: 0, max: 63, step: 1, int: true },
  { k: 'dmxAddress', l: 'DMX address', min: 1, max: 512, step: 1, int: true },
];

const BLINDER_FIELDS: ElementField[] = [
  { k: 'color', l: 'Color A', type: 'color' },
  { k: 'color2', l: 'Color B', type: 'color' },
  { k: 'intensity', l: 'Output', min: 0, max: 5, step: 0.05 },
  { k: 'pattern', l: 'Pattern', type: 'select', options: [...LIGHT_PATTERN_OPTIONS] },
  { k: 'timing', l: 'Timing', type: 'select', options: [...TIMING_OPTIONS] },
  { k: 'speed', l: 'Speed', min: 0, max: 4, step: 0.05 },
  { k: 'beamAngle', l: 'Beam Angle', min: 20, max: 90, step: 1 },
  { k: 'distance', l: 'Throw', min: 4, max: 70, step: 1 },
  { k: 'dmxUniverse', l: 'DMX universe', min: 0, max: 63, step: 1, int: true },
  { k: 'dmxAddress', l: 'DMX address', min: 1, max: 512, step: 1, int: true },
];

// ── Shared material helpers ─────────────────────────────────────────────

export const MAT = {
  metal:     () => new THREE.MeshStandardMaterial({ color: 0x9aa3ad, roughness: 0.35, metalness: 0.95 }),
  darkMetal: () => new THREE.MeshStandardMaterial({ color: 0x14171c, roughness: 0.5,  metalness: 0.7 }),
  deck:      () => new THREE.MeshStandardMaterial({ color: 0x161a20, roughness: 0.7,  metalness: 0.2 }),
  cab:       () => new THREE.MeshStandardMaterial({ color: 0x080a0c, roughness: 0.85, metalness: 0.1 }),
  cone:      () => new THREE.MeshStandardMaterial({ color: 0x1b1e24, roughness: 0.5,  metalness: 0.3 }),
  trim:      (c: number) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.4, metalness: 0.6 }),
};

function mesh(geo: THREE.BufferGeometry, mat: THREE.Material): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

const VJ_SURFACE_VERTEX = `
  varying vec2 vUv;
  varying vec3 vNormalView;
  void main() {
    vUv = uv;
    vNormalView = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const VJ_SURFACE_FRAGMENT = `
  precision highp float;
  varying vec2 vUv;
  varying vec3 vNormalView;
  uniform sampler2D uTexture;
  uniform float uHasTexture;
  uniform vec3 uColor;
  uniform float uBrightness;
  uniform float uOpacity;
  uniform vec2 uUvOffset;
  uniform float uUvZoom;
  uniform float uUvRotation;
  uniform int uUvMode;
  uniform float uTime;

  vec2 rotateUv(vec2 p, float a) {
    float s = sin(a);
    float c = cos(a);
    return mat2(c, -s, s, c) * p;
  }

  vec2 mirrorRepeat(vec2 p) {
    vec2 q = fract(p);
    vec2 tile = floor(p);
    q.x = mix(q.x, 1.0 - q.x, mod(tile.x, 2.0));
    q.y = mix(q.y, 1.0 - q.y, mod(tile.y, 2.0));
    return q;
  }

  vec2 mapUv(vec2 uv) {
    vec2 mapped = uv;
    if (uUvMode == 2) {
      vec2 c = uv - 0.5;
      float a = atan(c.y, c.x) / 6.28318530718 + 0.5;
      float r = length(c) * 2.0;
      mapped = vec2(a, r);
    } else if (uUvMode == 3) {
      vec2 c = uv - 0.5;
      float r = length(c) * 1.45;
      float a = atan(c.x, c.y) / 6.28318530718 + 0.5;
      mapped = vec2(a, r);
    }
    mapped = rotateUv(mapped - 0.5, uUvRotation) / max(0.001, uUvZoom) + 0.5 + uUvOffset;
    if (uUvMode == 1) return mirrorRepeat(mapped);
    if (uUvMode == 4) return vec2(fract(mapped.x), clamp(mapped.y, 0.001, 0.999));
    return fract(mapped);
  }

  void main() {
    vec2 uv = mapUv(vUv);
    vec4 tex = texture2D(uTexture, uv);
    vec3 base = mix(uColor, tex.rgb, clamp(uHasTexture, 0.0, 1.0));
    float alpha = mix(1.0, tex.a, clamp(uHasTexture, 0.0, 1.0)) * uOpacity;
    float rim = pow(1.0 - abs(vNormalView.z), 2.0) * 0.18;
    vec3 col = base * uBrightness + base * rim;
    gl_FragColor = vec4(col, alpha);
  }
`;

export const VJ_UV_MODE_OPTIONS = [
  { value: 'standard', label: 'Standard UV' },
  { value: 'wrap', label: 'Seamless wrap' },
  { value: 'mirror', label: 'Mirror repeat' },
  { value: 'radial', label: 'Radial/polar' },
  { value: 'dome', label: 'Dome/fisheye' },
] as const;

const VJ_UV_MODE_INDEX: Record<string, number> = {
  standard: 0,
  wrap: 4,
  mirror: 1,
  radial: 2,
  dome: 3,
};

const VJ_SURFACE_DEFAULTS = {
  color: '#4af2ff',
  vjSource: 'master',
  brightness: 1.25,
  opacity: 1,
  uvMode: 'standard',
  uvZoom: 1,
  uvOffsetX: 0,
  uvOffsetY: 0,
  uvRotation: 0,
};

const VJ_SURFACE_FIELDS: ElementField[] = [
  { k: 'vjSource', l: 'VJ Material', type: 'vj-source' },
  { k: 'color', l: 'Base Color', type: 'color' },
  { k: 'brightness', l: 'Brightness', min: 0, max: 5, step: 0.05 },
  { k: 'opacity', l: 'Opacity', min: 0.05, max: 1, step: 0.01 },
  { k: 'uvMode', l: 'UV Mode', type: 'select', options: [...VJ_UV_MODE_OPTIONS] },
  { k: 'uvZoom', l: 'UV Zoom', min: 0.1, max: 6, step: 0.05 },
  { k: 'uvOffsetX', l: 'UV Pan X', min: -2, max: 2, step: 0.01 },
  { k: 'uvOffsetY', l: 'UV Pan Y', min: -2, max: 2, step: 0.01 },
  { k: 'uvRotation', l: 'UV Rotate', min: -180, max: 180, step: 1 },
];

function vjSurfaceDefaults(extra: Record<string, number | string> = {}): Record<string, number | string> {
  return { ...VJ_SURFACE_DEFAULTS, ...extra };
}

function vjSurfaceFields(extra: ElementField[] = []): ElementField[] {
  return [...extra, ...VJ_SURFACE_FIELDS];
}

export function buildVjSurfaceMaterial(p: Record<string, any>): THREE.ShaderMaterial {
  const color = new THREE.Color(str(p, 'color', '#4af2ff'));
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTexture: { value: null },
      uHasTexture: { value: 0 },
      uColor: { value: color },
      uBrightness: { value: num(p, 'brightness', 1.25) },
      uOpacity: { value: num(p, 'opacity', 1) },
      uUvOffset: { value: new THREE.Vector2(num(p, 'uvOffsetX', 0), num(p, 'uvOffsetY', 0)) },
      uUvZoom: { value: num(p, 'uvZoom', 1) },
      uUvRotation: { value: THREE.MathUtils.degToRad(num(p, 'uvRotation', 0)) },
      uUvMode: { value: VJ_UV_MODE_INDEX[str(p, 'uvMode', 'standard')] ?? 0 },
      uTime: { value: 0 },
    },
    vertexShader: VJ_SURFACE_VERTEX,
    fragmentShader: VJ_SURFACE_FRAGMENT,
    transparent: num(p, 'opacity', 1) < 0.999,
    depthWrite: num(p, 'opacity', 1) > 0.65,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  mat.userData.stageVjMaterial = true;
  return mat;
}

export function updateVjSurfaceMaterial(
  material: THREE.Material,
  params: Record<string, any>,
  texture: THREE.Texture | null,
  fallbackTexture: THREE.Texture,
  time: number,
): void {
  if (!(material instanceof THREE.ShaderMaterial) || !material.userData.stageVjMaterial) return;
  const u = material.uniforms;
  u.uTexture.value = texture ?? fallbackTexture;
  u.uHasTexture.value = texture ? 1 : 0;
  (u.uColor.value as THREE.Color).set(str(params, 'color', '#4af2ff'));
  u.uBrightness.value = num(params, 'brightness', 1.25);
  const opacity = Math.max(0.02, Math.min(1, num(params, 'opacity', 1)));
  u.uOpacity.value = opacity;
  material.transparent = opacity < 0.999;
  material.depthWrite = opacity > 0.65;
  (u.uUvOffset.value as THREE.Vector2).set(num(params, 'uvOffsetX', 0), num(params, 'uvOffsetY', 0));
  u.uUvZoom.value = num(params, 'uvZoom', 1);
  u.uUvRotation.value = THREE.MathUtils.degToRad(num(params, 'uvRotation', 0));
  u.uUvMode.value = VJ_UV_MODE_INDEX[str(params, 'uvMode', 'standard')] ?? 0;
  u.uTime.value = time;
}

function vjMesh(geo: THREE.BufferGeometry, p: Record<string, any>, y = 0): THREE.Mesh {
  const m = mesh(geo, buildVjSurfaceMaterial(p));
  m.position.y = y;
  m.userData.stageVjSurface = true;
  return m;
}

function solidBlackMesh(geo: THREE.BufferGeometry, y = 0): THREE.Mesh {
  const m = mesh(geo, new THREE.MeshStandardMaterial({ color: 0x050608, roughness: 0.82, metalness: 0.12 }));
  m.position.y = y;
  return m;
}

let smokeTextureCache: THREE.Texture | null = null;
function smokeTexture(): THREE.Texture {
  if (smokeTextureCache) return smokeTextureCache;
  const size = 128;
  const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
  if (!canvas) {
    const data = new Uint8Array([255, 255, 255, 255]);
    smokeTextureCache = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
    smokeTextureCache.needsUpdate = true;
    return smokeTextureCache;
  }
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0.0, 'rgba(255,255,255,0.72)');
  g.addColorStop(0.28, 'rgba(255,255,255,0.38)');
  g.addColorStop(0.62, 'rgba(255,255,255,0.12)');
  g.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  smokeTextureCache = new THREE.CanvasTexture(canvas);
  smokeTextureCache.colorSpace = THREE.SRGBColorSpace;
  return smokeTextureCache;
}

/** Box-truss segment along the X axis (length × 0.5m square section).
 *  Material tagged via userData.role so Stage3DRenderer's truss colour
 *  override can recolour all trusses (venue scenery AND user-placed
 *  library elements) in one pass. */
export function buildTruss(len: number): THREE.Group {
  // Chords and braces merged into one mesh (one draw, one shadow draw).
  const g = new THREE.Group();
  const size = 0.5;
  const off = size / 2;
  const r = 0.05;
  const m = MAT.metal();
  m.userData.role = 'truss';
  const parts: THREE.BufferGeometry[] = [];
  for (const [a, b] of [[off, off], [-off, off], [off, -off], [-off, -off]]) {
    parts.push(new THREE.CylinderGeometry(r, r, len, 8).applyMatrix4(new THREE.Matrix4().makeRotationZ(Math.PI / 2).setPosition(0, b, a)));
  }
  const n = Math.max(2, Math.round(len / 0.8));
  const step = len / n;
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < n; i++) {
    const x0 = -len / 2 + i * step;
    const x1 = x0 + step;
    const segs: [[number, number, number], [number, number, number]][] = [
      [[x0, off, off],  [x1, -off, off]],
      [[x0, -off, -off],[x1, off, -off]],
      [[x0, off, off],  [x1, off, -off]],
      [[x0, -off, off], [x1, -off, -off]],
    ];
    for (const [p0, p1] of segs) {
      const A = new THREE.Vector3(...p0);
      const B = new THREE.Vector3(...p1);
      const L = A.distanceTo(B);
      const q = new THREE.Quaternion().setFromUnitVectors(up, B.clone().sub(A).normalize());
      parts.push(new THREE.CylinderGeometry(r * 0.55, r * 0.55, L, 6).applyMatrix4(new THREE.Matrix4().compose(A.clone().lerp(B, 0.5), q, new THREE.Vector3(1, 1, 1))));
    }
  }
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (merged) g.add(mesh(merged, m));
  return g;
}

/** Single moving-head fixture — base + yoke + head with a glowing lens. */
function fixture(p: Record<string, any>, index = 0, total = 1, realOutput = true): THREE.Group {
  const color = new THREE.Color(str(p, 'color', '#4af2ff'));
  const g = new THREE.Group();
  const dm = MAT.darkMetal();
  g.add(mesh(new THREE.BoxGeometry(0.7, 0.34, 0.7), dm));
  const yoke = new THREE.Group();
  g.add(yoke);
  const head = new THREE.Group();
  head.position.y = -0.5;
  yoke.add(head);
  head.add(mesh(new THREE.CylinderGeometry(0.28, 0.36, 0.7, 16), dm));
  const lens = mesh(
    new THREE.CircleGeometry(0.28, 18),
    new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.6, roughness: 0.3 }),
  );
  lens.position.y = -0.36;
  lens.rotation.x = -Math.PI / 2;
  head.add(lens);
  head.rotation.x = 0.5;
  const target = new THREE.Object3D();
  target.position.set(0, -20, 0);
  const spot = realOutput
    ? new THREE.SpotLight(color, 0, num(p, 'distance', 28), THREE.MathUtils.degToRad(num(p, 'beamAngle', 28)), 0.72, 1.3)
    : null;
  if (spot) {
    spot.position.set(0, -0.08, 0);
    spot.target = target;
    spot.castShadow = false;
    head.add(spot);
  }
  head.add(target);
  g.userData.moverYoke = yoke;
  g.userData.moverHead = head;
  g.userData.moverRest = { pan: 0, tilt: head.rotation.x };
  g.userData.stageLightAnim = userLightAnim('mover', spot, lens, p, index, total, {
    yoke,
    head,
    target,
    restPan: 0,
    restTilt: head.rotation.x,
  });
  return g;
}

// ── Type registry ───────────────────────────────────────────────────────

export const ELEMENT_TYPES: Record<string, ElementTypeDef> = {
  truss: {
    group: 'Stage', label: 'Box Truss', icon: '═',
    defaults: { len: 16 },
    fields: [{ k: 'len', l: 'Length', min: 2, max: 48, step: 0.5 }],
    build(p) { return [buildTruss(p.len)]; },
  },

  tower: {
    group: 'Stage', label: 'Truss Tower', icon: '║',
    defaults: { h: 14 },
    fields: [{ k: 'h', l: 'Height', min: 3, max: 30, step: 0.5 }],
    build(p) {
      const t = buildTruss(p.h);
      t.rotation.z = Math.PI / 2;
      t.position.y = p.h / 2;
      const base = mesh(new THREE.BoxGeometry(2, 0.4, 2), MAT.darkMetal());
      base.position.y = 0.2;
      return [t, base];
    },
  },

  deck: {
    group: 'Stage', label: 'Stage Deck', icon: '▭',
    defaults: { w: 24, d: 14, h: 1.4 },
    fields: [
      { k: 'w', l: 'Width', min: 2, max: 60, step: 0.5 },
      { k: 'd', l: 'Depth', min: 2, max: 40, step: 0.5 },
      { k: 'h', l: 'Height', min: 0.4, max: 4, step: 0.1 },
    ],
    build(p) {
      const top = mesh(new THREE.BoxGeometry(p.w, p.h, p.d), MAT.deck());
      top.position.y = p.h / 2;
      const skirt = mesh(
        new THREE.BoxGeometry(p.w + 0.1, p.h * 0.9, p.d + 0.1),
        new THREE.MeshStandardMaterial({ color: 0x0a0c10, roughness: 0.9 }),
      );
      skirt.position.y = p.h * 0.45;
      const edge = mesh(new THREE.BoxGeometry(p.w + 0.2, 0.12, p.d + 0.2), MAT.metal());
      edge.position.y = p.h + 0.05;
      return [skirt, top, edge];
    },
  },

  riser: {
    group: 'Stage', label: 'Drum / Sub Riser', icon: '◰',
    defaults: { w: 8, d: 6, h: 1.0 },
    fields: [
      { k: 'w', l: 'Width', min: 2, max: 20, step: 0.5 },
      { k: 'd', l: 'Depth', min: 2, max: 16, step: 0.5 },
      { k: 'h', l: 'Height', min: 0.3, max: 3, step: 0.1 },
    ],
    build(p) {
      const top = mesh(new THREE.BoxGeometry(p.w, p.h, p.d), MAT.deck());
      top.position.y = p.h / 2;
      const edge = mesh(new THREE.BoxGeometry(p.w + 0.15, 0.1, p.d + 0.15), MAT.trim(0x2c333c));
      edge.position.y = p.h + 0.05;
      return [top, edge];
    },
  },

  stairs: {
    group: 'Stage', label: 'Stairs', icon: '◢',
    defaults: { steps: 5, w: 4, h: 1.4 },
    fields: [
      { k: 'steps', l: 'Steps', min: 2, max: 14, step: 1, int: true },
      { k: 'w', l: 'Width', min: 1, max: 10, step: 0.5 },
      { k: 'h', l: 'Rise To', min: 0.5, max: 4, step: 0.1 },
    ],
    build(p) {
      const out: THREE.Object3D[] = [];
      const rise = p.h / p.steps;
      const run = 0.35;
      for (let i = 0; i < p.steps; i++) {
        const s = mesh(new THREE.BoxGeometry(p.w, rise, run), MAT.deck());
        s.position.set(0, rise * (i + 0.5), -i * run);
        out.push(s);
      }
      return out;
    },
  },

  djbooth: {
    group: 'Stage', label: 'DJ Booth', icon: '◫',
    defaults: { w: 5, d: 2.4, color: '#1c2230' },
    fields: [
      { k: 'w', l: 'Width', min: 2, max: 12, step: 0.5 },
      { k: 'd', l: 'Depth', min: 1, max: 6, step: 0.5 },
      { k: 'color', l: 'Facade', type: 'color' },
    ],
    build(p) {
      const body = mesh(new THREE.BoxGeometry(p.w, 1.1, p.d), MAT.cab());
      body.position.y = 0.55;
      const facade = mesh(
        new THREE.BoxGeometry(p.w + 0.06, 1.0, 0.08),
        new THREE.MeshStandardMaterial({ color: p.color, emissive: p.color, emissiveIntensity: 0.25, roughness: 0.5 }),
      );
      facade.position.set(0, 0.55, p.d / 2 + 0.04);
      const top = mesh(new THREE.BoxGeometry(p.w, 0.08, p.d), MAT.darkMetal());
      top.position.y = 1.14;
      return [body, facade, top];
    },
  },

  barrier: {
    group: 'Stage', label: 'Crowd Barrier', icon: '╪',
    defaults: { len: 14 },
    fields: [{ k: 'len', l: 'Length', min: 2, max: 40, step: 0.5 }],
    build(p) {
      const out: THREE.Object3D[] = [];
      const n = Math.max(1, Math.round(p.len / 2));
      const m = MAT.metal();
      const rail = mesh(new THREE.CylinderGeometry(0.05, 0.05, p.len, 8), m);
      rail.rotation.z = Math.PI / 2;
      rail.position.y = 1.05;
      out.push(rail);
      for (let i = 0; i <= n; i++) {
        const x = -p.len / 2 + i * (p.len / n);
        const post = mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.1, 8), m);
        post.position.set(x, 0.55, 0);
        out.push(post);
        const foot = mesh(new THREE.BoxGeometry(0.5, 0.05, 1.2), m);
        foot.position.set(x, 0.03, 0);
        out.push(foot);
      }
      return out;
    },
  },

  visualbox: {
    group: 'Visual', label: 'Rectangle / Box', icon: '▰',
    defaults: vjSurfaceDefaults({ w: 8, h: 4, d: 1 }),
    fields: vjSurfaceFields([
      { k: 'w', l: 'Width', min: 0.5, max: 60, step: 0.25 },
      { k: 'h', l: 'Height', min: 0.5, max: 40, step: 0.25 },
      { k: 'd', l: 'Depth', min: 0.05, max: 20, step: 0.05 },
    ]),
    build(p) {
      return [vjMesh(new THREE.BoxGeometry(num(p, 'w', 8), num(p, 'h', 4), num(p, 'd', 1), 8, 8, 2), p, num(p, 'h', 4) / 2)];
    },
  },

  visualpanel: {
    group: 'Visual', label: 'LED Panel', icon: '▭',
    defaults: vjSurfaceDefaults({ w: 10, h: 5, d: 0.12, brightness: 1.5 }),
    fields: vjSurfaceFields([
      { k: 'w', l: 'Width', min: 1, max: 80, step: 0.25 },
      { k: 'h', l: 'Height', min: 1, max: 50, step: 0.25 },
      { k: 'd', l: 'Depth', min: 0.04, max: 2, step: 0.02 },
    ]),
    build(p) {
      const w = num(p, 'w', 10), h = num(p, 'h', 5), d = num(p, 'd', 0.12);
      const panel = vjMesh(new THREE.BoxGeometry(w, h, d, 12, 12, 1), p, h / 2);
      const frame = solidBlackMesh(new THREE.BoxGeometry(w + 0.18, h + 0.18, d * 0.8), h / 2);
      frame.position.z = -d * 0.65;
      return [frame, panel];
    },
  },

  visualcube: {
    group: 'Visual', label: 'Cube', icon: '◧',
    defaults: vjSurfaceDefaults({ size: 5 }),
    fields: vjSurfaceFields([
      { k: 'size', l: 'Size', min: 0.5, max: 30, step: 0.25 },
    ]),
    build(p) {
      const s = num(p, 'size', 5);
      return [vjMesh(new THREE.BoxGeometry(s, s, s, 10, 10, 10), p, s / 2)];
    },
  },

  visualsphere: {
    group: 'Visual', label: 'Sphere', icon: '●',
    defaults: vjSurfaceDefaults({ r: 4, uvMode: 'radial' }),
    fields: vjSurfaceFields([
      { k: 'r', l: 'Radius', min: 0.5, max: 30, step: 0.25 },
    ]),
    build(p) {
      const r = num(p, 'r', 4);
      return [vjMesh(new THREE.SphereGeometry(r, 72, 36), p, r)];
    },
  },

  visualhemi: {
    group: 'Visual', label: 'Half Sphere / Dome', icon: '◒',
    defaults: vjSurfaceDefaults({ r: 8, uvMode: 'wrap', brightness: 1.4 }),
    fields: vjSurfaceFields([
      { k: 'r', l: 'Radius', min: 1, max: 60, step: 0.5 },
    ]),
    build(p) {
      const r = num(p, 'r', 8);
      const dome = vjMesh(new THREE.SphereGeometry(r, 96, 36, 0, Math.PI * 2, 0, Math.PI / 2), p, 0);
      const ring = solidBlackMesh(new THREE.TorusGeometry(r, 0.12, 10, 96), 0.03);
      ring.rotation.x = Math.PI / 2;
      return [dome, ring];
    },
  },

  visualpyramid: {
    group: 'Visual', label: 'Pyramid', icon: '△',
    defaults: vjSurfaceDefaults({ r: 4, h: 6 }),
    fields: vjSurfaceFields([
      { k: 'r', l: 'Base Radius', min: 0.5, max: 30, step: 0.25 },
      { k: 'h', l: 'Height', min: 0.5, max: 40, step: 0.25 },
    ]),
    build(p) {
      const r = num(p, 'r', 4), h = num(p, 'h', 6);
      const pyr = vjMesh(new THREE.ConeGeometry(r, h, 4, 1), p, h / 2);
      pyr.rotation.y = Math.PI / 4;
      return [pyr];
    },
  },

  visualcone: {
    group: 'Visual', label: 'Cone', icon: '▲',
    defaults: vjSurfaceDefaults({ r: 3, h: 7, uvMode: 'radial' }),
    fields: vjSurfaceFields([
      { k: 'r', l: 'Radius', min: 0.5, max: 30, step: 0.25 },
      { k: 'h', l: 'Height', min: 0.5, max: 40, step: 0.25 },
    ]),
    build(p) {
      const r = num(p, 'r', 3), h = num(p, 'h', 7);
      return [vjMesh(new THREE.ConeGeometry(r, h, 64, 1), p, h / 2)];
    },
  },

  visualcylinder: {
    group: 'Visual', label: 'Cylinder', icon: '◯',
    defaults: vjSurfaceDefaults({ r: 3, h: 8, uvMode: 'mirror' }),
    fields: vjSurfaceFields([
      { k: 'r', l: 'Radius', min: 0.5, max: 30, step: 0.25 },
      { k: 'h', l: 'Height', min: 0.5, max: 50, step: 0.25 },
    ]),
    build(p) {
      const r = num(p, 'r', 3), h = num(p, 'h', 8);
      return [vjMesh(new THREE.CylinderGeometry(r, r, h, 72, 12, false), p, h / 2)];
    },
  },

  visualtorus: {
    group: 'Visual', label: 'Ring / Donut', icon: '◎',
    defaults: vjSurfaceDefaults({ r: 5, tube: 0.8, uvMode: 'mirror' }),
    fields: vjSurfaceFields([
      { k: 'r', l: 'Ring Radius', min: 0.5, max: 35, step: 0.25 },
      { k: 'tube', l: 'Tube Radius', min: 0.05, max: 8, step: 0.05 },
    ]),
    build(p) {
      const r = num(p, 'r', 5), tube = num(p, 'tube', 0.8);
      const t = vjMesh(new THREE.TorusGeometry(r, tube, 24, 96), p, r + tube);
      t.rotation.x = Math.PI / 2;
      return [t];
    },
  },

  visualarch: {
    group: 'Visual', label: 'Portal Arch', icon: '∩',
    defaults: vjSurfaceDefaults({ w: 12, h: 10, d: 1.2, thickness: 1.2 }),
    fields: vjSurfaceFields([
      { k: 'w', l: 'Width', min: 2, max: 60, step: 0.25 },
      { k: 'h', l: 'Height', min: 2, max: 50, step: 0.25 },
      { k: 'd', l: 'Depth', min: 0.1, max: 12, step: 0.1 },
      { k: 'thickness', l: 'Thickness', min: 0.2, max: 8, step: 0.1 },
    ]),
    build(p) {
      const w = num(p, 'w', 12), h = num(p, 'h', 10), d = num(p, 'd', 1.2), t = num(p, 'thickness', 1.2);
      const out: THREE.Object3D[] = [];
      const colH = Math.max(0.5, h - w * 0.45);
      const left = vjMesh(new THREE.BoxGeometry(t, colH, d, 4, 8, 2), p, colH / 2);
      left.position.x = -w / 2 + t / 2;
      const right = vjMesh(new THREE.BoxGeometry(t, colH, d, 4, 8, 2), p, colH / 2);
      right.position.x = w / 2 - t / 2;
      const top = vjMesh(new THREE.TorusGeometry(w / 2 - t / 2, t / 2, 14, 72, Math.PI), p, colH);
      top.rotation.z = Math.PI;
      out.push(left, right, top);
      return out;
    },
  },

  visualcurvedwall: {
    group: 'Visual', label: 'Curved Wall', icon: '◜',
    defaults: vjSurfaceDefaults({ r: 12, h: 7, arc: 120, uvMode: 'standard' }),
    fields: vjSurfaceFields([
      { k: 'r', l: 'Radius', min: 2, max: 80, step: 0.5 },
      { k: 'h', l: 'Height', min: 1, max: 50, step: 0.25 },
      { k: 'arc', l: 'Arc Degrees', min: 10, max: 300, step: 1 },
    ]),
    build(p) {
      const r = num(p, 'r', 12), h = num(p, 'h', 7);
      const arc = THREE.MathUtils.degToRad(num(p, 'arc', 120));
      const wall = vjMesh(new THREE.CylinderGeometry(r, r, h, 96, 12, true, -arc / 2, arc), p, h / 2);
      wall.rotation.y = Math.PI;
      return [wall];
    },
  },

  visualorbarray: {
    group: 'Visual', label: 'Orb Array', icon: '⁙',
    defaults: vjSurfaceDefaults({ count: 7, r: 1.2, spacing: 3.2, uvMode: 'radial' }),
    fields: vjSurfaceFields([
      { k: 'count', l: 'Orbs', min: 1, max: 32, step: 1, int: true },
      { k: 'r', l: 'Orb Radius', min: 0.2, max: 8, step: 0.1 },
      { k: 'spacing', l: 'Spacing', min: 0.4, max: 10, step: 0.1 },
    ]),
    build(p) {
      const out: THREE.Object3D[] = [];
      const count = Math.max(1, Math.round(num(p, 'count', 7)));
      const r = num(p, 'r', 1.2), spacing = num(p, 'spacing', 3.2);
      for (let i = 0; i < count; i++) {
        const orb = vjMesh(new THREE.SphereGeometry(r, 36, 18), p, r);
        orb.position.x = (i - (count - 1) / 2) * spacing;
        orb.position.y += Math.sin(i * 0.9) * r * 0.7;
        out.push(orb);
      }
      return out;
    },
  },

  visualmonolith: {
    group: 'Visual', label: 'Monolith', icon: '▮',
    defaults: vjSurfaceDefaults({ w: 2.4, h: 12, d: 1.2, brightness: 1.35 }),
    fields: vjSurfaceFields([
      { k: 'w', l: 'Width', min: 0.4, max: 16, step: 0.1 },
      { k: 'h', l: 'Height', min: 1, max: 50, step: 0.25 },
      { k: 'd', l: 'Depth', min: 0.1, max: 16, step: 0.1 },
    ]),
    build(p) {
      const w = num(p, 'w', 2.4), h = num(p, 'h', 12), d = num(p, 'd', 1.2);
      return [vjMesh(new THREE.BoxGeometry(w, h, d, 8, 24, 4), p, h / 2)];
    },
  },

  visualrunway: {
    group: 'Visual', label: 'Runway Slab', icon: '▔',
    defaults: vjSurfaceDefaults({ w: 5, d: 22, h: 0.3, uvMode: 'mirror' }),
    fields: vjSurfaceFields([
      { k: 'w', l: 'Width', min: 0.5, max: 30, step: 0.25 },
      { k: 'd', l: 'Length', min: 1, max: 80, step: 0.5 },
      { k: 'h', l: 'Height', min: 0.05, max: 3, step: 0.05 },
    ]),
    build(p) {
      const w = num(p, 'w', 5), d = num(p, 'd', 22), h = num(p, 'h', 0.3);
      return [vjMesh(new THREE.BoxGeometry(w, h, d, 8, 1, 32), p, h / 2)];
    },
  },

  visualglobe: {
    group: 'Visual', label: 'Globe Stage Starter', icon: '◉',
    defaults: vjSurfaceDefaults({ r: 7, platform: 12, uvMode: 'radial', brightness: 1.4 }),
    fields: vjSurfaceFields([
      { k: 'r', l: 'Globe Radius', min: 1, max: 40, step: 0.25 },
      { k: 'platform', l: 'Platform', min: 2, max: 60, step: 0.5 },
    ]),
    build(p) {
      const r = num(p, 'r', 7), platform = num(p, 'platform', 12);
      const globe = vjMesh(new THREE.SphereGeometry(r, 80, 40), p, r + 0.4);
      const base = solidBlackMesh(new THREE.CylinderGeometry(platform / 2, platform / 2, 0.8, 72), 0.4);
      const ring = solidBlackMesh(new THREE.TorusGeometry(platform / 2, 0.16, 10, 96), 0.84);
      ring.rotation.x = Math.PI / 2;
      return [base, ring, globe];
    },
  },

  importedmodel: {
    group: 'Visual', label: 'Imported Model', icon: '⬡',
    defaults: vjSurfaceDefaults({ modelData: '', modelName: 'Imported model', modelFormat: 'glb', modelScale: 8, brightness: 1.2 }),
    fields: vjSurfaceFields([
      { k: 'modelScale', l: 'Normalize Size', min: 0.5, max: 40, step: 0.25 },
    ]),
    build(p) {
      const box = solidBlackMesh(new THREE.BoxGeometry(2.5, 2.5, 2.5), 1.25);
      box.name = 'Loading model placeholder';
      box.userData.importedModelPlaceholder = true;
      return [box];
    },
  },

  smokejet: {
    group: 'FX', label: 'Smoke Jet', icon: '☁',
    defaults: { height: 8, spread: 2.2, density: 12, opacity: 0.42, color: '#dbe5ff' },
    fields: [
      { k: 'height', l: 'Height', min: 1, max: 30, step: 0.25 },
      { k: 'spread', l: 'Spread', min: 0.2, max: 10, step: 0.1 },
      { k: 'density', l: 'Puffs', min: 3, max: 36, step: 1, int: true },
      { k: 'opacity', l: 'Opacity', min: 0.02, max: 0.8, step: 0.01 },
      { k: 'color', l: 'Smoke Color', type: 'color' },
    ],
    build(p) {
      const out: THREE.Object3D[] = [];
      const base = mesh(new THREE.CylinderGeometry(0.32, 0.42, 0.55, 16), MAT.darkMetal());
      base.position.y = 0.28;
      out.push(base);
      const tex = smokeTexture();
      const color = new THREE.Color(str(p, 'color', '#dbe5ff'));
      const count = Math.max(3, Math.round(num(p, 'density', 12)));
      const height = num(p, 'height', 8);
      const spread = num(p, 'spread', 2.2);
      const opacity = num(p, 'opacity', 0.42);
      for (let i = 0; i < count; i++) {
        const t = count <= 1 ? 0 : i / (count - 1);
        const mat = new THREE.SpriteMaterial({
          map: tex,
          color,
          transparent: true,
          opacity: opacity * (1 - t * 0.62),
          depthWrite: false,
          blending: THREE.NormalBlending,
        });
        const s = new THREE.Sprite(mat);
        const phase = i * 2.399;
        s.position.set(Math.cos(phase) * spread * t * 0.32, 0.8 + t * height, Math.sin(phase) * spread * t * 0.32);
        const size = 0.9 + t * spread;
        s.scale.set(size, size, 1);
        s.userData.stageSmokeSprite = true;
        out.push(s);
      }
      return out;
    },
  },

  movinghead: {
    group: 'Lighting', label: 'Moving Head', icon: '✦',
    defaults: {
      color: '#4af2ff',
      color2: '#ff3df0',
      intensity: 1.2,
      pattern: 'sweep',
      timing: 'bpm',
      speed: 1,
      pan: 0,
      tilt: 0,
      spread: 0.65,
      beamAngle: 26,
      distance: 32,
    },
    fields: MOVING_LIGHT_FIELDS,
    build(p) { return [fixture(p, 0, 1)]; },
  },

  ledstrip: {
    group: 'Lighting', label: 'LED Strip', icon: '▬',
    defaults: { len: 12, pixels: 24, color: '#4af2ff', mode: 1, glow: 1.6, speed: 1, sync: 1, timing: 'bpm', fixture: 1 },
    fields: [
      { k: 'len', l: 'Length', min: 1, max: 40, step: 0.5 },
      { k: 'pixels', l: 'Pixels', min: 8, max: 64, step: 1, int: true },
      { k: 'color', l: 'Color', type: 'color' },
      { k: 'mode', l: 'Pattern', type: 'select', options: [...LED_MODE_OPTIONS, { value: 4, label: 'Pixel Map (live)' }] },
      { k: 'fixture', l: 'Pixel Map fixture #', min: 1, max: 64, step: 1, int: true },
      { k: 'timing', l: 'Timing', type: 'select', options: [...TIMING_OPTIONS] },
      { k: 'glow', l: 'Glow', min: 0.2, max: 4, step: 0.1 },
      { k: 'speed', l: 'Chase Speed', min: 0.1, max: 4, step: 0.05 },
      { k: 'sync', l: 'Palette', type: 'select', options: [...PALETTE_SYNC_OPTIONS] },
    ],
    build(p) {
      // Channel rail + single-mesh pixel strip. The animation metadata
      // rides on the holder group's userData; Stage3DRenderer collects
      // these and hands them to the AtmosphereRig, which drives the
      // pixels every frame (beat-fill / chase / pulse / solid),
      // palette-synced to the show when `sync` is on.
      const out: THREE.Object3D[] = [];
      const rail = mesh(new THREE.BoxGeometry(p.len, 0.05, 0.08), MAT.darkMetal());
      rail.position.z = -0.05;
      out.push(rail);
      const strip = buildPixelStrip(p.len * 0.98, Math.round(p.pixels));
      const base = new THREE.Color(p.color);
      // Pre-light the pixels so the strip reads before the rig ticks
      // (and in scenes where the atmosphere layer is idle).
      for (let i = 0; i < strip.segs; i++) {
        for (let v = 0; v < 4; v++) {
          strip.colors.setXYZ(i * 4 + v, base.r * p.glow * 0.5, base.g * p.glow * 0.5, base.b * p.glow * 0.5);
        }
      }
      strip.colors.needsUpdate = true;
      const holder = new THREE.Group();
      holder.add(strip.mesh);
      holder.userData.ledStripAnim = {
        strip,
        mode: Math.round(p.mode),
        fixture: Math.round(p.fixture ?? 1),
        glow: p.glow,
        speed: p.speed,
        sync: Math.round(p.sync) === 1,
        timing: str(p, 'timing', 'bpm'),
        base,
      };
      out.push(holder);
      return out;
    },
  },

  lightbar: {
    group: 'Lighting', label: 'Lighting Bar', icon: '≣',
    defaults: {
      count: 6,
      len: 14,
      color: '#ff5cb8',
      color2: '#4af2ff',
      intensity: 1,
      pattern: 'chase',
      timing: 'bpm',
      speed: 1,
      pan: 0,
      tilt: 0,
      spread: 0.75,
      beamAngle: 28,
      distance: 32,
    },
    fields: [
      { k: 'count', l: 'Fixtures', min: 1, max: 16, step: 1, int: true },
      { k: 'len', l: 'Bar Length', min: 2, max: 40, step: 0.5 },
      ...MOVING_LIGHT_FIELDS,
    ],
    build(p) {
      const out: THREE.Object3D[] = [buildTruss(p.len)];
      const count = Math.max(1, Math.round(num(p, 'count', 6)));
      const len = num(p, 'len', 14);
      const realLightStep = Math.max(1, Math.ceil(count / 8));
      for (let i = 0; i < count; i++) {
        const f = fixture(p, i, count, i % realLightStep === 0);
        f.position.set(-len / 2 + (i + 0.5) * (len / count), -0.45, 0);
        out.push(f);
      }
      return out;
    },
  },

  parbar: {
    group: 'Lighting', label: 'PAR Wash Bar', icon: '⋯',
    defaults: {
      count: 8,
      len: 14,
      color: '#ffb648',
      color2: '#3478ff',
      intensity: 1,
      pattern: 'chase',
      timing: 'bpm',
      speed: 1,
      beamAngle: 55,
      distance: 24,
    },
    fields: [
      { k: 'count', l: 'PARs', min: 1, max: 18, step: 1, int: true },
      { k: 'len', l: 'Bar Length', min: 2, max: 40, step: 0.5 },
      ...WASH_LIGHT_FIELDS,
    ],
    build(p) {
      const out: THREE.Object3D[] = [];
      const len = num(p, 'len', 14);
      const count = Math.max(1, Math.round(num(p, 'count', 8)));
      const bar = mesh(new THREE.CylinderGeometry(0.06, 0.06, len, 8), MAT.metal());
      bar.rotation.z = Math.PI / 2;
      out.push(bar);
      const c = new THREE.Color(str(p, 'color', '#ffb648'));
      const realLightStep = Math.max(1, Math.ceil(count / 4));
      for (let i = 0; i < count; i++) {
        const x = -len / 2 + (i + 0.5) * (len / count);
        const can = mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.42, 12), MAT.darkMetal());
        can.position.set(x, -0.3, 0);
        can.rotation.x = Math.PI / 2;
        out.push(can);
        const lens = mesh(
          new THREE.CircleGeometry(0.2, 14),
          new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.5, roughness: 0.3 }),
        );
        lens.position.set(x, -0.3, 0.22);
        out.push(lens);
        const spot = i % realLightStep === 0
          ? new THREE.SpotLight(c, 0, num(p, 'distance', 24), THREE.MathUtils.degToRad(num(p, 'beamAngle', 55)), 0.9, 1.1)
          : null;
        const target = new THREE.Object3D();
        target.position.set(x, -1.4, 14);
        const holder = new THREE.Group();
        if (spot) {
          spot.position.set(x, -0.3, 0.28);
          spot.castShadow = false;
          spot.target = target;
          holder.add(spot);
        }
        holder.add(target);
        holder.userData.stageLightAnim = userLightAnim('wash', spot, lens, p, i, count, { target, phase: i * 0.42 });
        out.push(holder);
      }
      return out;
    },
  },

  blinder: {
    group: 'Lighting', label: 'Blinder Array', icon: '☷',
    defaults: {
      cols: 4,
      rows: 2,
      color: '#fff4d6',
      color2: '#ff9a3d',
      intensity: 1,
      pattern: 'pulse',
      timing: 'audio',
      speed: 1,
      beamAngle: 62,
      distance: 34,
    },
    fields: [
      { k: 'cols', l: 'Columns', min: 1, max: 8, step: 1, int: true },
      { k: 'rows', l: 'Rows', min: 1, max: 4, step: 1, int: true },
      ...BLINDER_FIELDS,
    ],
    build(p) {
      const out: THREE.Object3D[] = [];
      const c = new THREE.Color(str(p, 'color', '#fff4d6'));
      const cell = 0.6;
      const cols = Math.max(1, Math.round(num(p, 'cols', 4)));
      const rows = Math.max(1, Math.round(num(p, 'rows', 2)));
      const total = cols * rows;
      const w = cols * cell;
      const h = rows * cell;
      const frame = mesh(new THREE.BoxGeometry(w + 0.2, h + 0.2, 0.25), MAT.darkMetal());
      out.push(frame);
      const realLightStep = Math.max(1, Math.ceil(total / 4));
      for (let y = 0; y < rows; y++)
        for (let x = 0; x < cols; x++) {
          const idx = y * cols + x;
          const lamp = mesh(
            new THREE.CircleGeometry(cell * 0.42, 12),
            new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.8, roughness: 0.4 }),
          );
          lamp.position.set(-w / 2 + (x + 0.5) * cell, -h / 2 + (y + 0.5) * cell, 0.14);
          out.push(lamp);
          const spot = idx % realLightStep === 0
            ? new THREE.SpotLight(c, 0, num(p, 'distance', 34), THREE.MathUtils.degToRad(num(p, 'beamAngle', 62)), 0.82, 1.0)
            : null;
          const target = new THREE.Object3D();
          target.position.set(lamp.position.x, lamp.position.y - 0.6, 18);
          const holder = new THREE.Group();
          if (spot) {
            spot.position.set(lamp.position.x, lamp.position.y, 0.18);
            spot.castShadow = false;
            spot.target = target;
            holder.add(spot);
          }
          holder.add(target);
          holder.userData.stageLightAnim = userLightAnim('blinder', spot, lamp, p, idx, total, { target, phase: idx * 0.3 });
          out.push(holder);
        }
      return out;
    },
  },

  linearray: {
    group: 'Audio', label: 'Line Array Hang', icon: '❰',
    defaults: { boxes: 6, splay: 3 },
    fields: [
      { k: 'boxes', l: 'Cabinets', min: 2, max: 18, step: 1, int: true },
      { k: 'splay', l: 'Splay °', min: 0, max: 8, step: 0.5 },
    ],
    build(p) {
      // Ported from concert-stage.html `speakerStack()` — substantial
      // cabinets (3.4×1.2×2.2m) with progressive forward tilt and twin
      // cones per cab. Flybar across the top so it visually hangs.
      const out: THREE.Object3D[] = [];
      const cabMat = new THREE.MeshStandardMaterial({ color: 0x070809, roughness: 0.85, metalness: 0.1 });
      const coneMat = new THREE.MeshStandardMaterial({ color: 0x16181c, roughness: 0.5 });
      const flybar = mesh(new THREE.BoxGeometry(3.8, 0.18, 2.4), MAT.metal());
      flybar.position.y = 0.5;
      out.push(flybar);
      for (let i = 0; i < p.boxes; i++) {
        const tilt = i * THREE.MathUtils.degToRad(p.splay);
        const cab = mesh(new THREE.BoxGeometry(3.4, 1.2, 2.2), cabMat);
        cab.position.set(0, -i * 1.28, 0);
        cab.rotation.x = tilt;
        out.push(cab);
        for (const dx of [-0.8, 0.8]) {
          const cone = mesh(new THREE.CircleGeometry(0.45, 18), coneMat);
          cone.position.set(dx, -i * 1.28, 1.11);
          cone.rotation.x = tilt;
          out.push(cone);
        }
      }
      return out;
    },
  },

  subarray: {
    group: 'Audio', label: 'Subwoofer Array', icon: '▤',
    defaults: { count: 4, stack: 1 },
    fields: [
      { k: 'count', l: 'Cabinets', min: 1, max: 12, step: 1, int: true },
      { k: 'stack', l: 'Stack High', min: 1, max: 4, step: 1, int: true },
    ],
    build(p) {
      const out: THREE.Object3D[] = [];
      const cw = 2.2;
      const ch = 1.4;
      const cd = 2.6;
      for (let i = 0; i < p.count; i++)
        for (let s = 0; s < p.stack; s++) {
          const box = mesh(new THREE.BoxGeometry(cw - 0.05, ch - 0.05, cd), MAT.cab());
          box.position.set(-(p.count - 1) * cw / 2 + i * cw, ch / 2 + s * ch, 0);
          out.push(box);
          const port = mesh(new THREE.CircleGeometry(0.5, 18), MAT.cone());
          port.position.set(box.position.x, box.position.y, cd / 2 + 0.01);
          out.push(port);
        }
      return out;
    },
  },

  pointsource: {
    group: 'Audio', label: 'Point-Source on Stand', icon: '◭',
    defaults: { sub: 1 },
    fields: [{ k: 'sub', l: 'With Sub (1/0)', min: 0, max: 1, step: 1, int: true }],
    build(p) {
      const out: THREE.Object3D[] = [];
      const pole = mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.4, 10), MAT.darkMetal());
      pole.position.y = 1.2;
      out.push(pole);
      const tri = mesh(new THREE.CylinderGeometry(0.02, 0.6, 0.1, 10), MAT.darkMetal());
      tri.position.y = 0.05;
      out.push(tri);
      const top = mesh(new THREE.BoxGeometry(0.9, 1.3, 0.9), MAT.cab());
      top.position.set(0, 2.6, 0);
      top.rotation.x = 0.25;
      out.push(top);
      const cone = mesh(new THREE.CircleGeometry(0.32, 16), MAT.cone());
      cone.position.set(0, 2.6, 0.46);
      cone.rotation.x = 0.25;
      out.push(cone);
      if (p.sub) {
        const sub = mesh(new THREE.BoxGeometry(1.4, 1.5, 1.6), MAT.cab());
        sub.position.y = 0.75;
        out.push(sub);
      }
      return out;
    },
  },
};

export function elementDefaults(type: string): Record<string, number | string> {
  return { ...(ELEMENT_TYPES[type]?.defaults ?? {}) };
}

export function makeUserElement(type: string, params: Record<string, number | string> = {}): UserStageElement {
  return {
    id: `el-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    type,
    params: { ...elementDefaults(type), ...params },
    position: [0, 0, 0],
    rotationY: 0,
    scale: 1,
  };
}

/** Build the THREE.Group for an element (placement + children). The
 *  caller adds the returned group to the scene and tracks it. */
export function buildUserElement(el: UserStageElement): THREE.Group {
  const def = ELEMENT_TYPES[el.type];
  const wrap = new THREE.Group();
  wrap.position.set(el.position[0], el.position[1], el.position[2]);
  wrap.rotation.y = el.rotationY;
  wrap.scale.setScalar(el.scale);
  wrap.userData = { kind: 'user-element', elementId: el.id, elementType: el.type };
  if (!def) return wrap;
  def.build(el.params).forEach(c => wrap.add(c));
  wrap.traverse(obj => {
    const anim = obj.userData.stageLightAnim as UserLightAnim | undefined;
    if (anim) anim.elementId = el.id;
  });
  return wrap;
}
