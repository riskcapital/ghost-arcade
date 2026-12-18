// Signal Rover: an endless generated world with a rover to drive, lit through a running day, moving with the music.
//
// Startup builds the composed mountain pocket (terrain with erosion, rocks, plants, the tarn, the sky and the light
// rig), then streams the endless world around the rover. Nothing is loaded but three.js: no models, textures or
// images. Sliders arrive in window.shaderParams and the music in window.ghostAudio, both read every frame.
//
// Music: each beat rolls a ring of warp out across the land from the rover (warp.js), the bass swells it, and the
// rover's headlight beam takes its colour, brightness and width from the music.
import * as THREE from 'three';
import { rng } from './rng.js';
import { buildField, buildTerrain } from './terrain.js';
import { surfaceMaterial } from './surface.js';
import { buildRocks } from './rocks.js';
import { buildVegetation, SMALL_LAYER } from './vegetation.js';
import { buildSky, buildLights, applyPreset } from './sky.js';
import { buildWater } from './water.js';
import { TIERS } from './quality.js';
import { PRESETS } from './presets.js';
import { createWorld, domes, inCrown, WATER, CHUNK } from './world.js';
import { createRover } from './rover.js';
import { lightAt } from './daycycle.js';
import { createWarp } from './warp.js';

const SEED = 2817;
const gp = () => window.shaderParams || {};
const param = (name, fallback) => { const v = gp()[name]; return typeof v === 'number' && isFinite(v) ? v : fallback; };
const paramOn = (name, fallback) => { const v = gp()[name]; return typeof v === 'boolean' ? v : fallback; };
const paramText = (name, fallback) => { const v = gp()[name]; return typeof v === 'string' ? v : fallback; };
const audio = () => window.ghostAudio || {};
const frame = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));

const canvas = document.createElement('canvas');
canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;display:block';
document.body.appendChild(canvas);

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(1);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x000000, 0.002);
const camera = new THREE.PerspectiveCamera(44, 1, 0.3, 4000);
camera.layers.enable(SMALL_LAYER);
const wind = { time: { value: 0 }, strength: { value: 1 } };
const wet = { value: 0 };
const warp = createWarp();

// quality: 'Auto' starts on High and steps down to Lite once if frames run long after a build.
const state = { tier: null, building: false, stepped: false, quality: null };
const wantedTier = () => {
  const q = paramText('quality', 'Auto').toLowerCase();
  return q === 'lite' ? 'lite' : q === 'high' ? 'high' : state.stepped ? 'lite' : 'high';
};

let world = null, sky = null, rig = null, water = null, ex = null, rover = null;

const dispose = (obj) => obj.traverse(o => {
  if (o.geometry) o.geometry.dispose();
  if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.dispose());
});

// Layout picked from the field: where the rover starts, where the standing stone goes, which way it faces. Trees and
// large rocks keep out of the sight lines from the start to the tarn and the stone.
function layout(field) {
  const r = rng(field.seed, 'compose');
  const view = { x: r.range(-5, 5), z: 45 };
  const toTarn = Math.atan2(field.tarn.x - view.x, field.tarn.z - view.z);
  let best = null;
  for (let i = 0; i < 60; i++) {
    const a = toTarn + r.range(0.26, 0.36), d = r.range(15, 18);
    const x = view.x + Math.sin(a) * d, z = view.z + Math.cos(a) * d;
    const slope = 1 - field.normal(x, z, 1.5).y;
    if (!best || slope < best.slope) best = { x, z, slope };
  }
  const face = Math.atan2(view.x - best.x, view.z - best.z) + 0.55;
  const sight = (x, z, w) => {
    const ax = view.x, az = view.z, bx = field.tarn.x, bz = field.tarn.z, dx = bx - ax, dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    return Math.hypot(x - ax - dx * t, z - az - dz * t) < w * (0.4 + 0.6 * (1 - t));
  };
  const near = (x, z, w) => {
    const dx = best.x - view.x, dz = best.z - view.z, t = Math.max(0, Math.min(1, ((x - view.x) * dx + (z - view.z) * dz) / (dx * dx + dz * dz)));
    return Math.hypot(x - view.x - dx * t, z - view.z - dz * t) < w * 0.6;
  };
  return { view, anchor: { x: best.x, z: best.z, face }, sight: (x, z, w) => sight(x, z, w) || near(x, z, w) };
}

async function build() {
  if (state.building) return;
  state.building = true;
  const tier = TIERS[wantedTier()];
  state.tier = tier.name;
  await frame();
  // A rebuild (Auto stepping down to Lite) keeps the rover where it is, heading the same way.
  const keep = rover ? { x: rover.state.x, z: rover.state.z, yaw: rover.state.yaw, heading: wander.heading, goal: wander.goal } : null;
  leaveWorld();
  if (world) { scene.remove(world.group); dispose(world.group); water && water.dispose(); }
  if (sky) { scene.remove(sky.mesh); dispose(sky.mesh); }
  if (rig) { [rig.key, rig.key.target, rig.hemi, rig.lamp, rig.lamp.target, rig.lampBody].forEach(o => scene.remove(o)); rig.key.dispose(); rig.lamp.dispose(); }

  const preset = PRESETS.dusk;
  const field = await buildField(SEED, tier, frame);
  field.tarn.level = field.tarn.floor + preset.water;
  const lay = layout(field);
  await frame();

  const group = new THREE.Group();
  const ter = buildTerrain(field, tier, preset);
  ter.far.dispose();                                     // the streamed world replaces the far range
  const groundMat = surfaceMaterial({ rockAttr: 'aRock', wet, scale: 1, bump: 0.7 });
  const core = new THREE.Mesh(ter.core, groundMat);
  core.receiveShadow = core.castShadow = true;
  const skirt = new THREE.Mesh(ter.skirt, new THREE.MeshStandardMaterial({ color: 0x2a2724, roughness: 1 }));
  group.add(core, skirt);
  group.add(buildRocks(field, tier, lay, wet).group);
  water = buildWater(field, tier, renderer, warp);
  water.setLevel(preset.water);
  group.add(water.mesh);
  group.add(buildVegetation(field, tier, lay, preset, wind).group);
  scene.add(group);

  sky = buildSky(SEED);
  scene.add(sky.mesh);
  rig = buildLights(scene, tier);
  rig.key.shadow.camera.layers.enable(SMALL_LAYER);   // shrubs still cast shadows
  world = { group, field, ter, lay };
  applyPreset(preset, rig, sky, scene, renderer);
  water.u.uSky.value.set(preset.sky.horizon).lerp(new THREE.Color(preset.sky.zenith), 0.35);
  renderer.shadowMap.needsUpdate = true;
  resize();
  enterWorld(keep);
  state.building = false;
  perf.reset();
}

// Auto quality: High until the page cannot keep 60 fps, then Lite (once). Judged on the mean frame time over three
// seconds, so frames that slip a vsync now and then count, and a single long frame (a chunk being built) does not.
const perf = {
  samples: [], reset() { this.samples = []; },
  add(ms) {
    if (paramText('quality', 'Auto').toLowerCase() !== 'auto' || state.tier !== 'high' || state.stepped || state.building || ms > 80) return;
    this.samples.push(ms);
    if (this.samples.length === 180) {
      const mean = this.samples.reduce((a, b) => a + b, 0) / this.samples.length;
      if (mean > 18.2) { state.stepped = true; build(); }
      this.samples = [];
    }
  },
};

function resize() {
  const w = innerWidth, h = innerHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.fov = w / h < 0.9 ? 58 : 44;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);

// The endless world, the rover and the moving light. The composed pocket stays at the origin as chunk 0,0.
const groundAt = (x, z) => (Math.max(Math.abs(x), Math.abs(z)) <= CHUNK / 2 ? world.field.sample(x, z) : ex.height(x, z));
const waterAt = (x, z) => {
  const t = world.field.tarn;
  return Math.max(Math.abs(x), Math.abs(z)) <= CHUNK / 2 && Math.hypot(x - t.x, (z - t.z) * 1.25) < t.r * 2 ? t.level : WATER;
};
let start = null;
function enterWorld(keep = null) {
  ex = createWorld(SEED, TIERS[state.tier], scene, wind, wet);
  // Obstacles in the composed pocket: tree and rock instances, and the standing stone.
  const pocketObst = [];
  const mm = new THREE.Matrix4(), pp = new THREE.Vector3(), qq = new THREE.Quaternion(), ss = new THREE.Vector3();
  world.group.traverse(o => {
    if (!o.userData.obstacle) return;
    if (o.isInstancedMesh) for (let i = 0; i < o.count; i++) {
      o.getMatrixAt(i, mm); mm.decompose(pp, qq, ss);
      if (o.userData.obstacle === 'tree') pocketObst.push([pp.x, pp.z, 0.35 + ss.y * 0.03, 0, ss.y, pp.y]);
      else if (Math.max(ss.x, ss.z) > 0.3) pocketObst.push([pp.x, pp.z, Math.max(ss.x, ss.z) * 0.95, Math.max(0.05, pp.y + ss.y - groundAt(pp.x, pp.z))]);
    } else pocketObst.push([o.position.x, o.position.z, 0.75, 0]);
  });
  const hit = (x, z, rad) => {
    if (Math.max(Math.abs(x), Math.abs(z)) <= CHUNK / 2 + 2) for (const o of pocketObst) if (!o[3] && Math.hypot(x - o[0], z - o[1]) < o[2] + rad) return o;
    return ex ? ex.hit(x, z, rad) : null;
  };
  const bump = (x, z) => Math.max(Math.max(Math.abs(x), Math.abs(z)) <= CHUNK / 2 + 4 ? domes(pocketObst, x, z) : 0, ex ? ex.bump(x, z) : 0);
  const crown = (x, z, y) => (Math.max(Math.abs(x), Math.abs(z)) <= CHUNK / 2 + 8 && inCrown(pocketObst, x, z, y)) || (ex ? ex.crown(x, z, y) : false);
  rover = createRover(scene, camera, groundAt, waterAt, hit, bump, crown);
  obstacleAt = hit;
  rover.setVisible(true);
  const v = world.lay.view, t = world.field.tarn;
  start = { x: v.x, z: v.z - 6, yaw: Math.atan2(-(t.x - v.x), -(t.z - v.z)) };
  if (keep) {
    rover.place(keep.x, keep.z, keep.yaw);
    wander.heading = keep.heading; wander.goal = keep.goal;
  } else {
    rover.place(start.x, start.z, start.yaw);
    wander.heading = wander.goal = start.yaw;
  }
  warp.sweep(scene, o => o.userData.noWarp);
}
function leaveWorld() {
  if (ex) { ex.dispose(); ex = null; }
  if (rover) { rover.dispose(); rover = null; }
}

// Autopilot with no destination: it wanders. A slowly turning wish direction sets the general way; a few times a
// second it feels out seven headings around its own and takes the one with the gentlest ground, the fewest trunks
// and rocks and the least deep water, so it keeps to valleys, meadows and shores rather than forest and cliffs.
const wander = { heading: 0, goal: 0, t: 0, look: 0 };
let obstacleAt = () => null;
const progress = { x: 0, z: 0, t: 0 };
function wanderTarget(pos, dt) {
  wander.t += dt;
  // Boxed in (a ravine, a ledge it cannot climb): little ground covered in four seconds, so turn round.
  progress.t += dt;
  if (progress.t > 4) {
    if (Math.hypot(pos.x - progress.x, pos.z - progress.z) < 3) wander.heading = wander.goal = rover.state.yaw + Math.PI * (0.8 + 0.4 * Math.random());
    progress.x = pos.x; progress.z = pos.z; progress.t = 0;
  }
  const wish = wander.heading + Math.sin(wander.t * 0.09) * 0.8 + Math.sin(wander.t * 0.031 + 1.3) * 0.6;
  if ((wander.look -= dt) <= 0) {
    wander.look = 0.25;
    let best = Infinity;
    for (let k = -3; k <= 3; k++) {
      const a = wander.heading + k * 0.38;
      let score = Math.abs(k) * 0.12 + 0.35 * Math.abs(Math.atan2(Math.sin(a - wish), Math.cos(a - wish)));
      let px = pos.x, pz = pos.z, ph = groundAt(px, pz);
      for (const d of [5, 10, 16, 24]) {
        const x = pos.x - Math.sin(a) * d, z = pos.z - Math.cos(a) * d, h = groundAt(x, z);
        const grade = (h - ph) / Math.hypot(x - px, z - pz);
        score += Math.max(0, Math.abs(grade) - 0.22) * 9 + (grade > 0.5 ? 6 : 0);
        if (obstacleAt(x, z, 1.6)) score += 1.5;
        if (waterAt(x, z) - h > 0.45) score += 0.6;
        px = x; pz = z; ph = h;
      }
      if (score < best) { best = score; wander.goal = a; }
    }
  }
  let d = wander.goal - wander.heading; d = Math.atan2(Math.sin(d), Math.cos(d));
  wander.heading += Math.max(-dt * 0.7, Math.min(dt * 0.7, d));
  // Follow where the rover actually points too, so a detour round a rock does not leave the target behind it.
  let y = rover.state.yaw - wander.heading; y = Math.atan2(Math.sin(y), Math.cos(y));
  wander.heading += y * Math.min(1, dt * 0.2);
  return { x: pos.x - Math.sin(wander.heading) * 30, z: pos.z - Math.cos(wander.heading) * 30 };
}

// Music. Smoothed levels (fast attack, slower release) so nothing jitters, and beat events: a hit on each kick or beat,
// at most one every 0.22 s. With no music playing, a soft one-a-second pulse keeps the land moving (the beam keeps
// its colour then).
const music = { level: 0, bass: 0, beatEnv: 0, band: 0, hue: 0, hueGoal: 0, lastHit: 0, sinceHit: 9, quiet: 9, idle: 0, hits: 0, swell: 0 };
function follow(cur, target, dt, up, down) { return cur + (target - cur) * (1 - Math.exp(-dt * (target > cur ? up : down))); }
function listen(dt) {
  const a = audio();
  const live = !!a.active || (a.level || 0) > 0.02;
  music.quiet = live ? 0 : music.quiet + dt;
  music.level = follow(music.level, a.level || 0, dt, 14, 3);
  music.bass = follow(music.bass, a.bass || 0, dt, 12, 2.5);
  const hitLevel = Math.max(a.kick || 0, a.beat || 0);
  let hit = 0;
  music.sinceHit += dt;
  music.resting = false;
  if (music.quiet < 2) {
    if (hitLevel > 0.55 && music.lastHit <= 0.55 && music.sinceHit > 0.22) hit = Math.min(1, 0.6 + 0.4 * hitLevel);
  } else {
    music.idle += dt;
    if (music.idle >= 1) { music.idle -= 1; hit = 0.55; }
    music.resting = true;
  }
  music.lastHit = hitLevel;
  if (hit) { music.sinceHit = 0; music.hits++; }
  return hit;
}

const baseColor = new THREE.Color(), beamColor = new THREE.Color(), hsl = { h: 0, s: 0, l: 0 };
const HUE_STEPS = [0, 0.07, -0.06, 0.5];
function beat(hit, dt, pos) {
  const react = Math.max(0, param('react', 1));
  const amount = Math.max(0, param('warp', 1));
  if (hit && react > 0) {
    if (amount > 0) warp.pulse(pos.x, pos.z, 1.4 * amount * Math.min(1.5, react) * hit);
    if (!music.resting) {
      music.beatEnv = Math.max(music.beatEnv, hit);
      music.band = 0.001;
      // Each beat moves the beam's hue to the next step of a four-beat pattern around the chosen colour: home, a
      // little warmer, a little cooler, and the opposite colour on the fourth beat. With no beats it settles home.
      music.hueGoal = HUE_STEPS[music.hits % 4] * Math.min(1, react);
      music.hueTimer = 0;
    }
  }
  music.hueTimer = (music.hueTimer || 0) + dt;
  if (music.hueTimer > 2.5) music.hueGoal *= Math.exp(-dt * 1.5);
  { let d = music.hueGoal - music.hue; d -= Math.round(d); music.hue += d * (1 - Math.exp(-dt * 6)); }
  music.beatEnv *= Math.exp(-dt * 4.5);
  if (music.band > 0) { music.band += dt / 0.55; if (music.band >= 1) music.band = 0; }
  // Bass swell under the rings.
  music.swell = follow(music.swell, music.bass * react * amount, dt, 3, 1.2);
  warp.u.uGaSwell.value.x = music.swell * 1.1;
  warp.u.uGaSwell.value.y += dt * (0.5 + 1.2 * music.bass);

  // Beam: colour, brightness and width.
  const c = gp().beamColor;
  if (Array.isArray(c) && c.length >= 3) baseColor.setRGB(+c[0] || 0, +c[1] || 0, +c[2] || 0, THREE.SRGBColorSpace);
  else baseColor.setRGB(1, 0.82, 0.6, THREE.SRGBColorSpace);
  baseColor.getHSL(hsl);
  beamColor.setHSL((hsl.h + music.hue + 10) % 1, Math.min(1, hsl.s + 0.35 * music.beatEnv * react), hsl.l);
  const st = rover.style;
  st.color.copy(beamColor);
  st.intensity = Math.max(0, param('beam', 1)) * (0.65 + react * (0.6 * music.level + 0.9 * music.beatEnv));
  st.width = 1 + react * (0.5 * music.bass + 0.25 * music.beatEnv);
  st.band = music.band;
  st.pulse = music.beatEnv * react;
  // The rolling crest glows faintly in the beam's colour.
  warp.u.uGaCrest.value.copy(baseColor).multiplyScalar(0.12 * Math.min(1, amount) * Math.min(1, react));
}

// Render loop.
let last = performance.now(), clock = 0, dayTime = param('timeOfDay', 0.76), sweepIn = 0;
const fpsWin = [];
function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (!world || !rover || state.building) return;
  const q = wantedTier();
  if (q !== state.tier) { build(); return; }
  clock += dt;
  wind.time.value = clock;
  sky.u.uTime.value = clock;
  water.u.uTime.value = clock;
  warp.u.uGaTime.value = clock;

  if (paramOn('runDay', false)) dayTime += dt / 480 * param('daySpeed', 1);
  else dayTime = param('timeOfDay', 0.76);
  const p = lightAt(dayTime);
  const pos0 = rover.position;
  const auto = paramOn('autopilot', true) ? { ...wanderTarget(pos0, dt), speed: param('speed', 0.55) } : null;
  const pos = rover.update(dt, p.night, auto, { orbit: param('camOrbit', 0.15), dist: param('camDistance', 6), angle: param('camAngle', 0.06) });
  warp.u.uGaHome.value.copy(pos);
  beat(listen(dt), dt, pos);
  ex.update(pos);
  // New chunks and grass tiles reuse shared materials; this only catches the odd new one.
  if ((sweepIn -= dt) <= 0) { sweepIn = 0.5; warp.sweep(scene, o => o.userData.noWarp); }
  // Shadows follow the rover; the target snaps to 2 m steps so the shadow map does not shimmer.
  rig.key.target.position.set(Math.round(pos.x / 2) * 2, pos.y, Math.round(pos.z / 2) * 2);
  applyPreset(p, rig, sky, scene, renderer);
  water.mesh.visible = Math.hypot(pos.x, pos.z) < 160;
  water.u.uSky.value.copy(p.sky.horizon).lerp(p.sky.zenith, 0.35);
  water.u.uSun.value.set(...p.sun).normalize();
  water.u.uSunColor.value.copy(p.sunColor);

  sky.mesh.position.copy(camera.position);
  water.reflect(scene, camera, canvas.width, canvas.height);
  renderer.render(scene, camera);
  perf.add(dt * 1000);
  fpsWin.push(now); while (fpsWin.length && now - fpsWin[0] > 1000) fpsWin.shift();
}

// For automated checks: the rover, the warp and the frame rate the page reaches.
window.__rover = {
  state, music, warp, renderer, scene, camera,
  get water() { return water; }, get rig() { return rig; }, get world() { return ex; },
  get pos() { return rover ? rover.position.clone() : null; },
  get yaw() { return rover ? rover.state.yaw : null; },
  get speed() { return rover ? rover.speed : null; },
  get camDist() { return rover ? camera.position.distanceTo(rover.position) : null; },
  get fps() { return fpsWin.length; },
  reset() { if (rover && start) rover.place(start.x, start.z, start.yaw); },
  get beam() { return rover ? { color: rover.style.color.getHexString(), intensity: rover.style.intensity, width: rover.style.width } : null; },
};

build().then(() => requestAnimationFrame(loop));
