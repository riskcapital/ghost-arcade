/**
 * A 3D model layer drawn by Apparition (native-renderer/src/ghost_forge),
 * the default on the native desktop: its mesh (the model3d graph's own
 * vertex layout, sent once by `upload_forge_model`) is a `model` producer,
 * lit by real shadowed spots, reflected by SSR, in haze, through the thin
 * lens, with TAA. Its surface is its own materials (the default, the
 * layer's Material settings as before) or one of the engine's finishes.
 *
 * The scene is the classic graph's scene (model3dNative.ts) scaled onto the
 * stage, camera included, so a model frames exactly as it did: the same
 * orbit, field of view, roll and pan.
 *
 * Animations (the classic graph's own transform, model3dNative.ts
 * `animatedTransform`) and deformations (the core's `model_deform.rs`, the
 * classic shader's `m_deform`) run in Apparition too. Echo copies, the
 * wireframe overlay and vertex decorations, which only the classic graph
 * draws, keep the layer there (`model3dClassicReason`).
 * Compatibility Mode keeps Model3DRenderer.ts (Three.js).
 */
import type { Layer, Model3DApparitionFinish, Model3DContent } from '$lib/types';
import { MUSIC_BAND, musicBandSignals } from '$lib/audio/audioMotion';
import { apparitionFinish } from '$lib/forge/apparitionLook';
import { MODEL3D_DEFORM_ORDER, model3dDeformAxisIndex } from '$lib/model3d/model3dDeforms';
import { animatedTransform } from './model3dNative';
import { modelLayerLook } from '$lib/forge/forgeMatter';
import { mul, rotX, rotY, rotZ, scale3, translate, type Mat4 } from './forgeMatrix';
import { apparitionAvailable } from '$lib/features';

export const MODEL3D_APPARITION_FINISHES: ReadonlyArray<{ value: Model3DApparitionFinish; label: string; description: string }> = [
  { value: 'own', label: 'Own materials', description: "The model's own colours and texture, with the Material settings above" },
  { value: 'chrome', label: 'Mirror chrome', description: 'Polished metal that mirrors the room' },
  { value: 'coat-metal', label: 'Coat metal', description: 'A liquid-metal coat over a dark body' },
  { value: 'glass', label: 'Refractive glass', description: 'Dark lacquered glass with a bright rim' },
  { value: 'brass', label: 'Brass', description: 'Turned brass: highlights stretched round the form' },
  { value: 'porcelain', label: 'Porcelain / wax', description: 'Glazed porcelain; light glows through thin parts' },
  { value: 'projection', label: 'Video projection', description: "A projector throws another layer's live picture onto a matte white model" },
];

/** Model units (the mesh's longest side is 4) to stage metres. */
export const MODEL3D_APPARITION_STAGE_SCALE = 0.35;
const CENTER: [number, number, number] = [0, 1.05, 0];
const PAN_UNIT = 0.04;

const finite = (v: unknown, fb: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fb);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const deg = (d: number) => (d * Math.PI) / 180;
const srgb = (c: [number, number, number] | undefined, fb: [number, number, number]) =>
  (c ?? fb).map((v, i) => (clamp(finite(v, fb[i]), 0, 255) / 255) ** 2.2) as [number, number, number];

/** The Forge `model` producer's id for a layer: also the classic graph's, so either mesh source fits. */
export function model3dApparitionSourceId(layerId: string): string {
  return `gpu:${layerId}:model3d`;
}

/** Why this layer stays on the classic graph (an effect only it draws), or null. */
export function model3dClassicReason(c: Partial<Model3DContent> | null | undefined): string | null {
  if (!c) return 'no model';
  if (c.echo?.enabled && c.echo.type !== 'none') return 'echo';
  if (c.wireframeMode && c.wireframeMode !== 'none') return 'wireframe';
  if (c.vertexDecoration && c.vertexDecoration !== 'none') return 'vertex decoration';
  return null;
}

/**
 * Drawn by Apparition: whenever the build has the engine and nothing
 * classic-only is in use. `apparition: false` is only ever an older
 * project's choice (the panel no longer offers it): it keeps that
 * project's simple shading until a lit finish or Use lit shading is picked.
 */
export function model3dUsesApparition(c: Partial<Model3DContent> | null | undefined): boolean {
  return !!c?.modelData && c.apparition !== false && model3dClassicReason(c) === null && apparitionAvailable();
}

/** The Material picker's value for a lit finish (the material types are their own values). */
export const MODEL3D_LIT_PREFIX = 'lit:';

/**
 * The model's look as the Material picker shows it: a lit finish (an
 * Apparition look) or its material type. A finish saved on a project that
 * draws classic (simple shading, or a build without the engine) never
 * showed, so the material type is what the picture is.
 */
export function model3dLookValue(c: Partial<Model3DContent> | null | undefined): string {
  const finish = c?.apparitionFinish ?? 'own';
  if (finish !== 'own' && c?.apparition !== false && apparitionAvailable()) return MODEL3D_LIT_PREFIX + finish;
  return c?.materialType ?? 'source';
}

/**
 * What picking a look in the Material picker writes. A material type keeps
 * the model's own surface (drawn lit whenever the engine is there); a lit
 * finish replaces it and, on an older project saved with simple shading,
 * turns lit shading on, since that is the only way the finish shows.
 * Null when a lit finish is picked in a build without the engine.
 */
export function applyModel3dLook(value: string, c: Partial<Model3DContent> | null | undefined): Partial<Model3DContent> | null {
  if (value.startsWith(MODEL3D_LIT_PREFIX)) {
    const finish = value.slice(MODEL3D_LIT_PREFIX.length) as Model3DApparitionFinish;
    if (!MODEL3D_APPARITION_FINISHES.some((f) => f.value === finish) || !apparitionAvailable()) return null;
    return { apparitionFinish: finish, ...(c?.apparition === false ? { apparition: true } : {}) };
  }
  return { materialType: value as Model3DContent['materialType'], ...(c?.apparitionFinish && c.apparitionFinish !== 'own' ? { apparitionFinish: 'own' as const } : {}) };
}

/**
 * The classic graph's model matrix (model3dNative.ts WGSL: scale, then X by
 * the Y slider, Y by the X slider — the gizmo's calibrated exchange — then
 * Z, then position), animated as it animates it at `time` (seconds), with
 * `boost` the audio scale and `turn` extra radians about Y (audio, beat).
 */
export function model3dClassicModel(c: Model3DContent, boost = 1, time = 0, turn = 0): Mat4 {
  const xf = animatedTransform(c, Math.max(0, time));
  return mul(
    translate(xf.px, xf.py, xf.pz),
    mul(rotZ(xf.rz), mul(rotY(xf.ry + turn), mul(rotX(xf.rx), scale3(xf.scaleX * boost, xf.scaleY * boost, xf.scaleZ * boost)))),
  );
}

/** Each model layer's mesh diagonal (normalized units), from the loader:
 *  deformations work in the classic graph's space, where it is 2. */
const meshDiagonals = new Map<string, number>();
export function setModel3dMeshDiagonal(layerId: string, diagonal: number | undefined) {
  if (typeof diagonal === 'number' && Number.isFinite(diagonal) && diagonal > 0) meshDiagonals.set(layerId, diagonal);
  else meshDiagonals.delete(layerId);
}

/** The classic graph's camera (model3dViewProjection) carried onto the stage. */
export function model3dApparitionCamera(c: Model3DContent) {
  const cam = c.camera ?? ({} as Model3DContent['camera']);
  const k = MODEL3D_APPARITION_STAGE_SCALE;
  const distance = Math.max(0.2, finite(cam.distance, 5));
  const ox = deg(finite(cam.orbitX, 0));
  const oy = deg(finite(cam.orbitY, 0));
  const fovY = clamp(finite(cam.fov, 50), 10, 120);
  return {
    position: [
      CENTER[0] + k * Math.sin(oy) * Math.cos(ox) * distance,
      CENTER[1] + k * Math.sin(ox) * distance,
      CENTER[2] + k * Math.cos(oy) * Math.cos(ox) * distance,
    ] as [number, number, number],
    target: CENTER,
    fovY,
    roll: finite(cam.roll, 0),
    // model3dViewProjection: proj[2][0] = panX·0.04, proj[2][1] = −panY·0.04.
    shift: [-finite(cam.panX, 0) * PAN_UNIT, finite(cam.panY, 0) * PAN_UNIT] as [number, number],
    distance: k * distance,
  };
}

/** The surface for a finish: material, look and finish keys of the `model` producer. */
function surface(layer: Layer, finish: Model3DApparitionFinish): Record<string, unknown> {
  switch (finish) {
    case 'chrome':
      return { material: { albedo: [0.97, 0.96, 0.94], metallic: 1, roughness: 0.04 } };
    case 'coat-metal':
      return { material: { albedo: [0.035, 0.035, 0.04], metallic: 0, roughness: 0.45, ...apparitionFinish({ finish: 'mercury', finishAmount: 1 }) } };
    case 'glass':
      // Drawn by the Matter glass (`glassShell`): the mesh only shapes it.
      return { material: { albedo: [0.9, 0.9, 0.9], metallic: 0, roughness: 0.03 } };
    case 'brass':
      return { material: { albedo: [0.89, 0.67, 0.32], metallic: 1, roughness: 0.24, ...apparitionFinish({ finish: 'turned', finishAmount: 0.85 }) } };
    case 'porcelain':
      return { material: { albedo: [0.9, 0.88, 0.84], metallic: 0, roughness: 0.34, ...apparitionFinish({ finish: 'porcelain', finishAmount: 0.95 }) } };
    case 'projection':
      return { material: { albedo: [0.78, 0.78, 0.78], metallic: 0, roughness: 0.62 } };
    default:
      return modelLayerLook(layer);
  }
}

export interface Model3DApparitionAudio {
  /** Band level 0..1.5 (already the band the layer picked). */
  level?: number;
  beat?: number;
  /** The show clock (seconds): animations play on it. */
  time?: number;
}

/**
 * The `forge` graph layer's params for a 3D model layer. `audio` is the
 * layer's band level and beat (the Music band reads the show's smooth
 * swell and surge itself), so the model breathes and punches as on the
 * classic graph, eased rather than snapped.
 */
export function model3dApparitionParams(layer: Layer, audio: Model3DApparitionAudio = {}): Record<string, unknown> {
  const c = layer.model3dContent!;
  const finish: Model3DApparitionFinish = c.apparitionFinish ?? 'own';
  const au = c.audio;
  const music = au?.enabled && au.audioBand === MUSIC_BAND ? musicBandSignals() : null;
  const level = au?.enabled ? clamp(music ? music.level : finite(audio.level, 0), 0, 1.5) : 0;
  const beat = au?.enabled ? clamp(music ? music.beat : finite(audio.beat, 0), 0, 2) : 0;
  const boost = (1 + level * clamp(finite(au?.scaleResponse, 0), 0, 4) * 0.5) * (1 + clamp(finite(c.beatScale, 0), 0, 4) * beat * 0.3);

  const k = MODEL3D_APPARITION_STAGE_SCALE;
  const cam = model3dApparitionCamera(c);
  const stage = c.apparitionStage === true;
  const focus = clamp(finite(c.apparitionFocus, 0.25), 0, 1);
  const haze = clamp(finite(c.apparitionHaze, 0.3), 0, 1);
  const reflections = clamp(finite(c.apparitionReflections, 0.8), 0, 1);

  // Spins: the camera's auto-orbit (radians per second, as the classic graph)
  // is the scene turning the other way; Rotate turns the model.
  const spin = c.camera?.autoRotate ? finite(c.camera.rotateSpeed, 30) * 0.3 : 0;
  // The classic graph's audio and beat turns (radians), eased by the music signals.
  const turn = level * clamp(finite(au?.rotationResponse, 0), 0, 4) * 0.05 + clamp(finite(c.beatRotate, 0), 0, 4) * beat * Math.PI * 0.1;
  // Deformation: the classic shader's, run by the core on the mesh each frame.
  const deformType = Math.max(0, MODEL3D_DEFORM_ORDER.indexOf(c.deformationType ?? 'none'));
  const deform = deformType > 0 ? [
    deformType,
    clamp(finite(c.deformationIntensity, 0.5) + level * clamp(finite(au?.deformResponse, 0), 0, 4) + clamp(finite(c.beatExplode, 0), 0, 4) * beat * 0.5, 0, 4),
    Math.max(0, finite(c.deformationSpeed, 1)),
    Math.max(0.1, finite(c.deformationScale, 2)),
    clamp(finite(c.deformationSpread, 1), 0, 6),
    2 / Math.max(1e-3, meshDiagonals.get(layer.id) ?? 4 * Math.sqrt(3)),
    model3dDeformAxisIndex(c.deformationType, c.deformationAxis),
  ] : undefined;

  // Lights: the classic key / fill / rim directions and colours as shadowed spots.
  const az = deg(finite(c.keyLightAzimuth, 45));
  const el = deg(finite(c.keyLightElevation, 50));
  const dir = (a: number, e: number, d: number) =>
    [CENTER[0] + Math.cos(e) * Math.cos(a) * d, CENTER[1] + Math.sin(e) * d, CENTER[2] + Math.cos(e) * Math.sin(a) * d];
  const light = srgb(c.lightColor, [255, 255, 255]);
  const rimColor = srgb(c.rimColor, [128, 180, 255]);
  const lights: Array<Record<string, unknown>> = [
    { position: dir(az, el, 6), target: CENTER, color: light, intensity: 900 * clamp(finite(c.directionalIntensity, 1), 0, 5),
      angle: 0.32, innerAngle: 0.16, softness: 1.4, shadow: true },
    { position: dir(az + Math.PI * 0.9, deg(25), 6), target: CENTER, color: light, intensity: 420 * clamp(finite(c.fillIntensity, 0.35), 0, 3),
      angle: 0.45, innerAngle: 0.2, softness: 2, shadow: false },
    { position: [CENTER[0] - 1.5, CENTER[1] + 3.2, CENTER[2] - 5], target: CENTER, color: rimColor,
      intensity: 1100 * clamp(finite(c.rimIntensity, 0.5), 0, 5), angle: 0.28, innerAngle: 0.12, softness: 1.2, shadow: false },
  ];
  if (finish === 'projection' && c.apparitionProjectionLayerId) {
    // The projector stands by the camera and throws the layer's live frame along the view.
    lights.push({ position: cam.position, target: CENTER, color: [1, 1, 1], intensity: 1400, angle: deg(cam.fovY) * 0.5,
      innerAngle: deg(cam.fovY) * 0.45, softness: 0.4, shadow: true, goboSource: `layer-frame:${c.apparitionProjectionLayerId}`, goboAmount: 1 });
  }

  const producers: Array<Record<string, unknown>> = [];
  if (stage) {
    // Under the mesh's lowest possible point (its longest side is 4, centred).
    const floorY = CENTER[1] + k * (finite(c.positionY, 0) - 2 * Math.max(0.01, finite(c.scaleUniform, 1)));
    producers.push(
      { kind: 'primitive', shape: 'plane', position: [0, floorY, 0], scale: [40, 1, 40], material: { albedo: [0.05, 0.05, 0.052], roughness: 0.3 } },
      { kind: 'primitive', shape: 'cube', position: [0, 6, -6], scale: [40, 14, 0.2], material: { albedo: [0.02, 0.02, 0.024], roughness: 0.9 } },
    );
  }
  producers.push({
    kind: 'model',
    sourceId: model3dApparitionSourceId(layer.id),
    position: CENTER,
    matrix: mul(scale3(k, k, k), model3dClassicModel(c, boost, finite(audio.time, 0), turn)),
    ...(deform ? { deform } : {}),
    spin,
    shadow: true,
    ...surface(layer, finish),
  });
  // Glass: the engine's refractive glass (matter_layer.rs), the model
  // voxelized into a solid, clear, dispersive body, ray-marched through the
  // room behind it. Nothing pours (pour 0).
  if (finish === 'glass') {
    producers.push({
      kind: 'matter', preset: 'viscous-ink', collider: model3dApparitionSourceId(layer.id),
      fill: true, solid: true, walls: 'glass', pour: 0, amount: 0.05, floor: stage, impulse: 0,
      ior: clamp(finite(c.glassIOR, 1.5), 1.05, 2.4), dispersion: 0.012,
    });
  }
  // Beat flash and the emissive pump, on top of the layer's own emission.
  const pump = clamp(finite(c.beatColorFlash, 0), 0, 4) * beat * 3 + level * clamp(finite(au?.emissiveResponse, 0), 0, 4) * 2;
  const model = producers[producers.length - 1] as { material?: { emissive?: number[]; albedo?: number[] } };
  if (pump > 0 && model.material) {
    const base = model.material.albedo ?? [1, 1, 1];
    model.material = { ...model.material, emissive: (model.material.emissive ?? [0, 0, 0]).map((e, i) => e + base[i] * pump * 0.5) };
  }

  return {
    forge: {
      camera: {
        position: cam.position, target: cam.target, fovY: cam.fovY, shift: cam.shift, roll: cam.roll,
        // Thin lens: Focus 0 is all sharp (f/22), 1 shallow (f/1.4), focused on the model.
        focalLength: (36 / (16 / 9) / 2) / Math.tan(deg(cam.fovY) / 2), fStop: 22 * Math.pow(1.4 / 22, focus), focusDistance: cam.distance,
      },
      // No `environment`: the core's studio IBL (ibl.rs `studio`), a dark
      // room with bright softbox strips, is what chrome, brass and glass mirror.
      ambient: { sky: [0.006, 0.0065, 0.008].map((v) => v * clamp(finite(c.ambientIntensity, 0.4), 0, 3) / 0.4), ground: [0.002, 0.002, 0.002], strips: 1 },
      lights,
      // Haze lit only by the beams (a dark room), not glowing on its own.
      fog: { density: stage ? haze * 0.03 : 0, anisotropy: 0.55, ambient: 0.002, noise: 0.85, heightFalloff: 0.2, far: 20 },
      optics: {
        exposure: clamp(finite(c.toneMappingExposure, 1), 0.1, 3),
        bloom: clamp(finite(c.bloom, 0.06), 0, 1), vignette: clamp(finite(c.vignette, 0.2), 0, 2), streak: 0,
        taa: true, ssr: reflections, maxCoc: 24,
        // Without the stage the background stays see-through, as on the classic graph.
        cutout: !stage,
      },
      producers,
    },
  };
}
