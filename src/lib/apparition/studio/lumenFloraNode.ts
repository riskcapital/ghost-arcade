/**
 * Leaf Apparition Studio node definition for Lumen Flora (`lumenFlora`).
 * Macro UV-fluorescence / bioluminescent stacked botanical time-lapse bloom:
 * stems rise upward out of the glowing heart of each open calyx, swelling into
 * translucent scalloped chalices or coral-and-cyan floret crowns studded with
 * glowing beaded stamens, violet anther cylinders, forked curling stigmas, and
 * sweeping whip-tendrils tipped with teardrop leaf paddles.
 */
import type { NodeDef } from './nodes';

export type LumenFloraSpecies = 'chalice' | 'cyan-crown' | 'anemone' | 'bell-spire' | 'evolving';
export type LumenFloraTexture = 'uv-gelatin' | 'velvet' | 'silk' | 'hair' | 'goo' | 'metal' | 'ink';

export const LUMEN_FLORA_SPECIES_OPTIONS: ReadonlyArray<{ value: LumenFloraSpecies; label: string; idx: number }> = [
  { value: 'chalice', label: 'UV Violet Chalice (Stacked Tier)', idx: 0 },
  { value: 'cyan-crown', label: 'Cyan & Coral Floret Crown', idx: 1 },
  { value: 'anemone', label: 'Bioluminescent Anemone Plume', idx: 2 },
  { value: 'bell-spire', label: 'Glass Bell Spire', idx: 3 },
  { value: 'evolving', label: 'Evolving UV Tower (Mix)', idx: 4 },
];

export const LUMEN_FLORA_TEXTURE_OPTIONS: ReadonlyArray<{ value: LumenFloraTexture; label: string }> = [
  { value: 'uv-gelatin', label: 'UV Translucent Gelatin (Macro SSS)' },
  { value: 'velvet', label: 'Ray-Wave Velvet Fabric' },
  { value: 'silk', label: 'Iridescent Woven Silk' },
  { value: 'hair', label: 'Fuzzy UV Trichomes (GPU Strands)' },
  { value: 'goo', label: 'Bioluminescent Opal Goo' },
  { value: 'metal', label: 'Bismuth & Gold Diffraction' },
  { value: 'ink', label: 'UV Botanical Ink Plate' },
];

function sharedFloraPrelude(c: {
  n: (k: string) => string;
  col: (k: string) => string;
}): string {
  return `
    let speed = max(0.02, abs(${c.n('speed')}));
    let mutAmt = clamp(${c.n('mutation')}, 0.0, 1.0);
    let fullness = clamp(${c.n('fullness')}, 0.45, 1.75);
    let tierSpacing = clamp(${c.n('tierSpacing')}, 0.65, 2.2);
    let tendrilReach = clamp(${c.n('tendrilReach')}, 0.4, 2.2);
    let heartGlow = clamp(${c.n('heartGlow')}, 0.2, 3.0);
    let seed = ${c.n('seed')};
    let speciesMode = ${c.n('speciesIdx')};
    let drive = ${c.n('drive')};
    let stemCol = ${c.col('stemColor')};
    let calyxCol = ${c.col('calyxColor')};
    let heartCol = ${c.col('heartColor')};
    let stamenCol = ${c.col('stamenColor')};
    let tipCol = ${c.col('tipColor')};

    let bass = min(1.35, drive * (0.40 * u.strain + 0.42 * kick() + 0.46 * u.audio.y));
    let mid = min(1.2, drive * (0.55 * u.audio.z));
    let high = min(1.35, drive * (0.48 * snare() + 0.65 * u.audio.w));

    // Upward vertical time-lapse clock: live mode climbs endlessly with unique tiers;
    // Perfect Loop wraps smoothly over integer generations.
    let rate = speed * 0.20;
    let loopGens = max(1.0, round(u.loopInfo.x * max(u.loopInfo.z, 1.0) * rate));
    let tau = select(u.time * rate, (u.loopInfo.y / max(u.loopInfo.x, 1e-4)) * loopGens, loopOn());
    let baseGen = floor(tau);

    // Camera climbs steadily along +Y keeping the hero blooming tier centered at y = 1.15
    // while the previous fully-open wider tier sits gracefully below at y = 1.15 - tierSpacing.
    let sCam = tau - 0.14;
    let vFreqA = select(1.17, TAU / loopGens, loopOn());
    let vFreqB = select(0.79, (2.0 * TAU) / loopGens, loopOn());
    let swayAmt = 0.085 * mutAmt;
    let camSpine = vec3f(
      sin(sCam * vFreqA + seed * 0.7) * swayAmt,
      sCam * tierSpacing,
      cos(sCam * vFreqB - seed * 0.5) * swayAmt
    );

    // 3 simultaneous vertical tiers:
    // slot 0: lower parent bloom (fully open & wide, arching gracefully beneath hero)
    // slot 1: hero upper bloom (actively unfurling upward in full macro clarity)
    // slot 2: emerging bud shoot rising out of hero's glowing center
    let slot = strip % 3u;
    let g = baseGen + f32(slot) - 1.0;
    let age = tau - g;
    let gSeed = select(g, loopWrap(g, loopGens), loopOn());

    let h0 = hash11(gSeed * 1.37 + seed * 7.19 + 2.3);
    let h1 = hash11(gSeed * 2.91 + seed * 11.7 + 17.1);
    let h2 = hash11(gSeed * 4.43 + seed * 5.83 + 37.9);
    let h3 = hash11(gSeed * 6.13 + seed * 9.41 + 61.3);
    let h4 = hash11(gSeed * 8.77 + seed * 3.53 + 89.7);

    // Species: 0=Chalice, 1=Cyan Crown, 2=Anemone, 3=Bell Spire, 4=Evolving Mix
    let autoSp = floor(fract(h0 + gSeed * 0.381966) * 4.0);
    let sp = select(floor(clamp(speciesMode, 0.0, 3.0) + 0.5), autoSp, speciesMode > 3.5);
    let isChalice = sp < 0.5;
    let isCyan = sp >= 0.5 && sp < 1.5;
    let isAnemone = sp >= 1.5 && sp < 2.5;
    let isBell = sp >= 2.5;

    // Tier origin (base of calyx cup) & parent tier origin directly below along +Y
    let gPos = vec3f(
      sin(g * vFreqA + seed * 0.7) * swayAmt,
      g * tierSpacing,
      cos(g * vFreqB - seed * 0.5) * swayAmt
    ) - camSpine + vec3f(0.0, 1.15, 0.0);

    let gp = g - 1.0;
    let gpPos = vec3f(
      sin(gp * vFreqA + seed * 0.7) * swayAmt,
      gp * tierSpacing,
      cos(gp * vFreqB - seed * 0.5) * swayAmt
    ) - camSpine + vec3f(0.0, 1.15, 0.0);

    // Local vertical botanical frame: upAxis points strictly UPWARD (+Y) from parent to child!
    let stemVec = gPos - gpPos;
    let upAxis = normalize(stemVec + vec3f(0.0, 0.001, 0.0));
    let sideX = normalize(cross(vec3f(0.0, 0.0, 1.0), upAxis) + vec3f(1e-4, 0.0, 0.0));
    let sideZ = normalize(cross(upAxis, sideX));

    // Gentle per-tier fluorescent hue mutation (only active when mutation > 0)
    let sh = (h4 - 0.5) * 0.42 * mutAmt;
    let sc = cos(sh * TAU);
    let ss = sin(sh * TAU);
    let mutCalyx = clamp(mix(calyxCol, vec3f(
      calyxCol.r * (0.78 + 0.22 * sc) + tipCol.r * max(0.0, ss) * 0.28,
      calyxCol.g * (0.78 + 0.22 * sc) + heartCol.g * max(0.0, -ss) * 0.22,
      calyxCol.b * (0.78 + 0.22 * sc) + stamenCol.b * abs(ss) * 0.28
    ), mutAmt * 0.55), vec3f(0.02), vec3f(2.0));
    let mutTip = clamp(mix(tipCol, vec3f(
      tipCol.r * (0.78 + 0.22 * sc) + calyxCol.r * max(0.0, -ss) * 0.25,
      tipCol.g * (0.78 + 0.22 * sc) + stamenCol.g * max(0.0, ss) * 0.25,
      tipCol.b * (0.78 + 0.22 * sc) + calyxCol.b * abs(ss) * 0.22
    ), mutAmt * 0.55), vec3f(0.02), vec3f(2.0));

    // TRUE FORWARD UPWARD LIFE-CYCLE ENVELOPES:
    // 1. Stem shoots upward out of parent flower's center (age: -0.45 -> 0.08)
    // 2. Calyx cup & bud swell upright at stem tip (age: -0.08 -> 0.35)
    // 3. Petals, tendrils & stamens unfurl UPWARD & OUTWARD (age: 0.10 -> 0.92)
    // 4. Mature lower tier arches wider & gently fades far below frame (age: 1.55 -> 2.05)
    let stemGrow = smoothstep(-0.55, -0.02, age);
    let budGrow = smoothstep(-0.22, 0.18, age);
    let bloomRaw = smoothstep(-0.08, 0.72, age);
    let bloom = bloomRaw * bloomRaw * (3.0 - 2.0 * bloomRaw);
    let matureSpread = smoothstep(0.75, 1.48, age);
    let fadeOut = 1.0 - smoothstep(1.62, 2.02, age);
    let alive = budGrow * fadeOut;

    let v = panelV;
    let w = v * 2.0 - 1.0;
    let localIdx = strip / 3u;
  `;
}

export const LUMEN_FLORA_PARTS: ReadonlyArray<{
  name: string;
  count: number;
  steps: number;
  lanes: number;
  pattern: string;
}> = [
  {
    // Part 1: Central Pedicel Stem + Translucent Goblet Calyx / Coral Involucre Bracts
    name: 'Stem & Calyx',
    count: 54, // 18 strips per tier (3 stem strands + 15 scalloped calyx sepals/bracts) x 3 tiers
    steps: 28,
    lanes: 9,
    pattern: `
      let sub = localIdx;
      let isStem = sub < 3u;
      let breath = 1.0 + 0.05 * sin(loopSpin(0.9) + gSeed) + 0.07 * bass;

      var p = gPos;
      var outDir = upAxis;
      var col = calyxCol;

      if (isStem) {
        // Central slender pedicel rising straight UP out of parent flower's glowing heart -> this calyx base
        let segT = t * stemGrow;
        let sAt = mix(gp, g, segT);
        let spine = vec3f(
          sin(sAt * vFreqA + seed * 0.7) * swayAmt,
          sAt * tierSpacing,
          cos(sAt * vFreqB - seed * 0.5) * swayAmt
        ) - camSpine + vec3f(0.0, 1.15, 0.0);

        // Slender graceful stem flaring smoothly into the goblet base (Chalice) or
        // sleek coral-pink stalk swelling seamlessly into the ribbed involucre sheath (Cyan Crown)
        let baseR = select(0.036, 0.056, isCyan);
        let flareTop = smoothstep(0.58, 1.0, segT) * select(0.044, 0.062, isCyan);
        let collar = 0.014 * exp(-pow((segT - 0.90) * 6.5, 2.0)) * select(0.0, 1.1, isCyan);
        let tubeR = (baseR + flareTop + collar) * fullness * (0.25 + 0.75 * stemGrow) * fadeOut;
        let angOffset = f32(sub) * (TAU / 3.0);
        let phi = v * (TAU / 3.0) + angOffset;
        let rib = 1.0 + select(0.03, 0.08, isCyan) * sin(phi * 10.0);
        let rad = sideX * cos(phi) + sideZ * sin(phi);
        p = spine + rad * (tubeR * rib);
        outDir = rad;

        // Subtle warm glow only right where the stem joins the incandescent flower hearts
        let heartBleed = exp(-pow(segT * 4.5, 2.0)) * 0.45 + smoothstep(0.74, 1.0, segT) * 0.55;
        let baseTone = mix(stemCol * 0.55, mix(stemCol * 0.65, mutCalyx * 0.52, 0.5), smoothstep(0.55, 1.0, segT));
        col = mix(baseTone, heartCol * (0.72 * heartGlow), heartBleed * select(0.45, 0.08, isCyan)) * stemGrow * fadeOut;
      } else {
        // 15 overlapping sculpted translucent calyx sepals / involucre bracts cradling the glowing core
        let sid = f32(sub - 3u);
        let sCount = 15.0;
        let a = (sid / sCount) * TAU + h1 * 0.9 + 0.04 * sin(loopSpin(0.7) + sid);
        let radDir = sideX * cos(a) + sideZ * sin(a);
        let tanDir = -sideX * sin(a) + sideZ * cos(a);

        // Chalice: plump translucent wine-glass goblet with pointed scalloped sepal peaks!
        // Cyan Crown: tall slender fluted coral-salmon involucre tube hugging the cyan cushion base!
        let cupH = select(select(select(0.54, 0.66, isBell), 0.42, isAnemone), 0.78, isCyan) * fullness * alive * breath;
        let cupRMax = select(select(select(0.34, 0.30, isBell), 0.44, isAnemone), 0.19, isCyan) * fullness * (0.45 + 0.55 * bloom + 0.24 * matureSpread) * alive * breath;

        // Profile r(t) starts tightly at the stem radius (seamless junction!) -> swells -> flares at rim
        let belly = sin(clamp(t, 0.0, 1.0) * PI * 0.76);
        let rimFlare = smoothstep(0.56, 1.0, t) * (0.14 + 0.22 * bloom + 0.30 * matureSpread) * select(1.0, 0.35, isCyan);
        let rProfile = select(
          0.072 * fullness * alive + cupRMax * pow(belly, 0.85) + rimFlare * fullness * alive,
          0.145 * fullness * alive * (0.68 + 0.32 * smoothstep(0.0, 0.82, t) + 0.22 * smoothstep(0.75, 1.0, t) * bloom),
          isCyan
        );
        let yProfile = (t * cupH - 0.03 * fullness * alive) * (1.0 - 0.16 * rimFlare);

        // Pointed triangular sepal crown tips (t > 0.56) matching Photo 1's serrated translucent petals!
        let pointTaper = 1.0 - smoothstep(0.54, 1.0, t) * 0.92;
        let sepalHalfW = (TAU * max(rProfile, 0.08) / sCount) * select(0.76, 0.66, isCyan) * (0.52 + 0.48 * smoothstep(0.0, 0.25, t)) * pointTaper;

        let ribRidge = 0.022 * exp(-w * w * 8.0) * sin(t * PI) * fullness * alive;
        let cupCurve = -0.016 * (1.0 - w * w) * alive;

        p = gPos + upAxis * yProfile + radDir * (rProfile + ribRidge + cupCurve) + tanDir * (w * sepalHalfW);
        outDir = normalize(radDir + upAxis * 0.35);

        // Deep saturated UV fluorescence: rich violet goblet exterior (Chalice) or vivid coral-salmon tube
        // fading to lavender rim (Cyan Crown), with warm peach-gold glow strictly inside the cup belly!
        let innerGlow = exp(-pow((t - 0.56) * 2.8, 2.0)) * (1.0 - abs(w) * 0.62);
        let basePigment = select(
          mix(mutCalyx * 0.42, mutCalyx * 0.68, t),
          mix(stemCol * 0.88, mix(stemCol * 0.55, mutCalyx * 0.65, 0.6), smoothstep(0.55, 0.98, t)),
          isCyan
        );
        let coreBleed = heartCol * (0.88 * heartGlow * (0.65 + 0.35 * bloom + 0.2 * bass));
        col = mix(basePigment, coreBleed, innerGlow * select(0.76, 0.08, isCyan)) * alive;
        col = col + mutTip * pow(abs(w), 2.8) * smoothstep(0.45, 1.0, t) * 0.24 * alive;
      }

      s.root = gPos;
      s.p = p;
      s.dir = outDir;
      s.glow = col;
    `,
  },
  {
    // Part 2: Sweeping Whip-Tendrils with Teardrop Spade-Leaf Paddles (Photo 1) OR Lush Floret Cushion Petals (Photo 2)
    name: 'Whip Tendrils',
    count: 54, // 18 sweeping filamentous tendrils per tier x 3 tiers
    steps: 32,
    lanes: 7,
    pattern: `
      let tid = f32(localIdx);
      let tCount = 18.0;
      let ringLayer = floor(tid / 9.0); // 0 = inner sweeping ring, 1 = outer wide drooping ring
      let ringIdx = tid - ringLayer * 9.0;
      let a = ((ringIdx + ringLayer * 0.5) / 9.0) * TAU + h2 * TAU + 0.06 * sin(loopSpin(0.65) + tid * 1.3);
      let radDir = sideX * cos(a) + sideZ * sin(a);
      let tanDir = -sideX * sin(a) + sideZ * cos(a);

      let perVar = 0.82 + 0.36 * hash11(tid * 3.17 + gSeed * 5.13);
      let waveSway = sin(loopSpin(1.0) + tid * 1.7 + t * 3.2) * (0.045 + 0.04 * mid) * t;

      var p = gPos;
      var outDir = radDir;
      var col = mutTip;

      if (isCyan) {
        // Photo 2: Plump velvety translucent sky-cyan hemispherical floret petals & wispy collar rim
        let domeBaseY = 0.72 * fullness * alive;
        let petalReach = (0.30 + 0.14 * ringLayer) * fullness * (0.45 + 0.55 * bloom) * alive;
        let elev = mix(0.32, 1.12 - 0.42 * ringLayer, t) + 0.16 * sin(t * PI);
        let rOut = 0.15 * fullness * alive + t * petalReach * cos(elev * 0.62) * (1.0 + 0.14 * sin(t * PI));
        let yOut = domeBaseY + t * petalReach * sin(elev * 0.78) - 0.05 * t * t * ringLayer;
        let wEnv = pow(sin(clamp(t, 0.001, 0.999) * PI), 0.5) * (0.09 + 0.032 * ringLayer) * fullness * alive;
        let curl = 0.028 * sin(t * 7.0 + tid) * t;
        p = gPos + upAxis * yOut + radDir * (rOut + curl) + tanDir * (w * wEnv + waveSway * 0.32);
        outDir = normalize(radDir + upAxis * 0.6);
        let collarTint = mix(stemCol * 0.45, mutCalyx * 0.82, smoothstep(0.0, 0.32, t));
        col = mix(collarTint, mutTip * 0.78, smoothstep(0.45, 0.95, t)) * (0.78 + 0.2 * bass) * alive;
      } else {
        // Photo 1: Iconic translucent electric violet-indigo whip-tendrils arching upward & sweeping wide,
        // with bulbous calyx base -> delicate thin filament -> cupped teardrop spade-leaf paddle!
        let openAmt = clamp(bloom * (0.95 + 0.22 * ringLayer) + matureSpread * 0.55, 0.0, 1.55);
        let totalLen = (0.98 + 0.38 * ringLayer) * tendrilReach * fullness * perVar * (0.35 + 0.65 * bloom) * alive;

        let basePetal = exp(-pow((t - 0.07) * 10.0, 2.0)) * 0.058;
        let stalkW = 0.0072 * (1.0 - 0.22 * t);
        let paddleZone = smoothstep(0.76, 0.88, t) * (1.0 - smoothstep(0.90, 1.0, t));
        let paddleW = pow(max(paddleZone, 0.0), 0.62) * 0.052 * (0.85 + 0.3 * hash11(tid + 9.2));
        let halfW = (basePetal + stalkW + paddleW) * fullness * alive;

        // Upper hero chalice reaches skyward & flares outward like Photo 1's crown;
        // Lower mature tier sweeps wide & gracefully droops its purple teardrop tips!
        let startY = 0.32 * fullness * alive;
        let startR = (0.20 + 0.04 * ringLayer) * fullness * alive;
        let liftFactor = select(0.92 - 0.42 * ringLayer, 1.04 - 0.22 * ringLayer, isBell) - 0.92 * matureSpread;
        let droop = (0.12 + 0.66 * matureSpread + 0.24 * ringLayer) * t * t;
        let sinuous = 0.068 * sin(t * PI * 2.0 + tid * 1.4) * smoothstep(0.14, 0.92, t) * tendrilReach;

        let rAlong = startR + totalLen * (0.42 + 0.64 * openAmt) * pow(t, 0.84) * (0.76 + 0.24 * ringLayer);
        let yAlong = startY + totalLen * (t * liftFactor - droop + 0.14 * sin(t * PI) * (1.0 - 0.45 * matureSpread)) + sinuous;

        let latCurve = 0.068 * sin(t * PI * 1.6 + tid * 2.3) * t * tendrilReach + waveSway;
        let paddleCup = -0.020 * (1.0 - w * w) * paddleZone * fullness;

        p = gPos + upAxis * (yAlong + paddleCup) + radDir * rAlong + tanDir * (w * halfW + latCurve);
        outDir = normalize(radDir * 0.72 + upAxis * 0.68);

        // Saturated deep UV violet-indigo outer tendrils with warm peach-pink glow ONLY near the cup base!
        let heartFade = exp(-t * 5.2);
        let tipHighlight = smoothstep(0.74, 0.94, t);
        var dye = mix(mutCalyx * 0.56, mutTip * 0.64, smoothstep(0.16, 0.78, t));
        dye = mix(dye, heartCol * (0.85 * heartGlow), heartFade * 0.72);
        dye = dye + mutTip * (0.28 + 0.25 * high) * tipHighlight * (0.35 + 0.65 * abs(w));
        dye = mix(dye, dye * vec3f(0.52, 0.58, 1.32), matureSpread * 0.62);
        col = dye * (0.76 + 0.18 * bass) * alive;
      }

      s.root = gPos;
      s.p = p;
      s.dir = outDir;
      s.glow = col;
    `,
  },
  {
    // Part 3: Inner Upright Beaded Stamens (Photo 1) OR Royal-Violet Anther Tubes + Gold Pollen + Turquoise Styles (Photo 2)
    name: 'Stamens & Anthers',
    count: 96, // 32 upright stamens/anther cylinders per tier x 3 tiers
    steps: 24,
    lanes: 7,
    pattern: `
      let idx = f32(localIdx);
      let sCount = 32.0;
      let ringF = (idx + 0.5) / sCount;
      let a = idx * 2.39996323 + h3 * TAU + 0.05 * sin(loopSpin(1.0) + idx);
      let radDir = sideX * cos(a) + sideZ * sin(a);
      let tanDir = -sideX * sin(a) + sideZ * cos(a);
      let phi = v * TAU;

      let openS = smoothstep(0.12, 0.82, age);
      let sway = 0.032 * sin(loopSpin(1.3) + idx * 1.9) * (0.35 + high) * t;
      let lenVar = 0.82 + 0.36 * hash11(idx * 4.11 + gSeed * 7.3);

      var center = gPos;
      var tubeR = 0.01;
      var col = stamenCol;

      if (isCyan) {
        // Photo 2: Deep royal-violet vertical metallic anther cylinders erupting from the cyan floret dome,
        // capped with a golden pollen collar and a slender arching turquoise style!
        let domeR = (0.06 + 0.25 * sqrt(ringF)) * fullness * alive;
        let domeY = (0.86 - 0.14 * ringF + 0.08 * cos(ringF * PI * 0.5)) * fullness * alive;
        let baseP = gPos + upAxis * domeY + radDir * domeR;

        let stalkH = (0.48 + 0.14 * (1.0 - ringF)) * fullness * lenVar * (0.3 + 0.7 * openS) * alive;
        let tilt = (0.14 + 0.42 * ringF) * openS;
        // Straight violet anther tube for t < 0.58, then gracefully curving outward turquoise style for t > 0.58
        let styleArch = smoothstep(0.55, 1.0, t) * 0.16 * fullness;
        center = baseP
          + upAxis * (t * stalkH * cos(tilt) - styleArch * 0.35 * t)
          + radDir * (t * stalkH * sin(tilt) + styleArch * (0.6 + 0.4 * ringF))
          + tanDir * sway;

        // Distinct cylindrical violet anther sleeve (t: 0.08..0.58) -> narrow golden collar -> slender style
        let isTube = smoothstep(0.04, 0.12, t) * (1.0 - smoothstep(0.56, 0.64, t));
        let isPollen = exp(-pow((t - 0.60) * 20.0, 2.0));
        tubeR = (0.0085 + 0.0135 * isTube + 0.005 * isPollen) * fullness * alive;

        let violetTube = stamenCol * (0.55 + 0.32 * pow(max(0.0, cos(phi * 2.0)), 2.0));
        let cyanStyle = mutTip * 0.82;
        let goldPollen = heartCol * (1.35 * heartGlow);
        col = mix(cyanStyle, violetTube, isTube);
        col = mix(col, goldPollen, isPollen * 0.94) * alive;
      } else {
        // Photo 1: Delicate upright radiating stamens from the incandescent amber-peach heart,
        // each tipped with a glowing oval bulbous pollen anther head!
        let baseR = (0.03 + 0.11 * sqrt(ringF)) * fullness * alive;
        let baseY = (0.34 + 0.06 * (1.0 - ringF)) * fullness * alive;
        let stalkH = (0.34 + 0.24 * ringF) * fullness * lenVar * (0.28 + 0.72 * openS) * alive;
        let spread = (0.14 + 0.58 * ringF + 0.28 * matureSpread) * openS + 0.10 * bass * ringF;
        let curveOut = 0.06 * t * t * (0.5 + ringF) * fullness;

        center = gPos
          + upAxis * (baseY + t * stalkH * cos(spread))
          + radDir * (baseR + t * stalkH * sin(spread) + curveOut)
          + tanDir * sway;

        let bulb = smoothstep(0.75, 0.89, t) * (1.0 - smoothstep(0.93, 1.0, t) * 0.78);
        tubeR = (0.0052 + 0.0145 * bulb) * fullness * alive;

        let warmBase = heartCol * (0.98 * heartGlow);
        let tipTone = mix(stamenCol * 0.72, heartCol * 0.92, 0.35);
        col = mix(warmBase, tipTone * (0.82 + 0.38 * high), smoothstep(0.28, 0.88, t)) * alive;
      }

      let p = center + (radDir * cos(phi) + tanDir * sin(phi)) * tubeR;
      s.root = gPos;
      s.p = p;
      s.dir = upAxis;
      s.glow = col;
    `,
  },
  {
    // Part 4: Forked Bifid Curling Stigmas (Photo 2) & Delicate Glowing Collar Cilia/Fuzz
    name: 'Forked Stigmas & Cilia',
    count: 96, // 32 twin-curled stigma forks / delicate glowing cilia per tier x 3 tiers
    steps: 18,
    lanes: 5,
    pattern: `
      let idx = f32(localIdx);
      let sCount = 32.0;
      let pairId = floor(idx / 2.0);
      let branchSign = select(-1.0, 1.0, (localIdx % 2u) == 0u);
      let ringF = (pairId * 2.0 + 0.5) / sCount;
      let a = (pairId * 2.0) * 2.39996323 + h3 * TAU + 0.05 * sin(loopSpin(1.0) + pairId * 2.0);
      let radDir = sideX * cos(a) + sideZ * sin(a);
      let tanDir = -sideX * sin(a) + sideZ * cos(a);
      let phi = v * TAU;
      let openS = smoothstep(0.18, 0.86, age);

      var p = gPos;
      var col = mutTip;

      if (isCyan) {
        // Photo 2's unmistakable Y-shaped bifid curling turquoise stigma tips splitting cleanly
        // off the apex of each violet anther cylinder!
        let domeR = (0.06 + 0.25 * sqrt(ringF)) * fullness * alive;
        let domeY = (0.86 - 0.14 * ringF + 0.08 * cos(ringF * PI * 0.5)) * fullness * alive;
        let lenVar = 0.82 + 0.36 * hash11(pairId * 8.22 + gSeed * 7.3);
        let stalkH = (0.48 + 0.14 * (1.0 - ringF)) * fullness * lenVar * (0.3 + 0.7 * openS) * alive;
        let tilt = (0.14 + 0.42 * ringF) * openS;
        let apex = gPos
          + upAxis * (domeY + stalkH * cos(tilt) - 0.056 * fullness)
          + radDir * (domeR + stalkH * sin(tilt) + 0.16 * fullness * (0.6 + 0.4 * ringF));

        // Each stigma arm splits outward left/right (branchSign) and curls gracefully downward like an antler!
        let armLen = 0.13 * fullness * openS * alive;
        let curlA = t * 2.15;
        let armDir = normalize(tanDir * (branchSign * 0.72) + radDir * 0.68);
        let center = apex + armDir * (sin(curlA) * armLen * 0.75 + t * armLen * 0.45) + upAxis * (sin(t * PI * 0.72) * armLen * 0.65 - 0.42 * t * t * armLen);
        let tubeR = 0.0068 * (1.0 - 0.55 * t) * fullness * alive;
        p = center + (radDir * cos(phi) + upAxis * sin(phi)) * tubeR;
        col = mix(mutTip * 0.84, heartCol * 0.92, smoothstep(0.72, 1.0, t) * 0.35) * alive;
      } else {
        // Photo 1: Delicate inner translucent filaments & glowing calyx trichome wisps around the throat
        let ca = (idx / sCount) * TAU + h1 * 1.7;
        let cRad = sideX * cos(ca) + sideZ * sin(ca);
        let cTan = -sideX * sin(ca) + sideZ * cos(ca);
        let startR = (0.24 + 0.08 * hash11(idx + gSeed)) * fullness * alive;
        let startY = (0.36 + 0.14 * hash11(idx * 2.1 + gSeed)) * fullness * alive;
        let wispLen = (0.22 + 0.18 * hash11(idx * 3.7 + gSeed)) * fullness * openS * alive;
        let arch = 0.55 + 0.55 * hash11(idx * 5.3);
        let center = gPos + upAxis * (startY + t * wispLen * arch - 0.12 * t * t * wispLen) + cRad * (startR + t * wispLen * 0.85) + cTan * (0.04 * sin(t * 5.0 + idx));
        let tubeR = 0.0038 * (1.0 - 0.65 * t) * fullness * alive;
        p = center + (cTan * cos(phi) + upAxis * sin(phi)) * tubeR;
        col = mix(heartCol * (0.78 * heartGlow), mutTip * 0.72, t) * alive;
      }

      s.root = gPos;
      s.p = p;
      s.dir = upAxis;
      s.glow = col;
    `,
  },
  {
    // Part 5: Incandescent Glowing Inner Heart (Photo 1) OR Translucent Cyan Floret Dome Cushion (Photo 2)
    name: 'Luminous Heart & Cushion',
    count: 36, // 12 sculpted radial lobes forming a plump glowing core / floret cushion x 3 tiers
    steps: 22,
    lanes: 9,
    pattern: `
      let lid = f32(localIdx);
      let lCount = 12.0;
      let a = (lid / lCount) * TAU + h0 * 1.2;
      let radDir = sideX * cos(a) + sideZ * sin(a);
      let tanDir = -sideX * sin(a) + sideZ * cos(a);

      let breath = 1.0 + 0.07 * sin(loopSpin(1.1) + gSeed) + 0.10 * bass;
      let domeR = select(0.21, 0.34, isCyan) * fullness * (0.35 + 0.65 * bloom) * alive * breath;
      let domeH = select(0.24, 0.32, isCyan) * fullness * (0.35 + 0.65 * bloom) * alive * breath;
      let baseY = select(0.26, 0.62, isCyan) * fullness * alive;

      // Hemispherical organic cushion with bumpy floret nodules
      let theta = t * PI * 0.92;
      let nodule = 1.0 + select(0.08, 0.14, isCyan) * sin(t * 18.0 + lid * 2.1) * cos(w * 4.0);
      let r = sin(theta) * domeR * nodule;
      let y = baseY + (0.5 - 0.5 * cos(theta)) * domeH * nodule;
      let lobeW = (TAU * max(r, 0.04) / lCount) * 0.72;

      let p = gPos + upAxis * y + radDir * r + tanDir * (w * lobeW);
      s.root = gPos;
      s.p = p;
      s.dir = normalize(radDir * sin(theta) + upAxis * cos(theta));

      if (isCyan) {
        // Photo 2's frosty glowing turquoise-cyan floret cushion with subtle coral underside bleed
        let underBleed = exp(-t * 4.5);
        var dye = mix(mutCalyx * 0.76, mutTip * 0.84, smoothstep(0.2, 0.85, t));
        dye = mix(dye, stemCol * 0.72, underBleed * 0.48);
        s.glow = dye * (0.82 + 0.18 * bass) * alive;
      } else {
        // Photo 1's intensely warm amber-peach-gold incandescent glowing chalice core!
        let coreHot = pow(1.0 - abs(t - 0.48), 1.4);
        let dye = mix(mutCalyx * 0.55, heartCol * (1.28 * heartGlow), clamp(0.45 + 0.55 * coreHot, 0.0, 1.0));
        s.glow = dye * (0.88 + 0.22 * bass) * alive;
      }
    `,
  },
  {
    // Part 6: Drifting Microscopic Bioluminescent Spores / Pollen Motes
    name: 'UV Spores',
    count: 48, // 16 floating glowing pollen motes per tier x 3 tiers
    steps: 8,
    lanes: 5,
    pattern: `
      let sid = f32(localIdx);
      let a = sid * 2.39996 + gSeed * 3.1 + loopSpin(0.28) * (0.4 + 0.6 * hash11(sid));
      let dist = (0.38 + 0.75 * hash11(sid * 3.7 + gSeed)) * fullness * tendrilReach;
      let driftY = 0.25 + fract(age * 0.55 + hash11(sid * 7.1)) * tierSpacing * 1.15;
      let center = gPos + sideX * (cos(a) * dist) + sideZ * (sin(a) * dist) + upAxis * driftY;

      let theta = t * PI;
      let phi = v * TAU;
      let r = (0.008 + 0.009 * hash11(sid * 11.3)) * (0.5 + 0.5 * high) * alive;
      let p = center + sideX * (sin(theta) * cos(phi) * r) + upAxis * (cos(theta) * r) + sideZ * (sin(theta) * sin(phi) * r);
      s.root = gPos;
      s.p = p;
      s.dir = upAxis;
      let pulse = 0.55 + 0.45 * sin(loopSpin(1.6) + sid * 2.3);
      s.glow = mix(heartCol, mutTip, hash11(sid * 5.9)) * (1.6 * heartGlow * pulse) * alive;
    `,
  },
];

export const LUMEN_FLORA_NODE: NodeDef = {
  type: 'lumenFlora',
  label: 'Lumen Flora',
  description:
    'Macro UV-fluorescent stacked botanical time-lapse bloom with translucent chalices, sweeping whip-tendrils, violet anther tubes, and forked curling stigmas.',
  family: 'form',
  inputs: [],
  outputs: [{ key: 'out', label: 'Form', type: 'strands' }],
  params: [
    {
      key: 'part',
      label: 'Botanical Part',
      kind: 'select',
      default: 'Stem & Calyx',
      options: LUMEN_FLORA_PARTS.map((p) => ({ value: p.name, label: p.name })),
    },
    { key: 'speciesIdx', label: 'Species (0-4)', kind: 'number', min: 0, max: 4, step: 1, default: 0 },
    { key: 'speed', label: 'Time-Lapse Speed', kind: 'number', min: 0.02, max: 3, step: 0.02, default: 0.55 },
    { key: 'mutation', label: 'Tier Mutation', kind: 'number', min: 0, max: 1, step: 0.02, default: 0.35 },
    { key: 'fullness', label: 'Bloom Fullness', kind: 'number', min: 0.45, max: 1.75, step: 0.02, default: 1.05 },
    { key: 'tierSpacing', label: 'Tier Spacing', kind: 'number', min: 0.65, max: 2.2, step: 0.02, default: 1.18 },
    { key: 'tendrilReach', label: 'Tendril Reach', kind: 'number', min: 0.4, max: 2.2, step: 0.02, default: 1.15 },
    { key: 'heartGlow', label: 'Heart Fluorescence', kind: 'number', min: 0.2, max: 3.0, step: 0.05, default: 1.25 },
    { key: 'seed', label: 'Botanical Seed', kind: 'number', min: 0, max: 50, step: 1, default: 11 },
    { key: 'drive', label: 'Audio Bloom Pulse', kind: 'number', min: 0, max: 2, step: 0.05, default: 0.75 },
    { key: 'stemColor', label: 'Stem & Base Pigment', kind: 'color', default: [98, 42, 138] },
    { key: 'calyxColor', label: 'Calyx / Cushion Pigment', kind: 'color', default: [176, 86, 224] },
    { key: 'heartColor', label: 'Heart Fluorescence', kind: 'color', default: [255, 178, 92] },
    { key: 'stamenColor', label: 'Stamen / Anther Pigment', kind: 'color', default: [255, 132, 182] },
    { key: 'tipColor', label: 'Tendril / Stigma Tip', kind: 'color', default: [118, 92, 255] },
  ],
  panelMaterial: () => ({ albedo: [1, 1, 1], metallic: 0, roughness: 0.28, clearcoat: 0.45, glow: 0 }),
  shape: (c) => {
    const part = LUMEN_FLORA_PARTS.find((p) => p.name === c.v('part')) ?? LUMEN_FLORA_PARTS[0];
    return { kind: 'strip', maxStrips: part.count, steps: part.steps, lanes: part.lanes, castsShadow: true };
  },
  strand: (c) => {
    const part = LUMEN_FLORA_PARTS.find((p) => p.name === c.v('part')) ?? LUMEN_FLORA_PARTS[0];
    return `${sharedFloraPrelude(c)}\n${part.pattern}`;
  },
};
