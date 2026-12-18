/**
 * Builds the bundled dancer loops (src/lib/dancer/library) from the source
 * motion files. Run through build-dancer-library.mjs:
 *
 *   node scripts/dancer/build-dancer-library.mjs --cmu <dir of .asf/.amc> --aist <dir of .f32> [--out <dir>] [--only id,id] [--survey]
 *
 * CMU files are the library's own ASF/AMC; AIST++ keypoints3d come as
 * float32 files made by aist_keypoints_to_f32.py (frames x 17 x 3, 60 fps).
 */
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAsfAmc, parseBvh, toDancerJoints, cocoMotion, type NamedMotion } from '../../src/lib/dancer/bvh';
import { buildClip, seamError, type RawJoints } from '../../src/lib/dancer/loop';
import { encodeClip, JOINT_COUNT } from '../../src/lib/dancer/motion';

type Entry = { id: string; name: string; genre: string; source: 'cmu' | 'aist' | 'bvh'; file: string; credit?: string; bpm?: number; start?: number; length?: number; minSeconds?: number; maxSeconds?: number };

const args = process.argv.slice(2);
const opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const here = fileURLToPath(new URL('.', import.meta.url));
const cmuDir = opt('--cmu');
const aistDir = opt('--aist');
const outDir = opt('--out');
const only = opt('--only')?.split(',');
const survey = args.includes('--survey');
const specPath = opt('--spec') ?? join(here, 'library.json');

function load(e: Entry): RawJoints {
  let motion: NamedMotion;
  if (e.source === 'cmu') {
    const subject = e.file.split('_')[0];
    const asf = readFileSync(join(cmuDir!, `${subject}.asf`), 'utf8');
    const amc = readFileSync(join(cmuDir!, `${e.file}.amc`), 'utf8');
    // The salsa subjects were captured at 60 fps, the rest at 120.
    motion = parseAsfAmc(asf, amc, ['60', '61'].includes(subject) ? 60 : 120);
  } else if (e.source === 'aist') {
    const buf = readFileSync(join(aistDir!, `${e.file}.f32`));
    const points = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
    motion = cocoMotion(points, points.length / 51, 60);
  } else {
    motion = parseBvh(readFileSync(e.file, 'utf8'));
  }
  return { fps: motion.fps, frames: motion.frames, joints: toDancerJoints(motion) };
}

let entries: Entry[];
if (survey) {
  entries = [];
  if (cmuDir) for (const f of readdirSync(cmuDir).filter((x) => x.endsWith('.amc'))) entries.push({ id: `cmu-${f.slice(0, -4)}`, name: f, genre: '', source: 'cmu', file: f.slice(0, -4) });
  if (aistDir) for (const f of readdirSync(aistDir).filter((x) => x.endsWith('.f32'))) entries.push({ id: `aist-${f.slice(0, 3)}-${f.slice(-8, -4)}`, name: f, genre: '', source: 'aist', file: f.slice(0, -4) });
} else {
  entries = JSON.parse(readFileSync(specPath, 'utf8')).clips;
}
if (only) entries = entries.filter((e) => only.includes(e.id));
const index: unknown[] = [];
let total = 0;
for (const e of entries) {
  const raw = load(e);
  const clip = buildClip(raw, {
    name: e.name, bpm: e.bpm, minSeconds: e.minSeconds ?? 4, maxSeconds: e.maxSeconds ?? 9,
    ...(e.start !== undefined && e.length !== undefined ? { startSeconds: e.start, lengthSeconds: e.length } : {}),
  });
  const err = seamError(clip);
  const encoded = encodeClip(clip);
  const bytes = JSON.stringify(encoded).length;
  total += bytes;
  console.log([e.id, `src ${(raw.frames / raw.fps).toFixed(1)}s`, `bpm ${clip.bpm.toFixed(1)}`, `beats ${clip.beats}`, `loop ${(clip.choice.start / clip.fps).toFixed(2)}+${(clip.frames / clip.fps).toFixed(2)}s`, `cost ${clip.choice.cost.toFixed(3)}`, `seam ${err.seam.toFixed(3)} step ${err.step.toFixed(3)}`, `${(bytes / 1024).toFixed(1)} KB`].join('\t'));
  if (outDir) {
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, `${e.id}.json`), JSON.stringify(encoded));
  }
  if (process.env.DANCER_DUMP) {
    // Raw positions for the review sheets (frames x 17 x 3 float32).
    mkdirSync(process.env.DANCER_DUMP, { recursive: true });
    writeFileSync(join(process.env.DANCER_DUMP, `${e.id}.f32`), Buffer.from(clip.joints.buffer));
    writeFileSync(join(process.env.DANCER_DUMP, `${e.id}.json`), JSON.stringify({ frames: clip.frames, fps: clip.fps, joints: JOINT_COUNT }));
  }
  index.push({ id: e.id, name: e.name, genre: e.genre, source: e.source, file: e.file });
}
console.log(`total ${(total / 1024).toFixed(1)} KB`);
