/**
 * Line styles: the list the pickers show, and a style's settings when a line
 * (or a pattern move's look) switches to it, keeping its colour and width.
 */
import type { LineStroke, LineStrokeType } from './types';
import { LINE_STYLE2 } from './types';

type Rgba = [number, number, number, number];

export const LINE_STROKE_TYPES: { type: LineStrokeType; label: string }[] = [
  { type: 'solid', label: 'Solid' },
  { type: 'dashed', label: 'Dashed' },
  { type: 'dotted', label: 'Dotted' },
  { type: 'glow', label: 'Glow' },
  { type: 'neon', label: 'Neon' },
  { type: 'electric', label: 'Electric' },
  { type: 'fire', label: 'Fire' },
  { type: 'snake', label: 'Snake' },
  { type: 'multiTail', label: 'Multi-tail' },
  { type: 'pulse', label: 'Pulse' },
  { type: 'scanner', label: 'Scanner' },
  { type: 'rainbow', label: 'Rainbow' },
  { type: 'laser', label: 'Laser' },
  { type: 'pipe', label: 'Pipe' },
  ...Object.entries(LINE_STYLE2).map(([type, d]) => ({ type: type as LineStrokeType, label: d.label })),
];

export function strokeLabel(type: string): string {
  return LINE_STROKE_TYPES.find((s) => s.type === type)?.label ?? type;
}

/** `type`'s default settings, with this colour and width. */
export function strokeOfType(type: LineStrokeType, color: Rgba, width: number): LineStroke {
  switch (type) {
    case 'solid': return { type: 'solid', color, width, cap: 'round', join: 'round' };
    case 'dashed': return { type: 'dashed', color, width, dashLength: 0.3, gapLength: 0.2, animated: true, animationSpeed: 1 };
    case 'dotted': return { type: 'dotted', color, width, dotSize: 0.1, spacing: 0.15, animated: false, animationSpeed: 1 };
    case 'glow': return { type: 'glow', color, width, glowSize: 15, glowIntensity: 1, pulseSpeed: 0 };
    case 'neon': return { type: 'neon', color, width, glowSize: 20, flickerSpeed: 0.5, flickerIntensity: 0.3 };
    case 'electric': return { type: 'electric', color, width, arcIntensity: 1, speed: 1, branches: 3 };
    case 'fire': return { type: 'fire', color: [1, 0.4, 0, 1], width, intensity: 1, speed: 1 };
    case 'snake': return { type: 'snake', color, width, length: 0.5, speed: 1, tailFade: true, headGlow: true, bidirectional: false, snakeCount: 1 };
    case 'multiTail': return { type: 'multiTail', color, width, tailCount: 3, tailLength: 0.3, spacing: 0.2, speed: 1, tailFade: true, headGlow: true, colorShift: false, colorShiftAmount: 0.1 };
    case 'pulse': return { type: 'pulse', color, width, pulseCount: 5, speed: 1, fadeLength: 0.2, direction: 'forward' };
    case 'scanner': return { type: 'scanner', color, width, beamWidth: 0.1, speed: 1, trail: 0.3 };
    case 'rainbow': return { type: 'rainbow', width, saturation: 1, brightness: 1, speed: 0.5, segments: 6 };
    case 'laser': return { type: 'laser', color, width, intensity: 1.5, scatter: 0.3, flicker: 0.1 };
    case 'pipe': return { type: 'pipe', color, width, depth: 0.5, edgeLight: 1, edgeLightColor: [1, 1, 1, 0.5], specular: 0.5, roughness: 0.3 };
    default:
      return LINE_STYLE2[type]
        ? ({ type, color, width, ...LINE_STYLE2[type].defaults } as LineStroke)
        : { type: 'solid', color, width, cap: 'round', join: 'round' };
  }
}
