'use strict';

/**
 * Which outputs the render core sends itself, instead of the older paths in
 * the Electron main process: the addon pumps that poll the core at 60 Hz on
 * this thread (Spout / Syphon, NDI) and the hidden slice-atlas window that
 * renders the whole project a second time for the Screen senders.
 *
 * macOS and Windows: the core by default. Each older path stays available
 * for diagnosis, and as the fallback when a core cannot send:
 *   GA_CORE_SYPHON=0 (macOS) / GA_CORE_SPOUT=0 (Windows) the whole-output
 *     sender from the addon (and, with that, the Screen senders below)
 *   GA_CORE_SLICE_SENDERS=0  Screen senders from the slice-atlas window
 *   GA_CORE_NDI=0            NDI from the addon pump
 *   GA_LEGACY_OUTPUT_PUMPS=1 all of the above
 * GA_CORE_NDI_SCREENS=1 sends each NDI Screen's own picture (still opt-in).
 * Linux: the core sends none of these.
 */
function coreOutputGates(platform, env = {}) {
  const coreOs = platform === 'darwin' || platform === 'win32';
  const legacy = env.GA_LEGACY_OUTPUT_PUMPS === '1';
  const textureShareVar = platform === 'darwin' ? 'GA_CORE_SYPHON' : 'GA_CORE_SPOUT';
  const textureShare = coreOs && !legacy && env[textureShareVar] !== '0';
  const sliceSenders = textureShare && env.GA_CORE_SLICE_SENDERS !== '0';
  const ndi = coreOs && !legacy && env.GA_CORE_NDI !== '0';
  const ndiScreens = ndi && env.GA_CORE_NDI_SCREENS === '1';
  return { textureShare, sliceSenders, ndi, ndiScreens };
}

module.exports = { coreOutputGates };
