/**
 * Glossy stage floor: the screens, beams and lasers reflected in the floor,
 * blurred and broken up like a scuffed marley deck, added as light on top of
 * the venue floor. The #1 cue that a stage photo is real.
 *
 * Cheap enough to leave on: a quarter-resolution reflection whose camera sees
 * only REFLECT_LAYER (what is tagged as emitting light), not the trusses,
 * decks and PA. The full-resolution Reflector this venue once had redrew the
 * whole scene a second time and was dropped for that.
 */
import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';

/** Objects on this layer show up in the floor. */
export const REFLECT_LAYER = 7;

const SHADER = {
  name: 'StageFloorReflection',
  uniforms: {
    color: { value: null },
    tDiffuse: { value: null },
    textureMatrix: { value: null },
    uStrength: { value: 0.6 },
    uBlur: { value: 0.009 },
  },
  vertexShader: /* glsl */`
    uniform mat4 textureMatrix;
    varying vec4 vUv;
    varying vec2 vFloor;
    #include <common>
    void main() {
      vUv = textureMatrix * vec4(position, 1.0);
      vFloor = position.xy;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform float uStrength;
    uniform float uBlur;
    varying vec4 vUv;
    varying vec2 vFloor;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float noise(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
    }
    void main() {
      vec2 uv = vUv.xy / vUv.w;
      // Scuffs: the floor's roughness varies, so the blur and the strength do too.
      float scuff = noise(vFloor * 0.35) * 0.7 + noise(vFloor * 1.6) * 0.3;
      float blur = uBlur * (0.75 + scuff * 0.7);
      vec3 sum = vec3(0.0);
      const int TAPS = 16;
      for (int i = 0; i < TAPS; i++) {
        float a = float(i) * 2.39996;
        float r = sqrt((float(i) + 0.5) / float(TAPS));
        // Stretched along the view's vertical, as wet and glossy floors streak.
        vec2 o = vec2(cos(a) * 0.6, sin(a) * 1.4) * r * blur;
        sum += texture2D(tDiffuse, uv + o).rgb;
      }
      vec3 reflected = sum / float(TAPS);
      gl_FragColor = vec4(reflected * uStrength * (0.75 + 0.25 * (1.0 - scuff)), 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
};

export class FloorReflection {
  readonly mesh: Reflector;
  private tagTick = 0;

  constructor(floor: THREE.Mesh, width: number, height: number) {
    const geometry = (floor.geometry as THREE.BufferGeometry).clone();
    this.mesh = new Reflector(geometry, {
      textureWidth: Math.max(256, Math.round(width / 4)),
      textureHeight: Math.max(144, Math.round(height / 4)),
      clipBias: 0.003,
      multisample: 0,
      shader: SHADER,
    });
    const mat = this.mesh.material as THREE.ShaderMaterial;
    mat.transparent = true;
    mat.blending = THREE.AdditiveBlending;
    mat.depthWrite = false;
    this.mesh.renderOrder = 1;
    this.mesh.raycast = () => {};
    // Just above the floor, in the floor's own frame.
    floor.updateWorldMatrix(true, false);
    this.mesh.applyMatrix4(floor.matrixWorld);
    this.mesh.position.y += 0.006;
    // The reflection camera only sees what is tagged as light.
    const reflector = this.mesh as unknown as { _getReflectionCamera: (c: THREE.Camera) => THREE.Camera };
    const original = reflector._getReflectionCamera.bind(reflector);
    reflector._getReflectionCamera = (camera: THREE.Camera) => {
      const cam = original(camera);
      cam.layers.set(REFLECT_LAYER);
      return cam;
    };
  }

  setStrength(strength: number): void {
    (this.mesh.material as THREE.ShaderMaterial).uniforms.uStrength.value = Math.max(0, strength);
    this.mesh.visible = strength > 0.001 && this.floorVisible;
  }

  private floorVisible = true;
  setFloorVisible(visible: boolean): void {
    this.floorVisible = visible;
    this.mesh.visible = visible && (this.mesh.material as THREE.ShaderMaterial).uniforms.uStrength.value > 0.001;
  }

  /**
   * Put what emits light on REFLECT_LAYER: LED screens (shader materials with a
   * picture), additive beams and lasers, sprites, and emissive lenses. Checked
   * about twice a second, since screens and fixtures come and go.
   */
  tag(scene: THREE.Scene): void {
    if (this.tagTick++ % 30 !== 0) return;
    scene.traverse((obj) => {
      const m = (obj as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (!m || obj === this.mesh) return;
      const mats = Array.isArray(m) ? m : [m];
      const lit = mats.some((mat) =>
        mat.blending === THREE.AdditiveBlending
        || (mat instanceof THREE.ShaderMaterial && 'uTexture' in mat.uniforms)
        || (mat instanceof THREE.SpriteMaterial)
        || ((mat as THREE.MeshStandardMaterial).emissiveIntensity > 0.5 && ((mat as THREE.MeshStandardMaterial).emissive?.getHex?.() ?? 0) !== 0));
      if (lit) obj.layers.enable(REFLECT_LAYER);
    });
  }

  dispose(): void {
    this.mesh.dispose();
    this.mesh.geometry.dispose();
  }
}
