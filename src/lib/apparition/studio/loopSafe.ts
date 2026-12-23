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
  // Frontier 3D GPU generators (100% loopSpin-driven).
  'fractal3d', 'terrainOcean', 'organicGrowth', 'seaAnemone', 'lightPaint3d', 'lightPaintParticles',
  // Forms and looks written on loop-safe time (`loopSpin`, `loopCount`, `loopBeats`).
  'phasePod', 'glowChase', 'phaseCells', 'phaseGeometry', 'phaseCity', 'orbitFold', 'splitLattice', 'emberStream',
  // 3D Creator procedural forms (all upgraded to `loopSpin` / `loopCount` or static geometry).
  'ribbonArray', 'catenary', 'petals', 'helix', 'mirrorOrbs', 'peelFoils', 'whorl',
  'blockGrid', 'blockRing', 'blockPassage', 'torusKnot', 'attractor', 'monolithArray',
  'gimbalRings', 'archStrings', 'needles', 'faultSlabs',
  // Boolean SDF forms & domain warps (upgraded to `loopSpin` / circular loop drift).
  'sdfShape', 'sdfBoolean', 'sdfWarp', 'sdfScatter', 'sdfSurface',
  // Loop-exact deformers & modifiers.
  'anchor', 'curl', 'standingWave', 'radialWave', 'twist', 'bend', 'radialClone', 'shatter',
  'perimeterLock', 'gravity', 'fieldRepel', 'vortex', 'noiseDisplace', 'taper', 'kickBurst',
  'pluck', 'counterRotate', 'scatter', 'combineForms',
  // Media forms & loop-safe particle field blocks (stateful boids/fluid/gravity stay excluded).
  'mediaForm', 'particleField', 'pointSet', 'pFlow', 'pSwirl', 'pAtoms', 'pCoat', 'pGlass', 'pMirror', 'pNuclei', 'pPalette', 'pMatter',
  'pGrains', 'pSpheres', 'pWires', 'pConnectors', 'pPuffs',
  // Surfaces, dressing, light, camera, sky, optics, static warp and controls.
  'pbrMetal', 'surface', 'materialLayer', 'clothMaterial', 'coating', 'transform', 'dressForm', 'output',
  'camera', 'spotlight', 'rimLight', 'areaLight', 'environment', 'physicalSky', 'skydome', 'lightingRig',
  'hairFur', 'artMedium', 'opticalLens', 'crownLens', 'matterSystem', 'nrcGi', 'smoke', 'stageSurface', 'warp',
  'expose', 'colorControl', 'midiCc', 'menuControl', 'toggleControl', 'audioBands', 'practicalLamp',
]);

/** True when every node that reaches the Output is loop-exact. */
export function exactLoopGraph(g: ApparitionGraph): boolean {
  const out = g.nodes.find((n) => n.type === 'output');
  if (!out) return false;
  const live = new Set([out.id]);
  for (const id of live) for (const w of g.wires) if (w.to.node === id) live.add(w.from.node);
  return g.nodes.filter((n) => live.has(n.id)).every((n) => {
    if (!LOOP_EXACT_TYPES.has(n.type)) return false;
    if (n.type === 'stageSurface' && Number(n.values.spin ?? 0) !== 0) return false;
    if (n.type === 'warp' && Number(n.values.speed ?? 0) !== 0) return false;
    if (n.type === 'scatter' && String(n.values.layout ?? '') === 'dancer') return false;
    if (n.type === 'mediaForm' && String(n.values.kind ?? 'text') !== 'text' && Number(n.values.spin ?? 0) !== 0) return false;
    return true;
  });
}
