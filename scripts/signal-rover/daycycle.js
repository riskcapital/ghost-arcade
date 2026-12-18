// Day cycle for explore mode: the light keeps moving. Keyframes are blended in order: night, dawn, day, dusk, night.
// Night and dusk are presets; dawn and day exist only here. A full day takes about eight minutes at day speed 1, or
// the clock stands still at the Time of day control.
import * as THREE from 'three';
import { PRESETS } from './presets.js';

const DAWN = {
  sun: [0.9, 0.12, -0.35], sunColor: 0xffc09a, sunIntensity: 2.4, shadowSoft: 2,
  hemiSky: 0x8fa6cc, hemiGround: 0x3e3430, hemiIntensity: 1.0,
  sky: { zenith: 0x41598a, horizon: 0xf2b49a, glow: 0xffd0b0, glowPower: 7, cloud: 0.4, cloudColor: 0xffd6c4, cloudShade: 0x6c6a86, stars: 0.15, moon: false },
  fog: { color: 0xc9a8a2, density: 0.0018 }, exposure: 1.1,
};
const DAY = {
  sun: [0.3, 0.82, 0.3], sunColor: 0xfff4e2, sunIntensity: 3.0, shadowSoft: 1.5,
  hemiSky: 0x9cbbe0, hemiGround: 0x4a4436, hemiIntensity: 1.3,
  sky: { zenith: 0x3b6db5, horizon: 0xbcd4e8, glow: 0xffffff, glowPower: 12, cloud: 0.38, cloudColor: 0xffffff, cloudShade: 0x9aa8ba, stars: 0, moon: false },
  fog: { color: 0xa9bfd2, density: 0.0011 }, exposure: 1.0,
};
const KEYS = [[0.0, PRESETS.night], [0.24, DAWN], [0.36, DAY], [0.62, DAY], [0.76, PRESETS.dusk], [0.88, PRESETS.night], [1.0, PRESETS.night]];
export const TIMES = { night: 0.02, dawn: 0.24, day: 0.48, dusk: 0.76, cloud: 0.48 };

const ca = new THREE.Color(), cb = new THREE.Color();
const mix = (a, b, t) => ca.set(a).lerp(cb.set(b), t).clone();
const num = (a, b, t) => a + (b - a) * t;

export function lightAt(time) {
  const t = ((time % 1) + 1) % 1;
  let i = 0;
  while (i < KEYS.length - 2 && t > KEYS[i + 1][0]) i++;
  const [t0, a] = KEYS[i], [t1, b] = KEYS[i + 1];
  const u = t1 > t0 ? (t - t0) / (t1 - t0) : 0, s = u * u * (3 - 2 * u);
  const sun = new THREE.Vector3(...a.sun).normalize().lerp(new THREE.Vector3(...b.sun).normalize(), s).normalize();
  if (sun.y < 0.1) sun.y = 0.1;
  const p = {
    sun: sun.toArray(), sunColor: mix(a.sunColor, b.sunColor, s), sunIntensity: num(a.sunIntensity, b.sunIntensity, s), shadowSoft: num(a.shadowSoft, b.shadowSoft, s),
    hemiSky: mix(a.hemiSky, b.hemiSky, s), hemiGround: mix(a.hemiGround, b.hemiGround, s), hemiIntensity: num(a.hemiIntensity, b.hemiIntensity, s),
    sky: {
      zenith: mix(a.sky.zenith, b.sky.zenith, s), horizon: mix(a.sky.horizon, b.sky.horizon, s), glow: mix(a.sky.glow, b.sky.glow, s),
      glowPower: num(a.sky.glowPower, b.sky.glowPower, s), cloud: num(a.sky.cloud, b.sky.cloud, s),
      cloudColor: mix(a.sky.cloudColor, b.sky.cloudColor, s), cloudShade: mix(a.sky.cloudShade, b.sky.cloudShade, s),
      stars: num(a.sky.stars, b.sky.stars, s), moon: (a.sky.moon ? 1 - s : 0) + (b.sky.moon ? s : 0) > 0.5,
    },
    fog: { color: mix(a.fog.color, b.fog.color, s), density: num(a.fog.density, b.fog.density, s) },
    exposure: num(a.exposure, b.exposure, s), lamp: false,
  };
  // How dark it is, for the rover's headlight: 1 at night, 0 by day.
  p.night = 1 - Math.min(1, Math.max(0, (p.sunIntensity - 1.2) / 1.2)) * (p.sky.moon ? 0 : 1);
  if (p.sky.moon) p.night = 1;
  return p;
}
