// Ghost Arcade Pro for iPad: drives the pro workspace like a person would and checks the saved set
// after each step. Starts its own Vite server for the Pro edition (VITE_GA_EDITION=ipad-pro) and
// uses Chrome through Playwright, at the 11-inch iPad Pro's landscape size unless SIZE says otherwise.
//   PLAYWRIGHT_MODULE=/path/to/node_modules/playwright/index.mjs node scripts/ipad-pro-workspace-smoke.mjs
// Optional: SIZE=1376x1032  URL=http://127.0.0.1:1422/native-mobile.html (skip the server)  SHOTS=<folder>
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const [W, H] = (process.env.SIZE || '1194x834').split('x').map(Number);
const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

let server = null;
let url = process.env.URL;
if (!url) {
  process.env.VITE_GA_EDITION = 'ipad-pro';
  const { createServer } = await import('vite');
  server = await createServer({
    configFile: join(root, 'vite.config.native-mobile.ts'),
    cacheDir: mkdtempSync(join(tmpdir(), 'ga-pro-vite-')),
    server: { port: 0, strictPort: false, host: '127.0.0.1' },
    logLevel: 'error',
  });
  await server.listen();
  url = `http://127.0.0.1:${server.httpServer.address().port}/native-mobile.html`;
}

const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' });
const page = await browser.newPage({ viewport: { width: W, height: H }, hasTouch: true });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const saved = async () => { await page.waitForTimeout(650); return page.evaluate(() => JSON.parse(localStorage.getItem('ga-mobile-studio-v1') || 'null')); };
const shot = async (name) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) }); };
const step = (name) => console.log(`· ${name}`);
const basis = { width: 1920, height: 1080 };
/** Where surface `i`'s outline sits on the screen, and the box of the picture. */
const outline = (i) => page.locator('.mapping-canvas svg.lines polygon').nth(i).boundingBox();
const frame = () => page.locator('.pro-frame').boundingBox();
/** A row of the surfaces list; in portrait the list slides in first. */
const row = async (i) => {
  if ((await page.locator('.pro-studio').getAttribute('data-orient')) === 'portrait' && !(await page.locator('.pro-studio.side-open').count()))
    await page.getByRole('button', { name: 'Surfaces', exact: true }).click();
  return page.locator(`[data-surface-row="${i}"] .pick`);
};
const closeSide = async () => { if (await page.locator('.pro-studio.side-open').count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(350); } };
const field = async (axis) => Number(await page.getByRole('spinbutton').nth(axis === 'x' ? 0 : 1).inputValue());

try {
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForSelector('.pro-studio', { timeout: 20000 });
  await page.waitForTimeout(2500);
  // The first run offers the tour over the workspace: skip it, as a person who knows the app would.
  const skipTour = page.getByRole('button', { name: 'Jump straight in' });
  if (await skipTour.count()) { await skipTour.click(); await page.waitForTimeout(400); }
  step('the Pro build opens on the pro workspace, in Map');
  assert.equal(await page.locator('.pro-studio').getAttribute('data-view'), 'map');
  let show = await saved();
  assert.ok(show.surfaces.length >= 2, 'the first run opens the mapping demo with surfaces');
  await shot('01-map');

  step('drag a visual from the library onto surface 2');
  const tile = page.locator('.lib-row .lib-cell').nth(2);
  const tileName = (await tile.locator('.name').textContent()).trim();
  const t = await tile.boundingBox();
  const target = await outline(1);
  await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2);
  await page.mouse.down();
  for (let k = 1; k <= 12; k++) await page.mouse.move(t.x + t.width / 2 + ((target.x + target.width / 2 - t.x - t.width / 2) * k) / 12, t.y + t.height / 2 + ((target.y + target.height / 2 - t.y - t.height / 2) * k) / 12);
  assert.equal(await page.locator('.pro-drag').count(), 1, 'the tile follows the pointer');
  await page.mouse.up();
  show = await saved();
  const clip = show.clips.find((c) => c.id === show.surfaces[1].clipId);
  assert.equal(clip?.name, tileName, 'surface 2 now plays the dropped visual');
  await shot('02-dropped');

  step('select surface 1 in the list and drag its top-left corner on the canvas');
  await (await row(0)).click();
  await closeSide();
  const x0 = await field('x'), y0 = await field('y');
  const f = await frame();
  const corner = { x: f.x + (x0 / basis.width) * f.width, y: f.y + (y0 / basis.height) * f.height };
  await page.mouse.move(corner.x, corner.y);
  await page.mouse.down();
  for (let k = 1; k <= 8; k++) await page.mouse.move(corner.x + 5 * k, corner.y + 2.5 * k);
  await page.mouse.up();
  const dragged = { x: await field('x'), y: await field('y') };
  assert.ok(Math.abs(dragged.x - (x0 + (40 * basis.width) / f.width)) < 4, `corner moved right: ${x0} → ${dragged.x}`);
  assert.ok(Math.abs(dragged.y - (y0 + (20 * basis.height) / f.height)) < 4, `corner moved down: ${y0} → ${dragged.y}`);

  step('keyboard: arrows nudge 1 px, Shift-arrow 10 px, one undo step each');
  await page.locator('.pro-monitor-head').click();
  for (let k = 0; k < 3; k++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowDown');
  assert.ok(Math.abs((await field('x')) - (dragged.x + 3)) < 0.06, 'three 1 px nudges right');
  assert.ok(Math.abs((await field('y')) - (dragged.y + 10)) < 0.06, 'one 10 px nudge down');
  step('Command-Z undoes the last nudge, Shift-Command-Z redoes it');
  await page.keyboard.press('Meta+z');
  assert.ok(Math.abs((await field('y')) - dragged.y) < 0.06, 'undo took the 10 px back');
  await page.keyboard.press('Meta+Shift+z');
  assert.ok(Math.abs((await field('y')) - (dragged.y + 10)) < 0.06, 'redo put it back');

  step('blend: Screen from the full list, in the inspector\'s Mix group');
  await page.locator('.pro-inspector [data-blend-trigger]').first().click();
  await page.locator('[data-blend-picker] [data-blend="screen"]').click();
  await shot('03-blend-sheet');
  await page.locator('[data-blend-done]').click();
  show = await saved();
  assert.equal(show.surfaces[0].blend, 'screen', 'surface 1 blends with Screen');
  assert.equal(await page.locator('.pro-inspector [data-blend-trigger="screen"]').count(), 1, 'the inspector shows Screen');
  await shot('03-blend');

  step('opacity slider in the inspector');
  await page.getByLabel('Surface opacity').fill('0.5');
  show = await saved();
  assert.equal(show.surfaces[0].opacity, 0.5);

  step('a finger held still on a surface opens its menu, and moves nothing');
  {
    const box = await outline(0);
    const c = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const pointsBefore = JSON.stringify((await saved()).surfaces[0].points);
    await page.evaluate(({ c }) => {
      const el = document.querySelector('.mapping-canvas');
      el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: c.x, clientY: c.y, pointerType: 'touch', pointerId: 21, isPrimary: true, buttons: 1 }));
    }, { c });
    await page.waitForTimeout(800);
    assert.equal(await page.locator('.pro-menu').count(), 1, 'the surface menu opens under the finger');
    await page.evaluate(({ c }) => document.querySelector('.mapping-canvas').dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: c.x, clientY: c.y, pointerType: 'touch', pointerId: 21, isPrimary: true })), { c });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    assert.equal(await page.locator('.pro-menu').count(), 0);
    assert.equal(JSON.stringify((await saved()).surfaces[0].points), pointsBefore, 'the hold moved nothing');
  }

  step('right-click a surface row: Duplicate, then Delete removes the copy');
  const before = show.surfaces.length;
  await (await row(0)).click({ button: 'right' });
  assert.equal(await page.locator('.pro-menu').count(), 1, 'the context menu opens');
  await shot('04-menu');
  await page.getByRole('menuitem', { name: /Duplicate/ }).click();
  await closeSide();
  show = await saved();
  assert.equal(show.surfaces.length, before + 1, 'Duplicate adds a surface');
  assert.match(show.surfaces[1].name, / copy$/);
  await page.locator('.pro-monitor-head').click();
  await page.keyboard.press('Backspace');
  show = await saved();
  assert.equal(show.surfaces.length, before, 'Delete removes the selected copy');

  step('Tab selects the next surface; Command-D duplicates it');
  const firstName = await page.locator('.pro-inspector-box h3 .title').textContent();
  await page.keyboard.press('Tab');
  assert.notEqual(await page.locator('.pro-inspector-box h3 .title').textContent(), firstName);
  await page.keyboard.press('Meta+d');
  show = await saved();
  assert.equal(show.surfaces.length, before + 1);
  await page.keyboard.press('Meta+z');
  show = await saved();
  assert.equal(show.surfaces.length, before);

  step('Apple Pencil: the tip is the point (no finger offset), and the resting hand is ignored');
  await (await row(0)).click();
  await closeSide();
  const px = { x: await field('x'), y: await field('y') };
  const g = await frame();
  const at = { x: g.x + (px.x / basis.width) * g.width + 8, y: g.y + (px.y / basis.height) * g.height + 6 };
  await page.evaluate(({ at }) => {
    const el = document.querySelector('.mapping-canvas');
    const fire = (type, x, y, pointerType, pointerId) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerType, pointerId, isPrimary: true, buttons: type === 'pointerup' ? 0 : 1 }));
    fire('pointerdown', at.x, at.y, 'pen', 7);
    fire('pointerdown', at.x - 200, at.y + 120, 'touch', 8); // the palm
    fire('pointermove', at.x + 1, at.y + 1, 'pen', 7);
    fire('pointermove', at.x + 20, at.y + 10, 'pen', 7);
    fire('pointerup', at.x + 20, at.y + 10, 'pen', 7);
    fire('pointerup', at.x - 200, at.y + 120, 'touch', 8);
  }, { at });
  const tip = { x: ((at.x + 20 - g.x) / g.width) * basis.width, y: ((at.y + 10 - g.y) / g.height) * basis.height };
  assert.ok(Math.abs((await field('x')) - tip.x) < 2.5 && Math.abs((await field('y')) - tip.y) < 2.5, 'the corner is under the Pencil tip');

  step('a visual on surface 1: its parameters are listed by name and a change is kept with the clip');
  await page.locator('.lib-row .lib-cell').nth(1).click();
  const params = page.locator('[aria-label="Visual parameters"] .pp-row.slider input[type=range]');
  await params.first().waitFor({ timeout: 15000 });
  assert.ok((await params.count()) >= 6, 'the visual shows its parameters');
  const groups = await page.locator('[aria-label="Visual parameters"] .pp-group h5 span').allTextContents();
  assert.ok(groups.includes('Look') || groups.includes('Main'), `named groups: ${groups.join(', ')}`);
  await params.nth(1).fill(String(await params.nth(1).getAttribute('max')));
  show = await saved();
  const visual = show.clips.find((c) => c.id === show.surfaces[0].clipId);
  assert.ok(visual?.params && Object.keys(visual.params).length, 'the parameter is saved with the clip');

  step('effects on that visual: add two, set the first one\'s opacity, turn the second off');
  for (const fx of ['bloom', 'vignette']) {
    await page.locator('.pro-inspector [aria-label="Effects"] .fx-actions .ga-act').click();
    await page.locator(`[data-effect-browser] [data-effect="${fx}"]`).click();
  }
  await page.getByLabel('Bloom opacity').fill('0.5');
  await page.locator('.pro-inspector .fx-card').nth(1).locator('.fx-on').click();
  show = await saved();
  const chain = show.clips.find((c) => c.id === show.surfaces[0].clipId).effects;
  assert.deepEqual(chain.map((e) => [e.type, e.enabled]), [['bloom', true], ['vignette', false]]);
  assert.equal(chain[0].opacity, 0.5);

  step('a Look, then its edge effects one by one');
  await page.locator('.pro-inspector .look-grid button').nth(2).click();
  show = await saved();
  assert.equal(show.surfaces[0].look?.id, 'comet-chase');
  await page.locator('.pro-inspector .pro-edge .ga-act').first().click();
  show = await saved();
  assert.equal(show.surfaces[0].look?.id, 'stack');
  const before2 = show.surfaces[0].look.stack.length;
  await page.locator('.pro-inspector .pro-edge .ga-act').last().click();
  await page.locator('.pro-inspector .pro-edge .fx-card').last().locator('select').first().selectOption('dashed');
  show = await saved();
  assert.equal(show.surfaces[0].look.stack.length, before2 + 1);
  assert.equal(show.surfaces[0].look.stack.at(-1).stroke.type, 'dashed');
  await shot('05-panels');

  step('holding Command shows the shortcut sheet');
  await page.keyboard.down('Meta');
  await page.waitForTimeout(900);
  assert.equal(await page.locator('.pro-shortcuts').count(), 1);
  await shot('05-shortcuts');
  await page.keyboard.up('Meta');
  assert.equal(await page.locator('.pro-shortcuts').count(), 0);

  step('Command-2 opens Play: the layer\'s parameters and effects are open beside the grid');
  await page.keyboard.press('Meta+2');
  await page.waitForSelector('.pro-decks .clip-row');
  // The layer's parameters are in the left column's Visual box; the compact mixer sits on the right.
  assert.equal(await page.locator('.pro-inspector > .pro-mixer .strip').count(), 5, 'the mixer is at the top of the right column');
  const fader = await page.locator('.pro-mixer .strip:not(.master) .touch-fader').first().boundingBox();
  assert.ok(fader.height - 24 >= 100 && fader.height - 24 <= 180, `fader travel ${fader.height - 24} pt`);
  const layerParams = page.locator('.pro-layer-visual [aria-label="Visual parameters"] .pp-row.slider input[type=range]');
  await layerParams.first().waitFor({ timeout: 15000 });
  await layerParams.first().fill(String(await layerParams.first().getAttribute('min')));
  await page.locator('.pro-clip [aria-label="Effects"] .fx-actions .ga-act').click();
  await page.locator('[data-effect-browser] [data-effect="kaleidoscope"]').click();
  show = await saved();
  assert.ok(show.layers[0].effects.some((e) => e.type === 'kaleidoscope'), 'the effect is on layer 1');

  step('right-click a layer for its menu');
  await page.locator('.pro-decks .row-control').first().click({ button: 'right' });
  assert.equal(await page.locator('.pro-menu').count(), 1);
  await shot('06-play-menu');
  await page.keyboard.press('Escape');

  step('Command-L opens the Library; put a visual on the selected surface');
  await page.keyboard.press('Meta+l');
  await page.locator('.pro-library-grid [role=option]').nth(5).click();
  const name = (await page.locator('.pro-put .chosen strong').textContent()).trim();
  await page.locator('.pro-put button.ga-act').click();
  show = await saved();
  assert.equal(show.clips.find((c) => c.id === show.surfaces[0].clipId)?.name, name);
  await shot('07-library');

  step('Show: open the sample desktop show (file, check, open)');
  await page.keyboard.press('Meta+3');
  assert.equal(await page.locator('.pro-studio').getAttribute('data-view'), 'show');
  await page.getByRole('button', { name: 'Try the sample show' }).click();
  await page.locator('[data-check]').click();
  await page.locator('[data-open-show]:not([disabled])').waitFor({ timeout: 15000 });
  assert.ok((await page.locator('.show-open .items li').count()) >= 4, 'the report lists the desktop items and this iPad\'s');
  await shot('08-show-report');
  await page.locator('[data-open-show]').click();
  await page.locator('.show-open').waitFor({ state: 'detached' });
  show = await saved();
  assert.equal(show.name, 'Harbour Hall · Sample');
  assert.equal(show.surfaces.length, 4);
  assert.equal(show.bpm, 124, 'the set takes the show\'s tempo');

  step('Enter is GO: the timeline plays and cue 1 fires; a hold waits for GO');
  await page.locator('.pro-monitor').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1200);
  assert.match(await page.locator('.pro-status').textContent(), /Show running · Cue 1 of 4/);
  assert.equal(await page.locator('.cue-row.now').getAttribute('data-cue'), '0');
  // Jump into the Build section (a hold) and let it reach its end.
  const lanes = await page.locator('.lane-body').boundingBox();
  await page.mouse.click(lanes.x + lanes.width * (39 / 120), lanes.y + 6);
  await page.locator('[data-go]').filter({ hasText: 'Resume' }).waitFor({ timeout: 5000 });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1500);
  assert.match(await page.locator('.show-section-chip').textContent(), /Drop/);
  assert.equal(await page.locator('.cue-row.now').getAttribute('data-cue'), '1', 'the Drop cue fired at its marker');
  await shot('09-show-running');

  step('a preset by hand, then the lock');
  await page.locator('.preset-grid button', { hasText: 'Outro' }).click();
  show = await saved();
  const lumen = show.clips.find((c) => c.shaderId === 'featured-lumenstrata')?.id;
  await page.waitForTimeout(700);
  assert.equal((await page.evaluate(() => document.querySelector('.preset-grid button.active')?.textContent?.trim())), 'Outro');
  await page.getByRole('button', { name: 'Lock', exact: true }).click();
  await page.keyboard.press('Meta+1');
  assert.equal(await page.locator('.pro-studio').getAttribute('data-view'), 'show', 'locked: the workspace stays on Show');
  assert.ok(await page.locator('.preset-grid button').first().isDisabled());
  await page.getByRole('button', { name: 'Locked', exact: true }).click();
  assert.ok(lumen, 'the sample\'s library shader became a clip');

  assert.deepEqual(errors, [], 'no errors on the page');
  console.log(`ipad-pro workspace smoke: passed at ${W} × ${H}`);
} finally {
  await browser.close();
  await server?.close();
}
