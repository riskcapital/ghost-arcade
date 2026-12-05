import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { startQuitWatchdog } = require('../../../electron/quit-watchdog.cjs');
const watchdogPath = require.resolve('../../../electron/quit-watchdog.cjs');

/** Run a node process that starts the watchdog and then never ends on its own. */
function runStuckQuit(ms: number, extraPid?: number): Promise<{ signal: NodeJS.Signals | null; elapsed: number }> {
  const script = `
    const { startQuitWatchdog } = require(${JSON.stringify(watchdogPath)});
    startQuitWatchdog({ ms: ${ms}, pids: [${extraPid ?? ''}], platform: 'linux' });
    setInterval(() => {}, 1000);
  `;
  const started = Date.now();
  const child = spawn(process.execPath, ['-e', script], { stdio: 'ignore' });
  return new Promise(resolve => child.on('exit', (_code, signal) => resolve({ signal, elapsed: Date.now() - started })));
}

describe('quit watchdog', () => {
  it('is skipped off Linux', () => {
    expect(startQuitWatchdog({ platform: 'darwin' })).toBe('skipped');
    expect(startQuitWatchdog({ platform: 'win32' })).toBe('skipped');
  });

  it('kills a quit that never ends, and the children it was given', async () => {
    const child = spawn('sleep', ['60'], { stdio: 'ignore' });
    const childEnded = new Promise<NodeJS.Signals | null>(resolve => child.on('exit', (_code, signal) => resolve(signal)));
    const result = await runStuckQuit(300, child.pid);
    expect(result.signal).toBe('SIGKILL');
    expect(result.elapsed).toBeLessThan(10000);
    expect(await childEnded).toBe('SIGKILL');
  }, 20000);

  it('does not hold up a process that ends normally', async () => {
    const started = Date.now();
    const child = spawn(process.execPath, ['-e', `require(${JSON.stringify(watchdogPath)}).startQuitWatchdog({ ms: 30000, platform: 'linux' });`], { stdio: 'ignore' });
    const code = await new Promise<number | null>(resolve => child.on('exit', resolve));
    expect(code).toBe(0);
    expect(Date.now() - started).toBeLessThan(10000);
  }, 20000);
});
