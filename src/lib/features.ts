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
 * The Apparition engine (Ghost Forge): the looks rendered as lit 3D (letter
 * slabs, 3D lyric looks, 3D line and brush looks). On by default;
 * VITE_APPARITION=0 (or off/false), as a build without the engine would set
 * it, fades those looks out of the pickers, and a layer saved with one draws
 * its flat look instead. The one check every 3D look goes through.
 */
export function apparitionAvailable(): boolean {
  return !['0', 'off', 'false'].includes(String(import.meta.env?.VITE_APPARITION ?? '').toLowerCase());
}
