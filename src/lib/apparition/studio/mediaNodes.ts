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
export const MEDIA_FONTS: Array<[string, string]> = [['Inter', 'Inter'], ['Helvetica Neue', 'Helvetica Neue'], ['Georgia', 'Georgia'], ['Futura', 'Futura'], ['Menlo', 'Menlo'], ['Didot', 'Didot']];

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
    ],
    media: (c) => ({
      kind: String(c.v('kind')) as MediaKind,
      source: String(c.v('source')).trim().slice(0, 512),
      ...(String(c.v('kind')) === 'text' ? { text: String(c.v('text')).slice(0, 200), font: String(c.v('font')), weight: Number(c.v('weight')) } : {}),
      position: [c.m('x'), c.m('y'), c.m('z')] as [number | string, number | string, number | string],
      scale: c.m('scale'), turn: c.m('turn'), spin: c.m('spin'), depth: Number(c.v('depth')),
    }),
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
