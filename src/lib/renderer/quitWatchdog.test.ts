import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { startQuitWatchdog, WATCHDOG_SCRIPT } = require('../../../electron/quit-watchdog.cjs');

describe('quit watchdog', () => {
  it('is skipped off Linux', () => {
    expect(startQuitWatchdog({ platform: 'darwin' })).toBe('skipped');
    expect(startQuitWatchdog({ platform: 'win32' })).toBe('skipped');
  });

  it('starts a detached sh with each live pid and its executable', () => {
    const calls: any[] = [];
    const fs = { readlinkSync: (path: string) => { if (path === '/proc/42/exe') return '/opt/ga/core'; if (path === '/proc/7/exe') return '/opt/ga/app'; throw new Error('gone'); } };
    const spawnFake = (cmd: string, args: string[], options: any) => { calls.push({ cmd, args, options }); return { on() {}, unref() {} }; };
    expect(startQuitWatchdog({ ms: 5000, pids: [42, 99, 7, 0], platform: 'linux', fs, spawn: spawnFake })).toBe('started');
    expect(calls).toHaveLength(1);
    expect(calls[0].cmd).toBe('/bin/sh');
    expect(calls[0].args.slice(2)).toEqual(['ga-quit-watchdog', '5', '42', '/opt/ga/core', '7', '/opt/ga/app']);
    expect(calls[0].options.detached).toBe(true);
  });

  it('is skipped when no pid is still running', () => {
    const fs = { readlinkSync: () => { throw new Error('gone'); } };
    expect(startQuitWatchdog({ pids: [5], platform: 'linux', fs, spawn: () => { throw new Error('not called'); } })).toBe('skipped');
  });

  // The script itself, against real processes (sh and /proc: Linux only).
  (process.platform === 'linux' ? it : it.skip)('kills a stuck process that still runs the same executable', async () => {
    const stuck = spawn('sleep', ['60'], { stdio: 'ignore' });
    const ended = new Promise<NodeJS.Signals | null>(resolve => stuck.on('exit', (_code, signal) => resolve(signal)));
    expect(startQuitWatchdog({ ms: 1000, pids: [stuck.pid], platform: 'linux' })).toBe('started');
    expect(await ended).toBe('SIGKILL');
  }, 15000);

  (process.platform === 'linux' ? it : it.skip)('leaves a pid alone that now runs something else', async () => {
    const other = spawn('sleep', ['3'], { stdio: 'ignore' });
    const ended = new Promise<NodeJS.Signals | null>(resolve => other.on('exit', (_code, signal) => resolve(signal)));
    const watchdog = spawn('/bin/sh', ['-c', WATCHDOG_SCRIPT, 'ga-quit-watchdog', '1', String(other.pid), '/not/this/exe'], { stdio: 'ignore' });
    await new Promise(resolve => watchdog.on('exit', resolve));
    expect(await ended).toBe(null);
  }, 15000);
});
