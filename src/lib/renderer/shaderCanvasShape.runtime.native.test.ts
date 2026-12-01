import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';
import { describe, expect, it } from 'vitest';
import { closeNativeTestCore, hardwareTestPlatform as platform } from './nativeHardwareTestPlatform';
const require = createRequire(import.meta.url);
const binary = platform.binary;
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
type Command = Record<string, unknown>;
function core() {
  const child = spawn(binary, [], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, GA_NATIVE_VIDEO_BACKEND: 'hardware' },
  });
  let nextId = 0;
  let stderr = '';
  let stopped: Error | undefined;
  const pending = new Map<number, { resolve(value: any): void; reject(error: Error): void }>();
  const fail = (error: Error) => {
    stopped = error;
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  };
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', data => { stderr = (stderr + data).slice(-16000); });
  child.on('error', fail);
  child.on('exit', (code, signal) => fail(new Error(`native core exited (${code ?? signal}): ${stderr}`)));
  createInterface({ input: child.stdout }).on('line', line => {
    if (!line.trim()) return;
    try {
      const message = JSON.parse(line);
      const request = pending.get(message.id);
      if (!request) return;
      pending.delete(message.id);
      if (message.ok) request.resolve(message.result);
      else request.reject(new Error(`${message.error}: ${stderr}`));
    } catch (error) {
      fail(new Error(`invalid native core response: ${String(error)}: ${line}`));
    }
  });
  const send = (method: string, params: Command = {}, timeoutMs = 15000): Promise<any> => {
    if (stopped) return Promise.reject(stopped);
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`${method} timed out: ${stderr}`));
      }, timeoutMs);
      pending.set(id, {
        resolve: value => { clearTimeout(timer); resolve(value); },
        reject: error => { clearTimeout(timer); reject(error); },
      });
      child.stdin.write(`${JSON.stringify({ id, method, params })}\n`, error => {
        if (error) fail(error);
      });
    });
  };
  return {
    send,
    commands: (commands: Command[]) => send('submit_commands', { commands }),
    async close() {
      try { await send('shutdown', {}, 1000); } catch { /* already exited */ }
      await closeNativeTestCore(child);
    },
  };
}

// A white circle drawn aspect-correct through RENDERSIZE: it stays round when
// the picture is shown at the canvas shape.
const CIRCLE = '/*{"ISFVSN":"2","INPUTS":[]}*/ void main(){ vec2 p = (gl_FragCoord.xy - 0.5*RENDERSIZE.xy) / RENDERSIZE.y; gl_FragColor = vec4(vec3(step(length(p), 0.3)), 1.0); }';

async function circleAt(rpc: ReturnType<typeof core>, width: number, height: number) {
  await rpc.commands([
    { type: 'set_output', width, height },
    { type: 'update_isf_uniforms', shader_id: 'circle', time: 1, time_delta: 1 / 60, frame_index: 1, render_width: width, render_height: height },
    { type: 'render_isf_to_layer', layer_id: 'circle-layer' },
  ]);
  await sleep(300);
  const shot = await rpc.send('frame_snapshot', { include_pixels: true }, 60000);
  const px = Buffer.from(shot.rgba_b64, 'base64');
  let minX = shot.width, maxX = -1, minY = shot.height, maxY = -1;
  for (let y = 0; y < shot.height; y++) for (let x = 0; x < shot.width; x++) {
    if (px[(y * shot.width + x) * 4] > 128) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  }
  // Pixels of the snapshot are canvas pixels scaled evenly, so a round circle reads 1.
  // The snapshot is the canvas, so a round circle reads 1.
  return Number(((maxX - minX + 1) / (maxY - minY + 1)).toFixed(3));
}

const testSuite = platform.runnable ? describe : describe.skip;
testSuite('shaders keep their shape when the canvas changes shape', () => {
  it('stays round at 16:9, at 32:9 and back at 16:9', async () => {
    const rpc = core();
    try {
      await rpc.send('start', { config: { backend: platform.rendererBackend, width: 1920, height: 1080, target_fps: 30 } });
      await rpc.commands([
        { type: 'upsert_layer', layer_id: 'circle-layer', opacity: 1, corners: { topLeft: { x: 0, y: 1 }, topRight: { x: 1, y: 1 }, bottomRight: { x: 1, y: 0 }, bottomLeft: { x: 0, y: 0 } } },
        { type: 'precompile_shader', shader_id: 'circle', stage: 'pixel', entry: 'main', source: CIRCLE },
        { type: 'bind_isf_shader', layer_id: 'circle-layer', shader_id: 'circle' },
      ]);
      const first = await circleAt(rpc, 1920, 1080);
      const wide = await circleAt(rpc, 3840, 1080);
      const back = await circleAt(rpc, 1920, 1080);
      console.log('circle roundness', { first, wide, back });
      expect(first).toBeGreaterThan(0.9); expect(first).toBeLessThan(1.1);
      expect(wide).toBeGreaterThan(0.9); expect(wide).toBeLessThan(1.1);
      expect(back).toBeGreaterThan(0.9); expect(back).toBeLessThan(1.1);
    } finally { await rpc.close(); }
  }, 60000);
});
