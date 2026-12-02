import { mount } from 'svelte';
import { ARCADE_THEME } from './lib/theming/themes/arcade';
import './lib/mobile/studio/blueScale.css';
import './lib/mobile/studio/theme.css';
import PhoneLaunch from './lib/components/studio/PhoneLaunch.svelte';
import NativeStudioApp from './lib/components/studio/NativeStudioApp.svelte';

// Ghost Arcade Pro for iPad (src/lib/mobile/edition.ts). The comparison is between two constants,
// so the phone app's bundle leaves the pro workspace out entirely.
declare const __GA_EDITION__: string;
const proWorkspace = __GA_EDITION__ === 'ipad-pro' ? (await import('./lib/components/studio/pro/ProWorkspace.svelte')).default : null;

// Reuse the desktop's pure theme definition without importing desktop stores.
for (const [name, value] of Object.entries(ARCADE_THEME.tokens)) {
  const variable = name.replace(/([A-Z0-9])/g, '-$1').toLowerCase();
  document.documentElement.style.setProperty(`--ga-${variable}`, value);
}

document.documentElement.dataset.theme = 'arcade';
if (proWorkspace) document.documentElement.dataset.gaEdition = 'ipad-pro';

// Native shell switches between the saved standalone set and authenticated companion mode.
// Desktop and legacy remote surfaces keep their existing entry points.
try {
  // Pro opens straight into its workspace; the phone app shows the welcome screen, then the studio
  // (straight to the studio for a pairing link).
  if (proWorkspace) mount(NativeStudioApp, { target: document.getElementById('app')!, props: { proWorkspace } });
  else mount(PhoneLaunch, { target: document.getElementById('app')! });
} catch (error) {
  const app = document.getElementById('app')!;
  const message = document.createElement('p');
  message.textContent = `Ghost Arcade could not open: ${error instanceof Error ? error.message : 'Unknown error'}`;
  message.style.cssText = 'padding:32px;color:white;font:16px system-ui';
  app.replaceChildren(message);
} finally {
  document.getElementById('splash')?.remove();
}
