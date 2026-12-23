/**
 * Leaf Apparition Studio node definition for Eternal Bloom (`eternalBloom`).
 * Kept separate from `src/lib/forge/eternalBloom.ts` to avoid circular imports
 * between `nodes.ts` and `compiler.ts`.
 */
import type { NodeDef } from './nodes';

export type EternalBloomSpecies = 'evolving' | 'lotus' | 'peony' | 'orchid' | 'dahlia' | 'alien';
export type EternalBloomTexture = 'velvet' | 'silk' | 'hair' | 'metal' | 'goo' | 'porcelain' | 'ink';

export const ETERNAL_BLOOM_SPECIES_OPTIONS: ReadonlyArray<{ value: EternalBloomSpecies; label: string; idx: number }> = [
  { value: 'evolving', label: 'Evolving Mix (Unique Each Bloom)', idx: 5 },
  { value: 'lotus', label: 'Lotus Cathedral', idx: 0 },
  { value: 'peony', label: 'Velvet Peony / Rose', idx: 1 },
  { value: 'orchid', label: 'Stargazer Orchid', idx: 2 },
  { value: 'dahlia', label: 'Sacred Dahlia', idx: 3 },
  { value: 'alien', label: 'Bioluminescent Flora', idx: 4 },
];

export const ETERNAL_BLOOM_TEXTURE_OPTIONS: ReadonlyArray<{ value: EternalBloomTexture; label: string }> = [
  { value: 'velvet', label: 'Velvet Fabric' },
  { value: 'silk', label: 'Woven Silk' },
  { value: 'hair', label: 'Hairy / Fur Flora (GPU Strands)' },
  { value: 'metal', label: 'Liquid Gold / Chrome Metal' },
  { value: 'goo', label: 'Iridescent Goo / Opal Glass' },
  { value: 'porcelain', label: 'Porcelain & Kintsugi Gold' },
  { value: 'ink', label: 'Botanical Ink Print (3D Drawing)' },
];

function sharedVinePrelude(c: {
  n: (k: string) => string;
  col: (k: string) => string;
}): string {
  return `
    let speed = max(0.05, abs(${c.n('speed')}));
    let mutAmt = clamp(${c.n('mutation')}, 0.0, 1.0);
    let fullness = clamp(${c.n('fullness')}, 0.35, 1.8);
    let vineCurve = clamp(${c.n('vineCurve')}, 0.0, 2.0);
    let seed = ${c.n('seed')};
    let speciesMode = ${c.n('speciesIdx')};
    let drive = ${c.n('drive')};
    let colA = ${c.col('petalA')};
    let colB = ${c.col('petalB')};
    let colAcc = ${c.col('accent')};
    let colVine = ${c.col('vineColor')};

    let bass = min(1.35, drive * (0.42 * u.strain + 0.44 * kick() + 0.48 * u.audio.y));
    let mid = min(1.2, drive * (0.55 * u.audio.z));
    let high = min(1.35, drive * (0.48 * snare() + 0.68 * u.audio.w));

    // Continuous generation clock: live mode increments forever so every single
    // flower is unique; Perfect Loop mode wraps seamlessly over integer generations.
    let rate = speed * 0.24;
    let loopGens = max(1.0, round(u.loopInfo.x * max(u.loopInfo.z, 1.0) * rate));
    let tau = select(u.time * rate, (u.loopInfo.y / max(u.loopInfo.x, 1e-4)) * loopGens, loopOn());
    let baseGen = floor(tau);

    // Non-periodic meandering vine in live mode; exact periodic spline in Perfect Loop mode.
    let vFreqA = select(1.31, TAU / loopGens, loopOn());
    let vFreqB = select(0.73, (2.0 * TAU) / loopGens, loopOn());
    let vFreqC = select(0.94, TAU / loopGens, loopOn());
    let vFreqD = select(1.61, (2.0 * TAU) / loopGens, loopOn());

    // Camera tracks smoothly along the forward-growing (+Z) vine spine so the hero
    // blooming flower stays centered at z ≈ 0 while mature blooms recede behind in -Z
    // and each new vine shoots forward (+Z) out of the open flower's glowing heart!
    let sCam = tau - 0.36;
    let camSpine = vec3f(
      (sin(sCam * vFreqA + seed * 0.7) * 0.42 + cos(sCam * vFreqB - seed * 0.4) * 0.22) * vineCurve,
      (sin(sCam * vFreqC + 1.2 + seed * 0.5) * 0.26 + cos(sCam * vFreqD) * 0.12) * vineCurve,
      sCam * 2.35
    );

    // 3 simultaneous live generations:
    // slot 0: mature open parent flower receding gracefully behind (-Z)
    // slot 1: hero flower blooming forward (+Z) right at focal plane
    // slot 2: emerging vine + bud shooting forward (+Z) out of hero flower's glowing heart
    let slot = strip % 3u;
    let g = baseGen + f32(slot) - 1.0;
    let age = tau - g;
    let gSeed = select(g, loopWrap(g, loopGens), loopOn());

    // Unique per-generation botanical DNA
    let h0 = hash11(gSeed * 1.13 + seed * 7.31 + 3.1);
    let h1 = hash11(gSeed * 2.71 + seed * 13.7 + 19.3);
    let h2 = hash11(gSeed * 4.19 + seed * 5.17 + 41.9);
    let h3 = hash11(gSeed * 6.37 + seed * 11.3 + 73.1);
    let h4 = hash11(gSeed * 9.11 + seed * 3.91 + 97.7);

    // Species: 5 = Evolving Mix (cycles & mutates across all 5 species every generation!)
    let autoSp = floor(fract(h0 + gSeed * 0.381966) * 5.0);
    let sp = select(floor(clamp(speciesMode, 0.0, 4.0) + 0.5), autoSp, speciesMode > 4.5);

    // Generation center in camera-following world space (growing forward along +Z)
    let gPos = vec3f(
      (sin(g * vFreqA + seed * 0.7) * 0.42 + cos(g * vFreqB - seed * 0.4) * 0.22) * vineCurve,
      (sin(g * vFreqC + 1.2 + seed * 0.5) * 0.26 + cos(g * vFreqD) * 0.12) * vineCurve,
      g * 2.35
    ) - camSpine + vec3f(0.0, 1.08, 0.0);

    // Parent flower center (g - 1) behind in -Z: vine grows forward from gpPos -> gPos
    let gp = g - 1.0;
    let gpPos = vec3f(
      (sin(gp * vFreqA + seed * 0.7) * 0.42 + cos(gp * vFreqB - seed * 0.4) * 0.22) * vineCurve,
      (sin(gp * vFreqC + 1.2 + seed * 0.5) * 0.26 + cos(gp * vFreqD) * 0.12) * vineCurve,
      gp * 2.35
    ) - camSpine + vec3f(0.0, 1.08, 0.0);

    // Local tangent basis oriented FORWARD along growth direction (from parent stem -> blooming crown, +Z toward camera!)
    let growDir = gPos - gpPos;
    let fwd = normalize(growDir + vec3f(0.0, 0.0, 0.001));
    let upRef = vec3f(0.0, 1.0, 0.0);
    let sideX = normalize(cross(upRef, fwd) + vec3f(1e-4, 0.0, 0.0));
    let sideY = normalize(cross(fwd, sideX));

    // Per-generation pigment shift (gentle organic variation when mutation > 0)
    let hueShift = (h4 - 0.5) * 0.55 * mutAmt;
    let shCos = cos(hueShift * TAU);
    let shSin = sin(hueShift * TAU);
    let mutA = clamp(mix(colA, vec3f(colA.r * (0.7 + 0.3 * shCos) + colA.b * max(0.0, shSin) * 0.35, colA.g * (0.75 + 0.25 * shCos) + colA.r * max(0.0, -shSin) * 0.3, colA.b * (0.7 + 0.3 * shCos) + colA.g * abs(shSin) * 0.35), mutAmt * 0.65), vec3f(0.02), vec3f(1.8));
    let mutB = clamp(mix(colB, vec3f(colB.r * (0.72 + 0.28 * shCos) + colAcc.r * max(0.0, shSin) * 0.35, colB.g * (0.72 + 0.28 * shCos) + colA.g * max(0.0, -shSin) * 0.35, colB.b * (0.72 + 0.28 * shCos) + colA.b * abs(shSin) * 0.35), mutAmt * 0.65), vec3f(0.02), vec3f(1.8));

    // Forward time-lapse life-cycle: bud swells at arriving vine tip -> blooms wide -> recedes softly behind
    let budGrow = smoothstep(-0.16, 0.16, age);
    let passFade = 1.0 - smoothstep(1.48, 1.88, age);
    let bloomEnv = budGrow * passFade;
    let v = panelV;
    let w = v * 2.0 - 1.0;
    let localIdx = strip / 3u;
  `;
}

export const ETERNAL_BLOOM_PARTS: ReadonlyArray<{
  name: string;
  count: number;
  steps: number;
  lanes: number;
  pattern: string;
}> = [
  {
    name: 'Petals',
    count: 135, // 45 sculpted petals x 3 simultaneous generations
    steps: 28,
    lanes: 9,
    pattern: `
      let pCount = 45.0;
      let idx = f32(localIdx);
      let frac = (idx + 0.5) / pCount; // 0 = innermost heart petals, 1 = outermost petals

      // Golden-angle Fibonacci phyllotaxis (137.50776 deg) with slight per-species structure
      let orchidSym = sp > 1.5 && sp < 2.5;
      let goldenA = idx * 2.39996323 + h1 * TAU;
      let orchidRem = idx - 7.5 * floor(idx / 7.5);
      let orchidA = floor(idx / 7.5) * (TAU / 6.0) + orchidRem * 0.085 + h1 * TAU;
      let az = select(goldenA, orchidA, orchidSym) + 0.08 * sin(loopSpin(0.65) + idx * 0.4) * (0.4 + mid);

      // Staggered time-lapse unfurling: outer petals peel open first, inner heart unfurls last
      let openDelay = (1.0 - frac) * 0.34;
      let bloomRaw = smoothstep(0.02 + openDelay, 0.68 + openDelay * 0.85, age);
      let bloom = bloomRaw * bloomRaw * (3.0 - 2.0 * bloomRaw);
      let widePass = smoothstep(0.88, 1.55, age) * 0.48;
      let pulse = bass * 0.09 * sin(t * PI);

      // Species-specific sculptural petal silhouette & opening angle
      let isLotus = sp < 0.5;
      let isPeony = sp >= 0.5 && sp < 1.5;
      let isOrchid = sp >= 1.5 && sp < 2.5;
      let isDahlia = sp >= 2.5 && sp < 3.5;
      let isAlien = sp >= 3.5;

      // Length & width profile along t (0 = base, 1 = tip)
      let lenBase = select(select(select(select(0.76, 0.92, isAlien), 0.68, isDahlia), 1.05, isOrchid), 0.84, isLotus);
      let petalLen = lenBase * (0.48 + 0.58 * pow(frac, 0.62)) * fullness * (0.86 + 0.28 * mutAmt * (h2 - 0.5)) * (0.18 + 0.82 * budGrow) * bloomEnv;

      let wEnvLotus = pow(sin(clamp(t, 0.001, 0.999) * PI), 0.62) * (1.0 - 0.25 * t * t);
      let wEnvPeony = pow(sin(clamp(t, 0.001, 0.999) * PI), 0.46) * (0.78 + 0.38 * smoothstep(0.3, 0.92, t));
      let wEnvOrchid = sin(clamp(t, 0.001, 0.999) * PI) * (1.15 - 0.55 * t);
      let wEnvDahlia = pow(sin(clamp(t, 0.001, 0.999) * PI), 0.72) * 0.56;
      let wEnvAlien = pow(sin(clamp(t, 0.001, 0.999) * PI), 0.55) * (0.72 - 0.38 * t);
      let wEnv = select(select(select(select(wEnvPeony, wEnvAlien, isAlien), wEnvDahlia, isDahlia), wEnvOrchid, isOrchid), wEnvLotus, isLotus);

      let widthScale = select(select(select(0.26, 0.14, isDahlia), 0.22, isOrchid), 0.30, isPeony);
      let halfW = widthScale * (0.65 + 0.45 * frac) * fullness * wEnv * bloomEnv;

      // Pitch angle from closed bud cone (0.14 rad) -> lush open flower (0.75..1.52 rad)
      let targetOpen = (0.46 + 0.92 * frac) + select(0.0, 0.24, isOrchid) + (h3 - 0.5) * 0.28 * mutAmt;
      let pitch = mix(0.14 + 0.12 * frac, targetOpen + widePass, bloom) + pulse;

      // Longitudinal petal arch & tip reflex (curling gracefully backward as it blooms)
      let reflex = (0.35 + 0.65 * bloom) * (0.28 + 0.42 * frac + select(0.0, 0.35, isOrchid) + select(0.0, 0.45, isAlien));
      let archAngle = pitch + t * t * reflex - 0.26 * sin(t * PI) * (1.0 - bloom * 0.5);

      // Transverse cupping (concave facing the flower heart!) & ruffled botanical margins
      let cupDepth = select(0.09, 0.13, isDahlia) * (1.0 - 0.32 * bloom) * sin(t * PI) * bloomEnv;
      let ruffle = select(0.012, 0.045, isPeony || isOrchid) * sin(w * 6.0 + t * 5.0 + idx) * t * t * bloom * bloomEnv;
      let midVein = 0.014 * exp(-w * w * 14.0) * sin(t * PI) * bloomEnv;
      let alienTwist = select(0.0, 0.55 * t * (0.5 + 0.5 * sin(idx + gSeed)), isAlien);

      // Construct local petal coordinates (r along flower radius, z forward along growth axis, s transverse)
      let baseR = (0.045 + 0.095 * frac) * bloomEnv;
      let rAlong = baseR + t * petalLen * sin(archAngle);
      let zAlong = t * petalLen * cos(archAngle) - 0.10 * frac * bloom;
      let cupZ = (1.0 - w * w) * cupDepth + ruffle + midVein;

      let a = az + alienTwist;
      let radDir = sideX * cos(a) + sideY * sin(a);
      let tanDir = -sideX * sin(a) + sideY * cos(a);

      let localP = radDir * (rAlong + cupZ * cos(archAngle))
        + fwd * (zAlong - cupZ * sin(archAngle))
        + tanDir * (w * halfW);

      s.root = gPos;
      s.p = gPos + localP;
      s.dir = normalize(localP + vec3f(0.0, 0.0, 1e-4));

      // Botanical pigment gradient: deep velvet heart -> mid pigment -> sunlit veins & glowing edge
      let vein = 0.5 + 0.5 * sin(w * 14.0 * (1.0 + 0.3 * t) + t * 4.0);
      let edgeRim = pow(abs(w), 3.2) * smoothstep(0.25, 0.95, t);
      let throat = smoothstep(0.0, 0.42, t);
      var col = mix(mutA, mutB, smoothstep(0.12, 0.85, t * 0.82 + frac * 0.28));
      col = mix(col * 0.45, col, throat);
      col = mix(col, colAcc, edgeRim * 0.55 + smoothstep(0.84, 1.0, t) * 0.32 + vein * 0.08 * t);
      // Orchid throat speckles / Alien bioluminescent spine
      let spot = select(0.0, smoothstep(0.65, 0.92, sin(t * 28.0) * cos(w * 12.0)) * (1.0 - t) * 0.65, isOrchid);
      let nerve = select(0.0, exp(-w * w * 18.0) * (0.45 + 0.55 * high), isAlien);
      s.glow = (col * (0.72 + 0.35 * bloom + 0.25 * bass) + colAcc * (spot + nerve + 0.18 * high * edgeRim)) * bloomEnv;
    `,
  },
  {
    name: 'Vine & Leaves',
    count: 36, // 12 vine/tendril/leaf strands x 3 simultaneous generations
    steps: 36,
    lanes: 9,
    pattern: `
      let sub = localIdx; // 0..11 per generation
      let isMainVine = sub < 3u;
      let isTendril = sub >= 3u && sub < 6u;

      // Vine erupts FORWARD (+Z) out of parent flower's center (gpPos) once parent opens
      let vineGrow = smoothstep(-0.54, 0.04, age);
      let vineFade = 1.0 - smoothstep(1.52, 1.90, age);
      let vineAlive = vineGrow * vineFade;

      // Parametric travel s along the continuous 3D vine spine from parent (gp) forward to this flower (g)
      let segT = t * vineGrow;
      let sAt = mix(gp, g, segT);
      let spineP = vec3f(
        (sin(sAt * vFreqA + seed * 0.7) * 0.42 + cos(sAt * vFreqB - seed * 0.4) * 0.22) * vineCurve,
        (sin(sAt * vFreqC + 1.2 + seed * 0.5) * 0.26 + cos(sAt * vFreqD) * 0.12) * vineCurve,
        sAt * 2.35
      ) - camSpine + vec3f(0.0, 1.08, 0.0);

      // Tangent along forward-growing vine spine (+Z) for clean tubular cross-section
      let sNext = sAt + 0.02;
      let spineNext = vec3f(
        (sin(sNext * vFreqA + seed * 0.7) * 0.42 + cos(sNext * vFreqB - seed * 0.4) * 0.22) * vineCurve,
        (sin(sNext * vFreqC + 1.2 + seed * 0.5) * 0.26 + cos(sNext * vFreqD) * 0.12) * vineCurve,
        sNext * 2.35
      ) - camSpine + vec3f(0.0, 1.08, 0.0);
      let vTan = normalize(spineNext - spineP + vec3f(0.0, 0.0, 1e-4));
      let vRight = normalize(cross(vec3f(0.0, 1.0, 0.0), vTan) + vec3f(1e-4, 0.0, 0.0));
      let vUp = normalize(cross(vTan, vRight));

      var p = spineP;
      var dye = colVine;

      if (isMainVine) {
        // 3 braided helical climbing vine strands wrapping around the main stem
        let braidId = f32(sub);
        let twistA = segT * 10.5 + braidId * (TAU / 3.0) + gSeed * 1.7;
        let offsetR = (0.028 + 0.018 * sin(segT * PI)) * vineAlive;
        let stemCenter = spineP + (vRight * cos(twistA) + vUp * sin(twistA)) * offsetR;
        let tubeR = (0.038 - 0.012 * segT) * smoothstep(0.0, 0.08, segT) * vineAlive;
        let phi = v * TAU;
        p = stemCenter + (vRight * cos(phi) + vUp * sin(phi)) * tubeR;
        dye = mix(colVine * 0.65, colVine * 1.15, 0.5 + 0.5 * sin(phi + segT * 6.0));
        dye = mix(dye, colAcc * 0.85, smoothstep(0.86, 1.0, segT) * 0.45);
      } else if (isTendril) {
        // Curling Fibonacci helical tendrils unfurling off the growing vine
        let tid = f32(sub - 3u);
        let anchorT = 0.22 + tid * 0.24;
        let tUnfurl = smoothstep(anchorT, anchorT + 0.32, vineGrow);
        let sAnc = mix(gp, g, anchorT);
        let ancP = vec3f(
          (sin(sAnc * vFreqA + seed * 0.7) * 0.42 + cos(sAnc * vFreqB - seed * 0.4) * 0.22) * vineCurve,
          (sin(sAnc * vFreqC + 1.2 + seed * 0.5) * 0.26 + cos(sAnc * vFreqD) * 0.12) * vineCurve,
          sAnc * 2.35
        ) - camSpine + vec3f(0.0, 1.08, 0.0);
        let dirA = tid * 2.25 + gSeed * 2.4;
        let outDir = vRight * cos(dirA) + vUp * sin(dirA);
        let sideDir = -vRight * sin(dirA) + vUp * cos(dirA);
        let coil = t * 14.0 * (1.0 - 0.35 * tUnfurl);
        let coilR = (0.02 + 0.095 * t * t) * tUnfurl * vineFade;
        let reach = 0.48 * t * tUnfurl * vineFade;
        let tCenter = ancP + outDir * reach + (sideDir * cos(coil) + vTan * sin(coil)) * coilR;
        let rad = 0.011 * (1.0 - 0.72 * t) * tUnfurl * vineFade;
        let phi = v * TAU;
        p = tCenter + (sideDir * cos(phi) + vTan * sin(phi)) * rad;
        dye = mix(colVine * 0.9, colAcc * 0.9, t * 0.55);
      } else {
        // 6 sculpted botanical leaves unfurling along the vine
        let lid = f32(sub - 6u);
        let anchorT = 0.16 + lid * 0.13;
        let lUnfurl = smoothstep(anchorT, anchorT + 0.28, vineGrow);
        let sAnc = mix(gp, g, anchorT);
        let ancP = vec3f(
          (sin(sAnc * vFreqA + seed * 0.7) * 0.42 + cos(sAnc * vFreqB - seed * 0.4) * 0.22) * vineCurve,
          (sin(sAnc * vFreqC + 1.2 + seed * 0.5) * 0.26 + cos(sAnc * vFreqD) * 0.12) * vineCurve,
          sAnc * 2.35
        ) - camSpine + vec3f(0.0, 1.08, 0.0);
        let leafA = lid * 2.39996 + gSeed * 1.9;
        let outDir = vRight * cos(leafA) + vUp * sin(leafA);
        let sideDir = -vRight * sin(leafA) + vUp * cos(leafA);
        let leafLen = 0.42 * lUnfurl * vineFade * (0.85 + 0.3 * hash11(lid + gSeed));
        let leafW = 0.13 * sin(clamp(t, 0.001, 0.999) * PI) * (1.0 - 0.3 * t) * lUnfurl * vineFade;
        let arch = 0.25 + 0.75 * lUnfurl;
        p = ancP + outDir * (t * leafLen * arch) + vTan * (0.14 * t * leafLen - 0.12 * t * t * leafLen) + sideDir * (w * leafW) + vUp * (abs(w) * 0.03 * lUnfurl);
        dye = mix(colVine * 0.72, colVine * 1.32, smoothstep(0.1, 0.9, t)) + colAcc * pow(abs(w), 4.0) * 0.18;
      }

      s.root = gpPos;
      s.p = p;
      s.dir = vTan;
      s.glow = dye * (0.72 + 0.22 * mid) * vineFade;
    `,
  },
  {
    name: 'Stamen Crown',
    count: 72, // 24 glowing stamen filaments + pollen anthers x 3 generations
    steps: 20,
    lanes: 5,
    pattern: `
      let idx = f32(localIdx);
      let sCount = 24.0;
      let a = idx * 2.39996323 + h2 * TAU + 0.12 * sin(loopSpin(1.1) + idx);
      let ringF = (idx + 0.5) / sCount;
      let openS = smoothstep(0.16, 0.74, age);
      let sway = 0.08 * sin(loopSpin(1.6) + idx * 1.3) * (0.4 + high);
      let len = (0.28 + 0.24 * ringF) * fullness * openS * bloomEnv;
      let spread = (0.12 + 0.48 * ringF) * openS + 0.16 * bass * ringF;

      let radDir = sideX * cos(a) + sideY * sin(a);
      let tanDir = -sideX * sin(a) + sideY * cos(a);
      // Graceful outward-curving filament with glowing bulbous pollen head at tip (t > 0.82)
      let tipBulb = smoothstep(0.76, 0.92, t) * (1.0 - smoothstep(0.95, 1.0, t) * 0.55);
      let tubeR = (0.0065 + 0.022 * tipBulb) * openS * bloomEnv;
      let phi = v * TAU;
      let center = gPos + radDir * (0.03 * openS * bloomEnv + t * len * sin(spread) + sway * t * t * openS * bloomEnv) + fwd * (t * len * cos(spread) + 0.06 * openS * bloomEnv);
      s.root = gPos;
      s.p = center + (radDir * cos(phi) + tanDir * sin(phi)) * tubeR;
      s.dir = fwd;
      s.glow = mix(mutB * 0.75, colAcc * (1.8 + 1.4 * high), smoothstep(0.55, 0.92, t)) * openS * bloomEnv;
    `,
  },
  {
    name: 'Sepals & Calyx',
    count: 24, // 8 sculpted outer calyx sepals cradling each bud x 3 generations
    steps: 22,
    lanes: 7,
    pattern: `
      let idx = f32(localIdx);
      let a = (idx / 8.0) * TAU + h3 * 0.8;
      let peel = smoothstep(-0.04, 0.52, age);
      let sepLen = 0.62 * fullness * (0.35 + 0.65 * budGrow) * bloomEnv;
      let sepW = 0.16 * pow(sin(clamp(t, 0.001, 0.999) * PI), 0.7) * (1.0 - 0.35 * t) * bloomEnv;
      // Start clasped tightly forward around the bud (0.14 rad), peel gracefully back behind the bloom (2.05 rad)
      let pitch = mix(0.14, 2.05, peel * peel * (3.0 - 2.0 * peel));
      let arch = pitch + t * t * (0.55 * peel);
      let radDir = sideX * cos(a) + sideY * sin(a);
      let tanDir = -sideX * sin(a) + sideY * cos(a);
      let localP = radDir * (0.04 * bloomEnv + t * sepLen * sin(arch)) + fwd * (-0.05 * bloomEnv + t * sepLen * cos(arch)) + tanDir * (w * sepW);
      s.root = gPos;
      s.p = gPos + localP;
      s.dir = normalize(localP + vec3f(0.0, 0.0, -1e-4));
      s.glow = mix(colVine * 0.62, mix(colVine * 1.15, mutA * 0.65, 0.35), t) * bloomEnv;
    `,
  },
];

export const ETERNAL_BLOOM_NODE: NodeDef = {
  type: 'eternalBloom',
  label: 'Eternal Bloom Fractal',
  description:
    'Infinite procedural time-lapse flower fractal: blooms unfurl, vines erupt from their centers to birth the next unique flower, and the camera glides along.',
  family: 'form',
  inputs: [],
  outputs: [{ key: 'out', label: 'Form', type: 'strands' }],
  params: [
    {
      key: 'part',
      label: 'Botanical Layer',
      kind: 'select',
      default: 'Petals',
      options: ETERNAL_BLOOM_PARTS.map((p) => ({ value: p.name, label: p.name })),
    },
    { key: 'speciesIdx', label: 'Species (0-4, 5=Evolving)', kind: 'number', min: 0, max: 5, step: 1, default: 5 },
    { key: 'speed', label: 'Time-Lapse Speed', kind: 'number', min: 0.05, max: 3, step: 0.05, default: 0.85 },
    { key: 'mutation', label: 'Unique Mutation', kind: 'number', min: 0, max: 1, step: 0.02, default: 0.78 },
    { key: 'fullness', label: 'Bloom Fullness', kind: 'number', min: 0.4, max: 1.6, step: 0.02, default: 1.0 },
    { key: 'vineCurve', label: 'Vine Curve', kind: 'number', min: 0, max: 1.8, step: 0.02, default: 0.9 },
    { key: 'seed', label: 'Seed', kind: 'number', min: 0, max: 50, step: 1, default: 7 },
    { key: 'drive', label: 'Audio Pulse', kind: 'number', min: 0, max: 2, step: 0.05, default: 0.85 },
    { key: 'petalA', label: 'Heart Pigment', kind: 'color', default: [92, 18, 86] },
    { key: 'petalB', label: 'Outer Pigment', kind: 'color', default: [255, 62, 128] },
    { key: 'accent', label: 'Stamen Glow', kind: 'color', default: [255, 206, 86] },
    { key: 'vineColor', label: 'Vine Pigment', kind: 'color', default: [32, 128, 84] },
  ],
  panelMaterial: () => ({ albedo: [1, 1, 1], metallic: 0, roughness: 0.45, clearcoat: 0.1, glow: 0 }),
  shape: (c) => {
    const part = ETERNAL_BLOOM_PARTS.find((p) => p.name === c.v('part')) ?? ETERNAL_BLOOM_PARTS[0];
    return { kind: 'strip', maxStrips: part.count, steps: part.steps, lanes: part.lanes, castsShadow: true };
  },
  strand: (c) => {
    const part = ETERNAL_BLOOM_PARTS.find((p) => p.name === c.v('part')) ?? ETERNAL_BLOOM_PARTS[0];
    return `${sharedVinePrelude(c)}\n${part.pattern}`;
  },
};
