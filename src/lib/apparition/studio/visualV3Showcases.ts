/**
 * Three Flagship Apparition Visual Engine v3 Showcase Specters:
 *
 * 1. Baroque Reliquary — Cinema Lighting (Caravaggio Chiaroscuro rig + visible
 *    tungsten LTC strip), Obsidian Porcelain with living Kintsugi Gold seams,
 *    Crushed-Diamond micro-glitter, Bismuth Diffraction gimbal crown, Kodak
 *    Vision3 film halation & 6-point aperture starbursts.
 * 2. Living Canvas — Physical Atmospheric Sky (golden hour) + cool skylight LTC
 *    fill + 3D Art Medium (Oil Impasto Kuwahara + Kubelka-Munk pigment mixing),
 *    ready to flip live between Oil, Hand-Drawn Ink (12 fps boil), Watercolor,
 *    Woodblock, Stained Glass, and Claymation.
 * 3. Velvet Anemone — 16-layer GPU Instanced Shell Fur + Marschner hair rim
 *    sheen + Screen-Space Separable SSS (SSSSS) + visible LTC Neon Tubes in
 *    Congo Blue & Shocking Pink theatrical gels + HRC Global Illumination.
 */
import type { GraphTemplate, buildGraph } from './templates';

export const VISUAL_V3_IDS = ['baroque-reliquary', 'living-canvas', 'velvet-anemone'] as const;

export function visualV3Series(build: typeof buildGraph): GraphTemplate[] {
  return [
    {
      id: 'baroque-reliquary',
      label: 'Baroque Reliquary',
      description:
        'Obsidian porcelain fault vessel inlaid with living Kintsugi gold, crushed-diamond micro-glitter, and bismuth diffraction rings under a Caravaggio cinema rig with Kodak film halation and 6-point starbursts.',
      make: () => {
        const g = build(
          'baroque-reliquary',
          'Baroque Reliquary',
          [
            ['vessel', 'faultSlabs', {
              rings: 11, lanes: 18, silhouette: 'diamond', radiusM: 0.72, height: 1.85,
              depth: 0.1, gap: 0.065, stagger: 0.5,
            }],
            ['twist', 'twist', { amount: 0.35 }],
            ['wave', 'radialWave', { amplitude: 0.08, frequency: 4.5, speed: 1.4 }],
            ['ember', 'glowPulse', { color: [255, 192, 86], speed: 0.22, sharpness: 24, gain: 0.32 }],
            ['obsidian', 'materialLayer', {
              albedo: [14, 13, 18], metallic: 0.24, roughness: 0.14, clearcoat: 0.92, glow: 1.15,
              glitter: 0.85, glitterScale: 195, glitterSpread: 0.22, glitterColor: [255, 232, 178],
              growthMode: 'kintsugi', growthAmount: 0.34, growthScale: 7.5, growthTint: [255, 200, 82],
              pomScale: 0.04, sss: 0.06,
            }],
            ['rings', 'gimbalRings', {
              count: 5, radiusM: 0.88, gap: 0.12, band: 28, spin: 0.32, tilt: 0.74, detail: '144',
            }],
            ['bismuth', 'materialLayer', {
              albedo: [198, 206, 224], metallic: 0.96, roughness: 0.1, clearcoat: 0.72, glow: 1.4,
              diffraction: 1.25, gratingSpacingNm: 1040, gratingAngle: 24,
            }],
            ['plinth', 'stageSurface', {
              shape: 'plane', x: 0, y: 0, z: 0, scaleX: 28, scaleY: 1, scaleZ: 28,
              albedo: [10, 10, 14], metallic: 0.28, roughness: 0.08, clearcoat: 0.94,
            }],
            ['rig', 'lightingRig', { preset: 'caravaggio-chiaroscuro', intensityScale: 0.82 }],
            ['strip', 'areaLight', {
              kind: 'strip', x: 0.2, y: 2.85, z: -2.15, targetX: 0, targetY: 1.05, targetZ: 0,
              width: 3.1, height: 0.12, kelvin: 2800, gel: 'bastard-amber', intensity: 16, visible: 0.9,
            }],
            ['lens', 'opticalLens', {
              halation: 0.48, starburst: 0.38, catsEye: 0.36, streak: 0.012,
              dispersion: 0.003, vignette: 0.36, caustics: 'auto', causticStrength: 1.35,
            }],
            ['bands', 'audioBands', { gain: 1.1 }],
            ['cam', 'camera', {
              orbit: -0.24, distance: 4.25, height: 0.52, targetY: 1.02,
              lens: 46, focus: 4.2, fStop: 2.8, bloom: 0.06, exposure: 0.96,
              orbitSpeed: 0.14, dolly: 0.18,
            }],
            ['out', 'output'],
          ],
          [
            ['vessel', 'twist.in'],
            ['twist', 'wave.in'],
            ['bands.bass', 'wave.amplitude'],
            ['wave', 'ember.in'],
            ['ember', 'out.meshA'],
            ['obsidian', 'out.materialA'],
            ['rings', 'out.meshB'],
            ['bismuth', 'out.materialB'],
            ['plinth', 'out.surfaces'],
            ['rig', 'out.environment'],
            ['strip', 'out.lights'],
            ['lens', 'out.opticalLens'],
            ['cam', 'out.camera'],
          ],
          'Obsidian porcelain inlaid with living Kintsugi gold and crushed-diamond glitter inside bismuth diffraction rings, lit by a Caravaggio cinema rig with Kodak halation and starbursts.',
        );
        g.nodes.find((n) => n.id === 'lens')!.layerControls = {
          halation: { mode: 'pin', label: 'Film halation' },
          starburst: { mode: 'pin', label: 'Starbursts' },
        };
        g.nodes.find((n) => n.id === 'strip')!.layerControls = {
          intensity: { mode: 'pin', label: 'Strip light' },
          kelvin: { mode: 'pin', label: 'Strip Kelvin' },
        };
        return g;
      },
    },
    {
      id: 'living-canvas',
      label: 'Living Canvas',
      description:
        'A kinetic botanical sculpture under a live Physical Atmospheric Sky, painted in real time with Oil Impasto Kuwahara brushstrokes and Kubelka-Munk pigments. Switch the 3D Art Medium block to Hand-Drawn Ink (12 fps boil), Watercolor, Woodblock, or Claymation.',
      make: () => {
        const g = build(
          'living-canvas',
          'Living Canvas',
          [
            ['petals', 'whorl', {
              count: 68, length: 0.92, open: 0.96, closed: 0.18, cup: 0.42, width: 86, rise: 0.24, detail: '96',
            }],
            ['breeze', 'curl', { amount: 0.14, scale: 1.5, speed: 0.35 }],
            ['terracotta', 'materialLayer', {
              albedo: [228, 96, 52], metallic: 0.06, roughness: 0.44, clearcoat: 0.25, glow: 0.9,
              growthMode: 'clay-thumbprint', growthAmount: 0.42, growthScale: 6.5, growthTint: [248, 198, 128],
              sss: 0.38,
            }],
            ['ribbons', 'torusKnot', {
              count: 28, p: 2, q: 3, major: 0.78, minor: 0.26, spread: 0.1, radius: 11, flat: 0.65, spin: 0.24,
            }],
            ['sheen', 'glowPulse', { color: [72, 168, 255], speed: 0.2, sharpness: 14, gain: 0.85 }],
            ['cobalt', 'materialLayer', {
              albedo: [36, 102, 196], metallic: 0.12, roughness: 0.36, clearcoat: 0.42, glow: 1.4,
            }],
            ['canvasFloor', 'stageSurface', {
              shape: 'plane', x: 0, y: 0, z: 0, scaleX: 24, scaleY: 1, scaleZ: 24,
              albedo: [34, 28, 24], metallic: 0.04, roughness: 0.78, clearcoat: 0.08,
            }],
            ['sky', 'physicalSky', {
              sunElevationDeg: 9.5, sunAzimuthDeg: 52, turbidity: 3.4, ozone: 1.3,
              groundAlbedo: 0.16, eclipse: 0, cloudCover: 0.32, intensity: 1.45,
            }],
            ['key', 'spotlight', {
              x: -3.1, y: 3.3, z: 2.5, color: [255, 212, 146], intensity: 2100, angle: 0.62, softness: 1.8,
            }],
            ['skyFill', 'areaLight', {
              kind: 'rect', x: 2.8, y: 2.6, z: 1.4, targetX: 0, targetY: 0.95, targetZ: 0,
              width: 2.6, height: 1.8, kelvin: 8200, intensity: 14, visible: 0,
            }],
            ['medium', 'artMedium', {
              mode: 'oil', amount: 0.92, strokeSize: 1.35, impasto: 1.15,
              edgeInk: 0.28, paperGrain: 0.42, boilFps: 12, pigmentMix: 0.95,
              painterlySplats: false,
            }],
            ['lens', 'opticalLens', {
              halation: 0.2, starburst: 0.08, catsEye: 0.18, streak: 0.004,
              dispersion: 0.0015, vignette: 0.26, caustics: 'off',
            }],
            ['bands', 'audioBands', { gain: 1.0 }],
            ['cam', 'camera', {
              orbit: 0.24, distance: 3.35, height: 0.44, targetY: 0.96,
              lens: 44, focus: 3.3, fStop: 3.6, bloom: 0.045, exposure: 1.08,
              orbitSpeed: 0.12,
            }],
            ['out', 'output'],
          ],
          [
            ['petals', 'breeze.in'],
            ['bands.mid', 'breeze.amount'],
            ['breeze', 'out.meshA'],
            ['terracotta', 'out.materialA'],
            ['ribbons', 'sheen.in'],
            ['sheen', 'out.meshB'],
            ['cobalt', 'out.materialB'],
            ['canvasFloor', 'out.surfaces'],
            ['sky', 'out.environment'],
            ['key', 'out.lights'],
            ['skyFill', 'out.lights'],
            ['medium', 'out.artMedium'],
            ['lens', 'out.opticalLens'],
            ['cam', 'out.camera'],
          ],
          'Golden-hour Physical Atmospheric Sky over a kinetic sculpture painted live in Oil Impasto with Kubelka-Munk pigments.',
        );
        g.nodes.find((n) => n.id === 'medium')!.layerControls = {
          amount: { mode: 'pin', label: 'Paint blend' },
          strokeSize: { mode: 'pin', label: 'Brush scale' },
          impasto: { mode: 'pin', label: 'Impasto relief' },
          edgeInk: { mode: 'pin', label: 'Outline ink' },
        };
        g.nodes.find((n) => n.id === 'sky')!.layerControls = {
          sunElevationDeg: { mode: 'pin', label: 'Sun elevation' },
          eclipse: { mode: 'pin', label: 'Solar eclipse' },
        };
        return g;
      },
    },
    {
      id: 'velvet-anemone',
      label: 'Velvet Anemone',
      description:
        'A bioluminescent sculptural organism draped in 16-layer GPU instanced shell fur and Marschner strand sheen, glowing from within via separable subsurface scattering and framed by Congo Blue and Shocking Pink LTC neon tubes.',
      make: () => {
        const g = build(
          'velvet-anemone',
          'Velvet Anemone',
          [
            ['core', 'stageSurface', {
              shape: 'sphere', x: 0, y: 1.05, z: 0, scaleX: 0.72, scaleY: 0.66, scaleZ: 0.72,
              spin: 0.18, albedo: [36, 18, 52], metallic: 0.05, roughness: 0.34, clearcoat: 0.2,
              finish: 'marschner-hair', finishAmount: 0.9,
            }],
            ['fronds', 'petals', {
              count: 42, length: 0.88, open: 0.25, curl: 0.72, width: 46, detail: '96',
            }],
            ['sway', 'curl', { amount: 0.18, scale: 1.8, speed: 0.55 }],
            ['bio', 'glowPulse', { color: [255, 84, 172], speed: 0.3, sharpness: 12, gain: 1.3 }],
            ['skin', 'materialLayer', {
              albedo: [148, 38, 96], metallic: 0.04, roughness: 0.38, clearcoat: 0.15, glow: 2.2,
              hair: 0.85, hairShift: 0.07, hairRoughness: 0.26, sss: 0.78,
            }],
            ['fur', 'hairFur', {
              enabled: true, layers: 20, length: 0.088, density: 185, thickness: 0.78,
              gravity: 0.24, curl: 0.34, windStrength: 0.42,
              rootColor: [24, 14, 58], tipColor: [255, 118, 198], roughness: 0.26,
            }],
            ['rig', 'lightingRig', { preset: 'bioluminescent-abyss', intensityScale: 1.05 }],
            ['neonL', 'areaLight', {
              kind: 'tube', x: -1.55, y: 1.52, z: -1.15, targetX: 0, targetY: 1.15, targetZ: 0,
              width: 2.1, height: 0.07, radius: 0.045, kelvin: 6800, gel: 'cyan-frost',
              intensity: 28, roll: 0.42, visible: 1.15,
            }],
            ['neonR', 'areaLight', {
              kind: 'tube', x: 1.55, y: 1.08, z: -1.05, targetX: 0, targetY: 1.15, targetZ: 0,
              width: 2.0, height: 0.07, radius: 0.045, kelvin: 5200, gel: 'shocking-pink',
              intensity: 26, roll: -0.35, visible: 1.15,
            }],
            ['lens', 'opticalLens', {
              halation: 0.48, starburst: 0.24, catsEye: 0.42, streak: 0.016,
              dispersion: 0.004, vignette: 0.3, sssss: 0.68, hrcGi: 0.75, caustics: 'off',
            }],
            ['bands', 'audioBands', { gain: 1.2 }],
            ['cam', 'camera', {
              orbit: 0.14, distance: 3.72, height: 0.34, targetY: 1.22,
              lens: 46, focus: 3.65, fStop: 2.4, bloom: 0.085, exposure: 1.06,
              orbitSpeed: 0.15, dolly: 0.2,
            }],
            ['out', 'output'],
          ],
          [
            ['core', 'out.surfaces'],
            ['fronds', 'sway.in'],
            ['bands.bass', 'sway.amount'],
            ['sway', 'bio.in'],
            ['bio', 'out.meshA'],
            ['skin', 'out.materialA'],
            ['fur', 'out.fur'],
            ['rig', 'out.environment'],
            ['neonL', 'out.lights'],
            ['neonR', 'out.lights'],
            ['lens', 'out.opticalLens'],
            ['cam', 'out.camera'],
          ],
          'GPU instanced shell fur and Marschner hair sheen backlit by Congo Blue and Shocking Pink LTC neon tubes with separable SSS and HRC GI.',
        );
        g.nodes.find((n) => n.id === 'fur')!.layerControls = {
          length: { mode: 'pin', label: 'Fur length' },
          curl: { mode: 'pin', label: 'Fur curl' },
          windStrength: { mode: 'pin', label: 'Fur wind' },
          tipColor: { mode: 'pin', label: 'Tip color' },
        };
        g.nodes.find((n) => n.id === 'lens')!.layerControls = {
          halation: { mode: 'pin', label: 'Film halation' },
          sssss: { mode: 'pin', label: 'Subsurface SSS' },
        };
        return g;
      },
    },
  ];
}
