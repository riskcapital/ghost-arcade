/**
 * The SVG layer fields control lines, keyframes, Timeline lanes and MIDI can
 * drive, as `svg:<field>` keys (see keyframes/applyParamOverrides.ts). Only
 * fields the native renderer reads are listed, so every one visibly moves.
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
  p('contentScale', 'Size', 'Transform', 0.1, 3, 0.01, 1),
  p('panX', 'Pan X', 'Transform', -1, 1, 0.01, 0),
  p('panY', 'Pan Y', 'Transform', -1, 1, 0.01, 0),
  p('rotateX', 'Tilt X', 'Transform', -180, 180, 1, 0),
  p('rotateY', 'Tilt Y', 'Transform', -180, 180, 1, 0),
  p('rotateZ', 'Turn', 'Transform', -180, 180, 1, 0),
  p('extrudeDepth', '3D depth', '3D', 0, 120, 1, 24),
  p('bevelSize', 'Bevel', '3D', 0, 10, 0.1, 2),
  p('cameraFov', 'Lens', '3D', 15, 100, 1, 45),
  p('materialMetalness', 'Metal', 'Material', 0, 1, 0.01, 0.4),
  p('materialRoughness', 'Roughness', 'Material', 0, 1, 0.01, 0.2),
  p('iridescence', 'Iridescence', 'Material', 0, 1, 0.01, 0.8),
  p('lightIntensity', 'Light', 'Material', 0, 3, 0.01, 1),
  p('outlineThickness', 'Outline', 'Look', 0, 20, 0.1, 2),
  p('monochromeHue', 'Hue', 'Look', 0, 360, 1, 190),
  p('gradientAngle', 'Gradient angle', 'Look', 0, 360, 1, 0),
  p('glowIntensity', 'Glow', 'Look', 0, 3, 0.01, 1),
  p('glowSize', 'Glow size', 'Look', 0, 60, 0.5, 12),
  p('bloomStrength', 'Bloom', 'Look', 0, 3, 0.01, 0),
  p('chromatic', 'Colour split', 'Look', 0, 1, 0.01, 0),
  p('vignette', 'Vignette', 'Look', 0, 1, 0.01, 0),
  p('breatheAmount', 'Breathe', 'Motion', 0, 1, 0.01, 0.2),
  p('floatAmount', 'Float', 'Motion', 0, 1, 0.01, 0),
  p('warpAmount', 'Warp', 'Motion', 0, 1, 0.01, 0),
  p('rotateSpeedY', 'Spin', 'Motion', -2, 2, 0.01, 0),
  p('echoOpacity', 'Echo', 'Motion', 0, 1, 0.01, 0.25),
];
