/**
 * Which product this build is. Ghost Arcade Pro and Drostic are the same app;
 * Drostic (built with VITE_FLAVOR=drostic, see scripts/build-drostic.mjs) is
 * presentation first: it opens into a presentation and calls the advanced
 * tools by presenting names. Everything else is shared.
 */
export type AppFlavor = 'ghost-arcade' | 'drostic';

export const APP_FLAVOR: AppFlavor = (import.meta.env?.VITE_FLAVOR === 'drostic' ? 'drostic' : 'ghost-arcade');
export const IS_DROSTIC = APP_FLAVOR === 'drostic';

export const BRAND = IS_DROSTIC
  ? { name: 'Drostic', site: 'https://drostic.com', projectExtension: 'drostic' }
  : { name: 'Ghost Arcade Pro', site: 'https://ghostarcade.live', projectExtension: 'gha' };

/**
 * Drostic's words for the shared interface, swapped in by the interface
 * translator when the language is English (other languages keep their own
 * words). Whole labels only: a word inside a sentence is left as written.
 */
export const DROSTIC_WORDS: Record<string, string> = {
  Mapping: 'Stage',
  'Switch to VJ': 'Switch to Live',
  VJ: 'Live',
  'VJ Mode': 'Live mode',
  'Mapping mode': 'Stage mode',
  'Switch to Mapping': 'Switch to Stage',
  'Switch to mapping (the set keeps playing on the outputs)': 'Switch to Stage (the set keeps playing on the outputs)',
};
