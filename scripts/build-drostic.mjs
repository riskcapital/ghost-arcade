// Builds Drostic: the renderer with VITE_FLAVOR=drostic, then the installer
// from electron-builder.drostic.yml. Extra arguments go to electron-builder
// (default --win), e.g. `node scripts/build-drostic.mjs --mac` or `--win --dir`.
import { spawnSync } from 'node:child_process';

const env = { ...process.env, VITE_FLAVOR: 'drostic' };
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { stdio: 'inherit', env, shell: process.platform === 'win32' });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
const builderArgs = process.argv.slice(2);
run('npx', ['vite', 'build']);
run('npx', ['electron-builder', ...(builderArgs.length ? builderArgs : ['--win']), '--config', 'electron-builder.drostic.yml']);
