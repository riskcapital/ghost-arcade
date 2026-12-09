// Test helper: the main process's source as one text. IPC handlers moved out
// of electron/main.js into electron/ipc/<domain>.cjs (each registered from
// main.js), so a test that looks for a handler reads them all.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const electronDir = join(__dirname, '..', '..', '..', 'electron');

/** electron/main.js followed by every registrar in electron/ipc/. */
export function mainProcessSource(): string {
  const registrars = readdirSync(join(electronDir, 'ipc'))
    .filter((name) => name.endsWith('.cjs'))
    .sort()
    .map((name) => readFileSync(join(electronDir, 'ipc', name), 'utf8'));
  // LF on every checkout (Windows has CRLF), so tests can search it as text.
  return [readFileSync(join(electronDir, 'main.js'), 'utf8'), ...registrars].join('\n').replace(/\r\n/g, '\n');
}
