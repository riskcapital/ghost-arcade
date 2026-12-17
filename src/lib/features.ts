/**
 * Build-time feature switches. Set in the environment when Vite builds (or
 * runs). Audio Lab and Analog Synth are no longer build switches: they ship
 * in every build and unlock with a licence or trial (lib/addons).
 */

/**
 * The Interactive feature: Interactive and Interactive 3D layers in Add
 * layer, their layer panels, the Interactive Studio editor and its room-scan
 * Depth mode. On by default; VITE_INTERACTIVE=0 (or off/false) hides its entry
 * points again. Hidden, all of its code stays, and a project saved with
 * Interactive layers opens, plays and saves them as they were.
 */
export function interactiveFeatureEnabled(): boolean {
  return !['0', 'off', 'false'].includes(String(import.meta.env.VITE_INTERACTIVE ?? '').toLowerCase());
}

/**
 * Stage Presenter: presentation decks as layers. On in the Drostic build
 * (VITE_FLAVOR=drostic) and when VITE_PRESENTER=1 (or on/true); off in a
 * Ghost Arcade Pro build until it ships as its own add-on. Off, its entry
 * points are hidden (Add layer, the cue and show "Presentation slide"
 * actions, the deck tools for AI clients), and a project saved with deck
 * layers still opens, plays, presents and saves them as they were.
 */
export function presenterFeatureEnabled(): boolean {
  const env = import.meta.env ?? {};
  if (env.VITE_FLAVOR === 'drostic') return true;
  return ['1', 'on', 'true'].includes(String(env.VITE_PRESENTER ?? '').toLowerCase());
}

/**
 * Whether this build draws with Apparition (the native 3D engine). One
 * check for every look that uses it: where it is false (a build without
 * it, `VITE_APPARITION=off`), those looks are faded out and the layer's
 * other looks carry on. Nothing else depends on a mode.
 */
export function apparitionAvailable(): boolean {
  const env = (import.meta as { env?: Record<string, unknown> }).env ?? {};
  return !['0', 'off', 'false'].includes(String(env.VITE_APPARITION ?? '').toLowerCase());
}
