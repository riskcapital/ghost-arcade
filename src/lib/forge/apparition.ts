import { INK_IDS } from './inkIds';
import { REEL_IDS } from './particleForms';
import { CHOREO_IDS } from './choreographIds';

/**
 * Apparition: the name people see for the core's real-time 3D engine
 * (native-renderer/src/ghost_forge). Only the words changed. The persisted
 * ids stay as they were so every saved project opens unchanged:
 *   - shader ids `forge-*` on GPU layers,
 *   - the `forge` native graph kind and its `params.forge` scene key,
 *   - the Splat layer's `forgeMode` / `forge*` fields.
 */

/** The engine's name in the interface. */
export const APPARITION = 'Apparition';

/** The GPU shader browser tab and tile line for the engine's 3D systems. */
export const APPARITION_CATEGORY = 'Apparition 3D';

/** The persisted shader ids of the engine's systems, in picker order. */
export const APPARITION_SHADER_IDS = [
  'forge-mill',
  'forge-loom',
  'forge-bloom',
  'forge-tectonic',
  'forge-orrery',
  'forge-mercurial',
  ...REEL_IDS,
  ...CHOREO_IDS,
  ...INK_IDS,
  'forge-matter',
  'forge-sculpture',
  'forge-room',
  // New with Apparition: several systems in one layer (apparitionStage.ts).
  'apparition-stage',
] as const;

export type ApparitionShaderId = typeof APPARITION_SHADER_IDS[number];

const IDS = new Set<string>(APPARITION_SHADER_IDS);

/** True for a GPU layer shader id the Apparition engine draws. */
export function isApparitionShaderId(id: string | null | undefined): id is ApparitionShaderId {
  return IDS.has(String(id ?? '').trim().toLowerCase());
}

/** What a new Apparition 3D layer starts with. */
export const DEFAULT_APPARITION_SHADER_ID: ApparitionShaderId = 'forge-mill';
