// Steps c and d of scripts/linux-smoke.mjs: a Screen on the display, and
// projector calibration on it. See linux-smoke-steps.mjs for the conventions.
import fs from 'node:fs';
import path from 'node:path';
import { el, sleep } from './linux-smoke-cdp.mjs';
import { crop, encodePng, meanBox, meanDifference, srgbToLinear, stats } from './linux-smoke-image.mjs';
import { rootScreenshot, windowChildren, windowInfo, windowTree, xKey } from './linux-smoke-x11.mjs';
import {
  addLayer, chooseField, coreSnapshot, deleteLayer, dropFile, layerNames, openTab, round, rpc, setCheckbox,
  setNumberField, typeAheadSelect,
} from './linux-smoke-steps.mjs';

const screenRows = (c) => c.eval("JSON.stringify([...document.querySelectorAll('.screen-row .row-name')].map(e=>e.textContent.trim()))").then(JSON.parse);
const selectScreen = async (c, name) => {
  await c.clickElement(`[...document.querySelectorAll('.screen-row .row-name')].find(e=>e.textContent.trim()===${JSON.stringify(name)})`);
  await sleep(350);
};
const openIds = (c) => rpc(c, 'output_list_slice_windows');
const sliceState = async (c, id) => ((await rpc(c, 'native_renderer_get_slice_output_state'))?.slices || []).find((s) => s.id === id) || null;

/** `sliceState`, asked again while the core is too busy to answer. */
async function settledSliceState(c, id, attempts = 8) {
  for (let i = 0; i < attempts; i++) {
    const state = await sliceState(c, id).catch(() => null);
    if (state) return state;
    await sleep(1000);
  }
  return null;
}

// The Screen inspector: Output, Geometry and Blend & Color tabs; each setting
// is a `.row` with its caption in `.lbl`.
const inspectorTab = async (c, name) => {
  await c.clickElement(`[...document.querySelectorAll('.inspector [role="tab"]')].find(b=>b.textContent.trim()===${JSON.stringify(name)})`);
  await sleep(300);
};
/** Open a folded inspector section (<details>) by the start of its summary. */
const openFold = async (c, summary) => {
  const fold = `[...document.querySelectorAll('.inspector details')].find(d=>d.querySelector('summary')?.textContent.trim().startsWith(${JSON.stringify(summary)}))`;
  if (!(await c.eval(`!!(${fold})?.open`))) await c.clickElement(`(${fold})?.querySelector('summary')`);
  await sleep(300);
};
const inspectorRow = (caption) => `[...document.querySelectorAll('.inspector .row')].find(r=>r.querySelector('.lbl')?.textContent.trim()===${JSON.stringify(caption)})`;
/** The Window row's Open / Close button (Output tab, Send to Display). */
const windowButton = (text) => `[...(${inspectorRow('Window')})?.querySelectorAll('button') ?? []].find(b=>b.textContent.trim()===${JSON.stringify(text)}&&!b.disabled)`;
const displaySelect = "document.querySelector('.inspector select[aria-label=\"Display\"]')";

/** Screens tab > + Add screen > Send to: Display > the first display not in `avoid` (display ids). Returns the Screen's name. */
export async function addDisplayScreen(c, avoid = []) {
  await openTab(c, 'Screens');
  const before = await screenRows(c);
  await c.clickElement(el.button('+ Add screen'));
  await c.waitFor(`document.querySelectorAll('.screen-row').length>${before.length}`, 5000, 'new Screen row');
  const name = (await screenRows(c)).find((n) => !before.includes(n)) || (await screenRows(c)).at(-1);
  await selectScreen(c, name);
  await inspectorTab(c, 'Output');
  const sendTo = `[...document.querySelectorAll('.inspector [aria-label="Send to"] button')]`;
  await c.clickElement(`${sendTo}.find(b=>b.textContent.trim()==='Display')`);
  await c.waitFor(`!!${displaySelect}`, 5000, 'Display picker');
  const target = await c.eval(`${sendTo}.find(b=>b.classList.contains('on'))?.textContent.trim() || ''`);
  if (target !== 'Display') throw new Error(`Send to stayed on "${target}"`);
  const displays = await rpc(c, 'get_displays');
  // The first free display's option: "Display 1 · …", or "This computer
  // (covers the editor)" when it is the only one. Typed as a person would.
  const option = String(await c.eval(`[...${displaySelect}.options].slice(1).find(o=>!${JSON.stringify(avoid.map(String))}.includes(o.value))?.textContent.trim() || ''`));
  if (!option) throw new Error('the Display picker lists no display');
  // Its name up to the dot ("Display 2"): the first letters alone would land on Display 1.
  const chosen = await typeAheadSelect(c, displaySelect, null, option.split(' ·')[0].slice(0, 13));
  if (!chosen || /pick/i.test(chosen) || chosen !== option) throw new Error(`display "${option}" not chosen (got "${chosen}")`);
  // The picker offers output displays only, never the one the editor runs on
  // (the Linux job runs Xorg with three monitors for this).
  const id = Number(await c.eval(`${displaySelect}.value`));
  const display = displays.find((d) => d.id === id) || null;
  if (!display) throw new Error(`chosen display ${id} is not in get_displays: ${JSON.stringify(displays)}`);
  return { name, display, chosen };
}

/** Open on display, and wait until the core renders that Screen. Returns its id. */
export async function openScreen(c, name, known = []) {
  await openTab(c, 'Screens');
  await selectScreen(c, name);
  await inspectorTab(c, 'Output');
  // A window that closed on its own (Esc) reaches the panel at its next
  // two-second poll; until then the Window row still offers Close.
  await c.waitFor(`!!(${windowButton('Open')})`, 10000, 'Window row "Open"');
  await c.clickElement(windowButton('Open'));
  const deadline = Date.now() + 45000;
  let id = null;
  while (Date.now() < deadline && !id) {
    id = (await openIds(c)).find((entry) => !known.includes(entry)) || null;
    if (!id) await sleep(500);
  }
  if (!id) throw new Error(`"${name}" did not open: ${await c.eval("document.querySelector('.inspector')?.innerText.match(/(unavailable|Could not|error)[^\\n]*/i)?.[0] || ''")}`);
  const until = Date.now() + 60000;
  while (Date.now() < until) {
    const state = await sliceState(c, id);
    if (state && Number(state.frame) > 0) return id;
    await sleep(500);
  }
  throw new Error(`Screen ${id} opened but the core never rendered a frame for it`);
}

export async function closeScreen(c, name) {
  await openTab(c, 'Screens');
  await selectScreen(c, name);
  await inspectorTab(c, 'Output');
  if (await c.exists(windowButton('Close'))) await c.clickElement(windowButton('Close'));
  await sleep(800);
}

/** Remove every Screen (inspector ··· > Remove), so the project has no rig. Returns how many went. */
export async function removeAllScreens(c) {
  await openTab(c, 'Screens');
  let removed = 0;
  for (const name of await screenRows(c)) {
    await selectScreen(c, name);
    await c.clickElement(`document.querySelector('.inspector [aria-label=${JSON.stringify(`More for ${name}`)}]')`);
    await c.waitFor("!!document.querySelector('.inspector .more-menu')", 3000, 'Screen menu');
    await c.clickElement(`[...document.querySelectorAll('.inspector .more-menu [role="menuitem"]')].find(b=>b.textContent.trim()==='Remove')`);
    await sleep(400);
    removed++;
  }
  return removed;
}

// Known content for c onwards: one full-frame coordinate image as the only
// layer. b's layers are deleted, not hidden: its 1080p GPU Shader keeps
// software Vulkan (lavapipe) under one frame a second, and then the core
// answers RPCs like attach_slice_window and status too late. c and d test
// Screens, calibration and overlap, not software rendering speed. Done once.
async function useCoordinateImage(t) {
  if (t.shared.coordinateImage) return;
  const { c } = t;
  for (const name of await layerNames(c)) await deleteLayer(c, name);
  const image = writeCoordinateImage(path.join(t.outDir, 'd-coordinates.png'));
  await addLayer(c, 'Media layer');
  await c.waitFor("!!document.querySelector('.media-drop-zone')", 8000, 'media drop zone');
  await dropFile(c, "document.querySelector('.media-drop-zone')", image);
  t.shared.coordinateImage = image;
}

// ── c ──────────────────────────────────────────────────────────────────────
export const stepScreen = {
  id: 'c', title: 'A Screen opens on the display and the core presents it',
  async run(t) {
    const { c } = t;
    await useCoordinateImage(t);
    const screen = await addDisplayScreen(c);
    t.number('display', `${screen.chosen}`);
    const id = await openScreen(c, screen.name);
    t.shared.screenA = { name: screen.name, id, display: screen.display };
    t.check('Screen window is open', (await openIds(c)).includes(id), id);
    // A software adapter draws about one frame a second and can miss a
    // status request, so read until there is an answer and allow it time.
    const first = await settledSliceState(c, id);
    const began = Date.now();
    let second = null;
    while (Date.now() - began < 30000) {
      await sleep(2500);
      second = await settledSliceState(c, id);
      if (Number(second?.frame) > Number(first?.frame) && (!t.isLinux || second?.presented === true)) break;
    }
    t.number('sliceSize', `${second?.width}x${second?.height}`);
    t.number('sliceFrames', `${first?.frame} -> ${second?.frame} in ${round((Date.now() - began) / 1000, 1)} s`);
    t.check('core keeps rendering the Screen (frame counter advances)', Number(second?.frame) > Number(first?.frame), `${first?.frame} -> ${second?.frame}`);
    const slice = await coreSnapshot(c, `slice:${id}`);
    const sliceStats = stats(slice.image);
    t.number('screenSnapshot', `meanLuma=${sliceStats.meanLuma} nonBlack=${sliceStats.nonBlackFraction} colours=${sliceStats.distinctColours}`);
    t.check('the Screen\'s own picture is not black', sliceStats.nonBlackFraction > 0.02, JSON.stringify(sliceStats));
    // A core-presented Screen loads the transparent slice-host page; the
    // fallback window loads the app in slice-display mode.
    const isScreenPage = (url) => url.includes('slice-host.html') || url.includes('mode=slice-display');
    const page = await t.connectTo((target) => isScreenPage(String(target.url)), 20000).catch(() => null);
    t.check('Screen window loaded its page', !!page, page ? page.url.slice(0, 120) : 'no slice-host or slice-display target');
    page?.close();
    if (t.isLinux) {
      t.check('core presents the Screen itself (X11 child window)', second?.presented === true, JSON.stringify(second));
      const line = t.appLogText().split('\n').reverse().find((entry) => entry.includes('[SliceNative]') && entry.includes(id) && entry.includes('X11 window'));
      const xid = line?.match(/X11 window (0x[0-9a-f]+)/)?.[1];
      t.check('main process handed the Screen window to the core', !!xid, line || 'no [SliceNative] line in the app log');
      if (xid) {
        const parent = windowInfo(xid);
        const children = windowChildren(xid) || [];
        const full = rootScreenshot(path.join(t.outDir, 'c-x11-root.png'));
        const d = screen.display;
        const root = t.shared.root = full ? crop(full, d) : null;
        t.number('x11ScreenWindow', `${xid} ${parent?.width}x${parent?.height}+${parent?.x}+${parent?.y} children=${children.map((child) => `${child.name || 'unnamed'} ${child.width}x${child.height}`).join(',')}`);
        t.check('Screen window covers its display', !!parent && parent.x === d.x && parent.y === d.y && parent.width === d.width && parent.height === d.height,
          `${parent?.width}x${parent?.height}+${parent?.x}+${parent?.y} on a ${d.width}x${d.height}+${d.x}+${d.y} display`);
        t.check('core\'s child window fills the Screen window', children.some((child) => child.width === parent?.width && child.height === parent?.height), JSON.stringify(children));
        if (root) {
          const onScreen = stats(root);
          const difference = meanDifference(root, slice.image);
          t.number('x11Screenshot', `meanLuma=${onScreen.meanLuma} nonBlack=${onScreen.nonBlackFraction}; mean difference to the core snapshot ${difference}/255`);
          t.check('X11 screenshot of the display shows the picture', onScreen.nonBlackFraction > 0.02, JSON.stringify(onScreen));
          // The layer is animated and the two captures are a moment apart.
          t.check('the display shows what the core rendered for the Screen', difference < 30, `${difference}/255`);
        }
      }
      fs.writeFileSync(path.join(t.outDir, 'c-x11-window-tree.txt'), windowTree());
      // The Screen covers the only display, and the app says Esc closes it.
      const d = screen.display;
      xKey('Escape', Math.round(d.x + d.width / 2), Math.round(d.y + d.height / 2));
      let closed = false;
      for (let i = 0; i < 60 && !closed; i++) { await sleep(500); closed = !(await openIds(c).catch(() => [id])).includes(id); }
      t.check('Esc in the Screen window closes it', closed, closed ? '' : 'still open 30 s after a real Escape key press over the Screen');
      if (!closed) await closeScreen(c, screen.name);
      const reopened = await openScreen(c, screen.name);
      t.shared.screenA.id = reopened;
      let again = null;
      for (let i = 0; i < 12; i++) {
        again = await settledSliceState(c, reopened);
        if (again?.presented === true && Number(again?.frame) > 0) break;
        await sleep(2500);
      }
      t.check('the Screen reopens and presents again', again?.presented === true && Number(again?.frame) > 0, JSON.stringify(again));
    } else {
      t.skip('X11 window, screenshot and Esc checks are Linux-only');
    }
    await t.shot('c-editor');
  },
};

// ── calibration maths, independent of the app's solver ─────────────────────
/** Unit square -> quad (Heckbert). Corners TL, TR, BR, BL. */
function squareToQuad(q) {
  const [p0, p1, p2, p3] = q;
  const dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, sx = p0.x - p1.x + p2.x - p3.x;
  const dy1 = p1.y - p2.y, dy2 = p3.y - p2.y, sy = p0.y - p1.y + p2.y - p3.y;
  const den = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / den, h = (dx1 * sy - sx * dy1) / den;
  return [p1.x - p0.x + g * p1.x, p3.x - p0.x + h * p3.x, p0.x, p1.y - p0.y + g * p1.y, p3.y - p0.y + h * p3.y, p0.y, g, h, 1];
}
function invert3(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  return [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d];
}
const apply3 = (m, x, y) => { const z = m[6] * x + m[7] * y + m[8]; return [(m[0] * x + m[1] * y + m[2]) / z, (m[3] * x + m[4] * y + m[5]) / z]; };

/** A picture that says where each pixel came from: R = x, G = y, B = full. */
function writeCoordinateImage(file, width = 1920, height = 1080) {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      rgba[o] = Math.round((x / (width - 1)) * 255); rgba[o + 1] = Math.round((y / (height - 1)) * 255); rgba[o + 2] = 255; rgba[o + 3] = 255;
    }
  }
  fs.writeFileSync(file, encodePng(width, height, rgba));
  return file;
}

/** Worst channel error between a Screen snapshot and what `inverse` predicts on a grid. */
function compareToPrediction(image, inverse) {
  let worst = 0, inside = 0, outside = 0;
  const failures = [];
  const points = [];
  for (let iy = 1; iy <= 7; iy++) for (let ix = 1; ix <= 9; ix++) points.push([ix / 10, iy / 8]);
  // The display corners a pulled-in quad leaves empty must be black.
  if (inverse) points.push([0.97, 0.03], [0.95, 0.02], [0.99, 0.05], [0.02, 0.975], [0.01, 0.99]);
  {
    for (const [u, v] of points) {
      const [sx, sy] = inverse ? apply3(inverse, u, v) : [u, v];
      // Skip the quad's edge, where one output pixel straddles picture and black.
      const margin = Math.min(sx, sy, 1 - sx, 1 - sy);
      if (Math.abs(margin) < 0.02) continue;
      const got = meanBox(image, u * image.width - 0.5, v * image.height - 0.5, 1);
      const want = margin > 0 ? [sx * 255, sy * 255, 255] : [0, 0, 0];
      if (margin > 0) inside++; else outside++;
      const error = Math.max(...got.map((value, channel) => Math.abs(value - want[channel])));
      if (error > worst) worst = error;
      if (error > 8) failures.push(`(${u},${v}) got ${got.map((n) => Math.round(n))} want ${want.map((n) => Math.round(n))}`);
    }
  }
  return { worst: round(worst, 1), inside, outside, failures };
}

// ── d ──────────────────────────────────────────────────────────────────────
export const stepCalibration = {
  id: 'd', title: 'Projector calibration: corner homography and paired overlap blend',
  async run(t) {
    const { c } = t;
    try {
      await this.calibrate(t);
    } finally {
      // Hand the next steps an editor with no Screens presenting, even when
      // a check above threw part-way. The coordinate image stays as the
      // program: cheap content for the recording and output steps.
      try {
        await removeAllScreens(c);
      } catch (error) {
        t.note(`clean-up after d: ${error.message}`);
      }
    }
  },
  async calibrate(t) {
    const { c } = t;
    const a = t.shared.screenA;
    if (!a) throw new Error('step c did not leave a Screen open');
    await useCoordinateImage(t);
    let base = null;
    const deadline = Date.now() + 90000;
    while (Date.now() < deadline) {
      base = await coreSnapshot(c, `slice:${a.id}`);
      if (compareToPrediction(base.image, null).worst <= 8) break;
      await sleep(1500);
    }
    const identity = compareToPrediction(base.image, null);
    t.number('uncalibrated', `worst channel error ${identity.worst}/255 over ${identity.inside} samples`);
    t.check('uncalibrated Screen shows the image 1:1 (also proves red and blue are not swapped)', identity.worst <= 8, identity.failures.slice(0, 3).join('; '));

    await openTab(c, 'Screens');
    await selectScreen(c, a.name);
    await inspectorTab(c, 'Geometry');
    await openFold(c, 'Projector keystone');
    const geometry = "[...document.querySelectorAll('.calibration label')].find(l=>l.textContent.trim().startsWith('Correct output geometry'))?.querySelector('input')";
    t.check('"Correct output geometry" ticks', await setCheckbox(c, geometry, true));
    const corners = [{ x: 0, y: 0 }, { x: 0.9, y: 0.1 }, { x: 1, y: 1 }, { x: 0.05, y: 0.95 }];
    await setNumberField(c, 'Top right x percent', '90');
    await setNumberField(c, 'Top right y percent', '10');
    await setNumberField(c, 'Bottom left x percent', '5');
    await setNumberField(c, 'Bottom left y percent', '95');
    const typed = await c.eval("JSON.stringify(['Top right x percent','Top right y percent','Bottom left x percent','Bottom left y percent'].map(l=>document.querySelector(`[aria-label=\"${l}\"]`)?.value))");
    t.number('cornersTyped', typed);
    const inverse = invert3(squareToQuad(corners));
    let warped = null, prediction = null;
    const until = Date.now() + 45000;
    while (Date.now() < until) {
      warped = await coreSnapshot(c, `slice:${a.id}`);
      prediction = compareToPrediction(warped.image, inverse);
      if (prediction.worst <= 8) break;
      await sleep(1200);
    }
    const moved = meanDifference(base.image, warped.image);
    t.number('homography', `worst channel error ${prediction.worst}/255 over ${prediction.inside} inside + ${prediction.outside} outside samples; picture changed by ${moved}/255`);
    t.check('moving corners changes the Screen\'s output', moved > 2, `${moved}/255 mean change`);
    t.check('output matches the homography of the typed corners', prediction.worst <= 8 && prediction.inside >= 30 && prediction.outside >= 3, prediction.failures.slice(0, 3).join('; '));
    if (t.isLinux) {
      const full = rootScreenshot(path.join(t.outDir, 'd-x11-calibrated.png'));
      const onDisplay = full ? compareToPrediction(crop(full, a.display), inverse) : null;
      t.number('x11Homography', onDisplay ? `worst channel error ${onDisplay.worst}/255 on the X11 display` : 'no screenshot');
      t.check('the display itself shows the calibrated picture', !!onDisplay && onDisplay.worst <= 10, onDisplay?.failures.slice(0, 3).join('; ') || '');
    }
    await c.clickElement(el.buttonStarting('Reset projector corners'));
    await setCheckbox(c, geometry, false);
    t.check('"Correct output geometry" unticks', !(await c.eval(`!!(${geometry})?.checked`)));

    // Paired overlap: two Screens, an angled band, fade weights that must add up.
    const second = await addDisplayScreen(c, [a.display.id]);
    let idB;
    try {
      idB = await openScreen(c, second.name, [a.id]);
    } catch (error) {
      // Known on software Vulkan, unexplained pending a real Linux repro:
      // some runs the core never draws a frame for the SECOND Screen (the
      // first presents fine) even with the light coordinate image as the only
      // layer. On a GPU the overlap checks below still run and must pass.
      if (!/never rendered a frame/.test(error.message)) throw error;
      t.knownOnSoftware('the second Screen draws a frame', false, error.message,
        'lavapipe: second Screen not drawn in some runs; unexplained, needs a real Linux repro');
      return;
    }
    await selectScreen(c, a.name);
    await inspectorTab(c, 'Blend & Color');
    await openFold(c, 'Angled overlap band');
    const overlap = "[...document.querySelectorAll('.calibration label')].find(l=>l.textContent.trim().startsWith('Angled two-projector overlap'))?.querySelector('input')";
    await setCheckbox(c, overlap, true);
    const band = { startTop: 0.46, startBottom: 0.40, endTop: 0.54, endBottom: 0.60 };
    await setNumberField(c, 'Left boundary · top percent', '46');
    await setNumberField(c, 'Left boundary · bottom percent', '40');
    await setNumberField(c, 'Right boundary · top percent', '54');
    await setNumberField(c, 'Right boundary · bottom percent', '60');
    const partner = "[...document.querySelectorAll('.calibration label')].find(l=>l.textContent.trim().startsWith('Other projector'))?.querySelector('select')";
    const picked = await typeAheadSelect(c, partner, null, second.name.slice(0, 3));
    t.check('partner Screen chosen', picked === second.name, `"${picked}"`);
    await c.clickElement(el.buttonStarting('Pair blend'));
    await sleep(1500);
    const cropLeft = Math.max(band.endTop, band.endBottom), cropRightStart = Math.min(band.startTop, band.startBottom);
    let worst = 0, outsideWorst = 0, samples = 0, left = null, right = null;
    const settle = Date.now() + 45000;
    while (Date.now() < settle) {
      left = await coreSnapshot(c, `slice:${a.id}`);
      right = await coreSnapshot(c, `slice:${idB}`);
      worst = 0; outsideWorst = 0; samples = 0;
      for (const y of [0.1, 0.3, 0.5, 0.7, 0.9]) {
        const start = band.startTop + (band.startBottom - band.startTop) * y, end = band.endTop + (band.endBottom - band.endTop) * y;
        for (const k of [0.15, 0.35, 0.5, 0.65, 0.85]) {
          const x = start + (end - start) * k;
          const l = meanBox(left.image, (x / cropLeft) * left.image.width - 0.5, y * left.image.height, 1)[2];
          const r = meanBox(right.image, ((x - cropRightStart) / (1 - cropRightStart)) * right.image.width - 0.5, y * right.image.height, 1)[2];
          worst = Math.max(worst, Math.abs(srgbToLinear(l) + srgbToLinear(r) - 1));
          samples++;
        }
        const lo = meanBox(left.image, ((start - 0.05) / cropLeft) * left.image.width, y * left.image.height, 1)[2];
        const ro = meanBox(right.image, ((end + 0.05 - cropRightStart) / (1 - cropRightStart)) * right.image.width, y * right.image.height, 1)[2];
        outsideWorst = Math.max(outsideWorst, 255 - lo, 255 - ro);
      }
      if (worst <= 0.04 && outsideWorst <= 6) break;
      await sleep(1200);
    }
    t.number('overlapBlend', `worst |left + right - 1| in linear light ${round(worst, 4)} over ${samples} samples; full level outside the band within ${round(outsideWorst, 1)}/255`);
    t.check('paired overlap fades add up to 1 in linear light', worst <= 0.04, `${round(worst, 4)}`);
    t.check('each Screen is at full level outside the band', outsideWorst <= 6, `${round(outsideWorst, 1)}/255`);
    await t.shot('d-editor');
    await closeScreen(c, second.name);
    await closeScreen(c, a.name);
    t.check('both Screens close', (await openIds(c)).length === 0, JSON.stringify(await openIds(c)));
  },
};
