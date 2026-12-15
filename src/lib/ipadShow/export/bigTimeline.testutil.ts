/**
 * A large Timeline for the bake's speed test: `rows` pieces in a grid, each with a row of blocks
 * (videos, shaders, images, the piece's own content) with fades, crossfades, gaps, holds and
 * stops, an opacity lane on every fifth row and a Looks row, `seconds` long.
 */
import { createLayer, type Layer, type ShowLayerClip, type ShowLayerTrack } from '../../types';
import type { ExportedProject } from './types';

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SHADER = '/*{"INPUTS":[{"NAME":"speed","TYPE":"float","DEFAULT":1}]}*/\nvoid main(){gl_FragColor=vec4(isf_FragNormCoord,0.5,1.0);}\n';

export function bigTimelineProject(rows: number, seconds: number, seed = 7): ExportedProject {
  const random = rng(seed);
  const cols = Math.ceil(Math.sqrt(rows));
  const layers: Layer[] = [];
  for (let i = 0; i < rows; i++) {
    const x = (i % cols) / cols, y = Math.floor(i / cols) / cols, s = 1 / cols;
    layers.push({
      ...createLayer(`piece-${i}`, `Piece ${i + 1}`, 'media'), surfaceId: `piece-${i}`,
      source: { id: `img-${i % 3}`, type: 'image', name: `still-${i % 3}.jpg`, src: `C:/media/still-${i % 3}.jpg` },
      corners: { topLeft: { x, y: 1 - y }, topRight: { x: x + s, y: 1 - y }, bottomLeft: { x, y: 1 - y - s }, bottomRight: { x: x + s, y: 1 - y - s } },
    });
  }
  const media = (k: number): ShowLayerClip['media'] => {
    switch (k % 4) {
      case 0: return { kind: 'video', name: `clip-${k % 5}.mp4`, libraryId: `vid-${k % 5}`, src: '', sourceDuration: 4 + (k % 5) * 2 };
      case 1: return { kind: 'shader', name: `Shader ${k % 3}`, src: '', shaderCode: SHADER.replace('0.5', String((k % 3) / 4)), shaderValues: { speed: 1 } };
      case 2: return { kind: 'image', name: `still-${k % 3}.jpg`, libraryId: `img-${k % 3}`, src: '' };
      default: return { kind: 'layer', name: 'Own', src: '' };
    }
  };
  const tracks: ShowLayerTrack[] = layers.map((layer, i) => {
    const clips: ShowLayerClip[] = [];
    let t = random() * 3;
    let n = 0;
    while (t < seconds) {
      const duration = Math.min(seconds - t, 4 + random() * 10);
      if (duration < 0.5) break;
      const dissolve = clips.length > 0 && Math.abs(clips[clips.length - 1].startTime + clips[clips.length - 1].duration - t) < 1e-9 && random() < 0.4;
      const end: ShowLayerClip['endBehaviour'] = random() < 0.15 ? 'hold' : random() < 0.1 ? 'stop' : 'loop';
      clips.push({
        id: `c-${i}-${n}`, startTime: t, duration, media: media(i + n), inPoint: random() < 0.3 ? random() * 2 : 0, endBehaviour: end,
        fadeIn: random() < 0.3 ? random() * 1.5 : 0, fadeOut: random() < 0.3 ? random() * 1.5 : 0,
        ...(random() < 0.2 ? { rate: 0.5 + random() * 1.5 } : {}), ...(random() < 0.2 ? { opacity: 0.5 + random() * 0.5 } : {}),
        ...(dissolve ? { transitionIn: 'dissolve' as const, transitionDuration: 0.5 + random() * 2 } : {}),
      });
      n++;
      t += duration + (random() < 0.3 ? random() * 3 : 0);
    }
    const lanes = i % 5 === 0 ? [{ key: 'layer:opacity', label: 'Opacity', type: 'number' as const, keyframes: [0, 60, 120, 180, 240, 300].map((kt, j) => ({ time: kt, value: j % 2 ? 0.3 : 1, easing: 'linear' as const })), boolKeyframes: [] }] : [];
    return { id: `row-${i}`, layerId: layer.id, layerName: layer.name, template: JSON.parse(JSON.stringify(layer)), clips, lanes, gap: i % 3 === 0 ? 'layer' : 'hide', muted: false, locked: false, collapsed: false };
  });
  const library = [
    ...[0, 1, 2, 3, 4].map((k) => ({ id: `vid-${k}`, name: `clip-${k}.mp4`, src: `C:/media/clip-${k}.mp4`, type: 'video', durationSeconds: 4 + k * 2 })),
    ...[0, 1, 2].map((k) => ({ id: `img-${k}`, name: `still-${k}.jpg`, src: `C:/media/still-${k}.jpg`, type: 'image' })),
  ];
  return {
    version: '1.9.6',
    project: {
      id: 'big', name: 'Big Timeline', width: 1920, height: 1080, layers, mapSurfaces: [], outputSlices: [],
      showTimeline: {
        version: 9, presetClips: [], audioTracks: [], layerTracks: [], lookClips: [],
        timeline: {
          version: 9, presetClips: [], audioTracks: [], layerTracks: tracks, loop: false, endAction: 'hold',
          lookClips: [0, 60, 150, 240].map((s, k) => ({ id: `lk-${k}`, startTime: s, duration: 40, lookId: 'beat-step', paletteId: 'neon', scope: 'all' as const, fadeIn: 2, fadeOut: 2 })),
          lines: [], sections: [{ id: 'a', name: 'A', color: '#5b8def', start: 0, end: 150, action: 'through' }, { id: 'b', name: 'B', color: '#eb5757', start: 150, end: seconds, action: 'through' }],
        },
      },
    },
    mediaLibrary: library,
  };
}
