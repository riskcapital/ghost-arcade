/**
 * A small desktop show in the package format, built in code: the tests' fixture and the sample a
 * person can open on the iPad before the desktop's Export for iPad exists on their computer
 * (scripts/make-sample-ghostshow.mjs writes it as a file).
 *
 * Four surfaces (a quad, a 3 × 3 mesh, a shape, a masked quad), three presets, a two-minute Show
 * program with sections (through, hold, vamp, jump), per-surface segments with fades, an opacity
 * envelope, cues, and a pre-flight report with one item in each category.
 */
import type { IpadReportItem, IpadShow, IpadShowManifest, IpadSurfaceState } from './ipadShowSchema';
import { sha256Of, writeStoredZip } from './storedZip';

const SHADER = (name: string) => `/*{"DESCRIPTION":"${name}","INPUTS":[{"NAME":"speed","TYPE":"float","DEFAULT":1,"MIN":0,"MAX":4}]}*/
void main(){vec2 uv=isf_FragNormCoord;float t=TIME*speed;gl_FragColor=vec4(0.5+0.5*sin(t+uv.x*6.0),0.5+0.5*sin(t*1.3+uv.y*5.0),0.6,1.0);}
`;

export function sampleShow(): IpadShow {
  const quad = (x: number, y: number, w: number, h: number) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }] as IpadShow['surfaces'][number]['corners'];
  const state = (surface: string, media: string | null, opacity = 1, blend = 'normal', z = 0) =>
    ({ surface, visible: true, z, content: media ? { media } : null, opacity, blend, fit: 'fill' as const });
  const surfaces: IpadShow['surfaces'] = [
    { id: 'left-wall', name: 'Left wall', kind: 'quad', corners: quad(0.04, 0.12, 0.28, 0.7) },
    { id: 'centre', name: 'Centre', kind: 'mesh', grid: { cols: 3, rows: 3 },
      points: [0.36, 0.5, 0.64].flatMap((y, r) => [0.36, 0.5, 0.64].map((x, c) => ({ x: x + (r === 1 && c === 1 ? 0.02 : 0), y: y - 0.12 + (c === 1 ? -0.02 : 0) }))) },
    { id: 'right-wall', name: 'Right wall', kind: 'shape', corners: quad(0.68, 0.12, 0.28, 0.7),
      outline: [{ x: 0.68, y: 0.12 }, { x: 0.96, y: 0.2 }, { x: 0.96, y: 0.82 }, { x: 0.68, y: 0.74 }] },
    { id: 'floor', name: 'Floor', kind: 'quad', corners: quad(0.2, 0.84, 0.6, 0.12),
      masks: [{ id: 'm1', name: 'Stage edge', kind: 'ellipse', op: 'subtract', invert: false, feather: 0.1, ellipse: { cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.4 } }] },
  ];
  const media: IpadShow['media'] = [
    { id: 'lumen', kind: 'shader', name: 'Lumenstrata', file: 'shaders/lumen.fs', libraryPath: 'ISF/Featured-lumenstrata.fs' },
    { id: 'prism', kind: 'shader', name: 'Prism', file: 'shaders/prism.fs', libraryPath: 'ISF/Featured-prism.fs' },
    { id: 'custom-waves', kind: 'shader', name: 'House waves', file: 'shaders/custom-waves.fs' },
    { id: 'coral', kind: 'color', name: 'Coral wash', rgba: [1, 0.47, 0.35, 1] },
  ];
  const presets: IpadShow['presets'] = [
    { id: 'p-intro', name: 'Intro', states: [state('left-wall', 'lumen'), state('centre', 'prism'), state('right-wall', 'lumen'), state('floor', 'coral', 0.4)] },
    { id: 'p-drop', name: 'Drop', states: [state('left-wall', 'prism'), state('centre', 'custom-waves', 1, 'screen'), state('right-wall', 'prism'), state('floor', 'coral', 0.8)],
      transition: { style: 'dissolve', duration: 1 } },
    { id: 'p-outro', name: 'Outro', states: [state('left-wall', 'coral', 0.3), state('centre', 'lumen'), state('right-wall', 'coral', 0.3), state('floor', null)] },
  ];
  const seg = (start: number, end: number, s: IpadSurfaceState, fade = 0) => ({ start, end, state: s, mediaIn: 0, rate: 1, endBehaviour: 'loop' as const, fadeIn: fade, fadeOut: fade });
  const tracks = surfaces.map((sf) => ({
    surface: sf.id,
    segments: presets.map((p, i) => seg([0, 40, 90][i], [40, 90, 120][i], p.states.find((x) => x.surface === sf.id)!, i ? 1 : 0)).filter((g) => g.state.content),
  }));
  return {
    format: 'ghost-arcade-show', version: 1, minor: 0, name: 'Harbour Hall · Sample',
    canvas: { width: 1920, height: 1080 },
    output: { rotation: 0 },
    media, surfaces,
    groups: [{ id: 'walls', name: 'Walls', surfaces: ['left-wall', 'right-wall'] }],
    presets,
    programs: [{
      id: 'show', label: 'Show', duration: 120, loop: false, endAction: 'hold',
      tempo: { offset: 0, segments: [{ bar: 1, bpm: 124, beatsPerBar: 4, beatUnit: 4 }] },
      audio: [],
      sections: [
        { id: 's-intro', name: 'Intro', color: '#5b8def', start: 0, end: 20, action: 'through' },
        { id: 's-build', name: 'Build', color: '#f2994a', start: 20, end: 40, action: 'hold' },
        { id: 's-drop', name: 'Drop', color: '#eb5757', start: 40, end: 70, action: 'vamp', exit: 'end' },
        { id: 's-break', name: 'Breakdown', color: '#bb6bd9', start: 70, end: 90, action: 'jump', jumpTo: 's-drop', passes: 2 },
        { id: 's-outro', name: 'Outro', color: '#27ae60', start: 90, end: 120, action: 'through' },
      ],
      tracks,
      envelopes: [{ target: 'surface/floor/opacity', points: [[40, 0.2], [55, 1], [70, 0.2]] }],
      presetsAt: [{ start: 0, end: 40, preset: 'p-intro' }, { start: 40, end: 90, preset: 'p-drop' }, { start: 90, end: 120, preset: 'p-outro' }],
      markers: [{ time: 0, cue: 'c1' }, { time: 40, cue: 'c2' }, { time: 90, cue: 'c3' }],
    }],
    cues: [
      { id: 'c1', number: '1', name: 'Intro', actions: [{ kind: 'preset', preset: 'p-intro' }], follow: { mode: 'go', wait: 0, unit: 'seconds', target: 'next', jumpTo: null } },
      { id: 'c2', number: '2', name: 'Drop', actions: [{ kind: 'preset', preset: 'p-drop' }], follow: { mode: 'go', wait: 0, unit: 'seconds', target: 'next', jumpTo: null } },
      { id: 'c3', number: '3', name: 'Outro', actions: [{ kind: 'preset', preset: 'p-outro' }], follow: { mode: 'go', wait: 0, unit: 'seconds', target: 'next', jumpTo: null } },
      { id: 'c4', number: '4', name: 'Lights out', actions: [{ kind: 'blackout', on: true }], follow: { mode: 'go', wait: 0, unit: 'seconds', target: 'end', jumpTo: null } },
    ],
  };
}

export function sampleReport(): IpadReportItem[] {
  return [
    { code: 'content.live-input', category: 'wont-show', subject: 'Cam 2 (NDI)', where: { surface: 'Floor' } },
    { code: 'blend.approximated', category: 'looks-different', subject: 'Centre', values: { from: 'Overlay', to: 'Screen' } },
    { code: 'show.left-out', category: 'not-on-ipad', subject: 'LED rows', values: { count: 3 } },
    { code: 'media.missing', category: 'missing', subject: 'clip.mov' },
  ];
}

/** The sample as a `.ghostshow` file's bytes. */
export async function samplePackage(): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const show = sampleShow();
  const files: { name: string; data: Uint8Array; type: string }[] = [
    { name: 'show.json', data: enc.encode(JSON.stringify(show)), type: 'application/json' },
    { name: 'report.json', data: enc.encode(JSON.stringify(sampleReport())), type: 'application/json' },
    ...show.media.filter((m) => m.kind === 'shader').map((m) => ({ name: (m as { file: string }).file, data: enc.encode(SHADER(m.name)), type: 'text/plain' })),
  ];
  const manifest: IpadShowManifest = {
    format: 'ghost-arcade-show-package', version: 1, minor: 0, id: 'sample-0001', projectId: 'sample', name: show.name, created: '2026-11-29T12:00:00Z',
    producer: { app: 'Ghost Arcade Pro', version: '2.2.0', platform: 'win32' },
    target: { tier: 'all', output: { sliceId: null, name: 'Main projector', width: 1920, height: 1080 }, fps: 30 },
    requires: ['core', 'program', 'cues'],
    files: await Promise.all(files.map(async (f) => ({ path: f.name, bytes: f.data.length, sha256: await sha256Of(f.data), type: f.type }))),
    totalBytes: files.reduce((s, f) => s + f.data.length, 0),
    show: 'show.json', report: 'report.json',
  };
  return writeStoredZip([{ name: 'manifest.json', data: enc.encode(JSON.stringify(manifest)) }, ...files]);
}
