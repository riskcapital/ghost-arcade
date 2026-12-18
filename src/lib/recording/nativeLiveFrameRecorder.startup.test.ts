import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Every core call the recorder makes, in order, and which one should fail. */
const calls: string[] = [];
let failAt: string | null = null;
const step = async <T>(name: string, value: T): Promise<T> => {
  calls.push(name);
  if (failAt === name) throw new Error(`${name} failed`);
  return value;
};
const status = { output_width: 1920, output_height: 1080, output_refresh_hz: 60, target_fps: 60, output_format: 'bgra8unorm' };

vi.mock('../bridge', () => ({
  isElectron: true,
  invoke: vi.fn(async (method: string, args: { kind?: string; action?: string }) => {
    if (method === 'native_renderer_set_record_target') return step(args.kind === 'none' ? 'clear_target' : 'set_target', {});
    if (method === 'native_renderer_get_record_target_state') return step('target_state', { width: 640, height: 360, frame: 3 });
    if (method === 'mp4_frame_encoder_live_control') return step(`live_${args.action}`, { success: true, frames: 0 });
    return null;
  }),
}));
vi.mock('../stores/media', () => ({ mediaLibrary: { addItem: vi.fn() } }));
vi.mock('../storage/assetRegistry', () => ({ pathToFileUrl: (p: string) => `file://${p}` }));
let statusCalls = 0;
vi.mock('../api/native-renderer', () => ({
  getNativeRendererCapabilities: vi.fn(async () => ({
    core_capabilities_confirmed: true,
    implemented_methods: ['export_frame_snapshot'],
    features: { native_recording: true, native_frame_export: true, frame_snapshot_export: true },
  })),
  getNativeRendererFrameSnapshot: vi.fn(async () => step('probe', { width: 1280, height: 720, dark_frame: false, nonzero_pixels: 10 })),
  getNativeRendererStatus: vi.fn(async () => step(`status${++statusCalls}`, status)),
  submitNativeRendererCommands: vi.fn(async (cmds: Array<{ width: number }>) => step(cmds[0].width === 1280 ? 'set_output' : 'restore_output', {})),
}));
vi.mock('./offlineRender', () => ({
  startNativeMp4FrameEncoder: vi.fn(async () => step('encoder', { jobId: 'job', width: 1, height: 1, fps: 30, pixelFormat: 'rgba', extension: 'mp4', mime: 'video/mp4', tempDir: '/tmp' })),
  writeNativeMp4Frame: vi.fn(),
  finishNativeMp4FrameEncoder: vi.fn(),
  cancelNativeMp4FrameEncoder: vi.fn(async () => { calls.push('cancel_encoder'); }),
  promptSaveMp4: vi.fn(),
  thumbnailFromVideoUrl: vi.fn(),
  writeNativeRendererMp4Frame: vi.fn(),
  formatErr: (e: unknown) => String(e),
}));

import { startNativeRendererLiveFrameRecording } from './nativeLiveFrameRecorder';

beforeEach(() => {
  calls.length = 0;
  failAt = null;
  statusCalls = 0;
  vi.stubGlobal('window', { setInterval: () => 0, clearInterval: () => {}, requestAnimationFrame: () => 0, cancelAnimationFrame: () => {} });
});

describe('native live recorder start-up is one transaction', () => {
  it('a live layer take: every failing step rolls back the record target', async () => {
    for (const failing of ['set_target', 'status2', 'encoder', 'live_start']) {
      calls.length = 0;
      statusCalls = 0;
      failAt = failing;
      await expect(startNativeRendererLiveFrameRecording({
        width: 1920, height: 1080, liveClock: true, source: { kind: 'layer', layerId: 'a' } as never, codec: 'h264',
      })).rejects.toThrow(`${failing} failed`);
      expect(calls.filter((c) => c === 'clear_target'), `fail at ${failing}`).toHaveLength(1);
      expect(calls.at(-1)).toBe('clear_target');
      if (failing === 'live_start') expect(calls).toContain('cancel_encoder');
    }
  });

  it('a live take of the output reads no frame to check its size', async () => {
    await startNativeRendererLiveFrameRecording({ width: 1920, height: 1080, liveClock: true });
    expect(calls).not.toContain('probe');
  });

  it('an offline render restores the output size whichever step fails', async () => {
    for (const failing of ['set_output', 'probe', 'status2', 'encoder']) {
      calls.length = 0;
      statusCalls = 0;
      failAt = failing;
      await expect(startNativeRendererLiveFrameRecording({ width: 1280, height: 720 })).rejects.toThrow(`${failing} failed`);
      expect(calls.filter((c) => c === 'restore_output'), `fail at ${failing}`).toHaveLength(1);
    }
  });
});
