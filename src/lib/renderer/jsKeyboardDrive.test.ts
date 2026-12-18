import { describe, expect, it } from 'vitest';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { KeyboardDrive, gamepadKeys, pageWantsKeyboard, drivingSourceId } from './jsKeyboardDrive';
import { get } from 'svelte/store';
import { jsAnimationFromHtml } from './jsAnimationPage';
import { nativeShaderSourceFromJavascript } from './nativeJsShaderSource';
// @ts-ignore plain JS module shared with the Electron main process
import { HOST_BRIDGE_SCRIPT } from '../../../electron/js-source-page.js';

type Listener = (e: Event) => void;
function fakeWindow() {
  const listeners = new Map<string, Listener[]>();
  return {
    addEventListener: (type: string, fn: Listener) => { listeners.set(type, [...(listeners.get(type) ?? []), fn]); },
    removeEventListener: (type: string, fn: Listener) => { listeners.set(type, (listeners.get(type) ?? []).filter((f) => f !== fn)); },
    count: () => [...listeners.values()].reduce((n, l) => n + l.length, 0),
    fire(type: string, init: Partial<Omit<KeyboardEvent, 'target'>> & { target?: unknown } = {}) {
      const state = { prevented: false, stopped: false };
      const e = { type, key: '', code: '', shiftKey: false, repeat: false, metaKey: false, ctrlKey: false, altKey: false, target: null, ...init,
        preventDefault: () => { state.prevented = true; }, stopImmediatePropagation: () => { state.stopped = true; } } as unknown as Event;
      for (const fn of listeners.get(type) ?? []) fn(e);
      return state;
    },
  };
}

describe('pageWantsKeyboard', () => {
  it('reads the meta tag', () => {
    expect(pageWantsKeyboard('<meta name="ghost-arcade-input" content="keyboard">')).toBe(true);
    expect(pageWantsKeyboard("<meta content='x' name='other'>")).toBe(false);
    expect(pageWantsKeyboard(null)).toBe(false);
  });
});

describe('KeyboardDrive', () => {
  it('takes the keys ahead of the app while driving and hands them back on Escape', () => {
    const sent: Array<[string, unknown[]]> = [];
    const win = fakeWindow();
    const drive = new KeyboardDrive((id, events) => sent.push([id, events]), win, () => []);
    drive.start('layer-src');
    expect(get(drivingSourceId)).toBe('layer-src');
    const down = win.fire('keydown', { key: 'w', code: 'KeyW' });
    expect(down).toEqual({ prevented: true, stopped: true });
    win.fire('keyup', { key: 'w', code: 'KeyW' });
    expect(sent.map(([id, e]) => [id, (e[0] as { type: string }).type])).toEqual([['layer-src', 'keydown'], ['layer-src', 'keyup']]);
    // Text fields still type; Cmd shortcuts still reach the app.
    expect(win.fire('keydown', { key: 'a', code: 'KeyA', target: { tagName: 'INPUT', type: 'text' } })).toEqual({ prevented: false, stopped: false });
    expect(win.fire('keydown', { key: 's', code: 'KeyS', metaKey: true })).toEqual({ prevented: false, stopped: false });
    // A held key is lifted when driving stops.
    win.fire('keydown', { key: 'ArrowUp', code: 'ArrowUp' });
    sent.length = 0;
    win.fire('keydown', { key: 'Escape', code: 'Escape' });
    expect(sent).toEqual([['layer-src', [{ type: 'keyup', key: 'ArrowUp', code: 'ArrowUp', shiftKey: false, repeat: false }]]]);
    expect(drive.driving).toBe(null);
    expect(get(drivingSourceId)).toBe(null);
    expect(win.count()).toBe(0);
  });

  it('toggles and switches between sources', () => {
    const win = fakeWindow();
    const drive = new KeyboardDrive(() => {}, win, () => []);
    drive.toggle('a');
    drive.toggle('b');
    expect(drive.driving).toBe('b');
    expect(win.count()).toBe(3);
    drive.toggle('b');
    expect(drive.driving).toBe(null);
  });
});

describe('gamepadKeys', () => {
  it('maps the stick, d-pad and buttons to keys', () => {
    const buttons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
    buttons[0] = { pressed: true, value: 1 };
    const keys = gamepadKeys({ axes: [-0.9, 0.1], buttons });
    const on = keys.filter(([, , p]) => p).map(([k]) => k);
    expect(on).toEqual(['ArrowLeft', ' ']);
  });
});

describe('host bridge keys', () => {
  it('dispatches forwarded keys as keyboard events on the focused element', () => {
    let onKeys: ((events: unknown[]) => void) | null = null;
    const got: string[] = [];
    class KeyboardEvent { type: string; key: string; constructor(type: string, init: { key: string }) { this.type = type; this.key = init.key; } }
    const body = { dispatchEvent: (e: KeyboardEvent) => { got.push(`${e.type}:${e.key}`); return true; } };
    const window: Record<string, unknown> = { ghostHost: { onParams: () => {}, onAudio: () => {}, onKeys: (cb: (e: unknown[]) => void) => { onKeys = cb; } } };
    vm.runInContext(HOST_BRIDGE_SCRIPT, vm.createContext({ window, document: { activeElement: null, body }, KeyboardEvent }));
    onKeys!([{ type: 'keydown', key: 'w', code: 'KeyW' }, { type: 'keyup', key: 'w', code: 'KeyW' }]);
    expect(got).toEqual(['keydown:w', 'keyup:w']);
  });
});

describe('Signal Rover built-in scene', () => {
  const root = resolve(__dirname, '../../..');
  const html = readFileSync(resolve(root, 'public/threejs/signal-rover/index.html'), 'utf8');

  it('is a three.js page with its controls, run in a host (not as one shader), and asks for the keyboard', () => {
    const page = jsAnimationFromHtml(html);
    expect(page.animationType).toBe('threejs');
    expect(page.params?.map((p) => p.name)).toEqual(['autopilot', 'speed', 'react', 'warp', 'beam', 'beamColor', 'timeOfDay', 'runDay', 'daySpeed', 'camOrbit', 'camDistance', 'camAngle', 'quality']);
    expect(page.paramValues?.quality).toBe('Auto');
    expect(nativeShaderSourceFromJavascript(page)).toBe(null);
    expect(pageWantsKeyboard(html)).toBe(true);
    // No site leftovers.
    expect(html).not.toMatch(/googletagmanager|gtag\(|riskcapital/i);
  });

  it('matches its modules (scripts/signal-rover)', () => {
    expect(() => execFileSync(process.execPath, [resolve(root, 'scripts/build-signal-rover.mjs'), '--check'], { stdio: 'pipe' })).not.toThrow();
  });
});
