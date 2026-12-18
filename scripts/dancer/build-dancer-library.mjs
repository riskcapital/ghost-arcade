// Bundles buildLibrary.ts with esbuild and runs it (see that file for usage).
import { build } from 'esbuild';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(mkdtempSync(join(tmpdir(), 'dancer-')), 'buildLibrary.mjs');
await build({ entryPoints: [join(here, 'buildLibrary.ts')], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'warning', define: { 'import.meta.url': JSON.stringify(pathToFileURL(join(here, 'buildLibrary.ts')).href) } });
await import(pathToFileURL(out).href);
