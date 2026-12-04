import { SVG_PAN_MAX, SVG_PAN_MIN, SVG_SCALE_MAX, SVG_SCALE_MIN } from './svgTransform';

/**
 * The single parameter contract for the SVG layer, shared by its panel's
 * modulation buttons (audio, LFO, BPM, Auto), keyframes, control lines,
 * Timeline lanes and MIDI, as `svg:<field>` keys (see
 * keyframes/applyParamOverrides.ts). Only fields the native renderer reads
 * are listed, so every one visibly moves. Ranges and labels follow the
 * sliders in SVGSourceTray; `fallback` is the renderer's own default.
 * Mirrors splatParamSchema.ts / model3dParamSchema.ts. @ui-text (labels and
 * groups are interface words).
 */
export interface SvgParamDescriptor {
  key: string;
  label: string;
  group: string;
  min: number;
  max: number;
  step: number;
  fallback: number;
}

const p = (key: string, label: string, group: string, min: number, max: number, step: number, fallback: number): SvgParamDescriptor =>
  ({ key, label, group, min, max, step, fallback });

export const SVG_AUTOMATABLE_PARAMS: readonly SvgParamDescriptor[] = [
  // Transform
  p('contentScale', 'Scale', 'Transform', SVG_SCALE_MIN, SVG_SCALE_MAX, 0.01, 1),
  p('panX', 'Pan X', 'Transform', SVG_PAN_MIN, SVG_PAN_MAX, 0.01, 0),
  p('panY', 'Pan Y', 'Transform', SVG_PAN_MIN, SVG_PAN_MAX, 0.01, 0),
  p('rotateX', 'Rotate X', 'Transform', -180, 180, 1, 0),
  p('rotateY', 'Rotate Y', 'Transform', -180, 180, 1, 0),
  p('rotateZ', 'Rotate Z', 'Transform', -180, 180, 1, 0),
  // 3D
  p('extrudeDepth', 'Depth', '3D', 0, 120, 1, 24),
  p('bevelSize', 'Bevel size', '3D', 0, 6, 0.1, 2),
  p('cameraFov', 'FOV', '3D', 25, 75, 1, 45),
  // Material
  p('materialMetalness', 'Metalness', 'Material', 0, 1, 0.01, 0.4),
  p('materialRoughness', 'Roughness', 'Material', 0, 1, 0.01, 0.2),
  p('iridescence', 'Iridescence', 'Material', 0, 1, 0.01, 0.8),
  p('glassTransmission', 'Transmission', 'Material', 0, 1, 0.01, 0.9),
  p('envIntensity', 'Reflections', 'Material', 0, 2, 0.01, 1),
  p('lightIntensity', 'Light power', 'Material', 0, 3, 0.05, 1),
  // Look
  p('outlineThickness', 'Outline', 'Look', 1, 10, 0.5, 2),
  p('monochromeHue', 'Hue', 'Look', 0, 360, 1, 190),
  p('gradientAngle', 'Gradient angle', 'Look', 0, 360, 1, 0),
  p('glowIntensity', 'Glow', 'Look', 0.1, 1, 0.01, 0.8),
  p('glowSize', 'Glow size', 'Look', 0.5, 3, 0.05, 1),
  p('bloomStrength', 'Bloom', 'Look', 0, 4, 0.05, 0),
  p('chromatic', 'Colour split', 'Look', 0, 0.008, 0.0001, 0),
  p('vignette', 'Vignette', 'Look', 0, 0.6, 0.01, 0),
  // Motion
  p('rotateSpeedX', 'Spin X', 'Motion', -1.5, 1.5, 0.01, 0),
  p('rotateSpeedY', 'Spin Y', 'Motion', -1.5, 1.5, 0.01, 0),
  p('rotateSpeedZ', 'Spin Z', 'Motion', -1.5, 1.5, 0.01, 0),
  p('floatAmount', 'Float', 'Motion', 0, 40, 1, 0),
  p('breatheAmount', 'Breathe', 'Motion', 0, 0.3, 0.01, 0.08),
  p('warpAmount', 'Warp', 'Motion', 0, 30, 0.5, 0),
  p('echoOpacity', 'Echo opacity', 'Motion', 0.1, 0.6, 0.05, 0.25),
];

export const SVG_AUTOMATABLE_PARAM_MAP = new Map(
  SVG_AUTOMATABLE_PARAMS.map((param) => [param.key, param]),
);

/** A field's number on the layer, or the renderer's default when unset. */
export function svgParamValue(content: object | null | undefined, param: SvgParamDescriptor): number {
  const value = (content as Record<string, unknown> | null | undefined)?.[param.key];
  return typeof value === 'number' && Number.isFinite(value) ? value : param.fallback;
}
