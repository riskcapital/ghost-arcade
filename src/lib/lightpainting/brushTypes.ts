/** Light Paint brush types with their labels (panel and pattern looks). */
import type { LightPaintingBrushType } from '../types';

export const LIGHT_PAINTING_BRUSH_TYPES: { type: LightPaintingBrushType; label: string }[] = [
  { type: 'glow', label: 'Glow' },         { type: 'neon', label: 'Neon' },
  { type: 'flame', label: 'Flame' },       { type: 'electric', label: 'Electric' },
  { type: 'ribbon', label: 'Ribbon' },     { type: 'particle', label: 'Particle' },
  { type: 'smoke', label: 'Smoke' },       { type: 'laser', label: 'Laser' },
  { type: 'calligraphy', label: 'Callig.' }, { type: 'spray', label: 'Spray' },
  { type: 'paintbrush', label: 'Paint' },  { type: 'marker', label: 'Marker' },
  { type: 'watercolor', label: 'Watercolor' },
  { type: 'spiral', label: 'Spiral' },
  { type: 'firefly', label: 'Firefly' },
  { type: 'sap-flow', label: 'Sap flow' },
  { type: 'water', label: 'Water flow' },
  { type: 'galaxy', label: 'Galaxy' },
  { type: 'nebula', label: 'Nebula' },
  { type: 'sparkle', label: 'Sparkle' },
  { type: 'vortex', label: 'Vortex' },
  { type: 'plasma', label: 'Plasma' },
  { type: 'lightning', label: 'Lightning' },
  { type: 'kaleido', label: 'Kaleido' },
  { type: 'ink', label: 'Ink' },
  { type: 'crystal', label: 'Crystal' },
  { type: 'aurora', label: 'Aurora' },
  { type: 'bubbles', label: 'Bubbles' },
  // Native particle brushes — orbiting heads with motion trails,
  // the looks the retired WebGPU compute-particle system had.
  { type: 'orbit', label: 'Orbit' },
  { type: 'helix', label: 'Helix' },
];
