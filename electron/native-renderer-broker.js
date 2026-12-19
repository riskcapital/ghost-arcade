import { spawn } from 'child_process';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import {
  applyCoreIpcFramesEnv,
  coreIpcFramesWanted,
  coreIpcRawReplies,
  createCoreOutputReader,
  decodeCoreLine,
  encodeCoreRequest,
  isCoreIpcFramesHello,
  takeReplyBytesOption,
} from './core-ipc-frames.js';

const require = createRequire(import.meta.url);
const COMMAND_PREFIX = 'native_renderer_';
const SOURCE_FRAME_FILE_HANDOFF_B64_THRESHOLD = 512 * 1024;
const VIDEO_FRAME_PREFETCH_TIMEOUT_MS = 8000;
// How long a failed write to the core waits for the core's exit, which names
// the reason, before the request is rejected with the write error itself.
const WRITE_FAILURE_EXIT_GRACE_MS = 1000;
const HANDSHAKE_FAILED = 'Native render core capabilities handshake failed';
// One core stall trips every in-flight RPC at once. Roll those up instead of
// emitting a line per failure for a condition the operator cannot act on.
const TRANSIENT_RPC_FAILURE_LOG_WINDOW_MS = 5000;
const SOFTWARE_ADAPTER_NAME = /llvmpipe|lavapipe|swiftshader|software|microsoft basic render|\bwarp\b/i;
const defaultDecodeBackend = (platform = process.platform) => (platform === 'win32' ? 'ffmpeg_d3d11va' : 'ffmpeg_software');
const STATIC_IMAGE_EXTENSIONS = new Set([
  '.avif',
  '.bmp',
  '.gif',
  '.jpg',
  '.jpeg',
  '.png',
  '.tga',
  '.tif',
  '.tiff',
  '.webp',
]);
const VIDEO_EXTENSIONS = new Set([
  '.avi',
  '.m4v',
  '.mkv',
  '.mov',
  '.mp4',
  '.mpeg',
  '.mpg',
  '.ogv',
  '.webm',
]);
const NATIVE_EFFECT_PASS_DESCRIPTORS = [
  { id: 'invert', code: 1 },
  { id: 'grayscale', code: 2 },
  { id: 'brightness', code: 3 },
  { id: 'contrast', code: 4 },
  { id: 'gamma', code: 5 },
  { id: 'saturation', code: 6 },
  { id: 'hue', code: 7 },
  { id: 'posterize', code: 8 },
  { id: 'noise', code: 9 },
  { id: 'pixelate', code: 10 },
  { id: 'vignette', code: 11 },
  { id: 'rgb-shift', code: 12 },
  { id: 'scanlines', code: 13 },
  { id: 'blur', code: 14 },
  { id: 'chromatic-aberration', code: 15 },
  { id: 'glitch', code: 16 },
  { id: 'exposure', code: 17 },
  { id: 'vibrance', code: 18 },
  { id: 'temperature-tint', code: 19 },
  { id: 'sharpen', code: 20 },
  { id: 'directional-blur', code: 21 },
  { id: 'zoom-blur', code: 22 },
  { id: 'radial-blur', code: 23 },
  { id: 'kaleidoscope', code: 24 },
  { id: 'mirror', code: 25 },
  { id: 'chroma-key', code: 26 },
  { id: 'luma-key', code: 27 },
  { id: 'difference-key', code: 28 },
  { id: 'erode', code: 29 },
  { id: 'dilate', code: 30 },
  { id: 'wave', code: 31 },
  { id: 'fisheye', code: 32 },
  { id: 'lens-distortion', code: 33 },
  { id: 'twirl', code: 34 },
  { id: 'pinch-bulge', code: 35 },
  { id: 'edge-detect', code: 36 },
  { id: 'film-grain', code: 37 },
  { id: 'filmic-tonemap', code: 38 },
  { id: 'bloom', code: 39 },
  { id: 'colorama', code: 40 },
  { id: 'edge-feather', code: 41 },
  { id: 'dither', code: 42 },
  { id: 'outline', code: 43 },
  { id: 'emboss', code: 44 },
  { id: 'crt', code: 45 },
  { id: 'thermal', code: 46 },
  { id: 'night-vision', code: 47 },
  { id: 'blob-track', code: 48 },
  { id: 'blob-contour', code: 49 },
  { id: 'blob-heatmap', code: 50 },
  { id: 'tilt-shift', code: 51 },
  { id: 'halation', code: 52 },
  { id: 'anamorphic-streak', code: 53 },
  { id: 'heat-haze', code: 54 },
  { id: 'curves', code: 55 },
  { id: 'selective-color', code: 56 },
  { id: 'false-color', code: 57 },
  { id: 'shadow-recovery', code: 58 },
  { id: 'highlight-rolloff', code: 59 },
  { id: 'color-balance', code: 60 },
  { id: 'lift-gamma-gain', code: 61 },
  { id: 'strobe-flash', code: 62 },
  { id: 'fm-scanlines', code: 63 },
  { id: 'vhs', code: 64 },
  { id: 'plasma', code: 65 },
  { id: 'halftone', code: 66 },
  { id: 'toon', code: 67 },
  { id: 'kuwahara', code: 68 },
  { id: 'defocus-bokeh', code: 69 },
  { id: 'god-rays', code: 70 },
  { id: 'displacement', code: 71 },
  { id: 'polar-transform', code: 72 },
  { id: 'oil-paint', code: 73 },
  { id: 'watercolor', code: 74 },
  { id: 'comic-ink', code: 75 },
  { id: 'crosshatch', code: 76 },
  { id: 'linocut', code: 77 },
  { id: 'dot-matrix', code: 78 },
  { id: 'ascii', code: 79 },
  { id: 'matrix-rain', code: 80 },
  { id: 'binary-code', code: 81 },
  { id: 'block-mosaic', code: 82 },
  { id: 'number-grid', code: 83 },
  { id: 'braille-pattern', code: 84 },
  { id: 'circuit-board', code: 85 },
  { id: 'stained-glass', code: 86 },
  { id: 'woven-fabric', code: 87 },
  { id: 'mosaic-tile', code: 88 },
  { id: 'neon-outline', code: 89 },
  { id: 'topo-map', code: 90 },
  { id: 'led-wall', code: 91 },
  { id: 'hex-grid', code: 92 },
  { id: 'geometric-tile', code: 93 },
  { id: 'spiral-tile', code: 94 },
  { id: 'voronoi-shatter', code: 95 },
  { id: 'thermal-contour', code: 96 },
  { id: 'phase-lab', code: 97 },
  { id: 'lens-dirt', code: 98 },
  { id: 'diffusion-promist', code: 99 },
  { id: 'compression-artifacts', code: 100 },
  { id: 'datamosh-lite', code: 101 },
  { id: 'scanline-drift', code: 102 },
  { id: 'tape-dropout', code: 103 },
  { id: 'ripple-caustics', code: 104 },
  { id: 'shockwave', code: 105 },
  { id: 'droste-recursive', code: 106 },
  { id: 'slit-scan', code: 107 },
  { id: 'fractal-warp', code: 108 },
  { id: 'fluid-distort', code: 109 },
  { id: 'wormhole', code: 110 },
  { id: 'vhs-full-deck', code: 111 },
  { id: 'topo-warp', code: 112 },
  { id: 'strobe-sequencer', code: 113 },
  { id: 'mirror-shards', code: 114 },
  { id: 'rorschach-mirror', code: 115 },
  { id: 'glitch-quilt', code: 116 },
  { id: 'poster-tear', code: 117 },
  { id: 'paint-peel', code: 118 },
  { id: 'liquid-glass', code: 119 },
  { id: 'crystal-refract', code: 120 },
  { id: 'infinite-mirror', code: 121 },
  { id: 'tunnel-flight', code: 122 },
  { id: 'volumetric-fog-overlay', code: 123 },
  { id: 'rain-fog-snow-overlay', code: 124 },
  { id: 'particle-overlay-fx', code: 125 },
  { id: 'glint-starburst', code: 126 },
  { id: 'emboss-relight', code: 127 },
  { id: 'pixel-sort', code: 128 },
  { id: 'neon-tube-trace', code: 129 },
  { id: 'hologram-scan', code: 130 },
  { id: 'laser-slice', code: 131 },
  { id: 'aura-field', code: 132 },
  { id: 'smoke-disintegrate', code: 133 },
  { id: 'shimmer-cloth', code: 134 },
  { id: 'cellular-automata-burn', code: 135 },
  { id: 'spectral-prism-tunnel', code: 136 },
  { id: 'led-volume', code: 137 },
  { id: 'audio-shock-bloom', code: 138 },
  { id: 'analog-feedback-rack', code: 139 },
  { id: 'club-laser-grid', code: 140 },
  { id: 'ghost-exposure', code: 141 },
  { id: 'dream-diffusion', code: 142 },
  { id: 'ghost-double', code: 143 },
  { id: 'depth-parallax', code: 144 },
  { id: 'pixel-sand', code: 145 },
  { id: 'point-cloud-dissolve', code: 146 },
  { id: 'explode3-d', code: 147 },
  { id: 'terrain3-d', code: 148 },
  { id: 'wrapped-terrain', code: 149 },
  { id: 'string-orb', code: 150 },
  { id: 'sphere-wireframe', code: 151 },
  { id: 'voxel-cube-cluster', code: 152 },
  { id: 'mobius-lattice', code: 153 },
  { id: 'crystal-shard-field', code: 154 },
  { id: 'tube-lattice', code: 155 },
  { id: 'disco-mirror-ball', code: 156 },
  { id: 'lissajous-knot', code: 157 },
  { id: 'helix-particle-stream', code: 158 },
  { id: 'donut-constellation', code: 159 },
  { id: 'sphere-project', code: 160 },
  { id: 'cube-project', code: 161 },
  { id: 'cylinder-wrap', code: 162 },
  { id: 'torus-tunnel', code: 163 },
  { id: 'diamond-gem', code: 164 },
  { id: 'shatter3-d', code: 165 },
  { id: 'mobius-strip', code: 166 },
  { id: 'voxel-displace', code: 167 },
  { id: 'wave-surface', code: 168 },
  { id: 'prism-split', code: 169 },
  { id: 'origami-fold', code: 170 },
  { id: 'mirror-room', code: 171 },
  { id: 'geometric-tile-pro', code: 172 },
  { id: 'shingle-stack', code: 173 },
  { id: 'time-smear', code: 174 },
  { id: 'chronophoto', code: 175 },
  { id: 'optical-flow-datamosh', code: 176 },
  { id: 'flow-field-trails', code: 177 },
  { id: 'reaction-diffusion', code: 178 },
  { id: 'feedback-zoom', code: 179 },
  { id: 'motion-trails', code: 180 },
  { id: 'echo-repeat', code: 181 },
  { id: 'light-paint', code: 182 },
  { id: 'recursive-echo', code: 183 },
  { id: 'cube-lut', code: 184 },
  { id: 'paint-drip', code: 185 },
  { id: 'ink-flow', code: 186 },
  { id: 'block-corrupt', code: 187 },
  { id: 'data-bend', code: 188 },
  { id: 'custom-fx', code: 900 },
];

function nativeGraphReadinessId(id) {
  return id === 'smoke-3d' ? 'native-3d-smoke-graph' : `native-${id}-graph`;
}

function nativeGraphReadinessSpecs(capabilities) {
  const manifest = Array.isArray(capabilities?.native_graph_instrument_manifest)
    ? capabilities.native_graph_instrument_manifest
    : [];
  return manifest
    .map((entry) => {
      const id = String(entry?.id || '');
      if (!id) return null;
      return {
        id,
        label: String(entry?.label || `Native ${id} graph`),
        // 'runtime': the app sends the shaders with each graph (Interactive
        // 3D, video synthesizer), so an empty shader list is complete.
        shaderSource: entry?.shader_source === 'runtime' ? 'runtime' : 'builtin',
        shaderIds: Array.isArray(entry?.shader_ids) ? entry.shader_ids.map(String) : [],
        shaderCount: Number(entry?.shader_count ?? NaN),
        features: Array.isArray(entry?.features) ? entry.features.map(String) : [],
        renderTarget: String(entry?.render_target || ''),
        sourceUriPrefix: String(entry?.source_uri_prefix || ''),
        parity: String(entry?.parity || ''),
      };
    })
    .filter(Boolean);
}

function looksLikeStaticImageUri(uri) {
  const clean = String(uri || '').split('#')[0].split('?')[0].toLowerCase();
  if (!clean) return false;
  return STATIC_IMAGE_EXTENSIONS.has(path.extname(clean));
}

function looksLikeVideoUri(uri) {
  const clean = String(uri || '').split('#')[0].split('?')[0].toLowerCase();
  if (!clean) return false;
  return VIDEO_EXTENSIONS.has(path.extname(clean));
}

const RENDERER_COMMANDS = [
  'native_renderer_start',
  'native_renderer_stop',
  'native_renderer_submit_batch',
  'native_renderer_submit_commands',
  'native_renderer_schedule_launch', 'native_renderer_cancel_launch', 'native_renderer_launch_status',
  'native_renderer_run_compute_graph',
  'native_renderer_take_graph_readbacks',
  'native_renderer_upload_source_gpu_shared_texture',
  'native_renderer_prefetch_media',
  'native_renderer_clear_prefetch_cache',
  // File > New / open: let go of the media tray's pre-rolled videos.
  'native_renderer_release_library_prerolls',
  'native_renderer_clear_decode_preview_cache',
  'native_renderer_clear_runtime_caches',
  'native_renderer_set_vram_budget',
  'native_renderer_set_target_fps',
  'native_renderer_set_render_clock',
  'native_renderer_set_command_drain_policy',
  'native_renderer_set_auto_present_policy',
  'native_renderer_set_decode_cpu_backup_policy',
  'native_renderer_set_decode_synthetic_fallback_policy',
  'native_renderer_set_texture_pool_cap',
  'native_renderer_set_native_quality_policy',
  'native_renderer_set_shader_precompile_policy',
  'native_renderer_set_media_prefetch_policy',
  'native_renderer_set_media_drop_policy',
  'native_renderer_set_decode_preview_policy',
  'native_renderer_set_decode_target_policy',
  'native_renderer_set_decode_upload_policy',
  'native_renderer_set_decode_handoff_policy',
  'native_renderer_set_decode_estimate_cache_policy',
  'native_renderer_set_present_policy',
  'native_renderer_set_metadata_cache_caps',
  'native_renderer_attach_output_window',
  'native_renderer_detach_output_window',
  'native_renderer_audio_devices',
  'native_renderer_audio_status',
  'native_renderer_audio_output',
  'native_renderer_audio_scope',
  'native_renderer_audio_tap_start',
  'native_renderer_audio_tap_stop',
  'native_renderer_get_status',
  'native_renderer_get_layers_snapshot',
  'native_renderer_capture_layer_source_frame',
  'native_renderer_get_layer_source_readiness',
  'native_renderer_get_source_frame_readiness',
  'native_renderer_release_source_frame',
  'native_renderer_get_stats',
  // Sizes of the core's maps and GPU resources (soak test checkpoints).
  'native_renderer_memory_stats',
  'native_renderer_get_snapshot',
  'native_renderer_get_frame_snapshot',
  'native_renderer_export_frame_snapshot',
  'native_renderer_get_output_shared_texture',
  'native_renderer_get_output_shared_texture_snapshot',
  'native_renderer_get_deck_monitor_state',
  'native_renderer_set_deck_monitor_width',
  'native_renderer_get_dome_view_texture',
  // The Interactive Studio's zero-copy view of its own layer (main process sets it).
  'native_renderer_set_layer_view',
  'native_renderer_get_layer_view_texture',
  // Recording one layer / VJ row / transparent composition (main process sets it).
  'native_renderer_set_record_target',
  'native_renderer_get_slice_output_state',
  'native_renderer_get_record_target_state',
  // Linux Screens: the core presents into an X11 child of the Screen window.
  'native_renderer_attach_slice_window',
  'native_renderer_resize_slice_window',
  'native_renderer_detach_slice_window',
  // In-core GPU recording (no per-frame readback); falls back to the
  // Electron readback recorder where the core cannot encode.
  'native_renderer_start_native_recording',
  'native_renderer_stop_native_recording',
  'native_renderer_native_recording_state',
  // Syphon / Spout sender published by the core itself (main process only).
  'native_renderer_texture_share_start',
  'native_renderer_texture_share_stop',
  'native_renderer_texture_share_state',
  // One sender per sender Screen, from the Screen's own core target.
  'native_renderer_texture_share_slices_start',
  'native_renderer_texture_share_slices_stop',
  // Art-Net / sACN output sampled and sent by the core (main process only).
  'native_renderer_pixelmap_configure',
  'native_renderer_pixelmap_stop',
  'native_renderer_pixelmap_state',
  // Cameras and screen captures run by the core itself (main process only).
  'native_renderer_live_capture_start',
  'native_renderer_live_capture_stop',
  'native_renderer_live_capture_state',
  'native_renderer_live_capture_list_cameras',
  // Depth cameras (Kinect v1) through the core's ga-depthd helper.
  'native_renderer_depth_state',
  'native_renderer_depth_set',
  'native_renderer_depth_learn_background',
  'native_renderer_depth_clear_background',
  'native_renderer_depth_track',
  // LiDAR phone frames standing in for a Kinect (depth_source/push.rs).
  'native_renderer_depth_push_frame',
  // NDI senders from the core: the program, and one per NDI sender Screen.
  'native_renderer_ndi_send_start',
  'native_renderer_ndi_send_stop',
  'native_renderer_ndi_slices_start',
  'native_renderer_ndi_slices_stop',
  'native_renderer_ndi_state',
  // WLED output sampled and sent by the core (main process only).
  'native_renderer_wled_configure',
  'native_renderer_wled_stop',
  'native_renderer_wled_state',
  // How a video file will play: hardware, HAP, software (and why), or not at all.
  'native_renderer_probe_video',
  'native_renderer_set_stage3d_scene',
  'native_renderer_get_stage3d_scene_summary',
  'native_renderer_apparition_validate',
  'native_renderer_set_projection_sim_scene',
  'native_renderer_get_projection_sim_scene_summary',
  'native_renderer_set_projection_sim_meshes',
  // DataHub feeds as float textures (dataTex0..15), floats as a raw attachment.
  'native_renderer_update_data_texture',
  'native_renderer_set_projection_sim_view',
  'native_renderer_set_projection_sim_overlay',
  'native_renderer_projection_sim_view_snapshot',
  'native_renderer_apparition_sim_frame',
  'native_renderer_apparition_sim_close',
  'native_renderer_get_capabilities',
  'native_renderer_get_readiness_report',
  'native_renderer_export_snapshot_json',
  'native_renderer_reset_stats',
  // Legacy aliases kept so older renderer bundles don't explode.
  'native_renderer_set_decode_policy',
  'native_renderer_set_prefetch_policy',
  'native_renderer_get_decode_capabilities',
  'native_renderer_set_output_window',
];

const BROKER_UNSUPPORTED_COMMANDS = new Map([
  ['native_renderer_set_decode_policy', 'legacy decode policy API is not implemented by this core'],
  ['native_renderer_set_prefetch_policy', 'legacy prefetch policy API is not implemented by this core'],
]);

function normalizeSourceFrameBuffer(value) {
  if (!value) return null;
  if (Buffer.isBuffer(value)) return value;
  if (ArrayBuffer.isView(value)) {
    return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  }
  if (value instanceof ArrayBuffer) {
    return Buffer.from(value);
  }
  return null;
}

function resolveFfmpegPath(env = process.env, platform = process.platform) {
  const envPath = env?.GA_FFMPEG_PATH;
  if (envPath && fs.existsSync(envPath)) return envPath;

  try {
    const staticPath = require('ffmpeg-static');
    if (typeof staticPath === 'string' && staticPath) {
      const unpackedPath = staticPath.replace('app.asar', 'app.asar.unpacked');
      const candidate = fs.existsSync(unpackedPath) ? unpackedPath : staticPath;
      if (fs.existsSync(candidate)) {
        if (platform !== 'win32') {
          try { fs.chmodSync(candidate, 0o755); } catch {}
        }
        return candidate;
      }
    }
  } catch {
    // Fall through to PATH lookup; decode will report the real spawn error.
  }

  return platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
}

function videoFramePrefetchStatus(env = process.env, platform = process.platform) {
  return {
    available: false,
    ffmpegPath: null,
    reason: 'Electron FFmpeg video prefetch bridge is disabled; native video frames must come from the render-core decode pump',
  };
}

const STATUS_DLL_NOT_FOUND = 0xC0000135;
const STATUS_ENTRYPOINT_NOT_FOUND = 0xC0000139;
const STATUS_DLL_INIT_FAILED = 0xC0000142;
const STATUS_INVALID_IMAGE_FORMAT = 0xC000007B;
const STATUS_ACCESS_VIOLATION = 0xC0000005;
const STATUS_STACK_BUFFER_OVERRUN = 0xC0000409;

/**
 * Plain words for why the render core stopped, and what to do about it.
 *
 * The core used to fail in the log only: "Native render core exited
 * (3221225781)" while the workspace waited for a frame forever. Windows
 * reports a missing DLL as exit code 0xC0000135 before the core runs a single
 * line. That used to mean Media Foundation (absent on Windows N and KN
 * editions) or the Visual C++ runtime; the core now needs neither to start.
 */
export function describeNativeCoreExit({ code = null, signal = null, platform = process.platform, spawnError = null } = {}) {
  if (spawnError) {
    const reason = String(spawnError?.code || spawnError?.message || spawnError);
    return {
      message: `The render core could not be started (${reason}).`,
      hint: /EACCES|EPERM/i.test(reason)
        ? 'Your security software may be blocking ghost-render-core. Allow it, then press Retry.'
        : 'Reinstall Ghost Arcade, then press Retry.',
      codeLabel: reason,
    };
  }
  const unsigned = typeof code === 'number' && Number.isFinite(code) ? (code >>> 0) : null;
  const hex = unsigned !== null && unsigned > 0xFFFF ? `0x${unsigned.toString(16).toUpperCase().padStart(8, '0')}` : null;
  const codeLabel = hex ?? (unsigned !== null ? String(code) : (signal ? String(signal) : 'unknown'));
  const message = `The render core stopped (${hex ? `code ${hex}` : unsigned !== null ? `exit code ${code}` : signal ? `signal ${signal}` : 'no exit code'}).`;
  let hint = 'Press Retry. If it keeps stopping, update your graphics driver and send us the log.';
  if (unsigned === STATUS_DLL_NOT_FOUND || unsigned === STATUS_ENTRYPOINT_NOT_FOUND) {
    // The core links the C runtime in and loads Media Foundation on first use
    // (scripts/windows-core-imports.mjs checks both), so what is left is a
    // damaged or very out-of-date Windows, or a core blocked by security
    // software.
    hint = 'A Windows file the render core needs is missing. Install the latest Windows updates and restart your computer. If it still stops, reinstall Ghost Arcade and send us the log.';
  } else if (unsigned === STATUS_DLL_INIT_FAILED) {
    hint = 'A Windows component failed to start. Restart your computer, then open Ghost Arcade again.';
  } else if (unsigned === STATUS_INVALID_IMAGE_FORMAT) {
    hint = 'The render core does not match this computer. Reinstall Ghost Arcade from ghostarcade.live.';
  } else if (unsigned === STATUS_ACCESS_VIOLATION || unsigned === STATUS_STACK_BUFFER_OVERRUN || signal === 'SIGSEGV' || signal === 'SIGBUS') {
    hint = 'The render core crashed. Update your graphics driver, then press Retry. If it happens again, send us the log.';
  } else if (signal === 'SIGKILL') {
    hint = 'The system stopped the render core, usually because memory ran out. Close other apps or lower Video memory in Settings > Performance, then press Retry.';
  } else if (code === 101) {
    hint = 'The render core hit an internal error. Press Retry. If it keeps happening, send us the log.';
  }
  void platform;
  return { message, hint, codeLabel };
}

export function nativeRendererCommandNames() {
  return RENDERER_COMMANDS.slice();
}

export function createNativeRendererBroker({
  appRoot,
  resourcesPath,
  isPackaged,
  platform,
  env = process.env,
  textureShareStatusProvider = null,
  nativeEditorPreviewStatusProvider = null,
  nativeFrameEncoderStatusProvider = null,
  sharedTextureHandlePreparer = null,
  canWritePath = null,
  canReadPath = null,
  onCoreStarted = null,
}) {
  return new NativeRendererBroker({
    appRoot,
    resourcesPath,
    isPackaged,
    platform,
    env,
    textureShareStatusProvider,
    nativeEditorPreviewStatusProvider,
    nativeFrameEncoderStatusProvider,
    sharedTextureHandlePreparer,
    canWritePath,
    canReadPath,
    onCoreStarted,
  });
}

// File handoff fields the core reads and then deletes. Only the broker may
// set them, pointing at temp files it wrote itself.
const RENDERER_FILE_HANDOFF_FIELDS = new Set([
  'rgba_file', 'rgba_file_delete',
  'initial_file', 'initial_file_delete',
  'data_file', 'data_file_delete',
  'bytes_file', 'bytes_file_delete',
]);
// Commands whose path / file_path / output_path the core or broker writes to.
const RENDERER_OUTPUT_PATH_COMMANDS = new Set([
  'native_renderer_export_frame_snapshot',
  'native_renderer_export_snapshot_json',
  'native_renderer_start_native_recording',
]);

/** Remove the file handoff fields from renderer input, at any depth. */
function stripRendererFileHandoffFields(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 32) return value;
  // Pixel and buffer payloads hold no fields; do not walk them.
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return value;
  if (Array.isArray(value)) {
    if (value.length > 0 && typeof value[0] === 'number') return value;
    for (const item of value) stripRendererFileHandoffFields(item, depth + 1);
    return value;
  }
  for (const key of Object.keys(value)) {
    if (RENDERER_FILE_HANDOFF_FIELDS.has(key)) delete value[key];
    else stripRendererFileHandoffFields(value[key], depth + 1);
  }
  return value;
}

/**
 * A native graph layer may name a file for the core to read (a cloud
 * instrument's scan, `params.path`). Only paths the main process granted (the
 * user picked or dropped them, or a project referred to them) go through; any
 * other is blanked, and the instrument reports that it has no file.
 */
/** Sent in place of a refused scan path: the core fails that load instead of drawing its default. */
const DENIED_SCAN_PATH = 'denied:not-granted';

export function guardGraphLayerReadPaths(value, canReadPath, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 32) return;
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return;
  if (Array.isArray(value)) {
    if (value.length > 0 && typeof value[0] === 'number') return;
    for (const item of value) guardGraphLayerReadPaths(item, canReadPath, depth + 1);
    return;
  }
  if (value.type === 'set_native_graph_layer' && value.params && typeof value.params === 'object') {
    const guard = (holder, key) => {
      const target = holder[key];
      if (typeof target === 'string' && target && !canReadPath(target)) {
        // The core reports the layer's scan as failed (not the default scan).
        console.warn(`[native-renderer] scan path not granted, refused: ${target}`);
        holder[key] = DENIED_SCAN_PATH;
      }
    };
    for (const key of ['path', 'plyPath']) guard(value.params, key);
    // A Forge scene names its files per producer (a splat's scan).
    const scene = value.params.forge && typeof value.params.forge === 'object' ? value.params.forge : value.params;
    if (Array.isArray(scene.producers)) {
      for (const producer of scene.producers) {
        if (producer && typeof producer === 'object') guard(producer, 'path');
      }
    }
    return;
  }
  for (const key of Object.keys(value)) guardGraphLayerReadPaths(value[key], canReadPath, depth + 1);
}

class NativeRendererBroker {
  constructor({
    appRoot,
    resourcesPath,
    isPackaged,
    platform,
    env,
    textureShareStatusProvider,
    nativeEditorPreviewStatusProvider,
    nativeFrameEncoderStatusProvider,
    sharedTextureHandlePreparer,
    canWritePath,
    canReadPath,
    onCoreStarted,
  }) {
    this.appRoot = appRoot;
    this.resourcesPath = resourcesPath;
    this.isPackaged = isPackaged;
    this.platform = platform;
    this.env = env;
    this.textureShareStatusProvider =
      typeof textureShareStatusProvider === 'function' ? textureShareStatusProvider : null;
    this.nativeEditorPreviewStatusProvider =
      typeof nativeEditorPreviewStatusProvider === 'function' ? nativeEditorPreviewStatusProvider : null;
    this.nativeFrameEncoderStatusProvider =
      typeof nativeFrameEncoderStatusProvider === 'function' ? nativeFrameEncoderStatusProvider : null;
    this.sharedTextureHandlePreparer =
      typeof sharedTextureHandlePreparer === 'function' ? sharedTextureHandlePreparer : null;
    // Decides which disk paths a renderer-originated export may write.
    // Without one, renderer input cannot name an output path at all.
    this.canWritePath = typeof canWritePath === 'function' ? canWritePath : () => false;
    this.canReadPath = typeof canReadPath === 'function' ? canReadPath : () => false;
    // Told the core instance after every start that returns, whoever asked
    // for it (the editor, or the GPU-fault restart below).
    this.onCoreStarted = typeof onCoreStarted === 'function' ? onCoreStarted : null;
    this.child = null;
    this.nextId = 1;
    this.pending = new Map();
    this.writeQueue = [];
    this.pendingBytes = 0;
    this.writeBlocked = false;
    this.maxPendingBytes = 64 * 1024 * 1024;
    this.maxPendingRequests = 256;
    this.stdoutReader = createCoreOutputReader((line, blobs) => this.handleLine(line, blobs));
    // Binary payload frames (core-ipc-frames.js): asked of each core this
    // broker starts unless GA_CORE_IPC=json, used once that core says hello.
    this.coreIpcFramesWanted = coreIpcFramesWanted(env);
    this.coreIpcFrames = false;
    this.coreIpcRawReplies = false;
    this.tempFrameDir = null;
    this.tempFrameSerial = 1;
    this.tempFrameDirPromise = null;
    this.fileHandoffBytes = 0;
    this.fileHandoffJobs = 0;
    this.preparedFiles = new Map();
    this.lastStatus = makeDefaultStatus({
      backend: platform === 'darwin' ? 'metal' : platform === 'win32' ? 'd3d12' : 'vulkan',
      platform,
      last_frame_error: 'Native render core has not started',
    });
    this.stats = makeDefaultStats();
    this.capabilities = makeDefaultCapabilities({
      backend: this.lastStatus.backend,
      platform: this.platform,
      running: false,
    });
    this.coreCapabilitiesConfirmed = false;
    this.coreCapabilitiesError = 'Native render core has not started';
    // Which core process the status describes, and how the last one ended.
    // The editor compares core_instance to notice a respawn (it must resend
    // its scene) and reads the exit fields to explain a core that stopped.
    this.coreInstance = 0;
    this.coreLifecycle = {
      core_instance: 0,
      core_exited_unexpectedly: false,
      core_exit_code: null,
      core_exit_signal: null,
      core_failure_hint: null,
    };
  }

  withCoreLifecycle(status) {
    return { ...status, ...this.coreLifecycle };
  }

  getProcessId() {
    return this.child && !this.child.killed ? this.child.pid : null;
  }

  /**
   * Entry point for commands that come from the renderer process. The
   * renderer may not name files for the core to read and delete, and may
   * only export to paths the main process allows. Main-process callers,
   * which choose their own paths, use invoke() directly.
   */
  async invokeFromRenderer(command, args = {}) {
    return this.invoke(command, this.sanitizeRendererArgs(command, args));
  }

  sanitizeRendererArgs(command, args) {
    const cleaned = stripRendererFileHandoffFields(args);
    guardGraphLayerReadPaths(cleaned, this.canReadPath);
    // Only the main process may point the core at a frame sink.
    if (cleaned && typeof cleaned === 'object') {
      delete cleaned.stream_port;
      delete cleaned.stream_token;
      delete cleaned.stream_bytes;
    }
    if (RENDERER_OUTPUT_PATH_COMMANDS.has(command)) {
      const target = typeof cleaned === 'string'
        ? cleaned
        : cleaned?.path || cleaned?.file_path || cleaned?.output_path;
      if (typeof target !== 'string' || !target || !this.canWritePath(target)) {
        throw new Error(`${command}: output path is not an allowed location`);
      }
      // One path only: the core and the broker each pick the first of
      // path / file_path / output_path, so no second spelling may differ.
      if (cleaned && typeof cleaned === 'object') {
        const { path: _path, file_path: _filePath, output_path: _outputPath, ...rest } = cleaned;
        return { ...rest, path: target };
      }
    }
    return cleaned;
  }

  async invoke(command, args = {}) {
    if (this.env.GA_DISABLE_NATIVE_RENDERER === '1') {
      if (command === 'native_renderer_start') {
        this.lastStatus = makeDefaultStatus({
          backend: null,
          platform: this.platform,
          last_frame_error: 'Native renderer disabled by GA_DISABLE_NATIVE_RENDERER=1',
        });
        return this.lastStatus;
      }
      if (command === 'native_renderer_get_status') return this.lastStatus;
      if (command === 'native_renderer_get_stats') return this.stats;
      if (command === 'native_renderer_get_snapshot') return this.snapshot();
      if (command === 'native_renderer_get_frame_snapshot') return null;
      if (command === 'native_renderer_export_frame_snapshot') return null;
      if (command === 'native_renderer_get_output_shared_texture') {
        return makeDefaultOutputSharedTexture(this.platform);
      }
      if (command === 'native_renderer_get_output_shared_texture_snapshot') return null;
      if (command === 'native_renderer_get_capabilities') return this.capabilities;
      if (command === 'native_renderer_get_decode_capabilities') return this.withBrokerDecodeCapabilities(this.decodeCapabilities());
      if (command === 'native_renderer_get_readiness_report') return this.readinessReport();
      if (command === 'native_renderer_export_snapshot_json') return this.exportSnapshotJson(args);
      return null;
    }

    switch (command) {
      case 'native_renderer_start':
        return this.start(args);
      case 'native_renderer_stop':
        return this.stop();
      case 'native_renderer_audio_devices':
      case 'native_renderer_audio_status':
      case 'native_renderer_audio_output':
      case 'native_renderer_audio_scope':
        if (!this.child || this.child.killed) throw new Error('Start the native renderer first');
        return this.send(command.replace('native_renderer_', ''), args, { timeoutMs: 5000 });
      // Recording tap: stop joins the core's sender after its final flush.
      case 'native_renderer_audio_tap_start':
      case 'native_renderer_audio_tap_stop':
        if (!this.child || this.child.killed) throw new Error('Start the native renderer first');
        return this.send(command.replace('native_renderer_', ''), args, { timeoutMs: 15000 });
      case 'native_renderer_stream_output_frame':
        if (!this.child || this.child.killed) throw new Error('Start the native renderer first');
        return this.send('stream_output_frame', args, { timeoutMs: 15000 });
      case 'native_renderer_get_status':
        return this.getStatus();
      case 'native_renderer_get_stats':
        return this.getStats();
      case 'native_renderer_get_snapshot':
        return this.snapshot();
      case 'native_renderer_memory_stats':
        return this.sendIfRunning('memory_stats', args, { fallback: null, timeoutMs: 5000 });
      case 'native_renderer_capture_layer_source_frame':
        return this.sendIfRunning('capture_layer_source_frame', args, { fallback: null, timeoutMs: 5000 });
      case 'native_renderer_get_layer_source_readiness':
        return this.sendIfRunning('get_layer_source_readiness', args, { fallback: { ready: false }, timeoutMs: 2500 });
      case 'native_renderer_get_source_frame_readiness':
        return this.sendIfRunning('get_source_frame_readiness', args, { fallback: { ready: false }, timeoutMs: 2500 });
      case 'native_renderer_release_source_frame':
        return this.sendIfRunning('release_source_frame', args, { fallback: null, timeoutMs: 2500 });
      case 'native_renderer_get_frame_snapshot':
        return this.sendIfRunning('frame_snapshot', args, { fallback: null, timeoutMs: 5000 });
      case 'native_renderer_export_frame_snapshot':
        return this.sendIfRunning('export_frame_snapshot', args, { fallback: null, timeoutMs: 30000 });
      case 'native_renderer_get_output_shared_texture':
        return this.sendIfRunning('output_shared_texture', args, {
          fallback: makeDefaultOutputSharedTexture(this.platform),
          timeoutMs: 2500,
        });
      case 'native_renderer_get_output_shared_texture_snapshot':
        return this.sendIfRunning('output_shared_texture_snapshot', args, { fallback: null, timeoutMs: 10000 });
      case 'native_renderer_get_deck_monitor_state':
        return this.sendIfRunning('get_deck_monitor_state', args, { fallback: { available: false }, timeoutMs: 2500 });
      case 'native_renderer_get_dome_view_texture':
        return this.sendIfRunning('get_dome_view_texture', args, { fallback: { available: false }, timeoutMs: 2500 });
      case 'native_renderer_set_layer_view':
        return this.sendIfRunning('set_layer_view', args, { fallback: null, timeoutMs: 2500 });
      case 'native_renderer_get_layer_view_texture':
        return this.sendIfRunning('get_layer_view_texture', args, { fallback: { available: false }, timeoutMs: 2500 });
      case 'native_renderer_set_deck_monitor_width':
        return this.sendIfRunning('set_deck_monitor_width', args, { fallback: null, timeoutMs: 2500 });
      case 'native_renderer_set_stage3d_scene':
        return this.sendIfRunning('set_stage3d_scene', args, { fallback: null, timeoutMs: 2500 });
      case 'native_renderer_apparition_validate':
        return this.sendIfRunning('apparition_validate', args, { fallback: null, timeoutMs: 8000 });
      case 'native_renderer_get_stage3d_scene_summary':
        return this.sendIfRunning('get_stage3d_scene_summary', args, { fallback: null, timeoutMs: 2500 });
      case 'native_renderer_set_projection_sim_scene':
        return this.sendIfRunning('set_projection_sim_scene', args, { fallback: null, timeoutMs: 2500 });
      case 'native_renderer_get_projection_sim_scene_summary':
        return this.sendIfRunning('get_projection_sim_scene_summary', args, { fallback: null, timeoutMs: 2500 });
      case 'native_renderer_set_projection_sim_meshes':
        // Imported models can be large; give the upload room.
        return this.sendIfRunning('set_projection_sim_meshes', args, { fallback: null, timeoutMs: 20000 });
      case 'native_renderer_update_data_texture':
        return this.sendIfRunning('update_data_texture', args, { fallback: null, timeoutMs: 2500 });
      case 'native_renderer_set_projection_sim_view':
        return this.sendIfRunning('set_projection_sim_view', args, { fallback: null, timeoutMs: 2500 });
      case 'native_renderer_set_projection_sim_overlay':
        return this.sendIfRunning('set_projection_sim_overlay', args, { fallback: null, timeoutMs: 2500 });
      case 'native_renderer_projection_sim_view_snapshot':
        return this.sendIfRunning('projection_sim_view_snapshot', args, { fallback: null, timeoutMs: 5000 });
      case 'native_renderer_apparition_sim_frame':
        return this.sendIfRunning('apparition_sim_frame', args, { fallback: null, timeoutMs: 5000 });
      case 'native_renderer_apparition_sim_close':
        return this.sendIfRunning('apparition_sim_close', args, { fallback: null, timeoutMs: 2500 });
      case 'native_renderer_get_capabilities':
        return this.getCapabilities();
      case 'native_renderer_get_decode_capabilities':
        return this.getDecodeCapabilities();
      case 'native_renderer_get_readiness_report':
        return this.readinessReport();
      case 'native_renderer_export_snapshot_json':
        return this.exportSnapshotJson(args);
      case 'native_renderer_reset_stats':
        this.stats = makeDefaultStats();
        this.lastStatus = {
          ...this.lastStatus,
          ...this.videoFramePrefetchCacheStats(),
        };
        return this.sendIfRunning('reset_stats', args, { fallback: null });
      case 'native_renderer_submit_batch':
        return this.sendNativeCommandPayloadIfRunning('submit_batch', args, { fallback: null, timeoutMs: 5000 });
      case 'native_renderer_schedule_launch':
        return this.sendNativeCommandPayloadIfRunning('schedule_launch', args, { fallback: null, timeoutMs: 5000 });
      case 'native_renderer_cancel_launch':
        return this.sendNativeCommandPayloadIfRunning('cancel_launch', args, { fallback: null, timeoutMs: 5000 });
      case 'native_renderer_launch_status':
        return this.sendNativeCommandPayloadIfRunning('launch_status', args, { fallback: null, timeoutMs: 5000 });
      case 'native_renderer_submit_commands':
        return this.sendNativeCommandPayloadIfRunning('submit_commands', args, { fallback: null, timeoutMs: 5000 });
      case 'native_renderer_run_compute_graph':
        return this.sendNativeComputeGraphPayloadIfRunning('compute_graph', args, { fallback: null, timeoutMs: 10000 });
      case 'native_renderer_take_graph_readbacks':
        return this.sendNativeCommandPayloadIfRunning('take_graph_readbacks', args, { fallback: null, timeoutMs: 2000 });
      case 'native_renderer_upload_source_gpu_shared_texture':
        return this.uploadSourceGpuSharedTexture(args);
      case 'native_renderer_prefetch_media':
        return this.prefetchMedia(args);
      case 'native_renderer_clear_prefetch_cache':
        return this.clearPrefetchCache();
      case 'native_renderer_release_library_prerolls':
        return this.sendIfRunning('release_library_prerolls', args, { fallback: null, timeoutMs: 5000 });
      case 'native_renderer_set_target_fps':
        return this.sendIfRunning('set_target_fps', args, { fallback: null });
      case 'native_renderer_set_present_policy':
        return this.sendIfRunning('set_present_policy', args, { fallback: null });
      case 'native_renderer_set_command_drain_policy':
        return this.sendIfRunning('set_command_drain_policy', args, { fallback: null });
      case 'native_renderer_set_auto_present_policy':
        return this.sendIfRunning('set_auto_present_policy', args, { fallback: null });
      case 'native_renderer_attach_output_window':
        return this.sendIfRunning('attach_output_window', args, { fallback: null });
      case 'native_renderer_detach_output_window':
        return this.sendIfRunning('detach_output_window', args, { fallback: null });
      case 'native_renderer_set_output_window':
        return this.sendIfRunning('set_output_window', args, { fallback: null, timeoutMs: 15000 });
      case 'native_renderer_start_native_recording':
        return this.sendIfRunning('start_native_recording', args, { fallback: null, timeoutMs: 15000 });
      case 'native_renderer_stop_native_recording':
        // Answers at once with a stop job; the file finalizes off the render
        // loop and is polled through native_recording_state.
        return this.sendIfRunning('stop_native_recording', args, { fallback: null, timeoutMs: 15000 });
      case 'native_renderer_attach_slice_window':
        // Creating a window and a Vulkan surface takes a moment on a cold
        // driver; the Screen window waits on the answer before it loads.
        return this.sendIfRunning('attach_slice_window', args, { fallback: null, timeoutMs: 15000 });
      case 'native_renderer_resize_slice_window':
        return this.sendIfRunning('resize_slice_window', args, { fallback: null });
      case 'native_renderer_detach_slice_window':
        return this.sendIfRunning('detach_slice_window', args, { fallback: null, timeoutMs: 5000 });
      case 'native_renderer_native_recording_state':
        return this.sendIfRunning('native_recording_state', args, { fallback: null });
      case 'native_renderer_texture_share_start':
        return this.sendIfRunning('texture_share_start', args, { fallback: null, timeoutMs: 5000 });
      case 'native_renderer_texture_share_stop':
        return this.sendIfRunning('texture_share_stop', args, { fallback: null, timeoutMs: 5000 });
      case 'native_renderer_texture_share_state':
        return this.sendIfRunning('texture_share_state', args, { fallback: null });
      case 'native_renderer_texture_share_slices_start':
        return this.sendIfRunning('texture_share_slices_start', args, { fallback: null, timeoutMs: 5000 });
      case 'native_renderer_texture_share_slices_stop':
        return this.sendIfRunning('texture_share_slices_stop', args, { fallback: null, timeoutMs: 5000 });
      // Pixel-map output from the core: a null answer puts the app's own
      // sender back in charge (pixelmap-route.cjs).
      case 'native_renderer_pixelmap_configure':
        return this.sendIfRunning('pixelmap_configure', args, { fallback: null, timeoutMs: 5000 });
      case 'native_renderer_pixelmap_stop':
        return this.sendIfRunning('pixelmap_stop', args, { fallback: null, timeoutMs: 5000 });
      case 'native_renderer_pixelmap_state':
        return this.sendIfRunning('pixelmap_state', args, { fallback: null, timeoutMs: 2500 });
      case 'native_renderer_live_capture_start':
        return this.sendIfRunning('live_capture_start', args, { fallback: null, timeoutMs: 5000 });
      case 'native_renderer_live_capture_stop':
        return this.sendIfRunning('live_capture_stop', args, { fallback: null, timeoutMs: 5000 });
      case 'native_renderer_live_capture_state':
        return this.sendIfRunning('live_capture_state', args, { fallback: null });
      case 'native_renderer_live_capture_list_cameras':
        return this.sendIfRunning('live_capture_list_cameras', args, { fallback: null });
      case 'native_renderer_depth_state':
        return this.sendIfRunning('depth_state', args, { fallback: null });
      case 'native_renderer_depth_set':
        return this.sendIfRunning('depth_set', args, { fallback: null });
      case 'native_renderer_depth_learn_background':
        return this.sendIfRunning('depth_learn_background', args, { fallback: null });
      case 'native_renderer_depth_clear_background':
        return this.sendIfRunning('depth_clear_background', args, { fallback: null });
      case 'native_renderer_depth_track':
        return this.sendIfRunning('depth_track', args, { fallback: null, timeoutMs: 1000 });
      case 'native_renderer_depth_push_frame':
        return this.sendIfRunning('depth_push_frame', args, { fallback: null, timeoutMs: 1000 });
      case 'native_renderer_ndi_send_start':
        return this.sendIfRunning('ndi_send_start', args, { fallback: null, timeoutMs: 5000 });
      case 'native_renderer_ndi_send_stop':
        return this.sendIfRunning('ndi_send_stop', args, { fallback: null, timeoutMs: 5000 });
      case 'native_renderer_ndi_slices_start':
        return this.sendIfRunning('ndi_slices_start', args, { fallback: null, timeoutMs: 5000 });
      case 'native_renderer_ndi_slices_stop':
        return this.sendIfRunning('ndi_slices_stop', args, { fallback: null, timeoutMs: 5000 });
      case 'native_renderer_ndi_state':
        // A probe opens the NDI runtime the first time, which can take a moment.
        return this.sendIfRunning('ndi_state', args, { fallback: null, timeoutMs: 5000 });
      // WLED output from the core: a null answer puts the app's own
      // sockets back in charge (wled-route.cjs).
      case 'native_renderer_wled_configure':
        return this.sendIfRunning('wled_configure', args, { fallback: null, timeoutMs: 5000 });
      case 'native_renderer_wled_stop':
        return this.sendIfRunning('wled_stop', args, { fallback: null, timeoutMs: 5000 });
      case 'native_renderer_wled_state':
        return this.sendIfRunning('wled_state', args, { fallback: null, timeoutMs: 2500 });
      case 'native_renderer_probe_video':
        // Opens a decoder (and on Windows decodes a frame); ffmpeg's check
        // alone may take up to 10 s on a slow disk.
        return this.sendIfRunning('probe_video', { uri: String(args?.uri ?? args?.path ?? '') },
          { fallback: null, timeoutMs: 30000 });
      default:
        if (BROKER_UNSUPPORTED_COMMANDS.has(command)) {
          return Promise.reject(this.unsupportedError(command));
        }
        return this.sendAdvertisedCoreMethod(command, args);
    }
  }

  async start(args = {}) {
    const executable = this.findExecutable();
    if (!executable) {
      this.lastStatus = makeDefaultStatus({
        backend: this.platform === 'darwin' ? 'metal' : this.platform === 'win32' ? 'd3d12' : 'vulkan',
        platform: this.platform,
        last_frame_error:
          'Native render core binary missing. Run `npm run native:build` to build ghost-render-core.',
      });
      return this.lastStatus;
    }
    this.ensureProcess(executable);
    // Kept for a GPU-fault restart: the new core is created with the same
    // size, present policy and quality tier rather than the defaults.
    this.lastStartArgs = args;
    // D3D12 compiles the shader warm-up set through FXC on first start, which
    // takes tens of seconds on a cold cache — far past the 8s that Metal needs.
    // Timing out here leaves the core alive but the app stuck on NATIVE OFFLINE.
    // Vulkan has the same first-run cost: with no pipeline cache the driver
    // compiles the warm-up set before start returns, which takes far longer
    // than Metal on a slow GPU and minutes on a software driver. macOS
    // usually starts inside 8s, but a first launch after an update compiles
    // its pipelines cold, and on an older Apple silicon Mac that can run past
    // 8s: the start then failed and Retry hit the same wall. 30s costs a
    // healthy start nothing.
    const startTimeoutMs = this.platform === 'darwin' ? 30000 : 180000;
    const result = await this.send('start', args, { timeoutMs: startTimeoutMs });
    this.lastStatus = this.withCoreLifecycle(normalizeStatus(result, this.lastStatus));
    try {
      await this.handshakeAfterStart(result);
    } catch (err) {
      this.lastStatus = {
        ...this.lastStatus,
        backend_ready: false,
        last_frame_error: `${HANDSHAKE_FAILED}: ${err?.message || String(err)}`,
      };
    }
    try {
      this.onCoreStarted?.(this.coreInstance);
    } catch (err) {
      console.warn('[NativeRenderer] core start listener failed:', err?.message || err);
    }
    return this.lastStatus;
  }

  /**
   * The capability handshake that ends start().
   *
   * One 5s attempt is enough where the core starts in a second or two. On
   * Linux the core answers `start` and then goes straight into the driver's
   * first-run pipeline compiles, so on a cold shader cache (first launch after
   * install, or a slow or software Vulkan driver) the handshake behind them
   * can take longer than 5s. A timeout there used to end start() with
   * backend_ready=false, and the editor's sync starts once and does not try
   * again: the broker completed the handshake seconds later on a status poll,
   * but nothing was ever sent to the core, so every layer stayed black until
   * the app was restarted. Seen on the packaged AppImage's first launch on
   * ubuntu-latest: handshake confirmed after 10.8s, composite black.
   *
   * So while the core process is alive and only slow, keep asking, for as long
   * as start() itself is allowed. A core that has exited, or any failure that
   * is not a timeout, still fails at once. Other platforms are unchanged.
   */
  async handshakeAfterStart(startResult) {
    const patienceMs = this.platform === 'linux' ? 180000 : 0;
    const deadline = Date.now() + patienceMs;
    for (;;) {
      try {
        const capabilities = await this.refreshCapabilities({ requireCore: true });
        // A routine capabilities poll (the editor's panels ask too) that timed
        // out while this handshake was still waiting marked the backend not
        // ready. The handshake has answered since; returning that stale
        // verdict from start() left the editor's sync, which starts once,
        // failed for the session with the composite black.
        if (this.lastStatus?.backend_ready === false
          && String(this.lastStatus.last_frame_error || '').startsWith(HANDSHAKE_FAILED)) {
          this.lastStatus = normalizeStatus(startResult, this.lastStatus);
        }
        return capabilities;
      } catch (err) {
        const slow = /timed out/i.test(err?.message || String(err));
        const alive = !!(this.child && !this.child.killed);
        if (!slow || !alive || Date.now() >= deadline) throw err;
        // The failed attempt marked the backend not ready; the core said
        // otherwise a moment ago and has not gone away.
        this.lastStatus = normalizeStatus(startResult, this.lastStatus);
      }
    }
  }

  async uploadSourceGpuSharedTexture(args = {}) {
    const sourceId = String(args.source_id ?? args.sourceId ?? '').trim();
    if (!sourceId) {
      return Promise.reject(new Error('native shared texture source-frame upload requires source_id'));
    }
    const payload = {
      source_id: sourceId,
      width: Number(args.width ?? 0),
      height: Number(args.height ?? 0),
      shared_handle: args.shared_handle ?? args.handle ?? '',
      shared_texture_platform: args.shared_texture_platform ?? args.platform,
      shared_texture_format: args.shared_texture_format ?? args.format,
      shared_texture_handle_encoding:
        args.shared_texture_handle_encoding ?? args.handle_encoding ?? args.handleEncoding,
      shared_texture_handle_byte_length:
        args.shared_texture_handle_byte_length ?? args.handle_byte_length ?? args.handleByteLength,
      shared_texture_frame: args.shared_texture_frame ?? args.frame,
      shared_texture_sender_name:
        args.shared_texture_sender_name ?? args.sender_name ?? args.senderName,
      seq: Number(args.seq ?? args.frame ?? 0),
    };
    const preparedPayload = this.prepareSharedTextureHandlesForNativeCore(payload);
    if ((this.capabilities?.implemented_methods ?? []).includes('upload_source_gpu_shared_texture')) {
      try {
        const result = await this.send('upload_source_gpu_shared_texture', preparedPayload, { timeoutMs: 2500 });
        this.lastStatus = normalizeStatus(result, this.lastStatus);
        return this.lastStatus;
      } catch (err) {
        if (!String(err?.message || err).includes('unsupported native render-core RPC method')) {
          throw err;
        }
      }
    }
    const command = {
      type: 'upload_source_frame',
      ...preparedPayload,
    };
    await this.sendNativeCommandPayloadIfRunning('submit_commands', { commands: [command] }, {
      fallback: null,
      timeoutMs: 2500,
    });
    return this.getStatus();
  }

  async prefetchMedia(args = {}) {
    const sourceId = String(args.source_id ?? args.sourceId ?? '').trim();
    const uri = String(args.uri ?? args.src ?? '').trim();
    if (!sourceId) {
      throw new Error('native media prefetch requires source_id');
    }
    if (!uri) {
      throw new Error('native media prefetch requires uri');
    }
    const sourceType = String(args.source_type ?? args.sourceType ?? '').trim().toLowerCase();
    const imageSource = sourceType === 'image' || (!sourceType && looksLikeStaticImageUri(uri));
    const videoSource = sourceType === 'video' || (!sourceType && looksLikeVideoUri(uri));
    if (videoSource) {
      const features = this.capabilities?.features && typeof this.capabilities.features === 'object'
        ? this.capabilities.features
        : {};
      const coreVideoPrefetchReady = !!(
        features.native_video_frame_decode &&
        features.native_video_frame_prefetch &&
        features.native_video_decode_pump &&
        (this.capabilities?.implemented_methods ?? []).includes('prefetch_media') &&
        this.child &&
        !this.child.killed
      );
      if (coreVideoPrefetchReady) {
        try {
          const result = await this.send(
            'prefetch_media',
            {
              prefetch_mode: args.prefetch_mode ?? args.prefetchMode ?? (sourceId.startsWith('library:') ? 'preroll' : 'frame'),
              seek_generation: args.seek_generation ?? args.seekGeneration,
              source_id: sourceId,
              uri,
              source_type: 'video',
              priority: Number(args.priority ?? 1),
              decode_width: args.decode_width ?? args.decodeWidth ?? args.width ?? args.decode_size ?? args.decodeSize,
              decode_height: args.decode_height ?? args.decodeHeight ?? args.height ?? args.decode_size ?? args.decodeSize,
              time_seconds: args.time_seconds ?? args.timeSeconds ?? args.time,
              prefetch_window_frames:
                args.prefetch_window_frames ?? args.prefetchWindowFrames ?? args.window_frames ?? args.windowFrames,
              prefetch_fps: args.prefetch_fps ?? args.prefetchFps ?? args.fps,
              playback_rate: args.playback_rate ?? args.playbackRate,
              loop_enabled: args.loop_enabled ?? args.loopEnabled,
              bounce_enabled: args.bounce_enabled ?? args.bounceEnabled,
              duration_seconds: args.duration_seconds ?? args.durationSeconds,
              trim_start: args.trim_start ?? args.trimStart,
              trim_end: args.trim_end ?? args.trimEnd,
              seq: args.seq,
            },
            { timeoutMs: VIDEO_FRAME_PREFETCH_TIMEOUT_MS + 2500 },
          );
          this.lastStatus = normalizeStatus(result, this.lastStatus);
          return this.lastStatus;
        } catch (err) {
          if (!String(err?.message || err).includes('unsupported native render-core RPC method')) {
            throw err;
          }
        }
      }
      throw new Error(
        'native video prefetch requires the render-core video decode pump; Electron FFmpeg source-frame bridging is disabled in native-engine-only mode',
      );
    }
    if (!imageSource) {
      throw new Error(
        'Unsupported native renderer command native_renderer_prefetch_media: native prefetch currently supports local static images and timestamped local video frames only',
      );
    }
    const payload = {
      source_id: sourceId,
      uri,
      source_type: 'image',
      priority: Number(args.priority ?? 1),
    };
    if ((this.capabilities?.implemented_methods ?? []).includes('prefetch_media')) {
      const result = await this.sendIfRunning('prefetch_media', payload, { fallback: null, timeoutMs: 5000 });
      if (result) {
        this.lastStatus = normalizeStatus(result, this.lastStatus);
        return this.lastStatus;
      }
    }
    await this.sendNativeCommandPayloadIfRunning(
      'submit_commands',
      {
        commands: [
          {
            type: 'decode_media_source',
            source_id: payload.source_id,
            uri: payload.uri,
            source_type: 'image',
          },
        ],
      },
      { fallback: null, timeoutMs: 5000 },
    );
    return this.getStatus();
  }

  async clearPrefetchCache() {
    const clearedVideoFramePrefetchEntries = this.clearBrokerVideoFramePrefetchCache();
    if ((this.capabilities?.implemented_methods ?? []).includes('clear_prefetch_cache')) {
      const result = await this.sendIfRunning('clear_prefetch_cache', {}, { fallback: null, timeoutMs: 1000 });
      if (result) {
        return {
          ...result,
          cleared_video_frame_prefetch_entries: clearedVideoFramePrefetchEntries,
          ...this.videoFramePrefetchCacheStats(),
        };
      }
    }
    const result = await this.sendIfRunning(
      'clear_runtime_caches',
      {
        config: {
          clear_precompiled_shaders: false,
          clear_texture_pool: false,
          clear_metadata_caches: false,
          clear_prefetch_cache: true,
        },
      },
      { fallback: { cleared_source_frame_signatures: 0 }, timeoutMs: 1000 },
    );
    return {
      ...(result ?? {}),
      cleared_video_frame_prefetch_entries: clearedVideoFramePrefetchEntries,
      ...this.videoFramePrefetchCacheStats(),
    };
  }

  async getDecodeCapabilities() {
    if ((this.capabilities?.implemented_methods ?? []).includes('get_decode_capabilities')) {
      const result = await this.sendIfRunning('get_decode_capabilities', {}, { fallback: null, timeoutMs: 1000 });
      if (result) return this.withBrokerDecodeCapabilities(result);
    }
    return this.withBrokerDecodeCapabilities(this.decodeCapabilities());
  }

  decodeCapabilities() {
    const features = this.capabilities?.features && typeof this.capabilities.features === 'object'
      ? this.capabilities.features
      : {};
    const nativeVideoReady = !!(
      features.native_media_decode &&
      features.media_prefetch &&
      features.native_video_frame_decode &&
      features.native_video_frame_prefetch &&
      features.native_video_decode_pump &&
      features.native_video_decode_pump_window
    );
    const supportedSourceTypes = features.native_static_image_decode ? ['image'] : [];
    if (nativeVideoReady) supportedSourceTypes.push('video');
    return {
      schema_version: 1,
      native_static_image_decode: !!features.native_static_image_decode,
      native_static_image_prefetch: !!features.native_static_image_prefetch,
      native_media_decode: !!features.native_media_decode,
      media_prefetch: !!features.media_prefetch,
      video_decode: nativeVideoReady,
      native_video_frame_decode: !!features.native_video_frame_decode,
      native_video_frame_prefetch: !!features.native_video_frame_prefetch,
      native_video_decode_pump: !!features.native_video_decode_pump,
      native_video_decode_pump_window: !!features.native_video_decode_pump_window,
      source_frame_fallback: false,
      shared_texture_source_frame_upload: !!features.shared_texture_source_frame_upload,
      shared_texture_upload: !!features.shared_texture_upload,
      supported_source_types: supportedSourceTypes,
      supported_static_image_extensions: Array.from(STATIC_IMAGE_EXTENSIONS).map((ext) => ext.slice(1)),
      notes: features.native_static_image_decode
        ? [
            'Local still images can decode directly into native source-frame textures.',
            nativeVideoReady
              ? 'Local videos decode through the native render-clock pump into source-frame textures; supported shared media sources use OS texture handles.'
              : 'Video decode/prefetch stays unavailable until the native media pump is present in the core capabilities.',
          ]
        : ['Native render core is not running or does not advertise static image decode.'],
    };
  }

  withBrokerDecodeCapabilities(caps = {}) {
    const videoFramePrefetch = this.videoFramePrefetchStatus();
    const coreVideoReady = !!(
      caps.native_media_decode &&
      caps.media_prefetch &&
      caps.native_video_frame_decode &&
      caps.native_video_frame_prefetch &&
      caps.native_video_decode_pump &&
      caps.native_video_decode_pump_window
    );
    const supportedSourceTypes = new Set(
      Array.isArray(caps.supported_source_types) ? caps.supported_source_types.map(String) : [],
    );
    if (coreVideoReady) supportedSourceTypes.add('video');
    const notes = Array.isArray(caps.notes) ? caps.notes.map(String) : [];
    if (
      coreVideoReady &&
      !notes.some((note) => note.includes('Local video files decode from native media clocks'))
    ) {
      notes.push(
        'Local video files decode from native media clocks through the render-clock pump, with adjacent frame windows cached in core source-frame textures.',
      );
    }
    return {
      ...caps,
      native_video_frame_prefetch: !!(caps.native_video_frame_prefetch || coreVideoReady),
      native_video_frame_prefetch_window: !!(caps.native_video_frame_prefetch_window || coreVideoReady),
      video_frame_prefetch: !!(caps.video_frame_prefetch || coreVideoReady),
      video_frame_prefetch_encoder: coreVideoReady
        ? 'native-render-core'
        : (videoFramePrefetch.available ? 'ffmpeg-diagnostic' : null),
      video_frame_prefetch_path: videoFramePrefetch.available ? videoFramePrefetch.ffmpegPath : null,
      supported_source_types: Array.from(supportedSourceTypes),
      supported_video_extensions: Array.from(VIDEO_EXTENSIONS).map((ext) => ext.slice(1)),
      notes,
    };
  }

  async stop() {
    try {
      await this.sendIfRunning('stop', {}, { fallback: null, timeoutMs: 1000 });
    } finally {
      this.killProcess();
      this.coreLifecycle = { ...this.coreLifecycle, core_exited_unexpectedly: false, core_failure_hint: null };
      this.lastStatus = this.withCoreLifecycle(makeDefaultStatus({
        backend: this.platform === 'darwin' ? 'metal' : this.platform === 'win32' ? 'd3d12' : 'vulkan',
        platform: this.platform,
        last_frame_error: 'Native render core stopped',
      }));
      this.capabilities = makeDefaultCapabilities({
        backend: this.lastStatus.backend,
        platform: this.platform,
        running: false,
      });
      this.coreCapabilitiesConfirmed = false;
      this.coreCapabilitiesError = 'Native render core stopped';
    }
    return null;
  }

  shutdownSync() {
    // The app is quitting: its exit event may never come.
    const pid = this.child?.pid;
    this.killProcess();
    // A core still running after SIGTERM kept the app from exiting on Linux.
    if (pid) require('./core-stop.cjs').stopCoreOnQuit({ pid, platform: this.platform, fs });
    this.cleanupTempFrameDir();
    this.removeCoreAudioDirs(pid);
  }

  removeCoreAudioDirs(pid) {
    try { require('./temp-dirs.cjs').removeCoreAudioDirs({ fs, path, root: os.tmpdir(), pid }); } catch { /* best effort */ }
  }

  async getStatus() {
    const result = await this.sendIfRunning('status', {}, { fallback: this.lastStatus, timeoutMs: 1000 });
    this.lastStatus = this.withCoreLifecycle(normalizeStatus(result, this.lastStatus));
    void this.recoverFromGpuFault();
    void this.retryCapabilityHandshake();
    return this.lastStatus;
  }

  /**
   * Complete the capability handshake if start() never got to it.
   *
   * start() runs the handshake only after the core's `start` RPC returns, so
   * a start that outran its timeout left the broker on makeDefaultCapabilities
   * for the rest of the session: every feature false, no RPC methods
   * advertised. The core was running and rendering, but the output driver
   * gate refused to open an Output Window ("native offscreen output mirror is
   * unavailable") and advertised-method calls were rejected. Nothing logged
   * it. Seen on Linux, where Vulkan's first-run pipeline compilation outran
   * the 8s that start() then allowed off Windows.
   *
   * Throttled, and only while the core answers status, so a dead core is not
   * hammered.
   */
  async retryCapabilityHandshake() {
    if (this.coreCapabilitiesConfirmed || this.capabilityRetryInFlight) return;
    if (!this.child || this.child.killed || !this.lastStatus?.running) return;
    const now = Date.now();
    if (now < (this.nextCapabilityRetryAt || 0)) return;
    this.nextCapabilityRetryAt = now + 3000;
    this.capabilityRetryInFlight = true;
    try {
      await this.refreshCapabilities({ requireCore: true });
      if (this.coreCapabilitiesConfirmed) {
        console.log('[NativeRenderer] capability handshake completed after start (it had been missed)');
      }
    } catch {
      // Still busy; the next status poll tries again.
    } finally {
      this.capabilityRetryInFlight = false;
    }
  }

  /**
   * Restart the core after a GPU fault.
   *
   * When the core's completion watchdog gives up it sets running=false and
   * says, in its own status, "restart the renderer process to recover". Until
   * now nothing did: the core sat alive but idle, the editor preview detached
   * as native-preview-inactive, and the viewport showed NATIVE ENGINE STARTING
   * for the rest of the session. One bad frame cost the whole session, with no
   * way back short of quitting the app.
   *
   * The desktop build is native-only, so there is no renderer to fall back to
   * and doing nothing is the worst option available. Respawn instead.
   *
   * Guarded so a core that faults immediately on start cannot become a restart
   * loop: after MAX_GPU_FAULT_RESTARTS the fault is left standing and reported.
   */
  async recoverFromGpuFault() {
    const MAX_GPU_FAULT_RESTARTS = 3;
    // Only the explicit marker. `running === false` alone is NOT a fault --
    // it is also the normal state between spawn and the first start(), and
    // treating it as one would restart the core during every boot.
    const faulted = String(this.lastStatus?.swapchain_last_present_result || '') === 'gpu-fault';
    if (!faulted) {
      // Any healthy poll clears the budget: faults far apart in time are
      // unrelated incidents, not a loop.
      this.gpuFaultRestarts = 0;
      return;
    }
    if (this.gpuFaultRestartInFlight) return;
    this.gpuFaultRestarts = (this.gpuFaultRestarts || 0) + 1;
    if (this.gpuFaultRestarts > MAX_GPU_FAULT_RESTARTS) return;

    this.gpuFaultRestartInFlight = true;
    const detail = this.lastStatus?.swapchain_last_present_error || 'gpu fault';
    console.warn(`[NativeRenderer] GPU fault detected (${detail}); restarting the render core `
      + `(attempt ${this.gpuFaultRestarts}/${MAX_GPU_FAULT_RESTARTS})`);
    try {
      this.killProcess();
      // The editor sends its start and scene again once it sees the new
      // core; starting with its last settings means the device, swapchain
      // and picture slots are made right the first time (some, like the
      // slot size, are only chosen when the device is made).
      await this.start(this.lastStartArgs || {});
      console.log('[NativeRenderer] render core restarted after GPU fault');
    } catch (err) {
      console.error('[NativeRenderer] GPU fault restart failed:', err?.message || err);
    } finally {
      this.gpuFaultRestartInFlight = false;
    }
  }

  async getStats() {
    const result = await this.sendIfRunning('stats', {}, { fallback: this.stats, timeoutMs: 1000 });
    this.stats = normalizeStats(result, this.stats);
    this.stats.broker_transport = { pending_requests: this.pending.size, pending_bytes: this.pendingBytes, pipe_blocked: this.writeBlocked, file_handoff_bytes: this.fileHandoffBytes, file_handoff_jobs: this.fileHandoffJobs };
    return this.stats;
  }

  async getCapabilities() {
    if (!this.child || this.child.killed) return this.capabilities;
    // Canvas, output, media and status panels share this manifest. Coalesce
    // their polls instead of queueing identical RPCs behind a slow GPU frame.
    if (!this.coreCapabilitiesConfirmed || Date.now() >= (this.nextCapabilityRefreshAt || 0)) {
      if (!this.capabilityRefreshPromise) {
        this.nextCapabilityRefreshAt = Date.now() + 2000;
        this.capabilityRefreshPromise = this.refreshCapabilities().finally(() => {
          this.capabilityRefreshPromise = null;
        });
      }
      await this.capabilityRefreshPromise;
    }
    this.capabilities = applyBrokerCapabilityOverlay(this.capabilities,
      this.textureShareStatus(), this.nativeEditorPreviewStatus(),
      this.nativeFrameEncoderStatus(), this.videoFramePrefetchStatus(), this.platform);
    return this.capabilities;
  }

  async refreshCapabilities({ requireCore = false } = {}) {
    const fallback = this.capabilities;
    if (!this.child || this.child.killed) {
      if (requireCore) {
        throw new Error('Native render core process is not running');
      }
      return fallback;
    }
    let result;
    try {
      // The handshake carries the full feature and effect manifests; give it
      // room. A routine refresh can stay short now that a slow one is harmless.
      result = await this.send('get_capabilities', {}, { timeoutMs: requireCore ? 5000 : 1000 });
      this.coreCapabilitiesConfirmed = true;
      this.coreCapabilitiesError = null;
    } catch (err) {
      // A slow reply from a core that has already answered is a busy core, not
      // a broken one. This used to wipe the confirmed capabilities back to
      // defaults AND set backend_ready=false, so one capability poll timing
      // out under load -- the editor polls these -- made the backend read as
      // not ready, the editor preview detached (native-preview-inactive), and
      // every feature gate closed until the next status poll. Keep what the
      // core told us; only a fresh process (requireCore) or one that never
      // answered falls back to defaults.
      if (this.coreCapabilitiesConfirmed && !requireCore) {
        this.noteTransientRpcFailure('get_capabilities', err);
        return this.capabilities;
      }
      this.coreCapabilitiesConfirmed = false;
      this.coreCapabilitiesError = err?.message || String(err);
      this.capabilities = makeDefaultCapabilities({
        backend: fallback?.backend ?? this.lastStatus?.backend ?? null,
        platform: this.platform,
        running: !!(this.child && !this.child.killed),
        core_capabilities_confirmed: false,
        core_capabilities_error: this.coreCapabilitiesError,
        notes: [`${HANDSHAKE_FAILED}: ${this.coreCapabilitiesError}`],
      });
      this.lastStatus = {
        ...this.lastStatus,
        backend_ready: false,
        last_frame_error: this.capabilities.notes[0],
      };
      if (requireCore) throw err;
      return this.capabilities;
    }
    this.capabilities = applyBrokerCapabilityOverlay(
      {
        ...normalizeCapabilities(result, fallback),
        core_capabilities_confirmed: true,
        core_capabilities_error: null,
      },
      this.textureShareStatus(),
      this.nativeEditorPreviewStatus(),
      this.nativeFrameEncoderStatus(),
      this.videoFramePrefetchStatus(),
      this.platform,
    );
    return this.capabilities;
  }

  snapshot() {
    return {
      timestamp_ms: Date.now(),
      status: this.lastStatus,
      stats: this.stats,
      capabilities: this.capabilities,
    };
  }

  async exportSnapshotJson(args = {}) {
    const outPath = typeof args === 'string'
      ? args
      : args?.path || args?.file_path || args?.output_path;
    if (!outPath || typeof outPath !== 'string') {
      throw new Error('native snapshot export requires a target path');
    }
    if (this.child && !this.child.killed) {
      await this.getStatus();
      await this.getStats();
      await this.refreshCapabilities();
    }
    const payload = this.snapshot();
    const body = `${JSON.stringify(payload, null, 2)}\n`;
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, body, 'utf8');
    return {
      path: outPath,
      bytes: Buffer.byteLength(body),
      timestamp_ms: payload.timestamp_ms,
    };
  }

  readinessReport() {
    const binary = this.findExecutable();
    const blockers = [];
    if (!binary) blockers.push('native render-core binary is missing');
    if (!this.lastStatus.backend_ready) blockers.push(this.lastStatus.last_frame_error || 'native render-core is not ready');
    if (this.child && !this.child.killed && !this.capabilities?.core_capabilities_confirmed) {
      blockers.push(this.capabilities?.core_capabilities_error || 'native render-core capabilities have not been confirmed');
    }
    const features = this.capabilities?.features || {};
    const textureShare = this.textureShareStatus();
    const nativeFrameEncoder = this.nativeFrameEncoderStatus();
    const videoFramePrefetch = this.videoFramePrefetchStatus();
    const sourceFrameSharedTextureImport = sourceFrameSharedTextureImportReadiness(this.capabilities, this.platform);
    const outputSharedTextureExport = outputSharedTextureExportReadiness(this.capabilities, this.platform);
    const graphInstruments = nativeGraphInstrumentSet(this.capabilities);
    const computeGraphHostReady = !!(
      features.compute_shader_host &&
      features.compute_graph_host &&
      features.compute_graph_render &&
      features.compute_graph_source_frame_target &&
      features.persistent_compute_buffers
    );
    const graphSpecs = nativeGraphReadinessSpecs(this.capabilities);
    const graphChecks = graphSpecs.map(({
      id,
      label,
      shaderSource,
      shaderIds,
      shaderCount,
      features: requiredFeatures,
      renderTarget,
      sourceUriPrefix,
      parity,
    }) => {
      const missingFeatures = ['compute_shader_host', ...requiredFeatures]
        .filter((feature) => !features[feature]);
      const missing = [
        computeGraphHostReady ? null : 'compute_graph_host/source_frame',
        missingFeatures.length ? missingFeatures.join(',') : null,
        graphInstruments.has(id) ? null : `${id} manifest entry`,
        renderTarget === 'source_frame' ? null : 'source_frame target',
        sourceUriPrefix === `native-graph://${id}/` ? null : 'native-graph URI prefix',
        parity.length > 0 ? null : 'parity metadata',
        shaderIds.length || shaderSource === 'runtime' ? null : 'shader_ids missing',
        Number.isFinite(shaderCount) && shaderCount === shaderIds.length
          ? null
          : `shader_count ${shaderCount || 'missing'} != ${shaderIds.length}`,
      ].filter(Boolean);
      const ok = missing.length === 0;
      return [
        nativeGraphReadinessId(id),
        label,
        ok,
        ok
          ? shaderSource === 'runtime'
            ? 'implemented via compute_graph source-frame route (shaders arrive with each graph)'
            : `implemented via compute_graph source-frame route (${shaderIds.length} shared WGSL shader(s))`
          : `missing ${missing.join('; ')}`,
      ];
    });
    const allGraphInstrumentsReady = graphChecks.length > 0 && graphChecks.every(([, , ok]) => ok);
    const effectPassDescriptors = Array.isArray(this.capabilities?.native_effect_pass_descriptors)
      ? this.capabilities.native_effect_pass_descriptors
      : [];
    const effectPassCodes = new Map(
      effectPassDescriptors.map((entry) => [String(entry?.id || ''), Number(entry?.code)]),
    );
    const missingEffectPassDescriptors = NATIVE_EFFECT_PASS_DESCRIPTORS
      .filter((entry) => effectPassCodes.get(entry.id) !== entry.code);
    const effectPassManifestOk = !!(
      features.native_effect_pass_manifest &&
      features.compute_graph_render &&
      features.compute_graph_texture_sampling &&
      features.compute_graph_source_frame_target &&
      effectPassDescriptors.length === NATIVE_EFFECT_PASS_DESCRIPTORS.length &&
      missingEffectPassDescriptors.length === 0
    );
    const effectPassManifestDetail = effectPassManifestOk
      ? `${effectPassDescriptors.length} source-frame layer effect(s) can route through the native effect-pass graph`
      : missingEffectPassDescriptors.length > 0
        ? `native effect-pass graph manifest descriptor mismatch: ${missingEffectPassDescriptors.map((entry) => `${entry.id}:${entry.code}`).join(', ')}`
        : 'native effect-pass graph manifest is incomplete or source-frame graph sampling is unavailable';
    const textureShareName = textureShare?.label || textureShare?.platform || 'Texture share';
    const nativeOutputLastFrame = Math.max(0, Math.floor(Number(textureShare?.nativeOutputLastPublishedFrame ?? 0)));
    const textureShareDetail = textureShare
      ? [
          `${textureShareName} ${textureShare.available ? 'available' : 'unavailable'}`,
          textureShare.senderMode ? `mode=${textureShare.senderMode}` : null,
          nativeOutputLastFrame > 0 ? `lastNativeFrame=${nativeOutputLastFrame}` : null,
          textureShare.error ? `error=${textureShare.error}` : null,
        ].filter(Boolean).join(' ')
      : 'not connected to Electron texture-share status';
    const managedOutputFrameCount = Number(
      this.lastStatus.swapchain_presented ?? this.lastStatus.frames_presented ?? 0,
    );
    const managedSceneLayerCount = Number(this.lastStatus.scene_layers_active ?? this.lastStatus.layers_seen ?? 0);
    const managedLastPresentedLayerCount = Number(this.lastStatus.output_last_presented_layer_count ?? 0);
    const managedOutputHasScene = managedSceneLayerCount <= 0 || managedLastPresentedLayerCount > 0;
    const managedOutputOk = !!(
      features.managed_output_attach &&
      this.lastStatus.output_window_attached &&
      this.lastStatus.output_swapchain_ready &&
      this.lastStatus.output_present_healthy &&
      managedOutputFrameCount > 0 &&
      managedOutputHasScene
    );
    const managedOutputDetail = !features.managed_output_attach
      ? 'managed output attach is not implemented'
      : !this.lastStatus.output_window_attached
        ? 'native output window is detached/hidden'
        : managedOutputFrameCount <= 0
          ? `waiting for first native swapchain present; last=${this.lastStatus.swapchain_last_present_result || 'none'}`
          : !managedOutputHasScene
            ? `native output is presenting, but the last presented frame had no scene layers (active scene layers=${managedSceneLayerCount})`
          : this.lastStatus.output_present_consecutive_failures > 0
            ? `native output present has ${this.lastStatus.output_present_consecutive_failures} consecutive failure(s); last=${this.lastStatus.swapchain_last_present_result || 'none'}`
            : `presented ${managedOutputFrameCount} native swapchain frame(s), last layer count=${managedLastPresentedLayerCount}`;
    const nativeTextureShareSenderOk = !!(
      outputSharedTextureExport.ok &&
      textureShare?.available &&
      (textureShare.nativeOutputCapable || textureShare.nativeOutputActive) &&
      !textureShare.nativeOutputWaitingForFrame
    );
    const nativeTextureShareSenderDetail = !outputSharedTextureExport.ok
      ? outputSharedTextureExport.detail
      : !textureShare
        ? 'not connected to Electron texture-share status'
        : !textureShare.available
          ? `${textureShareName} native addon unavailable${textureShare.error ? `: ${textureShare.error}` : ''}`
          : textureShare.nativeOutputPendingPromotion
            ? `publishing through OSR while waiting to promote to native shared texture (${textureShare.nativeOutputPromotionAttempts ?? 0} check(s))`
          : textureShare.nativeOutputWaitingForFrame
            ? 'native output shared-texture pump is waiting for the first rendered frame'
          : textureShare.nativeOutputActive
            ? `native output shared texture is actively publishing through ${textureShareName}${nativeOutputLastFrame > 0 ? `; last native frame ${nativeOutputLastFrame}` : ''}`
            : textureShare.nativeOutputCapable
              ? `native output shared texture can publish through ${textureShareName} when the sender is started`
              : `${textureShareName} addon does not expose native output shared-texture publish`;
    const nativeTextureShareOutputActiveOk = !!(
      outputSharedTextureExport.ok &&
      textureShare?.available &&
      textureShare.nativeOutputActive &&
      !textureShare.nativeOutputWaitingForFrame
    );
    const outputActiveOk = managedOutputOk || nativeTextureShareOutputActiveOk;
    const outputActiveDetail = nativeTextureShareOutputActiveOk
      ? nativeTextureShareSenderDetail
      : managedOutputDetail;
    const nativeFrameExportOk = hasNativeFrameExport(this.capabilities);
    const nativeMp4FrameEncoderOk = !!features.native_mp4_frame_encoder && !!nativeFrameEncoder.available;
    const nativeRecordingOk = !!features.native_recording && nativeFrameExportOk && nativeMp4FrameEncoderOk;
    const nativeRecordingDetail = nativeRecordingOk
      ? 'native frame snapshots can stream into the desktop MP4/JPEG encoders'
      : !nativeFrameExportOk
        ? 'native frame snapshot export is unavailable'
        : !nativeMp4FrameEncoderOk
          ? (nativeFrameEncoder.reason || 'desktop FFmpeg raw-frame pipe is unavailable')
          : 'native recording paths are unavailable';
    const shadowModeOk = !!(
      this.lastStatus.backend_ready &&
      features.layer_compositor &&
      features.render_clock &&
      computeGraphHostReady
    );
    const nativeOutputDriverOk = !!(
      this.lastStatus.backend_ready &&
      features.native_output_mirror_texture &&
      features.managed_output_attach &&
      features.managed_output_window_control &&
      computeGraphHostReady &&
      allGraphInstrumentsReady &&
      effectPassManifestOk &&
      features.native_static_image_decode &&
      features.native_static_image_prefetch
    );
    const nativeOutputDriverDetail = nativeOutputDriverOk
      ? 'native core can drive the managed output path; open an Output Window to make it active'
      : !this.lastStatus.backend_ready
        ? (this.lastStatus.last_frame_error || 'native render-core backend is not ready')
        : !features.native_output_mirror_texture
          ? 'native offscreen output mirror is unavailable'
        : !features.managed_output_attach || !features.managed_output_window_control
          ? 'managed native output window control is unavailable'
        : !computeGraphHostReady || !allGraphInstrumentsReady
          ? 'native compute graph instrument routes are incomplete'
        : !effectPassManifestOk
          ? 'native source-frame effect-pass route is incomplete'
          : !features.native_static_image_decode || !features.native_static_image_prefetch
            ? 'native still-image decode/prefetch is incomplete'
            : 'native output driver prerequisites are incomplete';
    const nativeMediaDecodeOk = !!(
      features.native_media_decode &&
      features.media_prefetch &&
      features.native_video_frame_decode &&
      features.native_video_frame_prefetch &&
      features.native_video_decode_pump &&
      features.native_video_decode_pump_window
    );
    const nativeStage3DOutputOk = !!(
      features.native_stage3d &&
      features.native_stage3d_output_renderer &&
      features.native_stage3d_recording_parity
    );
    const nativeProjectionSimOutputOk = !!(
      features.native_projection_sim &&
      features.native_projection_sim_output_renderer &&
      features.native_projection_sim_recording_parity
    );
    const nativeIsfGlslParseProbeOk = !!features.isf_glsl_parse_probe;
    const nativeIsfGlslParseProbeDetail = nativeIsfGlslParseProbeOk
      ? 'raw ISF/GLSL .fs sources are classified and parsed inside the native core'
      : 'native ISF/GLSL parser probe is unavailable';
    const nativeIsfGlslHostOk = !!features.isf_glsl_host;
    const nativeIsfGlslHostDetail = nativeIsfGlslHostOk
      ? 'raw ISF/GLSL .fs shader hosting is active in the native renderer; corpus coverage is tracked by native:isf-corpus'
      : 'raw ISF/GLSL .fs shader hosting is pending; WGSL fragment hosting is not the ISF translator';
    const nativeEditorPreview = this.capabilities?.native_editor_preview && typeof this.capabilities.native_editor_preview === 'object'
      ? this.capabilities.native_editor_preview
      : {};
    const nativeEditorPreviewFrameSourceOk = !!(
      features.native_editor_preview_frame_source &&
      outputSharedTextureExport.ok &&
      nativeEditorPreview.source === 'core-output-composite' &&
      nativeEditorPreview.single_render === true
    );
    const nativeEditorPreviewFrameSourceDetail = nativeEditorPreviewFrameSourceOk
      ? `native core-output-composite frame source is available for the editor presenter; browser GPU instruments disabled`
      : 'editor preview is unavailable or missing the native core-output-composite frame source';
    const nativeEditorPreviewMode = String(nativeEditorPreview.mode || '');
    const nativeEditorPreviewPresentation = String(nativeEditorPreview.presentation || '');
    const nativeEditorPreviewProductionPresenterOk = (
      nativeEditorPreviewPresentation === 'underlay-zero-copy' ||
      nativeEditorPreviewMode === 'shared-texture-import-blit' ||
      nativeEditorPreviewMode === 'external-texture-import'
    );
    const nativeEditorPreviewProductionOk = !!(
      nativeEditorPreviewFrameSourceOk &&
      nativeEditorPreview.production_ready === true &&
      nativeEditorPreview.needs_underlay_lock_in === false &&
      nativeEditorPreviewProductionPresenterOk
    );
    const nativeEditorPreviewProductionDetail = nativeEditorPreviewProductionOk
      ? `editor preview is production zero-copy via ${nativeEditorPreviewMode || nativeEditorPreviewPresentation}`
      : nativeEditorPreviewFrameSourceOk
        ? `editor preview is native-sourced but not production zero-copy yet (mode=${nativeEditorPreviewMode || 'unknown'}, presentation=${nativeEditorPreviewPresentation || 'unknown'}, needsEmbeddedPresenter=${nativeEditorPreview.needs_underlay_lock_in !== false})`
        : nativeEditorPreviewFrameSourceDetail;
    const fullNativeV2Blockers = [
      nativeOutputDriverOk ? null : 'native output driver is not ready',
      sourceFrameSharedTextureImport.ok ? null : 'source-frame shared texture import is not ready',
      outputSharedTextureExport.ok ? null : 'native output shared-texture export contract is not ready',
      effectPassManifestOk ? null : 'native source-frame effect-pass route is not ready',
      nativeIsfGlslHostOk ? null : 'native ISF/GLSL shader host is pending',
      nativeEditorPreviewFrameSourceOk ? null : 'editor preview is not using the native frame source',
      nativeEditorPreviewProductionOk ? null : 'editor preview presenter is not production zero-copy',
      features.shared_texture_upload ? null : 'full shared-texture media transport is pending',
      nativeMediaDecodeOk ? null : 'native render-clock video decode pump is not fully ready',
      nativeTextureShareSenderOk ? null : `${this.platform === 'darwin' ? 'Syphon' : 'Spout'} native texture-share sender is not active-ready`,
      nativeRecordingOk ? null : 'native recording/MP4 frame path is not fully ready',
      nativeStage3DOutputOk ? null : 'native Stage3D output renderer/recording parity is pending',
      nativeProjectionSimOutputOk ? null : 'native projection simulator output renderer/recording parity is pending',
    ].filter(Boolean);
    const fullNativeV2Ok = fullNativeV2Blockers.length === 0;
    const unsupported = [
      [
        'shared-texture-source-frame-upload',
        'Shared texture source-frame transport',
        sourceFrameSharedTextureImport.ok,
        sourceFrameSharedTextureImport.detail,
      ],
      ['shared-texture-upload', 'Shared texture media transport', !!features.shared_texture_upload],
      [
        'native-isf-glsl-parse-probe',
        'Native ISF/GLSL parse probe',
        nativeIsfGlslParseProbeOk,
        nativeIsfGlslParseProbeDetail,
      ],
      [
        'native-isf-glsl-host',
        'Native ISF/GLSL shader host',
        nativeIsfGlslHostOk,
        nativeIsfGlslHostDetail,
      ],
      [
        'native-output-mirror',
        'Native offscreen output mirror',
        !!features.native_output_mirror_texture,
        'native output mirror texture is not available',
      ],
      [
        'shared-texture-output-export',
        'Native output shared-texture export',
        outputSharedTextureExport.ok,
        outputSharedTextureExport.detail,
      ],
      [
        'native-texture-share-sender',
        this.platform === 'darwin' ? 'Native Syphon sender' : 'Native Spout sender',
        nativeTextureShareSenderOk,
        nativeTextureShareSenderDetail,
      ],
      [
        'native-editor-preview-frame-source',
        'Native editor preview source',
        nativeEditorPreviewFrameSourceOk,
        nativeEditorPreviewFrameSourceDetail,
      ],
      [
        'native-editor-preview-production',
        'Native editor preview zero-copy presenter',
        nativeEditorPreviewProductionOk,
        nativeEditorPreviewProductionDetail,
      ],
      [
        'native-frame-sequence-export',
        'Native frame sequence export',
        !!features.native_frame_sequence_export && !!features.native_frame_export && !!features.frame_snapshot_export,
        'native frame snapshots can feed the desktop JPEG sequence encoder',
      ],
      [
        'native-frame-export',
        'Native raw frame export',
        nativeFrameExportOk,
        nativeFrameExportOk
          ? 'native core can export deterministic raw frames for desktop encoders'
          : 'native core raw frame export is unavailable',
      ],
      [
        'native-static-image-decode',
        'Native still-image decode',
        !!features.native_static_image_decode,
        'local PNG/JPEG/WebP stills should decode into native source-frame textures',
      ],
      [
        'native-static-image-prefetch',
        'Native still-image prefetch',
        !!features.native_static_image_prefetch,
        'local still-image prefetch should warm native source-frame textures before bind',
      ],
      [
        'native-video-frame-prefetch',
        'Native local video frame prefetch',
        !!(
          features.native_media_decode &&
          features.media_prefetch &&
          features.native_video_frame_decode &&
          features.native_video_frame_prefetch
        ),
        features.native_video_frame_prefetch
          ? 'local videos prefetch timestamped frames through the native render-core decode path'
          : 'native render-core video frame prefetch is unavailable',
      ],
      [
        'native-video-decode-pump',
        'Native render-clock video decode pump',
        !!features.native_video_decode_pump && !!features.native_video_frame_decode,
        'visible video layers should schedule bounded native frame decodes from the render/media clocks',
      ],
      [
        'native-mp4-frame-encoder',
        'Native MP4 frame encoder',
        !!features.native_mp4_frame_encoder && !!nativeFrameEncoder.available,
        nativeFrameEncoder.available
          ? `desktop FFmpeg raw-frame pipe available; active sessions=${nativeFrameEncoder.activeSessions}`
          : (nativeFrameEncoder.reason || 'desktop FFmpeg raw-frame pipe is unavailable'),
      ],
      ['native-media-decode', 'Native render-clock media decode/prefetch', nativeMediaDecodeOk],
      ['native-stage3d-scene-ingest', 'Native Stage3D scene ingest', !!features.native_stage3d_scene_ingest],
      [
        'native-stage3d-overlay-preview',
        'Native Stage3D overlay preview',
        !!features.native_stage3d_overlay_preview,
        features.native_stage3d_overlay_preview
          ? 'ingested Stage3D scenes can affect native-rendered frame pixels'
          : 'Stage3D scene data is not yet rendered by the native core',
      ],
      [
        'native-stage3d-mesh-preview',
        'Native Stage3D mesh preview',
        !!features.native_stage3d_mesh_preview,
        features.native_stage3d_mesh_preview
          ? 'ingested Stage3D screens/primitives render through a native camera/depth mesh pass'
          : 'Stage3D scene data is not yet rendered as native meshes',
      ],
      [
        'native-stage3d-textured-mesh-preview',
        'Native Stage3D textured mesh preview',
        !!features.native_stage3d_textured_mesh_preview,
        features.native_stage3d_textured_mesh_preview
          ? 'Stage3D visual elements can sample native source-frame textures'
          : 'Stage3D mesh preview cannot sample VJ/source-frame textures yet',
      ],
      [
        'native-stage3d-primitive-meshes',
        'Native Stage3D primitive meshes',
        !!features.native_stage3d_primitive_meshes,
        features.native_stage3d_primitive_meshes
          ? 'Stage3D visual boxes, spheres, domes, pyramids, cones, and cylinders have native mesh previews'
          : 'Stage3D visual primitives collapse to generic native preview meshes',
      ],
      [
        'native-stage3d-xyz-mesh-transforms',
        'Native Stage3D XYZ mesh transforms',
        !!features.native_stage3d_xyz_mesh_transforms,
        features.native_stage3d_xyz_mesh_transforms
          ? 'Stage3D native meshes honor scene X/Y/Z rotation vectors'
          : 'Stage3D native meshes only partially honor scene transforms',
      ],
      [
        'native-stage3d-lighting-preview',
        'Native Stage3D lighting preview',
        !!features.native_stage3d_lighting_preview,
        features.native_stage3d_lighting_preview
          ? 'Stage3D native preview applies room darkness, screen boost, exposure, and haze uniforms'
          : 'Stage3D native preview ignores scene lighting controls',
      ],
      [
        'native-stage3d-output-renderer',
        'Native Stage3D output renderer',
        !!features.native_stage3d_output_renderer,
        features.native_stage3d_output_renderer
          ? 'Stage3D scenes render through the native output/frame-snapshot path'
          : 'Stage3D scenes are not yet promoted to native output rendering',
      ],
      [
        'native-stage3d-recording-parity',
        'Native Stage3D recording parity',
        !!features.native_stage3d_recording_parity,
        features.native_stage3d_recording_parity
          ? 'Stage3D recording uses the same native frame path as live output'
          : 'Stage3D recording is not yet proven against the native output path',
      ],
      ['native-projection-sim-scene-ingest', 'Native Projection Sim scene ingest', !!features.native_projection_sim_scene_ingest],
      [
        'native-projection-sim-overlay-preview',
        'Native Projection Sim overlay preview',
        !!features.native_projection_sim_overlay_preview,
        features.native_projection_sim_overlay_preview
          ? 'ingested projection-sim scenes can affect native-rendered frame pixels'
          : 'Projection Sim scene data is not yet rendered by the native core',
      ],
      [
        'native-projection-sim-mesh-preview',
        'Native Projection Sim mesh preview',
        !!features.native_projection_sim_mesh_preview,
        features.native_projection_sim_mesh_preview
          ? 'Projection Sim objects/projectors render through the native camera/depth mesh pass'
          : 'Projection Sim scene data is not yet rendered as native meshes',
      ],
      [
        'native-projection-sim-textured-mesh-preview',
        'Native Projection Sim textured mesh preview',
        !!features.native_projection_sim_textured_mesh_preview,
        features.native_projection_sim_textured_mesh_preview
          ? 'Projection Sim receiving surfaces can sample native VJ/source-frame textures'
          : 'Projection Sim native meshes cannot sample projected source textures yet',
      ],
      [
        'native-projection-sim-xyz-mesh-transforms',
        'Native Projection Sim XYZ mesh transforms',
        !!features.native_projection_sim_xyz_mesh_transforms,
        features.native_projection_sim_xyz_mesh_transforms
          ? 'Projection Sim native objects honor scene X/Y/Z rotation vectors'
          : 'Projection Sim native objects only partially honor scene transforms',
      ],
      [
        'native-projection-sim-output-renderer',
        'Native Projection Sim output renderer',
        !!features.native_projection_sim_output_renderer,
        features.native_projection_sim_output_renderer
          ? 'Projection Sim scenes render through the native output/frame-snapshot path'
          : 'Projection Sim scenes are not yet promoted to native output rendering',
      ],
      [
        'native-projection-sim-recording-parity',
        'Native Projection Sim recording parity',
        !!features.native_projection_sim_recording_parity,
        features.native_projection_sim_recording_parity
          ? 'Projection Sim recording uses the same native frame path as live output'
          : 'Projection Sim recording is not yet proven against the native output path',
      ],
      ['compute-graph-host', 'Native buffer compute graph host', !!features.compute_graph_host],
      [
        'compute-instrument-host',
        'Native compute/multi-pass instrument host',
        computeGraphHostReady && allGraphInstrumentsReady,
        computeGraphHostReady
          ? `implemented graph routes=${graphChecks.filter(([, , ok]) => ok).length}/${graphChecks.length}`
          : 'compute graph host/source-frame target is not ready',
      ],
      [
        'native-effect-pass-manifest',
        'Native source-frame effect-pass route',
        effectPassManifestOk,
        effectPassManifestDetail,
      ],
      ...graphChecks,
      ['native-output-driver', 'Native output driver', nativeOutputDriverOk, nativeOutputDriverDetail],
      ['managed-output', 'Managed native output window', managedOutputOk, managedOutputDetail],
      [
        'native-recording',
        'Native recording',
        nativeRecordingOk,
        nativeRecordingDetail,
      ],
    ];
    return {
      timestamp_ms: Date.now(),
      overall_ready: blockers.length === 0,
      blockers,
      modes: {
        shadow: {
          ok: shadowModeOk,
          detail: shadowModeOk
            ? 'native core is receiving the app scene/clock and can mirror it for validation'
            : 'native shadow sync requires a ready backend, compositor, render clock, and compute graph host',
        },
        output_driver: {
          ok: nativeOutputDriverOk,
          detail: nativeOutputDriverDetail,
        },
        output_active: {
          ok: outputActiveOk,
          detail: outputActiveDetail,
        },
        full_v2: {
          ok: fullNativeV2Ok,
          detail: fullNativeV2Ok
            ? 'all tracked native-renderer v2 gates are ready'
            : `${fullNativeV2Blockers.length} tracked native-renderer v2 gate(s) remain`,
          blockers: fullNativeV2Blockers,
        },
      },
      capabilities: this.capabilities,
      texture_share: textureShare,
      native_frame_encoder: nativeFrameEncoder,
      native_video_frame_prefetch: videoFramePrefetch,
      checks: [
        {
          id: 'core-capabilities',
          label: 'Core capabilities handshake',
          ok: !!this.capabilities?.core_capabilities_confirmed,
          detail: this.capabilities?.core_capabilities_confirmed
            ? `native core ${this.capabilities.core_version || 'unknown'} confirmed ${this.capabilities.implemented_methods?.length ?? 0} RPC method(s)`
            : (this.capabilities?.core_capabilities_error || 'native render-core capabilities have not been confirmed'),
        },
        {
          id: 'binary',
          label: 'ghost-render-core binary',
          ok: !!binary,
          detail: binary || 'Run `npm run native:build`',
        },
        {
          id: 'process',
          label: 'render-core process',
          ok: !!this.child,
          detail: this.child ? `pid ${this.child.pid}` : 'not running',
        },
        {
          id: 'backend',
          label: 'native GPU backend',
          ok: !!this.lastStatus.backend_ready,
          detail: this.lastStatus.adapter_name || this.lastStatus.last_frame_error || 'not initialized',
        },
        {
          id: 'texture-share-bridge',
          label: 'Electron shared-texture bridge',
          ok: !!textureShare?.available,
          detail: textureShareDetail,
        },
        ...unsupported.map(([id, label, ok, detail]) => ({
          id,
          label,
          ok,
          detail: ok ? detail || 'implemented' : detail || 'not implemented in the current native render core',
        })),
      ],
    };
  }

  textureShareStatus() {
    if (!this.textureShareStatusProvider) return null;
    try {
      return this.textureShareStatusProvider() || null;
    } catch (err) {
      return {
        platform: this.platform === 'darwin' ? 'syphon' : 'spout',
        label: this.platform === 'darwin' ? 'Syphon' : 'Spout',
        available: false,
        error: err?.message || String(err),
      };
    }
  }

  nativeEditorPreviewStatus() {
    if (!this.nativeEditorPreviewStatusProvider) return null;
    try {
      return this.nativeEditorPreviewStatusProvider() || null;
    } catch (err) {
      return {
        available: false,
        attached: false,
        pumpActive: false,
        mode: 'unavailable',
        presentation: 'unavailable',
        transport: this.platform === 'darwin' ? 'iosurface' : this.platform === 'win32' ? 'dxgi' : 'none',
        error: err?.message || String(err),
      };
    }
  }

  nativeFrameEncoderStatus() {
    if (!this.nativeFrameEncoderStatusProvider) {
      return {
        available: false,
        activeSessions: 0,
        mp4ActiveSessions: 0,
        jpegActiveSessions: 0,
        encoder: 'ffmpeg',
        reason: 'not connected to Electron native frame encoder status',
      };
    }
    try {
      const status = this.nativeFrameEncoderStatusProvider() || {};
      return {
        available: !!status.available,
        activeSessions: Number(status.activeSessions ?? 0),
        mp4ActiveSessions: Number(status.mp4ActiveSessions ?? status.activeSessions ?? 0),
        jpegActiveSessions: Number(status.jpegActiveSessions ?? 0),
        encoder: status.encoder || 'ffmpeg',
        reason: status.reason ? String(status.reason) : null,
      };
    } catch (err) {
      return {
        available: false,
        activeSessions: 0,
        mp4ActiveSessions: 0,
        jpegActiveSessions: 0,
        encoder: 'ffmpeg',
        reason: err?.message || String(err),
      };
    }
  }

  videoFramePrefetchStatus() {
    return videoFramePrefetchStatus(this.env, this.platform);
  }

  videoFramePrefetchCacheStats() {
    return {
      video_frame_prefetch_cache_entries: 0,
      video_frame_prefetch_cache_bytes: 0,
      video_frame_prefetch_cache_hits: 0,
      video_frame_prefetch_cache_misses: 0,
      video_frame_prefetch_cache_clears: Number(this.stats.video_frame_prefetch_cache_clears ?? 0),
      video_frame_prefetch_cache_max_entries: 0,
    };
  }

  clearBrokerVideoFramePrefetchCache() {
    this.stats.video_frame_prefetch_cache_clears =
      Number(this.stats.video_frame_prefetch_cache_clears ?? 0) + 1;
    this.lastStatus = {
      ...this.lastStatus,
      ...this.videoFramePrefetchCacheStats(),
    };
    return 0;
  }

  unsupportedError(command) {
    const reason = BROKER_UNSUPPORTED_COMMANDS.get(command) || 'not implemented by this native render core';
    return new Error(`Unsupported native renderer command ${command}: ${reason}`);
  }

  supportsAdvertisedCoreMethod(method) {
    return (this.capabilities?.implemented_methods ?? []).includes(method);
  }

  async sendAdvertisedCoreMethod(command, args = {}) {
    const method = commandToMethod(command);
    if (this.child && !this.child.killed && !this.supportsAdvertisedCoreMethod(method)) {
      return Promise.reject(new Error(
        `Unsupported native renderer command ${command}: native render core does not advertise RPC method \`${method}\``,
      ));
    }
    return this.sendIfRunning(method, args, { fallback: null });
  }

  async sendIfRunning(method, params, { fallback = null, timeoutMs = 2500 } = {}) {
    if (!this.child || this.child.killed) return fallback;
    return this.send(method, params, { timeoutMs }).catch((err) => {
      this.noteTransientRpcFailure(method, err);
      return fallback;
    });
  }

  async sendNativeCommandPayloadIfRunning(method, params, { fallback = null, timeoutMs = 2500 } = {}) {
    if (!this.child || this.child.killed) return fallback;
    const child = this.child;
    let prepared = params;
    try {
      prepared = await this.prepareNativeCommandPayload(params);
    } catch (err) {
      this.noteTransientRpcFailure(method, err);
      return fallback;
    }
    if (this.child !== child || child.killed) { await this.cleanupPreparedPayload(prepared); return fallback; }
    return this.send(method, prepared, { timeoutMs }).catch((err) => {
      this.noteTransientRpcFailure(method, err);
      return fallback;
    }).finally(() => this.cleanupPreparedPayload(prepared));
  }

  async sendNativeComputeGraphPayloadIfRunning(method, params, { fallback = null, timeoutMs = 10000 } = {}) {
    if (!this.child || this.child.killed) return fallback;
    const child = this.child;
    let prepared = params;
    try {
      prepared = await this.prepareNativeComputeGraphPayload(params);
    } catch (err) {
      this.noteTransientRpcFailure(method, err);
      return fallback;
    }
    if (this.child !== child || child.killed) { await this.cleanupPreparedPayload(prepared); return fallback; }
    return this.send(method, prepared, { timeoutMs }).catch((err) => {
      this.noteTransientRpcFailure(method, err);
      return fallback;
    }).finally(() => this.cleanupPreparedPayload(prepared));
  }

  noteTransientRpcFailure(method, err) {
    const message = err?.message || String(err);
    const now = Date.now();
    this.lastStatus = {
      ...this.lastStatus,
      last_rpc_error: message,
      last_rpc_error_method: method,
      last_rpc_error_at_ms: now,
    };
    // A single core stall times out every RPC in flight at once, so the raw
    // failure stream is dozens of identical lines the operator can do nothing
    // about. Log the first of a burst, then one rolled-up line per window.
    this.transientRpcFailureCount = (this.transientRpcFailureCount || 0) + 1;
    const windowStartedAt = this.transientRpcFailureWindowAt || 0;
    if (now - windowStartedAt >= TRANSIENT_RPC_FAILURE_LOG_WINDOW_MS) {
      const suppressed = (this.transientRpcFailureCount || 1) - 1;
      const tail =
        windowStartedAt > 0 && suppressed > 0 ? ` (+${suppressed} more in the last ${Math.round((now - windowStartedAt) / 1000)}s)` : '';
      console.warn(`[NativeRenderer] transient RPC failure during ${method}: ${message}${tail}`);
      this.transientRpcFailureWindowAt = now;
      this.transientRpcFailureCount = 0;
    }
  }

  clearTransientRpcFailure() {
    this.transientRpcFailureWindowAt = 0;
    this.transientRpcFailureCount = 0;
    if (!this.lastStatus.last_rpc_error) return;
    this.lastStatus = {
      ...this.lastStatus,
      last_rpc_error: '',
      last_rpc_error_method: '',
      last_rpc_error_at_ms: 0,
    };
  }

  finishPending(id) {
    const item = this.pending.get(id);
    if (!item) return null;
    clearTimeout(item.timer);
    this.pending.delete(id);
    this.pendingBytes -= item.bytes || 0;
    // A timeout cancels work that has not yet entered the pipe.
    this.writeQueue = this.writeQueue.filter(entry => entry.id !== id);
    return item;
  }

  flushWrites() {
    const child = this.child;
    if (!child?.stdin?.writable || this.writeBlocked) return;
    while (this.writeQueue.length && this.child === child && !this.writeBlocked) {
      const item = this.writeQueue.shift();
      if (!this.pending.has(item.id)) continue;
      const payload = item.payload;
      item.payload = null;
      const writable = child.stdin.write(payload, err => {
        if (!err || this.child !== child) return;
        // A broken pipe means the core is going. Its exit handler rejects
        // every pending request with the reason ("render core stopped (exit
        // code 101)"), which says far more than EPIPE, so let the exit arrive
        // first and fall back to the write error only if the core lives on.
        const fallback = setTimeout(() => {
          if (this.child === child) this.finishPending(item.id)?.reject(err);
        }, WRITE_FAILURE_EXIT_GRACE_MS);
        fallback.unref?.();
      });
      if (writable === false) {
        this.writeBlocked = true;
        child.stdin.once('drain', () => {
          if (this.child !== child) return;
          this.writeBlocked = false;
          this.flushWrites();
        });
      }
    }
  }

  /**
   * A software adapter (lavapipe, WARP, SwiftShader) takes about a second per
   * frame and answers between frames. With the timeouts tuned for a GPU every
   * panel's request would expire and the editor would look empty, so give the
   * slow core proportionally longer.
   */
  rpcTimeoutScale() {
    return SOFTWARE_ADAPTER_NAME.test(String(this.lastStatus?.adapter_name || '')) ? 8 : 1;
  }

  send(method, params = {}, { timeoutMs = 2500 } = {}) {
    if (!this.child || !this.child.stdin?.writable) {
      return Promise.reject(new Error('Native render core process is not running'));
    }
    timeoutMs *= this.rpcTimeoutScale();
    const id = this.nextId++;
    // `reply_bytes: true` asks for snapshot payloads as Buffers (see
    // core-ipc-frames.js); the core never sees it.
    const { params: coreParams, replyBytes } = takeReplyBytesOption(params);
    const { payload, bytes } = this.encodeRequest(id, method, coreParams);
    if (this.pending.size >= this.maxPendingRequests || bytes + this.pendingBytes > this.maxPendingBytes) {
      return Promise.reject(new Error('Native render core command queue is full; retry after current work completes'));
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.finishPending(id)?.reject(new Error(`Native render core timed out handling ${method}`));
      }, timeoutMs);
      timer.unref?.();
      const item = { id, payload, bytes, resolve, reject, timer, method, replyBytes };
      this.pending.set(id, item);
      this.pendingBytes += bytes;
      this.writeQueue.push(item);
      this.flushWrites();
    });
  }

  notify(method, params = {}) {
    if (!this.child?.stdin?.writable || this.writeBlocked || this.pending.size >= this.maxPendingRequests) return false;
    const child = this.child;
    const { payload, bytes } = this.encodeRequest(0, method, takeReplyBytesOption(params).params);
    if (bytes + this.pendingBytes > this.maxPendingBytes) return false;
    if (child.stdin.write(payload) === false) {
      this.writeBlocked = true;
      child.stdin.once('drain', () => {
        if (this.child !== child) return;
        this.writeBlocked = false;
        this.flushWrites();
      });
    }
    return true;
  }

  /** One request as written to the core: a JSON line, framed with binary
   *  payloads when it carries typed arrays and the core reads frames. */
  encodeRequest(id, method, params) {
    return encodeCoreRequest({ id, method, params }, { frames: this.coreIpcFrames });
  }

  async preparePayloadItems(items, prepare) {
    const prepared = [];
    try {
      for (const item of items) prepared.push(await prepare(item));
      return prepared;
    } catch (error) {
      await this.cleanupPreparedPayload({ commands: prepared, buffers: prepared });
      throw error;
    }
  }

  async cleanupPreparedPayload(payload) {
    const batch = payload?.batch || payload;
    const entries = [...(batch?.commands || []), ...(batch?.buffers || [])];
    for (const entry of entries) {
      for (const file of [entry?.rgba_file, entry?.initial_file]) {
        const bytes = this.preparedFiles.get(file);
        if (bytes === undefined) continue;
        this.preparedFiles.delete(file);
        this.fileHandoffBytes -= bytes;
        await fs.promises.unlink(file).catch(() => {});
      }
    }
  }

  async prepareNativeCommandPayload(params) {
    if (!params || typeof params !== 'object') return params;
    if (Array.isArray(params.commands)) {
      return {
        ...params,
        commands: await this.preparePayloadItems(params.commands, (command) => this.prepareNativeCommand(
          this.prepareSharedTextureHandlesForNativeCore(command),
        )),
      };
    }
    if (params.batch && Array.isArray(params.batch.commands)) {
      return {
        ...params,
        batch: {
          ...params.batch,
          commands: await this.preparePayloadItems(params.batch.commands, (command) => this.prepareNativeCommand(
            this.prepareSharedTextureHandlesForNativeCore(command),
          )),
        },
      };
    }
    return params;
  }

  prepareSharedTextureHandlesForNativeCore(command) {
    if (!command || typeof command !== 'object' || !this.sharedTextureHandlePreparer) return command;
    const type = String(command.type ?? '').trim();
    const hasSharedHandle =
      command.shared_handle !== undefined ||
      command.sharedHandle !== undefined ||
      command.handle !== undefined ||
      command.shared_texture !== undefined;
    if (type && type !== 'upload_source_frame' && type !== 'upload_source_gpu_shared_texture') {
      return command;
    }
    if (!hasSharedHandle) return command;
    try {
      return this.sharedTextureHandlePreparer(command, {
        platform: this.platform,
        targetPid: this.getProcessId(),
      }) || command;
    } catch (err) {
      console.warn('[NativeRenderer] shared texture handle bridge failed; keeping original metadata', err);
      return command;
    }
  }

  async prepareNativeComputeGraphPayload(params) {
    if (!params || typeof params !== 'object' || !Array.isArray(params.buffers)) return params;
    return {
      ...params,
      buffers: await this.preparePayloadItems(params.buffers, (buffer) => this.prepareNativeComputeGraphBuffer(buffer)),
    };
  }

  async prepareNativeComputeGraphBuffer(buffer) {
    if (!buffer || typeof buffer !== 'object') return buffer;
    const rawBuffer = normalizeSourceFrameBuffer(
      buffer.initial_buffer ?? buffer.initial_bytes ?? buffer.initial_data,
    );
    if (!rawBuffer) return buffer;
    const {
      initial_buffer: _discardedBuffer,
      initial_bytes: _discardedBytes,
      initial_data: _discardedData,
      initial_b64: _discardedInitialB64,
      data_b64: _discardedDataB64,
      bytes_b64: _discardedBytesB64,
      ...rest
    } = buffer;
    if (rawBuffer.length <= 0) return rest;
    const initialFile = await this.writeNativePayloadTempFile(rawBuffer, 'graph-buffer');
    return {
      ...rest,
      initial_file: initialFile,
      initial_byte_length: rawBuffer.length,
      initial_file_delete: true,
    };
  }

  async prepareNativeCommand(command) {
    if (!command || command.type !== 'upload_source_frame') return command;
    const rawBuffer = normalizeSourceFrameBuffer(command.rgba_buffer ?? command.rgba_bytes);
    if (rawBuffer) {
      const width = Number(command.width ?? 0);
      const height = Number(command.height ?? 0);
      const expected = Math.max(0, Math.floor(width)) * Math.max(0, Math.floor(height)) * 4;
      const { rgba_buffer: _discardedBuffer, rgba_bytes: _discardedBytes, rgba_b64: _discardedB64, ...rest } = command;
      if (expected <= 0 || rawBuffer.length < expected) return rest;
      const rgbaFile = await this.writeSourceFrameTempFile(rawBuffer);
      return {
        ...rest,
        rgba_file: rgbaFile,
        rgba_byte_length: rawBuffer.length,
        rgba_file_delete: true,
      };
    }
    const encoded = command.rgba_b64;
    if (typeof encoded !== 'string' || encoded.length < SOURCE_FRAME_FILE_HANDOFF_B64_THRESHOLD) {
      return command;
    }
    const width = Number(command.width ?? 0);
    const height = Number(command.height ?? 0);
    const expected = Math.max(0, Math.floor(width)) * Math.max(0, Math.floor(height)) * 4;
    const raw = Buffer.from(encoded, 'base64');
    if (expected <= 0 || raw.length < expected) return command;
    const rgbaFile = await this.writeSourceFrameTempFile(raw);
    const { rgba_b64: _discarded, ...rest } = command;
    return {
      ...rest,
      rgba_file: rgbaFile,
      rgba_byte_length: raw.length,
      rgba_file_delete: true,
    };
  }

  async writeSourceFrameTempFile(bytes) {
    return this.writeNativePayloadTempFile(bytes, 'frame');
  }

  async writeNativePayloadTempFile(bytes, prefix) {
    if (this.fileHandoffJobs >= 16 || this.fileHandoffBytes + bytes.length > 64 * 1024 * 1024) {
      throw new Error('Native file handoff budget exceeded');
    }
    this.fileHandoffJobs++;
    this.fileHandoffBytes += bytes.length;
    let filePath;
    let retained = false;
    try {
      if (!this.tempFrameDirPromise) {
        this.tempFrameDirPromise = fs.promises.mkdtemp(path.join(os.tmpdir(), 'ghost-render-core-frames-'))
          .then(dir => { require('./temp-dirs.cjs').markOwned(fs, path, dir); this.tempFrameDir = dir; return dir; })
          .catch(error => { this.tempFrameDirPromise = null; throw error; });
      }
      const dir = await this.tempFrameDirPromise;
      const safePrefix = String(prefix || 'payload').replace(/[^a-z0-9_-]/gi, '-').slice(0, 32) || 'payload';
      const name = `${safePrefix}-${process.pid}-${Date.now()}-${this.tempFrameSerial++}.rgba`;
      filePath = path.join(dir, name);
      await fs.promises.writeFile(filePath, bytes);
      this.preparedFiles.set(filePath, bytes.length);
      retained = true;
      return filePath;
    } finally {
      this.fileHandoffJobs--;
      if (!retained) {
        this.fileHandoffBytes -= bytes.length;
        if (filePath) await fs.promises.unlink(filePath).catch(() => {});
      }
    }
  }

  ensureProcess(executable) {
    if (this.child && !this.child.killed) return;
    console.log(`[NativeRenderer] launching ${executable}`);
    const childEnv = { ...this.env, RUST_BACKTRACE: this.env.RUST_BACKTRACE || '1' };
    applyCoreIpcFramesEnv(childEnv, this.coreIpcFramesWanted);
    if (!childEnv.GA_FFMPEG_PATH) {
      childEnv.GA_FFMPEG_PATH = resolveFfmpegPath(this.env, this.platform);
    }
    // cwd is the executable's own directory, NOT appRoot.
    //
    // In a packaged build `appRoot` is `path.join(__dirname, '..')` evaluated
    // from inside the archive, i.e. `.../Contents/Resources/app.asar`. That is
    // a FILE, so spawning with it as cwd fails with ENOTDIR before the core
    // ever runs, and a native-only build sits on NATIVE OFFLINE with a
    // working, signed binary right there on disk.
    //
    // Do NOT try to detect this with fs. Electron's asar-aware fs reports
    // app.asar as a directory — existsSync() and statSync().isDirectory() both
    // return true inside Electron (plain node says false) — so an fs guard
    // passes and the spawn still fails. spawn() uses the real syscall, which
    // sees the file. That is exactly how the first attempt at this fix broke.
    //
    // The core never reads its cwd, so the binary's own directory is a safe
    // home in both dev and packaged builds. On Windows it is also where the
    // DXC dlls ship, which is the directory Windows resolves them from anyway.
    //
    // This never fired before 1.9.9999: the core was not bundled, so
    // findExecutable() returned null, start() reported "binary missing", and
    // the spawn was never reached.
    const spawnCwd = path.dirname(executable);
    this.child = spawn(executable, [], {
      cwd: spawnCwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: childEnv,
    });
    const child = this.child;
    // However it ends (stopped, crashed), its decoded audio folder goes.
    child.once('exit', () => this.removeCoreAudioDirs(child.pid));
    this.coreInstance += 1;
    this.coreLifecycle = {
      core_instance: this.coreInstance,
      core_exited_unexpectedly: false,
      core_exit_code: null,
      core_exit_signal: null,
      core_failure_hint: null,
    };
    this.lastStatus = this.withCoreLifecycle(this.lastStatus);
    this.stdoutReader.reset();
    this.coreIpcFrames = false;
    this.coreIpcRawReplies = false;
    this.writeBlocked = false;
    // Read as bytes: a reply may carry a binary payload frame.
    this.child.stdout.on('data', (chunk) => { if (this.child === child) this.handleStdout(chunk); });
    this.child.stderr.setEncoding('utf8');
    this.child.stderr.on('data', (chunk) => {
      String(chunk).split(/\r?\n/).filter(Boolean).forEach((line) => {
        console.log(`[NativeRenderer] ${line}`);
      });
    });
    // A write that races the core's exit fails with EPIPE. The request's own
    // write callback rejects it and the 'exit' handler reports the death, so
    // the pipe's error event only needs a listener; without one it throws.
    this.child.stdin.on('error', (err) => {
      if (this.child !== child) return;
      console.log(`[NativeRenderer] could not write to the core: ${err?.message || err}`);
    });
    // Only a process that is still the current child reaches these: an
    // intended stop (killProcess) clears this.child first.
    this.child.on('exit', (code, signal) => {
      if (this.child !== child) return;
      const failure = describeNativeCoreExit({ code, signal, platform: this.platform });
      console.log(`[NativeRenderer] exited code=${code} signal=${signal} (${failure.codeLabel})`);
      this.child = null;
      this.noteCoreFailure(failure, { code, signal });
    });
    this.child.on('error', (err) => {
      if (this.child !== child) return;
      const failure = describeNativeCoreExit({ spawnError: err, platform: this.platform });
      console.log(`[NativeRenderer] could not run the core: ${err?.message || err}`);
      // A failed spawn has no process to wait for.
      if (this.child === child) this.child = null;
      this.noteCoreFailure(failure, { code: null, signal: null });
    });
  }

  noteCoreFailure(failure, { code, signal }) {
    this.coreLifecycle = {
      core_instance: this.coreInstance,
      core_exited_unexpectedly: true,
      core_exit_code: typeof code === 'number' ? code : null,
      core_exit_signal: signal ?? null,
      core_failure_hint: failure.hint,
    };
    this.rejectPending(new Error(`${failure.message} ${failure.hint}`));
    this.coreCapabilitiesConfirmed = false;
    this.coreCapabilitiesError = failure.message;
    this.lastStatus = this.withCoreLifecycle({
      ...this.lastStatus,
      running: false,
      backend_ready: false,
      last_frame_error: failure.message,
    });
  }

  handleStdout(chunk) {
    this.stdoutReader.push(chunk);
  }

  handleLine(line, blobs = null) {
    if (!line) return;
    let message;
    try {
      message = decodeCoreLine(line, blobs, {
        raw: this.coreIpcRawReplies,
        wantsBytes: (reply) => !!this.pending.get(reply?.id)?.replyBytes,
      });
    } catch {
      console.log(`[NativeRenderer] ${line}`);
      return;
    }
    if (isCoreIpcFramesHello(message)) {
      this.coreIpcFrames = this.coreIpcFramesWanted;
      this.coreIpcRawReplies = this.coreIpcFramesWanted && coreIpcRawReplies(message);
      return;
    }
    const pending = this.finishPending(message.id);
    if (!pending) return;
    if (message.ok) {
      this.clearTransientRpcFailure();
      pending.resolve(message.result);
    } else {
      pending.reject(new Error(message.error || 'Native render core command failed'));
    }
  }

  rejectPending(err) {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(err);
    }
    this.pending.clear();
    this.writeQueue = [];
    this.pendingBytes = 0;
    this.writeBlocked = false;
  }

  killProcess() {
    if (!this.child) {
      this.cleanupTempFrameDir();
      return;
    }
    const pid = this.child.pid;
    let sent = false;
    try { sent = this.child.kill('SIGTERM'); } catch {}
    console.log(`[NativeRenderer] stopping the core (pid ${pid}): SIGTERM ${sent ? 'sent' : 'not delivered'}`);
    this.child = null;
    this.rejectPending(new Error('Native render core stopped'));
    this.cleanupTempFrameDir();
  }

  findExecutable() {
    if (this.env.GA_NATIVE_RENDER_CORE_PATH && fs.existsSync(this.env.GA_NATIVE_RENDER_CORE_PATH)) {
      return this.env.GA_NATIVE_RENDER_CORE_PATH;
    }
    const bin = this.platform === 'win32' ? 'ghost-render-core.exe' : 'ghost-render-core';
    const candidates = [
      path.join(this.appRoot, 'native-renderer', 'target', 'release', bin),
      path.join(this.appRoot, 'native-renderer', 'target', 'debug', bin),
    ];
    if (this.isPackaged && this.resourcesPath) {
      candidates.unshift(path.join(this.resourcesPath, 'native-renderer', bin));
    }
    return candidates.find((candidate) => fs.existsSync(candidate)) || null;
  }

  cleanupTempFrameDir() {
    if (!this.tempFrameDir) return;
    try { fs.rmSync(this.tempFrameDir, { recursive: true, force: true }); } catch {}
    this.tempFrameDir = null;
    this.tempFrameDirPromise = null;
  }
}

function commandToMethod(command) {
  return String(command || '').startsWith(COMMAND_PREFIX)
    ? String(command).slice(COMMAND_PREFIX.length)
    : command;
}

function nativeGraphInstrumentSet(capabilities) {
  const ids = new Set();
  for (const id of capabilities?.native_graph_instruments ?? []) {
    const normalized = String(id || '').trim().toLowerCase();
    if (normalized) ids.add(normalized);
  }
  for (const entry of capabilities?.native_graph_instrument_manifest ?? []) {
    const normalized = String(entry?.id || '').trim().toLowerCase();
    if (normalized) ids.add(normalized);
  }
  return ids;
}

function expectedSourceFrameSharedTextureImport(platform = process.platform) {
  if (platform === 'darwin') {
    return {
      supported: true,
      backend: 'metal',
      platform: 'iosurface',
      importer: 'metal-iosurface',
      handleScope: 'global-id',
    };
  }
  if (platform === 'win32') {
    return {
      supported: true,
      backend: 'd3d12',
      platform: 'dxgi',
      importer: 'd3d12-open-shared-handle',
      handleScope: 'process-handle',
    };
  }
  return {
    supported: false,
    backend: 'vulkan',
    platform: 'unsupported',
    importer: 'none',
    handleScope: '',
  };
}

function stringListMissing(value, required) {
  const values = new Set((Array.isArray(value) ? value : []).map((item) => String(item).toLowerCase()));
  return required.filter((item) => !values.has(String(item).toLowerCase()));
}

function sourceFrameSharedTextureImportReadiness(capabilities, platform = process.platform) {
  const contract = capabilities?.source_frame_shared_texture_import;
  if (!contract || typeof contract !== 'object') {
    return {
      ok: false,
      detail: 'missing source_frame_shared_texture_import contract',
    };
  }

  const expected = expectedSourceFrameSharedTextureImport(platform);
  if (!expected.supported) {
    return {
      ok: false,
      detail: contract.reason || 'native source-frame shared texture import is only implemented for Metal IOSurface and D3D12 DXGI',
    };
  }

  const missing = [];
  if (!contract.available) {
    missing.push(contract.reason || 'contract available=false');
  }
  for (const [key, expectedValue] of [
    ['backend', expected.backend],
    ['platform', expected.platform],
    ['importer', expected.importer],
    ['handle_scope', expected.handleScope],
  ]) {
    const actual = String(contract[key] ?? '');
    if (actual !== expectedValue) missing.push(`${key} ${JSON.stringify(actual)} != ${JSON.stringify(expectedValue)}`);
  }
  for (const encoding of stringListMissing(contract.accepted_handle_encodings, ['integer', 'base64', 'hex', 'opaque'])) {
    missing.push(`handle encoding ${encoding}`);
  }
  for (const format of stringListMissing(contract.accepted_formats, ['bgra8unorm', 'rgba8unorm', '80', '87', '28', '70'])) {
    missing.push(`format ${format}`);
  }

  if (missing.length) {
    return {
      ok: false,
      detail: `source-frame shared texture import contract incomplete: ${missing.join('; ')}`,
    };
  }
  return {
    ok: true,
    detail: `${expected.importer} import active for ${expected.platform} ${expected.handleScope} source-frame handles`,
  };
}

function expectedOutputSharedTextureExport(platform = process.platform) {
  if (platform === 'darwin') {
    return {
      supported: true,
      backend: 'metal',
      platform: 'iosurface',
      exporter: 'metal-iosurface',
      handleScope: 'global-id',
      preferredTransport: 'handle',
      handleByteLength: 4,
    };
  }
  if (platform === 'win32') {
    return {
      supported: true,
      backend: 'd3d12',
      platform: 'dxgi',
      exporter: 'd3d12-shared-resource-name',
      handleScope: 'process-local',
      preferredTransport: 'shared_name',
      handleByteLength: 8,
    };
  }
  return {
    supported: false,
    backend: 'vulkan',
    platform: 'unsupported',
    exporter: 'none',
    handleScope: '',
    preferredTransport: '',
    handleByteLength: 0,
  };
}

function outputSharedTextureExportReadiness(capabilities, platform = process.platform) {
  const contract = capabilities?.output_shared_texture_export;
  if (!contract || typeof contract !== 'object') {
    return {
      ok: false,
      detail: 'missing output_shared_texture_export contract',
    };
  }

  const expected = expectedOutputSharedTextureExport(platform);
  if (!expected.supported) {
    return {
      ok: false,
      detail: contract.reason || 'native output shared-texture export is only implemented for Metal IOSurface and D3D12 DXGI',
    };
  }

  const missing = [];
  if (!contract.available) {
    missing.push(contract.reason || 'contract available=false');
  }
  for (const [key, expectedValue] of [
    ['backend', expected.backend],
    ['platform', expected.platform],
    ['exporter', expected.exporter],
    ['handle_scope', expected.handleScope],
    ['preferred_transport', expected.preferredTransport],
    ['handle_encoding', 'integer'],
  ]) {
    const actual = String(contract[key] ?? '');
    if (actual !== expectedValue) missing.push(`${key} ${JSON.stringify(actual)} != ${JSON.stringify(expectedValue)}`);
  }
  const handleByteLength = Number(contract.handle_byte_length ?? 0);
  if (handleByteLength !== expected.handleByteLength) {
    missing.push(`handle_byte_length ${handleByteLength || 'missing'} != ${expected.handleByteLength}`);
  }
  const exportedFormats = Array.isArray(contract.exported_formats)
    ? contract.exported_formats.map(String)
    : [];
  if (exportedFormats.length !== 1 || exportedFormats[0] !== 'bgra8unorm') {
    missing.push(`exported_formats ${JSON.stringify(exportedFormats)} != ["bgra8unorm"]`);
  }
  for (const [key, expectedValue] of [
    ['color_space', 'srgb'],
    ['storage_format', 'bgra8unorm'],
    ['storage_encoding', 'srgb-encoded-bgra8unorm'],
    ['alpha_mode', 'opaque'],
    ['single_render_source', 'core-output-composite'],
  ]) {
    const actual = String(contract[key] ?? '');
    if (actual !== expectedValue) missing.push(`${key} ${JSON.stringify(actual)} != ${JSON.stringify(expectedValue)}`);
  }
  if (contract.premultiplied_alpha !== false) {
    missing.push('premultiplied_alpha must be false');
  }
  if (contract.zero_conversions !== true) {
    missing.push('zero_conversions must be true');
  }

  if (missing.length) {
    return {
      ok: false,
      detail: `output shared texture export contract incomplete: ${missing.join('; ')}`,
    };
  }
  return {
    ok: true,
    detail: `${expected.exporter} output export active for ${expected.platform} ${expected.preferredTransport} transport; bgra8unorm storage tagged srgb`,
  };
}

function normalizeCapabilities(capabilities, previous = makeDefaultCapabilities()) {
  const source = capabilities && typeof capabilities === 'object' ? capabilities : {};
  const prevFeatures = previous.features && typeof previous.features === 'object' ? previous.features : {};
  const nextFeatures = source.features && typeof source.features === 'object' ? source.features : {};
  const prevLimits = previous.limits && typeof previous.limits === 'object' ? previous.limits : {};
  const nextLimits = source.limits && typeof source.limits === 'object' ? source.limits : {};
  return {
    ...makeDefaultCapabilities({ backend: source.backend ?? previous.backend }),
    ...previous,
    ...source,
    schema_version: Number(source.schema_version ?? previous.schema_version ?? 1),
    backend: source.backend ?? previous.backend ?? null,
    core_capabilities_confirmed: !!(source.core_capabilities_confirmed ?? previous.core_capabilities_confirmed ?? false),
    core_capabilities_error: source.core_capabilities_error ?? previous.core_capabilities_error ?? null,
    implemented_methods: Array.isArray(source.implemented_methods)
      ? source.implemented_methods.map(String)
      : previous.implemented_methods ?? [],
    implemented_command_types: Array.isArray(source.implemented_command_types)
      ? source.implemented_command_types.map(String)
      : previous.implemented_command_types ?? [],
    native_graph_instruments: Array.isArray(source.native_graph_instruments)
      ? source.native_graph_instruments.map(String)
      : previous.native_graph_instruments ?? [],
    native_compositor_blend_modes: Array.isArray(source.native_compositor_blend_modes)
      ? source.native_compositor_blend_modes
          .filter((entry) => entry && typeof entry === 'object')
          .map((entry) => ({
            ...entry,
            id: String(entry.id ?? ''),
            code: Number(entry.code ?? 0),
          }))
          .filter((entry) => entry.id)
      : previous.native_compositor_blend_modes ?? [],
    native_compositor_effect_descriptors: Array.isArray(source.native_compositor_effect_descriptors)
      ? source.native_compositor_effect_descriptors
          .filter((entry) => entry && typeof entry === 'object')
          .map((entry) => ({
            ...entry,
            id: String(entry.id ?? ''),
            code: Number(entry.code ?? 0),
            aliases: Array.isArray(entry.aliases) ? entry.aliases.map(String) : [],
            amount_min: Number(entry.amount_min ?? 0),
            amount_max: Number(entry.amount_max ?? 0),
          }))
          .filter((entry) => entry.id)
      : previous.native_compositor_effect_descriptors ?? [],
    native_effect_pass_descriptors: Array.isArray(source.native_effect_pass_descriptors)
      ? source.native_effect_pass_descriptors
          .filter((entry) => entry && typeof entry === 'object')
          .map((entry) => ({
            ...entry,
            id: String(entry.id ?? ''),
            code: Number(entry.code ?? 0),
          }))
          .filter((entry) => entry.id)
      : previous.native_effect_pass_descriptors ?? [],
    native_graph_instrument_manifest: Array.isArray(source.native_graph_instrument_manifest)
      ? source.native_graph_instrument_manifest
          .filter((entry) => entry && typeof entry === 'object')
          .map((entry) => ({
            ...entry,
            id: String(entry.id ?? ''),
            label: String(entry.label ?? entry.id ?? ''),
            source_uri_prefix: String(entry.source_uri_prefix ?? ''),
            shader_ids: Array.isArray(entry.shader_ids) ? entry.shader_ids.map(String) : [],
            features: Array.isArray(entry.features) ? entry.features.map(String) : [],
            render_target: String(entry.render_target ?? ''),
          }))
          .filter((entry) => entry.id)
      : previous.native_graph_instrument_manifest ?? [],
    features: {
      ...prevFeatures,
      ...nextFeatures,
    },
    limits: {
      ...prevLimits,
      ...nextLimits,
    },
    notes: Array.isArray(source.notes)
      ? source.notes.map(String)
      : previous.notes ?? [],
  };
}

function applyBrokerCapabilityOverlay(
  capabilities,
  textureShare,
  nativeEditorPreview = null,
  nativeFrameEncoder = null,
  videoFramePrefetch = null,
  platform = process.platform,
) {
  const features = capabilities?.features && typeof capabilities.features === 'object'
    ? { ...capabilities.features }
    : {};
  const nativeFrameExportReady = hasNativeFrameExport(capabilities);
  const outputSharedTextureExport = outputSharedTextureExportReadiness(capabilities, platform);
  const nativeTextureShareSenderReady = !!(
    outputSharedTextureExport.ok &&
    textureShare?.available &&
    (textureShare.nativeOutputCapable || textureShare.nativeOutputActive) &&
    !textureShare.nativeOutputWaitingForFrame
  );
  features.native_texture_share_sender = !!(
    features.native_texture_share_sender ||
    nativeTextureShareSenderReady
  );
  features.native_mp4_frame_encoder = !!(
    features.native_mp4_frame_encoder ||
    nativeFrameEncoder?.available
  );
  features.native_recording = !!(
    nativeFrameExportReady &&
    (features.native_recording || features.native_mp4_frame_encoder)
  );
  features.video_frame_prefetch = !!(
    features.video_frame_prefetch ||
    features.native_video_frame_prefetch
  );
  const nativeEffectPassHostReady = !!(
    features.compute_graph_host &&
    features.compute_graph_render &&
    features.compute_graph_texture_sampling &&
    features.compute_graph_source_frame_target
  );
  features.native_effect_pass_manifest = !!(
    features.native_effect_pass_manifest ||
    nativeEffectPassHostReady
  );
  const baseEditorPreview = capabilities?.native_editor_preview && typeof capabilities.native_editor_preview === 'object'
    ? capabilities.native_editor_preview
    : {};
  const editorPreviewFrameSourceReady = !!(
    outputSharedTextureExport.ok &&
    baseEditorPreview.source === 'core-output-composite' &&
    baseEditorPreview.single_render === true
  );
  const nativeEditorPreviewFramesPresented = Number(
    nativeEditorPreview?.lastPresentedFrame ??
    nativeEditorPreview?.framesPresented ??
    nativeEditorPreview?.addonStatus?.framesPresented ??
    0,
  );
  // Frames the presenter itself put on screen. `lastPresentedFrame` is the
  // core frame the pump last handed over, which a Windows presenter whose
  // device cannot open the core's texture (another adapter) never shows.
  // Counting that as presented kept `parented` true over an empty viewport and
  // the editor never fell back to its composite mirror.
  const nativeEditorPreviewPresenterFrames = Number(
    nativeEditorPreview?.addonStatus?.framesPresented ??
    nativeEditorPreview?.framesPresented ??
    0,
  );
  const nativeEditorPreviewProductionReady = !!(
    editorPreviewFrameSourceReady &&
    nativeEditorPreview?.available &&
    nativeEditorPreview?.attached &&
    nativeEditorPreview?.pumpActive &&
    nativeEditorPreviewFramesPresented > 0 &&
    nativeEditorPreviewPresenterFrames > 0 &&
    (
      nativeEditorPreview.presentation === 'underlay-zero-copy' ||
      nativeEditorPreview.mode === 'shared-texture-import-blit' ||
      nativeEditorPreview.mode === 'external-texture-import'
    )
  );
  const nativeEditorPreviewMerged = {
    ...baseEditorPreview,
    available: !!nativeEditorPreview?.available,
    mode: nativeEditorPreview?.mode || baseEditorPreview.mode || 'embedded-presenter-pending',
    presentation: nativeEditorPreview?.presentation || baseEditorPreview.presentation || 'unavailable',
    needs_underlay_lock_in: !nativeEditorPreviewProductionReady,
    production_ready: nativeEditorPreviewProductionReady,
    parented: !!nativeEditorPreview?.attached && nativeEditorPreviewPresenterFrames > 0,
    source: editorPreviewFrameSourceReady ? 'core-output-composite' : (baseEditorPreview.source || 'native-unavailable'),
    single_render: editorPreviewFrameSourceReady,
    transport: nativeEditorPreview?.transport || baseEditorPreview.transport || (platform === 'darwin' ? 'iosurface' : platform === 'win32' ? 'dxgi' : 'none'),
    color_space: baseEditorPreview.color_space || 'srgb',
    storage_format: baseEditorPreview.storage_format || 'bgra8unorm',
    storage_encoding: baseEditorPreview.storage_encoding || 'srgb-encoded-bgra8unorm',
    alpha_mode: baseEditorPreview.alpha_mode || 'opaque',
    premultiplied_alpha: baseEditorPreview.premultiplied_alpha === true,
    zero_conversions: baseEditorPreview.zero_conversions !== false,
    frames_presented: nativeEditorPreviewFramesPresented,
    reason: nativeEditorPreviewProductionReady
      ? 'editor preview is attached as an embedded zero-copy presenter fed by the native core output composite'
      : editorPreviewFrameSourceReady
        ? (nativeEditorPreview?.error
          ? `embedded native editor presenter is not ready: ${nativeEditorPreview.error}`
          : 'native core-output composite is available; embedded editor presenter has not presented a frame yet')
        : 'native output shared-texture export is unavailable',
  };
  features.native_editor_preview_frame_source = !!(
    features.native_editor_preview_frame_source ||
    editorPreviewFrameSourceReady
  );
  features.native_editor_preview_production = !!(
    features.native_editor_preview_production ||
    nativeEditorPreviewProductionReady
  );

  const notes = Array.isArray(capabilities?.notes) ? [...capabilities.notes] : [];
  if (
    nativeTextureShareSenderReady &&
    !notes.some((note) => String(note).includes('Electron texture-share bridge can publish native output shared textures'))
  ) {
    notes.push('Electron texture-share bridge can publish native output shared textures through Syphon/Spout when the sender is started.');
  }
  if (
    nativeFrameEncoder?.available &&
    !notes.some((note) => String(note).includes('Electron native MP4 frame encoder'))
  ) {
    notes.push('Electron native MP4 frame encoder can stream raw RGBA/BGRA frames into FFmpeg for offline, reel, and live recordings.');
  }
  if (
    videoFramePrefetch?.available &&
    !notes.some((note) => String(note).includes('Electron video frame prefetch bridge'))
  ) {
    notes.push('Electron video frame prefetch bridge is enabled for diagnostics only; production video frames must come from the native render-core decode pump.');
  }
  if (
    nativeEditorPreviewProductionReady &&
    !notes.some((note) => String(note).includes('Editor preview is using the embedded native presenter'))
  ) {
    notes.push('Editor preview is using the embedded native presenter; browser-side GPU instrument rendering is not active.');
  }

  return {
    ...capabilities,
    native_editor_preview: nativeEditorPreviewMerged,
    native_effect_pass_descriptors: nativeEffectPassHostReady
      ? NATIVE_EFFECT_PASS_DESCRIPTORS.map((entry) => ({ ...entry }))
      : capabilities?.native_effect_pass_descriptors ?? [],
    features,
    notes,
  };
}

function hasNativeFrameExport(capabilities) {
  const features = capabilities?.features && typeof capabilities.features === 'object'
    ? capabilities.features
    : {};
  const methods = Array.isArray(capabilities?.implemented_methods)
    ? capabilities.implemented_methods
    : [];
  return !!(
    features.native_frame_export &&
    features.frame_snapshot_export &&
    features.native_frame_sequence_export &&
    methods.includes('export_frame_snapshot')
  );
}

export function normalizeStatus(status, previous = makeDefaultStatus()) {
  if (!status || typeof status !== 'object') return previous;
  const backend = status.backend || previous.backend || null;
  return {
    ...makeDefaultStatus({ backend }),
    ...previous,
    running: !!status.running,
    backend,
    backend_ready: !!status.backend_ready,
    adapter_name: status.adapter_name ?? previous.adapter_name ?? null,
    adapter_luid: status.adapter_luid ?? previous.adapter_luid ?? null,
    // Per-Screen numbers for the Screens list (status.rs screen_outputs).
    screen_outputs: status.screen_outputs && typeof status.screen_outputs === 'object' ? status.screen_outputs : (previous.screen_outputs ?? null),
    // Cloud instruments' scan loads by layer (loading / ready:<points> / failed:<reason>).
    audio_visual_cloud_loads: status.audio_visual_cloud_loads && typeof status.audio_visual_cloud_loads === 'object' ? status.audio_visual_cloud_loads : {},
    // Apparition's reads of Splat layers' files by layer ({ path, state, stage, progress, points, reason }).
    forge_splat_loads: status.forge_splat_loads && typeof status.forge_splat_loads === 'object' ? status.forge_splat_loads : {},
    // Frames each Apparition layer has drawn, by layer (the start-up loader waits for the first).
    forge_layer_frames: status.forge_layer_frames && typeof status.forge_layer_frames === 'object' ? status.forge_layer_frames : {},
    // The core's own verdict, else the adapter's name (a core that predates
    // the flag): the renderer tells the user when no GPU is doing the work.
    adapter_is_software: typeof status.adapter_is_software === 'boolean'
      ? status.adapter_is_software
      : SOFTWARE_ADAPTER_NAME.test(String(status.adapter_name ?? previous.adapter_name ?? '')),
    native_caps: normalizeNativeCaps(status.native_caps, previous.native_caps),
    native_quality: normalizeNativeQuality(status.native_quality, previous.native_quality),
    source_preview_size: Number(status.source_preview_size ?? previous.source_preview_size ?? 256),
    source_previews_active: Number(status.source_previews_active ?? previous.source_previews_active ?? 0),
    source_preview_slots: Number(status.source_preview_slots ?? previous.source_preview_slots ?? 16),
    source_preview_dirty: !!(status.source_preview_dirty ?? previous.source_preview_dirty ?? false),
    source_frame_size: Number(status.source_frame_size ?? previous.source_frame_size ?? 2048),
    source_frame_format: String(status.source_frame_format ?? previous.source_frame_format ?? 'rgba8unorm'),
    source_frame_hdr: !!(status.source_frame_hdr ?? previous.source_frame_hdr ?? false),
    source_frame_mip_levels: Number(status.source_frame_mip_levels ?? previous.source_frame_mip_levels ?? 1),
    source_frames_active: Number(status.source_frames_active ?? previous.source_frames_active ?? 0),
    source_frame_slots: Number(status.source_frame_slots ?? previous.source_frame_slots ?? 8),
    isf_shader_bindings: Number(status.isf_shader_bindings ?? previous.isf_shader_bindings ?? 0),
    isf_uniform_sets: Number(status.isf_uniform_sets ?? previous.isf_uniform_sets ?? 0),
    native_shader_layers: Number(status.native_shader_layers ?? previous.native_shader_layers ?? 0),
    native_procedural_layers: Number(status.native_procedural_layers ?? previous.native_procedural_layers ?? 0),
    native_instrument_layers: Number(status.native_instrument_layers ?? previous.native_instrument_layers ?? 0),
    native_instrument_proxy_layers: Number(
      status.native_instrument_proxy_layers ??
        previous.native_instrument_proxy_layers ??
        status.native_instrument_layers ??
        previous.native_instrument_layers ??
        0,
    ),
    native_graph_source_frame_layers: Number(
      status.native_graph_source_frame_layers ?? previous.native_graph_source_frame_layers ?? 0,
    ),
    source_frame_uploads: Number(status.source_frame_uploads ?? previous.source_frame_uploads ?? 0),
    source_frame_bytes_uploaded: Number(status.source_frame_bytes_uploaded ?? previous.source_frame_bytes_uploaded ?? 0),
    source_frame_cpu_fallback_uploads: Number(
      status.source_frame_cpu_fallback_uploads ?? previous.source_frame_cpu_fallback_uploads ?? 0,
    ),
    source_frame_file_uploads: Number(status.source_frame_file_uploads ?? previous.source_frame_file_uploads ?? 0),
    source_frame_base64_uploads: Number(status.source_frame_base64_uploads ?? previous.source_frame_base64_uploads ?? 0),
    source_frame_json_uploads: Number(status.source_frame_json_uploads ?? previous.source_frame_json_uploads ?? 0),
    source_frame_shared_texture_uploads: Number(
      status.source_frame_shared_texture_uploads ?? previous.source_frame_shared_texture_uploads ?? 0,
    ),
    source_frame_shared_texture_rejected_uploads: Number(
      status.source_frame_shared_texture_rejected_uploads ??
        previous.source_frame_shared_texture_rejected_uploads ??
        0,
    ),
    source_frame_rejected_uploads: Number(
      status.source_frame_rejected_uploads ?? previous.source_frame_rejected_uploads ?? 0,
    ),
    source_frame_input_bytes_uploaded: Number(
      status.source_frame_input_bytes_uploaded ?? previous.source_frame_input_bytes_uploaded ?? 0,
    ),
    source_frame_resampled_bytes_uploaded: Number(
      status.source_frame_resampled_bytes_uploaded ?? previous.source_frame_resampled_bytes_uploaded ?? 0,
    ),
    source_frame_last_input_bytes: Number(
      status.source_frame_last_input_bytes ?? previous.source_frame_last_input_bytes ?? 0,
    ),
    source_frame_last_upload_bytes: Number(
      status.source_frame_last_upload_bytes ?? previous.source_frame_last_upload_bytes ?? 0,
    ),
    source_frame_last_upload_width: Number(
      status.source_frame_last_upload_width ?? previous.source_frame_last_upload_width ?? 0,
    ),
    source_frame_last_upload_height: Number(
      status.source_frame_last_upload_height ?? previous.source_frame_last_upload_height ?? 0,
    ),
    source_frame_last_upload_transport: String(
      status.source_frame_last_upload_transport ?? previous.source_frame_last_upload_transport ?? 'none',
    ),
    source_frame_last_reject_reason: String(
      status.source_frame_last_reject_reason ?? previous.source_frame_last_reject_reason ?? 'none',
    ),
    native_image_decodes: Number(status.native_image_decodes ?? previous.native_image_decodes ?? 0),
    native_image_decode_failures: Number(
      status.native_image_decode_failures ?? previous.native_image_decode_failures ?? 0,
    ),
    native_image_decode_bytes_uploaded: Number(
      status.native_image_decode_bytes_uploaded ?? previous.native_image_decode_bytes_uploaded ?? 0,
    ),
    native_image_decode_last_error: String(
      status.native_image_decode_last_error ?? previous.native_image_decode_last_error ?? 'none',
    ),
    native_video_frame_decodes: Number(
      status.native_video_frame_decodes ?? previous.native_video_frame_decodes ?? 0,
    ),
    native_video_frame_decode_failures: Number(
      status.native_video_frame_decode_failures ?? previous.native_video_frame_decode_failures ?? 0,
    ),
    native_video_hap_frames: Number(status.native_video_hap_frames ?? previous.native_video_hap_frames ?? 0),
    native_video_hardware_frames: Number(
      status.native_video_hardware_frames ?? previous.native_video_hardware_frames ?? 0,
    ),
    native_video_software_frames: Number(
      status.native_video_software_frames ?? previous.native_video_software_frames ?? 0,
    ),
    native_video_hardware_fallbacks: Number(
      status.native_video_hardware_fallbacks ?? previous.native_video_hardware_fallbacks ?? 0,
    ),
    native_video_last_pixel_format: String(
      status.native_video_last_pixel_format ?? previous.native_video_last_pixel_format ?? '',
    ),
    native_video_frame_decode_bytes_uploaded: Number(
      status.native_video_frame_decode_bytes_uploaded ??
        previous.native_video_frame_decode_bytes_uploaded ??
        0,
    ),
    native_video_frame_decode_last_error: String(
      status.native_video_frame_decode_last_error ??
        previous.native_video_frame_decode_last_error ??
        'none',
    ),
    native_video_frame_cache_entries: Number(
      status.native_video_frame_cache_entries ?? previous.native_video_frame_cache_entries ?? 0,
    ),
    native_video_frame_cache_bytes: Number(
      status.native_video_frame_cache_bytes ?? previous.native_video_frame_cache_bytes ?? 0,
    ),
    native_video_frame_cache_hits: Number(
      status.native_video_frame_cache_hits ?? previous.native_video_frame_cache_hits ?? 0,
    ),
    native_video_frame_cache_misses: Number(
      status.native_video_frame_cache_misses ?? previous.native_video_frame_cache_misses ?? 0,
    ),
    native_video_frame_cache_evictions: Number(
      status.native_video_frame_cache_evictions ?? previous.native_video_frame_cache_evictions ?? 0,
    ),
    native_video_sessions: Array.isArray(status.native_video_sessions)
      ? status.native_video_sessions.map((session) => ({
          // Set while a phase target is steering this session's speed.
          phase_error_seconds: Number.isFinite(session?.phase_error_seconds) ? Number(session.phase_error_seconds) : null,
          source_id: String(session?.source_id ?? ''),
          signature: String(session?.signature ?? ''),
          frames_dropped: Number(session?.frames_dropped ?? 0),
          reserved_bytes: Number(session?.reserved_bytes ?? 0),
          playback_rate: Number(session?.playback_rate ?? 1),
          clock_seconds: Number(session?.clock_seconds ?? 0),
          next_frame_seconds: session?.next_frame_seconds == null ? null : Number(session.next_frame_seconds),
          source_time_seconds: session?.source_time_seconds == null ? null : Number(session.source_time_seconds),
          source_frame_duration_seconds: session?.source_frame_duration_seconds == null ? null : Number(session.source_frame_duration_seconds),
          source_fps: session?.source_fps == null ? null : Number(session.source_fps),
          source_duration_seconds: session?.source_duration_seconds == null ? null : Number(session.source_duration_seconds),
          source_frame_step_exact: session?.source_frame_step_exact === true,
          scrub_cache_hits: Number(session?.scrub_cache_hits ?? 0),
          scrub_cache_misses: Number(session?.scrub_cache_misses ?? 0),
          forward_continuations: Number(session?.forward_continuations ?? 0),
          optional_cache_bytes: Number(session?.optional_cache_bytes ?? 0),
          seek_generation: Number(session?.seek_generation ?? 0),
          play_state_changes: Number(session?.play_state_changes ?? 0),
          state: String(session?.state ?? 'armed'),
          buffered_frames: Number(session?.buffered_frames ?? 0),
          frames_presented: Number(session?.frames_presented ?? 0),
          waiting_for_memory_bytes: Number(session?.waiting_for_memory_bytes ?? 0),
          backend: String(session?.backend ?? 'unknown'),
          fallback_reason: String(session?.fallback_reason ?? ''),
          uri: String(session?.uri ?? ''),
          decode_max_edge: Number.isFinite(session?.decode_max_edge) ? Number(session.decode_max_edge) : null,
        }))
      : (previous.native_video_sessions ?? []),
    native_video_sessions_armed: Number(
      status.native_video_sessions_armed ?? previous.native_video_sessions_armed ?? 0,
    ),
    native_video_sessions_prerolled: Number(
      status.native_video_sessions_prerolled ?? previous.native_video_sessions_prerolled ?? 0,
    ),
    native_video_sessions_playing: Number(
      status.native_video_sessions_playing ?? previous.native_video_sessions_playing ?? 0,
    ),
    native_video_session_evictions: Number(
      status.native_video_session_evictions ?? previous.native_video_session_evictions ?? 0,
    ),
    video_oneshot_decodes_during_playback: Number(
      status.video_oneshot_decodes_during_playback ?? previous.video_oneshot_decodes_during_playback ?? 0,
    ),
    native_video_trigger_last_latency_us: Number(
      status.native_video_trigger_last_latency_us ?? previous.native_video_trigger_last_latency_us ?? 0,
    ),
    native_video_trigger_max_latency_us: Number(
      status.native_video_trigger_max_latency_us ?? previous.native_video_trigger_max_latency_us ?? 0,
    ),
    native_video_stream_underflows: Number(
      status.native_video_stream_underflows ?? previous.native_video_stream_underflows ?? 0,
    ),
    clip_audio_underflow_events: Number(status.clip_audio_underflow_events ?? previous.clip_audio_underflow_events ?? 0),
    clip_audio_underflow_frames: Number(status.clip_audio_underflow_frames ?? previous.clip_audio_underflow_frames ?? 0),
    clip_audio_lookahead_ms: Number(status.clip_audio_lookahead_ms ?? previous.clip_audio_lookahead_ms ?? 0),
    clip_audio_mixer_priority: String(status.clip_audio_mixer_priority ?? previous.clip_audio_mixer_priority ?? 'idle'),
    native_instrument_frame_renders: Number(status.native_instrument_frame_renders ?? previous.native_instrument_frame_renders ?? 0),
    compute_graph_runs: Number(status.compute_graph_runs ?? previous.compute_graph_runs ?? 0),
    compute_graph_passes: Number(status.compute_graph_passes ?? previous.compute_graph_passes ?? 0),
    compute_graph_render_passes: Number(
      status.compute_graph_render_passes ?? previous.compute_graph_render_passes ?? 0,
    ),
    compute_graph_snapshot_renders: Number(
      status.compute_graph_snapshot_renders ?? previous.compute_graph_snapshot_renders ?? 0,
    ),
    compute_graph_source_frame_renders: Number(
      status.compute_graph_source_frame_renders ?? previous.compute_graph_source_frame_renders ?? 0,
    ),
    compute_graph_readbacks: Number(status.compute_graph_readbacks ?? previous.compute_graph_readbacks ?? 0),
    compute_graph_readback_bytes: Number(
      status.compute_graph_readback_bytes ?? previous.compute_graph_readback_bytes ?? 0,
    ),
    compute_graph_persistent_buffers: Number(
      status.compute_graph_persistent_buffers ?? previous.compute_graph_persistent_buffers ?? 0,
    ),
    frame_snapshot_reads: Number(status.frame_snapshot_reads ?? previous.frame_snapshot_reads ?? 0),
    frame_snapshot_bytes_read: Number(status.frame_snapshot_bytes_read ?? previous.frame_snapshot_bytes_read ?? 0),
    frame_health_checks: Number(status.frame_health_checks ?? previous.frame_health_checks ?? 0),
    dark_frame_warnings: Number(status.dark_frame_warnings ?? previous.dark_frame_warnings ?? 0),
    last_frame_checksum: status.last_frame_checksum ?? previous.last_frame_checksum ?? null,
    last_frame_nonzero_pixels: Number(status.last_frame_nonzero_pixels ?? previous.last_frame_nonzero_pixels ?? 0),
    last_frame_bright_pixels: Number(status.last_frame_bright_pixels ?? previous.last_frame_bright_pixels ?? 0),
    last_frame_average_luma: Number(status.last_frame_average_luma ?? previous.last_frame_average_luma ?? 0),
    last_frame_max_luma: Number(status.last_frame_max_luma ?? previous.last_frame_max_luma ?? 0),
    last_frame_dark: !!(status.last_frame_dark ?? previous.last_frame_dark ?? false),
    render_clock_mode: status.render_clock_mode || previous.render_clock_mode || 'live',
    render_clock_time: Number(status.render_clock_time ?? previous.render_clock_time ?? 0),
    render_clock_frame_index: Number(status.render_clock_frame_index ?? previous.render_clock_frame_index ?? 0),
    render_clock_updates: Number(status.render_clock_updates ?? previous.render_clock_updates ?? 0),
    decode_backend: status.decode_backend || previous.decode_backend || defaultDecodeBackend(),
    last_rpc_error: status.last_rpc_error
      ? String(status.last_rpc_error)
      : String(previous.last_rpc_error ?? ''),
    last_rpc_error_method: status.last_rpc_error_method
      ? String(status.last_rpc_error_method)
      : String(previous.last_rpc_error_method ?? ''),
    last_rpc_error_at_ms: Number(status.last_rpc_error_at_ms || previous.last_rpc_error_at_ms || 0),
    output_width: Number(status.output_width ?? status.width ?? previous.output_width ?? 1920),
    output_height: Number(status.output_height ?? status.height ?? previous.output_height ?? 1080),
    output_format: String(status.output_format ?? previous.output_format ?? 'unknown'),
    target_fps: Number(status.target_fps ?? previous.target_fps ?? 60),
    present_mode: status.present_mode || previous.present_mode || 'vsync',
    surface_present_mode: status.surface_present_mode || previous.surface_present_mode || 'unconfigured',
    allow_tearing: !!(status.allow_tearing ?? previous.allow_tearing ?? false),
    max_frame_latency: Number(status.max_frame_latency ?? previous.max_frame_latency ?? 2),
    use_waitable_object: !!(status.use_waitable_object ?? previous.use_waitable_object ?? false),
    command_queue_capacity: Number(status.command_queue_capacity ?? previous.command_queue_capacity ?? 8192),
    command_drain_limit: Number(status.command_drain_limit ?? previous.command_drain_limit ?? 1024),
    auto_present_on_state_change: !!(
      status.auto_present_on_state_change ?? previous.auto_present_on_state_change ?? true
    ),
    decode_store_cpu_backup_frames: !!(
      status.decode_store_cpu_backup_frames ?? previous.decode_store_cpu_backup_frames ?? false
    ),
    decode_allow_synthetic_fallback: !!(
      status.decode_allow_synthetic_fallback ?? previous.decode_allow_synthetic_fallback ?? false
    ),
    media_queue_capacity: Number(status.media_queue_capacity ?? previous.media_queue_capacity ?? 2048),
    decode_handoff_queue_capacity: Number(
      status.decode_handoff_queue_capacity ?? previous.decode_handoff_queue_capacity ?? 4096,
    ),
    media_high_burst_limit: Number(status.media_high_burst_limit ?? previous.media_high_burst_limit ?? 7),
    prefetch_cache_max_entries: Number(
      status.prefetch_cache_max_entries ?? previous.prefetch_cache_max_entries ?? 4096,
    ),
    prefetch_cache_prune_count: Number(
      status.prefetch_cache_prune_count ?? previous.prefetch_cache_prune_count ?? 256,
    ),
    video_frame_prefetch_cache_entries: Number(
      status.video_frame_prefetch_cache_entries ?? previous.video_frame_prefetch_cache_entries ?? 0,
    ),
    video_frame_prefetch_cache_bytes: Number(
      status.video_frame_prefetch_cache_bytes ?? previous.video_frame_prefetch_cache_bytes ?? 0,
    ),
    video_frame_prefetch_cache_hits: Number(
      status.video_frame_prefetch_cache_hits ?? previous.video_frame_prefetch_cache_hits ?? 0,
    ),
    video_frame_prefetch_cache_misses: Number(
      status.video_frame_prefetch_cache_misses ?? previous.video_frame_prefetch_cache_misses ?? 0,
    ),
    video_frame_prefetch_cache_clears: Number(
      status.video_frame_prefetch_cache_clears ?? previous.video_frame_prefetch_cache_clears ?? 0,
    ),
    video_frame_prefetch_cache_max_entries: Number(
      status.video_frame_prefetch_cache_max_entries ??
        previous.video_frame_prefetch_cache_max_entries ??
        0,
    ),
    media_drop_command_pressure_pct: Number(
      status.media_drop_command_pressure_pct ?? previous.media_drop_command_pressure_pct ?? 90,
    ),
    media_drop_decode_pressure_pct: Number(
      status.media_drop_decode_pressure_pct ?? previous.media_drop_decode_pressure_pct ?? 90,
    ),
    media_drop_io_pressure_pct: Number(
      status.media_drop_io_pressure_pct ?? previous.media_drop_io_pressure_pct ?? 90,
    ),
    media_drop_decode_priority_cutoff: Number(
      status.media_drop_decode_priority_cutoff ?? previous.media_drop_decode_priority_cutoff ?? 180,
    ),
    media_drop_io_priority_cutoff: Number(
      status.media_drop_io_priority_cutoff ?? previous.media_drop_io_priority_cutoff ?? 128,
    ),
    decode_preview_size: Number(status.decode_preview_size ?? previous.decode_preview_size ?? 96),
    decode_preview_cache_mb: Number(
      status.decode_preview_cache_mb ?? previous.decode_preview_cache_mb ?? 128,
    ),
    decode_use_output_resolution: !!(
      status.decode_use_output_resolution ?? previous.decode_use_output_resolution ?? true
    ),
    decode_target_width: Number(status.decode_target_width ?? previous.decode_target_width ?? status.width ?? 1920),
    decode_target_height: Number(status.decode_target_height ?? previous.decode_target_height ?? status.height ?? 1080),
    decode_preview_cache_bypassed: !!(
      status.decode_preview_cache_bypassed ?? previous.decode_preview_cache_bypassed ?? false
    ),
    decode_upload_queue_cap_mb: Number(
      status.decode_upload_queue_cap_mb ?? previous.decode_upload_queue_cap_mb ?? 256,
    ),
    // 0 = sized by the core to the GPU's memory.
    decode_handoff_byte_cap_mb: Number(
      status.decode_handoff_byte_cap_mb ?? previous.decode_handoff_byte_cap_mb ?? 0,
    ),
    video_decode_budget_mb: Number(status.video_decode_budget_mb ?? previous.video_decode_budget_mb ?? 0),
    gpu_memory_mb: Number(status.gpu_memory_mb ?? previous.gpu_memory_mb ?? 0),
    decode_handoff_predecode_shed_pct: Number(
      status.decode_handoff_predecode_shed_pct ?? previous.decode_handoff_predecode_shed_pct ?? 90,
    ),
    decode_predecode_estimate_cache_entries: Number(
      status.decode_predecode_estimate_cache_entries ??
        previous.decode_predecode_estimate_cache_entries ??
        0,
    ),
    decode_predecode_estimate_cache_cap_entries: Number(
      status.decode_predecode_estimate_cache_cap_entries ??
        previous.decode_predecode_estimate_cache_cap_entries ??
        8192,
    ),
    decode_predecode_estimate_cache_backpressure_active: !!(
      status.decode_predecode_estimate_cache_backpressure_active ??
        previous.decode_predecode_estimate_cache_backpressure_active ??
        false
    ),
    decode_backpressure_active: !!(
      status.decode_backpressure_active ?? previous.decode_backpressure_active ?? false
    ),
    decode_jobs_submitted: Number(status.decode_jobs_submitted ?? previous.decode_jobs_submitted ?? 0),
    decode_jobs_completed: Number(status.decode_jobs_completed ?? previous.decode_jobs_completed ?? 0),
    decode_jobs_dropped: Number(status.decode_jobs_dropped ?? previous.decode_jobs_dropped ?? 0),
    decode_queue_peak: Number(status.decode_queue_peak ?? previous.decode_queue_peak ?? 0),
    vram_budget_mb: Number(status.vram_budget_mb ?? previous.vram_budget_mb ?? 4096),
    native_graph_buffer_bytes: Number(
      status.native_graph_buffer_bytes ?? previous.native_graph_buffer_bytes ?? 0,
    ),
    native_graph_buffer_budget_bytes: Number(
      status.native_graph_buffer_budget_bytes ?? previous.native_graph_buffer_budget_bytes ?? 0,
    ),
    vram_evictions: Number(status.vram_evictions ?? previous.vram_evictions ?? 0),
    vram_evicted_bytes: Number(status.vram_evicted_bytes ?? previous.vram_evicted_bytes ?? 0),
    command_drain_limit_hits: Number(
      status.command_drain_limit_hits ?? previous.command_drain_limit_hits ?? 0,
    ),
    queued_commands_after_drain: Number(
      status.queued_commands_after_drain ?? previous.queued_commands_after_drain ?? 0,
    ),
    output_refresh_hz: Number(status.output_refresh_hz ?? previous.output_refresh_hz ?? status.target_fps ?? 60),
    output_window_attached: !!(status.output_window_attached ?? previous.output_window_attached ?? false),
    output_swapchain_ready: !!(status.output_swapchain_ready ?? previous.output_swapchain_ready ?? false),
    output_tearing_active: !!(status.output_tearing_active ?? previous.output_tearing_active ?? false),
    output_waitable_object_active: !!(
      status.output_waitable_object_active ?? previous.output_waitable_object_active ?? false
    ),
    output_present_healthy: !!(status.output_present_healthy ?? previous.output_present_healthy ?? false),
    output_present_consecutive_failures: Number(
      status.output_present_consecutive_failures ?? previous.output_present_consecutive_failures ?? 0,
    ),
    swapchain_present_attempts: Number(
      status.swapchain_present_attempts ?? previous.swapchain_present_attempts ?? 0,
    ),
    swapchain_presented: Number(status.swapchain_presented ?? previous.swapchain_presented ?? 0),
    swapchain_present_failures: Number(
      status.swapchain_present_failures ?? previous.swapchain_present_failures ?? 0,
    ),
    swapchain_last_present_result: String(
      status.swapchain_last_present_result ?? previous.swapchain_last_present_result ?? 'none',
    ),
    swapchain_last_present_error: String(
      status.swapchain_last_present_error ?? previous.swapchain_last_present_error ?? 'none',
    ),
    swapchain_present_timeouts: Number(
      status.swapchain_present_timeouts ?? previous.swapchain_present_timeouts ?? 0,
    ),
    swapchain_present_occluded: Number(
      status.swapchain_present_occluded ?? previous.swapchain_present_occluded ?? 0,
    ),
    swapchain_present_outdated: Number(
      status.swapchain_present_outdated ?? previous.swapchain_present_outdated ?? 0,
    ),
    swapchain_present_lost: Number(
      status.swapchain_present_lost ?? previous.swapchain_present_lost ?? 0,
    ),
    swapchain_present_validation_errors: Number(
      status.swapchain_present_validation_errors ?? previous.swapchain_present_validation_errors ?? 0,
    ),
    swapchain_present_max_consecutive_failures: Number(
      status.swapchain_present_max_consecutive_failures ??
        previous.swapchain_present_max_consecutive_failures ??
        0,
    ),
    swapchain_present_tearing_attempts: Number(
      status.swapchain_present_tearing_attempts ?? previous.swapchain_present_tearing_attempts ?? 0,
    ),
    swapchain_waitable_waits: Number(
      status.swapchain_waitable_waits ?? previous.swapchain_waitable_waits ?? 0,
    ),
    swapchain_waitable_timeouts: Number(
      status.swapchain_waitable_timeouts ?? previous.swapchain_waitable_timeouts ?? 0,
    ),
    frames_without_swapchain_present: Number(
      status.frames_without_swapchain_present ?? previous.frames_without_swapchain_present ?? 0,
    ),
    supports_tearing: !!(status.supports_tearing ?? previous.supports_tearing ?? false),
    supports_waitable_object: !!(status.supports_waitable_object ?? previous.supports_waitable_object ?? false),
    shader_precompile_queue_cap: Number(status.shader_precompile_queue_cap ?? previous.shader_precompile_queue_cap ?? 4096),
    shader_precompile_per_frame: Number(status.shader_precompile_per_frame ?? previous.shader_precompile_per_frame ?? 4),
    shader_metadata_cache_cap: Number(status.shader_metadata_cache_cap ?? previous.shader_metadata_cache_cap ?? 16384),
    pipeline_metadata_cache_cap: Number(status.pipeline_metadata_cache_cap ?? previous.pipeline_metadata_cache_cap ?? 128),
    texture_pool_cap_mb: Number(status.texture_pool_cap_mb ?? previous.texture_pool_cap_mb ?? 512),
    shader_cache_entries: Number(status.shader_cache_entries ?? previous.shader_cache_entries ?? 0),
    pipeline_cache_entries: Number(status.pipeline_cache_entries ?? previous.pipeline_cache_entries ?? 0),
    precompiled_vertex_shaders: Number(status.precompiled_vertex_shaders ?? previous.precompiled_vertex_shaders ?? 0),
    precompiled_pixel_shaders: Number(status.precompiled_pixel_shaders ?? previous.precompiled_pixel_shaders ?? 0),
    shader_precompile_queued: Number(status.shader_precompile_queued ?? previous.shader_precompile_queued ?? 0),
    shader_precompile_compiled: Number(status.shader_precompile_compiled ?? previous.shader_precompile_compiled ?? 0),
    shader_precompile_failed: Number(status.shader_precompile_failed ?? previous.shader_precompile_failed ?? 0),
    shader_precompile_dropped: Number(status.shader_precompile_dropped ?? previous.shader_precompile_dropped ?? 0),
    layers_seen: Number(status.layers_seen ?? previous.layers_seen ?? 0),
    scene_layers_active: Number(status.scene_layers_active ?? previous.scene_layers_active ?? 0),
    output_last_presented_layer_count: Number(
      status.output_last_presented_layer_count ?? previous.output_last_presented_layer_count ?? 0,
    ),
    frames_presented: Number(status.frames_presented ?? previous.frames_presented ?? 0),
    // Only when the core runs with GA_CORE_CHURN_PROBE=1 (churn_probe.rs).
    ...(status.gpu_object_churn ? { gpu_object_churn: status.gpu_object_churn } : {}),
    frame_profile: status.frame_profile ?? null,
    ...(status.gpu_pass_timing ? { gpu_pass_timing: status.gpu_pass_timing } : {}),
    effect_shader_specialised_draws: Number(status.effect_shader_specialised_draws ?? previous.effect_shader_specialised_draws ?? 0),
    effect_shader_shared_draws: Number(status.effect_shader_shared_draws ?? previous.effect_shader_shared_draws ?? 0),
    commands_applied: Number(status.commands_applied ?? previous.commands_applied ?? 0),
    gpu_timing_supported: !!(status.gpu_timing_supported ?? previous.gpu_timing_supported ?? false),
    avg_render_cpu_ms: Number(status.avg_render_cpu_ms ?? previous.avg_render_cpu_ms ?? 0),
    last_render_gpu_ms: Number(status.last_render_gpu_ms ?? previous.last_render_gpu_ms ?? 0),
    avg_render_gpu_ms: Number(status.avg_render_gpu_ms ?? previous.avg_render_gpu_ms ?? 0),
    // Light Bounce's GPU ms (the core's radiance passes); null when none ran lately.
    radiance_gpu_ms: Number.isFinite(status.radiance_gpu_ms) ? Number(status.radiance_gpu_ms) : null,
    radiance_stats: status.radiance_stats && typeof status.radiance_stats === 'object' ? status.radiance_stats : null,
    max_render_gpu_ms: Number(status.max_render_gpu_ms ?? previous.max_render_gpu_ms ?? 0),
    gpu_timing_samples: Number(status.gpu_timing_samples ?? previous.gpu_timing_samples ?? 0),
    gpu_timing_resolve_misses: Number(
      status.gpu_timing_resolve_misses ?? previous.gpu_timing_resolve_misses ?? 0,
    ),
    last_frame_error: status.last_frame_error ?? null,
    last_shader_error: status.last_shader_error ?? previous.last_shader_error ?? null,
  };
}

function normalizeStats(stats, previous = makeDefaultStats()) {
  if (!stats || typeof stats !== 'object') return previous;
  return {
    ...makeDefaultStats(),
    ...previous,
    ...stats,
    frames_submitted: Number(stats.frames_submitted ?? previous.frames_submitted ?? 0),
    frames_presented: Number(stats.frames_presented ?? previous.frames_presented ?? 0),
    frames_presented_explicit: Number(stats.frames_presented_explicit ?? previous.frames_presented_explicit ?? 0),
    frames_presented_auto: Number(stats.frames_presented_auto ?? previous.frames_presented_auto ?? 0),
    commands_applied: Number(stats.commands_applied ?? previous.commands_applied ?? 0),
    commands_dropped: Number(stats.commands_dropped ?? previous.commands_dropped ?? 0),
    batch_commands_coalesced: Number(stats.batch_commands_coalesced ?? previous.batch_commands_coalesced ?? 0),
    command_queue_peak: Number(stats.command_queue_peak ?? previous.command_queue_peak ?? 0),
    command_drain_limit_hits: Number(
      stats.command_drain_limit_hits ?? previous.command_drain_limit_hits ?? 0,
    ),
    queued_commands_after_drain: Number(
      stats.queued_commands_after_drain ?? previous.queued_commands_after_drain ?? 0,
    ),
    source_frame_uploads: Number(stats.source_frame_uploads ?? previous.source_frame_uploads ?? 0),
    source_frame_bytes_uploaded: Number(
      stats.source_frame_bytes_uploaded ?? previous.source_frame_bytes_uploaded ?? 0,
    ),
    native_instrument_frame_renders: Number(stats.native_instrument_frame_renders ?? previous.native_instrument_frame_renders ?? 0),
    compute_graph_runs: Number(stats.compute_graph_runs ?? previous.compute_graph_runs ?? 0),
    compute_graph_passes: Number(stats.compute_graph_passes ?? previous.compute_graph_passes ?? 0),
    compute_graph_render_passes: Number(
      stats.compute_graph_render_passes ?? previous.compute_graph_render_passes ?? 0,
    ),
    compute_graph_snapshot_renders: Number(
      stats.compute_graph_snapshot_renders ?? previous.compute_graph_snapshot_renders ?? 0,
    ),
    compute_graph_source_frame_renders: Number(
      stats.compute_graph_source_frame_renders ?? previous.compute_graph_source_frame_renders ?? 0,
    ),
    compute_graph_readbacks: Number(stats.compute_graph_readbacks ?? previous.compute_graph_readbacks ?? 0),
    compute_graph_readback_bytes: Number(
      stats.compute_graph_readback_bytes ?? previous.compute_graph_readback_bytes ?? 0,
    ),
    compute_graph_persistent_buffers: Number(
      stats.compute_graph_persistent_buffers ?? previous.compute_graph_persistent_buffers ?? 0,
    ),
    source_frame_cpu_fallback_uploads: Number(
      stats.source_frame_cpu_fallback_uploads ?? previous.source_frame_cpu_fallback_uploads ?? 0,
    ),
    source_frame_file_uploads: Number(stats.source_frame_file_uploads ?? previous.source_frame_file_uploads ?? 0),
    source_frame_base64_uploads: Number(stats.source_frame_base64_uploads ?? previous.source_frame_base64_uploads ?? 0),
    source_frame_json_uploads: Number(stats.source_frame_json_uploads ?? previous.source_frame_json_uploads ?? 0),
    source_frame_shared_texture_uploads: Number(
      stats.source_frame_shared_texture_uploads ?? previous.source_frame_shared_texture_uploads ?? 0,
    ),
    source_frame_shared_texture_rejected_uploads: Number(
      stats.source_frame_shared_texture_rejected_uploads ??
        previous.source_frame_shared_texture_rejected_uploads ??
        0,
    ),
    source_frame_rejected_uploads: Number(
      stats.source_frame_rejected_uploads ?? previous.source_frame_rejected_uploads ?? 0,
    ),
    source_frame_input_bytes_uploaded: Number(
      stats.source_frame_input_bytes_uploaded ?? previous.source_frame_input_bytes_uploaded ?? 0,
    ),
    source_frame_resampled_bytes_uploaded: Number(
      stats.source_frame_resampled_bytes_uploaded ?? previous.source_frame_resampled_bytes_uploaded ?? 0,
    ),
    source_frame_last_input_bytes: Number(
      stats.source_frame_last_input_bytes ?? previous.source_frame_last_input_bytes ?? 0,
    ),
    source_frame_last_upload_bytes: Number(
      stats.source_frame_last_upload_bytes ?? previous.source_frame_last_upload_bytes ?? 0,
    ),
    source_frame_last_upload_width: Number(
      stats.source_frame_last_upload_width ?? previous.source_frame_last_upload_width ?? 0,
    ),
    source_frame_last_upload_height: Number(
      stats.source_frame_last_upload_height ?? previous.source_frame_last_upload_height ?? 0,
    ),
    source_frame_last_upload_transport: String(
      stats.source_frame_last_upload_transport ?? previous.source_frame_last_upload_transport ?? 'none',
    ),
    source_frame_last_reject_reason: String(
      stats.source_frame_last_reject_reason ?? previous.source_frame_last_reject_reason ?? 'none',
    ),
    native_image_decodes: Number(stats.native_image_decodes ?? previous.native_image_decodes ?? 0),
    native_image_decode_failures: Number(
      stats.native_image_decode_failures ?? previous.native_image_decode_failures ?? 0,
    ),
    native_image_decode_bytes_uploaded: Number(
      stats.native_image_decode_bytes_uploaded ?? previous.native_image_decode_bytes_uploaded ?? 0,
    ),
    native_image_decode_last_error: String(
      stats.native_image_decode_last_error ?? previous.native_image_decode_last_error ?? 'none',
    ),
    native_video_frame_decodes: Number(
      stats.native_video_frame_decodes ?? previous.native_video_frame_decodes ?? 0,
    ),
    native_video_frame_decode_failures: Number(
      stats.native_video_frame_decode_failures ?? previous.native_video_frame_decode_failures ?? 0,
    ),
    native_video_hap_frames: Number(stats.native_video_hap_frames ?? previous.native_video_hap_frames ?? 0),
    native_video_hardware_frames: Number(
      stats.native_video_hardware_frames ?? previous.native_video_hardware_frames ?? 0,
    ),
    native_video_software_frames: Number(
      stats.native_video_software_frames ?? previous.native_video_software_frames ?? 0,
    ),
    native_video_hardware_fallbacks: Number(
      stats.native_video_hardware_fallbacks ?? previous.native_video_hardware_fallbacks ?? 0,
    ),
    native_video_last_pixel_format: String(
      stats.native_video_last_pixel_format ?? previous.native_video_last_pixel_format ?? '',
    ),
    native_video_frame_decode_bytes_uploaded: Number(
      stats.native_video_frame_decode_bytes_uploaded ??
        previous.native_video_frame_decode_bytes_uploaded ??
        0,
    ),
    native_video_frame_decode_last_error: String(
      stats.native_video_frame_decode_last_error ??
        previous.native_video_frame_decode_last_error ??
        'none',
    ),
    native_video_frame_cache_entries: Number(
      stats.native_video_frame_cache_entries ?? previous.native_video_frame_cache_entries ?? 0,
    ),
    native_video_frame_cache_bytes: Number(
      stats.native_video_frame_cache_bytes ?? previous.native_video_frame_cache_bytes ?? 0,
    ),
    native_video_frame_cache_hits: Number(
      stats.native_video_frame_cache_hits ?? previous.native_video_frame_cache_hits ?? 0,
    ),
    native_video_frame_cache_misses: Number(
      stats.native_video_frame_cache_misses ?? previous.native_video_frame_cache_misses ?? 0,
    ),
    native_video_frame_cache_evictions: Number(
      stats.native_video_frame_cache_evictions ?? previous.native_video_frame_cache_evictions ?? 0,
    ),
    avg_render_cpu_ms: Number(stats.avg_render_cpu_ms ?? previous.avg_render_cpu_ms ?? 0),
    gpu_timing_supported: !!(stats.gpu_timing_supported ?? previous.gpu_timing_supported ?? false),
    last_render_gpu_ms: Number(stats.last_render_gpu_ms ?? previous.last_render_gpu_ms ?? 0),
    avg_render_gpu_ms: Number(stats.avg_render_gpu_ms ?? previous.avg_render_gpu_ms ?? 0),
    max_render_gpu_ms: Number(stats.max_render_gpu_ms ?? previous.max_render_gpu_ms ?? 0),
    gpu_timing_samples: Number(stats.gpu_timing_samples ?? previous.gpu_timing_samples ?? 0),
    gpu_timing_resolve_misses: Number(
      stats.gpu_timing_resolve_misses ?? previous.gpu_timing_resolve_misses ?? 0,
    ),
    output_last_presented_layer_count: Number(
      stats.output_last_presented_layer_count ?? previous.output_last_presented_layer_count ?? 0,
    ),
    swapchain_present_attempts: Number(
      stats.swapchain_present_attempts ?? previous.swapchain_present_attempts ?? 0,
    ),
    swapchain_presented: Number(stats.swapchain_presented ?? previous.swapchain_presented ?? 0),
    swapchain_present_failures: Number(
      stats.swapchain_present_failures ?? previous.swapchain_present_failures ?? 0,
    ),
    swapchain_last_present_result: String(
      stats.swapchain_last_present_result ?? previous.swapchain_last_present_result ?? 'none',
    ),
    swapchain_last_present_error: String(
      stats.swapchain_last_present_error ?? previous.swapchain_last_present_error ?? 'none',
    ),
    swapchain_present_timeouts: Number(
      stats.swapchain_present_timeouts ?? previous.swapchain_present_timeouts ?? 0,
    ),
    swapchain_present_occluded: Number(
      stats.swapchain_present_occluded ?? previous.swapchain_present_occluded ?? 0,
    ),
    swapchain_present_outdated: Number(
      stats.swapchain_present_outdated ?? previous.swapchain_present_outdated ?? 0,
    ),
    swapchain_present_lost: Number(
      stats.swapchain_present_lost ?? previous.swapchain_present_lost ?? 0,
    ),
    swapchain_present_validation_errors: Number(
      stats.swapchain_present_validation_errors ?? previous.swapchain_present_validation_errors ?? 0,
    ),
    swapchain_present_consecutive_failures: Number(
      stats.swapchain_present_consecutive_failures ??
        previous.swapchain_present_consecutive_failures ??
        0,
    ),
    swapchain_present_max_consecutive_failures: Number(
      stats.swapchain_present_max_consecutive_failures ??
        previous.swapchain_present_max_consecutive_failures ??
        0,
    ),
    swapchain_present_tearing_attempts: Number(
      stats.swapchain_present_tearing_attempts ??
        previous.swapchain_present_tearing_attempts ??
        0,
    ),
    swapchain_waitable_waits: Number(
      stats.swapchain_waitable_waits ?? previous.swapchain_waitable_waits ?? 0,
    ),
    swapchain_waitable_timeouts: Number(
      stats.swapchain_waitable_timeouts ?? previous.swapchain_waitable_timeouts ?? 0,
    ),
    frames_without_swapchain_present: Number(
      stats.frames_without_swapchain_present ?? previous.frames_without_swapchain_present ?? 0,
    ),
  };
}

function makeDefaultCapabilities(overrides = {}) {
  return {
    schema_version: 1,
    core_version: null,
    backend: overrides.backend ?? null,
    core_capabilities_confirmed: !!overrides.core_capabilities_confirmed,
    core_capabilities_error: overrides.core_capabilities_error ?? null,
    implemented_methods: [],
    implemented_command_types: [],
    native_graph_instruments: [],
    native_graph_instrument_manifest: [],
    native_compositor_blend_modes: [],
    native_compositor_effect_descriptors: [],
    native_effect_pass_descriptors: [],
    features: {
      separate_process_render_core: false,
      managed_native_window: false,
      audio_uniform_layout: false,
      layer_compositor: false,
      layer_corner_warp: false,
      layer_uv_controls: false,
      layer_shape_masks: false,
      blend_modes: false,
      effect_descriptors: false,
      native_compositor_manifest: false,
      native_effect_pass_manifest: false,
      render_clock: false,
      frame_snapshot: false,
      frame_snapshot_export: false,
      native_frame_export: false,
      native_frame_sequence_export: false,
      frame_health: false,
      gpu_timing: false,
      shader_precompile: false,
      fragment_wgsl_host: false,
      isf_glsl_parse_probe: false,
      isf_glsl_host: false,
      native_instrument_proxies: false,
      source_preview_upload: false,
      source_frame_upload: false,
      source_frame_file_handoff: false,
      source_frame_mips: false,
      source_frame_hdr: false,
      native_static_image_decode: false,
      native_static_image_prefetch: false,
      runtime_cache_clear: false,
      native_graph_buffer_prune: false,
      compute_shader_host: false,
      compute_graph_host: false,
      compute_graph_render: false,
      compute_graph_multi_render: false,
      compute_graph_instanced_render: false,
      compute_graph_indirect_render: false,
      compute_graph_texture_sampling: false,
      compute_graph_depth_render: false,
      compute_graph_line_render: false,
      compute_graph_source_frame_target: false,
      persistent_compute_buffers: false,
      native_planet_graph: false,
      native_3d_smoke_graph: false,
      native_particle_field_graph: false,
      native_volumetric_spheres_graph: false,
      native_smoke_riders_graph: false,
      native_ink_cloud_graph: false,
      native_flythrough_graph: false,
      native_pixel_particles_graph: false,
      native_point_cloud_fx_graph: false,
      command_drain_policy: false,
      auto_present_policy: false,
      multi_pass_instruments: false,
      storage_buffer_instruments: false,
      shared_texture_source_frame_upload: false,
      native_output_mirror_texture: false,
      shared_texture_upload: false,
      shared_texture_output_export: false,
      native_texture_share_sender: false,
      native_editor_preview_frame_source: false,
      native_mp4_frame_encoder: false,
      native_media_decode: false,
      media_prefetch: false,
      native_video_frame_decode: false,
      native_video_frame_prefetch: false,
      native_video_frame_prefetch_window: false,
      native_video_decode_pump: false,
      native_video_decode_pump_window: false,
      native_media_source_playback_state: false,
      video_frame_prefetch: false,
      present_policy: false,
      managed_output_attach: false,
      managed_output_window_control: false,
      native_stage3d_scene_ingest: false,
      native_stage3d_overlay_preview: false,
      native_stage3d_mesh_preview: false,
      native_stage3d_textured_mesh_preview: false,
      native_stage3d_primitive_meshes: false,
      native_stage3d_xyz_mesh_transforms: false,
      native_stage3d_lighting_preview: false,
      native_stage3d_output_renderer: false,
      native_stage3d_recording_parity: false,
      native_projection_sim_scene_ingest: false,
      native_projection_sim_overlay_preview: false,
      native_projection_sim_mesh_preview: false,
      native_projection_sim_textured_mesh_preview: false,
      native_projection_sim_xyz_mesh_transforms: false,
      native_projection_sim_output_renderer: false,
      native_projection_sim_projector_view: false,
      native_projection_sim_recording_parity: false,
      native_recording: false,
      native_stage3d: false,
      native_projection_sim: false,
    },
    limits: {
      max_scene_layers: 0,
      source_preview_size: 0,
      source_preview_slots: 0,
      source_frame_slots: 0,
      source_frame_size: 0,
      source_frame_mip_levels: 1,
      command_queue_capacity: 0,
      command_drain_limit: 0,
    },
    audio_uniform_layout: {
      schema_version: 1,
      audio0: ['level', 'bass', 'mid', 'treble'],
      audio1: ['high', 'beat', 'beat_phase', 'bpm'],
      audio2: ['centroid', 'kick', 'snare', 'active'],
    },
    source_frame_shared_texture_import: makeDefaultSourceFrameSharedTextureImport(overrides.platform ?? process.platform),
    output_shared_texture_export: makeDefaultOutputSharedTextureExportContract(overrides.platform ?? process.platform),
    native_editor_preview: makeDefaultNativeEditorPreview(),
    notes: overrides.running === false
      ? ['Native render core is not running; no renderer fallback is available in this build.']
      : [],
    ...overrides,
  };
}

function makeDefaultSourceFrameSharedTextureImport(platform = process.platform) {
  return {
    available: false,
    backend: platform === 'darwin' ? 'metal' : platform === 'win32' ? 'd3d12' : 'unsupported',
    platform: platform === 'darwin' ? 'iosurface' : platform === 'win32' ? 'dxgi' : 'unsupported',
    importer: 'none',
    handle_scope: '',
    accepted_handle_encodings: [],
    accepted_formats: [],
    reason: 'native renderer is not running',
  };
}

function makeDefaultOutputSharedTexture(platform = process.platform) {
  return {
    available: false,
    platform: platform === 'darwin' ? 'iosurface' : platform === 'win32' ? 'dxgi' : 'unsupported',
    reason: 'native output shared texture export is unavailable',
  };
}

function makeDefaultOutputSharedTextureExportContract(platform = process.platform) {
  const expected = expectedOutputSharedTextureExport(platform);
  return {
    available: false,
    backend: expected.backend,
    platform: expected.platform,
    exporter: 'none',
    handle_scope: '',
    preferred_transport: '',
    handle_encoding: '',
    handle_byte_length: 0,
    exported_formats: [],
    color_space: 'srgb',
    storage_format: 'bgra8unorm',
    storage_encoding: 'srgb-encoded-bgra8unorm',
    alpha_mode: 'opaque',
    premultiplied_alpha: false,
    single_render_source: 'core-output-composite',
    zero_conversions: true,
    publisher: 'none',
    reason: 'native output shared texture export is unavailable',
  };
}

function makeDefaultNativeEditorPreview() {
  return {
    available: false,
    mode: 'unavailable',
    presentation: 'unavailable',
    needs_underlay_lock_in: true,
    production_ready: false,
    source: 'native-unavailable',
    single_render: false,
    transport: 'none',
    color_space: 'srgb',
    storage_format: 'bgra8unorm',
    storage_encoding: 'srgb-encoded-bgra8unorm',
    alpha_mode: 'opaque',
    premultiplied_alpha: false,
    zero_conversions: true,
    reason: 'native renderer is not running; no browser renderer fallback is available in this build',
  };
}

function makeDefaultStatus(overrides = {}) {
  const outputWidth = overrides.output_width || overrides.width || 1920;
  const outputHeight = overrides.output_height || overrides.height || 1080;
  return {
    running: false,
    backend: overrides.backend ?? null,
    backend_ready: false,
    adapter_name: null,
    native_caps: normalizeNativeCaps(overrides.native_caps),
    native_quality: normalizeNativeQuality(overrides.native_quality),
    source_preview_size: 256,
    source_previews_active: 0,
    source_preview_slots: 16,
    source_preview_dirty: false,
    source_frame_size: 2048,
    source_frame_format: 'rgba8unorm',
    source_frame_hdr: false,
    source_frame_mip_levels: 1,
    source_frames_active: 0,
    source_frame_slots: 8,
    isf_shader_bindings: 0,
    isf_uniform_sets: 0,
    native_shader_layers: 0,
    native_procedural_layers: 0,
    native_instrument_layers: 0,
    native_instrument_proxy_layers: 0,
    native_graph_source_frame_layers: 0,
    source_frame_uploads: 0,
    source_frame_bytes_uploaded: 0,
    source_frame_cpu_fallback_uploads: 0,
    source_frame_file_uploads: 0,
    source_frame_base64_uploads: 0,
    source_frame_json_uploads: 0,
    source_frame_shared_texture_uploads: 0,
    source_frame_shared_texture_rejected_uploads: 0,
    source_frame_rejected_uploads: 0,
    source_frame_input_bytes_uploaded: 0,
    source_frame_resampled_bytes_uploaded: 0,
    source_frame_last_input_bytes: 0,
    source_frame_last_upload_bytes: 0,
    source_frame_last_upload_width: 0,
    source_frame_last_upload_height: 0,
    source_frame_last_upload_transport: 'none',
    source_frame_last_reject_reason: 'none',
    native_image_decodes: 0,
    native_image_decode_failures: 0,
    native_image_decode_bytes_uploaded: 0,
    native_image_decode_last_error: 'none',
    native_video_frame_decodes: 0,
    native_video_frame_decode_failures: 0,
    native_video_frame_decode_bytes_uploaded: 0,
    native_video_frame_decode_last_error: 'none',
    native_video_frame_cache_entries: 0,
    native_video_frame_cache_bytes: 0,
    native_video_frame_cache_hits: 0,
    native_video_frame_cache_misses: 0,
    native_video_frame_cache_evictions: 0,
    native_video_hardware_frames: 0,
    native_video_hap_frames: 0,
    native_video_software_frames: 0,
    native_video_hardware_fallbacks: 0,
    native_video_last_pixel_format: '',
    native_video_sessions: [],
    native_video_sessions_armed: 0,
    native_video_sessions_prerolled: 0,
    native_video_sessions_playing: 0,
    native_video_session_evictions: 0,
    video_oneshot_decodes_during_playback: 0,
    native_video_trigger_last_latency_us: 0,
    native_video_trigger_max_latency_us: 0,
    native_video_stream_underflows: 0,
    clip_audio_underflow_events: 0,
    clip_audio_underflow_frames: 0,
    clip_audio_lookahead_ms: 0,
    clip_audio_mixer_priority: 'idle',
    native_instrument_frame_renders: 0,
    compute_graph_runs: 0,
    compute_graph_passes: 0,
    compute_graph_render_passes: 0,
    compute_graph_snapshot_renders: 0,
    compute_graph_source_frame_renders: 0,
    compute_graph_readbacks: 0,
    compute_graph_readback_bytes: 0,
    compute_graph_persistent_buffers: 0,
    decode_backend: defaultDecodeBackend(overrides.platform),
    decode_preview_size: 96,
    decode_preview_cache_mb: 128,
    decode_use_output_resolution: true,
    decode_gpu_surface_path: false,
    decode_target_width: outputWidth,
    decode_target_height: outputHeight,
    decode_preview_cache_bypassed: false,
    decode_upload_queue_cap_mb: 256,
    decode_handoff_byte_cap_mb: 0,
    video_decode_budget_mb: 0,
    gpu_memory_mb: 0,
    decode_handoff_predecode_shed_pct: 90,
    shader_precompile_queue_cap: 4096,
    shader_precompile_per_frame: 4,
    shader_metadata_cache_cap: 16384,
    pipeline_metadata_cache_cap: 128,
    decode_backend_ready: true,
    decode_backend_last_error: null,
    last_frame_error: overrides.last_frame_error ?? null,
    last_rpc_error: overrides.last_rpc_error ?? '',
    last_rpc_error_method: overrides.last_rpc_error_method ?? '',
    last_rpc_error_at_ms: Number(overrides.last_rpc_error_at_ms ?? 0),
    ffmpeg_active_video_sessions: 0,
    decode_hw_frames: 0,
    decode_predecode_estimate_cache_entries: 0,
    decode_predecode_estimate_cache_cap_entries: 8192,
    decode_predecode_estimate_cache_backpressure_active: false,
    shader_cache_entries: 0,
    pipeline_cache_entries: 0,
    precompiled_vertex_shaders: 0,
    precompiled_pixel_shaders: 0,
    shader_precompile_queued: 0,
    shader_precompile_compiled: 0,
    shader_precompile_failed: 0,
    shader_precompile_dropped: 0,
    source_frame_uploads: 0,
    source_frame_bytes_uploaded: 0,
    source_frame_cpu_fallback_uploads: 0,
    source_frame_file_uploads: 0,
    source_frame_base64_uploads: 0,
    source_frame_json_uploads: 0,
    source_frame_shared_texture_uploads: 0,
    source_frame_shared_texture_rejected_uploads: 0,
    source_frame_rejected_uploads: 0,
    source_frame_input_bytes_uploaded: 0,
    source_frame_resampled_bytes_uploaded: 0,
    source_frame_last_input_bytes: 0,
    source_frame_last_upload_bytes: 0,
    source_frame_last_upload_width: 0,
    source_frame_last_upload_height: 0,
    source_frame_last_upload_transport: 'none',
    source_frame_last_reject_reason: 'none',
    native_image_decodes: 0,
    native_image_decode_failures: 0,
    native_image_decode_bytes_uploaded: 0,
    native_image_decode_last_error: 'none',
    native_video_frame_decodes: 0,
    native_video_frame_decode_failures: 0,
    native_video_frame_decode_bytes_uploaded: 0,
    native_video_frame_decode_last_error: 'none',
    native_video_frame_cache_entries: 0,
    native_video_frame_cache_bytes: 0,
    native_video_frame_cache_hits: 0,
    native_video_frame_cache_misses: 0,
    native_video_frame_cache_evictions: 0,
    native_shader_renders: 0,
    native_instrument_frame_renders: 0,
    render_clock_mode: 'live',
    render_clock_time: 0,
    render_clock_frame_index: 0,
    render_clock_updates: 0,
    frame_snapshot_reads: 0,
    frame_snapshot_bytes_read: 0,
    frame_health_checks: 0,
    dark_frame_warnings: 0,
    last_frame_checksum: null,
    last_frame_nonzero_pixels: 0,
    last_frame_bright_pixels: 0,
    last_frame_average_luma: 0,
    last_frame_max_luma: 0,
    last_frame_dark: false,
    last_shader_error: null,
    layers_seen: 0,
    scene_layers_active: 0,
    output_last_presented_layer_count: 0,
    target_fps: 60,
    present_mode: 'vsync',
    surface_present_mode: 'unconfigured',
    allow_tearing: false,
    max_frame_latency: 2,
    use_waitable_object: false,
    command_queue_capacity: 8192,
    command_drain_limit: 1024,
    auto_present_on_state_change: true,
    decode_store_cpu_backup_frames: false,
    decode_allow_synthetic_fallback: false,
    command_drain_limit_hits: 0,
    queued_commands_after_drain: 0,
    media_queue_capacity: 2048,
    decode_handoff_queue_capacity: 4096,
    media_high_burst_limit: 7,
    prefetch_cache_max_entries: 4096,
    prefetch_cache_prune_count: 256,
    video_frame_prefetch_cache_entries: 0,
    video_frame_prefetch_cache_bytes: 0,
    video_frame_prefetch_cache_hits: 0,
    video_frame_prefetch_cache_misses: 0,
    video_frame_prefetch_cache_clears: 0,
    video_frame_prefetch_cache_max_entries: 0,
    media_drop_command_pressure_pct: 90,
    media_drop_decode_pressure_pct: 90,
    media_drop_io_pressure_pct: 90,
    media_drop_decode_priority_cutoff: 180,
    media_drop_io_priority_cutoff: 128,
    output_width: outputWidth,
    output_height: outputHeight,
    output_format: overrides.output_format || 'unknown',
    output_refresh_hz: 60,
    output_window_attached: !!overrides.output_window_attached,
    output_swapchain_ready: !!overrides.output_swapchain_ready,
    output_tearing_active: false,
    output_waitable_object_active: false,
    output_present_healthy: !!overrides.output_present_healthy,
    output_present_consecutive_failures: 0,
    swapchain_present_attempts: 0,
    swapchain_presented: 0,
    swapchain_present_failures: 0,
    swapchain_last_present_result: 'none',
    swapchain_last_present_error: 'none',
    swapchain_present_timeouts: 0,
    swapchain_present_occluded: 0,
    swapchain_present_outdated: 0,
    swapchain_present_lost: 0,
    swapchain_present_validation_errors: 0,
    swapchain_present_max_consecutive_failures: 0,
    swapchain_present_tearing_attempts: 0,
    swapchain_waitable_waits: 0,
    swapchain_waitable_timeouts: 0,
    frame_graph_violations: 0,
    frames_without_swapchain_present: 0,
    last_frame_pass_mask: 0,
    last_frame_pass_expected_mask: 0,
    device_recovery_attempts: 0,
    device_recovery_successes: 0,
    device_recovery_failures: 0,
    device_recovery_rehydrate_jobs_submitted: 0,
    device_recovery_rehydrate_jobs_dropped: 0,
    supports_tearing: false,
    supports_waitable_object: false,
    gpu_timing_supported: false,
    avg_render_cpu_ms: 0,
    max_render_cpu_ms: 0,
    render_cpu_p95_ms: 0,
    render_cpu_p99_ms: 0,
    last_render_gpu_ms: 0,
    avg_render_gpu_ms: 0,
    max_render_gpu_ms: 0,
    render_gpu_p95_ms: 0,
    render_gpu_p99_ms: 0,
    frame_budget_overruns: 0,
    consecutive_budget_overruns: 0,
    max_consecutive_budget_overruns: 0,
    queued_commands: 0,
    queued_decode_jobs: 0,
    queued_io_jobs: 0,
    pending_decode_keys: 0,
    queued_decode_handoff_bytes: 0,
    decode_handoff_queue_bytes_peak: 0,
    decode_handoff_capacity_bytes: 128 * 1024 * 1024,
    decode_handoff_utilization_pct: 0,
    decode_pending_upload_count: 0,
    decode_pending_upload_bytes: 0,
    decode_pending_upload_bytes_peak: 0,
    decode_pending_upload_capacity_bytes: 256 * 1024 * 1024,
    decode_pending_upload_utilization_pct: 0,
    decode_pending_upload_backpressure_active: false,
    decode_frame_pool_buffers: 0,
    decode_frame_pool_bytes: 0,
    decode_frame_pool_capacity_buffers: 0,
    decode_frame_pool_capacity_bytes: 0,
    decode_frame_pool_utilization_pct: 0,
    decode_frame_pool_backpressure_active: false,
    command_backpressure_active: false,
    decode_backpressure_active: false,
    decode_jobs_submitted: 0,
    decode_jobs_completed: 0,
    decode_jobs_dropped: 0,
    decode_queue_peak: 0,
    io_backpressure_active: false,
    decode_handoff_backpressure_active: false,
    degraded_mode_active: false,
    prefetched_sources: 0,
    vram_budget_mb: 4096,
    native_graph_buffer_bytes: 0,
    native_graph_buffer_budget_bytes: 0,
    vram_evictions: 0,
    vram_evicted_bytes: 0,
    vram_used_mb: 0,
    vertex_shader_cache_cap: 512,
    pixel_shader_cache_cap: 1024,
    texture_pool_cap_mb: 512,
    texture_pool_mb: 0,
    dropped_commands: 0,
    stale_preview_drops: 0,
    ...overrides,
  };
}

function normalizeNativeCaps(caps, previous = null) {
  const base = {
    adapter_name: '',
    adapter_vendor: 0,
    adapter_device: 0,
    adapter_device_type: '',
    adapter_driver: '',
    adapter_driver_info: '',
    max_texture_dimension_2d: 0,
    max_texture_dimension_3d: 0,
    max_texture_array_layers: 0,
    max_bind_groups: 0,
    max_bindings_per_bind_group: 0,
    max_sampled_textures_per_shader_stage: 0,
    max_storage_buffers_per_shader_stage: 0,
    max_storage_textures_per_shader_stage: 0,
    max_uniform_buffer_binding_size: 0,
    max_storage_buffer_binding_size: 0,
    max_buffer_size: 0,
    max_compute_workgroup_storage_size: 0,
    max_compute_invocations_per_workgroup: 0,
    max_compute_workgroup_size_x: 0,
    max_compute_workgroup_size_y: 0,
    max_compute_workgroup_size_z: 0,
    max_compute_workgroups_per_dimension: 0,
    supports_shader_f16: false,
    supports_float32_filterable: false,
    supports_timestamp_query: false,
    supports_timestamp_query_inside_encoders: false,
    supports_timestamp_query_inside_passes: false,
    supports_texture_binding_array: false,
    supports_buffer_binding_array: false,
    supports_storage_resource_binding_array: false,
    supports_texture_adapter_specific_format_features: false,
    requested_shader_f16: false,
    requested_float32_filterable: false,
    requested_timestamp_query: false,
    requested_timestamp_query_inside_encoders: false,
    requested_timestamp_query_inside_passes: false,
    recommended_quality_tier: 'unknown',
  };
  const source = caps && typeof caps === 'object' ? caps : {};
  return {
    ...base,
    ...(previous && typeof previous === 'object' ? previous : {}),
    ...source,
  };
}

function normalizeNativeQuality(quality, previous = null) {
  const base = {
    policy: 'auto',
    caps_tier: 'balanced',
    active_tier: 'balanced',
    quality_scale: 0.72,
    target_frame_ms: 16.67,
    cpu_ema_ms: 0,
    gpu_ema_ms: 0,
    overload_frames: 0,
    recovery_frames: 0,
    step_downs: 0,
    step_ups: 0,
  };
  const source = quality && typeof quality === 'object' ? quality : {};
  return {
    ...base,
    ...(previous && typeof previous === 'object' ? previous : {}),
    ...source,
    quality_scale: Number(source.quality_scale ?? previous?.quality_scale ?? base.quality_scale),
    target_frame_ms: Number(source.target_frame_ms ?? previous?.target_frame_ms ?? base.target_frame_ms),
    cpu_ema_ms: Number(source.cpu_ema_ms ?? previous?.cpu_ema_ms ?? base.cpu_ema_ms),
    gpu_ema_ms: Number(source.gpu_ema_ms ?? previous?.gpu_ema_ms ?? base.gpu_ema_ms),
    overload_frames: Number(source.overload_frames ?? previous?.overload_frames ?? base.overload_frames),
    recovery_frames: Number(source.recovery_frames ?? previous?.recovery_frames ?? base.recovery_frames),
    step_downs: Number(source.step_downs ?? previous?.step_downs ?? base.step_downs),
    step_ups: Number(source.step_ups ?? previous?.step_ups ?? base.step_ups),
  };
}

function makeDefaultStats() {
  const stats = {
    frames_submitted: 0,
    frames_presented: 0,
    frames_presented_explicit: 0,
    frames_presented_auto: 0,
    commands_applied: 0,
    commands_dropped: 0,
    batch_commands_coalesced: 0,
    command_queue_peak: 0,
    command_drain_limit_hits: 0,
    queued_commands_after_drain: 0,
    draw_calls: 0,
    pipeline_switches: 0,
    batched_draws: 0,
    decode_jobs_submitted: 0,
    decode_jobs_completed: 0,
    decode_jobs_dropped: 0,
    decode_jobs_stale_dropped: 0,
    decode_jobs_cache_skipped: 0,
    decode_jobs_pending_skipped: 0,
    decode_pending_key_forced_clears: 0,
    decode_forced_cache_hits: 0,
    decode_jobs_policy_dropped: 0,
    decode_jobs_forced: 0,
    decode_hw_frames: 0,
    decode_hard_failures: 0,
    decode_predecode_estimate_hits: 0,
    decode_predecode_estimate_misses: 0,
    decode_predecode_estimate_cache_forced_clears: 0,
    decode_predecode_estimate_cache_entries_peak: 0,
    decode_queue_peak: 0,
    decode_backend_init_attempts: 0,
    decode_backend_init_failures: 0,
    decode_backend_fallbacks: 0,
    shader_precompile_queued: 0,
    shader_precompile_compiled: 0,
    shader_precompile_failed: 0,
    shader_precompile_dropped: 0,
    source_frame_uploads: 0,
    source_frame_bytes_uploaded: 0,
    source_frame_cpu_fallback_uploads: 0,
    source_frame_file_uploads: 0,
    source_frame_base64_uploads: 0,
    source_frame_json_uploads: 0,
    source_frame_shared_texture_uploads: 0,
    source_frame_shared_texture_rejected_uploads: 0,
    source_frame_rejected_uploads: 0,
    source_frame_input_bytes_uploaded: 0,
    source_frame_resampled_bytes_uploaded: 0,
    source_frame_last_input_bytes: 0,
    source_frame_last_upload_bytes: 0,
    source_frame_last_upload_width: 0,
    source_frame_last_upload_height: 0,
    source_frame_last_upload_transport: 'none',
    source_frame_last_reject_reason: 'none',
    native_image_decodes: 0,
    native_image_decode_failures: 0,
    native_image_decode_bytes_uploaded: 0,
    native_image_decode_last_error: 'none',
    native_video_frame_decodes: 0,
    native_video_frame_decode_failures: 0,
    native_video_hardware_frames: 0,
    native_video_hap_frames: 0,
    native_video_software_frames: 0,
    native_video_hardware_fallbacks: 0,
    native_video_last_pixel_format: '',
    native_video_frame_decode_bytes_uploaded: 0,
    native_video_frame_decode_last_error: 'none',
    native_video_frame_cache_entries: 0,
    native_video_frame_cache_bytes: 0,
    native_video_frame_cache_hits: 0,
    native_video_frame_cache_misses: 0,
    native_video_frame_cache_evictions: 0,
    native_shader_renders: 0,
    native_instrument_frame_renders: 0,
    render_clock_updates: 0,
    frame_snapshot_reads: 0,
    frame_snapshot_bytes_read: 0,
    frame_health_checks: 0,
    dark_frame_warnings: 0,
    shader_cache_entries: 0,
    pipeline_cache_entries: 0,
    shader_cache_evictions: 0,
    pipeline_cache_evictions: 0,
    cache_clear_requests: 0,
    metadata_cache_clears: 0,
    precompiled_shader_cache_clears: 0,
    texture_pool_clears: 0,
    precompiled_vertex_shaders: 0,
    precompiled_pixel_shaders: 0,
    precompiled_shader_evictions: 0,
    decode_preview_cache_hits: 0,
    decode_preview_cache_misses: 0,
    decode_preview_cache_clears: 0,
    decode_preview_cache_entries: 0,
    decode_preview_cache_bytes: 0,
    ffmpeg_decode_spawns: 0,
    ffmpeg_decode_successes: 0,
    ffmpeg_decode_failures: 0,
    decode_software_fallback_frames: 0,
    decode_synthetic_fallback_frames: 0,
    ffmpeg_active_video_sessions: 0,
    ffmpeg_persistent_session_starts: 0,
    ffmpeg_persistent_session_restarts: 0,
    prefetch_cache_hits: 0,
    prefetch_cache_misses: 0,
    prefetch_cache_clears: 0,
    video_frame_prefetch_cache_hits: 0,
    video_frame_prefetch_cache_misses: 0,
    video_frame_prefetch_cache_clears: 0,
    image_resources: 0,
    image_previews_uploaded: 0,
    image_preview_bytes: 0,
    image_texture_creates: 0,
    image_texture_updates: 0,
    image_copy_ops: 0,
    preview_commands_coalesced: 0,
    layer_commands_coalesced: 0,
    vram_evictions: 0,
    vram_evicted_bytes: 0,
    stale_preview_drops: 0,
    decode_preview_commits: 0,
    decode_unbound_commit_drops: 0,
    decode_direct_texture_uploads: 0,
    decode_pending_upload_replacements: 0,
    decode_pending_upload_policy_drops: 0,
    decode_pending_upload_policy_trim_passes: 0,
    decode_pending_upload_policy_trimmed_bytes: 0,
    decode_pending_upload_count: 0,
    decode_pending_upload_bytes: 0,
    decode_pending_upload_peak: 0,
    decode_pending_upload_bytes_peak: 0,
    decode_cpu_backup_frames_stored: 0,
    decode_cpu_backup_frames_skipped: 0,
    decode_handoff_drops: 0,
    decode_handoff_policy_drops: 0,
    decode_handoff_predecode_policy_drops: 0,
    decode_handoff_predecode_projected_drops: 0,
    decode_handoff_predecode_saturation_drops: 0,
    decode_handoff_bytes_enqueued: 0,
    decode_handoff_bytes_dropped: 0,
    decode_handoff_queue_bytes_peak: 0,
    io_jobs_submitted: 0,
    io_jobs_completed: 0,
    io_jobs_dropped: 0,
    io_jobs_cache_skipped: 0,
    io_jobs_policy_dropped: 0,
    io_queue_peak: 0,
    last_render_cpu_ms: 0,
    avg_render_cpu_ms: 0,
    max_render_cpu_ms: 0,
    render_cpu_p95_ms: 0,
    render_cpu_p99_ms: 0,
    last_upload_cpu_ms: 0,
    last_composite_cpu_ms: 0,
    last_present_cpu_ms: 0,
    last_render_gpu_ms: 0,
    avg_render_gpu_ms: 0,
    max_render_gpu_ms: 0,
    render_gpu_p95_ms: 0,
    render_gpu_p99_ms: 0,
    gpu_timing_supported: false,
    gpu_timing_samples: 0,
    gpu_timing_disjoint: 0,
    gpu_timing_resolve_misses: 0,
    compute_graph_runs: 0,
    compute_graph_passes: 0,
    compute_graph_render_passes: 0,
    compute_graph_snapshot_renders: 0,
    compute_graph_source_frame_renders: 0,
    compute_graph_readbacks: 0,
    compute_graph_readback_bytes: 0,
    compute_graph_persistent_buffers: 0,
    frame_budget_overruns: 0,
    consecutive_budget_overruns: 0,
    max_consecutive_budget_overruns: 0,
    last_render_wait_ms: 0,
    last_frame_budget_ms: 16.66,
    effective_target_fps: 60,
    output_last_presented_layer_count: 0,
    swapchain_present_attempts: 0,
    swapchain_presented: 0,
    swapchain_present_failures: 0,
    swapchain_last_present_result: 'none',
    swapchain_last_present_error: 'none',
    swapchain_present_timeouts: 0,
    swapchain_present_occluded: 0,
    swapchain_present_outdated: 0,
    swapchain_present_lost: 0,
    swapchain_present_validation_errors: 0,
    swapchain_present_consecutive_failures: 0,
    swapchain_present_max_consecutive_failures: 0,
    swapchain_present_tearing_attempts: 0,
    swapchain_waitable_waits: 0,
    swapchain_waitable_timeouts: 0,
    frame_graph_violations: 0,
    frames_without_swapchain_present: 0,
    last_frame_pass_mask: 0,
    last_frame_pass_expected_mask: 0,
    device_recovery_attempts: 0,
    device_recovery_successes: 0,
    device_recovery_failures: 0,
    device_recovery_rehydrate_jobs_submitted: 0,
    device_recovery_rehydrate_jobs_dropped: 0,
  };
  return stats;
}
