// Generated from src/lib/renderer/splatNative.ts (SPLAT_SHARED_WGSL: the
// point graph's per-point animation, displacement, mouse, audio scale,
// bounce and slice), rebound into the Forge splat deform pass. Each point
// is passed in (`p0`, the point graph's framing) instead of read from its
// buffer. splatClassicParity.test.ts fails when the two drift.
struct SplatParams {
  vp0: vec4<f32>, vp1: vec4<f32>, vp2: vec4<f32>, vp3: vec4<f32>,
  screen: vec4<f32>,   // 4:  width, height, time, pointCount
  render0: vec4<f32>,  // 5:  pointSize, sizeAttenuation, renderMode, opacity
  anim0: vec4<f32>,    // 6:  animType, progress, phase, intensity
  anim1: vec4<f32>,    // 7:  explodeForce, explodeTurb, implodeForce, implodeSpin
  anim2: vec4<f32>,    // 8:  voxelGrid, peelAxis, peelDir, peelWidth
  anim3: vec4<f32>,    // 9:  peelCurl, sliceWidth, sliceSoftness, sliceTravel
  anim4: vec4<f32>,    // 10: waveAxis, waveFreqA, waveAmpA, scatterDist
  anim5: vec4<f32>,    // 11: scatterRand, spiralRadius, spiralTurns, spiralLift
  anim6: vec4<f32>,    // 12: swarmCoh, swarmSep, swarmAlign, gravStrength
  anim7: vec4<f32>,    // 13: gravSpread, gravFloor, turnTilt, tumbleSpread
  anim8: vec4<f32>,    // 14: breatheAmt, driftAmt, vortexTwist, morphRound
  phys: vec4<f32>,     // 15: gravity, turbulence, dispType, dispAmount
  disp0: vec4<f32>,    // 16: dispScale, dispSpeed, waveFreq, waveAmp
  disp1: vec4<f32>,    // 17: glitch, windX, windY, windZ
  xf0: vec4<f32>,      // 18: windStrength, scaleUniform, rotX, rotY
  xf1: vec4<f32>,      // 19: rotZ, posX, posY, posZ
  aud0: vec4<f32>,     // 20: audioOn, level, beat, audioScale
  aud1: vec4<f32>,     // 21: audioDisp, audioColor, beatPhase, density
  col0: vec4<f32>,     // 22: useOrig, colorMix, hueShift, colorFx
  col1: vec4<f32>,     // 23: colorA.rgb, colorFxIntensity
  col2: vec4<f32>,     // 24: colorB.rgb, holoSpeed
  col3: vec4<f32>,     // 25: holoDensity, depthBias, opacityFx, opacityFxIntensity
  col4: vec4<f32>,     // 26: depthNear.rgb, dofFocal
  col5: vec4<f32>,     // 27: depthFar.rgb, dofBlur
  op0: vec4<f32>,      // 28: fogDensity, pulseSpeed, dissolve, creativeFx
  op1: vec4<f32>,      // 29: fogColor.rgb, creativeIntensity
  li0: vec4<f32>,      // 30: lightOn, ambient, keyIntensity, specular
  li1: vec4<f32>,      // 31: keyColor.rgb, shadowStrength
  li2: vec4<f32>,      // 32: keyDir.xyz, shadowSoftness
  li3: vec4<f32>,      // 33: rimColor.rgb, rimIntensity
  li4: vec4<f32>,      // 34: rimDir.xyz, atmosOn
  at0: vec4<f32>,      // 35: atmosDensity, atmosScale, atmosTurb, atmosSpeed
  at1: vec4<f32>,      // 36: atmosColor.rgb, bgOpacity
  bg0: vec4<f32>,      // 37: bgColor.rgb, mouseMode
  mo0: vec4<f32>,      // 38: mouseX, mouseY, mouseZ, mouseRadius
  mo1: vec4<f32>,      // 39: mouseInfluence, sliceOn, sliceAxis, slicePos
  mi0: vec4<f32>,      // 40: sliceThickness, texEnabled, texProjection, texBlend
  pad: vec4<f32>,      // 41: texScale, texOffsetX, texOffsetY, colorFxSpeed
  phys2: vec4<f32>,    // 42: physicsOn, friction, bounciness, 0
  // ── Volumetric light shafts (light-space opacity volume + god rays).
  //    Ported from the riders' shadowvol module: the splats scatter
  //    into a light-space grid with an analytic chord weight, a prefix
  //    sum turns occupancy into optical depth, and one trilinear lookup
  //    then answers "how much key light reaches here?" for BOTH the haze
  //    march and the splats themselves.
  sh0: vec4<f32>,      // 43: lightU.xyz, extent
  sh1: vec4<f32>,      // 44: lightV.xyz, depth
  sh2: vec4<f32>,      // 45: lightW.xyz, shadowDensity (lookup gain)
  sh3: vec4<f32>,      // 46: dimX, dimY, dimZ, cellZ
  sh4: vec4<f32>,      // 47: mediumColor.rgb, mediumDensity
  sh5: vec4<f32>,      // 48: lightPos.xyz (spot apex), spotCos
  sh6: vec4<f32>,      // 49: spotBlend, volumetricOn, marchSteps, radiusUnit
  sh7: vec4<f32>,      // 50: volumeOrigin.xyz, scatterExtinction
  sh8: vec4<f32>,      // 51: scatterCount, scatterStride, splatShadow, rayStrength
  sh9: vec4<f32>,      // 52: anisotropy, refRadius, solidPoints, 0
  iv0: vec4<f32>,      // 53: invViewProj col0
  iv1: vec4<f32>,      // 54: invViewProj col1
  iv2: vec4<f32>,      // 55: invViewProj col2
  iv3: vec4<f32>,      // 56: invViewProj col3
  eye: vec4<f32>,      // 57: cameraEye.xyz, 0
  mat0: vec4<f32>,     // 58: specTint.rgb, shininess
  mat1: vec4<f32>,     // 59: rimTint.rgb, fresnelPower
  mat2: vec4<f32>,     // 60: metallic, emissive, glowStrength, glowThreshold
  cfx0: vec4<f32>,     // 61: datamoshSpeed, constSpeed, constBlend, constWaveOn
  cfx1: vec4<f32>,     // 62: constWaveAxis, constWaveFreq, constWaveSpeed, glowRadius
}
@group(1) @binding(5) var<uniform> sp: SplatParams;

fn sp_hash(n: f32) -> f32 { return fract(sin(n * 12.9898 + 78.233) * 43758.5453); }
fn sp_hash2(p: vec2<f32>) -> f32 { return fract(sin(dot(p, vec2<f32>(127.1, 311.7))) * 43758.5453); }
fn sp_noise2(p: vec2<f32>) -> f32 {
  let i = floor(p); let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = sp_hash2(i);
  let b = sp_hash2(i + vec2<f32>(1.0, 0.0));
  let c = sp_hash2(i + vec2<f32>(0.0, 1.0));
  let d = sp_hash2(i + vec2<f32>(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
fn sp_noise3(p: vec3<f32>) -> f32 {
  let i = floor(p); let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let n000 = sp_hash2(i.xy + i.z * 57.0);
  let n100 = sp_hash2(i.xy + vec2<f32>(1.0, 0.0) + i.z * 57.0);
  let n010 = sp_hash2(i.xy + vec2<f32>(0.0, 1.0) + i.z * 57.0);
  let n110 = sp_hash2(i.xy + vec2<f32>(1.0, 1.0) + i.z * 57.0);
  let n001 = sp_hash2(i.xy + (i.z + 1.0) * 57.0);
  let n101 = sp_hash2(i.xy + vec2<f32>(1.0, 0.0) + (i.z + 1.0) * 57.0);
  let n011 = sp_hash2(i.xy + vec2<f32>(0.0, 1.0) + (i.z + 1.0) * 57.0);
  let n111 = sp_hash2(i.xy + vec2<f32>(1.0, 1.0) + (i.z + 1.0) * 57.0);
  let nx00 = mix(n000, n100, u.x); let nx10 = mix(n010, n110, u.x);
  let nx01 = mix(n001, n101, u.x); let nx11 = mix(n011, n111, u.x);
  return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z) * 2.0 - 1.0;
}
// Time-driven variants for the call sites that feed the clock (or the
// animation phase, which is time * speed) into the hash. sin() of a huge
// argument keeps no fraction in f32 and differs per GPU, so after hours of
// uptime noise, glitches and dither freeze or pattern. Below the bound the
// old sin hash is kept bit-for-bit (the look is unchanged); above it an
// integer PCG hash takes over. 2D bound 2^20 (t = 10 s peaks ~115k); noise3
// folds z into a 57x offset, so its static offsets alone reach ~1e7 and its
// bound is 2^25. Static callers keep sp_hash/sp_hash2/sp_noise2/sp_noise3.
fn sp_pcg(v: u32) -> u32 {
  let state = v * 747796405u + 2891336453u;
  let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}
fn sp_pcg01(a: u32, b: u32) -> f32 { return f32(sp_pcg(a ^ sp_pcg(b)) >> 8u) * (1.0 / 16777216.0); }
fn sp_hash2_t(p: vec2<f32>, bound: f32) -> f32 {
  let a = dot(p, vec2<f32>(127.1, 311.7));
  return select(sp_pcg01(bitcast<u32>(p.x), bitcast<u32>(p.y)), fract(sin(a) * 43758.5453), abs(a) < bound);
}
fn sp_noise2_t(p: vec2<f32>) -> f32 {
  let i = floor(p); let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = sp_hash2_t(i, 1048576.0);
  let b = sp_hash2_t(i + vec2<f32>(1.0, 0.0), 1048576.0);
  let c = sp_hash2_t(i + vec2<f32>(0.0, 1.0), 1048576.0);
  let d = sp_hash2_t(i + vec2<f32>(1.0, 1.0), 1048576.0);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
fn sp_noise3_t(p: vec3<f32>) -> f32 {
  let i = floor(p); let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let lim = 33554432.0;
  let n000 = sp_hash2_t(i.xy + i.z * 57.0, lim);
  let n100 = sp_hash2_t(i.xy + vec2<f32>(1.0, 0.0) + i.z * 57.0, lim);
  let n010 = sp_hash2_t(i.xy + vec2<f32>(0.0, 1.0) + i.z * 57.0, lim);
  let n110 = sp_hash2_t(i.xy + vec2<f32>(1.0, 1.0) + i.z * 57.0, lim);
  let n001 = sp_hash2_t(i.xy + (i.z + 1.0) * 57.0, lim);
  let n101 = sp_hash2_t(i.xy + vec2<f32>(1.0, 0.0) + (i.z + 1.0) * 57.0, lim);
  let n011 = sp_hash2_t(i.xy + vec2<f32>(0.0, 1.0) + (i.z + 1.0) * 57.0, lim);
  let n111 = sp_hash2_t(i.xy + vec2<f32>(1.0, 1.0) + (i.z + 1.0) * 57.0, lim);
  let nx00 = mix(n000, n100, u.x); let nx10 = mix(n010, n110, u.x);
  let nx01 = mix(n001, n101, u.x); let nx11 = mix(n011, n111, u.x);
  return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z) * 2.0 - 1.0;
}
// Glitch displacement: fract(sin(arg) * 43758.5453), where the vertex index
// dominates arg (already huge at t = 0), so the bound is on tpart, the
// clock's share of arg. Keyed on the vertex, the clock bits and a salt.
fn sp_glitch_hash(arg: f32, tpart: f32, vidx: f32, salt: u32) -> f32 {
  return select(sp_pcg01(sp_pcg(u32(max(vidx, 0.0))) + salt, bitcast<u32>(tpart)), fract(sin(arg) * 43758.5453), abs(tpart) < 32768.0);
}
fn sp_hsv2rgb(c: vec3<f32>) -> vec3<f32> {
  let k = vec4<f32>(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
  let p = abs(fract(c.xxx + k.xyz) * 6.0 - k.www);
  return c.z * mix(vec3<f32>(1.0), clamp(p - vec3<f32>(1.0), vec3<f32>(0.0), vec3<f32>(1.0)), c.y);
}
fn sp_rgb2hsv(c: vec3<f32>) -> vec3<f32> {
  let k = vec4<f32>(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  let p = mix(vec4<f32>(c.bg, k.wz), vec4<f32>(c.gb, k.xy), step(c.b, c.g));
  let q = mix(vec4<f32>(p.xyw, c.r), vec4<f32>(c.r, p.yzx), step(p.x, c.r));
  let d = q.x - min(q.w, q.y);
  let e = 1.0e-10;
  return vec3<f32>(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
}
fn sp_axis(sel: f32) -> vec3<f32> {
  if (sel < 0.5) { return vec3<f32>(1.0, 0.0, 0.0); }
  if (sel > 1.5) { return vec3<f32>(0.0, 0.0, 1.0); }
  return vec3<f32>(0.0, 1.0, 0.0);
}

fn apply_animation(pos_in: vec3<f32>, orig: vec3<f32>, vidx: f32, t: f32, kill: ptr<function, f32>) -> vec3<f32> {
  var pos = pos_in;
  let anim = i32(sp.anim0.x + 0.5);
  let progress = clamp(sp.anim0.y, 0.0, 1.0);
  let phase = sp.anim0.z;
  let inten = sp.anim0.w;
  let at = progress * inten;
  let radial = normalize(orig + vec3<f32>(1e-4));

  if (anim == 1) { // explode
    let breakup = vec3<f32>(
      sp_noise3_t(orig * 2.7 + vec3<f32>(19.0, 0.0, phase * 0.12)),
      sp_noise3_t(orig * 2.7 + vec3<f32>(0.0, 43.0, phase * 0.15)),
      sp_noise3_t(orig * 2.7 + vec3<f32>(phase * 0.1, 0.0, 71.0)));
    return pos + (radial + breakup * sp.anim1.y) * at * sp.anim1.x;
  }
  if (anim == 2) { // implode
    let collapse = clamp(at * sp.anim1.z, 0.0, 0.995);
    let collapsed = pos * (1.0 - collapse);
    let angle = at * sp.anim1.w * (1.0 + length(orig.xz));
    let c = cos(angle); let s = sin(angle);
    return vec3<f32>(c * collapsed.x + s * collapsed.z, collapsed.y, -s * collapsed.x + c * collapsed.z);
  }
  if (anim == 3) { // slice bands
    let axis = sp_axis(sp.anim2.y);
    let axisPos = dot(orig, axis);
    let travel = phase * sp.anim3.w;
    let bandCoord = axisPos * max(sp.anim3.y, 0.05) - travel;
    let slab = floor(bandCoord);
    let edge = abs(fract(bandCoord) - 0.5) * 2.0;
    let bandMask = 1.0 - smoothstep(sp.anim3.z, 1.0, edge);
    var direction = 1.0;
    if ((abs(slab) % 2.0) < 1.0) { direction = -1.0; }
    var up = vec3<f32>(0.0, 1.0, 0.0);
    if (abs(axis.y) > 0.9) { up = vec3<f32>(1.0, 0.0, 0.0); }
    let tangent = normalize(cross(axis, up));
    return pos + tangent * direction * bandMask * at * 0.65;
  }
  if (anim == 4) { // voxel snap
    let grid = max(sp.anim2.x, 2.0);
    return mix(orig, floor(orig * grid + 0.5) / grid, at);
  }
  if (anim == 5) { // peel curl
    let axis = sp_axis(sp.anim2.y);
    let axisPos = dot(orig, axis) * sp.anim2.z;
    let front = mix(-2.5, 2.5, progress);
    let behind = front - axisPos;
    let w = max(sp.anim2.w, 0.01);
    let peelMask = smoothstep(0.0, w, behind) * (1.0 - smoothstep(w, w * 2.0, behind));
    var up = vec3<f32>(0.0, 0.0, 1.0);
    if (abs(axis.z) > 0.9) { up = vec3<f32>(0.0, 1.0, 0.0); }
    let tangent = normalize(cross(axis, up));
    let curl = peelMask * sp.anim3.x * inten;
    return pos + tangent * sin(curl) * w + axis * (1.0 - cos(curl)) * w;
  }
  if (anim == 6) { // gravity fall
    let delay = sp_hash(vidx * 12.9898) * 0.35;
    let fall = max(0.0, progress - delay) * inten;
    let spread = vec2<f32>(
      sp_noise3_t(orig * 2.0 + vec3<f32>(13.0, phase * 0.08, 0.0)),
      sp_noise3_t(orig * 2.0 + vec3<f32>(0.0, phase * 0.08, 37.0))) * sp.anim7.x;
    var fallen = pos + vec3<f32>(spread.x, -sp.anim6.w * fall * fall, spread.y) * at;
    fallen.y = max(fallen.y, sp.anim7.y);
    return fallen;
  }
  if (anim == 7) { // swarm
    let gp = floor(sp_noise3(orig * 0.5) * 4.0) * 1.57;
    let center = vec3<f32>(sin(t * 0.7 + gp) * 0.8, cos(t * 0.5 + gp * 0.7) * 0.5, sin(t * 0.6 + gp * 1.3) * 0.8);
    let sep = vec3<f32>(
      sp_noise3_t(orig * 3.0 + t * 1.5),
      sp_noise3_t(orig * 3.0 + t * 1.5 + 50.0),
      sp_noise3_t(orig * 3.0 + t * 1.5 + 100.0)) * 0.4;
    let flow = vec3<f32>(
      sp_noise3_t(orig * 0.8 + t * 0.8 + 200.0),
      sp_noise3_t(orig * 0.8 + t * 0.6 + 300.0) * 0.5,
      sp_noise3_t(orig * 0.8 + t * 0.8 + 400.0)) * 0.6;
    let offset = ((center - orig) * sp.anim6.x + sep * sp.anim6.y + flow * sp.anim6.z) * at * max(sp.phys.y, 0.1);
    return pos + offset;
  }
  if (anim == 8) { // morph to sphere
    let radius = mix(length(orig), max(length(orig), 0.75), sp.anim8.w);
    let sph = normalize(orig + vec3<f32>(1e-4)) * radius;
    let angle = (at * 1.5 + vidx * 0.0001) * 0.3;
    let ca = cos(angle); let sa = sin(angle);
    let rotated = vec3<f32>(
      sph.x * ca - sph.z * sa,
      sph.y + sin(t * 0.5 + length(orig.xz) * 3.0) * 0.1 * at,
      sph.x * sa + sph.z * ca);
    return mix(pos, rotated, at);
  }
  if (anim == 9) { // turntable
    let tilt = sp.anim7.z;
    let tilted = vec3<f32>(pos.x, cos(tilt) * pos.y - sin(tilt) * pos.z, sin(tilt) * pos.y + cos(tilt) * pos.z);
    let angle = phase * inten;
    let c = cos(angle); let s = sin(angle);
    return vec3<f32>(c * tilted.x + s * tilted.z, tilted.y, -s * tilted.x + c * tilted.z);
  }
  if (anim == 10) { // wave field
    let axis = sp_axis(sp.anim4.x);
    var up = vec3<f32>(0.0, 1.0, 0.0);
    if (abs(axis.y) > 0.9) { up = vec3<f32>(1.0, 0.0, 0.0); }
    let travelAxis = normalize(cross(axis, up));
    let ph = dot(orig, travelAxis) * sp.anim4.y - phase * 2.0;
    return pos + axis * sin(ph) * sp.anim4.z * inten;
  }
  if (anim == 11) { // scatter
    let sr = sp.anim5.x;
    let scatter = vec3<f32>(
      sp_noise3(orig * sr + vec3<f32>(11.0, 0.0, 0.0)),
      sp_noise3(orig * sr + vec3<f32>(0.0, 29.0, 0.0)),
      sp_noise3(orig * sr + vec3<f32>(0.0, 0.0, 47.0)));
    return pos + normalize(scatter + vec3<f32>(1e-4)) * at * sp.anim4.w;
  }
  if (anim == 12) { // spiral
    let baseAngle = atan2(pos.z, pos.x);
    let radius = length(pos.xz) + at * sp.anim5.y;
    let angle = baseAngle + phase * sp.anim5.z + pos.y * sp.anim5.z * 0.35;
    return vec3<f32>(cos(angle) * radius, pos.y + at * sp.anim5.w, sin(angle) * radius);
  }
  if (anim == 13) { // tumble
    let spread = sp.anim7.w;
    let ax = phase * 0.37 * inten * spread;
    let ay = phase * 0.61 * inten * spread;
    let az = phase * 0.23 * inten * spread;
    let cx = cos(ax); let sx = sin(ax);
    let cy = cos(ay); let sy = sin(ay);
    let cz = cos(az); let sz = sin(az);
    let rx = vec3<f32>(pos.x, cx * pos.y - sx * pos.z, sx * pos.y + cx * pos.z);
    let ry = vec3<f32>(cy * rx.x + sy * rx.z, rx.y, -sy * rx.x + cy * rx.z);
    return vec3<f32>(cz * ry.x - sz * ry.y, sz * ry.x + cz * ry.y, ry.z);
  }
  if (anim == 14) { // breathe
    let pulse = sin(phase) * sp.anim8.x * inten;
    return pos * (1.0 + pulse);
  }
  if (anim == 15) { // drift
    let sPos = orig * 0.7;
    let drift = vec3<f32>(
      sp_noise3_t(sPos + vec3<f32>(phase * 0.10, 17.0, 0.0)),
      sp_noise3_t(sPos + vec3<f32>(0.0, phase * 0.08, 41.0)),
      sp_noise3_t(sPos + vec3<f32>(73.0, 0.0, phase * 0.09)));
    return pos + drift * sp.anim8.y * inten;
  }
  if (anim == 16) { // vortex
    let angle = phase * 0.3 + orig.y * sp.anim8.z * inten;
    let c = cos(angle); let s = sin(angle);
    return vec3<f32>(c * pos.x + s * pos.z, pos.y, -s * pos.x + c * pos.z);
  }
  let _unused = kill;
  return pos;
}

fn apply_displacement(pos_in: vec3<f32>, vidx: f32, t: f32) -> vec3<f32> {
  var pos = pos_in;
  let dtp = i32(sp.phys.z + 0.5);
  if (dtp == 0) { return pos; }
  let amount = sp.phys.w;
  let dScale = sp.disp0.x;
  let dSpeed = sp.disp0.y;
  let mousePos = sp.mo0.xyz;
  if (dtp == 1) { // noise
    let nt = t * dSpeed;
    return pos + vec3<f32>(
      sp_noise3_t(pos * dScale + vec3<f32>(100.0, 0.0, 0.0) + nt),
      sp_noise3_t(pos * dScale + vec3<f32>(0.0, 100.0, 0.0) + nt),
      sp_noise3_t(pos * dScale + vec3<f32>(0.0, 0.0, 100.0) + nt)) * amount;
  }
  if (dtp == 2) { // audio reactive
    if (sp.aud0.x < 0.5) { return pos; }
    let dir = normalize(pos + vec3<f32>(1e-4));
    let envelope = sp.aud0.y + sp.aud0.z * 0.65;
    let spatial = 0.65 + 0.35 * sin(length(pos) * max(dScale, 0.1) * 3.0 - t * dSpeed * 4.0);
    return pos + dir * envelope * sp.aud1.x * amount * spatial;
  }
  if (dtp == 3) { // wave
    var w = sin(pos.x * dScale + t * dSpeed * 2.0);
    w = w + sin(pos.z * dScale + t * dSpeed * 1.5);
    return pos + vec3<f32>(0.0, w * amount, 0.0);
  }
  if (dtp == 4) { // glitch
    let g = step(0.99 - sp.disp1.x * 0.1, sp_glitch_hash(t * 100.0 + vidx, t * 100.0, vidx, 0u));
    let offset = vec3<f32>(
      sp_glitch_hash(vidx * 12.9898 + t, t, vidx, 1u) - 0.5,
      sp_glitch_hash(vidx * 78.233 + t, t, vidx, 2u) - 0.5,
      sp_glitch_hash(vidx * 45.164 + t, t, vidx, 3u) - 0.5);
    return pos + offset * g * amount;
  }
  if (dtp == 5) { // wind
    let wind = sp.disp1.yzw;
    let w = sp_noise3_t(pos * dScale + wind * t * dSpeed);
    return pos + wind * w * amount * max(sp.xf0.x, 0.0);
  }
  if (dtp == 6) { // magnetic — attract toward mouse (or origin)
    var attract_to = vec3<f32>(0.0);
    if (sp.mo1.x > 0.0) { attract_to = mousePos; }
    let delta = attract_to - pos;
    let dist = max(length(delta), 0.05);
    let field = 1.0 / (1.0 + dist * dist * max(dScale, 0.1));
    return pos + normalize(delta) * field * amount;
  }
  if (dtp == 7) { // ripple around mouse
    let dist = length(pos - mousePos);
    var ripple = sin(dist * dScale * 5.0 - t * dSpeed * 5.0);
    ripple = ripple * exp(-dist * max(dScale, 0.1) * 0.5);
    return pos + normalize(pos - mousePos + vec3<f32>(1e-4)) * ripple * amount;
  }
  if (dtp == 8) { // curl flow
    let p = pos * dScale;
    let ph = t * dSpeed;
    var flow = vec3<f32>(
      sp_noise3_t(p + vec3<f32>(ph, 31.7, 12.1)),
      sp_noise3_t(p + vec3<f32>(47.3, ph * 0.83, 5.9)),
      sp_noise3_t(p + vec3<f32>(8.2, 19.4, ph * 1.13)));
    flow = normalize(flow + vec3<f32>(1e-4));
    return pos + flow * amount;
  }
  if (dtp == 9) { // twist
    let angle = (pos.y * dScale + t * dSpeed) * amount;
    let c = cos(angle); let s = sin(angle);
    return vec3<f32>(c * pos.x + s * pos.z, pos.y, -s * pos.x + c * pos.z);
  }
  if (dtp == 10) { // radial pulse
    let radius = length(pos);
    let pulse = sin(radius * dScale * 4.0 - t * dSpeed * 5.0);
    return pos + normalize(pos + vec3<f32>(1e-4)) * pulse * amount;
  }
  if (dtp == 11) { // scanline
    let plane = sin((pos.y + t * dSpeed) * dScale * 4.0);
    let gate = smoothstep(0.65, 1.0, plane);
    let offset = vec3<f32>(
      sp_noise3_t(pos * dScale + t * dSpeed),
      0.0,
      sp_noise3_t(pos * dScale + t * dSpeed + 50.0));
    return pos + offset * gate * amount;
  }
  return pos;
}

fn apply_mouse(pos_in: vec3<f32>) -> vec3<f32> {
  var pos = pos_in;
  let influence0 = sp.mo1.x;
  if (influence0 <= 0.0) { return pos; }
  let mousePos = sp.mo0.xyz;
  let radius = sp.mo0.w;
  let mode = i32(sp.bg0.w + 0.5);
  let dist = length(pos - mousePos);
  let influence = smoothstep(radius, 0.0, dist) * influence0;
  var dir = vec3<f32>(0.0, 1.0, 0.0);
  if (dist > 0.001) { dir = normalize(pos - mousePos); }
  let strength = radius * 0.5;
  if (mode == 0) { return pos - dir * influence * strength; }
  if (mode == 1) { return pos + dir * influence * strength; }
  if (mode == 2) {
    let angle = influence * 6.28318;
    let offset = pos - mousePos;
    let swirl = vec3<f32>(
      offset.x * cos(angle) - offset.z * sin(angle),
      offset.y,
      offset.x * sin(angle) + offset.z * cos(angle));
    return mousePos + mix(offset, swirl, influence);
  }
  return pos; // reveal handled in fragment
}

/* ── shared position pipeline ──────────────────────────────────────
 * The full per-splat transform chain — import orientation, object
 * transform, animation, displacement, pointer interaction, audio scale,
 * the stateless bounce and the slice cull — extracted verbatim from
 * vs_point so the light-space opacity volume can run the IDENTICAL
 * chain on the compute side. A shadow built from un-animated points
 * would drift away from the cloud the moment any animation is on. */
struct SplatXf {
  pos: vec3<f32>,
  kill: f32,
  mouseDist: f32,
  scale: f32,
}

fn splat_world(ii: u32, t: f32, p0: vec4<f32>) -> SplatXf {
  var xf: SplatXf;
  let p1 = vec4<f32>(1.0);
  let vidx = f32(ii);
  var kill = 0.0;

  // No points yet (file still parsing) or index beyond the uploaded cloud.
  if (vidx >= sp.screen.w) { kill = 1.0; }
  // Point density: deterministically drop the tail of the shuffle.
  if (sp_hash(vidx * 0.61803) > sp.aud1.w) { kill = 1.0; }

  var pos = p0.xyz * sp.xf0.y;
  // Euler rotation Z*Y*X (matches the release shader)
  let cx = cos(sp.xf0.z); let sx = sin(sp.xf0.z);
  let cy = cos(sp.xf0.w); let sy = sin(sp.xf0.w);
  let cz = cos(sp.xf1.x); let sz = sin(sp.xf1.x);
  let rxv = vec3<f32>(pos.x, pos.y * cx - pos.z * sx, pos.y * sx + pos.z * cx);
  let ryv = vec3<f32>(rxv.x * cy + rxv.z * sy, rxv.y, -rxv.x * sy + rxv.z * cy);
  pos = vec3<f32>(ryv.x * cz - ryv.y * sz, ryv.x * sz + ryv.y * cz, ryv.z);
  pos = pos + sp.xf1.yzw;

  // Rotated original (reference passes objectRotation * originalPosition)
  var orig = p0.xyz;
  let orx = vec3<f32>(orig.x, orig.y * cx - orig.z * sx, orig.y * sx + orig.z * cx);
  let ory = vec3<f32>(orx.x * cy + orx.z * sy, orx.y, -orx.x * sy + orx.z * cy);
  orig = vec3<f32>(ory.x * cz - ory.y * sz, ory.x * sz + ory.y * cz, ory.z);

  pos = apply_animation(pos, orig, vidx, t, &kill);
  pos = apply_displacement(pos, vidx, t);
  let mouseDistance = length(pos - sp.mo0.xyz) / max(sp.mo0.w, 0.001);
  pos = apply_mouse(pos);

  // Audio scale
  if (sp.aud0.x > 0.5) { pos = pos * (1.0 + sp.aud0.y * sp.aud0.w); }

  // Stateless physics approximation. The WebGL design integrates velocities
  // on the CPU; here a closed-form decaying bounce runs on time: gravity sets
  // the bounce clock, bounciness is the per-bounce energy retention (pow of
  // the bounce count), friction slows the clock. Negative gravity mirrors
  // the motion toward a ceiling instead of a floor.
  if (sp.phys2.x > 0.5) {
    let g = sp.phys.x;
    let fric = clamp(sp.phys2.y, 0.0, 1.0);
    let bounce = clamp(sp.phys2.z, 0.0, 1.0);
    let ga = max(abs(g), 0.001);
    let gsign = select(1.0, -1.0, g < 0.0);
    let bound = -2.0 * gsign * max(sp.xf0.y, 0.05);
    let h0 = max((pos.y - bound) * gsign, 0.0);
    let ph = t * sqrt(ga) * 0.45 * (1.0 - fric * 0.7) + sp_hash(vidx * 0.173) * 0.3;
    let damp = pow(max(bounce, 0.02), min(floor(ph), 9.0));
    let settle = clamp(ph, 0.0, 1.0);
    let y01 = mix(1.0, abs(cos(ph * 3.14159265)) * damp, settle);
    pos.y = bound + h0 * y01 * gsign;
  }

  // Slice plane cull
  if (sp.mo1.y > 0.5) {
    let axis = sp_axis(sp.mo1.z);
    let d = dot(pos, axis);
    if (abs(d - sp.mo1.w) > sp.mi0.x * 0.5) { kill = 1.0; }
  }

  xf.pos = pos;
  xf.kill = kill;
  xf.mouseDist = mouseDistance;
  xf.scale = p1.x;
  return xf;
}
