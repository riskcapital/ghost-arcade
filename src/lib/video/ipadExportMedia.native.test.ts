import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Export for iPad, media conversion: every source kind the desktop plays
 * becomes 8-bit 4:2:0 HEVC (hvc1) or H.264 at the size and rate the iPad
 * needs, a keyframe a second, no sound; alpha as a stacked matte; trim,
 * bounce and timelapse baked; cached so a second export converts nothing.
 */
const require = createRequire(import.meta.url);
const media = require('../../../electron/ipad-export-media.cjs');
const ffmpeg: string = require('ffmpeg-static');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ghost-ipad-media-test-'));
const cacheDir = path.join(dir, 'cache');
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const make = (name: string, args: string[]) => {
  const file = path.join(dir, name);
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args, file], { timeout: 120000 });
  return file;
};
const ALPHA = "format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='clip(128+127*sin(X/20+T*3)*cos(Y/25),0,255)'";
const src = (size: string, rate: number, seconds: number) => `testsrc2=s=${size}:r=${rate}:d=${seconds}`;
const tone = ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2'];

function inspect(file: string) {
  const result = spawnSync(ffmpeg, ['-hide_banner', '-nostdin', '-i', file, '-map', '0:v:0', '-vf', 'showinfo', '-f', 'null', '-'], { encoding: 'utf8', timeout: 120000 });
  const text = String(result.stderr);
  const probe = media.parseIpadProbe(text);
  const keyTimes = [...text.matchAll(/pts_time:([\d.]+)[^\n]* type:I /g)].map(m => Number(m[1]));
  const frames = (text.match(/ pts_time:/g) ?? []).length;
  return { ...probe, keyTimes, frames, text };
}
function maxKeyGap(info: { keyTimes: number[]; duration: number }) {
  const times = [...info.keyTimes, info.duration];
  let gap = 0;
  for (let i = 1; i < times.length; i += 1) gap = Math.max(gap, times[i] - times[i - 1]);
  return gap;
}
function raw(file: string, vf: string, frames = 10) {
  return execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', file, '-vf', vf, '-frames:v', String(frames), '-f', 'rawvideo', '-'], { maxBuffer: 256 * 1024 * 1024 });
}
const meanDiff = (a: Buffer, b: Buffer) => {
  const n = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < n; i += 1) sum += Math.abs(a[i] - b[i]);
  return sum / n;
};

let ctx: any;
async function convert(descriptor: Record<string, unknown>, need: unknown, target = { tier: 'all', fps: 30 }) {
  const source = await media.probeIpadMediaSource(ffmpeg, descriptor);
  const job = media.planIpadMediaJob(source, need, target, ctx);
  const result = await media.runIpadMediaJob(job, {});
  return { source, job, result };
}

describe('Export for iPad: argument builders', () => {
  it('sizes video to the need x 1.25 within 640 and the target cap', () => {
    expect(media.ipadVideoLongEdge({ longEdge: 800 }, { tier: 'all' })).toBe(1000);
    expect(media.ipadVideoLongEdge({ longEdge: 100 }, { tier: 'all' })).toBe(640);
    expect(media.ipadVideoLongEdge({ longEdge: 3000 }, { tier: 'all' })).toBe(1920);
    expect(media.ipadVideoLongEdge({ longEdge: 3000 }, { tier: 'high' })).toBe(3750);
    expect(media.ipadVideoLongEdge(undefined, { tier: 'high' })).toBe(3840);
    expect(media.ipadImageLongEdge({ longEdge: 400 }, { tier: 'all' })).toBe(1024);
    expect(media.ipadImageLongEdge({ longEdge: 4000 }, { tier: 'all' })).toBe(4096);
    expect(media.ipadImageLongEdge({ longEdge: 4000 }, { tier: 'high' })).toBe(6000);
  });

  it('caps the rate at 30 for Every iPad unless the export runs at 60 or targets M-series', () => {
    expect(media.ipadFpsCap({ tier: 'all', fps: 30 })).toBe(30);
    expect(media.ipadFpsCap({ tier: 'all', fps: 60 })).toBe(60);
    expect(media.ipadFpsCap({ tier: 'high', fps: 30 })).toBe(60);
  });

  it('gives HEVC 0.6 of the H.264 rate within 3-25 Mbps, tagged hvc1', () => {
    expect(media.ipadVideoBitrate(1920, 1080, 30, 'h264')).toBe(Math.round(1920 * 1080 * 30 * 0.12));
    expect(media.ipadVideoBitrate(1920, 1080, 30, 'hevc')).toBe(Math.round(1920 * 1080 * 30 * 0.12 * 0.6));
    expect(media.ipadVideoBitrate(320, 180, 30, 'hevc')).toBe(3e6);
    expect(media.ipadVideoBitrate(3840, 4320, 60, 'hevc')).toBe(24e6); // 0.6 x the 40 Mbps H.264 ceiling
    for (const encoder of ['hevc_videotoolbox', 'hevc_nvenc', 'hevc_qsv', 'hevc_amf', 'libx265']) {
      const args = media.ipadCodecArgs({ codec: 'hevc', encoder }, 5e6).join(' ');
      expect(args).toContain('-tag:v hvc1');
      expect(args).toContain(`-c:v ${encoder}`);
      expect(args).toContain('-profile:v main');
    }
    expect(media.ipadCodecArgs({ codec: 'h264', encoder: 'libx264' }, 5e6).join(' ')).toContain('-profile:v high');
  });

  it('bakes trim, bounce (60 s at most), reverse and timelapse', () => {
    const probe = { duration: 10 };
    const trim = media.bakePlan(probe, { trimStart: 0.2, trimEnd: 0.7 }, 30);
    expect(trim).toMatchObject({ trimmed: true, start: 2 });
    expect(trim.duration).toBeCloseTo(5, 9);
    const bounce = media.bakePlan(probe, { mode: 'bounce' }, 30);
    expect(bounce.bounce).toBe(true);
    expect(bounce.outDuration).toBeCloseTo((2 * 300 - 2) / 30, 6);
    expect(media.bakePlan({ duration: 90 }, { mode: 'bounce' }, 30)).toMatchObject({ bounce: false, unbaked: ['bounce'] });
    expect(media.bakePlan(probe, { rate: -1 }, 30)).toMatchObject({ reverse: true });
    expect(media.bakePlan(probe, { mode: 'timelapse', timelapseInterval: 2 }, 30)).toMatchObject({ outFps: 1, outDuration: 600 });
  });

  it('reads alpha, HDR and colour matrix from ffmpeg', () => {
    expect(media.parseIpadProbe('Duration: 00:00:02.50, start: 0\n  Stream #0:0: Video: hap (Hap5 / 0x35706148), rgba(progressive), 320x180, 30 fps'))
      .toMatchObject({ codec: 'hap', alpha: true, duration: 2.5, width: 320 });
    expect(media.parseIpadProbe('  Stream #0:0: Video: vp9 (Profile 0), yuv420p(tv, progressive), 320x180, 30 fps\n      alpha_mode      : 1'))
      .toMatchObject({ alpha: true });
    expect(media.parseIpadProbe('  Stream #0:0: Video: h264 (High), yuv420p(tv, smpte170m), 720x480, 29.97 fps'))
      .toMatchObject({ alpha: false, matrix: 'bt601' });
  });
});

describe('Export for iPad: conversion of every source kind', () => {
  const fixtures: Record<string, string> = {};
  beforeAll(async () => {
    ctx = await media.ipadMediaContext({ ffmpegPath: ffmpeg, cacheDir });
    fixtures.hap = make('hap.mov', ['-f', 'lavfi', '-i', src('320x180', 30, 2), '-c:v', 'hap']);
    fixtures.hapq = make('hapq.mov', ['-f', 'lavfi', '-i', src('320x180', 30, 2), '-c:v', 'hap', '-format', 'hap_q']);
    fixtures.hapAlpha = make('hap-alpha.mov', ['-f', 'lavfi', '-i', `${src('320x180', 30, 2)},${ALPHA}`, '-c:v', 'hap', '-format', 'hap_alpha']);
    fixtures.prores = make('prores-hq.mov', ['-f', 'lavfi', '-i', src('320x180', 25, 2), ...tone, '-shortest', '-c:v', 'prores_ks', '-profile:v', '3', '-pix_fmt', 'yuv422p10le', '-c:a', 'pcm_s16le']);
    fixtures.prores4444 = make('prores-4444.mov', ['-f', 'lavfi', '-i', `${src('320x180', 30, 2)},${ALPHA}`, '-c:v', 'prores_ks', '-profile:v', '4', '-pix_fmt', 'yuva444p10le', '-alpha_bits', '16']);
    fixtures.h264 = make('h264-60.mp4', ['-f', 'lavfi', '-i', src('640x360', 60, 2), ...tone, '-shortest', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac']);
    fixtures.hevc = make('hevc.mp4', ['-f', 'lavfi', '-i', src('480x270', 24, 2), '-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=error', '-tag:v', 'hvc1']);
    fixtures.vp9Alpha = make('vp9-alpha.webm', ['-f', 'lavfi', '-i', `${src('320x180', 30, 2)},${ALPHA}`, '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '2M']);
    fixtures.hdr = make('hdr-4k60.mp4', ['-f', 'lavfi', '-i', src('3840x2160', 60, 1), '-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=error',
      '-pix_fmt', 'yuv420p10le', '-color_primaries', 'bt2020', '-color_trc', 'smpte2084', '-colorspace', 'bt2020nc', '-tag:v', 'hvc1']);
    const seq = path.join(dir, 'seq');
    fs.mkdirSync(seq);
    execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `${src('320x180', 15, 1)},${ALPHA}`, path.join(seq, 'f%03d.png')]);
    fixtures.sequence = seq;
  }, 300000);

  const cases: { name: string; key: string; need: number; target?: { tier: string; fps: number }; size: [number, number]; fps: number; duration: number; alpha?: boolean }[] = [
    { name: 'HAP', key: 'hap', need: 200, size: [320, 180], fps: 30, duration: 2 },
    { name: 'HAP Q', key: 'hapq', need: 200, size: [320, 180], fps: 30, duration: 2 },
    { name: 'HAP Alpha', key: 'hapAlpha', need: 200, size: [320, 360], fps: 30, duration: 2, alpha: true },
    { name: 'ProRes 422 HQ (with sound)', key: 'prores', need: 200, size: [320, 180], fps: 25, duration: 2 },
    { name: 'ProRes 4444', key: 'prores4444', need: 200, size: [320, 360], fps: 30, duration: 2, alpha: true },
    { name: 'H.264 60 fps (with sound) for Every iPad', key: 'h264', need: 400, size: [640, 360], fps: 30, duration: 2 },
    { name: 'H.264 60 fps for a 60 fps export', key: 'h264', need: 400, target: { tier: 'all', fps: 60 }, size: [640, 360], fps: 60, duration: 2 },
    { name: 'HEVC', key: 'hevc', need: 200, size: [480, 270], fps: 24, duration: 2 },
    { name: 'VP9 alpha WebM', key: 'vp9Alpha', need: 200, size: [320, 360], fps: 30, duration: 2, alpha: true },
    { name: 'PNG sequence with alpha', key: 'sequence', need: 200, size: [320, 360], fps: 15, duration: 1, alpha: true },
    { name: '4K60 HDR, scaled to the need', key: 'hdr', need: 1000, size: [1250, 704], fps: 30, duration: 1 },
    { name: '4K60 HDR, M-series', key: 'hdr', need: 4000, target: { tier: 'high', fps: 30 }, size: [3840, 2160], fps: 60, duration: 1 },
  ];

  for (const c of cases) {
    it(`${c.name}: hevc/hvc1 or h264, 8-bit 4:2:0, ${c.size.join('x')} at ${c.fps} fps, keyframe a second, no sound`, async () => {
      const descriptor = c.key === 'sequence'
        ? { kind: 'sequence', path: fixtures.sequence, frames: fs.readdirSync(fixtures.sequence).sort().map(f => path.join(fixtures.sequence, f)), fps: 15 }
        : { path: fixtures[c.key] };
      const { job, result } = await convert(descriptor, { longEdge: c.need }, c.target);
      expect(result.cached).toBe(false);
      expect(job.expected).toMatchObject({ width: c.size[0], height: c.size[1], fps: c.fps, alpha: c.alpha ? 'stacked' : 'none' });
      const info = inspect(result.path);
      expect(['hevc', 'h264']).toContain(info.codec);
      expect(info.codec).toBe(ctx.video.codec);
      if (info.codec === 'hevc') expect(info.tag).toBe('hvc1');
      expect(info.pixelFormat).toBe('yuv420p');
      expect([info.width, info.height]).toEqual(c.size);
      expect(info.fps).toBe(c.fps);
      expect(Math.abs(info.duration - c.duration)).toBeLessThanOrEqual(1 / c.fps + 1e-3);
      expect(maxKeyGap(info)).toBeLessThanOrEqual(1.0001);
      expect(info.hasAudio).toBe(false);
      expect(result.meta).toMatchObject({ width: c.size[0], height: c.size[1], codec: ctx.video.codec });
      if (c.key === 'hdr') expect(info.transfer).toBeNull();
      if (c.alpha) {
        // The bottom half, expanded from video range as the iPad's shader does, is the source alpha.
        const [w, h] = [c.size[0], c.size[1] / 2];
        const input = c.key === 'sequence' ? path.join(fixtures.sequence, 'f%03d.png') : fixtures[c.key];
        const decode = c.key === 'vp9Alpha' ? ['-c:v', 'libvpx-vp9'] : [];
        const source = execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', ...decode, '-i', input,
          '-vf', 'format=yuva444p,alphaextract,format=gray', '-frames:v', '10', '-f', 'rawvideo', '-'], { maxBuffer: 64 * 1024 * 1024 });
        const matte = raw(result.path, `crop=${w}:${h}:0:${h},scale=in_range=tv:out_range=pc,format=gray`);
        expect(matte.length).toBe(source.length);
        expect(meanDiff(source, matte)).toBeLessThanOrEqual(2);
      }
    }, 180000);
  }

  for (const video of [{ codec: 'hevc', encoder: 'libx265' }, { codec: 'h264', encoder: 'libx264' }]) {
    it(`falls back to ${video.encoder} with the same picture and matte`, async () => {
      const source = await media.probeIpadMediaSource(ffmpeg, { path: fixtures.hapAlpha });
      const job = media.planIpadMediaJob(source, 200, { tier: 'all', fps: 30 }, { ...ctx, video });
      const result = await media.runIpadMediaJob(job, {});
      const info = inspect(result.path);
      expect(info).toMatchObject({ codec: video.codec, pixelFormat: 'yuv420p', width: 320, height: 360, fps: 30, hasAudio: false });
      if (video.codec === 'hevc') expect(info.tag).toBe('hvc1');
      expect(maxKeyGap(info)).toBeLessThanOrEqual(1.0001);
      const sourceAlpha = raw(fixtures.hapAlpha, 'format=yuva444p,alphaextract,format=gray');
      expect(meanDiff(sourceAlpha, raw(result.path, 'crop=320:180:0:180,scale=in_range=tv:out_range=pc,format=gray'))).toBeLessThanOrEqual(2);
    }, 120000);
  }

  it('bakes a trim and a bounce into the file', async () => {
    const trimmed = await convert({ path: fixtures.hevc, playback: { trimStart: 0.25, trimEnd: 0.75 } }, 200);
    expect(Math.abs(inspect(trimmed.result.path).duration - 1)).toBeLessThanOrEqual(1 / 24 + 1e-3);
    const bounced = await convert({ path: fixtures.hap, playback: { mode: 'bounce' } }, 200);
    const info = inspect(bounced.result.path);
    expect(info.frames).toBe(2 * 60 - 2);
    // The way back mirrors the way out: frame 59 + k equals frame 59 - k.
    const frames = raw(bounced.result.path, 'scale=32:18,format=gray', 118);
    const frame = (n: number) => frames.subarray(n * 576, (n + 1) * 576);
    expect(meanDiff(frame(61), frame(57))).toBeLessThan(4);
    expect(meanDiff(frame(61), frame(10))).toBeGreaterThan(4);
  }, 120000);

  it('makes images JPEG, PNG with alpha, upright from EXIF, within the long-edge rule', async () => {
    const big = make('wide.jpg', ['-f', 'lavfi', '-i', 'testsrc2=s=2400x1200', '-frames:v', '1']);
    const wide = await convert({ path: big }, 500);
    expect(wide.result.path.endsWith('.jpg')).toBe(true);
    expect(inspect(wide.result.path)).toMatchObject({ width: 1024, height: 512 });

    // A 64x32 picture, left half red, saved with EXIF orientation 6 (turn 90 degrees clockwise).
    const plain = make('half.jpg', ['-f', 'lavfi', '-i', 'color=c=red:s=32x32,pad=64:32:0:0:color=blue', '-frames:v', '1', '-q:v', '2']);
    const bytes = fs.readFileSync(plain);
    const tiff = Buffer.from([0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0, 0, 0]);
    const app1 = Buffer.concat([Buffer.from([0xff, 0xe1]), Buffer.from([0, 2 + 6 + tiff.length]), Buffer.from('Exif\0\0', 'latin1'), tiff]);
    const turned = path.join(dir, 'turned.jpg');
    fs.writeFileSync(turned, Buffer.concat([bytes.subarray(0, 2), app1, bytes.subarray(2)]));
    const upright = await convert({ path: turned }, 100);
    expect(upright.source.orientation).toBe(6);
    expect(inspect(upright.result.path)).toMatchObject({ width: 32, height: 64 });
    const rgb = raw(upright.result.path, 'format=rgb24', 1);
    const px = (x: number, y: number) => [...rgb.subarray((y * 32 + x) * 3, (y * 32 + x) * 3 + 3)];
    expect(px(16, 8)[0]).toBeGreaterThan(200); // the red half is now on top
    expect(px(16, 56)[2]).toBeGreaterThan(200);

    const cutout = make('cutout.png', ['-f', 'lavfi', '-i', `testsrc2=s=200x100,${ALPHA}`, '-frames:v', '1']);
    const png = await convert({ path: cutout }, 100);
    expect(png.result.path.endsWith('.png')).toBe(true);
    expect(inspect(png.result.path)).toMatchObject({ width: 200, height: 100, alpha: true });
    const opaque = make('opaque.png', ['-f', 'lavfi', '-i', 'testsrc2=s=200x100,format=rgba', '-frames:v', '1']);
    expect((await convert({ path: opaque }, 100)).result.path.endsWith('.jpg')).toBe(true);
  }, 120000);

  it('turns an animated GIF into video and the soundtrack into 48 kHz stereo AAC', async () => {
    const gif = make('anim.gif', ['-f', 'lavfi', '-i', src('160x90', 10, 1)]);
    const anim = await convert({ path: gif }, 100);
    expect(anim.source.kind).toBe('video');
    expect(inspect(anim.result.path).codec).toBe(ctx.video.codec);
    const wav = make('mix.wav', ['-f', 'lavfi', '-i', 'sine=frequency=330:duration=2:sample_rate=44100', '-ac', '1']);
    const sound = await convert({ kind: 'soundtrack', path: wav }, null);
    expect(sound.result.path.endsWith('.m4a')).toBe(true);
    const text = String(spawnSync(ffmpeg, ['-hide_banner', '-i', sound.result.path], { encoding: 'utf8' }).stderr);
    expect(text).toMatch(/Audio: aac \(LC\)[^\n]*48000 Hz, stereo/);
    expect(text).not.toMatch(/Video:/);
  }, 120000);

  it('a second export of the same media converts nothing and is at least 5x faster', async () => {
    fs.rmSync(cacheDir, { recursive: true, force: true });
    const items = ['hap', 'hapAlpha', 'prores', 'h264', 'vp9Alpha'].map(key => ({ path: fixtures[key] }));
    const run = async () => {
      const started = performance.now();
      const results = [];
      for (const item of items) results.push((await convert(item, 300)).result);
      return { ms: performance.now() - started, results };
    };
    const first = await run();
    expect(first.results.map(r => r.cached)).toEqual(items.map(() => false));
    expect(first.results.every(r => !r.cached)).toBe(true);
    const second = await run();
    expect(second.results.every(r => r.cached)).toBe(true);
    expect(second.results.map(r => r.path)).toEqual(first.results.map(r => r.path));
    expect(second.ms * 5).toBeLessThan(first.ms);
    // A changed setting is a new conversion.
    expect((await convert(items[0], 300, { tier: 'all', fps: 60 })).result.cached).toBe(true); // 30 fps source: same output
    expect((await convert({ path: fixtures.h264 }, 300, { tier: 'all', fps: 60 })).result.cached).toBe(false);
  }, 300000);

  it('cancel stops the conversion and leaves nothing in the cache', async () => {
    const source = await media.probeIpadMediaSource(ffmpeg, { path: fixtures.hdr });
    const job = media.planIpadMediaJob(source, 4000, { tier: 'high', fps: 60 }, { ...ctx, cacheDir: path.join(dir, 'cancel-cache'), video: { codec: 'hevc', encoder: 'libx265' } });
    const controller = new AbortController();
    const running = media.runIpadMediaJob(job, { signal: controller.signal });
    setTimeout(() => controller.abort(), 300);
    await expect(running).rejects.toMatchObject({ name: 'AbortError' });
    const left = fs.readdirSync(path.join(dir, 'cancel-cache')).filter(f => f !== 'index.json');
    expect(left).toEqual([]);
  }, 60000);

  it('waits while the Video Converter runs', async () => {
    let busy = true;
    const source = await media.probeIpadMediaSource(ffmpeg, { path: fixtures.hapq });
    const job = media.planIpadMediaJob(source, 200, { tier: 'all', fps: 30 }, { ...ctx, cacheDir: path.join(dir, 'busy-cache') });
    let done = false;
    const running = media.runIpadMediaJob(job, { isVideoConverterBusy: () => busy }).then((r: any) => { done = true; return r; });
    await new Promise(resolve => setTimeout(resolve, 1200));
    expect(done).toBe(false);
    expect(media.ipadMediaQueueBusy()).toBe(false);
    busy = false;
    expect((await running).cached).toBe(false);
  }, 60000);
});
