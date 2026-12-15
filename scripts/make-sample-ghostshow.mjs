// Writes the sample desktop show (src/lib/ipadShow/sampleShow.ts) as a .ghostshow file, to open in
// Ghost Arcade Pro for iPad (simulator or device) before the desktop's Export for iPad is at hand.
//   node scripts/make-sample-ghostshow.mjs [out.ghostshow]
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'vite';

const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true, entries: [] } });
try {
  const { samplePackage } = await server.ssrLoadModule('/src/lib/ipadShow/sampleShow.ts');
  const out = resolve(process.argv[2] || 'Harbour Hall Sample.ghostshow');
  writeFileSync(out, await samplePackage());
  console.log(out);
} finally {
  await server.close();
}
