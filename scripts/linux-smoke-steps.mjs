// The steps of scripts/linux-smoke.mjs. Each one drives the app the way a
// person would (real CDP mouse and keyboard input) and reads results back as
// numbers. `t` is the step API from the runner: t.c is the CDP page driver.
import fs from 'node:fs';
import path from 'node:path';
import { el, sleep } from './linux-smoke-cdp.mjs';
import { decodePng, snapshotImage, stats } from './linux-smoke-image.mjs';

/** Call a main-process handler through the app's own preload bridge. */
export async function rpc(c, method, params = {}, timeoutMs = 60000) {
  const text = await c.eval(`(async()=>JSON.stringify(await window.electronAPI.invoke(${JSON.stringify(method)}, ${JSON.stringify(params)})) ?? 'null')()`, timeoutMs);
  return text == null ? null : JSON.parse(text);
}

/** The core's own picture of an output: 'output' (program) or 'slice:<id>'. */
export async function coreSnapshot(c, source = 'output', attempts = 8) {
  let lastError = null;
  for (let i = 0; i < attempts; i++) {
    try {
      const snapshot = await rpc(c, 'native_renderer_get_output_shared_texture_snapshot', { include_pixels: true, capture_source: source }, 120000);
      if (snapshot?.rgba_b64) return { snapshot, image: snapshotImage(snapshot) };
      lastError = new Error(`no pixels: ${JSON.stringify(snapshot)?.slice(0, 200)}`);
    } catch (error) { lastError = error; }
    await sleep(500); // "live readback busy" while another capture is in flight
  }
  throw lastError;
}

/** What is on screen in the editor window, as an image and its CSS-to-pixel scale. */
export async function pageImage(c) {
  const shot = await c.send('Page.captureScreenshot', { format: 'png' });
  const image = decodePng(Buffer.from(shot.data, 'base64'));
  const cssWidth = await c.eval('window.innerWidth');
  return { image, scale: image.width / cssWidth, png: Buffer.from(shot.data, 'base64') };
}

/** True once the element exists and no transition still moves it or an ancestor. */
const settled = (expression) => `(()=>{const e=${expression}; if(!e) return false;`
  + ' return !document.getAnimations().some(a=>a.playState===\'running\'&&a.effect?.target?.contains?.(e)&&Number.isFinite(a.effect.getComputedTiming().endTime));})()';

const GPU_NOTICE = "document.querySelector('.gpu-notice.ready')";
const BLANK_PROJECT = "[...document.querySelectorAll('.welcome.ready .choice')].find(b=>b.querySelector('.choice-title')?.textContent.trim()==='Blank project')";

/**
 * Answer the screens a fresh launch opens on, the way a person would. On
 * Linux with a software rasterizer (the CI runner's llvmpipe) the graphics
 * check comes first and the welcome screen waits behind it. Returns which
 * of the two were shown.
 */
export async function answerLaunchScreens(c, { gpuNoticeWaitMs = 0, welcomeWaitMs = 0 } = {}) {
  const shown = { gpuNotice: false, welcome: false };
  if (gpuNoticeWaitMs) await c.waitFor(GPU_NOTICE, gpuNoticeWaitMs, 'graphics check').catch(() => null);
  if (await c.exists(GPU_NOTICE)) {
    shown.gpuNotice = true;
    const proceed = el.button('Continue in software', GPU_NOTICE);
    await c.waitFor(settled(proceed), 5000, 'graphics check to settle');
    await c.clickElement(proceed);
    await c.waitFor("!document.querySelector('.gpu-notice')", 5000, 'graphics check to close');
    welcomeWaitMs = Math.max(welcomeWaitMs, 5000);
  }
  if (welcomeWaitMs) await c.waitFor(BLANK_PROJECT, welcomeWaitMs, 'welcome screen').catch(() => null);
  if (await c.exists(BLANK_PROJECT)) {
    shown.welcome = true;
    await c.waitFor(settled(BLANK_PROJECT), 5000, 'welcome screen to settle');
    await c.clickElement(BLANK_PROJECT);
    await c.waitFor("!document.querySelector('.welcome')", 5000, 'welcome screen to close');
  }
  return shown;
}

export async function openTab(c, name) {
  await c.clickElement(el.button(name));
  await sleep(350);
}

/** Layers tab > + Add Layer > one menu entry. Returns the layer row count. */
export async function addLayer(c, menuEntry) {
  await openTab(c, 'Layers');
  if (!(await c.exists("document.querySelector('.add-layer-menu')"))) await c.clickElement(el.button('+ Add layer'));
  await c.waitFor("!!document.querySelector('.add-layer-menu')", 5000, 'Add Layer menu');
  await c.clickElement(el.button(menuEntry, "document.querySelector('.add-layer-menu')"));
  await sleep(800);
}

const round = (value, digits = 2) => Math.round(Number(value) * 10 ** digits) / 10 ** digits;

/** Frame-time numbers the core reports about itself. */
export async function frameTimes(c) {
  const s = await rpc(c, 'native_renderer_get_stats');
  return {
    cpuMs: round(s.avg_render_cpu_ms), gpuMs: s.gpu_timing_supported ? round(s.avg_render_gpu_ms) : null,
    lastGpuMs: s.gpu_timing_supported ? round(s.last_render_gpu_ms) : null,
    framesPresented: s.frames_presented, framesSubmitted: s.frames_submitted,
    targetFps: s.effective_target_fps, budgetOverruns: s.frame_budget_overruns,
  };
}

/** Frames the core finishes per second, measured over a wall-clock window. */
export async function measuredFps(c, windowMs = 3000) {
  const before = await rpc(c, 'native_renderer_get_stats');
  const start = Date.now();
  await sleep(windowMs);
  const after = await rpc(c, 'native_renderer_get_stats');
  const seconds = (Date.now() - start) / 1000;
  const frames = Number(after.gpu_frames_completed ?? after.frames_presented) - Number(before.gpu_frames_completed ?? before.frames_presented);
  return { fps: round(frames / seconds, 1), frameMs: frames > 0 ? round((seconds * 1000) / frames, 1) : null, frames };
}

// ── a ──────────────────────────────────────────────────────────────────────
export const stepHandshake = {
  id: 'a', title: 'App window loads and the core handshake completes',
  async run(t) {
    const { c } = t;
    await c.waitFor("document.readyState==='complete' && !!window.electronAPI && document.querySelectorAll('button').length>5", 120000, 'editor UI');
    t.check('editor window rendered its UI', true, `${await c.eval("document.querySelectorAll('button').length")} buttons, title "${await c.eval('document.title')}"`);
    const started = Date.now();
    let caps = null;
    // The broker allows a non-macOS core 180 s to start (first-run pipeline compiles).
    while (Date.now() - started < 240000) {
      caps = await rpc(c, 'native_renderer_get_capabilities');
      if (caps?.core_capabilities_confirmed) break;
      await sleep(1000);
    }
    const features = Object.values(caps?.features || {}).filter(Boolean).length;
    const status = await rpc(c, 'native_renderer_get_status');
    t.number('handshakeSeconds', round((Date.now() - started) / 1000, 1));
    t.number('featuresOn', `${features}/${Object.keys(caps?.features || {}).length}`);
    t.number('methods', (caps?.implemented_methods || []).length);
    t.number('backend', status?.backend);
    t.number('adapter', status?.adapter_name);
    // Later steps relax a few known lavapipe failures on this, never on "Linux".
    t.shared.softwareAdapter = status?.adapter_is_software === true;
    t.number('coreVersion', caps?.core_version);
    t.check('core capability handshake confirmed', caps?.core_capabilities_confirmed === true, caps?.core_capabilities_error || '');
    t.check('capabilities are the core\'s own, not the all-false defaults', features >= 20 && (caps?.implemented_methods || []).length >= 20, `${features} features on, ${(caps?.implemented_methods || []).length} methods`);
    t.check('core is running with a ready backend', status?.running === true && status?.backend_ready === true, `running=${status?.running} backend_ready=${status?.backend_ready} error=${status?.last_frame_error || ''}`);
    if (t.isLinux) {
      t.check('backend is Vulkan', String(status?.backend).toLowerCase() === 'vulkan', String(status?.backend));
      // A core busy with its first frames can miss a request; ask again.
      let slices = null;
      for (let i = 0; i < 10 && !slices; i++) {
        slices = await rpc(c, 'native_renderer_get_slice_output_state');
        if (!slices) await sleep(2000);
      }
      t.number('screenPresentation', `${slices?.platform} available=${slices?.available}${slices?.reason ? ` (${slices.reason})` : ''}`);
      t.check('core can present Screens on X11', slices?.available === true && slices?.platform === 'x11', JSON.stringify(slices)?.slice(0, 300));
      t.number('editorPreviewExport', caps?.output_shared_texture_export?.platform);
    }
    t.shared.caps = caps;
    // A fresh profile opens on the welcome screen. On a software adapter the
    // Linux graphics check comes first, once the core has named the adapter.
    const softwareLinux = t.isLinux && status?.adapter_is_software === true;
    const fresh = !t.args.attach;
    const screens = await answerLaunchScreens(c, { gpuNoticeWaitMs: fresh && softwareLinux ? 30000 : 0, welcomeWaitMs: fresh ? 15000 : 0 });
    t.number('launchScreens', `graphics check ${screens.gpuNotice ? 'shown' : 'not shown'}, welcome ${screens.welcome ? 'shown' : 'not shown'}`);
    if (fresh && softwareLinux) t.check('software adapter: the graphics check says so and lets the session go on', screens.gpuNotice);
    t.check('launch screens are answered and nothing covers the editor', !(await c.exists("document.querySelector('.gpu-notice, .welcome')")));
    await t.shot('a-editor');
  },
};

// ── b ──────────────────────────────────────────────────────────────────────
export const stepComposite = {
  id: 'b', title: 'A shader layer shows a non-black composite in the editor',
  async run(t) {
    const { c } = t;
    await addLayer(c, 'GPU shader');
    const rows = await c.eval("document.body.innerText.includes('Properties (Media)')");
    t.check('GPU Shader layer was added and selected', rows, 'inspector shows the layer properties');
    // Software Vulkan needs a while for the first frames of a new graph.
    let core = null;
    const deadline = Date.now() + 90000;
    while (Date.now() < deadline) {
      core = await coreSnapshot(c, 'output');
      if (stats(core.image).nonBlackFraction > 0.02) break;
      await sleep(1500);
    }
    const coreStats = stats(core.image);
    t.number('coreComposite', `${core.image.width}x${core.image.height} meanLuma=${coreStats.meanLuma} nonBlack=${coreStats.nonBlackFraction} colours=${coreStats.distinctColours}`);
    t.check('core composite is not black', coreStats.nonBlackFraction > 0.02 && coreStats.maxLuma > 0.1, JSON.stringify(coreStats));
    fs.writeFileSync(path.join(t.outDir, 'b-core-composite.json'), JSON.stringify({ ...core.snapshot, rgba_b64: undefined, stats: coreStats }, null, 1));
    const rect = await c.center("document.querySelector('canvas.main-canvas')");
    if (t.isLinux) {
      // No native presenter on Linux: the editor canvas itself carries the
      // composite (CPU mirror), so a screenshot of the page must show it.
      let view = null;
      const until = Date.now() + 60000;
      while (Date.now() < until) {
        const page = await pageImage(c);
        view = stats(page.image, { x: rect.l * page.scale, y: rect.t * page.scale, width: rect.w * page.scale, height: rect.h * page.scale });
        if (view.nonBlackFraction > 0.02) break;
        await sleep(1500);
      }
      t.number('editorPreview', `${Math.round(rect.w)}x${Math.round(rect.h)} css px meanLuma=${view.meanLuma} nonBlack=${view.nonBlackFraction} colours=${view.distinctColours}`);
      t.check('editor preview shows the composite (not black, not flat)', view.nonBlackFraction > 0.02 && view.distinctColours > 4, JSON.stringify(view));
      const pending = await c.eval("document.body.innerText.includes('Native engine starting')");
      t.check('"Native engine starting" overlay has lifted', !pending);
    } else {
      t.skip('editor preview pixels: this platform presents the composite in a native layer under the page, which a page screenshot cannot see');
    }
    const fps = await measuredFps(c, 3000);
    const times = await frameTimes(c);
    t.number('frameTime', `${fps.frameMs} ms/frame measured (${fps.fps} fps), core avg cpu ${times.cpuMs} ms, gpu ${times.gpuMs ?? 'n/a'} ms`);
    t.check('core keeps producing frames', fps.frames > 0, `${fps.frames} frames in 3 s`);
    await t.shot('b-editor');
  },
};

// ── shared UI helpers ──────────────────────────────────────────────────────
/** A `<label class="field">` in the inspector, by its caption. */
export const field = (caption) => `[...document.querySelectorAll('label.field')].find(l=>l.querySelector('.lbl')?.textContent.trim()===${JSON.stringify(caption)})`;

/**
 * Pick an option of a closed <select> with the keyboard. Focus comes from a
 * real click on the control's caption where it has one (a click on the control
 * itself opens a native popup menu on macOS that CDP keys cannot reach), then
 * the option's first letters are typed, as a person would.
 */
export async function typeAheadSelect(c, selectExpression, captionExpression, text) {
  if (captionExpression) await c.clickElement(captionExpression);
  if (!(await c.eval(`document.activeElement===(${selectExpression})`))) await c.eval(`(${selectExpression}).focus()`);
  await sleep(150);
  for (const ch of text) await c.key(ch, { wait: 40 });
  await sleep(1100); // let the type-ahead buffer reset
  return c.eval(`(${selectExpression}).selectedOptions[0]?.textContent.trim()`);
}

export const chooseField = (c, caption, text) => typeAheadSelect(c, `${field(caption)}.querySelector('select')`, `${field(caption)}.querySelector('.lbl')`, text);

/** Type a value into a number field found by aria-label and commit it. */
export async function setNumberField(c, ariaLabel, text) {
  const input = el.byAriaLabel(ariaLabel);
  const p = await c.center(input);
  await c.click(p.x, p.y, { clickCount: 3 });
  await c.key('a', process.platform === 'darwin' ? { meta: true, commands: ['selectAll'] } : { ctrl: true, commands: ['selectAll'] });
  await c.type(String(text));
  await c.key('Enter');
  await c.key('Tab');
  await sleep(200);
  return c.eval(`(${input})?.value`);
}

/** Tick or untick a checkbox found by a page expression, with a real click. */
export async function setCheckbox(c, checkboxExpression, wanted) {
  if ((await c.eval(`!!(${checkboxExpression})?.checked`)) !== wanted) await c.clickElement(checkboxExpression);
  await sleep(250);
  return c.eval(`!!(${checkboxExpression})?.checked`);
}

export const layerRow = (name) => `[...document.querySelectorAll('.layer-item')].find(r=>r.querySelector('.layer-name')?.textContent.trim()===${JSON.stringify(name)})`;
export const layerNames = (c) => c.eval("JSON.stringify([...document.querySelectorAll('.layer-item .layer-name')].map(e=>e.textContent.trim()))").then(JSON.parse);

/** Show or hide a layer with its eye button. */
export async function setLayerVisible(c, name, visible) {
  await openTab(c, 'Layers');
  const button = `${layerRow(name)}?.querySelector('.btn-visibility')`;
  const shown = (await c.eval(`${button}?.title`)) === 'Hide layer';
  if (shown !== visible) await c.clickElement(button);
  await sleep(300);
}

/** Delete a layer with its row's delete button. */
export async function deleteLayer(c, name) {
  await openTab(c, 'Layers');
  await c.clickElement(`${layerRow(name)}?.querySelector('.btn-delete')`);
  await sleep(500);
  // Safe mode asks first ("Delete layer …?"): confirm, as a person would.
  const confirm = "[...document.querySelectorAll('[role=\"dialog\"] button, .confirm-popover button')].find(b=>b.textContent.trim()==='Delete')";
  if (await c.exists(confirm)) await c.clickElement(confirm);
  await c.waitFor(`!(${layerRow(name)})`, 5000, `layer "${name}" deleted`);
}

/** Drop a file from disk onto an element (real drag-and-drop events). */
export async function dropFile(c, targetExpression, file) {
  const p = await c.center(targetExpression);
  const data = { items: [], files: [file], dragOperationsMask: 1 };
  for (const type of ['dragEnter', 'dragOver', 'drop']) {
    await c.send('Input.dispatchDragEvent', { type, x: p.x, y: p.y, data });
    await sleep(200);
  }
}

export { round };
