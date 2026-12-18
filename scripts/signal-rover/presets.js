// The three presets. Each changes time, weather and density, not only colour: light direction and size of shadows,
// cloud cover, how wet the stone is, the water level, where the snow lies, the timberline and how much grows.
// Directions are in world space: the camera looks north (-z), so -x is west, on the left of the default view.
export const PRESETS = {
  dusk: {
    label: 'Timberline Dusk',
    sun: [-0.92, 0.17, 0.2], sunColor: 0xffb070, sunIntensity: 3.4, shadowSoft: 1.5,
    hemiSky: 0x7f9ccc, hemiGround: 0x4a3426, hemiIntensity: 1.15,
    sky: { zenith: 0x2c4a7a, horizon: 0xf0a060, glow: 0xffc27a, glowPower: 6, cloud: 0.32, cloudColor: 0xffc8a0, cloudShade: 0x6a5870, stars: 0.0, moon: false },
    fog: { color: 0xc89a82, density: 0.0016 }, exposure: 1.05,
    grass: 0x6f8c3a, grassDry: 0xc4a75e, dryness: 0.05, wet: 0.0, snowLine: 210, rockSlope: 0.3,
    trees: 1.0, shrubs: 1.0, grassAmt: 1.0, timberline: 22, water: 1.5, lamp: false,
  },
  night: {
    label: 'Night on Stone',
    sun: [0.55, 0.52, -0.45], sunColor: 0x9fb4ff, sunIntensity: 1.25, shadowSoft: 2.5,
    hemiSky: 0x2a3d6e, hemiGround: 0x16141a, hemiIntensity: 0.8,
    sky: { zenith: 0x050914, horizon: 0x1b2948, glow: 0x6f86c0, glowPower: 18, cloud: 0.18, cloudColor: 0x4a5a80, cloudShade: 0x0c1020, stars: 1.0, moon: true },
    fog: { color: 0x1b2540, density: 0.0018 }, exposure: 1.7,
    grass: 0x5b7a3c, grassDry: 0xa8955e, dryness: 0.1, wet: 0.15, snowLine: 200, rockSlope: 0.3,
    trees: 0.9, shrubs: 1.0, grassAmt: 0.9, timberline: 21, water: 1.5, lamp: true,
  },
  cloud: {
    label: 'High Cloud',
    sun: [0.25, 0.75, -0.35], sunColor: 0xdfe6ee, sunIntensity: 1.15, shadowSoft: 6,
    hemiSky: 0xb7c3cf, hemiGround: 0x4f4c46, hemiIntensity: 1.55,
    sky: { zenith: 0x7d8a99, horizon: 0xc6ccd2, glow: 0xe6ebf0, glowPower: 3, cloud: 0.88, cloudColor: 0xdfe3e8, cloudShade: 0x8590a0, stars: 0.0, moon: false },
    fog: { color: 0xaab3bd, density: 0.0034 }, exposure: 1.0,
    grass: 0x71854c, grassDry: 0xa9a275, dryness: 0.2, wet: 1.0, snowLine: 150, rockSlope: 0.24,
    trees: 0.55, shrubs: 0.6, grassAmt: 0.55, timberline: 16, water: 2.1, lamp: false,
  },
};
