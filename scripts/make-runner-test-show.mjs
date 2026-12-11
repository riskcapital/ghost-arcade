// Writes a one-minute test show for the iPad show runner: a timed counter video (media time and
// sync, preloaded before it starts on a second surface), a stacked-matte video over the whole stage
// (alpha), a picture with an effect, a colour, an overlap crossfade and a soundtrack (the clock and
// Audio response). Needs ffmpeg on the PATH.
//   node scripts/make-runner-test-show.mjs [out.ghostshow]
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';

const LENGTH = 60;
const BPM = 124;
const dir = mkdtempSync(join(tmpdir(), 'ga-runner-show-'));
const ff = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: 'inherit' });
const h264 = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'veryfast', '-movflags', '+faststart', '-an'];

// A 10 s counter (seconds to a tenth, from ffmpeg's test source) to read media time off the stage.
ff('-f', 'lavfi', '-i', 'testsrc=s=640x360:r=30:d=10:decimals=1', ...h264, join(dir, 'counter.mp4'));
// A stacked matte: colour (testsrc2) on top, a drifting soft disc as grey alpha below.
ff('-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=8',
  '-f', 'lavfi', '-i', "color=black:s=640x360:r=30:d=8,format=gray,geq=lum='255*clip((140-hypot(X-320-200*sin(2*PI*T/8)\\,Y-180))/30\\,0\\,1)'",
  '-filter_complex', '[1:v]format=yuv420p[a];[0:v][a]vstack', ...h264, join(dir, 'matte.mp4'));
// The soundtrack: a kick on every beat and a hat between, at the show's tempo.
const beat = 60 / BPM;
ff('-f', 'lavfi', '-i', `aevalsrc='0.9*sin(2*PI*(50+120*exp(-mod(t,${beat})*30))*mod(t,${beat}))*exp(-mod(t,${beat})*9)+0.15*(random(0)-0.5)*exp(-mod(t+${beat / 2},${beat})*60)':s=44100:d=${LENGTH}`,
  '-c:a', 'aac', '-b:a', '128k', join(dir, 'soundtrack.m4a'));

const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true, entries: [] } });
try {
  const { sampleShow } = await server.ssrLoadModule('/src/lib/ipadShow/sampleShow.ts');
  const { writeStoredZip, sha256Of } = await server.ssrLoadModule('/src/lib/ipadShow/storedZip.ts');
  const base = sampleShow();
  const surfaces = [...base.surfaces, { id: 'overlay', name: 'Overlay', kind: 'quad', corners: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] }];
  const media = [
    base.media[0], // Lumenstrata (library)
    { id: 'counter', kind: 'video', name: 'Counter', file: 'media/counter.mp4', width: 640, height: 360, fps: 30, duration: 10, codec: 'h264', alpha: 'none' },
    { id: 'matte', kind: 'video', name: 'Drifting disc', file: 'media/matte.mp4', width: 640, height: 720, fps: 30, duration: 8, codec: 'h264', alpha: 'stacked' },
    base.media[3], // Coral wash
  ];
  const state = (surface, m, extra = {}) => ({ surface, visible: true, z: 0, content: { media: m }, opacity: 1, blend: 'normal', fit: 'fill', ...extra });
  const invert = [{ type: 'invert', enabled: true, params: {} }];
  const seg = (start, end, s, more = {}) => ({ start, end, state: s, mediaIn: 0, rate: 1, endBehaviour: 'loop', fadeIn: 0, fadeOut: 0, ...more });
  const tracks = [
    // Left: the counter from media second 2, then an overlap crossfade (28-32 s) into Lumenstrata.
    { surface: 'left-wall', segments: [seg(0, 32, state('left-wall', 'counter'), { mediaIn: 2, fadeOut: 4 }), seg(28, LENGTH, state('left-wall', 'lumen'), { fadeIn: 4 })] },
    { surface: 'centre', segments: [seg(0, LENGTH, state('centre', 'lumen'))] },
    // Right: Lumenstrata inverted, then the counter cuts in at 20 s from media second 5 (preloaded).
    { surface: 'right-wall', segments: [seg(0, 20, state('right-wall', 'lumen', { effects: invert })), seg(20, LENGTH, state('right-wall', 'counter'), { mediaIn: 5 })] },
    { surface: 'floor', segments: [seg(0, LENGTH, state('floor', 'coral', { opacity: 0.6 }))] },
    // Over everything from 10 s: the stacked matte, its disc showing the surfaces through the rest.
    { surface: 'overlay', segments: [seg(10, LENGTH, state('overlay', 'matte', { z: 1 }))] },
  ];
  // RUNNER_SHOW_SKIP=overlay,left-wall,… leaves those tracks out (to bisect a problem).
  const skip = (process.env.RUNNER_SHOW_SKIP ?? '').split(',').filter(Boolean);
  for (let i = tracks.length - 1; i >= 0; i--) if (skip.includes(tracks[i].surface)) tracks.splice(i, 1);
  const presets = [{ id: 'p-open', name: 'Open', states: [state('left-wall', 'counter'), state('centre', 'lumen'), state('right-wall', 'lumen', { effects: invert }), state('floor', 'coral', { opacity: 0.6 })] }];
  const show = {
    format: 'ghost-arcade-show', version: 1, minor: 0, name: 'Runner test · video + soundtrack',
    canvas: { width: 1920, height: 1080 }, output: { rotation: 0 }, media, surfaces, groups: [], presets,
    programs: [{
      id: 'show', label: 'Show', duration: LENGTH, loop: true, endAction: 'hold',
      tempo: { offset: 0, segments: [{ bar: 1, bpm: BPM, beatsPerBar: 4, beatUnit: 4 }] },
      audio: [{ file: 'media/soundtrack.m4a', start: 0, gain: 1 }],
      sections: [{ id: 's-a', name: 'Counter', color: '#5b8def', start: 0, end: 30, action: 'through' }, { id: 's-b', name: 'Matte', color: '#eb5757', start: 30, end: LENGTH, action: 'through' }],
      tracks, envelopes: [], presetsAt: [{ start: 0, end: LENGTH, preset: 'p-open' }],
      markers: [{ time: 0, cue: 'c1' }, { time: 20, cue: 'c2' }],
    }],
    cues: [
      { id: 'c1', number: '1', name: 'Start', actions: [], follow: { mode: 'go', wait: 0, unit: 'seconds', target: 'next', jumpTo: null } },
      { id: 'c2', number: '2', name: 'Counter on the right', actions: [], follow: { mode: 'auto', wait: 8, unit: 'beats', target: 'next', jumpTo: null } },
      { id: 'c3', number: '3', name: 'Auto after 8 beats', actions: [], follow: { mode: 'go', wait: 0, unit: 'seconds', target: 'next', jumpTo: null } },
    ],
  };
  const enc = new TextEncoder();
  const files = [
    { name: 'show.json', data: enc.encode(JSON.stringify(show)), type: 'application/json' },
    { name: 'report.json', data: enc.encode('[]'), type: 'application/json' },
    // The library shader's file travels with the show (the iPad plays its own copy by libraryPath).
    { name: 'shaders/lumen.fs', data: enc.encode('/*{"DESCRIPTION":"Lumenstrata","INPUTS":[]}*/\nvoid main(){gl_FragColor=vec4(isf_FragNormCoord,0.5,1.0);}\n'), type: 'text/plain' },
    ...['counter.mp4', 'matte.mp4', 'soundtrack.m4a'].map((f) => ({ name: `media/${f}`, data: new Uint8Array(readFileSync(join(dir, f))), type: f.endsWith('m4a') ? 'audio/mp4' : 'video/mp4' })),
  ];
  const manifest = {
    format: 'ghost-arcade-show-package', version: 1, minor: 0, id: 'runner-test-0001', projectId: 'runner-test', name: show.name, created: '2026-12-11T12:00:00Z',
    producer: { app: 'Ghost Arcade Pro', version: '2.3.0', platform: 'darwin' },
    target: { tier: 'all', output: { sliceId: null, name: 'Main projector', width: 1920, height: 1080 }, fps: 30 },
    requires: ['core', 'program', 'cues', 'stacked-alpha', 'sections'],
    files: await Promise.all(files.map(async (f) => ({ path: f.name, bytes: f.data.length, sha256: await sha256Of(f.data), type: f.type }))),
    totalBytes: files.reduce((s, f) => s + f.data.length, 0), show: 'show.json', report: 'report.json',
  };
  const out = resolve(process.argv[2] || 'Runner Test.ghostshow');
  writeFileSync(out, await writeStoredZip([{ name: 'manifest.json', data: enc.encode(JSON.stringify(manifest)) }, ...files]));
  console.log(out);
} finally {
  await server.close();
  rmSync(dir, { recursive: true, force: true });
}
