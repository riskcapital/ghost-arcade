// Starts the packaged Studio with a small show and checks what it draws.
// node scripts/ci/studio-check.mjs <path to the app's program>
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import WebSocket from 'ws';

const app = path.resolve(process.argv[2]);
const out = path.resolve('check-out');
fs.mkdirSync(out, { recursive: true });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio check '));
const picture = path.join(dir, 'picture one.jpg');
fs.copyFileSync('public/ISF/thumbnails/AF02-FaultAtlas.jpg', picture);
const isf = (name) => {
  const code = fs.readFileSync(`public/ISF/${name}.fs`, 'utf8');
  return { type: 'shader', name, src: `/ISF/${name}.fs`, shaderCode: code, shaderInputs: [], shaderValues: {} };
};
const page = (animationType, htmlCode) => ({ type: animationType, name: animationType, src: 'js-animation', jsAnimation: { animationType, htmlCode } });
const sources = {
  picture: { type: 'image', name: 'picture one.jpg', src: pathToFileURL(picture).href.replace('file:///', 'ghost-asset://localhost/'), _assetRef: { kind: 'file', originalPath: picture, name: 'picture one.jpg' } },
  whalebone: isf('AF01-Whalebone'),
  faultatlas: isf('AF02-FaultAtlas'),
  vhs: isf('GLX-VHSRoll'),
  three: page('threejs', '<!DOCTYPE html><body style="margin:0"><script type="module">import * as THREE from "three";const s=new THREE.Scene(),c=new THREE.PerspectiveCamera(50,innerWidth/innerHeight,.1,50);c.position.z=3;const r=new THREE.WebGLRenderer();r.setSize(innerWidth,innerHeight);document.body.appendChild(r.domElement);const m=new THREE.Mesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshNormalMaterial());s.add(m);(function l(){requestAnimationFrame(l);m.rotation.y+=.05;r.render(s,c)})();</script></body>'),
  p5: page('p5js', '<html><body><script>function setup(){createCanvas(640,360);}function draw(){background(20,60,220);fill(255);circle(320+40*sin(frameCount*.1),180,200);}</script></body></html>'),
};
const layers = Object.entries(sources).map(([id, source], i) => ({ id, name: id, type: 'media', visible: i === 0, position: { x: 0, y: 0 }, source: { id: `s-${id}`, ...source } }));
const show = path.join(dir, 'show.gha');
fs.writeFileSync(show, JSON.stringify({ version: '1.0', project: { id: 'check', name: 'check', width: 640, height: 360, layers } }));

const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const child = spawn(app, [`--user-data-dir=${path.join(dir, 'profile')}`, '--remote-debugging-port=9333', '--mute-audio', '--lang=en',
  '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', ...(process.platform === 'linux' ? ['--no-sandbox', '--use-angle=swiftshader'] : []), show], { stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { log += d; });
child.on('exit', (code) => { log += `\n[exit ${code}]`; });
const bad = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) bad.push(what); };

let target;
for (let i = 0; i < 90 && !target; i++) {
  await nap(1000);
  try { target = (await (await fetch('http://127.0.0.1:9333/json/list')).json()).find((t) => t.type === 'page' && !t.url.startsWith('devtools:')); } catch { /* not up yet */ }
}
if (!target) { console.log(log.slice(-4000)); throw new Error('the app never opened a window'); }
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
const state = `(()=>{let p;window.__ghostArcade?.project.subscribe(v=>p=v)();return p})()`;
for (let i = 0; i < 90; i++) { if ((await ev(`${state}?.layers?.length ?? 0`)) === layers.length) break; await nap(1000); }
check((await ev(`${state}?.layers?.length ?? 0`)) === layers.length, 'the show opened with all its layers');
const wanted = JSON.parse(fs.readFileSync('package.json', 'utf8')).version;
check((await ev(`document.body.innerText`)).includes(`v${wanted}`), `the app says v${wanted}`);
const api = await ev(`Object.keys(window.electronAPI ?? {})`);
check(api.length > 2, `the app's own commands are there (${api.join(' ')})`);

const grab = `(async()=>{const v=window.__ghostarcadeOutputCanvas;const k=document.createElement('canvas');k.width=64;k.height=36;const g=k.getContext('2d',{willReadFrequently:true});await new Promise(r=>requestAnimationFrame(r));g.drawImage(v,0,0,64,36);return {d:[...g.getImageData(0,0,64,36).data],pic:v.toDataURL('image/jpeg',.8)}})()`;
for (const { id } of layers) {
  await ev(`(()=>{const P=window.__ghostArcade.project;for(const l of ${state}.layers)P.updateLayer(l.id,{visible:l.id===${JSON.stringify(id)}},{history:false});return 1})()`);
  let lit = 0;
  let spread = 0;
  let moved = 0;
  let a;
  for (let t = 0; t < 25 && !(lit > 3 && spread > 8 && (moved > 0.2 || id === 'picture')); t++) {
    await nap(1500);
    a = await ev(grab);
    await nap(700);
    const b = await ev(grab);
    const lum = [];
    moved = 0;
    for (let j = 0; j < a.d.length; j += 4) { lum.push((a.d[j] + a.d[j + 1] + a.d[j + 2]) / 3); moved += Math.abs(a.d[j] - b.d[j]) + Math.abs(a.d[j + 2] - b.d[j + 2]); }
    moved /= lum.length;
    lit = lum.reduce((s, v) => s + v, 0) / lum.length;
    spread = Math.max(...lum) - Math.min(...lum);
  }
  fs.writeFileSync(path.join(out, `${process.platform}-${id}.jpg`), Buffer.from(a.pic.split(',')[1], 'base64'));
  check(lit > 3 && spread > 8 && (moved > 0.2 || id === 'picture'), `${id}: brightness ${lit.toFixed(1)}, contrast ${spread.toFixed(0)}, movement ${moved.toFixed(2)}`);
}
const frames = await ev(`[...document.querySelectorAll('iframe')].map(f=>f.getAttribute('sandbox'))`);
check(frames.length > 0 && frames.every((s) => s === 'allow-scripts'), `pages of a show play closed off (${JSON.stringify(frames)})`);
const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 80 });
if (shot.result?.data) fs.writeFileSync(path.join(out, `${process.platform}-window.jpg`), Buffer.from(shot.result.data, 'base64'));
fs.writeFileSync(path.join(out, `${process.platform}-log.txt`), log);
ws.close();
child.kill();
console.log(bad.length ? `${bad.length} failed` : 'all good');
if (bad.length) console.log(log.split('\n').filter((l) => /error|fail/i.test(l)).slice(0, 40).join('\n'));
process.exit(bad.length ? 1 : 0);
