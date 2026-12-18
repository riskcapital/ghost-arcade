// The rover: a small four-wheeled explorer, built from primitives (studio design, not based on any character).
// Low chassis on rocker arms, a roll cage, a front sensor bar with a scanning LED strip, a spinning lidar block,
// coloured cables, blinking status lights and a headlight that throws a visible beam. It sits on the height function:
// the body takes the average of the four wheel contact heights and tilts to match, so it climbs and rolls over the land.
//
// Driving: W/S or up/down throttle, A/D or left/right steer, Shift for more speed, Space to jump, Q/E to swing the
// chase camera around the rover. Keys reach the page from Ghost Arcade's Drive switch. With nobody at the keys for a
// moment, the autopilot (if it is on) takes over again.
import * as THREE from 'three';
import { clamp } from './rng.js';

function buildBody() {
  const g = new THREE.Group();
  const paint = new THREE.MeshStandardMaterial({ color: 0xc9b48a, roughness: 0.55, metalness: 0.25 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x24262a, roughness: 0.8, metalness: 0.2 });
  const metal = new THREE.MeshStandardMaterial({ color: 0x8a8f96, roughness: 0.35, metalness: 0.8 });
  const lensMat = new THREE.MeshStandardMaterial({ color: 0x0b0f14, roughness: 0.05, metalness: 0.9, emissive: 0x2a7bff, emissiveIntensity: 0.6 });
  const lampMat = new THREE.MeshStandardMaterial({ color: 0xfff1d6, emissive: 0xffd9a0, emissiveIntensity: 0 });
  const add = (geo, mat, x, y, z, parent = g) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; parent.add(m); return m; };

  // Chassis: a bevelled tub, darker skid plate under it.
  const shape = new THREE.Shape();
  const W = 0.62, L = 0.9, rr = 0.12;
  shape.moveTo(-W / 2 + rr, -L / 2); shape.lineTo(W / 2 - rr, -L / 2); shape.quadraticCurveTo(W / 2, -L / 2, W / 2, -L / 2 + rr);
  shape.lineTo(W / 2, L / 2 - rr); shape.quadraticCurveTo(W / 2, L / 2, W / 2 - rr, L / 2); shape.lineTo(-W / 2 + rr, L / 2);
  shape.quadraticCurveTo(-W / 2, L / 2, -W / 2, L / 2 - rr); shape.lineTo(-W / 2, -L / 2 + rr); shape.quadraticCurveTo(-W / 2, -L / 2, -W / 2 + rr, -L / 2);
  const tub = new THREE.ExtrudeGeometry(shape, { depth: 0.26, bevelEnabled: true, bevelSize: 0.04, bevelThickness: 0.04, bevelSegments: 3 });
  tub.rotateX(-Math.PI / 2);
  add(tub, paint, 0, 0.36, 0);
  add(new THREE.BoxGeometry(0.5, 0.06, 0.8), dark, 0, 0.33, 0);
  // Roll cage: two hoops and a top rail, so the deck reads as a little work vehicle.
  for (const z of [-0.2, 0.3]) {
    const hoop = new THREE.CurvePath();
    hoop.add(new THREE.CubicBezierCurve3(new THREE.Vector3(-0.27, 0.66, z), new THREE.Vector3(-0.27, 0.92, z), new THREE.Vector3(0.27, 0.92, z), new THREE.Vector3(0.27, 0.66, z)));
    add(new THREE.TubeGeometry(hoop, 16, 0.014, 6), metal, 0, 0, 0);
  }
  add(new THREE.CylinderGeometry(0.012, 0.012, 0.5, 6).rotateX(Math.PI / 2), metal, 0.16, 0.86, 0.05);
  add(new THREE.CylinderGeometry(0.012, 0.012, 0.5, 6).rotateX(Math.PI / 2), metal, -0.16, 0.86, 0.05);
  // Deck: solar panel at the back, a battery box and an electronics box with a vent grille.
  const panel = add(new THREE.BoxGeometry(0.4, 0.02, 0.26), new THREE.MeshStandardMaterial({ color: 0x1b2a4a, roughness: 0.2, metalness: 0.6 }), 0, 0.72, 0.28);
  panel.rotation.x = -0.18;
  for (let k = 0; k < 3; k++) add(new THREE.BoxGeometry(0.405, 0.022, 0.006), metal, 0, 0.72 + (k - 1) * 0.015, 0.28 + (k - 1) * 0.08).rotation.x = -0.18;
  add(new THREE.BoxGeometry(0.2, 0.1, 0.16), dark, -0.12, 0.72, 0.0);
  const ebox = add(new THREE.BoxGeometry(0.16, 0.12, 0.14), paint, 0.14, 0.73, -0.02);
  for (let k = 0; k < 4; k++) add(new THREE.BoxGeometry(0.003, 0.08, 0.1), dark, 0.222, 0, -0.02 + 0 * k, ebox).position.set(0.081, 0, -0.045 + k * 0.03);
  // Front sensor bar: a wide visor with a strip of scanner LEDs, and a spinning lidar block on a short post.
  const head = new THREE.Group(); head.position.set(0, 0.74, -0.34); g.add(head);
  add(new THREE.BoxGeometry(0.46, 0.11, 0.12), dark, 0, 0, 0, head);
  add(new THREE.BoxGeometry(0.42, 0.06, 0.01), lensMat, 0, 0.005, -0.062, head);
  const scan = [];
  for (let k = 0; k < 8; k++) {
    const m = new THREE.MeshStandardMaterial({ color: 0x220806, emissive: 0xff3b2a, emissiveIntensity: 0 });
    add(new THREE.BoxGeometry(0.035, 0.022, 0.008), m, -0.175 + k * 0.05, 0.005, -0.068, head); scan.push(m);
  }
  add(new THREE.CylinderGeometry(0.018, 0.018, 0.12, 6), metal, 0, 0.88, -0.12);
  const lidar = new THREE.Group(); lidar.position.set(0, 0.97, -0.12); g.add(lidar);
  add(new THREE.BoxGeometry(0.11, 0.06, 0.11), dark, 0, 0, 0, lidar);
  add(new THREE.BoxGeometry(0.06, 0.025, 0.004), lensMat, 0, 0, -0.057, lidar);
  // Antenna with a blinking beacon, and a second short whip.
  add(new THREE.CylinderGeometry(0.005, 0.007, 0.42, 5), metal, -0.2, 0.98, 0.32);
  const beacon = new THREE.MeshStandardMaterial({ color: 0x331008, emissive: 0xff5a3c, emissiveIntensity: 0 });
  add(new THREE.SphereGeometry(0.02, 8, 6), beacon, -0.2, 1.2, 0.32);
  add(new THREE.CylinderGeometry(0.004, 0.006, 0.22, 5), metal, 0.2, 0.86, 0.36);
  // Status lights along both flanks: green, amber and blue, each blinking on its own rhythm.
  const status = [];
  [0x39ff7a, 0xffb020, 0x3aa0ff, 0x39ff7a].forEach((c, k) => {
    for (const side of [-1, 1]) {
      const m = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: c, emissiveIntensity: 0 });
      add(new THREE.BoxGeometry(0.008, 0.025, 0.035), m, side * 0.356, 0.52, -0.18 + k * 0.08); status.push({ m, rate: 0.7 + k * 0.53 + (side > 0 ? 0.21 : 0), phase: k * 1.7 + side });
    }
  });
  // Tail lights.
  const tail = new THREE.MeshStandardMaterial({ color: 0x300606, emissive: 0xff1a10, emissiveIntensity: 0.6 });
  add(new THREE.BoxGeometry(0.08, 0.03, 0.01), tail, -0.2, 0.52, 0.505); add(new THREE.BoxGeometry(0.08, 0.03, 0.01), tail, 0.2, 0.52, 0.505);
  // Wires: coloured cables loop from the electronics box to the sensor bar, the lidar, the antenna and the wheels.
  const wire = (c, pts, r = 0.008) => add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p))), 24, r, 5), new THREE.MeshStandardMaterial({ color: c, roughness: 0.6 }), 0, 0, 0);
  wire(0xd0342c, [[0.1, 0.78, -0.08], [0.06, 0.84, -0.2], [0.12, 0.8, -0.3]]);
  wire(0x2f6fd8, [[0.16, 0.79, -0.06], [0.04, 0.92, -0.08], [0.0, 0.95, -0.12]]);
  wire(0xe0b020, [[0.2, 0.7, 0.04], [0.12, 0.78, 0.2], [-0.12, 0.82, 0.34], [-0.2, 0.8, 0.32]]);
  wire(0x202020, [[-0.2, 0.72, -0.06], [-0.32, 0.6, -0.2], [-0.36, 0.4, -0.3]], 0.011);
  wire(0x202020, [[-0.2, 0.72, 0.06], [-0.32, 0.6, 0.2], [-0.36, 0.4, 0.3]], 0.011);
  wire(0xd0342c, [[0.2, 0.7, 0.02], [0.34, 0.6, 0.18], [0.36, 0.4, 0.3]]);
  wire(0x2f6fd8, [[0.2, 0.68, -0.06], [0.34, 0.58, -0.2], [0.36, 0.4, -0.3]]);
  // Headlights in the bumper.
  const lamp = add(new THREE.BoxGeometry(0.4, 0.04, 0.02), lampMat, 0, 0.56, -0.505);
  // Wheels on rocker arms.
  const wheels = [];
  const tyre = new THREE.CylinderGeometry(0.17, 0.17, 0.14, 20).rotateZ(Math.PI / 2);
  const hub = new THREE.CylinderGeometry(0.07, 0.07, 0.15, 10).rotateZ(Math.PI / 2);
  for (const [x, z] of [[-0.4, -0.36], [0.4, -0.36], [-0.4, 0.36], [0.4, 0.36]]) {
    const w = new THREE.Group(); w.position.set(x, 0.17, z); g.add(w);
    const t = add(tyre, dark, 0, 0, 0, w);
    // Tread blocks so the spin reads.
    for (let i = 0; i < 8; i++) { const b = add(new THREE.BoxGeometry(0.15, 0.03, 0.05), dark, 0, 0, 0, t); b.position.set(0, Math.cos(i * 0.785) * 0.17, Math.sin(i * 0.785) * 0.17); b.rotation.x = -i * 0.785; }
    add(hub, metal, 0, 0, 0, w);
    add(new THREE.BoxGeometry(0.04, 0.04, 0.3), metal, x > 0 ? -0.06 : 0.06, 0.14, z > 0 ? -0.12 : 0.12);
    wheels.push({ group: w, tyre: t });
  }
  return { g, head, wheels, lampMat, lensMat, scan, lidar, beacon, status };
}

// The headlight beam: an open cone, brightest at the lamp and fading along its length, with soft edges (bright where
// the view looks through the most light). A band of light runs down the beam on each beat.
const BEAM_VS = /* glsl */`
varying float vAlong; varying vec3 vN; varying vec3 vV;
void main(){
  vAlong = uv.y;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal); vV = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}`;
const BEAM_FS = /* glsl */`
uniform vec3 uColor; uniform float uIntensity, uBand;
varying float vAlong; varying vec3 vN; varying vec3 vV;
void main(){
  float facing = abs(dot(normalize(vN), normalize(vV)));
  float soft = pow(facing, 1.7);
  float fall = pow(1.0 - vAlong, 1.8) * smoothstep(0.0, 0.06, vAlong);
  float band = uBand > 0.0 ? exp(-pow((vAlong - uBand) * 9.0, 2.0)) * (1.0 - uBand) : 0.0;
  gl_FragColor = vec4(uColor * uIntensity * soft * (fall + band * 0.9), 1.0);
}`;
const BEAM_LEN = 18, BEAM_TILT = 0.06;

export function createRover(scene, camera, terrainAt, waterLevel, hit = () => null, bump = () => 0, crown = () => false) {
  // Drivable surface: terrain plus the tops of rocks, so the rover climbs over boulders instead of stopping at them.
  const groundAt = (x, z) => terrainAt(x, z) + bump(x, z);
  const parts = buildBody();
  const root = new THREE.Group();
  root.add(parts.g);
  scene.add(root);
  // Headlight: a real spot light carried by the rover, aimed ahead and slightly down, plus the visible beam.
  const light = new THREE.SpotLight(0xffe2b8, 0, 42, 0.5, 0.5, 1.3);
  light.position.set(0, 0.6, -0.5);
  light.target.position.set(0, 0.6 - Math.tan(BEAM_TILT + 0.08) * 10, -10.5);
  light.castShadow = false;
  parts.g.add(light, light.target);
  const beamU = { uColor: { value: new THREE.Color(1, 0.85, 0.65) }, uIntensity: { value: 0 }, uBand: { value: 0 } };
  const beamGeo = new THREE.CylinderGeometry(Math.tan(0.2) * BEAM_LEN, 0.09, BEAM_LEN, 32, 1, true).translate(0, BEAM_LEN / 2, 0).rotateX(-Math.PI / 2);
  const beamMesh = new THREE.Mesh(beamGeo, new THREE.ShaderMaterial({
    uniforms: beamU, vertexShader: BEAM_VS, fragmentShader: BEAM_FS,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false,
  }));
  beamMesh.frustumCulled = false;
  beamMesh.renderOrder = 2;
  const beam = new THREE.Group();
  beam.position.set(0, 0.56, -0.5);
  beam.rotation.x = -BEAM_TILT;
  beam.add(beamMesh);
  parts.g.add(beam);
  // What main sets each frame: colour, brightness (0..), width (1 = rest) and the beat band's position (0 = none).
  const style = { color: new THREE.Color(1, 0.85, 0.65), intensity: 1, width: 1, band: 0, pulse: 0 };
  root.traverse(o => { o.userData.noWarp = true; });

  const s = { x: 0, z: 0, y: 0, vy: 0, air: false, jump: false, yaw: 0, speed: 0, steer: 0, roll: 0, spin: 0, camYaw: 0, camPitch: 0.28, camDist: 4.6 };
  const keys = new Set();
  let idle = 99;                   // seconds since the last key
  const DRIVE = ['w', 'a', 's', 'd', 'q', 'e', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift', ' '];
  const onKey = (down) => (e) => {
    const k = String(e.key || '').toLowerCase();
    if (!DRIVE.includes(k)) return;
    if (down && k === ' ' && !keys.has(' ')) s.jump = true;
    if (down) keys.add(k); else keys.delete(k);
    idle = 0;
    e.preventDefault();
  };
  const kd = onKey(true), ku = onKey(false), blur = () => keys.clear();
  addEventListener('keydown', kd); addEventListener('keyup', ku); addEventListener('blur', blur);

  const fwd = new THREE.Vector3(), right = new THREE.Vector3(), nrm = new THREE.Vector3(), q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const camPos = new THREE.Vector3(), look = new THREE.Vector3();
  let first = true, land = 0;

  function place(x, z, yaw) { s.x = x; s.z = z; s.yaw = yaw; s.speed = 0; s.vy = 0; s.air = false; s.y = groundAt(x, z); s.camYaw = 0; first = true; }

  // auto (autopilot): { x, z, speed 0..1 } drives toward a point when nobody has been at the keys for a couple of
  // seconds. view: { dist, orbit }: the chase camera's distance, and how fast it circles while the autopilot drives.
  let stuck = 0, reverse = 0;
  function update(dt, night, auto = null, view = {}) {
    const k = (a, b) => keys.has(a) || keys.has(b);
    idle = keys.size ? 0 : idle + dt;
    let throttle = (k('w', 'arrowup') ? 1 : 0) - (k('s', 'arrowdown') ? 1 : 0);
    let steer = (k('a', 'arrowleft') ? 1 : 0) - (k('d', 'arrowright') ? 1 : 0);
    let boost = keys.has('shift');
    const swing = (keys.has('q') ? 1 : 0) - (keys.has('e') ? 1 : 0);
    s.camYaw += swing * dt * 1.6;
    // Driving yourself: the camera swings round behind the rover (unless Q / E is held to look around).
    s.camYaw = Math.atan2(Math.sin(s.camYaw), Math.cos(s.camYaw));
    if (keys.size && !swing) s.camYaw *= Math.exp(-dt * 2.5);
    if (auto && idle > 2.5) {
      let err = Math.atan2(-(auto.x - s.x), -(auto.z - s.z)) - s.yaw;
      err = Math.atan2(Math.sin(err), Math.cos(err));
      steer = clamp(err * 1.6, -1, 1);
      // Feel ahead for trunks and boulders and turn toward the freer side, so the autopilot keeps to open ground
      // instead of nosing into the forest.
      const feel = (ang) => { let n = 0; for (const d of [2.5, 5, 8]) { const a = s.yaw + ang; if (hit(s.x - Math.sin(a) * d, s.z - Math.cos(a) * d, 1.1)) n += 9 - d; } return n; };
      const left = feel(0.5), mid = feel(0), right = feel(-0.5);
      if (left || mid || right) steer = clamp(steer + (right - left) * 0.12 + (mid ? (right > left ? 0.9 : -0.9) : 0), -1, 1);
      throttle = auto.speed * (1 - Math.min(0.6, Math.abs(err) / 2.5)) * (mid > 6 ? 0.5 : 1);
      boost = auto.speed > 0.75;
      // Stuck against something: back up and turn for a moment, and hop.
      stuck = Math.abs(s.speed) < 0.6 && throttle > 0.2 ? stuck + dt : 0;
      if (stuck > 1.2) { reverse = 1.1; stuck = 0; s.jump = true; }
      if (reverse > 0) { reverse -= dt; throttle = -0.7; steer = 1; }
      if (view.orbit) s.camYaw += dt * view.orbit * 0.25;
    }
    if (view.dist) s.camDist += (view.dist - s.camDist) * (1 - Math.exp(-dt * 2));
    // Camera angle: 0 is low behind the rover, 1 looks straight down on it from overhead.
    if (typeof view.angle === 'number') {
      const pitch = 0.2 + clamp(view.angle, 0, 1) * 1.33;
      s.camPitch += (pitch - s.camPitch) * (1 - Math.exp(-dt * 3));
    }
    const depth = waterLevel(s.x, s.z) - terrainAt(s.x, s.z);
    const swim = depth > 0.45;                                    // deep water: the rover floats and paddles
    const top = (boost ? 14 : 7) * (swim ? 0.5 : depth > 0.1 ? 0.75 : 1);
    // Slope resistance: climbing slows the rover, descending speeds it a little.
    fwd.set(-Math.sin(s.yaw), 0, -Math.cos(s.yaw));
    const ahead = groundAt(s.x + fwd.x * 1.2, s.z + fwd.z * 1.2) - groundAt(s.x, s.z);
    const grade = ahead / 1.2;
    const target = clamp(throttle, -1, 1) * top * (s.speed >= 0 && !swim ? clamp(1 - grade * 1.6, 0.15, 1.3) : swim ? 1 : 0.6);
    // In the air the wheels have no grip: speed holds and steering is weak.
    if (!s.air) s.speed += (target - s.speed) * (1 - Math.exp(-dt * (Math.abs(throttle) > 0.05 ? 2.2 : 3.5)));
    s.steer += (clamp(steer, -1, 1) - s.steer) * (1 - Math.exp(-dt * 6));
    s.yaw += s.steer * dt * (0.6 + Math.min(1, Math.abs(s.speed) / 4) * 1.2) * Math.sign(s.speed || 1);
    fwd.set(-Math.sin(s.yaw), 0, -Math.cos(s.yaw));
    let nx = s.x + fwd.x * s.speed * dt, nz = s.z + fwd.z * s.speed * dt;
    // A ledge or rock face taller than the wheels can climb stops the rover unless it is in the air above it.
    const step = (x, z) => Math.max(groundAt(x, z), waterLevel(x, z) - 0.25) - s.y > (s.air ? 0.05 : 0.6);
    if (step(nx, nz)) {
      if (!step(nx, s.z)) nz = s.z;
      else if (!step(s.x, nz)) nx = s.x;
      else { nx = s.x; nz = s.z; s.speed *= -0.25; }
    }
    // Trunks and the standing stone: slide along them if one axis is free, otherwise stop with a small bounce.
    const o = hit(nx, nz, 0.5);
    // Already overlapping one (a landing, a spawn): any move that leads away from it is allowed, so it never traps.
    const away = o && Math.hypot(nx - o[0], nz - o[1]) > Math.hypot(s.x - o[0], s.z - o[1]) && hit(s.x, s.z, 0.5) === o;
    if (o && !away) {
      if (!hit(nx, s.z, 0.5)) nz = s.z;
      else if (!hit(s.x, nz, 0.5)) nx = s.x;
      else { nx = s.x; nz = s.z; s.speed *= -0.25; }
    }
    s.x = nx; s.z = nz;

    // Sit on the ground: height from the four wheel contacts, tilt from their differences.
    right.set(-fwd.z, 0, fwd.x);
    const hF = (groundAt(s.x + fwd.x * 0.36 + right.x * 0.4, s.z + fwd.z * 0.36 + right.z * 0.4) + groundAt(s.x + fwd.x * 0.36 - right.x * 0.4, s.z + fwd.z * 0.36 - right.z * 0.4)) / 2;
    const hB = (groundAt(s.x - fwd.x * 0.36 + right.x * 0.4, s.z - fwd.z * 0.36 + right.z * 0.4) + groundAt(s.x - fwd.x * 0.36 - right.x * 0.4, s.z - fwd.z * 0.36 - right.z * 0.4)) / 2;
    const hR = (groundAt(s.x + right.x * 0.4, s.z + right.z * 0.4)), hL = groundAt(s.x - right.x * 0.4, s.z - right.z * 0.4);
    const wl = waterLevel(s.x, s.z), floatY = wl - 0.28;
    const h = Math.max((hF + hB) / 2, floatY);
    const floating = (hF + hB) / 2 < floatY;
    // Jump, gravity and landing. Driving fast off a crest also leaves the ground.
    if (s.jump && !s.air) { s.vy = floating ? 5 : 6.8; s.air = true; }
    s.jump = false;
    if (!s.air && h < s.y - 0.35 && Math.abs(s.speed) > 4) s.air = true;
    if (s.air) {
      s.vy -= 18 * dt; s.y += s.vy * dt;
      if (s.y <= h) { s.y = h; s.air = false; land = Math.min(1, -s.vy / 9); s.vy = 0; }
    } else s.y = first ? h : s.y + (h - s.y) * (1 - Math.exp(-dt * 16));
    if (floating && !s.air) s.y += Math.sin(performance.now() * 0.003) * 0.03;
    land *= Math.exp(-dt * 8);
    if (s.air || floating) nrm.set(0, 1, 0).addScaledVector(fwd, s.air ? clamp(s.vy * 0.03, -0.3, 0.3) : 0);
    else nrm.set(0, 1, 0).addScaledVector(fwd, (hB - hF) / 0.72).addScaledVector(right, (hL - hR) / 0.8);
    nrm.normalize();
    q1.setFromAxisAngle(up, s.yaw); q2.setFromUnitVectors(up, nrm);
    const targetQ = q2.multiply(q1);
    if (first) root.quaternion.copy(targetQ); else root.quaternion.slerp(targetQ, 1 - Math.exp(-dt * (s.air ? 3 : 10)));
    root.position.set(s.x, s.y - land * 0.12, s.z);
    // Wheels spin with distance; the head turns into the steer a little and bobs over rough ground.
    s.spin += s.speed * dt / 0.17;
    for (const w of parts.wheels) w.tyre.rotation.x = -s.spin;
    parts.head.rotation.y = s.steer * 0.12;
    // Blinking: a scanner sweep across the visor, a lidar that spins, a beacon flash and status lights on their own beats.
    const now = performance.now() / 1000;
    const sweep = (Math.sin(now * 3.2) * 0.5 + 0.5) * 7;
    parts.scan.forEach((m, k) => { m.emissive.copy(style.color); m.emissiveIntensity = (3 + 4 * style.pulse) * Math.max(0, 1 - Math.abs(k - sweep) * 0.7) + 1.5 * style.pulse; });
    parts.lidar.rotation.y += dt * (2 + Math.abs(s.speed) * 0.6);
    parts.beacon.emissiveIntensity = now % 1.4 < 0.12 ? 6 : 0.2;
    for (const l of parts.status) l.m.emissiveIntensity = Math.sin(now * l.rate * 6.28 + l.phase) > 0.2 ? 2.5 : 0.15;
    // Headlight and beam: brighter in the dark, coloured and sized by main (the music).
    const dark = 0.35 + 0.65 * night;
    light.color.copy(style.color);
    light.intensity = (18 + 60 * night) * style.intensity;
    light.angle = Math.min(1.0, 0.42 * style.width);
    parts.lampMat.emissive.copy(style.color);
    parts.lampMat.emissiveIntensity = (1 + 3 * night) * style.intensity;
    beamU.uColor.value.copy(style.color);
    beamU.uIntensity.value = 0.42 * dark * style.intensity;
    beamU.uBand.value = style.band;
    beamMesh.scale.set(style.width, style.width, 1);

    // Chase camera: behind the rover plus the orbit offset (Q / E, or the autopilot's slow circling), kept above ground.
    const a = s.yaw + s.camYaw, d = s.camDist;
    // If a slope behind would push the camera far above the rover, pull it in closer instead of lifting it.
    for (let dd = d; dd >= 2.2; dd *= 0.85) {
      camPos.set(s.x + Math.sin(a) * dd * Math.cos(s.camPitch), 0, s.z + Math.cos(a) * dd * Math.cos(s.camPitch));
      camPos.y = root.position.y + 0.9 + dd * Math.sin(s.camPitch);
      const g = groundAt(camPos.x, camPos.z) + 0.8;
      // Also pull in if a trunk or boulder stands between the rover and the camera.
      let blocked = false;
      for (let t = 0.3; t <= 1.0; t += 0.175) {
        const px = s.x + (camPos.x - s.x) * t, pz = s.z + (camPos.z - s.z) * t, py = root.position.y + 0.9 + (camPos.y - root.position.y - 0.9) * t;
        if (hit(px, pz, 0.6) || crown(px, pz, py)) { blocked = true; break; }
      }
      if ((g <= camPos.y + 1.2 && !blocked) || dd * 0.85 < 2.2) { camPos.y = Math.max(camPos.y, g); break; }
    }
    if (first) camera.position.copy(camPos); else camera.position.lerp(camPos, 1 - Math.exp(-dt * 5));
    look.set(s.x, root.position.y + 0.8 * Math.cos(s.camPitch), s.z);
    camera.lookAt(look);
    first = false;
    return root.position;
  }

  function setVisible(v) {
    root.visible = v;
    if (!v) keys.clear();
  }
  function dispose() {
    scene.remove(root);
    root.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
    removeEventListener('keydown', kd); removeEventListener('keyup', ku); removeEventListener('blur', blur);
  }
  return { update, place, setVisible, dispose, style, state: s, get position() { return root.position; }, get speed() { return s.speed; }, get driving() { return idle < 2.5; } };
}
