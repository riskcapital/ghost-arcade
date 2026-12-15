/**
 * Specter voices: Apparition's 3D Specters as Audio Lab visuals. A Specter
 * voice is a studio voice whose `file` is `specter:<shader id>`. It works like
 * an engine voice (engineVoices.ts): the voice becomes a hidden `gpu` layer
 * the core draws (its Forge scene), and the studio's mix samples it as a row.
 *
 * The difference is how it moves. A Specter voice never reads raw audio: its
 * layer carries an `audioMotion` built from the voice's own driven signals
 * (the smooth swell, surge, morph spring, melodic glide and sounding notes),
 * which the core's Specter takes in place of its bands (AudioMotion in
 * ghost_forge/kinetic.rs). Notes reach it too: the Cathedral Loom plucks the
 * string for each note played.
 *
 * Controls: a Look picker, the Specter's main sliders (its first groups,
 * not camera or light rigging) and a Color choice: follow the studio's
 * palette (default) or keep the look's own colors. They are written as an
 * ISF-style header (`specterVoiceCode`) so the rack's knobs, clip stacks,
 * MIDI learn and drift read them like any shader's.
 */
import { getShaderDef } from '../renderer/gpuShaderCatalog';
import type { GpuShaderDef, ParamControl } from '../renderer/gpuShaderTypes';
import { createDefaultGPULayerContent, createLayer, type Layer } from '../types';
import { audioMotionFromDriven, type AudioMotion } from '../audio/audioMotion';
import type { RGB } from './studioPalettes';

export const SPECTER_VOICE_PREFIX = 'specter:';

export interface SpecterVoice {
  /** The GPU shader id of the Specter. */
  id: string;
  name: string;
  blurb: string;
  /** The color control the studio palette drives. */
  colorKey: string;
}

export const SPECTER_VOICES: readonly SpecterVoice[] = [
  { id: 'forge-mill', name: 'Molting Mill', blurb: 'Glass sheds steel foils as the part swells; hits charge the filaments', colorKey: 'accent' },
  { id: 'forge-loom', name: 'Cathedral Loom', blurb: 'Silver strings plucked by the notes played; the pendulum swings with the phrase', colorKey: 'color' },
  { id: 'forge-bloom', name: 'Obsidian Flora', blurb: 'An armored bud that opens on sustained chords and folds in silence', colorKey: 'color' },
  { id: 'forge-tectonic', name: 'Fracture Engine', blurb: 'Slabs that cleave on hits to show a glowing core, then glide back into lock', colorKey: 'color' },
  { id: 'forge-orrery', name: 'Chrono Orrery', blurb: 'Gimbal rings that step forward one damped tick per hit', colorKey: 'accent' },
];

const BY_ID = new Map(SPECTER_VOICES.map((s) => [s.id, s]));

export const specterVoiceFile = (id: string) => `${SPECTER_VOICE_PREFIX}${id}`;

export function specterOf(file: unknown): SpecterVoice | undefined {
  return typeof file === 'string' && file.startsWith(SPECTER_VOICE_PREFIX) ? BY_ID.get(file.slice(SPECTER_VOICE_PREFIX.length)) : undefined;
}

export function isSpecterVoiceFile(file: unknown): boolean {
  return !!specterOf(file);
}

/** The Specter's picture in the GPU shader browser (scripts/build-gpu-shader-thumbs.mjs). */
export const specterThumbUrl = (id: string) => `./gpu-shader-thumbs/${id}.jpg`;

/** The voice's knobs that are not the Specter's own controls. */
export const SPECTER_LOOK_INPUT = 'look';
export const SPECTER_COLOR_INPUT = 'colorMode';
/** Main sliders per voice: enough to play, few enough to fit a rack card. */
const MAX_SLIDERS = 7;
/** Groups that rig the scene rather than play it. */
const RIGGING = /camera|light|lamp|beacon|spot|smoke|haze|optic|lens|render|quality|glass detail/i;

/** The Specter's own sliders a voice shows, in its panel's order. */
export function specterVoiceSliders(def: GpuShaderDef): Array<Extract<ParamControl, { kind: 'slider' }>> {
  const sliders = (def.paramSchema ?? []).filter(
    (c): c is Extract<ParamControl, { kind: 'slider' }> => c.kind === 'slider' && !RIGGING.test(c.group ?? '') && !RIGGING.test(c.label ?? '') && !c.resets,
  );
  return sliders.slice(0, MAX_SLIDERS);
}

const codeCache = new Map<string, string>();

/**
 * The voice's controls as ISF inputs (no shader: the header is all the rack,
 * the clip stack editor and drift read). Undefined for an unknown Specter.
 */
export function specterVoiceCode(file: string): string | undefined {
  const spec = specterOf(file);
  const def = spec ? getShaderDef(spec.id) : undefined;
  if (!spec || !def) return undefined;
  const cached = codeCache.get(spec.id);
  if (cached) return cached;
  const looks = def.looks ?? [];
  const inputs: Array<Record<string, unknown>> = [];
  if (looks.length) {
    inputs.push({
      NAME: SPECTER_LOOK_INPUT, LABEL: 'Look', TYPE: 'long',
      VALUES: [0, ...looks.map((_, i) => i + 1)], LABELS: ['Default', ...looks.map((l) => l.label)], DEFAULT: 0,
    });
  }
  inputs.push({ NAME: SPECTER_COLOR_INPUT, LABEL: 'Color', TYPE: 'long', VALUES: [0, 1], LABELS: ['Follow palette', 'Look original'], DEFAULT: 0 });
  for (const s of specterVoiceSliders(def)) inputs.push({ NAME: s.key, LABEL: s.label, TYPE: 'float', MIN: s.min, MAX: s.max, DEFAULT: s.default });
  const code = `/*${JSON.stringify({ ISFVSN: '2', DESCRIPTION: spec.name, CATEGORIES: ['Specters'], INPUTS: inputs })}*/\nvoid main() { gl_FragColor = vec4(0.0); }\n`;
  codeCache.set(spec.id, code);
  return code;
}

const to255 = (c: RGB): number[] => c.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255));

/**
 * The Specter's params: its defaults, the chosen look over them, the voice's
 * own slider values over that, and the palette's accent on its color control
 * unless the voice keeps the look's colors.
 */
export function specterLayerParams(id: string, params: Readonly<Record<string, number>>, accent?: RGB): Record<string, unknown> {
  const spec = BY_ID.get(id);
  const def = getShaderDef(id);
  if (!spec || !def) return {};
  const out: Record<string, unknown> = { ...(def.defaultParams ?? {}) };
  const lookIndex = Math.round(params[SPECTER_LOOK_INPUT] ?? 0);
  const look = lookIndex > 0 ? def.looks?.[lookIndex - 1] : undefined;
  if (look?.params) Object.assign(out, look.params);
  for (const s of specterVoiceSliders(def)) {
    const v = params[s.key];
    if (typeof v === 'number' && Number.isFinite(v)) out[s.key] = Math.min(s.max, Math.max(s.min, v));
  }
  if (accent && Math.round(params[SPECTER_COLOR_INPUT] ?? 0) === 0) out[spec.colorKey] = to255(accent);
  return out;
}

/** Marks a gpu layer as an Audio Lab Specter voice. */
export const SPECTER_VOICE_MARK = 'specterVoice';

export function isSpecterVoiceLayer(layer: unknown): boolean {
  return !!layer && (layer as Record<string, unknown>)[SPECTER_VOICE_MARK] === true;
}

/**
 * The hidden layer the studio's mix samples: the Specter drawn by the core,
 * moving on the voice's smooth signals (`driven`), in the palette's accent.
 */
export function specterVoiceLayer(
  layerId: string,
  file: string,
  params: Readonly<Record<string, number>>,
  driven: Readonly<Record<string, number>> | undefined,
  accent?: RGB,
): Layer {
  const spec = specterOf(file)!;
  const content = createDefaultGPULayerContent();
  content.shaderId = spec.id;
  content.params = specterLayerParams(spec.id, params, accent) as typeof content.params;
  const motion: AudioMotion = audioMotionFromDriven(driven);
  content.audioMotion = motion;
  return { ...createLayer(layerId, spec.name, 'gpu'), opacity: 0, gpuLayerContent: content, [SPECTER_VOICE_MARK]: true } as Layer;
}

/** Below this a voice is not drawn at all: a muted or faded-out Specter costs nothing. */
export const SPECTER_SUSPEND_OPACITY = 0.002;
