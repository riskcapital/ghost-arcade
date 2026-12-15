'use strict';
// Export for iPad: media conversion.
//
// Every video becomes 8-bit 4:2:0 HEVC (tagged hvc1) when an encoder here
// proves it works, else H.264 High: sized to the largest it is shown on the
// output, at most 30 fps (60 for a 60 fps export or the M-series target), a
// keyframe a second, SDR BT.709, no sound. Alpha travels as a stacked matte
// (colour on top, alpha as grey below). Trim, bounce, timelapse and reverse
// are baked in, so the iPad only ever loops forward. Images become JPEG, or
// PNG when they have alpha; the soundtrack becomes AAC in .m4a.
//
// Built on the Video Converter's playback preset (video-converter-options.cjs)
// so both stay in step. Conversions are cached under the app's user data and
// run one at a time, never while the Video Converter runs.
//
//   const ctx = await ipadMediaContext({ ffmpegPath, userDataDir });
//   const source = await probeIpadMediaSource(ffmpegPath, { path, kind: 'video', playback });
//   const job = planIpadMediaJob(source, { longEdge: 900 }, { tier: 'all', fps: 30 }, ctx);
//   const result = await runIpadMediaJob(job, { onProgress, signal });

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const {
  alphaInputArgs, parsePlaybackProbe, playbackOutputArgs, playbackCanToneMap,
  choosePlaybackEncoder, sequenceConcatText,
} = require('./video-converter-options.cjs');
const { readImageOrientation, orientationFilters, orientationSwapsAxes } = require('./ipad-export-media-exif.cjs');
const {
  IPAD_EXPORT_CACHE_CAP_BYTES, ipadExportCacheDir, sharedIpadMediaCache, createSerialQueue, abortError,
} = require('./ipad-export-media-cache.cjs');

/** Bump when the produced files change, so old cache entries are not reused. */
const IPAD_MEDIA_FORMAT_VERSION = 1;

const IPAD_MEDIA_LIMITS = {
  all: { videoLongEdge: 1920, imageLongEdge: 4096, fps: 30 },
  high: { videoLongEdge: 3840, imageLongEdge: 8192, fps: 60 },
  videoMinLongEdge: 640,
  imageMinLongEdge: 1024,
  videoNeedScale: 1.25,
  imageNeedScale: 1.5,
  bakeMaxSeconds: 60, // bounce and reverse hold every frame in memory
  timelapseSourceFps: 30, // the desktop steps timelapse clips at an assumed 30 fps
};

const IPAD_HEVC_ENCODERS = {
  darwin: ['hevc_videotoolbox'],
  win32: ['hevc_nvenc', 'hevc_qsv', 'hevc_amf'],
  linux: [],
};

const ALPHA_PIXEL_FORMAT = /^(yuva|rgba|bgra|argb|abgr|gbrap|ya8|ya16|pal8|rgba64|bgra64)/i;
const IMAGE_EXTENSIONS = /\.(jpe?g|jfif|png|bmp|tiff?|webp|heic|heif|avif|psd|tga|exr|dpx)$/i;
const ANIMATED_IMAGE_EXTENSIONS = /\.(gif|webp|apng)$/i;

// ── Probing ─────────────────────────────────────────────────────────────

function runCapture(ffmpegPath, args, { timeout = 30000, encoding = 'utf8' } = {}) {
  return new Promise(resolve => {
    const child = spawn(ffmpegPath, args, { windowsHide: true });
    const out = [];
    let err = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeout);
    child.stdout.on('data', chunk => out.push(chunk));
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => { err = (err + chunk).slice(-65536); });
    child.on('error', error => { clearTimeout(timer); resolve({ code: -1, stdout: Buffer.alloc(0), stderr: String(error?.message || error) }); });
    child.on('close', code => {
      clearTimeout(timer);
      const stdout = Buffer.concat(out);
      resolve({ code, stdout: encoding === 'buffer' ? stdout : stdout.toString('utf8'), stderr: err });
    });
  });
}

function parseClock(value) {
  const match = String(value).match(/(\d+):(\d+):(\d+(?:\.\d+)?)/);
  return match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) : null;
}

/** What the iPad export needs to know about a source, from `ffmpeg -i` text. */
function parseIpadProbe(text) {
  const base = parsePlaybackProbe(text);
  if (!base) return null;
  const description = base.description;
  const pixelFormat = (description.match(/,\s*([a-z0-9_]+)(?:\(|,|\s|$)/i)?.[1] || '').toLowerCase();
  const declaredAlpha = ALPHA_PIXEL_FORMAT.test(pixelFormat) || /alpha_mode\s*:\s*1/i.test(text);
  const duration = parseClock(String(text).match(/Duration:\s*([\d:.]+)/)?.[1] || '');
  const matrix = /\b(bt470bg|smpte170m|bt601)\b/i.test(description) ? 'bt601' : 'bt709';
  return {
    ...base,
    pixelFormat,
    alpha: declaredAlpha,
    duration: duration && duration > 0 ? duration : 0,
    matrix,
    hasAudio: /Stream #[^\n]*Audio:/.test(String(text)),
    tag: description.match(/\(([a-z0-9]{4}) \/ 0x[0-9a-f]+\)/i)?.[1] || '',
  };
}

function fileStamp(filePath) {
  const stat = fs.statSync(filePath);
  return { size: stat.size, mtimeMs: Math.round(stat.mtimeMs) };
}

/** Whether any sampled pixel is less than fully opaque. */
async function alphaIsUsed(ffmpegPath, inputPath, inputArgs = []) {
  const { code, stdout } = await runCapture(ffmpegPath, ['-hide_banner', '-nostdin', '-loglevel', 'error', ...inputArgs,
    '-i', inputPath, '-map', '0:v:0', '-vf', "select='not(mod(n\\,10))',alphaextract,scale=128:-2,format=gray",
    '-frames:v', '12', '-f', 'rawvideo', '-'], { encoding: 'buffer' });
  if (code !== 0 || !stdout.length) return true; // when unsure keep the alpha
  for (const byte of stdout) if (byte < 255) return true;
  return false;
}

async function countFrames(ffmpegPath, inputPath, limit = 2) {
  const { stderr } = await runCapture(ffmpegPath, ['-hide_banner', '-nostdin', '-i', inputPath, '-map', '0:v:0',
    '-frames:v', String(limit), '-f', 'null', '-']);
  const matches = [...String(stderr).matchAll(/frame=\s*(\d+)/g)];
  return matches.length ? Number(matches[matches.length - 1][1]) : 0;
}

/**
 * Read a source and return it ready for planIpadMediaJob: kind (video, image,
 * sequence or soundtrack), probe, file stamp (size + mtime) and orientation.
 * `source`: { path, kind?, playback?, frames?, fps?, tracks? }.
 */
async function probeIpadMediaSource(ffmpegPath, source) {
  const out = { ...source };
  if (out.kind === 'soundtrack') {
    const files = out.tracks?.length ? out.tracks.map(t => t.path) : [out.path];
    out.stamps = files.map(file => ({ path: file, ...fileStamp(file) }));
    return out;
  }
  if (out.kind === 'sequence') {
    const frames = Array.isArray(out.frames) ? out.frames : [];
    if (!frames.length) throw new Error('This image sequence has no frames.');
    const { stderr } = await runCapture(ffmpegPath, ['-hide_banner', '-nostdin', '-i', frames[0]]);
    const probe = parseIpadProbe(stderr);
    if (!probe) throw new Error('Could not read the first frame of this image sequence.');
    const fps = Math.max(1, Math.min(240, Number(out.fps) || 30));
    probe.fps = fps;
    probe.duration = frames.length / fps;
    if (probe.alpha) probe.alpha = await alphaIsUsed(ffmpegPath, frames[0]);
    out.probe = probe;
    out.stamps = frames.map(file => ({ path: file, ...fileStamp(file) }));
    return out;
  }
  const { stderr } = await runCapture(ffmpegPath, ['-hide_banner', '-nostdin', '-i', out.path]);
  const probe = parseIpadProbe(stderr);
  if (!probe) throw new Error('Could not read a picture from this file.');
  out.stamps = [{ path: out.path, ...fileStamp(out.path) }];
  if (!out.kind) {
    if (ANIMATED_IMAGE_EXTENSIONS.test(out.path)) out.kind = (await countFrames(ffmpegPath, out.path)) > 1 ? 'video' : 'image';
    else out.kind = IMAGE_EXTENSIONS.test(out.path) ? 'image' : 'video';
  }
  // Codecs that carry alpha on purpose (HAP Alpha, ProRes 4444, VP8/9 alpha)
  // keep it; formats where RGBA is merely the default must prove they use it.
  const explicitAlpha = /^(hap|prores|vp8|vp9|qtrle|ffv1)$/i.test(probe.codec);
  if (probe.alpha && (!explicitAlpha || out.kind === 'image')) {
    probe.alpha = await alphaIsUsed(ffmpegPath, out.path, alphaInputArgs(stderr));
  }
  if (out.kind === 'image') out.orientation = readImageOrientation(out.path);
  out.probe = probe;
  out.alphaInputArgs = probe.alpha ? alphaInputArgs(stderr) : [];
  return out;
}

// ── Encoders ────────────────────────────────────────────────────────────

const encoderProbes = new Map();
function runQuiet(ffmpegPath, args) {
  return runCapture(ffmpegPath, args, { timeout: 20000 }).then(r => ({ ok: r.code === 0, stdout: String(r.stdout) }));
}

/**
 * HEVC when a hardware encoder or libx265 encodes one 8-bit frame here, else
 * the playback preset's H.264 encoder. Cached per ffmpeg and platform.
 * Returns { codec: 'hevc' | 'h264', encoder }.
 */
function chooseIpadVideoEncoder(ffmpegPath, platform = process.platform, { allowHevc = true } = {}) {
  const key = `${platform}:${ffmpegPath}:${allowHevc}`;
  if (!encoderProbes.has(key)) {
    encoderProbes.set(key, (async () => {
      if (allowHevc) {
        const { stdout } = await runQuiet(ffmpegPath, ['-hide_banner', '-encoders']);
        for (const candidate of [...(IPAD_HEVC_ENCODERS[platform] || []), 'libx265']) {
          if (!new RegExp(`\\s${candidate}\\s`).test(stdout)) continue;
          const probe = await runQuiet(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
            '-i', 'color=c=black:s=256x256:d=0.1', '-frames:v', '1', '-pix_fmt', 'yuv420p', '-c:v', candidate,
            ...(candidate === 'libx265' ? ['-x265-params', 'log-level=error'] : []), '-f', 'null', '-']);
          if (probe.ok) return { codec: 'hevc', encoder: candidate };
        }
      }
      const encoder = await choosePlaybackEncoder(ffmpegPath, platform).catch(() => 'libx264');
      return { codec: 'h264', encoder };
    })().catch(error => { encoderProbes.delete(key); throw error; }));
  }
  return encoderProbes.get(key);
}

/** Everything planIpadMediaJob needs from this machine, probed once. */
async function ipadMediaContext({ ffmpegPath, userDataDir, cacheDir, platform = process.platform, isVideoConverterBusy } = {}) {
  const [video, tonemap] = await Promise.all([
    chooseIpadVideoEncoder(ffmpegPath, platform),
    playbackCanToneMap(ffmpegPath).catch(() => false),
  ]);
  return { ffmpegPath, cacheDir: cacheDir || ipadExportCacheDir(userDataDir), video, tonemap, isVideoConverterBusy };
}

// ── Planning ────────────────────────────────────────────────────────────

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const round3 = value => Math.round(value * 1000) / 1000;

function needLongEdge(need) {
  const value = typeof need === 'number' ? need : Number(need?.longEdge);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function tierLimits(target) {
  return target?.tier === 'high' ? IPAD_MEDIA_LIMITS.high : IPAD_MEDIA_LIMITS.all;
}

/** The long edge a video is converted at: need x 1.25, at least 640, at most the target cap. */
function ipadVideoLongEdge(need, target) {
  const cap = tierLimits(target).videoLongEdge;
  const wanted = needLongEdge(need);
  if (!wanted) return cap;
  return Math.round(clamp(wanted * IPAD_MEDIA_LIMITS.videoNeedScale, IPAD_MEDIA_LIMITS.videoMinLongEdge, cap));
}

function ipadImageLongEdge(need, target) {
  const cap = tierLimits(target).imageLongEdge;
  const wanted = needLongEdge(need);
  if (!wanted) return cap;
  return Math.round(clamp(wanted * IPAD_MEDIA_LIMITS.imageNeedScale, IPAD_MEDIA_LIMITS.imageMinLongEdge, cap));
}

/**
 * The size the playback preset's filters give a picture, computed as ffmpeg
 * does: the long edge truncated to even, the other side rounded to even.
 */
function ipadOutputSize(probe, edge) {
  const width = Math.max(2, Math.floor((Number(probe?.width) || 1920) / 2) * 2);
  const height = Math.max(2, Number(probe?.height) || 1080);
  const even = value => Math.max(2, Math.round(value / 2) * 2);
  if (width >= height) {
    const w = Math.floor(Math.min(width, edge) / 2) * 2;
    return { width: w, height: even((w * height) / width) };
  }
  const h = Math.floor(Math.min(height, edge) / 2) * 2;
  return { width: even((h * width) / height), height: h };
}

/** At most 30 fps for Every iPad at 30 fps output; 60 for a 60 fps export or M-series. */
function ipadFpsCap(target) {
  return target?.tier === 'high' || Number(target?.fps) === 60 ? 60 : 30;
}

/** HEVC at 0.6 of the playback preset's H.264 rate, 3-25 Mbps; H.264 as the preset, 4-40 Mbps. */
function ipadVideoBitrate(width, height, fps, codec) {
  const h264 = clamp(width * height * fps * 0.12, 4e6, 40e6);
  return Math.round(codec === 'hevc' ? clamp(h264 * 0.6, 3e6, 25e6) : h264);
}

function ipadCodecArgs({ codec, encoder }, bitrate) {
  const rate = ['-b:v', String(bitrate), '-maxrate', String(Math.round(bitrate * 1.5)), '-bufsize', String(bitrate * 2)];
  if (codec === 'hevc') {
    const tag = ['-tag:v', 'hvc1'];
    if (encoder === 'hevc_videotoolbox') return ['-c:v', encoder, '-allow_sw', '1', '-profile:v', 'main', '-b:v', String(bitrate), ...tag];
    if (encoder === 'hevc_nvenc') return ['-c:v', encoder, '-preset', 'p5', '-profile:v', 'main', '-rc', 'vbr', ...rate, ...tag];
    if (encoder === 'hevc_qsv' || encoder === 'hevc_amf') return ['-c:v', encoder, '-profile:v', 'main', ...rate, ...tag];
    return ['-c:v', 'libx265', '-preset', 'fast', '-profile:v', 'main', ...rate, '-x265-params', 'log-level=error', ...tag];
  }
  if (encoder === 'h264_videotoolbox') return ['-c:v', encoder, '-allow_sw', '1', '-profile:v', 'high', '-b:v', String(bitrate)];
  if (encoder === 'h264_nvenc') return ['-c:v', encoder, '-preset', 'p5', '-profile:v', 'high', '-rc', 'vbr', ...rate];
  if (encoder === 'h264_qsv' || encoder === 'h264_amf') return ['-c:v', encoder, '-profile:v', 'high', ...rate];
  return ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-profile:v', 'high'];
}

/**
 * The playback preset's picture filters (square pixels, long edge, and the
 * HDR tone map when it applies), split so alpha can skip the tone map.
 */
function playbackPictureFilters(probe, edge, tonemap) {
  const vf = playbackOutputArgs({ probe, longEdge: edge, tonemap })[1];
  const head = vf.slice(0, vf.lastIndexOf(",fps='"));
  const at = head.indexOf(',zscale=');
  return at < 0 ? { scale: head, tonemap: '' } : { scale: head.slice(0, at), tonemap: head.slice(at + 1) };
}

/** Trim, bounce, reverse and timelapse as they will be baked, plus what could not be. */
function bakePlan(probe, playback = {}, fps) {
  const sourceDuration = Math.max(0, Number(probe?.duration) || 0);
  const trimStart = clamp(Number(playback.trimStart) || 0, 0, 1);
  const trimEnd = clamp(Number.isFinite(Number(playback.trimEnd)) && playback.trimEnd !== null ? Number(playback.trimEnd) : 1, 0, 1);
  const trimmed = sourceDuration > 0 && (trimStart > 0 || trimEnd < 1) && trimEnd > trimStart;
  const start = trimmed ? trimStart * sourceDuration : 0;
  const duration = trimmed ? (trimEnd - trimStart) * sourceDuration : sourceDuration;
  const mode = playback.mode || playback.playbackMode || 'loop';
  const short = duration > 0 && duration <= IPAD_MEDIA_LIMITS.bakeMaxSeconds;
  const unbaked = [];
  const bounce = mode === 'bounce' && short;
  if (mode === 'bounce' && !short) unbaked.push('bounce');
  const reverse = Number(playback.rate) < 0 && short;
  if (Number(playback.rate) < 0 && !short) unbaked.push('reverse');
  const interval = clamp(Number(playback.timelapseInterval) || 5, 1, 30);
  const timelapse = mode === 'timelapse' ? { interval } : null;
  let outDuration = duration;
  let outFps = fps;
  if (timelapse) {
    outFps = 1;
    outDuration = Math.max(1, Math.floor(duration * IPAD_MEDIA_LIMITS.timelapseSourceFps)) * interval;
  } else if (bounce) {
    const frames = Math.max(2, Math.round(duration * fps));
    outDuration = (2 * frames - 2) / fps;
  }
  return { trimmed, start, duration, bounce, reverse, timelapse, unbaked, outDuration, outFps,
    frames: Math.max(2, Math.round(duration * fps)) };
}

function videoGraph({ probe, edge, fpsCap, tonemap, alpha, bake }) {
  const pictures = playbackPictureFilters(probe, edge, tonemap);
  const steps = [pictures.scale];
  if (bake.timelapse) {
    steps.push(`fps=${IPAD_MEDIA_LIMITS.timelapseSourceFps}`, `setpts=N*${bake.timelapse.interval}/TB`, 'fps=1');
  } else {
    steps.push(`fps='min(source_fps,${fpsCap})'`);
    if (bake.reverse) steps.push('reverse');
  }
  const graph = [`[0:v:0]${steps.join(',')}[pic]`];
  let current = 'pic';
  if (bake.bounce) {
    graph.push(`[pic]split[fw][bw]`,
      `[bw]reverse,trim=start_frame=1:end_frame=${bake.frames - 1},setpts=PTS-STARTPTS[rv]`,
      `[fw][rv]concat=n=2:v=1:a=0[bounced]`);
    current = 'bounced';
  }
  const colour = [pictures.tonemap,
    `scale=in_color_matrix=${probe.matrix || 'bt709'}:out_color_matrix=bt709:out_range=tv`, 'format=yuv420p'].filter(Boolean).join(',');
  if (alpha) {
    graph.push(`[${current}]split[c][a]`,
      '[a]format=yuva444p,alphaextract,scale=in_range=pc:out_range=tv,format=yuv420p[m]',
      `[c]${colour}[k]`, '[k][m]vstack,format=yuv420p[vout]');
  } else {
    graph.push(`[${current}]${colour}[vout]`);
  }
  return graph.join(';');
}

function cacheKeyFor(stamps, settings) {
  const hash = crypto.createHash('sha256');
  hash.update(JSON.stringify({ v: IPAD_MEDIA_FORMAT_VERSION, stamps: stamps.map(s => [path.resolve(s.path), s.size, s.mtimeMs]), settings }));
  return hash.digest('hex');
}

function stampsOf(source) {
  if (Array.isArray(source.stamps) && source.stamps.length) return source.stamps;
  const files = source.kind === 'sequence' ? source.frames : source.kind === 'soundtrack' && source.tracks?.length
    ? source.tracks.map(t => t.path) : [source.path];
  return (files || []).map(file => ({ path: file, ...fileStamp(file) }));
}

const COMMON_INPUT = ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error', '-progress', 'pipe:1', '-nostats'];
const OUTPUT_PLACEHOLDER = '{output}';
const CONCAT_PLACEHOLDER = '{concat}';

function planVideo(source, need, target, opts) {
  const probe = source.probe;
  const video = opts.video || { codec: 'h264', encoder: 'libx264' };
  const edge = ipadVideoLongEdge(need, target);
  const fpsCap = ipadFpsCap(target);
  const fps = Math.min(fpsCap, Number(probe.fps) > 0 ? Number(probe.fps) : 30);
  const alpha = !!probe.alpha;
  const hdr = !!probe.transfer;
  const tonemap = hdr && !!opts.tonemap;
  const bake = bakePlan(probe, source.playback, fps);
  // Rotation is applied by the decoder, so a portrait phone clip stands up.
  const turned = Math.abs(Math.round(Number(probe.rotation) || 0)) % 180 === 90;
  const shown = turned ? { ...probe, width: probe.height, height: probe.width } : probe;
  const size = ipadOutputSize(shown, edge);
  const outFps = bake.outFps;
  const gop = Math.max(1, Math.round(outFps));
  const stackedHeight = alpha ? size.height * 2 : size.height;
  const bitrate = ipadVideoBitrate(size.width, stackedHeight, outFps, video.codec);
  const settings = { kind: 'video', edge, fps: round3(fps), codec: video.codec, alpha, tonemap, matrix: probe.matrix,
    trim: bake.trimmed ? [round3(bake.start), round3(bake.duration)] : null, bounce: bake.bounce, reverse: bake.reverse,
    timelapse: bake.timelapse, sequenceFps: source.kind === 'sequence' ? probe.fps : undefined };
  const input = source.kind === 'sequence'
    ? ['-f', 'concat', '-safe', '0', '-i', CONCAT_PLACEHOLDER]
    : [...(alpha ? source.alphaInputArgs || [] : []), ...(bake.trimmed ? ['-ss', bake.start.toFixed(3), '-t', bake.duration.toFixed(3)] : []), '-i', source.path];
  if (source.kind === 'sequence' && bake.trimmed) input.push('-ss', bake.start.toFixed(3), '-t', bake.duration.toFixed(3));
  const args = [...COMMON_INPUT, ...input,
    '-filter_complex', videoGraph({ probe, edge, fpsCap, tonemap, alpha, bake }),
    '-map', '[vout]', ...(source.kind === 'sequence' && !bake.trimmed && !bake.bounce && !bake.timelapse ? ['-frames:v', String(source.frames.length)] : []), '-an', '-sn', '-dn', '-map_metadata', '-1',
    ...ipadCodecArgs(video, bitrate), '-pix_fmt', 'yuv420p', '-g', String(gop),
    // Some hardware encoders read -g one frame long; forcing a key every second holds for all.
    '-force_key_frames', 'expr:gte(t,n_forced*1)',
    '-color_range', 'tv', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709',
    '-max_muxing_queue_size', '1024', '-movflags', '+faststart', '-f', 'mp4', OUTPUT_PLACEHOLDER];
  return {
    kind: 'video', ext: 'mp4', settings, args, durationSec: bake.outDuration,
    expected: { width: size.width, height: stackedHeight, pictureHeight: size.height, fps: outFps, duration: bake.outDuration,
      codec: video.codec, alpha: alpha ? 'stacked' : 'none' },
    baked: { trim: bake.trimmed, bounce: bake.bounce, reverse: bake.reverse, timelapse: !!bake.timelapse },
    unbaked: bake.unbaked,
    hdrSkipped: hdr && !tonemap,
    frames: source.kind === 'sequence' ? source.frames : undefined,
  };
}

function planImage(source, need, target) {
  const probe = source.probe;
  const edge = ipadImageLongEdge(need, target);
  const orientation = Number(source.orientation) || 1;
  const alpha = !!probe.alpha;
  const swap = orientationSwapsAxes(orientation);
  const w = swap ? probe.height : probe.width;
  const h = swap ? probe.width : probe.height;
  const scale = Math.min(1, edge / Math.max(w, h));
  const expected = scale < 1
    ? (w >= h ? { width: Math.min(w, edge), height: Math.max(1, Math.round(h * scale)) } : { width: Math.max(1, Math.round(w * scale)), height: Math.min(h, edge) })
    : { width: w, height: h };
  const filters = [...orientationFilters(orientation),
    `scale='if(gte(iw,ih),min(iw,${edge}),-1)':'if(gte(iw,ih),-1,min(ih,${edge}))':flags=lanczos`, 'setsar=1',
    alpha ? 'format=rgba' : 'format=yuvj420p'];
  const encode = alpha ? ['-c:v', 'png', '-pix_fmt', 'rgba'] : ['-c:v', 'mjpeg', '-q:v', '2', '-pix_fmt', 'yuvj420p'];
  return {
    kind: 'image', ext: alpha ? 'png' : 'jpg',
    settings: { kind: 'image', edge, alpha, orientation },
    args: [...COMMON_INPUT, '-noautorotate', '-i', source.path, '-map', '0:v:0', '-frames:v', '1', '-an',
      '-map_metadata', '-1', '-vf', filters.join(','), ...encode, '-f', 'image2', '-update', '1', OUTPUT_PLACEHOLDER],
    durationSec: 0,
    expected: { ...expected, alpha },
  };
}

function planSoundtrack(source) {
  const tracks = Array.isArray(source.tracks) ? source.tracks.filter(t => t && t.path && Number(t.duration) > 0) : [];
  const encode = ['-c:a', 'aac', '-b:a', '256k', '-ar', '48000', '-ac', '2', '-movflags', '+faststart', '-f', 'mp4', OUTPUT_PLACEHOLDER];
  let args;
  let duration = Number(source.duration) || 0;
  if (tracks.length) {
    // The Show's audio lanes, mixed as the Show's own mux does (show-audio.cjs).
    const show = Math.max(duration, ...tracks.map(t => (Number(t.startTime) || 0) + Number(t.duration)));
    duration = show;
    const inputs = tracks.flatMap(t => ['-i', t.path]);
    const chains = tracks.map((t, k) => {
      const chain = [`atrim=start=${(Number(t.offset) || 0).toFixed(6)}:duration=${Number(t.duration).toFixed(6)}`, 'asetpts=PTS-STARTPTS',
        'aresample=48000', 'aformat=sample_fmts=fltp:channel_layouts=stereo', `volume=${clamp(Number(t.volume ?? 1), 0, 1).toFixed(4)}`];
      const delay = Math.round((Number(t.startTime) || 0) * 1000);
      if (delay > 0) chain.push(`adelay=delays=${delay}:all=1`);
      return `[${k}:a]${chain.join(',')}[t${k}]`;
    });
    const mix = tracks.length > 1 ? `${tracks.map((_, k) => `[t${k}]`).join('')}amix=inputs=${tracks.length}:duration=longest:normalize=0[mix];[mix]` : '[t0]';
    const graph = `${chains.join(';')};${mix}apad=whole_dur=${show.toFixed(6)},atrim=end=${show.toFixed(6)}[aout]`;
    args = [...COMMON_INPUT, ...inputs, '-filter_complex', graph, '-map', '[aout]', '-vn', ...encode];
  } else {
    args = [...COMMON_INPUT, '-i', source.path, '-map', '0:a:0', '-vn', '-sn', '-dn', '-map_metadata', '-1', ...encode];
  }
  return {
    kind: 'soundtrack', ext: 'm4a',
    settings: { kind: 'soundtrack', tracks: tracks.map(t => [t.startTime, t.offset, t.duration, t.volume]), duration },
    args, durationSec: duration, expected: { codec: 'aac', sampleRate: 48000, channels: 2, duration },
  };
}

/**
 * Plan one conversion. Pure apart from reading file stamps when the source
 * has none (probeIpadMediaSource fills them).
 * - source: from probeIpadMediaSource (kind, path or frames or tracks, probe, stamps, playback)
 * - need: { longEdge } in output pixels (the largest the item is ever shown); ignored for sound
 * - target: { tier: 'all' | 'high', fps: 30 | 60 }
 * - opts: from ipadMediaContext ({ ffmpegPath, cacheDir, video: { codec, encoder }, tonemap, isVideoConverterBusy })
 * Returns { kind, key, outputName, ext, args (with '{output}' for the file ffmpeg writes), expected, ... }.
 */
function planIpadMediaJob(source, need, target = { tier: 'all', fps: 30 }, opts = {}) {
  if (!source || typeof source !== 'object') throw new Error('Nothing to convert.');
  const kind = source.kind || 'video';
  let plan;
  if (kind === 'soundtrack') plan = planSoundtrack(source);
  else if (!source.probe) throw new Error('Probe the source first (probeIpadMediaSource).');
  else if (kind === 'image') plan = planImage(source, need, target);
  else if (kind === 'video' || kind === 'sequence') plan = planVideo({ ...source, kind }, need, target, opts);
  else throw new Error(`Unknown media kind: ${kind}`);
  const stamps = stampsOf({ ...source, kind });
  const key = cacheKeyFor(stamps, plan.settings);
  return {
    ...plan,
    key,
    outputName: `${key.slice(0, 32)}.${plan.ext}`,
    ffmpegPath: opts.ffmpegPath,
    cacheDir: opts.cacheDir,
    isVideoConverterBusy: opts.isVideoConverterBusy,
  };
}

// ── Running ─────────────────────────────────────────────────────────────

const queue = createSerialQueue();

/** Whether an iPad export conversion is running (for the Video Converter to wait on). */
function ipadMediaQueueBusy() {
  return queue.busy;
}

function readOutputInfo(stderr) {
  const probe = parseIpadProbe(stderr);
  return probe ? { width: probe.width, height: probe.height, fps: probe.fps, duration: probe.duration, codec: probe.codec, tag: probe.tag } : null;
}

/**
 * Run a planned job: a cache hit returns at once; otherwise it waits its turn
 * (one at a time, never while the Video Converter runs), converts into the
 * cache and returns the cached file. Rejects with an AbortError on cancel and
 * leaves nothing behind.
 * Result: { path, bytes, cached, key, outputName, kind, ext, meta }.
 */
async function runIpadMediaJob(job, { onProgress, signal, isVideoConverterBusy, ffmpegPath, cacheDir, capBytes = IPAD_EXPORT_CACHE_CAP_BYTES } = {}) {
  const exe = ffmpegPath || job.ffmpegPath;
  const dir = cacheDir || job.cacheDir;
  if (!exe) throw new Error('No ffmpeg to convert with.');
  if (!dir) throw new Error('No cache folder for the iPad export.');
  const cache = sharedIpadMediaCache(dir, capBytes);
  const describe = entry => ({ path: entry.path, outputPath: entry.path, bytes: entry.bytes, key: job.key, outputName: job.outputName, kind: job.kind, ext: job.ext, meta: entry.meta });
  const hit = cache.lookup(job.key);
  if (hit) {
    onProgress?.({ fraction: 1, cached: true });
    return { ...describe(hit), cached: true };
  }
  if (signal?.aborted) throw abortError();
  const release = await queue.acquire({ signal, isVideoConverterBusy: isVideoConverterBusy || job.isVideoConverterBusy });
  const temps = [];
  try {
    const again = cache.lookup(job.key); // another export may have made it while this one waited
    if (again) return { ...describe(again), cached: true };
    const output = cache.partialPath(job.key, job.ext);
    temps.push(output);
    let concat = null;
    if (job.frames) {
      concat = cache.partialPath(job.key, 'ffconcat');
      temps.push(concat);
      fs.writeFileSync(concat, sequenceConcatText(job.frames, job.settings.sequenceFps || 30));
    }
    const args = job.args.map(arg => (arg === OUTPUT_PLACEHOLDER ? output : arg === CONCAT_PLACEHOLDER ? concat : arg));
    await spawnWithProgress(exe, args, { durationSec: job.durationSec, onProgress, signal });
    const { stderr } = await runCapture(exe, ['-hide_banner', '-nostdin', '-i', output]);
    const info = job.kind === 'soundtrack'
      ? { duration: parseClock(String(stderr).match(/Duration:\s*([\d:.]+)/)?.[1] || '') || 0, codec: 'aac' }
      : readOutputInfo(stderr);
    if (!info) throw new Error('The converted file could not be read back.');
    const meta = { ...job.expected, ...info, codec: job.kind === 'video' ? job.expected.codec : info.codec,
      alpha: job.expected.alpha, unbaked: job.unbaked || [], hdrSkipped: !!job.hdrSkipped };
    const entry = cache.put(job.key, output, job.outputName, meta);
    onProgress?.({ fraction: 1, cached: false });
    return { ...describe(entry), cached: false };
  } finally {
    for (const file of temps) fs.rmSync(file, { force: true });
    release();
  }
}

function spawnWithProgress(ffmpegPath, args, { durationSec, onProgress, signal }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(abortError()); return; }
    const child = spawn(ffmpegPath, args, { windowsHide: true });
    let stderr = '';
    let pending = '';
    let cancelled = false;
    const onAbort = () => { cancelled = true; child.kill('SIGKILL'); };
    signal?.addEventListener?.('abort', onAbort, { once: true });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      pending += chunk;
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() || '';
      for (const line of lines) {
        const match = line.match(/^out_time_(?:us|ms)=(\d+)/);
        if (match && durationSec > 0) {
          const seconds = Number(match[1]) / 1e6;
          onProgress?.({ fraction: clamp(seconds / durationSec, 0, 0.99), seconds });
        }
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-12000); });
    child.on('error', error => { signal?.removeEventListener?.('abort', onAbort); reject(new Error(`FFmpeg failed to start. ${error?.message || error}`)); });
    child.on('close', code => {
      signal?.removeEventListener?.('abort', onAbort);
      if (cancelled) reject(abortError());
      else if (code !== 0) reject(new Error(`FFmpeg exited with code ${code}.\n${stderr.split(/\r?\n/).filter(Boolean).slice(-6).join('\n')}`));
      else resolve();
    });
  });
}

/**
 * Probe, plan and run in one call, for the package writer.
 * job: { kind?, need?: { longEdge } | number, target?: { tier, fps }, playback?, frames?, fps?, tracks?, duration? }
 * (kind is guessed from the file when left out). Progress is a number 0-1.
 */
async function convertIpadMedia(inputPath, job = {}, { ffmpegPath, cacheDir, userDataDir, signal, onProgress, isVideoConverterBusy } = {}) {
  const ctx = await ipadMediaContext({ ffmpegPath, cacheDir, userDataDir, isVideoConverterBusy });
  const descriptor = { kind: job.kind, path: inputPath, playback: job.playback, frames: job.frames, fps: job.fps,
    tracks: job.tracks, duration: job.duration };
  if (!descriptor.kind) delete descriptor.kind;
  const source = await probeIpadMediaSource(ctx.ffmpegPath, descriptor);
  const planned = planIpadMediaJob(source, job.need, job.target || { tier: 'all', fps: 30 }, ctx);
  const result = await runIpadMediaJob(planned, { signal, onProgress: p => onProgress?.(p.fraction) });
  return { ...result, expected: planned.expected, baked: planned.baked, unbaked: planned.unbaked || [] };
}

/** The export is packed: cached files it used may be evicted again. */
function endIpadMediaSession(cacheDir, capBytes) {
  return sharedIpadMediaCache(cacheDir, capBytes).endSession();
}

module.exports = {
  IPAD_MEDIA_FORMAT_VERSION, IPAD_MEDIA_LIMITS, IPAD_HEVC_ENCODERS,
  parseIpadProbe, probeIpadMediaSource, chooseIpadVideoEncoder, ipadMediaContext,
  ipadVideoLongEdge, ipadImageLongEdge, ipadOutputSize, ipadFpsCap, ipadVideoBitrate, ipadCodecArgs, bakePlan,
  planIpadMediaJob, runIpadMediaJob, convertIpadMedia, ipadMediaQueueBusy, endIpadMediaSession, ipadExportCacheDir,
};
