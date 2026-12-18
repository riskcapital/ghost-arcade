#!/usr/bin/env node
// Builds the built-in three.js scene "Signal Rover" (public/threejs/signal-rover/index.html) from its modules in
// scripts/signal-rover/. The page is one HTML file, like every built-in scene: the modules are joined in dependency
// order into a single module script (their imports between each other dropped, `export` removed), and three.js comes
// from the app's own copy through the host's import map. Comments are kept, so the page stays readable.
//
//   node scripts/build-signal-rover.mjs          write the page
//   node scripts/build-signal-rover.mjs --check  exit 1 if the page is out of date
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as acorn from 'acorn';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = resolve(root, 'scripts/signal-rover');
const outFile = resolve(root, 'public/threejs/signal-rover/index.html');
const ORDER = ['rng', 'presets', 'daycycle', 'quality', 'surface', 'warp', 'terrain', 'rocks', 'vegetation', 'sky', 'water', 'world', 'rover', 'main'];

const PARAMS = `    window.shaderParams = {
      autopilot: true,
      speed: 0.55, // min: 0 max: 1
      react: 1.0, // min: 0 max: 2
      warp: 1.0, // min: 0 max: 2
      beam: 1.0, // min: 0 max: 2
      beamColor: [1.0, 0.82, 0.6],
      timeOfDay: 0.76, // min: 0 max: 1
      runDay: false,
      daySpeed: 1.0, // min: 0.1 max: 8
      camOrbit: 0.15, // min: 0 max: 1
      camDistance: 6.0, // min: 3 max: 14
      camAngle: 0.06, // min: 0 max: 1
      quality: 'Auto',
    };

    window.shaderParamDefs = [
      { name: 'autopilot', label: 'Autopilot', type: 'boolean', default: true },
      { name: 'speed', label: 'Autopilot speed', type: 'number', min: 0, max: 1, default: 0.55 },
      { name: 'react', label: 'Music response', type: 'number', min: 0, max: 2, default: 1.0 },
      { name: 'warp', label: 'Beat warp', type: 'number', min: 0, max: 2, default: 1.0 },
      { name: 'beam', label: 'Beam brightness', type: 'number', min: 0, max: 2, default: 1.0 },
      { name: 'beamColor', label: 'Beam color', type: 'color', default: [1.0, 0.82, 0.6] },
      { name: 'timeOfDay', label: 'Time of day', type: 'number', min: 0, max: 1, default: 0.76 },
      { name: 'runDay', label: 'Run the day', type: 'boolean', default: false },
      { name: 'daySpeed', label: 'Day speed', type: 'number', min: 0.1, max: 8, default: 1.0 },
      { name: 'camOrbit', label: 'Camera orbit', type: 'number', min: 0, max: 1, default: 0.15 },
      { name: 'camDistance', label: 'Camera distance', type: 'number', min: 3, max: 14, default: 6.0 },
      { name: 'camAngle', label: 'Camera angle (behind to overhead)', type: 'number', min: 0, max: 1, default: 0.06 },
      { name: 'quality', label: 'Quality', type: 'select', options: ['Auto', 'High', 'Lite'], default: 'Auto' },
    ];`;

function bundle() {
  let body = '';
  for (const name of ORDER) {
    const source = readFileSync(resolve(srcDir, `${name}.js`), 'utf8')
      .replace(/^import [^;]*;\n/gm, '')
      .replace(/^export /gm, '');
    body += `\n// ---- ${name}.js ----\n${source.trimEnd()}\n`;
  }
  const code = `import * as THREE from 'three';\n${body}`;
  // A clash between two modules' top-level names shows up here, not in the app.
  acorn.parse(code, { ecmaVersion: 'latest', sourceType: 'module' });
  if (code.includes('</script')) throw new Error('a module contains </script');
  return code;
}

function page(code) {
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <!-- The layer's Drive switch sends the keyboard here: W A S D or the arrows to drive, Shift for speed,
       Space to jump, Q and E to swing the camera. Esc hands the keys back to the app. -->
  <meta name="ghost-arcade-input" content="keyboard">
  <title>Signal Rover · Ghost Arcade three.js</title>
  <style>
    * { margin: 0; padding: 0; }
    body { overflow: hidden; background: #000; }
    canvas { display: block; }
  </style>
  <!-- Ghost Arcade maps 'three' to its own copy; this map lets the file run on its own in a browser too. -->
  <script type="importmap">{ "imports": { "three": "https://cdn.jsdelivr.net/npm/three@0.184.0/build/three.module.min.js" } }</script>
</head>
<body>
  <script>
    // Signal Rover: A small rover in an endless generated mountain world, lit through a running day. Every beat rolls a wave out across the land from the rover, the bass swells it, and the rover's headlight beam takes its color, brightness and width from the music. Switch on Drive to steer it with the keyboard.
    // Generated in code from one seed: no models, textures or images.
${PARAMS}
  </script>
  <script type="module">
// Built from scripts/signal-rover/ by scripts/build-signal-rover.mjs. Edit the modules there and rebuild.
${code}
  </script>
</body>
</html>
`;
}

const html = page(bundle());
if (process.argv.includes('--check')) {
  let current = '';
  try { current = readFileSync(outFile, 'utf8'); } catch { /* missing */ }
  if (current !== html) {
    console.error('public/threejs/signal-rover/index.html is out of date: run node scripts/build-signal-rover.mjs');
    process.exit(1);
  }
  console.log('signal-rover page is up to date');
} else {
  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, html);
  console.log(`wrote ${outFile} (${(html.length / 1024).toFixed(0)} KB)`);
}
