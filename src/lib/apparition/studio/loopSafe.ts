/**
 * Which Studio graphs can export an exact Perfect Loop.
 *
 * A node is loop-exact when every moving term it writes goes through the
 * prelude's loop-safe time (`loopSpin`, `loopCount`, `loopBeats`), so with a
 * loop period set it returns exactly to its first frame. Looks, lights,
 * cameras (the forge snaps their motion) and controls hold no time of their
 * own. Anything else (Goo and other simulations, motion capture, nodes with
 * free-running clocks) makes the graph blended: the export crossfades the seam.
 */
import type { ApparitionGraph } from './graph';

export const LOOP_EXACT_TYPES = new Set([
  'v3-sun-eater', 'v3-glasswing', 'v3-red-crossing', 'v3-soft-signal', 'eternalBloom', 'lumenFlora',
  // Forms and looks written on loop-safe time.
  'phasePod', 'glowChase', 'phaseCells', 'phaseGeometry', 'phaseCity', 'orbitFold', 'splitLattice', 'emberStream',
  // Surfaces, dressing, light, camera, sky and controls.
  'pbrMetal', 'surface', 'materialLayer', 'clothMaterial', 'transform', 'dressForm', 'output', 'camera', 'spotlight', 'rimLight', 'areaLight',
  'environment', 'physicalSky', 'lightingRig', 'hairFur', 'artMedium', 'opticalLens', 'crownLens', 'smoke', 'stageSurface',
  'expose', 'colorControl', 'midiCc', 'menuControl', 'toggleControl', 'audioBands', 'practicalLamp',
]);

/** True when every node that reaches the Output is loop-exact. */
export function exactLoopGraph(g: ApparitionGraph): boolean {
  const out = g.nodes.find((n) => n.type === 'output');
  if (!out) return false;
  const live = new Set([out.id]);
  for (const id of live) for (const w of g.wires) if (w.to.node === id) live.add(w.from.node);
  return g.nodes.filter((n) => live.has(n.id)).every((n) =>
    LOOP_EXACT_TYPES.has(n.type) && !(n.type === 'stageSurface' && Number(n.values.spin ?? 0) !== 0));
}
