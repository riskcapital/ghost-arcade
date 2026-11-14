// Which app this web build is.
//
// One web codebase builds two App Store apps:
//   - 'phone': "Ghost Arcade", the universal iPhone + iPad app, with the layouts in studio/layout.ts.
//   - 'ipad-pro': "Ghost Arcade Pro for iPad", iPad only, which adds the pro workspace.
//
// The build decides, nothing else: `VITE_GA_EDITION=ipad-pro` when Vite builds the bundle
// (vite.config.native-mobile.ts turns it into the constant __GA_EDITION__). Anything missing or
// unknown is the phone app, so a plain `npm run build:native-mobile` is exactly the phone app.

export type Edition = 'phone' | 'ipad-pro';

declare const __GA_EDITION__: string | undefined;

/** The edition named by a build flag; anything else is the phone app. */
export function parseEdition(value: unknown): Edition {
  return typeof value === 'string' && value.trim().toLowerCase() === 'ipad-pro' ? 'ipad-pro' : 'phone';
}

/** The edition of this bundle. */
export const EDITION: Edition = parseEdition(typeof __GA_EDITION__ === 'string' ? __GA_EDITION__ : undefined);

/** The App Store name of each edition, for the few places that say which app this is. */
export const EDITION_NAME: Record<Edition, string> = { phone: 'Ghost Arcade', 'ipad-pro': 'Ghost Arcade Pro' };

/**
 * The pro workspace needs this much window. An iPad in either orientation has it (the narrowest,
 * iPad mini portrait, is 744 pt); a narrow Split View or Stage Manager window falls back to the
 * phone layouts, which already work at any size.
 */
export const PRO_MIN_WIDTH = 700;
export const PRO_MIN_HEIGHT = 560;

/** True when this edition draws the pro workspace in a window of this size. */
export function usesProWorkspace(edition: Edition, width: number, height: number): boolean {
  return edition === 'ipad-pro' && width >= PRO_MIN_WIDTH && height >= PRO_MIN_HEIGHT;
}

/**
 * Features that differ between the apps. Phone audio needs the screen-broadcast extension, which
 * only the phone app carries so far.
 */
export function editionFeatures(edition: Edition): { phoneAudio: boolean } {
  return { phoneAudio: edition !== 'ipad-pro' };
}
