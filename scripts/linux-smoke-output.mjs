// Steps g2 and h of scripts/linux-smoke.mjs: a clip with sound on a machine
// with no sound device, then the Output Window, fullscreen and a clean quit.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { el, sleep } from './linux-smoke-cdp.mjs';
import { stats } from './linux-smoke-image.mjs';
import { findTool } from './linux-smoke-live.mjs';
import { dropFile, rpc, round } from './linux-smoke-steps.mjs';
import { removeAllScreens } from './linux-smoke-screens.mjs';
import { findWindows, rootScreenshot, windowInfo, windowState } from './linux-smoke-x11.mjs';

const corePids = (t) => t.descendants().filter((p) => /ghost-render-core/.test(p.command)).map((p) => p.pid);

// ── g2 ─────────────────────────────────────────────────────────────────────
export const stepClipAudio = {
  id: 'g2', title: 'A video clip with sound plays; no sound device does not crash the core',
  async run(t) {
    const { c } = t;
    const ffmpeg = findTool('ffmpeg');
    if (!ffmpeg) { t.skip('no ffmpeg on this machine to make a test clip with an audio track'); return; }
    const clip = path.join(t.outDir, 'g2-tone-clip.mp4');
    execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
      '-t', '6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clip], { timeout: 120000 });
    if (!(await c.exists("document.querySelector('.clip-cell')"))) {
      await c.clickElement(el.byTitle('Switch to VJ'));
      await c.waitFor("document.querySelectorAll('.clip-cell').length>0", 60000, 'VJ grid');
    }
    const before = corePids(t);
    const item = "[...document.querySelectorAll('.media-item')].find(e=>e.textContent.includes('g2-tone-clip'))";
    // Drop on the Vid tab's own list. Dropped over a tile of another tab (the
    // shader list after step g) the file is not imported.
    await c.clickElement("[...document.querySelectorAll('.media-tray .tab, .tab')].find(b=>/^Vid/.test(b.textContent.trim()))");
    await sleep(300);
    await dropFile(c, "document.querySelector('.media-content[aria-label=\"Media drop zone\"]')", clip);
    await c.waitFor(`!!(${item})`, 90000, 'clip under the Vid tab');
    // Layer 1 is the top of the deck. On layer 2 the clip would play under
    // step g's opaque TestBars and never reach the output.
    await c.clickElement(el.byTitle('Select layer 1 on Deck A'));
    await c.clickElement(item);
    const cell = "[...document.querySelectorAll('.clip-cell.has-clip')].find(e=>e.textContent.includes('g2-tone-clip'))";
    await c.waitFor(`!!(${cell})`, 20000, 'clip in the grid');
    await c.clickElement(cell);
    // Decode is FFmpeg software decode in the core on Linux; give it time.
    let status = null;
    const deadline = Date.now() + 90000;
    while (Date.now() < deadline) {
      status = await rpc(c, 'native_renderer_get_status');
      if (Number(status?.native_video_frame_decodes) > 3) break;
      await sleep(1000);
    }
    // A software core finishes a frame every one to three seconds, and the
    // clip advances with the frames it draws, so allow it a good many.
    const first = await rpc(c, 'native_renderer_get_output_shared_texture_snapshot', { include_pixels: false }, 120000);
    let second = first;
    const changeBy = Date.now() + 60000;
    while (Date.now() < changeBy && second?.checksum === first?.checksum) {
      await sleep(2500);
      second = await rpc(c, 'native_renderer_get_output_shared_texture_snapshot', { include_pixels: false }, 120000);
    }
    const after = await rpc(c, 'native_renderer_get_status');
    t.number('videoDecode', `${after?.native_video_frame_decodes} frames decoded (${after?.native_video_software_frames} software, ${after?.native_video_hardware_frames} hardware), failures ${after?.native_video_frame_decode_failures}, last error "${after?.native_video_frame_decode_last_error}"`);
    t.check('the core decodes the video clip', Number(after?.native_video_frame_decodes) > 3, `${after?.native_video_frame_decodes} frames`);
    t.check('the playing clip changes the output over time', first?.checksum !== second?.checksum, `${first?.checksum} -> ${second?.checksum}`);
    const audio = await rpc(c, 'native_renderer_audio_status').catch((error) => ({ error: String(error.message) }));
    const devices = await rpc(c, 'native_renderer_audio_devices').catch((error) => ({ error: String(error.message) }));
    const deviceCount = Array.isArray(devices?.devices) ? devices.devices.length : Array.isArray(devices) ? devices.length : null;
    t.number('audio', `devices=${deviceCount ?? JSON.stringify(devices)?.slice(0, 120)} status=${JSON.stringify(audio)?.slice(0, 260)}`);
    const now = corePids(t);
    t.check('the core survived playing sound (same process, still running)', after?.running === true && now.length === 1 && (t.args.attach || now[0] === before[0]), `before ${before} after ${now}`);
    t.check('no panic in the app log', !/panicked at|thread '.*' panicked/.test(t.appLogText()), t.appLogText().split('\n').find((line) => /panicked/.test(line)) || '');
    await t.shot('g2-clip');
  },
};

// ── h ──────────────────────────────────────────────────────────────────────
const outputStatus = async (c) => {
  const s = await rpc(c, 'native_renderer_get_status');
  return { attached: !!s?.output_window_attached, ready: !!s?.output_swapchain_ready, presented: Number(s?.swapchain_presented || 0), last: s?.swapchain_last_present_result, error: s?.swapchain_last_present_error };
};

const OUTPUT_TITLE = '^Ghost Arcade Native Output$';

/**
 * The app did not exit: write down where it is stuck (h-quit-stuck.txt).
 * Every process's state and kernel wait channel, then a native backtrace of
 * every thread of the main process (gdb, run as root: ptrace is restricted).
 */
function dumpStuckQuit(t, before) {
  const run = (file, args, timeout = 90000) => {
    try { return execFileSync(file, args, { encoding: 'utf8', timeout, maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (error) { return `${file} failed: ${error.message}\n${error.stdout || ''}${error.stderr || ''}`; }
  };
  const main = t.app().pid;
  const pids = [main, ...before.map((p) => p.pid)].join(',');
  const parts = [
    `main process ${main}, state ${t.procState(main)}`,
    run('ps', ['-o', 'pid,ppid,stat,wchan:32,etime,args', '-p', pids]),
    '--- signal masks (hex; SigPnd/ShdPnd = pending, SigBlk = blocked, SigIgn = ignored, SigCgt = caught; SIGTERM is bit 15)',
    ...[main, ...before.map((p) => p.pid)].map((pid) => {
      let status = '';
      try { status = fs.readFileSync(`/proc/${pid}/status`, 'utf8'); } catch { return `${pid}: gone`; }
      const field = (name) => status.match(new RegExp(`^${name}:\\s*(\\S+)`, 'm'))?.[1] ?? '?';
      return `${pid} ${field('Name')} state=${field('State')} TracerPid=${field('TracerPid')} SigPnd=${field('SigPnd')} ShdPnd=${field('ShdPnd')} SigBlk=${field('SigBlk')} SigIgn=${field('SigIgn')} SigCgt=${field('SigCgt')}`;
    }),
    '--- main process threads (state, wait channel)',
    run('ps', ['-L', '-o', 'tid,stat,wchan:32,comm', '-p', String(main)]),
    '--- gdb: every thread of the main process',
    run('sudo', ['-n', 'gdb', '-batch', '-nx', '-p', String(main), '-ex', 'set pagination off', '-ex', 'thread apply all bt 30']),
  ];
  const file = path.join(t.outDir, 'h-quit-stuck.txt');
  fs.writeFileSync(file, parts.join('\n'));
  t.note(`app did not exit: process states and main-process backtraces in ${path.basename(file)}`);
}

export const stepOutputAndQuit = {
  id: 'h', title: 'Outputs opens the output full-screen and closes it, the app quits cleanly',
  async run(t) {
    const { c } = t;
    // Back to mapping through the VJ header's half of the Mapping | VJ switch
    // (the VJ set keeps playing behind it).
    const toMapping = el.byTitle('Switch to mapping (the set keeps playing on the outputs)');
    if (await c.exists(toMapping)) { await c.clickElement(toMapping); await sleep(1500); }
    // The top bar's Outputs button. With no rig it opens the single main
    // output full-screen (it replaced Output Window + Fullscreen), and
    // pressed again it closes every output. Screens left by steps c and d
    // would make a rig (with none on a display, Go Live opens Rig setup).
    const removed = await removeAllScreens(c);
    if (removed) t.note(`removed ${removed} Screen(s) left by earlier steps, so Go Live opens the main output`);
    await c.clickElement(el.byTitle('Open every output'));
    let out = null;
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) {
      out = await outputStatus(c);
      if (out.attached && out.presented > 0) break;
      await sleep(1000);
    }
    t.check('the output is attached to the core', out.attached && out.ready, JSON.stringify(out));
    const later = (await sleep(3000), await outputStatus(c));
    t.number('outputPresent', `${out.presented} -> ${later.presented} frames presented in 3 s (last result ${later.last})`);
    if (t.isLinux) {
      t.check('core presents frames into the output', later.presented > out.presented, `${out.presented} -> ${later.presented}, last ${later.last} ${later.error || ''}`);
      // Going full-screen waits on the core between frames: 23 s on a
      // runner at 0.7 fps.
      // Full-screen on one monitor: the window has exactly that display's rectangle.
      const displays = (await rpc(c, 'get_displays')) || [];
      const coversDisplay = (info) => displays.some((d) => info.x === d.x && info.y === d.y && info.width === d.width && info.height === d.height);
      const fullBy = Date.now() + 60000;
      let full = null;
      while (Date.now() < fullBy) {
        full = findWindows(OUTPUT_TITLE).map((entry) => ({ ...windowInfo(entry), state: windowState(entry) })).find((info) => info?.viewable && coversDisplay(info)) || null;
        if (full) break;
        await sleep(500);
      }
      t.number('x11Fullscreen', full ? `${full.width}x${full.height}+${full.x}+${full.y} ${full.state}` : `no window covering one of ${displays.map((d) => `${d.width}x${d.height}+${d.x}+${d.y}`).join(', ')}`);
      t.check('the output covers a display', !!full, full ? '' : JSON.stringify(findWindows(OUTPUT_TITLE).map((entry) => windowInfo(entry))));
      const root = rootScreenshot(path.join(t.outDir, 'h-x11-fullscreen.png'));
      if (full && root) {
        const shown = stats(root, { x: full.x, y: full.y, width: full.width, height: full.height });
        t.number('x11OutputPicture', `meanLuma=${shown.meanLuma} nonBlack=${shown.nonBlackFraction}`);
        t.check('the output shows the picture on the display', shown.nonBlackFraction > 0.02, JSON.stringify(shown));
      }
      const fullOut = await outputStatus(c);
      let fullLater = fullOut;
      const presentBy = Date.now() + 15000;
      while (Date.now() < presentBy && fullLater.presented <= fullOut.presented) { await sleep(1000); fullLater = await outputStatus(c); }
      t.check('frames keep being presented in fullscreen', fullLater.presented > fullOut.presented, `${fullOut.presented} -> ${fullLater.presented}`);
    } else {
      t.note(`presented ${out.presented} -> ${later.presented}; another window may cover the output on this desktop, so presentation is not asserted here`);
    }
    // Detaching waits for the core between frames: after the earlier steps a
    // software adapter takes 20-50 s, so allow two minutes.
    // The Outputs button reads "Close every output" while the app counts the
    // output as live. If the app gave up on it (no first frame in time) the
    // button is back to "Open every output", which is a failure of its own.
    const closeBtn = el.byTitle('Close every output');
    let live = await c.exists(closeBtn);
    const liveBy = Date.now() + 10000;
    while (!live && Date.now() < liveBy) { await sleep(500); live = await c.exists(closeBtn); }
    t.check('the app keeps the output open (Outputs shows Close every output)', live,
      live ? '' : `Outputs reads "${await c.eval("document.querySelector('.outputs button[title]')?.title || 'none'").catch(() => 'unknown')}"`);
    if (!live) return;
    await c.clickElement(closeBtn);
    const leaving = Date.now();
    let closed = false;
    let last = null;
    while (!closed && Date.now() - leaving < 120000) { await sleep(500); last = await outputStatus(c); closed = !last.attached; }
    t.number('outputClose', closed ? `${round((Date.now() - leaving) / 1000, 1)} s` : 'still attached after 120 s');
    t.check('Close every output closes it', closed, closed ? '' : JSON.stringify(last));

    if (t.args.attach || t.args.keepOpen) { t.skip('quit: attached to an app this run did not start'); return; }
    const before = t.descendants();
    const cores = before.filter((p) => /ghost-render-core/.test(p.command));
    t.number('processes', `${before.length} below the app, ${cores.length} render core`);
    t.check('exactly one render core process is running', cores.length === 1, cores.map((p) => p.pid).join(','));
    if (await c.exists("document.querySelector('button.win-close')")) {
      await c.clickElement("document.querySelector('button.win-close')");
    } else {
      t.note('no DOM close button on this platform (OS title bar); asking the app to quit with SIGTERM');
      t.app().kill('SIGTERM');
    }
    // Unsaved work: the app asks first, as it should (a SIGTERM quits the
    // same way as the OS Quit command).
    const asked = await c.waitFor("!!document.querySelector('.close-modal .btn-discard')", 6000, 'Unsaved Changes dialog').catch(() => false);
    t.number('unsavedPrompt', asked ? 'shown' : 'not shown');
    if (asked) await c.clickElement("document.querySelector('.close-modal .btn-discard')").catch(() => {});
    const exit = await Promise.race([t.app().exited, sleep(20000).then(() => null)]);
    // Known on software Vulkan, UNEXPLAINED pending a real Linux repro (CI runs
    // 47490239602, 47492900880): cleanup runs, the core is sent SIGTERM and
    // reads as a zombie 153 ms later from the app, app.exit(0) runs; yet 20 s
    // on the same core pid is alive (state Sl in ep_poll, its ffmpeg children
    // attached) and the Electron main process sits idle. The package job's
    // lighter session quits cleanly. These three checks still hold on a GPU.
    const QUIT_STALL = 'Linux quit stall: core reads as a zombie after SIGTERM, then the same pid is alive at 20 s; unexplained, needs a real Linux repro';
    t.knownOnSoftware('app exits within 20 s of Close', !!exit, exit ? `code=${exit.code} signal=${exit.signal}` : 'still running', QUIT_STALL);
    if (!exit && t.isLinux) dumpStuckQuit(t, before);
    await sleep(2000);
    const orphans = before.filter((p) => t.alive(p.pid));
    t.number('orphans', orphans.length);
    t.knownOnSoftware('no process survives the quit (core, helpers, ffmpeg)', orphans.length === 0, orphans.map((p) => `${p.pid} ${p.command.slice(0, 90)}`).join(' | '), QUIT_STALL);
    if (t.isLinux) {
      let stray = '';
      try { stray = execFileSync('pgrep', ['-fl', 'ghost-render-core'], { encoding: 'utf8' }).trim(); } catch { /* none */ }
      t.knownOnSoftware('no ghost-render-core left on the machine', stray === '', stray, QUIT_STALL);
    }
  },
};
