/**
 * The text fields control lines, keyframes, Timeline lanes and MIDI can
 * drive, as `text:<path>` keys (see keyframes/applyParamOverrides.ts).
 * Paths are dot paths into TextContent.
 */
export interface TextParamDescriptor {
  key: string;
  label: string;
  group: string;
  min: number;
  max: number;
  step: number;
  fallback: number;
}

const p = (key: string, label: string, group: string, min: number, max: number, step: number, fallback: number): TextParamDescriptor =>
  ({ key, label, group, min, max, step, fallback });

export const TEXT_AUTOMATABLE_PARAMS: readonly TextParamDescriptor[] = [
  p('fontSize', 'Size', 'Type', 8, 600, 1, 120),
  p('fontWeight', 'Weight', 'Type', 100, 900, 100, 700),
  p('letterSpacing', 'Letter spacing', 'Type', -20, 120, 1, 0),
  p('lineHeight', 'Line height', 'Type', 0.5, 3, 0.05, 1.2),
  p('strokeWidth', 'Outline width', 'Look', 0, 20, 0.5, 0),
  p('shadowBlur', 'Shadow blur', 'Look', 0, 50, 1, 0),
  p('shadowOffsetX', 'Shadow X', 'Look', -30, 30, 1, 0),
  p('shadowOffsetY', 'Shadow Y', 'Look', -30, 30, 1, 0),
  p('animation.speed', 'Motion speed', 'Motion', 0.05, 5, 0.05, 1),
  p('animation.intensity', 'Motion amount', 'Motion', 0, 1, 0.01, 0.5),
  p('animation.staggerDelay', 'Letter delay', 'Motion', 0, 0.5, 0.01, 0.05),
  p('animation.audioReact', 'Sound reaction', 'Motion', 0, 1, 0.01, 0),
  p('extrudeDepth', '3D depth', '3D', 0, 100, 1, 20),
  p('rotateX', 'Tilt X', '3D', -90, 90, 1, 0),
  p('rotateY', 'Tilt Y', '3D', -90, 90, 1, 0),
  p('rotateZ', 'Turn', '3D', -180, 180, 1, 0),
  p('lightAngle', 'Light angle', '3D', 0, 360, 1, 45),
  p('bevelSize', 'Bevel', '3D', 0, 10, 0.5, 0),
  p('highlight.dim', 'Words to come', 'Lyric highlight', 0, 1, 0.05, 0.4),
  // A lyric look (no effect while the text has none, or Classic).
  p('lyricLook.punch', 'Punch', 'Lyric look', 0, 1, 0.01, 0.4),
  p('lyricLook.glow', 'Glow', 'Lyric look', 0, 1, 0.01, 0.4),
  p('lyricLook.sparks', 'Sparks', 'Lyric look', 0, 1, 0.01, 0),
  p('lyricLook.drift', 'Drift', 'Lyric look', 0, 1, 0.01, 0.15),
  p('lyricLook.activeAmount', 'Sung word', 'Lyric look', 0, 1, 0.01, 0.6),
  p('lyricLook.revealLength', 'In length', 'Lyric look', 0.08, 1.2, 0.01, 0.32),
  p('lyricLook.exitLength', 'Out length', 'Lyric look', 0.08, 1.5, 0.01, 0.36),
  p('lyricLook.varA', 'Variation A', 'Lyric look', 0, 1, 0.01, 0.5),
  p('lyricLook.varB', 'Variation B', 'Lyric look', 0, 1, 0.01, 0.5),
];

/** A dot path's number in an object, or undefined. */
export function readTextParam(content: unknown, path: string): number | undefined {
  let at: unknown = content;
  for (const part of path.split('.')) {
    if (!at || typeof at !== 'object') return undefined;
    at = (at as Record<string, unknown>)[part];
  }
  return typeof at === 'number' && Number.isFinite(at) ? at : undefined;
}
