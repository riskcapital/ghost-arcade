/**
 * The Export for iPad fixture project, built in code and kept as `fixture-project.json` (a .gha
 * as the desktop saves it: `exportProject()` with `project.showTimeline` and
 * `project.showControl`). It covers every mapping and show rule the exporter has:
 *
 * - geometry: a corner pin, a 12 × 12 Bezier mesh, a mesh resting on a shape, a custom shape in
 *   each fit (warp, fill, mask), a vector mask and a painted mask;
 * - groups: one unified, one individual; a screen layer (a VJ deck feed); a colour layer;
 * - content: library and own shaders, videos, images, a camera, a network feed, a layer type the
 *   iPad can't draw (pre-rendered), an effect the iPad has and one it doesn't, a Look from the
 *   gallery and a custom edge-effect stack;
 * - two Screens; two presets (one with a detached layer, keyframes and a sequencer);
 * - a Show (presets with dissolve, dip-to-black and additive junctions, music, sections, tempo)
 *   and a Timeline (blocks with fades, a crossfade, hold and stop ends, 26 blends, an added
 *   layer, lanes, a line, the Looks row, sections, an LED row), and a cue list with markers.
 *
 * Every id is fixed, so the file and the expected show.json are stable.
 */
import { BLEND_MODE_ORDER, createDefaultCorners, createLayer, createMeshGrid, type Composition, type EdgeEffectsConfig, type Layer, type MapSurface, type MediaSource, type ShowLayerClip, type ShowLayerTrack, type WarpCorners } from '../../types';
import { layerSurfaceGeometry } from '../../stores/mapSurfaces';
import { edgeLook } from '../../looks/edgeLookCatalog';
import { buildLookEffects } from '../../looks/edgeLooks';

const SHADER = (name: string) => `/*{"DESCRIPTION":"${name}","INPUTS":[{"NAME":"speed","TYPE":"float","DEFAULT":1,"MIN":0,"MAX":4}]}*/
void main(){vec2 uv=isf_FragNormCoord;gl_FragColor=vec4(uv,0.5+0.5*sin(TIME*speed),1.0);}
`;

/** Corners of a box on the canvas, given top-left and size with y DOWN (converted to y up). */
function box(x: number, yTop: number, w: number, h: number): WarpCorners {
  const top = 1 - yTop, bottom = 1 - yTop - h;
  return { topLeft: { x, y: top }, topRight: { x: x + w, y: top }, bottomLeft: { x, y: bottom }, bottomRight: { x: x + w, y: bottom } };
}

const asset = (file: string) => ({ kind: 'local-file' as const, originalPath: `C:/Shows/Fixture/${file}`, projectPath: `media/${file}`, name: file });

function mediaLayer(id: string, name: string, source: MediaSource | null, corners: WarpCorners, extra: Partial<Layer> = {}): Layer {
  return { ...createLayer(id, name, 'media'), source, corners, surfaceId: id, ...extra };
}

const video = (id: string, name: string, file: string, duration: number, extra: Partial<MediaSource> = {}): MediaSource =>
  ({ id, type: 'video', name, src: '', durationSeconds: duration, videoWidth: 1920, videoHeight: 1080, _assetRef: asset(file), ...extra });
const image = (id: string, name: string, file: string): MediaSource => ({ id, type: 'image', name, src: '', _assetRef: asset(file) });
const shader = (id: string, name: string, src: string, values: Record<string, number> = {}): MediaSource =>
  ({ id, type: 'shader', name, src, shaderCode: SHADER(name), shaderInputs: [{ NAME: 'speed', TYPE: 'float', DEFAULT: 1, MIN: 0, MAX: 4 }], shaderValues: { speed: 1, ...values } });

/** A Look from the gallery, with fixed effect ids. */
function galleryLook(lookId: string, layerId: string): EdgeEffectsConfig {
  const def = edgeLook(lookId)!;
  const effects = buildLookEffects(def, def.palette).map((e, i) => ({ ...e, id: `look-${layerId}-${i}` }));
  return { enabled: true, effects, look: { id: def.id, paletteId: def.palette } };
}

/** A hand-made edge-effect stack (no Look). */
function customStack(layerId: string): EdgeEffectsConfig {
  const [first] = buildLookEffects(edgeLook('comet-chase')!, edgeLook('comet-chase')!.palette);
  return { enabled: true, effects: [{ ...first, id: `edge-${layerId}-0`, opacity: 0.8 }] };
}

function editorLayers(): Layer[] {
  const mesh12 = createMeshGrid(12, 12);
  mesh12.bezier = true;
  mesh12.points = mesh12.points.map((row, r) => row.map((p, c) => ({ x: p.x + Math.sin((r / 11) * Math.PI) * 0.03, y: p.y + Math.sin((c / 11) * Math.PI) * 0.02 })));
  mesh12.tangents = mesh12.points.map((row) => row.map(() => ({ right: { x: 0.03, y: 0.005 }, down: { x: 0.004, y: -0.03 } })));
  const rest = createMeshGrid(4, 4);
  rest.rest = rest.points.map((row) => row.map((p) => ({ x: 0.1 + p.x * 0.8, y: 0.1 + p.y * 0.8 })));
  rest.points = rest.rest.map((row) => row.map((p) => ({ x: p.x, y: p.y + 0.02 })));
  rest.fit = 'shape';
  const outline = [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.15, cpIn: { x: 0.7, y: 0.05 } }, { x: 0.8, y: 0.9 }, { x: 0.2, y: 0.85, cpOut: { x: 0.1, y: 0.95 } }];
  const customShape = (fit: 'warp' | 'fill' | 'mask') => ({ type: 'custom' as const, enabled: true, params: { customPoints: outline, customClosed: true, customShapeFit: fit } });
  const logo = mediaLayer('logo', 'Logo', image('lib-logo', 'logo.png', 'logo.png'), box(0.4, 0.05, 0.2, 0.15), {
    blendMode: 'screen',
    effects: [
      { id: 'fx-bloom', type: 'bloom', enabled: true, params: { amount: 0.6, threshold: 0.4 } },
      { id: 'fx-unknown', type: 'datamoshLite', enabled: true, params: { amount: 1 } },
    ],
    edgeEffects: galleryLook('comet-chase', 'logo'),
  });
  return [
    logo,
    mediaLayer('wall-mesh', 'Back wall', video('lib-wall', 'wall.mov', 'wall.mov', 12), box(0.05, 0.25, 0.4, 0.5), { warpMode: 'mesh', meshGrid: mesh12, edgeEffects: customStack('wall-mesh') }),
    mediaLayer('rest-mesh', 'Arch', shader('lib-orbital', 'Orbital Wireframe', 'ISF/01_OrbitalWireframe.fs', { speed: 1.5 }), box(0.55, 0.25, 0.4, 0.5), { warpMode: 'mesh', meshGrid: rest, layerShape: customShape('mask') }),
    mediaLayer('shape-warp', 'Shape warp', image('lib-tex', 'texture.jpg', 'texture.jpg'), box(0.05, 0.78, 0.12, 0.2), { layerShape: customShape('warp') }),
    mediaLayer('shape-fill', 'Shape fill', image('lib-tex', 'texture.jpg', 'texture.jpg'), box(0.2, 0.78, 0.12, 0.2), { layerShape: customShape('fill'), contentFit: 'fill' }),
    mediaLayer('shape-mask', 'Shape mask', shader('own-waves', 'House waves', 'user-shaders/house-waves.fs'), box(0.35, 0.78, 0.12, 0.2), { layerShape: customShape('mask'), contentFit: 'crop', flipH: true }),
    mediaLayer('masked', 'Masked floor', video('lib-floor', 'floor.mp4', 'floor.mp4', 8, { trimStart: 0.1, trimEnd: 0.9, playbackRate: 1.5 }), box(0.5, 0.78, 0.45, 0.2), {
      mask: { enabled: true, inverted: false, feather: 0.05, shapes: [
        { closed: true, points: [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.1 }, { x: 0.5, y: 0.9 }, { x: 0.1, y: 0.9 }] },
        { closed: true, points: [{ x: 0.6, y: 0.2 }, { x: 0.9, y: 0.2 }, { x: 0.75, y: 0.8, cpIn: { x: 0.9, y: 0.6 } }] },
      ] },
      paintMask: { enabled: true, inverted: false, strokes: [{ id: 'stroke-1', mode: 'erase', rx: 0.05, ry: 0.08, softness: 0.5, opacity: 1, points: 'AAAAAP//AAD//w==' }] },
      cropRegion: { x: 0.25, y: 0, width: 0.5, height: 1 },
    }),
    { ...createLayer('group-u', 'Columns', 'group'), surfaceId: 'group-u', groupConfig: { shaderMode: 'unified', overrideStyles: false, shaderSource: shader('lib-orbital', 'Orbital Wireframe', 'ISF/01_OrbitalWireframe.fs') }, opacity: 0.9 },
    mediaLayer('u1', 'Column 1', null, box(0.05, 0.05, 0.1, 0.18), { parentGroupId: 'group-u' }),
    mediaLayer('u2', 'Column 2', null, box(0.17, 0.05, 0.1, 0.18), { parentGroupId: 'group-u' }),
    { ...createLayer('group-i', 'Panels', 'group'), surfaceId: 'group-i', groupConfig: { shaderMode: 'individual', overrideStyles: true, shaderSource: shader('own-waves', 'House waves', 'user-shaders/house-waves.fs') }, contentFit: 'fill', blendMode: 'add' },
    mediaLayer('i1', 'Panel 1', null, box(0.7, 0.05, 0.1, 0.15), { parentGroupId: 'group-i' }),
    mediaLayer('i2', 'Panel 2', null, box(0.82, 0.05, 0.1, 0.15), { parentGroupId: 'group-i' }),
    { ...createLayer('booth', 'Booth', 'screen'), vjLayerIndex: 1, surfaceId: 'booth', corners: box(0.3, 0.05, 0.08, 0.1) },
    { ...createLayer('blend-strip', 'Blend strip', 'color'), surfaceId: 'blend-strip', corners: box(0.05, 0.22, 0.9, 0.02), colorContent: { hue: 200, saturation: 80, lightness: 50, alpha: 1 } },
    { ...createLayer('particles', 'Particles', 'lines'), surfaceId: 'particles', corners: box(0.25, 0.55, 0.15, 0.15) },
    mediaLayer('cam', 'Stage cam', { id: 'cam-src', type: 'video', name: 'FaceTime HD', src: 'webcam://default', liveSourceType: 'webcam' }, box(0.78, 0.6, 0.15, 0.15)),
    mediaLayer('ndi', 'Cam 2 (NDI)', { id: 'ndi-src', type: 'video', name: 'Cam 2 (NDI)', src: 'ndi://cam2', liveSourceType: 'ndi' }, box(0.78, 0.4, 0.15, 0.15)),
  ];
}

function presets(editor: Layer[]): Composition[] {
  const copy = (layers: Layer[]) => JSON.parse(JSON.stringify(layers)) as Layer[];
  const intro = copy(editor).map((l) => (l.id === 'logo' ? { ...l, opacity: 0.8 } : l.id === 'rest-mesh' ? { ...l, source: { ...l.source!, shaderValues: { speed: 0.5 } } } : l));
  const dropBase = copy(editor).filter((l) => l.id !== 'particles' && l.id !== 'ndi');
  // Drop: the logo goes to the bottom, the back wall keeps its own warp in this preset only.
  const drop = [...dropBase.filter((l) => l.id !== 'logo'), dropBase.find((l) => l.id === 'logo')!].map((l) =>
    l.id === 'wall-mesh' ? { ...l, surfaceDetached: true, warpMode: 'corners' as const, meshGrid: null, corners: box(0.02, 0.2, 0.46, 0.6), source: video('lib-clip2', 'drop.mp4', 'drop.mp4', 6) } : l);
  return [
    {
      id: 'p-intro', name: 'Intro', createdAt: 1, layers: intro, thumbnail: 'data:image/jpeg;base64,/9j/AA==',
      keyframes: { wasPlaying: true, settings: { duration: 8, isLooping: true }, snapshot: [{ layerId: 'logo', tracks: [{ key: 'layer:opacity', label: 'Opacity', type: 'number', keyframes: [{ time: 0, value: 0.2, easing: 'linear' }, { time: 4, value: 1, easing: 'ease-in-out' }, { time: 8, value: 0.2, easing: 'linear' }], boolKeyframes: [] }] }] },
    },
    {
      id: 'p-drop', name: 'Drop', createdAt: 2, layers: drop,
      sequencer: { wasPlaying: true, snapshot: { isOpen: false, pattern: { stepCount: 4, steps: [{ activeLayers: { u1: true, u2: false } }, { activeLayers: { u1: false, u2: true } }, { activeLayers: { u1: true, u2: true } }, { activeLayers: { u1: false, u2: false } }] }, config: { timingMode: 'beat', bpm: 120, subdivision: 1, fixedStepDuration: 0.5, crossfadeEnabled: true, crossfadeDuration: 0.1, loop: true, presetMode: 'custom', randomDensity: 0.5 } } },
    },
  ] as unknown as Composition[];
}

function clip(id: string, start: number, duration: number, media: ShowLayerClip['media'], extra: Partial<ShowLayerClip> = {}): ShowLayerClip {
  return { id, startTime: start, duration, media, inPoint: 0, endBehaviour: 'loop', fadeIn: 0, fadeOut: 0, ...extra };
}

const clipVideo = (libraryId: string, name: string, file: string, duration: number): ShowLayerClip['media'] => ({ kind: 'video', name, libraryId, src: '', _assetRef: asset(file), sourceDuration: duration, videoWidth: 1920, videoHeight: 1080 });

function row(id: string, layer: Layer, clips: ShowLayerClip[], extra: Partial<ShowLayerTrack> = {}): ShowLayerTrack {
  return { id, layerId: layer.id, layerName: layer.name, template: JSON.parse(JSON.stringify(layer)), clips, lanes: [], gap: 'hide', muted: false, locked: false, collapsed: false, ...extra };
}

function timelineDoc(editor: Layer[]) {
  const L = (id: string) => editor.find((l) => l.id === id)!;
  const blends = BLEND_MODE_ORDER.map((mode, i) => clip(`blend-${i}`, i, 1, { kind: 'layer', name: 'Colour', src: '' }, { blendMode: mode, opacity: 0.8 }));
  return {
    version: 9, isOpen: false, loop: false, endAction: 'blackout', zoom: 12, snapEnabled: true,
    audioTracks: [], presetClips: [],
    layerTracks: [
      row('row-wall', L('wall-mesh'), [
        clip('wall-a', 0, 8, clipVideo('lib-wall', 'wall.mov', 'wall.mov', 5), { fadeIn: 1 }),
        clip('wall-b', 8, 8, clipVideo('lib-clip2', 'drop.mp4', 'drop.mp4', 6), { endBehaviour: 'hold', transitionIn: 'dissolve', transitionDuration: 2, inPoint: 1 }),
        clip('wall-c', 16, 4, clipVideo('lib-wall', 'wall.mov', 'wall.mov', 5), { endBehaviour: 'stop', rate: 2, fadeOut: 1 }),
      ]),
      row('row-blend', L('blend-strip'), blends, { gap: 'layer' }),
      row('row-logo-add', L('logo'), [clip('logo-add', 2, 10, { kind: 'image', name: 'sticker.jpg', libraryId: 'lib-sticker', src: '', _assetRef: asset('sticker.jpg') }, { fadeIn: 1, fadeOut: 1, blendMode: 'add' })], { subRow: true, layerName: 'Sticker' }),
      row('row-arch', L('rest-mesh'), [clip('arch-a', 0, 30, { kind: 'shader', name: 'House waves', src: 'user-shaders/house-waves.fs', shaderCode: SHADER('House waves'), shaderValues: { speed: 1 } })], {
        lanes: [
          { key: 'shader:speed', label: 'Speed', type: 'number', keyframes: [{ time: 0, value: 1, easing: 'linear' }, { time: 30, value: 3, easing: 'linear' }], boolKeyframes: [] },
          { key: 'layer:opacity', label: 'Opacity', type: 'number', keyframes: [{ time: 10, value: 1, easing: 'linear' }, { time: 20, value: 0.4, easing: 'ease-in' }], boolKeyframes: [] },
        ],
      }),
      row('row-masked', L('masked'), [], { gap: 'layer', lanes: [{ key: 'layer:opacity', label: 'Opacity', type: 'number', keyframes: [{ time: 0, value: 1, easing: 'linear' }, { time: 6, value: 0, easing: 'linear' }, { time: 12, value: 1, easing: 'linear' }], boolKeyframes: [] }] }),
    ],
    lookClips: [
      { id: 'look-a', startTime: 5, duration: 10, lookId: 'beat-step', paletteId: 'neon', scope: 'all', fadeIn: 1, fadeOut: 1 },
      { id: 'look-b', startTime: 12, duration: 8, lookId: 'clock-wipe', paletteId: 'neon', scope: 'pieces', layerIds: ['logo'], fadeIn: 0, fadeOut: 2 },
    ],
    lines: [{ id: 'line-u1', target: { scope: 'layer', id: 'shape-warp' }, key: 'layer:opacity', kind: 'number', min: 0, max: 1, points: [{ t: 0, v: 1 }, { t: 10, v: 0.2, c: 'smooth' }, { t: 20, v: 1 }] }],
    lineBindings: [],
    ledClips: [{ id: 'led-1', startTime: 0, duration: 4 }],
    stageClips: [],
    whereOrders: [],
    sections: [
      { id: 'tl-verse', name: 'Verse', color: '#5b8def', start: 0, end: 15, action: 'through' },
      { id: 'tl-chorus', name: 'Chorus', color: '#eb5757', start: 15, end: 30, action: 'vamp', exit: 'bar' },
    ],
    tempo: { offset: 0, source: 'manual', segments: [{ bar: 1, bpm: 120, beatsPerBar: 4, beatUnit: 4 }] },
  };
}

export function fixtureProject(): Record<string, unknown> {
  const editor = editorLayers();
  const comps = presets(editor);
  const mapSurfaces: MapSurface[] = editor.filter((l) => l.type !== 'group').map((l) => ({ id: l.id, name: l.name, geometry: layerSurfaceGeometry(l) }));
  const showDoc = {
    version: 9, isOpen: true, loop: false, endAction: 'hold', zoom: 12, snapEnabled: true,
    audioTracks: [{ id: 'music', name: 'set.wav', url: '', assetRef: asset('set.wav'), startTime: 0, duration: 60, offset: 0, sourceDuration: 60, volume: 1, muted: false, lane: 0 }],
    presetClips: [
      { id: 'pc-1', compositionId: 'p-intro', startTime: 0, duration: 20, label: 'Intro' },
      { id: 'pc-2', compositionId: 'p-drop', startTime: 20, duration: 20, transitionIn: 'dissolve', transitionDuration: 2, label: 'Drop' },
      { id: 'pc-3', compositionId: 'p-intro', startTime: 40, duration: 10, transitionIn: 'dipToBlack', transitionDuration: 2, label: 'Intro' },
      { id: 'pc-4', compositionId: 'p-drop', startTime: 50, duration: 10, transitionIn: 'additive', transitionDuration: 1, label: 'Drop' },
    ],
    layerTracks: [], lookClips: [], lines: [], ledClips: [], stageClips: [], whereOrders: [],
    sections: [
      { id: 's-intro', name: 'Intro', color: '#5b8def', start: 0, end: 10, action: 'through' },
      { id: 's-build', name: 'Build', color: '#f2994a', start: 10, end: 20, action: 'hold' },
      { id: 's-drop', name: 'Drop', color: '#eb5757', start: 20, end: 40, action: 'vamp', exit: 'end' },
      { id: 's-break', name: 'Breakdown', color: '#bb6bd9', start: 40, end: 50, action: 'jump', jumpTo: 's-drop', passes: 2 },
      { id: 's-outro', name: 'Outro', color: '#27ae60', start: 50, end: 60, action: 'through' },
    ],
    tempo: { offset: 0, source: 'manual', segments: [{ bar: 1, bpm: 124, beatsPerBar: 4, beatUnit: 4 }] },
    activeDoc: 'show',
    timeline: timelineDoc(editor),
  };
  const cues = {
    version: 1,
    cues: [
      { id: 'cue-1', number: '1', name: 'Intro', actions: [{ id: 'a1', kind: 'preset', compositionId: 'p-intro' }], follow: { mode: 'go', wait: 0, unit: 'seconds', target: 'next', jumpTo: null }, timecode: null },
      { id: 'cue-2', number: '2', name: 'Drop', actions: [{ id: 'a2', kind: 'preset', compositionId: 'p-drop' }, { id: 'a3', kind: 'blackout', on: false }], follow: { mode: 'auto', wait: 4, unit: 'beats', target: 'next', jumpTo: null }, timecode: null },
      { id: 'cue-3', number: '3', name: 'Logo half', actions: [{ id: 'a4', kind: 'timeline', op: 'seek', seconds: 10 }, { id: 'a5', kind: 'layerOpacity', layerId: 'logo', value: 0.5, fade: 2 }], follow: { mode: 'go', wait: 0, unit: 'seconds', target: 'jump', jumpTo: 'cue-1' }, timecode: null },
      { id: 'cue-4', number: '4', name: 'VJ clip', actions: [{ id: 'a6', kind: 'vjClip', deck: 'A', layer: 0, column: 2 }, { id: 'a7', kind: 'projector', projectorId: '*', command: 'shutter-close', input: '' }], follow: { mode: 'go', wait: 0, unit: 'seconds', target: 'end', jumpTo: null }, timecode: null },
    ],
    markers: [
      { id: 'mk-1', time: 0, cueId: 'cue-1', label: '' },
      { id: 'mk-2', time: 20, cueId: 'cue-2', label: '' },
      { id: 'mk-3', time: 5, cueId: 'cue-3', label: '', doc: 'timeline' },
    ],
  };
  return {
    version: '1.9.6',
    exportedAt: '2026-12-11T00:00:00.000Z',
    project: {
      id: 'fixture-project', name: 'Harbour Hall', width: 3840, height: 1080, selectedLayerId: null,
      layers: editor,
      vjMode: { enabled: false, activeCompositionId: null, masterOpacity: 1, compositions: comps, decks: [], timeline: { clips: [], loop: false, totalDuration: 0, isPlaying: false, currentTime: 0 } },
      mapSurfaces,
      outputSlices: [
        { id: 'slice-left', name: 'Left projector', enabled: true, cropX: 0, cropY: 0, cropW: 0.5, cropH: 1, spoutName: '', edgeBlendLeft: 0, edgeBlendRight: 0.1, edgeBlendTop: 0, edgeBlendBottom: 0, edgeBlendGamma: 2.2, brightness: 1, gamma: 1, contrast: 1 },
        { id: 'slice-right', name: 'Right projector', enabled: true, cropX: 0.5, cropY: 0, cropW: 0.5, cropH: 1, spoutName: '', edgeBlendLeft: 0.1, edgeBlendRight: 0, edgeBlendTop: 0, edgeBlendBottom: 0, edgeBlendGamma: 2.2, brightness: 0.9, gamma: 1.1, contrast: 1 },
      ],
      outputMasterCanvasWidth: 3840,
      outputMasterCanvasHeight: 1080,
      outputMasterWarp: { enabled: false, mode: 'corners', corners: createDefaultCorners() },
      showTimeline: showDoc,
      showControl: { version: 1, cues, timecode: { version: 1 }, schedule: {}, projectors: { version: 1, projectors: [], pollSeconds: 30 } },
    },
    mediaLibrary: [
      { id: 'lib-wall', name: 'wall.mov', src: '', type: 'video', durationSeconds: 12, videoWidth: 3840, videoHeight: 2160, _assetRef: asset('wall.mov') },
      { id: 'lib-clip2', name: 'drop.mp4', src: '', type: 'video', durationSeconds: 6, videoWidth: 1920, videoHeight: 1080, _assetRef: asset('drop.mp4') },
      { id: 'lib-floor', name: 'floor.mp4', src: '', type: 'video', durationSeconds: 8, videoWidth: 1920, videoHeight: 1080, _assetRef: asset('floor.mp4') },
      { id: 'lib-logo', name: 'logo.png', src: '', type: 'image', thumbnail: 'data:image/jpeg;base64,/9j/AA==', _assetRef: asset('logo.png') },
      { id: 'lib-tex', name: 'texture.jpg', src: '', type: 'image', _assetRef: asset('texture.jpg') },
      { id: 'lib-sticker', name: 'sticker.jpg', src: '', type: 'image', _assetRef: asset('sticker.jpg') },
      { id: 'lib-orbital', name: 'Orbital Wireframe', src: 'ISF/01_OrbitalWireframe.fs', type: 'shader' },
    ],
  };
}
