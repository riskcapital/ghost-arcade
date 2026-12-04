import { createLayer, type Layer } from '../types';

/**
 * Per-surface test card: while it is on, a surface shows a test card in
 * place of its content, in the real output, so its warp can be lined up
 * on the projector. Its corners are coloured (top left red, top right
 * green, bottom right yellow, bottom left blue) and an arrow points up, so
 * a flipped or turned surface shows at once.
 *
 * The card is a stand-in made for the frame only: the layer keeps its
 * content, and nothing about the card is saved.
 */

export const SURFACE_TEST_CARD_SHADER = `/*{"ISFVSN":"2","DESCRIPTION":"Surface test card","INPUTS":[]}*/
float lineAA(float d, float w) {
  return 1.0 - smoothstep(w * 0.5, w * 0.5 + 1.0, d);
}

void main() {
  vec2 res = RENDERSIZE;
  vec2 px = isf_FragNormCoord * res;
  float m = min(res.x, res.y);
  vec3 col = vec3(0.04);

  vec2 cell = res / 8.0;
  vec2 g = abs(mod(px + cell * 0.5, cell) - cell * 0.5);
  col = mix(col, vec3(0.42), max(lineAA(g.x, 1.5), lineAA(g.y, 1.5)));

  float len = length(res);
  float d1 = abs(px.x * res.y - px.y * res.x) / len;
  float d2 = abs(px.x * res.y - (res.y - px.y) * res.x) / len;
  col = mix(col, vec3(0.55), max(lineAA(d1, 1.5), lineAA(d2, 1.5)));

  vec2 mid = abs(px - res * 0.5);
  col = mix(col, vec3(0.85), max(lineAA(mid.x, 3.0), lineAA(mid.y, 3.0)));

  float r = length(px - res * 0.5);
  col = mix(col, vec3(1.0), lineAA(abs(r - m * 0.25), 3.0));

  vec2 e = min(px, res - px);
  float edge = min(e.x, e.y);
  col = mix(col, vec3(1.0), 1.0 - smoothstep(m * 0.012, m * 0.012 + 1.0, edge));

  float s = m * 0.14;
  bool left = px.x < s;
  bool right = px.x > res.x - s;
  bool top = px.y > res.y - s;
  bool bottom = px.y < s;
  if (left && top) col = vec3(1.0, 0.22, 0.22);
  if (right && top) col = vec3(0.2, 0.9, 0.35);
  if (right && bottom) col = vec3(1.0, 0.86, 0.2);
  if (left && bottom) col = vec3(0.25, 0.5, 1.0);

  float h = m * 0.12;
  vec2 a = px - vec2(res.x * 0.5, res.y - s - h * 0.4);
  if (a.y >= 0.0 && a.y <= h && abs(a.x) <= h * 0.45 * (1.0 - a.y / h)) col = vec3(1.0);

  gl_FragColor = vec4(col, 1.0);
}
`;

/** Fields that place and shape a surface; everything else is content. */
const GEOMETRY_FIELDS = [
  'visible', 'warpMode', 'corners', 'cornerPerspective', 'meshGrid', 'layerShape', 'mask', 'paintMask',
  'position', 'scale', 'rotation', 'flipH', 'flipV', 'parentGroupId', 'vjLayerIndex', 'vjGroupId',
  'surfaceId', 'bank', 'domePlacement',
] as const satisfies readonly (keyof Layer)[];

/** The stand-in layer: the surface's geometry with the card as content. */
export function surfaceTestCardLayer(layer: Layer): Layer {
  const card = createLayer(layer.id, layer.name, 'media');
  for (const key of GEOMETRY_FIELDS) {
    if (layer[key] !== undefined) (card as any)[key] = layer[key];
  }
  card.opacity = 1;
  card.blendMode = 'normal';
  card.source = {
    id: `test-card:${layer.id}`,
    type: 'shader',
    name: 'Test card',
    src: 'native-test-card://surface/v1',
    shaderCode: SURFACE_TEST_CARD_SHADER,
    shaderValues: {},
  } as Layer['source'];
  return card;
}

/** Swap in the card for every listed surface; the same array when none is. */
export function withSurfaceTestCards(layers: Layer[], ids: ReadonlySet<string>): Layer[] {
  if (ids.size === 0) return layers;
  let changed = false;
  const out = layers.map((layer) => {
    if (!ids.has(layer.id) || layer.type === 'group') return layer;
    changed = true;
    return surfaceTestCardLayer(layer);
  });
  return changed ? out : layers;
}
