/**
 * The passes of an ISF shader before its last one.
 *
 * A shader with PASSES draws into named buffers first and reads them in the
 * pass that makes the picture. A PERSISTENT buffer keeps its content from one
 * frame to the next, which is how a shader eases its own response to the music
 * or leaves trails. `drawISFPasses` fills the buffers; the caller then draws
 * the last pass where it wants it, with the shader's own material.
 */
import * as THREE from 'three';
import { getISFPassTargets, type ISFMetadata } from './parser';

/** Buffers a shader may have, so a broken file cannot ask for hundreds. */
const MAX_TARGETS = 8;
const MAX_SIDE = 8192;

export interface ISFTargetPlan {
  name: string;
  persistent: boolean;
  float: boolean;
  width?: string | number;
  height?: string | number;
}

export interface ISFPassPlan {
  /** The buffer each pass writes; null writes the picture. */
  passes: Array<string | null>;
  targets: ISFTargetPlan[];
}

/** What a shader draws before its picture, or null when it is a single pass. */
export function planISFPasses(metadata: Pick<ISFMetadata, 'PASSES' | 'PERSISTENT_BUFFERS'>): ISFPassPlan | null {
  const names = getISFPassTargets(metadata).slice(0, MAX_TARGETS);
  const listed = Array.isArray(metadata.PASSES) ? metadata.PASSES : [];
  if (names.length === 0 || listed.length === 0) return null;
  const old = metadata.PERSISTENT_BUFFERS;
  const targets = names.map((name): ISFTargetPlan => {
    const uses = listed.filter((pass) => String(pass?.TARGET ?? '').trim() === name);
    const spec = (old && !Array.isArray(old) ? old[name] : undefined) as { WIDTH?: string; HEIGHT?: string; FLOAT?: boolean } | undefined;
    return {
      name,
      persistent: uses.some((pass) => pass.PERSISTENT === true) || (Array.isArray(old) ? old.includes(name) : spec !== undefined),
      float: uses.some((pass) => pass.FLOAT === true) || spec?.FLOAT === true,
      width: uses.find((pass) => pass.WIDTH !== undefined)?.WIDTH ?? spec?.WIDTH,
      height: uses.find((pass) => pass.HEIGHT !== undefined)?.HEIGHT ?? spec?.HEIGHT,
    };
  });
  const passes = listed.map((pass) => {
    const name = String(pass?.TARGET ?? '').trim();
    return names.includes(name) ? name : null;
  });
  return { passes, targets };
}

/** A size as shaders write it (`"$WIDTH/4"`, `2`), in pixels; the whole picture where it says nothing we know. */
export function passSize(expr: string | number | undefined, width: number, height: number, whole: number): number {
  const m = /^\s*(?:(\d+(?:\.\d+)?)|\$(WIDTH|HEIGHT))\s*(?:([/*])\s*(\d+(?:\.\d+)?))?\s*$/.exec(String(expr ?? ''));
  const by = m?.[4] ? Number(m[4]) : 1;
  if (!m || by <= 0) return whole;
  const base = m[1] ? Number(m[1]) : m[2] === 'WIDTH' ? width : height;
  return Math.max(1, Math.min(MAX_SIDE, Math.round(m[3] === '/' ? base / by : base * by)));
}

interface PassBuffer extends ISFTargetPlan {
  read: THREE.WebGLRenderTarget;
  /** The one drawn into while `read` still holds the last frame. */
  write: THREE.WebGLRenderTarget;
}

export interface ISFPassState {
  plan: ISFPassPlan;
  buffers: PassBuffer[];
  /** The shader's material without blending: a buffer keeps numbers, alpha included. */
  material: THREE.RawShaderMaterial;
  width: number;
  height: number;
  /** Buffers whose last pass was also the picture: turned over when the next frame starts. */
  pending: PassBuffer | null;
}

type Uniforms = Record<string, { value: unknown }>;

export function createISFPassState(plan: ISFPassPlan, material: THREE.RawShaderMaterial, uniforms: Uniforms): ISFPassState {
  uniforms.PASSINDEX = { value: plan.passes.length - 1 };
  return {
    plan,
    buffers: [],
    // The same uniforms and code, so the driver compiles it once.
    material: new THREE.RawShaderMaterial({
      glslVersion: material.glslVersion,
      vertexShader: material.vertexShader,
      fragmentShader: material.fragmentShader,
      uniforms: uniforms as Record<string, THREE.IUniform>,
      blending: THREE.NoBlending,
      depthTest: false,
      depthWrite: false,
    }),
    width: 0,
    height: 0,
    pending: null,
  };
}

function makeTarget(width: number, height: number, float: boolean): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(width, height, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    // Half floats can be read smoothly and drawn into on every GPU we run on.
    type: float ? THREE.HalfFloatType : THREE.UnsignedByteType,
    depthBuffer: false,
    stencilBuffer: false,
  });
}

function fitBuffers(state: ISFPassState, width: number, height: number): void {
  if (state.width === width && state.height === height) return;
  state.width = width;
  state.height = height;
  if (state.buffers.length === 0) {
    state.buffers = state.plan.targets.map((target) => {
      const w = passSize(target.width, width, height, width);
      const h = passSize(target.height, width, height, height);
      const read = makeTarget(w, h, target.float);
      return { ...target, read, write: target.persistent ? makeTarget(w, h, target.float) : read };
    });
    return;
  }
  // A buffer of a fixed size keeps what it holds: the shader's clock runs on.
  for (const buffer of state.buffers) {
    const w = passSize(buffer.width, width, height, width);
    const h = passSize(buffer.height, width, height, height);
    if (buffer.read.width === w && buffer.read.height === h) continue;
    buffer.read.setSize(w, h);
    if (buffer.write !== buffer.read) buffer.write.setSize(w, h);
  }
}

function turnOver(buffer: PassBuffer): void {
  [buffer.read, buffer.write] = [buffer.write, buffer.read];
}

function setSize(uniforms: Uniforms, width: number, height: number): void {
  for (const name of ['RENDERSIZE', 'renderSize']) {
    const value = uniforms[name]?.value;
    if (value instanceof THREE.Vector2) value.set(width, height);
  }
}

let quad: { scene: THREE.Scene; camera: THREE.OrthographicCamera; mesh: THREE.Mesh } | null = null;

/** Draw every pass but the last, and leave the uniforms set for the last. */
export function drawISFPasses(
  renderer: THREE.WebGLRenderer,
  state: ISFPassState,
  uniforms: Uniforms,
  width: number,
  height: number,
): void {
  if (!quad) {
    quad = { scene: new THREE.Scene(), camera: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), mesh: new THREE.Mesh(new THREE.PlaneGeometry(2, 2)) };
    quad.mesh.frustumCulled = false;
    quad.scene.add(quad.mesh);
  }
  if (state.pending) turnOver(state.pending);
  state.pending = null;
  fitBuffers(state, width, height);

  const before = renderer.getRenderTarget();
  quad.mesh.material = state.material;
  const last = state.plan.passes.length - 1;
  state.plan.passes.forEach((name, index) => {
    const into = name === null ? null : state.buffers.find((buffer) => buffer.name === name) ?? null;
    uniforms.PASSINDEX.value = index;
    for (const buffer of state.buffers) {
      // A buffer that keeps nothing cannot read itself while it is drawn.
      uniforms[buffer.name].value = buffer === into && !buffer.persistent ? null : buffer.read.texture;
    }
    // Only the last pass's picture is shown.
    if (into) {
      setSize(uniforms, into.write.width, into.write.height);
      renderer.setRenderTarget(into.write);
      renderer.render(quad!.scene, quad!.camera);
      if (index < last) {
        if (into.persistent) turnOver(into);
      } else if (into.persistent) {
        // The caller draws this pass again as the picture, from the same content.
        state.pending = into;
      }
    }
  });
  setSize(uniforms, width, height);
  renderer.setRenderTarget(before);
}

export function disposeISFPassState(state: ISFPassState): void {
  for (const buffer of state.buffers) {
    buffer.read.dispose();
    if (buffer.write !== buffer.read) buffer.write.dispose();
  }
  state.buffers = [];
  state.material.dispose();
}
