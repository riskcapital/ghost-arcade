// The standalone studio's main screens, sheets and dialogs, and how to reach each from a fresh
// start with Playwright. Used by mobile-touch-targets.mjs.
export const tap = (page, name) => page.getByRole('button', { name, exact: true }).first().click();
export const closeDialogs = (page) => page.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()));
export const SCREENS = {
  map: async () => {},
  perform: async (page) => tap(page, 'Perform'),
  'perform-coach-closed': async (page) => { await tap(page, 'Perform'); const close = page.getByRole('button', { name: 'Close getting started tips' }); if (await close.count()) await close.first().click(); },
  'tempo-audio': async (page) => { await tap(page, 'Perform'); await page.locator('[data-audio-input]').click(); },
  'autopilot-settings': async (page) => { await tap(page, 'Perform'); await tap(page, 'Autopilot settings'); },
  mixer: async (page) => { await tap(page, 'Perform'); await tap(page, 'Mix'); },
  'controls-source': async (page) => { await tap(page, 'Perform'); await tap(page, 'Ctrls'); },
  'controls-effects': async (page) => { await tap(page, 'Perform'); await tap(page, 'Ctrls'); await tap(page, 'FX'); },
  'effect-browser': async (page) => { await tap(page, 'Perform'); await tap(page, 'Ctrls'); await tap(page, 'FX'); await page.locator('[data-add-effect]').click(); },
  'clip-picker': async (page) => { await tap(page, 'Perform'); await page.getByRole('button', { name: /^Add clip to row 1 column/ }).first().click(); },
  flux: async (page) => tap(page, 'Flux'),
  studio: async (page) => tap(page, 'Studio'),
  tools: async (page) => tap(page, 'Tools'),
  calibration: async (page) => { await tap(page, 'Tools'); await page.getByRole('button', { name: /Projector calibration/ }).click(); },
  settings: async (page) => tap(page, 'Set settings'),
  output: async (page) => tap(page, 'Output settings'),
  templates: async (page) => page.locator('[data-open-templates]').click(),
  'map-paint': async (page) => tap(page, 'Paint'),
  'map-add-surface': async (page) => tap(page, 'Add surface'),
  record: async (page) => { await tap(page, 'Perform'); await page.locator('[data-record]').click(); },
  'controls-playback': async (page) => { await tap(page, 'Perform'); await tap(page, 'Ctrls'); await page.locator('.transport-card > summary').click(); },
  'dual-decks': async (page) => { await tap(page, 'Perform'); await tap(page, 'A/B decks'); },
  'mixer-dual': async (page) => { await tap(page, 'Perform'); await tap(page, 'A/B decks'); await tap(page, 'Mix'); },
  'studio-effects': async (page) => { await tap(page, 'Studio'); await tap(page, 'Effects'); },
  'studio-objects': async (page) => { await tap(page, 'Studio'); await tap(page, 'Objects'); },
  'studio-setup': async (page) => { await tap(page, 'Studio'); await tap(page, 'Setup'); },
  'tools-privacy': async (page) => { await tap(page, 'Tools'); await page.locator('.privacy > summary').click(); },
  'block-menu': async (page) => { await tap(page, 'Perform'); await page.locator('.block-tab.active').first().click(); },
};


// Ghost Arcade Pro for iPad (EDITION=ipad-pro): the pro workspace's views, tabs, menus and sheets.
/** In portrait the side panel slides in; wait until it is all the way in. */
const proSide = async (page, name) => {
  if ((await page.locator('.pro-studio').getAttribute('data-orient')) !== 'portrait') return;
  await tap(page, name);
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.pro-left')).transform === 'none');
};
const proList = (page) => proSide(page, 'Surfaces');
export const PRO_SCREENS = {
  'pro-map': async () => {},
  // The inspector's groups are always open: scroll it (or, in portrait, both of its columns) to the end.
  'pro-map-inspector-end': async (page) => page.evaluate(() => document.querySelectorAll('.pro-inspector, .pro-inspector .insp-col, .pro-content-box > .ga-section-body').forEach((el) => (el.scrollTop = el.scrollHeight))),
  'pro-map-edge-effects': async (page) => {
    await page.locator('.pro-inspector .look-grid button').first().click();
    await page.locator('.pro-inspector .pro-edge .ga-act').first().click();
    await page.locator('.pro-inspector .pro-edge').scrollIntoViewIfNeeded();
  },
  'pro-map-effects': async (page) => {
    await page.locator('.lib-row .lib-cell').nth(1).click();
    await page.locator('.pro-inspector [aria-label="Effects"] .fx-actions .ga-act').click();
    await page.locator('[data-effect-browser] [data-effect="bloom"]').click();
    await page.locator('.pro-inspector .fx-card').first().scrollIntoViewIfNeeded();
  },
  'pro-map-list': proList,
  'pro-map-add': async (page) => { await proList(page); await page.locator('.pro-surfaces button[aria-label="Add surface"]').click(); },
  'pro-surface-menu': async (page) => { await proList(page); await page.locator('[data-surface-row="0"] .pick').click({ button: 'right' }); },
  'pro-tempo': async (page) => page.locator('.pro-bpm').click(),
  'pro-shortcuts': async (page) => page.keyboard.press('?'),
  'pro-play': async (page) => tap(page, 'Play'),
  'pro-play-fx': async (page) => {
    await tap(page, 'Play');
    await page.locator('.pro-clip [aria-label="Effects"] .fx-actions .ga-act').click();
    await page.locator('[data-effect-browser] [data-effect="kaleidoscope"]').click();
    await page.evaluate(() => document.querySelectorAll('.pro-inspector, .pro-inspector .insp-col, .pro-clip > .ga-section-body').forEach((el) => (el.scrollTop = el.scrollHeight)));
  },
  // The mixer sits at the top of Play's right column; the layer box under it scrolls to its end.
  'pro-play-mixer': async (page) => { await tap(page, 'Play'); await page.locator('.pro-clip > .ga-section-body').evaluate((el) => (el.scrollTop = el.scrollHeight)); },
  'pro-play-visual': async (page) => { await tap(page, 'Play'); await page.locator('.pro-layer-visual > .ga-section-body').evaluate((el) => (el.scrollTop = el.scrollHeight)); },
  'pro-library': async (page) => tap(page, 'Library'),
  'pro-library-voices': async (page) => {
    await tap(page, 'Library');
    await proSide(page, 'Sources');
    await page.locator('.pro-left').getByRole('tab', { name: /Audio voices/ }).click();
  },
  'pro-show': async (page) => tap(page, 'Show'),
  // Open a desktop show: the sample, checked, on its report.
  'pro-show-report': async (page) => {
    await tap(page, 'Show');
    await tap(page, 'Try the sample show');
    await page.locator('[data-check]').click();
    await page.locator('[data-open-show]:not([disabled])').waitFor();
  },
  'pro-show-running': async (page) => {
    await tap(page, 'Show');
    await tap(page, 'Try the sample show');
    await page.locator('[data-check]').click();
    await page.locator('[data-open-show]:not([disabled])').click();
    await page.locator('[data-go]').click();
  },
  'pro-desktop-link': async (page) => {
    await page.locator('.pro-link').click();
    await page.getByLabel('Pairing link').fill('http://192.168.1.20:5173/?pair=ABCD-1234-EFGH&ws=9001');
  },
  'pro-desktop-map': async (page) => {
    // Linked to a desktop that answers nothing: the editor still opens on its (empty) layers.
    await page.evaluate(async () => { const m = await import('/src/lib/mobile/studio/pro/desktopLink.svelte.ts'); m.desktopLink.state = 'linked'; m.desktopLink.host = '192.168.1.20'; });
    await page.getByRole('button', { name: 'Edit the desktop' }).click();
  },
  'pro-paint-home': async (page) => {
    await page.locator('[data-open-paint]').click();
  },
  'pro-paint-studio': async (page) => {
    await page.locator('[data-open-paint]').click();
    await page.getByRole('button', { name: 'Try the sample' }).click();
    await page.locator('.paint-canvas canvas').waitFor();
  },
  'pro-paint-brushes': async (page) => {
    await page.locator('[data-open-paint]').click();
    await page.getByRole('button', { name: 'Try the sample' }).click();
    await page.locator('.paint-top button[aria-expanded]').nth(0).click();
  },
  'pro-paint-export': async (page) => {
    await page.locator('[data-open-paint]').click();
    await page.getByRole('button', { name: 'Try the sample' }).click();
    await page.locator('[data-paint-export]').click();
  },
  'pro-paint-layers': async (page) => {
    await page.locator('[data-open-paint]').click();
    await page.getByRole('button', { name: 'Try the sample' }).click();
    await page.locator('.paint-top button[aria-expanded]').nth(3).click();
  },
  'pro-paint-brush-settings': async (page) => {
    await page.locator('[data-open-paint]').click();
    await page.getByRole('button', { name: 'Try the sample' }).click();
    await page.locator('.paint-top button[aria-expanded]').nth(0).click();
    await page.locator('.settings-open').click();
    await page.locator('.stroke-preview.big').waitFor();
  },
  'pro-paint-select': async (page) => {
    await page.locator('[data-open-paint]').click();
    await page.getByRole('button', { name: 'Try the sample' }).click();
    await page.getByRole('button', { name: 'Select and move strokes' }).click();
    await page.locator('.sel-bar button', { hasText: 'Select all' }).click();
  },
  // A Pencil squeeze (Show contextual palette): the quick palette beside the tip.
  'pro-paint-palette': async (page) => {
    await page.locator('[data-open-paint]').click();
    await page.getByRole('button', { name: 'Try the sample' }).click();
    await page.locator('.paint-canvas canvas').waitFor();
    await page.waitForTimeout(1200);
    await page.evaluate(async () => (await import('/src/lib/mobile/studio/pro/proNative.ts')).dispatchPencil({ kind: 'squeeze', action: 'showContextualPalette', x: 500, y: 300 }));
    await page.locator('.qp').waitFor();
  },
  'pro-paint-reference': async (page) => {
    await page.locator('[data-open-paint]').click();
    await page.getByRole('button', { name: 'Try the sample' }).click();
    await page.locator('.paint-top button[aria-expanded]').nth(3).click();
    // A made-up stage photo: a floor, a back wall, two truss towers.
    await page.evaluate(async () => {
      const c = document.createElement('canvas'); c.width = 1600; c.height = 900;
      const x = c.getContext('2d');
      const g = x.createLinearGradient(0, 0, 0, 900); g.addColorStop(0, '#2a3140'); g.addColorStop(1, '#6b5a48');
      x.fillStyle = g; x.fillRect(0, 0, 1600, 900);
      x.fillStyle = '#c9c2b6'; x.fillRect(260, 160, 1080, 520);
      x.fillStyle = '#3b332b'; x.fillRect(0, 680, 1600, 220);
      x.strokeStyle = '#9aa3ad'; x.lineWidth = 14; for (const tx of [180, 1400]) { x.strokeRect(tx, 80, 40, 600); }
      const b = await new Promise((r) => c.toBlob(r, 'image/png'));
      const dt = new DataTransfer(); dt.items.add(new File([b], 'stage.png', { type: 'image/png' }));
      const input = document.querySelector('.ref-block input[type=file]');
      input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.locator('.paint-ref').waitFor();
  },
};
