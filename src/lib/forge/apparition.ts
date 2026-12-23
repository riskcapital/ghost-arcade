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
  'forge-eternal-bloom',
  'forge-lumen-flora',
  'forge-tectonic',
  'forge-orrery',
  'forge-lens',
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

/**
 * GPU shader instruments rebuilt as Specters: still saved under their old
 * shader id (projects, presets and clips keep it), now drawn by Apparition
 * and living on Apparition 3D layers. A project saved with one on a GPU
 * Shader layer moves to an Apparition 3D layer when it opens
 * (specters/specterMigration.ts). Plan for the rest:
 * notes/dev-notes/PLAN-gpu-shaders-become-specters-2026-12-20.md.
 */
export const UPGRADED_SPECTER_IDS = ['planet', 'volumetric-balls', 'particle-field', 'gravity-wells', 'ink-cloud', 'smoke-3d', 'flythrough'] as const;

const UPGRADED = new Set<string>(UPGRADED_SPECTER_IDS);

/** True for an old GPU shader id that is now a Specter. */
export function isUpgradedSpecterId(id: string | null | undefined): boolean {
  return UPGRADED.has(String(id ?? '').trim().toLowerCase());
}

/** The GPU layer shader a new GPU Shader layer starts with (Planet is a Specter now). */
export const DEFAULT_GPU_SHADER_ID = 'smoke-riders';

const IDS = new Set<string>(APPARITION_SHADER_IDS);

/** True for a GPU layer shader id the Apparition engine draws. */
export function isApparitionShaderId(id: string | null | undefined): id is ApparitionShaderId {
  return IDS.has(String(id ?? '').trim().toLowerCase());
}

/** What a new Apparition 3D layer starts with. */
export const DEFAULT_APPARITION_SHADER_ID: ApparitionShaderId = 'forge-mill';
