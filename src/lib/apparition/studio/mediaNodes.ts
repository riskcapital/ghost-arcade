/**
 * Media form: one of the person's own 3D models, splats or point clouds,
 * an SVG or logo, or a line of text, as a form in a system.
 *
 * It draws through the render core's existing paths (the model and splat
 * producers, the extruded text/SVG of the creative layers), placed and
 * turned by settings that can follow any signal. Its Shape output turns a
 * text or SVG silhouette into blocks, so Scatter, Combine forms, Dress and
 * the kernels can take it apart; its Points output feeds a particle field.
 *
 * Sources are named by the layer that holds them in this project (its name
 * or id): nothing outside the person's own show is read.
 */
import type { EmitContext, NodeDef, ParamDef } from './nodes';

const num = (key: string, label: string, min: number, max: number, def: number, step = 0.01): ParamDef => ({ key, label, kind: 'number', min, max, step, default: def });
const select = (key: string, label: string, options: Array<[string, string]>, def?: string): ParamDef => ({ key, label, kind: 'select', default: def ?? options[0][0], options: options.map(([value, l]) => ({ value, label: l })) });

export type MediaKind = 'model' | 'splat' | 'svg' | 'text';
export const MEDIA_KINDS: Array<[MediaKind, string]> = [['model', '3D model'], ['splat', 'Splat or point cloud'], ['svg', 'SVG or logo'], ['text', 'Text']];
export const MEDIA_FONTS: Array<[string, string]> = [
  ['Inter', 'Inter'],
  ['Helvetica Neue', 'Helvetica Neue'],
  ['Futura', 'Futura'],
  ['Didot', 'Didot'],
  ['Georgia', 'Georgia'],
  ['Impact', 'Impact'],
  ['Baskerville', 'Baskerville'],
  ['Copperplate', 'Copperplate'],
  ['Avenir Next', 'Avenir Next'],
  ['Optima', 'Optima'],
  ['Rockwell', 'Rockwell'],
  ['Menlo', 'Menlo'],
  ['Courier New', 'Courier New'],
  ['Brush Script MT', 'Brush Script'],
];

/** Silhouette points (x, y in -1..1, aspect kept) of a text or SVG, or null when there is no canvas yet. */
type Sampler = (media: { kind: MediaKind; source: string; text: string; font: string; weight: number }, count: number) => Array<[number, number]> | null;
let sampler: Sampler | null = null;
export function setMediaShapeSampler(s: Sampler | null) {
  sampler = s;
}

/** The silhouette as blocks: `count` points, or a small placeholder grid until the picture is ready. */
function silhouette(c: EmitContext, count: number): Array<[number, number]> {
  const media = { kind: String(c.v('kind')) as MediaKind, source: String(c.v('source')), text: String(c.v('text')), font: String(c.v('font')), weight: Number(c.v('weight')) };
  const pts = sampler?.(media, count);
  if (pts?.length) return pts;
  const side = Math.ceil(Math.sqrt(count));
  return Array.from({ length: count }, (_, i) => [((i % side) / (side - 1 || 1)) * 2 - 1, (Math.floor(i / side) / (side - 1 || 1)) * 0.6 - 0.3] as [number, number]);
}

const SHAPE_POINTS = 1536;

export const MEDIA_NODES: NodeDef[] = [
  {
    type: 'mediaForm', label: 'Media form', family: 'form',
    description: 'One of your own 3D models, splats or point clouds, an SVG or logo (name the layer that holds it), or a line of text. Media draws it as itself; Shape turns a text or SVG into pieces for Scatter and the deformers; Points feeds a particle field.',
    inputs: [],
    outputs: [{ key: 'out', label: 'Media', type: 'media' }, { key: 'shape', label: 'Shape', type: 'blocks' }, { key: 'points', label: 'Points', type: 'pemit' }],
    params: [
      select('kind', 'Kind', MEDIA_KINDS, 'text'),
      { key: 'source', label: 'Layer', kind: 'text', default: '' },
      { key: 'text', label: 'Text', kind: 'text', default: 'GHOST' },
      select('font', 'Font', MEDIA_FONTS, 'Inter'),
      { ...num('weight', 'Weight', 100, 900, 700, 100), pin: false },
      num('x', 'X (m)', -4, 4, 0), num('y', 'Height (m)', -2, 6, 0.9), num('z', 'Z (m)', -4, 4, 0),
      num('scale', 'Size', 0.05, 6, 1), num('turn', 'Turn', -3.14, 3.14, 0), num('spin', 'Spin', -6, 6, 0),
      num('depth', 'Depth (m)', 0.005, 0.5, 0.06, 0.005),
      { key: 'material', label: 'Text material', kind: 'text', default: 'chrome' },
      { key: 'bevelMaterial', label: 'Bevel material', kind: 'text', default: '' },
      { key: 'sideMaterial', label: 'Side material', kind: 'text', default: '' },
      { key: 'color', label: 'Text color', kind: 'color', default: [255, 168, 92] },
      num('glow', 'Text glow', 0, 6, 1.0, 0.05),
      num('bevel', 'Bevel', 0, 0.6, 0.2, 0.01),
      num('music', 'Audio breath', 0, 1, 0.35, 0.05),
      { key: 'splatFx', label: 'Splat FX', kind: 'text', default: 'none' },
      { key: 'splatFxDrive', label: 'Splat FX drive', kind: 'text', default: 'lfo' },
      num('splatFxAmount', 'Splat FX amount', 0, 1.5, 0, 0.02),
      num('splatFxRate', 'Splat FX rate', 0.05, 6, 0.45, 0.05),
      num('splatFxShape', 'Splat FX shape', 0, 3, 0, 1),
      { key: 'splatStyle', label: 'Splat style', kind: 'text', default: 'splats' },
      num('splatPointScale', 'Point scale', 0.1, 4, 1.0, 0.05),
      num('splatFlow', 'Splat flow', 0, 10, 0, 0.05),
      num('splatCurl', 'Splat curl', 0, 0.5, 0.004, 0.005),
      num('splatCurlScale', 'Splat curl scale', 0.1, 20, 2.5, 0.1),
      num('splatShardSize', 'Shard size', 0.005, 0.5, 0.07, 0.005),
      num('splatShardSpin', 'Shard spin', 0, 12, 2.4, 0.1),
      num('splatRelight', 'Relight', 0, 1, 1.0, 0.02),
      num('splatRoughness', 'Roughness', 0.04, 1, 0.45, 0.02),
      num('splatSpecular', 'Specular', 0, 4, 0.5, 0.05),
      num('splatBakedGain', 'Baked brightness', 0, 8, 1.0, 0.05),
      num('splatSubsurface', 'Subsurface', 0, 4, 0.25, 0.05),
      num('splatCoreAlpha', 'Core alpha', 0.05, 0.99, 0.5, 0.02),
      { key: 'modelDeform', label: 'Model deform', kind: 'text', default: 'none' },
      num('modelDeformIntensity', 'Deform intensity', 0, 4, 0.5, 0.02),
      num('modelDeformSpeed', 'Deform speed', 0, 6, 1.0, 0.05),
      num('modelDeformScale', 'Deform scale', 0.1, 16, 2.0, 0.1),
      num('modelDeformSpread', 'Deform spread', 0, 6, 1.0, 0.05),
      { key: 'modelDeformAxis', label: 'Deform axis', kind: 'text', default: 'all' },
      { key: 'modelLook', label: 'Model look', kind: 'text', default: 'source' },
      { key: 'modelFinish', label: 'Model finish', kind: 'text', default: 'own' },
      { key: 'modelColor', label: 'Model color', kind: 'color', default: [220, 224, 232] },
      { key: 'modelRimColor', label: 'Rim / Holo color', kind: 'color', default: [80, 200, 255] },
      { key: 'modelAuxColor', label: 'Lava / Edge color', kind: 'color', default: [255, 120, 24] },
      num('modelRoughness', 'Model roughness', 0.02, 1, 0.45, 0.02),
      num('modelMetallic', 'Model metallic', 0, 1, 0, 0.02),
      num('modelGlow', 'Model glow', 0, 8, 0, 0.05),
      num('modelParamA', 'Look param A', 0, 20, 1.5, 0.05),
      num('modelParamB', 'Look param B', 0, 120, 1.0, 0.05),
      num('modelGlitch', 'Holo glitch', 0, 2, 0, 0.02),
      num('pitch', 'Pitch (rad)', -3.14, 3.14, 0, 0.02),
      num('roll', 'Roll (rad)', -3.14, 3.14, 0, 0.02),
    ],
    media: (c) => {
      const kind = String(c.v('kind')) as MediaKind;
      const toLin = (raw: unknown): [number, number, number] | undefined => {
        if (!Array.isArray(raw) || raw.length < 3) return undefined;
        return raw.slice(0, 3).map((x) => Math.round(Math.pow(Math.max(0, Math.min(255, Number(x) || 0)) / 255, 2.2) * 1e4) / 1e4) as [number, number, number];
      };
      const linCol = toLin(c.v('color'));
      const sFx = String(c.v('splatFx') ?? 'none');
      const mDef = String(c.v('modelDeform') ?? 'none');
      const mLook = String(c.v('modelLook') ?? 'source');
      const mFinish = String(c.v('modelFinish') ?? 'own');
      return {
        kind,
        source: String(c.v('source')).trim().slice(0, 512),
        ...(kind === 'text' ? {
          text: String(c.v('text')).slice(0, 200),
          font: String(c.v('font')),
          weight: Number(c.v('weight')),
          ...(String(c.v('material') || 'chrome') !== 'chrome' ? { material: String(c.v('material')) } : {}),
          ...(String(c.v('bevelMaterial') || '') ? { bevelMaterial: String(c.v('bevelMaterial')) } : {}),
          ...(String(c.v('sideMaterial') || '') ? { sideMaterial: String(c.v('sideMaterial')) } : {}),
          ...(linCol ? { color: linCol } : {}),
          ...(Number(c.v('glow') ?? 1) !== 1 ? { glow: Number(c.v('glow')) } : {}),
          ...(Number(c.v('bevel') ?? 0.2) !== 0.2 ? { bevel: Number(c.v('bevel')) } : {}),
          ...(Number(c.v('music') ?? 0.35) !== 0.35 ? { music: Number(c.v('music')) } : {}),
        } : {}),
        ...(kind === 'model' ? {
          ...(mDef && mDef !== 'none' ? {
            modelDeform: mDef,
            modelDeformIntensity: Number(c.v('modelDeformIntensity') ?? 0.5),
            modelDeformSpeed: Number(c.v('modelDeformSpeed') ?? 1.0),
            modelDeformScale: Number(c.v('modelDeformScale') ?? 2.0),
            modelDeformSpread: Number(c.v('modelDeformSpread') ?? 1.0),
            modelDeformAxis: String(c.v('modelDeformAxis') || 'all'),
          } : {}),
          ...(mLook && mLook !== 'source' ? { modelLook: mLook } : {}),
          ...(mFinish && mFinish !== 'own' ? { modelFinish: mFinish } : {}),
          ...(toLin(c.v('modelColor')) ? { modelColor: toLin(c.v('modelColor')) } : {}),
          ...(toLin(c.v('modelRimColor')) ? { modelRimColor: toLin(c.v('modelRimColor')) } : {}),
          ...(toLin(c.v('modelAuxColor')) ? { modelAuxColor: toLin(c.v('modelAuxColor')) } : {}),
          ...(Number(c.v('modelRoughness') ?? 0.45) !== 0.45 ? { modelRoughness: Number(c.v('modelRoughness')) } : {}),
          ...(Number(c.v('modelMetallic') ?? 0) !== 0 ? { modelMetallic: Number(c.v('modelMetallic')) } : {}),
          ...(Number(c.v('modelGlow') ?? 0) > 0 ? { modelGlow: Number(c.v('modelGlow')) } : {}),
          ...(Number(c.v('modelParamA') ?? 1.5) !== 1.5 ? { modelParamA: Number(c.v('modelParamA')) } : {}),
          ...(Number(c.v('modelParamB') ?? 1.0) !== 1.0 ? { modelParamB: Number(c.v('modelParamB')) } : {}),
          ...(Number(c.v('modelGlitch') ?? 0) > 0 ? { modelGlitch: Number(c.v('modelGlitch')) } : {}),
          ...(Number(c.v('pitch') ?? 0) !== 0 ? { pitch: Number(c.v('pitch')) } : {}),
          ...(Number(c.v('roll') ?? 0) !== 0 ? { roll: Number(c.v('roll')) } : {}),
        } : {}),
        ...(kind === 'splat' ? {
          ...(sFx && sFx !== 'none' ? {
            splatFx: sFx,
            splatFxDrive: String(c.v('splatFxDrive') || 'lfo'),
            splatFxAmount: Number(c.v('splatFxAmount') ?? 0.65),
            splatFxRate: Number(c.v('splatFxRate') ?? 0.45),
            splatFxShape: Number(c.v('splatFxShape') ?? 0),
          } : {}),
          ...(String(c.v('splatStyle') || 'splats') !== 'splats' ? { splatStyle: String(c.v('splatStyle')) } : {}),
          ...(Number(c.v('splatPointScale') ?? 1) !== 1 ? { splatPointScale: Number(c.v('splatPointScale')) } : {}),
          ...(Number(c.v('splatFlow') ?? 0) > 0 ? { splatFlow: Number(c.v('splatFlow')) } : {}),
          ...(Number(c.v('splatCurl') ?? 0.004) !== 0.004 ? { splatCurl: Number(c.v('splatCurl')) } : {}),
          ...(Number(c.v('splatCurlScale') ?? 2.5) !== 2.5 ? { splatCurlScale: Number(c.v('splatCurlScale')) } : {}),
          ...(Number(c.v('splatShardSize') ?? 0.07) !== 0.07 ? { splatShardSize: Number(c.v('splatShardSize')) } : {}),
          ...(Number(c.v('splatShardSpin') ?? 2.4) !== 2.4 ? { splatShardSpin: Number(c.v('splatShardSpin')) } : {}),
          ...(Number(c.v('splatRelight') ?? 1) !== 1 ? { splatRelight: Number(c.v('splatRelight')) } : {}),
          ...(Number(c.v('splatRoughness') ?? 0.45) !== 0.45 ? { splatRoughness: Number(c.v('splatRoughness')) } : {}),
          ...(Number(c.v('splatSpecular') ?? 0.5) !== 0.5 ? { splatSpecular: Number(c.v('splatSpecular')) } : {}),
          ...(Number(c.v('splatBakedGain') ?? 1) !== 1 ? { splatBakedGain: Number(c.v('splatBakedGain')) } : {}),
          ...(Number(c.v('splatSubsurface') ?? 0.25) !== 0.25 ? { splatSubsurface: Number(c.v('splatSubsurface')) } : {}),
          ...(Number(c.v('splatCoreAlpha') ?? 0.5) !== 0.5 ? { splatCoreAlpha: Number(c.v('splatCoreAlpha')) } : {}),
        } : {}),
        position: [c.m('x'), c.m('y'), c.m('z')] as [number | string, number | string, number | string],
        scale: c.m('scale'), turn: c.m('turn'), spin: c.m('spin'), depth: Number(c.v('depth')),
      };
    },
    shape: () => ({ kind: 'blocks', maxStrips: SHAPE_POINTS, steps: 1, lanes: 1 }),
    helpers: (c) => {
      const pts = silhouette(c, SHAPE_POINTS);
      return `const media_pts_${c.id} = array<vec2f, ${pts.length}>(${pts.map(([x, y]) => `vec2f(${x.toFixed(3)}, ${y.toFixed(3)})`).join(',')});\n`;
    },
    block: (c) => `let mp = media_pts_${c.id}[index % ${SHAPE_POINTS}u];
    b.center = vec3f(${c.n('x')}, ${c.n('y')}, ${c.n('z')}) + rotY(vec3f(mp.x, mp.y, 0.0) * ${c.n('scale')}, ${c.n('turn')} + loopSpin(${c.n('spin')}));
    b.size = vec3f(0.026, 0.026, ${c.n('depth')}) * ${c.n('scale')};
    b.rotation = vec3f(0.0, ${c.n('turn')} + loopSpin(${c.n('spin')}), 0.0);`,
    fieldPart: (c) => ({ start: { shape: String(c.v('kind')) === 'text' ? 'text' : 'ball', size: Number(c.v('scale')), center: [Number(c.v('x')), Number(c.v('y')), Number(c.v('z'))], jitter: 0.02, text: String(c.v('kind')) === 'text' ? String(c.v('text')).slice(0, 40) : String(c.v('source')).slice(0, 40) } }),
  },
];
