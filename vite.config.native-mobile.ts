/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { copyFileSync, existsSync, readFileSync, rmSync } from 'fs';
import { resolve } from 'path';
import { fileURLToPath } from 'url';

const rootDir = fileURLToPath(new URL('.', import.meta.url));
const pkg = JSON.parse(readFileSync(resolve(rootDir, 'package.json'), 'utf-8'));
// Which app the bundle is for (src/lib/mobile/edition.ts): the phone app unless the build asks for
// Ghost Arcade Pro for iPad with VITE_GA_EDITION=ipad-pro. Each edition builds into its own folder.
const edition = process.env.VITE_GA_EDITION === 'ipad-pro' ? 'ipad-pro' : 'phone';
const outName = edition === 'ipad-pro' ? 'dist-native-ipad-pro' : 'dist-native-mobile';

export default defineConfig({
  root: rootDir,
  publicDir: resolve(rootDir, 'public'),
  plugins: [
    svelte(),
    {
      name: 'ghost-native-mobile-index',
      writeBundle() {
        const source = resolve(rootDir, outName, 'native-mobile.html');
        const target = resolve(rootDir, outName, 'index.html');
        if (existsSync(source)) copyFileSync(source, target);
        // These desktop assets explicitly prohibit commercial redistribution.
        const excluded: string[] = JSON.parse(readFileSync(resolve(rootDir, 'native-mobile/release-exclusions.json'), 'utf8'));
        for (const path of excluded) {
          rmSync(resolve(rootDir, outName, path), { force: true });
          rmSync(resolve(rootDir, outName, 'ISF/thumbnails', path.slice(4, -3).replaceAll('/', '_') + '.jpg'), { force: true });
        }
      },
    },
  ],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __GA_EDITION__: JSON.stringify(edition),
    global: 'globalThis',
  },
  base: './',
  clearScreen: false,
  resolve: {
    alias: {
      '$lib': resolve(rootDir, 'src/lib'),
    },
  },
  server: {
    port: edition === 'ipad-pro' ? 1422 : 1421,
    strictPort: true,
    host: true,
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'credentialless',
    },
  },
  build: {
    // The app's minimum is iOS 16.0. 'esnext' left class static blocks in
    // the three.js chunk, which Safari only understands from 16.4, so that
    // chunk could not load on 16.0–16.3.
    target: 'safari16',
    minify: 'esbuild',
    sourcemap: false,
    outDir: resolve(rootDir, outName),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        nativeMobile: resolve(rootDir, 'native-mobile.html'),
      },
    },
  },
  optimizeDeps: {
    exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/util'],
  },
});
