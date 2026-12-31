// Starts the packaged app with a small show and checks that it runs.
// node scripts/ci/pro-check.mjs <path to the app's program>
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import WebSocket from 'ws';

const app = path.resolve(process.argv[2]);
const out = path.resolve('check-out');
fs.mkdirSync(out, { recursive: true });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pro check '));
const profile = path.join(dir, 'profile');
fs.mkdirSync(profile);
fs.writeFileSync(path.join(profile, '.ga-profile-migrated.json'), '{"at":"check","copied":[]}');
const picture = path.join(dir, 'picture one.jpg');
fs.copyFileSync(fs.readdirSync('public/ISF/thumbnails').filter((f) => f.endsWith('.jpg')).map((f) => `public/ISF/thumbnails/${f}`)[0], picture);
const page = (animationType, htmlCode) => ({ type: animationType, name: animationType, src: 'js-animation', jsAnimation: { animationType, htmlCode, params: [], paramValues: {} } });
const sources = {
  picture: { type: 'image', name: 'picture one.jpg', src: pathToFileURL(picture).href.replace('file:///', 'ghost-asset://localhost/'), _assetRef: { kind: 'file', originalPath: picture, name: 'picture one.jpg' } },
  three: page('threejs', '<!DOCTYPE html><body style="margin:0"><script type="module">import * as THREE from "three";const s=new THREE.Scene(),c=new THREE.PerspectiveCamera(50,innerWidth/innerHeight,.1,50);c.position.z=3;const r=new THREE.WebGLRenderer();r.setSize(innerWidth,innerHeight);document.body.appendChild(r.domElement);const m=new THREE.Mesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshNormalMaterial());s.add(m);(function l(){requestAnimationFrame(l);m.rotation.y+=.05;r.render(s,c)})();</script></body>'),
  p5: page('p5js', '<html><body><script>function setup(){createCanvas(640,360);}function draw(){background(20,60,220);fill(255);circle(320+40*sin(frameCount*.1),180,200);}</script></body></html>'),
};
const layers = Object.entries(sources).map(([id, source]) => ({ id, name: id, type: 'media', visible: true, position: { x: 0, y: 0 }, source: { id: `s-${id}`, ...source } }));
const show = path.join(dir, 'show.gha');
fs.writeFileSync(show, JSON.stringify({ version: '1.0', project: { id: 'check', name: 'check', width: 640, height: 360, layers } }));

const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const child = spawn(app, [`--user-data-dir=${profile}`, '--remote-debugging-port=9333', '--mute-audio', '--lang=en', '--use-mock-keychain',
  '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', ...(process.platform === 'linux' ? ['--no-sandbox', '--use-angle=swiftshader'] : []), show],
  { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GA_USER_DATA_DIR: profile } });
let log = '';
for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { log += d; });
let gone = null;
child.on('exit', (code) => { gone = code ?? 'killed'; log += `\n[exit ${code}]`; });
const bad = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) bad.push(what); };

const list = async () => { try { return await (await fetch('http://127.0.0.1:9333/json/list')).json(); } catch { return []; } };
let target;
for (let i = 0; i < 120 && !target; i++) { await nap(1000); target = (await list()).find((t) => t.type === 'page' && t.url.startsWith('file:') && /index\.html/.test(t.url)); }
if (!target) { console.log(log.slice(-4000)); throw new Error('the app never opened its window'); }
const ws = new WebSocket(target.webSocketDebuggerUrl, { maxPayload: 1 << 28 });
await new Promise((r) => ws.on('open', r));
let n = 0;
const waiting = new Map();
ws.on('message', (d) => { const m = JSON.parse(d); waiting.get(m.id)?.(m); });
const send = (method, params = {}) => new Promise((r) => { const id = ++n; waiting.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
const ev = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text);
  return r.result?.result?.value;
};
const state = `(()=>{let p;window.__ghostArcade?.project?.subscribe?.(v=>p=v)?.();return p})()`;
for (let i = 0; i < 120; i++) { if ((await ev(`${state}?.layers?.length ?? 0`)) === layers.length) break; await nap(1000); }
check((await ev(`${state}?.layers?.length ?? 0`)) === layers.length, 'the show opened with all its layers');
const wanted = process.env.WANT_VERSION ?? JSON.parse(fs.readFileSync('package.json', 'utf8')).version;
check((await ev(`document.body.innerText`)).includes(wanted), `the app says ${wanted}`);
console.log(`     ${(await ev(`navigator.userAgent`)).match(/Electron\/[\d.]+/)?.[0]}`);
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });

// The render core: ready, and drawing one picture after another (a software driver takes its time).
const status = `window.electronAPI.invoke('native_renderer_get_status').catch(e=>({error:String(e)}))`;
let ready = null;
for (let i = 0; i < 240; i++) { ready = await ev(status); if (ready?.backend_ready) break; await nap(1000); }
check(!!ready?.backend_ready, `the render core is ready (${ready?.backend ?? ''} ${ready?.adapter_name ?? ready?.adapter ?? ready?.error ?? ''})`);
const drawn = `${status}.then((s) => s?.frames_presented ?? null)`;
const t0 = Date.now();
const line = [];
let seen = 0;
for (let i = 0; i < 60; i++) {
  seen = (await ev(drawn)) ?? seen;
  line.push(`${Math.round((Date.now() - t0) / 1000)}s:${seen}`);
  if (seen >= 10) break;
  await nap(5000);
}
console.log(`     pictures drawn: ${line.join(' ')}`);
check(seen >= 2, 'the render core keeps drawing');
// The show's pages run in windows of their own, apart from the editor.
let pages = [];
for (let i = 0; i < 40; i++) { pages = (await list()).filter((t) => t.url.startsWith('ghost-js:')); if (pages.length >= 2) break; await nap(1500); }
check(pages.length >= 2, `the show's pages play apart from the editor (${pages.length})`);
const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 80 });
if (shot.result?.data) fs.writeFileSync(path.join(out, `${process.platform}-window.jpg`), Buffer.from(shot.result.data, 'base64'));
check(gone === null, 'the app is still running');
fs.writeFileSync(path.join(out, `${process.platform}-log.txt`), log);
ws.close();
child.kill();
console.log(bad.length ? `${bad.length} failed` : 'all good');
if (bad.length) console.log(log.split('\n').filter((l) => /error|fail/i.test(l)).slice(0, 40).join('\n'));
setTimeout(() => process.exit(bad.length ? 1 : 0), 1500);
