import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const require = createRequire(import.meta.url);
const { stopCoreOnQuit } = require('../../../electron/core-stop.cjs');

/** A /proc with one process whose state letter `state()` decides. */
function fakeProc(state: () => string | null) {
  return {
    readFileSync(file: string) {
      const s = state();
      if (s === null) throw new Error('ENOENT');
      if (file.endsWith('/status')) return `Name:\tghost-render-co\nState:\t${s} (sleeping)\nTracerPid:\t0\nSigPnd:\t0\nShdPnd:\t0\n`;
      if (file.endsWith('/comm')) return 'ghost-render-co\n';
      if (file.endsWith('/wchan')) return 'ep_poll';
      return `4242 (ghost-render-co) ${s} 1 2 3`;
    },
    readdirSync: () => ['4242'],
  };
}

describe('stopping the render core at quit (Linux)', () => {
  it('does nothing off Linux', () => {
    const kills: unknown[] = [];
    expect(stopCoreOnQuit({ pid: 4242, platform: 'darwin', fs: fakeProc(() => 'S'), kill: (...a: unknown[]) => kills.push(a) })).toBe('skipped');
    expect(kills).toEqual([]);
  });

  it('counts a core that ended (gone, or a zombie not yet reaped) as stopped', () => {
    const kills: unknown[] = [];
    expect(stopCoreOnQuit({ pid: 4242, platform: 'linux', fs: fakeProc(() => 'Z'), kill: (...a: unknown[]) => kills.push(a) })).toBe('exited');
    expect(stopCoreOnQuit({ pid: 4242, platform: 'linux', fs: fakeProc(() => null), kill: (...a: unknown[]) => kills.push(a) })).toBe('exited');
    expect(kills).toEqual([]);
  });

  it('SIGKILLs a core still running after the wait, and says what state it was in', () => {
    const kills: unknown[] = [];
    const lines: string[] = [];
    const result = stopCoreOnQuit({ pid: 4242, platform: 'linux', fs: fakeProc(() => 'S'), waitMs: 60, stepMs: 10,
      kill: (...a: unknown[]) => kills.push(a), log: (line: string) => lines.push(line) });
    expect(result).toBe('killed');
    expect(kills).toEqual([[4242, 'SIGKILL']]);
    expect(lines[0]).toMatch(/still running 60 ms after SIGTERM .*State=S .*TracerPid=0 .*threads ghost-render-co:S:ep_poll.*SIGKILL/);
  });

  it.skipIf(process.platform !== 'linux')('stops a real process that ignores SIGTERM', async () => {
    const child = spawn('sh', ['-c', 'trap "" TERM; sleep 60'], { stdio: 'ignore' });
    const exited = new Promise<{ signal: string | null }>((resolve) => child.once('exit', (_code, signal) => resolve({ signal })));
    await new Promise((resolve) => setTimeout(resolve, 200));
    child.kill('SIGTERM');
    expect(stopCoreOnQuit({ pid: child.pid, platform: 'linux', fs, waitMs: 300, log: () => {} })).toBe('killed');
    expect((await exited).signal).toBe('SIGKILL');
  });
});
