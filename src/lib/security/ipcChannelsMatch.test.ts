// The main process's IPC handlers (electron/main.js and the registrars in
// electron/ipc/) and what the preloads let a page call must stay the same
// list. A handler nobody can reach is dead code; a command the preload allows
// with no handler fails at runtime with "No handler registered".
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
// @ts-expect-error plain JS module
import { nativeRendererCommandNames } from '../../../electron/native-renderer-broker.js';

const electronDir = join(__dirname, '..', '..', '..', 'electron');

function parse(file: string): ts.SourceFile {
  const path = join(electronDir, file);
  return ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
}

function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  node.forEachChild((child) => walk(child, visit));
}

function memberCall(node: ts.Node, object: string, methods: string[]): ts.CallExpression | null {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return null;
  const target = node.expression;
  if (!ts.isIdentifier(target.expression) || target.expression.text !== object) return null;
  return methods.includes(target.name.text) ? node : null;
}

/** Channels a loop like `for (const [channel, method] of [['a', 'x'], ...])` registers. */
function loopChannels(call: ts.CallExpression, file: string): string[] {
  let node: ts.Node | undefined = call.parent;
  while (node && !ts.isForOfStatement(node)) node = node.parent;
  if (!node || !ts.isForOfStatement(node)) throw new Error(`${file}: a handler with a computed channel outside a for…of loop`);
  const list = node.expression;
  if (ts.isCallExpression(list) && list.expression.getText() === 'nativeRendererCommandNames') {
    return nativeRendererCommandNames();
  }
  if (!ts.isArrayLiteralExpression(list)) throw new Error(`${file}: a handler loop over something other than a list`);
  return list.elements.map((element) => {
    const first = ts.isArrayLiteralExpression(element) ? element.elements[0] : element;
    if (!first || !ts.isStringLiteral(first)) throw new Error(`${file}: a handler loop entry without a channel name`);
    return first.text;
  });
}

function handlerChannels(): Map<string, string> {
  const files = [
    'main.js',
    'show-audio.cjs',
    ...readdirSync(join(electronDir, 'ipc')).filter((name) => name.endsWith('.cjs')).map((name) => `ipc/${name}`),
  ];
  const channels = new Map<string, string>();
  for (const file of files) {
    walk(parse(file), (node) => {
      const call = memberCall(node, 'ipcMain', ['handle', 'handleOnce', 'on', 'once']);
      if (!call) return;
      const channel = call.arguments[0];
      const names = channel && ts.isStringLiteral(channel) ? [channel.text] : loopChannels(call, file);
      for (const name of names) {
        expect(channels.has(name), `${name} has a handler in both ${channels.get(name)} and ${file}`).toBe(false);
        channels.set(name, file);
      }
    });
  }
  return channels;
}

function preloadChannels(): Set<string> {
  const channels = new Set<string>();
  for (const file of ['preload.cjs', 'js-source-preload.cjs']) {
    walk(parse(file), (node) => {
      if (ts.isVariableDeclaration(node) && node.name.getText() === 'ALLOWED_IPC_COMMANDS') {
        walk(node, (inner) => { if (ts.isStringLiteral(inner)) channels.add(inner.text); });
        return;
      }
      const call = memberCall(node, 'ipcRenderer', ['invoke', 'send', 'sendSync']);
      if (!call) return;
      const channel = call.arguments[0];
      if (channel && ts.isStringLiteral(channel)) channels.add(channel.text);
    });
  }
  return channels;
}

// Known gaps, kept as they are (the split that added this test changes no
// behaviour). Anything new on either side fails.
// Core commands main.js calls on the broker itself; no page asks for them.
const MAIN_ONLY_CORE_COMMANDS = [
  'native_renderer_attach_slice_window', 'native_renderer_detach_slice_window',
  'native_renderer_get_deck_monitor_state', 'native_renderer_get_dome_view_texture',
  'native_renderer_get_layer_view_texture', 'native_renderer_set_layer_view',
  'native_renderer_live_capture_list_cameras', 'native_renderer_live_capture_start',
  'native_renderer_live_capture_state', 'native_renderer_live_capture_stop',
  'native_renderer_native_recording_state', 'native_renderer_ndi_send_start',
  'native_renderer_ndi_send_stop', 'native_renderer_ndi_slices_start', 'native_renderer_ndi_slices_stop',
  'native_renderer_ndi_state', 'native_renderer_pixelmap_configure', 'native_renderer_pixelmap_state',
  'native_renderer_pixelmap_stop', 'native_renderer_resize_slice_window',
  'native_renderer_set_deck_monitor_width', 'native_renderer_start_native_recording',
  'native_renderer_stop_native_recording', 'native_renderer_texture_share_slices_start',
  'native_renderer_texture_share_slices_stop', 'native_renderer_texture_share_start',
  'native_renderer_texture_share_state', 'native_renderer_texture_share_stop',
  'native_renderer_wled_configure', 'native_renderer_wled_state', 'native_renderer_wled_stop',
];
// Allowed by the preload with no handler left (licences, demo download, the
// old window and OSR commands).
const ALLOWED_WITHOUT_HANDLER = [
  'download_demo_zip', 'license_activate', 'license_deactivate', 'license_get_machine_id',
  'license_get_status', 'license_validate_online', 'move_output_window', 'resize_output_window',
  'spout_send_frame', 'spout_send_shared_texture', 'spout_start_osr', 'spout_stop_osr',
];

describe('IPC channels: handlers and preload allowlist', () => {
  const handlers = handlerChannels();
  const allowed = preloadChannels();

  it('finds the handlers in main.js and the registrars', () => {
    expect(handlers.size).toBeGreaterThan(250);
    expect([...handlers.values()].some((file) => file.startsWith('ipc/'))).toBe(true);
  });

  it('every handler is reachable from a preload', () => {
    const unreachable = [...handlers.keys()].filter((name) => !allowed.has(name)).sort();
    expect(unreachable).toEqual([...MAIN_ONLY_CORE_COMMANDS].sort());
  });

  it('every channel a preload allows has a handler', () => {
    const missing = [...allowed].filter((name) => !handlers.has(name)).sort();
    expect(missing).toEqual([...ALLOWED_WITHOUT_HANDLER].sort());
  });
});
