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
import { isEnvironmentRoom } from '$lib/forge/environmentRooms';
import { MODEL3D_DEFORM_ORDER, model3dDeformAxisIndex } from '$lib/model3d/model3dDeforms';
import { animatedTransform } from './model3dNative';
import { modelLayerLook } from '$lib/forge/forgeMatter';
import { mul, rotX, rotY, rotZ, scale3, translate, type Mat4 } from './forgeMatrix';
import { apparitionAvailable } from '$lib/features';
import { getModel3DLightingProfile } from '$lib/model3d/Model3DRenderer';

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
 * The model's background on the Apparition stage, from the panel's
 * Background, BG colour and BG opacity:
 * - Transparent: see-through without the stage (as on the classic graph).
 * - Solid colour: the colour behind the model at BG opacity; what the scene
 *   drew stays opaque and glow over the empty background fades by its
 *   brightness (ghost_forge/optics.rs `keyed`).
 * - Environment: the studio room, faded the same way below full opacity.
 */
export function model3dApparitionBackground(c: Partial<Model3DContent>, stage: boolean): Record<string, unknown> {
  const mode = c.backgroundMode ?? 'transparent';
  if (mode === 'transparent') return { cutout: !stage };
  const opacity = clamp(finite(c.backgroundOpacity, 1), 0, 1);
  if (mode === 'color') {
    const rgb = c.backgroundColor ?? [8, 8, 12];
    return { background: { fill: opacity, color: [0, 1, 2].map((i) => clamp(finite(rgb[i], 0) / 255, 0, 1)), glow: 2.5 } };
  }
  return opacity < 1 ? { background: { fill: opacity, color: [0, 0, 0], glow: 2.5 } } : {};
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
/** A loaded model's bounding-box diagonal (file units), when known. */
export function model3dMeshDiagonal(layerId: string): number | undefined {
  return meshDiagonals.get(layerId);
}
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

type Rgb = [number, number, number];
const hsv = (h: number, s: number, v: number): Rgb => {
  const f = (n: number) => { const k = (n + h * 6) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return [f(5), f(3), f(1)];
};
const lin = (c: Rgb): Rgb => c.map((v) => Math.max(0, v) ** 2.2) as Rgb;

/**
 * The Lighting preset on the lit stage: the classic preset's balance (key,
 * fill, rim, ambient scales and the key's turn, Model3DRenderer.ts) with its
 * colours, a mood for the room, haze and exposure. Colour motion runs on the
 * show clock (`time`), so an offline render matches scrubbing. Studio is the
 * identity: a model on the default preset keeps its picture.
 */
export interface Model3DLitPreset {
  key: number; fill: number; rim: number; ambient: number; strips: number;
  azimuth: number; elevation: number;
  /** Linear multipliers on the panel's light and rim colours. */
  keyTint: Rgb; rimTint: Rgb; ambientTint: Rgb;
  /** Key beam width (radians): low, hard light reads tighter. */
  keyAngle: number;
  haze: number; exposure: number;
  /** Moving coloured spots (Disco). */
  movers: Array<{ position: Rgb; color: Rgb; intensity: number }>;
  unlit: boolean;
}

export function model3dLitPreset(preset: string | undefined, time = 0): Model3DLitPreset {
  const t = finite(time, 0);
  let profile = { ambientScale: 1, keyScale: 1, fillScale: 1, rimScale: 1, environmentScale: 0.7, azimuthOffset: 0, elevationOffset: 0 };
  try { profile = { ...profile, ...getModel3DLightingProfile((preset ?? 'studio') as Model3DContent['lightingPreset']) }; } catch { /* unknown: studio */ }
  const base: Model3DLitPreset = {
    key: profile.keyScale, fill: profile.fillScale, rim: profile.rimScale, ambient: profile.ambientScale,
    strips: profile.environmentScale / 0.7, azimuth: deg(profile.azimuthOffset), elevation: deg(profile.elevationOffset),
    keyTint: [1, 1, 1], rimTint: [1, 1, 1], ambientTint: [1, 1, 1], keyAngle: 0.32, haze: 1, exposure: 1, movers: [], unlit: false,
  };
  switch (preset) {
    case 'dramatic':
      // One hard, warm, low key; the rest falls to black.
      return { ...base, keyTint: lin([1, 0.93, 0.8]), rimTint: lin([0.85, 0.9, 1]), ambientTint: lin([0.9, 0.85, 0.8]), keyAngle: 0.24, haze: 1.35, exposure: 0.92 };
    case 'sunrise':
      return { ...base, keyTint: lin([1, 0.68, 0.38]), rimTint: lin([1, 0.62, 0.5]), ambientTint: lin([1, 0.78, 0.6]), keyAngle: 0.36, haze: 1.25, exposure: 1.04 };
    case 'moonlight':
      return { ...base, keyTint: lin([0.55, 0.66, 1]), rimTint: lin([0.62, 0.78, 1]), ambientTint: lin([0.5, 0.6, 0.95]), keyAngle: 0.3, haze: 1.15, exposure: 0.9 };
    case 'neon': {
      // Key breathes pink to cyan, the rim plays against it out of phase.
      const n = Math.sin(t * 0.7) * 0.5 + 0.5;
      const r = Math.sin(t * 0.7 + 2.1) * 0.5 + 0.5;
      return {
        ...base, keyTint: lin([1 - n * 0.55, 0.15 + n * 0.7, 1]), rimTint: lin([1 - r * 0.75, 0.2 + r * 0.75, 1]),
        ambientTint: lin([0.75, 0.45, 1]), haze: 1.2, exposure: 1,
      };
    }
    case 'disco': {
      // The key turns round the hue wheel; three coloured spots sweep round the model.
      const hue = (t * 0.6) % 1;
      const movers = [0, 1, 2].map((i) => {
        const a = t * 0.9 + (i * Math.PI * 2) / 3;
        return {
          position: [CENTER[0] + Math.cos(a) * 3, CENTER[1] + 2.4 + Math.sin(t * 1.3 + i) * 0.5, CENTER[2] + Math.sin(a) * 3] as Rgb,
          color: lin(hsv((hue + i / 3 + 0.17) % 1, 0.85, 1)),
          intensity: 650,
        };
      });
      return { ...base, keyTint: lin(hsv(hue, 0.55, 1)), rimTint: lin(hsv((hue + 0.5) % 1, 0.7, 1)), ambientTint: lin([0.8, 0.7, 1]), haze: 1.3, exposure: 1, movers };
    }
    case 'none':
      // Unlit: the surface's own colour, flat, as on the classic graph.
      return { ...base, key: 0, fill: 0, rim: 0, ambient: 0, strips: 0, haze: 0, unlit: true };
    default:
      return base;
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
  const mist = clamp(finite(c.apparitionMist, 0), 0, 1);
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

  // Lights: the classic key / fill / rim directions and colours as shadowed
  // spots, balanced and coloured by the Lighting preset (model3dLitPreset).
  const lit = model3dLitPreset(c.lightingPreset, audio.time);
  const az = deg(finite(c.keyLightAzimuth, 45)) + lit.azimuth;
  const el = deg(finite(c.keyLightElevation, 50)) + lit.elevation;
  const dir = (a: number, e: number, d: number) =>
    [CENTER[0] + Math.cos(e) * Math.cos(a) * d, CENTER[1] + Math.sin(e) * d, CENTER[2] + Math.cos(e) * Math.sin(a) * d];
  const tint = (c3: Rgb, t3: Rgb) => c3.map((v, i) => v * t3[i]) as Rgb;
  const light = srgb(c.lightColor, [255, 255, 255]);
  const rimColor = srgb(c.rimColor, [128, 180, 255]);
  const lights: Array<Record<string, unknown>> = lit.unlit ? [] : [
    { position: dir(az, el, 6), target: CENTER, color: tint(light, lit.keyTint), intensity: 900 * clamp(finite(c.directionalIntensity, 1), 0, 5) * lit.key,
      angle: lit.keyAngle, innerAngle: lit.keyAngle * 0.5, softness: 1.4, shadow: true },
    { position: dir(az + Math.PI * 0.9, deg(25), 6), target: CENTER, color: tint(light, lit.keyTint), intensity: 420 * clamp(finite(c.fillIntensity, 0.35), 0, 3) * lit.fill,
      angle: 0.45, innerAngle: 0.2, softness: 2, shadow: false },
    { position: [CENTER[0] - 1.5, CENTER[1] + 3.2, CENTER[2] - 5], target: CENTER, color: tint(rimColor, lit.rimTint),
      intensity: 1100 * clamp(finite(c.rimIntensity, 0.5), 0, 5) * lit.rim, angle: 0.28, innerAngle: 0.12, softness: 1.2, shadow: false },
    ...lit.movers.map((m) => ({ position: m.position, target: CENTER, color: m.color, intensity: m.intensity, angle: 0.2, innerAngle: 0.08, softness: 0.8, shadow: false })),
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
  // The model itself (Glass adds its matter after it).
  const model = producers.find((p) => p.kind === 'model') as { material?: { emissive?: number[]; albedo?: number[] } };
  // Unlit: the surface's own colour as light (flat, no shading), as the classic graph draws it.
  // Its own materials carry a look: the shader lights the surface by its
  // own colour and texture (gbuffer.rs, look3.w). A finish glows its albedo.
  const modelLook = (model as { look?: { aux?: number[] } }).look;
  if (lit.unlit && modelLook?.aux) {
    modelLook.aux = [modelLook.aux[0] ?? 0, modelLook.aux[1] ?? 0, modelLook.aux[2] ?? 0, 1];
  } else if (lit.unlit && model.material && !(finish === 'projection' && c.apparitionProjectionLayerId)) {
    // (A projection's white screen is not made to glow: that would wash the picture out.)
    const albedo = model.material.albedo ?? [1, 1, 1];
    model.material = { ...model.material, emissive: albedo.map((a, i) => a + (model.material!.emissive?.[i] ?? 0)), metallic: 0, roughness: 1 } as typeof model.material;
  }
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
      // No room: the core's studio IBL (ibl.rs `studio`), a dark room with
      // bright softbox strips, is what chrome, brass and glass mirror.
      // The preset tints and scales the room (Unlit: none, the surface glows its own colour).
      ...(isEnvironmentRoom(c.apparitionRoom) ? { environment: { kind: c.apparitionRoom } } : {}),
      ambient: { sky: [0.006, 0.0065, 0.008].map((v, i) => v * clamp(finite(c.ambientIntensity, 0.4), 0, 3) / 0.4 * lit.ambient * lit.ambientTint[i]), ground: [0.002, 0.002, 0.002].map((v) => v * lit.ambient), strips: lit.strips },
      lights,
      // Haze lit only by the beams (a dark room), not glowing on its own.
      fog: { density: stage ? haze * 0.03 * lit.haze : 0, anisotropy: 0.55, ambient: 0.002, noise: 0.85, heightFalloff: 0.2, far: 20, ...(stage && mist > 0 ? { mist } : {}) },
      optics: {
        exposure: clamp(finite(c.toneMappingExposure, 1), 0.1, 3) * lit.exposure,
        bloom: clamp(finite(c.bloom, 0.06), 0, 1), vignette: clamp(finite(c.vignette, 0.2), 0, 2), streak: 0,
        taa: true, ssr: lit.unlit ? 0 : reflections, maxCoc: 24,
        // Transparent without the stage stays see-through, as on the classic graph;
        // a colour or the environment sits behind the model at BG opacity.
        ...model3dApparitionBackground(c, stage),
      },
      producers,
    },
  };
}
