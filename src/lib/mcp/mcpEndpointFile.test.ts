import { afterAll, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { writeEndpointFile, removeEndpointFile, endpointPath } = require(join(process.cwd(), 'electron', 'mcp-endpoint-file.cjs'));

const dir = mkdtempSync(join(tmpdir(), 'ga-mcp-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('MCP endpoint file', () => {
  it('is written with the URL and token, private to the user, and removed on stop', () => {
    const file = writeEndpointFile(dir, { port: 7420, token: 'abc' });
    expect(file).toBe(endpointPath(dir));
    const body = JSON.parse(readFileSync(file, 'utf8'));
    expect(body).toMatchObject({ url: 'http://127.0.0.1:7420/', token: 'abc' });
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o077).toBe(0);
    removeEndpointFile(dir);
    expect(existsSync(file)).toBe(false);
    removeEndpointFile(dir); // twice is fine
  });
});
