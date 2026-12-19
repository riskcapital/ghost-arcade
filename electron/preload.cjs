/**
 * Ghost Arcade — Electron Preload Script
 *
 * Exposes a safe IPC bridge to the renderer process.
 * Replaces Tauri's `invoke()` with `window.electronAPI.invoke()`.
 * Also sets `window.__ELECTRON__` flag for runtime detection.
 *
 * NOTE: Must be CommonJS (.js) — Electron preload scripts with
 * contextIsolation: true do NOT support ESM (.mjs) reliably.
 */

const { contextBridge, ipcRenderer, webUtils } = require('electron');

// Allowed IPC commands — restrict renderer to known-safe operations
const ALLOWED_IPC_COMMANDS = new Set([
  // Apparition bundles (electron/ipc/apparition.cjs)
  'apparition_list', 'apparition_read', 'apparition_save', 'apparition_delete', 'apparition_open_folder',
  'apparition_read_archive', 'apparition_pick_import', 'apparition_export',
  // Window chrome
  'window_buttons_visible',
  // Spout
  'spout_is_available', 'spout_list_senders', 'spout_start_sender', 'spout_stop_sender',
  'spout_send_frame', 'spout_send_image', 'spout_get_status',
  'spout_start_receiver', 'spout_stop_receiver', 'spout_receive_frame', 'spout_receive_texture_info',
  'spout_start_osr', 'spout_stop_osr', 'spout_send_shared_texture',
  // Multi-slice zero-copy senders (atlas OSR + native fan-out).
  // slice-atlas window publishes its packed layout here; main (re)builds
  // per-name senders + resizes the atlas OSR window. See
  // docs/multi-slice-zerocopy-plan.md.
  'texshare_atlas_layout', 'texshare_start_atlas', 'texshare_stop_atlas',
  // OSR window → main lifecycle callbacks. Fired from the hidden
  // SpoutOutputApp renderer when it's done initializing / has resized,
  // so the main process can flip osrActive=true and start forwarding
  // shared-texture paint events. Were missing from this allowlist
  // until recently, which made every "ready" signal fail silently —
  // osrActive stayed false, the CPU send pump ran instead, and the
  // operator had no visible signal that zero-copy was off.
  'spout_osr_ready', 'spout_osr_resize',
  // AI provider keys, kept by main in safeStorage (electron/ai-keys.cjs)
  'ai_keys_get', 'ai_keys_set',
  // Three.js / p5.js pages for the editor's sandboxed iframes
  'sketch_page_put', 'sketch_page_drop',
  // Display/window
  'get_displays', 'get_output_display_info', 'set_interface_scale',
  // Stage Presenter: number the displays, and the speaker monitor
  'identify_displays', 'js_source_message', 'deck_print_pdf', 'speaker_view_open', 'speaker_view_close', 'speaker_view_state', 'speaker_view_command',
  'create_output_window', 'configure_next_output_window',
  'close_output_window', 'move_output_window',
  'resize_output_window', 'show_main_window',
  // Stage 3D pop-out window + state relay
  'open_stage3d_window', 'stage3d_window_closing', 'stage3d_capture_state',
  'stage3d_publish_state', 'stage3d_get_state', 'stage3d_is_open',
  'stage3d_set_fullscreen', 'stage3d_get_fullscreen',
  // Projection Simulator pop-out window
  'open_projection_sim_window', 'projection_sim_window_closing', 'projection_sim_is_open',
  'projection_sim_set_fullscreen', 'projection_sim_get_fullscreen',
  // Core output straight into the sim windows (see simSharedTexture below)
  'sim_shared_texture_attach',
  // SRC tab Capture chooser — enumerates screens + app windows
  // with thumbnails so the renderer can show a Zoom/Slack-style picker.
  'screen_sources_list',
  'camera_access_ensure',
  'native_live_capture_available', 'native_live_capture_list_cameras',
  'native_live_capture_start_camera', 'native_live_capture_start_screen',
  'native_live_capture_stop', 'native_live_capture_texture_info',
  // License
  'license_get_status', 'license_activate', 'license_deactivate', 'license_validate_online',
  // Add-on licences (electron/addons/entitlement.cjs)
  'addons_status', 'addons_activate', 'addons_free_seat', 'addons_refresh', 'addons_deactivate', 'addons_extend',
  // Signed app-code updates (electron/updates/code-update.cjs)
  'code_update_status', 'code_update_check', 'code_update_install', 'code_update_cancel',
  'code_update_revert', 'code_update_ready', 'code_update_restart',
  // HTTP proxy
  'http_fetch', 'http_fetch_binary', 'http_put_binary',
  // Shader thumbnail
  'save_shader_thumbnail',
  // Cloud shader source persistence (saves synced .fs files to userData)
  'save_shader_source', 'list_shader_sources', 'delete_shader_source',
  // File system
  'pick_directory', 'save_file_binary', 'save_file_bytes', 'save_file_text', 'save_project_dialog',
  'jpeg_sequence_start', 'jpeg_sequence_write_frame', 'jpeg_sequence_write_frame_file', 'jpeg_sequence_finish', 'jpeg_sequence_cancel',
  // Native frame encoders — offline render + native live REC
  'mp4_frame_encoder_live_control', 'mp4_frame_encoder_capture_live', 'mp4_frame_encoder_render_frame', 'mp4_frame_encoder_start', 'mp4_frame_encoder_write_frame', 'mp4_frame_encoder_write_frame_file', 'mp4_frame_encoder_finish', 'mp4_frame_encoder_cancel',
  'jpeg_frame_encoder_start', 'jpeg_frame_encoder_encode_file', 'jpeg_frame_encoder_finish', 'jpeg_frame_encoder_cancel',
  'save_generated_asset',
  // WAVs written as they record (electron/wav-stream-store.cjs)
  'wav_stream_begin', 'wav_stream_write', 'wav_stream_finish', 'wav_stream_abort',
  // Scans sent from a paired phone (electron/phone-scan-store.cjs)
  'phone_scan_begin', 'phone_scan_write', 'phone_scan_finish', 'phone_scan_abort', 'phone_scan_list',
  // My loops, saved from the live looper (electron/user-loops-store.cjs)
  'user_loops_list', 'user_loops_save', 'user_loops_read', 'user_loops_rename', 'user_loops_delete',
  'video_loop_create', 'video_append_segment',
  // Native FFmpeg converter
  'video_converter_pick_webm', 'video_converter_pick_sequence_folder', 'video_converter_pick_output',
  'video_converter_start', 'video_converter_cancel', 'video_converter_reveal_path',
  'video_convert_for_playback', 'video_decode_test_clips',
  // Fast sibling-asset materialization. Copies a known-on-disk file to a
  // destination path without round-tripping its bytes through base64+IPC.
  // Saves seconds per gigabyte over save_file_binary for large videos/.glb.
  'copy_file_to_project',
  'project_media_scan', 'project_media_relink', 'project_media_collect',
  'media_files_status', 'media_find_in_folder', 'media_find_beside',
  'media_icloud_download',
  'save_project_file', 'prepare_project_media', 'take_pending_project_open',
  'export_project_package', 'cancel_project_package', 'open_project_package',
  'ipad_export_start', 'ipad_export_cancel', 'ipad_export_prerender_adopt', 'ipad_export_prerender_discard',
  'ipad_export_temp_write', 'ipad_export_soundtrack', 'ipad_export_temp_discard', 'ipad_export_reveal',
  'inspect_video_import',
  'open_project_dialog',
  'set_window_buttons_visible',
  'download_demo_zip', 'read_project_file',
  'open_external_url',
  // Texture sharing info (Spout/Syphon)
  'texture_share_info',
  // Output window controls
  'output_toggle_fullscreen',
  'output_fullscreen_external',
  'output_set_cursor',
  // Per-slice multi-output windows (Phase 2 multi-output system)
  'output_open_slice_window',
  'output_close_slice_window',
  'output_list_slice_windows',
  // Open several Screens at once (the Screens panel's Open all).
  'output_open_screens',
  'slice_native_presentation_state',
  // Ping
  'ping',
  // Restart the app — used when renderer / GPU settings need a fresh
  // process to take effect.
  'app_relaunch',
  // Answering a quit request: received, go ahead, or the user cancelled.
  'app_quit_ack',
  'app_quit_proceed',
  'app_quit_cancel',
  // Error reporting
  'report_error',
  // Debug log forwarding to main-process log file
  'debug_log', 'open_log_folder', 'save_automap_diagnostics',
  // Director AI agent streaming
  'http_fetch_stream',
  // License machine ID
  'license_get_machine_id',
  // Native renderer process bridge
  'native_renderer_audio_devices', 'native_renderer_audio_status', 'native_renderer_audio_output', 'native_renderer_audio_scope',
  'native_renderer_audio_tap_start', 'native_renderer_audio_tap_stop',
  'native_renderer_start', 'native_renderer_stop', 'native_renderer_submit_batch',
  'native_renderer_submit_commands', 'native_renderer_run_compute_graph', 'native_renderer_take_graph_readbacks',
  'native_renderer_schedule_launch', 'native_renderer_cancel_launch', 'native_renderer_launch_status',
  'native_renderer_upload_source_gpu_shared_texture',
  // Depth cameras (Kinect v1): state, near/far, background learning.
  'native_renderer_depth_state', 'native_renderer_depth_set',
  'native_renderer_depth_learn_background', 'native_renderer_depth_clear_background', 'native_renderer_depth_track',
  // LiDAR phone frames pushed to a pushed depth device (Kinect stand-in).
  'native_renderer_depth_push_frame',
  // Offscreen hosts for three.js / p5.js sources (js-source-host.js)
  'js_source_open', 'js_source_close', 'js_source_paint', 'js_source_params', 'js_source_audio', 'js_source_status',
  'js_source_thumbnail', 'js_source_trial', 'js_source_render_clock', 'js_source_step',
  'js_source_midi', 'js_source_resume', 'js_source_keys',
  'native_renderer_prefetch_media', 'native_renderer_clear_prefetch_cache', 'native_renderer_release_library_prerolls',
  'native_renderer_probe_video',
  'native_renderer_clear_decode_preview_cache', 'native_renderer_clear_runtime_caches',
  'native_renderer_set_vram_budget', 'native_renderer_set_target_fps',
  'native_renderer_set_render_clock',
  'native_renderer_set_command_drain_policy', 'native_renderer_set_auto_present_policy',
  'native_renderer_set_decode_cpu_backup_policy',
  'native_renderer_set_decode_synthetic_fallback_policy',
  'native_renderer_set_texture_pool_cap', 'native_renderer_set_shader_precompile_policy',
  'native_renderer_set_native_quality_policy',
  'native_renderer_set_media_prefetch_policy', 'native_renderer_set_media_drop_policy',
  'native_renderer_set_decode_preview_policy', 'native_renderer_set_decode_target_policy',
  'native_renderer_set_decode_upload_policy', 'native_renderer_set_decode_handoff_policy',
  'native_renderer_set_decode_estimate_cache_policy', 'native_renderer_set_present_policy',
  'native_renderer_set_metadata_cache_caps', 'native_renderer_attach_output_window',
  'native_renderer_detach_output_window', 'native_renderer_get_status',
  'native_renderer_get_layers_snapshot',
  'native_renderer_capture_layer_source_frame',
  'native_renderer_get_layer_source_readiness',
  'native_renderer_get_source_frame_readiness',
  'native_renderer_release_source_frame',
  'native_renderer_get_stats', 'native_renderer_memory_stats', 'native_renderer_get_snapshot',
	  'native_renderer_get_frame_snapshot',
	  'native_renderer_export_frame_snapshot',
	  'native_renderer_get_output_shared_texture',
	  'native_renderer_get_output_shared_texture_snapshot',
	  'native_renderer_set_stage3d_scene',
  'native_renderer_get_stage3d_scene_summary',
  'native_renderer_apparition_validate',
  'native_renderer_set_projection_sim_scene',
  'native_renderer_get_projection_sim_scene_summary',
  'native_renderer_set_projection_sim_meshes',
  'native_renderer_update_data_texture',
  'native_renderer_set_projection_sim_view',
  'native_renderer_set_projection_sim_overlay',
  'native_renderer_projection_sim_view_snapshot',
  'native_renderer_apparition_sim_frame',
  'native_renderer_apparition_sim_close',
  'native_renderer_get_capabilities',
  'native_renderer_get_readiness_report', 'native_renderer_export_snapshot_json',
  'native_renderer_reset_stats', 'native_renderer_set_decode_policy',
  'native_renderer_set_prefetch_policy', 'native_renderer_get_decode_capabilities',
  'native_renderer_set_output_window',
  'native_preview_attach', 'native_preview_update', 'native_preview_set_overlay', 'native_preview_detach',
  'native_preview_get_status',
  // The editor's Inside view of the dome replaces the program in the editor preview
  'native_preview_dome_view',
  // Deck A/B confidence monitors — named presenter views beside Program
  'deck_monitor_attach', 'deck_monitor_detach',
  // Preview monitor — program and decks on a display of the operator's own
  'preview_monitor_get_state', 'preview_monitor_open', 'preview_monitor_close',
  'preview_monitor_set_layout', 'preview_monitor_tiles', 'preview_monitor_status',
  // Native output live recording — main-process IOSurface capture
  'native_output_recording_start', 'native_recording_mux_audio', 'native_output_recording_stop',
  'native_recording_codecs', 'native_renderer_set_record_target', 'native_renderer_get_record_target_state',
  // Show timeline audio: convert a song Chromium cannot play, add the
  // soundtrack to a rendered video
  'show_audio_prepare', 'show_audio_mux', 'show_audio_discard',
  'show_audio_soundtrack_open', 'show_audio_soundtrack_append', 'show_audio_soundtrack_close',
  'native_renderer_get_slice_output_state',
  'native_viewport_set_layer_interaction',
  // WLED — UDP DRGB packets to LED controllers on the LAN
  'wled_send_frame', 'wled_close_socket', 'wled_core_configure', 'wled_core_stop', 'wled_get_stats',
  // Art-Net / sACN pixel mapping — DMX universes over UDP
  'pixelmap_send_frame', 'pixelmap_stop', 'pixelmap_get_stats', 'pixelmap_core_configure',
  // PJLink projector control — power, shutter, input and status over TCP 4352
  'pjlink_command', 'pjlink_set_password', 'pjlink_has_password',
  // Start at boot / show mode (launch at login, startup project, prompts)
  'show_startup_get', 'show_startup_set',
  // Install mode: status, heartbeat, health log, leaving it, the show anchor
  'install_status', 'install_heartbeat', 'install_log', 'install_leave', 'install_anchor', 'install_reveal_log',
  'wled_link_status',
  // Linux GPU check when the render core runs in software
  'linux_gpu_setup',
  // Ableton Link — LAN tempo/beat sync (session lives in main; the
  // renderer polls state and bridges tempo into the master BPM).
  'link_enable', 'link_disable', 'link_set_tempo', 'link_get_state',
  // Native MIDI backend (electron/native-midi.cjs), opt-in instead of Web MIDI.
  'native_midi_status', 'native_midi_start', 'native_midi_ports', 'native_midi_send',
  // Start/stop sync: Ghost Arcade's Play and Stop start and stop the session.
  'link_set_playing', 'link_set_playing_at_beat', 'link_request_beat_at_start',
  // Link Audio: audio channels shared in the Link session (Live 12.1+).
  'link_audio_enable', 'link_audio_channels', 'link_audio_subscribe', 'link_audio_unsubscribe',
  'link_audio_read', 'link_audio_publish', 'link_audio_unpublish', 'link_audio_write',
  // A first free loop sets the session's tempo and bar line (nothing playing).
  'link_take_tempo_at',
  // Window controls for the frameless editor. The transparent BrowserWindow
  // that the native preview underlay requires has no OS title bar on
  // Windows/Linux, so the toolbar drives min/maximize/close over IPC.
  'win_minimize', 'win_maximize_toggle', 'win_is_maximized', 'win_close',
  'win_drag_start', 'win_drag_end',
  // Public sketches from the p5.js Web Editor (p5-editor-import.cjs)
  'p5_editor_list_sketches', 'p5_editor_get_sketch',
  // Live data feeds (electron/ipc/datahub.cjs)
  'datahub_list_connectors', 'datahub_get_state', 'datahub_set_feeds', 'datahub_test_feed',
  'datahub_history', 'datahub_pick_file', 'datahub_set_secret', 'datahub_list_secrets',
]);

// Expose a bridge that mirrors Tauri's invoke() API
contextBridge.exposeInMainWorld('electronAPI', {
  /**
   * Restricted invoke — only allows whitelisted IPC commands.
   * Frontend code can call: await window.electronAPI.invoke('spout_list_senders')
   */
  invoke: (command, args) => {
    if (!ALLOWED_IPC_COMMANDS.has(command)) {
      return Promise.reject(new Error(`IPC command not allowed: ${command}`));
    }
    return ipcRenderer.invoke(command, args);
  },

  /**
   * Listen for IPC events from main process (used by Director SSE streaming).
   * Returns a cleanup function that removes the listener.
   */
  on: (channel, callback) => {
    const allowed = ['app-before-quit', 'app-quit-requested', 'director-stream-chunk', 'director-stream-end', 'demo-download-progress', 'spout-osr-status', 'texshare-atlas-status', 'stage3d-fullscreen-changed', 'stage3d-visibility-changed', 'projection-sim-fullscreen-changed', 'sim-window-moved', 'video-converter-progress', 'video-loop-progress', 'open-project-file', 'project-package-progress', 'ipad-export-progress', 'win-maximized-changed', 'preview-monitor-state', 'preview-monitor-status', 'install-mode-paused', 'install-mode-quit-refused', 'code-update-progress', 'link-event', 'native-midi-messages', 'native-midi-ports', 'slice-windows-changed', 'displays-changed', 'open-settings', 'stage3d-relay-changed', 'js-plugin-paused', 'speaker-view-state', 'speaker-view-command', 'speaker-view-closed', 'datahub-frame', 'datahub-layout', 'datahub-status', 'datahub-event', 'apparition-changed'];
    if (!allowed.includes(channel)) return () => {};
    const handler = (_event, ...args) => callback(...args);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.removeListener(channel, handler);
  },

  /**
   * Platform detection
   */
  platform: process.platform,

  /**
   * Resolve the absolute filesystem path for a File object obtained from
   * a drag-and-drop or <input type="file"> in the renderer.
   *
   * Replaces Electron's removed `File.path` property (gone since
   * Electron 32). The renderer now calls
   *   const path = window.electronAPI.getPathForFile(file);
   * instead of the old `(file as any).path`.
   *
   * Returns '' (empty string) if the input is not a File or the path
   * can't be resolved (e.g. files received from a remote drop or browser
   * sandbox). Callers must treat empty as "no real path available" and
   * fall back to the file picker / save-as flow.
   */
  getPathForFile: (file) => {
    try {
      if (!file || typeof file !== 'object') return '';
      // webUtils.getPathForFile is the official Electron 32+ replacement
      // for File.path. It accepts a Web File object and returns the
      // absolute path on disk. Throws if not a real File from the OS.
      const filePath = webUtils.getPathForFile(file) || '';
      // Tell the main process the user handed this file over, so it can be
      // read back through ghost-asset:// and a picked project can be saved.
      if (filePath) {
        try { ipcRenderer.sendSync('path_grant_picked_file', filePath); } catch { /* the path is still valid */ }
      }
      return filePath;
    } catch {
      return '';
    }
  },
});

// NDI (NewTek Network Device Interface) sender bridge — cross-platform
// network video streaming. The native addon is only built when the
// NDI Advanced SDK is present at compile time, so `available()`
// reflects "is the addon loadable AND the NDI runtime initialized?".
// On machines without NDI, every send returns { ok: false } and the
// app continues with Spout / Syphon as the only output transports.
contextBridge.exposeInMainWorld('ghostNDI', {
  available: () => ipcRenderer.invoke('ndi_available'),
  // Sender API
  createSender: (name) => ipcRenderer.invoke('ndi_create_sender', { name }),
  destroySender: (name) => ipcRenderer.invoke('ndi_destroy_sender', { name }),
  // Buffer data is structured-cloned over IPC; renderer passes a
  // Uint8Array, main receives a Node Buffer view of the same bytes.
  sendImage: (name, data, width, height) =>
    ipcRenderer.invoke('ndi_send_image', { name, data, width, height }),
  // Receiver API — discovery + per-source frame pull. Returns:
  //   findSources() → [{ name, url }, ...]
  //   createReceiver(name) → { ok, error? }
  //   destroyReceiver(name) → { ok }
  //   receiveFrame(name) → { width, height, frame, data } | null
  findSources: () => ipcRenderer.invoke('ndi_find_sources'),
  createReceiver: (sourceName) => ipcRenderer.invoke('ndi_create_receiver', { sourceName }),
  destroyReceiver: (sourceName) => ipcRenderer.invoke('ndi_destroy_receiver', { sourceName }),
  receiveFrame: (sourceName) => ipcRenderer.invoke('ndi_receive_frame', { sourceName }),
  receiveTextureInfo: (sourceName) => ipcRenderer.invoke('ndi_receive_texture_info', { sourceName }),
  // Composite output pump — main process streams the native renderer's
  // full-frame composite over NDI (no per-frame IPC from the renderer).
  //   outputStart({ name, fps? }) → { ok, active, name?, fps?, reason? }
  //   outputStop() → { ok }
  //   outputStatus() → { available, active, name, fps, reason? }
  outputStart: (opts) => ipcRenderer.invoke('ndi_output_start', opts || {}),
  outputStop: () => ipcRenderer.invoke('ndi_output_stop'),
  outputStatus: () => ipcRenderer.invoke('ndi_output_status'),
});

// OSC (Open Sound Control) UDP listener bridge.
//   start({ port }) → boots a dgram socket in main, listens for OSC
//     packets, parses them, sends each parsed message via the
//     'osc-msg' channel.
//   stop() → closes the socket.
//   status() → { listening, port, error }.
//   onMessage(cb) → cb(messages[]) on every received batch.
//   onStatus(cb) → cb({ listening, port, error }) on socket state change.
contextBridge.exposeInMainWorld('ghostOSC', {
  start: ({ port } = {}) => ipcRenderer.invoke('osc_start', { port }),
  stop: () => ipcRenderer.invoke('osc_stop'),
  status: () => ipcRenderer.invoke('osc_status'),
  //   send({ host, port, messages }) → pushes feedback out to a control
  //     surface. Batched: one call per burst of state changes, not per value.
  //   stopSending() → closes the shared send socket.
  send: ({ host, port, messages } = {}) =>
    ipcRenderer.invoke('osc_send', { host, port, messages }),
  stopSending: () => ipcRenderer.invoke('osc_send_stop'),
  onMessage: (cb) => {
    const handler = (_e, msgs) => { try { cb(msgs); } catch (err) { console.warn('[OSC] renderer handler', err); } };
    ipcRenderer.on('osc-msg', handler);
    return () => ipcRenderer.removeListener('osc-msg', handler);
  },
  onStatus: (cb) => {
    const handler = (_e, s) => { try { cb(s); } catch (err) { console.warn('[OSC] renderer status handler', err); } };
    ipcRenderer.on('osc-status', handler);
    return () => ipcRenderer.removeListener('osc-status', handler);
  },
});

// Ableton bridge — the link to Ghost Arcade's Live control surface.
//   start() / stop() / status() → the loopback listener on port 11050.
//   send(message) → a request to the Live script (resync, launch).
//   scriptStatus() / installScript({ chooseFolder }) / revealScript() → the
//     copy of the script in Live's User Library.
//   onMessage(cb) → cb(messages[]) for each batch from Live.
//   onStatus(cb) → cb({ listening, error }) when the listener changes.
contextBridge.exposeInMainWorld('ghostAbleton', {
  start: () => ipcRenderer.invoke('ableton_bridge_start'),
  stop: () => ipcRenderer.invoke('ableton_bridge_stop'),
  status: () => ipcRenderer.invoke('ableton_bridge_status'),
  send: (message) => ipcRenderer.invoke('ableton_bridge_send', { message }),
  scriptStatus: () => ipcRenderer.invoke('ableton_script_status'),
  installScript: ({ chooseFolder = false } = {}) => ipcRenderer.invoke('ableton_script_install', { chooseFolder }),
  revealScript: () => ipcRenderer.invoke('ableton_script_reveal'),
  // LAN mode: { enabled, pairingCode, peer, rejected, lastReject, addresses }.
  lan: () => ipcRenderer.invoke('ableton_bridge_lan'),
  setLan: ({ enabled, newKey = false } = {}) => ipcRenderer.invoke('ableton_bridge_lan_set', { enabled, newKey }),
  exportLanScript: ({ appHost } = {}) => ipcRenderer.invoke('ableton_bridge_lan_export', { appHost }),
  onMessage: (cb) => {
    const handler = (_e, msgs) => { try { cb(msgs); } catch (err) { console.warn('[Ableton] renderer handler', err); } };
    ipcRenderer.on('ableton-bridge-msg', handler);
    return () => ipcRenderer.removeListener('ableton-bridge-msg', handler);
  },
  onStatus: (cb) => {
    const handler = (_e, s) => { try { cb(s); } catch (err) { console.warn('[Ableton] renderer status handler', err); } };
    ipcRenderer.on('ableton-bridge-status', handler);
    return () => ipcRenderer.removeListener('ableton-bridge-status', handler);
  },
});

// Art-Net / sACN DMX input. Off until start() is called.
//   start(config) → { ok, error?, status }  (bindAddress, artnet, sacn,
//     sacnMulticast, universes, mergeMode, timeoutMs, rateHz)
//   update(patch) → merge rule, timeout and rate without reopening sockets.
//   onChanges(cb) → cb({ universes: [{ protocol, universe, changes }] }),
//     where changes is [channelIndex, value, ...] for changed channels only.
contextBridge.exposeInMainWorld('ghostDMX', {
  start: (config) => ipcRenderer.invoke('dmx_input_start', config || {}),
  stop: () => ipcRenderer.invoke('dmx_input_stop'),
  update: (patch) => ipcRenderer.invoke('dmx_input_update', patch || {}),
  status: () => ipcRenderer.invoke('dmx_input_status'),
  resync: () => ipcRenderer.invoke('dmx_input_resync'),
  snapshot: (target) => ipcRenderer.invoke('dmx_input_snapshot', target || {}),
  onChanges: (cb) => {
    const handler = (_e, batch) => { try { cb(batch); } catch (err) { console.warn('[DMX in] renderer handler', err); } };
    ipcRenderer.on('dmx-input-changes', handler);
    return () => ipcRenderer.removeListener('dmx-input-changes', handler);
  },
  onStatus: (cb) => {
    const handler = (_e, status) => { try { cb(status); } catch (err) { console.warn('[DMX in] renderer status handler', err); } };
    ipcRenderer.on('dmx-input-status', handler);
    return () => ipcRenderer.removeListener('dmx-input-status', handler);
  },
});

// LAN remote pairing. info() → { token, wsPort, httpPort }; reset() issues a
// new token, which disconnects and unpairs every phone, and returns the same.
contextBridge.exposeInMainWorld('ghostRemote', {
  info: () => ipcRenderer.invoke('remote_pairing_info'),
  reset: () => ipcRenderer.invoke('remote_pairing_reset'),
});

// MCP bridge. The server lives in main (it owns the socket); tools run here
// (the renderer owns the stores), so main forwards each call and waits for
// the reply this exposes.
contextBridge.exposeInMainWorld('ghostMCP', {
  start: ({ port, presenter, groups } = {}) => ipcRenderer.invoke('mcp_start', {
    port, presenter: presenter === true, groups: Array.isArray(groups) ? groups.map(String) : undefined,
  }),
  setOffer: ({ presenter, groups } = {}) => ipcRenderer.invoke('mcp_set_offer', {
    presenter: presenter === true, groups: Array.isArray(groups) ? groups.map(String) : undefined,
  }),
  stop: () => ipcRenderer.invoke('mcp_stop'),
  status: () => ipcRenderer.invoke('mcp_status'),
  /** Register the tool executor. Returns an unsubscribe. */
  onToolCall: (cb) => {
    const handler = (_e, payload) => {
      try { cb(payload); } catch (err) {
        // A throwing executor must still answer, or the client hangs until
        // the call times out with no explanation.
        ipcRenderer.send('mcp-tool-result', {
          callId: payload?.callId,
          error: err?.message || String(err),
        });
      }
    };
    ipcRenderer.on('mcp-tool-call', handler);
    return () => ipcRenderer.removeListener('mcp-tool-call', handler);
  },
  respond: ({ callId, result, error }) =>
    ipcRenderer.send('mcp-tool-result', { callId, result, error }),
});

// OSR zero-copy status events from main process
contextBridge.exposeInMainWorld('electronOSR', {
  /**
   * Listen for OSR status changes from main process.
   * Called when OSR zero-copy becomes active or falls back to CPU path.
   */
  onOsrStatus: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('spout-osr-status', handler);
    return () => ipcRenderer.removeListener('spout-osr-status', handler);
  },
});

// (Cross-process MessagePort forwarder removed — proven not zero-copy
// in Electron 42 / Chromium 130. Cross-process VideoFrame transfer
// silently drops frames; only same-renderer-process MessageChannel
// preserves the GpuMemoryBufferHandle. The output window now opens
// via window.open() from the editor, putting both windows in the
// same renderer process where transferable VideoFrames work as
// designed. Main process configures the resulting BrowserWindow via
// setWindowOpenHandler. See outputSharedTexturePresenter.ts and
// OutputSharedTextureDisplayApp.svelte for the renderer-side glue.)

// Show mode for THIS launch, read synchronously so the renderer can skip
// its first-run prompts before it draws anything. Main-window only: output
// and helper windows have no prompts to suppress.
try {
  const isHelperWindow = typeof window !== 'undefined' && /[?&]mode=/.test(window.location.search);
  const startup = isHelperWindow ? null : ipcRenderer.sendSync('show_startup_session');
  contextBridge.exposeInMainWorld('ghostShowStartup', { session: startup || null });
} catch {
  contextBridge.exposeInMainWorld('ghostShowStartup', { session: null });
}

// Add-on licences as this launch found them, read synchronously so a
// project's add-on layers are drawn (or not) from the first frame.
try {
  const isHelperWindow = typeof window !== 'undefined' && /[?&]mode=/.test(window.location.search);
  const addons = ipcRenderer.sendSync('addons_launch_status', { editor: !isHelperWindow });
  contextBridge.exposeInMainWorld('ghostAddons', { launch: addons || null });
} catch {
  contextBridge.exposeInMainWorld('ghostAddons', { launch: null });
}

// Stage Sim / Map Sim: the core's output texture, handed over by main
// (sim_shared_texture_attach). The imported texture stays here in the
// preload; the page gets one VideoFrame per draw from frame() and closes it.
// The editor (no mode) gets it too, for the mapping loupe.
const isSimWindow = typeof window !== 'undefined' && (/[?&]mode=(stage-3d|projection-sim)\b/.test(window.location.search) || !/[?&]mode=/.test(window.location.search));
if (isSimWindow) {
  // By kind: the program output ('output'), and in the editor the
  // Interactive Studio's own layer ('layer', the core's layer view).
  const simTextures = new Map();
  let simTextureError = '';
  let sharedTexture = null;
  try { ({ sharedTexture } = require('electron')); } catch (err) { simTextureError = String(err?.message || err); }
  const available = typeof sharedTexture?.setSharedTextureReceiver === 'function';
  const release = (kind) => {
    try { simTextures.get(kind)?.imported.release(); } catch { /* already gone */ }
    simTextures.delete(kind);
  };
  if (available) {
    sharedTexture.setSharedTextureReceiver(async (data, info) => {
      const kind = info?.kind === 'layer' ? 'layer' : 'output';
      const previous = simTextures.get(kind);
      simTextures.set(kind, { imported: data.importedSharedTexture, info: info || null });
      try { previous?.imported.release(); } catch { /* already gone */ }
    });
  } else if (!simTextureError) {
    simTextureError = 'sharedTexture is not available in this preload';
  }
  // Let go of the textures before the page goes (reload, close), so the GPU
  // process is not left holding a reference for a renderer that is gone.
  window.addEventListener('pagehide', () => {
    for (const kind of [...simTextures.keys()]) release(kind);
  });
  const kindOf = (kind) => (kind === 'layer' ? 'layer' : 'output');
  contextBridge.exposeInMainWorld('simSharedTexture', {
    available,
    error: () => simTextureError,
    /** `layer`: a layer id to watch through the core's layer view, or null to stop it. */
    attach: (force = false, layer) => ipcRenderer.invoke('sim_shared_texture_attach', layer === undefined ? { force: !!force } : { force: !!force, layer: typeof layer === 'string' ? layer : null }),
    info: (kind) => {
      const t = simTextures.get(kindOf(kind));
      return t?.info ? { ...t.info } : null;
    },
    /** A VideoFrame of the texture as it is right now, or null. The caller closes it. */
    frame: (kind) => {
      const t = simTextures.get(kindOf(kind));
      if (!t) return null;
      try { return t.imported.getVideoFrame(); } catch (err) { simTextureError = String(err?.message || err); return null; }
    },
    detach: (kind) => release(kindOf(kind)),
  });
}

// Also set a detection flag (replaces __TAURI_INTERNALS__)
contextBridge.exposeInMainWorld('__ELECTRON__', true);

// Detect OSR mode from URL query param (?mode=spout-output)
const isOsrMode = typeof window !== 'undefined' && window.location.search.includes('mode=spout-output');
if (isOsrMode) {
  contextBridge.exposeInMainWorld('__SPOUT_OSR_MODE__', true);
}

// Detect output window mode (?mode=output)
const isOutputMode = typeof window !== 'undefined' && window.location.search.includes('mode=output');
if (isOutputMode) {
  contextBridge.exposeInMainWorld('__OUTPUT_MODE__', true);
}

console.log('[Preload] Bridge exposed: electronAPI + electronOSR + __ELECTRON__' +
  (isOsrMode ? ' + __SPOUT_OSR_MODE__' : '') +
  (isOutputMode ? ' + __OUTPUT_MODE__' : ''));
